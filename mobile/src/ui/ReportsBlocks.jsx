// 설정 › 내 신고·차단한 사용자의 폰 화면. 데이터 규칙은 Mac 과 같지만(GET /api/reports·/api/me/blocks) 폰의 설정 묶음 모양으로 그립니다:
// 내 신고는 상태로 보기 고르기 + 신고 카드(제목·상태 · 이유·날짜 · 정리 예정 · [신고 n 확인]) + [이전 신고 더 보기] + 안내 글,
// 차단한 사용자는 한 카드 안의 줄 오른쪽에 작은 [차단 해제]. 목록 새로 고침은 위로 당겨서(PullRefresh).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Avatar, Empty, Icon, Sheet, haptic } from './parts.jsx';
import PullRefresh from '@app/components/PullRefresh.jsx';
import LoadingText from '@app/components/LoadingText.jsx';
import { usePullRefresh } from '@app/lib/usePullRefresh.js';
import { REPORT_REASONS, REPORT_STATES } from '@app/lib/reports.js';
import { shortWhen } from '@app/lib/format.js';
import './reportsBlocks.css';

const noop = () => {};
// "오늘 오후 4:20" · "어제" · "11월 21일"
const reportWhen = (iso) => { const w = shortWhen(iso); return /^(오전|오후)/.test(w) ? `오늘 ${w}` : w; };
const dayText = (iso) => { const d = new Date(iso); return `${d.getMonth() + 1}월 ${d.getDate()}일`; };
const TRACK = ['new', 'reviewing', 'resolved'];

function ReportDetail({ item, onClose }) {
  const now = item.status === 'dismissed' ? 2 : Math.max(0, TRACK.indexOf(item.status));
  const labels = ['접수', '검토 중', item.status === 'dismissed' ? REPORT_STATES.dismissed : REPORT_STATES.resolved];
  return (
    <>
      <ol className="rpt-track" aria-label="처리 단계">
        {labels.map((label, i) => <li key={label} className={i < now ? 'done' : i === now ? 'now' : ''}><i>{i < now || (i === now && now === 2) ? <Icon.Check size={10} /> : null}</i>{label}</li>)}
      </ol>
      <dl className="rep-facts">
        <div><dt>종류</dt><dd>{item.kind === 'message' ? '메시지 신고' : '사용자 신고'}</dd></div>
        <div><dt>이유</dt><dd>{REPORT_REASONS[item.reason] || item.reason}</dd></div>
        <div><dt>접수</dt><dd>{reportWhen(item.createdAt)}</dd></div>
        {item.expiresAt ? <div><dt>정리 예정</dt><dd>{dayText(item.expiresAt)} 이후</dd></div> : null}
      </dl>
      <div className="sheet-actions one"><button type="button" className="btn big gray" onClick={onClose}>상세 닫기</button></div>
    </>
  );
}

export function ReportsList({ api }) {
  const [status, setStatus] = useState('');
  const [result, setResult] = useState({ items: [], next: null });
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [detail, setDetail] = useState(null);
  const seq = useRef(0); // 늦게 온 응답이 새 응답을 덮지 않게
  const fetchPage = useCallback((before) => api('GET', before ? `/api/reports?before=${before}` : '/api/reports'), [api]);
  useEffect(() => {
    const mine = ++seq.current;
    setLoading(true);
    setError('');
    fetchPage(null).then((page) => { if (mine === seq.current) setResult({ items: page.items, next: page.next }); })
      .catch((err) => { if (mine === seq.current) setError(err?.message || '신고 목록을 열지 못했어요.'); })
      .finally(() => { if (mine === seq.current) setLoading(false); });
    return () => { seq.current += 1; };
  }, [fetchPage, attempt]);
  const pull = usePullRefresh(async () => {
    const mine = ++seq.current;
    try {
      const page = await fetchPage(null);
      if (mine !== seq.current) return;
      setError('');
      setResult({ items: page.items, next: page.next });
      setMore('');
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, { failText: '신고 목록을 새로 읽지 못했어요.' });
  const loadMore = async () => {
    if (more === 'busy') return;
    if (!result.next) { setMore('none'); return; }
    const mine = seq.current;
    setMore('busy');
    try {
      const page = await fetchPage(result.next);
      if (mine === seq.current) setResult((prior) => ({ items: [...prior.items, ...page.items], next: page.next }));
      setMore('');
    } catch (err) { setMore(''); setError(err?.message || '신고 목록을 열지 못했어요.'); }
  };
  const shown = result.items.filter((item) => !status || item.status === status);
  const empty = !loading && !error && !result.items.length;
  return (
    <section className="reports-wrap" aria-label="내 신고 목록" aria-busy={loading}>
      <PullRefresh pull={pull} />
      {loading && !result.items.length ? <p className="rep-note" role="status"><LoadingText /></p> : null}
      {error ? <p className="rep-err" role="alert">{error}</p> : null}
      {error && !loading && !result.items.length ? <div className="rep-pad"><button type="button" className="btn big gray" onClick={() => setAttempt((n) => n + 1)}>다시 시도</button></div> : null}
      {empty ? <Empty icon="Flag" title="신고가 없어요">메시지 메뉴나 사람의 프로필에서 신고하면 처리 결과가 여기에 보여요.</Empty> : null}
      {result.items.length ? (
        <>
          <div className="rep-filter"><label><span>상태로 보기</span>
            <select aria-label="상태로 보기" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">모든 상태</option>
              {Object.entries(REPORT_STATES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label></div>
          {shown.map((item) => (
            <article className="rep-card" key={item.id}>
              <div className="h"><b>{item.kind === 'message' ? '메시지 신고' : '사용자 신고'} #{item.id}</b><span className={`rep-pill ${item.status}`}>{REPORT_STATES[item.status]}</span></div>
              <p>{REPORT_REASONS[item.reason]} · <time dateTime={item.createdAt}>{reportWhen(item.createdAt)}</time></p>
              {item.expiresAt ? <p className="s"><time dateTime={item.expiresAt}>{dayText(item.expiresAt)}</time> 이후 정리 예정</p> : null}
              <button type="button" className="rep-open" onClick={() => { haptic('tap'); setDetail(item); }}>신고 {item.id} 확인</button>
            </article>
          ))}
          {!shown.length ? <p className="rep-note">이 상태의 신고가 없어요.</p> : null}
          {more === 'none' ? <p className="rep-note center">더 이전 신고가 없어요.</p>
            : <div className="rep-pad"><button type="button" className="btn big gray" disabled={more === 'busy'} onClick={loadMore}>{more === 'busy' ? <><i className="spin sm" aria-hidden="true" />불러오는 중</> : '이전 신고 더 보기'}</button></div>}
          <p className="rep-foot">처리 결과는 회사 관리자가 정해요. 신고한 사람은 상대에게 알리지 않아요.</p>
        </>
      ) : null}
      <Sheet open={!!detail} onClose={() => setDetail(null)} title={detail ? `신고 ${detail.id}` : ''}>
        {detail ? <ReportDetail item={detail} onClose={() => setDetail(null)} /> : null}
      </Sheet>
    </section>
  );
}

export function BlockedList({ api, toast = noop }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  const [load, setLoad] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    const mine = ++seq.current;
    setError('');
    api('GET', '/api/me/blocks').then((out) => { if (mine === seq.current) setItems(out.items); })
      .catch((e) => { if (mine === seq.current) setError(e.message || '차단 목록을 열지 못했어요.'); });
    return () => { seq.current += 1; };
  }, [api, load]);
  const pull = usePullRefresh(async () => {
    const mine = ++seq.current;
    const out = await api('GET', '/api/me/blocks');
    if (mine !== seq.current) return;
    setError('');
    setItems(out.items);
  }, { failText: '차단 목록을 새로 읽지 못했어요.' });
  const [busyId, setBusyId] = useState(0);
  const unblock = async (person) => {
    if (busyId) return;
    setBusyId(person.userId);
    try {
      await api('DELETE', `/api/me/blocks/${person.userId}`);
      haptic('ok');
      setItems((prior) => prior.filter((item) => item.userId !== person.userId));
      toast('차단을 풀었어요');
    } catch (e) { haptic('bad'); toast(e.message || '차단 상태를 바꾸지 못했어요.', 'bad'); } finally { setBusyId(0); }
  };
  return (
    <section className="reports-wrap" aria-label="차단한 사용자">
      <PullRefresh pull={pull} />
      {error ? <p className="rep-err" role="alert">{error} <button type="button" className="rep-retry" onClick={() => setLoad((n) => n + 1)}>다시 불러오기</button></p> : null}
      {!items && !error ? <p className="rep-note" role="status"><LoadingText /></p> : null}
      {items && !items.length ? <Empty icon="Shield" title="차단한 사용자가 없어요">사람의 프로필에서 차단할 수 있어요.</Empty> : null}
      {items?.length ? (
        <>
          <div className="section-body">
            {items.map((person) => (
              <div className="block-row" key={person.userId}>
                <Avatar id={person.userId} name={person.name} size="sm" />
                <span className="tx"><b>{person.name}</b><small>{dayText(person.createdAt)} 차단</small></span>
                <button type="button" className="btn small gray" disabled={busyId === person.userId} onClick={() => unblock(person)}>차단 해제</button>
              </div>
            ))}
          </div>
          <p className="section-foot">차단한 사람의 메시지는 ‘차단한 사용자의 메시지’로 가려져요. 상대에게는 알리지 않아요.</p>
        </>
      ) : null}
    </section>
  );
}

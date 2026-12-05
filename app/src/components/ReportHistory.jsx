import React, { useCallback, useEffect, useRef, useState } from 'react';
import { REPORT_NOTE_MAX, REPORT_REASONS, REPORT_STATES } from '../lib/reports.js';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import PullRefresh from './PullRefresh.jsx';
import LoadingText from './LoadingText.jsx';
import './reports.css';

function ReportReview({ item, api, onSaved }) {
  const [status, setStatus] = useState(item.status);
  const [note, setNote] = useState(item.resolutionNote);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const inFlight = useRef(false);
  async function save(event) {
    event.preventDefault();
    if (inFlight.current || stale) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const { report, overdue } = await api('PATCH', `/api/admin/reports/${item.id}`, { status, version: item.version, resolutionNote: note });
      onSaved(report, overdue);
    } catch (err) {
      setStale(err?.code === 'report_version_changed' || err?.code === 'report_missing');
      setError(err?.message || '신고를 처리하지 못했어요.');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return (
    <form className="report-form" onSubmit={save} aria-label={`신고 ${item.id} 처리`}>
      <dl>
        <dt>신고자</dt><dd>사용자 {item.reporterId}</dd>
        <dt>신고 대상</dt><dd>{item.targetDeleted ? '탈퇴한 사용자' : `${item.targetName || '사용자'} (${item.targetUserId})`}</dd>
        {item.messageId && <><dt>메시지</dt><dd>채널·다이렉트 메시지 {item.roomId} · 메시지 {item.messageId} · 버전 {item.bodyRev}</dd></>}
        {item.excerpt && <><dt>신고자 제공 발췌문</dt><dd>{item.excerpt}</dd></>}
        {item.note && <><dt>추가 설명</dt><dd>{item.note}</dd></>}
        {item.reviewerId && <><dt>최근 담당자</dt><dd>운영자 {item.reviewerId}</dd></>}
      </dl>
      <fieldset disabled={busy || stale}>
        <label className="report-field">처리 상태
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            {Object.entries(REPORT_STATES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {!item.targetDeleted && (
          <label className="report-field">운영자 전용 메모
            <textarea rows={2} maxLength={REPORT_NOTE_MAX} value={note} onChange={(event) => setNote(event.target.value)} />
          </label>
        )}
      </fieldset>
      {error && <p className="report-error" role="alert">{error}</p>}
      <button type="submit" className={`btn primary${busy ? ' busy' : ''}`} aria-busy={busy || undefined} disabled={busy || stale || (status === item.status && note === item.resolutionNote)}>
        {busy && <i className="spin sm" aria-hidden="true" />}{busy ? '저장하는 중' : '처리 저장'}
      </button>
    </form>
  );
}

export default function ReportHistory({ api, admin = false }) {
  const [status, setStatus] = useState('');
  const [result, setResult] = useState({ items: [], next: null });
  const [activeReport, setActiveReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0); // 처음 읽기에 실패했을 때 [다시 시도]가 올림
  // 늦게 온 응답이 새 응답을 덮지 않게 요청마다 번호를 매깁니다(상태 바꾸기·당겨서 새로 고침이 겹칠 때).
  const seq = useRef(0);
  const fetchPage = useCallback((before) => {
    const query = new URLSearchParams();
    if (status) query.set('status', status);
    if (before) query.set('before', String(before));
    const path = admin ? '/api/admin/reports' : '/api/reports';
    const search = query.toString();
    return api('GET', search ? path + '?' + search : path);
  }, [admin, api, status]);
  useEffect(() => {
    const mine = ++seq.current;
    setLoading(true);
    setError('');
    fetchPage(null).then((page) => {
      if (mine === seq.current) setResult({ items: page.items, next: page.next, overdue: page.overdue });
    }).catch((err) => {
      if (mine === seq.current) setError(err?.message || '신고 목록을 열지 못했어요.');
    }).finally(() => { if (mine === seq.current) setLoading(false); });
    return () => { seq.current += 1; };
  }, [fetchPage, attempt]);
  // 목록 새로 고침은 위로 당겨서(단추 없음). 실패하면 PullRefresh 가 목록 위에 한 줄로 알리고, 보던 목록과 펼친 상세는 그대로 둡니다.
  const pull = usePullRefresh(async () => {
    const mine = ++seq.current;
    try {
      const page = await fetchPage(null);
      if (mine !== seq.current) return;
      setError('');
      setResult({ items: page.items, next: page.next, overdue: page.overdue });
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, { failText: '신고 목록을 새로 읽지 못했어요.' });
  const loadMore = () => {
    const mine = seq.current;
    setMore(true);
    fetchPage(result.next).then((page) => {
      if (mine === seq.current) setResult((prior) => ({ items: [...prior.items, ...page.items], next: page.next, overdue: page.overdue }));
    }).catch((err) => {
      if (mine === seq.current) setError(err?.message || '신고 목록을 열지 못했어요.');
    }).finally(() => setMore(false));
  };
  return (
    // 당겨서 새로 고침 표시는 간격(grid gap)이 있는 목록 칸 바깥 맨 위에 둡니다(나타날 때 목록이 간격만큼 튀지 않게).
    <section className="reports-wrap" aria-label={admin ? '운영자 신고 목록' : '내 신고 목록'} aria-busy={loading}>
      <PullRefresh pull={pull} />
      <div className="reports-list">
        {admin && (
          <label className="report-field">상태로 보기
            <select value={status} onChange={(event) => { setStatus(event.target.value); setActiveReport(null); setResult({ items: [], next: null }); }}>
              <option value="">모든 상태</option>
              {Object.entries(REPORT_STATES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        )}
        {loading && !result.items.length && <p className="report-intro" role="status"><LoadingText /></p>}
        {admin && result.overdue > 0 && <p className="report-error" role="status">접수 후 24시간이 지난 미검토 신고 {result.overdue}건이 있어요.</p>}
        {error && <p className="report-error" role="alert">{error}</p>}
        {/* 처음 읽기에 실패해 보일 목록이 없을 때만 다시 시도(실패한 것 다시 시도는 단추로 둠) */}
        {error && !loading && !result.items.length && <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>다시 시도</button>}
        {!loading && !error && !result.items.length && <p className="report-intro list-empty">신고가 없어요{!admin && <span>메시지 메뉴나 사람의 프로필에서 신고하면 처리 결과가 여기에 보여요.</span>}</p>}
        {result.items.map((item) => (
          <article className="report-card" key={item.id}>
            <strong>{item.kind === 'message' ? '메시지 신고' : '사용자 신고'} #{item.id} · {REPORT_STATES[item.status]}</strong>
            <p>{REPORT_REASONS[item.reason]} · <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString('ko-KR')}</time></p>
            {item.expiresAt && <p><time dateTime={item.expiresAt}>{new Date(item.expiresAt).toLocaleDateString('ko-KR')}</time> 이후 정리 예정</p>}
            {admin && <button type="button" className="btn" aria-expanded={activeReport === item.id} onClick={() => setActiveReport(activeReport === item.id ? null : item.id)}>
              {activeReport === item.id ? '상세 닫기' : `신고 ${item.id} 확인`}
            </button>}
            {admin && activeReport === item.id && (
              <ReportReview key={item.version} item={item} api={api} onSaved={(saved, overdue) => {
                setResult((prior) => ({
                  ...prior, overdue, items: prior.items.flatMap((entry) => entry.id !== saved.id ? [entry] : (!status || status === saved.status) ? [saved] : []),
                }));
              }} />
            )}
          </article>
        ))}
        {result.next && <button type="button" className="btn" disabled={loading || more} onClick={loadMore}>{more ? <><i className="spin sm" aria-hidden="true" />불러오는 중</> : '이전 신고 더 보기'}</button>}
      </div>
    </section>
  );
}

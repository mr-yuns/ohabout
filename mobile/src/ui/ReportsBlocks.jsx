// 설정 › 내 신고·차단한 사용자의 폰 화면. 데이터 규칙은 Mac 과 같지만(GET /api/reports·/api/me/blocks) 폰의 설정 묶음 모양으로 그립니다:
// 내 신고는 상태 칩 + 신고 카드(제목·상태 · 이유·날짜 · 정리 예정, 카드를 누르면 자세히) + [이전 신고 더 보기] + 안내 글,
// 차단한 사용자는 한 카드 안의 줄 오른쪽에 작은 [차단 해제]. 목록 새로 고침은 화면(Page onPull)을 당겨서: pullRef 에 다시 읽기를 걸어 둬요.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Avatar, ConfirmSheet, Icon, Sheet, haptic } from './parts.jsx';
import LoadingText from '@app/components/LoadingText.jsx';
import { REPORT_NOTE_MAX, REPORT_REASONS, REPORT_STATES } from '@app/lib/reports.js';
import { shortWhen, clock } from '@app/lib/format.js';
import { useT } from '@app/lib/i18n.jsx';
import './reportsBlocks.css';

const noop = () => {};
// "오늘 오후 4:20" · "어제" · "11월 21일" (오늘이면 시각만 오므로 '오늘 {time}' 으로 풀고, 날짜는 해마다 같은 월·일만)
const reportWhen = (iso, t) => { const w = shortWhen(iso); return w === clock(iso) ? t('mobile.reports.todayAt', { time: w }) : w; };
const dayText = (iso, t) => { const at = new Date(iso); return Number.isNaN(at.getTime()) ? '' : t('mobile.reports.day', { at }); };
const TRACK = ['new', 'reviewing', 'resolved'];

export function ReportDetail({ item, onClose }) {
  const { t } = useT();
  const now = item.status === 'dismissed' ? 2 : Math.max(0, TRACK.indexOf(item.status));
  const labels = [REPORT_STATES.new, REPORT_STATES.reviewing, item.status === 'dismissed' ? REPORT_STATES.dismissed : REPORT_STATES.resolved];
  return (
    <>
      <ol className="rpt-track" aria-label={t('report.history.track')}>
        {labels.map((label, i) => <li key={label} className={i < now ? 'done' : i === now ? 'now' : ''}><i>{i < now || (i === now && now === 2) ? <Icon.Check size={10} /> : null}</i>{label}</li>)}
      </ol>
      <dl className="rep-facts">
        <div><dt>{t('room.dlg.type')}</dt><dd>{t(item.kind === 'message' ? 'report.history.messageReport' : 'report.history.userReport')}</dd></div>
        <div><dt>{t('mobile.reports.reason')}</dt><dd>{REPORT_REASONS[item.reason] || item.reason}</dd></div>
        <div><dt>{REPORT_STATES.new}</dt><dd>{reportWhen(item.createdAt, t)}</dd></div>
        {item.expiresAt ? <div><dt>{t('mobile.reports.cleanup')}</dt><dd>{t('mobile.reports.after', { date: dayText(item.expiresAt, t) })}</dd></div> : null}
      </dl>
      <div className="sheet-actions one"><button type="button" className="btn lg" onClick={onClose}>{t('common.close')}</button></div>
    </>
  );
}

// 신고 관리(운영자, Mac ReportHistory admin 의 ReportReview 와 같은 값·요청): 신고 내용 + 상태 고르기 + 운영자 전용 메모 + [처리 저장].
// 그사이 다른 운영자가 고쳤으면(report_version_changed) 저장을 막고 다시 열게 해요.
export function ReportReview({ item, api, onSaved, onClose }) {
  const { t } = useT();
  const [status, setStatus] = useState(item.status);
  const [note, setNote] = useState(item.resolutionNote || '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const save = async () => {
    if (busy || stale) return;
    setBusy(true);
    setError('');
    try {
      const { report, overdue } = await api('PATCH', `/api/admin/reports/${item.id}`, { status, version: item.version, resolutionNote: note });
      haptic('ok');
      onSaved(report, overdue);
    } catch (err) {
      haptic('bad');
      setStale(err?.code === 'report_version_changed' || err?.code === 'report_missing');
      setError(err?.message || t('report.history.reviewFailed'));
    } finally { setBusy(false); }
  };
  const unchanged = status === item.status && note === (item.resolutionNote || '');
  return (
    <>
      <dl className="rep-facts">
        <div><dt>{t('report.history.reporter')}</dt><dd>{t('report.history.userId', { id: item.reporterId })}</dd></div>
        <div><dt>{t('report.form.target')}</dt><dd>{item.targetDeleted ? t('report.history.deletedUser') : `${item.targetName || t('report.history.user')} (${item.targetUserId})`}</dd></div>
        <div><dt>{t('mobile.reports.reason')}</dt><dd>{REPORT_REASONS[item.reason] || item.reason}</dd></div>
        {item.messageId ? <div><dt>{t('report.history.message')}</dt><dd>{t('report.history.messageRef', { room: item.roomId, id: item.messageId, rev: item.bodyRev })}</dd></div> : null}
        {item.excerpt ? <div className="col"><dt>{t('report.history.excerpt')}</dt><dd>{item.excerpt}</dd></div> : null}
        {item.note ? <div className="col"><dt>{t('report.form.note')}</dt><dd>{item.note}</dd></div> : null}
        {item.reviewerId ? <div><dt>{t('report.history.reviewer')}</dt><dd>{t('report.history.operator', { id: item.reviewerId })}</dd></div> : null}
      </dl>
      <fieldset className="rep-review" disabled={busy || stale}>
        <legend>{t('report.history.status')}</legend>
        <div className="seg rep-seg" role="radiogroup" aria-label={t('report.history.status')}>
          {Object.entries(REPORT_STATES).map(([value, label]) => <button key={value} type="button" role="radio" aria-checked={status === value} className={status === value ? 'on' : ''} onClick={() => { haptic('select'); setStatus(value); }}>{label}</button>)}
        </div>
        {!item.targetDeleted ? <label className="rep-note-field"><span>{t('report.history.opNote')}</span><textarea rows={3} maxLength={REPORT_NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} /></label> : null}
      </fieldset>
      {error ? <p className="rep-err" role="alert">{error}</p> : null}
      <div className="sheet-actions">
        <button type="button" className="btn text lg" onClick={onClose}>{t('common.cancel')}</button>
        <button type="button" className="btn primary lg" aria-busy={busy} disabled={busy || stale || unchanged} onClick={save}>{busy ? <><i className="spin md" aria-hidden="true" />{t('report.history.saving')}</> : t('report.history.save')}</button>
      </div>
    </>
  );
}

export function ReportsList({ api, initial = null, admin = false, pullRef = null }) {
  const { t } = useT();
  const [status, setStatus] = useState('');
  const [result, setResult] = useState(initial || { items: [], next: null });
  const [loading, setLoading] = useState(!initial);
  const [more, setMore] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [detail, setDetail] = useState(null);
  const seq = useRef(0); // 늦게 온 응답이 새 응답을 덮지 않게
  // 운영자(신고 관리)는 서버에서 상태로 거르고(Mac 과 같음), 내 신고는 받은 목록에서 걸러요.
  const fetchPage = useCallback((before) => {
    const query = new URLSearchParams();
    if (admin && status) query.set('status', status);
    if (before) query.set('before', String(before));
    const path = admin ? '/api/admin/reports' : '/api/reports';
    return api('GET', query.toString() ? `${path}?${query}` : path);
  }, [api, admin, admin ? status : '']);
  useEffect(() => {
    const mine = ++seq.current;
    setLoading(true);
    setError('');
    fetchPage(null).then((page) => { if (mine === seq.current) setResult({ items: page.items, next: page.next, overdue: page.overdue }); })
      .catch((err) => { if (mine === seq.current) setError(err?.message || t('report.history.openFailed')); })
      .finally(() => { if (mine === seq.current) setLoading(false); });
    return () => { seq.current += 1; };
  }, [fetchPage, attempt]);
  // 당겨서 새로 고침: 실패는 던져서 화면 맨 위 한 줄로(보이던 목록은 그대로)
  const refresh = async () => {
    const mine = ++seq.current;
    try {
      const page = await fetchPage(null);
      if (mine !== seq.current) return;
      setError('');
      setResult({ items: page.items, next: page.next, overdue: page.overdue });
      setMore('');
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  };
  if (pullRef) pullRef.current = refresh;
  const loadMore = async () => {
    if (more === 'busy') return;
    if (!result.next) { setMore('none'); return; }
    const mine = seq.current;
    setMore('busy');
    try {
      const page = await fetchPage(result.next);
      if (mine === seq.current) setResult((prior) => ({ items: [...prior.items, ...page.items], next: page.next, overdue: page.overdue }));
      setMore('');
    } catch (err) { setMore(''); setError(err?.message || t('report.history.openFailed')); }
  };
  const shown = admin ? result.items : result.items.filter((item) => !status || item.status === status);
  const [review, setReview] = useState(null);
  const empty = !loading && !error && !result.items.length;
  return (
    <section className="reports-wrap" aria-label={admin ? t('report.history.adminList') : t('report.history.myList')} aria-busy={loading}>
      {loading && !result.items.length ? <p className="rep-note" role="status"><LoadingText /></p> : null}
      {/* 못 불러왔고 빈 화면일 때만 [다시 시도](목록이 있으면 당겨서 새로 고침) */}
      {error ? <p className="rep-err" role="alert">{error}{!loading && !result.items.length ? <> <button type="button" className="rep-retry" onClick={() => setAttempt((n) => n + 1)}>{t('common.retry')}</button></> : null}</p> : null}
      {/* 빈 상태는 설정 하위 화면 공통: 카드 안 한 줄 + 카드 아래 설명(점검 PX-013) */}
      {admin && result.overdue > 0 ? <p className="rep-err rep-warn" role="status"><Icon.Clock size={15} /> {t('report.history.overdue', { n: result.overdue })}</p> : null}
      {empty && !(admin && status) ? <><div className="section-body"><p className="section-empty">{t('report.history.empty')}</p></div>{admin ? null : <p className="section-foot">{t('report.history.emptyHint')}</p>}</> : null}
      {result.items.length || (admin && status) ? (
        <>
          {/* 상태 거르기는 칩(Mac 과 같은 모양) */}
          <div className="rep-chips" role="group" aria-label={t('report.history.filter')}>
            {[['', t('report.history.allStates')], ...Object.entries(REPORT_STATES)].map(([value, label]) => (
              <button key={value || 'all'} type="button" className={`rep-chip${status === value ? ' on' : ''}`} aria-pressed={status === value}
                onClick={() => { if (status === value) return; haptic('select'); setStatus(value); if (admin) setResult({ items: [], next: null }); }}>{label}</button>
            ))}
          </div>
          {shown.map((item) => (
            <button type="button" className="rep-card" key={item.id} aria-label={t('report.history.check', { id: item.id })} onClick={() => { haptic('tap'); if (admin) setReview(item); else setDetail(item); }}>
              <span className="h"><b>{t(item.kind === 'message' ? 'report.history.messageReport' : 'report.history.userReport')} #{item.id}</b><span className={`rep-pill ${item.status}`}>{REPORT_STATES[item.status]}</span></span>
              <span className="p">{REPORT_REASONS[item.reason]} · <time dateTime={item.createdAt}>{reportWhen(item.createdAt, t)}</time></span>
              {item.expiresAt ? <span className="p s">{(() => { const [a, b] = t('mobile.reports.expiresLine', { date: '\u0001' }).split('\u0001'); return <>{a}<time dateTime={item.expiresAt}>{dayText(item.expiresAt, t)}</time>{b}</>; })()}</span> : null}
              <span className="rep-open" aria-hidden="true">{t('report.history.checkShort')}<Icon.Right size={14} /></span>
            </button>
          ))}
          {!shown.length && !loading ? <p className="rep-note">{t('mobile.reports.noneInStatus')}</p> : null}
          {more === 'none' ? <p className="rep-note center">{t('mobile.reports.noOlder')}</p>
            : <div className="rep-pad"><button type="button" className="btn lg" disabled={more === 'busy'} onClick={loadMore}>{more === 'busy' ? <><i className="spin sm" aria-hidden="true" />{t('report.history.loading')}</> : t('report.history.more')}</button></div>}
          {admin ? null : <p className="rep-foot">{t('mobile.reports.foot')}</p>}
        </>
      ) : null}
      <Sheet open={!!review} onClose={() => setReview(null)} title={review ? t('report.history.reviewLabel', { id: review.id }) : ''}>
        {review ? <ReportReview key={review.version} item={review} api={api} onClose={() => setReview(null)} onSaved={(saved, overdue) => {
          setReview(null);
          setResult((prior) => ({ ...prior, overdue, items: prior.items.flatMap((entry) => entry.id !== saved.id ? [entry] : (!status || status === saved.status) ? [saved] : []) }));
        }} /> : null}
      </Sheet>
      <Sheet open={!!detail} onClose={() => setDetail(null)} title={detail ? t('mobile.reports.reportNo', { id: detail.id }) : ''}>
        {detail ? <ReportDetail item={detail} onClose={() => setDetail(null)} /> : null}
      </Sheet>
    </section>
  );
}

export function BlockedList({ api, toast = noop, initial = null, pullRef = null }) {
  const { t } = useT();
  const [items, setItems] = useState(initial);
  const [error, setError] = useState('');
  const [load, setLoad] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    const mine = ++seq.current;
    setError('');
    api('GET', '/api/me/blocks').then((out) => { if (mine === seq.current) setItems(out.items); })
      .catch((e) => { if (mine === seq.current) setError(e.message || t('misc.block.listFail')); });
    return () => { seq.current += 1; };
  }, [api, load]);
  if (pullRef) pullRef.current = async () => {
    const mine = ++seq.current;
    const out = await api('GET', '/api/me/blocks');
    if (mine !== seq.current) return;
    setError('');
    setItems(out.items);
  };
  // [차단 해제]는 Mac 처럼 한 번 묻고(misc.block.askUnblock) 풀어요. 실패하면 시트를 닫고 알림 줄.
  const [asking, setAsking] = useState(null);
  const unblock = async (person) => {
    await api('DELETE', `/api/me/blocks/${person.userId}`);
    haptic('ok');
    setItems((prior) => prior.filter((item) => item.userId !== person.userId));
    setAsking(null);
    toast(t('mobile.reports.unblocked'));
  };
  return (
    <section className="reports-wrap" aria-label={t('misc.block.aria')}>
      {error ? <p className="rep-err" role="alert">{error}{!items?.length ? <> <button type="button" className="rep-retry" onClick={() => setLoad((n) => n + 1)}>{t('common.retry')}</button></> : null}</p> : null}
      {!items && !error ? <p className="rep-note" role="status"><LoadingText /></p> : null}
      {items && !items.length ? <><div className="section-body"><p className="section-empty">{t('misc.block.empty')}</p></div><p className="section-foot">{t('misc.block.emptyHint')}</p></> : null}
      {items?.length ? (
        <>
          <div className="section-body">
            {items.map((person) => (
              <div className="block-row" key={person.userId}>
                <Avatar id={person.userId} name={person.name} size="sm" />
                <span className="tx"><b>{person.name}</b><small>{t('mobile.reports.blockedOn', { date: dayText(person.createdAt, t) })}</small></span>
                <button type="button" className="btn sm" onClick={() => { haptic('tap'); setAsking(person); }}>{t('misc.block.unblock')}</button>
              </div>
            ))}
          </div>
          <p className="section-foot">{t('mobile.reports.blockFoot')}</p>
        </>
      ) : null}
      <ConfirmSheet open={!!asking} onClose={() => setAsking(null)} title={asking ? t('misc.block.askUnblock', { name: asking.name }) : ''} danger={false}
        confirm={t('misc.block.unblock')} onConfirm={() => unblock(asking)} onError={(e) => { haptic('bad'); setAsking(null); toast(e.message || t('misc.block.changeFail'), 'bad'); }} />
    </section>
  );
}

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { REPORT_NOTE_MAX, REPORT_REASONS, REPORT_STATES } from '../lib/reports.js';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import PullRefresh from './PullRefresh.jsx';
import LoadingText from './LoadingText.jsx';
import { Icon } from '../ui.jsx';
import { useScreenFail } from '../lib/appNotice.js';
import { useT } from '../lib/i18n.jsx';
import { dateText, whenText } from '../lib/format.js';
import './reports.css';

function ReportReview({ item, api, onSaved }) {
  const { t } = useT();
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
      setError(err?.message || t('report.history.reviewFailed'));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return (
    <form className="report-form" onSubmit={save} aria-label={t('report.history.reviewLabel', { id: item.id })}>
      <dl>
        <dt>{t('report.history.reporter')}</dt><dd>{t('report.history.userId', { id: item.reporterId })}</dd>
        <dt>{t('report.form.target')}</dt><dd>{item.targetDeleted ? t('report.history.deletedUser') : `${item.targetName || t('report.history.user')} (${item.targetUserId})`}</dd>
        {item.messageId && <><dt>{t('report.history.message')}</dt><dd>{t('report.history.messageRef', { room: item.roomId, id: item.messageId, rev: item.bodyRev })}</dd></>}
        {item.excerpt && <><dt>{t('report.history.excerpt')}</dt><dd>{item.excerpt}</dd></>}
        {item.note && <><dt>{t('report.form.note')}</dt><dd>{item.note}</dd></>}
        {item.reviewerId && <><dt>{t('report.history.reviewer')}</dt><dd>{t('report.history.operator', { id: item.reviewerId })}</dd></>}
      </dl>
      <fieldset disabled={busy || stale}>
        <label className="report-field">{t('report.history.status')}
          <select value={status} onChange={(event) => setStatus(event.target.value)}>
            {Object.entries(REPORT_STATES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {!item.targetDeleted && (
          <label className="report-field">{t('report.history.opNote')}
            <textarea rows={2} maxLength={REPORT_NOTE_MAX} value={note} onChange={(event) => setNote(event.target.value)} />
          </label>
        )}
      </fieldset>
      {error && <p className="report-error" role="alert">{error}</p>}
      <button type="submit" className={`btn primary${busy ? ' busy' : ''}`} aria-busy={busy || undefined} disabled={busy || stale || (status === item.status && note === item.resolutionNote)}>
        {busy && <i className="spin sm" aria-hidden="true" />}{busy ? t('report.history.saving') : t('report.history.save')}
      </button>
    </form>
  );
}

const TRACK = ['new', 'reviewing', 'resolved'];
// 내 신고: 접수 → 검토 중 → 처리 완료(조치 없이 종료도 마지막 칸). 처리한 단계는 채우고 지금 단계는 강조해요.
function ReportTrack({ status }) {
  const { t } = useT();
  const now = status === 'dismissed' ? 2 : Math.max(0, TRACK.indexOf(status));
  const labels = [REPORT_STATES.new, REPORT_STATES.reviewing, status === 'dismissed' ? REPORT_STATES.dismissed : REPORT_STATES.resolved];
  return (
    <ol className="rep-track" aria-label={t('report.history.track')}>
      {labels.map((label, i) => <li key={label} className={i < now ? 'done' : i === now ? 'now' : ''}><i>{i < now || (i === now && now === 2) ? <Icon.Check size={10} /> : null}</i>{label}</li>)}
    </ol>
  );
}

export default function ReportHistory({ api, admin = false }) {
  const { t } = useT();
  const [status, setStatus] = useState('');
  const [result, setResult] = useState({ items: [], next: null });
  const [activeReport, setActiveReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0); // 처음 읽기에 실패했을 때 안내 띠의 ↻ 가 올림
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
      if (mine === seq.current) setError(err?.message || t('report.history.openFailed'));
    }).finally(() => { if (mine === seq.current) setLoading(false); });
    return () => { seq.current += 1; };
  }, [fetchPage, attempt, t]);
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
  });
  const loadMore = () => {
    const mine = seq.current;
    setMore(true);
    fetchPage(result.next).then((page) => {
      if (mine === seq.current) setResult((prior) => ({ items: [...prior.items, ...page.items], next: page.next, overdue: page.overdue }));
    }).catch((err) => {
      if (mine === seq.current) setError(err?.message || t('report.history.openFailed'));
    }).finally(() => setMore(false));
  };
  // 처음 읽기에 실패해 보일 목록이 없으면(기준 A, 폰 신고 내역과 같음) 까닭과 ↻ 는 앱 맨 위 안내 띠, 목록 자리는 중립 한 줄.
  const screenFail = !!error && !loading && !result.items.length;
  useScreenFail(screenFail ? error : '', () => setAttempt((n) => n + 1));
  return (
    // 당겨서 새로 고침 표시는 간격(grid gap)이 있는 목록 칸 바깥 맨 위에 둡니다(나타날 때 목록이 간격만큼 튀지 않게).
    <section className="reports-wrap" aria-label={admin ? t('report.history.adminList') : t('report.history.myList')} aria-busy={loading}>
      <PullRefresh pull={pull} />
      {/* 상태 거르기는 칩(폰과 같은 모양) */}
      {admin && (
        <div className="rep-chips" role="group" aria-label={t('report.history.filter')}>
          {[['', t('report.history.allStates')], ...Object.entries(REPORT_STATES)].map(([value, label]) => (
            <button key={value || 'all'} type="button" className={`chip${status === value ? ' on' : ''}`} aria-pressed={status === value}
              onClick={() => { if (status === value) return; setStatus(value); setActiveReport(null); setResult({ items: [], next: null }); }}>{label}</button>
          ))}
        </div>
      )}
      <div className="reports-list">
        {loading && !result.items.length && <p className="report-intro" role="status"><LoadingText /></p>}
        {admin && result.overdue > 0 && <p className="report-error rep-warn" role="status"><Icon.Clock size={15} />{t('report.history.overdue', { n: result.overdue })}</p>}
        {screenFail ? <p className="hint">{t('misc.notice.notLoaded')}</p> : error && <p className="report-error" role="alert">{error}</p>}
        {!loading && !error && !result.items.length && <p className="report-intro list-empty">{t('report.history.empty')}{!admin && <span>{t('report.history.emptyHint')}</span>}</p>}
        {result.items.map((item) => (
          <article className={`report-card${admin && activeReport === item.id ? ' open' : ''}`} key={item.id}>
            {/* 관리자는 줄을 누르면 자세히(검토) 펼치기 — 따로 [확인] 단추 없음 */}
            <div className={`rep-head${admin ? ' rep-toggle' : ''}`} {...(admin ? { role: 'button', tabIndex: 0, 'aria-expanded': activeReport === item.id, 'aria-label': t('report.history.check', { id: item.id }),
              onClick: () => setActiveReport(activeReport === item.id ? null : item.id),
              onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setActiveReport(activeReport === item.id ? null : item.id); } } } : {})}>
              <span className={`rep-ic ${item.kind}`} aria-hidden="true">{item.kind === 'message' ? <Icon.Chat size={15} /> : <Icon.Person size={15} />}</span>
              <div className="rep-lt">
                <strong>{item.kind === 'message' ? t('report.history.messageReport') : t('report.history.userReport')} #{item.id}<span className={`rep-st ${item.status}`}>{REPORT_STATES[item.status]}</span></strong>
                <small>{REPORT_REASONS[item.reason]} · <time dateTime={item.createdAt}>{whenText(item.createdAt)}</time></small>
              </div>
              {admin && <span className="rep-chev" aria-hidden="true">{activeReport === item.id ? <Icon.Down size={14} /> : <Icon.Right size={14} />}</span>}
            </div>
            {!admin && <ReportTrack status={item.status} />}
            {item.expiresAt && <p className="rep-exp"><time dateTime={item.expiresAt}>{dateText(item.expiresAt)}</time> {t('report.history.expires')}</p>}
            {admin && activeReport === item.id && (
              <ReportReview key={item.version} item={item} api={api} onSaved={(saved, overdue) => {
                setResult((prior) => ({
                  ...prior, overdue, items: prior.items.flatMap((entry) => entry.id !== saved.id ? [entry] : (!status || status === saved.status) ? [saved] : []),
                }));
              }} />
            )}
          </article>
        ))}
        {result.next && <button type="button" className="btn" disabled={loading || more} onClick={loadMore}>{more ? <><i className="spin sm" aria-hidden="true" />{t('report.history.loading')}</> : t('report.history.more')}</button>}
      </div>
    </section>
  );
}

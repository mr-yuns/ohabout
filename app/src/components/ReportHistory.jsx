import React, { useCallback, useEffect, useRef, useState } from 'react';
import { REPORT_NOTE_MAX, REPORT_REASONS, REPORT_STATES, canSuspend, movedText, refused, reportMoved, reporterText, saveReview, suspended } from '../lib/reports.js';
import { settleDraft, useReviewForm, useTargetUse } from '../lib/reportTarget.js';
import { usePullRefresh } from '../lib/usePullRefresh.js';
import PullRefresh from './PullRefresh.jsx';
import LoadingText from './LoadingText.jsx';
import { BusyButton, Confirm, FailRow, Icon, LoadFail, Seg } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { openProfile } from '../lib/profileCard.js';
import { dateText, whenText } from '../lib/format.js';
import './reports.css';
import { useReread } from '../lib/useReread.js';
import { useSaid } from '../lib/useSaid.jsx';

const reasonOf = (item) => REPORT_REASONS[item.reason] || item.reason;
const targetOf = (item, t) => (item.targetDeleted ? t('common.deletedAccount') : item.targetName || '');
const cleanup = (item, t) => item.expiresAt && <><dt>{t('report.history.cleanup')}</dt><dd>{t('report.history.after', { date: dateText(item.expiresAt) })}</dd></>;
/** 신고한 글·설명 한 토막: 옅은 이름표 아래 글(폰 ReportsBlocks 와 같은 모양) */
const Said = ({ label, action = null, children }) => <div className="rep-said"><b>{label}{action}</b>{children}</div>;

// 저장하는 사이 다른 관리자가 먼저 바꿨으면(report_version_changed) 지금 상태를 다시 읽어 알리고, 적던 메모와 고른 상태는 그대로 둬요.
// onMissed(글, 톤): 저장하는 사이 이 줄을 접었는데 저장되지 않았을 때, 화면 대신 알림 줄로 알려요.
// drafts·me: 저장하지 않은 메모와 보는 앱 관리자의 번호(lib/reportTarget.js useReviewForm). busy·setBusy: 저장 중인지(목록이 들고 있음, useTargetUse). onLost(item): 저장했는지 알 수 없는 신고.
function ReportReview({ item, api, me, drafts, busy, setBusy, onSaved, onFresh, onLost, onSuspend, onReuse, onMissed }) {
  const { t } = useT();
  const [{ status, note, theirs }, change, moved] = useReviewForm(item, drafts, me);
  const [error, setError] = useState('');
  const inFlight = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => setError(''), [item.version]); // 다시 읽어 판이 바뀌면 앞 실패는 지난 일이에요
  async function save(event) {
    event.preventDefault();
    if (busy || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const { report, overdue } = await saveReview(api, item, status, note, me);
      onSaved(report, overdue);
    } catch (err) {
      const fresh = err?.report;
      if (fresh !== undefined) onFresh(item, fresh);
      if (reportMoved(err) && fresh !== undefined) {
        if (!fresh) return;
        if (alive.current) moved(fresh);
        else onMissed(fresh.reviewerId === me ? err.message : movedText({ status: fresh.status }, null, t), 'note');
        return;
      }
      if (fresh === undefined && !refused(err)) onLost(item);
      const text = err?.message || t('report.history.reviewFailed');
      if (alive.current) setError(text);
      else onMissed(text, 'error');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  const warn = theirs && movedText(theirs, { status, note }, t);
  const target = targetOf(item, t) || t('report.history.user');
  const off = suspended(item);
  return (
    <form className="report-form" onSubmit={save} aria-label={reasonOf(item)}>
      {/* 신고한 글이 먼저. 발췌는 신고한 사람이 직접 보낸 글이라(서버는 원문을 못 읽음) 그렇게 말해요 */}
      <Said label={item.excerpt ? t('report.history.excerptOf', { name: target }) : t('report.history.target')}
        action={item.targetDeleted ? null : <>
          {canSuspend(item) && off && <span className="rep-st dismissed">{t('settings.users.disabled')}</span>}
          <button type="button" className="link-btn" onClick={() => openProfile({ userId: item.targetUserId, person: { name: item.targetName } })}>{t('report.history.viewProfile')}</button>
          {/* 사용자 관리의 사람 메뉴와 같은 일. 서버가 할 수 있다고 한 사람에게만 */}
          {!canSuspend(item) ? null : off ? <BusyButton className="link-btn" onClick={() => onReuse(item)}>{t('settings.users.reactivate')}</BusyButton>
            : <button type="button" className="link-btn danger" aria-haspopup="dialog" disabled={busy} onClick={() => onSuspend(item, note)}>{t('settings.users.disableAct')}</button>}
        </>}>
        {item.excerpt ? <blockquote className="selectable">{item.excerpt}</blockquote> : <p className="selectable">{target}</p>}
      </Said>
      {item.note && <Said label={t('report.history.reporterNote')}><p className="selectable">{item.note}</p></Said>}
      <fieldset disabled={busy}>
        <div className="report-field">{t('report.history.status')}
          <Seg cols={4} aria-label={t('report.history.status')} value={status} onChange={(value) => change({ status: value })} options={Object.entries(REPORT_STATES).map(([value, label]) => ({ value, label }))} />
        </div>
        {!item.targetDeleted && (
          <label className="report-field">{t('report.history.opNote')}
            <textarea rows={2} maxLength={REPORT_NOTE_MAX} value={note} onChange={(event) => change({ note: event.target.value })} />
          </label>
        )}
      </fieldset>
      <details className="rep-more">
        <summary><Icon.Right size={14} />{t('report.history.details')}</summary>
        <dl>
          <dt>{t('report.history.number')}</dt><dd>#{item.id}</dd>
          <dt>{t('report.history.when')}</dt><dd>{whenText(item.createdAt)}</dd>
          {reporterText(item, t) && <><dt>{t('report.history.reporter')}</dt><dd>{reporterText(item, t)}</dd></>}
          {item.messageId && <><dt>{t('report.history.message')}</dt><dd>{t('report.history.messageRef', { room: item.roomId, id: item.messageId })}</dd></>}
          {item.reviewerId && <><dt>{t('report.history.reviewer')}</dt><dd>{item.reviewerName || t('report.history.operator', { id: item.reviewerId })}</dd></>}
          {cleanup(item, t)}
        </dl>
      </details>
      {warn && <p className="report-error rep-warn" role="alert">{warn}</p>}
      {error && <p className="report-error" role="alert">{error}</p>}
      <BusyButton type="submit" className="btn primary" busy={busy} busyText={t('report.history.saving')} disabled={busy || (status === item.status && note === (item.resolutionNote || ''))} why={t('common.need.change')}>{t('report.history.save')}</BusyButton>
    </form>
  );
}

const TRACK = ['new', 'reviewing', 'resolved'];
// 내 신고: 접수 → 검토 중 → 처리 완료(조치 없이 종료도 마지막 칸). 지나온 단계는 체크, 지금 단계는 채운 점이에요.
function ReportTrack({ status }) {
  const { t } = useT();
  const now = status === 'dismissed' ? 2 : Math.max(0, TRACK.indexOf(status));
  const labels = [REPORT_STATES.new, REPORT_STATES.reviewing, status === 'dismissed' ? REPORT_STATES.dismissed : REPORT_STATES.resolved];
  return (
    <ol className="rep-track" aria-label={t('report.history.track')}>
      {labels.map((label, i) => <li key={label} className={i < now ? 'done' : i === now ? 'now' : ''} aria-current={i === now ? 'step' : undefined}><i>{i < now || (i === now && now === 2) ? <Icon.Check size={10} /> : null}</i>{label}</li>)}
    </ol>
  );
}

/** 내 신고 하나를 펼친 것(폰의 자세히 시트와 같은 내용). 처리한 사람은 서버가 신고한 사람에게 주지 않아요. */
function ReportDetail({ item }) {
  const { t } = useT();
  const target = targetOf(item, t);
  return (
    <div className="report-form">
      <ReportTrack status={item.status} />
      {item.excerpt && <Said label={t('report.history.messageOf', { name: target || t('report.history.user') })}><blockquote className="selectable">{item.excerpt}</blockquote></Said>}
      <dl>
        <dt>{t('room.dlg.type')}</dt><dd>{t(item.kind === 'message' ? 'report.history.messageReport' : 'report.history.userReport')}</dd>
        <dt>{t('report.history.number')}</dt><dd>#{item.id}</dd>
        <dt>{t('report.history.when')}</dt><dd>{whenText(item.createdAt)}</dd>
        {cleanup(item, t)}
      </dl>
    </div>
  );
}

export default function ReportHistory({ api, me, admin = false, onToast, onUsersChanged }) {
  const { t } = useT();
  const [status, setStatus] = useState('');
  const [result, setResult] = useState({ items: [], next: null });
  const [activeReport, setActiveReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [more, setMore] = useState(false);
  const [error, setError] = useState(null); // null | { more: 다음 쪽을 읽다 실패했는지, cause: 오류 }
  const again = useReread();
  // 사용 중지: 사용자 관리와 같은 확인 창·같은 요청. 서버가 신고도 함께 '처리 완료'로 바꿔요. [되돌리기]는 이 요청으로 실제로 중지했을 때만 나와요.
  const [asking, setAsking] = useState(null); // { item, note }
  const [heard, say] = useSaid(!!asking);
  const [drafts] = useState(() => new Map()); // 신고 번호 → 저장하지 않은 양식(접었다 펴도 메모를 잃지 않게)
  const use = useTargetUse({ api, drafts, setResult });
  const failed = (e) => onToast?.(e.message, null, 'error');
  const suspend = async () => {
    try {
      const { changed, text, undo } = await use.suspend(asking.item, asking.note);
      onToast?.(text, null, changed ? 'info' : 'note', undo ? { label: t('settings.users.undo'), run: () => undo().then((back) => { if (back.text) onToast?.(back.text, null, 'note'); onUsersChanged?.(); }).catch(failed) } : undefined);
      onUsersChanged?.();
    } catch (e) { failed(e); }
    setAsking(null);
  };
  const reuse = (item) => use.reuse(item).then(() => onUsersChanged?.()).catch(failed);
  // 늦게 온 응답이 새 응답을 덮지 않게 요청마다 번호를 매깁니다(상태 바꾸기·당겨서 새로 고침이 겹칠 때).
  const seq = useRef(0);
  const fetchPage = useCallback((before) => {
    const query = new URLSearchParams();
    if (status) query.set('status', status);
    if (before) query.set('before', String(before));
    const path = admin ? '/api/admin/reports' : '/api/reports';
    const search = query.toString();
    return use.read(() => api('GET', search ? path + '?' + search : path));
  }, [admin, api, status, use.read]);
  useEffect(() => {
    const mine = ++seq.current;
    setLoading(true);
    if (!again.again.current) setError(null);
    fetchPage(null).then((page) => {
      if (mine === seq.current) { setResult({ items: page.items, next: page.next, overdue: page.overdue }); setError(null); }
    }).catch((e) => {
      if (mine === seq.current) setError({ more: false, cause: e });
    }).finally(() => { if (mine === seq.current) { setLoading(false); again.done(); } });
    return () => { seq.current += 1; };
  }, [fetchPage, again.tick]); // eslint-disable-line react-hooks/exhaustive-deps
  // 목록 새로 고침은 위로 당겨서(단추 없음). 실패하면 짧은 알림 줄로 알리고 조용히 다시 읽으며, 보던 목록과 펼친 상세는 그대로 둡니다.
  const pull = usePullRefresh(async () => {
    const mine = ++seq.current;
    try {
      const page = await fetchPage(null);
      if (mine !== seq.current) return;
      setError(null);
      setResult({ items: page.items, next: page.next, overdue: page.overdue });
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  });
  const loadMore = () => {
    const mine = seq.current;
    const { next } = result; // 그사이 목록을 새로 읽었으면 이어 붙이지 않아요(사이 줄이 빠짐)
    setMore(true);
    return fetchPage(next).then((page) => {
      if (mine === seq.current) { setResult((prior) => (prior.next !== next ? prior : { items: [...prior.items, ...page.items], next: page.next, overdue: page.overdue })); setError(null); }
    }).catch((e) => {
      if (mine === seq.current) setError({ more: true, cause: e });
    }).finally(() => setMore(false));
  };
  // 못 읽음: 보일 신고가 없으면 목록 자리 가운데, 있으면 한 줄. 다음 쪽이 실패했으면 목록 끝(더 보기 자리)에서 그 쪽만 다시(폰과 같음).
  return (
    // 당겨서 새로 고침 표시는 간격(grid gap)이 있는 목록 칸 바깥 맨 위에 둡니다(나타날 때 목록이 간격만큼 튀지 않게).
    <section className="reports-wrap" aria-label={admin ? t('report.history.adminList') : t('report.history.myList')} aria-busy={loading}>
      <PullRefresh pull={pull} />
      {admin && heard}
      {asking && <Confirm title={t('settings.users.askDisable', { name: asking.item.targetName })} onClose={() => setAsking(null)} onConfirm={suspend} />}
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
        {loading && !error && !result.items.length && <p className="report-intro" role="status"><LoadingText /></p>}
        {admin && result.overdue > 0 && <p className="report-error rep-warn" role="status"><Icon.Clock size={15} />{t('report.history.overdue', { n: result.overdue })}</p>}
        {!loading && !error && !result.items.length && <p className="report-intro list-empty">{t('report.history.empty')}</p>}
        {result.items.map((item) => {
          const on = activeReport === item.id;
          const toggle = () => setActiveReport(on ? null : item.id);
          return <article className={`report-card${on ? ' open' : ''}`} key={item.id}>
            {/* 줄을 누르면 자세히 펼치기(따로 [확인] 단추 없음). 제목은 무슨 신고인지(까닭), 번호와 기록 삭제는 펼친 곳에만 */}
            <div className="rep-head rep-toggle" role="button" tabIndex={0} aria-expanded={on} onClick={toggle}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } }}>
              <span className={`rep-ic ${item.kind}`} aria-hidden="true">{item.kind === 'message' ? <Icon.Chat size={15} /> : <Icon.Person size={15} />}</span>
              <div className="rep-lt">
                <strong>{reasonOf(item)}<span className={`rep-st ${item.status}`}>{REPORT_STATES[item.status]}</span></strong>
                <small>{[t(item.kind === 'message' ? 'report.history.message' : 'report.history.user'), targetOf(item, t)].filter(Boolean).join(' · ')} · <time dateTime={item.createdAt}>{whenText(item.createdAt)}</time></small>
              </div>
              <span className="rep-chev" aria-hidden="true">{on ? <Icon.Down size={14} /> : <Icon.Right size={14} />}</span>
            </div>
            {!admin && on && <ReportDetail item={item} />}
            {admin && on && (
              // 상태로 거르던 중 저장해도 줄은 그 자리에 두고 새 상태를 보여요(말없이 사라지지 않게, MA7-15). 다시 거르거나 당기면 빠져요.
              <ReportReview item={item} api={api} me={me} drafts={drafts} busy={use.saving(item.id)} setBusy={(on) => use.setSaving(item.id, on)} onLost={use.lose} onSuspend={(x, note) => setAsking({ item: x, note })} onReuse={reuse} onMissed={(text, tone) => onToast?.(text, null, tone)} onSaved={(saved, overdue) => {
                settleDraft(drafts, saved);
                use.put(saved, { report: saved, overdue });
                (saved.status === item.status ? onToast : say)?.(t('report.history.saved', { state: REPORT_STATES[saved.status] })); // 바뀐 상태는 줄에 바로 보여 화면 읽기에만 알려요
              }} onFresh={(old, fresh) => {
                use.put(old, { report: fresh });
                if (!fresh) onToast?.(t('report.history.gone'), null, 'note');
              }} />
            )}
          </article>;
        })}
        {error?.more && <FailRow beside error={error.cause} onRetry={loadMore} />}
        {error && !error.more && (result.items.length ? <FailRow later error={error.cause} onRetry={again.reread} /> : <LoadFail error={error.cause} onRetry={again.reread} />)}
        {result.next && !error?.more && <button type="button" className="btn" disabled={loading || more} onClick={loadMore}>{more ? <><i className="spin sm" aria-hidden="true" />{t('report.history.loading')}</> : t('report.history.more')}</button>}
      </div>
    </section>
  );
}

// 설정 › 내 신고·차단한 사용자의 폰 화면. 데이터 규칙은 Mac 과 같지만(GET /api/reports·/api/me/blocks) 폰의 설정 묶음 모양으로 그립니다:
// 내 신고는 거르기 아이콘(누르면 상태 시트) + 한 카드 안의 줄(까닭·상태 · 무엇을·누구를·날짜, 줄을 누르면 자세히) + 내리면 저절로 이전 신고 + 안내 글,
// 차단한 사용자는 한 카드 안의 줄(줄을 누르거나 왼쪽으로 밀면 [차단 해제] 확인 시트). 목록 새로 고침은 화면(Page onPull)을 당겨서: pullRef 에 다시 읽기를 걸어 둬요.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Avatar, Busy, Choice, ConfirmSheet, ErrorState, FailRow, HelpFold, Icon, IconButton, MoreRow, Sheet, SheetFooter, errorText, haptic } from './parts.jsx';
import { softFocus } from './softFocus.js';
import { SwipeRow } from './SwipeRow.jsx';
import LoadingText from '@app/components/LoadingText.jsx';
import { REPORT_NOTE_MAX, REPORT_REASONS, REPORT_STATES, canSuspend, movedText, refused, reportMoved, reporterText, saveReview, suspended } from '@app/lib/reports.js';
import { settleDraft, useReviewForm, useTargetUse } from '@app/lib/reportTarget.js';
import { dateText, whenText } from '@app/lib/format.js';
import { useT } from '@app/lib/i18n.jsx';
import { useSaid } from '@app/lib/useSaid.jsx';
import './reportsBlocks.css';

const noop = () => {};
// "오늘 오후 4:20" · "어제" · "11월 21일" (오늘이면 시각만 오므로 '오늘 {time}' 으로 풀고, 날짜는 해마다 같은 월·일만)
const TRACK = ['new', 'reviewing', 'resolved'];
const reasonOf = (item) => REPORT_REASONS[item.reason] || item.reason;
const UNBLOCK_ACT = { id: 'unblock', label: 'misc.block.unblock', tone: 'accent' };

// 신고한 글·설명 한 토막: 옅은 이름표 아래 글
const Said = ({ label, children }) => <div className="rep-said"><b>{label}</b>{children}</div>;
const targetOf = (item, t) => (item.targetDeleted ? t('common.deletedAccount') : item.targetName || '');
const cleanupRow = (item, t) => (item.expiresAt ? <div><dt>{t('report.history.cleanup')}</dt><dd>{t('report.history.after', { date: dateText(item.expiresAt) })}</dd></div> : null);

/** 내 신고 하나(제목은 신고한 까닭). 처리한 사람은 서버가 신고한 사람에게 주지 않아요. */
export function ReportDetail({ item }) {
  const { t } = useT();
  const now = item.status === 'dismissed' ? 2 : Math.max(0, TRACK.indexOf(item.status));
  const labels = [REPORT_STATES.new, REPORT_STATES.reviewing, item.status === 'dismissed' ? REPORT_STATES.dismissed : REPORT_STATES.resolved];
  const target = targetOf(item, t);
  return (
    <>
      <ol className="rpt-track" aria-label={t('report.history.track')}>
        {labels.map((label, i) => <li key={label} className={i < now ? 'done' : i === now ? 'now' : ''} aria-current={i === now ? 'step' : undefined}><i>{i < now || (i === now && now === 2) ? <Icon.Check size={10} /> : null}</i>{label}</li>)}
      </ol>
      {item.excerpt ? <Said label={t('report.history.messageOf', { name: target || t('report.history.user') })}><blockquote className="selectable">{item.excerpt}</blockquote></Said> : null}
      <dl className="rep-facts">
        {target && !item.excerpt ? <div><dt>{t('report.history.target')}</dt><dd>{target}</dd></div> : null}
        <div><dt>{t('room.dlg.type')}</dt><dd>{t(item.kind === 'message' ? 'report.history.messageReport' : 'report.history.userReport')}</dd></div>
        <div><dt>{t('report.history.number')}</dt><dd>#{item.id}</dd></div>
        <div><dt>{t('report.history.when')}</dt><dd>{whenText(item.createdAt)}</dd></div>
        {cleanupRow(item, t)}
      </dl>
    </>
  );
}

// 신고 관리(운영자, Mac ReportHistory admin 의 ReportReview 와 같은 값·요청): 신고한 글이 먼저 + 처리 상태 + 운영자 전용 메모 + [저장]. 번호와 사람은 '자세한 정보' 안에 접어 둬요.
// 저장하는 사이 다른 관리자가 먼저 바꿨으면(report_version_changed) 지금 상태를 다시 읽어 알리고, 적던 메모와 고른 상태는 그대로 둬요.
// onMissed(글, 톤): 저장하는 사이 이 신고를 닫았는데 저장되지 않았을 때, 화면 대신 알림 줄로 알려요.
// drafts·me: 저장하지 않은 메모와 보는 앱 관리자의 번호(lib/reportTarget.js useReviewForm). busy·setBusy: 저장 중인지(목록이 들고 있음, useTargetUse). onLost(item): 저장했는지 알 수 없는 신고. onSuspend 가 없거나 서버가 할 수 있다고 하지 않으면 사용 중지는 두지 않아요.
const NO_DRAFTS = new Map();
export function ReportReview({ item, api, me, drafts = NO_DRAFTS, busy = false, setBusy = noop, onSaved, onFresh = noop, onLost = noop, onClose, onSuspend = null, onReuse = noop, onError = noop, onMissed = noop }) {
  const { t } = useT();
  const [{ status, note, theirs }, change, moved] = useReviewForm(item, drafts, me);
  const [error, setError] = useState('');
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => setError(''), [item.version]); // 다시 읽어 판이 바뀌면 앞 실패는 지난 일이에요
  // 안내가 뜨면 내가 고른 상태로: 보이는 칸이 줄어 밀려났으면 굴려 보이고, 저장하는 동안 꺼진 단추에서 놓친 초점도 시트 안에 둬요
  const states = useRef(null);
  useEffect(() => {
    if (!theirs && !error) return;
    const picked = states.current?.querySelector('input:checked');
    if (theirs) picked?.closest('label')?.scrollIntoView?.({ block: 'nearest' });
    if (document.activeElement === document.body) softFocus(picked);
  }, [theirs, error]);
  const inFlight = useRef(false); // 화면이 다시 그려지기 전에 두 번 눌러도 한 번만
  const save = async () => {
    if (busy || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      const { report, overdue } = await saveReview(api, item, status, note, me);
      haptic('ok');
      onSaved(report, overdue);
    } catch (err) {
      haptic('bad');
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
      else onMissed(text, 'bad');
    } finally { inFlight.current = false; setBusy(false); }
  };
  const unchanged = status === item.status && note === (item.resolutionNote || '');
  const warn = theirs && movedText(theirs, { status, note }, t);
  const target = targetOf(item, t) || t('report.history.user');
  const off = suspended(item);
  // 신고된 사람: 사용자 관리와 같은 줄 모양에, 할 수 있을 때만 [사용 중지] · [다시 사용]
  const person = onSuspend && canSuspend(item) ? (
    <Said label={t('report.history.target')}>
      <div className="rep-person">
        <Avatar id={item.targetUserId} name={target} size="sm" />
        <span className="rep-who" id="rep-who"><b className="selectable">{target}</b>{off ? <small>{t('settings.users.disabled')}</small> : null}</span>
        {off ? <Busy className="btn sm" aria-describedby="rep-who" onClick={() => onReuse(item)} onError={onError}>{t('settings.users.reactivate')}</Busy>
          : <button type="button" className="btn sm danger" aria-haspopup="dialog" aria-describedby="rep-who" disabled={busy} onClick={() => { haptic('tap'); onSuspend(item, note); }}>{t('settings.users.disableAct')}</button>}
      </div>
    </Said>
  ) : null;
  return (
    <>
      {/* 발췌는 신고한 사람이 직접 보낸 글이라(서버는 원문을 못 읽음) 그렇게 말해요 */}
      {item.excerpt
        ? <Said label={t('report.history.excerptOf', { name: target })}><blockquote className="selectable">{item.excerpt}</blockquote></Said>
        : person || <Said label={t('report.history.target')}><p className="selectable">{target}</p></Said>}
      {item.note ? <Said label={t('report.history.reporterNote')}><p className="selectable">{item.note}</p></Said> : null}
      {item.excerpt ? person : null}
      <fieldset className="rep-review" disabled={busy}>
        <legend>{t('report.history.status')}</legend>
        <div ref={states} role="radiogroup" aria-label={t('report.history.status')}>
          {Object.entries(REPORT_STATES).map(([value, label]) => <Choice key={value} name="rep-state" checked={status === value} label={label} onChange={() => change({ status: value })} />)}
        </div>
        {!item.targetDeleted ? <label className="rep-note-field"><span>{t('report.history.opNote')}</span><textarea rows={3} maxLength={REPORT_NOTE_MAX} value={note} onChange={(e) => change({ note: e.target.value })} /></label> : null}
      </fieldset>
      <HelpFold className="rep-more" title={t('report.history.details')}>
        <dl className="rep-facts">
          <div><dt>{t('report.history.number')}</dt><dd>#{item.id}</dd></div>
          <div><dt>{t('report.history.when')}</dt><dd>{whenText(item.createdAt)}</dd></div>
          {reporterText(item, t) ? <div><dt>{t('report.history.reporter')}</dt><dd>{reporterText(item, t)}</dd></div> : null}
          {item.messageId ? <div><dt>{t('report.history.message')}</dt><dd>{t('report.history.messageRef', { room: item.roomId, id: item.messageId })}</dd></div> : null}
          {item.reviewerId ? <div><dt>{t('report.history.reviewer')}</dt><dd>{item.reviewerName || t('report.history.operator', { id: item.reviewerId })}</dd></div> : null}
          {cleanupRow(item, t)}
        </dl>
      </HelpFold>
      <SheetFooter>
        {warn ? <p className="inline-error rep-warn" role="alert">{warn}</p> : null}
        {error ? <p className="inline-error" role="alert">{error}</p> : null}
        <div className="sheet-actions">
          <button type="button" className="btn text lg" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="btn primary lg" aria-busy={busy} disabled={busy || unchanged} onClick={save}>{busy ? <><i className="spin md" aria-hidden="true" />{t('report.history.saving')}</> : t('report.history.save')}</button>
        </div>
      </SheetFooter>
    </>
  );
}

export function ReportsList({ api, me, toast = noop, initial = null, admin = false, pullRef = null, filterSlot = null }) {
  const { t } = useT();
  const [status, setStatus] = useState('');
  const [result, setResult] = useState(initial || { items: [], next: null });
  const [loading, setLoading] = useState(!initial);
  const [more, setMore] = useState('');
  const [moreFail, setMoreFail] = useState(null); // 이어 읽기 실패(목록 끝의 한 줄이 말함)
  const [error, setError] = useState('');
  const [detail, setDetail] = useState(null);
  const [review, setReview] = useState(null);
  const [heard, say] = useSaid(!!review);
  const [drafts] = useState(() => new Map()); // 신고 번호 → 저장하지 않은 양식(밀어 닫았다 다시 열어도 메모를 잃지 않게. [취소]는 저장 중이 아니면 버려요)
  const use = useTargetUse({ api, drafts, setResult,
    onItem: (item, report, status) => setReview((x) => (!x ? x : x.id === item.id ? report : x.targetUserId === item.targetUserId ? { ...x, targetStatus: status } : x)) });
  const seq = useRef(0); // 늦게 온 응답이 새 응답을 덮지 않게
  // 운영자(신고 관리)는 서버에서 상태로 거르고(Mac 과 같음), 내 신고는 받은 목록에서 걸러요.
  const fetchPage = useCallback((before) => {
    const query = new URLSearchParams();
    if (admin && status) query.set('status', status);
    if (before) query.set('before', String(before));
    const path = admin ? '/api/admin/reports' : '/api/reports';
    return use.read(() => api('GET', query.toString() ? `${path}?${query}` : path));
  }, [api, admin, admin ? status : '', use.read]);
  useEffect(() => {
    const mine = ++seq.current;
    setLoading(true);
    setError('');
    setMoreFail(null);
    fetchPage(null).then((page) => { if (mine === seq.current) setResult({ items: page.items, next: page.next, overdue: page.overdue }); })
      .catch((err) => { if (mine === seq.current) setError(err || new Error()); })
      .finally(() => { if (mine === seq.current) setLoading(false); });
    return () => { seq.current += 1; };
  }, [fetchPage]);
  // 당겨서 새로 고침·[다시 시도]: 읽는 동안 보이던 것은 그대로 두고 실패는 던져요
  const refresh = async () => {
    const mine = ++seq.current;
    try {
      const page = await fetchPage(null);
      if (mine !== seq.current) return;
      setError('');
      setResult({ items: page.items, next: page.next, overdue: page.overdue });
      setMore('');
      setMoreFail(null);
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  };
  if (pullRef) pullRef.current = refresh;
  const loadMore = async () => {
    if (more === 'busy') return;
    if (!result.next) return;
    const mine = seq.current;
    const { next } = result; // 그사이 목록을 새로 읽었으면 이어 붙이지 않아요(사이 줄이 빠짐)
    setMore('busy');
    try {
      const page = await fetchPage(next);
      if (mine === seq.current) setResult((prior) => (prior.next !== next ? prior : { items: [...prior.items, ...page.items], next: page.next, overdue: page.overdue }));
      setMoreFail(null);
    } catch (err) { setMoreFail(err || new Error()); } finally { setMore(''); }
  };
  const [filtering, setFiltering] = useState(false);
  // 목록 끝 표지가 보이면 이전 신고를 더 읽어요(IntersectionObserver 가 없는 곳에서는 읽지 않음)
  const endRef = useRef(null);
  const moreRef = useRef(loadMore);
  moreRef.current = loadMore;
  const moreState = useRef(more); // 실패한 뒤에는 저절로 되풀이하지 않고 다시 누를 때만
  moreState.current = more;
  useEffect(() => {
    const el = endRef.current;
    if (!el || typeof IntersectionObserver !== 'function') return undefined;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting) && moreState.current !== 'fail') void moreRef.current(); }, { rootMargin: '200px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [result.next, result.items.length]);
  const shown = admin ? result.items : result.items.filter((item) => !status || item.status === status);
  // 사용 중지: 사용자 관리와 같은 확인 시트. 서버가 신고도 함께 '처리 완료'로 바꾸면 시트를 닫고, 그사이 다른 관리자가 처리해 바꾸지 않았으면 지금 상태를 보여 준 채 열어 둬요.
  const [asking, setAsking] = useState(null); // { item, note }
  const failed = (e) => { haptic('bad'); toast(errorText(e), 'bad'); };
  const suspend = async () => {
    const { changed, text, undo } = await use.suspend(asking.item, asking.note);
    haptic(changed ? 'ok' : 'bad');
    setAsking(null);
    if (changed) setReview(null);
    toast(text, changed ? '' : 'note', 0, undo ? { label: t('settings.users.undo'), onClick: () => undo().then((back) => { if (back.text) toast(back.text, 'note'); }).catch(failed) } : undefined);
  };
  const empty = !loading && !error && !result.items.length;
  return (
    <section className="reports-wrap" aria-label={admin ? t('report.history.adminList') : t('report.history.myList')} aria-busy={loading}>
      {loading && !result.items.length ? <p className="rep-note" role="status"><LoadingText /></p> : null}
      {/* 못 불러왔고 빈 화면이면 가운데 '불러오지 못했어요' + [다시 시도]. 목록이 있으면 스스로 더 읽어 보고도 안 될 때만 한 줄 */}
      {error && !loading && !result.items.length ? <ErrorState error={error} onRetry={() => refresh().catch((err) => setError(err || new Error()))} /> : error && !loading ? <FailRow above later error={error} onRetry={() => refresh().catch((err) => setError(err || new Error()))} /> : null}
      {/* 빈 상태는 설정 하위 화면 공통: 카드 안 한 줄 + 카드 아래 설명(점검 PX-013) */}
      {admin ? heard : null}
      {admin && result.overdue > 0 ? <p className="rep-err rep-warn" role="status"><Icon.Clock size={15} /> {t('report.history.overdue', { n: result.overdue })}</p> : null}
      {empty && !(admin && status) ? <div className="section-body"><p className="section-empty">{t('report.history.empty')}</p></div> : null}
      {result.items.length || (admin && status) ? (
        <>
          {/* 상태 거르기는 아이콘 하나(누르면 상태 시트). 화면 머리 오른쪽 자리(filterSlot)가 있으면 거기에(알림 화면의 거르기와 같은 자리),
              없으면 목록 위 한 줄에. 거르는 중이면 그 상태 이름을 목록 위 왼쪽에 */}
          {filterSlot ? createPortal(<IconButton icon="Filter" label={t('report.history.filter')} className={`rep-filter-btn${status ? ' on' : ''}`} onClick={() => setFiltering(true)} />, filterSlot) : null}
          {filterSlot ? (status ? <p className="rep-filter-note"><Icon.Filter size={15} /><span>{REPORT_STATES[status]}</span></p> : null) : (
            <div className="rep-filter">
              {status ? <span className="rep-filter-now">{REPORT_STATES[status]}</span> : null}
              <IconButton icon="Filter" label={t('report.history.filter')} className={status ? 'on' : ''} onClick={() => setFiltering(true)} />
            </div>
          )}
          {/* 제목은 무슨 신고인지(까닭). 번호와 기록 삭제는 자세히에만 */}
          {shown.length ? (
            <div className="section-body">
              {shown.map((item) => (
                <button type="button" className="nav-row rep-row" key={item.id} aria-haspopup="dialog" onClick={() => { haptic('tap'); if (admin) setReview(item); else setDetail(item); }}>
                  <span className="nav-text">
                    <span className="nav-title">{reasonOf(item)}</span>
                    <span className="nav-sub">{[t(item.kind === 'message' ? 'report.history.message' : 'report.history.user'), targetOf(item, t)].filter(Boolean).join(' · ')} · <time dateTime={item.createdAt}>{whenText(item.createdAt)}</time></span>
                  </span>
                  <span className={`rep-state ${item.status}`}>{REPORT_STATES[item.status]}</span>
                </button>
              ))}
            </div>
          ) : null}
          {!shown.length && !loading ? <p className="rep-note">{t('mobile.reports.noneInStatus')}</p> : null}
          {/* 이전 신고: 목록 끝이 보이면 저절로 더 읽어요(단추 없음). 못 읽으면 그 자리 한 줄 */}
          {moreFail ? <MoreRow failed error={moreFail} onMore={loadMore} /> : result.next ? <p ref={endRef} className="rep-note center" role="status">{more === 'busy' ? <><i className="spin sm" aria-hidden="true" />{t('report.history.loading')}</> : null}</p> : null}
          {admin ? null : <p className="rep-foot">{t('mobile.reports.foot')}</p>}
        </>
      ) : null}
      <Sheet open={filtering} onClose={() => setFiltering(false)} title={t('report.history.filter')}>
        <div role="radiogroup" aria-label={t('report.history.filter')}>
          {[['', t('report.history.allStates')], ...Object.entries(REPORT_STATES)].map(([value, label]) => (
            <Choice key={value || 'all'} name="rep-status" checked={status === value} label={label} onSame={() => setFiltering(false)}
              onChange={() => { setFiltering(false); setStatus(value); if (admin) setResult({ items: [], next: null }); }} />
          ))}
        </div>
      </Sheet>
      <Sheet open={!!review} onClose={() => setReview(null)} title={review ? reasonOf(review) : ''}>
        {/* 상태로 거르던 중 저장해도 줄은 그 자리에 두고 새 상태를 보여요(말없이 사라지지 않게). 다시 거르거나 당기면 빠져요. */}
        {review ? <ReportReview key={review.id} item={review} api={api} me={me} drafts={drafts} busy={use.saving(review.id)} setBusy={(on) => use.setSaving(review.id, on)} onLost={use.lose} onMissed={toast} onClose={() => { if (!use.saving(review.id)) drafts.delete(review.id); setReview(null); }}
          onSuspend={(item, note) => setAsking({ item, note })} onError={failed} onReuse={async (item) => { await use.reuse(item); haptic('ok'); }} onSaved={(saved, overdue) => {
          settleDraft(drafts, saved);
          use.put(saved, { report: saved, overdue });
          setReview((x) => (x?.id === saved.id ? null : x)); // 기다리는 사이 다른 신고를 열었으면 그 시트는 그대로
          (saved.status === review.status ? toast : say)(t('report.history.saved', { state: REPORT_STATES[saved.status] })); // 바뀐 상태는 줄에 바로 보여 화면 읽기에만 알려요
        }} onFresh={(old, fresh) => {
          use.put(old, { report: fresh });
          if (!fresh) toast(t('report.history.gone'), 'note');
        }} /> : null}
      </Sheet>
      <ConfirmSheet open={!!asking} onClose={() => setAsking(null)} title={asking ? t('settings.users.askDisable', { name: asking.item.targetName }) : ''} onConfirm={suspend} onError={(e) => { setAsking(null); failed(e); }} />
      <Sheet open={!!detail} onClose={() => setDetail(null)} title={detail ? reasonOf(detail) : ''}>
        {detail ? <ReportDetail item={detail} /> : null}
      </Sheet>
    </section>
  );
}

export function BlockedList({ api, toast = noop, initial = null, pullRef = null }) {
  const { t } = useT();
  const [items, setItems] = useState(initial);
  const [error, setError] = useState('');
  const seq = useRef(0);
  useEffect(() => {
    const mine = ++seq.current;
    setError('');
    api('GET', '/api/me/blocks').then((out) => { if (mine === seq.current) setItems(out.items); })
      .catch((e) => { if (mine === seq.current) setError(e || new Error()); });
    return () => { seq.current += 1; };
  }, [api]);
  const refresh = async () => {
    const mine = ++seq.current;
    const out = await api('GET', '/api/me/blocks');
    if (mine !== seq.current) return;
    setError('');
    setItems(out.items);
  };
  if (pullRef) pullRef.current = refresh;
  // 줄을 누르거나 밀면 Mac 처럼 한 번 묻고(misc.block.askUnblock) 풀어요. 실패하면 시트를 닫고 알림 줄.
  const [asking, setAsking] = useState(null);
  const unblock = async (person) => {
    await api('DELETE', `/api/me/blocks/${person.userId}`);
    haptic('ok');
    setItems((prior) => prior.filter((item) => item.userId !== person.userId));
    setAsking(null);
  };
  return (
    <section className="reports-wrap" aria-label={t('misc.block.aria')}>
      {error && !items?.length ? <ErrorState error={error} onRetry={() => refresh().catch((e) => setError(e || new Error()))} /> : error ? <FailRow above later error={error} onRetry={() => refresh().catch((e) => setError(e || new Error()))} /> : null}
      {!items && !error ? <p className="rep-note" role="status"><LoadingText /></p> : null}
      {items && !items.length ? <div className="section-body"><p className="section-empty">{t('misc.block.empty')}</p></div> : null}
      {items?.length ? (
        <>
          <ul className="section-body block-list">
            {items.map((person) => (
              <SwipeRow key={person.userId} id={`block-${person.userId}`} className="block-li" trail={[UNBLOCK_ACT]} onAct={() => setAsking(person)}>
                <button type="button" className="block-row" onClick={() => { haptic('tap'); setAsking(person); }} aria-label={t('misc.block.askUnblock', { name: person.name })}>
                  <Avatar id={person.userId} name={person.name} size="sm" />
                  <span className="tx"><b>{person.name}</b><small>{t('mobile.reports.blockedOn', { date: dateText(person.createdAt) })}</small></span>
                  <span className="block-act" aria-hidden="true">{t('misc.block.unblock')}</span>
                </button>
              </SwipeRow>
            ))}
          </ul>
          <p className="section-foot">{t('mobile.reports.blockFoot')}</p>
        </>
      ) : null}
      <ConfirmSheet open={!!asking} onClose={() => setAsking(null)} title={asking ? t('misc.block.askUnblock', { name: asking.name }) : ''} danger={false}
        confirm={t('misc.block.unblock')} onConfirm={() => unblock(asking)} onError={(e) => { haptic('bad'); setAsking(null); toast(e.message || t('misc.block.changeFail'), 'bad'); }} />
    </section>
  );
}

// 설정 › 관리: 사용자 관리(앱 관리자·회사 관리자) · 개선 요청(앱 관리자). Mac 설정의 같은 탭(app/src/dialogs/Settings.jsx Users, FeedbackAdmin.jsx)과 같은 서버 요청·문구·확인을 써요.
// 폰 모양: 줄을 누르면 동작 시트(Mac 의 ⋯ 메뉴), 위험한 동작은 ConfirmSheet, 임시 비밀번호는 한 번만 보이는 시트.
import React, { memo, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { reviewGone, signupRequests, userRowsKey } from '@app/lib/org.js';
import { copyText } from '@app/lib/copy.js';
import { confirmAction } from '@app/lib/confirmText.js';
import { num, whenText } from '@app/lib/format.js';
import { FEEDBACK_STATUSES, feedbackPath, kindLabel, statusLabel } from '@app/lib/feedback.js';
import { useT } from '@app/lib/i18n.jsx';
import { APP_AUDIT, ORG_AUDIT, auditWho, useAuditLog } from '@app/lib/auditLog.js';
import { useRowGuard } from '@app/lib/rowGuard.js';
import { useSaid } from '@app/lib/useSaid.jsx';
import { keepPeople } from '@app/lib/profiles.js';
import { Avatar, Busy, Choice, ConfirmSheet, ErrorState, FailRow, Icon, MoreRow, NavRow, NotLoadedRow, PushedScreen, RetryButton, Section, Sheet, SheetAction, SheetFooter, Skeleton, SlideGroup, Switch, errorText, haptic } from './parts.jsx';
import { softFocus } from './softFocus.js';
import { Page } from './Me.jsx';
import { SearchField } from './tabParts.jsx';
import { actionsOf, canHide, canShow, joinNow, keepSame, matches, peopleOf, rolesOf, staffOf } from './usersAdmin.js';
import { useFadeEdges } from './ChatGroups.jsx';
import './orgAdmin.css';
import './reportsBlocks.css';

/** 닫히는 동안에도 마지막에 보이던 것을 그대로 그려요(시트가 내려가며 비지 않게). */
function useLast(value) {
  const last = useRef(null);
  if (value) last.current = value;
  return value || last.current;
}

const FEW = 8; // 이보다 많으면(한눈에 다 보이지 않으면) 고르는 시트와 안쪽 목록에 찾기 칸이 있어요
const PAGE = 60; // 사람이 많아도 한 번에 그리는 수. 끝이 가까워지면 저절로 이어 그려요
/** 목록을 PAGE 씩 이어 그리기 → [보일 줄, 끝에 둘 표지]. key 가 바뀌면(찾는 말) 처음 쪽부터. */
function useWindowed(list, key) {
  const [more, setMore] = useState({ key, n: PAGE });
  const n = more.key === key ? more.n : PAGE;
  const end = useRef(null);
  const left = n < list.length;
  useEffect(() => {
    if (!left || !end.current || typeof IntersectionObserver !== 'function') return undefined;
    const io = new IntersectionObserver((seen) => { if (seen.some((x) => x.isIntersecting)) startTransition(() => setMore({ key, n: n + PAGE })); }, { root: end.current.closest('.sheet-items, .scroll'), rootMargin: '800px 0px' }); // 굴리는 칸을 기준으로 해야 끝에 닿기 전에 미리 그려요
    io.observe(end.current);
    return () => io.disconnect();
  }, [key, n, left]);
  return [left ? list.slice(0, n) : list, left ? <i ref={end} aria-hidden="true" className="ua-end" /> : null];
}

/** 위 묶음(가입 신청)이 늘거나 줄 때, 그 아래를 보고 있으면 스크롤을 함께 옮겨 보던 줄이 화면에서 움직이지 않게 해요. */
function useStill(key, searching) {
  const box = useRef(null);
  const last = useRef({ top: null, searching });
  useLayoutEffect(() => {
    const el = box.current;
    const top = el ? el.offsetTop : null;
    const scroll = el?.closest('.scroll');
    const was = last.current;
    if (scroll && top !== null && was.top !== null && was.searching === searching && scroll.scrollTop > was.top) scroll.scrollTop += top - was.top;
    last.current = { top, searching };
  }, [key, searching]);
  return box;
}

/** 한 사람 두 줄: 얼굴 + 이름과 짧은 말 하나 / 이메일(줄을 바꿀 때는 @ 앞에서) */
function PersonLine({ u, role = '', sub = '', id }) {
  return (
    <>
      <Avatar id={u.id} name={u.name} tone={u.tone} photoV={u.photoV} size="lg" />
      <span className="ua-tx" id={id}>
        <span className="ua-name"><b>{u.name}</b>{role ? <span>{role}</span> : null}</span>
        <small>{String(u.email || '').split('@').map((x, i) => (i ? <React.Fragment key={i}><wbr />@{x}</React.Fragment> : x))}</small>
        {sub ? <small>{sub}</small> : null}
      </span>
    </>
  );
}
/** 누르면 시트가 열리는 사람 줄. 바뀐 사람의 줄만 다시 그려요. */
const PersonRow = memo(function PersonRow({ u, role, onOpen }) {
  return <button type="button" className="ua-row ua-main" data-user={u.id} aria-haspopup="dialog" onClick={() => onOpen(u.id)}><PersonLine u={u} role={role} /></button>;
});
/** 보기만 하는 사람 줄. 오른쪽에 단추 하나. 단추에는 by(u)를 붙여, 화면 읽기가 같은 이름의 단추마다 누구의 것인지 함께 읽게 해요. */
const StillRow = ({ u, role, children }) => <div className="ua-row ua-main still" data-user={u.id}><PersonLine u={u} role={role} id={`ua-still-${u.id}`} />{children}</div>;
const by = (u) => ({ 'aria-describedby': `ua-still-${u.id}` });
/** 시트 맨 위: 이메일 전체와 그 사람에게 붙는 말 모두 */
const Who = ({ email, notes }) => <p className="ua-who"><span className="selectable">{email}</span>{notes.length ? <span>{notes.join(' · ')}</span> : null}</p>;

/**
 * 설정 › 사용자 관리(결정 D9·D-30): 사람과 가입 신청을 다루는 한 곳. Mac 설정 › 사용자 관리(app/src/dialogs/Settings.jsx Users)와 같은 요청·문구.
 * 앱 관리자: 가입 승인·공용 이메일 스위치, 모든 가입 신청(회사 신청 포함, 다른 회사 관리자가 승인할 신청은 보기만), 모든 사람, 사용 중지, 바꾼 기록.
 * 회사 관리자: 회사 가입 방법, 회사 가입 신청, 관리자(대표만)·숨긴 사람·회사 워크스페이스만 쓰는 사람, 회사의 바꾼 기록, 자기 회사 사람. 둘 다면 한 화면에 모두.
 * 차례: 찾기 칸 → 가입 신청(있을 때만) → 들어가는 줄 → 사람. 찾는 동안에는 찾은 것만 보여요. 안쪽 화면은 이 화면을 덮어 그려, 돌아오면 보던 자리예요.
 */
export function UsersAdminPage({ room, me, toast, onBack, onProfile }) {
  const { t } = useT();
  const [data, setData] = useState(null); // { users(앱 관리자가 아니면 null), org, pending, settings }
  const [orgFailed, setOrgFailed] = useState(false); // 회사 정보만 못 읽음: 회사 묶음을 말없이 숨기지 않고 알려요(PA7-40)
  const [problem, setProblem] = useState(null);
  const [row, setRow] = useState(0); // 동작 시트를 연 사람
  const [req, setReq] = useState(0); // 자세히 보는 가입 신청
  const [ask, setAsk] = useState(null); // 확인 시트 { title, note, confirm, danger, run }
  const [temp, setTemp] = useState(null); // 방금 만든 임시 비밀번호 { u, password, expiresAt }
  const [copied, setCopied] = useState(false);
  const [page, setPage] = useState(''); // 들어간 화면: join · admins · hidden · scope · disabled · audit
  const [q, setQ] = useState('');
  const known = useRef(null); // 앞서 읽은 회사 정보(이번에 못 읽어도 화면의 회사 묶음을 그대로 둬요)
  const turn = useRef(0); // 마지막으로 부른 읽기의 답만 그려요
  const asAdmin = me?.isAdmin === true;
  const fetchAll = useCallback(async () => {
    const mine = ++turn.current;
    try {
      let org = known.current;
      let missed = null;
      try { org = keepPeople(await room.api('GET', '/api/org')); } catch (e) { if (e?.status !== 404) missed = e; }
      let manages = !!org && !org.isPublic && org.me?.orgAdmin === true;
      let denied = null; // 그사이 앱 관리자에서 내려왔으면 앱 관리자의 것만 빼고 보여요
      const app = (url) => (asAdmin ? room.api('GET', url).catch((e) => { if (e?.code !== 'not_admin') throw e; denied = e; return null; }) : null);
      let left = false; // 회사 정보를 읽은 바로 뒤에 회사 관리자에서 내려옴
      const [u, s, p] = await Promise.all([app('/api/admin/users'), app('/api/admin/settings'), manages ? room.api('GET', '/api/org/pending').catch((e) => { if (e?.code !== 'not_org_admin' && e?.code !== 'not_admin') throw e; left = true; return null; }) : null]);
      if (mine !== turn.current) return;
      keepPeople(u);
      if (left) manages = false;
      if (!u && !manages) throw missed || denied || Object.assign(new Error(t('errors.not_admin')), { code: 'not_admin', status: 403 });
      known.current = org;
      setOrgFailed(!!missed);
      setData({ users: u ? u.users : null, org: manages ? org : null, pending: p?.users || [], settings: s ? s.settings : null });
      setProblem(null);
    } catch (e) {
      if (mine !== turn.current) return;
      if (e?.code === 'not_admin') { known.current = null; setData(null); setPage(''); }
      setProblem(e);
      throw e;
    }
  }, [room, asAdmin]); // eslint-disable-line react-hooks/exhaustive-deps
  const load = useCallback(() => fetchAll().catch(() => {}), [fetchAll]);
  useEffect(() => {
    load();
    const on = (m) => { if (m?.kind === 'pending' || m?.kind === 'org_pending') load(); };
    const onEvent = (m) => { if (m?.type === 'users.changed' || m?.type === 'hello') load(); }; // 다른 관리자의 처리·재설정을 마침(Mac 과 같음)
    room.on('notify', on);
    room.on('event', onEvent);
    return () => { turn.current += 1; room.off('notify', on); room.off('event', onEvent); };
  }, [room, load]);
  const alive = useRef(true); // 화면을 나간 뒤 온 답이 다른 화면을 닫지 않게
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const loaded = !!data;
  const { users = null, org = null, pending = [], settings = null } = data || {};
  const app = !!users;
  const company = !!org;
  // 하려던 일이 안 됐으면 목록이 낡았을 수 있어요(다른 관리자가 먼저 바꿈, 답만 못 받음). 알리고 다시 읽어요.
  const fail = (e) => { haptic('bad'); toast(errorText(e), 'bad'); void load(); };
  const patchSettings = async (body) => {
    await room.api('PATCH', '/api/admin/settings', body);
    haptic('ok');
    await load();
  };
  const update = async (u, body, done, undo = null) => {
    const r = await room.api('POST', `/api/admin/users/${u.id}`, body);
    haptic('ok');
    // 이미 다른 관리자가 중지한 사람이면 되돌릴 것이 없고, 되돌리기는 내가 한 중지만 풀어요(서버가 undo 번호로 확인)
    if (body.status === 'disabled' && r?.changed === false) toast(t('settings.users.alreadyOff', { name: u.name }), 'note');
    else if (undo) toast(done, '', 0, { label: t('settings.users.undo'), onClick: () => update(u, r?.undo ? { ...undo.body, undo: r.undo } : undo.body, r?.autoApproveOff ? t('settings.users.joinByOrg') : undefined).catch(fail) }); // 되돌려도 꺼진 바로 가입은 그대로예요
    else if (done) toast(done); // 줄에 바로 보이는 변화는 알림을 띄우지 않아요(D-24)
    await load();
  };
  // 가입 신청 하나: 회사 관리자로 받은 신청은 회사 경로(거절 = rejected), 앱 관리자로 받은 신청은 사용자 경로(거절 = 사용 중지). 누가 할 수 있는지는 서버가 봐요.
  const send = (u, approve) => (u.via === 'org'
    ? room.api('PATCH', `/api/org/users/${u.id}`, { status: approve ? 'active' : 'rejected' })
    : room.api('POST', `/api/admin/users/${u.id}`, { status: approve ? 'active' : 'disabled', from: 'pending' }));
  const going = useRef(new Set()); // 처리 중인 신청: 줄·시트·[모두 승인] 어디서 눌러도 한 번만 보내요
  const byMe = useRef(new Set()); // 내가 처리한 신청: 자세히 보던 시트를 닫을 때 '다른 관리자가 처리했어요'라고 하지 않아요
  const gone = (u) => setData((d) => d && { ...d, pending: d.pending.filter((x) => x.id !== u.id), users: d.users && d.users.filter((x) => x.id !== u.id || x.status !== 'pending') });
  const decide = async (u, approve) => {
    if (going.current.has(u.id)) return;
    going.current.add(u.id);
    byMe.current.add(u.id);
    try {
      await send(u, approve);
      haptic('ok'); // 줄이 바로 빠지고 수가 줄어 알림은 띄우지 않고 화면 읽기에만 알려요
      say(t(approve ? 'settings.users.approved' : 'settings.users.declined', { name: u.name }));
    } catch (e) {
      if (!reviewGone(e)) byMe.current.delete(u.id);
      // 다른 관리자가 먼저 처리한 신청: 줄을 지우고 알려요(다시 눌러도 같은 오류만 나지 않게, PA7-39)
      if (!reviewGone(e)) throw e;
      toast(t('settings.users.alreadyDone', { name: u.name }), 'note');
    } finally { going.current.delete(u.id); }
    gone(u); // 누른 줄을 먼저 빼고, 나머지는 뒤에서 읽어요
    void load();
  };
  // 중간에 실패해도 앞서 승인한 수를 알리고 목록을 다시 읽어요. 그사이 다른 관리자가 처리한 신청은 건너뛰어요.
  const approveAll = async (list) => {
    const mine = list.filter((u) => !going.current.has(u.id));
    mine.forEach((u) => { going.current.add(u.id); byMe.current.add(u.id); });
    let n = 0;
    let err = null;
    try { for (const u of mine) { try { await send(u, true); n += 1; } catch (e) { byMe.current.delete(u.id); if (!reviewGone(e)) throw e; } } } catch (e) { err = e; } finally { mine.forEach((u) => going.current.delete(u.id)); }
    await load();
    if (err) toast(n ? t('ui.approvePartial', { n, failed: mine.length - n }) : errorText(err), 'bad');
    else if (n) { haptic('ok'); say(t('ui.approvedN', { n })); }
  };
  const resetPassword = async (u) => {
    const r = await room.api('POST', `/api/admin/users/${u.id}/reset-password`, {});
    setCopied(false);
    setTemp({ u, password: r.tempPassword, expiresAt: r.expiresAt, code: r.codeBy });
    haptic('ok');
    void load(); // 확인 시트를 바로 닫고 결과를 보여요
  };
  // 구성원 목록에서 숨기기: 앱 관리자는 사용자 경로, 회사 관리자는 회사 경로. say: 결과가 화면에 보이지 않는 곳(사람 시트)에서만 알려요.
  const setHidden = async (u, hidden, say = false) => {
    if (app) await room.api('POST', `/api/admin/users/${u.id}`, { hidden });
    else await room.api('PATCH', `/api/org/users/${u.id}/hidden`, { hidden });
    haptic('ok');
    if (say && hidden) toast(t('settings.users.hidden', { name: u.name }), '', 0, { label: t('settings.users.undo'), onClick: () => setHidden(u, false).catch(fail) });
    else if (say) toast(t('mobile.admin.shown', { name: u.name }));
    await load();
  };
  const setSubAdmin = async (u, sub) => {
    await room.api('PATCH', `/api/org/admins/${u.id}`, { sub });
    haptic('ok');
    await load();
  };
  // 계정마다 전체 워크스페이스에 다시 열거나 회사 워크스페이스만 쓰게 하기(관리자 계정은 아님).
  const setScope = async (u, on, say = false) => {
    await room.api('PATCH', `/api/org/users/${u.id}/scope`, { companyOnly: on });
    haptic('ok');
    if (say) toast(t(on ? 'mobile.admin.scoped' : 'mobile.admin.unscoped', { name: u.name }));
    await load();
  };
  const transfer = async (u) => {
    await room.api('PATCH', `/api/org/admins/main/${u.id}`, {});
    haptic('ok');
    toast(t('settings.org.handedOff', { name: u.name }));
    if (app) await load(); else if (alive.current) onBack(); // 넘기면 나는 일반 구성원이라 여기서 할 일이 없어요
  };
  const askScope = (u, on, say) => ({ title: t(on ? 'settings.org.askScopeClose' : 'settings.org.askScopeOpen', { name: u.name }), confirm: t(on ? 'settings.org.scopeMake' : 'settings.org.scopeOpen'), danger: false, run: () => setScope(u, on, say) });

  const prior = useRef([]);
  const people = useMemo(() => { prior.current = keepSame(prior.current, peopleOf(users, org)); return prior.current; }, [users, org]);
  const staff = useMemo(() => (org ? staffOf(org, users) : null), [org, users]);
  const requests = useMemo(() => signupRequests(users || [], pending), [users, pending]);
  const active = useMemo(() => people.filter((u) => u.status === 'active'), [people]);
  const disabled = useMemo(() => people.filter((u) => u.status === 'disabled'), [people]);
  const hidden = useMemo(() => active.filter((u) => u.hidden || u.selfHidden), [active]);
  const needle = q.trim().toLowerCase();
  const found = useMemo(() => (needle ? [...active, ...disabled].filter((u) => matches(u, needle)) : active), [active, disabled, needle]);
  const asked = needle ? requests.filter((u) => matches(u, needle)) : requests;
  const actionable = requests.filter((u) => !u.byOrg);
  const bulk = actionable.filter((u) => !u.orgAdminCandidate);
  const [shown, more] = useWindowed(found, needle);
  // 이어서 두 번 눌러도 그 자리로 올라온 다음 사람에게 적용되지 않게(PA7-38). 위 묶음이 줄면 아래 묶음도 올라와 화면 전체를 한 목록으로 봐요.
  const rowsKey = loaded ? userRowsKey(requests, users || [], org) : null;
  const guard = useRowGuard(rowsKey);
  const still = useStill(rowsKey, !!needle);

  const open = useCallback((id) => { haptic('tap'); setRow(id); }, []);
  const nowRow = people.find((u) => u.id === row && u.status === 'active') || null;
  const r = useLast(nowRow);
  const nowReq = requests.find((u) => u.id === req) || null;
  const [heard, say] = useSaid(!!(ask || nowReq || nowRow)); // 저절로 닫힌 시트는 떠 있는 것이 아니에요
  const a = useLast(nowReq);
  const said = useLast(ask);
  // 시트를 보는 사이 할 수 있는 일이 바뀌면(다른 관리자가 먼저 지정) 같은 자리의 줄이 반대 동작이 되니, 바뀐 직후에는 누름을 받지 않아요
  const doable = nowRow ? actionsOf(nowRow, { me, app, staff }) : null;
  const menuGuard = useRowGuard(doable && `${nowRow.id} ${doable.join(' ')}`);
  // 자세히 보는 사이 다른 관리자가 처리했으면 시트를 닫고 알려요
  useEffect(() => { if (req && loaded && !nowReq) { setReq(0); if (!byMe.current.delete(req)) toast(t('settings.users.alreadyDone', { name: a?.name || '' }), 'note'); } }, [req, loaded, nowReq]); // eslint-disable-line react-hooks/exhaustive-deps

  const confirm = (x) => { setRow(0); setReq(0); setAsk(x); };
  const reject = (u) => confirm({ title: t('settings.users.askDecline', { name: u.name }), note: t(app ? 'settings.users.declineBack' : 'settings.users.declineLost'), confirm: t('ui.reject'), run: () => decide(u, false) });
  // 회사 관리자가 될 사람만 한 번 물어요. 나머지는 바로 승인
  const accept = (u) => { if (u.orgAdminCandidate) { confirm({ title: t('settings.users.askApprove', { name: u.name, domain: u.domain }), run: () => decide(u, true) }); return undefined; } return decide(u, true); };
  const lifts = (u) => (u.companyOnly || u.member?.companyOnly ? t('settings.users.adminLifts') : ''); // 회사 워크스페이스만 쓰던 사람을 관리자로 정하면 서버가 전체 워크스페이스도 열어요
  const now = (run) => { setRow(0); run().catch(fail); };
  const ACTIONS = {
    reset: ['Lock', 'settings.users.reset', (u) => confirm({ confirm: t('settings.users.reset'), title: t('settings.users.askReset', { name: u.name }), note: t('settings.users.askResetNote'), danger: true, hold: true, run: () => resetPassword(u) }), true],
    adminOn: ['Shield', 'settings.users.makeAdmin', (u) => confirm({ title: t('settings.users.askAdmin', { name: u.name }), note: lifts(u), run: () => update(u, { isAdmin: true }) })],
    adminOff: ['Shield', 'settings.users.removeAdmin', (u) => now(() => update(u, { isAdmin: false }))],
    subOn: ['PersonAdd', 'mobile.me.subPick', (u) => confirm({ title: t('mobile.admin.askSub', { name: u.name }), note: [t('mobile.admin.subNote'), lifts(u)].filter(Boolean).join(' '), confirm: t('settings.users.assign'), danger: false, run: () => setSubAdmin(u, true) })],
    subOff: ['PersonRemove', 'mobile.admin.subOff', (u) => now(() => setSubAdmin(u, false))],
    show: ['Eye', 'settings.users.showInList', (u) => now(() => setHidden(u, false, true))],
    hide: ['EyeOff', 'settings.users.hideFromList', (u) => confirm({ title: t('settings.users.askHide', { name: u.name }), confirm: t('settings.users.hide'), run: () => setHidden(u, true, true) })],
    scopeOn: ['Building', 'mobile.admin.scopeOn', (u) => confirm(askScope(u, true, true))],
    scopeOff: ['Building', 'settings.org.scopeOpen', (u) => confirm(askScope(u, false, true))],
    profile: ['Person', 'settings.users.viewProfile', (u) => { setRow(0); onProfile({ id: u.id, name: u.name, title: u.title, email: u.email, tone: u.tone, photoV: u.photoV }); }],
    copy: ['Copy', 'settings.users.copyEmail', async (u) => { setRow(0); const ok = await copyText(u.email); toast(ok ? t('settings.users.emailCopied') : t('settings.users.copyFailed'), ok ? '' : 'bad'); }],
    orgOn: ['Building', 'settings.users.assignAdmin', (u) => confirm({ title: t('settings.users.askAssign', { name: u.name, domain: u.domain }), note: lifts(u), confirm: t('settings.users.assign'), run: () => update(u, { orgAdmin: true }) })],
    orgOff: ['Shield', 'settings.users.revokeOrg', (u) => confirm(u.orgRole === 'sub'
      ? { title: t('settings.users.askSubRevoke', { name: u.name }), confirm: t('settings.users.revoke'), danger: true, run: () => update(u, { orgAdmin: false }) }
      : { title: t('settings.users.askOrgRevoke', { name: u.name }), confirm: t('settings.users.revoke'), danger: true, run: () => update(u, { orgAdmin: false }, t('settings.users.orgRevoked', { name: u.name }), { body: { orgAdmin: true } }) }), true],
    disable: ['Ban', 'settings.users.disableAct', (u) => confirm({ title: t('settings.users.askDisable', { name: u.name }),
      run: () => update(u, { status: 'disabled' }, t('settings.users.disabledDone', { name: u.name }), { body: { status: 'active' } }) }), true],
  };

  // 들어가는 줄: 오른쪽은 지금 값. 0명이어도 줄은 남아 아래 사람 줄이 오르내리지 않아요.
  const count = (n) => (n ? t('mobile.admin.people', { n }) : t('mobile.admin.none'));
  const join = joinNow(settings, org);
  const links = [
    ['join', t('settings.users.signupTitle'), join ? t(join === 'ask' ? 'mobile.admin.joinAsk' : 'mobile.admin.joinOpen') : ''],
    staff?.show && ['admins', t('settings.org.admins'), count(staff.main.length + staff.subs.length)],
    ['hidden', t('settings.org.hiddenTitle'), count(hidden.length)],
    staff?.scope && ['scope', t('mobile.admin.scope'), count(staff.limited.length)],
    app && ['disabled', t('settings.users.disabled'), count(disabled.length)],
    (app || org?.audit === true) && ['audit', t('settings.users.audit'), ''], // 회사 기록을 주지 않는 옛 서버의 회사 관리자에게는 줄이 없어요
  ].filter(Boolean);
  const auditPull = useRef(null);
  const box = useRef(null);
  // 안쪽 화면에서 돌아오면 들어갔던 줄로 초점을 돌려요(화면 읽기도 그 자리에서 이어 읽게)
  const leave = () => { const i = links.findIndex(([key]) => key === page); setPage(''); requestAnimationFrame(() => softFocus(box.current?.querySelectorAll('.nav-row')[i])); };
  const at = (key) => page === key && links.some(([k]) => k === key); // 권한이 바뀌어 줄이 없어지면 안쪽 화면도 닫혀요
  const inner = { onBack: leave, onPull: fetchAll, className: 'ua-page' };
  const reuse = (u) => <Busy className="btn sm" {...by(u)} onClick={() => update(u, { status: 'active' })} onError={fail}>{t('settings.users.reactivate')}</Busy>;
  const askAct = said ? confirmAction(said.title) : null;
  // 끝난 물음의 시트만 닫아요(기다리는 사이 닫고 다른 물음을 열었으면 그 시트는 그대로)
  const runAsk = async (one) => {
    const close = () => setAsk((x) => (x === one ? null : x));
    try { await one.run(); close(); } catch (e) { close(); fail(e); }
  };
  return (
    <>
      <Page title={t('settings.nav.users')} onBack={onBack} onPull={fetchAll} guard={guard}>
        {heard}
        {problem && !loaded ? <ErrorState error={problem} onRetry={load} /> : null}
        {!loaded && !problem ? <Skeleton rows={4} kind="rows" /> : null}
        {loaded ? <SearchField value={q} onChange={setQ} label={t('mobile.admin.find')} /> : null}
        {/* 회사 정보만 못 읽었어요: 회사 묶음이 '없는 것'처럼 보이지 않게 맨 위에 알리고 다시 읽어요 */}
        {orgFailed && loaded ? <Section className="ua-first"><NotLoadedRow text={t('settings.org.notLoaded')} onRetry={load} /></Section> : null}
        {/* 1. 가입 신청(있을 때만): 앱 관리자와 회사 관리자가 받은 신청을 한 목록으로(D9). 누르면 자세히 */}
        {asked.length ? (
          <Section className="ua-first ua-requests" title={`${t('settings.users.pending')} ${num(asked.length)}`}
            action={!needle && bulk.length > 1 ? <button type="button" className="btn sm text ok" onClick={() => setAsk({ title: t('ui.approveAllAsk', { n: bulk.length }), confirm: t('ui.approveAll'), danger: false, run: () => approveAll(bulk) })}>{t('ui.approveAll')}</button> : null}>
            {asked.map((u) => (
              <div key={u.id} className="ua-row ua-req" data-user={u.id} data-request={u.via}>
                <button type="button" className="ua-main" aria-haspopup="dialog" onClick={() => { haptic('tap'); setReq(u.id); }}>
                  <PersonLine u={u} id={`ua-req-${u.id}`} role={u.orgAdminCandidate ? t('settings.users.candidate') : ''} sub={u.byOrg ? (orgFailed ? t('settings.org.notLoaded') : t('settings.users.orgApproves')) : ''} />
                </button>
                {u.byOrg ? null : (
                  <div className="ua-acts">
                    <button type="button" className="btn sm text" aria-describedby={`ua-req-${u.id}`} onClick={() => reject(u)}>{t('ui.reject')}</button>
                    <Busy className="btn sm primary" aria-describedby={`ua-req-${u.id}`} onClick={() => accept(u)} onError={fail}>{t('ui.approve')}</Busy>
                  </div>
                )}
              </div>
            ))}
          </Section>
        ) : null}
        {/* 2. 들어가는 줄: 사람이 많아도 늘 위에 있어요 */}
        {loaded && !needle ? <div ref={box} className="ua-first ua-links"><Section>{links.map(([key, title, value]) => <NavRow key={key} title={title} value={value} onClick={() => setPage(key)} />)}</Section></div> : null}
        {/* 3. 사람: 줄 전체를 누르면 자세한 것과 할 수 있는 일이 있는 시트 */}
        {loaded && (found.length || (needle && !asked.length)) ? (
          <div ref={still} className="ua-first">
            <Section title={needle ? <span role="status">{t('mobile.admin.foundCount', { n: found.length })}</span> : t('mobile.admin.peopleCount', { n: active.length })}>
              {shown.map((u) => (u.status === 'active' ? <PersonRow key={u.id} u={u} role={rolesOf(u, me, t)[0]} onOpen={open} /> : <StillRow key={u.id} u={u} role={t('settings.users.disabled')}>{reuse(u)}</StillRow>))}
              {more}
              {!found.length ? <p className="section-empty">{t('nav.people.noMatch', { q: q.trim() })}</p> : null}
            </Section>
          </div>
        ) : null}
        {/* 사람 하나: 할 수 없는 일은 회색으로 두지 않고 숨겨요(actionsOf) */}
        <Sheet open={!!nowRow} onClose={() => setRow(0)} title={r?.name || ''}>
          {r ? (
            <>
              <Who email={r.email} notes={rolesOf(r, me, t)} />
              <div {...menuGuard}>{[false, true].map((red) => { // 위험한 일은 가는 선 아래 묶음에(다른 폰 메뉴와 같게)
                const keys = actionsOf(r, { me, app, staff }).filter((key) => !!ACTIONS[key][3] === red);
                return keys.length ? <div key={String(red)} className="sheet-group">{keys.map((key) => { const [icon, label, run] = ACTIONS[key]; return <SheetAction key={key} icon={icon} danger={red} onClick={() => run(r)}>{t(label)}</SheetAction>; })}</div> : null;
              })}</div>
            </>
          ) : null}
        </Sheet>
        {/* 가입 신청 하나: 이메일 전체와 직함·신청한 때, 줄과 같은 두 단추 */}
        <Sheet open={!!nowReq} onClose={() => setReq(0)} title={a?.name || ''}>
          {a ? (
            <>
              <Who email={a.email} notes={[a.orgAdminCandidate && t('settings.users.candidate'), a.title, app && company && a.via === 'org' && t('mobile.admin.toCompany'), a.createdAt && t('settings.org.requested', { when: whenText(a.createdAt) })].filter(Boolean)} />
              {a.byOrg ? <p className="sheet-note">{orgFailed ? t('settings.org.notLoaded') : t('settings.users.orgApproves')}</p> : (
                <div className="sheet-actions"><button type="button" className="btn lg" onClick={() => reject(a)}>{t('ui.reject')}</button><Busy className="btn lg primary" onClick={() => { setReq(0); return accept(a); }} onError={fail}>{t('ui.approve')}</Busy></div>
              )}
            </>
          ) : null}
        </Sheet>
        {/* 단추 이름·빨강은 Mac 확인 창처럼 제목의 동사로 정해요(confirmAction). 따로 정한 것만 그대로 */}
        <ConfirmSheet open={!!ask} onClose={() => setAsk(null)} title={said?.title || ''} note={said?.note} confirm={said?.confirm || askAct?.label} danger={said?.danger ?? askAct?.danger} hold={said?.hold === true}
          onConfirm={() => runAsk(said)} />
        {/* 임시 비밀번호: 이 시트에서 한 번만 보여요(Mac 과 같이 메일로 보내지 않고 관리자가 직접 전달). 닫기는 [완료]로만 */}
        <Sheet open={!!temp} held onClose={() => setTemp(null)} title={temp ? t('settings.users.tempTitle', { name: temp.u.name }) : ''}>
          {temp ? (
            <>
              <p className="sheet-note confirm-note">{t('settings.users.tempDesc')}</p>
              <div className="ua-temp"><code>{temp.password}</code>
                <button type="button" className="btn sm" onClick={async () => { const ok = await copyText(temp.password); setCopied(ok ? 'ok' : 'fail'); }}>{copied === 'ok' ? t('misc.copy.ok') : copied === 'fail' ? t('misc.copy.fail') : t('misc.copy.idle')}</button></div>
              {temp.expiresAt || temp.code ? <p className="sheet-note">{temp.expiresAt ? t('settings.users.tempUntil', { when: whenText(temp.expiresAt) }) : ''}{temp.expiresAt && temp.code ? <br /> : null}{temp.code ? t('settings.users.tempLost', { name: temp.u.name, code: temp.code }) : ''}</p> : null}
              <div className="sheet-actions stack"><button type="button" className="btn primary lg" onClick={() => setTemp(null)}>{t('settings.users.tempDone')}</button></div>
            </>
          ) : null}
        </Sheet>
      </Page>
      <PushedScreen open={at('join')} title={t('settings.users.signupTitle')} {...inner}>
        <JoinMethods settings={settings} org={org} onAsk={setAsk} patch={patchSettings} fail={fail}
          setJoin={async (auto) => { await room.api('PATCH', '/api/org/settings', { autoApprove: auto }); haptic('ok'); await load(); }} />
      </PushedScreen>
      <PushedScreen open={at('admins')} title={t('settings.org.admins')} {...inner}>
        {staff ? <Admins staff={staff} me={me} guard={guard} fail={fail} setSubAdmin={setSubAdmin} onAsk={setAsk} transfer={transfer} lifts={lifts} /> : null}
      </PushedScreen>
      <PushedScreen open={at('hidden')} title={t('settings.org.hiddenTitle')} {...inner}>
        <PickSection guard={guard} pickTitle={t('settings.users.hideFromList')} pickRow={t('settings.org.hiddenAdd')} pickNote={t('mobile.me.hideNote')} pickAct={t('settings.users.hide')}
          list={active.filter((u) => !u.selfHidden && canHide(u, app, me))} onPick={(u) => setHidden(u, true)} fail={fail}
          people={hidden} row={(u) => <StillRow key={u.id} u={u} role={u.hidden ? '' : t('settings.users.selfHiddenTag')}>{canShow(u, app) ? <Busy className="btn sm" {...by(u)} onClick={() => setHidden(u, false)} onError={fail}>{t('settings.users.showAgain')}</Busy> : null}</StillRow>} />
      </PushedScreen>
      <PushedScreen open={at('scope')} title={t('mobile.admin.scope')} {...inner}>
        {staff ? (
          <PickSection guard={guard} pickTitle={t('settings.org.scopeAdd')} pickRow={t('settings.org.scopeAdd')} list={staff.scopable} onChoose={(u) => setAsk(askScope(u, true))} fail={fail}
            people={staff.limited} row={(u) => <StillRow key={u.id} u={u}>{u.canScope ? <button type="button" className="btn sm" {...by(u)} onClick={() => setAsk(askScope(u, false))}>{t('settings.org.scopeOpenRow')}</button> : null}</StillRow>} />
        ) : null}
      </PushedScreen>
      <PushedScreen open={at('disabled')} title={t('settings.users.disabled')} {...inner}>
        <PeopleSection guard={guard} people={disabled} row={(u) => <StillRow key={u.id} u={u}>{reuse(u)}</StillRow>} none={t('mobile.admin.noDisabled')} />
      </PushedScreen>
      <PushedScreen open={at('audit')} title={t('settings.users.audit')} {...inner} onPull={() => auditPull.current?.()}>
        <AuditPage room={room} app={app} domain={org?.audit === true ? org.domain : ''} on={at('audit')} pullRef={auditPull} />
      </PushedScreen>
    </>
  );
}

/** 가입 방법: 앱 가입 승인(앱 관리자)과 회사 가입 방법(회사 관리자). 가입 승인을 바꾸는 곳은 여기 한 곳이에요(D9). */
function JoinMethods({ settings, org, onAsk, patch, setJoin, fail }) {
  const { t } = useT();
  // 회사 가입 방법은 대표 회사 관리자만 고르고(서버가 확인), 바로 가입은 가입 때 메일 확인을 하는 서버에서만 고를 수 있어요.
  const autoOn = org?.settings?.autoApprove === true;
  const pick = org?.me?.canAppoint && (autoOn || org.settings?.autoApproveAvailable === true);
  return (
    <>
      {settings ? (
        <Section title={org ? t('mobile.admin.wholeApp') : undefined}
          footer={!settings.signupApproval ? <span className="nav-warn">{t('settings.users.noApprovalWarn', { domain: settings.allowedDomain })}</span> : null}>
          {/* 이 서버에서 끌 수 없으면 흐린 스위치와 까닭 대신 값만 보여요(D-24) */}
          {settings.signupApproval && (!settings.allowedDomain || settings.publicMode) ? <NavRow static title={t('settings.users.signupApproval')} value={t('settings.org.onShort')} /> : <Switch checked={settings.signupApproval} label={t('settings.users.signupApproval')}
            onChange={(v) => (v ? patch({ signupApproval: true }).catch(fail)
              : onAsk({ title: t('settings.users.askApprovalOff', { domain: settings.allowedDomain }), run: () => patch({ signupApproval: false }) }))} />}
          {'publicMailAuto' in settings && (settings.publicMailAutoAvailable || settings.publicMailAuto) ? (
            <Switch checked={settings.publicMailAuto} label={t('settings.users.publicMail')}
              hint={t('settings.users.publicMailDesc')}
              onChange={(v) => (v ? onAsk({ title: t('settings.users.askPublicMail'), confirm: t('account.login.apply'), run: () => patch({ publicMailAuto: true }) })
                : patch({ publicMailAuto: false }).catch(fail))} />
          ) : null}
        </Section>
      ) : null}
      {org ? (pick ? (
        <Section title={t('settings.org.methodFor', { domain: org.domain })} footer={autoOn ? t('settings.org.autoDesc') : null}>
          <Choice name="org-join" checked={!autoOn} label={t('settings.org.orgApproval')} onChange={() => { if (autoOn) setJoin(false).catch(fail); }} />
          <Choice name="org-join" checked={autoOn} label={t('settings.org.autoJoin')} onChange={() => { if (!autoOn) onAsk({ title: t('mobile.me.askAutoTitle'), note: t('mobile.me.askAutoNote'), confirm: t('account.login.apply'), danger: false, run: () => setJoin(true) }); }} />
        </Section>
      ) : (
        <Section title={t('settings.org.methodFor', { domain: org.domain })}><NavRow static title={autoOn ? t('mobile.me.joinAuto') : t('settings.org.orgShort')} /></Section>
      )) : null}
    </>
  );
}

/**
 * 한 사람 고르기 시트: 얼굴 · 이름 · 이메일이 사람 목록과 같은 한 줄(PA7-43). 한눈에 다 보이지 않을 만큼 많으면 찾기 칸이 있고 화면을 채워요.
 * lifts(고른 사람): 확정 단추 위에 덧붙일 한 줄(없으면 '')
 * onChoose: 누르면 바로 다음(확인)으로 · onPick: 고른 뒤 아래 단추(act)로 확정
 */
function PersonPick({ open, onClose, title, note = '', list, act = '', lifts = null, onPick = null, onChoose = null, fail }) {
  const { t } = useT();
  const [q, setQ] = useState('');
  const [id, setId] = useState(0);
  useEffect(() => { if (open) { setQ(''); setId(0); } }, [open]);
  const many = useLast(open ? { on: list.length > FEW } : null)?.on; // 여닫는 동안 시트 높이가 바뀌지 않게
  const needle = q.trim().toLowerCase();
  const found = useMemo(() => (open ? list.filter((u) => matches(u, needle)) : []), [open, list, needle]);
  const last = useLast(open ? found : null) || [];
  const [shown, more] = useWindowed(open ? found : last, needle);
  const guard = useRowGuard(open ? list.map((u) => u.id).join(' ') : null); // 고르는 사이 목록이 바뀌어도 그 자리로 올라온 다음 사람이 눌리지 않게
  const picked = found.find((u) => u.id === id) || null; // 찾는 말로 가려진 사람은 고른 것으로 치지 않아요
  return (
    <Sheet open={open} onClose={onClose} title={title} full={!!many}>
      {note ? <p className="sheet-note">{note}</p> : null}
      {many ? <SearchField value={q} onChange={setQ} label={t('mobile.admin.find')} /> : null}
      <div className="ua-pick" role={onPick ? 'radiogroup' : undefined} aria-label={onPick ? title : undefined} {...guard}>
        {shown.map((u) => (
          <button key={u.id} type="button" className="ua-row ua-main" data-user={u.id} role={onPick ? 'radio' : undefined} aria-checked={onPick ? picked?.id === u.id : undefined}
            onClick={() => { haptic('select'); if (onPick) setId(u.id); else onChoose(u); }}>
            <PersonLine u={u} role={(u.role || u.orgRole) === 'sub' ? t('settings.users.subAdmin') : ''} />{onPick && picked?.id === u.id ? <Icon.Check size={20} /> : null}
          </button>
        ))}
        {more}
        {open && !found.length ? <p className="section-empty" role="status">{t('nav.people.noMatch', { q: q.trim() })}</p> : null}
      </div>
      {onPick ? <SheetFooter>{picked && lifts?.(picked) ? <p className="sheet-note" role="status">{lifts(picked)}</p> : null}<div className="sheet-actions one"><Busy className="btn lg primary" disabled={!picked} onClick={async () => { await onPick(picked); onClose(); }} onError={fail}>{act}</Busy></div></SheetFooter> : null}
    </Sheet>
  );
}

/** 안쪽 화면의 사람 목록. 첫 화면·고르는 시트와 같이 나눠 그리고, 많으면 찾기 칸이 있어요. add: 사람을 더하는 줄(많으면 끝까지 내리지 않게 목록 위에) */
function PeopleSection({ title, guard, people, row, none = '', add = null }) {
  const { t } = useT();
  const [q, setQ] = useState('');
  const many = people.length > FEW;
  const needle = many ? q.trim().toLowerCase() : '';
  const found = useMemo(() => (needle ? people.filter((u) => matches(u, needle)) : people), [people, needle]);
  const [shown, more] = useWindowed(found, needle);
  return (
    <>
      {many ? <SearchField value={q} onChange={setQ} label={t('mobile.admin.find')} /> : null}
      <Section title={title} guard={guard}>
        {many && !needle ? add : null}
        {shown.map(row)}
        {more}
        {needle && !found.length ? <p className="section-empty" role="status">{t('nav.people.noMatch', { q: q.trim() })}</p> : null}
        {!people.length && none ? <p className="section-empty">{none}</p> : null}
        {many ? null : add}
      </Section>
    </>
  );
}

/** 사람 묶음 + [사람 고르기]. onChoose: 누르면 바로 확인으로 · onPick: 고른 뒤 아래 단추(pickAct)로 확정 */
function PickSection({ title, guard, people, row, list, pickTitle, pickRow, pickNote = '', pickAct = '', lifts = null, onPick = null, onChoose = null, fail }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <PeopleSection title={title} guard={guard} people={people} row={row} add={list.length ? <NavRow icon="PersonAdd" tone="mono" title={pickRow} chevron={false} onClick={() => setOpen(true)} /> : null} />
      <PersonPick open={open} onClose={() => setOpen(false)} title={pickTitle} note={pickNote} list={list} act={pickAct} lifts={lifts} onPick={onPick} onChoose={onChoose ? (u) => { setOpen(false); onChoose(u); } : null} fail={fail} />
    </>
  );
}

/** 관리자: 회사 대표 관리자(나)와 대표 권한 넘기기 · 서브 관리자 지정과 해제. 대표만 바꿀 수 있어요. */
function Admins({ staff, me, guard, fail, setSubAdmin, onAsk, transfer, lifts }) {
  const { t } = useT();
  const [handing, setHanding] = useState(false); // 대표 권한을 받을 사람을 고르는 중
  // 대표를 넘기면 나 혼자 되돌릴 수 없어서, 결과를 함께 적은 확인 시트를 한 번 더 거쳐요(PA7-41)
  const hand = (u) => { setHanding(false); onAsk({ title: t('settings.org.askHandoff', { name: u.name }), note: lifts(u), confirm: t('mobile.me.handoffAction'), danger: false, run: () => transfer(u) }); };
  return (
    <>
      {staff.main.length ? (
        <Section title={t('mobile.me.mainTitle')} guard={guard}>
          {staff.main.map((u) => <StillRow key={u.id} u={u} role={u.id === me.id ? t('settings.users.me') : ''} />)}
          {staff.others.length ? <NavRow title={t('mobile.me.handoffAction')} chevron={false} onClick={() => setHanding(true)} /> : null}
        </Section>
      ) : null}
      {staff.appoint && (staff.subs.length || staff.appointable.length) ? (
        <PickSection title={t('settings.users.subAdmin')} guard={guard} list={staff.appointable} pickTitle={t('mobile.me.subPick')} pickRow={t('mobile.me.subPick')} pickAct={t('settings.users.assign')} lifts={lifts} onPick={(u) => setSubAdmin(u, true)} fail={fail}
          people={staff.subs} row={(u) => <StillRow key={u.id} u={u}><Busy className="btn sm" {...by(u)} onClick={() => setSubAdmin(u, false)} onError={fail}>{t('mobile.me.subRevoke')}</Busy></StillRow>} />
      ) : null}
      <PersonPick open={handing} title={t('mobile.me.handoffTitle')} onClose={() => setHanding(false)} list={staff.others} onChoose={hand} />
    </>
  );
}

/** 바꾼 기록. 앱 관리자는 앱 전체, 회사 관리자(대표·서브)는 자기 회사 것. 둘 다면 위에서 골라요(서로 다른 기록이라 섞지 않아요). */
function AuditPage({ room, app, domain, on, pullRef }) {
  const { t } = useT();
  const [company, setCompany] = useState(!app);
  const mine = !!domain && (company || !app);
  return (
    <>
      {app && domain ? (
        <div className="ua-scope">
          <SlideGroup variant="seat" className="seg seg-n" role="radiogroup" aria-label={t('settings.users.audit')}>
            {[[false, t('mobile.admin.wholeApp')], [true, domain]].map(([value, label]) => (
              <button key={String(value)} type="button" role="radio" aria-checked={mine === value} className={mine === value ? 'on' : ''} onClick={() => { if (mine !== value) { haptic('select'); setCompany(value); } }}><span>{label}</span></button>
            ))}
          </SlideGroup>
        </div>
      ) : null}
      <AuditList key={String(mine)} room={room} path={mine ? ORG_AUDIT : APP_AUDIT} on={on} pullRef={pullRef} />
    </>
  );
}
/** 한 일과 때. 처리한 사람과 대상의 이메일은 누르면 펼쳐져요. 끝이 가까워지면 저절로 이어 읽어요. */
function AuditList({ room, path, on, pullRef }) {
  const { t } = useT();
  const api = useCallback((...a) => room.api(...a), [room]);
  const { entries, next, error, more, moreError, reload, loadMore } = useAuditLog(api, path, on);
  pullRef.current = reload;
  const [opened, setOpened] = useState(0);
  const end = useRef(null);
  useEffect(() => {
    if (!next || moreError || !end.current || typeof IntersectionObserver !== 'function') return undefined; // 실패한 뒤에는 누를 때만
    const io = new IntersectionObserver((seen) => { if (seen.some((x) => x.isIntersecting)) void loadMore(); }, { root: end.current.closest('.scroll'), rootMargin: '800px 0px' });
    io.observe(end.current);
    return () => io.disconnect();
  }, [next, moreError, loadMore]);
  const retry = () => reload().catch(() => {});
  if (!entries) return error ? <Section><NotLoadedRow error={error} onRetry={retry} /></Section> : <Skeleton rows={6} kind="rows" />;
  return (
    <>
      {error ? <FailRow above later error={error} onRetry={retry} /> : null}
      <Section footer={next === undefined && entries.length >= 100 ? t('settings.users.auditRecent', { n: entries.length }) : null}>
        {!entries.length ? <p className="section-empty">{t('settings.users.auditNone')}</p> : entries.map((x) => {
          const who = auditWho(x, t);
          const open = opened === x.id;
          const line = <><span>{x.text}</span><small><time dateTime={x.at}>{whenText(x.at)}</time></small></>;
          if (!who.length) return <div key={x.id} className="ua-audit">{line}</div>;
          return (
            <button key={x.id} type="button" className="ua-audit" aria-expanded={open} onClick={() => { haptic('tap'); setOpened(open ? 0 : x.id); }}>
              {line}
              {open ? who.map((w) => <small key={w}>{w}</small>) : null}
              <Icon.Down size={16} />
            </button>
          );
        })}
      </Section>
      {moreError || more ? <MoreRow failed={!!moreError} loading={!!more} error={moreError} onMore={loadMore} /> : null}
      {next ? <i ref={end} aria-hidden="true" className="ua-end" /> : null}
    </>
  );
}

/** 설정 › 받은 의견(앱 관리자만): 목록. 의견 하나는 한 장 더 쌓인 화면(FeedbackItemPage)이라 밀어서 뒤로 가도 보던 목록 자리로 와요(PA7-42). */
export function FeedbackAdminPage({ room, toast, onBack, onOpen }) {
  const { t } = useT();
  const [items, setItems] = useState(null);
  const [next, setNext] = useState(null);
  const [problem, setProblem] = useState('');
  const [newOnly, setNewOnly] = useState(false); // '새 것만' 칩(Mac 과 같음): 서버가 새 의견만 골라 줘요
  const [chipRow, chipEdges] = useFadeEdges([!!items]); // 칩 줄은 목록을 읽은 뒤에 그려져 그때 다시 걸어요
  const asked = useRef(0); // 칩을 빠르게 바꿔도 마지막에 고른 것만 그려요
  const fetchItems = useCallback(async () => {
    const mine = ++asked.current;
    const r = await room.api('GET', feedbackPath(null, newOnly));
    if (mine !== asked.current) return;
    loaded.current = newOnly;
    setItems(r.items);
    setNext(r.next);
    setProblem('');
  }, [room, newOnly]);
  // 거르기를 바꾼 읽기가 실패하면 보이던 목록은 두고 알려요. 칩도 그 목록의 것으로 되돌려요
  const loaded = useRef(null); // 보이는 목록의 거르기(아직 없으면 null)
  const load = useCallback(() => {
    const mine = asked.current + 1;
    return fetchItems().catch((e) => {
      if (mine !== asked.current) return;
      if (loaded.current === null) { setProblem(e); return; }
      toast(errorText(e), 'bad');
      setNewOnly(loaded.current);
    });
  }, [fetchItems]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (loaded.current === newOnly) asked.current += 1; // 바꾸려다 되돌아옴: 늦은 답은 버려요
    else load();
  }, [load]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => onFeedback(({ id, item }) => setItems((cur) => cur && cur.flatMap((x) => (x.id !== id ? [x] : item ? [item] : [])))), []);
  const fail = (e) => { haptic('bad'); toast(errorText(e), 'bad'); };
  const more = async () => {
    const mine = asked.current;
    const r = await room.api('GET', feedbackPath(next, loaded.current));
    if (mine !== asked.current) return;
    setItems((cur) => [...cur, ...r.items.filter((x) => !cur.some((y) => y.id === x.id))]);
    setNext(r.next);
  };
  const shown = (items || []).filter((x) => !newOnly || x.status === 'new'); // 옛 서버는 거르지 않고 모두 줘요
  const guard = useRowGuard(items && shown.map((x) => x.id).join(' ')); // [더 보기]를 이어 눌러 새로 들어온 줄이 열리지 않게
  return (
    <Page title={t('chat.feedback.title')} onBack={onBack} onPull={fetchItems} guard={guard}>
      {problem && !items ? <ErrorState error={problem} onRetry={load} /> : null}
      {!items && !problem ? <Skeleton rows={4} kind="rows" /> : null}
      {items && !items.length && !newOnly ? <Section><p className="section-empty">{t('chat.feedback.none')}</p></Section> : null}
      {items?.length || newOnly ? (
        // 상태 칩은 채널 목록·모아보기와 같은 칩(고른 칩이 미끄러져 옮겨 감)
        <SlideGroup ref={chipRow} className={`chat-chips fa-chips${chipEdges}`} role="group" aria-label={t('chat.feedback.status')}>
          <button type="button" className={`chat-chip${newOnly ? '' : ' on'}`} aria-pressed={!newOnly} onClick={() => { haptic('select'); setNewOnly(false); }}><span className="chat-chip-name">{t('report.history.allStates')}</span></button>
          <button type="button" className={`chat-chip${newOnly ? ' on' : ''}`} aria-pressed={newOnly} onClick={() => { haptic('select'); setNewOnly(true); }}><span className="chat-chip-name">{t('settings.feedback.newOnly')}</span></button>
        </SlideGroup>
      ) : null}
      {items && newOnly && !next && !shown.length ? <Section><p className="section-empty">{t('settings.feedback.noNew')}</p></Section> : null}
      {shown.length ? (
        <Section>
          {shown.map((x) => (
            <button key={x.id} type="button" className="nav-row fa-row" onClick={() => { haptic('tap'); onOpen(x); }}>
              <span className="nav-text"><span className="nav-title">{x.title}</span><span className="nav-sub">{kindLabel(x.kind)} · {x.user.name} · <time dateTime={x.createdAt}>{whenText(x.createdAt)}</time>{x.files.length ? ` · ${t('chat.feedback.attached', { n: x.files.length })}` : ''}</span></span>
              <span className={`fa-status ${x.status}`}>{statusLabel(x.status)}</span>
            </button>
          ))}
        </Section>
      ) : null}
      {next ? <div className="fa-more"><Busy className="btn" onClick={more} onError={fail}>{t('chat.feedback.more')}</Busy></div> : null}
    </Page>
  );
}

// 자세히에서 바꾸거나 지운 의견을 아래에 깔린 목록에 알려요. item 이 없으면 지운 것.
const feedbackSubs = new Set();
const onFeedback = (fn) => { feedbackSubs.add(fn); return () => feedbackSubs.delete(fn); };
const tellFeedback = (change) => feedbackSubs.forEach((fn) => fn(change));

/** 받은 의견 하나(상태 바꾸기·이슈 다시 올리기·지우기). 첨부는 개수만 알리고 Mac 에서 열어요. */
export function FeedbackItemPage({ room, first, toast, onBack }) {
  const { t } = useT();
  const [item, setItem] = useState(first);
  const [askDelete, setAskDelete] = useState(false);
  const put = (next) => { setItem(next); tellFeedback({ id: next.id, item: next }); };
  const gone = (text = '') => { tellFeedback({ id: item.id, item: null }); if (text) toast(text); onBack(); };
  // 다른 관리자가 그사이 지운 의견: 알리고 목록에서도 빼요
  const fail = (e) => { if (e?.code === 'no_feedback') { gone(t('settings.feedback.gone')); return; } haptic('bad'); toast(errorText(e), 'bad'); };
  const setStatus = async (status) => { const r = await room.api('PATCH', `/api/feedback/${item.id}`, { status }); haptic('select'); put(r.item); };
  const retryIssue = async () => { const r = await room.api('POST', `/api/feedback/${item.id}/issue`); put(r.item); if (r.item.issueState === 'failed') toast(t('chat.feedback.issueFail'), 'bad'); };
  const github = /github\.com\//.test(item.issueUrl || '');
  return (
    <Page title={t('chat.feedback.title')} onBack={onBack}>
      <article className="fa-detail">
        <p className="fa-meta">{kindLabel(item.kind)} · {statusLabel(item.status)}</p>
        <h2 className="fa-title">{item.title}</h2>
        <p className="fa-meta">{item.user.name} · {item.user.email}<br />{whenText(item.createdAt)} · {item.appVersion ? t('chat.feedback.appVersion', { v: item.appVersion }) : t('chat.feedback.noVersion')}{item.os ? ` · ${item.os}` : ''}</p>
        {item.issueUrl && ['created', 'closed'].includes(item.issueState) ? (
          <button type="button" className="btn sm fa-issue" onClick={() => window.room.openExternal(item.issueUrl)}>{`${github ? 'GitHub' : 'GitLab'} #${item.issueIid}`}<Icon.Out size={14} /></button>
        ) : null}
        {item.issueState === 'failed' ? <div className="fa-issue-fail"><span className="nav-warn">{t('chat.feedback.issueFail')}{item.issueError ? ` ${item.issueError}` : ''}</span><RetryButton onClick={retryIssue} onError={fail}>{t('common.retry')}</RetryButton></div> : null}
        <pre className="fa-body">{item.body}</pre>
        {item.files.length ? <p className="fa-meta"><Icon.Clip size={14} /> {t('chat.feedback.attached', { n: item.files.length })} · {t('mobile.admin.filesOnMac')}</p> : null}
      </article>
      <Section className="seg-section" title={t('chat.feedback.status')}>
        <div className="text-size-pick">
          <SlideGroup variant="seat" className="seg seg-n" role="radiogroup" aria-label={t('chat.feedback.status')} style={{ gridTemplateColumns: `repeat(${FEEDBACK_STATUSES.length}, minmax(0, 1fr))` }}>
            {FEEDBACK_STATUSES.map((s) => <button key={s.value} type="button" role="radio" aria-checked={item.status === s.value} className={item.status === s.value ? 'on' : ''} onClick={() => { if (item.status !== s.value) setStatus(s.value).catch(fail); }}><span>{s.label}</span></button>)}
          </SlideGroup>
        </div>
      </Section>
      <Section><button type="button" className="nav-row danger" onClick={() => { haptic('tap'); setAskDelete(true); }}><span className="nav-text"><span className="nav-title">{t('common.delete')}</span></span></button></Section>
      <ConfirmSheet open={askDelete} onClose={() => setAskDelete(false)} title={t('chat.feedback.deleteAsk', { title: item.title })} confirm={t('common.delete')}
        onConfirm={async () => { await room.api('DELETE', `/api/feedback/${item.id}`); setAskDelete(false); gone(); }}
        onError={(e) => { setAskDelete(false); fail(e); }} />
    </Page>
  );
}

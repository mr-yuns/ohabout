// 폰 앱의 최상위 화면(데스크톱 App.jsx 와 따로): 로그인 → 아래 탭(홈 · 채널 · DM · 에이전트 · 설정, Tabs.jsx) → 방 → 스레드로 한 화면씩 쌓입니다.
// 화면 이름과 화면은 routes.jsx 에서 정합니다.
import { BRAND_NAME } from '@core/brand.mjs';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
// CSS 순서: 예전에 Auth.jsx 를 읽던 자리와 같게 둬요(따로 받는 로그인 화면의 CSS 도 처음 CSS 의 원래 자리에, 모양이 같으려면 순서가 같아야 해요).
import '@app/ui/appNotice.css';
import './rowActions.css';
import { MBrand, MSpin } from './brand.jsx';
import '@app/components/serviceLinks.css';
import { lazyScreen } from '@app/lib/lazyScreen.jsx';
// 로그인·연결 화면과 처음 설정은 따로 받아요(@app/lib/lazyScreen.jsx: 첫 그리기 뒤 한가할 때 미리 받고, 실패하면 다시 시도 안내).
// 받는 동안은 시작 화면(m-splash)을 그대로 보여 줘요.
const splash = <main className="m-splash" aria-busy="true"><span className="disc glass-panel"><MBrand /></span><span className="wm">{BRAND_NAME}</span></main>;
const Auth = lazyScreen(() => import('./Auth.jsx'), { where: 'auth', fallback: splash, crash: 'app', first: true });
const Offline = lazyScreen(() => import('./Auth.jsx'), { pick: (m) => m.Offline, where: 'offline', fallback: splash, crash: 'app', first: true });
import { closeModal, visibleSearchCancel } from './backTargets.js';
import AiConsentPrompt from './AiConsentPrompt.jsx';
import InviteSheet from './InviteSheet.jsx';
import { createInviteFlow, EMPTY_INVITE, listenInviteUrls } from './inviteFlow.js';
import { forgetRoomDrafts } from './roomDraft.js';
import Nav from './Nav.jsx';
import { followKeyboard } from './keyboard.js';
import { ROUTES } from './routes.jsx';
import { notifyText } from './Notices.jsx';
import { useUnreadThreads } from './Activity.jsx';
import { useTasks } from './Home.jsx';
import { notificationToast } from '@core/notificationPreview.mjs';
import { shouldTellMain } from '../../../app/electron/notifyRules.mjs';
import { HeaderStatusContext, Icon, RoomContext, clearPhotos, errorText, useToast } from './parts.jsx';
import { useShownWhile } from '@app/lib/loadPhase.js';
import AppNotice from '@app/components/AppNotice.jsx';
import { connText, noticeOf, retryFails, useFailNotice, useScreenFail } from '@app/lib/appNotice.js';
import { refreshVisibleJobs } from '@app/lib/usePullRefresh.js';
import { ApprovalContext, ApprovalSheet, ApprovalStrip, useApprovals } from './Approvals.jsx';
import { stripApprovals } from './aiState.js';
import { useConnNotice } from './connNotice.js';
import { useSharedSettings } from './sharedSettings.js';
import { alertPlace, messageAlert } from '@core/botName.mjs';
import { applyGameEvent, resetGames } from '@app/lib/games.js';
import { resetRoster, roomMemberEvent, rosterReconnected } from '@app/lib/useRoomMembers.js';
import { useTheme } from './theme.js';
import { I18nProvider, useT } from '@app/lib/i18n.jsx';
import { loadLocale, localeLoadFailed, onLocaleLoadError, t as tNow } from '@core/i18n/index.mjs';
import { shownRooms } from '@core/displayNames.mjs';
import { ALL_GROUP } from '@app/lib/chatGroups.js';
import { applyLocale, lastLocale, resolvePhoneLocale } from './locale.js';
import { readSpaceSel, resolveSpace, writeSpaceSel } from './workspace.js';
import { dmSpaceOf, visibleInSpace } from '@app/lib/spaceGroups.js';
import { knowsMember, membersTouchMe, roomsAfterMembers, spacesAfterMembers } from '@app/lib/spaces.js';
import { applyMessageCreated } from '@app/lib/roomListEvents.js';
import { clearReadSent, onReadDone, onReadStale, threadViewNow } from './roomRead.js';
import { listAction } from './roomListSync.js';
import { createRoomFeed } from '@app/lib/roomFeed.js';
import { OrgHomeGate } from './OrgHome.jsx';
import { readRecent, rememberRecent, tabCounts, writeRecent } from './navLists.js';
import { pushRoute } from './pushRoute.js';
import { askViewedRoom } from './ask.js';
import { ImageOpener } from '@app/lib/markdown.jsx';
import ImageViewer from './ImageViewer.jsx';
const Setup = lazyScreen(() => import('./Setup.jsx'), { where: 'setup' });
import { PHONE_FLOWS, accountAfter, cleanSetupPhone, decideSetup } from '@core/onboarding.mjs';

// 승인 띠를 머리줄 아래에 두는 쌓인 화면(PR-02). 에이전트 세션(homeAi.chat) 안에는 두지 않아요(설계 agent-activity D3):
// 그 세션의 요청은 입력칸 위 승인 칸이 보이고, 다른 곳의 요청은 세션 목록·알림·종이 알려요.
const STRIP_KINDS = new Set(['room', 'thread', 'channelAi.room']);

// 값은 사전 키예요(화면에 그릴 때 t 로 읽음, 상태에 글이 아니라 키를 담아 언어를 바꿔도 따라감).
const EXPIRED = {
  unauthorized: 'mobile.app.expired',
  expired: 'mobile.app.expired',
  device_removed: 'mobile.app.deviceRemoved',
  locked: 'alerts.notice.locked',
  account_deleted: 'alerts.notice.accountDeleted',
};
const DELETION_NOTICE = {
  deletion_removed: 'alerts.notice.deletionRemoved',
  deletion_processing: 'alerts.notice.deletionProcessing',
  deletion_unconfirmed: 'alerts.notice.deletionUnconfirmed',
};
const NO_TURN = { status: 'loading', list: { decisions: [], questions: [] }, decisions: new Set(), questions: new Set() };
const HOME = { key: 'home', kind: 'home', params: {} };
let seq = 0;
const entry = (kind, params = {}) => ({ key: `${kind}:${++seq}`, kind, params });

function MobileAppBody({ room, push, prefs, App, opener, onLanguage }) {
  const { t } = useT();
  const [phase, setPhase] = useState('boot'); // boot · auth · offline · main
  const [user, setUser] = useState(null);
  const [notice, setNotice] = useState('');
  const [deletionStatus, setDeletionStatus] = useState('');
  const [inviteState, setInviteState] = useState(EMPTY_INVITE);
  const invite = useMemo(() => createInviteFlow(room, setInviteState), [room]);
  useEffect(() => { invite.restore(); }, [invite]);
  useEffect(() => listenInviteUrls(App, invite.open), [App, invite]);
  const [stack, setStack] = useState([HOME]);
  const [spaces, setSpaces] = useState([]);
  // 방 목록은 30개씩 쪽으로 받아요(설계 H4c, Mac 과 같은 @app/lib/roomFeed.js). rooms 는 받은 줄, roomsPage 는 끝까지 받았는지·다음 쪽 받는 중·실패.
  // 줄을 고칠 때는 setRooms(fn) 을 써요: 받는 동안 온 고침은 받은 결과 위에 다시 얹어요(예전 사건 기록 다시 적용과 같은 일, Mac 과 같은 규칙).
  const [rooms, setRoomsState] = useState([]);
  const [roomsPage, setRoomsPage] = useState({ partial: false, loading: false, failed: false });
  const roomFeed = useRef(null);
  const feedOf = useCallback(() => {
    if (roomFeed.current) return roomFeed.current;
    const feed = createRoomFeed({
      request: (path) => room.api('GET', path),
      shape: (rows) => shownRooms(rows, tNow),
      onChange: (f) => {
        if (roomFeed.current !== f) return;
        setRoomsState(f.rooms);
        setRoomsPage((p) => (p.partial === f.partial && p.loading === f.loadingMore && p.failed === f.failed ? p : { partial: f.partial, loading: f.loadingMore, failed: f.failed }));
      },
    });
    roomFeed.current = feed;
    return feed;
  }, [room]);
  const setRooms = useCallback((fn) => feedOf().edit(fn), [feedOf]);
  // want: 목록 칸이 주는 '보일 줄' 거르개(채널만·DM만). 주면 보일 줄이 늘 때까지 최대 5쪽을 차례로 이어 받아요(한 몸짓, lib/roomFeed.js more).
  const moreRooms = useCallback((want) => { roomFeed.current?.more(typeof want === 'function' ? { want, max: 5 } : undefined); }, []);
  const [org, setOrg] = useState(null);
  const [listState, setListState] = useState({ loading: true, problem: '' });
  const [turn, setTurn] = useState(NO_TURN);
  // Markdown 속 그림(data URL)을 누르면 공용 이미지 보기로 크게(채널 글·에이전트 답·승인 계획 모두)
  const [mdImage, setMdImage] = useState(null);
  const openImage = useCallback((src, name) => setMdImage({ src, name: name || t('chat.markdown.image') }), [t]);
  const closeImage = useCallback(() => setMdImage(null), []);
  const turnRequest = useRef(0);
  const [asks, setAsks] = useState([]);
  const [keysHeld, setKeysHeld] = useState(false); // 서버 답을 믿을 수 없어 열쇠 맞추기를 멈춘 중(맨 위 띠, Mac 과 같음)
  const [conn, setConn] = useState({ status: 'idle' });
  // 앱이 앞에 나와 있는지(연결 띠는 앞에 있는 동안 오래 끊겼을 때만 보임, connNotice.js)
  const [awake, setAwake] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
  const connNote = useConnNotice(conn.status, awake);
  const refreshFail = useFailNotice(); // 앱 맨 위 안내 띠에 오른 새로고침 실패(@app/lib/appNotice.js)
  const [toastNode, toast] = useToast();
  // 언어 팩을 받지 못해 언어를 바꾸지 못했으면 지금 언어 그대로 알려요(Mac 과 같은 문구)
  useEffect(() => onLocaleLoadError(() => toast(tNow('settings.language.loadFailed'), 'bad')), [toast]);
  const stackRef = useRef(stack);
  stackRef.current = stack;
  // 내 Mac의 AI가 보낸 승인 요청: 앱 어디서든 아래 시트로 보이고, 닫아 두면 위쪽 알림 줄과 활동 탭 숫자로 남습니다.
  const approvals = useApprovals({ room, toast, enabled: phase === 'main' && !!user });
  // Mac 과 함께 쓰는 설정(즐겨찾는 사람·대화 그룹·작업(베타)): 서버가 기준(sharedSettings.js)
  // 보고 있는 즐겨찾는 그룹 칩(채널 탭·DM 탭마다 따로, 기기마다 따로, 폰에만 기억). 채널 탭은 예전 대화 탭의 값을 이어 씀
  const [groupSel, setGroupSelState] = useState(() => ({ channel: room.prefs?.get('chatGroupSel') || ALL_GROUP, dm: room.prefs?.get('dmGroupSel') || ALL_GROUP }));
  const setGroupSel = useCallback((kind, id) => {
    setGroupSelState((cur) => ({ ...cur, [kind]: id }));
    room.prefs?.set(kind === 'dm' ? 'dmGroupSel' : 'chatGroupSel', id === ALL_GROUP ? '' : id);
  }, [room]);
  // 최근에 본 것(홈 탭): 이 폰에서 연 방의 순서. 계정마다 이 폰에만 기억하고 서버에 올리지 않아요(navLists.js).
  const [recent, setRecent] = useState([]);
  useEffect(() => { setRecent(readRecent(room.prefs, user?.id)); }, [room, user?.id]);
  // 보고 있는 워크스페이스(계정마다 이 기기에만 기억). 기억한 것이 없어졌으면 전체 워크스페이스로 돌아갑니다(workspace.js).
  const [spaceSelId, setSpaceSelId] = useState(null);
  useEffect(() => { setSpaceSelId(readSpaceSel(room.prefs, user?.id)); }, [room, user?.id]);
  const space = useMemo(() => resolveSpace(spaces, spaceSelId), [spaces, spaceSelId]);
  // 알림·딥링크로 방을 열 때 최신 목록과 선택을 읽으려고 둡니다.
  const roomsRef = useRef(rooms);
  roomsRef.current = rooms;
  const spacesRef = useRef(spaces);
  spacesRef.current = spaces;
  const spaceSelRef = useRef(spaceSelId);
  spaceSelRef.current = spaceSelId;
  const setSpace = useCallback((id) => { setSpaceSelId(id); writeSpaceSel(room.prefs, user?.id, id); }, [room, user?.id]);
  const shared = useSharedSettings({ room, enabled: phase === 'main' && !!user, userId: user?.id });
  // ---------- 처음 설정(core/onboarding.mjs): 알림 안내 → 프로필 → 화면 → 알림 → 에이전트 동의. 계정 진행은 서버 설정(onboarding), 이 폰에서 한 것은 이 폰에만(setupPhone.<계정>) 적어요.
  const setupKey = user?.id ? `setupPhone.${user.id}` : '';
  const [setupRec, setSetupRec] = useState(null);
  const [setupOpen, setSetupOpen] = useState(null); // { flow, step, replay }
  const [pushPerm, setPushPerm] = useState(push?.permission || '');
  useEffect(() => {
    if (!push?.watch) return undefined;
    setPushPerm(push.permission || '');
    return push.watch((state, perm) => setPushPerm(perm || ''));
  }, [push, user?.id]);
  useEffect(() => {
    if (!setupKey) { setSetupRec(null); return; }
    try { const v = room.prefs?.get(setupKey); setSetupRec(v ? cleanSetupPhone(JSON.parse(v)) : null); } catch { setSetupRec(null); }
  }, [room, setupKey]);
  const writeSetup = useCallback((p) => {
    setSetupRec((cur) => {
      const next = cleanSetupPhone({ ...(cur || {}), ...p });
      try { room.prefs?.set(setupKey, JSON.stringify(next)); } catch { /* 적지 못해도 이번 실행에서는 그대로 */ }
      return next;
    });
  }, [room, setupKey]);
  // 계정이 바뀌거나 로그아웃하면 게임 상태와 본인 몫의 비밀(화면 메모리에만 있음)을 지워요.
  useEffect(() => () => resetGames(), [user?.id]);

  const setupDecision = useMemo(() => {
    if (phase !== 'main' || !user || !shared.ready || !shared.loaded || listState.loading) return null;
    return decideSetup({
      where: 'phone', account: shared.values.onboarding, device: setupRec, loaded: true, permission: pushPerm,
      busy: inviteState.pending ? 'invite' : false, now: new Date(),
    });
  }, [phase, user, shared.ready, shared.loaded, shared.values.onboarding, listState.loading, setupRec, pushPerm, inviteState.pending]);
  const savedMark = useRef('');
  useEffect(() => {
    if (!setupDecision || !user) return;
    const mark = `${user.id}:${setupDecision.saveAccount ? 'a' : ''}${setupDecision.saveDevice ? 'd' : ''}`;
    if ((setupDecision.saveAccount || setupDecision.saveDevice) && savedMark.current !== mark) {
      savedMark.current = mark;
      if (setupDecision.saveAccount) shared.set('onboarding', setupDecision.saveAccount);
      if (setupDecision.saveDevice) writeSetup(setupDecision.saveDevice);
    }
    if (setupDecision.kind === 'full' || setupDecision.kind === 'device') {
      const first = setupDecision.flow === 'full' && pushPerm !== 'prompt' ? 'profile' : PHONE_FLOWS[setupDecision.flow][0];
      const step = setupRec?.step && PHONE_FLOWS[setupDecision.flow].includes(setupRec.step) ? setupRec.step : first;
      setSetupOpen((cur) => cur || { flow: setupDecision.flow, step, replay: false });
    }
  }, [setupDecision]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!user) setSetupOpen(null); }, [user]);
  const setupProgress = ({ step, done: finished, info }) => {
    if (setupOpen?.replay) return;
    if (step) writeSetup({ flow: setupOpen?.flow, step });
    if (finished === 'push') writeSetup({ push: info?.push === true });
    if (finished === 'profile' || finished === 'look') shared.set('onboarding', accountAfter(shared.values.onboarding, { [finished]: true }, new Date()));
    else if (setupOpen?.flow === 'full' && !shared.values.onboarding) shared.set('onboarding', accountAfter(null, {}, new Date())); // 시작하면 계정 기록을 만들어 둠
  };
  const setupFinish = (skipped, finished, info) => {
    if (!setupOpen?.replay) {
      if (setupOpen?.flow === 'full') shared.set('onboarding', accountAfter(shared.values.onboarding, { done: true }, new Date()));
      writeSetup({ flow: setupOpen?.flow, step: '', done: true, ...(finished === 'push' ? { push: info?.push === true } : {}) });
    }
    setSetupOpen(null);
    if (skipped || setupOpen?.flow === 'full') toast(skipped ? t('mobile.app.setupSkipped') : t('mobile.app.setupSaved'), 'ok');
  };
  const replaySetup = () => setSetupOpen({ flow: 'full', step: pushPerm === 'prompt' ? 'push' : 'profile', replay: true });
  // ---------- 시작과 로그인 상태
  const [offlineTries, setOfflineTries] = useState(0); // 서버에 닿지 못한 시도 횟수(연결 끊김 화면이 세 번 넘으면 까닭을 보여 줌)
  const boot = useCallback(async () => {
    const r = await room.restore().catch(() => ({ status: 'offline' }));
    if (r.status !== 'offline') setOfflineTries(0);
    if (r.status === 'ok') { setUser(r.user); setPhase('main'); return; }
    if (r.status === 'offline') { setOfflineTries((n) => n + 1); setPhase('offline'); return; }
    setDeletionStatus(DELETION_NOTICE[r.status] ? r.status : '');
    setNotice(r.status === 'expired' || r.status === 'locked' ? EXPIRED[r.status] || EXPIRED.expired : '');
    setPhase('auth');
  }, [room]);
  useEffect(() => { boot(); }, [boot]);
  // 서버에 닿지 않을 때는 몇 초마다 다시 해 봅니다.
  useEffect(() => {
    if (phase !== 'offline') return undefined;
    const t = setInterval(boot, 5000);
    return () => clearInterval(t);
  }, [phase, boot]);

  useEffect(() => {
    const onUser = (u) => {
      setUser(u);
      if (u) { setNotice(''); setDeletionStatus(''); setPhase('main'); return; }
      setPhase('auth');
      setStack([HOME]);
      roomFeed.current?.close(); // 다른 계정의 늦은 답이 목록을 바꾸지 않게
      roomFeed.current = null;
      resetRoster(); // 멘션 명단도(방 번호가 겹칠 수 있어요)
      setRoomsState([]);
      setRoomsPage({ partial: false, loading: false, failed: false });
      setSpaces([]);
      setOrg(null);
      turnRequest.current += 1;
      setTurn(NO_TURN);
      setListState({ loading: true, problem: '' });
      setAsks([]);
      clearPhotos();
      forgetRoomDrafts(room);
    };
    const onExpired = (reason) => {
      setDeletionStatus(DELETION_NOTICE[reason] ? reason : '');
      setNotice(DELETION_NOTICE[reason] ? '' : EXPIRED[reason] || EXPIRED.expired);
    };
    const onAsks = (list) => setAsks(list);
    const onState = (s) => setConn(s);
    const onNotice = (text) => toast(text, 'info');
    const onHeld = (on) => setKeysHeld(!!on);
    room.on('user', onUser);
    room.on('expired', onExpired);
    room.on('asks', onAsks);
    room.on('state', onState);
    room.on('notice', onNotice);
    room.on('keys-held', onHeld);
    setKeysHeld(!!room.keysHeld);
    return () => {
      room.off('user', onUser); room.off('expired', onExpired); room.off('asks', onAsks); room.off('state', onState); room.off('notice', onNotice);
      room.off('keys-held', onHeld);
    };
  }, [room, toast]);

  // 화면 키보드: 입력칸이 키보드와 같은 움직임으로 오르내리고 키보드 바로 위에 붙습니다(keyboard.js).
  useEffect(() => followKeyboard(), []);

  // 기기 글자 크기를 아주 크게 쓰면(iOS 큰 글씨) 탭 막대 글자를 숨기고 아이콘만 둡니다(mobile.css 의 .large-text).
  // 글자 크기를 바꿔도 창 크기는 그대로라, 1rem 폭의 보이지 않는 막대의 크기 변화로 알아챕니다.
  useEffect(() => {
    const probe = document.createElement('span');
    probe.className = 'rem-probe';
    probe.setAttribute('aria-hidden', 'true');
    document.body.appendChild(probe);
    const check = () => document.documentElement.classList.toggle('large-text', probe.getBoundingClientRect().width >= 22);
    check();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(check) : null;
    ro?.observe(probe);
    window.addEventListener('resize', check);
    return () => { ro?.disconnect(); window.removeEventListener('resize', check); probe.remove(); };
  }, []);

  // 앱 맨 위 안내 띠는 폰 폭에서 문장이 여러 줄로 늘어나요(PH-003, 큰 글씨·영어 문구면 세 줄). 알림 줄(--toast-top)이 띠에 겹치지 않게
  // 띠의 실제 높이(상태 표시줄 자리 --top 은 빼고)를 --note-h 로 알려요. 띠가 없으면 mobile.css 기본값(0)으로 돌아가요. 로그인 화면(.m-auth)의 띠는 알림 줄과 상관없어요.
  const noticeOn = !!user && (connNote.shown || !!refreshFail);
  useEffect(() => {
    const el = noticeOn ? document.querySelector('.app > .app-notice') : null;
    const css = document.documentElement.style;
    if (!el) { css.removeProperty('--note-h'); return undefined; }
    const fit = () => css.setProperty('--note-h', `${Math.max(40, Math.round(el.getBoundingClientRect().height - (parseFloat(getComputedStyle(el).paddingTop) || 0)))}px`);
    fit();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null;
    ro?.observe(el);
    return () => { ro?.disconnect(); css.removeProperty('--note-h'); };
  }, [noticeOn, phase]);

  // 화면 테마(밝기·강조색, 맥과 함께 씀): 로그인 전에는 기본값(시스템 따르기·파랑). 기기 밝기가 바뀌면 화면과 상태 표시줄 글자색을 다시 맞춥니다(ui/theme.js).
  // 계정 설정을 받기 전(phase main 직후 사본도 비었을 때)에는 마지막으로 그린 테마를 씁니다(ui/theme.js).
  useTheme(phase === 'main' && user && shared.ready ? shared.values.theme : null);
  // 언어: 계정 설정을 받으면 위(MobileApp)에 알려 실제 언어를 정하게 합니다. 받기 전에는 마지막으로 쓴 언어 그대로.
  const language = phase === 'main' && user && shared.ready ? shared.values.language : null;
  useEffect(() => { onLanguage(language); }, [language, onLanguage]);

  // ---------- 목록과 내 차례
  const missedRooms = useRef(new Set()); // 목록에 없어 한 번 다시 받은(쪽으로 받는 중이면 ids= 로 물은) 방(받지 못하면 비워서 다음 글에 다시 해요)
  const spacesRead = useRef(0); // 겹친 받기는 마지막에 시작한 것의 공간 목록만 써요(방 목록은 roomFeed 가 같은 규칙으로 가려요)
  // 다음 다시 받기에서 뒤쪽 줄(첫 쪽 밖)을 다시 물을 방: null 이면 모두, Set 이면 그 방만(사건이 가리킨 방, roomFeed reset touch)
  const listTouch = useRef(null);
  // 다음 다시 받기가 첫 쪽 끝부터 다시 내려가야 하는지: 끊긴 사이 사건을 놓쳤을 수 있음(다시 연결 hello·당겨서 새로고침·띠 ↻·처음 받기),
  // 또는 오래된 방이 목록에 새로 들어올 수 있음(room 없는 rooms.changed·spaces.changed·blocks.changed·나에게 닿는 space.members, roomListSync full).
  // 그 밖(사건·내 동작·화면 복귀)은 받아 둔 쪽을 이어요. 화면 복귀는 이어 받아요: 뒤에 있는 동안 소켓이 끊겼으면 다시 붙을 때 hello 가 와서 그때 첫 쪽 끝부터 다시 받아요.
  const listFull = useRef(false);
  const loadList = useCallback(async (full = false) => {
    const feed = feedOf();
    const mine = ++spacesRead.current;
    const touch = listTouch.current;
    const whole = full === true || listFull.current;
    listTouch.current = null;
    listFull.current = false;
    try {
      // members=0·dmSpaces=1: 공간 목록은 memberIds 없이, 1:1 대화 줄은 dm.spaceIds 와 함께(Mac 과 같음, 설계 H2)
      const [s] = await Promise.all([room.api('GET', '/api/spaces?members=0'), feed.reset({ ...(touch ? { touch: [...touch] } : {}), full: whole })]);
      if (roomFeed.current !== feed) return false; // 그사이 계정이 바뀜
      if (mine === spacesRead.current) setSpaces(s.spaces || []);
      setListState({ loading: false, problem: '' });
      return true;
    } catch (e) {
      if (roomFeed.current !== feed) return false;
      missedRooms.current.clear();
      setListState({ loading: false, problem: errorText(e), code: e?.code });
      return false;
    }
  }, [room, feedOf]);
  const loadTurn = useCallback(async () => {
    const request = ++turnRequest.current;
    try {
      const t = await room.api('GET', '/api/my-turn');
      if (request !== turnRequest.current) return;
      const list = { decisions: t.decisions || [], questions: t.questions || [] };
      setTurn({ status: 'ready', list, decisions: new Set(list.decisions.map((d) => d.messageId)), questions: new Set(list.questions.map((q) => q.messageId)) });
      return true;
    } catch {
      if (request === turnRequest.current) setTurn((previous) => ({ ...previous, status: 'error' }));
      return false;
    }
  }, [room]);
  const loadOrg = useCallback(() => room.api('GET', '/api/org').then(setOrg, () => {}), [room]);
  // full: 목록을 첫 쪽 끝부터 다시 내려 받아요(당겨서 새로고침·처음 받기, loadList 의 listFull 설명)
  const refreshAll = useCallback((full = false) => Promise.all([loadList(full === true), loadTurn(), loadOrg()]), [loadList, loadTurn, loadOrg]);
  // 당겨서 새로고침(U-001·U-095): refreshAll 과 같은 일인데, 목록이나 내 차례를 받지 못하면 던져요(usePull 이 앱 맨 위 안내 띠 + ↻ 로 알림).
  // 받지 못해도 보이던 목록·숫자는 그대로예요(loadList·loadTurn 이 실패 때 지우지 않음).
  const pullAll = useCallback(async () => {
    const [list, myTurn] = await refreshAll(true);
    if (list === false || myTurn === false) throw new Error('refresh_failed');
  }, [refreshAll]);

  useEffect(() => {
    if (phase !== 'main') return undefined;
    refreshAll(true);
    setAsks(room.keyAsks());
    let timer = null;
    const missed = missedRooms.current;
    // ids: 사건이 가리킨 방(주지 않으면 모두). 600ms 안에 여러 번 부르면 한 번만 받고 가리킨 방을 합쳐요.
    // full: 다시 연결(hello)·오래된 방이 들어올 수 있는 사건이면 첫 쪽 끝부터 다시(listFull)
    const soon = (ids, full = false) => {
      if (full) listFull.current = true;
      if (!ids) listTouch.current = 'all';
      else if (listTouch.current !== 'all') listTouch.current = new Set([...(listTouch.current || []), ...ids.map(Number)]);
      clearTimeout(timer);
      timer = setTimeout(() => { if (listTouch.current === 'all') listTouch.current = null; loadList(); }, 600);
    };
    const onEvent = (m) => {
      // 대화방 게임: 공개 상태·본인 몫은 화면 메모리의 보관소(@app/lib/games.js)에만 둬요(이 폰의 대화 사본·알림에 쓰지 않음).
      if (m?.type === 'event' && applyGameEvent(m.event, m.data)) return;
      // 목록을 다시 받을지·사건 내용으로 바로 고칠지는 listAction 이 정해요(ui/roomListSync.js).
      const feed = roomFeed.current;
      const action = listAction(m, { rooms: roomsRef.current, view: threadViewNow(), backgrounded: !!room.backgrounded, missed, partial: !!feed?.partial, paged: feed?.mode === 'paged' });
      if (action.soon) soon(action.rid ? [action.rid] : undefined, action.full);
      if (action.apply) setRooms((list) => applyMessageCreated(list, action.apply.rid, action.apply.data, room.user?.id, { watching: action.apply.watching }));
      // 쪽으로 받는 중에 받은 범위 밖 방의 새 글(설계 H4c): 그 방 줄을 ids= 로 받아 끼우고(새 글이면 맨 위로) 그 줄로 알림을 판단한 뒤,
      // 탭 숫자는 첫 쪽부터 다시 받아 맞춰요(Mac App.jsx 와 같음). 받지 못하면 기억을 지워 다음 글에 다시 물어요.
      if (action.lookup) {
        const rid = action.lookup;
        const data = m.data;
        feed.lookup([rid]).then((got) => {
          if (roomFeed.current !== feed) return;
          const info = m.event === 'message.created' ? shouldTellMain(data, got.get(rid) || undefined, room.user) : null;
          if (info) onNotify({ kind: 'chat', ...info, messageId: data.id });
          soon([rid]);
        }, () => { missed.delete(rid); if (roomFeed.current === feed) soon([rid]); });
      }
      // 내가 아는 구성원 목록에 없는 사람이 접속했으면(방금 승인·합류한 사람) 워크스페이스 목록을 다시 읽어요(Mac App.jsx 와 같은 knowsMember).
      if (m?.type === 'presence' && m.online && m.userId && !knowsMember(spacesRef.current, m.userId)) soon();
      // 공간 구성원이 바뀜(설계 H2, Mac App.jsx 와 같음): 구성원 수·1:1 대화 줄의 dm.spaceIds 를 그 자리에서 고치고, 내가 들어가거나 빠졌으면 목록을 다시 받아요.
      // 접속자 목록은 OnlinePeople 이 따로 받아요.
      if (m?.type === 'space.members') {
        setSpaces((list) => spacesAfterMembers(list, m));
        setRooms((list) => roomsAfterMembers(list, m));
        if (membersTouchMe(m, room.user?.id)) soon(undefined, true); // 공간에 들어가면 그 공간의 오래된 방도 들어와요(첫 쪽 끝부터 다시)
      }
      // 구성원이 많은 방(members=lite)의 멘션 명단·구성원 칸도 같은 사람을 고쳐요(Mac App.jsx 와 같음, @app/lib/useRoomMembers.js)
      if (m?.type === 'event' && m.event === 'member.changed' && (m.data?.left || m.data?.member?.userId)) {
        roomMemberEvent(Number(m.roomId), m.data.member || { userId: m.data.left }, !!m.data.left);
      }
      // 채널 관리자가 나를 내보냈어요: 목록은 위에서 다시 받고(그 채널이 빠짐), Mac 과 같은 글로 알려요.
      if (m?.type === 'event' && m.event === 'member.changed' && m.data?.removed === true && m.data.left === room.user?.id) {
        toast(tNow('nav.app.removedFrom', { title: roomsRef.current.find((r) => r.id === Number(m.roomId))?.title || '' }), 'info');
      }
      if (m?.type === 'event' && m.event === 'message.created' && !action.lookup) {
        const info = shouldTellMain(m.data, roomsRef.current.find((r) => r.id === (m.roomId || m.data?.roomId)), room.user);
        if (info) onNotify({ kind: 'chat', ...info, messageId: m.data.id });
      }
      if (m?.type === 'hello' || m?.type === 'blocks.changed') loadTurn();
      if (m?.type === 'hello') rosterReconnected(); // 다시 연결: 큰 방의 멘션 명단·열린 구성원 화면을 다시 받아요(Mac onConnStatus 와 같음)
      if (m?.type === 'org_changed') loadOrg();
    };
    const onNotify = (m) => {
      loadTurn();
      // 보고 있는 방의 알림은 띄우지 않습니다.
      const top = stackRef.current.at(-1);
      if (m.roomId && top?.params?.roomId === Number(m.roomId)) return;
      // 메시지 알림은 이 폰이 푼 내용이 있으면 보낸이와 그 내용을, 없으면 예전 문장을 보여요(core/botName.mjs messageAlert).
      const alert = messageAlert(m, tNow);
      if (notifyText(m) && !m.muted) toast(alert ? notificationToast(alert.title, { ...m, roomTitle: alertPlace(m) }) : notificationToast(notifyText(m), m), 'info');
    };
    // 열쇠를 새로 받으면 목록과 내 차례(질문·판정 제목)를 다시 풀어 옵니다.
    const onKeys = () => { soon(); loadTurn(); };
    // 이 폰이 보낸 읽음이 서버에 닿으면 그 방의 안 읽음·멘션을 그 자리에서 지워요(맨 아래까지 받은 방 본문만, 아니면 다시 받아요).
    const offRead = onReadDone((roomId, threadId, complete) => {
      if (threadId) return;
      if (!complete) { soon([roomId]); return; }
      setRooms((list) => list.map((r) => (r.id === Number(roomId) && (r.unread || r.mentions) ? { ...r, unread: 0, mentions: 0 } : r)));
    });
    const offStale = onReadStale(soon); // 이 폰의 읽음 요청이 실패했는데 그 사이 다른 기기의 읽음을 건너뛰었으면 한 번 다시 받아요
    room.on('event', onEvent);
    room.on('notify', onNotify);
    room.on('keys', onKeys);
    return () => { clearTimeout(timer); missed.clear(); offRead(); offStale(); clearReadSent(); room.off('event', onEvent); room.off('notify', onNotify); room.off('keys', onKeys); };
  }, [phase, room, refreshAll, loadList, loadTurn, loadOrg, toast, setRooms]);

  // ---------- 이동
  // replace: 지금 화면을 새 화면으로 바꿔 끼움(새 홈 대화를 시작하면 고르기 화면 대신 그 대화가 남게)
  const go = useCallback((kind, params = {}, { replace = false } = {}) => {
    if (!ROUTES[kind]) return;
    setStack((s) => (replace && s.length > 1 ? [...s.slice(0, -1), entry(kind, params)] : [...s, entry(kind, params)]));
  }, []);
  // 설정 안쪽 화면의 아래 탭 막대: 탭을 누르면 쌓인 화면을 걷고 그 탭으로 가요.
  const showTab = useCallback((tab) => { setStack([HOME]); setTabReq((q) => ({ tab, n: (q?.n || 0) + 1 })); }, []);
  const back = useCallback(() => {
    setStack((s) => (s.length > 1 ? s.slice(0, -1) : s));
    loadList();
  }, [loadList]);
  /** 방을 엽니다. 알림에서 열면 탭 → 방(→ 스레드)으로 새로 쌓고, 목록에서 열면 지금 화면 위에 쌓습니다. */
  // stage: 열면서 진행 단계 시트를 띄움(단계 담당자 지목 알림을 눌렀을 때)
  const openRoom = useCallback((roomId, { threadId = null, focusId = null, answering = false, fresh = false, spaceId = null, stage = false } = {}) => {
    const id = Number(roomId);
    if (!id) return;
    // 다른 워크스페이스의 방이어도 막지 않고 엽니다. Mac 처럼 목록은 그 방이 속한 워크스페이스로 맞춥니다(DM 은 전체 워크스페이스, 회사 전용 계정은 상대가 있는 워크스페이스).
    const target = roomsRef.current.find((r) => r.id === id);
    const fit = (row) => {
      const list = spacesRef.current;
      const cur = resolveSpace(list, spaceSelRef.current);
      if (cur && !visibleInSpace(row, cur)) setSpace((row.dm ? dmSpaceOf(row, list) : list.find((s) => s.id === row.spaceId))?.id ?? null);
    };
    if (spaceId) setSpace(spaceId);
    else if (target) fit(target);
    else if (roomFeed.current?.partial) {
      // 쪽으로 받는 중이라 아직 받지 않은 방(설계 H4c): 그 방 줄(1:1 대화면 dm.spaceIds 포함)을 물어 워크스페이스를 맞춰요
      const feed = roomFeed.current;
      feed.lookup([id]).then((got) => { const row = got.get(id); if (row && roomFeed.current === feed) fit(row); }, () => {});
    }
    const add = [entry('room', { roomId: id, focusId: threadId || focusId, ...(stage ? { stage: true } : {}) })];
    if (threadId) add.push(entry('thread', { roomId: id, threadId: Number(threadId), focusId, answering }));
    setStack((s) => (fresh ? [HOME, ...add] : [...s, ...add]));
  }, [setSpace]);

  // 보고 있는 방을 서버에 알림(폰이 앞에 있고 그 방을 보면 폰 알림을 보내지 않음)
  const topRoom = stack.at(-1)?.params?.roomId || 0;
  // 방(스레드 포함)을 열면 최근에 본 것 맨 앞에. 작업 공간·봇 기억처럼 방 번호를 받는 다른 화면은 세지 않아요.
  const topViewed = ['room', 'thread'].includes(stack.at(-1)?.kind) ? topRoom : 0;
  useEffect(() => {
    if (phase !== 'main' || !topViewed || !user?.id) return;
    setRecent((list) => {
      const next = rememberRecent(list, topViewed);
      if (next !== list) writeRecent(room.prefs, user.id, next);
      return next;
    });
  }, [room, phase, topViewed, user?.id]);
  useEffect(() => {
    if (phase !== 'main') return undefined;
    room.view(topRoom);
    return () => room.view(0);
  }, [room, phase, topRoom]);

  // 알림을 눌러 열린 경우: 로그인이 끝난 뒤 그 방으로 갑니다. 방이 없는 서비스 봇 알림은 홈으로(ui/pushRoute.js).
  // tabReq: 홈 탭 묶음(Tabs)에 "이 탭을 보여 줘"를 보내는 값(n 이 바뀔 때마다 한 번)
  const [tabReq, setTabReq] = useState(null);
  useEffect(() => {
    if (phase !== 'main') return undefined;
    opener.listen((t) => {
      if (!room.matchesPushTarget(t)) return;
      const r = pushRoute(t);
      if (!r) return;
      if (r.to === 'room') return openRoom(r.roomId, { threadId: r.threadId, focusId: r.focusId, fresh: true, stage: !!r.stage });
      if (r.to === 'solo') {
        // 알린 Mac 이 지금 고른 Mac 과 다르고 켜져 있으면 그 Mac 으로 바꿔 열어요(세션은 그 Mac 에 있음).
        const remote = room.remote;
        if (r.mac && remote?.mac?.sid !== r.mac && remote?.macs?.some((m) => m.sid === r.mac && m.online)) remote.pickMac(r.mac);
        setStack([HOME, entry('homeAi.chat', { key: r.key, ai: r.ai, name: '', cwd: '', push: true })]);
        return undefined;
      }
      setStack([HOME]);
      setTabReq((q) => ({ tab: 'home', n: (q?.n || 0) + 1 }));
    });
    return () => { opener.listen(null); };
  }, [phase, opener, openRoom, room]);

  // 앱이 뒤로 가거나 앞에 올 때, Android 의 뒤로 단추
  useEffect(() => {
    if (!App) return undefined;
    const subs = [];
    App.addListener('appStateChange', ({ isActive }) => {
      setAwake(isActive);
      // 돌아오면 바로 다시 붙고 목록·내 차례를 조용히 다시 받습니다(보던 화면은 그대로 두고 값만 바꿈).
      if (isActive) { room.foreground(); if (room.user) refreshAll(); } else room.background();
    }).then((s) => subs.push(s));
    App.addListener('backButton', () => {
      const modal = [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].filter((el) => !el.closest('[inert]')).at(-1);
      if (modal) { closeModal(modal); return; }
      const searchCancel = visibleSearchCancel(document); // 홈 위 찾기 덮개는 뒤로 가기로 먼저 닫아요
      if (searchCancel) { searchCancel.click(); return; }
      // 로그인 전 단계(Auth.jsx Scr)·처음 설정(Setup.jsx)의 뒤로 단추: 둘 다 .m-auth 화면이에요(첫 단계엔 단추가 없어 아래 앱 종료 규칙으로)
      const authBack = document.querySelector('.m-auth [data-back]');
      if (authBack) { authBack.click(); return; }
      // 단계가 있는 화면(새 채널 ② 단계 등, data-step-back)은 그 화면의 뒤로 단추로 앞 단계에 가요
      const stepBack = [...document.querySelectorAll('.screen[data-step-back] .bar-back')].filter((el) => !el.closest('[inert]')).at(-1);
      if (stepBack) { stepBack.click(); return; }
      if (stackRef.current.length > 1) back();
      else App.minimizeApp?.();
    }).then((s) => subs.push(s));
    return () => subs.forEach((s) => s.remove());
  }, [App, room, back, refreshAll]);

  // 알림 화면과 알림 단추의 수가 함께 쓰는 자료(같은 것을 세게): 새 답글 스레드(방 서버)·새 답변이 있는 작업(내 Mac)
  const alertThreads = useUnreadThreads(room, phase === 'main', roomsRef);
  const alertTasks = useTasks(room, phase === 'main');
  const alertAgents = useMemo(() => alertTasks.filter((r) => r.unread && !r.archived), [alertTasks]);
  // 탭 숫자(navLists.js tabCounts): 홈·채널·DM = 알림을 끄지 않은 방의 안 읽은 글, 에이전트 = 승인 요청,
  // 알림 단추 = 알림 화면에 보이는 줄과 같은 것(승인 요청 + 판정·질문 + 새 답글 스레드 + 새 답변 작업 + 열쇠 확인 요청)
  // 쪽으로 받는 중(아직 끝까지 받지 않음)이면 홈·채널·DM 숫자는 받은 줄이 아니라 서버 counts + 이 폰이 바꾼 차이로 세요(@app/lib/roomFeed.js live, 설계 6장).
  const live = roomsPage.partial ? roomFeed.current?.live(spaces.find((x) => x.isDefault)?.id) : null;
  const liveKey = live?.unread ? `${live.unread.channel}:${live.unread.dm}:${live.mentions ?? ''}` : '';
  const counts = useMemo(() => tabCounts({
    rooms, approvals: approvals.list.length, decisions: turn.list.decisions.length, questions: turn.list.questions.length,
    threads: alertThreads?.length || 0, agents: alertAgents.length, asks: asks.length, live: live?.unread ? live : null,
  }), [rooms, turn, asks, approvals.list, alertThreads, alertAgents, liveKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // 방 목록 다음 쪽을 받지 못함(설계 H4c): 목록 안 줄이 아니라 앱 맨 위 안내 띠의 ↻ 로(스스로 다시 받지 않음, Mac 과 같음).
  // ↻ 는 앱 전체 규칙대로 목록을 첫 쪽부터 다시 받아요(받아 둔 줄은 남기고, 다음 쪽은 다시 내릴 때 이어 받음). 목록 칸이 보여 이미 다시 받는 중이면 겹쳐 부르지 않아요.
  useScreenFail(roomsPage.partial && roomsPage.failed ? tNow('nav.list.moreFailed') : '', () => (roomFeed.current?.resetting ? null : loadList(true)));
  // 열쇠 맞추기를 멈춤(보안 검토 LOW-C, Mac 과 같음): 맨 위 띠 + ↻ 다시 맞추기. '그래도 계속' 단추는 두지 않아요.
  useScreenFail(keysHeld ? tNow('core.e2ee.syncHeld') : '', () => room.keyResync?.());
  const bootSlow = useShownWhile(phase === 'boot', { delay: 1000 });

  // 시작 화면: 로고는 멈춰 있고(iOS 시작 그림과 같음), 1초가 지나도 시작 중이면 로고 아래에 스피너가 나와요.
  if (phase === 'boot') return <main className="m-splash" aria-busy="true"><span className="disc glass-panel"><MBrand /></span><span className="wm">{BRAND_NAME}</span>{bootSlow ? <div className="wait"><MSpin />{t('flow.startDialog.starting')}</div> : null}</main>;
  if (phase === 'offline') {
    return <><Offline room={room} tries={offlineTries} onRetry={boot} onLogout={() => room.logout().then(() => setPhase('auth'))} onError={(e) => toast(errorText(e), 'bad')} />{toastNode}</>;
  }
  if (phase === 'auth' || !user) return (
    <RoomContext.Provider value={room}>
      <Auth room={room} prefs={prefs} notice={notice ? t(notice) : ''} deletionNotice={DELETION_NOTICE[deletionStatus] ? t(DELETION_NOTICE[deletionStatus]) : undefined}
        onDeletionCheck={['deletion_processing', 'deletion_unconfirmed'].includes(deletionStatus) ? boot : undefined} invited={inviteState.pending} />
      {toastNode}
    </RoomContext.Provider>
  );

  const ctx = {
    room, push, user, org, spaces, rooms, listState, roomsMore: roomsPage.partial ? { loading: roomsPage.loading, failed: roomsPage.failed, onMore: moreRooms } : null, turn, asks, alertThreads, alertTasks, alertAgents, counts, conn: { ...conn, notice: connNote.shown }, toast,
    me: { id: user.id, name: user.name, moderationReports: user.moderationReports },
    go, back, showTab, openRoom, askContext: () => askViewedRoom(stackRef.current), refreshAll, pullAll, loadTurn, setUser,
    shared: shared.values, setShared: shared.set, replaySetup, groupSel, setGroupSel, recent, space, setSpace, tabReq,
  };
  // 잠깐 끊겼다 붙는 것(앱 전환·짧은 네트워크 끊김)은 띠를 보이지 않습니다. 오래 붙지 못하면 차분한 띠, 더 길어지면 끊겼다고 알립니다.
  // 지금 보는 작업 화면에 그 작업의 승인 카드가 이미 있으면 그 요청은 띠에서 빼요(카드에서 바로 답함).
  const topKey = stack.at(-1)?.kind === 'homeAi.chat' ? stack.at(-1).params?.key || '' : '';
  // 승인 띠는 승인과 이어지는 쌓인 화면(방·스레드·작업 공간·세션)에만(소유자 결정 PR-02). 만들기·설정 같은 화면에는 두지 않아요(홈·알림·종에 남음).
  const topKind = stack.at(-1)?.kind || '';
  // 띠는 지금 보는 방·작업의 요청만(r3 D4, Mac 띠와 같은 approvalsHere·approvalBannerText). 다른 곳의 요청은 종·탭 배지·홈이 알려요.
  const topParams = stack.at(-1)?.params || {};
  const stripHere = topKind === 'homeAi.chat' ? `solo:${topParams.ai || ''}:${topParams.key || ''}` : topParams.roomId != null ? Number(topParams.roomId) : null;
  const stripList = stripApprovals(approvals.list, stripHere, topKey);
  // 앱 맨 위 안내 띠 하나(@app/components/AppNotice.jsx, Mac 과 같음): 끊김(잠깐은 차분하게, 오래면 까닭 한 줄)과 새로고침 실패를 한 줄 + ↻ 로.
  // ↻ = 지금 보이는 칸을 아래로 당긴 것처럼 새로 읽기(같은 도는 아이콘) + 띠에 오른 실패 다시 읽기 + 끊겨 있으면 다시 연결.
  const appNotice = noticeOf({ conn: connNote.shown ? (connNote.long || conn.reason === 'limited' ? 'long' : 'soft') : '', note: connText(conn), fail: refreshFail });
  const noticeRefresh = () => {
    const jobs = refreshVisibleJobs({ reveal: true });
    if (!jobs.length) jobs.push(pullAll());
    jobs.push(retryFails());
    if (connNote.shown) room.reconnectNow?.();
    return Promise.allSettled(jobs);
  };
  const headerStatus = <>
    {!approvals.current && STRIP_KINDS.has(topKind) && stripList.length ? (
      <ApprovalStrip list={stripList} here={stripHere} onOpen={() => approvals.open(stripList[0].id)} />
    ) : null}
  </>;
  return (
    <RoomContext.Provider value={room}>
      <ApprovalContext.Provider value={approvals}>
        <ImageOpener.Provider value={openImage}>
        <div className="app">
          <AppNotice notice={appNotice} onRefresh={noticeRefresh} icon={<Icon.Refresh size={16} />} />
          <Nav stack={stack} onBack={back} render={(e, active) => (
            <HeaderStatusContext.Provider value={active ? headerStatus : null}>
              {ROUTES[e.kind]({ ...e.params, active }, ctx)}
            </HeaderStatusContext.Provider>
          )} />
          {/* 뒤에 남은 수: 승인 요청 화면(서비스 봇 요청은 빼고 셈)과 같은 묶음에서 세요. 전에는 서비스 봇 요청까지 세어 '4건 기다리는 중' 화면에서 '뒤에 6건 더'로 보였어요. */}
          <AiConsentPrompt room={room} userId={user.id} rooms={rooms} spaces={spaces} toast={toast} />
          <ApprovalSheet a={approvals.current} rooms={rooms} more={Math.max(0, approvals.list.length - 1)} onClose={approvals.close} onRespond={approvals.respond} />
          <InviteSheet
            user={user} invite={{ ...inviteState, pending: inviteState.pending && !approvals.current }} onClose={invite.dismiss} onSwitch={(options) => invite.switchAccount(user.id, options)}
            onAccept={() => invite.accept(user.id, ({ roomId, spaceId }) => {
              refreshAll(true); // 초대 수락: 오래된 방이 들어올 수 있어요
              openRoom(roomId, { spaceId, fresh: true });
            })}
          />
          {/* 회사 기본 워크스페이스(OrgHome.jsx): 대표 회사 관리자가 아직 정하지 않았으면 꼭 정하게 해요(닫는 길 없음). 처음 설정 중에는 끝난 뒤에 떠요. */}
          {!setupOpen && org?.me?.orgRole === 'main' && org.isPublic !== true && 'homeSpace' in org && !org.homeSpace
            ? <OrgHomeGate room={room} org={org} toast={toast} onDone={() => refreshAll()} /> : null}
          {setupOpen ? <Setup key={`${user.id}-${setupOpen.flow}-${setupOpen.replay}`} room={room} rooms={rooms} spaces={spaces} spaceId={space?.id} listError={listState.problem} reloadList={loadList} push={push} user={user} shared={shared.values} setShared={shared.set} flow={setupOpen.flow} step={setupOpen.step} onUser={setUser} onProgress={(p) => setupProgress({ ...p, info: p.info })} onFinish={setupFinish} toast={toast} /> : null}
          {toastNode}
          {mdImage ? <ImageViewer src={mdImage.src} alt={mdImage.name} onClose={closeImage} /> : null}
        </div>
        </ImageOpener.Provider>
      </ApprovalContext.Provider>
    </RoomContext.Provider>
  );
}

/** 폰의 언어 제공자: 설정(auto 또는 등록된 언어 팩 코드)을 이 기기 언어로 풀어 번역기를 맞추고, 마지막으로 쓴 언어를 기기에 남깁니다. */
export default function MobileApp(props) {
  const { deviceLocale } = props;
  const [locale, setLocale] = useState(() => lastLocale(deviceLocale));
  const langSeq = useRef(0);
  const onLanguage = useCallback((setting) => {
    if (setting == null) return; // 계정 설정을 받기 전
    // 새 언어 사전을 받은 뒤에 바꿔요(받는 동안은 지금 언어 그대로, 못 받으면 지금 언어로 남고 알림 줄로 알림, 빨리 두 번 바뀌면 마지막 것만).
    const next = resolvePhoneLocale(setting, deviceLocale), mine = ++langSeq.current;
    loadLocale(next).then(() => { if (mine === langSeq.current) setLocale(applyLocale(next)); }, (err) => { if (mine === langSeq.current) localeLoadFailed(next, err); });
  }, [deviceLocale]);
  return <I18nProvider locale={locale}><MobileAppBody {...props} onLanguage={onLanguage} /></I18nProvider>;
}

// 폰 앱의 최상위 화면(데스크톱 App.jsx 와 따로): 로그인 → 아래 탭(채널 · DM · 에이전트 · 서비스 봇, Tabs.jsx) → 방 → 스레드로 한 화면씩 쌓입니다.
// 화면 이름과 화면은 routes.jsx 에서 정합니다.
import { watchDeletion } from '@app/lib/deletionWatch.js';
import { BRAND_NAME } from '@core/brand.mjs';
import { gather } from '@core/gather.mjs';
import { throttle } from '@app/lib/unreadThreads.js';
import { cardName } from '@core/myName.mjs';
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
import { closeModal, escGoesBack, visibleSearchCancel } from './backTargets.js';
import { forgetGoneEdits, goneText, roomsGone, withoutAdmin, withoutRooms } from './roomGone.js';
import { mergeMe } from '@app/lib/meUpdate.js';
import { forgetProfiles, keepPeople, rememberProfiles } from '@app/lib/profiles.js';
import AiConsentPrompt from './AiConsentPrompt.jsx';
import PlacePrompt from './PlacePrompt.jsx';
import RepeatsPrompt from './RepeatsPrompt.jsx';
import UsePrompt from './UsePrompt.jsx';
import InviteSheet from './InviteSheet.jsx';
import { createInviteFlow, EMPTY_INVITE, listenInviteUrls } from './inviteFlow.js';
import { backUnsent, forgetRoomDrafts, pauseRooms, restUnsent, settleUnsent } from './roomDraft.js';
import { resumeExtras } from './roomExtras.js';
import { clearPlanDrafts } from '@app/lib/flowDrafts.js';
import { clearEdits } from '@app/lib/editDrafts.js';
import { forgetAiDrafts } from './aiDraft.js';
import { forgetReviewNotes } from './reviewNotes.js';
import { forgetAiImages } from './aiImages.js';
import { forgetTools, toolsOf } from './tools.js';
import { setToolStore } from '@app/lib/tools.js';
import { BotWaits, forgetSvcBots, svcOn } from './SvcBots.jsx';
import Nav from './Nav.jsx';
import { leaveThen } from './leaveThen.js';
import { followKeyboard } from './keyboard.js';
import { tellTextRoom } from './textSize.js';
import { ROUTES } from './routes.jsx';
import { notifyText } from './Notices.jsx';
import { useUnreadThreads } from './Activity.jsx';
import { useTasks } from './Home.jsx';
import { notificationToast } from '@core/notificationPreview.mjs';
import { shouldTellMain } from '../../../app/electron/notifyRules.mjs';
import { UpdateNeed } from './UpdateNeed.jsx';
import { RoomContext, clearPhotos, errorText, photoNow, useToast } from './parts.jsx';
import { keepFace } from '@app/lib/accountFaces.js';
import { clearInviteUrls } from '@app/lib/inviteLinks.js';
import { clearReads, readsHeard } from '@app/lib/roomReads.js';
import { useShownWhile } from '@app/lib/loadPhase.js';
import AppNotice from '@app/components/AppNotice.jsx';
import { turnAsks } from '@app/lib/navLists.js';
import { withRoomAsks } from '@app/lib/homeBoard.js';
import { connText, noteConn, noticeOf, onPullFail, retryFails, useAutoReconnect, useFailNotice, useScreenFail } from '@app/lib/appNotice.js';
import { refreshVisibleJobs } from '@app/lib/usePullRefresh.js';
import { ApprovalContext, ApprovalSheet, useApprovals } from './Approvals.jsx';
import { askScreen, namedAsks, stackTo, taskAsks, waitingTotal } from './aiState.js';
import { takeReturn } from './addAccount.js';
import { HOME, TABBED, dropRoomTabs, mapStacks, openIn, pickTab, settleDm, shownTab, startNav, withStack } from './tabStacks.js';
import { TabBar } from './Tabs.jsx';
import SideShell from './SideMenu.jsx';
import { forgetAllAsks } from './askDraft.js';
import { useConnNotice } from './connNotice.js';
import { useMacsReady } from './macWhy.js';
import { RELEASES } from './SettingsApp.jsx';
import { rememberNotes } from '@app/lib/whatsNew.js';
import { useSharedSettings } from './sharedSettings.js';
import { alertPlace, messageAlert } from '@core/botName.mjs';
import { applyGameEvent, forgetLeft, readTurn, resetGames } from '@app/lib/games.js';
import { resetRoster, roomMemberEvent, rosterReconnected } from '@app/lib/useRoomMembers.js';
import { useTheme } from './theme.js';
import { I18nProvider, useT } from '@app/lib/i18n.jsx';
import { loadLocale, localeLoadFailed, onLocaleLoadError, t as tNow } from '@core/i18n/index.mjs';
import { shownRooms } from '@core/displayNames.mjs';
import { ALL_GROUP } from '@app/lib/chatGroups.js';
import { applyLocale, lastLocale, resolvePhoneLocale } from './locale.js';
import { mayCreateSpace, readSpaceSel, resolveSpace, showSwitcher, writeSpaceSel } from './workspace.js';
import { LAST_SPACE_NAME, noteSpace, readSpaceNote } from '@app/lib/lastSpace.js';
import { dmSpaceOf, visibleInSpace } from '@app/lib/spaceGroups.js';
import { knowsMember, membersTouchMe, roomsAfterMembers, spacesAfterMembers } from '@app/lib/spaces.js';
import { applyMessageCreated } from '@app/lib/roomListEvents.js';
import { clearReadSent, onReadDone, onReadStale, threadViewNow } from './roomRead.js';
import { listAction } from './roomListSync.js';
import { createRoomFeed } from '@app/lib/roomFeed.js';
import { OrgHomeGate } from './OrgHome.jsx';
import { alertTurn, approvalRow, readRecent, rememberRecent, seenKey, seenStore, tabCounts, writeRecent } from './navLists.js';
import { newAsks, readAskSeen, turnIsNew, withAskSeen, writeAskSeen } from '@app/lib/readAlerts.js';
import { lentMacs } from './lentMac.js';
import { pushRoute } from './pushRoute.js';
import { useDeviceAsks } from '@app/lib/useDeviceAsks.js';
import NewDeviceSheet from './NewDeviceSheet.jsx';
import TrustSheet from './TrustSheet.jsx';
import { askViewedRoom } from './ask.js';
import { ImageOpener } from '@app/lib/markdown.jsx';
import { dataPics } from '@app/lib/agentPics.js';
import { BigImage } from './AiParts.jsx';
const Setup = lazyScreen(() => import('./Setup.jsx'), { where: 'setup' });
import { PHONE_FLOWS, accountAfter, cleanSetupPhone, decideSetup } from '@core/onboarding.mjs';
const SETUP_WAIT_MS = 1500; // 처음 설정이 내 Mac 목록을 기다리는 가장 긴 시간

// 값은 사전 키예요(화면에 그릴 때 t 로 읽음, 상태에 글이 아니라 키를 담아 언어를 바꿔도 따라감).
const EXPIRED = {
  unauthorized: 'alerts.notice.expired',
  expired: 'alerts.notice.expired',
  device_removed: 'mobile.app.deviceRemoved',
  password_changed: 'alerts.notice.passwordChanged',
  password_recovered: 'alerts.notice.passwordRecovered',
  password_reset: 'alerts.notice.passwordReset',
  disabled: 'alerts.notice.disabled',
  locked: 'alerts.notice.locked',
  account_deleted: 'alerts.notice.accountDeleted',
  update_required: 'mobile.app.updateWhere',
};
const DELETION_NOTICE = {
  deletion_removed: 'alerts.notice.deletionRemoved',
  deletion_processing: 'alerts.notice.deletionProcessing',
  deletion_unconfirmed: 'alerts.notice.deletionUnconfirmed',
  deletion_not_received: 'alerts.notice.deletionNotReceived',
};
const NO_TURN = { status: 'loading', list: { decisions: [], questions: [] }, decisions: new Set(), questions: new Set() };
const READING = { rooms: [], spaces: [], space: null, turn: NO_TURN, listState: { loading: true, problem: '' } }; // 아직 아무것도 받지 않은 홈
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
  // 아래 탭과 그 탭들의 화면 묶음(tabStacks.js). setStack 은 보이는 묶음만 바꿔요
  const [nav, setNav] = useState(startNav);
  const { stack } = nav;
  const setStack = useCallback((next) => setNav((n) => withStack(n, next)), []);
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
  useEffect(() => { setToolStore(() => toolsOf(room)); }, [room]); // "/" 목록·말풍선의 도구 로고
  useEffect(() => { room.drafts?.dropCleared(rooms); }, [room, rooms]);
  useEffect(() => { rememberProfiles([user, ...rooms.map((r) => r.dm)]); }, [user, rooms]); // 색·사진을 번호로만 아는 자리도 같은 얼굴(Mac App.jsx 와 같음)
  // want: 목록 칸이 주는 '보일 줄' 거르개(채널만·DM만). 주면 보일 줄이 늘 때까지 최대 5쪽을 차례로 이어 받아요(한 몸짓, lib/roomFeed.js more).
  const moreRooms = useCallback((want) => roomFeed.current?.more(typeof want === 'function' ? { want, max: 5 } : undefined), []);
  const [org, setOrg] = useState(null);
  const [listState, setListState] = useState({ loading: true, problem: '' });
  const [turn, setTurn] = useState(NO_TURN);
  // Markdown 속 그림(data URL)을 누르면 공용 이미지 보기로 크게(채널 글·에이전트 답·승인 계획 모두)
  const [mdImage, setMdImage] = useState(null);
  const openImage = useCallback((src, name, _row, text) => setMdImage(dataPics(text, src, name || t('chat.markdown.image'))), [t]);
  const closeImage = useCallback(() => setMdImage(null), []);
  const topKey = stack.at(-1).key;
  useEffect(() => { setMdImage(null); }, [topKey, phase]); // 알림을 눌러 다른 화면이 열리면 그림도 닫아요
  const turnRequest = useRef(0);
  const turnShown = useRef(0); // 화면에 쓴 답의 번호: 더 앞선 답만 버려요(마지막 답만 쓰면 알림이 이어지는 동안 내 차례가 바뀌지 않아요)
  const [asks, setAsks] = useState([]);
  const [keysHeld, setKeysHeld] = useState(false); // 서버 답을 믿을 수 없어 열쇠 맞추기를 멈춘 중(맨 위 띠, Mac 과 같음)
  const [conn, setConn] = useState({ status: 'idle' });
  // 앱이 앞에 나와 있는지(연결 띠는 앞에 있는 동안 오래 끊겼을 때만 보임, connNotice.js)
  const [awake, setAwake] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
  const connNote = useConnNotice(conn.status, awake);
  const connStuck = connNote.long || conn.reason === 'limited';
  useEffect(() => { room.remote?.setStuck?.(connStuck); }, [room, connStuck]);
  const refreshFail = useFailNotice(); // 앱 맨 위 안내 띠에 오른 화면 전체의 실패(@app/lib/appNotice.js)
  const [toastNode, toast] = useToast();
  // 언어 팩을 받지 못해 언어를 바꾸지 못했으면 지금 언어 그대로 알려요(Mac 과 같은 문구)
  useEffect(() => onLocaleLoadError(() => toast(tNow('settings.language.loadFailed'), 'bad')), [toast]);
  const stackRef = useRef(stack);
  stackRef.current = stack;
  const navRef = useRef(nav);
  navRef.current = nav;
  const sideRef = useRef(false);
  const [side, setSide] = useState(false); // 왼쪽 목록(SideMenu.jsx)이 열려 있음
  sideRef.current = side;
  useEffect(() => { if (side && (stack.length > 1 || phase !== 'main')) setSide(false); }, [side, stack.length, phase]); // 연 채 알림으로 다른 화면이 열리거나 로그아웃됨: 돌아왔을 때 저절로 열리지 않게
  const parkedLayers = useMemo(() => Object.values(nav.parked).flatMap((s) => s.slice(1)), [nav.parked]);
  // 내 Mac의 AI가 보낸 승인 요청: 앱 어디서든 아래 시트로 보이고, 닫아 두면 위쪽 알림 줄과 아래 탭 숫자로 남습니다.
  const asked = useApprovals({ room, toast, enabled: phase === 'main' && !!user });
  // Mac 과 함께 쓰는 설정(즐겨찾는 사람·대화 그룹·작업(베타)): 서버가 기준(sharedSettings.js)
  // 보고 있는 즐겨찾는 그룹 칩(채널 탭·DM 탭마다 따로, 기기마다 따로, 폰에만 기억). 채널 탭은 예전 대화 탭의 값을 이어 씀
  const [groupSel, setGroupSelState] = useState(() => ({ channel: room.prefs?.get('chatGroupSel') || ALL_GROUP, dm: room.prefs?.get('dmGroupSel') || ALL_GROUP }));
  const setGroupSel = useCallback((kind, id) => {
    setGroupSelState((cur) => ({ ...cur, [kind]: id }));
    room.prefs?.set(kind === 'dm' ? 'dmGroupSel' : 'chatGroupSel', id === ALL_GROUP ? '' : id);
  }, [room]);
  // 최근에 본 것: 이 폰에서 연 방의 순서. 계정마다 이 폰에만 기억하고 서버에 올리지 않아요(navLists.js).
  const [recent, setRecent] = useState([]);
  useEffect(() => { setRecent(readRecent(room.prefs, user?.id)); }, [room, user?.id]);
  // 알림 화면에서 읽은 내 차례 줄(점과 알림 화면의 수에서만 빠지고 줄은 답할 때까지 남아요, Mac 과 같음)
  const readKey = seenKey(user?.id);
  const [askRead, setAskRead] = useState({ key: '', seen: [] });
  if (askRead.key !== readKey) setAskRead({ key: readKey, seen: readAskSeen(readKey, seenStore(room.prefs)) });
  useEffect(() => { if (askRead.seen.length) writeAskSeen(askRead.key, askRead.seen, seenStore(room.prefs)); }, [room, askRead]);
  const seeAsk = useCallback((keys) => setAskRead((cur) => { const seen = withAskSeen(cur.seen, keys); return seen === cur.seen ? cur : { ...cur, seen }; }), []);
  // 보고 있는 워크스페이스(계정마다 이 기기에만 기억). 기억한 것이 없어졌으면 전체 워크스페이스로 돌아갑니다(workspace.js).
  const [spaceSelId, setSpaceSelId] = useState(null);
  useEffect(() => { setSpaceSelId(readSpaceSel(room.prefs, user?.id)); }, [room, user?.id]);
  const space = useMemo(() => resolveSpace(spaces, spaceSelId), [spaces, spaceSelId]);
  // 고르개가 보이는 계정이면 이름을 남겨, 다음에 목록을 받지 못한 동안 홈에 보여요(Home.jsx SpaceSwitcher)
  const spaceWho = user ? `${room.serverUrl}|${user.id}` : '';
  useEffect(() => forgetAllAsks, [spaceWho]); // 로그아웃·계정 바꿈: 질문에 쓰던 답을 남기지 않아요
  const spaceNote = useMemo(() => (space ? null : readSpaceNote(room.prefs?.get?.(LAST_SPACE_NAME), spaceWho)), [room, space, spaceWho]);
  const switches = showSwitcher(spaces) || mayCreateSpace({ user, org, spaces });
  useEffect(() => { if (spaceWho && space) room.prefs?.set?.(LAST_SPACE_NAME, switches ? noteSpace(spaceWho, space) : ''); }, [room, spaceWho, space, switches]);
  // 알림·딥링크로 방을 열 때 최신 목록과 선택을 읽으려고 둡니다.
  const roomsRef = useRef(rooms);
  roomsRef.current = rooms;
  const spacesRef = useRef(spaces);
  spacesRef.current = spaces;
  const spaceSelRef = useRef(spaceSelId);
  spaceSelRef.current = spaceSelId;
  const setSpace = useCallback((id) => { setSpaceSelId(id); writeSpaceSel(room.prefs, user?.id, id); }, [room, user?.id]);
  const shared = useSharedSettings({ room, enabled: phase === 'main' && !!user, userId: user?.id, onRefused: (e) => toast(errorText(e), 'bad') });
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
  useEffect(() => { if (user?.id) rememberNotes(room.prefs, RELEASES[0]); }, [room, user?.id]); // 새로운 기능의 안 읽음 점(설정 › 앱 정보)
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
  // 곧 열 처음 설정: 내 Mac 목록을 받은 뒤에 열어요(에이전트 동의 단계가 있는지 알아야 단계 수가 바뀌지 않아요). 목록이 늦으면 SETUP_WAIT_MS 까지만 기다려요. 그동안 홈은 읽는 중인 모습(뼈대) 그대로 둬요: 채워졌다가 바로 덮이지 않게요.
  const setupDue = !setupOpen && (setupDecision?.kind === 'full' || setupDecision?.kind === 'device');
  const setupReady = useMacsReady(room.remote, setupDue && setupDecision.flow === 'full', SETUP_WAIT_MS);
  const savedMark = useRef('');
  useEffect(() => {
    if (!setupDecision || !user) return;
    const mark = `${user.id}:${setupDecision.saveAccount ? 'a' : ''}${setupDecision.saveDevice ? 'd' : ''}`;
    if ((setupDecision.saveAccount || setupDecision.saveDevice) && savedMark.current !== mark) {
      savedMark.current = mark;
      if (setupDecision.saveAccount) shared.set('onboarding', setupDecision.saveAccount);
      if (setupDecision.saveDevice) writeSetup(setupDecision.saveDevice);
    }
    if (setupDue && setupReady) {
      const first = setupDecision.flow === 'full' && pushPerm !== 'prompt' ? 'profile' : PHONE_FLOWS[setupDecision.flow][0];
      const step = setupRec?.step && PHONE_FLOWS[setupDecision.flow].includes(setupRec.step) ? setupRec.step : first;
      setSetupOpen((cur) => cur || { flow: setupDecision.flow, step, replay: false });
    }
  }, [setupDecision, setupReady, setupDue]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!user) setSetupOpen(null); }, [user]);
  const setupProgress = ({ step, done: finished, info }) => {
    if (setupOpen?.replay) return;
    if (step) writeSetup({ flow: setupOpen?.flow, step });
    if (finished === 'push') writeSetup({ push: info?.push === true });
    if (finished === 'profile' || finished === 'look') shared.set('onboarding', accountAfter(shared.values.onboarding, { [finished]: true }, new Date()));
    else if (setupOpen?.flow === 'full' && !shared.values.onboarding) shared.set('onboarding', accountAfter(null, {}, new Date())); // 시작하면 계정 기록을 만들어 둠
  };
  const setupFinish = (_skipped, finished, info) => {
    if (!setupOpen?.replay) {
      if (setupOpen?.flow === 'full') shared.set('onboarding', accountAfter(shared.values.onboarding, { done: true }, new Date()));
      writeSetup({ flow: setupOpen?.flow, step: '', done: true, ...(finished === 'push' ? { push: info?.push === true } : {}) });
    }
    setSetupOpen(null);
  };
  const replaySetup = () => setSetupOpen({ flow: 'full', step: pushPerm === 'prompt' ? 'push' : 'profile', replay: true });
  // ---------- 시작과 로그인 상태
  const [offlineTries, setOfflineTries] = useState(0); // 서버에 닿지 못한 시도 횟수(연결 끊김 화면이 세 번 넘으면 까닭을 보여 줌)
  const [outdated, setOutdated] = useState(false); // 서버가 이 판의 앱을 더 받지 않음
  const boot = useCallback(async () => {
    const r = await room.restore().catch(() => ({ status: 'offline' }));
    if (r.status !== 'offline') setOfflineTries(0);
    if (r.status === 'ok') { setUser(r.user); setPhase('main'); return; }
    setOutdated(r.reason === 'update_required');
    if (r.status === 'offline') { setOfflineTries((n) => n + 1); setPhase('offline'); return; }
    setDeletionStatus(DELETION_NOTICE[r.status] ? r.status : '');
    setNotice((r.status === 'expired' || r.status === 'locked') && !r.fresh ? EXPIRED[r.reason || r.status] || EXPIRED.expired : '');
    setPhase('auth');
  }, [room]);
  useEffect(() => { boot(); }, [boot]);
  const userRef = useRef(user);
  userRef.current = user;
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  // 계정 삭제 결과를 아직 모르거나 서버가 처리하는 중이면 로그인 화면에 있는 동안 저절로 확인해요.
  const deletionOpen = phase === 'auth' && ['deletion_processing', 'deletion_unconfirmed'].includes(deletionStatus);
  useEffect(() => (deletionOpen ? watchDeletion({ check: () => room.checkAccountDeletion(), onResult: setDeletionStatus }) : undefined), [deletionOpen, room]);
  // 서버에 닿지 않을 때는 몇 초마다 다시 해 봅니다.
  useEffect(() => {
    if (phase !== 'offline') return undefined;
    const t = setInterval(boot, 5000);
    return () => clearInterval(t);
  }, [phase, boot]);

  useEffect(() => {
    const onUser = (u) => {
      const was = userRef.current;
      if (was && was.id !== u?.id) keepFace({ serverUrl: room.serverUrl, userId: was.id }, photoNow(was.id, was.photoV, cardName(was))); // 계정 목록에서도 같은 얼굴(목록에 없는 계정의 것은 목록이 버려요)
      setUser(u);
      if (u) {
        setNotice(''); setDeletionStatus(''); setPhase('main');
        if (takeReturn()) setNav((n) => openIn(n, n.tab, [entry('settings')], { slide: false }));
        return;
      }
      setPhase('auth');
      room.prefs?.set?.(LAST_SPACE_NAME, '');
      setNav(startNav());
      roomFeed.current?.close(); // 다른 계정의 늦은 답이 목록을 바꾸지 않게
      roomFeed.current = null;
      resetRoster(); // 멘션 명단도(방 번호가 겹칠 수 있어요)
      setRoomsState([]);
      setRoomsPage({ partial: false, loading: false, failed: false });
      setSpaces([]);
      setOrg(null);
      turnShown.current = ++turnRequest.current;
      setTurn(NO_TURN);
      setListState({ loading: true, problem: '' });
      setAsks([]);
      forgetTools();
      clearPhotos();
      clearInviteUrls();
      clearReads();
      clearEdits(); // 고치던 글
      forgetSvcBots();
      forgetRoomDrafts(room);
      clearPlanDrafts(); // 진행 단계에서 쓰던 할 일
      forgetAiDrafts(room);
      forgetReviewNotes();
      forgetAiImages();
    };
    const onExpired = (reason) => {
      setDeletionStatus(DELETION_NOTICE[reason] ? reason : '');
      setNotice(DELETION_NOTICE[reason] ? '' : EXPIRED[reason] || EXPIRED.expired);
    };
    const onAsks = (list) => setAsks(list);
    const onState = (s) => {
      setConn(s);
      if (s?.reason === 'outdated') setOutdated(true); // 쓰는 중에 서버가 이 앱을 더 받지 않게 됨: 로그인은 그대로 두고 업데이트할 곳을 보여 줘요
      else if (s?.status === 'connected') setOutdated(false);
    };
    const onNotice = (text, tone = 'info') => toast(text, tone);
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

  // 다시 이어질 때마다 줄을 선 글을 저절로 보내고, '보내지 못했어요'로 남은 글이 실은 이미 갔으면 조용히 지워요(roomDraft.js settleUnsent). limited: 실시간 알림만 못 받고 보내기는 됨
  const connected = phase === 'main' && conn.status === 'connected';
  const sendable = connected || (phase === 'main' && conn.reason === 'limited');
  useEffect(() => { if (sendable && user?.id) settleUnsent(room, user.id, () => toast(tNow('nav.app.postFailed'), 'bad')); }, [room, sendable, user?.id, toast]);
  useEffect(() => { if (user?.id) backUnsent(room, user.id); }, [room, user?.id]); // 끊긴 채 켜도 줄 선 글이 보이고, 대화 목록이 보내지 못한 글을 알려요
  useEffect(() => { if (connNote.shown && !sendable && user?.id) restUnsent(room); }, [room, connNote.shown, conn.status, sendable, user?.id]); // 연결 띠가 떴으면 갔는지 묻던 글도 "보내는 중"으로 두지 않아요

  // 화면 키보드: 입력칸이 키보드와 같은 움직임으로 오르내리고 키보드 바로 위에 붙습니다(keyboard.js).
  useEffect(() => followKeyboard(), []);

  // 기기 글자 크기를 아주 크게 쓰면(iOS 큰 글씨) 탭 막대 글자를 숨기고 아이콘만 둡니다(mobile.css 의 .large-text).
  // 글자 크기를 바꿔도 창 크기는 그대로라, 1rem 폭의 보이지 않는 막대의 크기 변화로 알아챕니다.
  useEffect(() => {
    const probe = document.createElement('span');
    probe.className = 'rem-probe';
    probe.setAttribute('aria-hidden', 'true');
    document.body.appendChild(probe);
    const check = () => tellTextRoom({ rem: probe.getBoundingClientRect().width });
    check();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(check) : null;
    ro?.observe(probe);
    window.addEventListener('resize', check);
    return () => { ro?.disconnect(); window.removeEventListener('resize', check); probe.remove(); };
  }, []);

  // 머리줄 아래 안내 알약은 폰 폭에서 문장이 여러 줄로 늘어나요(PH-003, 큰 글씨·영어 문구면 세 줄). 알림 줄(--toast-top)이 알약에 겹치지 않게
  // 알약의 실제 높이 + 간격 8 을 --note-h 로 알려요. 알약이 없으면 mobile.css 기본값(0)으로 돌아가요. 로그인 화면(.m-auth)의 알약은 알림 줄과 상관없어요.
  const noticeOn = !!user && (connNote.shown || !!refreshFail);
  useEffect(() => {
    const el = noticeOn ? document.querySelector('.app > .app-notice') : null;
    const css = document.documentElement.style;
    if (!el) { css.removeProperty('--note-h'); return undefined; }
    const fit = () => css.setProperty('--note-h', `${Math.max(40, Math.round(el.getBoundingClientRect().height) + 8)}px`);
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
  // 다음 다시 받기가 첫 쪽 끝부터 다시 내려가야 하는지: 끊긴 사이 사건을 놓쳤을 수 있음(다시 연결 hello·당겨서 새로고침·다시 시도·처음 받기),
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
      const t = await readTurn(() => room.api('GET', '/api/my-turn'));
      if (request < turnShown.current) return;
      turnShown.current = request;
      const list = turnAsks(t);
      setTurn({ status: 'ready', known: true, list, games: t?.games, gamesAt: t?.gamesAt, decisions: new Set(list.decisions.map((d) => d.messageId)), questions: new Set(list.questions.map((q) => q.messageId)) });
      return true;
    } catch {
      if (request === turnRequest.current) setTurn((previous) => ({ ...previous, status: 'error' }));
      return false;
    }
  }, [room]);
  const loadOrg = useCallback(() => room.api('GET', '/api/org').then((out) => setOrg(keepPeople(out)), () => {}), [room]);
  // full: 목록을 첫 쪽 끝부터 다시 내려 받아요(당겨서 새로고침·처음 받기, loadList 의 listFull 설명)
  const refreshAll = useCallback((full = false) => Promise.all([loadList(full === true), loadTurn(), loadOrg()]), [loadList, loadTurn, loadOrg]);
  // 당겨서 새로고침(U-001·U-095): refreshAll 과 같은 일인데, 목록이나 내 차례를 받지 못하면 던져요(usePull 이 짧은 알림 줄로 알림).
  // 받지 못해도 보이던 목록·숫자는 그대로예요(loadList·loadTurn 이 실패 때 지우지 않음).
  const pullAll = useCallback(async () => {
    const [list, myTurn] = await refreshAll(true);
    if (list === false || myTurn === false) throw new Error('refresh_failed');
  }, [refreshAll]);

  useEffect(() => {
    if (phase !== 'main') return undefined;
    refreshAll(true);
    setAsks(room.keyAsks());
    const missed = missedRooms.current;
    const listSoon = gather(() => { if (listTouch.current === 'all') listTouch.current = null; loadList(); }, 600);
    // ids: 사건이 가리킨 방(주지 않으면 모두). 600ms 안에 여러 번 부르면 한 번만 받고 가리킨 방을 합쳐요.
    // full: 다시 연결(hello)·오래된 방이 들어올 수 있는 사건이면 첫 쪽 끝부터 다시(listFull)
    const soon = (ids, full = false) => {
      if (full) listFull.current = true;
      if (!ids) listTouch.current = 'all';
      else if (listTouch.current !== 'all') listTouch.current = new Set([...(listTouch.current || []), ...ids.map(Number)]);
      listSoon.run();
    };
    const onEvent = (m) => {
      readsHeard(m); // 채널 정보가 기억해 둔 글(@app/lib/roomReads.js)
      forgetLeft(m, room.user?.id); // 나간 대화의 게임(@app/lib/games.js)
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
        if (m.data.member) rememberProfiles([m.data.member], true); // 열어 두지 않은 채널의 사람도 바꾼·지운 사진과 색이 바로(Mac App.jsx 와 같음)
        roomMemberEvent(Number(m.roomId), m.data.member || { userId: m.data.left }, !!m.data.left);
      }
      if (m?.type === 'account.cache.removed') forgetProfiles(m.authors);
      // 볼 수 없게 된 방의 화면이 열려 있으면 걷고(그 위의 스레드·설정까지) 까닭을 알려요. 제목 없는 빈 화면이 남지 않게(PA3a-07, Mac 이 그 방의 탭을 닫는 것과 같음)
      const gone = roomsGone(m, room.user?.id, roomsRef.current);
      forgetGoneEdits(gone);
      if (gone?.why === 'space') pauseRooms(room, gone.roomIds);
      if (gone) setNav((n) => mapStacks(n, (s) => withoutRooms(s, gone.roomIds))); // 다른 탭에 둔 것도
      if (gone && withoutRooms(stackRef.current, gone.roomIds) !== stackRef.current) {
        const open = gone.roomIds.find((id) => stackRef.current.some((e) => Number(e.params?.roomId) === id));
        const text = goneText(gone, roomsRef.current.find((r) => r.id === open) || null, tNow);
        if (text) toast(text, 'info');
      }
      // 채널 관리자가 나를 내보냈어요: 목록은 위에서 다시 받고(그 채널이 빠짐), Mac 과 같은 글로 알려요.
      if (m?.type === 'event' && m.event === 'member.changed' && m.data?.removed === true && m.data.left === room.user?.id) {
        toast(tNow('nav.app.removedFrom', { title: roomsRef.current.find((r) => r.id === Number(m.roomId))?.title || '' }), 'info');
      }
      if (m?.type === 'event' && m.event === 'message.created' && !action.lookup) {
        const info = shouldTellMain(m.data, roomsRef.current.find((r) => r.id === (m.roomId || m.data?.roomId)), room.user);
        if (info) onNotify({ kind: 'chat', ...info, messageId: m.data.id });
      }
      if (m?.type === 'hello' || m?.type === 'blocks.changed' || m?.type === 'room.cleared') loadTurn();
      if (m?.type === 'hello') rosterReconnected(); // 다시 연결: 큰 방의 멘션 명단·열린 구성원 화면을 다시 받아요(Mac onConnStatus 와 같음)
      if (m?.type === 'hello') setUser((u) => mergeMe(u, m.user)); // 끊긴 사이에 바뀐 것(앱 관리자 지정·해제 등)
      if (m?.type === 'hello') loadOrg(); // 회사 관리자 지정·해제도
      // 나를 앱 관리자·회사 관리자로 정하거나 해제함: 회사 정보와 내 정보를 다시 읽어요(Mac App.jsx 와 같음)
      if (m?.type === 'org_changed') { loadOrg(); room.api('GET', '/api/me').then((r) => setUser((u) => mergeMe(u, r?.user)), () => {}); }
    };
    // 첫 알림은 바로 읽고, 알림이 몰릴 때는 내 차례 조회와 그에 따른 전체 화면 갱신만 초당 한 번으로 모아요.
    const turnSoon = throttle(loadTurn, 1000);
    const onNotify = (m) => {
      turnSoon.run();
      // 보고 있는 방의 알림은 띄우지 않습니다.
      const top = stackRef.current.at(-1);
      if (m.roomId && top?.params?.roomId === Number(m.roomId)) return;
      // 메시지 알림은 이 폰이 푼 내용이 있으면 보낸이와 그 내용을, 없으면 예전 문장을 보여요(core/botName.mjs messageAlert).
      const alert = messageAlert(m, tNow);
      if (notifyText(m) && !m.muted) toast(alert ? notificationToast(alert.title, { ...m, roomTitle: alertPlace(m) }) : notificationToast(notifyText(m), m), 'info');
    };
    // 열쇠를 새로 받으면 목록과 내 차례(질문·판정 제목)를 다시 풀어 옵니다.
    const onKeys = () => { readsHeard({ type: 'keys' }); soon(); loadTurn(); };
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
    return () => { listSoon.cancel(); turnSoon.cancel(); missed.clear(); offRead(); offStale(); clearReadSent(); room.off('event', onEvent); room.off('notify', onNotify); room.off('keys', onKeys); };
  }, [phase, room, refreshAll, loadList, loadTurn, loadOrg, toast, setRooms]);

  // 관리자에서 내려왔으면 열어 둔 관리 화면을 걷어요(Mac 설정의 관리 탭이 닫히는 것과 같음)
  useEffect(() => { if (user) setNav((n) => mapStacks(n, (s) => withoutAdmin(s, user))); }, [user]);

  // ---------- 이동
  // replace: 지금 화면을 새 화면으로 바꿔 끼움(새 홈 대화를 시작하면 고르기 화면 대신 그 대화가 남게)
  const go = useCallback((kind, params = {}, { replace = false } = {}) => {
    if (!ROUTES[kind]) return;
    setStack((s) => (replace && s.length > 1 ? [...s.slice(0, -1), entry(kind, params)] : [...s, entry(kind, params)]));
  }, []);
  const isDm = useCallback((id) => !!roomsRef.current.find((r) => r.id === id)?.dm, []);
  useEffect(() => { setNav((n) => settleDm(n, isDm)); }, [rooms, isDm]); // 방 목록보다 먼저 연 다이렉트 메시지(앱이 꺼진 채 알림을 누름)
  /** 그 탭에서 이 화면을 새로 엶(왼쪽 목록의 최근 줄): 밀지 않고 바로 */
  const openAt = useCallback((tab, kind, params) => leaveThen(() => setNav((n) => openIn(n, tab, [entry(kind, params)], { slide: false }))), []);
  /** 그 탭의 목록으로 */
  const showTab = useCallback((tab) => leaveThen(() => setNav((n) => openIn(n, tab, []))), []);
  /** 새 작업 시트를 엶(왼쪽 목록·시작 목록). 켜진 Mac 이 없으면 에이전트 목록이 그 말을 해요 */
  const [taskAsk, setTaskAsk] = useState(0);
  const newTask = useCallback(() => { showTab('ai'); setTaskAsk((n) => n + 1); }, [showTab]);
  // 아래 탭을 누름: 다른 탭이면 거기서 보던 화면으로, 보는 탭이면 목록으로, 이미 목록이면 맨 위로(ListRoot 가 reselect 를 봐요)
  const [reselect, setReselect] = useState(0);
  const onTab = useCallback((id) => {
    const now = navRef.current;
    if (pickTab(now, id, isDm) === now) { setReselect((n) => n + 1); return; }
    leaveThen(() => setNav((n) => pickTab(n, id, isDm)));
  }, [isDm]);
  // 새 기기 로그인 요청(소유자 결정 61번): 보던 화면 위에 시트로 물어요(NewDeviceSheet). 글을 쓰는 중이거나 다른 시트가 열려 있으면 알림 줄과 ☰ 점·설정 톱니 배지로만 알려요.
  // 알림 줄의 [보기]나 푸시를 누른 때 그사이 끝났으면 끝났다고 말해요.
  const showDevice = useCallback(() => room.deviceAsk.show().then((shown) => { if (!shown) toast(tNow('core.account.requestGone'), 'info'); }).catch((e) => toast(errorText(e), 'bad')), [room, toast]);
  const deviceLine = useCallback(() => toast(tNow('nav.app.newDevice'), 'info', { ms: 10e3, action: { label: tNow('nav.app.view'), onClick: showDevice } }), [toast, showDevice]);
  const deviceAsks = useDeviceAsks(() => room.keyReplacementRequests(), {
    who: phase === 'main' ? user?.id : null, online: conn.status === 'connected',
    onNew: (ask) => { room.deviceAsk.show(ask.requestId, { auto: true }).catch(deviceLine); }, // 언제 보일지는 시트가 골라요(lib/deviceAskWhen.js)
  });
  const onDeviceServer = deviceAsks.onServer;
  useEffect(() => { room.on('event', onDeviceServer); return () => { room.off('event', onDeviceServer); }; }, [room, onDeviceServer]);
  const back = useCallback(() => leaveThen(() => {
    setStack((s) => (s.length > 1 ? s.slice(0, -1) : s));
    loadList();
  }), [loadList]);
  // 나가거나 지운 방의 화면을 걷어요(서버 알림이 먼저 와서 이미 걷었으면 그대로)
  const closeRoom = useCallback((roomId) => { setNav((n) => mapStacks(n, (s) => withoutRooms(s, [Number(roomId)]))); void refreshAll(); }, [refreshAll]);
  /** 방을 엽니다. 알림·왼쪽 목록에서 열면(fresh) 그 종류의 탭 → 방(→ 스레드)으로 새로 쌓고, 목록에서 열면 지금 화면 위에 쌓습니다. swap: 밀지 않고 바로 */
  // stage: 열면서 진행 단계 시트를 띄움(단계 담당자 지목 알림을 눌렀을 때) · invite: 열면서 초대 시트를 띄움(시작 목록의 동료 초대)
  const openRoom = useCallback((roomId, { threadId = null, focusId = null, answering = false, fresh = false, spaceId = null, stage = false, invite = false, only = false, swap = false } = {}) => {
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
      feed.lookup([id]).then((got) => { const row = got.get(id); if (row && roomFeed.current === feed) { fit(row); if (fresh && row.dm) setNav((n) => settleDm(n, (x) => x === id)); } }, () => {});
    }
    const add = [entry('room', { roomId: id, focusId: threadId || focusId, ...(stage ? { stage: true } : {}), ...(invite ? { invite: true } : {}) })];
    if (only && threadId) add.pop(); // 스레드 목록에서 연 스레드: 뒤로 가면 그 목록으로
    if (threadId) add.push(entry('thread', { roomId: id, threadId: Number(threadId), focusId, answering, ...(only ? { alone: true } : {}) }));
    if (fresh) setNav((n) => openIn(n, target?.dm ? 'dm' : 'channel', add, { slide: !swap }));
    else setStack((s) => [...s, ...add]);
  }, [setSpace]);
  // 초대 링크로 참여했으면 그 채널을 열어요. 로그인 화면에서 바로 들어간다고 알린 초대는 로그인이 끝나자마자 참여해요(inviteFlow.js enter).
  const inviteJoined = useCallback(({ roomId, spaceId }) => {
    refreshAll(true); // 초대 수락: 오래된 방이 들어올 수 있어요
    openRoom(roomId, { spaceId, fresh: true });
  }, [refreshAll, openRoom]);
  const joinedRef = useRef(inviteJoined);
  joinedRef.current = inviteJoined;
  useEffect(() => { if (phase === 'main' && user?.id) void invite.enter(user.id, (joined) => joinedRef.current(joined)); }, [invite, phase, user?.id]);
  // 만든 채널에 아직 저장하지 못한 링크·봇 지침이 있으면 앱을 다시 열거나 다시 연결됐을 때 이어서 저장해요
  useEffect(() => { if (connected && user?.id) resumeExtras({ room, toast, openRoom }); }, [room, connected, user?.id, toast, openRoom]);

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

  // 알림을 눌러 열린 경우: 로그인이 끝난 뒤 그 방(서비스 봇의 확인·실행 알림은 그 봇 화면)으로 갑니다(ui/pushRoute.js).
  useEffect(() => {
    if (phase !== 'main') return undefined;
    opener.listen((t) => {
      if (!room.matchesPushTarget(t)) return;
      const r = pushRoute(t);
      if (!r) return;
      if (r.to === 'device') { showDevice(); return undefined; }
      if (r.to === 'room') return openRoom(r.roomId, { threadId: r.threadId, focusId: r.focusId, fresh: true, stage: !!r.stage });
      if (r.to === 'solo') {
        // 알린 Mac 이 지금 고른 Mac 과 다르고 켜져 있으면 그 Mac 으로 바꿔 열어요(세션은 그 Mac 에 있음).
        const remote = room.remote;
        if (r.mac && remote?.mac?.sid !== r.mac && remote?.macs?.some((m) => m.sid === r.mac && m.online)) remote.pickMac(r.mac, { keep: false });
        setNav((n) => openIn(n, 'ai', [entry('homeAi.chat', { key: r.key, ai: r.ai, name: '', cwd: '', mac: r.mac, push: true })]));
        return undefined;
      }
      if (r.to === 'svcBot') { setNav((n) => openIn(n, 'svc', [entry('svcBot.chat', { botId: r.botId, name: '', push: { runId: r.runId, mac: r.mac, autos: r.autos } })])); return undefined; }
      setNav((n) => openIn(n, n.tab, []));
    });
    return () => { opener.listen(null); };
  }, [phase, opener, openRoom, room, showDevice]);

  // 알림이 바꾼 Mac 은 그 작업·서비스 봇을 보는 동안만: 나오면 고른 Mac 으로 돌아가요(새 작업이 다른 Mac 에서 시작되지 않게)
  // (다른 탭에 둔 작업은 세지 않고, 그 탭으로 돌아오면 다시 그 Mac 으로)
  const doing = stack.findLast((v) => v.kind === 'homeAi.chat' || v.kind === 'svcBot.chat');
  const inTask = !!doing;
  const taskKey = doing?.key || '';
  const taskMac = doing?.params?.mac || doing?.params?.push?.mac || '';
  const lentFor = useRef('');
  const [lend] = useState(lentMacs);
  const inBot = doing?.kind === 'svcBot.chat';
  useEffect(() => {
    const { remote } = room;
    const was = lentFor.current;
    lentFor.current = taskMac;
    if (!taskMac) { if (!inTask || was) remote?.returnMac?.(); return undefined; }
    lend.enter(remote, taskKey, taskMac);
    return () => { if (inBot) lend.leave(remote, taskKey, taskMac); };
  }, [taskKey, taskMac, inTask, inBot, lend, room]);

  // 폰에 붙인 키보드의 Esc: 쌓인 화면은 머리의 < 처럼 하나 뒤로(PA2-07). 열린 시트·찾기 덮개·글 칸이 먼저 받아 처리한 것은 건드리지 않아요.
  useEffect(() => {
    const onKey = (e) => { if (escGoesBack(e, stackRef.current.length, document)) { e.preventDefault(); back(); } };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [back]);

  // 앱이 뒤로 가거나 앞에 올 때, Android 의 뒤로 단추
  useEffect(() => {
    if (!App) return undefined;
    const subs = [];
    App.addListener('appStateChange', ({ isActive }) => {
      setAwake(isActive);
      // 돌아오면 바로 다시 붙고 목록·내 차례를 조용히 다시 받습니다(보던 화면은 그대로 두고 값만 바꿈).
      if (!isActive) { room.background(); return; }
      room.foreground();
      if (room.user) refreshAll();
      else if (phaseRef.current === 'offline') boot(); // 시작하다 서버에 닿지 못한 화면: 다음 차례(5초)를 기다리지 않고 바로
    }).then((s) => subs.push(s));
    App.addListener('backButton', () => {
      const modal = [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].filter((el) => !el.closest('[inert]')).at(-1);
      if (modal) { closeModal(modal); return; }
      if (sideRef.current) { setSide(false); return; } // 왼쪽 목록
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
  }, [App, room, back, refreshAll, boot]);

  // 알림 화면과 그 수가 함께 쓰는 자료(같은 것을 세게): 새 답글 스레드(방 서버)·새 답변이 있는 작업(내 Mac)
  const { items: alertThreads, failed: threadsFailed, load: loadThreads } = useUnreadThreads(room, phase === 'main', roomsRef);
  const [tasksFail, setTasksFail] = useState(null); // 작업 목록을 한 번도 못 받음(오늘 끝난 작업 화면이 다시 시도를 보여 줌)
  const taskRows = useTasks(room, phase === 'main', setTasksFail);
  const alertTasks = useMemo(() => withRoomAsks(taskRows, asked.list), [taskRows, asked.list]); // 채널에서 승인·답을 기다리는 작업은 끝난 것으로 세지 않아요
  const askList = useMemo(() => namedAsks(asked.list, alertTasks), [asked.list, alertTasks]);
  const approvals = { ...asked, list: askList, current: asked.current && (askList.find((a) => a.id === asked.current.id) || asked.current) };
  // 승인 목록·시트의 [더 다듬기]: 그 요청의 대화로 가요. 이미 쌓여 있으면 새로 쌓지 않고 거기로 돌아가요
  asked.goTo.current = (id) => {
    const to = askScreen(askList.find((x) => x.id === id), room.remote?.mac?.sid);
    if (!to) return false;
    leaveThen(() => setStack((s) => stackTo(s, to, entry)));
    return true;
  };
  const alertAgents = useMemo(() => alertTasks.filter((r) => r.unread && !r.archived), [alertTasks]);
  // 탭 숫자(navLists.js tabCounts): 홈·채널·DM = 알림을 끄지 않은 방의 안 읽은 글, 에이전트 = 답을 기다리는 작업,
  // activity = 알림 화면의 안 읽은 것(읽지 않은 답을 기다리는 작업·판정·질문·메시지 보기 요청 + 새 답글 스레드 + 새 답변 작업). 한 작업이 여러 번 물어도 하나예요
  // 쪽으로 받는 중(아직 끝까지 받지 않음)이면 홈·채널·DM 숫자는 받은 줄이 아니라 서버 counts + 이 폰이 바꾼 차이로 세요(@app/lib/roomFeed.js live, 설계 6장).
  const live = roomsPage.partial ? roomFeed.current?.live(spaces.find((x) => x.isDefault)?.id) : null;
  const liveKey = live?.unread ? `${live.unread.channel}:${live.unread.dm}:${live.mentions ?? ''}` : '';
  const [botWaits, setBotWaits] = useState(0);
  const [botRunning, setBotRunning] = useState(false);
  // 서비스 봇 탭은 Mac 막대 배지와 같은 수(svcBots.js botWaitCount)와 점(봇이 일하는 중)
  const counts = useMemo(() => tabCounts({
    rooms, tasks: waitingTotal(approvals.list), agentWaits: waitingTotal(taskAsks(approvals.list)), botWaits, botRunning, decisions: turn.list.decisions.length, questions: turn.list.questions.length,
    threads: alertThreads?.length || 0, agents: alertAgents.length, asks: asks.length, devices: deviceAsks.asks.length,
    unread: waitingTotal(approvals.list.filter((a) => turnIsNew(approvalRow(a), askRead.seen))) + newAsks({ turn: alertTurn({ ...turn.list, asks }), askSeen: askRead.seen }).length, live: live?.unread ? live : null,
  }), [rooms, turn, asks, approvals.list, alertThreads, alertAgents, deviceAsks.asks.length, askRead.seen, liveKey, botWaits, botRunning]); // eslint-disable-line react-hooks/exhaustive-deps
  // 열쇠 맞추기를 멈춤(보안 검토 LOW-C, Mac 과 같음): 맨 위 띠, [다시 시도]는 다시 맞추기. '그래도 계속' 단추는 두지 않아요.
  useScreenFail(keysHeld ? tNow('core.e2ee.syncHeld') : '', () => room.keyResync?.());
  // 끊긴 동안 불러오지 못한 자리는 단추 대신 "연결되면 보여 드려요", 다시 붙으면 스스로 다시 읽어요(@app/lib/appNotice.js noteConn, Mac 과 같음).
  const online = !user || phase === 'boot' || conn.status === 'connected' || conn.reason === 'limited';
  useEffect(() => { noteConn(online, () => room.reconnect?.(), !user || phase === 'boot' || conn.status === 'connected'); }, [online, room, user, phase, conn.status]);
  // 띠에 단추가 없는 대신: 인터넷이 돌아오면 바로, 끊긴 채로 화면을 만지면 바로 다시 붙어요(앱을 다시 열면 아래 room.foreground 가 바로 붙음).
  useAutoReconnect({ networkBack: () => (phase === 'offline' ? boot() : room.networkBack?.()), touch: () => room.reconnectNow?.() });
  useEffect(() => onPullFail(() => toast(tNow('misc.pull.failShort'), 'bad')), [toast]);
  const bootSlow = useShownWhile(phase === 'boot', { delay: 1000 });

  // 시작 화면: 로고는 멈춰 있고(iOS 시작 그림과 같음), 1초가 지나도 시작 중이면 로고 아래에 스피너가 나와요.
  if (phase === 'boot') return <main className="m-splash" aria-busy="true"><span className="disc glass-panel"><MBrand /></span><span className="wm">{BRAND_NAME}</span>{bootSlow ? <div className="wait"><MSpin /></div> : null}</main>;
  if (outdated && (phase === 'offline' || (phase === 'main' && user))) {
    return <><UpdateNeed room={room} onRecheck={phase === 'offline' ? boot : () => room.conn.reconnectManually()} onLogout={() => room.logout().then(() => setPhase('auth'))} onError={(text) => toast(text, 'bad')} />{toastNode}</>;
  }
  if (phase === 'offline') {
    return <><Offline room={room} tries={offlineTries} onRetry={boot} onLogout={() => room.logout().then(() => setPhase('auth'))} onError={(e) => toast(errorText(e), 'bad')} />{toastNode}</>;
  }
  if (phase === 'auth' || !user) return (
    <RoomContext.Provider value={room}>
      <Auth room={room} prefs={prefs} notice={notice ? t(notice) : ''} deletionNotice={DELETION_NOTICE[deletionStatus] ? t(DELETION_NOTICE[deletionStatus]) : undefined} invited={inviteState.pending && inviteState.problem !== 'ended'} onInvited={invite.promise} />
      {toastNode}
    </RoomContext.Provider>
  );

  const ctx = {
    room, push, user, org, spaces, rooms, listState, roomsMore: roomsPage.partial ? { loading: roomsPage.loading, failed: roomsPage.failed, onMore: moreRooms } : null, turn, asks, alertThreads, alertTasks, tasksFail, alertAgents, askSeen: askRead.seen, seeAsk, counts, threadsFailed, loadThreads, conn: { ...conn, notice: connNote.shown }, toast,
    me: { id: user.id, name: user.name, moderationReports: user.moderationReports, features: user.features },
    go, back, showTab, newTask, taskAsk, openAt, openRoom, closeRoom, askContext: () => askViewedRoom(stackRef.current), refreshAll, pullAll, loadTurn, setUser,
    shared: shared.values, setShared: shared.set, replaySetup, groupSel, setGroupSel, recent, space, setSpace: (id) => { setSpace(id); setNav(dropRoomTabs); }, spaceNote, tab: nav.tab, reselect, openSide: () => setSide(true),
    ...(setupDue ? READING : null),
  };
  // 잠깐 끊겼다 붙는 것(앱 전환·짧은 네트워크 끊김)은 띠를 보이지 않습니다. 오래 붙지 못하면 차분한 띠, 더 길어지면 끊겼다고 알립니다.
  // 앱 맨 위 안내 띠 하나(@app/components/AppNotice.jsx, Mac 과 같음): 끊김(잠깐은 차분하게, 오래면 까닭 한 줄, 단추 없음)과 화면 전체에 걸린 실패(글자 단추 [다시 시도]).
  // 읽기 실패는 그 자리의 LoadFail·FailRow 가 알려요. [다시 시도] = 띠에 오른 실패 다시 읽기 + 지금 보이는 칸 새로 읽기.
  const appNotice = noticeOf({ conn: connNote.shown ? (connStuck ? 'long' : 'soft') : '', note: connText(conn), fail: refreshFail });
  const noticeRefresh = () => {
    const jobs = refreshVisibleJobs({ reveal: true });
    if (!jobs.length) jobs.push(pullAll());
    jobs.push(retryFails());
    return Promise.allSettled(jobs);
  };
  const tabbed = TABBED.has(stack.at(-1)?.kind);
  // 회사 기본 워크스페이스(OrgHome.jsx): 대표 회사 관리자가 아직 정하지 않았으면 꼭 정하게 해요(닫는 길 없음). 처음 설정 중에는 끝난 뒤에 떠요.
  const needHome = !setupDue && !setupOpen && org?.me?.orgRole === 'main' && org.isPublic !== true && 'homeSpace' in org && !org.homeSpace;
  return (
    <RoomContext.Provider value={room}>
      <ApprovalContext.Provider value={approvals}>
        <ImageOpener.Provider value={openImage}>
        <div className="app">
          <AppNotice notice={appNotice} onRefresh={noticeRefresh} />
          <SideShell c={ctx} open={side && stack.length === 1} setOpen={setSide} root={stack.length === 1} covered={!!setupOpen || needHome}>
            <Nav stack={stack} parked={parkedLayers} onBack={back} covered={!!setupOpen || needHome} render={(e, active) => ROUTES[e.kind]({ ...e.params, active }, ctx)} />
            {/* 다른 작업의 승인·답은 여기 숫자로 알려요(2026-12-30 확정: 대화 위 띠 대신) */}
            {svcOn(room) ? <BotWaits room={room} asks={approvals.list} onCount={setBotWaits} onRunning={setBotRunning} /> : null}
            <TabBar tab={shownTab(nav, isDm)} counts={counts} svc={svcOn(room)} hidden={!tabbed || !!setupOpen || needHome} onTab={onTab} />
          </SideShell>
          {/* 뒤에 남은 수: 승인 요청 화면과 같은 묶음(서비스 봇 요청도 함께)에서 세요. */}
          <AiConsentPrompt room={room} userId={user.id} rooms={rooms} spaces={spaces} toast={toast} />
          <PlacePrompt room={room} />
          <RepeatsPrompt room={room} />
          <UsePrompt room={room} />
          <ApprovalSheet a={approvals.current} rooms={rooms} list={approvals.list} onOpen={approvals.open} onClose={approvals.close} onRespond={approvals.respond} onRefine={approvals.refine} />
          <NewDeviceSheet room={room} toast={toast} onHeld={deviceLine} />
          <TrustSheet key={user.id} room={room} hold={!!setupOpen || setupDue} />
          <InviteSheet
            user={user} invite={{ ...inviteState, pending: inviteState.pending && !approvals.current }} onClose={invite.dismiss} onSwitch={(options) => invite.switchAccount(user.id, options)}
            onAccept={() => invite.accept(user.id, inviteJoined)}
          />
          {needHome ? <OrgHomeGate room={room} org={org} toast={toast} onDone={() => refreshAll()} /> : null}
          {setupOpen ? <Setup key={`${user.id}-${setupOpen.flow}-${setupOpen.replay}`} room={room} rooms={rooms} spaces={spaces} spaceId={space?.id} listError={listState.problem} reloadList={loadList} push={push} user={user} shared={shared.values} setShared={shared.set} flow={setupOpen.flow} step={setupOpen.step} onUser={setUser} onProgress={(p) => setupProgress({ ...p, info: p.info })} onFinish={setupFinish} toast={toast} /> : null}
          {toastNode}
          {mdImage ? <BigImage {...mdImage} box={document.body} onClose={closeImage} /> : null}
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

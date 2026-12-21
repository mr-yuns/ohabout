import { ConsentRooms, useBotConsent } from './components/BotConsent.jsx';
import { BRAND_NAME } from '../core/brand.mjs';
import { isChatPlatform } from '../electron/agentPlatforms.mjs';
import { HELD_DRAFTS, applyDraftMoves, heldBy, popoutDraftMoves, roomDraftKey, sessionKeys } from './lib/draftKey.js';
import { roomScope, bannerKey } from './lib/banners.js';
import { defaultAiTries, saveMine, shouldApplyDefaultAi } from './lib/roomAi.js';
import { aiNeedBlock, createAiGate } from './lib/aiFirst.js';
import { sentenceLines } from './lib/lines.js';
import { applyPresence, createPresenceQueue } from './lib/presenceQueue.js';
import { botSwitchBlockOf } from './lib/format.js';
import BookmarksDialog from './dialogs/BookmarksDialog.jsx';
import ThreadsDialog from './dialogs/ThreadsDialog.jsx';
import { ErrorBoundary } from './ErrorBoundary.jsx';
import React, { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { clearProfiles, rememberProfiles } from './lib/profiles.js';
import { BootScreen } from './components/BootScreen.jsx';
import { lazyScreen } from './lib/lazyScreen.jsx';
// 처음 화면에 필요 없는 큰 화면은 따로 받아요(lib/lazyScreen.jsx: 첫 그리기 뒤 한가할 때 미리 받고, 실패하면 다시 시도 안내).
// 로그인·연결 화면은 받는 동안 같은 바탕의 시작 화면(BootScreen)을 그대로 보여 줘요.
const Auth = lazyScreen(() => import('./components/Auth.jsx'), { where: 'auth', fallback: <BootScreen />, crash: 'app', first: true });
const ConnectScreen = lazyScreen(() => import('./components/Auth.jsx'), { pick: (m) => m.ConnectScreen, where: 'connect', fallback: <BootScreen />, crash: 'app', first: true });
const AccountsScreen = lazyScreen(() => import('./components/Auth.jsx'), { pick: (m) => m.AccountsScreen, where: 'accounts' });
import SidebarView from './components/Sidebar.jsx';
import RailView from './components/Rail.jsx';
import TopBarView from './components/TopBar.jsx';
import { memoHandlers } from './lib/memoHandlers.js';
import { keepShape } from './lib/sameProps.js';
// 왼쪽 막대·목록·위 막대는 App 이 다시 그려도 보이는 값이 같으면 다시 그리지 않아요(lib/memoHandlers.js: on* 처리 함수는 늘 같은 대리 함수로 넘김).
const Sidebar = memoHandlers(SidebarView);
const Rail = memoHandlers(RailView);
const TopBar = memoHandlers(TopBarView);
import ChatGroupDialog from './dialogs/ChatGroupDialog.jsx';
import { ALL_GROUP, addGroup, newGroupId, pruneGroups, removeGroup, renameGroup, setGroupRooms, validSelection } from './lib/chatGroups.js';
import { toggleFavorite } from './lib/people.js';
import { SETTING_KEYS } from '../core/settings.mjs';
import { applyAccent, applyTint } from '../core/accent.mjs';
import { backTo, infoTitle, josa, roomPlace, roomWord, thisRoom } from '../core/roomTerms.mjs';
import { svcNameField, withJosa } from '../core/botName.mjs';
import { acceptChange, planSync, sameSetting } from '../core/settingsSync.mjs';
import { MAC_FLOWS, accountAfter, accountChanged, decideSetup, resumeProgress } from '../core/onboarding.mjs';
// 따로 받는 화면의 CSS 는 처음 CSS 의 원래 자리에 그대로 둬요(CSS 순서가 같아야 모양이 같음). 아래 두 곳(설정·서비스 봇)도 같아요.
import './components/WorkspaceConsent.css';
import { ResumeCard, StartList } from './components/OnboardingCards.jsx';
const Onboarding = lazyScreen(() => import('./components/Onboarding.jsx'), { where: 'onboarding' });
import { createKeyedWriter } from '../core/settingsWriter.mjs';
import { hideBlockedAuthor, hideDeletedAuthor } from '../core/content.mjs';
import { openProfile } from './lib/profileCard.js';
import { defaultSideTab, enterPanes, panesFor, parseRoomPanes, previewPanes, roomPanesKey, setPanes, sideOpen } from './lib/roomPanes.js';
import TerminalWorkspace, { useTerminalStatus } from './components/TerminalWorkspace.jsx';
import { waitingTerminals } from './lib/terminalStatus.js';
import { sessionKey } from './lib/sessionKeys.js';
import { deskAccountPrefix, deskStorageKey } from './lib/sessionDeskStorage.js';
import { useSessionDesk } from './lib/useSessionDesk.js';
import ChatDesk, { focusChatInput } from './components/ChatDesk.jsx';
import { useChatDesk } from './lib/useChatDesk.js';
import { chatDeskStorageKey } from './lib/chatDeskStorage.js';
import { guideSettingsTab } from '../core/appGuide.mjs';
import { hasOrg } from './lib/org.js';
import { applyCard, askContextOf, screenTarget, undoCard } from './lib/askCards.js';
import { useWorkspace } from './lib/useWorkspace.js';
import { workspaceStorageKey } from './lib/workspaceStorage.js';
import { canPair, coversDesks, deskForList, desksCovered, DESK_MIN_H, focusKind, pairMins, pairNeed, hiddenDesk, paneSideRule, panesForClosing, paneWidthFresh, sidePeekKept, stripPlace, viewedRoom, workRatio, workView } from './lib/workspace.js';
import WorkDivider from './components/WorkDivider.jsx';
import WorkDrop from './components/WorkDrop.jsx';
import { chatActiveRoom, chatGeometry, chatLeaves, chatRooms, chatTabCount } from './lib/chatDesk.js';
import { closeKeyAction } from './lib/closeKey.js';
import { readAllNote } from './lib/roomSort.js';
import { adjacentPane, deskCompact } from './lib/sessionGeometry.js';
import Room, { RoomSkeleton } from './components/Room.jsx';
import AppNotice from './components/AppNotice.jsx';
import { composerMemo } from './components/Composer.jsx';
import { clearThumbs } from './lib/fileSource.js';
import { forgetAllPromptDrafts, forgetPromptDraft } from './lib/promptDraft.js';
import { WINDOW, setRoomClockSkew, applyRoomEvent, applyThreadEvent, createRoomCache, freezeOrder, freshQuery, mergeFresh, reopenMarker } from './lib/roomCache.js';
import { perfFresh, perfStart } from './lib/roomPerf.js';
import { clearPlanDrafts } from './lib/flowDrafts.js';
import AiPanel, { clearAiDrafts, useAiLog } from './components/WorkspacePanel.jsx';
import { setTaskDrafts } from './lib/aiTask.js';
import PreviewAiPanel from './components/PreviewAiPanel.jsx';
import BotChip from './components/BotChip.jsx';
import { refreshVisible, refreshVisibleJobs } from './lib/usePullRefresh.js';
import { connText, noticeOf, retryFails, useFailNotice, useScreenFail } from './lib/appNotice.js';
import { emptyPane } from './lib/emptyPane.js';
import { startAchieved, startListPatch, START_COUNT } from './lib/startList.js';
import { approvalBannerText, approvalsHere, approvalPlacement, approvalRoomName, approvalsAfter } from './lib/aiParts.js';
import { waitCounts } from './lib/waitCounts.js';
import { PlanDialog } from './components/AiParts.jsx';
import { RoomHistory, roomKey, sidebarOrder, stepRoom } from './lib/roomNav.js';
import { reloadAgentUnread, useAgentUnread, useThreads } from './lib/useAlertSources.js';
import { readAllAlerts, readAllNotice } from './lib/readAlerts.js';
import { alertsCount, kindIndex, mergeGroupRooms, pushRecent, railCounts, readRecent, recentStorageKey, roomKind, writeRecent } from './lib/navLists.js';
import { waitTip } from './lib/soloList.js';
import { useT } from './lib/i18n.jsx';
import { onLocaleLoadError, t as tNow } from '../core/i18n/index.mjs';
import { shownRooms } from '../core/displayNames.mjs';
import InfoPanel from './components/InfoPanel.jsx';
import { dmShown, withShownDms, leaveDmAsk, roomDraftKeys } from './lib/dmList.js';
import { leaveRoomAsk } from './lib/historyText.js';
import { deleteHasMembers, deleteRoomAsk, memberCountAfter } from './lib/roomExit.js';
import ThreadPanel from './components/ThreadPanel.jsx';
import { receivedThreadPage, sameThreadView, threadPagePath } from './lib/threadWindow.js';
import ManageStrip from './components/ManageStrip.jsx';
import { QuitWaitStrip, UpdateStrip } from './components/AppStrips.jsx';
import { updateLine } from './lib/updateProgress.js';
import { editedDialogs, leftoverKey, leftoverSummary, watchDialogEdits } from './lib/leftovers.js';
import { mergeManage } from './lib/manageJob.js';
import { NewRoomDialog, InviteDialog, ArtifactDialog, RedraftDialog, HelpDialog, DmDialog, BrowseChannelsDialog } from './dialogs/RoomDialogs.jsx';
import ApprovalDialog from './dialogs/ApprovalDialog.jsx';
import ChoiceDialog from './dialogs/ChoiceDialog.jsx';
import FormDialog from './dialogs/FormDialog.jsx';
import WhatsNewDialog from './dialogs/WhatsNewDialog.jsx';
const OrgHomeDialog = lazyScreen(() => import('./dialogs/OrgHomeDialog.jsx'), { where: 'orgHome' });
const FlowStartDialog = lazyScreen(() => import('./dialogs/FlowStartDialog.jsx'), { where: 'flowStart' });
import { releaseHistory, notesUnseen, NO_NOTES } from './lib/whatsNew.js';
import whatsNewText from './whats-new.md?raw';
const SearchPalette = lazyScreen(() => import('./dialogs/SearchPalette.jsx'), { where: 'search' });
const AskPanel = lazyScreen(() => import('./dialogs/AskPanel.jsx'), { where: 'ask' });
import { holdAskHandoff, takeAskHandoff } from './lib/askHandoff.js';
const Settings = lazyScreen(() => import('./dialogs/Settings.jsx'), { where: 'settings' });
import './components/serviceLinks.css';
const FeedbackDialog = lazyScreen(() => import('./dialogs/FeedbackDialog.jsx'), { where: 'feedback' });
const NewSpaceDialog = lazyScreen(() => import('./dialogs/SpaceDialogs.jsx'), { pick: (m) => m.NewSpaceDialog, where: 'newSpace' });
const SpaceSettingsDialog = lazyScreen(() => import('./dialogs/SpaceDialogs.jsx'), { pick: (m) => m.SpaceSettingsDialog, where: 'spaceSettings' });
import { elsewhereBadge, elsewhereFromCounts, spaceBadges } from './lib/spaces.js';
import { dmSpaceOf, foldKey, roomSpaceToShow, spaceTag, visibleInSpace } from './lib/spaceGroups.js';
import { BusyButton, Confirm, Empty, Icon, IconButton, Leave, LoadingText, Modal, SplitHandle, escTaken, usePaneClose } from './ui.jsx';
import { SIDEBAR_SHORTCUT, readSidebarHidden, sidebarAttention, writeSidebarHidden } from './lib/sidebarPref.js';
import { toggleInfoPane } from './components/SessionInfo.jsx';
import { chatPaneMin, computeLayout, listFoldNeeded, AGENT_NARROW, PANE_GAPS, POPOUT_GAPS, panesToClose, clampAiWidth, paneArea, readAiWidth, readOpen, sideBySide, clampSideWidth, readSideWidth, SIDEBAR_W, SIDE_MIN, SIDE_MAX, SIDE_W_KEY, RAIL_W, TOP_H, AI_DEFAULT } from './lib/layout.js';

import MyTurnDialog from './dialogs/MyTurnDialog.jsx';
import RemindDialog from './dialogs/RemindDialog.jsx';
import { agentAnsweredText, agentSubject, forgetFailed, nextUnreadReply, waitingSessions } from './lib/soloList.js';
import { parseSolo } from '../electron/soloScope.mjs';
import { PersonalReplyShare } from './components/AiChat.jsx';
import Home, { clearHomeMemo, soloDraftKey } from './components/Home.jsx';
import { turnLists } from './lib/myTurn.js';
import { applyGameEvent, isMyGameTurn, peekGame, resetGames } from './lib/games.js';
import { remindChoices, remindWhen } from './lib/reminders.js';
import { lateLine } from './lib/scheduled.js';
import { advanceFailure, advanceInfo, arrivalText, hasFlow, newArrivals, pendingIds, progressLine, turnEvent, turnNotifyText, assignNotifyText, returnedNotifyText, stageNominatedNotifyText } from './lib/flow.js';
import { isGone } from './lib/locked.js';
import { mentionsMe } from './lib/mentions.js';
import { editRequest } from './lib/mentionPick.js';
import { newMessageToast, shouldTellMain } from './lib/newMessage.js';
import { readTarget } from './lib/roomItems.js';
import { applyMessageCreated, threadCounts, updateNeedsList } from './lib/roomListEvents.js';
import { rollbackSent } from './lib/readSent.js';
import { applyThreadPost, appendPosted, postOutcome, postQuestion } from './lib/postSent.js';
import { knowsMember, membersTouchMe, roomsAfterMembers, spacesAfterMembers } from './lib/spaces.js';
import { useSpaceOnline } from './lib/onlineCount.js';
import { toastMs, toastTone } from './lib/toast.js';
import { badgeAllowed, badgeCount } from '../electron/notifyRules.mjs';
import { createRoomFeed } from './lib/roomFeed.js';
import { resetRoster, roomAccessLost, roomMemberEvent, rosterReconnected } from './lib/useRoomMembers.js';
import { expiredNotice } from './lib/notices.js';
import { updateAskText } from './lib/confirmText.js';
import { latestGate, latestListRead } from './lib/latest.js';
import { pageGate } from './lib/paging.js';
import { ProfileHost } from './dialogs/ProfileDialog.jsx';
import { cancelAuthorClicks } from './components/Message.jsx';
import { decisionsMarkdown, exportFileName, readDecisionBases } from './lib/exportDecisions.js';
import { ticketDraft, ticketFacts, ticketPrompt } from './lib/ticket.js';
import { agentAiOf } from './lib/agentSettings.js';
import { reflectLinks, reflectPrompt } from './lib/reflectCheck.js';
import { createRoomTyping } from './lib/roomTyping.js';
import { aiDoneText, aiDoneToast, aiRoomStates, draftRooms } from './lib/aiRooms.js';
import { applyFail, dropRoom, markSent, maybeSentKey, newCid, outItem, pendingFor, queuedInOrder, recoveredQueueKey, replyDraftKey, restoreUnsentDrafts, retryDelay, matchPending, tagCid, unsentKey, unsentRecords } from './lib/outbox.js';
import { useListMotion } from './lib/listMotion.js';
import { useSlideThumb } from './lib/slideThumb.js';
import { useConnNotice } from './lib/connNotice.js';
import { openFlowResult } from './components/FlowStartRow.jsx'; // 진행 줄 [확인하기]: 확인할 것의 카드로
import AdvanceConfirm from './components/AdvanceConfirm.jsx'; // 진행 줄 [넘기기]의 확인 창(다음 단계 담당자 같이 지목)
import { flowStartText } from '../core/flowStart.mjs';
import useServiceBots from './lib/useServiceBots.js';
import { jumpBox, openAgentTask } from './lib/agentJump.js';
import { svcNoticeToast } from './lib/svcNotice.js';
const ServiceBots = lazyScreen(() => import('./components/ServiceBots.jsx'), { where: 'svcbots' });
import './components/serviceBots.css';
import HomeBoard from './components/HomeBoard.jsx';
import HomeMemo from './components/HomeMemo.jsx';
const ServiceBotsRoom = lazyScreen(() => import('./components/ServiceBotDialogs.jsx'), { pick: (m) => m.ServiceBotsRoom, where: 'svcbotRoom' }); // 대화 목록 마지막 글: 투표·사다리 블록은 "[투표 제안]"으로(줄을 합치기 전에 바꿈)

const MISSED_MIN = 10; // 안 읽은 글이 이만큼 넘으면 "놓친 내용 요약"을 권합니다.
const api = (...args) => window.room.api(...args);
const remember = (key, value) => { try { localStorage.setItem(key, value ?? ''); } catch {} };
const recall = (key) => { try { return localStorage.getItem(key) || ''; } catch { return ''; } };
const NOOP_ASYNC = async () => {}; // 누를 수 없는 미리보기 칩(previewChat)의 자리 채움
// 이 방에서 다시 올릴 AI 지침: 방금 실패한 것이거나, 앱을 다시 켜기 전에 적어 둔 것. 지침이 이미 올라갔으면 없음.
const guideRetryFor = (cur, snap, read) => {
  if (!snap) return null;
  const room = snap.room;
  const draft = cur?.roomId === room.id ? cur : null;
  const text = !room.aiGuide && (draft?.text || read(`draft:guide:${room.id}`));
  const link = !room.link && (draft?.link || read(`draft:link:${room.id}`));
  return text || link ? { roomId: room.id, text: text || undefined, link: link || undefined } : null;
};
const RELEASES = releaseHistory(whatsNewText);
const NOTES = RELEASES[0];
// 입력칸에 쓰던 글(Composer 가 방·스레드마다 localStorage 의 draft:… 에 둠)과 이전 사용자의 마지막 방·공간 같은 사용자별 키를 지웁니다.
// 로그인이 끝나면 이 Mac 에 남기지 않습니다(남는 것은 패널 너비·열림 같은 이 Mac 의 화면 설정. lib/draftKey.js sessionKeys).
// owner: 로그인 만료(직접 로그아웃·서버 바꾸기가 아님)면 { serverUrl, userId }. 쓰던 글(draft:…, 보내지 못한 글 사본 :unsent 포함)은 남기고 주인을 적어 둡니다.
const clearSessionKeys = (owner = null) => {
  try {
    for (const k of sessionKeys(Object.keys(localStorage), { holdDrafts: !!owner })) localStorage.removeItem(k);
    if (owner) localStorage.setItem(HELD_DRAFTS, JSON.stringify(owner)); else localStorage.removeItem(HELD_DRAFTS);
  } catch {}
};
const readHeld = () => { try { return JSON.parse(localStorage.getItem(HELD_DRAFTS) || 'null'); } catch { return null; } };
// 로그인한 계정이 남겨 둔 글의 주인이 아니면(다른 서버·다른 사용자) 그 글을 모두 지웁니다(다른 사람이 보지 않게). 주인이면 그대로 두어 입력칸에 되살아납니다.
const settleHeldDrafts = (serverUrl, userId) => {
  const held = readHeld();
  if (held && !heldBy(held, serverUrl, userId)) clearSessionKeys();
  else try { localStorage.removeItem(HELD_DRAFTS); } catch {}
};
const heldNote = () => tNow('nav.app.heldNote');
const hasHeldDrafts = () => { try { return !!readHeld() && Object.keys(localStorage).some((k) => k.startsWith('draft:')); } catch { return false; } };
// 로그인이 끝난 안내에, 남겨 둔 쓰던 글이 있으면 되살린다는 말을 붙입니다(계정 사용 중지는 다시 로그인할 수 없어 붙이지 않음).
// 계정이 삭제돼 로그인이 끝난 까닭(서버가 지웠거나 처리 중, 다른 기기에서 삭제)
const DELETED_REASONS = ['deletion_removed', 'deletion_processing', 'account_deleted'];
const DELETION_RESULT_NOTICE = { server_removed: 'deletion_removed', processing: 'deletion_processing' };
const withHeldNote = (text, reason) => (text && reason !== 'disabled' && hasHeldDrafts() ? `${text} ${heldNote()}` : text);
// 화면에 올려 두는 메시지 수의 상한(WINDOW, lib/roomCache.js). 넘으면 보고 있는 쪽의 반대편을 덜어 내고, 필요할 때 다시 불러옵니다(긴 방에서도 느려지지 않게).


const SoloShareDialog = lazy(() => import('./dialogs/SoloShareDialog.jsx'));
// 옛 "작업 맡기기"(AiTaskDialog)는 3b단계에 없앴어요. 업무는 @봇 호출 → 넘기기 카드로 작업 공간에 가요(docs/ACP.md "봇 → 작업 공간 넘기기").

// 쓰던 내용이 있을 수 있는 창(알림을 눌러도 바로 닫지 않음): 설정·새 채널·채널 설정·개선 요청·다시 쓰기·공유·초대 등
const HOLDS_INPUT = new Set(['artifact', 'feedback', 'invite', 'new', 'newSpace', 'redraft', 'settings', 'soloShare', 'spaceSettings']);
// 채널을 열지 못한 까닭: 정말 열 수 없음(없어진 채널·비공개·권한 없음·구성원 아님)이면 기억해 둔 모습을 버리고 닫습니다.
// 연결이 끊김·서버가 잠시 답하지 않음·시간 초과면 기억해 둔 화면을 그대로 두고, 다시 연결되면 onConnStatus 의 loadRoom 이 맞춥니다.
const ROOM_GONE = new Set(['no_room', 'private_room', 'forbidden', 'not_member']);
const ROOM_WAIT = new Set(['offline', 'server_busy', 'timeout']);
const PREVIEW_RETRY = [2000, 5000, 15000]; // 분할한 대화 화면의 미리보기를 받지 못했을 때 다시 받는 간격

// 보조 패널 맨 위의 [내 AI | 대화 정보] 탭(포커스 칸과 미리보기 칸이 같이 씀). 한쪽만 쓸 수 있는 대화도 늘 같은 모양이에요.
// 예전 머리 줄 [🔒 내 AI] 단추의 잠금 아이콘(나에게만 보임)과 답 알림 점은 내 AI 탭으로 옮겼어요.
// 내 AI 를 쓸 수 없는 대화(구성원이 아님)는 내 AI 탭을 누를 수 없게 두고 까닭을 말풍선으로 알려요.
// onClose: 칸 닫기 단추를 탭 묶음 줄 오른쪽 끝(스레드 칸 닫기와 같은 첫 줄)에 둬요.
// room: 이 칸의 방(탭 이름·까닭의 "채널"/"다이렉트 메시지", core/roomTerms.mjs)
function SideTabs({ tab, aiOk, aiDot = false, onPick, onClose = null, room = null }) {
  useT();
  const why = aiOk ? undefined : tNow('nav.app.membersOnlyWs', {
    where: thisRoom(room, '의', tNow), // hangul-ok: phase 4.4 (josa arg of the core helper)
  });
  const bar = useRef(null);
  useSlideThumb(bar, { item: '[role="tab"][aria-selected="true"]', variant: 'chip' }); // 고른 탭 바탕이 미끄러져 옮겨 감(lib/slideThumb.js)
  return (
    <>
    <div ref={bar} className="compact-pane-switch" role="tablist" aria-label={tNow('nav.app.wsTabs', { title: infoTitle(room, tNow) })}>
      <button type="button" role="tab" aria-selected={tab === 'ai'} aria-disabled={!aiOk || undefined} title={why} onClick={() => { if (aiOk) onPick('ai'); }}>
        <Icon.Lock size={12} />{tNow('workspace.name')}{aiDot && tab !== 'ai' && <i className="head-dot" aria-label={tNow('nav.app.hasAnswer')} />}
      </button>
      <button type="button" role="tab" aria-selected={tab === 'info'} onClick={() => onPick('info')}>{infoTitle(room, tNow)}</button>
    </div>
    {onClose && <IconButton className="side-tabs-close" label={tNow('room.info.closeSide')} shortcut="⌘J" onClick={onClose}><Icon.Close size={16} /></IconButton>}
    </>
  );
}

export default function App() {
  useT();
  const [boot, setBoot] = useState('loading'); // loading | offline(서버에 닿지 못함) | ready
  const [connectTries, setConnectTries] = useState(1); // 서버에 닿지 못해 연결 화면에서 다시 시도한 횟수
  const [config, setConfig] = useState({ serverUrl: '', lastEmail: '' });
  const [user, setUser] = useState(null);
  const [switchingAccount, setSwitchingAccount] = useState(false);
  const [authNotice, setAuthNotice] = useState('');
  const [deletionUnconfirmed, setDeletionUnconfirmed] = useState(false); // 앱을 켤 때 삭제 결과를 확인하지 못함: 로그인 화면에 [삭제 결과 확인]
  const [invitePending, setInvitePending] = useState(false);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteError, setInviteError] = useState('');
  const acceptingInvite = useRef(false);
  // 방 목록은 쪽으로 받아요(lib/roomFeed.js, 설계 H4c): rooms 는 받은 줄(+ ids= 로 받은 범위 밖 방)이고, 고침은 모두 setRooms(fn) → 목록 받기의 edit 로 가요.
  const [rooms, setRoomsState] = useState([]);
  const [roomsPage, setRoomsPage] = useState({ partial: false, loading: false, failed: false }); // 쪽 받기 상태(사이드바 끝의 받는 중, 실패는 안내 띠의 [다시 시도])
  const roomFeed = useRef(null);
  const [roomsLoad, setRoomsLoad] = useState('loading'); // 방 목록: loading(받는 중) · ready(받음) · failed(처음 받기에 실패: 앱 맨 위 안내 띠에 ↻)
  const [roomWait, setRoomWait] = useState(null); // 열지 못한 채널(기억해 둔 화면 없음): { roomId, waiting(연결을 기다림) }
  const roomsRef = useRef([]);
  roomsRef.current = rooms;
  const [pendingUsers, setPendingUsers] = useState(0);
  // 회사(조직): 방 서버의 GET /api/org(읽기 전 undefined, 회사 기능이 없는 옛 서버면 null)와 회사 관리자에게 온 가입 승인 대기 수
  const [org, setOrg] = useState(undefined);
  const [orgPending, setOrgPending] = useState(0);
  const orgPendingRef = useRef(0);
  orgPendingRef.current = orgPending;
  const [keyAsks, setKeyAsks] = useState(0); // 내 확인을 기다리는 열쇠 요청 수(사이드바 배지)
  const [keysHeld, setKeysHeld] = useState(false); // 서버 답을 믿을 수 없어 열쇠 맞추기를 멈춘 중(맨 위 띠, keys.mjs 'held')
  const [spaces, setSpaces] = useState([]); // 내가 속한 공간들(전체 공간이 맨 앞)
  const [spaceId, setSpaceId] = useState(null); // 지금 보고 있는 공간
  const [archived, setArchived] = useState(null);
  // 주 창이 무엇을 보여 주는지: 'work' 작업(홈) · 'chat' 대화(왼쪽 대화 목록 + 오른쪽 대화, 열린 대화가 없으면 안내). 로그인하면 대화부터 엽니다.
  const [mainView, setMainView] = useState('chat');
  // 지금 대화. 별도 창은 자기 방 하나(popoutRoom)이고, 주 창은 대화 화면의 탭·분할에서 포커스 칸에 보이는 대화입니다(lib/chatDesk.js).
  // 주 창에서 대화를 열면(setCurrentId) 포커스 칸의 탭으로 열고, 이미 열린 대화면 그 칸·탭으로 옮겨 갑니다. 배치는 이 Mac 의 계정마다 저장합니다.
  const [popoutRoom, setPopoutRoom] = useState(null);
  const [chatDesk, dispatchChat, chatCanReopen] = useChatDesk(config.windowRoomId ? '' : chatDeskStorageKey(config.serverUrl, user?.id));
  const chatRoom = chatActiveRoom(chatDesk);
  // 한 작업 공간(lib/workspace.js): 둘째 칸에 보이는 목록(list, 막대로만 바뀜)과 오른쪽 작업 공간에 보이는 책상. mainView 는 포커스 축이에요.
  const [work, actWork] = useWorkspace(config.windowRoomId ? '' : workspaceStorageKey(config.serverUrl, user?.id));
  // 서비스 봇(서비스 봇 설계안 7절): 서버가 서비스 봇을 켠 계정만 막대 단추·화면이 있어요. 끈 계정에 저장돼 있던 목록이면 홈으로 봐요.
  const sessionGen = useRef(0); // 로그아웃·계정 바꿈마다 올림: 옛 계정으로 보낸 요청의 응답이 지금 상태를 바꾸지 않게 합니다.
  // 지금 계정의 방 목록 받기(lib/roomFeed.js). 계정이 바뀌면 새로 만들고 지난 것은 닫아요(늦게 온 답이 새 계정의 목록을 바꾸지 않게).
  const feedOf = useCallback(() => {
    const cur = roomFeed.current;
    if (cur && cur.gen === sessionGen.current) return cur;
    cur?.close();
    const feed = createRoomFeed({
      request: (path) => api('GET', path),
      shape: (rows) => shownRooms(rows, tNow),
      onChange: (f) => {
        if (roomFeed.current !== f) return;
        roomsRef.current = f.rooms;
        setRoomsState(f.rooms);
        setRoomsPage((p) => (p.partial === f.partial && p.loading === f.loadingMore && p.failed === f.failed ? p : { partial: f.partial, loading: f.loadingMore, failed: f.failed }));
      },
    });
    feed.gen = sessionGen.current;
    roomFeed.current = feed;
    return feed;
  }, []);
  // 방 목록 고치기: 예전 setState 와 같은 모양(fn(목록) → 새 목록)이고, 받은 결과에 바뀐 줄만 얹어요(받는 중이면 받은 결과 위에 다시 얹음).
  const setRooms = useCallback((fn) => feedOf().edit(typeof fn === 'function' ? fn : () => fn), [feedOf]);
  // want: 목록 칸이 주는 '보일 줄' 거르개(채널만·DM만). 주면 보일 줄이 늘 때까지 최대 5쪽을 차례로 이어 받아요(한 몸짓, lib/roomFeed.js more).
  const moreRooms = useCallback((want) => { roomFeed.current?.more(typeof want === 'function' ? { want, max: 5 } : undefined); }, []);
  // ⌘K 방 찾기(설계 H4c): 아직 받지 않은 방도 이름으로 찾아요. 이 Mac 의 검색 색인이 아는 방 번호를 받아 ids= 로 그 줄을 받아요(목록에는 끼우지 않음).
  const findFarRooms = useCallback(async (query) => {
    const found = await Promise.resolve(window.room.searchRooms?.(query)).catch(() => []);
    const ids = (Array.isArray(found) ? found : []).filter((id) => !roomsRef.current.some((r) => r.id === id)).slice(0, 100);
    if (!ids.length) return [];
    const r = await api('GET', `/api/rooms?ids=${ids.join(',')}`);
    const sp = spacesRef.current;
    const here = sp.find((x) => x.id === spaceIdRef.current) || sp.find((x) => x.isDefault) || null;
    return shownRooms(r?.rooms || [], tNow).filter((x) => x.joined && !x.archived && visibleInSpace(x, here));
  }, []);
  const botConsent = useBotConsent(JSON.stringify([config.serverUrl, user?.id, sessionGen.current, switchingAccount]), rooms, user?.id);
  const svc = { ...useServiceBots(config.windowRoomId || switchingAccount ? null : user, config.serverUrl, sessionGen, (n) => { const t = svcNoticeToast(n); if (t) notify(t.text, null, t.tone, t.action); }), approveService: botConsent.service };
  const [svcView, setSvcView] = useState({ botId: null, tab: 'home' });
  const list = config.windowRoomId ? 'home' : work.list === 'svcbot' && !svc.enabled ? 'home' : work.list;
  const listRef = useRef(list); // 메뉴 명령(⌘I)이 지금 구역을 읽을 때
  listRef.current = list;
  // 홈 대시보드(components/HomeBoard.jsx): 막대의 홈을 고르면 둘째 칸 목록 없이 오른쪽 화면 전체에 섹션으로 보여요(별도 창은 쓰지 않음).
  const boardOn = list === 'home' && !config.windowRoomId;
  // 홈·서비스 봇을 보는 중에 방이나 작업이 열리면(검색·알림·단축키 등) 그 종류의 목록으로 옮겨 책상을 다시 보여요.
  const boardLeave = useRef(null);
  // 홈에서 목록 펼치기(접기 단추·⌘\): 홈에는 둘째 칸이 없어 마지막으로 본 목록을 펼쳐요.
  const lastListRef = useRef('channel');
  if (list !== 'home') lastListRef.current = list;
  const [listSlot, setListSlot] = useState(null); // 에이전트 목록을 그릴 둘째 칸 자리(Home 이 portal 로 그림)
  // 홈의 '최근에 본 것': 이 Mac 에서 연 채널·다이렉트 메시지(최근 순, 계정마다 이 Mac 에 기억, lib/navLists.js)
  const recentKey = config.windowRoomId ? '' : recentStorageKey(config.serverUrl, user?.id);
  const [recentRooms, setRecentRooms] = useState(() => readRecent(recentKey));
  const recentKeyNow = useRef(recentKey);
  // 계정·서버가 바뀌면 그 계정의 최근에 본 것을 읽고 최근 알림을 비워요.
  if (recentKeyNow.current !== recentKey) { recentKeyNow.current = recentKey; setRecentRooms(readRecent(recentKey)); }
  const showAgentListRef = useRef(null);
  const showSvcListRef = useRef(null);
  const newTaskRef = useRef(null);
  const runMenuRef = useRef(null);
  const toggleLookRef = useRef(null);
  const turnsKeep = useRef(undefined); // 내 차례 묶음: 내용이 같으면 지난 객체(아래 keepShape, 위 막대 memo)
  const svcRoomFns = useRef({ rooms: null, archived: null, title: null }); // 서비스 봇 화면에 넘길 roomTitle(내용이 바뀔 때만 새 함수, 아래)
  const openSvcRunRef = useRef(null); // "ohabout에서 열기" 링크로 그 실행 열기(아래 openSvcRun)
  const homeOpenRef = useRef(null); // 에이전트 목록 줄 열기(Home 이 채움, 작업 공간에 끌어 놓을 때)
  const homeNewRef = useRef(null); // 새 작업 시작(Home 이 채움, 홈 대시보드 에이전트 카드의 [새 작업])
  const homeJumps = useMemo(() => jumpBox(), []); // 작업 기록으로 찾은 작업을 열 때 옮겨 갈 자리(⌘K '에이전트 작업' 줄 → Home, 아직 없으면 맡겨 둠)
  const workBothRef = useRef(false); // 두 책상이 나란히 보이는 중(goHome 이 채팅 스레드를 닫지 않게)
  const paneRuleRef = useRef(false); // 옆 칸을 칸 기준으로 놓는 중(아래 paneRule)
  // 보고 있는 방: 홈·서비스 봇 화면이 책상을 가린 동안은 없음(읽음 표시 안 함, 그 방의 알림도 뜸). 돌아오면 마지막 채팅 탭으로 되돌아와요(lib/workspace.js viewedRoom).
  const currentId = viewedRoom({ popout: !!config.windowRoomId, popoutRoom, list, mainView, chatRoom });
  const chatAct = useRef(dispatchChat);
  chatAct.current = dispatchChat;
  const popoutRef = useRef('');
  popoutRef.current = config.windowRoomId;
  const mainViewRef = useRef(mainView);
  mainViewRef.current = mainView;
  // null: 대화 보기에서 포커스 칸의 대화를 비웁니다(탭은 그대로. 워크스페이스를 바꿔 그 대화가 목록에 없을 때 등).
  // 작업을 보는 중이면 지금 대화가 원래 없으므로 아무것도 하지 않습니다(대화로 돌아오면 마지막 대화가 그대로 보이게).
  // 볼 수 없게 된 대화는 closeRoomView 로 탭을 닫습니다.
  // tab: 'preview'(목록에서 그냥 누름 → 미리보기 탭) · 'pin'(⌘클릭·가운데 클릭 → 고정 탭) · 없음(다른 길: 지금처럼 고정 탭으로 열기), U-039
  const setCurrentId = useCallback((id, tab = null) => {
    if (popoutRef.current) { setPopoutRoom(id); return; }
    if (id == null) { if (mainViewRef.current === 'chat') chatAct.current({ type: 'deselect' }); return; }
    chatAct.current({ type: 'open', room: id, preview: tab === 'preview', pin: tab === 'pin' });
    setMainView('chat');
  }, []);
  // 탭·분할 화면을 보이는지(주 창의 대화 보기. 열린 대화가 없어도 그 빈 화면에 왼쪽 목록의 대화를 끌어다 놓을 수 있게 늘 그림)와, 포커스가 없는 칸에 미리 보이는 대화들.
  // 미리 보이는 대화의 캐시가 실시간 글로 바뀌면 previewTick 을 올려 다시 그립니다.
  const chatShown = !config.windowRoomId && mainView === 'chat' && !!user;
  const [previewTick, setPreviewTick] = useState(0);
  // 포커스 칸의 너비(ChatDesk 가 잼). 그 칸 안에 놓는 스레드·내 AI·대화 정보의 배치를 이 너비로 계산합니다(아래 sideW).
  const [deskPaneW, setDeskPaneW] = useState(0);
  const [chatDeskW, setChatDeskW] = useState(0); // 채팅 책상 전체 너비(나란히 놓였을 때 겹쳐 띄울 자리)
  const onDeskWidths = useCallback((paneW, deskW = 0) => { setDeskPaneW(paneW); setChatDeskW(deskW); }, []);
  // 두 책상이 알려 준 최소 너비({ full: 열어 둔 옆 칸까지, kept: 포커스 칸만 옆 칸까지, base: 본문만 }, ChatDesk·SessionDesk): 두 책상 사이 경계가 책상을 이보다 좁히지 않아요(lib/workspace.js pairMins).
  const [deskMins, setDeskMins] = useState({ chat: null, agent: null });
  const reportDeskMin = useCallback((kind, m) => setDeskMins((cur) => (cur[kind]?.full === m.full && cur[kind]?.kept === m.kept && cur[kind]?.base === m.base ? cur : { ...cur, [kind]: m })), []);
  // 미리 보이는 대화의 흐름 상태(대화 정보의 확인할 것·진행 단계, 내 AI 의 기준 문서). 포커스 칸의 대화는 flow 에 둡니다.
  const [previewFlows, setPreviewFlows] = useState({});
  // 칸 확대(⌘⇧Enter): 확대한 때의 배치와 같은 동안만 확대합니다(작업 화면과 같게, 배치가 바뀌면 끝남).
  const [chatZoom, setChatZoom] = useState(null);
  const chatZoomed = chatZoom !== null && chatZoom === chatDesk;
  const chatDeskRef = useRef(chatDesk);
  chatDeskRef.current = chatDesk;
  const zoomChat = useCallback((on) => setChatZoom(on ? chatDeskRef.current : null), []);
  const appRef = useRef(null);
  const [snap, setSnap] = useState(null);
  // 프로필(아바타 색·사진·상태 메시지)을 사용자 번호로 찾을 수 있게 기억해 둡니다: 나, 지금 방의 구성원, 1:1 상대.
  useEffect(() => { rememberProfiles([user, ...(snap?.members || []), ...rooms.map((r) => r.dm)]); }, [user, snap?.members, rooms]);
  const [local, setLocal] = useState(null);
  const [marker, setMarker] = useState(null);
  const [focus, setFocus] = useState(null);
  const focusRef = useRef(null);
  focusRef.current = focus;
  const [loadingOlder, setLoadingOlder] = useState(null); // 이전 글을 불러오는 중인 방 번호(방마다 따로: 옮긴 방의 불러오기를 막지 않게)
  const [progress, setProgress] = useState({});
  const [typingStore] = useState(createRoomTyping);
  useEffect(() => () => typingStore.clear(), [typingStore]);
  const [activity, setActivity] = useState({});
  // 실시간 연결의 상태. 메인 프로세스가 알려 주는 값 그대로입니다(붙는 중·연결됨·못 붙어 기다리는 중과 그 이유).
  // 앱을 켰을 때 처음부터 붙지 못한 경우에도 "연결 안 됨"이 보이게, 기본값은 "붙는 중"입니다.
  const [conn, setConn] = useState({ status: 'connecting', reason: '', retryAt: 0 });
  const connRevision = useRef(0);
  // 이 Mac 의 대화 보관소를 디스크에 쓰지 못하는 중(디스크 가득 등): 화면 위에 알림 줄을 둡니다(다시 쓰게 되면 사라짐).
  const [storeWarn, setStoreWarn] = useState(false);
  useEffect(() => {
    const take = (st) => setStoreWarn(st?.problem === 'write');
    window.room.storeState?.().then(take).catch(() => {});
    return window.room.onStoreState?.(take);
  }, []);
  // 예약 메시지를 정한 시각보다 늦게 보냈으면(앱이 닫혀 있었음·잠자기·끊김) 화면 위에 알림 줄을 둡니다. 닫기를 누를 때까지 보입니다(electron/scheduled.mjs).
  const [scheduledLate, setScheduledLate] = useState([]);
  useEffect(() => {
    if (!user?.id) return undefined;
    const take = (view) => setScheduledLate(Array.isArray(view?.late) ? view.late : []);
    window.room.scheduledList?.().then(take).catch(() => {});
    return window.room.onScheduled?.(take);
  }, [user?.id]);
  const [connSlow, setConnSlow] = useState(false); // 붙는 중이 몇 초를 넘김
  useEffect(() => {
    if (conn.status !== 'connecting') return void setConnSlow(false);
    const t = setTimeout(() => setConnSlow(true), 4000);
    return () => clearTimeout(t);
  }, [conn.status]);
  const connStatusRef = useRef('');
  connStatusRef.current = conn.status;
  const connected = conn.status === 'connected' || (conn.status === 'connecting' && conn.reason !== 'manual' && !connSlow);
  const connectedRef = useRef(connected);
  connectedRef.current = connected;
  // 보낼 줄(lib/outbox.js): 보내자마자 "보내는 중"으로 보이는 내 글. 메모리만(앱을 끄면 보내지 못한 글은 입력칸 초안으로).
  // 바꿀 때는 늘 updateOutbox 로 ref 를 먼저 고쳐, 이벤트·응답이 어느 순서로 와도 지금 줄을 바로 읽게 합니다.
  const [outbox, setOutboxState] = useState([]);
  const outboxRef = useRef([]);
  const updateOutbox = useCallback((fn) => { outboxRef.current = fn(outboxRef.current); setOutboxState(outboxRef.current); }, []);
  const sendChains = useRef(new Map()); // 방·스레드마다 차례로 보내기(보낸 순서대로 올라가게)
  const retryTimers = useRef(new Map()); // 줄 선 글을 스스로 다시 보낼 때까지의 시계(cid → 시계)
  const deliverRef = useRef(null); // 아래 deliver(그리는 때마다 새로 만듦)
  const stopRetry = (cid) => { clearTimeout(retryTimers.current.get(cid)); retryTimers.current.delete(cid); };
  // 다시 연결되면 줄 선 글을 만든 순서대로 보냅니다(같은 방·스레드는 차례로).
  const flushQueued = useCallback(() => {
    if (!connectedRef.current) return;
    const list = queuedInOrder(outboxRef.current);
    if (!list.length) return;
    const ids = new Set(list.map((x) => x.cid));
    for (const cid of ids) { clearTimeout(retryTimers.current.get(cid)); retryTimers.current.delete(cid); }
    updateOutbox((cur) => cur.map((x) => (ids.has(x.cid) ? { ...x, state: 'sending' } : x)));
    for (const it of list) deliverRef.current?.(it.cid);
  }, [updateOutbox]);
  // 연결이 붙는 순간에도 줄 선 글을 보냅니다(늦게 실패해 줄을 선 글이 연결 알림보다 뒤에 와도 남지 않게).
  useEffect(() => { if (connected) flushQueued(); }, [connected, flushQueued]);
  // 로그인하면 지금 상태를 한 번 읽어 옵니다(알림을 놓쳤어도 맞게 보이게).
  useEffect(() => {
    if (!user?.id) return;
    setConn({ status: 'connecting', reason: '', retryAt: 0 });
    let updated = false;
    const off = window.room.onConnState(st => {
      updated = true;
      connRevision.current++;
      if (st) setConn(st);
    });
    window.room.connState().then(st => { if (!updated && st && st.status !== 'idle') setConn(st); }).catch(() => {});
    return () => { updated = true; off(); };
  }, [user?.id]);
  // 앱 맨 위 안내 띠(AppNotice, 2026-12-15 소유자 결정: 연결·새로고침 문제는 모두 이 띠 하나로): 끊겨도 4.5초 안에 다시 붙으면 띠를 보이지 않고,
  // 그 뒤 차분한 띠 "다시 연결하는 중"(soft), 15초가 더 지나도 못 붙으면 주황 띠(long: 까닭 한 줄)로 바꿔요(lib/connNotice.js, 폰과 같은 시간). 띠의 ↻ 는 다시 연결 + 새로고침.
  // 다른 기기의 연결이 너무 많음(limited)은 사람이 할 일이 있어 띠가 뜨면 바로 주황으로 알려요. '' 이면 띠 없음.
  const connBand = useConnNotice(conn.status, true);
  const connStrip = connected || !connBand.shown ? '' : connBand.long || conn.reason === 'limited' ? 'long' : 'soft';
  const refreshFail = useFailNotice();
  const appNotice = noticeOf({ conn: connStrip, note: connText(conn), fail: refreshFail });
  // 띠가 보일 만큼 끊겼다가 다시 붙으면 지금 보이는 칸(당기기로 등록된 목록·홈·알림)을 새로 읽어요(U-017, ⌘R 과 같은 refreshVisible).
  const connWasDown = useRef(false);
  useEffect(() => {
    if (connStrip) connWasDown.current = true;
    else if (connected && connWasDown.current) { connWasDown.current = false; refreshVisible(); }
  }, [connStrip, connected]);
  // 오른쪽 보조 패널: 칸 하나에 [내 AI | 대화 정보] 탭 둘이에요(2026-11 사용자 결정: 머리 줄 단추도 하나, 처음 열면 내 AI 탭).
  // aiOpen·infoOpen 은 '칸이 열려 있고 그 탭을 고름'이라 늘 둘 중 하나만 참이에요. 열고 닫기·탭 고르기는 openSide 하나로만 해요.
  // (예전 저장값 panel·panelWidth 는 처음 값으로만 이어받고, 둘 다 열려 있던 값은 내 AI 탭으로 읽어요.)
  const [aiOpen, setAiOpen] = useState(() => readOpen(recall('aiOpen'), recall('panel'), 'ai'));
  const [infoOpen, setInfoOpen] = useState(() => !readOpen(recall('aiOpen'), recall('panel'), 'ai') && readOpen(recall('infoOpen'), recall('panel'), 'info'));
  // 칸 기준(분할·두 책상)에서 채팅 칸에 옆 칸을 나란히 놓을 자리가 없으면(sideNarrowRef, 아래 그리기에서 정함) 기억한 열림은 쓰지 않아요.
  // 단추로 열면 기억값도 함께 바꿔요: 칸 최소 너비(lib/layout.js chatPaneMin)에 옆 칸이 더해져 칸이 넓어지면 잠깐 연 것(sidePeek)은 닫히고 나란히 놓여요.
  // 창이 모자라 칸이 넓어지지 못할 때만 잠깐 겹쳐 떠요. 에이전트 작업 정보 칸(SessionInfo.jsx useInfoPane)과 같은 원칙이에요.
  const [sidePeek, setSidePeek] = useState(null); // { roomId, tab }
  const sideNarrowRef = useRef(false);
  const peekPrev = useRef(null); // 지난 그리기의 방·포커스·좁음·나란히·스레드(잠깐 연 옆 칸은 이 값이 바뀌는 순간에만 닫아요)
  const openingRoomRef = useRef(null); // 같은 사건에서 방금 연 방(openRoom 뒤 openSide('ai'): 알림·승인·내 AI 열기)
  const askedSide = useRef(null); // { roomId, tab }: 방을 열면서 함께 고른 옆 칸 탭(아래 방별 칸 되살리기가 그대로 씀)
  // 겹쳐 뜨는 칸은 한 번에 하나(나중에 연 것): 잠깐 여는 옆 칸이 그 방의 스레드와 함께 겹쳐 뜨게 되면(칸 680 미만) 스레드를 닫아요.
  // 스레드가 나란히 놓이면(680 이상) 스레드는 그대로 두고 옆 칸만 그 위에 겹쳐 떠요(잠깐 연 칸은 닫을 칸 계산에서 뺌, panesForClosing).
  const sideWRef = useRef(0);
  const dropOverlayThread = (roomId, width) => {
    if (computeLayout({ width, sidebar: 0, thread: true, squeeze: false }).threadMode !== 'dock') setThread((t) => (t && t.roomId === roomId ? null : t));
  };
  const openSide = (tab) => {
    if (tab && !openingRoomRef.current && snapRef.current?.room) boardLeave.current?.(snapRef.current.room.dm ? 'dm' : 'channel');
    if (openingRoomRef.current) askedSide.current = { roomId: openingRoomRef.current, tab };
    if (sideNarrowRef.current) {
      const roomId = openingRoomRef.current ?? currentRef.current;
      if (tab) dropOverlayThread(roomId, sideWRef.current);
      setSidePeek(tab ? { roomId, tab } : null);
    }
    setAiOpen(tab === 'ai'); setInfoOpen(tab === 'info');
  };
  // 겹쳐 뜬 칸의 대화 정보 탭: 배경을 누르면 칸을 닫고, 칸 안에서 쓰던 글(할 일 고치기 등)이 있으면 먼저 묻습니다. 칸에서 연 메뉴가 떠 있으면 메뉴만 닫습니다(ui.jsx 의 usePaneClose).
  const infoPaneRef = useRef(null);
  const [closeInfoPane, infoPaneAsk] = usePaneClose(infoPaneRef, () => openSide(null));
  const closeInfoPaneRef = useRef(closeInfoPane);
  closeInfoPaneRef.current = closeInfoPane;
  // 보조 패널 너비는 하나(내 AI 너비 aiWidth)를 두 탭이 함께 써요. 경계를 끌면 바뀌고 이 Mac 에 기억해요.
  const [aiWidth, setAiWidth] = useState(() => readAiWidth(recall('aiWidth'), recall('panelWidth')));
  // 두 번째 칸(대화 목록·에이전트 목록)의 너비: 두 화면이 같은 값 하나를 쓰고(--side-w), 끌어 바꾼 값은 이 Mac 에 기억합니다.
  const [sideColW, setSideColW] = useState(() => readSideWidth(recall(SIDE_W_KEY)));
  const [winW, setWinW] = useState(() => window.innerWidth);
  const [winH, setWinH] = useState(() => window.innerHeight); // 상하 배치를 둘 수 있는지(lib/workspace.js canPair)
  // 책상들이 놓이는 영역(.app)의 실제 높이: 창 높이가 아니어도(위쪽 띠 등) 바뀌면 다시 그려요(상하 배치의 비율·최소 높이 계산, 다섯 번째 검토 L5)
  const [appH, setAppH] = useState(0);
  // .app 요소가 새로 만들어져도 그 요소를 보게 ref 콜백으로 붙여요(React 19: 돌려준 정리 함수로 뗌)
  const appRefCb = useCallback((el) => {
    appRef.current = el;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver((entries) => setAppH(Math.round(entries[0]?.contentRect.height ?? 0))); // 칸이 놓이는 높이: 위 막대 자리(padding-top)를 뺀 값
    ro.observe(el);
    return () => { ro.disconnect(); if (appRef.current === el) appRef.current = null; };
  }, []);
  // 스레드를 내 AI·방 정보와 나란히 놓을 수 있는 너비인지. 아니면 예전처럼 한 번에 하나만(스레드를 열면 내 AI·방 정보는 잠시 숨김).
  const wideRef = useRef(false);
  const [overlay, setOverlay] = useState(null);
  // 채팅 책상 자리를 덮는 목록 화면('threads' | 'bookmarks', components/ListPage.jsx): 목록 위 스레드·북마크 줄, 북마크 알림의 [보기], ⌘K.
  // 채널을 열거나(openRoom) 막대로 다른 목록에 가면 닫혀요. 별도 창은 채팅 책상이 없어 전처럼 창(overlay)으로 띄워요.
  const [chatCover, setChatCover] = useState(null);
  const openCover = (kind) => {
    if (config.windowRoomId) { setOverlay({ type: kind }); return; }
    setOverlay(null);
    boardLeave.current?.('channel');
    setMainView('chat');
    setChatCover(kind);
  };
  const [ask, setAsk] = useState(null); // AI에게 묻기 답 창({ question, box, status }). 찾기 창에서 Enter 로 열어요(dialogs/AskPanel.jsx).
  useEffect(() => { if (ask && overlay && overlay.type !== 'soloShare') setAsk(null); }, [overlay]);
  const overlayRef = useRef(null);
  overlayRef.current = overlay;
  // 작업 흐름 시작 창은 그 채널을 보는 동안만 둡니다(다른 채널·홈으로 옮기면 닫음. 진행 줄의 [시작]으로 다시 열 수 있음).
  useEffect(() => { if (overlay?.type === 'flowStart' && currentId !== overlay.roomId) setOverlay(null); }, [overlay, currentId]);
  const [approvals, setApprovals] = useState([]);
  // 왼쪽 사이드바 숨기기(⌘\, 보기 메뉴). 이 Mac 에 기억합니다(lib/sidebarPref.js).
  useEffect(() => { if (currentId) setMainView('chat'); }, [currentId]); // 어떤 경로로든 대화가 열리면 대화 보기
  // 홈의 '최근에 본 것': 주 창에서 연 채널·다이렉트 메시지를 맨 앞으로(이 Mac 에 기억).
  useEffect(() => {
    if (!recentKey || typeof currentId !== 'number') return;
    setRecentRooms((ids) => { const next = pushRecent(ids, currentId); if (next !== ids) writeRecent(recentKey, next); return next; });
  }, [currentId, recentKey]);
  const [sideHidden, setSideHidden] = useState(() => readSidebarHidden(localStorage));
  // 별도 창에는 사이드바가 없습니다. 거기서 ⌘\ 를 눌러도 주 창의 숨김 설정(이 Mac 에 기억)을 뒤집지 않게 무시합니다.
  const [homeListOpen, setHomeListOpen] = useState(true);
  const homeListToggle = useRef(null);
  const toggleListRef = useRef(null);
  // 대화 목록 여닫기 움직임(lib/listMotion.js): 닫는 동안에는 목록을 그려 둔 채 너비만 0 으로 줄이고, 끝나면 지웁니다.
  // 에이전트 화면에서 막대의 대화 단추로 돌아오며 접힌 목록을 펼칠 때(화면 전환)는 움직이지 않습니다(바로 앞 렌더가 에이전트 화면이었는지로 가름).
  const homeShownBefore = useRef(false);
  const homeKept = useRef(false); // 에이전트 쪽(Home)을 한 번 그렸는지: 그 뒤로는 숨겨 둔 채 남겨 목록 상태를 지켜요(아래 homeWanted)
  const [sideMotion, endSideMotion] = useListMotion(!sideHidden, !homeShownBefore.current);
  // 사람이 직접 목록을 펼쳤는지(G13 자동 접기가 그 뜻을 따름). 창 크기가 바뀌거나 옆 칸이 새로 열리고 닫히면 다시 규칙대로 접어요(아래 listFold).
  const listKept = useRef(false);
  const toggleSidebar = () => { if (!config.windowRoomId) setSideHidden((h) => { listKept.current = h; writeSidebarHidden(localStorage, !h); return !h; }); };
  // 목록 열림·닫힘은 대화·에이전트 두 화면이 이 값 하나를 함께 씁니다(한쪽에서 닫으면 다른 화면도 닫힌 채로 보임).
  const setListShown = useCallback((open) => { if (!config.windowRoomId) { listKept.current = open; writeSidebarHidden(localStorage, !open); setSideHidden(!open); } }, [config.windowRoomId]);
  const [dismissedApprovals, setDismissedApprovals] = useState(() => new Set()); // Esc·바깥으로 닫은 승인 창(요청은 남아 승인 칸·알림 줄에 보임)
  const [bookmarkRefs, setBookmarkRefs] = useState([]);
  const [reminderRefs, setReminderRefs] = useState([]); // 다시 알림(이 Mac 에만): 걸어 둔 것과 시각이 되어 "내 차례"에 남은 것
  const [navigationReady, setNavigationReady] = useState(false);
  const [prefs, setPrefs] = useState({ reviewBeforeShare: false, notifications: true, dnd: false, linkPreview: true });
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const [thread, setThread] = useState(null); // 열어 둔 스레드 { roomId, rootId, root, replies, focusId, nonce }
  const [unreadJump, setUnreadJump] = useState(null);
  const openingUnread = useRef(false);
  const [approvalFocus, setApprovalFocus] = useState(null); // 승인 알림 줄의 [보기]를 누른 때(내 AI 창이 승인 칸으로 스크롤)
  // 칸(스레드·보조 패널)을 연 때: 자리가 모자라면 가장 오래 전에 연 칸을 닫습니다(아래 그리기에서 panesToClose 로 정하고, 그린 뒤 닫음).
  // 보조 패널은 내 AI 칸 자리 하나('ai')로 셉니다. 탭을 바꿔도 연 시각은 그대로예요.
  const paneOpenedAt = useRef({ thread: 0, ai: 0, info: 0 });
  const closePanesRef = useRef(null); // 그릴 때의 칸 상태(너비·열린 칸). 그린 뒤 panesToClose 로 닫을 칸을 정함
  const sideOpenNow = aiOpen || infoOpen;
  // 잠깐 연 옆 칸(sidePeek)도 연 시각을 적어요(열 때 한 번, 탭만 바꾸거나 닫힐 때는 다시 적지 않음). 닫을 칸 계산에서는 겹쳐 뜨는 칸이라 빼요(panesForClosing).
  const peekOpenNow = !!sidePeek;
  const sideOpenBefore = useRef({ side: false, peek: false });
  useEffect(() => {
    const was = sideOpenBefore.current;
    if ((sideOpenNow && !was.side) || (peekOpenNow && !was.peek)) paneOpenedAt.current.ai = Date.now(); // 열리는 순간(false → true)에만
    sideOpenBefore.current = { side: sideOpenNow, peek: peekOpenNow };
  }, [sideOpenNow, peekOpenNow]);
  const threadPaneKey = thread ? `${thread.roomId}:${thread.rootId}` : '';
  useEffect(() => { if (threadPaneKey) paneOpenedAt.current.thread = Date.now(); }, [threadPaneKey]);
  useEffect(() => {
    const list = closePanesRef.current ? panesToClose({ ...closePanesRef.current, openedAt: paneOpenedAt.current }) : [];
    closePanesRef.current = null;
    if (list.includes('thread')) setThread(null);
    if (list.includes('ai')) openSide(null);
  });
  // G13 목록 접기(아래 그리기에서 listFold 로 정하고, 그린 뒤 접음). 창 너비·옆 칸 열림이 바뀌면 사람이 펼쳐 둔 뜻(listKept)을 풀어요.
  const listFoldRef = useRef({ need: false, key: '', seen: '' });
  useEffect(() => {
    const f = listFoldRef.current;
    if (f.key !== f.seen) { f.seen = f.key; listKept.current = false; }
    if (f.need && !listKept.current) setListShown(false);
  });
  const [toast, setToast] = useState(null);
  const [updateProg, setUpdateProg] = useState(null); // 업데이트 진행 상황 { stage, received, total, bytesPerSec, seconds, reason } (사이드바 왼쪽 아래 진행 줄)
  const [update, setUpdate] = useState(null); // 방 서버에 올라온 새 버전 { version, current, canInstall, command }
  const [quitWait, setQuitWait] = useState(null); // 내 AI 일이 끝나면 끄기·업데이트하려고 기다리는 중 { action, text } (위쪽 알림 줄)
  // 릴리스 노트: 처음 로그인하면 현재 구획을 기준으로 기억하고, 이후 내용이 달라지면 저절로 띄우지 않고 계정 메뉴에 점으로 알립니다.
  // 노트(whats-new.md)가 하나도 없으면(NOTES 없음) 창·[릴리스 노트] 단추·계정 메뉴와 사이드바의 점을 모두 숨깁니다.
  const [accountsOpen, setAccountsOpen] = useState(false); // 계정 바꾸기 화면(앱 위에 덮어 열림)
  const [whatsNew, setWhatsNew] = useState(false);
  const [whatsNewDot, setWhatsNewDot] = useState(false);
  // 처음 설정(core/onboarding.mjs): 서버 설정(prefs.onboarding)을 받았는지, 이 Mac 의 기록(undefined 읽는 중 · null 이 Mac 에서 시작 안 함), 지금 열려 있는 처음 설정, 이어 하기 카드를 이번 실행에서 닫았는지
  const [sharedFor, setSharedFor] = useState(null);
  const [setupMac, setSetupMac] = useState(undefined);
  const [setupOpen, setSetupOpen] = useState(null); // { flow, step, resumed, replay }
  const [setupLater, setSetupLater] = useState(false);
  const [firstTaskRequested, setFirstTaskRequested] = useState(false);
  const userId = user?.id;
  useEffect(() => {
    if (config.windowRoomId) return undefined;
    let alive = true;
    let updated = false;
    const off = window.room.onInvite?.(value => {
      updated = true;
      setInvitePending(value === true);
      setInviteError('');
    });
    window.room.pendingInvite?.().then(value => {
      if (alive && !updated) setInvitePending(value === true);
    }).catch(() => {});
    return () => { alive = false; off?.(); };
  }, [config.windowRoomId, userId]);
  useEffect(() => { setInviteError(''); }, [userId]);
  // 서비스 봇 "ohabout에서 열기" 링크(main.mjs svcRunForApp): 로그인돼 있으면 바로, 앱을 링크로 켰으면 로그인 뒤 한 번
  useEffect(() => {
    if (!userId || config.windowRoomId) return undefined;
    const open = (id) => { window.room.svcRunPending?.().catch(() => {}); openSvcRunRef.current?.(Number(id)); };
    window.room.svcRunPending?.().then((id) => { if (id) openSvcRunRef.current?.(Number(id)); }, () => {});
    return window.room.onSvcRunOpen?.(open);
  }, [config.windowRoomId, userId]);
  useEffect(() => {
    if (!userId || config.windowRoomId) return;
    const previous = recall('whatsNew');
    // 노트가 없는 빌드(정식 1.0.0 전)를 써 본 사람도 적어 두어, 첫 정식 노트가 나오면 점으로 알립니다. 노트가 없으면 점은 뜨지 않습니다.
    if (!previous) remember('whatsNew', NOTES?.id || NO_NOTES);
    else setWhatsNewDot(notesUnseen(NOTES, previous));
  }, [userId, config.windowRoomId]);
  const closeWhatsNew = () => { if (NOTES) remember('whatsNew', NOTES.id); setWhatsNew(false); setWhatsNewDot(false); };
  const [aiSetup, setAiSetup] = useState(0); // 채널 입력칸의 내 봇 칩에서 플랫폼 칸을 펼칩니다.
  const [aiSetupClose, setAiSetupClose] = useState(0); // 내 봇 칩의 플랫폼 칸을 닫습니다(고른 뒤 원래 하려던 동작으로 넘어갈 때).
  // "내 AI 부터" 문지기(lib/aiFirst.js 의 createAiGate): 고른 뒤 이어 할 동작을 선택 창이 열려 있는 동안 쥐고 있습니다.
  // notify·openOverlay 는 그릴 때마다 새로 만들어지므로 지금 것을 aiGateDeps 로 부릅니다.
  const aiGateDeps = useRef(null);
  const aiGate = useRef(null);
  const [workspaceWait, setWorkspaceWait] = useState(null);
  if (!aiGate.current) {
    aiGate.current = createAiGate({
      onWorkspaceWait: setWorkspaceWait,
      snap: () => snapRef.current, local: () => localRef.current,
      notify: (text) => aiGateDeps.current?.notify(text), openSetup: () => aiGateDeps.current?.openOverlay('join'),
      openAgent: () => aiGateDeps.current?.showAiPane(), // 작업 공간 쪽 막힘은 작업 공간 패널(준비 줄·폴더·설정 열기)에서 고쳐요
      closeSetup: () => setAiSetupClose(Date.now()),
    });
  }
  const [online, setOnline] = useState(() => new Set()); // 지금 앱을 켜고 접속해 있는 사람들의 번호
  // 접속 사건은 같은 차례에 온 것을 모아 setOnline 한 번으로 고쳐요(묶음을 Mac 본체가 사건마다 풀어 넘겨도 한 번만 다시 그림, lib/presenceQueue.js).
  const presenceQueue = useRef(null);
  presenceQueue.current ??= createPresenceQueue((changes) => setOnline((cur) => applyPresence(cur, changes)));
  useEffect(() => () => presenceQueue.current.clear(), []); // 화면이 내려가면 잡아 둔 차례를 거둬요
  const [turn, setTurn] = useState(null); // "내 차례": { decisions, questions, waiting, stages } (내가 속한 모든 공간·방)
  // 방 만들 때 쓴 AI 지침을 올리지 못함 { roomId, text }. 앱을 다시 켜도 남게 방마다 적어 둡니다(쓰던 글처럼 draft: 로 두어 로그아웃하면 지워짐).
  const [guideRetry, setGuideRetryState] = useState(null);
  const setGuideRetry = useCallback((next) => {
    if (next?.roomId) {
      remember(`draft:guide:${next.roomId}`, next.text || '');
      remember(`draft:link:${next.roomId}`, next.link || '');
    }
    setGuideRetryState(next);
  }, []);
  const [flow, setFlow] = useState(null); // 지금 보고 있는 방에서 내 AI의 흐름 상태 { roomId, state } (window.room.flowState)
  const [flowChecks, setFlowChecks] = useState({}); // 방 번호 → { plans, results }: 그 방에서 내가 확인할 AI 제안·결과 수("내 차례"에 모음)
  const [infoFocus, setInfoFocus] = useState(null); // 방 정보를 열며 보일 구역 { section: 'flow' | 'stages' | 'guide', nonce }
  const [missed, setMissed] = useState(null); // 방을 열었을 때 안 읽은 글이 많았으면 { roomId, afterId, count }
  const [aiPrefill, setAiPrefill] = useState(null); // "내 AI" 입력칸에 채울 글·고른 글 { roomId, text?, quotes?, nonce } (보내지는 않음)
  // 어느 방에서든 내 AI 가 보이게(사이드바·홈): 확인 대기 답 수(방마다), 이 실행에서 끝난 내 AI 일(메모리만), 쓰다 만 글이 있는 방
  const [aiReviews, setAiReviews] = useState({});
  const answerReviewEdits = useRef(new Map());
  // 홈: 고른 세션(채널에 다녀와도 그대로)과, 홈 세션마다 내 AI 가 지금 하는 일(이 Mac 의 메인 프로세스가 알려 준 것)
  const [desk, dispatchDesk, lastClosedTab] = useSessionDesk(deskStorageKey(config.serverUrl, userId, config.windowRoomId));
  // 터미널로 연 에이전트의 상태(OSC 7501): 탭·목록 줄·레일 배지가 함께 씀
  const [termStatus, setTermStatus] = useTerminalStatus();
  const selectedTab = desk.tabs.find(tab => tab.id === desk.panes[desk.activePane]);
  const soloKey = selectedTab?.kind === 'chat' ? selectedTab.id : '';
  const setSoloKey = useCallback(key => {
    if (key) dispatchDesk({ type: 'open', tab: { id: key, kind: 'chat' } });
  }, [dispatchDesk]);
  const [popoutDesk, setPopoutDesk] = useState(false);
  const [soloActivity, setSoloActivity] = useState({});
  // 홈 세션의 마지막 차례가 오류로 끝남({ 세션 키: 까닭 }): 목록 줄·탭의 빨강 점. 다시 보내거나(일을 시작) 그 세션을 보면 지웁니다.
  const [soloFailed, setSoloFailed] = useState({});
  const [soloJob, setSoloJob] = useState(null); // 홈의 세션 일괄 보관·삭제 진행(홈 밖에서 보이는 진행 줄)
  const soloKeyRef = useRef('');
  soloKeyRef.current = soloKey;
  const soloPanesRef = useRef(desk.panes);
  soloPanesRef.current = desk.panes;
  // 에이전트 쪽(.home-workarea)이 실제로 보이는지. 아래 homeShown 을 구한 뒤 채워요(채널 탭에서 채널을 안 골랐을 때는 거짓, MF-03)
  const deskVisibleRef = useRef(false);
  // 한 작업 공간(lib/workspace.js)의 지금 모습: 어느 책상이 보이는지·자리·비율(파생값은 workView 한 곳에서만). 창이 좁으면 포커스 책상만.
  const [workDrag, setWorkDrag] = useState(null); // 경계를 끄는 동안의 비율(놓으면 저장)
  // 목록을 접어도 막대 칸은 같은 너비(RAIL_W)예요.
  const workWidth = winW - (RAIL_W + (sideHidden ? 0 : sideColW));
  // 좌우는 너비, 상하는 높이가 모자라면 그 방향으로는 두 책상을 놓을 수 없어요. 저장된 방향으로 둘 수 없으면 포커스 책상만(저장값은 그대로).
  // 좌우는 두 책상의 본문 최소 너비 합(pairNeed)도 들어가야 해요. 모자라면 예전처럼 포커스 책상만 보여요.
  const pairCols = !config.windowRoomId && canPair('columns', workWidth, winH, pairNeed(deskMins.chat, deskMins.agent));
  // 상하는 책상들이 놓이는 영역(.app)의 실제 높이로(경계를 끌 때 WorkDivider 가 재는 상자와 같은 높이). 처음 그리기 전에는 창 높이.
  const workH = appH || winH - TOP_H;
  const pairRows = !config.windowRoomId && canPair('rows', workWidth, workH);
  const workNarrow = !config.windowRoomId && !(work.dir === 'rows' ? pairRows : pairCols);
  // 옆에 놓기(숨은 표시·목록 줄 메뉴)는 지금 방향으로, 그 방향을 둘 수 없으면 둘 수 있는 방향으로(처음이면 좌우 오른쪽)
  const placeSide = ((work.dir === 'rows' ? pairRows : pairCols) ? work.dir : pairRows ? 'rows' : 'columns') === 'rows' ? 'bottom' : 'right';
  // 경계 비율을 맞출 길이·최소: 좌우는 앞·뒤 책상마다 그 책상 칸들의 최소(열어 둔 옆 칸 포함, 모자라면 포커스 책상부터 지킴)
  const workSize = view => (view.dir === 'rows' ? [workH, DESK_MIN_H]
    : [workWidth, ...(() => { const [a, b] = view.first === 'agent' ? ['agent', 'chat'] : ['chat', 'agent']; return pairMins(workWidth, deskMins[a], deskMins[b], focusKind(mainView) === a ? 'a' : 'b'); })()]);
  const view = workView({ work, focus: mainView, chatTabs: chatTabCount(chatDesk), agentTabs: desk.tabs.length, popout: !!config.windowRoomId, narrow: workNarrow });
  const agentShown = config.windowRoomId ? null : view.agent; // 별도 창은 아래 homeShown 을 씀
  // 한 작업 공간: 에이전트 책상에 포커스가 있어도 채팅 책상이 나란히 보이면(both) 모든 칸이 미리보기예요.
  const chatBeside = !config.windowRoomId && !!user && !chatShown && view.chat; // 좁은 창에서 채팅 책상이 숨으면 미리보기도 읽지 않아요
  const previewRooms = chatShown || chatBeside ? chatLeaves(chatDesk).filter((pid) => pid !== chatDesk.focus || !chatShown).map((pid) => chatDesk.panes[pid].active).filter((id) => id != null) : [];
  const previewKey = previewRooms.join(',');
  const previewRef = useRef(new Set());
  previewRef.current = new Set(previewRooms);
  const workKey = config.windowRoomId || !user ? '' : workspaceStorageKey(config.serverUrl, user.id);
  // 앱을 다시 켜면(계정을 알게 되면) 마지막에 에이전트 대화만 보고 있었으면 그 화면으로 돌아와요(둘 다 보던 것은 저장값으로 복원). 아래 불변식보다 먼저 돌아 저장값을 한 번 더 쓰지 않게 해요.
  const workRestored = useRef(false);
  useLayoutEffect(() => { if (workKey && work.show === 'agent') { workRestored.current = true; setMainView('work'); } }, [workKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // 숨은 책상이 비어 있었는지(종류마다): 숨어 있는 동안 탭이 0개였으면 참, 보이면 거짓. 비어 있던 책상에 첫 탭이 생겨 그쪽으로 포커스가 오면
  // 보이던 다른 책상(탭이 있음)을 숨기지 않고 나란히 놓아요(채널 탭 하나를 열어 둔 채 새 작업을 만들면 채널 탭이 사라진 것처럼 보였음).
  const emptyWhileHidden = useRef({ chat: false, agent: false });
  const pairSoon = useRef(null); // { kind, until }: 비어 있던 그 책상으로 막 바꿔 봤고, 첫 탭이 생기면 나란히 놓을 것
  // 불변식 지키기: 포커스 종류가 숨어 있으면 그 종류로 바꿔 보기(알림·⌘P 등으로 포커스가 옮겨 감),
  // 둘 다 보이는 중에 한쪽 탭이 0개가 되면 그 책상을 접고 포커스도 남은 쪽으로(좁은 창 때문에 하나만 보일 때는 저장값을 그대로 둠).
  useLayoutEffect(() => {
    if (!workKey) return;
    if (workRestored.current) { workRestored.current = false; return; } // 방금 복원한 포커스는 다음 렌더에서 반영돼요
    const kind = focusKind(mainView);
    const counts = { chat: chatTabCount(chatDesk), agent: desk.tabs.length };
    const other = kind === 'chat' ? 'agent' : 'chat';
    const wasEmpty = emptyWhileHidden.current[kind];
    for (const k of ['chat', 'agent']) {
      if (view[k]) emptyWhileHidden.current[k] = false;
      else if (!counts[k]) emptyWhileHidden.current[k] = true;
    }
    const canBeside = counts[other] > 0 && (pairCols || pairRows);
    if (work.show !== 'both' && work.show !== kind) {
      if (wasEmpty && counts[kind] && work.show === other && canBeside) actWork({ type: 'place', kind, side: placeSide });
      else {
        // 비어 있던 책상을 먼저 띄우고 탭은 곧이어 여는 길(목록에서 열기·새 작업): 잠깐 안에 첫 탭이 생기면 아래에서 나란히 놓아요.
        if (wasEmpty && !counts[kind] && work.show === other && canBeside) pairSoon.current = { kind, until: Date.now() + 2000 };
        actWork({ type: 'focus', kind });
      }
    } else if (pairSoon.current) {
      const p = pairSoon.current;
      if (p.kind !== kind || Date.now() > p.until) pairSoon.current = null;
      else if (counts[kind] && work.show === kind && canBeside) { pairSoon.current = null; actWork({ type: 'place', kind, side: placeSide }); }
    }
    else if (work.show === 'both' && view.show !== 'both' && !workNarrow) {
      actWork({ type: 'collapse', kind: view.show === 'chat' ? 'agent' : 'chat' });
      if (view.show !== kind) setMainView(view.show === 'chat' ? 'chat' : 'work');
    }
  });
  // 구역과 빈 책상 맞추기(MX-001): 막대에서 구역을 바꿨는데 보이는 책상이 다른 종류이고 탭이 하나도 없으면
  // 그 구역의 책상으로 바꿔 보여요(채널 구역에서 에이전트 빈 화면, 에이전트 구역에서 '채널 만들기' 빈 화면이 뜨지 않게).
  // 탭이 있는 책상은 구역을 넘어 그대로 이어져요(작업 공간 하나).
  useEffect(() => {
    if (config.windowRoomId || view.show === 'both') return;
    const want = deskForList(list);
    if (!want || want === mainView) return;
    const shownTabs = mainView === 'work' ? desk.tabs.length : chatTabCount(chatDesk);
    if (!shownTabs) setMainView(want);
  }, [list]); // eslint-disable-line react-hooks/exhaustive-deps
  workBothRef.current = view.show === 'both';
  // 옆 칸을 칸 기준으로 놓을지(두 책상이 함께 보이거나 채팅 책상이 칸으로 나뉨, lib/workspace.js paneSideRule)
  const paneRule = paneSideRule({ both: view.show === 'both', chatPanes: view.chat ? chatLeaves(chatDesk).length : 1, popout: !!config.windowRoomId });
  paneRuleRef.current = paneRule;
  // 잠깐 연 옆 칸은 다른 방·다른 책상으로 가면 닫혀요(기억값은 그대로). Esc 로도 닫아요(창·메뉴가 떠 있으면 그쪽이 먼저).
  const peekOpen = !!(sidePeek && snap && sidePeek.roomId === snap.room.id && sideNarrowRef.current); // 좁은 칸 판단은 그리기 끝에서 정해 지난 그리기 값을 써요
  useEffect(() => {
    if (!peekOpen) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || document.querySelector('[aria-modal="true"], [role="menu"]')) return;
      e.preventDefault();
      setSidePeek(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [peekOpen]);
  const workCtl = config.windowRoomId ? null : {
    both: view.show === 'both', narrow: !pairCols && !pairRows, dir: view.dir, reportMin: reportDeskMin,
    hidden: (() => { // 숨은 쪽이 채널·다이렉트 메시지면 그 방 줄도(표시의 얼굴·종류별 수)
      const h = hiddenDesk(view, { chat: chatTabCount(chatDesk), agent: desk.tabs.length });
      return h?.kind === 'chat' ? { ...h, rooms: chatRooms(chatDesk).map((id) => rooms.find((r) => r.id === id)).filter(Boolean) } : h;
    })(),
    // 숨은 쪽을 오른쪽에 나란히(포커스는 그대로)
    place: (kind) => actWork({ type: 'place', kind, side: placeSide }),
    orient: () => actWork({ type: 'orient' }),
    orientBlock: (dir) => (dir === 'rows' ? (pairRows ? '' : tNow('nav.app.noRows')) : (pairCols ? '' : tNow('nav.app.noCols'))),
    // 그 종류만 보기(다른 쪽은 숨음, 탭은 그대로) + 포커스도 그쪽
    show: (kind) => { actWork({ type: 'switch', kind }); setMainView(kind === 'chat' ? 'chat' : 'work'); },
    swap: () => actWork({ type: 'swap' }),
    // 목록 줄 메뉴의 '옆에 나란히 열기': 다른 종류의 책상이 보이거나 탭이 있어 나란히 놓을 수 있는지(창이 좁거나 이미 둘 다 보이면 없음)
    // 반대쪽 책상에 탭이 없으면(나란히 놓아도 곧 접혀 그냥 열기와 같음) 보이지 않아요.
    canBeside: (kind) => (pairCols || pairRows) && view.show !== 'both' && (kind === 'chat' ? desk.tabs.length : chatTabCount(chatDesk)) > 0,
    hide: (kind) => { actWork({ type: 'collapse', kind }); if (focusKind(mainView) === kind) setMainView(kind === 'chat' ? 'work' : 'chat'); },
  };
  // 실패한 세션을 열어 보면(에이전트 화면에서 그 탭이 보이면) 빨강 점을 지웁니다(대화에 오류 줄이 그대로 남아 있음).
  const deskShown = (!snap && !currentId && !config.windowRoomId && mainView === 'work') || (config.windowRoomId && popoutDesk);
  useEffect(() => { if (deskShown) setSoloFailed((f) => forgetFailed(f, desk.panes)); }, [deskShown, desk.panes]);
  const [drafts, setDrafts] = useState(() => new Set());
  const atBottom = useRef(true); // 방 화면이 맨 아래를 보고 있는지(Room이 알려 줌)
  const missedRef = useRef(null);
  missedRef.current = missed;
  // 이미 본 방의 마지막 모습(메모리만, lib/roomCache.js). 계정·서버가 바뀌면 통째로 비웁니다.
  const roomCache = useRef(null);
  if (!roomCache.current) roomCache.current = createRoomCache();
  roomCache.current.scope(`${config.serverUrl}|${user?.id ?? ''}`);

  const currentRef = useRef(null);
  currentRef.current = currentId;
  // 볼 수 없게 된 대화(나감·삭제·보관·접근을 잃음)를 닫습니다: 주 창은 모든 칸에서 그 탭을 닫고(그 칸의 다음 탭이 보임), 별도 창은 자기 방이면 비웁니다.
  const closeRoomView = useCallback((id) => {
    if (popoutRef.current) { if (currentRef.current === id) setPopoutRoom(null); return; }
    chatAct.current({ type: 'close', room: id });
  }, []);
  const snapRef = useRef(null);
  snapRef.current = snap;
  const userRef = useRef(null);
  userRef.current = user;
  const markerRef = useRef(null);
  markerRef.current = marker;
  const localRef = useRef(null);
  localRef.current = local;
  // 보조 패널에서 고른 탭(open: 대화 정보 탭, ai: 내 AI 탭). 한 번만 붙이는 메뉴·알림 처리에서도 지금 값을 읽게 둡니다.
  const rightRef = useRef({});
  rightRef.current = { open: infoOpen, ai: aiOpen };
  const flowSeen = useRef(new Map()); // 방 번호 → 이미 알던 확인 대기 제안·결과의 번호(새로 도착한 것만 알리려고)
  const readSent = useRef(new Map());
  const threadRef = useRef(null);
  threadRef.current = thread;
  const archivedRef = useRef(null);
  archivedRef.current = archived;
  const spacesRef = useRef([]);
  spacesRef.current = spaces;
  const spaceIdRef = useRef(null);
  spaceIdRef.current = spaceId;
  const threadReadSent = useRef(new Map());
  const threadAtEnd = useRef(true);
  const roomHistory = useRef(new RoomHistory()); // 방 방문 기록(⌘[ · ⌘])
  const historyMove = useRef(false); // 뒤로·앞으로로 연 방은 기록에 다시 넣지 않음
  const reflectCids = useRef(new Map()); // 반영 결과 한 줄마다 정한 clientId(방·판정·글이 같으면 다시 눌러도 같은 값이라 서버가 한 번만 만듦)
  const pendingThread = useRef(null); // 방을 연 다음에 열 스레드 { roomId, rootId, focusId }
  const pendingAction = useRef(null); // 방을 연 다음에 할 일 { roomId, type } (사이드바 ⋯ 메뉴)
  const updateRevision = useRef(0);
  const updateProgRef = useRef(null);
  updateProgRef.current = updateProg;
  const deletingRoom = useRef(null); // 이 화면에서 삭제하는 중인 방(삭제 알림이 와도 "닫았어요" 안내를 띄우지 않게)
  const leavingDm = useRef(false); // 이 화면에서 1:1 대화를 나가는 중(room.cleared 로 그 대화를 다시 읽지 않게)
  // 그 방의 입력칸 초안(방·스레드·별도 창)을 지웁니다(1:1 대화 나가기).
  const serverUrlRef = useRef('');
  serverUrlRef.current = config.serverUrl;
  const clearRoomDrafts = (roomId) => { try { for (const k of roomDraftKeys(Object.keys(localStorage), serverUrlRef.current, userRef.current?.id, roomId)) localStorage.removeItem(k); } catch {} };
  // 그 방을 더 볼 수 없게 됨(나감·1:1 대화 나감): 화면이 기억해 둔 그 방의 모습과 입력칸 상태를 지웁니다.
  const forgetRoom = (roomId) => {
    roomCache.current.drop(roomId);
    // 그 방에 보낼 줄도 버립니다(남겨 두면 초안으로 되살아나거나, 나간 방으로 다시 보내려 함).
    for (const x of outboxRef.current) if (x.roomId === roomId) stopRetry(x.cid);
    updateOutbox((list) => dropRoom(list, roomId));
    for (const k of [...sendChains.current.keys()]) if (k.startsWith(`${roomId}:`)) sendChains.current.delete(k);
    clearPlanDrafts(roomId);
    answerReviewEdits.current.delete(roomId);
    composerMemo.drop((k) => roomDraftKeys([k], serverUrlRef.current, userRef.current?.id, roomId).length > 0);
  };
  const timers = useRef({});
  const aiShownRef = useRef(false); // 지금 보고 있는 방의 내 AI 창이 보이는지(답 알림 줄을 띄울지 정할 때)
  const finishedSeen = useRef(new Set()); // 이미 센 내 AI 기록 줄(방:줄:종류). 같은 줄이 고쳐져 다시 와도 한 번만
  const archivedOpen = useRef(false);
  const leavingSpace = useRef(null); // 내가 방금 나가거나 지운 공간(그때는 "옮겼어요" 안내를 따로 띄우지 않음)
  const paging = useRef(pageGate()); // 이전·이후 글 불러오기가 겹치지 않게, 방마다(lib/paging.js)
  const arrived = useRef([]); // 방 내용을 받아 오는 사이에 도착한 새 글
  const freshOpen = useRef(new Set()); // 처음 여는 요청이 아직 반영되지 않은 방
  const roomLoads = useRef(latestGate()); // 방마다, 방 내용을 다시 읽는 요청의 번호표
  const blockRevision = useRef(0); // 차단 변경 전 시작한 분할 대화 미리보기 요청을 구분합니다.

  const log = useAiLog(snap?.me ? snap.room.id : null);
  // 판정 카드가 볼 판정 초안(내 AI에게 맡긴 일 가운데 보낼 곳이 판정 초안인 것, lib/aiTask.js)
  const logRoom = snap?.me ? snap.room.id : null;
  useEffect(() => { if (logRoom) setTaskDrafts(logRoom, log.entries); }, [logRoom, log.entries]);
  // 확인을 기다리는 내 AI 답이 있는 질문: 질문 조사 답과, 내 AI에게 맡긴 일 가운데 "질문에 답"으로 보낼 검토 카드(질문 카드가 "확인 중"으로 보임).
  const pendingQuestions = useMemo(() => new Set(log.entries.filter(e => e.status === 'pending' && (e.type === 'answer' || (e.type === 'aitask' && e.dest === 'answer'))).map(e => (e.type === 'aitask' ? e.origin?.id : e.questionId))), [log.entries]);
  const aiDot = pendingQuestions.size > 0;

  // 알림 줄: 글이 길수록 조금 더 오래 보여 주고, 누르면 바로 닫힙니다.
  // tone: 'error' 이면 붉은 계열로 더 오래 둡니다. 직접 × 로도 닫을 수 있습니다.
  // action: 'flow' 이면 누를 때 그 방의 진행 현황을 엽니다.
  // 오류 알림이 떠 있는 동안 온 일반 알림은 바로 덮지 않고 오류 알림이 끝난 뒤에 보입니다(오류를 읽기 전에 사라지지 않게).
  // 알림 위에 마우스를 올려 둔 동안 새 알림이 와도 그 알림은 사라지지 않습니다(새 알림은 다시 그려져 mouseenter 가 다시 오지 않음).
  const toastNow = useRef(null);
  const toastHeld = useRef(false);
  const toastNext = useRef(null);
  const showToast = useCallback((t) => {
    toastNow.current = t;
    setToast(t);
    clearTimeout(timers.current.toast);
    if (!toastHeld.current) timers.current.toast = setTimeout(() => endToast(), toastMs(t.text, t.tone)); // eslint-disable-line no-use-before-define
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const endToast = useCallback(() => {
    clearTimeout(timers.current.toast);
    const next = toastNext.current;
    toastNext.current = null;
    if (next) return showToast(next);
    toastNow.current = null;
    toastHeld.current = false;
    setToast(null);
  }, [showToast]);
  const notify = useCallback((text, roomId = null, tone = 'info', action = null) => {
    if (!text) return;
    // slot: 떠 있는 알림 줄이 있으면 그 줄을 그대로 두고 글만 바꿔요('하는 중 → 결과'가 같은 줄에서 이어짐, 디자인 시안의 알림 줄).
    const id = Date.now();
    // 종류(알림·오류)가 바뀌면 새 줄(slot)로 그려 role 이 바뀐 글도 화면 읽기가 새로 읽게 해요.
    const before = toastNext.current || toastNow.current;
    const t = { text, id, roomId, action, tone: toastTone(tone), slot: before && before.tone === toastTone(tone) ? before.slot : id };
    if (toastNow.current?.tone === 'error' && t.tone !== 'error') { toastNext.current = t; return; }
    showToast(t);
  }, [showToast]);
  // 언어 팩을 받지 못해 언어를 바꾸지 못했으면 지금 언어 그대로 알려요(boot.jsx·core setLocale 이 알림).
  useEffect(() => onLocaleLoadError(() => notify(tNow('settings.language.loadFailed'), null, 'error')), [notify]);
  // 알림 목록과 막대 알림 단추의 수가 함께 쓰는 자료(lib/useAlertSources.js): 로그인한 주 창에서만 받아요(같은 것을 세게).
  const alertsOn = !!user && !config.windowRoomId;
  const alertThreadsLive = useThreads({ active: alertsOn, key: user?.id, canSee: (id) => roomsRef.current.some((r) => r.id === id), onToast: notify });
  // 목록·오류가 같으면 같은 묶음(위 막대·알림 판 memo 가 그릴 때마다 깨지지 않게). retry·refresh·hide 는 바뀌지 않는 것(setItems·load·ref)만 써서 어느 그림의 것이든 같아요.
  const alertThreads = useMemo(() => alertThreadsLive, [alertThreadsLive.items, alertThreadsLive.error]); // eslint-disable-line react-hooks/exhaustive-deps
  const alertAgents = useAgentUnread({ active: alertsOn, key: user?.id });
  const [readingAll, setReadingAll] = useState(false);
  const readingAllRef = useRef(false);
  // 알림에 마우스를 올리거나 포커스한 동안은 사라지지 않고, 떠나면 잠깐 뒤에 사라집니다(읽는 중에 사라지지 않게).
  const holdToast = useCallback(() => { toastHeld.current = true; clearTimeout(timers.current.toast); }, []);
  const releaseToast = useCallback(() => {
    toastHeld.current = false;
    clearTimeout(timers.current.toast);
    timers.current.toast = setTimeout(() => endToast(), 2000);
  }, [endToast]);

  const spaceListRead = useMemo(latestListRead, []);
  const turnListRead = useMemo(latestListRead, []);
  // removed: 채널 관리자가 나를 내보냈어요(member.changed 의 removed). 보고 있지 않던 채널이어도 "‘…’ 채널에서 내보내졌어요"를 알려요.
  const revokeRoomAccess = useCallback((id, { removed = false } = {}) => {
    clearRoomDrafts(id);
    forgetRoom(id);
    roomAccessLost(id); // 큰 방의 멘션 명단도 버려요(폰은 member.changed 의 roomMemberEvent 가 버림, 같은 결과)
    const gone = roomsRef.current.find(room => room.id === id) || (snapRef.current?.room?.id === id ? snapRef.current.room : null); // 알림 글의 방 종류
    setRooms(list => list.filter(room => room.id !== id)); // 받는 중인 목록에서도 빠져요(lib/roomFeed.js edit)
    setArchived(list => list && list.filter(room => room.id !== id));
    const shown = currentRef.current === id;
    closeRoomView(id);
    if (removed) notify(tNow('nav.app.removedFrom', { title: gone?.title || '' }));
    if (shown) {
      currentRef.current = null;
      setSnap(null);
      setThread(null);
      if (!removed) notify(tNow('nav.app.notMember', {
          where: thisRoom(gone, '의', tNow), // hangul-ok: phase 4.4 (josa arg of the core helper)
          what: roomWord(gone, '을/를', tNow), // hangul-ok: phase 4.4 (josa arg of the core helper)
        }));
    }
  }, [notify, setRooms, closeRoomView]);
  // 방 목록 첫 쪽부터 다시 받기(설계 H4c): 첫 쪽 30개 + 즐겨찾기·안 읽은 방·기다리는 요청 방과 배지 수(counts). 더 아래는 사이드바를 내릴 때 받아요.
  // 쪽을 모르는 옛 서버는 예전처럼 전체를 받아요. dmSpaces=1: 1:1 대화 줄에 dm.spaceIds(팀 워크스페이스에 보일지, 설계 H2).
  // touch: 이미 내려 받은 뒤쪽 줄 가운데 다시 물을 방(주지 않으면 모두, lib/roomFeed.js reset). 받은 목록을 돌려줘요.
  // full: 끊긴 사이 사건을 놓쳤을 수 있는 다시 받기(다시 연결·당겨서 새로고침·띠 ↻·처음 받기)와 오래된 방이 목록에 새로 들어올 수 있는 사건
  // (room 없는 rooms.changed·spaces.changed·나에게 닿는 space.members·차단 풂·초대·공간에 더해짐)은 첫 쪽 끝부터 다시 내려가요. 그 밖(숫자만 바뀌는 사건·내 동작 뒤)은 받아 둔 쪽을 이어요.
  const loadRooms = useCallback((touch, full = false) => {
    const gen = sessionGen.current;
    const feed = feedOf();
    const current = () => gen === sessionGen.current && roomFeed.current === feed;
    return feed.reset({ touch, full }).then((list) => {
      if (!current()) throw Object.assign(new Error(tNow('misc.latest.cancelled')), { code: 'cancelled' });
      setRoomsLoad('ready');
      // 기억해 둔 방 모습은 목록에서 빠진 방만 버려요. 쪽으로 받는 중이면 받은 범위 밖 방도 있으니 목록에 있다가 빠졌거나(나감·보관) ids= 가 보관·구성원이 아님이라고 한 방만요.
      // 보관함을 열어 둔 동안 보관함에 있는 방은 남겨요(끝까지 받았을 때와 같은 규칙).
      const shelved = new Set((archivedRef.current || []).map(x => x.id));
      const ids = new Set([...list.map(x => x.id), ...shelved]);
      roomCache.current.keep(id => (feed.partial ? !feed.left(id) || shelved.has(id) : ids.has(id)));
      setPendingUsers(feed.first?.pendingUsers || 0);
      if (archivedOpen.current) api('GET', '/api/rooms?archived=1').then(a => {
        if (current() && archivedOpen.current) setArchived(a.rooms);
      }).catch(() => {});
      return list;
    }).catch((e) => {
      // 받기 전이거나 받지 못했을 때 사이드바가 "참여한 채널이 없어요"로 보이지 않게 실패를 따로 표시합니다(이미 받은 목록이 있으면 그대로).
      if (gen === sessionGen.current && e?.code !== 'cancelled') setRoomsLoad((cur) => (cur === 'ready' ? cur : 'failed'));
      throw e;
    });
  }, [feedOf]);

  // 회사 정보: 서버가 회사 기능을 알 때만(/api/health 의 orgs) 읽고, 회사 관리자면 가입 승인 대기 수도 읽습니다.
  // 잠시 닿지 못하면 받아 둔 값을 그대로 둡니다. 그사이 계정이 바뀌었으면 버립니다.
  const loadOrg = useCallback(async () => {
    const gen = sessionGen.current;
    try {
      const health = await window.room.serverInfo();
      if (gen !== sessionGen.current) return;
      if (health?.orgs !== true) { setOrg(null); setOrgPending(0); return; }
      const info = await api('GET', '/api/org');
      if (gen !== sessionGen.current) return;
      setOrg(info && typeof info === 'object' ? info : null);
      if (info?.me?.orgAdmin === true && info.isPublic !== true) {
        const r = await api('GET', '/api/org/pending');
        if (gen === sessionGen.current) setOrgPending(Array.isArray(r?.users) ? r.users.length : 0);
      } else setOrgPending(0);
    } catch (e) {
      if (gen === sessionGen.current && ['not_found', 'no_route'].includes(e?.code)) setOrg(null);
    }
  }, []);

  const loadSpaces = useCallback(() => {
    const gen = sessionGen.current;
    return spaceListRead(() => api('GET', '/api/spaces?members=0'), r => {
      const selected = spaceIdRef.current;
      const previous = spacesRef.current.find(s => s.id === selected);
      // 보고 있던 채널의 워크스페이스가 삭제됐거나 거기서 빠졌으면 그 채널을 닫습니다(전체 워크스페이스를 보는 중이어도). 열어 두면 보내기가 실패해요.
      const open = currentRef.current && snapRef.current?.room.id === currentRef.current ? snapRef.current.room : null;
      const lost = !!open && !open.dm && !!open.spaceId && !r.spaces.some(s => s.id === open.spaceId);
      let told = false;
      if (previous && !r.spaces.some(s => s.id === selected)) {
        const home = r.spaces.find(s => s.isDefault) || r.spaces[0];
        if (home) {
          spaceIdRef.current = home.id;
          setSpaceId(home.id);
          remember('lastSpace', String(home.id));
          setOverlay(o => o?.type === 'spaceSettings' && o.spaceId === selected ? null : o);
          if (leavingSpace.current !== selected) notify(tNow('nav.app.spaceGone', { from: previous.name, to: home.name }));
          leavingSpace.current = null;
          told = true;
        }
      }
      if (lost) {
        closeRoomView(open.id); // 모든 칸에서 그 대화의 탭을 닫습니다(그 칸의 다음 탭이 보임).
        if (!told) notify(tNow('nav.app.placeGone', {
          place: roomPlace(open, open.title, '이/가', tNow), // hangul-ok: phase 4.4 (josa arg of the core helper)
          what: roomWord(open, '을/를', tNow), // hangul-ok: phase 4.4 (josa arg of the core helper)
        }));
      }
      setSpaces(r.spaces);
      return r.spaces;
    }, () => gen === sessionGen.current);
  }, [spaceListRead, notify, closeRoomView]);

  // 공간 바꾸기: 보고 있던 방이 그 공간의 방이 아니면, 그 공간에서 마지막으로 본 방(없으면 참여 중인 첫 방)을 엽니다.
  const switchSpace = useCallback((id, { keepRoom = false, available = spacesRef.current } = {}) => {
    const sp = available.find((x) => x.id === id) || available.find((x) => x.isDefault);
    if (!sp) return;
    spaceIdRef.current = sp.id;
    setSpaceId(sp.id);
    remember('lastSpace', String(sp.id));
    if (keepRoom) return;
    // 보관된 방을 아직 펼쳐 읽지 않았거나 목록에 아직 없는 방이면, 지금 열린 방의 정보로 판단합니다(이유 없이 닫히지 않게).
    const open = snapRef.current?.room.id === currentRef.current ? snapRef.current.room : null;
    const cur = roomsRef.current.find((r) => r.id === currentRef.current) || (archivedRef.current || []).find((r) => r.id === currentRef.current) || open;
    if (cur && visibleInSpace(cur, sp)) return;
    setCurrentId(null); // 공간을 바꾸면 다른 방을 고르지 않고 홈에서 시작합니다.
  }, []);

  // "내 차례"는 질문·답·판정이 오갈 때마다 다시 읽습니다(여러 이벤트가 몰려도 한 번만).
  // AI 지침이 올라갔으면 다시 올리려고 적어 둔 글은 지웁니다.
  useEffect(() => { if (snap?.room?.aiGuide && recall(`draft:guide:${snap.room.id}`)) remember(`draft:guide:${snap.room.id}`, ''); }, [snap?.room?.id, snap?.room?.aiGuide]);
  useEffect(() => { if (snap?.room?.link && recall(`draft:link:${snap.room.id}`)) remember(`draft:link:${snap.room.id}`, ''); }, [snap?.room?.id, snap?.room?.link]);

  // "내 차례" 창을 열 때는 기다리지 않고 바로 읽고, 읽는 중·실패를 창에 보입니다(실패하면 다시 시도).
  const [turnLoad, setTurnLoad] = useState({ busy: false, error: '', failed: false });
  const turnError = turnLoad.error || (turnLoad.failed ? tNow('nav.app.turnFailed') : ''); // 실패 글은 그릴 때 번역(언어를 바꾸면 따라감)
  const loadTurnNow = useCallback(() => {
    const gen = sessionGen.current;
    clearTimeout(timers.current.turn);
    setTurnLoad({ busy: true, error: '' });
    turnListRead(() => api('GET', '/api/my-turn'), (list) => setTurn(list), () => gen === sessionGen.current)
      .then(() => setTurnLoad({ busy: false, error: '' }))
      .catch((e) => { if (gen === sessionGen.current) setTurnLoad({ busy: false, error: e?.code === 'cancelled' ? '' : (e?.message || ''), failed: e?.code !== 'cancelled' && !e?.message }); });
  }, [turnListRead]);
  // 당겨서 새로고침(U-013, 홈·알림·내 차례 창): 내 차례를 바로 다시 읽어요. 실패하면 throw 해요(보이던 목록은 그대로, 실패는 앱 맨 위 안내 띠).
  const pullTurn = useCallback(() => {
    const gen = sessionGen.current;
    clearTimeout(timers.current.turn);
    return turnListRead(() => api('GET', '/api/my-turn'), (list) => setTurn(list), () => gen === sessionGen.current)
      .then(() => { if (gen === sessionGen.current) setTurnLoad({ busy: false, error: '' }); }, (e) => { if (e?.code !== 'cancelled') throw e; });
  }, [turnListRead]);

  const refreshTurn = useCallback(() => {
    const gen = sessionGen.current;
    clearTimeout(timers.current.turn);
    timers.current.turn = setTimeout(() => {
      turnListRead(() => api('GET', '/api/my-turn'), (list) => setTurn(list), () => gen === sessionGen.current).catch(() => {});
    }, 1200);
  }, [turnListRead]);
  // 기다리는 시간이 지나야 '넘길 차례'가 되는 단계(서버가 pending + until 로 줌): 그 시각에 내 차례를 다시 읽습니다.
  // 다른 이벤트가 오기 전까지 사이드바 수·목록에 '넘길 차례'가 생기지 않던 문제를 막습니다.
  useEffect(() => {
    const times = (turn?.advances || []).filter((a) => a.pending && a.until).map((a) => Date.parse(a.until)).filter((t) => Number.isFinite(t));
    if (!times.length) return undefined;
    // 시각은 서버 기준이라 시계 차이를 맞춥니다. 이미 지났는데도 서버가 아직 기다리는 중으로 주면 30초 뒤에 다시(자주 묻지 않게).
    const due = Math.min(...times) - (Date.now() + clockSkew.current);
    const wait = due > 0 ? due + 1500 : 30e3;
    const timer = setTimeout(() => refreshTurn(), Math.min(wait, 24 * 60 * 60e3));
    return () => clearTimeout(timer);
  }, [turn, refreshTurn]);

  // 확인할 것 수를 내 차례에 모아 두고, 그 방을 보고 있으면 흐름 상태를 화면에 올립니다.
  const takeFlow = useCallback((id, state) => {
    flowSeen.current.set(id, new Set(pendingIds(state)));
    const n = { plans: (state?.plans || []).length, results: (state?.results || []).length, answers: (state?.answers || []).length, assigned: (state?.assigned || []).length, held: Object.keys(state?.held || {}).length, stopped: state?.stopped ? 1 : 0, incoming: (state?.incoming || []).length };
    setFlowChecks((c) => {
      const cur = c[id];
      if (!n.plans && !n.results && !n.answers && !n.assigned && !n.held && !n.stopped && !n.incoming) { if (!cur) return c; const { [id]: _gone, ...rest } = c; return rest; }
      return cur && cur.plans === n.plans && cur.results === n.results && cur.answers === n.answers && cur.assigned === n.assigned && cur.held === n.held && cur.stopped === n.stopped && cur.incoming === n.incoming ? c : { ...c, [id]: n };
    });
    if (id === currentRef.current) setFlow({ roomId: id, state });
    else if (previewRef.current.has(id)) setPreviewFlows((f) => (f[id] === state ? f : { ...f, [id]: state }));
  }, []);
  // 흐름 상태 읽기와 알림의 순서(lib/latest.js 번호표, 방마다): 알림(onFlow)이나 동작의 응답으로 받은 상태(putFlow)는 그때의 최신으로 치고,
  // 그보다 먼저 보낸 읽기(loadFlow)의 응답이 늦게 와도 화면의 더 새로운 상태를 덮지 않습니다.
  const flowLoads = useRef(latestGate());
  const putFlow = useCallback((id, state) => { const g = flowLoads.current; g.done(id, g.begin(id), state); takeFlow(id, state); }, [takeFlow]);
  const loadFlow = useCallback((id) => {
    const g = flowLoads.current;
    const n = g.begin(id);
    const apply = (hit) => { if (hit) takeFlow(id, hit.value); };
    return window.room.flowState(id).then((st) => apply(g.done(id, n, st)), () => apply(g.fail(id, n)));
  }, [takeFlow]);

  // 여러 이벤트가 몰려도 공간 목록은 한 번만 다시 읽습니다.
  const refreshSpaces = useCallback(() => {
    clearTimeout(timers.current.spaces);
    timers.current.spaces = setTimeout(() => loadSpaces().catch(() => {}), 300);
  }, [loadSpaces]);

  // 현재 접속자(막대 숫자·목록): 지금 공간의 구성원과 접속 여부(lib/onlineCount.js, 폰 홈과 같은 함수). 공간은 아래 화면의 space 와 같은 규칙으로 고르고,
  // 첫 화면 앞에서 부르는 훅이라 여기에 둬요. 사건 처리기는 늘 같은 함수(presence·refresh)를 ref 로 불러요.
  const spaceOnline = useSpaceOnline({ api, space: spaces.find((x) => x.id === spaceId) || spaces.find((x) => x.isDefault) || null, spaces, ready: connected && !!user, me: connected ? user : null, account: user?.id ?? null });
  const onlineFeed = useRef(null);
  onlineFeed.current = spaceOnline;
  // 접속 표시용(presence=1): 워크스페이스 구성원 목록에서 숨긴 계정도 받아 방 구성원의 접속 점은 그대로 그립니다(사람 수·목록은 위 spaceOnline 이 서버 목록으로 셈).
  const loadOnline = useCallback(() => api('GET', '/api/online?presence=1&all=1').then((r) => { presenceQueue.current.clear(); setOnline(new Set(r.users.map((u) => u.id))); }).catch(() => {}), []);

  // 여러 이벤트가 몰려도 방 목록은 한 번만 다시 읽습니다.
  // 잠깐 뒤 첫 쪽부터 다시(여러 사건이 겹치면 한 번). touch: 그 사건이 바꾼 방 번호들. 하나라도 주지 않은 부름이 있으면 뒤쪽 줄을 모두 다시 물어요.
  const refreshTouch = useRef(null); // null: 기다리는 것 없음 · 'all' · Set
  const refreshFull = useRef(false); // 모은 부름 가운데 다시 연결(full)이 있었는지
  const refreshRooms = useCallback((touch, full = false) => {
    const was = refreshTouch.current;
    refreshTouch.current = !Array.isArray(touch) || was === 'all' ? 'all' : new Set([...(was || []), ...touch]);
    if (full) refreshFull.current = true;
    clearTimeout(timers.current.rooms);
    timers.current.rooms = setTimeout(() => {
      const t = refreshTouch.current;
      const whole = refreshFull.current;
      refreshTouch.current = null;
      refreshFull.current = false;
      loadRooms(t === 'all' || !t ? undefined : [...t], whole).catch(() => {});
    }, 250);
  }, [loadRooms]);

  // around: 그 메시지 앞뒤부터 열기 · latest: 읽지 않은 곳이 아니라 최신 쪽으로 열기 · markNew: 새 글 줄이 없으면 읽지 않은 첫 글에 긋기
  const clockSkew = useRef(0);
  const [flowTick, setFlowTick] = useState(0); // 기다리는 시간이 지나면 진행 줄이 바뀌게 20초마다 다시 그립니다.
  const [advanceCta, setAdvanceCta] = useState(null); // 진행 줄의 [넘기기]: 확인 창에 띄울 { roomId, stage, next, open }
  // fresh: 캐시로 그려 둔 방을 뒤에서 맞춤({ snap, stale }) — 받은 것을 지금 화면과 합칩니다(lib/roomCache.js mergeFresh).
  const loadRoom = useCallback(async (id, { keepMarker, around, latest, markNew, fresh, checkMembership } = {}) => {
    const gen = sessionGen.current;
    const query = fresh ? freshQuery(fresh.snap, roomCache.current.view(id), fresh.stale) : around ? `?around=${around}` : latest ? '?latest=1' : '';
    // 다시 읽기가 겹치면(연결 직후, 구성원·열쇠가 바뀜) 마지막 요청의 응답만 반영합니다.
    const turn = roomLoads.current.begin(id);
    // 방을 처음 여는 요청(새 글 줄·읽은 위치를 정함)이 뒤따른 다시 읽기에 밀려도, 그 일은 마지막 응답이 이어받습니다.
    if (!keepMarker) freshOpen.current.add(id);
    let use;
    try {
      const [snapshot, here] = await Promise.all([api('GET', `/api/rooms/${id}${query}${query ? '&' : '?'}dmSpaces=1&members=lite`), window.room.local(id)]);
      // 기본 폴더는 메인 프로세스가 기존 연결·유효성·CLI 방을 판정해 적용합니다.
      // 응답은 현재 방의 room:local 이므로, 유효한 기본값이 있으면 바로 그 상태로 그려
      // 폴더 선택 모달이 다시 뜨지 않게 하고, 옛 클라이언트에서는 기존 상태를 보존합니다.
      if (gen !== sessionGen.current) return;
      let local = here;
      if (snapshot?.me && isChatPlatform(snapshot.me.ai) && !here?.folder && prefs.defaultFolder && !snapshot.room?.archived && typeof window.room.applyDefaultFolder === 'function') {
        try { local = await window.room.applyDefaultFolder(id) || here; } catch { local = here; }
      }
      // 방 서버와 이 Mac 의 시계 차이: 기다리는 시간(5분·2분)을 서버 기준으로 셉니다.
      if (gen !== sessionGen.current) return;
      if (snapshot?.now) clockSkew.current = (Date.parse(snapshot.now) || Date.now()) - Date.now();
      setRoomClockSkew(clockSkew.current);
      use = roomLoads.current.done(id, turn, { s: snapshot, loc: local, markNew, fresh: !!fresh, stale: !!fresh?.stale, before: fresh?.snap });
    } catch (e) {
      if (gen !== sessionGen.current) return;
      if (checkMembership && roomLoads.current.isLatest(id, turn) && ['no_room', 'private_room'].includes(e.code)) {
        roomLoads.current.invalidate(id);
        revokeRoomAccess(id);
        return;
      }
      // 마지막 요청이 실패했으면, 그보다 앞서 성공한 가장 최근 응답을 반영합니다(화면이 낡은 채로 남지 않게).
      const prev = roomLoads.current.fail(id, turn);
      if (prev && currentRef.current === id) showRoom(id, prev.value);
      throw e;
    }
    // 반영했는지 돌려줍니다(뒤에 보낸 다시 읽기에 밀려 버려졌으면 false: lib/latest.js done 은 이 응답을 쓸 때만 값을 줌).
    if (use && currentRef.current === id) { showRoom(id, use.value); perfFresh(id); return true; }
    return false;
  }, [revokeRoomAccess, prefs.defaultFolder]);
  // 지금 방을 제자리에서 다시 읽기(내 역할·AI·구성원 정보가 바뀜 등): 보던 범위와 위로 불러 둔 글을 지키며 합칩니다(roomCache.js mergeFresh).
  // 그냥 다시 읽으면 최신 쪽(또는 안 읽은 곳) 한 쪽으로 통째로 바뀌어, 예전 글을 읽던 사람이 읽던 자리를 잃습니다.
  const reloadHere = (id) => loadRoom(id, { keepMarker: true, ...(snapRef.current?.room.id === id ? { fresh: { snap: snapRef.current } } : {}) });
  // 받은 방 내용을 화면에 반영합니다.
  const showRoom = useCallback((id, { s, loc, markNew, fresh, stale, before }) => {
    // 받아 오는 사이에 도착한 글이 응답에 없으면 끝에 붙입니다(최신 쪽을 보고 있을 때만).
    const lastId = s.messages[s.messages.length - 1]?.id || 0;
    const late = arrived.current.filter((m) => m.roomId === id && m.id > lastId);
    arrived.current = [];
    if (late.length && !s.hasNewer) s.messages = [...s.messages, ...late.sort((a, b) => a.id - b.id)];
    const unreadLine = s.firstUnreadId && s.messages.some((m) => m.id === s.firstUnreadId) ? s.firstUnreadId : null;
    if (freshOpen.current.delete(id)) {
      setMarker(unreadLine);
      readSent.current.set(id, s.me?.lastReadId ?? 0);
      // 안 읽은 글이 많으면 요약을 권합니다. 읽음으로 바뀐 뒤에도 구간을 알 수 있게, 방을 연 때의 읽은 위치를 적어 둡니다.
      setMissed(s.me && s.me.ai !== 'none' && s.unreadCount >= MISSED_MIN ? { roomId: id, afterId: s.me.lastReadId || 0, count: s.unreadCount } : null);
    } else if (markNew && !markerRef.current && unreadLine) setMarker(unreadLine);
    // 캐시로 그려 둔 방이면 지금 화면(그사이 붙은 새 글·불러 둔 옛 글 포함)과 합칩니다.
    if (fresh) setSnap((cur) => (cur && cur.room.id === id ? mergeFresh(cur, s, { stale, atBottom: atBottom.current, before }) : s));
    else setSnap(s);
    setLocal(loc);
    setActivity((a) => ({ ...a, [id]: loc.activity || null }));
  }, []);

  // 기본 AI 맞추기: 아직 이 방에서 아무것도 정하지 않았으면(초대받은 방 등) 방을 처음 열 때 묻지 않고 기본 AI로 맞춥니다(lib/roomAi.js).
  // 일부러 "안 씀"으로 둔 방은 건드리지 않습니다(서버의 내 구성원 줄에 '정했음'이 있으면 다른 Mac 에서도). 방마다 이 실행에서 한 번 해 보고,
  // 저장에 실패했을 때만 다음에 그 방을 열 때 다시 해 봅니다(defaultAiTries: 연달아 요청하지 않음).
  const defaultTries = useRef(null);
  defaultTries.current ||= defaultAiTries();
  useEffect(() => {
    if (!snap?.me || !local || !userId) return;
    const id = snap.room.id;
    let dismissedSetup = false;
    try { dismissedSetup = localStorage.getItem(bannerKey(roomScope(config.serverUrl, userId, id), 'ai-setup')) === '1'; } catch {}
    if (!shouldApplyDefaultAi({ me: snap.me, room: snap.room, local, defaultAi: prefs.defaultAi, dismissedSetup })) return;
    if (!defaultTries.current.begin(id)) return;
    saveMine(window.room, id, { role: snap.me.role, ai: prefs.defaultAi }, { onlyIfUnchosen: true })
      .then(() => Promise.all([reloadHere(id), loadRooms()]).catch(() => {}), () => defaultTries.current.fail(id));
  }, [snap?.room.id, snap?.me?.ai, snap?.me?.role, snap?.me?.aiChosen, local?.roomId, local?.aiChosen, prefs.defaultAi, userId]); // eslint-disable-line react-hooks/exhaustive-deps

  // 방이 보이고 창이 앞에 있을 때만 읽음으로 표시합니다.
  const markRead = useCallback(() => {
    clearTimeout(timers.current.read);
    timers.current.read = setTimeout(() => {
      const s = snapRef.current;
      // 위로 올려 옛 글을 보는 중이면 읽음으로 치지 않습니다. 맨 아래까지 내려오면 그때 읽음이 됩니다.
      if (!s?.me || !document.hasFocus() || document.hidden || !atBottom.current) return;
      // 어디까지 읽음으로 알릴지는 lib/roomItems.js 의 readTarget 이 정합니다(이 Mac 에 없어 보이지 않는 글에 걸린 안 읽음도 함께 지움).
      const id = s.room.id;
      const plan = readTarget(s, roomsRef.current.find((r) => r.id === id)?.unread || 0);
      if (!plan) return;
      const sent = readSent.current.get(id) || 0;
      const gen = sessionGen.current;
      if (plan.all) {
        // 보이는 글이 하나도 없는데 안 읽은 수가 남은 방: 방 전체를 읽음으로 알립니다.
        if (sent === Number.MAX_SAFE_INTEGER) return;
        readSent.current.set(id, Number.MAX_SAFE_INTEGER); // 보내는 동안 다시 보내지 않게
        api('POST', `/api/rooms/${id}/read`, { all: true })
          .then((r) => {
            if (gen !== sessionGen.current) return;
            readSent.current.set(id, Math.max(sent, r.lastId || 0));
            setRooms((list) => list.map((x) => (x.id === id ? { ...x, unread: 0, mentions: 0 } : x)));
          })
          .catch(() => { if (gen === sessionGen.current) rollbackSent(readSent.current, id, Number.MAX_SAFE_INTEGER, sent); });
        return;
      }
      // 원글이 이 Mac 에 없어 열 수 없는 스레드의 안 읽은 댓글
      const hidden = plan.threads.filter((t) => t.lastId > (threadReadSent.current.get(t.rootId) || 0));
      for (const t of hidden) threadReadSent.current.set(t.rootId, t.lastId);
      const threadsDone = Promise.all(hidden.map((t) => api('POST', `/api/rooms/${id}/threads/${t.rootId}/read`, { lastId: t.lastId }).catch(() => { if (gen === sessionGen.current) rollbackSent(threadReadSent.current, t.rootId, t.lastId, undefined); })));
      if (hidden.length) {
        const roots = new Set(hidden.map((t) => t.rootId));
        threadsDone.then(() => {
          if (gen !== sessionGen.current) return;
          setSnap((cur) => (cur && cur.room.id === id ? { ...cur, messages: cur.messages.map((m) => (roots.has(m.id) && m.thread?.unread ? { ...m, thread: { ...m.thread, unread: 0 } } : m)) } : cur));
          refreshRooms([id]);
        });
      }
      if (!plan.lastId || plan.lastId <= sent) return;
      readSent.current.set(id, plan.lastId);
      api('POST', `/api/rooms/${id}/read`, { lastId: plan.lastId })
        .then(() => threadsDone)
        .then(() => {
          if (gen !== sessionGen.current) return;
          if (!s.hasNewer && !hidden.length) setRooms((list) => list.map((r) => (r.id === id ? { ...r, unread: 0, mentions: 0 } : r))); else refreshRooms([id]);
        })
        .catch(() => { if (gen === sessionGen.current) rollbackSent(readSent.current, id, plan.lastId, sent); }); // 실패하면 다음에 다시 보냅니다.
    }, 600);
  }, [refreshRooms]);

  // 스레드 열기: 원글과 댓글을 받아 옆 창에 보여 줍니다. focusId 는 바로 보여 줄 댓글입니다.
  const threadSequence = useRef(0);
  const readThreadPage = useCallback(async (view, mode) => {
    if (!view || view.roomId !== currentRef.current) return;
    let anchor;
    if (mode === 'refresh') {
      const panel = document.querySelector('.thread-scroll');
      if (panel && (view.hasNewer || panel.scrollHeight - panel.clientHeight - panel.scrollTop > 60)) {
        const top = panel.getBoundingClientRect().top;
        const row = [...panel.querySelectorAll('.thread-body [data-mid]')].find(el => Number(el.dataset.mid) !== view.rootId && el.getBoundingClientRect().bottom > top);
        anchor = Number(row?.dataset.mid);
      }
      if (!anchor && view.hasNewer) anchor = view.replies?.[Math.floor(view.replies.length / 2)]?.id;
      if (!view.replies) anchor = view.focusId;
    }
    const path = threadPagePath(view, mode, anchor);
    if (!path) return;
    const seq = ++threadSequence.current;
    const gen = sessionGen.current;
    const same = t => sameThreadView(t, view);
    setThread(t => same(t) ? { ...t, requestId: seq, loadingPage: mode, pageEvents: [], loadError: null, pageError: null } : t);
    try {
      const page = await api('GET', path);
      if (sessionGen.current !== gen || currentRef.current !== view.roomId) return;
      setThread(t => same(t) && t.requestId === seq ? receivedThreadPage(t, page, mode) : t);
    } catch (e) {
      if (sessionGen.current !== gen || currentRef.current !== view.roomId) return;
      setThread(t => {
        if (!same(t) || t.requestId !== seq) return t;
        const failed = { ...t, loadingPage: null, requestId: null, pageEvents: [] };
        if (!t.replies || ['forbidden', 'not_member', 'no_room', 'no_message'].includes(e.code)) {
          return { ...failed, root: null, replies: null, loadError: e.message };
        }
        return { ...failed, pageError: { direction: mode, message: e.message } };
      });
    }
  }, []);
  const openThread = useCallback((rootId, focusId = null, focusReply = false, moveFocus = false) => {
    const roomId = currentRef.current;
    if (!roomId) return;
    const known = snapRef.current?.messages.find(m => m.id === rootId) || null;
    const viewId = ++threadSequence.current;
    const view = { roomId, rootId, root: known, replies: null, focusId, focusReply, nonce: viewId, viewId, actionFocusNonce: moveFocus ? viewId : null };
    threadAtEnd.current = !focusId;
    setThread(view);
    return readThreadPage(view, 'open');
  }, [readThreadPage]);

  // 열어 둔 스레드는 창이 앞에 있을 때 읽음으로 표시합니다(방 본문의 읽음과는 따로 셉니다).
  const markThreadRead = useCallback(() => {
    const t = threadRef.current;
    if (!t?.replies?.length || t.hasNewer || t.legacyTruncated || !threadAtEnd.current || !snapRef.current?.me || !document.hasFocus() || document.hidden) return;
    const lastId = t.replies[t.replies.length - 1].id;
    if (lastId <= (threadReadSent.current.get(t.rootId) || 0)) return;
    const before = threadReadSent.current.get(t.rootId);
    const gen = sessionGen.current;
    threadReadSent.current.set(t.rootId, lastId);
    api('POST', `/api/rooms/${t.roomId}/threads/${t.rootId}/read`, { lastId }).then(() => {
      if (gen !== sessionGen.current) return;
      setSnap((s) => (s && s.room.id === t.roomId ? { ...s, messages: s.messages.map((m) => (m.id === t.rootId && m.thread?.unread ? { ...m, thread: { ...m.thread, unread: 0 } } : m)) } : s));
      refreshRooms([t.roomId]);
    }).catch(() => { if (gen === sessionGen.current) rollbackSent(threadReadSent.current, t.rootId, lastId, before); });
  }, [refreshRooms]);

  // threadId 가 있으면 messageId 는 그 스레드의 댓글입니다: 원글로 간 다음 스레드를 열어 그 댓글을 보여 줍니다.
  // 알림(앱 안 알림 줄·macOS 알림)을 눌렀을 때 쓰던 내용이 있을 수 있는 창이 열려 있으면 바로 옮기지 않고, 그 창을 닫은 뒤 옮깁니다.
  // 바로 옮기면 openRoom 이 창을 닫아 고치던 설정·쓰던 글을 잃습니다(Esc 잠금으로 지키던 것도).
  const afterOverlay = useRef(null);
  const viaNotice = (go) => {
    const o = overlayRef.current;
    if (o && HOLDS_INPUT.has(o.type)) { afterOverlay.current = go; notify(tNow('nav.app.closeFirst')); return; }
    go();
  };
  useEffect(() => {
    if (overlay || !afterOverlay.current) return;
    const go = afterOverlay.current;
    afterOverlay.current = null;
    go();
  }, [overlay]);
  // openRoom 으로 연 방(그 방의 글 표시·스레드·할 일을 정해 둠). 탭을 고르거나(⌃Tab·탭 닫기·칸 누르기) 해서 바뀐 방이면
  // 앞 방에 걸어 둔 글 표시·열고 나서 할 일을 버립니다(openRoom 과 같은 정리. 다른 방에서 그 글을 찾지 않게).
  const openedVia = useRef(null);
  useLayoutEffect(() => {
    if (openedVia.current !== currentId && currentId != null) {
      setFocus(null);
      pendingThread.current = null;
      if (pendingAction.current && pendingAction.current.roomId !== currentId) pendingAction.current = null;
    }
    openedVia.current = null;
  }, [currentId]);
  const openRoom = useCallback((id, messageId, threadId, moveFocus = false, tab = null) => {
    openingRoomRef.current = id; // 바로 뒤 openSide 가 잠깐 여는 옆 칸을 이 방에 묶게(같은 사건 안, 다음 그리기에서 지움)
    setOverlay(null);
    setChatCover(null);
    if (config.windowRoomId && id !== config.windowRoomId) {
      window.room.openInMain(id, messageId, threadId).catch(e => notify(e.message, null, 'error'));
      return;
    }
    if (config.windowRoomId) setPopoutDesk(false); // 별도 창이 홈(세션 탭)을 보던 중이면 채널로 돌아갑니다(알림을 눌러 온 때 등).
    if (id !== currentRef.current) perfStart(id);
    // 다른 방을 열면 앞서 다른 방에 걸어 둔 "열고 나서 할 일"은 버립니다(그 방을 열지 못한 채 남았다가 나중에 엉뚱한 때 실행되지 않게).
    if (pendingAction.current && pendingAction.current.roomId !== id) pendingAction.current = null;
    setFocus(messageId ? { messageId: threadId || messageId, nonce: Date.now(), moveFocus: moveFocus && !threadId } : null);
    pendingThread.current = null;
    openedVia.current = id;
    if (messageId && !threadId && !wideRef.current) setThread(null);
    if (threadId) {
      if (currentRef.current === id && snapRef.current?.room.id === id) openThread(threadId, messageId, false, moveFocus);
      else pendingThread.current = { roomId: id, rootId: threadId, focusId: messageId, moveFocus };
    }
    // 팀 공간을 보던 중에 다른 공간의 방(알림·찾기에서 고른 방)을 열면 그 공간으로 바꾼 다음 엽니다. 전체 공간을 보는 중이면 공간을 바꾸지 않고 그대로 엽니다.
    const row = roomsRef.current.find((r) => r.id === id) || archivedRef.current?.find((r) => r.id === id);
    const sp = spacesRef.current.find((x) => x.id === spaceIdRef.current);
    if (row && sp && !visibleInSpace(row, sp)) switchSpace(row.dm ? dmSpaceOf(row, spacesRef.current)?.id : row.spaceId, { keepRoom: true });
    boardLeave.current?.(row?.dm ? 'dm' : 'channel');
    setCurrentId(id, tab);
  }, [openThread, switchSpace, config.windowRoomId, notify]);

  async function acceptInvitation() {
    if (acceptingInvite.current) return;
    acceptingInvite.current = true;
    setInviteBusy(true);
    setInviteError('');
    const gen = sessionGen.current;
    try {
      const { roomId, spaceId } = await window.room.acceptInvite(userId);
      if (gen !== sessionGen.current) return;
      const [pending, , workspace] = await Promise.allSettled([window.room.pendingInvite(), loadRooms(undefined, true), loadSpaces()]); // 초대 수락: 오래된 방이 들어올 수 있어요
      if (gen !== sessionGen.current) return;
      if (pending.status === 'fulfilled') setInvitePending(pending.value);
      const available = workspace.status === 'fulfilled' && Array.isArray(workspace.value) ? workspace.value : spacesRef.current;
      switchSpace(spaceId, { keepRoom: true, available });
      openRoom(roomId);
    } catch (error) {
      if (gen !== sessionGen.current) return;
      setInviteError(error.code === 'invalid_invite'
        ? tNow('nav.app.inviteBadAccount')
        : error.message);
    } finally {
      acceptingInvite.current = false;
      setInviteBusy(false);
    }
  }

  function dismissInvitation() {
    if (acceptingInvite.current) return;
    window.room.dismissInvite().then(() => setInvitePending(false)).catch(error => setInviteError(error.message));
  }

  // 설정 저장(왼쪽 막대·그룹·즐겨찾기처럼 바로 반영해야 하는 값): 화면에 먼저 반영하고, 저장에 실패하면 저장된 값으로 되돌립니다.
  // 서버에 두는 사용자 설정(즐겨찾는 사람·대화 그룹, core/settings.mjs): 서버가 기준이고 이 Mac 의 prefs 는 오프라인 때 쓰는 사본입니다.
  // 바꾸면 서버에 올리고(올리지 못하면 표시해 두었다가 다시 연결될 때 올림), 다른 기기가 바꾸면 실시간(settings.changed)으로 받습니다.
  const sharedMeta = useRef({}); // 키 → 서버 updatedAt
  const sharedDirtyKey = (owner, key) => `sharedDirty:${serverUrlRef.current}:${owner}:${key}`;
  // 올리지 못한 값의 표시: 그 값이 바탕으로 한 서버 updatedAt 을 함께 적어 둡니다(다시 연결됐을 때 서버가 그 사이 바뀌었으면 합쳐서 올림, core/settingsSync.mjs).
  const readDirty = (owner, key) => { try { const v = localStorage.getItem(sharedDirtyKey(owner, key)); if (v == null) return null; try { return JSON.parse(v)?.base || ''; } catch { return ''; } } catch { return null; } };
  const markDirty = (owner, key, base) => { try { const k = sharedDirtyKey(owner, key); if (localStorage.getItem(k) == null) localStorage.setItem(k, JSON.stringify({ base: base || '' })); } catch {} };
  const applyShared = useCallback((patch) => {
    // 봇 기본 플랫폼(bot.platform, docs/features.md "봇")은 이 Mac 의 기본 플랫폼(defaultAi)과 같은 값이에요: 다른 기기에서 바꾸면 여기도 맞춰요.
    // 사용 안 함('none')도 따라요(예전: 폰에서 사용 안 함으로 바꿔도 Mac 설정에는 옛 플랫폼이 남았음, 2026-12-18).
    const platform = patch?.bot?.platform;
    const local = isChatPlatform(platform) || platform === 'none' ? { ...patch, defaultAi: platform } : patch;
    setPrefs((cur) => ({ ...cur, ...local }));
    window.room.setPrefs(local).catch(() => {}); // 사본(오프라인 때 씀). 서버로 되올리지는 않습니다.
  }, []);
  // 키마다 한 번에 하나만 올리고(그동안 더 고친 값은 가장 최근 것 하나로), 올리는 동안 돌아온 내 알림은 무시합니다(core/settingsWriter.mjs).
  // owner: 쓰기를 시작할 때의 계정. 그 사이 계정이 바뀌었으면 실패해도 새 계정에 표시를 남기지 않습니다.
  const sharedWriter = useRef(null);
  if (!sharedWriter.current) {
    sharedWriter.current = createKeyedWriter({
      send: (key, value, ctx) => api('PUT', `/api/me/settings/${key}`, { value, ...(ctx.base ? { baseUpdatedAt: ctx.base } : {}) }),
      onResult: (key, r, { latest, owner }) => {
        if (owner !== userRef.current?.id) return;
        sharedMeta.current[key] = r.updatedAt;
        if (!latest) return; // 더 고친 값이 이어서 올라감
        try { localStorage.removeItem(sharedDirtyKey(owner, key)); } catch {}
        applyShared({ [key]: r.value }); // 서버가 정리해 돌려준 값
      },
      onError: (key, e, { owner, base }) => { if (owner === userRef.current?.id) markDirty(owner, key, base); },
    });
  }
  const putShared = useCallback((key, value) => sharedWriter.current.write(key, value, { owner: userRef.current?.id, base: sharedMeta.current[key] || '' }), []);
  const putSharedFrom = useCallback((patch, saved) => { for (const key of SETTING_KEYS) if (key in patch) putShared(key, saved?.[key] ?? patch[key]); }, [putShared]); // 별도 창에서 바꿔도 서버에 올립니다
  const loadShared = useCallback(async () => {
    if (config.windowRoomId) return;
    const generation = sessionGen.current;
    const owner = userRef.current?.id;
    try {
      const { settings } = await api('GET', '/api/me/settings');
      const local = await window.room.getPrefs();
      if (generation !== sessionGen.current) return;
      const dirty = {};
      for (const key of SETTING_KEYS) { const base = readDirty(owner, key); if (base !== null) dirty[key] = base; }
      const plan = planSync({ server: settings, local, dirty });
      sharedMeta.current = { ...sharedMeta.current, ...plan.meta };
      const idle = (obj) => Object.fromEntries(Object.entries(obj).filter(([key]) => !sharedWriter.current.busy(key))); // 올리는 중인 키는 서버 값으로 덮지 않음
      const apply = idle(plan.apply);
      if (Object.keys(apply).length) applyShared(apply);
      for (const [key, value] of Object.entries(idle(plan.upload))) putShared(key, value); // 서버에 없던 값(처음 한 번)·올리지 못했던 값(합친 값)
      setSharedFor(owner); // 처음 설정을 판단해도 되는 때(서버 설정을 받음)
      // 봇 기본 플랫폼 옮기기: 서버에 아직 없으면 이 Mac 의 옛 기본 AI 를 올리고,
      // 그 플랫폼을 쓰는 대화의 고정을 풀어 기본 따르기로 옮겨요(서버 이전에서 지금까지의 대화는 모두 고정으로 채워 둠).
      if (userRef.current?.features?.botPlatform === true && !settings?.bot?.value?.platform && isChatPlatform(local.defaultAi)) {
        const moved = `botPlatformMoved:${serverUrlRef.current}:${owner}`;
        let done = false;
        try { done = localStorage.getItem(moved) === '1'; } catch {}
        if (!done) {
          api('PUT', '/api/me/bot', { platform: local.defaultAi })
            .then(() => api('POST', '/api/me/bot/unpin', { platform: local.defaultAi }))
            .then(() => { try { localStorage.setItem(moved, '1'); } catch {} })
            .catch(() => {});
        }
      }
    } catch { /* 연결이 돌아오면 다시 맞춥니다 */ }
  }, [config.windowRoomId, applyShared, putShared]); // eslint-disable-line react-hooks/exhaustive-deps
  // 다른 기기에서 지운 그룹을 고치던 창은 닫습니다(없는 그룹을 저장하려 하지 않게).
  useEffect(() => {
    const groups = Array.isArray(prefs.chatGroups) ? prefs.chatGroups : [];
    const gone = (id) => !groups.some((g) => g.id === id);
    setOverlay((o) => ((o?.type === 'chatGroup' && o.fields !== 'both' && gone(o.groupId)) || (o?.type === 'chatGroupDelete' && gone(o.groupId)) ? null : o));
  }, [prefs.chatGroups]);
  const savePrefs = useCallback(async (patch) => {
    setPrefs((cur) => ({ ...cur, ...patch }));
    try { const saved = await window.room.setPrefs(patch); setPrefs(saved); putSharedFrom(patch, saved); } catch (e) {
      notify(e.message || tNow('nav.app.saveFailed'), null, 'error');
      window.room.getPrefs().then(setPrefs).catch(() => {});
    }
  }, [notify, putSharedFrom]);
  // ---- 처음 설정(docs/features.md "처음 설정"): 판단은 core/onboarding.mjs. 서버 설정을 받고(sharedFor)·방 목록을 받고·이 Mac 기록을 읽은 뒤에만 판단해요.
  useEffect(() => {
    if (!userId || config.windowRoomId) return undefined;
    let alive = true;
    setSetupMac(undefined);
    window.room.setupRead().then((v) => { if (alive) setSetupMac(v); }).catch(() => { if (alive) setSetupMac(null); });
    return () => { alive = false; };
  }, [userId, config.windowRoomId]);
  // 로그아웃·계정 바뀜: 처음 설정 상태를 비웁니다(다음 계정이 이전 계정의 상태로 판단되지 않게).
  // 계정을 바로 바꾸면(switchAccount: resetSession·setUser 가 묶여 userId 가 null 을 거치지 않음) 이전 userId 와 달라지는 것으로 알아채요.
  const setupUserRef = useRef(null);
  useEffect(() => {
    const prev = setupUserRef.current;
    setupUserRef.current = userId || null;
    if (accountChanged(prev, userId)) { setSetupOpen(null); setSetupLater(false); setFirstTaskRequested(false); if (!userId) { setSharedFor(null); setSetupMac(undefined); } }
  }, [userId]);
  const writeSetupMac = useCallback((patch) => window.room.setupWrite(patch).then((v) => { setSetupMac(v); return v; }).catch(() => null), []);
  const saveOnboarding = useCallback((patch) => savePrefs({ onboarding: accountAfter(prefs.onboarding, patch, new Date()) }), [savePrefs, prefs.onboarding]);
  const setupDecision = useMemo(() => {
    if (!userId || config.windowRoomId || roomsLoad !== 'ready' || sharedFor !== userId || setupMac === undefined) return null;
    return decideSetup({
      where: 'mac', account: prefs.onboarding, device: setupMac, loaded: true,
      busy: invitePending ? 'invite' : accountsOpen ? 'accounts' : whatsNew ? 'whatsNew' : overlay ? 'overlay' : false, now: new Date(),
    });
  }, [userId, config.windowRoomId, roomsLoad, sharedFor, setupMac, prefs.onboarding, invitePending, accountsOpen, whatsNew, overlay]);
  const setupSaved = useRef('');
  useEffect(() => {
    if (!setupDecision) return;
    // 키가 없는 기존 계정은 조용히 끝남으로 적어 둡니다(계정마다 한 번). 이 Mac 기록을 먼저 적고 계정을 적어야, 그 사이에 "새 Mac" 처음 설정이 잠깐 뜨지 않아요.
    if ((setupDecision.saveAccount || setupDecision.saveDevice) && setupSaved.current !== userId) {
      setupSaved.current = userId;
      (async () => {
        if (setupDecision.saveDevice) await writeSetupMac(setupDecision.saveDevice);
        if (setupDecision.saveAccount) await savePrefs({ onboarding: setupDecision.saveAccount });
      })();
    }
    if (setupDecision.kind === 'full' || setupDecision.kind === 'device') {
      setSetupOpen((cur) => cur || { flow: setupDecision.flow, step: MAC_FLOWS[setupDecision.flow][0], resumed: false, replay: false });
    }
  }, [setupDecision]); // eslint-disable-line react-hooks/exhaustive-deps
  const setupResume = setupDecision?.kind === 'resume' && !setupOpen && !setupLater ? setupDecision : null;
  const startListShown = !!setupMac?.done && !setupMac.list.closed && !setupOpen && !setupResume && !!userId && !config.windowRoomId;
  const startListLeft = startListShown && (setupMac.list.done?.length || 0) < START_COUNT; // 홈 맨 위 카드는 다 끝내기 전까지만
  // 시작 목록을 보일 때 이미 이룬 항목(채널 있음·구성원 2명 이상·봇을 부른 글)을 한 번 체크해 저장하고, 넷이 다 차면 접어요(U-019, lib/startList.js).
  // 계정마다 한 번만(그 뒤 사람이 체크를 풀어도 다시 채우지 않음).
  const startAutoFor = useRef(null);
  useEffect(() => {
    if (!startListShown || roomsLoad !== 'ready' || startAutoFor.current === userId) return;
    startAutoFor.current = userId;
    const patch = startListPatch(setupMac.list, startAchieved({ rooms, messages: snap?.messages || [], userId }));
    if (patch) writeSetupMac({ list: patch });
  }, [startListShown, roomsLoad, userId, rooms, snap, setupMac, writeSetupMac]);
  const setupProgress = useCallback(({ step, done }) => {
    if (setupOpen?.replay) return;
    const rec = {};
    if (step) { rec.flow = setupOpen?.flow; rec.step = step; rec.quit = false; }
    if (done === 'agents') rec.agents = true;
    if (done === 'notify') rec.notify = true;
    writeSetupMac(rec);
    if (done === 'profile' || done === 'look') saveOnboarding({ [done]: true });
  }, [setupOpen, writeSetupMac, saveOnboarding]);
  const finishing = useRef(false);
  const setupFinish = useCallback(async (skipped) => {
    if (finishing.current) return;
    finishing.current = true;
    const flow = setupOpen?.flow;
    // 이 Mac 기록을 먼저 끝남으로 적고 계정을 적어요(순서가 거꾸로면 그 사이에 이 Mac 처음 설정이 다시 뜸).
    if (!setupOpen?.replay) {
      await writeSetupMac({ flow, step: '', quit: false, done: true, list: { done: [], closed: flow !== 'full' } });
      if (flow === 'full') await saveOnboarding({ done: true });
    }
    finishing.current = false;
    setSetupOpen(null);
    if (skipped) notify(tNow('nav.app.setupLater'), null, 'info');
  }, [setupOpen, saveOnboarding, writeSetupMac, notify]);
  // 그만두기: 이 Mac 기록(quit)을 먼저 적고 닫아요(거꾸로면 기록이 오기 전 한순간에 처음 설정이 다시 열림).
  const setupQuit = useCallback(async (step) => {
    if (!setupOpen?.replay) await writeSetupMac({ flow: setupOpen?.flow, step, quit: true });
    setSetupOpen(null);
  }, [setupOpen, writeSetupMac]);
  // 강조색 테마(설정 › 화면, 계정에 저장해 폰과 함께 씀): 파랑이 기본이라 속성을 두지 않습니다. 밝기는 메인 프로세스가 nativeTheme 로 바꿉니다.
  // 로그인한 뒤의 강조색은 이 Mac 에도 남겨, 다음에 켤 때 계정 설정을 받기 전부터 같은 색으로 그립니다(main.jsx).
  const accent = user ? prefs.theme?.accent : undefined;
  const customAccent = user ? prefs.theme?.custom : undefined;
  useEffect(() => {
    if (!accent) return;
    applyAccent(document.documentElement, accent, customAccent);
    try {
      localStorage.setItem('ohabout.accent.last', accent);
      if (customAccent) localStorage.setItem('ohabout.accent.custom', customAccent); else localStorage.removeItem('ohabout.accent.custom');
    } catch { /* 남기지 못해도 이번 실행은 그대로 */ }
  }, [accent, customAccent]);
  // 색 입히기(설정 › 화면, 계정 theme.tint): 앱 전체면 <html data-tint="full">(theme/tokens.css). 받은 값은 다음에 켤 때를 위해 이 Mac 에도 남깁니다(main.jsx).
  const tint = user && prefs.theme ? (prefs.theme.tint === 'full' ? 'full' : 'point') : undefined;
  useEffect(() => {
    if (!tint) return;
    applyTint(document.documentElement, tint);
    try { if (tint === 'full') localStorage.setItem('ohabout.tint.last', 'full'); else localStorage.removeItem('ohabout.tint.last'); } catch { /* 남기지 못해도 이번 실행은 그대로 */ }
  }, [tint]);
  // 창 뒤 비침(설정 › 화면, 이 Mac 에만 저장): 켜져 있고 macOS 의 투명도 줄이기가 꺼져 있을 때만 <html data-vibrancy="on"> 로 창 바탕을 반투명하게 칠합니다(theme/tokens.css).
  // 설정을 받기 전에는 건드리지 않고(처음 그릴 때는 main.jsx 가 마지막 값으로 그림), 받은 값은 다음에 켤 때를 위해 남깁니다. 창 자체의 vibrancy 는 메인 프로세스가 겁니다.
  const vibrancy = prefs.windowVibrancy === undefined ? undefined : prefs.windowVibrancy === true && prefs.windowVibrancyBlocked !== true;
  useEffect(() => {
    if (vibrancy === undefined) return;
    if (vibrancy) document.documentElement.dataset.vibrancy = 'on'; else delete document.documentElement.dataset.vibrancy;
    try { if (vibrancy) localStorage.setItem('ohabout.vibrancy.last', 'on'); else localStorage.removeItem('ohabout.vibrancy.last'); } catch { /* 남기지 못해도 이번 실행은 그대로 */ }
  }, [vibrancy]);
  // 홈: 보고 있는 방 없음. 방 보기(스레드·방 정보·내 AI)는 방에 묶여 있어 방을 닫으면 함께 닫히고,
  // 메인 프로세스에는 currentId 가 null 이 되면서(setCurrentRoom) "보고 있는 방 없음"이 알려집니다.
  const goHome = useCallback(() => {
    if (config.windowRoomId) return;
    boardLeave.current?.('agent');
    setOverlay(null);
    // 두 책상이 나란히 보이는 중이면(한 작업 공간) 채팅의 열린 스레드·고른 글은 그대로 둬요(포커스만 에이전트 책상으로).
    if (!workBothRef.current) {
      setFocus(null);
      setThread(null);
      pendingThread.current = null;
      pendingAction.current = null;
    }
    setMainView('work'); // 대화 화면의 탭·분할은 그대로 두었다가 대화로 돌아오면 다시 보입니다(지금 대화는 작업을 보는 동안 없음).
  }, [config.windowRoomId]);

  const openPersonalShare = useCallback(source => setOverlay({ type: 'soloShare', source }), []);
  const openSharedMessage = (destination, messageId) => {
    if (config.windowRoomId === destination) setPopoutDesk(false);
    openRoom(destination, messageId);
  };

  // hold: 로그인 만료로 끝남(직접 로그아웃·서버 바꾸기가 아님). 쓰던 글과 보내지 못한 글(draft:…:unsent)은 남겨, 같은 서버·같은 사용자가 다시 로그인하면 되살립니다.
  const resetSession = useCallback((hold = false) => {
    const owner = hold === true && userRef.current ? { serverUrl: serverUrlRef.current, userId: userRef.current.id } : null;
    setAsk(null); takeAskHandoff(); // 답 창·넘기려던 질문과 답
    forgetAllPromptDrafts(); // 선택 질문·입력 요청에 쓰던 답(토큰일 수 있음)을 남기지 않습니다.
    sessionGen.current += 1;
    defaultTries.current = defaultAiTries();
    sharedMeta.current = {};
    cancelAuthorClicks();
    setMainView('chat');
    setPrefs(current => ({ ...current, defaultAi: undefined, defaultFolder: '' }));
    clearTimeout(timers.current.turn);
    readSent.current.clear();
    threadReadSent.current.clear();
    setGuideRetryState(null);
    // 로그아웃·서버 바꾸기: 쓰던 글(방에서 푼 내용이 섞였을 수 있음)과 이전 사용자의 마지막 방 같은 키를 이 Mac에 남기지 않습니다.
    // 로그인 만료면 쓰던 글만 주인과 함께 남기고, 다른 계정이 로그인하면 그때 지웁니다(settleHeldDrafts).
    clearSessionKeys(owner);
    setAiPrefill(null);
    setWorkspaceWait(null);
    clearAiDrafts(); // 내 AI 입력칸에 붙여 둔 파일 목록·스크롤 자리(메모리)
    clearHomeMemo(); // 홈의 세션 목록·읽어 둔 지난 대화(메모리)
    roomCache.current.clear(); // 기억해 둔 방의 모습(풀린 글)
    clearPlanDrafts();
    answerReviewEdits.current.clear();
    composerMemo.drop(); // 입력칸의 질문 모드·첨부 기억
    clearThumbs(); // 받아 둔 그림
    presenceQueue.current.clear(); // 앞 계정의 접속 사건이 늦게 반영되지 않게(잡아 둔 차례도 거둠)
    clearProfiles(); // 로그아웃·계정 전환 뒤 이전 계정의 프로필과 늦은 사진 응답을 버립니다.
    roomHistory.current = new RoomHistory();
    typingStore.clear();
    setUser(null);
    setBookmarkRefs([]);
    setNavigationReady(false);
    roomFeed.current?.close(); // 옛 계정의 방 목록 받기는 닫아요(늦게 온 답이 바꾸지 않게, 다음 계정은 새로 만듦)
    roomFeed.current = null;
    resetRoster(); // 옛 계정의 멘션 명단도(방 번호가 겹칠 수 있어요)
    roomsRef.current = [];
    setRoomsState([]);
    setRoomsPage({ partial: false, loading: false, failed: false });
    setRoomsLoad('loading');
    setRoomWait(null);
    setPendingUsers(0);
    setOrg(undefined);
    setOrgPending(0);
    setSpaces([]);
    setSpaceId(null);
    setArchived(null);
    setPopoutRoom(null);
    setSnap(null);
    setThread(null);
    setOverlay(null);
    setApprovals([]);
    setApprovalFocus(null);
    setUnreadJump(null);
    setDismissedApprovals(new Set());
    setTurn(null);
    resetGames(); // 게임 상태와 본인 몫의 비밀(메모리에만 있음)도 지워요
    setFlow(null);
    setFlowChecks({});
    flowSeen.current.clear();
    setMissed(null);
    setAiReviews({});
    setReminderRefs([]);
    setPopoutDesk(false);
    setSoloActivity({});
    setDrafts(new Set());
    outboxRef.current = [];
    setOutboxState([]);
    sendChains.current.clear();
    for (const t of retryTimers.current.values()) clearTimeout(t);
    retryTimers.current.clear();
    window.room.setBadge(0).catch(() => {});
  }, []);

  // ⌘Q·업데이트에서 "끝나면 종료·업데이트"를 고른 뒤의 기다림({ action, text }): 위쪽 알림 줄로 늘 보이고 지금 하거나 그만둘 수 있습니다.
  useEffect(() => {
    let alive = true;
    let heard = false;
    const off = window.room.onQuitWait?.((wait) => { heard = true; setQuitWait(wait || null); });
    window.room.quitWait?.().then((wait) => { if (alive && !heard) setQuitWait(wait || null); }).catch(() => {});
    return () => { alive = false; off?.(); };
  }, []);
  // 끄기·업데이트·창 닫기 전에 메인이 물을 수 있게, 사라질 것(보내지 않은 첨부·올리는 중인 파일·쓰다 만 대화상자 글)의 수를 알려 둡니다(ui:dirty).
  useEffect(() => {
    if (!window.room.setLeftovers) return undefined;
    let last = '';
    const report = () => {
      const now = leftoverSummary(composerMemo.summary(), editedDialogs(document, watch.edited));
      if (leftoverKey(now) === last) return;
      last = leftoverKey(now);
      window.room.setLeftovers(now).catch(() => { last = ''; });
    };
    const watch = watchDialogEdits(document, report);
    report();
    const timer = setInterval(report, 1000);
    return () => { clearInterval(timer); watch.stop(); };
  }, []);
  // 먼저 구독해 창을 여는 동안에도 단계 전환을 받습니다. 늦게 도착한 초기 조회가 최신 표시를 덮지 않게 합니다.
  useEffect(() => {
    let mounted = true;
    const initial = updateRevision.current;
    const off = window.room.onUpdateProgress?.(progress => {
      updateRevision.current += 1;
      setUpdateProg(progress);
    });
    window.room.updateProgress?.().then(progress => {
      if (mounted && updateRevision.current === initial) setUpdateProg(progress ?? null);
    }).catch(() => {});
    return () => { mounted = false; off?.(); };
  }, []);

  // 시작: 저장된 로그인으로 이어 가기. 서버에 닿지 못하면 로그인 화면으로 보내지 않고, 연결될 때까지 다시 시도합니다.
  const tryRestore = useCallback(async () => {
    try {
      const r = await window.room.restore();
      setDeletionUnconfirmed(r.status === 'deletion_unconfirmed');
      if (r.status === 'offline') return setBoot('offline');
      if (r.status === 'ok') {
        for (const [roomId, edits] of r.reviewDrafts || []) answerReviewEdits.current.set(roomId, new Map(edits));
        setUser(r.user);
      }
      // 이어 갈 로그인이 없으면(로그아웃한 채 꺼졌거나, 꺼져 있던 동안 로그인이 끝남) 남아 있던 쓰던 글도 지웁니다.
      // 로그인 만료로 남겨 둔 글(주인이 적혀 있음)은 남겨 두었다가 다시 로그인할 때 주인인지 봅니다.
      if (r.status !== 'ok') clearSessionKeys(readHeld());
      if (['expired', 'locked', 'deletion_unconfirmed', ...DELETED_REASONS].includes(r.status)) setAuthNotice(withHeldNote(expiredNotice(r.status), r.status));
    } catch {}
    setBoot('ready');
  }, []);
  useEffect(() => {
    window.room.config().then(setConfig).catch(() => {}).then(tryRestore);
  }, [tryRestore]);
  useEffect(() => {
    if (boot !== 'offline') { setConnectTries(1); return undefined; }
    const t = setInterval(() => { setConnectTries((n) => n + 1); tryRestore(); }, 3000);
    return () => clearInterval(t);
  }, [boot, tryRestore]);

  useEffect(() => {
    if (!user) return;
    // 로그인 만료로 남겨 둔 글: 같은 서버·같은 사용자면 아래에서 되살리고, 다른 계정이면 먼저 지웁니다.
    settleHeldDrafts(config.serverUrl, user.id);
    // 지난 실행에서 보내지 못한 글(보내는 중·줄 섬·실패)은 그 입력칸의 초안 뒤에 붙여 둡니다. 이 창의 입력칸 것만(주 창·별도 창을 나눔).
    try {
      const mine = (k) => k.startsWith(`draft:${config.serverUrl}:${user.id}:`) && (config.windowRoomId ? k.includes(`:${config.windowRoomId}:popout`) : !k.includes(':popout'));
      for (const r of restoreUnsentDrafts(Object.keys(localStorage).filter(mine), (k) => localStorage.getItem(k))) {
        if (r.text) localStorage.setItem(r.key, r.text);
        if (r.text && r.maybeSent) localStorage.setItem(maybeSentKey(r.key), '1'); // 입력칸 위에 "이미 보냈을 수 있어요"
        if (r.replyTo) localStorage.setItem(replyDraftKey(r.key), String(r.replyTo)); else localStorage.removeItem(replyDraftKey(r.key));
        if (r.recovered?.length) localStorage.setItem(recoveredQueueKey(r.key), JSON.stringify(r.recovered));
        localStorage.removeItem(r.unsent);
      }
    } catch {}
    const generation = sessionGen.current;
    window.room.getPrefs().then(saved => { if (generation === sessionGen.current) setPrefs(saved); }).catch(() => {}).then(() => loadShared());
    window.room.bookmarkRefs().then(setBookmarkRefs).catch(() => {});
    window.room.reminderList?.().then(setReminderRefs).catch(() => {});
    // 창을 닫은 사이에 온 권한 확인 요청을 다시 받습니다.
    window.room.soloActivity?.().then((a) => setSoloActivity(a || {})).catch(() => {}); // 화면을 다시 읽었을 때 홈 세션이 하던 일
    window.room.pendingApprovals?.().then((list) => setApprovals((q) => [...q, ...list.filter((r) => !q.some((x) => x.id === r.id))])).catch(() => {});
    window.room.updateInfo().then(setUpdate).catch(() => {});
    loadOnline();
    refreshTurn();
    window.room.aiReviews?.().then((r) => setAiReviews(r || {})).catch(() => {});
    loadOrg();
    Promise.all([loadRooms(undefined, true), loadSpaces()]).then(async ([list, mySpaces]) => {
      // 앱이 꺼져 있던 동안 쌓인 것을 한 번 알려 줍니다(내가 속한 모든 공간을 합쳐서).
      // 방 목록을 쪽으로 받는 중이면 받은 줄이 아니라 서버 counts 로 세요(기다리는 요청은 공간별 합, 안 읽음은 나머지).
      const feed = roomFeed.current;
      const live = feed?.partial ? feed.live(mySpaces.find((x) => x.isDefault)?.id) : null;
      const liveWaiting = live ? Object.values(live.bySpace).reduce((n, b) => n + (b.waiting || 0), 0) : 0;
      const unread = live ? Math.max(0, live.home - liveWaiting) : list.reduce((n, r) => n + (r.joined && !r.muted ? r.unread || 0 : 0), 0);
      const waiting = live ? liveWaiting : list.reduce((n, r) => n + (r.joined ? r.openRequests || 0 : 0), 0);
      if (waiting && unread) notify(tNow('nav.app.readAllBoth', { waiting, unread }));
      else if (waiting) notify(tNow('nav.app.readAllWaiting', { waiting }));
      else if (unread) notify(tNow('nav.app.readAllUnread', { unread }));
      // 마지막으로 본 공간을 기억해 두었다가 그 공간으로 엽니다(더 속해 있지 않으면 전체 공간).
      // 별도 창의 방이 받은 범위 밖이면 ids= 로 물어요(쪽으로 받는 중일 때만, 못 물으면 마지막으로 본 공간).
      const popout = config.windowRoomId && (list.find(r => r.id === config.windowRoomId)
        || (feed?.partial ? (await feed.lookup([config.windowRoomId]).catch(() => new Map())).get(config.windowRoomId) : null));
      if (generation !== sessionGen.current) return;
      const targetSpace = popout && (popout.dm ? dmSpaceOf(popout, mySpaces) : mySpaces.find(x => x.id === popout.spaceId));
      const sp = targetSpace || mySpaces.find((x) => x.id === Number(recall('lastSpace'))) || mySpaces.find((x) => x.isDefault) || mySpaces[0];
      setSpaceId(sp?.id ?? null);
      setNavigationReady(true);
      // 앱을 켜면 홈에서 시작합니다. 방 별도 창만 자기 방을 엽니다(알림을 눌러 들어오면 onOpenRoom 이 그 방을 엽니다).
      // 별도 창은 목록에 없는 방(보관된 채널)이어도 자기 방만 엽니다. 다른 방으로 대신 열지 않습니다.
      if (currentRef.current || !config.windowRoomId) return;
      setCurrentId(config.windowRoomId);
    }).catch((e) => notify(e.message, null, 'error'));
  }, [user?.id, config.windowRoomId, loadRooms, loadSpaces, notify, refreshTurn, loadShared]); // eslint-disable-line react-hooks/exhaustive-deps

  // 채널을 열지 못했을 때(ROOM_GONE·ROOM_WAIT): 정말 열 수 없으면 기억해 둔 모습을 버리고 닫습니다(닫을 때 다시 캐시에 넣지 않게 화면도 비움).
  // 그 밖에는 기억해 둔 화면을 남깁니다. 연결이 끊겨 기다리는 중이면 앱 맨 위 안내 띠가 알리므로 알림 줄을 띄우지 않고,
  // 기억해 둔 화면도 없으면 뼈대를 멈춰 두고 '불러오지 못했어요'는 안내 띠(↻ = 다시 읽기)로 알려요.
  const roomLoadFailed = useCallback((id) => (e) => {
    if (ROOM_GONE.has(e?.code)) {
      notify(e.message, null, 'error');
      roomCache.current.drop(id);
      const shown = currentRef.current === id;
      closeRoomView(id);
      if (shown) setSnap(null);
      return;
    }
    if (currentRef.current !== id) return;
    const waiting = ROOM_WAIT.has(e?.code) && connStatusRef.current !== 'connected'; // 연결은 됐는데 읽기만 실패하면 '연결되면'이 아니라 오류와 [다시 시도]
    if (!waiting || connStatusRef.current === 'connected') notify(e?.message || tNow('nav.app.loadRoomFailed', {
        what: roomWord(roomsRef.current.find((r) => r.id === id), '을/를', tNow), // hangul-ok: phase 4.4 (josa arg of the core helper)
      }), null, 'error');
    if (snapRef.current?.room.id !== id) setRoomWait({ roomId: id, waiting });
  }, [notify, closeRoomView]);
  const retryRoom = () => {
    const id = currentRef.current;
    if (!id) return undefined;
    setRoomWait(null);
    return loadRoom(id).catch(roomLoadFailed(id));
  };
  // 열지 못한 채널(연결은 됨): 안내 띠에 한 줄 + ↻(= 다시 읽기). 연결을 기다리는 중이면 끊김 띠가 알려요.
  const roomFailText = roomWait && !roomWait.waiting && roomWait.roomId === currentId
    ? tNow('nav.app.loadRoomFailed', { what: roomWord(rooms.find((r) => r.id === roomWait.roomId) || null, '을/를', tNow) }) // hangul-ok: josa arg of the core helper
    : '';
  useScreenFail(roomFailText, retryRoom);
  // 열쇠 맞추기를 멈춤(서버가 예전에 주던 확인 자료 없이 답함, 보안 검토 LOW-C): 화면 전체에 걸린 일이라 맨 위 띠 하나로 알리고 ↻ 는 다시 맞추기.
  // '그래도 계속' 같은 단추는 두지 않아요(그 단추가 바꿔 끼운 열쇠를 받아들이는 길이 됨).
  useScreenFail(keysHeld ? tNow('core.e2ee.syncHeld') : '', () => window.room.keyResync?.());
  useEffect(() => { window.room.keyHeld?.().then((on) => setKeysHeld(!!on), () => {}); }, []); // 화면을 다시 그려도(새로 고침) 지금 상태로
  // 채널·DM 목록을 처음부터 못 불러옴: 목록 자리(사이드바·홈 판)는 중립 빈 줄, 까닭과 ↻ 는 안내 띠 한 곳.
  useScreenFail(roomsLoad === 'failed' && !rooms.length ? tNow('nav.list.failed') : '', () => retryRooms());
  // 방 목록 다음 쪽을 받지 못함(설계 H4c): 다른 목록 실패처럼 화면 안 줄이 아니라 위 안내 띠의 [다시 시도]로 알려요. 스스로 다시 받지 않아요.
  // 다음 쪽 실패의 띠 ↻ 는 앱 전체 ↻ 규칙대로 목록을 첫 쪽부터 다시 받아요(받아 둔 줄은 남기고, 다음 쪽은 다시 내릴 때 이어 받음, 폰과 같음, 설계 8.6).
  // 사이드바가 보이면 ↻ 가 당겨서 새로고침으로 이미 다시 받는 중이라 겹쳐 부르지 않아요.
  useScreenFail(roomsPage.partial && roomsPage.failed ? tNow('nav.list.moreFailed') : '', () => (roomFeed.current?.resetting ? null : loadRooms(undefined, true).catch(() => {})));

  // 방 바꾸기. 그리기 전에(useLayoutEffect) 바꿔서, 이전 방이 한 번 더 보이거나 빈 화면이 끼지 않게 합니다.
  // 떠나는 방의 모습은 캐시에 두고, 이미 본 방은 캐시로 바로 그린 뒤 뒤에서 최신 쪽을 받아 맞춥니다. 처음 여는 방은 뼈대를 보입니다.
  useLayoutEffect(() => {
    const prev = snapRef.current;
    if (prev && prev.room.id !== currentId) {
      const t = threadRef.current;
      const m = missedRef.current;
      roomCache.current.put(prev.room.id, { snap: prev, local: localRef.current, marker: markerRef.current, thread: t && t.roomId === prev.room.id ? t : null, missed: m && m.roomId === prev.room.id ? m : null });
    }
    const hit = currentId && prev?.room.id !== currentId ? roomCache.current.get(currentId) : null;
    if (currentId) roomCache.current.allow(currentId);
    if (currentId) perfStart(currentId);
    if (hit) {
      setSnap(hit.snap);
      setLocal(hit.local);
      setMarker(reopenMarker(hit.snap, { marker: hit.marker, readTo: readSent.current.get(currentId) || 0, unread: roomsRef.current.find((r) => r.id === currentId)?.unread || 0, meId: userRef.current?.id }));
      setThread(hit.thread);
      setMissed(hit.missed);
    } else if (prev?.room.id !== currentId) {
      setSnap(null);
      setMarker(null);
      setThread(null);
      setMissed(null);
    }
    setFlow(null);
    // 이 방의 AI 진행 줄은 비웠다가, 방을 보기 시작하면 서버가 알려 주는 지금 상태로 채웁니다(끝난 줄이 남지 않게).
    if (currentId) setProgress((p) => ({ ...p, [currentId]: {} }));
    window.room.setCurrentRoom(currentId).catch(() => {});
    if (!currentId) return;
    if (historyMove.current) historyMove.current = false;
    else roomHistory.current.visit(currentId);
    if (!config.windowRoomId) {
      remember('lastRoom', String(currentId));
      if (spaceIdRef.current) remember(`lastRoom:${spaceIdRef.current}`, String(currentId));
    }
    const id = currentId;
    setRoomWait(null);
    loadRoom(id, hit ? { keepMarker: true, markNew: true, fresh: hit } : {}).catch(roomLoadFailed(id));
    // 기억해 둔 스레드는 바로 보이고, 떠나 있던 사이의 댓글은 다시 받아 맞춥니다.
    if (hit?.thread) readThreadPage(hit.thread, 'refresh');
  }, [currentId, loadRoom, notify, readThreadPage, roomLoadFailed]);

  // 분할한 대화 화면의 다른 칸에 미리 보이는 대화: 캐시에서 버리지 않게 붙잡고, 캐시에 없거나(앱을 다시 켬·오래 안 봄) 낡았으면(다시 연결됨)
  // 최신 쪽을 받아 캐시에 둡니다. 그 뒤의 새 글·고침은 실시간 이벤트가 캐시에 반영합니다(cacheEvent).
  // 받지 못하면(연결 문제) 2초·5초·15초 뒤에 다시 받고, 그래도 안 되면 칸에 [다시 불러오기]를 보입니다. 다시 연결되면 처음부터 다시 받습니다.
  const previewLoads = useRef(new Set());
  const previewFails = useRef(new Map()); // 방 번호 → { count, timer }
  const clearPreviewFails = () => {
    for (const f of previewFails.current.values()) clearTimeout(f.timer);
    previewFails.current.clear();
  };
  const previewFailed = (id) => (previewFails.current.get(id)?.count || 0) > PREVIEW_RETRY.length;
  const retryPreview = (id) => { clearTimeout(previewFails.current.get(id)?.timer); previewFails.current.delete(id); setPreviewTick((n) => n + 1); };
  useEffect(() => { if (connected) clearPreviewFails(); }, [connected]);
  useEffect(() => () => clearPreviewFails(), []);
  useEffect(() => {
    const cache = roomCache.current;
    const ids = previewKey ? previewKey.split(',').map(Number) : [];
    cache.hold(ids);
    if (!connected) return;
    const gen = sessionGen.current;
    const revision = blockRevision.current;
    for (const id of ids) {
      const cached = cache.peek(id);
      const fail = previewFails.current.get(id);
      if ((cached && !cached.stale) || previewLoads.current.has(id) || (fail && (fail.timer || fail.count > PREVIEW_RETRY.length))) continue;
      previewLoads.current.add(id);
      const query = cached ? freshQuery(cached.snap, cache.view(id), true) : '?latest=1';
      Promise.all([api('GET', `/api/rooms/${id}${query}&dmSpaces=1&members=lite`), cached ? cached.local : window.room.local(id)]).then(([s, local]) => {
        // 그사이 이 대화를 포커스 칸에서 열었으면 그쪽(loadRoom)이 맞춥니다.
        if (gen !== sessionGen.current || revision !== blockRevision.current || currentRef.current === id) return;
        const cur = cache.peek(id);
        cache.put(id, cur ? { ...cur, snap: mergeFresh(cur.snap, s, { stale: true, atBottom: cache.view(id)?.stick !== false, before: cached?.snap }), stale: false }
          : { snap: s, local, marker: null, thread: null, missed: null });
        previewFails.current.delete(id);
        if (cache.has(id)) setPreviewTick((n) => n + 1);
      }).catch((e) => {
        if (gen !== sessionGen.current || revision !== blockRevision.current) return;
        if (ROOM_GONE.has(e?.code)) { previewFails.current.delete(id); cache.drop(id); closeRoomView(id); return; }
        const f = previewFails.current.get(id) || { count: 0, timer: 0 };
        f.count += 1;
        f.timer = f.count <= PREVIEW_RETRY.length ? setTimeout(() => { f.timer = 0; setPreviewTick((n) => n + 1); }, PREVIEW_RETRY[f.count - 1]) : 0;
        previewFails.current.set(id, f);
        if (!f.timer) setPreviewTick((n) => n + 1); // 다시 받기를 그만둠: 칸에 [다시 불러오기]
      }).finally(() => {
        previewLoads.current.delete(id);
        if (gen === sessionGen.current && revision !== blockRevision.current) setPreviewTick((n) => n + 1);
      });
    }
  }, [previewKey, previewTick, connected, closeRoomView]);

  // 볼 수 없게 된 대화(다른 기기에서 나감·삭제·보관·워크스페이스에서 빠짐)의 탭을 닫습니다.
  // 방 목록을 받은 뒤에만 봅니다(받기 전에 저장해 둔 탭을 지우지 않게). 지금 보는 대화는 목록에 아직 없어도(알림으로 연 방 등) 남깁니다.
  // 보관한 대화도 볼 수 있는 대화입니다. 보관 목록을 아직 펼치지 않았으면(archived 없음) 한 번 받아 둔 번호로 봅니다(받기 전·받지 못하면 정리하지 않음).
  const archivedIds = useRef(null); // { gen, ids, rows } 이 로그인에서 받아 둔 보관한 대화(탭 이름에도 씀)
  const [archivedIdsTick, setArchivedIdsTick] = useState(0);
  useEffect(() => {
    if (config.windowRoomId || roomsLoad !== 'ready') return;
    const gen = sessionGen.current;
    const listed = new Set(rooms.map((r) => r.id));
    const missing = chatRooms(chatDeskRef.current).filter((id) => !listed.has(id) && id !== currentRef.current);
    if (!missing.length) return;
    // 방 목록을 쪽으로 받는 중(설계 H4c)이면 목록에 없다고 볼 수 없어요(아직 받지 않은 오래된 방). 먼저 ids= 로 물어요:
    // 보관하지 않은 방은 목록 정렬 자리에 끼워져(탭 이름에도 쓰여요) 위 listed 에 들고, 그 밖의 방은 아래 예전 규칙(보관한 방이면 남김)으로 봐요. 묻는 중·못 물었으면 닫지 않아요.
    const feed = roomFeed.current;
    if (feed?.partial) {
      const ask = missing.filter((id) => feed.looked(id) === undefined);
      if (ask.length) {
        feed.lookup(ask).then(() => { if (gen === sessionGen.current) setArchivedIdsTick((n) => n + 1); }, () => {});
        return;
      }
    }
    const stored = archivedIds.current?.gen === gen ? archivedIds.current.ids : null;
    const archivedKnown = archived ? new Set(archived.map((r) => r.id)) : stored;
    if (!archivedKnown) {
      if (archivedIds.current?.gen === gen) return; // 받는 중
      archivedIds.current = { gen, ids: null };
      api('GET', '/api/rooms?archived=1').then((a) => {
        if (gen !== sessionGen.current) return;
        archivedIds.current = { gen, ids: new Set((a.rooms || []).map((r) => r.id)), rows: a.rooms || [] };
        setArchivedIdsTick((n) => n + 1);
      }).catch(() => { if (gen === sessionGen.current) archivedIds.current = null; });
      return;
    }
    dispatchChat({ type: 'prune', keep: (id) => listed.has(id) || archivedKnown.has(id) || id === currentRef.current });
  }, [rooms, archived, roomsLoad, config.windowRoomId, dispatchChat, archivedIdsTick]);

  // 별도 창의 제목은 ‘채널 이름’ — ohabout입니다(창 메뉴의 창 목록·Mission Control 에서 가려 보게). 이름이 바뀌면 같이 바뀝니다.
  const popoutTitle = config.windowRoomId ? snap?.room?.title : null;
  useEffect(() => {
    if (!config.windowRoomId) return;
    document.title = popoutTitle ? `‘${popoutTitle}’ — ${BRAND_NAME}` : BRAND_NAME;
  }, [config.windowRoomId, popoutTitle]);
  // 별도 창의 채널이 닫히면(채널 나가기·1:1 대화 나가기·접근을 잃음 등) "채널을 여는 중"에 멈추지 않게 창을 닫습니다.
  // 열어 둔 세션 탭이 있으면 창을 닫지 않고 홈(세션 탭)을 보여 줍니다.
  const popoutOpened = useRef(false);
  useEffect(() => {
    if (!config.windowRoomId) return;
    if (currentId) { popoutOpened.current = true; return; }
    if (!popoutOpened.current) return;
    if (desk.tabs.length) setPopoutDesk(true);
    else (window.room.closeSelf ? window.room.closeSelf().catch(() => window.close()) : window.close()); // 앱이 닫는 창(남은 것 확인 없이)
  }, [config.windowRoomId, currentId, desk.tabs.length]);

  // 쓰다 만 글이 있는 방(사이드바 연필): 방을 옮길 때마다 입력칸 초안을 훑습니다(떠난 방의 초안이 그때 정해짐).
  const scanDrafts = useCallback(() => {
    let next;
    try { next = draftRooms(Object.keys(localStorage), serverUrlRef.current, userRef.current?.id, (k) => localStorage.getItem(k)); } catch { return; }
    setDrafts((cur) => (cur.size === next.size && [...next].every((id) => cur.has(id)) ? cur : next));
  }, []);
  useEffect(() => { if (user?.id) scanDrafts(); }, [currentId, user?.id, config.serverUrl, scanDrafts]);
  // 별도 창을 닫으면 그 창에 쓰던 글·보내지 못한 글을 이 주 창의 같은 입력칸으로 옮깁니다(이미 쓴 글이 있으면 뒤에 붙임).
  // 주 창이 켜질 때는 지난번에 옮기지 못하고 남은 것(아직 열린 별도 창의 것은 빼고)을 옮깁니다.
  useEffect(() => {
    if (!user?.id || config.windowRoomId) return undefined;
    const move = (opts) => {
      const moves = popoutDraftMoves(Object.keys(localStorage), (k) => localStorage.getItem(k), config.serverUrl, user.id, opts);
      applyDraftMoves(localStorage, moves);
      // 같은 창이 쓴 값에는 storage 이벤트가 오지 않으므로, 열려 있는 입력칸이 새 글을 읽도록 알립니다(Composer 가 받음).
      for (const [key, newValue] of moves.set) window.dispatchEvent(new StorageEvent('storage', { key, newValue, storageArea: localStorage }));
      scanDrafts();
    };
    try { move({ keep: config.popoutRoomIds || [] }); } catch {}
    return window.room.onPopoutClosed?.(({ roomId }) => { try { move({ rooms: [roomId] }); } catch {} }) || undefined;
  }, [user?.id, config.windowRoomId, config.serverUrl, config.popoutRoomIds, scanDrafts]);
  const unsentWritten = useRef(new Set());
  useEffect(() => {
    if (!user?.id) return;
    const groups = new Map();
    for (const x of outbox) {
      if (x.state === 'sent') continue;
      const k = unsentKey(`${roomDraftKey(config.serverUrl, user.id, x.roomId, !!config.windowRoomId)}${x.threadId ? `:t${x.threadId}` : ''}`);
      if (!groups.has(k)) groups.set(k, { roomId: x.roomId, threadId: x.threadId });
    }
    for (const [k, g] of groups) remember(k, JSON.stringify(unsentRecords(outbox, g.roomId, g.threadId)));
    for (const k of unsentWritten.current) if (!groups.has(k)) { try { localStorage.removeItem(k); } catch {} }
    unsentWritten.current = new Set(groups.keys());
  }, [outbox, user?.id, config.serverUrl, config.windowRoomId]);
  useEffect(() => { remember('aiOpen', aiOpen ? '1' : '0'); }, [aiOpen]);
  useEffect(() => { remember('infoOpen', infoOpen ? '1' : '0'); }, [infoOpen]);
  // 탭(대화)마다 내 AI·대화 정보 칸을 따로 기억합니다(lib/roomPanes.js). 대화가 바뀌면 그 대화의 상태를 되살리고(처음이면 둘 다 닫힘),
  // 칸을 열고 닫으면 지금 대화에 적습니다. 바뀐 바로 그 순간에는 앞 대화의 값을 새 대화에 적지 않게 한 번 건너뜁니다.
  const panesKey = roomPanesKey(config.serverUrl, user?.id);
  const panesList = useRef(null);
  const panesRoom = useRef(undefined);
  const panesSwitching = useRef(false);
  if (panesList.current === null || panesList.current.key !== panesKey) panesList.current = { key: panesKey, list: parseRoomPanes(recall(panesKey)) };
  // 그리기 전에 되살립니다: 분할한 칸의 포커스를 바꾼 첫 그림에 앞 대화의 칸 상태가 잠깐 보이거나, 그 상태로 칸을 닫지 않게.
  useLayoutEffect(() => {
    if (config.windowRoomId || currentId == null || currentId === panesRoom.current) return;
    panesRoom.current = currentId;
    panesSwitching.current = true;
    // 채널을 열면 채팅방이 먼저(2026-12-18 소유자 결정): 화면에 없던 대화를 열면 작업 공간 탭은 닫힌 채로(lib/roomPanes.js enterPanes)
    const asked = askedSide.current?.roomId === currentId ? askedSide.current.tab : undefined;
    askedSide.current = null;
    const p = enterPanes(panesFor(panesList.current.list, currentId), { asked, wasShown: shownBefore.current.has(currentId) });
    setAiOpen(p.ai);
    setInfoOpen(p.info);
  }, [currentId, config.windowRoomId]);
  // 지난 그림에서 화면(분할한 다른 칸)에 보이던 대화: 그 칸을 눌러 포커스만 옮기면 보이던 옆 칸을 그대로 둬요(위 되살리기)
  const shownBefore = useRef(new Set());
  useLayoutEffect(() => { shownBefore.current = new Set(previewRooms); });
  useEffect(() => {
    if (panesSwitching.current) { panesSwitching.current = false; return; }
    if (config.windowRoomId || currentId == null || currentId !== panesRoom.current) return;
    panesList.current.list = setPanes(panesList.current.list, currentId, { ai: aiOpen, info: infoOpen });
    remember(panesKey, JSON.stringify(panesList.current.list));
  }, [aiOpen, infoOpen, currentId]); // eslint-disable-line react-hooks/exhaustive-deps — currentId 도 넣어 대화가 바뀐 그 커밋에서 건너뛰기 표시를 바로 씁니다
  // 분할한 대화 화면의 다른 칸(미리보기)에 보이는 대화의 옆 칸: 같은 목록에서 읽고 고칩니다. 포커스 칸의 대화는 aiOpen·infoOpen 으로.
  const [, setPanesVer] = useState(0);
  const sidesOf = (id) => previewPanes(panesList.current.list, id, !!roomCache.current.peek(id)?.snap?.me);
  // 그 대화의 보조 패널을 열고 탭을 고릅니다(null 이면 칸 전체를 닫음). 포커스 칸의 대화면 openSide 와 같아요.
  function setRoomTab(id, tab) {
    if (id === currentRef.current) return openSide(tab);
    panesList.current.list = setPanes(panesList.current.list, id, sideOpen(tab));
    remember(panesKey, JSON.stringify(panesList.current.list));
    setPanesVer((n) => n + 1);
    return undefined;
  }
  // 미리보기 칸 머리 줄의 보조 패널 단추: 열려 있으면 닫고, 닫혀 있으면 기본 탭(내 AI, 쓸 수 없는 대화는 대화 정보)으로 열어요.
  // 나란히 놓인 좁은 칸(옆 칸을 나란히 놓을 자리가 없음)이면 그 칸을 실제 채팅으로 바꾸고 기억값을 연 뒤 옆 칸을 잠깐 겹쳐 띄워요
  // (실제 칸에서 누른 것과 같은 결과). 칸이 넓어질 수 있으면 곧 나란히 놓여요. 자리가 있으면 칸은 그대로 두고 그 칸의 옆 칸만 여닫아요.
  // 미리보기 칸 머리 줄 단추의 눌림: 그 칸에 옆 칸을 실제로 그릴 때만(previewPanels 와 같은 조건) 기억값을 보여요.
  const previewSides = (id, width = 0) => (width > 0 && sideFitsPane(width) ? sidesOf(id) : { ai: false, info: false }); // 재기 전(너비 0)에는 previewPanels 처럼 그리지 않으니 눌림도 없음
  const sideFitsPane = (width) => !width || !paneRuleRef.current || computeLayout({ width, sidebar: 0, ai: true, aiWidth, squeeze: false }).aiMode === 'dock';
  const toggleRoomSide = (id, width = 0) => {
    if (!config.windowRoomId && !sideFitsPane(width)) {
      dropOverlayThread(id, width);
      const tab = defaultSideTab(!!roomCache.current.peek(id)?.snap?.me);
      setRoomTab(id, tab); // 기억값도 열어요: 칸 최소 너비가 늘어 칸이 넓어질 수 있으면 잠깐 연 것은 닫히고 나란히 놓여요
      setSidePeek({ roomId: id, tab });
      setMainView('chat'); // 에이전트 책상에 포커스가 있었어도(미리보기 칸 단추는 data-pane-keep) 채팅 쪽으로
      openRoom(id);
      return;
    }
    const open = sidesOf(id);
    setRoomTab(id, open.ai || open.info ? null : defaultSideTab(!!roomCache.current.peek(id)?.snap?.me));
  };
  // 방 내용을 받으면 내 AI의 흐름 상태를 읽습니다(방 구성원이고 진행 단계가 있는 방만). 바뀔 때마다 onFlow 가 알려 줍니다.
  const flowRoomId = snap?.me && hasFlow(snap.room) ? snap.room.id : null;
  useEffect(() => { if (flowRoomId) loadFlow(flowRoomId); }, [flowRoomId, loadFlow]);
  // 미리 보이는 대화도 같은 조건이면 칸에 처음 보일 때 한 번 읽습니다(그 뒤는 onFlow 가 알려 줌). 칸에서 빠진 대화는 다음에 다시 읽게 지웁니다.
  const previewFlowRead = useRef(new Set());
  useEffect(() => {
    const ids = previewKey ? previewKey.split(',').map(Number) : [];
    for (const id of [...previewFlowRead.current]) if (!ids.includes(id)) previewFlowRead.current.delete(id);
    setPreviewFlows((f) => (Object.keys(f).every((k) => ids.includes(Number(k))) ? f : Object.fromEntries(Object.entries(f).filter(([k]) => ids.includes(Number(k))))));
    for (const id of ids) {
      const s = roomCache.current.peek(id)?.snap;
      if (!s?.me || !hasFlow(s.room) || previewFlowRead.current.has(id)) continue;
      previewFlowRead.current.add(id);
      loadFlow(id);
    }
  }, [previewKey, previewTick, loadFlow]);
  useEffect(() => {
    if (!flowRoomId) return undefined;
    const t = setInterval(() => setFlowTick((n) => n + 1), 20000);
    return () => clearInterval(t);
  }, [flowRoomId]);
  // 내 차례가 된 단계의 방은 확인할 것이 있는지 함께 읽어 "내 차례"에 모읍니다(이 Mac 의 기록만 읽어 가볍습니다).
  useEffect(() => {
    const ids = [...new Set([...(turn?.stages || []), ...(turn?.advances || [])].map((x) => x.roomId))].slice(0, 30);
    ids.forEach((id) => loadFlow(id));
  }, [turn?.stages, turn?.advances, loadFlow]);
  // 앱을 켠 직후: 화면이 구독하기 전에 메인 프로세스가 알린 흐름 상태(다른 방의 확인할 제안·결과)를 한 번 읽습니다.
  useEffect(() => {
    if (!user?.id) return undefined;
    let alive = true;
    window.room.flowStates?.().then((list) => { if (alive) (list || []).forEach((x) => takeFlow(x.roomId, x.state)); }).catch(() => {});
    return () => { alive = false; };
  }, [user?.id, takeFlow]);
  // 대화 정보 탭이 겹쳐 떠 있는 동안(좁은 창) Esc 로 보조 패널을 닫습니다. 다른 창(대화상자·메뉴)이 떠 있으면 그쪽만 닫고 방 정보는 그대로 둡니다.
  // Esc 로 닫히지 않게 잠근 창(쓰던 글이 있는 창)이 떠 있을 때도 아래의 방 정보를 닫지 않습니다.
  const infoOverlayRef = useRef(false);
  useEffect(() => {
    if (overlay) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.isComposing || !infoOverlayRef.current) return;
      if (escTaken(e) || document.querySelector('.overlay:not(.ghost)')) return;
      closeInfoPaneRef.current(); // 칸 안에서 쓰던 글이 있으면 먼저 묻습니다(바깥 누르기와 같게)
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [overlay]);
  // 키보드로 방 오가기: ⌥↑·⌥↓(사이드바 위·아래), ⌥⇧↑·⌥⇧↓(안 읽은 방만), ⌘[·⌘](방문 기록). ⌘1~9 는 열린 탭 고르기(runChat·TerminalWorkspace).
  // 입력칸에 쓰는 중에도 동작합니다(Slack 처럼 ⌥↑·⌥↓ 는 입력칸의 문단 이동 대신 방 이동). 창·메뉴가 떠 있거나 별도 창이면 하지 않습니다.
  const modalOpenRef = useRef(false);
  const sidebarNav = useRef({ frozen: null, key: '' }); // 사이드바가 그린 순서(Sidebar 가 채움)
  useEffect(() => {
    if (config.windowRoomId) return undefined;
    const onKey = (e) => {
      if (e.target?.closest?.('.terminal-view') || (!currentRef.current && sessionKey(e))) return;
      const cmd = roomKey(e);
      if (!cmd || e.isComposing || overlay || modalOpenRef.current || document.querySelector('.overlay:not(.ghost), .menu:not(.ghost)')) return;
      // 글 고치기(EditBox) 입력칸에서는 방을 옮기지 않습니다(고치던 내용이 사라지지 않게).
      if (document.activeElement?.closest?.('.edit-box')) return;
      const sp = spacesRef.current.find((x) => x.id === spaceIdRef.current) || null;
      // 사이드바에 보이는 그대로: 마우스를 올려 고정한 순서를 따릅니다(화면의 두 번째 줄과 ⌘2 가 같은 방).
      const nav = sidebarNav.current;
      const listed = freezeOrder(sp ? roomsRef.current.filter((r) => visibleInSpace(r, sp)) : roomsRef.current, nav.frozen);
      const shown = withShownDms(nav.key ? listed.filter((r) => r.title.toLowerCase().includes(nav.key)) : listed, currentRef.current);
      const folded = (id) => { try { return !!localStorage.getItem(foldKey(id)); } catch { return false; } };
      // 지금 보이는 목록(홈·채널·다이렉트 메시지)의 순서. 목록이 접혔거나 에이전트·알림 목록이면 nav.list 가 비어 전체 순서를 따라요.
      const order = sidebarOrder(shown, { space: sp, spaces: spacesRef.current, folded, list: nav.list, recent: nav.recent, groups: nav.groups, groupSel: nav.groupSel, secFold: nav.secFold });
      let id = null;
      if (cmd.kind === 'step') id = stepRoom(order, shown, currentRef.current, cmd.dir, { unread: cmd.unread });
      else {
        const h = roomHistory.current;
        // 사이드바에서 사라진 방(나간 1:1 대화처럼 목록에 남아 있지만 보이지 않는 방)으로는 돌아가지 않습니다.
        const known = (x) => x != null && roomsRef.current.some((r) => r.id === x && dmShown(r));
        id = cmd.kind === 'back' ? h.back() : h.forward();
        while (id != null && !known(id)) { h.forget(id); id = cmd.kind === 'back' ? h.back() : h.forward(); }
        if (id != null) historyMove.current = id !== currentRef.current;
      }
      e.preventDefault();
      if (id != null && id !== currentRef.current) openRoom(id);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [overlay, openRoom, config.windowRoomId]);
  useEffect(() => {
    const onResize = () => { setWinW(window.innerWidth); setWinH(window.innerHeight); };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // 방 내용을 받은 뒤: 알림·찾기에서 고른 스레드를 열고, 사이드바 ⋯ 메뉴에서 고른 일을 이어서 합니다.
  useEffect(() => {
    if (!snap) return;
    const t = pendingThread.current;
    if (t && t.roomId === snap.room.id) {
      pendingThread.current = null;
      openThread(t.rootId, t.focusId, false, t.moveFocus);
    }
    const a = pendingAction.current;
    if (a && a.roomId === snap.room.id) {
      pendingAction.current = null;
      runRoomAction(a.type, a.arg);
    }
  }, [snap?.room.id]);

  // 연 방이 지금 공간의 방이 아니면(목록에 없던 방을 알림으로 연 경우 등) 그 방의 공간으로 맞춥니다.
  useEffect(() => {
    // 방을 바꾸는 중(이전 방 내용이 아직 남아 있을 때)에는 건드리지 않습니다. 공간을 바꿔 방이 닫히는 순간에 되돌아가지 않게.
    if (!snap || !spaces.length || snap.room.id !== currentId) return;
    // 방 목록 줄을 먼저 봐요(1:1 대화의 dm.spaceIds 는 목록 줄에 늘 있고, 방 내용은 dmSpaces=1 로 받았을 때만 있어요).
    const target = roomSpaceToShow(snap.room, roomsRef.current.find((r) => r.id === snap.room.id), spaces, spaceId);
    if (target) switchSpace(target.id, { keepRoom: true });
  }, [snap?.room.id, currentId, spaces, spaceId, switchSpace]);

  useEffect(() => { markThreadRead(); }, [thread?.rootId, thread?.replies?.at(-1)?.id, thread?.hasNewer, markThreadRead]);
  useEffect(() => {
    window.addEventListener('focus', markThreadRead);
    return () => window.removeEventListener('focus', markThreadRead);
  }, [markThreadRead]);

  // 배지 수: 방 목록을 쪽으로 받는 중(아직 끝까지 받지 않음)이면 받은 줄로 세지 않고 서버 counts + 이 화면이 바꾼 차이로 세요(lib/roomFeed.js live, 설계 6장).
  // 끝까지 받았거나 쪽을 모르는 옛 서버면 지금처럼 목록으로 세요(두 값은 같음, test/roomFeed.test.mjs).
  const liveCounts = roomsPage.partial ? roomFeed.current?.live(spaces.find((x) => x.isDefault)?.id) || null : null;
  const liveHome = liveCounts?.home;
  // Dock 배지: 안 읽은 메시지와 내 판정을 기다리는 요청(알림을 끈 방의 안 읽은 메시지는 세지 않음)
  useEffect(() => {
    if (!user) return;
    // 방해 금지·알림 끈 방은 빼고 센다(규칙은 notifyRules.mjs)
    window.room.setBadge(liveHome != null ? (badgeAllowed(prefs) ? liveHome : 0) : badgeCount(rooms, prefs)).catch(() => {});
  }, [rooms, liveHome, user, prefs.dnd, prefs.notifications, prefs.dockBadge]); // 배지 끄기를 다시 켜면 0 으로 남지 않고 다시 셉니다.

  // 방 목록의 안 읽은 수가 바뀔 때도 다시 봅니다(보이는 글이 없는 방에 안 읽은 수만 남은 경우를 지우려고).
  const currentUnread = rooms.find((r) => r.id === currentId)?.unread || 0;
  useEffect(() => { if (snap) markRead(); }, [snap?.room.id, snap?.messages.length, currentUnread, markRead]);
  useEffect(() => {
    window.addEventListener('focus', markRead);
    return () => window.removeEventListener('focus', markRead);
  }, [markRead]);

  // 찾기·알림·판정 기록에서 고른 메시지가 아직 안 불러온 글이면, 그 글 앞뒤를 바로 불러옵니다.
  useEffect(() => {
    if (!snap || !focus?.messageId || snap.room.id !== currentId || focus.loaded) return;
    if (snap.messages.some((m) => m.id === focus.messageId)) return;
    setFocus((f) => f && { ...f, loaded: true });
    const want = focus.messageId, nonce = focus.nonce, roomId = currentId;
    // 그 글 앞뒤를 받는 사이 다른 다시 읽기(다시 연결·내 정보 바뀜 등)에 밀려 응답이 버려지면, 없다고 하지 않고 다시 받아 옵니다(두 번까지).
    const fetchAround = (tries) => loadRoom(roomId, { keepMarker: true, around: want })
      .then((applied) => (!applied && tries < 2 && currentRef.current === roomId && focusRef.current?.nonce === nonce ? fetchAround(tries + 1) : applied));
    fetchAround(0)
      .then(() => setTimeout(() => {
        // 불러왔는데도 그 글이 없으면(삭제됐거나 볼 수 없는 글) 기다리는 표시를 거두고 알립니다.
        const s = snapRef.current;
        if (!s || s.room.id !== roomId || focusRef.current?.nonce !== nonce) return;
        // 찾았으면 이 이동은 끝난 것으로 표시합니다(뒤에 범위가 바뀌어 그 글이 빠져도 "불러오는 중"으로 보이지 않게).
        if (s.messages.some((m) => m.id === want)) { setFocus((f) => (f?.messageId === want ? { ...f, settled: true } : f)); return; }
        setFocus((f) => (f?.messageId === want ? null : f));
        notify(tNow('nav.app.msgGone'));
      }, 0))
      .catch((e) => { setFocus((f) => (f?.messageId === want ? null : f)); notify(e.message, null, 'error'); });
  }, [snap, focus?.messageId, focus?.nonce]);

  // 실시간 이벤트
  useEffect(() => {
    if (!user) return undefined;
    const addMessage = (roomId, m) => {
      // 방 내용을 아직 받는 중이면 모아 두었다가, 받은 뒤에 붙입니다. 예전 범위를 보는 중에 온 글도 모읍니다:
      // 화면에는 붙이지 않지만, '최신 메시지로'·내 글 보냄으로 최신 범위를 받는 사이에 온 글이면 그 응답에 빠져 있을 수 있습니다.
      if (!snapRef.current || snapRef.current.room.id !== roomId || snapRef.current.hasNewer) arrived.current = [...arrived.current.filter((x) => x.id !== m.id), m].slice(-50);
      setSnap((s) => s?.room.id === roomId ? applyRoomEvent(s, 'message.created', m, { atBottom: atBottom.current }) : s);
    };

    // 보고 있지 않은 방의 기억해 둔 모습(캐시)도 같은 규칙으로 고칩니다. 다음에 열 때 낡은 글이 보였다가 바뀌지 않게.
    const cacheEvent = (roomId, event, data) => {
      const cache = roomCache.current;
      if (!cache.has(roomId)) return;
      // 다른 기기에서 내가 이 방을 나감: 기억해 둔 모습을 버립니다(다시 열면 서버가 볼 수 있는지 정함).
      if (event === 'member.changed' && (data.left ?? data.member?.userId) === user.id) return cache.drop(roomId);
      const counts = !!data?.threadId && threadCounts(data, user.id);
      let changed = false;
      cache.update(roomId, (e) => {
        const snap = applyRoomEvent(e.snap, event, data, { atBottom: cache.view(roomId)?.stick !== false, counts });
        const thread = e.thread ? applyThreadEvent(e.thread, event, data) : e.thread;
        changed = snap !== e.snap;
        return snap === e.snap && thread === e.thread ? e : { ...e, snap, thread };
      });
      // 분할한 대화 화면의 다른 칸에 보이는 대화면 그 칸을 다시 그립니다.
      if (changed && previewRef.current.has(roomId)) setPreviewTick((n) => n + 1);
    };

    // 멘션(이름·전체 언급)·나에게 온 질문·판정 요청은 서버 알림이 따로 오므로, 그 밖의 일반 새 글만 메인에 알립니다(배너·Dock 튀기기는 메인이 규칙대로 정함).
    // 아직 못 푼 글도 내용 없이 알리고, 실패는 삼키지 않고 남깁니다.
    // 키워드 알림은 이 화면이 푼 본문으로만 봅니다(방 서버는 본문을 읽지 못함). 주 창을 닫았을 때 메인도 같은 함수로 봅니다.
    // row: 방 목록의 그 방 줄(받은 범위 밖 방이면 ids= 로 받은 줄).
    const tellNewMessage = (roomId, data, row) => {
      const tell = shouldTellMain(data, row, user, prefsRef.current.notifyKeywords);
      if (!tell) return;
      window.room.newMessage(tell).catch((e) => console.warn('새 메시지 알림을 메인에 알리지 못했어요.', e?.message || e)); // hangul-ok: developer console warning
      // 앱이 앞에 있으면 macOS 가 Dock 을 튀기지 않으니, 다른 방의 글은 앱 안 알림 줄로도 알립니다(누르면 그 방으로 이동).
      if (roomId !== currentRef.current && document.hasFocus() && !document.hidden && (!tell.muted || tell.keyword) && prefsRef.current.notifications !== false && !prefsRef.current.dnd) notify(newMessageToast(tell), roomId);
    };
    const onRoomEvent = ({ roomId, event, data: raw }) => {
      let data = raw;
      // 대화방 게임: 공개 상태(game.updated)와 본인 몫(game.private)은 화면 메모리의 보관소(lib/games.js)에만 둬요.
      // 방 캐시·대화 사본에는 넣지 않아요(비밀이 이 Mac 의 사본·찾기 색인에 섞이지 않게). 내 차례가 바뀌면 "내 차례"를 다시 읽어요.
      if (event === 'game.updated' || event === 'game.private') {
        const before = event === 'game.updated' ? isMyGameTurn(peekGame(data?.id), user.id) : null;
        applyGameEvent(event, data);
        if (event === 'game.updated' && before !== isMyGameTurn(data, user.id)) refreshTurn();
        return;
      }
      // 질문·답·판정·직접 단 답(댓글·답장)이 오가면 "내 차례"를 다시 읽습니다.
      // 할 일·표시·방 정보가 바뀐 것은 내가 참여한, 작업 흐름을 켠 방일 때만 "내 차례"를 다시 읽습니다.
      if (['decision.created', 'message.updated', 'member.changed'].includes(event) || turnEvent(event, roomsRef.current.find((r) => r.id === roomId))
        || (event === 'message.created' && (data.kind !== 'chat' || data.threadId || data.meta?.replyTo))) refreshTurn();
      if (event === 'ai.progress') {
        setProgress((p) => {
          const room = { ...(p[roomId] || {}) };
          if (data.active) room[data.userId] = { name: data.name, label: data.label, review: !!data.review, ...(data.questionId ? { questionId: data.questionId } : {}) }; // questionId: 지금 조사하는 질문
          else delete room[data.userId];
          return { ...p, [roomId]: room };
        });
        return;
      }
      if (event === 'typing') {
        if (data.userId === user.id) return;
        if (data.stop) typingStore.stop(roomId, data.userId);
        else typingStore.recordTyping(roomId, data.userId);
        return;
      }
      if (roomId !== currentRef.current) {
        cacheEvent(roomId, event, data);
      }
      // 글이 고쳐지거나 지워지면 방 목록을 서버에서 다시 받습니다(서버가 지운 글·멘션 기준으로 셈): 안 읽은 글이 있는 다른 방(멘션이 빠질 수 있음),
      // 그리고 방 목록 미리보기(마지막 글)가 바로 그 글인 방(보고 있는 방 포함: 고치거나 지운 글이 목록에 남지 않게).
      if (event === 'message.updated') {
        const row = roomsRef.current.find((r) => r.id === roomId);
        if (updateNeedsList(row, data) && (roomId !== currentRef.current || row.last?.id === data.id)) refreshRooms([roomId]);
      }
      // 스레드 댓글: 방 본문에는 붙이지 않고, 원글의 "댓글 N개"와 열어 둔 스레드만 고칩니다.
      // 안 읽음은 원글을 썼거나 그 스레드에 댓글을 단 사람, 그리고 그 댓글에서 불린 사람에게만 셉니다.
      // 내가 보내는 중인 글이 이벤트로 먼저 왔으면 그 글에 cid 를 붙여 같은 자리에서 바꾸고, 보내는 중 줄은 뺍니다(응답이 오면 줄에서 지움).
      const sentCid = event === 'message.created' ? matchPending(outboxRef.current, data, user.id) : null;
      if (sentCid) {
        data = { ...data, cid: sentCid };
        stopRetry(sentCid);
        updateOutbox((list) => markSent(list, sentCid, data.id));
      }
      // 쪽으로 받는 중에 받은 범위 밖 방의 새 글(설계 H4c): 그 방 줄을 ids= 로 받아 끼우고(새 글이면 맨 위로 와요) 그 줄로 알림을 판단한 뒤,
      // 배지 수는 첫 쪽부터 다시 받아 맞춰요(그 방의 서버 값을 숫자를 받은 순간 기준으로 알 수 없어서). 그사이 계정이 바뀌었으면 버려요.
      if (event === 'message.created' && !data.blockedByViewer && roomFeed.current?.partial && !roomsRef.current.some((r) => r.id === roomId)) {
        const feed = roomFeed.current;
        const gen = sessionGen.current;
        const shown = data;
        feed.lookup([roomId]).then((got) => {
          const row = got.get(roomId);
          if (gen !== sessionGen.current || roomFeed.current !== feed) return;
          if (row && !shown.threadId) tellNewMessage(roomId, shown, row);
          refreshRooms([roomId]);
        }, () => { if (gen === sessionGen.current) refreshRooms([roomId]); });
      }
      if (event === 'message.created' && data.threadId) {
        const t = threadRef.current;
        const watching = roomId === currentRef.current && t?.rootId === data.threadId && !!t.replies && !t.hasNewer && threadAtEnd.current && document.hasFocus() && !document.hidden;
        const counts = threadCounts(data, user.id, watching);
        if (counts) setRooms((list) => applyMessageCreated(list, roomId, data, user.id, { watching }));
        if (roomId !== currentRef.current) return;
        // 원글의 댓글 수·안 읽음을 고치고, 새 답글을 '고치지 않음'으로 기억합니다(roomCache 와 같은 처리: 파일·링크 다시 모으기 판단에 씀).
        setSnap((s) => (s && s.room.id === roomId ? applyRoomEvent(s, event, data, { counts }) : s));
        if (t?.rootId === data.threadId) {
          setThread(cur => cur?.roomId === roomId ? applyThreadEvent(cur, event, data) : cur);
        }
        return;
      }
      // 방 목록은 이벤트 내용으로 바로 고칩니다. 서버에서 다시 읽는 것은 드문 변화(판정·내 참여 변화)일 때만 합니다.
      if (event === 'message.created') {
        if (data.blockedByViewer) {
          if (roomId === currentRef.current) addMessage(roomId, data);
          return;
        }
        // 알릴지는 tellNewMessage(위). 목록에 없는 방은 위에서 ids= 로 받은 뒤 판단해요.
        const known = roomsRef.current.find((x) => x.id === roomId);
        if (known) tellNewMessage(roomId, data, known);
        setRooms((list) => applyMessageCreated(list, roomId, data, user.id)); // 새 글이 온 방을 위로 올립니다(lib/roomListEvents.js).
        // 글을 보냈으면 그 사람의 "입력하고 있어요"는 바로 지웁니다.
        typingStore.stop(roomId, data.authorId);
        if (roomId !== currentRef.current) return;
        // 창이 뒤에 있는 동안 온 첫 글에 "여기부터 새 메시지" 줄을 긋습니다.
        if (data.authorId !== user.id && !markerRef.current && (!document.hasFocus() || document.hidden)) setMarker(data.id);
        addMessage(roomId, data);
        return;
      }
      if (event === 'decision.created') refreshRooms([roomId]);
      if (event === 'member.status') {
        // AI 상태만 바뀐 경우: 그 사람의 상태만 고치고, 끝난 AI 의 진행 줄을 지웁니다.
        if (data.aiStatus !== 'busy') {
          setProgress((p) => {
            const cur = p[roomId]?.[data.userId];
            if (!cur || cur.review) return p; // 사람이 답을 확인하는 중이라는 줄은 처리할 때까지 둡니다.
            const room = { ...p[roomId] };
            delete room[data.userId];
            return { ...p, [roomId]: room };
          });
        }
        if (roomId === currentRef.current) {
          setSnap((s) => (s && s.room.id === roomId ? { ...s, members: s.members.map((m) => (m.userId === data.userId ? { ...m, aiStatus: data.aiStatus, aiMentionStatus: data.aiMentionStatus || 'offline', aiWhy: data.aiWhy || '' } : m)) } : s));
        }
        return;
      }
      if (event === 'member.changed') {
        // 참여자 한 명이 들어오거나, 나가거나, 역할·AI·이름을 바꿈
        if (data.member) rememberProfiles([data.member]); // 열어 두지 않은 방의 사람도 사진·색이 바로 바뀌게
        const who = data.left ?? data.member?.userId;
        if (data.left) setProgress((p) => (p[roomId]?.[who] ? { ...p, [roomId]: Object.fromEntries(Object.entries(p[roomId]).filter(([id]) => Number(id) !== who)) } : p));
        if (who === user.id) {
          roomLoads.current.invalidate(roomId);
          if (data.left === user.id) {
            revokeRoomAccess(roomId, { removed: data.removed === true });
            refreshRooms([roomId]);
            return;
          }
          // 들어간 방: 쪽으로 받으면(끝까지 받았어도) 오래된 방이라 첫 쪽에 없을 수 있어 그 방 줄을 ids= 로 받아 정렬 자리에 끼워요.
          if (roomFeed.current?.mode === 'paged' && !roomsRef.current.some((r) => r.id === roomId)) roomFeed.current.lookup([roomId]).catch(() => {});
          refreshRooms([roomId]);
          if (roomId === currentRef.current) {
            reloadHere(roomId).catch((e) => {
              // 다른 기기·창에서 이 방을 나갔으면 더 볼 수 없으니 닫습니다(구성원이 아니면 방 서버가 없는 방과 같은 no_room 을 줍니다. private_room 은 옛 서버).
              if (!['no_room', 'private_room'].includes(e.code) || currentRef.current !== roomId) return;
              closeRoomView(roomId);
              notify(tNow('nav.app.left', {
        where: roomWord(snapRef.current?.room?.id === roomId ? snapRef.current.room : roomsRef.current.find((r) => r.id === roomId), '에서', tNow), // hangul-ok: phase 4.4 (josa arg of the core helper)
      }));
            });
          }
          return;
        }
        // 목록 줄의 구성원 수: 열어 두지 않은 방도 맞춥니다(혼자 남았는지에 따라 방 메뉴의 "방 삭제하기"·"방 나가기"가 갈림. lib/roomExit.js).
        const known = roomId === currentRef.current && snapRef.current?.room.id === roomId ? snapRef.current.members.some((m) => m.userId === who) : null;
        const recount = (list) => list && list.map((r) => (r.id === roomId ? { ...r, memberCount: memberCountAfter(r.memberCount, data, { known }) } : r));
        setRooms(recount);
        setArchived(recount);
        // 핵심 구성원만 받은 방(members=lite)의 멘션 명단·구성원 칸도 같은 사람을 고쳐요(lib/useRoomMembers.js)
        if (data.left || data.member) roomMemberEvent(roomId, data.member || { userId: who }, !!data.left);
        if (roomId !== currentRef.current) return;
        setSnap((s) => {
          if (!s || s.room.id !== roomId) return s;
          const total = Number.isSafeInteger(s.membersTotal) && Number.isSafeInteger(data.memberCount) ? { membersTotal: data.memberCount } : {};
          if (data.left) return { ...s, ...total, members: s.members.filter((m) => m.userId !== who) };
          const has = s.members.some((m) => m.userId === who);
          return { ...s, ...total, members: has ? s.members.map((m) => (m.userId === who ? data.member : m)) : [...s.members, data.member] };
        });
        return;
      }
      if (roomId !== currentRef.current) return;
      // 열어 둔 스레드의 원글·댓글도 함께 고칩니다(고침·지움·반응).
      if (event === 'message.updated' || event === 'message.reactions') setThread((t) => (t && t.roomId === roomId ? applyThreadEvent(t, event, data) : t));
      // 고침·지움·반응·공지·산출물·할 일·통과·흐름·방 정보·판정: 보이지 않는 방의 캐시와 같은 규칙(lib/roomCache.js applyRoomEvent)
      setSnap((s) => (s && s.room.id === roomId ? applyRoomEvent(s, event, data) : s));
    };

    const onServer = (msg) => {
      if (msg.type === 'account.cache.unverified') {
        // 사용자가 할 일이 없는 일이라 알림을 띄우지 않습니다(앱 기록에만 남음).
        return;
      }
      if (msg.type === 'account.cache.removed') {
        const authors = new Set(msg.authors);
        const hide = (message) => hideDeletedAuthor(message, authors);
        setSnap((state) => state && { ...state, messages: state.messages.map(hide) });
        setThread((state) => state && { ...state, root: hide(state.root), replies: (state.replies || []).map(hide) });
        setOverlay((state) => ['search', 'bookmarks'].includes(state?.type) ? null : state);
        setChatCover((cover) => (cover === 'bookmarks' ? null : cover));
        refreshRooms();
        refreshTurn();
        return;
      }
      if (msg.type === 'blocks.changed' && msg.userId === user.id) {
        blockRevision.current += 1;
        const authors = new Set(msg.blockedUserIds || []);
        const hide = (message) => hideBlockedAuthor(message, authors);
        const hideThread = (state) => state && { ...state, root: hide(state.root), replies: state.replies?.map(hide),
          pageEvents: [], late: state.late?.map(hide) };
        const hideSnapshot = (state) => !state || state.room.dm ? state : { ...state, messages: state.messages.map(hide),
          pins: state.pins?.filter((p) => !authors.has(p.authorId)), openRequests: state.openRequests?.filter((m) => !authors.has(m.authorId)),
          decisions: state.decisions?.map((d) => authors.has(d.decidedBy) ? { ...d, title: '', note: '' } : d) };
        const cache = roomCache.current;
        for (const id of cache.ids()) {
          roomLoads.current.invalidate(id);
          cache.update(id, (entry) => ({ ...entry, snap: hideSnapshot(entry.snap),
            thread: entry.snap?.room?.dm ? entry.thread : hideThread(entry.thread), stale: true }));
        }
        const id = currentRef.current;
        const current = snapRef.current;
        if (id) roomLoads.current.invalidate(id);
        if (current && !current.room.dm) {
          setSnap(hideSnapshot);
          setThread(hideThread);
          arrived.current = arrived.current.map(hide);
          setMarker(null);
        }
        setRooms((list) => list.map((r) => authors.has(r.last?.authorId) ? { ...r, last: null } : r));
        setOverlay((state) => ['search', 'bookmarks', 'file', 'preview'].includes(state?.type) ? null : state);
        setChatCover((cover) => (cover === 'bookmarks' ? null : cover));
        setPreviewTick((n) => n + 1);
        refreshRooms(undefined, true); // 차단을 풀면 그 사람과의 대화가 목록에 다시 들어와요(오래된 대화일 수 있어 첫 쪽 끝부터 다시)
        refreshTurn();
        if (id && !current?.room?.dm) {
          const view = cache.view(id);
          const around = view && !view.stick ? view.anchorId : null;
          loadRoom(id, { keepMarker: true, around, latest: !around }).catch(() => {});
          const t = threadRef.current;
          if (t) readThreadPage(t, 'refresh');
        }
        return;
      }
      if (msg.type === 'settings.changed') {
        // 내가 올리는 중인 키의 알림은 내 쓰기가 되돌아온 것(또는 곧 덮일 값)이라 무시하고, 올린 값과 같은 알림은 기록만 합니다.
        const ch = acceptChange(sharedMeta.current, msg);
        if (ch && !sharedWriter.current.busy(ch.key)) { sharedMeta.current[ch.key] = ch.updatedAt; if (!sameSetting(sharedWriter.current.latest(ch.key), ch.value)) applyShared({ [ch.key]: ch.value }); }
        return;
      }
      if (['notify', 'rooms.changed', 'spaces.changed'].includes(msg.type)) refreshTurn();
      // 공간이 바뀌면(구성원 들고 남·숨김) 현재 접속자 수를 다시 받아요. 지금 보는 범위의 공간일 때만(lib/onlineCount.js spacesEventTouches).
      if (msg.type === 'spaces.changed') onlineFeed.current?.spacesChanged(msg.spaceId);
      // 공간 구성원이 바뀜(설계 H2): 공간 구성원 수와 1:1 대화 줄의 dm.spaceIds 를 그 자리에서 고치고, 그 범위의 접속자 목록은 첫 쪽부터 다시 받아요.
      // 내가 들어가거나 빠졌으면 공간·방 목록을 다시 받아요.
      if (msg.type === 'space.members') {
        setSpaces((list) => spacesAfterMembers(list, msg));
        setRooms((list) => roomsAfterMembers(list, msg));
        onlineFeed.current?.spaceMembers(msg);
        if (membersTouchMe(msg, userRef.current?.id)) { refreshSpaces(); refreshRooms(undefined, true); } // 공간에 들어가면 그 공간의 오래된 방도 목록에 들어와요(첫 쪽 끝부터 다시)
        return;
      }
      if (msg.type === 'event') return onRoomEvent(msg);
      if (msg.type === 'presence') {
        // 누가 앱을 켜거나 껐는지: 접속 중 표시를 고칩니다(같은 차례에 온 것은 모아 한 번에).
        presenceQueue.current.push(msg.userId, msg.online);
        // 현재 접속자 목록 안 사람이면 접속 여부만 고쳐요(목록에 없는 숨긴 계정은 세지 않음, lib/onlineCount.js).
        onlineFeed.current?.presence(msg.userId, msg.online, msg);
        // 그 사람의 앱이 작업 흐름을 지원한다고 알렸으면 보고 있는 방의 구성원 줄도 고칩니다(먼저 읽어 둔 값이 "예전 앱"으로 남지 않게).
        if (msg.flowApp === true) setSnap((s) => (s && (s.members || []).some((m) => m.userId === msg.userId && m.flowApp === false) ? { ...s, members: s.members.map((m) => (m.userId === msg.userId ? { ...m, flowApp: true, online: true } : m)) } : s));
        // 내가 아는 구성원 목록에 없는 사람이 접속했으면(방금 승인된 사람 등) 공간 목록을 다시 읽어 "접속 중 N명"을 맞춥니다.
        if (msg.online && !knowsMember(spacesRef.current, msg.userId)) refreshSpaces();
        return;
      }
      if (msg.type === 'read') {
        // 같은 계정으로 켠 다른 앱에서 읽었으면 안 읽음 수를 맞춥니다(내가 방금 보낸 읽음은 넘어감).
        if (msg.threadId || msg.all) {
          // 스레드를 읽었거나 "모두 읽음": 보고 있는 방의 원글에 붙은 "새 댓글" 표시도 지웁니다.
          if (msg.roomId === currentRef.current) setSnap((s) => (s && s.room.id === msg.roomId ? { ...s, messages: s.messages.map((m) => (m.thread?.unread && (msg.all || m.id === msg.threadId) ? { ...m, thread: { ...m.thread, unread: 0 } } : m)) } : s));
          if (msg.all) readSent.current.set(msg.roomId, Math.max(readSent.current.get(msg.roomId) || 0, msg.lastId));
          return refreshRooms([msg.roomId]);
        }
        if ((readSent.current.get(msg.roomId) || 0) < msg.lastId) refreshRooms([msg.roomId]);
        return;
      }
      if (msg.type === 'room.cleared') {
        // 1:1 대화에서 나감(이 기기나 같은 계정의 다른 기기): 그 대화의 쓰던 글을 지우고, 보고 있으면 시작점 뒤의 글만 다시 읽습니다.
        clearRoomDrafts(msg.roomId);
        forgetRoom(msg.roomId);
        if (msg.roomId === currentRef.current && !leavingDm.current) loadRoom(msg.roomId, { latest: true }).catch(() => {});
        return refreshRooms([msg.roomId]);
      }
      if (msg.type === 'room.accessLost') {
        roomLoads.current.invalidate(msg.roomId);
        revokeRoomAccess(msg.roomId);
        return refreshRooms([msg.roomId]);
      }
      if (msg.type === 'room.prefs') {
        // 즐겨찾기·알림 끄기를 다른 기기에서 바꿨으면 이 화면의 그 방 한 줄만 고칩니다.
        applyPrefs(msg.roomId, { favorite: msg.favorite, muted: msg.muted, ...(msg.mute ? { mute: msg.mute } : {}) });
        return;
      }
      if (msg.type === 'notify') {
        if (msg.kind === 'invited') notify(tNow('nav.app.invited', { from: msg.from, title: msg.roomTitle }));
        // 서비스 봇(설계안 7.5·3절): 알림 목록에 최근 알림이 없어 앱 안 알림 줄로 알려요(실행하지 못한 요청은 서비스 봇 화면의 [다시 보내기]에 남음).
        const botName = msg.botName || tNow('home.svc.title');
        if (msg.kind === 'svc_bot_removed') notify(tNow('nav.app.svcRemoved', {
          from: msg.from, name: botName, josa: josa(botName, '을/를'), // hangul-ok: phase 4.4 (josa arg of the core helper)
        }));
        if (msg.kind === 'svc_run_expired') notify(tNow('nav.app.svcExpired', { name: botName }));
        if (msg.kind === 'due') notify(msg.phase === 'over' ? tNow('nav.app.dueOver', { body: msg.body }) : tNow('nav.app.dueSoon', { body: msg.body }));
        // 앱 관리자에게 온 가입 신청: 알리고, 대기 수(왼쪽 막대의 가입 신청 단추)를 바로 맞춰요.
        if (msg.kind === 'pending') { notify(tNow('nav.app.pending', { name: msg.name })); refreshRooms(); }
        // 회사 관리자에게 온 같은 회사의 가입 신청: 대기 수를 맞추고, 늘었을 때만 알립니다.
        if (msg.kind === 'org_pending') {
          const count = Math.max(0, Number(msg.count) || 0);
          if (count > orgPendingRef.current) notify(msg.name ? tNow('nav.app.orgPendingNamed', { name: msg.name }) : tNow('nav.app.orgPending'));
          setOrgPending(count);
          return;
        }
        if (msg.kind === 'feedback') notify(tNow('nav.app.feedback'));
        if (msg.kind === 'joined') { refreshSpaces(); return notify(tNow('nav.app.joined', { name: msg.name })); } // 승인을 꺼 둔 동안의 가입
        if (msg.kind === 'turn') notify(turnNotifyText(msg), msg.roomId, 'info', 'flow'); // 내 차례가 된 단계: 누르면 그 방의 진행 현황
        if (msg.kind === 'assign') notify(assignNotifyText(msg), msg.roomId, 'info', 'flow'); // 같은 역할 구성원이 분담을 요청함
        if (msg.kind === 'returned') notify(returnedNotifyText(msg), msg.roomId, 'info', 'flow'); // 분담 요청한 할 일을 돌려보냄(내 할 일로 돌아옴)
        if (msg.kind === 'stage_nominated') notify(stageNominatedNotifyText(msg), msg.roomId, 'info', 'stages'); // 단계 담당자로 지목받음: 누르면 진행 단계의 단계 카드(수락·거절)
        if (msg.kind === 'space_added') notify(tNow('nav.app.spaceAdded', { from: msg.from, name: msg.spaceName }));
        // 방에 초대됨·공간에 더해짐은 오래된 방이 목록에 들어올 수 있어 첫 쪽 끝부터 다시, 그 밖의 알림은 숫자만 바뀌어 받아 둔 쪽을 이어요
        return refreshRooms(undefined, msg.kind === 'invited' || msg.kind === 'space_added');
      }
      // 앱 관리자가 나를 회사 관리자로 정하거나 해제함: 회사 정보와 내 정보를 다시 읽습니다(회사 탭·가입 승인 대기).
      if (msg.type === 'org_changed') {
        loadOrg();
        api('GET', '/api/me').then((r) => { if (r?.user) setUser((u) => (u && u.id === r.user.id ? { ...u, ...r.user } : u)); }).catch(() => {});
        return;
      }
      if (msg.type === 'spaces.changed') {
        loadSpaces().catch(() => {});
        return refreshRooms(undefined, true); // 공간 되살리기 등으로 오래된 방이 들어올 수 있어요
      }
      if (msg.type !== 'rooms.changed') return;
      if (msg.removed && msg.deleted) {
        // 삭제된 방(혼자 남은 구성원이 지움): 목록에서 빼고, 이 화면이 기억해 둔 모습·초안을 지우고, 열어 두었으면 닫습니다.
        setRooms((list) => list.filter((r) => r.id !== msg.removed));
        setArchived((list) => list && list.filter((r) => r.id !== msg.removed));
        clearRoomDrafts(msg.removed);
        forgetRoom(msg.removed);
        const shown = currentRef.current === msg.removed;
        closeRoomView(msg.removed);
        if (shown && deletingRoom.current !== msg.removed) notify(tNow('nav.app.roomDeleted'));
        return;
      }
      if (msg.room) {
        // 바뀐 방 한 줄만 고칩니다(모든 사람이 목록 전체를 다시 읽지 않게). 목록에 없는 방이면 목록을 다시 읽습니다.
        const cur = roomsRef.current.find((r) => r.id === msg.room.id);
        // updatedAt 은 두지 않습니다: 서버는 링크·지침·설정·단계를 바꿀 때도 이 값을 새로 적는데, 이것으로 줄을 세우면 새 메시지가 없던 방이 위로 올라갑니다.
        if (cur && cur.archived === msg.room.archived) setRooms((list) => list.map((r) => (r.id === msg.room.id ? { ...r, ...msg.room, updatedAt: r.updatedAt } : r)));
        else {
          // 쪽으로 받는 중(설계 H4c): 보관한 방은 바로 빼고(첫 쪽 밖 줄은 다시 받아도 남아 있을 수 있어요), 보관을 푼 방·모르는 방은 ids= 로 받아 정렬 자리에 끼워요.
          // 끝까지 받은 쪽 목록도 같아요(그 방이 전에 빠진 방이면 다시 받기의 touch 로는 묻지 않아요).
          if (roomFeed.current?.mode === 'paged') {
            if (msg.room.archived) setRooms((list) => list.filter((r) => r.id !== msg.room.id));
            else roomFeed.current.lookup([msg.room.id]).catch(() => {});
          }
          refreshRooms([msg.room.id]);
        }
        return;
      }
      // room 없는 rooms.changed(보관 바꿈·공간 되살리기·다시 열기 등): 오래된 방이 목록에 들어올 수 있어 첫 쪽 끝부터 다시
      refreshRooms(undefined, true);
    };

    // 다시 연결되면 열어 둔 스레드를 다시 읽습니다(끊긴 사이의 댓글·고침·반응). 그 사이 스레드나 계정이 바뀌었으면 버립니다.
    const reloadOpenThread = () => readThreadPage(threadRef.current, 'refresh');

    // 화면을 다시 읽었을 때 도는 세션 일괄 보관·삭제가 있으면 그 진행부터 보입니다.
    window.room.soloManageState?.().then((st) => { if (st) setSoloJob((c) => c || st); }).catch(() => {});
    const offs = [
      window.room.onEvent(onServer),
      window.room.onConnStatus((st) => {
        if (st === 'connected') {
          loadShared(); // 끊긴 사이 다른 기기에서 바꾼 설정을 맞춥니다.
          setProgress({}); // 끊긴 사이 끝난 AI 진행 줄을 지웁니다. 보고 있는 방의 것은 서버가 다시 알려 줍니다.
          arrived.current = []; // 재연결 전에 모아 둔 글은 새 서버 응답으로 다시 확인합니다.
          roomCache.current.markAllStale(); // 끊긴 사이의 고침·지움을 놓쳤을 수 있으니, 기억해 둔 방은 다음에 열 때 통째로 맞춥니다.
          rosterReconnected(); // 큰 방의 멘션 명단은 다음 입력칸 초점·@ 에 처음부터 다시, 열린 구성원 칸은 첫 쪽부터 다시 받아요
          setPreviewTick((n) => n + 1); // 다른 칸에 미리 보이는 대화는 지금 다시 받습니다.
          typingStore.clear();
          refreshRooms(undefined, true); // 끊긴 사이 사건을 놓쳤을 수 있어 첫 쪽 끝부터 다시 내려가요
          // 서버를 다시 켤 때 모든 앱이 한꺼번에 다시 붙으므로, 바로 보이지 않는 것(내 차례·접속 중인 사람·공간)은 조금씩 흩뜨려 받습니다.
          setTimeout(() => {
            refreshTurn(); // 끊긴 사이에 온 판정 요청·질문이 "내 차례"에 보이게 합니다.
            loadOnline();
            onlineFeed.current?.refresh(); // 현재 접속자 목록도 다시 받아요(끊긴 사이의 접속 사건을 놓쳤을 수 있음)
            loadSpaces().catch(() => {});
          }, 300 + Math.random() * 1700);
          reloadOpenThread();
          flushQueued(); // 끊긴 동안 보낸 글을 순서대로 보냅니다(서버가 clientId 로 한 번만 만듦).
          // 끊긴 사이에 온 글을 다시 읽습니다. 옛 글을 보던 중이면 자리를 지킵니다.
          // 위로 올려 읽던 중이면 보던 글 둘레를 받아 맞춥니다(lib/roomCache.js freshQuery: 앞쪽 글을 버려 자리를 잃지 않게).
          const id = currentRef.current;
          // 열지 못하고 뼈대만 보이던 채널(기억해 둔 화면 없음)은 처음 여는 것처럼 읽습니다(새 글 줄·읽은 위치를 정함).
          const shown = snapRef.current?.room.id === id;
          if (id) loadRoom(id, { checkMembership: true, keepMarker: shown, markNew: true, fresh: shown ? { snap: snapRef.current, stale: true } : undefined, latest: shown }).catch(roomLoadFailed(id)); // 다시 읽기가 실패해도 안내를 맞춤
        }
      }),
      window.room.onFlow?.(({ roomId: id, state }) => {
        // 새로 도착한 확인할 것은 다른 방을 보고 있을 때 알림 줄로 알립니다(그 방을 보고 있으면 진행 줄·창에 바로 보임).
        const known = flowSeen.current.get(id);
        putFlow(id, state);
        if (id === currentRef.current) return;
        const fresh = newArrivals(known, state);
        if (fresh.length) notify(arrivalText(fresh, roomsRef.current.find((r) => r.id === id)?.title), id, 'info', 'flow');
      }) || (() => {}),
      window.room.onActivity(({ roomId, activity: act }) => setActivity((a) => ({ ...a, [roomId]: act }))),
      // 어느 방의 일인지 알리고, 누르면 그 방으로 갑니다.
      window.room.onAiError(({ roomId: id, message }) => {
        const row = roomsRef.current.find((r) => r.id === id);
        const title = row?.title;
        notify(tNow('nav.app.wsFailed', {
        where: title && id !== currentRef.current ? roomPlace(row, title, '의', tNow) : '', // hangul-ok: phase 4.4 (josa arg of the core helper)
        message,
      }), id !== currentRef.current || !aiShownRef.current ? id : null, 'error', 'ai');
      }),
      // 내 AI 기록 줄: 확인 대기 답 수(사이드바), 다른 방의 비공개 대화 답 완료(알림 줄).
      // 앱이 뒤에 있으면 알림 줄 대신 메인 프로세스가 macOS 알림을 띄웁니다.
      window.room.onAiLog?.(({ roomId: id, entry }) => {
        if (!entry || !id) return;
        if (entry.type === 'answer') {
          if (entry.status !== 'pending') answerReviewEdits.current.get(id)?.delete(entry.id);
          clearTimeout(timers.current.reviews);
          timers.current.reviews = setTimeout(() => window.room.aiReviews?.().then((r) => setAiReviews(r || {})).catch(() => {}), 300);
        }
        const key = `${id}:${entry.id}:${entry.type}:${entry.status || ''}`;
        if (finishedSeen.current.has(key)) return;
        if (finishedSeen.current.size > 2000) finishedSeen.current.clear();
        finishedSeen.current.add(key);
        if (document.hasFocus() && !document.hidden && aiDoneToast({ entry, roomId: id, currentId: currentRef.current, aiShown: aiShownRef.current, prefs: prefsRef.current })) {
          notify(aiDoneText(roomsRef.current.find((r) => r.id === id)?.title, roomsRef.current.find((r) => r.id === id)), id, 'info', 'ai');
        }
      }) || (() => {}),
      // 홈의 세션: 지금 하는 일, 끝내지 못함, 다른 화면을 보는 동안 끝난 답(알림 줄. 앱이 뒤에 있으면 메인 프로세스가 macOS 알림을 띄움), 알림을 눌러 그 세션 열기
      window.room.onSoloActivity?.(({ key, activity: act }) => { setSoloActivity((a) => ({ ...a, [key]: act })); if (act) setSoloFailed((f) => forgetFailed(f, key)); }) || (() => {}),
      window.room.onSoloManage?.((p) => setSoloJob((cur) => mergeManage(cur, p))) || (() => {}),
      window.room.onSoloError?.(({ key, message }) => {
        // 보고 있는 세션이면 대화에 오류 줄이 바로 보이므로 빨강 점은 두지 않고, 창이 앞에 있으면 같은 오류를 토스트로 한 번 더 띄우지 않습니다.
        const viewing = soloPanesRef.current.includes(key) && deskVisibleRef.current;
        if (!viewing) setSoloFailed((f) => ({ ...f, [key]: message }));
        if (viewing && document.hasFocus() && !document.hidden) return;
        notify(tNow('nav.app.agentFailed', { subject: agentSubject(parseSolo(key)?.ai), message }), soloKeyRef.current === key && !currentRef.current ? null : key, 'error');
      }) || (() => {}),
      window.room.onSoloLog?.(({ key, entry, name }) => {
        if (!entry || entry.type !== 'ai' || finishedSeen.current.has(`${key}:${entry.id}`)) return;
        if (finishedSeen.current.size > 2000) finishedSeen.current.clear();
        finishedSeen.current.add(`${key}:${entry.id}`);
        const seeing = soloPanesRef.current.includes(key) && deskVisibleRef.current;
        if (!seeing && document.hasFocus() && !document.hidden && prefsRef.current.notifications !== false && !prefsRef.current.dnd) notify(agentAnsweredText(parseSolo(key)?.ai, name), key);
      }) || (() => {}),
      window.room.onOpenSolo?.(({ key, requestId }) => { goHome(); setSoloKey(key); setApprovalFocus({ scope: key, id: requestId }); }) || (() => {}),
      window.room.onKeyAsks?.((list) => setKeyAsks((list || []).length)),
      window.room.onKeyHeld?.((on) => setKeysHeld(!!on)) || (() => {}),
      window.room.onAiNotice(({ roomId, text }) => {
        notify(text);
        if (roomId === currentRef.current) window.room.local(roomId).then(setLocal).catch(() => {});
      }),
      window.room.onApproval((req) => setApprovals((q) => (q.some((r) => r.id === req.id) ? q : [...q, req]))),
      window.room.onApprovalCancel(({ id }) => {
        // 승인 요청에는 기한이 없어 저절로 끝나지 않아요(답함·중단·채널 정리로만 끝남, main.mjs askApproval).
        forgetPromptDraft(id); // 중단·채널 정리로 끝난 요청도 쓰던 답을 메모리에 남기지 않습니다.
        setApprovals((q) => q.filter((r) => r.id !== id));
        setDismissedApprovals((d) => (d.has(id) ? new Set([...d].filter((x) => x !== id)) : d));
      }),
      window.room.onAuthExpired(({ reason } = {}) => {
        // 내가 직접 로그아웃했거나 서버 주소를 바꾼 것(logout)이면 쓰던 글도 지우고 안내를 띄우지 않습니다(expiredNotice 가 빈 글자를 돌려줌).
        // 그 밖의 만료는 쓰던 글·보내지 못한 글을 남기고, 다시 로그인하면 되살린다고 알립니다.
        resetSession(!['logout', 'disabled', ...DELETED_REASONS].includes(reason)); // 사용 중지·삭제된 계정은 다시 로그인할 수 없으니 쓰던 글을 남기지 않습니다
        setAuthNotice(withHeldNote(expiredNotice(reason), reason));
        // 계정이 삭제됐으면 이 Mac 에 남은 다른 계정이 있을 때 그 계정으로 바로 옮겨 갑니다(없으면 로그인 화면).
        if (DELETED_REASONS.includes(reason)) {
          window.room.accounts().then((list) => { const next = (list || []).find((a) => !a.current); if (next) switchAccountRef.current?.(next.id); }).catch(() => {});
        }
      }),
      window.room.onMenu((cmd) => runMenuRef.current?.(cmd)),
      // ai: 승인을 기다리는 알림에서 옴 → 그 방의 내 AI 창(승인 칸)을 엽니다.
      // flow: 내 차례·분담 요청·돌려보냄 macOS 알림 → 앱 안 알림 줄처럼 그 방의 진행 현황을 엽니다.
      // stages: 단계 담당자 지목 macOS 알림 → 그 방의 진행 단계(단계 카드의 수락·거절)를 엽니다.
      window.room.onOpenRoom(({ roomId, messageId, threadId, ai, requestId, flow, stages }) => viaNotice(() => {
        if (flow || stages) return openFlow(roomId, stages ? 'stages' : 'flow');
        openRoom(roomId, messageId, threadId);
        if (requestId) setApprovalFocus({ scope: roomId, id: requestId });
        if (ai) { if (!wideRef.current) setThread(null); openSide('ai'); }
      })),
      // "워크스페이스에 추가했어요" 알림: 채널을 열 때처럼, 쓰던 내용이 있을 수 있는 창(채널 설정·초대 등)은 닫은 뒤에 옮깁니다.
      window.room.onOpenSpace?.(({ spaceId: id }) => viaNotice(() => switchSpace(id))) || (() => {}),
      // 열쇠가 바뀜(새로 받음·바뀜): 방 목록의 미리보기와 내 차례의 제목을 다시 읽고, 보고 있는 방에 "열쇠를 기다리는 중"이던 것이 있으면
      // 그 방과 열어 둔 스레드를 다시 읽어 풀린 내용으로 바꿉니다.
      window.room.onKeysChanged?.(() => {
        refreshRooms(roomsRef.current.filter((r) => r.last?.locked).map((r) => r.id)); // 첫 쪽과 미리보기가 잠겨 있던 뒤쪽 방만 다시(모든 뒤쪽 줄을 다시 묻지 않음)
        refreshTurn();
        // 열쇠가 바뀌면 기억해 둔 다른 방의 풀린 글은 버립니다(다시 잠겼을 수 있음). 보고 있는 방은 아래에서 다시 읽습니다.
        roomCache.current.clear();
        setPreviewTick((n) => n + 1); // 다른 칸에 미리 보이는 대화는 지금 다시 받습니다.
        const s = snapRef.current;
        if (!s) return;
        const waits = (list) => (list || []).some((x) => x?.locked === 'waiting');
        if (s.keyState === 'waiting' || waits(s.messages) || waits(s.pins) || waits(s.artifacts) || waits(s.decisions) || s.room.aiGuideLocked === 'waiting' || s.room.linkLocked === 'waiting') {
          loadRoom(s.room.id, { keepMarker: true, ...(s.hasNewer && s.messages[0] ? { around: s.messages[Math.floor(s.messages.length / 2)].id } : { latest: true }) }).catch(() => {});
        }
        const t = threadRef.current;
        if (t && (waits(t.replies) || t.root?.locked === 'waiting')) {
          readThreadPage(t, 'refresh');
        }
      }) || (() => {}),
      window.room.onPrefs?.(setPrefs) || (() => {}),
      window.room.onVibrancy?.((v) => setPrefs((cur) => ({ ...cur, ...v }))) || (() => {}),
      // 처음 연결한 에이전트를 기본 플랫폼으로 정했을 때(메인이 정함): 알리고 [바꾸기]로 설정 › 에이전트 연결을 엽니다.
      window.room.onDefaultAiSet?.((d) => { if (d?.label) notify(tNow('nav.app.defaultSet', {
          label: d.label, with: withJosa(d.label, '으로로'), // hangul-ok: phase 4.4 (josa arg of the core helper)
        }), null, 'info', 'agents'); }) || (() => {}),
      // 이 Mac 의 방별 상태가 메인 프로세스에서 바뀜(바로 쓰기를 켠 기준 번호가 정해짐): 보고 있는 방이면 반영합니다.
      window.room.onRoomLocal?.((loc) => { if (loc?.roomId && loc.roomId === currentRef.current) setLocal(loc); }) || (() => {}),
      window.room.onBookmarks?.(setBookmarkRefs) || (() => {}),
      window.room.onReminders?.(setReminderRefs) || (() => {}),
      // 다시 알림 여럿이 한꺼번에 시각이 됨: 알림을 누르면 "내 차례"를 엽니다.
      window.room.onOpenTurn?.(() => viaNotice(() => { loadTurnNow(); setOverlay({ type: 'myTurn' }); })) || (() => {}),
      window.room.onUpdate(setUpdate),
    ];
    return () => offs.forEach((off) => off());
  }, [user?.id, refreshRooms, refreshTurn, refreshSpaces, loadRoom, loadOnline, loadSpaces, switchSpace, notify, openRoom, resetSession, goHome, setSoloKey, readThreadPage, putFlow, flushQueued, updateOutbox, loadTurnNow, loadShared, applyShared]);

  useEffect(() => {
    if (user && navigationReady && !config.windowRoomId) window.room.rendererReady?.().catch(() => {});
  }, [user?.id, navigationReady, config.windowRoomId]);

  // 폴더가 지워지는 등 내 AI 준비 상태가 바뀌었는지, 창이 다시 앞에 올 때 확인합니다.
  useEffect(() => {
    const check = () => { if (currentRef.current && snapRef.current?.me) window.room.local(currentRef.current).then((loc) => currentRef.current && setLocal(loc)).catch(() => {}); };
    window.addEventListener('focus', check);
    return () => window.removeEventListener('focus', check);
  }, []);

  // 실패하면 이유를 알려 주고, 부른 쪽에서도 알 수 있게 다시 던집니다.
  async function act(fn) {
    try {
      return await fn();
    } catch (e) {
      notify(e.message, null, 'error');
      throw e;
    }
  }

  async function loadOlder() {
    const s = snapRef.current;
    if (!s?.hasMore || !s.messages.length || !paging.current.begin(s.room.id)) return false;
    setLoadingOlder(s.room.id);
    try {
      const before = s.messages[0].id;
      const older = await api('GET', `/api/rooms/${s.room.id}?before=${before}`);
      const now = snapRef.current;
      const applied = !!now && now.room.id === s.room.id && now.messages[0]?.id === before;
      setSnap((cur) => {
        // 받는 사이 범위가 바뀌었으면(최신 메시지로·찾기 이동·다시 연결) 버립니다. 붙이면 글 순서가 섞이고 사이가 빕니다.
        if (!cur || cur.room.id !== s.room.id || cur.messages[0]?.id !== before) return cur;
        // 이 Mac 에 없는 글은 화면에 그리지 않으므로 쌓아 두지 않습니다(쌓이면 아래의 창 크기 제한이 보이는 글을 밀어냄).
        // 다만 불러온 쪽의 가장 앞 글은 없는 글이어도 남겨, 다음에 그 앞쪽을 이어 불러올 자리로 씁니다(앞서 남겨 둔 자리 글은 뺌).
        const rest = isGone(cur.messages[0]) ? cur.messages.slice(1) : cur.messages;
        const fresh = older.messages.filter((m) => !cur.messages.some((x) => x.id === m.id));
        // 안 읽은 댓글이 걸린 없는 글도 남깁니다(그려지지는 않지만, 끝까지 봤을 때 그 스레드를 읽음으로 알리는 데 씁니다).
        const messages = [...fresh.filter((m, i) => i === 0 || !isGone(m) || m.thread?.unread > 0), ...rest];
        // 위로 많이 올라가면 아래쪽(최신 쪽)을 덜어 냅니다. "최신 메시지로"를 누르면 다시 불러옵니다.
        return messages.length > WINDOW ? { ...cur, messages: messages.slice(0, WINDOW), hasMore: older.hasMore, hasNewer: true } : { ...cur, messages, hasMore: older.hasMore };
      });
      return applied && older.messages.length > 0;
    } catch (e) {
      notify(e.message, null, 'error');
      return false;
    } finally {
      paging.current.end(s.room.id);
      setLoadingOlder((cur) => (cur === s.room.id ? null : cur));
    }
  }

  // 옛 글을 보다가 아래로 내려오면 그 뒤쪽 글을 이어서 불러옵니다.
  async function loadNewer() {
    const s = snapRef.current;
    if (!s?.hasNewer || !s.messages.length || !paging.current.begin(s.room.id)) return false;
    try {
      const after = s.messages[s.messages.length - 1].id;
      const newer = await api('GET', `/api/rooms/${s.room.id}?after=${after}`);
      const now = snapRef.current;
      const applied = !!now && now.room.id === s.room.id && !!now.hasNewer && now.messages[now.messages.length - 1]?.id === after;
      setSnap((cur) => {
        // 받는 사이 범위가 바뀌었으면(최신 메시지로·내 글 보냄·다시 연결) 버립니다. 최신 범위 뒤에 예전 쪽이 붙어 순서가 섞이지 않게.
        if (!cur || cur.room.id !== s.room.id || !cur.hasNewer || cur.messages[cur.messages.length - 1]?.id !== after) return cur;
        const messages = [...cur.messages, ...newer.messages.filter((m) => !cur.messages.some((x) => x.id === m.id))];
        // 아래로 많이 내려오면 위쪽(옛 글)을 덜어 냅니다. 위로 올라가면 다시 불러옵니다.
        return messages.length > WINDOW ? { ...cur, messages: messages.slice(-WINDOW), hasNewer: newer.hasNewer, hasMore: true } : { ...cur, messages, hasNewer: newer.hasNewer };
      });
      return applied && newer.messages.length > 0;
    } catch (e) {
      notify(e.message, null, 'error');
      return false;
    } finally {
      paging.current.end(s.room.id);
    }
  }

  // 즐겨찾기·알림 끄기는 방 목록의 그 방 한 줄만 고칩니다(보관된 방 목록도 함께).
  function applyPrefs(id, p) {
    const fix = (list) => list && list.map((r) => (r.id === id ? { ...r, ...p } : r));
    setRooms(fix);
    setArchived(fix);
  }

  // 방을 열어 둔 상태에서 하는 방 메뉴 동작(방 정보·초대·설정·보관·나가기 등).
  // 분할한 칸의 미리보기 옆 칸에서 고른 일(진행 단계·AI 지침 구역, 판정 내보내기, 결과물 창)도 그 칸을 포커스로 바꾼 뒤 여기서 이어 합니다(inPane).
  function runRoomAction(type, arg) {
    if (type === 'info' || type === 'flow') showRight(type === 'flow' ? 'flow' : null);
    else if (type === 'stages' || type === 'guide' || type === 'members') showRight(type);
    else if (type === 'export') actions.exportDecisions(arg);
    else if (type === 'artifact' || type === 'deleteArtifact') setOverlay({ type, a: arg });
    else openOverlay(type);
  }
  // 미리보기 칸의 옆 칸에서 실제 대화가 필요한 일: 그 칸을 포커스로 바꿔(그 대화가 실제 대화가 됨) 대화를 받은 뒤 이어서 합니다(사이드바 ⋯ 메뉴와 같은 길).
  function inPane(id, type, arg) {
    pendingAction.current = { roomId: id, type, arg };
    openRoom(id);
  }
  // 창 열기. 봇 플랫폼('join')은 창을 띄우지 않고 채널 입력칸의 내 봇 칩(BotChip.jsx)이 플랫폼 칸을 펼칩니다(내 역할은 채널 정보의 구성원 구역 'members').
  function openOverlay(type) {
    // 채널 정보의 자료 읽기 상태에서 [연결 확인]: 설정의 AI 탭
    if (type === 'aiSettings') return setOverlay({ type: 'settings', tab: 'ai' });
    // 작업 폴더·작업 공간 플랫폼의 준비(채널의 폴더 안내): 작업 공간 패널에서 고쳐요(R1)
    if (type === 'workspace') return showAiPane();
    // 채널 설정·봇 지침 고치기: 옆 칸 › 채널 정보 안에서 열어요(r3, 큰 창 대신)
    if (type === 'roomSettings') return showRight('settings');
    if (type === 'guideEdit') return showRight('guideEdit');
    if (type === 'flowStart' && snapRef.current?.me) return setOverlay({ type, roomId: snapRef.current.room.id });
    if (type === 'join') {
      if (!snapRef.current?.me) return;
      setAiSetup(Date.now()); // 채널 입력칸의 내 봇 칩(BotChip.jsx)이 플랫폼 칸을 펼쳐요(작업 공간 패널을 열지 않음)
      return;
    }
    setOverlay({ type });
  }
  // 내 AI 가 필요한 동작(lib/aiFirst.js): 지금 할 수 있으면 바로 하고, 내 AI 가 없거나 아직 일할 수 없으면 내 AI 선택 창부터 엽니다.
  // 고른 뒤 일할 수 있게 되면 선택 창을 닫고 run 을 이어 하고, 고르지 않고 닫거나 다른 대화로 옮기면 cancel 만 부릅니다(쓰던 글·범위는 그 자리에 남음).
  // 보관한 대화처럼 선택 창으로 고칠 수 없는 까닭이면 알리기만 합니다.
  // 이어 하던 동작 안에서 다시 막히면 선택 창으로 돌아가지 않고 까닭만 알립니다(끝없이 되부르지 않게).
  aiGateDeps.current = { notify, openOverlay, showAiPane };
  const withAi = (need, run, cancel) => aiGate.current.withAi(need, run, cancel);
  const settleAiWait = (closed) => aiGate.current.settle(closed);
  // 고르는 동안 대화·준비 상태가 바뀔 때마다 살핍니다(고른 AI 가 일할 수 있게 되면 이어 함, 다른 대화로 옮기면 그만둠).
  useEffect(() => { settleAiWait(false); }, [snap, local]); // eslint-disable-line react-hooks/exhaustive-deps
  // 작업 공간 쪽 기다림(aiFirst openAgent)은 작업 공간 패널(내 AI 칸)을 닫거나 다른 탭으로 바꾸면 끝내요(F1). 좁은 창은 잠깐 연 칸(sidePeek)으로 봐요.
  const aiPaneShown = sideNarrowRef.current ? sidePeek?.tab === 'ai' : aiOpen;
  useEffect(() => { if (!aiPaneShown) aiGate.current.paneClosed(); }, [aiPaneShown]);
  // 업데이트 시작: 누른 즉시 진행 줄을 "준비하고 있어요"로 바꾸고, 그 뒤는 메인 프로세스의 진행 이벤트로 그립니다.
  // 받는 중에 다시 눌러도 메인이 두 번 시작하지 않습니다.
  // confirmFirst: 내 AI 가 일하는 중이라 화면의 확인 창을 건너뛰었으면 true(그 사이 일이 끝났으면 메인이 평범하게 한 번 묻습니다).
  function startUpdate(confirmFirst = false) {
    const busy = updateProgRef.current && updateProgRef.current.stage !== 'failed';
    if (busy) return;
    const revision = ++updateRevision.current;
    setUpdateProg({ stage: 'prepare' });
    window.room.installUpdate(confirmFirst === true).then(progress => {
      // 옮기기를 묻고 [나중에]를 고르면 진행이 없어(null) 진행 줄을 걷습니다. 내가 미룬 업데이트(postponed)는 오류가 아닌 알림으로.
      if (progress?.postponed) notify(progress.notice);
      if (updateRevision.current === revision) setUpdateProg(progress?.stage ? progress : null);
    }).catch(e => {
      if (updateRevision.current === revision) setUpdateProg(null);
      notify(e.message, null, 'error');
    });
  }
  // 진행 줄의 [다시 시도]: 앱이 이 폴더를 바꿀 수 없어 멈췄으면(no_write) 같은 실패를 되풀이하지 않고 설치 명령 복사 창을 엽니다.
  function retryUpdate() {
    if (updateProgRef.current?.code === 'no_write' && update?.version) return setOverlay({ type: 'update' });
    startUpdate();
  }
  // 응용 프로그램 폴더 밖(다운로드·macOS 임시 위치)에서 열린 앱: 메인이 옮길지 묻고 옮깁니다(앱이 다시 열림). 실패하면 메인이 알리고 진행 줄에 남깁니다.
  function moveApp() {
    window.room.moveApp().catch((e) => notify(e.message, null, 'error'));
  }
  // 보조 패널을 열어 대화 정보 탭을 고릅니다(toggle 이면 대화 정보 탭을 보고 있을 때 칸 전체를 닫음). section 을 주면 그 구역(확인할 것·진행 단계·AI 지침)을 펼쳐 보입니다.
  // 좁은 창에서 스레드가 열려 있으면 스레드를 닫고 보입니다.
  function showRight(section = null, toggle = false, taskId = null, extra = null) {
    const r = rightRef.current;
    const had = !!threadRef.current && !wideRef.current;
    const closing = toggle && !had && r.open;
    // 좁은 창에서는 왼쪽 방 목록을 먼저 접어 채팅과 정보 패널이 같은 창 안에서 나란히 보일 공간을 만듭니다(열 때만, 닫을 때는 목록을 건드리지 않음).
    // 대화 칸이 CHAT_WITH_PANES(480px)보다 좁아질 창이면 접어요(최종 디자인 검토 G13: 960px 창에서 대화 칸이 370px 로 줄어 말풍선이 세 줄로 접혔음).
    if (!closing && !config.windowRoomId && !sideHidden && listFoldNeeded({ width: sideW, info: true, infoWidth: aiWidth })) toggleSidebar();
    if (!wideRef.current) setThread(null); // 좁은 창에서는 스레드를 닫고 방 정보를 보입니다(넓으면 나란히).
    if (closing) return openSide(null);
    if (section) setInfoFocus({ ...extra, section, roomId: currentRef.current, nonce: Date.now(), taskId:Number.isSafeInteger(taskId) ? taskId : null });
    openSide('info');
  }
  // 채널 작업 공간 칸의 [넓게 보기]: 그 작업 공간의 세션 줄을 에이전트 탭의 탭으로 열고(이미 열려 있으면 그 탭으로) 그리로 가요.
  async function openWide(id, ai) {
    try {
      let rows = (await window.room.soloList(false, true)).rows || [];
      const find = (list) => { const mine = list.filter((r) => r.channel?.workspace && r.channel.roomId === id); return mine.find((r) => r.ai === ai) || mine[0]; };
      let row = find(rows);
      if (!row) { rows = (await window.room.soloList(true, false)).rows || []; row = find(rows); }
      if (!row) { notify(tNow('ai.wide.none')); return; }
      if (row.home && !row.homeOk) await window.room.soloAllowHome(row.key);
      goHome();
      setSoloKey(row.key);
    } catch (e) { if (e.code !== 'cancelled') notify(e.message, null, 'error'); }
  }
  // 알림 줄·홈에서 그 방의 내 AI 창으로 갑니다.
  function openAi(id) {
    if (id !== currentRef.current) openRoom(id);
    showAiPane();
  }
  // 보조 패널을 열어 내 AI 탭을 고릅니다. 넓은 창이면 열어 둔 스레드와 나란히, 좁으면 예전처럼 스레드를 닫습니다.
  function showAiPane() {
    // 좁은 창에서는 왼쪽 방 목록을 먼저 접어 채팅과 내 AI가 겹치지 않게 합니다.
    if (!config.windowRoomId && !sideHidden && listFoldNeeded({ width: sideW, ai: true })) toggleSidebar();
    if (!wideRef.current) setThread(null);
    openSide('ai');
  }
  // 알림·내 차례에서 그 방의 진행 현황으로 갑니다(다른 방이면 그 방을 연 다음에). section 'stages': 단계 담당자 지목처럼 진행 단계 구역으로.
  function openFlow(id, section = 'flow') {
    if (config.windowRoomId === id) setPopoutDesk(false); // 별도 창이 홈을 보던 중이면 채널로 돌아갑니다. 지금 보고 있는 채널이어도 열려 있던 창(내 차례 등)은 닫습니다(다른 채널은 openRoom 이 닫음).
    if (id === currentRef.current && snapRef.current?.room.id === id) { setOverlay(null); return showRight(section); }
    pendingAction.current = { roomId: id, type: section };
    openRoom(id);
  }

  // 대화를 모두 읽음으로(방 메뉴의 '모두 읽음으로 표시'와 대화 목록 머리의 '모두 읽음으로 표시'가 같은 길을 씀). 실패하면 던집니다.
  async function readRoomAll(id) {
    const r = await api('POST', `/api/rooms/${id}/read`, { all: true });
    readSent.current.set(id, Math.max(readSent.current.get(id) || 0, r.lastId || 0));
    setRooms((list) => list.map((x) => (x.id === id ? { ...x, unread: 0, mentions: 0 } : x)));
    if (id === currentRef.current) setMarker(null);
  }
  async function readRoomsAll(ids) {
    const results = await Promise.allSettled(ids.map((id) => readRoomAll(id)));
    const failed = results.filter((x) => x.status === 'rejected').length;
    notify(readAllNote(ids.length - failed, failed, ids.map((id) => roomsRef.current.find((r) => r.id === id))), null, failed ? 'error' : undefined);
  }
  // 방 메뉴(⋯): 사이드바의 방 줄과 방 머리글이 함께 씁니다. 다른 방의 일이면 그 방을 연 다음에 이어서 합니다.
  async function roomAction(id, type) {
    const row = roomsRef.current.find((r) => r.id === id) || (archivedRef.current || []).find((r) => r.id === id);
    if (type === 'svcBots') return setOverlay({ type: 'svcBotsRoom', roomId: id }); // 방 머리 서비스 봇 칩(r3 결정 D6, 머리 ⋯ 에는 없음)
    // 옆에 나란히 열기(한 작업 공간): 채팅 책상을 에이전트 책상 오른쪽에 나란히 놓고 그 채팅을 열어요.
    if (type === 'beside') { actWork({ type: 'place', kind: 'chat', side: placeSide }); return openRoom(id); }
    // 새 창에서 열기(목록 줄 ⋯·우클릭, U-029): 채널 머리의 ↗ 와 같은 일
    if (type === 'newWindow') return window.room.openRoomWindow(id).catch((e) => notify(e.message, null, 'error'));
    try {
      if (type === 'favorite' || type === 'mute') {
        const patch = type === 'favorite' ? { favorite: !row?.favorite } : { muted: !row?.muted };
        const { prefs: p } = await api('PATCH', `/api/rooms/${id}/prefs`, patch);
        applyPrefs(id, p);
        if (type === 'mute') notify(tNow(p.muted ? 'nav.app.muted' : 'nav.app.unmuted', {
        where: thisRoom(row, '의', tNow), // hangul-ok: phase 4.4 (josa arg of the core helper)
      }));
        return;
      }
      if (type === 'readAll') return void await readRoomAll(id);
    } catch (e) {
      return notify(e.message, null, 'error');
    }
    if (type === 'leaveDm') return setOverlay({ type: 'leaveDm', roomId: id, name: row?.dm?.name || row?.title || '' });
    if (type === 'deleteRoom') return setOverlay({ type: 'deleteRoom', roomId: id, title: row?.title || '' });
    if (id === currentRef.current && snapRef.current?.room.id === id) {
      // 지금 보고 있는 방이면 방 정보는 열려 있을 때 닫고, 닫혀 있을 때 엽니다.
      if (type === 'info' || type === 'flow') return showRight(type === 'flow' ? 'flow' : null, true);
      return runRoomAction(type);
    }
    pendingAction.current = { roomId: id, type };
    openRoom(id);
  }

  // 1:1 대화 열기: 이미 있으면 그 대화로, 없으면 새로 만들어 들어갑니다.
  async function openDm(userId) {
    const from = currentRef.current;
    try {
      const s = await api('POST', '/api/dm', { userId });
      await loadRooms();
      // 만드는 사이 다른 방으로 옮겼으면 끌고 가지 않고, 눌러서 열 수 있는 알림만 띄웁니다.
      if (currentRef.current !== from && currentRef.current !== s.room.id) { const who = s.room.dm?.name || ''; return notify(tNow(who ? 'nav.app.dmMadeWith' : 'nav.app.dmMade', { who }), s.room.id); }
      openRoom(s.room.id);
    } catch (e) {
      notify(e.message, null, 'error');
    }
  }

  const roomId = currentId;
  // 최신 메시지로: 찾기·알림으로 옮겨 온 글 표시(focus)를 지웁니다. 남겨 두면 그 글이 최신 범위에 없어 "불러오는 중"으로 보이고 단추가 가려집니다.
  const goLatest = () => { setFocus(null); return loadRoom(roomId, { keepMarker: true, latest: true }).catch((e) => notify(e.message, null, 'error')); };

  // ---------- 보낼 줄: 보내자마자 보이기
  // 서버가 받으면 진짜 글로 바꿉니다(이벤트가 먼저 왔으면 이미 바뀌어 있음). 줄의 key 는 cid 그대로라 같은 자리에서 바뀝니다.
  function settleSent(it, messages) {
    const real = messages[0];
    if (real && !it.threadId) {
      const cur = snapRef.current;
      if (cur && cur.room.id === it.roomId) {
        if (cur.hasNewer) loadRoom(it.roomId, { keepMarker: true, latest: true }).catch(() => {});
        else setSnap((s) => { const n = appendPosted(s, it.roomId, messages); return !n || n === s ? s : { ...n, messages: tagCid(n.messages, real.id, it.cid) }; });
      }
    }
    if (real && it.threadId) {
      const reply = { ...real, cid: it.cid };
      const shown = threadRef.current;
      if (shown?.roomId === it.roomId && shown.rootId === it.threadId && shown.hasNewer) readThreadPage(shown, 'latest');
      setThread((cur) => (cur && !cur.hasNewer && cur.roomId === it.roomId && cur.rootId === it.threadId && cur.replies ? { ...cur, replies: tagCid(cur.replies.some((x) => x.id === real.id) ? cur.replies : [...cur.replies, reply], real.id, it.cid) } : cur));
      setSnap((s) => applyThreadPost(s, it.roomId, real, messages));
    }
    if (real && it.also) sendThreadCopy(it.roomId, it.also);
    updateOutbox((list) => list.filter((x) => x.cid !== it.cid));
  }
  // "채널에도 보내기" 사본: 멘션·봇 호출 없이 meta 를 새로 만들어 채널 본문에 한 번. 실패해도 스레드 답글은 그대로예요.
  async function sendThreadCopy(toRoom, also) {
    try { await api('POST', `/api/rooms/${toRoom}/messages`, { kind: 'chat', body: also.body, meta: { fromThread: also.rootId, ...(also.files ? { fromThreadFiles: also.files } : {}) } }); }
    catch (e) { notify(e.message || tNow('nav.app.postFailed'), null, 'error'); }
  }
  async function sendOne(cid) {
    const it = outboxRef.current.find((x) => x.cid === cid);
    if (!it || it.state !== 'sending') return;
    const gen = sessionGen.current;
    try {
      const r = await api('POST', `/api/rooms/${it.roomId}/messages`, it.body);
      if (gen === sessionGen.current) settleSent(it, r?.messages || []);
    } catch (e) {
      if (gen !== sessionGen.current) return;
      updateOutbox((list) => applyFail(list, cid, e, connectedRef.current, roomsRef.current.find((r) => r.id === it.roomId)));
      // 연결은 붙어 있는데 요청만 닿지 못했으면(또는 늦게 실패해 연결 알림이 이미 지나갔으면) 다시 보낼 계기가 없으니 잠시 뒤 스스로 보냅니다.
      const after = outboxRef.current.find((x) => x.cid === cid);
      if (after?.state === 'queued' && connectedRef.current) {
        stopRetry(cid);
        retryTimers.current.set(cid, setTimeout(() => {
          retryTimers.current.delete(cid);
          const cur = outboxRef.current.find((x) => x.cid === cid);
          if (gen !== sessionGen.current || cur?.state !== 'queued' || !connectedRef.current) return; // 끊겼으면 다시 붙을 때 보냄
          updateOutbox((list) => list.map((x) => (x.cid === cid ? { ...x, state: 'sending' } : x)));
          deliverRef.current?.(cid);
        }, retryDelay(after.tries)));
      }
    }
  }
  function deliver(cid) {
    const it = outboxRef.current.find((x) => x.cid === cid);
    if (!it) return;
    const key = `${it.roomId}:${it.threadId || ''}`;
    const run = (sendChains.current.get(key) || Promise.resolve()).then(() => sendOne(cid));
    sendChains.current.set(key, run.catch(() => {}));
  }
  // 입력칸에서 보낸 일반 글을 줄에 넣고 곧바로 돌아갑니다(입력칸은 바로 비고, 글은 방에 "보내는 중"으로 보임).
  function enqueue(toRoom, threadId, body, view, also = null) {
    const it = outItem({ roomId: toRoom, threadId, body, text: view.text, files: view.files, me: userRef.current, connected: connectedRef.current, also });
    updateOutbox((list) => [...list, it]);
    // 옛 글을 보던 중이면 최신 쪽으로 돌아와 내 글을 보여 줍니다.
    if (!threadId && snapRef.current?.room.id === toRoom && snapRef.current.hasNewer) loadRoom(toRoom, { keepMarker: true, latest: true }).catch(() => {});
    if (it.state === 'sending') deliver(it.cid);
    return Promise.resolve();
  }
  function retrySend(cid, withoutReply = false) {
    stopRetry(cid);
    updateOutbox(list => list.map(item => {
      if (item.cid !== cid) return item;
      let body = item.body;
      if (withoutReply && item.code === 'reply_unavailable') {
        const { replyTo, ...meta } = body.meta || {};
        const { expectedQuestionRev, questionBasis, ...ordinary } = body;
        body = { ...ordinary, meta };
      }
      return { ...item, body, state: connectedRef.current ? 'sending' : 'queued', error: '', code: '' };
    }));
    if (connectedRef.current) deliver(cid);
  }
  const discardSend = (cid) => { stopRetry(cid); updateOutbox((list) => list.filter((x) => x.cid !== cid)); };
  deliverRef.current = deliver;

  const applyUpdated = (rid, id, message) => {
    if (!message || message.id !== id) return;
    setSnap((s) => (s && s.room.id === rid ? applyRoomEvent(s, 'message.updated', message) : s));
    setThread((t) => (t && t.roomId === rid ? applyThreadEvent(t, 'message.updated', message) : t));
  };
  const actions = {
    // 일반 글(view 가 있음)은 보낼 줄로: 보내자마자 보이고, 실패·끊김은 그 자리에서 다룹니다. 질문은 지금처럼 서버가 받은 뒤에 붙입니다.
    // 글을 보내면 그 대화의 미리보기 탭은 고정 탭이 돼요(U-039, lib/chatDesk.js 'pin').
    post: (body, view, retry = false) => (chatAct.current({ type: 'pin', room: roomId }), view && body.kind === 'chat' ? enqueue(roomId, null, body, view) : act(async () => {
      const messages = body.kind === 'question' && body.clientId ? await postQuestion(api, roomId, body, retry)
        : (await api('POST', `/api/rooms/${roomId}/messages`, body)).messages;
      const outcome = postOutcome(snapRef.current, roomId);
      if (outcome === 'ignore') return; // 보내는 사이 다른 방으로 옮겼으면 그 방 화면에 붙이지 않습니다(서버에는 보낸 방에 저장됨).
      if (outcome === 'latest') return goLatest(); // 옛 글을 보던 중이면 최신 쪽으로 돌아와 내 글을 보여 줍니다.
      setSnap((s) => appendPosted(s, roomId, messages));
    })),
    // 고치기·지우기는 응답으로 받은 글을 바로 반영합니다(실시간 연결이 다시 붙는 중이어도 화면이 옛 내용으로 남지 않게. 뒤에 같은 이벤트가 와도 결과는 같음).
    // picks: 고치기 입력칸이 정한 부른 사람·AI·@ALL(lib/mentionPick.js editMentions). AI 를 다시 부르면 서버가 새 판에 맞게 호출을 겁니다.
    edit: (m, body, picks = null) => act(async () => applyUpdated(roomId, m.id, (await api('PATCH', `/api/rooms/${roomId}/messages/${m.id}`,
      editRequest(m, body, picks, snapRef.current?.room?.kind === 'dm')))?.message)),
    remove: (m) => setOverlay({ type: 'deleteMessage', m }),
    // files: 판정에 붙이는 첨부(이미 방에 올린 번호). 내 AI 판정 초안에서 판정할 때만 옵니다(첨부를 받는 서버에서만 보임).
    decide: (m, outcome, note, expectedAnswerRev, files) => act(() => api('POST', `/api/rooms/${roomId}/decisions`, { requestId: m.id, outcome, note, expectedAnswerRev, ...(files?.length ? { files } : {}) })),
    redraft: (m) => setOverlay({ type: 'redraft', m }),
    stage: (stage) => act(() => api('PATCH', `/api/rooms/${roomId}`, { stage })),
    open: (type) => openOverlay(type),
    // 머리 줄의 보조 패널 단추('side'): 열려 있으면 칸 전체를 닫고, 닫혀 있으면 기본 탭(내 AI, 쓸 수 없는 대화는 대화 정보)으로 엽니다.
    // 'ai'(답 알림 줄의 [확인] 등): 내 AI 탭을 보고 있으면 닫고, 아니면 내 AI 탭을 고릅니다. 'info'·'flow': 대화 정보 탭(showRight).
    // 좁은 창에서 스레드가 열려 있으면(칸이 숨어 있음) 스레드를 닫고 칸을 보여 줍니다.
    togglePanel: (name) => {
      if (name === 'info' || name === 'flow') return showRight(name === 'flow' ? 'flow' : null, true);
      const r = rightRef.current;
      const tab = name === 'ai' ? 'ai' : defaultSideTab(!!snapRef.current?.me);
      if (threadRef.current && !wideRef.current) {
        setThread(null);
        openSide(tab);
      } else openSide((name === 'ai' ? r.ai : r.ai || r.open) ? null : tab);
    },
    react: (m, emoji) => act(async () => {
      const { reactions } = await api('POST', `/api/rooms/${roomId}/messages/${m.id}/reactions`, { emoji });
      const change = (x) => (x.id === m.id ? { ...x, reactions } : x);
      setSnap((s) => (s && s.room.id === roomId ? { ...s, messages: s.messages.map(change) } : s));
      setThread((t) => (t && t.roomId === roomId ? { ...t, root: t.root && change(t.root), replies: t.replies && t.replies.map(change) } : t));
    }).catch(() => {}),
    pin: (m, on) => act(async () => {
      const { pins } = await api('POST', `/api/rooms/${roomId}/messages/${m.id}/pin`, { on });
      setSnap((s) => (s && s.room.id === roomId ? { ...s, pins } : s));
      notify(on ? tNow('nav.app.pinned', { where: roomWord(snapRef.current?.room, '', tNow) }) : tNow('nav.app.unpinned'));
    }).catch(() => {}),
    // 놓친 내용 요약: 내 AI 에게 맡기고 "내 AI" 창을 엽니다. 결과는 그 창(이 Mac)에만 남습니다.
    // 요약은 참고 폴더 없이도 하므로(orchestrator 의 summary) AI 만 골라 두면 됩니다. 없으면 선택 창부터 열고 고른 뒤 요약합니다.
    summarize: () => {
      const m = missed;
      if (!m || m.roomId !== roomId) return undefined;
      const go = async () => {
        try {
          const provider = snapRef.current?.me?.ai;
          if (!await botConsent.summary(provider, roomId) || snapRef.current?.room.id !== roomId || snapRef.current?.me?.ai !== provider) return;
          await window.room.aiSummarize(roomId, m.afterId);
          setMissed(null);
          showAiPane();
        } catch (e) {
          notify(e.message, null, 'error');
        }
      };
      if (!aiNeedBlock('ai', snapRef.current, localRef.current)) return go();
      withAi('ai', go);
      return undefined;
    },
    // 판정에서 Jira 티켓 초안: "ai" 는 내 AI 입력칸에 요청 글을 채우기만 하고(보내지 않음), "copy" 는 초안을 복사합니다.
    // 반영 확인(lib/reflectCheck.js): "reflect" 는 판정의 MR·Jira 주소를 읽기만 해서 상태를 알려 달라는 요청 글을 같은 입력칸에 채우고,
    // "reflectPost" 는 사람이 확인해 적은 한 줄을 그 판정 질문의 스레드에 일반 답글로 올립니다(잠긴 글로 올라감).
    ticket: async (m, mode, text) => {
      if (mode === 'reflectPost') {
        const key = `${roomId}:${m.id}:${text}`;
        const clientId = reflectCids.current.get(key) || newCid();
        reflectCids.current.set(key, clientId);
        await act(() => api('POST', `/api/rooms/${roomId}/messages`, { kind: 'chat', body: text, threadId: m.meta?.questionId, clientId }));
        reflectCids.current.delete(key);
        return notify(tNow('nav.app.threadPosted'));
      }
      const generation = sessionGen.current;
      try {
        const s = snapRef.current;
        const data = await api('GET', `/api/rooms/${roomId}/decisions/export?requestId=${m.id}`);
        if (generation !== sessionGen.current || snapRef.current?.room.id !== roomId) return;
        const record = data.decisions.find(d => d.requestId === m.id);
        if (!record || record.locked) return notify(tNow('nav.app.noRecord'));
        const facts = ticketFacts({ roomTitle: s.room.title, request: m, question: record.question, answer: record.answer, answerRecord: record });
        if (mode === 'copy') {
          await window.room.copyText(ticketDraft(facts));
          return notify(tNow('nav.app.ticketCopied'));
        }
        const links = mode === 'reflect' ? reflectLinks([facts.note, facts.question, facts.answer]) : null;
        if (links && !links.length) return notify(tNow('nav.app.noLinks'));
        // 작업 공간 입력칸에 채우므로, 작업 공간 플랫폼이 없거나 실행할 수 없으면 작업 공간 패널부터 열고 고친 뒤 채웁니다.
        const fill = () => { showAiPane(); setAiPrefill({ roomId, text: links ? reflectPrompt(facts, links) : ticketPrompt(facts), nonce: Date.now() }); };
        withAi('agent', fill); // 작업 공간 입력칸에 채우므로 작업 공간 플랫폼으로 봐요(봇이 쉬어도 됨)
        return true;
      } catch (e) {
        notify(e.message, null, 'error');
      }
    },
    // 방에서 고른 글로 작업 공간에 묻기: 작업 공간 패널 입력칸에 고른 글을 붙여요(옛 "작업 맡기기" 대화 상자는 3b단계에 없앰).
    // postedFiles: 고른 글에 달려 있던 채널 파일({ messageId, fileId }). 고른 글과 함께 입력칸에 붙여요.
    askAi: (quotes, decisionMessageId = null, postedFile = null, postedFiles = null) => {
      if (!quotes?.length && !decisionMessageId && !postedFile) return;
      withAi('agent', () => {
        showAiPane();
        setAiPrefill({ roomId, ...(postedFile ? { postedFile } : decisionMessageId ? { decisionMessageId } : { quotes, ...(postedFiles?.length && { postedFiles }) }), nonce: crypto.randomUUID() });
      });
    },
    // 결정 내보내기: 방 전체 판정을 서버에서 받아 Markdown 으로 만들어 파일로 저장하거나 복사합니다.
    exportDecisions: async (mode) => {
      const generation = sessionGen.current;
      const read = (method, path) => {
        if (generation !== sessionGen.current) throw new Error(tNow('nav.app.exportAborted'));
        return api(method, path);
      };
      try {
        const data = await read('GET', `/api/rooms/${roomId}/decisions/export`);
        if (generation !== sessionGen.current) return;
        if (!data.decisions.length) return notify(tNow('nav.app.noExport'));
        const bases = await readDecisionBases(read, roomId, data.decisions);
        if (generation !== sessionGen.current) return;
        const shown = snapRef.current?.room?.id === roomId ? snapRef.current.room : roomsRef.current.find((r) => r.id === roomId) || null; // 이름이 없을 때의 대체 이름
        const md = decisionsMarkdown(data, bases, shown);
        if (mode === 'copy') {
          await window.room.copyText(md);
          return notify(tNow('nav.app.exportCopied', { n: data.decisions.length }));
        }
        const path = await window.room.saveText(exportFileName(data.room.title, new Date(), shown), md);
        if (path) notify(tNow('nav.app.exportSaved', { n: data.decisions.length }));
      } catch (e) {
        if (generation === sessionGen.current) notify(e.message, null, 'error');
      }
    },
    // 스레드 답글을 채널에도 함께 올리기: 답글이 서버에 닿은 뒤에 같은 글을 채널 본문에 한 번 더 보내요(답글이 실패하면 사본도 보내지 않음).
    // 사본에는 멘션·봇 호출·첨부를 넣지 않아요(알림·봇 호출이 두 번 가지 않게, 이미 답글에 붙은 파일은 서버가 다시 붙이지 못함). 첨부는 "파일 N개" 표시만(meta.fromThreadFiles).
    postThread: (body, view) => {
      chatAct.current({ type: 'pin', room: roomId });
      const { alsoChannel, ...rest } = body;
      const rootId = threadRef.current?.rootId;
      const also = alsoChannel && rootId != null && body.kind === 'chat' ? { rootId, body: body.body, files: (body.files || []).length } : null;
      return actions.postThreadOnly(rest, view, also);
    },
    postThreadOnly: (body, view, also = null) => (view && body.kind === 'chat' && threadRef.current ? enqueue(roomId, threadRef.current.rootId, body, view, also) : act(async () => {
      const t = threadRef.current;
      const { messages } = await api('POST', `/api/rooms/${roomId}/messages`, { ...body, threadId: t.rootId });
      const reply = messages[0];
      if (also) sendThreadCopy(roomId, also);
      if (t.hasNewer && t.viewId === threadRef.current?.viewId) readThreadPage(t, 'latest');
      setThread((cur) => (cur && !cur.hasNewer && cur.roomId === roomId && cur.rootId === t.rootId && cur.replies && !cur.replies.some((x) => x.id === reply.id) ? { ...cur, replies: [...cur.replies, reply] } : cur));
      setSnap((s) => applyThreadPost(s, roomId, reply, messages));
    })),
    retrySend,
    discardSend,
  };

  // 계정 전환(왼쪽 아래 계정 메뉴·로그인 화면): id 가 있으면 그 계정으로, null 이면 지금 계정을 세워 두고 다른 계정을 추가(로그인 화면).
  // 지금 계정은 로그아웃하지 않고 이 Mac 에 세워 둡니다(메인 프로세스). 화면은 로그아웃처럼 비운 뒤 새 계정으로 다시 채웁니다.
  // 일하는 중이라 묻는 창이 떠 있는 동안은 아직 바꾸는 중이 아니에요: 서비스 봇 화면·메모를 그대로 두어 취소하면 고치던 글이 남아요.
  // 사용자가 바꾸기로 한 뒤에야 "바꾸는 중"(옛 계정 요청을 막고 그 응답은 버림)으로 표시해요.
  const switchAsking = useRef(false);
  const switchAccountRef = useRef(null);
  async function switchAccount(id) {
    if (switchingAccount || switchAsking.current) return;
    switchAsking.current = true;
    let go;
    try { go = await window.room.switchAccountAsk(id); } catch (e) { notify(e.message, null, 'error'); return; } finally { switchAsking.current = false; }
    if (!go) return;
    setSwitchingAccount(true);
    let r;
    try { r = await window.room.switchAccount(id, { asked: true }); } catch (e) { notify(e.message, null, 'error'); return; } finally { setSwitchingAccount(false); }
    if (!r || r.status === 'cancelled') return;
    if (user) resetSession(false);
    if (r.status === 'ok' && r.user) {
      const serverUrl = r.serverUrl || config.serverUrl;
      settleHeldDrafts(serverUrl, r.user.id);
      setAuthNotice('');
      setConfig((c) => ({ ...c, serverUrl, lastEmail: r.user.email }));
      setUser(r.user);
      notify(tNow('nav.app.switched', { name: r.user.name }));
      return;
    }
    if (r.email) setConfig((c) => ({ ...c, serverUrl: r.serverUrl || c.serverUrl, lastEmail: r.email }));
    setAuthNotice(r.status === 'offline' ? tNow('nav.app.acctOffline') : r.status === 'none' ? '' : tNow('nav.app.acctExpired'));
  }

  switchAccountRef.current = switchAccount;

  // 앱을 켤 때 확인하지 못한 삭제 결과를 다시 물어요(로그인 화면의 [삭제 결과 확인]).
  async function checkDeletion() {
    try {
      const result = await window.room.checkAccountDeletion();
      setDeletionUnconfirmed(false);
      setAuthNotice(withHeldNote(expiredNotice(DELETION_RESULT_NOTICE[result?.state] || 'logout'), ''));
    } catch (e) { setAuthNotice(e.message); }
  }

  async function logout() {
    // 메인이 늘 확인 창을 띄워요(일하는 중이면 그 사실도 알림). 취소하면(false) 그대로 두고, 요청이 실패해도 로그아웃한 것으로 치지 않고 알려요.
    let done;
    try { done = await window.room.logout(); } catch (e) { notify(e?.message || tNow('nav.app.logoutFailed'), null, 'error'); return; }
    if (done === false) return;
    resetSession(false); // 직접 로그아웃: 쓰던 글도 지웁니다.
  }

  if (boot === 'loading') return <BootScreen />;
  if (boot === 'offline') {
    return (
      <ConnectScreen serverUrl={config.serverUrl} tries={connectTries} onRetry={tryRestore}
        onOtherAccount={async () => { await window.room.forgetLogin().catch(() => {}); setBoot('ready'); }} />
    );
  }

  if (!user) {
    return (
      <Auth serverUrl={config.serverUrl} lastEmail={config.lastEmail} notice={authNotice || (invitePending && !config.windowRoomId ? tNow('nav.app.inviteSignIn') : '')} onSwitchAccount={switchAccount} onDeletionCheck={deletionUnconfirmed ? checkDeletion : undefined}
        onLoggedIn={(u) => {
          settleHeldDrafts(config.serverUrl, u.id); // 다른 계정이 로그인하면 남겨 둔 글을 화면에 올리기 전에 지웁니다.
          setAuthNotice('');
          setConfig((c) => ({ ...c, lastEmail: u.email }));
          setUser(u);
        }} />
    );
  }

  const close = () => setOverlay(null);
  const updateRoomTasks = (list) => setSnap((s) => (s && s.room.id === snap?.room.id && Array.isArray(list) ? { ...s, tasks: list } : s));
  // 진행 단계 동작(넘기기·할 일 없음)의 응답을 이벤트를 기다리지 않고 바로 반영합니다(그 사이 단추가 다시 눌리지 않게).
  // patch 가 함수면 지금 상태를 보고 정해요(null 이면 그대로 둠): 늦게 온 응답이 더 새 상태를 덮지 않게 할 때 써요.
  const patchWith = (s, patch) => { const next = typeof patch === 'function' ? patch(s) : patch; return next ? { ...s, ...next } : s; };
  const patchRoom = (id, patch) => setSnap((s) => (s && s.room.id === id ? patchWith(s, patch) : s));
  const homeShown = (!snap && !currentId && !config.windowRoomId && mainView === 'work') || (config.windowRoomId && popoutDesk);
  deskVisibleRef.current = !!(agentShown ?? homeShown); // .home-workarea 의 hidden 과 같은 식
  // 에이전트 쪽(Home: 목록 SessionList·책상)은 한 번 그린 뒤로는 숨겨 둔 채 남겨요: 탭이 0개인데 채팅 목록으로 바꿨다 돌아와도 목록의 스크롤·고른 줄이 그대로(.app 자식 순서·터미널 트리는 그대로).
  const homeWanted = homeShown || desk.tabs.length > 0 || list === 'agent' || agentShown;
  if (homeWanted) homeKept.current = true;
  // 바로 앞 렌더의 둘째 칸이 에이전트 목록이었는지(목록 축): 막대로 채팅 목록으로 바꿀 때는 움직이지 않고, ⌘\ 로 여닫을 때만 움직여요(포커스와 상관없이).
  homeShownBefore.current = config.windowRoomId ? !!homeShown : list === 'agent';
  const openThreadNow = !homeShown && snap && thread && thread.roomId === snap.room.id ? thread : null;
  // 채팅 칸마다 최소 너비(lib/layout.js chatPaneMin): 본문 + 열어 둔 옆 칸(실제 채팅 칸은 기억한 열림·스레드, 미리보기 칸은 그 대화의 기억값).
  // 나눔선·⌘⌥[ 가 칸을 이보다 좁히지 않아 옆 칸이 본문 옆에 나란히 놓여요. 창이 모자라면 포커스 칸만, 그래도 안 되면 본문만 지켜요(lib/sessionGeometry.js).
  const chatLiveNow = !!chatShown && !homeShown;
  const chatLeafIds = chatLeaves(chatDesk);
  const chatMinWidths = chatLeafIds.map((pid) => {
    const id = chatDesk.panes[pid]?.active;
    if (id == null) return chatPaneMin();
    if (chatLiveNow && pid === chatDesk.focus) return chatPaneMin({ side: aiOpen || infoOpen, thread: !!openThreadNow });
    const open = sidesOf(id);
    return chatPaneMin({ side: open.ai || open.info });
  });
  const chatMins = { minWidths: chatMinWidths, baseWidths: chatMinWidths.map(() => chatPaneMin()), prefer: chatLeafIds.indexOf(chatDesk.focus) };
  function openQuoteSource(id, threadId) {
    if (threadId) return openRoom(roomId, id, threadId);
    // 스레드가 방 본문을 가리고 있으면(겹쳐 띄움·좁은 칸에서 덮음·칸을 차지함) 스레드를 닫고 원본으로 가요(MX-046). 나란히 보이면 강조만.
    const covers = layout.threadMode !== 'dock' || !!document.querySelector('.chat-pane[data-narrow] .pane-thread');
    if (openThreadNow && covers) setThread(null);
    setFocus({ messageId: id, nonce: Date.now() });
  }
  const searchThread = openThreadNow && snap.me ? () => setOverlay({ type: 'search', threadScope: {roomId, rootId: openThreadNow.rootId} }) : undefined;
  // 밝게·어둡게 바꾸기(⌘⇧L·찾기 창): 지금 보이는 밝기의 반대로 고정
  const toggleLook = () => savePrefs({ theme: { accent: 'blue', ...prefs.theme, mode: window.matchMedia('(prefers-color-scheme: dark)').matches ? 'light' : 'dark' } });
  toggleLookRef.current = toggleLook;
  // 앱 메뉴 명령. 메뉴 단축키와 묻기 창의 카드 [열기]가 같이 써요.
  function runMenu(cmd) {
      if (cmd === 'refresh' && !refreshVisible() && snapRef.current) reloadHere(snapRef.current.room.id).catch((e) => notify(e.message, null, 'error')); // ⌘R·F5·보기 › 새로고침: 보이는 칸 모두(U-003), 등록된 칸이 없으면 지금 대화
      if (cmd === 'home') showAgentListRef.current?.(); // ⌘⇧H: 막대의 에이전트 단추와 같게 둘째 칸 목록만 바꿈
      if (cmd === 'svcBots') showSvcListRef.current?.(); // ⌘⇧B: 막대의 서비스 봇 단추와 같음(서비스 봇을 끈 계정이면 아무것도 안 함)
      if (cmd === 'newRoom') setOverlay({ type: 'new' });
      if (cmd === 'newDm') setOverlay({ type: 'dm' });
      if (cmd === 'newTask') newTaskRef.current?.();
      if (cmd === 'theme') toggleLookRef.current?.();
      if (cmd === 'search') setOverlay((o) => (o?.type === 'search' && !o.threadScope && !o.roomScope ? null : { type: 'search' }));
      if (cmd === 'settings') setOverlay({ type: 'settings' });
      if (cmd === 'users') setOverlay({ type: 'settings', tab: 'users' });
      if (cmd === 'org') setOverlay({ type: 'settings', tab: 'org' });
      if (cmd === 'help') setOverlay({ type: 'help' });
      if (cmd === 'replaySetup' && userRef.current) { setOverlay(null); setSetupOpen({ flow: 'full', step: 'welcome', resumed: false, replay: true }); } // 도움말 메뉴: 처음 설정 다시 보기
      // ⌘J(내 AI 열기·닫기): 내 AI 탭을 보고 있으면 보조 패널을 닫고, 아니면 칸을 열어 내 AI 탭을 골라요.
      if (cmd === 'aiPanel' && snapRef.current?.me) { if (!wideRef.current) setThread(null); openSide(rightRef.current.ai ? null : 'ai'); }
      if (cmd === 'sidebar') toggleListRef.current?.();
      // 세션 정보 칸은 홈에만 있습니다(채널의 내 AI 에는 두지 않음). 채널에서 누르면 숨은 상태만 바뀌어 나중에 홈에서 엉뚱하게 열리지 않게 무시합니다.
      if (cmd === 'sessionInfo' && !snapRef.current) toggleInfoPane(soloKeyRef.current);
      // 채널·다이렉트 메시지를 보고 있으면 ⌘I 는 그 방의 정보 칸을 열고 닫아요(머리의 정보 단추와 같음, MX-P06). 홈·서비스 봇 화면이 가리고 있으면 그대로
      else if (cmd === 'sessionInfo' && snapRef.current && mainViewRef.current === 'chat' && !coversDesks(listRef.current)) openSide(rightRef.current.open && !rightRef.current.ai ? null : 'info');
  }
  runMenuRef.current = runMenu;
  // 묻기 창 카드: [열기]는 메뉴와 같은 길로 화면만 열고, [적용]은 설정을 저장하고 되돌릴 값을 돌려줘요.
  // setPrefs 는 savePrefs 와 달리 저장이 실패하면 던져서 카드에 오류가 보이게 해요.
  function openScreen(card) {
    const target = screenTarget(card, { user, hasOrg: hasOrg(org) });
    if (!target) return false;
    if (target.settings) setOverlay({ type: 'settings', tab: target.settings });
    else runMenuRef.current?.(target.menu);
    return true;
  }
  const askCtx = {
    getPrefs: () => window.room.getPrefs(),
    setPrefs: (patch) => window.room.setPrefs(patch).then((saved) => { setPrefs(saved); putSharedFrom(patch, saved); return saved; }),
  };
  const askCard = { apply: (card) => applyCard(card, askCtx), undo: (card, record) => undoCard(card, record, askCtx) };
  // 찾기 창 맨 아래 "할 수 있는 일"(SearchPalette 의 ACTIONS 와 같은 키)
  // 북마크 넣기·해제: 결과를 알림 줄로(U-020, 폰과 같은 글). 넣었으면 [보기]로 북마크 창을 열어요.
  async function bookmarkMsg(roomId, m, on) {
    try {
      setBookmarkRefs(await window.room.bookmarkSet(roomId, m.id, on));
      if (on) notify(tNow('chat.bookmarks.added'), null, 'info', { run: () => openCover('bookmarks'), label: tNow('nav.app.view') });
      else notify(tNow('chat.bookmarks.removed'), null, 'info');
    } catch (e) { notify(e.message, null, 'error'); }
  }
  const searchActions = {
    newRoom: () => setOverlay({ type: 'new' }), newTask: newBoardAgent, dm: () => setOverlay({ type: 'dm' }), settings: () => setOverlay({ type: 'settings' }),
    browseChannels: () => setOverlay({ type: 'browse' }), bookmarks: () => openCover('bookmarks'), connectAgent: () => setOverlay({ type: 'settings', tab: 'ai' }),
    theme: () => { close(); toggleLook(); },
  };
  // AI에게 묻기: 찾기 창에서 Enter 로 물으면 답 창이 같은 자리에서 이어서 펼쳐져요. 다른 창이 열리면(공유 창 제외) 답 창은 닫혀요.
  function openAsk(question, box, status) {
    setOverlay(null);
    setAsk({ key: Date.now(), question, box, status, context: askContextOf(snap?.room?.id, thread?.rootId) }); // 묻기를 연 순간 보던 채널·스레드
  }
  function shareAsk(roomId, turn) {
    const name = ask?.status?.agent?.name || tNow('home.board.agentFallback');
    // refs: 이 답이 읽은 메시지가 있던 채널(공유 확인 창이 받는 채널 밖 출처를 알려요). 사용 안내 줄은 채널이 아니라 빼요.
    setOverlay({ type: 'soloShare', initialRoom: roomId, source: { scope: 'ask', turnRef: `ask-${crypto.randomUUID()}`, original: turn.q, refs: (turn.refs || []).filter((r) => r.kind !== 'guide').map((r) => ({ roomId: r.roomId, roomTitle: r.roomTitle })), initial: tNow('nav.app.shareAsk', { q: turn.q, text: turn.text, name }) } });
  }
  // [작업으로 맡기기]: 질문과 답을 메모리로만 새 작업 입력칸에 넘겨요(클립보드를 쓰지 않음, lib/askHandoff.js)
  function taskFromAsk(turn) {
    holdAskHandoff(turn.q, turn.text);
    setAsk(null);
    newBoardAgent();
  }
  function openSearchResult(id, messageId, rootId) {
    const scope = overlay?.threadScope;
    if (!scope) return openRoom(id, messageId, rootId);
    const t = threadRef.current;
    if (!t || t.roomId !== scope.roomId || t.rootId !== scope.rootId || !snap?.me || id !== t.roomId) return close();
    if (messageId === t.rootId || t.replies?.some(m => m.id === messageId)) {
      close();
      const nonce = ++threadSequence.current;
      setThread(cur => sameThreadView(cur,t) ? { ...cur, focusId: messageId, nonce } : cur);
    } else if (connected) {
      close();
      openThread(t.rootId, messageId);
    } else {
      notify(tNow('nav.app.needConn'));
    }
  }
  // 넓은 창: 채팅 | 스레드 | 내 AI | 방 정보 를 나란히. 좁은 창(스레드 칸을 낼 수 없음): 스레드가 열려 있는 동안 내 AI·방 정보는 잠시 숨김(lib/layout.js).
  // 에이전트 화면: 목록 칸을 포함한 본문(창 − 왼쪽 막대)이 AGENT_NARROW 보다 좁은 창이면(예전 Home 의 기준과 같음) 목록은 접어 두고 단추로 겹쳐 열어요(Home 의 slotNarrow).
  const agentNarrow = !config.windowRoomId && list === 'agent' && view.show !== 'both' && winW > 0 && winW - RAIL_W < AGENT_NARROW;
  const chromeW = config.windowRoomId ? 0 : RAIL_W + (sideHidden || homeShown ? 0 : sideColW); // 왼쪽 막대 + 사이드바(지금 너비)
  // 두 번째 칸의 오른쪽 경계: 끄는 동안은 화면만 바꾸고 놓을 때 기억합니다. 두 번 누르면 처음 너비(264px)로.
  const resizeSide = (w) => { const n = clampSideWidth(w); setSideColW(n); return n; };
  const commitSide = (w) => remember(SIDE_W_KEY, String(clampSideWidth(w)));
  const sideHandle = <SplitHandle width={sideColW} min={SIDE_MIN} max={SIDE_MAX} side="left" label={tNow('nav.app.resizeList')} onResize={resizeSide} onCommit={commitSide} onReset={() => commitSide(resizeSide(SIDEBAR_W))} />;
  // 대화 화면(탭·분할)에서는 옆 칸을 포커스 칸 안에 놓으므로 그 칸의 너비가 쓸 수 있는 너비입니다(한 칸이면 창 너비 - 사이드바와 같음). 별도 창은 창 너비.
  const deskSides = chatShown && !homeShown;
  const sideW = paneArea(deskSides ? deskPaneW : 0, winW, chromeW, config.windowRoomId ? POPOUT_GAPS : PANE_GAPS); // 카드 안 너비(칸 여백·테두리를 뺌)
  const wide = sideBySide(sideW, 0);
  wideRef.current = wide;
  // 보조 패널(칸 하나, 탭 둘)이 보이는지와 보이는 탭. 내 AI 를 쓸 수 없는 대화(구성원이 아님)는 내 AI 탭을 고를 수 없어 대화 정보 탭을 보여요.
  // 나란히 놓인 좁은 채팅 칸: 기억한 열림 대신 잠깐 연 것(sidePeek)만 써요(칸을 누르자마자 옆 칸이 본문을 덮지 않게). 넓어지면 기억한 대로.
  const sideNarrow = paneRule && computeLayout({ width: sideW, sidebar: 0, ai: true, aiWidth, squeeze: false }).aiMode !== 'dock';
  sideNarrowRef.current = sideNarrow;
  sideWRef.current = sideW;
  openingRoomRef.current = null;
  // 잠깐 연 옆 칸: 다른 방·다른 책상으로 옮긴 순간, 넓어져 나란히 놓을 자리가 생긴 순간, 한 책상만 보이게 된 순간, 그 방에서 스레드를 연 순간 → 닫아요(lib/workspace.js sidePeekKept).
  const peekNow = { roomId: currentId, focusChat: mainView === 'chat', narrow: sideNarrow, both: paneRule, thread: thread?.roomId ?? null, peek: sidePeek };
  if (sidePeek && !sidePeekKept(sidePeek, peekPrev.current, peekNow)) setSidePeek(null);
  peekPrev.current = peekNow;
  const peekTab = sideNarrow && snap && sidePeek?.roomId === snap.room.id ? sidePeek.tab : null;
  const aiOn = sideNarrow ? peekTab === 'ai' : aiOpen;
  const infoOn = sideNarrow ? peekTab === 'info' : infoOpen;
  rightRef.current = { open: infoOn, ai: aiOn }; // 여닫기 단추(togglePanel·⌘J)는 지금 보이는 상태로 판단
  const sideShown = !homeShown && !!snap && (!openThreadNow || wide) && (aiOn || infoOn);
  const showAi = sideShown && aiOn && !!snap.me;
  const showInfo = sideShown && !showAi;
  // 승인: 보고 있는 방의 요청은 내 AI 말풍선의 승인 칸(창이 닫혀 있으면 가운데 창도), 다른 방의 요청은 위쪽 알림 줄로만 알립니다.
  // 홈에서 세션을 보고 있으면 그 세션의 요청도 "보고 있는 곳"의 요청입니다(대화의 승인 칸에서 답함).
  const windowRequests = config.windowRoomId
    ? approvals.filter(a => a.roomId === config.windowRoomId || desk.tabs.some(tab => tab.id === a.roomId))
    : approvals;
  // 서비스 봇 [대화] 탭이 보이는 실행(진행 중인 대화·지금 실행)의 승인은 대화 안 확인 카드에서만 답해요(ServiceBotChat, 가운데 창은 띄우지 않음)
  const svcChatOn = svc.enabled && list === 'svcbot' && svcView.tab === 'chat' && svcView.botId != null;
  const svcChat = svcChatOn ? { botId: svcView.botId, runIds: new Set((svc.runs[svcView.botId] || []).filter((r) => (r.kind === 'chat' || r.kind === 'manual') && ['running', 'needs_owner'].includes(r.state)).map((r) => r.id)) } : null;
  const placeOpts = { currentId: homeShown ? soloKey || null : snap?.room.id, aiShown: homeShown ? !!soloKey : showAi, visibleScopes: (agentShown ?? homeShown) ? desk.panes : [], dismissed: dismissedApprovals, svcChat };
  const { modal: approval, banner: waitingApprovals } = approvalPlacement(windowRequests, placeOpts);
  const moreApprovals = approvalsAfter(windowRequests, placeOpts); // 승인 창의 "뒤에 N건이 더"(이어서 뜰 것만)
  modalOpenRef.current = !!approval;
  // 시작 목록: 홈 맨 위 한 줄 카드(HomeBoard start, 다 끝내기 전까지). 접힘은 이 Mac 에 저장해요. approval 아래에 둬요(위에 두면 선언 전에 읽어 화면 전체가 멈춰요).
  const startCard = startListLeft && !approval ? (
    <StartList done={setupMac.list.done} folded={!!setupMac.list.folded}
      onToggle={(i) => { const done = setupMac.list.done.includes(i) ? setupMac.list.done.filter((n) => n !== i) : [...setupMac.list.done, i]; writeSetupMac({ list: { ...setupMac.list, done } }); }}
      onFold={() => writeSetupMac({ list: { ...setupMac.list, folded: !setupMac.list.folded } })}
      onClose={() => { writeSetupMac({ list: { ...setupMac.list, closed: true } }); notify(tNow('nav.app.listClosed'), null, 'info'); }}
      onDo={(i) => {
        const markDone = () => writeSetupMac({ list: startListPatch(setupMac.list, [i]) || setupMac.list });
        if (i === 0) setOverlay({ type: 'new' });
        else if (i === 1) { if (snap) setOverlay({ type: 'invite' }); else { if (rooms[0]) openRoom(rooms[0].id); notify(tNow('nav.app.openChannelFirst'), null, 'info'); return; } }
        else if (i === 2) { if (rooms[0] && !snap) openRoom(rooms[0].id); notify(tNow('nav.app.tryMention'), null, 'info'); }
        else if (i === 3) { goHome(); setFirstTaskRequested(true); return; }
        setTimeout(markDone, 350);
      }} />
  ) : null;
  const roomApprovals = snap ? windowRequests.filter((a) => a.roomId === snap.room.id && (!a.choice || a.primaryOnly)) : [];
  const soloRequests = windowRequests.filter(a => typeof a.roomId === 'string');
  // 메시지 ⋯ 메뉴의 "다시 알림": 걸려 있으면 지우고, 없으면 옆 작은 메뉴에서 고른 시각(choice: lib/reminders.js remindChoices 의 value)으로 걸어요.
  // [직접 선택](choice 'custom')만 날짜와 시각을 고르는 창을 엽니다.
  const remindFor = (roomId) => async (m, existing, choice) => {
    if (!existing && (!choice || choice === 'custom')) return setOverlay({ type: 'remind', roomId, messageId: m.id, threadId: m.threadId || null });
    try {
      const at = existing ? null : remindChoices(new Date()).find((c) => c.value === choice)?.at.toISOString();
      if (!existing && !at) return undefined;
      setReminderRefs(await window.room.reminderSet(roomId, m.id, m.threadId || null, at));
      notify(at ? tNow('nav.app.remindAt', { when: remindWhen(at) }) : tNow('nav.app.reminderCleared'));
    } catch (e) { notify(e.message || tNow('chat.remind.fail'), null, 'error'); }
    return undefined;
  };
  function viewRequest(a) {
    if (a.primaryOnly) {
      window.room.openPendingApproval(a.id).catch(e => notify(e.message, null, 'error'));
      return;
    }
    setApprovalFocus({ scope: a.roomId, id: a.id });
    setDismissedApprovals((d) => new Set([...d].filter((x) => x !== a.id)));
    if (typeof a.roomId === 'string') {
      goHome();
      setSoloKey(a.roomId);
    } else {
      if (a.roomId && a.roomId !== currentId) openRoom(a.roomId);
      if (!wideRef.current) setThread(null);
      openSide('ai');
    }
  }
  async function openNextUnread() {
    if (openingUnread.current) return;
    const generation = sessionGen.current;
    openingUnread.current = true;
    try {
      const rows = await window.room.soloUnreadReplies();
      if (sessionGen.current !== generation) return;
      const row = nextUnreadReply(rows, unreadJump);
      if (!row) { notify(tNow('nav.app.allChecked')); return; }
      await openUnreadRow(row, generation);
    } catch (e) {
      if (generation === sessionGen.current && e.code !== 'cancelled') notify(e.message, null, 'error');
    } finally {
      openingUnread.current = false;
    }
  }
  // 새 답변이 있는 작업 하나를 열어 그 답으로 갑니다(다음 새 답변, 알림 목록의 에이전트 줄).
  async function openUnreadRow(row, generation = sessionGen.current) {
    if (row.home && !row.homeOk) await window.room.soloAllowHome(row.key);
    if (sessionGen.current !== generation) return;
    if (config.windowRoomId) setPopoutDesk(true);
    else goHome();
    setSoloKey(row.key);
    setUnreadJump({ key: row.key, id: row.unreadReply });
  }
  function nextSoloRequest() {
    if (!soloRequests.length) {
      notify(tNow('nav.app.noWaiting'));
      return;
    }
    const id = document.activeElement?.closest('[data-request-id]')?.dataset.requestId;
    const current = soloRequests.findIndex(a => String(a.id) === id);
    const next = current >= 0 ? soloRequests[(current + 1) % soloRequests.length]
      : soloRequests.find(a => a.roomId === soloKey) || soloRequests[0];
    viewRequest(next);
  }
  // 승인 띠는 지금 보는 방·작업과 관련된 요청이 있을 때만(점심 방까지 모든 방에 반복되지 않게). 전체 수는 종·막대 배지·홈 카드가 맡아요.
  const stripHere = snap ? currentId : homeShown ? soloKey : currentId;
  // 에이전트 세션 안(homeShown)에는 띠를 두지 않아요(설계 agent-activity D3): 그 세션의 요청은 입력칸 위 승인 칸이, 다른 세션의 요청은 세션 목록·종·알림이 알려요.
  const hereApprovals = homeShown ? [] : approvalsHere(waitingApprovals, stripHere);
  const approvalStrip = hereApprovals.length > 0 ? (
    <button type="button" className="approval-strip" onClick={() => viewRequest(hereApprovals[0])}>
      <Icon.Shield size={16} /><span className="grow">{approvalBannerText(hereApprovals, stripHere)}</span><span className="approval-strip-go">{tNow('nav.app.view')}</span>
    </button>
  ) : null;
  const storeStrip = storeWarn && !config.windowRoomId ? (
    <div className="approval-strip store-strip" role="alert"><Icon.Info size={16} /><span className="grow">{tNow('nav.app.storeFailing')}</span></div>
  ) : null;
  const lateText = config.windowRoomId ? '' : lateLine(scheduledLate);
  const lateStrip = lateText ? (
    <div className="approval-strip" role="status"><Icon.Clock size={16} /><span className="grow">{lateText}</span><BusyButton className="btn sm text" onClick={() => window.room.scheduledDismissLate().catch(() => {})}>{tNow('common.close')}</BusyButton></div>
  ) : null;
  // 홈의 세션 일괄 보관·삭제: 홈 밖(채널 등)에서도 작게 진행을 보이고 멈출 수 있게 합니다(홈에서는 세션 목록 아래나 홈의 이 자리에 보임).
  const manageStrip = soloJob && !homeShown && !config.windowRoomId ? (
    <ManageStrip job={soloJob} onStop={() => { setSoloJob((c) => (c ? { ...c, stopping: true } : c)); window.room.soloManageStop().catch(() => {}); }} />
  ) : null;
  // 끄기·업데이트 대기 줄(지금 하기·취소)과, 사이드바를 숨겼을 때의 업데이트 진행 줄(진행·실패·다시 시작 카운트다운).
  const quitStrip = quitWait ? <QuitWaitStrip wait={quitWait} onAct={(act) => window.room.quitWaitAct(act).catch((e) => notify(e.message, null, 'error'))} /> : null;
  const hiddenUpdateLine = !config.windowRoomId && sideHidden ? updateLine(updateProg) : null;
  const updateStrip = hiddenUpdateLine ? <UpdateStrip line={hiddenUpdateLine} onRetry={retryUpdate} /> : null;
  const topStrip = quitStrip || storeStrip || approvalStrip || manageStrip || updateStrip || lateStrip ? <>{quitStrip}{storeStrip}{approvalStrip}{manageStrip}{updateStrip}{lateStrip}</> : null;
  // 창 전체 알림 띠(topStrip)는 한 곳에만(연결 끊김은 앱 맨 위 안내 띠 AppNotice 가 알려요): 실제 채팅(Room)이 보이면 그 카드 안, 아니면(에이전트만 보이거나, 두 책상에서 에이전트 쪽 포커스라 채팅 칸이 모두 미리보기,
  // 채팅 책상이 비어 있음) 에이전트 쪽 카드 안. 두 책상이 함께 보일 때 두 번 뜨지 않게.
  // 홈 보드·서비스 봇 화면은 채팅·에이전트 책상을 숨기므로 띠를 그 화면 맨 위 한 곳에(U-017: 끊긴 채 옛 숫자만 보이지 않게).
  const shellStripsOn = boardOn || (svc.enabled && list === 'svcbot');
  const stripAt = shellStripsOn ? 'shell' : stripPlace({ roomOpen: !!snap && !homeShown && (!!config.windowRoomId || snap.room.id === currentId), popout: !!config.windowRoomId, chatFocus: chatShown, chatShown: view.chat, deskShown: !!(agentShown ?? homeShown) }); // 에이전트 쪽(Home)이 실제로 보이는지(.home-workarea 의 hidden 과 같은 식)
  const stripsInRoom = stripAt === 'room';
  const shellStrips = stripAt === 'shell' && topStrip ? topStrip : null;
  // 채팅만 보이는데 실제 칸이 없음(열린 채팅 없음·불러오는 뼈대): 그 화면의 카드 안 같은 자리에(에이전트 책상이 숨어 있어 띠가 어디에도 안 보이지 않게)
  const chatStrips = stripAt === 'chat' && topStrip ? <div className="chat-strips">{topStrip}</div> : null;
  // 안내 띠의 ↻: 지금 보이는 칸을 아래로 당긴 것처럼 새로 읽고(칸마다 도는 아이콘), 띠에 오른 실패도 다시 읽어요.
  // 끊겨 있으면 다시 연결도 해 봐요(예전 [지금 다시 연결]). 등록된 칸이 없으면 ⌘R 처럼 지금 대화를 다시 읽어요.
  const noticeRefresh = () => {
    const jobs = refreshVisibleJobs({ reveal: true });
    if (!jobs.length && snapRef.current) jobs.push(reloadHere(snapRef.current.room.id));
    jobs.push(retryFails());
    if (!connected) jobs.push(reconnect());
    return Promise.allSettled(jobs);
  };
  aiShownRef.current = showAi;
  // 방마다 내 AI 상태: 확인을 기다림(승인·선택·답 확인·제안·결과) / 일하는 중. 사이드바 방 줄과 홈의 "내 AI" 묶음이 함께 씁니다.
  const aiStates = aiRoomStates({ activity, approvals, reviews: aiReviews, flowChecks });
  // 보조 패널은 늘 내 AI 칸 자리 하나(오른쪽)에 놓아요. 탭이 바뀌어도 너비(aiWidth)·자리·움직임이 같아요(lib/layout.js 의 ai 칸 계산).
  // 두 책상이 나란히 놓였거나 채팅 책상이 칸으로 나뉘어도(paneRule) 본문 240·옆 칸 180 이 함께 들어가면 한 책상처럼 줄여서 나란히 놓아요(옆 칸이 본문을 가리지 않게).
  // 그보다 좁은 칸(lib/layout.js PANE_SQUEEZE_MIN 아래)에서만 겹쳐 띄우거나 그리지 않아요.
  const layout = computeLayout({ width: sideW, sidebar: 0, ai: sideShown, thread: !!openThreadNow, aiWidth, squeeze: !paneRule, overWidth: paneRule ? chatDeskW : 0 });
  // G13: 옆 칸을 열 때(showRight·showAiPane)뿐 아니라 처음 그릴 때·되살린 칸(예: 내 AI 만 닫아 대화 정보가 남음)·창 크기가 바뀔 때도
  // 대화 칸이 모자라면 목록을 접어요. 사람이 직접 목록을 펼친 뒤에는 창 크기나 옆 칸이 바뀔 때까지 그대로 둬요.
  // 두 책상이 나란히 보이는 동안(한 작업 공간)은 칸을 누를 때마다 목록이 저절로 접히지 않게 이 규칙을 쓰지 않아요(경계를 끌어 넓힘).
  // 칸 수와 잰 너비가 맞을 때만 판단해요: 분할을 닫아 한 칸이 된 첫 그리기는 지난(반쪽) 칸 너비라 목록을 잘못 접을 수 있어요(다섯 번째 검토 M3).
  const paneWFresh = paneWidthFresh({ panes: chatShown ? chatLeaves(chatDesk).length : 1, paneW: deskPaneW, deskW: chatDeskW });
  const listFold = !config.windowRoomId && !homeShown && !sideHidden && !openThreadNow && !paneRule && paneWFresh
    && listFoldNeeded({ width: sideW, ai: layout.aiMode === 'dock' });
  listFoldRef.current.need = listFold;
  listFoldRef.current.key = `${winW}:${sideShown}`; // 탭만 바꾸면 사람이 펼쳐 둔 목록을 그대로 둬요
  // 칸이 모자라면 겹쳐 띄우지 않고 가장 오래 전에 연 칸을 닫습니다(lib/layout.js panesToClose). 스레드 칸을 낼 수 없는 좁은 창은 예전처럼(스레드만 겹쳐 뜸).
  // 정하는 것은 그린 뒤(아래 effect): 방금 연 칸의 시각이 먼저 적힌 뒤에 견줘야 방금 연 칸을 닫지 않습니다.
  // 보조 패널은 탭과 상관없이 칸 하나(내 AI 자리)로 셉니다.
  closePanesRef.current = wide ? { width: sideW, sidebar: 0, open: panesForClosing({ thread: !!openThreadNow, side: sideShown, peek: !!peekTab }) } : null;
  // 경계를 끌 때의 범위: 스레드만 열려 있으면 스레드가 예전 내 AI 자리처럼 너비를 바꿉니다.
  const layoutBase = { width: sideW, sidebar: 0, thread: !!openThreadNow && sideShown, squeeze: !paneRule, overWidth: paneRule ? chatDeskW : 0 }; // 배치 계산(layout)과 같은 인자: 잠깐 연 옆 칸이 떠 있어도 경계 범위가 같게
  const sideWidth = (w) => {
    const next = clampAiWidth(w, layoutBase);
    setAiWidth(next);
    return next;
  };
  const commitWidth = (w) => remember('aiWidth', String(Math.round(w)));
  const resetWidth = () => commitWidth(sideWidth(AI_DEFAULT));
  const split = (side, docked = layout.aiMode === 'dock', width = layout.aiWidth, label = undefined) => docked && (
    <SplitHandle width={width} min={layout.aiMin} max={layout.aiMax} side={side} label={label} onResize={sideWidth} onCommit={commitWidth} onReset={resetWidth} />
  );
  infoOverlayRef.current = showInfo && layout.aiMode === 'overlay';
  // 방 목록의 이 방 한 줄(즐겨찾기·알림 끄기·안 읽음). 목록에 아직 없으면 방 내용으로 채웁니다.
  const roomInfo = snap && (rooms.find((r) => r.id === snap.room.id) || (archived || []).find((r) => r.id === snap.room.id)
    || { id: snap.room.id, joined: !!snap.me, archived: snap.room.archived, dm: snap.room.dm, createdBy: snap.room.createdBy, unread: 0, ...snap.prefs });
  // 지금 공간: 방 목록·접속 중인 사람·찾기는 이 공간의 것만 보여 줍니다(Dock 배지와 알림, 내 AI 는 모든 공간).
  const space = spaces.find((x) => x.id === spaceId) || spaces.find((x) => x.isDefault) || null;
  // 전체 공간을 보는 중에는 내가 속한 모든 공간의 방을 보여 줍니다(서버가 속하지 않은 공간의 방은 주지 않습니다).
  // 1:1 대화는 나에게 보이는 글이 있을 때만 목록에 둡니다(지금 열어 둔 대화는 글이 없어도 보임, lib/dmList.js).
  const spaceRooms = withShownDms(space ? rooms.filter((r) => visibleInSpace(r, space)) : rooms, currentId);
  const spaceArchived = space && archived ? archived.filter((r) => visibleInSpace(r, space)) : archived;
  // 현재 접속자 수: 지금 공간 구성원 목록(/api/online?members=1, 숨긴 계정은 서버가 뺌) 가운데 접속 중인 사람 수(나 포함). 목록 머리 숫자와 같아요.
  // 방 구성원의 초록 점(online)은 그대로 presence=1 전체 집합이에요.
  // 받기 전·워크스페이스를 바꾸는 중·끊긴 동안은 숫자 없음(null): 배지를 그리지 않고 화면 읽기는 숫자 없이 '현재 접속자'로 읽어요.
  const onlineCount = connected ? spaceOnline.online : null;
  const flowNow = snap && flow && flow.roomId === snap.room.id ? flow.state : null;
  const flowLine = snap && hasFlow(snap.room) ? progressLine({ room: snap.room, tasks: snap.tasks || [], passes: snap.passes || [], members: snap.members, meId: user.id, flow: flowNow, online, now: Date.now() + clockSkew.current + flowTick * 0 }) : null;
  const badges = liveCounts ? Object.fromEntries(spaces.map((x) => [x.id, { unread: liveCounts.bySpace[x.id]?.unread || 0, waiting: liveCounts.bySpace[x.id]?.waiting || 0 }])) : spaceBadges(rooms, spaces);

  // 처음 방 목록 받기에 실패했을 때 안내 띠의 ↻: 방 목록과 공간을 다시 받고, 알림 이동을 받을 준비가 됐다고 알립니다.
  function retryRooms() {
    setRoomsLoad('loading');
    return Promise.all([loadRooms(undefined, true), loadSpaces()]).then(() => setNavigationReady(true)).catch((e) => notify(e.message, null, 'error'));
  }

  async function reconnect() {
    const generation = sessionGen.current;
    const revision = connRevision.current;
    try {
      const state = await window.room.reconnect();
      if (generation !== sessionGen.current) return;
      if (state?.status === 'connected' && revision === connRevision.current) setConn(state);
      if (state?.status === 'idle') notify(tNow('nav.app.sessionEnded'), null, 'error');
    } catch (error) {
      if (generation === sessionGen.current) notify(error.message || tNow('nav.app.reconnectFailed'), null, 'error');
    }
  }
  // 서비스 봇 실행의 승인(req.svcBot)은 알림 목록의 "서비스 봇" 줄(svc.asks)로 한 번만 세요(설계안 7.1·7.7, 같은 일은 한 번만).
  const turnLocal = { approvals: svc.enabled ? approvals.filter((a) => !a.svcBot) : approvals, reviews: aiReviews, reminders: reminderRefs }; // 이 Mac 에만 있는 내 할 일(내 AI 대기·다시 알림)
  const turns = keepShape(turnsKeep, turnLists(turn, flowChecks, rooms, spaces, turnLocal));
  // 막대의 홈·채널·다이렉트 메시지·에이전트·알림 단추(한 작업 공간): 둘째 칸 목록만 그 목록으로 바꿉니다(접혀 있으면 펼침). 오른쪽 작업 공간·포커스는 그대로예요.
  // expand: 접힌 목록을 펼칠지. 목록이 있는 막대 단추를 누른 때만 펼치고(홈은 목록이 없어 펼치지 않음), 홈·서비스 봇 화면에서 방·작업이 열려 저절로 떠날 때(boardLeave)는 접힌 채로 둬요.
  function showList(next, expand = true) {
    if (config.windowRoomId) return;
    if (next === 'svcbot' && !svc.enabled) return; // 서비스 봇을 끈 계정(막대 단추도 없음)
    actWork({ type: 'list', list: next });
    if (sideHidden && expand && next !== 'home') toggleSidebar(); // 홈에는 둘째 칸 목록이 없어 접어 둔 것을 펼치지 않아요(펼치면 홈을 떠날 때 목록이 열려 있음)
    if (next !== list) setChatCover(null); // 다른 목록으로 가면 덮는 목록 화면(스레드·북마크)은 닫혀요(openCover 는 이 뒤에 다시 엶)
  }
  boardLeave.current = (next) => { if (coversDesks(list)) showList(next, false); };
  // 왼쪽 막대의 탭(홈·채널·다이렉트 메시지·에이전트·서비스 봇): 둘째 칸을 접어 두었으면 접은 채로 옮겨요(2026-12-16 소유자: 탭을 옮길 때마다 저절로 펼쳐졌음).
  // 펼치기·접기는 목록 단추(⌘ 단축키 포함)로만 바꾸고, 그 값(sideHidden)은 탭 사이에서 하나로 기억해요.
  const railList = (next) => showList(next, false);
  const showAgentList = () => showList('agent');
  showAgentListRef.current = showAgentList;
  // 서비스 봇 화면 열기(막대·⌘⇧B·알림의 확인 필요 줄·방 ⋯ 창). view 를 주면 그 봇·탭으로.
  const openSvc = (view = null) => {
    if (!svc.enabled || config.windowRoomId) return;
    if (view) setSvcView(view);
    showList('svcbot');
  };
  showSvcListRef.current = () => openSvc();
  // 서비스 봇의 결과 메시지로 이동(채널·다이렉트 메시지 공통).
  const openSvcRoom = (roomId, messageId) => openRoom(roomId, messageId || null);
  // 서비스 봇 화면의 roomTitle: 그릴 때마다 새 함수를 주면 묶음 계산(useMemo)이 매번 다시 돌아요. 방 목록이 바뀔 때만 새로 만들어요.
  const fns = svcRoomFns.current;
  if (fns.rooms !== rooms || fns.archived !== archived) {
    const all = rooms;
    const arch = archived;
    Object.assign(fns, { rooms, archived, title: (id) => { const r = all.find((x) => x.id === id) || (arch || []).find((x) => x.id === id); return r?.dm?.name || r?.title || tNow('nav.app.unknownPlace'); } });
  }
  const svcRoomTitle = fns.title;
  // "ohabout에서 열기"(ohabout://svc-run/<실행>): 주인이면 그 봇 홈, 결과 방 구성원이면 그 결과 카드
  const openSvcRun = async (runId) => {
    if (!runId) return;
    try {
      const w = await window.room.api('GET', `/api/svc-runs/${runId}/where`);
      if (w.owner && svc.enabled) return openSvc({ botId: w.botId, tab: 'home' });
      if (w.roomId) return openSvcRoom(w.roomId, w.messageId);
      notify(tNow('nav.app.noRunResult'));
    } catch (e) { notify(e?.code === 'no_svc_run' ? tNow('nav.app.runNotFound') : e.message, null, 'error'); }
  };
  openSvcRunRef.current = openSvcRun;
  // 좌우로 나누기: 두 칸의 최소 너비 합(lib/layout.js chatPaneMin)이 책상보다 넓으면, 목록을 접으면 들어갈 때는 목록을 접고(목록 머리 접기 단추와 같은 동작)
  // 그래도 모자라면 위아래로 나눠요. 예전에는 960 창에서 가로 스크롤이 생기고 보던 칸이 목록 뒤로 가려졌어요.
  function splitChat(action) {
    if (action?.type === 'split' && action.direction === 'columns' && !config.windowRoomId) {
      const box = document.querySelector('[data-chat-drop-zone]');
      const need = chatPaneMin() * 2;
      const w = box ? box.clientWidth : 0;
      if (w && w < need) {
        if (!sideHidden && !homeShown && w + sideColW >= need) setListShown(false);
        else action = { ...action, direction: 'rows' };
      }
    }
    dispatchChat(action);
  }
  // 대화 화면의 탭·분할 단축키: 작업 화면과 같은 키(lib/sessionKeys.js)를 TerminalWorkspace 가 받아, 작업 화면이 보이지 않을 때 여기로 넘깁니다.
  // ⌘1~9 는 포커스 칸의 n번째 탭을 골라요(작업 화면의 탭과 같음). 처리했으면 true(다른 단축키가 받지 않음).
  function runChat(command) {
    // ⌘W: 떠 있는 창이 있으면(그려지지 않는 중이어도) 아무것도 하지 않고, 대화 화면이 아니면 닫을 탭이 없는 것으로 봅니다(lib/closeKey.js). false 면 창을 닫습니다.
    if (command === 'close') {
      const action = closeKeyAction({ overlay: !!overlay, chat: !config.windowRoomId && mainView === 'chat' && !coversDesks(list) ? chatDesk : null, work: view.show === 'both' });
      if (action === 'collapse') { workCtl.hide('chat'); return true; }
      if (action === 'tab') dispatchChat({ type: 'close', room: chatDesk.panes[chatDesk.focus].active, remember: true });
      else if (action === 'pane') dispatchChat({ type: 'closePane' });
      if (action === 'tab' || action === 'pane') focusChatInput();
      return action !== 'window';
    }
    // 홈·서비스 봇 화면이 책상을 가린 동안은 보이지 않는 탭을 바꾸지 않아요
    if (config.windowRoomId || mainView !== 'chat' || overlay || coversDesks(list)) return false;
    // 마지막 탭을 닫은 뒤에도 ⌘⇧T 는 닫은 대화 탭을 다시 엽니다(작업 화면의 탭이 아니라).
    if (command === 'reopen' && chatCanReopen) { dispatchChat({ type: 'restoreClosed' }); focusChatInput(); return true; }
    const leaves = chatLeaves(chatDesk);
    if (!chatTabCount(chatDesk) && leaves.length === 1) return false;
    const pane = chatDesk.panes[chatDesk.focus];
    const viewport = document.querySelector('[data-chat-drop-zone]');
    const geometry = () => chatGeometry(chatDesk, viewport.clientWidth, viewport.clientHeight, chatMins); // 화면(ChatDesk)과 같은 칸 최소 너비
    if (command === 'reopen') {
      if (!chatCanReopen) notify(tNow('nav.app.noTab'));
      else { dispatchChat({ type: 'restoreClosed' }); focusChatInput(); }
      return true;
    }
    if (/^tab[1-9]$/.test(command)) {
      const room = pane.tabs[Number(command.slice(3)) - 1];
      if (room != null && room !== pane.active) dispatchChat({ type: 'select', room });
      focusChatInput();
      return true;
    }
    if (command === 'next' || command === 'previous') {
      const n = pane.tabs.length;
      const i = pane.tabs.indexOf(pane.active);
      if (n) dispatchChat({ type: 'select', room: pane.tabs[command === 'next' ? (i + 1) % n : (i < 0 ? n - 1 : (i + n - 1) % n)] });
      focusChatInput();
      return true;
    }
    if (command === 'columns' || command === 'rows') {
      // 좁은 칸에서는 메뉴처럼 좌우 분할을 쓰지 않습니다. ⌘D 도 위아래로 나눕니다. 두 칸이 들어갈 너비가 모자라면 목록을 접어 자리를 내요(splitChat).
      splitChat({ type: 'split', direction: command === 'columns' && viewport && deskCompact(viewport.clientWidth) ? 'rows' : command });
      focusChatInput();
      return true;
    }
    if (command === 'unsplit') { dispatchChat({ type: 'unsplit' }); focusChatInput(); return true; }
    if (command === 'zoom') {
      if (leaves.length < 2) return false;
      zoomChat(!chatZoomed);
      focusChatInput();
      return true;
    }
    if (command === 'shrink' || command === 'grow' || command === 'equalize') {
      if (leaves.length === 1 || !viewport) return false;
      const { panes, dividers } = geometry();
      const leaf = panes[leaves.indexOf(chatDesk.focus)].path;
      const path = leaf.slice(0, -1);
      const delta = command === 'grow' ? 0.04 : -0.04;
      const ratio = command === 'equalize' ? 0.5 : dividers.find((d) => d.path === path).ratio + (leaf.endsWith('0') ? delta : -delta);
      dispatchChat({ type: 'resize', path, ratio });
      return true;
    }
    if (command === 'move-prev' || command === 'move-next') {
      const i = pane.tabs.indexOf(pane.active);
      const to = i + (command === 'move-prev' ? -1 : 1);
      if (i >= 0 && to >= 0 && to < pane.tabs.length) dispatchChat({ type: 'reorder', room: pane.active, to });
      return true;
    }
    const swap = command.startsWith('swap-');
    const direction = swap ? command.slice(5) : command;
    // 옮겨 갈 옆 칸이 없으면(나누지 않음·그 방향에 칸 없음) 키를 받지 않습니다(다른 단축키·입력칸이 쓰게).
    if (!['left', 'right', 'up', 'down'].includes(direction) || leaves.length < 2 || !viewport) return false;
    const from = leaves.indexOf(chatDesk.focus);
    const to = adjacentPane(geometry().panes, from, direction);
    if (to === from || (swap && pane.active == null)) return false;
    // ⌘⌥⇧ 방향키: 지금 탭을 옆 칸으로 옮깁니다. ⌘⌥ 방향키: 옆 칸으로 포커스를 옮깁니다.
    if (swap) dispatchChat({ type: 'drop', room: pane.active, target: { pane: to, zone: 'center' } });
    else dispatchChat({ type: 'focus', pane: leaves[to] });
    focusChatInput();
    return true;
  }
  // 탭 이름·안 읽음: 방 목록 + 보관한 대화(목록을 펼치지 않았으면 탭 정리 때 받아 둔 것)
  const archivedRows = archived || (archivedIds.current?.gen === sessionGen.current && archivedIds.current.rows) || null;
  const chatRows = archivedRows ? [...rooms, ...archivedRows] : rooms;
  // 오른쪽 칸들. 순서는 CSS order로 정해서(내 AI는 채팅 왼쪽으로 옮길 수 있음) 자리를 바꿔도 입력 중이던 글이 사라지지 않습니다.
  // 대화 화면(탭·분할)에서는 포커스 칸 안에 그 칸의 대화 옆으로 놓고(ChatDesk), 별도 창에서는 창 오른쪽에 놓습니다.
  // 칸마다 이름(key)을 미리보기 칸의 옆 칸(previewPanels)과 같게 두어, 칸의 포커스를 바꿔도 열린 칸이 다시 미끄러져 들어오지 않습니다.
  // 보조 패널의 두 탭 본문(내 AI·대화 정보). × 는 어느 탭에서든 칸 전체를 닫아요.
  const aiBody = showAi && snap && (
    <ErrorBoundary where="ai-panel" resetKey={roomId}><AiPanel visible={!homeShown} currentDeferredId={flowNow?.deferredPlan?.id} brief={flowNow?.brief || null} reviewEdits={answerReviewEdits.current} snap={snap} user={user} local={local} activity={activity[roomId]} log={log} usageWarnAt={prefs.usageWarnAt} awaitingSetup={workspaceWait === roomId} prefill={aiPrefill && aiPrefill.roomId === roomId ? aiPrefill : null} onPrefillUsed={(n) => setAiPrefill((p) => (p && p.nonce === n ? null : p))}
            approvals={roomApprovals} approvalFocus={approvalFocus} draftKey={`${roomDraftKey(config.serverUrl, user.id, snap.room.id, !!config.windowRoomId)}:ai`}
            onClose={() => openSide(null)} onOpen={actions.open} onToast={notify} onJump={openQuoteSource} onOpenWide={config.windowRoomId ? undefined : openWide} onFlowOpen={(section = 'flow') => { if (roomId === currentRef.current) showRight(section); }} onTasks={updateRoomTasks}
            onLocal={(loc) => { if (loc?.roomId === currentRef.current) setLocal(loc); }} /></ErrorBoundary>
  );
  const infoBody = showInfo && snap && (
    <ErrorBoundary key={snap.room.id} where="info" resetKey={snap.room.id}><InfoPanel snap={snap} user={user} prefs={prefs} onReload={() => reloadHere(snap.room.id)} space={spaces.find((x) => x.id === snap.room.spaceId)} local={local?.roomId === snap.room.id ? local : null} online={online} connected={connected} flow={flowNow} clock={Date.now() + clockSkew.current} focus={infoFocus} onFocusUsed={(n) => setInfoFocus((f) => (f?.nonce === n ? null : f))} onRoomPatch={(patch) => patchRoom(snap.room.id, patch)}
            onClose={() => openSide(null)} onOpen={actions.open} onDm={openDm} onExport={actions.exportDecisions} onToast={notify}
            onFlowState={(st) => putFlow(snap.room.id, st)} onFlowReload={() => loadFlow(snap.room.id)} onTasks={updateRoomTasks}
            onJump={(id) => { setFocus({ messageId: id, nonce: Date.now() }); if (layout.aiMode === 'overlay') openSide(null); }}
            onOpenThread={(id) => { openThread(id); if (layout.aiMode === 'overlay') openSide(null); }}
            onOpenMessage={(id, threadId, moveFocus) => { openRoom(snap.room.id, id, threadId, moveFocus); if (layout.aiMode === 'overlay') openSide(null); }}
            onWorkspaceFile={ref => actions.askAi(null, null, ref)} onArtifact={(a) => setOverlay({ type: 'artifact', a })} onRemoveArtifact={(a) => setOverlay({ type: 'deleteArtifact', a })} /></ErrorBoundary>
  );
  // 주 창에서 포커스가 에이전트 책상으로 막 옮겨 간 렌더(지금 대화 snap 이 아직 남음)에는 옆 칸을 그리지 않아요(창 왼쪽에 잠깐 비치지 않게).
  const sidePanes = !config.windowRoomId && mainView !== 'chat' ? null : (
    <>
      {(showInfo || peekTab) && layout.aiMode === 'overlay' && <div key="scrim" className="pane-scrim" onMouseDown={(e) => { e.preventDefault(); closeInfoPane(e); }} />}
      {/* 두 책상이 나란히 놓여 겹쳐 띄울 자리도 없으면(lib/layout.js 가 null) 옆 칸을 그리지 않아요(눌려 그려지지 않게) */}
      {sideShown && (layout.aiMode || !paneRule) && (
        // 보조 패널: 칸(Leave)은 하나로 두고 위의 탭으로 본문만 바꿔요(탭을 바꿀 때 칸이 다시 미끄러져 들어오지 않게). 자리는 늘 오른쪽.
        <Leave key="side" kind="float" className={`pane pane-${showInfo ? 'info' : 'ai right'}${layout.aiMode === 'overlay' ? ' float' : ''}`} style={{ width: layout.aiWidth, '--float-w': `${layout.aiWidth}px` }} boxRef={showInfo ? infoPaneRef : undefined}>
          <SideTabs tab={showInfo ? 'info' : 'ai'} aiOk={!!snap.me} aiDot={aiDot} room={snap.room} onPick={openSide} onClose={() => openSide(null)} />
          {split('right', layout.aiMode === 'dock', layout.aiWidth, tNow('nav.app.resizeAside'))}
          {showInfo ? infoBody : aiBody}
        </Leave>
      )}
      {openThreadNow && (layout.threadMode || !paneRule) && (
        <Leave key="thread" kind="float" className={`pane pane-thread${layout.threadMode === 'overlay' ? ' float' : ''}`} style={{ width: layout.threadWidth, '--float-w': `${layout.threadWidth}px` }}>
          {layout.threadAlone && split('right', layout.threadMode === 'dock', layout.threadWidth)}
          <ErrorBoundary where="thread" resetKey={openThreadNow.rootId}><ThreadPanel thread={openThreadNow} snap={snap} user={user} connected={connected} agentAi={agentAiOf(local?.roomId === snap.room.id ? local : null, snap.me)} onOpenTask={taskId => showRight('stages', false, taskId)} draftKey={roomDraftKey(config.serverUrl, user.id, snap.room.id, !!config.windowRoomId)}
            bookmarkRefs={bookmarkRefs} reminderRefs={reminderRefs} onRemind={snap.me ? remindFor(snap.room.id) : undefined} rewriteEnabled={!!snap.me && snap.me.ai !== 'none'}
            onBookmark={snap.me ? (m, on) => bookmarkMsg(snap.room.id, m, on) : undefined}
            pending={pendingFor(outbox, snap.room.id, openThreadNow.rootId, openThreadNow.replies || [])} onRetry={actions.retrySend} onDiscard={actions.discardSend}
            linkPreview={prefs.linkPreview !== false} onClose={() => setThread(null)} onSend={actions.postThread} onReact={actions.react} onEdit={actions.edit} onDelete={actions.remove}
            onDecide={actions.decide} onTicket={actions.ticket} onRedraft={actions.redraft} onReadPosition={atEnd => { threadAtEnd.current = atEnd; if (atEnd) markThreadRead(); }}
            onNeedAi={snap.me ? withAi : undefined}
            onSearch={searchThread} onPage={direction => readThreadPage(openThreadNow, direction)} onRetryOpen={() => openThread(openThreadNow.rootId, openThreadNow.focusId)}
            onShowRoot={openQuoteSource} onOpenSource={openQuoteSource} onToast={notify} /></ErrorBoundary>
        </Leave>
      )}
    </>
  );
  // 분할한 대화 화면에서 포커스가 없는 칸(미리보기)의 옆 칸: 그 대화의 캐시(대화 내용·이 Mac 의 방 상태)로 내 AI·대화 정보를 그 칸 안에 그립니다.
  // 포커스 칸과 같은 규칙(칸 하나, 탭 둘, 자리는 오른쪽): 너비는 같은 계산(computeLayout)을 그 칸의 너비로 하고, 같은 값(aiWidth)을 함께 씁니다.
  // 읽기·굴리기·구역 접기, 내 AI 에게 묻기(내 AI 기록과 진행은 메인 프로세스에 방마다 있음)는 칸을 포커스로 바꾸지 않고 하고,
  // 실제 대화가 필요한 일(글·스레드로 가기, 대화 설정·초대 같은 창, 진행 단계 구역, 판정 내보내기, 결과물)은 그 칸을 포커스로 바꾼 뒤 합니다(inPane).
  // 분할 화면의 포커스 없는 칸(ChatPreview)이 실제 대화와 같은 모습으로 그릴 것: 입력칸 초안·봇 칩·공지 숨김 기록·진행 줄·새 메시지 줄.
  // 칸을 눌러 실제 대화(Room)가 되어도 머리 줄·글 목록·입력칸이 한 칸도 움직이지 않게 실제 대화와 같은 값으로 만들어요(위 Room 의 값과 같은 함수).
  function previewChat(id) {
    const entry = roomCache.current.peek(id);
    const s = entry?.snap;
    if (!s) return null;
    return {
      draftKey: roomDraftKey(config.serverUrl, user.id, id, !!config.windowRoomId),
      local: entry.local || null, progress: progress[id], pendingQuestions,
      prefScope: roomScope(config.serverUrl, user.id, id),
      marker: reopenMarker(s, { marker: entry.marker, readTo: readSent.current.get(id) || 0, unread: roomsRef.current.find((r) => r.id === id)?.unread || 0, meId: user.id }),
      flowLine: hasFlow(s.room) ? progressLine({ room: s.room, tasks: s.tasks || [], passes: s.passes || [], members: s.members, meId: user.id, flow: previewFlows[id] || null, online, now: Date.now() + clockSkew.current }) : null,
      // 누를 수 없는 칩이라(입력칸 전체가 inert) 바꾸기 함수는 모양만 맞춰요(없으면 칩이 '보관한 대화' 모양이 됨).
      botChip: s.me ? <BotChip key={id} snap={s} prefs={prefs} features={user.features} busyReason={null} onMine={s.room.archived ? undefined : NOOP_ASYNC} onFollow={NOOP_ASYNC} onToast={notify} /> : null,
    };
  }
  function previewPanels(id, width) {
    const entry = roomCache.current.peek(id);
    const s = entry?.snap;
    const open = sidesOf(id);
    if (!s || (!open.ai && !open.info)) return null;
    // 미리보기 칸에는 스레드가 없어 보조 패널은 늘 나란히 놓여요(겹쳐 뜨지 않음).
    const lay = computeLayout({ width, sidebar: 0, ai: true, aiWidth, squeeze: !paneRule });
    // 미리보기 칸에는 나란히 놓을 자리가 있을 때만 옆 칸을 그려요(겹쳐 띄우면 본문을 가려서, 칸을 눌러 실제 대화가 되면 그때 겹쳐 떠요).
    if (lay.aiMode !== 'dock') return null;
    const fl = previewFlows[id] || null;
    const resizeAi = (w) => { const next = clampAiWidth(w, { width, sidebar: 0, squeeze: !paneRule }); setAiWidth(next); return next; }; // 위 배치(lay)와 같은 인자
    // 캐시의 그 대화를 고칩니다(할 일·진행 단계 응답을 이벤트를 기다리지 않고 바로 반영). 다시 그려 칸에 보이게 합니다.
    const patchCached = (fn) => { roomCache.current.update(id, (e) => ({ ...e, snap: fn(e.snap) })); setPreviewTick((n) => n + 1); };
    const aiEl = open.ai && (
      <ErrorBoundary where="ai-panel" resetKey={id}><PreviewAiPanel visible={!!view.chat} roomId={id} initialLocal={entry.local} currentDeferredId={fl?.deferredPlan?.id} brief={fl?.brief || null} reviewEdits={answerReviewEdits.current}
              snap={s} user={user} activity={activity[id]} usageWarnAt={prefs.usageWarnAt} awaitingSetup={workspaceWait === id} prefill={aiPrefill && aiPrefill.roomId === id ? aiPrefill : null} onPrefillUsed={(n) => setAiPrefill((p) => (p && p.nonce === n ? null : p))}
              approvals={windowRequests.filter((a) => a.roomId === id && (!a.choice || a.primaryOnly))} approvalFocus={approvalFocus} draftKey={`${roomDraftKey(config.serverUrl, user.id, id, false)}:ai`}
              onClose={() => setRoomTab(id, null)} onOpen={(type) => inPane(id, type)} onToast={notify} onJump={(mid, threadId) => openRoom(id, mid, threadId || undefined)} onFlowOpen={(section = 'flow') => inPane(id, section === 'stages' ? 'stages' : 'flow')}
              onTasks={(list) => { if (Array.isArray(list)) patchCached((x) => ({ ...x, tasks: list })); }}
              onLocal={(loc) => roomCache.current.update(id, (e) => ({ ...e, local: loc }))} /></ErrorBoundary>
    );
    const infoEl = open.info && (
      <ErrorBoundary key={id} where="info" resetKey={id}><InfoPanel snap={s} user={user} prefs={prefs} local={local?.roomId === s.room.id ? local : entry?.local || null} space={spaces.find((x) => x.id === s.room.spaceId)} online={online} connected={connected} flow={fl} clock={Date.now() + clockSkew.current}
              onRoomPatch={(patch) => patchCached((x) => patchWith(x, patch))}
              onClose={() => setRoomTab(id, null)} onOpen={(type) => inPane(id, type)} onDm={openDm} onExport={(mode) => inPane(id, 'export', mode)} onToast={notify}
              onFlowState={(st) => putFlow(id, st)} onFlowReload={() => loadFlow(id)} onTasks={(list) => { if (Array.isArray(list)) patchCached((x) => ({ ...x, tasks: list })); }}
              onJump={(mid) => openRoom(id, mid)}
              onOpenThread={(rootId) => openRoom(id, undefined, rootId)}
              onOpenMessage={(mid, threadId, moveFocus) => openRoom(id, mid, threadId, moveFocus)}
              onArtifact={(a) => inPane(id, 'artifact', a)} onRemoveArtifact={(a) => inPane(id, 'deleteArtifact', a)} /></ErrorBoundary>
    );
    return (
      // 포커스 칸과 같은 이름(key)·모양·너비·자리라, 포커스를 바꿔도 칸이 다시 미끄러져 들어오지 않아요.
      <Leave key="side" kind="float" data-pane-keep className={`pane pane-${open.info ? 'info' : 'ai right'}`} style={{ width: lay.aiWidth }}>
        <SideTabs tab={open.info ? 'info' : 'ai'} aiOk={!!s.me} room={s.room} onPick={(tab) => setRoomTab(id, tab)} onClose={() => setRoomTab(id, null)} />
        {lay.aiMode === 'dock' && <SplitHandle width={lay.aiWidth} min={lay.aiMin} max={lay.aiMax} side="right" label={tNow('nav.app.resizeAside')} onResize={resizeAi} onCommit={commitWidth} onReset={() => commitWidth(resizeAi(AI_DEFAULT))} />}
        {open.info ? infoEl : aiEl}
      </Leave>
    );
  }
  // 대화 보기: 탭·분할 화면(ChatDesk)의 포커스 칸에 실제 대화(live)와 그 옆 칸을 그립니다. 열린 대화가 없으면 예전처럼 안내(live)만 보이고, 그 위에 끌어다 놓아 열 수 있습니다.
  // 둘째 칸(대화 목록·에이전트 목록) 접기·펼치기 단추 하나. 신호등 바로 오른쪽(맨 위 줄)에 늘 같은 자리로 고정하고, 대화·에이전트 보기·열림·접힘 모두 이 단추 하나만 씁니다(별도 창 제외).
  // 에이전트 보기의 목록 상태는 Home 이 알려 주고(homeListOpen), 누르면 Home 의 토글을 부릅니다.
  // 둘째 칸이 에이전트 목록이면(주 창은 목록 축, 별도 창은 에이전트 화면을 볼 때) Home 의 목록 토글을 씁니다.
  const agentList = config.windowRoomId ? !!homeShown : list === 'agent';
  // 홈은 둘째 칸이 없어 목록을 접은 모습과 같아요(막대·접기 단추 자리 그대로). 펼치면 마지막으로 본 목록으로 가요.
  const listOpenNow = boardOn ? false : agentList ? homeListOpen : !sideHidden;
  const toggleList = () => { if (boardOn) showList(lastListRef.current); else if (agentList) homeListToggle.current?.(); else toggleSidebar(); };
  toggleListRef.current = toggleList;
  const listToggle = !config.windowRoomId ? (() => {
    const why = !agentList && sideHidden ? sidebarAttention({ rooms, turnCount: turns.count, approvals: approvals.length,
      update, updateStage: updateProg?.stage || '', pendingUsers: (user.isAdmin ? pendingUsers : 0) + orgPending, keyAsks, whatsNew: !!NOTES && whatsNewDot }) : '';
    const label = listOpenNow ? tNow('nav.app.listFold') : tNow('nav.app.listUnfold');
    return <IconButton label={label} title={why ? `${label}. ${why}` : label} shortcut={SIDEBAR_SHORTCUT} onClick={toggleList}><Icon.SidebarLeft size={16} />{why && <i className="list-toggle-dot" aria-hidden="true" />}</IconButton>;
  })() : null;
  // 주 창은 채팅 책상을 늘 그려 두고 작업 공간에서 숨길 때는 hidden 으로만 숨겨요(한 작업 공간: 오갈 때 다시 만들지 않게, 같은 자리 같은 요소).
  // 포커스가 에이전트 책상에 있으면(active 아님) 모든 칸이 미리보기이고 지금 대화(live)는 없어요.
  const closeCover = () => setChatCover(null);
  const chatCoverEl = chatCover === 'bookmarks' ? <BookmarksDialog onClose={closeCover} onOpen={openRoom} onToast={notify} />
    : chatCover === 'threads' ? <ThreadsDialog threads={alertThreads} roomTitle={svcRoomTitle} onClose={closeCover} onOpen={(t) => openRoom(t.roomId, t.threadId, t.threadId)} /> : null;
  const withChatDesk = (live) => (config.windowRoomId ? live : (
    <ErrorBoundary where="chat-desk" resetKey={user.id}>
      <ChatDesk strips={chatStrips} spaceNameOf={(room) => (space?.isDefault ? spaceTag(room, spaces) : '')} online={connected ? online : null} active={!!chatShown && !homeShown} hidden={!view.chat} onActivate={() => setMainView('chat')} work={workCtl} desk={chatDesk} act={splitChat} visible={view.chat} appRef={appRef} rows={chatRows} currentId={currentId} live={live} user={user} views={roomCache.current}
        livePanels={sidePanes} liveOverlay={layout.overlay < sideW - 160 ? layout.overlay : 0 /* 칸보다 넓게 겹쳐 뜨면 본문을 줄이지 않고 덮음 */} previewPanels={previewPanels} previewChat={previewChat} sidesOf={previewSides} onSide={toggleRoomSide} onFocusWidth={onDeskWidths} mins={chatMins}
        entryOf={(id) => (snap && snap.room.id === id ? { snap } : roomCache.current.peek(id))} linkPreview={prefs.linkPreview !== false}
        zoomed={chatZoomed} onZoom={zoomChat} canReopen={chatCanReopen} onReopen={() => runChat('reopen')} previewFailed={previewFailed} onRetryPreview={retryPreview}
        onNew={() => setOverlay({ type: 'new' })} onNewDm={() => setOverlay({ type: 'dm' })} listHidden={sideHidden} onListUnfold={toggleSidebar}
        onListDrop={(room, target) => { dispatchChat({ type: 'drop', room, target }); setMainView('chat'); }} cover={chatCoverEl} />
    </ErrorBoundary>
  ));
  const favoritePeople = Array.isArray(prefs.favoritePeople) ? prefs.favoritePeople : [];
  // 메시지 글쓴이를 두 번 누르기: 그 사람과의 다이렉트 메시지(나는 따로 나와의 대화가 없어 아무것도 하지 않음)
  const openPerson = (id) => { if (id !== user.id) openDm(id); };
  // 즐겨찾는 대화 그룹(칩)
  const chatGroups = Array.isArray(prefs.chatGroups) ? prefs.chatGroups : [];
  // 고른 그룹은 목록마다 따로: 채널 목록은 chatGroupSel, 다이렉트 메시지 목록은 dmGroupSel(이 Mac 에만 기억, electron/main.mjs 개인 설정)
  const chatGroupSel = validSelection(chatGroups, prefs.chatGroupSel);
  const dmGroupSel = validSelection(chatGroups, prefs.dmGroupSel);
  const saveGroups = (next, extra = {}) => savePrefs({ chatGroups: archived ? pruneGroups(next, new Set([...rooms, ...archived].map((r) => r.id))) : next, ...extra });
  // kind: 그룹 줄을 누른 목록('channel' | 'dm'). 새 그룹은 그 목록의 종류로 만들고, 방 고르기는 그 종류의 방만 보여요.
  function chatGroupAction(id, type, kind = 'channel') {
    if (type === 'create') return setOverlay({ type: 'chatGroup', fields: 'both', kind });
    if (type === 'rename') return setOverlay({ type: 'chatGroup', fields: 'name', groupId: id, kind });
    if (type === 'pick') return setOverlay({ type: 'chatGroup', fields: 'rooms', groupId: id, kind });
    if (type === 'delete') return setOverlay({ type: 'chatGroupDelete', groupId: id });
    return undefined;
  }
  // 내 차례 한 줄을 눌렀을 때(내 차례 창과 알림 목록이 같은 동작)
  function openTurnItem(item) {
    if (['stage', 'advance', 'flow'].includes(item.type)) return openFlow(item.roomId);
    if (item.type === 'ai' && item.request) { close(); return viewRequest(item.request); }
    if (item.type === 'ai') { openRoom(item.roomId); if (!wideRef.current) setThread(null); return openSide('ai'); } // 공유 전에 확인할 답은 그 채널의 작업 공간 창에 있습니다.
    if (item.type === 'remind') {
      // 다시 볼 것을 열면 내 차례에서 지웁니다(다시 걸려면 메시지 ⋯ 메뉴에서).
      window.room.reminderSet(item.roomId, item.messageId, item.threadId, null).then(setReminderRefs).catch(() => {});
      return openRoom(item.roomId, item.messageId, item.threadId);
    }
    return openRoom(item.roomId, item.messageId);
  }
  // 홈의 '에이전트가 기다려요': 막대의 에이전트 배지가 세는 것과 같은 것(답을 기다리는 에이전트 작업 + 입력을 기다리는 터미널 탭). 누르면 그 작업을 열어요.
  const waitingKeys = waitingSessions(soloRequests);
  const agentWaiting = [
    ...[...waitingKeys].map(([key, why]) => { const req = soloRequests.find((a) => a.roomId === key); return { key, req, title: approvalRoomName(req) || tNow('solo.agentTask'), ai: parseSolo(key)?.ai || req?.ai || '', wait: waitTip(why) }; }),
    ...desk.tabs.filter((t) => t?.kind === 'terminal' && termStatus[t.id]?.phase === 'waiting' && !(t.resumeKey && waitingKeys.has(t.resumeKey))).map((t) => ({ key: t.id, tab: t, title: t.title || tNow('nav.app.terminal'), ai: '', wait: tNow('solo.wait.form') })),
  ];
  // 기다리는 일 수(lib/waitCounts.js 한 곳, U-008·U-015): 막대 에이전트 배지 = 답을 기다리는 작업.
  const agentTaskCount = waitCounts({ agentRequests: soloRequests, waitingTerminals: waitingTerminals(desk.tabs, termStatus, waitingKeys) }).agentTasks;
  // 홈 숫자 카드: 창을 띄우지 않고 그 자리로 바로 가요(소유자 결정 — 알림 판·에이전트 목록에서도 볼 수 있어 창이 따로 필요 없음).
  // 답을 기다리는 작업 → 에이전트 목록에서 기다리는 첫 작업(승인·질문이 걸린 그 자리), 없으면 에이전트 목록 · 나에게 온 질문 → 가장 급한 판정·질문의 그 글(HomeBoard 가 고름), 없으면 채널 목록 ·
  // 오늘 끝난 작업 → 오늘 끝난 가장 최근 작업(HomeBoard 가 고름, 홈 에이전트 줄을 누를 때와 같은 길), 없으면 에이전트 목록(MF-01). 안 읽은 메시지는 홈 안의 안 읽은 것 카드라 HomeBoard 가 맡아요.
  const boardStat = (key, item = null) => {
    if (key === 'wait') return agentWaiting.length ? openAgentWaiting(agentWaiting[0]) : showList('agent');
    if (key === 'ask') return item ? openTurnItem(item) : showList('channel');
    if (key === 'done') return item ? openBoardAgent(item) : showList('agent');
    return showList('agent');
  };
  // 홈 대시보드의 에이전트 줄: 목록 줄을 누를 때와 같은 길(홈 폴더 확인, 옮기지 않은 옛 채널 세션은 채널의 작업 공간으로)
  // jump: ⌘K 에서 대화 내용으로 찾은 작업이면 { key, entryId, query, n } — 열면서 그 자리로 옮겨 가요(Home 의 jump).
  // 따로 띄운 창도 같은 길: 그 창의 작업 화면(popoutDesk)으로 열어요(lib/agentJump.js).
  function openBoardAgent(r, jump = undefined) {
    return openAgentTask(r, jump, { popout: !!config.windowRoomId, openAi, allowHome: (key) => window.room.soloAllowHome(key), notify: (m) => notify(m, null, 'error'),
      showDesk: () => setPopoutDesk(true), goHome, setKey: setSoloKey, jumps: homeJumps });
  }
  // 홈 대시보드 에이전트 카드의 [새 작업]: 에이전트 책상으로 옮겨 목록의 [새 작업]과 같은 일(Home newChat)을 해요
  function newBoardAgent() {
    goHome();
    homeNewRef.current?.();
  }
  newTaskRef.current = newBoardAgent;
  function openAgentWaiting(item) {
    if (item.req) return viewRequest(item.req);
    goHome();
    return dispatchDesk({ type: 'select', id: item.tab.id });
  }
  // 알림 판의 모두 읽음(lib/readAlerts.js): 새 답글 스레드는 방 서버의 읽음 API(스레드를 열었을 때와 같은 것), 에이전트 새 답변은 이 Mac 의 읽음 기록(soloReadReply, 작업을 봤을 때와 같은 것).
  // 하는 동안(readingAll)에는 단추를 꺼 두어 같은 요청이 겹치지 않아요. 목록은 읽음 사건(스레드)·목록 바뀜(에이전트)으로 다시 받아요.
  const readAllAlertsNow = async () => {
    if (readingAllRef.current) return;
    readingAllRef.current = true;
    setReadingAll(true);
    const gen = sessionGen.current;
    try {
      const result = await readAllAlerts({ threads: alertThreads, agents: alertAgents, alive: () => gen === sessionGen.current,
        readThread: (t) => api('POST', `/api/rooms/${t.roomId}/threads/${t.threadId}/read`, { lastId: t.lastId }), readAgent: (r) => window.room.soloReadReply(r.key, r.unreadReply) });
      const notice = readAllNotice(result);
      if (notice) notify(notice.text, null, notice.tone);
    } finally { readingAllRef.current = false; setReadingAll(false); }
  };
  // 당겨서 새로고침(U-013): 알림(종 판·알림 목록) = 내 차례 + 스레드 + 에이전트 새 답변 + 서비스 봇 확인, 홈 = 방 목록 + 내 차례 + 서비스 봇.
  // 실패하면 throw(보이던 목록·숫자는 그대로). 홈의 에이전트 줄·메모는 HomeBoard 가 함께 다시 읽어요.
  const refreshAlerts = () => Promise.all([pullTurn(), alertThreads.refresh(), reloadAgentUnread(), svc.enabled ? svc.reload() : null]);
  const refreshHome = () => Promise.all([loadRooms(undefined, true), pullTurn(), svc.enabled ? svc.reload() : null]);
  // 알림 목록의 자료·동작: 둘째 칸 알림 목록(모두 보기)과 위 막대 종 단추의 알림 판이 같은 것을 씁니다.
  const alertsTotal = alertsCount({ turn: turns.count, svcAsks: svc.enabled ? svc.counts.asks : 0, threads: alertThreads.items, agents: alertAgents }); // 종 배지
  const alertsProps = alertsOn ? { turn: turns, turnLoading: !turn && !turnError, turnError, onTurnRetry: loadTurnNow, onTurn: openTurnItem,
    threads: alertThreads, agents: alertAgents, onAgent: (row) => openUnreadRow(row).catch((e) => { if (e.code !== 'cancelled') notify(e.message, null, 'error'); }), svcAsks: svc.enabled ? svc.asks : [], svcExtAsks: svc.enabled ? svc.extAsks : [], onSvcExt: (a) => openSvc({ botId: a.botId, tab: 'home' }), offline: !connected, svcRoomTitle, onSvcAsk: (a) => openSvc({ botId: a.botId, tab: 'home', ask: a.id }), onThread: (t) => openRoom(t.roomId, t.threadId, t.threadId), onReadAll: readAllAlertsNow, readingAll, onRefresh: refreshAlerts } : null;
  return (
    <ConsentRooms.Provider value={{ rooms, spaces, active: snap?.room, spaceId: space?.id }}>
    <TerminalWorkspace lastClosed={lastClosedTab} onNextUnread={openNextUnread} onNextRequest={nextSoloRequest} onOpenAi={openAi} key={`${config.serverUrl}:${user.id}`} state={desk} dispatch={dispatchDesk} scope={homeShown ? soloKey || null : roomId} visible={!!homeShown} closeBlocked={!!overlay} termStatus={termStatus} onTermStatus={setTermStatus} onHome={config.windowRoomId ? () => setPopoutDesk(true) : goHome} onToast={notify} onChatCommand={runChat} onActivate={config.windowRoomId ? null : () => setMainView('work')}
      shown={config.windowRoomId ? !!homeShown : view.agent} onCollapse={view.show === 'both' ? () => workCtl.hide('agent') : null}>
    <div className={`app${list === 'svcbot' ? ' svc-view' : ''}${boardOn ? ' home-view' : ''}${prefs.compactChat ? ' compact-chat' : ''}${config.windowRoomId ? ' popout' : ''}${!config.windowRoomId && sideHidden ? ' side-hidden' : ''}${sideMotion ? ' list-moving' : ''}${view.show === 'both' ? ` work-both first-${view.first}${view.dir === 'rows' ? ' work-rows' : ''}` : ''}`} style={{ '--ovl-w': `${layout.overlay}px`, '--side-w': `${sideColW}px`, '--work-a': workRatio(workDrag ?? view.ratio, ...workSize(view)), '--work-b': 1 - workRatio(workDrag ?? view.ratio, ...workSize(view)),
      '--work-rows': `minmax(0, ${workRatio(workDrag ?? view.ratio, ...workSize(view))}fr) 0px minmax(0, ${1 - workRatio(workDrag ?? view.ratio, ...workSize(view))}fr)` }} ref={appRefCb}>
      {/* 위 막대: 워크스페이스 칸 + 입력창 칸(누르면 ⌘K 찾기 창). 칸 자리는 목록 칸 너비(sideColW)와 창 너비로(lib/topBar.js). 별도 창에는 없어요. */}
      {!config.windowRoomId && <ErrorBoundary where="topbar" className="sidebar-error"><TopBar sideW={sideColW} winW={winW} onSearch={() => setOverlay({ type: 'search' })} defaultAi={prefs.defaultAi}
        alerts={alertsProps} alertsCount={alertsTotal} onAlertsOpen={loadTurnNow}
        space={space} spaces={spaces} badges={badges} elsewhereMark={liveCounts ? elsewhereFromCounts(liveCounts, rooms, space) : elsewhereBadge(rooms, space)} user={user} onSwitch={(id) => switchSpace(id)}
        onCreate={() => setOverlay({ type: 'newSpace', parentId: space && !space.isDefault && space.canManage ? space.id : null })} onSettings={() => setOverlay({ type: 'spaceSettings', spaceId: space?.id })}
        onLeave={() => setOverlay({ type: 'spaceSettings', spaceId: space?.id, ask: 'leave' })} onDelete={() => setOverlay({ type: 'spaceSettings', spaceId: space?.id, ask: 'delete' })} /></ErrorBoundary>}
      {/* 앱 맨 위 안내 띠 하나: 위 막대 바로 아래 창 폭(별도 창은 맨 위). 연결 끊김·새로고침 실패를 한 줄 + ↻ 로(shell.css .app-notice) */}
      <AppNotice notice={appNotice} onRefresh={noticeRefresh} icon={<Icon.Refresh size={13} />} />
      {!config.windowRoomId && <ErrorBoundary where="rail" className="sidebar-error"><Rail user={user} space={space} onToast={notify}
        list={list} counts={liveCounts ? { home: liveCounts.home, channel: liveCounts.channel, dm: liveCounts.dm } : railCounts(rooms)} svcBots={svc.enabled ? svc.counts : null} agentTurns={agentTaskCount}
        onList={railList} onSettings={() => setOverlay({ type: 'settings' })} onOpenLook={() => setOverlay({ type: 'settings', tab: 'appearance' })} onFeedback={() => setOverlay({ type: 'feedback' })} pendingUsers={pendingUsers} orgPending={orgPending} onPending={() => setOverlay({ type: 'settings', tab: 'users', focus: 'requests' })}
        onWhatsNew={NOTES ? () => setWhatsNew(true) : undefined} whatsNewDot={whatsNewDot} onLogout={logout} onSwitchAccount={switchAccount} onAccounts={() => setAccountsOpen(true)}
        update={update} updateProgress={updateProg} onUpdate={() => (update?.moveNeeded ? moveApp() : update?.canInstall && [...Object.values(activity), ...Object.values(soloActivity)].some(Boolean) ? startUpdate(true) : setOverlay({ type: 'update' }))} onUpdateRetry={retryUpdate} onlineCount={onlineCount} onlineTotal={spaceOnline.total} onlinePeople={connected && spaceOnline.fresh ? spaceOnline.rows : null} onlineLegacy={spaceOnline.legacy}
          onlineHasMore={spaceOnline.hasMore} onlineLoadingMore={spaceOnline.loadingMore} onlineMoreFailed={spaceOnline.moreFailed} onOnlineMore={spaceOnline.more} onOnlineRefresh={spaceOnline.refresh} offline={!connected} onDm={openPerson} theme={prefs.theme} onTheme={(theme) => savePrefs({ theme })} /></ErrorBoundary>}
      {!config.windowRoomId && (!sideHidden || sideMotion === 'closing') && list !== 'agent' && list !== 'svcbot' && !boardOn && <ErrorBoundary where="sidebar" className="sidebar-error"><Sidebar list={list} motion={sideMotion} onMotionEnd={endSideMotion} navRef={sidebarNav} resize={sideHandle} aiStates={aiStates} drafts={drafts} user={user} rooms={spaceRooms} roomsLoad={roomsLoad} roomsMore={roomsPage.partial ? { loading: roomsPage.loading, failed: roomsPage.failed, onMore: moreRooms } : null} liveCounts={liveCounts} onRefreshRooms={() => Promise.all([loadRooms(undefined, true), loadSpaces()])} archived={spaceArchived} currentId={currentId} connected={connected} keyAsks={keyAsks}
        space={space} spaces={spaces} onNewInSpace={(id) => setOverlay({ type: 'new', spaceId: id })}
        online={online}
        onRoomAction={roomAction} canBeside={workCtl?.canBeside('chat')} onReadAll={readRoomsAll} onNewDm={() => setOverlay({ type: 'dm' })}
        chatGroups={chatGroups} chatGroupSel={chatGroupSel} onChatGroupSel={(id) => savePrefs({ chatGroupSel: id })} dmGroupSel={dmGroupSel} onDmGroupSel={(id) => savePrefs({ dmGroupSel: id })} onChatGroupAction={chatGroupAction}
        onSelect={(id, how) => openRoom(id, undefined, undefined, false, how?.pin ? 'pin' : 'preview')} onNew={() => setOverlay({ type: 'new' })} onBrowse={() => setOverlay({ type: 'browse' })}
        onSettings={() => setOverlay({ type: 'settings' })}
        recent={recentRooms} agentWaiting={agentWaiting} onAgentOpen={openAgentWaiting}
        quick={{ threadN: (alertThreads.items || []).filter((t) => (t.unread || 0) > 0).length, onThreads: () => openCover('threads'), onBookmarks: () => openCover('bookmarks') }}
        onLoadArchived={() => { archivedOpen.current = true; api('GET', '/api/rooms?archived=1').then((a) => setArchived(a.rooms)).catch((e) => notify(e.message, null, 'error')); }} /></ErrorBoundary>}
      {/* 에이전트 목록 자리: Home 이 목록을 portal 로 그려요. 대화 목록 칸과 같은 이름(sidebar)이라 목록 열림을 보는 규칙이 그대로 맞아요(workspace-layout.css). */}
      {/* 늘 그려 두고 채팅 목록을 보는 동안은 숨겨요: Home 이 떠 있는 동안(에이전트 탭이 있거나 에이전트 책상·목록을 보는 중)은 목록을 오가도
          에이전트 목록(스크롤·선택 중인 것)이 그대로 남아요. 에이전트 탭이 하나도 없이 채팅 목록으로 바꾸면 Home 이 내려가 처음부터 다시 그려요. */}
      {!config.windowRoomId && <div className="sidebar list-slot" hidden={list !== 'agent' || undefined} data-list={list === 'agent' && !sideHidden && !agentNarrow ? 'open' : 'closed'} data-float={(agentNarrow && homeListOpen) || undefined} ref={setListSlot} />}
      {/* 서비스 봇 화면(설계안 7.1~7.4): 둘째 칸 봇 목록 + 오른쪽 봇 자세히. 채팅·에이전트 책상은 그려 둔 채 숨겨요(.app.svc-view, serviceBots.css). */}
      {botConsent.dialog}
      {svc.enabled && list === 'svcbot' && <ErrorBoundary key={JSON.stringify([config.serverUrl, user.id, sessionGen.current])} where="svcbots" className="sidebar-error"><ServiceBots svc={svc} user={user} view={svcView} onView={setSvcView} rooms={rooms} roomTitle={svcRoomTitle}
        strips={shellStrips}
        listHidden={sideHidden} listResize={sideHandle} onOpenRoom={openSvcRoom} onToast={notify} /></ErrorBoundary>}
      {/* 홈 대시보드: 둘째 칸 목록 없이 오른쪽 전체. 채팅·에이전트 책상은 그려 둔 채 숨겨요(.app.home-view, homeBoard.css). */}
      {boardOn && <ErrorBoundary where="home-board" className="sidebar-error"><HomeBoard title={space ? (space.isDefault ? tNow('nav.allWorkspaces') : space.name) : ''} rooms={spaceRooms} roomsLoad={roomsLoad} online={connected ? online : null}
        approvals={soloRequests} activity={soloActivity} failed={soloFailed} terms={agentWaiting.filter((x) => x.tab)} asks={[...(turn?.decisions || []), ...(turn?.questions || [])].filter((x) => x?.locked !== 'gone')} onStat={boardStat} onRefresh={refreshHome}
        memo={user.features?.memos === true && <HomeMemo key={sessionGen.current} switchingAccount={switchingAccount} offline={!connected} onToast={notify} />}
        onOpenRoom={(id) => openRoom(id)} onOpenAgent={openBoardAgent} onOpenTerm={openAgentWaiting} onNewAgent={newBoardAgent} onList={showList} user={user} onRoomAction={roomAction} strips={shellStrips} onConnectAgents={() => setOverlay({ type: 'settings', tab: 'ai' })}
        start={startCard} /></ErrorBoundary>}

      {withChatDesk(snap && !homeShown && (config.windowRoomId || snap.room.id === currentId) ? (
        <Room key={snap.room.id} onDm={openPerson} topStrip={topStrip} views={roomCache.current} spaceName={space?.isDefault ? spaceTag(snap.room, spaces) : ''} onSpaceOpen={space?.isDefault && snap.room.spaceId ? () => switchSpace(snap.room.spaceId, { keepRoom: true }) : null} snap={snap} user={user} info={roomInfo} local={local} online={online} connected={connected} draftKey={roomDraftKey(config.serverUrl, user.id, snap.room.id, !!config.windowRoomId)} prefScope={roomScope(config.serverUrl, user.id, snap.room.id)}
          bookmarkRefs={bookmarkRefs} reminderRefs={reminderRefs} onRemind={snap.me ? remindFor(snap.room.id) : undefined} rewriteEnabled={!!snap.me && snap.me.ai !== 'none'}
          onBookmark={snap.me ? (m, on) => bookmarkMsg(snap.room.id, m, on) : undefined}
          onSearch={snap.me ? () => setOverlay({ type: 'search', roomScope: { roomId: snap.room.id, title: snap.room.title } }) : undefined}
          missed={missed && missed.roomId === snap.room.id ? missed : null} onSummarize={actions.summarize} onDismissMissed={() => setMissed(null)} onTicket={actions.ticket} onAskAi={actions.askAi}
          linkPreview={prefs.linkPreview !== false} onRoomAction={roomAction} onOpenSvc={svc.enabled && !config.windowRoomId ? (botId) => openSvc({ botId, tab: 'home' }) : null} onThread={(m, focusReply) => openThread(m.id, null, focusReply)} onReact={actions.react} onPin={actions.pin}
          onOpenSource={openQuoteSource} onFocusMessage={(id) => setFocus({ messageId: id, nonce: Date.now() })}
          progress={progress[roomId]} typingStore={typingStore} marker={marker} focus={focus} onFocusDone={(nonce) => setFocus((f) => (f && f.nonce === nonce ? { ...f, loaded: true, settled: true } : f))}
          aiOn={showAi} infoOn={showInfo} aiDot={aiDot} pendingQuestions={pendingQuestions} loadingOlder={loadingOlder === snap.room.id}
          // 입력칸의 내 봇 칩: 이 대화 봇의 플랫폼(기본 따르기·고정·쉬기)·모델. 플랫폼 저장은 기본 AI 맞추기와 같은 함수(lib/roomAi.js 의 saveMine)를 쓰고, 방과 방 목록을 다시 읽어요
          renderBotChip={snap.me ? () => (
            <BotChip key={snap.room.id} snap={snap} prefs={prefs} features={user.features}
              busyReason={botSwitchBlockOf({ activity: activity[snap.room.id] })}
              openNonce={aiSetup} closeNonce={aiSetupClose} onSetupClose={() => settleAiWait(true)}
              onMine={snap.room.archived ? undefined : async (mine) => {
                await saveMine(window.room, snap.room.id, mine);
                await Promise.all([reloadHere(snap.room.id), loadRooms()]);
              }}
              onFollow={async () => {
                await window.room.api('POST', '/api/me/bot/unpin', { roomIds: [snap.room.id] });
                await Promise.all([reloadHere(snap.room.id), loadRooms()]);
              }}
              onToast={notify} />
          ) : null}
          guideRetry={guideRetryFor(guideRetry, snap, recall)} onGuideRetry={() => { const retry = guideRetryFor(guideRetry, snap, recall); if (retry?.text) showRight('guideEdit', false, null, { guideDraft: retry.text }); else showRight('settings', false, null, { linkDraft: retry?.link }); }} onGuideRetryDismiss={() => { if (snap) { remember(`draft:guide:${snap.room.id}`, ''); remember(`draft:link:${snap.room.id}`, ''); } setGuideRetry(null); }}
          consultOpinions={flowNow?.consultOpinions} consults={flowNow?.consults} onReloadRoom={() => reloadHere(snap.room.id)} flowLine={flowLine} flowOpen={showInfo} onFlowToggle={() => showRight('flow', true)} onFlowOpen={taskId => showRight('stages', false, taskId)} onGuideOpen={() => showRight('guide')}
          onFlowCta={(kind, cta) => {
            // 진행 줄의 바로 가기: 작업 흐름 시작(AI·모델·승인 방식·폴더를 고르는 시작 창) / 기획(이 방의 AI 지침) 올리기 /
            // 정하기(역할이 없으면 채널 정보의 구성원 구역에서 내 역할, 있으면 일할 준비가 안 된 까닭을 보이는 작업 공간 패널)
            if (kind === 'workspace') showAiPane();
            else if (kind === 'assignment') showRight('stages');
            else if (kind === 'advance') { const info = advanceInfo({ room: snap.room, tasks: snap.tasks || [] }); if (info?.next) setAdvanceCta({ ...info, roomId: snap.room.id, room: snap.room, members: snap.members }); }
            // 멈춘 흐름 작업을 이어 함 / 멈춘 내 할 일을 내 AI로 다시: 내 AI 가 없거나 일할 수 없으면 선택 창부터 열고 고른 뒤 이어 합니다.
            else if (kind === 'resume' || kind === 'start') {
              const id = snap.room.id;
              // [시작]은 시작 줄·할 일 줄과 같은 길이에요. 옛 세션을 이어 갈지 골라야 하면 그 할 일 줄을 열어 거기서 고르게 해요.
              const go = () => (kind === 'resume' ? window.room.flowResume(id) : window.room.flowStart(id, cta.taskId)).then((st) => putFlow(id, st)).catch((e) => (e?.code === 'ws_choose' && kind === 'start' ? (showRight('stages', false, cta.taskId), notify(e.message)) : notify(e.message, null, 'error')));
              if (!aiNeedBlock('task', snap, local)) return go();
              withAi('task', go);
            }
            else if (kind === 'review') { showRight('flow', true); requestAnimationFrame(() => openFlowResult(cta.resultId, { onMissing: () => notify(flowStartText(tNow).checkInFlow) })); } // 확인할 것의 카드로
            else if (kind === 'auto') showRight('stages'); // 내 AI 참여: 진행 단계 맨 아래의 스위치로 정합니다
            else if (kind === 'setup') { if (!snap.me?.role) showRight('members'); else showAiPane(); }
            else openOverlay(kind === 'guide' ? 'guideEdit' : 'join');
          }}
          onPanel={actions.togglePanel} onOpen={actions.open} onStage={actions.stage} onPost={actions.post} onEdit={actions.edit} onDelete={actions.remove}
          onNeedAi={snap.me ? withAi : undefined}
          onDecide={actions.decide} onRedraft={actions.redraft} onLoadOlder={loadOlder} onLoadNewer={loadNewer} onLatest={goLatest}
          bottomRef={atBottom} onReachBottom={markRead} onToast={notify}
          pending={pendingFor(outbox, snap.room.id, null, snap.messages)} onRetry={actions.retrySend} onDiscard={actions.discardSend} />
      ) : (!homeShown && !currentId && !config.windowRoomId ? (
        // 대화 보기인데 열린 대화가 없을 때(새 사용자·대화를 나감·빈 공간으로 옮김): 왼쪽 목록은 그대로 보이고 오른쪽에 안내
        <main className="empty-main">
          <div className="empty-main-top drag" />
          {chatStrips}
          {(() => {
            // 왼쪽 목록에 맞는 안내와 단추 하나(U-018, lib/emptyPane.js)
            // 목록을 접어 두었으면 '왼쪽 목록에서' 대신 '목록을 펼쳐' 안내와 [목록 펼치기] 보조 단추(MF-02)
            const pane = emptyPane({ list, rooms: spaceRooms, roomsLoad, listHidden: sideHidden });
            const dm = pane.action === 'dm';
            const primary = { label: <>{dm ? <Icon.Chat size={14} /> : <Icon.Plus size={14} />}{tNow(dm ? 'nav.newDm' : 'nav.newChannel')}</>, onClick: () => setOverlay({ type: dm ? 'dm' : 'new' }) };
            const secondary = pane.unfold ? { label: <><Icon.SidebarLeft size={14} />{tNow('nav.app.listUnfold')}</>, onClick: toggleSidebar } : undefined;
            const title = pane.kind === 'noChannels' ? tNow('nav.app.noChannels') : pane.kind === 'noDms' ? tNow('nav.app.noDms') : tNow('nav.app.nothingOpen');
            const desc = { pickChannel: tNow('nav.app.pickChannel'), pickDm: tNow('nav.app.pickDm'), unfoldChannel: tNow('nav.app.unfoldChannel'), unfoldDm: tNow('nav.app.unfoldDm') }[pane.hint];
            return <Empty icon={<Icon.Chat size={22} />} title={title} desc={desc} primary={primary} secondary={secondary} />;
          })()}
        </main>
      ) : !homeShown && (() => {
        const waitHere = roomWait?.roomId === currentId;
        const skelRow = rooms.find((r) => r.id === currentId) || (archived || []).find((r) => r.id === currentId) || null;
        // 열지 못한 채널(기억해 둔 화면 없음): 뼈대를 멈춰 두고, 까닭과 ↻ 는 앱 맨 위 안내 띠 하나로(roomFailText·끊김 띠). 연결이 돌아오면 onConnStatus 가 다시 읽습니다.
        const skel = <RoomSkeleton key={currentId} roomId={currentId} still={waitHere} offline={waitHere && !!roomWait.waiting} room={skelRow} title={skelRow?.title || ''} />;
        return <div className="skel-host">{skel}{chatStrips}</div>; // 띠 유무와 상관없이 같은 틀(뼈대가 다시 마운트되지 않게)
      })()
      ))}
      {(homeWanted || homeKept.current) && <div className="home-workarea" hidden={!(agentShown ?? homeShown)} inert={(agentNarrow && homeListOpen) || undefined} data-drop-note={tNow('misc.work.onlyAgent')}>
        {config.windowRoomId && homeShown && currentId && <button className="btn sm home-room-return" onClick={() => setPopoutDesk(false)}>{backTo(snap?.room, tNow)}</button>}
        <ErrorBoundary where="home" resetKey={user.id}><PersonalReplyShare.Provider value={openPersonalShare}><Home work={workCtl} homeOpenRef={homeOpenRef} homeNewRef={homeNewRef} homeJump={homeJumps} onFindTask={() => setOverlay({ type: 'search', agentScope: true })} listSlot={config.windowRoomId ? undefined : listSlot} slotNarrow={agentNarrow} listShown={list === 'agent'} dragRoot={config.windowRoomId ? null : appRef} onAgentList={showAgentList} unreadJump={unreadJump} topStrip={stripAt === 'desk' ? topStrip : null}
            listWidth={sideColW} listResize={sideHandle} onListOpen={setHomeListOpen} listToggleRef={homeListToggle} listOpenPref={!sideHidden} onListOpenPref={setListShown} active={!!homeShown} sel={soloKey} onSel={setSoloKey} activity={soloActivity} approvals={soloRequests} failed={soloFailed} approvalFocus={approvalFocus} roomActivity={activity} roomApprovals={windowRequests.filter((a) => typeof a.roomId === 'number')}
            firstTaskRequested={firstTaskRequested} onFirstTaskOpened={() => setFirstTaskRequested(false)}
            defaultFolder={prefs.defaultFolder} usageWarnAt={prefs.usageWarnAt} draftKeyOf={(key) => soloDraftKey(config.serverUrl, user.id, key)} onOpenAi={openAi} onSettings={() => setOverlay({ type: 'settings', tab: 'ai' })} onToast={notify} deskCovered={desksCovered({ popout: !!config.windowRoomId, list })} /></PersonalReplyShare.Provider></ErrorBoundary>
      </div>}

      {/* 두 책상 사이 경계(한 작업 공간, 둘 다 보일 때만). 자리는 CSS order(workspace-layout.css). */}
      {view.show === 'both' && <WorkDivider dir={view.dir} mins={workSize(view).slice(1)} ratio={workRatio(workDrag ?? view.ratio, ...workSize(view))} onPreview={setWorkDrag} onResize={(ratio) => actWork({ type: 'resize', ratio })} />}
      {/* 숨은 종류의 목록 줄을 작업 공간에 끌어 놓기(가장자리: 나란히, 가운데: 바꿔 보기). 그리는 것은 없음. */}
      {!config.windowRoomId && <WorkDrop rootRef={appRef} chatShown={view.chat} agentShown={view.agent} allow={{ columns: pairCols, rows: pairRows }} onDrop={(kind, id, zone) => {
        const place = () => actWork(zone === 'center' ? { type: 'switch', kind } : { type: 'place', kind, side: zone });
        // 채팅은 바로 열리고, 에이전트 대화는 홈 폴더 확인을 거칠 수 있어 연 뒤에만 자리를 바꿔요(취소하면 그대로).
        if (kind === 'chat') { place(); openRoom(Number(id)); }
        else Promise.resolve(homeOpenRef.current?.(id)).then((ok) => { if (ok) place(); });
      }} />}
      {/* 오른쪽 칸들(스레드·내 AI·대화 정보). 대화 화면에서는 포커스 칸 안에 놓고(ChatDesk livePanels), 별도 창은 여기 창 오른쪽에 놓습니다. */}
      {!deskSides && sidePanes}

      {overlay?.type === 'soloShare' && <Suspense fallback={<Modal title={tNow('nav.app.shareAnswer')} onClose={close}><p role="status"><LoadingText text={tNow('nav.app.loadingTargets')} /></p></Modal>}>
        <SoloShareDialog initialRoom={overlay.initialRoom ?? (view.chat && !config.windowRoomId ? chatActiveRoom(chatDesk) : null)} source={overlay.source} rooms={withShownDms(rooms, currentId)} spaces={spaces} server={config.serverUrl} userId={user.id}
          onClose={close} onViewSent={openSharedMessage} onSent={(target, message) => {
            close();
            if (message.kind === 'question') refreshTurn();
            const sent = message.kind === 'question' ? tNow('nav.app.questionSent') : tNow('nav.app.messageSent');
            notify(tNow('nav.app.sentTo', { name: target.name, sent }), target.id, 'info', { messageId: message.id });
          }} />
      </Suspense>}
      {infoPaneAsk}
      {overlay?.type === 'bookmarks' && <BookmarksDialog modal onClose={close} onOpen={openRoom} onToast={notify} />}
      {overlay?.type === 'threads' && <ThreadsDialog modal threads={alertThreads} roomTitle={svcRoomTitle} onClose={close} onOpen={(t) => openRoom(t.roomId, t.threadId, t.threadId)} />}
      {overlay?.type === 'search' && <SearchPalette svcOn={svc.enabled} key={overlay.threadScope ? `thread:${overlay.threadScope.roomId}:${overlay.threadScope.rootId}` : overlay.roomScope ? `room:${overlay.roomScope.roomId}` : overlay.agentScope ? 'agent' : 'global'} threadScope={overlay.threadScope} roomScope={overlay.roomScope} agentScope={!!overlay.agentScope} rooms={spaceRooms} findRooms={roomsPage.partial ? findFarRooms : null} space={space} spaces={spaces} connected={connected} onClose={close} onOpen={openSearchResult}
        sideW={config.windowRoomId ? 0 : sideColW} winW={winW} onAction={searchActions} onAsk={config.windowRoomId ? null : openAsk} onAgents={() => setOverlay({ type: 'settings', tab: 'ai' })} onSafety={() => setOverlay({ type: 'settings', tab: 'bot' })}
        onAgent={(row, jump) => { close(); void openBoardAgent(row, jump); }}
        bots={svc.enabled && !config.windowRoomId ? svc.bots : null} onBot={svc.enabled && !config.windowRoomId ? (id) => { close(); openSvc({ botId: id, tab: 'home' }); } : null} />}
      {ask && <AskPanel key={ask.key} question={ask.question} spaceId={space && !space.isDefault ? space.id : null} status={ask.status} box={ask.box} me={user} rooms={spaceRooms.filter((r) => !r.dm && !r.archived).slice(0, 4)}
        onClose={() => setAsk(null)} onOpenSource={(r) => { setAsk(null); return r.kind === 'guide' ? setOverlay({ type: 'settings', tab: guideSettingsTab(r.open, { hasOrg: hasOrg(org) }) }) : openRoom(r.roomId, r.id, r.threadId || undefined); }} onShare={shareAsk} onTask={taskFromAsk}
        onAgents={() => { setAsk(null); setOverlay({ type: 'settings', tab: 'ai' }); }} onNoticed={() => savePrefs({ askAiNoticed: ask.status.noticeKey })}
        context={ask.context} onOpenScreen={openScreen} onCard={askCard} />}
      {/* 채널 둘러보기: 공개 채널에 참여하면 목록을 다시 읽고, [열기]로 그 채널로 가요(별도 창이면 주 창에서) */}
      {overlay?.type === 'browse' && <BrowseChannelsDialog space={space} spaces={spaces} onClose={close} onJoined={() => loadRooms(undefined, true).catch(() => {})}
        onOpen={(id) => { close(); if (config.windowRoomId) window.room.openInMain(id).catch((e) => notify(e.message, null, 'error')); else openRoom(id); }} />}
      {overlay?.type === 'dm' && <DmDialog user={user} online={connected ? online : null} favorites={favoritePeople} space={space} onClose={close} onPick={(id) => { close(); openDm(id); }} />}
      {overlay?.type === 'help' && <HelpDialog onClose={close} />}
      {advanceCta && (
        <AdvanceConfirm info={advanceCta} room={advanceCta.room} members={advanceCta.members} user={user} onClose={() => setAdvanceCta(null)}
          onConfirm={(nominee) => {
            const a = advanceCta;
            setAdvanceCta(null);
            // 끝나지 않은 할 일 때문에 막혔으면 그 수로 다시 묻습니다(방 정보의 [다음 단계로 넘기기]와 같음, lib/flow.js advanceFailure).
            // 다시 묻는 창은 새로 열리니 고른 다음 단계 담당자·권한 시작 방식을 실어 그대로 보여 줘요(nominee).
            window.room.flowAdvance(a.roomId, a.stage.id, a.open > 0, nominee).then((next) => { if (next?.id === a.roomId) patchRoom(a.roomId, { room: next }); }, (e) => {
              const fail = advanceFailure(e, { force: a.open > 0, open: a.open });
              if (fail.reask && currentRef.current === a.roomId) return setAdvanceCta({ ...a, open: fail.reask, nominee });
              notify(fail.reask ? e.message : fail.text, null, fail.reask ? 'error' : fail.tone);
            });
          }} />
      )}
      {invitePending && !config.windowRoomId && !overlay && !approval && (
        <Modal title={tNow('nav.app.inviteTitle')} desc={tNow('nav.app.inviteDesc')}
          onClose={dismissInvitation} lockOutside={inviteBusy ? 'strict' : false} lockEscape={inviteBusy} foot={<>
            <button type="button" className="btn text" disabled={inviteBusy} onClick={dismissInvitation}>{tNow('nav.app.inviteDismiss')}</button>
            <BusyButton type="button" className="btn primary" busy={inviteBusy} busyText={tNow('nav.app.joining')} onClick={acceptInvitation}>{tNow('nav.app.joinChannel')}</BusyButton>
          </>}>
          {inviteError && <p role="alert" className="hint warn">{inviteError}</p>}
          {inviteError && !inviteBusy && <button type="button" className="btn" onClick={logout}>{tNow('nav.app.otherAccount')}</button>}
        </Modal>
      )}
      {accountsOpen && <AccountsScreen serverUrl={config.serverUrl} onClose={() => setAccountsOpen(false)} onSwitch={(id) => { setAccountsOpen(false); switchAccount(id); }} onAdd={() => { setAccountsOpen(false); switchAccount(null); }} />}
      {whatsNew && NOTES && !overlay && !approval && !invitePending && <WhatsNewDialog releases={RELEASES} onClose={closeWhatsNew} />}
      {/* 회사 기본 워크스페이스(dialogs/OrgHomeDialog.jsx): 대표 회사 관리자가 아직 정하지 않았으면 꼭 정하게 해요(닫을 수 없음). 처음 설정 중에는 끝난 뒤에 떠요. */}
      {org?.me?.orgRole === 'main' && org.isPublic !== true && 'homeSpace' in org && !org.homeSpace && !setupOpen && !approval && !invitePending
        && <OrgHomeDialog required org={org} onToast={notify} onDone={async () => { await loadOrg(); await loadSpaces(); }} />}
      {/* 처음 설정(components/Onboarding.jsx): 새 계정은 전체, 새 Mac 은 이 Mac 에서 할 것만. 그만두면 이어 하기 카드, 끝내면 시작 목록이 홈 맨 위 카드로(startCard). */}
      {setupOpen && !approval && <Onboarding flow={setupOpen.flow} step={setupOpen.step} resumed={setupOpen.resumed} user={user} prefs={prefs} onPrefs={savePrefs} onUser={setUser} onProgress={setupProgress} onFinish={setupFinish} onQuit={setupQuit} onToast={notify} />}
      {setupResume && !approval && !overlay && <ResumeCard progress={resumeProgress(setupResume.flow, setupMac?.step)}
        onGo={() => { writeSetupMac({ quit: false }); setSetupOpen({ flow: setupResume.flow, step: setupMac?.step || MAC_FLOWS[setupResume.flow][0], resumed: true, replay: false }); }}
        onLater={() => { setSetupLater(true); notify(tNow('nav.app.askLater'), null, 'info'); }} onClose={() => setSetupLater(true)} />}
      {overlay?.type === 'myTurn' && <MyTurnDialog turn={turn} flowChecks={flowChecks} rooms={rooms} local={turnLocal} loading={turnLoad.busy || (!turn && !turnError)} error={turnError} onRetry={loadTurnNow} onRefresh={pullTurn} onClose={close} onOpen={openTurnItem} />}
      {overlay?.type === 'remind' && <RemindDialog onClose={close} onSave={async (at) => {
        setReminderRefs(await window.room.reminderSet(overlay.roomId, overlay.messageId, overlay.threadId, at));
        close();
        notify(tNow('nav.app.remindAt', { when: remindWhen(at) }));
      }} />}
      {overlay?.type === 'update' && update?.version && (
        <Confirm title={updateAskText(update)} confirmLabel={update.canInstall ? undefined : tNow('nav.app.copyCommand')} onClose={close}
          onConfirm={async () => {
            close();
            if (update.canInstall) return startUpdate();
            await window.room.copyText(update.command).then(() => notify(tNow('nav.app.installCopied'))).catch((e) => notify(e.message, null, 'error'));
          }} />
      )}
      {overlay?.type === 'new' && (
        <NewRoomDialog user={user} online={connected ? online : null} favorites={favoritePeople} defaultAi={prefs.defaultAi} rooms={rooms} space={spaces.find((x) => x.id === overlay.spaceId) || space} spaces={spaces} onClose={close} onCreated={async (s, { guideFailed, linkFailed, linkDraft } = {}) => {
          // 채널은 이미 만들어졌으니 목록을 다시 읽지 못해도 실패로 돌려주지 않습니다(돌려주면 '만들기'가 다시 켜져 같은 채널이 또 생김).
          await loadRooms().catch(() => {});
          if (linkFailed) notify(linkFailed === 'unsupported' ? tNow('nav.app.linkUnsupported') : tNow('nav.app.linkFailed'), s.room.id, 'error');
          // 방은 만들었지만 AI 지침만 올리지 못했으면, 쓴 글을 잃지 않게 들고 있다가 방에서 [다시 올리기]로 이어 줍니다.
          setGuideRetry(guideFailed || linkDraft ? { roomId: s.room.id, text: guideFailed || '', link: linkDraft || '' } : null);
          // 별도 창에서 만든 채널은 주 창에서 엽니다(이 창은 제 채널을 그대로 보여 줍니다).
          if (config.windowRoomId) window.room.openInMain(s.room.id).catch((e) => notify(e.message, null, 'error'));
          else openRoom(s.room.id); // 홈·서비스 봇 화면에서 만들었으면(⌘N 포함) 채널 목록으로 옮겨 책상을 보여요
          close();
        }} />
      )}
      {overlay?.type === 'flowStart' && snap?.room.id === overlay.roomId && snap.me && (
        <FlowStartDialog key={overlay.roomId} snap={snap} local={local?.roomId === snap.room.id ? local : null} usageWarnAt={prefs.usageWarnAt} onClose={close} onToast={notify}
          onOpenSettings={() => setOverlay({ type: 'settings', tab: 'ai' })}
          onOpenWorkspace={() => { close(); showAiPane(); }}
          onLocal={(loc) => { if (loc?.roomId === currentRef.current) setLocal(loc); }}
          onOpenGuide={() => { close(); showRight('guideEdit'); }} onStarted={(st) => putFlow(overlay.roomId, st)} />
      )}
      {overlay?.type === 'svcBotsRoom' && (() => {
        const row = rooms.find((r) => r.id === overlay.roomId) || (archived || []).find((r) => r.id === overlay.roomId);
        return row ? <ServiceBotsRoom room={row} user={user} svc={svc} onToast={notify} onClose={close} onOpenScreen={() => { close(); openSvc(); }} /> : null;
      })()}
      {overlay?.type === 'invite' && snap && <InviteDialog snap={snap} space={spaces.find((x) => x.id === snap.room.spaceId)} onClose={close} />}
      {overlay?.type === 'newSpace' && (
        <NewSpaceDialog user={user} spaces={spaces} parentId={overlay.parentId} pickParent onClose={close} onCreated={async (sp, memberIds = []) => {
          const failures = [];
          for (const memberId of memberIds) {
            try { await window.room.api('POST', `/api/spaces/${sp.id}/members`, { userId: memberId }); }
            catch (error) { failures.push(error.message || tNow('nav.app.userId', { id: memberId })); }
          }
          await loadSpaces().catch(() => {});
          setSpaceId(sp.id);
          remember('lastSpace', String(sp.id));
          setCurrentId(null);
          if (failures.length) notify(tNow('nav.app.membersFailed', { n: failures.length }), null, 'error');
          else notify(tNow('nav.app.spaceCreated'));
          close();
        }} />
      )}
      {overlay?.type === 'spaceSettings' && spaces.some((x) => x.id === overlay.spaceId) && (
        <SpaceSettingsDialog key={overlay.spaceId} space={spaces.find((x) => x.id === overlay.spaceId)} user={user} online={online} fresh={overlay.fresh} initialAsk={overlay.ask || null} onClose={close} onToast={notify}
          onChanged={() => loadSpaces().catch(() => {})} onLeaving={() => { leavingSpace.current = overlay.spaceId; }} onLeaveFailed={() => { leavingSpace.current = null; }}
          onLeft={async () => { close(); await loadSpaces().catch(() => {}); switchSpace(null); await loadRooms().catch(() => {}); }} />
      )}
      {overlay?.type === 'artifact' && <ArtifactDialog roomId={roomId} current={overlay.a} onClose={close} />}
      {overlay?.type === 'redraft' && (
        <RedraftDialog updatedQuestion={overlay.m.meta?.outdatedQuestion} onClose={close} onSend={async (note) => {
          await window.room.aiRedraft(roomId, overlay.m.id, overlay.m.meta?.questionId, note);
          close();
        }} />
      )}
      {overlay?.type === 'deleteMessage' && (
        <Confirm title={tNow('nav.app.askDeleteMsg')} onClose={close}
          onConfirm={() => act(async () => applyUpdated(roomId, overlay.m.id, (await api('DELETE', `/api/rooms/${roomId}/messages/${overlay.m.id}`, {
            expectedBodyRev: overlay.m.bodyRev,
          }))?.message)).then(close, close)} />
      )}
      {overlay?.type === 'deleteArtifact' && (
        <Confirm title={tNow('nav.app.askDeleteMaterial', { title: overlay.a.title })} onClose={close}
          onConfirm={() => act(() => api('DELETE', `/api/rooms/${roomId}/artifacts/${overlay.a.id}`)).then(() => { close(); notify(tNow('nav.app.materialDeleted')); }, close)} />
      )}
      {overlay?.type === 'archive' && snap && (
        <Confirm title={tNow('nav.app.askArchive')} onClose={close}
          onConfirm={() => act(() => api('PATCH', `/api/rooms/${roomId}`, { archived: true })).then(() => {
            close();
            // 별도 창은 제 채널만 보여 주므로 닫지 않고 읽기 전용이 된 채널을 그대로 보여 줍니다(room.changed 이벤트가 '보관됨'으로 바꿈). 주 창은 홈으로.
            if (!config.windowRoomId) closeRoomView(roomId);
            notify(tNow('nav.app.archived'));
          }, close)} />
      )}
      {overlay?.type === 'unarchive' && snap && (
        <Confirm title={tNow('nav.app.askUnarchive')} onClose={close}
          onConfirm={() => act(() => api('PATCH', `/api/rooms/${roomId}`, { archived: false })).then(() => { close(); notify(tNow('nav.app.unarchived')); }, close)} />
      )}
      {overlay?.type === 'leave' && snap && (
        <Confirm title={leaveRoomAsk(snap.room.title, snap.openRequests?.some((r) => r.targetUserId === user.id))} onClose={close}
          onConfirm={() => act(async () => {
            const leaving = { id: roomId, title: snap.room.title };
            try {
              await api('POST', `/api/rooms/${leaving.id}/leave`);
            } catch (e) {
              // 그사이 혼자 남았으면(목록의 구성원 수가 낡았을 때) 방 서버가 나가기를 거절합니다. 나가기가 경고 없이 삭제가 되지 않게 삭제 확인 창으로 다시 묻습니다.
              if (e.code !== 'last_member') throw e;
              setRooms((list) => list.map((r) => (r.id === leaving.id ? { ...r, memberCount: 1 } : r)));
              setOverlay({ type: 'deleteRoom', roomId: leaving.id, title: leaving.title, last: true });
              return;
            }
            forgetRoom(roomId);
            close();
            closeRoomView(roomId); // 나간 방의 탭을 닫습니다(그 칸의 다음 탭이 보임).
            await loadRooms();
          }).catch(close)} />
      )}
      {overlay?.type === 'deleteRoom' && (
        <Confirm key={overlay.last ? 'last' : 'ask'} title={deleteRoomAsk(overlay.title, { last: !!overlay.last })} onClose={close}
          onConfirm={() => act(async () => {
            deletingRoom.current = overlay.roomId;
            try {
              await window.room.roomDelete(overlay.roomId);
            } catch (e) {
              deletingRoom.current = null;
              // 그사이 다른 구성원이 들어왔으면 방 서버가 삭제를 거절합니다. 방 목록을 다시 읽어(방 메뉴가 "방 나가기"로 돌아감) 까닭을 알립니다.
              if (e.code !== 'has_members') throw e;
              close();
              notify(deleteHasMembers());
              await loadRooms().catch(() => {});
              if (currentRef.current === overlay.roomId) reloadHere(overlay.roomId).catch(() => {});
              return;
            }
            clearRoomDrafts(overlay.roomId);
            forgetRoom(overlay.roomId);
            close();
            closeRoomView(overlay.roomId); // 삭제한 방의 탭을 모든 칸에서 닫습니다.
            notify(tNow('nav.app.deleted'));
            await loadRooms();
          }).catch(close)} />
      )}
      {overlay?.type === 'leaveDm' && (
        <Confirm title={leaveDmAsk(overlay.name)} onClose={close}
          onConfirm={() => act(async () => {
            leavingDm.current = true;
            try { await window.room.roomClear(overlay.roomId); } finally { leavingDm.current = false; }
            clearRoomDrafts(overlay.roomId);
            forgetRoom(overlay.roomId);
            close();
            closeRoomView(overlay.roomId); // 나간 대화의 탭을 모든 칸에서 닫습니다(목록에서도 사라짐).
            await loadRooms();
          }).catch(close)} />
      )}
      {overlay?.type === 'chatGroup' && (() => {
        const group = chatGroups.find((g) => g.id === overlay.groupId) || null;
        if (overlay.fields !== 'both' && !group) return null;
        // 그 목록의 종류(채널·다이렉트 메시지)만 고르고, 섞인 예전 그룹의 다른 종류 방은 그대로 둬요(lib/navLists.js).
        const kind = overlay.kind || 'channel';
        const kindOf = kindIndex([...rooms, ...(archived || [])]);
        const joinedRooms = rooms.filter((r) => r.joined && !r.archived && roomKind(r) === kind);
        const selKey = kind === 'dm' ? 'dmGroupSel' : 'chatGroupSel';
        return (
          <ChatGroupDialog kind={kind} kindOf={kindOf} fields={overlay.fields} groups={chatGroups} group={group} rooms={joinedRooms} initialIds={group ? group.roomIds.filter((id) => kindOf(id) === kind) : []} onClose={close}
            onSubmit={({ name, roomIds }) => {
              close();
              if (overlay.fields === 'both') { const id = newGroupId(kind); saveGroups(addGroup(chatGroups, { id, name, roomIds }, { kindOf }), { [selKey]: id }); } else if (overlay.fields === 'name') saveGroups(renameGroup(chatGroups, group.id, name, { kindOf }));
              else saveGroups(setGroupRooms(chatGroups, group.id, mergeGroupRooms(group, kind, roomIds, kindOf)));
            }} />
        );
      })()}
      {overlay?.type === 'chatGroupDelete' && chatGroups.some((g) => g.id === overlay.groupId) && (
        <Confirm title={tNow('nav.app.askDeleteGroup', { name: chatGroups.find((g) => g.id === overlay.groupId).name })} confirmLabel={tNow('home.memo.remove')} danger onClose={close}
          onConfirm={async () => { close(); await saveGroups(removeGroup(chatGroups, overlay.groupId), { ...(chatGroupSel === overlay.groupId ? { chatGroupSel: ALL_GROUP } : {}), ...(dmGroupSel === overlay.groupId ? { dmGroupSel: ALL_GROUP } : {}) }); }} />
      )}
      {overlay?.type === 'feedback' && <FeedbackDialog onClose={close} onToast={notify} />}
      {overlay?.type === 'settings' && (
        <Settings user={user} serverUrl={config.serverUrl} prefs={prefs} initialTab={overlay.tab} focusSection={overlay.focus || ''} focusProfile={overlay.focusProfile} whatsNewDot={whatsNewDot} onWhatsNew={NOTES ? () => { close(); setWhatsNew(true); } : undefined} onReplaySetup={() => { close(); setSetupOpen({ flow: 'full', step: 'welcome', resumed: false, replay: true }); }} pendingUsers={pendingUsers} org={org} orgPending={orgPending} onOrgRefresh={loadOrg} onOrgPending={setOrgPending} onClose={close} onToast={notify} rooms={rooms} onOpenRoomInfo={(id) => { close(); roomAction(id, 'info'); }}
          onRoomMute={async (id, mute) => { try { const { prefs: p } = await api('PATCH', `/api/rooms/${id}/prefs`, { mute, muted: mute !== 'on' }); applyPrefs(id, p); return true; } catch (e) { notify(e.message, null, 'error'); return false; } }}
          onUser={setUser} onUsersChanged={() => { loadRooms(undefined, true).catch(() => {}); loadSpaces().catch(() => {}); }}
          onPrefs={async (patch) => {
            // 저장에 실패하면 스위치·입력칸은 저장된 값 그대로이고(반환값 없음), 메인이 준 이유를 짧게 알립니다.
            // 기본 작업 폴더는 폴더 칸이 이유를 그 자리에 보이므로 알림 줄로 한 번 더 알리지 않습니다(던져서 넘김).
            try { const next = await window.room.setPrefs(patch); setPrefs(next); putSharedFrom(patch, next); return next; } catch (e) {
              if ('defaultFolder' in patch) throw e;
              notify(e.message || tNow('nav.app.saveFailed'), null, 'error');
              return undefined;
            }
          }}
          onLogout={logout}
          onWiped={() => {
            dispatchDesk({ type: 'reset' });
            setAiPrefill(null);
            clearAiDrafts();
            clearHomeMemo();
            // 이 Mac 에 남은 내 자료를 지운 뒤: 화면에 쓰던 글(입력칸 초안)도 지우고, 보고 있던 방의 상태를 다시 읽습니다.
            try {
              const prefix = `draft:${config.serverUrl}:${user.id}:`;
              const deskPrefix = deskAccountPrefix(config.serverUrl, user.id);
              for (const k of Object.keys(localStorage)) if (k.startsWith(prefix) || (deskPrefix && k.startsWith(deskPrefix)) || (recentKey && k === recentKey)) localStorage.removeItem(k);
            } catch {}
            setRecentRooms([]); // 홈의 '최근에 본 것'도 메모리에서 비워요(남기면 다음에 방을 열 때 예전 목록을 다시 저장해요).
            // 화면이 들고 있던 방·스레드의 글은 지운 보관소에서 온 것이므로 비우고 다시 읽습니다(방 서버에 아직 남은 글만 다시 보임).
            setThread(null);
            setMissed(null);
            setFocus(null);
            setMarker(null);
            roomCache.current.clear(); // 지운 보관소에서 풀어 둔 다른 방의 글도 버립니다.
            setPreviewTick((n) => n + 1);
            clearPlanDrafts();
            answerReviewEdits.current.clear();
            composerMemo.drop();
            clearThumbs(); // 받아 둔 그림
            arrived.current = [];
            pendingThread.current = null;
            const open = currentRef.current;
            // 대화 화면의 탭·분할 배치도 지웁니다(저장해 둔 chatDesk 도 지워짐). 보고 있던 대화만 탭 하나로 남깁니다.
            dispatchChat({ type: 'reset' });
            if (!config.windowRoomId && open) dispatchChat({ type: 'open', room: open });
            if (open) {
              setSnap(null);
              window.room.local(open).then(setLocal).catch(() => {});
              loadRoom(open, { latest: true }).catch((e) => notify(e.message, null, 'error'));
            }
            loadRooms(undefined, true).catch(() => {});
            refreshTurn();
            notify(tNow('nav.app.dataDeleted'));
          }} />
      )}

      {/* more: 이어서 가운데에 뜰 요청 수(다른 방·말풍선 안 칸으로 답할 것은 세지 않음, approvalPlacement) */}
      {approval?.choice && <ChoiceDialog key={approval.id} req={approval} more={moreApprovals} onDismiss={() => setDismissedApprovals((d) => new Set([...d, approval.id]))} />}
      {approval?.form && <FormDialog key={approval.id} req={approval} more={moreApprovals} onDismiss={() => setDismissedApprovals((d) => new Set([...d, approval.id]))} />}
      {/* 계획 승인은 일반 도구 승인 창([거절]) 대신 계획 카드와 같은 [계속 계획]·[승인하고 진행] 창으로 */}
      {approval?.kind === 'plan' && !approval.choice && !approval.form && <PlanDialog key={approval.id} req={approval} more={moreApprovals} onDismiss={() => setDismissedApprovals((d) => new Set([...d, approval.id]))} />}
      {approval && !approval.choice && !approval.form && approval.kind !== 'plan' && (
        <ApprovalDialog key={approval.id} req={approval} more={moreApprovals}
          onDismiss={() => setDismissedApprovals((d) => new Set([...d, approval.id]))}
          onAnswer={async (answer) => {
            // 승인은 메인 프로세스가 사람이 실제로 누른 입력인지 확인합니다. 받지 않으면 창을 그대로 두고 까닭을 알립니다.
            try {
              await window.room.respondApproval(approval.id, answer);
              setApprovals((q) => q.filter((r) => r.id !== approval.id));
            } catch (e) {
              notify(e.message, null, 'error');
            }
          }} />
      )}
      {/* 알림 줄의 글은 늘 떠 있는 실시간 영역에 글만 바꿔 넣어 화면 읽기 프로그램이 놓치지 않게 합니다. 오류는 알림 줄 자체가 role=alert 입니다. */}
      <div className="sr-only" role="status" aria-live="polite">{toast && toast.tone !== 'error' ? <span key={toast.id}>{toast.text}</span> : null}</div>
      {toast && (
        <Leave kind="toast" key={toast.slot ?? toast.id} className={`toast ${toast.tone}`} role={toast.tone === 'error' ? 'alert' : undefined}
          onMouseEnter={holdToast} onMouseLeave={releaseToast} onFocus={holdToast} onBlur={releaseToast}>
          {/* 알림 줄: 가운데 위 진한 알약(ui/toast.css, 폰과 같은 모양). 아이콘: 오류·경고는 i, 대화 알림은 종, 해낸 일은 체크 */}
          <span className="toast-icon" aria-hidden="true">{toast.tone !== 'info' ? <Icon.Info size={16} /> : toast.roomId != null ? <Icon.Bell size={16} /> : <Icon.Check size={16} />}</span>
          <button key={toast.id} className={`toast-body${toast.slot !== toast.id ? ' swap' : ''}`} title={toast.action?.messageId ? tNow('nav.app.viewSent') : undefined} onClick={() => {
            const t = toast;
            endToast();
            if (typeof t.action?.run === 'function') return t.action.run(); // 알림 줄의 [되돌리기] 같은 동작 단추
            if (t.action?.svc) return openSvc(t.action.svc);
            if (t.action === 'agents') { setOverlay({ type: 'settings', tab: 'ai' }); return; }
            if (!t.roomId) return;
            viaNotice(() => {
              if (typeof t.roomId === 'string') { goHome(); setSoloKey(t.roomId); }
              else if (t.action?.messageId) openSharedMessage(t.roomId, t.action.messageId);
              else if (t.action === 'flow' || t.action === 'stages') openFlow(t.roomId, t.action);
              else if (t.action === 'ai') openAi(t.roomId);
              else openRoom(t.roomId);
            });
          }}>{sentenceLines(toast.text)}{toast.action?.messageId && <span className="toast-link">{tNow('nav.app.viewMessage')}</span>}{toast.action?.svc && <span className="toast-link">{toast.action.label}</span>}{typeof toast.action?.run === 'function' && <span className="toast-link">{toast.action.label}</span>}{toast.action === 'agents' && <span className="toast-link">{tNow('nav.app.change')}</span>}</button>
          <button className="toast-x" aria-label={tNow('nav.app.closeToast')} title={tNow('common.close')} onClick={endToast}><Icon.Close size={14} /></button>
        </Leave>
      )}
      {/* 다이렉트 메시지 보내기·그룹 대화 만들기 같은 창 위에도 떠야 해서(같은 높이면 나중에 그린 창이 위) 다른 창보다 뒤에 둡니다. */}
      {/* 프로필 창: 메시지의 이름·아바타, 구성원 목록, 방 정보, 접속 중인 사람 목록에서 엽니다(lib/profileCard.js). */}
      <ProfileHost snap={snap} user={user} online={online} connected={connected} favorites={favoritePeople} onToggleFavorite={(id) => savePrefs({ favoritePeople: toggleFavorite(favoritePeople, id) })} onDm={(id) => { close(); openDm(id); }} onEdit={() => setOverlay({ type: 'settings', tab: 'account', focusProfile: true })} onToast={notify} />
      {/* 둘째 칸 접기·펼치기 단추(.list-toggle): 목록을 접어 두면 놓치면 안 되는 신호(승인 대기·내 차례·안 읽은 메시지)가 있으면 점을 찍습니다.
          맨 끝에 둡니다: 창 끌기 영역(.drag 머리글)은 문서 순서상 뒤에 오는 것이 이기므로, 앞에 두면 머리글의 끌기 영역에 덮여 눌리지 않습니다. */}
      {listToggle && <div className="list-toggle">{listToggle}</div>}
    </div>
    </TerminalWorkspace>
    </ConsentRooms.Provider>
  );
}

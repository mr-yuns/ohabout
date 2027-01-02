import { useT } from '@app/lib/i18n.jsx';
import { END_PX, TO_BOTTOM_PX } from '@app/lib/toBottom.js';
import { onCardPosted } from '@app/lib/postedCard.js';
import EmojiPicker, { QUICK_EMOJI } from '@app/components/EmojiPicker.jsx';
// 방과 스레드 화면: 글 목록(위로 올리면 지난 글, 날짜 구분선, 같은 사람의 이어 쓴 글 묶기, 처음 안 읽은 글 표시),
// 쓰기(멘션·사진·파일), 길게 눌러 메뉴(반응·답글·답장·복사), 왼쪽으로 밀어 답장, 스레드, 판정, 나에게 온 질문에 직접 답하기.
// 채널이면 머리줄 오른쪽에 "내 AI에게 묻기"(채널 AI 화면, 실행은 내 Mac).
import { LOAD_MAX, SPARE, WINDOW, cutWindow, keepPlace, markPlace, rowAt, seenRows, unstill } from './roomWindow.js';
import { keepRows, sameList, sameMap, samePerson, useSteady, withProgress } from './steady.js';
import { readDone, readKey, sendRead, setThreadView } from './roomRead.js';
import { isLeaving } from './roomGone.js';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Message, { SettingsRun, justCame } from './Message.jsx';
import { settingRuns } from '@app/lib/settingRuns.js';
import { meIn } from '@app/lib/members.js';
import Composer from './Composer.jsx';
import { askBotPatch, botsIn, messageRequest, replyMentionPatch, mayCall, roomDraft, sameDraft, sendRow, svcIn } from './roomDraft.js';
import { useRoomBot } from '@app/lib/useRoomBot.js';
import { placedKnown, placedNow, usePlacedBots } from './placedBots.js';
import { svcOn } from './SvcBots.jsx';
import { useRoomMembers } from '@app/lib/useRoomMembers.js';
import { rememberProfiles } from '@app/lib/profiles.js';
import { myBotForMacro, roomMacroOf } from '@app/lib/roomMacros.js';
import { authorOf, mentionNames, replyable } from './replyHead.js';
import { askBotQuote, askableMembers, authorLabelIn, botCallStateText, botNameOf } from '@core/botName.mjs';
import { roomKind, thisRoom } from '@core/roomTerms.mjs';
import { shownRoom } from '@core/displayNames.mjs';
import { renamePerson } from '@core/people.mjs';
import { t as tNow } from '@core/i18n/index.mjs';
import { activeChains } from '@core/botChain.mjs';
import { quoteHeld, sharersOf } from '@app/lib/heldQuote.js';
import { liveBotCalls, statusSummary, statusText, stopBots, stoppableCalls } from '@app/lib/statusLine.js';
import { clearBotDoing, noteBotDoing, onWeb, useWebCalls } from '@app/lib/botDoing.js';
import FileViewer from './FileViewer.jsx';
import ChatShots, { shotCell } from './ChatShots.jsx';
import { isVisual } from './FileList.jsx';
import { shotsOf } from '@app/lib/shots.js';
import { Cover, fades } from './leave.jsx';
import MobileMessageEdit, { DeleteMessageSheet } from './MobileMessageEdit.jsx';
import { editPicks, editText, mayChangeOwnMessage, mayEditOwnMessage, mergeMessageRevision, receiveMessageWindow, submitOwnMessageChange } from './messageEdit.js';
import { roomNow, setRoomClockSkew, withMemberStatus } from '@app/lib/roomCache.js';
import { editAnswers } from '@app/lib/msgEdit.js';
import StageFlow from './StageFlow.jsx';
import { advanceFailure } from '@app/lib/flow.js';
import { clearPlanDrafts } from '@app/lib/flowDrafts.js';
import { dropEdit, dropRoomEdits, keepEdit, keptEdit, takeEdit } from '@app/lib/editDrafts.js';
import { newerAssignment, stageAssignmentView } from '@app/lib/stageAssignment.js';
import RoomDetails, { RoomDetailsButton } from './RoomDetails.jsx';
import BotSetupSheet, { BotChip, useBotOptions } from './BotSetup.jsx';
import { useMacAis } from './AiChip.jsx';
import RoomIntro from './RoomIntro.jsx';
import { useMissed } from './MissedChip.jsx';
import RoomMessageSearch from './RoomMessageSearch.jsx';
import { fromEnd, slideRows } from './glide.js';
import { freeTop, glideEnd, glidesDown, goalFromEnd, goTo, setTop, stopped, toEnd, wantsOlder } from './setTop.js';
import { prefersReducedMotion } from './motion.js';
import { messageActions } from '@app/lib/msgActions.js';
import { HeadMenu, TabUsage } from './TabUsage.jsx';
import { Avatar, Busy, ConfirmSheet, EMOJI_QUICK_MAX, Empty, ErrorState, FailRow, Header, Icon, IconButton, LoadFail, LoadingLine, Sheet, SheetAction, Skeleton, Spinner, errorText, haptic, usePull } from './parts.jsx';
import { softFocus } from './softFocus.js';
import { useRoomActions } from './RowActions.jsx';
import { canArchiveRoom } from '@app/lib/roomExit.js';
import { useStableCallback } from '@app/lib/useStableCallback.js';
import { useMacFlag } from './macRead.js';
import { MacFiles } from './macFiles.jsx';
import { sendWithFiles, uploadsOf } from './photoPost.js';
import { dropped } from './SendState.jsx';
import { matchPending, newCid, outItem, pendingFor, tagCid, untagFailed } from '@app/lib/outbox.js'; // 보내자마자 보이는 내 글(Mac 과 같은 줄 모양·짝 맞춤 규칙)
import { dayLabel, distinctInitials } from '@app/lib/format.js';
import { LOCKED_LONG, isGone } from '@app/lib/locked.js';
import { keyWaitText, keyWaitTitle, needsIdentity, unopenedIn } from '@app/lib/keyWait.js';
import { hiddenHistory, lockRuns, repeatsRequest, startsLocked } from '@app/lib/roomItems.js';
import { ticketDraft, ticketFacts, ticketPrompt } from '@app/lib/ticket.js';
import { reflectLinks, reflectPrompt } from '@app/lib/reflectCheck.js';
import { aiDraft } from './aiDraft.js';
import LockedRun from '@app/components/LockedRun.jsx';
import { showsMentionAll } from '@app/lib/mentions.js';
import { fromThread } from '@app/lib/mentionPick.js';
import { useShownNames } from '@app/lib/useMentionHighlights.js';
import { loadFolded, noticeChipFor, noticeLine, noticeList, noticeWho, pickNotice, saveFolded } from '@app/lib/notice.js';
import { roomStages, stageLabelOf, stageOf } from '@app/lib/stages.js';
import { newerTasks } from '@app/lib/taskCheck.js';
import { pickable, pickedQuotes, prunePick, startPick, togglePick } from '@app/lib/pick.js';
import { quotesText } from '@core/quotes.mjs';
import { questionStates } from '@app/lib/questionStates.js';
import { Markdown } from '@app/lib/markdown.jsx';
import { renderL10n } from '@core/l10n.mjs';
import { plainPreview } from '@core/notificationPreview.mjs';
import { tSlots } from '@app/lib/tSlots.jsx';
import { copyText } from '@app/lib/copy.js';
import { messageText } from '@core/l10n.mjs'; // 복사·고르기 이름은 보는 사람 언어로(번역 칸·게임 줄)
import { activityPlainText } from '@core/activityRequest.mjs'; // 본문 복사: 투표·사다리 블록은 JSON 대신 "[투표 제안]"
import { questionBasisPreview } from '@core/quotes.mjs';
import { directOpenRequestId, quickAttemptOf, quickDecisionFor, sendQuickDecision } from '@app/lib/quickDecision.js';
import { hideBlockedAuthor, hideDeletedAuthor } from '@core/content.mjs';
import { followGrowth, stillPut } from './followGrowth.js';
import { Fence } from './Fence.jsx';
import ReportForm from '@app/components/ReportForm.jsx';
import { DmBlocked } from '@app/components/UserBlocks.jsx';
import { blockedRuns, inBlockedRun, shownMessageId } from '@app/lib/blockedRuns.js';
import { mayReportMessage, messageReport } from '@app/lib/reports.js';
import { scrollBehavior } from '@app/lib/scrollBehavior.js';
import { useShownWhile } from '@app/lib/loadPhase.js';
import { GameTurnBar } from '@app/components/GameTurnBar.jsx';
import './conversations.css';
import './room.css'; // 대화방 Slack 형 글 줄(이름 줄·본문 전체 폭·날짜 선·새 메시지 선·반응·스레드 줄·답장 머리)

const PAGE = 40;
const SAVE_POS_MS = 120; // 스크롤이 이만큼 멈추면 돌아올 자리를 적어요
const REST_MS = 200; // 관성까지 멈춘 것으로 봐요
const PAGE_MAX = 120; // 서버가 한 번에 주는 가장 많은 글: 그리지 않는 글만 이어질 때 이만큼씩 받아요
const AUTO_MAX = 10; // 그리지 않는 글뿐이라 보일 것이 없을 때 저절로 이어 받는 끝(쪽 수)
// 길게 누르기 시트 맨 위 아이콘 단추 셋(B5)과, 시트의 줄 목록에서 빼는 항목(반응은 이모지 줄 끝 [+], 인용 답장은 밀기)
const MSG_QUICK = ['thread', 'copy', 'askBot'];
const MSG_TOP = ['react', 'reply', ...MSG_QUICK];
// 글 줄의 mine(내 차례 질문·판정) 값 넷: 늘 같은 객체를 넘겨 Message 의 memo 가 통하게 해요. [질문*2 + 판정]
const MINE = [{ question: false, decision: false }, { question: false, decision: true }, { question: true, decision: false }, { question: true, decision: true }].map(Object.freeze);
const GROUP_MS = 5 * 60 * 1000; // 같은 사람이 5분 안에 이어 쓴 글은 한 묶음
const NO_ASKS = new Map();
const byIdOf = (list) => new Map(list.map((m) => [m.id, m]));
const merge = (list, m) => (list.some((x) => x.id === m.id) ? list.map((x) => mergeMessageRevision(x, m)) : [...list, m].sort((a, b) => a.id - b.id));
const dayKey = (iso) => new Date(iso).toDateString();
// 볼 수 없게 된 방: 종류를 알면 그 종류로(지운 뒤에는 snap 이 비어 마지막으로 안 종류·목록이 알려 준 종류를 씀)
const accessProblem = (dm, t) => t(dm == null ? 'mobile.room.noAccessMsg' : dm ? 'mobile.room.noAccessDm' : 'mobile.room.noAccessChannel');
const restoreScrollPosition = (el, saved) => {
  const anchor = el.querySelector(`[id="m-${saved.id}"]`);
  setTop(el, anchor
    ? el.scrollTop + anchor.getBoundingClientRect().top - el.getBoundingClientRect().top - saved.offset
    : saved.top);
};

/** 판정이 필요한 질문에 직접 답할 때 함께 보내는 기준(질문 판 번호와 미리보기). 서버가 이 답으로 판정 요청을 만듭니다. */
export function directBasis(question, userId) {
  if (question?.kind !== 'question' || question.locked || question.deleted || !question.meta?.needsDecision || !Number.isSafeInteger(question.bodyRev)) return {};
  if (question.targetUserId !== userId && !question.meta.targets?.some((t) => t.userId === userId)) return {};
  return { expectedQuestionRev: question.bodyRev, questionBasis: questionBasisPreview(question.body) };
}

/** 바로 앞 글과 같은 사람이 이어 쓴 일반 글인지(이름·아바타를 생략할지). */
export function continues(prev, m) {
  if (!prev || prev.kind === 'system' || m.kind === 'system' || prev.kind !== 'chat' || m.kind !== 'chat') return false;
  if (prev.authorId !== m.authorId || !!prev.authorIsAi !== !!m.authorIsAi) return false;
  if ((prev.meta?.svcBot?.id ?? null) !== (m.meta?.svcBot?.id ?? null) || m.meta?.svcBot?.run) return false; // 서비스 봇 글은 같은 봇끼리만, 진행 카드는 늘 따로(Mac roomItems.js 와 같음)
  if (dayKey(prev.createdAt) !== dayKey(m.createdAt)) return false;
  return new Date(m.createdAt) - new Date(prev.createdAt) < GROUP_MS && !m.meta?.replyTo;
}

// 내 말풍선의 시각: 같은 분에 이어 보낸 글 가운데 마지막 글에만 둡니다(Mac 의 markStamps 와 같은 규칙).
export function stampOf(m, next) {
  if (!next || !continues(m, next)) return true;
  return new Date(next.createdAt).setSeconds(0, 0) !== new Date(m.createdAt).setSeconds(0, 0);
}

// botPlatform: 봇 기본 플랫폼(설정 › 봇, 내 봇 시트의 "기본 따르기"), onMemory: 이곳의 봇 기억 화면으로(내 봇 시트 맨 아래)
// 자주 쓰는 반응의 읽어 주는 이름은 보는 사람의 언어로(예전에는 한국어 검색어 표를 그대로 읽었어요, 점검 PX-025)
const QUICK_IDS = { '👍': 'thumbsUp', '✅': 'check', '👀': 'eyes', '🙏': 'pray', '❤️': 'heart', '😄': 'smile', '🎉': 'party', '🤔': 'thinking' };
// 채널 봇 상태를 읽는 길(폰): 방 서버 요청과 서버 알림(@app/lib/useRoomBot.js)
const roomBotWays = (room) => ({ api: (...a) => room.api(...a), listen: (fn) => { room.on('event', fn); return () => room.off('event', fn); } });

export default function RoomScreen({ onShowRoom = null, room, roomId, dmHint = null, threadId = null, focusId = null, openStage = false, openInvite = false, answering = false, active = true, me: account, turn, onBack, onThread, onTurnChanged, onAskAi, onProfile, onSvcBot = null, toast, botPlatform = '', onMemory = null, onBookmarks = null, onLeft = null, onSettings = null, onOpenRequest = null, offline = false, app = null, titleHint = '' }) {
  const { t, list } = useT();
  const quickName = (emoji) => (QUICK_IDS[emoji] ? t(`mobile.room.quickEmoji.${QUICK_IDS[emoji]}`) : t('chat.emoji.label', { emoji }));
  const tRef = useRef(t); // 볼 수 없게 된 때(clearAccess)에 그때의 언어로 글을 만들어요(언어가 바뀌어도 다시 불러오지 않게 deps 에는 넣지 않음)
  tRef.current = t;
  const openedAt = useRef(Date.now()); // 방을 연 시각: 이 뒤에 오간 글만 떠오르며 나타남(Message.jsx 의 fresh)
  const [snap, setSnap] = useState(null); // 방: { room, members, hasMore } · 스레드: { root }
  const me = meIn(account, snap?.members); // 이 방에서 보이는 내 이름으로(회사 워크스페이스와 그 밖에서 이름이 다를 수 있어요)
  const [namesWait, setNamesWait] = useState(false); // 보내기를 누른 뒤 큰 방의 멘션 명단을 기다리는 중(보내기 단추가 '보내는 중' 모양, Mac Composer 와 같음)
  const [messages, setMessages] = useState([]);
  const [loaded, setLoaded] = useState(0); // 글을 통째로 새로 받은 횟수: 정보 화면이 끊기기 전에 받은 글인지 가려요
  const [hasMore, setHasMore] = useState(false);
  const [hasNewer, setHasNewer] = useState(false);
  const newer = useRef(false); // 실시간 처리에서 읽는 hasNewer
  const setHistory = useCallback((value) => {
    newer.current = !!value;
    setHasNewer(newer.current);
  }, []);
  const past = useRef(false); // 실시간 처리에서 읽는 hasMore
  const setPast = useCallback((value) => {
    past.current = !!value;
    setHasMore(past.current);
  }, []);
  const [stuck, setStuck] = useState(0); // 최신 쪽을 받지 못한 채 보낸 글을 보이게 다시 그림(goMine)
  const [problem, setProblem] = useState(''); // '' | 볼 수 없게 된 까닭(글) | 읽지 못한 오류(던져진 그대로)
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [botOpen, setBotOpen] = useState(false); // 입력칸의 내 봇 칩으로 연 내 봇 시트
  const [inviteFirst, setInviteFirst] = useState(false); // 빈 채널의 [사람 초대]로 연 채널 정보(초대 시트부터)
  const [searchOpen, setSearchOpen] = useState(false);
  // 방 안 찾기를 닫으면 초점을 연 자리(머리의 ⋯)로 돌려요. 찾기는 ⋯ 시트에서 열리고, 그동안 이 화면은 inert 라 시트가 초점을 돌려줄 수 없어요.
  const screenRef = useRef(null);
  const searched = useRef(false);
  useLayoutEffect(() => {
    if (searchOpen) { searched.current = true; return; }
    if (!searched.current || !active) return;
    searched.current = false;
    softFocus(screenRef.current?.querySelector('.bar .head-more'));
  }, [searchOpen, active]);
  const [menuId, setMenuId] = useState(null);
  const [moreReact, setMoreReact] = useState(null); // [+] 로 연 전체 이모지 시트가 반응을 달 글
  const [messageChange, setMessageChange] = useState(null);
  const [report, setReport] = useState(null);
  const changingMessage = useRef(false);
  const [file, setFile] = useState(null);
  const [older, setOlder] = useState(false);
  const [going, setGoing] = useState(0); // 받아 둔 범위 밖의 글이나 최신 쪽으로 가려고 받는 중(그동안은 읽던 자리 그대로)
  const goingWait = useShownWhile(going > 0);
  const [below, setBelow] = useState(0); // 맨 아래를 보지 않는 동안 새로 온 글 수(-1 이면 새 글은 없고 아래로 내려 있음)
  const scroller = useRef(null);
  const nearBottom = useRef(true);
  const tailKey = useRef(null); // 맨 아래 글(새 글이 붙었는지)
  const keepFrom = useRef(null); // 글을 이어 붙이거나 덜어 낼 때 보던 글의 자리(roomWindow.js markPlace). 아래에만 붙였으면 end
  const pendingJump = useRef(null); // 답장 원문 근처를 새로 불러온 뒤 가서 반짝일 글 번호
  const pendingPosition = useRef(null);
  const jumping = useRef(null);
  const opened = useRef(false); // 처음 여는 답을 놓았는지. 그 전에 온 새 글은 그리지 않고 모아 두었다가(late) 함께 놓아요: 먼저 그리면 그것이 읽던 자리가 돼 가려던 글로 가지 못해요
  // 글 목록은 통째로 바꾸거나(load·jump → land) 한쪽에 이어 붙여요(page). 둘의 요청은 겹칠 수 있고, 겹쳐도 되게 하는 것은 모두 여기예요:
  // 통째로 바꾸면 edition 이 올라 그 앞에 떠난 page 의 답은 버리고, 멈춘 뒤 아직 그 끝이면 다시 받아요(wanted → settle).
  const edition = useRef(0);
  const paging = useRef(null); // 이어 받는 중인 쪽 { dir }(한 번에 하나)
  const wanted = useRef(null); // 받지 못했거나 버린 쪽('before' | 'after')
  const drawing = useRef(false); // 바꾼 목록이 아직 그려지지 않음: 옛 끝을 기준으로 이어 받지 않게
  const loading = useRef(0); // 통째로 받는 중인 load 의 번호
  const stale = useRef(false); // 새로 받은 것을 지금 놓으면 읽던 자리가 튐: 멈춘 뒤 그 자리로 다시 받아요
  const behind = useRef(false); // 다시 이어진 뒤 아직 받지 못함: 받아 둔 끝과 지금 오는 새 글 사이에 빠진 글이 있을 수 있어요. 'end': 그 끝이 최신이던 것(받기가 실패해 hasNewer 로 둠)
  const reloadRef = useRef(null);
  const aim = useRef(null); // 맨 아래로 가려고 최신 쪽을 받는 중 { below: 누르기 전의 '새 글 n' }. 받지 못하면 읽던 자리 그대로예요
  const movedAt = useRef(0); // 마지막으로 넘긴 때
  const late = useRef([]); // 마지막으로 온 새 글 PAGE 개: 받는 사이에 온 것이 빠지지 않게
  const lost = useRef(0); // late 가 넘쳐 버린 글 가운데 가장 뒤의 번호
  const logs = useRef(new Set()); // 답을 기다리는 요청마다, 그사이 온 고침·반응(답은 그 전 모습일 수 있어 다시 입혀요)
  const visible = useRef(active);
  visible.current = active;
  const noteLate = (m) => {
    const list = [...late.current.filter((x) => x.id !== m.id), m].sort((a, b) => a.id - b.id);
    if (list.length > PAGE) lost.current = Math.max(lost.current, list.shift().id);
    late.current = list;
  };
  const watch = () => { const log = []; logs.current.add(log); return log; };
  /** 온 글 하나를 목록에 끼우는 손. 앞에 받지 않은 글이 있으면(past) 첫 글보다 앞의 것은 끼우지 않아요: 그 사이가 비어 보여요. 올라가면 제자리에 이어 받아요 */
  const placeOf = (m) => { const open = past.current; return (list) => (open && list.length && m.id < list[0].id ? list : merge(list, m)); };
  const change = useCallback((fn) => { // 받아 둔 글의 내용만 바꿔요(차례와 수는 그대로)
    for (const log of logs.current) log.push(fn);
    late.current = late.current.map(fn);
    setMessages((list) => { const next = list.map(fn); return next.some((m, i) => m !== list[i]) ? next : list; });
  }, []);
  /** 받은 답에 그사이 온 고침과 새 글을 더해요. end: 답이 비었을 때 이어지는 끝. more: 뒤에 받을 것이 남음(새 글이 late 를 넘쳤거나, 묻고 나서 끊겼다 이어졌으면 이어 받아요) */
  const caught = (answer, hasNewer, log, end = 0) => {
    const list = log.reduce((rows, fn) => rows.map(fn), answer);
    const last = list.at(-1)?.id || end;
    const more = !!hasNewer || !!log.old || lost.current > last;
    return { list: more ? list : [...list, ...late.current.filter((m) => m.id > last)], more };
  };
  /** 받은 글이 내가 보내는 중이던 글이면 그 줄의 번호(cid). 서버는 번호를 돌려주지 않아 같은 말로 맞춰요. listed: 목록으로 받은 글은 지난 같은 말일 수 있어, 보낸 뒤에 만들어진 것만 */
  const sentAs = (d, listed = false) => {
    if (d.authorId !== me.id) return null;
    if (draft.arrived.has(d.id)) return draft.arrived.get(d.id);
    const skew = roomNow() - Date.now(); // 기기 시계가 서버와 달라도 맞게
    const cid = matchPending(draft.snapshot().outbox.filter((x) => !listed || Date.parse(d.createdAt) >= x.createdAt + skew), d, me.id);
    if (cid) draft.markSent(cid, d.id); else if (listed) draft.see(d, me.id, Date.parse(d.createdAt) - skew); else draft.askSame(d, me.id);
    return cid;
  };
  /** 목록으로 받은 글에 보낸 줄의 번호를 붙이는 손(줄의 key 가 그대로라 깜빡이지 않고, 보내는 중 줄과 두 번 보이지 않게) */
  const named = (list) => {
    const cids = list.map((m) => [m.id, sentAs(m, true)]).filter(([, cid]) => cid);
    return (rows) => cids.reduce((out, [id, cid]) => tagCid(out, id, cid), rows);
  };
  const forget = () => { // 앞서 떠난 이어 받기의 답을 버려요
    edition.current += 1;
    if (!paging.current) return;
    wanted.current = paging.current.dir;
    paging.current = null;
    setOlder(false);
  };
  const dropAim = () => {
    const was = aim.current?.below || 0;
    aim.current = null;
    if (was) setBelow((n) => Math.max(0, n) + Math.max(0, was) || -1);
  };
  /** 통째로 받은 목록을 놓아요(load·jump 의 하나뿐인 길). 놓으면 읽던 자리가 튀는 때는 놓지 않고 false: 멈춘 뒤 settle 이 다시 받아요 */
  const land = ({ list, more }, hasMore, { latest = false, position = null, from = 0, jump = 0 }) => {
    const el = scroller.current;
    let keep = null;
    let place = position;
    if (jump) { pendingJump.current = jump; nearBottom.current = false; }
    else if (aim.current) {
      aim.current = null;
      place = null;
      nearBottom.current = true;
      draft.position = null;
      initialPosition.current = null;
    } else if (el?.dataset.placed && el.clientHeight && shownMessages.current.length && !(latest && nearBottom.current)) {
      const { first, last } = seenRows(el, threadId);
      const has = (id) => !id || ((!hasMore || list[0]?.id <= id) && (!more || list.at(-1)?.id >= id));
      const same = position && first === from; // 받는 동안 넘기지 않음
      if (fingers.current || Date.now() - movedAt.current < REST_MS || !(same || (has(first) && has(last)))) {
        stale.current = true;
        rest();
        return false;
      }
      keep = { ...markPlace(el, threadId), whole: true };
      place = null;
    }
    pendingPosition.current = place;
    keepFrom.current = keep;
    forget();
    opened.current = true;
    behind.current = false;
    autos.current = 0;
    hollow.current = '';
    drawing.current = true;
    const tag = named(list);
    setHistory(more);
    setPast(hasMore);
    setMessages((current) => tag(receiveMessageWindow(current, list)));
    return true;
  };
  const lastRead = useRef(0);
  const missedRead = useRef(null); // 안 읽은 글이 많으면 요약을 권할지(MissedChip.jsx)
  const unreadFrom = useRef(null); // 처음 열었을 때 처음 안 읽은 글 번호(그 앞에 '새 메시지' 선)
  const draft = roomDraft(room, me.id, roomId, threadId);
  useEffect(() => { void draft.load((why) => toast(why, 'bad')); }, [draft]); // 앱을 껐다 켠 뒤: 붙여 둔 파일과 보내지 못한 글의 사진을 읽어 보여요
  // 보낼 글 상자(outbox)만 골라 구독해요: 입력칸에 글자를 칠 때마다 초안 전체가 바뀌어 방 전체(글 줄 전부)가 다시 그려지던 것을 막아요.
  // 초안의 다른 값(글·답장 대상 등)은 입력칸(Composer)이 따로 구독해요.
  const outboxOf = useCallback(() => draft.snapshot().outbox, [draft]);
  const outbox = useSyncExternalStore(draft.subscribe, outboxOf, outboxOf);
  const alsoOf = useCallback(() => draft.snapshot().also, [draft]);
  const alsoChannel = useSyncExternalStore(draft.subscribe, alsoOf, alsoOf); // 스레드 답글을 채널에도 함께 올리기(쓰던 글과 함께 남음)
  const setAlsoChannel = (on) => draft.update({ also: on });
  const alsoRef = useRef(false);
  alsoRef.current = alsoChannel && !!threadId;
  const initialPosition = useRef(draft.position);
  const autos = useRef(0); // 보일 글이 모자라 저절로 앞 글을 받은 횟수(AUTO_MAX 까지. 목록에 손을 대면 다시 셈)
  const hollow = useRef(''); // 방금 이어 받은 쪽('before' | 'after')에 보일 것이 없었음(이 기기에 내용이 없는 옛 글)
  const loadVersion = useRef(0);
  const removedDuringLoad = useRef(new Set());
  const hadAccess = useRef(false);
  const accessLost = useRef(false);
  const spaceId = snap?.room?.spaceId;

  // 구성원이 많은 방(members=lite, Mac Room.jsx 와 같음): 핵심 구성원 + 멘션 명단(입력칸 초점·@ 에 받음). 보내기 직전에는 최대 3초 기다려요.
  const rosterGet = useCallback((path) => room.api('GET', path), [room]);
  const roomApi = useCallback((...a) => room.api(...a), [room]);
  const roster = useRoomMembers(snap, rosterGet, me.id);
  const members = roster.members;
  const membersRef = useRef(members);
  membersRef.current = members;
  useEffect(() => { rememberProfiles(members); }, [members]);
  const mentionWait = async (text) => {
    if (!roster.wait || !String(text || '').includes('@')) return;
    membersRef.current = await roster.wait();
  };
  // 둘 다 글 목록에 넘어가요: 에이전트가 켜지고 꺼진 것만으로는 새것이 되지 않게(steady.js)
  const people = useSteady(useMemo(() => new Map(members.map((m) => [m.userId, m])), [members]), (a, b) => sameMap(a, b, samePerson));
  // 메시지·반응·멘션에서 여는 프로필에도 구성원 화면처럼 이 채널에서의 역할과 봇이 보이게 구성원 자료를 함께 넘겨요.
  const showProfile = useCallback((p) => onProfile?.({ ...(membersRef.current.find((m) => m.userId === p.id) || {}), ...p }), [onProfile]);
  // 첫 글자가 겹치는 구성원의 얼굴 글자(Mac 얼굴 묶음과 같은 규칙, 최종 검토 G15)
  const letters = useSteady(useMemo(() => distinctInitials(members.map((m) => m.name)), [members]), sameMap);
  const all = useMemo(() => (snap?.root ? [snap.root, ...messages] : messages), [snap, messages]);
  const byId = useMemo(() => byIdOf(all), [all]);
  // 내가 보낸 질문 아래의 "누가 어떻게 답할지" 한 줄(Mac 질문 카드와 같은 계산·같은 글). 명단을 다 받기 전에는 없는 사람을 나갔다고 말하지 않아요.
  const webNow = useWebCalls(roomId); // 답을 준비하며 웹을 찾는 봇 호출(bot.progress)
  const [progress, setProgress] = useState({}); // 지금 조사하는 에이전트: 사람 → { review, questionId? } (ai.progress)
  // 나에게 온 질문의 내 줄(Mac Room.jsx 의 mine 과 같은 값): 확인을 기다리는 답·조사하지 못한 질문·차례를 기다리는 조사는 내 Mac 에만 있어 묻어요(info.qMarks)
  const qMarksOn = useMacFlag(room.remote, 'qMarks') && !threadId && !snap?.room?.dm;
  const [marks, setMarks] = useState(null);
  const markSeq = useRef(0);
  const readMarks = useCallback(async () => {
    const id = ++markSeq.current;
    try {
      const v = await room.remote.room.questionMarks(roomId);
      if (markSeq.current === id) setMarks({ userId: me.id, autoFrom: v.autoFrom || 0, pendingQuestions: new Set(v.pending), failedQuestions: new Set(v.failed), queuedQuestions: new Set(v.queued), canInvestigate: !!v.canInvestigate,
        opinions: new Map((v.opinions || []).map((o) => [o.questionId, o])), reasks: new Set(v.reasks || []) });
    } catch { /* 읽지 못하면 지난 값(없으면 서버가 아는 상태만) */ }
  }, [room.remote, roomId, me.id]);
  const myProgress = progress[me.id];
  useEffect(() => { // 열 때, 내 에이전트의 조사가 바뀔 때, 글이 늘 때 다시 읽어요(잇단 변화는 한 번에)
    if (!qMarksOn) { markSeq.current += 1; setMarks(null); return undefined; }
    const timer = setTimeout(() => { void readMarks(); }, 400);
    return () => clearTimeout(timer);
  }, [qMarksOn, readMarks, myProgress, all.length]);
  const askActs = useMemo(() => (qMarksOn && snap?.me?.userId === me.id && !snap.room?.archived ? {
    ...(marks?.canInvestigate ? { retry: (id) => room.remote.room.retryQuestion(roomId, id, true).then(readMarks) } : {}),
    cancel: (id) => room.remote.room.cancelQuestion(roomId, id).then(readMarks),
    reask: (id, to) => room.remote.ws.consultReask(roomId, id, to).then((r) => { void readMarks(); return r; }), // 협의의 [다시 묻기](Mac flow:consultReask)
    ...(onAskAi ? { draft: () => onAskAi() } : {}),
  } : null), [qMarksOn, snap?.me?.userId, snap?.room?.archived, me.id, marks?.canInvestigate, room.remote, roomId, readMarks, onAskAi]);
  const asksWas = useRef(NO_ASKS);
  // 내가 보낸 질문과 나에게 온 질문(Mac 은 모든 질문 아래에 같은 줄을 그려요)
  const asks = useMemo(() => (threadId ? NO_ASKS : keepRows(asksWas.current, new Map([...questionStates(all, members, progress, !hasNewer, marks)]
    .filter(([id, list]) => byId.get(id)?.authorId === me.id || list.some((x) => x.userId === me.id)).map(([id, list]) => [id, list.filter((x) => x.state !== 'left' || roster.full)])))), [threadId, all, byId, members, progress, hasNewer, me.id, roster.full, marks]);
  asksWas.current = asks;
  const shown = useMemo(() => all.filter((m) => !isGone(m) && (threadId || !m.threadId)), [all, threadId]);
  // 보내는 중·보내지 못한 내 글은 최신 쪽을 볼 때 맨 끝에 이어 그립니다. 진짜 글이 오면 같은 key(cid)로 같은 자리에서 바뀝니다.
  // 최신 쪽을 보다가 다시 받지 못한 동안(behind 'end')에도 그려요: 이어졌다 바로 끊긴 때 보낸 글이 사라지지 않게
  const pending = useMemo(() => (hasNewer && behind.current !== 'end' ? [] : pendingFor(outbox, roomId, threadId, shown)), [outbox, roomId, threadId, shown, hasNewer, stuck]);
  useEffect(() => { setMessages((list) => untagFailed(list, outbox)); }, [outbox]); // 갔다고 여겼지만 가지 않은 줄이 다시 보이게
  // 채널 본문에서 바로 앞 판정 요청 카드에 이미 나온 판정 글은 한 번만 보여요(Mac roomItems.js 와 같은 규칙, 날짜가 바뀌면 그대로 둠)
  const rendered = useMemo(() => {
    const list = threadId ? shown : shown.filter((m, i) => !repeatsRequest(shown[i - 1], m) || dayKey(shown[i - 1].createdAt) !== dayKey(m.createdAt));
    return pending.length ? [...list, ...pending] : list;
  }, [shown, pending, threadId]);
  // 판정 요청마다 그 판정 글(판정에 붙인 첨부를 요청 카드에 보여요, Mac 의 decisionOf)
  const decisionPosts = useMemo(() => new Map(all.filter((x) => x.kind === 'decision' && !x.deleted && x.parentId != null).map((x) => [x.parentId, x])), [all]);
  // [할 일 상세 보기]를 둘 할 일(Mac Room.jsx resultTaskIds 와 같음)
  const resultTaskIds = useMemo(() => new Set((snap?.tasks || []).filter((x) => !x.locked && x.status !== 'dropped').map((x) => x.id)), [snap?.tasks]);
  const [openRuns, setOpenRuns] = useState([]); // 펼쳐 둔 설정 묶음(첫 줄 id)
  // 이어진 차단한 글은 맨 앞 한 줄로(날짜 줄·새 메시지 줄에서 나눔)
  const unreadAt = threadId ? 0 : unreadFrom.current;
  const blocked = useMemo(() => blockedRuns(rendered, { breaks: (m, prev) => m.id === unreadAt || dayKey(prev.createdAt) !== dayKey(m.createdAt) }), [rendered, unreadAt]);
  const menu = byId.get(menuId);
  const dm = snap?.room?.dm;
  // 이 채널의 채널 봇(Mac Room.jsx 와 같음): 입력칸 / 목록의 매크로. 채널 본문에서만 읽고(다이렉트 메시지·스레드는 없음), room.bot.changed 가 오면 다시 읽어요.
  const roomBot = useRoomBot(roomId, !!snap?.room && !dm && !threadId, roomBotWays(room));
  const placed = usePlacedBots(room, roomId, !!snap?.room && svcOn(room)); // @ 로 부를 서비스 봇 · "@전체 알림" 같은 봇 이름을 모두 부르기로 읽지 않게 · 봇 글의 사진(1:1 에도 봇이 있어요)
  const [names, threadNames] = useShownNames(useSteady(useMemo(() => mentionNames(members), [members]), sameList), placed); // 본문 멘션 칠하기(사람과 그 사람의 봇 표기, 이 채널에 둔 서비스 봇)
  const dmKnown = useRef(dmHint); // 마지막으로 안 방 종류(볼 수 없게 돼 snap 을 지운 뒤에도 글에 씀)
  if (snap?.room) dmKnown.current = !!dm;
  const canWrite = !!(snap?.me?.userId === me.id && !snap.room?.archived);
  // 내 봇의 이 대화 기억(2.3): 내 봇 답 아래 "기억했어요 · [취소]"(Mac 과 같음). 다른 기기에서 바뀌면 알림으로 맞춰요.
  const [memory, setMemory] = useState([]);
  useEffect(() => {
    let live = true;
    if (!room.botMemory || !snap?.me) return undefined;
    room.botMemory(roomId).then((r) => { if (live) setMemory(r.lines || []); }).catch(() => {});
    const changed = (x) => { if (live && x?.roomId === roomId) setMemory(x.lines || []); };
    room.on('botMemory', changed);
    return () => { live = false; room.off('botMemory', changed); };
  }, [room, roomId, !!snap?.me]); // eslint-disable-line react-hooks/exhaustive-deps
  const remembered = useMemo(() => {
    const map = new Map();
    for (const l of memory) if (l.msg) map.set(l.msg, [...(map.get(l.msg) || []), l]);
    return map;
  }, [memory]);
  const goBot = useRef(null);
  goBot.current = onSvcBot;
  const openSvcBot = useCallback((b) => goBot.current(b), []); // 확인을 기다리는 내 봇의 카드에서 답할 곳으로
  const forgetLine = useCallback((id) => room.botMemoryEdit({ roomId, op: 'remove', id }).then((r) => setMemory(r.lines || [])), [room, roomId]);
  const changeScope = { roomId, userId: me.id, canWrite };
  // 고치다가 뒤로 갔다 온 글이면 고치던 그대로 열어요(@app/lib/editDrafts.js, Mac 과 같음). 이 화면을 연 뒤 한 번만.
  const editKey = `${roomId}/${threadId || 0}`;
  const editSeen = useRef(false);
  useEffect(() => {
    if (!canWrite || editSeen.current) return;
    editSeen.current = true;
    const kept = keptEdit(editKey);
    if (!kept || messageChange) return;
    if (byId.get(kept.message.id)?.deleted) dropEdit(editKey);
    else setMessageChange({ mode: 'edit', message: kept.message, text: kept.text });
  }, [canWrite]); // eslint-disable-line react-hooks/exhaustive-deps
  const endChange = () => { dropEdit(editKey); setMessageChange(null); };
  // 아직 못 읽었거나 끊긴 동안에도 목록이 아는 이름을 보여요(U-102)
  const title = threadId ? t('chat.threadPanel.title') : snap?.room?.title || titleHint || '';

  const markRead = useCallback((list) => {
    const last = list.findLast((m) => !m.blockedByViewer && (!m.threadId || threadId))?.id || 0;
    // 화면 맨 위에 있고 앱이 앞에 있을 때만(뒤로 간 동안 온 글은 앞에 오면 읽음 처리)
    if (!visible.current || room.backgrounded || !last || last <= lastRead.current) return;
    lastRead.current = last;
    const path = threadId ? `/api/rooms/${roomId}/threads/${threadId}/read` : `/api/rooms/${roomId}/read`;
    // 보낸 읽음은 기억해 두어 서버가 되돌려 보내는 read 사건에 목록을 다시 받지 않고, 닿으면 목록의 안 읽음을 그 자리에서 고쳐요(Mac 과 같음).
    sendRead(readKey(roomId, threadId), last, () => room.api('POST', path, { lastId: last }), () => readDone(roomId, threadId, !threadId && !newer.current, last));
  }, [room, roomId, threadId]);

  // 스레드 화면: 지금 맨 아래를 보고 있는지(그 스레드의 새 댓글을 안 읽음으로 세지 않으려고, Mac 의 threadAtEnd·창이 앞에 있음과 같은 조건)
  useEffect(() => {
    if (!threadId) return undefined;
    return setThreadView(() => ({ roomId, threadId, atEnd: visible.current && nearBottom.current && !newer.current }));
  }, [roomId, threadId]);

  // 다시 보게 되면(위에 쌓인 화면을 닫음·앱이 앞에 옴) 맨 아래를 보고 있는 동안 온 글을 바로 읽음 처리해요(다른 기기의 점·배지도 함께 꺼짐).
  const shownMessages = useRef(messages);
  shownMessages.current = messages;
  useEffect(() => {
    const again = () => { if (nearBottom.current && !glidesDown(scroller.current)) markRead(shownMessages.current); };
    if (active) again();
    room.on?.('foreground', again);
    return () => room.off?.('foreground', again);
  }, [room, active, markRead]);

  const clearAccess = useCallback(() => {
    accessLost.current = true;
    loadVersion.current += 1;
    forget();
    aim.current = null;
    stale.current = false;
    pendingJump.current = null;
    pendingPosition.current = null;
    keepFrom.current = null;
    setSnap(null);
    setMessages([]);
    setPast(false);
    setHistory(false);
    setBelow(0);
    setMenuId(null);
    setMessageChange(null);
    dropRoomEdits(roomId);
    setFile(null);
    setShot(null);
    setDetailsOpen(false);
    setStageOpen(false);
    clearPlanDrafts(roomId); // 이 채널의 진행 단계에서 쓰던 글
    setSearchOpen(false);
    setProblem(accessProblem(dmKnown.current, tRef.current));
  }, [setHistory, setPast, roomId]);

  // 다이렉트 메시지는 워크스페이스에서 빠지거나 워크스페이스가 지워져도 두 사람이 함께 쓰는 다른 곳으로 옮겨 이어질 수 있어요(server.js settleDms·rescueDms).
  // 그래서 닫지 않고 아직 볼 수 있는지만 물어요. 글은 다시 받지 않아 넘긴 자리·쓰던 글·열어 둔 시트가 그대로예요. 연결이 끊겨 모르면 다시 붙을 때(hello) 정해져요.
  const checkMoved = useCallback(() => room.api('GET', `/api/rooms/${roomId}?limit=1&members=lite`).then((info) => {
    if (accessLost.current) return;
    if (info.me?.userId !== me.id) clearAccess();
    else setSnap((s) => (s?.room ? { ...s, room: shownRoom({ ...s.room, ...info.room }, tNow) } : s));
  }, (e) => { if ([403, 404].includes(e?.status)) clearAccess(); }), [room, roomId, me.id, clearAccess]);

  // quiet: 당겨서 다시 읽기(U-095). 실패는 짧은 알림 줄이 말하고 보이던 글은 그대로 둬요 → 던져요.
  const load = useCallback(async (wantLatest = false, position = null, quiet = false, tries = 0) => {
    const version = ++loadVersion.current;
    const latest = wantLatest === true || !!aim.current; // 맨 아래로 가던 중에 다시 받으면 그대로 맨 아래로
    const el = scroller.current;
    const from = el?.dataset.placed && el.clientHeight ? seenRows(el, threadId).first : 0;
    const log = watch();
    loading.current = version;
    // 받는 사이 새 글이 late 보다 많이 옴: 최신 쪽을 한 번 더
    const spilled = (list, more) => (latest || (!opened.current && !around)) && !more && tries < 3 && lost.current > (list?.at(-1)?.id || 0);
    removedDuringLoad.current.clear();
    const around = latest ? null : position?.id || focusId || initialPosition.current?.id;
    if (!quiet) setProblem('');
    try {
      if (threadId) {
        const [out, info] = await Promise.all([
          room.api('GET', `/api/rooms/${roomId}/threads/${threadId}?${around && around !== threadId ? `around=${around}&` : 'latest=1&'}limit=200`),
          room.api('GET', `/api/rooms/${roomId}?limit=1&members=lite`),
        ]);
        if (version !== loadVersion.current) return;
        if (spilled(out.replies, out.hasNewer)) return load(wantLatest, null, quiet, tries + 1);
        if (info.now) setRoomClockSkew(Date.parse(info.now) - Date.now()); // 수정 5분 같은 판단을 서버 시각으로(Mac 과 같게)
        const moved = removedDuringLoad.current.has(info.room?.spaceId); // 받는 사이 그 워크스페이스에서 빠짐
        if (info.me?.userId !== me.id || (moved && !info.room.dm)) { clearAccess(); return; }
        if (moved) checkMoved();
        hadAccess.current = true;
        accessLost.current = false;
        setSnap((current) => ({
          root: current?.root?.id === out.root.id ? mergeMessageRevision(current.root, out.root) : out.root,
          members: info.members, membersLite: info.membersLite, membersTotal: info.membersTotal, room: shownRoom(info.room, tNow), me: info.me,
        }));
        land(caught(out.replies || [], out.hasNewer, log), out.hasMore, { latest, position, from });
      } else {
        const out = await room.api('GET', `/api/rooms/${roomId}?${around ? `around=${around}&` : latest ? 'latest=1&' : ''}limit=${PAGE}&members=lite`);
        if (version !== loadVersion.current) return;
        if (spilled(out.messages, out.hasNewer)) return load(wantLatest, null, quiet, tries + 1);
        if (out.now) setRoomClockSkew(Date.parse(out.now) - Date.now()); // 수정 5분 같은 판단을 서버 시각으로(Mac 과 같게)
        const member = out.me?.userId === me.id;
        const moved = removedDuringLoad.current.has(out.room?.spaceId);
        if ((moved && !out.room.dm) || (!member && (hadAccess.current || accessLost.current))) { clearAccess(); return; }
        if (moved) checkMoved();
        hadAccess.current = member;
        accessLost.current = false;
        if (unreadFrom.current === null) {
          const mine = (out.members || []).find((x) => x.userId === me.id);
          const first = Object.hasOwn(out, 'firstUnreadId') ? out.firstUnreadId : (out.messages || []).find((x) =>
            !x.blockedByViewer && !x.threadId && x.id > (mine?.lastReadId || 0) && x.authorId !== me.id && !['system', 'decision'].includes(x.kind))?.id;
          unreadFrom.current = mine?.lastReadId && first ? first : 0;
        }
        missedRead.current?.(out, lastRead.current);
        setSnap({ room: shownRoom(out.room, tNow), members: out.members, membersLite: out.membersLite, membersTotal: out.membersTotal, tasks: out.tasks, passes: out.passes || [], artifacts: out.artifacts, decisions: out.decisions, openRequests: out.openRequests, keyState: out.keyState, me: out.me, pins: out.pins || [] });
        if (land(caught(out.messages || [], out.hasNewer, log), out.hasMore, { latest, position, from })) setLoaded((n) => n + 1);
      }
      if (quiet) setProblem('');
    } catch (e) {
      if (version !== loadVersion.current) return;
      dropAim();
      if (behind.current && opened.current && !newer.current) { behind.current = 'end'; setHistory(true); } // 새 글을 끝에 바로 붙이지 않고, 내려가면 이어 받게
      if (wanted.current) rest(); // 버린 이어 받기를 마저
      if (accessLost.current || [403, 404].includes(e?.status)) clearAccess();
      else if (quiet) throw e;
      else setProblem(e);
    } finally {
      logs.current.delete(log);
      if (loading.current === version) loading.current = 0;
    }
  }, [room, roomId, threadId, focusId, me.id, setHistory, clearAccess, checkMoved]);

  useEffect(() => {
    lastRead.current = 0;
    unreadFrom.current = null;
    late.current = [];
    lost.current = 0;
    aim.current = null;
    stale.current = false;
    behind.current = false;
    opened.current = false;
    if (scroller.current) delete scroller.current.dataset.placed;
    forget();
    setSnap(null);
    setMessages([]);
    load();
  }, [load]);

  // HTTP 응답과 소켓 사건 모두 현재 화면에 받아 둔 글과 스레드 원글에 반영합니다.
  const applyMessageUpdate = useCallback((update) => {
    change((m) => (m.id === update.id ? mergeMessageRevision(m, update) : m));
    if (threadId === update.id) setSnap((s) => (s?.root ? { ...s, root: mergeMessageRevision(s.root, update) } : s));
  }, [threadId, change]);

  // 실시간 이벤트
  useEffect(() => {
    // 재연결이나 열쇠 갱신 뒤 맨 아래에서는 최신 글을, 지난 글을 읽는 중이면 현재 위치 주변을 다시 받습니다.
    const reload = () => {
      if (accessLost.current) return;
      forget(); // 끊기기 전이나 열쇠를 받기 전의 답일 수 있어요
      if (jumping.current !== null) { stale.current = true; return; } // 그 자리로 간 뒤에
      if (!opened.current) { load(); return; } // 아직 여는 중
      const latest = nearBottom.current && (!newer.current || behind.current === 'end');
      load(latest, latest ? null : placeNow());
    };
    reloadRef.current = reload;
    const on = (msg) => {
      if (msg?.type === 'blocks.changed' && msg.userId === me.id) {
        const authors = new Set(msg.blockedUserIds || []);
        if (!dm) {
          const hide = (message) => hideBlockedAuthor(message, authors);
          change(hide);
          setSnap((state) => state?.root ? { ...state, root: hide(state.root) } : state);
          setMenuId(null);
          setFile(null);
          setSearchOpen(false);
          setBelow(0);
        }
        reload();
        return;
      }
      if (msg?.type === 'account.cache.removed') {
        const authors = new Set(msg.authors);
        change((message) => hideDeletedAuthor(message, authors));
        setSnap((state) => state?.root ? { ...state, root: hideDeletedAuthor(state.root, authors) } : state);
        setMenuId(null);
        setMessageChange(null);
        setFile(null);
        setSearchOpen(false);
        setDetailsOpen(false);
        return;
      }
      const matchingRoom = Number(msg?.roomId) === roomId;
      if (matchingRoom && msg.type === 'room.cleared') { // 다른 기기에서 이 다이렉트 메시지를 나감: 그 앞의 글은 이제 볼 수 없어요(Mac 과 같음)
        if (isLeaving(roomId)) return; // 이 화면에서 나가는 중이면 곧 닫혀요
        forget();
        late.current = late.current.filter((m) => m.id > msg.fromId);
        if (lost.current <= msg.fromId) lost.current = 0; // 넘쳐 버린 글도 그 앞의 것
        setMessages((list) => list.filter((m) => !(m.id <= msg.fromId)));
        setPast(false);
        setMenuId(null);
        setMessageChange(null);
        dropRoomEdits(roomId);
        setFile(null);
        load(true);
        return;
      }
      const removedSpace = msg?.type === 'spaces.changed' && msg.removed === true ? msg.spaceId : null;
      if (removedSpace) removedDuringLoad.current.add(removedSpace);
      if (removedSpace && dm) { if (!accessLost.current) checkMoved(); return; }
      if ((removedSpace && removedSpace === spaceId) ||
          (msg?.type === 'rooms.changed' && msg.removed === roomId) ||
          (matchingRoom && (msg.type === 'room.accessLost' || (msg.type === 'event' && (msg.event === 'room.deleted' ||
            (msg.event === 'member.changed' && msg.data?.left === me.id)))))) {
        clearAccess();
        return;
      }
      if (accessLost.current) return;
      if (msg?.type !== 'event' || Number(msg.roomId) !== roomId) {
        if (msg?.type === 'hello') { // 끊긴 사이의 글은 여기 없어요
          late.current = [];
          lost.current = 0;
          behind.current ||= true;
          for (const log of logs.current) log.old = true;
          setProgress({}); // 이어지면 서버가 지금 것을 다시 알려요
        }
        if (msg?.type === 'keys' || msg?.type === 'hello') reload();
        return;
      }
      const d = msg.data;
      if (msg.event === 'message.created' || msg.event === 'message.updated') {
        const here = msg.event === 'message.created' && (threadId ? d.threadId === threadId : !d.threadId);
        // 내가 보내는 중인 글이 이벤트로 먼저 오면 그 줄과 짝을 맞춰(같은 cid) 같은 자리에서 진짜 글로 바꿉니다.
        // 다시 이어져 받는 중(behind)이면 그리지 않으니 그대로 둬요: 받은 목록을 놓을 때 맞춰요
        const cid = here && (newer.current || !behind.current) ? sentAs(d) : null;
        if (here) noteLate(d);
        if (msg.event === 'message.updated') {
          applyMessageUpdate(d);
        } else if (here && !opened.current) { // 여는 답과 함께 놓아요(land)
        } else if (here && (newer.current || behind.current)) {
          if (!nearBottom.current && !d.blockedByViewer && d.authorId !== me.id) setBelow((n) => Math.max(0, n) + 1); // 아래쪽을 덜어 낸 동안에도 '새 글 n'
          if (behind.current && !stale.current && !loading.current && jumping.current === null) reload(); // 다시 받기가 실패했던 것을 마저
        } else if (here) {
          const join = placeOf(d);
          setMessages((list) => (cid ? tagCid(join(list), d.id, cid) : join(list)));
          if (!nearBottom.current && !d.blockedByViewer && d.authorId !== me.id) setBelow((n) => Math.max(0, n) + 1);
        }
        // 댓글이 달리면 방 본문의 원글 요약(답글 수)을 고칩니다.
        if (!threadId && d.threadRoot) change((x) => (x.id === d.threadRoot.id ? { ...x, thread: d.threadRoot.thread } : x));
        if (d.kind === 'decision_request' || d.kind === 'decision' || d.kind === 'question') onTurnChanged();
        // 스레드의 질문에 내 판정 요청이 생기면(내 답글로 서버가 만듦) 원글의 판정 기록에 더해 둬요(입력칸 위 '판정이 남았어요' 줄, Mac ThreadPanel 과 같음).
        if (threadId && msg.event === 'message.created' && d.kind === 'decision_request' && d.meta?.questionId === threadId && d.targetUserId === me.id) {
          const record = { requestId: d.id, targetUserId: d.targetUserId, outcome: d.decision?.outcome, ...(d.meta.outdatedQuestion ? { outdatedQuestion: true } : {}) };
          setSnap((s) => (s?.root?.id === threadId ? { ...s, root: { ...s.root, questionDecisions: [...(s.root.questionDecisions || []).filter((r) => r.requestId !== d.id), record] } } : s));
        }
      } else if (msg.event === 'room.changed') {
        setSnap((s) => (s ? { ...s, room: shownRoom({ ...s.room, ...d }, tNow) } : s));
      } else if (['tasks.changed', 'artifacts.changed', 'passes.changed'].includes(msg.event)) {
        const field = msg.event.split('.')[0];
        if (Array.isArray(d)) setSnap(s => s && !s.root ? { ...s, [field]: d } : s);
      } else if (msg.event === 'member.changed' && d?.left) {
        setSnap(s => s?.members ? { ...s, ...(Number.isSafeInteger(s.membersTotal) && Number.isSafeInteger(d.memberCount) ? { membersTotal: d.memberCount } : {}), members: s.members.filter(m => m.userId !== d.left) } : s);
      } else if (msg.event === 'pins.changed' && Array.isArray(d)) {
        // 공지(고정된 글)가 바뀌면 머리 아래 공지 칩을 맞춰요(Mac 과 같은 알림, 내용은 코어가 풀어 줌)
        setSnap((s) => (s && !s.root ? { ...s, pins: d } : s));
      } else if (msg.event === 'member.changed' && d?.member?.userId) {
        // 이름이 바뀌었으면(이름 고침·프로필 비공개) 이미 그린 글의 그 사람 이름도 바로(Mac roomCache 와 같음)
        const rename = (x) => renamePerson(x, d.member);
        late.current = rename(late.current);
        setMessages(rename);
        // 1:1 대화에서 이름이 바뀌면(이름을 고침, 또는 대화가 회사 워크스페이스와 그 밖 사이를 옮김) 글에 실린 이름도 달라져 다시 읽어요.
        const was = dm && membersRef.current.find((m) => m.userId === d.member.userId);
        if (was && was.name !== d.member.name) reload();
        // 구성원 줄이 바뀌면(AI 연결·게임 심판 허용 gameRefereeOff 등) 그 줄만 바꿔요. 게임 심판 고르기가 까닭을 바로 맞춰 보여요.
        setSnap(s => {
          if (!s?.members) return rename(s);
          const members = s.members.some(m => m.userId === d.member.userId)
            ? s.members.map(m => m.userId === d.member.userId ? d.member : m) : [...s.members, d.member];
          return { ...rename(s), ...(Number.isSafeInteger(s.membersTotal) && Number.isSafeInteger(d.memberCount) ? { membersTotal: d.memberCount } : {}), members };
        });
      } else if (msg.event === 'member.changed' && d?.renamed) {
        // 이 방을 나간 사람이 이름을 바꿈: 남은 글의 이름만
        const rename = (x) => renamePerson(x, d.renamed);
        late.current = rename(late.current);
        setMessages(rename);
        setSnap(rename);
      } else if (msg.event === 'member.status' && d?.userId) {
        // 에이전트가 켜지고 꺼진 것(Mac roomCache 와 같음): 질문 아래 줄과 봇 상태 줄이 바로 맞게
        setSnap((s) => withMemberStatus(s, d));
      } else if (msg.event === 'ai.progress' && d?.userId) {
        setProgress((cur) => withProgress(cur, d));
      } else if (msg.event === 'bot.progress') {
        noteBotDoing(roomId, d);
      } else if (msg.event === 'message.reactions') {
        const apply = (x) => (x.id === d.messageId ? { ...x, reactions: d.reactions } : x);
        change(apply);
        setSnap((s) => (s?.root ? { ...s, root: apply(s.root) } : s));
      } else if (msg.event === 'decision.created') {
        setSnap(s => s && !s.root ? { ...s, decisions: [d, ...(s.decisions || []).filter(x => x.requestId !== d.requestId)] } : s);
        change((x) => (x.id === d.requestId ? { ...x, decision: d } : x));
        onTurnChanged();
      }
    };
    const onKeys = () => reload();
    // 이 채널을 보고 있다고 서버에 다시 알린 때(앱이 앞에 옴·다른 화면에서 돌아옴): 안 보는 동안 끝난 것은 알려 오지 않으니 비우고, 도는 것은 서버가 다시 알려요.
    // 스레드처럼 같은 채널의 화면이 위에 있던 동안에는 계속 알려 오므로 비우지 않아요(다시 알리지도 않음)
    const onView = (id) => { if (id === roomId) { setProgress((cur) => (Object.keys(cur).length ? {} : cur)); clearBotDoing(roomId); } };
    room.on('event', on);
    room.on('keys', onKeys);
    room.on('view', onView);
    return () => { room.off('event', on); room.off('keys', onKeys); room.off('view', onView); };
  }, [room, roomId, threadId, spaceId, load, onTurnChanged, applyMessageUpdate, change, me.id, draft, clearAccess, checkMoved, dm]);
  // 보낸 글이 보내는 중으로 붙으면 맨 아래로 갑니다(위로 올려 읽던 중이어도 보낸 글이 보이게).
  const pendingCount = pending.length;
  // 맨 아래를 보던 중에 글이 자라면(보내는 중·실패 줄, 게임 카드의 새 문제·상대의 부탁·돌림판 결과, 펼친 사다리) 자란 만큼 따라 내려가 입력칸에 가리지 않게 합니다.
  // 글이 늘거나 바뀔 때마다 다시 지켜보되, 전에 잰 높이보다 커진 것만 자란 것으로 봐요(followGrowth.js).
  const heights = useRef(new WeakMap());
  useEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver !== 'function') return undefined;
    const watch = new ResizeObserver((entries) => { followGrowth(el, entries, heights.current, nearBottom.current); seeEnd.current(); });
    for (const node of [el, ...el.children]) watch.observe(node); // 목록 칸도: 승인 띠·여러 줄 입력으로 줄면 맨 아래 글이 가려졌어요
    return () => watch.disconnect();
  }, [rendered]);
  // 굴리지 않아도 끝이 다 보이게 됨(글이 줄거나 지워짐, 상태 줄·여러 줄 입력이 사라져 목록 칸이 커짐): 굴려서 끝에 닿은 것과 같아요(Mac 과 같음). 자리는 옮기지 않아요
  const seeEnd = useRef(null);
  seeEnd.current = () => {
    const el = scroller.current;
    if (!el?.clientHeight || !el.dataset.placed || nearBottom.current || newer.current || fromEnd(el) > END_PX || goalFromEnd(el) >= 80) return;
    if (!stillPut(el)) { // 키보드가 올려 둔 자리면 내렸을 때 읽던 자리로 돌아가요: 읽음만 보내요
      nearBottom.current = true;
      clearTimeout(savePosTimer.current);
      pendingSave.current = null;
      draft.position = null;
      setBelow(0);
    }
    markRead(shownMessages.current);
  };
  // 고치기 카드(MobileMessageEdit)는 입력칸보다 높아 맨 아래 글을 덮을 수 있어요. 카드가 자리 잡은 뒤 고치는 글을 보이는 곳으로 옮겨요.
  const editingId = messageChange?.message.id;
  useEffect(() => {
    if (!editingId || messageChange.text != null) return undefined; // 다녀와서 저절로 열린 고치기는 보던 자리를 지켜요
    const frame = requestAnimationFrame(() => { freeTop(scroller.current); scroller.current?.querySelector(`[id="m-${Number(editingId)}"]`)?.scrollIntoView({ block: 'nearest' }); });
    return () => cancelAnimationFrame(frame);
  }, [editingId]);

  // 새 글이 오면 맨 아래에 있을 때만 따라 내려갑니다. 지난 글을 앞에 붙이면 보던 자리를 지킵니다.
  // 처음 열 때는 처음 안 읽은 글(또는 알림으로 연 글)부터 보여 줍니다.
  useLayoutEffect(() => { drawing.current = false; }, [messages]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (pendingJump.current !== null) {
      const id = shownMessageId(blocked, pendingJump.current); // 이어진 차단한 글이면 그것을 모은 줄로
      const target = el.querySelector(`[id="m-${id}"]`);
      pendingJump.current = null;
      pendingPosition.current = null;
      if (target) {
        goTo(el, target, 'instant');
        nearBottom.current = goalFromEnd(el) < 80;
        draft.position = { id, offset: target.getBoundingClientRect().top - el.getBoundingClientRect().top, top: el.scrollTop };
        target.classList.add('focus');
        setTimeout(() => target.classList.remove('focus'), 3200);
      }
      return;
    }
    if (pendingPosition.current !== null) {
      const saved = pendingPosition.current;
      pendingPosition.current = null;
      keepFrom.current = null;
      restoreScrollPosition(el, saved);
      nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
      return;
    }
    if (keepFrom.current !== null) {
      if (keepFrom.current.end) { // 뒤쪽을 이어 붙임: 새 글이 온 것이 아니라 따라 내려가지 않아요. 최신 쪽에 닿으면 위의 내 질문마다 줄이 생겨 보던 글을 붙들어요
        if (keepFrom.current.rows.length) keepPlace(el, keepFrom.current); else unstill(el);
        nearBottom.current = !newer.current && fromEnd(el) < 80;
      } else {
        keepPlace(el, keepFrom.current);
        if (keepFrom.current.whole) nearBottom.current = fromEnd(el) < 80;
      }
      keepFrom.current = null;
      tailKey.current = rendered.at(-1)?.cid || rendered.at(-1)?.id;
      return;
    }
    if (!el.dataset.placed && shown.length) {
      el.dataset.placed = '1';
      const target = focusId
        ? el.querySelector(`[id="m-${shownMessageId(blocked, Number(focusId))}"]`)
        : draft.position === null && unreadFrom.current ? el.querySelector('.unread-line') : null;
      if (target) {
        if (focusId) goTo(el, target, 'instant'); else { freeTop(el); target.scrollIntoView({ block: 'start' }); }
        nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        if (focusId) { target.classList.add('focus'); setTimeout(() => target.classList.remove('focus'), 3200); }
        return;
      }
      const saved = initialPosition.current;
      if (!focusId && saved) {
        restoreScrollPosition(el, saved);
        nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        return;
      }
    }
    const last = rendered.at(-1);
    const tail = last && (last.cid || last.id);
    const came = tailKey.current && tail !== tailKey.current; // 연 뒤에 맨 아래에 새 글이 붙음
    tailKey.current = tail;
    if (!nearBottom.current) return;
    const from = el.scrollTop;
    toEnd(el);
    // 위 글이 한 번에 밀려 올라가지 않게: 자리는 바로 옮기고, 밀린 만큼 아래에서 제자리로 미끄러져요(2026-12-22 QA MO-13).
    const pushed = el.scrollTop - from;
    if (came && pushed > 0 && pushed < el.clientHeight && goalFromEnd(el) === null && justCame(openedAt.current) && !prefersReducedMotion()) slideRows(el, pushed);
  }, [messages, snap, focusId, threadId, pendingCount]);

  useLayoutEffect(() => { unstill(scroller.current); }, [messages]); // 적어 둔 자리를 쓰지 않은 때(다른 글로 감)에도

  // 맨 아래까지 봤을 때만 읽음이에요(목록을 놓은 뒤의 자리로 봐요): 올려 읽는 중에 다시 받은 것이나 안 읽은 첫 글부터 연 것은 내려가서 봐야 읽음
  useEffect(() => { if (nearBottom.current && !glidesDown(scroller.current)) markRead(messages); }, [messages, markRead]);

  // 화면 키보드가 올라와 화면이 줄면, 맨 아래를 보던 중이면 계속 맨 아래를 보여 줍니다.
  // 사진 미리보기는 글이 그려진 뒤에 받아 와 높이가 늘어납니다. 맨 아래를 보던 중이면 늘어난 만큼 따라 내려가 방금 보낸 사진이 가려지지 않게 합니다.
  useEffect(() => {
    const keep = () => { const el = scroller.current; if (el && nearBottom.current) toEnd(el); };
    window.addEventListener('resize', keep);
    const el = scroller.current;
    el?.addEventListener('load', keep, true);
    return () => { window.removeEventListener('resize', keep); el?.removeEventListener('load', keep, true); };
  }, []);

  // 앞쪽(older)이나 뒤쪽(newer) 한 쪽을 이어 받아요. 받는 사이 목록이 통째로 바뀌었으면(edition) 버리고, 아직 그 끝이면 다시 받아요.
  const page = async (dir) => {
    const old = dir === 'before';
    const list = shownMessages.current;
    // 고르기·고치기·크게 보기 동안에는 위쪽을 덜어 내지 않으므로 아래로 받는 끝(LOAD_MAX)도 두지 않아요: 두면 거기서 더 내려가지 못해요
    if (!list.length || (old ? !hasMore : !newer.current || (list.length >= LOAD_MAX && !holding.current))) return;
    if (paging.current || drawing.current) { wanted.current = dir; return; }
    const mine = { dir };
    paging.current = mine;
    wanted.current = null;
    if (old) setOlder(true);
    const version = edition.current;
    const log = watch();
    try {
      const many = hollow.current === dir || (scroller.current && short(scroller.current)); // 그리지 않는 글을 지나는 중: 넉넉히 받아 물어보는 횟수를 줄여요
      const out = await room.api('GET', `/api/rooms/${roomId}${threadId ? `/threads/${threadId}` : ''}?${dir}=${list.at(old ? 0 : -1).id}&limit=${threadId ? (many ? 200 : 100) : many ? PAGE_MAX : PAGE}`);
      if (old) await stopped(scroller.current);
      if (version !== edition.current) return;
      if (behind.current && !loading.current) stale.current = true; // 다시 받기가 실패했던 것: 이제 닿으니 멈춘 뒤에 마저(그사이 고친 글도)
      const el = scroller.current;
      const fresh = (m) => !shownMessages.current.some((c) => c.id === m.id);
      const answer = (threadId ? out.replies : out.messages) || [];
      drawing.current = true;
      if (old) {
        const got = caught(answer, true, log).list.filter(fresh);
        hollow.current = got.some((m) => !isGone(m)) ? '' : dir;
        const rows = got.filter((m, i) => !i || !isGone(m)); // 그리지 않는 글은 맨 앞(다음에 이어 받을 자리)만 남겨요: 쌓이면 보이는 글이 한도(WINDOW)에 밀려 같은 쪽을 거듭 받아요
        const had = (cur) => (rows.length && cur.length > 1 && isGone(cur[0]) ? cur.slice(1) : cur);
        // 위로 많이 올라가면 아래쪽을 덜어 내요(보이지 않는 곳이라 넘기는 중에도 자리가 그대로). 다시 내려가면 이어 받아요.
        const next = [...rows, ...had(shownMessages.current)];
        const cut = el && !holding.current ? cutWindow(next, seenRows(el, threadId), { only: 'end' }) : null;
        const until = cut ? next[cut.to - 1].id : Infinity;
        if (el) keepFrom.current = markPlace(el, threadId);
        setMessages((cur) => [...rows, ...had(cur)].filter((m) => m.id <= until));
        setPast(out.hasMore);
        if (cut) setHistory(true);
      } else {
        const { list: got, more } = caught(answer, out.hasNewer, log, list.at(-1).id);
        const next = got.filter(fresh), tag = named(next);
        hollow.current = next.some((m) => !isGone(m)) ? '' : dir;
        const rows = next.filter((m, i) => i === next.length - 1 || !isGone(m)); // 맨 끝은 다음에 이어 받을 자리이고, 읽음을 보내는 번호예요
        keepFrom.current = { ...(el ? markPlace(el, threadId) : { rows: [] }), end: true };
        setMessages((cur) => tag([...(rows.length && cur.length > 1 && isGone(cur.at(-1)) ? cur.slice(0, -1) : cur), ...rows]));
        setHistory(more);
      }
    } catch (e) {
      if (version === edition.current) { wanted.current = null; toast(errorText(e), 'bad'); }
    } finally {
      logs.current.delete(log);
      if (paging.current === mine) { paging.current = null; if (old) setOlder(false); }
      if (stale.current || wanted.current) rest();
    }
  };

  // 넘기기가 멈춘 뒤에만 하는 일: 한도를 넘은 글을 먼 쪽에서 덜어 내고, 끝에 와 있으면 뒤쪽을 이어 받아요.
  const holding = useRef(false); // 고르기·고치기·크게 보기·메뉴처럼 받아 둔 글을 쓰는 중에는 덜어 내지 않아요
  const fingers = useRef(0);
  const restTimer = useRef(0);
  const settle = () => {
    const el = scroller.current;
    const list = shownMessages.current;
    if (!el || !visible.current || paging.current || drawing.current || fingers.current || !list.length) return;
    if (stale.current) {
      if (jumping.current === null) { stale.current = false; reloadRef.current?.(); }
      return;
    }
    const cut = list.length > WINDOW + SPARE && !holding.current ? cutWindow(list, seenRows(el, threadId)) : null;
    if (cut) {
      const [from, until] = [list[cut.from].id, cut.to < list.length ? list[cut.to - 1].id : Infinity];
      keepFrom.current = markPlace(el, threadId);
      drawing.current = true;
      setMessages((cur) => cur.filter((m) => m.id >= from && m.id <= until));
      if (cut.from) setPast(true);
      if (cut.to < list.length) setHistory(true);
    } else {
      const older = wanted.current === 'before' && nearOlder(el);
      wanted.current = null;
      if (older) page('before');
      else if (nearNewer(el)) page('after');
      else if (hasMore && (hollow.current === 'before' || short(el)) && autos.current < AUTO_MAX && nearOlder(el)) { autos.current += 1; page('before'); }
    }
  };
  const settleRef = useRef(settle);
  settleRef.current = settle;
  const rest = useCallback(() => { clearTimeout(restTimer.current); restTimer.current = setTimeout(() => settleRef.current(), REST_MS); }, []);
  // 첫 줄이 열리지 않은 글이거나 앞에 받은 쪽에 보일 것이 없었으면 불러와도 줄이 늘지 않아, 넘기는 내내 거듭 받게 돼요: 미리 받지 않고 맨 위에 거의 닿았을 때만. 맨 아래를 보는 동안에는 받지 않아요
  const nearOlder = (el) => {
    if (!wantsOlder(el)) return false;
    const locked = startsLocked(shown);
    return !(locked && nearBottom.current) && wantsOlder(el, !locked && hollow.current !== 'before');
  };
  const nearNewer = (el) => newer.current && fromEnd(el) < el.clientHeight;
  const short = (el) => el.clientHeight > 0 && el.scrollHeight <= el.clientHeight; // 글이 화면보다 짧아 넘길 수 없음(그리지 않는 글이 많은 쪽): 넘기기를 기다리지 않고 받아요
  useEffect(() => { if (active) { if (scroller.current && short(scroller.current)) settleRef.current(); else rest(); } }, [messages, active, rest]);
  useEffect(() => {
    const el = scroller.current;
    const touch = (e) => { fingers.current = e.touches.length; autos.current = 0; if (!fingers.current) rest(); };
    const kinds = ['touchstart', 'touchend', 'touchcancel'];
    for (const kind of kinds) el?.addEventListener(kind, touch, { passive: true });
    return () => { clearTimeout(restTimer.current); for (const kind of kinds) el?.removeEventListener(kind, touch); };
  }, [rest]);

  const savePosTimer = useRef(0);
  const pendingSave = useRef(null); // 멈추기를 기다리는 스크롤 칸(아직 돌아올 자리를 안 잰 것)
  const savePosition = (el, leaving = false) => {
    if ((!visible.current && !leaving) || !el.isConnected || !el.dataset.placed) return;
    const rect = el.getBoundingClientRect();
    const anchor = rowAt(el, rect.top + 12, threadId);
    if (anchor && anchor.id) draft.position = { id: Number(anchor.id.slice(2)), offset: anchor.getBoundingClientRect().top - rect.top, top: el.scrollTop }; // 보내는 중인 글(번호 없음)은 자리 기준으로 쓰지 않음
  };
  const placeNow = () => { // 다시 받을 때 기준이 될 지금 자리(멈추기를 기다리지 않고 바로 재요)
    const el = scroller.current;
    if (el?.clientHeight) savePosition(el, true);
    return draft.position;
  };
  // 기다리던 재기를 바로 해요. 스크롤하고 곧바로 나가거나(멈춤 120ms 전) 다른 화면이 덮어도 돌아올 자리를 잃지 않게.
  const flushPosition = (leaving = false) => {
    clearTimeout(savePosTimer.current);
    const el = pendingSave.current;
    pendingSave.current = null;
    if (el) savePosition(el, leaving);
  };
  const flushRef = useRef(flushPosition);
  flushRef.current = flushPosition;
  useLayoutEffect(() => { if (!active) flushRef.current(true); }, [active]);
  useLayoutEffect(() => () => flushRef.current(true), []); // 화면이 빠질 때(아직 DOM 이 붙어 있는 동안)
  const onScroll = (e) => {
    const el = e.currentTarget;
    if (!stillPut(el)) movedAt.current = Date.now();
    const goal = goalFromEnd(el);
    const near = goal !== null ? goal < 80 : stillPut(el) ? nearBottom.current : fromEnd(el) < 80; // 키보드·띠가 옮긴 것은 굴린 것이 아니에요. 글 하나나 맨 아래로 가는 중이면 닿을 자리로 봐요
    nearBottom.current = near;
    if (visible.current && el.dataset.placed) {
      clearTimeout(savePosTimer.current);
      pendingSave.current = null;
      if (near && !hasNewer) draft.position = null;
      // 돌아올 자리(맨 위 글)는 스크롤이 멈춘 뒤 한 번만 재요: 스크롤마다 elementFromPoint·레이아웃 읽기를 하면 긴 방 스크롤이 거칠어져요.
      else { pendingSave.current = el; savePosTimer.current = setTimeout(() => flushRef.current(), SAVE_POS_MS); }
    }
    if (nearOlder(el)) page('before');
    else if (nearNewer(el)) page('after');
    rest();
    if (near) { if (!glidesDown(el)) markRead(messages); if (below) setBelow(0); } else if (!below && fromEnd(el) > TO_BOTTOM_PX) setBelow(-1); // 조금만 올려도 '맨 아래로'(에이전트 화면과 같은 기준, 2026-12-18 소유자 결정)
  };
  const goBottom = () => {
    const el = scroller.current;
    if (!el) return;
    nearBottom.current = true;
    glideEnd(el);
    setBelow(0);
  };
  const along = (job) => { setGoing((n) => n + 1); return job.finally(() => setGoing((n) => n - 1)); };
  const goLatest = (was = 0) => { // 아래쪽 글을 덜어 냈거나 지난 기록을 보던 중: 최신 쪽을 받아 맨 아래로. 받은 뒤에 옮겨요(land): 받지 못하면 읽던 자리 그대로
    aim.current ??= { below: was };
    return along(load(true));
  };
  // 옛 글을 보다가 보냄: 보낸 글이 보이게 최신 쪽으로. 끊겨서 받지 못하면 보던 글 끝에 이어 보이고, 다시 이어지면 최신 쪽을 받아요(behind 'end')
  const goMine = async () => {
    aim.current ??= { below: 0 };
    try { await along(load(true, null, true)); } catch {
      if (!newer.current || accessLost.current) return;
      behind.current = 'end';
      nearBottom.current = true;
      setStuck((n) => n + 1);
    }
  };
  const toBottom = () => { haptic('tap'); if (newer.current) { setBelow(0); goLatest(below); } else goBottom(); };
  // 투표·사다리·게임을 올리면 위쪽 글을 보던 중이어도 방금 올린 카드가 보이게 맨 아래로(Mac Room 과 같음). 스레드에서 올린 카드는 채널 본문에 있어 그대로 둬요.
  const showPosted = useRef(null);
  showPosted.current = () => {
    if (threadId || !visible.current) return;
    if (newer.current) goLatest(); else goBottom();
  };
  useEffect(() => onCardPosted(roomId, () => showPosted.current()), [roomId]);

  // ---------- 동작

  // 서버로 보낼 글 본문(일반 글·질문 공용)
  // 부른 봇: @ 목록에서 고른 자리(aiPicks)와 글 속 표기로 정해요(Mac 과 같은 resolveAiMentions). 문제가 있으면 error.
  const botsOf = (fields) => botsIn(fields, membersRef.current);
  const placedRef = useRef(placed);
  placedRef.current = placed;
  // 서버로 보낼 본문(roomDraft.js messageRequest: 부른 사람·봇을 번호로, 봇 호출 표기는 사람 멘션으로 세지 않음)
  const requestBody = (fields) => {
    const question = threadId && snap?.root?.kind === 'question' ? snap.root : null;
    return messageRequest(fields, { members: membersRef.current, meId: me.id, dm: !!dm, threadId, basis: question ? directBasis(question, me.id) : null, placed: placedRef.current, roomBot: roomBot.state });
  };
  // 보낸 결과(진짜 글)를 목록에 넣습니다. cid 가 있으면 보내는 중 줄과 같은 key 를 붙여 같은 자리에서 바뀌게 합니다.
  // auto: 줄을 섰다가 저절로 간 글(roomDraft.js flush). 지난 글을 읽는 중이면 끌어내리지 않아요: 아래로 내려가거나 다시 받으면 보여요
  const receiveSent = async (out, cid = null, auto = false) => {
    const created = (out.messages || []).filter((m) => (threadId ? m.threadId === threadId : !m.threadId));
    const mineId = cid ? created.find((m) => m.authorId === me.id)?.id : null;
    if (mineId) draft.arrive(mineId, cid);
    if ((newer.current || behind.current) && !(auto && !(behind.current && nearBottom.current))) { await goLatest(); return; }
    created.forEach(noteLate);
    if (newer.current || behind.current) {
      if (behind.current && !stale.current && !loading.current && jumping.current === null) reloadRef.current(); // 다시 받기가 실패했던 것을 마저
      return;
    }
    const joins = created.map(placeOf);
    if (joins.length) setMessages((list) => {
      const next = joins.reduce((rows, join) => join(rows), list);
      return mineId ? tagCid(next, mineId, cid) : next;
    });
  };
  const after = () => { if (threadId && snap?.root?.kind === 'question') onTurnChanged(); };

  // 질문하기(질문 카드): 지금처럼 보내기 원에 처리 중을 두고, 서버가 받은 뒤에 목록에 그립니다.
  const send = async (fields, still) => {
    const { epoch } = room;
    await mentionWait(fields.text);
    if (epoch !== room.epoch) throw Object.assign(new Error(''), { code: 'session_changed' }); // 기다리는 사이 계정을 바꿈: 새 계정으로 보내지 않고, 글은 앞 계정의 초안에 남아요
    if (fields.askTo && !threadId && botsOf(fields).ids.length) throw new Error(t('mobile.room.botOnlyPlain'));
    const out = await sendWithFiles({ roomId, body: requestBody(fields), uploads: uploadsOf(fields.files) }, { room, still, post: (body) => room.api('POST', `/api/rooms/${roomId}/messages`, body) });
    if (!newer.current) nearBottom.current = true;
    unreadFrom.current = 0;
    await receiveSent(out);
    after();
  };

  // 일반 글(낙관적 보내기, Mac 과 같음): 누르면 입력칸을 비우고 글을 바로 목록 끝에 흐리게 그립니다(roomDraft.js 의 post).
  // 서버 답이 오면 같은 자리에서 진짜 글로 바뀌어요. 닿지 못하면 시계로 줄을 섰다가 이어지는 대로 가고, 서버가 거절하면 ↻ | ✕ 와 까닭이 붙어요.
  // still: 보내기를 누른 로그인인지(sameLogin.js), auto: 줄에서 저절로 가는 것인지
  const deliver = (item, still, auto = false) => sendRow({ room, roomId, draft, item, still, got: (out) => receiveSent(out, item.cid, auto), onCopyFail: () => toast(t('nav.app.postFailed'), 'bad') }).then(after);
  const checkingConsent = useRef(false);
  const authorize = (meta, quiet = false) => room.authorizeBotCalls({ userId: me.id, roomId, meta, members: membersRef.current, files: draft.snapshot().files, quiet, how: 'send' });
  // away: 보내기를 누른 채 이 화면을 떠났고, 파일이 다 올라 이제 보냄(roomDraft.js carry). 이미 허용한 봇만 부르고, 물어야 하면 보내지 않고 false
  const post = async ({ away = false } = {}) => {
    if (checkingConsent.current) return null;
    const { epoch } = room; // 기다리는 사이(명단·봇 부르기 확인) 계정을 바꾸면 새 계정으로 보내지 않아요. 글은 앞 계정의 초안에 남아요
    // 구성원이 많은 방: 부른 이름을 맞추려고 멘션 명단을 최대 3초 기다려요. 그동안 보내기 단추는 '보내는 중'이고 다시 눌러도 겹쳐 보내지 않아요.
    // 막 연 채널이라 둔 서비스 봇을 아직 모르면 그것도 함께 기다려요(이름을 다 쳐 보낸 글이 봇을 부르지 않은 채 올라가지 않게).
    // 그사이 글을 고쳤으면 보내지 않아요(단추가 다시 보내기 모양으로 돌아와 알 수 있어요).
    const svcUnread = !threadId && svcOn(room) && !placedKnown(room, roomId);
    if ((roster.wait || svcUnread) && String(draft.snapshot().text || '').includes('@')) {
      const before = draft.snapshot();
      checkingConsent.current = true;
      setNamesWait(true);
      try { await Promise.all([mentionWait(before.text), svcUnread && placedNow(room, roomId).then((list) => { placedRef.current = list; })]); } finally { checkingConsent.current = false; setNamesWait(false); }
      if (epoch !== room.epoch || !sameDraft(before, draft.snapshot())) return null;
    }
    if (!newer.current) nearBottom.current = true;
    unreadFrom.current = 0;
    // 부를 수 없는 봇이 있으면 보내지 않고 입력칸 위에 까닭을 보여요(글은 입력칸에 그대로)
    const bots = botsOf(draft.snapshot());
    const svc = svcIn(draft.snapshot(), membersRef.current, placedRef.current, threadId);
    if (bots.error || svc.error) { if (!away) haptic('bad'); draft.update({ error: bots.error || svc.error }); return null; }
    // 선택했거나 이름을 다 친 채널 봇 매크로(Mac Composer 와 같은 규칙): 에이전트 매크로는 내 봇을 부를 수 있을 때만.
    const macro = !threadId && !dm && !draft.snapshot().askTo ? roomMacroOf(draft.snapshot().text, draft.snapshot().macroPick, roomBot.state) : null;
    if (macro?.rev !== undefined && !myBotForMacro(membersRef.current.find((m) => m.userId === me.id)).ok) { if (!away) haptic('bad'); draft.update({ error: t('composer.macro.needsBot') }); return null; }
    let allowed = null; // 허용하지 않은 봇을 뺀 meta(정함 154): 글은 그대로 올라가요
    if (bots.ids.length || svc.ids.length || macro?.rev !== undefined) {
      const before = draft.snapshot();
      checkingConsent.current = true;
      try {
        allowed = await authorize(requestBody(before).meta, away);
        if ((!away && (!visible.current || !scroller.current)) || !sameDraft(before, draft.snapshot())) return null;
      } catch (e) {
        if (away) return false;
        if (e?.code === 'consent_declined') return null; // 묻는 창을 닫았어요: 글은 입력칸에 그대로
        haptic('bad');
        draft.update({ error: errorText(e) });
        return null;
      } finally { checkingConsent.current = false; }
    }
    if (epoch !== room.epoch) return null;
    if (newer.current) goMine();
    const withCopy = alsoRef.current && !!threadId;
    const posted = draft.post((fields, cid) => {
      const body = { ...requestBody({ ...fields, clientId: cid }), ...(allowed ? { meta: allowed } : {}) };
      return outItem({ roomId, threadId, body, text: fields.text, files: fields.files, me, cid, also: withCopy ? { rootId: Number(threadId), body: body.body, files: (body.files || []).length } : null });
    }, deliver);
    if (posted && withCopy) setAlsoChannel(false); // 보낸 글마다 다시 골라요(첨부를 올리는 중이라 보내지 못했으면(null) 체크를 그대로 둬요)
    return posted;
  };
  const deliverRef = useRef(deliver);
  deliverRef.current = async (item, still, auto = false) => {
    const meta = item.body?.meta;
    if (!meta?.aiMentions?.length && !meta?.svcMentions?.length) return deliver(item, still, auto);
    const allowed = await mayCall(room, { userId: me.id, roomId, meta, members: membersRef.current }, auto);
    if (allowed === meta) return deliver(item, still, auto);
    const body = { ...item.body, meta: allowed }; // 뺀 봇은 줄에서도 빼요: 이번에도 끊기면 다음에는 묻지 않고 그대로 보내게
    draft.patchRow(item.cid, { body });
    return deliver({ ...item, body }, still, auto);
  };
  // 이 대화를 연 동안 줄에서 저절로 가는 글도 이 화면이 보내요(진짜 글을 바로 목록에 넣게)
  useEffect(() => {
    const hand = (...a) => deliverRef.current(...a);
    draft.hand = hand;
    return () => { if (draft.hand === hand) draft.hand = null; };
  }, [draft]);
  const [plainAsk, setPlainAsk] = useState(null); // 원문 없이 보낼지 묻는 줄의 번호
  const sendAgain = useCallback((cid) => { if (!newer.current) nearBottom.current = true; draft.retry(cid, deliverRef.current); }, [draft]);
  // ↻: 답장할 원문을 볼 수 없으면 답장이 일반 메시지가 되니 한 번 물어요(Mac 과 같음). 그 밖에는 바로 다시 보내요.
  const retry = useCallback((cid) => {
    haptic('tap');
    if (draft.state.outbox.find((x) => x.cid === cid)?.code === 'reply_unavailable') setPlainAsk(cid);
    else sendAgain(cid);
  }, [draft, sendAgain]);
  const discard = useCallback((cid) => { haptic('tap'); const going = !!draft.row(cid)?.inFlight; dropped(toast, t, draft.discard(cid), going); }, [draft, toast, t]);

  const react = (m, emoji) => room.api('POST', `/api/rooms/${roomId}/messages/${m.id}/reactions`, { emoji })
    .then((out) => {
      const apply = (x) => (x.id === m.id ? { ...x, reactions: out.reactions } : x);
      change(apply);
      setSnap((s) => (s?.root ? { ...s, root: apply(s.root) } : s));
    })
    .catch((e) => toast(errorText(e), 'bad'));

  // 직접 쓴 답에서 생긴 요청은 지금 답 판을 확인해 함께 보내요(그사이 답이 고쳐졌으면 서버가 거절, Mac 판정 카드와 같음)
  const decide = async (m, outcome, note) => {
    let expectedAnswerRev;
    if (m.meta?.direct) {
      const { message } = await room.api('GET', `/api/rooms/${roomId}/messages/${m.meta.draftId}`);
      if (!message?.body || message.deleted || message.locked || !Number.isSafeInteger(message.bodyRev)) throw new Error(t('chat.msg.cantJudge'));
      expectedAnswerRev = message.bodyRev;
    }
    try {
      await room.api('POST', `/api/rooms/${roomId}/decisions`, { requestId: m.id, outcome, note, ...(expectedAnswerRev !== undefined ? { expectedAnswerRev } : {}) });
    } finally {
      onTurnChanged();
    }
  };
  // 판정 카드의 티켓 초안·반영 확인(Mac App.jsx actions.ticket 과 같은 길): 판정 기록을 받아 초안을 복사하거나, 이 채널 작업 공간 입력칸에 요청 글을 채우고 엽니다(보내지는 않아요).
  // reflectPost: 적은 반영 결과를 판정 질문의 스레드에 답글로 올려요(다시 눌러도 같은 번호라 두 번 올라가지 않음).
  const reflectCids = useRef(new Map());
  const ticket = async (m, mode, text) => {
    try {
      if (mode === 'reflectPost') {
        const key = `${roomId}:${m.id}:${text}`;
        const clientId = reflectCids.current.get(key) || newCid();
        reflectCids.current.set(key, clientId);
        await room.api('POST', `/api/rooms/${roomId}/messages`, { kind: 'chat', body: text, threadId: m.meta?.questionId, clientId });
        reflectCids.current.delete(key);
        toast(t('nav.app.threadPosted'));
        return true;
      }
      const data = await room.api('GET', `/api/rooms/${roomId}/decisions/export?requestId=${m.id}`);
      const record = data?.decisions?.find((d) => d.requestId === m.id);
      if (!record || record.locked) { toast(t('nav.app.noRecord'), 'note'); return false; }
      const facts = ticketFacts({ roomTitle: snap?.room?.title || '', request: m, question: record.question, answer: record.answer, answerRecord: record });
      if (mode === 'copy') {
        const ok = await copyText(ticketDraft(facts));
        toast(ok ? t('nav.app.ticketCopied') : t('chat.msg.copyFailed'), ok ? '' : 'bad');
        return ok;
      }
      const links = mode === 'reflect' ? reflectLinks([facts.note, facts.question, facts.answer]) : null;
      if (links && !links.length) { toast(t('nav.app.noLinks'), 'note'); return false; }
      aiDraft(room, me.id, `room:${roomId}`).set('text', links ? reflectPrompt(facts, links) : ticketPrompt(facts));
      onAskAi?.();
      return true;
    } catch (e) {
      toast(errorText(e), 'bad');
      if (mode === 'reflectPost') throw e;
      return false;
    }
  };
  // 질문 카드에서 판정과 사유를 한 번에(@app/lib/quickDecision.js, Mac 과 같은 길): 사유를 스레드 답글로 올리고(서버가 그 답으로 판정 요청을 만듦) 그 요청에 판정해요.
  // 답글만 올라가고 판정이 실패하면 다시 누를 때 판정만 보내요(답글이 두 번 올라가지 않음). 실패는 알림 줄로도 알려요(카드가 내 차례에서 빠져 닫혀도 보이게).
  const quickDecide = async (m, outcome, reason) => {
    try {
      await sendQuickDecision({
        api: (method, path, body) => room.api(method, path, body),
        decide: (request, picked, note, expectedAnswerRev) => room.api('POST', `/api/rooms/${roomId}/decisions`, { requestId: request.id, outcome: picked, note, expectedAnswerRev }),
        roomId, question: m, basis: directBasis(m, me.id), outcome, reason,
      });
      toast(t('mobile.room.decided'));
    } catch (e) {
      toast(quickAttemptOf(roomId, m.id)?.request ? t('chat.msg.quickPartial') : errorText(e), 'bad');
      throw e;
    } finally {
      onTurnChanged();
    }
  };

  // 북마크(나만 볼 수 있음): 글 번호만 저장하고, 알림 줄의 [보기]로 목록을 열어요. 해제한 것은 메시지에 표시가 없어 알리고, [되돌리기]로 다시 넣어요(Mac 과 같음).
  const toggleBookmark = async (m) => {
    const on = !room.bookmarks.has(roomId, m.id);
    setMenuId(null);
    try {
      await room.bookmarks.set(roomId, m.id, on, m.threadId);
      if (on && !room.bookmarks.has(roomId, m.id)) return; // 글을 확인하는 사이 다시 뺌
      if (on) toast(t('mobile.room.bookmarked'), '', 5000, onBookmarks ? { label: t('nav.app.view'), onClick: onBookmarks } : null);
      else toast(t('chat.bookmarks.removed'), '', 5000, { label: t('chat.msg.sendUndo'), onClick: () => { room.bookmarks.set(roomId, m.id, true, m.threadId).catch((e) => toast(errorText(e), 'bad')); } });
    } catch (e) { toast(errorText(e), 'bad'); }
  };

  const closeQuestion = async (m) => {
    try {
      await room.api('POST', `/api/rooms/${roomId}/messages/${m.id}/close`, { expectedQuestionRev: m.bodyRev });
      toast(t('mobile.room.questionClosed'));
      onTurnChanged();
    } catch (e) { toast(errorText(e), 'bad'); }
  };

  // 답장 원문으로 가기. 받아 둔 글에 있으면 그 말풍선으로 굴려 반짝이고, 스레드 글이면 스레드를 엽니다.
  // 아주 지난 글이라 받아 둔 범위 밖이면 그 글 근처를 새로 불러와 가운데에 둡니다(아래의 '최근 메시지로 이동'으로 돌아옴).
  const jump = async (id, source = null, fromSearch = false) => {
    const missing = fromSearch ? t('mobile.room.msgNotFound') : t('mobile.room.replyNotFound');
    const el = scroller.current?.querySelector(`[id="m-${shownMessageId(blocked, Number(id))}"]`);
    if (el) {
      dropAim();
      const selected = byId.get(Number(id));
      if (fromSearch && (selected?.deleted || selected?.locked)) { toast(missing, 'bad'); return; }
      goTo(scroller.current, el, fromSearch ? 'instant' : scrollBehavior()); // 찾기·공지처럼 목록을 덮은 화면에서 온 것은 바로 그 자리에: 덮개가 걷히며 목록 칸이 커져 굴러가던 것이 다시 시작돼요
      nearBottom.current = goalFromEnd(scroller.current) < 80; // 맨 아래에서 떠남: 키보드가 내려가거나 새 글이 와도 끝으로 다시 붙잡지 않게
      el.classList.add('focus');
      setTimeout(() => el.classList.remove('focus'), 3200);
      return;
    }
    if (source?.threadId && source.threadId !== threadId) { onThread(source.threadId, { focusId: Number(id) }); return; }
    if (threadId && !fromSearch) return;
    const version = ++loadVersion.current;
    const cutIn = !!loading.current; // 받던 load 를 밀어냄: 가지 못하면 그것을 다시 해요
    const log = watch();
    let gone = false;
    dropAim();
    jumping.current = version;
    setGoing((n) => n + 1);
    try {
      const path = threadId ? `/api/rooms/${roomId}/threads/${threadId}` : `/api/rooms/${roomId}`;
      const out = await room.api('GET', `${path}?around=${Number(id)}&limit=${PAGE}`);
      if (version !== loadVersion.current) return;
      const list = (threadId ? out.replies : out.messages) || [];
      const found = list.find((message) => message.id === Number(id) && !isGone(message));
      if (!found || (fromSearch && (found.deleted || found.locked))) { toast(missing, 'bad'); return; }
      gone = land(caught(list, out.hasNewer, log), out.hasMore, { jump: Number(id) });
      setLoaded((n) => n + 1);
    } catch (e) {
      if (version === loadVersion.current) toast(errorText(e), 'bad');
    } finally {
      logs.current.delete(log);
      setGoing((n) => n - 1);
      if (jumping.current === version) {
        jumping.current = null;
        if (cutIn && !gone) stale.current = true;
        if (stale.current || wanted.current) rest();
      }
    }
  };

  // 크게 본 채 넘기는 사진·동영상(ChatShots.jsx): 스레드에서는 그 스레드의 것만이에요
  const [shot, setShot] = useState(null); // 누른 것 { key, m, f }
  const shotRows = useCallback((list) => shotsOf(threadId ? list : list.filter((m) => !m.threadId), { room, isShot: isVisual }), [room, threadId]);
  const shotChat = { messages: threadId && !hasMore ? all : messages, more: { prev: hasMore, next: hasNewer }, head: snap?.root || null, threadId, userId: me.id, dm };

  const openFile = async (m, f, blob) => {
    if (isVisual(f) && Number.isSafeInteger(m.id)) { setShot({ key: `${m.id}:${f.id}`, m, f }); return; }
    if (blob) {
      setFile({ name: f.name, mime: blob.type, size: blob.size, blob });
      return;
    }
    const pending = { name: f.name, mime: f.mime, size: f.size, loading: true };
    setFile(pending);
    try {
      const out = await room.downloadFile(roomId, f.id);
      setFile((current) => current === pending ? { ...out, size: f.size, loading: false } : current);
    } catch (e) {
      setFile((current) => current === pending ? null : current);
      toast(errorText(e), 'bad');
    }
  };

  const onMenu = useCallback((m) => { if (!m.deleted && !m.locked) setMenuId(m.id); }, []); // 아직 열리지 않은 글에는 할 수 있는 일이 없어요
  const closeMessageMenu = () => {
    if (changingMessage.current) return;
    setMenuId(null); // 고치던 글은 그대로 둬요
  };
  const chooseMessageChange = (mode) => {
    if (!(mode === 'edit' ? mayEditOwnMessage(menu, changeScope) : mayChangeOwnMessage(menu, changeScope))) return;
    if (mode === 'delete') setDeleteAsk(menu); // 삭제는 확인 시트 [취소][삭제](Mac 확인 창과 같음, U-104)
    else if (keptEdit(editKey) && messageChange) { if (messageChange.message.id !== menu.id) toast(t('chat.msg.editBusy'), 'note'); } // 바꾸던 것이 있으면 먼저 저장하거나 취소하게(Mac 과 같음)
    else setMessageChange({ mode, message: menu });
    setMenuId(null);
  };
  const [deleteAsk, setDeleteAsk] = useState(null);
  const [unpinAsk, setUnpinAsk] = useState({ id: null, line: '' }); // 모두에게서 내릴지 묻는 공지: 글 번호, 공지가 여럿일 때 어느 것인지 한 줄
  const deleteOwnMessage = async (message) => {
    if (changingMessage.current) return;
    changingMessage.current = true;
    try {
      applyMessageUpdate(await submitOwnMessageChange(room, { ...changeScope, mode: 'delete', message, text: '', members: membersRef.current, dm: !!dm }));
      setDeleteAsk(null);
      haptic('ok');
    } catch (e) {
      if (e?.code === 'message_changed' && e.current) applyMessageUpdate(e.current); // 대화에도 바뀐 글을
      throw e;
    } finally {
      changingMessage.current = false;
    }
  };
  const [reactors, setReactors] = useState(null); // 반응 칩을 길게 눌러 연 반응한 사람 목록 { emoji, users }
  // 메시지 시트 = Mac 메시지 메뉴와 같은 목록(@app/lib/msgActions.js, U-104): 이름·순서·아이콘이 같고, 5분 지난 수정은 숨겨요(D8)
  const msgItems = (m) => {
    if (!m || m.deleted || m.locked) return [];
    const { list: items } = messageActions({
      canPost: canWrite, inThread: !!threadId, pinned: pinnedIds.has(m.id), bookmarks: !!room.bookmarks, bookmarked: !!room.bookmarks?.has(roomId, m.id),
      pickable: pickable(m), canEdit: mayEditOwnMessage(m, changeScope),
      canDelete: mayChangeOwnMessage(m, changeScope), askBot: canAskBot && !m.concealed && m.kind !== 'system', canReport: mayReportMessage(m, me), platform: 'phone',
    });
    // 이 글에 맞지 않는 항목은 빼요(전에 폰 시트가 보이지 않던 경우 그대로): 스레드 답글엔 스레드, 답장할 수 없는 글엔 인용 답장, 보내는 중인 글엔 공지
    const out = items.filter((x) => !(x.id === 'thread' && m.threadId) && !(x.id === 'reply' && !replyable(m)) && !(x.id === 'pin' && !Number.isSafeInteger(m.id)));
    return out.map((x, i) => (i === 0 && x.sep ? { ...x, sep: false } : x));
  };
  const runMessageAction = async (m, id) => {
    if (id === 'edit' || id === 'delete') { chooseMessageChange(id); return; }
    if (id === 'report') { setReport(messageReport(m, roomId)); setMenuId(null); return; }
    if (id === 'bookmark') { void toggleBookmark(m); return; }
    setMenuId(null);
    if (id === 'react') setMoreReact(m);
    else if (id === 'thread') onThread(m.id);
    else if (id === 'reply') reply(m);
    else if (id === 'askBot') askBot(m);
    else if (id === 'pin') { if (pinnedIds.has(m.id)) askUnpin(m.id); else void pin(m, true); }
    else if (id === 'pick') { const next = startPick(m); if (next) setPick(next); }
    else if (id === 'copy') { const ok = await copyText(activityPlainText(messageText(m, t), t)); toast(ok ? t('ai.task.copied') : t('chat.msg.copyFailed'), ok ? '' : 'bad'); }
  };
  const changeOwnMessage = async (text, message = messageChange?.message) => { // message: 고치는 동안 바뀌었으면 그 지금 판(MobileMessageEdit)
    if (!messageChange || changingMessage.current) return;
    changingMessage.current = true;
    const putBack = takeEdit(editKey);
    try {
      applyMessageUpdate(await submitOwnMessageChange(room, {
        ...changeScope, ...messageChange, message, text, members: membersRef.current, dm: !!dm, placed,
      }));
      setMessageChange(null);
    } catch (e) {
      putBack();
      if (e?.code !== 'consent_declined') throw e; // 봇에게 보내지 않기로 했어요: 고치던 글은 그대로
    } finally {
      changingMessage.current = false;
    }
  };
  // 답장(인용): 메뉴의 "답장(인용)"과 글을 왼쪽으로 민 것이 같이 씁니다. 입력칸은 답장 대상이 생기면 스스로 포커스를 받습니다.
  // 답한 사람·봇을 입력칸 앞에 @로 넣어요(Mac 과 같음, roomDraft.js replyMentionPatch). 스레드를 열 때는 넣지 않아요(2026-12-14 소유자 결정).
  const snapDm = !!snap?.room?.dm;
  const reply = useCallback((x) => draft.edit({ replyTo: x, askTo: null, ...replyMentionPatch(draft.snapshot(), x, membersRef.current, me.id, { dm: snapDm }) }), [draft, snapDm, me.id]);
  // [봇에게 묻기](Mac 과 같음, docs/features.md "봇"): 그 메시지를 인용하고 입력칸 앞에 "@내 봇"을 넣어요.
  // 방 본문은 인용 답장으로 걸고, 스레드는 인용 답장이 없어 인용 블록("> ")을 입력칸 앞에 넣어요. 내 봇이 쉬고 있으면(플랫폼 없음) 보이지 않아요.
  const meRow = members.find((x) => x.userId === me.id);
  const canAskBot = canWrite && !!meRow?.ai && meRow.ai !== 'none';
  // 스레드의 인용 블록은 내 글이 되어 그대로 보내지므로, 쓴 사람이 봇에게 보내기를 허용한 글만 옮겨 넣어요(Mac ThreadPanel 과 같음). 아니면 @내 봇 만 넣고 입력칸 위에 알려요. 확인하지 못했으면 넣지 않고 알려요
  const [heldAsk, setHeldAsk] = useState({ n: 0, note: '' });
  const askBot = async (m) => {
    const held = threadId ? await quoteHeld(roomApi, roomId, meRow.ai, sharersOf(m), me.id) : null;
    if (threadId && !visible.current) return;
    if (threadId && held === null) { haptic('bad'); toast(t('composer.consent.failed'), 'bad'); return; }
    const quote = held === false ? askBotQuote(authorOf(m, people.get(m.authorId)), activityPlainText(String(m.body || ''))) : '';
    setHeldAsk(({ n }) => ({ n: held ? Math.abs(n) + 1 : -Math.abs(n), note: held || '' }));
    draft.edit(askBotPatch(draft.snapshot(), meRow, m, { quote, reply: !threadId && replyable(m) }));
  };
  const openThread = useCallback((x) => onThread(x.id), [onThread]);
  // [직접 답하기]: 방에서는 그 질문의 스레드를 답하는 상태로 열고, 스레드 안(질문이 이 스레드의 원글)에서는 아래 입력칸에 바로 초점을 줘요.
  const [focusTick, setFocusTick] = useState(answering ? 1 : 0);
  const answer = useCallback((x) => {
    if (threadId && String(x.id) === String(threadId)) setFocusTick((n) => n + 1);
    else onThread(x.id, { answering: true });
  }, [onThread, threadId]);
  // 글 줄(memo 한 Message)에 넘기는 처리 함수는 늘 같은 정체로: 그릴 때마다 새 함수면 글 줄 전부가 다시 그려져요.
  const reactStable = useStableCallback(react);
  const openFileStable = useStableCallback(openFile);
  const decideStable = useStableCallback(decide);
  const ticketStable = useStableCallback(ticket);
  const quickDecideStable = useStableCallback(quickDecide);
  // 협의 질문(선택지)의 답: 서버가 받는 사람·이미 답함·바뀐 글(expectedRev)을 다시 보고, 판정으로 남겨요(Mac 과 같은 길)
  const consultStable = useStableCallback(async (m, choice, note) => {
    try { await room.api('POST', `/api/rooms/${roomId}/consults/${m.id}/answer`, { choice, note, expectedRev: m.bodyRev }); } finally { onTurnChanged(); }
  });
  // 판정할 사람이 스레드에 답글만 쓰고 아직 판정하지 않았으면(답글만으로는 판정이 끝나지 않음) 입력칸 위에 한 줄로 알리고, 누르면 채널의 판정 카드로 가요(Mac ThreadPanel 과 같음).
  // 내가 직접 쓴 답글에서 생긴 요청만(내 차례 목록의 direct, 내 AI 초안에서 생긴 요청에는 띄우지 않음).
  const openRequestId = threadId && onOpenRequest && canWrite && snap?.root && quickDecisionFor(snap.root, me.id)
    ? directOpenRequestId(snap.root.questionDecisions, turn.list?.decisions, me.id)
    : null;
  const closeStable = useStableCallback(closeQuestion);
  const jumpStable = useStableCallback(jump);
  const reviewDecision = useStableCallback((id) => onAskAi?.(id));
  // 판정 카드의 [다시 조사 요청](Mac 과 같은 길): 메모를 붙여 Mac 의 작업 공간 에이전트가 답을 다시 써요(채널에 요청 줄이 남음)
  const redraft = useStableCallback((m, note) => room.remote.room.redraft(roomId, m.id, m.meta.questionId, note));
  const canRedraft = useMacFlag(room.remote, 'redraft'); // [다시 조사 요청]을 아는 Mac 에서만(옛 Mac 은 메모를 적은 뒤에야 실패해요)
  // 봇 답의 참고 자료 파일 칩: 이 채널의 참고 폴더에서 Mac 으로 받아 열어요(Mac Sources 와 같음, file.read 를 아는 Mac 에서만)
  const filesOn = useMacFlag(room.remote, 'files');
  const fileScope = useMemo(() => ({ kind: 'room', roomId }), [roomId]);
  const showReactors = useCallback((msg, r) => setReactors({ emoji: r.emoji, users: r.users }), []);

  const waiting = snap?.keyState === 'waiting';
  // 열쇠를 기다리는 방: 누가 접속하면 열리는지 입력칸 위에 알려요(Mac 의 대화방 안내와 같은 자리·같은 글).
  // 열쇠가 있는 방에서는 내가 만든 대화를 아직 못 여는 구성원이 있는지만 봐요(본인 확인을 하지 않은 사람에게만 옴. 잠깐이면 알리지 않음).
  const [keyWait, setKeyWait] = useState(null);
  const [keyNote, setKeyNote] = useState(() => room.keyNote?.(roomId) || '');
  useEffect(() => {
    const read = () => setKeyNote(room.keyNote?.(roomId) || '');
    read();
    room.on('keys', read);
    return () => room.off('keys', read);
  }, [room, roomId]);
  useEffect(() => { setKeyWait(null); }, [room, roomId, waiting]);
  useEffect(() => {
    if (!waiting && !keyNote) { setKeyWait(null); return undefined; }
    let alive = true, timer = 0;
    Promise.resolve(room.keyWaiting?.(roomId)).then((w) => {
      if (!alive) return;
      const left = waiting ? 0 : unopenedIn(w);
      if (left > 0) timer = setTimeout(() => setKeyWait(w), left);
      else setKeyWait(left < 0 ? null : w || null);
    }).catch(() => {});
    return () => { alive = false; clearTimeout(timer); };
  }, [room, roomId, waiting, keyNote]); // keyNote: 이 화면에서 본인 확인을 마치면 새 로그인으로 이어지고 까닭도 바뀌니 다시 읽어요
  // 입력칸의 내 봇 칩(Mac 채널 입력칸의 BotChip 과 같은 자리·같은 말): 누르면 내 봇 시트(BotSetup.jsx)에서 플랫폼·모델·추론 강도·기억을 한곳에서 골라요.
  // 서비스 봇 줄·옛 서버(내 줄에 aiPinned 가 없음)·스레드에는 없어요. 보관한 곳은 시트에서 까닭을 알려요.
  const showBotChip = !threadId && !!meRow && !meRow.bot && 'aiPinned' in meRow;
  // 칩의 "모델 · 추론 강도"와 시트가 함께 쓰는 이 방 봇의 값(켜진 Mac 의 botOptions)
  const macAis = useMacAis(room);
  const botAi = meRow?.ai || 'none';
  const botOpts = useBotOptions(room, roomId, botAi, showBotChip && botAi !== 'none' && !snap?.room?.archived && Array.isArray(macAis), toast);
  // 내 봇 시트에서 바꾼 뒤 방 머리(구성원 줄·방 줄)를 다시 읽어요(서버 알림이 늦거나 오지 않아도 칩·시트가 새 값을 보이게).
  const refreshHead = async () => {
    try {
      const out = await room.api('GET', `/api/rooms/${roomId}?limit=1&members=lite`);
      if (out?.members) setSnap((s) => (s?.room?.id === roomId && !s.root ? { ...s, room: out.room ? shownRoom({ ...s.room, ...out.room }, tNow) : s.room, members: out.members, membersLite: out.membersLite, membersTotal: out.membersTotal } : s));
    } catch { /* 다음 알림·다시 열기에서 맞춰요 */ }
  };
  const lead = !threadId && snap?.room;
  const archived = !!snap?.room?.archived;
  // ---------- 방 머리 ⋯(U-096): 방 안에서 달리 닿지 않는 방 동작(Mac 머리 ⋯ 와 같은 목록, roomActions surface 'header') 위에 '이 화면' 묶음(방 안 찾기·작업 공간).
  // 채널 정보·파일·내 역할은 제목(방 정보 시트) 안, 내 봇은 봇 칩에서.
  const actions = useRoomActions({ c: app || { user: me } });
  const joined = snap?.me?.userId === me.id;
  const listRow = app?.rooms?.find((r) => r.id === roomId) || null;
  const missed = useMissed({ room, roomId, userId: me.id, archived, lastId: listRow?.last?.id || 0, toast, onOpen: !threadId && snap && !dm && onAskAi ? () => onAskAi() : null });
  missedRead.current = threadId ? null : missed.read;
  const menuRow = lead && app ? { ...(listRow || {}), ...snap.room, id: roomId, joined, unread: listRow?.unread || 0, favorite: snap.room.favorite ?? listRow?.favorite, muted: snap.room.muted ?? listRow?.muted } : null;
  const openSearch = () => setSearchOpen(true);
  const openDetails = () => setDetailsOpen(true);
  const openRoomMenu = () => {
    haptic('tap');
    actions.openMenu(menuRow, {
      folded: [
        joined ? { label: t('mobile.search.inRoom'), icon: <Icon.Search size={20} />, run: openSearch } : null,
        !dm && onAskAi ? { label: t('chat.approval.workArea'), icon: <Icon.Bot size={20} />, run: () => onAskAi() } : null,
      ],
      handlers: {
        invite: () => { setInviteFirst(true); openDetails(); },
        ...(onSettings ? { roomSettings: onSettings } : {}),
      },
    });
  };
  // 보관한 채널(U-097): Mac 과 같은 '보관한 채널 · 읽기 전용' 줄, 보관할 수 있는 사람에게 [보관 해제](확인을 거쳐요), 입력칸은 숨겨요
  const canUnarchive = !!menuRow && archived && joined && !dm && canArchiveRoom(menuRow, app?.user || me);
  // ---------- 안내 띠의 [다시 시도]로 다시 읽기(끌어서 읽는 동작은 없음: 새 글은 저절로 와요). 지난 기록을 보는 중이면 그 자리 주변을.
  const pullRoom = useCallback(async () => {
    if (accessLost.current) return;
    const latest = !newer.current;
    await load(latest, latest ? null : placeNow(), true);
  }, [load, draft]);
  const pull = usePull(pullRoom, { edge: 'bottom' });
  // 방을 못 읽었을 때: 보일 글이 하나도 없으면 화면 가운데에서 말해요(아래 LoadFail). 읽어 둔 글이 있으면 그대로 두고 글 아래 한 줄로 알려요.
  const again = () => load(false, null, true).catch(setProblem); // 다시 읽는 동안 실패 글을 지우지 않아요(뼈대로 갔다가 다시 돌아오며 튀지 않게)
  // 입력칸 위 상태 줄(@app/lib/statusLine.js, Mac Room StatusLine 과 같은 규칙): 봇끼리 대화 · 봇 답변 대기/준비 중을 " · " 로 이은 한 줄.
  // 봇 연결 대기(봇 주인이 꺼져 있음)는 오래 남는 안내라 글 아래 봇 줄(BotLines)에 그대로 둬요.
  // 지난 기록 창(hasNewer)에서도 모아요: 글 아래 봇 줄은 늘 진행 중 상태를 상태 줄에 맡기므로(Message liveInStatus), 여기서 빼면 아무 데도 안 보여요(Mac 과 같음).
  const chains = !threadId ? activeChains(shown) : [];
  const botMember = (id) => people.get(id);
  const botOffline = (p) => !p || p.disabled || !['online', 'busy'].includes(p.aiMentionStatus);
  const liveCalls = !threadId ? liveBotCalls(shown, botMember, botOffline) : [];
  const stopCalls = !threadId ? stoppableCalls(shown, botMember, botOffline, { meId: me?.id, features: me?.features }) : [];
  // say: 화면 읽기 프로그램에 알릴 글(숨은 요약). 답변 대기/준비처럼 자주 바뀌는 부분은 빼고 어떤 일이 진행 중인지만 적어요.
  const statusItems = [
    ...(chains.length ? [{ text: t('bots.core.chainLive'), say: t('bots.core.chainLive') }] : []),
    ...liveCalls.map((c) => {
      const bot = c.member ? botNameOf(c.member, t) : t('chat.msg.bot');
      return { text: t('chat.room.botCallLive', { bot, state: c.state === 'pending' ? t('chat.msg.waitingReply') : botCallStateText(c.state, { owner: c.member, mine: c.id === me?.id, web: onWeb(webNow, c.id, c.messageId) }, t) }),
        say: t('chat.room.botCallLive', { bot, state: t('chat.msg.waitingReply') }) };
    }),
  ];
  const statusLineText = statusText(statusItems);
  const statusSay = statusSummary(statusItems, list);

  // ---------- 공지(고정된 글, Mac Room 의 NoticeBar·머리 칩과 같은 규칙: @app/lib/notice.js)
  // 머리 아래 칩 줄의 [공지]를 누르면 공지 시트(전체 내용·다른 공지·[메시지로 이동]·[나만 접기]·[모두에게서 내리기]). 아직 숨기지 않은 새 공지는 칩에 점.
  const notices = useMemo(() => (threadId ? [] : noticeList(snap?.pins)), [snap?.pins, threadId]);
  const noticeScope = `room:${roomId}`;
  const [foldedNotice, setFoldedNotice] = useState(() => loadFolded(noticeScope));
  useEffect(() => { setFoldedNotice(loadFolded(noticeScope)); }, [noticeScope]);
  const noticeChip = noticeChipFor(notices, foldedNotice);
  const [noticeOpen, setNoticeOpen] = useState(false);
  const [noticeSel, setNoticeSel] = useState(null);
  const noticeCur = pickNotice(notices, noticeSel);
  const pinnedIds = useMemo(() => new Set((snap?.pins || []).map((p) => p.messageId)), [snap?.pins]);
  // [나만 접기]는 내 화면에서만 줄을 걷고(새 공지가 올라오면 다시 보임) 바로 되돌릴 수 있어요. 나중에는 정보 화면의 공지에서 열어 [공지 다시 보이기]를 눌러요(Mac 은 머리의 작은 공지 칩).
  const foldNotice = (on = true) => { const id = on ? notices[0]?.messageId ?? null : null; saveFolded(noticeScope, id); setFoldedNotice(id); setNoticeOpen(false); if (on) toast(t('mobile.room.noticeHidden'), 'info', { ms: 5000, action: { label: t('mobile.chats.undoArchive'), onClick: () => foldNotice(false) } }); };
  // 닫을 때 한 줄은 남겨요(내려가는 시트의 글이 먼저 사라지지 않게)
  const askUnpin = (id) => { const pins = noticeList(snap?.pins); setUnpinAsk({ id, line: pins.length > 1 ? noticeLine(pins.find((p) => p.messageId === id)) : '' }); };
  const endUnpin = () => setUnpinAsk((a) => ({ ...a, id: null }));
  // 공지로 올리기·내리기(Mac 과 같은 요청·같은 알림)
  const pin = async (m, on) => {
    try {
      const out = await room.api('POST', `/api/rooms/${roomId}/messages/${m.id}/pin`, { on });
      if (Array.isArray(out?.pins)) setSnap((s) => (s && !s.root ? { ...s, pins: out.pins } : s));
      haptic('ok');
    } catch (e) { toast(errorText(e), 'bad'); }
  };

  // ---------- 진행 단계(Mac 머리의 단계 칩 메뉴와 같은 항목): 단계 보기 · 봇 지침 보기 · 진행 단계 바꾸기(PATCH stage)
  const stageRoom = lead && !dm && snap.room.kind === 'feature' ? snap.room : null;
  const stageNow = stageRoom ? stageOf(stageRoom) : null;
  const stageAt = stageRoom ? Math.max(0, roomStages(stageRoom).findIndex((s) => s.id === stageRoom.stage)) : 0; // 머리·시트의 번호는 새 채널 화면의 단계 목록처럼 1·2·3
  const stageName = stageNow ? t('mobile.room.stageSub', { n: stageAt + 1, name: stageLabelOf(stageNow, t) }) : '';
  const stageAsk = stageRoom ? stageAssignmentView({ ...snap, members }, stageNow, app?.user || me, t) : null; // 나에게 온 담당 부탁(정보의 '진행 단계' 줄에 한 줄로)
  // 머리 둘째 줄(B5): 구성원 수 · 지금 진행 단계. 제목을 누르면 채널 정보, 단계 보기·바꾸기는 정보 안 '진행 단계' 줄에서.
  // 방을 받기 전에도 두 줄을 채워요: 채널 목록이 아는 이름·공개 범위·구성원 수를 먼저 쓰고, 모르면 빈 줄(머리가 커지며 대화를 밀지 않게, 2026-12-22 QA MO-11).
  const headInfo = snap?.room || { title, visibility: listRow?.visibility, dm: listRow?.dm };
  const memberN = !snap ? listRow?.memberCount : roster.lite ? roster.total : snap.members?.length || 0;
  const sub = (threadId ? snap?.room?.title || titleHint : headInfo.dm || dmHint ? t('nav.lists.dm') : [memberN == null ? '' : t('room.members.head', { n: memberN }), stageName].filter(Boolean).join(' · ')) || '\u00a0';
  const [stageOpen, setStageOpen] = useState(false);
  const [stageTask, setStageTask] = useState(null); // 글의 [할 일 상세 보기]로 열 할 일 { id }(열 때마다 새 값)
  const openTask = useStableCallback((id) => { setStageTask({ id }); setStageOpen(true); });
  const [guideOpen, setGuideOpen] = useState(false);
  // 단계 담당자 지목 알림으로 열었으면(openStage) 채널을 받아 온 뒤 진행 단계 시트를 한 번 띄워요(담당자 수락·거절 자리, Mac 은 진행 현황).
  const inviteAsked = useRef(false); // 시작 목록의 [동료 초대]로 열었으면 채널을 받아 온 뒤 초대 시트를 한 번 띄워요
  useEffect(() => { if (openInvite && lead && !inviteAsked.current) { inviteAsked.current = true; if (joined && !archived) { setInviteFirst(true); setDetailsOpen(true); } } }, [openInvite, !!lead]); // 초대할 수 없는 채널(참여하지 않음·보관함)이면 채널만 열어요
  const stageAsked = useRef(false);
  useEffect(() => { if (openStage && stageRoom && !stageAsked.current) { stageAsked.current = true; setStageOpen(true); } }, [openStage, stageRoom]);
  // next: 다음 단계로 넘기기(담당자만)면 { nominee: 다음 담당자나 null, open: 물음에 보인 남은 할 일 수 }, 그 밖의 단계로 바꾸기면 null.
  // 남은 할 일을 보고 누른 때만 그대로 넘겨요. → true(됨) | false | { open }(그사이 남은 할 일이 생겨서 다시 물어야 함)
  const changeStage = async (id, next = null) => {
    try {
      const { room: now } = next
        ? await room.api('POST', `/api/rooms/${roomId}/stage/advance`, { from: stageNow.id, force: next.open > 0, ...(next.nominee ? { next: next.nominee } : {}) })
        : await room.api('PATCH', `/api/rooms/${roomId}`, { stage: id });
      if (now?.id === roomId) setSnap((s) => (s?.room?.id === roomId && !s.root ? { ...s, room: { ...s.room, ...now } } : s));
      haptic('ok');
      return true;
    } catch (e) {
      void refreshStage();
      const again = next && advanceFailure(e, { force: next.open > 0 }).reask;
      if (again) { haptic('bad'); return { open: again }; }
      toast(errorText(e), 'bad');
      return false;
    }
  };
  // 단계·할 일을 다시 읽기: 바꾸려던 것이 그사이 달라졌을 때(다른 사람이 먼저 바꿈)
  const refreshStage = async () => {
    const [head, list] = await Promise.allSettled([refreshHead(), room.api('GET', `/api/rooms/${roomId}/tasks`)]);
    if (Array.isArray(list.value?.tasks)) setSnap((s) => (s?.room?.id === roomId && !s.root ? { ...s, tasks: list.value.tasks } : s));
    return head;
  };
  const patchHere = (more) => setSnap((s) => (s?.room?.id === roomId && !s.root ? { ...s, ...more } : s));

  // ---------- 메시지 선택(Mac 고르기 모드, @app/lib/pick.js): 글을 눌러 고르고 아래 줄에서 [복사]. 고르는 동안 입력칸은 숨기기만 해요(쓰던 글이 남게).
  const [pick, setPick] = useState(null);
  useEffect(() => { if (pick) { const next = prunePick(pick, byId); if (next !== pick) setPick(next); } }, [byId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setPick(null); }, [roomId, threadId]);
  holding.current = !!(pick || messageChange || shot || menuId);
  const picked = useMemo(() => (pick ? pickedQuotes(pick.ids, byId) : []), [pick, byId]);
  const togglePicked = (m) => { haptic('select'); setPick((cur) => togglePick(cur, m, shown, byId)); };
  // [사람에게 질문](Mac 고르기 줄과 같은 자리·같은 이름, U-104): 고른 글을 인용 블록으로 입력칸 앞에 넣고 질문 모드를 켜요.
  // 물을 사람이 없거나 쓸 수 없는 곳이면 흐리게 두고 까닭 한 줄(Mac askBlock 과 같은 말)
  const [askReq, setAskReq] = useState(0);
  const askNobody = !askableMembers(members.filter((x) => x.userId !== me.id && x.name && !x.disabled)).length;
  const askBlock = !canWrite ? t('chat.room.cantPost', { where: thisRoom(snap?.room || {}, '에는', t), dm: !!dm }) : askNobody ? t('chat.room.noOneToAsk') : ''; // hangul-ok: josa arg of the core helper
  const askPicked = () => {
    if (!picked.length || askBlock) return;
    const quote = picked.map((q) => askBotQuote(authorLabelIn({ authorId: q.authorId, authorName: q.author, authorIsAi: q.ai, svcName: q.svcName }, people, t), q.text)).join('');
    const cur = draft.snapshot();
    draft.edit({ text: `${quote}${cur.text || ''}`, aiPicks: (cur.aiPicks || []).map((x) => ({ ...x, start: x.start + quote.length, end: x.end + quote.length })), replyTo: null });
    haptic('tap');
    setPick(null);
    setAskReq((n) => n + 1);
  };
  const copyPicked = async () => {
    const ok = await copyText(quotesText(picked, people));
    toast(ok ? t('chat.room.copied', { n: picked.length }) : t('chat.room.copyFailed'), ok ? '' : 'bad');
    if (ok) setPick(null);
  };

  // 스크롤 단추나 메뉴만 바뀌면 같은 글의 날짜·묶음·시각을 다시 계산하지 않아요.
  const { rows, runs } = useMemo(() => {
    const rows = lockRuns(rendered, unreadAt || null);
    const lines = [];
    let day;
    for (const [i, row] of rows.entries()) {
      if (row.ids) { lines.push(null); continue; }
      const { m, unread } = row;
      const nextDay = dayKey(m.createdAt);
      row.newDay = day !== nextDay;
      day = nextDay;
      if (row.newDay || unread) lines.push(null);
      lines.push(m);
      row.cont = !row.newDay && !unread && continues(rows[i - 1]?.m, m);
      row.stamp = stampOf(m, rows[i + 1]?.m);
    }
    return { rows, runs: settingRuns(lines) };
  }, [rendered, unreadAt]);
  // 스레드 원글 아래 "답글 n개". 아직 답글이 없으면 줄을 두지 않아요
  const replyCount = threadId ? Math.max(messages.filter((x) => !isGone(x) && !x.concealed).length, hasMore || hasNewer ? snap?.root?.thread?.count || 0 : 0) : 0;
  return (
    <MacFiles remote={room.remote} scope={fileScope} toast={toast} on={filesOn} links={false}>
    <div ref={screenRef} className="screen room-screen" inert={active && searchOpen ? true : undefined}>
      <Header
        wide={archived && lead}
        title={threadId ? title : <RoomDetailsButton info={headInfo} sub={sub} open={detailsOpen} waiting={!lead} onClick={() => setDetailsOpen(true)} />}
        sub={threadId ? sub : null}
        onBack={onBack}
        right={<>
          {archived && lead ? <span className="room-archived-chip">{t('chat.room.archived')}</span> : null}
          {/* 방 머리는 제목(누르면 정보) + 사용 한도 고리 + ⋯ 하나(B5·D-38): 방 안 찾기·작업 공간은 ⋯ 맨 위 '이 화면'. 스레드의 찾기도 ⋯ 안에 */}
          {joined ? <TabUsage room={room} active={active} /> : null}
          {menuRow ? <IconButton icon="More" label={t('chat.room.more')} className="head-more" onClick={openRoomMenu} />
            : <HeadMenu title={typeof title === 'string' ? title : ''} items={[
              joined ? { id: 'find', icon: 'Search', label: threadId ? 'mobile.search.inThread' : 'mobile.search.inRoom', run: openSearch } : null,
              onShowRoom ? { id: 'room', icon: 'Chat', label: 'mobile.shelf.toMessage', run: onShowRoom } : null,
              lead && !dm && onAskAi ? { id: 'work', icon: 'Bot', label: 'chat.approval.workArea', run: () => onAskAi() } : null,
            ]} />}
        </>}
      />
      {showBotChip ? <BotSetupSheet open={active && botOpen} onClose={() => setBotOpen(false)} room={room} roomId={roomId} info={snap.room} mine={meRow} botPlatform={botPlatform} options={botOpts}
        onMemory={onMemory} onChanged={refreshHead} toast={toast} /> : null}
      {lead ? <RoomDetails key={roomId} room={room} roomId={roomId} userId={me.id} snapshot={snap}
        open={detailsOpen} active={active} startInvite={inviteFirst} onClose={() => { setDetailsOpen(false); setInviteFirst(false); }} onProfile={onProfile} messages={shown} loaded={loaded} toast={toast} onBookmarks={onBookmarks} onLeft={onLeft}
        onSettings={onSettings} onThread={(id) => onThread(id)} stage={stageNow ? { name: stageName, ask: stageAsk?.mine ? stageAsk.status : '', open: () => setStageOpen(true) } : null}
        hasMore={hasMore} gap={hasNewer} pins={{ list: notices, onShow: noticeChip && !noticeChip.unseen ? () => foldNotice(false) : null }} onGuide={stageRoom?.aiGuide || stageRoom?.aiGuideLocked ? () => setGuideOpen(true) : null}
        muted={menuRow?.muted ?? null} onMuted={() => void app?.refreshAll?.()}
        onJump={id => { void jump(id, null, true); }} /> : null}
      {/* 머리 아래 공지 칩(Mac 머리글의 공지 칩): 공지가 있으면 [공지](숨기지 않은 새 공지는 점). 진행 단계는 머리 둘째 줄과 정보 화면으로 옮겼어요(B5). */}
      {noticeChip?.unseen ? (
        <div className="room-chips">
          {noticeChip ? (
            <button type="button" className="btn sm room-chip notice-chip" aria-haspopup="dialog" aria-label={t('chat.room.showNotice')} onClick={() => { haptic('tap'); setNoticeSel(null); setNoticeOpen(true); }}>
              <Icon.Megaphone size={14} /><span className="room-chip-text">{t('chat.room.notice')}</span>
              <span className="room-chip-line">{noticeLine(notices[0])}</span>
              {noticeChip.unseen ? <i className="new-dot" aria-hidden="true" /> : null}
            </button>
          ) : null}
        </div>
      ) : null}
      {missed.chip}
      <div className={`msg-area${pick ? ' picking' : ''}`}>
        <div className="scroll messages" ref={scroller} onScroll={onScroll} {...pull.bind}>
          {/* 못 읽었을 때: 화면 가운데 한 번만(끊겨 있으면 단추 없이 "연결되면 보여 드려요"). 아래로 당겨도 다시 읽어요. */}
          {!snap && problem ? (typeof problem === 'string' ? <LoadFail error={{ denied: true }} text={problem} /> : <ErrorState error={problem} onRetry={again} />) : null}
          {!snap && !problem ? <Skeleton rows={7} kind="messages" label={t('mobile.room.loadingMsgs')} /> : null}
          {hasMore ? <div className="older" aria-live="polite"><LoadingLine active={older} text={t('chat.room.loadingOlder')} /></div> : null}
          {snap && !hasMore && !threadId && !rendered.length ? (
            <RoomIntro roomId={roomId} title={dm ? snap.room.title : title} dm={dm} description={snap.room.description}
              hidden={!!snap.me && hiddenHistory({ messages: all, me: snap.me }, listRow)}
              onWrite={canWrite ? (e) => e.currentTarget.closest('.screen')?.querySelector('.composer textarea')?.focus() : null}
              onInvite={!dm && lead ? () => { setInviteFirst(true); setDetailsOpen(true); } : null} />
          ) : null}
          {snap && shown.length > 0 && !hasMore && !threadId && snap.room.description ? <p className="room-context">{snap.room.description}</p> : null}
          {rows.map((row, i) => {
            if (row.ids) return (
              <React.Fragment key={row.key}>
                {row.unread ? <div className="unread-line" role="separator"><span>{t('mobile.room.newMessages')}</span></div> : null}
                <LockedRun run={row} closed={waiting} more={hasMore && i === 0} className="day" markOf={(id) => ({ id: `m-${id}` })} />
              </React.Fragment>
            );
            const { m, unread } = row;
            if (inBlockedRun(blocked, m.id)) return null; // 이어진 차단한 글은 맨 앞 한 줄로 모아요
            const prev = rows[i - 1]?.m; // 바로 위 줄이 열리지 않은 글의 묶음이면 이어 쓴 글로 보지 않아요
            const { newDay } = row;
            const runId = m.id != null ? runs.inside.get(m.id) : undefined; // 이어서 바꾼 채널 설정은 한 줄로 묶고 누르면 펼쳐요(DM-131)
            const runOpen = runId !== undefined && openRuns.includes(runId);
            if (runId !== undefined && !runOpen && m.id !== runId) return null;
            const node = (
              <Message
                m={m} room={room} roomId={roomId} place={roomKind(snap?.room || dmKnown.current)} channel={snap?.room?.title || ''} canPublishActivity={canWrite && !snap?.room?.dm} canPost={canWrite} toast={toast} active={active} me={me} names={fromThread(m) ? threadNames : names} byId={byId} people={people} letters={letters} inThread={!!threadId}
                cont={row.cont} root={!!threadId && !!snap?.root && i === 0}
                afterDraft={!newDay && !unread && !!prev && m.meta?.draftId != null && prev.id === m.meta.draftId}
                replyAbove={!!prev && m.meta?.replyTo === prev.id}
                stamp={row.stamp}
                openedAt={openedAt.current}
                mine={MINE[(turn.questions.has(m.id) ? 2 : 0) + (turn.decisions.has(m.id) ? 1 : 0)]}
                remembered={m.authorIsAi && m.authorId === me.id ? remembered.get(m.id) || null : null} onForget={forgetLine}
                onMenu={onMenu} onReply={threadId ? null : reply} onThread={openThread} onReact={reactStable} onFile={openFileStable}
                onReviewDecision={onAskAi && !dm ? reviewDecision : null} onDecide={decideStable} onQuickDecide={canWrite ? quickDecideStable : null} onConsult={canWrite ? consultStable : null} onAnswer={answer} onClose={closeStable} onJump={jumpStable} onProfile={onProfile ? showProfile : null}
                asks={asks.get(m.id) || null} askActs={askActs} consultOpinion={marks?.opinions?.get(m.id) || null} consultReasking={!!marks?.reasks?.has(m.id)} onRetry={retry} onDiscard={discard} onReactors={showReactors} blockedN={blocked.get(m.id)} onSvcBot={onSvcBot && svcOn(room) ? openSvcBot : null}
                svcPhoto={m.meta?.svcBot ? placed.find((b) => b.id === m.meta.svcBot.id)?.photoV || 0 : 0}
                decisionPost={m.kind === 'decision_request' ? decisionPosts.get(m.id) || null : null}
                taskIds={stageRoom && !threadId ? resultTaskIds : null} onOpenTask={stageRoom && !threadId ? openTask : null}
                onTicket={joined ? ticketStable : null} hasAi={!!onAskAi && !dm} onRedraft={onAskAi && !dm && canWrite && canRedraft ? redraft : null}
              />
            );
            // 날짜 줄은 가는 선 + 가운데 글자, 새 메시지 줄은 강조색 선 + 오른쪽 '새 메시지'(room.css).
            // 이어 쓴 글은 머리(아바타·이름·시각)를 생략하고, 바로 위 글에 답한 글은 답장 머리를 생략합니다.
            return (
              <React.Fragment key={m.cid || m.id}>
                {newDay ? <div className="day" role="separator"><span>{dayLabel(m.createdAt)}</span></div> : null}
                {unread ? <div className="unread-line" role="separator"><span>{t('mobile.room.newMessages')}</span></div> : null}
                {/* 고르는 동안: 글 줄 전체가 고르기 단추(왼쪽 동그라미), 글 안 단추는 누르지 않아요(room.css .pick-wrap) */}
                {runId !== undefined && m.id === runId ? <SettingsRun run={runs.heads.get(runId)} open={runOpen} onToggle={() => setOpenRuns((cur) => (cur.includes(runId) ? cur.filter((x) => x !== runId) : [...cur, runId]))} /> : null}
                {runId !== undefined && !runOpen ? null : pick && !threadId ? (
                  <div className={`pick-wrap${pick.ids.includes(m.id) ? ' on' : ''}${pickable(m) ? '' : ' off'}`}>
                    {pickable(m) ? (
                      <button type="button" className="pick-row" aria-pressed={pick.ids.includes(m.id)} aria-label={`${authorOf(m, people.get(m.authorId), t)}: ${plainPreview(messageText(m, t)).slice(0, 80)}`} onClick={() => togglePicked(m)}>
                        <span className="pick-mark" aria-hidden="true">{pick.ids.includes(m.id) ? <Icon.Check size={14} sw={2.4} /> : null}</span>
                      </button>
                    ) : null}
                    {node}
                  </div>
                ) : node}
                {threadId && i === 0 && replyCount > 0 ? <div className="thread-sep" role="separator"><span>{t('chat.msg.repliesN', { n: replyCount })}</span></div> : null}
              </React.Fragment>
            );
          })}
          {hasNewer ? <button type="button" className="history-latest link-btn" onClick={() => goLatest()}>{t('mobile.room.toLatest')} <Icon.Down size={15} /></button> : null}
          {snap && problem ? <FailRow later error={typeof problem === 'string' ? { denied: true } : problem} text={typeof problem === 'string' ? problem : undefined} onRetry={again} /> : null}
          {pull.indicator}
        </div>
        {goingWait ? <div className="room-wait"><Spinner small label={t('common.loading')} /></div> : null}
        {below ? (
          <button ref={fades} type="button" className={`to-bottom${below > 0 ? ' has-new' : ''}`} onClick={toBottom} aria-label={below > 0 ? t('mobile.room.toBottomNew', { n: below }) : t('mobile.room.toBottom')}>
            <Icon.Down size={18} />{below > 0 ? <span>{t('mobile.room.newBelow', { n: below })}</span> : null}
          </button>
        ) : null}
      </div>
      {archived ? (
        <div className="room-archived-note" role="status">
          <b>{t('chat.room.archivedNote')}</b>
          {canUnarchive ? <button type="button" className="btn sm" onClick={() => { haptic('tap'); actions.run(menuRow, 'unarchive'); }}>{t('chat.room.unarchive')}</button> : null}
        </div>
      ) : snap?.room?.dmUnavailable ? <DmBlocked className="dm-unavailable" dm={snap.room.dm} title={snap.room.title} api={roomApi} fallback={t('chat.room.dmUnavailable')} /> : snap ? (
        <>
        {/* 입력칸 위 상태 줄(Mac StatusLine 과 같은 규칙): 봇끼리 대화·봇 답변 대기/준비 중을 목록 안 줄 대신 한 줄에 모아요.
            상태가 있을 때만 줄 높이를 확보하고, 비어 있으면 입력칸을 목록 가까이에 둬요. 스레드는 글 아래 그대로. */}
        {!threadId ? (
          <>
          {/* 보이는 줄은 글이 자주 바뀌어 알림을 끄고(aria-live="off"), 화면 읽기 프로그램에는 옆의 숨은 요약만 알려요(일이 시작되고 끝날 때만 바뀜) */}
          <div className="status-line" aria-live="off" title={statusLineText || undefined}>
            {statusLineText ? <Spinner small accent /> : null}
            {statusLineText ? <span className="status-text">{statusLineText}</span> : null}
            {/* [멈추기] 하나로 멈출 수 있는 것을 모두 멈춰요: 봇끼리 대화 줄기(대화 구성원 누구나) · 내가 부른 봇과 내 봇의 답 */}
            {canWrite && (chains.length || stopCalls.length) ? (
              <Busy className="link-btn status-act" onError={(e) => toast?.(errorText(e), 'bad')} onClick={() => stopBots(room.api.bind(room), roomId, { chains, calls: stopCalls })}>{t('bots.core.chainStop')}</Busy>
            ) : null}
          </div>
          <span className="sr-only" role="status">{statusSay}</span>
          </>
        ) : openRequestId ? (
          <div className="status-line wraps" role="status">
            <span className="status-text">{t('chat.threadPanel.decisionLeft')}</span>
            <button type="button" className="link-btn status-act" onClick={() => { haptic('tap'); onOpenRequest(openRequestId); }}>{t('chat.msg.qs.goDecide')}</button>
          </div>
        ) : null}
        {waiting || keyWait?.unopenedAt > 0 ? (
          <div className="key-wait" role="status">
            <div><b>{keyWaitTitle(keyWait, !!dm)}</b>{keyWaitText(keyWait) ? <span>{keyWaitText(keyWait)}</span> : null}</div>
            {needsIdentity(keyWait) && keyWait.byMail && app ? <button type="button" className="btn sm" onClick={() => { haptic('tap'); app.go('identity'); }}>{t('misc.auth.wait.confirmGo')}</button> : null}
          </div>
        ) : null}
        {pick ? (
          <div className="pick-bar" role="region" aria-label={t('chat.room.pickBar')}>
            <div className="pick-bar-row">
              <span className="pick-count" aria-live="polite">{tSlots(t, 'chat.room.pickCount', { count: <b>{t('chat.room.pickN', { n: picked.length })}</b> })}</span>
              <span className="grow" />
              {/* 아이콘 단추 둘(B5): 사람에게 질문 · 복사. 이름은 읽어 주는 이름표 */}
              <button type="button" className="icon-btn" aria-label={t('chat.room.askPerson')} aria-disabled={!picked.length || !!askBlock || undefined} onClick={askPicked}><Icon.AskPerson size={22} /></button>
              <button type="button" className="icon-btn" aria-label={t('chat.room.copy')} disabled={!picked.length} onClick={copyPicked}><Icon.Copy size={22} /></button>
              <button type="button" className="btn sm text" onClick={() => { haptic('tap'); setPick(null); }}>{t('common.cancel')}</button>
            </div>
            {pick.notice ? <p className="pick-note" role="status">{pick.notice}</p> : null}
            {askBlock ? <p className="pick-note" role="status">{t('chat.room.askPersonNote', { block: askBlock })}</p> : null}
          </div>
        ) : null}
        {/* 내 글 고치기(B5): 입력칸 자리에서. 쓰던 새 글은 아래 입력칸에 그대로 남아요(고치는 동안 숨기기만) */}
        {messageChange && !pick ? (
          <MobileMessageEdit key={`${messageChange.message.id}:${messageChange.mode}`} change={messageChange} live={byId.get(messageChange.message.id) || null} canWrite={canWrite} onApply={changeOwnMessage} onCancel={() => { if (!changingMessage.current) endChange(); }} onText={(text) => (text === messageChange.message.body ? dropEdit(editKey) : keepEdit(editKey, { roomId, message: messageChange.message, text }))}
            answers={messageChange.mode === 'edit' ? editAnswers(byId.get(messageChange.message.id) || messageChange.message, all, { now: roomNow() }) : null}
            recall={(text) => editPicks(byId.get(messageChange.message.id) || messageChange.message, editText(text), membersRef.current, me.id, !!dm).aiMentions || []} />
        ) : null}
        {!threadId && !pick && !messageChange ? <GameTurnBar roomId={roomId} meId={me.id} listed={turn?.games} listedAt={turn?.gamesAt} messages={all} onGo={(id) => { haptic('tap'); jump(id); }} /> : null}
        <div style={{ display: pick || messageChange ? 'none' : 'contents' }}>
        <Composer
          bot={showBotChip ? <BotChip ai={botAi} ais={macAis} opts={botOpts.opts} open={botOpen} onOpen={() => setBotOpen(true)} /> : null}
          also={threadId ? <label className={`also-toggle${alsoChannel ? ' on' : ''}`}><input type="checkbox" role="switch" checked={alsoChannel} onChange={(e) => { haptic('select'); setAlsoChannel(e.target.checked); }} /><Icon.Channels size={16} /><span>{t(roomKind(snap?.room || dmKnown.current) === 'dm' ? 'composer.alsoDm' : 'composer.alsoChannel')}</span></label> : null}
          room={room} roomId={roomId} draft={draft} members={members} placed={placed} onMentionNeed={roster.want} waiting={namesWait} me={me} autoFocus={focusTick}
          thread={!!threadId} dm={!!dm} onSend={send} onPost={post} onOpenFile={setFile} toast={toast} roomBot={roomBot.state} offline={offline} askReq={askReq} heldAsk={heldAsk.n} heldNote={heldAsk.note}
        />
        </div>
        </>
      ) : !problem || offline ? (
        // 처음 불러오는 동안에도 입력칸 자리(위 상태 줄 포함)는 같은 모양으로 둬요(글이 오면 아래가 밀려 올라가지 않게). 누를 수 없는 그림이에요.
        <>
        {!threadId ? <div className="status-line" aria-hidden="true" /> : null}
        <div className="composer composer-wait" aria-hidden="true">
          <div className="composer-card rest">
            <span className="composer-wait-text">{threadId ? t('composer.ph.reply') : t('composer.ph.message')}</span>
            <div className="composer-tools"><span className="icon-btn composer-plus"><Icon.Plus size={20} /></span><span className="composer-send"><Icon.Up size={17} sw={2.4} /></span></div>
          </div>
        </div>
        </>
      ) : null}
      <Sheet
        open={active && !!((menu && !menu.locked) || report)} onClose={() => { setReport(null); closeMessageMenu(); }}
        title={report ? t('chat.report.message') : menu ? menu.authorId === me.id && !menu.authorIsAi ? t('mobile.room.myMessage') : t('mobile.room.messageOf', { name: authorOf(menu, people.get(menu.authorId), t) }) : ''}
      >
        {report && <ReportForm target={report} api={(...args) => room.api(...args)} onSent={() => {
          setReport((current) => current === report ? null : current);
          toast(t('chat.report.received'));
        }} />}
        {menu && !menu.deleted && !menu.locked ? (() => {
          // 길게 누르기 시트(B5, Claude·Slack 모바일처럼): 맨 위 반응 한 줄(끝 [+]는 전체 이모지) → 아이콘 단추 셋(스레드 답글·복사·봇에게 묻기) → 나머지 줄.
          // 인용 답장은 글을 밀어서 해요. 밀기를 쓸 수 없는 화면 읽기 기능에는 같은 동작을 숨은 줄로 남겨요.
          const items = msgItems(menu);
          const quick = MSG_QUICK.map((id) => items.find((x) => x.id === id)).filter(Boolean);
          const more = items.find((x) => x.id === 'react'); // 위의 함수 react 와 이름이 겹치면 빠른 이모지가 눌리지 않아요
          const quote = items.find((x) => x.id === 'reply');
          const rest = items.filter((x) => !MSG_TOP.includes(x.id)).map((x, i) => (i === 0 ? { ...x, sep: false } : x));
          const run = (id) => { haptic('tap'); void runMessageAction(menu, id); };
          return (
            <>
              {canWrite ? (
                <div className="react-bar" role="group" aria-label={t('mobile.room.reactions')}>
                  {QUICK_EMOJI.slice(0, 6).map((emoji) => {
                    const mine = (menu.reactions || []).some((value) => value.emoji === emoji && value.users.some((user) => user.id === me.id));
                    return (
                      <button key={emoji} type="button" className={`react-btn${mine ? ' on' : ''}`} aria-pressed={mine}
                        aria-label={mine ? t('mobile.room.reactRemove', { name: quickName(emoji) }) : quickName(emoji)}
                        onClick={() => { haptic('select'); react(menu, emoji); setMenuId(null); }}>{emoji}</button>
                    );
                  })}
                  {more ? <button type="button" className="react-btn react-more" aria-label={more.label} onClick={() => run('react')}><Icon.Plus size={20} /></button> : null}
                </div>
              ) : null}
              {quick.length ? (
                <div className="msg-quick" role="group">
                  {quick.map((x) => {
                    const Glyph = Icon[x.icon];
                    return <button key={x.id} type="button" className="msg-quick-btn" onClick={() => run(x.id)}>{Glyph ? <Glyph size={22} /> : null}<span>{x.label}</span></button>;
                  })}
                </div>
              ) : null}
              {quote ? <span className="sr-only"><button type="button" onClick={() => run('reply')}>{quote.label}</button></span> : null}
              {rest.map((x) => {
                const Glyph = Icon[x.icon];
                return (
                  <React.Fragment key={x.id}>
                    {x.sep ? <hr className="sheet-sep" /> : null}
                    <button type="button" className={`sheet-item${x.danger ? ' danger' : ''}`} onClick={() => run(x.id)}>
                      {Glyph ? <Glyph size={20} /> : null}
                      <span>{x.label}</span>
                    </button>
                  </React.Fragment>
                );
              })}
            </>
          );
        })() : null}
      </Sheet>
      <ConfirmSheet open={active && !!plainAsk} onClose={() => setPlainAsk(null)} title={t('chat.msg.askSendPlain')} onConfirm={() => { const cid = plainAsk; setPlainAsk(null); sendAgain(cid); }} />
      <DeleteMessageSheet open={active} message={deleteAsk} onClose={() => setDeleteAsk(null)} onDelete={deleteOwnMessage} onFail={(e) => { setDeleteAsk(null); toast(errorText(e), 'bad'); }} />
      {/* 반응한 사람(반응 칩 길게 누르기, U-104) */}
      <Sheet stay="profile" open={!!reactors} onClose={() => setReactors(null)} title={reactors ? t('mobile.room.reactorsTitle', { emoji: reactors.emoji }) : ''}>
        {reactors ? (
          <ul className="rows sheet-people">
            {reactors.users.map((u) => {
              const p = people.get(u.id);
              return (
                <li key={u.id}>
                  <button type="button" className="sheet-person" onClick={() => { showProfile({ id: u.id, name: u.name }); }}>
                    <Avatar id={u.id} name={u.name} tone={p?.tone} photoV={p?.photoV} size="md" />
                    <span className="sheet-person-text"><span className="sheet-person-name">{u.name}</span></span>
                    <Icon.Right size={16} />
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}
      </Sheet>
      <Sheet open={active && !!moreReact} onClose={() => setMoreReact(null)} title={t('mobile.room.addEmoji')}>
        {moreReact ? (
          <EmojiPicker quickCount={EMOJI_QUICK_MAX} quickFit findText={t('mobile.search.field')} selected={new Set((moreReact.reactions || []).filter(value => value.users.some(user => user.id === me.id)).map(value => value.emoji))}
            onPick={emoji => { haptic('select'); react(moreReact, emoji); setMoreReact(null); }} />
        ) : null}
      </Sheet>
      {/* 공지 시트(Mac 공지 줄을 펼친 것과 같은 내용·단추) */}
      <Sheet open={active && noticeOpen && !!noticeCur} onClose={() => setNoticeOpen(false)} title={t('chat.room.notice')}>
        {noticeCur ? (
          <>
            <p className="notice-who">{noticeWho(noticeCur, people)}</p>
            <div className="notice-full">
              {noticeCur.locked ? <p className="notice-locked">{LOCKED_LONG[noticeCur.locked] || LOCKED_LONG.failed}</p>
                : <Fence where="notice" id={noticeCur.messageId}><Markdown text={renderL10n({ text: noticeCur.full || noticeCur.body, l10n: noticeCur.l10n }, t)} names={names} me={me.name} includeAll={showsMentionAll(noticeCur, !!room?.dm)} /></Fence>}
            </div>
            {notices.length > 1 ? (
              <section className="notice-others" aria-label={t('chat.room.otherNotices')}>
                <h3>{t('chat.room.otherNotices')}</h3>
                {notices.filter((p) => p !== noticeCur).map((p) => (
                  <button key={p.messageId} type="button" className="nav-row" onClick={() => { haptic('select'); setNoticeSel(p.messageId); }}>
                    <span className="nav-text"><span className="nav-title">{noticeLine(p)}</span><span className="nav-sub">{noticeWho(p, people)}</span></span>
                    <Icon.Right size={16} />
                  </button>
                ))}
              </section>
            ) : null}
            <SheetAction icon="Chat" onClick={() => { setNoticeOpen(false); void jump(noticeCur.messageId, null, true); }}>{t('chat.room.toMessage')}</SheetAction>
            <SheetAction icon="EyeOff" onClick={() => foldNotice()}>{t('chat.room.noticeFold')}</SheetAction>
            {canWrite ? <SheetAction icon="Megaphone" onClick={() => askUnpin(noticeCur.messageId)}>{t('chat.room.noticeUnpin')}</SheetAction> : null}
          </>
        ) : null}
      </Sheet>
      <ConfirmSheet open={active && unpinAsk.id != null} onClose={endUnpin} title={t('chat.room.noticeUnpinAsk')} note={unpinAsk.line ? <span className="unpin-line">{unpinAsk.line}</span> : null} onConfirm={() => { const { id } = unpinAsk; endUnpin(); setNoticeSel(null); if (notices.length <= 1) setNoticeOpen(false); void pin({ id }, false); }} />
      {/* 진행 단계 화면(Mac 진행 단계와 같은 차례): 단계는 모두에게 함께 바뀌어 줄을 눌러서는 바뀌지 않아요 */}
      {stageRoom ? <StageFlow open={stageOpen} openTask={stageTask} active={active} onClose={() => { setStageOpen(false); setStageTask(null); }} snap={{ ...snap, members, messages: shown }} user={meIn(app?.user, members) || me} stageRoom={stageRoom} stage={stageNow} room={room} canWrite={canWrite} toast={toast}
        onRoom={(updated) => setSnap((s) => (newerAssignment(s?.room, updated) ? { ...s, room: { ...s.room, ...updated } } : s))} onTasks={(list) => setSnap((s) => (s?.room?.id === roomId && !s.root ? { ...s, tasks: newerTasks(s.tasks, list) } : s))} onPasses={(passes) => patchHere({ passes })} onReload={refreshStage}
        onJump={(id) => { setStageOpen(false); setDetailsOpen(false); void jump(id, null, true); }} onChange={changeStage}
        onGuide={stageRoom.aiGuide || stageRoom.aiGuideLocked ? () => setGuideOpen(true) : null} onEdit={canWrite && onSettings ? () => onSettings('stages') : null} onWorkspace={canWrite && onAskAi ? () => onAskAi() : null} /> : null}
      <Sheet open={active && guideOpen && !!stageRoom} onClose={() => setGuideOpen(false)} title={t('room.info.guide')}>
        {stageRoom?.aiGuideLocked ? <p className="sheet-note">{LOCKED_LONG[stageRoom.aiGuideLocked] || LOCKED_LONG.failed}</p>
          : stageRoom?.aiGuide ? <div className="guide-full"><Fence where="guide" id={stageRoom.aiGuide}><Markdown text={stageRoom.aiGuide} names={names} me={me.name} /></Fence></div> : null}
      </Sheet>
      <Cover value={file}>{(f, root) => <FileViewer file={f} root={root} onClose={() => setFile(null)} />}</Cover>
      {shot ? <ChatShots room={room} roomId={roomId} start={shot} chat={shotChat} rows={shotRows} people={people} from={(key, closing) => shotCell(scroller.current, key, closing)} onClose={() => setShot(null)} /> : null}
      {app ? actions.elements : null}
    </div>
      <RoomMessageSearch room={room} roomId={roomId} threadId={threadId} spaceId={spaceId} userId={me.id} dm={!!dm} open={active && searchOpen} members={members} roomTitle={threadId ? '' : title}
        onClose={() => setSearchOpen(false)} onSelect={(id) => { void jump(id, null, true); }} />
    </MacFiles>
  );
}

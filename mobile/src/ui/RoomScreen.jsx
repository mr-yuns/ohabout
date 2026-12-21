import { useT } from '@app/lib/i18n.jsx';
import { awayFromBottom } from '@app/lib/toBottom.js';
import EmojiPicker, { QUICK_EMOJI } from '@app/components/EmojiPicker.jsx';
// 방과 스레드 화면: 글 목록(위로 올리면 지난 글, 날짜 구분선, 같은 사람의 이어 쓴 글 묶기, 처음 안 읽은 글 표시),
// 쓰기(멘션·사진·파일), 길게 눌러 메뉴(반응·답글·답장·복사), 왼쪽으로 밀어 답장, 스레드, 판정, 나에게 온 질문에 직접 답하기.
// 채널이면 머리줄 오른쪽에 "내 AI에게 묻기"(채널 AI 화면, 실행은 내 Mac).
import { topRow } from './topRow.js';
import { readDone, readKey, sendRead, setThreadView } from './roomRead.js';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import Message from './Message.jsx';
import Composer from './Composer.jsx';
import { askBotPatch, botsIn, messageRequest, replyMentionPatch, roomDraft, sameDraft } from './roomDraft.js';
import { useRoomBot } from '@app/lib/useRoomBot.js';
import { useRoomMembers } from '@app/lib/useRoomMembers.js';
import { myBotForMacro, roomMacroOf } from '@app/lib/roomMacros.js';
import { authorOf, mentionNames, replyable } from './replyHead.js';
import { askBotQuote, askableMembers, botCallStateText, botNameOf } from '@core/botName.mjs';
import { roomKind, roomWord, thisRoom } from '@core/roomTerms.mjs';
import { activeChains } from '@core/botChain.mjs';
import { chainStopBody, liveBotCalls, statusSummary, statusText } from '@app/lib/statusLine.js';
import FileViewer from './FileViewer.jsx';
import MobileMessageEdit from './MobileMessageEdit.jsx';
import { editPicks, editText, mayChangeOwnMessage, mayEditOwnMessage, mergeMessageRevision, receiveMessageWindow, submitOwnMessageChange } from './messageEdit.js';
import { roomNow, setRoomClockSkew } from '@app/lib/roomCache.js';
import { editAnswers } from '@app/lib/msgEdit.js';
import StageAssignment from './StageAssignment.jsx';
import { pastOwnerName } from '@app/lib/stageAssignment.js';
import RoomDetails, { RoomDetailsButton } from './RoomDetails.jsx';
import BotSetupSheet, { BotChip, useBotOptions } from './BotSetup.jsx';
import { useMacAis } from './AiChip.jsx';
import RoomMessageSearch from './RoomMessageSearch.jsx';
import { prefersReducedMotion } from './motion.js';
import { messageActions } from '@app/lib/msgActions.js';
import { Avatar, Busy, ConfirmSheet, Empty, Header, Icon, IconButton, LoadingLine, Sheet, SheetAction, Skeleton, Spinner, EMOJI_QUICK_MAX, errorText, haptic, usePull, useScreenFail } from './parts.jsx';
import { useRoomActions } from './RowActions.jsx';
import { canArchiveRoom } from '@app/lib/roomExit.js';
import { useStableCallback } from '@app/lib/useStableCallback.js';
import { matchPending, outItem, pendingFor, tagCid } from '@app/lib/outbox.js'; // 보내자마자 보이는 내 글(Mac 과 같은 줄 모양·짝 맞춤 규칙)
import { dayLabel, distinctInitials } from '@app/lib/format.js';
import { LOCKED_LONG, isGone } from '@app/lib/locked.js';
import { loadFolded, noticeChipFor, noticeLine, noticeList, noticeWho, pickNotice, saveFolded } from '@app/lib/notice.js';
import { roomStages, stageLabelOf, stageOf } from '@app/lib/stages.js';
import { rolesText } from '@app/lib/flow.js';
import { pickable, pickedQuotes, prunePick, startPick, togglePick } from '@app/lib/pick.js';
import { quotesText } from '@core/quotes.mjs';
import { Markdown } from '@app/lib/markdown.jsx';
import { renderL10n } from '@core/l10n.mjs';
import { tSlots } from '@app/lib/tSlots.jsx';
import { copyText } from '@app/lib/copy.js';
import { messageText } from '@core/l10n.mjs'; // 복사·고르기 이름은 보는 사람 언어로(번역 칸·게임 줄)
import { activityPlainText } from '@core/activityRequest.mjs'; // 본문 복사: 투표·사다리 블록은 JSON 대신 "[투표 제안]"
import { questionBasisPreview } from '@core/quotes.mjs';
import { directOpenRequestId, quickAttemptOf, quickDecisionFor, sendQuickDecision } from '@app/lib/quickDecision.js';
import { hideBlockedAuthor, hideDeletedAuthor } from '@core/content.mjs';
import ReportForm from '@app/components/ReportForm.jsx';
import { mayReportMessage, messageReport } from '@app/lib/reports.js';
import './conversations.css';
import './room.css'; // 대화방 Slack 형 글 줄(이름 줄·본문 전체 폭·날짜 선·새 메시지 선·반응·스레드 줄·답장 머리)

const PAGE = 40;
const SAVE_POS_MS = 120; // 스크롤이 이만큼 멈추면 돌아올 자리를 적어요
// 길게 누르기 시트 맨 위 아이콘 단추 셋(B5)과, 시트의 줄 목록에서 빼는 항목(반응은 이모지 줄 끝 [+], 인용 답장은 밀기)
const MSG_QUICK = ['thread', 'copy', 'askBot'];
const MSG_TOP = ['react', 'reply', ...MSG_QUICK];
// 글 줄의 mine(내 차례 질문·판정) 값 넷: 늘 같은 객체를 넘겨 Message 의 memo 가 통하게 해요. [질문*2 + 판정]
const MINE = [{ question: false, decision: false }, { question: false, decision: true }, { question: true, decision: false }, { question: true, decision: true }].map(Object.freeze);
const GROUP_MS = 5 * 60 * 1000; // 같은 사람이 5분 안에 이어 쓴 글은 한 묶음
const byIdOf = (list) => new Map(list.map((m) => [m.id, m]));
const merge = (list, m) => (list.some((x) => x.id === m.id) ? list.map((x) => mergeMessageRevision(x, m)) : [...list, m].sort((a, b) => a.id - b.id));
const dayKey = (iso) => new Date(iso).toDateString();
// 볼 수 없게 된 방: 종류를 알면 그 종류로(지운 뒤에는 snap 이 비어 마지막으로 안 종류·목록이 알려 준 종류를 씀)
const accessProblem = (dm, t) => t(dm == null ? 'mobile.room.noAccessMsg' : dm ? 'mobile.room.noAccessDm' : 'mobile.room.noAccessChannel');
const restoreScrollPosition = (el, saved) => {
  const anchor = el.querySelector(`[id="m-${saved.id}"]`);
  el.scrollTop = anchor
    ? el.scrollTop + anchor.getBoundingClientRect().top - el.getBoundingClientRect().top - saved.offset
    : saved.top;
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

export default function RoomScreen({ backBadge = 0, room, roomId, dmHint = null, threadId = null, focusId = null, openStage = false, answering = false, active = true, me, turn, onBack, onThread, onTurnChanged, onAskAi, onProfile, toast, botPlatform = '', onMemory = null, onBookmarks = null, onLeft = null, onSettings = null, onOpenRequest = null, offline = false, app = null, titleHint = '' }) {
  const { t, list } = useT();
  const quickName = (emoji) => (QUICK_IDS[emoji] ? t(`mobile.room.quickEmoji.${QUICK_IDS[emoji]}`) : t('chat.emoji.label', { emoji }));
  const tRef = useRef(t); // 볼 수 없게 된 때(clearAccess)에 그때의 언어로 글을 만들어요(언어가 바뀌어도 다시 불러오지 않게 deps 에는 넣지 않음)
  tRef.current = t;
  const openedAt = useRef(Date.now()); // 방을 연 시각: 이 뒤에 오간 글만 떠오르며 나타남(Message.jsx 의 fresh)
  const [snap, setSnap] = useState(null); // 방: { room, members, hasMore } · 스레드: { root }
  const [namesWait, setNamesWait] = useState(false); // 보내기를 누른 뒤 큰 방의 멘션 명단을 기다리는 중(보내기 단추가 '보내는 중' 모양, Mac Composer 와 같음)
  const [messages, setMessages] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [hasNewer, setHasNewer] = useState(false);
  const newer = useRef(false); // 실시간 처리에서 읽는 hasNewer
  const setHistory = useCallback((value) => {
    newer.current = !!value;
    setHasNewer(newer.current);
  }, []);
  const [problem, setProblem] = useState('');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [botOpen, setBotOpen] = useState(false); // 입력칸의 내 봇 칩으로 연 내 봇 시트
  const [inviteFirst, setInviteFirst] = useState(false); // 빈 채널의 [사람 초대]로 연 채널 정보(초대 시트부터)
  const [searchOpen, setSearchOpen] = useState(false);
  const searchOpener = useRef(null);
  useLayoutEffect(() => {
    if (searchOpen || !active) return;
    if (searchOpener.current?.isConnected) searchOpener.current.focus({ preventScroll: true });
    searchOpener.current = null;
  }, [searchOpen, active]);
  const [alsoChannel, setAlsoChannel] = useState(false); // 스레드 답글을 채널에도 함께 올리기
  const alsoRef = useRef(false);
  alsoRef.current = alsoChannel && !!threadId;
  const [menuId, setMenuId] = useState(null);
  const [moreReact, setMoreReact] = useState(null); // [+] 로 연 전체 이모지 시트가 반응을 달 글
  const [messageChange, setMessageChange] = useState(null);
  const [report, setReport] = useState(null);
  const changingMessage = useRef(false);
  const [file, setFile] = useState(null);
  const [older, setOlder] = useState(false);
  const [below, setBelow] = useState(0); // 맨 아래를 보지 않는 동안 새로 온 글 수(-1 이면 새 글은 없고 아래로 내려 있음)
  const scroller = useRef(null);
  const nearBottom = useRef(true);
  const keepFrom = useRef(null); // 지난 글을 앞에 붙일 때 보던 자리를 지킴
  const pendingJump = useRef(null); // 답장 원문 근처를 새로 불러온 뒤 가서 반짝일 글 번호
  const pendingPosition = useRef(null);
  const jumping = useRef(null);
  const loadingOlder = useRef(false);
  const visible = useRef(active);
  visible.current = active;
  const lastRead = useRef(0);
  const unreadFrom = useRef(null); // 처음 열었을 때 처음 안 읽은 글 번호(그 앞에 '새 메시지' 선)
  const draft = roomDraft(room, me.id, roomId, threadId);
  // 보낼 글 상자(outbox)만 골라 구독해요: 입력칸에 글자를 칠 때마다 초안 전체가 바뀌어 방 전체(글 줄 전부)가 다시 그려지던 것을 막아요.
  // 초안의 다른 값(글·답장 대상 등)은 입력칸(Composer)이 따로 구독해요.
  const outboxOf = useCallback(() => draft.snapshot().outbox, [draft]);
  const outbox = useSyncExternalStore(draft.subscribe, outboxOf, outboxOf);
  const initialPosition = useRef(draft.position);
  const loadVersion = useRef(0);
  const removedDuringLoad = useRef(new Set());
  const hadAccess = useRef(false);
  const accessLost = useRef(false);
  const spaceId = snap?.room?.spaceId;

  // 구성원이 많은 방(members=lite, Mac Room.jsx 와 같음): 핵심 구성원 + 멘션 명단(입력칸 초점·@ 에 받음). 보내기 직전에는 최대 3초 기다려요.
  const rosterGet = useCallback((path) => room.api('GET', path), [room]);
  const roster = useRoomMembers(snap, rosterGet, me.id);
  const members = roster.members;
  const membersRef = useRef(members);
  membersRef.current = members;
  const mentionWait = async (text) => {
    if (!roster.wait || !String(text || '').includes('@')) return;
    membersRef.current = await roster.wait();
  };
  const names = useMemo(() => mentionNames(members), [members]); // 본문 멘션 칠하기(사람과 그 사람의 봇 표기)
  const people = useMemo(() => new Map(members.map((m) => [m.userId, m])), [members]);
  // 첫 글자가 겹치는 구성원의 얼굴 글자(Mac 얼굴 묶음과 같은 규칙, 최종 검토 G15)
  const letters = useMemo(() => distinctInitials(members.map((m) => m.name)), [members]);
  const all = useMemo(() => (snap?.root ? [snap.root, ...messages] : messages), [snap, messages]);
  const byId = useMemo(() => byIdOf(all), [all]);
  const shown = useMemo(() => all.filter((m) => !isGone(m) && (threadId || !m.threadId)), [all, threadId]);
  // 보내는 중·보내지 못한 내 글은 최신 쪽을 볼 때 맨 끝에 이어 그립니다. 진짜 글이 오면 같은 key(cid)로 같은 자리에서 바뀝니다.
  const pending = useMemo(() => (hasNewer ? [] : pendingFor(outbox, roomId, threadId, shown)), [outbox, roomId, threadId, shown, hasNewer]);
  const rendered = useMemo(() => (pending.length ? [...shown, ...pending] : shown), [shown, pending]);
  const menu = byId.get(menuId);
  const dm = snap?.room?.dm;
  // 이 채널의 채널 봇(Mac Room.jsx 와 같음): 입력칸 / 목록의 매크로. 채널 본문에서만 읽고(다이렉트 메시지·스레드는 없음), room.bot.changed 가 오면 다시 읽어요.
  const roomBot = useRoomBot(roomId, !!snap?.room && !dm && !threadId, roomBotWays(room));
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
  const forgetLine = useCallback((id) => room.botMemoryEdit({ roomId, op: 'remove', id }).then((r) => setMemory(r.lines || [])), [room, roomId]);
  const changeScope = { roomId, userId: me.id, canWrite };
  // 아직 못 읽었거나 끊긴 동안에도 목록이 아는 이름을 보여요(U-102)
  const title = threadId ? t('chat.threadPanel.title') : snap?.room?.title || titleHint || '';

  const markRead = useCallback((list) => {
    const last = list.filter((m) => !m.blockedByViewer && (!m.threadId || threadId)).at(-1)?.id || 0;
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
    const again = () => { if (nearBottom.current) markRead(shownMessages.current); };
    if (active) again();
    room.on?.('foreground', again);
    return () => room.off?.('foreground', again);
  }, [room, active, markRead]);

  const clearAccess = useCallback(() => {
    accessLost.current = true;
    loadVersion.current += 1;
    pendingJump.current = null;
    pendingPosition.current = null;
    keepFrom.current = null;
    setSnap(null);
    setMessages([]);
    setHasMore(false);
    setHistory(false);
    setBelow(0);
    setMenuId(null);
    setMessageChange(null);
    setFile(null);
    setDetailsOpen(false);
    setSearchOpen(false);
    setProblem(accessProblem(dmKnown.current, tRef.current));
  }, [setHistory]);

  // quiet: 당겨서 다시 읽기(U-095). 실패는 앱 맨 위 안내 띠가 말하고 보이던 글은 그대로 둬요 → 던져요.
  const load = useCallback(async (latest = false, position = null, quiet = false) => {
    const version = ++loadVersion.current;
    removedDuringLoad.current.clear();
    const around = latest === true ? null : position?.id || focusId || initialPosition.current?.id;
    if (!quiet) setProblem('');
    try {
      if (threadId) {
        const [out, info] = await Promise.all([
          room.api('GET', `/api/rooms/${roomId}/threads/${threadId}?${around && around !== threadId ? `around=${around}&` : 'latest=1&'}limit=200`),
          room.api('GET', `/api/rooms/${roomId}?limit=1&members=lite`),
        ]);
        if (version !== loadVersion.current) return;
        if (info.now) setRoomClockSkew(Date.parse(info.now) - Date.now()); // 수정 5분 같은 판단을 서버 시각으로(Mac 과 같게)
        if (info.me?.userId !== me.id || removedDuringLoad.current.has(info.room?.spaceId)) { clearAccess(); return; }
        hadAccess.current = true;
        accessLost.current = false;
        pendingPosition.current = position;
        setHistory(out.hasNewer);
        setSnap((current) => ({
          root: current?.root?.id === out.root.id ? mergeMessageRevision(current.root, out.root) : out.root,
          members: info.members, membersLite: info.membersLite, membersTotal: info.membersTotal, room: info.room, me: info.me,
        }));
        setMessages((current) => receiveMessageWindow(current, out.replies || []));
        setHasMore(!!out.hasMore);
        markRead(out.replies || []);
      } else {
        const out = await room.api('GET', `/api/rooms/${roomId}?${around ? `around=${around}&` : latest === true ? 'latest=1&' : ''}limit=${PAGE}&members=lite`);
        if (version !== loadVersion.current) return;
        if (out.now) setRoomClockSkew(Date.parse(out.now) - Date.now()); // 수정 5분 같은 판단을 서버 시각으로(Mac 과 같게)
        const member = out.me?.userId === me.id;
        if (removedDuringLoad.current.has(out.room?.spaceId) || (!member && (hadAccess.current || accessLost.current))) { clearAccess(); return; }
        hadAccess.current = member;
        accessLost.current = false;
        pendingPosition.current = position;
        setHistory(out.hasNewer);
        if (unreadFrom.current === null) {
          const mine = (out.members || []).find((x) => x.userId === me.id);
          const first = Object.hasOwn(out, 'firstUnreadId') ? out.firstUnreadId : (out.messages || []).find((x) =>
            !x.blockedByViewer && !x.threadId && x.id > (mine?.lastReadId || 0) && x.authorId !== me.id && !['system', 'decision'].includes(x.kind))?.id;
          unreadFrom.current = mine?.lastReadId && first ? first : 0;
        }
        setSnap({ room: out.room, members: out.members, membersLite: out.membersLite, membersTotal: out.membersTotal, tasks: out.tasks, artifacts: out.artifacts, decisions: out.decisions, openRequests: out.openRequests, keyState: out.keyState, me: out.me, pins: out.pins || [] });
        setMessages((current) => receiveMessageWindow(current, out.messages || []));
        setHasMore(!!out.hasMore);
        markRead(out.messages || []);
      }
      if (quiet) setProblem('');
    } catch (e) {
      if (version !== loadVersion.current) return;
      if (accessLost.current || [403, 404].includes(e?.status)) clearAccess();
      else if (quiet) throw e;
      else setProblem(errorText(e));
    }
  }, [room, roomId, threadId, focusId, markRead, me.id, setHistory, clearAccess]);

  useEffect(() => {
    lastRead.current = 0;
    unreadFrom.current = null;
    setSnap(null);
    setMessages([]);
    load();
  }, [load]);

  // HTTP 응답과 소켓 사건 모두 현재 화면에 받아 둔 글과 스레드 원글에 반영합니다.
  const applyMessageUpdate = useCallback((update) => {
    setMessages((list) => list.some((m) => m.id === update.id) ? list.map((m) => mergeMessageRevision(m, update)) : list);
    if (threadId === update.id) setSnap((s) => (s?.root ? { ...s, root: mergeMessageRevision(s.root, update) } : s));
  }, [threadId]);

  // 실시간 이벤트
  useEffect(() => {
    // 재연결이나 열쇠 갱신 뒤 맨 아래에서는 최신 글을, 지난 글을 읽는 중이면 현재 위치 주변을 다시 받습니다.
    const reload = () => {
      if (jumping.current !== null || accessLost.current) return;
      const latest = nearBottom.current && !newer.current;
      load(latest, latest ? null : draft.position);
    };
    const on = (msg) => {
      if (msg?.type === 'blocks.changed' && msg.userId === me.id) {
        const authors = new Set(msg.blockedUserIds || []);
        if (!dm) {
          const hide = (message) => hideBlockedAuthor(message, authors);
          setMessages((list) => list.map(hide));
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
        setMessages((list) => list.map((message) => hideDeletedAuthor(message, authors)));
        setSnap((state) => state?.root ? { ...state, root: hideDeletedAuthor(state.root, authors) } : state);
        setMenuId(null);
        setMessageChange(null);
        setFile(null);
        setSearchOpen(false);
        setDetailsOpen(false);
        return;
      }
      const matchingRoom = Number(msg?.roomId) === roomId;
      const removedSpace = msg?.type === 'spaces.changed' && msg.removed === true ? msg.spaceId : null;
      if (removedSpace) removedDuringLoad.current.add(removedSpace);
      if ((removedSpace && removedSpace === spaceId) ||
          (msg?.type === 'rooms.changed' && msg.removed === roomId) ||
          (matchingRoom && (msg.type === 'room.accessLost' || (msg.type === 'event' && (msg.event === 'room.deleted' ||
            (msg.event === 'member.changed' && msg.data?.left === me.id)))))) {
        clearAccess();
        return;
      }
      if (accessLost.current) return;
      if (msg?.type !== 'event' || Number(msg.roomId) !== roomId) {
        if (msg?.type === 'keys' || msg?.type === 'hello') reload();
        return;
      }
      const d = msg.data;
      if (msg.event === 'message.created' || msg.event === 'message.updated') {
        if (msg.event === 'message.updated') applyMessageUpdate(d);
        else if (!newer.current && (threadId ? d.threadId === threadId : !d.threadId)) {
          // 내가 보내는 중인 글이 이벤트로 먼저 오면 그 줄과 짝을 맞춰(같은 cid) 같은 자리에서 진짜 글로 바꿉니다.
          const cid = matchPending(draft.snapshot().outbox, d, me.id);
          if (cid) draft.markSent(cid, d.id);
          setMessages((list) => (cid ? tagCid(merge(list, d), d.id, cid) : merge(list, d)));
          if (nearBottom.current) markRead([d]);
          else if (!d.blockedByViewer && d.authorId !== me.id) setBelow((n) => Math.max(0, n) + 1);
        }
        // 댓글이 달리면 방 본문의 원글 요약(답글 수)을 고칩니다.
        if (!threadId && d.threadRoot) setMessages((list) => list.map((x) => (x.id === d.threadRoot.id ? { ...x, thread: d.threadRoot.thread } : x)));
        if (d.kind === 'decision_request' || d.kind === 'decision' || d.kind === 'question') onTurnChanged();
        // 스레드의 질문에 내 판정 요청이 생기면(내 답글로 서버가 만듦) 원글의 판정 기록에 더해 둬요(입력칸 위 '판정이 남았어요' 줄, Mac ThreadPanel 과 같음).
        if (threadId && msg.event === 'message.created' && d.kind === 'decision_request' && d.meta?.questionId === threadId && d.targetUserId === me.id) {
          const record = { requestId: d.id, targetUserId: d.targetUserId, outcome: d.decision?.outcome, ...(d.meta.outdatedQuestion ? { outdatedQuestion: true } : {}) };
          setSnap((s) => (s?.root?.id === threadId ? { ...s, root: { ...s.root, questionDecisions: [...(s.root.questionDecisions || []).filter((r) => r.requestId !== d.id), record] } } : s));
        }
      } else if (msg.event === 'room.changed') {
        setSnap((s) => (s ? { ...s, room: { ...s.room, ...d } } : s));
      } else if (msg.event === 'tasks.changed' || msg.event === 'artifacts.changed') {
        const field = msg.event === 'tasks.changed' ? 'tasks' : 'artifacts';
        if (Array.isArray(d)) setSnap(s => s && !s.root ? { ...s, [field]: d } : s);
      } else if (msg.event === 'member.changed' && d?.left) {
        setSnap(s => s?.members ? { ...s, ...(Number.isSafeInteger(s.membersTotal) && Number.isSafeInteger(d.memberCount) ? { membersTotal: d.memberCount } : {}), members: s.members.filter(m => m.userId !== d.left) } : s);
      } else if (msg.event === 'pins.changed' && Array.isArray(d)) {
        // 공지(고정된 글)가 바뀌면 머리 아래 공지 칩을 맞춰요(Mac 과 같은 알림, 내용은 코어가 풀어 줌)
        setSnap((s) => (s && !s.root ? { ...s, pins: d } : s));
      } else if (msg.event === 'member.changed' && d?.member?.userId) {
        // 구성원 줄이 바뀌면(AI 연결·게임 심판 허용 gameRefereeOff 등) 그 줄만 바꿔요. 게임 심판 고르기가 까닭을 바로 맞춰 보여요.
        setSnap(s => {
          if (!s?.members) return s;
          const members = s.members.some(m => m.userId === d.member.userId)
            ? s.members.map(m => m.userId === d.member.userId ? d.member : m) : [...s.members, d.member];
          return { ...s, ...(Number.isSafeInteger(s.membersTotal) && Number.isSafeInteger(d.memberCount) ? { membersTotal: d.memberCount } : {}), members };
        });
      } else if (msg.event === 'message.reactions') {
        const apply = (x) => (x.id === d.messageId ? { ...x, reactions: d.reactions } : x);
        setMessages((list) => list.map(apply));
        setSnap((s) => (s?.root ? { ...s, root: apply(s.root) } : s));
      } else if (msg.event === 'decision.created') {
        setSnap(s => s && !s.root ? { ...s, decisions: [d, ...(s.decisions || []).filter(x => x.requestId !== d.requestId)] } : s);
        setMessages((list) => list.map((x) => (x.id === d.requestId ? { ...x, decision: d } : x)));
        onTurnChanged();
      }
    };
    const onKeys = () => reload();
    room.on('event', on);
    room.on('keys', onKeys);
    return () => { room.off('event', on); room.off('keys', onKeys); };
  }, [room, roomId, threadId, spaceId, load, markRead, onTurnChanged, applyMessageUpdate, me.id, draft, clearAccess, dm]);
  // 보낸 글이 보내는 중으로 붙으면 맨 아래로 갑니다(위로 올려 읽던 중이어도 보낸 글이 보이게).
  const pendingCount = pending.length;
  // 보내는 중인 글은 1.5초 뒤 "보내는 중", 실패하면 안내 줄이 붙어 높이가 늘어요. 맨 아래를 보던 중이면 늘어난 만큼 따라 내려가 입력칸에 가리지 않게 합니다.
  const pendingKey = pending.map((m) => m.cid).join(' ');
  useEffect(() => {
    const el = scroller.current;
    if (!el || !pendingKey || typeof ResizeObserver !== 'function') return undefined;
    const keep = () => { if (nearBottom.current) el.scrollTop = el.scrollHeight; };
    const watch = new ResizeObserver(keep);
    for (const node of el.querySelectorAll('article.msg.pending')) watch.observe(node);
    return () => watch.disconnect();
  }, [pendingKey]);
  // 고치기 카드(MobileMessageEdit)는 입력칸보다 높아 맨 아래 글을 덮을 수 있어요. 카드가 자리 잡은 뒤 고치는 글을 보이는 곳으로 옮겨요.
  const editingId = messageChange?.message.id;
  useEffect(() => {
    if (!editingId) return undefined;
    const frame = requestAnimationFrame(() => scroller.current?.querySelector(`[id="m-${Number(editingId)}"]`)?.scrollIntoView({ block: 'nearest' }));
    return () => cancelAnimationFrame(frame);
  }, [editingId]);

  // 새 글이 오면 맨 아래에 있을 때만 따라 내려갑니다. 지난 글을 앞에 붙이면 보던 자리를 지킵니다.
  // 처음 열 때는 처음 안 읽은 글(또는 알림으로 연 글)부터 보여 줍니다.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (pendingJump.current !== null) {
      const id = pendingJump.current;
      const target = el.querySelector(`[id="m-${id}"]`);
      pendingJump.current = null;
      pendingPosition.current = null;
      if (target) {
        target.scrollIntoView({ block: 'center' });
        nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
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
      el.scrollTop = el.scrollHeight - keepFrom.current;
      keepFrom.current = null;
      return;
    }
    if (!el.dataset.placed && shown.length) {
      el.dataset.placed = '1';
      const target = focusId
        ? el.querySelector(`[id="m-${Number(focusId)}"]`)
        : draft.position === null && unreadFrom.current ? el.querySelector('.unread-line') : null;
      if (target) {
        target.scrollIntoView({ block: focusId ? 'center' : 'start' });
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
    if (nearBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages, snap, focusId, threadId, pendingCount]);

  // 화면 키보드가 올라와 화면이 줄면, 맨 아래를 보던 중이면 계속 맨 아래를 보여 줍니다.
  // 사진 미리보기는 글이 그려진 뒤에 받아 와 높이가 늘어납니다. 맨 아래를 보던 중이면 늘어난 만큼 따라 내려가 방금 보낸 사진이 가려지지 않게 합니다.
  useEffect(() => {
    const keep = () => { const el = scroller.current; if (el && nearBottom.current) el.scrollTop = el.scrollHeight; };
    window.addEventListener('resize', keep);
    const el = scroller.current;
    el?.addEventListener('load', keep, true);
    return () => { window.removeEventListener('resize', keep); el?.removeEventListener('load', keep, true); };
  }, []);

  const loadOlder = async () => {
    if (loadingOlder.current || !hasMore || !messages.length) return;
    loadingOlder.current = true;
    setOlder(true);
    const el = scroller.current;
    const version = loadVersion.current;
    try {
      const first = messages[0].id;
      const out = threadId
        ? await room.api('GET', `/api/rooms/${roomId}/threads/${threadId}?before=${first}&limit=100`)
        : await room.api('GET', `/api/rooms/${roomId}?before=${first}&limit=${PAGE}`);
      if (version !== loadVersion.current) return;
      const list = (threadId ? out.replies : out.messages) || [];
      keepFrom.current = el ? el.scrollHeight - el.scrollTop : null;
      setMessages((cur) => [...list.filter((m) => !cur.some((c) => c.id === m.id)), ...cur]);
      setHasMore(!!out.hasMore);
    } catch (e) {
      if (version === loadVersion.current) toast(errorText(e), 'bad');
    } finally {
      loadingOlder.current = false;
      setOlder(false);
    }
  };

  const savePosTimer = useRef(0);
  const pendingSave = useRef(null); // 멈추기를 기다리는 스크롤 칸(아직 돌아올 자리를 안 잰 것)
  const savePosition = (el, leaving = false) => {
    if ((!visible.current && !leaving) || !el.isConnected || !el.dataset.placed) return;
    const rect = el.getBoundingClientRect();
    const anchor = topRow(el, rect.top + 12);
    if (anchor && anchor.id) { // 보내는 중인 글(번호 없음)은 자리 기준으로 쓰지 않음
      const id = Number(anchor.id.slice(2));
      if (id !== threadId) draft.position = { id, offset: anchor.getBoundingClientRect().top - rect.top, top: el.scrollTop };
    }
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
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    nearBottom.current = near;
    if (visible.current && el.dataset.placed) {
      clearTimeout(savePosTimer.current);
      pendingSave.current = null;
      if (near && !hasNewer) draft.position = null;
      // 돌아올 자리(맨 위 글)는 스크롤이 멈춘 뒤 한 번만 재요: 스크롤마다 elementFromPoint·레이아웃 읽기를 하면 긴 방 스크롤이 거칠어져요.
      else { pendingSave.current = el; savePosTimer.current = setTimeout(() => flushRef.current(), SAVE_POS_MS); }
    }
    if (el.scrollTop < 160) loadOlder();
    if (near) { markRead(messages); if (below) setBelow(0); } else if (!below && awayFromBottom(el)) setBelow(-1); // 조금만 올려도 '맨 아래로'(에이전트 화면과 같은 기준, 2026-12-18 소유자 결정)
  };
  const toBottom = () => {
    const el = scroller.current;
    if (!el) return;
    haptic('tap');
    nearBottom.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    setBelow(0);
  };

  // ---------- 동작

  // 서버로 보낼 글 본문(일반 글·질문 공용)
  // 부른 봇: @ 목록에서 고른 자리(aiPicks)와 글 속 표기로 정해요(Mac 과 같은 resolveAiMentions). 문제가 있으면 error.
  const botsOf = (fields) => botsIn(fields, membersRef.current);
  // 서버로 보낼 본문(roomDraft.js messageRequest: 부른 사람·봇을 번호로, 봇 호출 표기는 사람 멘션으로 세지 않음)
  const requestBody = (fields) => {
    const question = threadId && snap?.root?.kind === 'question' ? snap.root : null;
    return messageRequest(fields, { members: membersRef.current, meId: me.id, dm: !!dm, threadId, basis: question ? directBasis(question, me.id) : null, roomBot: roomBot.state });
  };
  // 보낸 결과(진짜 글)를 목록에 넣습니다. cid 가 있으면 보내는 중 줄과 같은 key 를 붙여 같은 자리에서 바뀌게 합니다.
  const receiveSent = async (out, cid = null) => {
    if (newer.current) { await load(true); return; }
    const created = (out.messages || []).filter((m) => (threadId ? m.threadId === threadId : !m.threadId));
    const mineId = cid ? created.find((m) => m.authorId === me.id)?.id : null;
    if (created.length) setMessages((list) => {
      const next = created.reduce(merge, list);
      return mineId ? tagCid(next, mineId, cid) : next;
    });
  };
  const after = () => { if (threadId && snap?.root?.kind === 'question') onTurnChanged(); };

  // 질문하기(질문 카드): 지금처럼 보내기 원에 처리 중을 두고, 서버가 받은 뒤에 목록에 그립니다.
  const send = async (fields) => {
    await mentionWait(fields.text);
    if (fields.askTo && !threadId && botsOf(fields).ids.length) throw new Error(t('mobile.room.botOnlyPlain'));
    const out = await room.api('POST', `/api/rooms/${roomId}/messages`, requestBody(fields));
    nearBottom.current = true;
    unreadFrom.current = 0;
    await receiveSent(out);
    after();
  };

  // 일반 글(낙관적 보내기, Mac 과 같음): 누르면 입력칸을 비우고 글을 바로 목록 끝에 흐리게 그립니다(roomDraft.js 의 post).
  // 서버 답이 오면 같은 자리에서 진짜 글로 바뀌고, 실패하면 그 글 아래 빨간 안내와 [다시 보내기]·[삭제]가 붙어요.
  const deliver = async (item) => {
    const out = await room.api('POST', `/api/rooms/${roomId}/messages`, item.body);
    await receiveSent(out, item.cid);
    // 채널에도 올리기: 스레드 답글이 서버에 닿은 뒤에만, 같은 글을 채널 본문에 한 번 더 보내요(Mac 과 같음: 멘션·봇 호출·첨부 없이 meta 를 새로 만듦, 첨부는 "파일 N개" 표시만).
    // 그 줄(item.also)에 붙어 있어 [다시 보내기]에도 이어져요. 실패해도 스레드 답글은 그대로예요.
    if (item.also) {
      const { rootId, body, files } = item.also;
      try { await room.api('POST', `/api/rooms/${roomId}/messages`, { kind: 'chat', body, meta: { fromThread: rootId, ...(files ? { fromThreadFiles: files } : {}) } }); } catch (e) { toast(errorText(e), 'bad'); }
    }
    after();
  };
  const checkingConsent = useRef(false);
  const authorize = (meta) => room.authorizeBotCalls({ userId: me.id, roomId, meta, members: membersRef.current });
  const post = async () => {
    if (checkingConsent.current) return null;
    // 구성원이 많은 방: 부른 이름을 맞추려고 멘션 명단을 최대 3초 기다려요. 그동안 보내기 단추는 '보내는 중'이고 다시 눌러도 겹쳐 보내지 않아요.
    // 그사이 글을 고쳤으면 보내지 않아요(단추가 다시 보내기 모양으로 돌아와 알 수 있어요).
    if (roster.wait && String(draft.snapshot().text || '').includes('@')) {
      const before = draft.snapshot();
      checkingConsent.current = true;
      setNamesWait(true);
      try { await mentionWait(before.text); } finally { checkingConsent.current = false; setNamesWait(false); }
      if (!visible.current || !sameDraft(before, draft.snapshot())) return null;
    }
    nearBottom.current = true;
    unreadFrom.current = 0;
    // 부를 수 없는 봇이 있으면 보내지 않고 입력칸 위에 까닭을 보여요(글은 입력칸에 그대로)
    const bots = botsOf(draft.snapshot());
    if (bots.error) { haptic('bad'); draft.update({ error: bots.error }); return null; }
    // 선택한 채널 봇 매크로(Mac Composer 와 같은 규칙): 서버에 닿지 않으면 보내지 않고, 에이전트 매크로는 내 봇을 부를 수 있을 때만.
    const macro = !threadId && !dm && !draft.snapshot().askTo ? roomMacroOf(draft.snapshot().text, draft.snapshot().macroPick, roomBot.state) : null;
    if (macro && offline) { haptic('bad'); draft.update({ error: t('composer.macro.offline') }); return null; }
    if (macro?.rev !== undefined && !myBotForMacro(membersRef.current.find((m) => m.userId === me.id)).ok) { haptic('bad'); draft.update({ error: t('composer.macro.needsBot') }); return null; }
    if (bots.ids.length || macro?.rev !== undefined) {
      const before = draft.snapshot();
      checkingConsent.current = true;
      try {
        await authorize(requestBody(before).meta);
        if (!visible.current || !scroller.current || !sameDraft(before, draft.snapshot())) return null;
      } catch (e) {
        haptic('bad');
        draft.update({ error: errorText(e) });
        return null;
      } finally { checkingConsent.current = false; }
    }
    if (newer.current) { draft.position = null; initialPosition.current = null; load(true); } // 예전 범위를 보던 중이면 최신으로 가서 보낸 글이 보이게
    const withCopy = alsoRef.current && !!threadId;
    const posted = draft.post((fields, cid) => {
      const body = requestBody({ ...fields, clientId: cid });
      return outItem({ roomId, threadId, body, text: fields.text, files: fields.files, me, cid, also: withCopy ? { rootId: Number(threadId), body: body.body, files: (body.files || []).length } : null });
    }, deliver);
    if (posted && withCopy) setAlsoChannel(false); // 보낸 글마다 다시 골라요(첨부를 올리는 중이라 보내지 못했으면(null) 체크를 그대로 둬요)
    return posted;
  };
  const deliverRef = useRef(deliver);
  deliverRef.current = async (item) => {
    const meta = item.body?.meta;
    if (meta?.aiMentions?.length || meta?.svcMentions?.length) await authorize(meta);
    return deliver(item);
  };
  const retry = useCallback((cid) => { haptic('tap'); nearBottom.current = true; draft.retry(cid, deliverRef.current); }, [draft]);
  const discard = useCallback((cid) => { haptic('tap'); draft.discard(cid); }, [draft]);

  const react = (m, emoji) => room.api('POST', `/api/rooms/${roomId}/messages/${m.id}/reactions`, { emoji })
    .then((out) => {
      const apply = (x) => (x.id === m.id ? { ...x, reactions: out.reactions } : x);
      setMessages((list) => list.map(apply));
      setSnap((s) => (s?.root ? { ...s, root: apply(s.root) } : s));
    })
    .catch((e) => toast(errorText(e), 'bad'));

  const decide = async (m, outcome, note) => {
    await room.api('POST', `/api/rooms/${roomId}/decisions`, { requestId: m.id, outcome, note });
    toast(t('mobile.room.decided'));
    onTurnChanged();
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

  // 북마크(나만 볼 수 있음): 글 번호만 이 폰에 저장하고, 알림 줄의 [보기]로 목록을 열어요.
  const toggleBookmark = async (m) => {
    const on = !room.bookmarks.has(roomId, m.id);
    setMenuId(null);
    try {
      await room.bookmarks.set(roomId, m.id, on);
      if (on) toast(t('mobile.room.bookmarked'), '', 5000, onBookmarks ? { label: t('nav.app.view'), onClick: onBookmarks } : null);
      else toast(t('chat.bookmarks.removed'));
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
    const el = scroller.current?.querySelector(`[id="m-${Number(id)}"]`);
    if (el) {
      const selected = byId.get(Number(id));
      if (fromSearch && (selected?.deleted || selected?.locked)) { toast(missing, 'bad'); return; }
      const reduce = prefersReducedMotion();
      el.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
      el.classList.add('focus');
      setTimeout(() => el.classList.remove('focus'), 3200);
      return;
    }
    if (source?.threadId && source.threadId !== threadId) { onThread(source.threadId, { focusId: Number(id) }); return; }
    if (threadId && !fromSearch) return;
    const version = ++loadVersion.current;
    jumping.current = version;
    try {
      const path = threadId ? `/api/rooms/${roomId}/threads/${threadId}` : `/api/rooms/${roomId}`;
      const out = await room.api('GET', `${path}?around=${Number(id)}&limit=${PAGE}`);
      if (version !== loadVersion.current) return;
      const list = (threadId ? out.replies : out.messages) || [];
      const found = list.find((message) => message.id === Number(id) && !isGone(message));
      if (!found || (fromSearch && (found.deleted || found.locked))) { toast(missing, 'bad'); return; }
      pendingJump.current = Number(id);
      nearBottom.current = false;
      setHistory(out.hasNewer);
      setHasMore(!!out.hasMore);
      setMessages((current) => receiveMessageWindow(current, list));
    } catch (e) {
      if (version === loadVersion.current) toast(errorText(e), 'bad');
    } finally {
      if (jumping.current === version) jumping.current = null;
    }
  };

  const openFile = async (m, f, blob) => {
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

  const onMenu = useCallback((m) => { if (!m.deleted) setMenuId(m.id); }, []);
  const closeMessageMenu = () => {
    if (changingMessage.current) return;
    setMenuId(null);
    setMessageChange(null);
  };
  const chooseMessageChange = (mode) => {
    if (!(mode === 'edit' ? mayEditOwnMessage(menu, changeScope) : mayChangeOwnMessage(menu, changeScope))) return;
    if (mode === 'delete') setDeleteAsk(menu); // 삭제는 확인 시트 [취소][삭제](Mac 확인 창과 같음, U-104)
    else setMessageChange({ mode, message: menu });
    setMenuId(null);
  };
  const [deleteAsk, setDeleteAsk] = useState(null);
  const deleteOwnMessage = async () => {
    const message = deleteAsk;
    if (!message || changingMessage.current) return;
    changingMessage.current = true;
    try {
      applyMessageUpdate(await submitOwnMessageChange(room, { ...changeScope, mode: 'delete', message, text: '', members: membersRef.current, dm: !!dm }));
      setDeleteAsk(null);
      haptic('ok');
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
    else if (id === 'pin') void pin(m, !pinnedIds.has(m.id));
    else if (id === 'pick') { const next = startPick(m); if (next) setPick(next); }
    else if (id === 'copy') { const ok = await copyText(activityPlainText(messageText(m, t), t)); toast(ok ? t('ai.task.copied') : t('chat.msg.copyFailed'), ok ? '' : 'bad'); }
  };
  const changeOwnMessage = async (text) => {
    if (!messageChange || changingMessage.current) return;
    changingMessage.current = true;
    try {
      applyMessageUpdate(await submitOwnMessageChange(room, {
        ...changeScope, ...messageChange, text, members: membersRef.current, dm: !!dm,
      }));
      setMessageChange(null);
    } finally {
      changingMessage.current = false;
    }
  };
  // 답장(인용): 메뉴의 "답장(인용)"과 글을 왼쪽으로 민 것이 같이 씁니다. 입력칸은 답장 대상이 생기면 스스로 포커스를 받습니다.
  // 답한 사람·봇을 입력칸 앞에 @로 넣어요(Mac 과 같음, roomDraft.js replyMentionPatch). 스레드를 열 때는 넣지 않아요(2026-12-14 소유자 결정).
  const reply = useCallback((x) => draft.edit({ replyTo: x, askTo: null, ...replyMentionPatch(draft.snapshot(), x, membersRef.current, me.id, { dm: !!snap?.room?.dm }) }), [draft, snap, me.id]);
  // [봇에게 묻기](Mac 과 같음, docs/features.md "봇"): 그 메시지를 인용하고 입력칸 앞에 "@내 봇"을 넣어요.
  // 방 본문은 인용 답장으로 걸고, 스레드는 인용 답장이 없어 인용 블록("> ")을 입력칸 앞에 넣어요. 내 봇이 쉬고 있으면(플랫폼 없음) 보이지 않아요.
  const meRow = members.find((x) => x.userId === me.id);
  const canAskBot = canWrite && !!meRow?.ai && meRow.ai !== 'none';
  const askBot = (m) => {
    const quote = threadId ? askBotQuote(authorOf(m, people.get(m.authorId)), activityPlainText(String(m.body || ''))) : '';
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
  const quickDecideStable = useStableCallback(quickDecide);
  // 판정할 사람이 스레드에 답글만 쓰고 아직 판정하지 않았으면(답글만으로는 판정이 끝나지 않음) 입력칸 위에 한 줄로 알리고, 누르면 채널의 판정 카드로 가요(Mac ThreadPanel 과 같음).
  // 내가 직접 쓴 답글에서 생긴 요청만(내 차례 목록의 direct, 내 AI 초안에서 생긴 요청에는 띄우지 않음).
  const openRequestId = threadId && onOpenRequest && canWrite && snap?.root && quickDecisionFor(snap.root, me.id)
    ? directOpenRequestId(snap.root.questionDecisions, turn.list?.decisions, me.id)
    : null;
  const closeStable = useStableCallback(closeQuestion);
  const jumpStable = useStableCallback(jump);
  const reviewDecision = useStableCallback((id) => onAskAi?.(id));
  const showReactors = useCallback((msg, r) => setReactors({ emoji: r.emoji, users: r.users }), []);

  const waiting = snap?.keyState === 'waiting';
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
      if (out?.members) setSnap((s) => (s?.room?.id === roomId && !s.root ? { ...s, room: out.room ? { ...s.room, ...out.room } : s.room, members: out.members, membersLite: out.membersLite, membersTotal: out.membersTotal } : s));
    } catch { /* 다음 알림·다시 열기에서 맞춰요 */ }
  };
  const lead = !threadId && snap?.room;
  const archived = !!snap?.room?.archived;
  // ---------- 방 머리 ⋯(U-096): 방 안에서 달리 닿지 않는 방 동작(Mac 머리 ⋯ 와 같은 목록, roomActions surface 'header') 위에 '이 화면' 묶음(방 안 찾기·작업 공간).
  // 채널 정보·파일·내 역할은 제목(방 정보 시트) 안, 내 봇은 봇 칩에서.
  const actions = useRoomActions({ c: app || { user: me } });
  const joined = snap?.me?.userId === me.id;
  const listRow = app?.rooms?.find((r) => r.id === roomId) || null;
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
  // ---------- 당겨서 다시 읽기(U-095): 글 목록 맨 아래에서 위로 밀어 올려요(새 글이 아래에 붙는 곳). 지난 기록을 보는 중이면 그 자리 주변을.
  const pullRoom = useCallback(async () => {
    if (accessLost.current) return;
    const latest = !newer.current;
    await load(latest, latest ? null : draft.position, true);
  }, [load, draft]);
  const pull = usePull(pullRoom, { edge: 'bottom' });
  // 방을 못 읽으면(연결은 됨) 앱 맨 위 안내 띠에 까닭 + ↻(= 다시 읽기). 끊겨 있으면 끊김 띠가 알려요.
  useScreenFail(active && problem && !offline ? problem : '', () => load());
  // 입력칸 위 상태 줄(@app/lib/statusLine.js, Mac Room StatusLine 과 같은 규칙): 봇끼리 대화 · 봇 답변 대기/준비 중을 " · " 로 이은 한 줄.
  // 봇 연결 대기(봇 주인이 꺼져 있음)는 오래 남는 안내라 글 아래 봇 줄(BotLines)에 그대로 둬요.
  // 지난 기록 창(hasNewer)에서도 모아요: 글 아래 봇 줄은 늘 진행 중 상태를 상태 줄에 맡기므로(Message liveInStatus), 여기서 빼면 아무 데도 안 보여요(Mac 과 같음).
  const chains = !threadId ? activeChains(shown) : [];
  const liveCalls = !threadId ? liveBotCalls(shown, (id) => people.get(id), (p) => !p || p.disabled || !['online', 'busy'].includes(p.aiMentionStatus)) : [];
  // say: 화면 읽기 프로그램에 알릴 글(숨은 요약). 답변 대기/준비처럼 자주 바뀌는 부분은 빼고 어떤 일이 진행 중인지만 적어요.
  const statusItems = [
    ...(chains.length ? [{ text: t('bots.core.chainLive'), say: t('bots.core.chainLive') }] : []),
    ...liveCalls.map((c) => {
      const bot = c.member ? botNameOf(c.member, t) : t('chat.msg.bot');
      return { text: t('chat.room.botCallLive', { bot, state: c.state === 'pending' ? t('chat.msg.waitingReply') : botCallStateText(c.state, { owner: c.member, mine: c.id === me?.id }, t) }),
        say: t('chat.room.botCallLive', { bot, state: t('chat.msg.waitingReply') }) };
    }),
  ];
  const statusLineText = statusText(statusItems);
  const statusSay = statusSummary(statusItems, list);

  // ---------- 공지(고정된 글, Mac Room 의 NoticeBar·머리 칩과 같은 규칙: @app/lib/notice.js)
  // 머리 아래 칩 줄의 [공지]를 누르면 공지 시트(전체 내용·다른 공지·[공지 숨기기]·[메시지로 이동]·[공지 내리기]). 아직 숨기지 않은 새 공지는 칩에 점.
  const notices = useMemo(() => (threadId ? [] : noticeList(snap?.pins)), [snap?.pins, threadId]);
  const noticeScope = `room:${roomId}`;
  const [foldedNotice, setFoldedNotice] = useState(() => loadFolded(noticeScope));
  useEffect(() => { setFoldedNotice(loadFolded(noticeScope)); }, [noticeScope]);
  const noticeChip = noticeChipFor(notices, foldedNotice);
  const [noticeOpen, setNoticeOpen] = useState(false);
  const [noticeSel, setNoticeSel] = useState(null);
  const noticeCur = pickNotice(notices, noticeSel);
  const pinnedIds = useMemo(() => new Set((snap?.pins || []).map((p) => p.messageId)), [snap?.pins]);
  const foldNotice = () => { const id = notices[0]?.messageId ?? null; saveFolded(noticeScope, id); setFoldedNotice(id); setNoticeOpen(false); };
  // 공지로 올리기·내리기(Mac 과 같은 요청·같은 알림)
  const pin = async (m, on) => {
    try {
      const out = await room.api('POST', `/api/rooms/${roomId}/messages/${m.id}/pin`, { on });
      if (Array.isArray(out?.pins)) setSnap((s) => (s && !s.root ? { ...s, pins: out.pins } : s));
      haptic('ok');
      toast(on ? t('nav.app.pinned', { where: roomWord(snap?.room, '', t) }) : t('nav.app.unpinned'));
    } catch (e) { toast(errorText(e), 'bad'); }
  };

  // ---------- 진행 단계(Mac 머리의 단계 칩 메뉴와 같은 항목): 단계 보기 · 봇 지침 보기 · 진행 단계 바꾸기(PATCH stage)
  const stageRoom = lead && !dm && snap.room.kind === 'feature' ? snap.room : null;
  const stageNow = stageRoom ? stageOf(stageRoom) : null;
  const stageAt = stageRoom ? Math.max(0, roomStages(stageRoom).findIndex((s) => s.id === stageRoom.stage)) : 0; // 머리·시트의 번호는 새 채널 화면의 단계 목록처럼 1·2·3
  const stageName = stageNow ? t('mobile.room.stageSub', { n: stageAt + 1, name: stageLabelOf(stageNow, t) }) : '';
  // 머리 둘째 줄(B5): 구성원 수 · 지금 진행 단계. 제목을 누르면 채널 정보, 단계 보기·바꾸기는 정보 안 '진행 단계' 줄에서.
  const sub = threadId ? snap?.room?.title || '' : dm ? t('nav.lists.dm') : snap ? [t('room.members.head', { n: roster.lite ? roster.total : snap.members?.length || 0 }), stageName].filter(Boolean).join(' · ') : '';
  const [stageOpen, setStageOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  // 단계 담당자 지목 알림으로 열었으면(openStage) 채널을 받아 온 뒤 진행 단계 시트를 한 번 띄워요(담당자 수락·거절 자리, Mac 은 진행 현황).
  const stageAsked = useRef(false);
  useEffect(() => { if (openStage && stageRoom && !stageAsked.current) { stageAsked.current = true; setStageOpen(true); } }, [openStage, stageRoom]);
  const changeStage = async (id) => {
    if (!stageRoom || id === stageNow?.id) { setStageOpen(false); return; }
    try {
      await room.api('PATCH', `/api/rooms/${roomId}`, { stage: id });
      setSnap((s) => (s?.room ? { ...s, room: { ...s.room, stage: id } } : s));
      haptic('ok');
      setStageOpen(false);
    } catch (e) { toast(errorText(e), 'bad'); }
  };

  // ---------- 메시지 선택(Mac 고르기 모드, @app/lib/pick.js): 글을 눌러 고르고 아래 줄에서 [복사]. 고르는 동안 입력칸은 숨기기만 해요(쓰던 글이 남게).
  const [pick, setPick] = useState(null);
  useEffect(() => { if (pick) { const next = prunePick(pick, byId); if (next !== pick) setPick(next); } }, [byId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setPick(null); }, [roomId, threadId]);
  const picked = useMemo(() => (pick ? pickedQuotes(pick.ids, byId) : []), [pick, byId]);
  const togglePicked = (m) => { haptic('select'); setPick((cur) => togglePick(cur, m, shown, byId)); };
  // [사람에게 질문](Mac 고르기 줄과 같은 자리·같은 이름, U-104): 고른 글을 인용 블록으로 입력칸 앞에 넣고 질문 모드를 켜요.
  // 물을 사람이 없거나 쓸 수 없는 곳이면 흐리게 두고 까닭 한 줄(Mac askBlock 과 같은 말)
  const [askReq, setAskReq] = useState(0);
  const askNobody = !askableMembers(members.filter((x) => x.userId !== me.id && x.name && !x.disabled)).length;
  const askBlock = !canWrite ? t('chat.room.cantPost', { where: thisRoom(snap?.room || {}, '에는', t), dm: !!dm }) : askNobody ? t('chat.room.noOneToAsk') : ''; // hangul-ok: josa arg of the core helper
  const askPicked = () => {
    if (!picked.length || askBlock) return;
    const quote = picked.map((q) => askBotQuote(q.author, q.text)).join('');
    const cur = draft.snapshot();
    draft.edit({ text: `${quote}${cur.text || ''}`, aiPicks: (cur.aiPicks || []).map((x) => ({ ...x, start: x.start + quote.length, end: x.end + quote.length })), replyTo: null });
    haptic('tap');
    setPick(null);
    setAskReq((n) => n + 1);
  };
  const copyPicked = async () => {
    const ok = await copyText(quotesText(picked));
    toast(ok ? t('chat.room.copied', { n: picked.length }) : t('chat.room.copyFailed'), ok ? '' : 'bad');
    if (ok) setPick(null);
  };

  return (
    <>
    <div className="screen room-screen" inert={active && searchOpen ? true : undefined}>
      <Header
        backBadge={backBadge}
        wide={!!lead}
        title={lead ? <RoomDetailsButton info={snap.room} sub={sub} open={detailsOpen} onClick={() => setDetailsOpen(true)} /> : title}
        sub={lead ? null : sub}
        onBack={onBack}
        right={<>
          {archived && lead ? <span className="room-archived-chip">{t('chat.room.archived')}</span> : null}
          {/* 방 머리는 제목(누르면 정보) + ⋯ 하나(B5): 내 봇 칩은 입력칸 아래 줄로 옮겼어요. 방 안 찾기·작업 공간은 ⋯ 맨 위 '이 화면'. 스레드는 찾기 하나 */}
          {menuRow ? <IconButton icon="More" label={t('chat.room.more')} onClick={openRoomMenu} />
            : joined ? <IconButton icon="Search" label={threadId ? t('mobile.search.inThread') : t('mobile.search.inRoom')} onClick={(event) => { searchOpener.current = event.currentTarget; setSearchOpen(true); }} /> : null}
          {!menuRow && lead && !dm && onAskAi ? <IconButton icon="Bot" label={t('chat.approval.workArea')} onClick={() => onAskAi()} size={24} /> : null}
        </>}
      />
      {showBotChip ? <BotSetupSheet open={active && botOpen} onClose={() => setBotOpen(false)} room={room} roomId={roomId} info={snap.room} mine={meRow} botPlatform={botPlatform} options={botOpts}
        onMemory={onMemory} onChanged={refreshHead} toast={toast} /> : null}
      {lead ? <RoomDetails key={roomId} room={room} roomId={roomId} userId={me.id} snapshot={snap}
        open={active && detailsOpen} startInvite={inviteFirst} onClose={() => { setDetailsOpen(false); setInviteFirst(false); }} onProfile={onProfile} messages={shown} toast={toast} onBookmarks={onBookmarks} onLeft={onLeft}
        onSettings={onSettings} onThread={(id) => onThread(id)} stage={stageNow ? { name: stageName, open: () => setStageOpen(true) } : null}
        onJump={id => { void jump(id, null, true); }} /> : null}
      {/* 머리 아래 공지 칩(Mac 머리글의 공지 칩): 공지가 있으면 [공지](숨기지 않은 새 공지는 점). 진행 단계는 머리 둘째 줄과 정보 화면으로 옮겼어요(B5). */}
      {noticeChip ? (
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
      <div className={`msg-area${pick ? ' picking' : ''}`}>
        <div className="scroll messages" ref={scroller} onScroll={onScroll} {...pull.bind}>
          {/* 못 읽었을 때: 까닭과 ↻ 는 앱 맨 위 안내 띠 하나(끊겨 있으면 끊김 띠가 앞서요). 가운데는 빈 대화 그대로(B5), 아래로 당겨도 다시 읽어요. */}
          {!snap && !problem ? <Skeleton rows={7} kind="messages" label={t('mobile.room.loadingMsgs')} /> : null}
          {hasMore ? <div className="older" aria-live="polite"><LoadingLine active={older} text={t('chat.room.loadingOlder')} idle={t('mobile.room.pullOlder')} /></div> : null}
          {snap && !hasMore && !threadId && !rendered.length ? (
            <div className="room-intro">
              {dm ? <Avatar id={dm.userId} name={snap.room.title} tone={dm.tone} photoV={dm.photoV} size="xl" /> : <Avatar id={roomId} name={title} channel size="xl" />}
              <p className="room-intro-title">{dm ? snap.room.title : `# ${title}`}</p>
              <p className="room-intro-text">{dm ? t('mobile.room.firstMsgDm', { title: snap.room.title }) : snap.room.description || t('mobile.room.firstMsg')}</p>
              {/* 빈 채널(소유자 결정 MX-P05, Mac 과 같게): [첫 메시지 쓰기] · [사람 초대](채널만) */}
              {canWrite ? (
                <div className="room-intro-actions">
                  <button type="button" className="btn sm primary" onClick={(e) => { haptic('tap'); e.currentTarget.closest('.screen')?.querySelector('.composer textarea')?.focus(); }}>{t('chat.room.firstMessage')}</button>
                  {!dm && lead ? <button type="button" className="btn sm" onClick={() => { haptic('tap'); setInviteFirst(true); setDetailsOpen(true); }}>{t('chat.room.invite')}</button> : null}
                </div>
              ) : null}
            </div>
          ) : null}
          {waiting ? <p className="key-wait"><Icon.Lock size={16} /> {t('misc.locked.longWaiting')}</p> : null}
          {snap && shown.length > 0 && !hasMore && !threadId && snap.room.description ? <p className="room-context">{snap.room.description}</p> : null}
          {rendered.map((m, i) => {
            const prev = rendered[i - 1];
            const newDay = !prev || dayKey(prev.createdAt) !== dayKey(m.createdAt);
            const unread = !threadId && unreadFrom.current && m.id === unreadFrom.current;
            const node = (
              <Message
                m={m} room={room} roomId={roomId} place={roomKind(snap.room)} channel={snap.room?.title || ''} canPublishActivity={canWrite && !snap.room?.dm} canPost={canWrite} toast={toast} active={active} me={me} names={names} byId={byId} people={people} letters={letters} inThread={!!threadId}
                cont={!newDay && !unread && continues(prev, m)} root={!!threadId && i === 0}
                afterDraft={!newDay && !unread && !!prev && m.meta?.draftId != null && prev.id === m.meta.draftId}
                replyAbove={!!prev && m.meta?.replyTo === prev.id}
                stamp={stampOf(m, rendered[i + 1])}
                openedAt={openedAt.current}
                mine={MINE[(turn.questions.has(m.id) ? 2 : 0) + (turn.decisions.has(m.id) ? 1 : 0)]}
                remembered={m.authorIsAi && m.authorId === me.id ? remembered.get(m.id) || null : null} onForget={forgetLine}
                onMenu={onMenu} onReply={threadId ? null : reply} onThread={openThread} onReact={reactStable} onFile={openFileStable}
                onReviewDecision={onAskAi && !dm ? reviewDecision : null} onDecide={decideStable} onQuickDecide={canWrite ? quickDecideStable : null} onAnswer={answer} onClose={closeStable} onJump={jumpStable} onProfile={onProfile}
                onRetry={retry} onDiscard={discard} onReactors={showReactors}
              />
            );
            // 날짜 줄은 가는 선 + 가운데 글자, 새 메시지 줄은 강조색 선 + 오른쪽 '새 메시지'(room.css).
            // 이어 쓴 글은 머리(아바타·이름·시각)를 생략하고, 바로 위 글에 답한 글은 답장 머리를 생략합니다.
            return (
              <React.Fragment key={m.cid || m.id}>
                {newDay ? <div className="day" role="separator"><span>{dayLabel(m.createdAt)}</span></div> : null}
                {unread ? <div className="unread-line" role="separator"><span>{t('mobile.room.newMessages')}</span></div> : null}
                {/* 고르는 동안: 글 줄 전체가 고르기 단추(왼쪽 동그라미), 글 안 단추는 누르지 않아요(room.css .pick-wrap) */}
                {pick && !threadId ? (
                  <div className={`pick-wrap${pick.ids.includes(m.id) ? ' on' : ''}${pickable(m) ? '' : ' off'}`}>
                    {pickable(m) ? (
                      <button type="button" className="pick-row" aria-pressed={pick.ids.includes(m.id)} aria-label={`${authorOf(m, people.get(m.authorId), t)}: ${messageText(m, t).slice(0, 80)}`} onClick={() => togglePicked(m)}>
                        <span className="pick-mark" aria-hidden="true">{pick.ids.includes(m.id) ? <Icon.Check size={14} sw={2.4} /> : null}</span>
                      </button>
                    ) : null}
                    {node}
                  </div>
                ) : node}
                {threadId && i === 0 ? <div className="thread-sep" role="separator"><span>{t('chat.msg.repliesN', { n: messages.filter((x) => !isGone(x) && !x.concealed).length })}</span></div> : null}
              </React.Fragment>
            );
          })}
          {hasNewer ? <button type="button" className="history-latest link-btn" onClick={() => {
            nearBottom.current = true;
            draft.position = null;
            initialPosition.current = null;
            load(true);
          }}>{t('mobile.room.toLatest')} <Icon.Down size={15} /></button> : null}
          {pull.indicator}
        </div>
        {below && !hasNewer ? (
          <button type="button" className={`to-bottom${below > 0 ? ' has-new' : ''}`} onClick={toBottom} aria-label={below > 0 ? t('mobile.room.toBottomNew', { n: below }) : t('mobile.room.toBottom')}>
            <Icon.Down size={18} />{below > 0 ? <span>{t('mobile.room.newBelow', { n: below })}</span> : null}
          </button>
        ) : null}
      </div>
      {archived ? (
        <div className="room-archived-note" role="status">
          <b>{t('chat.room.archivedNote')}</b>
          {canUnarchive ? <button type="button" className="btn sm" onClick={() => { haptic('tap'); actions.run(menuRow, 'unarchive'); }}>{t('chat.room.unarchive')}</button> : null}
        </div>
      ) : snap?.room?.dmUnavailable ? <p className="dm-unavailable" role="status">{t('chat.room.dmUnavailable')}</p> : snap ? (
        <>
        {/* 입력칸 위 상태 줄(Mac StatusLine 과 같은 규칙): 봇끼리 대화·봇 답변 대기/준비 중을 목록 안 줄 대신 한 줄에 모아요.
            상태가 있을 때만 줄 높이를 확보하고, 비어 있으면 입력칸을 목록 가까이에 둬요. 스레드는 글 아래 그대로. */}
        {!threadId ? (
          <>
          {/* 보이는 줄은 글이 자주 바뀌어 알림을 끄고(aria-live="off"), 화면 읽기 프로그램에는 옆의 숨은 요약만 알려요(일이 시작되고 끝날 때만 바뀜) */}
          <div className="status-line" aria-live="off" title={statusLineText || undefined}>
            {statusLineText ? <Spinner small accent /> : null}
            {statusLineText ? <span className="status-text">{statusLineText}</span> : null}
            {/* [멈추기] 하나로 지금 이어지는 봇끼리 대화 줄기를 모두 멈춰요(대화 구성원 누구나, 한 요청·안내 줄 하나) */}
            {canWrite && chains.length ? (
              <Busy className="link-btn status-act" onError={(e) => toast?.(errorText(e), 'bad')} onClick={() => room.api('POST', `/api/rooms/${roomId}/bot-chain/stop`, chainStopBody(chains))}>{t('bots.core.chainStop')}</Busy>
            ) : null}
          </div>
          <span className="sr-only" role="status">{statusSay}</span>
          </>
        ) : openRequestId ? (
          <div className="status-line" role="status" title={t('chat.threadPanel.decisionLeft')}>
            <span className="status-text">{t('chat.threadPanel.decisionLeft')}</span>
            <button type="button" className="link-btn status-act" onClick={() => { haptic('tap'); onOpenRequest(openRequestId); }}>{t('chat.msg.qs.goDecide')}</button>
          </div>
        ) : null}
        {pick ? (
          <div className="pick-bar" role="region" aria-label={t('chat.room.pickBar')}>
            <div className="pick-bar-row">
              <span className="pick-count" aria-live="polite">{tSlots(t, 'chat.room.pickCount', { count: <b>{t('chat.room.pickN', { n: picked.length })}</b> })}</span>
              <span className="grow" />
              {/* 아이콘 단추 둘(B5): 사람에게 질문 · 복사. 이름은 읽어 주는 이름표 */}
              <button type="button" className="icon-btn" aria-label={t('chat.room.askPerson')} aria-disabled={!picked.length || !!askBlock || undefined} onClick={askPicked}><Icon.Question size={22} /></button>
              <button type="button" className="icon-btn" aria-label={t('chat.room.copy')} disabled={!picked.length} onClick={copyPicked}><Icon.Copy size={22} /></button>
              <button type="button" className="btn sm text" onClick={() => { haptic('tap'); setPick(null); }}>{t('common.cancel')}</button>
            </div>
            {pick.notice ? <p className="pick-note" role="status">{pick.notice}</p> : null}
            {askBlock ? <p className="pick-note" role="status">{t('chat.room.askPersonNote', { block: askBlock })}</p> : null}
          </div>
        ) : null}
        {/* 내 글 고치기(B5): 입력칸 자리에서. 쓰던 새 글은 아래 입력칸에 그대로 남아요(고치는 동안 숨기기만) */}
        {messageChange && !pick ? (
          <MobileMessageEdit key={`${messageChange.message.id}:${messageChange.mode}`} change={messageChange} canWrite={canWrite} onApply={changeOwnMessage} onCancel={() => { if (!changingMessage.current) setMessageChange(null); }}
            answers={messageChange.mode === 'edit' ? editAnswers(byId.get(messageChange.message.id) || messageChange.message, all, { now: roomNow() }) : null}
            recall={(text) => editPicks(byId.get(messageChange.message.id) || messageChange.message, editText(text), membersRef.current, me.id, !!dm).aiMentions || []} />
        ) : null}
        <div style={{ display: pick || messageChange ? 'none' : 'contents' }}>
        <Composer
          bot={showBotChip ? <BotChip ai={botAi} ais={macAis} opts={botOpts.opts} open={botOpen} onOpen={() => setBotOpen(true)} /> : null}
          also={threadId ? <label className={`also-toggle${alsoChannel ? ' on' : ''}`}><input type="checkbox" role="switch" checked={alsoChannel} onChange={(e) => { haptic('select'); setAlsoChannel(e.target.checked); }} /><Icon.Channels size={16} /><span>{t('composer.alsoChannel')}</span></label> : null}
          room={room} roomId={roomId} draft={draft} members={members} onMentionNeed={roster.want} waiting={namesWait} me={me} autoFocus={focusTick}
          thread={!!threadId} dm={!!dm} onSend={send} onPost={post} onOpenFile={setFile} toast={toast} roomBot={roomBot.state} offline={offline} askReq={askReq}
        />
        </div>
        </>
      ) : !problem || offline ? (
        // 처음 불러오는 동안에도 입력칸 자리(위 상태 줄 포함)는 같은 모양으로 둬요(글이 오면 아래가 밀려 올라가지 않게). 누를 수 없는 그림이에요.
        <>
        {!threadId ? <div className="status-line" aria-hidden="true" /> : null}
        <div className="composer composer-wait" aria-hidden="true">
          <div className="composer-card">
            <span className="composer-wait-text">{threadId ? t('composer.ph.reply') : t('composer.ph.message')}</span>
            <div className="composer-tools"><span className="icon-btn"><Icon.Plus size={20} /></span></div>
          </div>
        </div>
        </>
      ) : null}
      <Sheet
        open={active && !!(menu || report)} onClose={() => { setReport(null); closeMessageMenu(); }}
        title={report ? t('chat.report.message') : menu ? t('mobile.room.messageOf', { name: authorOf(menu, people.get(menu.authorId), t) }) : ''}
      >
        {report && <ReportForm target={report} api={(...args) => room.api(...args)} onSent={(saved) => {
          setReport((current) => current === report ? null : current);
          toast(t('chat.report.received', { id: saved.id }));
        }} />}
        {menu && !menu.deleted && !menu.locked ? (() => {
          // 길게 누르기 시트(B5, Claude·Slack 모바일처럼): 맨 위 반응 한 줄(끝 [+]는 전체 이모지) → 아이콘 단추 셋(스레드 답글·복사·봇에게 묻기) → 나머지 줄.
          // 인용 답장은 글을 밀어서 해요. 밀기를 쓸 수 없는 화면 읽기 기능에는 같은 동작을 숨은 줄로 남겨요.
          const items = msgItems(menu);
          const quick = MSG_QUICK.map((id) => items.find((x) => x.id === id)).filter(Boolean);
          const react = items.find((x) => x.id === 'react');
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
                  {react ? <button type="button" className="react-btn react-more" aria-label={react.label} onClick={() => run('react')}><Icon.Plus size={20} /></button> : null}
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
        {menu?.locked ? <p className="sheet-note">{t('mobile.room.lockedNote')}</p> : null}
      </Sheet>
      <ConfirmSheet open={active && !!deleteAsk} onClose={() => setDeleteAsk(null)} title={t('mobile.room.askDelete')} note={t(dm ? 'mobile.edit.deleteInDm' : 'mobile.edit.deleteInChannel')}
        confirm={t('misc.msg.delete')} danger onConfirm={deleteOwnMessage} onError={(e) => { setDeleteAsk(null); toast(errorText(e), 'bad'); }} />
      {/* 반응한 사람(반응 칩 길게 누르기, U-104) */}
      <Sheet open={active && !!reactors} onClose={() => setReactors(null)} title={reactors ? t('mobile.room.reactorsTitle', { emoji: reactors.emoji }) : ''}>
        {reactors ? (
          <ul className="rows sheet-people">
            {reactors.users.map((u) => {
              const p = people.get(u.id);
              return (
                <li key={u.id}>
                  <button type="button" className="sheet-person" onClick={() => { setReactors(null); onProfile?.({ ...(p || {}), id: u.id, name: u.name }); }}>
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
          <EmojiPicker quickCount={EMOJI_QUICK_MAX} quickFit selected={new Set((moreReact.reactions || []).filter(value => value.users.some(user => user.id === me.id)).map(value => value.emoji))}
            onPick={emoji => { haptic('select'); react(moreReact, emoji); setMoreReact(null); }} />
        ) : null}
      </Sheet>
      {/* 공지 시트(Mac 공지 줄을 펼친 것과 같은 내용·단추) */}
      <Sheet open={active && noticeOpen && !!noticeCur} onClose={() => setNoticeOpen(false)} title={t('chat.room.notice')}>
        {noticeCur ? (
          <>
            <p className="notice-who">{noticeWho(noticeCur)}</p>
            <div className="notice-full">
              {noticeCur.locked ? <p className="notice-locked">{LOCKED_LONG[noticeCur.locked] || LOCKED_LONG.failed}</p>
                : <Markdown text={renderL10n({ text: noticeCur.full || noticeCur.body, l10n: noticeCur.l10n }, t)} names={names} me={me.name} />}
            </div>
            {notices.length > 1 ? (
              <section className="notice-others" aria-label={t('chat.room.otherNotices')}>
                <h3>{t('chat.room.otherNotices')}</h3>
                {notices.filter((p) => p !== noticeCur).map((p) => (
                  <button key={p.messageId} type="button" className="nav-row" onClick={() => { haptic('select'); setNoticeSel(p.messageId); }}>
                    <span className="nav-text"><span className="nav-title">{noticeLine(p)}</span><span className="nav-sub">{noticeWho(p)}</span></span>
                    <Icon.Right size={16} />
                  </button>
                ))}
              </section>
            ) : null}
            <div className="sheet-actions notice-actions">
              <button type="button" className="btn text lg" onClick={() => { haptic('tap'); foldNotice(); }}>{t('chat.room.hideNotice')}</button>
              <button type="button" className="btn lg" onClick={() => { haptic('tap'); setNoticeOpen(false); void jump(noticeCur.messageId, null, true); }}>{t('chat.room.toMessage')}</button>
            </div>
            {canWrite ? <SheetAction icon="Megaphone" onClick={async () => { const cur = noticeCur; setNoticeSel(null); if (notices.length <= 1) setNoticeOpen(false); await pin({ id: cur.messageId }, false); }}>{t('chat.room.unpin')}</SheetAction> : null}
          </>
        ) : null}
      </Sheet>
      {/* 진행 단계 시트(Mac 단계 칩 메뉴): 단계마다 번호·이름·담당 역할, 지금 단계에 체크. 쓸 수 있으면 눌러 바꾸고, 봇 지침이 있으면 [봇 지침 보기] */}
      <Sheet open={active && stageOpen && !!stageRoom} onClose={() => setStageOpen(false)} title={t('room.dlg.stages')}>
        {stageRoom ? (
          <>
            {active && stageOpen && canWrite && <StageAssignment key={`${roomId}:${stageRoom.stageSeq}:${stageNow.assignment?.revision ?? 0}`}
              snap={{ ...snap, messages: shown }} user={app?.user} stage={stageNow} room={room} toast={toast} refresh={refreshHead}
              onUpdate={updated => setSnap(s => s?.room?.id === roomId && s.room.stageSeq === stageRoom.stageSeq
                && (stageOf(s.room).assignment?.revision ?? 0) < (stageOf(updated).assignment?.revision ?? 0)
                ? { ...s, room: { ...s.room, ...updated } } : s)}
              onJump={id => { setStageOpen(false); setDetailsOpen(false); void jump(id, null, true); }} />}
            <p className="sheet-label">{canWrite ? t('chat.room.changeStage') : t('chat.room.viewStages')}</p>
            {roomStages(stageRoom).map((st, i, all) => {
              const on = st.id === stageNow?.id;
              // 끝난 단계: 그 단계를 떠날 때의 담당자(있었으면)를 역할 옆에 남겨요(Mac 단계별 작업 관리와 같음).
              const pastOwner = i < all.findIndex(x => x.id === stageNow?.id) ? pastOwnerName(st, snap?.members, t) : '';
              const body = (
                <>
                  <span className={`stage-n${on ? ' now' : ''}`} aria-hidden="true">{i + 1}</span>
                  <span className="sheet-item-text"><span>{stageLabelOf(st, t)}</span><small>{[rolesText(st, i === all.length - 1), pastOwner && t('flow.assignment.pastOwner', { name: pastOwner })].filter(Boolean).join(' · ')}</small></span>
                  {on ? <Icon.Check size={18} className="choice-mark" /> : null}
                </>
              );
              return canWrite ? (
                <Busy key={st.id || i} className={`sheet-item has-sub stage-item${on ? ' on' : ''}`} role="menuitemradio" aria-checked={on} onClick={() => changeStage(st.id)}>{body}</Busy>
              ) : <div key={st.id || i} className={`sheet-item has-sub stage-item${on ? ' on' : ''}`}>{body}</div>;
            })}
            {stageRoom.aiGuide || stageRoom.aiGuideLocked ? <SheetAction icon="Doc" onClick={() => { setStageOpen(false); setGuideOpen(true); }}>{t('chat.room.viewGuide')}</SheetAction> : null}
          </>
        ) : null}
      </Sheet>
      <Sheet open={active && guideOpen && !!stageRoom} onClose={() => setGuideOpen(false)} title={t('room.dlg.botGuide')}>
        {stageRoom?.aiGuideLocked ? <p className="sheet-note">{LOCKED_LONG[stageRoom.aiGuideLocked] || LOCKED_LONG.failed}</p>
          : stageRoom?.aiGuide ? <div className="guide-full"><Markdown text={stageRoom.aiGuide} names={names} me={me.name} /></div> : null}
      </Sheet>
      {file ? <FileViewer file={file} onClose={() => setFile(null)} /> : null}
      {app ? actions.elements : null}
    </div>
      <RoomMessageSearch room={room} roomId={roomId} threadId={threadId} spaceId={spaceId} userId={me.id} dm={!!dm} open={active && searchOpen} members={members} roomTitle={threadId ? '' : title}
        onClose={() => setSearchOpen(false)} onSelect={(id) => { void jump(id, null, true); }} />
    </>
  );
}

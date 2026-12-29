// 홈 대시보드(막대의 홈, 2026-12-03 사용자 결정)의 순수 계산. Mac(components/HomeBoard.jsx)과 폰(mobile/src/ui/Home.jsx)이 같은 규칙을 써요.
// 홈은 둘째 칸 목록 없이 오른쪽 화면 전체에 섹션으로 보여요.
// 줄: 내 메모(한 줄 전체) / 안 읽은 것 · 채널 · 다이렉트 메시지 · 에이전트(같은 너비 네 칸, 좁으면 두 칸·한 칸) /
// 서비스 봇(한 줄 전체, 내 확인 필요 → 진행 중·기다리는 중 · 다가오는 예정 · 최근 결과, lib/serviceBots.js).
// 채널·다이렉트 메시지는 최근 BOARD_MAX 개, 에이전트는 손이 가야 할 것을 먼저 두고 최근 것으로 BOARD_MAX 개까지 채워요.
// 시험: test/homeBoard.test.mjs
import { cardLine, plainPreview } from '../../core/notificationPreview.mjs';
import { authorLabelOf, svcNameOf } from '../../core/botName.mjs';
import { systemLine } from '../../core/systemText.mjs';
import { countsUnread } from '../../electron/notifyRules.mjs';
import { isGone, lockedText } from './locked.js';
import { handFormatted, intlLocale } from './format.js';
import { t } from '../../core/i18n/index.mjs';
import { stageLabelOf } from './stages.js';
import { messageText, LAST_PREVIEW_MAX } from '../../core/l10n.mjs';
import { mentionCount } from './aiRooms.js';
import { rowFailed } from './soloList.js';

/** 첫 로그인 안내: 연결 확인(window.room.checkAi 결과)이 끝났고 연결한 에이전트가 하나도 없을 때만(확인 전에는 깜빡이지 않게 false) */
export const needsAgentConnect = (check) => !!check && !Object.values(check).some((s) => s?.connected);

/** 섹션마다 먼저 보이는 줄 수(Mac·폰 같음). 더 있으면 머리의 [모두 보기]로 그 자리에서 펼치거나 목록으로 가요 */
export const BOARD_MAX = 5;
export const BOARD_SHOWN = 5;

/** 방의 마지막 시각(최근순 정렬과 같은 값) */
export const roomWhen = (r) => r?.last?.createdAt || r?.activeAt || r?.updatedAt || '';

/** 방 목록 줄의 "나를 멘션한 메시지" 수(안 읽은 것만, 서버가 셈. 예전 서버면 0). 막대 줄의 @ 표시(aiRooms.js mentionCount)와 같은 값에서 음수만 0으로 */
export const roomMentions = (r) => Math.max(0, mentionCount(r));

/** 홈의 '안 읽은' 방: 알림을 켠 채 안 읽은 글이 있거나 내 판정을 기다리는 방(막대 배지·예전 홈의 안 읽은 것과 같은 규칙).
 *  나를 멘션한 안 읽은 메시지가 있는 방은 알림을 꺼 두었어도 넣어요(나를 부른 것은 놓치지 않게). */
export const roomNeedsLook = (r) => (countsUnread(r) && (r.unread || 0) > 0) || (r.openRequests || 0) > 0 || roomMentions(r) > 0;

const joinedRooms = (rooms) => (rooms || []).filter((r) => r && r.joined && !r.archived);
const newestFirst = (a, b) => String(roomWhen(b)).localeCompare(String(roomWhen(a)));

/** '안 읽은 것' 카드: 채널·다이렉트 메시지를 가리지 않고 안 읽은 방(예전 둘째 칸 홈의 안 읽은 것과 같은 방), 최근 것부터. 수는 자르지 않아요(카드 안에서 스크롤). */
export function boardUnread(rooms = []) {
  // 나를 멘션한 방을 먼저(내가 답할 것), 그 안에서는 최근 것부터. 질문만 남은 방은 '나에게 온 질문' 카드가 세요(숫자 카드 0인데 줄이 보이지 않게).
  return joinedRooms(rooms).filter((r) => (countsUnread(r) && (r.unread || 0) > 0) || roomMentions(r) > 0).sort((a, b) => (roomMentions(b) > 0) - (roomMentions(a) > 0) || newestFirst(a, b));
}

/** '채널'·'다이렉트 메시지' 카드: 그 종류에서 가장 최근의 max 개(안 읽은 수는 줄의 배지로). kind: 'channel' | 'dm' */
export function boardRecent(rooms = [], kind = 'channel', max = BOARD_MAX) {
  return joinedRooms(rooms).filter((r) => (kind === 'dm' ? !!r.dm : !r.dm)).sort(newestFirst).slice(0, Math.max(0, max));
}

/** 줄의 마지막 글 한 줄(폰 대화 목록 줄과 같은 정리): 채널은 "글쓴이: 내용", 다이렉트 메시지는 내용만. 내용은 보는 사람 언어로(core/l10n.mjs messageText) */
export function roomPreview(r) {
  const last = r?.last;
  if (!last || isGone(last)) return r?.description || t('room.noMessages');
  if (last.locked) return lockedText(last);
  if (last.kind === 'system') return systemLine(last, t, { name: last.authorName, stageLabel: (label) => stageLabelOf({ label }, t), channel: r.title }); // channel: 채널 봇 글의 {channel}
  const who = !r.dm && (svcNameOf(last) || last.authorName) ? `${authorLabelOf(last, null, t)}: ` : ''; // 서비스 봇 글은 봇 이름, 사람의 봇 글은 서버가 실은 별칭, 없으면 "○○님의 봇"(폰 대화 목록과 같게)
  const body = plainPreview(cardLine(last, messageText(last, t, LAST_PREVIEW_MAX))).replace(/\s+/g, ' ').trim();
  return `${who}${body || t('room.attachment')}`;
}

/**
 * 에이전트 섹션의 작업: 손이 가야 할 것(답을 기다림·실패·새 답이 와 읽지 않음)을 먼저, 그다음 최근에 쓴 작업으로 max 개까지.
 * 보관한 작업은 빼요. 같은 무리 안에서는 최근 것부터.
 * rows: 작업 목록 줄({ key, at, archived, unreadReply|unread, busy }) · waiting: Map(작업 키 → 기다리는 까닭) · failed: { 작업 키: 까닭 }
 * → [{ row, need: 'wait' | 'failed' | 'unread' | '' }]
 */
export function boardAgents(rows = [], { waiting = new Map(), failed = {}, max = BOARD_MAX } = {}) {
  const need = (r) => (waiting?.has?.(r.key) ? 'wait' : rowFailed(r, failed) && !r.busy ? 'failed' : r.unreadReply || r.unread ? 'unread' : '');
  const list = (rows || []).filter((r) => r && r.key && !r.archived).sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
  const marked = list.map((row) => ({ row, need: need(row) }));
  return [...marked.filter((x) => x.need), ...marked.filter((x) => !x.need)].slice(0, Math.max(0, max));
}

/** 홈 머리의 날짜 제목: "12월 5일 토요일" */
export const boardDate = (now = new Date()) => (handFormatted()
  ? `${t('time.monthDay', { m: now.getMonth() + 1, d: now.getDate() })} ${t(`time.weekday.${now.getDay()}`)}`
  : new Intl.DateTimeFormat(intlLocale(), { weekday: 'long', month: 'long', day: 'numeric' }).format(now));

const WAIT_KINDS = ['approval', 'question', 'plan', 'form'];
const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
/**
 * 채널 작업 공간으로 옮긴 작업 가운데 그 채널에서 내 승인·답을 기다리는 줄에 asked 를 붙여요(없으면 받은 배열 그대로). 홈의 작업은 waiting(작업 키)으로 알지만 채널의 요청은 방 번호로 와요.
 * asks: 이 Mac 의 요청 { roomId, ai } 이나 폰의 요청 { scope: { kind: 'room', roomId }, ai }. 서비스 봇의 것은 그 채널의 작업이 아니라 빼요
 */
export function withRoomAsks(rows, asks = []) {
  const list = rows || [];
  const at = (roomId, ai) => `${Number(roomId)}:${ai || ''}`;
  const held = new Set((asks || []).filter((a) => a && !a.svcBot && a.kind !== 'mentionReply' && (a.context?.kind || 'chat') === 'chat' && typeof (a.scope ? a.scope.kind === 'room' && a.scope.roomId : a.roomId) === 'number').map((a) => at(a.scope ? a.scope.roomId : a.roomId, a.ai)));
  const asked = (r) => !!r?.channel && (held.has(at(r.channel.roomId, r.ai)) || held.has(at(r.channel.roomId, '')));
  return held.size && list.some(asked) ? list.map((r) => (asked(r) ? { ...r, asked: true } : r)) : list;
}
// 오늘 끝난 작업: 보관하지 않았고, 보낸 적 있고, 승인·답을 기다리거나 실패하지 않았고, 일하는 중이 아니고, 마지막으로 쓴 때가 오늘. 가장 최근 것이 앞.
/** 홈 '오늘 끝난 작업' 카드가 세는 작업(boardStats doneN 과 같음). 카드를 누르면 하나면 그 작업, 둘 이상이면 이 목록을 홈의 에이전트 자리에 펼쳐요(HomeBoard) */
export function doneRows({ rows = [], waiting = new Map(), failed = {}, activity = {}, now = new Date() } = {}) {
  const finished = (r) => r && r.key && !r.archived && !r.fresh && !waiting.has(r.key) && !r.asked && !rowFailed(r, failed) && !r.busy && !activity?.[r.key];
  return (rows || []).filter((r) => finished(r) && r.at && sameDay(new Date(r.at), now)).sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
}

/**
 * 홈 숫자 카드 4개의 값(실제 자료로 계산).
 * 기다리는 작업 = 답을 기다리는 에이전트 작업(승인·질문·계획·입력) + 입력을 기다리는 터미널 · 나에게 온 질문 = 내 차례의 판정·질문 ·
 * 안 읽은 메시지 = 알림을 켠 방의 안 읽은 글 수 합(채널·다이렉트 메시지, 부제도 글 수라 더하면 큰 수) · 오늘 끝난 작업 = 오늘 마지막으로 쓴, 기다리거나 실패하지 않은 에이전트 작업.
 * rows: 작업 목록 줄 · waiting: Map(작업 키 → 까닭) · terms: 입력을 기다리는 터미널 · asks: [{ roomTitle }] · unread: boardUnread 의 방들
 * 작업 목록 줄은 마지막으로 쓴 때만 알아서 "어제 끝낸 수"를 따로 셀 수 없으니 어제와의 비교 문구는 쓰지 않아요.
 */
export function boardStats({ rows = [], waiting = new Map(), failed = {}, activity = {}, terms = [], asks = [], unread = [], now = new Date() } = {}) {
  const kinds = {};
  for (const why of waiting.values()) { const k = WAIT_KINDS.includes(why) ? why : 'approval'; kinds[k] = (kinds[k] || 0) + 1; }
  if (terms.length) kinds.form = (kinds.form || 0) + terms.length;
  const waitN = [...waiting.keys()].length + terms.length;
  const quiet = unread.filter((r) => countsUnread(r) && (r.unread || 0) > 0);
  const msgs = quiet.reduce((n, r) => n + (r.unread || 0), 0);
  const dmMsgs = quiet.reduce((n, r) => n + (r.dm ? r.unread || 0 : 0), 0);
  const channelMsgs = msgs - dmMsgs;
  const channels = quiet.filter((r) => !r.dm).length;
  const dms = quiet.length - channels;
  const mentions = unread.reduce((n, r) => n + roomMentions(r), 0);
  const done = doneRows({ rows, waiting, failed, activity, now });
  const doneN = done.length;
  const doneName = done[0]?.name || ''; // 카드를 누르면 열리는 작업(가장 최근)
  const titles = [...new Set(asks.map((a) => a.roomTitle).filter(Boolean))];
  return {
    waitN, askN: asks.length, msgs, doneN, channels, dms, mentions,
    waitSub: Object.entries(kinds).map(([k, n]) => t(`home.board.wait.${k}`, { n })).join(', ') || t('home.board.waitNone'),
    // 어디서 온 질문인지: 가장 먼저 답할 질문의 채널 이름(+ 나머지 곳 수)
    askSub: asks.length ? (titles.length > 1 ? t('home.board.askPlaces', { name: titles[0], n: titles.length - 1 }) : titles[0] || t('home.board.items', { n: asks.length })) : t('home.board.askNone'),
    // 큰 수(글 수)를 채널과 다이렉트로 나눈 것: 더하면 큰 수예요(2 옆의 '다이렉트 1'은 대화 수라 어긋났어요). 나를 멘션한 글은 아래 줄의 @ 배지가 알리고,
    // 알림을 끈 방의 멘션만 남아 큰 수가 0 일 때는 여기서 알려요('모두 읽었어요'가 아니에요).
    unreadSub: [channelMsgs ? t('home.board.subChannels', { n: channelMsgs }) : '', dmMsgs ? t('home.board.subDms', { n: dmMsgs }) : ''].filter(Boolean).join(' · ') || (mentions ? t('home.board.subMentions', { n: mentions }) : t('home.board.unreadNone')),
    doneSub: doneN ? doneName || t('home.board.done', { n: doneN }) : t('home.board.doneNone'),
  };
}

/** 홈 섹션 차례(숫자 카드 다음): Mac·폰이 같이 씀. 나를 기다리는 것이 먼저, 나만 보는 메모는 뒤(DM-45). Mac 은 두 단(왼쪽 안 읽은 메시지·내 메모 | 오른쪽 에이전트). 서비스 봇 칸은 없어요(r3 D2·D5) */
export const HOME_ORDER = ['unread', 'agent', 'memo'];

// 홈 대시보드(막대의 홈, 2026-12-03 사용자 결정)의 순수 계산. Mac(components/HomeBoard.jsx)과 폰(mobile/src/ui/Home.jsx)이 같은 규칙을 써요.
// 홈은 둘째 칸 목록 없이 오른쪽 화면 전체에 섹션으로 보여요.
// 줄: 내 메모(한 줄 전체) / 안 읽은 것 · 채널 · 다이렉트 메시지 · 에이전트(같은 너비 네 칸, 좁으면 두 칸·한 칸) /
// 서비스 봇(한 줄 전체, 내 확인 필요 → 진행 중·기다리는 중 · 다가오는 예정 · 최근 결과, lib/serviceBots.js).
// 채널·다이렉트 메시지는 최근 BOARD_MAX 개, 에이전트는 손이 가야 할 것을 먼저 두고 최근 것으로 BOARD_MAX 개까지 채워요.
// 시험: test/homeBoard.test.mjs
import { plainPreview } from '../../core/notificationPreview.mjs';
import { systemLine } from '../../core/systemText.mjs';
import { countsUnread } from '../../electron/notifyRules.mjs';
import { isGone, lockedText } from './locked.js';
import { whenText, handFormatted, intlLocale } from './format.js';
import { t } from '../../core/i18n/index.mjs';
import { stageLabelOf } from './stages.js';
import { messageText, LAST_PREVIEW_MAX } from '../../core/l10n.mjs';
import { mentionCount } from './aiRooms.js';

/** 첫 로그인 안내: 연결 확인(window.room.checkAi 결과)이 끝났고 연결한 에이전트가 하나도 없을 때만(확인 전에는 깜빡이지 않게 false) */
export const needsAgentConnect = (check) => !!check && !Object.values(check).some((s) => s?.connected);

/** 섹션마다 보이는 줄 수: 폰은 한 줄로 길게 내려가 5개(+ 더 보기), Mac 카드는 20개까지 카드 안에서 스크롤(2026-12-03 사용자 결정) */
export const BOARD_MAX = 5;
export const BOARD_SHOWN = 20;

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
  // 나를 멘션한 방을 먼저(내가 답할 것), 그 안에서는 최근 것부터.
  return joinedRooms(rooms).filter(roomNeedsLook).sort((a, b) => (roomMentions(b) > 0) - (roomMentions(a) > 0) || newestFirst(a, b));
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
  const who = !r.dm && last.authorName ? `${last.authorBotAlias || last.authorName}: ` : '';
  const body = plainPreview(messageText(last, t, LAST_PREVIEW_MAX)).replace(/\s+/g, ' ').trim();
  return `${who}${body || t('room.attachment')}`;
}

/**
 * 에이전트 섹션의 작업: 손이 가야 할 것(답을 기다림·실패·새 답이 와 읽지 않음)을 먼저, 그다음 최근에 쓴 작업으로 max 개까지.
 * 보관한 작업은 빼요. 같은 무리 안에서는 최근 것부터.
 * rows: 작업 목록 줄({ key, at, archived, unreadReply|unread, busy }) · waiting: Map(작업 키 → 기다리는 까닭) · failed: { 작업 키: 까닭 }
 * → [{ row, need: 'wait' | 'failed' | 'unread' | '' }]
 */
export function boardAgents(rows = [], { waiting = new Map(), failed = {}, max = BOARD_MAX } = {}) {
  const need = (r) => (waiting?.has?.(r.key) ? 'wait' : failed?.[r.key] ? 'failed' : r.unreadReply || r.unread ? 'unread' : '');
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
// 오늘 끝난 작업: 보관하지 않았고, 보낸 적 있고, 승인·답을 기다리거나 실패하지 않았고, 일하는 중이 아니고, 마지막으로 쓴 때가 오늘. 가장 최근 것이 앞.
function doneRows({ rows = [], waiting = new Map(), failed = {}, activity = {}, now = new Date() } = {}) {
  const finished = (r) => r && r.key && !r.archived && !r.fresh && !waiting.has(r.key) && !failed?.[r.key] && !r.busy && !activity?.[r.key];
  return (rows || []).filter((r) => finished(r) && r.at && sameDay(new Date(r.at), now)).sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
}
/** 홈 '오늘 끝난 작업' 카드를 누르면 여는 작업: 카드가 세는 것(boardStats doneN) 가운데 가장 최근 것. 없으면 null */
export const latestDone = (o) => doneRows(o)[0] || null;

/**
 * 홈 숫자 카드 4개의 값(실제 자료로 계산).
 * 기다리는 작업 = 답을 기다리는 에이전트 작업(승인·질문·계획·입력) + 입력을 기다리는 터미널 · 나에게 온 질문 = 내 차례의 판정·질문 ·
 * 안 읽은 메시지 = 알림을 켠 방의 안 읽은 글 수 합(채널·다이렉트 메시지) · 오늘 끝난 작업 = 오늘 마지막으로 쓴, 기다리거나 실패하지 않은 에이전트 작업.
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
  const channels = quiet.filter((r) => !r.dm).length;
  const dms = quiet.length - channels;
  const mentions = unread.reduce((n, r) => n + roomMentions(r), 0);
  const doneN = doneRows({ rows, waiting, failed, activity, now }).length;
  const titles = [...new Set(asks.map((a) => a.roomTitle).filter(Boolean))];
  return {
    waitN, askN: asks.length, msgs, doneN, channels, dms, mentions,
    waitSub: Object.entries(kinds).map(([k, n]) => t(`home.board.wait.${k}`, { n })).join(', ') || t('home.board.waitNone'),
    askSub: asks.length ? titles.slice(0, 2).join(', ') || t('home.board.items', { n: asks.length }) : t('home.board.askNone'),
    // 나를 멘션한 메시지가 있으면 그 수를 맨 앞에(안 읽은 메시지 속에 묻히지 않게).
    unreadSub: [mentions ? t('home.board.mentions', { n: mentions }) : '', channels ? t('home.board.channels', { n: channels }) : '', dms ? t('home.board.dms', { n: dms }) : ''].filter(Boolean).join(', ') || t('home.board.unreadNone'),
    doneSub: doneN ? t('home.board.done', { n: doneN }) : t('home.board.doneNone'),
  };
}

/** 내 메모의 시각 문구: "3시간 전" · "어제" · "2일 전"(일주일이 넘으면 날짜) */
export function memoWhen(iso, now = Date.now()) {
  const at = Date.parse(iso);
  if (!iso || !Number.isFinite(at)) return '';
  const ms = now - at;
  if (ms < 60e3) return t('home.memo.justNow');
  if (ms < 3600e3) return t('home.memo.minutesAgo', { n: Math.floor(ms / 60e3) });
  const a = new Date(at); const b = new Date(now);
  const days = Math.round((new Date(b.getFullYear(), b.getMonth(), b.getDate()) - new Date(a.getFullYear(), a.getMonth(), a.getDate())) / 864e5);
  if (days === 0) return t('home.memo.hoursAgo', { n: Math.floor(ms / 3600e3) });
  if (days === 1) return t('common.yesterday');
  if (days < 7) return t('home.memo.daysAgo', { n: days });
  return whenText(iso);
}

/** 홈 섹션 차례(숫자 카드 다음): Mac·폰이 같이 씀. Mac 은 메모를 한 줄 전체로, 안 읽은 것|에이전트를 2열로 묶어 같은 차례로 놓음(채널·다이렉트 메시지는 폰만). 서비스 봇 칸은 없어요(r3 D2·D5) */
export const HOME_ORDER = ['memo', 'unread', 'agent', 'channel', 'dm'];

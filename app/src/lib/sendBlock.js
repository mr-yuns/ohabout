import { num } from './format.js';
import { dueFromChoice } from './myTurn.js';
import { t as tNow } from '../../core/i18n/index.mjs';
import { tTable } from './tTable.js';

// 입력칸에서 지금 보낼 수 없는 까닭(순수 함수). 빈 글자는 까닭이 아니라 그냥 보낼 것이 없는 것입니다.
//   'offline'(연결 끊김) / 'over'(글자 수 초과) / 'failedUploads'(올리지 못한 첨부) / 'noTarget'(질문받을 사람 없음) / 'disabledTarget'(받는 사람의 계정을 쓸 수 없음) / 'keyWaiting'(채널 열쇠를 아직 못 받음) / 'uploading'(첨부 올리는 중)
// 사람이 고쳐야 하는 까닭이 기다리면 풀리는 까닭(WAIT_THEN_SEND)보다 먼저예요(고칠 것이 있는데 기다리게 하지 않게).
// queueOffline: 끊겨 있어도 일반 글은 "연결되면 보내요"로 줄을 세울 수 있는 입력칸(방 본문·스레드). 질문은 그대로 막습니다.
// keyWaiting: 열쇠가 없으면 글을 잠글 수 없어 보내도 실패합니다. 쓰기는 그대로 두고 보내기만 막습니다.
export function sendBlockReason({ connected, over, uploading, failedUploads = 0, asking, targetCount, anyTargetDisabled, queueOffline = false, keyWaiting = false }) {
  if (!connected && !(queueOffline && !asking)) return 'offline';
  if (over) return 'over';
  if (failedUploads) return 'failedUploads';
  if (asking && targetCount === 0) return 'noTarget';
  if (asking && anyTargetDisabled) return 'disabledTarget';
  if (keyWaiting) return 'keyWaiting';
  if (uploading) return 'uploading';
  return '';
}

/** 안내 글이 따로 없는 까닭에 대한 문구(over 는 입력칸 아래 글자 수 문구, offline 은 앱 맨 위 안내 띠가 알려요). */
export const SEND_BLOCK_NOTE = tTable('misc.send', ['failedUploads', 'noTarget', 'disabledTarget']);
/** 사람이 고칠 것 없이 기다리면 풀리는 까닭: 보내기를 누르면 풀리는 대로 이어서 보내요(useHeldSend.js). */
export const WAIT_THEN_SEND = ['uploading', 'keyWaiting'];
/** 끊긴 채 봇을 부른 글이 연결을, 아직 열리지 않은 대화에서 누른 보내기가 메시지가 열리기를 기다리는 시간. 더 오래 걸리면 저절로 보내지 않아요(몇 시간 뒤에 AI 일이 갑자기 시작되거나 단추가 끝없이 돌지 않게). */
export const BOT_OFFLINE_WAIT_MS = 5 * 60_000;
/** 봇을 부른 글(질문 포함)이 연결된 채 파일이 다 오르기를 기다리는 시간, 보내기를 누른 때부터. 컴퓨터가 잠들었다 깨어 올리기가 몇 시간 뒤에 끝나도 AI 일이 저절로 시작되지 않게. */
export const BOT_HELD_MAX_MS = 30 * 60_000;
/** 보낼 글(meta)이 봇을 부르는지: 멤버의 봇·서비스 봇·채널 봇 매크로 */
export const callsBot = (meta) => !!(meta?.aiMentions?.length || meta?.svcMentions?.length || meta?.roomMacro);
/** 기다린 시간이 넘었는지. 타이머가 아니라 실제 시각으로 세서, 컴퓨터가 잠든 동안도 지난 것으로 봐요. */
export const botWaitOver = (since, now = Date.now()) => !!since && now - since >= BOT_OFFLINE_WAIT_MS;
/** 봇을 부른 글을 누른 뒤 너무 오래 기다렸는지 */
export const botHeldTooLong = (at, now = Date.now()) => !!at && now - at >= BOT_HELD_MAX_MS;
/** 시간을 세는 기다림(끊긴 채 봇을 부름·메시지가 열리기를 기다림)을 시작한 시각: 이미 세고 있으면 그대로, 세지 않는 때면 0(다음에 새로 셈) */
export const countSince = (offAt, counting, now = Date.now()) => (counting ? offAt || now : 0);
/**
 * 준비되기를 기다리는 보내기(누른 때의 입력칸 key 와 글 text)를 어떻게 할지: 'send'(지금 한 번 보냄) · 'wait' · 'drop'(그만둠, 글은 입력칸에 그대로).
 * 그사이 글을 고쳤거나 다른 입력칸으로 옮겼거나 보낼 수 없게 됐으면(stopped) 저절로 보내지 않아요.
 * 시간을 세는 기다림(held.offAt, countSince)이 5분을 넘었거나, 봇을 부른 글(bot)을 누른 지(held.at) 30분이 넘었으면 막 준비됐어도 보내지 않아요.
 */
export function heldSend(held, { key, text, stopped = false, ready = false, bot = false, now = Date.now() }) {
  if (stopped || held.key !== key || held.text !== text) return 'drop';
  if (botWaitOver(held.offAt, now) || (bot && botHeldTooLong(held.at, now))) return 'drop';
  return ready ? 'send' : 'wait';
}

/**
 * 입력칸 아래에 줄을 바꿔 전체를 보여 줄 경고·오류 문구 목록(잘리면 안 되는 글). 단축키 안내·글자 수 같은 부가 글은 여기에 넣지 않습니다.
 * 첨부 오류, 다듬기 오류, 글자 수 초과, 보낼 수 없는 까닭 순서입니다. 연결 끊김은 입력칸에 적지 않고 앱 맨 위 안내 띠가 알려요.
 */
export function composerWarnings({ fileError = '', rewriteError = '', over, length = 0, limit = 0, blockNote = '' }) {
  const list = [rewriteError, fileError];
  if (over) list.push(tNow('misc.send.over', { length: num(length), limit: num(limit) }));
  else if (blockNote) list.push(blockNote);
  return list.filter(Boolean);
}

/**
 * 판정 기한이 보내는 순간에 이미 지났는지. 기한은 보낼 때 그 순간의 날짜로 다시 계산합니다(lib/myTurn.js dueFromChoice).
 * '오늘'을 23:59 넘어 보내거나, 자정 전에 고른 날짜를 자정 뒤에 보내면 지난 기한이 됩니다. 기한이 없으면 false.
 */
export function duePassed(choice, now = new Date()) {
  const dueAt = choice ? dueFromChoice(choice, now) : null;
  return !!dueAt && Date.parse(dueAt) <= now.getTime();
}
export const duePassedNote = () => tNow('misc.send.duePassed');

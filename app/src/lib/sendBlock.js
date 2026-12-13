import { num } from './format.js';
import { dueFromChoice } from './myTurn.js';
import { t as tNow } from '../../core/i18n/index.mjs';
import { tTable } from './tTable.js';

// 입력칸에서 지금 보낼 수 없는 까닭(순수 함수). 빈 글자는 까닭이 아니라 그냥 보낼 것이 없는 것입니다.
//   'offline'(연결 끊김) / 'keyWaiting'(채널 열쇠를 아직 못 받음) / 'over'(글자 수 초과) / 'uploading'(첨부 올리는 중) / 'noTarget'(질문받을 사람 없음) / 'disabledTarget'(받는 사람의 계정을 쓸 수 없음)
// queueOffline: 끊겨 있어도 일반 글은 "연결되면 보내요"로 줄을 세울 수 있는 입력칸(방 본문·스레드). 질문은 그대로 막습니다.
// keyWaiting: 열쇠가 없으면 글을 잠글 수 없어 보내도 실패합니다. 쓰기는 그대로 두고 보내기만 막습니다.
export function sendBlockReason({ connected, over, uploading, failedUploads = 0, asking, targetCount, anyTargetDisabled, queueOffline = false, keyWaiting = false }) {
  if (!connected && !(queueOffline && !asking)) return 'offline';
  if (keyWaiting) return 'keyWaiting';
  if (over) return 'over';
  if (uploading) return 'uploading';
  if (failedUploads) return 'failedUploads';
  if (asking && targetCount === 0) return 'noTarget';
  if (asking && anyTargetDisabled) return 'disabledTarget';
  return '';
}

/** 안내 글이 따로 없는 까닭(offline·over 는 입력칸 아래 기존 문구가 있음)에 대한 문구. */
export const SEND_BLOCK_NOTE = tTable('misc.send', ['keyWaiting', 'uploading', 'failedUploads', 'noTarget', 'disabledTarget']);

/**
 * 입력칸 아래에 줄을 바꿔 전체를 보여 줄 경고·오류 문구 목록(잘리면 안 되는 글). 단축키 안내·글자 수 같은 부가 글은 여기에 넣지 않습니다.
 * 첨부 오류, 다듬기 오류, 글자 수 초과, 보낼 수 없는 까닭 순서입니다(연결 끊김은 연결 띠가 알려요).
 */
export function composerWarnings({ fileError = '', rewriteError = '', connected, over, length = 0, limit = 0, blockNote = '', queued = false }) {
  const list = [rewriteError, fileError];
  // 연결이 끊긴 동안은 입력칸 아래에도 늘 까닭을 보여요(MX-010·P09 대신 할 일): 줄을 세울 수 있는 입력칸은 '연결되는 대로 보내요', 아니면 '지금은 못 보내요'.
  if (!connected) list.push(tNow(queued ? 'misc.send.offlineQueued' : 'misc.send.offline'));
  else if (over) list.push(tNow('misc.send.over', { length: num(length), limit: num(limit) }));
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

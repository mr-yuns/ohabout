import { TEXT_MAX } from '@core/content.mjs';
import { t } from '@core/i18n/index.mjs'; // 시트에 그대로 보이는 오류 글이라 부를 때마다 지금 언어로 풀어요
import { toWire } from '@app/lib/listInput.js';
import { mergeMessage, roomNow } from '@app/lib/roomCache.js';
import { filesToAsk } from '@app/lib/botConsent.js';
import { canEditMessage, editBotLines } from '@app/lib/msgEdit.js';
import { editMentionPicks, editMentions, editRequest } from '@app/lib/mentionPick.js';
import { moveAiPicks } from '../../../app/electron/aiMentionText.mjs';

const fail = (code, message) => Object.assign(new Error(message), { code });
const unavailable = () => fail('message_unavailable', t('mobile.edit.unavailable'));
const matches = (message, roomId, id) => message?.id === id && message.roomId === roomId;

export function mayChangeOwnMessage(message, { roomId, userId, canWrite }) {
  return !!(canWrite && Number.isSafeInteger(message?.id) && message.id > 0 && message.roomId === roomId
    && message.authorId === userId && message.kind === 'chat' && !message.authorIsAi
    && !message.pending && !message.deleted && !message.locked
    && !message.meta?.poll && !message.meta?.ladder && !message.meta?.direct);
}

/**
 * 수정(본문 고치기)을 보일지: 바꿀 수 있는 내 글이면서 보낸 지 5분 안(서버 시각 기준, Mac 과 같은 규칙 app/src/lib/msgEdit.js).
 * 삭제는 mayChangeOwnMessage 그대로라 5분이 지나도 남습니다. 시간 판단은 표시용이고, 시트를 연 채 5분이 지나면 서버가 거절해 그 안내를 보입니다.
 */
export function mayEditOwnMessage(message, scope, now = roomNow()) {
  return mayChangeOwnMessage(message, scope) && canEditMessage(message, scope.userId, now);
}

export const editText = (text) => toWire(text).trim();

// 수정 응답과 소켓 사건이 엇갈려도 새 판이나 삭제 상태를 예전 본문으로 돌리지 않습니다.
export function mergeMessageRevision(message, incoming) {
  if (!matches(incoming, message.roomId, message.id) || (message.deleted && !incoming.deleted)
      || (!incoming.deleted && incoming.bodyRev < message.bodyRev)) return message;
  const merged = mergeMessage(message, incoming);
  if (message.locked && !incoming.locked) delete merged.locked;
  return merged;
}

// 잠시 새로 읽는 중에도 이미 반영한 수정/삭제는 생략하지 않습니다. 화면에 유지할 범위는 서버 응답을 따릅니다.
export function receiveMessageWindow(current, incoming) {
  const byId = new Map(current.map((message) => [message.id, message]));
  return incoming.map((update) => {
    const message = byId.get(update.id);
    return message ? mergeMessageRevision(message, update) : update;
  });
}

/**
 * 고친 글에서 부를 사람·봇·전체 언급(Mac 의 고치기 입력칸과 같은 @app/lib/mentionPick.js editMentions).
 * 이미 부른 사람·봇은 그대로 다시 부르고(동명이인 가운데 그 사람), 봇 호출 표기("@○○님의 봇")는 사람 멘션으로 세지 않아요.
 * 일반 글이면 aiMentions 를 늘 실어(빈 목록이면 호출을 지움) 서버가 새 판에 맞게 봇을 다시 불러요. 폰에는 @ 목록 고르기가 없어 글 속 표기로만 정해요.
 */
export function editPicks(message, body, members = [], userId = 0, dm = false, placed = []) {
  const first = editMentionPicks(message, members || []);
  const pickedAi = moveAiPicks(String(message?.body || ''), body, first.pickedAi);
  return editMentions({ text: body, message, members: members || [], userId, dm: !!dm, picked: first.picked, pickedAi, svcBots: placed });
}

/**
 * 저장 전에 물을 안내 줄(Mac 의 editConfirmText 와 같은 판단, app/src/lib/msgEdit.js): 답이 달린 글이면 "원문이 수정됨" 줄,
 * 고친 글이 이미 답한 봇을 다시 부르면 봇이 다시 답함 줄, 그 봇이 이 글로 만든 투표가 진행 중이면 투표 마감 줄을 더해요(editBotLines). 물을 게 없으면 null.
 * answers: editAnswers(...) 결과 { answered, openPolls, bots }, recall: 고친 글이 부르는 봇 id 목록
 */
export function editAskKeys(answers = {}, recall = []) {
  const bot = editBotLines(answers, recall);
  return answers.answered || bot.length ? ['mobile.edit.answered', ...bot] : null;
}

/** 최신 판을 먼저 확인합니다. 응답을 잃어 다시 누르면 이미 적용된 결과만 읽고 다시 쓰지 않습니다. */
export async function submitOwnMessageChange(room, { roomId, userId, canWrite, message, mode, text, members, dm, placed = [] }) {
  const scope = { roomId, userId, canWrite };
  if (!mayChangeOwnMessage(message, scope) || !['edit', 'delete'].includes(mode)) throw unavailable();
  const epoch = room.epoch;
  const checkAccount = () => {
    if (room.epoch !== epoch || room.user?.id !== userId) throw Object.assign(fail('session_changed', ''), { quiet: true }); // 계정을 바꾼 뒤 온 늦은 답: 그 화면은 이미 없어요
  };
  checkAccount();

  const deleting = mode === 'delete';
  const body = deleting ? '' : editText(text);
  if (!deleting && !body) throw fail('empty', t('mobile.edit.empty'));
  if (body.length > TEXT_MAX) throw fail('too_long', t('mobile.edit.tooLong', { max: TEXT_MAX }));

  const path = `/api/rooms/${roomId}/messages/${message.id}`;
  const { message: current } = await room.api('GET', path);
  checkAccount();
  if (!matches(current, roomId, message.id) || current.authorId !== userId) throw unavailable();
  if (deleting && current.deleted) return current;
  if (!mayChangeOwnMessage(current, scope)) throw unavailable();
  if (!deleting && current.body === body) return current;
  if (current.bodyRev !== message.bodyRev) throw Object.assign(fail('message_changed', t(deleting ? 'errors.message_changed' : 'mobile.edit.changed')), { current }); // current: 고치기 칸은 친 글을 둔 채, 삭제 확인은 그대로 둔 채 바뀐 글을 보여 줘요

  // 읽은 뒤 쓰기 직전에 바뀐 때도 지금 글을 함께 줘요.
  const write = (method, input) => room.api(method, path, input).catch(async (e) => {
    if (e?.code === 'message_changed') e.current = (await room.api('GET', path).catch(() => null))?.message;
    checkAccount();
    throw e;
  });
  let result;
  if (deleting) {
    // DELETE의 글쓴이 서명은 공동 내용 계층에서 붙입니다.
    result = await write('DELETE', { expectedBodyRev: current.bodyRev });
  } else {
    const picks = editPicks(current, body, members, userId, dm, placed);
    if (picks.error) throw fail('ai_mention', picks.error);
    // 고친 글이 봇을 부르면 새 글 보내기와 같은 사용 동의를 먼저 받아요(허용하지 않은 봇은 부르지 않고 글만 고침, 창을 닫으면 아무것도 바꾸지 않음).
    if (picks.aiMentions?.length) {
      const files = filesToAsk(current);
      const allowed = await room.authorizeBotCalls({ roomId, meta: { aiMentions: picks.aiMentions }, members, userId, how: 'save', ...(files?.length ? { files } : {}) });
      Object.assign(picks, { aiMentions: allowed.aiMentions || [], aiFiles: allowed.aiFiles });
      checkAccount();
    }
    result = await write('PATCH', editRequest(current, body, picks, dm));
  }
  checkAccount();

  const applied = (m) => matches(m, roomId, message.id) && m.authorId === userId && (deleting ? !!m.deleted : !m.deleted && !m.locked && m.body === body);
  if (applied(result?.message)) return result.message;
  // 답이 기대와 다르면 지금 글을 한 번 더 읽어 정말 바뀌었는지 봐요(다시 쓰지는 않아요).
  const { message: now } = await room.api('GET', path);
  checkAccount();
  if (!applied(now)) throw fail('message_change_unconfirmed', t(deleting ? 'mobile.edit.deleteFailed' : 'mobile.edit.saveFailed'));
  return now;
}

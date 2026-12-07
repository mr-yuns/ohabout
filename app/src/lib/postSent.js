import { uncertainPost } from '../../electron/postReceipt.mjs';
import { t as tNow } from '../../core/i18n/index.mjs';

// 글을 보낸 응답이 왔을 때 지금 화면에 어떻게 반영할지 정합니다.
// 보내는 사이에 다른 방으로 옮겼다면 그 글은 보낸 방의 것이므로 지금 방 화면에 붙이지 않습니다.
// 반환: 'ignore'(다른 방) | 'latest'(옛 글을 보던 중이라 최신 쪽으로 돌아가야 함) | 'append'
export function postOutcome(snap, roomId) {
  if (!snap || snap.room?.id !== roomId) return 'ignore';
  return snap.hasNewer ? 'latest' : 'append';
}

export function appendPosted(snap, roomId, messages) {
  if (!snap || snap.room?.id !== roomId) return snap;
  return { ...snap, messages: [...snap.messages, ...messages.filter((m) => !snap.messages.some((x) => x.id === m.id))] };
}

function checkPostedQuestion(input, messages) {
  const posted = messages[0];
  const meta = posted?.meta || {};
  const equal = (left, right) => JSON.stringify(left) === JSON.stringify(right);
  const quoteTexts = quotes => (quotes || []).map(q => [q.id, q.text.trim()]).sort((a, b) => a[0] - b[0]);
  const targets = meta.targets?.map(person => person.userId) || [posted?.targetUserId];
  if (posted?.kind !== 'question' || posted.locked || posted.deleted || posted.body !== input.body
      || !equal(targets, input.targetUserIds || [input.targetUserId])
      || !equal((meta.files || []).map(file => file.id), input.files || [])
      || !equal(quoteTexts(meta.quotes), quoteTexts(input.quotes))
      || !!meta.mentionAll !== !!input.meta?.mentionAll || !!meta.needsDecision !== !!input.meta?.needsDecision
      || (meta.needsDecision && (meta.decisionKind !== input.meta?.decisionKind || meta.dueAt !== input.meta?.dueAt))) {
    throw Object.assign(new Error(tNow('misc.postSent.stale')),
      { code: 'previous_question', files: meta.files || [] });
  }
  return messages;
}

export async function postQuestion(api, roomId, input, retry) {
  const path = `/api/rooms/${roomId}/messages`;
  const lookup = () => api('GET', path + '/sent/' + input.clientId);
  if (retry) {
    const receipt = await lookup().catch(error => {
      if (error.code !== 'not_found') throw error;
      return null; // 이전 서버에서는 같은 전송 번호로 POST를 재시도합니다.
    });
    if (receipt?.messages.length) return checkPostedQuestion(input, receipt.messages);
  }
  let result;
  try {
    result = await api('POST', path, input);
  } catch (error) {
    if (!uncertainPost(error)) throw error;
    const receipt = await lookup().catch(() => null);
    if (!receipt?.messages.length) throw error;
    return checkPostedQuestion(input, receipt.messages);
  }
  return result.repeated ? checkPostedQuestion(input, result.messages) : result.messages;
}

/** 답글은 스레드에 남기고, 함께 생성된 판정 요청 등 채널 메시지만 본문에 붙입니다. */
export function applyThreadPost(snap, roomId, reply, created) {
  if (!snap || snap.room.id !== roomId || !reply) return snap;
  const root = reply.threadRoot;
  const next = root ? { ...snap, messages: snap.messages.map(m => m.id === root.id
    ? { ...m, thread: { ...root.thread, unread: m.thread?.unread || 0 } } : m) } : snap;
  const channelMessages = created.filter(m => m.id !== reply.id && !m.threadId);
  return !next.hasNewer && channelMessages.length ? appendPosted(next, roomId, channelMessages) : next;
}

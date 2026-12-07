// 보내자마자 보이기(낙관적 표시): 보낸 글을 서버 응답 전에 "보내는 중"으로 그리고, 진짜 글이 오면 같은 자리에서 바꿉니다(순수 함수. 시험: test/outbox.test.mjs).
//
// - 글마다 화면이 임시 식별자(cid)를 만듭니다. 이 값은 서버에 clientId 로도 보내서, 응답을 받지 못해 다시 보내도 서버가 글을 한 번만 만듭니다.
// - 진짜 글은 두 길로 옵니다: 보내기 응답(그 글의 번호를 앎)과 실시간 이벤트(message.created). 어느 쪽이 먼저 와도
//   진짜 글에 cid 를 붙이고(줄의 key 가 cid 로 그대로라 깜빡이지 않음), 보내는 중 줄은 그 순간 빠집니다.
//   이벤트에는 cid 가 없으므로 "내가 쓴 글, 같은 방·스레드, 같은 본문"인 가장 오래된 보내는 중 글과 맞춥니다.
// - 끊긴 동안 보낸 글은 'queued'(연결되면 보내요)로 줄을 서고, 다시 연결되면 순서대로 보냅니다.
// - 보내지 못한 글은 'failed' 로 그 자리에 남아 [다시 보내기]·[지우기]를 받습니다. 앱을 끄면 입력칸 초안으로 돌아갑니다(unsentKey).

import { roomKind } from '../../core/roomTerms.mjs';
import { t as tNow, createI18n } from '../../core/i18n/index.mjs';

// 서버가 파일만 보낸 글의 본문으로 정하는 말은 한국어 "파일 N개"(core/content.mjs)라, 줄을 맞출 때는 한국어로 견줍니다(화면에 그리는 글만 번역).
const koFiles = (n) => createI18n('ko').t('misc.outbox.files', { n });
const sameBody = (x, body) => x.text === body || (x.files?.length > 1 && x.text === tNow('misc.outbox.files', { n: x.files.length }) && body === koFiles(x.files.length));

/** 화면이 만드는 글 식별자(서버의 clientId 모양: 영문·숫자·-·_ 8~64자) */
export function newCid(rand = Math.random, now = Date.now) {
  return `c${now().toString(36)}${Math.floor(rand() * 36 ** 8).toString(36).padStart(8, '0')}`;
}

/** 첨부만 보낸 글의 본문(메인 프로세스가 잠글 때 정하는 것과 같게: 파일 이름 또는 "파일 N개") */
export function bodyText(text, files = []) {
  const t = String(text || '').trim();
  if (t) return t;
  if (!files.length) return '';
  return files.length === 1 ? String(files[0].name || '') : tNow('misc.outbox.files', { n: files.length });
}

/**
 * 보낼 글 한 줄.
 * @param {{ roomId, threadId?, body: object, text: string, files?: object[], me: { id, name }, connected?: boolean, cid?: string, now?: number }} p
 *   body: 서버로 보낼 요청 본문(kind·body·mentions·files…), text·files: 화면에 그릴 글과 첨부 이름
 *   also: { rootId, body, files }(채널에도 보내기) — 서버로 가지 않고 줄에만 붙어 있어요
 */
export function outItem({ roomId, threadId = null, body, text, files = [], me, connected = true, cid = newCid(), now = Date.now(), also = null }) {
  return {
    cid, roomId, threadId: threadId || null, state: connected ? 'sending' : 'queued', error: '', createdAt: now, tries: 0,
    body: { ...body, ...(threadId ? { threadId } : {}), clientId: cid },
    text: bodyText(text, files), files: files.map(({ id, name, size, image }) => ({ id, name, size, image: !!image })),
    authorId: me?.id ?? null, authorName: me?.name || '',
    ...(also ? { also } : {}), // 스레드 답글을 채널에도 올릴 사본(스레드 답글이 서버에 닿은 뒤에 보냄, App.jsx settleSent)
  };
}

/** 그리기용 글 모양(Message 가 그대로 그림). 번호가 없고 pending 에 상태가 있습니다. */
export function pendingMessage(item) {
  return {
    id: null, cid: item.cid, roomId: item.roomId, threadId: item.threadId, kind: 'chat', authorId: item.authorId, authorName: item.authorName, authorIsAi: false,
    body: item.text, createdAt: new Date(item.createdAt).toISOString(), reactions: [],
    meta: { ...(item.body?.meta || {}), ...(item.files.length ? { files: item.files } : {}) }, pending: item.state, pendingError: item.error || '', pendingCode: item.code,
  };
}

/** 이 방(threadId 가 null 이면 본문, 아니면 그 스레드)에 보일 보내는 중 글. 이미 진짜 글로 바뀐 것(그 cid 의 글이 있음)은 빼요. */
const NONE = Object.freeze([]);
export function pendingFor(items, roomId, threadId = null, shown = []) {
  const mine = (items || []).filter((x) => x.roomId === roomId && (x.threadId || null) === (threadId || null) && x.state !== 'sent');
  if (!mine.length) return NONE; // 늘 같은 빈 배열(보낼 글이 없을 때 방 화면이 줄을 다시 만들지 않게)
  const have = new Set((shown || []).map((m) => m?.cid).filter(Boolean));
  const out = mine.filter((x) => !have.has(x.cid)).map(pendingMessage);
  return out.length ? out : NONE;
}

/**
 * 실시간 이벤트로 온 글이 내가 보내는 중인 글이면 그 cid. 같은 방·스레드, 내가 쓴 일반 글, 본문이 같은 가장 오래된 것과 맞춥니다.
 * 이미 다른 진짜 글과 맞춘 것(state 'sent')은 건너뜁니다.
 */
export function matchPending(items, msg, meId) {
  if (!msg || msg.authorId !== meId || msg.kind !== 'chat' || msg.authorIsAi) return null;
  const body = String(msg.body || '').trim();
  // 'failed' 도 맞춥니다: 서버가 바빠(server_busy) 실패로 돌아왔지만 실제로는 만들어진 글일 수 있어요.
  const hit = (items || []).filter((x) => x.roomId === msg.roomId && (x.threadId || null) === (msg.threadId || null) && ['sending', 'queued', 'failed'].includes(x.state) && sameBody(x, body) && (x.body?.meta?.replyTo || null) === (msg.meta?.replyTo || null))
    .sort((a, b) => a.createdAt - b.createdAt)[0];
  return hit ? hit.cid : null;
}

/**
 * 진짜 글에 cid 를 붙입니다(줄의 key 를 보내는 중 줄과 같게). 그 번호의 글이 없으면 그대로.
 * 같은 cid 가 이미 다른 글에 붙어 있으면 떼어 냅니다(같은 계정의 다른 기기·창이 같은 본문을 보내 이벤트가 엉뚱한 글과 맞춘 경우: 줄 key 가 겹치지 않게).
 */
export function tagCid(messages, id, cid) {
  if (!cid || !Array.isArray(messages) || !messages.some((m) => m.id === id)) return messages;
  let hit = false;
  const out = messages.map((m) => {
    if (m.id === id) return m.cid === cid ? m : ((hit = true), { ...m, cid });
    if (m.cid === cid) { hit = true; const { cid: _drop, ...rest } = m; return rest; }
    return m;
  });
  return hit ? out : messages;
}

/** 실시간 이벤트로 진짜 글이 온 줄: 응답을 기다리는 줄(sending)은 'sent' 로 두고(응답이 오면 뺌), 응답이 오지 않을 줄(줄 섬·실패)은 바로 뺍니다. */
export function markSent(items, cid, realId) {
  return (items || []).flatMap((x) => (x.cid !== cid ? [x] : x.state === 'sending' ? [{ ...x, state: 'sent', realId }] : []));
}

/**
 * 보내기 요청이 실패한 줄을 고칩니다. 이미 진짜 글과 맞춘 줄('sent')은 덮어쓰지 않습니다(이벤트로 글이 이미 왔음).
 * 실패 까닭의 코드(code)를 들고 있어, 앱을 다시 켤 때 "이미 보냈을 수 있는지"를 가릅니다.
 */
// 1.0.28 서버가 기기 미준비에 보내던 문구(그대로 견주기만 하고 화면에는 새 문구를 보여요)
const OLD_NOT_READY = '상대방의 AI가 꺼져 있어요. 호출 가능 상태가 되면 다시 보내 주세요.'; // hangul-ok: phase 3 (compares the old server's Korean message)
// room: 보낸 방(방 목록 줄 또는 room.dm, 모르면 종류 없는 말, core/roomTerms.mjs)
export function applyFail(items, cid, error, connected, room = null) {
  return (items || []).map((x) => {
    if (x.cid !== cid || x.state === 'sent') return x;
    const state = failState(error, connected);
    let message = error?.message || '';
    // 1.0.28 서버는 기기 미준비와 접근 제한에 같은 오류 코드를 사용합니다(옛 서버 문구는 OLD_NOT_READY 로 알아봐요).
    if (error?.code === 'ai_mention_not_ready' || (error?.code === 'ai_mention_unavailable' && message === OLD_NOT_READY)) {
      message = tNow('misc.outbox.notReady', { kind: roomKind(room) });
    }
    return { ...x, state, error: state === 'failed' ? message : '', code: error?.code || '', tries: x.tries + 1 };
  });
}

/** 줄 선 글을 스스로 다시 보내기까지 기다릴 시간(연결은 붙어 있는데 요청만 닿지 못했을 때): 2초·5초·15초, 그 뒤로는 15초마다 */
export function retryDelay(tries) {
  return [2000, 5000, 15000][Math.max(0, (tries || 1) - 1)] ?? 15000;
}

/** 그 방의 줄을 모두 뺍니다(방·1:1 대화에서 나감). */
export function dropRoom(items, roomId) {
  return (items || []).filter((x) => x.roomId !== roomId);
}

/** 보내다 실패했을 때의 상태: 연결이 끊겨 닿지 못했으면 줄을 서고(queued), 그 밖(권한·열쇠·보관된 방·봇 호출을 받지 않음 등)은 실패(failed). */
export function failState(error, connected) {
  if (['ai_mention_not_ready', 'ai_mention_unavailable', 'bot_others_off'].includes(error?.code)) return 'failed';
  return error?.code === 'offline' || !connected ? 'queued' : 'failed';
}

/** 실패 줄의 짧은 까닭 한 문장 */
export function failText(item) {
  return item?.error ? String(item.error).split('\n')[0] : '';
}

/** 다시 연결되면 보낼 차례: 줄 선 글을 만든 순서대로 */
export function queuedInOrder(items) {
  return (items || []).filter((x) => x.state === 'queued').sort((a, b) => a.createdAt - b.createdAt);
}

// ---------- 앱을 끄면 입력칸 초안으로

/** 보내지 못한 글을 적어 둘 곳: 그 입력칸의 초안 키 뒤에 :unsent (draft: 로 시작해 로그아웃하면 함께 지워짐) */
export const unsentKey = (draftKey) => `${draftKey}:unsent`;

/**
 * 서버에 이미 닿았을 수 있는 줄인지: 보내는 중이었거나, 한 번 이상 보냈는데 닿았는지 모르는 채 끝남(끊김·서버 바쁨).
 * 서버가 분명히 거절한 실패(권한·열쇠·보관된 방 등)와 한 번도 보내지 않은 줄은 아닙니다.
 */
export const maybeDelivered = (x) => x.state === 'sending' || (x.tries > 0 && (x.state === 'queued' || x.code === 'server_busy'));

/** 그 입력칸에서 아직 보내지 못한 글을 적어 둘 모양: 글자와 "이미 보냈을 수 있음" 표시 */
export function unsentRecords(items, roomId, threadId = null) {
  return (items || []).filter((x) => x.roomId === roomId && (x.threadId || null) === (threadId || null) && x.state !== 'sent' && String(x.body?.body || '').trim())
    .sort((a, b) => a.createdAt - b.createdAt).map((x) => ({ text: String(x.body.body), maybe: maybeDelivered(x), ...(Number.isSafeInteger(x.body?.meta?.replyTo) ? { replyTo: x.body.meta.replyTo } : {}) }));
}

/** 그 입력칸에서 아직 보내지 못한 글(보내는 중·줄 섬·실패)의 글자 목록. 없으면 빈 배열. */
export function unsentTexts(items, roomId, threadId = null) {
  return (items || []).filter((x) => x.roomId === roomId && (x.threadId || null) === (threadId || null) && x.state !== 'sent' && String(x.body?.body || '').trim())
    .sort((a, b) => a.createdAt - b.createdAt).map((x) => String(x.body.body));
}

/** 되살린 초안이 이미 보냈을 수 있는 글을 담았다는 표시를 둘 키(:unsent 가 들어 있어 "쓰던 글"로 세지 않고, draft: 로 시작해 로그아웃하면 지워짐) */
export const maybeSentKey = (draftKey) => `${draftKey}:unsent:maybe`;

/**
 * 앱을 다시 켰을 때: 지난 실행에서 보내지 못한 글을 입력칸 초안 뒤에 붙입니다(같은 글이 이미 초안에 있으면 붙이지 않음).
 * 적어 둔 모양은 글자 목록(예전) 또는 { text, maybe } 목록(unsentRecords)입니다.
 * 서버에는 clientId 로 글을 찾는 길이 없어, 이미 보냈을 수 있는 글이 섞였으면 maybeSent 로 알려 입력칸 위에 안내합니다.
 * @returns {{ key: string, text: string, unsent: string, maybeSent: boolean }[]} 바꿀 초안 키와 새 글자(그리고 :unsent 키는 지움)
 */
export const replyDraftKey = key => `${key}:unsent:reply`;
export const recoveredQueueKey = key => `${key}:unsent:drafts`;

export function readRecovered(text) {
  let rows;
  try { rows = JSON.parse(text || '[]'); } catch { return []; }
  if (!Array.isArray(rows)) return [];
  return rows.map(row => {
    const body = typeof row === 'string' ? row : row?.text;
    return { text: typeof body === 'string' ? body.trim() : '', maybe: !!row?.maybe,
      replyTo: Number.isSafeInteger(row?.replyTo) && row.replyTo > 0 ? row.replyTo : null };
  }).filter(row => row.text);
}

export function restoreUnsentDrafts(keys, read) {
  const out = [];
  for (const k of keys || []) {
    if (!k.startsWith('draft:') || !k.endsWith(':unsent')) continue;
    const recs = readRecovered(read(k));
    const key = k.slice(0, -':unsent'.length);
    const cur = String(read(key) || '');
    const savedId = Number(read(replyDraftKey(key)));
    const replyTo = Number.isSafeInteger(savedId) && savedId > 0 ? savedId : null;
    const recovered = readRecovered(read(recoveredQueueKey(key)));
    if (recs.some(item => item.replyTo) || replyTo) {
      // 서로 다른 답장은 독립된 글입니다. 작성 중인 글 뒤에 합치면 답할 사람이 바뀝니다.
      const active = cur.trim() || replyTo ? {text:cur, replyTo, maybe:false} : recs.shift();
      out.push({ key, unsent:k, text:active?.text || '', replyTo:active?.replyTo || null,
        maybeSent:!!active?.maybe, recovered:recovered.concat(recs) });
    } else {
      const add = recs.map(row => row.text).filter(t => !cur.includes(t));
      out.push({ key, unsent:k, text:add.length ? [cur.trim(), ...add].filter(Boolean).join('\n\n') : cur,
        maybeSent:recs.some(row => row.maybe), ...(recovered.length ? {recovered} : {}) });
    }
  }
  return out;
}

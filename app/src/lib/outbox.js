// 보내자마자 보이기(낙관적 표시): 보낸 글을 서버 응답 전에 "보내는 중"으로 그리고, 진짜 글이 오면 같은 자리에서 바꿉니다(순수 함수. 시험: test/outbox.test.mjs).
//
// - 글마다 화면이 임시 식별자(cid)를 만듭니다. 이 값은 서버에 clientId 로도 보내서, 응답을 받지 못해 다시 보내도 서버가 글을 한 번만 만듭니다.
// - 진짜 글은 두 길로 옵니다: 보내기 응답(그 글의 번호를 앎)과 실시간 이벤트(message.created). 어느 쪽이 먼저 와도
//   진짜 글에 cid 를 붙이고(줄의 key 가 cid 로 그대로라 깜빡이지 않음), 보내는 중 줄은 그 순간 빠집니다.
//   이벤트에는 cid 가 없으므로 "내가 쓴 글, 같은 방·스레드, 같은 본문, 같은 첨부"인 가장 오래된 보내는 중 글과 맞춥니다. 줄 섬·실패 글은 본문만 보고 지우지 않고 번호로 물어요(askSame).
// - 끊긴 동안 보낸 글은 'queued'(연결되면 보내요)로 줄을 서고, 다시 연결되면 순서대로 보냅니다. 봇을 부른 글은 5분, 그 밖의 글은 하루까지만 기다립니다(tooLate).
// - 보내지 못한 글은 'failed' 로 그 자리에 남아 [다시 보내기]·[지우기]를 받습니다. 앱을 껐다 켜도 그 줄로 돌아오고(unsentKey·unsentRows), 저절로 보내지 않습니다.

import { roomKind } from '../../core/roomTerms.mjs';
import { BOT_OFFLINE_WAIT_MS, botHeldTooLong, callsBot } from './sendBlock.js';
import { t as tNow, createI18n, sharedText } from '../../core/i18n/index.mjs';

// 서버가 파일만 보낸 글의 본문으로 정하는 말은 한국어 "파일 N개"(core/content.mjs)라, 줄을 맞출 때는 한국어로 견줍니다(화면에 그리는 글만 번역).
const koFiles = (n) => createI18n('ko').t('misc.outbox.files', { n });
const sameBody = (x, body) => x.text === body || (x.files?.length > 1 && x.text === tNow('misc.outbox.files', { n: x.files.length }) && body === koFiles(x.files.length));

// 파일만 보낸 글은 본문이 모두 "파일 N개"라 본문으로는 가릴 수 없어요: 첨부 번호까지 같아야 그 글이에요.
const sameFiles = (x, msg) => {
  const [mine, theirs] = [x.files || [], msg.meta?.files || []].map((l) => l.map((f) => String(f.id)));
  return mine.length === theirs.length && mine.every((id) => theirs.includes(id));
};
// 올리는 중이거나 올리다 만 줄(폰의 사진 판 photoPost.js, Mac 의 큰 동영상 withUploads): 글은 아직 보낸 적이 없어 어떤 글과도 짝이 아니에요.
const notPosted = (x) => !!x.uploads && !x.posting;
/** 아직 올리지 않은 첨부의 번호(폰 photoPost.js shownId 와 같은 모양) */
export const NEW = 'new-';
/** 이 글의 첨부 가운데 올리기 전인 것의 key(줄이는 고리를 찾을 때) */
export const newFiles = (files) => (files || []).map((f) => String(f.id)).filter((id) => id.startsWith(NEW)).map((id) => id.slice(NEW.length));

/** 줄에 있는, 다 올리지 못한 큰 동영상 [[key, 이름]](videoFit.js noteOwed) */
export const cutFiles = (items) => items.flatMap((x) => (x.files || []).filter((f) => String(f.id).startsWith(NEW)).map((f) => [String(f.id).slice(NEW.length), String(f.name || '')]));

/** 입력칸에서 줄이던 큰 동영상(uploads: roomCache.js hand)을 이어받은 줄 */
export const withUploads = (item, uploads) => (uploads?.length ? { ...item, uploads, ...(item.also ? { also: { ...item.also, files: item.files.length } } : {}) } : item);
/** 하나를 올렸어요(up: 올린 파일, 없으면 보내지 않기로 해 뺌). 다 올렸으면 보낼 본문까지 채워요 */
export function uploaded(item, key, up) {
  const files = item.files.flatMap((f) => (f.id !== NEW + key ? [f] : up ? [{ id: up.id, name: up.name || f.name, size: up.size ?? f.size, image: !!up.image, ...(up.keep ? { keep: up.keep } : {}) }] : []));
  const { uploads, ...row } = { ...item, files, ...(item.also ? { also: { ...item.also, files: files.length } } : {}) };
  return newFiles(files).length ? { ...row, uploads } : { ...row, body: { ...row.body, files: files.map((f) => f.id) } };
}

/** 화면이 만드는 글 식별자(서버의 clientId 모양: 영문·숫자·-·_ 8~64자) */
export function newCid(rand = Math.random, now = Date.now) {
  return `c${now().toString(36)}${Math.floor(rand() * 36 ** 8).toString(36).padStart(8, '0')}`;
}

// 글이 만들어지지 않은 것이 분명한 실패: 보내기 전에 멈췄거나(unsent) 서버가 거절함(4xx). 408 은 답이 늦은 것이라 빼요.
const refused = (error) => error?.unsent === true || (error?.status >= 400 && error.status < 500 && error.status !== 408);

/**
 * 만들기 창(투표·사다리·게임)의 전송 번호. 같은 내용을 다시 보내면 같은 번호라 답만 못 받은 때 두 번 올라가지 않고, 고쳐서 보내면 새 번호라 고친 내용이 그대로 올라가요.
 * content: 처음 연 모습 그대로면 'draft', 고쳤으면 지금 값(마감 시각의 초나 사다리의 무작위 줄은 넣지 않아요). 보내기 바로 앞에서 불러요.
 * fixed: AI 제안의 번호. 처음 보낸 내용이 가져요(대화를 다시 열었을 때 이 번호로 "올렸어요"를 찾아요).
 */
export function cidKeeper(fixed = '') {
  const ids = new Map();
  const unsure = new Set(); // 답을 못 받은 내용: 실은 올라갔을 수 있어 그 번호를 끝까지 그대로 써요
  const cidOf = (content) => {
    const key = JSON.stringify(content);
    if (!ids.has(key)) ids.set(key, fixed && ![...ids.values()].includes(fixed) ? fixed : newCid());
    return ids.get(key);
  };
  /** 보내지 못했을 때 불러요. 서버가 분명히 거절했으면 번호를 돌려줘, AI 제안의 번호를 고쳐 올린 글이 이어 가져요(대화를 다시 열어도 "올렸어요"로 보임). */
  cidOf.failed = (content, error) => {
    const key = JSON.stringify(content);
    if (!ids.has(key)) return; // 번호를 쓰기도 전에 멈춤
    if (!refused(error)) { unsure.add(key); cidOf.unsureAt = Date.now(); } else if (!unsure.has(key)) ids.delete(key);
  };
  return cidOf;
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
 *   also: { rootId, body, files }(채널에도 보내기) — 서버로 가지 않고 줄에만 붙어 있어요. 부른 사람(mentions)은 답글의 것을 함께 적어요
 */
export function outItem({ roomId, threadId = null, body, text, files = [], me, connected = true, cid = newCid(), now = Date.now(), also = null }) {
  return {
    cid, roomId, threadId: threadId || null, state: connected ? 'sending' : 'queued', error: '', createdAt: now, tries: 0,
    body: { ...body, ...(threadId ? { threadId } : {}), clientId: cid },
    text: bodyText(text, files), files: files.map(({ id, name, size, image, w, h, keep }) => ({ id, name, size, image: !!image, ...(w > 0 && h > 0 ? { w, h } : {}), ...(keep ? { keep } : {}) })), // w·h: 그림의 가로세로(보내는 중에도 진짜 글과 같은 자리)
    authorId: me?.id ?? null, authorName: me?.name || '',
    ...(also ? { also: { ...also, ...(body.mentions ? { mentions: body.mentions } : {}), ...(body.names ? { names: body.names } : {}) } } : {}), // 스레드 답글을 채널에도 올릴 사본(스레드 답글이 서버에 닿은 뒤에 보냄, App.jsx settleSent)
  };
}

/** 그리기용 글 모양(Message 가 그대로 그림). 번호가 없고 pending 에 상태가 있습니다. after: 줄의 시각은 이보다 앞서지 않아요. */
export function pendingMessage(item, after = 0) {
  return {
    id: null, cid: item.cid, roomId: item.roomId, threadId: item.threadId, kind: 'chat', authorId: item.authorId, authorName: item.authorName, authorIsAi: false,
    body: item.text, createdAt: new Date(Math.max(item.createdAt, after)).toISOString(), reactions: [],
    meta: { ...(item.body?.meta || {}), ...(item.files.length ? { files: item.files } : {}) }, pending: item.checking ? 'sending' : item.state, pendingError: item.error || '', pendingCode: item.code,
  };
}

/** 대화 안에서 '보내지 못했어요'(↻ | ✕)로 보이는 줄인지. 갔는지 묻는 중(checking)이거나 첨부를 읽는 중(filling)이면 아직 아니에요. */
export const showsFailed = (x) => x.state === 'failed' && !x.checking && !x.filling;

/** 이 방(threadId 가 null 이면 본문, 아니면 그 스레드)에 보일 보내는 중 글. 이미 진짜 글로 바뀐 것(그 cid 의 글이 있음)은 빼요. */
const NONE = Object.freeze([]);
export function pendingFor(items, roomId, threadId = null, shown = []) {
  const mine = (items || []).filter((x) => x.roomId === roomId && (x.threadId || null) === (threadId || null) && x.state !== 'sent' && !x.filling && !x.seen);
  if (!mine.length) return NONE; // 늘 같은 빈 배열(보낼 글이 없을 때 방 화면이 줄을 다시 만들지 않게)
  const have = new Set((shown || []).map((m) => m?.cid).filter(Boolean));
  // 줄은 늘 끝에 놓이므로, 어제 보내지 못한 글이 오늘 글 아래에 "어제" 날짜 줄을 만들지 않게 시각을 마지막 글에 맞춥니다.
  const after = Date.parse((shown || []).at(-1)?.createdAt) || 0;
  const out = mine.filter((x) => !have.has(x.cid)).map((x) => pendingMessage(x, after));
  return out.length ? out : NONE;
}

// 실시간 이벤트로 온 글(내가 쓴 일반 글)과 같은 말인 줄: 같은 방·스레드, 같은 본문·첨부·답장 대상
function sameAs(msg, meId) {
  if (!msg || msg.authorId !== meId || msg.kind !== 'chat' || msg.authorIsAi) return () => false;
  const body = String(msg.body || '').trim();
  return (x) => !notPosted(x) && x.roomId === msg.roomId && (x.threadId || null) === (msg.threadId || null) && sameBody(x, body) && sameFiles(x, msg) && (x.body?.meta?.replyTo || null) === (msg.meta?.replyTo || null);
}
/**
 * 실시간 이벤트로 온 글이 내가 보내는 중인 글이면 그 cid(같은 말인 가장 오래된 것). 응답을 기다리는 줄(sending)만 맞춥니다:
 * 줄 섬·실패 줄은 같은 말을 새로 보낸 글일 수 있어, 본문만 보고 지우면 간 적 없는 글이 사라져요(askSame).
 */
export function matchPending(items, msg, meId) {
  const same = sameAs(msg, meId);
  const hit = (items || []).filter((x) => x.state === 'sending' && same(x)).sort((a, b) => a.createdAt - b.createdAt)[0];
  return hit ? hit.cid : null;
}
/** 이벤트로 온 글과 같은 말인 실패 줄과 한 번이라도 보낸 줄 선 글: 이미 간 것일 수 있어 번호로 물을 줄로(보이던 모습은 그대로). 바꿀 것이 없으면 그대로. */
export function askSame(items, msg, meId) {
  const same = sameAs(msg, meId);
  const hit = (x) => !x.back && (x.state === 'failed' || (x.state === 'queued' && x.tries > 0)) && same(x);
  return (items || []).some(hit) ? items.map((x) => (hit(x) ? { ...x, back: true } : x)) : items;
}

/**
 * 목록으로 받은 글과 같은 말인 줄 가운데 이미 갔을 수 있는 것(껐다 켜 답을 받지 못한 글): 번호로 물어 답이 올 때까지 줄을 그리지 않아요(seen, 같은 글이 둘로 보이지 않게).
 * since: 이 글이 만들어진 시각(기기 시계로 맞춘 것). 그 뒤에 쓴 줄은 이 글일 수 없어요. 이미 물어 다른 글임을 안 줄(looked: 그때까지 보낸 횟수)은 다시 보내기 전까지 또 숨기지 않아요. 바꿀 것이 없으면 그대로.
 */
export function seeListed(items, msg, meId, since) {
  const same = sameAs(msg, meId);
  if ((items || []).some((x) => x.seen === msg.id)) return items;
  const hit = (items || []).filter((x) => ['queued', 'failed'].includes(x.state) && !x.seen && x.looked !== x.tries && x.createdAt <= since && maybeDelivered(x) && same(x)).sort((a, b) => a.createdAt - b.createdAt)[0];
  return hit ? items.map((x) => (x === hit ? { ...x, seen: msg.id, back: true } : x)) : items;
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

/** 실시간 이벤트로 진짜 글이 온 보내는 중 줄: 'sent' 로 두어 숨기고, 응답이 오면 뺍니다. */
export function markSent(items, cid, realId) {
  return (items || []).map((x) => (x.cid !== cid ? x : { ...x, state: 'sent', realId }));
}

/** 보냈다고 여긴 줄이 사실은 가지 않아 실패로 돌아왔을 때: 그 번호가 잘못 붙은 글에서 번호를 떼어 냅니다(줄이 다시 보이고 key 가 겹치지 않게). */
export function untagFailed(messages, items) {
  const failed = new Set((items || []).filter((x) => x.state === 'failed').map((x) => x.cid));
  if (!failed.size || !messages?.some((m) => failed.has(m.cid))) return messages;
  return messages.map((m) => { if (!failed.has(m.cid)) return m; const { cid, ...rest } = m; return rest; });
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
    if (x.cid !== cid || x.state === 'sent' || x.state === 'failed') return x; // failed: 보내는 사이 멈춰 둠(parkRoom)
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

/** 그 방의 줄을 저절로 보내지 않게 멈춰 둡니다(워크스페이스에서 빠지거나 워크스페이스가 지워짐). 채널이 돌아오면 [다시 보내기]·[지우기]로 그 자리에 있어요. */
export function parkRoom(items, roomId) {
  return (items || []).map((x) => (x.roomId === roomId && ['sending', 'queued'].includes(x.state) ? { ...x, state: 'failed', error: '', code: '' } : x));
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

// 연결이나 서버 사정이라 그냥 다시 보내면 되는 실패(cancelled: 보내는 사이 멈춰 둠)
// 채널을 볼 수 없던 것(no_room·private_room)도: 워크스페이스와 함께 빠졌던 채널이 돌아오면 그 줄이 다시 보여요(parkRoom)
const JUST_RETRY = new Set(['offline', 'server_busy', 'server_error', 'timeout', 'not_room_server', 'too_fast', 'no_room', 'private_room', 'cancelled']);

/** 보내지 못한 글 아래에 보일 까닭 한 줄: 사람이 할 일이 있을 때만(너무 김·채널에 쓸 수 없음 등). 없으면 '' */
export function failReason({ code = '', error = '' }, t = tNow) {
  if (code === 'reply_unavailable') return t('chat.msg.sendNoOriginal');
  return code && !JUST_RETRY.has(code) ? String(error || '').split('\n')[0] : '';
}

/** 답장할 원문을 볼 수 없어 거절된 줄을 원문 없이 보내게 고침. 그 밖의 줄은 그대로 */
export function withoutLostReply(item) {
  if (item.code !== 'reply_unavailable') return item;
  const { replyTo, ...meta } = item.body.meta || {};
  const { expectedQuestionRev, questionBasis, ...ordinary } = item.body;
  return { ...item, body: { ...ordinary, meta } };
}

/** 같은 대화(채널 본문이나 그 스레드)의 줄인지 */
export const sameRoom = (a, b) => a.roomId === b.roomId && (a.threadId || null) === (b.threadId || null);
// 같은 대화에서 이 줄보다 앞에 보이는 줄들. 쓴 시각은 기기 시계가 바뀌면 뒤집혀 보지 않아요
function before(items, cid) {
  const at = (items || []).findIndex((x) => x.cid === cid);
  return at < 1 ? [] : items.slice(0, at).filter((x) => sameRoom(x, items[at]));
}
/** 이 줄보다 먼저 가야 하는 줄 선 글들. 파일을 아직 올리지 않은 글은 뒤의 글을 막지 않아요 */
export const queuedAhead = (items, cid) => before(items, cid).filter((x) => x.state === 'queued' && !x.uploads);
/** 차례를 기다리는 글(cids) 가운데 대화에 가장 앞에 보이는 것을 꺼내요. 파일을 올리는 중인 글은 다 올린 뒤에야 기다리므로 뒤의 글을 막지 않아요. 남은 것이 없으면 undefined */
export function takeFirst(items, cids) {
  const cid = (items || []).find((x) => cids.has(x.cid))?.cid;
  if (cid) cids.delete(cid); else cids.clear(); // 그사이 지운 글만 남음
  return cid;
}
/** 다시 연결되면 보낼 차례: 줄 선 글을 만든 순서대로 */
export function queuedInOrder(items) {
  return (items || []).filter((x) => x.state === 'queued').sort((a, b) => a.createdAt - b.createdAt);
}

/** 봇을 부르지 않은 글이 줄에서 연결을 기다리는 시간. 하루가 지난 글은 이제 보낼 말이 아닐 수 있어 저절로 보내지 않아요. */
export const QUEUE_MAX_MS = 24 * 3600e3;
const askedAt = (x) => x.askedAt || x.createdAt;
const waitMax = (x) => (callsBot(x.body?.meta) ? BOT_OFFLINE_WAIT_MS : QUEUE_MAX_MS);
/** 보내기(또는 [다시 보내기])를 누른 뒤 너무 오래(봇을 부른 글은 5분, 그 밖은 하루) 서버에 닿지 못했는지. 실제 시각으로 세서 기기가 잠들거나 앱이 꺼져 있던 동안도 지난 것으로 봐요. */
export const tooLate = (x, now = Date.now()) => now - askedAt(x) >= waitMax(x);
/** 큰 동영상을 다 올려 이제 보낼 차례인 줄: 연결된 채 줄이고 올린 시간은 5분에 넣지 않아요(누른 지 30분까지, 입력칸에서 올리기를 기다리는 것과 같게) */
export const readyToPost = (x, now = Date.now()) => (callsBot(x.body?.meta) && !botHeldTooLong(askedAt(x), now) ? { ...x, askedAt: now } : x);
/**
 * 줄 선 글 가운데 너무 오래 기다린 것은 저절로 보내지 않고 '보내지 못했어요' 줄로 둡니다([다시 보내기]를 누르면 감). 바꿀 것이 없으면 그대로.
 * 한 번이라도 보냈던 줄은 답만 받지 못하고 이미 간 것일 수 있어, 번호로 갔는지 묻습니다(back, App.jsx settleBack). 답을 알기 전(checking)에는 보내지 못했다고 하지 않아요.
 * 누른 시각이 지금보다 뒤면 그사이 기기 시계가 뒤로 간 것이라 얼마나 기다렸는지 알 수 없어요: 지금부터 다시 세요(시계 차이만큼 더 기다리지 않게).
 */
export function stopLate(items, now = Date.now()) {
  const late = (x) => x.state === 'queued' && tooLate(x, now);
  const ahead = (x) => x.state === 'queued' && askedAt(x) > now;
  if (!(items || []).some((x) => late(x) || ahead(x))) return items;
  return items.map((x) => (late(x) ? { ...x, state: 'failed', error: '', code: '', ...(x.tries > 0 && !notPosted(x) ? { back: true, checking: true } : {}) } : ahead(x) ? { ...x, askedAt: now } : x));
}
/** 끊겨서 물을 수 없는 동안: 갔는지 묻던 줄도 '보내는 중'이 아니라 다른 글처럼 ↻ 로 보여요. 물을 줄(back)로는 남아 이어지면 물어요. ↻ 를 눌러도 처음 번호로 가서 한 번만 만들어져요. 바꿀 것이 없으면 그대로 */
export function restAsks(items) {
  const hit = (x) => x.back && x.checking;
  return (items || []).some(hit) ? items.map((x) => (hit(x) ? { ...x, checking: false, code: 'offline' } : x)) : items; // offline: 이미 갔을 수 있음(maybeDelivered)
}
/** 줄 선 글 가운데 가장 먼저 늦어지는 것까지 남은 시간(없으면 null) */
export function nextLate(items, now = Date.now()) {
  const left = (items || []).filter((x) => x.state === 'queued').map((x) => Math.min(waitMax(x), askedAt(x) + waitMax(x) - now));
  return left.length ? Math.max(0, Math.min(...left)) : null;
}

// ---------- 앱을 껐다 켜도 남게

/** 보내지 못한 글을 적어 둘 곳: 그 입력칸의 초안 키 뒤에 :unsent (draft: 로 시작해 로그아웃하면 함께 지워짐) */
export const unsentKey = (draftKey) => `${draftKey}:unsent`;

/**
 * 스레드 답글의 "채널에도 보내기" 사본으로 보낼 것. 봇 호출 없이 meta 를 새로 만들고, 부른 사람은 답글과 같아요(없으면 글에서 찾아 "@○○님의 봇"의 그 사람까지 불러요). 이미 답글에 붙은 파일은 다시 붙이지 못해
 * 답글의 것을 가리키고(reply, replyRef), 그것을 모르는 옛 앱과 번호를 모를 때를 위해 "파일 N개"도 적어요.
 * 번호를 답글의 번호(cid)로 지어, 갔는지 몰라 다시 보내도 채널에는 한 번만 올라가요.
 * back: 지난 실행에서 돌아온 줄의 답글이 이미 갔음(첨부도 그때 함께 감)
 */
export function copyBody(also, cid, back = false, reply = null) {
  const files = back ? also.had ?? also.files : also.files; // had 가 없으면 이번 실행에서 보낸 답글(붙인 파일도 함께 감)
  // 글 없이 파일만 보낸 답글: 빈 글은 보낼 수 없어 "파일 N개"를 글로(보는 사람 언어로 그리게 번역 칸과 함께)
  const named = !String(also.body || '').trim() && files ? sharedText('notes.files.count', { n: files }) : null;
  return { kind: 'chat', body: named ? named.text : also.body, ...(named ? { l10n: named.l10n } : {}), ...(also.mentions ? { mentions: also.mentions } : {}), ...(also.names ? { names: also.names } : {}), clientId: `${cid}-ch`, ...(reply ? { threadReply: reply } : {}), meta: { fromThread: also.rootId, ...(files ? { fromThreadFiles: files } : {}) } };
}
/** 사본이 끊겨서 가지 못했거나 한꺼번에 이어 보내다 빠르기 한도에 걸렸는지: 답글은 이미 갔으니 줄을 숨긴 채 남겨 두었다가 사본만 마저 보내요. 그 밖은 올리지 못했다고 알려요 */
export const copyWaits = (e, connected) => failState(e, connected) === 'queued' || e?.code === 'too_fast';
/** 같은 스레드의 앞선 답글에 아직 올리는 중이거나 올리지 못한 사본이 있는지: 채널에도 쓴 차례대로 올라가게 함께 기다려요 */
export const copyBehind = (items, cid) => before(items, cid).some((x) => x.state === 'sent' && !!x.also);
/** 사본이 하루가 지나도록 가지 못했는지. 사본은 봇을 부르지 않아, 답글이 봇을 부른 것이어도 5분이 아니라 하루예요 */
export const copyLate = (x, now = Date.now()) => now - askedAt(x) >= QUEUE_MAX_MS;
/** 사본이 가리킬 답글: 서버에 닿은 글 번호와 붙은 파일(번호나 첨부). 없으면 null */
export const replyRef = (id, files) => (Number.isSafeInteger(id) && files?.length ? { id, files: files.map((f) => String(f?.id ?? f)) } : null);
/** 채널에 올린 사본 위의 표시. 파일이 그대로 보이거나 글이 이미 "파일 N개"면 수를 거듭 적지 않아요 */
export const threadCopyLabel = (m, t) => (m.meta.fromThreadFiles && !m.meta.threadFiles && m.l10n?.key !== 'notes.files.count' ? t('chat.msg.threadReplyFiles', { n: m.meta.fromThreadFiles }) : t('chat.msg.threadReply'));

/**
 * 서버에 이미 닿았을 수 있는 줄인지: 보내는 중이었거나, 한 번 이상 보냈는데 닿았는지 모르는 채 끝남(끊김·서버 바쁨).
 * 서버가 분명히 거절한 실패(권한·열쇠·보관된 방 등)와 한 번도 보내지 않은 줄은 아닙니다.
 */
export const maybeDelivered = (x) => x.state === 'sent' || (!notPosted(x) && (x.state === 'sending' || (x.tries > 0 && (x.state === 'queued' || !!x.checking || ['offline', 'server_busy'].includes(x.code)))));

// ---------- 이미 갔는지 번호로 묻기(back). 묻는 곳: App.jsx settleBack, 폰 roomDraft.js

export const ASK_AGAIN_MS = 4000;
/** 다시 연결됐을 때: 닿았는지 모르는 채 실패로 보이던 줄도 물을 줄로. 보이던 줄이 깜빡이지 않게 checking 은 붙이지 않아요. 바꿀 것이 없으면 그대로. */
export function askUnsure(items) {
  const hit = (x) => x.state === 'failed' && !x.back && maybeDelivered(x);
  return (items || []).some(hit) ? items.map((x) => (hit(x) ? { ...x, back: true } : x)) : items;
}
/** 지금 물을 줄인지. 한 번 물은 줄(asked: 물은 시각)은 4초가 지나야 다시 물어요. */
export const toAsk = (x, now = Date.now()) => !!x.back && !(now >= x.asked && now - x.asked < ASK_AGAIN_MS);
/**
 * 물었는데 글이 없거나(known) 연결된 채 알 수 없던 줄. 묻는 사이에 늦게 만들어지는 글이 있어 처음에는 물은 시각만 적고, 두 번째 답으로 정합니다.
 * 두 번 없으면 가지 않은 글이라 묻기를 그치고(숨겨 둔 줄은 '보내지 못했어요'로, 줄 선 글은 그대로 차례를 기다림), 두 번 알 수 없으면 ↻ 를 보이고 다음 연결 때 다시 물어요(같은 번호라 두 번 가지 않음).
 */
export function noAnswer(items, cid, known, now = Date.now()) {
  return (items || []).map((x) => {
    if (x.cid !== cid || !x.back) return x;
    if (!x.asked) return { ...x, asked: now };
    const seen = { ...x, asked: 0, checking: false };
    return known ? { ...seen, back: false, state: x.state === 'sent' ? 'failed' : x.state } : seen;
  });
}

/**
 * 그 입력칸에서 아직 보내지 못한 글을 적어 둘 모양. row: 다시 켰을 때 대화의 줄로 되돌릴 것(unsentRows). att: 첨부는 메인이 남겨 둔 번호만 적어요(fillRows).
 * lost: 남겨 두지 못한 첨부가 있음(잠가 둘 수 없는 Mac). 그 글은 다시 켰을 때 글과 남은 파일만 입력칸으로 가요. gone: 그 첨부의 이름(메인도 이름을 모르는 것이라 여기에 적음, 이름을 알 수 없으면 '')
 * failed: 지금 '보내지 못했어요'로 보임(별도 창의 줄을 주 창의 대화 목록이 알려요, failedRecords)
 * text·maybe·replyTo: 줄을 모르는 옛 앱이 입력칸 초안으로 되살릴 때 읽어요. sent: 답글은 이벤트로 왔지만 채널에 올릴 사본(also)이 남았을 수 있음
 */
export function unsentRecords(items, roomId, threadId = null) {
  return (items || []).filter((x) => x.roomId === roomId && (x.threadId || null) === (threadId || null))
    .sort((a, b) => a.createdAt - b.createdAt).map((x) => [x, attOf(x)]).filter(([x, att]) => !notPosted(x) || x.body?.body || att.att).map(([x, att]) => ({
      text: String(x.body?.body || ''), maybe: !notPosted(x) && maybeDelivered(x), ...(Number.isSafeInteger(x.body?.meta?.replyTo) ? { replyTo: x.body.meta.replyTo } : {}), ...(showsFailed(x) ? { failed: true } : {}),
      row: {
        cid: x.cid, roomId: x.roomId, threadId: x.threadId || null, createdAt: x.createdAt, tries: x.tries, text: att.att && !x.body?.body ? '' : x.text, authorId: x.authorId, authorName: x.authorName, // 파일만 보낸 글의 text 는 파일 이름이라 적지 않음(fillRows 가 다시 만듦)
        body: { ...x.body, files: undefined }, ...(x.also ? { also: x.also } : {}), ...att, ...(x.state === 'sent' ? { sent: true } : {}),
      },
    }));
}

// 다 올리지 못한 큰 동영상은 이어 할 수 없어 빼고 적어요(이름은 videoFit.js 가 따로 적어 다시 켰을 때 알림). 남는 파일이 없으면 글만 입력칸으로.
const attOf = (x) => {
  const att = keptAtt(x);
  const gone = [...(x.gone || []), ...(x.att ? [] : x.files || []).filter((f) => !f.keep && !String(f.id).startsWith(NEW)).map((f) => String(f.name || ''))];
  const bare = notPosted(x) && !att.length; // 동영상만 빠져 글만 남음: 이름은 따로 알리니 gone 을 비워 둬 다시 알리지 않아요
  return { ...(att.length ? { att } : {}), ...(x.lost || gone.length || bare ? { lost: true } : {}), ...(gone.length || bare || x.gone ? { gone } : {}) };
};

const parseList = (text) => { try { const rows = JSON.parse(text || '[]'); return Array.isArray(rows) ? rows : []; } catch { return []; } };
const hasRow = (r) => !!r?.row?.cid && Number.isSafeInteger(r.row.roomId) && !!r.row.body;

/** 껐다 켠 뒤의 줄 상태. 저절로 보내지 않고 '보내지 못했어요'로 돌아오되, 이미 갔을 수 있으면(maybe) 물어 알 때까지 '보내는 중'으로 보여요. sent 는 숨긴 채 묻기만 해요. */
export const backState = ({ sent, tries }, maybe) => ({ tries: maybe ? Math.max(1, tries || 0) : tries, state: sent ? 'sent' : 'failed', back: true, ...(maybe && !sent ? { checking: true } : {}) });
/**
 * 적어 둔 글을 대화의 줄로.
 * back: 서버에 이미 갔는지 아직 묻지 않음(App.jsx settleBack)
 * filling: 첨부를 메인에 묻는 중(fillRows 가 채울 때까지 그리지 않음)
 */
export const unsentRows = (text) => parseList(text).filter(hasRow).map(({ row: { sent, ...row }, maybe }) => ({ ...row, error: '', code: '', files: [], ...backState({ sent, tries: row.tries }, maybe), ...(row.att ? { filling: true } : {}) }));

// 파일만 보낸 글의 본문. gone: 빠진 첨부의 이름(모르면 '')
const filesText = (files, gone = []) => bodyText('', [...files, ...gone.map((name) => ({ name }))]) || tNow('misc.outbox.files', { n: files.length + gone.length });
/** 돌아온 줄에 남겨 둔 첨부를 채워요. kept: 번호 → 메인이 알려 준 파일. 하나라도 없거나 다 올라가지 않았으면 lost(글과 남은 파일을 입력칸으로) */
export function fillRows(items, kept) {
  if (!(items || []).some((x) => x.att)) return items;
  return items.map((x) => {
    if (!x.att) return x;
    const { filling, att, ...row } = x;
    const files = att.map((id) => kept.get(id)).filter(Boolean);
    const gone = [...(x.gone || []), ...att.filter((id) => !kept.get(id)).map(() => '')];
    const lost = x.lost || gone.length > 0 || !files.every((f) => f.id);
    return {
      ...row, text: row.text || filesText(files, gone), files: files.map(({ id, name, size, mime, image, w, h, keep }) => ({ id, name, size, ...(mime ? { mime } : {}), image: !!image, ...(w > 0 && h > 0 ? { w, h } : {}), keep })),
      ...(lost ? { lost } : { body: { ...row.body, files: files.map((f) => f.id) } }), ...(gone.length ? { gone } : {}),
    };
  });
}
/** 남겨 둔 첨부를 이번에 읽지 못함: 줄은 보이게 하고 번호(att)는 그대로 둬요. ↻ 를 누르거나 다음에 켤 때 다시 읽어요(App.jsx retrySend) */
export function showUnread(items) {
  if (!(items || []).some((x) => x.filling)) return items;
  return items.map((x) => { if (!x.filling) return x; const { filling, ...row } = x; return { ...row, text: row.text || filesText([], row.att.map(() => '')) }; });
}

/** 적어 둔 글의 첨부 번호 모두 */
export const savedAtt = (text) => parseList(text).filter(hasRow).flatMap(({ row }) => row.att || []);
/** 이 줄의 첨부 가운데 메인이 남겨 둔 것의 번호 */
export const keptAtt = (x) => x.att || (x.files || []).map((f) => f.keep).filter(Boolean);

/** 적어 둔 글 가운데 '보내지 못했어요'로 보이는 것(다른 창의 줄을 표시만 할 때, unsentMarks.js 가 읽는 모양) */
export const failedRecords = (text) => parseList(text).filter((r) => r?.failed && hasRow(r)).map(({ row: { roomId, threadId, createdAt, text: shown } }) => ({ roomId, threadId, createdAt, text: shown, state: 'failed' }));

/** 줄을 더합니다. 이미 있는 번호는 그대로 두고, 만든 순서로 놓아요. */
export function addRows(items, rows) {
  const have = new Set((items || []).map((x) => x.cid));
  const add = (rows || []).filter((x) => !have.has(x.cid));
  return add.length ? [...(items || []), ...add].sort((a, b) => a.createdAt - b.createdAt) : items;
}

/** 다른 입력칸의 줄(적어 둔 모양)을 이 입력칸의 것 뒤에 붙인 글자. 줄이 없으면 '' */
export function joinRows(mine, others) {
  const move = parseList(others).filter(hasRow);
  if (!move.length) return '';
  const have = parseList(mine);
  const ids = new Set(have.filter(hasRow).map((r) => r.row.cid));
  return JSON.stringify([...have, ...move.filter((r) => !ids.has(r.row.cid))]);
}

/** 그 입력칸에서 아직 보내지 못한 글(보내는 중·줄 섬·실패)의 글자 목록. 없으면 빈 배열. */
export function unsentTexts(items, roomId, threadId = null) {
  return (items || []).filter((x) => x.roomId === roomId && (x.threadId || null) === (threadId || null) && x.state !== 'sent' && String(x.body?.body || '').trim())
    .sort((a, b) => a.createdAt - b.createdAt).map((x) => String(x.body.body));
}

export const replyDraftKey = key => `${key}:unsent:reply`;
export const draftNamesKey = key => `${key}:unsent:names`; // 쓰던 글의 @이름이 누구인지(core/people.mjs saidNames)
export const draftFilesKey = key => `${key}:unsent:files`; // 붙여 두고 보내지 않은 파일의 번호(내용은 메인이 잠가 둠, lib/keptFiles.js)
export const questionDraftKey = key => `${key}:unsent:question`; // 답을 받지 못한 질문의 번호와 그 글(lib/useAskedQuestion.js)
export const recoveredQueueKey = key => `${key}:unsent:drafts`;

/** 입력칸으로 되살릴 글(옛 앱이 적어 둔 것과, 꺼내 쓰기를 기다리는 답장). 대화의 줄로 돌아갈 것(row)은 뺍니다. */
export function readRecovered(text) {
  return parseList(text).filter(row => !hasRow(row)).map(row => {
    const body = typeof row === 'string' ? row : row?.text;
    return { text: typeof body === 'string' ? body.trim() : '', maybe: !!row?.maybe,
      replyTo: Number.isSafeInteger(row?.replyTo) && row.replyTo > 0 ? row.replyTo : null };
  }).filter(row => row.text);
}

/**
 * 줄을 모르던 옛 앱이 적어 둔 글(글자 목록 또는 { text, maybe, replyTo } 목록)을 입력칸 초안 뒤에 붙입니다(같은 글이 이미 초안에 있으면 붙이지 않음).
 * @returns {{ key: string, text: string, unsent: string }[]} 바꿀 초안 키와 새 글자(그리고 :unsent 키는 지움)
 */
export function restoreUnsentDrafts(keys, read) {
  const out = [];
  for (const k of keys || []) {
    if (!k.startsWith('draft:') || !k.endsWith(':unsent')) continue;
    const recs = readRecovered(read(k));
    if (!recs.length && unsentRows(read(k)).length) continue; // 대화의 줄로 돌아가는 것뿐
    const key = k.slice(0, -':unsent'.length);
    const cur = String(read(key) || '');
    const savedId = Number(read(replyDraftKey(key)));
    const replyTo = Number.isSafeInteger(savedId) && savedId > 0 ? savedId : null;
    const recovered = readRecovered(read(recoveredQueueKey(key)));
    if (recs.some(item => item.replyTo) || replyTo) {
      // 서로 다른 답장은 독립된 글입니다. 작성 중인 글 뒤에 합치면 답할 사람이 바뀝니다.
      const active = cur.trim() || replyTo ? {text:cur, replyTo, maybe:false} : recs.shift();
      out.push({ key, unsent:k, text:active?.text || '', replyTo:active?.replyTo || null,
        recovered:recovered.concat(recs) });
    } else {
      const add = recs.map(row => row.text).filter(t => !cur.includes(t));
      out.push({ key, unsent:k, text:add.length ? [cur.trim(), ...add].filter(Boolean).join('\n\n') : cur,
        ...(recovered.length ? {recovered} : {}) });
    }
  }
  return out;
}

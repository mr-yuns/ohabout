// 방 기억(docs/e2ee-design.md "나만 읽는 값(방 기억·작업 공간)")의 모양과 줄 단위 합치기. Mac·폰이 같이 써요(순수 모듈, 파일·네트워크를 쓰지 않음).
//
// 방 기억은 사람마다·방마다 하나예요(내 봇의 그 방 기억). 서버에는 내 열쇠로 잠가 두고(sealed.mjs, 키 botmem:<방>) 기기마다 사본을 둬요.
//   문서 { v: 1, roomId, lines: [줄] }
//   줄   { id(무작위), text, src: [근거 글 번호], at(마지막으로 바꾼 시각 ISO), by: 'bot'|'owner', deleted?: true,
//          vis?(근거 글이 보이는 가장 낮은 자리: 근거마다 (원글 번호 ‖ 글 번호)의 가장 작은 값. 안전 모드에서 부른 사람이 읽을 수 있는 줄만 넣는 데 씀, 4.4),
//          msg?(이 줄을 기억한 봇 답의 글 번호: 그 답 아래 주인에게만 "기억했어요 · [취소]"를 보임) }
// 합치는 규칙(두 기기가 따로 고친 뒤 서버에서 만날 때, mergeMemory)
//   · 한쪽에만 있는 줄은 그대로 남아요(두 기기가 따로 더한 줄은 모두 남음).
//   · 지운 줄은 지운 표시(deleted)로 남겨 다른 기기의 옛 사본과 합쳐도 되살아나지 않아요. 지운 지 30일이 지나면 표시도 정리해요.
//   · 같은 줄을 둘 다 고쳤으면 at 이 늦은 쪽이 이겨요(같으면 글자로 정해 어느 기기에서나 같은 결과).
//   · 살아 있는 줄이 200개를 넘으면 오래된 봇 줄부터 지운 표시로 바꿔요(주인이 적은 줄은 봇 줄을 다 뺀 뒤에야 빠짐).
import { randomBytes, toBase64url } from './e2ee.mjs';

export const MEMORY_VERSION = 1;
export const MEMORY_LINES_MAX = 200; // 살아 있는 줄 수 상한(Orca MEMORY.md 200줄 규칙)
export const MEMORY_TEXT_MAX = 200; // 줄 하나의 글자 수
export const MEMORY_SRC_MAX = 8; // 줄 하나의 근거 글 번호 수
export const TOMBSTONE_DAYS = 30; // 지운 표시를 두는 날 수
const ID_RE = /^[A-Za-z0-9_-]{6,40}$/;
const BY = ['bot', 'owner'];

export const memoryKey = (roomId) => `botmem:${roomId}`;
export const newLineId = () => toBase64url(randomBytes(9));
const isoOrNull = (v) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? new Date(Date.parse(v)).toISOString() : null);

/** 줄 글 정리: 한 줄로(줄바꿈·제어 문자를 빈칸으로), 앞뒤 공백을 자르고 200자까지 */
export function cleanMemoryText(text) {
  const t = String(text ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim();
  return [...t].slice(0, MEMORY_TEXT_MAX).join('');
}

/** 줄 하나를 정리해요. 모양이 맞지 않으면 null. */
export function cleanLine(line) {
  if (!line || typeof line !== 'object' || typeof line.id !== 'string' || !ID_RE.test(line.id)) return null;
  const at = isoOrNull(line.at);
  if (!at) return null;
  if (line.deleted === true) return { id: line.id, at, deleted: true };
  const text = cleanMemoryText(line.text);
  if (!text) return null;
  const src = [...new Set((Array.isArray(line.src) ? line.src : []).filter((n) => Number.isSafeInteger(n) && n > 0))].slice(0, MEMORY_SRC_MAX);
  const pos = (n) => Number.isSafeInteger(n) && n > 0;
  return { id: line.id, text, src, at, by: BY.includes(line.by) ? line.by : 'owner', ...(pos(line.vis) ? { vis: line.vis } : {}), ...(pos(line.msg) ? { msg: line.msg } : {}) };
}

/** 문서 정리: 모르는 칸·깨진 줄은 버리고, 같은 번호가 두 번 있으면 뒤의 것을 써요. */
export function cleanMemory(doc, roomId = null) {
  const d = doc && typeof doc === 'object' && !Array.isArray(doc) ? doc : {};
  const byId = new Map();
  for (const raw of Array.isArray(d.lines) ? d.lines : []) {
    const line = cleanLine(raw);
    if (line) byId.set(line.id, line);
  }
  const room = Number.isSafeInteger(roomId) ? roomId : Number.isSafeInteger(d.roomId) ? d.roomId : null;
  return { v: MEMORY_VERSION, roomId: room, lines: [...byId.values()] };
}

export const emptyMemory = (roomId) => ({ v: MEMORY_VERSION, roomId, lines: [] });
/** 살아 있는(지우지 않은) 줄, 오래된 것부터 */
export const liveLines = (doc) => (doc?.lines || []).filter((l) => !l.deleted).sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));

// 같은 번호의 두 줄 가운데 남길 것: 지운 줄이 먼저, 그다음 at 이 늦은 쪽, 같으면 글자로 정해요.
function pick(a, b) {
  if (a.deleted || b.deleted) {
    if (a.deleted && b.deleted) return a.at >= b.at ? a : b;
    return a.deleted ? a : b;
  }
  if (a.at !== b.at) return a.at > b.at ? a : b;
  return JSON.stringify(a) >= JSON.stringify(b) ? a : b;
}

/**
 * 200줄을 넘으면 오래된 봇 줄부터, 그래도 넘으면 오래된 주인 줄을 지운 표시로 바꾸고, 30일 지난 지운 표시는 정리해요.
 * @param {{ now?: number, max?: number }} o
 */
export function capMemory(doc, { now = Date.now(), max = MEMORY_LINES_MAX } = {}) {
  const d = cleanMemory(doc);
  const at = new Date(now).toISOString();
  const cutoff = new Date(now - TOMBSTONE_DAYS * 864e5).toISOString();
  const live = liveLines(d);
  const drop = new Set();
  if (live.length > max) {
    const over = live.length - max;
    const order = [...live.filter((l) => l.by === 'bot'), ...live.filter((l) => l.by !== 'bot')];
    for (const l of order.slice(0, over)) drop.add(l.id);
  }
  const lines = d.lines
    .map((l) => (drop.has(l.id) ? { id: l.id, at, deleted: true } : l))
    .filter((l) => !(l.deleted && l.at < cutoff));
  return { ...d, lines };
}

/**
 * 두 사본을 줄 번호로 합쳐요(서버 값과 이 기기 값). 어느 쪽이 먼저든 같은 결과예요.
 * @param {object|null} server @param {object|null} local @param {{ now?: number, roomId?: number }} o
 */
export function mergeMemory(server, local, { now = Date.now(), roomId = null } = {}) {
  const a = cleanMemory(server, roomId);
  const b = cleanMemory(local, roomId);
  const byId = new Map(a.lines.map((l) => [l.id, l]));
  for (const l of b.lines) byId.set(l.id, byId.has(l.id) ? pick(byId.get(l.id), l) : l);
  const room = roomId ?? a.roomId ?? b.roomId ?? null;
  const lines = [...byId.values()].sort((x, y) => x.at.localeCompare(y.at) || x.id.localeCompare(y.id));
  return capMemory({ v: MEMORY_VERSION, roomId: room, lines }, { now });
}

// ── 고치기(화면·봇이 쓰는 작은 도우미). 모두 새 문서를 돌려줘요.

/** 줄 더하기. by: 'bot'(봇이 기억함)·'owner'(주인이 적음) */
export function addLines(doc, items, { by = 'owner', now = Date.now() } = {}) {
  const d = cleanMemory(doc);
  const at = new Date(now).toISOString();
  const added = [];
  for (const it of items || []) {
    const text = cleanMemoryText(it?.text);
    if (!text) continue;
    // 같은 글의 살아 있는 줄이 이미 있으면 근거만 합쳐요(봇이 같은 것을 거듭 기억하지 않게)
    const same = d.lines.find((l) => !l.deleted && l.text === text);
    if (same) {
      const src = [...new Set([...same.src, ...(it.src || [])])].slice(0, MEMORY_SRC_MAX);
      if (src.length !== same.src.length) Object.assign(same, { src, at });
      continue;
    }
    const line = cleanLine({ id: newLineId(), text, src: it.src || [], at, by, vis: it.vis, msg: it.msg });
    if (line) { d.lines.push(line); added.push(line); }
  }
  return { doc: capMemory(d, { now }), added };
}

/** 줄 고치기(글만). 없는 줄이나 지운 줄은 그대로 둬요. */
export function editLine(doc, id, text, { now = Date.now() } = {}) {
  const d = cleanMemory(doc);
  const t = cleanMemoryText(text);
  const line = d.lines.find((l) => l.id === id && !l.deleted);
  if (!line || !t) return d;
  Object.assign(line, { text: t, at: new Date(now).toISOString(), by: 'owner' });
  return d;
}

/** 줄 지우기(지운 표시로 남김) */
export function deleteLine(doc, id, { now = Date.now() } = {}) {
  const d = cleanMemory(doc);
  d.lines = d.lines.map((l) => (l.id === id ? { id, at: new Date(now).toISOString(), deleted: true } : l));
  return d;
}

/**
 * 방금 지운 줄 되살리기(지운 뒤 알림의 [되돌리기]). 지운 표시는 합칠 때 늘 이겨서(pick) 같은 번호로는 되살릴 수 없어,
 * 지우기 전 줄의 글·근거·쓴 쪽·시각·보이는 자리(vis)·기억한 답(msg)을 그대로 새 번호의 줄로 넣어요. 같은 글의 살아 있는 줄이 이미 있으면 그대로 둬요.
 */
/** 화면이 보낸 되살릴 줄(IPC·다리 입력)에서 알려진 칸만 골라요. 모양이 틀리면 null(값 확인은 restoreLine 의 cleanLine). */
export function restoreInput(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.text !== 'string' || !raw.text.trim()) return null;
  const { text, src, by, at, vis, msg } = raw;
  return { text: text.slice(0, MEMORY_TEXT_MAX * 2), src: Array.isArray(src) ? src.slice(0, MEMORY_SRC_MAX) : [], by, at, vis, msg };
}

export function restoreLine(doc, line, { now = Date.now() } = {}) {
  const d = cleanMemory(doc);
  const text = cleanMemoryText(line?.text);
  if (!text || d.lines.some((l) => !l.deleted && l.text === text)) return d;
  const back = cleanLine({ ...line, id: newLineId(), text, at: isoOrNull(line?.at) || new Date(now).toISOString(), deleted: false });
  if (back) d.lines.push(back);
  return capMemory(d, { now });
}

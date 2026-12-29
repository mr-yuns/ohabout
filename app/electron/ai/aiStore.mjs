// 에이전트 대화에 붙는 큰 자료(도구 결과 이미지·긴 출력 전체)를 보관합니다.
// 진행 조각(feed.mjs)에는 짧은 참조({ ref, mime } · full)만 싣고, 화면은 필요할 때 메인 프로세스에 그 참조로 받아 갑니다
// (화면의 CSP 는 img-src 'self' data: 라 file:// 을 쓰지 않고, 메인이 data URL 로 넘김).
// - 이미지: 내용으로 종류를 확인(sniffImage)한 PNG·JPEG·GIF·WebP 만, 하나에 20MB 까지
// - 출력 전체: 글자만, 하나에 5MB 까지
// 디스크에는 잠가서 둡니다(내 AI 기록 privateLog.mjs 와 같은 방식).
//   <앱 데이터 폴더>/ai-store/<서버 주소 해시>/<사용자 번호>/
//     key.bin       보관 열쇠(32바이트 무작위 값)를 Electron safeStorage(macOS 키체인의 열쇠)로 잠근 것
//     <이름>.<확장자> 내용을 보관 열쇠로 잠근 것(AES-256-GCM, 이름을 함께 묶어 다른 이름의 파일과 바꿔 끼울 수 없음)
//   이름은 보관 열쇠로 만든 HMAC-SHA256 이라, 열쇠 없이는 이름만 보고 "이 내용이 있다"를 확인할 수 없어요.
// 계정마다 따로 두고, 로그아웃하면 닫습니다(파일은 키체인 없이는 열 수 없는 잠긴 채로 남음). 다른 계정은 그 파일을 읽지 못해요.
// 이렇게는 디스크에 쓰지 않고 이번 실행 동안 메모리에만 둡니다(앱을 끄면 사라지고 화면은 "찾지 못했어요"):
//   - persist: false 로 보관한 것(남의 글이 실리는 실행: 기록 없는 대화·질문 조사·흐름 작업 등, 실행부가 정함)
//   - 로그인 전·로그아웃 뒤, 열쇠를 준비하는 동안, 잠글 수 없는 Mac(키체인 없음·글자 그대로 두는 방식)
// 정리(prune): 계정을 열 때·하루에 한 번·보관한 합이 500MB 를 넘을 때마다, 30일 넘게 쓰지 않은 것을 지우고 합이 500MB 를 넘으면 오래 쓰지 않은 것부터 지웁니다.
//   쓴 시각은 파일의 수정 시각이고, 보관·읽기 때마다 바꿉니다(자주 보는 것이 먼저 지워지지 않게).
//   지워진 참조는 화면에서 "이미지를 찾지 못했어요"로 보이고, 지난 대화를 다시 읽으면(Claude·Codex 기록) 다시 만들어집니다.
// 쓰기는 임시 파일 → 이름 바꾸기로 하고, 풀리지 않거나 이름과 내용이 맞지 않는 파일은 없는 것으로 보고 지웁니다.
// 설정하지 않으면(시험·폰) 아무것도 보관하지 않고 null 을 돌려줍니다.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { closeSync, constants as fsc, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, renameSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sniffImage } from '../previewKind.mjs';
import { isSensitivePath } from './sensitive.mjs';
import { safeBox } from '../keyStore.mjs';
import { readKept } from '../readKept.mjs';
import { writeWhole } from '../aside.mjs';
import { t } from '../../core/i18n/index.mjs';
import { ownError } from './ownError.mjs';

export const AI_IMAGE_MAX = 20 * 1024 * 1024;
export const AI_TEXT_MAX = 5 * 1024 * 1024;
export const AI_STORE_MAX = 500 * 1024 * 1024;
export const AI_STORE_DAYS = 30;
export const AI_MEMORY_MAX = 64 * 1024 * 1024; // 메모리에만 두는 몫의 합(넘으면 오래 쓰지 않은 것부터 버림)
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
const MIME = Object.fromEntries(Object.entries(EXT).map(([m, e]) => [e, m]));
// 참조 모양: 64자리 hex + 확장자. 이 모양이 아니면 읽지 않습니다(경로를 받지 않음).
export const IMAGE_REF = /^[a-f0-9]{64}\.(png|jpg|gif|webp)$/;
export const TEXT_REF = /^[a-f0-9]{64}\.txt$/;
const NONCE = 12;
const TAG = 16;

let base = ''; // <앱 데이터 폴더>/ai-store
let box = null;
let cap = AI_STORE_MAX; // 보관한 합의 상한(시험에서 줄여 씀)
let scope = null; // 지금 계정: { dir, key, nameKey, total }
let turn = 0; // 계정이 바뀔 때마다 올립니다(늦게 끝난 열쇠 읽기가 다른 계정에 적용되지 않게)
const memKey = randomBytes(32); // 메모리에만 두는 것의 이름 열쇠(실행마다 새로)
const memory = new Map(); // 이름 → 평문 Buffer(넣은·읽은 순서가 곧 최근 쓴 순서)
let memBytes = 0;
const fileRefs = new Map(); // 경로 → { key: 크기·수정 시각·보관 방식, ref } (같은 파일을 기록을 다시 읽을 때마다 해시하지 않게)

function clearMemory() {
  memory.clear();
  memBytes = 0;
  fileRefs.clear();
}

/**
 * 보관 폴더와 safeStorage 를 정합니다(메인 프로세스가 앱을 켤 때 한 번). 빈 값이면 보관하지 않습니다.
 * 계정을 열기(setAiStoreScope) 전에는 메모리에만 둡니다. 잠그기 전 형식(폴더 바로 아래의 평문 파일)은 지웁니다.
 */
export function configureAiStore(dir, { safeStorage = null, maxBytes = AI_STORE_MAX } = {}) {
  base = dir ? String(dir) : '';
  cap = maxBytes;
  box = safeStorage ? safeBox(safeStorage) : null;
  scope = null;
  turn += 1;
  clearMemory();
  if (!base) return;
  mkdirSync(base, { recursive: true, mode: 0o700 });
  try {
    for (const n of readdirSync(base)) if (IMAGE_REF.test(n) || TEXT_REF.test(n)) { try { unlinkSync(join(base, n)); } catch { /* 다음에 */ } }
  } catch { /* 읽지 못하면 그대로 */ }
}
export const aiStoreDir = () => scope?.dir || '';

/**
 * 로그인하면 그 서버·계정의 보관소를 엽니다(로그아웃하면 null 을 넘겨 닫습니다). 바뀔 때 메모리에 둔 것은 버립니다(다른 계정이 보지 않게).
 * 열쇠를 키체인에서 푸는 동안은 메모리에만 둡니다.
 */
export async function setAiStoreScope(serverUrl, userId) {
  const mine = (turn += 1);
  scope = null;
  clearMemory();
  if (!base || !serverUrl || !userId) return;
  const dir = join(base, createHash('sha1').update(String(serverUrl)).digest('hex').slice(0, 10), String(userId));
  const key = await loadKey(dir);
  if (mine !== turn || !key) return; // 그사이 로그아웃했거나 다른 계정으로 바뀜, 또는 잠글 수 없는 Mac
  scope = { dir, key, nameKey: createHmac('sha256', key).update('ohabout/ai-store/name').digest(), total: 0 };
  pruneAiStore();
}

// 보관 열쇠를 읽거나 새로 만듭니다. 안전하게 잠가 둘 수 없으면 null(메모리에만 둠).
// 풀리지 않는 열쇠면 그 열쇠로 잠근 것은 다시 열 수 없으므로 함께 지우고 새로 시작합니다(다시 만들 수 있는 사본이라).
// 열쇠 파일이 있는데 읽지 못했으면(열린 파일이 너무 많음 등) 지우지 않고 이번에는 메모리에만 둬요.
async function loadKey(dir) {
  try {
    if (!box || !(await box.available())) return null;
    const file = join(dir, 'key.bin');
    const raw = readKept(file);
    if (raw) {
      try {
        const saved = JSON.parse(await box.open(raw));
        const key = Buffer.from(String(saved.key || ''), 'base64url');
        if (saved.v === 1 && key.length === 32) return key;
      } catch { /* 아래에서 새로 */ }
      rmSync(dir, { recursive: true, force: true });
    }
    const key = randomBytes(32);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeWhole(file, await box.seal(JSON.stringify({ v: 1, key: key.toString('base64url') })));
    return key;
  } catch {
    return null;
  }
}

const nameOf = (k, bytes, ext) => `${createHmac('sha256', k).update(bytes).digest('hex')}.${ext}`;
const aad = (name) => Buffer.from(`ohabout/ai-store|${name}`);
function seal(key, bytes, name) {
  const nonce = randomBytes(NONCE);
  const c = createCipheriv('aes-256-gcm', key, nonce);
  c.setAAD(aad(name));
  const body = Buffer.concat([c.update(bytes), c.final()]);
  return Buffer.concat([nonce, body, c.getAuthTag()]);
}
function unseal(key, raw, name) {
  if (raw.length < NONCE + TAG) throw new Error('short');
  const d = createDecipheriv('aes-256-gcm', key, raw.subarray(0, NONCE));
  d.setAAD(aad(name));
  d.setAuthTag(raw.subarray(raw.length - TAG));
  return Buffer.concat([d.update(raw.subarray(NONCE, raw.length - TAG)), d.final()]);
}
const touch = (path) => { try { const now = new Date(); utimesSync(path, now, now); } catch { /* 시각만 못 바꿈 */ } };

function remember(name, bytes) {
  if (memory.has(name)) { memBytes -= memory.get(name).length; memory.delete(name); }
  memory.set(name, bytes);
  memBytes += bytes.length;
  for (const [n, b] of memory) {
    if (memBytes <= AI_MEMORY_MAX || n === name) break;
    memory.delete(n);
    memBytes -= b.length;
  }
  return name;
}

function put(bytes, ext, persist) {
  const s = persist ? scope : null;
  if (!s) return remember(nameOf(memKey, bytes, ext), bytes);
  const name = nameOf(s.nameKey, bytes, ext);
  const path = join(s.dir, name);
  // 같은 이름이 이미 있고 크기가 맞으면 시각만 바꿉니다(내용이 깨졌으면 읽을 때 없는 것으로 보고 지움).
  try { if (statSync(path).size === bytes.length + NONCE + TAG) { touch(path); return name; } } catch { /* 없음 */ }
  const sealed = seal(s.key, bytes, name);
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    writeFileSync(tmp, sealed, { mode: 0o600 });
    renameSync(tmp, path);
  } catch (e) {
    try { unlinkSync(tmp); } catch { /* 없음 */ }
    throw e;
  }
  s.total += sealed.length;
  if (s.total > cap) pruneAiStore();
  return name;
}

// 보관한 것의 평문. 메모리 → 지금 계정의 디스크 순으로 찾고, 풀리지 않거나 이름과 내용이 맞지 않으면 지우고 없는 것으로 봅니다.
function take(name) {
  const hit = memory.get(name);
  if (hit) { memory.delete(name); memory.set(name, hit); return hit; }
  const s = scope;
  if (!s) return null;
  const path = join(s.dir, name);
  let raw;
  try { raw = readFileSync(path); } catch { return null; }
  try {
    const bytes = unseal(s.key, raw, name);
    if (nameOf(s.nameKey, bytes, name.split('.').pop()) !== name) throw new Error('mismatch');
    touch(path);
    return bytes;
  } catch {
    try { unlinkSync(path); s.total = Math.max(0, s.total - raw.length); } catch { /* 다음 정리 때 */ }
    return null;
  }
}

/** 이미지 바이트(Buffer)나 base64 글을 보관합니다. 그림이 아니거나 너무 크면 null. persist: false 면 메모리에만. → { ref, mime } */
export function keepImage(data, { persist = true } = {}) {
  if (!base || !data) return null;
  let bytes;
  try { bytes = Buffer.isBuffer(data) ? data : typeof data === 'string' && data.length <= 4 * Math.ceil(AI_IMAGE_MAX / 3) + 4 ? Buffer.from(data.replace(/^data:image\/[a-z]+;base64,/, ''), 'base64') : null; } catch { return null; }
  if (!bytes || !bytes.length || bytes.length > AI_IMAGE_MAX) return null;
  const mime = sniffImage(bytes.subarray(0, 16));
  if (!mime) return null;
  try { return { ref: put(bytes, EXT[mime], persist), mime }; } catch { return null; }
}

/**
 * 에이전트가 보거나 만든 이미지 파일(Codex 이미지 보기·이미지 만들기)을 보관합니다. 비밀값이 들 수 있는 이름, 그림이 아닌 내용, 20MB 넘는 파일은 null.
 * 같은 파일(크기·수정 시각이 같음)은 다시 읽지 않습니다. 확인과 읽기 사이에 링크가 바뀌지 않게, 실제 경로를 링크를 따라가지 않고 한 번 연 뒤 그 파일에서 확인하고 읽습니다.
 */
export function keepImageFile(path, { persist = true } = {}) {
  if (!base || typeof path !== 'string' || !path.startsWith('/') || /[\u0000-\u001f]/.test(path) || isSensitivePath(path)) return null;
  let fd = -1;
  try {
    const real = realpathSync.native(path);
    if (isSensitivePath(real)) return null;
    fd = openSync(real, fsc.O_RDONLY | (fsc.O_NOFOLLOW || 0));
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > AI_IMAGE_MAX || !st.size) return null;
    const key = `${st.size}:${st.mtimeMs}:${persist && scope ? 'd' : 'm'}`;
    const hit = fileRefs.get(real);
    if (hit?.key === key && (memory.has(hit.ref.ref) || (scope && existsSync(join(scope.dir, hit.ref.ref))))) return hit.ref;
    const bytes = Buffer.alloc(st.size);
    let got = 0;
    while (got < bytes.length) {
      const n = readSync(fd, bytes, got, bytes.length - got, got);
      if (!n) break;
      got += n;
    }
    if (got !== bytes.length || !sniffImage(bytes.subarray(0, 16))) return null;
    const ref = keepImage(bytes, { persist });
    if (ref) {
      fileRefs.set(real, { key, ref });
      if (fileRefs.size > 2000) fileRefs.delete(fileRefs.keys().next().value);
    }
    return ref;
  } catch { return null; } finally { if (fd >= 0) try { closeSync(fd); } catch { /* 이미 닫힘 */ } }
}

/** 긴 출력 전체를 보관합니다. persist: false 면 메모리에만. → 참조(글) 또는 null */
export function keepText(text, { persist = true } = {}) {
  if (!base || typeof text !== 'string' || !text) return null;
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length > AI_TEXT_MAX) return null;
  try { return put(bytes, 'txt', persist); } catch { return null; }
}

/** 보관한 이미지의 바이트와 종류(참조 모양이 맞고, 내용이 여전히 그림인 것만). 없으면 오류. */
export function imageBytes(ref) {
  if (!base || typeof ref !== 'string' || !IMAGE_REF.test(ref)) throw ownError(t('agents.store.badImageRef'));
  const bytes = take(ref);
  if (!bytes) throw ownError(t('agents.store.imageGone'));
  const mime = sniffImage(bytes.subarray(0, 16));
  if (!mime || mime !== MIME[ref.split('.').pop()]) throw ownError(t('agents.store.imageNotFound'));
  return { bytes, mime };
}
/** 보관한 이미지를 data URL 로. 없으면 오류. */
export function readImage(ref) {
  const { bytes, mime } = imageBytes(ref);
  return `data:${mime};base64,${bytes.toString('base64')}`;
}

/** 보관한 출력 전체를 글로. 없으면 오류. */
export function readText(ref) {
  if (!base || typeof ref !== 'string' || !TEXT_REF.test(ref)) throw ownError(t('agents.store.badOutputRef'));
  const bytes = take(ref);
  if (!bytes) throw ownError(t('agents.store.outputGone'));
  return bytes.toString('utf8');
}

/**
 * 이미지 머리에서 가로·세로를 읽습니다(순수 함수, 그림을 풀지 않음). PNG·JPEG·GIF·WebP. 모르면 null.
 * 아주 큰 그림(압축 폭탄)을 풀기 전에 거르려고 씁니다.
 */
export function imageSize(b) {
  if (!Buffer.isBuffer(b)) return null;
  const mime = sniffImage(b.subarray(0, 16));
  if (mime === 'image/png') return b.length >= 24 ? { width: b.readUInt32BE(16), height: b.readUInt32BE(20) } : null;
  if (mime === 'image/gif') return b.length >= 10 ? { width: b.readUInt16LE(6), height: b.readUInt16LE(8) } : null;
  if (mime === 'image/webp') {
    const kind = b.toString('latin1', 12, 16);
    if (kind === 'VP8 ' && b.length >= 30) return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    if (kind === 'VP8L' && b.length >= 25) return { width: 1 + (((b[22] & 0x3f) << 8) | b[21]), height: 1 + (((b[24] & 0x0f) << 10) | (b[23] << 2) | ((b[22] & 0xc0) >> 6)) };
    if (kind === 'VP8X' && b.length >= 30) return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
    return null;
  }
  if (mime === 'image/jpeg') {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      if (m === 0xff) { i += 1; continue; }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
      if (m === 0xd9 || m === 0xda) return null;
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return null;
}

/**
 * 지금 계정의 보관소에서 오래 쓰지 않은 것부터 지웁니다: maxAgeDays 넘게 쓰지 않은 것은 모두, 그 뒤에도 합이 maxBytes 를 넘으면 오래된 것부터.
 * 쓴 시각은 파일의 수정 시각입니다(보관·읽을 때 바꿈). 쓰다 남은 임시 파일도 지웁니다. → 지운 수
 */
export function pruneAiStore({ maxBytes = cap, maxAgeDays = AI_STORE_DAYS, now = Date.now() } = {}) {
  const s = scope;
  if (!s) return 0;
  let list;
  try {
    const names = readdirSync(s.dir);
    for (const n of names) if (n.endsWith('.tmp')) { try { if (now - statSync(join(s.dir, n)).mtimeMs > 3600e3) unlinkSync(join(s.dir, n)); } catch { /* 다음에 */ } }
    list = names.filter((n) => IMAGE_REF.test(n) || TEXT_REF.test(n)).map((n) => { try { const st = statSync(join(s.dir, n)); return { n, size: st.size, at: st.mtimeMs }; } catch { return null; } }).filter(Boolean);
  } catch { return 0; }
  list.sort((a, b) => a.at - b.at);
  let total = list.reduce((sum, x) => sum + x.size, 0);
  let removed = 0;
  for (const x of list) {
    if (now - x.at <= maxAgeDays * 86400e3 && total <= maxBytes) continue;
    try { unlinkSync(join(s.dir, x.n)); removed++; total -= x.size; } catch { /* 다음에 */ }
  }
  s.total = total;
  return removed;
}

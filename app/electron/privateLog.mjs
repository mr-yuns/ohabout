// 내 AI 와 나눈 대화·조사 기록: 이 Mac 에만 남고 방 서버로는 보내지 않습니다.
// 기록에는 방에서 푼 글(질문, 내 AI 의 답 초안)이 들어 있으므로 디스크에는 잠가서 둡니다. 찾기 색인(searchIndex.mjs)과 같은 방식입니다.
//   <앱 데이터 폴더>/private/<서버 주소 해시>/<사용자 번호>/
//     key.bin       기록 열쇠(32바이트 무작위 값)를 Electron safeStorage(macOS 키체인의 열쇠)로 잠근 것
//     room-N.bin    그 방의 기록(JSON)을 기록 열쇠로 잠근 것(AES-256-GCM, 방 번호를 함께 묶어 다른 방의 파일과 바꿔 끼울 수 없음)
// 기록은 로그아웃해도 지우지 않습니다(사용자의 AI 기록). 로그아웃한 뒤에는 키체인 없이는 열 수 없는 잠긴 파일만 남습니다.
// safeStorage 를 쓸 수 없으면(키체인 없음, 글자 그대로 두는 방식) 디스크에 쓰지 않고 그 실행 동안 메모리에만 둡니다.
// 잠그기 전의 평문 파일(room-N.json)이 있으면 잠근 형식으로 옮기고 평문은 지웁니다(잠글 수 없는 Mac 에서는 읽기만 하고 그대로 둡니다).
// 쓰기는 임시 파일 → fsync → 이름 바꾸기로 합니다(쓰는 중에 꺼져도 그 방의 기록이 반쯤 쓰인 파일로 남지 않게).
// 읽지 못하는 기록 파일은 덮어쓰지 않고 room-N.bin.broken-<시각> 으로 옆에 남긴 뒤 새로 시작합니다(방마다 세 개까지).
// 기록 열쇠 파일을 풀지 못하면 새 열쇠로 덮지 않습니다: 열쇠와 그 열쇠로 잠근 기록을 broken-<시각>/ 폴더로 옮겨 두고 새 열쇠로 시작하며 알립니다(setProblemHandler).
// 방마다 읽은 기록은 메모리에 몇 개 들고 있어(최근에 쓴 방), 한 줄을 더할 때마다 파일을 다시 풀지 않습니다.
// 기록이 큰 방(마지막으로 쓴 파일이 LARGE_BYTES 넘음)은 바로 쓰지 않고 LARGE_DELAY_MS 동안 모아 한 번에 씁니다
// (줄마다 수 MB 를 다시 잠가 쓰느라 앱이 멈칫하지 않게). 계정을 바꾸거나 앱을 끌 때(flushLogs) 남은 것을 씁니다.
// Electron 을 직접 쓰지 않습니다. 폴더와 safeStorage 는 메인 프로세스가 configure 로 넘깁니다(시험에서는 임시 폴더와 가짜 safeStorage).
import { chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import crypto from 'node:crypto';
import { roomNo } from './ipcGuard.mjs';
import { decryptBytes, encryptBytes } from './e2ee.mjs';
import { safeBox } from './keyStore.mjs';

const MAX = 400;
const CACHE_ROOMS = 8; // 메모리에 들고 있는 방 기록 수(가장 최근에 쓴 방부터)
const LARGE_BYTES = 1024 * 1024;
const LARGE_DELAY_MS = 1000;
const BROKEN_KEEP = 3;
const KIND = 'local.ailog'; // 잠글 때 함께 묶는 이름(방 열쇠로 잠근 글과 섞이지 않게)
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');
// 기록을 열지 못했을 때(파일·열쇠가 깨짐) 알려 줄 곳: (kind: 'room'|'key', detail) → 메인 프로세스가 기록과 화면 안내에 씀
let onProblem = null;
export function setProblemHandler(fn) {
  onProblem = fn;
}
const problem = (kind, detail) => { try { onProblem?.(kind, detail); } catch {} };
let root = null; // <앱 데이터 폴더>/private
let box = null;
// 지금 계정: { dir, key(잠글 수 있을 때), memory(잠글 수 없을 때 방 번호 → 기록), ready }
let scope = null;
let turn = 0; // 계정이 바뀔 때마다 올립니다(늦게 끝난 열쇠 읽기가 다른 계정에 적용되지 않게)

/** 메인 프로세스가 앱을 켤 때 한 번: 기록을 둘 폴더와 Electron 의 safeStorage 를 넘깁니다. */
export function configure({ dir, safeStorage }) {
  root = dir;
  box = safeBox(safeStorage);
}

/**
 * 로그인하면 그 서버·계정의 기록을 엽니다(로그아웃하면 null 을 넘겨 닫습니다). 열쇠를 키체인에서 푸는 동안 기다려야 하므로 Promise 를 돌려줍니다.
 * 그사이의 읽기·쓰기는 메모리에 두었다가 열쇠가 준비되면 파일에 합칩니다.
 */
export async function setScope(serverUrl, userId) {
  flushLogs(); // 바꾸기 전에 모아 둔 쓰기를 마칩니다.
  const mine = (turn += 1);
  if (!serverUrl || !userId || !root) {
    scope = null;
    return;
  }
  const dir = join(root, crypto.createHash('sha1').update(serverUrl).digest('hex').slice(0, 10), String(userId));
  const opening = { dir, key: null, memory: new Map(), ready: false, cache: new Map(), sizes: new Map(), dirty: new Set(), timer: null };
  scope = opening;
  const key = await loadKey(dir);
  if (mine !== turn) return; // 그사이 로그아웃했거나 다른 계정으로 바뀜
  opening.key = key;
  opening.ready = true;
  if (key) {
    migratePlain(opening);
    // 열쇠를 기다리는 동안 메모리에 쌓인 줄을 파일에 합칩니다.
    for (const [roomId, list] of opening.memory) writeLog(roomId, [...readFile(opening, roomId), ...list]);
    opening.memory.clear();
  } else {
    // 잠글 수 없는 Mac: 예전 평문 기록이 있으면 읽어만 두고(지우지 않음), 새 줄은 메모리에만 둡니다.
    for (const roomId of legacyRooms(dir)) opening.memory.set(roomId, [...readPlain(dir, roomId), ...(opening.memory.get(roomId) || [])]);
  }
}

// 기록 열쇠를 읽거나 새로 만듭니다. 안전하게 잠가 둘 수 없으면 null(메모리에만 둠).
async function loadKey(dir) {
  try {
    if (!box || !(await box.available())) return null;
    const file = join(dir, 'key.bin');
    if (existsSync(file)) {
      try {
        const saved = JSON.parse(await box.open(readFileSync(file)));
        const key = Buffer.from(String(saved.key || ''), 'base64url');
        if (saved.v === 1 && key.length === 32) return key;
      } catch { /* 아래에서 옆으로 치웁니다 */ }
      // 풀리지 않는 열쇠: 덮어쓰지 않고, 열쇠와 그 열쇠로 잠근 기록을 함께 옆 폴더로 옮겨 둔 뒤 새 열쇠로 시작합니다(예전 기록을 지우지 않음).
      const aside = join(dir, `broken-${stamp()}`);
      mkdirSync(aside, { recursive: true, mode: 0o700 });
      for (const name of readdirSync(dir)) if (name === 'key.bin' || /^room-\d+\.bin$/.test(name)) renameSync(join(dir, name), join(aside, name));
      problem('key', aside);
    }
    const key = crypto.randomBytes(32);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(file, await box.seal(JSON.stringify({ v: 1, key: key.toString('base64url') })), { mode: 0o600 });
    chmodSync(file, 0o600);
    return key;
  } catch {
    return null;
  }
}

const about = (roomId) => ({ roomId, kind: KIND, keyVersion: 1 });
// 방 번호는 양의 정수만 받습니다(번호 자리에 경로를 넣어 다른 파일을 읽거나 덮어쓸 수 없게).
const sealedFile = (dir, roomId) => join(dir, `room-${roomNo(roomId)}.bin`);
const plainFile = (dir, roomId) => join(dir, `room-${roomNo(roomId)}.json`);

function legacyRooms(dir) {
  try {
    return readdirSync(dir).map((name) => /^room-(\d{1,15})\.json$/.exec(name)).filter(Boolean).map((m) => Number(m[1]));
  } catch {
    return [];
  }
}
function readPlain(dir, roomId) {
  try {
    const list = JSON.parse(readFileSync(plainFile(dir, roomId), 'utf8'));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
// 잠그기 전의 평문 기록을 잠근 형식으로 옮기고 평문을 지웁니다.
function migratePlain(s) {
  for (const roomId of legacyRooms(s.dir)) {
    try {
      const old = readPlain(s.dir, roomId);
      if (old.length && !existsSync(sealedFile(s.dir, roomId))) writeFile(s, roomId, old.slice(-MAX));
      rmSync(plainFile(s.dir, roomId), { force: true });
    } catch { /* 옮기지 못한 파일은 다음에 다시 시도합니다 */ }
  }
}
function readFile(s, roomId) {
  const file = sealedFile(s.dir, roomId);
  let raw;
  try {
    raw = readFileSync(file);
  } catch {
    return []; // 아직 없는 기록
  }
  try {
    const list = JSON.parse(decryptBytes(s.key, raw, about(roomId)).toString('utf8'));
    if (Array.isArray(list)) return list;
  } catch { /* 아래 */ }
  // 풀리지 않거나 모양이 다른 파일: 다음 쓰기가 덮지 않게 옆으로 치워 두고(세 개까지) 빈 기록에서 시작합니다.
  try {
    renameSync(file, `${file}.broken-${stamp()}`);
    const base = `room-${roomNo(roomId)}.bin.broken-`;
    const old = readdirSync(s.dir).filter((n) => n.startsWith(base)).sort();
    for (const n of old.slice(0, Math.max(0, old.length - BROKEN_KEEP))) rmSync(join(s.dir, n), { force: true });
  } catch { /* 치우지 못하면 아래 쓰기도 실패할 수 있으나 기록을 잃지는 않음 */ }
  problem('room', roomNo(roomId));
  return [];
}
// 임시 파일에 쓰고 fsync 한 뒤 이름을 바꿉니다(쓰는 중에 꺼져도 옛 기록 아니면 새 기록, 둘 중 하나가 온전히 남음).
function writeFile(s, roomId, list) {
  mkdirSync(s.dir, { recursive: true, mode: 0o700 });
  const file = sealedFile(s.dir, roomId);
  const tmp = `${file}.tmp`;
  const fd = openSync(tmp, 'w', 0o600);
  try {
    const sealed = encryptBytes(s.key, Buffer.from(JSON.stringify(list), 'utf8'), about(roomId));
    writeFileSync(fd, sealed);
    fsyncSync(fd);
    s.sizes?.set(roomId, sealed.length);
  } finally {
    closeSync(fd);
  }
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}
// 메모리에 든 방 기록(최근에 쓴 CACHE_ROOMS 개). 없으면 파일에서 읽어 넣습니다.
function cached(s, id) {
  let list = s.cache.get(id);
  if (list) s.cache.delete(id);
  else list = readFile(s, id);
  s.cache.set(id, list);
  for (const old of [...s.cache.keys()]) {
    if (s.cache.size <= CACHE_ROOMS) break;
    if (!s.dirty.has(old)) s.cache.delete(old);
  }
  return list;
}

// 큰 방의 쓰기를 모아 둡니다. 모아 둔 방은 메모리에서 빼지 않습니다(쓰기 전에 빠지면 그 줄을 잃음).
function later(s, id) {
  s.dirty.add(id);
  if (s.timer) return;
  s.timer = setTimeout(() => { s.timer = null; flushScope(s); }, LARGE_DELAY_MS);
  s.timer.unref?.();
}
function flushScope(s) {
  clearTimeout(s.timer);
  s.timer = null;
  for (const id of [...s.dirty]) {
    s.dirty.delete(id);
    const list = s.cache.get(id);
    if (!list || !s.key) continue;
    try { writeFile(s, id, list); } catch { problem('write', id); }
  }
}
/** 모아 둔 쓰기를 지금 마칩니다(앱을 끌 때). */
export function flushLogs() {
  if (scope?.ready && scope.key) flushScope(scope);
}

/**
 * 작업 공간 일지(workspace.mjs 의 journal.bin)처럼 이 기록 열쇠로 잠가 둘 다른 파일: 같은 열쇠로 잠그되 종류 이름(kind)과 방 번호를 함께 묶어
 * 기록 파일·다른 방의 일지와 바꿔 끼울 수 없어요. 열쇠가 아직 없거나 잠글 수 없는 Mac 이면 null(부른 쪽은 디스크에 쓰지 않음).
 */
export function sealLocal(roomId, kind, bytes) {
  if (!scope?.ready || !scope.key) return null;
  return encryptBytes(scope.key, Buffer.from(bytes), { roomId: roomNo(roomId), kind: `local.${kind}`, keyVersion: 1 });
}
/** sealLocal 로 잠근 것을 풀어요. 열쇠가 없으면 null, 풀리지 않으면 던져요. */
export function openLocal(roomId, kind, blob) {
  if (!scope?.ready || !scope.key) return null;
  return decryptBytes(scope.key, blob, { roomId: roomNo(roomId), kind: `local.${kind}`, keyVersion: 1 });
}

/** 이 계정의 기록 폴더(기록 열쇠가 준비됐을 때만). 열쇠가 없으면 '' — 부른 쪽은 디스크에 쓰지 않습니다. 이 폴더는 계정 삭제 때 지워지는 범위(accountScope.mjs)예요. */
export function scopeDir() {
  return scope?.ready && scope.key ? scope.dir : '';
}

export function readLog(roomId) {
  if (!scope) return [];
  const id = roomNo(roomId);
  if (scope.ready && scope.key) return [...cached(scope, id)];
  return [...(scope.memory.get(id) || [])];
}

// 기록이 MAX 줄을 넘어 오래된 줄이 빠질 때 알려 줄 곳(그 줄에 붙어 있던 파일을 지우는 데 씁니다).
let onTrim = null;
export function setTrimHandler(fn) {
  onTrim = fn;
}

function writeLog(roomId, list) {
  const id = roomNo(roomId);
  const dropped = list.length > MAX ? list.slice(0, list.length - MAX) : [];
  const kept = list.slice(-MAX);
  if (scope.ready && scope.key) {
    scope.cache.delete(id);
    scope.cache.set(id, kept);
    if ((scope.sizes.get(id) || 0) > LARGE_BYTES) later(scope, id);
    else {
      scope.dirty.delete(id);
      writeFile(scope, id, kept);
    }
  } else scope.memory.set(id, kept);
  if (dropped.length) { try { onTrim?.(id, dropped); } catch {} }
}

/** 기록 한 줄을 더하고 그 줄을 돌려줍니다. */
export function appendLog(roomId, entry) {
  if (!scope) return null;
  const list = readLog(roomId);
  const item = { id: crypto.randomUUID(), at: new Date().toISOString(), ...entry };
  list.push(item);
  writeLog(roomId, list);
  return item;
}

export function updateLog(roomId, id, patch) {
  if (!scope) return null;
  const list = readLog(roomId);
  const i = list.findIndex((x) => x.id === id);
  if (i === -1) return null;
  list[i] = { ...list[i], ...patch };
  writeLog(roomId, list);
  return list[i];
}

// 성공한 차례에 실었던 판정만 한 번의 암호화 저장으로 확인합니다. 그사이 새로 들어온 알림은 남깁니다.
export function acknowledgeContext(roomId, ids) {
  if (!scope || !ids.length) return;
  const wanted = new Set(ids);
  let changed = false;
  const next = readLog(roomId).map(entry => {
    if (!entry.pendingContext || !wanted.has(entry.id)) return entry;
    changed = true;
    return { ...entry, pendingContext: false };
  });
  if (changed) writeLog(roomId, next);
}

// 기록을 지워도 남기는 것: 내가 아직 확인하지 않은 답·할 일 제안·결과와, 다음 요청에 실을 판정 알림(지우면 채널의 일이 멈춤)
// 조건을 기다리는 제안(deferred)도 남깁니다(지우면 조건 답 칸이 사라지고 다시 조사하지 않아 단계가 멈춤).
export const keptOnClear = (e) => (e?.status === 'pending' && ['answer', 'plan', 'result'].includes(e.type)) || (e?.type === 'plan' && e.status === 'deferred') || e?.pendingContext === true;

export function clearLog(roomId) {
  if (!scope) return;
  writeLog(roomId, readLog(roomId).filter(keptOnClear));
  flushLogs(); // 지우기는 모아 두지 않고 바로 씁니다.
  // 잠글 수 없는 Mac 에 남아 있던 예전 평문 기록도 지웁니다(사용자가 지우기로 한 기록).
  try { rmSync(plainFile(scope.dir, roomId), { force: true }); } catch {}
}

/** 삭제된 방: 그 방의 내 AI 기록을 파일째 지웁니다(예전 평문·쓰다 만 임시 파일 포함, 메모리에 든 것도). 다른 방의 기록과 기록 열쇠는 그대로입니다. */
export function dropLog(roomId) {
  if (!scope) return;
  const id = roomNo(roomId);
  for (const held of [scope.memory, scope.cache, scope.dirty, scope.sizes]) held?.delete(id);
  for (const file of [sealedFile(scope.dir, id), `${sealedFile(scope.dir, id)}.tmp`, plainFile(scope.dir, id)]) {
    try { rmSync(file, { force: true }); } catch {}
  }
}

/** 이 계정이 이 Mac 에 남긴 내 AI 기록을 모두 지웁니다(기록 열쇠 포함). 이어서 쓰는 기록은 새 열쇠로 잠급니다. */
export async function wipeLogs() {
  if (!scope) return;
  const s = scope;
  try { rmSync(s.dir, { recursive: true, force: true }); } catch {}
  s.memory.clear();
  s.cache.clear();
  s.dirty.clear();
  s.sizes.clear();
  if (s.ready && s.key) {
    const key = await loadKey(s.dir);
    if (scope === s) s.key = key;
  }
}

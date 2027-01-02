// 폰이 여는 작업 폴더의 파일(원격 file.read·file.exists, docs/remote-ai.md). 읽기만 해요.
// 폰은 그 대화의 작업 폴더(dirs, 변경 사항 보기와 같은 판정) 안의 자리만 말할 수 있어요:
//  · 상대 경로는 root 번째 폴더 기준, '..' 마디는 받지 않아요. 절대 경로는 그 폴더들 안일 때만(답 글에 적힌 경로를 그대로 누른 것)
//  · 링크를 푼 실제 경로(realpath)가 실제 폴더 안이어야 해요(폴더 안의 링크로 밖을 가리키면 거절)
//  · 보통 파일만(폴더·장치·파이프·하드 링크 거절, 링크를 따라가지 않고 열어 그 자리의 것을 fstat), FILE_READ_MAX 바이트까지
// 폴더 밖·없음·보통 파일이 아님은 모두 같은 답(not_found)이라 폰이 밖의 파일이 있는지 알 수 없어요.
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { REMOTE_FILE_PART } from '../core/remote.mjs';
import { t } from '../core/i18n/index.mjs';

export const FILE_READ_MAX = 20 * 1024 * 1024; // 폰이 받는 파일 하나(대화 첨부 AI_FILE_MAX 와 같음, 160조각)
export const FILE_READ_PARTS_MAX = Math.ceil(FILE_READ_MAX / REMOTE_FILE_PART);
export const FILE_EXISTS_MAX = 100; // 한 번에 묻는 경로 수(Mac 화면의 EXISTS_MAX 와 같음)
const PATH_MAX = 1000;
const FOLDERS_MAX = 20;
const TEXT_PEEK = 8192;

const fail = (code, key) => Object.assign(new Error(t(key)), { code, key, remote: true });
const bad = () => fail('bad_request', 'main.remoteAi.couldntProcessRequest');
const missing = () => fail('not_found', 'main.app.fileNotFound');

const MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', svg: 'image/svg+xml',
  pdf: 'application/pdf', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
  json: 'application/json', xml: 'application/xml', yaml: 'application/yaml', yml: 'application/yaml',
};
/** 그 파일을 폰이 어떻게 보일지(이름의 확장자, 모르면 첫 8KB 에 0 바이트가 없으면 글) */
export function fileMime(name, head) {
  const ext = extname(String(name || '')).slice(1).toLowerCase();
  if (MIME[ext]) return MIME[ext];
  if (head && head.length && !head.subarray(0, TEXT_PEEK).includes(0)) return 'text/plain';
  return 'application/octet-stream';
}

const inside = (base, p) => { const r = relative(base, p); return r === '' ? false : !r.startsWith('..') && !isAbsolute(r) && !r.split(/[\\/]/).includes('..'); };
const realOr = (p) => { try { return realpathSync(p); } catch { return null; } };

/** 폰이 준 자리 { path, root? } 의 모양 확인(던짐). → { path, root } */
export function workFileArg(at) {
  if (!at || typeof at !== 'object' || Array.isArray(at)) throw bad();
  const { path } = at;
  const root = at.root === undefined || at.root === null ? 0 : at.root;
  if (typeof path !== 'string' || !path || path.length > PATH_MAX || /[\u0000-\u001f\u007f]/.test(path) || path.startsWith('~')) throw bad();
  if (!Number.isSafeInteger(root) || root < 0 || root >= FOLDERS_MAX) throw bad();
  if (!isAbsolute(path) && path.split(/[\\/]/).includes('..')) throw bad();
  return { path, root };
}

/** 작업 폴더들 → [{ dir, real }](realpath 는 폴더마다 한 번: file.exists 100개 × 폴더 20개를 한 번에 물어도 20번) */
function workFolders(dirs) {
  return (Array.isArray(dirs) ? dirs : []).slice(0, FOLDERS_MAX).map((d) => {
    const dir = typeof d === 'string' && isAbsolute(d) ? resolve(d) : '';
    return { dir, real: dir ? realOr(dir) : null };
  });
}

/**
 * 자리 → 그 파일의 실제 경로(링크를 푼 것). 폴더 밖·없으면 not_found.
 * dirs: 그 대화의 작업 폴더들(첫 폴더가 에이전트가 고치는 곳)
 */
export function workFilePath(dirs, at, list = workFolders(dirs)) {
  const { path, root } = workFileArg(at);
  let realDir = null, target = '';
  if (isAbsolute(path)) {
    const p = resolve(path);
    realDir = list.find((f) => f.real && (inside(f.dir, p) || inside(f.real, p)))?.real || null;
    target = p;
  } else {
    const f = list[root];
    realDir = f?.real || null;
    target = f?.dir ? join(f.dir, path) : '';
  }
  if (!realDir) throw missing();
  const real = realOr(target);
  if (!real || !inside(realDir, real)) throw missing();
  return real;
}

// macOS 의 O_NOFOLLOW_ANY: 경로의 어느 마디든 링크면 열지 않아요(중간 폴더를 판정과 열기 사이에 링크로 바꿔도 막힘).
// O_NOFOLLOW 와 함께 주면 EINVAL 이라 둘 중 하나만 써요(ANY 가 마지막 마디도 막음). 그래서 링크가 하나도 없는 경로(realpath)만 넘겨요.
const NOFOLLOW_ANY = process.platform === 'darwin' ? 0x20000000 : 0;
const OPEN_FLAGS = constants.O_RDONLY | (constants.O_NONBLOCK || 0) | (NOFOLLOW_ANY || constants.O_NOFOLLOW || 0);

/**
 * 링크 없는 경로(realpath)를 링크를 따라가지 않고 막히지 않게 열어 보통 파일인지 봐요 → { fd, size, mtimeMs }.
 * 파이프·장치·폴더, 그사이 링크로 바뀐 것, 하드 링크(nlink > 1: 폴더 밖 파일을 가리킬 수 있음)는 모두 not_found. 닫기는 부른 쪽이 해요.
 */
export function openPlain(real) {
  let fd;
  try { fd = openSync(real, OPEN_FLAGS); } catch { throw missing(); }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.nlink > 1) throw missing();
    return { fd, size: st.size, mtimeMs: st.mtimeMs };
  } catch (e) { closeSync(fd); throw e; }
}

/** 앱이 정한 자리(대화 첨부 등)의 파일: 폴더만 realpath 로 풀고 마지막 마디는 그대로(링크면 거절) → 링크 없는 경로. 없으면 not_found */
export function plainPath(path) {
  const dir = realOr(dirname(String(path || '')));
  if (!dir) throw missing();
  return join(dir, basename(path));
}

/** 앱이 정한 자리의 파일 전체(openPlain 판정). 폰이 부르는 첨부 읽기(ai.sent·ai.sentVideo·ai.sentFile)에 써요 */
export function readPlain(path) {
  const { fd, size } = openPlain(plainPath(path));
  try {
    const out = Buffer.alloc(size);
    let got = 0;
    while (got < size) { const n = readSync(fd, out, got, size - got, got); if (!n) break; got += n; }
    return got === size ? out : out.subarray(0, got);
  } finally { closeSync(fd); }
}

/** 앱이 정한 자리의 파일 at 부터 length 바이트 → { bytes, size }(openPlain 판정) */
export function readPlainPart(path, at, length) {
  const { fd, size } = openPlain(plainPath(path));
  try {
    const bytes = Buffer.alloc(Math.max(0, Math.min(length, size - at)));
    if (bytes.length) readSync(fd, bytes, 0, bytes.length, at);
    return { bytes, size };
  } finally { closeSync(fd); }
}

/**
 * 파일의 part 번째 조각 → { data(base64), part, parts, size, rev, name?, mime? }(name·mime 은 0번 조각에만).
 * rev: 크기와 고친 때. 받는 사이 파일이 바뀌면 달라져 폰이 버려요.
 */
export function readWorkFile(dirs, at, part = 0, { max = FILE_READ_MAX } = {}) {
  if (!Number.isSafeInteger(part) || part < 0 || part >= FILE_READ_PARTS_MAX) throw bad();
  const real = workFilePath(dirs, at);
  const { fd, size, mtimeMs } = openPlain(real);
  try {
    if (size > max) throw fail('too_big', 'main.remoteAi.contentTooLargeSend');
    const parts = Math.max(1, Math.ceil(size / REMOTE_FILE_PART));
    if (part >= parts) throw bad();
    const at0 = part * REMOTE_FILE_PART;
    const bytes = Buffer.alloc(Math.max(0, Math.min(REMOTE_FILE_PART, size - at0)));
    if (bytes.length) readSync(fd, bytes, 0, bytes.length, at0);
    const name = basename(real);
    return {
      data: bytes.toString('base64'), part, parts, size, rev: `${size}.${Math.floor(mtimeMs)}`,
      ...(part === 0 ? { name, mime: fileMime(name, bytes) } : {}),
    };
  } finally { closeSync(fd); }
}

/** 자리들 → 열 수 있는 보통 파일인지(폴더 안·있음·FILE_READ_MAX 안). 모양이 틀린 자리는 false */
export function workFilesThere(dirs, list) {
  if (!Array.isArray(list) || list.length > FILE_EXISTS_MAX) throw bad();
  const folders = workFolders(dirs);
  return list.map((at) => {
    try {
      const { fd, size } = openPlain(workFilePath(dirs, at, folders));
      closeSync(fd);
      return size <= FILE_READ_MAX;
    } catch { return false; }
  });
}

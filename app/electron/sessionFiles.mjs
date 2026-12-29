// 홈에서 Claude 세션을 삭제할 때, 지울 파일이 정해진 자리에 있는 그 세션의 파일인지 확인합니다(Electron 을 쓰지 않음. 시험: test/sessionFiles.test.mjs).
// Claude Code 는 세션을 <설정 폴더>/projects/<폴더 이름>/<세션 번호>.jsonl 에 적고, 보조 AI 기록은 같은 자리의 <세션 번호>/ 폴더에 둡니다.
// 폴더 이름은 그 세션의 폴더 경로에서 영문·숫자가 아닌 글자를 모두 "-" 로 바꾼 것입니다(SDK 의 규칙. 200자를 넘으면 앞 200자 뒤에 "-<해시>").
// - 세션 번호는 UUID 모양만 받습니다(경로 조각·옵션처럼 보이는 값은 못 옴).
// - 경로는 세션 번호와 Claude 가 알려 준 그 세션의 폴더로만 만들고, 설정 폴더의 projects 안을 벗어나지 않는지 실제 경로로 봅니다.
// - 바로 가기(심볼릭 링크)는 따라가지 않습니다: 폴더·파일이 링크면 지우지 않습니다.
// - 다른 폴더의 같은 세션 번호 파일은 건드리지 않습니다(그 세션의 폴더 이름 자리만 봅니다).
// - 세션 번호로만 정해지는 곁자리(file-history/<번호>/, session-env/<번호>/, todos/<번호>*.json, debug/<번호>.txt)도 같은 기준으로 함께 지웁니다.
//   여러 세션이 함께 쓰는 파일(history.jsonl 등)의 줄은 건드리지 않아 남을 수 있습니다.
// 한계: 확인(lstat)과 지우기(unlink) 사이에 같은 계정의 다른 프로그램이 그 자리를 링크로 바꾸는 경쟁은 막지 못합니다(링크면 링크 자체만 지워짐).
import { lstatSync, readdirSync, realpathSync } from 'node:fs';
import { mkdir, rename, rm, unlink } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { t } from '../core/i18n/index.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NAME_MAX = 200;

function fail(message, code = 'session_file') {
  const e = new Error(message);
  e.friendly = true;
  e.code = code;
  return e;
}

/** 세션 폴더 경로 → projects 안의 폴더 이름(앞 200자. 넘으면 뒤에 해시가 붙으므로 그 앞부분으로 찾습니다). */
export function projectDirName(cwd) {
  return String(cwd).normalize('NFC').replace(/[^a-zA-Z0-9]/g, '-');
}

const lstat = (p) => { try { return lstatSync(p); } catch { return null; } };

/**
 * 지울 세션 파일의 자리를 확인합니다. → { id, file, sub(보조 AI 기록 폴더, 없으면 ''), dir }
 * 맞지 않으면(번호 모양, 폴더 경로, 자리 밖, 링크, 없음) 까닭과 함께 던집니다.
 */
export function claudeSessionFile({ configDir, cwd, id }) {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(t('main.app.taskNumberIsntValid'));
  const sid = id.toLowerCase();
  if (typeof cwd !== 'string' || !cwd.startsWith('/') || /[\u0000-\u001f]/.test(cwd) || resolve(cwd) !== (cwd.replace(/\/+$/, '') || '/')) throw fail(t('main.sessionFiles.couldntTellTasksFolder'));
  if (typeof configDir !== 'string' || !configDir.startsWith('/')) throw fail(t('main.sessionFiles.couldntFindClaudeSettings'));
  let root;
  try { root = realpathSync.native(join(configDir, 'projects')); } catch { throw fail(t('main.sessionFiles.couldntFindClaudeTask'), 'not_found'); }
  const want = projectDirName(cwd);
  let names = [want];
  if (want.length > NAME_MAX) {
    const head = `${want.slice(0, NAME_MAX)}-`;
    try { names = readdirSync(root).filter((n) => n.startsWith(head) && /^[a-z0-9]+$/.test(n.slice(head.length))); } catch { names = []; }
  }
  for (const name of names) {
    if (!name || name.includes('/') || name === '.' || name === '..') continue;
    const dir = join(root, name);
    const d = lstat(dir);
    if (!d) continue;
    if (d.isSymbolicLink() || !d.isDirectory()) throw fail(t('main.sessionFiles.taskStorageFolderShortcut'));
    const file = join(dir, `${sid}.jsonl`);
    const f = lstat(file);
    if (!f) continue;
    if (f.isSymbolicLink() || !f.isFile()) throw fail(t('main.sessionFiles.taskFileIsntRegular'));
    // 실제 경로로 한 번 더: 정해진 projects 폴더 바로 아래의 그 폴더 안이어야 합니다.
    let real;
    try { real = realpathSync.native(file); } catch { continue; }
    if (real !== file || dirname(real) !== dir || !real.startsWith(root + sep)) throw fail(t('main.sessionFiles.taskFilePointsOutside'));
    const subPath = join(dir, sid);
    const s = lstat(subPath);
    if (s && (s.isSymbolicLink() || !s.isDirectory())) throw fail(t('main.sessionFiles.tasksExtraRecordIsnt'));
    return { id: sid, file, sub: s ? subPath : '', dir };
  }
  throw fail(t('main.sessionFiles.couldntFindTaskClaude'), 'not_found');
}

/**
 * 방금 복사해 만든 세션 파일을 그 세션이 이어 갈 폴더(to)의 자리로 옮겨요. SDK 의 forkSession 은 원래 세션 옆에 두어, 원래 폴더가 없어지면 이어 갈 폴더로는 찾지 못해요.
 * 아직 아무도 열지 않은 세션에만 써요. 이름이 길어 자리를 알 수 없거나 같은 이름의 파일이 있으면 그대로 두고 false
 */
export async function moveClaudeSession({ configDir, from, to, id }) {
  const name = projectDirName(to);
  if (name.length > NAME_MAX) return false;
  const spot = claudeSessionFile({ configDir, cwd: from, id });
  const dir = join(dirname(spot.dir), name), file = join(dir, basename(spot.file));
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const d = lstat(dir);
  if (!d?.isDirectory() || d.isSymbolicLink()) throw fail(t('main.sessionFiles.taskStorageFolderShortcut'));
  if (lstat(file)) return false;
  await rename(spot.file, file);
  return true;
}

/**
 * 확인한 자리의 세션 파일과 보조 기록 폴더를 지웁니다(남아 있을 때만). 지우기 직전에 다시 링크가 아닌지 봅니다.
 * 지우기는 비동기로 합니다(디스크가 잠깐 늦어도 메인 프로세스의 이벤트 루프를 막지 않게. 일괄 삭제에서 수천 번 부름).
 */
export async function removeSessionFile(spot) {
  const f = lstat(spot.file);
  if (f) {
    if (f.isSymbolicLink() || !f.isFile()) throw fail(t('main.sessionFiles.taskFileIsntRegular'));
    await unlink(spot.file);
  }
  if (spot.sub) {
    const s = lstat(spot.sub);
    // rm 의 recursive 는 안의 링크를 따라가지 않고 링크만 지웁니다.
    if (s && s.isDirectory() && !s.isSymbolicLink()) await rm(spot.sub, { recursive: true, force: true, maxRetries: 2 });
  }
}

const SIDE_DIRS = ['file-history', 'session-env']; // <설정 폴더>/<이름>/<세션 번호>/ 폴더
const SIDE_FILES = { todos: (sid) => new RegExp(`^${sid}(-agent-[0-9a-f-]{36})?\\.json$`), debug: (sid) => new RegExp(`^${sid}\\.txt$`) };

/**
 * 일괄 삭제용: 파일 이름으로 찾는 곁자리 폴더(todos·debug)를 한 번만 읽어 세션 번호(앞 36자, 소문자) → 파일 이름들로 묶어 둡니다.
 * 세션마다 그 폴더 전체(수천 개)를 다시 읽지 않게 합니다. 지울 때는 이름 규칙과 링크 여부를 다시 봅니다(removeSessionLeftovers).
 * 일괄 처리 동안 대상 세션은 정리 중 잠금으로 새로 돌지 않으므로, 읽은 뒤 그 세션의 곁자리가 새로 생기지 않습니다.
 */
export function sideIndex(configDir) {
  const out = {};
  let root;
  try { root = realpathSync.native(configDir); } catch { return out; }
  for (const name of Object.keys(SIDE_FILES)) {
    const by = new Map();
    out[name] = by;
    const parent = join(root, name);
    const st = lstat(parent);
    if (!st || !st.isDirectory() || st.isSymbolicLink()) continue;
    let names = [];
    try { names = readdirSync(parent); } catch { continue; }
    for (const n of names) {
      const sid = n.slice(0, 36).toLowerCase();
      if (!UUID.test(sid)) continue;
      if (!by.has(sid)) by.set(sid, []);
      by.get(sid).push(n);
    }
  }
  return out;
}

/**
 * 세션 번호로만 정해지는 곁자리를 지웁니다(있을 때만, 바로 가기는 따라가지 않음). 지운 경로들을 돌려줍니다. 하나가 실패해도 나머지는 이어 갑니다.
 * index: sideIndex() 로 미리 읽어 둔 todos·debug 의 이름(일괄 삭제). 없으면 그 폴더를 읽습니다.
 */
export async function removeSessionLeftovers({ configDir, id, index = null }) {
  if (typeof id !== 'string' || !UUID.test(id)) throw fail(t('main.app.taskNumberIsntValid'));
  const sid = id.toLowerCase();
  let root;
  try { root = realpathSync.native(configDir); } catch { return []; }
  const removed = [];
  const plainDir = (p) => { const st = lstat(p); return !!st && st.isDirectory() && !st.isSymbolicLink(); };
  for (const name of SIDE_DIRS) {
    const parent = join(root, name);
    const target = join(parent, sid);
    if (!plainDir(parent) || !plainDir(target)) continue;
    try { await rm(target, { recursive: true, force: true }); removed.push(target); } catch {}
  }
  for (const [name, pattern] of Object.entries(SIDE_FILES)) {
    const parent = join(root, name);
    if (!plainDir(parent)) continue;
    let names = [];
    if (index?.[name]) names = index[name].get(sid) || [];
    else try { names = readdirSync(parent); } catch { continue; }
    const re = pattern(sid);
    for (const n of names) {
      if (!re.test(n)) continue;
      const file = join(parent, n);
      const st = lstat(file);
      if (!st || st.isSymbolicLink() || !st.isFile()) continue;
      try { await unlink(file); removed.push(file); } catch {}
    }
  }
  return removed;
}

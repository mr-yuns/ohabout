// 내 AI 작업(비공개 대화·흐름 작업) 전후로 참고 폴더에서 바뀐 파일을 찾습니다.
// 도구(Edit·Write·Codex 파일 고침)가 직접 알려 주지 않은 변경(명령으로 고친 파일 등)도 "고친 파일" 칸으로 보이게 하려는 것입니다.
// 승인 규칙은 바꾸지 않습니다(승인 여부는 각자 Claude·Codex 설정). 무엇이 바뀌었는지만 보여 줍니다.
//
// - git 저장소면: 작업 전의 "바뀐 파일"(git status) 목록과 그 내용을 들고 있다가, 작업 뒤 다시 견줍니다.
//   작업 전에 깨끗했던 파일의 이전 내용은 HEAD 에서 읽습니다(모든 파일을 미리 읽지 않음).
// - 아니면: 폴더를 걸으며 수정 시각·크기(작은 글 파일은 내용도)를 적어 두고 견줍니다. 큰 폴더는 상한까지만 봅니다.
// - Git LFS 파일은 내용이 포인터와 같으면 바뀐 것으로 보지 않고, 바뀌었으면 이름만 알립니다(lfsFiles.mjs).
// - 민감한 파일(ai/sensitive.mjs)은 내용을 읽지도 보이지도 않고 이름만 알립니다.
import { FILTER_LIST, guardEnv, guardNames } from './workspaceGit.mjs';
import { sandboxedGit } from './gitSandbox.mjs';
import { lfsDiff, parsePointer } from './lfsFiles.mjs';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { isSensitivePath } from './ai/sensitive.mjs';
import { fileKey } from './pathCase.mjs';
import { diffStats } from './ai/feed.mjs';
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';

/**
 * 이 차례에서 도구가 알리지 않은 변경이 생길 수 있었는지(순수 함수): 명령·MCP 도구·보조 AI·모르는 도구를 썼을 때만 폴더를 견줍니다.
 * 도구를 쓰지 않은 답이나 읽기·찾기·웹·파일 고침(이미 고친 파일로 보임)만 한 답에서 폴더가 바뀌었다면 그것은 내 AI 가 아니라
 * 훅·다른 프로그램이 한 일입니다(예: 세션 시작·끝 훅이 쓰는 상태 파일). Claude Code·Codex 앱도 그런 변경은 대화에 보이지 않습니다.
 */
export function mayChangeFolder(parts) {
  return (parts || []).some((p) => p?.kind === 'tool' && ['command', 'mcp', 'browser', 'control', 'agent', 'other'].includes(p.group));
}

/**
 * 에이전트 하네스 플러그인이 세션마다 쓰는 상태 폴더(oh-my-claudecode 의 .omc, oh-my-codex 의 .omx). 훅이 세션 시작·끝·도구 사용마다 쓰는 기록이라
 * 내 AI 가 만든 파일로 보이지 않게 뺍니다(Claude Code·Codex 앱도 대화에 보이지 않음). 내 AI 가 고친 설정 폴더(.claude·.codex 등)는 그대로 보입니다.
 */
const HARNESS_STATE_DIRS = new Set(['.omc', '.omx']);
export const harnessState = (rel) => HARNESS_STATE_DIRS.has(String(rel || '').split(/[\\/]/)[0]);

export const SCAN_LIMITS = {
  files: 4000, // 걷는 파일 수(git 이 아닌 폴더)
  keepBytes: 256 * 1024, // 내용을 들고 있을 파일 하나의 크기
  keepTotal: 16 * 1024 * 1024, // 들고 있을 내용의 합
  changed: 40, // 알릴 파일 수
  diffCells: 4_000_000, // 줄 견주기 표의 크기(넘으면 통째로 바뀐 것으로)
  timeMs: 1500, // 작업 전 훑기에 쓰는 시간(넘으면 거기까지만 보고, 못 본 파일은 견주지 않음)
};
const SKIP_DIRS = new Set(['.git', '.omc', '.omx', 'node_modules', '.next', '.nuxt', 'dist', 'build', 'out', '.venv', 'venv', '__pycache__', '.cache', 'target', '.gradle', '.idea', 'Pods', 'DerivedData', '.turbo', 'coverage']);

// 내 AI 가 손댄 폴더에서 git 을 부르므로 보호 환경(workspaceGit.mjs guardEnv: fsmonitor·훅·하위 모듈·개체 받아 오기 끔, 잠금 없음)으로 불러요
// (docs/ACP.md "작업 공간의 git"). pre: 작업 공간 worktree 처럼 git 폴더를 앱이 알 때 넘기는 --git-dir·--work-tree(작업 폴더 안의 .git 을 믿지 않게).
// 작업 폴더를 읽을 때는 그 git 이 읽는 설정의 필터를 모두 꺼요(gitInfo 의 env). 필터 목록을 얻지 못하면 git 없이 걸어서 봐요.
function git(cwd, args, { timeout = 5000, maxBuffer = 32 * 1024 * 1024, pre = [], env = guardEnv(process.env), input } = {}) {
  let cmd;
  try { cmd = sandboxedGit([...pre, '-C', cwd, '-c', 'core.quotepath=off', ...args]); } catch (e) { return Promise.reject(e); } // Seatbelt 안에서(gitSandbox.mjs)
  return new Promise((resolve, reject) => {
    const child = execFile(cmd.file, cmd.args, { timeout, maxBuffer, encoding: 'buffer', env }, (err, stdout) => (err ? reject(Object.assign(err, { stdout })) : resolve(stdout)));
    if (input !== undefined) child.stdin.on('error', () => {}).end(input); // 먼저 끝난 git 에 쓰는 오류는 위의 err 로 알아요
  });
}

const textKey = (text) => createHash('sha256').update(text).digest('hex'); // undo.mjs 의 지문과 같은 값(UTF-8 이 아닌 글이면 어긋나 모르는 것이 됨)
const isText = (buf) => !buf.subarray(0, 8192).includes(0);

async function readKept(abs, size, budget) {
  if (size > SCAN_LIMITS.keepBytes || budget.left < size) return null;
  try {
    const buf = await fs.readFile(abs);
    if (!isText(buf)) return null;
    budget.left -= buf.length;
    return buf.toString('utf8');
  } catch { return null; }
}

async function statOf(abs) {
  try { const s = await fs.stat(abs); return s.isFile() ? { mtimeMs: s.mtimeMs, size: s.size } : null; } catch { return null; }
}

// git status --porcelain -z: "XY path\0" (이름 바꿈은 "R  새\0옛\0") → [{ xy, name }]. 경로는 저장소 뿌리 기준입니다.
function parseStatus(buf) {
  const out = [];
  const items = buf.toString('utf8').split('\0');
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.length < 4) continue;
    const xy = it.slice(0, 2);
    out.push({ xy, name: it.slice(3) });
    if (xy[0] === 'R' || xy[0] === 'C') i++; // 옛 이름은 건너뜀
  }
  return out;
}

// 필터를 모두 끈 보호 환경과 설정에 있던 필터 이름(부를 때마다 목록을 새로 얻어요: 차례 동안 에이전트가 필터를 더했을 수 있음). 확인하지 못하면 null.
async function offFilters(dir, pre) {
  const names = guardNames(await git(dir, FILTER_LIST, { pre }).then((b) => b.toString('utf8'), () => null));
  return names ? { env: guardEnv(process.env, names.filters, names.hooks), filters: names.filters } : null;
}

async function gitInfo(dir, pre = []) {
  try {
    const top = (await git(dir, ['rev-parse', '--show-prefix'], { pre })).toString('utf8').trim();
    return (await offFilters(dir, pre)) ? { prefix: top, pre } : null;
  } catch { return null; }
}

/** 바뀐 파일들(폴더 기준 경로)과 그 가운데 LFS 파일 → { list, lfs: Set } */
async function gitDirty(dir, g) {
  const off = await offFilters(dir, g.pre || []);
  if (!off) throw localError(t('main.folderChanges.couldntCheckFilter'));
  const { env, filters } = off;
  const buf = await git(dir, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=all', '--', '.'], { pre: g.pre || [], env });
  const rows = parseStatus(buf);
  const lfs = filters.includes('lfs') && rows.some((r) => r.xy[1] === 'M') ? await lfsDiff({ cwd: dir, pre: g.pre || [], env }) : new Map();
  const here = (names) => names.filter((p) => p.startsWith(g.prefix)).map((p) => p.slice(g.prefix.length));
  return { list: here(rows.filter((r) => r.xy !== ' M' || !lfs.get(r.name)?.same).map((r) => r.name)), lfs: new Set(here([...lfs].filter(([, x]) => x.pointer).map(([name]) => name))) };
}

async function walk(dir, until = Infinity) {
  const out = [];
  const stack = [''];
  let truncated = false;
  while (stack.length) {
    if (Date.now() > until) { truncated = true; break; }
    const rel = stack.pop();
    let list;
    try { list = await fs.readdir(path.join(dir, rel), { withFileTypes: true }); } catch { continue; }
    for (const d of list) {
      const r = rel ? `${rel}/${d.name}` : d.name;
      if (d.isDirectory()) { if (!SKIP_DIRS.has(d.name)) stack.push(r); continue; }
      if (!d.isFile()) continue;
      if (out.length >= SCAN_LIMITS.files) { truncated = true; break; }
      out.push(r);
    }
    if (truncated) break;
  }
  return { files: out, truncated };
}

/**
 * 작업 전의 모습을 적어 둡니다. 폴더가 없거나 읽을 수 없으면 null(그때는 찾지 않음).
 * @returns {Promise<null | { dir, git: null|{prefix}, files: Map<string, { mtimeMs, size, text: string|null }>, truncated: boolean }>}
 */
export async function snapshotFolder(dir, { gitArgs = [] } = {}) {
  if (!dir) return null;
  try { if (!(await fs.stat(dir)).isDirectory()) return null; } catch { return null; }
  const budget = { left: SCAN_LIMITS.keepTotal };
  const until = Date.now() + SCAN_LIMITS.timeMs;
  const files = new Map();
  // gitArgs: false 면 git 을 쓰지 않고 걸어서 봐요(작업 공간의 git 연결이 바뀌었을 때).
  const g = gitArgs === false ? null : await gitInfo(dir, gitArgs);
  let list;
  let truncated = false;
  if (g) {
    try { ({ list } = await gitDirty(dir, g)); } catch { return null; }
  } else ({ files: list, truncated } = await walk(dir, until));
  for (const rel of list) {
    if (Date.now() > until) { truncated = true; break; }
    const abs = path.join(dir, rel);
    const st = await statOf(abs);
    if (!st) { files.set(rel, { mtimeMs: 0, size: -1, text: null, gone: true }); continue; }
    files.set(rel, { ...st, text: isSensitivePath(rel) ? null : await readKept(abs, st.size, budget) });
  }
  return { dir, git: g, files, truncated, listed: new Set(list) };
}

// ---------- 줄 견주기(앞뒤 3줄만 남김)

/** 이전·이후 글을 줄 단위로 견줘 diff 글(" 그대로", "-지움", "+넣음")을 만듭니다. 바뀐 곳 앞뒤 3줄만 남기고 그 사이는 "…" 로. */
export function lineDiff(before, after, context = 3) {
  const a = before === null || before === undefined ? [] : String(before).split('\n');
  const b = after === null || after === undefined ? [] : String(after).split('\n');
  if (a.length && a.at(-1) === '') a.pop();
  if (b.length && b.at(-1) === '') b.pop();
  let rows;
  if ((a.length + 1) * (b.length + 1) > SCAN_LIMITS.diffCells) rows = [...a.map((l) => `-${l}`), ...b.map((l) => `+${l}`)];
  else {
    const n = a.length;
    const m = b.length;
    const lcs = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    rows = [];
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && a[i] === b[j]) { rows.push(` ${a[i]}`); i++; j++; }
      // 같은 길이로 맞출 수 있으면 지울 줄을 먼저(보통의 diff 차례)
      else if (j < m && (i >= n || lcs[i][j + 1] > lcs[i + 1][j])) rows.push(`+${b[j++]}`);
      else rows.push(`-${a[i++]}`);
    }
  }
  const keep = rows.map(() => false);
  rows.forEach((r, k) => { if (r[0] !== ' ') for (let x = Math.max(0, k - context); x <= Math.min(rows.length - 1, k + context); x++) keep[x] = true; });
  const out = [];
  let gap = false;
  rows.forEach((r, k) => {
    if (keep[k]) { if (gap && out.length) out.push(' …'); gap = false; out.push(r); } else gap = true;
  });
  return out.join('\n');
}

// HEAD 에 있는 파일들 → Map(파일 → 내용, 크거나 글이 아니거나 민감하거나 읽지 못한 파일이면 null). 새로 만든 파일은 Map 에 없어요. git 이 실패해 있는지 모르면 null.
// 파일마다 git 을 띄우지 않고 두 번만: 이름으로 있는지·크기를 한 번에 묻고, 읽을 것의 내용을 한 번에 받아요. 이름은 인자로 넘겨 줄바꿈·\r 이 든 이름도 맞아요(./ 는 ':' 로 시작하는 이름이 특별한 뜻이 되지 않게).
async function headFiles(dir, rels, { pre = [] }) {
  const found = new Map(), read = new Map(); // read: 개체 번호 → 그 내용의 파일들
  if (!rels.length) return found;
  let list;
  try { list = await git(dir, ['ls-tree', '-z', '-l', 'HEAD', '--', ...rels.map((rel) => `./${rel}`)], { pre }); }
  // 첫 커밋 전이면 HEAD 가 없어 모두 새 파일(rev-parse 가 조용히 1로 끝남)
  catch { return git(dir, ['rev-parse', '--verify', '--quiet', 'HEAD'], { pre }).then(() => null, (e) => (e.code === 1 ? found : null)); }
  for (const row of list.toString('utf8').split('\0')) {
    const [, oid, size, rel] = /^\d+ blob ([0-9a-f]+) +(\S+)\t([\s\S]+)$/.exec(row) || [];
    if (!oid) continue;
    found.set(rel, null);
    if (Number(size) <= SCAN_LIMITS.keepBytes && !isSensitivePath(rel)) read.set(oid, [...(read.get(oid) || []), rel]); // 개체가 없으면 크기가 BAD
  }
  if (!read.size) return found;
  const buf = await git(dir, ['cat-file', '--batch'], { pre, input: `${[...read.keys()].join('\n')}\n` }).catch((e) => e.stdout || Buffer.alloc(0)); // 깨진 개체에서 멈추면 그 앞까지
  for (let at = 0; at < buf.length;) {
    const end = buf.indexOf(10, at), [oid, , size] = buf.subarray(at, end).toString('utf8').split(' ');
    if (end < 0 || !/^\d+$/.test(size || '')) break;
    const body = buf.subarray(end + 1, end + 1 + Number(size));
    if (body.length === Number(size) && isText(body)) for (const rel of read.get(oid) || []) found.set(rel, body.toString('utf8'));
    at = end + 1 + Number(size) + 1;
  }
  return found;
}

/** 이 차례의 조각 → folderChanges 에 넘길 도구의 파일들. same: 도구가 고쳤다가 처음 내용으로 되돌려 놓은 파일(undo.mjs mark). 그 전에 명령이 바꿨을 수 있어 폴더 견주기에서 빼지 않아요. */
export function toolFiles(parts) {
  const of = (same) => (parts || []).filter((p) => p?.kind === 'diff' && !!p.same === same).flatMap((p) => [p.path || p.from || p.file, p.from]);
  return { reported: of(false), same: of(true) };
}

/**
 * 작업 뒤 다시 견줘 바뀐 파일을 "고친 파일" 조각으로 돌려줍니다. reported: 도구가 이미 알린 파일(diff 조각의 path·from)은 뺍니다(글자가 달라도 같은 파일이면, fileKey). same: 도구가 되돌려 놓은 파일. 내용을 견줄 수 있을 때만 알려요(toolFiles).
 * others(견줄 값, 전 지문, 뒤 지문): 같은 폴더에서 함께 돈 다른 작업의 도구가 바꾼 것인지(toolWrites.mjs). 그런 파일은 이 작업의 것으로 세지 않아요.
 * @returns {Promise<Array<{ id, kind: 'diff', file, added, removed, diff, status: 'done', sub: false, scanned: true, hidden?: boolean }>>}
 */
export async function folderChanges(before, { reported = [], same = [], others = null } = {}) {
  if (!before) return [];
  const { dir } = before;
  const dirs = new Map();
  const fidsOf = (list) => new Set(list.filter(Boolean).map((f) => fileKey(path.resolve(dir, String(f)), dirs)));
  const skip = fidsOf(reported), restored = fidsOf(same);
  let now;
  let lfs = new Set();
  if (before.git) {
    try { ({ list: now, lfs } = await gitDirty(dir, before.git)); } catch { return []; }
    now = [...new Set([...now, ...before.files.keys()])]; // 작업 전에 바뀌어 있다가 되돌아간 파일도 봄
  } else now = [...new Set([...(await walk(dir)).files, ...before.files.keys()])];
  const out = [];
  const budget = { left: SCAN_LIMITS.keepTotal };
  const names = now.sort();
  for (let at = 0; at < names.length && out.length < SCAN_LIMITS.changed;) {
    const rows = []; // 한 번에 알릴 수만큼씩: 파일마다 git 을 띄우지 않고, 많이 바뀐 폴더도 끝까지 훑지 않게
    while (at < names.length && rows.length < SCAN_LIMITS.changed) {
      const rel = names[at++];
      if (harnessState(rel)) continue; // 훅·하네스 플러그인이 쓰는 상태 파일(내 AI 가 만든 것이 아님)
      const abs = path.join(dir, rel);
      const was = before.files.get(rel);
      const st = await statOf(abs);
      if (!st && (was ? was.gone : !before.git)) continue;
      if (st && was && !was.gone && st.mtimeMs === was.mtimeMs && st.size === was.size) continue;
      if (!was && (before.git ? before.listed?.has(rel) : before.truncated)) continue; // 상한 때문에 작업 전 모습을 적지 못한 파일은 견줄 수 없음
      const fid = fileKey(abs, dirs);
      if (!skip.has(fid)) rows.push({ rel, abs, was, st, fid });
    }
    const head = before.git ? await headFiles(dir, rows.filter((r) => !r.was).map((r) => r.rel), before.git) : new Map();
    for (const { rel, abs, was, st, fid } of rows) {
      if (out.length >= SCAN_LIMITS.changed) break;
      const isNew = !was && !!head && !head.has(rel); // 작업 전에 없던 파일(git 이면 HEAD 에도 없던 파일)
      if (!st && isNew) continue; // 견주는 사이 생겼다가 없어진 파일. HEAD 에 있으면(모를 때도) 깨끗하던 파일을 명령이 지운 것
      const hidden = isSensitivePath(rel);
      const part = { id: `scan:${rel}`, kind: 'diff', file: rel, path: abs, ...(fid === abs ? {} : { fids: [fid] }), added: 0, removed: 0, diff: '', status: 'done', sub: false, scanned: true, ...(hidden ? { hidden: true } : {}) };
      const prev = hidden ? null : was ? (was.gone ? '' : was.text) : isNew ? '' : head?.get(rel) ?? null;
      const next = hidden ? null : st ? await readKept(abs, st.size, budget) : '';
      if (!hidden && isNew) part.created = true;
      if (prev === null || next === null) {
        if (restored.has(fid)) continue; // 도구가 되돌려 놓은 파일인데 내용을 견줄 수 없음(시각만 바뀐 것과 가를 수 없음)
      } else {
        if (prev === next) continue; // 시각만 바뀜
        if (others?.(fid, isNew || was?.gone ? null : textKey(prev), st ? textKey(next) : null)) continue;
        // LFS 파일은 이름만: git 에 있는 것은 포인터라 줄을 견줘도 뜻이 없어요
        if (!lfs.has(rel) && ![prev, next].some((x) => parsePointer(Buffer.from(x)))) Object.assign(part, diffStats(lineDiff(prev, next)));
      }
      out.push(part);
    }
  }
  return out;
}

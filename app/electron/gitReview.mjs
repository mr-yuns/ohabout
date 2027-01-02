// 변경 사항 창(Codex 앱의 검토 창·Claude 앱의 Changes 창)의 git: 폴더 하나의 바뀐 파일 목록, 파일 하나의 diff(묶음 hunk), 스테이지·되돌리기.
// 폴더는 화면이 보내지 않고 메인 프로세스가 그 세션·채널의 폴더로만 정합니다(main.mjs 의 ai:review*·solo:review*, gitInfo 와 같은 길).
// 화면은 폴더 번호·범위·경로·묶음 번호·묶음 지문만 보냅니다. 패치 글은 받지 않고, 메인이 diff 를 다시 읽어 지문을 맞춰 본 뒤 패치를 직접 만듭니다.
// - 범위(scope): uncommitted(작업 트리 + 인덱스 vs HEAD, 커밋이 아직 없으면 빈 트리와 견줌) · staged(인덱스 vs HEAD) ·
//   turn(이번 차례에 바뀐 파일만, 지금 내용 vs HEAD) · branch(기준 브랜치와 갈라진 곳(merge-base) vs 작업 트리, 보기만)
// - 커밋하지 않은 변경은 파일마다 "스테이징됨"(인덱스 vs HEAD)과 "스테이징 안 됨"(작업 트리 vs 인덱스) 두 묶음으로 나눠 읽습니다.
//   그래야 묶음 하나를 스테이지(git apply --cached)·스테이지 취소(git apply -R --cached)·되돌리기(git apply -R)할 때 패치가 정확히 맞습니다.
// - 보호: gitInfo.mjs 와 같은 보호 환경(workspaceGit.mjs guardEnv: fsmonitor·훅·하위 모듈·개체 받아 오기 끔, 물려받은 GIT_* 뺌)에
//   작업 폴더의 git 설정이 고른 필터와 설정으로 정한 훅(hook.<이름>.command·event, core.hooksPath 로 막히지 않음)을 모두 끕니다. diff 는 --no-ext-diff·--no-textconv, 접두어(a/ b/)와 빈 줄 모양은 설정과 상관없이 고정합니다.
//   Git LFS 파일은 줄을 세거나 본문을 읽지 않고 '바이너리'로 보이며, 내용이 포인터와 같으면 바뀐 것으로 보지 않습니다(lfsFiles.mjs).
//   LFS 파일을 담으면 git 에는 포인터만 들어가고(내용은 lfs/objects), 되돌리면 받아 둔 원본으로 돌아와요. 원본이 없으면 되돌리지 않고 멈춰요.
//   다른 필터(git-crypt 등)를 쓰는 파일은 필터를 끈 채 담으면 평문이 들어가거나 두 번 잠기므로 담지 않아요(filterKinds). 이런 파일들은 묶음 단위로 바꾸지 않아요.
//   명령은 셸 없이 인자 배열로만 부르고, 경로는 --literal-pathspecs 처럼(GIT_LITERAL_PATHSPECS) 글자 그대로 씁니다.
// - 바꾸는 파일은 그 범위의 바뀐 파일 목록에 있어야 하고, .git 이 아니어야 하며, 실제 경로(realpath)가 작업 폴더 안이어야 합니다(밖을 가리키는 링크는 거절).
// - 되돌리기는 늘 부른 쪽의 확인(confirm, 메인의 확인 창)을 거칩니다. 새 파일(HEAD 에 없는 것)과 되돌릴 자리에 새로 생긴 것은 지우지 않고 휴지통으로 옮깁니다(trash).
// - 상한: 파일 GIT_FILES_MAX 개, 파일 하나의 diff DIFF_BYTES_MAX(넘으면 "너무 커요" 표시), 읽기 5초·쓰기 15초(LFS 파일을 담고 되돌릴 때는 2분).
// 원격(폰)의 읽기도 같은 함수를 부르도록 Electron 을 쓰지 않습니다(시험: test/gitReview.test.mjs).
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants as fsConstants, linkSync, lstatSync, mkdirSync, readlinkSync, rmSync, symlinkSync, unlinkSync } from 'node:fs';
import { access, lstat, open as openFile, readFile, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { FILTER_LIST, guardEnv, guardNames, linkError, linkedAdmin } from './workspaceGit.mjs';
import { sandboxedGit } from './gitSandbox.mjs';
import { countSpecs, deniedOut, filterMarks, lfsDiff, notePointers, planLfs, pointerAt, pointersIn, recoverLfs, lockWait, lockedOut, restoreLfs, samePointer, stageLfs, steadyIndex, tempIn, unreadOut, unstagedLfs } from './lfsFiles.mjs';
import { GIT_FILES_MAX, baseCandidates, parseNumstatZ, parseRefs, parseStatusZ } from './gitInfo.mjs';
export { parseNumstatZ, parseStatusZ };
import { isLocalError, localError } from './localError.mjs';
import { fileKey } from './pathCase.mjs';
import { namesShown } from './dialogText.mjs';
import { t } from '../core/i18n/index.mjs';

export const REVIEW_SCOPES = ['uncommitted', 'staged', 'turn', 'branch'];
export const REVIEW_ACTIONS = ['stage', 'unstage', 'revert', 'stageHunk', 'unstageHunk', 'revertHunk', 'stageAll', 'unstageAll', 'revertAll'];
const HUNK_ACTIONS = new Set(['stageHunk', 'unstageHunk', 'revertHunk']);
const FILE_ACTIONS = new Set(['stage', 'unstage', 'revert']);
// 범위마다 할 수 있는 일: 기준 브랜치와 비교는 보기만(되돌리면 기준 브랜치의 내용으로 바뀌어 뜻이 달라짐), 스테이징됨은 스테이지 취소만.
const ALLOWED = {
  uncommitted: new Set(REVIEW_ACTIONS),
  turn: new Set(REVIEW_ACTIONS),
  staged: new Set(['unstage', 'unstageHunk', 'unstageAll']),
  branch: new Set(),
};
export const DIFF_BYTES_MAX = 400 * 1024;
export const REVIEW_FOLDERS_MAX = 6;
export const REVIEW_PATH_MAX = 4096;
const READ_MS = 5000;
const WRITE_MS = 15000;
const LFS_MS = 120e3; // LFS 파일을 담고 되돌릴 때(큰 파일의 복제와 확인)
const LIST_BYTES = 4 * 1024 * 1024;
// 설정과 상관없이 같은 모양의 diff: 접두어 a/ b/(diff.noprefix·mnemonicPrefix 무시), 빈 문맥 줄도 ' '(suppressBlankEmpty 끔), 폴더 기준 경로 끔
const DIFF_CONFIG = [['diff.noprefix', 'false'], ['diff.mnemonicPrefix', 'false'], ['diff.suppressBlankEmpty', 'false'], ['diff.relative', 'false'], ['core.quotePath', 'false'], ['apply.whitespace', 'nowarn']];
const DIFF = ['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', '-M', '-U3', '--src-prefix=a/', '--dst-prefix=b/'];

const bad = (key, code = 'review_input') => localError(t(`review.error.${key}`), { code, key: `review.error.${key}` }); // key: 다른 언어의 폰이 다시 그려요(원격 review.*)
const noOriginal = (paths) => localError(t('review.error.noOriginal', { name: namesShown(paths) }), { code: 'review_no_original' });

/** 보호 환경에 설정 몇 개를 더 붙입니다(guardEnv 가 쓴 GIT_CONFIG_COUNT 뒤에 이어서). */
export function withConfig(env, pairs) {
  const out = { ...env };
  let n = Number(out.GIT_CONFIG_COUNT) || 0;
  for (const [k, v] of pairs) { out[`GIT_CONFIG_KEY_${n}`] = k; out[`GIT_CONFIG_VALUE_${n}`] = v; n++; }
  out.GIT_CONFIG_COUNT = String(n);
  return out;
}

// git 하나 실행: 셸 없이, 시간·출력 상한. → { code, out, over(출력 상한을 넘음), err }
// git 은 Seatbelt 안에서(gitSandbox.mjs: git 과 그 하위 명령만 실행할 수 있음): 부른 뒤에 에이전트가 더한 훅·필터도 돌지 않아요.
// 감쌀 수 없으면(macOS 인데 sandbox-exec·git 을 못 찾음) 부르지 않고 unchecked 로 돌려줘요.
export function runGit(cwd, args, { env = guardEnv(process.env), timeout = READ_MS, max = LIST_BYTES, input = null } = {}) {
  let cmd;
  try { cmd = sandboxedGit(['-C', cwd, ...args]); } catch { return Promise.resolve({ code: -1, out: '', over: false, err: '', unchecked: true }); }
  return new Promise((resolve) => {
    const child = execFile(cmd.file, cmd.args, { timeout, maxBuffer: max, env, encoding: 'buffer' }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, out: stdout ? stdout.toString('utf8') : '', over: err?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', err: stderr ? stderr.toString('utf8') : '' });
    });
    child.stdin?.on('error', () => {});
    if (input !== null) child.stdin?.end(input); else child.stdin?.end();
  });
}

// ---------- 화면에서 온 값 확인(순수)

/** 폴더 안의 상대 경로: 비거나 절대 경로·'..'·'.'·빈 칸·.git 이 든 경로·NUL 은 받지 않습니다. */
export function reviewPath(raw) {
  if (typeof raw !== 'string' || !raw || raw.length > REVIEW_PATH_MAX || raw.includes('\0') || isAbsolute(raw)) throw bad('input');
  // '/' 로 끝나면 하위 저장소·묶인 폴더(목록에서 보기만): 일반 오류 대신 그 까닭으로
  if (raw.length > 1 && raw.endsWith('/')) { reviewPath(raw.replace(/\/+$/, '')); throw bad('inert', 'review_inert'); }
  const parts = raw.split('/');
  if (parts.some((p) => !p || p === '.' || p === '..' || p.toLowerCase() === '.git')) throw bad('input');
  return raw;
}

/** 기준 브랜치 이름(그 저장소의 후보 목록에 있는지는 읽을 때 다시 봄) */
export function reviewRef(raw) {
  if (typeof raw !== 'string' || !/^[A-Za-z0-9._/-]{1,200}$/.test(raw) || raw.startsWith('-') || raw.startsWith('/') || raw.endsWith('/') || raw.includes('..') || raw.includes('//') || raw.endsWith('.lock')) throw bad('input');
  return raw;
}

/**
 * 화면이 보낸 요청 확인 → { folder, scope, base?, paths?, path?, action?, part?, hunk?, hash? }
 * act: 바꾸는 요청(action 필수, 묶음 일이면 part·hunk·hash, 파일 일이면 path 필수)
 */
export function reviewInput(raw, { act = false } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw bad('input');
  const folder = raw.folder ?? 0;
  if (!Number.isInteger(folder) || folder < 0 || folder >= REVIEW_FOLDERS_MAX) throw bad('input');
  if (!REVIEW_SCOPES.includes(raw.scope)) throw bad('input');
  const out = { folder, scope: raw.scope };
  if (raw.base !== undefined && raw.base !== '' && raw.base !== null) out.base = reviewRef(raw.base);
  if (raw.paths !== undefined) {
    if (!Array.isArray(raw.paths) || raw.paths.length > GIT_FILES_MAX) throw bad('input');
    out.paths = raw.paths.map((p) => { if (typeof p !== 'string' || !p || p.length > REVIEW_PATH_MAX || p.includes('\0')) throw bad('input'); return p; });
  }
  if (raw.path !== undefined) out.path = reviewPath(raw.path);
  if (!act) return out;
  if (!REVIEW_ACTIONS.includes(raw.action)) throw bad('input');
  out.action = raw.action;
  if ((FILE_ACTIONS.has(out.action) || HUNK_ACTIONS.has(out.action)) && !out.path) throw bad('input');
  if (HUNK_ACTIONS.has(out.action)) {
    if (!Number.isInteger(raw.hunk) || raw.hunk < 0 || raw.hunk > 99999) throw bad('input');
    if (typeof raw.hash !== 'string' || !/^[0-9a-f]{16}$/.test(raw.hash)) throw bad('input');
    out.hunk = raw.hunk;
    out.hash = raw.hash;
  }
  if (!ALLOWED[out.scope].has(out.action)) throw bad('readOnly');
  return out;
}

// ---------- git 출력 해석(순수)

/** git diff --name-status -z → Map(새 경로 → { status: 'M'|'A'|'D'|'R'|'T'…, old? }) */
export function parseNameStatusZ(text) {
  const out = new Map();
  const list = String(text || '').split('\0');
  for (let i = 0; i < list.length; i++) {
    const code = list[i];
    if (!/^[A-Z]\d*$/.test(code)) continue;
    if (code[0] === 'R' || code[0] === 'C') {
      const old = list[++i] || '';
      const path = list[++i] || '';
      if (path) out.set(path, { status: code[0], old });
    } else {
      const path = list[++i] || '';
      if (path) out.set(path, { status: code[0] });
    }
  }
  return out;
}

/** 묶음 지문: 경로·묶음 종류·머리 줄·본문으로 만든 sha256 앞 16자. 화면이 본 묶음과 지금 묶음이 같은지 확인합니다. */
export function hunkHash(path, part, hunk) {
  return createHash('sha256').update(`${path}\0${part}\0${hunk.header}\0${hunk.lines.join('\n')}`).digest('hex').slice(0, 16);
}

/**
 * git diff 출력(파일 여럿일 수 있음) → [{ head: [머리 줄], binary, hunks: [{ header, oldStart, oldLines, newStart, newLines, lines }] }]
 * 묶음은 머리 줄의 줄 수만큼 읽고, 그 뒤의 "\ No newline at end of file" 은 그 묶음에 넣습니다.
 */
export function parseDiff(text) {
  const files = [];
  let file = null;
  let hunk = null;
  let left = 0;
  let right = 0;
  const lines = String(text || '').split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  for (const line of lines) {
    if (hunk && (left > 0 || right > 0)) {
      hunk.lines.push(line);
      const c = line[0];
      if (c === ' ' || c === undefined) { left--; right--; } else if (c === '-') left--; else if (c === '+') right--;
      continue;
    }
    if (hunk && line.startsWith('\\')) { hunk.lines.push(line); continue; }
    if (line.startsWith('diff --git ')) {
      file = { head: [line], binary: false, hunks: [] };
      files.push(file);
      hunk = null;
      continue;
    }
    if (!file) continue;
    const h = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (h) {
      hunk = { header: line, oldStart: Number(h[1]), oldLines: h[2] === undefined ? 1 : Number(h[2]), newStart: Number(h[3]), newLines: h[4] === undefined ? 1 : Number(h[4]), lines: [] };
      left = hunk.oldLines;
      right = hunk.newLines;
      file.hunks.push(hunk);
      continue;
    }
    if (!file.hunks.length) {
      file.head.push(line);
      if (line.startsWith('Binary files ') || line === 'GIT binary patch') file.binary = true;
    }
  }
  return files;
}

// 파일 전체에 걸리는 머리 줄: 묶음 하나를 적용할 때 함께 넣으면 이름 바꾸기·모드 바꾸기까지 적용돼요(한 묶음 스테이지 취소가 이름 바꾸기를 되돌리는 등)
const WHOLE_FILE = /^(rename from|rename to|copy from|copy to|old mode|new mode|similarity index|dissimilarity index) /;
/**
 * 묶음 하나만 담은 패치(파일 머리 줄 + 그 묶음). git apply 가 읽는 모양 그대로입니다.
 * 머리에 이름 바꾸기·복사·모드 줄이 있으면 새 경로 하나의 짧은 머리(diff --git·---·+++)로 바꿔 그 묶음의 내용만 적용해요.
 * 새 파일·지운 파일은 머리 그대로(만들고 지우는 것이 그 묶음 자체).
 */
export function buildPatch(file, hunk) {
  let head = file.head;
  const fresh = head.some((l) => /^(new file mode|deleted file mode) /.test(l));
  const plus = head.find((l) => l.startsWith('+++ '));
  if (!fresh && plus && head.some((l) => WHOLE_FILE.test(l))) {
    const to = plus.slice(4);
    const from = to.replace(/^("?)b\//, '$1a/');
    head = [`diff --git ${from} ${to}`, `--- ${from}`, `+++ ${to}`];
  }
  return `${[...head, hunk.header, ...hunk.lines].join('\n')}\n`;
}

/** 새 파일(추적하지 않는 파일)의 내용 → 모든 줄을 넣은 묶음 하나(보여 주기만). 마지막 줄바꿈이 없으면 그 표시도. */
export function addedHunk(content) {
  const text = String(content);
  if (!text) return null;
  const end = text.endsWith('\n');
  const rows = (end ? text.slice(0, -1) : text).split('\n');
  return { header: `@@ -0,0 +1,${rows.length} @@`, oldStart: 0, oldLines: 0, newStart: 1, newLines: rows.length, lines: [...rows.map((l) => `+${l}`), ...(end ? [] : ['\\ No newline at end of file'])] };
}

// ---------- 저장소 열기·목록

/**
 * 작업 폴더의 `.git` 이 믿을 만한지(작업 공간 레코드가 없는 폴더): 링크면 안 되고, 일반 파일(gitdir: …)이면 그 git 폴더의 실제 위치가
 * 작업 트리 밖이어야 해요. 에이전트가 `.git` 을 작업 트리 안의 가짜 git 폴더(`gitdir: .evil`)로 바꾸면 가짜 상태를 보여 주고
 * 가짜 HEAD 내용으로 진짜 파일을 되돌릴 수 있어서예요(workspaceGit.mjs 의 3)과 같은 생각). 폴더면(보통 저장소) 괜찮아요.
 */
export async function gitLinkOk(top) {
  const link = join(top, '.git');
  let s;
  try { s = await lstat(link); } catch { return false; }
  if (s.isSymbolicLink()) return false;
  // 보통 저장소의 .git 폴더: 그 안에 commondir 이 있으면(다른 곳의 git 폴더를 함께 쓰게 하는 파일) 믿지 않아요
  if (s.isDirectory()) { try { await lstat(join(link, 'commondir')); return false; } catch { return true; } }
  if (!s.isFile() || s.size > 4096) return false;
  let text = '';
  try { text = await readFile(link, 'utf8'); } catch { return false; }
  const m = /^gitdir: ([^\r\n\0\uFFFD]+)\n?$/.exec(text); // 한 줄이어야 git 과 같은 곳을 봐요(workspaceGit.mjs pointer 와 같음)
  if (!m) return false;
  let target;
  let realTop;
  try { target = await realpath(resolve(top, m[1])); realTop = await realpath(top); } catch { return false; }
  const r = relative(realTop, target);
  return r.startsWith('..') || isAbsolute(r);
}

/**
 * 폴더의 저장소 정보. 저장소가 아니면 null, 설정·연결을 확인하지 못하면 { unchecked: true }.
 * item: 폴더 경로, 또는 { path, rec }(채널 작업 공간: rec 가 worktree 모드면 레코드로 확인한 관리 폴더를 --git-dir 로 넘겨 작업 폴더 안의 `.git` 을 믿지 않음).
 */
async function openRepo(item, run, known = null) {
  const dir = typeof item === 'string' ? item : item?.path;
  const rec = item && typeof item === 'object' && item.rec?.mode === 'worktree' ? item.rec : null;
  if (!dir) return null;
  let pre = [];
  if (rec) {
    const admin = linkedAdmin(rec);
    if (!admin) throw linkError();
    pre = ['--git-dir', admin, '--work-tree', rec.dir];
  }
  const base = guardEnv(process.env);
  const r = await run(dir, [...pre, 'rev-parse', '--is-inside-work-tree', '--show-toplevel', '--absolute-git-dir', '--git-common-dir', '--show-prefix'], { env: base });
  if (r.unchecked) return { unchecked: true };
  if (r.code) return null;
  const [inside, top, gitDirOut, commonOut, prefix = ''] = r.out.split('\n');
  if (inside !== 'true' || !top) return null;
  if (!rec) {
    if (!(await gitLinkOk(top))) return { unchecked: true };
    // 이 폴더의 git 폴더를 처음 본 것으로 기억하고(known: 메인이 이 Mac 에 둠), 다음부터 달라지면(.git 을 다른 곳의 가짜로 바꿈) 거절해요.
    // 그 뒤의 git 은 그 git 폴더를 --git-dir 로 직접 넘겨 작업 폴더 안의 .git 을 다시 읽지 않아요.
    let gitDir;
    let common;
    let realTop;
    try { gitDir = await realpath(gitDirOut); common = await realpath(resolve(dir, commonOut)); realTop = await realpath(top); } catch { return { unchecked: true }; }
    if (known) {
      const was = known.get(realTop);
      if (was && (was.gitDir !== gitDir || was.common !== common)) throw linkError();
      if (!was) known.set(realTop, { gitDir, common });
    }
    pre = ['--git-dir', gitDir, '--work-tree', top];
  }
  const listing = await run(top, [...pre, ...FILTER_LIST], { env: base });
  const names = guardNames(listing.code ? null : listing.out); // 필터와 설정으로 정한 훅(hook.<이름>.*)을 모두 꺼요(workspaceGit.mjs)
  if (!names) return { unchecked: true };
  const env = { ...withConfig(guardEnv(process.env, names.filters, names.hooks), DIFF_CONFIG), GIT_LITERAL_PATHSPECS: '1' };
  // 이 저장소의 git: 늘 작업 트리 맨 위에서(경로는 맨 위 기준), 레코드가 있으면 그 관리 폴더로
  const git = (args, opts = {}) => run(top, [...pre, ...args], { env, ...opts });
  const headRef = await git(['rev-parse', '--verify', '-q', 'HEAD^{commit}']);
  const head = headRef.code === 0;
  const sym = await git(['symbolic-ref', '-q', '--short', 'HEAD']);
  let tree = 'HEAD';
  if (!head) { // 아직 커밋이 없음: 빈 트리와 견줍니다(SHA-1·SHA-256 저장소 모두 git 이 알려 주는 값)
    const empty = await git(['hash-object', '-t', 'tree', '--stdin'], { input: '' });
    tree = empty.out.trim();
  }
  let real = dir;
  try { real = await realpath(dir); } catch {}
  let common = '';
  try { common = await realpath(resolve(dir, commonOut)); } catch {}
  return { dir, real, top, prefix, env, common, own: !!rec, at: { cwd: top, root: top, pre, env, filters: names.filters }, git, head, oid: head ? headRef.out.trim() : '', gitDir: gitDirOut, tree, branch: sym.code ? '' : sym.out.trim(), spec: prefix || '.' };
}

const inFolder = (repo, topPath) => topPath.startsWith(repo.prefix);
const shownPath = (repo, topPath) => topPath.slice(repo.prefix.length);
const nameOf = (repo, p) => (inFolder(repo, p) ? shownPath(repo, p) : p); // 폴더 밖의 것은 저장소 뿌리 기준으로

/** 이번 차례 파일(절대 경로 또는 폴더 안 상대 경로) → 폴더 안 상대 경로가 그 가운데 있는지. 도구와 git 이 적은 글자가 달라도 같은 파일로 봐요(fileKey) */
function turnHas(repo, paths = []) {
  const dirs = new Map(), key = (p) => fileKey(resolve(repo.dir, p), dirs);
  const want = new Set(paths.map(key));
  return (p) => want.has(key(p));
}

// 추적하지 않는 파일의 줄 수(바뀐 줄 수 칸): 링크·너무 큰 파일·바이너리는 세지 않습니다.
async function untrackedCount(abs) {
  const r = await readSmall(abs, DIFF_BYTES_MAX);
  if (r.kind === 'large') return { added: 0, binary: false, large: true };
  if (r.kind !== 'file') return { added: 0, binary: false, large: false };
  if (r.buf.includes(0)) return { added: 0, binary: true, large: false };
  const text = r.buf.toString('utf8');
  return { added: text ? text.split('\n').length - (text.endsWith('\n') ? 1 : 0) : 0, binary: false, large: false };
}

/**
 * 작업 폴더의 파일 하나를 안전하게 읽기: 링크를 따라가지 않고(O_NOFOLLOW), FIFO·장치에서 멈추지 않으며(O_NONBLOCK),
 * 연 뒤의 정보(fh.stat)로 보통 파일인지·크기를 봐요(확인과 열기 사이에 바뀌어도 연 것을 기준으로).
 * → { kind: 'file', buf } | { kind: 'large' } | { kind: 'other' }(링크·폴더·FIFO·없음)
 */
export async function readSmall(abs, max = DIFF_BYTES_MAX) {
  let fh;
  try { fh = await openFile(abs, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK); } catch { return { kind: 'other' }; }
  try {
    const st = await fh.stat();
    if (!st.isFile()) return { kind: 'other' };
    if (st.size > max) return { kind: 'large' };
    const buf = Buffer.alloc(st.size);
    let at = 0;
    while (at < buf.length) {
      const { bytesRead } = await fh.read(buf, at, buf.length - at, at);
      if (!bytesRead) break;
      at += bytesRead;
    }
    return { kind: 'file', buf: buf.subarray(0, at) };
  } catch { return { kind: 'other' }; } finally { await fh.close().catch(() => {}); }
}

const STATUS_NAME = { M: 'modified', T: 'modified', A: 'added', D: 'deleted', R: 'renamed', C: 'added' };

/** 기준 브랜치와 갈라진 곳: 후보 목록(gitInfo.mjs baseCandidates)에서 고른 것. → { mb, base, bases } */
async function branchBase(repo, run, want) {
  const refs = parseRefs((await repo.git(['for-each-ref', '--sort=-committerdate', '--count=60', '--format=%(refname:short)', 'refs/heads', 'refs/remotes'])).out);
  const bases = baseCandidates(refs, repo.branch).slice(0, 50);
  const base = want && bases.includes(want) ? want : bases[0] || '';
  if (!base || !repo.head) return { mb: '', base, bases };
  // 후보 목록(이 저장소의 브랜치 이름, '-' 로 시작하지 않음)에 있는 이름만 오므로 옵션으로 읽히지 않습니다.
  const mb = await repo.git(['merge-base', 'HEAD', base]);
  return { mb: mb.code ? '' : mb.out.trim(), base, bases };
}

// 이름만 바꾼 LFS 파일을 한 줄로: git 은 디스크의 진짜 내용을 옛 포인터와 견줘 "지움 + 새 파일"로 봐요. 담긴 포인터가 옛것과 같은 짝만 디스크를 확인해요(그대로인 파일은 다시 읽지 않음).
async function lfsRenames(repo, kinds, lfs) {
  const gone = new Map(); // 지운 파일의 oid → { name, pointer }
  for (const [name, k] of kinds) { const p = lfs.get(name)?.pointer; if (k.status === 'D' && p) gone.set(p.oid, { name, pointer: p }); }
  if (!gone.size) return;
  for (const [name, k] of kinds) {
    const oid = k.status === 'A' ? lfs.get(name)?.pointer?.oid : '';
    const old = gone.get(oid);
    if (!old || !(await samePointer(join(repo.top, name), old.pointer))) continue;
    gone.delete(oid);
    kinds.delete(old.name);
    kinds.set(name, { status: 'R', old: old.name });
  }
}

/**
 * 그 범위의 바뀐 파일(폴더 안만, 경로는 폴더 기준). 경로마다 한 줄: 추적만 끊은 파일(git rm --cached)은 git 이 '지워짐'과 '새 파일'로 따로 말하지만 한 줄로 모아요(readded).
 * → { files: [{ path, old?, top, topOld?, status, added, removed, binary?, large?, staged, unstaged }], base?, bases? }
 */
async function changes(repo, run, req, { countLines = true } = {}) {
  const statusOf = (mode) => repo.git(['status', '--porcelain=v1', '-z', `--untracked-files=${mode}`, '--ignore-submodules=all', '--', repo.spec]);
  let st = await statusOf('all');
  // 새 파일이 아주 많으면(.gitignore 없는 node_modules 등) 출력 상한·시간을 넘어요: 새 폴더를 한 줄로 묶어 다시 읽어요(묶인 폴더는 보기만)
  if (st.code || st.over) st = await statusOf('normal');
  if (st.code) throw bad('input', 'review_git');
  const status = parseStatusZ(st.out);
  let against = repo.tree;
  let cached = false;
  let extra = {};
  if (req.scope === 'staged') cached = true;
  if (req.scope === 'branch') {
    const b = await branchBase(repo, run, req.base);
    extra = { base: b.base, bases: b.bases };
    if (!b.mb) return { files: [], ...extra };
    against = b.mb;
  }
  // 설정에 lfs 필터가 없으면 앱이 채우지도 않아 견줄 것이 없어요(lfsFiles.mjs readyFiles)
  const lfsIn = async (opts) => (repo.at.filters.includes('lfs') ? lfsDiff(repo.at, opts).catch(() => { throw bad('input', 'review_git'); }) : new Map());
  const lfs = await lfsIn({ rev: against, cached });
  const specs = countSpecs(lfs, [repo.prefix ? `:(top,literal)${repo.prefix}` : ':(top)']);
  const args = (kind, spec = kind === '--numstat' && specs ? specs[0] : null) => ['diff', kind, '-z', '-M', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', ...(cached ? ['--cached'] : []), against, '--', ...(spec || [repo.spec])];
  const magic = specs ? { env: { ...repo.env, GIT_LITERAL_PATHSPECS: '0' } } : {}; // specs 는 경로 규칙(:(top,…))
  const [num, names] = await Promise.all([repo.git(args('--numstat'), magic), repo.git(args('--name-status'))]);
  if (num.code || names.code) throw bad('input', 'review_git');
  const counts = parseNumstatZ(num.out);
  const kinds = parseNameStatusZ(names.out);
  for (const spec of specs?.slice(1) || []) { // 속성만 lfs 인 보통 파일은 보통 파일처럼 세요
    const more = await repo.git(args('--numstat', spec), magic);
    if (more.code) throw bad('input', 'review_git');
    for (const [p, c] of parseNumstatZ(more.out)) counts.set(p, c);
  }
  if (!cached) await lfsRenames(repo, kinds, lfs);
  // 부딪힌 채인데 디스크가 HEAD 와 같은 파일은 diff 에 나오지 않지만, 풀 때까지는 보여야 해요
  const clash = new Set(!cached && against === repo.tree ? [...status].filter(([, s]) => ['UU', 'AA', 'AU', 'UD'].includes(s.x + s.y)).map(([p]) => p) : []);
  for (const p of clash) if (!kinds.has(p)) kinds.set(p, { status: 'M' });
  // 담은 것과 디스크가 같은 LFS 파일은 "담지 않은 변경"이 없어요
  const kept = !cached && [...lfs].some(([p, x]) => x.pointer && status.get(p)?.y === 'M') ? await lfsIn({}) : lfs;
  const moved = new Set([...status.values()].filter((s) => s.x === 'R').map((s) => s.orig)); // 이름을 바꿔 담은 뒤 내용이 달라진 파일의 옛 이름: status 에는 새 이름만 나와요
  const files = [];
  for (const [topPath, k] of kinds) {
    if (!inFolder(repo, topPath) || (lfs.get(topPath)?.same && !clash.has(topPath))) continue;
    const big = !!lfs.get(topPath)?.pointer;
    const c = counts.get(topPath) || { added: 0, removed: 0, binary: big };
    const s = status.get(topPath) || (k.old ? status.get(k.old) : null) || { x: moved.has(topPath) ? 'D' : ' ', y: ' ' };
    const oldTop = k.old && inFolder(repo, k.old) ? k.old : '';
    files.push({
      path: shownPath(repo, topPath), top: topPath, ...(oldTop ? { old: shownPath(repo, oldTop), topOld: oldTop } : {}),
      status: STATUS_NAME[k.status] || 'modified', added: c.added, removed: c.removed, ...(c.binary ? { binary: true } : {}), ...(big ? { lfs: true } : {}),
      staged: cached || ![' ', '?', '!'].includes(s.x), unstaged: !cached && ![' ', '?', '!'].includes(s.y) && (clash.has(topPath) || !kept.get(topPath)?.same), ...(s.x === 'R' || (oldTop && (status.get(oldTop)?.y ?? 'D') !== 'D') ? { indexRenamed: true } : {}),
    });
  }
  if (!cached) {
    const gone = new Map(files.filter((f) => f.status === 'deleted').map((f) => [f.top, f]));
    let counted = 0; // 새 파일 줄 수는 목록에 싣는 만큼만 셉니다(빌드 폴더처럼 수천 개여도 느려지지 않게). diff·바꾸기에는 세지 않음.
    for (const [topPath, s] of status) {
      if (s.x !== '?' || !inFolder(repo, topPath)) continue;
      // 이름이 '/' 로 끝나면 하위 저장소(그 안에 .git)이거나 하나로 묶인 폴더: 보여 주기만 하고 diff·동작은 없어요(git add 가 하위 저장소를 gitlink 로 올리지 않게)
      if (topPath.endsWith('/')) {
        let nested = false;
        try { await lstat(join(repo.top, topPath, '.git')); nested = true; } catch {}
        files.push({ path: shownPath(repo, topPath), top: topPath, status: 'untracked', added: 0, removed: 0, ...(nested ? { nested: true } : { dir: true }), staged: false, unstaged: false });
        continue;
      }
      const n = countLines && counted++ < GIT_FILES_MAX ? await untrackedCount(join(repo.top, topPath)) : { added: 0, binary: false, large: false };
      const twin = gone.get(topPath);
      if (twin) {
        Object.assign(twin, { status: 'modified', readded: true, added: twin.added + n.added, staged: req.scope !== 'branch', unstaged: true, ...(n.binary ? { binary: true } : {}), ...(n.large ? { large: true } : {}) });
        continue;
      }
      files.push({ path: shownPath(repo, topPath), top: topPath, status: 'untracked', added: n.added, removed: 0, ...(n.binary ? { binary: true } : {}), ...(n.large ? { large: true } : {}), staged: false, unstaged: true });
    }
  }
  // UTF-8 이 아닌 이름(git 이 바이트 그대로 줌)은 글자가 깨져 그 이름으로는 같은 파일을 다시 가리킬 수 없어요: 보기만(이름을 읽을 수 없어요)
  for (const f of files) if (f.path.includes('\uFFFD') || f.old?.includes('\uFFFD')) f.unreadable = true;
  let list = files.sort((a, b) => a.path.localeCompare(b.path));
  if (req.scope === 'turn') {
    const has = turnHas(repo, req.paths || []);
    list = list.filter((f) => has(f.path) || (f.old && has(f.old)));
  }
  return { files: list, against, ...extra };
}

// LFS 원본을 잠시 둘 곳: 앱의 작업 공간은 그 바깥 폴더, 사용자의 저장소는 git 폴더
const nearOf = (repo) => (repo.own ? dirname(repo.top) : repo.gitDir);
// 되돌리다 앱이 꺼져 포인터로 남은 LFS 파일이 있으면 채워요
const recover = async (repo) => { await recoverLfs({ ...repo.at, timeout: LFS_MS }, { common: repo.common, root: repo.top, near: nearOf(repo) }).catch(() => {}); };

const statSig = (abs) => lstat(abs).then((s) => `${s.mtimeMs}:${s.size}:${s.mode}`, () => '-');
/**
 * 파일마다 지금 모습의 표식(sig): 커밋·견줄 곳·스테이지(index)·그 파일의 고친 때와 크기. 창에 돌아올 때 표식이 같은 파일은 화면이 diff 를 다시 읽지 않아요
 * (내용이 같은데 표식만 달라지는 것은 괜찮음: 한 번 더 읽을 뿐).
 * mark: 그 파일만의 표식(고친 때와 크기). [다 봄]이 풀리는 기준이라, 다른 파일을 담거나 커밋해도 바뀌지 않아야 해요
 */
async function withSigs(repo, scope, against, files) {
  const base = `${scope}|${repo.oid}|${against}|${await statSig(join(repo.gitDir, 'index'))}`;
  const short = (text) => createHash('sha1').update(text).digest('base64url').slice(0, 12);
  return Promise.all(files.map(async (f) => { const own = await statSig(join(repo.top, f.top)); return { ...f, sig: short(`${base}|${f.staged}${f.unstaged}|${own}`), mark: short(own) }; }));
}

const publicFile = ({ top, topOld, large, indexRenamed, readded, lfs, ...f }) => ({ ...f, ...(large ? { tooLarge: true } : {}) });

/**
 * 폴더 하나의 바뀐 파일 목록. 저장소가 아니면 { git: false }.
 * → { git: true, branch, head, scope, files, added, removed, more, base?, bases? }
 */
export async function reviewList(dir, req, { run = runGit, known = null } = {}) {
  const repo = await openRepo(dir, run, known);
  if (!repo) return { git: false };
  if (repo.unchecked) throw bad('unchecked', 'git_unchecked');
  await recover(repo);
  const { files, against, base, bases } = await changes(repo, run, req);
  const shown = (await withSigs(repo, req.scope, against, files.slice(0, GIT_FILES_MAX))).map(publicFile);
  return {
    git: true, branch: repo.branch, head: repo.head, scope: req.scope, files: shown,
    added: files.reduce((n, f) => n + f.added, 0), removed: files.reduce((n, f) => n + f.removed, 0), more: Math.max(0, files.length - GIT_FILES_MAX),
    ...(req.scope === 'branch' ? { base: base || '', bases: bases || [] } : {}),
  };
}

// 파일 하나의 diff 한 묶음 종류(staged·unstaged·branch). → { file(parseDiff 하나) | null, tooLarge }
async function partDiff(repo, run, f, part, against, max) {
  const paths = [f.top, ...(f.topOld ? [f.topOld] : [])];
  const args = part === 'staged' ? [...DIFF, '--cached', repo.tree, '--', ...paths] : part === 'unstaged' ? [...DIFF, '--', ...paths] : [...DIFF, against, '--', ...paths];
  const r = await repo.git(args, { max: max + 1 });
  if (r.over || r.out.length > max) return { file: null, tooLarge: true };
  if (r.code) throw bad('input', 'review_git');
  const files = parseDiff(r.out);
  return { file: files.find((x) => x.head[0]?.endsWith(` b/${f.top}`) || x.head[0]?.includes(` b/${f.top}`)) || files[0] || null, tooLarge: false };
}

// 화면에 줄 묶음 모양(지문 포함)
const shownHunks = (topPath, part, file) => (file?.hunks || []).map((h) => ({ header: h.header, oldStart: h.oldStart, oldLines: h.oldLines, newStart: h.newStart, newLines: h.newLines, lines: h.lines, hash: hunkHash(topPath, part, h) }));

/**
 * 파일 하나의 diff: 그 범위의 목록에 있는 파일만. → { path, old?, status, binary?, tooLarge?, parts: [{ part, hunks }] }
 * part: 'staged' | 'unstaged' | 'untracked' | 'branch'. 묶음마다 hash(지문)를 줘서 바꾸는 요청이 같은 묶음인지 확인합니다.
 */
export async function reviewDiff(dir, req, { run = runGit, max = DIFF_BYTES_MAX, known = null } = {}) {
  if (!req.path) throw bad('input');
  const repo = await openRepo(dir, run, known);
  if (!repo) throw bad('notGit', 'review_not_git');
  if (repo.unchecked) throw bad('unchecked', 'git_unchecked');
  const ch = await changes(repo, run, req, { countLines: false });
  const f = ch.files.find((x) => x.path === req.path);
  if (!f) throw bad('notFound', 'review_changed');
  const out = { path: f.path, ...(f.old ? { old: f.old } : {}), status: f.status, ...(f.binary ? { binary: true } : {}), parts: [] };
  if (!actionable(f)) return { ...out, ...(f.nested ? { nested: true } : {}), ...(f.dir ? { dir: true } : {}), ...(f.unreadable ? { unreadable: true } : {}) };
  if (f.lfs) return out; // 본문은 읽지 않아요(git 에 있는 것은 포인터뿐이고, 디스크의 파일은 클 수 있음)
  // 새 파일은 git 이 아니라 직접 읽어요: 작업 폴더 밖을 가리키는 링크는 읽지 않고(guardPath), 링크·폴더는 내용 없이, 크면 "너무 커요", NUL 이 있으면 바이너리
  let fresh = null;
  if (f.status === 'untracked' || f.readded) {
    const { abs } = await guardPath(repo, f.top);
    const r = await readSmall(abs, max);
    if (r.kind === 'large') return { ...out, tooLarge: true };
    const buf = r.kind === 'file' ? r.buf : Buffer.alloc(0);
    if (buf.includes(0)) return { ...out, binary: true };
    const h = addedHunk(buf.toString('utf8'));
    fresh = { part: 'untracked', hunks: h ? [{ ...h, hash: hunkHash(f.top, 'untracked', h) }] : [] };
    if (!f.readded) return { ...out, parts: [fresh] };
  }
  if (await filtered(repo, pathsOf([f]))) out.whole = true; // 파일 단위로만 담고 되돌려요(화면이 묶음의 버튼을 두지 않음)
  const parts = req.scope === 'branch' ? ['branch'] : req.scope === 'staged' ? ['staged'] : [...(f.staged ? ['staged'] : []), ...(f.unstaged && !fresh ? ['unstaged'] : [])];
  let against = '';
  if (req.scope === 'branch') against = (await branchBase(repo, run, req.base)).mb;
  for (const part of parts) {
    const d = await partDiff(repo, run, f, part, against, max);
    if (d.tooLarge) return { ...out, tooLarge: true, parts: [] };
    if (d.file?.binary) out.binary = true;
    out.parts.push({ part, hunks: shownHunks(f.top, part, d.file) });
  }
  if (fresh) out.parts.push(fresh);
  return out;
}

// ---------- 바꾸기

/**
 * 바꿀 경로가 작업 폴더 안인지: 폴더 안 경로이고 .git 이 아니며, 실제 위치(그 위 폴더의 realpath)가 작업 폴더 안이어야 합니다.
 * 파일이 링크면 링크가 가리키는 곳도 작업 폴더 안이어야 합니다(가리키는 곳을 알 수 없으면 거절).
 */
export async function guardPath(repo, topPath) {
  if (!topPath || !inFolder(repo, topPath)) throw bad('outside', 'review_outside');
  reviewPath(shownPath(repo, topPath));
  const abs = join(repo.top, topPath);
  const root = repo.real;
  const within = (p) => { const r = relative(root, p); return r === '' || (!r.startsWith('..') && !isAbsolute(r)); };
  // 가장 가까운 있는 위 폴더의 실제 위치(지운 파일·지운 폴더도 있음)
  let parent = join(abs, '..');
  for (;;) {
    try { const real = await realpath(parent); if (!within(real)) throw bad('outside', 'review_outside'); break; } catch (e) {
      if (e?.code === 'review_outside') throw e;
      const up = join(parent, '..');
      if (up === parent) throw bad('outside', 'review_outside');
      parent = up;
    }
  }
  let s = null;
  try { s = await lstat(abs); } catch {}
  if (s?.isSymbolicLink()) {
    let target = '';
    try { target = await realpath(abs); } catch {}
    if (!target || !within(target)) throw bad('outside', 'review_outside');
  }
  return { abs, exists: !!s };
}

/**
 * 휴지통으로 옮길 실제 경로: 옮기기 바로 전에 위 폴더의 실제 위치를 다시 보고(그사이 위 폴더가 밖을 가리키는 링크로 바뀌었으면 거절),
 * 그 실제 위치 + 파일 이름을 넘겨요(링크를 따라 밖의 파일을 옮기지 않게).
 */
async function trashTarget(repo, abs) {
  let parent;
  try { parent = await realpath(dirname(abs)); } catch { throw bad('outside', 'review_outside'); }
  const r = relative(repo.real, parent);
  if (r !== '' && (r.startsWith('..') || isAbsolute(r))) throw bad('outside', 'review_outside');
  return join(parent, basename(abs));
}

// 패치 적용: 화면이 고른 묶음을 지금 diff 에서 다시 찾아 지문이 같을 때만. → 패치 글
async function pickHunk(repo, run, f, part, req) {
  const d = await partDiff(repo, run, f, part, '', DIFF_BYTES_MAX);
  if (d.tooLarge || !d.file) throw bad('changed', 'review_changed');
  const h = d.file.hunks[req.hunk];
  if (!h || hunkHash(f.top, part, h) !== req.hash) throw bad('changed', 'review_changed');
  return buildPatch(d.file, h);
}

async function must(run, repo, args, input = null) {
  const r = await repo.git(args, { timeout: WRITE_MS, input });
  if (r.code) throw failure(r);
  return r;
}

const pathsOf = (files) => files.flatMap((f) => [f.top, ...(f.topOld ? [f.topOld] : [])]);
// git add 에 넘길 경로: 인덱스에 이미 이름 바꾸기가 있으면(status X 가 R, 또는 옛 이름의 삭제가 담김) 옛 이름은 인덱스에도 작업 트리에도 없어 넘기면 실패해요
// 이미 담은 삭제도 같아요
const addPaths = (files) => files.filter((f) => f.unstaged || f.status !== 'deleted').flatMap((f) => [f.top, ...(f.topOld && !f.indexRenamed ? [f.topOld] : [])]);
/** 동작할 수 있는 항목: 하위 저장소·묶인 폴더·이름을 읽을 수 없는 파일은 보여 주기만 */
export const actionable = (f) => !f.nested && !f.dir && !f.unreadable;
// 경로는 인자 대신 표준 입력(NUL 로 끊음)으로: 파일이 많아도 인자 길이 상한에 걸리지 않고, 옵션으로 읽히지 않아요
const byPaths = (args, paths) => [[...args, '--pathspec-from-file=-', '--pathspec-file-nul'], paths.join('\0')];
async function mustPaths(run, repo, args, paths, wait = async () => false) {
  if (!paths.length) return;
  const [a, input] = byPaths(args, paths);
  for (;;) { // 인덱스가 잠겨서면 기다렸다가 다시
    const r = await repo.git(a, { timeout: WRITE_MS, input });
    if (!r.code) return;
    if (!lockedOut(r.err) || !(await wait())) throw failure(r);
  }
}

/**
 * 경로마다 속성이 고른 필터(설정에 있는 것만) → Map(경로 → { now: 지금의 속성, head: HEAD 의 속성 }, 없으면 ''). 설정에 필터가 없으면 빈 Map.
 * HEAD 의 것도 봐요: 에이전트가 .gitattributes 에서 필터를 빼 원본이나 평문을 담게 하지 못하게. 확인하지 못하면 던져요.
 */
async function filterKinds(repo, paths) {
  const { filters } = repo.at;
  if (!filters.length || !paths.length) return new Map();
  const read = (env) => filterMarks({ ...repo.at, env }, paths).catch(() => new Map());
  const [now, head] = await Promise.all([read(repo.env), repo.head ? read({ ...repo.env, GIT_ATTR_SOURCE: repo.oid }) : null]);
  const of = (marks, p) => { if (!marks) return ''; const v = marks.get(p); if (v === undefined) throw bad('failed', 'review_git'); return filters.includes(v) ? v : ''; };
  return new Map(paths.map((p) => [p, { now: of(now, p), head: of(head, p) }]));
}
/** 설정에 lfs 필터가 없는데 HEAD 에는 포인터인 파일들(디스크도 포인터면 뺌). 그대로 담으면 원본이 통째로 git 에 들어가요 */
async function bareLfs(repo, paths) {
  if (repo.at.filters.includes('lfs') || !repo.head || !paths.length) return new Set();
  const names = [...(await pointersIn(repo.at, 'HEAD', paths).catch(() => { throw bad('failed', 'review_git'); })).keys()];
  if (!names.length) return new Set();
  const [now, head] = await Promise.all([repo.env, { ...repo.env, GIT_ATTR_SOURCE: repo.oid }].map((env) => filterMarks({ ...repo.at, env }, names).catch(() => { throw bad('failed', 'review_git'); })));
  const out = new Set();
  for (const p of names) if ([now, head].some((m) => m.get(p) === 'lfs') && !(await pointerAt(repo.top, p).catch(() => null))) out.add(p);
  return out;
}
const filtered = async (repo, paths) => [...(await filterKinds(repo, paths)).values()].some((k) => k.now || k.head) || (await bareLfs(repo, paths)).size > 0;
const denied = (e) => /^(EACCES|EPERM|EROFS)$/.test(e?.code);
const noWrite = () => bad('noWrite', 'review_no_write');
const unread = (paths) => localError(t('review.error.unread', { name: namesShown(paths) }), { code: 'review_unread' });
const failure = (r) => (unreadOut(r.err).length ? unread(unreadOut(r.err)) : deniedOut(r.err) ? noWrite() : bad('failed', 'review_git')); // git 이 실패라고 한 답(runGit)에서
const lfsError = (e) => (denied(e) ? noWrite() : e?.code === 'lfs_unable' ? bad('inert', 'review_inert') : e?.code === 'lfs_missing' ? noOriginal(e.names) : e?.code === 'lfs_changed' ? bad('changed', 'review_changed') : e?.code?.startsWith?.('review_') ? e : bad('failed', 'review_git'));

/** 파일들을 담아요. 담을 수 없는 파일이 있으면 하나일 때는 알리고, 여럿(all)일 때는 하위 저장소처럼 빼고 담아요(담은 것이 하나도 없으면 알림). */
async function stageFiles(repo, run, files, all) {
  const todo = new Set(files.filter((f) => f.unstaged).map((f) => f.top));
  const paths = [...new Set(addPaths(files))]; // 이름을 바꾼 옛 자리에 새 파일이 있으면 같은 이름이 두 번 나와요
  const kinds = await filterKinds(repo, paths);
  const bare = await bareLfs(repo, paths);
  const plain = [];
  const left = new Set(); // 담지 않을 것
  let lfs = [];
  for (const p of paths) {
    const k = kinds.get(p);
    if (!k?.now && !k?.head && !bare.has(p)) plain.push(p);
    else if (!(await lstat(join(repo.top, p)).then((s) => s.isFile(), () => false))) plain.push(p); // 지운 것·링크는 필터를 거치지 않아요
    else if (!todo.has(p)) continue; // 이미 담은 그대로인 것: git add 가 원본이나 평문을 담지 않게
    else if (k?.now === 'lfs' && (!k.head || k.head === 'lfs')) lfs.push(p);
    else left.add(p);
  }
  if (left.size && !all) throw bad('inert', 'review_inert');
  const wait = lockWait(); // 둘을 합쳐 2초
  try { plain.push(...await stageLfs({ ...repo.at, timeout: LFS_MS }, { common: repo.common, root: repo.top, names: lfs, wait })); } catch (e) {
    if (denied(e) && e.names && !(await access(join(repo.top, e.names[0]), fsConstants.R_OK).then(() => true, () => false))) throw unread(e.names);
    if (!all || e?.code !== 'lfs_unable') throw lfsError(e);
    lfs.forEach((p) => left.add(p));
    lfs = [];
  }
  await mustPaths(run, repo, ['add', '-A'], plain, wait);
  if (left.size && !files.some((f) => f.unstaged && !left.has(f.top))) throw bad('inert', 'review_inert');
}

// 담은 것 빼기. -f: 인덱스 내용이 작업 트리와도 HEAD 와도 다르면(AM·RM) git rm --cached 가 거절해요. 작업 트리 파일은 그대로(되돌리기는 뒤에 휴지통으로)
async function unstageFiles(repo, run, files) {
  const paths = pathsOf(files);
  if (!repo.head) { await mustPaths(run, repo, ['rm', '--cached', '-f', '-q', '-r', '--ignore-unmatch'], paths); return; }
  const kinds = await filterKinds(repo, paths);
  const lfs = paths.filter((p) => kinds.get(p)?.now === 'lfs' || kinds.get(p)?.head === 'lfs');
  await mustPaths(run, repo, ['reset', '-q'], paths.filter((p) => !lfs.includes(p)));
  await mustPaths(run, repo, ['restore', '--staged', '--source=HEAD'], lfs); // reset 은 인덱스를 새로 견주며 큰 파일을 통째로 읽어요
  if (lfs.length) await unstagedLfs({ ...repo.at, timeout: LFS_MS }, { common: repo.common, root: repo.top, gitDir: repo.gitDir, names: lfs }).catch(() => {});
}

// HEAD 에 없는 파일(새로 만든 것): 되돌리면 휴지통으로
const isNew = (f) => f.status === 'untracked' || f.status === 'added';

/**
 * 되돌릴 것 나누기 → { files(되돌릴 수 있는 것), left(원본이 없어 남길 것), away(휴지통으로: 되돌릴 자리를 막은 것과 새 파일), restore(HEAD 에서 꺼냄),
 * gone(그 가운데 지워져 자리가 비어 있어야 하는 것), lfs(받아 둔 원본), bare(포인터로 되돌릴 LFS 파일), refilter }. 아무것도 바꾸지 않아요.
 * 다른 필터를 쓰는 파일: 앱의 작업 공간은 풀리지 않은 채 꺼낸 그대로라 되돌릴 수 있고(refilter: 되돌린 뒤 steadyIndex), 사용자의 폴더에서는 풀린 파일이
 * 잠긴 내용으로 바뀌므로 되돌리지 않아요. LFS 원본을 받아 두지 않았으면 포인터로 바꾸지 않고 남겨요
 * (하나만 되돌리면 알리고 멈춤). 앱의 작업 공간에서 채워진 적이 없는 파일만 처음 모습인 포인터로 되돌려요.
 */
async function revertPlan(repo, files, all) {
  const restore = [], ok = [], left = [], away = new Set(), gone = new Set();
  const back = (f) => (isNew(f) || !repo.head ? '' : f.status === 'renamed' ? f.topOld : f.top); // HEAD 에서 꺼낼 이름
  const kinds = await filterKinds(repo, files.map(back).filter(Boolean));
  const other = (p) => [kinds.get(p)?.now, kinds.get(p)?.head].some((k) => k && k !== 'lfs');
  const names = [...kinds].filter(([p, k]) => (k.now === 'lfs' || k.head === 'lfs') && (!other(p) || repo.own)).map(([p]) => p);
  const lfs = names.length ? await planLfs(repo.at, { common: repo.common, rev: 'HEAD', names, gitDir: repo.own ? repo.gitDir : '' }).catch((e) => { throw lfsError(e); }) : { files: [], bare: [], missing: [] };
  const missing = new Set(lfs.missing);
  for (const f of files) {
    const p = back(f);
    if (p && other(p) && !repo.own) { if (!all) throw bad('inert', 'review_inert'); continue; }
    if (missing.has(p)) { left.push(f.path); continue; }
    ok.push(f);
    if (p) restore.push(p);
    if (p && (f.status !== 'modified' || f.readded)) gone.add(p); // 추적만 끊은 파일은 지금 내용이 git 어디에도 없어 휴지통으로 옮긴 뒤 꺼내요
    const block = p && blockedBy(repo, p, gone.has(p));
    if (block) away.add(block);
    if (p !== f.top && onDisk(repo, f.top)) away.add(f.top);
  }
  if (left.length && !all) throw noOriginal(left);
  // 옮길 폴더 안의 것은 폴더와 함께 가요
  const inside = (p) => p.split('/').some((_, i, parts) => i > 0 && away.has(parts.slice(0, i).join('/')));
  return { files: ok, left, away: [...away].filter((p) => !inside(p)), restore, gone, lfs: lfs.files, bare: lfs.bare, refilter: restore.some(other) };
}

// 파일 여럿 되돌리기: 새 파일은 휴지통으로 옮기고 인덱스에서 빼고, 이름 바꾼 파일은 새 이름을 휴지통으로 옮기고 옛 이름을 HEAD 에서 꺼내고, 나머지는 HEAD 로.
// 휴지통이 먼저예요: 옮기지 못하면 git 은 아무것도 바꾸지 않아요(앞서 옮긴 것은 휴지통에 남음).
async function revertFiles(repo, run, { files, away, restore, gone, lfs, bare, refilter }, trash) {
  const at = { ...repo.at, timeout: LFS_MS };
  for (const p of [...away, ...restore]) await guardPath(repo, p);
  const staged = files.filter((f) => f.status !== 'untracked' && (isNew(f) || f.status === 'renamed' || !repo.head)).map((f) => f.top);
  const moved = []; // 휴지통으로 옮긴 것
  const rest = async () => {
    // 옮긴 뒤에 git 이 실패하지 않게
    if (staged.length || restore.length) for (const dir of new Set([repo.gitDir, nearOf(repo)])) await access(dir, fsConstants.W_OK).catch(() => { throw noWrite(); });
    if (await lstat(join(repo.gitDir, 'index.lock')).then(() => true, () => false)) throw bad('failed', 'review_git');
    for (const p of away) if (onDisk(repo, p)) { await trash(await trashTarget(repo, join(repo.top, p))); moved.push(p); }
    await mustPaths(run, repo, ['rm', '--cached', '-f', '-q', '-r', '--ignore-unmatch'], staged);
    try { if (restore.length) await fromHead(repo, restore, gone); } finally {
      if (refilter) await steadyIndex(at, Date.now()).catch(() => {}); // LFS 의 기록을 맞추느라 인덱스를 또 쓰기 전에
    }
  };
  try { await restoreLfs(at, { common: repo.common, root: repo.top, near: nearOf(repo), files: lfs, restore: rest }); } catch (e) {
    const why = /^lfs_/.test(e?.code) || denied(e) ? lfsError(e) : e;
    if (!moved.length) throw why;
    const said = isLocalError(why) ? why : bad('failed', 'review_git');
    throw localError(`${said.message}${said.message.endsWith('.') ? '' : '.'} ${t('review.error.inTrash', { name: namesShown(moved.map((p) => nameOf(repo, p))) })}`, { code: said.code });
  } finally {
    // 포인터로 되돌린 것은 다시 고쳐도 되돌릴 수 있게 적고, 원본으로 되돌린 것은 적어 둔 것에서 빼요
    if (repo.own && (bare.length || lfs.length)) await notePointers(at, { only: [...bare, ...lfs.map((f) => f.name)] }).catch(() => {});
  }
}

// 치울 파일을 되살릴 수 있게 남겨요 → 빈 자리에 돌려놓는 함수(그 자리에 무엇이 있으면 던짐). 하드 링크라 자리를 더 쓰지 않고, 링크를 만들 수 없으면(다른 디스크 등) null
function keep(file, s, spare) {
  if (s.isSymbolicLink()) { const to = readlinkSync(file); return (back) => symlinkSync(to, back); }
  try { linkSync(file, spare); } catch { return null; }
  return (back) => linkSync(spare, back);
}
const PUT_MIN = 100; // 한 번에 치우고 꺼내는 파일 수(파일이 아주 많으면 쉰 번에 나눔)
const onDisk = (repo, p) => { try { return lstatSync(join(repo.top, p)); } catch (e) { if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null; throw e; } };
/**
 * 되돌릴 이름의 자리를 막은 것: 위 폴더 자리의 파일·링크, 또는 그 이름의 폴더. gone: 지운 파일이라 비어 있어야 하는 자리(무엇이든 막은 것).
 * git 은 꺼내면서 이런 것을 알리지 않고 지워요. git 이 무시하는 파일도 있을 수 있어 목록이 아니라 디스크를 봐요. → 저장소 뿌리 기준 경로 또는 ''
 */
function blockedBy(repo, name, gone) {
  const parts = name.split('/');
  for (let i = 1; i <= parts.length; i++) {
    const p = parts.slice(0, i).join('/');
    const s = onDisk(repo, p);
    if (!s) return '';
    if (i < parts.length ? !s.isDirectory() : gone || s.isDirectory()) return p;
  }
  return '';
}

/**
 * 이름들을 HEAD 의 것으로(담은 것과 작업 폴더 모두). 필터를 끈 채라 git 에 적힌 그대로 꺼내져요.
 * `git restore --worktree` 는 그 자리에 생긴 폴더와 파일을 지우므로, 고친 파일만 직접 치우고 checkout-index 로 빈 자리에만 꺼내요(-f 없이는 덮거나
 * 지우지 않음). 살핀 뒤에 에이전트가 만든 것도 남아요. 하나가 안 되어도 나머지는 꺼낸 뒤 알려요.
 * 나눠서 해요: 꺼내기가 통째로 안 되면(git 이 돌지 않음·디스크가 참) 거기서 멈추고, 그 묶음에서 치운 파일을 제자리에 돌려놓아요(keep).
 */
async function fromHead(repo, restore, gone) {
  const same = async (cached, paths) => (await repo.git(['diff', '--quiet', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', ...cached, '--', ...paths])).code === 0;
  const [args, input] = byPaths(['restore', '--source=HEAD', '--staged'], restore);
  // restore 는 post-checkout 훅이 실패하면(Seatbelt 가 막은 훅도) 일을 마치고도 1 로 끝나요: 결과가 HEAD 와 같으면 된 것으로 봐요.
  const r = await repo.git(args, { timeout: WRITE_MS, input });
  if (r.code && !(await same(['--cached', 'HEAD'], restore))) throw failure(r);
  const out = (more, paths) => (paths.length ? repo.git(['checkout-index', ...more, '-z', '--stdin'], { timeout: WRITE_MS, input: `${paths.join('\0')}\0` }) : { code: 0 });
  const empty = (paths) => paths.filter((p) => !blockedBy(repo, p, true));
  const size = Math.max(PUT_MIN, Math.ceil(restore.length / 50));
  let failed = false, done = 0;
  const batch = async (part, dir) => {
    const put = [], kept = new Map();
    for (const [i, p] of part.entries()) {
      // 확인과 치우기 사이에 다른 일이 끼지 않게 한 번에. unlink 는 폴더를 지우지 않아요
      try { if (!blockedBy(repo, p, gone.has(p))) { const s = onDisk(repo, p); if (s) { kept.set(p, keep(join(repo.top, p), s, join(dir, String(i)))); unlinkSync(join(repo.top, p)); } put.push(p); } } catch { /* 잠긴 파일 등 */ }
    }
    if (put.length < part.length) failed = true;
    if ((await out(['-u'], put)).code) { // 그사이 인덱스가 잠겼거나 자리가 막힘: 비어 있는 자리는 인덱스에 쓰지 않고라도 꺼내요
      await out([], empty(put));
      const none = empty(put);
      if (none.length) {
        for (const p of none) try { kept.get(p)?.(join(repo.top, p)); } catch { /* 돌려놓지 못함 */ }
        const lost = empty(none.filter((p) => kept.has(p)));
        done += put.length - none.length;
        throw lost.length ? localError(t('review.error.lost', { name: namesShown(lost) }), { code: 'review_git' }) : done ? localError(t('review.error.partly', { n: done }), { code: 'review_git' }) : bad('failed', 'review_git');
      }
      if (!(await same([], put))) failed = true;
    }
    done += put.length;
  };
  await tempIn(nearOf(repo), async (dir) => {
    for (let i = 0; i < restore.length; i += size) {
      const at = join(dir, String(i));
      mkdirSync(at);
      await batch(restore.slice(i, i + size), at);
      rmSync(at, { recursive: true, force: true });
    }
  });
  if (failed) throw bad('failed', 'review_git');
}

/**
 * 바꾸는 요청 하나. confirm(info) → Promise<boolean>: 되돌리기 전에 묻기(info: { kind: 'file'|'hunk'|'all', name, n, fresh, away(휴지통으로 가는 이름들) }).
 * 묻는 사이에 휴지통으로 옮길 것이 새로 생기면 옮기지 않고 멈춰요. 같은 되돌리기를 하는 중에 또 부르면(두 번 누름) 다시 묻지 않고 cancelled 로 답해요.
 * trash(절대 경로) → Promise: 새 파일을 휴지통으로. → { ok: true, notice(모두 되돌리기가 원본이 없어 남긴 파일이 있을 때 알릴 글) } | { cancelled: true }
 */
export async function reviewAct(dir, req, { run = runGit, confirm, trash, known = null } = {}) {
  if (!ALLOWED[req.scope]?.has(req.action)) throw bad('readOnly', 'review_read_only');
  const repo = await openRepo(dir, run, known);
  if (!repo) throw bad('notGit', 'review_not_git');
  if (repo.unchecked) throw bad('unchecked', 'git_unchecked');
  const same = JSON.stringify([repo.top, repo.prefix, req.scope, req.action, req.path, req.hash]);
  if (reverting.has(same)) return { cancelled: true };
  if (/^revert/.test(req.action)) reverting.add(same);
  try { return await actOn(repo, req, { run, confirm, trash }); } finally { reverting.delete(same); }
}
const reverting = new Set(); // 묻고 있거나 하고 있는 되돌리기
async function actOn(repo, req, { run, confirm, trash }) {
  await recover(repo);
  const { files } = await changes(repo, run, req, { countLines: false });
  const one = () => { const f = files.find((x) => x.path === req.path); if (!f) throw bad('notFound', 'review_changed'); if (!actionable(f)) throw bad('inert', 'review_inert'); return f; };
  const live = files.filter(actionable); // "모두 …" 는 확인한 파일 목록 그대로(폴더 전체 pathspec 이 아니라)
  const ask = async (info) => { if (typeof confirm !== 'function' || !(await confirm(info))) throw Object.assign(new Error('cancelled'), { code: 'cancelled', quiet: true }); };
  const trashed = ({ away }) => ({ fresh: away.length > 0, away: away.map((p) => nameOf(repo, p)) });
  const asked = (plan, before) => { if (plan.away.some((p) => !before.away.includes(p))) throw bad('changed', 'review_changed'); return plan; };
  try {
    switch (req.action) {
      case 'stage': {
        const f = one();
        for (const p of pathsOf([f])) await guardPath(repo, p);
        await stageFiles(repo, run, [f], false);
        break;
      }
      case 'unstage': {
        const f = one();
        for (const p of pathsOf([f])) await guardPath(repo, p);
        await unstageFiles(repo, run, [f]);
        break;
      }
      case 'revert': {
        const f = one();
        for (const p of pathsOf([f])) await guardPath(repo, p);
        const plan = await revertPlan(repo, [f], false); // 할 수 없으면 묻기 전에
        await ask({ kind: 'file', name: f.path, ...trashed(plan) });
        await revertFiles(repo, run, asked(await revertPlan(repo, [f], false), plan), trash);
        break;
      }
      case 'stageHunk': case 'unstageHunk': case 'revertHunk': {
        const f = one();
        if (f.status === 'untracked' || f.binary) throw bad('changed', 'review_changed');
        await guardPath(repo, f.top);
        if (await filtered(repo, pathsOf([f]))) throw bad('inert', 'review_inert'); // 묶음은 필터를 거치지 않은 채 git 에 들어가요
        const part = req.action === 'unstageHunk' ? 'staged' : 'unstaged';
        const patch = await pickHunk(repo, run, f, part, req);
        if (req.action === 'revertHunk') await ask({ kind: 'hunk', name: f.path });
        const args = req.action === 'stageHunk' ? ['apply', '--cached'] : req.action === 'unstageHunk' ? ['apply', '-R', '--cached'] : ['apply', '-R'];
        await must(run, repo, [...args, '--whitespace=nowarn', '-'], patch);
        break;
      }
      case 'stageAll': {
        if (!live.length) break;
        for (const p of pathsOf(live)) await guardPath(repo, p);
        await stageFiles(repo, run, live, true);
        break;
      }
      case 'unstageAll': {
        const staged = live.filter((f) => f.staged);
        if (!staged.length) break;
        for (const p of pathsOf(staged)) await guardPath(repo, p);
        await unstageFiles(repo, run, staged);
        break;
      }
      case 'revertAll': {
        if (!live.length) break;
        for (const p of pathsOf(live)) await guardPath(repo, p);
        const left = new Set(); // 원본이 없어 남기는 것: 나머지를 되돌린 뒤 알려요
        let todo = live;
        const next = async () => {
          const plan = await revertPlan(repo, todo, true);
          plan.left.forEach((p) => left.add(p));
          todo = plan.files;
          if (!todo.length) throw left.size ? noOriginal([...left]) : bad('inert', 'review_inert');
          return plan;
        };
        const first = await next();
        await ask({ kind: 'all', n: todo.length, paths: todo.map((f) => f.path), ...trashed(first) }); // paths: 폰 확인 표시(mark)가 되돌릴 파일까지 담게(remoteReview askOf)
        await revertFiles(repo, run, asked(await next(), first), trash);
        if (left.size) return { ok: true, notice: t('review.revertedSome', { n: todo.length, name: namesShown([...left]) }) };
        break;
      }
      default: throw bad('input');
    }
  } catch (e) {
    if (e?.code === 'cancelled') return { cancelled: true };
    throw e;
  }
  return { ok: true };
}

/**
 * 되돌리기 확인을 화면 밖의 macOS 대화 상자로 물을지: 모두 되돌리기와 새 파일을 휴지통으로 옮기는 되돌리기.
 * 화면 안 확인 모달(confirmGate)은 화면이 답을 보내므로, 화면이 잘못 조작돼도 스스로 승인하지 못하게 이 둘은 메인이 직접 띄워요.
 */
export const reviewConfirmNative = (info) => info?.kind === 'all' || !!info?.fresh;

/**
 * 폴더의 git 폴더를 기억만 해요(세션 정보의 git 정보를 읽을 때처럼 처음 보는 때): reviewList 등과 같은 확인·기억. 실패는 조용히.
 * known: { get(실제 작업 트리) → { gitDir, common } | null, set(키, 값) }
 */
export async function rememberGitDir(item, known, { run = runGit } = {}) {
  if (!known || !item) return;
  try { await openRepo(item, run, known); } catch {}
}

// ---------- 범위의 폴더 여럿(main.mjs·원격이 함께 씀)

const itemPath = (d) => (typeof d === 'string' ? d : d?.path || '');
/** 화면에 보일 폴더 이름: 앱이 만든 사본(worktree)이면 원래 폴더의 이름(name) */
export const reviewDirName = (d) => (typeof d === 'object' && d?.name) || basename(itemPath(d));
/**
 * 폴더 목록(메인이 정한 것: 경로, 또는 채널 작업 공간이면 { path, rec, name })과 확인한 요청 → 목록.
 * 폴더 이름·경로를 함께 줘서 창이 폴더 고르기를 그립니다.
 */
function outsideOf(dirs, paths = []) {
  const seen = new Map(), roots = dirs.filter(Boolean).map((d) => fileKey(d, seen));
  return paths.filter((p) => isAbsolute(p) && !roots.some((root) => { const r = relative(root, fileKey(p, seen)); return r !== '..' && !r.startsWith('../') && !isAbsolute(r); }));
}
export async function reviewListIn(dirs, req, opts) {
  const items = dirs.slice(0, REVIEW_FOLDERS_MAX);
  const folders = items.map((d) => ({ name: reviewDirName(d), path: itemPath(d) }));
  if (!folders[req.folder]) return { folders, git: false, none: true };
  // outside: 이번 차례의 파일 가운데 고를 수 있는 폴더 어디에도 없는 것(저장소 밖의 시킨 파일). 읽지 않고 경로만 알려, 창이 그 차례의 기록으로 그려요.
  const outside = req.scope === 'turn' ? outsideOf(folders.map((f) => f.path), req.paths) : [];
  return { folders, ...(await reviewList(items[req.folder], req, opts)), ...(outside.length ? { outside } : {}) };
}
export async function reviewDiffIn(dirs, req, opts) {
  const dir = dirs[req.folder];
  if (!dir || req.folder >= REVIEW_FOLDERS_MAX) throw bad('noFolder', 'review_no_folder');
  return reviewDiff(dir, req, opts);
}
export async function reviewActIn(dirs, req, opts) {
  const dir = dirs[req.folder];
  if (!dir || req.folder >= REVIEW_FOLDERS_MAX) throw bad('noFolder', 'review_no_folder');
  return reviewAct(dir, req, opts);
}

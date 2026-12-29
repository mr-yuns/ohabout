// Git LFS 를 쓰는 저장소의 파일(docs/ACP.md "작업 공간의 git"): 채우기와 "정말 바뀌었나" 견주기. 필터도 git-lfs 도 부르지 않아요.
// LFS 저장소의 커밋에는 큰 파일 대신 포인터(sha256 과 크기를 적은 짧은 글)가 있고, 진짜 내용은 공통 git 폴더의 lfs/objects 에 있어요.
// 앱의 git 은 명령을 실행시키는 필터를 모두 끄므로(workspaceGit.mjs) 포인터를 그대로 꺼내고, 진짜 내용이 든 파일은 늘 바뀐 것으로 봐요. 그래서
//   - fillLfs: 작업 공간을 연 바로 뒤, 이미 받아 둔 개체만 복제해 넣어요. 없거나 크기·sha256 이 다르면 포인터로 둬요(네트워크로 받지 않음).
//     이어서 git 인덱스의 기록을 채운 파일에 맞춰요(settle). 그러지 않으면 에이전트의 git 이 손대지 않은 LFS 파일을 모두 바뀐 것으로 봐요.
//   - steadyIndex: 손대지 않은 파일을 에이전트의 git 이 필터로 다시 견주지 않게 해요.
//   - stageLfs·unstagedLfs·planLfs/restoreLfs: 변경 사항 창의 담기·빼기·되돌리기(gitReview.mjs). 담으면 내용은 lfs/objects 에, git 에는 포인터만 들어가요.
//   - recoverLfs: 되돌리다 앱이 꺼져 포인터로 남은 파일을 채워요.
//   - lfsDiff: git 이 바뀌었다고 한 파일 가운데 LFS 파일을 가려, 디스크의 내용이 포인터와 같으면 same 으로 알려요.
// LFS 파일로 보는 것: 속성이 filter=lfs 이고 git 에 적힌 것이 정말 포인터일 때만. 에이전트가 .gitattributes 로 보통 파일에 lfs 를 걸어도 변경을 숨길 수 없어요.
// 확장(ext-) 줄이 있는 포인터는 포인터로 보지 않아요(풀려면 설정에 적힌 명령을 실행해야 해요). .lfsconfig 는 읽지 않아요.
// lfs.storage 는 에이전트가 바꿀 수 있지만, 이름이 자기 sha256 인 일반 파일만 복제하므로 내용을 이미 아는 파일만 얻을 수 있어요.
// Electron 을 쓰지 않아요(시험: test/lfsFiles.test.mjs, 커밋이 필요한 것은 test/lfsWorkspace.test.mjs).
import { execFile, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { constants as C } from 'node:fs';
import { chmod, copyFile, lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rename, rm, statfs, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { gitPath, sandboxedGit } from './gitSandbox.mjs';

const POINTER_MAX = 1024; // 규격: 포인터는 1024바이트보다 작아요
const SEEN_MAX = 20000; // 내용을 기억해 둘 파일 수
const SPARE_BYTES = 1024 ** 3; // 복제하지 못해 복사할 때 남겨 둘 디스크 자리
const ARGS_MAX = 200; // git 한 번에 인자로 넘기는 경로 수
const BATCH = 200; // 한 번에 복제하는 파일 수
const SETTLE_MS = 30e3; // 인덱스 기록 맞추기에 쓰는 때(파일마다 8ms 쯤). 넘으면 남은 파일은 맞추지 않아요
const START_MS = 1500; // 이름을 넘긴 뒤 git 이 필터를 부르기까지 기다리는 때
const READ_MS = 3000; // git 이 인덱스를 다 읽었다고 알리기를 기다리는 상한
const NOT_LFS = ':(top,exclude,attr:filter=lfs)';

/** 포인터 글 → { oid, size }. 모양이 조금이라도 다르면 null. */
export function parsePointer(buf) {
  if (buf.length >= POINTER_MAX) return null;
  const m = /^version https:\/\/git-lfs\.github\.com\/spec\/v1\noid sha256:([0-9a-f]{64})\nsize ([1-9]\d{0,15})\n$/.exec(buf.toString('latin1'));
  return m ? { oid: m[1], size: Number(m[2]) } : null;
}

/**
 * git 하나(Seatbelt 안, 셸 없이). at: { cwd, pre(--git-dir 등), env(필터를 모두 끈 보호 환경), timeout }.
 * → 출력. git 이 실패라고 답하면 null, 시간·출력을 넘기거나 띄우지 못해 답을 듣지 못하면 던져요(gitInfo 와 같은 뜻).
 */
export function run({ cwd, pre = [], env, timeout = 5000 }, args, input = '', failed = () => {}) {
  const cmd = sandboxedGit(['-C', cwd, ...pre, ...args]);
  return new Promise((done, fail) => {
    const child = execFile(cmd.file, cmd.args, { env: { ...env, GIT_LITERAL_PATHSPECS: '0' }, timeout, maxBuffer: 64 * 1024 * 1024, encoding: 'buffer' }, (e, out, err) => {
      if (!e) done(out);
      else if (typeof e.code === 'number' && !e.killed && !e.signal) { failed(String(err)); done(null); }
      else fail(Object.assign(new Error('git'), { code: 'git_unread' }));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

/** 인덱스가 잠깐 잠겨 있을 때(에이전트의 git status 등) 기다리기: 부를 때마다 0.1초 쉬고 참, 모두 2초를 썼으면 거짓. */
export const lockWait = (left = 2000) => async () => {
  if (left <= 0) return false;
  left -= 100;
  await new Promise((done) => { setTimeout(done, 100); });
  return true;
};
/** git 이 파일을 쓸 권한이 없어 실패했는지(읽기 전용 디스크도) */
export const deniedOut = (err) => /Permission denied|Operation not permitted|Read-only file system/.test(err);
/** git add 가 읽지 못한 작업 폴더의 파일들(그때 git 은 아무것도 담지 않아요) */
export const unreadOut = (err) => [...String(err).matchAll(/^error: open\("([^\n]+)"\): (?:Permission denied|Operation not permitted)$/gm)].map((m) => m[1]).filter((n) => !/(?:^|\/)\.git\//.test(n));
/** git 이 인덱스가 잠겨 실패했는지(그때는 아무것도 바꾸지 않았어요) */
export const lockedOut = (err) => /index\.lock/.test(err) && !deniedOut(err);

// ---------- 파일 내용의 sha256 과 기억

const seen = new Map(); // "장치:번호" → { sig(크기·고친 때·상태가 바뀐 때), oid }. 고친 때는 되돌려 쓸 수 있어도 상태가 바뀐 때(ctime)는 그럴 수 없어요
const hashing = new Map(); // 지금 세는 것(같은 파일을 두 번 읽지 않게)
const keyOf = (s) => `${s.dev}:${s.ino}`;
const sigOf = (s) => `${s.size}:${s.mtimeNs}:${s.ctimeNs}`;
const markOf = (s) => `${keyOf(s)}:${sigOf(s)}`; // 그사이 손대지 않은 같은 파일인지
function remember(s, oid) {
  seen.delete(keyOf(s));
  seen.set(keyOf(s), { sig: sigOf(s), oid });
  if (seen.size > SEEN_MAX) seen.delete(seen.keys().next().value);
}

// 1MB 씩 읽어 메인 프로세스를 오래 붙잡지 않아요. 크기가 다르면 ''.
async function sha256(fh, size) {
  const h = createHash('sha256');
  const buf = Buffer.allocUnsafe(1 << 20);
  let at = 0;
  for (;;) {
    const { bytesRead } = await fh.read(buf, 0, buf.length, at);
    if (!bytesRead) return at === size ? h.digest('hex') : '';
    at += bytesRead;
    if (at > size) return '';
    h.update(buf.subarray(0, bytesRead));
  }
}

/** 디스크의 파일이 그 포인터의 내용인지. 크기가 다르면 읽지 않고, 한 번 읽은 파일은 그대로인 동안 다시 읽지 않아요. 읽지 못하거나 읽는 사이 바뀌면 다른 것으로 봐요. */
export async function samePointer(file, { oid, size }) {
  let fh;
  try { fh = await open(file, C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK); } catch { return false; }
  try {
    const st = await fh.stat({ bigint: true });
    if (!st.isFile() || st.size !== BigInt(size)) return false;
    const known = seen.get(keyOf(st));
    if (known?.sig === sigOf(st)) return known.oid === oid;
    const key = markOf(st);
    const mine = !hashing.has(key);
    if (mine) hashing.set(key, sha256(fh, size));
    try {
      const got = await hashing.get(key);
      if (markOf(await fh.stat({ bigint: true })) !== key) return false;
      if (mine && got) remember(st, got);
      return got === oid;
    } finally { if (mine) hashing.delete(key); }
  } catch { return false; } finally { await fh.close().catch(() => {}); }
}

// ---------- LFS 파일 가려내기

export const fields = (buf) => { const out = (buf || Buffer.alloc(0)).toString('utf8').split('\0'); out.pop(); return out; };
const rootOf = async (at) => at.root || String(await run(at, ['rev-parse', '--show-toplevel']) || '').replace(/\n$/, '');

const LIKE = /^version https?:\/\/(git-lfs\.github\.com|hawser\.github\.com|git-media\.io)\//; // 포인터의 첫 줄. 읽을 수 없는 옛 규격과 확장도

const BY_SHA = /[\r\n]/; // cat-file 은 한 줄에 이름 하나를 읽고 줄 끝의 CR 을 떼요

/** 개체 이름들(sha 또는 ":0:<경로>") → 포인터인 것만 Map(이름 → { oid, size, sha }). 큰 개체는 읽지 않아요. odd 에는 포인터 모양인데 읽을 수 없는 것의 이름을 담아요. */
export async function pointersOf(at, names, odd = new Set()) {
  const list = [...new Set(names)].filter((n) => !BY_SHA.test(n));
  if (!list.length) return new Map();
  const sizes = String(await run(at, ['cat-file', '--batch-check=%(objectname) %(objecttype) %(objectsize)'], `${list.join('\n')}\n`) || '').split('\n');
  const small = new Map(); // 이름 → sha
  list.forEach((n, i) => { const m = /^([0-9a-f]{40,64}) blob (\d+)$/.exec(sizes[i] || ''); if (m && Number(m[2]) < POINTER_MAX) small.set(n, m[1]); });
  if (!small.size) return new Map();
  const out = await run(at, ['cat-file', '--batch'], `${[...new Set(small.values())].join('\n')}\n`) || Buffer.alloc(0);
  const found = new Map(), strange = new Set();
  for (let i = 0; i < out.length;) {
    const end = out.indexOf(10, i);
    const m = end < 0 ? null : /^([0-9a-f]+) blob (\d+)$/.exec(out.toString('latin1', i, end));
    if (!m) break;
    const body = out.subarray(end + 1, end + 1 + Number(m[2]));
    const p = parsePointer(body);
    if (p) found.set(m[1], p); else if (LIKE.test(body.toString('latin1'))) strange.add(m[1]);
    i = end + 2 + Number(m[2]);
  }
  for (const [n, sha] of small) if (strange.has(sha)) odd.add(n);
  return new Map([...small].filter(([, sha]) => found.has(sha)).map(([n, sha]) => [n, { ...found.get(sha), sha }]));
}

/** rev 에 적힌 포인터 → Map(이름 → { oid, size, sha }, 포인터 모양인데 읽을 수 없으면 null). 포인터가 아니면 없음. at.cwd 가 뿌리 */
export async function pointersIn(at, rev, names) {
  const keys = new Map(names.map((n) => [n, `${rev}:${n}`]));
  const lines = names.filter((n) => BY_SHA.test(n)); // 줄로 묻는 cat-file 에는 넘길 수 없어 개체 번호로 바꿔요
  for (let i = 0; i < lines.length; i += ARGS_MAX) {
    for (const row of fields(await run(at, ['ls-tree', '-z', rev, ...lines.slice(i, i + ARGS_MAX).map((n) => `:(top,literal)${n}`)]))) {
      const m = /^\d{6} blob ([0-9a-f]+)\t([^]+)$/.exec(row);
      if (m) keys.set(m[2], m[1]);
    }
  }
  const odd = new Set();
  const found = await pointersOf(at, [...keys.values()], odd);
  return new Map([...keys].filter(([, k]) => found.has(k) || odd.has(k)).map(([n, k]) => [n, found.get(k) || null]));
}

/** 이름들(저장소 뿌리 기준, at.cwd 가 뿌리) → Map(이름 → filter 속성의 값). 속성이 없으면 'unspecified' */
export async function filterMarks(at, names) {
  const out = fields(await run(at, ['check-attr', '-z', '--stdin', 'filter'], names.map((n) => `${n}\0`).join('')));
  const marks = new Map();
  for (let i = 0; i + 2 < out.length; i += 3) marks.set(out[i], out[i + 2]);
  return marks;
}

/** 커밋하면 들어갈 수 있는 이름들(at.cwd 가 뿌리) → { dirty: 디스크가 인덱스와 다른 것과 새 파일, staged: 이미 담은 것 }. 시스템 설정은 빼고 봐요(서비스 봇의 git 과 같게). */
export async function touchedNames(at) {
  const here = { ...at, env: { ...at.env, GIT_CONFIG_NOSYSTEM: '1' } };
  const list = async (args) => { const out = await run(here, args); if (!out) throw Object.assign(new Error('git'), { code: 'git_unread' }); return fields(out); };
  const diff = ['diff', '--name-only', '-z', '--no-renames', '--no-relative', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all'];
  return { dirty: new Set([...await list(diff), ...await list(['ls-files', '--others', '--exclude-standard', '-z'])]), staged: new Set(await list([...diff, '--cached'])) };
}

/** 이름들 가운데 git 이 인덱스에 적은 뒤로 손대지 않은 파일(번호·고친 때·상태가 바뀐 때가 그대로). 필터를 끈 git 이 다르다고 해도 담을 때의 모습이에요. at.cwd 가 뿌리 */
export async function asIndexed(at, names) {
  const same = new Set();
  for (let i = 0; i < names.length; i += ARGS_MAX) for (const [name, x] of await indexStats(at, names.slice(i, i + ARGS_MAX).map((n) => `:(top,literal)${n}`))) {
    const st = await lstat(join(at.cwd, name), { bigint: true }).catch(() => null);
    const at0 = (t) => { const [s, ns] = t.split(':').map(BigInt); return s * 1000000000n + ns; };
    if (st?.isFile() && BigInt.asUintN(32, st.ino) === BigInt(x.ino) && st.mtimeNs === at0(x.mtime) && st.ctimeNs === at0(x.ctime)) same.add(name);
  }
  return same;
}

/**
 * files: [{ name(저장소 뿌리 기준), object(견줄 개체 이름), check(디스크와 견줄지) }]
 * → 속성이 filter=lfs 인 것만 Map(이름 → { pointer: 포인터 또는 null(보통 파일), same: 디스크의 내용이 포인터와 같음 })
 */
export async function lfsFiles(at, files) {
  const out = new Map();
  if (!files.length) return out;
  const root = await rootOf(at);
  if (!root) return out;
  const here = { ...at, cwd: root };
  const marks = await filterMarks(here, files.map((f) => f.name));
  const list = files.filter((f) => marks.get(f.name) === 'lfs');
  if (!list.length) return out;
  const pointers = await pointersOf(here, list.map((f) => f.object));
  for (const f of list) {
    const pointer = pointers.get(f.object) || null;
    out.set(f.name, { pointer, same: !!pointer && f.check && await samePointer(join(root, f.name), pointer) });
  }
  return out;
}

/**
 * git 이 바뀌었다고 하는 LFS 파일(lfsFiles 와 같은 Map). rev: 견줄 커밋·트리('' 이면 인덱스), cached: 작업 폴더 대신 인덱스와 견줌.
 * same: 내용도 실행 권한도 그대로라 바뀐 것이 아니에요. 필터를 끈 git 은 진짜 내용이 든 LFS 파일을 늘 바뀐 것으로 봐요.
 */
export async function lfsDiff(at, { rev = '', cached = false } = {}) {
  const raw = fields(await run(at, ['diff', '--raw', '-z', '--no-abbrev', '--no-renames', '--no-relative', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', ...(cached ? ['--cached'] : []), ...(rev ? [rev] : []), '--']));
  const files = new Map();
  const clash = new Set(); // 합치다 부딪힌 파일은 다루지 않아요
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const m = /^:(\d{6}) (\d{6}) ([0-9a-f]+) ([0-9a-f]+) ([A-Z])/.exec(raw[i]);
    if (!m) break;
    const [, was, now, from, to, kind] = m;
    const name = raw[i + 1];
    if (kind === 'U') clash.add(name);
    if (![was, now].some((x) => x.startsWith('100'))) continue;
    const object = !/^0+$/.test(from) ? from : !/^0+$/.test(to) ? to : `:0:${name}`; // 새로 담은 파일은 인덱스의 것으로
    files.set(name, { name, object, check: !cached && kind === 'M' && was === now });
  }
  for (const name of clash) files.delete(name);
  return lfsFiles(at, [...files.values()]);
}

/**
 * git diff --numstat 에 넘길 경로 묶음들. LFS 파일은 빼요(큰 파일을 통째로 읽어 시간 제한을 넘기지 않게). 속성만 lfs 인 보통 파일은 따로 세요.
 * base: 볼 자리(경로 규칙). LFS 파일이 없으면 null(하던 대로).
 */
export function countSpecs(lfs, base = [':(top)']) {
  if (!lfs.size) return null;
  const plain = [...lfs].filter(([, x]) => !x.pointer).map(([name]) => `:(top,literal)${name}`);
  const out = [[...base, NOT_LFS]];
  for (let i = 0; i < plain.length; i += ARGS_MAX) out.push(plain.slice(i, i + ARGS_MAX));
  return out;
}

/** git diff --numstat -z 글에 바뀐 LFS 파일을 바이너리 줄로 더해요. count(경로 인자) → 글 또는 null(git 이 실패라고 답함) */
export async function numstatWithLfs(lfs, count) {
  const specs = countSpecs(lfs);
  if (!specs) return count([]);
  let out = '';
  for (const spec of specs) { const r = await count(['--', ...spec]); if (r === null) return null; out += r; }
  for (const [name, x] of lfs) if (x.pointer && !x.same) out += `-\t-\t${name}\0`;
  return out;
}

// ---------- 채우기

// 위 폴더 가운데 링크가 있으면 쓰지 않아요(링크를 따라 작업 폴더 밖에 쓰지 않게)
async function plainParents(root, name) {
  let dir = root;
  for (const part of name.split('/').slice(0, -1)) {
    dir = join(dir, part);
    if (!(await lstat(dir).catch(() => null))?.isDirectory()) return false;
  }
  return true;
}

// 디스크의 포인터 → { oid, size, mode }. 포인터가 아니거나 위 폴더가 링크면 null. 속성(eol=crlf)에 따라 CRLF 로 꺼내진 것도 받아요
export async function pointerAt(root, name) {
  const file = join(root, name);
  if (!(await plainParents(root, name))) return null;
  const st = await lstat(file);
  const p = st.isFile() && st.size < POINTER_MAX ? parsePointer(Buffer.from((await readFile(file, 'latin1')).replaceAll('\r\n', '\n'), 'latin1')) : null;
  return p && { ...p, mode: st.mode & 0o777 };
}

// APFS 복제(clonefile)는 자리를 더 쓰지 않아요. Node 의 copyFile 은 macOS 에서 복제하지 않아(COPYFILE_FICLONE_FORCE 는 ENOSYS) cp -c 를 써요.
const cloneFiles = (files, to) => new Promise((done, fail) => { execFile('/bin/cp', ['-c', '--', ...files, to], (e) => (e ? fail(e) : done())); });

// 파일 하나를 새 이름으로 복제해요. 다른 디스크라 복제할 수 없으면, 자리가 넉넉할 때만 복사해요.
async function copyOne(from, to, { size, dev }, clone) {
  const dir = dirname(to);
  if ((await lstat(dir)).dev === dev && await clone([from], to).then(() => true, () => false)) return;
  const fs = await statfs(dir);
  if (fs.bavail * fs.bsize - size < SPARE_BYTES) throw new Error('space');
  await rm(to, { force: true });
  await copyFile(from, to, C.COPYFILE_EXCL);
}

// 개체들을 dir 에 복제하고 내용을 확인해요(원본이 아니라 복제한 것을 읽어, 확인한 뒤 원본이 바뀌어도 상관없게). → 맞는 것만 { ...f, tmp }
async function bring(files, dir, clone) {
  const { dev } = await lstat(dir);
  const near = [...new Set(files.filter((f) => f.dev === dev && basename(f.object) === f.oid).map((f) => f.object))];
  for (let i = 0; i < near.length; i += BATCH) await clone(near.slice(i, i + BATCH), dir).catch(() => {}); // 이름은 개체의 이름(oid)
  const out = [];
  const taken = new Set();
  for (const [i, f] of files.entries()) {
    try {
      let tmp = join(dir, f.oid);
      if (taken.has(f.oid) || !(await lstat(tmp).catch(() => null))) await copyOne(f.object, tmp = join(dir, `${f.oid}-${i}`), f, clone); // 내용이 같은 파일이 여럿이거나 한꺼번에 하지 못한 것
      else taken.add(f.oid);
      const fh = await open(tmp, C.O_RDONLY | C.O_NOFOLLOW);
      try { if ((await fh.stat()).isFile() && await sha256(fh, f.size) === f.oid) out.push({ ...f, tmp }); } finally { await fh.close(); }
    } catch { /* 이 파일만 포인터로 */ }
  }
  return out;
}

// 확인한 것(bring)을 포인터의 자리에
async function putOne(root, { name, oid, tmp }) {
  const file = join(root, name);
  try {
    const p = await pointerAt(root, name);
    if (p?.oid !== oid) return false;
    await chmod(tmp, p.mode);
    const past = new Date(Date.now() - 2000); // 고친 때가 인덱스를 쓴 때와 같은 초면 git 이 내용을 다시 견줘요(steadyIndex)
    await utimes(tmp, past, past);
    const before = await lstat(tmp, { bigint: true });
    await rename(tmp, file);
    const after = await lstat(file, { bigint: true });
    if (after.ino === before.ino && after.size === before.size && after.mtimeNs === before.mtimeNs) remember(after, oid); // 바로 뒤의 견주기가 다시 읽지 않게
    return true;
  } finally { await rm(tmp, { force: true }); }
}

// 개체를 두는 곳 → { base, objects, own(공통 git 폴더 안의 자리라 그 위에서부터 링크를 봐야 함), trusted(쓰기도 되는 곳) }.
// lfs.storage 가 저장소 설정(에이전트가 바꿀 수 있음)에서 왔고 공통 git 폴더 밖이면 거기에는 쓰지 않아요.
async function storage(at, common) {
  const [, scope = '', set = 'lfs'] = /^(\w+)\t([^]+?)\n?$/.exec(String(await run(at, ['config', '--show-scope', '--type=path', '--get', 'lfs.storage']) || '')) || [];
  const base = isAbsolute(set) ? resolve(set) : resolve(common, set);
  const own = base.startsWith(`${resolve(common)}/`);
  return { base, objects: join(base, 'objects'), own, trusted: own || scope === 'global' || scope === 'system' };
}
const objectIn = (objects, oid) => join(objects, oid.slice(0, 2), oid.slice(2, 4), oid);
// 개체가 그 자리에 있으면 { ...f, object, dev }, 없거나 크기가 다르면 null
async function stored(object, f) {
  const st = object && await lstat(object).catch(() => null);
  return st?.isFile() && st.size === f.size ? { ...f, object, dev: st.dev } : null;
}

// 복제할 임시 폴더. 이름에 이 앱의 번호를 넣어, 앱이 꺼져 남은 것과 쓰고 있는 것을 가려요(recoverLfs)
const using = new Set();
export async function tempIn(base, work) {
  const dir = await mkdtemp(join(base, `.ohabout-lfs-${process.pid}-`));
  using.add(dir);
  try { return await work(dir); } finally { await rm(dir, { recursive: true, force: true }); using.delete(dir); }
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

/**
 * 되돌리는 도중 앱이 꺼지면(restoreLfs) 포인터만 꺼내진 채 임시 폴더가 남아요. 그 폴더에 원본이 있는 포인터만 채우고 폴더를 치워요.
 * 받지 않아 원래 포인터인 파일은 그대로 둬요. 채우지 못했고 lfs/objects 에도 없는 원본이 있으면 폴더를 남겨요.
 */
export async function recoverLfs(at, { common, root, near }) {
  const left = [];
  for (const base of new Set([near, root])) for (const e of await readdir(base, { withFileTypes: true }).catch(() => [])) {
    const pid = e.isDirectory() && /^\.ohabout-lfs-(\d+)-[A-Za-z0-9]{6}$/.exec(e.name)?.[1];
    const dir = join(base, e.name);
    if (!pid || using.has(dir) || (Number(pid) !== process.pid && alive(Number(pid)))) continue;
    using.add(dir);
    left.push(dir);
  }
  if (!left.length) return;
  try {
    const only = new Map(); // oid → 남은 원본
    for (const dir of left) for (const n of await readdir(dir)) { const oid = /^[0-9a-f]{64}(?=$|-)/.exec(n)?.[0]; if (oid) only.set(oid, join(dir, n)); }
    if (at.filters.includes('lfs')) await fillLfs(at, { common, near, only });
    const { objects } = await storage(at, common);
    for (const [oid, from] of only) if (await stored(objectIn(objects, oid), { size: (await lstat(from)).size })) only.delete(oid);
    for (const dir of left) if (![...only.values()].some((p) => dirname(p) === dir)) await rm(dir, { recursive: true, force: true });
  } finally { left.forEach((dir) => using.delete(dir)); }
}

/**
 * 막 꺼낸 작업 폴더의 포인터를 받아 둔 개체로 채우고 인덱스의 기록을 맞춰요. 파일 하나가 안 되면 그 파일만 포인터로 둬요.
 * common: 공통 git 폴더(lfs.storage 가 상대 경로면 이 안). near: 임시 폴더를 둘 곳(작업 폴더 밖, 같은 디스크). only: 이 원본들(oid → 파일)의 것만 채우고, 채운 것은 뺌(recoverLfs).
 * → { total, filled, settled }
 */
export async function fillLfs(at, { common, near = '', only = null, clone = cloneFiles }) {
  const rows = fields(await run(at, ['ls-files', '-s', '-z', '--', ':(top,attr:filter=lfs)'])).map((l) => /^100\d{3} ([0-9a-f]+) 0\t([^]+)$/.exec(l)).filter(Boolean);
  if (!rows.length) return { total: 0, filled: 0, settled: 0 };
  const root = await rootOf(at);
  const { objects } = await storage(at, common);
  const want = [];
  for (const [, sha, name] of rows) {
    const p = await pointerAt(root, name).catch(() => null);
    if (!p || (only && !only.has(p.oid))) continue;
    const item = { name, sha, oid: p.oid, size: p.size };
    const f = await stored(objectIn(objects, p.oid), item) || await stored(only?.get(p.oid), item);
    if (f) want.push(f);
  }
  const done = [];
  await tempIn(near || dirname(root), async (dir) => {
    for (const f of await bring(want, dir, clone)) if (await putOne(root, f).catch(() => false)) done.push(f);
  });
  for (const f of done) only?.delete(f.oid);
  return { total: rows.length, filled: done.length, settled: done.length ? await settle(at, { common, root, files: done }).catch(() => 0) : 0 };
}

// ---------- 인덱스의 기록 맞추기

// 그 파일 하나만 가리키는 .gitattributes 의 무늬
const attrPattern = (name) => `"/${name.replace(/[\\*?[]/g, '\\$&').replace(/[\\"]/g, '\\$&').replaceAll('\n', '\\n')}"`;

/**
 * 채운 파일의 크기·고친 때를 git 이 인덱스에 적게 해요(모드와 개체 이름은 그대로). 그 뒤로는 git 이 그 파일을 읽지도 필터를 돌리지도 않아,
 * git-lfs 가 없거나 공통 git 폴더에 쓸 수 없는 에이전트의 git 도 깨끗하게 봐요(git-lfs clean 은 늘 임시 파일을 써서, 막히면 git status 가 실패해요).
 * `git update-index` 는 clean 필터의 답이 인덱스의 개체와 같아야 기록을 적어요. 답(포인터)은 이미 git 에 있으니 git 자신을 필터로 써요:
 * 스크립트 한 줄 "#!<git> show <포인터 개체> --src-prefix"(커널이 끝에 붙이는 스크립트 경로는 마지막 옵션의 값이 돼요).
 *   - 필터는 이 명령에만 있는 무작위 이름이고, 속성도 이 명령만 보는 트리(GIT_ATTR_SOURCE, 임시 개체 폴더)로 걸어요. 저장소의 설정·속성·필터는 쓰지 않아요.
 *     속성은 맞출 파일에만 걸어요: git 은 인덱스를 쓰며 인덱스와 같은 초에 쓰인 다른 파일도 다시 견주는데, 답이 다르면 크기를 0 으로 적어요. 그러면
 *     다음 git 이 필터를 돌려, 잠긴 채 꺼낸 파일(git-crypt 등)이 한 번 더 잠겨 담겨요. 속성이 없는 파일은 디스크의 것 그대로 견줘요.
 *   - Seatbelt 는 git 과 이 스크립트 자리만 허락해요. 그 자리에 다른 것이 놓이면: 셸 스크립트는 막히지만(#! 뒤가 git 이 아님) 네이티브 실행 파일은 돌 수
 *     있어요. 그래서 안전은 스크립트가 앱만 쓰는 임시 폴더(0700, 에이전트의 임시 폴더와 다름)에 있다는 데 기대요. 이 폴더를 작업 폴더나 git 폴더로 옮기지
 *     마세요. 이름을 넘기기 바로 전에 우리가 만든 파일·내용 그대로인지도 봐요(ownScript, 그 뒤 git 이 실행하기까지의 짧은 사이는 막지 못해요).
 *   - macOS 는 처음 보는 실행 파일을 하나마다 0.2초쯤 검사해서, 한 파일을 고쳐 쓰며 이름을 하나씩 넘겨요(끝난 것은 추적 사건 child_exit 으로 알아요).
 *   - 하나라도 실패하면 git 은 인덱스를 쓰지 않아요. 그때는 채운 파일이 에이전트의 git 에 바뀐 것으로 보일 뿐이에요. 잠금(index.lock)이 있어도 같아요.
 * .git/info/attributes 에 적은 lfs 속성은 덮을 수 없어(git 이 가장 앞세움) 그 파일은 맞추지 않아요. → 맞춘 파일 수
 * 확인한 뒤 git 이 기록을 읽기까지 사이에 고친 파일이 "그대로"로 적히지 않게: 파일마다 확인하기 전의 표식(번호·크기·고친 때·상태가 바뀐 때)을 git 이 읽은 뒤
 * 다시 견주고, 다르면 인덱스를 쓰기 전에 git 을 끝내고 그 파일을 뺀 나머지로 다시 해요. 막 고친 파일(지금과 같은 초)은 맞추지 않아요(git 은 초까지만 견주기도
 * 해서, 같은 초에 한 번 더 고치면 모를 수 있음). 그래서 git 을 띄우기 전에(잠그기 전에) 다음 초까지 기다려요.
 * 기록이 이미 맞는 파일에는 git 이 필터를 부르지 않아 끝난 것을 알 수 없어요(그사이 에이전트의 git status 가 먼저 맞춤). 그런 파일은 띄우기 전에 빼고,
 * 띄운 뒤에 그렇게 되면 짧게 기다리다 git 을 끝내고 다시 해요. git 은 SIGTERM 을 받으면 자기 index.lock 을 치워요(SIGKILL 은 쓰지 않아요).
 */
async function settle(at, { common, root, files }) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'ohabout-pointer-')));
  try {
    const script = join(dir, 'clean');
    const git = gitPath();
    if (!git || /\s/.test(git) || /[^\w./+-]/.test(script)) return 0; // 다른 글자가 있으면 git 이 셸을 거쳐요
    const filter = `ohabout-${randomBytes(8).toString('hex')}`;
    const env = { ...at.env, GIT_NO_REPLACE_OBJECTS: '1', GIT_OBJECT_DIRECTORY: join(dir, 'objects'), GIT_ALTERNATE_OBJECT_DIRECTORIES: join(common, 'objects') };
    for (const [k, v] of [['clean', script], ['required', 'true']]) {
      const n = Number(env.GIT_CONFIG_COUNT);
      Object.assign(env, { [`GIT_CONFIG_KEY_${n}`]: `filter.${filter}.${k}`, [`GIT_CONFIG_VALUE_${n}`]: v, GIT_CONFIG_COUNT: String(n + 1) });
    }
    await mkdir(env.GIT_OBJECT_DIRECTORY);
    const here = { ...at, cwd: root, env };
    const blob = String(await run(here, ['hash-object', '-w', '--stdin'], files.map((f) => `${attrPattern(f.name)} filter=${filter} -text\n`).join(''))).trim();
    env.GIT_ATTR_SOURCE = String(await run(here, ['hash-object', '-t', 'tree', '-w', '--stdin'], Buffer.concat([Buffer.from('100644 .gitattributes\0'), Buffer.from(blob, 'hex')]))).trim();
    const marks = await filterMarks(here, files.map((f) => f.name));
    let list = files.filter((f) => marks.get(f.name) === filter);
    const gone = new Set(files.filter((f) => !list.includes(f))), slow = new Set(); // 맞추지 않을 것, 한 번 늦었던 것
    const times = await Promise.all(list.map((f) => lstat(join(root, f.name)).then((s) => s.mtimeMs, () => 0)));
    await nextSecond(Math.max(0, ...times.filter((ms) => ms <= Date.now())));
    let tries = 0;
    for (const until = Date.now() + SETTLE_MS; list.length && Date.now() < until;) {
      const now = await unmatched({ ...at, cwd: root }, list);
      const same = files.length - gone.size - now.length; // 이미 맞는 것
      if (!now.length) return same;
      const { n, moved, drop, failed, mute } = await feed(here, { script, git, files: now, until });
      if (drop && mute) return same; // 끝난 것을 알 길이 없는 git: 다시 해도 같아요
      if (!moved && !drop && (!failed || (tries += 1) > 5)) return same + n;
      if (failed) await new Promise((done) => { setTimeout(done, 100); }); // 에이전트의 git 이 잠깐 잠근 때
      else if (moved || slow.has(drop)) gone.add(moved || drop); else slow.add(drop);
      list = list.filter((f) => !gone.has(f));
      await rm(script, { force: true });
    }
    return 0;
  } finally { await rm(dir, { recursive: true, force: true }); }
}

// 스크립트를 쓰고(처음이면 새로 만들고, 다음부터는 그 파일만 고침) 그 파일(장치·번호)에 그 내용 그대로인지 확인해요. 아니면 던져요. → 다음에 견줄 표시
export async function ownScript(file, text, first = null) {
  const same = (a, b) => a.isFile() && a.nlink === 1n && a.dev === b.dev && a.ino === b.ino;
  const fh = await open(file, C.O_RDWR | C.O_NOFOLLOW | C.O_NONBLOCK | (first ? 0 : C.O_CREAT | C.O_EXCL), 0o700);
  let st;
  try {
    st = await fh.stat({ bigint: true });
    if (!same(st, first || st)) throw new Error('script');
    await fh.truncate(0);
    await fh.write(text, 0);
  } finally { await fh.close(); }
  if (!same(await lstat(file, { bigint: true }), st) || await readFile(file, 'utf8') !== text) throw new Error('script');
  return st;
}

// 인덱스의 기록이 디스크와 다른 것만. 확인하지 못하면 모두
async function unmatched(at, files) {
  const names = files.length > ARGS_MAX ? [] : files.map((f) => `:(top,literal)${f.name}`);
  const out = await run(at, ['diff-files', '--name-only', '-z', '--ignore-submodules=all', '--', ...names]).catch(() => null);
  if (!out) return files;
  const now = new Set(fields(out));
  return files.filter((f) => now.has(f.name));
}

// update-index 하나를 띄워 두고, 파일마다 스크립트를 고쳐 쓴 뒤 이름을 넘겨요.
// → { n: 맞춘 수, moved: 그사이 바뀐 파일, drop: git 이 필터를 부르지 않은 파일, failed: git 이 실패로 끝남(잠금 등), mute: 추적 사건을 내지 않는 git }.
// moved 나 drop 이면 git 을 끝냈고, 셋 모두 인덱스는 그대로예요.
export async function feed({ cwd, pre = [], env, timeout = 5000 }, { script, git, files, until, trace = '3' }) { // trace: 시험에서 끔
  const cmd = sandboxedGit(['-C', cwd, ...pre, 'update-index', '--info-only', '-z', '--stdin'], { script });
  const child = spawn(cmd.file, cmd.args, { env: { ...env, GIT_TRACE2_EVENT: trace }, stdio: ['pipe', 'ignore', 'ignore', 'pipe'] });
  const timer = setTimeout(() => child.kill(), timeout);
  let code = null, tail = '', wake = () => {}, n = 0, mine = null, moved = null, drop = null;
  let ready = () => {}, started = false, told = false; // git 이 인덱스를 다 읽음, 이 파일의 필터를 부름, 무엇이든 알림
  const read = new Promise((done) => { ready = done; });
  const closed = new Promise((done) => { for (const e of ['error', 'close']) child.on(e, (c) => { code ??= Number.isInteger(c) ? c : -1; ready(); wake(); done(); }); });
  child.stdin.on('error', () => {});
  child.stdio[3].on('data', (d) => {
    const lines = (tail + d).split('\n');
    tail = lines.pop();
    if (lines.length) told = true;
    for (const l of lines) {
      if (l.startsWith('{"event":"region_leave"') && l.includes('"label":"do_read_index"')) ready();
      else if (l.startsWith('{"event":"child_start"')) started = true;
      else if (l.startsWith('{"event":"child_exit"')) wake();
    }
  });
  try {
    // 큰 인덱스를 읽는 때는 기다리는 시간에 넣지 않아요. 읽었다고 알리지 않는 git 이어도 오래 잠그지 않게 상한을 둬요
    const most = setTimeout(ready, READ_MS);
    await read;
    clearTimeout(most);
    for (const f of files) {
      if (code !== null || Date.now() > until) break;
      const mark = () => lstat(join(cwd, f.name), { bigint: true }).catch(() => null);
      const st = await mark();
      if (!st || Number(st.mtimeNs / 1000000000n) >= Math.floor(Date.now() / 1000) || !(await samePointer(join(cwd, f.name), f))) continue;
      const next = new Promise((done) => { wake = done; });
      mine = await ownScript(script, `#!${git} show ${f.sha} --src-prefix\n`, mine);
      started = false;
      child.stdin.write(`${f.name}\0`);
      const late = setTimeout(() => { if (!started && code === null) { drop = f; child.kill(); } }, START_MS); // 필터를 불렀으면 끝날 때까지 기다려요
      if (code === null) await next;
      clearTimeout(late);
      if (drop) { await closed; break; }
      const now = await mark(); // git 은 필터를 부르기 전에 기록을 읽어요: 지금도 같으면 적힌 것도 확인한 그 모습이에요
      if (!now || markOf(now) !== markOf(st)) { moved = f; child.kill(); await closed; break; } // 인덱스는 입력이 끝나야 써요
      n += 1;
    }
  } catch (e) { child.kill(); throw e; } finally { child.stdin.end(); await closed; clearTimeout(timer); }
  return { n: code === 0 ? n : 0, moved, drop, failed: !moved && !drop && code !== 0, mute: !told };
}

// ms 가 든 초가 지날 때까지(길어야 1초). 앞날의 때면 기다리지 않아요
async function nextSecond(ms) {
  const wait = (Math.floor(ms / 1000) + 1) * 1000 + 20 - Date.now();
  if (wait > 0 && wait <= 1020) await new Promise((done) => { setTimeout(done, wait); });
}

/**
 * 인덱스를 다음 초에 한 번 더 써요. git 은 고친 때가 인덱스를 쓴 때와 같은 초인 파일을 믿지 않고 필터를 돌려 다시 견줘요. 풀리지 않은 채 막 꺼낸
 * 파일(git-crypt 등)이 그러면, 손대지 않았는데도 에이전트의 `git add -A` 가 잠긴 내용을 한 번 더 잠가 담아요. since: 꺼내기가 끝난 때(ms).
 */
export async function steadyIndex(at, since) {
  await nextSecond(since);
  await run(at, ['update-index', '--force-write-index']);
}

/**
 * 막 꺼낸 작업 폴더를 에이전트가 쓸 수 있게(worktreeAt 의 답을 받아요). 어느 것이 안 되어도 작업 공간은 열어요.
 * 설정에 lfs 필터가 없으면 채우지 않아요: 그런 git 은 원래 포인터로 꺼내고, 채워 두면 고친 때만 바뀌어도 git add -A 가 원본째 담아요.
 * 다른 필터가 있으면 steadyIndex 를 먼저 해요: 그 뒤로는 어떤 git 이 인덱스를 써도 잠긴 채 꺼낸 파일을 다시 견주지 않아요.
 */
export async function readyFiles(at, { common, since }) {
  const other = at.filters.some((n) => n !== 'lfs');
  if (other) await steadyIndex(at, since).catch(() => {});
  const lfs = at.filters.includes('lfs') ? await fillLfs(at, { common }).catch(() => ({ total: 1, settled: 0 })) : { total: 0, settled: 0 };
  if (!other && lfs.settled < lfs.total) await steadyIndex(at, since).catch(() => {});
  if (lfs.settled < lfs.total) await notePointers(at).catch(() => {});
}

// ---------- 원본으로 채워진 적이 없는 포인터

const NOTE = 'ohabout-lfs-pointers'; // 작업 공간의 git 폴더 안. 작업 공간을 지우면 함께 없어져요
// 인덱스의 LFS 파일(또는 specs 의 파일, at.cwd 가 뿌리) → Map(이름 → { sha, stat(크기·고친 때·번호 등 git 이 적은 기록), size, mtime, ctime, ino })
async function indexStats(at, specs = [':(top,attr:filter=lfs)']) {
  const out = String(await run(at, ['ls-files', '-s', '--debug', '-z', '--', ...specs]) || '');
  const rows = out.matchAll(/100\d{3} ([0-9a-f]+) 0\t([^\0]+)\0  ctime: (\d+:\d+)\n  mtime: (\d+:\d+)\n  dev: (\d+)\tino: (\d+)\n  uid: \d+\tgid: \d+\n  size: (\d+)\t[^\n]*\n/g);
  return new Map([...rows].map(([, sha, name, ctime, mtime, dev, ino, size]) => [name, { sha, stat: [sha, ctime, mtime, dev, ino, size].join(' '), size, mtime, ctime, ino }]));
}
async function readNotes(gitDir) {
  let fh;
  try {
    fh = await open(join(gitDir, NOTE), C.O_RDONLY | C.O_NOFOLLOW | C.O_NONBLOCK);
    if (!(await fh.stat()).isFile()) return new Map();
    return new Map(JSON.parse(await fh.readFile('utf8')).filter((x) => Array.isArray(x) && x.every((v) => typeof v === 'string')));
  } catch { return new Map(); } finally { await fh?.close(); }
}
/**
 * 지금 디스크에 포인터가 꺼내져 있는 LFS 파일의 인덱스 기록을 적어 둬요. 누가 원본으로 채우면 git 이 이 기록을 바꾸므로, 뒤에 그대로면 채워진 적이 없어요.
 * 막 꺼낸 바로 뒤에만 불러요. only: 이 이름들만 고쳐 적음(포인터가 아니면 뺌, 나머지는 적어 둔 그대로).
 */
export async function notePointers(at, { only = null } = {}) {
  const root = await rootOf(at);
  const gitDir = String(await run(at, ['rev-parse', '--absolute-git-dir']) || '').replace(/\n$/, '');
  if (!root || !gitDir) return;
  const notes = only ? await readNotes(gitDir) : new Map();
  const mine = only && new Set(only);
  mine?.forEach((name) => notes.delete(name));
  for (const [name, x] of await indexStats({ ...at, cwd: root })) {
    if (mine && !mine.has(name)) continue;
    const st = await lstat(join(root, name), { bigint: true }).catch(() => null);
    const [s, ns] = x.mtime.split(':').map(BigInt);
    if (!st?.isFile() || Number(x.size) >= POINTER_MAX || String(st.size) !== x.size || BigInt.asUintN(32, st.ino) !== BigInt(x.ino) || st.mtimeNs !== s * 1000000000n + ns) continue;
    if (LIKE.test(await readFile(join(root, name), 'latin1'))) notes.set(name, x.stat);
  }
  const tmp = join(gitDir, `${NOTE}-${randomBytes(6).toString('hex')}`);
  try {
    await writeFile(tmp, JSON.stringify([...notes]), { flag: 'wx', mode: 0o600 });
    await rename(tmp, join(gitDir, NOTE));
  } finally { await rm(tmp, { force: true }); }
}
/** 이름들 가운데 앱이 포인터로 꺼낸 뒤 원본으로 채워진 적이 없는 것. shas: 이름 → 되돌릴 포인터의 개체. 적어 둔 것이 없거나 조금이라도 다르면 넣지 않아요. */
export async function stillPointers(at, { gitDir, shas }) {
  const notes = await readNotes(gitDir);
  if (![...shas.keys()].some((n) => notes.has(n))) return new Set();
  const now = await indexStats(at);
  return new Set([...shas].filter(([n, sha]) => now.get(n)?.sha === sha && now.get(n).stat === notes.get(n)).map(([n]) => n));
}

// ---------- 변경 사항 창의 담기·빼기·되돌리기(gitReview.mjs)

const unable = () => Object.assign(new Error('lfs'), { code: 'lfs_unable' });
const changedError = () => Object.assign(new Error('lfs'), { code: 'lfs_changed' });
const isPlainFile = (root, name) => lstat(join(root, name)).then((s) => s.isFile(), () => false);

// base 아래 dir 까지의 폴더에 링크가 없는지(아직 없는 폴더는 괜찮음)
async function noLinks(base, dir) {
  let at = base;
  for (const part of ['', ...relative(base, dir).split('/')]) {
    at = join(at, part);
    const st = await lstat(at).catch(() => null);
    if (!st) return true;
    if (!st.isDirectory()) return false;
  }
  return true;
}

// 디스크의 파일을 개체로 넣어요. → { oid, size, exec }, 또는 그대로 담을 것(빈 파일·이미 포인터인 글: git-lfs clean 도 바꾸지 않음)이면 null
async function keepObject(root, name, { objects, dir, clone }) {
  const file = join(root, name);
  if (!(await plainParents(root, name))) throw changedError();
  const st = await lstat(file, { bigint: true });
  if (!st.isFile()) throw changedError();
  const size = Number(st.size);
  if (!size || (size < POINTER_MAX && LIKE.test(await readFile(file, 'latin1')))) return null;
  const tmp = join(dir, 'object');
  await rm(tmp, { force: true });
  await copyOne(file, tmp, { size, dev: Number(st.dev) }, clone);
  const fh = await open(tmp, C.O_RDONLY | C.O_NOFOLLOW);
  let oid;
  try { oid = (await fh.stat()).isFile() ? await sha256(fh, size) : ''; } finally { await fh.close(); }
  const now = await lstat(file, { bigint: true }).catch(() => null);
  if (!oid || !now?.isFile() || now.ino !== st.ino || sigOf(now) !== sigOf(st)) throw changedError(); // 읽는 사이 바뀜
  await chmod(tmp, 0o644);
  const object = objectIn(objects, oid);
  if (!(await noLinks(objects, dirname(object)))) throw unable();
  await mkdir(dirname(object), { recursive: true });
  await rename(tmp, object);
  remember(st, oid);
  return { oid, size, exec: !!(st.mode & 0o100n) };
}

/** 인덱스의 줄들을 고쳐요(git update-index --index-info 의 글, 모두 되거나 하나도 안 됨). 잠겨 있으면 wait(lockWait)만큼 기다려요. */
export async function writeIndex(at, rows, wait = lockWait()) {
  for (let err = ''; ;) {
    if (await run(at, ['update-index', '--add', '--replace', '-z', '--index-info'], rows.join(''), (e) => { err = e; }) !== null) return;
    if (!lockedOut(err) || !(await wait())) throw Object.assign(new Error('update-index'), deniedOut(err) ? { code: 'EACCES' } : {});
  }
}

/**
 * LFS 파일 담기: 내용은 lfs/objects 에, git 에는 포인터를. 큰 내용이 git 에 들어가지 않아요. names: 디스크에 있는 보통 파일(저장소 뿌리 기준).
 * 모두 담거나 하나도 담지 않아요(개체는 남을 수 있음: git lfs prune 이 치워요). → 포인터로 바꾸지 않아 그대로 담을 이름들
 * 할 수 없으면 lfs_unable(확장 명령이 필요한 저장소·개체를 둘 곳을 믿을 수 없음), 읽는 사이 바뀌었으면 lfs_changed 로 던져요.
 * 인덱스의 기록 맞추기(settle)는 안 되어도 담은 것이에요(그 뒤의 git 이 파일을 다시 견줄 뿐). wait: 인덱스가 잠겼을 때 기다리기(lockWait).
 */
export async function stageLfs(at, { common, root, names, wait = lockWait(), clone = cloneFiles }) {
  if (!names.length) return [];
  if (!at.filters.includes('lfs') || fields(await run(at, ['config', '--list', '-z', '--name-only'])).some((k) => /^lfs\.extension\./i.test(k))) throw unable();
  const { base, objects, own, trusted } = await storage(at, common);
  const from = own ? common : base;
  if (!trusted || !(await noLinks(from, join(base, 'tmp'))) || !(await noLinks(from, objects))) throw unable();
  await mkdir(join(base, 'tmp'), { recursive: true });
  const dir = await mkdtemp(join(base, 'tmp', 'ohabout-')); // git-lfs 도 임시 파일을 여기에 써요
  try {
    const files = [], raw = [];
    for (const name of names) {
      const p = await keepObject(root, name, { objects, dir, clone }).catch((e) => { throw Object.assign(e, { names: [name] }); });
      if (p) files.push({ name, ...p }); else raw.push(name);
    }
    if (!files.length) return raw;
    for (const [i, f] of files.entries()) await writeFile(join(dir, `p${i}`), `version https://git-lfs.github.com/spec/v1\noid sha256:${f.oid}\nsize ${f.size}\n`);
    const shas = String(await run(at, ['hash-object', '-w', '--no-filters', '--stdin-paths'], files.map((_, i) => `${join(dir, `p${i}`)}\n`).join('')) || '').trim().split('\n');
    if (shas.length !== files.length || shas.some((s) => !/^[0-9a-f]{40,64}$/.test(s))) throw new Error('hash-object');
    // core.fileMode 가 꺼진 저장소는 디스크의 실행 권한 대신 이미 담긴 모드를 써요(git add 와 같게)
    const modes = String(await run(at, ['config', '--type=bool', '--get', 'core.fileMode']) || '').trim() !== 'false' ? null
      : new Map(fields(await run(at, ['ls-files', '-s', '-z'])).map((l) => /^(100\d{3}) [0-9a-f]+ \d\t([^]+)$/.exec(l)).filter(Boolean).map((m) => [m[2], m[1]]));
    const mode = (f) => (modes ? modes.get(f.name) || '100644' : f.exec ? '100755' : '100644');
    await writeIndex(at, files.map((f, i) => `${mode(f)} ${shas[i]}\t${f.name}\0`), wait);
    await settle(at, { common, root, files: files.map((f, i) => ({ ...f, sha: shas[i] })) }).catch(() => 0);
    return raw;
  } finally { await rm(dir, { recursive: true, force: true }); }
}

/**
 * LFS 파일을 뺀(git reset) 뒤 인덱스의 기록 고치기. reset 은 크기 칸을 0 으로 적어, 그 뒤 앱의 git status 가 부를 때마다 큰 파일을 통째로 읽어요(2GB 에 몇 초).
 * 빈 임시 폴더를 작업 폴더로 삼아 포인터를 꺼내게 하면 git 이 포인터의 크기를 적어, 크기만 보고 바뀐 것을 알아요. 내용도 실행 권한도 그대로인 파일은
 * settle 로 맞춰요. 실행 권한이 다르면 맞추지 않아요(update-index 가 디스크의 권한을 다시 담아요).
 */
export async function unstagedLfs(at, { common, root, gitDir, names }) {
  const pointers = await pointersOf(at, names.map((n) => `:0:${n}`));
  const files = [];
  for (const name of names) { const p = pointers.get(`:0:${name}`); if (p && await isPlainFile(root, name)) files.push({ name, ...p }); }
  if (!files.length) return;
  const dir = await mkdtemp(join(tmpdir(), 'ohabout-index-'));
  try {
    await run({ ...at, cwd: dir, pre: ['--git-dir', gitDir, '--work-tree', dir] }, ['restore', '--pathspec-from-file=-', '--pathspec-file-nul'], files.map((f) => `:(top,literal)${f.name}`).join('\0'));
  } finally { await rm(dir, { recursive: true, force: true }); }
  const now = await lfsDiff(at);
  const same = files.filter((f) => now.get(f.name)?.same);
  if (same.length) await settle(at, { common, root, files: same });
}

/**
 * 되돌릴 이름들 가운데 rev 에 포인터가 있는 LFS 파일과 받아 둔 개체 → { files, bare(원본이 없지만 채워진 적도 없어 포인터로 되돌릴 이름들),
 * missing(받아 둔 원본이 없거나 포인터를 읽을 수 없는 이름들) }. 아무것도 바꾸지 않아요. 디스크의 내용이 이미 원본이면(실행 권한만 바뀜) 그것을 써요.
 * at.cwd 가 뿌리. gitDir: 앱의 작업 공간의 git 폴더(아니면 '').
 */
export async function planLfs(at, { common, rev, names, gitDir = '' }) {
  const pointers = await pointersIn(at, rev, names);
  const { objects } = await storage(at, common);
  const files = [], missing = [];
  for (const [name, p] of pointers) {
    const file = join(at.cwd, name);
    const from = async (path) => (await samePointer(path, p) ? stored(path, { name, ...p }) : null); // 깨진 원본은 없는 것과 같아요
    const f = p && (await from(objectIn(objects, p.oid)) || await from(file));
    if (f) files.push(f); else missing.push(name);
  }
  if (!missing.length || !gitDir) return { files, bare: [], missing };
  const shas = new Map();
  for (let i = 0; i < missing.length; i += ARGS_MAX) for (const row of fields(await run(at, ['ls-tree', '-z', rev, ...missing.slice(i, i + ARGS_MAX).map((n) => `:(top,literal)${n}`)]))) {
    const m = /^100\d{3} blob ([0-9a-f]+)\t([^]+)$/.exec(row);
    if (m) shas.set(m[2], m[1]);
  }
  const still = await stillPointers(at, { gitDir, shas });
  return { files, bare: missing.filter((n) => still.has(n)), missing: missing.filter((n) => !still.has(n)) };
}

/**
 * planLfs 의 파일들을 되돌려요. 먼저 모두 복제해 확인하고(하나라도 깨졌으면 그 이름들 names 와 함께 lfs_missing 으로 던지고 아무것도 바꾸지 않음), restore()(git 이 포인터를 꺼냄) 뒤에
 * 진짜 내용으로 채우고 인덱스의 기록을 맞춰요. restore() 나 한 파일이 실패해도 꺼내진 나머지는 모두 채운 뒤에 던져요(포인터로 남으면 바뀐 것으로도 보이지 않아요). near: 임시 폴더를 둘 곳(작업 폴더와 다른 디스크면 작업 폴더에).
 */
export async function restoreLfs(at, { common, root, near, files, restore, clone = cloneFiles }) {
  if (!files.length) return restore();
  const [a, b] = await Promise.all([lstat(near), lstat(root)]);
  await tempIn(a.dev === b.dev ? near : root, async (dir) => {
    const ready = await bring(files, dir, clone);
    if (ready.length < files.length) throw Object.assign(new Error('lfs'), { code: 'lfs_missing', names: files.map((f) => f.name).filter((n) => !ready.some((r) => r.name === n)) });
    let error = null;
    try { await restore(); } catch (e) { error = e; }
    let done = [];
    for (const f of ready) if (await putOne(root, f).catch(() => false)) done.push(f); else error ||= changedError();
    if (error) { // 인덱스는 되돌리지 못한 것이 있을 수 있어요: 다른 것을 담아 둔 파일은 맞추지 않아요
      const now = await pointersOf(at, done.map((f) => `:0:${f.name}`)).catch(() => new Map());
      done = done.filter((f) => now.get(`:0:${f.name}`)?.sha === f.sha);
    }
    if (done.length) await settle(at, { common, root, files: done }).catch(() => 0);
    if (error) throw error;
  });
}

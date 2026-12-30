// 작업 공간(docs/features.md "작업 공간"): 채팅방 × 담당자(나)마다 하나. 저절로 생기지 않고 [작업 공간 열기]로만 생겨요(3a-1).
//   <앱 데이터>/workspaces/<서버 주소 해시>/<사용자 번호>/room-N/
//     workspace.json  레코드(0600): 작업 공간 id·폴더·모드·worktree·브랜치·공통 git 폴더·플랫폼·플랫폼별 세션·작업 기억 진입 파일
//     journal.bin     일지(privateLog 의 기록 열쇠로 잠금, 잠글 수 없으면 이번 실행 동안 메모리에만)
//     WORK.md         작업 기억 원본(저장소 밖, workspaceMemory.mjs)
//     repo/           worktree 모드의 지속 worktree(이름 있는 브랜치 ohabout/r<방>-<슬러그>)
// - worktree 모드: 고른 폴더가 git 저장소면(새 작업 공간). direct 모드: git 이 아니거나, 옛 방에서 옮겨 온 것(세션을 끊지 않게, 6절).
// - 3일 정리(taskWorktree.mjs ORPHAN_MS)는 task-worktrees 폴더만 봐요. 여기 worktree 는 [작업 공간 닫기]·방 정리로만 지워요.
// - 경로·브랜치 이름에 방 이름이 들어가요: 셸을 거치지 않고(execFile 인자 배열), 슬러그는 [a-z0-9-] 로만, 방 번호·사용자 번호는 숫자만 받아요.
// - 사용자 저장소 설정(core.*·extensions)은 바꾸지 않아요. 원래 체크아웃은 건드리지 않고(worktree add 는 .git/worktrees 기록만 더함), 닫을 때 만든 것을 치워요.
// - git 은 모두 workspaceGit.mjs 를 거쳐요(작업 폴더 안의 .git 을 믿지 않음, 명령을 실행시키는 설정 끄기).
// - 열기·닫기·방 정리는 방마다 잠가요(busy): 같은 방을 두 번 만들거나 닫지 않고, 닫기를 확인하는 동안 차례가 시작되지 않게.
// Electron 을 쓰지 않아요(시험: test/workspace.test.mjs).
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { lstat, readFile, readdir, readlink } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { addNamedWorktree, BRANCH_RE, git as gitDefault } from './taskWorktree.mjs';
import { lfsDiff, lfsFiles, readyFiles } from './lfsFiles.mjs';
import { adminDir, commonDir, folderGit, linkedAdmin, movedFrom, repoGit, worktreeAt, worktreeGit } from './workspaceGit.mjs';
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';
import { tellFreed } from './freed.mjs';
import { readKept } from './readKept.mjs';
import { kept as keptSave } from './keptSave.mjs';
import * as appLog from './appLog.mjs';

export const WORKSPACE_STATES = ['idle', 'working', 'waiting'];
const FILE = 'workspace.json';
const JOURNAL = 'journal.bin';
const JOURNAL_MAX = 500; // 일지 항목 수 상한(오래된 것부터 뺌)
const GIT_SHORT_MS = 20e3; // 상태·브랜치 확인 같은 짧은 git 명령의 시간 제한
const GIT_LONG_MS = 120e3; // worktree 만들기·지우기
const ID_RE = /^[0-9a-f]{16}$/;
// git status --porcelain=v1 -z → 바뀐 파일 이름들. 빈칸이 든 이름도 따옴표 없이 그대로예요. 이름 바꿈("R  새\0옛\0")은 새 이름만. git() 이 앞 공백을 잘라 첫 줄은 표시가 한 글자일 수 있어요.
// same: 내용이 그대로인 LFS 파일들. 담은 것 없이 작업 폴더만 바뀌었다는 줄(" M")이면 빼요.
const EDITED_RE = /^ ?M$/;
export function statusNames(out, same = new Set()) {
  const names = [], rows = out.split('\0').filter(Boolean);
  for (let i = 0; i < rows.length; i += 1) {
    const [, mark = '', name = rows[i]] = /^([ MADRCTU?!]{1,2}) ([^]*)$/.exec(rows[i]) || [];
    if (!EDITED_RE.test(mark) || !same.has(name)) names.push(name);
    if (/[RC]/.test(mark)) i += 1;
  }
  return names;
}
const PLAIN_NAMES = ['-c', 'core.quotePath=false']; // 한글 파일 이름이 \355 같은 글자로 나오지 않게
const PRINT_MAX = 5000; // 지우기 전 견주기에서 크기·고친 때까지 보는 파일 수
const TREE_MAX = 20000; // 하위 모듈·안쪽 저장소가 바뀌었는지 볼 때 보는 파일 수
const BLOB_MAX = 50 * 1024 * 1024; // 숨긴 파일의 내용을 견줄 때 읽는 크기(넘으면 바뀐 것으로 봐요)
const MOVED_RE = /(?:^|\t)checkout: moving from ([0-9a-f]{40,64}) to /gm; // reflog: 분리된 HEAD 의 커밋에서 다른 곳으로 옮김(브랜치에서 옮기면 커밋 번호 대신 브랜치 이름이 적혀요)
const TIPS_MAX = 200; // 브랜치에 없는 커밋을 찾을 때 보는 자리 수
const MIDWAY = ['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'sequencer']; // 관리 폴더에 있으면 병합·리베이스 같은 일이 끝나지 않은 것

/** 폴더가 바뀌었는지 볼 표시: 파일 수·크기 합·가장 늦게 고친 때(링크는 따라가지 않음). */
async function treeMark(root) {
  let n = 0, bytes = 0, last = 0;
  const stack = [root];
  while (stack.length && n < TREE_MAX) {
    const dir = stack.pop();
    for (const name of await readdir(dir).catch(() => [])) {
      const st = await lstat(join(dir, name)).catch(() => null);
      if (!st) continue;
      n += 1;
      last = Math.max(last, st.mtimeMs);
      if (st.isDirectory()) stack.push(join(dir, name)); else bytes += st.size;
      if (n % SIZE_CHUNK === 0) await new Promise((r) => setImmediate(r));
    }
  }
  return `${n}:${bytes}:${last}`;
}

/** names 가운데 디스크에 있는 것만(드문드문 꺼낸 저장소에서 꺼내지 않은 파일을 뺌). 볼 수 없는 것은 있는 것으로 봐요. */
async function onDisk(root, names) {
  const out = [];
  for (let i = 0; i < names.length; i += SIZE_CHUNK) {
    const part = names.slice(i, i + SIZE_CHUNK);
    const there = await Promise.all(part.map((n) => lstat(join(root, n)).then(() => true, (e) => e?.code !== 'ENOENT' && e?.code !== 'ENOTDIR')));
    out.push(...part.filter((_, k) => there[k]));
  }
  return out;
}

/** 관리 폴더에 git 이 적어 둔 커밋 번호 하나(없거나 다른 모양이면 ''). */
function readSha(file) {
  try { return /^[0-9a-f]{40,64}$/.exec(readFileSync(file, 'utf8').trim())?.[0] || ''; } catch (e) { if (e?.code === 'ENOENT') return ''; throw e; }
}

/** 파일이 git 에 적힌 내용(blob)과 같은지. 필터를 돌리지 않아 줄 끝을 바꿔 꺼내는 저장소에서는 바뀐 것으로 볼 수 있어요(남기는 쪽). 없는 파일은 같은 것으로 봐요. */
export async function sameBlob(file, sha) {
  const st = await lstat(file).catch(() => null);
  if (!st) return true;
  if (!st.isSymbolicLink() && (!st.isFile() || st.size > BLOB_MAX)) return false;
  const body = st.isSymbolicLink() ? Buffer.from(await readlink(file)) : await readFile(file);
  return createHash(sha.length === 64 ? 'sha256' : 'sha1').update(`blob ${body.length}\0`).update(body).digest('hex') === sha;
}
const SIZE_KEEP_MS = 30e3; // 센 크기를 다시 세지 않고 쓰는 시간
const SIZE_CHUNK = 400; // 이만큼 보고 나면 이벤트 루프에 한 번 넘겨요
const sizeKey = (rec) => `${rec.home}|${rec.id || ''}|${rec.createdAt || ''}`;

/**
 * 폴더 크기를 나눠 세요(링크는 따라가지 않음, limit 항목을 넘으면 멈추고 more). 메인 프로세스를 막지 않게 SIZE_CHUNK 마다 setImmediate 로 쉬어요.
 * → Promise<{ bytes, more? }>
 */
export async function countBytes(root, { limit = 200000, chunk = SIZE_CHUNK } = {}) {
  let bytes = 0, seen = 0, more = false, step = 0;
  const stack = [root];
  while (stack.length && !more) {
    const dir = stack.pop();
    let names;
    try { names = await readdir(dir); } catch { continue; }
    for (const n of names) {
      if (seen++ > limit) { more = true; break; }
      const p = join(dir, n);
      let st;
      try { st = await lstat(p); } catch { continue; }
      if (st.isDirectory()) stack.push(p); else bytes += st.size;
      if (++step % chunk === 0) await new Promise((r) => setImmediate(r));
    }
  }
  return { bytes, ...(more ? { more: true } : {}) };
}

const posInt = (v) => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : 0; };
// 견주기 목록의 한 줄에서 이름만(파일은 "이름\0크기:고친 때" 꼴)
const lossName = (x) => x.split('\0')[0];
// 확인받은 목록(seen)에 없던 것(줄어든 것은 다시 묻지 않아요). asked: 한 번 다시 물은 이름들. 그 파일이 또 바뀌어도 이름만 견줘요(계속 쓰이는 기록 파일이 있어도 끝낼 수 있게).
function newLoss(seen, now, asked = new Set()) {
  const had = new Set(seen), names = new Set(seen.map(lossName));
  return now.filter((x) => !had.has(x) && !(asked.has(lossName(x)) && names.has(lossName(x))));
}
// 진입 파일을 치운 뒤 레코드에 적을 작업 기억
const noEntries = (memory, rec) => {
  const { left, ...m } = (memory && typeof memory === 'object' && Object.keys(memory).length ? memory : rec.memory) || {};
  return { ...m, entries: left || {}, hidden: left ? m.hidden : [] }; // left: 이번에 읽지 못해 치우지 못한 진입 파일(workspaceMemory.remove)
};
const friendly = (message, code) => Object.assign(new Error(message), { friendly: true, ...(code ? { code } : {}) });

/** 방 이름에서 브랜치 슬러그: 영문 소문자·숫자·하이픈만, 30자까지. 남는 것이 없으면(한글 이름 등) 'work'. */
export function branchSlug(title) {
  const s = String(title ?? '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).replace(/-+$/g, '');
  return s || 'work';
}

/** 브랜치 이름 ohabout/r<방>-<슬러그>(n>1 이면 -n 을 붙여 겹치지 않게). */
export function branchName(roomId, title, n = 1) {
  const room = posInt(roomId);
  if (!room) throw localError(t('main.ipcGuard.channelDirectMessageNumber'));
  const base = `ohabout/r${room}-${branchSlug(title)}`;
  return n > 1 ? `${base.slice(0, 50)}-${n}` : base;
}

/** 작업 공간 폴더(순수). 서버 주소는 해시로만, 사용자·방 번호는 숫자만 받아요. */
export function workspaceDir(root, server, userId, roomId) {
  const user = posInt(userId), room = posInt(roomId);
  if (!root || !server || !user || !room) throw localError(t('main.workspace.couldntDecideWherePut'));
  return join(root, createHash('sha1').update(String(server)).digest('hex').slice(0, 10), String(user), `room-${room}`);
}

// 파일을 옆에 다 쓴 뒤 이름을 바꿔요(반쯤 쓴 파일이 남지 않게). 이름 바꾸기는 그 자리의 링크를 따라가지 않고 링크 자체를 바꿔요.
function writeAtomic(file, data) {
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  const fd = openSync(tmp, 'wx', 0o600);
  try {
    try { writeFileSync(fd, data); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(tmp, file);
  } catch (e) {
    try { rmSync(tmp, { force: true }); } catch {} // 디스크가 가득 차 다시 적을 때마다 반쯤 쓴 것이 쌓이지 않게
    throw e;
  }
}

/** 이미 있는 작업 공간의 파일을 적어요. 디스크가 가득 차 못 적으면 들고 이어 가며 다시 적고(keptSave.mjs), 그사이 닫혀 폴더가 없으면 적지 않아요. value: 그동안 읽을 것 */
const keepFile = (file, data, value) => keptSave.keep(file, () => { if (existsSync(dirname(file))) writeAtomic(file, data); }, { value });

const realOr = (p) => { try { return realpathSync.native(p); } catch { return resolve(p); } };
const inside = (base, p) => { const r = relative(base, p); return r === '' || (!!r && !r.startsWith('..') && !isAbsolute(r)); };
const plainDir = (p) => { try { const s = lstatSync(p); return s.isDirectory() && !s.isSymbolicLink(); } catch { return false; } };

/** 레코드 모양을 맞춰요(손상·바꿔 끼운 파일에서 이상한 값을 쓰지 않게). 틀리면 null. */
export function cleanRecord(raw, roomId) {
  if (!raw || typeof raw !== 'object' || posInt(raw.roomId) !== posInt(roomId)) return null;
  const mode = raw.mode === 'worktree' ? 'worktree' : raw.mode === 'direct' ? 'direct' : '';
  if (!mode || typeof raw.folder !== 'string' || !isAbsolute(raw.folder) || typeof raw.cwd !== 'string' || !isAbsolute(raw.cwd)) return null;
  if (mode === 'worktree' && (typeof raw.dir !== 'string' || !isAbsolute(raw.dir) || !BRANCH_RE.test(String(raw.branch || '')) || typeof raw.top !== 'string' || !isAbsolute(raw.top))) return null;
  for (const k of ['common', 'gitdir']) if (raw[k] !== undefined && (typeof raw[k] !== 'string' || !isAbsolute(raw[k]))) return null;
  const sessions = {};
  for (const [ai, s] of Object.entries(raw.sessions && typeof raw.sessions === 'object' ? raw.sessions : {})) {
    if (!/^[a-z][a-z0-9-]{0,39}$/.test(ai) || !s || typeof s !== 'object') continue;
    sessions[ai] = { ...s };
  }
  return { ...raw, roomId: posInt(roomId), id: ID_RE.test(String(raw.id || '')) ? raw.id : '', mode, sessions, memory: raw.memory && typeof raw.memory === 'object' ? raw.memory : {} };
}

export class Workspaces {
  /**
   * @param {object} o
   * @param {() => string} o.root 앱 데이터의 workspaces 폴더
   * @param {() => string} o.server 지금 서버 범위(store.scopeBase)
   * @param {() => number} o.userId 지금 사용자 번호(로그아웃이면 0)
   * @param {(roomId, kind, bytes) => Buffer|null} [o.seal] 일지 잠그기(privateLog.sealLocal). 없거나 null 이면 메모리에만
   * @param {(roomId, kind, blob) => Buffer|null} [o.open] 일지 풀기
   * @param {(roomId, record|null, why) => void} [o.onChange] 바뀌면(서버 동기화·화면 알림)
   * @param {() => Promise} [o.beforeOpen] git 저장소에 작업 폴더를 만들기 바로 전(앞사람의 옮긴 작업 폴더를 먼저 알림)
   */
  constructor({ root, server, userId, gitRun = gitDefault, seal = () => null, open = () => null, now = () => Date.now(), onChange = () => {}, onSized = () => {}, beforeOpen = async () => {}, env, openWaitMs = 10_000 } = {}) {
    this.rootFn = root;
    this.serverFn = server;
    this.userFn = userId;
    this.git = gitRun;
    this.seal = seal;
    this.openBlob = open;
    this.now = now;
    this.onChange = onChange;
    this.onSized = onSized; // 크기를 다 셌을 때(화면이 ws:info 를 다시 읽게)
    this.sizes = new Map(); // 방 번호 → { key, at, value, pending }: 잠시 보관한 크기(key: 그 작업 공간, 닫고 다시 열면 다름)
    this.beforeOpen = beforeOpen;
    this.env = env;
    this.openWaitMs = openWaitMs; // [열기]가 앞의 열기·닫기를 기다리는 시간
    this.turns = new Map(); // 공통 git 폴더 → 마지막 차례(turn)
    this.memJournal = new Map(); // 잠글 수 없을 때의 일지(방 번호 → 항목들)
    this.onFree = () => {}; // 잠금이 풀리면(조정부가 바쁨이 풀렸다고 알림, orchestrator.busyFreed)
    this.busy = tellFreed(new Set(), (room) => this.onFree(room)); // 열기·닫기·정리 중인 방(같은 방을 두 번 만들거나 닫지 않게, 닫기를 확인하는 동안 차례가 시작되지 않게)
  }

  /** 같은 저장소의 worktree 를 더하고 지우고 다시 잇는 일은 차례로(연결을 본 뒤 고치기 전에 다른 일이 그 이름을 받지 않게). 앞의 일이 끝나면 → 차례를 넘기는 함수 */
  async turn(common) {
    const key = realOr(common), before = this.turns.get(key);
    let next;
    const mine = new Promise((done) => { next = done; });
    this.turns.set(key, mine);
    await before;
    return () => { if (this.turns.get(key) === mine) this.turns.delete(key); next(); };
  }

  gitOpts(timeout = GIT_SHORT_MS) {
    const env = typeof this.env === 'function' ? this.env() : this.env;
    return { timeout, ...(env ? { env } : {}) };
  }

  /** 이 계정의 그 방 작업 공간 폴더. 로그인 전이면 ''. */
  dirOf(roomId) {
    try { return workspaceDir(this.rootFn(), this.serverFn(), this.userFn(), roomId); } catch { return ''; }
  }

  /**
   * 레코드 읽기: 'none'(작업 공간 없음: 레코드도 폴더도 없음) · 'ok' · 'bad'(레코드를 읽지 못함, 또는 레코드 없이 폴더만 남음).
   * 'bad' 는 열기를 거절하고(지우지 않음) 설정의 남은 작업 폴더 목록에서 다뤄요. 파일이 링크·폴더면 읽지 않아요.
   */
  read(roomId) {
    const home = this.dirOf(roomId);
    if (!home) return { state: 'none', home: '' };
    const file = join(home, FILE);
    let st = null;
    try { st = lstatSync(file); } catch (e) { st = e?.code === 'ENOENT' ? null : false; }
    if (st === null) {
      let names = [];
      try { names = readdirSync(home); } catch (e) { if (e?.code === 'ENOENT') return { state: 'none', home }; return { state: 'bad', home, why: 'read' }; }
      return names.length ? { state: 'bad', home, why: 'half' } : { state: 'none', home, empty: true };
    }
    if (!st || !st.isFile()) return { state: 'bad', home, why: 'file' };
    try {
      const rec = cleanRecord(JSON.parse(keptSave.value(file) ?? readFileSync(file, 'utf8')), roomId);
      return rec ? { state: 'ok', home, rec: { ...rec, home } } : { state: 'bad', home, why: 'shape' };
    } catch { return { state: 'bad', home, why: 'read' }; }
  }

  /** 레코드(없거나 읽지 못하면 null). */
  get(roomId) { return this.read(roomId).rec || null; }

  has(roomId) { return !!this.get(roomId); }

  /** 열기·닫기·정리 중인지(그동안 그 방의 작업 공간 차례를 시작하지 않아요). */
  isBusy(roomId) { return this.busy.has(posInt(roomId)); }

  /** 확인 창을 띄우는 동안 그 방을 잠가요(닫기와 같은 잠금). → 푸는 함수(여러 번 불러도 한 번) */
  hold(roomId) {
    const room = posInt(roomId);
    if (this.busy.has(room)) throw friendly(t('main.workspace.workAreaBeingPrepared'), 'ws_busy');
    this.busy.add(room);
    let done = false;
    return () => { if (!done) { done = true; this.busy.delete(room); } };
  }

  /** 레코드에 patch 를 더해 저장해요(home 은 저장하지 않음). → 새 레코드 */
  save(roomId, patch, why = 'save') {
    const cur = this.get(roomId);
    if (!cur) return null;
    const { home, ...rest } = { ...cur, ...patch };
    const text = JSON.stringify(rest, null, 2);
    keepFile(join(home, FILE), text, text);
    const next = { ...rest, home };
    try { this.onChange(posInt(roomId), next, why); } catch {}
    return next;
  }

  /** 이 계정의 작업 공간 폴더가 있는 방 번호들(읽지 못하는 것 포함). */
  roomDirs() {
    const any = this.dirOf(1);
    if (!any) return [];
    try {
      return readdirSync(resolve(any, '..')).map((n) => /^room-(\d{1,15})$/.exec(n)).filter(Boolean).map((m) => Number(m[1])).filter(posInt);
    } catch { return []; }
  }

  /** 이 계정의 작업 공간이 있는 방 번호들. */
  rooms() { return this.roomDirs().filter((id) => this.has(id)); }

  /**
   * [작업 공간 열기]: 레코드와 폴더를 만들어요. 이미 있으면 그대로 돌려줘요(두 번 만들지 않음).
   * folder: 이 방의 참고 폴더(절대 경로, 있는 폴더). platform: 처음 플랫폼(봇의 방 플랫폼).
   * migrate: 옛 방 세션 { <플랫폼>: { id, access, systemSent, name } } 을 옮겨 이어 가요(direct 모드, 옛 칸은 부른 쪽이 그대로 둠). 하나 이상일 때만 옮겨요.
   * 레코드를 읽지 못하거나 레코드 없이 폴더만 남아 있으면 지우지 않고 거절해요(code ws_leftover, 설정의 남은 작업 폴더에서 정리).
   * 만들다 실패하면 이번에 만든 것(worktree·브랜치·폴더)만 되돌려요.
   */
  async open(roomId, { folder, platform, title = '', migrate = null, existingSession = false, collaborationStart } = {}) {
    const room = posInt(roomId);
    if (!room) throw localError(t('main.ipcGuard.channelDirectMessageNumber'));
    // 같은 방을 열거나 닫는 중이면 다시 누르게 하지 않고, 끝나기를 기다려 이어서 열어요(방금 열렸으면 그것을 돌려줌).
    for (const until = Date.now() + this.openWaitMs; this.busy.has(room);) {
      if (Date.now() >= until) throw friendly(t('main.workspace.workAreaBeingPrepared'), 'ws_busy');
      await new Promise((go) => setTimeout(go, 50));
    }
    const cur = this.read(room);
    if (cur.state === 'ok') return cur.rec;
    if (cur.state === 'bad') throw friendly(t('main.workspace.couldntReadWorkArea'), 'ws_leftover');
    const home = cur.home;
    if (!home) throw localError(t('main.workspace.signOpenWorkArea'));
    if (typeof folder !== 'string' || !isAbsolute(folder)) throw localError(t('main.workspace.chooseWorkAreaFolder'));
    let real;
    try { real = realpathSync.native(folder); } catch { throw localError(t('main.workspace.couldntFindWorkArea')); }
    if (!statSync(real).isDirectory()) throw localError(t('main.workspace.workAreaFolderIsnt'));
    // 앱의 작업 공간 폴더 안을 고르면(다른 방의 worktree 등) 받지 않아요(작업 공간 안에 작업 공간이 생기지 않게).
    const appRoot = realOr(this.rootFn());
    if (inside(appRoot, real)) throw localError(t('main.workspace.cantChooseFolderInside'));
    const sessions = {};
    if (migrate && typeof migrate === 'object') for (const [ai, s] of Object.entries(migrate)) if (/^[a-z][a-z0-9-]{0,39}$/.test(ai) && s?.id) sessions[ai] = { ...s, migrated: true };
    const carry = Object.keys(sessions).length > 0;
    this.busy.add(room);
    const made = { home: false, worktree: null, branch: '' }; // 되돌릴 것(이번에 만든 것만)
    let pass = () => {}; // 이 저장소의 차례를 넘김(실패하면 되돌린 뒤에)
    try {
      if (cur.empty) rmdirSync(home);
      mkdirSync(join(home, '..'), { recursive: true, mode: 0o700 });
      mkdirSync(home, { mode: 0o700 });
      made.home = true;
      const at = new Date(this.now()).toISOString();
      const base = { roomId: room, id: randomBytes(8).toString('hex'), folder: real, platform: String(platform || ''), sessions: {}, memory: {}, ...(collaborationStart ? { collaborationStart } : {}), createdAt: at, usedAt: at, state: 'idle' };
      let rec;
      const top = carry || existingSession ? '' : await folderGit(this.git, real, ['rev-parse', '--show-toplevel'], this.gitOpts()).catch(() => '');
      if (top) {
        const realTop = realOr(top);
        const common = realOr(resolve(realTop, await folderGit(this.git, realTop, ['rev-parse', '--git-common-dir'], this.gitOpts())));
        if (!plainDir(common)) throw localError(t('main.workspace.couldntFindGitFolder'));
        await this.beforeOpen();
        pass = await this.turn(common);
        const dir = join(home, 'repo');
        const repo = { top: realTop, common };
        let branch = '';
        for (let n = 1; n <= 20 && !branch; n += 1) {
          const name = branchName(room, title, n);
          const taken = await repoGit(this.git, repo, ['show-ref', '--verify', '--quiet', `refs/heads/${name}`], this.gitOpts()).then(() => true, () => false);
          if (!taken) branch = name;
        }
        if (!branch) throw localError(t('main.workspace.couldntDecideWorkArea'));
        made.worktree = { ...repo, dir };
        made.branch = branch;
        // 시작 커밋은 고른 체크아웃의 HEAD(그 체크아웃이 다른 worktree 여도), 만들기는 공통 git 폴더로.
        const baseRev = await addNamedWorktree((args, o) => (args[0] === 'rev-parse' ? folderGit(this.git, realTop, args, o) : repoGit(this.git, repo, args, o)), { top: realTop, dir, branch, opts: () => this.gitOpts(GIT_LONG_MS) });
        const since = Date.now();
        const sub = relative(realTop, real);
        const cwd = sub && inside(realTop, real) ? join(dir, sub) : dir;
        rec = { ...base, mode: 'worktree', top: realTop, common, dir, branch, base: baseRev, cwd };
        const gitdir = linkedAdmin(rec);
        if (!gitdir) throw localError(t('main.workspace.couldntCheckGitLink'));
        rec.gitdir = gitdir;
        // 꺼낼 때 필터를 꺼서 LFS 파일은 포인터예요. 받아 둔 것만 진짜 내용으로 채워요. 안 되어도 작업 공간은 열어요.
        await worktreeAt(this.git, rec, this.gitOpts()).then((own) => readyFiles({ ...own, timeout: GIT_LONG_MS }, { common, since })).catch(() => {});
      } else {
        rec = { ...base, mode: 'direct', cwd: real };
        if (carry) { rec.sessions = sessions; rec.migrated = at; }
      }
      keptSave.now(join(home, FILE), () => writeAtomic(join(home, FILE), JSON.stringify(rec, null, 2)));
      const out = { ...rec, home };
      this.journal(room, { kind: 'note', platform: rec.platform, summary: carry ? t('main.workspace.continuedWorkAreaEarlier') : rec.mode === 'worktree' ? t('main.workspace.openedWorkAreaBranch', { branch: rec.branch }) : t('main.workspace.openedWorkAreaFolder') });
      try { this.onChange(room, out, 'open'); } catch {}
      return out;
    } catch (e) {
      await this.undoOpen(home, made).catch(() => {});
      throw e;
    } finally {
      pass();
      this.busy.delete(room);
    }
  }

  /** 작업 폴더를 rec.dir 로 옮겼음(번호가 같은 앞사람의 것을 떼어 냄, seatOwners.mjs): 원래 저장소가 새 자리를 알게 해요. 그 연결이 아직 옛 자리(rec.from)의 것일 때만 하고, 아니면 그대로 둬요. 하지 않으면 다음 worktree prune 이 연결을 지워 올려 둔 변경을 볼 수 없어요. */
  async relink(rec) {
    const pass = await this.turn(commonDir(rec) || rec.common || rec.top);
    try { if (movedFrom(rec)) await repoGit(this.git, rec, ['worktree', 'repair', rec.dir], this.gitOpts()); } finally { pass(); }
  }

  // 열다 실패: 이번에 만든 worktree·브랜치·폴더만 되돌려요(브랜치는 새 커밋이 없을 때만 지워짐: -d 가 아니라 만든 직후라 -D 여도 잃는 것 없음).
  async undoOpen(home, made) {
    if (made.worktree) {
      const w = made.worktree;
      if (plainDir(w.dir)) await repoGit(this.git, w, ['worktree', 'remove', '--force', w.dir], this.gitOpts(GIT_LONG_MS)).catch(() => {});
      if (existsSync(w.dir) && inside(realOr(home), realOr(w.dir))) rmSync(w.dir, { recursive: true, force: true });
      await repoGit(this.git, w, ['worktree', 'prune'], this.gitOpts()).catch(() => {});
      if (made.branch && BRANCH_RE.test(made.branch)) await repoGit(this.git, w, ['branch', '-D', '--', made.branch], this.gitOpts()).catch(() => {});
    }
    if (made.home && inside(realOr(this.rootFn()), realOr(home))) rmSync(home, { recursive: true, force: true });
  }

  /**
   * 닫기 전에 볼 것: 커밋하지 않은 변경 수(dirty)·파일, git 이 무시하는 파일(ignored, 작업 폴더와 함께 지워짐), 이 브랜치에만 있는 커밋 수(ahead),
   * 어느 브랜치에도 없는 커밋 수(loose, strays)와 그것을 남길 브랜치 이름들(looseBranches), 끝나지 않은 병합·리베이스(midway).
   * direct 모드는 사용자 폴더를 지우지 않아 0. git 이 답하지 못하면 unknown: true, 작업 폴더의 git 연결이 바뀌었으면 linkChanged: true(git 을 부르지 않음).
   * skip-worktree·assume-unchanged 로 숨겨 git status 에 나오지 않는 변경도 파일 내용을 견줘 dirty 로 세요.
   * 하위 모듈 안은 들여다보지 않아요(들어가면 하위 모듈의 .git 이 가리키는 config 로 git 이 하나 더 떠요, workspaceGit.mjs). 내용이 있는 하위 모듈은
   * submodules 로 알려요(그 안의 변경은 확인하지 못함: 닫기 창에 적고, 방 정리는 지우지 않고 남겨요).
   */
  async closeCheck(roomId, rec = this.get(roomId)) { return rec ? (await this.closeState(rec)).check : null; }

  /**
   * closeCheck 의 몸통. print: 지우면 잃는 것의 목록. 확인받은 뒤 지우기 바로 전에 다시 재서, 확인받은 목록에 없던 것이 생겼으면(newLoss) 다시 물어요.
   * 바뀐 파일은 이름·크기·고친 때로, 무시하는 파일은 이름만 견줘요(개발 서버의 기록 파일처럼 늘 바뀌는 것이 있어도 끝낼 수 있게).
   * 작업 브랜치의 커밋은 그 브랜치에 남으니 넣지 않아요. ahead: 그 수(확인하지 못하면 -1). sure: 브랜치에 없는 커밋을 확인했는지.
   */
  async closeState(rec) {
    const base = { mode: rec.mode, folder: rec.folder, dirty: 0, files: [], ignored: 0, ignoredNames: [], ahead: 0, branch: rec.branch || '' };
    if (rec.mode !== 'worktree') return { check: base, print: [], ahead: 0, sure: true };
    let unknown = false, linkChanged = false;
    const fail = (e) => { unknown = true; if (e?.code === 'git_link_changed') linkChanged = true; return ''; };
    const commits = async () => {
      const [ahead, stray] = await Promise.all([this.aheadOf(rec).catch(() => { unknown = true; return -1; }), this.strays(rec).catch(() => { unknown = true; return null; })]);
      const looseBranches = stray?.tips.length ? await this.spareBranches(rec, stray.tips.length).catch(() => { unknown = true; return []; }) : [];
      return { ahead, sure: !!stray, midway: !!stray?.stashes.length, print: (stray?.tips || []).map((sha) => `loose:${sha}`), check: { ahead: Math.max(ahead, 0), ...(stray?.n ? { loose: stray.n, looseBranches } : {}) } };
    };
    const admin = adminDir(rec);
    const midwayNow = (c) => c.midway || MIDWAY.some((n) => admin && existsSync(join(admin, n)));
    if (!existsSync(rec.dir)) {
      if (!commonDir(rec)) return { check: { ...base, missing: true }, print: [], ahead: -1, sure: true }; // 원래 저장소도 없음: 잃을 것이 없어요
      const c = await commits();
      const midway = midwayNow(c);
      return { check: { ...base, missing: true, ...c.check, ...(midway ? { midway } : {}), ...(unknown ? { unknown } : {}) }, print: [...c.print, ...(midway ? ['midway'] : []), ...(unknown ? ['unknown'] : [])], ahead: c.ahead, sure: c.sure };
    }
    const kept = commits(); // 견주기와 지우기 사이가 짧게 함께 물어요
    const read = (args) => (linkChanged ? '' : worktreeGit(this.git, rec, [...PLAIN_NAMES, ...args], this.gitOpts()).catch(fail));
    const status = await read(['status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=all']);
    const ignoredOut = await read(['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory']);
    // ohabout 이 만든 작업 기억 진입 파일(exclude 로 숨김)은 닫을 때 ohabout 이 치우는 것이라 세지 않아요.
    const ours = new Set([...(Array.isArray(rec.memory?.hidden) ? rec.memory.hidden : []), ...Object.values(rec.memory?.entries || {}).map((x) => (x?.path ? relative(rec.dir, x.path).split(sep).join('/') : ''))].filter(Boolean));
    for (const x of Object.values(rec.memory?.entries || {})) for (const d of Array.isArray(x?.made) ? x.made : []) ours.add(`${relative(rec.dir, d).split(sep).join('/')}/`); // 진입 파일을 위해 만든 폴더(.kiro/ 등)
    const ignored = ignoredOut.split('\0').filter((n) => n && !ours.has(n));
    const index = (await read(['ls-files', '--stage', '-z'])).split('\0').map((l) => /^(\d+) ([0-9a-f]+) \d\t([^]+)$/.exec(l)).filter(Boolean).map(([, mode, sha, name]) => ({ mode, sha, name }));
    const submodules = index.filter((x) => x.mode === '160000').map((x) => x.name).filter((p) => {
      try { return readdirSync(join(rec.dir, p)).length > 0; } catch { return false; }
    });
    const tags = await onDisk(rec.dir, (await read(['ls-files', '-v', '-z'])).split('\0').map((l) => /^([Sa-z]) ([^]+)$/.exec(l)?.[2]).filter(Boolean)); // S: skip-worktree, 소문자: assume-unchanged
    const veiled = new Set(tags.slice(0, PRINT_MAX));
    if (tags.length > PRINT_MAX) unknown = true;
    // LFS 파일은 git 이 바뀌었다고 해도 내용을 한 번 더 견줘요. 확인하지 못하면 바뀐 것으로 봐요(남기는 쪽).
    const lfs = (ask) => (linkChanged ? Promise.resolve(new Map()) : worktreeAt(this.git, rec, this.gitOpts()).then((at) => (at.filters.includes('lfs') ? ask({ ...at, timeout: GIT_SHORT_MS }) : new Map())).catch(() => new Map())).then((m) => new Set([...m].filter(([, x]) => x.same).map(([name]) => name)));
    const same = /(?:^|\0) ?M /.test(status) ? await lfs(lfsDiff) : new Set();
    const files = statusNames(status, same).filter((n) => !ours.has(n));
    const hidden = [];
    for (const x of index) if (veiled.has(x.name) && x.mode !== '160000' && !(await sameBlob(join(rec.dir, x.name), x.sha).catch(() => false))) hidden.push(x);
    const still = hidden.length ? await lfs((at) => lfsFiles(at, hidden.map((x) => ({ name: x.name, object: x.sha, check: true })))) : new Set();
    files.push(...hidden.map((x) => x.name).filter((n) => !still.has(n)));
    const c = await kept;
    const midway = midwayNow(c);
    // 이미 고친 파일을 또 고쳤는지도 보게 크기와 고친 때를 함께 봐요(너무 많으면 앞의 것만).
    const print = [...c.print, ...ignored.map((n) => `ignored:${n}`), ...(midway ? ['midway'] : []), ...(unknown ? ['unknown'] : [])];
    for (const [i, name] of files.entries()) {
      const st = i < PRINT_MAX ? await lstat(join(rec.dir, name)).catch(() => null) : null;
      print.push(`file:${name}\0${!st ? 0 : name.endsWith('/') ? await treeMark(join(rec.dir, name)) : `${st.size}:${st.mtimeMs}`}`); // '/' 로 끝나는 것은 안쪽의 다른 저장소
      if (i % SIZE_CHUNK === SIZE_CHUNK - 1) await new Promise((r) => setImmediate(r));
    }
    for (const name of submodules) print.push(`sub:${name}\0${await treeMark(join(rec.dir, name))}:${admin ? await treeMark(join(admin, 'modules', name)) : ''}`);
    return { check: { ...base, dirty: files.length, files: files.slice(0, 20), ignored: ignored.length, ignoredNames: ignored.slice(0, 5), ...(submodules.length ? { submodules: submodules.slice(0, 5) } : {}), ...c.check, ...(midway ? { midway: true } : {}), ...(unknown ? { unknown: true } : {}), ...(linkChanged ? { linkChanged: true } : {}) }, print, ahead: c.ahead, sure: c.sure };
  }

  // 이 브랜치에서만 닿는 커밋 수(다른 브랜치·태그·원격에 없는 것). 지우면 잃는 커밋이에요.
  async aheadOf(rec) {
    const ref = `refs/heads/${rec.branch}`;
    // --branches 에 거는 --exclude 는 refs/heads/ 를 뺀 이름이어야 해요(붙이면 아무것도 빼지 않아 늘 0).
    const out = await repoGit(this.git, rec, ['rev-list', '--count', ref, '--not', `--exclude=${rec.branch}`, '--branches', '--tags', '--remotes'], this.gitOpts());
    return Number(out) || 0;
  }

  /**
   * 작업 폴더와 함께 사라지지만 원래 저장소에 남길 수 있는 것. → { n, tips, stashes }
   * tips·n: 어느 브랜치·태그·원격에도 없는 커밋의 끝들과 모두 몇 개인지. 지금 HEAD, 리베이스를 시작한 자리(orig-head), 분리된 HEAD 에서 커밋하고 떠난 자리(reflog)를 봐요.
   * stashes: 리베이스·병합이 끝나면 되돌리려고 git 이 치워 둔 변경(autostash). git status 에는 나오지 않아요.
   * 작업 폴더가 없어졌거나 .git 연결이 바뀌었어도 보게, 원래 저장소에서 worktrees/<이름>/ 으로 물어요.
   */
  async strays(rec) {
    const admin = adminDir(rec);
    if (!admin) {
      if (rec.gitdir && existsSync(rec.gitdir)) throw localError(t('main.workspace.couldntCheckGitLink'));
      return { n: 0, tips: [], stashes: [] }; // 관리 폴더가 이미 정리됨: 남은 것이 없어요
    }
    const ask = (args) => repoGit(this.git, rec, args, this.gitOpts());
    const at = `worktrees/${basename(admin)}`;
    const [head, merging] = await Promise.all([
      ask(['rev-parse', '--verify', '--quiet', `${at}/HEAD^{commit}`]).catch((e) => {
        const text = readFileSync(join(admin, 'HEAD'), 'utf8').trim();
        if (text.startsWith('ref: refs/heads/') && !text.endsWith('.invalid')) return ''; // 아직 커밋이 없는 새 브랜치
        throw e;
      }),
      ask(['rev-parse', '--verify', '--quiet', `${at}/MERGE_AUTOSTASH^{commit}`]).catch((e) => { if (e?.code === 1) return ''; throw e; }), // 1: 없음
    ]);
    const moves = head ? await ask(['log', '-g', '--no-show-signature', '--format=%gs', `${at}/HEAD`, '--']) : existsSync(join(admin, 'logs', 'HEAD')) ? readFileSync(join(admin, 'logs', 'HEAD'), 'utf8') : '';
    const rebasing = ['rebase-merge', 'rebase-apply'];
    const spots = [...new Set([head, ...rebasing.map((d) => readSha(join(admin, d, 'orig-head'))), ...[...moves.matchAll(MOVED_RE)].map((m) => m[1])])].filter(Boolean).slice(0, TIPS_MAX);
    const stashes = [...new Set([merging, ...rebasing.map((d) => readSha(join(admin, d, 'autostash')))])].filter(Boolean);
    // --ignore-missing: reflog 에는 있지만 이미 정리된 커밋은 건너뛰어요
    const count = async (shas) => Number(await ask(['rev-list', '--count', '--ignore-missing', ...shas, '--not', '--branches', '--tags', '--remotes'])) || 0;
    const n = spots.length ? await count(spots) : 0;
    if (!n) return { n, tips: [], stashes };
    const loose = [];
    for (const sha of spots) if (spots.length === 1 || await count([sha])) loose.push(sha);
    // 다른 끝에 이미 들어 있는 것은 빼요(브랜치 하나로 모두 남게)
    const own = loose.length > 1 ? new Set((await ask(['merge-base', '--independent', ...loose])).split('\n')) : null;
    return { n, tips: own ? loose.filter((x) => own.has(x)) : loose, stashes };
  }

  // 작업 브랜치 이름 뒤에 번호를 붙인, 지금 만들 수 있는 브랜치 이름들. 같은 이름이나 그 아래(<이름>/…)에 브랜치가 있으면 다음 번호예요(macOS 는 대소문자를 가리지 않음).
  async spareBranches(rec, count) {
    const ref = `refs/heads/${rec.branch}`;
    const had = (await repoGit(this.git, rec, ['for-each-ref', '--format=%(refname)', ref.slice(0, ref.lastIndexOf('/'))], this.gitOpts())).toLowerCase().split('\n');
    const out = [];
    for (let n = 2; out.length < count; n += 1) {
      const want = `${ref}-${n}`.toLowerCase();
      if (!had.some((x) => x === want || x.startsWith(`${want}/`))) out.push(`${rec.branch}-${n}`);
    }
    return out;
  }

  /**
   * 지우기 전에 남겨요: 브랜치에 없는 커밋은 새 브랜치로, git 이 치워 둔 변경은 원래 저장소의 stash 목록으로. 남기지 못하면 던져서 지우지 않아요.
   * sure: 바로 앞에서 확인됐는지. 그때도 확인하지 못했으면 확인 창에 이미 적었으니 그대로 지워요. → 만든 브랜치 이름들
   * stash 목록에는 git stash store 와 같은 일을 하는 update-ref 로 넣어요(git stash 는 원래 저장소가 bare 면 거절해요).
   */
  async keepStrays(rec, sure) {
    const ask = (args) => repoGit(this.git, rec, args, this.gitOpts());
    const names = [];
    try {
      const { tips, stashes } = await this.strays(rec).catch((e) => { if (sure) throw e; return { tips: [], stashes: [] }; });
      const spare = tips.length ? await this.spareBranches(rec, tips.length + 3) : []; // 목록에 없어도 막힌 이름(남은 잠금 파일 등)이면 다음 번호로
      for (const sha of tips) {
        let name;
        do {
          name = spare.shift();
          if (!name) throw new Error('no branch name left');
        } while (!(await ask(['branch', '--no-track', name, sha]).then(() => true, () => false)));
        names.push(name);
      }
      const had = stashes.length ? (await ask(['log', '-g', '--no-show-signature', '--format=%H', 'refs/stash', '--']).catch(() => '')).split('\n') : [];
      for (const sha of stashes) if (!had.includes(sha)) await ask(['update-ref', '--create-reflog', '-m', `autostash ${rec.branch}`, 'refs/stash', sha]);
    } catch { throw friendly(t('main.workspace.couldntKeepCommits'), 'ws_commits'); }
    return names;
  }

  /**
   * [작업 공간 닫기]. 늘 확인을 거쳐요: confirm(check) 가 true 를 돌려줄 때만 지워요(check 는 closeCheck 결과: 지워질 것·남을 것을 창에 적는 데 씀).
   * 확인하는 동안에도 방을 잠가 두어(busy) 같은 방 닫기·열기·차례 시작이 겹치지 않아요.
   * 편집기나 터미널이 그사이 더한 것이 있으면 지우지 않고 바뀐 내용으로 다시 물어요(작업 기억 파일을 치우고 남길 것을 남긴 뒤, 지우기 바로 전에 견줌).
   * print: 이미 확인받은 것의 목록([모두 삭제]). 그 뒤에 더 생긴 것이 있으면 묻지 않고 그대로 두고 { closed: false, changed: true }.
   * 지울 때: worktree 와 앱 폴더를 지우고, 브랜치는 이 브랜치에만 있는 커밋이 없을 때만 지워요(있으면 남기고 keptBranch 로 알림).
   * beforeRemove(rec): 작업 기억 진입 파일·exclude 묶음 치우기(workspaceMemory.remove).
   */
  async close(roomId, { print = null, confirm = null, beforeRemove = async () => {} } = {}) {
    const room = posInt(roomId);
    if (this.busy.has(room)) throw friendly(t('main.workspace.workAreaBeingPrepared2'), 'ws_busy');
    const rec = this.get(room);
    if (!rec) return { closed: false };
    this.busy.add(room);
    let memory = null; // 진입 파일을 치운 뒤의 작업 기억
    let ahead = 0; // 새 브랜치가 그 커밋까지 담아도, 창에 남는다고 말한 작업 브랜치는 남겨요
    const kept = [], asked = new Set();
    try {
      let seen = print !== null ? { print } : await this.closeState(rec);
      for (;;) {
        if (print === null && !(typeof confirm === 'function' && await confirm(seen.check))) return { closed: false, cancelled: true, ...seen.check };
        let now = await this.closeState(rec);
        let fresh = newLoss(seen.print, now.print, asked);
        ahead ||= now.ahead;
        if (!fresh.length) {
          memory ||= (await beforeRemove(rec)) || {};
          if (rec.mode === 'worktree') kept.push(...await this.keepStrays(rec, now.sure));
          now = await this.closeState(rec);
          fresh = newLoss(seen.print, now.print, asked);
        }
        if (!fresh.length) return await this.removeNow(room, rec, { ahead: ahead || now.ahead, kept });
        if (print !== null) return { closed: false, changed: true, ...now.check };
        for (const x of fresh) asked.add(lossName(x));
        seen = now;
      }
    } finally {
      if (memory && this.get(room)) this.save(room, { memory: noEntries(memory, rec) }); // 진입 파일만 치우고 끝내지 않음: 다음 차례가 다시 만들어요
      this.busy.delete(room);
    }
  }

  // 견준 바로 뒤에 지우기만 해요(확인과 남기기는 부르는 쪽이 먼저). ahead: 작업 브랜치에만 있던 커밋 수, kept: 남긴 브랜치 이름들.
  async removeNow(room, rec, { ahead: own = -1, kept = [] } = {}) {
    if (rec.mode === 'worktree' && existsSync(rec.top)) {
      const pass = await this.turn(commonDir(rec) || rec.common || rec.top);
      try {
        // 작업 폴더가 링크로 바뀌었으면 git 에 맡기지 않아요(링크를 따라가 밖을 지울 수 있음). 앱 폴더 안의 것만 아래 rmSync 로(링크는 따라가지 않음).
        if (plainDir(rec.dir)) await repoGit(this.git, rec, ['worktree', 'remove', '--force', rec.dir], this.gitOpts(GIT_LONG_MS)).catch(() => {});
        if (existsSync(rec.dir) && inside(realOr(rec.home), resolve(rec.dir))) rmSync(rec.dir, { recursive: true, force: true });
        await repoGit(this.git, rec, ['worktree', 'prune'], this.gitOpts()).catch(() => {});
        const ahead = await this.aheadOf(rec).catch(() => -1);
        if (own !== 0 || ahead !== 0 || !(await repoGit(this.git, rec, ['branch', '-D', '--', rec.branch], this.gitOpts()).then(() => true, () => false))) kept.unshift(rec.branch);
      } finally { pass(); }
    }
    // 앱 폴더(레코드·일지·작업 기억·worktree 남은 것)를 지워요. 앱 폴더 안의 것만 지우고 링크는 따라가지 않아요(rmSync).
    keptSave.drop(rec.home);
    if (inside(realOr(this.rootFn()), realOr(rec.home))) rmSync(rec.home, { recursive: true, force: true });
    this.memJournal.delete(room);
    this.sizes.delete(room); // 닫은 방의 크기 기억도 지워요(다시 열면 새로 잼)
    try { this.onChange(room, null, 'close'); } catch {}
    return { closed: true, keptBranch: kept.join(', '), mode: rec.mode };
  }

  /**
   * 방이 없어졌을 때(나감·삭제, 꺼져 있던 동안 없어진 것 포함)의 정리. 묻지 않고 지우는 것이라, 잃을 것이 하나라도 있으면 남겨요.
   * 커밋하지 않은 변경이 없으면(또는 direct 모드) 보통 닫기와 같아요(커밋 있는 브랜치는 남김).
   * 변경·무시하는 파일(.env·로컬 DB 등, ohabout 이 만든 진입 파일은 세지 않음)·브랜치에 없는 커밋·끝나지 않은 병합이 있거나 확인하지 못하면(하위 모듈 포함)
   * 작업 폴더·브랜치는 지우지 않고, 작업 기억 진입 파일·exclude 묶음만 치운 뒤 레코드에 "방 없음"(orphan)을 적어요.
   * → { closed, keptBranch } | { kept: true } | { skipped: true }
   */
  async retire(roomId, { beforeRemove = async () => {}, title = '' } = {}) {
    const room = posInt(roomId);
    if (this.busy.has(room)) return { skipped: true };
    const rec = this.get(room);
    if (!rec) return { skipped: true };
    this.busy.add(room);
    try {
      const memory = await beforeRemove(rec);
      const { check, ahead } = await this.closeState(rec); // 지우기 바로 앞에서 봐요
      const why = { dirty: check.dirty, ignored: check.ignored, ...(check.loose ? { loose: check.loose } : {}), ...(check.midway ? { midway: true } : {}), ...(check.unknown || check.submodules?.length ? { unknown: true } : {}) };
      if (rec.mode !== 'worktree' || !Object.values(why).some(Boolean)) return await this.removeNow(room, rec, { ahead });
      const at = new Date(this.now()).toISOString();
      this.save(room, { orphan: at, orphanWhy: why, ...(title ? { orphanTitle: String(title).slice(0, 100) } : {}), state: 'idle', memory: noEntries(memory, rec) }, 'orphan');
      return { kept: true, ...why };
    } finally {
      this.busy.delete(room);
    }
  }

  /**
   * 설정(Mac)의 남은 작업 폴더 목록: 방이 없어졌지만 변경이 남은 작업 공간(orphan)과 읽지 못하는 작업 공간 폴더(broken).
   * → [{ roomId, kind: 'orphan'|'broken', folder, branch, mode, path, at }]
   */
  leftovers() {
    const out = [];
    for (const id of this.roomDirs()) {
      const r = this.read(id);
      if (r.state === 'ok' && r.rec.orphan) out.push({ roomId: id, kind: 'orphan', why: r.rec.orphanWhy && typeof r.rec.orphanWhy === 'object' ? { dirty: Number(r.rec.orphanWhy.dirty) || 0, ignored: Number(r.rec.orphanWhy.ignored) || 0, ...(Number(r.rec.orphanWhy.loose) > 0 ? { loose: Number(r.rec.orphanWhy.loose) } : {}), ...(r.rec.orphanWhy.midway ? { midway: true } : {}), unknown: !!r.rec.orphanWhy.unknown } : { dirty: 0, ignored: 0, unknown: true }, title: typeof r.rec.orphanTitle === 'string' ? r.rec.orphanTitle : '', folder: r.rec.folder, branch: r.rec.branch || '', mode: r.rec.mode, path: r.rec.mode === 'worktree' ? r.rec.dir : r.home, at: String(r.rec.orphan) });
      else if (r.state === 'bad') out.push({ roomId: id, kind: 'broken', folder: '', branch: '', mode: '', path: r.home, at: '' });
    }
    return out;
  }

  /** 남은 작업 폴더의 크기(목록 줄). 링크는 따라가지 않고 많으면 멈춰요(more). 이벤트 루프를 막지 않게 나눠 세요(3a-2 C2). → Promise<{ bytes, more? }> */
  async leftoverSize(roomId, { limit = 50000 } = {}) {
    const home = this.dirOf(roomId);
    return home ? countBytes(home, { limit }) : { bytes: 0 };
  }

  /** 남은 작업 폴더의 실제 자리(Finder 에서 보기). 목록에 있는 것만. */
  leftoverPath(roomId) {
    const hit = this.leftovers().find((x) => x.roomId === posInt(roomId));
    return hit && existsSync(hit.path) ? hit.path : '';
  }

  /**
   * 남은 작업 폴더 지우기(설정의 [삭제]). confirm(check) 가 true 일 때만 지워요(읽지 못하는 폴더는 check 가 null). orphan 은 닫기와 같게(커밋 있는 브랜치는 남김).
   * print: 한꺼번에 확인받은 것의 목록([모두 삭제], close 와 같음).
   * 읽지 못하는 폴더는 앱 폴더만 지워요(그 안의 .git 이 가리키는 저장소는 믿을 수 없어 git 을 부르지 않음; 원래 저장소의 worktree 기록은 git 이 나중에 스스로 정리).
   */
  async discard(roomId, { print = null, confirm = null, beforeRemove = async () => {} } = {}) {
    const room = posInt(roomId);
    const hit = this.leftovers().find((x) => x.roomId === room);
    if (!hit) return { closed: false };
    if (hit.kind === 'orphan') return this.close(room, { print, confirm, beforeRemove });
    if (this.busy.has(room)) throw friendly(t('main.workspace.workAreaBeingPrepared2'), 'ws_busy');
    if (print === null && !(typeof confirm === 'function' && await confirm(null))) return { closed: false, cancelled: true };
    const home = this.dirOf(room);
    if (home) keptSave.drop(home);
    if (home && inside(realOr(this.rootFn()), realOr(home))) rmSync(home, { recursive: true, force: true });
    try { this.onChange(room, null, 'close'); } catch {}
    return { closed: true, keptBranch: '', mode: '' };
  }

  /**
   * 남은 작업 폴더 모두 지우기(설정의 [모두 삭제]). confirm(개수)가 true 일 때만 지우고, 묻는 동안 새로 바뀐 폴더는 지우지 않고 까닭을 남겨요. 하나가 실패해도 나머지를 지우고, 실패한 것은 이름·까닭을 모아요(3a-2 C3).
   * nameOf(x): 실패 줄에 보일 이름. → { closed, failed: [{ roomId, name, why }] }
   */
  async discardAll({ confirm = null, beforeRemove = async () => {}, nameOf = (x) => x.title || '', warn = () => {} } = {}) {
    let closed = 0;
    const failed = [];
    const list = [];
    for (const x of this.leftovers()) {
      const rec = x.kind === 'orphan' ? this.get(x.roomId) : null;
      list.push({ ...x, print: rec ? (await this.closeState(rec)).print : [] });
    }
    if (!list.length) return { closed, failed };
    if (!(typeof confirm === 'function' && await confirm(list.length))) return { closed, failed, cancelled: true };
    for (const x of list) {
      const name = String(nameOf(x) || '') || folderLabel(x.folder) || `room-${x.roomId}`;
      try {
        const r = await this.discard(x.roomId, { print: x.print, beforeRemove });
        if (r?.closed) closed += 1;
        else failed.push({ roomId: x.roomId, name, why: r?.changed ? t('main.workspace.changedWhileAsking') : '' });
      } catch (e) {
        warn(e);
        failed.push({ roomId: x.roomId, name, why: String(e?.friendly ? e.message : e?.code === 'EACCES' || e?.code === 'EPERM' ? t('main.workspace.dontHavePermissionSo') : e?.message || '').slice(0, 200) });
      }
    }
    return { closed, failed };
  }

  /**
   * 작업 공간 폴더 크기(바이트, worktree 포함, 3a-2 C2). ws:info 가 차례 끝·알림마다 부르므로 메인 프로세스에서 동기로 걷지 않아요:
   * 잠시 보관한 값을 바로 돌려주고, 없거나 오래됐으면 뒤에서 나눠 세어(countBytes) 끝나면 onSized 로 알려요.
   * 아직 센 적이 없으면 { sizing: true }(화면은 "계산 중"). 링크는 따라가지 않고 너무 많으면 멈춰요(more: true).
   */
  size(roomId) {
    const room = posInt(roomId);
    const rec = this.get(room);
    if (!rec) return { bytes: 0 };
    const hit = this.sizes.get(room);
    const same = hit?.key === sizeKey(rec);
    if (!same || (!hit.pending && this.now() - hit.at > SIZE_KEEP_MS)) this.sizeNow(room).catch(() => {});
    return same && hit.value ? { ...hit.value } : { bytes: 0, sizing: true };
  }

  /** 지금 다시 세요(같은 방을 세는 중이면 그 결과를 기다림). → Promise<{ bytes, more? }> */
  sizeNow(roomId, { limit = 200000 } = {}) {
    const room = posInt(roomId);
    const rec = this.get(room);
    if (!rec) return Promise.resolve({ bytes: 0 });
    const cur = this.sizes.get(room);
    const key = sizeKey(rec);
    if (cur?.pending && cur.key === key) return cur.pending;
    const entry = { key, at: cur?.key === key ? cur.at : 0, value: cur?.key === key ? cur.value : null, pending: null };
    entry.pending = countBytes(rec.home, { limit }).then((value) => {
      if (this.sizes.get(room) === entry) { entry.value = value; entry.at = this.now(); entry.pending = null; try { this.onSized(room); } catch {} }
      return value;
    }, (e) => { if (this.sizes.get(room) === entry) entry.pending = null; throw e; });
    this.sizes.set(room, entry);
    return entry.pending;
  }

  // ---------- 세션(플랫폼별 하나)
  session(roomId, ai) { return this.get(roomId)?.sessions?.[ai] || {}; }

  /** 그 플랫폼 세션 칸을 바꿔요(값이 undefined 면 그 칸을 지움). */
  setSession(roomId, ai, patch) {
    const rec = this.get(roomId);
    if (!rec || !/^[a-z][a-z0-9-]{0,39}$/.test(String(ai))) return null;
    const cur = { ...(rec.sessions[ai] || {}), ...patch };
    for (const k of Object.keys(cur)) if (cur[k] === undefined) delete cur[k];
    const sessions = { ...rec.sessions };
    if (Object.keys(cur).length) sessions[ai] = cur; else delete sessions[ai];
    return this.save(roomId, { sessions }, 'session');
  }

  // ---------- 일지(잠김)
  journalFile(roomId) { const d = this.dirOf(roomId); return d ? join(d, JOURNAL) : ''; }

  // 적혀 있는 일지(디스크가 가득 차 아직 적지 못한 것이 있으면 그것). null: 파일이 있는데 이번에 읽지 못했어요(그 위에 쓰면 앞의 항목을 모두 잃어요)
  savedJournal(room) {
    const file = this.journalFile(room), late = file && keptSave.value(file);
    if (late) return [...late];
    let raw = null;
    try { raw = file && lstatSync(file).isFile() ? readKept(file) : null; } catch (e) { if (e?.code !== 'ENOENT') return null; }
    try {
      const plain = raw && this.openBlob(room, 'wsjournal', raw);
      if (plain) { const list = JSON.parse(plain.toString('utf8')); if (Array.isArray(list)) return list; }
    } catch {}
    return [...(this.memJournal.get(room) || [])];
  }

  readJournal(roomId) { return this.savedJournal(posInt(roomId)) || []; }

  /** 일지에 한 줄 더해요. → 그 항목(seq 는 1부터). 적힌 일지를 읽지 못했으면 덮지 않고 null. */
  journal(roomId, item) {
    const room = posInt(roomId);
    if (!this.dirOf(room) || !existsSync(this.dirOf(room))) return null;
    const list = this.savedJournal(room);
    if (!list) { appLog.warn('workspace', `작업 공간 일지를 읽지 못해 이번 일을 적지 않았어요 (대화 ${room})`); return null; } // hangul-ok: 이 Mac 의 기록(appLog)
    const seq = (list.at(-1)?.seq || 0) + 1;
    // 일지 번호표(jid, 4단계 재검토 N1): 빈 일지에 첫 항목을 쓸 때 새로 정하고 그 뒤 항목은 이어받아요. 일지를 잃고 새로 시작하면(열쇠 문제·메모리에만 있던 일지)
    // 번호표가 달라져, 옛 일지에서 적은 넘긴 지점(sessions[p].lastSeq·lastJid)을 새 일지 번호로 잘못 읽지 않아요. 옛 항목(번호표 없음)은 '' 를 이어받아요.
    const jid = list.length ? String(list.at(-1)?.jid || '') : randomBytes(6).toString('hex');
    const e = { seq, jid, at: new Date(this.now()).toISOString(), platform: String(item.platform || ''), kind: ['turn', 'handoff', 'switch', 'note'].includes(item.kind) ? item.kind : 'note',
      request: String(item.request || '').slice(0, 2000), summary: String(item.summary || '').slice(0, 2000), files: (Array.isArray(item.files) ? item.files : []).slice(0, 50).map(String), refs: (Array.isArray(item.refs) ? item.refs : []).filter(Number.isSafeInteger).slice(0, 50),
      // 넘긴 지점(3b, 3.3): 제목·인용 글·넘기기 카드 번호·요청한 사람·남의 글 여부. 방 잡담은 넣지 않아요(넘긴 refs 의 글만).
      ...(item.kind === 'handoff' ? { title: String(item.title || '').slice(0, 200), quotes: (Array.isArray(item.quotes) ? item.quotes : []).slice(0, 5).map((q) => String(q).slice(0, 2000)),
        ...(Number.isSafeInteger(item.card) ? { card: item.card } : {}), ...(Number.isSafeInteger(item.by) ? { by: item.by } : {}) } : {}),
      // 차례·넘긴 지점의 남의 글 여부와 제목(3b 검토 F3): 봇에게 보이는 최근 일에서 확인 전 남의 글 차례의 결과를 빼는 데 써요.
      ...(item.kind === 'handoff' || item.kind === 'turn' ? { foreign: ['members', 'external'].includes(item.foreign) ? item.foreign : '', ...(typeof item.read === 'string' ? { read: ['members', 'external'].includes(item.read) ? item.read : '' } : {}), ...(item.kind === 'turn' && item.title ? { title: String(item.title).slice(0, 200) } : {}), ...(item.kind === 'turn' && item.guide === true ? { guide: true } : {}) } : {}), // guide: 다른 구성원의 지침·링크가 든 세션의 차례(정함 185)
      // 플랫폼 전환(4단계, 3.4): 앞·새 플랫폼과 다음 차례에 넘길 그사이 한 일의 수
      ...(item.kind === 'switch' ? { from: String(item.from || '').slice(0, 40), to: String(item.to || '').slice(0, 40), count: Number.isSafeInteger(item.count) && item.count > 0 ? item.count : 0 } : {}) };
    const next = [...list, e].slice(-JOURNAL_MAX);
    const sealed = this.seal(room, 'wsjournal', Buffer.from(JSON.stringify(next), 'utf8'));
    if (sealed) { keepFile(this.journalFile(room), sealed, next); this.memJournal.delete(room); } else this.memJournal.set(room, next);
    return e;
  }

  /** 서버에 올릴 최근 요약 3줄(차례 항목의 요약, 없으면 요청). */
  recent(roomId, n = 3) {
    return this.readJournal(roomId).filter((e) => e.kind === 'turn').slice(-n).map((e) => [...String(e.summary || e.request || '').replace(/\s+/g, ' ').trim()].slice(0, 120).join(''));
  }

  /**
   * 주인 모드 봇에 넣을 작업 공간 최근 일(3b, 3.1 4): 차례·넘긴 요청 항목의 때·요청·요약을 새것부터 n개(한 줄 300자까지). 작업 공간이 없으면 [].
   * 봇이 "어제 정한 거"를 작업 공간 결과로 알 수 있게 해요. 남이 부른 봇(안전 모드)에는 넣지 않아요(부르는 쪽이 정함).
   */
  recentForBot(roomId, n = 3) {
    if (!this.has(roomId)) return [];
    const clip = (t, max) => { const a = [...String(t || '').replace(/\s+/g, ' ').trim()]; return a.length > max ? `${a.slice(0, max).join('')}…` : a.join(''); };
    // 남의 글 차례(3b 검토 F3, 닫힌 쪽): 담당자가 채팅에 공유하기 전에는 요약 없이 제목과 상태만. 남의 글 여부를 적지 않은 옛 항목도 남의 글로 봐요.
    // 제목: 넘긴 지점은 카드 제목(주인이 본 것), 차례는 붙인 이름(할 일·요청 제목)만이고 없으면 "제목 없음"(차례의 요청 글은 남의 글일 수 있어 넣지 않음).
    return this.readJournal(roomId).filter((e) => e.kind === 'turn' || e.kind === 'handoff').slice(-n)
      .map((e) => {
        const held = e.foreign !== '' && !e.shared;
        return held
          ? { at: String(e.at || ''), kind: e.kind, request: clip(e.title, 200) || t('main.workspace.noTitle'), summary: '', held: true }
          : { at: String(e.at || ''), kind: e.kind, request: clip(e.title || e.request, 200), summary: clip(e.summary, 300) };
      });
  }

  /**
   * 일지 항목을 담당자가 채팅에 공유했다고 적어요(3b 검토 F3): 그때부터 봇의 최근 일에 요약이 들어가요. seqs: 일지 번호들.
   * summary: 담당자가 고쳐 실제로 올린 글의 요약(G3). 에이전트의 원래 답이 아니라 이 글로 요약을 바꿔 적어, 담당자가 지운 줄이 봇에게 남지 않게 해요.
   */
  markShared(roomId, seqs = [], { summary = null } = {}) {
    const room = posInt(roomId);
    const want = new Set((Array.isArray(seqs) ? seqs : []).filter(Number.isSafeInteger));
    if (!want.size || !this.dirOf(room) || !existsSync(this.dirOf(room))) return false;
    const list = this.savedJournal(room);
    if (!list?.some((e) => want.has(e.seq) && (!e.shared || (summary !== null && e.summary !== String(summary).slice(0, 2000))))) return false;
    const next = list.map((e) => (want.has(e.seq) ? { ...e, shared: true, ...(summary !== null ? { summary: String(summary).slice(0, 2000) } : {}) } : e));
    const sealed = this.seal(room, 'wsjournal', Buffer.from(JSON.stringify(next), 'utf8'));
    if (sealed) { keepFile(this.journalFile(room), sealed, next); this.memJournal.delete(room); } else this.memJournal.set(room, next);
    return true;
  }
}

/** 폴더 이름만(화면 칩). */
export const folderLabel = (p) => String(p || '').replace(/\/+$/, '').split(sep).pop() || String(p || '');

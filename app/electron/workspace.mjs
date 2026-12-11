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
import { lstat, readdir } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { addNamedWorktree, BRANCH_RE, git as gitDefault } from './taskWorktree.mjs';
import { folderGit, linkedAdmin, repoGit, worktreeGit } from './workspaceGit.mjs';
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';

export const WORKSPACE_STATES = ['idle', 'working', 'waiting'];
const FILE = 'workspace.json';
const JOURNAL = 'journal.bin';
const JOURNAL_MAX = 500; // 일지 항목 수 상한(오래된 것부터 뺌)
const GIT_SHORT_MS = 20e3; // 상태·브랜치 확인 같은 짧은 git 명령의 시간 제한
const GIT_LONG_MS = 120e3; // worktree 만들기·지우기
const ID_RE = /^[0-9a-f]{16}$/;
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
  try { writeFileSync(fd, data); fsyncSync(fd); } finally { closeSync(fd); }
  renameSync(tmp, file);
}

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
   */
  constructor({ root, server, userId, gitRun = gitDefault, seal = () => null, open = () => null, now = () => Date.now(), onChange = () => {}, onSized = () => {}, env } = {}) {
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
    this.env = env;
    this.memJournal = new Map(); // 잠글 수 없을 때의 일지(방 번호 → 항목들)
    this.busy = new Set(); // 열기·닫기·정리 중인 방(같은 방을 두 번 만들거나 닫지 않게, 닫기를 확인하는 동안 차례가 시작되지 않게)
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
      const rec = cleanRecord(JSON.parse(readFileSync(file, 'utf8')), roomId);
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
    writeAtomic(join(home, FILE), JSON.stringify(rest, null, 2));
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
    if (this.busy.has(room)) throw friendly(t('main.workspace.workAreaBeingPrepared'), 'ws_busy');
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
        const sub = relative(realTop, real);
        const cwd = sub && inside(realTop, real) ? join(dir, sub) : dir;
        rec = { ...base, mode: 'worktree', top: realTop, common, dir, branch, base: baseRev, cwd };
        const gitdir = linkedAdmin(rec);
        if (!gitdir) throw localError(t('main.workspace.couldntCheckGitLink'));
        rec.gitdir = gitdir;
      } else {
        rec = { ...base, mode: 'direct', cwd: real };
        if (carry) { rec.sessions = sessions; rec.migrated = at; }
      }
      writeAtomic(join(home, FILE), JSON.stringify(rec, null, 2));
      const out = { ...rec, home };
      this.journal(room, { kind: 'note', platform: rec.platform, summary: carry ? t('main.workspace.continuedWorkAreaEarlier') : rec.mode === 'worktree' ? t('main.workspace.openedWorkAreaBranch', { branch: rec.branch }) : t('main.workspace.openedWorkAreaFolder') });
      try { this.onChange(room, out, 'open'); } catch {}
      return out;
    } catch (e) {
      await this.undoOpen(home, made).catch(() => {});
      throw e;
    } finally {
      this.busy.delete(room);
    }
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
   * 닫기 전에 볼 것: 커밋하지 않은 변경 수(dirty)·파일, git 이 무시하는 파일(ignored, 작업 폴더와 함께 지워짐), 이 브랜치에만 있는 커밋 수(ahead).
   * direct 모드는 사용자 폴더를 지우지 않아 0. git 이 답하지 못하면 unknown: true, 작업 폴더의 git 연결이 바뀌었으면 linkChanged: true(git 을 부르지 않음).
   * 하위 모듈 안은 들여다보지 않아요(들어가면 하위 모듈의 .git 이 가리키는 config 로 git 이 하나 더 떠요, workspaceGit.mjs). 내용이 있는 하위 모듈은
   * submodules 로 알려요(그 안의 변경은 확인하지 못함: 닫기 창에 적고, 방 정리는 지우지 않고 남겨요).
   */
  async closeCheck(roomId, rec = this.get(roomId)) {
    if (!rec) return null;
    const base = { mode: rec.mode, folder: rec.folder, dirty: 0, files: [], ignored: 0, ignoredNames: [], ahead: 0, branch: rec.branch || '' };
    if (rec.mode !== 'worktree') return base;
    if (!existsSync(rec.dir)) return { ...base, missing: true, ahead: await this.aheadOf(rec).catch(() => 0) };
    let unknown = false, linkChanged = false;
    const fail = (e) => { unknown = true; if (e?.code === 'git_link_changed') linkChanged = true; return ''; };
    const status = await worktreeGit(this.git, rec, ['status', '--porcelain=v1', '--untracked-files=all', '--ignore-submodules=all'], this.gitOpts()).catch(fail);
    const files = status.split('\n').filter(Boolean).map((l) => l.replace(/^[ MADRCTU?!]{1,2} /, '')); // git() 이 앞 공백을 잘라 첫 줄은 한 글자일 수 있음
    const ignoredOut = linkChanged ? '' : await worktreeGit(this.git, rec, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory'], this.gitOpts()).catch(fail);
    // ohabout 이 만든 작업 기억 진입 파일(exclude 로 숨김)은 닫을 때 ohabout 이 치우는 것이라 "무시하는 파일"로 세지 않아요.
    const ours = new Set([...(Array.isArray(rec.memory?.hidden) ? rec.memory.hidden : []), ...Object.values(rec.memory?.entries || {}).map((x) => (x?.path ? relative(rec.dir, x.path).split(sep).join('/') : ''))].filter(Boolean));
    for (const x of Object.values(rec.memory?.entries || {})) for (const d of Array.isArray(x?.made) ? x.made : []) ours.add(`${relative(rec.dir, d).split(sep).join('/')}/`); // 진입 파일을 위해 만든 폴더(.kiro/ 등)
    const ignored = ignoredOut.split('\n').filter((n) => n && !ours.has(n));
    const stage = linkChanged ? '' : await worktreeGit(this.git, rec, ['ls-files', '--stage'], this.gitOpts()).catch(fail);
    const submodules = stage.split('\n').filter((l) => /^160000 /.test(l)).map((l) => l.split('\t')[1]).filter((p) => {
      if (!p) return false;
      try { return readdirSync(join(rec.dir, p)).length > 0; } catch { return false; }
    });
    const ahead = await this.aheadOf(rec).catch(() => { unknown = true; return 0; });
    return { ...base, dirty: files.length, files: files.slice(0, 20), ignored: ignored.length, ignoredNames: ignored.slice(0, 5), ...(submodules.length ? { submodules: submodules.slice(0, 5) } : {}), ahead, ...(unknown ? { unknown: true } : {}), ...(linkChanged ? { linkChanged: true } : {}) };
  }

  // 이 브랜치에서만 닿는 커밋 수(다른 브랜치·태그·원격에 없는 것). 지우면 잃는 커밋이에요.
  async aheadOf(rec) {
    const ref = `refs/heads/${rec.branch}`;
    // --branches 에 거는 --exclude 는 refs/heads/ 를 뺀 이름이어야 해요(붙이면 아무것도 빼지 않아 늘 0).
    const out = await repoGit(this.git, rec, ['rev-list', '--count', ref, '--not', `--exclude=${rec.branch}`, '--branches', '--tags', '--remotes'], this.gitOpts());
    return Number(out) || 0;
  }

  /**
   * [작업 공간 닫기]. 늘 확인을 거쳐요: confirm(check) 가 true 를 돌려줄 때만 지워요(check 는 closeCheck 결과: 지워질 것·남을 것을 창에 적는 데 씀).
   * 확인하는 동안에도 방을 잠가 두어(busy) 같은 방 닫기·열기·차례 시작이 겹치지 않아요. force 는 확인 없이(방 정리·남은 폴더 지우기).
   * 지울 때: worktree 와 앱 폴더를 지우고, 브랜치는 이 브랜치에만 있는 커밋이 없을 때만 지워요(있으면 남기고 keptBranch 로 알림).
   * beforeRemove(rec): 작업 기억 진입 파일·exclude 묶음 치우기(workspaceMemory.remove).
   */
  async close(roomId, { force = false, confirm = null, beforeRemove = async () => {} } = {}) {
    const room = posInt(roomId);
    if (this.busy.has(room)) throw friendly(t('main.workspace.workAreaBeingPrepared2'), 'ws_busy');
    const rec = this.get(room);
    if (!rec) return { closed: false };
    this.busy.add(room);
    try {
      if (!force) {
        const check = await this.closeCheck(room, rec);
        const ok = typeof confirm === 'function' ? await confirm(check) : false;
        if (!ok) return { closed: false, cancelled: true, ...check };
      }
      return await this.removeNow(room, rec, beforeRemove);
    } finally {
      this.busy.delete(room);
    }
  }

  async removeNow(room, rec, beforeRemove) {
    let keptBranch = '';
    await beforeRemove(rec);
    if (rec.mode === 'worktree' && existsSync(rec.top)) {
      // 작업 폴더가 링크로 바뀌었으면 git 에 맡기지 않아요(링크를 따라가 밖을 지울 수 있음). 앱 폴더 안의 것만 아래 rmSync 로(링크는 따라가지 않음).
      if (plainDir(rec.dir)) await repoGit(this.git, rec, ['worktree', 'remove', '--force', rec.dir], this.gitOpts(GIT_LONG_MS)).catch(() => {});
      if (existsSync(rec.dir) && inside(realOr(rec.home), resolve(rec.dir))) rmSync(rec.dir, { recursive: true, force: true });
      await repoGit(this.git, rec, ['worktree', 'prune'], this.gitOpts()).catch(() => {});
      const ahead = await this.aheadOf(rec).catch(() => -1);
      if (ahead === 0) await repoGit(this.git, rec, ['branch', '-D', '--', rec.branch], this.gitOpts()).catch(() => { keptBranch = rec.branch; });
      else keptBranch = rec.branch;
    }
    // 앱 폴더(레코드·일지·작업 기억·worktree 남은 것)를 지워요. 앱 폴더 안의 것만 지우고 링크는 따라가지 않아요(rmSync).
    if (inside(realOr(this.rootFn()), realOr(rec.home))) rmSync(rec.home, { recursive: true, force: true });
    this.memJournal.delete(room);
    this.sizes.delete(room); // 닫은 방의 크기 기억도 지워요(다시 열면 새로 잼)
    try { this.onChange(room, null, 'close'); } catch {}
    return { closed: true, keptBranch, mode: rec.mode };
  }

  /**
   * 방이 없어졌을 때(나감·삭제, 꺼져 있던 동안 없어진 것 포함)의 정리.
   * 커밋하지 않은 변경이 없으면(또는 direct 모드) 보통 닫기와 같아요(커밋 있는 브랜치는 남김).
   * 변경이 있거나 확인하지 못하면 작업 폴더·브랜치는 지우지 않고, 작업 기억 진입 파일·exclude 묶음만 치운 뒤 레코드에 "방 없음"(orphan)을 적어요.
   * → { closed, keptBranch } | { kept: true } | { skipped: true }
   */
  async retire(roomId, { beforeRemove = async () => {}, title = '' } = {}) {
    const room = posInt(roomId);
    if (this.busy.has(room)) return { skipped: true };
    const rec = this.get(room);
    if (!rec) return { skipped: true };
    this.busy.add(room);
    try {
      const check = await this.closeCheck(room, rec);
      // 지우지 않고 남기는 까닭: 커밋하지 않은 변경, git 이 무시하는 파일(.env·로컬 DB 등, ohabout 이 만든 진입 파일은 세지 않음), 확인하지 못함(하위 모듈 포함)
      const unchecked = !!check.unknown || !!check.submodules?.length;
      if (rec.mode !== 'worktree' || (!check.dirty && !check.ignored && !unchecked)) return await this.removeNow(room, rec, beforeRemove);
      const memory = await beforeRemove(rec);
      const at = new Date(this.now()).toISOString();
      const why = { dirty: check.dirty || 0, ignored: check.ignored || 0, ...(unchecked ? { unknown: true } : {}) };
      this.save(room, { orphan: at, orphanWhy: why, ...(title ? { orphanTitle: String(title).slice(0, 100) } : {}), state: 'idle', memory: { ...(memory && typeof memory === 'object' ? memory : rec.memory), entries: {}, hidden: [] } }, 'orphan');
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
      if (r.state === 'ok' && r.rec.orphan) out.push({ roomId: id, kind: 'orphan', why: r.rec.orphanWhy && typeof r.rec.orphanWhy === 'object' ? { dirty: Number(r.rec.orphanWhy.dirty) || 0, ignored: Number(r.rec.orphanWhy.ignored) || 0, unknown: !!r.rec.orphanWhy.unknown } : { dirty: 0, ignored: 0, unknown: true }, title: typeof r.rec.orphanTitle === 'string' ? r.rec.orphanTitle : '', folder: r.rec.folder, branch: r.rec.branch || '', mode: r.rec.mode, path: r.rec.mode === 'worktree' ? r.rec.dir : r.home, at: String(r.rec.orphan) });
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
   * 남은 작업 폴더 지우기(설정의 [지우기], 부른 쪽이 먼저 확인). orphan 은 닫기와 같게(커밋 있는 브랜치는 남김).
   * 읽지 못하는 폴더는 앱 폴더만 지워요(그 안의 .git 이 가리키는 저장소는 믿을 수 없어 git 을 부르지 않음; 원래 저장소의 worktree 기록은 git 이 나중에 스스로 정리).
   */
  async discard(roomId, { beforeRemove = async () => {} } = {}) {
    const room = posInt(roomId);
    const hit = this.leftovers().find((x) => x.roomId === room);
    if (!hit) return { closed: false };
    if (hit.kind === 'orphan') return this.close(room, { force: true, beforeRemove });
    if (this.busy.has(room)) throw friendly(t('main.workspace.workAreaBeingPrepared2'), 'ws_busy');
    const home = this.dirOf(room);
    if (home && inside(realOr(this.rootFn()), realOr(home))) rmSync(home, { recursive: true, force: true });
    try { this.onChange(room, null, 'close'); } catch {}
    return { closed: true, keptBranch: '', mode: '' };
  }

  /**
   * 남은 작업 폴더 모두 지우기(설정의 [모두 지우기], 부른 쪽이 먼저 확인). 하나가 실패해도 나머지를 지우고, 실패한 것은 이름·까닭을 모아요(3a-2 C3).
   * nameOf(x): 실패 줄에 보일 이름. → { closed, failed: [{ roomId, name, why }] }
   */
  async discardAll({ beforeRemove = async () => {}, nameOf = (x) => x.title || '', warn = () => {} } = {}) {
    let closed = 0;
    const failed = [];
    for (const x of this.leftovers()) {
      const name = String(nameOf(x) || '') || folderLabel(x.folder) || `room-${x.roomId}`;
      try {
        const r = await this.discard(x.roomId, { beforeRemove });
        if (r?.closed) closed += 1;
        else failed.push({ roomId: x.roomId, name, why: String(r?.reason || '') });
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

  readJournal(roomId) {
    const room = posInt(roomId);
    const file = this.journalFile(room);
    if (file && existsSync(file)) {
      try {
        if (lstatSync(file).isFile()) {
          const plain = this.openBlob(room, 'wsjournal', readFileSync(file));
          if (plain) { const list = JSON.parse(plain.toString('utf8')); if (Array.isArray(list)) return list; }
        }
      } catch {}
    }
    return [...(this.memJournal.get(room) || [])];
  }

  /** 일지에 한 줄 더해요. → 그 항목(seq 는 1부터). */
  journal(roomId, item) {
    const room = posInt(roomId);
    if (!this.dirOf(room) || !existsSync(this.dirOf(room))) return null;
    const list = this.readJournal(room);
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
      ...(item.kind === 'handoff' || item.kind === 'turn' ? { foreign: ['members', 'external'].includes(item.foreign) ? item.foreign : '', ...(item.kind === 'turn' && item.title ? { title: String(item.title).slice(0, 200) } : {}) } : {}),
      // 플랫폼 전환(4단계, 3.4): 앞·새 플랫폼과 다음 차례에 넘길 그사이 한 일의 수
      ...(item.kind === 'switch' ? { from: String(item.from || '').slice(0, 40), to: String(item.to || '').slice(0, 40), count: Number.isSafeInteger(item.count) && item.count > 0 ? item.count : 0 } : {}) };
    const next = [...list, e].slice(-JOURNAL_MAX);
    const sealed = this.seal(room, 'wsjournal', Buffer.from(JSON.stringify(next), 'utf8'));
    if (sealed) { writeAtomic(this.journalFile(room), sealed); this.memJournal.delete(room); } else this.memJournal.set(room, next);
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
    const list = this.readJournal(room);
    if (!list.some((e) => want.has(e.seq) && (!e.shared || (summary !== null && e.summary !== String(summary).slice(0, 2000))))) return false;
    const next = list.map((e) => (want.has(e.seq) ? { ...e, shared: true, ...(summary !== null ? { summary: String(summary).slice(0, 2000) } : {}) } : e));
    const sealed = this.seal(room, 'wsjournal', Buffer.from(JSON.stringify(next), 'utf8'));
    if (sealed) { writeAtomic(this.journalFile(room), sealed); this.memJournal.delete(room); } else this.memJournal.set(room, next);
    return true;
  }
}

/** 폴더 이름만(화면 칩). */
export const folderLabel = (p) => String(p || '').replace(/\/+$/, '').split(sep).pop() || String(p || '');

// git 도우미(훅을 끈 git)와 옛 "작업 맡기기"의 작업용 폴더(git worktree) 정리. 작업 공간(workspace.mjs)도 여기의 git·addNamedWorktree 를 써요.
// - 옛 맡긴 일은 앱 전용 폴더(userData/task-worktrees)에 worktree 를 만들어 그 안에서 일했어요. 3b 에서 맡기기 실행을 없애 새로 만들지 않고(5단계에서 만들기 ensure 를 지움),
//   업데이트 전에 남은 폴더만 지워요: 옛 항목을 보내거나 버리거나 기록을 지우면(remove), 앱을 켤 때 오래된 것(기본 3일, sweep).
// - 내 AI 가 받아 둔 참조(refs/ohabout/<이 일>/…, refs/ohabout/pr-*)도 함께 지워요(원래 저장소의 브랜치 목록에 남지 않게).
import { execFile } from 'node:child_process';
import { execGroup } from './execGroup.mjs';
import { guardArgs } from './gitArgs.mjs';
import { sandboxedGit } from './gitSandbox.mjs';
import { topGit } from './workspaceGit.mjs';
import { existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';

const MARK = '.ohabout-task.json'; // worktree 폴더 옆(같은 이름 + 이 꼬리)에 두는 기록: 원래 저장소·만든 때·쓴 때
export const ORPHAN_MS = 3 * 864e5;
const GIT_TIMEOUT_MS = 120e3;

/**
 * git 을 부릅니다(훅·fsmonitor 는 끄고, 묻는 창 없이). → stdout(앞뒤 공백 뺌)
 * fsmonitor 끄기: 작업용 worktree 처럼 내 AI 가 손댄 폴더에서 git 이 저장소를 찾으면, 바꿔 넣은 .git 의 config 에 적힌 fsmonitor 명령이 이 앱 권한으로 돌 수 있어요(docs/ACP.md).
 */
// sandbox: Seatbelt 안에서(gitSandbox.mjs, git 과 그 하위 명령만 실행) — 작업 공간 git(workspaceGit.mjs)이 켜요. 감쌀 수 없으면 실행하지 않고 git_unchecked.
// encoding 'latin1': 바이트 그대로(글자 하나가 바이트 하나). 이름과 값을 바이트로 비교해야 하는 자리(serviceBots/worktree.mjs)가 써요.
// group: 시간을 넘기면 git 이 부른 프로그램(필터 등)까지 함께 끝내요(execGroup.mjs). 봇의 git 이 켜요.
export function git(args, { cwd, env = process.env, timeout = GIT_TIMEOUT_MS, sandbox = false, group = false, maxBuffer = 4 * 1024 * 1024, encoding = 'utf8' } = {}) {
  let cmd;
  try {
    // 하위 저장소로 들어가지 않는 인자는 guardArgs 가 붙여요(-c diff.ignoreSubmodules 는 .gitmodules 가 이길 수 있음)
    const full = guardArgs(['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'submodule.recurse=false', '-c', 'diff.ignoreSubmodules=all', ...args]);
    cmd = sandbox ? sandboxedGit(full) : { file: 'git', args: full };
  } catch (e) { return Promise.reject(e); }
  return new Promise((done, fail) => {
    (group ? execGroup : execFile)(cmd.file, cmd.args, { cwd, env: { ...env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '' }, timeout, maxBuffer, encoding }, (error, stdout, stderr) => {
      if (error) { error.stderr = String(stderr || '').slice(-2000); fail(error); } else done(String(stdout || '').trim());
    });
  });
}

const safeName = (s) => String(s).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60);
/** worktree 이름(방 번호·기록 번호에서). 앱 폴더 안의 한 토막이므로 글자를 좁힙니다. */
export const worktreeName = (roomId, entryId) => `r${safeName(roomId)}-${safeName(entryId)}`;
const markOf = (dir) => `${dir}${MARK}`;

function readMark(dir) {
  try { return JSON.parse(readFileSync(markOf(dir), 'utf8')); } catch { return null; }
}

export class TaskWorktrees {
  /** root: 앱 전용 폴더(userData/task-worktrees). deps.git 은 시험에서 바꿔 끼웁니다. */
  constructor(root, { gitRun = git, now = () => Date.now(), env = undefined } = {}) {
    this.root = root;
    this.git = gitRun;
    this.now = now;
    this.env = env;
  }

  gitEnv() {
    const env = typeof this.env === 'function' ? this.env() : this.env;
    return env ? { env } : {};
  }

  pathOf(roomId, entryId) {
    return join(this.root, worktreeName(roomId, entryId));
  }

  /** 작업용 폴더를 지웁니다(없으면 아무것도 하지 않음). 원래 저장소의 worktree 목록·ohabout 참조도 정리합니다. */
  async remove(roomId, entryId) {
    return this.removeDir(this.pathOf(roomId, entryId));
  }

  async removeDir(dir) {
    const full = resolve(dir);
    // 앱 폴더 바로 아래의 것만 지웁니다(다른 곳을 지우지 않게).
    if (resolve(full, '..') !== resolve(this.root) || !/^r[A-Za-z0-9_-]+$/.test(full.slice(resolve(this.root).length + 1))) return false;
    const mark = readMark(full);
    const top = mark?.top;
    // 원래 저장소의 설정은 에이전트가 바꿨을 수 있어요: 설정으로 정한 훅을 끄고 Seatbelt 안에서(workspaceGit.mjs topGit)
    const run = (args) => topGit(this.git, top, args, this.gitEnv());
    if (top && existsSync(top)) {
      await run(['worktree', 'remove', '--force', full]).catch(() => {});
      // 이 일이 받아 둔 참조(refs/ohabout/…)를 지웁니다. 다른 일이 쓰는 참조는 남깁니다(이름에 이 일의 번호가 없으면 이 일이 끝날 때만, 다른 일이 없을 때).
      const refs = await run(['for-each-ref', '--format=%(refname)', 'refs/ohabout/']).then((t) => t.split('\n').filter(Boolean), () => []);
      const others = this.list().filter((d) => d !== full && readMark(d)?.top === top);
      for (const ref of refs) {
        if (!/^refs\/ohabout\/[A-Za-z0-9._/-]+$/.test(ref)) continue;
        if (others.length) continue; // 같은 저장소에서 다른 맡긴 일이 아직 쓰고 있을 수 있음
        await run(['update-ref', '-d', ref]).catch(() => {});
      }
    }
    if (existsSync(full)) rmSync(full, { recursive: true, force: true });
    try { rmSync(markOf(full), { force: true }); } catch {}
    if (top && existsSync(top)) await run(['worktree', 'prune']).catch(() => {});
    return true;
  }

  /** 앱 폴더 안의 작업용 폴더들(절대 경로). */
  list() {
    try {
      return readdirSync(this.root).filter((n) => /^r[A-Za-z0-9_-]+$/.test(n) && statSync(join(this.root, n)).isDirectory()).map((n) => join(this.root, n));
    } catch {
      return [];
    }
  }

  /** 오래 쓰지 않은 작업용 폴더를 지웁니다(앱을 켤 때). keep(dir, mark): 남길지(진행 중인 일 등). 지운 수를 돌려줍니다. */
  async sweep({ maxAge = ORPHAN_MS, keep = () => false } = {}) {
    let n = 0;
    for (const dir of this.list()) {
      const mark = readMark(dir);
      const used = Number(mark?.used) || (() => { try { return statSync(dir).mtimeMs; } catch { return 0; } })();
      if (this.now() - used < maxAge || keep(dir, mark)) continue;
      if (await this.removeDir(dir).catch(() => false)) n += 1;
    }
    // 폴더 없이 남은 기록 파일
    try {
      for (const name of readdirSync(this.root)) {
        if (!name.endsWith(MARK)) continue;
        const dir = join(this.root, name.slice(0, -MARK.length));
        if (!existsSync(dir)) rmSync(join(this.root, name), { force: true });
      }
    } catch {}
    return n;
  }
}

/** 작업 공간(workspace.mjs)의 브랜치 이름 모양: ohabout/r<방>-<슬러그>[-n]. 다른 모양은 만들거나 지우지 않아요. */
export const BRANCH_RE = /^ohabout\/r[0-9]{1,15}-[a-z0-9](?:[a-z0-9-]{0,52}[a-z0-9])?$/;

/**
 * 작업 공간의 지속 worktree: 맡긴 일과 같은 규칙(훅을 끈 git, 묻는 창 없이, 그 저장소의 지금 HEAD)으로 만들되
 * 분리된 HEAD 대신 이름 있는 브랜치를 써요. 앱 폴더 workspaces/…/room-N/repo 에 두어 이 파일의 3일 정리(sweep)는 보지 않아요.
 * → 시작 커밋
 */
export async function addNamedWorktree(gitRun, { top, dir, branch, opts = (cwd) => ({ cwd }) }) {
  if (!BRANCH_RE.test(String(branch))) throw localError(t('main.worktree.branchNameIsntValid'));
  const base = await gitRun(['rev-parse', '--verify', 'HEAD^{commit}'], opts(top));
  await gitRun(['worktree', 'add', '-b', branch, '--', dir, base], opts(top));
  return base;
}

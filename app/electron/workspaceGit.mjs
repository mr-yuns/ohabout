// 작업 공간에 대한 git 호출을 한곳에서 해요(docs/ACP.md "작업 공간의 git", 3a-1 보안 검토 S2).
// 작업 폴더(worktree)는 에이전트가 마음대로 바꿀 수 있어요. git 이 그 안에서 저장소를 스스로 찾게 두면, 에이전트가 worktree 의 `.git` 파일을
// 가짜 git 폴더로 바꾸고 그 config 에 core.fsmonitor 같은 명령을 넣어 ohabout 프로세스 권한으로 실행시킬 수 있어요. 그래서
//   1) git 폴더·작업 폴더는 레코드(열 때 원래 저장소에서 정한 공통 git 폴더 rec.common, worktree 관리 폴더 rec.gitdir, rec.dir)로 정해 넘기고(--git-dir·--work-tree),
//   2) 명령을 실행시키는 설정은 보호 환경(guardEnv)으로 덮어요. 보호 설정은 `-c 키=값` 인자가 아니라 GIT_CONFIG_COUNT·GIT_CONFIG_KEY_n·
//      GIT_CONFIG_VALUE_n 으로 줘요. `-c` 는 첫 '=' 에서 키와 값을 갈라, 이름에 '=' 가 든 필터(filter."a=b")는 `-c filter.a=b.clean=` 으로
//      끌 수 없었어요(키 filter.a, 값 b.clean=). 환경은 키와 값을 따로 받아요. 물려받은 GIT_* 변수(GIT_DIR·GIT_CONFIG_*·GIT_EXTERNAL_DIFF 등)는 모두 빼요.
//   3) worktree 쪽 명령 전에는 `.git` 이 링크가 아닌 일반 파일이고 그 내용이 관리 폴더를 가리키는지 확인해요. 아니면 실행하지 않고
//      code 'git_link_changed'("작업 폴더의 git 연결이 바뀌었어요")로 던져요.
//   4) 하위 모듈로 들어가지 않아요(submodule.recurse=false·diff.ignoreSubmodules=all, status 에는 --ignore-submodules=all). 들어가면 하위 모듈의
//      .git(에이전트가 쓸 수 있는 파일)이 가리키는 가짜 git 폴더의 config 로 git 이 하나 더 떠서, 그 config 의 clean 필터가 ohabout 권한으로 돌아요.
//   5) 작업 폴더를 읽는 명령(status·ls-files·diff)은 그 git 이 읽는 설정의 필터를 모두 꺼요(filterNames → guardEnv). worktree 의
//      .gitattributes 는 에이전트가 쓸 수 있어, 설정에 있는 필터 가운데 무엇을 어느 파일에 돌릴지 에이전트가 고를 수 있어서예요.
//      필터 목록은 같은 git 폴더·같은 환경의 `git config --list -z --name-only` 로 얻어요. 이 명령은 설정 파일(시스템·전역·저장소 config·
//      extensions.worktreeConfig 일 때의 config.worktree·include/includeIf 로 읽는 파일·보호 환경)만 읽고 아무것도 실행하지 않아요. 실행할 명령도
//      같은 파일들을 읽으므로 목록에 없는 필터는 그 명령에도 없어요. 목록을 얻지 못하거나 환경으로 나타낼 수 없는 이름(줄바꿈)이 있으면
//      git 을 부르지 않고 code 'git_unchecked'(확인하지 못함)로 던져요.
//   6) 다른 곳에서 개체를 받아 오지 않아요(GIT_NO_LAZY_FETCH=1·protocol.allow=never). 에이전트가 설정에 partial clone 원격과
//      core.sshCommand 를 넣고 없는 개체를 가리키게 하면, status·diff·show 가 개체를 받으려고 그 명령을 실행했어요(재현, 시험에 고정).
//   7) 세 함수 모두 git 을 Seatbelt 안에서 불러요(sandbox: true → taskWorktree.mjs git → gitSandbox.mjs): 설정 목록을 읽은 뒤 에이전트가 더한
//      훅·필터도 실행되지 않게(git 과 그 하위 명령만 실행 허용). 목록으로 끄는 것(guardNames)은 그 앞의 두 번째 겹이에요.
// 지금 부르는 명령(status·ls-files·rev-parse·rev-list·show-ref·branch·worktree add/remove/prune·diff·show·cat-file·config·for-each-ref·log)에서
// 명령을 실행할 수 있는 설정과 막는 방법(test/workspaceGit.test.mjs 에서 실제 git 으로 확인):
//   · core.fsmonitor·core.hooksPath(post-checkout·reference-transaction·post-index-change 훅) → 보호 환경으로 끔
//   · 설정으로 정하는 훅(git 2.5x, hook.<이름>.command + hook.<이름>.event): core.hooksPath 와 상관없이 돌아요. 필터처럼 같은 설정 목록에서
//     이름을 모아(hookNames, include·includeIf 로 읽는 파일 것도 목록에 나옴) 보호 환경에 hook.<이름>.event= (빈 값: 목록 비움)과
//     hook.<이름>.enabled=false 를 넣어 꺼요(git add·apply·restore 의 post-index-change, restore·worktree add 의 post-checkout 재현, 시험에 고정).
//   · filter.<x>.clean/smudge/process → 5) · diff.<x>.textconv·diff.external·diff.<x>.command → diff 는 --no-ext-diff·--no-textconv 로만 불러요.
//     status·ls-files·show(파일 내용)·cat-file 은 쓰지 않아요 · core.pager → 터미널이 아니라 쓰지 않고, core.pager=cat·GIT_PAGER=cat 으로도 덮어요
//   · core.sshCommand·credential.helper·core.gitProxy·core.askPass → 원격에 붙을 때만 써요. 6) 으로 붙지 않아요
//   · core.editor → 메시지를 묻는 명령(commit·tag 등)을 부르지 않아요 · alias.* → git 은 내장 명령 이름의 별칭을 무시해요
//   · core.attributesFile → 어느 속성 파일을 읽을지만 정해요(그 속성이 고를 수 있는 필터·textconv·외부 diff 는 위에서 막음)
// 하위 명령이 다른 git 을 띄우는지(GIT_TRACE 로 확인, test/workspaceGit.test.mjs):
//   · status: 하위 모듈마다 `git status --porcelain=2` 를 띄움 → 4) 로 막음 · ls-files·rev-parse·rev-list·show-ref·branch -D·worktree prune: 띄우지 않음
//   · worktree add: `git branch`·`git reset --hard --no-recurse-submodules` 를 띄움(원래 저장소의 HEAD 를 꺼냄, 에이전트가 손대기 전). 보호 환경은
//     하위 git 에도 물려가요. 꺼낼 때는 원래 저장소 HEAD 의 .gitattributes 에 따라 사용자 필터(git-lfs 등)가 돌아요(repoGit 은 필터를 끄지 않음).
//   · worktree remove: --force 없이는 하위 모듈이 있으면 거절하고 없으면 안에서 status 를 띄워요. ohabout 은 늘 --force 로 불러 그 검사를 타지 않고,
//     지울지는 ohabout 이 위 status(4·5)로 먼저 확인해요.
// Electron 을 쓰지 않아요(시험: test/workspaceGit.test.mjs).
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';

/** 모든 작업 공간 git 에 주는 보호 설정(키, 값): 명령을 실행시키는 설정 끄기·하위 모듈로 들어가지 않기·원격에 붙지 않기. */
export const GUARD_CONFIG = [
  ['core.fsmonitor', 'false'], ['core.hooksPath', '/dev/null'], ['submodule.recurse', 'false'], ['diff.ignoreSubmodules', 'all'],
  ['core.untrackedCache', 'false'], ['diff.external', ''], ['core.pager', 'cat'], ['color.ui', 'false'], ['protocol.allow', 'never'],
];
const FILTER_OFF = [['clean', ''], ['smudge', ''], ['process', ''], ['required', 'false']]; // 빈 명령은 필터를 돌리지 않아요
const HOOK_OFF = [['event', ''], ['enabled', 'false']]; // 빈 event 는 그 훅의 사건 목록을 비우고, enabled=false 는 훅을 꺼요(어느 하나만으로도 막힘, 둘 다 넣음)

/**
 * 작업 공간 git 의 환경: base 에서 GIT_* 를 모두 빼고, 보호 설정과 filters(이름) 끄기를 GIT_CONFIG_COUNT·KEY_n·VALUE_n 으로 넣어요.
 * 잠금을 잡지 않고(GIT_OPTIONAL_LOCKS=0), 개체를 받아 오지 않고(GIT_NO_LAZY_FETCH=1), 묻는 창을 띄우지 않아요.
 */
export function guardEnv(base = process.env, filters = [], hooks = []) {
  const env = {};
  for (const [k, v] of Object.entries(base || {})) if (!/^GIT_/i.test(k) && typeof v === 'string') env[k] = v;
  const pairs = [...GUARD_CONFIG, ...filters.flatMap((n) => FILTER_OFF.map(([k, v]) => [`filter.${n}.${k}`, v])), ...hooks.flatMap((n) => HOOK_OFF.map(([k, v]) => [`hook.${n}.${k}`, v]))];
  pairs.forEach(([k, v], i) => { env[`GIT_CONFIG_KEY_${i}`] = k; env[`GIT_CONFIG_VALUE_${i}`] = v; });
  return { ...env, GIT_CONFIG_COUNT: String(pairs.length), GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat' };
}

/** 필터 이름을 모으는 git 인자(설정 이름만, NUL 로 끊음). */
export const FILTER_LIST = ['config', '--list', '-z', '--name-only'];

/**
 * FILTER_LIST 결과 → 필터 이름들(filter.<이름>.<키> 의 <이름>, 하위 구획이라 대소문자·점·'='·공백 등 그대로).
 * 목록이 없거나(null: git 이 답하지 못함) 환경으로 나타낼 수 없는 이름(줄바꿈·NUL)이 있으면 null(확인하지 못함).
 */
export function filterNames(listing) {
  if (listing === null || listing === undefined) return null;
  const names = new Set();
  for (const key of String(listing).split('\0')) {
    const m = /^filter\.([\s\S]*)\.[A-Za-z0-9-]*\s*$/i.exec(key);
    if (!m) continue;
    if (/[\n\r\0]/.test(m[1])) return null;
    names.add(m[1]);
  }
  return [...names];
}

/**
 * FILTER_LIST 결과 → 설정으로 정한 훅 이름들(hook.<이름>.<키> 의 <이름>). filterNames 와 같은 규칙:
 * 목록이 없거나 환경으로 나타낼 수 없는 이름(줄바꿈·NUL)이 있으면 null(확인하지 못함).
 */
export function hookNames(listing) {
  if (listing === null || listing === undefined) return null;
  const names = new Set();
  for (const key of String(listing).split('\0')) {
    const m = /^hook\.([\s\S]*)\.[A-Za-z0-9-]*\s*$/i.exec(key);
    if (!m) continue;
    if (/[\n\r\0]/.test(m[1])) return null;
    names.add(m[1]);
  }
  return [...names];
}

/** 같은 설정 목록에서 필터·훅 이름을 함께. 하나라도 확인하지 못하면 null. */
export function guardNames(listing) {
  const filters = filterNames(listing);
  const hooks = hookNames(listing);
  return filters && hooks ? { filters, hooks } : null;
}

export const uncheckedError = () => Object.assign(localError(t('main.workspaceGit.unchecked')), { code: 'git_unchecked' });

export const linkError = () => Object.assign(localError(t('main.workspaceGit.linkChanged')), { code: 'git_link_changed' });
const real = (p) => { try { return realpathSync.native(p); } catch { return ''; } };
const inside = (base, p) => { const r = relative(base, p); return !!r && !r.startsWith('..') && !isAbsolute(r); };
const plainDir = (p) => { try { const s = lstatSync(p); return s.isDirectory() && !s.isSymbolicLink(); } catch { return false; } };
const plainFile = (p) => { try { const s = lstatSync(p); return s.isFile() && !s.isSymbolicLink(); } catch { return false; } };

/** `.git` 파일·관리 폴더의 gitdir 파일 내용 "gitdir: <경로>" 에서 경로(상대 경로면 base 기준). 모양이 다르면 ''. */
function pointer(file, base) {
  if (!plainFile(file)) return '';
  let text;
  try { text = readFileSync(file, 'utf8'); } catch { return ''; }
  const m = /^(?:gitdir: )?(.+?)\s*$/.exec(text.split('\n')[0] || '');
  return m && m[1] ? resolve(base, m[1]) : '';
}

/** 레코드의 공통 git 폴더(원래 저장소의 .git). 열 때 정한 rec.common, 없으면 rec.top/.git(폴더일 때). 링크면 ''. */
export function commonDir(rec) {
  const c = typeof rec?.common === 'string' && isAbsolute(rec.common) ? rec.common : rec?.top ? join(rec.top, '.git') : '';
  return c && plainDir(c) ? c : '';
}

/**
 * 이 worktree 의 관리 폴더(<공통 git 폴더>/worktrees/<이름>). rec.gitdir 이 있으면 그것을, 없으면 관리 폴더들의 gitdir 파일이 rec.dir/.git 을
 * 가리키는 것을 찾아요. 어느 쪽이든 관리 폴더가 공통 git 폴더 안의 진짜 폴더이고 gitdir 파일이 rec.dir/.git 을 가리켜야 해요. 못 찾으면 ''.
 */
export function adminDir(rec) {
  const common = commonDir(rec);
  if (!common || typeof rec?.dir !== 'string') return '';
  const list = join(common, 'worktrees');
  const want = resolve(rec.dir, '.git');
  const same = (p) => !!p && (p === want || (!!real(p) && real(p) === real(want)));
  const ok = (dir) => plainDir(dir) && inside(real(list) || list, real(dir) || dir) && same(pointer(join(dir, 'gitdir'), dir));
  if (typeof rec.gitdir === 'string' && isAbsolute(rec.gitdir)) return ok(rec.gitdir) ? rec.gitdir : '';
  let names = [];
  try { names = readdirSync(list); } catch { return ''; }
  for (const n of names) if (ok(join(list, n))) return join(list, n);
  return '';
}

/** worktree 의 `.git` 이 일반 파일이고 관리 폴더를 가리키는지(작업 폴더도 링크가 아닌 진짜 폴더). → 관리 폴더 경로 또는 '' */
export function linkedAdmin(rec) {
  if (!rec || rec.mode !== 'worktree' || !plainDir(rec.dir)) return '';
  const admin = adminDir(rec);
  if (!admin) return '';
  const target = pointer(join(rec.dir, '.git'), rec.dir);
  return target && real(target) && real(target) === real(admin) ? admin : '';
}

/**
 * worktree 쪽 git(작업 폴더의 상태·추적 확인). `.git` 연결이 맞지 않으면 실행하지 않고 git_link_changed 로 던져요.
 * gitRun: taskWorktree.mjs 의 git(시험에서 바꿔 끼움). opts: { timeout, env }.
 */
export async function worktreeGit(gitRun, rec, args, opts = {}) {
  const admin = linkedAdmin(rec);
  if (!admin) throw linkError();
  const run = (a, names) => gitRun(['--git-dir', admin, '--work-tree', rec.dir, ...a], { ...opts, cwd: rec.dir, sandbox: true, env: guardEnv(opts.env || process.env, names.filters, names.hooks) });
  const names = guardNames(await run(FILTER_LIST, { filters: [], hooks: [] }).catch(() => null));
  if (!names) throw uncheckedError();
  return run(args, names);
}

/**
 * 원래 저장소 쪽 git(브랜치·worktree 목록·커밋 세기·worktree add). 공통 git 폴더를 넘겨 작업 폴더 안을 보지 않아요.
 * 설정으로 정한 훅(hook.<이름>.*)은 꺼요: worktree add 가 꺼내며 post-checkout·post-index-change 를 부르기 때문(core.hooksPath 로는 막히지 않음).
 * 필터는 끄지 않아요(위 머리글: 꺼낼 때 원래 저장소의 필터가 도는 것은 사용자 저장소 그대로의 동작).
 */
export async function repoGit(gitRun, rec, args, opts = {}) {
  const common = commonDir(rec);
  if (!common) throw Object.assign(localError(t('main.workspaceGit.couldntFindOriginalRepository')), { code: 'no_repo' });
  const run = (a, hooks) => gitRun(['--git-dir', common, ...a], { ...opts, cwd: rec.top && plainDir(rec.top) ? rec.top : common, sandbox: true, env: guardEnv(opts.env || process.env, [], hooks) });
  const hooks = hookNames(await run(FILTER_LIST, []).catch(() => null));
  if (!hooks) throw uncheckedError();
  return run(args, hooks);
}

/** 사용자가 고른 폴더(작업 공간을 열기 전, 에이전트가 아직 손대지 않은 곳)에서 부르는 git. 보호 환경만 더해요. */
export function folderGit(gitRun, cwd, args, opts = {}) {
  return gitRun(args, { ...opts, cwd, sandbox: true, env: guardEnv(opts.env || process.env) });
}

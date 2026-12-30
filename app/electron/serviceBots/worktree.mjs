// 서비스 봇의 코드 일(서비스 봇 설계안 3절): 봇 저장소(설정의 repo)에서 실행마다 새 worktree + 브랜치 ohabout/sb<봇>-<슬러그>-r<실행> 를 만들고,
// 끝나면 바뀐 것을 커밋해 주인의 git 으로 push 하고 주인의 gh(GitHub)·glab(GitLab) 로그인으로 PR/MR 을 만든 뒤 worktree 를 지워요.
// git 은 taskWorktree.mjs 의 것(훅·fsmonitor 끔, 묻는 창 없음)에 더 굳힌 설정을 얹어 써요(svcGit, 보안 리뷰 H4):
//   · GIT_CONFIG_NOSYSTEM=1(시스템 설정은 Homebrew 처럼 사용자가 쓸 수 있는 곳일 수 있음). 시스템 설정의 자격 증명 도우미는 알려진 것(osxkeychain 등)만 -c 로 다시 넣어요.
//   · -c protocol.ext.allow=never·core.pager=cat·gc.auto=0·maintenance.auto=false, gh·glab 이 부르는 git 에도 같은 값(GIT_CONFIG_COUNT 환경 변수)
//   · 설정으로 정한 훅(git 2.54, hook.<이름>.command)은 core.hooksPath 로 막히지 않아요. 부르기 바로 앞에 설정 목록에서 이름을 모아
//     하나씩 꺼요(workspaceGit.mjs 의 hookNames·hookOff). 앞 실행이 남긴 훅도 돌지 않아요. gh·glab 이 부르는 git 에도 같은 환경을 줘요.
//   · 실행 전 설정 스냅숏(configSnapshot)을 worktree 를 열 때 잡아 두고, 다르면 커밋·push 하지 않아요. 지켜볼 키를 고르지 않고 해가 없다고 아는 키만
//     빼고 모두 비교해요(gitConfigKeys.mjs). 끝낼 때 한 번, 그리고 git 과 gh·glab 을 부를 때마다 바로 앞에서 다시 봐요(verify).
//   · 봇이 일하는 동안 바뀐 설정만 주인에게 물어요(trust, gitTrust.mjs). 기준은 봇이 쓰는 저장소 밖(앱 설정)에 둬요. 거절하거나 멈추면
//     커밋하지 않은 작업이 사라지지 않게 작업 폴더를 남겨요(keepDir).
//   · 올릴 커밋의 해시를 한 번 정해 바뀐 파일 목록·주인 확인·push 가 모두 그것을 써요. 목록은 에이전트가 돌기 전에 잡아 둔 파일 표(ls-tree)와
//     앱이 비교해요: refs/replace·grafts·commit-graph 나 고쳐 쓴 개체로 바뀐 것을 가릴 수 없고, 하위 모듈의 가리킴도 보여요.
//   · origin 이 이 Mac 의 폴더면 받는 쪽 git 도 우리가 띄우는 셈이라, 훅을 끄고 Seatbelt 안에서 돌려요(localReceiver).
//   · 주인의 프로그램(필터·서명·자격 증명 도우미·ssh)이 필요한 명령(reset(처음 꺼내기)·status·add·commit·push)만 그냥 부르고,
//     나머지는 Seatbelt 안에서 불러 git 말고는 아무것도 실행하지 못해요(gitSandbox.mjs).
//   · worktree 의 .git 파일이 처음 만든 gitdir 을 가리키는지(바꿔치기한 gitdir 의 설정으로 돌지 않게).
//   남는 틈(docs/ACP.md "서비스 봇의 코드 일"): 설정을 읽은 뒤 그 명령이 설정을 다시 읽기까지의 짧은 사이, 확인이 끝난 뒤에 떼어 낸 프로세스가 바꾼 설정.
// worktree 폴더는 봇 폴더 안(worktrees/<실행>)이에요. 같은 실행을 다시 받았는데 앞 시도의 폴더가 남아 있으면 지우지 않고 비워 달라고 해요(openWorktree clear).
// 병합·force push·브랜치 지우기는 하지 않아요(설계안 6.3·6.4). 바꾼 것이 없으면 브랜치도 지워 흔적을 남기지 않아요.
// 앞에서 만든 브랜치를 이어 고칠 때(runner.mjs #pickBranch)는 lookBranch 가 지금 모습을 확인하고, openWorktree 의 from 으로 그 브랜치를 다시 열어요. 커밋 셋을 나눠 봐요:
//   root  브랜치를 처음 만든 자리: 필터·.lfsconfig 를 견줄 곳(앞 실행에서 바꿔 올린 것이 새 기준이 되지 않게)
//   base  이미 원격에 있는 끝(올린 적 없으면 root): 올릴 커밋·주인 확인 목록을 세는 곳
//   start 이번 실행을 시작한 끝: 이번에 바뀐 파일 수를 세는 곳. start 가 있으면 빈 브랜치로 보지 않아 지우지 않아요
// 봇이 만들지 않은 커밋이 함께 올라가면 몇 개인지 말하고 물어요(새 브랜치도). 셈은 끝낼 때 한 곳에서만 해요(finishSteps 의 tally):
//   올릴 곳에 지금 있는 끝들에 없는 커밋(toSend) 가운데 봇이 만든 것이 분명한 것(botCommits: 앱이 적어 둔 made 와 이 폴더의 HEAD 기록)을 뺀 나머지. 모르면 주인의 것이에요.
//   이번에 봇이 만든 것이 없으면 주인의 것을 대신 올리지 않고 묻지도 않아요.
// 이어 고치던 작업 폴더를 떠나는 길은 모두 holdStart 를 지나요(끝냄 finishSteps, 멈춤·실패·꺼짐·다시 켠 뒤 settleBranch): 시작할 때 그 브랜치에 있던 커밋은 그 브랜치에 그대로 있어요.
// 시험: test/serviceBotHome.test.mjs·svcHardening.test.mjs·svcGitGuard.test.mjs·svcGitFinish.test.mjs (실제 git, 가짜 gh)
import { BRAND_NAME } from '../../core/brand.mjs';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, constants as C, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { execGroup } from '../execGroup.mjs';
import { guardArgs, subcommandAt } from '../gitArgs.mjs';
import { sandboxedGit } from '../gitSandbox.mjs';
import { git as gitDefault } from '../taskWorktree.mjs';
import { guardEnv, hookNames, hookOff, uncheckedError, worktreeAt, worktreeGit } from '../workspaceGit.mjs';
import { fileShown } from '../dialogText.mjs';
import { steadyIndex } from '../lfsFiles.mjs';
import { sameBlob } from '../workspace.mjs';
import { FILTER_VALUES, holdFiltered, nearFilters, sentFiltered, stageAll, undoneFilters, wantedFilters, workingFilters } from './botFilters.mjs';
import { newCommits } from './gitBlobs.mjs';
import { GUARDED_TREES, madeWith } from './home.mjs';
import { createI18n, t as tr } from '../../core/i18n/index.mjs';
import { localError } from '../localError.mjs';
import { CONFIG_LIST, configChanged, configPrint, parseConfig, textOf } from './gitConfigKeys.mjs';

/** 실행기 git 에 늘 얹는 설정(-c, 그리고 gh·glab 이 부르는 git 에는 GIT_CONFIG_COUNT 로) */
export const GIT_HARDEN = [['core.hooksPath', '/dev/null'], ['core.fsmonitor', 'false'], ['protocol.ext.allow', 'never'], ['core.pager', 'cat'], ['gc.auto', '0'], ['maintenance.auto', 'false'],
  // 커밋의 부모와 파일 표를 따로 적어 둔 것(봇이 고쳐 쓸 수 있음)을 믿지 않아요
  ['core.commitGraph', 'false'], ['core.useReplaceRefs', 'false'],
  // 하위 모듈로 들어가지 않아요: 그 안의 .git(봇이 쓸 수 있음)이 가리키는 설정으로 git 이 하나 더 떠요. .gitmodules 가 이기는 것이 있어
  // 명령마다 인자도 붙여요(../gitArgs.mjs). 여기 값은 gh·glab 이 부르는 git 에도 가요
  ['submodule.recurse', 'false'], ['diff.ignoreSubmodules', 'all'], ['push.recurseSubmodules', 'no']];
const HARDEN_ARGS = GIT_HARDEN.flatMap(([k, v]) => ['-c', `${k}=${v}`]);
// 시스템 설정에서 다시 넣어도 되는 자격 증명 도우미(명령이 아닌 이름)
const SAFE_HELPERS = /^(?:osxkeychain|manager|manager-core|wincred|libsecret|cache(?: --timeout=\d+)?|store)$/;

/** 굳힌 환경: 시스템 설정 끄기 + gh·glab 이 부르는 git 에도 같은 굳힌 설정. hooks: 끌 훅 이름들(guardHooks), more: 인자에 보이지 않게 더 얹을 설정 */
export function hardenedEnv(env = process.env, hooks = [], more = []) {
  const out = { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1', GIT_GRAFT_FILE: '/dev/null' };
  const pairs = [...GIT_HARDEN, ...hookOff(hooks), ...more];
  pairs.forEach(([k, v], i) => { out[`GIT_CONFIG_KEY_${i}`] = k; out[`GIT_CONFIG_VALUE_${i}`] = v; });
  out.GIT_CONFIG_COUNT = String(pairs.length);
  return out;
}

/** 시스템 설정(GIT_CONFIG_NOSYSTEM 으로 빠짐)의 자격 증명 도우미 가운데 알려진 이름만 → -c 인자 */
async function systemHelpers(gitRun, env) {
  const out = await gitRun(['config', '--show-scope', '--get-all', 'credential.helper'], { cwd: tmpdir(), env: { ...env, GIT_CONFIG_NOSYSTEM: '' } }).catch(() => '');
  const vals = String(out).split('\n').map((l) => l.split('\t')).filter(([scope]) => scope === 'system' || scope === 'unknown').map(([, v]) => String(v || '').trim());
  return vals.filter((v) => SAFE_HELPERS.test(v)).flatMap((v) => ['-c', `credential.helper=${v}`]);
}

/**
 * git·gh·glab 을 부르기 바로 앞: 그 자리의 설정을 한 번 읽어 끌 훅 이름들을 돌려줘요. 읽지 못하거나 끌 수 없는 이름(줄바꿈)이면 git_unchecked.
 * verify(entries | null): 읽은 설정을 스냅숏과 비교해 다르면 던지는 함수(verifyWith)
 */
export async function guardHooks(gitRun, opts = {}, verify = null) {
  const listing = await gitRun([...HARDEN_ARGS, ...CONFIG_LIST], { ...opts, sandbox: true, encoding: 'latin1', env: hardenedEnv(opts.env || process.env) }).catch(() => null);
  const entries = parseConfig(listing);
  verify?.(entries);
  const hooks = entries && hookNames(entries.map((e) => e.key).join('\0'));
  if (!hooks) throw uncheckedError();
  return hooks;
}

// 주인의 프로그램(필터·서명·자격 증명 도우미·ssh)을 불러야 하는 명령. 나머지는 Seatbelt 안에서 불러요
const RUNS_PROGRAMS = new Set(['status', 'add', 'commit', 'push', 'reset']);
export function needsPrograms(args) {
  const i = subcommandAt(args);
  return RUNS_PROGRAMS.has(args[i]);
}

/**
 * 시스템 설정에만 있는 core.attributesFile → -c 인자. 필터는 전역 설정에 있는데 그 필터를 거는 속성 파일만 시스템 설정에 있으면, 봇의 git 은 필터를 걸지 않고 담아요.
 * 파일의 자리일 뿐 명령이 아니에요.
 */
async function systemAttributes(gitRun, cwd, env) {
  const out = await gitRun(['config', '--show-scope', '--type=path', '--get', 'core.attributesFile'], { cwd, env: { ...env, GIT_CONFIG_NOSYSTEM: '' } }).catch(() => '');
  const [scope, file = ''] = String(out).split('\t');
  return ['system', 'unknown'].includes(scope) && isAbsolute(file) ? ['-c', `core.attributesFile=${file}`] : [];
}

/** 실행기의 git: 굳힌 설정과 환경으로, 설정으로 정한 훅을 끄고. verify 는 guardHooks 와 같아요. opts.programs: 이번 한 번은 Seatbelt 밖에서, opts.config: 이번에만 얹을 설정(환경으로). → (args, opts) => Promise<string> */
export function svcGit(gitRun = gitDefault, { helpers = [], verify = null } = {}) {
  return async (args, { programs = false, config = [], ...opts } = {}) => {
    const hooks = await guardHooks(gitRun, opts, verify);
    const runs = programs || needsPrograms(args);
    // 주소에 든 로그인을 쓸 때(quietUrl)는 다른 도우미를 부르지 않아요: git 은 쓴 로그인을 모든 도우미에 저장하거나 지우라고 시켜요
    const alone = config.some(([k, v]) => /^credential\..*\.helper$/.test(k) && v === '');
    const pre = alone ? helpers.filter((x, i) => !/^credential\./.test(x === '-c' ? helpers[i + 1] : x)) : helpers;
    return gitRun([...HARDEN_ARGS, ...pre, ...args], { ...opts, sandbox: !runs, group: runs, env: hardenedEnv(opts.env || process.env, hooks, config) });
  };
}

/** 지금 설정(범위·키·값의 목록). 읽지 못하면 던져요. */
async function configEntries(run, cwd, env) {
  const entries = parseConfig(await run(CONFIG_LIST, { cwd, encoding: 'latin1', ...(env ? { env } : {}) }));
  if (!entries) throw uncheckedError();
  return entries;
}
/** 비교할 설정의 지금 값(실행 전에 잡아 두는 글). 읽지 못하면 던져요. */
export const configSnapshot = async (run, cwd, env) => configPrint(await configEntries(run, cwd, env));

const gitBytes = (args, { cwd, env, timeout, input = '' }) => new Promise((done, fail) => {
  const child = execGroup('git', guardArgs(args), { cwd, env, timeout, maxBuffer: 64 * 1024 * 1024, encoding: 'buffer' }, (e, out) => (e ? fail(e) : done(out)));
  child.stdin.on('error', () => {});
  child.stdin.end(input);
});
/** 필터를 다시 돌려 보는 봇의 git(gitBlobs.mjs filterTrials). common: 공통 git 폴더 */
export const botGit = ({ env = process.env, ...opts }, common, gitRun = gitDefault, verify = null) => ({
  objects: join(common, 'objects'),
  run: async (args, { input, env: more } = {}) => {
    const hooks = await guardHooks(gitRun, { ...opts, env }, verify); // 필터를 부르기 바로 앞에서 설정을 다시 봐요
    return gitBytes([...HARDEN_ARGS, ...args], { ...opts, input, env: hardenedEnv({ ...env, ...more }, hooks) });
  },
});

/** 저장소의 .git/info/attributes(어느 .gitattributes 보다도 앞서고 git status 에 보이지 않음)의 내용. 없으면 '' */
function infoAttributes(gitdir) {
  try { return readFileSync(resolve(gitdir, '../../info/attributes'), 'latin1'); } catch (e) { return e?.code === 'ENOENT' ? '' : null; }
}

const FILTER_MS = 120e3;
/** 봇의 git 이 돌릴 수 없는 필터를 다룰 자리 → { at(필터를 모두 끈 git), common, working(봇의 git 이 돌릴 수 있는 필터), wanted(시스템 설정까지 읽는 사람의 git 이 돌리는 필터), near(저장소 안의 것을 돌릴 수 있는 필터), bot(botGit) } */
async function filterPlace(wt, { gitRun, env }) {
  const common = resolve(wt.gitdir, '../..');
  const opts = { cwd: wt.dir, timeout: FILTER_MS, ...(env ? { env } : {}) };
  const at = await worktreeAt(gitRun, { mode: 'worktree', dir: wt.dir, gitdir: wt.gitdir, common }, opts);
  const none = (e) => (e?.code === 1 ? '' : Promise.reject(e)); // 필터가 하나도 없음
  const mine = await svcGit(gitRun)(FILTER_VALUES, opts).catch(none);
  const all = await gitRun([...at.pre, ...FILTER_VALUES], { ...opts, sandbox: true, env: guardEnv(env || process.env) }).catch(none); // 읽기만 하고 실행하지 않아요
  const near = nearFilters(mine, { dir: wt.dir, roots: [wt.dir, wt.top, common], env });
  return { at: { ...at, timeout: FILTER_MS }, common, working: workingFilters(mine), wanted: wantedFilters(all), undone: undoneFilters(all), near, bot: botGit(opts, common, gitRun, verifyWith(wt)) };
}
/**
 * 막 꺼낸 파일의 인덱스를 다음 초에 한 번 더 써요(길어야 1초). 봇의 git 이 풀지 못한 파일(git-crypt 등)은 잠긴 채예요. 시스템 설정을 읽는 에이전트의
 * git add -A 가 인덱스와 같은 초의 그 파일을 다시 견주면 잠긴 내용을 한 번 더 잠가 담아요. 그런 필터가 없으면 기다리지 않아요.
 * bare: LFS 필터를 끄고 꺼냄(lfsOff).
 */
async function settleLocked(wt, { bare, ...o }) {
  const since = Date.now();
  const { at, working, wanted } = await filterPlace(wt, o);
  if (bare || [...wanted].some((n) => n !== 'lfs' && !working.has(n))) await steadyIndex(at, since);
}
/** 끝낼 때의 필터 확인(botFilters.mjs) → { hold: 커밋하기 전, sent(heads): 올리기 전 } */
function filtersOf(wt, o) {
  let got;
  const place = () => (got ||= filterPlace(wt, o));
  const base = wt.root || wt.base;
  return {
    hold: async (broken) => { const { at, ...rest } = await place(); return holdFiltered(at, { ...rest, base, broken }); },
    sent: async (heads) => { const { at, ...rest } = await place(); return sentFiltered(at, { ...rest, base, heads, list: (a, _base, tips) => newCommits(a, wt.base, tips) }); },
  };
}

/** PATH 의 git-lfs → { file, mark(어느 파일인지, 실행 전과 견줌) } 또는 null. 저장소와 작업 폴더 안의 것은 쓰지 않아요. */
function lfsProgram(wt, env = process.env) {
  const away = [wt.dir, wt.top].filter(Boolean).map((d) => { try { return realpathSync(d); } catch { return resolve(d); } });
  for (const dir of String(env.PATH || '').split(':')) {
    if (!isAbsolute(dir)) continue;
    const file = join(dir, 'git-lfs');
    try {
      const real = realpathSync(file);
      const s = statSync(real, { bigint: true });
      if (!s.isFile()) continue;
      accessSync(real, C.X_OK);
      return away.some((d) => real.startsWith(`${d}/`)) ? null : { file, mark: [file, real, s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join('|') };
    } catch { /* 다음 자리 */ }
  }
  return null;
}
/** git-lfs 를 지웠는데 설정만 남은 Mac: 필터가 required 라 꺼내기부터 실패해요. 그때 LFS 필터를 끄는 -c 인자(LFS 파일은 포인터로 꺼내짐), 아니면 [] */
async function lfsOff(run, wt, opts) {
  if (lfsProgram(wt, opts.env)) return [];
  const command = await run(['config', '--get-regexp', '^filter\\.lfs\\.(process|smudge)$'], opts).catch(() => '');
  return /^filter\.lfs\.\w+ git-lfs /m.test(command) ? ['process=', 'smudge=', 'required=false'].flatMap((v) => ['-c', `filter.lfs.${v}`]) : [];
}
const LFS_PUSH_MS = 30 * 60e3; // 큰 파일은 오래 걸려요
/**
 * 올릴 커밋(head)의 LFS 원본을 주인의 git-lfs 와 로그인으로 원격에 올려요(훅을 꺼서 git push 가 대신 해 주지 않음). → '' 또는 올리지 않은 까닭의 코드.
 * git 을 거치지 않고 바로 불러요: git 은 git-lfs 가 없으면 alias.lfs 를 실행해요. 실행 중에 생기거나 바뀐 git-lfs 는 쓰지 않아요.
 * 보낼 곳을 정하는 것(lfs.* · remote.* · url.* 설정)은 스냅숏이 보고, 저장소에 든 .lfsconfig 는 여기서 실행 전 커밋의 것과 견줘요.
 */
async function uploadLfs(wt, head, { gitRun, rawGit, verify, tool, helpers, opts }) {
  const program = lfsProgram(wt, opts.env);
  if (!program || program.mark !== wt.lfs) return 'lfsNoTool';
  const oid = (rev) => gitRun(['rev-parse', '--verify', '--quiet', `${rev}:.lfsconfig`], opts).catch(orElse(''));
  const [was, now] = [await oid(wt.root || wt.base), await oid(head)];
  let disk = null;
  try { disk = readFileSync(join(wt.dir, '.lfsconfig'), 'utf8'); } catch { /* 없음 */ }
  const same = (text) => text.replaceAll('\r\n', '\n').trim();
  if (was !== now || (was ? disk === null || same(disk) !== same(await gitRun(['cat-file', 'blob', was], opts).catch(orElse(''))) : disk !== null)) return 'lfsMoved';
  const hooks = await guardHooks(rawGit, opts, verify); // 부르기 바로 앞에서 설정을 다시 봐요(e.problem 이면 그대로 던져 멈춤)
  try { await tool(program.file, ['push', 'origin', head], { ...opts, timeout: LFS_PUSH_MS, config: helpers, hooks }); return ''; } catch { return 'pushLfs'; }
}

/** worktree 폴더의 .git 이 가리키는 gitdir(절대 경로). 파일이 아니거나 모양이 다르면 ''. 파일 전체가 한 줄이어야 해요: git 은 뒤의 줄까지 경로로 읽어 우리와 다른 곳을 봐요. */
export function gitdirOf(dir) {
  try {
    const p = resolve(dir, '.git');
    if (!lstatSync(p).isFile()) return '';
    const m = /^gitdir: ([^\r\n\0\uFFFD]+)\n?$/.exec(readFileSync(p, 'utf8'));
    return m ? (isAbsolute(m[1]) ? resolve(m[1]) : resolve(dir, m[1])) : '';
  } catch { return ''; }
}

// 끝의 -t<n>: 같은 실행을 다시 받았는데 앞 시도의 브랜치에 커밋이 남아 있을 때 붙이는 시도 번호(보안 리뷰 L1)
export const SVC_BRANCH_RE = /^ohabout\/sb[0-9]{1,15}-(?:[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?-)?r[0-9]{1,15}(?:-t[2-9])?$/;
const TRIES = 9;

/** 원격 주소의 호스트(소문자). https://·ssh://·git@host:path 꼴. 로컬 경로면 '' */
export function remoteHost(url) {
  const u = String(url || '').trim();
  let m = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]*@)?(\[[^\]]+\]|[^/:?#]+)/i.exec(u);
  if (m) return /^file$/i.test(u.split(':')[0]) ? '' : m[1].toLowerCase();
  m = /^(?:[^@/\s]+@)?([^:/\s]+):(?!\/)/.exec(u);
  return m ? m[1].toLowerCase() : '';
}
/** 원격 주소의 저장소 경로(owner/repo, .git 뺌) */
export function remotePath(url) {
  const u = String(url || '').trim();
  const m = /^[a-z][a-z0-9+.-]*:\/\/[^/]+\/(.+)$/i.exec(u) || /^(?:[^@/\s]+@)?[^:/\s]+:(?!\/)(.+)$/.exec(u);
  return m ? m[1].replace(/\.git\/?$/, '').replace(/\/+$/, '') : '';
}
/** 호스트로 PR 을 만들 곳: github(github.com·GHES github.*) · gitlab(gitlab.com·gitlab.* 등) · '' (보안 리뷰 L3: 주소 글 전체가 아니라 호스트의 낱말로) */
export function forgeOf(host) {
  const h = String(host || '').toLowerCase();
  if (h === 'github.com' || /(?:^|\.)github(?:[.-]|$)/.test(h)) return 'github';
  if (h === 'gitlab.com' || /(?:^|[.-])gitlab(?:[.-]|$)/.test(h)) return 'gitlab';
  return '';
}
const FALLBACK_NAME = 'ohabout 서비스 봇'; // hangul-ok: git commit author/subject/body (leaves the device)
const FALLBACK_EMAIL = 'svc-bot@ohabout.invalid';
const TITLE_MAX = 72;
const BODY_MAX = 60000;

/** 브랜치 이름: 영문 소문자·숫자 슬러그(없으면 빼고) + 실행 번호(같은 이름이 겹치지 않게) */
export function branchOf(botId, runId, hint = '') {
  const slug = String(hint || '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/g, '');
  const name = `ohabout/sb${Number(botId)}-${slug ? `${slug}-` : ''}r${Number(runId)}`;
  if (!SVC_BRANCH_RE.test(name)) throw localError(tr('main.worktree.branchNameIsntValid'));
  return name;
}

// 굳힌 환경에 git 설정을 더 얹어요. config: ['-c', '키=값', …]
function withConfig(env, config = []) {
  const out = { ...env };
  for (const pair of config.filter((x) => x !== '-c')) {
    const n = Number(out.GIT_CONFIG_COUNT), eq = pair.indexOf('=');
    Object.assign(out, { [`GIT_CONFIG_KEY_${n}`]: pair.slice(0, eq), [`GIT_CONFIG_VALUE_${n}`]: pair.slice(eq + 1), GIT_CONFIG_COUNT: String(n + 1) });
  }
  return out;
}
/** 외부 명령(gh·glab·git-lfs) 실행: 표준 출력(앞뒤 공백 뺌). 실패하면 stderr 끝을 붙여 던져요. hooks: 이미 모은 끌 훅 이름들(없으면 여기서 모음). config: 그것이 부르는 git 에 더 줄 설정(-c 인자들) */
export async function runTool(cmd, args, { cwd, env = process.env, timeout = 120e3, hooks = null, config = [] } = {}) {
  const off = hooks || await guardHooks(gitDefault, { cwd, env });
  return new Promise((done, fail) => {
    execFile(cmd, args, { cwd, env: { ...withConfig(hardenedEnv(env, off), config), GH_PROMPT_DISABLED: '1', NO_COLOR: '1' }, timeout, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) { error.stderr = String(stderr || '').slice(-2000); fail(error); } else done(String(stdout || '').trim());
    });
  });
}

// 커밋의 파일 표: 줄마다 '모드 종류 해시\t경로'(하위 모듈의 가리킴은 160000 commit). 바이트 그대로 읽어 이름이 달라도 구별해요
const treeOf = (run, rev, opts) => run(['ls-tree', '-r', '-z', '--full-tree', rev], { ...opts, encoding: 'latin1', maxBuffer: 256 * 1024 * 1024 });
const treeMark = (tree) => createHash('sha256').update(String(tree), 'latin1').digest('hex');
/** 두 파일 표(treeOf)에서 달라진 경로들(더함·고침·지움·모드·하위 모듈의 가리킴) */
export function treeChanges(before, now) {
  const read = (s) => new Map(String(s).split('\0').filter(Boolean).map((l) => { const i = l.indexOf('\t'); return [l.slice(i + 1), l.slice(0, i)]; }));
  const [a, b] = [read(before), read(now)];
  return [...new Set([...a.keys(), ...b.keys()])].filter((p) => a.get(p) !== b.get(p)).map((p) => textOf(p).text).sort();
}

const originOf = async (run, opts) => {
  const origin = await run(['remote', 'get-url', 'origin'], opts).catch(() => '');
  const pushUrl = origin ? await run(['remote', 'get-url', '--push', 'origin'], opts).catch(() => '') : '';
  return { origin, pushUrl, host: remoteHost(origin) };
};

// 주인의 설정(status.* · diff.ignoreSubmodules)에 따라 새 파일이나 하위 모듈이 빠지지 않게 다 적어요
const STATUS = ['status', '--porcelain', '-z', '--no-renames', '--untracked-files=all']; // 하위 저장소는 nestedRepos 가 따로 봐요

/**
 * 새 worktree 를 만들어요(저장소의 지금 HEAD 에서 새 브랜치). → { top, dir, branch, base, … }
 * 파일을 꺼내기 전에(필터가 돌 수 있음) 앞의 봇 실행이 바꿔 놓고 확인받지 않은 설정이 없는지 봐요. 허용하지 않으면 code 'git_config' 로 던져요.
 * 그 자리에 폴더가 있으면(같은 실행을 다시 받음) 지우지 않고 clear() 로 비워 달라고 해요. 그래도 있으면 열지 않고 code 'tree_busy' 로 던져요.
 * trust: GitTrust.run 의 결과(gitTrust.mjs, 없으면 묻지 않음). 연 뒤에는 부른 쪽이 치울 때 trust.end 를 불러요.
 * from: 새 브랜치 대신 이어 고칠 브랜치(lookBranch 의 답). 그 끝이 확인한 것과 다르면 열지 않아요.
 * @param {{ repo:string, dir:string, branch:string, from?:object, gitRun?:Function, env?:object, trust?:object, clear?:() => Promise<void> }} o
 */
export async function openWorktree({ repo, dir, branch, from = null, gitRun = gitDefault, env, trust = null, clear = null }) {
  if (!SVC_BRANCH_RE.test(from ? from.branch : branch)) throw localError(tr('main.worktree.branchNameIsntValid'));
  if (!repo || !existsSync(repo)) throw Object.assign(localError(tr('main.worktree.couldntFindBotsRepository')), { code: 'repo_missing' });
  const run = svcGit(gitRun);
  const opts = (cwd) => ({ cwd, ...(env ? { env } : {}) });
  const top = await run(['rev-parse', '--show-toplevel'], opts(repo)).catch((e) => { if (e?.code === 'git_unchecked') throw e; return ''; });
  if (!top) throw Object.assign(localError(tr('main.worktree.botsRepositoryIsntGit')), { code: 'repo_not_git' });
  const base = await run(['rev-parse', '--verify', 'HEAD^{commit}'], opts(top));
  await clear?.();
  if (lstatSync(dir, { throwIfNoEntry: false })) throw Object.assign(localError(tr('bots.fail.tree_busy')), { code: 'tree_busy' });
  mkdirSync(dirname(dir), { recursive: true, mode: 0o700 });
  // 같은 실행을 다시 받았으면(앱 종료·임대 상실 뒤, 보안 리뷰 L1) 앞 시도의 브랜치가 남아 있어요.
  // 커밋이 없고 다른 worktree 가 쓰지 않으면 지우고 같은 이름을 다시 쓰고, 커밋이 있으면 남겨 두고 -t2… 를 붙여요.
  // 기록은 이 자리의 것만 빼요: prune 은 휴지통에 넣으려고 이름을 바꾼 다른 작업의 기록까지 빼요
  await forgetWorktree({ top, dir }, { gitRun, env }).catch(() => {});
  const used = await run(['worktree', 'list', '--porcelain'], opts(top)).catch(() => '');
  let name = from ? from.branch : branch;
  for (let t = 1; !from; t++) {
    name = t === 1 ? branch : `${branch}-t${t}`;
    if (!SVC_BRANCH_RE.test(name) || t > TRIES) throw Object.assign(localError(tr('main.worktree.noMoreBranchesMade')), { code: 'branch_exists' });
    const exists = await run(['rev-parse', '--verify', '--quiet', `refs/heads/${name}`], opts(top)).then(Boolean, () => false);
    if (!exists) break;
    const extra = Number(await run(['rev-list', '--count', `${base}..refs/heads/${name}`], opts(top)).catch(() => '1')) || 0;
    if (!extra && !`${used}\n`.includes(`branch refs/heads/${name}\n`)) { await run(['branch', '-D', name], opts(top)); break; }
  }
  if (from && !from.make) {
    await run(['worktree', 'add', '--no-checkout', '--', dir, name], { ...opts(top), env: { ...(env || process.env), LANGUAGE: 'en' } })
      .catch((e) => { throw /already (?:used by|checked out)/i.test(e?.stderr) ? Object.assign(localError(tr('bots.fail.branch_open', { branch: name })), { code: 'branch_open', branch: name }) : e; });
  } else await run(['worktree', 'add', '--no-checkout', '-b', name, '--', dir, from ? from.start : base], opts(top));
  // 에이전트가 돌기 전의 모습: worktree 의 gitdir, 지켜보는 설정, 파일 표, 원격 주소(보안 리뷰 L3: 끝날 때 다르면 멈춤)
  const wt = { top, dir, branch: name, base, gitdir: gitdirOf(dir), config: null, ...(from ? { base: from.base, root: from.root, start: from.start, out: from.out, pr: from.pr, made: from.made } : {}) };
  // 이 실행 전부터 있던 것: 봇이 HEAD 기록에 무엇을 적어도 여기 든 커밋은 봇의 것으로 세지 않아요(botCommits)
  wt.tips = lines(await run(['for-each-ref', '--sort=-committerdate', `--count=${HAD_MAX}`, '--format=%(objectname)', 'refs/heads'], opts(top)).catch(() => ''));
  let begun = false;
  try {
    if (from && await run(['rev-parse', '--verify', 'HEAD^{commit}'], opts(dir)) !== from.start) throw new Error('branch moved');
    const entries = await configEntries(run, dir, env);
    begun = !trust || await trust.begin({ top, entries, read: (at) => configEntries(run, at, env) });
    if (!begun) throw Object.assign(localError(tr('bots.fail.git_config')), { code: 'git_config' });
    wt.config = configPrint(entries);
    // 묻는 사이 또 바뀌었으면 꺼내지 않아요(verify)
    const off = await lfsOff(run, wt, opts(dir));
    const checked = svcGit(gitRun, { helpers: [...await systemAttributes(gitRun, top, env || process.env), ...off], verify: verifyWith(wt) });
    await checked(['reset', '--hard', '--quiet'], opts(dir));
    await settleLocked(wt, { gitRun, env, bare: off.length > 0 }).catch(() => {});
    Object.assign(wt, { attributes: infoAttributes(wt.gitdir), lfs: lfsProgram(wt, env)?.mark || '' });
    // 부분 복제(partial clone)면 없는 트리를 주인의 ssh·자격 증명으로 받아 와야 해서 가두지 않아요(에이전트가 돌기 전, 확인한 설정)
    // tree 는 커서 적어 두지 않고(pendingRun.mjs 는 JSON) 해시만 남겨요. 이어서 할 때는 다시 읽어 맞는지 봐요
    const tree = await treeOf(checked, wt.base, { ...opts(dir), programs: true });
    Object.defineProperty(wt, 'tree', { value: tree, enumerable: false });
    wt.treeMark = treeMark(tree);
  } catch (e) {
    // 에이전트가 돌기 전이라 이 실행이 바꾼 것은 없어요. 묻는 사이 또 바뀌어 멈췄으면(problem) 표시를 남겨 다음에 그것을 물어요
    if (begun) trust?.end({ top, same: !e?.problem });
    await closeWorktree(wt, { keepBranch: false, gitRun, env });
    throw e?.problem ? Object.assign(localError(tr('bots.fail.git_config')), { code: 'git_config' }) : e;
  }
  return Object.assign(wt, await originOf(run, opts(dir)));
}

/**
 * 에이전트가 돈 뒤, 실행기가 이 worktree 에서 git 을 부르기 전에 볼 것. → 문제 한 줄 또는 ''
 * gitdir 이 바뀌었거나, 설정이 처음과 다르면(해가 없다고 아는 키는 빼고) 커밋·push 하지 않아요.
 */
export async function worktreeProblem(wt, { gitRun = gitDefault, env } = {}) {
  return (await worktreeProblemCode(wt, { gitRun, env })).text;
}
/** 실행이 끝난 자리의 git 설정: 'same'(확인한 그대로) · 'changed' · 'unknown'(읽지 못함). worktree 를 지우기 전에 봐요 */
export async function configLeft(wt, { gitRun = gitDefault, env } = {}) {
  if (typeof wt?.config !== 'string') return 'unknown';
  // .git 이 바꿔치기됐으면 worktree 대신 원래 저장소에서 읽을 수도 없어요(config.worktree 가 빠져요): 모르는 것으로
  if (gitdirOf(wt.dir) !== wt.gitdir) return 'unknown';
  const now = await configEntries(svcGit(gitRun), wt.dir, env).catch(() => null);
  return !now ? 'unknown' : configChanged(wt.config, now) ? 'changed' : 'same';
}

// 관리 폴더에 있으면 사람이나 봇이 아직 쓰는 중: 잠금, 끝내지 않은 리베이스·병합·체리픽·되돌리기·이분 탐색
const BUSY = ['locked', 'rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG'];
/**
 * 멈춘 실행의 작업 폴더에 지우면 사라질 것이 있는지: 커밋하지 않은 파일(git status 에 나오지 않게 숨긴 것도), 어느 브랜치에도 없는 커밋(떠난 자리에서 한 것도), 하위 저장소, 하다 만 일(BUSY). 볼 수 없으면 있는 것으로 봐요.
 * git 이 무시하는 파일은 ignored 일 때만 세요(휴지통이 아니라 지울 때). 확인받지 못한 설정의 필터·훅이 돌지 않게 끄고 Seatbelt 안에서 봐요(workspaceGit.mjs).
 */
export async function workLeft(wt, gitRun, env, { ignored = false } = {}) {
  const look = (args, opts = {}) => worktreeGit(gitRun, { mode: 'worktree', dir: wt.dir, common: resolve(wt.gitdir, '../..'), gitdir: wt.gitdir }, args, { ...opts, ...(env ? { env } : {}) });
  try {
    if (BUSY.some((n) => existsSync(join(wt.gitdir, n)))) return true;
    // 새 파일을 보이지 않게 해 둔 설정(status.showUntrackedFiles)이어도 세고, 하위 저장소 안은 status 가 보지 않으니 있기만 해도 남겨요
    if (await look(['status', '--porcelain', '--untracked-files=all', ...(ignored ? ['--ignored'] : [])]) || (await nestedRepos(look, { cwd: wt.dir })).length || await hiddenWork(look, wt.dir)) return true;
    const log = join(wt.gitdir, 'logs', 'HEAD');
    const been = existsSync(log) ? readFileSync(log, 'utf8').split('\n').map((l) => l.split(' ')[1]).filter((c) => /^[0-9a-f]{40,64}$/.test(c || '')) : [];
    return await look(['rev-list', '--count', ...new Set(['HEAD', ...been]), '--not', '--branches']) !== '0';
  } catch { return true; }
}
/** skip-worktree(S)·assume-unchanged(소문자)로 숨긴 파일 가운데 디스크의 내용이 담긴 것과 다른 것이 있는지. 디스크에 없는 것(드문드문 꺼낸 폴더)은 잃을 것이 없어요 */
async function hiddenWork(look, dir) {
  const rows = (await look(['ls-files', '-v', '--stage', '-z'], { maxBuffer: 256 * 1024 * 1024 })).split('\0').map((l) => /^[Sa-z] (\d+) ([0-9a-f]+) \d\t([^]+)$/.exec(l)).filter(Boolean);
  for (const [, mode, sha, name] of rows) if (mode !== '160000' && !(await sameBlob(join(dir, name), sha))) return true;
  return false;
}
/**
 * 폴더를 치우기 전에, 어느 브랜치에도 없는 커밋(브랜치를 떠나 한 것)을 새 브랜치로 남겨요: 저장소의 기록과 함께 HEAD 기록도 없어져 찾을 길이 사라져요.
 * 커밋을 고쳐 쓰기(--amend) 전의 것은 빼요. → 모두 남겼는지. 볼 수 없거나 하나라도 남기지 못하면 false
 */
export async function keepLoose(wt, { gitRun = gitDefault, env } = {}) {
  const more = env ? { env } : {};
  const look = (args) => worktreeGit(gitRun, { mode: 'worktree', dir: wt.dir, common: resolve(wt.gitdir, '../..'), gitdir: wt.gitdir }, args, more);
  try {
    const head = (await look(['rev-parse', '--verify', 'HEAD^{commit}'])).trim();
    const log = join(wt.gitdir, 'logs', 'HEAD');
    const lines = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter((l) => /^[0-9a-f]{40,64} [0-9a-f]{40,64} /.test(l)) : [];
    const redone = new Set(lines.filter((l) => /\tcommit \(amend\)/.test(l)).map((l) => l.split(' ')[0]));
    // 새것부터 보면, 그 앞의 커밋들은 이미 그 브랜치에 들어 있어요
    for (const c of new Set([head, ...lines.map((l) => l.split(' ')[1]).reverse().filter((x) => !redone.has(x))])) {
      if ((await look(['rev-list', '--count', c, '--not', '--branches'])).trim() !== '0' && !(await newBranch(svcGit(gitRun), wt, c, { cwd: wt.top, ...more }))) return false;
    }
    return true;
  } catch { return false; }
}
/** 멈춘 실행의 커밋이 이미 들어 있는 브랜치들: 실행 브랜치와, 봇이 여기서 커밋한 지금 브랜치. 볼 수 없으면 [] */
async function workBranches(wt, gitRun, env) {
  const look = async (args) => { try { return await worktreeGit(gitRun, { mode: 'worktree', dir: wt.dir, common: resolve(wt.gitdir, '../..'), gitdir: wt.gitdir }, args, env ? { env } : {}); } catch { return ''; } };
  const out = [];
  if (Number(await look(['rev-list', '--count', `${wt.start || wt.base}..refs/heads/${wt.branch}`]))) out.push(wt.branch);
  const on = /^refs\/heads\/([\s\S]+)$/.exec(await look(['symbolic-ref', '--quiet', 'HEAD']))?.[1];
  if (on && on !== wt.branch) {
    // 주인의 브랜치로 옮기기만 한 것은 빼요: 이 worktree 의 HEAD 기록에 그 커밋을 만든 줄이 있을 때만
    const head = await look(['rev-parse', '--verify', 'HEAD^{commit}']);
    let log = '';
    try { log = readFileSync(join(wt.gitdir, 'logs', 'HEAD'), 'utf8'); } catch { /* 기록 없음 */ }
    if (head && log.split('\n').some((l) => l.split(' ')[1] === head && /\tcommit\b/.test(l))) out.push(on);
  }
  return out;
}
/** 남긴 작업 폴더를 부르는 이름(봇 폴더 안의 자리) */
const folderName = (wt) => `${basename(dirname(wt.dir))}/${basename(wt.dir)}`;
// 필터·LFS 때문에 브랜치에만 남긴 것의 결과 칸들. 글은 사전의 것(다른 코드처럼 한국어로)
const koNote = createI18n('ko').t;
const noteOf = (code, params) => ({ note: koNote(`main.worktree.note.${code}`, params), code, params });
const KIND_CODE = { lock: '', lfs: 'Lfs', other: 'Other' }; // 막은 까닭(botFilters.mjs kindOf)마다 글이 달라요: filterLeft·filterLeftLfs·filterLeftOther 처럼
const NAMES_SHOWN = 3;
const shownNames = (names) => ({ files: names.slice(0, NAMES_SHOWN).map(fileShown).join(', '), more: Math.max(0, names.length - NAMES_SHOWN) });

// 문제 한 줄과 그 코드(main.worktree.note.<code> 문장과 짝). 문제가 없으면 { code: '', text: '' }
const BLOCK_TEXT = {
  blockedGitdir: 'worktree 의 .git 이 처음 만든 곳을 가리키지 않아요', // hangul-ok: run card note / reason posted to the room (Part A notes)
  blockedNoConfig: '실행 전 git 설정을 확인하지 못했어요', // hangul-ok: run card note / reason posted to the room (Part A notes)
  blockedConfigUnreadable: 'git 설정을 읽지 못했어요', // hangul-ok: run card note / reason posted to the room (Part A notes)
  blockedConfigChanged: 'git 설정(원격·자격 증명·필터 등)이 실행 중에 바뀌었어요', // hangul-ok: run card note / reason posted to the room (Part A notes)
  blockedSubmodule: '작업 폴더 안에 든 다른 저장소의 이름을 확인하지 못했어요', // hangul-ok: run card note / reason posted to the room (Part A notes)
  blockedOrigin: '원격 저장소(origin) 주소가 실행 중에 바뀌었어요', // hangul-ok: run card note / reason posted to the room (Part A notes)
};
const problemOf = (code) => ({ code, text: BLOCK_TEXT[code] });
const stopFor = (code) => Object.assign(new Error(BLOCK_TEXT[code]), { problem: problemOf(code) });
async function worktreeProblemCode(wt, { gitRun = gitDefault, env } = {}) {
  if (!wt?.gitdir || gitdirOf(wt.dir) !== wt.gitdir) return problemOf('blockedGitdir');
  if (typeof wt.config !== 'string') return problemOf('blockedNoConfig');
  const run = svcGit(gitRun);
  const opts = { cwd: wt.dir, ...(env ? { env } : {}) };
  const now = await configEntries(run, wt.dir, env).catch(() => null);
  if (now === null) return problemOf('blockedConfigUnreadable');
  if (configChanged(wt.config, now)) return { ...problemOf('blockedConfigChanged'), entries: now };
  if (wt.attributes !== undefined && infoAttributes(wt.gitdir) !== wt.attributes) return problemOf('blockedConfigChanged'); // entries 가 없어 묻지 않고 멈춰요: 물음은 설정만 보여 줘요
  if (typeof wt.origin === 'string') {
    const now = await originOf(run, opts);
    if (now.origin !== wt.origin || now.pushUrl !== (wt.pushUrl || '') || now.host !== (wt.host || '')) return problemOf('blockedOrigin');
  }
  return { code: '', text: '' };
}

/** 부르기 바로 앞의 확인(guardHooks 의 verify): gitdir 이나 설정이 실행 전과 다르면 e.problem 을 붙여 던져요 */
export const verifyWith = (wt) => (entries) => {
  const code = gitdirOf(wt.dir) !== wt.gitdir ? 'blockedGitdir' : !entries ? 'blockedConfigUnreadable' : configChanged(wt.config, entries) ? 'blockedConfigChanged' : '';
  if (code) throw stopFor(code);
};
// 멈춤(e.problem)은 넘기고 그 밖의 실패만 v 로
const orElse = (v) => (e) => { if (e?.problem) throw e; return v; };

/**
 * 작업 폴더 안에서 .git 이 든 gitlink 경로들. git add 가 그 안에서 git status 를 띄워 그 저장소의 설정(필터)대로 명령을 돌릴 수 있어 빼요.
 * 빼는 인자가 맞지 않을 이름이면 멈춰요: UTF-8 이 아닌 바이트(U+FFFD), NFC 가 아닌 이름(macOS git 은 인자를 NFC 로 바꿔 색인의 이름과 어긋남).
 */
export async function nestedRepos(gitRun, opts) {
  const out = await gitRun(['ls-files', '--stage', '-z'], { ...opts, maxBuffer: 256 * 1024 * 1024 });
  const links = out.split('\0').map((l) => /^160000 [0-9a-f]+ \d\t([\s\S]+)$/.exec(l)?.[1]).filter(Boolean);
  if (links.some((p) => p.includes('\uFFFD'))) throw stopFor('blockedSubmodule');
  const nested = links.filter((p) => existsSync(resolve(opts.cwd, p, '.git')));
  if (nested.some((p) => p !== p.normalize('NFC'))) throw stopFor('blockedSubmodule');
  return nested;
}

/** git 이 그 주소를 이 Mac 의 폴더로 읽는지(file:// 이거나, 첫 '/' 앞에 ':' 이 없는 것) */
export function localRemote(url) {
  const u = String(url || '');
  if (/^file:\/\//i.test(u)) return true;
  const colon = u.indexOf(':');
  const slash = u.indexOf('/');
  return !!u && (colon < 0 || (slash >= 0 && slash < colon));
}
const sq = (s) => `'${String(s).replaceAll("'", "'\\''")}'`;
/**
 * origin 이 이 Mac 의 폴더일 때 push 의 --receive-pack 에 줄 명령(git 이 sh 로 돌려요). 받는 쪽 git 은 우리 환경을 물려받지 않아
 * 그 저장소의 hooks/ 와 설정 훅이 앱 권한으로 돌아요. 그래서 훅을 끄고(파일 훅·설정 훅 이름마다) Seatbelt 안에서 git 말고는 실행하지 못하게 해요.
 * 올리는 것 자체는 그대로 돼요. 그 저장소의 설정을 읽지 못하면 이름 끄기 없이 Seatbelt 만으로 막아요.
 * sub: 원격의 가지를 물을 때(ls-remote --upload-pack)는 'upload-pack'.
 */
export async function localReceiver(gitRun, url, { cwd, env } = {}, sub = 'receive-pack') {
  let path = String(url);
  if (/^file:\/\//i.test(path)) { path = path.slice(7).replace(/^[^/]*/, ''); try { path = decodeURIComponent(path); } catch {} }
  const hooks = await guardHooks(gitRun, { cwd: resolve(cwd, path), env }).catch(() => []);
  const { file, args } = sandboxedGit([...HARDEN_ARGS, sub]);
  return [...Object.entries(hardenedEnv({}, hooks)).map(([k, v]) => `${k}=${sq(v)}`), sq(file), ...args.map(sq)].join(' ');
}

/** PR/MR 주소에서 번호 */
export function prOf(text) {
  const m = /(?<!https?:\/\/\S*?)(https?:\/\/\S+?\/(?:pull|merge_requests)\/(\d+))\b/.exec(String(text || ''));
  return m ? { url: m[1], number: Number(m[2]) } : null;
}

/**
 * CI·빌드 스크립트·저장소 설정 파일(바뀌면 push 전에 늘 주인 확인, 보안 리뷰 H1): CI 작업 흐름·.git* 파일(.gitattributes·.gitmodules·.github/ 등)과,
 * CI 가 돌리는 파일(H1 남은 것): package.json(scripts)·Makefile·*.mk·scripts/**·ci/**·.husky/·justfile·Taskfile·Rakefile·Gradle·Maven·
 * pyproject·setup.py·tox·nox·build.rs·Dockerfile·compose·pre-commit·lefthook·.npmrc·.yarnrc. 작업 흐름이 그대로여도 이 파일을 고치면 CI 가 비밀값과 함께 돌려요.
 */
export const CI_PATH_RE = /(?:^|\/)(?:\.github\/workflows\/|\.gitlab-ci\.ya?ml$|\.circleci\/|Jenkinsfile[^/]*$|\.buildkite\/|azure-pipelines\.ya?ml$|bitbucket-pipelines\.ya?ml$|\.travis\.ya?ml$|\.drone\.ya?ml$|\.woodpecker(?:\.ya?ml$|\/)|\.git[^/]*(?:\/|$))|(?:^|\/)(?:package\.json|(?:GNU)?[Mm]akefile|[^/]+\.mk|justfile|Justfile|Taskfile(?:\.dist)?\.ya?ml|Rakefile|(?:build|settings)\.gradle(?:\.kts)?|gradlew|pom\.xml|pyproject\.toml|setup\.(?:py|cfg)|tox\.ini|noxfile\.py|build\.rs|Dockerfile[^/]*|(?:docker-)?compose[^/]*\.ya?ml|\.pre-commit-config\.ya?ml|lefthook\.ya?ml|\.npmrc|\.yarnrc(?:\.yml)?)$|^(?:scripts|ci|\.husky|\.ci)\//;
export const ciPaths = (files = []) => files.filter((f) => CI_PATH_RE.test(f));

/**
 * 끝: 커밋하지 않은 것을 커밋하고, 커밋이 있으면 push 한 뒤 PR/MR 을 만들어요.
 * → { commits, files, branch, pushed, pr: { url, number } | null, note, changed: string[], held?, blocked?, keepDir?, error? } (note: PR 을 만들지 못한 까닭 등, 사람에게 보일 한 줄)
 * keepDir: 지우면 사라질 작업이 있어 worktree 를 남겨야 해요(부른 쪽이 closeWorktree 를 부르지 않아요).
 * steps: 같은 요청을 다시 받았을 때 이어서 하기(pendingRun.mjs { did, mark }). 앞 시도가 같은 커밋을 올리기 시작했으면(주인이 허용한 뒤) 다시 묻지 않고, 끝냈으면 PR 만 이어 가고, PR 이 이미 있으면 그것을 써요.
 * error: 커밋하거나 확인하지 못한 까닭(기록에만). approve(바뀐 파일 목록, { moved, unsure, secret, own, titles, ownUnsure, ownFiles, ownUnseen }): push 전에 부름. moved·unsure·secret: sentFiltered 의 것, own: 함께 올라가는 봇이 만들지 않은 커밋 수(있을 때만), titles: 그 제목 몇 개, ownUnsure: 누가 만들었는지 확인하지 못한 것이 있음, ownFiles: 그 가운데 목록에 없는 파일, ownUnseen: 그 파일을 다 보지 못함. false 면 push·PR 없이 브랜치에만 커밋해 둬요(held, 보안 리뷰 H1). 답을 기다리는 사이 목록이 달라지면 다시 물어요.
 * saw: 앱이 본 데까지를 적을 때 부름(seeTree). wt.seen: 앱이 꺼졌다 켜져 이어서 할 때, 앞에서 적어 둔 것
 * known: 이 봇이 같은 저장소의 다른 브랜치에 만들고 올리지 않은 커밋들(앱이 적어 둔 것). 봇의 것으로 세요.
 * declined: 주인이 봇의 커밋을 거절함. 앱도 커밋·push·PR 을 하지 않고, 고친 것이 있으면 작업 폴더째 남겨요(keepDir).
 * trust: openWorktree 와 같아요. 실행 중에 설정이 바뀌었으면 무엇이 바뀌었는지 보여 주고, 주인이 허용하면 이어서 끝내요.
 * git·gh·glab 을 부를 때마다 바로 앞에서 설정을 다시 보고, 실행 전과 다르면 거기서 멈춰요(blocked).
 * @param {{ top, dir, branch, base }} wt
 * @param {{ title:string, body:string, gitRun?:Function, tool?:Function, env?:object, approve?:(files:string[]) => Promise<boolean> }} o
 */
export async function finishWorktree(wt, o) {
  const at = { commits: 0, files: 0, changed: [], pushed: false, kind: 'PR' }; // 어디까지 했는지(멈췄을 때 사실대로 알리게)
  try { return await finishSteps(wt, o, at); } catch (e) {
    if (!e?.problem) throw e;
    const on = at.pushed ? wt.branch : at.branch || wt.branch;
    const keepDir = !at.pushed && await workLeft(wt, o.gitRun || gitDefault, o.env);
    const out = { commits: at.commits, files: at.files, ...(at.commits ? { changed: at.changed } : {}), branch: on, pushed: at.pushed, pr: null, blocked: true, ...(keepDir ? { keepDir } : {}) };
    if (at.pushed) return { ...out, note: `브랜치 ${wt.branch}를 올렸어요. git 설정이 도중에 바뀌어 ${at.kind}은 만들지 않았어요.`, code: 'prStopped', params: { branch: wt.branch, kind: at.kind } }; // hangul-ok: run card note / reason posted to the room (Part A notes)
    if (at.commits && !keepDir) return { ...out, note: `git 설정이 도중에 바뀌어 push 하지 않고 브랜치 ${on}에만 커밋했어요.`, code: 'pushStopped', params: { branch: on } }; // hangul-ok: run card note / reason posted to the room (Part A notes)
    const kept = keepDir ? folderName(wt) : '';
    const left = (await workBranches(wt, o.gitRun || gitDefault, o.env)).join(', ');
    return { ...out, note: `${e.problem.text}. 커밋·push 하지 않았어요.${left ? ` 이미 커밋한 것은 브랜치 ${left}에 남겨 뒀어요.` : ''}${kept ? ` 한 일은 지우지 않고 봇 폴더의 ${kept}에 남겨 뒀어요.` : ''}`, code: e.problem.code, params: { ...(left ? { left } : {}), ...(kept ? { kept } : {}) } }; // hangul-ok: run card note / reason posted to the room (Part A notes)
  }
}

const ASK_TIMES = 3; // 기다리는 사이 목록이 계속 달라지면 그만 물어요
const ANSWER_MS = 1000; // approve 가 이보다 오래 걸렸으면 사람이 답한 것이에요
/**
 * 올릴 커밋이 이 Mac 에 남을 브랜치 이름. 봇이 다른 브랜치로 옮겨 일했으면 실행 브랜치를 그 커밋까지 앞으로 옮기고(뒤에 있던 때만),
 * 갈라졌으면 실행 브랜치는 그대로 두고 봇이 있던 브랜치 이름을 돌려줘요. 브랜치를 떠나(분리된 HEAD) 커밋했으면 -t2… 브랜치를 새로 만들어요.
 * 어느 브랜치로도 남기지 못하면 ''.
 */
export async function keepOn(gitRun, wt, head, opts) {
  const ref = `refs/heads/${wt.branch}`;
  const tip = await gitRun(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], opts).catch(orElse(''));
  if (tip === head) return wt.branch;
  const ahead = tip ? Number(await gitRun(['rev-list', '--count', `${head}..${tip}`], opts).catch(orElse('1'))) : 0;
  if (!ahead) {
    const moved = await gitRun(['update-ref', ref, head, tip || '0'.repeat(head.length)], opts).then(() => true, orElse(false));
    if (moved) return wt.branch;
  }
  const on = /^refs\/heads\/([\s\S]+)$/.exec(await gitRun(['symbolic-ref', '--quiet', 'HEAD'], opts).catch(orElse('')))?.[1];
  if (on) return on;
  return newBranch(gitRun, wt, head, opts);
}
/** 그 커밋을 가리키는 -t2… 브랜치를 새로 만들어요. → 이름, 만들지 못하면 '' */
async function newBranch(gitRun, wt, head, opts) {
  const stem = wt.branch.replace(/-t[2-9]$/, '');
  for (let t = 2; t <= TRIES; t++) {
    const name = `${stem}-t${t}`; // 이미 있는 이름이면 update-ref 가 거절해요(처음 값이 0)
    if (SVC_BRANCH_RE.test(name) && await gitRun(['update-ref', `refs/heads/${name}`, head, '0'.repeat(head.length)], opts).then(() => true, orElse(false))) return name;
  }
  return '';
}

/** push 가 실패한 까닭(git 과 서버가 stderr 에 적은 글) → 결과 코드(main.worktree.note.<code>) */
export function pushProblem(stderr) {
  const s = String(stderr || '');
  if (/\bGH008\b|unknown Git LFS object|LFS objects? (?:are|is) missing/i.test(s)) return 'pushLfs';
  if (/authentication failed|could not read (?:username|password)|permission denied|permission to \S+ denied|access denied|terminal prompts disabled|repository not found|error: 40[13]\b|host key verification failed/i.test(s)) return 'pushFailed';
  if (/\((?:non-fast-forward|fetch first)\)/i.test(s)) return 'pushBehind'; // 원격에 우리에게 없는 커밋이 있음. 강제로 올리지 않아요
  if (/\[(?:remote )?rejected\]|hook declined|protected branch/i.test(s)) return 'pushRefused';
  return 'pushError';
}
const PUSH_NOTE = {
  pushFailed: (b) => `브랜치 ${b}를 올리지 못했어요(주인 git 로그인을 확인해 주세요).`, // hangul-ok: run card note / reason posted to the room (Part A notes)
  pushLfs: (b) => `Git LFS 파일이 원격 저장소에 없어 브랜치 ${b}를 올리지 못했어요. 이 Mac의 저장소에서 git push origin ${b}를 하면 함께 올라가요.`, // hangul-ok: run card note / reason posted to the room (Part A notes)
  pushRefused: (b) => `원격 저장소가 브랜치 ${b}를 받지 않았어요(저장소 규칙을 확인해 주세요).`, // hangul-ok: run card note / reason posted to the room (Part A notes)
  pushBehind: (b) => `원격 저장소의 브랜치에 다른 커밋이 있어 올리지 않았어요. 고친 것은 이 Mac의 브랜치 ${b}에 있어요.`, // hangul-ok: run card note / reason posted to the room (Part A notes)
  pushError: (b) => `브랜치 ${b}를 올리지 못했어요(인터넷 연결과 원격 저장소 주소를 확인해 주세요).`, // hangul-ok: run card note / reason posted to the room (Part A notes)
};

async function finishSteps(wt, { title, body, gitRun: rawGit = gitDefault, tool = runTool, env, approve = null, declined = false, trust = null, known = [], saw = () => {}, steps = { did: {}, mark() {} }, filters = filtersOf(wt, { gitRun: rawGit, env }) }, at) {
  const opts = { cwd: wt.dir, ...(env ? { env } : {}) };
  const subject = String(title || '').replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX) || `서비스 봇 작업 (${wt.branch})`; // hangul-ok: git commit author/subject/body (leaves the device)
  const again = !!steps.did.push; // 앞 시도가 올리기 시작함
  const up = steps.did.push?.commits ? steps.did.push : null; // 앞 시도가 다 올림: PR 만 남음
  if (up) {
    const forge = typeof wt.host === 'string' && typeof wt.origin === 'string' ? remotePath(wt.origin) && forgeOf(wt.host) : null; // null: 적어 두지 않아 모름
    const kind = forge === 'gitlab' ? 'MR' : 'PR';
    const known = { commits: up.commits, files: up.files, branch: wt.branch, pushed: true, note: '' };
    // PR 까지 적혀 있으면 할 일이 없어요. 그 뒤에 설정이 바뀌었거나 폴더가 없어졌어도 그 PR 이 결과예요
    if (steps.did.pr?.url) return { ...known, pr: { url: steps.did.pr.url, number: steps.did.pr.number } };
    if (wt.pr) return { ...known, pr: wt.pr }; // 이어 고친 브랜치의 열린 PR
    // 올린 뒤 작업 폴더가 없어짐: PR 을 만들었는지 확인할 자리가 없어 아는 것만 알려요
    if (!existsSync(wt.dir)) return { ...known, pr: null, ...(forge === '' ? noteOf('noForge', { branch: wt.branch }) : noteOf('noPrUrl', { branch: wt.branch, kind })) };
    Object.assign(at, { commits: up.commits, files: up.files, changed: [], branch: wt.branch, pushed: true, kind });
  }
  else if (again && !existsSync(wt.dir)) return { commits: 0, files: 0, branch: wt.branch, pushed: false, pr: null, ...noteOf('pushFailed', { branch: wt.branch }) };
  if (declined && !up) {
    const left = (await workBranches(wt, rawGit, env)).join(', ');
    const none = { commits: 0, files: 0, branch: '', pushed: false, pr: null, note: '' };
    const kept = await workLeft(wt, rawGit, env) ? folderName(wt) : ''; // 다 커밋돼 있으면 폴더에 남길 것이 없어요(커밋은 브랜치에 남음)
    return left || kept ? { ...none, ...(kept ? { keepDir: true } : {}), ...noteOf('commitDeclined', { ...(kept ? { kept } : {}), ...(left ? { left } : {}) }) } : none;
  }
  // 설정을 묻거나 멈추기 전에 먼저: 봇이 앞의 커밋을 고쳐 썼거나 뺐으면(amend·rebase·reset) 시작한 끝 위에 다시 얹어요. 바꾼 내용은 작업 폴더에 그대로 있어 아래에서 커밋해요
  const unheld = up ? null : await holdStart(svcGit(rawGit), wt, { ...opts, cwd: wt.top }, { lay: true }).then(() => null, (e) => e);
  if (wt.seen) seeAgain(wt); // 꺼졌다 켜져 이어서 끝냄
  // 실행기의 git 을 부르기 전에(status·add 가 filter 를 돌 수 있음) worktree·설정·원격이 그대로인지 봐요
  let problem = await worktreeProblemCode(wt, { gitRun: rawGit, env });
  if (trust && problem.entries && await trust.check({ top: wt.top, config: wt.config, entries: problem.entries })) {
    // 주인이 본 설정으로 이어 가요. 원격 주소도 그 설정의 것이에요
    Object.assign(wt, { config: configPrint(problem.entries) }, await originOf(svcGit(rawGit), opts));
    problem = await worktreeProblemCode(wt, { gitRun: rawGit, env });
  }
  if (problem.code) throw Object.assign(new Error(problem.text), { problem });
  const verify = verifyWith(wt);
  const request = (sum) => openRequest(wt, { ...sum, subject, text: String(body || '').slice(0, BODY_MAX) || subject }, { rawGit, verify, tool, opts, steps, again }, at);
  if (up) return request({ commits: up.commits, files: up.files });
  const helpers = await systemHelpers(rawGit, opts.env || process.env);
  const gitRun = svcGit(rawGit, { helpers: [...helpers, ...await systemAttributes(rawGit, wt.dir, opts.env || process.env)], verify });
  const inFolder = (error) => ({ commits: 0, files: 0, branch: '', pushed: false, pr: null, keepDir: true, error, ...noteOf('keptFolder', { kept: folderName(wt) }) }); // 한 일이 작업 폴더에만 있어요
  if (unheld) return inFolder(unheld);
  let left = [], why = '', off = []; // 필터를 거치지 못해 커밋에서 뺀 파일과 그 까닭
  const dirty = await gitRun(STATUS, opts).catch(orElse('unread')); // 필터가 실패해 읽지 못할 수도 있어요. 다른 탓이면 아래에서 다시 실패해요
  const nested = await nestedRepos(gitRun, opts);
  if (dirty || nested.length) try {
    if (dirty) {
      const got = await stageAll(gitRun, async (broken) => { const h = await filters.hold(broken); return { ...h, held: [...h.held, ...nested] }; }, opts);
      left = got.blocked;
      why = KIND_CODE[got.kind];
      off = got.off;
    }
    // add 에서 뺀 하위 저장소의 새 가리킴은 update-index 로 담아요: 그 저장소의 참조 파일만 읽고 git 을 띄우지 않아요
    if (nested.length) await gitRun(['update-index', '--', ...nested], opts);
    // 담긴 것이 있을 때만 커밋해요: 없는데 부르면 commit 이 안에서 status 를 돌려 하위 저장소로 들어가요(gitArgs.mjs)
    if (await gitRun(['diff', '--cached', '--name-only', '--no-renames', '--no-ext-diff', '-z', '--ignore-submodules=dirty'], opts)) {
      // 주인의 git 에 이름·메일이 없으면 커밋할 수 없어 ohabout 이름으로(주인 설정이 있으면 그대로)
      const named = await gitRun(['config', 'user.email'], opts).then(Boolean, orElse(false));
      await gitRun([...(named ? [] : ['-c', `user.name=${FALLBACK_NAME}`, '-c', `user.email=${FALLBACK_EMAIL}`]), ...off, 'commit', '-m', subject, '-m', `${BRAND_NAME} 서비스 봇이 만든 커밋이에요.`], opts); // hangul-ok: git commit author/subject/body (leaves the device)
      at.commits = 1;
    }
  } catch (error) {
    if (error?.problem) throw error;
    return inFolder(error);
  }
  const keep = left.length ? { keepDir: true } : {};
  const leftAt = left.length ? folderName(wt) : '';
  // 여기서부터는 이 해시 하나만 봐요: 셀 때·목록·주인 확인·push 가 같은 커밋을 말하게(봇이 HEAD 나 브랜치를 옮겨도)
  const head = await gitRun(['rev-parse', '--verify', 'HEAD^{commit}'], opts);
  const all = await onlyIn(gitRun, head, [wt.base], opts); // 이번에 더한 것(이어 고치면 앞에서 올리지 못한 것까지)
  const commits = all.length;
  const nothing = (own = 0) => ({ commits: 0, files: 0, branch: wt.branch, pushed: false, pr: null, note: '', ...keep, ...(leftAt ? noteOf(`filterKept${why}`, { ...shownNames(left), kept: leftAt }) : own ? noteOf('ownLeft', { branch: wt.branch, own }) : {}) });
  if (!commits) return nothing();
  const remote = await gitRun(['remote', 'get-url', 'origin'], opts).catch(orElse(''));
  // 함께 올라갈 것 가운데 봇이 만들지 않은 커밋(own)을 세요. 여기 한 곳에서만 세고, 올릴 곳을 볼 수 없으면(far 없음) 올리지 않아요
  let far = null, own = [], clear, wrote, unsure, unseen;
  const tally = async () => {
    far = !remote ? null : await toSend(gitRun, rawGit, wt, head, remote, opts).catch((e) => { if (e?.problem) throw e; unseen = e; return null; });
    ({ clear, wrote, unsure } = await botCommits(gitRun, wt, far?.tips || [], opts, known));
    own = (far?.send || await unsent(gitRun, head, [wt.base], opts)).filter((c) => !clear.has(c));
  };
  saw(); // 앱이 여기서 한 커밋까지: 답을 기다리다 꺼져도 봇의 것으로 알게
  await tally();
  // 이번에 봇이 만든 것이 없으면(주인의 브랜치를 꺼내 보기만 함, 앞으로만 옮김 등) 주인의 것을 대신 올리지 않고 묻지도 않아요. 앞 실행이 올리지 못한 봇의 커밋만 있으면 올려요
  const fresh = wrote ? all.some((c) => wrote.has(c)) || (await onlyIn(gitRun, head, [wt.start || wt.base, `--exclude=${wt.branch}`, '--branches', '--remotes'], opts)).length > 0 : head !== (wt.start || wt.base);
  if (!fresh && (own.length || !remote || !all.some((c) => clear.has(c)))) {
    const before = new Set(remote && wt.start ? await onlyIn(gitRun, wt.start, [wt.base], opts) : []);
    return nothing(own.filter((c) => before.has(c)).length);
  }
  at.commits = commits;
  const kept = at.branch = await keepOn(gitRun, wt, head, opts);
  wt.head = head; // 다음에 이어 고칠 때 견줄 끝(runner.mjs #finish)
  wt.made = madeWith(wt.made, (await onlyIn(gitRun, head, [wt.start || wt.base], opts).catch(orElse([]))).filter((c) => clear.has(c))); // 다음에 이어 고칠 때 주인의 커밋과 가를 것
  // 올리지 못하고 끝날 때: 브랜치로 남기지 못한 커밋이면 작업 폴더를 남기고 그 자리를 말해요. 필터에 걸린 파일이 있으면 그 이름도(out.params.files)
  const stay = (out) => (kept ? out : { ...out, branch: '', keepDir: true, ...noteOf('keptFolder', { kept: folderName(wt), ...(out.params?.files ? { files: out.params.files, more: out.params.more } : {}) }) });
  let before = wt.tree ?? await treeOf(gitRun, wt.base, opts);
  if (!wt.tree && wt.treeMark && treeMark(before) !== wt.treeMark) before = ''; // 처음 표와 달라졌으면 모든 파일을 바뀐 것으로 보여 줘요
  const now = await treeOf(gitRun, head, opts);
  let changed = treeChanges(before, now);
  // 앞 실행이 올리지 못한 것도 함께 나갈 때: 확인 목록(changed)은 나갈 것 모두, 결과의 수는 이번에 바뀐 것만
  const mine = wt.start && wt.start !== wt.base ? treeChanges(await treeOf(gitRun, wt.start, opts), now).length : null;
  let files = mine ?? changed.length;
  Object.assign(at, { files, changed });
  const onBranch = (code, params = {}) => stay({ commits, files, changed, branch: kept, pushed: false, pr: null, ...keep, ...noteOf(code, { branch: kept, ...params }) });
  // 에이전트가 스스로 한 커밋까지, 올리면 나갈 것을 모두 봐요
  let error;
  const sent = await filters.sent([head]).catch((e) => { if (e?.problem) throw e; error = e; return null; });
  if (sent?.blocked.length) return onBranch(`filterCommitted${KIND_CODE[sent.kind]}`, { ...shownNames(sent.blocked), kept: leftAt });
  if (leftAt) return onBranch(`filterLeft${why}`, { ...shownNames(left), kept: leftAt });
  if (!sent) return { ...onBranch('filterUnchecked'), error };
  if (wt.start && !(await holds(gitRun, wt.start, head, opts))) return onBranch('apart'); // 다른 자리에서 고침: 올리면 이어 고치던 브랜치의 앞 커밋이 빠져요
  if (!remote) return stay({ commits, files, changed, branch: kept, pushed: false, pr: null, note: `원격 저장소(origin)가 없어 브랜치 ${kept}에만 커밋했어요.`, code: 'noOrigin', params: { branch: kept } }); // hangul-ok: run card note / reason posted to the room (Part A notes)
  const unsendable = () => (far && !far.behind ? null : onBranch(far ? 'pushBehind' : pushProblem(unseen?.stderr)));
  if (unsendable()) return unsendable();
  // 앞 시도에서 이 커밋과 이 수를 허용했으면 다시 묻지 않아요
  for (let n = 0, ok = !approve || (again && steps.did.push.head === head && (steps.did.push.own || 0) === own.length); !ok; n++) {
    const inAll = new Set(all), since = Date.now();
    if (n >= ASK_TIMES) return onBranch('pushMoving');
    const rest = own.filter((c) => !inAll.has(c)); // 새 브랜치를 딴 자리에 있던 것
    const theirs = await filesOf(gitRun, rest.slice(0, FILES_FROM), opts).catch(orElse(null)); // 파일 목록 없이 복제한 저장소(--filter=tree:0)면 볼 수 없어요
    const ownFiles = (theirs || []).filter((f) => !changed.includes(f));
    const more = !own.length ? {} : {
      own: own.length, titles: lines(await gitRun(['log', '--no-walk=unsorted', '--no-show-signature', '--format=%s', ...own.slice(0, TITLES), '--'], opts).catch(orElse(''))),
      ...(!wrote || own.some((c) => unsure.has(c)) ? { ownUnsure: true } : {}), ...(ownFiles.length ? { ownFiles } : {}), ...(!theirs || rest.length > FILES_FROM ? { ownUnseen: true } : {}),
    };
    if (!(await approve(changed, { moved: sent.moved, unsure: sent.unsure, secret: sent.secret, ...more }))) {
      return stay({ commits, files, changed, branch: kept, pushed: false, pr: null, held: true, note: `주인이 push·PR 을 허용하지 않아 브랜치 ${kept}에만 커밋해 뒀어요.`, code: 'heldByOwner', params: { branch: kept } }); // hangul-ok: run card note / reason posted to the room (Part A notes)
    }
    // 해시는 그대로여도 개체 파일은 봇이 고쳐 쓸 수 있어요. 답을 기다린 뒤 다시 읽어 본 것과 다르면 다시 물어요
    const again = treeChanges(before, await treeOf(gitRun, head, opts));
    ok = again.join('\0') === changed.join('\0');
    changed = again;
    files = mine ?? changed.length;
    Object.assign(at, { files, changed });
    if (Date.now() - since < ANSWER_MS) continue;
    // 사람이 답하는 사이 올릴 곳도 달라질 수 있어요(다른 컴퓨터에서 되감음 등). 다시 세어, 말한 것과 다르면 다시 물어요
    const told = own.join();
    await tally();
    if (unsendable()) return unsendable();
    ok &&= own.join() === told;
  }
  steps.mark('push', { head, own: own.length });
  const stuck = sent.lfs ? await uploadLfs(wt, head, { gitRun, rawGit, verify, tool, helpers, opts }) : '';
  if (stuck) return onBranch(stuck);
  try {
    const urls = (await gitRun(['remote', 'get-url', '--push', '--all', 'origin'], opts)).split('\n').filter(Boolean);
    if (!head) throw new Error('head'); // 왼쪽이 비면 원격 브랜치를 지우는 말이 돼요
    const spec = `${head}:refs/heads/${wt.branch}`;
    // 이 Mac 의 폴더로 올리는 주소가 있으면 주소마다 따로(받는 쪽 명령이 주소마다 달라요). 하나뿐이면 이름으로 올려 원격 가지 기록도 남겨요
    const each = urls.length > 1 && urls.some(localRemote);
    for (const url of each ? urls : urls.slice(0, 1)) {
      const receive = localRemote(url) ? [`--receive-pack=${await localReceiver(rawGit, url, opts)}`] : [];
      // LANGUAGE: 실패한 까닭(pushProblem)을 읽게 git 의 글만 영어로
      await gitRun(['push', '--no-follow-tags', '--recurse-submodules=no', ...receive, ...(each ? ['--', url] : ['origin']), spec], { ...opts, env: { ...(env || process.env), LANGUAGE: 'en' } });
      at.pushed = true;
    }
  } catch (e) {
    if (e?.problem) throw e;
    const code = pushProblem(e?.stderr);
    return stay({ commits, files, changed, branch: kept, pushed: at.pushed, pr: null, note: PUSH_NOTE[code](kept), code, params: { branch: kept } });
  }
  // push -u 가 하던 것: 남는 브랜치가 올린 곳을 따라가게(해시로 올리면 git 이 적지 않아요). 안 돼도 괜찮아요
  if (kept === wt.branch) await gitRun(['branch', `--set-upstream-to=origin/${wt.branch}`, wt.branch], opts).catch(orElse(''));
  at.pushed = true;
  steps.mark('push', { commits, files });
  return { ...await request({ commits, files, remote }), changed };
}

/** PR/MR 을 만들 곳 → { forge, gitlab, host, path, repo(-R 에 줄 값) } */
function forgePlace(wt, remote = '') {
  // PR 을 만들 곳은 실행 전에 잡아 둔 origin 의 호스트로(L3). fork(upstream) 구성에서 엉뚱한 저장소를 고르지 않게 -R 로 origin 저장소를 정해요.
  const host = typeof wt.host === 'string' ? wt.host : remoteHost(remote);
  const path = remotePath(typeof wt.origin === 'string' ? wt.origin : remote);
  const forge = path ? forgeOf(host) : '';
  const gitlab = forge === 'gitlab';
  return { forge, gitlab, repo: gitlab ? `https://${host}/${path}` : host === 'github.com' ? path : `${host}/${path}` };
}

/** 올린 브랜치의 PR/MR 을 만들어요. 이어 고친 브랜치에 열린 것이 있으면 그것을 쓰고, 앞 시도가 올렸거나 만들기 시작했으면 이미 있는 것을 먼저 찾아요. */
async function openRequest(wt, { commits, files, remote = '', subject, text }, { rawGit, verify, tool, opts, steps, again }, at) {
  const out = (more) => ({ commits, files, branch: wt.branch, pushed: true, pr: null, ...more });
  const done = (pr) => { steps.mark('pr', { url: pr.url, number: pr.number }); return out({ pr, note: '' }); };
  if (steps.did.pr?.url || wt.pr) return done(steps.did.pr?.url ? steps.did.pr : wt.pr);
  const { forge, gitlab, repo } = forgePlace(wt, remote);
  const kind = at.kind = gitlab ? 'MR' : 'PR';
  if (!forge) return out(noteOf('noForge', { branch: wt.branch }));
  const noUrl = () => out(noteOf('noPrUrl', { branch: wt.branch, kind }));
  // gh·glab 이 부르는 git 에도 훅 끄기를. 부를 때마다 바로 앞에서 설정을 다시 봐요
  const ran = async (cmd, args) => tool(cmd, args, { ...opts, hooks: await guardHooks(rawGit, opts, verify) });
  if (again) {
    try {
      const list = JSON.parse(await (gitlab
        ? ran('glab', ['mr', 'list', '-R', repo, '--source-branch', wt.branch, '--all', '--output', 'json'])
        : ran('gh', ['pr', 'list', '-R', repo, '--head', wt.branch, '--state', 'all', '--json', 'number,url'])));
      const pr = prOf(list[0]?.url || list[0]?.web_url);
      if (pr) return done(pr);
      if (list.length) return noUrl();
    } catch (e) { if (e?.problem) throw e; if (steps.did.pr) return noUrl(); } // 만들어졌는지 모르면 다시 만들지 않아요
  }
  steps.mark('pr');
  try {
    const pr = prOf(gitlab
      ? await ran('glab', ['mr', 'create', '-R', repo, '--source-branch', wt.branch, '--title', subject, '--description', text, '--yes'])
      : await ran('gh', ['pr', 'create', '-R', repo, '--head', wt.branch, '--title', subject, '--body', text]));
    return pr ? done(pr) : noUrl();
  } catch (e) {
    if (e?.problem) throw e;
    const old = /already exists/i.test(e?.stderr) ? prOf(e.stderr) : null; // gh 는 같은 브랜치에 열린 PR 이 있으면 그 주소를 알려 줘요
    if (old) return done(old);
    const missing = e?.code === 'ENOENT';
    return out(noteOf(missing ? 'prToolMissing' : 'prFailed', { branch: wt.branch, kind, ...(missing ? { tool: gitlab ? 'glab' : 'gh' } : {}) }));
  }
}

// ---------- 앞에서 만든 브랜치 이어 고치기

/** 원격 주소가 같은지 견줄 값(주소에 로그인이 들어 있을 수 있어 해시로만 적어요). 원격이 없으면 '' */
export const originMark = (wt) => (wt.origin ? createHash('sha256').update(`${wt.origin}\n${wt.pushUrl || ''}`).digest('hex') : '');

const SAID = 3; // 브랜치마다 보여 줄 커밋 제목
/** 이어 고칠 수 있는 브랜치들(list)에 한 일(최근 커밋 제목)을 붙여요. 커밋이 이 Mac 에 없는 것은 빼요 */
export async function branchWork(wt, list, { gitRun = gitDefault, env } = {}) {
  const run = svcGit(gitRun);
  const out = [];
  for (const b of list) {
    const said = await run(['log', '--no-show-signature', '--format=%s', '-n', String(SAID), `${b.root}..${b.head}`, '--'], { cwd: wt.top, ...(env ? { env } : {}) }).catch(() => '');
    if (said) out.push({ ...b, said: said.split('\n') });
  }
  return out;
}

/** a 가 b 에 들어 있는지(같아도). 볼 수 없으면 아닌 것으로 */
const holds = (gitRun, a, b, opts) => gitRun(['merge-base', '--is-ancestor', a, b], opts).then(() => true, orElse(false));
const BIG = 64 * 1024 * 1024;
const lines = (out) => String(out).split('\n').filter(Boolean);
/** revs(하나나 여럿)에만 있는 커밋들(not 에 든 것을 뺌) */
const onlyIn = async (gitRun, revs, not, opts) => lines(await gitRun(['rev-list', ...[revs].flat(), '--not', ...not], { ...opts, maxBuffer: BIG }));
/** 그 가운데 이 Mac 에 적힌 원격 가지에 없는 것. 적힌 것은 낡을 수 있어 알려 줄 때만 써요(올릴 때는 toSend) */
const unsent = (gitRun, rev, not, opts) => onlyIn(gitRun, rev, [...not, '--remotes=origin'], opts);
const IDS_MAX = 500; // 명령 한 줄에 실을 커밋 수
const FILES_FROM = 5000; // 바뀐 파일을 볼 커밋 수. 넘으면 다 보지 못했다고 말해요
const TITLES = 3; // 확인 창에 제목을 보일 커밋 수
const names = (out) => out.split('\0').map((f) => textOf(f.replace(/^\n+/, '')).text);
/** 그 커밋들이 바꾼 파일들(합친 커밋은 어느 부모와도 다른 것) */
async function filesOf(gitRun, ids, opts) {
  const all = new Set();
  for (let i = 0; i < ids.length; i += IDS_MAX) for (const f of names(await gitRun(['log', '--no-walk', '-c', '--name-only', '-z', '--no-renames', '--no-show-signature', '--format=', ...ids.slice(i, i + IDS_MAX), '--'], { ...opts, encoding: 'latin1', maxBuffer: BIG }))) if (f) all.add(f);
  return [...all].sort();
}

/** 그 가운데 이 Mac 에 있는 커밋들. 부분 복제여도 없는 것을 받아 오지 않아요(GIT_NO_LAZY_FETCH) */
const present = async (gitRun, ids, opts) => (ids.length ? lines(await gitRun(['rev-list', '--no-walk', '--ignore-missing', ...ids], { ...opts, maxBuffer: BIG, env: { ...(opts.env || process.env), GIT_NO_LAZY_FETCH: '1' } })) : []);
const MAINS = ['main', 'master'];
const TIPS_MAX = 4000; // 견줄 끝의 수(명령 한 줄에 다 실어요). 넘으면 더 세는 쪽이에요
const HAD_MAX = 500; // 열 때 적어 두는 이 Mac 의 브랜치 끝의 수(앱 설정에 적어요)
/** 두 주소가 같은 저장소인지(하나는 https, 하나는 ssh 여도) */
const sameRepo = (a, b) => a === b || (!!remotePath(a) && remoteHost(a) === remoteHost(b) && remotePath(a) === remotePath(b));
/**
 * head 를 올리면 새로 나갈 커밋들. 이 Mac 에 적힌 원격 가지(refs/remotes)는 낡을 수 있어(다른 컴퓨터에서 되감거나 지움) 올릴 곳에 지금 있는 끝들을 물어봐요. 물어볼 수 없으면 던져요.
 * 기본 브랜치만은 그 끝이 이 Mac 에 없으면(그 뒤로 앞서감) 적힌 것으로 대신해요. origin: 받아 오는 주소(적힌 것은 그 저장소의 것)
 * → { send, tips: 이미 있는 끝들, behind: 이 브랜치에 우리에게 없는 커밋이 있어 올려도 거절됨 }
 */
async function toSend(gitRun, rawGit, wt, head, origin, opts) {
  const ref = `refs/heads/${wt.branch}`;
  const urls = [...new Set(lines(await gitRun(['remote', 'get-url', '--push', '--all', 'origin'], opts)))];
  const noted = new Map(lines(await gitRun(['for-each-ref', '--format=%(refname) %(objectname)', 'refs/remotes/origin'], { ...opts, maxBuffer: BIG })).map((l) => l.split(' ')));
  const send = new Set();
  let tips = [], behind = false;
  for (const url of urls) {
    const { far, main } = await remoteHeads(gitRun, rawGit, url, opts);
    const ids = [...new Set([far.get(ref), far.get(main), ...far.values()].filter(Boolean))].slice(0, TIPS_MAX);
    const here = new Set(await present(gitRun, ids, opts).catch(orElse([...noted.values()]))); // 볼 수 없으면 적힌 것과 같은 것만
    const mine = far.get(ref);
    if (mine && !(here.has(mine) && await holds(gitRun, mine, head, opts))) behind = true;
    tips = ids.filter((id) => here.has(id));
    const was = far.has(main) && !here.has(far.get(main)) && sameRepo(url, origin) && noted.get(`refs/remotes/origin/${main.slice(11)}`);
    if (was) tips.push(was);
    for (const c of await onlyIn(gitRun, head, tips, opts)) send.add(c);
  }
  return { send: [...send], tips: urls.length === 1 ? tips : [], behind };
}
/** 그 주소에 지금 있는 가지들 → { far: Map(refs/heads/… → 끝의 커밋), main: 기본 브랜치(refs/heads/…, 없으면 '') }. only: 기본 브랜치와 이 가지만 */
async function remoteHeads(gitRun, rawGit, to, opts, only = 'refs/heads/*') {
  const { url, config, env } = quietUrl(to);
  const serve = localRemote(url) ? [`--upload-pack=${await localReceiver(rawGit, url, opts, 'upload-pack')}`] : [];
  const out = lines(await gitRun(['ls-remote', '--symref', ...serve, '--', url, 'HEAD', only, ...MAINS.map((n) => `refs/heads/${n}`)], { ...opts, programs: true, timeout: REMOTE_MS, maxBuffer: BIG, config, env: { ...(opts.env || process.env), ...env, LANGUAGE: 'en' } })).map((l) => l.split('\t'));
  const ids = new Map(out.filter(([id, name]) => /^[0-9a-f]{40,64}$/.test(id) && name).map(([id, name]) => [name, id]));
  const far = new Map([...ids].filter(([name]) => name.startsWith('refs/heads/')));
  const named = /^ref: (refs\/heads\/.+)$/.exec(out.find(([to, name]) => name === 'HEAD' && to.startsWith('ref: '))?.[0])?.[1];
  if (named && ids.has('HEAD')) far.set(named, ids.get('HEAD'));
  return { far, main: named || MAINS.map((n) => `refs/heads/${n}`).find((n) => far.has(n)) || '' }; // 이름을 알려 주지 않는 서버면 main·master
}

// 이 작업 폴더의 HEAD 가 움직인 까닭(git 이 logs/HEAD 에 적는 글). 여기서 새로 쓴 커밋과, 쓴 사람을 그대로 둔 채 옮겨 온 커밋
const WROTE = /^(?:commit(?: \((?:initial|merge|amend)\))?: |revert: |(?:merge|pull)\b.*: Merge made by )/;
const COPIED = /^(?:commit \((?:cherry-pick|rebase)\): |cherry-pick: |am: |(?:rebase|pull)\b.*?\((?:pick|reword|edit|squash|fixup|continue)\): )/;
/**
 * 앱이 이 작업 폴더에서 지금 보는 것 { log: HEAD 기록의 길이, tip: 브랜치의 끝('' 없음, null 모름·되돌리지 않음), skip }. 봇이 도는 동안 앱이 적어 둬요(runner.mjs #see):
 * 적어 둔 것(wt.seen) 뒤에 달라진 것은 앱이 꺼졌거나 실행이 끝난 뒤의 것이라 누가 했는지 몰라요. 자주 불러 git 을 띄우지 않고 파일만 읽어요.
 */
export function seeTree(wt) {
  const common = resolve(wt.gitdir, '../..'), ref = `refs/heads/${wt.branch}`;
  const read = (...at) => { try { return readFileSync(join(common, ...at), 'utf8'); } catch (e) { return ['ENOENT', 'ENOTDIR'].includes(e?.code) ? '' : null; } };
  let tip = read(ref)?.trim();
  if (tip === '') { const all = read('packed-refs'); tip = existsSync(join(common, 'reftable')) || all === null ? null : new RegExp(`^([0-9a-f]{40,64}) ${ref}$`, 'm').exec(all)?.[1] || ''; }
  return { log: statSync(join(wt.gitdir, 'logs', 'HEAD'), { throwIfNoEntry: false })?.size || 0, tip: !wt.moved && (tip === '' || /^[0-9a-f]{40,64}$/.test(tip)) ? tip : null, ...(wt.skip ? { skip: wt.skip } : {}) };
}
/** 꺼졌다 켜진 앱이 이어서 끝낼 때: 앱이 본 뒤로 더해진 기록(누가 했는지 모름)을 건너뛸 자리(skip)로, 그사이 달라진 브랜치면 되돌리지 않을 것(moved)으로 적고, 여기서부터는 다시 앱이 보고 있어요 */
function seeAgain(wt) {
  const { log, tip } = seeTree(wt), { log: was = 0, skip = [] } = wt.seen;
  Object.assign(wt, { skip: log > was ? [...skip, [was, log]] : skip, moved: tip === null || tip !== wt.seen.tip });
  delete wt.seen;
}
/** HEAD 기록의 줄들 [{ old, id, what, ours: 봇이 도는 동안의 것인지 }]. 볼 수 없으면 null */
function headLog({ gitdir, seen, skip = seen?.skip || [] }) {
  try {
    let at = 0;
    return readFileSync(join(gitdir, 'logs', 'HEAD'), 'latin1').split('\n').map((l) => {
      const from = at;
      at += l.length + 1;
      const [, old, id, what = ''] = /^([0-9a-f]{40,64}) ([0-9a-f]{40,64}) [^\t]*(?:\t(.*))?$/.exec(l) || [];
      return id && { old, id, what, ours: (!seen || from < seen.log) && !skip.some(([a, b]) => from >= a && from < b) };
    }).filter(Boolean);
  } catch { return null; }
}
/**
 * HEAD 가 지나간 커밋들(ids)과 그 앞을 한 번에 읽어요(줄마다 git 을 부르면 커밋 백 개에 10초가 걸려요) →
 *   rows: Map(커밋 → { up: 부모들, who: 쓴 사람과 시각 }). 고쳐 쓰거나 옮겨도 who 는 그대로라 같은 커밋에서 온 것인지 알아봐요. ids 모두의 조상은 HEAD 에서 빠질 수 없어 읽지 않아요
 *   made: 작업 폴더를 열 때 이 Mac 의 브랜치에 없던 것 · unsent: 올릴 곳에 없는 것
 */
async function around(gitRun, wt, ids, more, tips, opts) {
  const shared = await gitRun(['merge-base', '--octopus', ...ids], opts).catch(orElse(''));
  const read = await gitRun(['log', '--no-show-signature', '--format=%H%x09%P%x09%an%x09%ae%x09%at', ...ids, ...more, ...(shared ? ['--not', shared] : []), '--'], { ...opts, maxBuffer: BIG });
  return {
    rows: new Map(lines(read).map((l) => { const [id, up, ...who] = l.split('\t'); return [id, { up: up.split(' '), who: who.join('\t') }]; })),
    made: new Set(await onlyIn(gitRun, ['--ignore-missing', ...ids], [...new Set([wt.base, wt.start, ...(wt.tips || [])])].filter(Boolean), opts)),
    unsent: new Set(await onlyIn(gitRun, ids, tips, opts)),
  };
}
/**
 * 이 작업 폴더에서 봇이 만든 것이 확실한 커밋들(clear). 봇의 것은 둘뿐이에요:
 *   · 앱이 적어 둔 것(wt.made, 이 봇의 다른 브랜치에 적은 known)
 *   · 작업 폴더를 열 때 이 Mac 의 브랜치에 없었고(wt.tips), 봇이 도는 동안(ours) HEAD 기록에 만든 줄이 있는 것. 옮겨 온 것(cherry-pick·rebase)은 원래 커밋이 봇의 것일 때만
 *     HEAD 에서 빠진 주인의 커밋이 있으면(amend·reset) 그 내용이 실렸을 수 있어 그 뒤의 것은 세지 않아요
 * wrote: 만든 줄이 있는 것(기록을 볼 수 없으면 null). unsure: 누가 만들었는지 확인하지 못한 것
 */
async function botCommits(gitRun, wt, tips, opts, known = []) {
  const noted = [...new Set([...(wt.made || []), ...known])].filter((c) => /^[0-9a-f]{40,64}$/.test(c)).slice(0, TIPS_MAX);
  const log = headLog(wt), wrote = new Set(), unsure = new Set();
  const here = new Set(await present(gitRun, [...noted, ...new Set((log || []).flatMap((l) => [l.old, l.id]).filter((c) => !/^0+$/.test(c)))], opts).catch(orElse([])));
  const clear = new Set(noted.filter((c) => here.has(c)));
  const g = log?.length ? await around(gitRun, wt, [...new Set(log.flatMap((l) => [l.old, l.id]))].filter((c) => here.has(c)), [...clear], tips, opts).catch(orElse(null)) : null;
  if (!g) return { clear, wrote: null, unsure };
  const { rows, made, unsent } = g;
  const above = (from) => { const all = new Set(), next = [...from]; while (next.length) { const c = next.pop(); if (all.has(c) || !rows.has(c)) continue; all.add(c); next.push(...rows.get(c).up); } return all; };
  const who = (c) => rows.get(c)?.who;
  const mine = new Set([...clear].map(who).filter(Boolean)), gone = []; // gone: HEAD 에서 뺀 끝들
  let moving = false; // rebase 하는 중: 멈춘 자리에서 손으로 커밋해도 옮겨 온 것이에요
  for (const { old, id, what, ours } of log) {
    const amend = what.startsWith('commit (amend)'), copied = !amend && (COPIED.test(what) || (moving && WROTE.test(what)));
    if (amend) gone.push(old);
    if (copied || WROTE.test(what)) {
      if (clear.has(id)) continue;
      if (!ours) { unsure.add(id); continue; }
      if (!made.has(id)) continue;
      wrote.add(id);
      if ((copied || amend) && !mine.has(who(id))) continue; // 주인의 커밋을 옮기거나 고쳐 쓴 것
      if (!/\((?:pick|cherry-pick|rebase|reword)\)|^cherry-pick|^am/.test(what)) { // 그대로 옮긴 것은 빠진 내용을 싣지 않아요
        const up = above([id]), has = new Set([...up].filter((c) => c !== id).map(who));
        if ([...above(gone)].some((c) => unsent.has(c) && !up.has(c) && !clear.has(c) && !has.has(who(c)))) { unsure.add(id); continue; } // 옮기거나 고쳐 쓴 것이 앞에 있으면 거기에 담겼어요
      }
      clear.add(id);
      if (who(id)) mine.add(who(id));
      continue;
    }
    if (/^(?:rebase|pull)\b.*?\((?:start|finish|abort)\): /.test(what)) moving = /\(start\): /.test(what);
    if (old !== id && !/^0+$/.test(old) && (moving || !/^(?:checkout: |merge |pull\b)/.test(what))) gone.push(old); // reset 이나 까닭 없이 옮긴 것(update-ref): 빠진 내용이 파일에 남아 있을 수 있어요
  }
  return { clear, wrote, unsure };
}

/**
 * 시작할 때 이 브랜치에 있던 커밋(wt.start)이 그대로 있게 해요. 봇이 고쳐 썼거나 뺐으면(amend·reset·rebase, 브랜치를 지우거나 이름을 바꿈) 봇이 만든 끝은 다른 이름의 브랜치로 남기고 이 브랜치를 되돌려요.
 * 봇이 그렇게 한 것이 확실할 때만이에요: 지금 끝이 앱이 본 그대로이고(wt.seen, 없으면 지금 보고 있는 것), 이 작업 폴더에서 나온 것이고, 다른 작업 폴더가 그 브랜치를 열어 두지 않았을 때. 아니면 주인이 옮긴 것일 수 있어 그대로 둬요.
 * lay: 이어서 끝낼 것이라, 봇이 이 브랜치에 있으면 따로 남기지 않고 바꾼 내용을 작업 폴더에 둔 채(git reset --soft 처럼) 되돌려요. 합치다 만 상태여도 돼요.
 * 이어 고치는 것이 아니면(start 없음) 그대로 둬요. 하지 못했으면 던져요: 그때 작업 폴더를 치우면 찾을 길이 없어져요.
 */
async function holdStart(gitRun, wt, opts, { lay = false } = {}) {
  if (!wt.start) return;
  const no = (e) => (e?.code === 1 ? '' : Promise.reject(e)); // 아니라는 답. 볼 수 없는 것과 달라요
  const ref = `refs/heads/${wt.branch}`;
  const tip = await gitRun(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], opts).catch(no);
  if (tip === wt.start || (tip && await gitRun(['merge-base', '--is-ancestor', wt.start, tip], opts).then(() => true, no))) return;
  const inTree = (args) => gitRun([`--git-dir=${wt.gitdir}`, ...args], opts); // 작업 폴더의 HEAD(그 폴더가 없어도)
  const here = !!tip && await inTree(['symbolic-ref', '--quiet', 'HEAD']).catch(() => '') === ref;
  const open = `${await gitRun(['worktree', 'list', '--porcelain'], opts)}\n`.split(`\nbranch ${ref}\n`).length - 1; // 그 브랜치를 열어 둔 작업 폴더의 수(이 폴더까지)
  if ((wt.seen ? wt.seen.tip !== tip : wt.moved) || (tip && !here && !headLog(wt)?.some((l) => l.ours && l.id === tip)) || open > Number(here)) {
    // 봇이 도는 동안이었거나 앱이 보기 전에 꺼졌으면(봇이 고쳐 쓴 것일 수 있음) 시작한 커밋을 잃지 않게만 다른 이름으로 남겨요. 한 번 정리한 뒤(tip: null)에는 주인이 옮긴 것이에요
    if (wt.seen?.tip !== null && !wt.moved && (await onlyIn(gitRun, wt.start, ['--branches', '--remotes'], opts)).length && !(await newBranch(gitRun, wt, wt.start, opts))) throw new Error('no branch name left');
    return;
  }
  const back = (run) => run(['update-ref', '-m', `reset: moving to ${wt.start}`, ref, wt.start, tip || '0'.repeat(wt.start.length)], opts);
  if (here && lay) { await back(inTree); return; }
  if (tip && (await onlyIn(gitRun, tip, [wt.start, `--exclude=${wt.branch}`, '--branches'], opts)).length && !(await newBranch(gitRun, wt, tip, opts))) throw new Error('no branch name left');
  if (here) await inTree(['update-ref', '--no-deref', 'HEAD', tip]); // 작업 폴더의 파일이 바뀐 것으로 보이지 않게
  await back(gitRun);
}
/**
 * 작업 폴더를 떠날 때(끝냄·멈춤·실패·꺼짐, 다시 켠 뒤 치울 때도): 이어 고치던 브랜치를 holdStart 로 지키고, 브랜치를 떠나(분리된 HEAD) 커밋해 둔 것은 다른 이름의 브랜치로 남겨요.
 * wt: 실행 중이면 openWorktree 의 것, 나중이면 앱이 적어 둔 것(home.mjs treesOf, seen 이 있음). known 은 finishWorktree 와 같아요.
 * → 이어 고치던 브랜치에 봇이 만들어 둔 것이 확실한 커밋들. 하지 못했으면 던져요
 */
export async function settleBranch(wt, { gitRun = gitDefault, env, known = [] } = {}) {
  if (!wt.gitdir || !existsSync(wt.gitdir)) return []; // 주인이 그 작업 폴더를 저장소에서 이미 뺐어요(git worktree remove)
  const run = svcGit(gitRun), opts = { cwd: wt.top, ...(env ? { env } : {}) };
  await holdStart(run, wt, opts);
  const log = headLog(wt);
  const head = await run([`--git-dir=${wt.gitdir}`, 'rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], opts).catch(() => '') || log?.at(-1)?.id;
  const wrote = !log?.length || log.some((l) => l.id === head && (WROTE.test(l.what) || COPIED.test(l.what))); // 기록이 없으면 원격에도 없는 것만 봐요
  if (head && wrote && (await onlyIn(run, head, ['--branches', ...(log?.length ? [] : ['--remotes', '--tags'])], opts)).length && !(await newBranch(run, wt, head, opts))) throw new Error('no branch name left');
  const tip = wt.start && await run(['rev-parse', '--verify', '--quiet', `refs/heads/${wt.branch}^{commit}`], opts).catch(() => '');
  if (!tip) return [];
  const { clear } = await botCommits(run, wt, [], opts, known);
  return (await onlyIn(run, tip, [wt.start], opts)).filter((c) => clear.has(c));
}

const LOGIN_HELPER = `!f() { test "$1" = get && printf 'username=%s\\npassword=%s\\n' "$OHABOUT_GIT_USER" "$OHABOUT_GIT_PASS"; }; f`;
/**
 * 주소에 든 로그인(https://이름:비밀번호@…)이 이 Mac 의 프로그램 목록(ps)에 보이지 않게: 주소에서는 빼고, 그 서버가 물을 때만 답하는 자격 증명 도우미로 환경에 실어요.
 * 요청 머리글로 실으면 서버가 다른 곳으로 넘길 때(리다이렉트) 따라가요. 도우미는 그 호스트에만 묶여요.
 * 처음부터 로그인해 보내는 설정(http.proactiveAuth)은 쓰지 않아요: 넘겨진 곳의 POST 에 로그인이 실려요(git 2.54 에서 재 봄).
 * 이름(origin)으로 불러도 git 이 도우미(git-remote-https)에 주소를 그대로 넘겨요. url.<주소>.insteadOf 는 주인의 설정이 로그인을 다시 넣지 않게. → { url, config, env }
 */
export function quietUrl(url) {
  const [, scheme, login, rest] = /^(https?:\/\/)([^/?#]+)@(.*)$/is.exec(url) || [];
  if (!login) return { url, config: [], env: {} };
  const plain = (v) => { try { return decodeURIComponent(v); } catch { return v; } };
  const bare = `${scheme}${rest}`;
  const [, name, pass] = /^([^:]*)(?::(.*))?$/s.exec(login);
  const at = `credential.${scheme}${rest.split(/[/?#]/)[0]}`;
  const mine = pass !== undefined && !/[\r\n\0]/.test(plain(name) + plain(pass)); // 줄이 나뉘면 도우미의 답이 달라져요
  return {
    url: bare,
    config: [[`url.${bare}.insteadOf`, bare], ...(mine ? [[`${at}.helper`, ''], [`${at}.helper`, LOGIN_HELPER]] : [[`${at}.username`, plain(name)]])], // 이름만 있으면 비밀번호는 주인의 도우미가 알아요
    env: mine ? { OHABOUT_GIT_USER: plain(name), OHABOUT_GIT_PASS: plain(pass) } : {},
  };
}

// ---------- 저절로 읽는 에이전트 설정

// Mac 의 디스크는 이름의 대소문자와 유니코드 모양을 가리지 않아요: .Claude 도, k 대신 켈빈 기호(U+212A)를 쓴 것도 같은 자리가 돼요(APFS 에서 재 봄).
// 폭 없는 글자들은 HFS+(바깥 디스크)가 없는 것으로 봐요(git utf8.c next_hfs_char 와 같은 목록)
const sameName = (s) => s.normalize('NFD').replace(/[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g, '').toUpperCase().toLowerCase();
const GUARDED_NAMES = new Set(GUARDED_TREES.map(sameName));
const LINK_HOPS = 40; // 한 경로에서 따라갈 링크 수(macOS 는 32). 넘으면 디스크에서도 열리지 않아요
const LINKS_MAX = 2000; // 읽을 링크 수. 넘으면 볼 수 없는 것으로
const READS = 8; // 한 번에 함께 읽을 링크 수
/**
 * 그 커밋에서 에이전트가 저절로 읽는 파일들의 표(훅·MCP 등, home.mjs GUARDED_TREES). 하위 폴더의 것도 세고(그 폴더에서 일하면 읽는 에이전트가 있음),
 * 링크면 가리키는 저장소 안의 파일까지 담아요. 볼 수 없으면 null. read: 링크 개체의 해시 → 가리키는 글(여러 커밋을 볼 때 함께 써요)
 */
async function agentFiles(run, rev, opts, read) {
  try {
    const tree = Buffer.from(await treeOf(run, rev, { ...opts, programs: true }), 'latin1').toString('utf8');
    const rows = tree.split('\0').filter(Boolean).map((l) => { const i = l.indexOf('\t'); return { path: sameName(l.slice(i + 1)), mark: l.slice(0, i) }; });
    const links = new Map(rows.filter((r) => r.mark.startsWith('120000 ')).map((r) => [r.path, r.mark.split(' ')[2]]));
    /** 링크를 모두 따라간 저장소 안의 자리. 저장소 밖이거나 열리지 않는 것이면 null */
    const real = async (path) => {
      const at = [];
      const rest = path.split('/');
      for (let hops = 0; rest.length;) {
        const name = rest.shift();
        if (!name || name === '.') continue;
        if (name === '..') { if (!at.length) return null; at.pop(); continue; }
        const link = links.get([...at, name].join('/'));
        if (!link) { at.push(name); continue; }
        const to = await read(link);
        if (to.startsWith('/') || ++hops > LINK_HOPS) return null;
        rest.unshift(...sameName(to).split('/'));
      }
      return at.join('/');
    };
    const found = new Set(rows.filter((r) => r.path.split('/').some((n) => GUARDED_NAMES.has(n))));
    const ahead = [...found].map((r) => links.get(r.path)).filter(Boolean);
    await Promise.all(Array.from({ length: READS }, async () => { while (ahead.length) await read(ahead.pop()); }));
    for (const r of found) { // 도는 사이 담긴 것도 이어서 봐요
      const at = links.has(r.path) ? await real(r.path) : null;
      if (at !== null) for (const x of rows) if (!at || x.path === at || x.path.startsWith(`${at}/`)) found.add(x);
    }
    return [...found].map((r) => `${r.path}\0${r.mark}`).sort().join('\n');
  } catch (e) { if (e?.problem) throw e; return null; }
}

const REMOTE_MS = 30e3;
/** 그 가지의 PR/MR 들 [{ url, number, state: open·merged·closed }]. 만들 곳이 없으면 [], 물어볼 수 없으면 null. 다른 저장소(fork)의 같은 이름은 빼요 */
async function requestsOf(wt, branch, ran) {
  const { forge, gitlab, repo } = forgePlace(wt);
  if (!forge) return [];
  try {
    const list = JSON.parse(await (gitlab
      ? ran('glab', ['mr', 'list', '-R', repo, '--source-branch', branch, '--all', '--output', 'json'])
      : ran('gh', ['pr', 'list', '-R', repo, '--head', branch, '--state', 'all', '--json', 'number,url,state,isCrossRepository'])));
    return list.filter((x) => (gitlab ? x.source_project_id === x.target_project_id : !x.isCrossRepository))
      .map((x) => ({ ...prOf(x.url || x.web_url), state: { open: 'open', opened: 'open', merged: 'merged' }[String(x.state).toLowerCase()] || 'closed' })).filter((x) => x.url);
  } catch (e) { if (e?.problem) throw e; return null; }
}

/**
 * 이어 고칠 브랜치(item: 앱이 적어 둔 { branch, root, head, out, made, pr }, home.mjs branchesOf)의 지금 모습. 막 연 작업 폴더(wt)의 확인한 설정으로 물어요. →
 *   { busy } 이 작업 폴더에 이미 한 일이 있음 · { over: { why: merged·closed·deleted, branch, pr?, mr?, left? } } 끝난 브랜치라 새로 해야 함(left: 그 브랜치에 남은 올리지 않은 커밋 수)
 *   { stop: 실패 코드 } 사람이 풀어야 함: branch_open(다른 폴더에서 쓰는 중) · branch_ahead(원격에 여기 없는 커밋이 있음) · branch_behind(올렸던 커밋을 원격에서 뺌) · branch_agent(에이전트 설정이 바뀜)
 *   { from } openWorktree 에 줄 것. 원격의 커밋을 받아 오거나 가지를 옮기지 않아요: 남이 올린 것을 확인 없이 이 Mac 에서 돌리지 않게.
 */
export async function lookBranch(wt, item, { gitRun: rawGit = gitDefault, tool = runTool, env } = {}) {
  const opts = { cwd: wt.dir, ...(env ? { env } : {}) };
  const verify = verifyWith(wt);
  const run = svcGit(rawGit, { helpers: [...await systemHelpers(rawGit, env || process.env), ...await systemAttributes(rawGit, wt.dir, env || process.env)], verify });
  const at = (rev) => run(['rev-parse', '--verify', '--quiet', `${rev}^{commit}`], opts).catch(orElse(''));
  if (await at('HEAD') !== wt.base || await run(STATUS, opts).catch(orElse('unread')) || (await nestedRepos(run, opts)).length) return { busy: true };
  const ref = `refs/heads/${item.branch}`;
  const local = await at(ref);
  // 올릴 곳에 있는 그 가지의 끝: '' 없음, null 물어볼 수 없음(끊김 등, 앞에 올린 것으로 봐요. 다르면 올릴 때 git 이 거절해요)
  const to = wt.pushUrl || wt.origin;
  const { far: there = null, main: mainRef } = to ? await remoteHeads(run, rawGit, to, opts, ref).catch(orElse({})) : { far: new Map() };
  const far = there && (there.get(ref) || '');
  const out = far ?? (item.out || '');
  const prs = out || item.out ? await requestsOf(wt, item.branch, async (cmd, args) => tool(cmd, args, { ...opts, timeout: REMOTE_MS, hooks: await guardHooks(rawGit, opts, verify) })) : [];
  const open = prs?.find((x) => x.state === 'open');
  const over = async (why, pr) => {
    const sent = [];
    for (const c of [far, item.out]) if (c && await at(c)) sent.push(c); // 이 Mac 에 없는 커밋은 견줄 수 없어요
    const left = local ? (await unsent(run, local, [wt.base, ...sent], opts)).length : 0;
    return { over: { why, branch: item.branch, ...(pr ? { pr: pr.number, mr: forgePlace(wt).gitlab } : {}), ...(left ? { left } : {}) } };
  };
  if (prs?.length && !open) { const pr = prs.find((x) => x.state === 'merged') || prs[0]; return over(pr.state, pr); }
  if (!out && (item.out || !local)) return over('deleted');
  if (`${await run(['worktree', 'list', '--porcelain'], opts)}\n`.includes(`\nbranch ${ref}\n`)) return { stop: 'branch_open' };
  const start = local || (out === item.head ? await at(out) : ''); // 이 Mac 의 가지만 지웠으면 앞에 올린 그대로일 때 되살려요
  if (!start) return { stop: 'branch_ahead' };
  if (!open && await holds(run, start, wt.base, opts)) return over('merged'); // PR 없이 합침
  if (out && !(await holds(run, out, start, opts))) return { stop: 'branch_ahead' };
  // 올렸던 커밋을 다른 곳에서 원격에서만 뺐으면(덮어씀) 이 Mac 에 남은 그것을 다시 올리지 않아요
  if (far && item.out && far !== item.out) {
    const gone = new Set(await onlyIn(run, item.out, [far], opts).catch(orElse([])));
    if (gone.size && (await onlyIn(run, start, [far], opts)).some((c) => gone.has(c))) return { stop: 'branch_behind' };
  }
  // 주인의 저장소에서 갈라진 자리. 주인이 브랜치를 다른 바탕으로 옮겼으면(rebase) 처음 자리(root)가 들어 있지 않아 이것부터 세요
  const fork = await run(['merge-base', start, wt.base], opts).catch(orElse(''));
  const base = out || (await holds(run, item.root, start, opts) ? item.root : fork || item.root);
  // 작업 폴더에서 저절로 도는 에이전트 설정: 새 브랜치라면 주인의 저장소에 있는 것만 실려요
  const texts = new Map();
  const read = (sha) => {
    if (!texts.has(sha)) { if (texts.size >= LINKS_MAX) throw new Error('links'); texts.set(sha, run(['cat-file', 'blob', sha], { ...opts, programs: true })); }
    return texts.get(sha);
  };
  const has = await agentFiles(run, start, opts, read);
  let known = false;
  const same = async (rev) => { known ||= has !== null && !!rev && has === await agentFiles(run, rev, opts, read); };
  for (const rev of new Set([item.root, wt.base, fork])) await same(rev);
  if (!known) { // 주인이 원격의 기본 브랜치를 합쳐 온 것: 이 Mac 의 기본 브랜치는 뒤처져 있을 수 있어요. 이 Mac 에 적힌 원격 가지는 봇도 옮길 수 있어 원격에 지금 있는 것만 봐요
    const main = there?.get(mainRef);
    if (main && await at(main)) await same(await run(['merge-base', start, main], opts).catch(orElse('')));
  }
  if (!known) return { stop: 'branch_agent' };
  return {
    from: {
      branch: item.branch, start, make: !local, base, root: item.root, out, pr: open ? { url: open.url, number: open.number } : (prs === null && item.pr) || null,
      made: Array.isArray(item.made) ? item.made : [],
    },
  };
}

/** worktree 를 지워요. 커밋이 없던 브랜치는 함께 지워요(올린 브랜치와, 처음 자리에서 움직인 브랜치는 남김). */
export async function closeWorktree(wt, { keepBranch = true, gitRun = gitDefault, env } = {}) {
  if (!wt?.top) return;
  const git = svcGit(gitRun);
  const opts = { cwd: wt.top, ...(env ? { env } : {}) };
  const gone = await git(['worktree', 'remove', '--force', wt.dir], opts).then(() => true, () => false);
  if (existsSync(wt.dir)) rmSync(wt.dir, { recursive: true, force: true });
  if (!gone) await forgetWorktree(wt, { gitRun, env }).catch(() => {});
  if (!keepBranch) await dropEmptyBranch(wt, git, opts);
}
async function dropEmptyBranch(wt, git, opts) {
  if (wt.start || !SVC_BRANCH_RE.test(wt.branch)) return; // 이어 고치던 브랜치에는 앞에서 한 것이 있어요
  const tip = await git(['rev-parse', '--verify', '--quiet', `refs/heads/${wt.branch}`], opts).catch(() => '');
  if (tip && tip === wt.base) await git(['branch', '-D', wt.branch], opts).catch(() => {});
}

/**
 * 휴지통으로 옮긴 작업 복사본의 기록만 원래 저장소에서 빼요(남으면 그 가지를 다시 쓰지 못해요). 그 자리에 무엇이든 있으면 하지 않아요.
 * `worktree prune` 은 쓰지 않아요: 잠깐 빠진 디스크에 있는 다른 작업의 기록까지 지워요. 가지와 커밋은 그대로예요.
 * emptyBranch: 처음 자리에서 움직이지 않은 가지도 지워요. 이미 빠진 기록이면 그대로 끝나고, 빼지 못했으면(잠금, 저장소가 있는 디스크가 빠짐 등) 던져요.
 */
export async function forgetWorktree(wt, { emptyBranch = false, gitRun = gitDefault, env } = {}) {
  const { top, dir } = wt;
  if (lstatSync(dir, { throwIfNoEntry: false })) return;
  if (!existsSync(top)) { if (emptyBranch) throw localError(tr('main.worktree.couldntFindBotsRepository')); return; }
  const git = svcGit(gitRun);
  const opts = { cwd: top, ...(env ? { env } : {}) };
  // git 은 한글 경로를 모아 쓴 글자(NFC)로 적어요
  const listed = async () => `${await git(['worktree', 'list', '--porcelain'], opts)}\n`.normalize('NFC').includes(`worktree ${dir.normalize('NFC')}\n`);
  await git(['worktree', 'remove', '--force', '--', dir], opts).catch(async (e) => { if (await listed()) throw e; });
  if (emptyBranch) await dropEmptyBranch(wt, git, opts);
}

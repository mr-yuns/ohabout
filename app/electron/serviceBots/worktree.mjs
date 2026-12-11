// 서비스 봇의 코드 일(서비스 봇 설계안 3절): 봇 저장소(설정의 repo)에서 실행마다 새 worktree + 브랜치 ohabout/sb<봇>-<슬러그>-r<실행> 를 만들고,
// 끝나면 바뀐 것을 커밋해 주인의 git 으로 push 하고 주인의 gh(GitHub)·glab(GitLab) 로그인으로 PR/MR 을 만든 뒤 worktree 를 지워요.
// git 은 taskWorktree.mjs 의 것(훅·fsmonitor 끔, 묻는 창 없음)에 더 굳힌 설정을 얹어 써요(svcGit, 보안 리뷰 H4):
//   · GIT_CONFIG_NOSYSTEM=1(시스템 설정은 Homebrew 처럼 사용자가 쓸 수 있는 곳일 수 있음). 시스템 설정의 자격 증명 도우미는 알려진 것(osxkeychain 등)만 -c 로 다시 넣어요.
//   · -c protocol.ext.allow=never·core.pager=cat·gc.auto=0·maintenance.auto=false, gh·glab 이 부르는 git 에도 같은 값(GIT_CONFIG_COUNT 환경 변수)
//   · 실행 전 설정 스냅숏(원격·url·filter·자격 증명·ssh·별칭 등, configSnapshot)을 worktree 를 열 때 잡아 두고, 끝낼 때(add 전) 다르면 커밋·push 하지 않아요.
//     에이전트가 .git/config 에 core.sshCommand·url.<x>.insteadOf·filter.x.clean 을 써서 실행기의 git 으로 명령을 돌리거나 다른 원격에 push 하지 못하게.
//   · worktree 의 .git 파일이 처음 만든 gitdir 을 가리키는지(바꿔치기한 gitdir 의 설정으로 돌지 않게).
// worktree 폴더는 봇 폴더 안(worktrees/<실행>)이에요.
// 병합·force push·브랜치 지우기는 하지 않아요(설계안 6.3·6.4). 바꾼 것이 없으면 브랜치도 지워 흔적을 남기지 않아요.
// 시험: test/serviceBotHome.test.mjs (실제 git, 가짜 gh)
import { BRAND_NAME } from '../../core/brand.mjs';
import { execFile } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, resolve } from 'node:path';
import { git as gitDefault } from '../taskWorktree.mjs';
import { t as tr } from '../../core/i18n/index.mjs';
import { localError } from '../localError.mjs';

/** 실행기 git 에 늘 얹는 설정(-c, 그리고 gh·glab 이 부르는 git 에는 GIT_CONFIG_COUNT 로) */
export const GIT_HARDEN = [['core.hooksPath', '/dev/null'], ['core.fsmonitor', 'false'], ['protocol.ext.allow', 'never'], ['core.pager', 'cat'], ['gc.auto', '0'], ['maintenance.auto', 'false']];
// 시스템 설정에서 다시 넣어도 되는 자격 증명 도우미(명령이 아닌 이름)
const SAFE_HELPERS = /^(?:osxkeychain|manager|manager-core|wincred|libsecret|cache(?: --timeout=\d+)?|store)$/;
// 스냅숏으로 지켜보는 설정 키(명령 실행·원격·자격 증명을 바꾸는 것)
export const WATCH_KEYS = '^(url\\.|remote\\.|branch\\.|filter\\.|credential|core\\.(sshcommand|gitproxy|hookspath|fsmonitor|askpass|editor|pager|attributesfile|worktree|bare)|protocol\\.|http\\.|include|alias\\.|diff\\.|merge\\.|gpg\\.|uploadpack\\.|receive\\.|submodule\\.|extensions\\.)';

/** 굳힌 환경: 시스템 설정 끄기 + gh·glab 이 부르는 git 에도 같은 굳힌 설정 */
export function hardenedEnv(env = process.env) {
  const out = { ...env, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
  GIT_HARDEN.forEach(([k, v], i) => { out[`GIT_CONFIG_KEY_${i}`] = k; out[`GIT_CONFIG_VALUE_${i}`] = v; });
  out.GIT_CONFIG_COUNT = String(GIT_HARDEN.length);
  return out;
}

/** 시스템 설정(GIT_CONFIG_NOSYSTEM 으로 빠짐)의 자격 증명 도우미 가운데 알려진 이름만 → -c 인자 */
async function systemHelpers(gitRun, env) {
  const out = await gitRun(['config', '--show-scope', '--get-all', 'credential.helper'], { cwd: tmpdir(), env: { ...env, GIT_CONFIG_NOSYSTEM: '' } }).catch(() => '');
  const vals = String(out).split('\n').map((l) => l.split('\t')).filter(([scope]) => scope === 'system' || scope === 'unknown').map(([, v]) => String(v || '').trim());
  return vals.filter((v) => SAFE_HELPERS.test(v)).flatMap((v) => ['-c', `credential.helper=${v}`]);
}

/** 실행기의 git: 굳힌 설정과 환경으로. → (args, opts) => Promise<string> */
export function svcGit(gitRun = gitDefault, { helpers = [] } = {}) {
  const harden = GIT_HARDEN.flatMap(([k, v]) => ['-c', `${k}=${v}`]);
  return (args, opts = {}) => gitRun([...harden, ...helpers, ...args], { ...opts, env: hardenedEnv(opts.env || process.env) });
}

/** 지켜보는 설정의 지금 값(범위·키·값 줄들, 고른 순서) */
export async function configSnapshot(run, cwd) {
  const out = await run(['config', '--show-scope', '--get-regexp', WATCH_KEYS], { cwd }).catch((e) => (e?.code === 1 ? '' : Promise.reject(e)));
  return String(out || '').split('\n').filter(Boolean).sort().join('\n');
}

/** worktree 폴더의 .git 이 가리키는 gitdir(절대 경로). 파일이 아니거나 모양이 다르면 '' */
export function gitdirOf(dir) {
  try {
    const p = resolve(dir, '.git');
    if (!lstatSync(p).isFile()) return '';
    const m = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(p, 'utf8'));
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

/** 외부 명령(gh·glab) 실행: 표준 출력(앞뒤 공백 뺌). 실패하면 stderr 끝을 붙여 던져요. */
export function runTool(cmd, args, { cwd, env = process.env, timeout = 120e3 } = {}) {
  return new Promise((done, fail) => {
    execFile(cmd, args, { cwd, env: { ...hardenedEnv(env), GH_PROMPT_DISABLED: '1', NO_COLOR: '1' }, timeout, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) { error.stderr = String(stderr || '').slice(-2000); fail(error); } else done(String(stdout || '').trim());
    });
  });
}

/**
 * 새 worktree 를 만들어요(저장소의 지금 HEAD 에서 새 브랜치). → { top, dir, branch, base }
 * @param {{ repo:string, dir:string, branch:string, gitRun?:Function, env?:object }} o
 */
export async function openWorktree({ repo, dir, branch, gitRun = gitDefault, env }) {
  if (!SVC_BRANCH_RE.test(branch)) throw localError(tr('main.worktree.branchNameIsntValid'));
  if (!repo || !existsSync(repo)) throw Object.assign(localError(tr('main.worktree.couldntFindBotsRepository')), { code: 'repo_missing' });
  const run = svcGit(gitRun);
  const opts = (cwd) => ({ cwd, ...(env ? { env } : {}) });
  const top = await run(['rev-parse', '--show-toplevel'], opts(repo)).catch(() => '');
  if (!top) throw Object.assign(localError(tr('main.worktree.botsRepositoryIsntGit')), { code: 'repo_not_git' });
  const base = await run(['rev-parse', '--verify', 'HEAD^{commit}'], opts(top));
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  mkdirSync(dirname(dir), { recursive: true, mode: 0o700 });
  // 같은 실행을 다시 받았으면(앱 종료·임대 상실 뒤, 보안 리뷰 L1) 앞 시도의 브랜치가 남아 있어요.
  // 커밋이 없고 다른 worktree 가 쓰지 않으면 지우고 같은 이름을 다시 쓰고, 커밋이 있으면 남겨 두고 -t2… 를 붙여요.
  await run(['worktree', 'prune'], opts(top)).catch(() => {});
  const used = await run(['worktree', 'list', '--porcelain'], opts(top)).catch(() => '');
  let name = branch;
  for (let t = 1; ; t++) {
    name = t === 1 ? branch : `${branch}-t${t}`;
    if (!SVC_BRANCH_RE.test(name) || t > TRIES) throw Object.assign(localError(tr('main.worktree.noMoreBranchesMade')), { code: 'branch_exists' });
    const exists = await run(['rev-parse', '--verify', '--quiet', `refs/heads/${name}`], opts(top)).then(Boolean, () => false);
    if (!exists) break;
    const extra = Number(await run(['rev-list', '--count', `${base}..refs/heads/${name}`], opts(top)).catch(() => '1')) || 0;
    if (!extra && !`${used}\n`.includes(`branch refs/heads/${name}\n`)) { await run(['branch', '-D', name], opts(top)); break; }
  }
  await run(['worktree', 'add', '-b', name, '--', dir, base], opts(top));
  // 에이전트가 돌기 전의 모습: worktree 의 gitdir, 지켜보는 설정, 원격 주소(보안 리뷰 L3: 끝날 때 다르면 멈춤)
  const gitdir = gitdirOf(dir);
  const config = await configSnapshot(run, dir).catch(() => null);
  const origin = await run(['remote', 'get-url', 'origin'], opts(dir)).catch(() => '');
  const pushUrl = origin ? await run(['remote', 'get-url', '--push', 'origin'], opts(dir)).catch(() => '') : '';
  return { top, dir, branch: name, base, gitdir, config, origin, pushUrl, host: remoteHost(origin) };
}

/**
 * 에이전트가 돈 뒤, 실행기가 이 worktree 에서 git 을 부르기 전에 볼 것. → 문제 한 줄 또는 ''
 * gitdir 이 바뀌었거나, 지켜보는 설정(원격·url·filter·자격 증명·ssh 등)이 처음과 다르면 커밋·push 하지 않아요.
 */
export async function worktreeProblem(wt, { gitRun = gitDefault, env } = {}) {
  return (await worktreeProblemCode(wt, { gitRun, env })).text;
}

// 문제 한 줄과 그 코드(main.worktree.note.<code> 문장과 짝). 문제가 없으면 { code: '', text: '' }
const BLOCK_TEXT = {
  blockedGitdir: 'worktree 의 .git 이 처음 만든 곳을 가리키지 않아요', // hangul-ok: run card note / reason posted to the room (Part A notes)
  blockedNoConfig: '실행 전 git 설정을 확인하지 못했어요', // hangul-ok: run card note / reason posted to the room (Part A notes)
  blockedConfigUnreadable: 'git 설정을 읽지 못했어요', // hangul-ok: run card note / reason posted to the room (Part A notes)
  blockedConfigChanged: 'git 설정(원격·자격 증명·필터 등)이 실행 중에 바뀌었어요', // hangul-ok: run card note / reason posted to the room (Part A notes)
  blockedOrigin: '원격 저장소(origin) 주소가 실행 중에 바뀌었어요', // hangul-ok: run card note / reason posted to the room (Part A notes)
};
const problemOf = (code) => ({ code, text: BLOCK_TEXT[code] });
async function worktreeProblemCode(wt, { gitRun = gitDefault, env } = {}) {
  if (!wt?.gitdir || gitdirOf(wt.dir) !== wt.gitdir) return problemOf('blockedGitdir');
  if (typeof wt.config !== 'string') return problemOf('blockedNoConfig');
  const now = await configSnapshot(svcGit(gitRun), wt.dir).catch(() => null);
  if (now === null) return problemOf('blockedConfigUnreadable');
  if (now !== wt.config) return problemOf('blockedConfigChanged');
  if (typeof wt.origin === 'string') {
    const run = svcGit(gitRun);
    const origin = await run(['remote', 'get-url', 'origin'], { cwd: wt.dir }).catch(() => '');
    const pushUrl = origin ? await run(['remote', 'get-url', '--push', 'origin'], { cwd: wt.dir }).catch(() => '') : '';
    if (origin !== wt.origin || pushUrl !== (wt.pushUrl || '') || remoteHost(origin) !== (wt.host || '')) return problemOf('blockedOrigin');
  }
  return { code: '', text: '' };
}

/** PR/MR 주소에서 번호 */
export function prOf(text) {
  const m = /(https?:\/\/\S+?\/(?:pull|merge_requests)\/(\d+))\b/.exec(String(text || ''));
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
 * → { commits, files, branch, pushed, pr: { url, number } | null, note, changed: string[], held? } (note: PR 을 만들지 못한 까닭 등, 사람에게 보일 한 줄)
 * approve(바뀐 파일 목록): push 전에 부름. false 면 push·PR 없이 브랜치에만 커밋해 둬요(held, 보안 리뷰 H1).
 * @param {{ top, dir, branch, base }} wt
 * @param {{ title:string, body:string, gitRun?:Function, tool?:Function, env?:object, approve?:(files:string[]) => Promise<boolean> }} o
 */
export async function finishWorktree(wt, { title, body, gitRun = gitDefault, tool = runTool, env, approve = null }) {
  const opts = { cwd: wt.dir, ...(env ? { env } : {}) };
  const subject = String(title || '').replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX) || `서비스 봇 작업 (${wt.branch})`; // hangul-ok: git commit author/subject/body (leaves the device)
  // 실행기의 git 을 부르기 전에(status·add 가 filter 를 돌 수 있음) worktree·설정이 그대로인지 봐요
  const problem = await worktreeProblemCode(wt, { gitRun, env });
  if (problem.code) return { commits: 0, files: 0, branch: wt.branch, pushed: false, pr: null, note: `${problem.text}. 커밋·push 하지 않았어요.`, code: problem.code, params: {}, blocked: true }; // hangul-ok: run card note / reason posted to the room (Part A notes)
  gitRun = svcGit(gitRun, { helpers: await systemHelpers(gitRun, opts.env || process.env) });
  const dirty = await gitRun(['status', '--porcelain'], opts);
  if (dirty) {
    await gitRun(['add', '-A'], opts);
    // 주인의 git 에 이름·메일이 없으면 커밋할 수 없어 ohabout 이름으로(주인 설정이 있으면 그대로)
    const named = await gitRun(['config', 'user.email'], opts).then(Boolean, () => false);
    await gitRun([...(named ? [] : ['-c', `user.name=${FALLBACK_NAME}`, '-c', `user.email=${FALLBACK_EMAIL}`]), 'commit', '-m', subject, '-m', `${BRAND_NAME} 서비스 봇이 만든 커밋이에요.`], opts); // hangul-ok: git commit author/subject/body (leaves the device)
  }
  const commits = Number(await gitRun(['rev-list', '--count', `${wt.base}..HEAD`], opts)) || 0;
  if (!commits) return { commits: 0, files: 0, branch: wt.branch, pushed: false, pr: null, note: '' };
  const changed = (await gitRun(['diff', '--name-only', '--no-renames', `${wt.base}..HEAD`], opts)).split('\n').filter(Boolean);
  const files = changed.length;
  const remote = await gitRun(['remote', 'get-url', 'origin'], opts).catch(() => '');
  if (!remote) return { commits, files, changed, branch: wt.branch, pushed: false, pr: null, note: `원격 저장소(origin)가 없어 브랜치 ${wt.branch}에만 커밋했어요.`, code: 'noOrigin', params: { branch: wt.branch } }; // hangul-ok: run card note / reason posted to the room (Part A notes)
  if (approve && !(await approve(changed))) {
    return { commits, files, changed, branch: wt.branch, pushed: false, pr: null, held: true, note: `주인이 push·PR 을 허용하지 않아 브랜치 ${wt.branch}에만 커밋해 뒀어요.`, code: 'heldByOwner', params: { branch: wt.branch } }; // hangul-ok: run card note / reason posted to the room (Part A notes)
  }
  try {
    await gitRun(['push', '-u', 'origin', `${wt.branch}:${wt.branch}`], opts);
  } catch {
    return { commits, files, changed, branch: wt.branch, pushed: false, pr: null, note: `브랜치 ${wt.branch}를 올리지 못했어요(주인 git 로그인을 확인해 주세요).`, code: 'pushFailed', params: { branch: wt.branch } }; // hangul-ok: run card note / reason posted to the room (Part A notes)
  }
  const text = String(body || '').slice(0, BODY_MAX) || subject;
  // PR 을 만들 곳은 실행 전에 잡아 둔 origin 의 호스트로(L3). fork(upstream) 구성에서 엉뚱한 저장소를 고르지 않게 -R 로 origin 저장소를 정해요.
  const host = typeof wt.host === 'string' ? wt.host : remoteHost(remote);
  const path = remotePath(typeof wt.origin === 'string' ? wt.origin : remote);
  const forge = forgeOf(host);
  const gitlab = forge === 'gitlab';
  if (!forge || !path) return { commits, files, changed, branch: wt.branch, pushed: true, pr: null, note: `브랜치 ${wt.branch}를 올렸어요. GitHub·GitLab 저장소가 아니라 PR은 만들지 않았어요.`, code: 'noForge', params: { branch: wt.branch } }; // hangul-ok: run card note / reason posted to the room (Part A notes)
  try {
    const out = gitlab
      ? await tool('glab', ['mr', 'create', '-R', `https://${host}/${path}`, '--source-branch', wt.branch, '--title', subject, '--description', text, '--yes'], opts)
      : await tool('gh', ['pr', 'create', '-R', host === 'github.com' ? path : `${host}/${path}`, '--head', wt.branch, '--title', subject, '--body', text], opts);
    const pr = prOf(out);
    return { commits, files, changed, branch: wt.branch, pushed: true, pr, note: pr ? '' : `브랜치 ${wt.branch}를 올렸어요. ${gitlab ? 'MR' : 'PR'} 주소를 받지 못했어요.`, ...(pr ? {} : { code: 'noPrUrl', params: { branch: wt.branch, kind: gitlab ? 'MR' : 'PR' } }) }; // hangul-ok: run card note / reason posted to the room (Part A notes)
  } catch (e) {
    const missing = e?.code === 'ENOENT';
    return { commits, files, changed, branch: wt.branch, pushed: true, pr: null, note: `브랜치 ${wt.branch}를 올렸어요. ${gitlab ? 'MR' : 'PR'}은 만들지 못했어요(${missing ? `${gitlab ? 'glab' : 'gh'}을 찾지 못함` : '주인 로그인을 확인해 주세요'}).`, code: missing ? 'prToolMissing' : 'prFailed', params: { branch: wt.branch, kind: gitlab ? 'MR' : 'PR', ...(missing ? { tool: gitlab ? 'glab' : 'gh' } : {}) } }; // hangul-ok: run card note / reason posted to the room (Part A notes)
  }
}

/** worktree 를 지워요. 커밋이 없던 브랜치는 함께 지워요(올린 브랜치는 남김). */
export async function closeWorktree(wt, { keepBranch = true, gitRun = gitDefault, env } = {}) {
  if (!wt?.top) return;
  gitRun = svcGit(gitRun);
  const opts = { cwd: wt.top, ...(env ? { env } : {}) };
  await gitRun(['worktree', 'remove', '--force', wt.dir], opts).catch(() => {});
  if (existsSync(wt.dir)) rmSync(wt.dir, { recursive: true, force: true });
  await gitRun(['worktree', 'prune'], opts).catch(() => {});
  if (!keepBranch && SVC_BRANCH_RE.test(wt.branch)) await gitRun(['branch', '-D', wt.branch], opts).catch(() => {});
}

// 담당자 PC에 설치된 claude·codex 실행 파일을 찾습니다.
// Finder 에서 연 앱은 터미널의 PATH 를 받지 못하므로 로그인 셸에 한 번 물어봅니다.
import { execFile } from 'node:child_process';
import { accessSync, constants, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import * as appLog from '../appLog.mjs';

const cache = new Map();

// 설치한 뒤 "다시 확인"을 누르면 기억해 둔 위치를 지우고 다시 찾습니다.
export function forgetLocations() {
  cache.clear();
  shellEnvLoad = null; // 셸 설정을 고친 뒤 '다시 확인'을 누르면 다시 읽습니다
}

// Finder 에서 연 앱은 ~/.zshrc 등에서 export 한 변수를 받지 못합니다. 그 변수로 Claude·Codex 에 로그인하거나
// 회사 게이트웨이·프록시·인증서를 쓰는 사람은 터미널에서는 되는데 앱에서는 "로그인이 필요해요"로 보입니다.
// 그래서 로그인 셸에 한 번 물어 AI 로그인·연결에 쓰는 변수만 받아 둡니다(그 밖의 변수는 받지 않음).
const SHELL_ENV_KEYS = /^(ANTHROPIC_\w+|CLAUDE_\w+|AWS_\w+|GOOGLE_\w+|GCLOUD_\w+|CLOUD_ML_\w+|VERTEX_\w+|OPENAI_\w+|CODEX_\w+|AZURE_\w+|MCP_\w+|HTTPS?_PROXY|https?_proxy|ALL_PROXY|all_proxy|NO_PROXY|no_proxy|NODE_EXTRA_CA_CERTS|SSL_CERT_FILE|SSL_CERT_DIR|REQUESTS_CA_BUNDLE)$/;
const ENV_MARK = '__OHABOUT_SHELL_ENV__';
let shellEnv = {};
let shellEnvLoad = null;

/** 로그인 셸이 출력한 env 결과에서 AI 로그인·연결 변수만 고릅니다(순수 함수). NUL 로 나뉜 출력과 줄로 나뉜 출력을 모두 받습니다. */
export function pickShellEnv(text) {
  const at = String(text || '').indexOf(ENV_MARK);
  if (at < 0) return {};
  const body = String(text).slice(at + ENV_MARK.length).replace(/^\n/, '');
  const out = {};
  for (const line of body.includes('\0') ? body.split('\0') : body.split('\n')) {
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq);
    if (SHELL_ENV_KEYS.test(key) && !HOST_SESSION_VARS.test(key)) out[key] = line.slice(eq + 1);
  }
  return out;
}

// 셸은 사용자 설정 파일이 정한 값만 보이게 최소 환경으로 띄웁니다(앱이 물려받은 다른 세션의 변수가 섞이지 않게).
function baseShellEnv() {
  const e = process.env;
  return Object.fromEntries(Object.entries({ HOME: e.HOME || homedir(), USER: e.USER, LOGNAME: e.LOGNAME, SHELL: e.SHELL, ZDOTDIR: e.ZDOTDIR, TMPDIR: e.TMPDIR, LANG: e.LANG || 'ko_KR.UTF-8', PATH: '/usr/bin:/bin:/usr/sbin:/sbin', TERM: 'dumb' }).filter(([, v]) => v));
}

/** 로그인 셸의 AI 관련 변수를 한 번 읽어 둡니다(실패하면 빈 값. 10초 넘게 걸리면 기다리지 않음). */
export function loadShellEnv() {
  if (shellEnvLoad) return shellEnvLoad;
  shellEnvLoad = new Promise((resolve) => {
    const shell = process.env.SHELL || '/bin/zsh';
    execFile(shell, ['-ilc', `printf '\\n${ENV_MARK}\\n'; /usr/bin/env -0 2>/dev/null || /usr/bin/env`], { timeout: 10000, maxBuffer: 1024 * 1024, env: baseShellEnv() }, (_err, stdout) => {
      shellEnv = pickShellEnv(stdout);
      resolve(shellEnv);
    });
  });
  return shellEnvLoad;
}

// 시험용: 실행 파일의 위치를 직접 정해 둡니다(이 Mac 에 설치된 claude·codex 대신 가짜 서버를 쓰게). 앱 코드에서는 부르지 않습니다.
export function setLocation(name, path) {
  cache.set(name, path);
}

// 찾는 차례(보안 검토 5): 시스템 폴더(Homebrew 등) → 로그인 셸의 PATH → 홈 아래 흔한 설치 폴더.
// 홈 아래 폴더(~/.local/bin·~/.bun/bin 등)는 내 계정으로 도는 프로그램(AI 에이전트의 셸 명령 포함)이 아무 파일이나 넣을 수 있어,
// 사용자가 PATH 로 고른 실행 파일보다 앞세우지 않습니다. PATH 에 없을 때만 씁니다(Claude 기본 설치 ~/.local/bin/claude 는 그대로 찾음).
const SYSTEM_DIRS = ['/opt/homebrew/bin', '/usr/local/bin'];
const homeDirs = (name, home = homedir()) => [join(home, '.local/bin'), join(home, `.${name}/local`), join(home, '.npm-global/bin'), join(home, '.bun/bin'), join(home, '.cargo/bin')];
// 설치 안내서에 나오는 홈 아래 폴더(버전 관리 도구 포함). 여기 밖의 내 계정이 쓸 수 있는 폴더에서 찾으면 앱 기록에 남깁니다(쓰기는 막지 않음).
const KNOWN_HOME = [/^\.local\/bin$/, /^\.[\w-]+\/local$/, /^\.npm-global\/bin$/, /^\.bun\/bin$/, /^\.cargo\/bin$/, /^\.nvm\/versions\/node\/[^/]+\/bin$/, /^\.volta\/bin$/,
  /^\.asdf\/shims$/, /^\.local\/share\/mise\/(shims|installs\/.+\/bin)$/, /^\.local\/share\/fnm\/.+\/bin$/, /^Library\/pnpm$/, /^\.yarn\/bin$/, /^\.deno\/bin$/, /^\.proto\/(bin|shims)$/, /^\.pyenv\/shims$/, /^go\/bin$/];

/**
 * 찾은 실행 파일이 내 계정이 쓸 수 있는, 설치 안내서에 없는 폴더에 있는지(순수 판단 + 쓰기 권한 확인). 있으면 그 폴더, 아니면 빈 글자.
 * @param {string} path 실행 파일 경로
 */
export function unlistedDir(path, { home = homedir(), writable = (d) => { try { accessSync(d, constants.W_OK); return true; } catch { return false; } } } = {}) {
  const dir = dirname(String(path || ''));
  if (!dir.startsWith('/') || SYSTEM_DIRS.includes(dir)) return '';
  const rel = dir.startsWith(`${home}/`) ? dir.slice(home.length + 1) : null;
  if (rel != null && KNOWN_HOME.some((re) => re.test(rel))) return '';
  return writable(dir) ? dir : '';
}

function noteFound(name, path) {
  const dir = path ? unlistedDir(path) : '';
  if (dir) appLog.warn('locate', `${name} 실행 파일을 내 계정이 쓸 수 있는 폴더에서 찾았어요: ${dir}`); // hangul-ok: 이 Mac 의 기록(appLog)
}

function fromLoginShell(name) {
  return new Promise((resolve) => {
    const shell = process.env.SHELL || '/bin/zsh';
    execFile(shell, ['-lc', `command -v ${name}`], { timeout: 8000 }, (err, stdout) => {
      const path = String(stdout || '').trim().split('\n').pop();
      resolve(!err && path && existsSync(path) ? path : null);
    });
  });
}

export async function locate(name) {
  await loadShellEnv(); // 실행 파일을 쓰기 전에 셸의 로그인 변수를 받아 둠(처음 한 번만 기다림)
  if (cache.has(name)) return cache.get(name);
  const found = SYSTEM_DIRS.map((d) => join(d, name)).find((p) => existsSync(p))
    || (await fromLoginShell(name))
    || homeDirs(name).map((d) => join(d, name)).find((p) => existsSync(p));
  if (found) { cache.set(name, found); noteFound(name, found); } // 못 찾은 결과는 기억하지 않습니다(설치하면 바로 찾게).
  return found || null;
}

/**
 * 여러 실행 파일을 한 번에 찾습니다(에이전트 플랫폼 수십 개를 확인할 때 셸을 하나만 띄움). → Map(name → 경로|null)
 * 시스템 폴더를 먼저 보고, 없는 것은 로그인 셸의 `command -v` 한 번으로, 그래도 없으면 홈 아래 흔한 설치 폴더에서 찾습니다.
 */
export async function locateMany(names) {
  await loadShellEnv();
  const out = new Map();
  const rest = [];
  for (const name of new Set(names || [])) {
    if (!/^[\w.+-]+$/.test(name)) { out.set(name, null); continue; }
    if (cache.has(name)) { out.set(name, cache.get(name)); continue; }
    const hit = SYSTEM_DIRS.map((d) => join(d, name)).find((p) => existsSync(p));
    if (hit) { cache.set(name, hit); out.set(name, hit); } else rest.push(name);
  }
  if (rest.length) {
    const found = await new Promise((resolve) => {
      const shell = process.env.SHELL || '/bin/zsh';
      // 이름마다 "이름<탭>경로" 한 줄(못 찾으면 경로 없음). 이름은 위에서 글자를 확인했습니다. -i 로 .zshrc 의 PATH(nvm 등)까지 받습니다.
      const script = rest.map((n) => `printf '%s\\t%s\\n' ${n} "$(command -v ${n} 2>/dev/null)"`).join('; ');
      execFile(shell, ['-ilc', script], { timeout: 15000, maxBuffer: 1024 * 1024 }, (_err, stdout) => resolve(String(stdout || '')));
    });
    const paths = new Map(found.split('\n').map((l) => l.split('\t')).filter((x) => x.length === 2));
    for (const name of rest) {
      const p = (paths.get(name) || '').trim();
      const ok = (p.startsWith('/') && existsSync(p) ? p : null) || homeDirs(name).map((d) => join(d, name)).find((x) => existsSync(x)) || null;
      if (ok) { cache.set(name, ok); noteFound(name, ok); }
      out.set(name, ok);
    }
  }
  return out;
}

// 앱을 다른 Claude Code·Claude 앱 세션 안(터미널 등)에서 띄웠을 때 따라 들어오는 그 세션의 변수. 자식 Claude·Codex 가
// 자기를 그 세션의 하위 실행으로 잘못 알거나(진입점·세션 번호) 그 세션의 통로(메시지 소켓·토큰)를 쓰지 않게 뺍니다.
// Finder 에서 연 앱에는 원래 없는 값들입니다.
// 로그인·제공자·인증서 같은 사용자 설정 변수(CLAUDE_CODE_USE_BEDROCK·CLAUDE_CODE_OAUTH_TOKEN·CLAUDE_CODE_CLIENT_CERT 등)는 남기고,
// 상위 세션을 가리키는 표지(진입점·세션 번호·SSE 포트·메시지 통로·호스트 앱 표지)만 뺍니다.
// 호스트 앱이 자기 하위 실행에만 넣는 표지(마칠 때 부를 도구·하위 메모 폴더·찾은 것 알리기·계정 표지·추론 강도 등)도 뺍니다.
// 이 값이 남으면 ohabout 의 Claude 가 없는 도구(mcp__ccd_turn__wrap_up 등)를 기다리거나 상위 세션의 폴더에 쓰려 해 도구·훅이 실패할 수 있어요
// (Claude Code 안에서 띄운 개발 앱에서 실제로 물려받은 값).
const HOST_SESSION_VARS = /^(CLAUDECODE|CLAUDE_CODE_(ENTRYPOINT|SSE_PORT|SESSION_ID|HOST_SESSION_ID|CHILD_SESSION|EXECPATH|MESSAGING_SOCKET|MESSAGING_TOKEN|DESKTOP_APP_VERSION|SDK_HAS_HOST_AUTH_REFRESH|SESSION_ATTENDED|HOST_SHORT_TEMP_DIRS|TERMINAL_MCP_TOOLS|CHILD_NOTES_DIR|REPORT_FINDINGS|EMIT_TOOL_USE_SUMMARIES|EMIT_STARTUP_TIMING|STARTUP_FAILURE_RESULTS|EAGER_FLUSH|ENABLE_SDK_FILE_CHECKPOINTING|ORGANIZATION_UUID|ACCOUNT_UUID|USER_EMAIL)|CLAUDE_AGENT_SDK_VERSION|CLAUDE_AGENT_SDK_MCP_NO_PREFIX|CLAUDE_PID|CLAUDE_EFFORT|AI_AGENT|CLAUDE_PLUGIN_(DATA|ROOT)|CODEX_COMPANION_.+)$/;

/** 자식 프로세스에 넘길 환경(순수 함수): 상위 Claude 세션의 변수를 빼고 PATH 를 넓힙니다. */
export function cleanChildEnv(env, home = homedir()) {
  const out = Object.fromEntries(Object.entries(env || {}).filter(([k]) => !HOST_SESSION_VARS.test(k)));
  const extra = ['/opt/homebrew/bin', '/usr/local/bin', join(home, '.local/bin')];
  const parts = new Set([...(out.PATH || '').split(':').filter(Boolean), ...extra, '/usr/bin', '/bin', '/usr/sbin', '/sbin']);
  return { ...out, PATH: [...parts].join(':') };
}

// GUI 앱에서 띄우는 자식 프로세스가 node·git 등을 찾을 수 있게 PATH 를 넓힙니다.
// 앱이 받은 변수가 우선이고, 셸에서 읽은 AI 로그인·연결 변수는 빠진 것만 채웁니다.
export function childEnv() {
  return cleanChildEnv({ ...shellEnv, ...process.env });
}

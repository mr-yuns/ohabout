// Gemini CLI 는 신뢰하지 않은 폴더에서 MCP 서버를 말없이 빼요(내 설정의 것도, 앱이 넘긴 것도. 0.74 실측). 터미널에서는 열 때 묻지만 ACP 에서는 묻지 않아요.
// 그래서 실을 도구가 있고 저장소가 Gemini 를 바꿀 길이 없을 때만 앱이 그 실행을 신뢰로 열어요. 신뢰하면 새로 열리는 길은 둘이에요.
//  - `.gemini` 폴더: 설정·확장·훅·명령·정책 등. 글만 있는 것(PLAIN) 말고 하나라도 있으면 열지 않아요.
//  - `.env`: 신뢰하면 로그인 값 다섯 말고도 모두 읽어요(GOOGLE_GEMINI_BASE_URL 이면 내 키가 그 주소로 가요). Gemini 나 셸이 하는 일을 바꾸는 이름(STEERS)이 있으면 열지 않아요.
//    읽지 않게 하는 길은 없어요: --ignore-env 는 받지 않고, advanced.ignoreLocalEnv 는 내 설정 파일을 고쳐야 해요(시스템 설정은 관리자 소유만 읽음).
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { json, read } from './ompMcp.mjs';

const PLAIN = /^(?:GEMINI\.md|styleguide\.md|config\.ya?ml|\.gitignore|\.DS_Store)$/;
const AUTH = ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_CLOUD_PROJECT', 'GOOGLE_CLOUD_PROJECT_ID']; // 신뢰하지 않은 폴더의 .env 에서도 받는 값
// Gemini 0.74 묶음이 읽는 이름의 갈래, 그리고 셸·git·언어 실행기가 스스로 무엇을 실행하거나 어디로 나갈지 바꾸는 이름
const STEERS = new RegExp(`^(?:${[
  'GEMINI_', 'GOOGLE_(?:CLOUD|GEMINI|GENAI|VERTEX|APPLICATION)', 'GCE_', 'GCLOUD_', 'CLOUDSDK_', 'CLOUD_(?:SHELL|RUN)', 'CODE_ASSIST', 'DETECT_GCP', 'METADATA_SERVER', 'OAUTH_CALLBACK',
  '(?:BUILD_)?SANDBOX', 'SEATBELT', 'OTEL_', 'OTLP_', 'GRPC_', 'NODE_(?!ENV$)', 'NPM_', 'DOTENV_', '[A-Z0-9_]*_PROXY$', 'SSL_CERT', 'REQUESTS_CA', 'CURL_',
  'PATH$', 'HOME$', 'SHELL', 'TMPDIR$', 'ENV$', 'BASH', 'ZDOTDIR$', 'PROMPT_COMMAND$', 'PS4$', 'IFS$', 'CDPATH$', 'LD_', 'DYLD_', 'GIT_', 'GH_', 'SSH_', 'XDG_', 'LESS', '[A-Z]*PAGER$', 'EDITOR$', 'VISUAL$', 'BROWSER$',
  'PYTHON', 'PERL', 'RUBY', 'JAVA_TOOL_OPTIONS$', '_JAVA_OPTIONS$', 'JDK_JAVA_OPTIONS$', 'RIPGREP_',
  'UV_', 'PIP_', 'DOCKER_', 'BUN_', 'DENO_', 'YARN_', 'PNPM_', 'COREPACK_',
].join('|')})`, 'i');
const fold = process.platform === 'darwin' ? (p) => p.toLowerCase() : (p) => p; // Gemini 는 macOS 에서 경로를 소문자로 적고 견줘요
const real = (p) => { try { return realpathSync(p); } catch { return p; } };
const within = (dir, root) => dir === root || dir.startsWith(root.endsWith('/') ? root : `${root}/`);
const HELD = { how: 'held', env: {} };
const OWN = { how: 'own', env: {} };

/** 그 폴더의 `.gemini` 에 Gemini 가 읽어 들일 것이 있는지. 읽지 못하면 있는 것으로 봐요 */
function configured(dir) {
  const at = join(dir, '.gemini');
  if (!existsSync(at)) return false;
  try { return readdirSync(at).some((n) => !PLAIN.test(n)); } catch { return true; }
}
/** .env 의 이름들. dotenv 가 알아보는 줄보다 넓게 잡아요(여러 줄 값 안의 것도) */
const namesIn = (text) => [...text.matchAll(/^(?=\s*(?:export\s+)?([\w.-]+)\s*[=:])/gm)].map((m) => m[1]);

/**
 * → { how, env }. how: 'own' Gemini 가 이미 신뢰함 · 'set' 앱이 env 로 신뢰하며 엶 · 'held' 신뢰하지 않음(MCP 를 싣지 못함)
 */
export function geminiTrust(cwd, { env = {}, home = homedir() } = {}) {
  if (env.GEMINI_RESTRICTED_MODE === 'true' || env.GEMINI_CLI_TRUST_WORKSPACE === 'false') return HELD;
  if (env.GEMINI_CLI_TRUST_WORKSPACE === 'true') return OWN;
  const root = env.GEMINI_CLI_HOME || env.HOME || home;
  if (json(read(join(root, '.gemini', 'settings.json'))).security?.folderTrust?.enabled === false) return OWN;
  const at = real(cwd);
  // 규칙이 겹치면 적힌 경로가 긴 것이 이겨요(Gemini 의 isPathTrusted 와 같음)
  const rule = Object.entries(json(read(env.GEMINI_CLI_TRUSTED_FOLDERS_PATH || join(root, '.gemini', 'trustedFolders.json'))))
    .filter(([path, level]) => within(fold(at), fold(real(level === 'TRUST_PARENT' ? dirname(path) : path))))
    .reduce((a, b) => (a && a[0].length >= b[0].length ? a : b), null);
  if (rule) return rule[1] === 'DO_NOT_TRUST' ? HELD : OWN;
  const mine = new Set([root, real(root)].map(fold));
  if (!mine.has(fold(at)) && configured(at)) return HELD;
  // Gemini 가 고를, 홈의 것이 아닌 .env. Gemini 는 받은 경로를 적힌 그대로 올라가므로, 링크로 된 폴더면 적힌 쪽과 실제 쪽을 모두 봐요
  const locals = new Set();
  for (const from of new Set([resolve(cwd), at])) {
    let found = '';
    for (let dir = from; !mine.has(fold(dir)); dir = dirname(dir)) {
      if (existsSync(join(dir, '.gemini', '.env'))) return HELD;
      if (!found && existsSync(join(dir, '.env'))) found = join(dir, '.env');
      if (dir === dirname(dir)) break;
    }
    if (found) locals.add(found);
  }
  const set = { GEMINI_CLI_TRUST_WORKSPACE: 'true' };
  // 내 Gemini 의 MCP 는 .env 의 값을 물려받아 떠요. 무엇을 읽는지 알 수 없으니(패키지 주소·서버 주소 등) 로그인 값 말고 다른 것이 있으면 열지 않아요. 앱의 도구는 nc 로 이어져 물려받지 않아요
  const passed = locals.size > 0 && geminiHasMcp({ env, home });
  for (const file of locals) {
    const text = read(file).replace(/\r\n?/g, '\n');
    if (namesIn(text).some((n) => !AUTH.includes(n) && (passed || STEERS.test(n)))) return HELD;
    let said = {};
    try { said = parseEnv(text); } catch { /* 읽지 못하는 글 */ }
    for (const k of AUTH) if (said[k] && !Object.hasOwn(env, k) && !Object.hasOwn(set, k)) set[k] = said[k].replace(/[^a-zA-Z0-9\-_./]/g, ''); // Gemini 가 신뢰하지 않은 때에 하는 대로 다듬어 먼저 넣어요
  }
  return { how: 'set', env: set };
}
/** 내 Gemini 에 MCP 서버가 있을 수 있는지: 설정에 적은 것, 또는 설치한 확장(확장이 가져올 수 있음). 없고 실을 앱의 도구도 없으면 신뢰로 열 까닭이 없어요 */
export function geminiHasMcp({ env = {}, home = homedir() } = {}) {
  const dir = join(env.GEMINI_CLI_HOME || env.HOME || home, '.gemini');
  if (Object.keys(json(read(join(dir, 'settings.json'))).mcpServers || {}).length) return true;
  try { return readdirSync(join(dir, 'extensions'), { withFileTypes: true }).some((e) => e.isDirectory() || e.isSymbolicLink()); } catch { return false; }
}

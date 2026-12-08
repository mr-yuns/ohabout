// 서비스 봇 Codex 실행의 CODEX_HOME(봇 전용 홈). Codex 는 사용자 지침(전역 AGENTS.md·AGENTS.override.md)을 늘 CODEX_HOME 에서 읽고,
// app-server 의 thread/start 에는 그것을 빼는 칸이 없어요(codex 0.172 codex-home/src/instructions: CodexHomeUserInstructionsProvider).
// 그래서 봇 실행은 앱 폴더 안의 봇 전용 홈에서 app-server 를 따로 띄워요.
// 이 홈에 두는 것(보안 리뷰 H3·M2):
// - auth.json: 내 로그인 원본을 가리키는 링크. Codex 0.172 는 링크를 따라가 원본에 쓰고(login/src/auth/storage_file.rs resolve_auth_file) 잠금 파일도
//   원본 옆에 둬요(storage_commit.rs). 토큰을 새로 받아도 내 Codex 로그인과 갈라지지 않아요.
// - config.toml: 내 설정을 링크하지 않고, 모델·공급자 칸만 골라 새로 써요(실행마다 다시 씀). mcp_servers 는 비우고 notify 도 비워요.
//   내 설정의 MCP 서버(임의 코드 실행·화면 조작 도구 포함)·developer_instructions·notify·승인/샌드박스 기본값·projects 신뢰 목록이 봇 실행에 실리지 않아요.
// - rules/: 빈 폴더(내 규칙을 링크하지 않음). 내 execpolicy 의 decision="allow" 는 승인 방식과 상관없이 샌드박스 밖에서 묻지 않고 실행돼서
//   (codex-rs core/src/exec_policy.rs Decision::Allow → Skip{bypass_sandbox}) 봇 실행에 실리면 안 돼요. 강제 승인 규칙은 실행 폴더의
//   .codex/rules/ohabout-guard.rules(codexGuard.mjs)만 있어요.
// - 전역 지침·훅(hooks.json·hooks)·플러그인·메모리·스킬은 두지 않아요(있으면 지움).
// 원본에 auth.json 파일이 없으면(키체인 로그인 등: 키체인 열쇠가 CODEX_HOME 경로로 정해져 봇 홈에서는 로그인이 안 됨) null 을 돌려주고,
// 실행은 하지 않아요(execute.mjs codex_home). 평소 홈으로 돌리면 내 규칙·MCP·지침이 다시 실려서예요.
// 봇 홈 안의 것은 링크를 따라가지 않고(lstat) 지운 뒤 다시 만들어요. 시험: test/serviceBotPolicy.test.mjs
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** 봇 홈에 원본을 가리키는 링크로 두는 것. 이 밖의 것은 링크하지 않아요. */
export const BOT_CODEX_LINKS = ['auth.json'];
/** 봇 홈에 있으면 지우는 것(사용자 지침·훅·플러그인·메모리·스킬) */
export const BOT_CODEX_DROP = ['AGENTS.md', 'AGENTS.override.md', 'hooks.json', 'hooks', 'skills', 'plugins', 'memories', 'prompts'];

export const codexSourceHome = (env = process.env) => (env.CODEX_HOME ? String(env.CODEX_HOME) : join(homedir(), '.codex'));

// 내 config.toml 에서 옮기는 맨 위 칸(모델·공급자). 이 밖의 칸(mcp_servers·notify·developer_instructions·approval_policy·sandbox_mode·projects·
// profiles·hooks·shell_environment_policy 등)은 옮기지 않아요.
const TOP_KEYS = new Set([
  'model', 'model_provider', 'model_reasoning_effort', 'model_reasoning_summary', 'model_verbosity', 'model_context_window', 'model_auto_compact_token_limit',
  'model_supports_reasoning_summaries', 'model_max_output_tokens', 'openai_base_url', 'chatgpt_base_url', 'service_tier', 'preferred_auth_method', 'forced_login_method', 'forced_chatgpt_workspace_id',
]);
const KEY_RE = /^\s*([A-Za-z0-9_-]+|"[^"]*")((?:\s*\.\s*(?:[A-Za-z0-9_-]+|"[^"]*"))*)\s*=/;
// 한 줄에 끝나지 않는 값(여러 줄 글·배열·표) → 건너뛸 방법 { quote } | { depth } | null
const multiline = (line) => {
  const v = line.slice(line.indexOf('=') + 1).trim();
  if (/^("""|''')/.test(v)) return v.slice(3).includes(v.slice(0, 3)) ? null : { quote: v.slice(0, 3) };
  const depth = (v.match(/[[{]/g) || []).length - (v.match(/[\]}]/g) || []).length;
  return depth > 0 ? { depth } : null;
};

/**
 * 내 config.toml 글에서 봇 홈에 쓸 최소 설정을 만들어요(TOML 을 다 읽지 않고 줄 단위로 골라요. 한 줄에 끝나지 않는 값은 옮기지 않아요).
 * 옮기는 것: TOP_KEYS 칸(한 줄 값), [model_providers.<이름>]·그 아래 표, model_providers.… 점 키. 늘 notify = [], mcp_servers = {}.
 */
export function botCodexConfig(text) {
  const head = [];
  const tables = [];
  let table = null; // 지금 표의 이름(null = 맨 위)
  let keep = false;
  let skipping = null; // 여러 줄 값을 건너뛰는 중
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '');
    if (skipping) {
      if (skipping.quote) { if (line.includes(skipping.quote)) skipping = null; continue; }
      skipping.depth += (line.match(/[[{]/g) || []).length - (line.match(/[\]}]/g) || []).length;
      if (skipping.depth <= 0) skipping = null;
      continue;
    }
    if (/^\s*\[\[/.test(line)) { table = '[['; keep = false; continue; }
    const h = /^\s*\[\s*([^\][]+?)\s*\]\s*(?:#.*)?$/.exec(line);
    if (h) {
      table = h[1];
      keep = /^model_providers\s*\.\s*(?:[A-Za-z0-9_-]+|"[^"]*")(?:\s*\.\s*(?:[A-Za-z0-9_-]+|"[^"]*"))*$/.test(table);
      if (keep) tables.push(`[${table}]`);
      continue;
    }
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const k = KEY_RE.exec(line);
    if (!k) continue;
    skipping = multiline(line);
    if (skipping) continue;
    if (table === null) {
      const top = k[1].replace(/"/g, '');
      if ((TOP_KEYS.has(top) && !k[2]) || top === 'model_providers') head.push(line.trim());
    } else if (keep) tables.push(line.trim());
  }
  return [
    '# ohabout 서비스 봇 전용 Codex 설정(앱이 실행마다 다시 써요). 내 ~/.codex/config.toml 에서 모델·공급자 칸만 옮겼어요.', // hangul-ok: comment in a config file written to disk
    ...head,
    'notify = []',
    'mcp_servers = {}',
    '',
    ...tables,
    '',
  ].join('\n');
}

const writeAtomic = (path, text) => {
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, text, { mode: 0o600 });
  renameSync(tmp, path);
};

/**
 * 봇 전용 CODEX_HOME 을 준비해요. → 그 경로, 쓸 수 없으면 null
 * @param {string} dir 봇 홈(앱 폴더 안)
 * @param {string} [source] 내 CODEX_HOME
 */
export function prepareBotCodexHome(dir, source = codexSourceHome()) {
  if (!dir || !source) return null;
  let auth;
  try { auth = statSync(join(source, 'auth.json')); } catch { return null; }
  if (!auth.isFile()) return null;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (lstatSync(dir).isSymbolicLink()) return null;
  for (const name of BOT_CODEX_DROP) rmSync(join(dir, name), { recursive: true, force: true });
  for (const name of BOT_CODEX_LINKS) {
    const from = join(source, name);
    const to = join(dir, name);
    let cur = null;
    try { cur = lstatSync(to); } catch {}
    if (cur?.isSymbolicLink() && readlinkSync(to) === from) continue;
    if (cur) rmSync(to, { recursive: true, force: true });
    if (existsSync(from)) symlinkSync(from, to);
  }
  // config.toml: 옛 판의 링크든 Codex 가 고쳐 쓴 파일이든 지우고 최소 설정으로 다시 써요(링크를 따라 원본에 쓰지 않게 먼저 지움)
  let mine = '';
  try { mine = readFileSync(join(source, 'config.toml'), 'utf8'); } catch {}
  rmSync(join(dir, 'config.toml'), { force: true });
  writeAtomic(join(dir, 'config.toml'), botCodexConfig(mine));
  // rules/: 늘 빈 폴더(옛 판이 둔 링크나 그 안의 파일은 지움)
  rmSync(join(dir, 'rules'), { recursive: true, force: true });
  mkdirSync(join(dir, 'rules'), { mode: 0o700 });
  return dir;
}

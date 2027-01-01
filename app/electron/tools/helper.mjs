// 원격 MCP 의 headersHelper: 이어질 때마다 로그인 머리글을 만들어 주는 명령이에요(Codex 의 이름은 http_headers_helper). Claude Code 와 같은 규칙을 따라요(https://code.claude.com/docs/en/mcp).
//   · 셸에서 실행하고 표준 출력의 JSON 객체(이름: 글)를 머리글로 써요. 10초까지 기다리고, 적힌 머리글과 이름이 같으면 이것이 이겨요.
//   · 플러그인의 것은 그 플러그인 폴더에서, 내 설정의 것은 ~/.claude 에서 실행해요.
//   · 결과를 적어 두지 않아요. 서버가 401·403 으로 답하면 한 번 더 실행해, 값이 달라졌으면 같은 요청을 다시 보내요.
// 명령 속 ${CLAUDE_PLUGIN_ROOT} 는 글자를 바꾸지 않고 환경 변수로 넘겨요: 셸이 풀고, 경로의 빈칸이나 따옴표가 명령을 깨지 않아요.
import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { track } from '../procs.mjs';
import { parseJson } from './format.mjs';

export const HELPER_MS = 10e3;
const OUT_MAX = 256 * 1024;
const isDir = (d) => { try { return !!d && statSync(d).isDirectory(); } catch { return false; } };

/** 나온 글 → 머리글 | null. 이름이나 값이 머리글로 쓸 수 없는 모양이면 그 줄만 빼요 */
export function helperHeaders(text) {
  const v = parseJson(String(text || '').trim());
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const out = {};
  for (const [k, x] of Object.entries(v)) { if (typeof x !== 'string') continue; try { new Headers([[k, x]]); out[k] = x; } catch { /* 머리글이 될 수 없음 */ } }
  return out;
}

/** 명령을 한 번 실행해요 → 머리글 | null(실패·시간 지남·모르는 모양). env: 넘길 환경 변수(비밀로 보이는 것은 부르는 쪽이 뺌) */
export function runHelper(command, { root = '', env = {}, name = '', url = '', ms = HELPER_MS } = {}) {
  return new Promise((ok) => {
    let out = '';
    let timer = null;
    const end = (v) => { clearTimeout(timer); child?.stdout?.destroy(); ok(v); };
    let child = null;
    try {
      child = spawn('/bin/sh', ['-c', command], {
        cwd: [root, join(env.HOME || homedir(), '.claude'), env.HOME, homedir()].find(isDir), stdio: ['ignore', 'pipe', 'ignore'], detached: true,
        env: { ...env, CLAUDE_CODE_MCP_SERVER_NAME: name, CLAUDE_CODE_MCP_SERVER_URL: bare(url), ...(root ? { CLAUDE_PLUGIN_ROOT: root, PLUGIN_ROOT: root } : {}) },
      });
    } catch { ok(null); return; }
    track(child, 'mcp-headers');
    child.on('error', () => end(null));
    child.stdout.on('error', () => {});
    child.stdout.on('data', (d) => { if (out.length < OUT_MAX) out += d; });
    const done = (code) => end(code === 0 ? helperHeaders(out) : null);
    child.on('close', done);
    child.on('exit', (code) => { setTimeout(() => done(code), 300).unref(); }); // 브라우저 로그인을 기다리는 것을 뒤에 남기는 명령은 표준 출력이 닫히지 않을 수 있어요
    timer = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* 이미 끝남 */ } end(null); }, ms);
  });
}
/** 주소에 적힌 비밀번호와 물음표 뒤를 뺀 것 */
function bare(url) { try { const u = new URL(url); return u.origin + u.pathname; } catch { return ''; } }

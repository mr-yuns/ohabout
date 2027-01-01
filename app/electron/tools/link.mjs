// 추가한 MCP 를 에이전트에 이어 주는 곳. 에이전트에는 언제나 stdio 서버 { command: '/usr/bin/nc', args: ['-U', <소켓>] } 로 넘겨요(askMcp.mjs 와 같은 방식).
//   · 그래서 주소·명령·토큰이 에이전트의 설정이나 프로세스 인자에 남지 않고, http 를 못 하는 에이전트도 쓰고, 로그인은 앱에서 한 번이면 돼요.
//   · 소켓은 앱이 켜져 있는 동안만 있는 0700 폴더 안의 짐작할 수 없는 이름이에요. MCP 정의·판·넣은 값·작업 폴더가 같으면 같은 소켓이에요
//     (작업 폴더를 가르는 까닭: 자기 폴더를 보고 일하는 stdio 서버가 있어, 그 작업의 폴더에서 띄워야 해요).
//   · stdio MCP: 연결마다 그 명령을 새로 띄워 바이트를 그대로 이어요. 연결이 끊기면 그 프로세스 무리를 끝내요.
//   · http MCP: 연결마다 StreamableHTTPClientTransport 하나(안 되면 SSE). 메시지를 그대로 옮기고, 세션이 만료되면(404) 다시 열어 이어 가요.
//   · headersHelper 가 있는 http MCP: 이어질 때 그 명령이 만든 머리글을 붙이고, 401·403 이면 한 번 더 실행해 다시 보내요(helper.mjs).
//   · 에이전트가 처음 묻는 것(initialize)에 도구가 정한 시간 안에 답하지 않으면 이음이 대신 오류로 답하고 그 도구를 '연결 실패'로 적어요.
//     세션을 여는 동안 MCP 를 기다리는 에이전트가 있어, 멈춘 도구 하나가 대화까지 멈추지 않게요(추가할 때의 확인은 받느라 오래 걸릴 수 있어 넉넉히).
//   · 다른 출처로 리디렉션되면 앱이 붙인 머리글(넣은 값·토큰)을 모두 떼고 따라가요(sameOriginHeaders).
// 도구를 끄면 새 연결을 받지 않고(이어진 것은 그 작업이 끝날 때까지), 지우거나 로그아웃하면 이어진 것도 끊어요.
import { execFile, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs';
import net from 'node:net';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { duplexPair } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { t } from '../../core/i18n/index.mjs';
import { track } from '../procs.mjs';
import { ToolAuth } from './auth.mjs';
import { cleanRel, fill, rootVars } from './format.mjs';
import { HELPER_MS, runHelper } from './helper.mjs';
import { reachable, serviceOf } from './services.mjs';
import { TOKEN } from './store.mjs';

export const NC = '/usr/bin/nc';
const CHECK_STDIO_MS = 120e3; // npx·uvx 는 처음에 받느라 오래 걸려요
const CHECK_HTTP_MS = 40e3;
const INIT_MS = 10e3; // 작업 중의 연결이 첫 답을 기다리는 만큼
const INIT_MAX_MS = 45e3; // 추가할 때 오래 걸렸던 도구는 그 두 배까지, 그래도 에이전트가 세션 열기를 포기하는 때(60초)보다는 앞서
const LINE_MAX = 64 * 1024 * 1024;
const PROTOCOL = '2025-06-18';
// 추가한 도구에 넘기지 않는 것: AI 로그인과 비밀로 보이는 변수. 필요한 것은 그 도구의 값 넣기로 받아요
const HIDE = /^(ANTHROPIC|OPENAI|CLAUDE|CODEX|AZURE|MCP|AI)_|KEY|TOKEN|SECRET|PASSW|CREDENTIAL|^GIT_|^ELECTRON_|^ROOM_/i;
const hash = (s) => createHash('sha256').update(s).digest('hex').slice(0, 24);

const KEEP_HEADERS = /^(?:accept|content-type|mcp-protocol-version|mcp-session-id|last-event-id)$/i; // 규약의 머리글(세션 번호는 그 서버가 준 것)
/**
 * 리디렉션을 직접 따라가는 fetch: 다른 출처로 가면 규약의 머리글만 남기고 모두 떼요. fetch 가 스스로 떼는 것은 Authorization·Cookie 뿐이라 X-API-Key 같은 값이 새 주소로 따라가요.
 * 로그인(auth.mjs)의 요청은 SDK 가 redirect: 'manual' 로 보내 다른 출처로는 따라가지 않아요(코드와 갱신 토큰이 본문에 있음).
 */
export function sameOriginHeaders(fetchImpl) {
  return async (input, init = {}) => {
    let url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    let o = { ...init, redirect: 'manual' };
    for (let left = 5; ; left -= 1) {
      const res = await fetchImpl(url, o);
      const to = [301, 302, 303, 307, 308].includes(res.status) ? res.headers.get('location') : '';
      if (!to || !left || init.redirect === 'manual') return res;
      const next = new URL(to, url);
      if (!/^https?:$/.test(next.protocol)) return res;
      let headers = new Headers(o.headers);
      if (next.origin !== url.origin) headers = new Headers([...headers].filter(([k]) => KEEP_HEADERS.test(k)));
      await res.body?.cancel().catch(() => {});
      const get = res.status === 303 || (res.status < 303 && String(o.method || 'GET').toUpperCase() === 'POST');
      if (get) headers.delete('content-type');
      o = { ...o, headers, ...(get ? { method: 'GET', body: undefined } : {}) };
      url = next;
    }
  };
}

/** 로그인 셸의 PATH(nvm·mise 로 깐 node·uv 를 찾게). 한 번 묻고 기억해요 */
let pathOnce = null;
export function loginPath(env = process.env) {
  pathOnce ??= new Promise((ok) => {
    execFile(env.SHELL || '/bin/zsh', ['-ilc', "printf '\\n__OHABOUT_PATH__%s\\n' \"$PATH\""], { timeout: 10e3, env: { HOME: env.HOME || homedir(), USER: env.USER, LOGNAME: env.LOGNAME, SHELL: env.SHELL, ZDOTDIR: env.ZDOTDIR, TMPDIR: env.TMPDIR, TERM: 'dumb', PATH: '/usr/bin:/bin:/usr/sbin:/sbin' } }, (_e, out) => ok(/__OHABOUT_PATH__(.*)/.exec(String(out || ''))?.[1]?.trim() || ''));
  });
  return pathOnce;
}

/** 에이전트가 더 기다릴 것이 없는 답: 도구 목록이거나 오류. 도구가 없는 서버는 initialize 의 답에서 알아봐요 */
const LISTED = /"tools"\s*:\s*\[|"error"\s*:\s*\{/;

const LAZY_MS = 1500;
export class ToolLinks {
  /** @param {{ secrets, env?: () => object, loginPath?: () => Promise<string>, openExternal?, fetch?, warn?, noticed?: (id, mcp, patch) => void, needs: (tool) => object[], rootOf: (tool) => string, dataOf: (tool) => string, tmp?: string, loginMs?: number, initMs?: number }} o */
  constructor({ secrets, env = () => process.env, loginPath: path = () => loginPath(env()), openExternal, fetch: fetchImpl = fetch, warn = () => {}, noticed = () => {}, needs, rootOf, dataOf, services, tmp = '/tmp', loginMs, initMs = INIT_MS }) {
    fetchImpl = sameOriginHeaders(fetchImpl);
    Object.assign(this, { secrets, env, path, fetch: fetchImpl, warn, noticed, needs, rootOf, dataOf, services, tmp, initMs });
    this.auth = new ToolAuth({ secrets, openExternal, fetch: fetchImpl, warn, loginMs });
    this.dir = '';
    this.socks = new Map(); // 열쇠 → { path, server, id }
    this.live = new Map(); // 도구 id → 이어져 있는 흐름들(문을 닫은 소켓의 것도)
    this.slow = new Map(); // `${도구}/${mcp}` → 답하지 않은 때. Claude Code 는 실패하면 바로 한 번 더 이어서, 그때는 짧게만 기다려요(실측 23초 → 15초). 확인이 되면 지워요
    this.checks = new Map(); // `${도구}/${mcp}` → 도는 확인을 끊는 함수
    this.closed = false;
  }

  // ---------- 소켓

  /** 넣은 값이 바뀌면 다른 소켓이 되게: 값 자체가 아니라 지문만 */
  async #key(tool, mcp, cwd) { const s = await this.secrets.get(tool.id); return hash(JSON.stringify([tool.id, tool.ver, mcp.name, mcp.def, s.fields || {}, cwd])); }

  /** 이 MCP 를 에이전트에 넘길 stdio 서버 → { command, args }. cwd: 그 작업의 폴더 */
  async bridge(tool, mcp, { cwd = '' } = {}) {
    const at = mcp.def.type === 'stdio' && !mcp.def.cwd ? cwd : '';
    const key = await this.#key(tool, mcp, at);
    const kept = this.socks.get(key);
    if (kept && (await kept.ready.then(() => true, () => false)) && existsSync(kept.path)) return { command: NC, args: ['-U', kept.path] };
    if (this.closed) throw new Error('closed');
    if (kept) { this.socks.delete(key); kept.server.close(); }
    if (!this.dir || !existsSync(this.dir)) { this.dir = realpathSync(mkdtempSync(join(this.tmp, 'oht-'))); chmodSync(this.dir, 0o700); }
    const path = join(this.dir, `${randomBytes(12).toString('hex')}.s`);
    if (!this.live.has(tool.id)) this.live.set(tool.id, new Set());
    const live = this.live.get(tool.id);
    const slow = `${tool.id}/${mcp.name}`;
    const server = net.createServer((sock) => {
      sock.on('error', () => {});
      live.add(sock);
      sock.on('close', () => live.delete(sock));
      const conn = { told: false }; // 이 연결이 더 기다릴 것이 없는지
      row.conns.push(conn);
      if (row.conns.length > 50) row.base += row.conns.splice(0, row.conns.length - 50).length;
      let asked = false;
      const tell = () => { conn.told = true; };
      sock.on('close', tell);
      sock.pause();
      let heardLast = '';
      sock.on('data', (d) => { if (asked) return; const said = heardLast + String(d); heardLast = said.slice(-20); asked = said.includes('"tools/list"'); });
      const write = sock.write.bind(sock);
      let last = ''; // 답이 나뉘어 와도 알아보게 앞 조각의 끝을 이어 봐요
      sock.write = (d, ...rest) => {
        if (!conn.told) {
          const said = last + String(d); last = said.slice(-200);
          if (LISTED.test(said) || (/"serverInfo"/.test(said) && !/"tools"\s*:\s*\{/.test(said))) tell();
          else if (/"serverInfo"/.test(said)) setTimeout(() => { if (!asked) tell(); }, LAZY_MS).unref?.(); // 말을 받고서야 목록을 묻는 에이전트
        }
        return write(d, ...rest);
      };
      this.#serve(sock, tool, mcp, { cwd: at, initMs: Date.now() - (this.slow.get(slow) || 0) < 60e3 ? Math.min(2000, this.initMs) : Math.max(this.initMs, Math.min(INIT_MAX_MS, (mcp.took || 0) * 2000)), onProblem: (p) => { if (p.error?.key === 'tooSlow') this.slow.set(slow, Date.now()); if (p.state && !p.quiet) this.noticed(tool.id, mcp.name, p); } });
    });
    const row = { path, server, id: tool.id, conns: [], base: 0, ready: new Promise((ok, no) => { server.once('error', no); server.listen(path, () => { try { chmodSync(path, 0o600); } catch { /* 폴더가 이미 0700 */ } ok(); }); }) };
    this.socks.set(key, row);
    try { await row.ready; } catch (e) { this.socks.delete(key); throw e; }
    server.on('error', (e) => this.warn('socket', e));
    return { command: NC, args: ['-U', path] };
  }
  /** 세션을 열기 앞의 자리: 이 소켓들에 그때까지 이어진 수. 그 뒤에 이어진 것만 봐요 */
  marks(paths) { return [...this.socks.values()].filter((s) => paths.includes(s.path)).map((s) => ({ s, from: s.base + s.conns.length })); }
  /**
   * 세션을 연 뒤에 도구를 잇는 에이전트(Qwen Code 등)는 첫 말이 도구보다 먼저 가면 도구가 없는 줄 알아요. 이은 것이 목록을 받아 갈 때까지 기다려요.
   * 이미 다 받아 갔으면 바로 끝나고, 아직 잇지 않은 에이전트(말을 받은 뒤에 이음)는 joinMs 만 봐요.
   */
  async heard(marks, { signal, joinMs = 400, mostMs = 6000, afterMs = 150 } = {}) {
    if (!marks.length) return;
    const at = Date.now();
    const rest = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
    const since = (m) => m.s.conns.slice(Math.max(0, m.from - m.s.base));
    let waited = false;
    while (!signal?.aborted && Date.now() - at < mostMs) {
      const news = marks.map(since);
      if (news.every((list) => list.every((c) => c.told)) && (news.every((list) => list.length) || Date.now() - at >= joinMs)) break;
      waited = true;
      await rest(25);
    }
    if (waited && !signal?.aborted && marks.some((m) => since(m).length)) await rest(afterMs); // 받은 목록을 에이전트가 제 도구로 올리는 사이
  }
  #drop(id, { cut }) { for (const [key, s] of this.socks) if (s.id === id) { this.socks.delete(key); s.server.close(); rmSync(s.path, { force: true }); } if (cut) for (const x of this.live.get(id) || []) x.destroy(); }
  /** 도구가 바뀜: 꺼졌으면 새 연결을 받지 않고, 없어졌으면 이어진 것도 끊어요 */
  moved(id, tool) { if (!tool) this.#drop(id, { cut: true }); else if (!tool.on) this.#drop(id, { cut: false }); }
  /** 도는 연결 확인을 끊어요(띄운 프로세스도 끝나요). 그 확인의 답은 null */
  cut(id) { for (const [at, stop] of [...this.checks]) if (at.startsWith(`${id}/`)) stop(); }
  async forget(id) { this.auth.cancel(id); this.cut(id); this.#drop(id, { cut: true }); }
  close() { this.closed = true; for (const stop of [...this.checks.values()]) stop(); for (const id of [...this.live.keys()]) this.#drop(id, { cut: true }); if (this.dir) rmSync(this.dir, { recursive: true, force: true }); this.dir = ''; }

  // ---------- 로그인
  async login(tool, mcp) { return this.auth.login(tool.id, mcp.name, mcp.def.url.includes('${') || serviceOf(mcp.def, this.services)?.local ? (await this.#resolve(tool, mcp, '')).url : mcp.def.url, { name: tool.title }); }
  loginCancel(id) { this.auth.cancel(id); }
  async logout(tool) { await this.auth.logout(tool.id); this.#drop(tool.id, { cut: true }); }

  // ---------- 정의에 값 채우기

  async #resolve(tool, mcp, cwd) {
    const kept = await this.secrets.get(tool.id);
    const fields = Object.fromEntries(this.needs(tool).map((n) => [n.key, (!tool.confirm?.[n.key] && kept.fields?.[n.key]) || n.value || ''])); // 새 주소로 보내도 되는지 아직 확인하지 않은 값은 넣지 않아요
    const env = this.env() || {};
    const root = this.rootOf(tool);
    const vars = { ...Object.fromEntries(['HOME', 'USER', 'LOGNAME', 'PATH', 'TMPDIR', 'SHELL', 'LANG'].map((k) => [k, env[k] || (k === 'HOME' ? homedir() : '')])), PWD: cwd || homedir(), CLAUDE_PROJECT_DIR: cwd || homedir(), PROJECT_DIR: cwd || homedir(), workspaceFolder: cwd || homedir(), ...(root ? rootVars(root, this.dataOf(tool)) : {}), ...fields };
    const { helper, ...plain } = mcp.def;
    const full = { ...fill(plain, vars), ...(helper ? { helper } : {}) };
    const drop = (map) => Object.fromEntries(Object.entries(map || {}).filter(([k, v]) => v !== '' && !/^\$\{[^}]+\}$/.test(v) && !(/^(Bearer|Token|Basic)\s*$/i.test(v)) && k));
    return reachable({ ...full, env: drop(full.env), headers: drop(full.headers), token: fields[`${TOKEN}${mcp.name}`] || '', root }, this.services);
  }

  // ---------- 연결 하나

  /** 흐름(소켓) 하나에 MCP 를 이어요. onProblem: 까닭 { state, error } */
  #serve(sock, tool, mcp, o) {
    sock.pause();
    this.#resolve(tool, mcp, o.cwd).then((def) => { if (sock.destroyed) return; if (def.type === 'stdio') return this.#serveStdio(sock, tool, def, o); this.#serveHttp(sock, tool, mcp, def, o); }).catch((e) => { this.warn(`link ${tool.key}`, e); o.onProblem({ state: 'failed', error: { key: 'cantConnect' } }); sock.destroy(); });
  }

  /** 띄우는 명령에 넘길 환경 변수: 로그인 셸의 PATH 를 더하고, 비밀로 보이는 것은 빼요 */
  async #spawnEnv() {
    const base = this.env() || {};
    const shell = await this.path().catch(() => '');
    const PATH = [...new Set([...shell.split(':'), ...String(base.PATH || '').split(':')].filter((p) => p.startsWith('/')))].join(':') || '/usr/bin:/bin';
    return { ...Object.fromEntries(Object.entries(base).filter(([k, v]) => typeof v === 'string' && !HIDE.test(k))), PATH };
  }

  async #serveStdio(sock, tool, def, { cwd, onProblem, initMs = 0 }) {
    const common = await this.#spawnEnv();
    if (sock.destroyed) return;
    const env = { ...common, ...(def.root ? { CLAUDE_PLUGIN_ROOT: def.root, PLUGIN_ROOT: def.root, CLAUDE_PLUGIN_DATA: this.dataOf(tool), PLUGIN_DATA: this.dataOf(tool) } : {}), ...def.env };
    const inPack = def.root && def.cwd && !isAbsolute(def.cwd) ? join(def.root, cleanRel(def.cwd) ?? '') : '';
    const at = [inPack || (isAbsolute(def.cwd || '') ? def.cwd : ''), cwd, def.root, homedir()].find((d) => { try { return !!d && statSync(d).isDirectory(); } catch { return false; } });
    const command = /^\.{1,2}\//.test(def.command) ? resolve(def.root || at, def.command) : def.command;
    const child = spawn(command, def.args, { cwd: at, env, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
    track(child, 'mcp');
    let said = false;
    let late = false;
    let err = '';
    const stop = () => { if (child.exitCode !== null || child.signalCode || !child.pid) return; const kill = (s) => { try { process.kill(-child.pid, s); } catch { try { child.kill(s); } catch { /* 이미 끝남 */ } } }; kill('SIGTERM'); setTimeout(() => { if (child.exitCode === null && !child.signalCode) kill('SIGKILL'); }, 2000).unref(); };
    child.on('error', (e) => { onProblem({ state: 'failed', error: e.code === 'ENOENT' ? { key: 'commandMissing', params: { name: command.split('/').pop().slice(0, 60) } } : { key: 'cantStart' } }); sock.destroy(); });
    child.stdout.once('data', () => { said = true; });
    child.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    child.stdin.on('error', () => {});
    child.on('exit', (code) => { if (!said && !late) { this.warn(`mcp ${tool.key} exit ${code}`); onProblem({ state: 'failed', error: /ENOENT|command not found|No such file/i.test(err) && !/npm|registry/i.test(err) ? { key: 'cantStart' } : { key: 'stopped' }, quiet: true }); } });
    child.on('close', () => sock.end());
    sock.on('close', () => { child.stdin.end(); stop(); });
    if (initMs) firstAnswer(sock, child.stdout, initMs, (id, broken) => {
      late = true;
      this.warn(`mcp ${tool.key} no answer`);
      onProblem({ state: 'failed', error: { key: 'tooSlow' } });
      child.stdout.unpipe(sock);
      if (!sock.destroyed) sock.write(`${broken ? '\n' : ''}${JSON.stringify(slowAnswer(tool, id))}\n`);
      stop();
    });
    sock.pipe(child.stdin);
    child.stdout.pipe(sock);
    sock.resume();
  }

  /**
   * headersHelper 의 머리글을 붙이는 fetch(연결 하나의 것). 함께 나간 요청들은 한 번의 실행을 나눠 써요.
   * pick(만든 머리글에 로그인이 있는지) → 그때 쓸 fetch: 로그인을 만들지 않는 명령이면 앱의 로그인을 그대로 써요
   */
  #helped(tool, mcp, def, pick) {
    const { origin } = new URL(def.url);
    let made = null; // Promise<머리글>
    const run = () => this.#spawnEnv().then((env) => runHelper(def.helper, { root: def.root, env, name: mcp.name, url: def.url })).then((h) => { if (!h) this.warn(`mcp ${tool.key} headersHelper failed`); return h || {}; });
    return async (input, init = {}) => {
      const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
      if (url.origin !== origin) return this.fetch(url, init);
      const send = (extra) => { const headers = new Headers(init.headers); for (const [k, v] of Object.entries(extra)) headers.set(k, v); return pick(Object.keys(extra).some((k) => k.toLowerCase() === 'authorization'))(url, { ...init, headers }); };
      made ??= run();
      const used = made;
      const before = await used;
      const res = await send(before);
      if (res.status !== 401 && res.status !== 403) return res;
      if (made === used) made = run(); // 다른 요청이 이미 새로 만들었으면 그것을
      const fresh = await made;
      if (!Object.keys(fresh).length || JSON.stringify(fresh) === JSON.stringify(before)) return res;
      await res.body?.cancel().catch(() => {});
      return send(fresh);
    };
  }

  #serveHttp(sock, tool, mcp, def, { onProblem, initMs = 0 }) {
    const url = new URL(def.url);
    if (initMs && def.helper) initMs += HELPER_MS; // 머리글을 만드는 명령이 걸리는 만큼 더
    const given = Object.keys(def.headers).some((h) => h.toLowerCase() === 'authorization');
    const headers = { ...def.headers, ...(def.token && !given ? { Authorization: `Bearer ${def.token}` } : {}) };
    let ownAuth = given || !!def.token;
    let helperAuth = false; // 머리글 명령이 로그인(Authorization)을 만들었는지
    // 사람이 넣은 로그인 값(토큰 칸·${…} 자리)이 있는지: 명령이 로그인을 만들지 않았는데 그 값으로 막히면 값 넣기로 안내해요
    const typed = !!def.token || Object.entries(mcp.def.headers || {}).some(([k, v]) => k.toLowerCase() === 'authorization' && /\$\{/.test(String(v)));
    const signIn = this.auth.fetcher(tool.id, mcp.name, def.url);
    const base = def.helper ? this.#helped(tool, mcp, def, (made) => { helperAuth = made; ownAuth = given || !!def.token || made; return ownAuth ? this.fetch : signIn; }) : ownAuth ? this.fetch : signIn;
    let waiting = null; // 답을 지켜보는 요청 { msg, timer }: initialize 와 첫 tools/list
    let listed = false;
    let late = null; // 제때 답이 오지 않은 요청
    const watch = (msg) => {
      if (!initMs || waiting) return;
      waiting = { msg, timer: setTimeout(() => {
        waiting = null;
        late = msg;
        this.warn(`mcp ${tool.key} no answer`);
        onProblem({ state: 'failed', error: { key: 'tooSlow' } });
        out(slowAnswer(tool, msg.id));
        const l = link;
        link = null;
        l?.tr.close().catch(() => {});
      }, initMs) };
    };
    const out = (m) => { if (waiting && m.id === waiting.msg.id && !m.method) { clearTimeout(waiting.timer); waiting = null; } if (!sock.destroyed) sock.write(`${JSON.stringify(m)}\n`); };
    let link = null; // { send, close, kind }
    let init = null; // 에이전트가 보낸 initialize(세션을 다시 열 때 씀)
    let hush = new Set(); // 다시 열며 앱이 보낸 요청의 답은 넘기지 않아요
    let opening = Promise.resolve();
    let closed = false;
    const open = (kind) => {
      const opts = { requestInit: { headers }, fetch: base, redirectPolicy: 'follow' }; // 따라가는 규칙은 sameOriginHeaders 가 맡아요
      const tr = kind === 'sse' ? new SSEClientTransport(url, opts) : new StreamableHTTPClientTransport(url, opts);
      tr.onmessage = (m) => {
        if (late) return;
        if (m.id !== undefined && init && m.id === init.id && m.result?.protocolVersion) tr.setProtocolVersion?.(m.result.protocolVersion);
        const wait = hush.has(m.id) && !m.method ? this.waiting?.get(`${tool.id}${m.id}`) : null;
        if (wait) { if (m.result?.protocolVersion) tr.setProtocolVersion?.(m.result.protocolVersion); hush.delete(m.id); wait(m); return; }
        out(m);
      };
      tr.onerror = () => {}; // 요청의 실패는 send 가 던져요. 듣기 연결이 끊긴 것은 SDK 가 다시 이어요
      if (kind === 'sse') tr.onclose = () => { if (!closed) sock.end(); };
      return { tr, kind };
    };
    const close = async () => { closed = true; clearTimeout(waiting?.timer); const l = link; link = null; if (!l) return; try { if (l.kind === 'http') await Promise.race([l.tr.terminateSession(), new Promise((r) => { setTimeout(r, 3000).unref(); })]); } catch { /* 이미 끝난 세션 */ } await l.tr.close().catch(() => {}); };
    const codeOf = (e) => (Number.isInteger(e?.code) ? e.code : Number(/HTTP (\d{3})|status(?: code)?:? (\d{3})/i.exec(e?.message || '')?.slice(1).find(Boolean)) || 0);
    const start = async (msg) => {
      const first = def.type === 'sse' ? 'sse' : 'http';
      link = open(first);
      try { await link.tr.start(); await link.tr.send(msg); } catch (e) {
        if (late || closed || first === 'sse' || ![400, 404, 405, 406, 415].includes(codeOf(e))) throw e;
        await link.tr.close().catch(() => {});
        link = open('sse');
        await link.tr.start();
        await link.tr.send(msg);
      }
    };
    /** 만료된 세션을 새로 열어요: initialize 와 initialized 를 앱이 대신 보내고 답은 넘기지 않음 */
    const reopen = async () => {
      await link?.tr.close().catch(() => {});
      link = open('http');
      const id = `ohabout-${randomBytes(6).toString('hex')}`;
      hush.add(id);
      this.waiting ??= new Map();
      const got = new Promise((ok, no) => { this.waiting.set(`${tool.id}${id}`, ok); setTimeout(() => no(new Error('reopen timeout')), 20e3).unref(); });
      try { await link.tr.start(); await link.tr.send({ ...init, id }); await got; await link.tr.send({ jsonrpc: '2.0', method: 'notifications/initialized' }); } finally { this.waiting.delete(`${tool.id}${id}`); }
    };
    const problem = (e) => {
      const code = codeOf(e);
      if (def.helper && (helperAuth || (given && !typed)) && (code === 401 || code === 403)) return { state: 'failed', error: { key: 'helperLogin', params: { name: tool.title } }, quiet: true }; // 넣을 값이 없는 로그인. 다음 요청 때 명령을 다시 실행해요
      if (code === 401 || e?.name === 'UnauthorizedError') return ownAuth ? { state: 'fields', error: { key: 'badToken' } } : serviceOf(mcp.def, this.services)?.hint ? { state: 'fields', token: true, error: undefined } : { state: 'login', error: undefined }; // 로그인할 수 없는 곳은 바로 토큰 칸으로
      if (code === 403) return { state: ownAuth ? 'fields' : 'login', error: ownAuth ? { key: 'badToken' } : undefined };
      return { state: 'failed', error: { key: def.refused || (code >= 500 ? 'serviceDown' : 'cantConnect') }, quiet: true };
    };
    const pass = async (msg) => {
      try {
        if (msg.method === 'initialize') {
          init = msg;
          watch(msg);
          opening = start(msg);
          opening.catch(() => {});
          await opening;
          return;
        }
        // initialize 앞의 물음(새 규격의 server/discover 등): 이 이음은 모르는 것이라고 답하면 에이전트가 initialize 로 이어 가요(실측 Claude 2.1.352·Codex 0.180)
        if (!init) { if (msg.id !== undefined && msg.method) out({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } }); return; }
        await opening.catch(() => {});
        if (msg.method === 'tools/list' && msg.id !== undefined && !listed) { listed = true; if (link) watch(msg); }
        if (!link) throw new Error('not connected');
        try { await link.tr.send(msg); } catch (e) {
          if (codeOf(e) !== 404 || link?.kind !== 'http' || !init || closed) throw e;
          opening = reopen();
          await opening;
          await link.tr.send(msg);
        }
      } catch (e) {
        if (closed || msg === late) return;
        const p = problem(e);
        this.warn(`mcp ${tool.key} ${codeOf(e) || e?.name || ''}`);
        onProblem(p);
        if (msg.id !== undefined && msg.method) out({ jsonrpc: '2.0', id: msg.id, error: { code: -32000, message: p.state === 'login' ? t('main.tools.linkLogin', { name: tool.title }) : t(`main.tools.${p.error?.key || 'cantConnect'}`, p.error?.params) } });
      }
    };
    const dec = new StringDecoder('utf8');
    let buf = '';
    sock.on('data', (d) => {
      buf += dec.write(d);
      if (buf.length > LINE_MAX) { sock.destroy(); return; }
      for (let at = buf.indexOf('\n'); at >= 0; at = buf.indexOf('\n')) {
        const row = buf.slice(0, at).trim();
        buf = buf.slice(at + 1);
        if (!row) continue;
        let msg;
        try { msg = JSON.parse(row); } catch { out({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); continue; }
        if (msg && typeof msg === 'object') pass(msg);
      }
    });
    sock.on('close', () => { close(); });
    sock.resume();
  }

  // ---------- 연결해 보기

  /** 에이전트와 같은 길로 한 번 이어 도구 수를 세요 → { state, tools, error }. 같은 것을 다시 확인하거나 cut 하면 앞의 확인은 바로 끝나고 null */
  async check(tool, mcp) {
    const at = `${tool.id}/${mcp.name}`;
    this.checks.get(at)?.();
    let stop;
    let stopped = false;
    const cut = new Promise((ok) => { stop = () => { stopped = true; ok(null); }; });
    this.checks.set(at, stop);
    try { return await this.#check(tool, mcp, cut, () => stopped); } finally { if (this.checks.get(at) === stop) this.checks.delete(at); }
  }
  async #check(tool, mcp, cut, stopped) {
    if (mcp.def.type !== 'stdio') await this.#resolve(tool, mcp, '').then((d) => this.auth.only(tool.id, mcp.name, d.url)).catch((e) => this.warn('auth', e)); // 앞 주소에서 받은 로그인은 지워요
    if (stopped()) return null;
    const [mine, theirs] = duplexPair();
    let why = null;
    let onWhy = () => {};
    mine.on('error', () => {});
    theirs.on('error', () => {});
    const ended = new Promise((ok) => { mine.on('close', ok); mine.on('end', ok); });
    const began = Date.now();
    let took = 0; // 첫 답과 첫 도구 목록 가운데 오래 걸린 쪽(초): 작업 중의 연결이 이만큼은 기다려 주게
    this.#serve(theirs, tool, mcp, { cwd: '', onProblem: (p) => { why = p; onWhy(); } });
    const waits = new Map();
    let buf = '';
    const dec = new StringDecoder('utf8');
    mine.on('data', (d) => { buf += dec.write(d); for (let at = buf.indexOf('\n'); at >= 0; at = buf.indexOf('\n')) { const row = buf.slice(0, at); buf = buf.slice(at + 1); let m = null; try { m = JSON.parse(row); } catch { continue; } if (m?.method && m.id !== undefined) { mine.write(`${JSON.stringify(m.method === 'ping' ? { jsonrpc: '2.0', id: m.id, result: {} } : m.method === 'roots/list' ? { jsonrpc: '2.0', id: m.id, result: { roots: [] } } : { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } })}\n`); } else if (waits.has(m?.id)) { waits.get(m.id)(m); waits.delete(m.id); } } });
    let n = 0;
    const ask = (method, params) => new Promise((ok) => { const id = ++n; waits.set(id, ok); mine.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); });
    const work = (async () => {
      const hi = await ask('initialize', { protocolVersion: PROTOCOL, capabilities: { roots: {} }, clientInfo: { name: 'ohabout', version: '1' } });
      took = Math.ceil((Date.now() - began) / 1000);
      if (!hi.result) return why || { state: 'failed', error: { key: 'cantConnect' } };
      mine.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
      let tools = 0;
      if (hi.result.capabilities?.tools) for (let cursor, i = 0; i < 50; i++) {
        const asked = Date.now();
        const r = await ask('tools/list', cursor ? { cursor } : {});
        if (!i) took = Math.max(took, Math.ceil((Date.now() - asked) / 1000));
        if (!r.result) return why || { state: 'failed', error: { key: 'cantConnect' } };
        tools += Array.isArray(r.result.tools) ? r.result.tools.length : 0;
        cursor = r.result.nextCursor;
        if (!cursor) break;
      }
      return { state: 'ready', tools, error: undefined };
    })();
    let timer;
    const late = new Promise((ok) => { timer = setTimeout(() => ok({ state: 'failed', error: { key: 'tooSlow' } }), mcp.def.type === 'stdio' ? CHECK_STDIO_MS : CHECK_HTTP_MS); });
    const gone = Promise.race([ended.then(() => new Promise((r) => { setTimeout(r, 50); })), new Promise((ok) => { onWhy = () => { if (why.state !== 'failed' || !why.quiet) ok(); }; })]).then(() => why || { state: 'failed', error: { key: 'stopped' } });
    try { const r = await Promise.race([work, late, gone, cut]); if (!r) return null; if (r.state === 'ready') this.slow.delete(`${tool.id}/${mcp.name}`); return { state: r.state, tools: r.tools || 0, error: r.error, took: r.state === 'ready' ? took : 0, ...(r.token ? { token: true } : {}) }; } finally { clearTimeout(timer); mine.destroy(); theirs.destroy(); }
  }

  /** 이 주소가 MCP 인지 → { type, title } | null */
  async isMcp(url) {
    const ask = (init) => this.fetch(url, { ...init, signal: AbortSignal.timeout(15e3) });
    try {
      const res = await ask({ method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'ohabout', version: '1' } } }) });
      if (res.status === 401 && /bearer/i.test(res.headers.get('www-authenticate') || '')) { await res.body?.cancel().catch(() => {}); return { type: 'http', title: '' }; }
      if (res.ok && /json|event-stream/.test(res.headers.get('content-type') || '')) {
        let text = '';
        for await (const c of res.body) { text += Buffer.from(c).toString('utf8'); if (text.length > 256 * 1024 || /"serverInfo"[\s\S]*\}\s*\}/.test(text)) break; }
        const m = /\{[\s\S]*\}/.exec(text.replace(/^(event|id|retry):.*$/gm, '').replace(/^data: ?/gm, ''));
        let info = null;
        try { info = JSON.parse(m?.[0] || '')?.result; } catch { /* 다른 답 */ }
        if (info?.protocolVersion) return { type: 'http', title: String(info.serverInfo?.title || info.serverInfo?.name || '').replace(/[\u0000-\u001f]/g, '').slice(0, 80) };
      } else await res.body?.cancel().catch(() => {});
      const sse = await ask({ headers: { accept: 'text/event-stream' } });
      const yes = sse.ok && /event-stream/.test(sse.headers.get('content-type') || '');
      await sse.body?.cancel().catch(() => {});
      return yes ? { type: 'sse', title: '' } : null;
    } catch { return null; }
  }
}

/** 첫 답이 늦은 도구 대신 에이전트에 주는 오류 */
const slowAnswer = (tool, id) => ({ jsonrpc: '2.0', id, error: { code: -32000, message: `${tool.title}: ${t('main.tools.tooSlow')}` } });
/**
 * 바이트를 그대로 옮기는 이음에서 initialize 와 첫 tools/list 의 답을 지켜봐요(여기서 멈춘 도구는 에이전트를 말할 때마다 기다리게 해요).
 * 물은 뒤 ms 안에 답이 없으면 onLate(그 요청의 id, 줄이 끝나지 않은 채인지). 도구 목록까지 왔거나 도구가 없는 서버면 더 보지 않아요
 */
function firstAnswer(sock, stdout, ms, onLate) {
  let ask = 'initialize'; // 지켜볼 다음 요청
  let id;
  let timer = null;
  let cut = false;
  const rows = (fn, flood = () => {}) => {
    const dec = new StringDecoder('utf8');
    let buf = '';
    return (d) => {
      buf += dec.write(d);
      for (let at = buf.indexOf('\n'); at >= 0; at = buf.indexOf('\n')) { let m = null; try { m = JSON.parse(buf.slice(0, at)); } catch { /* 기록 줄 */ } buf = buf.slice(at + 1); if (m && fn(m)) return; }
      if (buf.length > 1024 * 1024) { buf = ''; flood(); }
    };
  };
  const done = () => { clearTimeout(timer); sock.off('data', sent); stdout.off('data', came); };
  const sent = rows((m) => { if (id !== undefined || m.method !== ask || m.id === undefined) return false; id = m.id; timer = setTimeout(() => { done(); onLate(id, cut); }, ms); return false; });
  const read = rows((m) => {
    if (id === undefined || m.id !== id || m.method) return false;
    if (ask === 'tools/list' || !m.result?.capabilities?.tools) { done(); return true; }
    clearTimeout(timer);
    ask = 'tools/list';
    id = undefined;
    return false;
  }, () => { if (id !== undefined) done(); }); // 답이 아주 길면 오고 있는 것이에요
  const came = (d) => { cut = d.at(-1) !== 10; read(d); };
  sock.on('data', sent);
  stdout.on('data', came);
  sock.on('close', done);
}

// Codex 실행부: 앱이 codex app-server 를 띄워 JSON-RPC(stdio)로 작업을 시킵니다.
// - 로그인: 담당자가 이 Mac의 Codex 에 해 둔 ChatGPT 로그인을 그대로 씁니다.
// - 내 비공개 대화: ~/.codex/config.toml 의 MCP 서버와 플러그인을 Codex 가 그대로 불러옵니다.
// - 남이 보낸 질문 조사·놓친 내용 요약: 내 Codex 설정의 MCP 서버·플러그인을 끄고, 승인을 묻지 않는(= 권한을 더 받을 수 없는)
//   읽기 전용 샌드박스에서 돕니다. 비밀값이 들기 쉬운 파일은 샌드박스가 읽기를 막습니다.
import { BRAND_NAME } from '../../core/brand.mjs';
import { CodexHosts } from './codexHosts.mjs';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { resolve } from 'node:path';
import { locate, childEnv } from './locate.mjs';
import { codexDenyGlobs } from './sensitive.mjs';
import { codexGuardPaths } from './workGuard.mjs';
import { sayProgress, sayText } from './progressInfo.mjs';
import { track } from '../procs.mjs';
import { codexRunOptions, codexPreset, codexOwnMode } from '../aiOptions.mjs';
import { codexLimitKind, stoppedBy } from '../aiError.mjs';
import { codexSlashItems } from '../aiCommands.mjs';
import { codexStatus } from './statusLine.mjs';
import { codexRuleChoice, codexRuleDecision } from './permissionRules.mjs';
import { isolatedAiOptions, testIsolation } from '../simHooks.mjs';
import { codexMcpRows, CODEX_MCP_NAME } from '../sessionControl.mjs';
import { liveFeed, subFeed, lineDiff } from './feed.mjs';
import { codexReplyShown, codexReplyText } from './codexMarkup.mjs';
import { keepImage, keepImageFile } from './aiStore.mjs';
import * as appLog from '../appLog.mjs';
import { maskSecrets } from '../secrets.mjs';
import { prepareIsolation } from './isolation.mjs';
import { t as tr } from '../../core/i18n/index.mjs';
import { ownError } from './ownError.mjs';
import { NC_BRIDGE } from '../askMcp.mjs';

// 이번 실행에서 이미 보인 Codex 설정 파일 경고(statusLine.mjs 의 config 표시)
const SHOWN_CONFIG_NOTES = new Set();
// 피드마다 받는 중인 답 글(메시지 번호 → { raw, phase }). 받은 조각을 모아 두었다가 표시를 걷어 낸 글로 조각을 고쳐 씁니다.
// 보조 에이전트 피드(subFeed)는 이벤트마다 새로 만들어지므로 본 피드(store)에 "보조 칸/번호"로 모아요.
const SAID = new WeakMap();
const saidKey = (feed, id) => (feed.storeKey ? feed.storeKey(id) : id);
function saidOf(feed, id, phase) {
  const store = feed.store || feed;
  let m = SAID.get(store);
  if (!m) SAID.set(store, (m = new Map()));
  const k = saidKey(feed, id);
  if (!m.has(k)) m.set(k, { raw: '', phase: phase ?? null });
  else if (phase) m.get(k).phase = phase;
  return m.get(k);
}
const saidHas = (feed, id) => !!SAID.get(feed.store || feed)?.has(saidKey(feed, id));
const saidDrop = (feed, id) => SAID.get(feed.store || feed)?.delete(saidKey(feed, id));

// 쓰지 않는 동안에는 app-server 를 내려 둡니다(로그인만 해도 계속 떠 있지 않게).
const IDLE_STOP_MS = 5 * 60e3;
// 요청마다 기다리는 시간. 답이 없으면 그 요청을 거두고(pending 에서 지움), 작업에 쓰는 요청이면 그 app-server 를 내립니다
// (다음 요청은 새로 띄운 app-server 로). 한 요청이 멈춰 같은 실행기를 기다리는 다음 요청이 막히지 않게 합니다.
//   initMs: 띄운 뒤 첫 응답(initialize) · requestMs: 스레드 열기·이어 가기(MCP 서버를 띄우느라 길 수 있음)
//   infoMs: 모델 목록·사용 한도·로그인 확인 같은 조회 · stuckMs: [멈춤]·시간 초과 뒤에도 끝나지 않을 때 app-server 를 내리기까지
//   historyMs: 지난 차례 읽기(thread/turns/list·thread/read 의 차례 전체). 긴 스레드는 한 쪽의 답이 수 MB~수십 MB 이고, app-server 가
//   다른 일(모델 목록 받기·MCP 서버 띄우기 등)로 바쁠 때는 가벼운 조회도 20초를 넘긴 적이 있어(account/read), 조회와 같은 20초(infoMs)로는
//   긴 스레드를 열 때 "Codex가 답하지 않아요(thread/turns/list)"로 끝날 수 있었습니다. 쪽 나누기(최근 것부터 15개씩)는 그대로 씁니다.
export const CODEX_TIMEOUTS = { initMs: 60e3, requestMs: 120e3, infoMs: 20e3, stuckMs: 15e3, historyMs: 90e3 };
/** 시험용: 기다리는 시간을 줄입니다. 앱 코드에서는 부르지 않습니다. */
export function setCodexTimeouts(patch) {
  Object.assign(CODEX_TIMEOUTS, patch);
}
const STDERR_KEEP = 4096; // 실패했을 때 까닭을 보이려고 남기는 stderr 의 끝(바이트)

/**
 * 받아 둔 계정 한도(RateLimitSnapshot)에서 다 쓴 창(usedPercent ≥ 100)이 풀리는 시각(ms). 없으면 null(시각을 짐작하지 않음).
 * resetsAt 은 초 단위 epoch(codex-rs v2 account.rs RateLimitWindow.resets_at).
 */
export function codexResetAt(rl, now = Date.now()) {
  const wins = [rl?.primary, rl?.secondary].filter((w) => w && typeof w.usedPercent === 'number' && w.usedPercent >= 100 && Number(w.resetsAt) > 0);
  const at = wins.map((w) => Math.round(Number(w.resetsAt) * 1000)).filter((ms) => ms > now).sort((a, b) => b - a)[0];
  return at || null;
}

/** 다시 해 볼 수 있는지 모델을 부르지 않고 확인(account/rateLimits/read 의 ordinaryUsageAllowed): true·false, 읽지 못하면 null. */
export async function codexUsageAllowed() {
  const s = [hosts.shared, ...hosts.personal.values()].map((e) => e.server).find((x) => x?.proc);
  if (!s) return null;
  try {
    const r = await s.request('account/rateLimits/read', {}, { timeout: CODEX_TIMEOUTS.infoMs, touch: false });
    return typeof r?.ordinaryUsageAllowed === 'boolean' ? r.ordinaryUsageAllowed : null;
  } catch { return null; }
}

class CodexError extends Error {
  constructor(message, code, detail = '') {
    super(message);
    this.own = true; // 어댑터가 쓴 오류
    this.code = code;
    if (detail) this.detail = detail;
  }
}
const stopped = () => new CodexError(tr('agents.stoppedDot'), 'aborted');

class CodexServer {
  // iso: 안전 실행(ai/isolation.mjs prepareIsolation 결과). 있으면 sandbox-exec·임시 홈(CODEX_HOME) 안에서 app-server 를 띄워요.
  constructor(bin, iso = null) {
    this.bin = bin;
    this.iso = iso;
    this.proc = null;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Set();
    this.onServerRequest = null;
    this.ready = null;
    this.stderr = ''; // stderr 의 끝 몇 KB(실패했을 때 까닭을 기록과 오류 상세에 보임)
    this.exitWaiters = new Set(); // 도는 작업(turn): app-server 가 끝나거나 내려지면 기다리지 않고 끝냄
  }

  #failRuns(error) {
    for (const fn of [...this.exitWaiters]) { try { fn(error); } catch {} }
    this.exitWaiters.clear();
  }

  /** 남겨 둔 stderr 의 끝(비밀값은 가림). */
  stderrTail() {
    return maskSecrets(this.stderr.trim()).slice(-STDERR_KEEP);
  }

  start() {
    if (this.ready) return this.ready;
    // 따로 묶어 띄우고 적어 둡니다(앱이 꺼질 때 함께 끝내고, 강제로 꺼졌으면 다음에 켤 때 정리).
    this.stderr = '';
    const w = this.iso ? this.iso.wrap(['app-server']) : { command: this.bin, args: ['app-server'] };
    this.proc = track(spawn(w.command, w.args, { env: this.iso ? this.iso.env : childEnv(), ...(this.iso ? { cwd: this.iso.work } : {}), stdio: ['pipe', 'pipe', 'pipe'], detached: true }), 'codex');
    // 안전 실행이면 띄운 프로세스 그룹을 적어 정리 때 함께 끝내요(ai/isolation.mjs endRunProcesses).
    if (this.iso) this.iso.addGroup?.(this.proc.pid);
    const proc = this.proc;
    const rl = createInterface({ input: this.proc.stdout });
    // 한 줄을 처리하다 난 예외가 메인 프로세스의 처리하지 못한 예외가 되지 않게 여기서 받습니다.
    rl.on('line', (line) => { try { if (this.proc === proc) this.handle(line); } catch (e) { appLog.warn('codex', 'app-server 응답을 처리하지 못했어요', e); } }); // hangul-ok: log line, not shown
    rl.on('error', () => {});
    this.proc.stderr.on('data', (chunk) => { this.stderr = (this.stderr + String(chunk)).slice(-STDERR_KEEP * 2); });
    // 프로세스가 끝난 직후에 쓰면 EPIPE 가 납니다. 처리기가 없으면 메인 프로세스의 처리하지 못한 예외가 되므로 받아서 기록만 합니다.
    this.proc.stdin.on('error', (e) => appLog.warn('codex', 'app-server 에 쓰지 못했어요', e)); // hangul-ok: log line, not shown
    // 띄우지 못하면(실행 파일이 없어짐 등) exit 없이 error 만 옵니다. 기다리는 요청을 바로 끝냅니다.
    this.proc.on('error', (e) => {
      appLog.warn('codex', 'app-server 를 띄우지 못했어요', e); // hangul-ok: log line, not shown
      if (this.proc !== proc) return;
      for (const { reject } of [...this.pending.values()]) reject(e);
      this.pending.clear();
      this.#failRuns(e);
      this.ready = null;
      this.proc = null;
    });
    this.proc.on('exit', (code, signal) => {
      if (this.proc !== proc) return; // 이미 새로 띄운 뒤에 옛 프로세스가 끝난 경우
      const tail = this.stderrTail();
      if (this.pending.size || (code && code !== 0)) appLog.warn('codex', `app-server 가 끝났어요 (종료 코드 ${code ?? ''}${signal ? ` ${signal}` : ''}, 기다리던 요청 ${this.pending.size}개)${tail ? ` stderr: ${tail.slice(-1500)}` : ''}`); // hangul-ok: log line, not shown
      for (const { reject } of [...this.pending.values()]) reject(new CodexError(tr('agents.codex.exited'), 'codex_exit', tail));
      this.pending.clear();
      this.#failRuns(new CodexError(tr('agents.codex.exited'), 'codex_exit', tail));
      this.ready = null;
      this.proc = null;
    });
    const ready = (async () => {
      // 실험 API(백그라운드 터미널·계획 모드·목표 등)를 기능 단위로 쓰려고 experimentalApi 를 켭니다. 이 칸을 받지 않는 판이면 끄고 다시 엽니다.
      const clientInfo = { name: 'ohabout', title: BRAND_NAME, version: '0.1.0' };
      this.experimental = false;
      this.turnContext = false;
      try {
        const initialized = await this.request('initialize', { clientInfo, capabilities: { experimentalApi: true } }, { timeout: CODEX_TIMEOUTS.initMs, stuck: true });
        // 0.165에서 확인한 turn/start.additionalContext. 버전을 알 수 없는 예전 실행기는 기존 스레드 설정 방식을 씁니다.
        const version = String(initialized?.userAgent || '').match(/\/(\d+)\.(\d+)\.\d+\b/);
        this.version = version ? version[0].slice(1) : ''; // 모델 목록을 기억할 때 함께 적는 Codex 판
        this.turnContext = !!version && (Number(version[1]) > 0 || Number(version[2]) >= 165);
        this.experimental = true;
      } catch (e) {
        if (e?.code === 'codex_timeout' || e?.code === 'codex_exit' || this.proc !== proc) throw e;
        appLog.info('codex', '실험 API 없이 app-server 를 열어요', e); // hangul-ok: log line, not shown
        await this.request('initialize', { clientInfo }, { timeout: CODEX_TIMEOUTS.initMs, stuck: true });
      }
      this.notify('initialized', {});
    })();
    this.ready = ready;
    // 첫 응답을 못 받았으면 다음에 다시 띄웁니다(실패한 약속을 붙들고 있지 않게).
    ready.catch(() => { if (this.ready === ready) this.ready = null; });
    return ready;
  }

  handle(line) {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (msg.id !== undefined && (msg.result !== undefined || msg.error !== undefined) && this.pending.has(msg.id)) {
      const { resolve, reject } = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message || tr('agents.codex.requestFailed')));
      else resolve(msg.result);
      return;
    }
    if (msg.id !== undefined && msg.method) {
      // 서버가 우리에게 묻는 요청(권한 확인 등)
      const proc = this.proc;
      const handler = this.onServerRequest;
      const reply = data => { if (this.proc === proc) this.write({ id: msg.id, ...data }); };
      Promise.resolve().then(() => {
        if (!handler || handler !== this.onServerRequest || proc !== this.proc) throw new Error('요청을 받을 Codex 차례가 끝났어요.'); // hangul-ok: protocol error replied to the agent process, not shown
        return handler(msg.method, msg.params || {});
      }).then(result => reply({ result: result ?? {} }))
        .catch(e => { try { reply({ error: { code: -32000, message: String(e?.message || e) } }); } catch {} });
      return;
    }
    // 계정 한도가 바뀜(account/rateLimits/updated, codex-rs v2 account.rs RateLimitSnapshot): 차례가 한도로 실패할 때 풀리는 시각의 근거로 받아 둡니다.
    if (msg.method === 'account/rateLimits/updated' && msg.params?.rateLimits && typeof msg.params.rateLimits === 'object') this.rateLimits = { ...msg.params.rateLimits, at: Date.now() };
    if (msg.method) {
      for (const l of [...this.listeners]) {
        try { l(msg.method, msg.params || {}); } catch (e) { appLog.warn('codex', `알림(${msg.method})을 처리하지 못했어요`, e); } // hangul-ok: log line, not shown
      }
    }
  }

  write(obj, { touch = true } = {}) {
    if (touch) this.lastUsed = Date.now(); // 유휴 판정용 조회(touch: false)는 쓴 것으로 세지 않음
    const stdin = this.proc?.stdin;
    if (!stdin || stdin.destroyed || !stdin.writable) throw new CodexError(tr('agents.codex.exited'), 'codex_exit', this.stderrTail());
    stdin.write(JSON.stringify(obj) + '\n');
  }

  /**
   * 요청 하나를 보내고 답을 기다립니다.
   * timeout: 이 시간 안에 답이 없으면 거두고 시간 초과로 끝냅니다. stuck 이면 이 app-server 가 멈춘 것으로 보고 내립니다(다음 요청은 새로 띄움).
   * signal: 멈추면(작업 멈춤·시간 제한) 기다리지 않고 끝냅니다.
   */
  request(method, params, { timeout = CODEX_TIMEOUTS.requestMs, signal = null, stuck = false, touch = true } = {}) {
    if (signal?.aborted) return Promise.reject(stopped());
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      let timer = null;
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener?.('abort', onAbort);
        this.pending.delete(id);
      };
      const onAbort = () => { done(); reject(stopped()); };
      this.pending.set(id, { resolve: (v) => { done(); resolve(v); }, reject: (e) => { done(); reject(e); } });
      if (timeout > 0) {
        timer = setTimeout(() => {
          done();
          const tail = this.stderrTail();
          appLog.warn('codex', `${method} 요청이 ${Math.round(timeout / 1000)}초 안에 답하지 않았어요${stuck ? ' (app-server 를 내림)' : ''}${tail ? ` stderr: ${tail.slice(-1500)}` : ''}`); // hangul-ok: log line, not shown
          reject(new CodexError(tr('agents.codex.notResponding', { method }), 'codex_timeout', tail));
          if (stuck) this.stop();
        }, timeout);
        timer.unref?.();
      }
      signal?.addEventListener?.('abort', onAbort, { once: true });
      try {
        this.write({ id, method, params }, { touch });
      } catch (e) {
        done();
        reject(e);
      }
    });
  }

  notify(method, params) {
    try { this.write({ method, params }); } catch (e) { appLog.warn('codex', `알림(${method})을 보내지 못했어요`, e); } // hangul-ok: log line, not shown
  }

  stop() {
    const proc = this.proc;
    if (!proc) return;
    this.proc = null;
    this.ready = null;
    for (const { reject } of [...this.pending.values()]) reject(new CodexError(tr('agents.codex.shutDown'), 'codex_exit'));
    this.pending.clear();
    this.#failRuns(new CodexError(tr('agents.codex.shutDown'), 'codex_exit', this.stderrTail()));
    // 프로세스 묶음 전체(Codex 가 띄운 MCP 서버·명령 포함)를 끝냅니다.
    try { process.kill(-proc.pid, 'SIGTERM'); } catch { try { proc.kill(); } catch {} }
  }
}

const hosts = new CodexHosts();
let activeRuns = 0;
const pruneServers = () => hosts.prune(IDLE_STOP_MS, codexTerminalsRunning).catch(e => appLog.warn('codex', '유휴 app-server를 정리하지 못했어요', e)); // hangul-ok: log line, not shown
setInterval(pruneServers, 60e3).unref?.();

/** 이 app-server 에 백그라운드 터미널이 도는 스레드가 있는지(실험 API, 모르면 false). 쓴 것으로 세지 않는 조회입니다. */
async function codexTerminalsRunning(s) {
  if (!s?.experimental) return false;
  try {
    const loaded = await s.request('thread/loaded/list', {}, { timeout: CODEX_TIMEOUTS.infoMs, touch: false });
    for (const tid of (loaded?.data || []).filter((x) => typeof x === 'string').slice(0, 50)) {
      const r = await s.request('thread/backgroundTerminals/list', { threadId: tid }, { timeout: CODEX_TIMEOUTS.infoMs, touch: false }).catch(() => null);
      if (r?.data?.length) return true;
    }
  } catch {}
  return false;
}

/**
 * 백그라운드 터미널(#4, Codex 의 /ps·/stop): thread/backgroundTerminals/list·terminate·clean(실험 API, experimentalApi 를 켜야 함).
 * 이 app-server 가 실험 API 를 받지 않거나 실패하면 null(화면은 조용히 기록의 칸만 봄). 스레드가 열려 있지 않으면 빈 목록.
 * → [{ id: processId, kind: 'shell', title: 명령, note: 폴더 이름 }]
 */
export async function codexTerminals(threadId) {
  const s = hosts.forThread(threadId).server;
  if (!threadId || !s?.proc) return [];
  if (!s.experimental) return null;
  try {
    const r = await s.request('thread/backgroundTerminals/list', { threadId: String(threadId) }, { timeout: CODEX_TIMEOUTS.infoMs, touch: false });
    return codexTerminalRows(r?.data);
  } catch (e) {
    if (/not found|not loaded|unknown thread/i.test(String(e?.message))) return [];
    appLog.info('codex', '백그라운드 터미널 목록을 읽지 못했어요', e); // hangul-ok: log line, not shown
    return null;
  }
}
/** 목록 응답 → 화면 줄(순수 함수) */
export function codexTerminalRows(data) {
  return (Array.isArray(data) ? data : []).filter((t) => t && typeof t.processId === 'string' && t.processId).slice(0, 50).map((t) => ({
    id: t.processId, kind: 'shell', title: String(t.command || '').replace(/\s+/g, ' ').trim().slice(0, 300), note: String(t.cwd || '').split('/').filter(Boolean).pop() || '',
  }));
}
/** 백그라운드 터미널 하나를 멈춥니다. → 멈췄는지 */
export async function codexTerminate(threadId, processId) {
  const server = hosts.forThread(threadId).server;
  if (!server?.proc || !server.experimental) throw ownError(tr('agents.codex.cantStop'));
  const r = await server.request('thread/backgroundTerminals/terminate', { threadId: String(threadId), processId: String(processId) }, info());
  return r?.terminated === true;
}
/** 그 스레드의 백그라운드 터미널을 모두 멈춥니다(Codex 의 /stop). → 멈춘 것이 있었는지 */
export async function codexCleanTerminals(threadId) {
  const server = hosts.forThread(threadId).server;
  if (!threadId || !server?.proc || !server.experimental) return false;
  const before = await codexTerminals(threadId);
  if (!before?.length) return false;
  await server.request('thread/backgroundTerminals/clean', { threadId: String(threadId) }, info());
  return true;
}

// 띄운 app-server 를 돌려줍니다. 첫 응답을 기다리는 동안 signal 이 멈추면 기다리지 않고 끝냅니다(app-server 는 그대로 둠).
async function getServer(signal = null, host = hosts.shared) {
  host.use++;
  const bin = await locate('codex');
  if (!bin) throw ownError(tr('agents.codex.notFound'), { code: 'missing' });
  if (host.retired || signal?.aborted) throw stopped();
  const s = host.server ||= new CodexServer(bin);
  await untilAbort(s.start(), signal);
  return s;
}
// 약속이 끝나거나 signal 이 멈출 때까지 기다립니다.
function untilAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(stopped());
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(stopped());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}
const info = () => ({ timeout: CODEX_TIMEOUTS.infoMs }); // 조회 요청: 짧게 기다리고, 답이 없어도 app-server 는 내리지 않음
const historyRead = () => ({ timeout: CODEX_TIMEOUTS.historyMs }); // 지난 차례 읽기: 답이 커서 더 기다리고, 답이 없어도 app-server 는 내리지 않음

export async function codexAvailable() {
  const bin = await locate('codex');
  if (!bin) return { available: false, login: 'missing' };
  try {
    const s = await getServer();
    const acc = await s.request('account/read', {}, info());
    const loggedIn = !!(acc?.account || acc?.authMode);
    return { available: true, path: bin, login: loggedIn ? 'local' : 'needed' };
  } catch {
    return { available: true, path: bin, login: 'unknown' };
  }
}

// Codex 에 연결된 MCP 서버와 설치된 플러그인 이름을 읽습니다(토큰을 쓰지 않는 조회).
export async function codexTools() {
  const out = { plugins: [], mcpServers: [] };
  try {
    const s = await getServer();
    const mcp = await s.request('mcpServerStatus/list', {}, info()).catch(() => null);
    out.mcpServers = (mcp?.data || []).map((m) => ({ name: m.name, scope: m.pluginId ? tr('agents.scope.plugin') : 'Codex', status: m.runtimeStatus || '', tools: (m.tools || []).length }));
    const pl = await s.request('plugin/installed', {}, info()).catch(() => null);
    for (const mk of pl?.marketplaces || []) {
      for (const p of mk.plugins || []) if (p.installed !== false && p.enabled !== false) out.plugins.push(p.interface?.displayName || String(p.id || p.name).split('@')[0]);
    }
  } catch {}
  return out;
}

// 모델 목록과 사용 한도(토큰을 쓰지 않는 조회)
export async function codexInfo() {
  const data = { models: [], limits: [], plan: null };
  try {
    const s = await getServer();
    // 이 Codex 가 고를 수 있게 보여 주는 모델 전부. model/list 는 나눠 줄 수 있어 다음 쪽(nextCursor)이 없을 때까지 읽습니다(숨긴 모델은 Codex 처럼 뺌).
    const rows = [];
    let cursor = null;
    for (let page = 0; page < 10; page += 1) {
      const list = await s.request('model/list', cursor ? { cursor, limit: 100 } : { limit: 100 }, info()).catch(() => null);
      rows.push(...(Array.isArray(list?.data) ? list.data : []));
      cursor = typeof list?.nextCursor === 'string' && list.nextCursor ? list.nextCursor : null;
      if (!cursor) break;
    }
    data.version = s.version || '';
    // 모델마다 고를 수 있는 세부 설정: 추론 강도 단계(supportedReasoningEfforts)와 기본값, 속도 등급(serviceTiers)
    data.models = rows.filter((m) => m && !m.hidden).map((m) => ({
      id: m.model || m.id, name: m.displayName || m.id, isDefault: !!m.isDefault, description: typeof m.description === 'string' ? m.description : '',
      efforts: (m.supportedReasoningEfforts || []).map((e) => e?.reasoningEffort).filter((e) => typeof e === 'string'),
      defaultEffort: typeof m.defaultReasoningEffort === 'string' ? m.defaultReasoningEffort : '',
      tiers: (m.serviceTiers || []).filter((t) => t && typeof t.id === 'string').map((t) => ({ id: t.id, name: String(t.name || t.id) })),
    }));
    // 계획 모드(#9, 실험 API): 이 Codex 가 collaborationMode/list 에 plan 을 알려 줄 때만 승인 방식 메뉴에 넣습니다.
    data.planMode = s.experimental ? await s.request('collaborationMode/list', {}, info()).then((r) => (r?.data || []).some((m) => m?.mode === 'plan')).catch(() => false) : false;
    const r = await s.request('account/rateLimits/read', {}, info()).catch(() => null);
    const rl = r?.rateLimits;
    if (rl && typeof rl === 'object') s.rateLimits = { ...rl, at: Date.now(), ...(typeof r.ordinaryUsageAllowed === 'boolean' ? { ordinaryUsageAllowed: r.ordinaryUsageAllowed } : {}) };
    data.plan = rl?.planType || null;
    for (const w of [rl?.primary, rl?.secondary]) {
      if (!w || typeof w.usedPercent !== 'number') continue;
      const mins = w.windowDurationMins || 0;
      const win = mins === 300 ? { key: 'fiveHour' } : mins === 10080 ? { key: 'weekly' } : mins >= 1440 ? { key: 'days', n: Math.round(mins / 1440) } : { key: 'hours', n: Math.max(1, Math.round(mins / 60)) };
      const label = tr(`agents.limit.${win.key}`, win.n === undefined ? undefined : { n: win.n });
      data.limits.push({ label, win, used: Math.round(w.usedPercent), resetsAt: w.resetsAt ? new Date(w.resetsAt * 1000).toISOString() : null });
    }
  } catch {}
  return data;
}

// "/" 목록: 그 작업 폴더에서 쓸 수 있는 스킬(skills/list)과 MCP 서버(mcpServerStatus/list)를 읽습니다. 토큰을 쓰지 않는 조회이고,
// 같은 폴더는 5분 동안 다시 묻지 않습니다. Codex 의 화면 전용 명령(/model, /review 같은)은 app-server 로 목록을 받을 수 없어 넣지 않습니다.
const commandCache = new Map();
const COMMANDS_TTL = 5 * 60e3;
// 같은 폴더의 목록 읽기가 도는 중이면 그 요청을 함께 기다립니다(읽을 때마다 새로 띄우지 않게).
// 화면이 보내는 force(다시 읽기)는 받아 둔 목록이 최소 수명(30초)을 넘겼을 때만 받아들입니다.
const commandLoads = new Map();
const COMMANDS_MIN_AGE = 30e3;
export function codexCommands(cwd, { force = false } = {}) {
  const hit = commandCache.get(cwd);
  const age = hit ? Date.now() - hit.at : Infinity;
  if (age < (force ? COMMANDS_MIN_AGE : COMMANDS_TTL)) return Promise.resolve(hit.items);
  const busy = commandLoads.get(cwd);
  if (busy) return busy;
  const load = loadCodexCommands(cwd, hit).finally(() => { if (commandLoads.get(cwd) === load) commandLoads.delete(cwd); });
  commandLoads.set(cwd, load);
  return load;
}
async function loadCodexCommands(cwd, hit) {
  if (!cwd) return [];
  try {
    const s = await getServer();
    const [skills, mcp] = await Promise.all([
      s.request('skills/list', { cwds: [cwd] }, { timeout: 15000 }).catch(() => null),
      s.request('mcpServerStatus/list', { detail: 'toolsAndAuthOnly' }, { timeout: 15000 }).catch(() => null),
    ]);
    if (!skills && !mcp) return hit?.items || [];
    const items = codexSlashItems(skills?.data || [], mcp?.data || []);
    commandCache.set(cwd, { at: Date.now(), items });
    return items;
  } catch {
    return hit?.items || [];
  }
}

/**
 * MCP 서버 보기·다시 읽기·켜고 끄기. app-server mcpServerStatus/list, config/mcpServer/reload(설정을 다시 읽어 서버를 다시 띄움),
 * 켜고 끄기는 내 Codex 설정(config.toml)의 mcp_servers.<이름>.enabled 를 config/value/write 로 바꾼 뒤 다시 읽습니다(Codex 앱의 MCP 설정과 같은 칸).
 * 플러그인이 넣은 서버와 설정에 없는 서버는 켜고 끄지 않습니다.
 */
export async function codexMcp({ action = 'list', name = '', enabled = true } = {}) {
  const s = await getServer();
  const config = async () => (await s.request('config/read', {}, info()).catch(() => null))?.config || {};
  if (action === 'toggle') {
    if (!CODEX_MCP_NAME.test(name) || !Object.hasOwn((await config()).mcp_servers || {}, name)) throw ownError(tr('agents.codex.cantToggleMcp'));
    await s.request('config/value/write', { keyPath: `mcp_servers.${name}.enabled`, value: enabled === true, mergeStrategy: 'upsert' }, info());
  }
  if (action === 'reconnect' || action === 'toggle') {
    commandCache.clear();
    const servers = [s, ...Array.from(hosts.personal.values(), entry => entry.server).filter(server => server?.proc)];
    await Promise.all(servers.map(async server => {
      try { await server.request('config/mcpServer/reload', null, { timeout: 30e3 }); }
      catch (e) { if (server === s || server.proc) throw e; }
    }));
  }
  const list = await s.request('mcpServerStatus/list', { detail: 'toolsAndAuthOnly' }, { timeout: 15000 }).catch(() => null);
  return codexMcpRows(list?.data || [], await config());
}

export function stopPersonalCodex() {
  for (const entry of hosts.personal.values()) hosts.close(entry);
}
export function stopCodex() {
  stopPersonalCodex();
  hosts.close(hosts.shared);
}

/** 시험용: 전체 실행기 상태. */
export function codexState() {
  const entries = [hosts.shared, ...hosts.personal.values()];
  return { alive: entries.some(e => !!e.server?.proc), pending: entries.reduce((n, e) => n + (e.server?.pending.size || 0), 0), runs: activeRuns };
}

/**
 * Codex 의 MCP 도구 승인 요청이면 { server, name, params, persist: ['session'|'always'] }, 아니면 null(순수 함수).
 * 요청의 _meta: codex_approval_kind 'mcp_tool_call', persist(고를 수 있는 기억 범위: 배열 또는 문자열), tool_params·tool_params_display(보낼 입력).
 */
export function mcpToolApproval(params = {}) {
  const m = params?._meta;
  if (!m || typeof m !== 'object' || m.codex_approval_kind !== 'mcp_tool_call') return null;
  const persist = (Array.isArray(m.persist) ? m.persist : typeof m.persist === 'string' ? [m.persist] : []).filter((x) => x === 'session' || x === 'always');
  // 0.165 실측: 도구 이름은 따로 오지 않고 메시지(Allow the <서버> MCP server to run tool "<도구>"?)에만 있습니다.
  const said = /run tool "([^"\n]{1,120})"/.exec(String(params.message || ''))?.[1] || '';
  const name = [m.tool_name, m.toolName, m.tool, m.tool_title, said].find((x) => typeof x === 'string' && x) || '';
  // 보낼 내용: tool_params_display([{ name, value, display_name }])는 "이름: 값" 줄로, 없으면 tool_params 를 그대로
  const display = Array.isArray(m.tool_params_display) ? m.tool_params_display.filter((x) => x && typeof x === 'object')
    .map((x) => `${String(x.display_name || x.name || '')}: ${typeof x.value === 'string' ? x.value : JSON.stringify(x.value)}`).join('\n') : '';
  return { server: String(params.serverName || m.connector_name || 'MCP'), name, params: display || m.tool_params, persist };
}

/** 승인 카드의 답 → Codex MCP 도구 승인 답(순수 함수). 요청이 고를 수 있게 한 기억 범위만 돌려줍니다. */
export function mcpToolAnswer(answer, params = {}) {
  if (answer === 'deny') return { action: 'decline' };
  const tool = mcpToolApproval(params);
  const persist = !tool ? '' : answer === 'room' && tool.persist.includes('session') ? 'session' : answer === 'rule' && tool.persist.includes('always') ? 'always' : '';
  return { action: 'accept', content: {}, ...(persist ? { _meta: { persist } } : {}) };
}

function describeApproval(method, params, fileChanges) {
  if (method.includes('commandExecution') || method === 'execCommandApproval') {
    const cmd = Array.isArray(params.command) ? params.command.join(' ') : params.command || '';
    // "다시 묻지 않기": Codex 가 제안한 실행 정책(proposedExecpolicyAmendment)이 있을 때만(새 판의 명령 승인 요청)
    const rule = method === 'item/commandExecution/requestApproval' ? codexRuleChoice(params) : null;
    // argv: 원래 명령(배열 그대로). 서비스 봇의 바깥 쓰기 판정(extGuard forcedRequest)이 띄어 이은 글 대신 이것을 봐요(화면에는 쓰지 않음)
    return { kind: 'command', tool: tr('agents.look.execute'), detail: cmd, argv: params.command, cwd: params.cwd, reason: params.reason, ...(rule ? { rule } : {}) };
  }
  if (method.includes('fileChange')) {
    const changes = fileChanges?.get(params.itemId);
    if (!changes?.length) return null; // 무엇을 고치는지 보여 줄 수 없으면 묻지 않고 거절합니다.
    const detail = changes.map((c) => `${tr('agents.acp.fileLine', { path: c.path })}\n${c.diff || ''}`).join('\n\n');
    // paths: 고칠 파일(화면에는 쓰지 않음). 서비스 봇 실행부가 비밀 파일·앱 규칙 파일인지 봐요(serviceBots/execute.mjs lenientCodexAsk)
    return { kind: 'file', tool: tr('agents.look.edit'), detail, paths: changes.map((c) => String(c.path || '')).filter(Boolean), reason: params.reason, cwd: params.grantRoot || undefined };
  }
  if (method === 'applyPatchApproval') {
    const detail = JSON.stringify(params.fileChanges || params.changes || {}, null, 2);
    const changed = params.fileChanges || params.changes;
    return detail.length > 4 ? { kind: 'file', tool: tr('agents.look.edit'), detail, paths: changed && typeof changed === 'object' && !Array.isArray(changed) ? Object.keys(changed) : [], reason: params.reason } : null;
  }
  if (method.includes('permissions')) {
    return { kind: 'other', request: 'permissions', tool: tr('agents.codex.permissionRequest'), detail: JSON.stringify(params.permissions || {}, null, 2), reason: params.reason, cwd: params.cwd };
  }
  if (method.includes('elicitation')) {
    const tool = mcpToolApproval(params);
    if (tool) {
      // Codex 의 MCP 도구 승인(codex_approval_kind: mcp_tool_call): Codex 앱처럼 "이 세션 동안 허용"·"다시 묻지 않기"를 고를 수 있게 하고,
      // 고른 것은 답의 _meta.persist 로 Codex 에 돌려줘 Codex 가 기억합니다(세션: 같은 서버의 같은 도구는 입력이 달라도 다시 묻지 않음, 항상: Codex 설정에 저장).
      const args = tool.params === undefined ? '' : `\n\n${typeof tool.params === 'string' ? tool.params : JSON.stringify(tool.params, null, 2)}`;
      return {
        kind: 'other', request: 'mcpTool', tool: tool.name ? `${tool.server} · ${tool.name}` : tr('agents.look.mcpTool', { server: tool.server }), server: tool.server, detail: `${params.message || ''}${args}`.trim(),
        ...(tool.persist.includes('session') ? { rememberLabel: tr('agents.remember.label'), rememberTip: tr('agents.remember.tip') } : { noRemember: true }),
        ...(tool.persist.includes('always') ? { rule: { label: tool.name ? tr('agents.codex.ruleTool', { server: tool.server, name: tool.name }) : tr('agents.codex.ruleThisTool', { server: tool.server }), raw: '', dests: [], dest: '' } } : {}),
      };
    }
    // MCP 서버가 직접 묻는 확인: Codex 가 기억하지 않으므로 계속 승인을 받지 않습니다(체크해도 효과가 없는 선택지를 보이지 않게).
    const extra = params._meta ? `\n\n${JSON.stringify(params._meta, null, 2)}` : '';
    return { kind: 'other', tool: tr('agents.codex.mcpConfirm', { server: params.serverName || 'MCP' }), server: params.serverName, detail: `${params.message || ''}${extra}`, noRemember: true };
  }
  return { kind: 'other', tool: method, detail: JSON.stringify(params, null, 2) };
}

// Codex 권한 프로필: 작업 폴더와 시스템 도구만 읽을 수 있습니다. 쓰기와 네트워크는 열지 않습니다.
// - 기본 읽기 전용 샌드박스는 디스크 전체를 읽을 수 있어서, 방에서 온 글이 홈 폴더의 파일을 읽게 만들 수 없도록 좁힙니다.
// - ":minimal" 은 /tmp(/private/tmp) 전체를 읽고 쓸 수 있게 열어 두므로 따로 막습니다(다른 도구가 /tmp 에 둔 파일을 읽거나 남기지 못하게).
//   작업 폴더나 첨부 폴더가 /tmp 아래에 있으면 그 폴더만 더 구체적인 규칙으로 읽기가 열립니다.
// - /etc 같은 시스템 설정은 읽을 수 있습니다(명령이 돌려면 필요). 홈 폴더·다른 볼륨·$TMPDIR 은 막혀 있습니다.
// 밖을 읽거나 무언가를 바꾸려면 Codex 가 권한을 요청합니다. 내 비공개 대화·흐름 작업에서는 그 요청을 담당자의 Codex 설정대로 처리하고
// (기본은 앱 화면에서 이 Mac 의 주인이 확인, 설정이 자동 검토자면 그 검토자), 질문 조사에서는 요청 자체를 거절합니다.
const BASE_FILESYSTEM = { ':minimal': 'read', '/opt/homebrew': 'read', '/usr/local': 'read', '/tmp': 'deny', '/private/tmp': 'deny' };
const PERMISSIONS = {
  default_permissions: 'ohabout',
  permissions: { ohabout: { filesystem: { ...BASE_FILESYSTEM, ':project_roots': { '.': 'read' } } } },
};

// 흐름 작업에서 작업 폴더 쓰기를 열 때도 읽기만 되는 곳: 다음 실행의 권한·동작을 바꿀 수 있는 곳(workGuard.mjs 의 목록. Claude 와 같음)
const WRITE_GUARD = codexGuardPaths();

/**
 * 권한 프로필에 읽기 전용 폴더를 더한 설정을 만듭니다. 네트워크는 늘 막혀 있고, 쓰기는 write 일 때 작업 폴더에만 엽니다.
 * denySensitive: 작업 폴더 안의 민감한 파일(.env, 키·인증서, 자격 증명 등)을 읽지 못하게 막습니다(질문 조사용).
 * write: 작업 폴더 안의 파일을 묻지 않고 고칠 수 있게 합니다(내가 승인한 할 일을 진행하는 흐름 작업용).
 *   민감한 파일은 읽기도 쓰기도 막고, 다음 실행의 권한·동작을 바꾸는 곳(.git·.claude·.codex·.mcp.json·AGENTS.md 등)은 읽기만 됩니다. 읽기 범위와 작업 폴더 밖은 그대로입니다.
 */
export function permissionsWith(readDirs = [], { denySensitive = false, cwd = '', write = false, network = false } = {}) {
  // 앱이 만든 절대 경로만 받습니다("/x/../../etc" 처럼 정리되지 않은 경로는 넣지 않음).
  const extra = readDirs.filter((d) => typeof d === 'string' && d.startsWith('/') && resolve(d) === d.replace(/\/+$/, '') && !/[\u0000-\u001f*?[\]{}]/.test(d));
  // 작업 폴더 자체가 /tmp 아래에 있어도 /tmp 를 막는 규칙은 그대로 두고, 작업 폴더만 더 구체적인 규칙으로 읽기를 엽니다
  // (막는 규칙을 빼면 /tmp 의 다른 파일까지 승인 없이 읽힙니다. 실제 확인).
  const underTmp = /^\/(private\/)?tmp(\/|$)/.test(String(cwd || '')) && resolve(cwd) === String(cwd).replace(/\/+$/, '') && !/[\u0000-\u001f*?[\]{}]/.test(cwd);
  if (!extra.length && !denySensitive && !underTmp && !write && !network) return PERMISSIONS;
  // macOS 에서 /tmp 는 /private/tmp 의 다른 이름이라, 두 이름 모두로 엽니다.
  const own = underTmp ? [...new Set([cwd, cwd.replace(/^\/tmp(?=\/|$)/, '/private/tmp'), cwd.replace(/^\/private\/tmp(?=\/|$)/, '/tmp')])].map((d) => d.replace(/\/+$/, '')) : [];
  // 패턴(glob)에는 "막기"만 쓸 수 있어(Codex 규칙), 쓰기를 열 때 민감한 파일은 읽기까지 막습니다.
  const guard = write ? Object.fromEntries(WRITE_GUARD.map((g) => [g, 'read'])) : {};
  const roots = { '.': write ? 'write' : 'read', ...guard, ...(denySensitive || write ? Object.fromEntries(codexDenyGlobs({ compact: true }).map((g) => [g, 'deny'])) : {}) };
  const opened = { ...Object.fromEntries(own.map((d) => [d, write ? 'write' : 'read'])), ...Object.fromEntries(extra.map((d) => [d, 'read'])) };
  // network: 샌드박스 안 명령의 네트워크(맡긴 일의 자동·묻지 않음에서 git fetch·gh 용). Codex 0.171 의 permissions.<이름>.network.enabled(실측).
  return { ...PERMISSIONS, permissions: { ohabout: { filesystem: { ...BASE_FILESYSTEM, ...opened, ':project_roots': roots }, ...(network ? { network: { enabled: true } } : {}) } } };
}

/**
 * 질문 조사·요약용 설정 덮어쓰기: 내 Codex 설정에 있는 MCP 서버·플러그인·앱 연결(커넥터)·훅·메모리·하위 에이전트를
 * 이 스레드에서만 끄고, 웹 검색과 작업 폴더의 지침 파일(AGENTS.md) 읽기도 끕니다.
 * @param {{ mcpServers?: string[], plugins?: string[] }} found 지금 설정에 있는 MCP 서버 이름과 플러그인 번호
 */
export function isolationConfig({ mcpServers = [], plugins = [] } = {}) {
  const ok = (n) => typeof n === 'string' && n && !/[\u0000-\u001f]/.test(n);
  return {
    web_search: 'disabled',
    project_doc_max_bytes: 0,
    features: { apps: false, plugins: false, hooks: false, memories: false, multi_agent: false, tool_suggest: false, remote_plugin: false },
    mcp_servers: Object.fromEntries(mcpServers.filter(ok).map((n) => [n, { enabled: false }])),
    plugins: Object.fromEntries(plugins.filter(ok).map((id) => [id, { enabled: false }])),
  };
}

// 요약(일회용, 게임 심판·진행 멘트·이름 짓기)에서 끄는 도구: 셸·명령 실행·파일 보기·이미지·브라우저·컴퓨터 조작.
// 요약은 받은 글만 보고 답하므로 도구가 필요 없습니다(Claude 는 tools: [] 로 같은 뜻). 작업 폴더도 빈 폴더(orchestrator emptyDir)이고
// 권한 프로필이 홈 폴더를 막아 두었지만, 셸 자체를 꺼 작업 폴더 밖(시스템 폴더 포함)을 읽는 명령을 낼 수 없게 합니다.
// 이름은 codex features list(0.172)에 있는 것만 씁니다. unified_exec 은 이 판에서 설정으로 꺼지지 않아(실측) shell_tool 과 함께 끕니다.
export const SUMMARY_TOOLS_OFF = {
  shell_tool: false, unified_exec: false, view_image: false, image_generation: false, computer_use: false,
  browser_use: false, browser_use_external: false, in_app_browser: false, code_mode_host: false,
};

// 지금 Codex 설정에 있는 MCP 서버 이름과 플러그인 번호를 읽습니다(이름만, 값은 쓰지 않음).
// 설정 읽기(config/read)는 MCP 서버를 띄우지 않고 바로 답합니다. 읽지 못하면 격리할 수 없으므로 조사를 시작하지 않습니다.
async function installedExtras(s, signal) {
  let config;
  try {
    config = (await s.request('config/read', {}, { timeout: 8000, signal }))?.config;
  } catch (e) {
    if (e?.code === 'aborted') throw e;
    throw ownError(tr('agents.codex.configUnreadable'));
  }
  if (!config || typeof config !== 'object') throw ownError(tr('agents.codex.configUnsafe'));
  return { mcpServers: Object.keys(config.mcp_servers || {}), plugins: Object.keys(config.plugins || {}) };
}

// 격리해서 시작한 스레드에 허용하지 않은 MCP 서버가 살아 있으면 조사를 하지 않습니다(끄지 못한 도구로 조사가 돌지 않게).
// 살아 있는 허용 서버의 이름을 돌려줍니다(묻기가 ohabout 도구를 실제로 붙였는지 보려고).
export async function assertOnlyMcp(s, threadId, signal, allowed = []) {
  const r = await s.request('mcpServerStatus/list', { threadId }, { timeout: 8000, signal }).catch((e) => { if (e?.code === 'aborted') throw e; return null; });
  if (!r?.data) throw ownError(tr('agents.codex.toolStatusUnknown'));
  const live = r.data.filter((m) => !['disabled', 'failed', 'stopped'].includes(String(m.runtimeStatus || m.status || '').toLowerCase())).map((m) => m.name);
  const extra = live.filter((n) => !allowed.includes(n));
  if (extra.length) throw ownError(tr('agents.codex.toolsStillOn', { names: extra.slice(0, 5).join(', ') }));
  return live;
}

// thread/start 의 sandbox 값과 응답의 sandbox.type(실제 응답으로 확인한 이름)
const SANDBOX_TYPE = { 'read-only': 'readOnly', 'workspace-write': 'workspaceWrite', 'danger-full-access': 'dangerFullAccess' };
const POLICIES = new Set(['untrusted', 'on-request', 'never']);
const REVIEWERS = new Set(['user', 'auto_review', 'guardian_subagent']);
// 설정의 guardian_subagent 는 app-server 가 auto_review 로 돌려줍니다(실제 확인). 견줄 때는 같은 것으로 봅니다.
const reviewerOf = (v) => (v === 'guardian_subagent' ? 'auto_review' : v);

/**
 * 내 Codex 설정(config/read 의 config)에서 따를 샌드박스·승인 방식·자동 검토를 고릅니다(순수 함수). 모르는 값은 넘기지 않습니다.
 * 설정이 권한 프로필(default_permissions)을 쓰면 샌드박스는 넘기지 않습니다(sandbox 인자를 넘기면 프로필이 빠짐. 실제 확인).
 */
export function ownAccess(config) {
  const c = config && typeof config === 'object' ? config : {};
  const out = {};
  if (!c.default_permissions && Object.hasOwn(SANDBOX_TYPE, c.sandbox_mode)) out.sandbox = c.sandbox_mode;
  if (POLICIES.has(c.approval_policy)) out.approvalPolicy = c.approval_policy;
  if (REVIEWERS.has(c.approvals_reviewer)) out.approvalsReviewer = c.approvals_reviewer;
  return out;
}

/**
 * 내 비공개 대화·흐름 작업의 승인 값(순수 함수). approval: 앱에서 고른 승인 방식(''=내 Codex 설정 따르기), own: ownAccess 결과.
 * - 고른 프리셋: 그 샌드박스와 승인 방식(읽기 전용·자동은 on-request, 전체 접근은 never). 자동 검토(누가 승인하느냐)는 내 설정 그대로.
 * - 내 설정 따르기: 내 Codex 설정의 값을 그대로 다시 넘깁니다(이어 가는 스레드가 전에 고른 프리셋으로 남지 않게).
 */
export function chatAccess(approval, own = {}) {
  const preset = codexPreset(approval);
  const o = own || {};
  if (!preset) return { ...o };
  return o.approvalsReviewer ? { ...preset, approvalsReviewer: o.approvalsReviewer } : preset;
}

/**
 * 질문 조사에 내 설정도 쓰는 실행(question-own)의 승인 값(순수 함수).
 * - 남이 보낸 질문의 조사: 늘 요청 때 묻고(on-request), 이 Mac 의 주인이 승인합니다.
 * - 내 채널의 기준 문서 조사(mine): 그 채널에서 고른 승인 방식(없으면 내 Codex 설정)과 내 자동 검토를 따릅니다(Codex 에서 직접 쓸 때처럼).
 *   샌드박스는 앱이 읽기 전용으로 정하므로 승인 방식만 가져옵니다. 값이 없으면 요청 때 묻기·주인 승인입니다.
 *   묻지 않음(never, 전체 접근)은 요청 때 묻기로 낮춥니다: 이 조사는 링크·지침이 바뀌면 저절로 돌고 남이 쓴 글을 읽으므로,
 *   MCP 쓰기 도구가 아무 확인 없이 돌지 않게 합니다(자동 검토를 켜 두었으면 검토자가 정함).
 */
export function briefAccess(mode, mine, approval, own = {}) {
  if (mode !== 'question-own' || mine !== true) return { approvalPolicy: 'on-request', approvalsReviewer: 'user' };
  const a = chatAccess(approval || '', own || {});
  return { approvalPolicy: a.approvalPolicy && a.approvalPolicy !== 'never' ? a.approvalPolicy : 'on-request', approvalsReviewer: a.approvalsReviewer || 'user' };
}

/**
 * 스레드를 시작할 때 넘길 옵션을 만듭니다(순수 함수).
 * mode: chat(내 비공개 대화) · question(질문 조사, 기본 격리) · question-own(질문 조사에 내 설정도 쓰기) · summary(요약)
 * work: 내가 승인한 할 일을 진행하는 흐름 작업(chat 에서만). 작업 폴더 안의 파일을 묻지 않고 고칠 수 있습니다.
 * own: 내 Codex 설정에서 읽은 샌드박스·승인 방식·자동 검토(ownAccess). 내 비공개 대화·흐름 작업·기준 문서 조사에서 씁니다.
 * mine: 내 채널의 기준 문서 조사(question-own). 범위(읽기 전용·앱의 프로필)는 그대로, 승인 방식과 자동 검토는 그 채널에서 고른 것(없으면 내 설정)을 따릅니다.
 */
/**
 * 흐름 작업(work)의 범위를 앱의 쓰기 프로필과 고른 프리셋 가운데 좁은 쪽으로(3a-2): 고른 프리셋(또는 내 설정)이 읽기 전용이면
 * 쓰기 프로필로 넓히지 않고 같은 앱 프로필의 읽기 전용(민감한 파일 막기·네트워크 없음)으로 돌려요. → true 면 읽기 전용 흐름 작업
 */
export function workReadOnly(approval, own = {}) {
  return chatAccess(approval || '', own || {}).sandbox === 'read-only';
}

// Top-level Codex config keys with side effects that the sim isolation hook turns off (on top of isolationConfig).
const SIM_CONFIG_OFF = Object.freeze({ notify: Object.freeze([]) });

// testIsolate (dev-only flow simulator hook, simHooks.mjs ROOM_TEST_AI_ISOLATE): chat, work and question-own runs get isolationConfig(extras)
// on top (the installed MCP servers, plugins, apps, hooks, memories, web search and project AGENTS.md off) plus only the file's MCP servers.
// Summaries and question runs are isolated already and get no servers (like Claude, which denies MCP in question runs). null = unchanged.
export function codexThreadOptions({ mode = 'chat', cwd, system, model, readDirs = [], extras = {}, aiOptions = {}, work = false, own = {}, noRecord = false, mine = false, botRun = false, ownerMcp = null, askMcp = null, testIsolate = null }) {
  const isolated = mode === 'question' || mode === 'summary';
  const investigating = mode !== 'chat';
  const write = mode === 'chat' && work === true; // 앱의 쓰기 프로필은 작업 흐름(내가 승인한 할 일)에서만
  // 내 AI 세부 설정(추론 강도·추론 요약·답 길이·속도). 이어 가는 스레드(thread/resume)에도 같은 옵션을 넘겨 다시 적용합니다.
  const tuned = codexRunOptions(aiOptions);
  let options;
  if (mode === 'chat') {
    // 내 비공개 대화·흐름 작업: 승인 방식(묻느냐 마느냐)은 앱에서 고른 프리셋, 고르지 않았으면 내 Codex 설정 그대로입니다.
    // 자동 검토(approvals_reviewer: 승인을 누가 하느냐)와 허용 규칙은 늘 내 설정을 따릅니다.
    // reviewer 'user': 서비스 봇 실행(바깥 쓰기 강제 승인)은 내 설정의 자동 검토 대신 늘 주인이 승인해요(serviceBots/execute.mjs).
    const access = chatAccess(aiOptions?.approval, aiOptions?.reviewer === 'user' ? { ...own, approvalsReviewer: 'user' } : own);
    const asked = { ...(access.approvalPolicy ? { approvalPolicy: access.approvalPolicy } : {}), ...(access.approvalsReviewer ? { approvalsReviewer: access.approvalsReviewer } : {}) };
    let config = { ...tuned.config };
    let sandbox = access.sandbox;
    if (write) {
      // 흐름 작업([실행] 없이 도는 남의 글 차례, 3a-2): 범위는 앱이 정합니다. 참고 폴더에만 쓸 수 있는 권한 프로필, 네트워크 없음,
      // 민감한 파일은 막고 보호 목록(.git·.claude·AGENTS.md 등)은 읽기만. 고른 프리셋이 읽기 전용이면 쓰기를 열지 않아요(좁은 쪽, workReadOnly).
      // 프로필을 받지 못해도 읽기 전용으로 떨어지게 sandbox_mode 도 함께 덮어씁니다.
      const readOnly = workReadOnly(aiOptions?.approval, own);
      config = { ...config, sandbox_mode: 'read-only', ...permissionsWith(readDirs, { cwd, write: !readOnly, denySensitive: true }) };
      sandbox = undefined; // sandbox 인자를 넘기면 권한 프로필이 빠짐(실제 확인)
    }
    // 내 비공개 대화: 고른 프리셋(읽기 전용·자동·전체 접근)은 Codex 의 샌드박스·승인 방식을 그대로 넘기고, 앱이 읽기 범위를 따로 좁히지 않습니다.
    // 서비스 봇 실행(botRun): 내 Codex 의 훅·플러그인·앱 연결·메모리를 이 스레드에서 꺼요(봇은 자기 SOUL.md·MEMORY.md 와 저장소의 AGENTS.md 로 일해요).
    // 전역 AGENTS.md 는 설정으로 끌 수 없어 봇 전용 CODEX_HOME 에서 띄워 빼요(serviceBots/botCodexHome.mjs, runCodex 의 codexHome).
    if (botRun) config = { ...config, features: { ...(config.features || {}), hooks: false, plugins: false, apps: false, memories: false, remote_plugin: false } };
    // 주인 방식 봇 실행의 내 MCP 서버(serviceBots/ownerMcp.mjs codexOwnerMcp): 플러그인은 끈 채 서버 정의만 이 스레드 설정으로 넘겨요.
    // 봇 홈의 config.toml(mcp_servers = {})에는 쓰지 않아요(토큰·env 가 디스크에 한 벌 더 남지 않게). 일회용 스레드라 기록에도 남지 않아요.
    if (botRun && ownerMcp && typeof ownerMcp === 'object' && Object.keys(ownerMcp).length) config = { ...config, mcp_servers: { ...ownerMcp } };
    options = { cwd, config, ...(sandbox ? { sandbox } : {}), ...asked, ...(system ? { developerInstructions: system } : {}) };
  } else {
    // 질문 조사·요약: 범위는 앱이 정합니다. 담당자의 ~/.codex/config.toml 에 sandbox_mode = "danger-full-access" 가 있어도 따르지 않습니다:
    // 권한 프로필(permissionsWith)이 범위를 정하고, 프로필을 빼고 시작하면 사용자 설정의 샌드박스가 그대로 쓰이므로(실제 확인)
    // Codex 가 프로필을 받지 못하는 경우에도 읽기 전용으로 떨어지게 sandbox_mode 도 함께 덮어씁니다. 앱의 승인 방식 고르기는 여기에 쓰지 않습니다.
    // - 격리된 조사·요약: 승인을 묻지 않습니다. 샌드박스 밖의 일(밖 읽기, 쓰기, 네트워크)은 할 수 없습니다.
    // - 질문 조사에 내 설정도 쓰기(question-own): 남이 보낸 글로 도는 일이라, 항상 이 Mac 의 주인에게 묻습니다.
    // - 기준 문서 조사(mine): 내 채널의 일이라 Codex 에서처럼 고른 승인 방식·자동 검토를 따릅니다(briefAccess). 샌드박스는 읽기 전용 그대로.
    const approval = isolated ? { approvalPolicy: 'never', approvalsReviewer: 'user' } : briefAccess(mode, mine, aiOptions?.approval, own);
    const pinned = { sandbox_mode: 'read-only', approval_policy: approval.approvalPolicy, approvals_reviewer: approval.approvalsReviewer };
    const iso = isolated ? isolationConfig(extras) : {};
    // 요약은 도구 없이 한 번만 답해요(셸·파일 보기 등을 끔, 묻지 않음·읽기 전용·빈 작업 폴더와 겹쳐 겁니다)
    if (mode === 'summary') Object.assign(iso, { features: { ...iso.features, ...SUMMARY_TOOLS_OFF }, include_apply_patch_tool: false });
    // 묻기(summary + askMcp): 앱 안 ohabout 도구 하나만 붙입니다(nc 로 앱의 소켓에 잇기). 다른 MCP 는 위에서 꺼 둔 그대로예요.
    if (mode === 'summary' && askMcp?.sock) iso.mcp_servers = { ...iso.mcp_servers, ohabout: { command: NC_BRIDGE, args: ['-U', askMcp.sock], startup_timeout_sec: 10, tool_timeout_sec: 30 } };
    const config = { ...tuned.config, ...pinned, ...permissionsWith(readDirs, { denySensitive: investigating, cwd }), ...iso };
    options = { cwd, config, ...approval, developerInstructions: system };
  }
  // notify: [] keeps the person's notify program (a top-level config key) from running on every sim turn with the turn's content.
  if (testIsolate && mode !== 'summary' && mode !== 'question') options = isolatedAiOptions('codex', options, { ...testIsolate, off: { ...isolationConfig(extras), ...SIM_CONFIG_OFF } });
  // Summary and question runs are isolated already (no servers) but carry other people's text: notify goes off for them too.
  else if (testIsolate) options = { ...options, config: { ...options.config, notify: [] } };
  // 질문 조사·할 일 제안·요약은 기록을 남기지 않는 일회용 스레드(Codex 앱 목록에 쌓이지 않게). 방의 세션은 내 대화·흐름 작업의 것 하나입니다.
  // noRecord(다른 사람의 글이 실리는 실행)는 그 밖의 실행에도 일회용을 겹쳐 겁니다.
  if (mode !== 'chat' || noRecord) options.ephemeral = true;
  if (model) options.model = model; // 고르지 않으면 Codex 설정의 기본 모델
  if (tuned.serviceTier) options.serviceTier = tuned.serviceTier;
  return options;
}

/**
 * 스레드를 시작하거나 이어 갈 때 Codex 가 돌려준 값으로, 앱이 정한 범위와 고른 승인 방식이 실제로 적용됐는지 확인합니다(순수 함수).
 * - 질문 조사·요약: 읽기 전용 샌드박스·네트워크 없음, 앱의 권한 프로필(ohabout), 승인 방식(격리: 묻지 않음 / 내 설정도 쓰기: 요청 때), 승인은 이 Mac 의 주인에게.
 * - 흐름 작업: 참고 폴더에만 쓰는 샌드박스·네트워크 없음·앱의 프로필, 승인 방식은 고른 것(또는 내 설정).
 * - 내 비공개 대화: 고른 프리셋의 샌드박스와 승인 방식(Codex 의 것 그대로). 내 설정 따르기는 own 이 있을 때만 그 값과 견줍니다.
 * scope.approval: 고른 승인 방식, scope.own: 견줄 내 설정 값(새로 시작할 때는 넘기지 않음: Codex 가 정한 대로 둠).
 * 하나라도 다르면 그 까닭을 돌려주고(맞으면 ''), 그 스레드로는 일을 시키지 않습니다.
 */
export function threadScopeProblem(mode, started, { work = false, cwd = '', approval = '', own = null, mine = false, readWork = false } = {}) {
  const isolated = mode === 'question' || mode === 'summary';
  // 참고 폴더 쓰기 프로필: 흐름 작업(고른 프리셋이 읽기 전용이면 읽기 전용 프로필, readWork)
  const write = mode === 'chat' && work === true && readWork !== true;
  const r = started || {};
  const type = r.sandbox?.type;
  const appScope = mode !== 'chat' || work === true; // 앱의 권한 프로필로 범위를 정한 스레드(질문 조사·요약·작업 흐름)
  // 응답에 샌드박스 값이 없거나 모르는 값이면 무엇으로 열렸는지 알 수 없으므로 시작하지 않습니다(내 설정 따르기 포함).
  if (!Object.values(SANDBOX_TYPE).includes(type) && type !== 'externalSandbox') return tr('agents.codex.sbUnknown', { type: type || tr('agents.codex.noValue') });
  if (write) {
    // 흐름 작업: 작업 폴더에만 쓸 수 있는 샌드박스. 그보다 넓으면(전체 접근, 다른 쓰기 폴더) 시작하지 않습니다.
    if (type !== 'workspaceWrite') return tr('agents.codex.sbWritable', { type });
    // /tmp 와 $TMPDIR 에는 쓰지 못해야 합니다(작업 폴더에만 쓰기). 실제 응답은 두 값 모두 true 입니다.
    if (r.sandbox.excludeSlashTmp !== true || r.sandbox.excludeTmpdirEnvVar !== true) return tr('agents.codex.sbTmp');
    const roots = (r.sandbox.writableRoots || []).map((p) => String(p).replace(/\/+$/, ''));
    const mine = String(cwd).replace(/\/+$/, '');
    const same = (p) => p === mine || p.replace(/^\/private\/tmp(?=\/|$)/, '/tmp') === mine.replace(/^\/private\/tmp(?=\/|$)/, '/tmp');
    if (roots.some((p) => !same(p))) return tr('agents.codex.sbOutside');
  } else if (appScope && type !== 'readOnly') return tr('agents.codex.sbNotReadOnly', { type: type || tr('agents.codex.unknown') });
  if (appScope) {
    // 앱이 범위를 정한 스레드는 네트워크가 늘 닫혀 있어야 합니다.
    if (r.sandbox.networkAccess) return tr('agents.codex.sbNetwork');
    if (r.activePermissionProfile !== undefined && r.activePermissionProfile?.id !== 'ohabout') return tr('agents.codex.sbProfile');
  }
  if (mode === 'chat') {
    // 고른 승인 방식(또는 견줄 내 설정 값)과 실제 값을 견줍니다. 자동 검토는 내 설정을 따르므로 견줄 값이 있을 때만 봅니다.
    const want = chatAccess(approval, own || {});
    if (!appScope && want.sandbox && type !== SANDBOX_TYPE[want.sandbox]) return tr('agents.codex.sbDiffers', { type: type || tr('agents.codex.unknown') });
    if (want.approvalPolicy && r.approvalPolicy !== want.approvalPolicy) return tr('agents.codex.apMismatchChosen');
    if (want.approvalsReviewer && r.approvalsReviewer !== undefined && reviewerOf(r.approvalsReviewer) !== reviewerOf(want.approvalsReviewer)) return tr('agents.codex.reviewerMismatch');
    return '';
  }
  const want = isolated ? { approvalPolicy: 'never', approvalsReviewer: 'user' } : briefAccess(mode, mine, approval, own || {});
  if (r.approvalPolicy !== want.approvalPolicy) return tr('agents.codex.apMismatchApp');
  if (r.approvalsReviewer !== undefined && reviewerOf(r.approvalsReviewer) !== reviewerOf(want.approvalsReviewer)) return want.approvalsReviewer === 'user' ? tr('agents.codex.reviewerNotOwner') : tr('agents.codex.reviewerMismatch');
  return '';
}

/**
 * 넘길 승인 값이 없을 때(내 설정 따르기인데 내 설정에 샌드박스·승인 방식이 없음) 이어 가던 세션을 그대로 써도 되는지(순수 함수).
 * 이어 가기는 그 세션에 남은 범위를 쓰므로, 남은 범위가 지금 방식과 다를 수 있으면 새로 시작할 까닭을 돌려줍니다(그대로 써도 되면 '').
 * prev: 그 세션에 저장한 값 { approval, sandbox, approvalPolicy }(옛 판의 글자 값도 받음), undefined 면 업데이트 전 판이 만든 세션.
 * - 업데이트 전 세션: 그 판의 내 대화는 늘 읽기 전용 프로필이었으므로, 내 설정으로 넓혀야 하면 'update'
 * - 승인 방식을 바꿈: 'access'
 * - 승인 방식은 같은데 그때 넘긴 값(내 설정의 샌드박스·승인 방식)이 지금과 다름(내 config.toml 을 고침): 'config'
 */
/** 열린 범위가 전체 접근(샌드박스 없음)이거나 묻지 않는지(순수 함수). */
export const wideScope = (opened) => opened?.sandbox?.type === 'dangerFullAccess' || opened?.approvalPolicy === 'never';

export function accessChange(prev, access, want = {}) {
  if (prev === undefined || prev === null) return 'update';
  const p = typeof prev === 'string' ? { approval: prev } : prev;
  if ((p.approval ?? '') !== access) return 'access';
  if (typeof prev === 'string') return '';
  if ((p.sandbox || '') !== (want.sandbox || '') || (p.approvalPolicy || '') !== (want.approvalPolicy || '')) return 'config';
  return '';
}

/**
 * 이어 가려던 스레드가 없어서 실패했는지(순수 함수). 실제 app-server 의 답: "no rollout found for thread id …"(실측),
 * 또는 thread not found. 멈춤·시간 초과·app-server 종료는 세션이 없는 것이 아닙니다.
 */
export function threadMissing(e) {
  if (['aborted', 'codex_timeout', 'codex_exit'].includes(e?.code)) return false;
  return /no rollout found|thread[^\n]{0,40}not found|unknown thread/i.test(String(e?.message || ''));
}

/** 스레드의 갈래를 만듭니다(thread/fork, 기록만 복사). → 새 스레드 번호 */
export async function forkCodexThread(threadId) {
  const s = await getServer(null, hosts.forThread(threadId));
  const r = await s.request('thread/fork', { threadId, excludeTurns: true }, { timeout: CODEX_TIMEOUTS.requestMs });
  if (!r?.thread?.id) throw ownError(tr('agents.codex.forkFailed'));
  return r.thread.id;
}
/** 그 차례(beforeTurnId)와 뒤의 기록을 지웁니다(thread/revert). 파일은 되돌리지 않습니다(app-server 문서). */
export async function revertCodexThread(threadId, beforeTurnId) {
  const s = await getServer(null, hosts.forThread(threadId));
  await s.request('thread/revert', { threadId, beforeTurnId }, { timeout: CODEX_TIMEOUTS.requestMs });
}

/**
 * ! 셸 모드(#3): 이어 가는 스레드에서 내가 친 명령을 실행합니다(thread/shellCommand {threadId, command, timeoutMs}, Codex 의 ! 와 같은 길).
 * app-server 가 내 로그인 셸(zsh -lc)로 샌드박스 없이 돌리고, 결과는 그 스레드의 차례(commandExecution, source userShell)로 남아 다음 차례에 모델이 봅니다(격리한 CODEX_HOME 에서 실측).
 * 그 app-server 에 불러오지 않은 스레드면 "thread not found" 라(실측) 내 설정 그대로 한 번 이어 열고(thread/resume), 끝나면 내려놓습니다(다음 요청이 제 설정으로 다시 엶).
 * → { output, exitCode, stopped, timedOut }. onOutput(조각): 출력이 올 때마다
 */
export async function codexShell({ threadId, command, cwd, timeoutMs = 600e3, signal = null, onOutput = null } = {}) {
  const s = await getServer(signal, hosts.forThread(threadId));
  let itemId = null;
  let turnId = null; // 셸 명령이 연 차례(멈출 때 turn/interrupt)
  let opened = false;
  let resolveDone;
  const done = new Promise((r) => { resolveDone = r; });
  const listener = (method, params) => {
    if (params?.threadId !== threadId) return;
    const it = params.item;
    if (method === 'item/started' && it?.type === 'commandExecution' && it.source === 'userShell' && !itemId) { itemId = it.id; turnId = params.turnId || null; }
    if (method === 'item/commandExecution/outputDelta' && itemId && params.itemId === itemId) { try { onOutput?.(String(params.delta || '')); } catch {} }
    if (method === 'item/completed' && it?.type === 'commandExecution' && it.id === itemId) resolveDone({ output: String(it.aggregatedOutput ?? ''), exitCode: typeof it.exitCode === 'number' ? it.exitCode : null, failed: it.status !== 'completed' });
    if (method === 'turn/completed' && itemId === null) resolveDone({ output: '', exitCode: null, failed: true });
  };
  s.listeners.add(listener);
  const onExit = (e) => resolveDone({ output: String(e?.message || ''), exitCode: null, failed: true });
  s.exitWaiters.add(onExit);
  let stopped = false;
  const onAbort = () => {
    stopped = true;
    // 셸 명령이 연 차례를 멈춥니다(turn/interrupt). 차례 번호를 모르면 결과만 기다리지 않고 끝냅니다.
    if (turnId) s.request('turn/interrupt', { threadId, turnId }, { timeout: 10000 }).catch(() => {});
    resolveDone({ output: '', exitCode: null, failed: true });
  };
  signal?.addEventListener?.('abort', onAbort, { once: true });
  try {
    const send = () => s.request('thread/shellCommand', { threadId, command, timeoutMs }, { timeout: CODEX_TIMEOUTS.infoMs, signal });
    try {
      await send();
    } catch (e) {
      if (!/thread not found/i.test(String(e?.message || ''))) throw e;
      await s.request('thread/resume', { threadId, ...(cwd ? { cwd } : {}) }, { signal, timeout: CODEX_TIMEOUTS.requestMs });
      opened = true;
      await send();
    }
    const r = await done;
    return { output: r.output, exitCode: r.exitCode, stopped, timedOut: false };
  } finally {
    s.listeners.delete(listener);
    s.exitWaiters.delete(onExit);
    signal?.removeEventListener?.('abort', onAbort);
    if (opened) s.request('thread/unsubscribe', { threadId }, { timeout: CODEX_TIMEOUTS.infoMs }).catch(() => {});
  }
}

// 곁 질문(#10, Codex 의 /side): 그 스레드를 기록을 남기지 않는 갈래(thread/fork { ephemeral: true }, 격리한 CODEX_HOME 에서 실측)로 떠서
// 읽기 전용·묻지 않음으로 한 번 묻고, 끝나면 내려놓습니다. 본 스레드의 기록은 바뀌지 않습니다. 본 대화의 실행 대기열을 타지 않아 일하는 중에도 됩니다.
export const SIDE_CODEX_SYSTEM = '이것은 담당자의 곁 질문입니다. 지금까지의 대화에 이미 있는 내용으로만 짧게 답하세요. 명령을 실행하거나 파일을 고치지 말고, 하던 일을 이어 가지 마세요.'; // hangul-ok: AI-facing text the model reads
/** 곁 질문의 갈래 인자(순수 함수) */
export function codexSideFork(threadId, { model = '' } = {}) {
  return { threadId, ephemeral: true, excludeTurns: true, approvalPolicy: 'never', sandbox: 'read-only', developerInstructions: SIDE_CODEX_SYSTEM, ...(model ? { model } : {}) };
}
export async function codexSide({ threadId = '', cwd = '', question, model = '', signal = null } = {}) {
  const s = await getServer(signal, hosts.forThread(threadId));
  let tid = '';
  if (threadId) tid = (await s.request('thread/fork', codexSideFork(threadId, { model }), { signal, timeout: CODEX_TIMEOUTS.requestMs }))?.thread?.id || '';
  else tid = (await s.request('thread/start', { cwd, ephemeral: true, approvalPolicy: 'never', sandbox: 'read-only', developerInstructions: SIDE_CODEX_SYSTEM, ...(model ? { model } : {}) }, { signal, timeout: CODEX_TIMEOUTS.requestMs }))?.thread?.id || '';
  if (!tid) throw ownError(tr('agents.codex.sideFailed'));
  let text = '';
  let turnId = null;
  try {
    return await new Promise((resolve, reject) => {
      const off = () => { s.listeners.delete(listener); s.exitWaiters.delete(onExit); };
      const listener = (method, params) => {
        if (params?.threadId !== tid) return;
        if (method === 'turn/started') turnId = params.turn?.id || turnId;
        if (method === 'item/completed' && params.item?.type === 'agentMessage' && params.item.text) text = codexReplyShown(params.item.text, { phase: params.item.phase }) || text;
        if (method === 'turn/completed') {
          off();
          if (params.turn?.status === 'completed') resolve({ text: String(text).trim() });
          else reject(new CodexError(tr('agents.codex.turnFailed', { status: params.turn?.status || tr('agents.codex.unknown') }), 'codex_turn', String(params.turn?.error?.message || '').slice(0, 2000)));
        }
      };
      const onExit = (e) => { off(); reject(e); };
      s.listeners.add(listener);
      s.exitWaiters.add(onExit);
      signal?.addEventListener?.('abort', () => { off(); if (turnId) s.request('turn/interrupt', { threadId: tid, turnId }, { timeout: 10000 }).catch(() => {}); reject(stopped()); }, { once: true });
      s.request('turn/start', { threadId: tid, input: [{ type: 'text', text: String(question), text_elements: [] }], approvalPolicy: 'never' }, { timeout: CODEX_TIMEOUTS.requestMs })
        .then((r) => { turnId = r?.turn?.id || turnId; })
        .catch((e) => { off(); reject(e); });
    });
  } finally {
    s.request('thread/unsubscribe', { threadId: tid }, { timeout: CODEX_TIMEOUTS.infoMs }).catch(() => {});
  }
}

/** Codex 스레드 이름을 정합니다(thread/name/set). Codex 는 스스로 이름을 짓지 않아 앱이 짓습니다. */
export async function setCodexThreadName(threadId, name) {
  const s = await getServer(null, hosts.forThread(threadId));
  await s.request('thread/name/set', { threadId, name }, { timeout: CODEX_TIMEOUTS.infoMs });
}

// ---------- 홈의 세션 목록·지난 대화(읽기만, 토큰을 쓰지 않음). 응답 모양은 codex app-server 0.165 의 스키마와 실제 응답으로 확인했습니다.
// 목록에 넣는 출처: 터미널(cli)·IDE(vscode)·앱 서버(appServer: Codex 앱과 ohabout). 한 번 돌고 끝나는 exec 와 보조 AI 스레드는 넣지 않습니다.
const LIST_SOURCES = ['cli', 'vscode', 'appServer'];
/** 이 Mac 의 Codex 스레드 목록(최근에 쓴 것부터, 많아야 max 개). 한 건: { id, name, preview, cwd, updatedAt(초), ephemeral, parentThreadId … } */
export async function listCodexThreads({ max = 3000, archived = false } = {}) {
  const s = await getServer();
  const out = [];
  let cursor = null;
  for (let page = 0; page < 40 && out.length < max; page++) {
    const r = await s.request('thread/list', { limit: 100, sortKey: 'updated_at', sourceKinds: LIST_SOURCES, ...(archived ? { archived: true } : {}), ...(cursor ? { cursor } : {}) }, info());
    out.push(...(Array.isArray(r?.data) ? r.data : []));
    cursor = r?.nextCursor || null;
    if (!cursor || !r?.data?.length) break;
  }
  return out.slice(0, max);
}
// 보관·보관 해제·삭제: Codex 앱·CLI 와 같은 저장소에 적용됩니다(app-server 0.165 의 thread/archive·thread/unarchive·thread/delete, 인자는 threadId 하나).
// 실제 확인(빈 CODEX_HOME 에 만든 스레드): 보관하면 thread/list 에서 빠지고 archived: true 목록에 보이며, 삭제하면 두 목록 모두에서 사라짐.
// 없는 스레드면 "no rollout found for thread id …"(보관 해제는 "no archived rollout found …")로 실패합니다.
export async function archiveCodexThread(threadId) {
  const s = await getServer(null, hosts.forThread(threadId));
  await s.request('thread/archive', { threadId }, { timeout: CODEX_TIMEOUTS.infoMs });
}
export async function unarchiveCodexThread(threadId) {
  const s = await getServer(null, hosts.forThread(threadId));
  await s.request('thread/unarchive', { threadId }, { timeout: CODEX_TIMEOUTS.infoMs });
}
export async function deleteCodexThread(threadId) {
  const s = await getServer(null, hosts.forThread(threadId));
  await s.request('thread/delete', { threadId }, { timeout: CODEX_TIMEOUTS.infoMs });
}
/** 스레드 하나의 정보(폴더·이름). 차례(turn)는 싣지 않습니다. */
export async function readCodexThread(threadId) {
  const s = await getServer(null, hosts.forThread(threadId));
  return (await s.request('thread/read', { threadId, includeTurns: false }, info()))?.thread || null;
}
/**
 * 스레드의 지난 차례를 최근 것부터 한 쪽 읽습니다(thread/turns/list, 항목 전체). → { turns(오래된 것부터), cursor(더 없으면 null) }
 * 그 요청을 모르는 옛 판이면 thread/read 로 한꺼번에 읽습니다(그때는 더 읽기 없음).
 */
/** 스레드의 모든 차례(대화 내보내기용, 토큰을 쓰지 않는 읽기). */
export async function codexThreadAllTurns(threadId) {
  const s = await getServer(null, hosts.forThread(threadId));
  const r = await s.request('thread/read', { threadId, includeTurns: true }, historyRead());
  return Array.isArray(r?.thread?.turns) ? r.thread.turns : [];
}

export async function codexThreadTurns(threadId, { cursor = null, limit = 15 } = {}) {
  const s = await getServer(null, hosts.forThread(threadId));
  try {
    const r = await s.request('thread/turns/list', { threadId, limit, itemsView: 'full', sortDirection: 'desc', ...(cursor ? { cursor } : {}) }, historyRead());
    return { turns: (Array.isArray(r?.data) ? r.data : []).slice().reverse(), cursor: r?.nextCursor || null };
  } catch (e) {
    if (cursor || !/method not found|unknown (method|variant)|invalid request/i.test(String(e?.message || ''))) throw e;
    const r = await s.request('thread/read', { threadId, includeTurns: true }, historyRead());
    return { turns: Array.isArray(r?.thread?.turns) ? r.thread.turns : [], cursor: null };
  }
}

// 내 Codex 설정의 샌드박스·승인 방식·자동 검토를 읽습니다(config/read, 값만 고름). 읽지 못하면 빈 값(넘기지 않으면 Codex 가 내 설정을 그대로 씀).
// 설정 읽기는 MCP 서버를 띄우지 않고 바로 답하므로 조회와 같은 시간만 기다립니다.
async function readOwnAccess(s, signal) {
  try {
    return ownAccess((await s.request('config/read', {}, { timeout: CODEX_TIMEOUTS.infoMs, signal }))?.config);
  } catch (e) {
    if (e?.code === 'aborted') throw e;
    return {};
  }
}

// Dev-only sim isolation (simHooks.mjs): the app's own safe values in place of the person's Codex config, like Claude's
// followedClaudeUserMode. Codex's 'auto' preset (workspace-write sandbox, approval on request) is what a person with no Codex config gets
// from the app's write profile, so the sim measures the same thing; the owner approves (no auto review). Never reads the person's config.
export const CODEX_SIM_ACCESS = Object.freeze({ ...codexPreset('auto'), approvalsReviewer: 'user' });

/** 따를 승인 값: 보통은 내 Codex 설정(readOwnAccess), sim 격리 훅이 켜져 있으면 설정을 읽지 않고 앱의 안전한 값(CODEX_SIM_ACCESS). */
export async function followedCodexAccess(s, signal, iso = testIsolation()) {
  if (iso) return { ...CODEX_SIM_ACCESS };
  return readOwnAccess(s, signal);
}

/**
 * 고르지 않은 칸을 Codex 가 실제로 어떻게 쓰는지(화면 표시용, 실행에는 넘기지 않음): config/read 의 내 설정에서
 * mode(승인 방식, codexOwnMode) · effort(model_reasoning_effort) · summary(model_reasoning_summary) · verbosity(model_verbosity).
 * 설정에 없는 값은 ''(effort 는 그러면 모델의 기본 단계). 읽지 못하면 { mode: '' }(모름). sim 격리 훅이 켜져 있으면 앱의 안전한 값(CODEX_SIM_ACCESS = 자동).
 */
export async function codexOwnDefaults() {
  if (testIsolation()) return { mode: 'auto', effort: '', summary: '', verbosity: '' };
  try {
    const c = (await (await getServer()).request('config/read', {}, info()))?.config;
    if (!c || typeof c !== 'object') return { mode: '', effort: '', summary: '', verbosity: '' };
    const str = (v) => (typeof v === 'string' ? v : '');
    return { mode: codexOwnMode(c), effort: str(c.model_reasoning_effort), summary: str(c.model_reasoning_summary), verbosity: str(c.model_verbosity) };
  } catch {
    return { mode: '', effort: '', summary: '', verbosity: '' };
  }
}

/** 내 Codex 설정의 샌드박스·승인 방식(흐름 작업 확인 카드가 "기본 설정"이 묻지 않는 방식인지 볼 때, flowGate). 읽지 못하면 null. */
export async function codexOwnAccess() {
  try { return await followedCodexAccess(await getServer()); } catch { return null; }
}

// 스레드 지침을 명시하면 Codex가 설정의 developer_instructions를 대체하므로 폴더의 값도 함께 적용합니다.
async function projectInstructions(server, cwd, note, signal) {
  const read = params => server.request('config/read', params, { timeout: CODEX_TIMEOUTS.infoMs, signal });
  let result;
  try {
    result = await read({ cwd });
  } catch (e) {
    if (signal?.aborted || e?.code === 'aborted') throw e;
    if (/unknown field.*cwd|invalid params/i.test(String(e?.message))) result = await read({});
    else throw e;
  }
  const own = result?.config?.developer_instructions;
  return typeof own === 'string' && own.trim() ? `${own}\n\n${note}` : note;
}

/**
 * 안전 실행(봇·요약처럼 도구 없는 일회용): 실행마다 격리한 app-server 를 따로 띄워 한 차례만 돌리고 내려요(공유 app-server 를 쓰지 않음).
 * 임시 홈의 CODEX_HOME 에는 로그인 정보(auth.json)만 있어 내 config.toml·지난 세션·MCP·훅이 실리지 않아요. 준비하지 못하면 격리 없이 돌지 않고 실패해요.
 */
async function runCodexIsolated(args) {
  if ((args.mode || 'chat') !== 'summary') throw new CodexError(tr('agents.iso.noToolsOnce'), 'isolation');
  const bin = await locate('codex');
  if (!bin) throw ownError(tr('agents.codex.notFound'), { code: 'missing' });
  const iso = await codexDeps.isolate('codex', { bin, baseEnv: childEnv(), readDirs: [], extraExec: args.isolation?.extraExec || [], sockets: args.isolation?.sockets || [] });
  const server = new CodexServer(bin, iso);
  activeRuns++;
  try {
    await untilAbort(server.start(), args.signal);
    return await runCodexOnce({ ...args, cwd: iso.work, noRecord: true }, server);
  } finally {
    activeRuns--;
    server.stop();
    await iso.cleanup({ warn: (m, e) => appLog.warn('codex', m, e) });
  }
}
export const codexDeps = { isolate: (platform, opts) => prepareIsolation(platform, opts) };

/**
 * 다른 CODEX_HOME 에서 도는 일회용 실행(서비스 봇: serviceBots/botCodexHome.mjs 의 봇 전용 홈, 내 전역 AGENTS.md 가 없음).
 * 그 홈으로 app-server 를 따로 띄워 한 차례만 돌리고 내려요. 샌드박스·도구·승인 방식은 평소 대화와 같아요(안전 실행 아님).
 */
async function runCodexHomed(args) {
  const bin = await locate('codex');
  if (!bin) throw ownError(tr('agents.codex.notFound'), { code: 'missing' });
  const env = { ...childEnv(), CODEX_HOME: args.codexHome };
  const server = new CodexServer(bin, { wrap: (a) => ({ command: bin, args: a }), env, work: args.cwd });
  activeRuns++;
  try {
    await untilAbort(server.start(), args.signal);
    return await runCodexOnce({ ...args, noRecord: true }, server);
  } finally {
    activeRuns--;
    server.stop();
  }
}

// 같은 실행기의 승인 처리기만 줄을 세웁니다. 다른 개인 대화의 응답과 중지는 독립적으로 처리합니다.
export function runCodex(args) {
  if (args?.isolation) return runCodexIsolated(args);
  if (args?.codexHome) return runCodexHomed(args);
  const signal = args.signal;
  const host = hosts.forRun(args);
  host.jobs++;
  let started = false;
  let watchdog = null;
  let freeChain = null; // 멈춘 작업이 끝나지 않을 때 줄을 푸는 함수
  const arm = () => {
    // 줄에서 차례를 기다리는 작업은 app-server 를 쓰지 않으므로 감시하지 않습니다(앞에서 도는 다른 방의 작업을 내리지 않게).
    if (!started || watchdog) return;
    watchdog = setTimeout(() => {
      appLog.warn('codex', `멈춘 뒤 ${Math.round(CODEX_TIMEOUTS.stuckMs / 1000)}초 안에 끝나지 않아 app-server 를 내려요`); // hangul-ok: log line, not shown
      const stuckServer = host.server;
      host.server = null;
      stuckServer?.stop();
      freeChain?.();
    }, CODEX_TIMEOUTS.stuckMs);
    watchdog.unref?.();
  };
  const run = host.chain.then(async () => {
    if (signal?.aborted) throw stopped(); // 차례가 오기 전에 멈췄으면 시작하지 않습니다.
    started = true;
    activeRuns++;
    const lifetime = new AbortController();
    const turnSignal = signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal;
    let server;
    try {
      server = await getServer(turnSignal, host);
      return await runCodexOnce({ ...args, signal: turnSignal, onSession: id => {
        if (host.scope) host.threadId = id;
        args.onSession?.(id);
      } }, server);
    } finally {
      lifetime.abort();
      if (server) server.onServerRequest = null;
      activeRuns--;
    }
  });
  if (signal) signal.addEventListener('abort', arm, { once: true });
  const released = !signal ? run : Promise.race([run, new Promise((resolve) => { freeChain = resolve; })]);
  host.chain = released.catch(() => {}).finally(() => {
    clearTimeout(watchdog);
    signal?.removeEventListener('abort', arm);
    host.jobs--;
    if (hosts.personal.size > 4) void pruneServers();
  });
  if (!signal) return run;
  // 줄에서 기다리다 멈췄으면 앞 작업이 끝나기를 기다리지 않고 바로 멈췄다고 알립니다.
  return Promise.race([run, new Promise((_, reject) => {
    const queued = () => { if (!started) reject(stopped()); };
    if (signal.aborted) queued();
    else signal.addEventListener('abort', queued, { once: true });
    run.finally(() => signal.removeEventListener('abort', queued)).catch(() => {});
  })]);
}

/**
 * turn/start 의 입력 항목을 만듭니다(순수 함수). 스킬 항목({ type: 'skill', name, path })은 내 비공개 대화에서
 * 사용자가 고른 것만 넣고, 질문 조사·요약에서는 넣지 않습니다.
 */
export function codexInput(mode, prompt, images = [], skills = []) {
  const picked = mode === 'chat' ? skills.filter((s) => s && typeof s.name === 'string' && typeof s.path === 'string' && s.path.startsWith('/')) : [];
  return [{ type: 'text', text: prompt, text_elements: [] }, ...picked.map((s) => ({ type: 'skill', name: s.name, path: s.path })), ...images.map((path) => ({ type: 'localImage', path }))];
}

// Codex 앱 서버의 알림 하나를 진행 조각으로 옮깁니다(내 AI 창에만 보임). 시험: test/feed.test.mjs
// - 답·중간 설명(agentMessage)은 글, 명령·MCP·웹·보조 AI 는 도구 칸, 파일 수정은 파일마다 diff 칸
// - 생각 요약(reasoning summary)은 생각 칸(기본 접힘, 끝나면 "생각함 · N초", Orca·Codex 앱의 "Thought for Ns" 처럼)으로 보이고 진행 줄에도 알립니다.
//   요약의 다음 부분(summaryPartAdded)은 같은 칸 안의 새 문단이고, reasoning 항목이 끝나면(item/completed) 칸을 닫아 걸린 시간을 정합니다.
//   보조 AI 스레드의 생각은 subFeed 가 버립니다(내 말풍선에 섞지 않음). 원래 추론(content)은 보이지 않고 요약만 씁니다.
function editPaths(changes) {
  return new Set(changes.flatMap(change => [change.path, change.kind?.move_path]).filter(path => typeof path === 'string' && path));
}

// 허용(검토)을 기다리는 훅: Codex 는 플러그인·훅 정의가 바뀌면 사용자가 /hooks 에서 다시 허용할 때까지 그 훅을 돌리지 않고
// "plugin contents changed; hook approval required" 를 돌려줘요(ohabout 에서 실측). CLI 는 이것을 실패가 아니라 "검토가 필요해요" 안내로 보여요.
// 'untrusted' 같은 말은 보안 훅이 막거나 실패할 때도 나와서 넣지 않아요(실패를 안내로 숨기지 않게).
const HOOK_REVIEW = /hook approval required|hooks? needs? review/i;
// 사람이 중지해 끊긴 명령의 종료 코드: 신호로 끝남(SIGINT 130·SIGKILL 137·SIGTERM 143) 또는 코드 없음(-1·null)
const KILLED = (code) => typeof code !== 'number' || code < 0 || code === 130 || code === 137 || code === 143;

/**
 * Codex 파일 변경 하나의 diff 글(순수 함수). 고친 파일은 unified diff 그대로, 새 파일·지운 파일은 Codex 가 diff 자리에
 * 파일 내용을 그대로 주므로(앞에 +/− 가 없음) 줄마다 넣은 줄·지운 줄로 바꿉니다(예전에는 새 파일이 "+0"으로 보였음).
 */
export function codexChangeDiff(c) {
  const text = String(c?.diff ?? '');
  const type = c?.kind?.type;
  // 새 파일·지운 파일은 @@ 머리가 없으면 늘 파일 내용으로 봅니다(줄이 모두 -·+·빈칸으로 시작하는 YAML·Markdown 목록·들여 쓴 코드를 diff 로 잘못 읽지 않게).
  if ((type !== 'add' && type !== 'delete') || !text || /^@@ -\d+(,\d+)? \+\d+(,\d+)? @@/m.test(text)) return text;
  return type === 'add' ? lineDiff('', text, { numbers: true }) : lineDiff(text, '', { numbers: true });
}

/**
 * 명령의 commandActions(Codex 가 명령을 풀어 본 것: read·search·listFiles·unknown) → 보일 모양(순수 함수). 모르는 것이 섞이면 null(그냥 "명령 실행").
 * 모두 읽기면 "파일 읽기 a.js, b.js", 찾기면 "코드 찾기 검색어", 목록이면 "파일 목록 폴더".
 */
export function commandLook(actions, cwd = '') {
  const list = Array.isArray(actions) ? actions.filter((a) => a && typeof a.type === 'string') : [];
  if (!list.length || list.some((a) => !['read', 'search', 'listFiles'].includes(a.type))) return null;
  const name = (p) => String(p || '').split('/').filter(Boolean).pop() || '';
  const abs = (p) => (typeof p === 'string' && p ? (p.startsWith('/') ? p : cwd ? resolve(cwd, p) : '') : '');
  if (list.every((a) => a.type === 'read')) {
    const names = [...new Set(list.map((a) => a.name || name(a.path)).filter(Boolean))];
    return { label: tr('agents.look.read'), target: names.join(', '), group: 'read', path: list.length === 1 ? abs(list[0].path) : '' };
  }
  const search = list.find((a) => a.type === 'search' && a.query);
  if (search) return { label: tr('agents.look.findCode'), target: search.query, group: 'search' };
  const ls = list.find((a) => a.type === 'listFiles');
  if (ls) return { label: tr('agents.look.listFiles'), target: name(ls.path) || '.', group: 'search' };
  return { label: tr('agents.look.findCode'), target: '', group: 'search' };
}

/**
 * stopping: 사람이 이 차례를 멈췄는지(실시간은 signal, 지난 기록은 차례의 interrupted). 멈춘 뒤 신호로 끊긴 명령은 실패가 아니라 "멈춤"으로 셉니다.
 */
// 협업 에이전트 호출이 연 첫 자식 대화(상세 창이 그 대화를 읽음, 설계 agent-activity P4). 기다리기(wait)는 여러 대화를 가리켜 두지 않아요.
const firstChild = (item) => (Array.isArray(item?.receiverThreadIds) ? item.receiverThreadIds.find((x) => typeof x === 'string' && x) || '' : '');

export function showCodexEvent(feed, method, params = {}, { cwd, onProgress, onEdit, onEditDone, fileChanges, stopping = null } = {}) {
  const item = params.item || {};
  const base = (p) => String(p || '').split('/').pop();
  // 답 글: 받은 만큼을 모아 Codex 앱 전용 표시(지시 줄 등, codexMarkup.mjs)를 걷어 낸 글로 그 메시지의 조각을 고쳐 씁니다.
  // 보조 에이전트 피드도 같은 길로(subFeed.textAs). textAs 가 없는 피드만 예전처럼 조각을 이어 붙입니다.
  if (method === 'item/agentMessage/delta') {
    if (feed.textAs && params.itemId) {
      const said = saidOf(feed, params.itemId);
      said.raw += String(params.delta ?? '');
      feed.textAs(params.itemId, codexReplyText(said.raw, { streaming: true, phase: said.phase }).text);
    } else feed.text(params.delta);
    sayProgress(onProgress, 'agents.progress.writing');
    return;
  }
  if (method === 'item/reasoning/summaryTextDelta') { feed.thinking(params.delta); sayProgress(onProgress, 'agents.progress.thinking'); return; }
  if (method === 'item/reasoning/summaryPartAdded') { feed.thinkingBreak(); return; }
  if (method === 'item/commandExecution/outputDelta') { feed.output(params.itemId, params.delta); return; }
  if (method === 'turn/plan/updated') { feed.plan((params.plan || []).map((x) => ({ text: x.step, status: x.status }))); return; }
  // 훅 실행(#22): Codex 처럼 잘 끝난 훅은 대화에 남기지 않습니다(hook/started·hook/completed 의 run: HookRunSummary). 도는 동안은 진행 줄에만 알리고,
  // 끝났을 때 실패·차단됐거나 경고·오류·멈춤·의견을 남긴 훅만 접힌 한 줄로 보입니다. 덧붙인 맥락(context)만 남긴 훅은 잘 끝난 것과 같습니다.
  if ((method === 'hook/started' || method === 'hook/completed') && params.run?.id) {
    const run = params.run;
    if (method === 'hook/started') { sayProgress(onProgress, 'agents.progress.hook'); return; }
    const entries = (Array.isArray(run.entries) ? run.entries : []).filter((e) => String(e?.text || '').trim());
    const said = entries.filter((e) => e?.kind !== 'context');
    if (run.status === 'completed' && !said.length) return;
    // 허용을 기다려 돌지 않은 훅은 실패로 세지 않고 안내 한 줄로 알려요(Codex CLI 의 "hooks need review" 와 같은 뜻).
    if (run.status !== 'completed' && run.status !== 'blocked' && entries.length && entries.every((e) => HOOK_REVIEW.test(String(e.text)))) {
      feed.notice(tr('agents.codex.hookWaiting', { name: run.statusMessage || run.eventName || tr('agents.codex.unnamed') }), 'info');
      return;
    }
    const id = `hook:${run.id}`;
    feed.tool(id, { tool: 'hook', label: tr('agents.look.hook'), target: [run.eventName, run.statusMessage].filter(Boolean).join(' · '), group: 'hook' });
    feed.toolDone(id, { status: run.status === 'completed' ? 'done' : run.status === 'stopped' ? 'stopped' : run.status === 'blocked' ? 'denied' : 'error', output: (said.length ? said : entries).map((e) => String(e.text)).join('\n') });
    return;
  }
  if (method === 'item/started') {
    if (item.type === 'agentMessage' && feed.textAs && item.id) saidOf(feed, item.id, item.phase);
    if (['agentMessage', 'reasoning'].includes(item.type)) return feed.part();
    if (item.type === 'commandExecution') {
      sayProgress(onProgress, 'agents.progress.investigating', {}, 'tool');
      const cmd = Array.isArray(item.command) ? item.command.join(' ') : item.command;
      // 명령이 실제로 한 일(commandActions: 읽기·찾기·목록)을 알면 Codex 앱처럼 "파일 읽기 a.js"·"코드 찾기 foo" 로 보입니다.
      const look = commandLook(item.commandActions, cwd);
      return void feed.tool(item.id, { tool: 'command', label: look?.label || tr('agents.look.execute'), target: look?.target || cmd, group: look?.group || 'command', input: cmd, ...(look?.path ? { path: look.path } : {}) });
    }
    if (item.type === 'mcpToolCall') {
      sayProgress(onProgress, 'agents.progress.mcpTool', { server: item.server || 'MCP' }, 'tool');
      let args = '';
      try { args = item.arguments === undefined ? '' : JSON.stringify(item.arguments, null, 2); } catch {}
      return void feed.tool(item.id, { tool: 'mcp', label: tr('agents.look.mcpTool', { server: item.server || 'MCP' }), target: item.tool, group: 'mcp', input: args });
    }
    if (item.type === 'webSearch') {
      feed.ref?.('search', item.query);
      return void feed.tool(item.id, { tool: 'web', label: tr('agents.look.web'), target: item.query, group: 'web', input: item.query || '' });
    }
    // 이미지 보기·만들기(#16): 도구 칸처럼 접힌 한 줄(ThreadItem imageView{path}·imageGeneration{revisedPrompt, savedPath})
    if (item.type === 'imageView') return void feed.tool(item.id, { tool: 'image', label: tr('agents.look.viewImage'), target: base(item.path), group: 'imageView', input: String(item.path || '') });
    if (item.type === 'imageGeneration') { sayProgress(onProgress, 'agents.progress.makingImage', {}, 'tool'); return void feed.tool(item.id, { tool: 'image', label: tr('agents.look.makeImage'), target: item.revisedPrompt || '', group: 'imageGen', input: String(item.revisedPrompt || '') }); }
    if (item.type === 'collabAgentToolCall') {
      const waiting = item.tool === 'wait';
      return void feed.tool(item.id, { tool: 'agent', label: waiting ? tr('agents.look.waitSubAgent') : tr('agents.look.subAgent'), target: item.prompt || (waiting ? '' : item.tool), group: waiting ? 'other' : 'agent', input: item.prompt || '', ...(waiting ? {} : { thread: firstChild(item) }) });
    }
    if (item.type === 'fileChange') {
      fileChanges?.set(item.id, item.changes || []);
      for (const path of editPaths(item.changes || [])) onEdit?.(path, onEditDone ? { completionExpected: true } : undefined);
      (item.changes || []).forEach((c, i) => {
        const output = c.kind?.move_path || c.path;
        const path = output && c.kind?.type !== 'delete' ? (cwd ? resolve(cwd, output) : output) : '';
        feed.diff(`${item.id}:${i}`, base(output), codexChangeDiff(c), { path, created: c.kind?.type === 'add' });
      });
    }
    return;
  }
  if (method === 'item/completed') {
    if (item.type === 'reasoning') return feed.part();
    // 다 받은 답 글: 시작·조각을 받은 메시지면 끝난 글(item.text)로 한 번 더 맞춥니다(조각으로 받은 글과 다를 수 있음).
    if (item.type === 'agentMessage' && feed.textAs && saidHas(feed, item.id) && typeof item.text === 'string') {
      saidDrop(feed, item.id);
      feed.textAs(item.id, codexReplyShown(item.text, { phase: item.phase }));
      return;
    }
    if (item.type === 'commandExecution') {
      const failed = (item.status === 'completed' && typeof item.exitCode === 'number' && item.exitCode !== 0) || item.status === 'failed';
      // 사람이 멈춘 뒤 신호로 끊긴 명령은 "멈춤"(실패로 세지 않음). 거절(declined)은 feed 가 "거절함"으로 바꿈.
      const status = failed ? (stopping?.() && KILLED(item.exitCode) ? 'stopped' : 'error') : item.status || 'done';
      return feed.toolDone(item.id, { status, output: item.aggregatedOutput ?? undefined, ...(typeof item.exitCode === 'number' ? { exit: item.exitCode } : {}), ms: Number(item.durationMs) || 0 });
    }
    if (item.type === 'mcpToolCall') {
      const content = item.result?.content;
      const out = item.error?.message || (Array.isArray(content) ? content.filter((x) => x?.type === 'text').map((x) => x.text).join('\n') : '');
      // MCP 결과의 이미지(화면 캡처 등: { type: 'image', data, mimeType })는 보관해 도구 칸에 그림으로 답니다.
      const images = (Array.isArray(content) ? content : []).filter((x) => x?.type === 'image' && typeof x.data === 'string').slice(0, 8).map((x) => keepImage(x.data, { persist: feed.persist !== false })).filter(Boolean);
      return feed.toolDone(item.id, { status: item.status || (item.error ? 'error' : 'done'), output: out, images, ms: Number(item.durationMs) || 0 });
    }
    if (item.type === 'webSearch') {
      // 찾은 결과(results, 모양이 정해지지 않은 JSON)에 제목·주소가 있으면 목록으로, 연 페이지(action.openPage)는 주소로 둡니다.
      const results = (Array.isArray(item.results) ? item.results : []).map((r) => ({ title: String(r?.title ?? r?.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 200), url: String(r?.url ?? r?.link ?? '') })).filter((r) => /^https?:\/\//i.test(r.url)).slice(0, 20);
      const url = item.action?.url;
      if (url) feed.toolInfo?.(item.id, { url });
      return feed.toolDone(item.id, { status: item.status || 'done', ...(results.length ? { output: results.map((r) => `- ${r.title ? `${r.title} ` : ''}${r.url}`).join('\n') } : {}) });
    }
    if (item.type === 'collabAgentToolCall') {
      if (item.tool !== 'wait' && firstChild(item)) feed.toolInfo(item.id, { thread: firstChild(item) }); // 시작 때 몰랐던 자식 대화 번호
      return feed.toolDone(item.id, { status: item.status || 'done' });
    }
    if (item.type === 'imageView') {
      feed.tool(item.id, { tool: 'image', label: tr('agents.look.viewImage'), target: base(item.path), group: 'imageView', input: String(item.path || '') });
      feed.toolInfo?.(item.id, { path: item.path });
      const pic = keepImageFile(String(item.path || ''), { persist: feed.persist !== false });
      return feed.toolDone(item.id, { status: 'done', images: pic ? [pic] : [] });
    }
    if (item.type === 'imageGeneration') {
      feed.tool(item.id, { tool: 'image', label: tr('agents.look.makeImage'), target: item.revisedPrompt || '', group: 'imageGen', input: String(item.revisedPrompt || '') });
      if (item.savedPath) feed.toolInfo?.(item.id, { path: item.savedPath });
      const pic = item.savedPath ? keepImageFile(String(item.savedPath), { persist: feed.persist !== false }) : null;
      return feed.toolDone(item.id, { status: item.failure || item.status === 'failed' ? 'error' : 'done', output: item.savedPath ? tr('agents.codex.savedAt', { path: item.savedPath }) : '', images: pic ? [pic] : [] });
    }
    if (item.type === 'fileChange') {
      const changes = item.changes?.length ? item.changes : fileChanges?.get(item.id) || [];
      for (const [i] of changes.entries()) feed.toolDone(item.id + ':' + i, { status: item.status || 'done' });
      if (onEditDone && item.status === 'completed') for (const path of editPaths(changes)) onEditDone(path);
    }
  }
}

/** 마지막 차례의 토큰(순수 함수, TokenUsageBreakdown). 비용은 Codex 가 알려 주지 않아 넣지 않습니다. */
export function codexTokens(b = {}) {
  const v = (k) => Number(b?.[k]) || 0;
  return { input: v('inputTokens'), output: v('outputTokens'), cacheRead: v('cachedInputTokens'), cacheWrite: v('cacheWriteInputTokens'), reasoning: v('reasoningOutputTokens') };
}

/**
 * 일하는 중에 보내기: 도는 turn 에 말을 이어 넣는 turn/steer 의 인자를 만듭니다(순수 함수).
 * expectedTurnId 는 지금 도는 turn 이고, 그 turn 이 이미 끝났으면 app-server 가 거절합니다(부른 쪽이 끝난 뒤 보내기로 돌림).
 */
/** /review 의 대상(순수 함수): 고른 대상(커밋하지 않은 변경·기준 브랜치·커밋)이 있으면 그것, 없으면 인자 글을 지시로, 그것도 없으면 커밋하지 않은 변경. */
export function reviewTargetOf(prompt, picked = null) {
  if (picked && ['uncommittedChanges', 'baseBranch', 'commit'].includes(picked.type)) return { ...picked };
  const text = String(prompt || '').trim();
  return text ? { type: 'custom', instructions: text } : { type: 'uncommittedChanges' };
}

// clientUserMessageId: 사람이 보낸 말마다 새로 정한 번호(turn/start·turn/steer 의 선택 칸, Codex app-server 가 그 말의 clientId 로 남김).
// Codex 앱처럼 clientId 가 있는 내 말은 예약 실행(heartbeat 봉투)으로 읽지 않아요(codexMarkup.mjs codexAutomationItem). 옛 app-server 는 모르는 칸을 무시해요.
export function codexSteerParams(threadId, turnId, text, clientUserMessageId = '') {
  return { threadId, expectedTurnId: turnId, input: [{ type: 'text', text: String(text), text_elements: [] }], ...(clientUserMessageId ? { clientUserMessageId } : {}) };
}

// 목표(#11)의 차례가 끝난 뒤 Codex 가 다음 차례를 이어 시작하는지 기다리는 시간
// 목표가 아직 진행 중(active)일 때만 기다립니다(목표를 이뤘거나 멈췄다는 goal/updated 가 오면 바로 끝냄). Codex 가 다음 차례를 시작하기까지
// 몇 초 걸리는 일이 있어 넉넉히 둡니다(짧으면 그 차례를 놓쳐 승인이 끝난 실행의 함수로 물어짐).
export const GOAL_NEXT_MS = 10000;
// 이 앱이 계획 모드로 돌린 스레드(멈춤·오류로 끝나 access 를 적지 못한 경우에도 다음 보통 차례에 default 를 다시 넘기게, 메모리만)
const plannedThreads = new Set();

/**
 * 목표 읽기·지우기·정하기(#11, thread/goal/get·clear·set). 정하기는 Codex 가 바로 차례를 시작하므로 화면에서는 실행(op 'goal')으로 부르고,
 * 이 함수의 set 은 시험·정리용입니다. → { objective, status } 또는 null
 */
export async function codexGoal(threadId, { action = 'get', objective = '' } = {}) {
  if (!threadId) return null;
  // 읽기는 app-server 가 이미 떠 있을 때만(목표 줄을 맞추려고 Codex 를 새로 띄우지 않음). 지우기·정하기는 띄워서라도 합니다.
  const owner = hosts.forThread(threadId);
  if (action === 'get' && !owner.server?.proc) return undefined; // 모름(부른 쪽은 목표 줄을 건드리지 않음)
  const s = action === 'get' ? owner.server : await getServer(null, owner);
  const shape = (g) => (g && typeof g.objective === 'string' ? { objective: g.objective.slice(0, 4000), status: String(g.status || '') } : null);
  if (action === 'clear') { await s.request('thread/goal/clear', { threadId: String(threadId) }, info()); return null; }
  if (action === 'set') return shape((await s.request('thread/goal/set', { threadId: String(threadId), objective: String(objective).slice(0, 4000), origin: 'user', status: 'active' }, info()))?.goal);
  try {
    return shape((await s.request('thread/goal/get', { threadId: String(threadId) }, { ...info(), touch: false }))?.goal);
  } catch (e) {
    if (/not found|not loaded|unknown thread/i.test(String(e?.message))) return null;
    throw e;
  }
}

// 계획 승인 카드의 "승인한 뒤" 선택지(Codex): 고르기 전 승인 방식 그대로 · 자동(작업 폴더 안은 묻지 않고 고침)
export const codexPlanChoices = () => [['plan-default', tr('agents.codex.planNow'), tr('agents.codex.planNowDesc')], ['plan-acceptEdits', tr('agents.codex.planAuto'), tr('agents.codex.planAutoDesc')]];
// 계획 승인 카드를 닫은 까닭(AbortSignal reason): 카드가 떠 있는 동안 보낸 말을 계획에 고칠 점으로 받음. 메인은 이 까닭이면 멈춤이 아니라 [계속 계획]으로 적어요(main.mjs waitForApproval).
export const PLAN_FEEDBACK = 'plan-feedback';
// 승인 카드가 닫힌 까닭 → 메인 waitForApproval 의 how: 계획에 고칠 점으로 닫은 것은 [계속 계획](feedback, 칸은 거절 'deny'), 그 밖은 멈춤(abort, 칸은 'stopped')
export const approvalAbortHow = (signal) => (signal?.reason === PLAN_FEEDBACK ? 'feedback' : 'abort');
// 계획을 승인한 뒤 보통 모드로 보내는 말(Codex 앱의 "이 계획대로 구현"과 같은 뜻)
export const CODEX_PLAN_GO = '담당자가 위 계획을 승인했습니다. 계획대로 진행해 주세요.'; // hangul-ok: AI-facing text the model reads

/** 방 하나의 Codex 스레드에서 한 번 작업을 시킵니다. */
/** threadAccess: 이어 갈 스레드를 만들거나 마지막으로 이어 갈 때 쓴 승인 방식(방 상태에 저장된 값, 모르면 undefined). noRecord: 기록을 남기지 않는 일회용 스레드로만. */
// onElicit: MCP 서버의 입력 폼(#19)을 화면에 묻는 함수(내 비공개 대화에서만). 없으면 칸이 있는 입력 요청은 거절합니다.
async function runCodexOnce({ mode = 'chat', channelChat = false, cwd, prompt, sessionFallbackPrompt = '', system, threadId, threadAccess, model, aiOptions, askApproval: approve, askUser, onEdit, onEditDone, onElicit = null, readDirs = [], images = [], skills = [], onProgress, onPart, onSteer, onSession, onTurnStarted, signal, work = false, fresh = false, noRecord = false, foreign = false, op = '', reviewTarget = null, onContextCompacted = null, mine = false, botRun = false, botForced = false, ownerMcp = null, askMcp = null }, s) {
  // op: 앱 명령으로 부른 Codex 기능(내 비공개 대화에서만). compact: thread/compact/start, review: review/start(아직 커밋하지 않은 변경, 인자가 있으면 그 지시로),
  // goal: thread/goal/set(#11, 목표를 정하면 Codex 가 그 목표로 차례를 스스로 시작함, 빈 CODEX_HOME 실측), 그 밖은 보통 요청.
  const special = mode === 'chat' && (op === 'compact' || op === 'review' || op === 'goal') ? op : '';
  if (special === 'goal' && !String(prompt || '').trim()) throw new CodexError(tr('agents.codex.goalNeeded'), 'codex_op');
  if (special === 'compact' && !threadId) throw new CodexError(tr('agents.codex.nothingToCompact'), 'codex_op');
  // 승인 카드는 이 실행이 멈추면 닫혀요. 카드마다 따로 닫을 까닭이 있으면(계획 카드의 고칠 점, PLAN_FEEDBACK) 둘 중 먼저 온 것으로 닫혀요(까닭도 그대로).
  const askApproval = req => signal?.aborted ? 'deny' : approve({ ...req, signal: req.signal && req.signal !== signal ? (signal ? AbortSignal.any([signal, req.signal]) : req.signal) : signal });
  const isolated = mode === 'question' || mode === 'summary';
  // 내 대화에서는 MCP 도구가 담당자의 Codex 설정(도구별 승인 방식)을 그대로 따릅니다.
  // 질문 조사·요약에서는 설정에 있는 MCP 서버·플러그인을 이 스레드에서 끕니다.
  // readDirs: 이번 작업에서만 읽기를 더 허용하는 폴더(질문의 첨부를 내려받아 둔 앱 전용 임시 폴더 하나)
  // Dev-only sim isolation (simHooks.mjs): read and turn the extras off in every mode.
  const testIso = testIsolation();
  const extras = isolated || testIso ? await installedExtras(s, signal) : {};
  // 내 비공개 대화·흐름 작업: 내 Codex 설정의 샌드박스·승인 방식·자동 검토(고른 승인 방식이 없을 때 그대로 다시 넘기고, 자동 검토는 늘 따름)
  // 기준 문서 조사(mine)도 고른 승인 방식이 없을 때 내 설정의 승인 방식·자동 검토를 따르므로 읽습니다.
  const brief = mode === 'question-own' && mine === true;
  // Under the sim isolation hook the person's config is never read (followedCodexAccess → CODEX_SIM_ACCESS).
  const own = mode === 'chat' || brief ? await followedCodexAccess(s, signal) : {};
  // 홈 대화는 스레드 고유 지침을 Codex에 맡깁니다. 첨부 안내는 사용자 메시지와 분리해 이 차례에만 전합니다.
  const personal = mode === 'chat' && foreign;
  let threadSystem = personal ? undefined : system;
  let turnContext;
  if (personal && readDirs.length && system) {
    if (s.turnContext) turnContext = { 'ohabout.attachments': { kind: 'application', value: system } };
    else threadSystem = await projectInstructions(s, cwd, system, signal);
  }
  // Sim isolation (testIso): do not merge the person's config developer_instructions (the explicit instructions replace them).
  if (!personal && channelChat && mode === 'chat' && !work && system && !testIso) {
    threadSystem = await projectInstructions(s, cwd, system, signal);
  }
  const threadOptions = codexThreadOptions({ mode, cwd, system: threadSystem, model, readDirs, extras, aiOptions, work, own, noRecord, mine: brief, botRun, ownerMcp: botRun ? ownerMcp : null, askMcp, testIsolate: testIso });
  const scope = { work, cwd, approval: aiOptions?.approval || '', own, mine: brief, readWork: work === true && workReadOnly(aiOptions?.approval, own) };
  const fileChanges = new Map(); // itemId -> 바꿀 파일과 diff (승인 창에 보여 주려고 보관)
  const blocked = []; // 거절한 요청(질문 조사). 있으면 답을 올리기 전에 담당자가 확인합니다.
  let feed = null; // 진행 조각(내 AI 창에만 보임)
  let usage = null; // 대화의 크기: { used, window } (토큰)

  const ask = async (method, params) => {
    const d = describeApproval(method, params, fileChanges);
    // "다시 묻지 않기"는 고른 저장 위치가 없습니다(Codex 가 정함). 승인 카드가 선택지를 보이려면 onRule 이 있어야 해서 빈 함수를 넘깁니다.
    return d ? askApproval({ ai: 'codex', ...d, ...(d.rule ? { onRule: () => {} } : {}) }) : 'deny';
  };
  const ownedThreads = new Set(threadId ? [threadId] : []);
  s.onServerRequest = async (method, params) => {
    const source = params.threadId || params.conversationId;
    if (signal.aborted || (source ? !ownedThreads.has(source) : s.exitWaiters.size > 1)) {
      throw new Error('현재 Codex 차례의 요청을 확인할 수 없어요.'); // hangul-ok: protocol error replied to the agent process, not shown
    }
    if (isolated) {
      // 격리된 조사·요약: 권한을 더 달라는 요청은 담당자에게 묻지 않고 모두 거절합니다.
      blocked.push({ tool: method });
      if (method === 'item/permissions/requestApproval') return { permissions: {}, scope: 'turn' };
      if (method === 'mcpServer/elicitation/request') return { action: 'decline' };
      if (method === 'execCommandApproval' || method === 'applyPatchApproval') return { decision: 'denied' };
      if (['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'].includes(method)) return { decision: 'decline' };
      throw new Error(`질문 조사에서는 처리하지 않는 요청입니다: ${method}`); // hangul-ok: protocol error replied to the agent process, not shown
    }
    // 내 AI 가 되묻는 선택지: 고른 답을 그대로 돌려줍니다. 비밀값을 묻는 질문에는 답하지 않습니다.
    if (method === 'item/tool/requestUserInput') {
      const questions = (params.questions || []).filter((q) => !q.isSecret);
      const shown = questions.map((q) => ({ id: q.id, header: q.header, question: q.question, options: q.options || [] }));
      // 대화에는 질문 카드로 남깁니다(답하는 동안은 승인 줄의 선택 카드, 끝나면 고른 답).
      const card = askUser && shown.length ? feed?.question(`ask:${params.itemId || params.callId || shown[0].id}`, { questions: shown }) : '';
      const picked = askUser && questions.length ? await askUser(shown, signal) : null;
      if (card) feed.toolDone(card, { status: signal?.aborted ? 'stopped' : picked ? 'done' : 'denied', answers: picked });
      return { answers: Object.fromEntries(Object.entries(picked || {}).map(([id, text]) => [id, { answers: [String(text)] }])) };
    }
    // 기준 문서 조사: 조사만 하므로 파일 수정은 묻지 않고 거절합니다(Claude 쪽과 같게).
    if (brief && (method === 'item/fileChange/requestApproval' || method === 'applyPatchApproval')) {
      blocked.push({ tool: method });
      return method === 'applyPatchApproval' ? { decision: 'denied' } : { decision: 'decline' };
    }
    if (['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'].includes(method)) {
      const answer = await ask(method, params);
      // "다시 묻지 않기"(명령): Codex 가 제안한 실행 정책을 그대로 돌려줘 Codex 가 자기 규칙에 저장합니다(내 비공개 대화에서만).
      if (answer === 'rule' && mode === 'chat' && method === 'item/commandExecution/requestApproval') return { decision: codexRuleDecision(params) };
      // "이 방에서 계속 허용"은 명령에만 Codex 자체 승인 기록에 맡깁니다(같은 명령만 다시 묻지 않음).
      // 파일 수정은 같은 파일의 다른 내용까지 통과할 수 있어 매번 묻고, 질문 조사에서는 계속 허용을 받지 않습니다.
      if (answer === 'room' && mode === 'chat' && method === 'item/commandExecution/requestApproval') return { decision: 'acceptForSession' };
      return { decision: answer === 'once' || answer === 'room' || answer === 'rule' ? 'accept' : 'decline' };
    }
    if (method === 'item/permissions/requestApproval') {
      // 허용하면 요청받은 권한을 이번 작업 동안만 줍니다. 거절은 빈 권한입니다.
      const answer = await ask(method, params);
      return answer === 'deny' ? { permissions: {}, scope: 'turn' } : { permissions: params.permissions || {}, scope: 'turn' };
    }
    if (method === 'mcpServer/elicitation/request') {
      // 주소를 여는 요청(url)·기기 확인 같은 폼이 아닌 요청은 거절합니다(화면에서 다룰 수 없음).
      if (params.mode && params.mode !== 'form') return { action: 'decline' };
      // 값을 채워야 하는 입력 요청(폼)은 화면의 작은 폼으로 묻고(#19), 단순 확인만 승인 카드로 묻습니다. 폼을 물을 수 없으면 거절합니다.
      const fields = Object.keys(params.requestedSchema?.properties || {});
      if (fields.length) {
        if (!onElicit || mode !== 'chat' || params.mode !== 'form') return { action: 'decline' };
        const r = await onElicit({ serverName: params.serverName, message: params.message, mode: 'form', requestedSchema: params.requestedSchema }, { signal });
        return r?.action === 'accept' ? { action: 'accept', content: r.content || {} } : { action: 'decline' };
      }
      return mcpToolAnswer(await ask(method, params), params);
    }
    if (method === 'execCommandApproval' || method === 'applyPatchApproval') {
      const answer = await ask(method, params);
      return { decision: answer === 'deny' ? 'denied' : 'approved' };
    }
    // 모르는 요청(사용자에게 묻는 질문 등)은 대신 답하지 않고 거절합니다.
    throw new Error(`${BRAND_NAME} 앱이 처리하지 않는 요청입니다: ${method}`); // hangul-ok: protocol error replied to the agent process, not shown
  };

  // 질문 조사·할 일 제안·요약은 이어 가지 않는 일회용 스레드에서만 합니다. 내 대화·흐름 작업은 방의 세션을 이어 갑니다.
  let tid = mode === 'chat' && !noRecord ? threadId : null; // 기록을 남기지 않는 실행은 방의 세션을 잇지 않음
  let restarted = false; // 새로 시작한 까닭: 'missing'(이어 가려던 세션이 없음) · 'access'(승인 방식이 바뀌었는데 넘길 값이 없음). 화면에 알림
  let opened = null; // 이어 가거나 시작한 응답(실제 범위)
  let narrowed = false; // 다른 앱의 넓은 범위(전체 접근·묻지 않음)를 읽기 전용으로 좁혀 이어 갔는지
  let narrowOptions = null;
  // 이어 갈 때 넘길 승인 값이 분명한지: 승인 방식(approvalPolicy)과, 앱의 프로필로 범위를 정하지 않는 방식이면 샌드박스까지.
  // 내 설정 따르기인데 내 설정에 그 값이 없으면 넘길 것이 없고, 이어 가기는 그 스레드에 남은 값(예: 전에 고른 전체 접근)을 그대로 씁니다(실측).
  const access = mode === 'chat' ? (aiOptions?.approval || '') : null; // 고른 승인 방식(''=내 Codex 설정 따르기)
  const want = chatAccess(access || '', own);
  const appProfile = work === true;
  const expressible = !!want.approvalPolicy && (appProfile || !!want.sandbox);
  // 넘길 값이 없으면 이어 가기는 그 세션에 남은 범위를 그대로 씁니다. 남은 범위가 지금 방식과 다를 수 있으면 새 세션으로 시작합니다(accessChange).
  // foreign: 홈에서 이어 가는, 다른 앱(Codex CLI·앱)에서 만든 세션. ohabout 이 넘긴 승인 값을 적어 둔 적이 없으면(threadAccess 없음)
  // 새 세션으로 갈라지지 않고 그 세션을 그대로 이어 갑니다(Codex 에서 직접 이어 열 때와 같음). 한 번 이어 간 뒤에는 그때 넘긴 값과 견줍니다.
  const keep = foreign === true && (threadAccess === undefined || threadAccess === null);
  const why = tid && !expressible && !keep ? accessChange(threadAccess, access, want) : '';
  if (why) {
    tid = null;
    restarted = why;
  }
  if (tid) {
    const resume = () => s.request('thread/resume', { threadId: tid, ...threadOptions }, { signal, stuck: true });
    try {
      opened = await resume();
    } catch (e) {
      // 세션이 없을 때만 새로 시작합니다. 멈춤·시간 초과·그 밖의 오류는 조용히 새 세션으로 갈라지지 않게 그대로 오류로 냅니다.
      if (!threadMissing(e)) throw e;
      tid = null;
      restarted = 'missing';
    }
    if (tid) {
      let problem = threadScopeProblem(mode, opened, scope);
      if (problem) {
        // 이미 떠 있던 스레드는 이어 가기의 새 설정을 받지 않아, 한 번 내려놓고(unsubscribe) 다시 이어 갑니다(내려놓은 뒤에는 새 값이 적용됨, 실측).
        await s.request('thread/unsubscribe', { threadId: tid }, { signal, timeout: CODEX_TIMEOUTS.infoMs }).catch((e) => { if (e?.code === 'aborted') throw e; });
        opened = await resume();
        problem = threadScopeProblem(mode, opened, scope);
      }
      // 그래도 범위가 맞지 않으면 새 세션으로 몰래 넘어가지 않고 알립니다(사용자가 '새 세션으로 시작'을 고를 수 있음).
      if (problem) throw ownError(tr('agents.codex.resumeFailed', { problem }), { code: 'resume_failed', problem });
      // 홈에서 다른 앱의 세션을 넘길 값 없이 이어 갔는데(내 설정 따르기 + 내 설정에 값 없음) 그 세션이 전체 접근·묻지 않음으로 남아 있으면,
      // 사용자가 ohabout 에서 '전체 접근'을 고르지 않았으므로(그 방식은 메인 프로세스의 확인 창을 거침) 그대로 잇지 않습니다.
      // 내려놓은 뒤 읽기 전용(앱의 읽기 프로필)·매번 묻기로 다시 이어 가고, 그래도 넓으면 일을 시키지 않습니다.
      if (foreign === true && !expressible && access !== 'full-access' && wideScope(opened)) {
        await s.request('thread/unsubscribe', { threadId: tid }, { signal, timeout: CODEX_TIMEOUTS.infoMs }).catch((e) => { if (e?.code === 'aborted') throw e; });
        narrowOptions = codexThreadOptions({ mode, cwd, system: threadSystem, model, readDirs, extras, aiOptions: { ...(aiOptions || {}), approval: 'read-only' }, work, own, noRecord, testIsolate: testIso });
        opened = await s.request('thread/resume', { threadId: tid, ...narrowOptions }, { signal, stuck: true });
        if (wideScope(opened) || threadScopeProblem(mode, opened, { ...scope, approval: 'read-only' })) throw ownError(tr('agents.codex.wideResume'));
        narrowed = true;
      }
    }
  }
  if (!tid) {
    // 새 세션으로 시작을 눌렀으면 Codex 에도 그렇게 알립니다(sessionStartSource: clear). 그 칸을 받지 않는 판이면 빼고 한 번 다시 합니다.
    const start = (extra) => s.request('thread/start', { ...threadOptions, ...extra }, { signal, stuck: true });
    let started;
    try {
      started = await start(fresh ? { sessionStartSource: 'clear' } : {});
    } catch (e) {
      if (!fresh || !/sessionStartSource|unknown field|invalid (params|request)/i.test(String(e?.message))) throw e;
      started = await start({});
    }
    opened = started;
    // 담당자의 Codex 설정이 무엇이든 앱이 정한 범위(읽기 범위·쓰기는 흐름 작업의 작업 폴더만·네트워크 없음)로 열렸는지 확인하고, 아니면 시작하지 않습니다.
    // 새로 시작할 때는 내 설정 따르기의 값과 견주지 않습니다(관리 설정 등으로 Codex 가 다르게 정했으면 그대로 씀). 고른 프리셋은 견줍니다.
    // 기준 문서 조사는 내 설정에서 읽어 넘긴 승인 방식·자동 검토가 그대로 열렸는지 봅니다(그 값으로 승인 방식을 정했으므로).
    const problem = threadScopeProblem(mode, started, { ...scope, own: brief ? own : null });
    if (problem) throw ownError(tr('agents.codex.startFailed', { problem }));
    tid = started.thread.id;
  }
  // 강제 승인을 지키는 서비스 봇 실행(botForced, serviceBots/execute.mjs): 앱은 '자동'(네트워크 없음) 샌드박스로 열어 밖으로 나가는 명령이 승인 요청으로 오게 해요.
  // 관리 설정 등으로 네트워크가 열린 채 시작되면 바깥 쓰기를 실행 전에 볼 수 없으므로 일을 시키지 않고 주인에게 알려요(재검토 N2, 위 sbNetwork 와 같은 기준).
  if (botRun && botForced && opened?.sandbox?.networkAccess === true) throw ownError(tr('bots.fail.codex_network'), { code: 'codex_network' });
  // 안전 실행인데 MCP 서버가 붙어 있으면(끄지 못했으면) 여기서 멈춥니다.
  if (isolated || testIso) {
    const live = await assertOnlyMcp(s, tid, signal, [...(askMcp && mode === 'summary' ? ['ohabout'] : []), ...(testIso && mode !== 'summary' && mode !== 'question' ? Object.keys(testIso.mcpServers || {}) : [])]);
    if (askMcp && mode === 'summary' && !live.includes('ohabout')) throw new CodexError(tr('agents.codex.noMcp'), 'nomcp');
  }
  // 쓰는 스레드 번호를 일을 시키기 전에 알립니다(부른 쪽이 '사용 중'으로 두게).
  ownedThreads.clear();
  ownedThreads.add(tid);
  if (mode === 'chat' && !noRecord) { try { onSession?.(tid); } catch {} }

  // 아래 Promise 안에서는 resolve 가 Promise 의 것이므로, 경로를 만드는 함수는 여기서 따로 둡니다.
  const abs = (p) => resolve(cwd, String(p));
  let turnId = null;
  let firstTurn = null; // 이 실행의 첫 차례(내 말)의 번호: 되감기에 씀
  const firstStarted = Promise.withResolvers();
  const rememberFirstTurn = (id) => {
    if (!id || firstTurn) return;
    firstTurn = id;
    firstStarted.resolve(id);
    if (mode === 'chat' && !noRecord && !special) {
      try { onTurnStarted?.({ threadId: tid, turnId: id }); } catch {}
    }
  };
  let turnOver = false; // turn 이 끝났거나 멈췄으면 더 끼워 넣지 않습니다.
  // 계획 승인 카드를 기다리는 동안({ ctrl, feedback }): 도는 turn 이 없어 turn/steer 가 받지 않아요("no active turn to steer").
  // 그때 보낸 말은 계획에 고칠 점으로 받아, 카드를 [계속 계획]으로 닫고 그 말로 계획 차례를 다시 돌려요(Codex 앱에서 계획 아래 입력칸에 쓰면 계획을 고쳐 다시 내는 것과 같음).
  let planAsk = null;
  // 시작 확인 전에 들어온 후속 입력도 같은 턴 번호가 도착하면 이어 넣습니다. 종료되거나 다른 턴으로 바뀌면 원래 큐가 처리합니다.
  const steer = mode === 'chat' && onSteer && !special ? async (text) => {
    if (turnOver || signal?.aborted) return false;
    if (planAsk) {
      if (planAsk.feedback !== null) return false; // 고칠 점은 한 번에 하나(다음 말은 다시 낸 계획에)
      planAsk.feedback = String(text);
      // 받았다고 답하는 것은 그 말로 계획 차례를 실제로 다시 돌릴 때(sent(true))예요. 그 사이 멈추면 false 라 그 말은 대기열로 가요(기록에 "진행 중에 보냄"만 남고 사라지지 않게).
      const sent = new Promise((resolve) => { planAsk.sent = resolve; });
      planAsk.ctrl.abort(PLAN_FEEDBACK);
      return sent;
    }
    const target = turnId || await firstStarted.promise;
    if (!target || target !== turnId || turnOver || signal?.aborted) return false;
    try {
      await s.request('turn/steer', codexSteerParams(tid, target, text, randomUUID()), { timeout: CODEX_TIMEOUTS.infoMs });
      return true;
    } catch {
      return false;
    }
  } : null;
  if (steer) onSteer({ send: steer });
  // 계획 모드(#9, 실험 API turn/start.collaborationMode): 고른 승인 방식 단추가 계획 모드면 plan 으로 돌리고, 계획(plan 항목)이 오면
  // Claude 의 계획 승인 카드와 같은 카드로 묻습니다. 승인하면 이어서 보통 모드로 "계획대로 진행" 차례를 돌립니다(Codex 앱의 "이 계획대로 구현").
  // 이 스레드를 ohabout 이 계획 모드로 둔 적이 있으면(threadAccess.collab) 보통 차례에 default 를 다시 넘겨 계획 모드가 남지 않게 합니다.
  const planMode = mode === 'chat' && !special && !work && aiOptions?.collab === 'plan' && !!s.experimental;
  const collabModel = model || opened?.model || '';
  const collabFor = (kind) => (collabModel ? { collaborationMode: { mode: kind, settings: { model: collabModel, reasoning_effort: aiOptions?.effort || null, developer_instructions: null } } } : {});
  const wasPlanned = mode === 'chat' && !special && !!s.experimental && ((threadAccess && typeof threadAccess === 'object' && threadAccess.collab === 'plan') || plannedThreads.has(tid));
  // 남의 글이 실리는 실행(내 대화가 아니거나 기록 없는 대화·흐름 작업)의 도구 결과는 디스크에 보관하지 않아요(aiStore.mjs).
  feed = liveFeed(onPart, { persist: mode === 'chat' && !noRecord && !work });
  let planText = '';
  let planned = false; // 계획 모드로 돌렸는지(다음 실행이 보통 모드를 다시 넘기게 access 에 적음)
  let nextApproval = null; // 계획을 승인하며 고른 다음 승인 방식(''=고르기 전 그대로, 'auto')
  let goalNow = null; // 목표(#11): 정한 뒤 Codex 가 알려 준 목표
  let goalSeen = special === 'goal'; // 이 실행에서 목표가 바뀌었는지(부른 쪽이 목표 줄을 고침)
  const runTurn = (turnInput, extra = {}) => new Promise((resolve, reject) => {
    let text = '';
    let finalError = '';
    let goalTimer = null;
    let reviewTid = null; // 검토가 따로 연 스레드(inline 이면 같은 스레드)
    turnId = null; // 계획과 구현이 연달아 실행되어도 이전 차례를 중단하지 않습니다.
    let finished = false;
    let interruptSent = false;
    const interrupt = () => {
      if (finished || !signal?.aborted || !turnId || interruptSent) return;
      interruptSent = true;
      s.request('turn/interrupt', { threadId: reviewTid || tid, turnId }, { timeout: 10000 }).catch(() => {});
    };
    const cleanup = () => {
      finished = true;
      clearTimeout(goalTimer);
      s.listeners.delete(listener);
      s.exitWaiters.delete(onExit);
      signal?.removeEventListener('abort', interrupt);
    };
    const children = new Map(); // 협업 에이전트(보조 AI)가 연 스레드 → 그 보조 AI 칸 id
    const listener = (method, params) => {
      // 보조 AI 스레드의 알림: 그 칸 아래에 묶고(답 글·끝남 판정에는 쓰지 않음), 내 스레드의 일로 보지 않습니다.
      if (params.threadId && children.has(params.threadId)) {
        if (method !== 'turn/completed' && method !== 'turn/started') showCodexEvent(subFeed(feed, children.get(params.threadId)), method, params, { stopping: () => stoppedBy(signal) });
        return;
      }
      if (params.threadId && params.threadId !== tid && params.threadId !== reviewTid) return;
      if (method === 'turn/started' && params.threadId === tid) rememberFirstTurn(params.turn?.id);
      if (signal?.aborted) {
        if (method === 'turn/started') { turnId = params.turn?.id || turnId; interrupt(); }
        if (method === 'turn/completed' && turnId && params.turn?.id === turnId) { cleanup(); reject(stopped()); }
        return;
      }
      if (method === 'error' && params.willRetry === false && (!params.turnId || !turnId || params.turnId === turnId)) {
        finalError = params.error?.message || '';
      }
      const it = params.item;
      if (it?.type === 'collabAgentToolCall' && Array.isArray(it.receiverThreadIds)) {
        for (const child of it.receiverThreadIds) if (typeof child === 'string' && child !== tid && !children.has(child)) {
          children.set(child, it.id);
          ownedThreads.add(child);
        }
      }
      // 최신 Codex는 에이전트 시작과 종료를 상위 스레드의 subAgentActivity로 알립니다.
      if (params.threadId && it?.type === 'subAgentActivity' && typeof it.agentThreadId === 'string' && it.agentThreadId && it.agentThreadId !== tid && it.agentThreadId !== reviewTid) {
        const child = it.agentThreadId;
        if (method === 'item/started' && it.kind === 'started' && !children.has(child)) {
          const id = `agent:${child}`;
          children.set(child, id);
          ownedThreads.add(child);
          feed.tool(id, { tool: 'agent', label: tr('agents.look.subAgent'), target: it.agentPath, group: 'agent', thread: child });
        } else if (method === 'item/completed' && (it.kind === 'completed' || it.kind === 'interrupted')) {
          feed.toolDone(children.get(child), { status: it.kind === 'completed' ? 'done' : 'stopped' });
        }
      }
      // 압축 완료는 일반 대화에서도 발생하므로 해당 스레드 실행에만 알립니다.
      const didCompact = params.threadId === tid && (method === 'thread/compacted' || (method === 'item/completed' && it?.type === 'contextCompaction'));
      if (didCompact) {
        try { onContextCompacted?.({ threadId: tid, turnId: params.turnId || turnId, trigger: params.trigger || 'auto' }); } catch {}
      }
      // 압축 명령은 완료 이벤트에서 실행을 끝냅니다.
      if (special === 'compact' && didCompact) {
        cleanup();
        return resolve(text || tr('agents.codex.compactDone'));
      }
      // 검토 결과: 검토를 마치며(exitedReviewMode) 돌려준 글을 답으로 씁니다.
      if (method === 'item/completed' && params.item?.type === 'exitedReviewMode' && typeof params.item.review === 'string' && params.item.review.trim()) text = params.item.review;
      // 계획 모드의 계획(실험 API): 끝난 plan 항목이 기준(조각을 이은 글은 다를 수 있음)
      if (method === 'item/plan/delta') sayProgress(onProgress, 'agents.progress.writingPlan');
      if (method === 'item/completed' && params.item?.type === 'plan') sayText(onProgress, ''); // 다 썼으면 진행 줄의 "계획을 쓰는 중"을 지워요
      if (method === 'item/completed' && params.item?.type === 'plan' && typeof params.item.text === 'string' && params.item.text.trim()) planText = params.item.text;
      if (method === 'turn/started') { turnId = params.turn?.id || turnId; clearTimeout(goalTimer); }
      if (method === 'thread/goal/updated' && params.goal) { goalNow = params.goal; goalSeen = true; }
      if (method === 'thread/goal/cleared') { goalNow = null; goalSeen = true; }
      // 경고·모델 바뀜·재시도·대화 줄이기: 진행 줄이나 대화 안 한 줄로(statusLine.mjs)
      const said = codexStatus(method, params);
      if (said && typeof said.progress === 'string' && (said.progress || mode === 'chat')) { if (said.progressKey) sayProgress(onProgress, said.progressKey, said.progressParams); else sayText(onProgress, said.progress); }
      // 설정 파일 경고는 앱을 켜 둔 동안 같은 글을 한 번만(대화마다 같은 경고가 쌓이지 않게)
      if (said?.notice && mode === 'chat' && !(said.notice.config && SHOWN_CONFIG_NOTES.has(said.notice.text))) {
        if (said.notice.config) SHOWN_CONFIG_NOTES.add(said.notice.text);
        feed.notice(said.notice.text, said.notice.tone);
      }
      showCodexEvent(feed, method, params, {
        cwd, onProgress, stopping: () => stoppedBy(signal),
        onEdit: onEdit && ((path, options) => { try { onEdit(abs(path), options); } catch {} }),
        onEditDone: onEditDone && (path => { try { onEditDone(abs(path)); } catch {} }),
        fileChanges,
      });
      if (method === 'thread/tokenUsage/updated') {
        const t = params.tokenUsage || {};
        if (t.last?.totalTokens && t.modelContextWindow) usage = { used: t.last.totalTokens, window: t.modelContextWindow, ...codexTokens(t.last) };
      }
      if (method === 'item/completed' && params.item?.type === 'agentMessage' && params.item.text) text = codexReplyShown(params.item.text, { phase: params.item.phase }) || text;
      // 목표의 차례가 끝나도 Codex 가 다음 차례를 이어 시작할 수 있어 잠깐 기다립니다(그 사이 turn/started 가 오면 계속 받음).
      if (method === 'turn/completed' && special === 'goal' && params.turn?.status === 'completed' && goalNow?.status === 'active') {
        clearTimeout(goalTimer);
        goalTimer = setTimeout(() => { cleanup(); resolve(text || tr('agents.codex.goalSet')); }, GOAL_NEXT_MS);
        return;
      }
      if (method === 'turn/completed') {
        cleanup();
        const status = params.turn?.status;
        if (status === 'completed') resolve(text || (special === 'compact' ? tr('agents.codex.compactDone') : special === 'review' ? tr('agents.codex.reviewDone') : text));
        else {
          const why = maskSecrets(String(params.turn?.error?.message || finalError)).slice(0, 2000);
          const error = new CodexError(tr('agents.codex.unfinished', { status: status || tr('agents.codex.unknown') }), 'codex_turn', [why, s.stderrTail()].filter(Boolean).join('\n'));
          error.providerMessage = why;
          // 실패 이유 코드(TurnError.codexErrorInfo: usageLimitExceeded·rateLimitExceeded·…SpendLimitExceeded 등): 글이 아니라 이것으로 한도를 알아봐요(aiError.mjs).
          const info = params.turn?.error?.codexErrorInfo ?? params.turn?.error?.codex_error_info;
          if (info !== undefined && info !== null) error.codexErrorInfo = typeof info === 'string' ? info.slice(0, 80) : info && typeof info === 'object' ? { [String(Object.keys(info)[0] || '').slice(0, 80)]: true } : undefined;
          if (codexLimitKind(error.codexErrorInfo)) error.limit = { resetAt: codexResetAt(s.rateLimits), kind: codexLimitKind(error.codexErrorInfo) };
          reject(error);
        }
      }
    };
    // app-server 가 끝나거나 내려지면(멈춰서 내림 포함) turn/completed 가 오지 않으므로 여기서 끝냅니다.
    const onExit = e => { cleanup(); reject(e); };
    if (signal?.aborted) { reject(stopped()); return; }
    s.exitWaiters.add(onExit);
    s.listeners.add(listener);
    signal?.addEventListener('abort', interrupt, { once: true });
    // 사람이 보낸 말(내 대화, 흐름 작업·봇 실행이 아님)의 차례에는 새 clientUserMessageId 를 붙여요(codexSteerParams 주석). 내부 도우미 요청에는 붙이지 않아요.
    const userTurn = mode === 'chat' && !work && !botRun;
    // 승인 방식을 정해 넘긴 스레드는 일을 시킬 때마다 다시 못 박습니다(격리·질문 조사는 앱이 정한 것, 내 대화·흐름 작업은 고른 승인 방식이나 내 설정).
    const pinFrom = narrowOptions || threadOptions; // 좁혀 이어 갔으면 그 값을 턴마다 다시 못 박음
    const pin = pinFrom.approvalPolicy ? { approvalPolicy: pinFrom.approvalPolicy, ...(pinFrom.approvalsReviewer ? { approvalsReviewer: pinFrom.approvalsReviewer } : {}) } : {};
    // 목표: 정하면 Codex 가 차례를 스스로 시작합니다. 그 차례를 이 실행이 받아 보이고, 끝난 뒤 이어지는 차례가 없으면 끝냅니다(아래 goalWait).
    const begin = special === 'goal' ? s.request('thread/goal/set', { threadId: tid, objective: String(prompt).trim().slice(0, 4000), origin: 'user', status: 'active' }, { stuck: true }).then((r) => { goalNow = r?.goal || null; sayProgress(onProgress, 'agents.progress.startGoal'); return r; })
      : special === 'compact' ? s.request('thread/compact/start', { threadId: tid }, { stuck: true })
      : special === 'review' ? s.request('review/start', { threadId: tid, target: reviewTargetOf(prompt, reviewTarget), delivery: 'inline' }, { stuck: true })
      : s.request('turn/start', { threadId: tid, input: turnInput, ...pin, ...extra, ...(userTurn ? { clientUserMessageId: randomUUID() } : {}) }, { stuck: true });
    if (special === 'compact') sayProgress(onProgress, 'agents.progress.compacting');
    if (special === 'review') sayProgress(onProgress, 'agents.progress.reviewing');
    begin.then((r) => {
      if (finished) return;
      // 목표를 정했는데 Codex 가 차례를 시작하지 않으면(멈춘 목표 등) 기다리지 않고 끝냅니다.
      if (special === 'goal' && !turnId) goalTimer = setTimeout(() => { cleanup(); resolve(text || tr('agents.codex.goalSet')); }, GOAL_NEXT_MS * 2);
      turnId = r?.turn?.id || turnId;
      rememberFirstTurn(r?.turn?.id);
      if (r?.reviewThreadId) {
        reviewTid = r.reviewThreadId;
        ownedThreads.add(reviewTid);
      }
      interrupt();
    }).catch((e) => {
      cleanup();
      reject(e);
    });
  });
  let result;
  try {
    // 첨부 이미지는 글과 함께 이미지 입력으로 넘겨, 모델이 내용을 바로 볼 수 있게 합니다.
    const first = planMode ? collabFor('plan') : wasPlanned ? collabFor('default') : {};
    if (planMode && !first.collaborationMode) feed.notice(tr('agents.codex.noPlanMode'), 'warn');
    planned = !!first.collaborationMode && planMode;
    if (planned) plannedThreads.add(tid); // 이 차례가 멈춤·오류로 끝나도 다음 보통 차례에 default 를 넘김
    else if (first.collaborationMode) plannedThreads.delete(tid);
    // 모든 세션 재시작 사유(missing·access·update·config)는 새 스레드의 첫
    // 차례입니다. 기존 세션용 델타를 붙이지 않고 완성 프롬프트를 사용합니다.
    if (restarted && typeof sessionFallbackPrompt === 'function') sessionFallbackPrompt = await sessionFallbackPrompt();
    const turnPrompt = restarted && sessionFallbackPrompt ? sessionFallbackPrompt : prompt;
    result = await runTurn(codexInput(mode, turnPrompt, images, skills), turnContext ? { ...first, additionalContext: turnContext } : first);
    // 계획을 받았으면 승인 카드로 묻고, 승인하면 보통 모드로 이어서 진행합니다. [계속 계획]이면 계획을 답으로 두고 계획 모드에 머뭅니다.
    // 카드가 떠 있는 동안 보낸 말(일하는 중에 보내기)은 고칠 점: 카드를 닫고 그 말로 계획 차례를 다시 돌려 새 계획을 다시 묻습니다.
    let answer = null;
    while (planned && planText) {
      const ask = { ctrl: new AbortController(), feedback: null, sent: null };
      planAsk = ask;
      if (steer) onSteer({ send: steer, plan: true });
      try {
        answer = await askApproval({ ai: 'codex', tool: tr('agents.look.plan'), kind: 'plan', detail: planText, noRemember: true, planChoices: codexPlanChoices(), signal: ask.ctrl.signal });
      } catch (e) {
        ask.sent?.(false);
        throw e;
      } finally {
        planAsk = null;
        if (steer && !signal?.aborted) onSteer({ send: steer });
      }
      if (ask.feedback === null) break;
      if (signal?.aborted) { ask.sent?.(false); break; }
      ask.sent?.(true);
      // 고칠 점으로 계획 차례를 다시 돌려요(계획 모드 그대로). 새 계획이 오면 다시 묻고, 계획 없이 끝나면 그 답을 둬요.
      planText = '';
      answer = null;
      result = await runTurn(codexInput(mode, ask.feedback, [], []), collabFor('plan'));
    }
    if (planned && planText) {
      if (answer === 'plan-default' || answer === 'plan-acceptEdits') {
        nextApproval = answer === 'plan-acceptEdits' ? 'auto' : '';
        planned = false;
        feed.notice(tr('agents.codex.planApproved'), 'info');
        // "자동"을 골랐으면 이어지는 진행 차례부터 그 승인 방식(작업 폴더 쓰기·필요할 때 묻기, 자동 프리셋)으로 돌립니다.
        const auto = answer === 'plan-acceptEdits' ? { approvalPolicy: 'on-request', sandboxPolicy: { type: 'workspaceWrite', networkAccess: false } } : {};
        const more = await runTurn(codexInput(mode, CODEX_PLAN_GO, [], []), { ...collabFor('default'), ...auto });
        plannedThreads.delete(tid);
        result = [planText, String(more || '')].filter((x) => String(x).trim()).join('\n\n');
      } else if (!String(result || '').trim()) result = planText;
    } else if (planned && !String(result || '').trim() && planText) result = planText;
  } finally {
    turnOver = true;
    firstStarted.resolve(null);
    if (steer) onSteer(null);
  }
  // access: 이 스레드에 쓴 승인 방식(방 상태에 저장해 다음에 견줌), opened: 실제로 열린 범위(내 설정이 전체 접근인지 알리는 데 씀)
  return { text: String(result).trim(), turnId: mode === 'chat' && !special ? firstTurn : null, threadId: mode === 'chat' && !noRecord ? tid : null, newThread: mode === 'chat' && tid !== threadId, restarted, narrowed, access: mode === 'chat' ? { approval: access, sandbox: want.sandbox || '', approvalPolicy: want.approvalPolicy || '', ...(planned ? { collab: 'plan' } : {}) } : null, ...(nextApproval !== null ? { codexMode: { approval: nextApproval || (access || ''), collab: '' } } : {}), ...(goalSeen ? { goal: goalNow ? { objective: String(goalNow.objective || '').slice(0, 4000), status: String(goalNow.status || '') } : null } : {}), opened: opened ? { sandbox: opened.sandbox?.type || '', approvalPolicy: opened.approvalPolicy || '' } : null, blocked, parts: feed?.parts() || [], refs: feed?.refs() || [], usage };
}

// Codex 실행부: 앱이 codex app-server 를 띄워 JSON-RPC(stdio)로 작업을 시킵니다.
// - 로그인: 담당자가 이 Mac의 Codex 에 해 둔 ChatGPT 로그인을 그대로 씁니다.
// - 내 비공개 대화: ~/.codex/config.toml 의 MCP 서버와 플러그인을 Codex 가 그대로 불러옵니다.
// - 남이 보낸 질문 조사·놓친 내용 요약: 내 Codex 설정의 MCP 서버·플러그인을 끄고, 승인을 묻지 않는(= 권한을 더 받을 수 없는)
//   읽기 전용 샌드박스에서 돕니다. 비밀값이 들기 쉬운 파일은 샌드박스가 읽기를 막습니다.
import { elicitWith } from './elicit.mjs';
import { BRAND_NAME } from '../../core/brand.mjs';
import { CodexHosts } from './codexHosts.mjs';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { locate, childEnv } from './locate.mjs';
import { codexDenyGlobs } from './sensitive.mjs';
import { codexGuardPaths } from './workGuard.mjs';
import { sayProgress, sayText } from './progressInfo.mjs';
import { track } from '../procs.mjs';
import { CODEX_MODES, codexOwnLabel, codexOwnMode, codexRunOptions, codexPreset } from '../aiOptions.mjs';
import { codexFolderMode, codexStand, folderLayer } from './codexTrust.mjs';
import { forgetGoal, GoalTurns, goalHeld, goalNoted, noteGoal } from './codexGoals.mjs';
import { codexLimitKind, stoppedBy } from '../aiError.mjs';
import { codexSlashItems } from '../aiCommands.mjs';
import { agentTitle } from './codexLate.mjs';
import { codexAnswers, narrowerAccess } from './modeSwitch.mjs';
import { codexMemoryWrite, memoryFileWrite } from './memoryFile.mjs';
import { asyncQuestions, isAsync, isMasked, messageNo } from './codexAsk.mjs';
import { CodexCommands, commandCut, onCommandEnd, onCommandStart, unknownMethod } from './codexCommands.mjs';
import { ChildOrigins, widerThan } from './codexOrigin.mjs';
import { askBackstage, callOf, controlReviews, controlTarget, controlTitle, describeControl } from './codexControl.mjs';
import { mcpStep } from './toolSteps.mjs';
import { controlFail, isControlServer, whyText } from '../../core/browserUse.mjs';
import { codexStatus } from './statusLine.mjs';
import { codexRuleChoice, codexRuleDecision } from './permissionRules.mjs';
import { isolatedAiOptions, testIsolation } from '../simHooks.mjs';
import { appTools, codexOwn, codexRoots, hasTools, toolDirs, withCodexTools } from '../tools/runs.mjs';
import { ownSkills } from '../tools/places.mjs';
import { codexMcpRows, CODEX_MCP_NAME } from '../sessionControl.mjs';
import { liveFeed, subFeed, lineDiff } from './feed.mjs';
import { codexReplyShown, codexReplyText } from './codexMarkup.mjs';
import { turnDiffEdit, turnDiffProof } from './codexTurnDiff.mjs';
import { keepImage, keepImageFile } from './aiStore.mjs';
import * as appLog from '../appLog.mjs';
import { maskSecrets } from '../secrets.mjs';
import { prepareIsolation } from './isolation.mjs';
import { t as tr } from '../../core/i18n/index.mjs';
import { accessRows, askText, at, blankAsk, innerScript, plainCommand, rowsAsText, sealAsk, shellJoin, shellWords } from '../../core/askParts.mjs';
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
//   긴 스레드를 열 때 "Codex가 답하지 않아요"로 끝날 수 있었습니다. 쪽 나누기(최근 것부터 15개씩)는 그대로 씁니다.
export const CODEX_TIMEOUTS = { initMs: 60e3, requestMs: 120e3, infoMs: 20e3, stuckMs: 15e3, historyMs: 90e3, haltMs: 10e3, cutMs: 20e3, lateCheckMs: 60e3, goalMs: 10e3 };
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

/**
 * 끝내지 못한 차례의 까닭(Codex 가 준 글, 비밀값은 가림). 끝 상태 낱말(failed 등)은 사람에게 쓸모가 없어 앱 기록에만 남깁니다.
 * fallback: 차례에 까닭이 없을 때 그동안 받은 마지막 오류 글
 */
function turnWhy(params, fallback = '') {
  const why = maskSecrets(String(params.turn?.error?.message || fallback || '')).slice(0, 2000);
  appLog.warn('codex', `차례가 끝나지 못했어요 (${params.turn?.status || 'unknown'}, ${why ? '까닭 있음' : '까닭 없음'})`); // hangul-ok: log line, not shown
  return why;
}
/** 화면 문구 뒤에 붙일 까닭 한 줄(200자까지, 없으면 ''). API 가 준 JSON 그대로면 그 안의 글만 꺼냅니다. */
export function whyTail(why) {
  let text = String(why || '').trim();
  if (text.startsWith('{')) {
    try { const o = JSON.parse(text); text = [o.error?.message, o.message, o.detail].find((x) => typeof x === 'string' && x) || text; } catch { /* JSON 이 아니면 글 그대로 */ }
  }
  text = text.replace(/\s+/g, ' ').trim();
  return text ? ` ${text.length > 200 ? `${text.slice(0, 199)}…` : text}` : '';
}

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
    this.goalless = new Set(); // 목표 기능을 끄고 이어 연 스레드(holdGoal)
    this.goals = new GoalTurns(); // 목표가 스스로 시작한 차례(cutGoalTurn)
    this.settled = new Map(); // 스레드 → 좁혀 이어 가도 Codex 가 넓은 채로 돌려준 것(runCodexOnce). app-server 가 살아 있는 동안만
    this.late = new Set(); // 앞 차례가 끝난 뒤에도 도는 보조 에이전트를 맡은 실행(runCodexOnce keepLate): { owns, adopt, handle, release, missed, exit }
    this.closed = new Set(); // 앱이 멈춘 보조 에이전트: 멈추는 사이 온 요청은 묻지 않고 거절(#ownerOf)
    this.toolSigs = new Map(); // 스레드 → 열 때 실은 앱 도구의 지문(tools/runs.mjs). app-server 가 살아 있는 동안만
    this.toolRoots = '[]'; // 지금 걸어 둔 앱 도구의 스킬 폴더
    this.exitWaiters = new Set(); // 도는 작업(turn): app-server 가 끝나거나 내려지면 기다리지 않고 끝냄
    this.commands = new CodexCommands((method, params) => this.request(method, params, { timeout: CODEX_TIMEOUTS.infoMs, touch: false })); // 바쁠 때는 가벼운 답도 늦어요. 되감기는 따로 12초까지만 기다려요(REWIND_STOP_MS)
  }

  #failRuns(error) {
    for (const fn of [...this.exitWaiters]) { try { fn(error); } catch {} }
    this.exitWaiters.clear();
    for (const run of [...this.late]) { try { run.exit(); } catch {} }
  }

  /**
   * 승인·질문 요청을 받을 실행: 그 대화를 맡은 것(도는 차례나, 차례 뒤에도 도는 보조 에이전트). 처음 보는 대화면 그 부모를 따라가요(보조 에이전트가 맡긴 보조 에이전트).
   * 대화 번호가 없는 옛 요청은 도는 차례가 받아요.
   */
  async #ownerOf(source) {
    const runs = () => [...new Set([this.onServerRequest, ...this.late])].filter(Boolean);
    let at = source;
    for (let i = 0; i < 8 && at; i++) {
      const run = runs().find((r) => r.owns?.(at));
      if (run) { if (at !== source) run.adopt(source, at); return run; }
      if (this.closed.has(at)) return null;
      const thread = await this.request('thread/read', { threadId: at, includeTurns: false }, { timeout: CODEX_TIMEOUTS.infoMs }).catch(() => null);
      at = thread?.thread?.parentThreadId;
    }
    // 물을 곳을 끝내 모름: 이 app-server 를 쓰는 대화가 하나뿐이면 그 대화의 일이니 묻지 못했다는 것을 남겨요. 여럿이면 상관없는 대화에 남을 수 있어 기록만 해요
    const known = [...new Map(runs().reverse().map((run) => [run.thread?.(), run])).values()];
    if (source && known.length === 1) known[0].missed?.(); else if (source) appLog.warn('codex', '어느 대화의 것인지 모르는 요청이라 묻지 못했어요'); // hangul-ok: log line, not shown
    return this.onServerRequest;
  }

  /** 앱이 멈추기로 한 보조 에이전트로 적음 */
  close(child) {
    this.closed.delete(child);
    this.closed.add(child);
    if (this.closed.size > 500) this.closed.delete(this.closed.values().next().value);
  }

  /** 남겨 둔 stderr 의 끝(비밀값은 가림). */
  stderrTail() {
    return maskSecrets(this.stderr.trim()).slice(-STDERR_KEEP);
  }

  start() {
    if (this.ready) return this.ready;
    // 따로 묶어 띄우고 적어 둡니다(앱이 꺼질 때 함께 끝내고, 강제로 꺼졌으면 다음에 켤 때 정리).
    this.stderr = '';
    this.goals = new GoalTurns();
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
      this.commands.clear('lost');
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
      this.commands.clear('lost');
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
      if (msg.error) reject(Object.assign(new Error(msg.error.message || tr('agents.codex.requestFailed')), { rpc: msg.error.code }));
      else resolve(msg.result);
      return;
    }
    if (msg.id !== undefined && msg.method) {
      // 서버가 우리에게 묻는 요청(권한 확인 등)
      const proc = this.proc;
      const reply = data => { if (this.proc === proc) this.write({ id: msg.id, ...data }); };
      this.#ownerOf(msg.params?.threadId || msg.params?.conversationId || '').then((run) => {
        if (!run || proc !== this.proc) throw new Error('요청을 받을 Codex 차례가 끝났어요.'); // hangul-ok: protocol error replied to the agent process, not shown
        return run(msg.method, msg.params || {});
      }).then(result => reply({ result: result ?? {} }))
        .catch(e => { try { reply({ error: { code: -32000, message: String(e?.message || e) } }); } catch {} });
      return;
    }
    // 계정 한도가 바뀜(account/rateLimits/updated, codex-rs v2 account.rs RateLimitSnapshot): 차례가 한도로 실패할 때 풀리는 시각의 근거로 받아 둡니다.
    if (msg.method === 'account/rateLimits/updated' && msg.params?.rateLimits && typeof msg.params.rateLimits === 'object') this.rateLimits = { ...msg.params.rateLimits, at: Date.now() };
    if (msg.method) {
      this.commands.note(msg.method, msg.params || {});
      this.goals.note(msg.method, msg.params || {});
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
    const id = this.nextId++, answered = this.goals.sent(method, params?.threadId);
    return new Promise((resolve, reject) => {
      let timer = null;
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener?.('abort', onAbort);
        this.pending.delete(id);
      };
      const onAbort = () => { done(); answered(); reject(stopped()); };
      this.pending.set(id, { resolve: (v) => { done(); answered(v || {}); resolve(v); }, reject: (e) => { done(); answered(null); reject(e); } });
      if (timeout > 0) {
        timer = setTimeout(() => {
          done();
          answered();
          const tail = this.stderrTail();
          appLog.warn('codex', `${method} 요청이 ${Math.round(timeout / 1000)}초 안에 답하지 않았어요${stuck ? ' (app-server 를 내림)' : ''}${tail ? ` stderr: ${tail.slice(-1500)}` : ''}`); // hangul-ok: log line, not shown
          reject(new CodexError(method === 'config/read' ? tr('agents.codex.configNoAnswer') : tr('agents.codex.notResponding'), 'codex_timeout', tail)); // 요청 이름은 위의 기록에만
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
    this.commands.clear();
    for (const { reject } of [...this.pending.values()]) reject(new CodexError(tr('agents.codex.shutDown'), 'codex_exit'));
    this.pending.clear();
    this.#failRuns(new CodexError(tr('agents.codex.shutDown'), 'codex_exit', this.stderrTail()));
    // 프로세스 묶음 전체(Codex 가 띄운 MCP 서버·명령 포함)를 끝냅니다.
    try { process.kill(-proc.pid, 'SIGTERM'); } catch { try { proc.kill(); } catch {} }
  }
}

const hosts = new CodexHosts();
const origins = new ChildOrigins(); // 보조 에이전트가 어떤 차례에서 나왔는지(실행이 바뀌어도 따라감)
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

/** 그 app-server 에서 명령을 띄운 적이 있는 대화들. 보조 에이전트의 것은 맨 위 대화로 모아요. 다 끝난 것은 목록을 읽을 때 빠져요 */
const commandRoots = (s) => new Set(s.experimental ? [...s.commands.threads.keys()].map((id) => origins.of(id)?.root || id) : []);
/** 명령이 돌고 있을 수 있는 대화들. 화면·범위와 상관없이 실제로 띄운 것이 기준이에요(답이 실패하거나 멈춰도 명령은 따로 돌아요) */
export const codexCommandThreads = () => [...new Set(hosts.servers().flatMap((s) => [...commandRoots(s)]))];
/** 그 대화와 그 보조 에이전트들(명령을 띄운 것만) */
const commandFamily = (s, threadId) => [...s.commands.threads.keys()].filter((id) => (origins.of(id)?.root || id) === threadId);
/** 그 대화에 명령을 띄워 둔 작업들(모르는 것은 undefined) */
export const codexCommandOwners = (threadId) => [...new Set(hosts.servers().flatMap((s) => commandFamily(s, threadId).flatMap((id) => s.commands.owners(id))))];
/** 그 대화가 띄워 끝났다는 알림이 오지 않은 명령의 항목 번호들(CodexCommands.unfinished) */
export const codexUnfinished = (threadId, mine) => hosts.servers().flatMap((s) => commandFamily(s, threadId).flatMap((id) => s.commands.unfinished(id, mine)));
/** 대화를 다른 작업이 이어받음: 띄워 둔 명령의 주인도 그 작업으로 */
export const giveCodexCommands = (threadId, scope) => { for (const s of hosts.servers()) for (const id of commandFamily(s, threadId)) s.commands.give(id, scope); };
/** 지금 도는 차례들(끝낸 명령의 turn 과 견줘요) */
export const codexTurnsNow = () => hosts.servers().flatMap((s) => [...s.commands.turning.values()]);
/** 그 대화의 명령을 들고 있는 app-server(개인 대화의 것은 새 대화로 넘어간 뒤에도) */
const commandServer = (threadId) => hosts.servers().find((s) => commandRoots(s).has(threadId)) || hosts.forThread(threadId).server;

/**
 * 백그라운드 터미널(#4, Codex 의 /ps·/stop): thread/backgroundTerminals/list·terminate·clean(실험 API, experimentalApi 를 켜야 함).
 * 이 app-server 가 실험 API 를 받지 않거나 실패하면 null(화면은 조용히 기록의 칸만 봄). 스레드가 열려 있지 않으면 빈 목록.
 * mine(띄운 작업): 이것만. → [{ id: '<대화>.<명령>', kind: 'shell', title: 명령, note: 폴더 이름, item: 항목 번호, turn: 띄운 차례 }]
 */
export async function codexTerminals(threadId, mine = () => true) {
  const s = commandServer(threadId);
  if (!threadId || !s?.proc) return [];
  if (!s.experimental) return null;
  try {
    const lists = await Promise.all([String(threadId), ...usedKids(s, threadId)].map(async (id) => (await s.commands.list(id)).filter((x) => mine(s.commands.owner(id, x.itemId)) && (id === String(threadId) || !s.commands.inRow(id, x.itemId))).flatMap((x) => codexTerminalRows([x], id).map((row) => ({ ...row, item: x.itemId, turn: s.commands.threads.get(id)?.get(x.itemId)?.turn })))));
    return lists.flat();
  } catch (e) {
    appLog.info('codex', '백그라운드 터미널 목록을 읽지 못했어요', e); // hangul-ok: log line, not shown
    return null;
  }
}
/** 그 명령(항목 번호)이 끊겼는지('ended' 앱이 끝냄 · 'lost' app-server 가 갑자기 죽음): 사라진 것이 끝난 것인지 멈춘 것인지 */
export const codexCommandCut = commandCut;
/** 뒤에서 돌던 명령이 끝나면 불러요(항목 번호, 스레드) → 그만 듣는 함수 */
export const onCodexCommandEnd = onCommandEnd;
/** 명령을 띄우면 불러요(항목 번호, 스레드) → 그만 듣는 함수 */
export const onCodexCommandStart = onCommandStart;
/** 이 대화의 보조 에이전트 가운데 제 차례가 끝났는데 명령을 띄운 적이 있는 것(도는 동안의 명령은 그 줄이 이미 보임) */
const idleKids = (s, threadId) => s.commands.idle((id) => id !== threadId && origins.of(id)?.root === threadId);
/** 새 차례를 돌거나 멈추는 중인 것까지: 앞 차례가 띄운 명령은 새 차례의 줄에 없어, 빼면 도는 명령이 끝난 것처럼 사라져요 */
const usedKids = (s, threadId) => s.commands.used((id) => id !== threadId && origins.of(id)?.root === threadId);
/** 화면이 대는 번호("<대화>.<명령>") → 어느 스레드의 어느 명령인지 */
const terminalAt = (threadId, id) => {
  const at = String(id).lastIndexOf('.');
  return at < 0 ? [String(threadId), String(id)] : [String(id).slice(0, at), String(id).slice(at + 1)];
};
/** 작업판의 줄 번호가 가리키는 스레드(모르면 '') */
export const terminalThread = (id) => terminalAt('', id)[0];
/** 목록 응답 → 화면 줄(순수 함수) */
export function codexTerminalRows(data, thread = '') {
  return (Array.isArray(data) ? data : []).filter((t) => t && typeof t.processId === 'string' && t.processId).map((t) => ({
    id: thread ? `${thread}.${t.processId}` : t.processId, kind: 'shell', title: String(t.command || '').replace(/\s+/g, ' ').trim().slice(0, 300), note: String(t.cwd || '').split('/').filter(Boolean).pop() || '',
  }));
}
/** 백그라운드 터미널 하나를 멈춥니다. → 멈췄는지 */
export async function codexTerminate(threadId, id) {
  const s = commandServer(threadId);
  if (!s?.proc || !s.experimental) throw ownError(tr('agents.codex.cantStop'));
  const [thread, processId] = terminalAt(threadId, id);
  if (thread !== String(threadId) && origins.of(thread)?.root !== String(threadId)) return false; // 다른 대화의 것
  const done = await s.commands.end(thread, (await s.commands.list(thread)).find((x) => x.processId === processId) || { processId });
  await recheckKids(s);
  return done;
}
const recheckKids = (s) => Promise.all([...s.late].map((run) => run.recheck?.()));
/** 여러 곳을 끝낸 답을 하나로: 남은 곳이 있으면 false, 모르는 곳이 있으면 null, 모두 끝났으면 true */
export const worstOf = (all) => (all.includes(false) ? false : all.includes(null) ? null : true);
/** 그 대화와 그 보조 에이전트들의 백그라운드 터미널을 모두 멈춥니다(Codex 의 /stop). mine(띄운 작업): 이것만. → { ended: 실제로 끝낸 줄들(codexTerminals 의 모양 + scope 띄운 작업, turn 띄운 차례), all: 남은 것이 없는지(읽지 못해 모르면 null) } */
export async function codexCleanTerminals(threadId, mine = () => true) {
  const s = commandServer(threadId);
  if (!threadId || !s?.proc || !s.experimental) return { ended: [], all: true };
  const runs = await Promise.all([String(threadId), ...usedKids(s, threadId).filter((id) => !s.commands.ending.has(id))].map(async (id) => { // 멈추는 중인 것은 그쪽이 끝내요
    const ended = [], all = await s.commands.endAll(id, { always: true, ended, mine, past: id !== String(threadId) });
    return { ended: ended.flatMap((x) => codexTerminalRows([x], id).map((row) => ({ ...row, scope: x.scope, turn: x.turn, item: x.itemId }))), all };
  }));
  const ended = runs.flatMap((x) => x.ended);
  if (ended.length) { s.lastUsed = Date.now(); await recheckKids(s); }
  return { ended, all: worstOf(runs.map((x) => x.all)) };
}
/** 고른 방식보다 넓게 띄워 둔 명령을 끝냄(도는 차례의 것은 그 차례가 끝난 뒤에). pick: codexLate.mjs wider 와 같음 → 끝낸 줄들(codexTerminals 의 모양) */
export async function codexNarrowTerminals(threadId, pick) {
  const s = commandServer(threadId);
  if (!threadId || !s?.proc || !s.experimental) return [];
  const ended = await s.commands.narrow([...s.commands.idle((id) => id === threadId), ...idleKids(s, threadId)], pick);
  return ended.flatMap(({ threadId: id, row }) => codexTerminalRows([row], id).map((x) => ({ ...x, item: row.itemId })));
}

/** 고른 방식으로 좁히면 멈출 명령의 수(끝내지 않고 보기만). pick 은 codexNarrowTerminals 와 같음. 멈출 것이 있을 수 있는데 목록을 읽지 못하면 던져요 */
export async function codexWouldStop(threadId, pick) {
  const s = commandServer(threadId);
  if (!threadId || !s?.proc || !s.experimental) return 0;
  return (await s.commands.wider([...s.commands.idle((id) => id === threadId), ...idleKids(s, threadId)], pick, { strict: true })).length;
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
// failed: Codex 를 띄우지 못했거나 답을 받지 못함(없음과 다름). 깔려 있지 않거나 이 조회를 모르는 옛 Codex 는 도구가 없는 것과 같아요.
export async function codexTools(server = getServer) {
  const out = { plugins: [], mcpServers: [], failed: false };
  try {
    const s = await server();
    const read = (method) => s.request(method, {}, info()).catch((e) => { if (!unknownMethod(e)) out.failed = true; return null; });
    const mcp = await read('mcpServerStatus/list');
    out.mcpServers = (mcp?.data || []).map((m) => ({ name: m.name, scope: m.pluginId ? tr('agents.scope.plugin') : 'Codex', status: m.runtimeStatus || '', tools: (m.tools || []).length }));
    const pl = await read('plugin/installed');
    for (const mk of pl?.marketplaces || []) {
      for (const p of mk.plugins || []) if (p.installed !== false && p.enabled !== false) out.plugins.push(p.interface?.displayName || String(p.id || p.name).split('@')[0]);
    }
  } catch (e) { if (e?.code !== 'missing') out.failed = true; }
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
// 읽지 못했고 지난 목록도 없으면 던져요(빈 목록과 달라, 부르는 쪽이 다음에 다시 읽음).
// "/명령"인지 가리는 것은 스킬 목록이라, 그것을 못 읽었으면 MCP 서버만 읽었어도 못 읽은 것이에요(스킬 목록이 없는 옛 Codex 는 빼고).
async function loadCodexCommands(cwd, hit) {
  if (!cwd) return [];
  try {
    const s = await getServer();
    const [skills, mcp] = await Promise.all([
      s.request('skills/list', { cwds: [cwd] }, { timeout: 15000 }).catch((e) => { if (unknownMethod(e)) return null; throw e; }),
      s.request('mcpServerStatus/list', { detail: 'toolsAndAuthOnly' }, { timeout: 15000 }).catch(() => null),
    ]);
    const items = codexSlashItems(skills?.data || [], mcp?.data || []);
    commandCache.set(cwd, { at: Date.now(), items });
    return items;
  } catch (e) {
    if (!hit) throw e;
    return hit.items;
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
  const list = await s.request('mcpServerStatus/list', { detail: 'toolsAndAuthOnly' }, { timeout: 15000 }).catch((e) => { if (action === 'list') throw e; return null; });
  if (!list) return null; // 바꾸기는 됐는데 목록만 못 읽음: 화면이 다시 읽어요(빈 목록으로 보이지 않게)
  return codexMcpRows(list?.data || [], await config());
}

export function stopPersonalCodex() {
  for (const entry of hosts.personal.values()) hosts.close(entry);
}
export function stopCodex() {
  origins.clear();
  stopPersonalCodex();
  hosts.close(hosts.shared);
}

/** 시험용: 전체 실행기 상태. */
export function codexState() {
  const entries = [hosts.shared, ...hosts.personal.values()];
  return { alive: entries.some(e => !!e.server?.proc), pending: entries.reduce((n, e) => n + (e.server?.pending.size || 0), 0), runs: activeRuns, late: entries.reduce((n, e) => n + (e.server?.late.size || 0), 0) };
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

/**
 * 이 요청을 낸 도구 호출의 번호(순수 함수). 승인하면 대화에서 그 도구의 줄과 한 줄로 보여요(lib/askRows.js). 모르면 ''.
 * 그 호출이 아니라 다른 것을 묻는 요청(접속·더 넓은 권한·켜진 터미널에 넣을 글자)은 도구 줄이 말하지 않는 것이라 제 줄에 둬요.
 * d: describeApproval 의 결과 · parts: 지금까지의 조각, prefix: 보조 에이전트 안의 조각 번호 앞에 붙는 글.
 * MCP 도구 승인의 번호는 서버가 적어 보낼 수도 있는 칸이라, 그 서버의 도구 줄일 때만 써요.
 */
export function askCall(params, d, { parts = [], prefix = '' } = {}) {
  if (!d) return '';
  let call = '';
  if (d.request === 'control') call = controlTarget(params)?.call || '';
  else if (d.request === 'mcpTool') { call = callOf(params._meta); if (!parts.some((p) => p.id === prefix + call && p.tool === 'mcp' && p.label === mcpStep(d.server, '')[0])) call = ''; }
  else if (!d.request && ['command', 'file'].includes(d.kind)) call = String(params.itemId || params.callId || '');
  return call && prefix + call;
}

/** 승인 카드의 답 → Codex MCP 도구 승인 답(순수 함수). 요청이 고를 수 있게 한 기억 범위만 돌려줍니다. */
export function mcpToolAnswer(answer, params = {}) {
  if (answer === 'deny') return { action: 'decline' };
  const tool = mcpToolApproval(params);
  const persist = !tool ? '' : answer === 'room' && tool.persist.includes('session') ? 'session' : answer === 'rule' && tool.persist.includes('always') ? 'always' : '';
  return { action: 'accept', content: {}, ...(persist ? { _meta: { persist } } : {}) };
}

// 화면에 보이지 않는 칸: 요청을 가리키는 번호, 명령을 Codex 가 풀어 본 것(명령 원문이 보여요), 우리가 답에 쓰지 않는 제안.
// proposedExecpolicyAmendment 는 [항상 승인]의 줄로 보여요(codexRuleChoice). 여기 없는 칸은 모두 줄로 붙어요(core/askParts.mjs sealAsk).
const ASK_PLUMBING = ['threadId', 'turnId', 'itemId', 'approvalId', 'startedAtMs', 'conversationId', 'callId', 'elicitationId',
  'commandActions', 'parsedCmd', 'proposedExecpolicyAmendment', 'proposedNetworkPolicyAmendments', 'availableDecisions'];
const isMap = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const saidText = (x) => (typeof x === 'string' ? x.trim() : '');
/** 이 요청이 도는 폴더: 이 대화의 폴더와 같으면 빼고, 다르거나 모르면 줄로 보여요 */
function askPlace(params, cwd, rows, trust) {
  if (typeof params.cwd === 'string' && params.cwd) { if (!cwd || resolve(params.cwd) !== resolve(cwd)) rows.push(['cwd', params.cwd, 'cwd']); trust.push('cwd'); }
  if (params.environmentId === 'local') trust.push('environmentId');
}
/** 바뀌는 파일 목록 → 칸. changes: [{ path, kind: { type, move_path }, diff }] */
const FILE_CHANGE = { add: 'add', delete: 'delete', update: 'edit' };
const askFiles = (changes) => changes.map((c) => ({ path: String(c?.path ?? ''), change: c?.kind?.move_path ? 'move' : FILE_CHANGE[c?.kind?.type] || 'edit', ...(c?.kind?.move_path ? { to: String(c.kind.move_path) } : {}), diff: codexChangeDiff(c) }));

// 시작한 명령과 컴퓨터 사용 호출의 설명(대화 번호와 도구 번호 → 글). 터미널은 앞 차례에서 열었을 수도 있어 차례가 끝나도 최근 것을 기억해요
// 표는 따로 둬요: 컴퓨터 사용은 한 차례에도 여러 번 불러서, 한 표에 담으면 켜 둔 터미널의 명령이 먼저 잊혀요
const STARTED = { command: new Map(), title: new Map() };
const startedKey = (thread, item) => `${thread || ''}|${item || ''}`;
export function noteStarted(method, params = {}) {
  const item = params.item;
  if (method !== 'item/started' || !item?.id) return;
  const title = controlTitle(item);
  const said = title || (item.type === 'commandExecution' && item.command ? (Array.isArray(item.command) ? shellJoin(item.command) : String(item.command)) : '');
  if (!said) return;
  const kept = STARTED[title ? 'title' : 'command'];
  kept.set(startedKey(params.threadId, item.id), said);
  if (kept.size > 500) kept.delete(kept.keys().next().value);
}
/** 이 요청을 낸 호출이 시작할 때 알려 준 글: 켜진 터미널에 넣는 요청이면 거기서 도는 명령, 컴퓨터 사용이면 에이전트가 적은 설명. 호출 번호로만 찾고, 모르면 '' */
export function startedText(params = {}) {
  if (params.kind === 'writeStdin') return STARTED.command.get(startedKey(params.threadId, params.itemId)) || '';
  const call = controlTarget(params)?.call;
  return (call && STARTED.title.get(startedKey(params.threadId, call))) || '';
}

/**
 * 켜진 터미널에 글자를 넣는 요청(kind: 'writeStdin'). Codex 는 command 에 넣을 글자만이 아니라 도구 호출을 이어 붙인 글을 실어요:
 *   write_stdin --session-id <터미널> <넣을 글자>   (openai/codex rust-v0.179.0 core/src/tools/approvals.rs ApprovalAction::WriteStdin → shlex_join)
 * itemId 는 그 터미널을 연 명령의 번호예요(core/src/unified_exec/stdin_approval.rs id: self.call_id). 넣을 글자와 거기서 도는 명령을 이름을 붙여 둘 다 보여요.
 * 모양이 다르면(다른 판) 받은 글을 그대로 "받은 요청"으로 보여요.
 */
function describeStdin(params, { cwd, rows, trust, seal, running }) {
  const given = params.command;
  const words = Array.isArray(given) ? given : typeof given === 'string' ? shellWords(given) : null;
  const known = words?.length === 4 && words[0] === 'write_stdin' && words[1] === '--session-id' && words.every((w) => typeof w === 'string');
  const line = Array.isArray(given) ? shellJoin(given) : saidText(given) ? given : '';
  if (known) rows.push(['stdin', words[3].replace(/\r\n|\r|\n/g, (x, i, all) => (i + x.length < all.length ? '⏎\n' : '⏎')), 'stdin']); // 줄바꿈은 [Return] 키라서 눈에 보이게
  else if (line) rows.push(['command', line, 'asked']);
  if (known || line) { rows.push(['running', running ? plainCommand(running) : tr('ai.permit.notTold'), 'running']); trust.push('command'); }
  if (known) rows.push(['session_id', words[2], 'terminal']);
  trust.push('kind');
  askPlace(params, cwd, rows, trust);
  const widens = isMap(params.additionalPermissions) && Object.keys(params.additionalPermissions).length > 0;
  if (widens) { const extra = accessRows(params.additionalPermissions, 'additionalPermissions.'); rows.push(...extra); if (extra.length) trust.push('additionalPermissions'); }
  const { parts } = seal(params);
  if (!known && !line) parts.blank = true; // 넣을 글자를 알려 주지 않음
  return { kind: 'command', request: 'stdin', noRemember: true, tool: tr('agents.look.execute'), detail: parts.blank ? '' : rowsAsText(parts.fields || []), parts: { ...parts, ask: 'stdin' }, argv: given, cwd: params.cwd, reason: params.reason };
}

/**
 * Codex 의 승인 요청 → 승인 카드에 보일 모양(순수 함수). 물을 수 없는 요청이면 null(거절).
 * 보일 것은 칸(parts)으로 나눠 담고, 아는 칸이 아닌 값은 모두 줄로 붙여요. cwd: 이 대화가 도는 폴더, started: 이 요청을 낸 호출이 알려 준 글(startedText)
 */
export function describeApproval(method, params = {}, fileChanges, cwd = '', started = '') {
  const said = [];
  const trust = [];
  const skip = [...ASK_PLUMBING];
  const parts = {};
  const rows = [];
  const reason = saidText(params.reason);
  if (reason) { parts.why = reason; said.push('reason'); }
  const seal = (given, more = {}) => {
    if (rows.length) parts.fields = rows;
    const out = sealAsk(parts, given, { said, trust, skip, ...more });
    if (blankAsk(out.parts)) out.parts.blank = true;
    return out;
  };
  if (method.includes('commandExecution') || method === 'execCommandApproval') {
    if (params.kind === 'writeStdin') return describeStdin(params, { cwd, rows, trust, seal, running: started });
    const given = params.command;
    const line = Array.isArray(given) ? shellJoin(given) : typeof given === 'string' ? given : '';
    if (line) {
      parts.command = line;
      const script = Array.isArray(given) ? innerScript(given) : plainCommand(given);
      if (script && script !== line) parts.script = script;
      if (Array.isArray(given)) trust.push('command'); else said.push('command');
    }
    askPlace(params, cwd, rows, trust);
    if (['command', 'humanCommand'].includes(params.kind)) trust.push('kind');
    // 접속 물음: 명령이 아니라 이 주소와 이어도 되는지를 물어요
    const net = isMap(params.networkApprovalContext) && saidText(params.networkApprovalContext.host) ? params.networkApprovalContext : null;
    if (net) {
      Object.assign(parts, { ask: 'connect', host: net.host });
      said.push(at('networkApprovalContext', 'host'));
      if (typeof net.protocol === 'string' && net.protocol) { rows.push(['networkApprovalContext.protocol', net.protocol, 'protocol']); trust.push(at('networkApprovalContext', 'protocol')); }
    }
    // 명령과 함께 더 넓은 권한을 달라는 요청: 승인하면 그 권한도 줘요
    const widens = isMap(params.additionalPermissions) && Object.keys(params.additionalPermissions).length > 0;
    if (widens) { const extra = accessRows(params.additionalPermissions, 'additionalPermissions.'); rows.push(...extra); if (extra.length) trust.push('additionalPermissions'); }
    const { parts: out, rest } = seal(params);
    if (net && !line) return { kind: 'other', request: 'network', tool: tr('agents.codex.permissionRequest'), detail: askText({}, rest, { head: net.host }), parts: out, cwd: params.cwd, reason: params.reason };
    // "다시 묻지 않기": Codex 가 제안한 실행 정책(proposedExecpolicyAmendment)이 있을 때만(새 판의 명령 승인 요청). 접속·권한 넓히기에는 두지 않아요
    const rule = method === 'item/commandExecution/requestApproval' && !net && !widens ? codexRuleChoice(params) : null;
    // argv: 원래 명령(배열 그대로). 서비스 봇의 바깥 쓰기 판정(extGuard forcedRequest)이 띄어 이은 글 대신 이것을 봐요(화면에는 쓰지 않음)
    return { kind: 'command', tool: tr('agents.look.execute'), detail: askText({ command: line }, rest), parts: out, argv: given, cwd: params.cwd, reason: params.reason,
      ...(net ? { request: 'network' } : widens ? { request: 'widen' } : {}), ...(widens ? { noRemember: true } : {}), ...(rule ? { rule } : {}) };
  }
  if (method.includes('fileChange') || method === 'applyPatchApproval') {
    const old = method === 'applyPatchApproval';
    const key = !old ? 'changes' : params.fileChanges ? 'fileChanges' : 'changes';
    const map = old && isMap(params[key]) ? params[key] : null;
    const changes = old ? Object.entries(map || {}).map(([path, c]) => ({ path, kind: { type: c?.type, move_path: c?.move_path ?? null }, diff: c?.content ?? c?.unified_diff ?? '' })) : fileChanges?.get(params.itemId);
    if (!changes?.length) return null; // 무엇을 고치는지 보여 줄 수 없으면 묻지 않고 거절합니다.
    parts.files = askFiles(changes);
    changes.forEach((c, i) => {
      const K = (...k) => (old ? at(key, c.path, ...k) : at('changes', i, ...k));
      if (Object.hasOwn(FILE_CHANGE, c?.kind?.type)) trust.push(old ? K('type') : K('kind', 'type'));
      said.push(old ? K('move_path') : K('path'), old ? K('unified_diff') : K('kind', 'move_path'));
      // 새 파일·지운 파일의 내용은 줄마다 +·- 를 붙여 비교로 보여요. 고친 파일은 받은 비교 그대로
      if (typeof (old ? c.diff : c?.diff) === 'string') { if (c.kind?.type === 'add' || c.kind?.type === 'delete') trust.push(old ? K('content') : K('diff')); else if (!old) said.push(K('diff')); }
    });
    if (saidText(params.grantRoot)) { rows.push(['grantRoot', params.grantRoot, 'grant']); trust.push('grantRoot'); }
    askPlace(params, cwd, rows, trust);
    const { parts: out, rest } = seal(old ? params : { ...params, changes });
    // paths: 고칠 파일(화면에는 쓰지 않음). 서비스 봇 실행부가 비밀 파일·앱 규칙 파일인지 봐요(serviceBots/execute.mjs lenientCodexAsk)
    const paths = changes.flatMap((c) => [String(c?.path || ''), String(c?.kind?.move_path || '')]).filter(Boolean);
    return { kind: 'file', diff: true, noRemember: true, ...(params.grantRoot ? { request: 'widen' } : {}), tool: tr('agents.look.edit'), detail: askText(out, rest, { tight: true }), parts: out, paths, reason: params.reason };
  }
  if (method.includes('permissions')) {
    rows.push(...accessRows(params.permissions));
    trust.push(...(rows.length ? ['permissions'] : []));
    askPlace(params, cwd, rows, trust);
    const { parts: out } = seal(params);
    return { kind: 'other', request: 'permissions', noRemember: true, tool: tr('agents.codex.permissionRequest'), detail: out.blank ? '' : rowsAsText(out.fields || []), parts: out, reason: params.reason, cwd: params.cwd };
  }
  if (method.includes('elicitation')) {
    const control = describeControl(params, ASK_PLUMBING, started);
    if (control) return control;
    const tool = mcpToolApproval(params);
    const message = saidText(params.message);
    const M = (...k) => at('_meta', ...k);
    if (['form', undefined, null].includes(params.mode)) trust.push('mode');
    trust.push('serverName', ...['type', '$schema'].map((k) => at('requestedSchema', k)));
    const back = askBackstage(params);
    trust.push(...back.trust);
    if (back.about.length) parts.about = back.about;
    // 정해진 물음("Allow the linear MCP server to run tool …?")은 서버·도구 이름까지 같을 때만 빼요(카드의 물음이 이미 말해요)
    const plain = tool && message === `Allow the ${tool.server} MCP server to run tool "${tool.name}"?`;
    if (message && !plain) { parts[tool ? 'note' : 'lead'] = message; said.push('message'); } else trust.push('message'); // 도구 승인에 덧붙인 말은 설명, 서버가 직접 묻는 확인은 그 물음이 하는 일
    if (tool) {
      // Codex 의 MCP 도구 승인(codex_approval_kind: mcp_tool_call): Codex 앱처럼 "이 세션 동안 허용"·"다시 묻지 않기"를 고를 수 있게 하고,
      // 고른 것은 답의 _meta.persist 로 Codex 에 돌려줘 Codex 가 기억합니다(세션: 같은 서버의 같은 도구는 입력이 달라도 다시 묻지 않음, 항상: Codex 설정에 저장).
      const meta = params._meta;
      const input = meta.tool_params;
      trust.push(M('codex_approval_kind'), M('persist'));
      for (const k of ['tool_name', 'toolName', 'tool', 'tool_title', 'connector_name']) if (meta[k] === tool.name || meta[k] === tool.server) trust.push(M(k));
      // 보낼 내용은 tool_params 가 바탕이에요. 보여 줄 모양(tool_params_display)에서는 이름만 빌리고, 값이 다르면 둘 다 보여요
      const display = Array.isArray(meta.tool_params_display) ? meta.tool_params_display : [];
      const same = (x, y) => JSON.stringify(x) === JSON.stringify(y) || (typeof x === 'string' && x === (typeof y === 'string' ? y : JSON.stringify(y)));
      display.forEach((x, i) => { if (isMap(x) && isMap(input) && Object.hasOwn(input, x.name) && same(x.value, input[x.name])) trust.push(...['name', 'value', 'display_name'].map((k) => M('tool_params_display', i, k))); });
      const nameOf = (k) => { const x = display.find((d) => isMap(d) && d.name === k && saidText(d.display_name)); const flat = (y) => y.toLowerCase().replace(/[\s_-]/g, ''); return x && flat(x.display_name) !== flat(k) ? saidText(x.display_name) : ''; };
      // 도구를 소개하는 글(서버가 적은 도구 설명·연결 이름)은 보낼 내용이 아니라 [자세히]에 둬요
      const about = Object.entries(meta).filter(([k, v]) => /^(?:tool_description|tool_title|connector_\w+|source)$/.test(k) && v !== null && v !== undefined && v !== '' && !trust.includes(M(k)));
      if (about.length) { parts.about = [...about.map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]), ...back.about]; skip.push(...about.map(([k]) => M(k))); }
      const { parts: out, rest } = seal(params, { open: M('tool_params'), empties: (path) => path.startsWith(M('tool_params', '')) });
      if (out.fields) out.fields = out.fields.map(([k, x, tag = '']) => { const said = isMap(input) && Object.hasOwn(input, k) ? nameOf(k) : ''; return [k, x, ...(tag || said ? [tag] : []), ...(said ? [said] : [])]; });
      if (tool.name) delete out.blank;
      const name = tool.name ? `${tool.server} · ${tool.name}` : tr('agents.look.mcpTool', { server: tool.server });
      return {
        kind: 'other', request: 'mcpTool', tool: name, server: tool.server, detail: askText(out, rest, { head: name }), parts: out,
        ...(tool.persist.includes('session') ? { rememberLabel: tr('agents.remember.label'), rememberTip: tr('agents.remember.tip') } : { noRemember: true }),
        ...(tool.persist.includes('always') ? { rule: { label: tool.name ? tr('agents.codex.ruleTool', { server: tool.server, name: tool.name }) : tr('agents.codex.ruleThisTool', { server: tool.server }), raw: '', dests: [], dest: '' } } : {}),
      };
    }
    // MCP 서버가 직접 묻는 확인: Codex 가 기억하지 않으므로 계속 승인을 받지 않습니다(체크해도 효과가 없는 선택지를 보이지 않게).
    const { parts: out, rest } = seal(params, { open: '_meta' });
    return { kind: 'other', tool: tr('agents.codex.mcpConfirm', { server: params.serverName || 'MCP' }), server: params.serverName, detail: askText(out, rest), parts: out, noRemember: true };
  }
  // 무엇을 하는지 앱이 모르는 요청: 받은 값을 모두 보이고, 보일 것이 없으면 거절만 둬요
  const { parts: out, rest } = seal(params);
  return { kind: 'other', tool: method, detail: Object.keys(rest).length ? askText({}, rest, { head: method }) : '', parts: out };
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
 * 지금 고른 방식(pick: { approval, collab })을 도는 것(run: { access, follows, own })과 견줄 모양으로(순수 함수, modeSwitch.mjs narrowsLater).
 * 둘 다 내 설정 따르기면 같은 것이에요. own: 설정에 없는 칸을 폴더 신뢰로 채운 값(codexTrust.mjs codexStand), 그래도 모르는 칸은 빈 채로 둬요.
 */
export const pickedRun = (pick, run) => ({ access: !pick.approval && run.follows ? run.access : chatAccess(pick.approval, run.own), plan: pick.collab === 'plan' });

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
export function codexThreadOptions({ mode = 'chat', cwd, system, model, readDirs = [], extras = {}, aiOptions = {}, work = false, own = {}, noRecord = false, mine = false, botRun = false, ownerMcp = null, askMcp = null, web = false, testIsolate = null }) {
  const isolated = mode === 'question' || mode === 'summary';
  const investigating = mode !== 'chat';
  const write = mode === 'chat' && work === true; // 앱의 쓰기 프로필은 작업 흐름(내가 승인한 할 일)에서만
  // 내 AI 세부 설정(추론 강도·추론 요약·답 길이·속도). 이어 가는 스레드(thread/resume)에도 같은 옵션을 넘겨 다시 적용합니다.
  const tuned = codexRunOptions(aiOptions);
  let options;
  if (mode === 'chat') {
    // 내 비공개 대화·흐름 작업: 승인 방식(묻느냐 마느냐)은 앱에서 고른 프리셋, 고르지 않았으면 내 Codex 설정 그대로입니다.
    // 자동 검토(approvals_reviewer: 승인을 누가 하느냐)와 허용 규칙은 늘 내 설정을 따릅니다.
    // reviewer 'user': 서비스 봇 실행(바깥 쓰기 강제 승인, serviceBots/execute.mjs)과 [묻고 실행](flowGate.mjs)은 내 설정의 자동 검토 대신 늘 주인이 승인해요.
    const access = chatAccess(aiOptions?.approval, aiOptions?.reviewer === 'user' ? { ...own, approvalsReviewer: 'user' } : own);
    const asked = { ...(access.approvalPolicy ? { approvalPolicy: access.approvalPolicy } : {}), ...(access.approvalsReviewer ? { approvalsReviewer: access.approvalsReviewer } : {}) };
    let config = { ...tuned.config };
    let sandbox = access.sandbox;
    if (write) {
      // 흐름 작업([묻지 않고 실행] 없이 도는 남의 글 차례, 3a-2): 범위는 앱이 정합니다. 참고 폴더에만 쓸 수 있는 권한 프로필, 네트워크 없음,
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
    // web: 웹 찾기·읽기만 켜요. Codex 의 web_search 는 OpenAI 쪽에서 도는 도구라 셸·샌드박스 네트워크는 닫힌 그대로예요.
    // 값은 'disabled'·'cached'·'indexed'·'live'(0.180 app-server 스키마의 WebSearchMode). 지금 웹을 보게 'live' 로 켜요.
    if (mode === 'summary' && web) iso.web_search = 'live';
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

const KIND = { readOnly: 0, workspaceWrite: 1 }; // 그 밖(전체 접근·바깥 샌드박스)은 2
const kindOf = (type) => KIND[type] ?? 2;
const ASKS = { untrusted: 0, 'on-request': 1, never: 2 };
const realDir = (p) => { try { return realpathSync(String(p)); } catch { return String(p).replace(/(.)\/+$/, '$1'); } };
/**
 * 이어 연 스레드에 남은 범위(opened: 이어 가기의 응답) 가운데 이 대화의 방식보다 넓은 칸을 좁힐 값. 넓은 칸이 없으면 null.
 * 넘기지 않은 칸은 Codex 가 스레드에 남은 값을 되살려요(0.180.0 thread_processor.rs). 샌드박스를 넘기면 네트워크·쓰기 폴더·임시 폴더가 통째로 내 설정대로 다시 정해지고,
 * 자동 검토자와 --add-dir 로 더한 폴더(runtimeWorkspaceRoots)는 따로 넘겨야 바뀌어요. 남은 것이 더 좁은 칸은 넓히지 않아요(정함 134).
 * mode: 이 대화의 방식 { sandbox, approvalPolicy, approvalsReviewer }(고르지 않았으면 지금 내 설정이 여는 값. 모르는 칸은 비움), config: 읽은 내 Codex 설정
 * moved: 자리를 막 옮겨 온 작업. 모르는 칸을 좁은 쪽으로 봐요. 아니면 전체 접근·묻지 않음이 남았을 때만 그렇게 보고, 그 밖에는 그대로 둬요
 */
export function overScope(opened, mode = {}, { config = null, cwd = '', moved = false } = {}) {
  const o = opened || {}, s = o.sandbox || {}, c = config || {}, own = c.sandbox_workspace_write || {}, out = {}, strict = moved || wideScope(o);
  const profile = !mode.sandbox && !!c.default_permissions && o.activePermissionProfile?.id === c.default_permissions; // 내 권한 프로필 그대로
  const outer = s.type === 'externalSandbox' && !moved; // Codex 를 띄운 쪽이 정한 샌드박스
  const want = mode.sandbox || (strict ? 'read-only' : ''), kind = kindOf(s.type), to = want && !profile && !outer ? kindOf(SANDBOX_TYPE[want]) : 2;
  const roots = [cwd, ...(Array.isArray(own.writable_roots) ? own.writable_roots : [])], inside = new Set(roots.map(realDir));
  const beyond = (list) => (Array.isArray(list) ? list : []).some((p) => !inside.has(realDir(p)));
  const added = (to < 2 || (profile && moved)) && beyond(o.runtimeWorkspaceRoots);
  const more = to < 2 && (added || (s.networkAccess === true && !(to === 1 && own.network_access === true))
    || (kind === 1 && (beyond(s.writableRoots) || (own.exclude_slash_tmp === true && s.excludeSlashTmp !== true) || (own.exclude_tmpdir_env_var === true && s.excludeTmpdirEnvVar !== true))));
  if (kind > to || more) out.sandbox = kind < to ? Object.keys(SANDBOX_TYPE).find((k) => SANDBOX_TYPE[k] === s.type) : want;
  if (added) out.runtimeWorkspaceRoots = roots;
  const policy = o.approvalPolicy, asks = mode.approvalPolicy || (strict ? 'on-request' : '');
  const mine = !mode.approvalPolicy && !!c.approval_policy && JSON.stringify(policy) === JSON.stringify(c.approval_policy); // 앱이 넘기지 않는 값(세세한 승인)도 내 설정 그대로면 됨
  if (asks && !mine && (ASKS[policy] ?? 3) > ASKS[asks]) out.approvalPolicy = asks;
  if (asks !== 'never' && reviewerOf(o.approvalsReviewer) === 'auto_review' && reviewerOf(mode.approvalsReviewer) !== 'auto_review') out.approvalsReviewer = 'user';
  return Object.keys(out).length ? out : null;
}
/** 좁히려던 만큼(over) 좁게 열렸는지(순수 함수). 네트워크·쓰기 폴더·검토자는 이제 새 작업을 열 때와 같은 값이라 보지 않아요 */
const stillOver = (opened, over) => (!!over.sandbox && kindOf(opened?.sandbox?.type) > kindOf(SANDBOX_TYPE[over.sandbox])) || (!!over.approvalPolicy && (ASKS[opened?.approvalPolicy] ?? 3) > ASKS[over.approvalPolicy]);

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
      const quiet = await holdGoal(s, threadId, signal); // 남은 범위로 목표가 돌지 않게. 다음 말이 범위를 맞춘 뒤 다시 켜요
      await s.request('thread/resume', { threadId, ...(cwd ? { cwd } : {}), ...quiet }, { signal, timeout: CODEX_TIMEOUTS.requestMs }).catch((e) => giveBackGoal(s, threadId, e));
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
          else {
            const why = turnWhy(params);
            reject(new CodexError(tr('agents.codex.turnFailed', { detail: whyTail(why) }), 'codex_turn', why));
          }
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
// 색인만 읽기(useStateDbOnly, 0.124부터). 그 앞 판이거나 판을 모르면 전처럼 읽습니다.
const canList = (s) => { const [major, minor] = String(s.version || '').split('.').map(Number); return major > 0 || minor >= 124; };
/**
 * 이 Mac 의 Codex 스레드 목록(최근에 쓴 것부터, 많아야 max 개). 한 건: { id, name, preview, cwd, updatedAt(초), ephemeral, parentThreadId … }
 * quick: Codex 의 색인만 읽습니다. 보통 읽기는 기록 파일까지 훑어 고치느라 스레드가 수천 개면 한 번에 CPU 를 2~3초 씁니다(0.180 실측, 색인만은 0.1초).
 * 색인만 읽었으면 돌려준 목록에 indexed 를 붙입니다.
 */
export async function listCodexThreads({ max = 3000, archived = false, quick = false } = {}) {
  const s = await getServer();
  const indexed = quick && canList(s);
  const out = [];
  let cursor = null;
  for (let page = 0; page < 40 && out.length < max; page++) {
    const r = await s.request('thread/list', { limit: 100, sortKey: 'updated_at', sourceKinds: LIST_SOURCES, ...(archived ? { archived: true } : {}), ...(indexed ? { useStateDbOnly: true } : {}), ...(cursor ? { cursor } : {}) }, info());
    out.push(...(Array.isArray(r?.data) ? r.data : []));
    cursor = r?.nextCursor || null;
    if (!cursor || !r?.data?.length) break;
  }
  return Object.assign(out.slice(0, max), indexed ? { indexed } : {});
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
    if (cursor || !unknownMethod(e)) throw e;
    const r = await s.request('thread/read', { threadId, includeTurns: true }, historyRead());
    return { turns: Array.isArray(r?.thread?.turns) ? r.thread.turns : [], cursor: null };
  }
}

// 내 Codex 설정의 샌드박스·승인 방식·자동 검토를 읽습니다(config/read, 값만 고름). 읽지 못하면 빈 값(넘기지 않으면 Codex 가 내 설정을 그대로 씀).
// 설정 읽기는 MCP 서버를 띄우지 않고 바로 답하므로 조회와 같은 시간만 기다립니다.
async function readOwnAccess(s, signal, see = null) {
  try {
    const config = (await s.request('config/read', {}, { timeout: CODEX_TIMEOUTS.infoMs, signal }))?.config;
    see?.(config);
    return ownAccess(config);
  } catch (e) {
    if (e?.code === 'aborted') throw e;
    return {};
  }
}

// Dev-only sim isolation (simHooks.mjs): the app's own safe values in place of the person's Codex config, like Claude's
// followedClaudeUserMode. Codex's 'auto' preset (workspace-write sandbox, approval on request) is what a person with no Codex config gets
// from the app's write profile, so the sim measures the same thing; the owner approves (no auto review). Never reads the person's config.
export const CODEX_SIM_ACCESS = Object.freeze({ ...codexPreset('auto'), approvalsReviewer: 'user' });

/** 따를 승인 값: 보통은 내 Codex 설정(readOwnAccess), sim 격리 훅이 켜져 있으면 설정을 읽지 않고 앱의 안전한 값(CODEX_SIM_ACCESS). see: 읽은 설정을 함께 볼 함수 */
export async function followedCodexAccess(s, signal, iso = testIsolation(), see = null) {
  if (iso) return { ...CODEX_SIM_ACCESS };
  return readOwnAccess(s, signal, see);
}

/**
 * 고르지 않은 칸에 쓸 값: config/read 의 내 설정에서
 * mode(승인 방식, codexOwnMode. folder 를 주면 그 폴더의 신뢰로 푼 값, codexTrust.mjs) · modeIn(다른 폴더의 값) · effort(model_reasoning_effort) · summary(model_reasoning_summary) · verbosity(model_verbosity).
 * effort·summary·verbosity 는 화면에 보이고 그대로 실행에 넘겨요(aiOptions.mjs topAiOptions). mode 는 보이기만 해요.
 * 설정에 없는 값은 ''(그러면 강도 보통·요약 끄기·길이 짧게). 읽지 못하면 mode 는 '', effort·summary·verbosity 는 앞서 읽은 값(없으면 ''). sim 격리 훅이 켜져 있으면 앱의 안전한 값(CODEX_SIM_ACCESS = 자동).
 */
const ownKept = new Map(); // 폴더 → 마지막으로 읽은 강도·요약·길이(잠깐 읽지 못한 사이 다른 값으로 바뀌지 않게. 승인 방식은 기억하지 않아요)
export async function codexOwnDefaults(folder = '') {
  if (testIsolation()) return { mode: 'auto', modeIn: () => 'auto', effort: '', summary: '', verbosity: '' };
  const none = { mode: '', modeIn: () => '', effort: '', summary: '', verbosity: '' };
  try {
    const server = await getServer();
    const c = (await server.request('config/read', {}, info()))?.config;
    if (!c || typeof c !== 'object') return { ...none, ...ownKept.get(folder) };
    // 모델 설정은 그 폴더에 따로 둔 .codex/config.toml(믿는 폴더만)까지 겹친 값. 승인 방식은 폴더의 신뢰로 푸는 codexFolderMode 가 내 설정에서 정해요.
    // 폴더의 설정만 읽지 못하면 승인 방식은 그대로 알려 주고, 강도·요약·길이는 앞서 읽은 값(없으면 내 설정)
    const layer = folder ? await folderConfig(server, folder).catch(() => null) : c;
    const own = layer || c, kept = layer ? null : ownKept.get(folder);
    const str = (v) => (typeof v === 'string' ? v : '');
    const got = { mode: codexFolderMode(c, folder), modeIn: (f) => codexFolderMode(c, f), effort: str(own.model_reasoning_effort), summary: str(own.model_reasoning_summary), verbosity: str(own.model_verbosity) };
    if (layer) ownKept.set(folder, { effort: got.effort, summary: got.summary, verbosity: got.verbosity });
    return { ...got, ...kept };
  } catch {
    return { ...none, ...ownKept.get(folder) };
  }
}

/** 내 Codex 설정의 샌드박스·승인 방식(흐름 작업 확인 카드가 "기본 설정"이 묻지 않는 방식인지 볼 때, flowGate). 읽지 못하면 null. */
export async function codexOwnAccess() {
  try { return await followedCodexAccess(await getServer()); } catch { return null; }
}

/** 앱에 추가한 도구 가운데 이 폴더의 내 대화에 실을 것. 내 Codex 에 이미 있는 이름은 빼고, 시험 격리(꺼 둔 것)에서는 이름만 비켜 가요 */
async function codexAppTools(server, cwd, signal, off) {
  if (!hasTools()) return null;
  if (off) return appTools({ cwd, signal, avoid: off.mcpServers });
  return appTools({ cwd, signal, ...codexOwn(await folderConfig(server, cwd, signal), ownSkills('codex', { env: process.env })) });
}
/** 스킬 폴더는 스레드가 아니라 app-server 하나에 걸려요. 차례마다 그 실행의 것으로 맞춰, 도구를 싣지 않는 실행(요약·질문)에는 보이지 않게 해요 */
async function setToolRoots(s, roots, signal) {
  const mark = JSON.stringify(roots);
  if (s.toolRoots === mark) return;
  try {
    await s.request('skills/extraRoots/set', { extraRoots: roots }, { timeout: CODEX_TIMEOUTS.infoMs, signal });
    s.toolRoots = mark;
  } catch (e) {
    if (e?.code === 'aborted') throw e;
    s.toolRoots = ''; // 걸렸는지 모르니 다음에 다시
    appLog.warn('codex', '앱 도구의 스킬 폴더를 걸지 못했어요', e); // hangul-ok: log line, not shown
    if (!roots.length && !unknownMethod(e)) throw e;
  }
}

/** 그 폴더에 따로 둔 설정(.codex/config.toml, 믿는 폴더만)까지 겹친 내 Codex 설정. 폴더를 받지 않는 옛 판이면 내 설정만 */
async function folderConfig(server, cwd, signal) {
  const read = params => server.request('config/read', params, { timeout: CODEX_TIMEOUTS.infoMs, signal });
  try {
    return (await read({ cwd }))?.config;
  } catch (e) {
    if (signal?.aborted || e?.code === 'aborted' || !/unknown field.*cwd|invalid params/i.test(String(e?.message))) throw e;
    return (await read({}))?.config;
  }
}

// 스레드 지침을 명시하면 Codex가 설정의 developer_instructions를 대체하므로 폴더의 값도 함께 적용합니다.
async function projectInstructions(server, cwd, note, signal) {
  const own = (await folderConfig(server, cwd, signal))?.developer_instructions;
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
  const env = { ...childEnv(), CODEX_HOME: args.codexHome, ...args.procs?.env }; // procs: 서비스 봇의 코드 일이 띄운 것을 끝날 때 끝내요(serviceBots/runProcs.mjs)
  const server = new CodexServer(bin, { wrap: (a) => ({ command: bin, args: a }), env, work: args.cwd, addGroup: args.procs?.addGroup });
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
        return args.onSession?.(id);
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
/**
 * 되돌리기 보관에 넘길 파일마다의 고칠 내용(undo.mjs keep 의 change) → [경로, { change }] 목록. 알림을 늦게 읽어도 이미 쓴 파일을 가려내게 해요.
 * 한 고침에서 옮겨 온 자리이면서 옮겨 간 자리인 파일(맞바꿈)은 옮겨 온 쪽으로 셈해요. 내용이 없으면 type 이 빔. at: 알림을 보낸 시각
 */
function editChanges(changes, at, cwd = '') {
  const full = (p) => (cwd ? resolve(cwd, p) : p), out = new Map([...editPaths(changes)].map((path) => [path, null]));
  for (const { path, kind, diff } of changes) {
    const to = kind?.move_path || '', type = kind?.type, base = { type, diff: String(diff ?? ''), at: Number(at) || 0 };
    if (!type || (type === 'update' && !base.diff && !to)) continue;
    for (const [at, role, other] of to ? [[path, 'from', to], [to, 'to', path]] : [[path, '', '']]) if (out.has(at) && !(role === 'from' && out.get(at))) out.set(at, { ...base, role, other: other && full(other) });
  }
  return [...out].map(([path, change]) => [path, { change: change || { type: '' } }]);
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
  if ((type !== 'add' && type !== 'delete') || !text) return text;
  // 새 파일·지운 파일은 첫 줄이 빈 파일과 견준 머리이고 그 뒤가 모두 +(지운 파일은 -) 줄일 때만 이미 비교로 봅니다.
  // 파일 내용 안에 "@@ -1 +1 @@" 같은 줄이 있거나 줄이 모두 -·+ 로 시작해도(YAML·Markdown 목록) 내용으로 읽어, 한 줄도 숨지 않게 해요.
  const [head, ...body] = text.replace(/\n$/, '').split('\n');
  const mark = type === 'add' ? '+' : '-';
  if ((type === 'add' ? /^@@ -0,0 \+1(?:,\d+)? @@$/ : /^@@ -1(?:,\d+)? \+0,0 @@$/).test(head) && body.length && body.every((l) => l.startsWith(mark))) return text;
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

// 그 호출의 조각(고친 파일은 파일마다 하나)에 무엇이 막았는지 적어 둬요(null 이면 지움)
const markBlocked = (feed, id, blocked, fileChanges = null) => {
  if (!id) return;
  feed?.toolInfo?.(id, { blocked });
  for (const i of (fileChanges?.get(id) || []).keys()) feed?.toolInfo?.(`${id}:${i}`, { blocked });
};

/**
 * stopping: 사람이 이 차례를 멈췄는지(실시간은 signal, 지난 기록은 차례의 interrupted). 멈춘 뒤 신호로 끊긴 명령은 실패가 아니라 "멈춤"으로 셉니다.
 */
// 협업 에이전트 호출이 연 첫 자식 대화(상세 창이 그 대화를 읽음, 설계 agent-activity P4). 기다리기(wait)는 여러 대화를 가리켜 두지 않아요.
const firstChild = (item) => (Array.isArray(item?.receiverThreadIds) ? item.receiverThreadIds.find((x) => typeof x === 'string' && x) || '' : '');

export function showCodexEvent(feed, method, params = {}, { cwd, onProgress, onEdit, onEditDone, fileChanges, stopping = null, onAsk = null, web = false } = {}) {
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
  // 자동 검토가 고침을 허용하거나 막음(규약의 ItemGuardianApprovalReviewCompletedNotification): 사람이 카드에 답한 때처럼 되돌리기 보관을 다시 보거나 기다림을 풀어요(undo.mjs keep)
  if (method === 'item/autoApprovalReview/completed') {
    const edit = params.targetItemId, status = params.review?.status;
    // 모르는 결과는 허용처럼 다시 봐요: 그사이 사람이 고친 글을 지우지 않게. 정말 막혔으면 뒤에 오는 고침의 결과가 기다림을 풀어요
    const how = ['denied', 'timedOut', 'aborted'].includes(status) ? { dropped: 'denied' } : { completionExpected: true, approved: true };
    // 사람이 아니라 자동 검토가 막은 일: 뒤에 오는 결과(declined·failed)를 "거절함"이 아니라 "막힘"으로(denyText.mjs blockedBy)
    if (edit && ['denied', 'timedOut'].includes(status)) markBlocked(feed, edit, 'review', fileChanges);
    else if (edit && status === 'approved') markBlocked(feed, edit, null, fileChanges); // 막았다가 다시 허용함: 그 뒤의 실패는 진짜 실패예요
    if (!edit || !status || status === 'inProgress' || params.action?.type !== 'applyPatch' || !onEditDone) return;
    // Codex 는 이 알림을 보낸 뒤 앱을 기다리지 않고 써요: 늦게 읽으면 이미 고친 파일일 수 있어 고칠 내용도 함께 넘겨요
    for (const [path, what] of editChanges(fileChanges?.get(edit) || (params.action.files || []).map((path) => ({ path })), params.completedAtMs, cwd)) onEdit?.(path, { ...how, edit, ...(how.dropped ? {} : what) });
    return;
  }
  if (method === 'turn/diff/updated') {
    if (onEditDone) for (const [path, edit, proof] of turnDiffProof(fileChanges, params, cwd)) onEdit?.(path, { edit, proof });
    return;
  }
  if (method === 'item/started') {
    if (isAsync(item)) return feed.part(); // 다 온 뒤에 질문 칸이나 글로(아래)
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
      if (isControlServer(item.server)) sayProgress(onProgress, 'agents.progress.control', {}, 'tool'); else sayProgress(onProgress, 'agents.progress.mcpTool', { server: item.server || 'MCP' }, 'tool');
      let args = '';
      try { args = item.arguments === undefined ? '' : JSON.stringify(item.arguments, null, 2); } catch {}
      const [label, target, group] = mcpStep(item.server || 'MCP', item.tool, item.arguments);
      return void feed.tool(item.id, { tool: 'mcp', label, target, group, input: args });
    }
    if (item.type === 'webSearch') {
      if (web) sayProgress(onProgress, 'agents.progress.webSearch', {}, 'tool');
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
      for (const [path, what] of editChanges(item.changes || [], params.startedAtMs, cwd)) onEdit?.(path, onEditDone ? { completionExpected: true, edit: item.id, ...what } : undefined);
      (item.changes || []).forEach((c, i) => {
        const output = c.kind?.move_path || c.path;
        const full = (p) => (cwd ? resolve(cwd, p) : p);
        const gone = c.kind?.type === 'delete';
        const path = output && !gone ? full(output) : '';
        const from = c.path && (gone || output !== c.path) ? full(c.path) : ''; // 지웠거나 옮긴 파일의 원래 자리: 폴더 견주기·되돌리기와 같은 파일로 셈
        feed.diff(`${item.id}:${i}`, base(output), codexChangeDiff(c), { path, from, created: c.kind?.type === 'add' });
      });
    }
    return;
  }
  if (method === 'item/completed') {
    if (item.type === 'reasoning') return feed.part();
    // 답을 기다리지 않는 질문·말: 부른 쪽이 질문 칸으로 옮기지 않았으면(onAsk) 글로 보이고 접지 않아요
    if (isAsync(item)) { if (!onAsk?.(item)) { feed.part(); if (feed.textAs) feed.textAs(item.id, codexReplyShown(item.text, { phase: item.phase }), { keep: true }); else feed.text(item.text); feed.part(); } return; }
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
      const status = item.status || (item.error ? 'error' : 'done');
      feed.toolDone(item.id, { status, output: out, images, ms: Number(item.durationMs) || 0 });
      // 컴퓨터 사용이 실패한 까닭(권한 없음·화면 잠김 등)은 그 줄에 사람 말로 한 줄. node_repl 은 컴퓨터 사용의 다른 통로라 함께 봐요
      const why = ['failed', 'error'].includes(status) && (isControlServer(item.server) || item.server === 'node_repl') ? controlFail(out) : '';
      if (why) feed.note?.(item.id, whyText(why));
      return;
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
      turnDiffEdit(fileChanges, params, changes, cwd);
      for (const [i] of changes.entries()) feed.toolDone(item.id + ':' + i, { status: item.status || 'done' });
      if (onEditDone && item.status === 'completed') for (const path of editPaths(changes)) onEditDone(path, item.id);
      // 거절됐거나(규칙·승인 방식이 막은 때도) 실패한 고침: 되돌리기 보관의 기다림을 풀어요(undo.mjs keep)
      const dropped = { declined: 'denied', failed: 'failed' }[item.status];
      if (onEditDone && dropped) for (const path of editPaths(changes)) onEdit?.(path, { dropped, edit: item.id });
    }
  }
}

const STARTS_CHILD = new Set(['spawnAgent', 'sendInput', 'resumeAgent', 'followupTask']); // 자식에게 일을 시키는 협업 호출
const CHILD_END = { completed: 'completed', shutdown: 'completed', notFound: 'stopped', interrupted: 'stopped', errored: 'failed', failed: 'failed' };
/**
 * Codex 의 보조 에이전트(자식 대화)들이 지금 도는지 그 칸에 붙여요. 맡기는 호출은 바로 끝나도 자식은 계속 일하므로, 자식 차례의 시작·끝과
 * 협업 호출이 알려 주는 agentsStates({ 대화 번호: { status } })로 상태를 정해요. 칸 번호 → feed.task({ id: 자식 대화 번호, state }).
 */
export function codexChildren(feed, onState = null, whyOf = null) {
  const kids = new Map(); // 자식 대화 번호 → { part, state: ''·running·completed·stopped·failed, turn: 도는 차례의 번호(모르면 '') }
  const set = (child, state) => {
    const k = kids.get(child);
    if (!k || k.quiet || k.state === state) return;
    k.state = state;
    feed.task(k.part, { id: child, state });
    const why = (state === 'stopped' && whyOf?.(child)) || ''; // 앱이 멈춘 까닭: 그 줄에 한 번
    if (state !== 'running') { k.turn = ''; feed.toolDone(k.part, { status: state === 'completed' ? 'done' : state === 'stopped' ? 'stopped' : 'error' }); }
    if (why) feed.note(k.part, why);
    onState?.(child, state, why);
  };
  return {
    has: (child) => kids.has(child),
    part: (child) => kids.get(child)?.part,
    /** 자식을 그 칸에 이음. running: 이 호출이 자식에게 일을 시킴 · quiet: 상태를 붙이지 않는 칸(기다리기) */
    link(child, part, { running = false, quiet = false } = {}) { kids.set(child, { part, state: '', quiet }); if (running) set(child, 'running'); },
    event(child, method, params) {
      if (method === 'turn/started') { if (kids.has(child)) kids.get(child).turn = params?.turn?.id || ''; set(child, 'running'); }
      if (method === 'turn/completed') set(child, CHILD_END[params?.turn?.status] || 'completed');
    },
    /** 협업 호출이 알려 준 자식들의 상태 */
    states(map) { for (const [child, x] of Object.entries(map && typeof map === 'object' ? map : {})) if (kids.has(child) && kids.get(child).state && CHILD_END[x?.status]) set(child, CHILD_END[x.status]); },
    /** 차례가 끝남: 끝났다는 소식이 없던 자식을 그 차례가 끝난 모습(completed·stopped·failed)으로 */
    settle(state = 'completed') { for (const [child, k] of kids) if (k.state === 'running') set(child, state); },
    /** 지금 도는 자식들 → [{ child, part, turn }] */
    running: () => [...kids].filter(([, k]) => k.state === 'running').map(([child, k]) => ({ child, part: k.part, turn: k.turn || '' })),
    turn: (child) => kids.get(child)?.turn || '',
    /** 다른 칸이 이어서 맡음: 이 칸은 끝난 것으로 두고 더 따라가지 않음 */
    unlink(child) { if (kids.get(child)?.state === 'running') set(child, 'completed'); kids.delete(child); },
  };
}

/** 스레드 하나의 도는 차례를 멈추고, 끝났다는 소식까지 기다려요 → 그 차례의 끝(interrupted: 멈춤. 닿기 전에 스스로 끝났으면 completed 등이나 'gone'). 소식이 없으면 false. most: 기다릴 ms */
async function haltThread(s, threadId, turnId, most = CODEX_TIMEOUTS.haltMs) {
  let on, timer;
  const ended = new Promise((resolve) => {
    on = (method, params) => { if (method === 'turn/completed' && params.threadId === threadId) resolve(params.turn?.status || 'gone'); };
    timer = setTimeout(() => resolve(false), most);
    timer.unref?.();
    s.listeners.add(on);
  });
  try {
    await s.request('turn/interrupt', { threadId, turnId }, { timeout: most });
    return await ended;
  } catch (e) {
    if (/no active turn|not found|not loaded/i.test(String(e?.message))) return 'gone'; // 멈추라고 하는 사이에 끝남
    throw e;
  } finally { clearTimeout(timer); s.listeners.delete(on); }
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
// images: 일하는 중에 보낸 말에 붙인 그림 경로(첫 말처럼 localImage 항목으로, soloRunner.steer)
export function codexSteerParams(threadId, turnId, text, clientUserMessageId = '', skills = [], images = []) {
  return { threadId, expectedTurnId: turnId, input: codexInput('chat', String(text), images.filter((p) => typeof p === 'string' && p.startsWith('/')), skills), ...(clientUserMessageId ? { clientUserMessageId } : {}) };
}

// 목표(#11)의 차례가 끝난 뒤 Codex 가 다음 차례를 이어 시작하는지 기다리는 시간
// 목표가 아직 진행 중(active)일 때만 기다립니다(목표를 이뤘거나 멈췄다는 goal/updated 가 오면 바로 끝냄). Codex 가 다음 차례를 시작하기까지
// 몇 초 걸리는 일이 있어 넉넉히 둡니다(짧으면 그 차례를 놓쳐 승인이 끝난 실행의 함수로 물어짐).
export const GOAL_NEXT_MS = 10000; // 내 말 뒤에 이어지는 목표를 기다리는 시간은 CODEX_TIMEOUTS.goalMs
// 이 앱이 계획 모드로 돌린 스레드(멈춤·오류로 끝나 access 를 적지 못한 경우에도 다음 보통 차례에 default 를 다시 넘기게, 메모리만)
const plannedThreads = new Set();

/** 화면에 보일 목표. 이어 여는 동안 앱이 멈춰 둔 것은 다음 말에 이어지므로 진행 중으로 보여요(사람이 멈춘 것으로 보이지 않게) */
const goalView = (threadId, g) => (g && typeof g.objective === 'string' ? { objective: g.objective.slice(0, 4000), status: goalHeld(threadId, g) ? 'active' : String(g.status || '') } : null);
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
  if (action === 'clear') {
    const turn = s.goals.own.get(threadId);
    await s.request('thread/goal/clear', { threadId: String(threadId) }, info());
    forgetGoal(threadId);
    if (turn) await haltThread(s, threadId, turn).catch(() => {}); // 지운 목표의 차례가 아직 돌면 그것도
    return null;
  }
  if (action === 'set') return goalView(threadId, (await s.request('thread/goal/set', { threadId: String(threadId), objective: String(objective).slice(0, 4000), origin: 'user', status: 'active' }, info()))?.goal);
  try {
    return goalView(threadId, (await s.request('thread/goal/get', { threadId: String(threadId) }, { ...info(), touch: false }))?.goal);
  } catch (e) {
    if (/not found|not loaded|unknown thread/i.test(String(e?.message))) return null;
    throw e;
  }
}

const SANDBOX_POLICY = { 'read-only': { type: 'readOnly', networkAccess: false }, 'workspace-write': { type: 'workspaceWrite', networkAccess: false }, 'danger-full-access': { type: 'dangerFullAccess' } };
/** 차례에 실어 보낼 샌드박스(turn/start.sandboxPolicy). 작업 폴더 쓰기는 Codex 가 스레드를 열 때처럼 내 설정(sandbox_workspace_write)의 폴더·네트워크를 함께 넣어요 */
export function sandboxPolicy(sandbox, config = null) {
  const own = sandbox === 'workspace-write' && config?.sandbox_workspace_write;
  if (!own || typeof own !== 'object') return SANDBOX_POLICY[sandbox];
  return {
    ...SANDBOX_POLICY[sandbox], networkAccess: own.network_access === true,
    writableRoots: (Array.isArray(own.writable_roots) ? own.writable_roots : []).filter((x) => typeof x === 'string'),
    excludeTmpdirEnvVar: own.exclude_tmpdir_env_var === true, excludeSlashTmp: own.exclude_slash_tmp === true,
  };
}
/** 떠 있는 스레드를 내려놓지 않고 다음 차례에 실어 바꿀 값(순수 함수). 좁히는 것이거나 지금 방식을 알 수 없으면 null(내려놓고 다시 이어 가 확실히 좁혀요) */
export function liveAccess(opened, want, config = null) {
  const sandbox = Object.keys(SANDBOX_TYPE).find((k) => SANDBOX_TYPE[k] === opened?.sandbox?.type);
  if (!sandbox || !POLICIES.has(opened.approvalPolicy)) return null;
  const auto = reviewerOf(opened.approvalsReviewer) === 'auto_review';
  if (widerThan({ access: { sandbox, approvalPolicy: opened.approvalPolicy }, auto }, { access: want, auto: want.approvalsReviewer ? reviewerOf(want.approvalsReviewer) === 'auto_review' : auto })) return null;
  return {
    ...(want.sandbox && want.sandbox !== sandbox ? { sandboxPolicy: sandboxPolicy(want.sandbox, config) } : {}),
    ...(want.approvalPolicy ? { approvalPolicy: want.approvalPolicy } : {}), ...(want.approvalsReviewer ? { approvalsReviewer: want.approvalsReviewer } : {}),
  };
}
/** 떠 있던 스레드는 이어 가기의 모델·강도·속도도 받지 않아요. 고른 것과 다르게 열렸으면 차례에 실을 값(순수 함수) */
export function liveTune(opened, { model = '', effort = '', serviceTier = '' } = {}) {
  const off = (key, value) => !!value && !!opened && Object.hasOwn(opened, key) && opened[key] !== value;
  return { ...(off('model', model) ? { model } : {}), ...(off('reasoningEffort', effort) ? { effort } : {}), ...(off('serviceTier', serviceTier) ? { serviceTier } : {}) };
}
/** 말을 시작하기 전에 묻는 것(설정·목표): 한 번 답이 없었으면 그 뒤의 것은 짧게만 기다려요(하나에 20초씩 더해지지 않게) */
const brisk = (s) => {
  let most = Infinity;
  return { request: (method, params, o) => s.request(method, params, { ...o, timeout: Math.min(o.timeout, most) }).catch((e) => { if (e?.code === 'codex_timeout') most = 1000; throw e; }) };
};
/** 진행 중인 목표를 멈춤. 읽지 못했거나 멈추지 못했으면(두 번 해 봄) false(must 면 오류). 멈추기 전에 적어 두어, 답을 듣지 못했어도 다음에 앱이 멈춘 것을 알아요 */
async function pauseGoal(s, threadId, signal, must) {
  for (let again = true; ; again = false) {
    try {
      const goal = (await s.request('thread/goal/get', { threadId }, { ...info(), signal }))?.goal;
      if (goalHeld(threadId, goal)) return true;
      if (goal?.status !== 'active') { forgetGoal(threadId); return true; }
      noteGoal(threadId);
      // 기다리다 멈춰도 뒤늦게 온 답으로 적은 것을 좁혀요
      const sent = s.request('thread/goal/set', { threadId, origin: 'automatic', status: 'paused' }, info()).then((r) => noteGoal(threadId, r?.goal?.updatedAt ?? null));
      sent.catch(() => {});
      await untilAbort(sent, signal);
      return true;
    } catch (e) {
      if (e?.code === 'aborted') throw e;
      if (unknownMethod(e) || /goals feature is disabled/i.test(String(e?.message))) return true; // 목표가 없는 판
      if (!again && must) throw e;
      if (!again) return false;
    }
  }
}
/**
 * 진행 중인 목표가 있는 작업은 이어 여는 순간(thread/resume 의 답 바로 뒤) Codex 가 스스로 차례를 시작해요(0.180.0 ext/goal continue_if_idle).
 * 남은 범위를 보고 좁히기 전에 돌지 않게 먼저 멈춰요. 말이 시작되기 전에 끝났으면(오류·멈춤·앱을 끔) 적어 둔 것(codexGoals.mjs)을 보고 다음 말에서 다시 켜요.
 * → 이어 열 때 더 넘길 값. 멈추지 못했으면 말을 막지 않고 목표 기능만 끄고 열어요(0.128~0.180 모두 스레드의 features.goals 를 봄). 떠 있는 동안 꺼진 채라 다음 말에서 내려놓고 다시 켜요
 */
async function holdGoal(s, threadId, signal, { config, ask = brisk(s), must = false } = {}) {
  const held = await pauseGoal(ask, threadId, signal, must);
  if (held && (!s.goalless.has(threadId) || await holdsWork(s, threadId))) return {};
  // 내려놓지 못했으면 목표가 꺼진 채 떠 있는 그대로라, 적어 둔 채로 다음 말에서 다시 해요
  const down = held && await s.request('thread/unsubscribe', { threadId }, { ...info(), signal }).then(() => true, (e) => { if (e?.code === 'aborted') throw e; return false; });
  if (!held) s.goalless.add(threadId); else if (down) s.goalless.delete(threadId);
  return { config: { ...config, features: { ...config?.features, goals: held } } };
}
/**
 * 목표를 멈추지 못한 채 이 말도 이어 가지 못하면(다른 범위로 떠 있음), 고른 방식보다 넓게(over: overScope 의 답) 도는 목표의 차례를 끊어요. 사람이 시킨 차례는 끊지 않아요.
 * 끊기만 하면 Codex 가 곧 다음 차례를 같은 범위로 시작해요(0.180.0 on_thread_idle). 다음 차례부터 쓸 범위를 먼저 좁혀 둬요(0.150.0 부터 있음. 0.130.0 은 끊으면 목표가 스스로 멈춰, 다음 말에서 켜게 적어 둬요).
 * 끊으라는 말이 닿기 전에 그 차례가 스스로 끝나면 끊긴 것이 아니라 목표도 멈추지 않고, 다음 차례가 이미 넓게 시작했을 수 있어요. 정말 끊긴 것(interrupted)을 볼 때까지 다음 차례를 다시 끊어요.
 * 모두 더해 CODEX_TIMEOUTS.cutMs 까지만 하고, [멈춤](signal)이나 새 말(goals.said)이 오면 그만둬요. 끊긴 것을 못 본 차례는 goals.wide 에 남아 다음 말이 다시 봐요(endWideTurn). opened: 그 차례의 범위
 */
async function cutGoalTurn(s, threadId, over, config, ask, opened, signal = null) {
  s.goals.later.delete(threadId);
  if (!over) return;
  const { sandbox, approvalPolicy, approvalsReviewer } = over, me = {}, until = Date.now() + CODEX_TIMEOUTS.cutMs, left = (ms) => Math.max(1, Math.min(ms, until - Date.now()));
  s.goals.cutting.set(threadId, me);
  const mine = () => s.goals.cutting.get(threadId) === me, goes = () => !!s.proc && s.goals.active.has(threadId) && mine();
  const soon = { request: (method, params, o) => ask.request(method, params, { ...o, timeout: left(o.timeout) }) };
  const low = { threadId, ...(sandbox ? { sandboxPolicy: sandboxPolicy(sandbox, config) } : {}), ...(approvalPolicy ? { approvalPolicy } : {}), ...(approvalsReviewer ? { approvalsReviewer } : {}) };
  let safe = false, was = ''; // safe: 이제부터 시작하는 차례는 넓지 않음 · was: 끊으려 했지만 이미 끝난 차례
  for (let i = 0; i < 5 && Date.now() < until && goes() && !signal?.aborted; i += 1) {
    // 좁히면 스레드의 범위만 보고는 도는 차례가 넓은지 알 수 없어, 그 전에 적어 둬요(사람이 끼어든 차례도, 도는 차례를 몰라도: 내려놓은 사이에 시작했을 수 있음)
    s.goals.wide.set(threadId, { turn: turnNow(s, threadId), opened });
    safe ||= await soon.request('thread/settings/update', low, info()).then(() => true, (e) => { appLog.warn('codex', '목표의 다음 차례를 좁히지 못했어요', e); return false; }); // hangul-ok: log line, not shown
    if (!safe && i && mine()) safe = await pauseGoal(soon, threadId, null, false);
    const turn = mine() && !signal?.aborted ? await nextGoalTurn(s, threadId, was, left(3e3)) : '';
    if (!turn || !mine() || signal?.aborted) break;
    s.goals.wide.set(threadId, { turn, opened });
    noteGoal(threadId);
    const how = await haltWide(s, threadId, turn, left(CODEX_TIMEOUTS.haltMs));
    if (!mine()) return;
    // 그 차례가 그사이 띄운 명령도(차례를 끊어도 따로 돎)
    for (const id of commandFamily(s, threadId)) await untilAbort(s.commands.endAll(id), AbortSignal.timeout(left(CODEX_TIMEOUTS.infoMs))).catch(() => {});
    if (safe && how === 'interrupted') return;
    was = how ? turn : '';
  }
  // 사람이 시킨 차례가 도는 중이면 그 차례가 끝난 뒤 목표가 넓게 이어 가지 않게 그때 다시 봐요(그 전에 새로 시킨 말이 있으면 그 말이 정함)
  if (!safe && goes() && s.commands.turning.has(threadId) && !s.goals.own.has(threadId)) s.goals.later.set(threadId, () => { cutGoalTurn(s, threadId, over, config, ask, opened).catch(() => {}); });
}
/** 그 스레드에서 지금 도는 차례의 번호(없으면 '') */
const turnNow = (s, threadId) => (s.commands.turning.get(threadId) || '').slice(String(threadId).length + 1);
/** 목표의 차례를 끊어 봐요 → 그 차례의 끝(haltThread). 다른 차례가 돈다는 오류면 'other'(그 차례는 이미 끝남), 그 밖의 오류나 답이 없으면 아직 돌 수 있어 false */
const haltWide = (s, threadId, turn, most) => haltThread(s, threadId, turn, most).catch((e) => {
  appLog.warn('codex', '넓게 도는 목표의 차례를 끊지 못했어요', e); // hangul-ok: log line, not shown
  return /expected active turn id/i.test(String(e?.message)) ? 'other' : false;
});
/**
 * 말을 보내기 전에, 앞선 말이 끊지 못한 넓은 차례(goals.wide)가 아직 돌면 다시 끊어요 → 보내도 되는지.
 * 도는 차례가 있으면 말이 그 차례에 들어가고(0.180.0 start_or_steer_turn) 그 차례는 시작할 때의 범위 그대로인데, 스레드의 범위는 이미 좁혀져 이어 연 답으로는 알 수 없어요. 사람이 끼어든 차례는 끊지 않아요.
 * 목표의 차례를 모르면 Codex 에 물어, 쉬고 있으면 적어 둔 것을 지우고 보내요(다음 말부터는 묻지 않음)
 */
async function endWideTurn(s, threadId, signal) {
  const until = Date.now() + CODEX_TIMEOUTS.haltMs;
  let ok = false;
  for (let i = 0; !ok && i < 3 && Date.now() < until && !signal?.aborted; i += 1) {
    const wide = s.goals.wide.get(threadId), turn = s.goals.own.get(threadId);
    ok = !wide || (!turn && !await turnRuns(s, threadId, signal)); // 끊겼거나 스스로 끝났고, 다른 차례도 돌지 않음
    if (ok || !turn) break;
    wide.turn = turn;
    ok = ['interrupted', 'gone'].includes(await haltWide(s, threadId, turn, Math.max(1, until - Date.now())));
  }
  if (!ok || signal?.aborted) return false;
  s.goals.wide.delete(threadId);
  for (const id of commandFamily(s, threadId)) await s.commands.endAll(id); // 그 차례가 띄운 명령도
  return true;
}
/** 그 스레드에서 차례가 도는지 Codex 에 물어봐요. 내려놓았다 다시 여는 사이의 시작·끝 소식은 오지 않아 적어 둔 것만으로는 몰라요. 답이 없으면 돈다고 봐요 */
const turnRuns = (s, threadId, signal) => s.request('thread/read', { threadId, includeTurns: false }, { ...info(), signal }).then((r) => !['idle', 'notLoaded', 'systemError'].includes(r?.thread?.status?.type), () => true);
/** 목표가 스스로 시작해 도는 차례(이미 끝난 was 는 아님). 차례와 차례 사이면 다음 차례를 잠깐 기다려요. 목표가 멈췄거나 사람이 시킨 차례가 도는 중이면 '' */
function nextGoalTurn(s, threadId, was, most) {
  const now = () => {
    const own = s.goals.own.get(threadId);
    if (own && own !== was) return own;
    return s.goals.active.has(threadId) && (own || !s.commands.turning.has(threadId)) ? null : '';
  };
  const got = now();
  if (got !== null) return got;
  return new Promise((resolve) => {
    const done = (turn) => { clearTimeout(timer); s.listeners.delete(look); resolve(turn); };
    const look = () => { const turn = now(); if (turn !== null) done(turn); };
    const timer = setTimeout(done, most, '');
    s.listeners.add(look);
  });
}
/** 내 말이 시작됐으면 멈춰 둔 목표를 다시 켜요(그 차례가 끝나면 Codex 가 이어 감). 읽거나 켜지 못하면 다음 말에서 다시 해요. 그사이 사람이 멈추거나 이루거나 바꾼 목표는 그대로 둬요 */
async function releaseGoal(s, threadId, signal = null, gone = () => false) {
  if (!goalNoted(threadId)) return;
  try {
    const goal = (await s.request('thread/goal/get', { threadId }, info()))?.goal;
    if (gone() || (signal?.aborted && signal.reason === 'user')) return; // 그사이 그 말의 실행이 끝났거나(보일 곳이 없음) 멈춤(restGoal)
    if (goalHeld(threadId, goal)) await s.request('thread/goal/set', { threadId, origin: 'automatic', status: 'active' }, info());
    forgetGoal(threadId);
  } catch {}
}
/** 사람이 도는 차례를 멈추면 목표도 멈춰요(Codex 앱과 같음). 차례만 끊으면 목표는 진행 중으로 남아, 다음 말의 답이 끝난 뒤 저절로 다시 돌아요(0.180.0) */
function restGoal(s, threadId) {
  if (!goalNoted(threadId) && !s.goals.active.has(threadId)) return;
  forgetGoal(threadId);
  s.request('thread/goal/set', { threadId, origin: 'user', status: 'paused' }, info()).catch((e) => appLog.warn('codex', '멈춘 말의 목표를 멈추지 못했어요', e)); // hangul-ok: log line, not shown
}
/** 이어 열기가 오류로 끝났으면(다른 앱이 열어 둠 등) 그 앱에서 돌던 목표가 멈춘 채 남지 않게 바로 다시 켜요. 답을 듣지 못했거나 이 Codex 에 떠 있으면 남은 범위로 돌 수 있어 다음 말에 맡겨요 */
async function giveBackGoal(s, threadId, e) {
  if (goalNoted(threadId) && !['aborted', 'codex_timeout', 'codex_exit'].includes(e?.code)) {
    const here = await s.request('thread/loaded/list', {}, info()).then((r) => r?.data, () => null);
    if (Array.isArray(here) && !here.includes(threadId)) await releaseGoal(s, threadId);
  }
  throw e;
}
/** 그 대화에서 뒤에 도는 것(띄워 둔 명령·보조 에이전트)이 있는지. 목록을 못 읽으면 있다고 봐요 */
async function holdsWork(s, threadId) {
  if ([...s.late].some((run) => run.thread() === threadId)) return true;
  for (const id of commandFamily(s, threadId)) if (await s.commands.list(id).then((rows) => rows.length > 0, () => true)) return true;
  return false;
}
/** 계획을 승인한 뒤 이어지는 차례를 열 방식(순수 함수). 모르는 칸은 좁게. within: 남의 글이 든 차례면 그 차례보다 넓히지 않아요 */
export function planGoAccess(to, within = null) {
  const go = { sandbox: to.sandbox || 'read-only', approvalPolicy: to.approvalPolicy || 'on-request' };
  if (!within) return go;
  const low = narrowerAccess(go, within);
  return { sandbox: low.sandbox, approvalPolicy: low.approvalPolicy };
}
/** 계획 승인 카드의 "승인한 뒤" 선택지: 지금 고른 승인 방식의 이름(go: 이어서 돌 방식), 그것이 아니면 알아서 판단도 */
export function codexPlanChoices(go = {}) {
  const own = go.sandbox ? codexOwnMode({ sandbox_mode: go.sandbox, approval_policy: go.approvalPolicy }) : '';
  const preset = (value) => CODEX_MODES.find((m) => m.value === value), auto = preset('auto');
  return [[`plan-${own || 'now'}`, own ? codexOwnLabel(own) : tr('agents.codex.planNow'), preset(own)?.desc || ''], ...(own === 'auto' ? [] : [['plan-auto', auto.label, auto.desc]])];
}
// 계획 승인 카드를 닫은 까닭(AbortSignal reason): 카드가 떠 있는 동안 보낸 말을 계획에 고칠 점으로 받음. 메인은 이 까닭이면 멈춤이 아니라 [계속 계획]으로 적어요(main.mjs waitForApproval).
export const PLAN_FEEDBACK = 'plan-feedback';
// 카드가 떠 있는 사이 앞 차례가 끝나 다른 카드로 이어 물음(AbortSignal reason): 앞 답의 승인 칸은 남기지 않아요(orchestrator.approvalFor)
export const CARD_MOVED = 'card-moved';
// 승인 카드가 닫힌 까닭 → 메인 waitForApproval 의 how: 계획에 고칠 점으로 닫은 것은 [계속 계획](feedback, 칸은 거절 'deny'), 그 밖은 멈춤(abort, 칸은 'stopped')
export const approvalAbortHow = (signal) => (signal?.reason === PLAN_FEEDBACK ? 'feedback' : 'abort');
// 계획을 승인한 뒤 보통 모드로 보내는 말(Codex 앱의 "이 계획대로 구현"과 같은 뜻)
export const CODEX_PLAN_GO = '담당자가 위 계획을 승인했습니다. 계획대로 진행해 주세요.'; // hangul-ok: AI-facing text the model reads

/** 방 하나의 Codex 스레드에서 한 번 작업을 시킵니다. */
/** threadAccess: 이어 갈 스레드를 만들거나 마지막으로 이어 갈 때 쓴 승인 방식(방 상태에 저장된 값, 모르면 undefined). noRecord: 기록을 남기지 않는 일회용 스레드로만. */
// approvalNow: 지금 고른 승인 방식 { approval, collab } 을 읽는 함수(남의 글이 없는 내 대화만). 도는 중에 넓혔으면 남은 승인 요청에 그 방식대로 답해요(modeSwitch.mjs).
// pickedNow: 같은 것을 남의 글이 든 대화에서도 읽는 함수. 계획을 승인할 때만 써요.
// noRemember: 남의 글이 든 차례인지(함수면 물을 때마다 봄). 이 차례가 띄우거나 일을 시킨 보조 에이전트에 표시로 남아요(codexOrigin.mjs).
// onTook({ ids, at }): 이 차례가 그 보조 에이전트들의 결과를 받아 답함(ids 가 비면 그때까지 끝난 것 모두).
// onMode({ access, plan, own, picked }): 도는 차례가 실제로 열린 방식. 계획을 승인하면 그때 고른 방식(picked)과 함께 다시 알려요.
// askLater({ questions, signal, answered, reopened }): 답을 기다리지 않는 질문(codexAsk.mjs)을 이 차례와 따로 묻는 함수. 고른 답은 부른 쪽이 다음 말로 보내요. answered(답 | null) → 닫은 질문 칸 · reopened() → 다시 기다리는 질문 칸
// masked: 이 말이 비밀 값을 가려 남긴 답인지 · answerTo: 질문 카드의 답이면 그 질문의 번호(codexAsk.mjs messageNo). 끼워 넣는 말은 send(글, 번호, { masked, onFate, answerTo })
// owner: 이 차례를 돌리는 작업(홈 대화·채널)과 계정(조정부의 codexBy). 띄워 둔 명령의 주인이 돼요
// onElicit: MCP 서버의 입력 폼(#19)을 화면에 묻는 함수(내 비공개 대화에서만). 없으면 칸이 있는 입력 요청은 거절합니다.
async function runCodexOnce({ mode = 'chat', channelChat = false, cwd, prompt, sessionFallbackPrompt = '', system, threadId, threadAccess, model, aiOptions, askApproval, askUser, onEdit, onEditDone, onElicit = null, readDirs = [], images = [], skills = [], onProgress, onPart, onSteer, onSession, onTurnStarted, onTurn = null, signal, work = false, fresh = false, noRecord = false, foreign = false, op = '', reviewTarget = null, onContextCompacted = null, mine = false, botRun = false, botForced = false, ownerMcp = null, askMcp = null, late = null, approvalNow = null, pickedNow = null, onMode = null, noRemember = false, onTook = null, askLater = null, masked = false, answerTo = '', owner = undefined, memoryFile = '', onGoal = null, web = false }, s) {
  // op: 앱 명령으로 부른 Codex 기능(내 비공개 대화에서만). compact: thread/compact/start, review: review/start(아직 커밋하지 않은 변경, 인자가 있으면 그 지시로),
  // goal: thread/goal/set(#11, 목표를 정하면 Codex 가 그 목표로 차례를 스스로 시작함, 빈 CODEX_HOME 실측), 그 밖은 보통 요청.
  const special = mode === 'chat' && (op === 'compact' || op === 'review' || op === 'goal') ? op : '';
  if (special === 'goal' && !String(prompt || '').trim()) throw new CodexError(tr('agents.codex.goalNeeded'), 'codex_op');
  if (special === 'compact' && !threadId) throw new CodexError(tr('agents.codex.nothingToCompact'), 'codex_op');
  // late(이 실행이 끝난 뒤에도 도는 보조 에이전트를 맡을 곳, codexLate.mjs)로 넘기면 물을 곳·고친 파일·조각이 그쪽으로 가요(keepLate). signal: 카드를 닫는 신호
  const moved = new AbortController(); // 앞 차례가 끝나 이어서 물을 곳으로 넘어감
  let ports = { askApproval, askUser, onElicit, onEdit, onEditDone, onPart, signal, moved: moved.signal };
  let slot = null; // late 가 준 자리({ ports, waiting, state, gone, over })
  const asked = new Map(); // 지금 사람의 답을 기다리는 보조 에이전트 → 떠 있는 카드 수
  const ends = new Map(); // 보조 에이전트 → 끝나면 그 카드를 닫는 신호
  const endOf = (child) => { if (child && !ends.has(child)) ends.set(child, new AbortController()); return child ? ends.get(child).signal : null; };
  const anySignal = (...list) => { const on = [...new Set(list.filter(Boolean))]; return on.length > 1 ? AbortSignal.any(on) : on[0]; };
  // 카드가 떠 있는 사이 앞 차례가 끝나면(닫힌 것이지 거절이 아님) 맡은 곳에서 이어서 물어요. child: 묻는 보조 에이전트
  const asking = async (put, refused, child = '') => {
    for (;;) {
      const p = ports, ended = endOf(child);
      const by = anySignal(p.signal, p.moved, ended);
      asked.set(child, (asked.get(child) || 0) + 1);
      slot?.waiting(child, true);
      let r;
      try { r = await put(p, by); } finally {
        const left = asked.get(child) - 1;
        if (left) asked.set(child, left); else { asked.delete(child); slot?.waiting(child, false); }
      }
      if (p === ports || !(p.signal?.aborted || p.moved?.aborted) || ended?.aborted || !refused(r)) return r;
    }
  };
  // 승인 카드는 이 실행이 멈추면 닫혀요. 카드마다 따로 닫을 까닭이 있으면(계획 카드의 고칠 점, PLAN_FEEDBACK) 둘 중 먼저 온 것으로 닫혀요(까닭도 그대로).
  const approve = (req, child) => asking((p, by) => (by?.aborted ? 'deny' : p.askApproval({ ...req, signal: anySignal(by, req.signal) })), (r) => r === 'deny', child);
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
  // reviewer 'user'([묻고 실행]·서비스 봇): 이어 가는 스레드를 견줄 때도 같은 값으로 봐요
  let myConfig = null; // 읽은 내 Codex 설정(차례에 실을 샌드박스의 쓰기 폴더·네트워크)
  let stand = {}; // own 에 없는 칸을 Codex 가 여는 값(견줄 때만 씀)
  const early = brisk(s);
  const own = mode === 'chat' || brief ? await followedCodexAccess(early, signal, testIso, (config) => { stand = codexStand(config, cwd); myConfig = config; }) : {};
  stand = { ...stand, ...own };
  if (mode === 'chat' && aiOptions?.reviewer === 'user' && own.approvalsReviewer !== 'user') own.approvalsReviewer = 'user';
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
  // 앱에 추가한 도구: 내가 시킨 대화·흐름 작업에만(질문·요약·서비스 봇에는 싣지 않음)
  const tools = mode === 'chat' && !botRun ? await codexAppTools(early, cwd, signal, testIso ? extras : null) : null;
  await setToolRoots(s, codexRoots(tools), signal);
  const threadOptions = withCodexTools(codexThreadOptions({ mode, cwd, system: threadSystem, model, readDirs: tools ? [...readDirs, ...toolDirs(tools)] : readDirs, extras, aiOptions, work, own, noRecord, mine: brief, botRun, ownerMcp: botRun ? ownerMcp : null, askMcp, web, testIsolate: testIso }), tools, { version: s.version });
  const scope = { work, cwd, approval: aiOptions?.approval || '', own, mine: brief, readWork: work === true && workReadOnly(aiOptions?.approval, own) };
  const fileChanges = new Map(); // itemId -> 바꿀 파일과 diff (승인 창에 보여 주려고 보관)
  const cards = new Set(); // 승인 카드가 떠 있는 항목 번호
  const memory = mode === 'chat' ? memoryFileWrite(memoryFile) : null; // 앱이 적으라고 시킨 기억 파일(memoryFile.mjs)
  const blocked = []; // 거절한 요청(질문 조사). 있으면 답을 올리기 전에 담당자가 확인합니다.
  let feed = null; // 진행 조각(내 AI 창에만 보임)
  let usage = null; // 대화의 크기: { used, window } (토큰)
  let turnMode = {}; // 도는 차례가 실제로 열린 방식 { sandbox, approvalPolicy }
  let planned = false; // 계획 모드로 돌렸는지(다음 실행이 보통 모드를 다시 넘기게 access 에 적음. 계획하는 동안은 기억 파일도 묻고 적음)

  const ask = async (method, params, child, who) => {
    const d = describeApproval(method, params, fileChanges, cwd, startedText(params));
    // "다시 묻지 않기"는 고른 저장 위치가 없습니다(Codex 가 정함). 승인 카드가 선택지를 보이려면 onRule 이 있어야 해서 빈 함수를 넘깁니다.
    const changes = () => fileChanges.get(params.itemId) || Object.entries(params.fileChanges || {}).map(([path, c]) => ({ path, kind: c }));
    const edit = params.itemId || params.callId;
    cards.add(edit);
    if (slot) for (const path of editPaths(changes())) editing(path, { edit, asking: true }, child);
    // 보조 에이전트의 요청은 그것이 나온 차례를 따라요: 남의 글을 거쳤거나 어디서 나왔는지 모르면 저절로 답하지 않고 오래 남는 허락도 두지 않아요
    const from = who ? origins.of(who) : null, foreign = !!who && from?.foreign !== false;
    const now = d && !foreign && approvalNow?.();
    const free = !!now && now.collab !== 'plan' && codexAnswers(d, { now: chatAccess(now.approval, own), turn: from?.access || turnMode, cwd: from?.cwd || cwd });
    const row = child && children?.part(child), call = askCall(params, d, { parts: feed?.parts?.(), prefix: row ? `${row}/` : '' });
    const noted = d?.kind === 'file' && !d.request && !foreign && !planned && now?.collab !== 'plan' && codexMemoryWrite(memory, changes(), from?.cwd || cwd);
    const said = !d ? 'deny' : free || noted ? 'once' : await approve({ ai: 'codex', ...d, ...(call ? { call } : {}), ...(foreign ? { noRemember: true, rule: undefined } : d.rule ? { onRule: () => {} } : {}) }, child);
    const answer = foreign && (said === 'room' || said === 'rule') ? 'once' : said;
    // 파일 고침을 승인했으면 Codex 가 쓰기 전에 되돌리기 보관을 다시 보고(기다리는 사이 사람이 고쳤을 수 있음), 거절했으면 기다림을 풀어요(undo.mjs keep)
    cards.delete(edit);
    for (const path of editPaths(changes())) editing(path, { edit, ...(answer === 'deny' ? { dropped: 'denied' } : { completionExpected: !!ports.onEditDone, approved: true, waited: true }) }, child);
    return answer;
  };
  // 되돌리기 보관에 알림(undo.mjs). child: 고친 보조 에이전트
  const editing = (path, options, child = '') => { try { ports.onEdit?.(resolve(cwd, String(path)), child ? { ...options, agent: child } : options); } catch {} };
  const edited = (path, edit) => { try { ports.onEditDone?.(resolve(cwd, String(path)), edit); } catch {} };
  const ownedThreads = new Set(threadId ? [threadId] : []);
  const kin = new Map(); // 보조 에이전트가 맡긴 보조 에이전트 → 맡긴 쪽
  const turns = new Map(); // 줄이 없는 대화(보조 에이전트가 맡긴 것 등) → 도는 차례의 번호(모르면 '')
  const held = new Map(); // 제 차례는 끝났지만 맡긴 것이 아직 도는 보조 에이전트 → 끝난 모습(맡긴 것까지 끝나야 줄을 닫음)
  const poked = new Map(); // 일을 더 받은 끝난 보조 에이전트 → 이름(차례가 시작되면 줄을 만듦)
  const childOf = (id) => { let at = id; while (kin.has(at)) at = kin.get(at); return children?.has(at) ? at : ''; };
  let children = null; // 협업 에이전트(보조 AI)가 연 스레드 → 그 보조 AI 칸과 상태(codexChildren). 계획 → 진행처럼 차례가 이어져도 하나
  const reviews = controlReviews(); // 컴퓨터 사용: 자동 검토가 허용한 호출
  const handle = async (method, params) => {
    const source = params.threadId || params.conversationId;
    if (ports.signal?.aborted || (source ? !ownedThreads.has(source) : s.exitWaiters.size > 1)) {
      throw new Error('현재 Codex 차례의 요청을 확인할 수 없어요.'); // hangul-ok: protocol error replied to the agent process, not shown
    }
    const child = childOf(source); // 카드가 붙을 줄
    const who = child || kin.has(source) ? source : ''; // 물은 보조 에이전트(줄이 없는 것도). 표시는 줄이 아니라 이것으로 봐요
    if (isolated) {
      // 격리된 조사·요약: 권한을 더 달라는 요청은 담당자에게 묻지 않고 모두 거절합니다.
      blocked.push({ tool: method });
      markBlocked(feed, params.itemId || params.callId, 'app', fileChanges);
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
      const card = ports.askUser && shown.length ? feed?.question(`ask:${params.itemId || params.callId || shown[0].id}`, { questions: shown }) : '';
      const picked = ports.askUser && questions.length ? await asking((p, by) => p.askUser?.(shown, by), (r) => !r, child) : null;
      if (card) feed.toolDone(card, { status: ports.signal?.aborted ? 'stopped' : picked ? 'done' : 'denied', answers: picked });
      return { answers: Object.fromEntries(Object.entries(picked || {}).map(([id, text]) => [id, { answers: [String(text)] }])) };
    }
    // 기준 문서 조사: 조사만 하므로 파일 수정은 묻지 않고 거절합니다(Claude 쪽과 같게).
    if (brief && (method === 'item/fileChange/requestApproval' || method === 'applyPatchApproval')) {
      blocked.push({ tool: method });
      markBlocked(child && children ? subFeed(feed, children.part(child)) : feed, params.itemId || params.callId, 'app', fileChanges);
      return method === 'applyPatchApproval' ? { decision: 'denied' } : { decision: 'decline' };
    }
    if (['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'].includes(method)) {
      const answer = await ask(method, params, child, who);
      // "다시 묻지 않기"(명령): Codex 가 제안한 실행 정책을 그대로 돌려줘 Codex 가 자기 규칙에 저장합니다(내 비공개 대화에서만).
      if (answer === 'rule' && mode === 'chat' && method === 'item/commandExecution/requestApproval') return { decision: codexRuleDecision(params) };
      // "이 방에서 계속 허용"은 명령에만 Codex 자체 승인 기록에 맡깁니다(같은 명령만 다시 묻지 않음).
      // 파일 수정은 같은 파일의 다른 내용까지 통과할 수 있어 매번 묻고, 질문 조사에서는 계속 허용을 받지 않습니다.
      if (answer === 'room' && mode === 'chat' && method === 'item/commandExecution/requestApproval') return { decision: 'acceptForSession' };
      return { decision: answer === 'once' || answer === 'room' || answer === 'rule' ? 'accept' : 'decline' };
    }
    if (method === 'item/permissions/requestApproval') {
      // 허용하면 요청받은 권한을 이번 작업 동안만 줍니다. 거절은 빈 권한입니다.
      const answer = await ask(method, params, child, who);
      return answer === 'deny' ? { permissions: {}, scope: 'turn' } : { permissions: params.permissions || {}, scope: 'turn' };
    }
    if (method === 'mcpServer/elicitation/request') {
      const elicit = (request) => asking((p, by) => p.onElicit?.(request, { signal: by }) ?? { action: 'cancel' }, (r) => r?.action !== 'accept', child);
      // 주소를 여는 요청(url)은 그 주소를 보이고 묻습니다. 기기 확인처럼 화면에서 다룰 수 없는 요청은 거절하고 대화에 알립니다(elicitWith).
      if (params.mode && params.mode !== 'form') {
        if (!ports.onElicit || mode !== 'chat') return { action: 'decline' };
        const r = await elicitWith(elicit, { serverName: params.serverName, message: params.message, mode: params.mode, url: params.url }, { signal: ports.signal }, feed);
        return r?.action === 'accept' ? { action: 'accept', content: null } : { action: 'decline' };
      }
      // 값을 채워야 하는 입력 요청(폼)은 화면의 작은 폼으로 묻고(#19), 단순 확인만 승인 카드로 묻습니다. 폼을 물을 수 없으면 거절합니다.
      const fields = Object.keys(params.requestedSchema?.properties || {});
      if (fields.length) {
        if (!ports.onElicit || mode !== 'chat' || params.mode !== 'form') return { action: 'decline' };
        const r = await elicitWith(elicit, { serverName: params.serverName, message: params.message, mode: 'form', requestedSchema: params.requestedSchema }, { signal: ports.signal }, feed);
        return r?.action === 'accept' ? { action: 'accept', content: r.content || {} } : { action: 'decline' };
      }
      const use = controlTarget(params); // 어느 앱의 일인지 그 호출의 줄에: "컴퓨터 사용 · 계산기"
      if (use?.call) (child && children ? subFeed(feed, children.part(child)) : feed)?.toolInfo?.(use.call, { label: tr('agents.look.control'), target: use.app, group: 'control' });
      // 컴퓨터 사용: 고른 승인 방식의 자동 검토자가 이 호출을 이미 허용했으면 또 묻지 않아요. 이번만 허용하고 오래 기억시키지 않아요.
      // 남의 글이 든 흐름 작업(work)과 저절로 도는 조사(question-own)는 그 글이 검토자까지 이끌 수 있어 앱마다 사람에게 물어요
      // 남의 글을 거친 보조 에이전트는 뒤에 내 차례가 데려가도 늘 물어요
      if (mode === 'chat' && work !== true && (!who || origins.of(who)?.foreign === false) && reviewerOf(opened?.approvalsReviewer) === 'auto_review' && await reviews.allowed(params, ports.signal)) return { action: 'accept', content: {} };
      if (ports.signal?.aborted) return { action: 'decline' };
      return mcpToolAnswer(await ask(method, params, child, who), params);
    }
    if (method === 'execCommandApproval' || method === 'applyPatchApproval') {
      const answer = await ask(method, params, child, who);
      // 옛 방식도 새 방식과 같게: "똑같은 명령"은 Codex 의 승인 기록에 맡기고(명령과 폴더가 같을 때만 다시 묻지 않음), 파일 수정은 매번 물어요.
      if (answer === 'room' && mode === 'chat' && method === 'execCommandApproval') return { decision: 'approved_for_session' };
      return { decision: ['once', 'room', 'rule'].includes(answer) ? 'approved' : 'denied' };
    }
    // 모르는 요청(사용자에게 묻는 질문 등)은 대신 답하지 않고 거절합니다.
    throw new Error(`${BRAND_NAME} 앱이 처리하지 않는 요청입니다: ${method}`); // hangul-ok: protocol error replied to the agent process, not shown
  };
  let told = false; // 묻지 못했다는 안내는 한 답에 한 번만
  let planNow = false; // 도는 차례가 계획만 세우는 차례인지
  let usedApproval = mode === 'chat' ? (aiOptions?.approval || '') : ''; // 도는 차례의 승인 방식(계획을 승인하며 바뀔 수 있음)
  /** 이 차례에서 나온 것에 붙일 표시(codexOrigin.mjs) */
  const here = () => ({ root: tid, foreign: work === true || !!(typeof noRemember === 'function' ? noRemember() : noRemember), work: work === true, access: turnMode, follows: !usedApproval, plan: planNow, auto: reviewerOf(opened?.approvalsReviewer) === 'auto_review', cwd });
  // 이 실행이 맡은 대화의 요청을 받는 곳(CodexServer #ownerOf). 차례가 끝나도 도는 보조 에이전트가 있으면 s.late 에 남아요
  Object.assign(handle, {
    owns: (id) => ownedThreads.has(id),
    thread: () => tid,
    // 묻는 중이니 도는 것. 시작한 소식을 놓친 내 보조 에이전트면 줄부터 만들어요
    adopt: (id, by) => {
      if (!turns.has(id)) turns.set(id, '');
      if (by === tid && !slot && children) { if (!origins.of(id)) origins.given(id, here()); return showKid(id); }
      origins.made(id, here(), by);
      kin.set(id, by);
      ownedThreads.add(id);
    },
    missed: () => { if (!told) feed?.notice(tr('agents.codex.askMissed'), 'warn'); told = true; },
  });
  s.onServerRequest = handle;

  // 질문 조사·할 일 제안·요약은 이어 가지 않는 일회용 스레드에서만 합니다. 내 대화·흐름 작업은 방의 세션을 이어 갑니다.
  let tid = mode === 'chat' && !noRecord ? threadId : null; // 기록을 남기지 않는 실행은 방의 세션을 잇지 않음
  let restarted = false; // 새로 시작한 까닭: 'missing'(이어 가려던 세션이 없음) · 'access'(승인 방식이 바뀌었는데 넘길 값이 없음). 화면에 알림
  let opened = null; // 이어 가거나 시작한 응답(실제 범위)
  let narrowed = false; // 다른 앱의 넓은 범위(전체 접근·묻지 않음)를 읽기 전용·매번 묻기로 좁혀 이어 갔는지(알림)
  let narrowOptions = null;
  let carried = {}; // 떠 있는 스레드에 첫 차례로 실어 보낼 값
  // 이어 갈 때 넘길 승인 값이 분명한지: 승인 방식(approvalPolicy)과, 앱의 프로필로 범위를 정하지 않는 방식이면 샌드박스까지.
  // 내 설정 따르기인데 내 설정에 그 값이 없으면 넘길 것이 없고, 이어 가기는 그 스레드에 남은 값(예: 전에 고른 전체 접근)을 그대로 씁니다(실측).
  const access = mode === 'chat' ? (aiOptions?.approval || '') : null; // 고른 승인 방식(''=내 Codex 설정 따르기)
  const want = chatAccess(access || '', own);
  const appProfile = work === true;
  const expressible = !!want.approvalPolicy && (appProfile || !!want.sandbox);
  // 넘길 값이 없으면 이어 가기는 그 세션에 남은 범위를 그대로 씁니다. 남은 범위가 지금 방식과 다를 수 있으면 새 세션으로 시작합니다(accessChange).
  // foreign: 홈에서 이어 가는, 다른 앱(Codex CLI·앱)에서 만든 세션. ohabout 이 넘긴 승인 값을 적어 둔 적이 없으면(threadAccess 없음)
  // 새 세션으로 갈라지지 않고 그 세션을 이어 갑니다. 한 번 이어 간 뒤에는 그때 넘긴 값과 견줍니다.
  // threadAccess.moved: 에이전트 화면과 채널 사이를 막 옮겨 온 작업(orchestrator.adoptSession·soloRunner.takeMode)이거나 터미널에서 이어 쓴 것. 새로 시작하지 않고 아래에서 받는 곳의 방식으로 좁혀요
  const cameOver = threadAccess?.moved === true;
  // 내 설정 따르기로 쓰던 작업은 그 사이 내 설정에서 값을 지워도 이어 가고, 지금 설정이 여는 값보다 넓은 칸만 아래에서 좁혀요(정함 134). 무엇으로 열릴지 모르면(권한 프로필 등) 전처럼 견줘요
  let now = stand; // 이 폴더에서 지금 내 설정이 여는 값. 폴더에 따로 둔 설정까지 겹쳐 정확히 봐요
  let unread = null; // 그것을 읽지 못한 까닭(앞의 내 설정 읽기까지 두 번 물어봄)
  const look = async () => {
    if (testIso) return;
    const read = () => folderConfig(early, cwd, signal), end = (e) => { if (e?.code === 'aborted' || signal?.aborted) throw e; };
    const here = await read().catch((e) => { end(e); if (!myConfig) throw e; return read(); }).catch((e) => { end(e); unread = e; });
    if (here) { myConfig = here; now = { ...codexStand(here, cwd, { merged: true }), ...ownAccess(here) }; }
  };
  const layered = !!tid && mode === 'chat' && (cameOver || !myConfig || folderLayer(cwd, myConfig));
  if (layered) await look();
  const follows = !access && !!now.sandbox && !!now.approvalPolicy && (threadAccess?.approval ?? threadAccess) === '';
  const keep = cameOver || follows || (foreign === true && (threadAccess === undefined || threadAccess === null));
  const why = tid && !expressible && !keep ? accessChange(threadAccess, access, want) : '';
  // 내 설정이 무엇을 여는지 모르는 채로는 새 작업으로 갈라지지도, 아래에서 내려놓고 좁히지도 않아요(다음에 읽혀도 돌아오지 않음). 이 말만 오류로 끝내고(채널의 지침 읽기와 같게) 다음 말에 다시 봐요
  if (why && unread && !access) throw unread;
  if (why) {
    tid = null;
    restarted = why;
  }
  if (tid) {
    let quiet = {};
    const resume = (more) => s.request('thread/resume', { threadId: tid, ...threadOptions, ...more, ...quiet }, { signal, stuck: true }).catch((e) => giveBackGoal(s, tid, e));
    s.goals.said(tid);
    // 떠 있는 스레드는 이어 열어도 새 MCP 를 받지 않아요(실측 0.180). 앱의 도구가 바뀌었으면 한 번 내려놓고 이어 열어요. 도는 차례나 뒷일이 있으면 그대로 두고 다음 말에 다시 봐요
    if (mode === 'chat' && !botRun && (s.toolSigs.get(tid) || '') !== (tools?.sig || '') && !turnNow(s, tid) && !await holdsWork(s, tid)) {
      if (await s.request('thread/unsubscribe', { threadId: tid }, { signal, timeout: CODEX_TIMEOUTS.infoMs }).then(() => true, (e) => { if (e?.code === 'aborted') throw e; return false; })) s.toolSigs.set(tid, tools?.sig || '');
    }
    try {
      if (mode === 'chat') quiet = await holdGoal(s, tid, signal, { config: threadOptions.config, ask: early, must: special === 'goal' });
      opened = await resume();
    } catch (e) {
      // 세션이 없을 때만 새로 시작합니다. 멈춤·시간 초과·그 밖의 오류는 조용히 새 세션으로 갈라지지 않게 그대로 오류로 냅니다.
      if (!threadMissing(e)) throw e;
      tid = null;
      restarted = 'missing';
    }
    if (tid) {
      let problem = threadScopeProblem(mode, opened, scope);
      // 내려놓으면 뒤에서 도는 명령·보조 에이전트가 함께 끝나요. 도는 것이 있는데 좁히는 것이 아니면 내려놓지 않고 이 차례부터 새 방식을 실어 보내요.
      // 앞선 말이 좁혀 둔 채 목표의 넓은 차례가 남아 있을 때도(내려가지 않아 다시 이어 가도 좁힌 그대로). 그 뒤에 시작한 좁은 차례면 넣지 않아요(넓게 도는 것처럼 보임)
      const wideTurn = s.goals.wide.get(tid)?.turn;
      const live = problem && mode === 'chat' && !appProfile && ((wideTurn && wideTurn === turnNow(s, tid)) || await holdsWork(s, tid)) ? liveAccess(opened, want, myConfig) : null;
      const wide = () => overScope(opened, { ...now, ...want }, { config: myConfig, cwd, moved: true });
      // 목표는 멈췄지만 그 목표가 시작한 차례가 아직 넓게 돌면 그 차례를 끊어요. 도는 동안은 내려가지 않아 좁힐 수도, 말을 이어 갈 수도 없어요. 사람이 시킨 차례는 끊지 않아요
      const endTurn = async () => {
        const turn = quiet.config?.features.goals !== false && s.goals.own.get(tid);
        if (turn && wide()) await untilAbort(haltThread(s, tid, turn).catch((e) => appLog.warn('codex', '넓게 도는 목표의 차례를 끊지 못했어요', e)), signal); // hangul-ok: log line, not shown
      };
      if (live) {
        if (!special) { // 요약·검토·목표에는 실을 자리가 없어 다음 말부터 바뀌어요
          carried = live;
          opened = { ...opened, ...(live.sandboxPolicy ? { sandbox: live.sandboxPolicy, runtimeWorkspaceRoots: undefined } : {}), ...(live.approvalPolicy ? { approvalPolicy: live.approvalPolicy } : {}), ...(live.approvalsReviewer ? { approvalsReviewer: live.approvalsReviewer } : {}) };
        }
        problem = '';
      } else if (problem) {
        // 함께 끊길 명령은 앱이 먼저 끝내요(작업판에 "끝남"이 아니라 "멈춤"으로)
        await endTurn();
        for (const id of commandFamily(s, tid)) await s.commands.endAll(id);
        // 이미 떠 있던 스레드는 이어 가기의 새 설정을 받지 않아, 한 번 내려놓고(unsubscribe) 다시 이어 갑니다(내려놓은 뒤에는 새 값이 적용됨, 실측).
        await s.request('thread/unsubscribe', { threadId: tid }, { signal, timeout: CODEX_TIMEOUTS.infoMs }).catch((e) => { if (e?.code === 'aborted') throw e; });
        opened = await resume();
        problem = threadScopeProblem(mode, opened, scope);
      }
      // 그래도 범위가 맞지 않으면 새 세션으로 몰래 넘어가지 않고 알립니다(사용자가 '새 세션으로 시작'을 고를 수 있음).
      const cutGoal = () => (quiet.config?.features.goals === false ? untilAbort(cutGoalTurn(s, tid, wide(), myConfig, early, opened, signal), signal) : null);
      if (problem) await cutGoal();
      if (problem) throw ownError(tr('agents.codex.resumeFailed', { problem }), { code: 'resume_failed', problem });
      // 이어 가는 내 대화: 스레드에 남은 범위가 이 대화의 방식(고르지 않았으면 지금 내 설정이 여는 값)보다 넓은 칸만 좁혀 같은 작업을 이어 가요(overScope).
      // 남은 범위는 다른 앱에서 쓰던 것이거나, 그 사이에 폴더의 신뢰나 내 설정이 달라진 것일 수 있어요. 전체 접근은 메인 프로세스의 확인 창을 거쳐 고른 것만 써요.
      if (mode === 'chat' && (cameOver || !testIso)) {
        const left = (moved = cameOver) => {
          const over = overScope(opened, { ...now, ...want }, { config: myConfig, cwd, moved });
          if (over && appProfile) { delete over.sandbox; if (over.runtimeWorkspaceRoots) over.runtimeWorkspaceRoots = [cwd]; } // 흐름 작업의 범위는 앱의 프로필이 정하고 위에서 확인함
          return over && Object.keys(over).length ? over : null;
        };
        let over = left();
        if (over && !layered) { await look(); over = left(); }
        if (over && unread && !access) throw unread;
        // 좁혀 열어도 Codex 가 같은 값을 돌려주는 칸(관리 설정이 여는 네트워크 등)만 적어 두고 말마다 다시 내려놓지 않아요. 좁힐 칸이나 쓰기 범위의 설정이 그 뒤에 달라지면 다시 좁혀요
        const seen = (over) => JSON.stringify([over, myConfig?.sandbox_workspace_write, opened.sandbox, opened.approvalPolicy, opened.approvalsReviewer, opened.runtimeWorkspaceRoots]);
        // 이 채널의 흐름 작업이 남긴 범위(앱의 프로필)이고 그 보조 에이전트·명령이 아직 돌면: 그것은 그 작업의 방식대로 두고, 이 차례만 좁혀 보내요
        if (over && !cameOver && !special && !over.runtimeWorkspaceRoots && opened.activePermissionProfile?.id === 'ohabout' && await holdsWork(s, tid)) {
          const { sandbox, ...rest } = over;
          carried = { ...carried, ...rest, ...(sandbox ? { sandboxPolicy: sandboxPolicy(sandbox, myConfig) } : {}) };
          opened = { ...opened, ...rest, ...(sandbox ? { sandbox: carried.sandboxPolicy } : {}) };
        } else if (over && s.settled.get(tid) !== seen(over)) {
          const was = opened;
          let held = false; // 내려놓지 못하면 떠 있던 그대로라 새 값을 받지 않아요
          await endTurn();
          for (const id of commandFamily(s, tid)) await s.commands.endAll(id);
          await s.request('thread/unsubscribe', { threadId: tid }, { signal, timeout: CODEX_TIMEOUTS.infoMs }).catch((e) => { if (e?.code === 'aborted') throw e; held = true; });
          narrowOptions = { ...threadOptions, ...over };
          opened = await resume(over);
          problem = threadScopeProblem(mode, opened, scope) || (stillOver(opened, over) || (held && left()) ? tr('agents.codex.sbDiffers') : '');
          if (problem) await cutGoal();
          if (problem) throw wideScope(opened) ? ownError(tr('agents.codex.wideResume')) : ownError(tr('agents.codex.resumeFailed', { problem }), { code: 'resume_failed', problem });
          const rest = left(false);
          if (rest) s.settled.set(tid, seen(rest)); else s.settled.delete(tid);
          narrowed = wideScope(was) && opened.sandbox?.type === 'readOnly' && opened.approvalPolicy === 'on-request';
        }
      }
    }
  }
  const uncut = tid && mode === 'chat' ? s.goals.wide.get(tid) : null;
  if (uncut && overScope(uncut.opened, { ...now, ...want }, { config: myConfig, cwd, moved: true }) && !await untilAbort(endWideTurn(s, tid, signal), signal)) {
    const problem = tr('agents.codex.sbDiffers');
    throw ownError(tr('agents.codex.resumeFailed', { problem }), { code: 'resume_failed', problem });
  }
  if (tid && mode === 'chat') carried = { ...carried, ...liveTune(opened, { model, effort: threadOptions.config?.model_reasoning_effort, serviceTier: threadOptions.serviceTier }) };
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
    if (tools?.sig) s.toolSigs.set(tid, tools.sig);
  }
  // 강제 승인을 지키는 서비스 봇 실행(botForced, serviceBots/execute.mjs): 앱은 '자동'(네트워크 없음) 샌드박스로 열어 밖으로 나가는 명령이 승인 요청으로 오게 해요.
  // 관리 설정 등으로 네트워크가 열린 채 시작되면 바깥 쓰기를 실행 전에 볼 수 없으므로 일을 시키지 않고 주인에게 알려요(재검토 N2, 위 sbNetwork 와 같은 기준).
  if (botRun && botForced && opened?.sandbox?.networkAccess === true) throw ownError(tr('bots.fail.codex_network'), { code: 'codex_network' });
  // 안전 실행인데 MCP 서버가 붙어 있으면(끄지 못했으면) 여기서 멈춥니다.
  if (isolated || testIso) {
    const live = await assertOnlyMcp(s, tid, signal, [...(askMcp && mode === 'summary' ? ['ohabout'] : []), ...(testIso && mode !== 'summary' && mode !== 'question' ? [...Object.keys(testIso.mcpServers || {}), ...(tools?.mcps || []).map((m) => m.name)] : [])]);
    if (askMcp && mode === 'summary' && !live.includes('ohabout')) throw new CodexError(tr('agents.codex.noMcp'), 'nomcp');
  }
  turnMode = { sandbox: Object.keys(SANDBOX_TYPE).find((k) => SANDBOX_TYPE[k] === opened?.sandbox?.type) || '', approvalPolicy: opened?.approvalPolicy || '' };
  const tellMode = (plan, picked = null) => { planNow = plan; try { onMode?.({ access: turnMode, follows: !usedApproval, plan, own: stand, picked }); } catch {} };
  // 쓰는 스레드 번호를 일을 시키기 전에 알립니다(부른 쪽이 '사용 중'으로 두게).
  ownedThreads.clear();
  ownedThreads.add(tid);
  // 새 세션의 첫 말이 가린 답이면 이름이 붙은 뒤에 일을 시켜요: 목록이 이름 없는 세션의 첫 말을 이름으로 보이는 틈에 값이 보이지 않게. 그 밖의 말은 이름 저장이 늦어도 기다리지 않아요
  if (mode === 'chat' && !noRecord) {
    try {
      const naming = onSession?.(tid);
      if (naming && masked) await untilAbort(naming, signal);
    } catch {}
  }

  // 아래 Promise 안에서는 resolve 가 Promise 의 것이므로, 경로를 만드는 함수는 여기서 따로 둡니다.
  const abs = (p) => resolve(cwd, String(p));
  let turnId = null;
  let firstTurn = null; // 이 실행의 첫 차례(내 말)의 번호: 되감기에 씀
  let nowTurn = null; // 지금 도는 차례(계획을 승인하면 구현 차례로 바뀜)
  const firstStarted = Promise.withResolvers();
  const rememberFirstTurn = (id) => {
    if (id && id !== nowTurn) { nowTurn = id; try { onTurn?.(id); } catch {} }
    if (!id || firstTurn) return;
    firstTurn = id;
    firstStarted.resolve(id);
    if (mode === 'chat' && !noRecord && !special) {
      try { onTurnStarted?.({ threadId: tid, turnId: id }); } catch {}
    }
  };
  let turnOver = false; // turn 이 끝났거나 멈췄으면 더 끼워 넣지 않습니다.
  // 끼워 넣은 말을 Codex 가 읽었는지(claudeLive.mjs readMarks 와 같은 답): turn/steer 의 성공 답은 줄에 넣었다는 뜻일 뿐이고, 대화 기록에 넣을 때 그 번호(clientId)의 userMessage 항목을 보내요.
  // 차례가 끊기면 아직 넣지 않은 말은 버려요(codex-rs core/src/tasks/mod.rs, 0.179.0).
  const said = new Map(); // 번호 → { text, onFate, sent: 받았다고 답함, heard: 읽었다는 항목이 옴, fate }
  let numbered = false; // 이 app-server 가 읽은 말의 번호를 알려 줌
  const tellFate = (no, fate) => {
    const m = said.get(no);
    if (!m) return;
    if (!m.sent) { m.fate = m.heard ? 'read' : fate; return; } // 받았다는 답보다 먼저 옴
    said.delete(no);
    try { m.onFate?.(fate); } catch {}
  };
  const taken = (no) => { const m = said.get(no); if (!m) return; m.sent = true; if (m.fate) tellFate(no, m.fate); };
  const heard = (item) => {
    if (item?.type !== 'userMessage') return;
    if (item.clientId) numbered = true;
    const text = (item.content || []).filter((c) => c?.type === 'text').map((c) => c.text).join('');
    const no = item.clientId || [...said].find(([, m]) => !m.heard && m.text === text)?.[0];
    if (!said.has(no)) return;
    said.get(no).heard = true;
    tellFate(no, 'read');
  };
  // 계획 승인 카드를 기다리는 동안({ ctrl, feedback }): 도는 turn 이 없어 turn/steer 가 받지 않아요("no active turn to steer").
  // 그때 보낸 말은 계획에 고칠 점으로 받아, 카드를 [계속 계획]으로 닫고 그 말로 계획 차례를 다시 돌려요(Codex 앱에서 계획 아래 입력칸에 쓰면 계획을 고쳐 다시 내는 것과 같음).
  let planAsk = null;
  // 시작 확인 전에 들어온 후속 입력도 같은 턴 번호가 도착하면 이어 넣습니다. 종료되거나 다른 턴으로 바뀌면 원래 큐가 처리합니다.
  const steer = mode === 'chat' && onSteer && !special ? async (text, _no, { masked: hide = false, onFate = null, answerTo: to = '', skills: used = [], images: pics = [] } = {}) => {
    if (turnOver || signal?.aborted) return false;
    if (planAsk) {
      if (planAsk.feedback !== null || pics.length) return false; // 고칠 점은 한 번에 하나(다음 말은 다시 낸 계획에). 그림이 붙은 말은 계획을 다시 돌릴 때 실을 곳이 없어 줄에서 가요
      const no = messageNo(hide, to);
      Object.assign(planAsk, { feedback: String(text), no, skills: used });
      said.set(no, { text: String(text), onFate });
      // 받았다고 답하는 것은 그 말로 계획 차례를 실제로 다시 돌릴 때(sent(true))예요. 그 사이 멈추면 false 라 그 말은 대기열로 가요(기록에 "진행 중에 보냄"만 남고 사라지지 않게).
      const sent = new Promise((resolve) => { planAsk.sent = (ok) => { if (ok) taken(no); else said.delete(no); resolve(ok); }; });
      planAsk.ctrl.abort(PLAN_FEEDBACK);
      return sent;
    }
    const target = turnId || await firstStarted.promise;
    if (!target || target !== turnId || turnOver || signal?.aborted) return false;
    const no = messageNo(hide, to);
    said.set(no, { text: String(text), onFate });
    try {
      await s.request('turn/steer', codexSteerParams(tid, target, text, no, used, pics), { timeout: CODEX_TIMEOUTS.infoMs });
    } catch (e) {
      // 답만 늦은 것은 거절이 아니에요: 넣은 것으로 두고 읽었는지를 지켜봐요(거절로 보면 줄에서 또 가 두 번 감)
      if (e?.code !== 'codex_timeout' && !said.get(no)?.heard) { said.delete(no); return false; }
    }
    taken(no);
    return true;
  } : null;
  if (steer) onSteer({ tells: true, send: steer });
  // 계획 모드(#9, 실험 API turn/start.collaborationMode): 고른 승인 방식 단추가 계획 모드면 plan 으로 돌리고, 계획(plan 항목)이 오면
  // Claude 의 계획 승인 카드와 같은 카드로 묻습니다. 승인하면 이어서 보통 모드로 "계획대로 진행" 차례를 돌립니다(Codex 앱의 "이 계획대로 구현").
  // 이 스레드를 ohabout 이 계획 모드로 둔 적이 있으면(threadAccess.collab) 보통 차례에 default 를 다시 넘겨 계획 모드가 남지 않게 합니다.
  const planMode = mode === 'chat' && !special && !work && aiOptions?.collab === 'plan' && !!s.experimental;
  const collabModel = model || opened?.model || '';
  const collabFor = (kind) => (collabModel ? { collaborationMode: { mode: kind, settings: { model: collabModel, reasoning_effort: aiOptions?.effort || null, developer_instructions: null } } } : {});
  const wasPlanned = mode === 'chat' && !special && !!s.experimental && ((threadAccess && typeof threadAccess === 'object' && threadAccess.collab === 'plan') || (cameOver && opened?.collaborationMode?.mode === 'plan') || plannedThreads.has(tid)); // 다른 앱에서 계획 모드로 두고 온 작업도
  // 남의 글이 실리는 실행(내 대화가 아니거나 기록 없는 대화·흐름 작업)의 도구 결과는 디스크에 보관하지 않아요(aiStore.mjs).
  feed = liveFeed((part) => ports.onPart?.(part), { persist: mode === 'chat' && !noRecord && !work });
  let planText = '';
  let nextApproval = null; // 계획을 승인하며 고른 다음 승인 방식(누를 때 고른 것, 또는 'auto')
  let goalNow = null; // 목표(#11): 정한 뒤 Codex 가 알려 준 목표
  let ahead = ''; // 내 말의 답 뒤에 목표가 이어 갔으면 그 앞의 답(내 답). 목표의 마지막 말에 밀려 접히지 않게 따로 돌려줘요
  let answerEarly = false; // 이어지던 목표가 멈추거나 실패해 앞서 끝난 내 답으로 끝남(그 뒤에 목표의 조각이 있음)
  let answerKept = false; // 답을 마친 뒤 이어지던 목표를 사람이 멈춤: 멈춘 말이 아니라 답한 말로 남겨요
  let goalSeen = special === 'goal'; // 이 실행에서 목표가 바뀌었는지(부른 쪽이 목표 줄을 고침)
  const whys = new Map(); // 앱이 멈추는 보조 에이전트 → 줄에 남길 까닭
  children = codexChildren(feed, (child, state, why) => {
    if (state !== 'running') { ends.get(child)?.abort(); ends.delete(child); }
    slot?.state(child, state, why);
    if (kept && !children.running().length) leave(); // 남은 것이 모두 끝남
  }, (child) => { const why = whys.get(child); whys.delete(child); return why; });
  const showKid = (child, path = '') => {
    const id = `agent:${child}`, turn = turns.get(child);
    ownedThreads.add(child);
    turns.delete(child);
    poked.delete(child);
    feed.tool(id, { tool: 'agent', label: tr('agents.look.subAgent'), target: path, group: 'agent', thread: child });
    children.link(child, id, { running: true });
    if (turn) children.event(child, 'turn/started', { turn: { id: turn } });
  };
  const kinTurns = () => [...turns].filter(([id]) => kin.has(id)).map(([child, turn]) => ({ child, turn })); // 줄 없이 도는 것(맡긴 보조 에이전트의 줄이 대신 보임)
  const below = (child) => kinTurns().filter((x) => childOf(x.child) === child);
  const closing = new Set(); // 멈추는 중인 줄: 띄운 명령까지 끝난 뒤에 닫아요
  const stuck = new Map(); // 차례는 멈췄지만 띄운 명령을 끝내지 못한 줄 → 줄에 남길 까닭. 명령이 끝날 때까지 멈췄다고 하지 않아요
  const keepOpen = (top) => below(top).length || closing.has(top) || stuck.has(top);
  const over = (id, turn) => {
    if (children.has(id)) return void (keepOpen(id) ? held.set(id, turn || {}) : children.event(id, 'turn/completed', { turn }));
    turns.delete(id);
    const top = childOf(id), end = held.get(top);
    if (end && !keepOpen(top)) { held.delete(top); children.event(top, 'turn/completed', { turn: end }); }
  };
  const kidStates = (map) => children.states(Object.fromEntries(Object.entries(map && typeof map === 'object' ? map : {}).filter(([id]) => !below(id).length)));
  const childEdits = new Map(); // 아직 끝나지 않은 보조 에이전트의 고침(항목 번호 → { child, changes })
  // 보조 AI 스레드의 알림: 그 칸 아래에 묶고(답 글·끝남 판정에는 쓰지 않음), 내 스레드의 일로 보지 않습니다. 앞 차례가 끝난 뒤에도 같은 길이에요.
  const watch = (method, params) => {
    noteStarted(method, params);
    reviews.note(method, params);
    const child = params.threadId, it = params.item;
    if (method === 'item/started' && it?.type === 'commandExecution') {
      const from = child === tid ? !slot && here() : (children.has(child) || kin.has(child)) && origins.of(child);
      if (from) s.commands.from(child, it.id, { ...from, own: stand, scope: owner });
    }
    if (!child || child === tid) {
      if (slot && child) kidStates(it?.agentsStates); // 새 차례가 닫거나 끝난 것을 확인함
      if (slot && it?.type === 'subAgentActivity' && method === 'item/completed' && ['completed', 'interrupted'].includes(it.kind)) over(it.agentThreadId, { status: it.kind });
      return;
    }
    if (children.has(child) || kin.has(child)) { // 맡긴 것의 맡긴 것
      const made = it?.type === 'collabAgentToolCall' && STARTS_CHILD.has(it.tool) ? it.receiverThreadIds : it?.type === 'subAgentActivity' && ['started', 'interacted'].includes(it.kind) ? [it.agentThreadId] : [];
      for (const id of Array.isArray(made) ? made : []) if (typeof id === 'string' && id && id !== tid && id !== child && !elsewhere(id)) {
        const fresh = it.tool === 'spawnAgent' || it.kind === 'started', by = origins.of(child) || origins.unknown(here());
        const ok = fresh ? !!origins.made(id, here(), child) : origins.given(id, by);
        const at = children.has(id) || kin.has(id) ? handle : lateOf(id); // 이미 줄이 있거나 다른 답이 들고 있는 것
        if (!at && ok) { kin.set(id, child); ownedThreads.add(id); } else if (!at) poked.set(id, it.agentPath || ''); // 막은 것은 일이 시작되면 제 줄에서 멈춘 까닭이 보이게
        (at || handle)[ok ? 'allow' : 'refuse'](id);
      }
    }
    if (method === 'turn/completed') return over(child, params.turn);
    if (method === 'turn/started') {
      held.delete(child);
      stuck.delete(child);
      if (!children.has(child)) turns.set(child, params.turn?.id || '');
      if (poked.has(child)) showKid(child, poked.get(child));
      else if (wide.has(child) && !children.has(child)) refuse(child); // 줄 없이 도는 것
    }
    const edit = it?.type === 'fileChange';
    const top = childOf(child); // 맡긴 것의 맡긴 것이 고친 파일은 줄이 있는 쪽의 일로(물을 때 무엇을 쓰는지·바뀐 파일·되돌리기)
    if (edit && !top) { if (method === 'item/started') fileChanges.set(it.id, it.changes || []); else if (method === 'item/completed') fileChanges.delete(it.id); }
    if (!top || (top !== child && !edit && !['item/autoApprovalReview/completed', 'turn/diff/updated'].includes(method))) return;
    if (edit) { if (method === 'item/started') childEdits.set(it.id, { child: top, changes: it.changes || [], at: params.startedAtMs }); else if (method === 'item/completed') childEdits.delete(it.id); }
    if (method === 'turn/started') children.event(child, method, params);
    else showCodexEvent(subFeed(feed, children.part(top)), method, params, { cwd, stopping: () => stoppedBy(signal) || halting.has(child) || s.commands.cut.has(it?.id), onEdit: (path, options) => editing(path, options, top), onEditDone: edited, fileChanges });
    if (method === 'turn/started' && wide.has(child)) refuse(child);
  };
  // 도는 보조 에이전트를 실제로 멈춰요. 차례 번호를 모르면 Codex 에 물어봐요(도는 차례가 없으면 이미 끝난 것)
  // 차례를 멈춰도 그 대화가 띄운 명령은 따로 돌아서 함께 끝내요. over: 차례는 이미 끝남 → 'ok' · 'turn'(차례를 못 멈춤) · 'commands'(명령이 남음)
  const halting = new Set(); // 사람이 멈추는 중인 것(끊긴 명령을 실패로 적지 않게)
  const halt = async ({ child, turn, over: ended = false }) => {
    halting.add(child);
    s.commands.ending.set(child, s.commands.turning.get(child) || s.commands.ending.get(child));
    try {
      const id = !ended && (turn || await s.request('thread/turns/list', { threadId: child, limit: 1, sortDirection: 'desc' }, info()).then((r) => (r?.data?.[0]?.status === 'inProgress' ? r.data[0].id : '')));
      if (id && !await haltThread(s, child, id)) return 'turn';
      return !s.experimental || await s.commands.endAll(child) || !s.proc ? 'ok' : 'commands';
    } catch (e) {
      if (s.proc) appLog.warn('codex', '보조 에이전트를 멈추지 못했어요', e); // hangul-ok: log line, not shown
      return s.proc ? 'turn' : 'ok';
    } finally { halting.delete(child); s.commands.ending.delete(child); }
  };
  /** 그 줄 아래의 모두(맡긴 것들, 제 차례가 끝난 것도) → halt 가 받는 모양 */
  const family = (child) => [...kin.keys()].filter((id) => childOf(id) === child).map((id) => ({ child: id, turn: turns.get(id) || '', over: !turns.has(id) }));
  const stoppedRow = (child, why = '') => {
    held.delete(child);
    stuck.delete(child);
    if (why) whys.set(child, why);
    children.event(child, 'turn/completed', { turn: { status: 'interrupted' } });
  };
  /** 그 보조 에이전트와 그 아래에서 도는 것(띄운 명령까지)을 멈추고 줄을 멈춤으로 → 멈췄는지 */
  const stopKid = async (child, why = '') => {
    const at = children.running().find((x) => x.child === child);
    if (!at) return true;
    closing.add(child);
    let done;
    try { done = await Promise.all([{ ...at, over: held.has(child) }, ...family(child)].map(halt)); } finally { closing.delete(child); }
    if (done.includes('turn')) {
      // 멈추는 사이 제 차례가 끝난 소식은 미뤄 둔 채예요. 아래에서 도는 것이 없으면 이제 닫아요
      const end = held.get(child);
      if (end && !keepOpen(child)) { held.delete(child); children.event(child, 'turn/completed', { turn: end }); }
      return false;
    }
    for (const x of below(child)) turns.delete(x.child);
    if (done.includes('commands')) { held.set(child, { status: 'interrupted' }); stuck.set(child, why); return false; }
    stoppedRow(child, why);
    return true;
  };
  /** 끝내지 못한 명령이 끝났으면(저절로든, 하나씩 멈췄든) 그 줄도 닫음 */
  handle.recheck = async () => {
    for (const child of [...stuck.keys()]) {
      if (closing.has(child)) continue;
      const left = await Promise.all([child, ...family(child).map((x) => x.child)].map((id) => s.commands.list(id).catch(() => [null])));
      if (stuck.has(child) && !left.flat().length) stoppedRow(child, stuck.get(child));
    }
  };
  // 이 차례보다 넓게 열린 보조 에이전트에게 일을 시킴: 넓은 채로 하지 않게 멈춰요(일이 이제 시작되면 그때 또)
  const wide = new Set();
  const refuse = (child) => {
    wide.add(child);
    if (children.has(child)) return void stopKid(child, tr('agents.codex.agentTooWide'));
    if (turns.has(child)) void halt({ child, turn: turns.get(child) });
  };
  // 남은 것을 모두 닫고 멈춤. 끝내 멈추지 않으면 다른 일이 없는 app-server 를 내리고, 다른 일이 있으면(다른 채널의 차례 등) 그대로 두고 줄을 되살려 다시 멈출 수 있게 해요
  const haltAll = async (state) => {
    const rows = children.running();
    const left = [...rows.map((x) => ({ ...x, over: held.has(x.child) })), ...rows.flatMap((x) => family(x.child)), ...kinTurns().filter((x) => !rows.some((r) => r.child === childOf(x.child)))];
    for (const { child } of left) s.close(child);
    held.clear();
    stuck.clear();
    turns.clear();
    children.settle(state);
    const done = await Promise.all(left.map(halt));
    held.clear();
    const on = left.map((x, i) => ({ ...x, was: done[i] })).filter((x) => x.was !== 'ok');
    if (!on.length || !s.proc || await hosts.stopIdle(s, codexTerminalsRunning) || !s.proc) return;
    for (const { child, turn, was } of on) {
      const top = childOf(child);
      if (!top) continue;
      if (was === 'turn' && top === child) { held.delete(child); children.event(child, 'turn/started', { turn: { id: turn } }); continue; }
      if (was === 'turn') turns.set(child, turn); else stuck.set(top, '');
      if (!children.running().some((x) => x.child === top)) { children.event(top, 'turn/started', {}); held.set(top, { status: 'interrupted' }); }
    }
    if (children.running().length) hold();
  };
  let checking = null;
  let kept = false; // 앞 차례가 끝난 뒤에도 남은 것을 들고 있는지
  const leave = () => {
    clearInterval(checking);
    kept = false;
    s.late.delete(handle);
    s.listeners.delete(watch);
    lateEnd.abort();
    slot?.over();
    if (s.proc) for (const x of kinTurns()) void halt(x); // 보이는 줄 없이 도는 것을 남기지 않음
  };
  let lateEnd = new AbortController();
  /** 차례가 제대로 끝났는데 아직 도는 보조 에이전트가 있으면 late 에 맡기고 계속 들어요. 맡을 곳이 없으면 멈춰요(보이지 않게 도는 것이 없게) */
  const keepLate = () => {
    const left = children.running();
    if (!left.length || !late || !s.proc || signal?.aborted || !hold()) { s.listeners.delete(watch); if (left.length || kinTurns().length) void haltAll('stopped'); return; }
    // 차례에 걸친 고침: 뒤에 맡은 되돌리기 보관에도 쓰기 전의 내용을 알려요
    for (const [edit, { child, changes, at }] of childEdits) for (const [path, what] of editChanges(changes, at, cwd)) {
      editing(path, { completionExpected: true, edit, ...what }, child);
      if (cards.has(edit)) editing(path, { edit, asking: true }, child);
    }
    moved.abort(CARD_MOVED);
  };
  /** 남은 것을 late 에 맡기고 끝날 때까지 들음 → 맡았는지. 그 범위를 더 쓸 수 없으면(로그아웃 등) 줄 없이 들고 있다가 다시 멈춰 봐요 */
  const hold = () => {
    const left = children.running(), rows = feed.parts();
    for (const { child, part } of left) { feed.task(part, { id: child, state: 'running', bg: true }); feed.toolDone(part, { status: 'done' }); }
    slot = late?.({
      threadId: tid,
      agents: left.map(({ child, part }) => { const p = rows.find((x) => x.id === part); return { id: child, toolUseId: part, title: agentTitle(p?.target, p?.label), startedAt: p?.startedAt, from: origins.of(child) }; }),
      own: stand,
      stop: async (child, why) => { if (!(await stopKid(child, why))) throw ownError(tr('agents.codex.cantStop')); },
      close: () => haltAll('stopped'),
    }) || null;
    if (!slot && !turnOver) return false;
    lateEnd = new AbortController();
    if (!slot) lateEnd.abort();
    ports = { ...(slot?.ports || {}), signal: lateEnd.signal };
    kept = true;
    s.late.add(handle);
    s.listeners.add(watch);
    // 끝났다는 소식을 놓친 것이 계속 도는 것으로 남지 않게 가끔 물어봐요(쓴 것으로 세지 않는 조회)
    clearInterval(checking);
    checking = setInterval(() => {
      if (!slot) return void haltAll('stopped');
      void handle.recheck();
      for (const { child } of [...children.running().filter((x) => !held.has(x.child)), ...kinTurns()]) s.request('thread/read', { threadId: child, includeTurns: false }, { timeout: CODEX_TIMEOUTS.infoMs, touch: false }).then((r) => {
        const now = r?.thread?.status?.type;
        if (['idle', 'notLoaded', 'systemError'].includes(now)) over(child, { status: { systemError: 'failed', notLoaded: 'interrupted' }[now] || 'completed' }); // 내려가 끝을 모르는 것은 잘 끝났다고 하지 않음
      }).catch(() => {});
    }, CODEX_TIMEOUTS.lateCheckMs);
    checking.unref?.();
    return true;
  };
  // 새 차례가 이 자식에게 일을 더 맡김: 그 차례의 칸이 이어서 맡아요
  // 승인 카드가 떠 있거나 그 아래에서 도는 것이 있으면 데려가지 않아요(카드가 닫혀 거절로 답하지 않게) → 넘겼으면 도는 차례의 번호
  handle.release = (child) => {
    if (asked.has(child) || below(child).length) return false;
    const turn = children.turn(child);
    ownedThreads.delete(child);
    held.delete(child);
    stuck.delete(child);
    slot?.gone(child);
    children.unlink(child);
    return { turn };
  };
  handle.exit = () => { held.clear(); stuck.clear(); turns.clear(); children.settle('failed'); }; // app-server 가 꺼짐
  /** 그 보조 에이전트를 멈춤(이 실행이 줄을 맡은 채로 새 차례의 일을 받았는데 그 차례보다 넓을 때) */
  handle.refuse = refuse;
  handle.allow = (child) => wide.delete(child);
  s.listeners.add(watch);
  // 다른 대화의 보조 에이전트면 번호를 대도 데려오지 않아요
  const lateOf = (child) => [...s.late].find((run) => run.owns(child));
  const elsewhere = (child) => origins.elsewhere(child, tid) || ![undefined, tid].includes(lateOf(child)?.thread());
  // 답을 기다리지 않는 질문(codexAsk.mjs): 차례가 끝난 뒤에도 카드로 남고, 멈추거나 실패한 차례의 것은 함께 닫아요
  const asksEnd = new AbortController(), asks = new Set();
  const endAsks = () => { for (const card of asks) feed.toolDone(card, { status: 'stopped' }); asks.clear(); asksEnd.abort(); };
  const unasked = [];
  signal?.addEventListener('abort', endAsks, { once: true });
  const later = (item) => {
    const questions = askLater && !signal?.aborted ? asyncQuestions(item) : null;
    if (!questions) return false;
    const card = feed.question(`ask:${item.id}`, { questions, later: true });
    asks.add(card);
    const answered = (answers) => {
      if (asks.delete(card)) feed.toolDone(card, { status: answers ? 'done' : 'denied', answers });
      return feed.parts().find((p) => p.id === card) || null;
    };
    const reopened = () => { asks.add(card); feed.askAgain(card); return feed.parts().find((p) => p.id === card) || null; };
    askLater({ questions, signal: asksEnd.signal, answered, reopened });
    return true;
  };
  const runTurn = (turnInput, extra = {}, hide = false, no = '') => new Promise((resolve, reject) => {
    let text = '';
    let finalError = '';
    let goalTimer = null;
    // 사람이 보낸 말(내 대화, 흐름 작업·봇 실행이 아님)의 차례에는 새 clientUserMessageId 를 붙여요(codexSteerParams 주석). 내부 도우미 요청에는 붙이지 않아요.
    const userTurn = mode === 'chat' && !work && !botRun;
    const plans = extra.collaborationMode?.mode === 'plan'; // 계획 차례 뒤에는 목표가 이어지지 않음
    let reviewTid = null; // 검토가 따로 연 스레드(inline 이면 같은 스레드)
    turnId = null; // 계획과 구현이 연달아 실행되어도 이전 차례를 중단하지 않습니다.
    let finished = false;
    let cut = ''; // 멈추라고 보낸 차례(차례마다 한 번만)
    let mine = null; // 목표가 이어지기 전에 끝난 내 말의 답
    let toldGoal = ''; // 이어지는 목표의 상태를 마지막으로 알린 것
    let waiting = false; // 차례가 끝나고 목표의 다음 차례를 기다리는 중
    let releasing = goalNoted(tid); // 멈춰 둔 목표를 다시 켜는 중(답이 먼저 끝나도 기다리게 처음부터)
    // 내 말보다 먼저 돌던 차례(멈춘 목표가 시작해 아직 도는 것)가 있으면, 내 말이 든 차례(home)가 끝나야 내 답이 끝난 것이에요. 새로 시작한 차례일 수도, 먼저 돌던 차례일 수도 있어요:
    // 0.180.0 은 답에 말이 든 차례의 번호를 주고(start_or_steer_turn), 0.130.0 은 늘 새 번호를 주지만 말이 들어간 차례에 내 말 항목을 알려요(record_pending_input)
    const prior = special === 'goal' ? '' : turnNow(s, tid);
    const ran = new Set([prior]), ends = new Map(); // 돈 차례들 · 내 말이 든 차례를 알기 전에 끝난 차례 → 그 알림
    let home = '', homeOver = false, replied = '', ownTimer = null;
    const findHome = () => {
      if (!home && ran.has(replied)) home = replied;
      // 답의 번호로 시작한 차례도, 말이 들어갔다는 알림도 없으면(모르는 판) 끝없이 기다리지 않고 그사이 끝난 차례로 봐요
      if (!home && replied && ends.size) ownTimer ||= setTimeout(() => { home ||= [...ends.keys()].at(-1); findHome(); }, GOAL_NEXT_MS);
      if (!home) return;
      clearTimeout(ownTimer); // 늦게 울려 turnId 를 끝난 차례로 되돌리지 않게
      turnId = home; // 멈추거나 말을 보탤 차례
      const end = ends.get(home);
      ends.clear();
      if (end) listener('turn/completed', end);
    };
    const waits = new Map(), took = []; // 기다리기 → 기다린 것(새 방식은 비어 있음: 그때까지 끝난 것 모두) · 이 차례가 받은 결과
    const interrupt = () => {
      if (finished || !signal?.aborted || !turnId || cut === turnId) return;
      if (!cut && signal.reason === 'user') restGoal(s, tid);
      cut = turnId;
      if (waiting) { cleanup(); fail(stopped()); return; } // 끊을 차례가 없음
      s.request('turn/interrupt', { threadId: reviewTid || tid, turnId }, { timeout: 10000 }).catch(() => {});
    };
    const answered = () => {
      cleanup('completed');
      for (const x of took) { try { onTook?.(x); } catch {} }
      resolve(last());
    };
    const last = () => { if (mine && mine !== text) ahead = mine; return text; };
    // 내 말의 답은 끝났고 이어지던 목표만 멈추거나 실패했으면, 그 답을 답으로 남겨요(까닭은 목표 줄에). 앱을 끄거나 시간이 다 된 것은 그대로 끊긴 것으로
    const fail = (e) => {
      if (!mine?.trim() || (signal?.aborted && signal.reason !== 'user')) return reject(e);
      answerEarly = true;
      answerKept = !!signal?.aborted;
      if (answerKept && goalNow) goalNow = { ...goalNow, status: 'paused' }; // restGoal 이 멈춤. 알림은 끝난 뒤에 와요
      resolve(mine);
    };
    const tellGoal = () => { if (mine !== null && goalNow && goalNow.status !== toldGoal) { toldGoal = goalNow.status; try { onGoal?.(goalView(tid, goalNow)); } catch {} } };
    const goalGoes = () => userTurn && !special && !plans && CODEX_TIMEOUTS.goalMs > 0 && !s.goalless.has(tid) && (releasing || s.goals.active.has(tid));
    const goalRests = () => { if (waiting && !finished && !goalGoes()) answered(); };
    // state: 남은 보조 에이전트를 무엇으로 닫을지. 연결이 끊기거나 오류·시간 초과면 실패, 사람이 멈췄으면 멈춤, 제대로 끝났을 때만 끝남
    const cleanup = (state = 'failed') => {
      // 제대로 끝난 차례의 보조 에이전트는 계속 일할 수 있어 그대로 둬요(keepLate 가 맡거나 멈춤)
      if (!finished && state !== 'completed') endAsks();
      if (!finished && state !== 'completed') void haltAll(stoppedBy(signal) ? 'stopped' : state);
      // 제대로 끝난 차례는 남은 말을 모두 기록에 넣고 끝나요. 번호를 알려 주는 판인데 듣지 못했거나 끊긴 차례면 알 수 없어요
      if (!finished) for (const id of [...said.keys()]) tellFate(id, state === 'completed' && !numbered ? 'read' : 'unknown');
      finished = true;
      clearTimeout(goalTimer);
      clearTimeout(ownTimer);
      s.listeners.delete(listener);
      s.exitWaiters.delete(onExit);
      signal?.removeEventListener('abort', interrupt);
    };
    const listener = (method, params) => {
      if (params.threadId && children.has(params.threadId)) return; // 보조 AI 스레드의 알림은 watch 가 받아요
      if (params.threadId && params.threadId !== tid && params.threadId !== reviewTid) return;
      if (method === 'turn/started' && params.threadId === tid) rememberFirstTurn(params.turn?.id);
      if (method === 'item/started' || method === 'item/completed') heard(params.item); // 멈춘 뒤에 온 것도
      if (signal?.aborted) {
        if (method === 'turn/started') { turnId = params.turn?.id || turnId; interrupt(); }
        if (method === 'turn/completed' && turnId && params.turn?.id === turnId) { cleanup(); fail(stopped()); }
        return;
      }
      if (prior && !homeOver && params.threadId === tid) {
        const id = params.turn?.id;
        if (method === 'turn/started') { ran.add(id); if (special === 'compact') home ||= id; } // 줄이기의 답에는 차례가 없어요
        if (method.startsWith('item/') && params.item?.type === 'userMessage') home ||= params.turnId || '';
        const other = method === 'turn/completed' && id !== home;
        if (other) ends.set(id, params);
        findHome();
        if (other) return;
        if (method === 'turn/completed') homeOver = true; // 그 뒤는 목표가 이어 가는 차례
      }
      if (method === 'error' && params.willRetry === false && (!params.turnId || !turnId || params.turnId === turnId)) {
        finalError = params.error?.message || '';
      }
      const it = params.item;
      let afterShow = null;
      if (it?.type === 'collabAgentToolCall' && Array.isArray(it.receiverThreadIds)) {
        const link = [], refused = [];
        if (it.tool === 'wait') {
          const done = Object.entries(it.agentsStates || {}).filter(([, x]) => CHILD_END[x?.status] === 'completed').map(([id]) => id);
          if (method === 'item/started') waits.set(it.id, it.receiverThreadIds.length);
          else if (method === 'item/completed' && (done.length || waits.get(it.id) === 0)) took.push({ ids: done, at: Date.now() });
        }
        for (const child of it.receiverThreadIds) if (typeof child === 'string' && child && child !== tid && !elsewhere(child)) {
          const known = children.has(child), held = known ? null : lateOf(child);
          if (it.tool === 'spawnAgent') origins.made(child, here());
          else if (STARTS_CHILD.has(it.tool)) { if (origins.given(child, here())) (held || handle).allow(child); else refused.push([child, held]); }
          if (known) continue;
          // 앞 차례가 남긴 보조 에이전트면 일을 더 맡길 때만 데려와요(기다리기·닫기는 앞 차례의 줄이 그대로 따라감)
          const got = held && STARTS_CHILD.has(it.tool) && held.release(child);
          if (held && !got) continue;
          if (got) turns.set(child, got.turn);
          link.push(child);
          ownedThreads.add(child);
        }
        // 칸은 아래 showCodexEvent 가 만들어서, 그 뒤에 이어요(맡기기만 도는 것으로, 기다리기·닫기는 상태를 붙이지 않음)
        afterShow = () => {
          for (const child of link) children.link(child, it.id, { running: STARTS_CHILD.has(it.tool), quiet: it.tool === 'wait' });
          for (const child of link) if (turns.has(child)) { children.event(child, 'turn/started', { turn: { id: turns.get(child) } }); turns.delete(child); }
          kidStates(it.agentsStates);
          for (const [child, held] of refused) (children.has(child) ? handle : held || handle).refuse(child);
        };
      }
      // 최신 Codex는 에이전트 시작과 종료를 상위 스레드의 subAgentActivity로 알립니다.
      if (params.threadId && it?.type === 'subAgentActivity' && typeof it.agentThreadId === 'string' && it.agentThreadId && it.agentThreadId !== tid && it.agentThreadId !== reviewTid && !elsewhere(it.agentThreadId)) {
        const child = it.agentThreadId;
        if (method === 'item/started' && it.kind === 'started' && !children.has(child)) {
          origins.made(child, here());
          showKid(child, it.agentPath);
        } else if (method === 'item/completed' && (it.kind === 'completed' || it.kind === 'interrupted')) {
          over(child, { status: it.kind });
        } else if (method === 'item/completed' && it.kind === 'interacted') {
          const ok = origins.given(child, here()), held = children.has(child) ? null : lateOf(child);
          // 앞 차례에서 끝난 보조 에이전트에게 일을 더 시킴(말만 전했으면 차례가 시작되지 않아 줄도 없음)
          if (!held && !children.has(child)) { if (turns.has(child)) showKid(child, it.agentPath); else poked.set(child, it.agentPath); }
          (held || handle)[ok ? 'allow' : 'refuse'](child);
        }
      }
      // 압축 완료는 일반 대화에서도 발생하므로 해당 스레드 실행에만 알립니다.
      const didCompact = params.threadId === tid && (method === 'thread/compacted' || (method === 'item/completed' && it?.type === 'contextCompaction'));
      if (didCompact) {
        try { onContextCompacted?.({ threadId: tid, turnId: params.turnId || turnId, trigger: params.trigger || 'auto' }); } catch {}
      }
      // 압축 명령은 완료 이벤트에서 실행을 끝냅니다.
      if (special === 'compact' && didCompact) {
        cleanup('completed');
        return resolve(text || tr('agents.codex.compactDone'));
      }
      // 검토 결과: 검토를 마치며(exitedReviewMode) 돌려준 글을 답으로 씁니다.
      if (method === 'item/completed' && params.item?.type === 'exitedReviewMode' && typeof params.item.review === 'string' && params.item.review.trim()) text = params.item.review;
      // 계획 모드의 계획(실험 API): 끝난 plan 항목이 기준(조각을 이은 글은 다를 수 있음)
      if (method === 'item/plan/delta') sayProgress(onProgress, 'agents.progress.writingPlan');
      if (method === 'item/completed' && params.item?.type === 'plan') sayText(onProgress, ''); // 다 썼으면 진행 줄의 "계획을 쓰는 중"을 지워요
      if (method === 'item/completed' && params.item?.type === 'plan' && typeof params.item.text === 'string' && params.item.text.trim()) planText = params.item.text;
      if (method === 'turn/started') { turnId = params.turn?.id || turnId; waiting = false; clearTimeout(goalTimer); }
      if (method === 'thread/goal/updated' && params.goal) { goalNow = params.goal; goalSeen = true; }
      if (method === 'thread/goal/cleared') { goalNow = null; goalSeen = true; }
      if (method.startsWith('thread/goal/')) { tellGoal(); goalRests(); }
      // 경고·모델 바뀜·재시도·대화 줄이기: 진행 줄이나 대화 안 한 줄로(statusLine.mjs)
      const said = codexStatus(method, params);
      if (said && typeof said.progress === 'string' && (said.progress || mode === 'chat')) { if (said.progressKey) sayProgress(onProgress, said.progressKey, said.progressParams); else sayText(onProgress, said.progress); }
      // 설정 파일 경고는 앱을 켜 둔 동안 같은 글을 한 번만(대화마다 같은 경고가 쌓이지 않게)
      if (said?.notice && mode === 'chat' && !(said.notice.config && SHOWN_CONFIG_NOTES.has(said.notice.text))) {
        if (said.notice.config) SHOWN_CONFIG_NOTES.add(said.notice.text);
        feed.notice(said.notice.text, said.notice.tone);
      }
      showCodexEvent(feed, method, params, {
        cwd, onProgress, web, stopping: () => stoppedBy(signal),
        onEdit: onEdit && ((path, options) => editing(path, options)),
        onEditDone: onEditDone && edited,
        fileChanges, onAsk: later,
      });
      afterShow?.();
      if (method === 'thread/tokenUsage/updated') {
        const t = params.tokenUsage || {};
        if (t.last?.totalTokens && t.modelContextWindow) usage = { used: t.last.totalTokens, window: t.modelContextWindow, ...codexTokens(t.last) };
      }
      if (method === 'item/completed' && params.item?.type === 'agentMessage' && params.item.text) {
        const said = codexReplyShown(params.item.text, { phase: params.item.phase });
        if (!isAsync(params.item)) text = said || text;
        else if (!askLater && said) unasked.push(said); // 따로 물을 곳이 없는 실행은 답에 질문을 함께 넣어요
      }
      // 목표의 차례가 끝나도 Codex 가 다음 차례를 이어 시작할 수 있어 잠깐 기다립니다(그 사이 turn/started 가 오면 계속 받음).
      if (method === 'turn/completed' && special === 'goal' && params.turn?.status === 'completed' && goalNow?.status === 'active') {
        waiting = true;
        clearTimeout(goalTimer);
        goalTimer = setTimeout(() => { cleanup('completed'); resolve(text || tr('agents.codex.goalSet')); }, GOAL_NEXT_MS);
        return;
      }
      // 내 말의 답이 끝난 뒤 이어지는 목표도 이 실행이 받아 보여요(뒤에서 몰래 돌면 멈출 수도, 승인할 수도 없음)
      if (method === 'turn/completed' && params.turn?.status === 'completed' && goalGoes()) {
        mine ??= text;
        tellGoal();
        waiting = true;
        clearTimeout(goalTimer);
        goalTimer = setTimeout(() => {
          if (s.goals.active.has(tid)) void pauseGoal(s, tid, null, false); // 이제 볼 실행이 없으니 멈춰 두고 다음 말에서 이어요
          answered();
        }, CODEX_TIMEOUTS.goalMs);
        return;
      }
      if (method === 'turn/completed') {
        const status = params.turn?.status;
        cleanup(CHILD_END[status] || 'failed');
        if (status === 'completed') for (const x of took) { try { onTook?.(x); } catch {} }
        if (status === 'completed') resolve(last() || (special === 'compact' ? tr('agents.codex.compactDone') : special === 'review' ? tr('agents.codex.reviewDone') : text));
        else {
          const why = turnWhy(params, finalError);
          const error = new CodexError(tr('agents.codex.unfinished', { detail: whyTail(why) }), 'codex_turn', [why, s.stderrTail()].filter(Boolean).join('\n'));
          error.providerMessage = why;
          // 실패 이유 코드(TurnError.codexErrorInfo: usageLimitExceeded·rateLimitExceeded·…SpendLimitExceeded 등): 글이 아니라 이것으로 한도를 알아봐요(aiError.mjs).
          const info = params.turn?.error?.codexErrorInfo ?? params.turn?.error?.codex_error_info;
          if (info !== undefined && info !== null) error.codexErrorInfo = typeof info === 'string' ? info.slice(0, 80) : info && typeof info === 'object' ? { [String(Object.keys(info)[0] || '').slice(0, 80)]: true } : undefined;
          if (codexLimitKind(error.codexErrorInfo)) error.limit = { resetAt: codexResetAt(s.rateLimits), kind: codexLimitKind(error.codexErrorInfo) };
          fail(error);
        }
      }
    };
    // app-server 가 끝나거나 내려지면(멈춰서 내림 포함) turn/completed 가 오지 않으므로 여기서 끝냅니다.
    const onExit = e => { cleanup(); fail(e); };
    if (signal?.aborted) { reject(stopped()); return; }
    s.exitWaiters.add(onExit);
    s.listeners.add(listener);
    signal?.addEventListener('abort', interrupt, { once: true });
    // 승인 방식을 정해 넘긴 스레드는 일을 시킬 때마다 다시 못 박습니다(격리·질문 조사는 앱이 정한 것, 내 대화·흐름 작업은 고른 승인 방식이나 내 설정).
    const pinFrom = narrowOptions || threadOptions; // 좁혀 이어 갔으면 그 값을 턴마다 다시 못 박음
    const pin = pinFrom.approvalPolicy ? { approvalPolicy: pinFrom.approvalPolicy, ...(pinFrom.approvalsReviewer ? { approvalsReviewer: pinFrom.approvalsReviewer } : {}) } : {};
    // 목표: 정하면 Codex 가 차례를 스스로 시작합니다. 그 차례를 이 실행이 받아 보이고, 끝난 뒤 이어지는 차례가 없으면 끝냅니다(아래 goalWait).
    const begin = special === 'goal' ? s.request('thread/goal/set', { threadId: tid, objective: String(prompt).trim().slice(0, 4000), origin: 'user', status: 'active' }, { stuck: true }).then((r) => { goalNow = r?.goal || null; sayProgress(onProgress, 'agents.progress.startGoal'); return r; })
      : special === 'compact' ? s.request('thread/compact/start', { threadId: tid }, { stuck: true })
      : special === 'review' ? s.request('review/start', { threadId: tid, target: reviewTargetOf(prompt, reviewTarget), delivery: 'inline' }, { stuck: true })
      : s.request('turn/start', { threadId: tid, input: turnInput, ...pin, ...extra, ...(userTurn || hide ? { clientUserMessageId: no || messageNo(hide) } : {}) }, { stuck: true });
    if (special === 'compact') sayProgress(onProgress, 'agents.progress.compacting');
    if (special === 'review') sayProgress(onProgress, 'agents.progress.reviewing');
    begin.then((r) => {
      if (no) tellFate(no, 'read'); // 고칠 점은 새 차례의 첫 말로 들어감
      if (special === 'goal') forgetGoal(tid); // 새 목표를 정했으면 그것으로
      else if (!special && userTurn && !signal?.aborted) { // 줄이기·검토나 흐름·봇의 일 뒤에는 이어질 목표를 보일 곳이 없어 다음 말에 맡겨요
        void releaseGoal(s, tid, signal, () => finished && CODEX_TIMEOUTS.goalMs > 0).finally(() => { releasing = false; goalRests(); });
      }
      if (finished) return;
      if (prior) { replied = r?.turn?.id || (special === 'compact' ? '' : prior); findHome(); }
      // 목표를 정했는데 Codex 가 차례를 시작하지 않으면(멈춘 목표 등) 기다리지 않고 끝냅니다.
      if (special === 'goal' && !turnId) goalTimer = setTimeout(() => { cleanup('completed'); resolve(text || tr('agents.codex.goalSet')); }, GOAL_NEXT_MS * 2);
      turnId = home || r?.turn?.id || turnId;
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
    tellMode(planned);
    if (planned) plannedThreads.add(tid); // 이 차례가 멈춤·오류로 끝나도 다음 보통 차례에 default 를 넘김
    else if (first.collaborationMode) plannedThreads.delete(tid);
    // 모든 세션 재시작 사유(missing·access·update·config)는 새 스레드의 첫
    // 차례입니다. 기존 세션용 델타를 붙이지 않고 완성 프롬프트를 사용합니다.
    if (restarted && typeof sessionFallbackPrompt === 'function') sessionFallbackPrompt = await sessionFallbackPrompt();
    const turnPrompt = restarted && sessionFallbackPrompt ? sessionFallbackPrompt : prompt;
    result = await runTurn(codexInput(mode, turnPrompt, images, skills), { ...carried, ...first, ...(turnContext ? { additionalContext: turnContext } : {}) }, masked, answerTo ? messageNo(masked, answerTo) : '');
    // 계획을 받았으면 승인 카드로 묻고, 승인하면 보통 모드로 이어서 진행합니다. [계속 계획]이면 계획을 답으로 두고 계획 모드에 머뭅니다.
    // 카드가 떠 있는 동안 보낸 말(일하는 중에 보내기)은 고칠 점: 카드를 닫고 그 말로 계획 차례를 다시 돌려 새 계획을 다시 묻습니다.
    let answer = null;
    // 승인하면 이어서 도는 방식: 지금 고른 것(남의 글이 든 차례면 이 차례보다 넓히지 않음)
    const planNext = () => {
      const approval = (pickedNow || approvalNow)?.()?.approval ?? usedApproval;
      return { approval, go: approval === usedApproval ? turnMode : planGoAccess(chatAccess(approval, stand), here().foreign ? turnMode : null) };
    };
    let shown = null; // 카드에 보인 방식(고르는 대로 카드를 다시 그릴 때마다 바뀜)
    const planCard = () => codexPlanChoices((shown = planNext()).go);
    while (planned && planText) {
      const ask = { ctrl: new AbortController(), feedback: null, sent: null };
      planAsk = ask;
      if (steer) onSteer({ tells: true, send: steer, plan: true });
      try {
        answer = await approve({ ai: 'codex', tool: tr('agents.look.plan'), kind: 'plan', detail: planText, noRemember: true, planChoices: planCard, signal: ask.ctrl.signal });
      } catch (e) {
        ask.sent?.(false);
        throw e;
      } finally {
        planAsk = null;
        if (steer && !signal?.aborted) onSteer({ tells: true, send: steer });
      }
      if (signal?.aborted) { ask.sent?.(false); throw stopped(); } // 답을 받지 못한 계획은 끝난 답이 아니에요: 다른 멈춤처럼 까닭과 [다시 하기]가 남게
      if (ask.feedback === null) break;
      ask.sent?.(true);
      // 고칠 점으로 계획 차례를 다시 돌려요(계획 모드 그대로). 새 계획이 오면 다시 묻고, 계획 없이 끝나면 그 답을 둬요.
      planText = '';
      answer = null;
      result = await runTurn(codexInput(mode, ask.feedback, [], ask.skills || []), collabFor('plan'), isMasked({ clientId: ask.no }), ask.no);
    }
    if (planned && planText) {
      const [first, ...rest] = codexPlanChoices((shown ||= planNext()).go).map((c) => c[0]);
      if (answer === first || rest.includes(answer)) {
        // 카드가 떠 있는 동안 방식을 바꿨을 수 있어, 누른 카드가 말한 방식을 적고 이어지는 차례에도 그 방식을 실어요
        const next = answer === first ? shown : { approval: 'auto', go: usedApproval === 'auto' ? turnMode : planGoAccess(chatAccess('auto', stand)) };
        nextApproval = next.approval;
        planned = false;
        feed.notice(tr('agents.codex.planApproved'), 'info');
        const { go } = next;
        const same = go.sandbox === turnMode.sandbox && go.approvalPolicy === turnMode.approvalPolicy;
        const auto = same ? {} : { approvalPolicy: go.approvalPolicy, sandboxPolicy: sandboxPolicy(go.sandbox, myConfig) };
        if (!same) { turnMode = go; usedApproval = nextApproval; }
        tellMode(false, { approval: nextApproval, collab: '' });
        const more = await runTurn(codexInput(mode, CODEX_PLAN_GO, [], []), { ...collabFor('default'), ...auto });
        plannedThreads.delete(tid);
        const said = [planText, String(ahead || more || '')].filter((x) => String(x).trim()).join('\n\n');
        if (ahead) { ahead = said; result = more; } else result = said;
      } else if (!String(result || '').trim()) result = planText;
    } else if (planned && !String(result || '').trim() && planText) result = planText;
    keepLate();
  } catch (e) {
    s.listeners.delete(watch);
    if (children.running().length || kinTurns().length) void haltAll(stoppedBy(signal) ? 'stopped' : 'failed');
    throw e;
  } finally {
    turnOver = true;
    for (const no of [...said.keys()]) tellFate(no, 'unknown');
    signal?.removeEventListener('abort', endAsks);
    firstStarted.resolve(null);
    if (steer) onSteer(null);
    if (!slot) reviews.clear();
  }
  // access: 이 스레드에 쓴 승인 방식(방 상태에 저장해 다음에 견줌), opened: 실제로 열린 범위(내 설정이 전체 접근인지 알리는 데 씀)
  const lastOpen = usedApproval === (access || '') ? want : turnMode;
  const text = [...unasked, String(result).trim()].filter(Boolean).join('\n\n');
  return { text, ...(ahead.trim() && text ? { texts: [ahead.trim(), text] } : {}), ...(ahead.trim() && text ? { shown: [ahead] } : answerEarly ? { shown: [text] } : {}), ...(answerKept ? { kept: true } : {}), turnId: mode === 'chat' && !special ? firstTurn : null, threadId: mode === 'chat' && !noRecord ? tid : null, newThread: mode === 'chat' && tid !== threadId, restarted, narrowed, access: mode === 'chat' ? { approval: usedApproval, sandbox: lastOpen.sandbox || '', approvalPolicy: lastOpen.approvalPolicy || '', ...(planned ? { collab: 'plan' } : {}) } : null, ...(nextApproval !== null && !onMode ? { codexMode: { approval: nextApproval, collab: '' } } : {}), ...(goalSeen ? { goal: goalView(tid, goalNow) } : {}), opened: opened ? { sandbox: opened.sandbox?.type || '', approvalPolicy: opened.approvalPolicy || '' } : null, blocked, parts: feed?.parts() || [], refs: feed?.refs() || [], usage };
}

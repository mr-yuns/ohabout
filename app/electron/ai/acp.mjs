// ACP(Agent Client Protocol) 에이전트를 ohabout 대화 화면으로 씁니다(Cursor·Copilot·Gemini·Qwen 등, electron/agentPlatforms.mjs 의 connect 'acp').
// - 사용자 Mac 에 설치·로그인된 CLI 를 백그라운드 프로세스로 띄우고(예: `cursor-agent acp`), 표준 입출력으로 JSON-RPC 메시지만 주고받습니다.
//   터미널 창이나 셸 화면은 없고, 에이전트가 보낸 생각·도구 사용·고친 파일·할 일·답 글을 feed 조각으로 바꿔 Claude·Codex 와 같은 화면에 그립니다.
// - 로그인은 각 CLI 의 것을 그대로 씁니다(API 키를 받지 않음). 로그인이 필요하다고 답하면 터미널에서 할 명령을 알려 줍니다.
// - 파일 읽기·쓰기와 명령 실행은 에이전트가 자기 도구로 합니다(ohabout 은 fs·terminal 능력을 열지 않음). 에이전트가 승인을 물으면
//   고른 승인 방식(ACP_MODES)대로 저절로 답하거나 ohabout 승인 카드로 묻습니다(ai/acpOptions.mjs 의 acpAutoAnswer).
// - 세션 설정(모델·모드·생각 수준 등)은 ACP 표준만 씁니다: configOptions → session/set_config_option, 없으면 modes → session/set_mode,
//   옛 models → session/set_model. 플랫폼마다 따로 나누지 않습니다. 받은 목록은 onSettings 로 알려 화면이 세션을 열기 전에도 보이게 합니다.
// - 세션(범위)마다 프로세스를 하나 두고 이어 씁니다. 오래 쓰지 않으면 닫고, 다음에 보낼 때 session/load(또는 resume)로 이어 갑니다.
// Electron 을 쓰지 않습니다(시험: test/acp.test.mjs).
import { BRAND_NAME } from '../../core/brand.mjs';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, extname, isAbsolute, relative } from 'node:path';
import { liveFeed, diffBlock } from './feed.mjs';
import { keepImage } from './aiStore.mjs';
import { childEnv, locate } from './locate.mjs';
import { cliName, platformOf, platformName } from '../agentPlatforms.mjs';
import { elicitFields } from './elicit.mjs';
import { koSettingName } from './acpKo.mjs';
import { koT, t } from '../../core/i18n/index.mjs';
import { ownError } from './ownError.mjs';
import { stoppedBy } from '../aiError.mjs';
import { acpAutoAnswer, acpSettings, acpTopWanted, acpWrites, calmRunPlan, isModeSetting, isModelSetting, riskyChoice, safeRunPlan, unsafeLeft } from './acpOptions.mjs';
import { prepareIsolation, spawnIsolated } from './isolation.mjs';
import { allowOption, ohaboutCalls } from './acpMcp.mjs';
import { acpMcpProblems, isolatedAiOptions } from '../simHooks.mjs';
import * as appLog from '../appLog.mjs';

// 거절 뒤 이어 가기 말을 보냈다는 앱 기록 한 줄의 표지(화면·결과에는 넣지 않음). 실제 AI 확인 도구(scripts/sim/spike.mjs harness)가 이 줄을 세요.
export const CONTINUATION_LOG = 'continuation sent after an agent-ended turn';

export const ACP_PROTOCOL_VERSION = 1;
export const ACP_IDLE_MS = 10 * 60e3; // 이만큼 쓰지 않은 에이전트 프로세스는 닫습니다
const START_MS = 60e3; // 시작(initialize·session/new)을 기다리는 최대 시간
const CANCEL_WAIT_MS = 5e3; // 멈춘 뒤 에이전트가 차례를 끝내길 기다리는 시간
const LINE_MAX = 32 * 1024 * 1024; // 한 줄(메시지 하나)의 상한
const IMAGE_MAX = 8 * 1024 * 1024;
const STDERR_KEEP = 4000;
const SETTLE_MS = 3e3; // 방금 연 세션에서 설정 목록 갱신(config_option_update)을 기다리는 최대 시간

const friendly = (message, code) => Object.assign(new Error(message), { friendly: true, ...(code ? { code } : {}) });
/** 남의 글을 다루는 실행을 안전한 설정으로 맞추지 못했을 때의 안내 */
// [매번 묻기로 실행]으로 돌리지 못함(3a-2): 조용히 원래 방식으로 돌리지 않고 실행하지 않아요. 이름 뒤에 조사를 붙이지 않아요.
const wideText = (agent, names) => t('agents.acp.wideText', { agent: platformName(agent), names: names.join(', ') });
const calmText = (agent, names) => t('agents.acp.calmText', { agent: platformName(agent), names: names.join(', ') });
const unsafeText = (agent, names) => t('agents.acp.unsafeText', { agent: platformName(agent), names: names.join(', ') });

/** 줄 단위 JSON-RPC 2.0 통로. 에이전트가 보낸 요청(onRequest)과 알림(onNotify)을 받고, 내 요청은 request() 로 보냅니다. */
export class AcpPeer {
  constructor(input, output, { onRequest = async () => null, onNotify = () => {}, onClose = () => {} } = {}) {
    this.out = output;
    this.onRequest = onRequest;
    this.onNotify = onNotify;
    this.onClose = onClose;
    this.pending = new Map();
    this.seq = 0;
    this.closed = false;
    let buf = '';
    input.setEncoding?.('utf8');
    input.on('data', (chunk) => {
      buf += chunk;
      if (buf.length > LINE_MAX && !buf.includes('\n')) { buf = ''; return; }
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line) this.receive(line);
      }
    });
    input.on('end', () => this.close(ownError(t('agents.acp.closedByAgent'))));
    input.on('error', (e) => this.close(e));
  }
  receive(line) {
    let msg;
    try { msg = JSON.parse(line); } catch { return; } // 로그 같은 JSON 아닌 줄은 넘깁니다
    if (!msg || typeof msg !== 'object') return;
    if (msg.method && msg.id !== undefined && msg.id !== null) {
      Promise.resolve().then(() => this.onRequest(msg.method, msg.params || {}))
        .then((result) => this.send({ jsonrpc: '2.0', id: msg.id, result: result ?? null }))
        .catch((e) => this.send({ jsonrpc: '2.0', id: msg.id, error: { code: e?.rpcCode || -32603, message: String(e?.message || e) } }));
      return;
    }
    if (msg.method) { try { this.onNotify(msg.method, msg.params || {}); } catch { /* 화면 갱신 실패는 통로를 끊지 않음 */ } return; }
    const wait = this.pending.get(msg.id);
    if (!wait) return;
    this.pending.delete(msg.id);
    if (msg.error) wait.reject(Object.assign(new Error(msg.error.message || t('agents.acp.rpcError')), { rpcCode: msg.error.code, data: msg.error.data }));
    else wait.resolve(msg.result);
  }
  send(obj) {
    if (this.closed) return;
    try { this.out.write(`${JSON.stringify(obj)}\n`); } catch { /* 닫힌 통로 */ }
  }
  request(method, params, { signal = null, timeoutMs = 0 } = {}) {
    if (this.closed) return Promise.reject(this.closeError || ownError(t('agents.acp.connectionClosed')));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      let timer = null;
      const done = (fn) => (v) => { clearTimeout(timer); signal?.removeEventListener?.('abort', onAbort); fn(v); };
      const onAbort = () => { this.pending.delete(id); done(reject)(ownError(t('agents.stopped'), { code: 'stopped' })); };
      this.pending.set(id, { resolve: done(resolve), reject: done(reject) });
      if (timeoutMs) timer = setTimeout(() => { this.pending.delete(id); done(reject)(friendly(t('agents.acp.noReply', { n: Math.round(timeoutMs / 1000) }))); }, timeoutMs);
      signal?.addEventListener?.('abort', onAbort, { once: true });
      this.send({ jsonrpc: '2.0', id, method, params });
    });
  }
  notify(method, params) { this.send({ jsonrpc: '2.0', method, params }); }
  close(err) {
    if (this.closed) return;
    this.closed = true;
    this.closeError = err || ownError(t('agents.acp.connectionClosed'));
    for (const w of this.pending.values()) w.reject(this.closeError);
    this.pending.clear();
    this.onClose(this.closeError);
  }
}

/** ACP 오류가 "로그인 필요"인지(code -32000 또는 auth_required 표지) */
export const isAuthRequired = (e) => e?.rpcCode === -32000 || /auth(entication)?[_ ]required|not (logged|signed) in|login required/i.test(String(e?.message || ''));

/** 로그인이 필요할 때 보일 글 */
export function loginHint(agent) {
  const p = platformOf(agent);
  const cmd = p?.login || p?.cmd || agent;
  return t('agents.acp.loginNeeded', { agent: platformName(agent), cmd });
}

// label 은 사전 키예요(보이는 곳에서 t 로 찾아요: 모듈을 불러올 때 글을 굳히지 않음).
const KIND = {
  read: { group: 'read', label: 'agents.look.read' },
  edit: { group: 'edit', label: 'agents.look.edit' },
  delete: { group: 'edit', label: 'agents.look.delete' },
  move: { group: 'edit', label: 'agents.look.move' },
  search: { group: 'search', label: 'agents.look.search' },
  execute: { group: 'command', label: 'agents.look.execute' },
  fetch: { group: 'web', label: 'agents.look.fetch' },
  think: { group: 'other', label: 'agents.look.think' },
  switch_mode: { group: 'other', label: 'agents.look.switchMode' },
  other: { group: 'mcp', label: 'agents.look.other' },
};
const EDITS = new Set(['edit', 'delete', 'move']);
// 도구 상태(ACP tool_call 의 status). 끝난 상태 failed·cancelled 는 finish 가 거절함·멈춤·실패로 나눠요(acpEndStatus).
const STATUS = { pending: 'running', in_progress: 'running', completed: 'done', failed: 'error', cancelled: 'error' };
/**
 * 끝난 도구의 ohabout 상태(순수 함수). Claude·Codex 와 같은 규칙이에요(test/agentFailures.test.mjs).
 * - completed → 완료(done)
 * - failed·cancelled 인데 사람이 그 권한 요청을 거절함(route.deny) → 거절함(denied)
 * - failed·cancelled 인데 사람이 이 차례를 멈춤(stopping) → 멈춤(stopped)
 * - 그 밖 → 실패(error)
 * stopping(status): 실시간은 멈춤 신호(signal.aborted). 지난 기록은 cancelled 만 멈춤으로 봐요: ACP 에서 cancelled 는 클라이언트가
 * 차례를 멈췄을 때 끝나지 않은 도구에 붙이는 값이기 때문이에요(ACP 문서 Prompt Turn › Cancellation). 기록에는 거절이 남지 않아요.
 */
export function acpEndStatus(status, { denied = false, stopping = null } = {}) {
  const base = STATUS[status] || status;
  if (base === 'done' || base === 'running') return base;
  if (denied) return 'denied';
  if (stopping?.(status)) return 'stopped';
  return base === 'error' ? 'error' : base;
}

const realCwd = new Map();
const realOf = (cwd) => { if (!realCwd.has(cwd)) { let r = cwd; try { r = realpathSync(cwd); } catch { /* 없는 폴더 */ } realCwd.set(cwd, r); } return realCwd.get(cwd); };
// 작업 폴더 기준 경로로 줄입니다. 에이전트가 실제 경로(/private/var… 같은 링크를 푼 경로)로 알려 줄 때도 줄입니다.
const shortPath = (p, cwd) => {
  const s = String(p || '');
  if (!s || !cwd || !isAbsolute(s)) return s;
  for (const base of new Set([cwd, realOf(cwd)])) {
    const r = relative(base, s);
    if (r && !r.startsWith('..') && !isAbsolute(r)) return r;
  }
  return s;
};
const textOf = (content) => {
  if (!content) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map(textOf).join('');
  if (content.type === 'text') return String(content.text || '');
  if (content.type === 'content') return textOf(content.content);
  if (content.type === 'resource') return String(content.resource?.text || '');
  // 자료 링크(resource_link)는 이름을 글자로 한 Markdown 링크로(예전에는 주소가 날글로 붙어 눌러지지 않았음). 화면이 웹 주소·이 Mac 파일을 가려 엽니다.
  if (content.type === 'resource_link') return resourceLink(content);
  return '';
};
/** resource_link → "[이름](주소)"(순수 함수). 주소가 없으면 이름만, 이름이 없으면 주소만. 괄호·대괄호는 링크가 깨지지 않게 바꿉니다. */
export function resourceLink(c) {
  const uri = String(c?.uri || '').trim();
  const name = String(c?.title || c?.name || '').replace(/[[\]]/g, '').trim();
  if (!uri) return name;
  const target = /[\s()]/.test(uri) ? `<${uri.replace(/[<>]/g, '')}>` : uri;
  return `[${name || uri.split('/').filter(Boolean).pop() || uri}](${target})`;
}
// 도구 결과의 이미지(content 안의 { type: 'image', data, mimeType })
const imagesOf = (content) => (Array.isArray(content) ? content : []).map((x) => (x?.type === 'content' ? x.content : x)).filter((x) => x?.type === 'image' && typeof x.data === 'string').slice(0, 8);
/** 도구의 rawOutput(에이전트마다 모양이 다름) → 보일 글과 종료 코드(순수 함수). 글이 없으면 ''. */
export function rawOutputText(raw) {
  if (raw === undefined || raw === null) return { text: '' };
  if (typeof raw === 'string') return { text: raw };
  if (typeof raw !== 'object') return { text: String(raw) };
  const pick = ['output', 'stdout', 'formatted_output', 'aggregated_output', 'content', 'text', 'result'].map((k) => raw[k]).find((v) => typeof v === 'string' && v.trim());
  const err = typeof raw.stderr === 'string' && raw.stderr.trim() ? raw.stderr : '';
  const code = [raw.exit_code, raw.exitCode, raw.code].find((v) => Number.isInteger(v));
  let text = [pick, err].filter(Boolean).join(pick && err ? '\n' : '');
  if (!text) { try { text = JSON.stringify(raw, null, 2); } catch { text = ''; } }
  if (text === '{}') text = '';
  return { text: text.slice(0, 200000), ...(code !== undefined ? { exit: code } : {}) };
}

/** 도구 호출 한 건의 보이는 모양(순수 함수): 묶음·이름·대상·입력 */
/**
 * 도구 호출의 바뀌는 내용(순수 함수): content 의 diff 가운데 경로나 내용이 있는 것만. 없으면 rawInput 의 경로·바꿀 글(oldStr/newStr 등)로 만듭니다.
 * Kiro 는 권한 요청 전에 경로·내용이 빈 diff 를 보내고, 실제 내용은 rawInput(path·oldStr·newStr)에만 둡니다(실제 kiro-cli 3.6 로 확인).
 */
export function callDiffs(call) {
  const real = (call?.content || []).filter((x) => x?.type === 'diff' && (x.path || x.oldText || x.newText));
  if (real.length) return real;
  const raw = call?.rawInput && typeof call.rawInput === 'object' ? call.rawInput : {};
  const path = raw.path || raw.file_path || raw.filePath || raw.file || '';
  const pick = (...keys) => keys.map((k) => raw[k]).find((v) => typeof v === 'string');
  const oldText = pick('oldStr', 'old_str', 'old_string', 'oldText', 'old_text');
  const newText = pick('newStr', 'new_str', 'new_string', 'newText', 'new_text') ?? (EDITS.has(call?.kind) ? pick('content', 'file_text', 'text') : undefined);
  if (!path || (oldText === undefined && newText === undefined)) return [];
  return [{ type: 'diff', path, oldText: oldText ?? null, newText: newText ?? '' }];
}

export function toolLook(call, cwd = '') {
  const k = KIND[call?.kind] || KIND.other;
  const raw = call?.rawInput && typeof call.rawInput === 'object' ? call.rawInput : {};
  const first = Array.isArray(call?.locations) ? call.locations.find((l) => l?.path) : null;
  // 자리의 줄 번호(locations[].line)는 대상 뒤에 ":12" 로 붙이고, 눌러서 열 때 그 줄로 갑니다.
  const line = Number.isInteger(first?.line) && first.line > 0 ? first.line : 0;
  const loc = first ? `${shortPath(first.path, cwd)}${line ? `:${line}` : ''}` : '';
  const cmd = typeof raw.command === 'string' ? raw.command : Array.isArray(raw.command) ? raw.command.join(' ') : '';
  const target = call?.kind === 'execute' ? (cmd || call?.title || '') : (loc || raw.pattern || raw.query || raw.url || call?.title || '');
  const label = call?.kind && KIND[call.kind] && call.kind !== 'other' ? t(k.label) : (call?.title || call?.name || t(k.label));
  const input = Object.keys(raw).length ? JSON.stringify(raw, null, 2) : '';
  const abs = first && isAbsolute(String(first.path)) ? String(first.path) : '';
  const url = typeof raw.url === 'string' ? raw.url : '';
  // 읽은 문서를 고를 때 쓰는 표지(referenceDocuments.mjs): toolKind 알린 종류(모르는 종류는 other, 웹 페이지 읽기 fetch 와 찾기 search 를 가림),
  // toolName 에이전트가 준 도구 이름, located 위치(상대 경로 포함)가 있었음(이 Mac 의 파일을 다룬 도구).
  const located = Array.isArray(call?.locations) && call.locations.some((l) => l?.path);
  return { tool: call?.name || call?.kind || 'tool', label, target: String(target || ''), group: k.group, input, ...(abs ? { path: abs, line } : {}), ...(url ? { url } : {}),
    toolKind: KIND[call?.kind] ? call.kind : 'other', ...(typeof call?.name === 'string' && call.name ? { toolName: call.name } : {}), ...(located ? { located: true } : {}) };
}

/** 에이전트가 알린 / 명령 목록(available_commands_update) → [{ name, description, hint }] */
export const commandList = (u) => (Array.isArray(u?.availableCommands) ? u.availableCommands : []).slice(0, 200)
  .filter((c) => typeof c?.name === 'string' && c.name)
  .map((c) => ({ name: c.name, description: typeof c.description === 'string' ? c.description : '', hint: typeof c.input?.hint === 'string' ? c.input.hint : '' }));

// 거절한 도구를 글에 적을 이름: 에이전트가 준 이름·제목·종류에서 주소·호스트·경로·파일 이름 같은 낱말(글자 사이에 . : @ / \ 가 있거나 ~·/·\ 가 든 것, . 로 시작하는 것)을
// 빼고, 남은 낱말은 글자·숫자·_·- 만 두어 40자까지(없으면 'tool'). 에이전트가 준 글이라 그대로 옮기지 않아요(예: Grok 의 "Fetch: https://example.com" → "Fetch").
const deniedToolName = (call) => {
  const clean = (v) => String(v ?? '').replace(/[a-z][a-z0-9+.-]*:\/\/\S*/gi, ' ').split(/\s+/)
    .filter((w) => w && !/\w[.:@\\/]\w/.test(w) && !/[\\/~]/.test(w) && !w.startsWith('.'))
    .map((w) => w.replace(/[^\p{L}\p{N}_-]/gu, '')).filter(Boolean).join(' ').slice(0, 40).replace(/^[\s-]+|[\s-]+$/g, '');
  return [call?.name, call?.title, call?.kind].map(clean).find(Boolean) || 'tool';
};

/**
 * ACP session/update 알림을 feed 로 옮기는 번역기(순수: feed 와 상태만 만짐). 반환한 함수에 update 를 넣습니다.
 * state: { usage, modes, models, commands, title } 를 채웁니다.
 */
export function updateTranslator(feed, { cwd = '', state = {}, stopping = null } = {}) {
  const calls = new Map(); // toolCallId → { kind, title, shown: 'tool'|'diff'|null, diffs: n, status }
  const deniedIds = new Set(); // 거절한 권한 요청의 id(도구 알림이 그 뒤에 와도 거절함으로)
  const deniedNames = []; // 이 차례에 거절한 도구의 이름(deniedToolName, 거절한 차례로)
  const showTool = (id, c) => {
    if (c.shown) return;
    c.shown = 'tool';
    feed.tool(id, toolLook(c, cwd));
    // 웹 읽기는 읽은 주소만 참고 자료로 남깁니다(주소가 늦게 오면 그때 남김: Cursor 는 첫 알림의 제목이 "Web Fetch").
    if (c.kind === 'fetch') feed.ref?.('url', toolLook(c, cwd).url || '');
    else feed.ref?.('file', c.kind === 'read' ? toolLook(c, cwd).target : '');
  };
  // 생각 도구(kind 'think', 예: 생각을 도구로 알리는 에이전트): 도구 줄이 아니라 생각 칸으로 보입니다(Claude·Codex 의 생각과 같게).
  const think = (c, text) => {
    const t = String(text || '');
    if (!t || t === c.thought) return;
    const add = t.startsWith(c.thought) ? t.slice(c.thought.length) : `${c.thought ? '\n\n' : ''}${t}`;
    c.thought = t;
    feed.thinking(add);
  };
  const applyContent = (id, c, content) => {
    if (c.kind === 'think') {
      think(c, (content || []).filter((x) => x?.type === 'content' || x?.type === 'text').map(textOf).join(''));
      return;
    }
    for (const img of imagesOf(content)) { const ref = keepImage(img.data, { persist: feed.persist !== false }); if (ref && !c.images.some((x) => x.ref === ref.ref)) c.images.push(ref); }
    let said = '';
    for (let item of content || []) {
      if (item?.type === 'diff') {
        if (!item.path && !item.oldText && !item.newText) continue; // 빈 diff(Kiro 가 권한 요청 전에 보냄)는 버림
        // Kiro 3.x 는 diff 경로를 file:// 주소로 줍니다(실제 kiro-cli 로 확인, test/fixtures/acp-kiro-tools.json). 경로로 풀어 씁니다.
        if (/^file:\/\//i.test(String(item.path || ''))) { let p = String(item.path).replace(/^file:\/\//i, ''); try { p = decodeURIComponent(p); } catch {} item = { ...item, path: p }; }
        const did = `${id}#${c.diffs++}`;
        const created = item.oldText === null || item.oldText === undefined;
        feed.diff(did, shortPath(item.path, cwd), diffBlock(created ? '' : item.oldText, item.newText ?? ''), { status: STATUS[c.status] || 'running', path: isAbsolute(String(item.path || '')) ? item.path : '', created });
        c.diffIds.push(did);
        if (!c.shown) c.shown = 'diff';
      } else if (item?.type === 'content' || item?.type === 'text') {
        said += textOf(item);
      } else if (item?.type === 'terminal' && c.shown !== 'diff') {
        showTool(id, c);
      }
    }
    // 도구의 content 는 그때까지의 내용 전체입니다: 늘어난 뒷부분만 이어 붙이고, 달라졌으면 끝날 때 통째로 바꿉니다.
    if (!said) return;
    if (c.shown === 'tool' && said.startsWith(c.out)) feed.output(id, said.slice(c.out.length));
    else c.replace = true;
    c.out = said;
  };
  const finish = (id, c, status) => {
    if (c.kind === 'think') {
      if (!c.done && !c.thought) think(c, c.title || '');
      if (!c.done) feed.part();
      c.done = true;
      return;
    }
    // 파일 수정인데 diff 를 받지 못했으면 rawInput 의 바꿀 글로 고친 파일 칸을 만듭니다(끝난 것만).
    if (!c.diffs && EDITS.has(c.kind) && (STATUS[status] || status) === 'done') { const made = callDiffs(c); if (made.length) applyContent(id, c, made); }
    if (!c.shown) showTool(id, c);
    // 승인을 거절한 도구는 에이전트가 failed·cancelled 로 끝내도 "거절함", 사람이 멈춘 차례면 "멈춤"으로 둡니다(실패로 따로 세지 않게).
    // 돌지 않은 도구(rawOutput.rejected: Cursor 는 거절돼도 completed 로 끝냄, _meta.toolNotRun: Grok)와 사람이 거절한 도구는 completed 여도 완료가 아닙니다
    // (거절 글이 읽은 문서·결과로 쓰이지 않게).
    const notRun = c.rawOutput?.rejected === true ? 'rejected' : c.notRun;
    const ended = (notRun || c.denied) && (STATUS[status] || status) === 'done' ? 'failed' : status;
    const st = acpEndStatus(ended, { denied: !!c.denied || notRun === 'rejected', stopping });
    // 글 결과(content)가 없으면 rawOutput(명령 출력·종료 코드 등)으로 채웁니다. 결과가 잘렸으면 전체를 넘겨 feed 가 보관합니다.
    const raw = c.out ? { text: '' } : rawOutputText(c.rawOutput);
    const out = c.out || raw.text;
    const exit = raw.exit ?? rawOutputText(c.rawOutput).exit;
    if (c.shown === 'tool') feed.toolDone(id, { status: st, ...((c.replace || !c.out || c.out.length > 4000) && out ? { output: out } : {}), images: c.images, ...(Number.isInteger(exit) ? { exit } : {}) });
    for (const d of c.diffIds) feed.toolDone(d, { status: st });
  };
  const route = (u) => {
    if (!u || typeof u !== 'object') return;
    switch (u.sessionUpdate) {
      case 'agent_message_chunk': feed.text(textOf(u.content)); break;
      case 'agent_thought_chunk': feed.thinking(textOf(u.content)); break;
      case 'user_message_chunk': break; // 내가 보낸 말(다시 불러올 때)은 ohabout 기록에 있습니다
      case 'tool_call': {
        const id = String(u.toolCallId || '');
        if (!id || calls.has(id)) break;
        const c = { kind: u.kind || 'other', title: u.title || '', name: u.name || '', rawInput: u.rawInput, rawOutput: u.rawOutput, locations: u.locations, status: u.status || 'pending', shown: null, diffs: 0, diffIds: [], out: '', images: [], thought: '' };
        if (u._meta?.toolNotRun) c.notRun = String(u._meta.toolNotRun);
        if (deniedIds.has(id)) c.denied = true;
        calls.set(id, c);
        if (c.kind === 'think') feed.part();
        // 파일 수정은 diff 가 오면 고친 파일 칸으로만 보입니다(Claude 의 Edit 처럼). diff 없이 끝나면 도구 칸으로 보입니다.
        else if (!EDITS.has(c.kind)) showTool(id, c);
        applyContent(id, c, u.content);
        if (STATUS[c.status] && STATUS[c.status] !== 'running') finish(id, c, c.status);
        break;
      }
      case 'tool_call_update': {
        const id = String(u.toolCallId || '');
        let c = calls.get(id);
        if (!c) { c = { kind: u.kind || 'other', title: u.title || '', status: 'pending', shown: null, diffs: 0, diffIds: [], out: '', images: [], thought: '', ...(deniedIds.has(id) ? { denied: true } : {}) }; calls.set(id, c); }
        for (const f of ['kind', 'title', 'name', 'rawInput', 'rawOutput', 'locations']) if (u[f] !== undefined && u[f] !== null) c[f] = u[f];
        if (u._meta?.toolNotRun) c.notRun = String(u._meta.toolNotRun);
        // 이미 보인 도구 칸에 뒤 알림의 종류·제목·이름·입력·위치를 반영합니다(Grok 은 kind 를, Cursor 는 주소를 뒤 알림에서야 줌).
        if (c.shown === 'tool' && ['kind', 'title', 'name', 'rawInput', 'locations'].some((f) => u[f] !== undefined && u[f] !== null)) {
          const look = toolLook(c, cwd);
          feed.toolInfo?.(id, look);
          if (c.kind === 'fetch' && look.url) feed.ref?.('url', look.url);
        }
        if (Array.isArray(u.content)) {
          // 갱신의 content 는 그 도구의 내용 전체입니다. 이미 보인 diff 는 다시 넣지 않습니다.
          applyContent(id, c, c.diffs ? u.content.filter((x) => x?.type !== 'diff') : u.content);
        }
        if (u.status) {
          c.status = u.status;
          if (STATUS[u.status] && STATUS[u.status] !== 'running') finish(id, c, u.status);
        }
        break;
      }
      case 'plan': feed.plan((u.entries || []).map((e) => ({ text: e.content, status: e.status }))); break;
      case 'usage_update': if (u.size > 0) state.usage = { used: Number(u.used) || 0, window: Number(u.size), ...(u.cost?.amount > 0 && /usd/i.test(u.cost.currency || '') ? { cost: Number(u.cost.amount) } : {}) }; break;
      case 'current_mode_update': case 'config_option_update': break; // 세션 설정은 AcpAgent 가 늘 받습니다(차례 밖에서 와도)
      case 'available_commands_update': state.commands = commandList(u); break;
      case 'session_info_update': if (typeof u.title === 'string' && u.title.trim()) state.title = u.title.trim(); break;
      default: break;
    }
  };
  /** 이 도구 호출에 대해 지금까지 받은 정보(권한 요청에 kind·rawInput 이 빠져 올 때 채움) */
  route.known = (toolCallId) => { const c = calls.get(String(toolCallId || '')); return c ? { kind: c.kind, title: c.title, rawInput: c.rawInput, locations: c.locations } : null; };
  /**
   * 사용자가 이 도구의 권한 요청을 거절했음(뒤따르는 failed·cancelled 를 "거절함"으로). toolCall: 권한 요청의 toolCall.
   * 그 id 는 늘 기억해서, 도구 알림이 권한 요청보다 늦게 와도 그 도구를 거절함으로 둡니다.
   * 권한 요청 id 가 도구 알림 id 와 다르면(Cursor: web_fetch_0 ↔ call-…\nfc_…) 권한 요청에 종류와 주소가 모두 있을 때만,
   * 아직 끝나지 않고 거절되지 않은 생각 아닌 도구 가운데 종류가 같고 그 주소를 가진 첫 도구에도 짝지어요(확실하지 않으면 짝짓지 않음).
   */
  route.deny = (toolCallId, toolCall = null) => {
    const id = String(toolCallId || '');
    deniedNames.push(deniedToolName({ ...(calls.get(id) || {}), ...(toolCall || {}) }));
    if (!id) return;
    deniedIds.add(id);
    const own = calls.get(id);
    if (own) { own.denied = true; return; }
    const urlOf = (x) => [x?.title, x?.rawInput && JSON.stringify(x.rawInput)].map((v) => String(v || '').match(/https?:\/\/[^\s"'<>()]+/)?.[0]).find(Boolean) || '';
    const want = urlOf(toolCall);
    if (!want || !toolCall?.kind || toolCall.kind === 'think') return;
    const pair = [...calls.values()].find((x) => !x.denied && x.kind !== 'think' && !(STATUS[x.status] && STATUS[x.status] !== 'running') &&
      x.kind === toolCall.kind && urlOf(x) === want);
    if (pair) pair.denied = true;
  };
  /** 이 번역기(이 차례)에서 거절한 도구 이름(겹침 없이) */
  route.denied = () => [...new Set(deniedNames)];
  return route;
}

/** 입력 요청의 폼 칸(elicit.mjs 의 fields) → 질문 카드의 질문(순수 함수). 칸이 없는 확인만의 폼은 메시지 하나를 질문으로. */
export function elicitQuestions(fields, message = '') {
  if (!fields?.length) return message ? [{ id: '_', question: String(message), options: [{ label: t('common.ok') }] }] : [];
  return fields.map((f) => ({
    id: f.key, header: fields.length > 1 ? f.label : '', question: fields.length > 1 ? f.desc || f.label : [message, f.desc].filter(Boolean).join('\n') || f.label,
    multi: f.type === 'multi', options: f.type === 'boolean' ? [{ label: t('agents.acp.yes') }, { label: t('agents.acp.no') }] : (f.options || []).map((o) => ({ label: o.label })),
  }));
}
/** 입력 요청의 답(content) → 질문 카드의 답(보기는 보이는 이름으로, 순수 함수). */
export function elicitAnswers(fields, content) {
  if (!fields?.length) return { _: t('common.ok') };
  const c = content && typeof content === 'object' ? content : {};
  const name = (f, v) => f.options?.find((o) => o.value === v)?.label ?? String(v);
  const out = {};
  for (const f of fields) {
    if (!Object.hasOwn(c, f.key)) continue;
    const v = c[f.key];
    out[f.key] = f.type === 'multi' ? (Array.isArray(v) ? v : [v]).map((x) => name(f, x)) : f.type === 'boolean' ? (v ? t('agents.acp.yes') : t('agents.acp.no')) : name(f, v);
  }
  return out;
}

/** ohabout 승인 답 → ACP 권한 답(순수 함수). options: [{ optionId, kind }] */
export function permissionOutcome(answer, options = []) {
  const pick = (...kinds) => kinds.map((k) => options.find((o) => o.kind === k)).find(Boolean);
  if (answer === 'cancel') return { outcome: { outcome: 'cancelled' } };
  const allow = answer === 'room' || answer === 'rule' ? pick('allow_always', 'allow_once') : answer === 'once' || String(answer).startsWith('plan-') ? pick('allow_once', 'allow_always') : null;
  const chosen = allow || pick('reject_once', 'reject_always');
  return chosen ? { outcome: { outcome: 'selected', optionId: chosen.optionId } } : { outcome: { outcome: 'cancelled' } };
}

/** 권한 요청을 ohabout 승인 카드에 보일 모양으로(순수 함수) */
export function describePermission(agent, params, cwd = '') {
  const call = params?.toolCall || {};
  const look = toolLook(call, cwd);
  const diffs = callDiffs(call);
  const kind = call.kind === 'execute' ? 'command' : EDITS.has(call.kind) ? 'file' : 'other';
  const detail = diffs.length
    ? diffs.map((d) => `${t('agents.acp.fileLine', { path: shortPath(d.path, cwd) })}\n${diffBlock(d.oldText ?? '', d.newText ?? '')}`).join('\n\n')
    : kind === 'command' ? look.target : [call.title, look.input].filter(Boolean).join('\n\n');
  const always = (params?.options || []).some((o) => o.kind === 'allow_always');
  // 제목은 Codex 승인 카드처럼 할 일의 종류로(명령·파일은 내용이 detail 에 있어 되풀이하지 않음)
  const tool = kind === 'command' ? t('agents.look.execute') : kind === 'file' ? t('agents.look.edit') : (call.title || look.label);
  // diff: 바뀌는 줄(-·+)을 보인다는 표시(승인 카드의 "바뀌는 내용"과 빨강·초록 안내, Claude 의 Edit 과 같게)
  return { ai: agent, kind, tool, detail, cwd, ...(diffs.length ? { diff: true } : {}), ...(always ? {} : { noRemember: true }) };
}

const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
function imageBlocks(paths) {
  const out = [];
  for (const p of paths || []) {
    const mimeType = MIME[extname(String(p)).toLowerCase()];
    try { if (!mimeType || statSync(p).size > IMAGE_MAX) continue; out.push({ type: 'image', mimeType, data: readFileSync(p).toString('base64') }); } catch { /* 읽지 못한 그림은 넘김 */ }
  }
  return out;
}

/** 에이전트 프로세스 하나(연결·세션). */
class AcpAgent {
  constructor({ agent, cwd, spawnAgent, clientInfo }) {
    this.agent = agent;
    this.cwd = cwd;
    this.spawnAgent = spawnAgent;
    this.clientInfo = clientInfo;
    this.sessionId = '';
    this.busy = false;
    this.stderr = '';
    this.route = null; // 지금 차례의 알림 받는 곳
    this.ask = null; // 지금 차례의 권한 질문
    this.elicit = null; // 지금 차례의 입력 요청(elicitation/create)
    this.opts = {}; // 세션 설정 원본 { configOptions, modes, models }
    this.onSettings = null; // 세션 설정이 바뀌면 부름(settings)
  }
  /** 고를 세션 설정 목록(acpSettings) */
  settings() { return acpSettings(this.opts); }
  /** 세션 설정 쓰기를 차례대로(앞의 것이 끝난 뒤) 돌립니다. 실패해도 줄은 이어집니다. */
  queue(fn) {
    const run = (this.chain || Promise.resolve()).then(fn, fn);
    this.chain = run.catch(() => null);
    return run;
  }
  /** 세션 응답·알림에서 세션 설정을 받아 둡니다. */
  takeOptions(r) {
    if (!r || typeof r !== 'object') return;
    const next = { ...this.opts };
    for (const k of ['configOptions', 'modes', 'models']) if (r[k] !== undefined && r[k] !== null) next[k] = r[k];
    this.opts = next;
    this.changed();
  }
  changed() {
    for (const f of [...(this.waiters || [])]) f();
    try { this.watch?.(); } catch { /* 지켜보기 실패는 넘김 */ }
    try { this.onSettings?.(this.settings()); } catch { /* 알림 실패는 넘김 */ }
  }
  /**
   * 고른 설정이 아직 목록에 없으면 잠깐 기다립니다. Kiro 는 session/new 응답에 모드만 주고 모델은 바로 뒤의 config_option_update 로 줍니다
   * (실제 kiro-cli 로 확인). 방금 연 세션에서만 기다리고, 오지 않으면 그대로 넘어갑니다.
   */
  waitForSettings(has, ms) {
    if (has(this.settings()) || this.dead) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => { clearTimeout(timer); this.waiters = (this.waiters || []).filter((f) => f !== check); resolve(); };
      const check = () => { if (has(this.settings()) || this.dead) done(); };
      const timer = setTimeout(done, ms);
      timer.unref?.();
      this.waiters = [...(this.waiters || []), check];
    });
  }
  /** 세션 설정 알림(차례 밖에서도 옴): config_option_update 는 목록 전체, current_mode_update 는 지금 모드만 */
  sessionUpdate(u) {
    // / 명령 목록은 차례 밖(세션을 연 직후 등)에도 와요. 받아 두고 알립니다(화면의 "/" 목록).
    if (u?.sessionUpdate === 'available_commands_update') { this.commands = commandList(u); try { this.onCommands?.(this.commands); } catch { /* 알림 실패는 넘김 */ } }
    if (u?.sessionUpdate === 'config_option_update' && Array.isArray(u.configOptions)) { this.opts = { ...this.opts, configOptions: u.configOptions }; this.changed(); }
    if (u?.sessionUpdate === 'current_mode_update' && typeof u.currentModeId === 'string') {
      const mode = u.currentModeId;
      const conf = Array.isArray(this.opts.configOptions) ? this.opts.configOptions.map((c) => (c?.category === 'mode' ? { ...c, currentValue: mode } : c)) : this.opts.configOptions;
      this.opts = { ...this.opts, configOptions: conf, ...(this.opts.modes ? { modes: { ...this.opts.modes, currentModeId: mode } } : {}) };
      this.changed();
    }
  }
  /**
   * 고른 값 가운데 지금 세션과 다른 것을 바꿉니다(ACP 표준 요청만). 실패한 것은 넘기고 다음 것을 씁니다.
   * → [{ id, value, ok, error? }]
   */
  async applyOptions(wanted, { signal } = {}) {
    const done = [];
    // 방금 연 세션: 고른 모델·설정이 목록에 아직 없으면 갱신 알림을 잠깐(SETTLE_MS) 기다립니다.
    // 기다리는 것은 이 에이전트에서 전에 받은 목록에 있던 설정뿐입니다(known: 기억한 설정 id. 모르면 고른 것 모두).
    // 그래서 고를 것이 없거나 그 에이전트가 주지 않는 설정이면 기다리지 않습니다(일회용 실행마다 3초씩 늦어지지 않게).
    if (this.fresh) {
      this.fresh = false;
      const known = this.known;
      const ids = Object.keys(wanted?.config || {}).filter((id) => !known || known.has(id));
      const wantModel = !!wanted?.model && (!known || known.has('model') || known.has('@model'));
      const need = (list) => (!wantModel || list.some(isModelSetting)) && ids.every((id) => list.some((x) => x.id === id));
      if (ids.length || wantModel) await this.waitForSettings(need, SETTLE_MS);
    }
    // 한 번 쓸 때마다 새 목록으로 다시 셉니다(모델을 바꾸면 생각 수준 같은 고를 것이 바뀜. 목록에서 빠진 값은 쓰지 않음).
    const tried = new Set();
    for (;;) {
      const w = acpWrites(this.settings(), wanted).find((x) => !tried.has(x.id));
      if (!w || this.dead || signal?.aborted) break;
      tried.add(w.id);
      // 쓰는 때에 다시 봅니다: 승인을 건너뛰게 하는 값인데 사람이 확인한 기록이 없으면 쓰지 않아요(저장할 때 목록을 몰라 놓친 경우).
      if (riskyChoice(this.settings().find((x) => x.id === w.id), w.value) && !this.allowRisky?.(w.id, w.value)) {
        done.push({ id: w.id, value: w.value, ok: false, error: 'unconfirmed' });
        continue;
      }
      try {
        if (w.via === 'config') {
          const r = await this.peer.request('session/set_config_option', { sessionId: this.sessionId, configId: w.id, value: w.value }, { signal, timeoutMs: START_MS });
          // 응답은 설정 전체입니다(모델을 바꾸면 생각 수준 목록이 바뀌는 것까지). 없으면 지금 값만 바꿉니다.
          if (Array.isArray(r?.configOptions)) this.opts = { ...this.opts, configOptions: r.configOptions };
          else this.opts = { ...this.opts, configOptions: (this.opts.configOptions || []).map((c) => (c?.id === w.id ? { ...c, currentValue: w.value } : c)) };
        } else if (w.via === 'mode') {
          await this.peer.request('session/set_mode', { sessionId: this.sessionId, modeId: w.value }, { signal, timeoutMs: START_MS });
          this.opts = { ...this.opts, modes: { ...this.opts.modes, currentModeId: w.value } };
        } else {
          await this.peer.request('session/set_model', { sessionId: this.sessionId, modelId: w.value }, { signal, timeoutMs: START_MS });
          this.opts = { ...this.opts, models: { ...this.opts.models, currentModelId: w.value } };
        }
        done.push({ id: w.id, value: w.value, ok: true });
      } catch (e) {
        done.push({ id: w.id, value: w.value, ok: false, error: String(e?.message || e).slice(0, 200) });
      }
    }
    if (done.length) this.changed();
    return done;
  }
  async start({ signal }) {
    const child = this.isolation ? await this.spawnAgent(this.agent, this.cwd, { isolation: this.isolation }) : await this.spawnAgent(this.agent, this.cwd);
    this.child = child;
    // 안전 실행에서 참고 폴더 없이 도는 실행은 세션 폴더도 격리의 빈 작업 폴더로(바깥 빈 폴더는 샌드박스가 읽지 못함)
    if (this.isolation && !this.isolation.readDirs?.length && child?.isolation?.work) this.cwd = child.isolation.work;
    child.stderr?.setEncoding?.('utf8');
    child.stderr?.on?.('data', (d) => { this.stderr = (this.stderr + d).slice(-STDERR_KEEP); });
    child.on?.('error', (e) => this.peer?.close(e));
    child.on?.('exit', (code) => this.peer?.close(ownError(t('agents.acp.exited', { code: code ?? '?' }))));
    this.peer = new AcpPeer(child.stdout, child.stdin, {
      onNotify: (method, params) => {
        if (method !== 'session/update') return;
        // 다른 세션 번호의 알림은 그리지 않지만, 도구 감시 중이면 도구 알림만 세요(하위 세션이 묻지 않고 도구를 쓰는 경우)
        if (!(!params.sessionId || params.sessionId === this.sessionId || !this.sessionId)) { if (this.watchAll) this.route?.foreign?.(params.update); return; }
        this.sessionUpdate(params.update);
        this.route?.(params.update);
      },
      onRequest: async (method, params) => {
        if (method === 'session/request_permission') return this.ask ? this.ask(params) : { outcome: { outcome: 'cancelled' } };
        // 입력 요청(ACP elicitation, 폼): 이 세션의 차례 안에서 물을 곳이 있을 때만 묻고, 그 밖(세션 밖·일회용·주소 열기)은 거절합니다.
        if (method === 'elicitation/create') return this.elicit && params?.sessionId === this.sessionId ? this.elicit(params) : { action: 'decline' };
        throw Object.assign(new Error(`지원하지 않는 요청이에요: ${method}`), { rpcCode: -32601 }); // hangul-ok: protocol error replied to the agent process, not shown
      },
      onClose: () => { this.dead = true; },
    });
    const init = await this.peer.request('initialize', {
      protocolVersion: ACP_PROTOCOL_VERSION,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, elicitation: { form: {} } },
      clientInfo: this.clientInfo,
    }, { signal, timeoutMs: START_MS });
    this.caps = init?.agentCapabilities || {};
    this.authMethods = init?.authMethods || [];
    return init;
  }
  /**
   * 세션 열기: 이어 갈 번호가 있으면 load·resume, 안 되면 새로.
   * mcpServers: 이 세션에 붙일 MCP 서버(묻기의 실행별 ohabout 서버, 그 밖의 실행은 빈 목록). 붙일 서버가 있는데 에이전트가
   * session/new 를 오류로 답하거나 연결을 닫으면 mcp_refused 로 알려요(부른 쪽이 설명만 하는 묻기로 돌아감). 로그인·시간 초과는 그대로예요.
   */
  async open(sessionId, { signal, mcpServers = [] }) {
    const base = { cwd: this.cwd, mcpServers };
    const call = async (method, params) => {
      try { return await this.peer.request(method, params, { signal, timeoutMs: START_MS }); } catch (e) {
        if (!isAuthRequired(e)) throw e;
        // CLI 로그인으로 되는 방법만 시도합니다(키 입력·터미널 로그인 방식은 건너뜀).
        const m = this.authMethods.find((x) => !x.type || x.type === 'agent');
        if (!m) throw friendly(loginHint(this.agent), 'login');
        try { await this.peer.request('authenticate', { methodId: m.id }, { signal, timeoutMs: START_MS }); } catch { throw friendly(loginHint(this.agent), 'login'); }
        try { return await this.peer.request(method, params, { signal, timeoutMs: START_MS }); } catch (e2) { throw isAuthRequired(e2) ? friendly(loginHint(this.agent), 'login') : e2; }
      }
    };
    if (sessionId && this.caps.loadSession) {
      const mute = this.route; this.route = null; // 지난 대화를 다시 보내 오는 알림은 그리지 않습니다(ohabout 기록에 있음)
      try { const r = await call('session/load', { ...base, sessionId }); this.sessionId = sessionId; this.takeOptions(r); this.fresh = true; return { ...r, resumed: true }; } catch (e) { if (e.friendly) throw e; } finally { this.route = mute; }
    }
    if (sessionId && this.caps.sessionCapabilities?.resume) {
      try { const r = await call('session/resume', { ...base, sessionId }); this.sessionId = sessionId; this.takeOptions(r); this.fresh = true; return { ...r, resumed: true }; } catch (e) { if (e.friendly) throw e; }
    }
    let r;
    try { r = await call('session/new', base); } catch (e) {
      if (!mcpServers.length || e?.friendly || signal?.aborted) throw e;
      throw friendly(t('agents.acp.mcpRefused'), 'mcp_refused');
    }
    this.sessionId = String(r?.sessionId || '');
    if (!this.sessionId) throw friendly(t('agents.acp.openFailed', { agent: platformName(this.agent) }));
    this.takeOptions(r);
    this.fresh = true;
    this.blank = true; // 아직 아무 말도 보내지 않은 새 세션(지침을 첫 말 앞에 붙임)
    return { ...r, resumed: false };
  }
  stop() {
    this.dead = true;
    try { this.peer?.close(); } catch { /* 이미 닫힘 */ }
    try { this.child?.stdin?.end?.(); } catch { /* 이미 닫힘 */ }
    try { this.child?.kill?.('SIGTERM'); } catch { /* 이미 끝남 */ }
    const c = this.child;
    setTimeout(() => { try { if (c && c.exitCode === null) c.kill('SIGKILL'); } catch { /* 끝남 */ } }, 3000).unref?.();
  }
}

/**
 * 실제 CLI 를 띄우는 기본 함수: 설치 위치를 찾고, 셸의 로그인 변수와 플랫폼별 변수를 붙여 띄웁니다.
 * isolation: 안전 실행(ai/isolation.mjs)으로 띄울 때 { readDirs, extraExec?, sockets? } — sandbox-exec 프로파일·임시 홈 안에서 띄우고, 끝나면 임시 홈을 지웁니다.
 * 격리를 준비하지 못하면 띄우지 않고 실패해요(격리 없이 띄우지 않음).
 */
export async function spawnPlatform(agent, cwd, { isolation = null } = {}) {
  const p = platformOf(agent);
  if (!p?.acp) throw friendly(t('agents.acp.notAppTask', { agent: platformName(agent) }));
  let bin = null;
  for (const name of [p.cmd, ...(p.aliases || [])]) { bin = await locate(name); if (bin) break; }
  if (!bin) throw friendly(t('agents.acp.notFound', { cli: cliName(p.id), url: p.homepage }), 'missing');
  // npm·nvm 으로 깐 CLI(#!/usr/bin/env node)가 node 를 찾을 수 있게 실행 파일이 있는 폴더를 PATH 맨 앞에 둡니다.
  const env = { ...childEnv(), ...p.acp.env };
  env.PATH = `${dirname(bin)}:${env.PATH || ''}`;
  if (!isolation) return spawn(bin, p.acp.args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
  // #!/usr/bin/env node 로 된 CLI 는 셸 없이 node 로 바로 띄워요(PATH 에서 찾은 node).
  const findNode = () => (env.PATH || '').split(':').filter(Boolean).map((d) => `${d}/node`).find((f) => existsSync(f)) || '';
  // extraExec·sockets: 묻기의 ohabout 도구 다리(/usr/bin/nc)와 그 실행의 소켓만 더 열어요(askMcp.mjs).
  const iso = await prepareIsolation(agent, { bin, readDirs: isolation.readDirs || [], baseEnv: env, findNode, extraExec: isolation.extraExec || [], sockets: isolation.sockets || [] });
  let child;
  try {
    child = spawnIsolated(iso, p.acp.args, { cwd: isolation.readDirs?.length && cwd ? cwd : iso.work, stdio: ['pipe', 'pipe', 'pipe'], envExtra: p.acp.env });
  } catch (e) { await iso.cleanup(); throw e; }
  child.isolation = iso; // 부른 쪽이 임시 홈(빈 작업 폴더)을 cwd 로 씀
  let cleaned = false;
  const clean = () => { if (cleaned) return; cleaned = true; iso.cleanup({ warn: (m, e) => isolation.warn?.(m, e) }).catch(() => {}); };
  child.once('exit', clean);
  child.once('error', clean);
  return child;
}

/** 범위(홈 세션 키)마다 에이전트 프로세스를 들고 있는 곳 */
export class AcpPool {
  /** onSettings(agent, settings, scope): 세션을 열거나 설정이 바뀌면 받은 목록을 알립니다(플랫폼별 마지막 목록을 기억해 두는 데 씀). */
  /** knownIds(agent): 그 에이전트에서 전에 받은 설정 id(Set, 모델 설정은 'model' 도 넣음). 모르면 null. 방금 연 세션에서 기다릴 것을 정합니다. */
  /** allowRisky(agent, id, value): 승인을 건너뛰게 하는 설정 값을 사람이 확인했는지(메인 프로세스의 확인 기록). 없으면 그런 값은 쓰지 않아요. */
  /** testIsolation (dev-only flow simulator hook, simHooks.mjs ROOM_TEST_AI_ISOLATE): before spawning, mcpCheck(agent) must find the agent's own
   *  MCP config files absent or empty (otherwise fail closed, never spawn); sessions get only the file's MCP servers (tool-less runs get none).
   *  null leaves everything unchanged. */
  constructor({ spawnAgent = spawnPlatform, clientInfo = { name: 'ohabout', title: BRAND_NAME, version: '1.0.0' }, idleMs = ACP_IDLE_MS, onSettings = null, knownIds = null, allowRisky = null, onAuth = null, testIsolation = null, mcpCheck = (agent, cwd) => acpMcpProblems(agent, { cwd }) } = {}) {
    this.testIsolation = testIsolation;
    this.mcpCheck = mcpCheck;
    this.onAuth = onAuth; // onAuth(agent, ok): 세션을 열었으면 ok=true, 로그인이 필요하다고 답했으면 false(화면의 [로그인] 표시)
    this.knownIds = knownIds;
    this.allowRisky = allowRisky;
    this.spawnAgent = spawnAgent;
    this.clientInfo = clientInfo;
    this.idleMs = idleMs;
    this.onSettings = onSettings;
    this.toolGraceMs = 1500; // noTools: pending 으로 시작한 도구에 권한 요청이 따라오는지 기다리는 시간
    this.wideKillMs = CANCEL_WAIT_MS; // watchWide 로 멈춘 뒤 이 안에 차례를 끝내지 않으면 그 세션 프로세스를 끝내요
    this.map = new Map(); // scope → { a: AcpAgent, timer }
    this.lastCommands = new Map(); // 에이전트 → 마지막에 받은 / 명령 목록(이 실행 동안만)
  }
  /** 그 범위의 세션이 알린 / 명령 목록. 열린 세션이 없으면 그 에이전트에서 마지막에 받은 목록(없으면 []). */
  commands(scope, agent) {
    const a = this.map.get(scope)?.a;
    return (a && !a.dead && a.commands) || this.lastCommands.get(agent) || [];
  }
  close(scope) {
    const e = this.map.get(scope);
    if (!e) return;
    clearTimeout(e.timer);
    this.map.delete(scope);
    e.a.stop();
  }
  closeAll() { for (const k of [...this.map.keys()]) this.close(k); }
  busy(scope) { return !!this.map.get(scope)?.a.busy; }
  /** 그 범위에 열려 있는 세션의 설정 목록(열린 세션이 없으면 null) */
  settings(scope) {
    const a = this.map.get(scope)?.a;
    return a && !a.dead && a.sessionId ? a.settings() : null;
  }
  /**
   * 열려 있는 세션에 고른 값을 바로 씁니다(일하는 중이면 다음 차례 시작 때 씀). 열린 세션이 없으면 null.
   * 쓰기는 세션마다 줄(a.chain)에 세워 차례를 지킵니다. 쓰는 사이에 보내기가 오면 "일하는 중"으로 실패하지 않고 그 쓰기를 기다립니다.
   */
  async apply(scope, wanted) {
    const a = this.map.get(scope)?.a;
    if (!a || a.dead || !a.sessionId || a.busy) return null;
    return a.queue(() => a.applyOptions(wanted));
  }
  /** 범위의 에이전트 프로세스·세션을 엽니다(이미 열려 있으면 그대로). → { a, restarted } */
  async ensure(key, { agent, cwd, sessionId = '', signal = null, ask = null, isolation = null, mcpServers = [], toolless = false }) {
    let e = this.map.get(key);
    if (e && (e.a.dead || e.a.agent !== agent || (e.a.cwd !== cwd && !e.a.isolation) || !!e.a.isolation !== !!isolation || (sessionId && e.a.sessionId && e.a.sessionId !== sessionId))) { this.close(key); e = null; }
    if (e?.a.busy) throw friendly(t('agents.acp.stillWorking'));
    if (e) return { a: e.a, restarted: false, fresh: false };
    if (this.testIsolation) {
      // Dev-only sim hook: fail closed (never spawn) when the agent's own MCP config (home or work folder) or personal instruction
      // files could load. Not user-visible copy.
      const bad = this.mcpCheck(agent, cwd);
      if (bad.length) throw Object.assign(new Error(`Sim run blocked: ${agent} loads own setup: ${bad.join(', ')}`), { code: 'sim_isolation' });
      if (!toolless) mcpServers = isolatedAiOptions(agent, { mcpServers }, this.testIsolation).mcpServers;
    }
    const a = new AcpAgent({ agent, cwd, spawnAgent: this.spawnAgent, clientInfo: this.clientInfo });
    if (isolation) a.isolation = isolation; // 안전 실행(sandbox-exec·임시 홈)으로 띄움
    a.onSettings = (list) => { try { this.onSettings?.(agent, list, key); } catch { /* 기억 실패는 넘김 */ } };
    a.onCommands = (list) => { this.lastCommands.set(agent, list); };
    if (ask) a.ask = ask; // 세션을 여는 응답 바로 뒤에 오는 권한 요청도 받게(미리 받기는 열기 전부터 거절로 답함)
    try { a.known = this.knownIds?.(agent) || null; } catch { a.known = null; }
    a.allowRisky = (id, value) => { try { return this.allowRisky?.(agent, id, value) === true; } catch { return false; } };
    a.busy = true;
    this.map.set(key, { a, timer: null });
    try {
      await a.start({ signal });
      const opened = await a.open(sessionId, { signal, mcpServers });
      this.auth(agent, true);
      return { a, restarted: !!sessionId && !opened.resumed, fresh: true };
    } catch (err) {
      this.close(key);
      throw this.explain(err, a, agent, signal);
    } finally {
      a.busy = false;
    }
  }
  /**
   * 보내기 전에 세션을 열어 고를 목록을 받습니다(화면의 "목록 받기"). 고른 값도 바로 씁니다. 열린 세션은 그대로 두고 쉬면 닫습니다.
   * → { sessionId, settings }
   */
  async prepare({ agent, cwd, sessionId = '', scope = '', model = '', config = {}, signal = null }) {
    const key = scope || `${agent}:${cwd}`;
    const { a } = await this.ensure(key, { agent, cwd, sessionId, signal });
    await a.queue(() => a.applyOptions({ model, config }, { signal }));
    if (!a.dead) this.idle(key);
    return { sessionId: a.sessionId, settings: a.settings() };
  }
  /**
   * 고를 목록만 미리 받습니다(Orca 방식): 버릴 세션을 빈 폴더(cwd)에서 열어 설정 목록(모델·모드 등)을 받고, 바로 닫고 지웁니다.
   * 프롬프트는 보내지 않아 사용량을 쓰지 않습니다. 그동안 오는 권한 요청은 모두 거절하고, 입력 요청도 거절합니다.
   * 방금 연 세션에서 모델이 응답 뒤 갱신으로 오는 에이전트(Kiro)를 위해 모델 설정이 올 때까지 잠깐(SETTLE_MS) 기다립니다.
   * → { settings } (받은 목록은 onSettings 로도 기억)
   */
  async probe({ agent, cwd, signal = null }) {
    const key = `probe:${agent}:${randomUUID()}`;
    try {
      const deny = async (params) => permissionOutcome('deny', params?.options || []);
      const { a } = await this.ensure(key, { agent, cwd, signal, ask: deny });
      a.ask = deny;
      a.elicit = null;
      await a.waitForSettings((list) => list.some(isModelSetting), SETTLE_MS);
      const settings = a.settings();
      try { this.onSettings?.(agent, settings, key); } catch { /* 기억 실패는 넘김 */ }
      return { settings };
    } finally {
      await this.discard(key);
    }
  }
  idle(scope) {
    const e = this.map.get(scope);
    if (!e) return;
    clearTimeout(e.timer);
    e.timer = setTimeout(() => this.close(scope), this.idleMs);
    e.timer.unref?.();
  }

  /**
   * 한 차례 보내고 답을 받습니다. claude·codex 실행부와 같은 모양의 결과를 돌려줍니다.
   * model·config: 고른 세션 설정(보내기 전에 지금 세션과 다른 것만 바꿈), approval: ohabout 승인 방식(ACP_MODES 의 value)
   * → { text, texts, sessionId, parts, refs, usage, restarted, stopReason, title, commands, settings }
   */
  async run({ agent, cwd, prompt, fallbackPrompt = '', sessionId = '', scope = '', model = '', config = {}, approval = '', system = '', systemSent, safe = false, calm = false, guardWide = false, watchWide = false, once = false, isolation = null, noTools = false, toolWatch = false, toolGuard = false, answerFirst = false, mcp = null, images = [], askApproval, onElicit = null, onPart, onSession, signal, forceAsk = null, guardFree = false }) {
    // isolation: 안전 실행({ readDirs }). 일회용(once)·safe 실행에만 받아요(이어 쓰는 내 대화 세션은 격리하지 않음).
    if (isolation && (!once || !safe)) throw friendly(t('agents.acp.safeOnceOnly'));
    // noTools: 도구 알림이 하나라도 오면 바로 끊음(AI에게 묻기). toolWatch: 끊지 않고 도구마다 권한 요청 없이 끝났는지를 모아 돌려줌(안전 실행 확인의 도구 시험). 둘 다 안전 실행 안에서만 받아요.
    // toolGuard: 읽기가 필요한 안전 실행(질문 조사·기준 문서·요약 등 남의 글)용. 권한 요청 없이 돈 도구가 웹을 다루거나 읽기가 아니면 바로 끊고 autoRan 으로 알려요
    //   (묻고 도는 도구는 승인 정책 acpAutoAnswer 가 맡아요). 안전 실행 확인 ③ 도구 시험과 같은 기준(생각과 웹이 아닌 읽기만 봐줌)이에요.
    if ((noTools || toolWatch || toolGuard) && !isolation) throw friendly(t('agents.acp.toolWatchSafeOnly'));
    // mcp: 묻기의 ohabout 도구 연결 { servers, names, claim(name) }. 도구 감시(noTools) 안전 실행에서만 받아요.
    // session/new 에 servers 를 넣고, ohabout 도구(names)는 묻지 않고 허용해 돌리고, 그 밖의 도구는 noTools 규칙대로 끊어요.
    if (mcp && !(noTools && isolation)) throw friendly(t('agents.acp.toolWatchSafeOnly'));
    // once: 일회용(채널의 질문 조사·요약·심판 등). 이 차례만 쓰고 세션을 닫거나 지운 뒤 프로세스를 끝냅니다.
    // safe: 남의 글을 다루는 실행. 고른 모드 대신 에이전트가 주는 읽기 전용·계획 모드(없으면 기본 모드)로 맞춥니다(acpOptions 의 safeModeConfig).
    // systemSent: 이 세션에 지침을 이미 보냈는지(부른 쪽이 기록). 주지 않으면 새 세션일 때만 붙입니다.
    const key = once ? `once:${agent}:${randomUUID()}` : scope || `${agent}:${cwd}`;
    // calm: [매번 묻기로 실행](3a-2). 이 차례만 승인을 건너뛰게 하는 에이전트 설정을 묻는 값으로 바꿔요(calmRunPlan). 바꾸지 못하면 보내지 않아요.
    // guardWide: 확인 카드 없이 도는 남의 글이 든 흐름 작업 차례(3a-2). 설정을 맞춘 뒤 세션의 지금 값이 묻지 않게 하면 보내지 않아요(code flow_gate).
    try { return await this.turn({ key, agent, cwd, prompt, fallbackPrompt, sessionId: once ? '' : sessionId, model, config, approval, system, systemSent, safe, calm, guardWide, watchWide, isolation, noTools, toolWatch, toolGuard, answerFirst, mcp, images, askApproval, onElicit: once ? null : onElicit, onPart, onSession, signal, once, forceAsk, guardFree, persist: !safe && !once }); } finally { if (once) await this.discard(key); }
  }

  /** 일회용 세션을 버립니다: 에이전트가 session/close·session/delete 를 알리면 부르고(기록이 남지 않게), 프로세스를 끝냅니다. */
  async discard(key) {
    const a = this.map.get(key)?.a;
    if (a && !a.dead && a.sessionId) {
      const caps = a.caps?.sessionCapabilities || {};
      for (const method of ['close', 'delete']) {
        if (!caps[method]) continue;
        await a.peer.request(`session/${method}`, { sessionId: a.sessionId }, { timeoutMs: 5e3 }).catch(() => null);
      }
    }
    this.close(key);
  }

  async turn({ key, agent, cwd, prompt, fallbackPrompt, sessionId, model, config, approval, system, systemSent, safe, calm = false, guardWide = false, watchWide = false, isolation = null, noTools = false, toolWatch = false, toolGuard = false, answerFirst = false, mcp = null, images, askApproval, onElicit = null, onPart, onSession, signal, once = false, persist = true, forceAsk = null, guardFree = false }) {
    // persist: 남의 글이 실리는 실행(safe)·일회용 실행의 도구 결과 이미지는 디스크에 보관하지 않아요(aiStore.mjs).
    const feed = liveFeed(onPart, { persist });
    const state = {};
    const { a, restarted } = await this.ensure(key, { agent, cwd, sessionId, signal, isolation, mcpServers: mcp?.servers || [], toolless: noTools || toolWatch });
    cwd = a.cwd; // 안전 실행은 세션 폴더가 격리의 빈 작업 폴더로 바뀔 수 있음(승인 판단도 그 폴더로)
    if (restarted) feed.notice(t('agents.acp.restarted', { agent: platformName(agent) }), 'warn');
    a.busy = true;
    clearTimeout(this.map.get(key)?.timer);
    if (restarted && typeof fallbackPrompt === 'function') {
      try { fallbackPrompt = await fallbackPrompt(); }
      catch (err) { a.busy = false; this.close(key); throw err; }
    }
    onSession?.(a.sessionId);
    // 고른 모델·모드 등을 이번 차례 전에 씁니다(다른 것만, 앞서 고른 즉시 쓰던 것이 있으면 그 뒤에). 에이전트가 거절하면 그대로 보내고 한 줄로 알립니다.
    // 남의 글을 다루는 실행(safe)은 모드 종류 설정을 넘기지 않고 읽기 전용·계획 모드로 맞춥니다.
    // safe 는 모든 설정의 지금 값을 다시 보고(safeRunPlan) 안전한 상태를 확정하지 못하면 보내지 않습니다.
    const wanted = safe ? { model, config: {} } : { model, config };
    // 알림에 쓰는 설정 이름은 한국어 사전으로(ai/acpKo.mjs). 사전에 없으면 에이전트가 준 이름이에요.
    const koName = (idOrName) => { const s = a.settings().find((x) => x.id === idOrName || x.name === idOrName); return s ? koSettingName(agent, s) : idOrName; };
    let applied;
    let chatMode = false;
    try {
      applied = await a.queue(async () => {
        // safe: 방금 연 세션이면 전에 받은 목록의 설정이 다 올 때까지 잠깐 기다린 뒤에 봅니다(Kiro 는 응답 뒤 갱신 알림으로 설정을 다시 보냄).
        if (safe && a.fresh && a.known) {
          const known = [...a.known];
          await a.waitForSettings((list) => known.every((id) => (id === 'model' ? list.some(isModelSetting) : list.some((x) => x.id === id))), SETTLE_MS);
        }
        // 고르지 않은 모델·설정은 목록 맨 위 값으로(화면이 골라 보여 주는 값, acpTopWanted). 첫 쓰기 뒤에 보면 방금 연 세션의 목록도 받은 뒤예요.
        // 안전 실행은 모델만 채우고 에이전트 설정은 아래 safeRunPlan 이 정해요.
        const first = await a.applyOptions(wanted, { signal });
        const done = [...first, ...await a.applyOptions(acpTopWanted(a.settings(), wanted, { withConfig: !safe }), { signal })];
        if (calm && !safe) {
          const plan = calmRunPlan(a.settings());
          if (plan.unsafe.length) throw friendly(calmText(agent, plan.unsafe.map(koName)));
          const more = Object.keys(plan.config).length ? await a.applyOptions({ config: plan.config }, { signal }) : [];
          const left = calmRunPlan(a.settings());
          if (left.unsafe.length || Object.keys(left.config).length) throw friendly(calmText(agent, [...left.unsafe, ...Object.keys(left.config)].map(koName)));
          return [...done, ...more];
        }
        if (!safe) {
          // 확인 카드 없이 도는 남의 글 차례: ohabout 에 저장한 값이 아니라 세션의 지금 값을 다시 봐요(에이전트 자체 기본값이 yolo 등일 수 있음).
          const wide = a.settings().filter((s) => riskyChoice(s, s.current));
          if (guardWide && wide.length) throw Object.assign(friendly(`${wideText(agent, wide.map((s) => koName(s.id)))}`), { code: 'flow_gate', acpWide: true, notSent: true }); // 아무것도 보내지 않음(부른 쪽이 카드로 이어 감)
          return done;
        }
        // answerFirst: 답 형식이 정해진 안전 실행(기준 문서·할 일 제안·질문 조사·요약, 부른 쪽이 정함)은 답만 하는 모드를 먼저 골라요. 도구 감시는 지금처럼.
        const plan = safeRunPlan(a.settings(), { chatFirst: noTools || toolWatch, answerFirst: answerFirst && !(noTools || toolWatch) });
        if (plan.unsafe.length) throw friendly(unsafeText(agent, plan.unsafe.map(koName)));
        const more = await a.applyOptions({ config: plan.config }, { signal });
        const left = unsafeLeft(a.settings(), plan.config);
        if (left.length) throw friendly(unsafeText(agent, left.map(koName)));
        chatMode = (noTools || toolWatch) && a.settings().filter(isModeSetting).some((x) => /^chat$/i.test(String(x.current)) || /^chat$/i.test(String(x.options?.find((o) => o.value === x.current)?.name || '')));
        return [...done, ...more];
      });
    } catch (err) {
      if (err?.code === 'flow_gate') { a.busy = false; throw err; } // 세션은 그대로 두고 [시작]의 확인 카드를 거치게
      if (safe || calm || err?.friendly) { a.busy = false; this.close(key); throw err?.friendly ? err : this.explain(err, a, agent, signal); }
      applied = [];
    }
    const unconfirmed = applied.filter((x) => x.error === 'unconfirmed');
    if (unconfirmed.length) feed.notice(t('agents.acp.unconfirmedSkipped', { names: unconfirmed.map((x) => koName(x.id)).join(', ') }), 'warn');
    const failed = applied.filter((x) => !x.ok && x.error !== 'unconfirmed');
    if (failed.length) {
      const names = failed.map((x) => koName(x.id)).join(', ');
      feed.notice(t('agents.acp.settingsRejected', { agent: platformName(agent), names }), 'warn');
    }
    a.route = updateTranslator(feed, { cwd, state, stopping: () => stoppedBy(signal) }); // 시간 초과(timeout)는 멈춤이 아니라 실패
    // 도구 감시(noTools·toolWatch): think 가 아닌 도구 알림마다 종류·권한 요청 여부·돌았는지(ran)·끝남(done)·웹 주소를 다루는지(web)를 적어요.
    // noTools 는 첫 도구 알림에서 취소하고 프로세스를 끝내요. 다른 세션 번호로 오는 도구 알림(하위 세션)도 세고, 도구 번호가 빈 알림은 권한 요청과 이어 붙일 수 없어 알림마다 따로 세요.
    const askedIds = new Set();
    const toolSeen = new Map(); // 도구 번호 → { kind, done, ran, web, ohabout, claimed }
    // mcp: 도구 번호마다 받은 kind·title·name·locations 를 모아 ohabout 도구인지 가려요(acpMcp.mjs 의 ohaboutCalls).
    const ohabout = mcp ? ohaboutCalls(mcp.names) : null;
    // 끝난 ohabout 도구 하나를 세션 장부와 맞춰요. 장부에 없는 호출(서버에 닿지 않은 흉내 이름)이면 false.
    const inLedger = (name) => { try { return mcp.claim(name) === true; } catch { return false; } };
    let toolHit = null;
    // chatMode: 안전 모드로 "대화만" 모드를 실제로 골랐는지(도구 시험의 "웹 도구 없음" 답을 믿어도 되는지)
    let anon = 0;
    const grace = { timer: null, kind: '', id: '' };
    // weCancelled: 이 차례에 우리가 session/cancel 을 보냈는지(사람이 멈춤 onAbort·도구 끊기 cutTools·도중 모드 바꾸기 watchWide).
    // 보내지 않았는데 stopReason 'cancelled' 면 에이전트가 스스로 끝낸 차례예요(아래 이어 가기·agent_cancelled).
    let weCancelled = false;
    const cutTools = (kind, autoRan) => {
      if (toolHit) return;
      clearTimeout(grace.timer);
      grace.timer = null;
      toolHit = { kind, autoRan };
      weCancelled = true;
      a.peer?.notify('session/cancel', { sessionId: a.sessionId });
      this.close(key);
    };
    const toolStop = () => Object.assign(friendly(t('agents.acp.toolStopped')), { code: 'tools', autoRan: toolHit?.autoRan === true });
    if (noTools || toolWatch || toolGuard) {
      const inner = a.route;
      const count = (u, scope) => {
        const raw = String(u.toolCallId || '');
        const id = raw ? `${scope}${raw}` : `anon:${++anon}`;
        const rec = toolSeen.get(id) || { kind: 'other', done: false, ran: false, web: false };
        if (u.kind) rec.kind = u.kind;
        // 권한 요청 없이 도는 중이거나 끝난 것(pending 은 권한 요청이 뒤따르는 모양)
        if (u.status === 'in_progress' || u.status === 'completed' || u.status === 'failed') rec.ran = true;
        if (u.status === 'completed' || (u.status === 'failed' && u.rawOutput !== undefined && u.rawOutput !== null)) rec.done = true;
        // 주소·위치가 http(s) 인지(읽기 도구가 웹을 읽는 경우를 가려요)
        const where = [u.title, u.name, u.rawInput, ...(Array.isArray(u.locations) ? u.locations.map((l) => l?.path) : [])].map((x) => (typeof x === 'string' ? x : x && typeof x === 'object' ? JSON.stringify(x) : '')).join(' ');
        if (/https?:\/\//i.test(where)) rec.web = true;
        toolSeen.set(id, rec);
        if (mcp) {
          // ohabout 도구: pending·in_progress 는 끊지 않고, 처음 끝났을 때(completed·failed) 장부와 맞춰 보고 없으면 묻지 않고 쓴 도구로 끊어요.
          rec.ohabout = ohabout.note(id, u);
          if (rec.ohabout) {
            // 이름이 늦게 와 ohabout 도구로 알아본 호출: 그 호출로 시작한 유예 타이머는 멈춰요.
            if (grace.timer && grace.id === id) { clearTimeout(grace.timer); grace.timer = null; }
            if (!toolHit && !rec.claimed && (u.status === 'completed' || u.status === 'failed')) {
              rec.claimed = true;
              if (!inLedger(rec.ohabout)) cutTools(rec.kind, true);
            }
            return;
          }
        }
        if (noTools && !toolHit && rec.kind !== 'think') {
          // 권한 없이 돌고 있거나 끝난 것은 바로 끊고 묻지 않고 쓴 도구(autoRan)로 봐요.
          // 첫 알림이 pending 이면 권한 요청이 뒤따르는 정상 모양일 수 있어 짧게(toolGraceMs) 기다려요: 권한 요청이 오면 거절하고 끊고(autoRan 아님),
          // 그 사이 돌기 시작했거나 끝까지 요청이 없으면 autoRan 이에요.
          if (rec.ran) cutTools(rec.kind, true);
          else if (raw && askedIds.has(raw)) cutTools(rec.kind, false);
          else if (!grace.timer) {
            grace.kind = rec.kind;
            grace.id = id;
            grace.timer = setTimeout(() => cutTools(grace.kind, true), this.toolGraceMs);
            grace.timer.unref?.();
          }
        } else if (noTools && !toolHit && grace.timer && rec.ran) cutTools(grace.kind, true);
        // toolGuard: 권한 요청 없이 돈(또는 끝난) 도구 가운데 생각·웹이 아닌 읽기 말고는 바로 끊어요. 묻고 허용받은 도구(askedIds)는 정책을 거친 것이라 두어요.
        if (toolGuard && !toolHit && rec.kind !== 'think' && (rec.ran || rec.done) && !(raw && askedIds.has(raw)) && !(rec.kind === 'read' && !rec.web)) cutTools(rec.kind, true);
      };
      const isTool = (u) => u?.sessionUpdate === 'tool_call' || u?.sessionUpdate === 'tool_call_update';
      const watch = (u) => { inner(u); if (isTool(u)) count(u, ''); };
      watch.foreign = (u) => { if (isTool(u)) count(u, 'other:'); };
      watch.known = inner.known;
      watch.deny = inner.deny;
      watch.denied = inner.denied;
      a.route = watch;
      a.watchAll = true;
    }
    // 에이전트가 바꾼 모드를 다음 차례에 되돌리지 않게: 사람이 모드 바꾸기를 허용했으면 끝난 뒤의 모드를 돌려줘 부른 쪽이 저장합니다(modes).
    let switched = false;
    const modesBefore = Object.fromEntries(a.settings().filter(isModeSetting).map((x) => [x.id, x.current]));
    let wideMid = []; // watchWide 로 멈춘 차례의 위험한 설정(아래 a.watch)
    let wideKill = null;
    const answerAsk = async (params) => {
      // mcp: 이름으로 ohabout 서버의 도구임이 분명한 권한 요청만 묻지 않고 허용해요(보기·제안만 하는 도구). 유예 타이머로 끊지 않아요.
      // 그 밖의 권한 요청은 지금처럼 거절하고(아래) 이 차례를 끊어요. 그 호출의 뒤따르는 알림도 ohabout 도구로 보지 않아요.
      if (mcp) {
        const callId = String(params?.toolCall?.toolCallId || '');
        if (ohabout.permit(callId, params?.toolCall)) {
          if (callId) askedIds.add(callId);
          const optionId = signal?.aborted ? '' : allowOption(params?.options);
          return optionId ? { outcome: { outcome: 'selected', optionId } } : { outcome: { outcome: 'cancelled' } };
        }
        ohabout.refuse(callId);
        if (noTools) cutTools(params?.toolCall?.kind || 'other', false);
      }
      if (params?.toolCall?.toolCallId) askedIds.add(String(params.toolCall.toolCallId));
      if (noTools && grace.timer) cutTools(grace.kind, false); // 유예 안에 권한 요청이 옴: 거절하고 끊음(정상적으로 묻는 에이전트)
      if (signal?.aborted) return { outcome: { outcome: 'cancelled' } };
      // 도중 모드 바꾸기로 멈춘 차례(watchWide): 승인 방식과 상관없이 저절로 허용하지 않고 늘 취소로 답해요(멈춤을 따르지 않고 계속 도는 에이전트)
      if (wideMid.length) { a.route?.deny?.(params?.toolCall?.toolCallId, params?.toolCall); return { outcome: { outcome: 'cancelled' } }; }
      // 권한 요청의 toolCall 에 빠진 칸(kind·rawInput·locations)은 앞서 받은 도구 알림의 것으로 채웁니다(Kiro 는 이름만 보냄).
      const known = a.route?.known?.(params?.toolCall?.toolCallId) || {};
      const given = Object.fromEntries(Object.entries(params?.toolCall || {}).filter(([, v]) => v !== undefined && v !== null));
      const full = { ...params, toolCall: { ...known, ...given, ...(known.kind && !given.kind ? { kind: known.kind } : {}) } };
      // 서비스 봇 '모든 권한'(forceAsk, serviceBots/execute.mjs): 저절로 답하기 전에 분명한 바깥 쓰기(병합·force push·메일 보내기 등)는 늘 주인에게 물어요.
      // 판정할 수 없는 명령·보호 파일(guardFree)은 그 승인 방식대로 답해요(2026-12-21 소유자 결정).
      let forced = null;
      if (forceAsk && full.toolCall?.kind !== 'switch_mode') { try { forced = forceAsk(String(full.toolCall?.title || ''), full.toolCall || {}); } catch { forced = { what: '', reason: '' }; } }
      // 승인 방식대로 저절로 답할 수 있으면 묻지 않습니다(비밀·보호 파일, 모드 바꾸기는 늘 물음. guardFree 면 보호 파일은 승인 방식대로).
      const auto = forced ? null : acpAutoAnswer(approval, full.toolCall, params?.options || [], { cwd, realCwd: realOf(cwd), guardFree });
      if (auto) {
        const picked = (params?.options || []).find((o) => o.optionId === auto.optionId);
        if (!String(picked?.kind || '').startsWith('allow')) a.route?.deny?.(params?.toolCall?.toolCallId, params?.toolCall);
        return auto.cancel ? { outcome: { outcome: 'cancelled' } } : { outcome: { outcome: 'selected', optionId: auto.optionId } };
      }
      const why = forced ? [forced.what, forced.reason].filter(Boolean).join(' · ') : '';
      const answer = await askApproval?.({ ...describePermission(agent, full, cwd), ...(forced ? { forced: true, noRemember: true, ...(why ? { reason: why } : {}) } : {}), signal }).catch(() => 'deny');
      const res = permissionOutcome(signal?.aborted ? 'cancel' : (answer || 'deny'), params?.options || []);
      const picked = (params?.options || []).find((o) => o.optionId === res.outcome.optionId);
      // 사람이 멈춰 답하지 못한 것(cancel)은 거절이 아니라 멈춤이에요(뒤따르는 failed·cancelled 를 stopping 이 멈춤으로 셈).
      if (signal?.aborted) return res;
      if (!String(picked?.kind || '').startsWith('allow')) a.route?.deny?.(params?.toolCall?.toolCallId, params?.toolCall);
      else if (full.toolCall?.kind === 'switch_mode') switched = true; // 사람이 모드 바꾸기(계획 끝내기 등)를 허용함
      return res;
    };
    // 권한에 outcome 'cancelled' 로 답하면(사람이 멈춤·거절 선택지 없음·watchWide 등) ACP 는 클라이언트가 차례를 취소한 것으로 읽어요.
    // 그래서 우리가 멈춘 것으로 세요(weCancelled): 그 뒤의 stopReason 'cancelled' 는 이어 가지 않고 "멈췄어요"로 끝내요.
    a.ask = async (params) => {
      const res = await answerAsk(params);
      if (res?.outcome?.outcome === 'cancelled') weCancelled = true;
      return res;
    };
    // 입력 요청(폼): 화면의 작은 폼으로 묻고(내 대화에서만, 남의 글을 다루는 실행은 묻지 않음), 대화에는 질문 카드로 남깁니다.
    a.elicit = async (params) => {
      const fields = !safe && onElicit && params?.mode !== 'url' ? elicitFields(params?.requestedSchema ?? { type: 'object', properties: {} }) : null;
      if (!fields || signal?.aborted || wideMid.length) return { action: 'decline' };
      const card = feed.question(`elicit:${randomUUID()}`, { title: params.message || '', questions: elicitQuestions(fields, params.message) });
      const r = await onElicit({ serverName: platformName(agent), message: params.message || '', mode: 'form', requestedSchema: params.requestedSchema }, { signal }).catch(() => null);
      const ok = r?.action === 'accept';
      if (card) feed.toolDone(card, { status: signal?.aborted ? 'stopped' : ok ? 'done' : 'denied', answers: ok ? elicitAnswers(fields, r.content) : null });
      return ok ? { action: 'accept', content: r.content || {} } : { action: signal?.aborted ? 'cancel' : 'decline' };
    };
    // ACP 에는 지침(system) 자리가 없어 첫 말 앞에 붙입니다. 이어 가거나 옮겨 온 세션은 부른 쪽이 보냈는지 알려 줍니다(systemSent).
    const needSystem = !!system && (systemSent === undefined ? a.blank : !systemSent);
    const lead = needSystem ? `${system}\n\n---\n\n` : '';
    a.blank = false;
    // 이어 가던 세션을 잃고 새로 시작했으면 바뀐 것만 담은 말 대신 완성된 말(fallbackPrompt)을 보냅니다.
    const prompts = [{ type: 'text', text: `${lead}${String((restarted && fallbackPrompt) || prompt || '')}` }];
    if (images?.length && a.caps?.promptCapabilities?.image) prompts.push(...imageBlocks(images));
    let stopReason = '';
    const onAbort = () => { weCancelled = true; a.peer?.notify('session/cancel', { sessionId: a.sessionId }); };
    // watchWide(3a-2): [실행] 없이 도는 남의 글 흐름 차례. 도는 중에 에이전트가 묻지 않게 하는 값(yolo·Autopilot 등, 표로 판단)으로 바뀌었다고 알리면
    // 그 차례를 멈추고 flow_gate 로 끝내요(실패로 세지 않음, 다음 [시작]이 카드를 띄움). 플랫폼 이름으로 가르지 않아요.
    // 멈춤을 따르지 않고 계속 돌면 몇 초 뒤 그 세션 프로세스를 끝내요(알리기 전에 한 일은 되돌리지 못함: docs/ACP.md).
    a.watch = watchWide ? () => {
      if (wideMid.length) return;
      const now = a.settings().filter((x) => riskyChoice(x, x.current));
      if (!now.length) return;
      wideMid = now;
      weCancelled = true;
      a.peer?.notify('session/cancel', { sessionId: a.sessionId });
      wideKill = setTimeout(() => this.close(key), this.wideKillMs);
      wideKill.unref?.();
    } : null;
    let denied = []; // 이 차례에 거절한 도구 이름(agent_cancelled 글에)
    let from = 0; // 답 글을 찾기 시작할 조각 자리(이어 가기를 보냈으면 그 뒤에 온 조각만 답)
    signal?.addEventListener?.('abort', onAbort, { once: true });
    // 사람이 멈춘 뒤 에이전트가 차례를 끝내지 않으면 CANCEL_WAIT_MS 뒤 멈춤으로 끝내요. 듣는 함수는 한 번만 붙이고 finally 에서 떼요.
    let stopLate = null;
    const late = signal ? new Promise((res, rej) => {
      stopLate = () => setTimeout(() => rej(ownError(t('agents.stopped'), { code: 'stopped' })), CANCEL_WAIT_MS).unref?.();
      signal.addEventListener('abort', stopLate, { once: true });
    }) : null;
    late?.catch(() => {});
    try {
      // 거절 뒤 에이전트가 스스로 cancelled 로 끝낸 차례(예: Grok 은 reject_once 를 "끊고 다음 지시를 기다림"으로 받음)는
      // 일회용·안전 실행이면 같은 세션에 이어 가기 말을 한 번만 보내요. 거절은 그대로이고(새 승인 없음) 지침은 다시 붙이지 않아요.
      // 우리가 멈췄거나(weCancelled·사람이 멈춤) 내 대화(persist: 사람이 거절한 뒤 저절로 계속 시키지 않음)면 보내지 않아요.
      for (let blocks = prompts, more = false; ; more = true) {
        const turn = a.peer.request('session/prompt', { sessionId: a.sessionId, prompt: blocks });
        const r = late ? await Promise.race([turn, late]) : await turn;
        stopReason = String(r?.stopReason || '');
        denied = a.route?.denied?.() || [];
        if (more || stopReason !== 'cancelled' || weCancelled || signal?.aborted || persist || !(once || safe) || !denied.length) break;
        // 앞 차례에서 끊기 전에 쓴 글은 답이 아니에요: 열린 글 조각을 닫고, 답은 이 뒤에 온 조각에서만 찾아요(글이 없으면 답 없음).
        feed.part();
        from = feed.parts().length;
        blocks = [{ type: 'text', text: koT('agents.acp.continueAfterDenial', { tools: denied.slice(0, 3).join(', ') }) }]; // AI 에게 가는 글이라 한국어(prompts.mjs 와 같게)
        appLog.info('acp', `${CONTINUATION_LOG} (${agent})`);
      }
    } catch (err) {
      if (toolHit) { this.close(key); throw toolStop(); }
      if (signal?.aborted) { this.close(key); throw ownError(t('agents.stopped'), { code: 'stopped' }); }
      this.close(key);
      if (wideMid.length) throw Object.assign(friendly(wideText(agent, wideMid.map((x) => koName(x.id)))), { code: 'flow_gate', acpWide: true });
      throw this.explain(err, a, agent, signal);
    } finally {
      clearTimeout(wideKill);
      clearTimeout(grace.timer); // 유예 타이머는 차례가 끝나면 더 돌지 않게(유예 중에 끝났는지는 timer 값으로 아래에서 봐요)
      signal?.removeEventListener?.('abort', onAbort);
      if (stopLate) signal.removeEventListener('abort', stopLate);
      a.watch = null;
      a.route = null;
      a.watchAll = false;
      a.ask = null;
      a.elicit = null;
      a.busy = false;
    }
    if (grace.timer) { clearTimeout(grace.timer); grace.timer = null; toolHit = { kind: grace.kind, autoRan: false }; } // 유예 중에 차례가 끝남
    // mcp: 돌기만 하고 끝을 알리지 않은 ohabout 도구도 차례가 끝나면 장부와 맞춰요(흉내 이름으로 다른 도구를 돌리고 끝을 숨기는 경우).
    if (mcp && !toolHit && !signal?.aborted && stopReason !== 'cancelled') { // 사람이 멈춘 차례는 멈춤으로 끝내요
      for (const rec of toolSeen.values()) {
        if (!rec.ohabout || !rec.ran || rec.claimed) continue;
        rec.claimed = true;
        if (!inLedger(rec.ohabout)) { cutTools(rec.kind, true); break; }
      }
    }
    if (toolHit) throw toolStop();
    if (!a.dead) this.idle(key);
    if (wideMid.length && !signal?.aborted) throw Object.assign(friendly(wideText(agent, wideMid.map((x) => koName(x.id)))), { code: 'flow_gate', acpWide: true });
    if (signal?.aborted || (stopReason === 'cancelled' && weCancelled)) throw ownError(t('agents.stopped'), { code: 'stopped' });
    if (stopReason === 'cancelled') {
      // 우리가 멈추지 않았는데 에이전트가 끝낸 차례: "멈췄어요"(사람이 멈춤)가 아니에요. 앱이 쓴 글에 플랫폼과 거절한 도구 이름만 넣어요.
      const tools = denied.slice(0, 3).join(', ');
      // 내 대화(persist)는 세션이 남아 있어 다음 말로 이어 갈 수 있어 다음 할 일을 담은 문구를 써요.
      const said = persist ? (tools ? 'agents.acp.agentCancelledPersist' : 'agents.acp.agentCancelledPersistNoTool') : tools ? 'agents.acp.agentCancelled' : 'agents.acp.agentCancelledPlain';
      const params = { agent: platformName(agent), ...(tools ? { tools } : {}) };
      throw Object.assign(friendly(t(said, params), 'agent_cancelled'), { key: said, params }); // key·params: 폰이 자기 언어로 다시 그려요(aiErrorL10n)
    }
    feed.part();
    if (stopReason === 'max_tokens') feed.notice(t('agents.acp.maxTokens'), 'warn');
    if (stopReason === 'max_turn_requests') feed.notice(t('agents.acp.maxTurnRequests'), 'warn');
    if (stopReason === 'refusal') feed.notice(t('agents.acp.refusal', { agent: platformName(agent) }), 'warn');
    const parts = feed.parts();
    // 답 글은 마지막 본 글 하나입니다(중간 설명 글은 조각에 남음). texts 에 중간 글을 넣으면 화면이 답에 한 번 더 붙입니다(Claude 실행부와 같게).
    let last = -1;
    for (let i = parts.length - 1; i >= from; i--) if (parts[i].kind === 'text' && !parts[i].parent) { last = i; break; }
    const text = last >= 0 ? parts[last].text : '';
    const settings = a.settings();
    const modes = switched ? Object.fromEntries(settings.filter(isModeSetting).filter((x) => x.current && x.current !== modesBefore[x.id]).map((x) => [x.id, x.current])) : {};
    return { text, texts: text ? [text] : [], sessionId: a.sessionId, wide: a.settings().some((s) => riskyChoice(s, s.current)), parts, refs: feed.refs(), usage: state.usage || null, restarted, stopReason, title: state.title || '', commands: state.commands || [], settings, systemSent: needSystem || !!systemSent, ...(Object.keys(modes).length ? { modes } : {}), ...(toolWatch ? { toolRuns: [...toolSeen.entries()].map(([id, t]) => ({ kind: t.kind, asked: askedIds.has(id), done: t.done, ran: t.ran, web: t.web })), chatMode } : {}) };
  }

  /**
   * 그 에이전트에 남아 있는 대화 목록(ACP session/list). 다른 곳(그 CLI 자체 등)에서 시작한 대화를 가져올 때 씁니다.
   * → { supported, sessions: [{ id, cwd, title, at }] } (최근 것부터, 최대 200개). 목록을 내지 않는 에이전트는 supported: false.
   */
  async listSessions({ agent, cwd, signal = null }) {
    if (this.testIsolation) return { supported: false, sessions: [] }; // dev-only sim hook: never start the agent to list the person's sessions
    const a = new AcpAgent({ agent, cwd, spawnAgent: this.spawnAgent, clientInfo: this.clientInfo });
    try {
      await a.start({ signal });
      if (!a.caps?.sessionCapabilities?.list) return { supported: false, sessions: [] };
      const out = [];
      let cursor;
      for (let page = 0; page < 5 && out.length < 200; page++) {
        const r = await a.peer.request('session/list', cursor ? { cursor } : {}, { signal, timeoutMs: START_MS });
        for (const x of r?.sessions || []) {
          if (typeof x?.sessionId !== 'string' || !x.sessionId) continue;
          out.push({ id: x.sessionId, cwd: typeof x.cwd === 'string' ? x.cwd : '', title: typeof x.title === 'string' ? x.title.replace(/\s+/g, ' ').trim().slice(0, 120) : '', at: Date.parse(x.updatedAt || '') || 0 });
        }
        cursor = r?.nextCursor;
        if (!cursor) break;
      }
      return { supported: true, sessions: out.sort((x, y) => y.at - x.at).slice(0, 200) };
    } catch (err) {
      throw this.explain(err, a, agent, signal);
    } finally {
      a.stop();
    }
  }

  /**
   * 그 에이전트의 지난 대화를 읽어 ohabout 기록 줄로 바꿉니다(session/load 가 다시 보내 주는 내 말·답·도구를 모음).
   * → [{ type: 'me', text } | { type: 'ai', text, parts }] (오래된 것부터)
   */
  async readSession({ agent, sessionId, cwd, signal = null, quietMs = 400 }) {
    if (this.testIsolation) return []; // dev-only sim hook: never start the agent to read the person's sessions
    const a = new AcpAgent({ agent, cwd, spawnAgent: this.spawnAgent, clientInfo: this.clientInfo });
    const rows = [];
    let me = null;
    let feed = null;
    let translate = null;
    const closeAi = () => {
      if (!feed) return;
      feed.part();
      const parts = feed.parts();
      let last = -1;
      for (let i = parts.length - 1; i >= 0; i--) if (parts[i].kind === 'text' && !parts[i].parent) { last = i; break; }
      if (parts.length) rows.push({ type: 'ai', text: last >= 0 ? parts[last].text : '', parts });
      feed = null;
      translate = null;
    };
    let lastAt = Date.now();
    const route = (u) => {
      lastAt = Date.now();
      if (u?.sessionUpdate === 'user_message_chunk') {
        closeAi();
        const t = textOf(u.content);
        if (!me) { me = { type: 'me', text: '' }; rows.push(me); }
        me.text += t;
        return;
      }
      if (!u || !['agent_message_chunk', 'agent_thought_chunk', 'tool_call', 'tool_call_update', 'plan'].includes(u.sessionUpdate)) return;
      me = null;
      if (!feed) { feed = liveFeed(null); translate = updateTranslator(feed, { cwd, stopping: (st) => st === 'cancelled' }); }
      translate(u);
    };
    try {
      await a.start({ signal });
      if (!a.caps?.loadSession) throw friendly(t('agents.acp.noHistory', { agent: platformName(agent) }));
      a.sessionId = sessionId;
      a.route = route;
      await a.peer.request('session/load', { sessionId, cwd, mcpServers: [] }, { signal, timeoutMs: START_MS });
      // 다시 보내 오는 알림이 응답 뒤에 조금 늦게 끝나는 에이전트가 있어 잠깐 조용해질 때까지 기다립니다.
      while (Date.now() - lastAt < quietMs && !signal?.aborted) await new Promise((r) => setTimeout(r, 50));
      closeAi();
      return rows.map((r) => (r.type === 'me' ? { ...r, text: r.text.trim() } : r)).filter((r) => r.type === 'ai' || r.text);
    } catch (err) {
      throw this.explain(err, a, agent, signal);
    } finally {
      a.route = null;
      a.stop();
    }
  }

  /** 로그인 상태를 알립니다(바뀐 때만 부른 쪽이 화면을 다시 그림). */
  auth(agent, ok) { try { this.onAuth?.(agent, ok); } catch { /* 알림 실패는 넘김 */ } }
  explain(err, a, agent, signal) {
    const out = this.explainOnly(err, a, agent, signal);
    if (out?.code === 'login') this.auth(agent, false);
    return out;
  }
  explainOnly(err, a, agent, signal) {
    if (signal?.aborted) return ownError(t('agents.stopped'), { code: 'stopped' });
    if (err?.friendly) return err;
    if (isAuthRequired(err)) return friendly(loginHint(agent), 'login');
    const tail = String(a?.stderr || '').trim().split('\n').filter(Boolean).slice(-3).join(' / ');
    if (/auth|login|sign.?in|unauthori[sz]ed|credential/i.test(tail)) return friendly(loginHint(agent), 'login');
    const why = String(err?.message || err || '').replace(/\s+/g, ' ').slice(0, 300);
    return friendly(t('agents.acp.failed', { agent: platformName(agent), why, tail: tail && !why.includes(tail) ? ` (${tail.slice(0, 300)})` : '' }));
  }
}

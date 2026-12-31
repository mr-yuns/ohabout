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
import { basename, dirname, extname, isAbsolute, relative, resolve } from 'node:path';
import { liveFeed, diffBlock } from './feed.mjs';
import { keepImage } from './aiStore.mjs';
import { childEnv, locate } from './locate.mjs';
import { cliName, platformOf, platformName } from '../agentPlatforms.mjs';
import { elicitAnswers, elicitAsk, elicitQuestions, elicitWith } from './elicit.mjs';
import { askOf, endedAsk } from './acpAsk.mjs';
import { koSettingName } from './acpKo.mjs';
import { koT, t } from '../../core/i18n/index.mjs';
import { actName, namedBrowserAct, openHost } from '../../core/browserUse.mjs';
import { ownError } from './ownError.mjs';
import { CostMarks } from './usageMeter.mjs';
import { isPlanFile } from '../planFiles.mjs';
import { attachedName } from '../attachments.mjs';
import { memoryFileWrite } from './memoryFile.mjs';
import { askText, at, blankAsk, fileChange, innerScript, sealAsk, shellJoin, sureDiff } from '../../core/askParts.mjs';
import { stoppedBy } from '../aiError.mjs';
import { acpAutoAnswer, acpSettings, acpTopWanted, acpWrites, calmRunPlan, isModeSetting, isModelSetting, planningNow, riskyChoice, safeRunPlan, unclearChoice, unsafeLeft } from './acpOptions.mjs';
import { prepareIsolation, spawnIsolated } from './isolation.mjs';
import { allowOption, ohaboutCalls } from './acpMcp.mjs';
import { webCalls, webUrls } from './acpWeb.mjs';
import { insideUrl } from '../linkPreview.mjs';
import { sayProgress } from './progressInfo.mjs';
import { clineMcpEnv, clineSettings } from './clineMcp.mjs';
import { geminiHasMcp, geminiTrust } from './geminiTrust.mjs';
import { ompMcpEnv } from './ompMcp.mjs';
import { NO_SKILLS, acpOwn, acpServers, acpSkillBodies, acpSkillText, acpToolNews, appTools, hasTools, toolMarks, toolReads, toolsHeard } from '../tools/runs.mjs';
import { strongerKind } from '../workspaceJournal.mjs';
import { acpMcpProblems, isolatedAiOptions } from '../simHooks.mjs';
import * as appLog from '../appLog.mjs';
import { aiErrorL10n } from '../aiError.mjs';

// 거절 뒤 이어 가기 말을 보냈다는 앱 기록 한 줄의 표지(화면·결과에는 넣지 않음). 실제 AI 확인 도구(scripts/sim/spike.mjs harness)가 이 줄을 세요.
export const CONTINUATION_LOG = 'continuation sent after an agent-ended turn';

export const ACP_PROTOCOL_VERSION = 1;
export const ACP_IDLE_MS = 10 * 60e3; // 이만큼 쓰지 않은 에이전트 프로세스는 닫습니다
const START_MS = 60e3; // 시작(initialize·session/new)을 기다리는 최대 시간
const CANCEL_WAIT_MS = 5e3; // 멈춘 뒤 에이전트가 차례를 끝내길 기다리는 시간
// 요청 없이 이어 한 일은 끝을 알리는 표준이 없어 조용해지면 끝낸 것으로 봐요: 도구 결과·생각 뒤(모델이 곧 이어 말함) · 답 글 뒤 · 도구가 도는 중 · 끝을 알렸거나 내 말이 기다릴 때
const OWN_QUIET = { still: 20e3, said: 5e3, running: 120e3, soon: 2e3 };
const LATE_MS = 250; // 차례 응답 뒤 이 안에 온 글 조각은 그 답의 끝이에요(응답보다 늦게 도착한 것). 글이 이어져도 모두 합쳐 이것의 네 배까지만 기다려요
const OWN_MAX = 5000; // 받아 갈 때까지 모아 둘 갱신 수
const BUSY_RETRY_MS = 1e3; // 에이전트가 스스로 이어 하는 중이라 말을 받지 않으면 이만큼 뒤에 다시 보내요
const LINE_MAX = 32 * 1024 * 1024; // 한 줄(메시지 하나)의 상한
const IMAGE_MAX = 8 * 1024 * 1024;
const STDERR_KEEP = 4000;
const REPLAY_MS = 150; // 이어 연 뒤 지난 대화의 알림이 이만큼 멎으면 다 온 것이에요(옛 Gemini 는 session/load 에 답한 뒤에도 마저 보냄). 길어도 2초
const LIVE_WRITE_MS = 10e3; // 도는 중에 넣는 설정에 에이전트가 답하기를 기다리는 시간. 넘으면 지금 값을 모르는 것으로 보고 다음에 꼭 다시 넣어요
const NARROW_MS = 2e3; // 쉬는 세션에서 묻는 값으로 좁힌 것을 확인하기까지 기다리는 시간. 넘으면 뒷일이 넓은 채로 돌지 않게 세션을 닫아요
const SETTLE_MS = 3e3; // 방금 연 세션에서 설정 목록 갱신(config_option_update)을 기다리는 최대 시간

const friendly = (message, code) => Object.assign(new Error(message), { friendly: true, ...(code ? { code } : {}) });
// 에이전트가 남긴 글 가운데 사람에게 뜻이 없는 줄: 스택의 자리, Node 버전, 오류 난 줄을 가리키는 표시
const INNER_LINE = /^\s*at\s.+[:)]|^\s*Node\.js v\d|^node:internal|^\s*\^+\s*$/;
const KNOWN_QUIT = new Set(['agents.aiError.limitAt', 'agents.aiError.limit', 'agents.aiError.model', 'agents.aiError.network']);
/** 남의 글을 다루는 실행을 안전한 설정으로 맞추지 못했을 때의 안내 */
// [묻고 실행]으로 돌리지 못함(3a-2): 조용히 원래 방식으로 돌리지 않고 실행하지 않아요. 이름 뒤에 조사를 붙이지 않아요.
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
    this.asked = new Map(); // 에이전트가 보내고 답을 기다리는 요청 번호 → 거두면 끊을 것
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
    input.on('end', () => this.close(ownError(t('agents.acp.closedByAgent'), { quit: true }))); // quit: 우리가 닫은 것이 아니라 에이전트가 꺼짐(explainOnly)
    input.on('error', (e) => this.close(e));
  }
  receive(line) {
    let msg;
    try { msg = JSON.parse(line); } catch { return; } // 로그 같은 JSON 아닌 줄은 넘깁니다
    if (!msg || typeof msg !== 'object') return;
    if (msg.method && msg.id !== undefined && msg.id !== null) {
      const gone = new AbortController();
      this.asked.set(msg.id, gone);
      Promise.resolve().then(() => this.onRequest(msg.method, msg.params || {}, gone.signal))
        .then((result) => this.send({ jsonrpc: '2.0', id: msg.id, result: result ?? null }))
        .catch((e) => this.send({ jsonrpc: '2.0', id: msg.id, error: { code: e?.rpcCode || -32603, message: String(e?.message || e) } }))
        .finally(() => this.asked.delete(msg.id));
      return;
    }
    if (msg.method === '$/cancel_request') { this.asked.get(msg.params?.requestId)?.abort(); return; } // 에이전트가 물음을 거둠(시간이 지남 등)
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
  /** late: { resolve, reject } 를 주면, 기다리기를 그만둔(멈춤·시간 지남) 뒤에 온 답을 거기로 넘겨요(kept 가 true 가 됨). onAnswer: 답을 받은 그 자리에서 부름(바로 뒤에 온 알림보다 먼저 적어야 하는 것) */
  request(method, params, { signal = null, timeoutMs = 0, late = null, onAnswer = null } = {}) {
    if (this.closed) return Promise.reject(this.closeError || ownError(t('agents.acp.connectionClosed')));
    if (signal?.aborted) return Promise.reject(ownError(t('agents.stopped'), { code: 'stopped' }));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      let timer = null;
      const done = (fn) => (v) => { clearTimeout(timer); signal?.removeEventListener?.('abort', onAbort); fn(v); };
      const quit = (err) => { if (late) { late.kept = true; this.pending.set(id, late); } else this.pending.delete(id); done(reject)(err); };
      const onAbort = () => quit(ownError(t('agents.stopped'), { code: 'stopped' }));
      this.pending.set(id, { resolve: done((r) => { onAnswer?.(r); resolve(r); }), reject: done(reject) });
      if (timeoutMs) timer = setTimeout(() => quit(friendly(t('agents.acp.noReply', { n: Math.round(timeoutMs / 1000) }), 'no_reply')), timeoutMs);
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
    for (const gone of this.asked.values()) gone.abort();
    this.onClose(this.closeError);
  }
}

/** ACP 오류가 "로그인 필요"인지(code -32000 또는 auth_required 표지) */
export const isAuthRequired = (e) => e?.rpcCode === -32000 || /auth(entication)?[_ ]required|not (logged|signed) in|login required/i.test(String(e?.message || ''));

/** 스스로 이어 하는 차례가 도는 중이라 말을 받지 않은 오류인지(Kimi Code: data.code) */
const isAgentBusy = (e) => e?.data?.code === 'turn.agent_busy';
// 뒤에서 돌린 도구인지(결과가 바로 와도 일은 남음): 입력의 표시나 예약·지켜보기 도구의 이름
const LEFT_INPUT = /"(?:run_?in_?background|is_?background|background)"\s*:\s*true/i;
const TITLE_IS_TARGET = new Set(['read', 'edit', 'search', 'think', 'fetch']); // 제목이 파일·글의 이름인 종류: 도구 이름으로 보지 않아요
const TITLE_MAY_BE_TARGET = new Set(['delete', 'move', 'execute']); // 제목이 파일·명령일 수 있는 종류: 한 낱말일 때만 이름으로 봐요
const CRON_NAME = /(?:^|[^A-Za-z])(?:cron(?!tab)|CRON)|Cron(?!tab)|[Ss]chedul|SCHEDUL/;
// 이름을 몰라도 예약인 입력: cron 칸이 있거나(CRON_KEY), 예약 비슷한 이름의 칸에 적힌 때가 cron 모양(isCron)
const CRON_KEY = /^(?:cron(?:_?expression)?|recurring|rrule)$/i;
const CRON_MACRO = /^@(?:yearly|annually|monthly|weekly|weekdays|weekends|daily|midnight|noon|hourly|minutely|secondly|reboot|every[\s_].+)$/i;
const CRON_DAY = '(?:sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)(?:day)?';
const CRON_MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const CRON_PART = `(?:[*?]|\\d+[LW]?|LW?|H(?:\\(\\d+-\\d+\\))?|${CRON_DAY}L?|${CRON_MONTH})`;
const CRON_FIELD = `${CRON_PART}(?:[-~/,#]${CRON_PART})*`;
const CRON_SHAPE = new RegExp(`^${CRON_FIELD}(?:\\s+${CRON_FIELD}){4,6}$`, 'i'); // 다섯~일곱 칸
const CRON_DATE = [[0, 23], [1, 31], [0, 12, CRON_MONTH], [0, 7, `${CRON_DAY}L?`]]; // 시·날·달·요일에 쓸 수 있는 수와 이름
const CRON_ROWS = [[[0, 59], ...CRON_DATE], [[0, 59], [0, 59], ...CRON_DATE], [[0, 59], ...CRON_DATE, [1970, 2199]], [[0, 59], [0, 59], ...CRON_DATE, [1970, 2199]]].map((row) => row.map(([min, max, name]) => ({ min, max, name: name && new RegExp(`^${name}$`, 'i') })));
/** cron 으로 적은 때인지(순수 함수): @daily 같은 이름이거나 다섯~일곱 칸. * 나 ? 없이 수와 이름만 있으면 자리마다 쓸 수 있는 값인지까지 봐요(요일이나 수를 늘어놓은 글을 가림). */
export function isCron(text) {
  const s = typeof text === 'string' && text.length <= 200 ? text.trim().replace(/^(?:CRON_)?TZ=\S+\s+/i, '').replace(/^cron\((.*)\)$/i, '$1').trim() : '';
  if (CRON_MACRO.test(s) || /^rate\(\s*\d+\s+[a-z]+\s*\)$/i.test(s)) return true;
  if (!CRON_SHAPE.test(s)) return false;
  if (/[*?]/.test(s)) return true;
  const fields = s.split(/\s+/).map((f) => f.split(/[-~/,#]/));
  const fits = (x, { min, max, name }) => (/^\d/.test(x) ? parseInt(x, 10) >= min && parseInt(x, 10) <= max : /^(?:L|H)/i.test(x) || !!name?.test(x));
  return CRON_ROWS.some((row) => row.length === fields.length && row.every((at, i) => fields[i].every((x) => fits(x, at))));
}
const cronInput = (x) => !!x && typeof x === 'object' && Object.entries(x).some(([k, v]) => CRON_KEY.test(k) || (/schedul|cron/i.test(k) && isCron(v)) || cronInput(v));
const toWords = (x) => String(x || '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/);
const DROP_WORDS = new Set(['delete', 'cancel', 'remove', 'stop', 'unschedule']);
const LOOK_WORDS = new Set(['list', 'get', 'show', 'status', 'view']);
/** 도구가 뒤에 남기는 것(순수 함수): 'back' 뒤에서 도는 일 · 'cron' 예약 · 'drop' 예약을 지움 · 'look' 예약을 보기만 함 · '' 없음 */
function leaves(c) {
  const title = String(c.title || '').trim();
  const named = TITLE_IS_TARGET.has(c.kind) || (TITLE_MAY_BE_TARGET.has(c.kind) && /\s/.test(title)) ? '' : title.split(/[\s:(]/)[0];
  const words = [String(c.name || '').split(/[\s:(]/)[0], /[\\/]|\.\w+$/.test(named) ? '' : named]; // 파일 이름(schedule.md)은 도구 이름이 아님
  const input = JSON.stringify(c.rawInput) || '';
  const cron = words.find((x) => CRON_NAME.test(x));
  const timed = cronInput(c.rawInput);
  if (cron || timed) {
    const does = [cron, c.rawInput?.action, c.rawInput?.operation].flatMap(toWords); // 한 도구가 여러 일을 하면(cron { action: 'delete' }) 하는 일로 가름
    if (does.some((x) => DROP_WORDS.has(x))) return 'drop';
    return !timed && does.some((x) => LOOK_WORDS.has(x)) ? 'look' : 'cron';
  }
  return words.some((x) => /^(?:monitor|background)/i.test(x)) || LEFT_INPUT.test(input) ? 'back' : '';
}
/** 도구가 낸 글에서 번호로 보이는 낱말(숫자가 든 세 글자부터, 순수 함수): 뒤에서 도는 일과 예약의 번호 */
const idWords = (text) => [...new Set(String(text).match(/[\p{L}\p{N}_-]{3,}/gu) || [])].filter((x) => /\d/.test(x)).slice(0, 20);
const parsed = (text) => { try { return JSON.parse(text); } catch { return null; } };
const idField = (x) => {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return ''; // 목록에는 다른 예약의 번호도 있어 보지 않아요
  const own = Object.entries(x).find(([k, v]) => /^(?:id|(?:job|task|cron|schedule|reminder)_?id)$/i.test(k) && ['string', 'number'].includes(typeof v));
  return own ? String(own[1]) : Object.values(x).map(idField).find(Boolean) || '';
};
/** 예약을 만든 결과에서 그 예약의 번호 하나(순수 함수): id 칸, id 라고 적은 것, 시각이 아닌 첫 번호 차례. taken: 다른 예약의 번호(결과에 목록이 함께 온 때). 모르면 '' */
function madeId(c, out, taken) {
  // id 뒤의 낱말도 숫자나 - _ 가 있을 때만 번호로 봐요(The id is job7a 의 is 는 아님)
  const said = [...out.matchAll(/(?:(?<![\p{L}\p{N}])(?:id|ID)|(?<=[a-z])Id)["'`]?\s*(?:[:=#]\s*)?["'`]?([\p{L}\p{N}_-]+)/gu)].map((m) => m[1]).find((x) => /[\d_-]/.test(x));
  const numbers = idWords(out.replace(/(?<![\p{L}\p{N}_-])\d+[\s-]*(?:second|sec|minute|min|hour|hr|day)s?\b/giu, ' ')).filter((x) => !/^\d{4}(?:-\d.*)?$|^\d+(?:min|mins|sec|secs|am|pm)$/i.test(x));
  return [idField(c.rawOutput), idField(parsed(out)), said, ...numbers].find((x) => x && !taken.includes(x)) || '';
}
/** 끝났다고 했지만 실패를 값이나 글로 알렸는지(순수 함수) */
function saysFailed(c, out) {
  if ([c.rawOutput, parsed(out)].some((x) => x && typeof x === 'object' && (x.success === false || x.ok === false || x.isError === true || x.error))) return true;
  if (rawOutputText(c.rawOutput).exit) return true;
  const text = out.replace(/"?\berrors?"?\s*[:=]\s*(?:null|false|0|""|\[\])/gi, '');
  return /\b(?:error|fail(?:ed|ure)?|denied|refused|rejected|invalid|unknown|unable|cannot|no such|not (?:found|exist|allowed|permitted|deleted|removed|cancell?ed))\b|(?:ca|could|does|did|was)n['’]t\b|실패|오류|못했|찾을 수 없|失败|错误|不存在|未找到|找不到|无法/i.test(text); // hangul-ok: matches the agent's tool output, not shown
}
const valuesOf = (x) => (x && typeof x === 'object' ? Object.values(x).flatMap(valuesOf) : [String(x ?? '')]);
// 끝나면 뒤에 남기는 일이 없는 도구 종류(파일을 읽고 고치기·찾기·생각)
const DONE_KINDS = new Set(['read', 'edit', 'delete', 'move', 'search', 'think', 'fetch', 'switch_mode']);
const isText = (u) => u?.sessionUpdate === 'agent_message_chunk' && u.content?.type === 'text';
/** 차례가 끝난 뒤 온 갱신이 새로 이어 한 일의 시작인지(순수 함수): 답·생각 글, 새 도구, CodeBuddy 의 시작 알림. 설정·제목·사용량 알림은 아니에요. */
export function startsOwnWork(u) {
  if (u?.sessionUpdate === 'tool_call') return true;
  if (u?.sessionUpdate === 'agent_message_chunk' || u?.sessionUpdate === 'agent_thought_chunk') return !!textOf(u.content).trim();
  return u?.sessionUpdate === 'session_info_update' && !!u._meta?.['codebuddy.ai/unsolicitedTurn'];
}

/** 로그인이 필요할 때 보일 글 */
export function loginHint(agent) {
  return t('agents.acp.loginNeeded', { agent: platformName(agent) }); // 명령은 적지 않아요: 그 줄의 [로그인]이 터미널에서 열어 줘요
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
  // 제목이나 이름이 도구 이름 그대로(browser_click)인 브라우저 도구는 하는 일로. 에이전트가 사람 말로 적은 제목은 그대로예요
  const act = !call?.kind || call.kind === 'other' ? namedBrowserAct(call?.title) || (call?.title ? '' : namedBrowserAct(call?.name)) : '';
  const target = act ? actName(act, { host: act === 'open' ? openHost(raw.url) : '' }) : call?.kind === 'execute' ? (cmd || call?.title || '') : (loc || raw.pattern || raw.query || raw.url || call?.title || '');
  const label = act ? t('agents.look.browser') : call?.kind && KIND[call.kind] && call.kind !== 'other' ? t(k.label) : (call?.title || call?.name || t(k.label));
  const input = Object.keys(raw).length ? JSON.stringify(raw, null, 2) : '';
  const abs = first && isAbsolute(String(first.path)) ? String(first.path) : '';
  const url = typeof raw.url === 'string' ? raw.url : '';
  // 읽은 문서를 고를 때 쓰는 표지(referenceDocuments.mjs): toolKind 알린 종류(모르는 종류는 other, 웹 페이지 읽기 fetch 와 찾기 search 를 가림),
  // toolName 에이전트가 준 도구 이름, located 위치(상대 경로 포함)가 있었음(이 Mac 의 파일을 다룬 도구).
  const located = Array.isArray(call?.locations) && call.locations.some((l) => l?.path);
  return { tool: call?.name || call?.kind || 'tool', label, target: String(target || ''), group: act ? 'browser' : k.group, input, ...(abs ? { path: abs, line } : {}), ...(url ? { url } : {}),
    toolKind: KIND[call?.kind] ? call.kind : 'other', ...(typeof call?.name === 'string' && call.name ? { toolName: call.name } : {}), ...(located ? { located: true } : {}) };
}

/** 에이전트가 알린 / 명령 목록(available_commands_update) → [{ name, description, hint }] */
export const commandList = (u) => (Array.isArray(u?.availableCommands) ? u.availableCommands : []).slice(0, 200)
  .filter((c) => typeof c?.name === 'string' && c.name)
  .map((c) => ({ name: c.name, description: typeof c.description === 'string' ? c.description : '', hint: typeof c.input?.hint === 'string' ? c.input.hint : '' }));

// 거절한 도구를 글에 적을 이름: 에이전트가 준 이름·제목·종류에서 주소·호스트·경로·파일 이름 같은 낱말(글자 사이에 . : @ / \ 가 있거나 ~·/·\ 가 든 것, . 로 시작하는 것)을
// 빼고, 남은 낱말은 글자·숫자·_·- 만 두어 40자까지(없으면 'tool'). 에이전트가 준 글이라 그대로 옮기지 않아요(예: Grok 의 "Fetch: https://example.com" → "Fetch").
const deniedToolName = (call) => {
  const clean = (v) => String(v ?? '').replace(/[a-z][a-z0-9+.-]{0,60}:\/\/\S*/gi, ' ').split(/\s+/)
    .filter((w) => w && !/\w[.:@\\/]\w/.test(w) && !/[\\/~]/.test(w) && !w.startsWith('.'))
    .map((w) => w.replace(/[^\p{L}\p{N}_-]/gu, '')).filter(Boolean).join(' ').slice(0, 40).replace(/^[\s-]+|[\s-]+$/g, '');
  return [call?.name, call?.title, call?.kind].map(clean).find(Boolean) || 'tool';
};

// 계획을 끝내겠다고 물을 때 함께 준 계획 글(답한 뒤에도 대화에 남겨요). 주지 않으면 ''
const planOf = (call) => (typeof call.rawInput?.plan === 'string' && call.rawInput.plan.trim() ? call.rawInput.plan : (Array.isArray(call.content) ? call.content : []).filter((c) => c?.type === 'content').map((c) => textOf(c.content)).join('\n').trim());
const planItems = (entries) => (Array.isArray(entries) ? entries : []).map((e) => ({ text: textOf(e?.content), status: e?.status })); // 글을 묶음({ type: 'text' })으로 주는 에이전트도 있어요
// 글로 온 계획은 할 일 표시(- [ ]·- [x])가 있는 줄만 할 일이에요(그냥 글은 할 일로 지어내지 않음)
const planChecks = (text) => [...String(text || '').matchAll(/^[^\S\n\r\u2028\u2029]*(?:[-*+]|\d+[.)])\s+\[( |x|X|-|~)\]\s+(.+)$/gm)].map(([, m, body]) => ({ text: body, status: m === ' ' ? 'pending' : /x/i.test(m) ? 'completed' : 'in_progress' }));
// 자식 세션이 쉬게 된 까닭·끝난 상태 → 작업 상태
const CHILD_END = { end_turn: 'completed', none: 'completed', max_tokens: 'completed', max_turn_requests: 'completed', other: 'completed', completed: 'completed', refusal: 'failed', error: 'failed', failed: 'failed', disconnected: 'failed', cancelled: 'stopped' };
/** 자식 세션의 조각을 부모 칸 아래에 다는 feed(번역기가 쓰는 함수만). 생각·할 일은 부모의 것과 섞이지 않게 넣지 않아요. */
function childFeed(feed, parent) {
  const key = (id) => `${parent}/${id}`;
  return {
    persist: feed.persist, text: (d) => feed.subText(parent, d), thinking() {}, part: () => feed.subPart(parent), plan() {}, ref: (...a) => feed.ref?.(...a),
    tool: (id, look) => { feed.subPart(parent); return feed.tool(key(id), { ...look, sub: true, parent }); }, toolInfo: (id, x) => feed.toolInfo?.(key(id), x), toolDone: (id, x) => feed.toolDone(key(id), x), output: (id, d) => feed.output(key(id), d),
    task: (id, x) => feed.task(key(id), x), diff: (id, file, body, x = {}) => feed.diff(key(id), file, body, { ...x, sub: true, parent }), subText() {}, subPart() {},
  };
}

/**
 * ACP session/update 알림을 feed 로 옮기는 번역기(순수: feed 와 상태만 만짐). 반환한 함수에 update 를 넣습니다.
 * state: { usage, modes, models, commands, title } 를 채웁니다.
 */
export function updateTranslator(feed, { cwd = '', state = {}, stopping = null } = {}) {
  const calls = new Map(); // toolCallId → { kind, title, shown: 'tool'|'diff'|null, diffs: n, status }
  const deniedIds = new Map(); // 거절한 권한 요청의 id → 막은 것(앱이 저절로 거절했으면 'app', 사람이면 ''). 도구 알림이 그 뒤에 와도 거절함·막힘으로
  const deniedNames = []; // 이 차례에 거절한 도구의 이름(deniedToolName, 거절한 차례로)
  // 할 일: 옛 표준 plan(번호 없음, '')과 새 표준 plan_update(planId 마다 하나)·Cursor 의 할 일('cursor')을 한 카드로 이어요.
  const plans = new Map(); // planId → [{ text, status, id? }]
  const showPlans = () => feed.plan([...(plans.get('') || []), ...[...plans].filter(([k]) => k).flatMap(([, v]) => v)]);
  const kids = new Map(); // 보조 에이전트의 세션 번호 → { part(그 칸의 번호), route(그 세션의 번역기), over, stop }
  const showTool = (id, c) => {
    if (c.shown) return;
    c.shown = 'tool';
    const look = toolLook(c, cwd);
    feed.tool(id, look.group === 'edit' && isPlanFile(look.path, cwd) ? { ...look, group: 'other' } : look); // 계획 파일은 고친 파일로 세지 않아요
    // 웹 읽기는 읽은 주소만 참고 자료로 남깁니다(주소가 늦게 오면 그때 남김: Cursor 는 첫 알림의 제목이 "Web Fetch").
    if (c.kind === 'fetch') feed.ref?.('url', toolLook(c, cwd).url || '');
    else feed.ref?.('file', c.kind === 'read' && !isPlanFile(c.locations?.[0]?.path, cwd) ? attachedName(c.locations?.[0]?.path) || toolLook(c, cwd).target : '');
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
        if (isPlanFile(item.path, cwd)) continue; // 에이전트가 자기 폴더에 적는 계획 파일: 고친 파일이 아니라 도구 한 줄로만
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
    if (c.shown === 'tool') feed.toolDone(id, { status: st, blocked: st === 'denied' ? c.blocked : '', ...((c.replace || !c.out || c.out.length > 4000) && out ? { output: out } : {}), images: c.images, ...(Number.isInteger(exit) ? { exit } : {}) });
    for (const d of c.diffIds) feed.toolDone(d, { status: st, blocked: st === 'denied' ? c.blocked : '' });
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
        if (deniedIds.has(id)) { c.denied = true; c.blocked = deniedIds.get(id); }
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
        if (!c) { c = { kind: u.kind || 'other', title: u.title || '', status: 'pending', shown: null, diffs: 0, diffIds: [], out: '', images: [], thought: '', ...(deniedIds.has(id) ? { denied: true, blocked: deniedIds.get(id) } : {}) }; calls.set(id, c); }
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
      case 'plan': plans.set('', planItems(u.entries)); showPlans(); break;
      case 'plan_update': {
        const id = String(u.plan?.planId || '-');
        const items = u.plan?.type === 'markdown' ? planChecks(u.plan.content) : planItems(u.plan?.entries);
        if (!items.length && !plans.has(id)) break;
        plans.set(id, items);
        showPlans();
        break;
      }
      case 'plan_removed': if (plans.delete(String(u.planId || '-'))) showPlans(); break;
      case 'subagent_update': case 'subagent_spawned': case 'subagent_state_update': subagent(u); break;
      case 'usage_update': if (u.size > 0) state.usage = { used: Number(u.used) || 0, window: Number(u.size), ...(u.cost?.amount > 0 && /usd/i.test(u.cost.currency || '') ? { cost: Number(u.cost.amount) } : {}) }; break;
      case 'current_mode_update': case 'config_option_update': break; // 세션 설정은 AcpAgent 가 늘 받습니다(차례 밖에서 와도)
      case 'available_commands_update': state.commands = commandList(u); break;
      case 'session_info_update': if (typeof u.title === 'string' && u.title.trim()) state.title = u.title.trim(); break;
      default: break;
    }
  };
  // 보조 에이전트(자식 세션) 하나의 소식. 표준은 subagent_update { sessionId, title?, state?: { state, stopReason?, error? }, capabilities? } 의 덧대기,
  // 설치된 Cursor 는 앞선 모양 subagent_spawned { subagentSessionId, name, task } 와 subagent_state_update { state: 'completed'·'failed'·'cancelled'·'disconnected' } 를 보내요.
  // inside: 자식 세션이 알린 것. 도구 번호는 세션마다 따로 세므로, 그때의 via 를 이 세션의 도구에서 찾지 않아요.
  const subagent = (u, inside = false) => {
    const sid = String(u.subagentSessionId || u.sessionId || '');
    if (!/^[\w.:-]{1,120}$/.test(sid)) return;
    const via = inside ? '' : String(u._meta?.cursor?.toolCallId || '');
    const name = String(u.task || u.title || u.name || u.description || '');
    let k = kids.get(sid);
    if (!k) {
      const part = via && calls.has(via) ? via : `agent:${sid}`;
      if (part === via) { const c = calls.get(via); showTool(via, c); feed.toolInfo?.(via, { tool: 'agent', label: t('agents.look.subAgent'), target: name, group: 'agent' }); } else feed.tool(part, { tool: 'agent', label: t('agents.look.subAgent'), target: name, group: 'agent' });
      k = { part, over: false, stop: false, route: updateTranslator(childFeed(feed, part), { cwd, stopping }) };
      kids.set(sid, k);
      feed.task(part, { id: sid, state: 'running' });
    } else if (name && u.title) feed.toolInfo?.(k.part, { target: name });
    if (u.capabilities !== undefined) k.stop = !!u.capabilities?.cancel;
    const st = typeof u.state === 'string' ? { state: u.state } : u.state || {};
    const word = CHILD_END[st.state === 'idle' ? st.stopReason || 'end_turn' : st.state] || '';
    if (word && !k.over) endChild(sid, k, word, st.error?.message);
    else if (!word) { k.over = k.over && !['running', 'requires_action'].includes(st.state); if (!k.over) feed.task(k.part, { id: sid, state: 'running', stop: k.stop }); }
  };
  const endChild = (sid, k, state, why = '') => {
    k.over = true;
    k.route.settle(state);
    feed.task(k.part, { id: sid, state });
    feed.toolDone(k.part, { status: state === 'completed' ? 'done' : state === 'stopped' ? 'stopped' : 'error', ...(why ? { output: String(why).slice(0, 2000) } : {}) });
  };
  /** 자식 세션의 알림을 그 보조 에이전트 줄 아래로. 알리지 않은 세션이면 false(부른 쪽이 버림). */
  route.child = (sessionId, u) => {
    const k = kids.get(String(sessionId || ''));
    if (!k) { for (const x of kids.values()) if (x.route.child(sessionId, u)) return true; return false; }
    if (['subagent_update', 'subagent_spawned', 'subagent_state_update'].includes(u?.sessionUpdate)) subagent(u, true); // 자식의 자식도 한 단계로
    else if (!/^(plan|usage|current_mode|config_option|available_commands|session_info)/.test(String(u?.sessionUpdate || ''))) k.route(u);
    return true;
  };
  /** 도는 자식 가운데 하나만 멈출 수 있는지(에이전트가 cancel 을 알린 것만) */
  route.canStop = (sessionId) => { const k = kids.get(String(sessionId || '')); return !!k && k.stop && !k.over; };
  /** 차례가 끝남: 끝났다는 소식 없이 남은 자식을 그 차례가 끝난 모습(completed·stopped·failed)으로. 사람이 멈춘 차례면 멈춤 */
  route.settle = (state = 'completed') => { for (const [sid, k] of kids) if (!k.over) endChild(sid, k, stopping?.() ? 'stopped' : state); };
  /** Cursor 의 할 일(cursor/update_todos: { todos: [{ id, content, status }], merge }). merge 면 같은 번호만 고치고 새 것은 덧대요. */
  route.todos = (p) => {
    if (!Array.isArray(p?.todos)) return;
    const next = p.todos.filter((x) => x && typeof x.content === 'string').map((x) => ({ id: String(x.id ?? ''), text: x.content, status: x.status }));
    const old = (p.merge && plans.get('cursor')) || [];
    const by = new Map(next.map((x) => [x.id, x]));
    const kept = old.map((x) => { const n = by.get(x.id); by.delete(x.id); return n || x; });
    plans.set('cursor', [...kept, ...by.values()].filter((x) => x.status !== 'cancelled'));
    showPlans();
  };
  // 아래 세 함수의 kid: 요청이 온 자식 세션의 번호(이 세션의 요청이면 ''). 에이전트는 도구 번호를 세션마다 따로 세서(예: 둘 다 call_1),
  // 번호만으로 찾으면 다른 세션의 명령이 승인 카드에 보이거나 승인이 다른 줄에 붙어요. 그래서 그 세션 안에서만 찾고, 모르는 세션이면 채우지 않아요.
  /** 이 도구 호출에 대해 지금까지 받은 정보(권한 요청에 kind·rawInput 이 빠져 올 때 채움) */
  route.known = (toolCallId, kid = '') => {
    if (kid) return kids.get(String(kid))?.route.known(toolCallId) || null;
    const c = calls.get(String(toolCallId || ''));
    return c ? { kind: c.kind, title: c.title, rawInput: c.rawInput, locations: c.locations } : null;
  };
  /**
   * 이 도구 호출이 보이는 조각의 번호. 보조 에이전트의 것이면 그 칸의 번호가 앞에 붙고, 도구 알림이 아직 오지 않았어도 올 자리를 알아요.
   * 이 세션의 것인데 아직 알림이 오지 않았거나 모르는 세션이면 ''
   */
  route.partOf = (toolCallId, kid = '') => {
    const id = String(toolCallId || '');
    if (kid) { const k = kids.get(String(kid)); return k && id ? `${k.part}/${id}` : ''; }
    return calls.has(id) ? id : '';
  };
  /**
   * 이 세션의 이름으로 왔지만 보조 에이전트의 도구를 묻는 권한 요청이면 그 자식 세션의 번호, 아니면 ''.
   * 이 세션에 그 번호가 없고 자식 하나에만 있을 때만요. 둘 이상이면 누구의 것인지 몰라 고르지 않아요.
   * 번호로 짐작한 것이라 카드를 채우고 줄을 짝짓는 데만 쓰고, 저절로 허용하는 근거로는 쓰지 않아요(answerAsk 의 guess).
   */
  route.kidAsking = (toolCall) => {
    const id = String(toolCall?.toolCallId || '');
    if (!id || calls.has(id)) return '';
    const having = [...kids].filter(([, k]) => k.route.known(id));
    if (having.length !== 1) return '';
    const [sid, k] = having[0];
    return !k.over && k.route.stillAsks(toolCall) ? sid : '';
  };
  /** 그 번호의 도구가 아직 끝나지 않았고, 요청에 적힌 것이 있으면 그 도구와 같은지(다르면 번호만 같은 다른 일) */
  route.stillAsks = (toolCall) => {
    const c = calls.get(String(toolCall?.toolCallId || ''));
    if (!c || (STATUS[c.status] && STATUS[c.status] !== 'running') || toolCall.content?.length) return false;
    return ['kind', 'title', 'name', 'rawInput', 'locations'].every((f) => toolCall[f] === undefined || toolCall[f] === null || JSON.stringify(toolCall[f]) === JSON.stringify(c[f]));
  };
  /**
   * 사용자가 이 도구의 권한 요청을 거절했음(뒤따르는 failed·cancelled 를 "거절함"으로). toolCall: 권한 요청의 toolCall, kid: 위와 같음,
   * blocked: 사람이 아니라 앱이 저절로 거절했으면 'app'("막힘", denyText.mjs blockedBy).
   * 그 id 는 늘 기억해서, 도구 알림이 권한 요청보다 늦게 와도 그 도구를 거절함으로 둡니다.
   * 권한 요청 id 가 도구 알림 id 와 다르면(Cursor: web_fetch_0 ↔ call-…\nfc_…) 권한 요청에 종류와 주소가 모두 있을 때만,
   * 아직 끝나지 않고 거절되지 않은 생각 아닌 도구 가운데 종류가 같고 그 주소를 가진 첫 도구에도 짝지어요(확실하지 않으면 짝짓지 않음).
   */
  route.deny = (toolCallId, toolCall = null, kid = '', blocked = '') => {
    const id = String(toolCallId || '');
    if (kid) { // 다른 세션이 물은 것: 이름은 이 차례의 거절로 세고, 같은 번호를 쓴 이 세션의 도구는 건드리지 않아요
      deniedNames.push(deniedToolName({ ...(route.known(id, kid) || {}), ...(toolCall || {}) }));
      kids.get(String(kid))?.route.deny(id, toolCall, '', blocked);
      return;
    }
    deniedNames.push(deniedToolName({ ...(calls.get(id) || {}), ...(toolCall || {}) }));
    if (!id) return;
    deniedIds.set(id, blocked);
    const own = calls.get(id);
    if (own) { own.denied = true; own.blocked = blocked; return; }
    const urlOf = (x) => [x?.title, x?.rawInput && JSON.stringify(x.rawInput)].map((v) => String(v || '').match(/https?:\/\/[^\s"'<>()]+/)?.[0]).find(Boolean) || '';
    const want = urlOf(toolCall);
    if (!want || !toolCall?.kind || toolCall.kind === 'think') return;
    const pair = [...calls.values()].find((x) => !x.denied && x.kind !== 'think' && !(STATUS[x.status] && STATUS[x.status] !== 'running') &&
      x.kind === toolCall.kind && urlOf(x) === want);
    if (pair) { pair.denied = true; pair.blocked = blocked; }
  };
  /** 이 번역기(이 차례)에서 거절한 도구 이름(겹침 없이) */
  route.denied = () => [...new Set(deniedNames)];
  route.refused = (id) => deniedIds.has(id) || !!calls.get(id)?.denied;
  return route;
}

/** ohabout 승인 답 → ACP 권한 답(순수 함수). options: [{ optionId, kind }] */
export function permissionOutcome(answer, options = []) {
  const pick = (...kinds) => kinds.map((k) => options.find((o) => o.kind === k)).find(Boolean);
  if (answer === 'cancel') return { outcome: { outcome: 'cancelled' } };
  // 화면에 적힌 만큼만 허락해요: "이번만"·"이 작업에서 똑같은 요청"은 allow_once(같은 요청은 앱이 기억해 다시 답함), "계속 허락"만 allow_always.
  // 한 번 허락이 없는데 [이번만 승인]이 온 것은 넓혀 보내지 않고 거절해요(그런 요청의 단추는 [계속 허락], describePermission onceMissing).
  const allow = answer === 'rule' ? pick('allow_always', 'allow_once') : answer === 'once' || answer === 'room' || String(answer).startsWith('plan-') ? pick('allow_once') : null;
  const chosen = allow || pick('reject_once', 'reject_always');
  return chosen ? { outcome: { outcome: 'selected', optionId: chosen.optionId } } : { outcome: { outcome: 'cancelled' } };
}

// 제목이 이미 화면에 있는 명령·파일을 되풀이할 뿐인지("Edit src/a.js", "Running: npm test"). 아는 낱말만 남을 때만 빼고, 다른 말이 하나라도 있으면 까닭 줄로 보여요.
// 하는 일을 말하는 낱말은 요청의 종류(kind)가 그것일 때만 되풀이예요: 종류는 고치기인데 제목이 "Delete .env" 면 보여요.
const PLAIN_WORD = /^(?:an?|the|this|in|on|to|from|at|with|of|files?|tool|patch|changes?)$/i;
const KIND_WORD = {
  edit: /^(?:edit(?:s|ing)?|writ(?:e|es|ing)|creat(?:e|es|ing)|updat(?:e|es|ing)|replac(?:e|es|ing)|apply(?:ing)?|str_replace)$/i,
  delete: /^(?:delet(?:e|es|ing)|remov(?:e|es|ing))$/i,
  move: /^(?:mov(?:e|es|ing)|renam(?:e|es|ing))$/i,
  execute: /^(?:run(?:s|ning)?|execut(?:e|es|ing)|exec|shell|bash|zsh|sh|terminal|commands?|execute_bash)$/i,
};
const wordsOf = (s) => s.split(/[\s`'"“”‘’:,.()[\]{}…·—-]+/).filter(Boolean);
function plainTitle(title, known, kind) {
  const plain = (w) => PLAIN_WORD.test(w) || !!KIND_WORD[kind]?.test(w);
  const other = (w) => Object.entries(KIND_WORD).some(([k, re]) => k !== kind && re.test(w));
  const cut = title.replace(/^[`'"]+/, '').replace(/(?:(?:…|\.{3})[`'"]*|(?<![`'"])[`'"]+)$/, '').trim();
  let s = title;
  for (const k of known.filter(Boolean).sort((x, y) => y.length - x.length)) {
    if (cut && k.startsWith(cut) && !wordsOf(cut).some(other)) return true;
    if (!other(k)) s = s.split(k).join(' '); // 파일 이름이 "delete" 여도 그 낱말을 지우지 않아요
  }
  return wordsOf(s).every(plain);
}
// 한 번 허락의 이름이 뻔한 말("Yes", "Allow once")인지. 다른 뜻이 붙어 있으면("Yes, and turn off all checks") 그 이름을 보여요
const YES_WORD = /^(?:y|yes|ok|okay|sure|allow|allowed|approve|approved|accept|proceed|continue|confirm|run|execute|once|one|only|just|this|the|an?|for|now|time|it|request|action|tool|call|command|edit|change|changes|file|operation|permission)$/i;
const plainYes = (name) => wordsOf(name).every((w) => YES_WORD.test(w));
const PATH_KEYS = ['path', 'file_path', 'filePath', 'file'];
const FROM_KEYS = ['from', 'source', 'oldPath', 'old_path', 'source_path'];
const TO_KEYS = ['to', 'destination', 'dest', 'newPath', 'new_path', 'destination_path'];
const CWD_KEYS = ['cwd', 'workdir', 'working_dir', 'working_directory', 'directory'];
const OLD_KEYS = ['oldStr', 'old_str', 'old_string', 'oldText', 'old_text'];
const NEW_KEYS = ['newStr', 'new_str', 'new_string', 'newText', 'new_text'];
const ALL_KEYS = ['replace_all', 'replaceAll'];
const WHOLE_KEYS = ['content', 'file_text', 'text'];
const CONTENT_KEY = /content|text|str|patch|diff|edit|code|source|body|insert/i; // 이름이 다른 바꿀 글(new_content·patch 등). 아래 줄에 보여요
const str = (v) => (typeof v === 'string' ? v : '');

/**
 * 권한 요청을 ohabout 승인 카드에 보일 모양으로(순수 함수). 보일 것은 칸(parts, core/askParts.mjs)으로 나눠 담고, 받은 값 가운데 아는 칸이 아닌 것은 모두 줄로 붙여요.
 * 명령과 바뀌는 줄이 함께 오면 둘 다 보여요. detail 은 같은 내용을 글로 옮긴 것(파일로 열기·봇 확인 창·옛 폰).
 */
export function describePermission(agent, params, cwd = '') {
  const call = params?.toolCall || {};
  const look = toolLook(call, cwd);
  const diffs = callDiffs(call);
  const kind = call.kind === 'execute' ? 'command' : EDITS.has(call.kind) ? 'file' : 'other';
  const raw = call.rawInput && typeof call.rawInput === 'object' && !Array.isArray(call.rawInput) ? call.rawInput : {};
  const R = (...k) => at('rawInput', ...k);
  const said = [];
  const trust = [];
  const skip = ['toolCallId', 'kind', 'status', 'sessionUpdate', '_meta']; // 요청 번호와 진행 상태. 종류(kind)는 제목이 말해요
  const parts = {};
  const same = (x, y) => !!x && !!y && resolve(cwd || '/', x) === resolve(cwd || '/', y);
  const title = str(call.title).trim();

  // 명령
  const commandKey = ['command', 'cmd'].find((k) => (str(raw[k]).trim() || (Array.isArray(raw[k]) && raw[k].length)));
  if (kind === 'command') {
    const given = raw[commandKey];
    if (Array.isArray(given)) { parts.command = shellJoin(given); trust.push(R(commandKey)); const script = innerScript(given); if (script) parts.script = script; }
    else if (given) { parts.command = given; said.push(R(commandKey)); }
    else if (title) { parts.command = title; said.push('title'); } // 명령을 제목으로만 주는 에이전트
    for (const k of CWD_KEYS) if (cwd && same(str(raw[k]), cwd)) trust.push(R(k)); // 이 작업의 폴더에서 그대로 실행
  }

  // 바뀌는 줄. 함께 온 rawInput 의 바꿀 글은 비교에 이미 들어 있을 때만 다시 적지 않아요
  const files = diffs.map((d) => ({ path: str(d.path), change: call.kind === 'delete' ? 'delete' : 'edit', ...fileChange(sureDiff(diffBlock(d.oldText ?? '', d.newText ?? ''), d.oldText, d.newText), d.oldText, d.newText) }));
  (Array.isArray(call.content) ? call.content : []).forEach((x, i) => {
    const C = (...k) => at('content', i, ...k);
    if (['diff', 'content', 'terminal'].includes(x?.type)) skip.push(C('type'));
    if (x?.type === 'diff') { trust.push(C('oldText'), C('newText')); said.push(C('path')); if (!x.path && !x.oldText && !x.newText) trust.push(C('path')); }
    if (x?.type === 'terminal') skip.push(C('terminalId'));
    if (x?.type === 'content') {
      if (['text', 'image'].includes(x.content?.type)) skip.push(C('content', 'type'));
      if (x.content?.type === 'text' && str(x.content.text).trim()) { parts.note = [parts.note, x.content.text].filter(Boolean).join('\n\n'); said.push(C('content', 'text')); }
      if (x.content?.type === 'image' && str(x.content.data)) { (parts.fields ||= []).push(['image', `${str(x.content.mimeType)} ${Math.ceil(x.content.data.length * 0.75 / 1024)}KB`.trim(), 'picture']); trust.push(C('content', 'data'), C('content', 'mimeType')); }
    }
  });
  // 함께 온 바꿀 글(rawInput)은 같은 파일의 비교가 그것을 그대로 보일 때만 다시 적지 않아요: 그 글로 바꾼 결과가 비교와 똑같거나, 글의 모든 줄이 이어진 +·- 줄로 있을 때.
  // 다른 줄이나 다른 파일에 우연히 들어 있는 짧은 글은 줄로 보여요.
  const rawPath = PATH_KEYS.map((k) => str(raw[k])).find(Boolean) || '';
  const mine = diffs.flatMap((d, i) => ((rawPath ? same(d.path, rawPath) : diffs.length === 1) ? [{ before: str(d.oldText), after: str(d.newText), rows: String(files[i].diff).split('\n') }] : []));
  const inRows = (v, mark) => { const want = v.split('\n').map((l) => mark + l); return !!v.trim() && mine.some(({ rows }) => rows.some((_, i) => want.every((l, j) => rows[i + j] === l))); };
  const [oldKey, newKey] = [OLD_KEYS, NEW_KEYS].map((keys) => keys.find((k) => typeof raw[k] === 'string'));
  const all = ALL_KEYS.some((k) => raw[k] === true);
  const replaced = !!str(raw[oldKey]) && newKey && mine.some(({ before, after }) => { const cut = before.split(raw[oldKey]); return (cut.length === 2 || (all && cut.length > 2)) && cut.join(raw[newKey]) === after; });
  if (replaced) trust.push(R(oldKey), R(newKey));
  for (const k of OLD_KEYS) if (str(raw[k]) && inRows(raw[k], '-')) trust.push(R(k));
  for (const k of [...NEW_KEYS, ...(kind === 'file' ? WHOLE_KEYS : [])]) if (typeof raw[k] === 'string' && (inRows(raw[k], '+') || (!str(raw[oldKey]) && mine.some(({ after }) => after === raw[k])))) trust.push(R(k));
  if (files.length === 1 && mine.length === 1) for (const k of ALL_KEYS) if (raw[k] === true) { files[0].all = true; trust.push(R(k)); }
  for (const k of ALL_KEYS) if (raw[k] === false) trust.push(R(k));
  if (diffs.length && kind === 'file' && /^(?:str_?replace|create|write)$/i.test(str(raw.command))) trust.push(R('command')); // 고치는 방법의 이름(비교가 이미 보여요)

  // 파일의 자리: 비교에 없는 것은 파일 칸으로(명령·그 밖의 도구면 "관련 파일" 줄로)
  const places = (Array.isArray(call.locations) ? call.locations : []);
  const known = (p) => files.some((f) => same(f.path, p) || same(f.to, p));
  if (kind === 'file') {
    const [from, to] = [FROM_KEYS, TO_KEYS].map((keys) => keys.find((k) => str(raw[k])));
    if (call.kind === 'move' && to) {
      const src = str(raw[from]) || PATH_KEYS.map((k) => str(raw[k])).find(Boolean) || str(places[0]?.path);
      const moved = files.find((f) => same(f.path, src));
      if (moved) Object.assign(moved, { change: 'move', to: raw[to] }); else files.unshift({ path: src, change: 'move', to: raw[to] });
      said.push(R(to), ...(from ? [R(from)] : []));
    }
    // 비교가 없는 파일: rawInput 이 그 파일에 쓸 글을 주면 아래 줄에 있고(told), 아니면 "바뀔 내용은 알려 주지 않았어요"
    const whole = WHOLE_KEYS.find((k) => typeof raw[k] === 'string');
    const given = whole && raw[whole] === '' && !newKey ? { text: '' } : Object.keys(raw).some((k) => CONTENT_KEY.test(k) && raw[k] !== null && raw[k] !== undefined) ? { told: true } : {};
    if (given.text === '') trust.push(R(whole));
    for (const p of [...places.map((l) => str(l?.path)), ...PATH_KEYS.map((k) => str(raw[k]))]) if (p && !known(p)) files.push({ path: p, change: call.kind, ...(call.kind === 'edit' && same(p, rawPath) ? given : {}) });
  }
  for (const k of PATH_KEYS) if (known(str(raw[k]))) trust.push(R(k));
  places.forEach((l, i) => {
    skip.push(at('locations', i, 'line')); // 에이전트가 보던 줄 번호
    const p = str(l?.path);
    if (p && (known(p) || PATH_KEYS.some((k) => same(str(raw[k]), p)))) trust.push(at('locations', i, 'path'));
    else if (p) { (parts.fields ||= []).push(['locations', `${shortPath(p, cwd)}${Number.isInteger(l.line) && l.line > 0 ? `:${l.line}` : ''}`, 'places']); trust.push(at('locations', i, 'path')); }
  });
  if (files.length) parts.files = files;

  // 에이전트가 적은 설명·제목
  const shown = [parts.command, parts.script, ...files.flatMap((f) => [f.path, shortPath(f.path, cwd), basename(f.path), f.to])];
  const why = [];
  if (kind === 'other') {
    // 제목은 카드의 물음에 그대로 들어가요. 물음에 다 들어가지 않게 길거나 여러 줄이면 내용 칸에도 적어요
    // 모드 바꾸기(계획 끝내기 등)는 물음이 "모드를 바꿀까요?"라, 에이전트가 적은 제목은 늘 내용 칸에 둬요
    const mode = call.kind === 'switch_mode';
    if (mode) parts.ask = 'mode';
    if (mode ? title : title.length > 120 || title.includes('\n')) parts.lead = title;
    if (title) trust.push('title');
  }
  else if (title && !said.includes('title')) { if (plainTitle(title, shown, call.kind)) trust.push('title'); else { why.push(title); said.push('title'); } }
  if (str(call.name) && (call.name === title || (kind !== 'other' && plainTitle(call.name, shown, call.kind)))) trust.push('name');
  if (kind === 'command' && str(raw.description).trim()) { if (raw.description.trim() !== title) why.push(raw.description.trim()); said.push(R('description')); }
  if (why.length) parts.why = why.join('\n');
  if (str(raw.plan).trim() && parts.note?.includes(raw.plan.trim())) { parts.lead = [parts.lead, parts.note].filter(Boolean).join('\n\n'); delete parts.note; trust.push(R('plan')); } // 계획은 설명이 아니라 승인할 내용
  // 한 번 허락의 이름에 다른 뜻이 붙어 있으면 보여요. 승인하면 이 선택지를 보내요(permissionOutcome)
  const yes = str((params?.options || []).find((o) => o?.kind === 'allow_once')?.name).trim();
  if (yes && !plainYes(yes)) (parts.fields ||= []).push(['options.name', yes, 'once']);

  // 도구에 보낼 내용(rawInput)은 빈 값도 뜻이 있을 수 있어요. 명령·파일에서는 비운 칸이 "안 정함"이라 빼요
  const { toolCall: _call, options: _options, sessionId: _session, ...around } = params || {};
  const sealed = sealAsk(parts, { ...around, ...call, ...(call.kind && !['read', 'edit', 'delete', 'move', 'search', 'execute', 'think', 'fetch', 'other', 'switch_mode'].includes(call.kind) ? { 'toolCall.kind': call.kind } : {}) }, { said, trust, skip, open: 'rawInput', outer: 'toolCall', empties: (path) => (kind === 'other' ? path.startsWith(R('')) : kind === 'file' && [...NEW_KEYS, ...WHOLE_KEYS].some((k) => path === R(k))) });
  const { rest } = sealed;
  if (blankAsk(sealed.parts) && !(kind === 'other' && title)) sealed.parts.blank = true;
  // 규약이 뜻을 정하지 않은 덧붙임(_meta)은 하는 일이 아니라 [자세히]에 둬요
  const about = [params, call].map((x) => x?._meta).filter((x) => x && typeof x === 'object' && Object.keys(x).length);
  if (about.length) sealed.parts.about = about.map((x) => ['_meta', JSON.stringify(x)]);
  if (kind === 'file' && call.kind === 'edit' && !files.length && !Object.keys(raw).length) sealed.parts.unsure = true; // 어느 파일이 어떻게 바뀌는지 알려 주지 않음
  const detail = sealed.parts.blank ? '' : askText(sealed.parts, rest, { tight: true, nameOf: (p) => shortPath(p, cwd), head: kind === 'other' ? title || look.label : '' });
  const alwaysOption = (params?.options || []).find((o) => o.kind === 'allow_always');
  const once = (params?.options || []).some((o) => o.kind === 'allow_once');
  // 제목은 Codex 승인 카드처럼 할 일의 종류로(명령·파일은 내용이 칸에 있어 되풀이하지 않음)
  const tool = kind === 'command' ? t('agents.look.execute') : kind === 'file' ? look.label : (call.title || look.label);
  // diff: 바뀌는 줄(-·+)을 보인다는 표시(옛 폰·봇 확인 창의 빨강·초록 안내, Claude 의 Edit 과 같게)
  return { ai: agent, kind, tool, detail, parts: sealed.parts, cwd, ...(diffs.length ? { diff: true } : {}), ...(['delete', 'move'].includes(call.kind) ? { change: call.kind } : {}),
    // 계속 허락은 범위를 플랫폼이 정해요: 플랫폼이 준 이름 그대로 보이고, 고르면 allow_always 를 보내요
    ...(alwaysOption ? { rule: { label: alwaysOption.name || t('agents.acp.always'), raw: '', by: platformName(agent), dests: [], dest: '' }, onRule: () => {} } : {}),
    // 한 번 허락을 주지 않은 요청(onceMissing): 기억해도 되는 자리(내 대화)면 [계속 허락]을 그 이름대로 보이고, 아니면 거절만 할 수 있다고 말해요(approvalView onceState)
    ...(once ? {} : alwaysOption ? { onceMissing: true } : { noRemember: true }) };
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
    this.cost = null; // 이 프로세스가 마지막으로 알린 세션의 누적 비용(차례 밖·이어 열 때 온 것도)
    this.turnCost = null; // 세션을 열었거나 마지막 차례가 돌 때까지의 누적 비용(이어 한 일의 비용은 여기서부터, 모르면 null)
    this.onCost = null; // 누적 비용이 올 때마다 부름
    this.ask = null; // 지금 차례의 권한 질문
    this.elicit = null; // 지금 차례의 입력 요청(elicitation/create)
    this.question = null; // 지금 차례의 질문(acpAsk.mjs)
    this.askEnded = null; // 에이전트가 질문을 거두면 부름(도구 번호)
    this.after = null; // 내 대화의 차례가 끝난 뒤: { from, route, late, more } (이어 한 일을 받을 때만)
    this.rules = null; // 남의 글이 들었거나 [매번 묻기]인 차례가 돈 프로세스의 승인 규칙. 좁아지기만 해요(뒷일의 요청이 어느 차례의 것인지 가를 수 없음). null 이면 모두 내 글이라 지금 고른 방식을 따라요
    this.lost = false; // 홈 목록이 깨져 이 세션에 남은 예약의 규칙을 모름(soloStore.sessionRules). 사람이 카드에서 승인할 때까지 가장 좁은 규칙으로 둬요
    this.guess = false; // rules 가 모르는 데서만 왔음(남의 글이 돈 적은 없음)
    this.calls = new Map(); // 앞 차례가 끝난 뒤로 본 도구: 번호 → 합친 알림(+ leaves)
    this.tools = new Set(); // 차례가 끝났는데 아직 도는 도구
    this.back = new Map(); // 뒤에서 돌렸고 끝을 아직 모르는 도구: 번호 → { ids: 결과에 적힌 번호들 }
    this.crons = new Map(); // 살아 있는 예약: 만든 도구의 번호 → { ids, held: 규칙이 있을 때 만듦 }
    this.want = null; // 도는 중에 고쳐 고른 설정
    this.asked = new Set(); // 보냈지만 답을 받지 못한 설정 쓰기 { id, value }. 기다리기를 그만둬도 에이전트는 나중에 그 값으로 바꿀 수 있어요
    this.told = new Map(); // 이 말에서 거절된 설정 쓰기: 설정 → { value, seen: 보낼 때의 설정 모두 }
    this.book = null; // 이 차례에 바뀐 모드의 장부(modeBook)
    this.stopWait = null; // 지금 쓰기의 답을 그만 기다리게 함
    this.own = null; // 요청 없이 이어 한 일을 받아 갈 때까지 모은 것 { list, asks }
    this.opts = {}; // 세션 설정 원본 { configOptions, modes, models }
    this.first = new Map(); // 플랫폼이 스스로 쓰던 설정 값(mark): 설정 → 값
    this.sent = new Map(); // 앱이 보낸 설정 값(마지막 것): 설정 → 값
    this.onSettings = null; // 세션 설정이 바뀌면 부름(settings)
  }
  /** 고를 세션 설정 목록(acpSettings) */
  settings() { return acpSettings(this.opts).map((x) => (this.first.has(x.id) ? { ...x, own: this.first.get(x.id) } : x)); }
  /**
   * 플랫폼이 스스로 쓰는 값을 적어 둬요. 고르지 않은 설정은 이 값을 따라요(aiOptions.mjs usualSetting, 2026-12-31 소유자 결정).
   * 앱이 보낸 값은 플랫폼의 값이 아니라 적지 않고, 모델을 바꿔 고를 것에서 빠지면 새로 받은 값으로 바꿔요.
   * 모델·모드는 목록 맨 위를 쓰기로 정해 빼고, 승인을 건너뛰거나 묻는지 알 수 없는 값도 따르지 않아요.
   */
  mark() {
    for (const x of acpSettings(this.opts)) {
      if (isModeSetting(x) || isModelSetting(x)) continue;
      const kept = this.first.get(x.id);
      if (kept && x.options.some((o) => o.value === kept)) continue;
      this.first.delete(x.id);
      if (x.current && x.current !== this.sent.get(x.id) && !riskyChoice(x, x.current, this.agent) && !unclearChoice(x, x.current, this.agent)) this.first.set(x.id, x.current);
    }
  }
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
    this.mark();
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
  waitForSettings(has, ms, signal = null) {
    if (has(this.settings()) || this.dead || signal?.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); this.waiters = (this.waiters || []).filter((f) => f !== check); resolve(); };
      const check = () => { if (has(this.settings()) || this.dead) done(); };
      const timer = setTimeout(done, ms);
      timer.unref?.();
      signal?.addEventListener('abort', done, { once: true });
      this.waiters = [...(this.waiters || []), check];
    });
  }
  /** 답을 받지 못한 쓰기의 값들. 하나라도 있으면 그 설정의 지금 값은 모르는 거예요 */
  unsure(id) { return [...this.asked].filter((x) => x.id === id).map((x) => x.value); }
  /** 설정 모두의 지금 값과 고를 것을 한 줄로(무엇이든 바뀌었는지 견줌) */
  seen() { return JSON.stringify(this.settings()); }
  /** 그 값의 넓이: 0 묻는 값, 1 묻는지 알 수 없는 값, 2 묻지 않는 값 */
  width(x, v) { return riskyChoice(x, v, this.agent) ? 2 : unclearChoice(x, v, this.agent) ? 1 : 0; }
  /** 규칙이 허락하는 넓이(규칙이 없으면 끝까지) */
  get limit() { return !this.rules || this.rules.yolo ? 2 : this.rules.unclear ? 1 : 0; }
  /** 설정 목록의 지금 값을, 답을 받지 못한 것까지 보아 가장 넓은 값으로 */
  widest() { return this.settings().map((x) => ({ ...x, current: this.unsure(x.id).reduce((a, v) => (this.width(x, v) > this.width(x, a) ? v : a), x.current) })); }
  /** 고른 값(config)보다 에이전트가 넓거나 곧 그렇게 될 수 있는 설정. 규칙 때문에 넣지 않는 값은 빼요(calm 이 묻는 값으로 둠) */
  over(config = {}) { return this.widest().filter((x) => { const w = this.width(x, config[x.id]); return w <= this.limit && this.width(x, x.current) > w && x.options.some((o) => o.value === config[x.id]); }); }
  /** 고른 값 가운데 승인에 닿는 것(모드, 묻지 않게 하거나 했던 값) */
  guards(config = {}) { return Object.fromEntries(this.widest().filter((x) => config[x.id] !== undefined && (isModeSetting(x) || unclearChoice(x, x.current, this.agent) || unclearChoice(x, config[x.id], this.agent))).map((x) => [x.id, config[x.id]])); }
  /** 쓰기의 답을 기다릴 시간. 그사이 더 좁게 고르면 stopWait 로 끊어요 */
  patience(ms) { this.stopWait = new AbortController(); return AbortSignal.any([this.stopWait.signal, AbortSignal.timeout(ms)]); }
  /** 고른 값을 넣고, 묻는 값을 고른 설정은 에이전트가 정말 그 값인 것을 볼 때까지 signal 안에서 기다려요(늦게 온 앞 쓰기가 덮으면 다시 넣음). 그래도 넓을 수 있는지는 over 로 봐요. */
  async holdAsk(config, { signal }) {
    const done = [];
    for (let i = 0; i < 3 && !this.dead && !signal.aborted; i++) {
      const now = await this.applyOptions({ config }, { signal });
      done.push(...now);
      await this.waitForSettings(() => !this.over(config).some((x) => this.unsure(x.id).length), START_MS, signal);
      if (!this.over(config).length || now.some((x) => !x.ok)) break;
    }
    return done;
  }
  /** 차례 밖에서 온 갱신: 지난 차례의 도구면 그 줄을 고치고, 에이전트가 이어 한 일이면 모아 두고 알립니다(attach 가 받아 감). */
  between(u) {
    if (!this.after || this.dead) return;
    this.onActive?.();
    if (u?.sessionUpdate === 'tool_call_update' && this.after.late(u)) return;
    if (!this.own && this.after.more?.(u)) return;
    if (this.own) { if (this.own.list.length < OWN_MAX) this.own.list.push(u); return; }
    if (startsOwnWork(u)) this.openOwn(u);
  }
  openOwn(u = null) {
    if (Date.now() < this.after.from) return false; // 막 멈춘 차례가 늦게 보낸 것
    this.own = { list: u ? [u] : [], asks: new Set() };
    let taken = false;
    try { taken = this.onOwnWork?.() === true; } catch (e) { appLog.warn('acp', '이어 한 일을 알리지 못했어요', e); } // hangul-ok: log line, not shown
    if (!taken) { this.own = null; this.after = null; }
    return taken;
  }
  /** 차례 밖에서 온 물음: 이어 한 일로 받아 갈 때까지 들고 있다가 그때 물어요. 받아 갈 곳이 없으면 refuse 로 답해요. */
  hold(answer, refuse, gone) {
    if (!this.after || this.dead || (!this.own && !this.openOwn())) return refuse();
    const { asks } = this.own;
    return new Promise((resolve) => {
      const run = () => { asks.delete(run); resolve(answer()); };
      run.refuse = () => resolve(refuse());
      asks.add(run);
      gone?.addEventListener('abort', () => { if (asks.delete(run)) resolve(refuse()); }, { once: true });
    });
  }
  /** 모아 둔 것을 지금 차례(route·ask)로 넘깁니다. */
  takeOwn() {
    const own = this.own;
    this.own = null;
    this.after = null;
    for (const u of own?.list || []) this.route(u);
    for (const run of [...(own?.asks || [])]) run();
    return own;
  }
  /** 뒷일이 남았다고 아는지 */
  get left() { return !!(this.tools.size || this.back.size || this.crons.size); }
  /** 닫으면 끊기는 뒷일의 수: 뒤에서 도는 일(스스로 이어 하는 차례뿐이면 하나)과 예약 */
  get leftCount() { return { jobs: new Set([...this.tools, ...this.back.keys()]).size || (this.own ? 1 : 0), repeats: this.crons.size }; }
  /** 닫고 같은 세션을 이어 열어도 되는지: 이어 열 수 있는 에이전트이고, 남은 뒷일이 있다고 알지 않을 때. 틀려도 뒷일이 끊길 뿐 권한은 넓어지지 않아요. */
  get reopens() { return !!(this.caps?.loadSession || this.caps?.sessionCapabilities?.resume) && !this.busy && !this.own && !this.left; }
  /** 에이전트를 묻는 값으로 두어야 하는지(규칙이 묻는 값만 허락하거나, 에이전트가 허락한 것보다 넓을 수 있음) */
  get calm() { return !this.limit || this.widest().some((x) => this.width(x, x.current) > this.limit); }
  /** config 를 넣으면 돌게 되는 넓이를 규칙의 칸으로(확인하지 않은 값은 넣지 않으므로 빼요). 둘을 한 칸에 담으면 알 수 없는 값에서 묻지 않는 값으로 넓어진 것이 보이지 않아요 */
  skips(config = {}) {
    const list = this.settings();
    const next = new Map(acpWrites(list, { config }).map((w) => [w.id, w.value]));
    const most = Math.max(0, ...list.map((x) => { const v = next.get(x.id) ?? x.current; const w = this.width(x, v); return w === 2 && next.has(x.id) && !this.allowRisky?.(x.id, v) ? 0 : w; }));
    return { unclear: most > 0, yolo: most > 1 };
  }
  /** 도구 알림 하나로 남은 뒷일을 고쳐 적어요. 번호로 가려요: 그 도구의 끝, 그 번호를 받아 결과를 읽거나 멈춘 도구, 예약을 지운 도구. */
  track(u) {
    if (u?.sessionUpdate !== 'tool_call' && u?.sessionUpdate !== 'tool_call_update') return;
    const id = String(u.toolCallId || '');
    if (!this.calls.has(id) && (this.tools.has(id) || this.back.has(id))) { // 앞 차례의 도구
      if (u.status && STATUS[u.status] !== 'running') { this.tools.delete(id); this.back.delete(id); }
      return;
    }
    const c = { ...this.calls.get(id) };
    for (const f of ['kind', 'title', 'name', 'rawInput', 'rawOutput', 'content', 'status']) if (u[f] !== undefined && u[f] !== null) c[f] = u[f];
    const was = c.leaves;
    c.leaves = leaves(c) || was; // 입력이 늦게 오면 하는 일이 달라져요(cron 도구의 list·delete)
    this.calls.set(id, c);
    if (was === 'cron' && c.leaves !== 'cron') { this.crons.delete(id); this.save?.(); }
    const failed = STATUS[c.status] === 'error' || this.route?.refused?.(id);
    const out = `${rawOutputText(c.rawOutput).text}\n${textOf(c.content)}`;
    if (c.leaves === 'cron') {
      const made = madeId(c, out, [...this.crons].flatMap(([k, x]) => (k === id ? [] : x.ids)));
      if (failed) this.crons.delete(id); else this.crons.set(id, { ids: made ? [made] : this.crons.get(id)?.ids || [], held: !!this.rules && !this.guess });
      this.save?.();
    } else if (failed) this.back.delete(id);
    else if (c.status === 'completed') {
      const given = valuesOf(c.rawInput);
      const meant = (map) => [...map].filter(([k, x]) => given.some((v) => v === k || x.ids.includes(v))).map(([k]) => k);
      if (c.leaves === 'drop') {
        if (!saysFailed(c, out)) for (const k of meant(this.crons)) this.crons.delete(k); // 번호를 모르는 예약은 지운 것인지 알 수 없어 남겨 둬요
        this.save?.();
        return;
      }
      const ended = meant(this.back).filter((k) => k !== id);
      if (!/running|in[_ ]progress/i.test(out)) for (const k of ended) this.back.delete(k);
      if (c.leaves === 'back' && !ended.length) this.back.set(id, { ids: idWords(out) });
    }
  }
  /** 차례가 끝남: 아직 도는 도구를 뒷일로 둬요. said: 이어 한 일을 받은 차례의 글. 끝난 일의 번호가 있으면 그것만, 없으면 뒤에서 돌린 것이 모두 끝난 것으로 봐요(예약은 그대로). */
  endCalls({ said = null, stopped = false } = {}) {
    for (const [id, c] of this.calls) {
      if (this.route?.refused?.(id)) { this.back.delete(id); this.crons.delete(id); }
      else if (!stopped && STATUS[c.status] === 'running' && !DONE_KINDS.has(c.kind)) this.tools.add(id);
    }
    if (said !== null) {
      const old = [...this.back].filter(([id]) => !this.calls.has(id));
      const named = old.filter(([id, x]) => [id, ...x.ids].some((v) => said.includes(v)));
      for (const [id] of named.length ? named : old) this.back.delete(id);
    }
    this.calls.clear();
    this.save?.();
  }
  /** 세션 설정 알림(차례 밖에서도 옴): config_option_update 는 목록 전체, current_mode_update 는 지금 모드만 */
  sessionUpdate(u) {
    // / 명령 목록은 차례 밖(세션을 연 직후 등)에도 와요. 받아 두고 알립니다(화면의 "/" 목록).
    if (u?.sessionUpdate === 'available_commands_update') { this.commands = commandList(u); try { this.onCommands?.(this.commands); } catch { /* 알림 실패는 넘김 */ } }
    if (u?.sessionUpdate === 'config_option_update' && Array.isArray(u.configOptions)) { this.opts = { ...this.opts, configOptions: u.configOptions }; this.mark(); this.changed(); }
    if (u?.sessionUpdate === 'current_mode_update' && typeof u.currentModeId === 'string') {
      const mode = u.currentModeId;
      const conf = Array.isArray(this.opts.configOptions) ? this.opts.configOptions.map((c) => (c?.category === 'mode' ? { ...c, currentValue: mode } : c)) : this.opts.configOptions;
      this.opts = { ...this.opts, configOptions: conf, ...(this.opts.modes ? { modes: { ...this.opts.modes, currentModeId: mode } } : {}) };
      this.changed();
    }
    if (u?.sessionUpdate === 'config_option_update' || u?.sessionUpdate === 'current_mode_update') this.onSwitch?.();
  }
  /**
   * 고른 값 가운데 지금 세션과 다르거나 지금 값을 모르는(unsure) 것을 바꿉니다(ACP 표준 요청만). 실패한 것은 넘기고 다음 것을 씁니다.
   * 규칙이 허락한 것(limit)보다 넓은 값은 쓰지 않아요.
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
      const w = acpWrites(this.settings().map((x) => (this.unsure(x.id).length ? { ...x, current: '' } : x)), wanted).find((x) => !tried.has(x.id));
      if (!w || this.dead || signal?.aborted) break;
      tried.add(w.id);
      if (this.width(this.settings().find((x) => x.id === w.id), w.value) > this.limit) continue;
      // 쓰는 때에 다시 봅니다: 승인을 건너뛰게 하는 값인데 사람이 확인한 기록이 없으면 쓰지 않아요(저장할 때 목록을 몰라 놓친 경우).
      if (riskyChoice(this.settings().find((x) => x.id === w.id), w.value, this.agent) && !this.allowRisky?.(w.id, w.value)) {
        done.push({ id: w.id, value: w.value, ok: false, error: 'unconfirmed' });
        continue;
      }
      const row = { id: w.id, value: w.value };
      const [method, params, take] = {
        // 응답은 설정 전체입니다(모델을 바꾸면 생각 수준 목록이 바뀌는 것까지). 없으면 지금 값만 바꿉니다.
        config: ['session/set_config_option', { configId: w.id, value: w.value }, (r) => ({ configOptions: Array.isArray(r?.configOptions) ? r.configOptions : (this.opts.configOptions || []).map((c) => (c?.id === w.id ? { ...c, currentValue: w.value } : c)) })],
        mode: ['session/set_mode', { modeId: w.value }, () => ({ modes: { ...this.opts.modes, currentModeId: w.value } })],
        model: ['session/set_model', { modelId: w.value }, () => ({ models: { ...this.opts.models, currentModelId: w.value } })],
      }[w.via];
      const answered = (r) => { this.asked.delete(row); this.opts = { ...this.opts, ...take(r) }; this.mark(); };
      const late = { kept: false, resolve: (r) => { answered(r); this.changed(); this.onLate?.(); }, reject: () => { this.asked.delete(row); this.book?.refuse(w.id, w.value); this.changed(); } };
      this.asked.add(row);
      this.sent.set(w.id, w.value);
      const seen = this.seen();
      try {
        await this.peer.request(method, { sessionId: this.sessionId, ...params }, { signal, timeoutMs: START_MS, late, onAnswer: answered }); // 답과 함께 온 "바뀜" 알림을 이 답이 덮지 않게 받은 자리에서 적어요
        done.push({ id: w.id, value: w.value, ok: true });
      } catch (e) {
        if (!late.kept) { this.asked.delete(row); this.told.set(w.id, { value: w.value, seen }); this.book?.refuse(w.id, w.value); } // 에이전트가 거절함(기다리기를 그만둔 것이 아님)
        done.push({ id: w.id, value: w.value, ok: false, error: String(e?.message || e).slice(0, 200) });
      }
    }
    if (done.length) this.changed();
    return done;
  }
  async start({ signal }) {
    // 다시 여는 세션이면 앞 프로세스가 대화를 다 적고 끝난 뒤에 띄워요(stop 이 3초 뒤에는 끝냄)
    if (this.prior?.exitCode === null && this.prior.signalCode === null && !signal?.aborted) await new Promise((resolve) => { this.prior.once('exit', resolve); setTimeout(resolve, 3500).unref?.(); signal?.addEventListener('abort', resolve, { once: true }); });
    if (signal?.aborted) throw ownError(t('agents.stopped'), { code: 'stopped' });
    const own = { ...(this.isolation ? { isolation: this.isolation } : {}), ...(this.procs ? { procs: this.procs } : {}), ...(this.toolsOn ? { toolsOn: true } : {}), ...(this.mine ? { mine: true, folderMcp: this.folderMcp } : {}), ...(this.launchServers?.length ? { appServers: this.launchServers } : {}) };
    const child = Object.keys(own).length ? await this.spawnAgent(this.agent, this.cwd, own) : await this.spawnAgent(this.agent, this.cwd);
    this.untrusted = !!child?.untrusted;
    this.child = child;
    // 안전 실행에서 참고 폴더 없이 도는 실행은 세션 폴더도 격리의 빈 작업 폴더로(바깥 빈 폴더는 샌드박스가 읽지 못함)
    if (this.isolation && !this.isolation.readDirs?.length && child?.isolation?.work) this.cwd = child.isolation.work;
    child.stderr?.setEncoding?.('utf8');
    child.stderr?.on?.('data', (d) => { this.stderr = (this.stderr + d).slice(-STDERR_KEEP); });
    child.on?.('error', (e) => this.peer?.close(e));
    child.on?.('exit', (code) => this.peer?.close(ownError(t('agents.acp.exited', { agent: platformName(this.agent) }), { quit: true, exit: code ?? '?' })));
    this.peer = new AcpPeer(child.stdout, child.stdin, {
      onNotify: (method, params) => {
        const ended = endedAsk(method, params);
        if (ended) this.askEnded?.(ended, String(params?.sessionId || params?.params?.sessionId || ''));
        if (method !== 'session/update') return;
        // 다른 세션 번호의 알림은 그리지 않지만, 도구 감시 중이면 도구 알림만 세요(하위 세션이 묻지 않고 도구를 쓰는 경우)
        if (!(!params.sessionId || params.sessionId === this.sessionId || !this.sessionId)) {
          if (this.watchAll) this.route?.foreign?.(params.update);
          else this.route?.child?.(params.sessionId, params.update); // 알린 보조 에이전트의 일은 그 줄 아래로, 모르는 세션은 버림
          return;
        }
        this.heard = Date.now();
        if (params.update?.sessionUpdate === 'usage_update' && params.update.cost?.amount >= 0) {
          this.cost = Number(params.update.cost.amount);
          if (this.route) this.turnCost = this.cost;
          this.onCost?.(this.cost);
        }
        this.sessionUpdate(params.update);
        if (!this.replaying) this.track(params.update);
        if (this.route) this.route(params.update);
        else this.between(params.update);
      },
      onRequest: async (method, params, gone) => {
        const mine = !params?.sessionId || params.sessionId === this.sessionId;
        if (method === 'session/request_permission') {
          const refuse = () => ({ outcome: { outcome: 'cancelled' } });
          return this.ask ? this.ask(params) : mine ? this.hold(() => this.ask(params), refuse, gone) : refuse();
        }
        // 입력 요청(ACP elicitation, 폼): 이 세션의 차례 안에서 물을 곳이 있을 때만 묻고, 그 밖(세션 밖·일회용·주소 열기)은 거절합니다.
        if (method === 'elicitation/create') {
          const refuse = () => ({ action: 'decline' });
          if (params?.sessionId !== this.sessionId) return refuse();
          return this.elicit ? this.elicit(params, gone) : this.hold(() => this.elicit(params, gone), refuse, gone);
        }
        // Cursor·Grok 의 질문: 물을 수 없는 때(차례 밖·일회용·안전 실행)에도 오류가 아니라 건너뛴 것으로 답해 에이전트가 이어 가게 해요.
        const ask = askOf(method, params);
        if (ask) {
          const refuse = () => ask.reply(null).result;
          if (ask.sessionId && ask.sessionId !== this.sessionId) return refuse();
          return this.question ? this.question(ask, gone) : this.hold(() => this.question(ask, gone), refuse, gone);
        }
        if (method === 'cursor/update_todos') { this.route?.todos?.(params); return {}; }
        throw Object.assign(new Error(`지원하지 않는 요청이에요: ${method}`), { rpcCode: -32601 }); // hangul-ok: protocol error replied to the agent process, not shown
      },
      onClose: () => { this.dead = true; },
    });
    const init = await this.peer.request('initialize', {
      protocolVersion: ACP_PROTOCOL_VERSION,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, elicitation: { form: {} },
        // 할 일의 새 알림과 보조 에이전트(자식 세션) 알림을 받을 수 있음. 도구를 지켜보는 안전 실행에서는 알리지 않아 지금처럼 부모 세션만 와요.
        ...(this.isolation ? {} : { plan: {}, subagents: {} }) },
      clientInfo: this.clientInfo,
    }, { signal, timeoutMs: START_MS });
    this.caps = init?.agentCapabilities || {};
    this.authMethods = init?.authMethods || [];
    return init;
  }
  /**
   * 세션 열기: 이어 갈 번호가 있으면 load·resume, 안 되면 새로.
   * mcpServers: 이 세션에 붙일 MCP 서버(묻기의 실행별 ohabout 서버, 그 밖의 실행은 빈 목록). 붙일 서버가 있는데 에이전트가
   * session/new 를 오류로 답하거나 연결을 닫으면 mcp_refused 로 알려요(부른 쪽이 설명만 하는 묻기로 돌아감). 로그인·시간 초과는 그대로예요
   * (앱에 추가한 도구 appServers 를 실었다가 시간이 넘으면 ensure 가 도구 없이 한 번 더 열어요).
   * must: 이어 열지 못하면 새 세션으로 넘어가지 않고 실패해요(앱이 스스로 다시 연 세션의 대화를 잃지 않게).
   */
  async open(sessionId, { signal, mcpServers = [], appServers = [], must = false, waitMs = START_MS }) {
    const base = { cwd: this.cwd, mcpServers };
    let extra = appServers; // 앱에 추가한 도구. 에이전트가 거절하면 그것만 빼고 이어 가요
    const call = async (method, params) => {
      if (!appServers.length) return ask(method, params);
      for (extra = appServers; ;) {
        try {
          const heard = toolMarks(extra);
          const r = await ask(method, { ...params, mcpServers: [...mcpServers, ...extra] });
          if (!this.untrusted) await toolsHeard(heard, signal);
          this.refused = appServers.filter((s) => !extra.includes(s)).map((s) => s.name);
          return r;
        } catch (e) {
          if (!extra.length || e?.friendly || signal?.aborted || this.dead) throw e;
          const said = `${e?.message || ''} ${JSON.stringify(e?.data ?? '')}`;
          const kept = extra.filter((s) => !said.includes(s.name));
          extra = kept.length < extra.length ? kept : []; // 어느 것인지 말하지 않으면 모두 빼요
        }
      }
    };
    const ask = async (method, params) => {
      try { return await this.peer.request(method, params, { signal, timeoutMs: waitMs }); } catch (e) {
        if (!isAuthRequired(e)) throw e;
        // CLI 로그인으로 되는 방법만 시도합니다(키 입력·터미널 로그인 방식은 건너뜀).
        const m = this.authMethods.find((x) => !x.type || x.type === 'agent');
        if (!m) throw friendly(loginHint(this.agent), 'login');
        try { await this.peer.request('authenticate', { methodId: m.id }, { signal, timeoutMs: waitMs }); } catch { throw friendly(loginHint(this.agent), 'login'); }
        try { return await this.peer.request(method, params, { signal, timeoutMs: waitMs }); } catch (e2) { throw isAuthRequired(e2) ? friendly(loginHint(this.agent), 'login') : e2; }
      }
    };
    if (sessionId && this.caps.loadSession) {
      const mute = this.route; this.route = null; this.replaying = true; // 지난 대화를 다시 보내 오는 알림은 그리지 않습니다(ohabout 기록에 있음)
      try {
        const r = await call('session/load', { ...base, sessionId });
        this.sessionId = sessionId; this.takeOptions(r); this.fresh = true;
        const at = this.heard = Date.now();
        while (Date.now() - this.heard < REPLAY_MS && Date.now() - at < 2e3 && !this.dead && !signal?.aborted) await new Promise((done) => { setTimeout(done, 20); });
        return { ...r, resumed: true };
      } catch (e) { if (e.friendly || signal?.aborted) throw e; } finally { this.route = mute; this.replaying = false; }
    }
    if (sessionId && this.caps.sessionCapabilities?.resume) {
      try { const r = await call('session/resume', { ...base, sessionId }); this.sessionId = sessionId; this.takeOptions(r); this.fresh = true; return { ...r, resumed: true }; } catch (e) { if (e.friendly || signal?.aborted) throw e; }
    }
    if (must) throw friendly(t('agents.acp.openFailed', { agent: platformName(this.agent) }));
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
    for (const run of this.own?.asks || []) run.refuse();
    this.own = null;
    try { this.peer?.close(); } catch { /* 이미 닫힘 */ }
    try { this.child?.stdin?.end?.(); } catch { /* 이미 닫힘 */ }
    try { this.child?.kill?.('SIGTERM'); } catch { /* 이미 끝남 */ }
    const c = this.child;
    c?.cleanup?.(); // 앱을 끌 때는 끝났다는 신호를 기다리지 않으므로 여기서 지워요
    setTimeout(() => { try { if (c && c.exitCode === null) c.kill('SIGKILL'); } catch { /* 끝남 */ } }, 3000).unref?.();
  }
}

const OWN_MCP = { omp: ompMcpEnv };
/** Gemini: 이 실행에 실을 MCP(앱의 도구, 내 대화면 내 설정의 것)가 있을 때만 폴더를 신뢰로 열어요(geminiTrust.mjs) */
const geminiOwn = (cwd, env, { mine, toolsOn }) => {
  if (!toolsOn && !(mine && geminiHasMcp({ env }))) return null;
  const { how, env: set } = geminiTrust(cwd, { env });
  return { env: set, held: how === 'held', cleanup: () => {} };
};
/**
 * 실제 CLI 를 띄우는 기본 함수: 설치 위치를 찾고, 셸의 로그인 변수와 플랫폼별 변수를 붙여 띄웁니다.
 * isolation: 안전 실행(ai/isolation.mjs)으로 띄울 때 { readDirs, extraExec?, sockets? } — sandbox-exec 프로파일·임시 홈 안에서 띄우고, 끝나면 임시 홈을 지웁니다.
 * 격리를 준비하지 못하면 띄우지 않고 실패해요(격리 없이 띄우지 않음).
 * mine: 내 대화로 띄움. ACP 에서 내 MCP 서버를 스스로 싣지 않는 플랫폼(OWN_MCP)은 터미널에서처럼 싣게 해요. 일회용·봇·안전 실행에는 싣지 않아요.
 * folderMcp: 그 폴더(저장소)에 적힌 서버 가운데 확인 창에서 승인한 이름. 이것만 실어요.
 * appServers: 세션을 열 때가 아니라 띄울 때 줘야 하는 앱의 도구(Cline, clineMcp.mjs).
 * toolsOn: 세션을 열 때 앱의 MCP 를 실을지. 싣지 못하는 폴더면 돌려주는 프로세스의 untrusted 가 참이에요(Gemini).
 * procs: 서비스 봇의 코드 일이 띄운 것을 끝날 때 끝내게 표지를 넣고 새 그룹으로 띄워요(serviceBots/runProcs.mjs).
 */
export async function spawnPlatform(agent, cwd, { isolation = null, procs = null, mine = false, folderMcp = [], appServers = [], toolsOn = false } = {}) {
  const p = platformOf(agent);
  if (!p?.acp) throw friendly(t('agents.acp.notAppTask', { agent: platformName(agent) }));
  let bin = null;
  for (const name of [p.cmd, ...(p.aliases || [])]) { bin = await locate(name); if (bin) break; }
  if (!bin) throw friendly(t('agents.acp.notFound', { cli: cliName(p.id), url: p.homepage }), 'missing');
  // npm·nvm 으로 깐 CLI(#!/usr/bin/env node)가 node 를 찾을 수 있게 실행 파일이 있는 폴더를 PATH 맨 앞에 둡니다.
  const env = { ...childEnv(), ...p.acp.env };
  env.PATH = `${dirname(bin)}:${env.PATH || ''}`;
  if (!isolation) {
    const own = (appServers.length && clineMcpEnv(appServers, { env })) || (agent === 'gemini' && geminiOwn(cwd, env, { mine, toolsOn })) || (mine && OWN_MCP[agent]?.({ cwd, env, folder: folderMcp })) || { env: {}, cleanup: () => {} };
    let child;
    try { child = spawn(bin, p.acp.args, { cwd, env: { ...env, ...own.env, ...procs?.env }, stdio: ['pipe', 'pipe', 'pipe'], ...(procs ? { detached: true } : {}) }); } catch (e) { own.cleanup(); throw e; }
    child.untrusted = !!own.held;
    child.once('exit', own.cleanup);
    child.once('error', own.cleanup);
    child.cleanup = own.cleanup;
    procs?.addGroup(child.pid);
    return child;
  }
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

/**
 * 사람이 허용한 모드 바꾸기(계획 끝내기 등)를 부른 쪽이 적게 알리는 한 차례의 장부. 부른 쪽에 적힌 값은 늘 사람이나 에이전트가 마지막에 정한 것이어야 해요.
 * - 에이전트가 바꾼 것만 알려요. 허용한 뒤에 사람이 칩에서 고른 모드(held)는 이미 적혀 있어, 에이전트가 늦게 답하거나 앞서 고른 것의 답이 와도 덮지 않아요. 다시 허용하면 그때부터는 에이전트의 것이에요.
 * - 고른 것을 에이전트가 거절했으면 차례 끝에 실제 값을 적어요(left). 실제 값이 고른 것보다 넓으면 적지 않아요: 다음 말이 고른 값으로 다시 맞추거나, 맞출 수 없으면 보내지 않아요.
 * config: 이 차례가 시작한 값, stored(): 부른 쪽에 지금 적힌 { 설정: 값 }(고른 것이 에이전트에 닿기 전에도 앎), tell(바뀐 것)
 */
function modeBook(a, { config, stored, tell }) {
  const before = new Map(a.settings().filter(isModeSetting).map((x) => [x.id, x.current]));
  const told = new Map(); // 알린 값. 한 번 알린 설정은 원래 값으로 돌아와도 다시 알려요(넓은 모드가 적힌 채 남지 않게)
  const last = new Map(Object.entries(config || {})); // 부른 쪽에 적혀 있다고 아는 값: 달라졌으면 사람이 고른 것
  const held = new Set(), refused = new Map();
  let open = false;
  const kept = (id) => (stored ? stored()?.[id] : last.get(id)) || '';
  const modes = () => a.settings().filter((x) => isModeSetting(x) && x.current);
  const picked = (id) => held.has(id) || (!!stored && kept(id) !== (last.get(id) || ''));
  return {
    /** 사람이 모드 바꾸기를 허용함 */
    allow() {
      open = true;
      for (const x of modes()) {
        if (picked(x.id)) told.set(x.id, x.current); // 고른 값의 답이 아직 오지 않았을 수 있어, 지금 값이 아니라 여기서 더 바뀐 것부터 에이전트의 것
        last.set(x.id, stored ? kept(x.id) : a.want?.config?.[x.id] ?? last.get(x.id));
      }
      held.clear(); // refused 는 남겨요: 허용한 뒤에도 에이전트가 모드를 바꾸지 않으면 거절된 값이 적힌 채 끝나서
    },
    /** 사람이 칩에서 고른 값이 에이전트로 감 */
    pick(next) {
      for (const x of modes()) {
        const v = next?.[x.id];
        if (v === undefined || v === (last.get(x.id) || '')) continue;
        last.set(x.id, v);
        held.add(x.id);
        refused.delete(x.id);
      }
    },
    refuse(id, value) { refused.set(id, value); },
    /** 차례 끝에 실제 값을 적어야 할지 모르는 거절이 있음. 허용한 적이 없는 차례에는 적을 것이 없어 기다리지 않아요 */
    get turnedDown() { return open && refused.size > 0; },
    /** 에이전트가 바꾼 것을 알려요 → 알린 것 */
    note() {
      const now = {};
      for (const x of open ? modes() : []) {
        if (picked(x.id)) held.add(x.id);
        else if (x.current !== (told.has(x.id) ? told.get(x.id) : before.get(x.id))) now[x.id] = x.current;
      }
      if (!Object.keys(now).length) return now;
      for (const [id, value] of Object.entries(now)) {
        told.set(id, value);
        refused.delete(id);
        if (a.want?.config && id in a.want.config) a.want.config[id] = value; // 도는 중에 다른 설정을 고치며 함께 온 앞의 모드로 되돌리지 않게
      }
      tell?.(now);
      for (const [id, value] of Object.entries(now)) last.set(id, stored ? kept(id) : value);
      return now;
    },
    /** 차례 끝에 부른 쪽이 적을 것: 아직 알리지 못한 것(tell 이 없으면 알린 것 모두)과, 거절된 것의 실제 값. sure: 끝나고 다시 넣어 본 것까지 답을 들었음 */
    left(sure) {
      const out = this.note();
      for (const [id, value] of tell ? [] : told) if (!held.has(id)) out[id] = value;
      for (const x of sure && open && !a.dead ? modes() : []) {
        const v = refused.get(x.id);
        if (v !== undefined && v === kept(x.id) && v !== x.current && !a.unsure(x.id).length && a.width(x, x.current) <= a.width(x, v)) out[x.id] = x.current;
      }
      return out;
    },
  };
}

/** 범위(홈 세션 키)마다 에이전트 프로세스를 들고 있는 곳 */
const APPROVALS = ['', 'acceptEdits', 'bypassPermissions']; // 좁은 것부터(ACP_MODES)
const narrowerApproval = (turn, now) => (APPROVALS.includes(now) && APPROVALS.indexOf(now) < APPROVALS.indexOf(turn) ? now : turn);
/** 두 차례의 승인 규칙({ approval, unclear, yolo, noRemember, foreign }) 가운데 좁은 쪽(순수 함수). 하나가 null 이면 다른 하나. unclear: 묻는지 알 수 없는 에이전트 설정을 허락함, yolo: 묻지 않는 설정까지 허락함. foreign: 다른 사람의 글(members)이 바깥 글(external)보다 셈 */
export function narrowerRules(a, b) {
  if (!a || !b) return a || b;
  return { approval: narrowerApproval(a.approval, b.approval), unclear: a.unclear && b.unclear, yolo: a.yolo && b.yolo, noRemember: a.noRemember || b.noRemember, foreign: strongerKind(a.foreign, b.foreign) };
}

/** 이 규칙(now)이 그 프로세스의 규칙(had)보다 넓은 데가 있는지(순수 함수) */
const widens = (had, now) => Object.entries(narrowerRules(had, now)).some(([k, v]) => (v || '') !== (now[k] || ''));

export class AcpPool {
  /** onSettings(agent, settings, scope): 세션을 열거나 설정이 바뀌면 받은 목록을 알립니다(플랫폼별 마지막 목록을 기억해 두는 데 씀). */
  /** knownIds(agent): 그 에이전트에서 전에 받은 설정 id(Set, 모델 설정은 'model' 도 넣음). 모르면 null. 방금 연 세션에서 기다릴 것을 정합니다. */
  /** allowRisky(agent, id, value): 승인을 건너뛰게 하는 설정 값을 사람이 확인했는지(메인 프로세스의 확인 기록). 없으면 그런 값은 쓰지 않아요. */
  /** testIsolation (dev-only flow simulator hook, simHooks.mjs ROOM_TEST_AI_ISOLATE): before spawning, mcpCheck(agent) must find the agent's own
   *  MCP config files absent or empty (otherwise fail closed, never spawn); sessions get only the file's MCP servers (tool-less runs get none).
   *  null leaves everything unchanged. */
  /** sessionRules: 예약이 남은 세션의 승인 규칙을 두는 곳 { get(agent, 세션 번호), set(agent, 세션 번호, scope, 값|null) }. 이어 열면 예약이 되살아나므로 거기서 시작해요. get 이 { lost: true } 면 적어 둔 것을 잃어 알 수 없음. */
  constructor({ spawnAgent = spawnPlatform, clientInfo = { name: 'ohabout', title: BRAND_NAME, version: '1.0.0' }, idleMs = ACP_IDLE_MS, onSettings = null, knownIds = null, allowRisky = null, onAuth = null, onList = null, testIsolation = null, mcpCheck = (agent, cwd) => acpMcpProblems(agent, { cwd }), sessionRules = null, openMs = START_MS } = {}) {
    this.openMs = openMs; // 세션 열기(new·load·resume)를 기다리는 만큼
    this.sessionRules = sessionRules;
    this.costs = new CostMarks(); // 세션마다 앞 차례까지의 누적 비용
    this.prior = new Map(); // 세션 번호 → 닫았지만 아직 끝나지 않은 프로세스(대화를 마저 적는 중)
    this.testIsolation = testIsolation;
    this.mcpCheck = mcpCheck;
    this.onList = onList; // onList(agent, can): 띄운 에이전트가 이전 대화 목록(session/list)을 주는지
    this.onAuth = onAuth; // onAuth(agent, ok): 세션을 열었으면 ok=true, 로그인이 필요하다고 답했으면 false(화면의 [로그인] 표시)
    this.knownIds = knownIds;
    this.allowRisky = allowRisky;
    this.spawnAgent = spawnAgent;
    this.clientInfo = clientInfo;
    this.idleMs = idleMs;
    this.onSettings = onSettings;
    this.onOwnWork = null; // onOwnWork(scope): 차례가 끝난 세션에서 에이전트가 이어 일하기 시작함 → 받아 갈 일(run attach)을 세웠으면 true
    this.ownQuiet = { ...OWN_QUIET };
    this.busyRetryMs = BUSY_RETRY_MS;
    this.lateMs = LATE_MS;
    this.liveWriteMs = LIVE_WRITE_MS;
    this.settleMs = NARROW_MS;
    this.toolGraceMs = 1500; // noTools: pending 으로 시작한 도구에 권한 요청이 따라오는지 기다리는 시간
    this.wideKillMs = CANCEL_WAIT_MS; // watchWide 로 멈춘 뒤 이 안에 차례를 끝내지 않으면 그 세션 프로세스를 끝내요
    this.map = new Map(); // scope → { a: AcpAgent, timer }
    this.cut = new Map(); // scope → 설정을 좁히지 못해 세션을 닫으며 끊은 뒷일의 수(다음 말에 한 번 알림)
    this.toolsTold = new Map(); // 세션 → 마지막으로 실려 있던 앱의 MCP 이름(이 실행 동안만)
    this.skillsTold = new Map(); // 세션 → 알린 앱 스킬 글(이 실행 동안만)
    this.lastCommands = new Map(); // 에이전트 → 마지막에 받은 / 명령 목록(이 실행 동안만)
  }
  /** 그 범위의 세션이 알린 / 명령 목록. 열린 세션이 없으면 그 에이전트에서 마지막에 받은 목록(없으면 []). */
  commands(scope, agent) {
    const a = this.map.get(scope)?.a;
    return (a && !a.dead && a.commands) || this.lastCommands.get(agent) || [];
  }
  /** own: 이어 한 일을 받아 가지 못했을 때만 닫음(다른 차례가 이미 받아 갔으면 그대로). */
  close(scope, { own = false } = {}) {
    const e = this.map.get(scope);
    if (!e || (own && (!e.a.own || e.a.busy))) return;
    clearTimeout(e.timer);
    this.map.delete(scope);
    const { child, sessionId } = e.a;
    if (sessionId && child?.exitCode === null) {
      this.prior.set(sessionId, child);
      child.once?.('exit', () => { if (this.prior.get(sessionId) === child) this.prior.delete(sessionId); });
    }
    e.a.stop();
  }
  closeAll() { for (const k of [...this.map.keys()]) this.close(k); }
  /** 열려 있는 세션들: [범위, 에이전트, 답이 끝난 뒤에도 남은 일이 있는지, 그 수 { jobs, repeats }] */
  open() { return [...this.map].map(([k, e]) => [k, e.a.agent, !!(e.a.left || e.a.own), e.a.leftCount]); }
  /** 그 에이전트의 열린 세션을 모두 닫아요(연결을 끊을 때). */
  closeAgent(agent) { for (const [k, e] of [...this.map]) if (e.a.agent === agent) try { this.close(k); } catch (err) { appLog.warn('acp', '세션 하나를 닫지 못했어요', err); } } // hangul-ok: log line, not shown
  /** 그 범위에서 도는 보조 에이전트 하나만 멈춰요(에이전트가 그 세션의 cancel 을 알린 것만, 표준 subagents). → 보냈는지 */
  stopChild(scope, sessionId) {
    const a = this.map.get(scope)?.a;
    if (!a || a.dead || !a.route?.canStop?.(sessionId)) return false;
    a.peer?.notify('session/cancel', { sessionId: String(sessionId) });
    return true;
  }
  busy(scope) { return !!this.map.get(scope)?.a.busy; }
  /** 그 범위에 열려 있는 세션의 설정 목록(열린 세션이 없으면 null) */
  settings(scope) {
    const a = this.map.get(scope)?.a;
    return a && !a.dead && a.sessionId ? a.settings() : null;
  }
  /**
   * 열려 있는 세션에 고른 값을 바로 씁니다. 일하는 중이면 모드와 승인을 건너뛰는 값은 바로, 나머지는 그 차례가 끝나자마자 쓰고 null. 열린 세션이 없으면 null.
   * 쓰기는 세션마다 줄(a.chain)에 세워 차례를 지킵니다. 쓰는 사이에 보내기가 오면 "일하는 중"으로 실패하지 않고 그 쓰기를 기다립니다.
   */
  async apply(scope, wanted) {
    const a = this.map.get(scope)?.a;
    if (!a || a.dead) return null;
    a.book?.pick(wanted?.config);
    if (a.busy) {
      a.want = { ...a.want, ...wanted, config: { ...a.want?.config, ...wanted?.config } };
      if (a.over(a.want.config).length) a.stopWait?.abort(); // 넓힌 값의 답을 기다리느라 좁힌 값을 늦추지 않아요
      this.live(a);
      return null;
    }
    a.want = null;
    if (!a.sessionId) return null;
    if (a.over(wanted?.config).length) a.stopWait?.abort();
    return this.settle(scope, a, { ...wanted, config: wanted?.config || {} });
  }
  /** 도는 차례에 고쳐 고른 값 가운데 승인에 닿는 것만 바로 넣어요. → 쓴 것(못 넣었으면 없음) */
  live(a) {
    return a.queue(() => (a.fresh || !a.want ? [] : a.applyOptions({ config: a.guards(a.want.config) }, { signal: a.patience(this.liveWriteMs) }))) // 막 연 세션은 차례가 시작하며 넣어요(optionsNow)
      .catch((e) => appLog.warn('acp', '고른 값을 넣지 못했어요', e)); // hangul-ok: log line, not shown
  }
  /** 쉬는 세션에 고른 값을 넣어요. 묻는 값으로 좁혔는데 settleMs(내 글만의 뒷일이 남았으면 liveWriteMs) 안에 확인하지 못하면 이어 할 일이 넓은 채로 돌지 않게 세션을 닫아요(다음 말은 같은 세션을 이어 열어요). */
  async settle(key, a, want) {
    const done = await a.queue(() => a.holdAsk(a.guards(want.config), { signal: a.patience(!a.rules && a.left ? this.liveWriteMs : this.settleMs) }));
    if ((a.busy && !a.attached) || this.map.get(key)?.a !== a) return done; // 내 새 말은 제 설정을 스스로 넣어요
    if (a.over(want.config).length) {
      this.noteCut(key, a);
      this.close(key);
      return done;
    }
    return [...done, ...await a.queue(() => a.applyOptions(want, { signal: a.patience(START_MS) }))];
  }
  /** 설정을 좁히지 못해 닫을 세션의 뒷일을 세어 두고 다음 말에 알려요 */
  noteCut(key, a) {
    const n = a.tools.size + a.back.size;
    if (n) this.cut.set(key, n);
  }
  /** 규칙이 있을 때 만든 예약이 남았으면 그 규칙을 세션 번호로 적어 두고, 없으면 지워요(모르는 세션은 그대로 모르는 채로). 예약의 글은 적지 않아요. */
  keepRules(key, a) {
    const crons = [...a.crons].filter(([, x]) => x.held).map(([id, x]) => [id, x.ids]);
    const row = a.rules && crons.length ? { ...a.rules, crons } : null;
    const mark = JSON.stringify(row);
    if (mark === a.kept || !a.sessionId || (a.lost && !row)) return;
    a.kept = mark;
    try { this.sessionRules?.set(a.agent, a.sessionId, key, row); } catch (e) { appLog.warn('acp', '예약의 승인 규칙을 적지 못했어요', e); } // hangul-ok: log line, not shown
  }
  /**
   * 범위의 에이전트 프로세스·세션을 엽니다(이미 열려 있으면 그대로). → { a, restarted }
   * wider(a): 보낼 말이 그 프로세스의 승인 규칙보다 넓은지. 넓으면 닫고 같은 세션을 이어 열어요(reopens 일 때만, 아니면 좁은 채로 둠).
   * spare: 이어 열지 못할 때 새 세션에 넘길 글이 있는지. 없으면 스스로 다시 연 것(must)이 실패해도 새 세션으로 넘어가지 않아요.
   */
  async ensure(key, { agent, cwd, sessionId = '', signal = null, ask = null, isolation = null, procs = null, mcpServers = [], toolless = false, mine = false, folderMcp = [], wider = null, spare = false, must = false, tools = null }) {
    let e = this.map.get(key);
    // 앱의 도구가 바뀌었으면(추가·끄기·업데이트) 같은 세션을 다시 열어 실어요. 이어 열 수 없는 에이전트이거나 뒷일이 남았으면 다음에 열 때 실어요
    if (e && tools && e.a.toolSig !== tools.sig && !e.a.dead && (e.a.blank ? !e.a.busy : e.a.reopens)) { must = !e.a.blank; sessionId = must ? e.a.sessionId : ''; this.close(key); e = null; }
    // 승인한 폴더의 MCP 서버가 이 세션을 연 뒤에 늘었으면(목록 받기로 연 것도) 다시 열어요. 아직 말을 보내지 않은 세션이면 이어 갈 것이 없어요. 뒷일이 남았으면 다음에 열 때 실어요.
    if (e?.a.mine && folderMcp.some((n) => !e.a.folderMcp.includes(n)) && (e.a.blank ? !e.a.busy : e.a.reopens)) { must = !e.a.blank; sessionId = must ? e.a.sessionId : ''; this.close(key); e = null; }
    if (e && (e.a.dead || e.a.agent !== agent || (e.a.cwd !== cwd && !e.a.isolation) || !!e.a.isolation !== !!isolation || (sessionId && e.a.sessionId && e.a.sessionId !== sessionId))) { this.close(key); e = null; }
    if (e?.a.reopens && wider?.(e.a)) { must = true; sessionId = e.a.sessionId; this.close(key); e = null; }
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
    a.mine = mine && !isolation && !this.testIsolation;
    a.folderMcp = a.mine ? folderMcp : [];
    a.toolSig = tools?.sig || '';
    a.toolNames = (tools?.mcps || []).map((m) => m.name);
    let appServers = isolation ? [] : acpServers(tools);
    if (agent === 'cline' && appServers.length) {
      if (clineSettings(appServers, { env: childEnv() })) a.launchServers = appServers; else a.refused = appServers.map((s) => s.name);
      appServers = [];
    }
    a.toolsOn = appServers.length > 0;
    if (procs) a.procs = procs;
    a.prior = this.prior.get(sessionId);
    if (a.mine) a.save = () => this.keepRules(key, a);
    if (isolation) a.isolation = isolation; // 안전 실행(sandbox-exec·임시 홈)으로 띄움
    a.onLate = () => { if (a.busy && a.want && a.over(a.want.config).some((x) => !a.unsure(x.id).length)) this.live(a); }; // 늦게 온 앞 쓰기가 좁힌 값을 덮음
    a.onSettings = (list) => { try { this.onSettings?.(agent, list, key); } catch { /* 기억 실패는 넘김 */ } };
    a.onCommands = (list) => { this.lastCommands.set(agent, list); };
    a.onOwnWork = () => this.onOwnWork?.(key);
    a.onCost = (amount) => { if (a.sessionId) this.costs.note(a.sessionId, amount); }; // 올 때마다: 멈추거나 오류로 끝난 차례의 비용이 이어 연 다음 답에 얹히지 않게
    a.onActive = () => { if (!a.busy && this.map.get(key)?.a === a) this.idle(key); };
    if (ask) a.ask = ask; // 세션을 여는 응답 바로 뒤에 오는 권한 요청도 받게(미리 받기는 열기 전부터 거절로 답함)
    try { a.known = this.knownIds?.(agent) || null; } catch { a.known = null; }
    a.allowRisky = (id, value) => { try { return this.allowRisky?.(agent, id, value) === true; } catch { return false; } };
    a.busy = true;
    this.map.set(key, { a, timer: null });
    try {
      await a.start({ signal });
      this.lists(agent, a);
      a.opening = true;
      const opened = await a.open(sessionId, { signal, mcpServers, appServers, must: must && !spare, waitMs: this.openMs });
      a.turnCost = a.cost ?? this.costs.at(a.sessionId, a.blank);
      this.auth(agent, true);
      if (signal?.aborted) throw ownError(t('agents.stopped'), { code: 'stopped' });
      const kept = opened.resumed && a.mine ? this.sessionRules?.get(agent, a.sessionId) : null;
      if (kept?.lost) {
        a.lost = a.guess = true;
        a.rules = { approval: '', unclear: false, yolo: false, noRemember: true, foreign: '' };
      } else if (kept) {
        const { crons, ...rules } = kept;
        a.rules = { ...rules, unclear: rules.unclear ?? rules.yolo, yolo: rules.unclear !== undefined && rules.yolo }; // 칸이 하나이던 때의 yolo 는 알 수 없는 값이었을 수도 있어 그쪽으로 읽어요
        a.crons = new Map(crons.map(([, ids], i) => [`kept:${i}`, { ids, held: true }])); // 새 프로세스의 도구 번호와 겹치지 않게
        a.kept = JSON.stringify(kept);
      } else a.save?.(); // 새 대화에는 남은 예약이 없음
      return { a, restarted: !!sessionId && !opened.resumed, fresh: true };
    } catch (err) {
      // 앱의 도구를 받다가 꺼졌거나, 도구가 이어지기를 기다리느라 세션을 열지 못한 에이전트: 도구 없이 한 번 더(로그인·멈춤은 도구 때문이 아님)
      const fell = a.opening && appServers.length > 0 && !signal?.aborted && (err?.code === 'no_reply' || (a.dead && err?.code !== 'login'));
      this.close(key);
      if (fell) {
        const again = await this.ensure(key, { agent, cwd, sessionId, signal, ask, isolation, procs, mcpServers, toolless, mine, folderMcp, wider, spare, must, tools: { ...tools, mcps: [] } });
        again.a.refused = appServers.map((s) => s.name);
        return again;
      }
      throw this.explain(err, a, agent, signal);
    } finally {
      a.busy = false;
    }
  }
  /** 앱에 추가한 도구 가운데 이 에이전트에 실을 것. 에이전트가 스스로 싣는 같은 이름의 MCP 가 있으면 앱의 것을 빼요. only 'mcp': 서비스 봇(스킬은 싣지 않음) */
  async toolsFor(agent, cwd, only = '', signal = null) { return appTools({ cwd, own: this.ownTools(agent, cwd), only, signal }); }
  /** 그 에이전트가 스스로 싣는 MCP 의 이름 */
  ownTools(agent, cwd = '') { return hasTools() && !this.testIsolation ? acpOwn(agent, { cwd }) : {}; }
  /**
   * 보내기 전에 세션을 열어 고를 목록을 받습니다(화면의 "목록 받기"). 고른 값도 바로 씁니다. 열린 세션은 그대로 두고 쉬면 닫습니다.
   * 폴더에 적힌 MCP 서버는 여기서 싣지 않고, 말을 보낼 때 실어요(ensure 의 folderMcp).
   * → { sessionId, settings }
   */
  async prepare({ agent, cwd, sessionId = '', scope = '', model = '', config = {}, signal = null }) {
    const key = scope || `${agent}:${cwd}`;
    const { a } = await this.ensure(key, { agent, cwd, sessionId, signal, mine: true, tools: await this.toolsFor(agent, cwd, '', signal) });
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
      a.question = null;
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
   * model·config: 고른 세션 설정(보내기 전에 지금 세션과 다른 것만 바꿈), approval: ohabout 승인 방식(ACP_MODES 의 value),
   * approvalNow(): 지금 고른 승인 방식. 도는 중에 바꾸면 남은 요청부터 그대로 따릅니다(남의 글이 든 프로세스면 좁힌 것만). optionsNow(): 지금 고른 { model, config }. 부른 뒤 보내기 전에 바꾼 것까지 넣어요.
   * noRemember·foreign: 카드에 "계속 승인"을 두지 않음 · 이 차례에 든 남의 글 종류. 뒷일도 이 규칙을 따라요. bind: 내 말에 남의 지침·링크가 함께 듦(foreign 으로 적지는 않지만 규칙은 똑같이 좁힘).
   * onForeign(종류): 앞 차례의 뒷일이 이 차례에 섞여, 이 차례도 남의 글이 든 것으로 봐야 할 때.
   * attach: 보내지 않고, 차례가 끝난 뒤 에이전트가 이어 한 일(onOwnWork)을 받아 갑니다. 승인은 앞 차례의 규칙보다 넓어지지 않아요. 받을 것이 없으면 null.
   * hurry(): 내 말이 줄에서 기다리는지(이어 한 일을 일찍 끝낸 것으로 봄). onBackgroundParts: 차례가 끝난 뒤에 끝난 도구의 줄. onModes({ 설정: 값 }): 사람이 허용한 모드 바꾸기가 적용된 때. 답의 modes 는 이것으로 알리지 못한 것뿐이에요. configNow(): 부른 쪽에 지금 적힌 config(그사이 사람이 고른 모드를 덮지 않게).
   * → { text, texts, sessionId, parts, refs, usage, restarted, stopReason, title, commands, settings }
   */
  async run({ tools = false, skills = [], agent, cwd, prompt, fallbackPrompt = '', sessionId = '', scope = '', model = '', config = {}, approval = '', approvalNow = null, optionsNow = null, system = '', systemSent, safe = false, calm = false, guardWide = false, watchWide = false, once = false, isolation = null, noTools = false, toolWatch = false, toolGuard = false, answerFirst = false, mcp = null, images = [], askApproval, askUser = null, onElicit = null, onPart, onSession, signal, forceAsk = null, guardFree = false, attach = false, hurry = null, onBackgroundParts = null, onModes = null, configNow = null, procs = null, noRemember = false, foreign = '', bind = false, onForeign = null, folderMcp = [], memoryFile = '', web = false, onProgress = null }) {
    // isolation: 안전 실행({ readDirs }). 일회용(once)·safe 실행에만 받아요(이어 쓰는 내 대화 세션은 격리하지 않음).
    if (isolation && (!once || !safe)) throw friendly(t('agents.acp.safeOnceOnly'));
    // noTools: 도구 알림이 하나라도 오면 바로 끊음(AI에게 묻기). toolWatch: 끊지 않고 도구마다 권한 요청 없이 끝났는지를 모아 돌려줌(안전 실행 확인의 도구 시험). 둘 다 안전 실행 안에서만 받아요.
    // toolGuard: 읽기가 필요한 안전 실행(질문 조사·기준 문서·요약 등 남의 글)용. 권한 요청 없이 돈 도구가 웹을 다루거나 읽기가 아니면 바로 끊고 autoRan 으로 알려요
    //   (묻고 도는 도구는 승인 정책 acpAutoAnswer 가 맡아요). 안전 실행 확인 ③ 도구 시험과 같은 기준(생각과 웹이 아닌 읽기만 봐줌)이에요.
    if ((noTools || toolWatch || toolGuard) && !isolation) throw friendly(t('agents.acp.toolWatchSafeOnly'));
    // mcp: 묻기의 ohabout 도구 연결 { servers, names, claim(name) }. 도구 감시(noTools) 안전 실행에서만 받아요.
    // session/new 에 servers 를 넣고, ohabout 도구(names)는 묻지 않고 허용해 돌리고, 그 밖의 도구는 noTools 규칙대로 끊어요.
    if (mcp && !(noTools && isolation)) throw friendly(t('agents.acp.toolWatchSafeOnly'));
    // web: 웹 찾기·읽기 도구(acpWeb.mjs)만 묻지 않고 지나가게 해요. 도구를 지켜보는 안전 실행(noTools·toolGuard)에서만 받고, 그 밖의 도구는 그 규칙 그대로예요.
    // toolWatch(도구 시험)와 함께면 허락하지 않고, 실제 웹 실행과 같은 모드를 골라 도구마다 웹 도구였는지(webTool)만 적어요.
    // onProgress: 웹을 찾는 중임을 알려요(claude·codex 실행부와 같은 모양, sayProgress).
    if (web && !(isolation && (noTools || toolGuard || toolWatch))) throw friendly(t('agents.acp.toolWatchSafeOnly'));
    // once: 일회용(채널의 질문 조사·요약·심판 등). 이 차례만 쓰고 세션을 닫거나 지운 뒤 프로세스를 끝냅니다.
    // safe: 남의 글을 다루는 실행. 고른 모드 대신 에이전트가 주는 읽기 전용·계획 모드(없으면 기본 모드)로 맞춥니다(acpOptions 의 safeModeConfig).
    // systemSent: 이 세션에 지침을 이미 보냈는지(부른 쪽이 기록). 주지 않으면 새 세션일 때만 붙입니다.
    const key = once ? `once:${agent}:${randomUUID()}` : scope || `${agent}:${cwd}`;
    // calm: [묻고 실행](3a-2). 이 차례만 승인을 건너뛰게 하는 에이전트 설정을 묻는 값으로 바꿔요(calmRunPlan). 바꾸지 못하면 보내지 않아요.
    // guardWide: 확인 카드 없이 도는 남의 글이 든 차례(3a-2, 남의 지침·링크가 든 내 말도). 설정을 맞춘 뒤 세션의 지금 값이 묻지 않게 하면 보내지 않아요(code flow_gate).
    const o = { tools, skills, key, agent, cwd, prompt, fallbackPrompt, sessionId: once ? '' : sessionId, model, config, approval, approvalNow, optionsNow, system, systemSent, safe, calm, guardWide, watchWide, isolation, noTools, toolWatch, toolGuard, answerFirst, mcp, images, askApproval, askUser: once ? null : askUser, onElicit: once ? null : onElicit, onPart, onSession, signal, once, forceAsk, guardFree, attach, hurry, onBackgroundParts, onModes, configNow, noRemember, foreign, bind, onForeign, folderMcp, memoryFile: safe ? '' : memoryFile, web, onProgress, procs: once && !isolation ? procs : null, persist: !safe && !once };
    // reopen: 묻는 값으로 바뀐 것을 확인하지 못한 열린 세션. 아무것도 보내지 않았으니 닫고, 같은 세션을 한 번 다시 열어 보내요.
    try { return await this.turn(o).catch((e) => { if (!e?.reopen) throw e; return this.turn({ ...o, ...e.reopen }); }); } finally { if (once) await this.discard(key); }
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

  async turn({ tools = false, skills = [], key, agent, cwd, prompt, fallbackPrompt, sessionId, model, config, approval, approvalNow = null, optionsNow = null, system, systemSent, safe, calm = false, guardWide = false, watchWide = false, isolation = null, noTools = false, toolWatch = false, toolGuard = false, answerFirst = false, mcp = null, images, askApproval, askUser = null, onElicit = null, onPart, onSession, signal, once = false, persist = true, forceAsk = null, guardFree = false, attach = false, hurry = null, onBackgroundParts = null, onModes = null, configNow = null, procs = null, noRemember = false, foreign = '', bind = false, onForeign = null, folderMcp = [], must = false, memoryFile = '', web = false, onProgress = null }) {
    const repick = () => { if (optionsNow) ({ model = '', config = {} } = optionsNow()); };
    repick();
    const memory = memoryFileWrite(memoryFile); // 앱이 적으라고 시킨 기억 파일(memoryFile.mjs)
    let marked = foreign; // 이 차례에 든 것으로 알린 남의 글 종류
    if (attach) {
      const held = this.map.get(key)?.a;
      if (!held?.own || held.dead || held.busy || (sessionId && held.sessionId !== sessionId)) return null;
      if (held.rules) {
        ({ noRemember, foreign } = held.rules);
        ({ calm } = held);
        watchWide = calm && !!foreign;
        approval = narrowerApproval(held.rules.approval, approval);
      }
    }
    // 남의 글이 들었거나 [매번 묻기]인 차례면 그 프로세스의 규칙(a.rules)은 그때부터 좁아지기만 해요. 모두 내 글이면 지금 고른 방식이 남은 뒷일에도 바로 통해요.
    const tied = !!foreign || calm || watchWide || bind;
    const ASKS = { unclear: false, yolo: false };
    const mine = (x) => {
      const now = approvalNow?.();
      return { approval: !tied && !x.rules && APPROVALS.includes(now) ? now : narrowerApproval(approval, now), ...(calm || watchWide ? ASKS : x.skips()), noRemember, foreign };
    };
    const tie = (x) => { if (tied || x.rules) { x.guess &&= !tied; x.rules = narrowerRules(x.rules, mine(x)); x.save?.(); } };
    const wider = (x) => !!x.rules && !x.lost && widens(x.rules, { ...mine(x), ...(calm ? ASKS : x.skips(config)) }); // 지켜보는 차례(watchWide)도 묻지 않는 설정을 골랐으면 다시 열어 확인 카드를 거쳐요
    const mark = (kind) => { if (kind && kind !== marked) { marked = kind; onForeign?.(kind); } };
    // persist: 남의 글이 실리는 실행(safe)·일회용 실행의 도구 결과 이미지는 디스크에 보관하지 않아요(aiStore.mjs).
    const feed = liveFeed(onPart, { persist });
    const state = {};
    // tools: 앱에 추가한 도구를 실을지(true·'mcp'). 내가 시킨 대화·흐름 작업과 주인 방식 봇만 부른 쪽이 넘겨요
    const kit = tools && !attach && !isolation && !safe ? await this.toolsFor(agent, cwd, tools === 'mcp' ? 'mcp' : '', signal) : null;
    const { a, restarted, fresh } = attach ? { a: this.map.get(key).a, restarted: false, fresh: false } : await this.ensure(key, { agent, cwd, sessionId, signal, isolation, procs, mcpServers: mcp?.servers || [], toolless: noTools || toolWatch, mine: persist, folderMcp, wider, spare: !!fallbackPrompt, must, tools: kit });
    const halt = () => { if (signal?.aborted) { a.busy = false; this.idle(key); throw ownError(t('agents.stopped'), { code: 'stopped' }); } };
    halt();
    cwd = a.cwd; // 안전 실행은 세션 폴더가 격리의 빈 작업 폴더로 바뀔 수 있음(승인 판단도 그 폴더로)
    if (kit) a.toolReads = toolReads(kit);
    if (fresh && a.untrusted) feed.notice(t('main.tools.geminiTrust'), 'warn');
    else if (fresh && a.refused?.length) feed.notice(t('main.tools.agentRefused', { agent: platformName(agent), names: a.refused.join(', ') }), 'warn');
    if (restarted) feed.notice(t('agents.acp.restarted', { agent: platformName(agent) }), 'warn');
    if (this.cut.has(key)) feed.notice(t('agents.claude.restarted', { n: this.cut.get(key) }), 'warn');
    this.cut.delete(key);
    a.busy = true;
    // 다른 구성원의 지침이 들었거나 [묻고 실행]인 차례가 돈 프로세스는 닫을 때까지 기억 파일도 물어요: 뒷일의 요청이 어느 차례의 것인지 가를 수 없어요(정함 155)
    const noteAsks = () => { a.asksMemory ||= typeof memoryFile === 'function' && !memoryFile(); };
    noteAsks();
    a.attached = attach;
    a.want = null; // 이 차례가 지금 고른 값을 넣어요
    repick();
    clearTimeout(this.map.get(key)?.timer);
    if (restarted && typeof fallbackPrompt === 'function') {
      try { fallbackPrompt = await fallbackPrompt(); }
      catch (err) { a.busy = false; this.close(key); throw err; }
    }
    onSession?.(a.sessionId, false);
    // 고른 모델·모드 등을 이번 차례 전에 씁니다(다른 것만, 앞서 고른 즉시 쓰던 것이 있으면 그 뒤에). 에이전트가 거절하면 그대로 보내고 한 줄로 알립니다.
    // 남의 글을 다루는 실행(safe)은 모드 종류 설정을 넘기지 않고 읽기 전용·계획 모드로 맞춥니다.
    // safe 는 모든 설정의 지금 값을 다시 보고(safeRunPlan) 안전한 상태를 확정하지 못하면 보내지 않습니다.
    const wanted = safe ? { model, config: {} } : { model, config };
    // 알림에 쓰는 설정 이름은 한국어 사전으로(ai/acpKo.mjs). 사전에 없으면 에이전트가 준 이름이에요.
    const koName = (idOrName) => { const s = a.settings().find((x) => x.id === idOrName || x.name === idOrName); return s ? koSettingName(agent, s) : idOrName; };
    // 묻는 값을 골랐는데 에이전트가 넓은 채이거나 그런지 알 수 없으면 보내지 않아요. 열려 있던 세션이면 다시 열어 보고(run), 막 연 것이면 까닭을 말해요.
    const stuck = (list) => Object.assign(friendly(calmText(agent, list.map((x) => koName(x)))), fresh || attach ? {} : { reopen: { sessionId: a.sessionId, config: { ...config, ...a.want?.config }, must: !!(a.caps?.loadSession || a.caps?.sessionCapabilities?.resume) } });
    const within = (ms) => ({ signal: AbortSignal.any([signal, AbortSignal.timeout(ms)].filter(Boolean)) });
    // 고르지 않은 설정(화면에는 맨 위 값이 고른 것처럼 보임)은 에이전트가 묻지 않는다고 아는 때만 막아요. 묻는지 알 수 없는 값에 잠겨 있으면 받지 않은 것으로 알리고 보내요.
    // 고르지 않은 설정이 이 말에서 거절된 뒤 아무 설정도 바뀌지 않았으면 다시 묻지 않아요(거절이 느린 에이전트에서 말이 늦어짐). 모델 등이 바뀌면 이제 받아 줄 수 있어 다시 묻고,
    // 묻지 않는 값에 있거나 지금 값을 모르면 전처럼 다시 물어요.
    a.told.clear();
    const again = (config) => Object.fromEntries(Object.entries(config).filter(([id, value]) => { const x = a.settings().find((y) => y.id === id); const no = a.told.get(id); return !x || no?.value !== value || no.seen !== a.seen() || a.unsure(id).length || a.width(x, x.current) > 1; }));
    const repicked = new Set(); // 보내는 사이에 되돌려 고른 설정: 그 앞의 값이 거절된 것은 알리지 않아요
    const askSure = async (ms) => {
      const top = acpTopWanted(a.settings(), { ...wanted, config }).config; // config: 보내는 사이에 고른 값도 고른 것
      const asks = { ...config, ...top };
      const blocks = () => a.over(asks).filter((x) => top[x.id] === undefined || a.width(x, x.current) > 1);
      if (safe || attach || !a.over(asks).length) return [];
      const done = await a.holdAsk(a.guards({ ...config, ...again(top) }), within(blocks().length ? ms : this.settleMs));
      const left = signal?.aborted ? [] : blocks();
      // 답을 기다리는 사이에 지금 값까지 다시 넓게 골랐으면(묻기를 골랐다가 되돌림) 앞서 고른 값으로 막지 않고 새로 고른 값으로 다시 봐요.
      // 규칙이 허락하지 않거나 사람이 확인하지 않은 넓은 값이면 전처럼 막아요.
      const now = { ...config, ...a.want?.config };
      const back = (x) => now[x.id] !== undefined && now[x.id] !== asks[x.id] && a.width(x, x.current) <= Math.min(a.limit, a.width(x, now[x.id])) && (!riskyChoice(x, now[x.id], agent) || a.allowRisky(x.id, now[x.id]));
      if (left.length && left.every(back)) {
        config = now;
        for (const x of left) repicked.add(x.id);
        return [...done, ...await askSure(ms)];
      }
      if (left.length) throw stuck(left.map((x) => x.id));
      return [...done, ...a.over(asks).map((x) => ({ id: x.id, value: asks[x.id], ok: false }))];
    };
    let applied;
    let chatMode = false;
    try {
      applied = await a.queue(async () => {
        if (attach && !calm) return []; // 도는 일의 설정은 건드리지 않아요
        // safe: 방금 연 세션이면 전에 받은 목록의 설정이 다 올 때까지 잠깐 기다린 뒤에 봅니다(Kiro 는 응답 뒤 갱신 알림으로 설정을 다시 보냄).
        if (safe && a.fresh && a.known) {
          const known = [...a.known];
          await a.waitForSettings((list) => known.every((id) => (id === 'model' ? list.some(isModelSetting) : list.some((x) => x.id === id))), SETTLE_MS);
        }
        // 고르지 않은 모델·설정은 화면이 골라 보여 주는 값으로(acpTopWanted). 첫 쓰기 뒤에 보면 방금 연 세션의 목록도 받은 뒤예요.
        // 안전 실행은 모델만 채우고 에이전트 설정은 아래 safeRunPlan 이 정해요.
        const before = fresh ? [] : await askSure(this.liveWriteMs);
        if (!safe) wanted.config = config; // 묻는 값을 기다리는 사이에 고쳐 고른 것까지
        const first = attach ? [] : await a.applyOptions(wanted, { signal });
        const top = acpTopWanted(a.settings(), wanted, { withConfig: !safe });
        const done = attach ? [] : [...before, ...first, ...await a.applyOptions({ ...top, config: again(top.config) }, { signal }), ...await askSure(START_MS)];
        // 앞에서 묻기로 돈 프로세스를 그대로 쓰면 이 차례도 에이전트를 묻는 값으로 둬요(세션 설정은 하나라 뒷일도 함께 바뀜).
        if ((calm || a.calm) && !safe) {
          const plan = calmRunPlan(a.widest(), agent);
          if (plan.unsafe.length) throw friendly(calmText(agent, plan.unsafe.map(koName)));
          const more = Object.keys(plan.config).length ? await a.holdAsk(plan.config, within(START_MS)) : [];
          const left = calmRunPlan(a.widest(), agent);
          if (left.unsafe.length || Object.keys(left.config).length) throw stuck([...left.unsafe, ...Object.keys(left.config)]);
          tie(a);
          return [...done, ...more];
        }
        if (!safe) {
          // 확인 카드 없이 도는 남의 글 차례: ohabout 에 저장한 값이 아니라 세션의 지금 값을 다시 봐요(에이전트 자체 기본값이 yolo 등일 수 있음).
          const wide = a.widest().filter((s) => unclearChoice(s, s.current, agent));
          if (guardWide && wide.length) throw Object.assign(friendly(`${wideText(agent, wide.map((s) => koName(s.id)))}`), { code: 'flow_gate', acpWide: true, notSent: true }); // 아무것도 보내지 않음(부른 쪽이 카드로 이어 감)
          tie(a);
          return done;
        }
        // answerFirst: 답 형식이 정해진 안전 실행(기준 문서·할 일 제안·질문 조사·요약, 부른 쪽이 정함)은 답만 하는 모드를 먼저 골라요. 도구 감시는 지금처럼.
        const plan = safeRunPlan(a.settings(), { chatFirst: (noTools || toolWatch) && !web, answerFirst: answerFirst && !(noTools || toolWatch), web, agent });
        if (plan.unsafe.length) throw friendly(unsafeText(agent, plan.unsafe.map(koName)));
        const more = await a.applyOptions({ config: plan.config }, { signal });
        const left = unsafeLeft(a.settings(), plan.config, agent);
        if (left.length) throw friendly(unsafeText(agent, left.map(koName)));
        chatMode = (noTools || toolWatch) && a.settings().filter(isModeSetting).some((x) => /^chat$/i.test(String(x.current)) || /^chat$/i.test(String(x.options?.find((o) => o.value === x.current)?.name || '')));
        return [...done, ...more];
      });
      // 넣는 사이에 더 좁게 골랐으면(a.want) 그 값인 것을 본 뒤에 보내요
      while (!safe && !attach && !signal?.aborted && a.want && a.over(a.want.config).length) {
        const { want } = a;
        config = { ...config, ...want.config };
        applied.push(...await a.queue(() => askSure(this.liveWriteMs)));
        const left = a.want === want && !signal?.aborted ? a.over(want.config) : [];
        if (left.length) throw stuck(left.map((x) => x.id)); // 그대로면 되풀이하지 않고 까닭을 말해요
      }
    } catch (err) {
      if (err?.code === 'flow_gate') { a.busy = false; this.idle(key); throw err; } // 세션은 그대로 두고 [시작]의 확인 카드를 거치게
      if (err?.reopen) this.noteCut(key, a);
      if (safe || calm || err?.friendly) { a.busy = false; this.close(key); throw err?.friendly ? err : this.explain(err, a, agent, signal); }
      applied = [];
      tie(a);
    }
    halt();
    const unconfirmed = applied.filter((x) => x.error === 'unconfirmed');
    if (unconfirmed.length) feed.notice(t('agents.acp.unconfirmedSkipped', { names: unconfirmed.map((x) => koName(x.id)).join(', ') }), 'warn');
    const failed = applied.filter((x, i) => !x.ok && x.error !== 'unconfirmed' && !(repicked.has(x.id) && x.value !== config[x.id]) && !applied.slice(i + 1).some((y) => y.id === x.id)); // 다시 넣은 설정은 마지막 답으로
    if (failed.length) {
      const names = failed.map((x) => koName(x.id)).join(', ');
      feed.notice(t('agents.acp.settingsRejected', { agent: platformName(agent), names }), 'warn');
    }
    // 비용은 세션의 누적으로 와서 이 차례 앞까지의 값을 뺍니다. 받아 가는 이어 한 일(attach)은 이미 온 알림도 그 차례의 몫이라 앞 차례가 끝난 때의 값부터.
    const paid = attach ? a.turnCost : a.cost ?? this.costs.at(a.sessionId, a.blank);
    a.route = updateTranslator(feed, { cwd, state, stopping: () => stoppedBy(signal) }); // 시간 초과(timeout)는 멈춤이 아니라 실패
    // 도구 감시(noTools·toolWatch): think 가 아닌 도구 알림마다 종류·권한 요청 여부·돌았는지(ran)·끝남(done)·웹 주소를 다루는지(web)를 적어요.
    // noTools 는 첫 도구 알림에서 취소하고 프로세스를 끝내요. 다른 세션 번호로 오는 도구 알림(하위 세션)도 세고, 도구 번호가 빈 알림은 권한 요청과 이어 붙일 수 없어 알림마다 따로 세요.
    // 요청이 온 자식 세션의 번호(이 세션이면 ''). 도구 번호는 세션마다 따로 세므로 번호를 쓰는 곳은 모두 이것과 함께 봐요
    const kidOf = (params) => (!params?.sessionId || params.sessionId === a.sessionId ? '' : String(params.sessionId));
    // 도구 감시(아래 count)가 그 도구를 세는 번호: 다른 세션의 것은 앞에 other: 가 붙어요
    const seenId = (params) => { const id = String(params?.toolCall?.toolCallId || ''); return id && kidOf(params) ? `other:${id}` : id; };
    const askedIds = new Set();
    const toolSeen = new Map(); // 도구 번호 → { kind, done, ran, web, ohabout, claimed }
    // mcp: 도구 번호마다 받은 kind·title·name·locations 를 모아 ohabout 도구인지 가려요(acpMcp.mjs 의 ohaboutCalls).
    const ohabout = mcp ? ohaboutCalls(mcp.names) : null;
    // 끝난 ohabout 도구 하나를 세션 장부와 맞춰요. 장부에 없는 호출(서버에 닿지 않은 흉내 이름)이면 false.
    const inLedger = (name) => { try { return mcp.claim(name) === true; } catch { return false; } };
    // web: 이 차례의 웹 도구. told: 하는 중 표시를 이미 알린 도구 번호
    const webTools = web && !toolWatch ? webCalls() : null;
    const webSeen = web && toolWatch ? webCalls() : null;
    const told = new Set();
    // web: 'public'(다른 사람이 부른 실행) 이면 이 Mac·사내에서만 열리는 주소는 허락하지 않고, 묻지 않고 읽었으면 그 답을 버려요
    const inside = new Map(); // 주소 → Promise<boolean>
    const refused = new Set(); // 허락하지 않은 주소. 그 주소의 도구 알림은 읽은 것이 아니에요(Cursor 는 권한 요청과 알림의 번호가 달라 주소로 봐요)
    const seeUrls = (u) => { const urls = web === 'public' ? webUrls(u) : []; for (const x of urls) if (!inside.has(x)) inside.set(x, insideUrl(x)); return urls; };
    /** 허락하면 안 되는 주소들. 권한 요청에 주소가 없으면(Kiro) 그 번호의 앞선 알림에서, 그것도 없으면 이 차례에 본 (아직 거절하지 않은) 주소 모두에서 찾아요 */
    const insideAsk = async (call) => {
      if (web !== 'public') return [];
      const own = seeUrls({ ...(a.route?.known?.(call?.toolCallId, '') || {}), ...Object.fromEntries(Object.entries(call || {}).filter(([, v]) => v !== undefined && v !== null)) });
      const urls = own.length ? own : [...inside.keys()].filter((x) => !refused.has(x));
      const bad = await Promise.all(urls.map((x) => inside.get(x)));
      return urls.filter((_, i) => bad[i]);
    };
    const refusedIds = new Set();
    const onWeb = (id, what) => {
      if (what !== 'web' || told.has(id)) return;
      told.add(id);
      sayProgress(onProgress, 'agents.progress.webSearch', {}, 'tool');
    };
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
        if (webSeen) rec.webTool = webSeen.note(id, u) !== '';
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
        const what = webTools?.note(id, u);
        if (what) {
          if (grace.timer && grace.id === id) { clearTimeout(grace.timer); grace.timer = null; }
          onWeb(id, what);
          if (what === 'web') seeUrls(u);
          return;
        }
        if (refusedIds.has(id)) return; // 거절한 웹 도구가 닫히는 알림(거절당했다고 completed 로 닫는 곳도 있어요)
        if (noTools && !toolHit && rec.kind !== 'think') {
          // 권한 없이 돌고 있거나 끝난 것은 바로 끊고 묻지 않고 쓴 도구(autoRan)로 봐요.
          // 첫 알림이 pending 이면 권한 요청이 뒤따르는 정상 모양일 수 있어 짧게(toolGraceMs) 기다려요: 권한 요청이 오면 거절하고 끊고(autoRan 아님),
          // 그 사이 돌기 시작했거나 끝까지 요청이 없으면 autoRan 이에요.
          if (rec.ran) cutTools(rec.kind, true);
          else if (raw && askedIds.has(id)) cutTools(rec.kind, false);
          else if (!grace.timer) {
            grace.kind = rec.kind;
            grace.id = id;
            grace.timer = setTimeout(() => cutTools(grace.kind, true), this.toolGraceMs);
            grace.timer.unref?.();
          }
        } else if (noTools && !toolHit && grace.timer && rec.ran) cutTools(grace.kind, true);
        // toolGuard: 권한 요청 없이 돈(또는 끝난) 도구 가운데 생각·웹이 아닌 읽기 말고는 바로 끊어요. 묻고 허용받은 도구(askedIds)는 정책을 거친 것이라 두어요.
        if (toolGuard && !toolHit && rec.kind !== 'think' && (rec.ran || rec.done) && !(raw && askedIds.has(id)) && !(rec.kind === 'read' && !rec.web)) cutTools(rec.kind, true);
      };
      const isTool = (u) => u?.sessionUpdate === 'tool_call' || u?.sessionUpdate === 'tool_call_update';
      const watch = (u) => { inner(u); if (isTool(u)) count(u, ''); else if (told.size && isText(u)) sayProgress(onProgress, 'agents.progress.writing'); }; // 찾은 뒤 답을 쓰기 시작하면 웹을 찾는 중 표시를 거두게
      watch.foreign = (u) => { if (isTool(u)) count(u, 'other:'); };
      watch.known = inner.known;
      watch.partOf = inner.partOf;
      watch.kidAsking = inner.kidAsking;
      watch.deny = inner.deny;
      watch.denied = inner.denied;
      a.route = watch;
      a.watchAll = true;
    }
    // 에이전트가 바꾼 모드를 다음 차례에 되돌리지 않게: 사람이 모드 바꾸기를 허용했으면 끝난 뒤의 모드를 돌려줘 부른 쪽이 저장합니다(modes).
    // 차례가 끝나기를 기다리지 않고 바뀐 때 바로 알려요(onModes): 승인 방식 칩이 끝까지 앞의 모드로 남지 않게. 중간에 끊긴 차례도 마지막 모드까지 적혀요
    const book = modeBook(a, { config, stored: configNow, tell: onModes && ((now) => { try { onModes(now); } catch (e) { appLog.warn('ai', '바뀐 모드를 적어 두지 못했어요', e); } }) }); // hangul-ok: log line, not shown
    a.book = book;
    // 사람이 고른 뒤에 에이전트가 모드를 바꿈(허용한 바꾸기가 늦게 됨, 스스로 바꿈): 차례가 끝나기를 기다리지 않고 고른 값을 다시 넣어요.
    // 바뀐 알림이 고른 값의 답과 함께 올 수 있어, 쓰기가 끝나면 한 번 더 맞춰 봐요. 곧바로 다시 바꾸는 에이전트와 끝없이 주고받지 않게 한 차례에 세 번까지
    let redo = 0, fixing = false;
    const hold = async () => {
      const strayed = () => a.onSwitch === onSwitch && redo < 3 && a.settings().some((x) => isModeSetting(x) && a.want?.config?.[x.id] && a.want.config[x.id] !== x.current);
      if (fixing) return;
      fixing = true;
      while (strayed()) {
        const done = await this.live(a);
        if (!done?.length) break;
        redo += 1;
        if (done.some((x) => !x.ok)) break;
      }
      fixing = false;
    };
    const onSwitch = () => { book.note(); hold(); };
    a.onSwitch = onSwitch;
    let wideMid = []; // watchWide 로 멈춘 차례의 위험한 설정(아래 a.watch)
    let wideKill = null;
    let asking = 0; // 답을 기다리는 권한 요청 수
    // 지금 지킬 승인 규칙
    const rulesNow = () => {
      tie(a);
      const rules = a.rules || mine(a);
      mark(rules.foreign);
      return rules;
    };
    const answerAsk = async (params) => {
      // web: 웹 찾기·읽기의 권한 요청은 묻지 않고 한 번 허락으로 답해요. 한 번 허락이 없으면 넓은 허락을 대신 보내지 않고 그 호출만 거절해요.
      const webId = webTools ? seenId(params) : '';
      const what = webTools?.note(webId, params?.toolCall);
      if (what) {
        if (webId) askedIds.add(webId);
        if (signal?.aborted) return { outcome: { outcome: 'cancelled' } };
        const bad = await insideAsk(params?.toolCall);
        for (const x of bad) refused.add(x);
        const optionId = bad.length ? '' : allowOption(params?.options);
        if (optionId) { onWeb(webId, what); return { outcome: { outcome: 'selected', optionId } }; }
        webTools.refuse(webId);
        if (webId) refusedIds.add(webId);
        a.route?.deny?.(params?.toolCall?.toolCallId, params?.toolCall, '', 'app'); // 거절당하면 차례를 끝내는 에이전트(Grok)를 이어 가게
        return permissionOutcome('deny', params?.options || []);
      }
      // mcp: 이름으로 ohabout 서버의 도구임이 분명한 권한 요청만 묻지 않고 허용해요(보기·제안만 하는 도구). 유예 타이머로 끊지 않아요.
      // 그 밖의 권한 요청은 지금처럼 거절하고(아래) 이 차례를 끊어요. 그 호출의 뒤따르는 알림도 ohabout 도구로 보지 않아요.
      if (mcp) {
        const callId = seenId(params);
        if (ohabout.permit(callId, params?.toolCall)) {
          if (callId) askedIds.add(callId);
          const optionId = signal?.aborted ? '' : allowOption(params?.options);
          if (optionId) return { outcome: { outcome: 'selected', optionId } };
          if (signal?.aborted) return { outcome: { outcome: 'cancelled' } };
          ohabout.refuse(callId); // 한 번 허락이 없음: 넓은 허락을 대신 보내지 않고 그 호출만 거절해요
          return permissionOutcome('deny', params?.options || []);
        }
        ohabout.refuse(callId);
        if (noTools) cutTools(params?.toolCall?.kind || 'other', false);
      }
      // guess: 이 세션의 이름으로 왔지만 번호로 보아 보조 에이전트의 도구를 묻는 요청(도구 감시의 번호 seenId 는 온 그대로 세요)
      const from = kidOf(params), guess = from ? '' : a.route?.kidAsking?.(params?.toolCall) || '', kid = from || guess;
      if (params?.toolCall?.toolCallId) askedIds.add(seenId(params));
      if (noTools && grace.timer) cutTools(grace.kind, false); // 유예 안에 권한 요청이 옴: 거절하고 끊음(정상적으로 묻는 에이전트)
      if (signal?.aborted) return { outcome: { outcome: 'cancelled' } };
      // 도중 모드 바꾸기로 멈춘 차례(watchWide): 승인 방식과 상관없이 저절로 허용하지 않고 늘 취소로 답해요(멈춤을 따르지 않고 계속 도는 에이전트)
      if (wideMid.length) { a.route?.deny?.(params?.toolCall?.toolCallId, params?.toolCall, kid, 'app'); return { outcome: { outcome: 'cancelled' } }; }
      // 권한 요청의 toolCall 에 빠진 칸(kind·rawInput·locations)은 앞서 받은 도구 알림의 것으로 채웁니다(Kiro 는 이름만 보냄).
      const known = a.route?.known?.(params?.toolCall?.toolCallId, kid) || {};
      const given = Object.fromEntries(Object.entries(params?.toolCall || {}).filter(([, v]) => v !== undefined && v !== null));
      const full = { ...params, toolCall: { ...known, ...given, ...(known.kind && !given.kind ? { kind: known.kind } : {}) } };
      // 서비스 봇 '모든 권한'(forceAsk, serviceBots/execute.mjs): 저절로 답하기 전에 분명한 바깥 쓰기(병합·force push·메일 보내기 등)는 늘 주인에게 물어요.
      // 판정할 수 없는 명령·보호 파일(guardFree)은 그 승인 방식대로 답해요(2026-12-21 소유자 결정).
      let forced = null;
      const rules = rulesNow();
      if (forceAsk && full.toolCall?.kind !== 'switch_mode') { try { forced = forceAsk(String(full.toolCall?.title || ''), full.toolCall || {}); } catch { forced = { what: '', reason: '' }; } }
      // 승인 방식대로 저절로 답할 수 있으면 묻지 않습니다(비밀·보호 파일, 모드 바꾸기는 늘 물음. guardFree 면 보호 파일은 승인 방식대로).
      noteAsks();
      const judge = (call) => acpAutoAnswer(rules.approval, call, params?.options || [], { cwd, realCwd: realOf(cwd), guardFree, reads: a.toolReads, memory: a.asksMemory || planningNow(a.settings()) ? null : memory });
      let auto = forced ? null : judge(full.toolCall);
      const yes = (x) => (params?.options || []).some((o) => o.optionId === x?.optionId && String(o.kind || '').startsWith('allow'));
      if (guess && yes(auto)) auto = judge(given); // 짐작한 내용으로는 저절로 허용하지 않아요: 온 그대로 봐도 허용일 때만
      if (auto) {
        const picked = (params?.options || []).find((o) => o.optionId === auto.optionId);
        if (!String(picked?.kind || '').startsWith('allow')) a.route?.deny?.(params?.toolCall?.toolCallId, params?.toolCall, kid, 'app');
        return auto.cancel ? { outcome: { outcome: 'cancelled' } } : { outcome: { outcome: 'selected', optionId: auto.optionId } };
      }
      const why = forced ? [forced.what, forced.reason].filter(Boolean).join(' · ') : '';
      // "이 작업에서 똑같은 요청"을 고른 것: 카드에 보인 것이 모두 같을 때만 앱이 한 번 허락으로 답해요(플랫폼에 넓은 허락을 주지 않음).
      // 칸(parts)에는 요청 번호 말고 받은 값이 모두 들어 있어(파일의 자리도), 하나라도 다르면 다시 물어요.
      const shown = describePermission(agent, full, cwd);
      const same = JSON.stringify([full.toolCall?.kind || '', shown.tool, shown.parts]);
      const again = !forced && !guess && !rules.noRemember && full.toolCall?.kind !== 'switch_mode' && a.sameOk?.has(same) ? permissionOutcome('once', params?.options || []) : null;
      if (again && (params?.options || []).some((o) => o.optionId === again.outcome.optionId && o.kind === 'allow_once')) return again;
      // call: 대화에서 그 도구의 줄과 한 줄로(lib/askRows.js). 도구 알림이 뒤에 오는 에이전트도 있어, 아직 모르면 이 대화의 번호 그대로예요
      const id = String(params?.toolCall?.toolCallId || ''), call = a.route?.partOf?.(id, kid) || (kid ? '' : id);
      const answer = await askApproval?.({ ...shown, ...(call ? { call } : {}), ...(full.toolCall?.kind === 'switch_mode' ? { refine: true, planText: planOf(full.toolCall) } : {}), ...(rules.noRemember || guess ? { noRemember: true } : {}), ...(forced ? { forced: true, noRemember: true, rule: undefined, ...(why ? { reason: why } : {}) } : {}), signal,
        undoFor: (x) => (x === 'room' ? () => { a.sameOk?.delete(same); } : null) }).catch(() => 'deny');
      if (answer === 'room') (a.sameOk ||= new Set()).add(same);
      const res = permissionOutcome(signal?.aborted ? 'cancel' : (answer || 'deny'), params?.options || []);
      const picked = (params?.options || []).find((o) => o.optionId === res.outcome.optionId);
      // 사람이 멈춰 답하지 못한 것(cancel)은 거절이 아니라 멈춤이에요(뒤따르는 failed·cancelled 를 stopping 이 멈춤으로 셈).
      if (signal?.aborted) return res;
      if (!String(picked?.kind || '').startsWith('allow')) a.route?.deny?.(params?.toolCall?.toolCallId, params?.toolCall, kid);
      else {
        if (full.toolCall?.kind === 'switch_mode') { book.allow(); a.onSwitch?.(); } // 사람이 모드 바꾸기(계획 끝내기 등)를 허용함
        if (a.lost) { a.lost = false; a.save(); } // 사람이 보고 승인했으니 다음 말부터 고른 방식대로. 거절한 것은 풀지 않아요(되풀이되면 묻지 않고 돌아요)
      }
      return res;
    };
    // 권한에 outcome 'cancelled' 로 답하면(사람이 멈춤·거절 선택지 없음·watchWide 등) ACP 는 클라이언트가 차례를 취소한 것으로 읽어요.
    // 그래서 우리가 멈춘 것으로 세요(weCancelled): 그 뒤의 stopReason 'cancelled' 는 이어 가지 않고 "멈췄어요"로 끝내요.
    a.ask = async (params) => {
      asking++;
      const res = await answerAsk(params).finally(() => { asking--; });
      if (res?.outcome?.outcome === 'cancelled') weCancelled = true;
      return res;
    };
    // 사람의 답을 기다리는 물음들: 사람이 멈추거나, 에이전트가 거두거나(gone·그 도구가 끝남), 차례가 끝나면 카드를 닫아요(답할 곳이 없는 카드가 남지 않게).
    const asks = new Set();
    const waitAnswer = async (callId, gone, ask) => {
      const entry = { callId: String(callId || ''), stop: new AbortController() };
      asks.add(entry);
      const until = AbortSignal.any([signal, gone, entry.stop.signal].filter(Boolean));
      const closed = new Promise((resolve) => { until.addEventListener('abort', () => resolve(null), { once: true }); });
      try { return until.aborted ? null : await Promise.race([ask(until), closed]); } catch { return null; } finally { asks.delete(entry); }
    };
    // 질문은 이 세션의 것만 받아요: 보조 에이전트(자식 세션)의 같은 번호가 끝난 것으로 닫지 않아요
    a.askEnded = (callId, from = '') => { if (!from || from === a.sessionId) for (const x of asks) if (x.callId === callId) x.stop.abort(); };
    // 질문: Claude·Codex 와 같은 질문 카드로 물어요(Mac·폰 어디서나 답함).
    a.question = async (ask, gone) => {
      if (safe || !askUser || !ask.questions.length || signal?.aborted || wideMid.length) return ask.reply(null, { stopped: !!signal?.aborted }).result;
      const card = feed.question(`ask:${randomUUID()}`, { title: ask.title, questions: ask.questions });
      const said = await waitAnswer(ask.callId, gone, (until) => askUser(ask.questions, until));
      const { result, answers } = ask.reply(signal?.aborted ? null : said, { stopped: !!signal?.aborted });
      if (card) feed.toolDone(card, { status: signal?.aborted ? 'stopped' : answers ? 'done' : 'denied', answers });
      return result;
    };
    // 입력 요청(폼): 화면의 작은 폼으로 묻고(내 대화에서만, 남의 글을 다루는 실행은 묻지 않음), 대화에는 질문 카드로 남깁니다.
    // 주소를 여는 요청은 그 주소를 보이고 묻고, 그릴 수 없는 요청은 거절하면서 대화에 알립니다(elicitWith).
    a.elicit = async (params, gone) => {
      const ask = !safe && askUser ? askOf('elicitation/create', params) : null;
      if (ask?.questions.length) return a.question(ask, gone);
      if (safe || !onElicit || signal?.aborted || wideMid.length) return { action: 'decline' };
      const request = { serverName: platformName(agent), message: params?.message || '', mode: params?.mode || 'form' };
      const { fields } = elicitAsk(params) || {};
      if (!fields) {
        const r = await waitAnswer(params?.toolCallId, gone, (until) => elicitWith(onElicit, { ...request, url: params?.url, requestedSchema: params?.requestedSchema }, { signal: until }, feed));
        return { action: r?.action === 'accept' ? 'accept' : signal?.aborted ? 'cancel' : 'decline' };
      }
      const card = feed.question(`elicit:${randomUUID()}`, { title: params.message || '', questions: elicitQuestions(fields, params.message) });
      const r = await waitAnswer(params.toolCallId, gone, (until) => onElicit({ ...request, requestedSchema: params.requestedSchema }, { signal: until }));
      const ok = r?.action === 'accept';
      if (card) feed.toolDone(card, { status: signal?.aborted ? 'stopped' : ok ? 'done' : 'denied', answers: ok ? elicitAnswers(fields, r.content, params.message) : null });
      return ok ? { action: 'accept', content: r.content || {} } : { action: signal?.aborted ? 'cancel' : 'decline' };
    };
    // ACP 에는 지침(system) 자리가 없어 첫 말 앞에 붙입니다. 이어 가거나 옮겨 온 세션은 부른 쪽이 보냈는지 알려 줍니다(systemSent).
    const needSystem = !attach && !!system && (systemSent === undefined ? a.blank : !systemSent);
    const asked = String((restarted && fallbackPrompt) || prompt || '');
    // 앱의 스킬: 쓸 수 있는 것의 이름과 자리를 세션에 한 번(바뀌면 다시) 알리고, 내가 "/이름"으로 부른 것은 본문을 함께 보내요.
    // 에이전트 자신의 명령("/이름")은 글 맨 앞이어야 해 앞에 붙이지 않고 다음 말에 알려요
    const bodies = kit ? acpSkillBodies(kit, skills) : '';
    let listed = '', news = '';
    const onSent = []; // 말이 정말로 나갈 때 적어요(그 전에 멈추면 다음 말에 다시 알림)
    if (bodies || !/^\s*\//.test(asked)) { // 이 세션에 실려 있던 것과 달라졌으면 한 번. 실제로 실린 것만 말해요
      const now = a.untrusted ? [] : (a.toolNames || []).filter((n) => !a.refused?.includes(n)), had = this.toolsTold.get(a.sessionId);
      if (had) news = acpToolNews(had, now);
      onSent.push(() => this.toolsTold.set(a.sessionId, now));
    }
    if (kit && (bodies || !/^\s*\//.test(asked))) {
      const text = acpSkillText(kit), had = this.skillsTold.get(a.sessionId) || '';
      if (text !== had) { listed = text || NO_SKILLS; onSent.push(() => this.skillsTold.set(a.sessionId, text)); }
    }
    const lead = [needSystem ? `${system}\n\n---` : '', listed && `${listed}\n\n---`, news && `${news}\n\n---`, bodies].filter(Boolean).map((x) => `${x}\n\n`).join('');
    a.blank = false;
    // 이어 가던 세션을 잃고 새로 시작했으면 바뀐 것만 담은 말 대신 완성된 말(fallbackPrompt)을 보냅니다.
    const prompts = [{ type: 'text', text: `${lead}${asked}` }];
    if (images?.length && a.caps?.promptCapabilities?.image) prompts.push(...imageBlocks(images));
    let stopReason = '';
    const onAbort = () => { weCancelled = true; a.peer?.notify('session/cancel', { sessionId: a.sessionId }); };
    // watchWide(3a-2): [묻지 않고 실행] 없이 도는 남의 글 흐름 차례. 도는 중에 에이전트가 묻지 않게 하는 값(yolo·Autopilot 등, 표로 판단)으로 바뀌었다고 알리면
    // 그 차례를 멈추고 flow_gate 로 끝내요(실패로 세지 않음, 다음 [시작]이 카드를 띄움). 플랫폼 이름으로 가르지 않아요.
    // 멈춤을 따르지 않고 계속 돌면 몇 초 뒤 그 세션 프로세스를 끝내요(알리기 전에 한 일은 되돌리지 못함: docs/ACP.md).
    a.watch = watchWide ? () => {
      if (wideMid.length) return;
      const now = a.settings().filter((x) => unclearChoice(x, x.current, agent));
      if (!now.length) return;
      wideMid = now;
      weCancelled = true;
      a.peer?.notify('session/cancel', { sessionId: a.sessionId });
      wideKill = setTimeout(() => this.close(key), this.wideKillMs);
      wideKill.unref?.();
    } : null;
    let denied = []; // 이 차례에 거절한 도구 이름(agent_cancelled 글에)
    let from = 0; // 답 글을 찾기 시작할 조각 자리(이어 가기를 보냈으면 그 뒤에 온 조각만 답)
    // attach: 이어 한 일의 끝. 에이전트가 끝을 알리거나(CodeBuddy session_end, Kimi 는 끝에 사용량) 조용해지면 끝낸 것으로 봐요. 답을 기다리는 동안은 세지 않아요.
    const own = { at: Date.now(), soon: false, said: false, over: false };
    if (persist) {
      const inner = a.route;
      a.route = Object.assign((u) => {
        inner(u);
        const kind = u?.sessionUpdate;
        if (kind === 'session_end') own.over = true;
        else if (kind === 'usage_update') own.soon = true;
        else if (kind === 'plan' || kind === 'tool_call_update' || startsOwnWork(u)) { own.at = Date.now(); own.soon = false; own.said = kind === 'agent_message_chunk'; }
      }, inner);
    }
    const ownEnd = () => new Promise((resolve, reject) => {
      const look = setInterval(() => {
        if (signal?.aborted || a.dead) { clearInterval(look); reject(a.peer.closeError || ownError(t('agents.stopped'), { code: 'stopped' })); return; }
        if (asking || asks.size) { own.at = Date.now(); return; }
        const { still, said = still, running, soon } = this.ownQuiet;
        const quiet = hurry?.() ? soon : [...a.calls.values()].some((c) => STATUS[c.status] === 'running') ? running : own.soon ? soon : own.said ? said : still;
        if (own.over || Date.now() - own.at >= quiet) { clearInterval(look); resolve(); }
      }, Math.min(250, this.ownQuiet.soon / 4));
    });
    // 내 말을 보낼 때 에이전트가 이어 하는 중이면 그 글이 멎은 뒤에 보내요. 아직 받지 않으면(Kimi) 되풀이해요. 그동안 온 것은 이 차례에 보이되 답으로 세지 않아요.
    const settleOwn = async () => {
      do await new Promise((resolve) => { setTimeout(resolve, this.busyRetryMs); }); while (!signal?.aborted && !a.dead && Date.now() - own.at < this.busyRetryMs);
      if (signal?.aborted) throw ownError(t('agents.stopped'), { code: 'stopped' });
      feed.part();
      from = feed.parts().length;
    };
    const early = a.takeOwn();
    if (early || a.left) mark(a.rules?.foreign); // 받아 간 글이나 남은 뒷일의 글이 이 답에 들어가요
    const send = async (blocks, wait = false) => {
      for (;; wait = true) {
        if (wait) await settleOwn();
        onSession?.(a.sessionId); // 이제 정말 보내요(앞의 것은 세션 번호만 알림)
        for (const f of onSent.splice(0)) f();
        try { return await a.peer.request('session/prompt', { sessionId: a.sessionId, prompt: blocks }); } catch (e) { if (!isAgentBusy(e) || signal?.aborted) throw e; }
      }
    };
    if (attach) a.watch?.();
    signal?.addEventListener?.('abort', onAbort, { once: true });
    // 사람이 멈춘 뒤 에이전트가 차례를 끝내지 않으면 CANCEL_WAIT_MS 뒤 멈춤으로 끝내요. 듣는 함수는 한 번만 붙이고 finally 에서 떼요.
    let stopLate = null;
    const late = signal ? new Promise((res, rej) => {
      stopLate = () => setTimeout(() => rej(ownError(t('agents.stopped'), { code: 'stopped' })), CANCEL_WAIT_MS).unref?.();
      signal.addEventListener('abort', stopLate, { once: true });
    }) : null;
    late?.catch(() => {});
    let settling = null; // 도는 중에 고른 값을 차례가 끝나고 넣는 중
    let ended = 'failed'; // 남은 보조 에이전트를 무엇으로 닫을지: 연결이 끊기거나 오류·시간 초과면 실패, 제대로 끝났을 때만 끝남
    try {
      // 거절 뒤 에이전트가 스스로 cancelled 로 끝낸 차례(예: Grok 은 reject_once 를 "끊고 다음 지시를 기다림"으로 받음)는
      // 일회용·안전 실행이면 같은 세션에 이어 가기 말을 한 번만 보내요. 거절은 그대로이고(새 승인 없음) 지침은 다시 붙이지 않아요.
      // 우리가 멈췄거나(weCancelled·사람이 멈춤) 내 대화(persist: 사람이 거절한 뒤 저절로 계속 시키지 않음)면 보내지 않아요.
      if (attach) await ownEnd();
      else for (let blocks = prompts, more = false; ; more = true) {
        const turn = send(blocks, !!early && !more);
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
      ended = signal?.aborted ? 'failed' : stopReason === 'cancelled' ? 'stopped' : 'completed';
    } catch (err) {
      if (toolHit) { ended = 'stopped'; this.close(key); throw toolStop(); }
      if (signal?.aborted) { this.close(key); throw ownError(t('agents.stopped'), { code: 'stopped' }); }
      this.close(key);
      if (wideMid.length) throw Object.assign(friendly(wideText(agent, wideMid.map((x) => koName(x.id)))), { code: 'flow_gate', acpWide: true });
      throw this.explain(err, a, agent, signal);
    } finally {
      if (asks.size) { // 답을 받지 않고 끝낸 차례: 떠 있는 카드를 닫고, 대화의 질문 칸도 답하지 않음으로 끝낸 뒤 이어 가요
        for (const x of asks) x.stop.abort();
        await new Promise((resolve) => { setImmediate(resolve); });
      }
      a.route?.settle?.(ended);
      clearTimeout(wideKill);
      clearTimeout(grace.timer); // 유예 타이머는 차례가 끝나면 더 돌지 않게(유예 중에 끝났는지는 timer 값으로 아래에서 봐요)
      signal?.removeEventListener?.('abort', onAbort);
      if (stopLate) signal.removeEventListener('abort', stopLate);
      a.watch = null;
      const { route } = a;
      if (persist && !a.dead) {
        tie(a);
        a.endCalls({ said: early ? JSON.stringify(feed.parts()) : null, stopped: !!signal?.aborted });
      }
      a.after = persist && !a.dead ? {
        from: signal?.aborted || weCancelled ? Date.now() + CANCEL_WAIT_MS : 0,
        route,
        late: (u) => {
          const id = String(u.toolCallId || '');
          if (!route?.known(id)) return false;
          route(u);
          if (!signal?.aborted && STATUS[u.status] && STATUS[u.status] !== 'running') onBackgroundParts?.(feed.parts().filter((p) => p.id === id || p.parent === id));
          return true;
        },
      } : null;
      a.route = null;
      a.onSwitch = null;
      a.watchAll = false;
      a.ask = null;
      a.elicit = null;
      a.question = null;
      a.askEnded = null;
      a.busy = false;
      const { want } = a;
      a.want = null;
      if (want && !a.dead) settling = this.settle(key, a, want).then(() => true).catch((e) => appLog.warn('acp', '고른 값을 넣지 못했어요', e)); // hangul-ok: log line, not shown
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
    if (!toolHit && inside.size && (await Promise.all([...inside].map(async ([x, bad]) => await bad && !refused.has(x)))).includes(true)) toolHit = { kind: 'fetch', autoRan: false };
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
    if (persist && !attach && this.lateMs && a.after) {
      // 응답보다 늦게 도착한 글 조각은 이 답에 붙여요. 다른 것(도구·승인 요청 등)이 오면 그때부터 이어 한 일이에요.
      let until = Date.now() + this.lateMs;
      const max = Date.now() + this.lateMs * 4;
      const { after } = a;
      after.more = (u) => { if (!isText(u)) return false; until = Date.now() + this.lateMs; after.route(u); return true; };
      while (Date.now() < Math.min(until, max) && !a.dead && !a.own && a.after === after && !signal?.aborted) await new Promise((resolve) => { setTimeout(resolve, 20); });
      after.more = null;
      if (signal?.aborted) { // 이어 한 일의 [중지]와 같게: 멈추라고 알리고, 그 말을 받을 틈을 준 뒤 세션을 닫아요
        a.after = null;
        onAbort();
        await new Promise((resolve) => { setTimeout(resolve, 200); });
        this.close(key);
        throw ownError(t('agents.stopped'), { code: 'stopped' });
      }
    }
    feed.part();
    if (stopReason === 'max_tokens') feed.notice(t('agents.acp.maxTokens'), 'warn');
    if (stopReason === 'max_turn_requests') feed.notice(t('agents.acp.maxTurnRequests'), 'warn');
    if (stopReason === 'refusal') feed.notice(t('agents.acp.refusal', { agent: platformName(agent) }), 'warn');
    const parts = feed.parts();
    if (attach && !parts.some((p) => (p.kind === 'text' ? p.text.trim() : p.kind !== 'thinking'))) return null;
    // 답 글은 마지막 본 글 하나입니다(중간 설명 글은 조각에 남음). texts 에 중간 글을 넣으면 화면이 답에 한 번 더 붙입니다(Claude 실행부와 같게).
    let last = -1;
    for (let i = parts.length - 1; i >= from; i--) if (parts[i].kind === 'text' && !parts[i].parent) { last = i; break; }
    const text = last >= 0 ? parts[last].text : '';
    const settings = a.settings();
    // 도는 중에 거절된 모드는 방금 다시 넣어 본 답까지 듣고 적어요(쉬는 때에는 받아 주는 에이전트가 있음)
    const sure = !book.turnedDown || !settling || await Promise.race([settling, new Promise((resolve) => { setTimeout(resolve, this.settleMs, false).unref?.(); })]) === true;
    const modes = book.left(sure);
    let used = state.usage || null;
    a.turnCost = used?.cost ?? a.cost ?? paid;
    this.costs.note(a.sessionId, a.turnCost ?? -1);
    if (used?.cost) { const { cost, ...rest } = used; const mine = CostMarks.spent(paid, cost); used = { ...rest, ...(mine > 0 ? { cost: mine } : {}) }; }
    return { text, texts: text ? [text] : [], sessionId: a.sessionId, wide: a.widest().some((s) => unclearChoice(s, s.current, agent)), parts, refs: feed.refs(), usage: used, restarted, stopReason, title: state.title || '', commands: state.commands || [], settings, systemSent: needSystem || !!systemSent, ...(Object.keys(modes).length ? { modes } : {}), ...(toolWatch ? { toolRuns: [...toolSeen.entries()].map(([id, t]) => ({ kind: t.kind, asked: askedIds.has(id), done: t.done, ran: t.ran, web: t.web, ...(web ? { webTool: t.webTool === true } : {}) })), chatMode } : {}) };
  }

  lists(agent, a) {
    const can = !!a.caps?.sessionCapabilities?.list;
    try { this.onList?.(agent, can); } catch { /* 기억 실패는 넘김 */ }
    return can;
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
      if (!this.lists(agent, a)) return { supported: false, sessions: [] };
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
      throw this.explain(err, a, agent, signal, 'agents.acp.historyFailed');
    } finally {
      a.route = null;
      a.stop();
    }
  }

  /** 로그인 상태를 알립니다(바뀐 때만 부른 쪽이 화면을 다시 그림). */
  auth(agent, ok) { try { this.onAuth?.(agent, ok); } catch { /* 알림 실패는 넘김 */ } }
  explain(err, a, agent, signal, plain = '') {
    const out = this.explainOnly(err, a, agent, signal, plain);
    if (out?.code === 'login') this.auth(agent, false);
    return out;
  }
  // 꺼졌거나 할 말이 정해진 실패(plain: 사전 열쇠)는 한 줄로만 말하고, 멈춘 자리(스택)는 이 Mac 의 기록에만 적어요.
  explainOnly(err, a, agent, signal, plain = '') {
    if (signal?.aborted) return ownError(t('agents.stopped'), { code: 'stopped' });
    if (err?.friendly) return err;
    if (isAuthRequired(err)) return friendly(loginHint(agent), 'login');
    const left = String(a?.stderr || '').trim().split('\n').filter((l) => l.trim());
    const tail = left.filter((l) => !INNER_LINE.test(l)).slice(-3).join(' / ');
    if (/auth|login|sign.?in|unauthori[sz]ed|credential/i.test(tail)) return friendly(loginHint(agent), 'login');
    const why = String(err?.message || err || '').replace(/\s+/g, ' ').slice(0, 300);
    if (err?.quit || plain) {
      const last = new Error(tail.split(' / ').at(-1)); // 꺼지기 전에 마지막으로 남긴 줄이 한도·모델·네트워크면 그 까닭이 먼저예요
      const known = last.message ? aiErrorL10n(last, agent) : null;
      if (known && KNOWN_QUIT.has(known.key)) return Object.assign(friendly(known.text, last.code), { key: known.key, params: known.params, ...(last.resetAt ? { resetAt: last.resetAt } : {}) });
      appLog.warn('acp', `${agent} ${err?.quit ? 'quit' : 'failed'}: ${why} ${left.filter((l) => INNER_LINE.test(l)).slice(-6).map((l) => l.trim()).join(' / ').slice(0, 600)}`); // 대화 내용이 섞일 수 있는 줄은 적지 않아요
      return friendly(t(err?.quit ? 'agents.acp.exited' : plain, { agent: platformName(agent) }));
    }
    return Object.assign(friendly(t('agents.acp.failed', { agent: platformName(agent), why, tail: tail && !why.includes(tail) ? ` (${tail.slice(0, 300)})` : '' })), { raw: true }); // raw: 원문이 섞인 글(안전 실행 확인이 계정에 올리지 않게)
  }
}

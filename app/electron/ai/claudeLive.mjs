// 내 대화(Claude)의 세션을 요청마다 닫지 않고 열어 둡니다(#4, Claude Code 를 터미널에서 계속 켜 두고 쓰는 것과 같게).
//
// 왜: 예전에는 요청마다 query() 를 열고 result 가 오면 입력을 닫았습니다. 입력을 닫은 Claude Code 는 백그라운드 작업
// (run_in_background 명령·Monitor·백그라운드 보조 AI)이 끝날 때까지 프로세스를 붙들고, 그동안 ohabout 의 실행이 끝나지 않아
// "일하는 중"으로 남았습니다(새 말은 끝난 뒤 보내기로 밀림). 그 사이 [중지]를 누르면 프로세스째 끊겨 작업도 함께 죽었습니다.
// 근거: 가짜 Messages API 로 모델 호출 없이 실측, Claude Code 2.1.308·2.1.322 의 print 모드
// 정리 코드(입력이 닫히면 백그라운드 셸·보조 AI 를 기다리고, 마감 없는 작업은 10분 상한 뒤 끝냄).
//
// 이제: 범위(채널 방 번호·홈 세션 이름)마다 query 하나를 열어 두고 요청은 그 입력으로 넣습니다.
// - 백그라운드 작업이 남아 있으면 프로세스를 그대로 두고, 작업이 없고 idleMs 동안 쓰지 않으면 닫습니다.
// - 반복·예약(/loop, CronCreate, ScheduleWakeup)이 남아 있어도 닫지 않습니다(Claude Code 는 켜져 있는 동안에만 예약을 실행함). 일하는 중(busy)은 아닙니다.
// - 요청이 없는데 Claude Code 가 스스로 시작한 차례(백그라운드 작업이 끝났다는 알림에 답함)는 모아 두었다가 onUnprompted 로 알립니다.
//   부른 쪽이 줄을 세워 attach 로 받아 가거나, 그 전에 온 내 요청이 함께 받아 갑니다(같은 말풍선).
// - 백그라운드 작업 목록은 background_tasks_changed(전체 목록, 바꿔 끼움)로 들고(busy 판단), 화면에는 작업판(taskBoard.mjs: 상태·진행·최근 단계)을 onTasks 로 알립니다.
// Electron 과 SDK 를 직접 부르지 않습니다(query 를 만드는 start 를 받음). 시험: test/claudeLive.test.mjs
import * as appLog from '../appLog.mjs';
import { t } from '../../core/i18n/index.mjs';
import { ownError } from './ownError.mjs';
import { boardShape, boardView, markWaiting, taskBoard } from './taskBoard.mjs';
import { claudeMeter } from './usageMeter.mjs';

export const LIVE_IDLE_MS = 10 * 60e3; // 백그라운드 작업이 없고 이만큼 쓰지 않으면 닫음
// 열어 둔 세션(Claude Code 프로세스) 전체의 상한. 하나가 수백 MB 를 쓰고 MCP 서버도 따로 띄우므로, 범위를 많이 오가도 이 Mac 이
// 무거워지지 않게 둡니다. 넘치면 가장 오래 쉰 것부터 닫되, 일하는 중이거나 백그라운드 작업·받아 갈 차례·남은 예약이 있는 것은 닫지 않습니다.
export const LIVE_MAX_OPEN = 6;
// 작업판(taskBoard.mjs)의 진행만 바뀐 것(도구 수·요약·마지막 활동)은 이만큼 묶어 알립니다. 줄이 생기거나 상태가 바뀌면 곧바로.
export const BOARD_FLUSH_MS = 1000;

/** 실행 옵션(sig)에서 "모든 권한 건너뛰기"로 열 때만 붙는 표시를 뺀 것: 그것만 다르면 승인 방식이 바뀐 것이라 따로 알리지 않아요 */
const beyondMode = (sig) => String(sig).replace('["allowDangerouslySkipPermissions",true],', '');

const MODE_MS = 5000; // 승인 방식·모델을 바꿔 달라는 말에 이만큼 답이 없으면 바꾸지 못한 것으로 봄
const MODES = ['plan', 'dontAsk', 'default', 'acceptEdits', 'auto', 'bypassPermissions']; // 좁은 것부터
/** 승인 방식 a 가 b 보다 넓은지(모르는 이름은 가장 넓은 것으로 봄) */
export function widerMode(a, b) {
  const at = (m) => (MODES.includes(m) ? MODES.indexOf(m) : MODES.length);
  return at(a) > at(b);
}

/** ms 안에 답이 없으면 던짐(late: 아직 답을 기다리는 그 일. 분명한 거절과 나눠요) */
const inTime = (work, ms = MODE_MS) => {
  let timer = null;
  return Promise.race([work, new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('no answer'), { late: work })), ms); })]).finally(() => clearTimeout(timer));
};

/** 도는 query 의 승인 방식을 바꿉니다. 거절되거나 답이 없거나 더 넓은 방식으로 남으면 던집니다(SDK 는 실제로 적용된 mode 를 돌려줌, stayed: 더 넓게 남은 그 방식). late: 기다림이 끝난 뒤에야 답이 오면 부름(그때 도는 방식, 거절이면 '') */
export async function switchMode(q, mode, ms = MODE_MS, late = null) {
  const work = Promise.resolve().then(() => q.setPermissionMode(mode)).then((r) => { if (r?.mode && widerMode(r.mode, mode)) throw Object.assign(new Error(`permission mode stayed ${r.mode}`), { stayed: r.mode }); });
  try { await inTime(work, ms); } catch (e) { if (e.late && late) work.then(() => late(mode), (x) => late(x?.stayed || '')); throw e; }
}

/** 계획을 승인하며 고른 방식으로 바꿈 → 실제로 바뀐 방식. 받아 주지 않으면 더 좁은 매번 묻기로, 그것도 안 되면 ''(모름) */
export async function switchPlan(q, mode, send = (m) => switchMode(q, m)) {
  try { await send(mode); return mode; } catch (e) { appLog.warn('claude', '계획을 승인하며 고른 방식으로 바꾸지 못했어요', e); } // hangul-ok: log line, not shown
  return mode === 'default' ? '' : send('default').then(() => 'default', () => '');
}

/** 요청을 흘려 넣는 입력: push 로 넣고 close 로 닫는 비동기 반복자. */
export function inputChannel() {
  const queue = [];
  let wake = null;
  let closed = false;
  async function* messages() {
    for (;;) {
      if (queue.length) { yield queue.shift(); continue; }
      if (closed) return;
      await new Promise((r) => { wake = r; });
      wake = null;
    }
  }
  return {
    messages: messages(),
    push(m) { if (closed) return false; queue.push(m); wake?.(); return true; },
    /** 아직 읽어 가지 않은 말을 도로 뺍니다(번호로) → 뺐는지 */
    take(id) { const i = queue.findIndex((m) => m?.uuid === id); if (i < 0) return false; queue.splice(i, 1); return true; },
    close() { closed = true; wake?.(); },
    get closed() { return closed; },
  };
}

/**
 * 사람이 보낸 말이 아니라 Claude Code 가 스스로 시작한 차례(백그라운드 작업이 끝났다는 알림 등)의 result 인지.
 * 세션을 이어 열면 끊긴 작업의 알림이 내 말보다 먼저 처리되고, 알림마다 result 가 따로 옵니다. queued_turn_count 는 origin 이 'human' 인 말만 세므로
 * 0 이어도 내 말의 차례가 뒤따를 수 있습니다. 근거: https://code.claude.com/docs/en/agent-sdk/typescript "SDKResultMessage" 의 origin·queued_turn_count
 */
export const machineResult = (msg) => msg?.type === 'result' && typeof msg.origin?.kind === 'string' && msg.origin.kind !== 'human';
// 여러 알림에 한꺼번에 답하면 마지막 것 말고는 일하지 않은 빈 result 로 옵니다(num_turns 0). 답이 아니라 차례로 세지 않습니다.
const emptyNotice = (msg) => machineResult(msg) && msg.num_turns === 0 && !msg.is_error && !String(msg.result || '').trim();

export const STEER_GRACE_MS = 60e3; // 답은 왔는데 이어 넣은 말이 처리됐다는 말을 듣지 못했을 때(예전 Claude Code) 기다리는 시간
const RECALL_MS = 2e3; // 거둬 달라는 말의 답을 기다리는 시간
const RECALL_LATE_MS = 300; // 이미 꺼내 간 말이면 곧바로 오는 '읽음' 신호를 기다리는 시간
const CUT_MS = 5e3; // 멈춘 차례의 끝을 기다리는 시간(claude.mjs INTERRUPT_GRACE_MS 와 같음)
export const TURN_QUIET_MS = 5 * 60e3; // 내 말의 차례가 아직 오지 않았을 때, 도는 중이라는 신호가 이만큼 없으면 그만 기다림
// 본 차례의 내용(답·도구 결과·답 조각): 이것이 오면 차례가 이미 도는 것이라 그 result 까지 기다립니다.
const turnContent = (msg) => ['assistant', 'user', 'stream_event'].includes(msg?.type) && !msg.parent_tool_use_id;
// 답 조각은 아직 없지만 차례가 도는 중이라는 신호(시작·기록 요약·다시 시도·훅)
const TURN_SIGNS = new Set(['init', 'status', 'api_retry', 'compact_boundary', 'local_command_output', 'thinking_tokens', 'hook_started', 'hook_progress', 'hook_response']);
/** result 가 처리했다고 돌려준, 우리가 보낸 말의 번호들 */
export const echoedIds = (msg) => (Array.isArray(msg?.user_message_uuids) ? msg.user_message_uuids : msg?.user_message_uuid ? [msg.user_message_uuid] : []);

/**
 * 일하는 중에 끼워 넣은 말을 에이전트가 읽었는지 지켜봅니다(열어 둔 세션과 한 번 실행이 함께 씀). 넣은 말은 Claude Code 의 줄에 서 있다가 도는 도구가 끝나야 읽히므로,
 * 넣었다는 것만으로는 읽은 것이 아닙니다. 말 하나에 한 번만 알립니다(fate):
 * - 'read': 읽음. Claude Code 가 그 말을 대화 기록에 넣을 때 command_lifecycle started 를 내보내고, 처리한 차례의 result 는 번호를 돌려줌.
 * - 'unread': 읽지 않은 것이 확실함(줄에서 거둠: command_lifecycle cancelled·discarded·refused, interrupt 의 답 cancelled, cancelAsyncMessage).
 * - 'unknown': 그 앞에 세션이 끝나 알 수 없음.
 */
const FATES = { started: 'read', completed: 'read', cancelled: 'unread', discarded: 'unread', refused: 'unread' };
export function readMarks() {
  const left = new Map(); // 번호 → 알릴 곳
  let wake = null;
  const tell = (ids, fate) => {
    for (const id of Array.isArray(ids) ? ids : []) {
      const fn = left.get(id);
      if (!left.delete(id)) continue;
      try { fn(fate); } catch (e) { appLog.warn('claude', '끼워 넣은 말을 읽었는지 알리지 못했어요', e); } // hangul-ok: log line, not shown
    }
    if (!left.size) wake?.();
  };
  return {
    add(id, fn) { if (typeof fn === 'function') left.set(id, fn); },
    has: (id) => left.has(id),
    get ids() { return [...left.keys()]; },
    tell,
    see(msg) {
      if (!left.size) return;
      if (msg?.type === 'command_lifecycle' && FATES[msg.state]) tell([msg.command_uuid], FATES[msg.state]); // queued(줄에 섬)는 아직 정해지지 않음
      else if (msg?.type === 'result') tell(echoedIds(msg), 'read');
    },
    /** 남은 것이 없어지거나 ms 가 지날 때까지 */
    async settled(ms) {
      if (!left.size) return;
      let timer = null;
      await new Promise((ok) => { wake = ok; timer = setTimeout(ok, ms); });
      clearTimeout(timer);
      wake = null;
    },
  };
}

/**
 * result 하나하나가 아직 기다리는 내 말의 것인지, 내 말이 모두 처리됐는지(열어 둔 세션과 한 번 실행이 함께 쓰는 한 규칙).
 * 1. 기다리는 내 말의 번호(uuid)를 돌려주면 누가 시작한 차례든 내 것입니다(Claude Code 는 도는 차례에 줄 선 말을 접어 넣고 그 result 에 번호를 돌려줌).
 * 2. 번호가 없고 알림·예약이 시작한 차례면(theirs) 남의 것입니다. 내 말은 그대로 기다립니다.
 * 3. 번호를 돌려주지 않는 판이면 queued_turn_count(남은 보낸 말 수)로, 그것도 없으면 result 하나에 말 하나씩 처리된 것으로 봅니다.
 * 내 말이 남았는데 Claude Code 가 더 할 일이 없다고 하면 기다림에 끝을 둡니다: 내 답을 이미 받았으면 STEER_GRACE_MS, 아직이면 TURN_QUIET_MS.
 * 도는 중이라는 신호가 오면 다시 세고, 차례의 내용이 오면 그 차례의 result 까지 기다립니다.
 * onLost(ok): 기다림이 끝남. ok 가 false 면 내 말의 답을 끝내 받지 못한 것이라, 부른 쪽은 빈 답으로 끝내지 않습니다. 번호를 돌려주지 않는 판에서는
 * 알림의 차례가 내 말까지 접어 답했을 수 있어, 그 차례가 쓴 글이 있으면 ok 로 봅니다.
 */
export function turnTracker({ onLost = () => {} } = {}) {
  const pending = new Set(); // 보냈지만 아직 처리됐다고 듣지 못한 말의 번호(보낸 순서)
  let echoes = false; // 이 Claude Code 가 번호를 돌려주는지(처음 돌려줄 때 알게 됨)
  let answered = false; // 내 말의 result 를 하나라도 받음
  let folded = false; // 번호 없이 답한 알림의 차례가 있음(내 말도 접혀 들어갔을 수 있음)
  let timer = null;
  let started = false; // 마지막 result 뒤에 도는 중이라는 신호를 받음
  const rest = () => { clearTimeout(timer); timer = null; };
  const wait = (ms) => { rest(); timer = setTimeout(() => { timer = null; onLost(answered || (folded && !echoes)); }, ms); timer.unref?.(); };
  return {
    add(id) { pending.add(id); },
    /** Claude Code 가 취소했다고 알려 준 말: 이제 돌지 않음 → 남은 말이 없는지 */
    drop(ids = []) { for (const id of ids) pending.delete(id); return !pending.size; },
    get size() { return pending.size; },
    has: (id) => pending.has(id),
    get answered() { return answered; },
    /** result 뒤에 다음 차례가 시작됐다는 신호 없이 기다리는 중(Claude Code 는 쉬고 있을 수 있음) */
    get idle() { return !!timer && !started; },
    /** 내 말의 차례가 시작되려 함(UserPromptSubmit 훅) */
    alive() { if (!timer) return; started = true; wait(TURN_QUIET_MS); },
    /** result 가 아닌 메시지: 도는 중인지 봅니다 */
    see(msg) {
      if (!timer) return;
      if (turnContent(msg)) { started = true; rest(); }
      else if (msg?.type === 'system' && TURN_SIGNS.has(msg.subtype)) { started = true; wait(TURN_QUIET_MS + (Number(msg.retry_delay_ms) || 0)); }
    },
    /** → { mine: 이 result 가 내 말의 것인지, done: 내 말을 모두 처리했는지 } */
    onResult(msg = {}, theirs = machineResult(msg)) {
      rest();
      started = false;
      const hit = echoedIds(msg).filter((id) => pending.has(id));
      const mine = hit.length > 0 || !theirs;
      const more = msg.queued_turn_count > 0;
      if (hit.length) echoes = true;
      for (const id of hit) pending.delete(id);
      if (mine && !echoes) {
        if (msg.queued_turn_count === 0) pending.clear();
        else if (msg.queued_turn_count === undefined) pending.delete(pending.values().next().value);
      }
      if (mine) answered = true;
      else if (String(msg.result || '').trim()) folded = true;
      const done = mine && !pending.size && (echoes || !more);
      if (!done && pending.size && !more) wait(answered ? STEER_GRACE_MS : TURN_QUIET_MS);
      return { mine, done };
    },
    stop: rest,
  };
}

const TASK_KIND = { local_agent: 'agent', local_bash: 'shell', local_workflow: 'workflow', monitor_mcp: 'monitor', monitor_ws: 'monitor', remote_agent: 'agent' };
/**
 * background_tasks_changed 의 목록(바꿔 끼움) → 화면에 보일 작업 목록(순수 함수). 활동이 아닌 것(ambient)은 뺍니다.
 * prev: 지난 목록(처음 본 시각을 이어 씀), now: 지금 시각
 */
export function liveTasks(list, prev = [], now = Date.now()) {
  const seen = new Map((prev || []).map((t) => [t.id, t]));
  return (Array.isArray(list) ? list : []).filter((t) => t && typeof t.task_id === 'string' && t.task_id && !t.ambient).slice(0, 50).map((t) => ({
    id: t.task_id,
    kind: TASK_KIND[t.task_type] || 'other',
    title: String(t.description || t.subagent_type || '').replace(/\s+/g, ' ').trim().slice(0, 200),
    ...(t.subagent_type ? { agent: String(t.subagent_type).slice(0, 80) } : {}),
    startedAt: seen.get(t.task_id)?.startedAt || now,
  }));
}

const DAY_MS = 24 * 60 * 60e3;
// 반복 예약은 Claude Code 가 30일 뒤 스스로 끝냅니다. 끝났다는 목록을 받지 못해도(마지막 차례가 실패함) 끝없이 붙들지 않게 그보다 조금 길게 둡니다.
const RECUR_HOLD_MS = 31 * DAY_MS;
const CRON_FIELDS = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]]; // 분·시·일·월·요일(0·7 은 일요일)

function cronField(text, [lo, hi]) {
  const out = new Set();
  for (const part of text.split(',')) {
    const m = /^(?:\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part);
    if (!m) return null;
    const step = m[3] === undefined ? 1 : Number(m[3]);
    const from = m[1] === undefined ? lo : Number(m[1]);
    const to = m[1] === undefined || (m[2] === undefined && m[3] !== undefined) ? hi : Number(m[2] ?? m[1]);
    if (step < 1 || from < lo || to > hi || from > to) return null;
    for (let v = from; v <= to; v += step) out.add(v);
  }
  return out;
}

/** cron 글(분 시 일 월 요일, 이 Mac 의 시각)이 now 뒤에 처음 맞는 때(ms, 순수 함수). 읽지 못하거나 1년 안에 없으면 null. */
export function nextCron(schedule, now = Date.now()) {
  const text = String(schedule ?? '').trim().split(/\s+/);
  if (text.length !== 5) return null;
  const sets = text.map((x, i) => cronField(x, CRON_FIELDS[i]));
  if (sets.some((x) => !x)) return null;
  const [mins, hours, days, months, week] = sets;
  const start = new Date(now);
  for (let i = 0; i <= 366; i += 1) {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    const onDay = days.has(d.getDate());
    const onWeek = week.has(d.getDay()) || (d.getDay() === 0 && week.has(7));
    // 일과 요일을 둘 다 정했으면 하나만 맞아도 됩니다(cron 의 규칙).
    if (!months.has(d.getMonth() + 1) || !(text[2] !== '*' && text[4] !== '*' ? onDay || onWeek : onDay && onWeek)) continue;
    for (let h = 0; h < 24; h += 1) {
      if (!hours.has(h)) continue;
      for (let m = 0; m < 60; m += 1) {
        const at = mins.has(m) ? new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime() : 0;
        if (at > now) return at;
      }
    }
  }
  return null;
}

/**
 * Stop 훅의 session_crons(전체 목록, 바꿔 끼움) → 세션을 붙들 예약 [{ id, until, prompt, once?, every?, seen, rang? }](순수 함수). until: 이때까지만 붙듭니다.
 * every: 되풀이의 cron 글, seen: 처음 본 때, rang: 마지막으로 돌린 때(cronDue 가 봄).
 * once: 되풀이가 아니라 정한 시각에 한 번(/loop 이 스스로 정하는 다음 때는 되풀이로 봄).
 * 한 번짜리는 정한 시각까지: 그 차례를 사람이 멈추거나 오류로 끝나면 새 목록이 오지 않아, 이미 지나간 예약을 계속 붙들지 않게 합니다.
 */
export function liveCrons(list, prev = [], now = Date.now()) {
  return list.filter((c) => c && typeof c.id === 'string' && c.id).map((c) => {
    const old = prev.find((x) => x.id === c.id);
    return {
      id: c.id,
      until: c.recurring ? now + RECUR_HOLD_MS : old?.until ?? nextCron(c.schedule, now) ?? now + DAY_MS,
      prompt: String(c.prompt || ''),
      ...(c.recurring || /^(\/loop\b|<<)/.test(String(c.prompt || '').trim()) ? {} : { once: true }),
      ...(c.recurring ? { every: String(c.schedule || '') } : {}),
      seen: old?.seen ?? now,
      ...(old?.rang ? { rang: old.rang } : {}),
    };
  });
}

const EARLY_MS = 2 * 60e3; // 한 번짜리는 정한 시각보다 조금 일찍 울릴 수 있음
/** 이 예약이 지금 울릴 차례인지(순수 함수). 울림은 글만 알려 줘, 글이 같은 예약을 멈췄을 때 남은 쪽의 울림만 가려냅니다. */
export const cronDue = (c, now) => (c.every === undefined ? !c.rang && c.until - EARLY_MS <= now : (nextCron(c.every, c.rang ?? c.seen) ?? 0) <= now);

const LOOP_HEAD = /^\s*\/loop\b\s*(\d+\s*[smhd]\b)?/i;
/** 예약 하나 → 작업판 줄(화면의 "되풀이"). at: 한 번만 도는 예약의 시각 */
export const cronRow = (c) => ({
  id: c.id, kind: 'repeat', state: 'running', steps: [], ...(c.once ? { at: c.until } : {}),
  title: c.prompt.replace(LOOP_HEAD, '').replace(/^\s*<<.*>>\s*$/s, '').replace(/\s+/g, ' ').trim().slice(0, 200),
});

// 목록의 글은 1000자에서 잘리고 끝에 "… [+N chars]" 가 붙습니다(sdk.d.ts StopHookInput). open: 잘려서 뒤를 모름
const cronText = (c) => { const head = c.prompt.replace(/(?<!\s)\s*(?:…\s*)?\[\+\d+ chars\]\s*$/, '').trim(); return { head, open: head !== c.prompt.trim() }; };
const cronSays = (c, prompt) => { const { head, open } = cronText(c); return !!head && (open ? prompt.trim().startsWith(head) : prompt.trim() === head); };

/**
 * 예약이 울려 온 말 → 예약마다의 글(순수 함수). 시각이 겹치면 Claude Code 가 글들을 줄바꿈으로 이어 한 말로 보내요.
 * crons: 알고 있는 예약(멈춘 것도. 앞의 것부터 맞춰 봄). 그 글들만으로 되어 있지 않으면 null
 */
export function firedTexts(prompt, crons) {
  const text = String(prompt || '');
  const known = crons.map(cronText).filter((c) => c.head);
  const failed = new Set();
  const ends = (min, open) => (open ? [...text.slice(min).matchAll(/\n|$/g)].map((m) => min + m.index) : /^[^\S\n]*(?:\n|$)/.test(text.slice(min)) ? [min] : []);
  const split = (start, n) => {
    const at = start + text.slice(start).search(/\S|$/);
    if (at === text.length) return [];
    if (n > 100 || failed.has(at)) return null;
    for (const { head, open } of known) {
      if (text.startsWith(head, at)) for (const end of ends(at + head.length, open)) {
        const rest = split(end, n + 1);
        if (rest) return [text.slice(at, end).trim(), ...rest];
      }
    }
    failed.add(at);
    return null;
  };
  const all = split(0, 0);
  return all?.length ? all : null;
}

/** 사람의 말이 그 예약을 "/loop"로 다시 켜는지(순수 함수): "/loop" 뒤의 글(간격은 뺌)이 예약의 글과 같을 때만. 글 없는 "/loop"는 스스로 할 일을 정하는 되풀이(<<…>>)와 같습니다. */
export function loopsAgain(c, text) {
  const said = /(?:^|\s)(\/loop\b[\s\S]*)$/i.exec(String(text || ''))?.[1].replace(LOOP_HEAD, '').trim();
  if (said === undefined) return false;
  const own = c.prompt.replace(LOOP_HEAD, '').trim();
  if (!said || !own || /^<<.*>>$/s.test(own)) return !said && (!own || /^<<.*>>$/s.test(own));
  return [said, said.replace(/(?<!\s)\s+every\s+\d+\s*[a-z]+$/i, '')].some((x) => cronSays({ prompt: own }, x));
}

// 차례의 내용이 아닌 메시지: 요청이 없을 때 와도 "스스로 시작한 차례"로 보지 않습니다.
const SIDE_SYSTEM = new Set(['background_tasks_changed', 'task_started', 'task_updated', 'task_notification', 'task_progress', 'session_state_changed', 'commands_changed', 'init']);
// 받을 곳이 없을 때 이 종류가 오면 Claude Code 가 스스로 차례를 시작한 것입니다(답·도구 결과·답 조각, 받아 가던 일이 그만둔 뒤 늦게 온 result). 그 밖의 종류는 알림이라 차례로 보지 않습니다.
const TURN_START = new Set(['assistant', 'user', 'stream_event', 'result']);
const LEAVES = new Set(['session', 'moved', 'disconnect']);
const sideMessage = (msg) => msg?.type === 'prompt_suggestion' || msg?.type === 'rate_limit_event' || (msg?.type === 'system' && SIDE_SYSTEM.has(msg.subtype));

class Host {
  constructor(pool, scope, { sig, rest = '', sessionId, model, permissionMode, start }) {
    this.pool = pool;
    this.scope = scope;
    this.sig = sig;
    this.rest = rest; // 생각 강도를 뺀 모양: 이것이 같으면 강도만 열린 채로 바꿀 수 있음
    this.owner = pool.owner(); // 이 세션을 연 계정
    this.tune = null; // 고른 값 → 이 세션의 실행 옵션 모양({ sig, rest, model, effort, permissionMode }, claude.mjs runClaudeLive)
    this.pickedMode = permissionMode || ''; // 이 대화에서 마지막으로 고른 승인 방식(retune 이 바뀐 것만 적용하게)
    this.chosen = null; // 마지막으로 고른 값(ensure 가 옛 값으로 되돌리지 않게)
    this.starting = false; // 내 요청을 넣기 전 옵션을 맞추는 중(ensure)
    this.refused = new Set(); // Claude Code 가 바꿔 주지 않은 방식들(계획 카드에 내놓지 않음)
    this.sends = 0; // 방식을 바꿔 달라고 한 횟수
    this.known = 0; // 그 가운데 적용된 것을 확인한 마지막 번째(permissionMode 가 그 방식)
    this.late = new Map(); // 아직 답이 없는 말들(번째 → { mode, work }). 언제든 적용될 수 있어요
    this.aim = permissionMode || ''; // 이 세션을 맞추려는 방식(남의 글이 든 대화에서 고르기만 한 넓은 방식은 아님)
    this.foreign = false; // 남의 지침·링크가 든 대화: 승인 방식은 확인 카드를 거치는 다음 내 요청에서만 넓힘
    this.want = null; // 열려 있는 동안 새로 고른 값(적용이 끝나면 null)
    this.tuning = Promise.resolve();
    this.sessionId = sessionId || '';
    this.meter = claudeMeter(this.sessionId); // 답마다의 사용량(누적에서 앞 차례 값을 뺌)
    this.model = model || '';
    this.permissionMode = permissionMode || '';
    this.chan = inputChannel();
    this.reads = readMarks(); // 끼워 넣은 말을 에이전트가 읽었는지
    this.ac = new AbortController();
    this.tasks = [];
    this.crons = []; // 남은 반복·예약(liveCrons). 차례가 끝날 때마다 Stop 훅이 알려 줌(claude.mjs liveQueryOptions)
    // 사람이 멈춘 예약 [{ id, prompt, cut? }]: 울려도 차례를 시작하지 않음. Claude Code 에 예약을 지우는 요청이 없고, 세션을 다시 열면 되살아나 따로 기억해 둠.
    // cut: 차례가 도는 중에 멈춤. 그 차례가 같은 글로 새로 만든 예약도 다음 목록에서 멈춘 것으로 봅니다. 'now' 는 그 차례가 아직 돎, 'past' 는 사람의 새 요청이 시작됨(그 뒤에 만든 것은 남김).
    this.stopped = [];
    this.made = []; // 마지막 목록 뒤에 새로 만든 예약의 글(차례를 [중지]하면 목록이 오지 않음)
    this.unlisted = true; // 사람이 보낸 뒤로 예약 목록을 아직 받지 못함
    this.finishing = false; // 되풀이를 멈춰 할 일이 없으면 바로 닫음
    this.muted = false; // 막은 예약의 남은 메시지를 차례로 보지 않음(그 result 나 다음 차례까지)
    this.board = []; // 작업판(taskBoard.mjs): 백그라운드·앞에서 도는 보조 AI·명령의 상태와 최근 단계(끝난 것 일부 포함)
    this.boardTimer = null;
    this.limit = null; // 이 세션이 받은 한도 알림(rate_limit_event rejected): { resetAt(ms), kind, at }
    this.backgroundOwners = new Map(); // 도구 호출 번호 → 작업을 시작한 차례
    this.sink = null; // 지금 메시지를 받는 곳(요청 하나, 또는 스스로 시작한 차례를 받아 간 일)
    this.sinkOwnsU = false; // 받는 곳이 스스로 시작한 차례의 주인인지(아니면 그 차례를 함께 받아 감)
    this.buffer = []; // 받을 곳이 없을 때 온 차례의 메시지
    this.uOpen = false; // 스스로 시작한 차례가 아직 끝나지 않음(result 전)
    this.begun = false; // 차례의 시작(init)이나 내용이 온 뒤 아직 끝(result·쉼)이 오지 않음
    this.cutUntil = 0; // 사용자가 멈춘 차례의 남은 것을 이때까지 버림(cutTurn)
    this.uAt = 0; // 그 차례가 시작된 때(답이 끝난 때가 아니라 이때까지 끝난 작업이 그 차례의 까닭, orchestrator.autoOf)
    this.timed = false; // 지금 차례를 예약(/loop 등)이 시작했는지: 그 result 에는 출처(origin)가 없어 UserPromptSubmit 훅에서 압니다(promptBlock)
    this.sent = []; // 내가 보낸 말 가운데 아직 훅에 오지 않은 것(예약과 글이 같아도 예약이 울린 것으로 보지 않게). 도는 차례에 끼워 넣은 말은 훅에 오지 않기도 해 그 요청이 끝나면 비워요(detach)
    this.idleCtx = null; // 받을 곳이 없을 때(차례 사이) 승인·훅·입력 요청을 처리하는 것(claude.mjs 가 범위 단위 함수로 만듦)
    this.dropped = null; // 메시지에서 쓰지 못하고 끝난 고침을 찾아 되돌리기 보관에 알리는 것(claude.mjs droppedEdits)
    this.asking = 0; // 승인 카드·폼·선택을 기다리는 수(그동안은 조용함으로 끊지 않고 닫지도 않음)
    this.tools = new Set(); // 이 차례에서 아직 결과가 오지 않은 도구 호출 번호
    this.mayRun = false; // 받아 가던 일이 그만둔 뒤에도 다음 result·쉼까지 차례가 돌 수 있음
    this.pendingSig = ''; // 일하는 중이라 미룬 실행 옵션(다음에 쉴 때 다시 엶)
    this.closed = false;
    this.why = '';
    this.lastUsed = pool.now();
    this.idleTimer = null;
    this.q = start(this);
    this.loop = this.read();
  }

  async read() {
    let error = null;
    try {
      for await (const msg of this.q) this.dispatch(msg);
    } catch (e) {
      error = e;
    }
    this.end(error);
  }

  dispatch(msg) {
    this.reads.see(msg);
    this.dropped?.(msg);
    this.meter.see(msg); // 받아 가는 요청이 없는 차례의 몫이 다음 답에 얹히지 않게 받은 순서대로 셈
    const compact = msg?.type === 'system' && msg.subtype === 'compact_boundary';
    if (compact && (msg.parent_tool_use_id || (this.sessionId && this.sessionId !== msg.session_id))) return;
    if (!msg?.parent_tool_use_id && msg?.session_id && typeof msg.session_id === 'string') this.sessionId = msg.session_id;
    if (compact && !this.sink) this.pool.onIdleCompact(this.scope, this.sessionId);
    const board = taskBoard(this.board, msg, this.pool.now());
    if (board !== this.board) this.setBoard(board);
    if (msg?.type === 'rate_limit_event') this.noteLimit(msg.rate_limit_info);
    if (msg?.type === 'system' && msg.subtype === 'background_tasks_changed') this.setTasks(liveTasks(msg.tasks, this.tasks, this.pool.now()));
    else if (msg?.type === 'system' && msg.subtype === 'task_notification' && msg.task_id && this.tasks.some((t) => t.id === msg.task_id)) this.setTasks(this.tasks.filter((t) => t.id !== msg.task_id));
    const taskEvent = msg?.type === 'system' && ['task_started', 'task_progress', 'task_notification'].includes(msg.subtype);
    if (taskEvent && msg.subtype === 'task_started' && msg.tool_use_id && this.sink?.background && this.backgroundOwners.size < 50) {
      this.backgroundOwners.set(msg.tool_use_id, this.sink);
    }
    const toolUseId = taskEvent ? msg.tool_use_id : msg?.parent_tool_use_id;
    const background = this.backgroundOwners.get(toolUseId);
    if (background) {
      const completed = taskEvent && msg.subtype === 'task_notification';
      if (completed) this.backgroundOwners.delete(toolUseId);
      if (background !== this.sink) {
        try { background.background(msg, toolUseId, completed); } catch (e) { appLog.warn('claude', '백그라운드 작업의 결과를 기록하지 못했어요', e); } // hangul-ok: log line, not shown
        return;
      }
    }
    if (msg?.type === 'prompt_suggestion') { if (!this.closed) try { this.pool.onSuggestion(this.scope, String(msg.suggestion || '')); } catch {} return; }
    this.noteTools(msg);
    const idle = msg?.type === 'system' && msg.subtype === 'session_state_changed' && msg.state === 'idle';
    if (idle) this.timed = false;
    if (idle || (msg?.type === 'result' && !msg.parent_tool_use_id)) this.begun = false;
    else if (turnContent(msg) || (msg?.type === 'system' && msg.subtype === 'init')) this.begun = true;
    if (idle || (msg?.type === 'result' && !msg.parent_tool_use_id)) { this.mayRun = false; if (!this.muted) this.armIdle(); }
    else if (this.mayRun) this.armIdle();
    if (sideMessage(msg)) { if (this.sink) this.deliver(msg); return; }
    if (this.cutUntil) {
      // 새 요청이 붙어 있으면 내용도 result 도 그 요청의 것일 수 있어, 내 말의 번호가 없고 알림이 시작했거나 끊겼다는 result 만 버립니다.
      const result = msg?.type === 'result' && !msg.parent_tool_use_id;
      const rest = this.pool.now() < this.cutUntil && (result ? !echoedIds(msg).length && (!this.sink || machineResult(msg) || msg.subtype === 'error_during_execution') : !this.sink && TURN_START.has(msg?.type) && !msg.parent_tool_use_id);
      if (result || idle || this.pool.now() >= this.cutUntil) this.cutUntil = 0;
      if (rest) return;
    }
    if (this.muted && !this.uOpen) {
      // 막힌 예약은 답 없이 알림과 result 로만 끝납니다. 답이나 내 말을 처리했다는 result 가 오면 다른 차례입니다.
      const result = msg?.type === 'result';
      const other = msg?.type === 'assistant' || msg?.type === 'stream_event' || (result && (msg.user_message_uuids?.length > 0 || !!msg.user_message_uuid));
      if (result || other) this.muted = false;
      // 내 요청이 붙어 있으면 막힌 예약의 것이 분명한 result 만 뺍니다(내 말을 처리하지 않았다고 알려 주는 판).
      if (!other && (!this.sink || (result && Array.isArray(msg.user_message_uuids)))) return;
    }
    if (!this.uOpen && !(this.sink && this.sinkOwnsU) && emptyNotice(msg)) this.took({ empty: true });
    if (!this.sink && !this.uOpen && emptyNotice(msg)) return;
    // 받을 곳이 없을 때 온 시스템 메시지(상태·훅·알림 등)·명령 진행 알림(command_lifecycle 등 새 종류 포함)과 백그라운드 보조 AI 의 메시지(parent_tool_use_id)만으로는
    // 차례를 시작했다고 보지 않습니다(result 가 오지 않아 끝나지 않는 차례로 남고 세션이 계속 "일하는 중"이 되지 않게). 메인 차례의 내용(답·도구 결과·답 조각)이 와야
    // 스스로 시작한 차례로 모읍니다. 이미 모으는 중이면 함께 모읍니다.
    if (!this.sink && !this.uOpen && (!TURN_START.has(msg?.type) || msg?.parent_tool_use_id)) return;
    if (!this.sink) {
      if (!this.uOpen) {
        this.uOpen = true;
        this.uAt = this.pool.now();
        // 원인을 알 수 있게 내용 없이 종류만 남깁니다.
        appLog.info('claude', `스스로 시작한 차례로 봐요: 메시지 ${String(msg?.type || '?').slice(0, 40)}${msg?.subtype ? `/${String(msg.subtype).slice(0, 40)}` : ''}`); // hangul-ok: log line, not shown
        try { this.pool.onUnprompted(this.scope); } catch (e) { appLog.warn('claude', '스스로 시작한 차례를 알리지 못했어요', e); } // hangul-ok: log line, not shown
      }
      this.buffer.push({ msg, timed: this.timed, at: this.uAt });
      if (msg?.type === 'result') this.uOpen = this.timed = false;
      return;
    }
    this.deliver(msg);
  }

  deliver(msg) {
    const foreign = this.uOpen && !this.sinkOwnsU;
    const own = this.uOpen && this.sinkOwnsU;
    const { timed } = this;
    const at = own ? this.uAt : 0;
    if (msg?.type === 'result') this.uOpen = this.timed = false;
    try { this.sink?.handle(msg, { foreign, own, timed, at, machine: !own && (timed || machineResult(msg)) }); } catch (e) { appLog.warn('claude', '열어 둔 세션의 메시지를 처리하지 못했어요', e); } // hangul-ok: log line, not shown
  }

  /** 도는 도구를 셉니다(메인 차례의 도구 호출부터 그 결과까지) */
  noteTools(msg) {
    if (msg?.parent_tool_use_id) return;
    if (msg?.type === 'result') this.tools.clear();
    for (const part of Array.isArray(msg?.message?.content) ? msg.message.content : []) {
      if (part?.type === 'tool_use') this.tools.add(part.id);
      else if (part?.type === 'tool_result') this.tools.delete(part.tool_use_id);
    }
  }

  /** 하위 에이전트가 승인을 묻는 동안(on) 그 작업판 줄을 "승인 기다리는 중"으로 둡니다(SDK canUseTool 의 agentID·toolUseID). */
  waiting(who, on) {
    const board = markWaiting(this.board, who, on, this.pool.now());
    if (board !== this.board) this.setBoard(board);
  }

  /** 한도 알림(rate_limit_event): 막혔으면 풀리는 시각을 기억하고, 다시 허용되면 지웁니다. */
  noteLimit(info) {
    if (!info || typeof info !== 'object') return;
    if (info.status === 'rejected') {
      const at = Number(info.resetsAt) > 0 ? Math.round(Number(info.resetsAt) * 1000) : 0;
      this.limit = { resetAt: at || null, kind: String(info.rateLimitType || ''), at: this.pool.now() };
    } else if (info.status === 'allowed') this.limit = null;
  }

  /** 작업판을 바꿉니다: 줄이 생기거나 상태가 바뀌면 곧바로, 진행만 바뀌면 BOARD_FLUSH_MS 안에 한 번 알립니다. */
  setBoard(board) {
    const shape = boardShape(board) !== boardShape(this.board);
    this.board = board;
    if (shape) return this.flushBoard();
    if (this.boardTimer) return;
    this.boardTimer = setTimeout(() => this.flushBoard(), this.pool.boardMs);
    this.boardTimer.unref?.();
  }

  flushBoard() {
    clearTimeout(this.boardTimer);
    this.boardTimer = null;
    try { this.pool.onTasks(this.scope, this.rows()); } catch {}
  }

  /** 화면에 보낼 작업판: 도는 일과 끝난 일, 남은 예약(되풀이) */
  rows() { return [...boardView(this.board), ...this.left.map(cronRow)]; }

  /** 아직 남은 예약(목록이 다시 오지 않은 채 시각이 지난 한 번짜리는 뺌) */
  get left() { const now = this.pool.now(); return this.crons.filter((c) => c.until > now); }

  markStopped(list, cut = false) {
    this.stopped = [...this.stopped, ...list.map((c) => ({ id: c.id, prompt: c.prompt, ...(cut ? { cut: 'now' } : {}) }))].slice(-50);
    try { this.pool.saveStopped(this.sessionId, this.stopped); } catch (e) { appLog.warn('claude', '멈춘 예약을 적어 두지 못했어요', e); } // hangul-ok: log line, not shown
  }

  /** 예약 하나를 멈춥니다: 붙들지 않고, 울려도 막습니다(promptBlock). 남은 되풀이도 도는 일도 없으면 세션을 닫습니다. → 그 예약이 있었는지 */
  stopCron(id) {
    const c = this.crons.find((x) => x.id === id);
    if (!c) return false;
    this.made = this.made.filter((x) => !cronSays(c, x));
    this.crons = this.crons.filter((x) => x !== c);
    this.markStopped([c], this.running);
    this.flushBoard();
    this.finishing = true;
    this.armIdle();
    return true;
  }

  /** 도는 차례가 새 예약을 만듦(CronCreate·ScheduleWakeup 의 PreToolUse 훅) */
  noteMade(prompt) {
    const text = String(prompt || '');
    if (text && !this.stopped.some((c) => c.cut === 'now' && cronSays(c, text))) this.made = [...this.made, text].slice(-20);
  }

  /** 울린 글 가운데 멈춘 예약의 것. 같은 글의 예약이 남아 있고 지금 울릴 차례면 남은 쪽이 울린 것으로 봐요 */
  stoppedTexts(texts) {
    const now = this.pool.now();
    return [...new Set(texts)].filter((x) => {
      const due = this.crons.filter((c) => cronSays(c, x) && cronDue(c, now)).slice(0, texts.filter((y) => y === x).length);
      for (const c of due) c.rang = now;
      return !due.length && this.stopped.some((c) => cronSays(c, x)) && !this.made.some((m) => cronSays({ prompt: m }, x));
    });
  }

  /**
   * 차례를 시작하는 글(UserPromptSubmit 훅)을 막을지: 멈춘 예약이 울린 것이거나, 저절로 시작되는데 지금은 돌리면 안 되는 것(pool.mayStart).
   * 남은 예약과 멈춘 예약이 한 말로 함께 오면 그 말은 돌리고, 따르지 말아야 할 글을 돌려줘요. → true(막음) · false · [멈춘 글]
   * source: 'loop_wakeup'·'schedule_wakeup' 은 예약, 'user'·'sdk' 는 사람이 보낸 말. 주지 않는 판(2.1.352 도)이면 내가 보낸 말이 아니고 예약의 글로만 된 것을 예약으로 봅니다.
   */
  promptBlock({ prompt = '', source = '' } = {}) {
    const text = String(prompt || ''), now = this.pool.now();
    const said = this.heard(text.trim());
    const wake = source === 'loop_wakeup' || source === 'schedule_wakeup';
    const live = [...this.crons.filter((c) => cronDue(c, now)), ...this.crons, ...this.made.map((x) => ({ prompt: x }))];
    const texts = wake || (!source && !said) ? firedTexts(text, [...live, ...this.stopped]) : null;
    const timed = wake || !!texts;
    this.muted = false;
    if (source || timed || said) this.timed = false;
    if (!timed) { this.sink?.started?.(); return false; }
    if (!this.pool.mayStart(this.scope)) return (this.muted = true);
    const stopped = texts ? this.stoppedTexts(texts) : [];
    const block = texts ? texts.every((x) => stopped.includes(x)) : this.stopped.length > 0 && !this.crons.length && !this.unlisted; // 글이 목록과 다르게 온 멈춘 예약
    if (!block) {
      this.timed = this.mayRun = true; // 첫 메시지가 오기 전에도 차례가 돎
      this.armIdle();
      return stopped.length ? stopped : false;
    }
    this.finishing = true;
    setTimeout(() => this.armIdle(), 0).unref?.(); // 훅의 답을 돌려준 뒤 닫음
    return (this.muted = true);
  }

  /** 훅에 온 글이 내가 보낸 말인지(여럿이 한 말로 이어 온 것도). 맞으면 그 말은 보낸 목록에서 뺍니다. */
  heard(text) {
    const one = this.sent.indexOf(text);
    if (one >= 0) { this.sent = this.sent.toSpliced(one, 1); return true; }
    let rest = text;
    const left = this.sent.filter((x) => {
      if (!x || (rest !== x && !rest.startsWith(`${x}\n`))) return true;
      rest = rest.slice(x.length).trim();
      return false;
    });
    if (rest || left.length === this.sent.length) return false;
    this.sent = left;
    return true;
  }

  setTasks(list) {
    const before = JSON.stringify(this.tasks.map((t) => t.id));
    this.tasks = list;
    // 화면에 알리는 것은 작업판(setBoard)입니다. 이 목록은 "닫으면 잃는 백그라운드 작업이 있는지"(busy)와 다시 열 때 멈춘 수에만 씁니다.
    if (before !== JSON.stringify(list.map((t) => t.id))) appLog.info('claude', `백그라운드 작업 ${list.length}개`); // hangul-ok: log line, not shown
    this.armIdle();
  }

  /** 차례가 끝날 때 받은 예약 목록(Stop 훅의 session_crons). 이 칸을 주지 않는 옛 Claude Code 면 그대로 둡니다. */
  setCrons(list) {
    if (this.closed || !Array.isArray(list)) return;
    const before = JSON.stringify(this.crons.map(cronRow));
    const count = this.crons.length;
    const gone = new Set(this.stopped.map((c) => c.id));
    const known = new Set(this.crons.map((c) => c.id));
    const next = liveCrons(list, this.crons, this.pool.now()).filter((c) => !gone.has(c.id));
    const cut = this.stopped.filter((c) => c.cut);
    // 멈춘 차례가 새 번호로 다시 정한 것. 사람의 새 요청이 같은 글로 만든 수만큼은 뒤에서부터 남깁니다.
    const again = next.filter((c) => !known.has(c.id) && cut.some((x) => cronSays(x, c.prompt))).reverse().filter((c) => {
      const i = this.made.findIndex((x) => cronSays(c, x));
      if (i >= 0) this.made.splice(i, 1);
      return i < 0;
    });
    this.stopped = this.stopped.map(({ cut: _, ...c }) => c);
    if (cut.length) this.markStopped(again);
    this.crons = next.filter((c) => !again.includes(c));
    this.made = [];
    this.unlisted = false;
    if (count !== this.crons.length) appLog.info('claude', `남은 예약 ${this.crons.length}개`); // hangul-ok: log line, not shown
    if (before !== JSON.stringify(this.crons.map(cronRow))) this.flushBoard();
    this.armIdle();
  }

  /** 예약 때문에 닫지 않고 붙드는 끝 시각(ms), 없으면 0 */
  get heldUntil() { return this.crons.reduce((at, c) => Math.max(at, c.until), 0); }

  /** 스스로 시작한 차례가 받아 갈 것으로 남아 있는지 */
  get pendingTurn() { return !this.sink && (this.buffer.length > 0 || this.uOpen); }

  /** 메시지를 받을 곳을 붙입니다. own: 스스로 시작한 차례를 받아 가는 일. 모아 둔 메시지를 먼저 넘깁니다. */
  attach(sink, { own = false } = {}) {
    if (this.closed) throw ownError(t('agents.live.closed'));
    if (this.sink) throw ownError(t('agents.live.busy'));
    this.sink = sink;
    this.sinkOwnsU = own;
    this.lastUsed = this.sinkAt = this.pool.now();
    clearTimeout(this.idleTimer);
    const buffered = this.buffer;
    this.buffer = [];
    for (let i = 0; i < buffered.length; i += 1) {
      try { sink.handle(buffered[i].msg, { foreign: !own, own, timed: buffered[i].timed, at: buffered[i].at }); } catch (e) { appLog.warn('claude', '모아 둔 메시지를 처리하지 못했어요', e); } // hangul-ok: log line, not shown
      if (this.sink !== sink) { // 모아 둔 차례 하나로 끝남: 뒤에 모인 다음 차례는 다음 받는 곳이 받게 남김
        this.buffer = [...buffered.slice(i + 1), ...this.buffer];
        this.armIdle();
        return;
      }
    }
  }

  /** 끝남 알림을 받아 간 차례를 알림(orchestrator.autoTook) */
  took(turn) {
    try { this.pool.onTook(this.scope, turn); } catch (e) { appLog.warn('claude', '백그라운드 작업의 알림을 받아 간 차례를 적지 못했어요', e); } // hangul-ok: log line, not shown
  }

  /** began·repeat: 받아 간 스스로 시작한 차례가 시작된 때와, 되풀이가 시작했는지 */
  detach(sink, { began = 0, repeat = false } = {}) {
    if (this.sink !== sink) return;
    this.took(this.sinkOwnsU ? { own: true, began, repeat } : { from: this.sinkAt });
    this.sink = null;
    this.sent = []; // 그 요청의 말은 모두 처리됐거나 취소됨(turnTracker)
    this.sinkOwnsU = false;
    this.lastUsed = this.pool.now();
    this.armIdle();
  }

  /**
   * 승인·훅·입력 요청을 처리할 것: 지금 받는 곳이 있으면 그것, 없으면(차례 사이의 백그라운드 보조 AI 등) 범위 단위의 것(idleCtx).
   * 기다리지 않습니다(받을 곳이 붙기를 기다리면 그 도구 호출이 멈추고, 훅은 되돌리기 보관 없이 통과해 버림).
   */
  consumer() {
    if (this.sink?.ctx) return this.sink.ctx;
    return this.idleCtx;
  }

  /** 스스로 시작한 차례를 받던 일이 끝까지 받지 못하고 그만둠(조용해짐): 그 차례를 닫힌 것으로 보고 다음 내용은 새 차례로 모읍니다. */
  abandonTurn() {
    this.uOpen = false;
    this.mayRun = true; // 차례가 아직 돌 수 있음(다음 result·쉼까지 닫지 않음)
    this.armIdle();
  }

  /**
   * 사용자가 멈춘 차례가 아직 끝을 알려 오지 않음: 그 차례의 남은 답과 result 를 버립니다(두면 새 차례로 보고 오류 줄이 하나 더 남음).
   * 끝을 알려 오면(result·쉼) 거기까지이고, 알려 오지 않아도 CUT_MS 뒤에는 다음 차례를 그대로 받습니다.
   */
  cutTurn() {
    this.uOpen = this.timed = false;
    this.mayRun = true;
    this.cutUntil = this.pool.now() + CUT_MS;
    this.armIdle();
  }

  /** 지금 끝을 기다릴 차례가 정말 있는지: 시작이나 내용이 왔거나 예약이 막 울림. 보낸 말이 아직 시작되지 않았으면 아님(running 은 그때도 참) */
  get turning() { return this.begun || this.timed; }

  /** 승인 카드·폼·선택을 기다리는 동안 붙듭니다(그동안 조용함으로 끊지 않고 닫지 않음). */
  async hold(promise) {
    this.asking += 1;
    clearTimeout(this.idleTimer);
    try { return await promise; } finally { this.asking -= 1; this.armIdle(); }
  }

  /** 차례가 도는 중인지(백그라운드 작업만 도는 것은 아님) */
  get running() { return !!this.sink || this.uOpen || this.mayRun || this.starting; }

  /** "모든 권한 건너뛰기"를 골랐는데 Claude Code 가 바꿔 주지 못함: 온 요청에 앱이 그 방식대로 답해요(modeSwitch.mjs claudeSkips). 남의 글이 든 대화는 아님 */
  get skips() { return this.pickedMode === 'bypassPermissions' && this.permissionMode !== this.pickedMode && this.refused.has(this.pickedMode) && !this.foreign; }

  /** 고른 값이 바뀌었어요: 승인 방식은 도는 차례에도 바로(남의 글이 든 대화는 좁히는 것만), 모델·생각 강도는 차례가 끝난 뒤(쉬는 중이면 바로) 적용합니다. */
  retune(want) {
    // again: 이 대화에서 고른 것. 받아 주지 않아 다르게 도는 중이면 같은 이름이어도 다시 보내요
    const changed = want.permissionMode !== this.pickedMode || (want.again && want.permissionMode !== this.permissionMode);
    this.pickedMode = want.permissionMode;
    if (!want.modeOnly) this.chosen = want;
    // 승인 방식을 이 대화에서 바꾸지 않았으면 그대로 둡니다(계획을 승인해 바뀐 방식을 다른 대화의 설정이 되돌리지 않게).
    this.want = changed ? want : { ...want, permissionMode: this.want?.permissionMode, tried: this.want?.tried };
    this.tuning = this.tuning.then(() => this.applyWant());
    return this.tuning;
  }

  /** 지금 돌고 있을 수 있는 가장 넓은 방식: 확인된 것과 아직 답이 없는 것 가운데 */
  get widest() { return [...this.late.values()].reduce((wide, x) => (widerMode(x.mode, wide) ? x.mode : wide), this.permissionMode); }

  /** 승인 방식을 바꿔 달라고 함(못 바꾸면 던짐). 분명히 거절됐으면 앞의 방식 그대로이고, 답이 없으면 늦게 적용될 수 있어 late 에 둬요 */
  async send(mode) {
    const n = this.sends += 1;
    try { await switchMode(this.q, mode, this.pool.modeMs, (real) => this.landed(n, real)); } catch (e) {
      this.refused.add(mode);
      if (e.late) this.late.set(n, { mode, work: e.late }); else if (e.stayed) this.permissionMode = e.stayed;
      throw e;
    }
    this.settled(mode, n);
  }
  /** 이 방식으로 도는 것이 확실함(n번째 말의 답) */
  settled(mode, n) { this.permissionMode = mode; this.known = n; this.late.clear(); this.refused.delete(mode); }

  /** 이 방식에 맞춤. 같은 말이 이미 가 있으면 다시 보내지 않고 그 답을 봐요. 맞추지 못해 더 넓게 돌 수 있으면 닫아요 */
  async reach(mode) {
    const n = this.sends, last = this.late.get(n), same = last?.mode === mode;
    if (same && !widerMode(this.widest, mode)) return; // 답이 오면 그 방식이 됨(landed)
    try { if (same) { await inTime(last.work, this.pool.modeMs); this.settled(mode, n); } else await this.send(mode); } catch (e) {
      const wide = widerMode(this.widest, mode);
      appLog.warn('claude', wide ? '승인 방식을 좁히지 못해 세션을 닫아요' : '승인 방식을 바꾸지 못했어요. 다음 요청에서 다시 맞춰요', e); // hangul-ok: log line, not shown
      if (wide) this.pool.close(this.scope, 'narrow', this);
    }
  }

  /** 답이 없던 n번째 말의 답이 뒤늦게 옴(real: 그때 도는 방식, 거절이면 ''). 맞추려던 방식과 다르면 다시 맞춰요 */
  landed(n, real) {
    this.tuning = this.tuning.then(async () => {
      if (this.closed || n === this.known) return;
      if (!real) { this.late.delete(n); return; }
      if (n > this.known) {
        for (const k of this.late.keys()) if (k <= n) this.late.delete(k);
        this.permissionMode = real;
        this.known = n;
        this.refused.delete(real);
        if (real === this.aim) return;
      } else if (real === this.permissionMode) return;
      else this.late.set(n, { mode: real }); // 뒤에 보낸 것이 이미 적용됨: 어느 쪽인지 몰라요
      if (!this.skips) await this.reach(this.aim);
    });
  }

  /** 계획 카드가 맨 앞에 내놓을 방식: 고른 것이 실제로 적용됐을 때만(받아 주지 않은 것·아직 바꾸는 중인 것은 빼고). 남의 글이 든 대화는 넓힌 것을 내놓지 않아요(retune 과 같음) */
  get planPick() {
    const mode = this.pickedMode;
    return !(this.foreign && widerMode(mode, 'default')) && (mode === this.permissionMode || this.skips) ? mode : '';
  }

  /**
   * 계획을 승인하며 고른 방식: 바로 이 대화가 고른 값으로 적고(차례가 끝나기 전에 다른 설정이 바뀌어도 되돌리지 않게), 앞서 바꾸던 것이 끝난 뒤 바꿔요.
   * 지금 방식(permissionMode)은 바뀐 뒤에만 적어요: 바꾸지 못했으면 다음 요청이 다시 맞춰요(ClaudeLive.open). → 실제로 도는 방식('' 모름)
   */
  planned(mode) {
    this.pickedMode = mode;
    if (this.want) this.want = { ...this.want, permissionMode: undefined };
    try { this.pool.onPlan(this.scope, mode); } catch (e) { appLog.warn('claude', '계획을 승인하며 고른 방식을 적어 두지 못했어요', e); } // hangul-ok: log line, not shown
    const run = this.tuning.then(async () => {
      this.aim = mode;
      if (this.skips && mode === this.pickedMode && !widerMode('default', this.permissionMode)) return mode; // 앱이 이미 그 방식대로 답하는 중
      const real = await switchPlan(this.q, mode, (m) => this.send(m));
      if (!real && widerMode(this.widest, mode)) this.pool.close(this.scope, 'narrow', this); // 고른 것보다 넓게 돌 수 있음
      return this.skips ? mode : real;
    });
    this.tuning = run.then(() => {});
    return run;
  }

  async applyWant() {
    const w = this.want;
    if (!w || this.closed) return;
    const mode = w.permissionMode, narrow = mode && widerMode(this.widest, mode);
    // tried: 이미 보낸 것. 다시 골랐을 때만 또 보내요(차례가 끝날 때나 다른 설정이 바뀐 것으로는 보내지 않음)
    const apply = narrow || mode === this.permissionMode || !this.foreign; // 남의 글이 든 대화는 저절로 넓히지 않아요
    if (mode) this.aim = apply ? mode : widerMode(this.aim, mode) ? this.permissionMode : this.aim;
    if (mode && apply && !w.tried && (narrow || mode !== this.permissionMode)) {
      w.tried = true;
      await this.reach(mode);
      // 계획·묻지 않고 거절에서는 앱에 묻지 않으므로, 앱이 대신 답할 수 있게(skips) 매번 묻기로 둬요
      if (!this.closed && this.skips && widerMode('default', this.permissionMode)) await this.send('default').catch(() => {});
    }
    if (this.running || this.closed) return;
    if (!w.modeOnly) {
      try {
        if (w.model !== this.model) { await inTime(this.q.setModel(w.model || undefined), this.pool.modeMs); this.model = w.model; }
        if (w.effort && w.sig !== this.sig && w.rest === this.rest) { await inTime(this.q.applyFlagSettings({ effortLevel: w.effort }), this.pool.modeMs); this.sig = w.sig; }
      } catch (e) { appLog.warn('claude', '고른 모델·생각 강도를 열린 세션에 적용하지 못했어요. 다음 요청에서 적용해요', e); } // hangul-ok: log line, not shown
    }
    if (this.want === w) this.want = null;
  }

  /** 일하는 중이거나 백그라운드 작업·받아 갈 차례·묻는 중·돌 수 있는 차례가 있어 닫으면 잃는 것이 있는지 */
  get busy() { return this.working || (!this.closed && this.tasks.length > 0); }
  /** 차례가 도는지(백그라운드 작업만 남은 것은 아님) */
  get working() { return !this.closed && (!!this.sink || this.buffer.length > 0 || this.uOpen || this.asking > 0 || this.mayRun); }

  /** steer: 도는 차례에 끼워 넣는 말. 새 요청이 아니므로 그 차례에 멈춘 되풀이는 그대로 멈춘 것으로 둡니다(/loop 로 다시 켠 것만 뺌). */
  push(message, { steer = false, text = '', onFate = null } = {}) {
    this.lastUsed = this.pool.now();
    const fresh = !(steer || this.uOpen || this.mayRun);
    this.stopped = this.stopped.map((c) => (c.cut && (fresh || loopsAgain(c, text)) ? { ...c, cut: 'past' } : c));
    this.unlisted = true;
    this.finishing = false;
    this.sent = [...this.sent, String(text).trim()].slice(-20);
    if (!this.chan.push(message)) return false;
    this.reads.add(message.uuid, onFate);
    return true;
  }

  /**
   * 차례가 끝났는데 아직 읽지 않은 끼워 넣은 말을 거둡니다. 그대로 두면 Claude Code 가 그 말로 새 차례를 스스로 시작해, 사람에게 돌려준 말과 두 번 갑니다.
   * 거두면 'unread', 이미 꺼내 갔으면 곧 올 신호를 잠깐 기다리고(RECALL_LATE_MS), 그래도 모르면 'unknown' 으로 알립니다.
   */
  async recall(ids) {
    const left = () => ids.filter((id) => this.reads.has(id));
    await Promise.all(left().map(async (id) => {
      if (this.chan.take(id)) return this.reads.tell([id], 'unread');
      if (this.closed || typeof this.q?.cancelAsyncMessage !== 'function') return undefined;
      try { if (await inTime(Promise.resolve(this.q.cancelAsyncMessage(id)), RECALL_MS) === true) this.reads.tell([id], 'unread'); } catch (e) { appLog.warn('claude', '끼워 넣은 말을 거두지 못했어요', e); } // hangul-ok: log line, not shown
      return undefined;
    }));
    if (left().length && !this.closed) await this.reads.settled(RECALL_LATE_MS);
    this.reads.tell(left(), 'unknown');
  }

  armIdle() {
    clearTimeout(this.idleTimer);
    this.idleTimer = null;
    if (this.want && !this.running) this.tuning = this.tuning.then(() => this.applyWant()); // 도는 동안 미룬 것
    if (this.closed) return;
    // 예약이 울린 뒤(또는 받아 가던 일이 그만둔 뒤) 오래 아무것도 오지 않으면 차례가 돌지 않는 것으로 봅니다. 도구가 도는 동안은 조용해도 기다립니다.
    if (this.mayRun && !this.sink && !this.uOpen && !this.tools.size && this.pool.idleMs > 0) {
      this.idleTimer = setTimeout(() => { this.mayRun = false; this.armIdle(); }, this.pool.idleMs);
      this.idleTimer.unref?.();
    }
    if (this.busy) return;
    const left = this.left;
    if (this.finishing && !left.length && !this.unlisted) return void this.pool.close(this.scope, 'stopped', this);
    if (!(this.pool.idleMs > 0)) return;
    // 예약이 남아 있으면 그 시각까지 두고, 지나면 그때부터 쉰 시간을 새로 셉니다(잠자던 Mac 이 깨어나 밀린 예약을 실행할 틈).
    this.idleTimer = left.length
      ? setTimeout(() => { this.flushBoard(); this.armIdle(); }, Math.min(...left.map((c) => c.until - this.pool.now()), DAY_MS)) // setTimeout 은 약 24일을 넘기면 곧바로 울림
      : setTimeout(() => this.pool.close(this.scope, 'idle', this), this.pool.idleMs);
    this.idleTimer.unref?.();
  }

  close(why = 'close') {
    if (this.closed) return;
    this.why = why;
    this.closed = true;
    clearTimeout(this.idleTimer);
    this.chan.close();
    try { this.q?.close?.(); } catch {}
    this.ac.abort(why);
  }

  end(error) {
    const was = this.closed;
    this.closed = true;
    clearTimeout(this.idleTimer);
    this.chan.close();
    if (!this.ac.signal.aborted) this.ac.abort('ended');
    if (this.pool.hosts.get(this.scope) === this) this.pool.hosts.delete(this.scope);
    clearTimeout(this.boardTimer);
    this.boardTimer = null;
    if (this.tasks.length || this.board.length || this.crons.length) {
      this.tasks = []; this.board = []; this.crons = [];
      const next = this.pool.get(this.scope); // 옵션을 바꿔 다시 연 세션이 이미 있으면 그 판으로
      if (next) next.flushBoard(); else try { this.pool.onTasks(this.scope, []); } catch {}
    }
    const err = error || new Error(was ? t('agents.live.closing') : t('agents.live.ended'));
    if (this.why) err.closedBy = this.why;
    this.reads.tell(this.reads.ids, 'unknown'); // 읽었다는 말을 듣기 전에 끝남(차례가 끝났다고 알리기 전에)
    const sink = this.sink;
    this.sink = null;
    this.sent = [];
    this.buffer = [];
    this.backgroundOwners.clear();
    this.uOpen = false;
    try { sink?.fail(err); } catch {}
    try { this.pool.onClosed(this.scope, this.why || (error ? 'error' : 'ended')); } catch {}
  }
}

export class ClaudeLive {
  // idle(scope): 받을 곳이 없을 때 쓸 범위 단위의 승인·되돌리기 보관·입력 폼 함수({ askApproval, onEdit, onElicit, roomAllowed }), 없으면 묻지 않고 거절
  constructor({ idleMs = LIVE_IDLE_MS, maxOpen = LIVE_MAX_OPEN, idle = null, onTasks = () => {}, onUnprompted = () => {}, onIdleCompact = () => {}, onSuggestion = () => {}, onClosed = () => {}, onTook = () => {}, now = Date.now, boardMs = BOARD_FLUSH_MS, modeMs = MODE_MS, owner = () => '', mayStart = () => true, stoppedCrons = () => [], saveStopped = () => {}, picked = () => null, onPlan = () => {} } = {}) {
    this.idleMs = idleMs;
    this.boardMs = boardMs;
    this.modeMs = modeMs;
    this.owner = owner; // 지금 로그인한 계정(그 세션을 연 계정과 같은지 견줌)
    this.mayStart = mayStart; // (scope) 예약이 울렸을 때 차례를 시작해도 되는지
    this.stoppedCrons = stoppedCrons; // (sessionId) → 그 세션에서 사람이 멈춘 예약 [{ id, prompt }]
    this.saveStopped = saveStopped; // (sessionId, list)
    this.picked = picked; // (scope) 그 대화에서 지금 고른 값(aiOptions), 모르면 null
    this.onPlan = onPlan; // (scope, mode) 계획을 승인하며 고른 승인 방식
    this.maxOpen = maxOpen;
    this.idle = idle;
    this.onTasks = onTasks;
    this.onUnprompted = onUnprompted;
    this.onIdleCompact = onIdleCompact;
    this.onSuggestion = onSuggestion;
    this.onClosed = onClosed;
    this.onTook = onTook; // (scope, { own, began, repeat } | { empty } | { from }) 차례가 끝나며 백그라운드 작업의 끝남 알림을 받아 감
    this.now = now;
    this.hosts = new Map(); // 범위 → Host
    this.ending = new Set(); // 닫았지만 아직 끝나지 않은 세션(closeAndWait)
  }

  get(scope) {
    const h = this.hosts.get(scope);
    return h && !h.closed ? h : null;
  }

  /**
   * 그 범위의 열린 세션을 쓰거나 새로 엽니다. → { host, restarted: 다시 열며 멈춘 백그라운드 작업 수 }
   * - 이어 갈 세션이 다르면(새 세션·되감기·다른 세션) 닫고 새로 엽니다.
   * - 실행 옵션(sig: 모델·승인 방식을 뺀 모양)이 다르면 닫고 새로 엽니다. 모델·승인 방식만 다르면 열린 채로 바꿉니다(setModel·setPermissionMode).
   */
  async ensure(scope, options) {
    const h = this.get(scope);
    if (h) h.starting = true;
    try { return await this.open(scope, options); } finally { if (h) h.starting = false; }
  }

  async open(scope, { sig, rest = '', sessionId = '', model = '', permissionMode = '', tune = null, foreign = false, start }) {
    let h = this.get(scope);
    if (h) { await h.tuning; h = this.get(scope); }
    // 이 요청이 준비되는 사이 더 좁은 방식을 골랐으면 그 방식으로 맞춥니다.
    const picked = () => { const p = tune ? this.picked(scope) : null; return p ? tune(p).permissionMode : permissionMode; };
    const target = () => (widerMode(permissionMode, picked()) ? picked() : permissionMode);
    let restarted = 0;
    let deferred = false;
    let kept = {}; // 같은 세션을 이어 열면 Claude Code 가 예약을 되살림: 새 목록이 올 때까지 이어 붙듦
    if (h && h.sink) throw Object.assign(ownError(t('agents.live.busy')), { code: 'live_busy' });
    const sameSession = h && (sessionId ? h.sessionId === sessionId : !h.sessionId);
    if (h && sameSession && h.sig !== sig && h.busy) {
      // 실행 옵션만 바뀌었는데 백그라운드 작업·받아 갈 차례가 있으면 지금 닫지 않고(그것을 잃지 않게) 쉴 때 다시 엽니다.
      h.pendingSig = sig;
      deferred = beyondMode(h.sig) !== beyondMode(sig);
    } else if (h && (!sameSession || h.sig !== sig)) {
      restarted = h.tasks.length;
      if (sameSession) kept = { crons: h.crons, made: h.made };
      this.close(scope, sameSession ? 'options' : 'session', h);
      h = null;
    }
    if (h) {
      // 닫으면 하던 일이 함께 끝나요. 지금보다 좁히지 못한 때만 꼭 닫고, 넓히지 못했거나 모델을 못 바꾼 것은 쉴 때 다시 열어 맞춥니다.
      const later = (e) => {
        if (h.closed || !h.busy || widerMode(h.widest, target())) throw e;
        appLog.warn('claude', '열어 둔 세션의 모델·승인 방식을 바꾸지 못했어요. 하던 일이 끝난 뒤 다시 열어 맞춰요', e); // hangul-ok: log line, not shown
      };
      try {
        let failed = null;
        try { if (h.model !== model) await h.q.setModel?.(model || undefined); h.model = model; } catch (e) { failed = e; }
        let held = null;
        try {
          for (let mode = target(); mode && (h.permissionMode !== mode || h.late.size); mode = target()) { h.aim = mode; await h.send(mode); await h.tuning; }
        } catch (e) { held = e; }
        if (h.closed) throw new Error('closed');
        if (held) {
          later(held);
          h.foreign = foreign;
          h.pickedMode = picked();
          if (!h.skips) deferred = true;
          else if (widerMode('default', h.permissionMode)) await h.send('default').catch(() => { deferred = true; }); // 앱에 묻지 않는 방식(계획 등)에서는 대신 답할 수 없음
        }
        if (failed) { later(failed); deferred = true; }
        if (h.closed) throw new Error('closed');
      } catch (e) {
        appLog.warn('claude', '열어 둔 세션의 모델·승인 방식을 바꾸지 못해 다시 열어요', e); // hangul-ok: log line, not shown
        restarted = h.tasks.length;
        deferred = false; // 다시 열면 모두 적용됨
        kept = { crons: h.crons, made: h.made };
        this.close(scope, 'options', h);
        h = null;
      }
    }
    if (!h) {
      h = new Host(this, scope, { sig, rest, sessionId, model, permissionMode: target(), start });
      Object.assign(h, kept);
      h.stopped = (sessionId ? this.stoppedCrons(sessionId) : []).map((c) => (c.cut ? { ...c, cut: 'past' } : c));
      this.hosts.set(scope, h);
      this.trim(scope);
    }
    h.tune = tune;
    h.foreign = foreign;
    h.pickedMode = picked();
    h.aim = h.permissionMode;
    // 이 요청이 가장 새로 고른 값으로 돎. 준비되는 사이 모델·생각 강도를 또 골랐으면 이 차례 뒤에 적용합니다.
    h.want = h.chosen && (h.chosen.model !== model || (h.chosen.rest === rest && h.chosen.sig !== sig)) ? { ...h.chosen, permissionMode: undefined } : null;
    h.chosen = null;
    return { host: h, restarted, deferred };
  }

  openScopes() { return [...this.hosts.keys()].filter((scope) => this.get(scope)); }

  /** 그 범위의 열린 세션에 새로 고른 값을 적용합니다(Host.retune). modeOnly: 승인 방식만(모델 목록을 기다리지 않게) · again: 이 대화에서 고름 */
  async retune(scope, aiOptions, { modeOnly = false, again = false } = {}) {
    const h = this.get(scope);
    if (h?.tune) await h.retune({ ...h.tune(aiOptions), modeOnly, again });
  }

  /** 그 범위의 세션을 연 계정이 지금 로그인한 계정인지(열린 세션이 없으면 true) */
  sameOwner(scope) {
    const h = this.get(scope);
    return !h || h.owner === this.owner();
  }

  // 열린 세션 전체가 maxOpen 을 넘으면 가장 오래 쉰 것부터 닫습니다. 일하는 중·백그라운드 작업·받아 갈 차례·남은 예약이 있는 것은 닫지 않습니다(그때는 넘친 채로 둠).
  trim(keep) {
    const open = [...this.hosts.values()].filter((h) => !h.closed);
    const spare = open.filter((h) => h.scope !== keep && !h.busy && !(h.heldUntil > this.now())).sort((a, b) => a.lastUsed - b.lastUsed);
    let n = open.length;
    while (n > this.maxOpen && spare.length) { this.close(spare.shift().scope, 'trim'); n -= 1; }
  }

  /** 그 세션에 새 예약을 더 둘 수 있는지: 예약이 남은 세션은 상한을 넘어도 닫지 않으므로, 그런 세션이 이미 상한만큼이면 받지 않습니다. */
  canHold(host) {
    return host.left.length > 0 || [...this.hosts.values()].filter((h) => h !== host && !h.closed && h.heldUntil > this.now()).length < this.maxOpen;
  }

  close(scope, why = 'close', only = null) {
    // 그 대화가 이 범위를 떠나면(끝냄·다른 작업으로 바꿈·옮김·연결 끊김) 다음 요청 제안도 함께 지워요. 열어 둔 세션이 쉬다 먼저 닫혔어도 같아요
    if (LEAVES.has(why)) { try { this.onSuggestion(scope, ''); } catch {} }
    const h = this.hosts.get(scope);
    if (!h || (only && h !== only)) return false;
    this.hosts.delete(scope);
    h.close(why);
    this.ending.add(h);
    const gone = () => this.ending.delete(h);
    Promise.resolve(h.loop).then(gone, gone);
    return true;
  }

  closeAll(why = 'close') {
    for (const scope of [...this.hosts.keys()]) try { this.close(scope, why); } catch (e) { appLog.warn('claude', '세션 하나를 닫지 못했어요', e); } // hangul-ok: log line, not shown
  }

  /** 그 범위의 세션을 닫으면 잃는 것이 있는지(일하는 중·백그라운드 작업·받아 갈 차례) */
  busy(scope) {
    return !!this.get(scope)?.busy;
  }

  /** 그 세션 번호를 열어 둔 범위의 세션이 닫으면 잃는 것이 있는지 */
  busySession(sessionId) {
    const scope = this.holder(sessionId);
    return scope !== undefined && this.busy(scope);
  }

  /** 그 세션을 다른 곳으로 넘기면 멈추는 일이 있는지(일하는 중·백그라운드 작업·남은 되풀이) */
  holdsWork(sessionId) {
    return this.busySession(sessionId) || this.repeats(this.holder(sessionId)) > 0;
  }

  /** 닫으면 잃는 것이 있는 범위들(일하는 중·백그라운드 작업·받아 갈 차례). 홈 목록이 이 범위의 세션을 "일하는 중"으로 보입니다. */
  busyScopes() {
    return [...this.hosts].filter(([, h]) => h.busy).map(([scope]) => scope);
  }
  /** 그 가운데 차례가 도는 범위들(백그라운드 작업만 남은 것은 빼고) */
  workingScopes() {
    return [...this.hosts].filter(([, h]) => h.working).map(([scope]) => scope);
  }

  /**
   * 그 세션 번호를 열어 둔 범위들(또는 scope 범위)을 닫고, 닫은 것이 모두 끝날 때(Claude Code 의 출력이 닫혀 읽기가 끝남)를 알리는 약속을 돌려줍니다.
   * 정리(삭제)할 때 끝나기 전에 세션 파일을 지우면, 끝나던 프로세스가 마지막 줄을 다시 써서 파일이 되살아날 수 있습니다.
   */
  closeAndWait({ sessionId = '', scope } = {}, why = 'manage') {
    const mine = (h) => (sessionId && h.sessionId === sessionId) || (scope !== undefined && h.scope === scope);
    const ends = [...this.ending].filter(mine).map((h) => h.loop); // 이미 닫는 중인 것도 끝나야 함
    for (const [s, h] of [...this.hosts]) {
      if (!mine(h)) continue;
      ends.push(h.loop);
      this.close(s, why, h);
    }
    return Promise.all(ends).then(() => ends.length);
  }

  /** 그 세션 번호를 열어 둔 범위들을 닫습니다(홈에서 보관·삭제할 때). */
  closeSession(sessionId, why = 'manage') {
    let n = 0;
    for (const [scope, h] of [...this.hosts]) if (sessionId && h.sessionId === sessionId && this.close(scope, why, h)) n += 1;
    return n;
  }

  /** 그 세션을 열어 둔 범위(없으면 undefined) */
  holder(sessionId) {
    for (const [scope, h] of this.hosts) if (!h.closed && sessionId && h.sessionId === sessionId) return scope;
    return undefined;
  }

  tasks(scope) {
    return (this.get(scope)?.tasks || []).map((t) => ({ ...t }));
  }

  /** 그 범위의 작업판(화면에 보내는 모양) */
  board(scope) {
    return this.get(scope)?.rows() || [];
  }

  /** 그 범위에 남은 예약의 수(되풀이). 일하는 중(busy)은 아니지만 세션을 닫으면 멈춥니다. */
  repeats(scope) {
    return this.get(scope)?.left.length || 0;
  }

  /** 그 범위의 예약 하나를 멈춥니다. → 그 예약이 있었는지 */
  stopCron(scope, id) {
    return !!this.get(scope)?.stopCron(id);
  }

  /** 그 범위에 남은 예약을 모두 멈춥니다. */
  stopRepeats(scope) {
    for (const c of this.get(scope)?.left || []) this.stopCron(scope, c.id);
  }

  /** 그 범위의 세션이 받은 마지막 한도 알림({ resetAt, kind, at }) 또는 null */
  limitOf(scope) {
    const l = this.get(scope)?.limit;
    return l ? { ...l } : null;
  }
}

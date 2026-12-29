// 이어 여는 동안 앱이 잠깐 멈춘 Codex 목표의 기록(멈추고 켜는 것은 codex.mjs holdGoal·releaseGoal).
// 말이 시작되지 못했거나(오류·멈춤) ! 명령만 쓰고 앱을 끄면 목표가 멈춘 채 남으므로, 껐다 켠 뒤의 다음 말에서도 다시 켜게 앱 데이터 폴더에 적어요.
//   codex-goals.json { "<스레드>": [처음, 끝] }: 앱이 멈춘 목표의 updatedAt(초)이 드는 때. 비밀값 없음
// 그 밖의 때에 바뀐 목표는 사람이 다른 앱에서 멈추거나 바꾼 것이라 켜지 않아요. 멈춘 동안에는 Codex 가 updatedAt 을 바꾸지 않아요(0.180.0 state/src/runtime/goals.rs, 사용량은 진행 중인 목표에만 더함).
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import * as appLog from '../appLog.mjs';

const MAX = 200; // 넘으면 오래전에 적은 것부터 버림
const REACH = 30; // 답을 받지 못한 요청이 그 뒤에 닿을 수 있는 초(CODEX_TIMEOUTS.infoMs 보다 길게)
let file = ''; // 정하지 않으면(시험) 메모리에만
let held = new Map();

const read = () => { try { return Object.entries(JSON.parse(readFileSync(file, 'utf8'))).filter(([, v]) => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite)); } catch { return []; } };
function write() {
  if (!file) return;
  try {
    writeFileSync(`${file}.tmp`, JSON.stringify(Object.fromEntries(held)), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  } catch (e) { appLog.warn('codex', '멈춰 둔 목표를 적지 못했어요', e); } // hangul-ok: log line, not shown
}
function put(threadId, range) {
  held.delete(threadId);
  held.set(threadId, range);
  if (held.size > MAX) held.delete(held.keys().next().value);
  write();
}

/** 적어 둘 파일을 정하고 앞서 적은 것을 읽어요(메인 프로세스가 앱을 켤 때 한 번) */
export function configureCodexGoals(path) {
  file = path || '';
  held = new Map(file ? read() : []);
}
export const goalNoted = (threadId) => held.has(threadId);
/** 앱이 멈춰 둔 그대로인 목표인지 */
export function goalHeld(threadId, goal) {
  const [from, to] = held.get(threadId) || [];
  return goal?.status === 'paused' && goal.updatedAt >= from && goal.updatedAt <= to;
}
/** 멈추기 전에 먼저 적고(답을 받기 전에 멈추거나 앱이 꺼져도 남게), 답을 받으면 그 updatedAt 으로 좁혀요 */
export function noteGoal(threadId, updatedAt) {
  const now = Math.floor(Date.now() / 1000);
  if (updatedAt === undefined) put(threadId, [now, now + REACH]);
  else if (Number.isFinite(updatedAt)) put(threadId, [updatedAt, updatedAt]);
}
export const forgetGoal = (threadId) => { if (held.delete(threadId)) write(); };

const ASKS = new Set(['turn/start', 'turn/steer', 'review/start', 'thread/compact/start', 'thread/shellCommand']); // 앱이 차례를 시키거나 도는 차례에 말을 넣는 요청
const GIVEN = new Set(['userMessage', 'enteredReviewMode', 'contextCompaction']); // 시킨 차례에 드는 항목(목표가 이어 가는 차례에는 사람 말 항목이 없음)
/**
 * app-server 하나에서 진행 중인 목표가 스스로 시작한 차례를 가려요. Codex 는 차례의 까닭을 알려 주지 않아, 앱이 시키지 않았는데 시작된 것만 목표의 것으로 봐요.
 * 확실하지 않으면 시킨 것으로 둬요(사람이 시킨 차례를 끊지 않게)
 */
export class GoalTurns {
  active = new Set(); // 목표가 진행 중인 스레드
  own = new Map(); // 스레드 → 스스로 시작해 도는 차례
  asked = new Map(); // 앱이 시킨 스레드 → 'sent' 답을 기다림 · 'turn' 그 차례가 끝날 때까지
  later = new Map(); // 스레드 → 지금 도는 차례가 끝나면 할 일(codex.mjs cutGoalTurn). 새로 시킨 말이 있으면 버려요
  wide = new Map(); // 스레드 → 범위를 좁히기 전에 시작한 넓은 차례가 아직 돌 수 있음 { turn: 그 차례(모르거나 스스로 끝났으면 ''. 소식을 못 들은 다음 차례도 넓을 수 있음), opened: 그때의 범위 }. 끊긴 것을 보거나, 다음 말이 Codex 에 물어 쉬는 것을 보면 지워요(codex.mjs endWideTurn)
  cutting = new Map(); // 스레드 → 지금 좁히고 끊는 고리의 표(cutGoalTurn). 새 말이 오면 지워서 그만두게 해요
  /** 이 스레드에 새 말이 옴: 앞선 말이 하던 좁히기를 그만둬요(새로 고른 방식보다 늦게 닿지 않게). 범위는 이제 그 말이 정해요 */
  said(threadId) { this.later.delete(threadId); this.cutting.delete(threadId); }
  goal(threadId, goal) { this.active[goal?.status === 'active' ? 'add' : 'delete'](threadId); }
  /** 앱이 보내는 요청마다. 돌려주는 함수에 그 답을 넣어요(오류면 null, 답을 듣지 못했으면 없이: 뒤늦게 시작할 수 있어 시킨 것으로 둠) */
  sent(method, threadId) {
    if (['thread/goal/get', 'thread/goal/set'].includes(method)) return (r) => { if (r) this.goal(threadId, r.goal); };
    if (!threadId || !ASKS.has(method)) return () => {};
    this.later.delete(threadId);
    const ask = (step) => { this.own.delete(threadId); if (step) this.asked.set(threadId, step); else this.asked.delete(threadId); };
    ask('sent');
    return (r) => ask(r === null ? '' : 'turn');
  }
  /** app-server 의 알림마다 */
  note(method, { threadId, turn, item, goal } = {}) {
    if (method === 'turn/started' && !this.asked.has(threadId)) this.own.set(threadId, turn?.id);
    if (method.startsWith('item/') && GIVEN.has(item?.type)) this.own.delete(threadId);
    if (method === 'turn/completed') {
      this.own.delete(threadId);
      const wide = this.wide.get(threadId);
      if (turn?.status === 'interrupted') this.wide.delete(threadId); else if (wide) wide.turn = '';
      if (this.asked.get(threadId) === 'turn') this.asked.delete(threadId);
      const then = this.later.get(threadId);
      this.later.delete(threadId);
      then?.();
    }
    if (method === 'thread/goal/updated') this.goal(threadId, goal);
    if (method === 'thread/goal/cleared') this.goal(threadId);
  }
}

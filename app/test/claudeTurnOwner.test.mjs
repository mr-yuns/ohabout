// 이 result 가 아직 기다리는 내 말의 것인지 가리는 한 규칙(claudeLive.mjs turnTracker): 열어 둔 세션과 한 번 실행, 기다림의 끝, 멈추기. 실제 AI 를 부르지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STEER_GRACE_MS, TURN_QUIET_MS, turnTracker } from '../electron/ai/claudeLive.mjs';

// 기다림의 끝만 짧게(60초 → 80ms, 5분 → 200ms, 멈춘 뒤 세션을 닫기까지 5초 → 150ms). 5분에 다시 시도할 때까지의 시간을 더한 것도 같이 줄여요.
const real = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...a) => real(fn, ms === STEER_GRACE_MS ? 80 : ms >= TURN_QUIET_MS ? 200 : ms === 5e3 ? 150 : ms, ...a);
const { startLoop, tick } = await import('./support/loopHarness.mjs');
const { runClaude, setClaudeDepsForTest } = await import('../electron/ai/claude.mjs');

const LIMIT = "You've hit your limit · resets 3:40am";
const notice = (x) => ({ type: 'result', subtype: 'success', is_error: false, num_turns: 0, result: '', queued_turn_count: 0, origin: { kind: 'task-notification' }, ...x });
const answer = (text, x) => ({ type: 'result', subtype: 'success', is_error: false, result: text, num_turns: 1, queued_turn_count: 0, ...x });
const said = (text) => ({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
const rows = (logs, key) => logs.filter(([s, e]) => s === key && ['ai', 'error'].includes(e.type)).map(([, e]) => [e.type, e.text ?? '', !!e.stopped]);

/** 한 번 답을 받아 열린 세션에 새 말을 보내고, 답하지 않은 채로 둠 */
async function asked(s, text = '지금 뭐 해?') {
  const key = await s.talk();
  s.state.hold = true;
  s.logs.length = 0;
  const q = s.made[0];
  const done = s.say(key, text);
  done.catch(() => {});
  for (let i = 0; i < 100 && q.prompts < 2; i += 1) await tick();
  return { key, q, done };
}
const live = (name, fn) => test(name, async () => { const s = startLoop({ crons: [] }); try { await fn(s, await asked(s)); } finally { s.done(); } });

live('알림이 시작한 차례가 내 말까지 받아 처리하다 한도로 끝나면, 빈 답이 아니라 한도로 알림', async (s, { key, q }) => {
  q.emit(notice({ is_error: true, num_turns: 2, result: LIMIT, user_message_uuids: [q.last], user_message_uuid: q.last }));
  await tick(60);
  assert.deepEqual(rows(s.logs, key).map((r) => r[0]), ['error']);
  assert.ok(s.logs.find(([k, e]) => k === key && e.type === 'error')[1].limit);
});

live('빈 알림 뒤 내 차례가 시작되기를 기다리는 사이 멈추면 멈춤으로 남음', async (s, { key, q }) => {
  q.emit(notice());
  await tick(10);
  s.orch.abortJob(key);
  await tick(120);
  assert.deepEqual(rows(s.logs, key).map((r) => [r[0], r[2]]), [['error', true]]);
});

live('기다리는 사이 멈췄는데 result 없이 "취소했다"는 답만 오면, 세션을 닫지 않고 바로 멈춤', async (s, { key, q, done }) => {
  q.interrupt = async () => ({ cancelled: [q.last] });
  q.emit(notice());
  await tick(10);
  s.orch.abortJob(key);
  await Promise.race([done.catch(() => {}), tick(1000)]);
  await tick(20);
  assert.deepEqual([rows(s.logs, key).map((r) => [r[0], r[2]]), q.closed], [[['error', true]], false]);
});

test('스스로 시작한 차례가 도는 중에 붙은 내 말을 멈추면 바로 멈춤으로 끝나고, 세션(백그라운드 작업·되풀이)은 닫히지 않음', async () => {
  for (const [order, before] of [['result 먼저', true], ['답 먼저', true], ['result 없음', true], ['result 먼저', false], ['답 먼저', false]]) { // before: 내 말이 닿기 전에 이미 돌던 차례
    const s = startLoop({ crons: [] });
    try {
      const key = await s.talk();
      s.state.hold = true;
      s.logs.length = 0;
      const q = s.made[0];
      const cut = () => q.emit(notice({ subtype: 'error_during_execution', num_turns: 1 })); // 끊긴 차례의 것이라 내 말의 번호가 없음
      q.interrupt = async () => {
        if (order === 'result 먼저') cut();
        else if (order === '답 먼저') setTimeout(cut, 30);
        return { still_queued: [], cancelled: [q.last] };
      };
      const c = await s.orch.solo.prepare(key);
      if (before) q.emit(said('가 담당이 끝났어요'));
      s.orch.solo.chat(c, '이것도 해 줘').catch(() => {});
      for (let i = 0; i < 100 && q.prompts < 2; i += 1) await tick();
      if (!before) { q.emit(said('가 담당이 끝났어요')); await tick(10); }
      s.orch.abortJob(key);
      await tick(100);
      assert.deepEqual(rows(s.logs, key).map((r) => [r[0], r[2]]), [['error', true]], order);
      await tick(200);
      assert.equal(q.closed, false, order);
      s.state.hold = false;
      s.logs.length = 0;
      await s.say(key, '다시');
      await tick(40);
      assert.deepEqual([rows(s.logs, key).at(-1), s.made.length], [['ai', '답', false], 1], `${order}: 같은 세션으로 이어 씀`);
    } finally { s.done(); }
  }
});

/** 내 말이 시작되기 전에 멈춤: 그 말은 취소되고, 도는 차례가 없어 result 는 오지 않음 */
async function cancelled(s, { key, q }) {
  q.interrupt = async () => ({ still_queued: [], cancelled: [q.last] });
  s.orch.abortJob(key);
  await tick(60);
  assert.deepEqual([rows(s.logs, key).map((r) => [r[0], r[2]]), q.closed], [[['error', true]], false]);
  s.logs.length = 0;
}
/** 새 말을 보내고 Claude Code 에 닿을 때까지 기다림(답은 하지 않음) */
async function again(s, { key, q }, text = '다시') {
  const n = q.prompts;
  s.say(key, text).catch(() => {});
  for (let i = 0; i < 100 && q.prompts <= n; i += 1) await tick();
}

live('시작하기 전에 멈춘 직후 끝난 백그라운드 작업의 답은 버리지 않음', async (s, a) => {
  await cancelled(s, a);
  a.q.emit(said('가 담당이 끝났어요'));
  a.q.emit(notice({ num_turns: 1, result: '가 담당이 끝났어요' }));
  await tick(80);
  assert.deepEqual(rows(s.logs, a.key), [['ai', '가 담당이 끝났어요', false]]);
});

live('시작하기 전에 멈춘 직후 보낸 새 말의 답은 번호가 있으면 남음', async (s, a) => {
  await cancelled(s, a);
  s.state.hold = false;
  await s.say(a.key, '다시');
  await tick(40);
  assert.deepEqual(rows(s.logs, a.key), [['ai', '답', false]]);
});

live('시작하기 전에 멈춘 직후 보낸 새 말이 한도로 끝나면 오류가 남음', async (s, a) => {
  await cancelled(s, a);
  await again(s, a);
  a.q.emit(answer(LIMIT, { is_error: true, user_message_uuids: [a.q.last] }));
  await tick(60);
  assert.deepEqual(rows(s.logs, a.key).map((r) => r[0]), ['error']);
});

live('시작하기 전에 멈춘 직후 보낸 새 말의 result 에 번호가 없어도 끝남', async (s, a) => {
  await cancelled(s, a);
  await again(s, a, '/정리');
  a.q.emit({ type: 'result', subtype: 'success', result: '정리했어요', num_turns: 0, queued_turn_count: 0 });
  await tick(80);
  assert.equal(s.orch.running.has(a.key), false);
});

for (const [name, start] of [
  ['내용이 온', async (q) => q.emit(said('가 담당이 끝났어요'))],
  ['시작만 알린', async (q) => q.emit({ type: 'system', subtype: 'init', tools: [] })],
  ['예약이 막 울린', async (q) => { await q.hook('UserPromptSubmit', { prompt: '배포를 확인해', source: 'loop_wakeup' }); }],
]) live(`스스로 시작한 차례(${name} 것)를 멈춘 뒤 새 말을 보내면, 끊긴 차례의 늦은 result 만 버리고 번호 없는 새 말의 result 로 끝남`, async (s, a) => {
  await start(a.q);
  await tick(20);
  await cancelled(s, a);
  await again(s, a, '/정리');
  if (name !== '내용이 온') { a.q.emit(notice({ subtype: 'error_during_execution', num_turns: 1 })); await tick(40); assert.equal(s.orch.running.has(a.key), true); }
  a.q.emit({ type: 'result', subtype: 'success', result: '정리했어요', num_turns: 0, queued_turn_count: 0 });
  await tick(80);
  assert.equal(s.orch.running.has(a.key), false);
  assert.deepEqual(rows(s.logs, a.key).filter((r) => r[0] === 'error'), []);
});

for (const [name, start] of [
  ['시작만 알린', async (q) => q.emit({ type: 'system', subtype: 'init', tools: [] })],
  ['예약이 막 울린', async (q) => { await q.hook('UserPromptSubmit', { prompt: '배포를 확인해', source: 'loop_wakeup' }); }],
]) live(`아직 내용이 없는 스스로 시작한 차례(${name} 것)를 멈추면, 뒤늦은 끊김 result 가 오류 줄을 더 남기지 않음`, async (s, a) => {
  await start(a.q);
  await tick(20);
  await cancelled(s, a);
  a.q.emit(notice({ subtype: 'error_during_execution', num_turns: 1 }));
  await tick(80);
  assert.deepEqual(rows(s.logs, a.key), []);
});

live('도는 내 말은 두고 이어 넣은 말만 취소됐으면, 도는 차례의 result 까지 기다려 멈춤', async (s, { key, q }) => {
  q.emit(said('하는 중'));
  await tick(10);
  const first = q.last;
  await s.orch.solo.steer(key, '이것도');
  for (let i = 0; i < 100 && q.last === first; i += 1) await tick();
  assert.notEqual(q.last, first);
  q.interrupt = async () => ({ cancelled: [q.last] });
  s.orch.abortJob(key);
  await tick(60);
  assert.deepEqual(rows(s.logs, key), []);
  q.emit(answer('', { subtype: 'error_during_execution', user_message_uuids: [first] }));
  await tick(40);
  assert.deepEqual([rows(s.logs, key).map((r) => [r[0], r[2]]), q.closed], [[['error', true]], false]);
});

live('빈 알림 뒤 내 차례가 도는 중이라는 신호(시작·다시 시도)가 이어지면, 답이 올 때까지 기다림', async (s, { key, q }) => {
  q.emit(notice());
  q.emit(notice());
  await q.hook('UserPromptSubmit', { prompt: '지금 뭐 해?', source: 'sdk' });
  for (let i = 0; i < 10; i += 1) {
    q.emit(i ? { type: 'system', subtype: 'api_retry', attempt: i, max_retries: 10, retry_delay_ms: 30000, error_status: 529, error: 'overloaded' } : { type: 'system', subtype: 'init', tools: [] });
    await tick(30);
  }
  assert.deepEqual(rows(s.logs, key), []);
  q.emit(said('작업 공간'));
  q.emit(answer('작업 공간', { user_message_uuids: [q.last] }));
  await tick(60);
  assert.deepEqual(rows(s.logs, key), [['ai', '작업 공간', false]]);
});

live('빈 알림 뒤 아무 신호도 없으면 영영 기다리지 않고, 빈 답이 아니라 답을 받지 못했다고 알림. 세션은 그대로 이어 씀', async (s, { key, q }) => {
  q.emit(notice());
  await tick(120);
  assert.deepEqual(rows(s.logs, key), [], '이어 넣은 말을 기다리는 60초로 끝내지 않음');
  await tick(160);
  const got = rows(s.logs, key);
  assert.equal(got.length, 1);
  assert.equal(got[0][0], 'error');
  assert.match(got[0][1], /답을 받지 못했어요/);
  s.state.hold = false;
  s.logs.length = 0;
  await s.say(key, '다시');
  await tick(40);
  assert.deepEqual([rows(s.logs, key), s.made.length, q.closed], [[['ai', '답', false]], 1, false]);
});

live('번호를 돌려주지 않는 판에서 알림의 차례가 내 말까지 답했으면, 그 답으로 끝남', async (s, { key, q }) => {
  q.emit(said('둘 다 했어요'));
  q.emit(notice({ num_turns: 1, result: '둘 다 했어요', queued_turn_count: undefined }));
  await tick(280);
  assert.deepEqual(rows(s.logs, key), [['ai', '둘 다 했어요', false]]);
});

live('알림에 한 답 뒤에 빈 알림이 더 와도 같은 글이 두 번 들어가지 않음', async (s, { key, q }) => {
  q.emit(said('가 끝났어요'));
  q.emit(notice({ num_turns: 1, result: '가 끝났어요' }));
  q.emit(notice());
  q.emit(said('내 답'));
  q.emit(answer('내 답', { user_message_uuids: [q.last] }));
  await tick(60);
  const [[, text]] = rows(s.logs, key);
  assert.equal(text.split('가 끝났어요').length - 1, 1);
  assert.match(text, /내 답/);
});

live('출처·번호가 없는 result(/compact, 옛 Claude Code)는 앞에 빈 알림이 있어도 바로 끝남', async (s, { key, q, done }) => {
  q.emit(notice());
  q.emit(answer('', { num_turns: 0 }));
  await Promise.race([done, tick(60)]);
  assert.equal(rows(s.logs, key).length, 1);
  assert.equal(rows(s.logs, key)[0][0], 'ai');
});

test('차례 가리기(순수): 번호 > 시작한 쪽 > 남은 수의 차례로 보고, 취소된 말은 더 기다리지 않음', () => {
  const t = turnTracker();
  t.add('u1');
  assert.deepEqual(t.onResult(notice()), { mine: false, done: false });
  assert.deepEqual([t.idle, t.answered], [true, false]);
  t.see({ type: 'system', subtype: 'init' });
  assert.equal(t.idle, false, '도는 중이라는 신호를 받음');
  t.add('u2');
  assert.deepEqual(t.onResult(notice({ user_message_uuids: ['u1'] })), { mine: true, done: false });
  assert.deepEqual([t.answered, t.drop(['u2'])], [true, true]);
  t.stop();
  const old = turnTracker(); // 옛 판: 출처·번호·남은 수가 모두 없음
  old.add('a');
  old.add('b');
  assert.deepEqual(old.onResult({ type: 'result' }), { mine: true, done: false });
  assert.deepEqual(old.onResult({ type: 'result' }), { mine: true, done: true });
});

// ---------- 한 번 실행하는 길(열어 두지 않은 세션)

/** 첫 말을 받으면 script(emit, uuid)대로 답함. 입력이 닫히면 실행이 끝남 */
async function once(script) {
  const query = ({ prompt }) => ({
    async *[Symbol.asyncIterator]() {
      const input = prompt[Symbol.asyncIterator]();
      const first = (await input.next()).value;
      const closed = input.next();
      for (const step of script(first.uuid)) { if (typeof step === 'number') await tick(step); else yield { session_id: 's1', ...step }; }
      await closed;
    },
  });
  const restore = setClaudeDepsForTest({ query, locate: async () => '/fake/claude', userMode: () => '', chrome: () => false, summariesUnset: () => false });
  const awake = setInterval(() => {}, 1000); // 기다림의 끝을 재는 타이머는 프로세스를 붙들지 않아서
  try { return await runClaude({ mode: 'chat', cwd: '/tmp', prompt: '부탁', system: '', askApproval: async () => 'deny', onSteer: () => {} }); } finally { clearInterval(awake); restore(); }
}

test('한 번 실행: 내 말을 접어 넣은 알림의 차례가 한도로 끝나면 한도로 알리고, 남의 차례의 오류로는 끝나지 않음', async () => {
  await assert.rejects(once((id) => [notice({ is_error: true, num_turns: 2, result: LIMIT, user_message_uuids: [id] })]), (e) => !!e.limit);
  const out = await once((id) => [notice({ is_error: true, num_turns: 1, result: LIMIT }), said('내 답'), answer('내 답', { user_message_uuids: [id] })]);
  assert.equal(out.text, '내 답');
});

test('한 번 실행: 빈 알림만 오고 내 답이 오지 않으면 빈 답으로 끝내지 않음', async () => {
  await assert.rejects(once(() => [notice()]), /답을 받지 못했어요/);
  const out = await once((id) => [notice(), { type: 'system', subtype: 'init', tools: [] }, 100, said('내 답'), answer('내 답', { user_message_uuids: [id] })]);
  assert.equal(out.text, '내 답');
});

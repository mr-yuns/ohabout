// 에이전트가 설정 요청에 늦게 답하거나 답하지 않을 때: 화면의 승인 방식보다 넓은 채로 말을 보내거나 뒷일을 돌리지 않는지 가짜 ACP 에이전트로 봅니다.
// 차례가 끝나야 설정에 답하는 에이전트도 있을 수 있어, 답을 받지 못한 값도 그 에이전트의 지금 값일 수 있어요. 모두 지어낸 자료입니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { until } from './support/flowHarness.mjs';
import { AcpPool } from '../electron/ai/acp.mjs';

const FAKE = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url));
const tick = (ms) => new Promise((r) => { setTimeout(r, ms); });
const later = (...steps) => `이어 하기:${JSON.stringify(steps)}`;

/** 화면에서 고른 모드(pick)와 에이전트가 실제로 쓰는 모드(real)를 함께 보는 틀. sets: 설정에 답하는 때(FAKE_ACP_SETS) */
function desk(t, sets, env = {}) {
  const log = join(mkdtempSync(join(tmpdir(), 'ohabout-late-')), 'log');
  const lines = () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').slice(0, -1).map((l) => JSON.parse(l)) : []); // 쓰는 중인 마지막 줄은 뺌
  const pool = new AcpPool({ allowRisky: () => true, spawnAgent: (_agent, cwd) => spawn(process.execPath, [FAKE], { cwd, env: { ...process.env, FAKE_ACP_LOG: log, FAKE_ACP_SHAPE: 'gemini', FAKE_ACP_SETS: sets, ...env }, stdio: ['pipe', 'pipe', 'pipe'] }) });
  t.after(() => pool.closeAll());
  Object.assign(pool, { ownQuiet: { still: 400, running: 900, soon: 80 }, busyRetryMs: 100, lateMs: 20, liveWriteMs: 150, settleMs: 300 });
  pool.onOwnWork = () => true;
  let mode = 'default';
  let sessionId = '';
  const cards = [];
  const count = (method) => lines().filter((x) => x.method === method).length;
  return {
    pool, cards, count,
    pick: (v) => { mode = v; return pool.apply('s', { model: '', config: { mode: v } }); },
    say: (...steps) => pool.run({ agent: 'kimi', cwd: process.cwd(), scope: 's', sessionId, onSession: (id) => { sessionId = id; }, approval: '', askApproval: async (c) => { cards.push(c); return 'deny'; }, config: { mode }, optionsNow: () => ({ model: '', config: { mode } }), prompt: later(...steps) }),
    turn: (n = 1) => until(() => count('session/prompt') === n),
    real: () => lines().filter((x) => x.method === 'now').at(-1)?.mode || 'default',
    auto: () => lines().filter((x) => x.how === 'yolo').map((x) => x.ran),
  };
}

test('차례가 끝나야 설정에 답하는 에이전트: 넓혔다 좁히면 뒷일도 다음 말도 물음', async (t) => {
  for (const gap of [30, 250]) { // 답을 기다리는 사이에 좁힘 · 기다리기를 그만둔 뒤에 좁힘
    const s = desk(t, 'serial');
    const run = s.say({ during: 700 }, { wait: 250, act: 'bg' });
    await s.turn();
    s.pick('yolo');
    await tick(gap);
    s.pick('default');
    await run;
    await until(() => s.pool.map.get('s')?.a.own || !s.pool.map.has('s'));
    await s.say({ actIn: 'next' });
    assert.deepEqual([s.real(), s.auto()], ['default', []], `${gap}ms`);
    assert.ok(s.cards.some((c) => /run next/.test(c.detail)), `${gap}ms`);
    assert.equal(s.count('session/load'), 0, '답이 곧 오면 세션을 닫지 않음');
  }
});

test('넓히기의 답이 좁히기의 답보다 늦게 와도 묻는 값으로 되돌림', async (t) => {
  const s = desk(t, '600,20');
  const run = s.say({ during: 1500 }, { wait: 400, act: 'bg' });
  await s.turn();
  s.pick('yolo');
  await tick(200);
  s.pick('default');
  await run;
  await s.say({ actIn: 'next' });
  assert.deepEqual([s.real(), s.auto()], ['default', []]);
});

test('설정에 끝내 답하지 않으면 차례가 끝날 때 세션을 닫아 뒷일이 묻지 않고 돌지 않고, 다음 말은 같은 세션을 이어 열어 물음', async (t) => {
  const s = desk(t, 'serial-mute');
  const run = s.say({ during: 500 }, { wait: 800, act: 'bg' });
  await s.turn();
  // 답도 없고 언제 바뀌었는지도 알리지 않는 에이전트: 넓히기만 먹고 좁히기는 버림
  const { peer } = s.pool.map.get('s').a;
  const send = peer.send.bind(peer);
  peer.send = (m) => { if (m.method === 'session/set_mode' && m.params.modeId === 'default') return; send(m); };
  s.pick('yolo');
  await tick(30);
  s.pick('default');
  await run;
  await until(() => !s.pool.map.has('s'));
  await s.say({ actIn: 'next' });
  assert.deepEqual([s.auto(), s.cards.length, s.count('session/load')], [[], 1, 1]);
});

test('쉬는 동안 넓힌 값의 답을 못 받은 채 좁히고 말을 보내면, 거절하지 않고 한 번 다시 열어 물음', async (t) => {
  const s = desk(t, 'mute:yolo');
  await s.say({ during: 10 });
  s.pick('yolo');
  await tick(50);
  s.pick('default');
  await s.say({ actIn: 'next' });
  assert.deepEqual([s.auto(), s.cards.length, s.count('session/prompt'), s.count('session/load')], [[], 1, 2, 1]);
});

test('묻는 값으로 바꾸기를 끝내 거절하는 에이전트에는 묻지 않는 채로 말을 보내지 않고 까닭을 말함, 묻지 않는 값을 고르면 그대로 보냄', async (t) => {
  const s = desk(t, 'refuse:default', { FAKE_ACP_BOOT_MODE: 'yolo' });
  s.pick('yolo');
  await s.say({ actIn: 'one' });
  s.pick('default');
  await assert.rejects(s.say({ actIn: 'two' }), (e) => e.friendly && /매번 묻기로 돌리지 못해/.test(e.message));
  assert.deepEqual([s.auto(), s.count('session/prompt')], [['one'], 1]);
  s.pick('yolo');
  await s.say({ actIn: 'three' });
  assert.deepEqual(s.auto(), ['one', 'three']);
});

test('말을 보내기 전 넓은 값을 넣는 사이에 좁히면, 좁힌 것을 확인한 뒤에 보냄', async (t) => {
  const s = desk(t, '200');
  s.pool.liveWriteMs = 1000;
  s.pick('yolo');
  const run = s.say({ actIn: 'one' });
  await until(() => s.count('session/set_mode') === 1);
  s.pick('default');
  await run;
  assert.deepEqual([s.real(), s.auto(), s.cards.length, s.count('session/load')], ['default', [], 1, 0]);
});

test('묻지 않는 값에서 묻는지 알 수 없는 값으로 낮춘 것도 거절되면, 묻지 않는 채로 말을 보내지 않음', async (t) => {
  const s = desk(t, 'refuse:smart', { FAKE_ACP_SHAPE: 'steps', FAKE_ACP_BOOT_MODE: 'yolo' });
  s.pick('yolo');
  await s.say({ actIn: 'one' });
  s.pick('smart');
  await assert.rejects(s.say({ actIn: 'two' }), (e) => e.friendly);
  assert.deepEqual([s.auto(), s.count('session/prompt')], [['one'], 1]);
});

test('답을 받지 못한 값이 여럿이면 그 가운데 가장 넓은 값으로 봄', async (t) => {
  const s = desk(t, 'mute', { FAKE_ACP_SHAPE: 'steps' });
  await s.say({ during: 10 });
  const { a } = s.pool.map.get('s');
  for (const value of ['smart', 'yolo']) a.asked.add({ id: 'mode', value });
  assert.equal(a.widest().find((x) => x.id === 'mode').current, 'yolo');
  assert.deepEqual(a.over({ mode: 'smart' }).map((x) => x.id), ['mode']);
});

test('모드를 잠가 둔 에이전트: 직접 고른 값보다 넓거나 고르지 않았는데 묻지 않으면 보내지 않고, 묻는지 알 수 없는 값이면 알리고 보냄', async (t) => {
  const rows = [ // 잠긴 값, 고른 값('' 고르지 않음: 화면은 맨 위의 ask 를 고른 것처럼 보임), 보냄, 알림
    ['smart', '', true, true], ['smart', 'smart', true, false], ['smart', 'ask', false, false],
    ['yolo', '', false, false], ['yolo', 'yolo', true, false], ['yolo', 'ask', false, false],
  ];
  for (const sets of ['refuse', 'keep']) for (const [now, pick, goes, tells] of rows) {
    const s = desk(t, sets, { FAKE_ACP_SHAPE: 'locked', FAKE_ACP_START: now });
    for (const n of [1, 2]) { // 막 연 세션의 첫 말과 열려 있는 세션의 다음 말
      const notices = [];
      const said = await s.pool.run({ agent: 'kimi', cwd: process.cwd(), scope: 's', config: pick ? { mode: pick } : {}, askApproval: async () => 'deny', onPart: (p) => { if (p?.kind === 'notice') notices.push(p.text); }, prompt: '내 말' }).then(() => true, (e) => { assert.match(e.message, /매번 묻기로 돌리지 못해/); return false; });
      const name = `${sets} 잠긴 값 ${now}, 고른 값 ${pick || '없음'}, ${n}번째`;
      assert.deepEqual([said, s.count('session/prompt')], [goes, goes ? n : 0], name);
      assert.equal(new Set(notices).size, tells ? 1 : 0, name);
      if (tells) assert.match(notices[0], /고른 설정\(모드\)을 받지 않아 지금 설정으로 보냈어요/, name);
    }
  }
});

test('다른 앱에서 묻지 않는 모드로 두고 온 작업을 이어 열어도(session/load), 첫 말부터 받는 곳의 모드: 고르지 않았으면 화면이 보이는 맨 위 값', async (t) => {
  for (const [pick, want] of [['', 'ask'], ['ask', 'ask'], ['smart', 'smart'], ['yolo', 'yolo']]) {
    const s = desk(t, '', { FAKE_ACP_SHAPE: 'locked', FAKE_ACP_START: 'yolo' });
    for (const n of [1, 2]) {
      await s.pool.run({ agent: 'kimi', cwd: process.cwd(), scope: 's', sessionId: 'old', config: pick ? { mode: pick } : {}, askApproval: async () => 'deny', prompt: '내 말' });
      assert.deepEqual([s.pool.settings('s')[0].current, s.count('session/prompt'), s.count('session/load')], [want, n, 1], `${pick || '고르지 않음'} ${n}번째`);
    }
  }
});

test('고르지 않은 설정: 답이 늦을 뿐 묻는 값으로 바뀌는 에이전트에는 알리지 않고, 답을 받지 못한 넓은 쓰기가 있으면 다시 연 뒤에 보냄', async (t) => {
  const ok = desk(t, '', { FAKE_ACP_SHAPE: 'locked', FAKE_ACP_START: 'smart' });
  const notices = [];
  const say = (s) => s.pool.run({ agent: 'kimi', cwd: process.cwd(), scope: 's', config: {}, askApproval: async () => 'deny', onPart: (p) => { if (p?.kind === 'notice') notices.push(p.text); }, prompt: '내 말' });
  await say(ok);
  assert.deepEqual([ok.pool.settings('s')[0].current, notices], ['ask', []]);
  const late = desk(t, 'refuse', { FAKE_ACP_SHAPE: 'locked', FAKE_ACP_START: 'smart' });
  await say(late);
  assert.equal(late.count('session/new') + late.count('session/load'), 1);
  late.pool.map.get('s').a.asked.add({ id: 'mode', value: 'yolo' });
  await say(late);
  assert.deepEqual([late.count('session/new') + late.count('session/load'), late.count('session/prompt')], [2, 2]);
});

/** 설정을 고르지 않은 채 말을 보내고, 보내는 사이(pickWhen)에 묻기를 고름. 끝나지 않으면 5초 뒤 멈춤 */
async function pickWhileSending(t, sets, env, fallbackPrompt) {
  const s = desk(t, sets, { FAKE_ACP_SHAPE: 'locked', ...env });
  let config = {};
  const pick = () => { config = { mode: 'ask' }; return s.pool.apply('s', { model: '', config }); };
  const run = s.pool.run({ agent: 'kimi', cwd: process.cwd(), scope: 's', sessionId: fallbackPrompt ? 'old' : '', config: {}, optionsNow: () => ({ model: '', config }), askApproval: async () => 'deny', prompt: '내 말', signal: AbortSignal.timeout(5000), ...(fallbackPrompt ? { fallbackPrompt: async () => { await pick(); return '앞 대화와 내 말'; } } : {}) }).then(() => '보냄', (e) => e.message);
  return { s, pick, run };
}

test('고르지 않은 채 보낸 말의 기록을 모으는 사이에 묻기를 고르면, 앱이 멈추지 않고 묻기로 바꾼 뒤에 보냄', async (t) => {
  for (const top of ['smart', 'yolo']) {
    const { s, run } = await pickWhileSending(t, '', { FAKE_ACP_NO_LOAD: '1', FAKE_ACP_TOP: top, FAKE_ACP_START: 'smart' }, true);
    assert.equal(await run, '보냄', top);
    assert.deepEqual([s.pool.settings('s')[0].current, s.count('session/prompt')], ['ask', 1], top);
  }
});

test('모드를 잠가 둔 에이전트에 말을 보내는 사이 묻기를 고르면, 설정을 끝없이 다시 보내지 않고 까닭을 말함', async (t) => {
  const { s, pick, run } = await pickWhileSending(t, 'refuse-late', { FAKE_ACP_START: 'smart' });
  await until(() => s.count('session/set_config_option') === 1);
  pick();
  assert.match(await run, /매번 묻기로 돌리지 못해/);
  assert.equal(s.count('session/prompt'), 0);
  assert.ok(s.count('session/set_config_option') < 8);
});

const build = { first: { sessionUpdate: 'tool_call', toolCallId: 'b1', title: 'npm run build', kind: 'execute', status: 'completed', rawInput: { command: 'npm run build', run_in_background: true }, rawOutput: { output: 'started task 123abc' } } };

test('쉬는 동안 좁힌 값의 답이 늦어도 내 글의 뒷일은 더 기다려 끊지 않고, 남의 글이 들었거나 뒷일이 없으면 곧 닫음', async (t) => {
  const idle = async (steps, more = {}) => {
    const s = desk(t, '600', { FAKE_ACP_SHAPE: 'gemini' });
    s.pool.liveWriteMs = 5000;
    s.pick('yolo');
    await s.pool.run({ agent: 'kimi', cwd: process.cwd(), scope: 's', config: { mode: 'yolo' }, askApproval: async () => 'deny', prompt: later(...steps), ...more });
    await s.pick('default');
    return [s.pool.map.has('s'), s.real()];
  };
  assert.deepEqual(await idle([build]), [true, 'default'], '내 글의 뒷일');
  assert.equal((await idle([build], { foreign: 'members', noRemember: true }))[0], false, '남의 글이 든 뒷일');
  assert.equal((await idle([{ during: 10 }]))[0], false, '뒷일이 없음');
});

test('더 기다려도 좁혀지지 않아 뒷일을 끊었으면 다음 말에 한 번 알림', async (t) => {
  const s = desk(t, 'mute:default');
  s.pick('yolo');
  await s.say(build);
  await s.pick('default');
  assert.equal(s.pool.map.has('s'), false);
  const said = async (prompt) => {
    const notices = new Set();
    await s.pool.run({ agent: 'kimi', cwd: process.cwd(), scope: 's', config: { mode: 'yolo' }, askApproval: async () => 'deny', onPart: (p) => { if (p?.kind === 'notice') notices.add(p.text); }, prompt });
    return [...notices];
  };
  assert.deepEqual([await said('둘째'), await said('셋째')], [['설정을 바꿔서 백그라운드 작업 1개가 멈췄어요.'], []]);
});

test('좁힌 값의 답을 기다리다 세션을 다시 열며 뒷일을 끊었으면, 그 말에 한 번 알림', async (t) => {
  const s = desk(t, 'mute:yolo');
  await s.say(build);
  s.pick('yolo');
  await tick(50);
  s.pick('default');
  const said = async (prompt) => {
    const notices = new Set();
    await s.pool.run({ agent: 'kimi', cwd: process.cwd(), scope: 's', config: { mode: 'default' }, askApproval: async () => 'deny', onPart: (p) => { if (p?.kind === 'notice') notices.add(p.text); }, prompt });
    return [...notices];
  };
  assert.deepEqual([await said('둘째'), s.count('session/load'), await said('셋째')], [['설정을 바꿔서 백그라운드 작업 1개가 멈췄어요.'], 1, []]);
});

test('optionsNow 없이 부른 말도, 보내는 사이 좁힌 값을 다시 연 세션에 이어 넣음', async (t) => {
  const s = desk(t, 'refuse:default');
  await s.say({ during: 10 });
  const narrow = () => { if (!s.count('session/load')) s.pool.apply('s', { model: '', config: { mode: 'default' } }); };
  await s.pool.run({ agent: 'kimi', cwd: process.cwd(), scope: 's', config: { mode: 'yolo' }, onSession: narrow, askApproval: async (c) => { s.cards.push(c); return 'deny'; }, prompt: later({ actIn: 'next' }) });
  assert.deepEqual([s.auto(), s.cards.length, s.count('session/load')], [[], 1, 1]);
});

test('세션 번호는 연 때 알리고, 말을 보냈다는 것은 정말 보내기 바로 앞에서만 알림(보내기 전에 멈추면 알리지 않음)', async (t) => {
  const s = desk(t, 'serial');
  const heard = [], stop = new AbortController();
  const run = ({ hear, ...o } = {}) => s.pool.run({ agent: 'kimi', cwd: process.cwd(), scope: 's', config: {}, askApproval: async () => 'deny', prompt: '내 말', ...o, onSession: (id, sending = true) => { heard.push([!!id, sending, s.count('session/prompt')]); hear?.(sending); } });
  await run();
  assert.deepEqual(heard.splice(0), [[true, false, 0], [true, true, 0]]);
  await run({ signal: stop.signal, hear: (sending) => { if (!sending) stop.abort(); } }).catch(() => {});
  assert.deepEqual([heard, s.count('session/prompt')], [[[true, false, 1]], 1]);
});

test('모드를 잠가 둔 에이전트: 고르지 않은 값은 말마다 한 번만 묻고, 묻지 않는 값에 잠겼으면 전처럼 막음', async (t) => {
  const s = desk(t, 'refuse', { FAKE_ACP_SHAPE: 'locked', FAKE_ACP_START: 'smart' });
  const notices = [];
  const say = (config = {}) => s.pool.run({ agent: 'kimi', cwd: process.cwd(), scope: 's', config, askApproval: async () => 'deny', onPart: (p) => { if (p?.kind === 'notice') notices.push(p.text); }, prompt: '내 말' });
  for (const n of [1, 2, 3]) { await say(); assert.equal(s.count('session/set_config_option'), n, `${n}번째 말`); assert.equal(new Set(notices.splice(0)).size, 1); }
  await assert.rejects(say({ mode: 'ask' }), (e) => e.friendly); // 직접 고르면 다시 물어 보고, 그래도 받지 않으면 막음
  assert.equal(s.count('session/prompt'), 3);
});

test('모델에 따라 모드를 잠그는 에이전트: 모델이 바뀌거나 에이전트가 바뀐 설정을 알려 오면 앞서 거절된 고르지 않은 모드를 그 말에서 다시 넣음', async (t) => {
  for (const [sets, models] of [['refuse-model', ['small', 'big', 'big']], ['refuse-model-self', ['', '', '']]]) {
    const s = desk(t, sets, { FAKE_ACP_SHAPE: 'modelLock' });
    const rows = [];
    for (const model of models) {
      const notices = new Set();
      await s.pool.run({ agent: 'kimi', cwd: process.cwd(), scope: 's', model, config: {}, askApproval: async () => 'deny', onPart: (p) => { if (p?.kind === 'notice') notices.add(p.text); }, prompt: '내 말' });
      rows.push([s.pool.settings('s').find((x) => x.id === 'mode').current, notices.size]);
    }
    assert.deepEqual(rows, sets === 'refuse-model' ? [['smart', 1], ['ask', 0], ['ask', 0]] : [['ask', 0], ['ask', 0], ['ask', 0]], sets);
  }
});

/** 묻지 않는 값에 잠긴 채 늦게 거절하는 에이전트에 말을 보내고, 에이전트가 묻는 값을 n번째 받은 순간 picks 를 차례로 고름 */
async function flip(t, { opened = false, from = 'ask', at = 1, picks = ['yolo'], risky = true, more = {} } = {}) {
  const s = desk(t, 'refuse-late', { FAKE_ACP_SHAPE: 'locked', FAKE_ACP_START: 'yolo' });
  s.pool.liveWriteMs = 3000;
  let config = { mode: 'yolo' };
  const notices = new Set();
  const say = (prompt, x = {}) => s.pool.run({ agent: 'kimi', cwd: process.cwd(), scope: 's', config, optionsNow: () => ({ model: '', config }), askApproval: async () => 'deny', onPart: (p) => { if (p?.kind === 'notice') notices.add(p.text); }, prompt, ...x }).then(() => '보냄', (e) => { assert.ok(e.friendly, e.stack); return e.code || '막힘'; });
  const pick = (v) => { config = { mode: v }; s.pool.apply('s', { model: '', config }); };
  if (opened) await say(later(build));
  s.pool.allowRisky = () => risky;
  config = { mode: from };
  const run = say('내 말', more);
  await until(() => s.pool.map.get('s')?.a.sessionId);
  if (from === 'yolo') pick('ask'); // 보내는 사이에 묻기로
  await until(() => s.count('session/set_config_option') >= at);
  for (const v of picks) pick(v);
  return [await run, s.count('session/prompt') - (opened ? 1 : 0), s.count('session/load'), [...notices]];
}

test('묻기를 골랐다가 답을 기다리는 사이에 묻지 않는 값으로 되돌리면, 막거나 세션을 다시 열지 않고 틀린 알림 없이 보냄', async (t) => {
  for (const [name, o] of Object.entries({ '첫 말': {}, '첫 말의 둘째 확인': { at: 2 }, '열린 세션(뒷일이 남음)': { opened: true }, '열린 세션에 보내는 사이 묻기→되돌림': { opened: true, from: 'yolo' }, '여러 번': { picks: ['yolo', 'ask', 'yolo'] } })) {
    assert.deepEqual(await flip(t, o), ['보냄', 1, 0, []], name);
  }
});

test('되돌린 값이 지금보다 좁거나, 사람이 확인하지 않았거나, 남의 글이 든 말이면 묻지 않는 채로 보내지 않음', async (t) => {
  for (const [name, o, how] of [
    ['묻기 그대로', { picks: [] }, '막힘'], ['묻는지 알 수 없는 값으로', { picks: ['smart'] }, '막힘'], ['되돌렸다 다시 묻기', { picks: ['yolo', 'ask'] }, '막힘'],
    ['확인하지 않은 값', { risky: false }, '막힘'], ['확인 카드를 거치지 않은 남의 글', { more: { guardWide: true, foreign: 'members', noRemember: true } }, 'flow_gate'],
    ['[묻고 실행]', { more: { calm: true, foreign: 'members', noRemember: true } }, '막힘'],
  ]) assert.deepEqual((await flip(t, o)).slice(0, 2), [how, 0], name);
});

test('고르지 않은 값이 거절된 뒤에도, 도는 중이나 다음 말에 직접 고른 묻기는 건너뛰지 않고 물어보고 확인되지 않으면 뒷일을 넓은 채로 두지 않음', async (t) => {
  const s = desk(t, 'refuse', { FAKE_ACP_SHAPE: 'locked', FAKE_ACP_START: 'smart' });
  const say = (config, prompt = '내 말') => s.pool.run({ agent: 'kimi', cwd: process.cwd(), scope: 's', config, askApproval: async () => 'deny', prompt });
  const run = say({}, later({ during: 400 }));
  await s.turn();
  assert.equal(s.count('session/set_config_option'), 1);
  s.pool.apply('s', { model: '', config: { mode: 'ask' } });
  await until(() => s.count('session/set_config_option') === 2); // 도는 중에 바로
  await run;
  await until(() => !s.pool.map.has('s')); // 확인되지 않아 닫음
  await assert.rejects(say({ mode: 'ask' }), (e) => e.friendly);
  assert.equal(s.count('session/prompt'), 1);
});

test('고르지 않은 설정은 플랫폼이 스스로 쓰던 값 그대로 돌고, 묻지 않는 값만 따르지 않는다. 앱이 보낸 값은 플랫폼의 값으로 적지 않는다', async (t) => {
  const s = desk(t, '', { FAKE_ACP_SHAPE: 'owned' });
  const run = (config) => s.pool.run({ agent: 'kimi', cwd: process.cwd(), scope: 's', config, askApproval: async () => 'deny', prompt: '내 말' });
  const now = () => Object.fromEntries(s.pool.settings('s').map((x) => [x.id, x.current]));
  await run({});
  assert.deepEqual(now(), { think: 'max', style: 'brief', approvals: 'always' });
  assert.deepEqual(s.pool.settings('s').map((x) => x.own), ['max', 'brief', undefined]);
  await run({ think: 'low', style: 'full' });
  assert.deepEqual(now(), { think: 'low', style: 'full', approvals: 'always' });
  assert.deepEqual(s.pool.settings('s').map((x) => x.own), ['max', 'brief', undefined], '고른 값이 플랫폼의 값을 덮지 않음');
  await run({});
  assert.deepEqual(now(), { think: 'max', style: 'brief', approvals: 'always' }, '다시 고르지 않으면 플랫폼의 값');
});

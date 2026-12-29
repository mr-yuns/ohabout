// 계획 승인 카드의 "이 방식으로 시작해요"가 카드가 떠 있는 동안 고른 승인 방식을 따라가는지(S2A-33). 실제 AI 는 돌지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startLoop, tick } from './support/loopHarness.mjs';
import { ClaudeLive, widerMode } from '../electron/ai/claudeLive.mjs';
import { codexPlanChoices } from '../electron/ai/codex.mjs';
import { claudePlanChoices } from '../electron/ai/claude.mjs';
import { planAnswer, planChoicesOf, planStarted, refreshPlans } from '../electron/planChoices.mjs';
import { planChoicesShown, planStateLabel } from '../src/lib/aiParts.js';
import { setLocale } from '../core/i18n/index.mjs';

const labels = (list) => list.map((c) => c[1]);
const card = (c) => c.card.req;
/** 계획 카드를 띄운 채로 둠 → { choices(): 지금 보이는 선택지, answer, done: 도구 답 } */
async function ask(x, options) {
  x.state.hold = true;
  const card = {};
  x.orch.askApproval = (req) => new Promise((done) => { card.req = req; card.answer = done; });
  const key = await x.talk(options, { wait: false });
  const q = x.made.at(-1);
  const done = q.options.canUseTool('ExitPlanMode', { plan: '1. 고치기' }, { signal: new AbortController().signal, toolUseID: 't1' });
  for (let i = 0; i < 50 && !card.req; i += 1) await new Promise((r) => setTimeout(r, 5));
  return { card, key, q, done, choices: () => planChoicesOf(card.req), answer: card.answer };
}

test('Claude: 계획만 세우기에서는 매번 묻기로 시작. 카드가 떠 있는 동안 고른 방식이 맨 앞에 오고, 진행하면 그 방식으로 돎', async (t) => {
  const x = startLoop();
  t.after(x.done);
  const c = await ask(x, { permission: 'plan' });
  assert.deepEqual(labels(c.choices()), ['매번 묻기', '파일 수정은 묻지 않기']);
  await x.pick(c.key, { permission: 'auto' });
  assert.deepEqual(labels(c.choices()), ['알아서 판단', '매번 묻기', '파일 수정은 묻지 않기']);
  c.answer(c.choices()[0][0]);
  assert.equal((await c.done).behavior, 'allow');
  assert.deepEqual([c.q.mode, x.store.get(c.key).options.permission], ['auto', 'auto']);
});

test('Claude: 고른 방식이 이미 있는 줄이면 맨 앞으로 옮기기만 하고, 도로 계획만 세우기를 고르면 처음처럼', async (t) => {
  const x = startLoop();
  t.after(x.done);
  const c = await ask(x, { permission: 'plan' });
  await x.pick(c.key, { permission: 'acceptEdits' });
  assert.deepEqual(labels(c.choices()), ['파일 수정은 묻지 않기', '매번 묻기']);
  await x.pick(c.key, { permission: 'plan' });
  assert.deepEqual(labels(c.choices()), ['매번 묻기', '파일 수정은 묻지 않기']);
  c.answer('deny');
  await c.done;
});

test('Claude: 열린 세션이 넓혀 주지 않는 "묻지 않기"를 골라도 진행한 뒤 매번 묻기로 바뀌지 않음', async (t) => {
  const x = startLoop({ refuse: (m) => m === 'bypassPermissions' });
  t.after(x.done);
  const c = await ask(x, { permission: 'plan' });
  await x.pick(c.key, { permission: 'bypassPermissions' });
  assert.equal(c.choices()[0][1], '묻지 않기');
  c.answer(c.choices()[0][0]);
  assert.equal((await c.done).behavior, 'allow');
  assert.equal(x.store.get(c.key).options.permission, 'bypassPermissions');
  assert.equal((await c.q.options.canUseTool('Bash', { command: 'touch a' }, { signal: new AbortController().signal, toolUseID: 't2' })).behavior, 'allow', '남은 요청에 앱이 그 방식대로 답함');
});

test('Claude: 바꿔 주지 않은 방식은 카드에 내놓지 않고, 승인하면 카드가 말한 방식으로 돌며 그렇게 적힘', async (t) => {
  for (const mode of ['auto', 'acceptEdits']) {
    const x = startLoop({ refuse: (m) => m === mode });
    t.after(x.done);
    const c = await ask(x, { permission: 'plan' });
    await x.pick(c.key, { permission: mode });
    assert.equal(c.choices()[0][0], 'plan-default');
    assert.equal(c.choices().some((y) => y[0] === `plan-${mode}`), false, mode);
    c.answer(c.choices()[0][0]);
    assert.equal((await c.done).behavior, 'allow');
    assert.deepEqual([c.q.mode, x.orch.claudeLive.get(c.key).permissionMode, x.store.get(c.key).options.permission], ['default', 'default', 'default']);
  }
});

test('Claude: 바꾸는 중에는 아직 그 방식을 내놓지 않고, 바뀐 뒤에 맨 앞에 옴', async (t) => {
  const x = startLoop();
  t.after(x.done);
  const c = await ask(x, { permission: 'plan' });
  let go;
  const set = c.q.setPermissionMode;
  c.q.setPermissionMode = async (m) => { await new Promise((done) => { go = done; }); return set(m); };
  x.store.put(c.key, { options: { permission: 'auto' } });
  const seen = [], applied = x.orch.applyOptions('claude', () => seen.push(labels(c.choices())));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(c.choices()[0][1], '매번 묻기');
  go();
  await applied;
  assert.deepEqual(seen, [['알아서 판단', '매번 묻기', '파일 수정은 묻지 않기']], '바뀐 뒤에 카드를 다시 그리라고 알림');
  c.q.setPermissionMode = set;
  c.answer('deny');
  await c.done;
});

test('Claude: 누른 방식을 그때 받아 주지 않으면 매번 묻기로 돌고, 줄에도 그렇게 남고, 다음 요청에서 고른 방식을 다시 맞춤', async (t) => {
  const x = startLoop({ refuse: (m) => m === 'acceptEdits' });
  t.after(x.done);
  const parts = [];
  const c = await ask(x, { permission: 'plan' });
  const patch = x.orch.live.patch.bind(x.orch.live);
  x.orch.live.patch = (scope, stream, id, next) => { parts.push(next); return patch(scope, stream, id, next); };
  card(c).onRequest({ id: 7, kind: 'plan', tool: 'ExitPlanMode', detail: '1. 고치기', planChoices: c.choices() });
  c.answer('plan-acceptEdits');
  assert.equal((await c.done).behavior, 'allow');
  const host = x.orch.claudeLive.get(c.key);
  assert.deepEqual([c.q.mode, host.permissionMode], ['default', 'default']);
  const row = parts.find((p) => p.state);
  assert.deepEqual([row.state, row.goMode, row.go], ['plan-default', 'plan-default', '매번 묻기']);
  x.state.hold = false;
  await c.q.finish();
  await new Promise((r) => setTimeout(r, 60));
  await x.say(c.key, '이어서');
  assert.equal(x.made.at(-1).options.permissionMode, 'acceptEdits', '새로 열며 고른 방식으로');
});

test('Claude: 참고 링크가 든 채널의 카드는 더 넓은 방식을 고른 것으로 내놓지 않음', async (t) => {
  const x = startLoop();
  t.after(x.done);
  const c = await ask(x, { permission: 'plan' });
  x.orch.claudeLive.get(c.key).foreign = true;
  await x.pick(c.key, { permission: 'auto' });
  assert.deepEqual(labels(c.choices()), ['매번 묻기', '파일 수정은 묻지 않기']);
  c.answer('deny');
  await c.done;
});

test('떠 있는 카드: 고른 방식이 바뀐 것만 다시 보내고, 그때 보인 선택지에 있는 답만 받음', () => {
  let picked = 'default';
  const req = { kind: 'plan', planChoices: () => [[`plan-${picked}`, picked, '']] };
  const item = { id: 1, kind: 'plan', planChoices: planChoicesOf(req) }, tool = { id: 2, kind: 'command' };
  const pending = [{ item, req }, { item: tool, req: {} }], sent = [];
  refreshPlans(pending, (x) => sent.push(x.id));
  assert.deepEqual(sent, []);
  picked = 'auto';
  refreshPlans(pending, (x) => sent.push(x.id));
  assert.deepEqual([sent, item.planChoices[0][0]], [[1], 'plan-auto']);
  assert.deepEqual(['plan-auto', 'plan-bypassPermissions', 'deny', 'toString'].map((a) => planAnswer(item, a)), ['plan-auto', '', 'deny', 'deny'], '없는 방식은 바뀐 카드에 누른 것: 거절로 치지 않음');
  assert.equal(planAnswer({ kind: 'plan', planChoices: [['plan-auto', ''], ['plan-default', '']] }, 'once'), 'plan-default', '승인 창의 [승인]');
});

test('승인한 줄에는 시작한 방식의 이름이 남음', () => {
  assert.equal(planStateLabel('once', { go: '알아서 판단' }), '계획 승인함 · 알아서 판단');
  assert.equal(planStateLabel('plan-default', { codex: true, go: '읽기 전용' }), '계획 승인함 · 읽기 전용');
  assert.equal(planStateLabel('plan-acceptEdits', { codex: true }), '계획 승인함 · 알아서 판단', '예전 기록');
  assert.equal(planStateLabel('deny', { go: '알아서 판단' }), '계속 계획하기로 했어요');
  assert.deepEqual(planStarted({ planChoices: [['plan-auto', '알아서 판단', '']] }, 'plan-auto'), { go: '알아서 판단', goMode: 'plan-auto', state: 'once' });
});

test('Codex: 카드가 바뀌는 순간 앞의 카드에 누른 답은 뜻이 바뀐 카드에 통하지 않음', () => {
  let go = { sandbox: 'read-only', approvalPolicy: 'on-request' };
  const req = { kind: 'plan', planChoices: () => codexPlanChoices(go) }, item = { id: 1, kind: 'plan', planChoices: planChoicesOf(req) };
  const pressed = item.planChoices[0][0];
  assert.equal(planAnswer(item, pressed), pressed);
  go = { sandbox: 'danger-full-access', approvalPolicy: 'never' };
  refreshPlans([{ item, req }], () => {});
  assert.equal(item.planChoices[0][1], '묻지 않기');
  assert.equal(planAnswer(item, pressed), '');
  assert.match(readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8'), /if \(!want\) \{ sendApproval\(pending\.item, true\); throw [^\n]+\n[^\n]+pressed\) throw [^\n]+\n\s*pending\.finish\(/, 'Mac: 끝내지 않고 새 카드를 보임');
});

test('방식의 이름은 보는 화면의 말로: 카드와 저장된 줄 모두. 모르는 방식만 받은 글', async (t) => {
  t.after(() => setLocale('ko'));
  const sent = (ai, list) => ({ ai, planChoices: list.map(([value, label, description]) => ({ value, label, description })) });
  const cards = [sent('claude', claudePlanChoices('auto')), sent('codex', codexPlanChoices({ sandbox: 'read-only', approvalPolicy: 'on-request' })), sent('codex', codexPlanChoices())];
  const rows = cards.map((a) => planStarted({ planChoices: a.planChoices.map((c) => [c.value, c.label, c.description]) }, a.planChoices[0].value));
  const newer = sent('claude', [['plan-later', '새 방식', '새 설명']]);
  await setLocale('en');
  for (const a of cards) assert.doesNotMatch(JSON.stringify(planChoicesShown(a)), /[가-힣]/);
  for (const [i, r] of rows.entries()) assert.match(planStateLabel(r.state, { codex: i > 0, ...r }), /^[\x20-\x7e·]+$/);
  assert.deepEqual(planChoicesShown(newer), [{ value: 'plan-later', label: '새 방식', description: '새 설명' }]);
  assert.deepEqual(planChoicesShown({ ai: 'claude' }).map((c) => c.value), ['plan-default', 'plan-acceptEdits'], '이름을 주지 않는 옛 Mac');
});

/** 방식을 바꿔 달라는 말마다 how(mode, 몇 번째) → 'ok' · 'no'(거절) · 'lost'(답도 적용도 없음) · 늦게 적용되는 ms */
const answers = (q, how) => {
  let n = 0;
  q.setPermissionMode = async (m) => {
    q.asked.push(m);
    const r = how(m, n++);
    if (r === 'no') throw new Error('refused');
    if (r === 'lost') return new Promise(() => {});
    if (r !== 'ok') await tick(r);
    if (!q.closed) q.mode = m;
  };
};

test('Claude: 앞서 답이 없던 방식으로 좁히라는 말도 꼭 감. 답이 없던 까닭이 계획 승인이어도, 두 번 연달아 없었어도', async (t) => {
  for (const start of ['pick', 'plan', 'twice']) {
    const x = startLoop({ live: { modeMs: 20 } });
    t.after(x.done);
    const c = await ask(x, { permission: 'plan' });
    let lost = ['acceptEdits'];
    answers(c.q, (m) => (lost.includes(m) ? 'lost' : m === 'bypassPermissions' ? 60 : 'ok'));
    if (start === 'plan') { c.answer('plan-acceptEdits'); await c.done; } else await x.pick(c.key, { permission: 'acceptEdits' });
    if (start === 'pick') await x.pick(c.key, { permission: 'default' });
    await x.pick(c.key, { permission: 'bypassPermissions' }); // 답은 늦지만 적용은 됨
    await tick(150);
    lost = [];
    await x.pick(c.key, { permission: 'acceptEdits' });
    await tick(50);
    assert.ok(c.q.closed || c.q.mode === 'acceptEdits', `${start}: ${c.q.mode}`);
  }
});

test('Claude: 늦은 답이 한 번·두 번, 그사이 또 고르거나 차례가 바뀐 뒤에 와도, 고른 것보다 넓게 도는 경우 없음', async (t) => {
  const modes = ['default', 'acceptEdits', 'bypassPermissions'], hows = ['no', 'lost', 60], jobs = [];
  for (const last of modes) for (const next of ['', 'over', 'say']) for (const first of modes.slice(1)) for (const h of hows) {
    jobs.push({ first, last, how: [h], next });
    for (const second of modes) if (second !== first) for (const g of [...hows, 'ok']) jobs.push({ first, second, last, how: [h, g], next });
  }
  const picked = new Map(), pool = new ClaudeLive({ modeMs: 20, maxOpen: 1e4, idleMs: 0, picked: (key) => ({ permission: picked.get(key) }) });
  t.after(() => pool.closeAll());
  /** 그 대화의 세션을 이어 쓰거나 새로 엶(claude.mjs runClaudeLive 와 같은 값) */
  const open = (key, permissionMode, how) => pool.ensure(key, { sig: 's', permissionMode, tune: (o) => ({ sig: 's', rest: '', model: '', permissionMode: o.permission }), start: () => {
    const q = { mode: permissionMode, asked: [], closed: false, close() { q.closed = true; q.wake?.(); }, async *[Symbol.asyncIterator]() { if (!q.closed) await new Promise((done) => { q.wake = done; }); } };
    answers(q, (m, n) => how[n] ?? 'ok');
    return q;
  } });
  await Promise.all(jobs.map(async (j, key) => {
    const pick = (permission) => { picked.set(key, permission); return pool.retune(key, { permission }, { modeOnly: true, again: true }); };
    picked.set(key, 'default');
    const { host } = await open(key, 'default', j.how);
    j.q = host.q;
    host.mayRun = true; // 차례가 도는 중
    await pick(j.first);
    if (j.second) await pick(j.second);
    if (j.next) { host.mayRun = false; host.armIdle(); await tick(5); }
    await pick(j.last);
    if (j.next === 'say') await open(key, j.last, []);
  }));
  await tick(300);
  const bad = [];
  let exact = 0;
  jobs.forEach(({ q, ...j }, key) => {
    const now = pool.get(key)?.q; // 닫았으면 없음
    if ((now && widerMode(now.mode, j.last)) || (now !== q && !q.closed)) bad.push({ ...j, asked: q.asked, real: now?.mode });
    if (now?.mode === j.last) exact += 1;
  });
  assert.deepEqual(bad, []);
  assert.ok(exact > jobs.length / 2, `대부분은 닫지 않고 고른 대로 돎: ${exact}/${jobs.length}`);
});

test('Claude: 받아 주지 않아 더 좁게 도는 중이면 같은 이름을 다시 골라도 보냄. 다른 작업의 설정이 바뀐 것으로는 보내지 않음', async (t) => {
  let no = true;
  const x = startLoop({ refuse: (m) => no && m === 'acceptEdits' });
  t.after(x.done);
  const c = await ask(x, { permission: 'plan' });
  c.answer('plan-acceptEdits');
  await c.done;
  assert.equal(c.q.mode, 'default');
  await x.pick(c.key, { permission: 'acceptEdits' });
  assert.deepEqual([c.q.mode, c.q.closed], ['default', false], '또 받아 주지 않아도 도는 차례를 끊지 않음');
  no = false;
  const sent = c.q.asked.length;
  await x.orch.applyOptions('claude');
  assert.equal(c.q.asked.length, sent);
  await x.pick(c.key, { permission: 'acceptEdits' });
  assert.equal(c.q.mode, 'acceptEdits');
});

/** 계획만 세우기로 연 세션 하나. 보낸 말은 온 차례대로 하나씩 처리해요(Claude Code 와 같음). how(mode, 몇 번째) → 'ok' · 'no'(거절) · 늦는 ms */
const inOrder = async (t, how, modeMs = 25) => {
  let pick = 'plan', line = Promise.resolve();
  const pool = new ClaudeLive({ modeMs, idleMs: 0, picked: () => ({ permission: pick }), onPlan: (_, m) => { pick = m; } });
  t.after(() => pool.closeAll());
  const q = { mode: 'plan', asked: [], closed: false, close() { q.closed = true; q.wake?.(); }, async *[Symbol.asyncIterator]() { if (!q.closed) await new Promise((done) => { q.wake = done; }); },
    setPermissionMode(m) {
      const a = how(m, q.asked.push(m) - 1);
      const go = line.then(async () => { if (typeof a === 'number') await tick(a); if (a === 'no') throw new Error('refused'); q.mode = m; });
      line = go.catch(() => {});
      return go;
    } };
  const { host } = await pool.ensure('k', { sig: 's', permissionMode: 'plan', tune: (o) => ({ sig: 's', rest: '', model: '', permissionMode: o.permission }), start: () => q });
  host.mayRun = true;
  return { q, host, pick: (m) => { pick = m; return pool.retune('k', { permission: m }, { modeOnly: true, again: true }); } };
};

test('Claude: 답이 늘 늦어도 같은 방식으로 맞추는 말을 되풀이해 보내지 않고, 고른 방식에 닿음', async (t) => {
  const acts = [
    [(x) => x.host.planned('acceptEdits'), 'acceptEdits', 3], // 고른 것 · 매번 묻기(더 좁은 쪽) · 다시 고른 것
    [(x) => { void x.pick('acceptEdits'); return x.pick('auto'); }, 'auto', 2],
    [(x) => x.pick('acceptEdits'), 'acceptEdits', 1],
    [async (x) => { for (let i = 0; i < 5; i += 1) await x.pick('acceptEdits'); }, 'acceptEdits', 1],
  ];
  for (const [act, want, most] of acts) {
    const x = await inOrder(t, () => 40);
    await act(x);
    await tick(700);
    assert.ok(x.q.asked.length <= most, `${want}: ${x.q.asked}`);
    assert.deepEqual([x.q.mode, x.host.permissionMode, x.q.closed], [want, want, false]);
  }
});

test('Claude: 분명히 거절된 것은 앞의 방식 그대로인 것을 아니, 연달아 거절돼도 하던 일을 끊지 않음. 늦게 거절돼도 같음', async (t) => {
  for (const how of ['no', 'late']) {
    const x = await inOrder(t, () => 'no');
    if (how === 'late') { const set = x.q.setPermissionMode; x.q.setPermissionMode = async (m) => { await tick(40); return set(m); }; }
    await x.pick('default');
    for (const mode of ['bypassPermissions', 'default']) { await tick(how === 'late' ? 150 : 0); await x.pick(mode); }
    await tick(150);
    assert.deepEqual([x.q.mode, x.host.permissionMode, x.q.closed], ['plan', 'plan', false], how);
  }
});

test('Claude: 계획을 승인하며 고른 방식이 늦는 사이 매번 묻기를 골랐으면, 뒤늦게 적용돼도 매번 묻기로 되돌림(남의 글이 든 대화도)', async (t) => {
  for (const foreign of [false, true]) {
    const x = await inOrder(t, () => 'ok');
    x.host.foreign = foreign;
    answers(x.q, (m, n) => (n ? 'ok' : 40));
    await x.host.planned('acceptEdits');
    await x.pick('default');
    await tick(80);
    assert.deepEqual([x.q.mode, x.host.permissionMode, x.q.asked], ['default', 'default', ['acceptEdits', 'default', 'default']]);
  }
});

test('Claude: 카드 대신 입력칸에 고칠 점을 써 보내면 그 말이 먼저 가고, 카드는 그 말대로 고치라며 닫힘(기다리라는 말이 아님)', async (t) => {
  const x = startLoop();
  t.after(x.done);
  const c = await ask(x, { permission: 'plan' });
  card(c).signal.addEventListener('abort', () => c.answer('deny'), { once: true }); // 메인의 waitForApproval
  assert.equal((await x.orch.solo.steer(c.key, '2번은 빼 줘')).ok, true);
  const { PLAN_EDIT_MESSAGE, claudeResultStatus } = await import('../electron/ai/claude.mjs');
  assert.deepEqual(await c.done, { behavior: 'deny', message: PLAN_EDIT_MESSAGE });
  assert.equal(claudeResultStatus(true, PLAN_EDIT_MESSAGE), 'denied', '지난 대화에서도 오류가 아니라 거절');
});

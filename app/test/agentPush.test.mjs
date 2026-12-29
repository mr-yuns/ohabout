// 내 에이전트 세션의 폰 알림(electron/agentPush.mjs): 끝남·실패·한도·나를 기다림을 5초 뒤 다시 보고 알리고, 읽었거나 답했거나 Mac 을 쓰는 중이면 알리지 않음.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AgentPush, doneState, needOf } from '../electron/agentPush.mjs';

function harness({ focused = false } = {}) {
  const sent = [];
  const timers = [];
  const state = { focused, unread: new Map(), pending: new Set(), now: 1000 };
  const push = new AgentPush({
    send: async (b) => { sent.push(b); },
    isSolo: (k) => typeof k === 'string',
    aiOf: (k) => String(k).split(':')[1] || '',
    nameOf: (ai) => ({ claude: 'Claude Code', codex: 'Codex' })[ai] || ai,
    titleOf: (k) => ({ 'solo:claude:a': '  배포 스크립트\n점검  ' })[k] || '',
    focused: () => state.focused,
    unreadOf: (k) => state.unread.get(k),
    pending: (id) => state.pending.has(id),
    now: () => state.now,
    setTimer: (fn) => { const t = { fn }; timers.push(t); return t; },
    clearTimer: (t) => { t.fn = null; },
  });
  const flush = async () => { for (const t of timers.splice(0)) t.fn?.(); await new Promise((r) => setImmediate(r)); };
  return { push, sent, state, flush };
}

test('doneState·needOf: 알릴 줄과 기다림 종류', () => {
  assert.equal(doneState({ id: 1, type: 'ai' }), 'done');
  assert.equal(doneState({ id: 1, type: 'error' }), 'failed');
  assert.equal(doneState({ id: 1, type: 'error', limit: { resetAt: 1 } }), 'limit');
  assert.equal(doneState({ id: 1, type: 'error', stopped: true }), '', '사람이 멈춘 차례는 알리지 않음');
  assert.equal(doneState({ id: 1, type: 'ai', flowWork: true }), '');
  assert.equal(doneState({ id: 1, type: 'ai', summary: true }), '');
  assert.equal(doneState({ id: 1, type: 'me' }), '');
  assert.equal(doneState({ type: 'ai' }), '', '번호 없는 줄');
  assert.equal(needOf({ choice: true }), 'question');
  assert.equal(needOf({ form: true }), 'question');
  assert.equal(needOf({ kind: 'plan' }), 'plan');
  assert.equal(needOf({ tool: 'ExitPlanMode' }), 'plan');
  assert.equal(needOf({ tool: 'Bash' }), 'approval');
});

test('끝남: 5초 뒤에도 읽지 않았으면 플랫폼 이름·세션 제목·상태만 알리고, 읽었거나 Mac 창이 앞이면 알리지 않음', async () => {
  const h = harness();
  h.state.unread.set('solo:claude:a', 7);
  h.push.done('solo:claude:a', { id: 7, type: 'ai', text: '비밀 답' });
  assert.equal(h.sent.length, 0, '바로 보내지 않음');
  await h.flush();
  assert.deepEqual(h.sent, [{ kind: 'agent_done', key: 'solo:claude:a', ai: 'claude', name: 'Claude Code', title: '배포 스크립트 점검', state: 'done' }], '세션 제목은 한 줄로');
  assert.ok(!JSON.stringify(h.sent).includes('비밀'), '답 글은 싣지 않음');
  // 그사이 읽음
  h.sent.length = 0;
  h.push.done('solo:claude:b', { id: 8, type: 'ai' });
  await h.flush();
  assert.equal(h.sent.length, 0);
  // 실패·한도는 읽음 표시와 관계없이 알림
  h.push.done('solo:codex:c', { id: 9, type: 'error' });
  h.push.done('solo:codex:d', { id: 10, type: 'error', limit: {} });
  await h.flush();
  assert.deepEqual(h.sent.map((b) => b.state), ['failed', 'limit']);
  // Mac 창이 앞에 있음
  h.sent.length = 0;
  h.state.focused = true;
  h.state.unread.set('solo:claude:e', 11);
  h.push.done('solo:claude:e', { id: 11, type: 'ai' });
  await h.flush();
  assert.equal(h.sent.length, 0);
  // 채널 범위(숫자)는 알리지 않음
  h.state.focused = false;
  h.push.done(42, { id: 12, type: 'ai' });
  await h.flush();
  assert.equal(h.sent.length, 0);
});

test('나를 기다림: 5초 뒤에도 답을 기다리면 알리고, 그사이 답했거나 서비스 봇 카드면 알리지 않음', async () => {
  const h = harness();
  h.state.pending.add(1);
  h.push.needs({ id: 1, roomId: 'solo:codex:a', choice: true, questions: [{ question: '어느 쪽?' }] });
  h.push.needs({ id: 2, roomId: 'solo:codex:b', tool: 'Bash' });
  h.push.needs({ id: 3, roomId: 'solo:claude:c', svcBot: { botId: 1 } });
  h.push.needs({ id: 4, roomId: 7, tool: 'Bash' });
  h.state.pending.add(3);
  h.state.pending.add(4);
  await h.flush();
  assert.deepEqual(h.sent, [{ kind: 'agent_needs_you', key: 'solo:codex:a', ai: 'codex', name: 'Codex', need: 'question' }], '제목이 없으면 싣지 않음');
});

test('seen: 최근(3분 안)에 알린 세션만 agent_seen 을 한 번 보냄, clear 는 기다리던 확인을 버림', async () => {
  const h = harness();
  h.push.seen('solo:claude:a');
  await h.flush();
  assert.equal(h.sent.length, 0, '알린 적 없으면 보내지 않음');
  h.state.unread.set('solo:claude:a', 1);
  h.push.done('solo:claude:a', { id: 1, type: 'ai' });
  await h.flush();
  h.push.seen('solo:claude:a');
  h.push.seen('solo:claude:a');
  await h.flush();
  assert.deepEqual(h.sent.map((b) => b.kind), ['agent_done', 'agent_seen']);
  h.push.done('solo:claude:a', { id: 1, type: 'ai' });
  await h.flush();
  h.state.now += 4 * 60e3;
  h.push.seen('solo:claude:a');
  await h.flush();
  assert.equal(h.sent.filter((b) => b.kind === 'agent_seen').length, 1, '3분이 지나면 보내지 않음');
  h.sent.length = 0;
  h.push.done('solo:claude:a', { id: 1, type: 'ai' });
  h.push.clear();
  await h.flush();
  assert.equal(h.sent.length, 0);
});

test('되풀이의 실패·건너뜀(MA5c-18): 잠시 뒤 상태만 알리고, Mac 창이 앞이거나 채널이면 알리지 않음', async () => {
  const h = harness();
  h.push.routine('solo:claude:a', 'skipped');
  assert.equal(h.sent.length, 0);
  await h.flush();
  assert.deepEqual(h.sent.map((b) => [b.kind, b.key, b.state]), [['agent_done', 'solo:claude:a', 'skipped']]);
  h.push.routine(3, 'failed');
  h.push.routine('solo:claude:a', 'failed');
  h.state.focused = true;
  await h.flush();
  assert.equal(h.sent.length, 1);
});

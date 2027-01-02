// 폰 AI에게 묻기 답의 카드·사용 안내 줄(WP6): Mac 과 같은 단추로 실행하고, 어디서 실행하는지는 카드마다 정해져 있어요.
//   화면 열기(B)는 폰의 같은 화면 · 밝기·강조색은 폰의 계정 설정 길(setShared) · 이 Mac 의 알림 설정은 답을 준 Mac 에 카드 번호로(ask.card)
import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { mount, server } from './support/stage.mjs';

test.after(() => server.close());
const { default: Ask } = await server.ssrLoadModule('/src/ui/Ask.jsx');
const AGENT = { id: 'codex', name: 'Codex', maker: 'OpenAI', via: 'native' };
const ON = { enabled: true, noticed: true, agent: AGENT, ready: 'ok', assist: true };
const ID = (n) => `0c6f1d1e-1b2a-4c3d-8e9f-0011223344${String(n).padStart(2, '0')}`;
const kids = (n) => (Array.isArray(n) ? n.flatMap(kids) : React.isValidElement(n) ? [n, ...kids(n.props.children)] : []);

async function answered(t, cards, refs = []) {
  const calls = [];
  let hear = null;
  const remote = {
    mac: { sid: 'mac-a' }, on() {}, off() {},
    ask: {
      on(fn) { hear = fn; }, off() {}, stop: async () => true, status: async () => ON,
      start: async (o) => { calls.push(['start', o.question, o.prior ?? null]); return { id: `run-${calls.filter((x) => x[0] === 'start').length}` }; },
      card: async (id, what, sid) => { calls.push(['card', id, what, sid]); return { state: what === 'apply' ? 'done' : 'undone' }; },
    },
  };
  const shared = { theme: { mode: 'system', accent: 'blue' } };
  const c = {
    room: { remote, api: async () => ({ grants: [] }), epoch: 1, user: { id: 1 } }, rooms: [], space: null, askContext: () => null, back() {}, toast() {},
    user: { features: {} }, org: null, shared,
    setShared: async (k, v) => { calls.push(['setShared', k, v]); shared[k] = v; },
    go: (name) => calls.push(['go', name]), showTab: (tab) => calls.push(['tab', tab]), newTask: () => calls.push(['newTask']), openRoom: (...a) => calls.push(['openRoom', ...a]),
  };
  let tree;
  const Probe = () => { tree = Ask({ c, question: '설정 바꿔 줘', spaceId: null, status: ON }); return null; };
  await mount(t, Probe);
  await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
  await act(async () => hear({ id: 'run-1', state: 'answer', text: '답', refs, cards }));
  const answer = kids(tree).find((n) => typeof n.props.onCard === 'function');
  assert.ok(answer, '답이 그려짐');
  const submit = async (text) => {
    const field = () => kids(tree).find((n) => n.props.className === 'composer-input');
    await act(async () => field().props.onChange({ target: { value: text } }));
    await act(async () => kids(tree).find((n) => n.type === 'form').props.onSubmit({ preventDefault() {} }));
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
  };
  return { calls, shared, answer, on: answer.props.onCard(answer.props.turn), submit, hear: (ev) => act(async () => hear(ev)), remote };
}

test('이 Mac 의 알림 설정 카드: 답을 준 Mac 에 카드 번호와 할 일만 보내요(값은 Mac 에)', async (t) => {
  const card = { id: ID(1), kind: 'D', summary: '방해 금지를 켜요', action: 'notify.dnd' };
  const s = await answered(t, [card]);
  assert.equal(s.answer.props.turn.mac, 'mac-a', '답을 준 Mac 을 기억해요');
  const record = await s.on.apply(card);
  assert.equal(await s.on.undo(card, record), 'undone');
  assert.deepEqual(s.calls.filter(([x]) => x !== 'start'), [['card', ID(1), 'apply', 'mac-a'], ['card', ID(1), 'undo', 'mac-a']]);
});

test('밝기 카드: 폰의 계정 설정 길(설정 › 화면과 같은 setShared)로 바꾸고, 그사이 바뀌지 않았으면 되돌려요', async (t) => {
  const card = { id: ID(2), kind: 'D', summary: '화면을 어둡게 바꿔요', action: 'appearance.mode', args: { mode: 'dark' } };
  const s = await answered(t, [card]);
  const record = await s.on.apply(card);
  assert.equal(s.shared.theme.mode, 'dark');
  assert.equal(s.shared.theme.accent, 'blue', '강조색은 그대로');
  assert.equal(await s.on.undo(card, record), 'undone');
  assert.equal(s.shared.theme.mode, 'system');
  assert.deepEqual(s.calls.filter(([x]) => x !== 'start').map(([x, k]) => [x, k]), [['setShared', 'theme'], ['setShared', 'theme']], 'Mac 에 보내지 않아요(계정 값이라 Mac 에도 같이)');
  await assert.rejects(s.on.apply({ ...card, args: { mode: 'dark', more: 1 } }), /카드 내용이 바뀌어 실행하지 않았어요/, 'Mac 과 같은 applyCard 확인');
});

test('화면 열기 카드와 사용 안내 줄: Mac 과 같은 자리의 폰 화면, 폰에 없는 화면은 false(이 화면은 지금 열 수 없어요)', async (t) => {
  const s = await answered(t, [], [{ kind: 'guide', id: 'notify', title: '알림', open: 'notify' }]);
  assert.equal(s.on.open({ id: ID(3), kind: 'B', action: 'settings.appearance' }), true);
  assert.equal(s.on.open({ id: ID(4), kind: 'B', action: 'svcBots' }), true);
  assert.equal(s.on.open({ id: ID(5), kind: 'B', action: 'newTask' }), true);
  assert.equal(s.on.open({ id: ID(6), kind: 'B', action: 'help' }), false);
  assert.equal(s.on.open({ id: ID(7), kind: 'B', action: 'replaySetup' }), false, '처음 설정 다시 보기가 없는 폰');
  s.answer.props.onOpen({ kind: 'guide', id: 'notify', title: '알림', open: 'notify' });
  s.answer.props.onOpen({ kind: 'guide', id: 'x', title: 'x' });
  assert.deepEqual(s.calls.filter(([x]) => x !== 'start'), [['go', 'settings.display'], ['tab', 'svc'], ['newTask'], ['go', 'settings.push']]);
});

test('이어 묻기: 앞선 카드 번호와 묻기 번호만 보내요(내용은 Mac 이 이 폰에 보낸 기록으로), 첫 질문과 다른 Mac 의 답은 싣지 않아요', async (t) => {
  const cards = [{ id: ID(1), kind: 'D', summary: '방해 금지를 켜요', action: 'notify.dnd' }, { id: ID(2), kind: 'B', summary: '열어요', action: 'settings.notify' }];
  const s = await answered(t, cards);
  await s.submit('그럼 알림도 꺼 줘');
  const starts = s.calls.filter(([x]) => x === 'start');
  assert.deepEqual(starts[0], ['start', '설정 바꿔 줘', null], '첫 질문은 참조 없이');
  assert.deepEqual(starts[1], ['start', '그럼 알림도 꺼 줘', { cards: [ID(1), ID(2)], runs: ['run-1'] }]);
  assert.doesNotMatch(JSON.stringify(starts[1][2]), /notify\.dnd|summary|방해/, '카드 내용은 보내지 않아요');
  await s.hear({ id: 'run-2', state: 'answer', text: '답2', refs: [], cards: [] });
  s.remote.mac = { sid: 'mac-b' };
  await s.submit('다른 Mac 으로');
  assert.deepEqual(s.calls.filter(([x]) => x === 'start')[2], ['start', '다른 Mac 으로', null], '다른 Mac 의 답 기록은 그 Mac 에 없어요');
});

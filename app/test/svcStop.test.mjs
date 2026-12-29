// 채널에서 부른 서비스 봇 멈추기(진행 카드 머리 줄의 [멈추기], S2B-34). Mac 의 카드를 실제로 그리고 눌러 봐요. 서버는 server/test/svcStop.test.js, 폰은 mobile/test/svc-stop.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundle, screen } from './botScreen.mjs';
import { cardText } from '../electron/serviceBots/post.mjs';
import { canStopRun, cardOf, cardRun } from '../src/lib/serviceBots.js';

const { Card, Calls } = await bundle({ Card: ['components/Message.jsx', 'SvcRunCard'], Calls: ['components/Message.jsx', 'SvcCalls'] });
const features = { svcBotStop: true };
const card = (state, meta = {}) => ({ id: 5, authorId: 2, authorIsAi: true, body: cardText({ state, step: '로그 읽기', waitFor: 'Bash' }), meta: { svcBot: { id: 3, name: '정리 봇', run: 40 }, svcAskedBy: 1, ...meta } });
const stops = (ui) => ui.all((n) => n.tagName === 'BUTTON' && n.textContent === '멈추기').length;

test('도는 중·확인 기다림·Mac 기다림이면 부른 사람과 주인에게만 있어요', async (t) => {
  for (const [state, run, live] of [['running', 'running', true], ['needs_owner', 'needs_owner', true], ['requeued', 'waiting_mac', true], ['cancelled', 'cancelled', false], ['failed', 'failed', false]]) {
    for (const [id, can] of [[1, true], [2, true], [9, false]]) {
      const ui = await screen(t);
      await ui.show(Card, { m: card(state), run: { id: 40, state: run }, ctx: { user: { id, features } }, names: [], me: '나' });
      assert.equal(stops(ui), live && can ? 1 : 0, `${state} ${id}`);
      await ui.hide();
    }
  }
  assert.equal(canStopRun(card('running'), 'running', { meId: 1, features: {} }), false, '옛 서버');
  assert.equal(canStopRun(card('running', { svcAskedBy: undefined }), 'running', { meId: 1, features }), false, '스스로 도는 일은 주인만');
});

test('누르면 서버에 한 번 알리고 카드가 바뀔 때까지 그대로, 멈춘 뒤에는 카드에 남아요', async (t) => {
  const ui = await screen(t, { api: async () => ({}) });
  const props = { m: card('running'), run: { id: 40, state: 'running' }, ctx: { user: { id: 1, features }, onToast: assert.fail }, names: [], me: '나' };
  await ui.show(Card, props);
  await ui.press('멈추기');
  assert.deepEqual(ui.calls.filter((c) => c[0] === 'api'), [['api', 'POST', '/api/svc-bots/runs/40/stop', {}]]);
  await ui.act(() => new Promise((r) => setTimeout(r, 700)));
  assert.ok(ui.all((n) => n.tagName === 'BUTTON' && n.attrs['aria-busy'] === 'true').length, '멈추는 중');
  await ui.show(Card, { ...props, run: { id: 40, state: 'cancelled', error: 'cancelled' } });
  assert.match(ui.text(), /실행을 멈췄어요/);
  assert.equal(stops(ui), 0);
  await ui.hide();
});

test('주인이면 이 Mac 이 도는 일은 봇 홈의 [멈추기]와 같은 길로, 다른 Mac 이 도는 일은 서버로 멈춰요. 실패하면 알리고 단추가 남아요', async (t) => {
  for (const here of [true, false]) {
    const ui = await screen(t, { svcBotCancel: async () => here, api: async () => ({}) });
    await ui.show(Card, { m: card('running'), run: { id: 40, state: 'running' }, ctx: { user: { id: 2, features }, onToast: assert.fail }, names: [], me: '나' });
    await ui.press('멈추기');
    assert.deepEqual(ui.calls.filter((c) => ['svcBotCancel', 'api'].includes(c[0])).map((c) => c[0]), here ? ['svcBotCancel'] : ['svcBotCancel', 'api']);
    await ui.hide();
  }
  const said = [];
  const ui = await screen(t, { api: async () => { throw new Error('까닭'); } });
  await ui.show(Card, { m: card('running'), run: { id: 40, state: 'running' }, ctx: { user: { id: 1, features }, onToast: (...a) => said.push(a) }, names: [], me: '나' });
  await ui.press('멈추기');
  assert.deepEqual(said, [['까닭', null, 'error']]);
  for (let i = 0; i < 50 && !stops(ui); i++) await ui.act(() => new Promise((r) => setTimeout(r, 20)));
  assert.equal(stops(ui), 1);
  await ui.hide();
});

test('Mac 없이 서버가 끝낸 일은 카드 글이 그대로여도 멈춘 것으로 보여요(meta.svcBot.stopped)', () => {
  const m = card('requeued', { svcBot: { id: 3, name: '정리 봇', run: 40, stopped: true } });
  assert.equal(cardOf(m.body, cardRun(m)).state, 'cancelled');
  assert.equal(cardOf(card('requeued').body, cardRun(card('requeued'))).state, 'requeued');
  assert.equal(cardOf(cardText({ state: 'done', result: '끝' }), cardRun(m)).state, 'done', '이미 끝난 카드는 그대로');
});

test('Mac 이 돌아오지 않아 서버가 끝낸 일은 카드 글이 그대로여도 끝난 것으로 보이고 멈추기가 없어요(meta.svcBot.failed)', async (t) => {
  for (const [failed, words] of [['expired', /Mac이 꺼져 있어 하지 못했어요/], ['lease', /Mac이 응답하지 않아 멈췄어요/]]) {
    for (const state of ['running', 'needs_owner', 'requeued']) {
      const m = card(state, { svcBot: { id: 3, name: '정리 봇', run: 40, failed } });
      const seen = cardOf(m.body, cardRun(m));
      assert.equal(seen.state, 'failed', state);
      assert.equal(canStopRun(m, seen.state, { meId: 1, features }), false);
    }
    const ui = await screen(t, {});
    await ui.show(Card, { m: card('running', { svcBot: { id: 3, name: '정리 봇', run: 40, failed } }), run: null, ctx: { user: { id: 1, features }, onToast: assert.fail }, names: [], me: '나' });
    assert.match(ui.text(), words);
    assert.equal(stops(ui), 0);
    await ui.hide();
  }
});

test('카드가 아직 없는 부르기(정함 176): 부른 글 아래의 줄 끝에서 멈추고, 끝난 까닭은 그 줄에 남아요', async (t) => {
  const ui = await screen(t, { api: async () => ({}), svcBotCancel: assert.fail });
  const asked = (line, authorId = 1) => ({ id: 5, authorId, body: '@정리 봇 봐 줘', meta: { svcMentions: [3], svcCalls: [{ bot: 3, name: '정리 봇', run: 40, ...line }] } });
  const wait = { state: 'waiting', until: new Date(Date.now() + 3600e3).toISOString() };
  const ctx = { user: { id: 1, features }, canPost: true, onToast: assert.fail };
  for (const [m, c] of [[asked(wait, 2), ctx], [asked(wait), { ...ctx, canPost: false }]]) {
    await ui.show(Calls, { m, ctx: c });
    assert.match(ui.text(), /주인 Mac이 꺼져 있어 기다려요/);
    assert.equal(stops(ui), 0);
  }
  await ui.show(Calls, { m: asked(wait), ctx });
  await ui.press('멈추기');
  assert.deepEqual(ui.calls.filter((c) => c[0] === 'api'), [['api', 'POST', '/api/svc-bots/runs/40/stop', {}]]);
  await ui.show(Calls, { m: asked({ state: 'cancelled', error: 'cancelled' }), ctx });
  assert.match(ui.text(), /정리 봇\u00a0· 실행을 멈췄어요/);
  assert.equal(stops(ui), 0);
  await ui.show(Calls, { m: { ...asked(wait), meta: { svcMentions: [3] } }, ctx });
  assert.equal(ui.text(), '', '카드가 올라왔거나 곧 올라올 것');
  await ui.hide();
});

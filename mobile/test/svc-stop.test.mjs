// 채널에서 부른 서비스 봇 멈추기(진행 카드 머리 줄의 [멈추기], S2B-34). Mac 과 같은 규칙(app/test/svcStop.test.mjs)
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { createServer } from 'vite';
import { fakePage, findAll, propsOf } from './support/dom.mjs';
import { cardText } from '../../app/electron/serviceBots/post.mjs';

const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { SvcRunCard } = await server.ssrLoadModule('/src/ui/SvcMessage.jsx');
const card = (state, meta = {}) => ({ id: 5, authorId: 2, authorIsAi: true, body: cardText({ state, step: '로그 읽기' }), meta: { svcBot: { id: 3, name: '정리 봇', run: 40 }, svcAskedBy: 1, ...meta } });
const me = (id, features = { svcBotStop: true }) => ({ id, name: '나', features });

async function draw(t, props) {
  const doc = fakePage(t);
  const host = doc.createElement('div'); doc.body.appendChild(host);
  const root = createRoot(host);
  await act(async () => root.render(React.createElement(SvcRunCard, { names: [], toast: assert.fail, room: {}, ...props })));
  return { text: () => doc.body.textContent, close: () => act(async () => root.unmount()),
    stops: () => findAll(doc.body, (n) => n.nodeType === 1 && n.tagName === 'BUTTON' && n.textContent.includes('멈추기')) };
}

test('부른 사람과 주인에게만 멈추기가 있고, 옛 서버이거나 끝난 일에는 없어요', async (t) => {
  for (const [state, who, n] of [['running', me(1), 1], ['requeued', me(2), 1], ['needs_owner', me(1), 1], ['running', me(9), 0], ['running', me(1, {}), 0], ['cancelled', me(1), 0]]) {
    const page = await draw(t, { m: card(state), me: who });
    assert.equal(page.stops().length, n, `${state} ${who.id}`);
    await page.close();
  }
});

test('누르면 서버에 알리고, 카드가 바뀔 때까지 다시 눌리지 않아요', async (t) => {
  const calls = [];
  const page = await draw(t, { m: card('running'), me: me(1), room: { api: async (...a) => { calls.push(a); } } });
  const [el] = page.stops();
  await act(async () => { await propsOf(el).onClick({ currentTarget: el, target: el, preventDefault() {}, stopPropagation() {} }); });
  assert.deepEqual(calls, [['POST', '/api/svc-bots/runs/40/stop', {}]]);
  assert.equal(propsOf(page.stops()[0]).disabled, true);
  await page.close();
});

test('Mac 없이 서버가 끝낸 일은 카드 글이 그대로여도 멈춘 것으로 보여요', async (t) => {
  const page = await draw(t, { m: card('requeued', { svcBot: { id: 3, run: 40, stopped: true } }), me: me(1) });
  assert.match(page.text(), /실행을 멈췄어요/);
  assert.equal(page.stops().length, 0);
  await page.close();
});

test('Mac 이 돌아오지 않아 서버가 끝낸 일은 카드 글이 그대로여도 끝난 것으로 보여요(Mac 과 같음)', async (t) => {
  for (const [failed, words] of [['expired', /Mac이 꺼져 있어 하지 못했어요/], ['lease', /Mac이 응답하지 않아 멈췄어요/]]) {
    const page = await draw(t, { m: card('running', { svcBot: { id: 3, run: 40, failed } }), me: me(1) });
    assert.match(page.text(), words);
    assert.equal(page.stops().length, 0);
    await page.close();
  }
});

test('확인을 기다리는 내 봇의 카드는 답할 곳(봇 화면)으로 가요. 부른 동료에게는 상태만', async (t) => {
  const seen = [];
  const goes = () => findAll(document.body, (n) => n.nodeType === 1 && n.tagName === 'BUTTON' && n.textContent.includes('확인하러 가기'));
  for (const [state, who, n] of [['needs_owner', me(2), 1], ['needs_owner', me(1), 0], ['running', me(2), 0]]) {
    const page = await draw(t, { m: card(state), me: who, onSvcBot: (b) => seen.push([b.id, b.name]) });
    assert.equal(goes().length, n, `${state} ${who.id}`);
    if (n) await act(async () => { propsOf(goes()[0]).onClick({}); });
    await page.close();
  }
  assert.deepEqual(seen, [[3, '정리 봇']]);
});

test('카드가 아직 없는 부르기(정함 176): 부른 글 아래 줄에서 기다리는 까닭을 보고 멈춰요. 끝난 까닭은 줄에 남아요', async (t) => {
  const { default: Message } = await server.ssrLoadModule('/src/ui/Message.jsx');
  const doc = fakePage(t), calls = [];
  const host = doc.createElement('div'); doc.body.appendChild(host);
  const root = createRoot(host);
  const noop = () => {};
  const show = (line, { authorId = 1, canPost = true } = {}) => act(async () => root.render(React.createElement(Message, {
    m: { id: 5, roomId: 7, kind: 'chat', authorId, authorName: '나', body: '@정리 봇 봐 줘', createdAt: '2026-12-28T00:00:00Z', reactions: [], meta: { svcMentions: [3], ...(line ? { svcCalls: [{ bot: 3, name: '정리 봇', run: 40, ...line }] } : {}) } },
    room: { api: async (...a) => { calls.push(a); } }, roomId: 7, me: me(1), names: [], byId: new Map(), people: new Map(), canPost, toast: assert.fail, onMenu: noop, onReply: noop, onThread: noop, onReact: noop, onFile: noop,
  })));
  const lines = () => findAll(doc.body, (n) => n.nodeType === 1 && /(^| )bot-line( |$)/.test(n.getAttribute?.('class') || '')).map((n) => n.textContent);
  const stops = () => findAll(doc.body, (n) => n.nodeType === 1 && n.tagName === 'BUTTON' && n.textContent === '멈추기');
  const wait = { state: 'waiting', until: new Date(Date.now() + 3600e3).toISOString() };
  await show(wait, { authorId: 2 });
  assert.match(lines().join('|'), /^정리 봇\u00a0· 주인 Mac이 꺼져 있어 기다려요 · .+까지$/);
  assert.equal(stops().length, 0, '남이 부른 것');
  await show(wait);
  const [el] = stops();
  await act(async () => { await propsOf(el).onClick({ currentTarget: el, target: el, preventDefault() {}, stopPropagation() {} }); });
  assert.deepEqual(calls, [['POST', '/api/svc-bots/runs/40/stop', {}]]);
  await show({ state: 'failed', error: 'expired' });
  assert.deepEqual([lines(), stops().length], [['정리 봇\u00a0· Mac이 꺼져 있어 하지 못했어요.'], 0]);
  await show(null);
  assert.deepEqual(lines(), []);
  await act(async () => root.unmount());
});

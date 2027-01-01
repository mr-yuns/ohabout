// 봇을 부르며 답장으로 건 글이 봇에게 보내지지 않는 글이면 보내기 전에 입력칸 아래에 알려요(Mac 과 같은 app/src/lib/heldQuote.js, app/test/heldQuote.test.mjs)
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { createServer } from 'vite';
import { createRoot } from 'react-dom/client';
import { fakePage } from './support/dom.mjs';

const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { default: Composer } = await server.ssrLoadModule('/src/ui/Composer.jsx');
await server.ssrLoadModule('/src/ui/Game.jsx'); // 입력칸이 한가할 때 스스로 불러오는 화면. 불러오는 도중에 서버를 닫으면 시험이 끝나지 않아요
const NOTE = '쓴 사람이 허용하지 않아 봇은 이 메시지를 볼 수 없어요.';
const members = [{ userId: 1, name: '나', ai: 'claude', aiMentionStatus: 'online' }, { userId: 2, name: '박밥', ai: 'codex', aiMentionStatus: 'online' }];

async function open(t, { authors, heldAsk = 0, heldNote = '', consents = { grants: [], revoked: [], together: true }, ...state }) {
  const doc = fakePage(t);
  globalThis.ResizeObserver ||= class { observe() {} disconnect() {} };
  const box = doc.createElement('div');
  doc.body.appendChild(box);
  const root = createRoot(box);
  const asked = [];
  let now = { text: '', files: [], replyTo: null, askTo: null, aiPicks: [], busy: false, error: '', ...state };
  const subs = new Set();
  const draft = { subscribe: (fn) => { subs.add(fn); return () => subs.delete(fn); }, snapshot: () => now, edit: (x) => { now = { ...now, ...x }; for (const fn of subs) fn(); }, takeCarry: () => null, carry() {}, follow() {} };
  const room = { on() {}, off() {}, api: async (method, path) => { asked.push(path); return path === '/api/me/ai-consents' ? consents : { authors: authors || [], callers: [] }; } };
  await act(async () => root.render(React.createElement(Composer, { room, roomId: 7, draft, members, me: { id: 1 }, heldAsk, heldNote, onSend() {}, onOpenFile() {}, toast() {} })));
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  await settle();
  return { asked, text: () => box.textContent, edit: async (x) => { await act(async () => draft.edit(x)); await settle(); }, close: () => act(async () => root.unmount()) };
}
const replyTo = { id: 30, roomId: 7, kind: 'chat', authorId: 2, authorName: '박밥', body: '내일 두 시에 만나요', meta: {} };

test('답장으로 건 글을 쓴 사람이 허용하지 않았으면 봇을 부를 때 알리고, 봇 이름을 지우면 사라져요', async (t) => {
  const page = await open(t, { replyTo, text: '이거 봐 줘' });
  assert.ok(!page.text().includes(NOTE), '봇을 부르지 않는 답장');
  await page.edit({ text: '@나님의 봇 이거 봐 줘' });
  assert.deepEqual(page.asked, ['/api/rooms/7/ai-consents?provider=claude']);
  assert.ok(page.text().includes(NOTE), page.text());
  await page.edit({ text: '이거 봐 줘' });
  assert.ok(!page.text().includes(NOTE));
  await page.close();
});

test('허용한 사람의 글이면 아무 말도 하지 않아요', async (t) => {
  const page = await open(t, { authors: [2], replyTo, text: '@나님의 봇 이거 봐 줘' });
  assert.equal(page.asked.length, 1);
  assert.ok(!page.text().includes(NOTE));
  await page.close();
});

test('내가 쓴 메시지에 답장: 보낼 때 함께 물으므로 알리지 않고, 내 글을 일부러 껐을 때만 내 메시지라고 말해요(Mac 과 같은 색)', async (t) => {
  const mine = { ...replyTo, authorId: 1, authorName: '나' };
  let page = await open(t, { replyTo: mine, text: '@나님의 봇 이거 봐 줘' });
  assert.deepEqual(page.asked, ['/api/rooms/7/ai-consents?provider=claude', '/api/me/ai-consents']);
  assert.doesNotMatch(page.text(), /볼 수 없어요/);
  await page.close();
  page = await open(t, { replyTo: mine, text: '@나님의 봇 이거 봐 줘', consents: { grants: [], revoked: [{ provider: 'claude', scope: 'context', roomId: 7, version: 1 }], together: true } });
  assert.match(page.text(), /내 메시지를 보내도록 허용하지 않아 봇은 이 메시지를 볼 수 없어요\./);
  assert.ok(!page.text().includes(NOTE));
  await page.close();
  assert.match(readFileSync(new URL('../src/ui/Composer.jsx', import.meta.url), 'utf8'), /className="inline-error warn" role="status">\{t\(quoteHeld \|\| heldNote\)\}/);
});

test('스레드에서 [봇에게 묻기]로 고른 글은 허용한 글만 내 글에 인용하고, 아니면 알려요(글을 비우면 끝)', async (t) => {
  const page = await open(t, { heldAsk: 1, heldNote: 'composer.quoteHeld', text: '@나님의 봇 ' });
  assert.ok(page.text().includes(NOTE), page.text());
  await page.edit({ text: '' });
  await page.edit({ text: '@나님의 봇 안녕' });
  assert.ok(!page.text().includes(NOTE));
  await page.close();
  // 내 글이 되어 그대로 보내지는 인용이라, 허용을 확인한 글(false)일 때만 넣어요
  const screen = readFileSync(new URL('../src/ui/RoomScreen.jsx', import.meta.url), 'utf8');
  assert.match(screen, /const quote = held === false \? askBotQuote\(/);
  assert.match(readFileSync(new URL('../../app/src/components/ThreadPanel.jsx', import.meta.url), 'utf8'), /quoteText: held \? '' : askBotQuote\(/);
  // 확인하지 못했으면(null) 인용도 @봇도 넣지 않고 알려요
  assert.match(screen, /if \(threadId && held === null\) \{[^\n]*toast\([^\n]*return; \}\n *const quote = /);
});

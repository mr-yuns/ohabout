// 봇이 에이전트 결과를 받는 사람에게 맞춰 다시 쓴 글(에이전트 → 봇 → 채널): 폰도 Mac 처럼 원문을 접어 붙이고, 펼치면 보기만 해요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const here = fileURLToPath(new URL('..', import.meta.url));
const noop = () => {};

test('봇이 다시 쓴 글: 원문 보기를 접어 붙이고, 열 수 없으면 그렇다고, 사람이 쓴 글에는 없음', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { default: Message } = await server.ssrLoadModule('/src/ui/Message.jsx');
    const people = new Map([[3, { userId: 3, name: '김담당', ai: 'claude' }], [8, { userId: 8, name: '박디자인', ai: 'none' }]]);
    const render = (m) => renderToStaticMarkup(React.createElement(Message, {
      m: { id: 51, roomId: 7, kind: 'ai_note', authorId: 3, authorName: '김담당', authorIsAi: true, body: '박디자인님, 금요일까지 시안 한 장만 골라 주세요.', createdAt: '2026-12-09T09:00:00Z', reactions: [], ...m },
      room: {}, roomId: 7, place: 'channel', me: { id: 8, name: '박디자인' }, names: [], byId: new Map(), people, canPost: true, onMenu: noop, onReply: noop, onThread: noop, onReact: noop, onFile: noop,
    }));
    const html = render({ meta: { shared: true, relay: { original: '시안 A·B 가운데 하나를 골라야 해요. 마감은 금요일.' } } });
    assert.match(html, /<details class="relay-original"><summary>원문 보기<\/summary>/);
    assert.ok(html.includes('시안 A·B 가운데 하나를 골라야 해요.'), '펼치면 원문');
    assert.doesNotMatch(html, /<details[^>]*open/, '처음에는 접혀 있음');
    assert.doesNotMatch(html.split('relay-original')[1], /<button|<textarea|<input/, '보기만');
    assert.ok(render({ meta: { relay: { locked: true } } }).includes('원문을 아직 열 수 없어요.'));
    assert.doesNotMatch(render({ meta: { shared: true } }), /relay-original/, '원문이 없으면 없음');
    assert.doesNotMatch(render({ kind: 'chat', authorIsAi: false, meta: { relay: { original: '가짜' } } }), /relay-original/, '사람 글에는 없음');
  } finally { await server.close(); }
});

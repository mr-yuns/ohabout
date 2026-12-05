// 폰 글 아래 봇끼리 부르기 줄(Mac Message.jsx MentionProgress 와 같은 문구·규칙):
//   서버가 뺀 봇과 그 까닭(meta.botCallsSkipped), 줄기의 호출 수 상한으로 걸어 둔 호출(meta.botHeldWhy 'budget')의 안내
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BOT_HELD, BOT_HELD_BUDGET, BOT_SKIPPED } from '../../app/core/botName.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const noop = () => {};

test('뺀 봇의 까닭과 걸어 둔 까닭(hop·budget)을 Mac 과 같은 문구로 보여요', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { default: Message } = await server.ssrLoadModule('/src/ui/Message.jsx');
    const people = new Map([[3, { userId: 3, name: '나', ai: 'claude' }], [8, { userId: 8, name: '박밥', ai: 'kiro', aiMentionStatus: 'online' }], [9, { userId: 9, name: '최국', ai: 'codex', aiMentionStatus: 'online' }]]);
    const render = (meta) => renderToStaticMarkup(React.createElement(Message, {
      m: { id: 51, roomId: 7, kind: 'chat', authorId: 3, authorName: '나', authorIsAi: true, body: '의견 주세요', createdAt: '2026-11-29T09:00:00Z', reactions: [], meta },
      room: {}, roomId: 7, me: { id: 3, name: '나' }, names: [], byId: new Map(), people, canPost: true, onMenu: noop, onReply: noop, onThread: noop, onReact: noop, onFile: noop,
    }));
    const skipped = render({ botHop: 1, botCallsSkipped: [{ userId: 8, why: 'old_app' }, { userId: 9, why: 'fanout' }] });
    assert.ok(skipped.includes(BOT_SKIPPED.old_app) && skipped.includes(BOT_SKIPPED.fanout));
    assert.match(skipped, /박밥님의 봇 · /);
    const hop = render({ botHop: 4, botHeld: true, botHeldWhy: 'hop', aiMentions: [8], aiMentionStates: { 8: 'held' } });
    assert.ok(hop.includes(BOT_HELD) && !hop.includes(BOT_HELD_BUDGET));
    const budget = render({ botHop: 2, botHeld: true, botHeldWhy: 'budget', aiMentions: [8], aiMentionStates: { 8: 'held' } });
    assert.ok(budget.includes(BOT_HELD_BUDGET));
  } finally { await server.close(); }
});

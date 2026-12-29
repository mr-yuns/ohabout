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

test('대화방 본문에서는 답변 대기·준비 중을 글 아래 줄로 그리지 않고(입력칸 위 상태 줄), 스레드와 연결 대기는 그대로예요', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { default: Message } = await server.ssrLoadModule('/src/ui/Message.jsx');
    const people = new Map([[3, { userId: 3, name: '나', ai: 'claude' }], [8, { userId: 8, name: '박밥', ai: 'kiro', aiMentionStatus: 'online' }], [9, { userId: 9, name: '최국', ai: 'codex', aiMentionStatus: 'offline' }]]);
    const render = (inThread, features = {}) => renderToStaticMarkup(React.createElement(Message, {
      m: { id: 52, roomId: 7, kind: 'chat', authorId: 3, authorName: '나', body: '@박밥 @최국 봐 주세요', createdAt: '2026-11-29T09:00:00Z', reactions: [], meta: { aiMentions: [8, 9], aiMentionStates: { 8: 'working', 9: 'pending' } } },
      room: {}, roomId: 7, me: { id: 3, name: '나', features }, names: [], byId: new Map(), people, canPost: true, inThread, onMenu: noop, onReply: noop, onThread: noop, onReact: noop, onFile: noop,
    }));
    const main = render(false);
    assert.doesNotMatch(main, /박밥님의 봇 · /, '준비 중은 상태 줄로');
    assert.match(main, /최국님의 봇 · /, '봇 연결 대기는 글 아래 그대로');
    assert.match(render(true), /박밥님의 봇 · /, '스레드는 글 아래 그대로');
    // [멈추기](S2B-06): 상태 줄이 없는 스레드에서는 진행 줄 끝에. 내가 부른 봇이고 답하는 중일 때만, 옛 서버에서는 없음
    assert.match(render(true, { botStop: true }), /박밥님의 봇 · [^<]*<\/span><button[^>]*>[\s\S]*?멈추기<\/button>/);
    assert.equal(render(true, { botStop: true }).split('멈추기').length, 2, '연결을 기다리는 봇에는 없음');
    assert.doesNotMatch(render(true), /멈추기/);
    assert.doesNotMatch(render(false, { botStop: true }), /멈추기/, '본문은 상태 줄에');
    // 공유 전 검토·주인 확인을 기다리는 것은 상태 줄에 없어, 본문에서도 글 아래 줄 끝에. 주인의 연결이 끊겼어도 멈출 수 있어요
    const waits = (state, authorId, inThread) => renderToStaticMarkup(React.createElement(Message, {
      m: { id: 52, roomId: 7, kind: 'chat', authorId, authorName: '나', body: '@최국 봐 주세요', createdAt: '2026-11-29T09:00:00Z', reactions: [], meta: { aiMentions: [9], aiMentionStates: { 9: state } } },
      room: {}, roomId: 7, me: { id: 3, name: '나', features: { botStop: true } }, names: [], byId: new Map(), people, canPost: true, inThread, onMenu: noop, onReply: noop, onThread: noop, onReact: noop, onFile: noop,
    }));
    for (const state of ['review', 'waiting']) {
      for (const inThread of [false, true]) assert.match(waits(state, 3, inThread), /최국님의 봇 · [^<]*<\/span><button[^>]*>[\s\S]*?멈추기<\/button>/, state);
      assert.doesNotMatch(waits(state, 8, false), /멈추기/, `${state}: 남이 부른 것`);
    }
  } finally { await server.close(); }
});

test('답하지 못한 봇 줄 끝에 ↻(다시 부르기): 내가 부른 글에만(Mac 과 같은 규칙)', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { default: Message } = await server.ssrLoadModule('/src/ui/Message.jsx');
    const people = new Map([[3, { userId: 3, name: '나', ai: 'claude' }], [8, { userId: 8, name: '박밥', ai: 'kiro', aiMentionStatus: 'online' }]]);
    const render = ({ why = '', features = { botAgain: true }, authorId = 3, canPost = true } = {}) => renderToStaticMarkup(React.createElement(Message, {
      m: { id: 53, roomId: 7, kind: 'chat', authorId, authorName: '나', body: '@박밥 봐 주세요', createdAt: '2026-11-29T09:00:00Z', reactions: [], meta: { aiMentions: [8], aiMentionStates: { 8: 'failed' }, ...(why ? { aiMentionFailures: { 8: why } } : {}) } },
      room: {}, roomId: 7, me: { id: 3, name: '나', features }, names: [], byId: new Map(), people, canPost, onMenu: noop, onReply: noop, onThread: noop, onReact: noop, onFile: noop,
    }));
    assert.match(render(), /답변을 받지 못했어요\.[\s\S]*aria-label="다시 부르기"/);
    assert.match(render({ why: 'owner_busy' }), /박밥님의 확인을 기다리는 요청이 많아요\.[\s\S]*aria-label="다시 부르기"/);
    for (const x of [{ why: 'secret_withheld' }, { features: {} }, { authorId: 8 }, { canPost: false }]) assert.doesNotMatch(render(x), /다시 부르기/, JSON.stringify(x));
  } finally { await server.close(); }
});

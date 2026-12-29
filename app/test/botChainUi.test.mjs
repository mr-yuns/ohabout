// 봇끼리 부르기 줄을 Mac 화면에 그려 봐요: 서버가 뺀 봇과 그 까닭(meta.botCallsSkipped),
// 줄기의 호출 수 상한으로 걸어 둔 호출(meta.botHeldWhy 'budget')의 안내. 문구는 core/botName.mjs 에 모았어요(폰과 같음).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BOT_HELD, BOT_HELD_BUDGET, BOT_SKIPPED } from '../core/botName.mjs';

const dir = fs.mkdtempSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '.tmp-chain-ui-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const out = path.join(dir, 'message.mjs');
await build({ entryPoints: [fileURLToPath(new URL('../src/components/Message.jsx', import.meta.url))], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.png': 'dataurl' } });
const { default: Message } = await import(pathToFileURL(out).href);
const members = [{ userId: 3, name: '나', ai: 'claude' }, { userId: 8, name: '박밥', ai: 'kiro', aiMentionStatus: 'online' }, { userId: 9, name: '최국', ai: 'codex', aiMentionStatus: 'online' }];
const render = (meta, over = {}, ctx = {}) => renderToStaticMarkup(React.createElement(Message, { m: { id: 51, roomId: 7, kind: 'chat', authorId: 3, authorName: '나', authorIsAi: true, body: '@박밥님의 봇 @최국님의 봇', createdAt: '2026-11-29T09:00:00Z', reactions: [], ...over, meta }, stamp: true, ctx: { user: { id: 3, name: '나' }, members, names: [], canPost: true, roomId: 7, ...ctx } }));

test('봇 글이 부른 봇 가운데 서버가 뺀 봇은 까닭과 함께 보여요(부른 봇이 하나도 남지 않아도)', () => {
  const html = render({ botHop: 1, botChain: { root: 40, readers: [3] }, botCallsSkipped: [{ userId: 8, why: 'old_app' }, { userId: 9, why: 'fanout' }] });
  assert.ok(html.includes(BOT_SKIPPED.old_app), '옛 앱');
  assert.ok(html.includes(BOT_SKIPPED.fanout), '폭 제한');
  assert.match(html, /박밥님의 봇/);
  // 모르는 까닭은 보이지 않아요
  assert.ok(!render({ botHop: 1, botCallsSkipped: [{ userId: 8, why: 'secret' }] }).includes('부르지 않았어요'));
});

test('걸어 둔 호출: hop 상한이면 "3번을 넘었어요", 줄기의 호출 수 상한이면 "8번을 넘었어요"로 안내해요', () => {
  const hop = render({ botHop: 4, botHeld: true, botHeldWhy: 'hop', aiMentions: [8], aiMentionStates: { 8: 'held' } });
  assert.ok(hop.includes(BOT_HELD) && !hop.includes(BOT_HELD_BUDGET));
  const budget = render({ botHop: 2, botHeld: true, botHeldWhy: 'budget', aiMentions: [8], aiMentionStates: { 8: 'held' } });
  assert.ok(budget.includes(BOT_HELD_BUDGET) && !budget.includes(BOT_HELD));
  assert.match(budget, /이어 하기/);
});

test('부르지 않은 봇의 이름(봇을 빼고 보낸 글·뺀 봇)도 봇 이름으로 칠해, 그 사람을 부른 것처럼 보이지 않아요', () => {
  for (const meta of [{}, { aiMentions: [9], aiMentionStates: { 9: 'answered' } }]) {
    const html = render(meta);
    assert.match(html, />@박밥님의 봇</, JSON.stringify(meta));
    assert.doesNotMatch(html, />@박밥</);
    assert.match(html, />@최국님의 봇</);
  }
});

test('공유 전 검토·주인 확인을 기다리는 부르기는 상태 줄에 없어, 부른 사람의 글 아래 줄 끝에 [멈추기]가 있어요(폰은 mobile/test/bot-chain-lines.test.mjs)', () => {
  const user = { id: 3, name: '나', features: { botStop: true } };
  const draw = (state, authorId = 3, more = {}) => render({ aiMentions: [8], aiMentionStates: { 8: state } }, { authorIsAi: false, authorId }, { user, statusLine: true, ...more });
  for (const state of ['review', 'waiting']) {
    assert.match(draw(state), /박밥님의 봇[^<]*<\/span><button[^>]*>[\s\S]*?멈추기/, state);
    assert.doesNotMatch(draw(state, 9), /멈추기/, `${state}: 남이 부른 것`);
    assert.doesNotMatch(draw(state, 3, { user: { id: 3, name: '나', features: {} } }), /멈추기/, `${state}: 옛 서버`);
  }
  assert.doesNotMatch(draw('working'), /멈추기/, '답하는 중인 것은 입력칸 위 상태 줄에서');
});

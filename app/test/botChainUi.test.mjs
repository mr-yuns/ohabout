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
const render = (meta) => renderToStaticMarkup(React.createElement(Message, { m: { id: 51, roomId: 7, kind: 'chat', authorId: 3, authorName: '나', authorIsAi: true, body: '@박밥님의 봇 @최국님의 봇', createdAt: '2026-11-29T09:00:00Z', reactions: [], meta }, stamp: true, ctx: { user: { id: 3, name: '나' }, members, names: [], canPost: true, roomId: 7 } }));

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

// 1.0.3 전체 점검에서 고친 폰 화면: 멈춘 봇 줄의 표시, 다이렉트 메시지 스레드의 문구, 시트 안 입력칸 모양, 날짜 줄바꿈
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ko, en } from './support/dict.mjs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
let vite;
let bots;
let me;
test.before(async () => {
  vite = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  bots = await vite.ssrLoadModule('/src/ui/SvcBots.jsx');
  me = await vite.ssrLoadModule('/src/ui/Me.jsx');
});
test.after(() => vite?.close());

test('멈춘 서비스 봇은 목록에서도 멈췄다고 보이고, 켜 둔 봇에는 보이지 않음', () => {
  const row = (state) => renderToStaticMarkup(React.createElement(bots.BotRow, { bot: { id: 'b1', name: '배포 알리미', state, places: 1, active: [], live: [], last: null, next: null }, asks: [], now: Date.now(), onOpen() {} }));
  assert.match(row('paused'), /멈춤/);
  assert.doesNotMatch(row('on'), /멈춤/);
});

test('앱 정보: 버전 번호는 한 번만', () => {
  const html = renderToStaticMarkup(React.createElement(me.AboutPage, { onBack() {}, onWhatsNew() {}, releases: [{ id: '9.8.7' }] }));
  assert.match(html, /새로운 기능/);
  assert.doesNotMatch(html, /9\.8\.7/);
});

test('다이렉트 메시지 스레드에서는 "다이렉트 메시지에도 보내기", 답글이 없으면 수를 적지 않음', () => {
  const s = read('../src/ui/RoomScreen.jsx');
  assert.match(s, /'composer\.alsoDm' : 'composer\.alsoChannel'/);
  assert.match(s, /threadId && i === 0 && replyCount > 0 \?/);
  for (const say of [ko, en]) assert.notEqual(say('composer.alsoDm'), say('composer.alsoChannel'));
});

test('시트 안의 입력칸은 모두 같은 모양, 날짜는 줄 가운데서 끊기지 않음', () => {
  const side = read('../src/ui/sidePanel.css');
  for (const field of ['.sheet .poll-edit-option > input:not([aria-invalid="true"])', '.sheet .emoji-top', '.sheet .rep-note-field textarea', '.sheet .ai-handoff-box textarea']) assert.ok(side.includes(`${field},`), field);
  for (const field of ['.sheet .poll-edit-option > input:not(:focus,', '.sheet .rep-note-field textarea:not(:focus)', '.sheet .field > :is(select, input):not(:focus,']) assert.ok(side.includes(field), field); // 누른 칸은 테두리로 보여요
  assert.match(read('../src/mobile.css'), /\.nav-sub time \{ white-space: nowrap; \}/);
  for (const f of ['OrgAdmin', 'RoomDetails', 'ReportsBlocks']) assert.match(read(`../src/ui/${f}.jsx`), /<DotLine items=\{\[.*<time dateTime=/, f);
});

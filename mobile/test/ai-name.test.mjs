// 봇 이름과 멘션 칠하기: 어디서든 봇 이름(별칭, 없으면 "○○님의 봇")으로 쓰고, 본문의 "@○○님의 봇"·옛 "@○○님의 AI" 는 통째로 봇 멘션 하나(파랑)로,
// 나(사람)를 부른 것만 내 멘션(.me, 노랑)으로 칠합니다(2026-11 점검: "@회사 서브 관리자" 만 노랗게 칠해져 나를 부른 것처럼 보였음).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { authorOf, mentionNames } from '../src/ui/replyHead.js';
import { findRoomMessageHit } from '../src/ui/roomSearch.js';

const here = fileURLToPath(new URL('..', import.meta.url));
const ME = '회사 서브 관리자';
const MEMBERS = [{ name: '회사 관리자' }, { name: ME }, { name: '회사 직원', botAlias: '도우미' }];

test('봇 이름은 한 곳(core/botName.mjs)에서 만들고, 멘션 이름에 구성원마다 봇 표기(별칭·기본 이름·옛 표기)를 더합니다', () => {
  assert.equal(authorOf({ authorName: ME, authorIsAi: true }), '회사 서브 관리자님의 봇');
  assert.deepEqual(mentionNames([{ name: '가' }, { name: '나', botAlias: '비서' }]),
    ['가', '나', '가님의 봇', '가님의 AI', '비서', '나님의 봇', '나님의 AI']);
  assert.equal(findRoomMessageHit({ id: 3, body: '점심 정해요', authorName: ME, authorIsAi: true }, '점심').author, '회사 서브 관리자님의 봇');
  assert.equal(findRoomMessageHit({ id: 4, body: '점심 정해요', authorName: ME }, '점심').author, ME);
});

test('본문의 "@○○님의 봇"·"@별칭"·옛 "@○○님의 AI" 는 봇 멘션 하나로, 나를 부른 사람 멘션만 .me 로 칠합니다', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { Markdown } = await server.ssrLoadModule('@app/lib/markdown.jsx');
    const draw = (text) => renderToStaticMarkup(React.createElement(Markdown, { text, names: mentionNames(MEMBERS), me: ME }));
    const bot = draw('@회사 서브 관리자님의 봇 다음 주 팀 점심 장소 투표 만들어 줘');
    assert.match(bot, /<span class="mention">@회사 서브 관리자님의 봇<\/span> 다음 주/);
    assert.doesNotMatch(bot, /mention me/);
    assert.match(draw('@회사 서브 관리자님의 AI 정리해 줘'), /<span class="mention">@회사 서브 관리자님의 봇<\/span>/, '옛 앱 표기는 새 이름으로 보임(글은 그대로)');
    assert.match(draw('@회사 서브 관리자 확인해 주세요'), /<span class="mention me">@회사 서브 관리자<\/span> 확인/);
    assert.match(draw('@도우미 정리해 줘'), /<span class="mention">@도우미<\/span>/);

    const { RoomRow } = await server.ssrLoadModule('/src/ui/Rooms.jsx');
    const row = renderToStaticMarkup(React.createElement(RoomRow, { r: { id: 3, title: '점심', last: { id: 9, authorName: ME, authorIsAi: true, body: '점심 후보를 정해 주세요.' } }, onOpen() {} }));
    assert.match(row, /회사 서브 관리자님의 봇: 점심 후보를 정해 주세요\./);
    assert.doesNotMatch(row, /님의 AI/);
  } finally {
    await server.close();
  }
});

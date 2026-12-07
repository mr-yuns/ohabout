// 서비스 봇 글의 이름 표시(폰): 홈 "안 읽은 것"·"최근"과 대화 목록의 마지막 글, 알림 탭·토스트 문구, 고른 글(인용), 답장 머리·방 안 찾기가
// 서비스 봇 글을 "○○님의 봇"이 아니라 봇 이름으로 보여요(2026-12 고침: 홈 미리보기가 "나주인님의 봇: …"으로 보였음).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { authorOf, replyHead } from '../src/ui/replyHead.js';
import { findRoomMessageHit } from '../src/ui/roomSearch.js';

const here = fileURLToPath(new URL('..', import.meta.url));
const SVC = { svcBot: { id: 4, name: 'CI 지킴이' } };
const svcMsg = { id: 30, kind: 'chat', authorId: 1, authorName: '나주인', authorIsAi: true, body: '원인을 찾았어요', meta: SVC };

test('홈 안 읽은 것·최근 줄과 대화 목록: 줄인 마지막 글(svcName)이면 "서비스 봇:"(시안), 별칭이 실려 와도 봇 이름 대신', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { RoomRow } = await server.ssrLoadModule('/src/ui/Rooms.jsx');
    const draw = (last) => renderToStaticMarkup(React.createElement(RoomRow, { r: { id: 3, title: '개발', unread: 1, last: { id: 9, kind: 'chat', authorName: '나주인', authorIsAi: true, body: '빌드를 고쳤어요', ...last } }, onOpen() {} }));
    const row = draw({ svcName: 'CI 지킴이', authorBotAlias: '도우미' });
    assert.match(row, /서비스 봇: 빌드를 고쳤어요/);
    assert.doesNotMatch(row, /나주인님의 봇|도우미:|CI 지킴이:/);
    assert.match(draw({ authorBotAlias: '도우미' }), /도우미: 빌드를 고쳤어요/, '사람의 봇 글은 그대로 별칭');
    assert.match(draw({}), /나주인님의 봇: 빌드를 고쳤어요/);
    // 홈은 같은 줄(RoomRow)을 씀
    assert.match(readFileSync(new URL('../src/ui/Home.jsx', import.meta.url), 'utf8'), /import \{ RoomRow \} from '\.\/Rooms\.jsx';/);
  } finally {
    await server.close();
  }
});

test('알림 탭·토스트: 서버 알림의 fromSvc 면 "서비스 봇 ‘CI 지킴이’가 …"', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  const { notifyText } = await server.ssrLoadModule('/src/ui/Notices.jsx');
  await server.close();
  assert.equal(notifyText({ kind: 'reply', from: 'CI 지킴이', fromBot: true, fromSvc: true }), '서비스 봇 ‘CI 지킴이’가 내 메시지에 답장했어요.');
  assert.equal(notifyText({ kind: 'chat', from: 'CI 지킴이', fromBot: true, fromSvc: true }), '서비스 봇 ‘CI 지킴이’가 새 메시지를 보냈어요.');
  assert.equal(notifyText({ kind: 'mention', from: '도우미', fromBot: true }), '도우미가 나를 멘션했어요.');
});

test('답장 머리·방 안 찾기·고른 글(인용): 봇 이름', async () => {
  assert.equal(authorOf(svcMsg, { botAlias: '도우미' }), 'CI 지킴이');
  assert.match(JSON.stringify(replyHead(svcMsg, null)), /CI 지킴이/);
  assert.equal(findRoomMessageHit({ ...svcMsg, body: '점심 정해요' }, '점심').author, 'CI 지킴이');
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { svcNameOf } = await server.ssrLoadModule('@core/botName.mjs');
    // 인용 줄(Message.jsx Quotes)의 글쓴이: svcNameOf(q) 먼저
    assert.equal(svcNameOf({ ai: true, author: '나주인', svcName: 'CI 지킴이' }), 'CI 지킴이');
    assert.equal(svcNameOf({ ai: false, author: '나주인', svcName: 'CI 지킴이' }), '');
    assert.match(readFileSync(new URL('../src/ui/Message.jsx', import.meta.url), 'utf8'), /<span className="quote-who">\{svcNameOf\(q\) \|\| \(q\.ai \? botAuthorName/);
  } finally {
    await server.close();
  }
});

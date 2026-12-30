// 서비스 봇 글의 이름 표시(폰): 대화 목록의 마지막 글, 알림 탭·토스트 문구, 고른 글(인용), 답장 머리·방 안 찾기가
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
import { load, phone, quietRoom } from './support/screen.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const SVC = { svcBot: { id: 4, name: 'CI 지킴이' } };
const svcMsg = { id: 30, kind: 'chat', authorId: 1, authorName: '나주인', authorIsAi: true, body: '원인을 찾았어요', meta: SVC };

test('대화 목록: 줄인 마지막 글(svcName)이면 봇 이름(대화의 글쓴이 줄과 같음), 별칭이 실려 와도 봇 이름 먼저', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { RoomRow } = await server.ssrLoadModule('/src/ui/Rooms.jsx');
    const { SlimContext } = await server.ssrLoadModule('/src/ui/slimRow.jsx');
    // 첫 화면의 두 줄 모양 그대로
    const draw = (last) => renderToStaticMarkup(React.createElement(SlimContext.Provider, { value: true }, React.createElement(RoomRow, { r: { id: 3, title: '개발', unread: 1, last: { id: 9, kind: 'chat', authorName: '나주인', authorIsAi: true, body: '빌드를 고쳤어요', ...last } }, onOpen() {} })));
    const row = draw({ svcName: 'CI 지킴이', authorBotAlias: '도우미' });
    assert.match(row, /CI 지킴이: 빌드를 고쳤어요/);
    assert.doesNotMatch(row, /나주인|도우미:|서비스 봇:/);
    // 진행 카드는 그림·개발 용어 없이 상태만. 번역 칸이 없는 옛 글도
    assert.match(draw({ svcName: 'CI 지킴이', body: '🟠 주인의 확인을 기다려요 · 서비스 봇 PC 작업 주인 Mac에서 확인해 주세요.' }), /CI 지킴이: 주인의 확인을 기다려요</);
    assert.match(draw({ authorBotAlias: '도우미' }), /도우미: 빌드를 고쳤어요/, '사람의 봇 글은 그대로 별칭');
    assert.match(draw({}), /나주인님의 봇: 빌드를 고쳤어요/);
    assert.match(draw({ authorIsAi: false }), /나주인: 빌드를 고쳤어요/);
    assert.match(draw({ authorIsAi: false, authorName: '이동료', body: '🟠 주인의 확인을 기다려요 · 다들 봐 주세요' }), /이동료: 🟠 주인의 확인을 기다려요 · 다들 봐 주세요/, '사람의 글은 그림까지 그대로');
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

test('찾기 결과와 채널 정보의 스레드 목록: 봇 이름, 사람의 봇이면 "○○님의 봇"(Mac 과 같음, S5P-49)', async (t) => {
  const { MessageHits } = await load('ui/Search.jsx');
  const { default: RoomDetails } = await load('ui/RoomDetails.jsx');
  const s = await phone(t);
  const hit = (id, more) => ({ id, roomId: 7, roomTitle: '배포 준비', authorId: 1, authorName: '나주인', authorIsAi: true, createdAt: '2026-12-27T01:00:00Z', preview: '빌드', ...more });
  // 별칭은 구성원 줄에서: 방마다 한 번만 묻고, 못 읽으면 "○○님의 봇"
  const asked = [];
  const api = async (method, path) => { asked.push(path); if (path.includes('/rooms/8/')) throw new Error('x'); return { members: [{ userId: 1, name: '나주인', botAlias: '도우미' }] }; };
  const withApi = { rooms: [], room: { api } };
  await s.open(MessageHits, { hits: [hit(1, { svcName: 'CI 지킴이' }), hit(2), hit(4), hit(3, { authorIsAi: false }), hit(5, { roomId: 8 })], query: '빌드', c: withApi }); await s.settle();
  assert.deepEqual(s.all('.room-name').map((x) => x.textContent), ['CI 지킴이', '도우미', '도우미', '나주인', '나주인님의 봇']);
  assert.deepEqual(asked, ['/api/rooms/7/members?ids=1', '/api/rooms/8/members?ids=1']);
  const thread = { count: 2, unread: 0, lastAt: '2026-12-27T01:00:00Z' };
  const messages = [{ ...svcMsg, roomId: 7, createdAt: '2026-12-27T01:00:00Z', thread }, { ...svcMsg, id: 31, roomId: 7, meta: {}, createdAt: '2026-12-27T01:00:00Z', thread }]; // 방을 읽은 글에는 별칭이 없어요
  const room = { ...quietRoom({ api: async (method, path) => (path === '/api/rooms/7/members?ids=1' ? api(method, path) : {}) }), user: { id: 1 } }; // 채널 정보가 받은 구성원에 없으면 그 사람만 물어요
  await s.open(RoomDetails, { room, roomId: 7, userId: 1, snapshot: { room: { id: 7, title: '배포 준비', kind: 'feature' }, me: { userId: 1 }, members: [] }, messages, loaded: 1, hasMore: false, open: true, onClose() {}, onThread() {} });
  await s.press(/^스레드/); await s.settle();
  assert.deepEqual(s.all('[data-post]').map((x) => x.querySelector('.nav-sub').textContent.split(' · ')[0]).sort(), ['CI 지킴이', '도우미']);
});

test('AI에게 묻기의 참고한 곳: 봇 이름. 옛 Mac 이 보낸 줄(봇 표시 없음)은 이름 그대로 보이고 눌러서 열림(정함 174)', async (t) => {
  const { default: Ask } = await load('ui/Ask.jsx');
  const s = await phone(t); const make = s.doc.createElement;
  s.doc.createElement = (tag) => Object.assign(make(tag), { toggleAttribute() {} });
  let hear = () => {}; const opened = [];
  const status = { enabled: true, noticed: true, agent: { id: 'codex', name: 'Codex', maker: 'OpenAI', via: 'native' }, ready: 'ok', reason: '', assist: false };
  const remote = { mac: { sid: 'mac-a', device: 'MacBook' }, picked: 'mac-a', macs: [], on() {}, off() {}, ask: { on: (fn) => { hear = fn; }, off() {}, stop: async () => true, status: async () => status, start: async () => ({ id: 'run-1' }) } };
  const c = { room: quietRoom({ remote, epoch: 1, user: { id: 7 } }), rooms: [], space: null, askContext: () => null, back() {}, go() {}, openRoom: (...a) => opened.push(a), toast() {} };
  await s.open(Ask, { c, question: '빌드는?', spaceId: null, status }); await s.settle();
  const ref = (id, more) => ({ id, roomId: 1, threadId: null, roomTitle: '배포 준비', authorName: '나주인', createdAt: '2026-12-05T01:00:00Z', preview: `글 ${id}`, ...more });
  await s.run(() => hear({ id: 'run-1', state: 'answer', text: '고쳤어요', refs: [ref(1, { authorIsAi: true, svcName: 'CI 지킴이' }), ref(2, { authorIsAi: true }), ref(3), ref(4, { authorIsAi: true, authorBotAlias: '도우미' })] }));
  const rows = s.all('.ak-src');
  assert.deepEqual(rows.map((x) => x.querySelector('small').textContent.split(' · ')[0]), ['CI 지킴이', '나주인님의 봇', '나주인', '도우미']);
  for (const row of rows) await s.run(() => s.propsOf(row).onClick({}));
  assert.deepEqual(opened, [1, 2, 3, 4].map((focusId) => [1, { focusId }]));
});

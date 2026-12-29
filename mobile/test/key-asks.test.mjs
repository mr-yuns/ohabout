// 폰의 메시지 보기 요청은 처음 보는 구성원만 묻고, 보기와 거절만 해요(승인은 Mac에서). 비밀번호를 다시 정한 구성원은 묻지도 알리지도 않아요(소유자 결정 D-20).
// 임시 비밀번호로 들어온 사람은 인증번호로 본인을 확인한 뒤에만 새 비밀번호를 정해요.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MobileRoom } from '../src/bridge/session.js';
import { N, fakeServer, fakeSockets, memoryBackends, memoryPrefs, memorySecure } from './support/fakes.mjs';

const opened = new Set();
after(() => { for (const room of opened) room.conn.disconnect(); });

test('폰의 확인 요청: 암호 정보는 화면에 넘기지 않고, 폰에서는 거절만 할 수 있음', async () => {
  const server = fakeServer(), backends = memoryBackends(), sockets = fakeSockets();
  await server.addUser('a@example.com', 'correct-horse-1');
  const room = new MobileRoom({ secure: memorySecure(), prefs: memoryPrefs(), push: { start: async () => {}, stop: async () => {} }, openBackend: (n) => backends.open(n), dropBackend: (n) => backends.drop(n),
    deviceName: () => 'iPhone', fetch: server.fetch, WebSocket: sockets.FakeSocket, kdf: { N, minN: N } });
  opened.add(room);
  await room.login('a@example.com', 'correct-horse-1');
  const asks = [
    { id: 'g1', type: 'grant', reason: 'new', kind: 'space', targetId: 1, userId: 7, name: '민수', fingerprint: 'x' },
    { id: 'n1', type: 'grant', reason: 'new', kind: 'room', targetId: 1, userId: 9, name: '현우', fingerprint: 'z' },
  ];
  const answered = [];
  room.vault.pendingAsks = () => asks;
  room.vault.answer = (id, decision) => { answered.push([id, decision]); return true; };
  assert.deepEqual(room.keyAsks().map((a) => [a.id, a.name, 'fingerprint' in a]), [['g1', '민수', false], ['n1', '현우', false]]);
  room.denyAsk('g1');
  assert.deepEqual(answered, [['g1', 'deny']]);
  // 서버의 구성원 목록을 믿을 수 없어 멈추면 폰에서도 물어요(TrustSheet)
  assert.equal(room.trustAsk, null);
  let heard = 0;
  room.on('trust-broken', () => { heard += 1; });
  Object.assign(room.vault, { trustBroken: true, trustProblem: { reason: 'missing', local: false } });
  room.vault.emit('trust-broken', room.vault.trustProblem);
  assert.deepEqual([heard, room.trustAsk], [1, { local: false }]);
  assert.equal(room.resumeTrust(), true);
  assert.equal(room.trustAsk, null);
});

test('폰 화면: 메시지 보기 요청에는 승인 단추가 없고, 임시 비밀번호 화면은 번호를 어디서 받는지에 맞춰 첫 걸음을 보임', async () => {
  const vite = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const load = (path) => vite.ssrLoadModule('/@fs' + new URL(path, import.meta.url).pathname);
    const { I18nProvider } = await load('../../app/src/lib/i18n.jsx');
    const { setLocale } = await load('../../app/core/i18n/index.mjs');
    const { NoticeSections } = await load('../src/ui/Notices.jsx');
    const { Reset } = await load('../src/ui/Auth.jsx');
    const draw = (locale, type, props) => { setLocale(locale); return renderToStaticMarkup(React.createElement(I18nProvider, { locale }, React.createElement(type, props))).replace(/<[^>]+>/g, '|').replace(/\|+/g, '|'); };
    const first = { id: 'n1', type: 'grant', reason: 'new', kind: 'room', targetId: 1, userId: 9, name: 'Hyun' };
    const list = (asks, locale = 'ko') => draw(locale, NoticeSections, { room: {}, rooms: [], asks, toast: () => {} });
    assert.match(list([first]), /\|Hyun 님이 이전 메시지를 보고 싶어 해요\|거절\|/);
    // 한 사람의 요청이 여럿이면 한 덩어리로, 거절 단추도 하나예요(시안 35)
    const many = list([first, { ...first, id: 'n2', targetId: 2 }, { ...first, id: 'n3', targetId: 3 }]);
    assert.equal(many.match(/\|거절\|/g).length, 1);
    assert.match(many, /\|Hyun 님이 함께 있는 3곳의 이전 메시지를 보고 싶어 해요\|3곳 모두 보기\|/);
    assert.doesNotMatch(list([first]), /\|승인\|/);
    assert.match(list([first]), /승인은 Mac에서 할 수 있어요/);
    assert.doesNotMatch(list([first], 'en'), /[가-힣]/);
    const reset = (health, locale = 'ko') => draw(locale, Reset, { room: {}, email: 'a@example.com', temp: 'temp-pass', health, problem: '', setProblem: () => {}, onBack: () => {} });
    // 이메일로 받는 서버: 번호가 있어야 비밀번호 칸이 나와요. 받을 수 없을 때의 길은 따로 알려요.
    const mail = reset({ resetCode: 'mail' });
    assert.match(mail, /이메일을 받을 수 없어요/);
    assert.doesNotMatch(mail, /새 비밀번호 확인|서버를 운영하는 사람/);
    // 메일을 쓰지 않는 서버: 운영하는 사람에게 받으라고 하고, 이메일 이야기는 하지 않아요.
    const operator = reset({ resetCode: 'operator' });
    assert.match(operator, /서버를 운영하는 사람에게 인증번호를 받아 주세요/);
    assert.doesNotMatch(operator, /이메일을 받을 수 없어요/);
    assert.doesNotMatch(reset({}), /인증번호/, '옛 서버에서는 전과 같음');
    for (const by of ['mail', 'operator']) assert.doesNotMatch(reset({ resetCode: by }, 'en'), /[가-힣]/);
    setLocale('ko');
  } finally { await vite.close(); }
});

test('채널에서 본인 확인을 마치면 같은 채널의 안내를 새 로그인의 것으로 다시 읽음', () => {
  const src = readFileSync(new URL('../src/ui/RoomScreen.jsx', import.meta.url), 'utf8');
  // 화면은 그대로 두고 로그인만 바뀌어요(room 도 roomId 도 같음). 바뀌는 순간에는 아직 물을 수 없어서, 열쇠 소식이 올 때 까닭(keyNote)이 달라졌으면 다시 읽어요.
  assert.match(src, /const read = \(\) => setKeyNote\(room\.keyNote\?\.\(roomId\) \|\| ''\);\s+read\(\);\s+room\.on\('keys', read\);/);
  assert.match(src, /room\.keyWaiting\?\.\(roomId\)[\s\S]{0,420}\}, \[room, roomId, waiting, keyNote\]\);/);
});

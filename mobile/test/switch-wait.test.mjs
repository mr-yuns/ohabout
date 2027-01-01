// 구성원이 많은 채널에서 보내기를 누르면 멘션 명단을 최대 3초 기다려요. 그사이 계정을 바꾸거나 로그인이 끝나면 새 계정으로 보내지 않고, 글은 앞 계정의 초안에만 남아야 해요.
// 진짜 로그인 다리(계정 둘)와 초안에, RoomScreen.jsx 의 명단 기다리기·보내기 줄을 그대로 잘라 이어 돌려요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MobileRoom } from '../src/bridge/session.js';
import * as draftLib from '../src/ui/roomDraft.js';
import { Content } from '../../app/core/content.mjs';
import { sendWithFiles, uploadsOf } from '../src/ui/photoPost.js';
import { copyBody, outItem, replyRef } from '../../app/src/lib/outbox.js';
import { N, fakeServer, fakeSockets, memoryBackends, memoryPrefs, memorySecure } from './support/fakes.mjs';

const src = readFileSync(new URL('../src/ui/RoomScreen.jsx', import.meta.url), 'utf8');
const cut = (a, b) => { const i = src.indexOf(a); const j = src.indexOf(b, i); assert.ok(i >= 0 && j > i, a); return src.slice(i, j); };
const Code = new Function('env', 'out', `with (env) { ${cut('  const mentionWait = async (text) =>', '  // 둘 다 글 목록에')}\n${cut('  const botsOf = (fields)', '  const deliverRef = useRef(deliver);')}\n Object.assign(out, { post, send }); }`);
const quiet = new Proxy(function () {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : quiet), apply: () => undefined, set: () => true });
const scope = (own) => new Proxy(own, { has: (o, k) => typeof k === 'string' && k !== 'out' && k !== 'env' && (k in o || !(k in globalThis)), get: (o, k) => (k === Symbol.unscopables ? undefined : k in o ? o[k] : quiet), set: (o, k, v) => { o[k] = v; return true; } });
const PW = 'correct-horse-1';
const members = [{ userId: 1, name: '회사' }, { userId: 2, name: '개인' }, { userId: 3, name: '하늘' }];
const tick = () => new Promise((r) => { setTimeout(r, 5); });

async function start(t) {
  const server = fakeServer();
  for (const e of ['a@example.com', 'b@example.com']) await server.addUser(e, PW);
  const backends = memoryBackends();
  const room = new MobileRoom({
    secure: memorySecure(), prefs: memoryPrefs(), push: { start: async () => {}, stop: async () => {} }, openBackend: (n) => backends.open(n), dropBackend: (n) => backends.drop(n),
    deviceName: () => '시험 iPhone', fetch: server.fetch, WebSocket: fakeSockets().FakeSocket, kdf: { N, minN: N },
  });
  await room.login('b@example.com', PW); await room.park();
  const me = await room.login('a@example.com', PW);
  const other = (await room.accounts()).find((x) => !x.current).key;
  const posts = [];
  t.mock.method(Content.prototype, 'request', async (method, path, body) => { if (method === 'POST') posts.push([room.user?.email, body.body]); return { messages: [] }; });
  room.on('user', (u) => { if (!u) draftLib.forgetRoomDrafts(room); }); // MobileApp.jsx onUser
  const draft = draftLib.roomDraft(room, me.id, 5);
  const out = {}; let names;
  Code(scope({
    ...draftLib, outItem, copyBody, replyRef, sendWithFiles, uploadsOf, room, roomId: 5, me, threadId: null, dm: null, draft, membersRef: { current: members }, roster: { wait: () => new Promise((r) => { names = () => r(members); }) },
    checkingConsent: { current: false }, useRef: (v) => ({ current: v }), visible: { current: true }, scroller: { current: {} }, newer: { current: false }, nearBottom: {}, unreadFrom: {}, alsoRef: { current: false },
    roomBot: { state: null }, placed: [], snap: null, setNamesWait() {}, roomMacroOf: () => null, haptic() {}, t: (k) => k,
  }), out);
  return {
    room, draft, out, posts, other, names: () => names(),
    /** 앞 계정으로 돌아왔을 때의 그 채널 초안 */
    back: async () => { await room.park(); await room.switchTo((await room.accounts()).find((x) => x.userId === me.id).key); return draftLib.roomDraft(room, me.id, 5).snapshot(); },
  };
}
const TEXT = '@하늘 비밀 회의록';

test('기준: 명단을 다 받으면 그 계정으로 한 번 감(메시지·질문)', async (t) => {
  const d = await start(t);
  d.draft.edit({ text: TEXT }); const p = d.out.post(); await tick(); d.names(); await p; await tick();
  d.draft.edit({ text: '@하늘 이거 맞아요?', askTo: { userId: 3, name: '하늘' } }); const q = d.draft.send(d.out.send); await tick(); d.names(); await q;
  assert.deepEqual([d.posts, d.draft.snapshot().text], [[['a@example.com', TEXT], ['a@example.com', '@하늘 이거 맞아요?']], '']);
});

for (const [what, press] of Object.entries({
  메시지: (d) => { d.draft.edit({ text: TEXT }); return d.out.post(); },
  질문: (d) => { d.draft.edit({ text: TEXT, askTo: { userId: 3, name: '하늘' } }); return d.draft.send(d.out.send); },
})) {
  test(`명단을 기다리는 사이 계정을 바꾸면 ${what}이(가) 새 계정으로 가지 않고 앞 계정의 초안에 남음`, async (t) => {
    const d = await start(t); const p = press(d); await tick();
    assert.equal((await d.room.switchTo(d.other)).status, 'ok'); d.names(); await p; await tick();
    assert.deepEqual([d.posts, draftLib.roomDraft(d.room, d.room.user.id, 5).snapshot().text], [[], ''], '새 계정에는 보내지도 보이지도 않음');
    const { text, outbox } = await d.back(); await tick();
    assert.deepEqual([text, outbox.length, d.posts], [TEXT, 0, []]);
  });
  test(`명단을 기다리는 사이 바꿨다가 바로 돌아와도 ${what}이(가) 저절로 가지 않음`, async (t) => {
    const d = await start(t); const p = press(d); await tick();
    await d.room.switchTo(d.other); const { text } = await d.back(); d.names(); await p; await tick();
    assert.deepEqual([text, d.posts], [TEXT, []]);
  });
}

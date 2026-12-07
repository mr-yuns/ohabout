// 넘기기 카드의 시도 표(3b 검토 F2): [넘기기] 한 번의 시도 표(token)를 accepted 와 함께 보내 카드에 적고,
// 응답을 잃은 앱이 같은 표로 다시 보내면 accepted 여도 같은 결과예요. 빈도 제한(사람마다 1분에 20번)이 다른 시험과 섞이지 않게 서버를 따로 띄워요.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createRoomServer } from '../src/server.js';
import { appClient, openSocket } from './support/client.js';

let srv, base, call, raw;
const T = {};
const ID = {};
let room;
const sockets = [];
const FAKE = 'v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

before(async () => {
  srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  call = appClient(raw);
  for (const [k, name] of [['me', '나주인'], ['peer', '이동료'], ['out', '바깥사람']]) {
    await call('POST', '/api/signup', { email: `${k}@example.com`, name, password: `password-${k}-1` });
  }
  T.me = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1' })).token;
  const pending = (await call('GET', '/api/admin/users', null, T.me)).users.filter((u) => u.status === 'pending');
  const first = pending.find((u) => u.email === 'peer@example.com');
  assert.equal((await call('POST', `/api/admin/users/${first.id}`, { status: 'active', orgAdmin: true }, T.me)).status, 200);
  T.peer = (await call('POST', '/api/login', { email: 'peer@example.com', password: 'password-peer-1' })).token;
  const outsider = pending.find((u) => u.email === 'out@example.com');
  assert.equal((await raw('PATCH', `/api/org/users/${outsider.id}`, { status: 'active', spaceKeys: [] }, T.peer)).status, 200);
  T.out = (await call('POST', '/api/login', { email: 'out@example.com', password: 'password-out-1' })).token;
  for (const u of (await call('GET', '/api/users?q=', null, T.me)).users) ID[u.email.split('@')[0]] = u.id;
  room = (await call('POST', '/api/rooms', { title: '넘기기', visibility: 'private', ai: 'kiro', invite: [{ userId: ID.peer }] }, T.me)).room.id;
  await call('POST', `/api/rooms/${room}/join`, { ai: 'kiro', role: '개발' }, T.me);
  await call('POST', `/api/rooms/${room}/join`, { ai: 'kiro', role: '기획' }, T.peer);
});
after(() => { for (const s of sockets) s.close(); srv.close(); });

async function ready(token, id, rooms, { device = `dev-${id}` } = {}) {
  const s = await openSocket(WebSocket, base, token);
  sockets.push(s);
  for (const r of rooms) s.send(JSON.stringify({ type: 'ai_status', roomId: r, status: 'online', mentionStatus: 'online', mentionProvider: 'kiro', mentionDevice: device, botMention: true, botChain: true }));
  for (let n = 0; n < 100; n++) {
    const snaps = await Promise.all(rooms.map((r) => call('GET', `/api/rooms/${r}`, null, token)));
    if (snaps.every((snap) => snap.members.find((m) => m.userId === id)?.aiMentionStatus === 'online')) return s;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail('봇 호출 준비 상태가 되지 않았어요');
}
const rowMeta = (id) => JSON.parse(srv.db.prepare('SELECT meta FROM messages WHERE id = ?').get(id).meta || '{}');
// 봇 주인의 Mac 이 하듯 맡고 답을 올려요(meta 에 botHandoff 를 넣으면 앱 내용 계층이 제목·요약을 잠그고 상태만 보냄)
async function answer(token, ownerId, sourceId, body, meta = {}, r = room) {
  const claim = await call('POST', `/api/rooms/${r}/messages/${sourceId}/ai-mention-claim`, { device: `dev-${ownerId}` }, token);
  assert.equal(claim.status, 200, JSON.stringify(claim.error));
  return call('POST', `/api/rooms/${r}/messages`, { kind: 'chat', asAi: true, body, clientId: `ai-mention-${sourceId}-${ownerId}`, aiMentionDevice: `dev-${ownerId}`, aiMentionRevision: claim.revision, meta: { aiMentionReplyTo: sourceId, ...meta } }, token);
}
let n = 0;
// 동료가 내 봇을 부르고 내 Mac 이 넘기기 카드를 붙여 답해요 → 카드(봇 답) 글
async function cardFrom(by = 'peer', h = {}, r = room) {
  n += 1;
  const ask = (await call('POST', `/api/rooms/${r}/messages`, { kind: 'chat', body: `@나주인님의 봇 로그인 버그 고쳐 줘 ${n}`, meta: { aiMentions: [ID.me] } }, T[by])).messages[0];
  const posted = await answer(T.me, ID.me, ask.id, '작업 공간으로 넘길지 나주인님의 확인이 필요해요.', { botHandoff: { title: `로그인 버그 고치기 ${n}`, summary: 'src/login.js 의 토큰 만료 처리\n끝 기준: 시험 통과', ...h } }, r);
  assert.equal(posted.status, 200, JSON.stringify(posted.error));
  return { ask, card: posted.messages[0] };
}
const patch = (token, id, body, r = room) => raw('PATCH', `/api/rooms/${r}/messages/${id}/bot-handoff`, body, token);

test('[넘기기]의 시도 표(F2): accepted 와 함께만, 모양 검사, 같은 표로 다시 오면 accepted 여도 같은 결과, 다른 표는 409, 앱이 카드를 만들 때는 넣지 못함', async () => {
  await ready(T.me, ID.me, [room]);
  const { card } = await cardFrom();
  const token = 'tok_' + 'A'.repeat(20);
  for (const bad of [{ state: 'declined', token }, { state: 'accepted', token: 'short' }, { state: 'accepted', token: 'x'.repeat(65) }, { state: 'accepted', token: 'bad token!!!!!!!!!!' }, { state: 'accepted', token: 5 }]) {
    const r = await patch(T.me, card.id, bad);
    assert.deepEqual([r.status, r.error?.code], [400, 'bad_bot_handoff'], JSON.stringify(bad));
  }
  const first = await patch(T.me, card.id, { state: 'accepted', token });
  assert.deepEqual([first.status, first.state], [200, 'accepted']);
  assert.equal(rowMeta(card.id).botHandoff.token, token, '카드에 적음');
  const again = await patch(T.me, card.id, { state: 'accepted', token });
  assert.deepEqual([again.status, again.state, again.repeated], [200, 'accepted', true], '응답을 잃은 앱이 같은 표로 다시');
  const other = await patch(T.me, card.id, { state: 'accepted', token: 'tok_' + 'B'.repeat(20) });
  assert.deepEqual([other.status, other.error?.code], [409, 'handoff_accepted'], '다른 기기의 표');
  const peer = await patch(T.peer, card.id, { state: 'accepted', token });
  assert.deepEqual([peer.status, peer.error?.code], [403, 'not_bot_owner'], '표를 알아도 주인만');
  // 앱이 카드를 만들 때 표를 넣으면 거절(서버 평문 meta 는 { state:'ask', open? } 만)
  const ask = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '@나주인님의 봇 표 시험', meta: { aiMentions: [ID.me] } }, T.peer)).messages[0];
  const claim = await call('POST', `/api/rooms/${room}/messages/${ask.id}/ai-mention-claim`, { device: `dev-${ID.me}` }, T.me);
  const keyVersion = srv.db.prepare('SELECT key_version FROM rooms WHERE id = ?').get(room).key_version;
  const forged = await raw('POST', `/api/rooms/${room}/messages`, { kind: 'chat', asAi: true, body: FAKE, keyVersion, clientId: `ai-mention-${ask.id}-${ID.me}`, aiMentionDevice: `dev-${ID.me}`, aiMentionRevision: claim.revision, meta: { aiMentionReplyTo: ask.id, replyTo: ask.id, botHandoff: { state: 'ask', token } } }, T.me);
  assert.deepEqual([forged.status, forged.error?.code], [400, 'bad_bot_handoff']);
});

test('시도 표는 봇 주인(글쓴이)에게만 나가요(G2): 다른 구성원의 글 읽기·목록·소켓 이벤트에는 없고, 주인의 읽기·다른 기기 소켓에는 있어요', async () => {
  const ownerSock = await ready(T.me, ID.me, [room]);
  const peerSock = await openSocket(WebSocket, base, T.peer);
  sockets.push(peerSock);
  const got = { me: [], peer: [] };
  const listen = (s, who) => s.on('message', (d) => { const m = JSON.parse(String(d)); if (m.type === 'event' && m.event === 'message.updated' && m.data?.meta?.botHandoff) got[who].push(m.data); });
  listen(ownerSock, 'me');
  listen(peerSock, 'peer');
  const { card } = await cardFrom();
  const token = 'tok_' + 'C'.repeat(20);
  assert.equal((await patch(T.me, card.id, { state: 'accepted', token })).status, 200);
  for (let i = 0; i < 100 && (!got.me.some((x) => x.id === card.id) || !got.peer.some((x) => x.id === card.id)); i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(got.me.find((x) => x.id === card.id)?.meta.botHandoff.token, token, '주인의 다른 기기(소켓)에는 표');
  const peerEvent = got.peer.find((x) => x.id === card.id);
  assert.ok(peerEvent && peerEvent.meta.botHandoff.state === 'accepted', '다른 구성원도 상태 바뀜은 받음');
  assert.ok(!('token' in peerEvent.meta.botHandoff) && !JSON.stringify(peerEvent).includes(token), '다른 구성원의 소켓 이벤트에는 표가 없음');
  const peerRead = await raw('GET', `/api/rooms/${room}/messages/${card.id}`, null, T.peer);
  assert.ok(!JSON.stringify(peerRead).includes(token), '다른 구성원의 글 읽기에는 없음');
  const peerList = await raw('GET', `/api/rooms/${room}`, null, T.peer);
  assert.ok(peerList.messages?.some((x) => x.id === card.id) && !JSON.stringify(peerList).includes(token), '다른 구성원의 목록에도 없음');
  const ownerRead = await raw('GET', `/api/rooms/${room}/messages/${card.id}`, null, T.me);
  assert.equal(ownerRead.message.meta.botHandoff.token, token, '주인의 읽기에는 표');
  const ownerList = await raw('GET', `/api/rooms/${room}`, null, T.me);
  assert.equal(ownerList.messages.find((x) => x.id === card.id).meta.botHandoff.token, token, '주인의 목록에도 표');
  assert.equal(rowMeta(card.id).botHandoff.token, token, '서버에는 그대로 적혀 있음(같은 표로 다시 오면 같은 결과)');
});

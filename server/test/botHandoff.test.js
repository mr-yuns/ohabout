// 봇 → 작업 공간 넘기기(docs/ACP.md "봇 → 작업 공간 넘기기") 방 서버 시험:
//   · 넘기기 카드(meta.botHandoff)는 봇 호출에 답하는 봇 글에만, 처음 상태는 늘 ask, 서버는 상태만 알고 제목·요약은 잠긴 본문 안(구성원은 풀어 봄)
//   · PATCH …/bot-handoff: 봇 주인만, 구성원이 아닌 사람·서비스 봇·주인 아닌 사람 거절, ask → accepted|declined 만(두 번째는 409), 모양 검증, 빈도 제한, 지운 카드
//   · [방에 올리기](meta.botHandoffOf): 넘긴 카드의 주인만, 카드와 같은 자리, 같은 묶음에서 카드 done + 결과 글 번호, 같은 clientId 는 한 번만
//   · 남이 부른 답에 카드가 붙으면 봇 주인에게 알림(bot_handoff, 같은 방 10분에 한 번·사람마다 한 시간 20번), features.botHandoff
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createRoomServer, PUSH_TEXT } from '../src/server.js';
import { appClient, openSocket } from './support/client.js';

let srv, base, call, raw;
const T = {};
const ID = {};
let room, other;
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
  other = (await call('POST', '/api/rooms', { title: '바깥사람 방', visibility: 'private', ai: 'kiro', invite: [{ userId: ID.out }] }, T.me)).room.id;
  await call('POST', `/api/rooms/${other}/join`, { ai: 'kiro', role: '개발' }, T.out);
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
const message = async (token, id, r = room) => (await call('GET', `/api/rooms/${r}/messages/${id}`, null, token)).message;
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

test('넘기기 카드: 봇 호출에 답하는 봇 글에만, 서버에는 상태만(ask·open), 제목·요약은 잠긴 본문 안이고 구성원은 풀어 봐요', async () => {
  await ready(T.me, ID.me, [room]);
  assert.equal((await call('GET', '/api/me', null, T.me)).user.features.botHandoff, true, '기능 표시');
  const { card } = await cardFrom();
  assert.deepEqual(Object.keys(rowMeta(card.id).botHandoff).sort(), ['at', 'state'], '서버 평문에는 상태·때만');
  assert.equal(rowMeta(card.id).botHandoff.state, 'ask');
  assert.ok(!JSON.stringify(rowMeta(card.id)).includes('로그인 버그'), '제목은 평문 meta 에 없음');
  const seen = await message(T.peer, card.id);
  assert.deepEqual([seen.meta.botHandoff.state, seen.meta.botHandoff.title, seen.meta.botHandoff.summary], ['ask', card.meta.botHandoff.title, 'src/login.js 의 토큰 만료 처리\n끝 기준: 시험 통과'], '구성원은 제목·요약을 풀어 봄');
  // 작업 공간이 없는 방의 "작업 공간을 열까요?"(open)
  const { card: open } = await cardFrom('peer', { open: true });
  assert.equal(rowMeta(open.id).botHandoff.open, true);
});

test('꾸민 넘기기 카드는 받지 않아요: 사람 글·봇 호출 답이 아닌 봇 글·처음부터 accepted·모르는 칸·open 값', async () => {
  const keyVersion = srv.db.prepare('SELECT key_version FROM rooms WHERE id = ?').get(room).key_version;
  const human = await raw('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: FAKE, keyVersion, meta: { botHandoff: { state: 'ask' } } }, T.peer);
  assert.deepEqual([human.status, human.error?.code], [400, 'bad_bot_handoff'], '사람 글');
  const loose = await raw('POST', `/api/rooms/${room}/messages`, { kind: 'chat', asAi: true, body: FAKE, keyVersion, meta: { botHandoff: { state: 'ask' } } }, T.me);
  assert.deepEqual([loose.status, loose.error?.code], [400, 'bad_bot_handoff'], '봇 호출 답이 아닌 봇 글');
  const note = await raw('POST', `/api/rooms/${room}/messages`, { kind: 'ai_note', asAi: true, body: FAKE, keyVersion, meta: { botHandoff: { state: 'ask' } } }, T.me);
  assert.equal(note.status, 400, 'AI 메모');
  for (const forged of [{ state: 'accepted' }, { state: 'ask', title: '평문 제목' }, { state: 'ask', open: 'yes' }, ['ask']]) {
    const ask = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '@나주인님의 봇 꾸밈 시험', meta: { aiMentions: [ID.me] } }, T.peer)).messages[0];
    const claim = await call('POST', `/api/rooms/${room}/messages/${ask.id}/ai-mention-claim`, { device: `dev-${ID.me}` }, T.me);
    const r = await raw('POST', `/api/rooms/${room}/messages`, { kind: 'chat', asAi: true, body: FAKE, keyVersion, clientId: `ai-mention-${ask.id}-${ID.me}`, aiMentionDevice: `dev-${ID.me}`, aiMentionRevision: claim.revision, meta: { aiMentionReplyTo: ask.id, botHandoff: forged } }, T.me);
    assert.deepEqual([r.status, r.error?.code], [400, 'bad_bot_handoff'], JSON.stringify(forged));
  }
});

test('PATCH bot-handoff: 봇 주인만, 구성원이 아닌 사람·주인 아닌 사람 거절, ask 에서만(두 기기가 함께 눌러도 한쪽만), 모양 검증', async () => {
  const { card } = await cardFrom();
  const peer = await patch(T.peer, card.id, { state: 'accepted' });
  assert.deepEqual([peer.status, peer.error?.code], [403, 'not_bot_owner'], '요청한 사람이어도 봇 주인이 아니면 거절');
  const outsider = await patch(T.out, card.id, { state: 'accepted' });
  assert.equal(outsider.status, 404, '구성원이 아닌 사람에게는 대화 자체가 보이지 않음');
  assert.equal(rowMeta(card.id).botHandoff.state, 'ask', '거절된 요청은 상태를 바꾸지 않음');
  for (const bad of [{}, { state: 'done' }, { state: 'ask' }, { state: 'accepted', extra: 1 }, { state: 'ACCEPTED' }]) {
    const r = await patch(T.me, card.id, bad);
    assert.deepEqual([r.status, r.error?.code], [400, 'bad_bot_handoff'], JSON.stringify(bad));
  }
  // Mac·폰(또는 Mac 둘)이 거의 함께 누름: 한쪽만 바뀌고 다른 쪽은 409
  const [a, b] = await Promise.all([patch(T.me, card.id, { state: 'accepted' }), patch(T.me, card.id, { state: 'accepted' })]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  assert.equal([a, b].find((x) => x.status === 409).error.code, 'handoff_accepted');
  const late = await patch(T.me, card.id, { state: 'declined' });
  assert.deepEqual([late.status, late.error?.code, late.error?.detail?.state], [409, 'handoff_accepted', 'accepted'], 'accepted 뒤 declined 는 안 됨');
  const { card: c2 } = await cardFrom();
  assert.equal((await patch(T.me, c2.id, { state: 'declined' })).status, 200);
  const after = await patch(T.me, c2.id, { state: 'accepted' });
  assert.deepEqual([after.status, after.error?.code], [409, 'handoff_declined'], 'declined 뒤에는 넘기지 않음');
  // 카드가 아닌 글·다른 방 경로·지운 카드
  const plain = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '그냥 글' }, T.me)).messages[0];
  assert.deepEqual([(await patch(T.me, plain.id, { state: 'accepted' })).error?.code], ['not_handoff']);
  assert.equal((await patch(T.me, c2.id, { state: 'accepted' }, other)).status, 404, '다른 방 경로로는 찾지 못함');
  const { card: c3 } = await cardFrom();
  assert.equal((await call('DELETE', `/api/rooms/${room}/messages/${c3.id}`, null, T.me)).status, 200);
  assert.equal((await patch(T.me, c3.id, { state: 'accepted' })).status, 404, '지운 카드');
});

test('[방에 올리기]: 넘긴 카드의 주인만, 카드와 같은 자리, 같은 묶음에서 카드 done + 결과 글 번호, 같은 clientId 는 한 번만', async () => {
  const { card } = await cardFrom();
  const keyVersion = srv.db.prepare('SELECT key_version FROM rooms WHERE id = ?').get(room).key_version;
  const early = await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', asAi: true, body: '결과', clientId: `hp-early-${card.id}`, meta: { replyTo: card.id, botHandoffOf: card.id } }, T.me);
  assert.deepEqual([early.status, early.error?.code], [409, 'handoff_ask'], '넘기기 전에는 결과를 올리지 못함');
  assert.equal((await patch(T.me, card.id, { state: 'accepted' })).status, 200);
  // 다른 사람(동료의 봇 글)이 그 카드를 done 으로 만들지 못함
  const stranger = await raw('POST', `/api/rooms/${room}/messages`, { kind: 'chat', asAi: true, body: FAKE, keyVersion, meta: { replyTo: card.id, botHandoffOf: card.id } }, T.peer);
  assert.deepEqual([stranger.status, stranger.error?.code], [409, 'handoff_gone']);
  // 카드와 다른 자리(답장 원문이 다름)로는 안 됨. 다른 사람이 사람 글로 올려도 안 됨
  const elsewhere = await raw('POST', `/api/rooms/${room}/messages`, { kind: 'chat', asAi: true, body: FAKE, keyVersion, meta: { replyTo: card.meta.replyTo, botHandoffOf: card.id } }, T.me);
  assert.deepEqual([elsewhere.status, elsewhere.error?.code], [400, 'bad_bot_handoff']);
  const strangerHuman = await raw('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: FAKE, keyVersion, meta: { replyTo: card.id, botHandoffOf: card.id } }, T.peer);
  assert.deepEqual([strangerHuman.status, strangerHuman.error?.code], [409, 'handoff_gone']);
  assert.equal(rowMeta(card.id).botHandoff.state, 'accepted', '실패한 올리기는 카드를 바꾸지 않음');
  const clientId = `hp-ok-${card.id}`;
  const posted = await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', asAi: true, body: '로그인 토큰 만료를 고쳤어요. 시험이 통과해요.', clientId, meta: { replyTo: card.id, botHandoffOf: card.id } }, T.me);
  assert.equal(posted.status, 200, JSON.stringify(posted.error));
  const result = posted.messages[0];
  assert.equal(result.meta.replyTo, card.id, '카드의 답글');
  const done = rowMeta(card.id).botHandoff;
  assert.deepEqual([done.state, done.result], ['done', result.id]);
  assert.equal((await message(T.peer, card.id)).meta.botHandoff.result, result.id, '구성원도 결과 글로 갈 수 있음');
  // 같은 clientId 로 다시 보내면 같은 글(두 번 올라가지 않음), 다른 clientId 면 이미 done 이라 거절
  const again = await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', asAi: true, body: '로그인 토큰 만료를 고쳤어요. 시험이 통과해요.', clientId, meta: { replyTo: card.id, botHandoffOf: card.id } }, T.me);
  assert.equal(again.status, 200, JSON.stringify(again.error));
  assert.equal(again.messages[0].id, result.id);
  const twice = await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', asAi: true, body: '또', clientId: `hp-twice-${card.id}`, meta: { replyTo: card.id, botHandoffOf: card.id } }, T.me);
  assert.deepEqual([twice.status, twice.error?.code], [409, 'handoff_done']);
  // done 뒤에는 상태를 바꾸지 못함
  assert.deepEqual([(await patch(T.me, card.id, { state: 'declined' })).error?.code], ['handoff_done']);
});

test('[방에 올리기] 봇이 다시 쓰지 못했거나 내가 고친 결과: 카드 주인이 자기 이름(사람 글)으로 올려도 카드가 done', async () => {
  const { card } = await cardFrom();
  assert.equal((await patch(T.me, card.id, { state: 'accepted' })).status, 200);
  const posted = await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '로그인 토큰 만료를 고쳤어요.', clientId: `hp-me-${card.id}`, meta: { replyTo: card.id, botHandoffOf: card.id } }, T.me);
  assert.equal(posted.status, 200, JSON.stringify(posted.error));
  assert.equal(posted.messages[0].authorIsAi, false, '사람 글');
  assert.deepEqual([rowMeta(card.id).botHandoff.state, rowMeta(card.id).botHandoff.result], ['done', posted.messages[0].id]);
});

test('넘기기 카드 상태 바꾸기의 빈도 제한(시험 설정과 상관없이 1분에 20번)', async () => {
  const { card } = await cardFrom();
  let last = null;
  for (let i = 0; i < 25; i++) {
    last = await patch(T.peer, card.id, { state: 'accepted' });
    if (last.status === 429) break;
  }
  assert.deepEqual([last.status, last.error?.code], [429, 'too_fast'], '주인 아닌 사람이 되풀이해 보내도 막힘');
});

test('남이 부른 봇 답에 카드가 붙으면 봇 주인의 다른 기기에 알려요(bot_handoff), 내가 부른 답에는 알리지 않고, 같은 방은 10분에 한 번(F4)', async () => {
  for (const s of sockets.splice(0)) s.close();
  // 앞 시험들의 카드가 이 방의 알림 창을 이미 썼으니 새 방 둘에서 봐요
  const fresh = [];
  for (const title of ['알림 방 1', '알림 방 2']) {
    const id = (await call('POST', '/api/rooms', { title, visibility: 'private', ai: 'kiro', invite: [{ userId: ID.peer }] }, T.me)).room.id;
    await call('POST', `/api/rooms/${id}/join`, { ai: 'kiro', role: '개발' }, T.me);
    await call('POST', `/api/rooms/${id}/join`, { ai: 'kiro', role: '기획' }, T.peer);
    fresh.push(id);
  }
  const [r1, r2] = fresh;
  const mine = await ready(T.me, ID.me, [r1, r2], { device: `dev-${ID.me}` });
  const got = [];
  mine.on('message', (data) => { const m = JSON.parse(String(data)); if (m.type === 'notify' && m.kind === 'bot_handoff') got.push(m); });
  const { card } = await cardFrom('peer', {}, r1);
  for (let i = 0; i < 50 && !got.length; i++) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(got.map((x) => [x.roomId, x.messageId]), [[r1, card.id]]);
  assert.equal(PUSH_TEXT.bot_handoff({}), '봇이 작업 공간으로 넘길지 물어요');
  const ask = (await call('POST', `/api/rooms/${r2}/messages`, { kind: 'chat', body: '@나주인님의 봇 내 일', meta: { aiMentions: [ID.me] } }, T.me)).messages[0];
  assert.equal((await answer(T.me, ID.me, ask.id, '내 요청', { botHandoff: { title: '내 일', summary: '' } }, r2)).status, 200);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(got.length, 1, '내가 부른 답의 카드는 알리지 않음');
  // 같은 방에서 남이 또 불러 카드가 붙어도 10분 안에는 다시 알리지 않아요(카드는 붙음). 다른 방은 알려요.
  const { card: again } = await cardFrom('peer', {}, r1);
  assert.equal(rowMeta(again.id).botHandoff.state, 'ask', '카드는 그대로 붙음');
  const { card: elsewhere } = await cardFrom('peer', {}, r2);
  for (let i = 0; i < 50 && got.length < 2; i++) await new Promise((r) => setTimeout(r, 10));
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(got.map((x) => [x.roomId, x.messageId]), [[r1, card.id], [r2, elsewhere.id]]);
});

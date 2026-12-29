// 봇·작업 공간 개편 2a단계 방 서버 시험:
//   · 봇 플랫폼: 기본 플랫폼(PUT /api/me/bot { platform })은 고정하지 않은 대화(members.ai_pinned = 0)만 바꿈, 대화별 고정·풀기(/api/me/bot/unpin), 옛 앱이 보낸 bot 설정이 platform 을 지우지 않음
//   · 봇 글이 쓴 플랫폼(meta.botPlatform): 플랫폼을 바꿔도 지난 글은 그대로
//   · 나만 읽는 잠긴 값(user_sealed): 판 번호 확인과 409(지금 값 함께), 앞머리 확인, 크기 상한, 남의 값과 섞이지 않음, sealed.changed 는 내 연결에만
//   · 봇끼리 부르기(3.7): hop 을 서버가 계산(위조 거절), 상한을 넘으면 걸어 두고 [이어 하기]로 0부터 다시, [멈추기], 대화 설정 끄기, 받을 수 없는 봇은 빼기, 사용 기록 'chain'
//   · 실패 까닭(aiMentionFailures)과 부른 사람이 읽을 수 있는 글만 받기(readableBy)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createRoomServer } from '../src/server.js';
import { appClient, openSocket } from './support/client.js';

let srv, base, call, raw;
const T = {};
const ID = {};
let room, other, quiet;
const sockets = [];

before(async () => {
  srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  call = appClient(raw);
  for (const [k, name] of [['me', '나주인'], ['peer', '이동료'], ['third', '삼구성']]) {
    await call('POST', '/api/signup', { email: `${k}@example.com`, name, password: `password-${k}-1` });
  }
  T.me = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1' })).token;
  const pending = (await call('GET', '/api/admin/users', null, T.me)).users.filter((u) => u.status === 'pending');
  const first = pending.find((u) => u.email === 'peer@example.com');
  assert.equal((await call('POST', `/api/admin/users/${first.id}`, { status: 'active', orgAdmin: true }, T.me)).status, 200);
  T.peer = (await call('POST', '/api/login', { email: 'peer@example.com', password: 'password-peer-1' })).token;
  const third = pending.find((u) => u.email === 'third@example.com');
  assert.equal((await raw('PATCH', `/api/org/users/${third.id}`, { status: 'active', spaceKeys: [] }, T.peer)).status, 200);
  T.third = (await call('POST', '/api/login', { email: 'third@example.com', password: 'password-third-1' })).token;
  for (const u of (await call('GET', '/api/users?q=', null, T.me)).users) ID[u.email.split('@')[0]] = u.id;
  room = (await call('POST', '/api/rooms', { title: '봇 2단계', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }, { userId: ID.third }] }, T.me)).room.id;
  await call('POST', `/api/rooms/${room}/join`, { ai: 'claude', role: '개발' }, T.me);
  await call('POST', `/api/rooms/${room}/join`, { ai: 'codex', role: '기획' }, T.peer);
  other = (await call('POST', '/api/rooms', { title: '다른 대화', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }] }, T.me)).room.id;
  await call('POST', `/api/rooms/${other}/join`, { ai: 'codex', role: '기획' }, T.peer);
  quiet = (await call('POST', '/api/rooms', { title: '봇 쉬는 대화', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }] }, T.me)).room.id;
  await call('POST', `/api/rooms/${quiet}/join`, { ai: 'none', role: '개발' }, T.me);
});
after(() => { for (const s of sockets) s.close(); srv.close(); });
// 한 사람의 연결 수 상한에 걸리지 않게, 봇을 새로 띄우는 시험은 앞 시험의 연결을 닫고 시작해요
const drop = () => { for (const s of sockets.splice(0)) s.close(); };

async function ready(token, id, rooms, { provider = 'claude', device = `dev-${id}`, chain = true } = {}) {
  const s = await openSocket(WebSocket, base, token);
  sockets.push(s);
  for (const r of rooms) s.send(JSON.stringify({ type: 'ai_status', roomId: r, status: 'online', mentionStatus: 'online', mentionProvider: provider, mentionDevice: device, botMention: true, ...(chain ? { botChain: true } : {}) }));
  for (let n = 0; n < 100; n++) {
    const snaps = await Promise.all(rooms.map((r) => call('GET', `/api/rooms/${r}`, null, token)));
    if (snaps.every((snap) => snap.members.find((m) => m.userId === id)?.aiMentionStatus === 'online')) return s;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail('봇 호출 준비 상태가 되지 않았어요');
}
const meRow = async (token, userId, r = room) => (await call('GET', `/api/rooms/${r}`, null, token)).members.find((m) => m.userId === userId);
const message = async (token, id, r = room) => (await call('GET', `/api/rooms/${r}/messages/${id}`, null, token)).message;
// 봇 주인의 Mac 이 하듯: 맡고(claim) 답을 올려요. meta 에 aiMentions 를 넣으면 봇이 다른 봇을 불러요.
async function answer(token, ownerId, sourceId, body, meta = {}, r = room) {
  const claim = await call('POST', `/api/rooms/${r}/messages/${sourceId}/ai-mention-claim`, { device: `dev-${ownerId}` }, token);
  if (claim.status !== 200 || claim.held || claim.closed) return { status: claim.status, claim };
  return call('POST', `/api/rooms/${r}/messages`, { kind: 'chat', asAi: true, body, clientId: `ai-mention-${sourceId}-${ownerId}`, aiMentionDevice: `dev-${ownerId}`, aiMentionRevision: claim.revision, meta: { aiMentionReplyTo: sourceId, ...meta } }, token);
}

test('봇 글에는 쓴 플랫폼(meta.botPlatform)이 남아, 대화의 봇 플랫폼을 바꿔도 지난 글은 그대로 보여요', async () => {
  await ready(T.me, ID.me, [room]);
  const ask = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '플랫폼 시험', meta: { aiMentions: [ID.me] } }, T.peer)).messages[0];
  const posted = await answer(T.me, ID.me, ask.id, '클로드가 답해요');
  assert.equal(posted.status, 200, JSON.stringify(posted.error));
  assert.equal(posted.messages[0].meta.botPlatform, 'claude');
  await call('POST', `/api/rooms/${room}/join`, { ai: 'kiro', role: '개발' }, T.me);
  assert.equal((await message(T.peer, posted.messages[0].id)).meta.botPlatform, 'claude', '지난 글은 쓴 플랫폼 그대로');
  assert.equal((await meRow(T.peer, ID.me)).ai, 'kiro');
  // 사람 글에는 붙지 않아요
  assert.equal(ask.meta.botPlatform, undefined);
  await call('POST', `/api/rooms/${room}/join`, { ai: 'claude', role: '개발' }, T.me);
});

test('봇 글로 옮긴 작업 공간 답(공유 AI 메모·질문)은 앱이 알린 답을 만든 플랫폼으로, 모르는 값·다른 글은 예전처럼 봇 플랫폼', async () => {
  // 봇 플랫폼은 claude, 작업 공간은 codex 로 답을 만들었다고 앱이 알림
  const shared = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'ai_note', asAi: true, body: '작업 공간 답 공유', meta: { shared: true, botPlatform: 'codex' } }, T.me)).messages[0];
  assert.equal(shared.meta.botPlatform, 'codex');
  assert.equal((await message(T.peer, shared.id)).meta.botPlatform, 'codex');
  const asked = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'question', asAi: true, targetUserId: ID.peer, body: '작업 공간 답으로 질문', meta: { botPlatform: 'gemini' } }, T.me)).messages[0];
  assert.equal(asked.meta.botPlatform, 'gemini');
  // 형식이 맞지 않거나 '안 씀'·없앤 값이면 버리고 봇 플랫폼으로
  for (const bad of ['Codex!', 'constructor', 'none', 'llm', 7, '']) {
    const m = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'ai_note', asAi: true, body: `모르는 값 ${String(bad)}`, meta: { shared: true, botPlatform: bad } }, T.me)).messages[0];
    assert.equal(m.meta.botPlatform, 'claude', String(bad));
  }
  // 보내지 않으면(옛 앱) 예전처럼
  const old = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'ai_note', asAi: true, body: '옛 앱 공유', meta: { shared: true } }, T.me)).messages[0];
  assert.equal(old.meta.botPlatform, 'claude');
  // 공유가 아닌 봇 메모에는 받지 않음
  const note = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'ai_note', asAi: true, body: '공유 아닌 메모', meta: { botPlatform: 'codex' } }, T.me)).messages[0];
  assert.equal(note.meta.botPlatform, 'claude');
  // 사람 글에는 붙지 않음
  const human = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '사람 글', meta: { botPlatform: 'codex' } }, T.me)).messages[0];
  assert.equal(human.meta.botPlatform, undefined);
});

test('봇 기본 플랫폼: 고정하지 않은 대화만 바뀌고, 봇 쉬는 대화·고정한 대화는 그대로. 고정 풀기와 옛 앱 호환', async () => {
  // 사람이 고른 플랫폼은 그 대화에 고정(aiPinned), 본인 줄에만 보여요
  assert.equal((await meRow(T.me, ID.me)).aiPinned, true);
  assert.equal((await meRow(T.peer, ID.me)).aiPinned, undefined);
  // 새 대화를 만든 사람의 플랫폼은 기본 따르기로 시작해요(만들 때 고른 값은 기본 플랫폼). 이미 풀린 대화는 다시 풀지 않아요.
  assert.equal((await meRow(T.me, ID.me, other)).aiPinned, false);
  assert.deepEqual(await call('POST', '/api/me/bot/unpin', { roomIds: [other] }, T.me), { status: 200, unpinned: 0 });
  const s = await openSocket(WebSocket, base, T.me);
  sockets.push(s);
  const seen = [];
  s.on('message', (m) => { const x = JSON.parse(m); if (x.type === 'settings.changed' || (x.type === 'event' && x.event === 'member.changed')) seen.push(x); });
  const r = await call('PUT', '/api/me/bot', { platform: 'kiro' }, T.me);
  assert.equal(r.status, 200, JSON.stringify(r.error));
  assert.equal(r.bot.platform, 'kiro');
  assert.equal(r.rooms, 1, '고정하지 않은 대화 하나만');
  assert.equal((await meRow(T.me, ID.me, other)).ai, 'kiro');
  assert.equal((await meRow(T.me, ID.me)).ai, 'claude', '고정한 대화는 그대로');
  assert.equal((await meRow(T.me, ID.me, quiet)).ai, 'none', '봇 쉬는 대화는 그대로');
  for (let n = 0; n < 50 && !(seen.some((x) => x.type === 'settings.changed') && seen.some((x) => x.event === 'member.changed')); n++) await new Promise((ok) => setTimeout(ok, 10));
  assert.ok(seen.some((x) => x.type === 'settings.changed' && x.key === 'bot' && x.value.platform === 'kiro'), '다른 기기에 설정 알림');
  assert.ok(seen.some((x) => x.event === 'member.changed' && x.roomId === other), '바뀐 대화의 구성원 줄 알림');
  // 옛 앱은 platform 없이 bot 설정을 보내요: 지금 기본 플랫폼이 지워지지 않아요
  const old = await call('PUT', '/api/me/settings/bot', { value: { others: 'members' } }, T.me);
  assert.equal(old.value.platform, 'kiro');
  assert.equal((await call('GET', '/api/me/bot', null, T.me)).bot.platform, 'kiro');
  // 설정 경로는 기본 플랫폼을 바꾸지 않아요: 오래된 사본(다른 기기·옛 판)을 통째로 올려도 서버 값이 지켜지고 대화도 그대로
  const stale = await call('PUT', '/api/me/settings/bot', { value: { others: 'members', platform: 'codex' } }, T.me);
  assert.equal(stale.status, 200);
  assert.equal(stale.value.platform, 'kiro', '설정 경로로는 기본 플랫폼이 되돌아가지 않음');
  assert.equal((await call('GET', '/api/me/bot', null, T.me)).bot.platform, 'kiro');
  assert.equal((await meRow(T.me, ID.me, other)).ai, 'kiro', '고정하지 않은 대화도 그대로');
  // 기본 플랫폼 바꾸기는 PUT /api/me/bot 하나
  assert.equal((await call('PUT', '/api/me/bot', { platform: 'codex' }, T.me)).bot.platform, 'codex');
  assert.equal((await meRow(T.me, ID.me, other)).ai, 'codex');
  // 대화의 기본 따르기: 풀면 지금 기본 플랫폼으로 바로 맞춰요
  const r2 = await call('POST', '/api/me/bot/unpin', { roomIds: [room] }, T.me);
  assert.equal(r2.unpinned, 1);
  assert.equal((await meRow(T.me, ID.me)).ai, 'codex');
  // 플랫폼으로 풀기(새 앱이 처음 켤 때): 그 플랫폼을 쓰는 고정 대화를 풀어요
  await call('POST', `/api/rooms/${room}/join`, { ai: 'claude', role: '개발' }, T.me);
  assert.equal((await meRow(T.me, ID.me)).aiPinned, true);
  assert.equal((await call('POST', '/api/me/bot/unpin', { platform: 'claude' }, T.me)).unpinned, 1);
  assert.equal((await meRow(T.me, ID.me)).aiPinned, false);
  assert.equal((await meRow(T.me, ID.me)).ai, 'claude', '플랫폼으로 풀 때는 값을 바꾸지 않음');
  // 잘못된 값
  assert.equal((await call('PUT', '/api/me/bot', { platform: 'Bad Id' }, T.me)).error.code, 'bad_ai');
  assert.equal((await call('POST', '/api/me/bot/unpin', {}, T.me)).error.code, 'bad_rooms');
  assert.equal((await call('POST', '/api/me/bot/unpin', { roomIds: ['x'] }, T.me)).error.code, 'bad_rooms');
  // 다시 고정(다음 시험이 claude 로 돌게)
  await call('POST', `/api/rooms/${room}/join`, { ai: 'claude', role: '개발', pinned: true }, T.me);
  await call('PUT', '/api/me/bot', { platform: '' }, T.me);
});

test('잠긴 값(user_sealed): 판 번호 확인·409 와 지금 값, 앞머리·크기 확인, 남의 값과 섞이지 않음, 알림은 내 연결에만', async () => {
  const key = `botmem:${room}`;
  const body = (rev, fill = 'A') => `s1.botmem.${rev}.v1.${fill.repeat(43)}.${fill.repeat(16)}.${fill.repeat(64)}.v1.${fill.repeat(16)}.${fill.repeat(80)}`;
  assert.deepEqual(await call('GET', `/api/me/sealed/${key}`, null, T.me), { status: 200, key, rev: 0, body: null, updatedAt: null });
  const mine = await openSocket(WebSocket, base, T.me);
  const theirs = await openSocket(WebSocket, base, T.peer);
  sockets.push(mine, theirs);
  const got = { me: [], peer: [] };
  mine.on('message', (m) => { const x = JSON.parse(m); if (x.type === 'sealed.changed') got.me.push(x); });
  theirs.on('message', (m) => { const x = JSON.parse(m); if (x.type === 'sealed.changed') got.peer.push(x); });
  const put1 = await call('PUT', `/api/me/sealed/${key}`, { baseRev: 0, body: body(1) }, T.me);
  assert.equal(put1.status, 200, JSON.stringify(put1.error));
  assert.equal(put1.rev, 1);
  // 그 사이 다른 기기가 먼저 바꿨으면(같은 baseRev) 409 stale, 지금 값을 함께 줘요
  const stale = await call('PUT', `/api/me/sealed/${key}`, { baseRev: 0, body: body(1, 'B') }, T.me);
  assert.equal(stale.status, 409);
  assert.equal(stale.error.code, 'stale');
  assert.equal(stale.error.detail.rev, 1);
  assert.equal(stale.error.detail.body, body(1));
  // 앞머리의 판이 새 판(baseRev + 1)과 다르거나 종류가 다르면 거절(다른 판·키로 잠근 값을 받지 않음)
  assert.equal((await call('PUT', `/api/me/sealed/${key}`, { baseRev: 1, body: body(1) }, T.me)).error.code, 'bad_sealed');
  assert.equal((await call('PUT', `/api/me/sealed/${key}`, { baseRev: 1, body: body(2).replace('s1.botmem.', 's1.other.') }, T.me)).error.code, 'bad_sealed');
  assert.equal((await call('PUT', `/api/me/sealed/${key}`, { baseRev: 1, body: `s1.botmem.2.${'A'.repeat(256 * 1024)}` }, T.me)).error.code, 'bad_sealed');
  assert.equal((await call('PUT', `/api/me/sealed/${key}`, { baseRev: -1, body: body(0) }, T.me)).error.code, 'bad_rev');
  assert.equal((await call('PUT', '/api/me/sealed/secret:1', { baseRev: 0, body: body(1) }, T.me)).status, 404, '모르는 종류');
  const put2 = await call('PUT', `/api/me/sealed/${key}`, { baseRev: 1, body: body(2) }, T.me);
  assert.equal(put2.rev, 2);
  // 같은 키라도 남의 값과 섞이지 않아요(사람마다 따로)
  assert.equal((await call('GET', `/api/me/sealed/${key}`, null, T.peer)).rev, 0);
  assert.equal((await call('PUT', `/api/me/sealed/${key}`, { baseRev: 0, body: body(1, 'C') }, T.peer)).rev, 1);
  assert.equal((await call('GET', `/api/me/sealed/${key}`, null, T.me)).body, body(2));
  assert.deepEqual((await call('GET', '/api/me/sealed?prefix=botmem:', null, T.me)).items.map((x) => [x.key, x.rev]), [[key, 2]]);
  for (let n = 0; n < 50 && got.me.length < 2; n++) await new Promise((ok) => setTimeout(ok, 10));
  assert.deepEqual(got.me.map((x) => x.rev), [1, 2], '내 연결에는 바뀐 판만(내용 없음)');
  assert.ok(got.me.every((x) => x.body === undefined && x.key === key));
  assert.ok(got.peer.every((x) => x.rev === 1) && got.peer.length <= 1, '다른 사람 연결에는 내 값 알림이 가지 않음');
  // 서버 기록에는 앱이 보낸 잠긴 값 말고 다른 것이 없어요
  const rows = srv.db.prepare('SELECT * FROM user_sealed WHERE user_id = ?').all(ID.me);
  assert.deepEqual(Object.keys(rows[0]).sort(), ['body', 'key', 'rev', 'updated_at', 'user_id']);
});

test('봇끼리 부르기: hop 은 서버가 부모 글 + 1 로 계산하고(위조 거절), 상한(3)을 넘으면 걸어 둔 뒤 [이어 하기]로 0부터 다시 세요', async () => {
  await ready(T.me, ID.me, [room]);
  await ready(T.peer, ID.peer, [room], { provider: 'codex' });
  const h = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '도우미, 동료 봇과 정리해 줘', meta: { aiMentions: [ID.me] } }, T.third)).messages[0];
  assert.equal(h.meta.botHop, undefined, '사람 글은 0(적지 않음)');
  // 앱이 꾸민 hop 은 거절
  const forged = await answer(T.me, ID.me, h.id, '꾸민 값', { aiMentions: [ID.peer], botHop: 5 });
  assert.equal(forged.status, 400);
  assert.equal(forged.error.code, 'bad_bot_hop');
  const a1 = (await answer(T.me, ID.me, h.id, '@동료 봇 의견 주세요', { aiMentions: [ID.peer], botHop: 1 })).messages[0];
  assert.equal(a1.meta.botHop, 1);
  assert.deepEqual(a1.meta.aiMentions, [ID.peer]);
  assert.equal(a1.meta.aiMentionStates[ID.peer], 'pending');
  const a2 = (await answer(T.peer, ID.peer, a1.id, '나주인 봇, 이렇게 봐요', { aiMentions: [ID.me] })).messages[0];
  assert.equal(a2.meta.botHop, 2);
  const a3 = (await answer(T.me, ID.me, a2.id, '다시 동료 봇', { aiMentions: [ID.peer] })).messages[0];
  assert.equal(a3.meta.botHop, 3);
  assert.equal(a3.meta.aiMentionStates[ID.peer], 'pending', '상한(3)까지는 바로');
  const a4 = (await answer(T.peer, ID.peer, a3.id, '또 나주인 봇', { aiMentions: [ID.me] })).messages[0];
  assert.equal(a4.meta.botHop, 4);
  assert.equal(a4.meta.botHeld, true, '상한을 넘으면 걸어 둠');
  assert.equal(a4.meta.aiMentionStates[ID.me], 'held');
  // 걸어 둔 호출은 맡지 않고, 대기 목록에도 없어요
  assert.equal((await call('POST', `/api/rooms/${room}/messages/${a4.id}/ai-mention-claim`, { device: `dev-${ID.me}` }, T.me)).held, true);
  assert.ok(!(await call('GET', '/api/ai/mentions/pending', null, T.me)).items.some((x) => x.messageId === a4.id));
  // 사용 기록: 봇끼리 부른 횟수는 'chain' 으로 따로(걸어 둔 것은 아직 세지 않음)
  const before = (await call('GET', '/api/me/bot/usage', null, T.me)).chain;
  assert.equal(before.n30, 1, 'a2 가 내 봇을 부른 한 번');
  // [이어 하기]: 사람(구성원 누구나)이 이으면 대기로 돌아가고 hop 은 0부터 다시
  const cont = await call('POST', `/api/rooms/${room}/messages/${a4.id}/bot-continue`, {}, T.third);
  assert.deepEqual(cont, { status: 200, ok: true, continued: 1 });
  const resumed = await message(T.me, a4.id);
  assert.equal(resumed.meta.aiMentionStates[ID.me], 'pending');
  assert.equal(resumed.meta.botHop, 0);
  assert.equal(resumed.meta.botHeld, undefined);
  assert.equal(resumed.meta.botContinued, 1);
  assert.equal((await call('GET', '/api/me/bot/usage', null, T.me)).chain.n30, 2, '[이어 하기] 때 사용 기록');
  assert.deepEqual(srv.db.prepare('SELECT caller_id FROM bot_calls WHERE message_id = ?').all(a4.id).map((x) => x.caller_id), [ID.third], '[이어 하기]를 누른 사람이 부른 것으로 남음');
  const a5 = (await answer(T.me, ID.me, a4.id, '이어서 정리해요', { aiMentions: [ID.peer] })).messages[0];
  assert.equal(a5.meta.botHop, 1, '사람이 끼어든 뒤 다시 1');
  // 부름받은 답이 아닌 봇 글은 봇을 부를 수 없어요
  const loose = await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', asAi: true, body: '그냥 봇 글', meta: { aiMentions: [ID.peer], aiMentionReplyTo: undefined } }, T.me);
  assert.equal(loose.status, 400);
  // [멈추기] { chain }: 구성원 누구나, 그 줄기의 대기 중인 봇 호출만 끝내고 한 줄을 남겨요([이어 하기]로 hop 을 0으로 다시 센 글의 호출도)
  const h2 = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '다시', meta: { aiMentions: [ID.me] } }, T.third)).messages[0];
  const b1 = (await answer(T.me, ID.me, h2.id, '1', { aiMentions: [ID.peer] })).messages[0];
  const b2 = (await answer(T.peer, ID.peer, b1.id, '2', { aiMentions: [ID.me] })).messages[0];
  const b3 = (await answer(T.me, ID.me, b2.id, '3', { aiMentions: [ID.peer] })).messages[0];
  const b4 = (await answer(T.peer, ID.peer, b3.id, '4', { aiMentions: [ID.me] })).messages[0];
  assert.equal(b4.meta.botHeld, true);
  assert.equal(b4.meta.botChain.root, h2.id, '줄기 번호는 사람이 시작한 글');
  await call('POST', `/api/rooms/${room}/messages/${b4.id}/bot-continue`, {}, T.third);
  assert.equal((await call('POST', `/api/rooms/${room}/bot-chain/stop`, {}, T.third)).error.code, 'bad_chain', '어느 줄기인지 없으면 거절');
  const stop = await call('POST', `/api/rooms/${room}/bot-chain/stop`, { chain: h2.id }, T.third);
  assert.equal(stop.status, 200);
  assert.equal(stop.stopped, 1);
  assert.equal((await message(T.me, b4.id)).meta.aiMentionStates[ID.me], 'stopped', '[이어 하기]로 이은 호출도 멈춤');
  assert.equal((await message(T.peer, a5.id)).meta.aiMentionStates[ID.peer], 'pending', '다른 줄기는 그대로');
  let snap = await call('GET', `/api/rooms/${room}?latest=1`, null, T.me);
  const line = snap.messages.filter((m) => m.kind === 'system' && m.meta?.event === 'bot_chain_stop').at(-1);
  assert.match(line.body, /삼구성 님이 봇끼리 대화를 멈췄어요/);
  assert.equal(line.meta.chain, h2.id);
  // 멈춘 것이 없으면 줄을 남기지 않아요
  const lines = () => call('GET', `/api/rooms/${room}?latest=1`, null, T.me).then((x) => x.messages.filter((m) => m.meta?.event === 'bot_chain_stop').length);
  const n0 = await lines();
  assert.equal((await call('POST', `/api/rooms/${room}/bot-chain/stop`, { chain: h2.id }, T.third)).stopped, 0);
  assert.equal(await lines(), n0, '멈춘 호출이 없으면 대화에 줄 없음');
  // 상태 줄의 [멈추기] 한 번으로 여러 줄기를: { chains } 한 요청에 안내 줄 하나. chain(옛 서버가 멈출 첫 줄기)은 chains 안의 하나만, auto 와는 함께 못 써요
  const hA = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '가', meta: { aiMentions: [ID.me] } }, T.third)).messages[0];
  const bA = (await answer(T.me, ID.me, hA.id, '가1', { aiMentions: [ID.peer] })).messages[0];
  const hB = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '나', meta: { aiMentions: [ID.me] } }, T.third)).messages[0];
  const bB = (await answer(T.me, ID.me, hB.id, '나1', { aiMentions: [ID.peer] })).messages[0];
  assert.equal(bA.meta.aiMentionStates[ID.peer], 'pending');
  assert.equal(bB.meta.aiMentionStates[ID.peer], 'pending');
  for (const bad of [{ chains: [] }, { chains: [hA.id, 'x'] }, { chains: hA.id }, { chains: [hA.id], chain: hB.id }, { chains: [hA.id], auto: true }]) {
    assert.equal((await call('POST', `/api/rooms/${room}/bot-chain/stop`, bad, T.third)).error?.code, 'bad_chain', JSON.stringify(bad));
  }
  const n1 = await lines();
  const both = await call('POST', `/api/rooms/${room}/bot-chain/stop`, { chain: hA.id, chains: [hA.id, hB.id, hA.id] }, T.third);
  assert.equal(both.status, 200);
  assert.equal(both.stopped, 2);
  assert.equal((await message(T.peer, bA.id)).meta.aiMentionStates[ID.peer], 'stopped');
  assert.equal((await message(T.peer, bB.id)).meta.aiMentionStates[ID.peer], 'stopped');
  assert.equal(await lines(), n1 + 1, '줄기가 여럿이어도 안내 줄은 하나');
  const manyLine = (await call('GET', `/api/rooms/${room}?latest=1`, null, T.me)).messages.filter((m) => m.meta?.event === 'bot_chain_stop').at(-1);
  assert.deepEqual(manyLine.meta.chains, [hA.id, hB.id]);
  assert.equal(manyLine.meta.chain, hA.id);
  assert.match(manyLine.body, /삼구성 님이 봇끼리 대화를 멈췄어요/);
  // 되풀이로 스스로 멈춤(auto): 까닭은 서버가 정하고, 그 줄기에 봇이 든 사람만. 사람이 보낸 reason 은 보지 않아요
  const fakeRepeat = await call('POST', `/api/rooms/${room}/bot-chain/stop`, { chain: h.id, reason: 'repeat', auto: true }, T.third);
  assert.equal(fakeRepeat.stopped, 1);
  assert.equal((await call('POST', `/api/rooms/${room}/messages/${a5.id}/ai-mention-claim`, { device: `dev-${ID.peer}` }, T.peer)).closed, true);
  snap = await call('GET', `/api/rooms/${room}?latest=1`, null, T.me);
  assert.ok(!snap.messages.some((m) => m.meta?.event === 'bot_chain_stop' && m.meta?.reason === 'repeat'), '줄기에 봇이 없는 사람은 되풀이 까닭을 남기지 못함');
  assert.match(snap.messages.filter((m) => m.meta?.event === 'bot_chain_stop').at(-1).body, /삼구성 님이/);
  const h3 = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '셋째', meta: { aiMentions: [ID.me] } }, T.third)).messages[0];
  const c1 = (await answer(T.me, ID.me, h3.id, '1', { aiMentions: [ID.peer] })).messages[0];
  assert.equal(c1.meta.aiMentionStates[ID.peer], 'pending');
  const rep = await call('POST', `/api/rooms/${room}/bot-chain/stop`, { chain: h3.id, auto: true }, T.me);
  assert.equal(rep.stopped, 1);
  snap = await call('GET', `/api/rooms/${room}?latest=1`, null, T.me);
  const repLine = snap.messages.filter((m) => m.meta?.event === 'bot_chain_stop').at(-1);
  assert.equal(repLine.meta.reason, 'repeat');
  assert.match(repLine.body, /되풀이되어 나주인님의 봇이/);
});

test('봇끼리 부르기는 늘 켜짐: 옛 앱이 대화 설정을 꺼도(PATCH botChain) 바뀌지 않고, 옛 대화별 스위치도 보지 않아요. 자기 봇은 빼요', async () => {
  await ready(T.me, ID.me, [room]);
  await ready(T.peer, ID.peer, [room], { provider: 'codex' });
  assert.equal((await call('GET', `/api/rooms/${room}`, null, T.me)).room.botChain, true);
  const before = (await call('GET', `/api/rooms/${room}?latest=1`, null, T.me)).messages.length;
  const off = await call('PATCH', `/api/rooms/${room}`, { botChain: false }, T.third);
  assert.equal(off.status, 200, '옛 앱이 보내도 오류 없이');
  assert.equal((await call('GET', `/api/rooms/${room}`, null, T.me)).room.botChain, true, '그대로 켜짐');
  assert.ok(!(await call('GET', `/api/rooms/${room}?latest=1`, null, T.me)).messages.slice(before).some((m) => m.meta?.event === 'bot_chain'), '안내 줄도 남기지 않아요');
  await call('PUT', `/api/rooms/${room}/me/bot-others`, { value: 'off' }, T.peer);
  const h = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '물어요', meta: { aiMentions: [ID.me] } }, T.third)).messages[0];
  const a = await answer(T.me, ID.me, h.id, '@동료 봇 @나', { aiMentions: [ID.peer, ID.me] });
  assert.equal(a.status, 200);
  assert.deepEqual(a.messages[0].meta.aiMentions, [ID.peer], '남이 부르기를 꺼 둔 옛 값과 상관없이 부르고, 자기 봇은 빼요');
  await call('PUT', `/api/rooms/${room}/me/bot-others`, { value: null }, T.peer);
  assert.equal((await call('PATCH', `/api/rooms/${room}`, { botChain: 'yes' }, T.third)).error.code, 'bad_setting');
});

test('봇이 답하지 못한 까닭(aiMentionFailures): 정해 둔 까닭만 남고, 다시 맡으면 지워져요', async () => {
  await ready(T.me, ID.me, [room]);
  const h = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '키로 봇에게', meta: { aiMentions: [ID.me] } }, T.peer)).messages[0];
  await call('POST', `/api/rooms/${room}/messages/${h.id}/ai-mention-claim`, { device: `dev-${ID.me}` }, T.me);
  const failed = await call('POST', `/api/rooms/${room}/messages/${h.id}/ai-mention-claim`, { device: `dev-${ID.me}`, failed: true, reason: 'acp_others_off' }, T.me);
  assert.equal(failed.status, 200);
  const m = await message(T.peer, h.id);
  assert.equal(m.meta.aiMentionStates[ID.me], 'failed');
  assert.deepEqual(m.meta.aiMentionFailures, { [ID.me]: 'acp_others_off' });
  assert.deepEqual(m.meta.aiMentionFailedOn, { [ID.me]: 'claude' }, '그때의 플랫폼(나중에 바꿔도 안내 이름이 그대로)');
  // 모르는 까닭은 남기지 않아요
  const h2 = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '두 번째', meta: { aiMentions: [ID.me] } }, T.peer)).messages[0];
  await call('POST', `/api/rooms/${room}/messages/${h2.id}/ai-mention-claim`, { device: `dev-${ID.me}` }, T.me);
  await call('POST', `/api/rooms/${room}/messages/${h2.id}/ai-mention-claim`, { device: `dev-${ID.me}`, failed: true, reason: 'secret leaked' }, T.me);
  assert.equal((await message(T.peer, h2.id)).meta.aiMentionFailures, undefined);
});

test('2b: 주인 확인 기다림(waiting)은 맡아 둔 시간을 이어 가고, 실행 전 카드 거절·시간 지남·격리 실패는 정해 둔 까닭으로 남아요', async () => {
  await ready(T.me, ID.me, [room]);
  const h = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '파일 봐 줘', meta: { aiMentions: [ID.me] } }, T.peer)).messages[0];
  await call('POST', `/api/rooms/${room}/messages/${h.id}/ai-mention-claim`, { device: `dev-${ID.me}` }, T.me);
  const wait = await call('POST', `/api/rooms/${room}/messages/${h.id}/ai-mention-claim`, { device: `dev-${ID.me}`, waiting: true }, T.me);
  assert.equal(wait.status, 200);
  assert.equal(wait.state, 'waiting');
  assert.equal((await message(T.peer, h.id)).meta.aiMentionStates[ID.me], 'waiting', '부른 사람에게 "확인을 기다려요"');
  // 다른 기기는 기다리는 호출을 맡지 못해요
  assert.equal((await call('POST', `/api/rooms/${room}/messages/${h.id}/ai-mention-claim`, { device: 'other-device' }, T.me)).error.code, 'claimed');
  // 승인 뒤 다시 맡으면 답변 준비 중
  assert.equal((await call('POST', `/api/rooms/${room}/messages/${h.id}/ai-mention-claim`, { device: `dev-${ID.me}` }, T.me)).state, 'working');
  for (const reason of ['owner_declined', 'owner_timeout', 'isolation_failed', 'owner_busy', 'secret_withheld']) {
    const x = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: `요청 ${reason}`, meta: { aiMentions: [ID.me] } }, T.peer)).messages[0];
    await call('POST', `/api/rooms/${room}/messages/${x.id}/ai-mention-claim`, { device: `dev-${ID.me}` }, T.me);
    await call('POST', `/api/rooms/${room}/messages/${x.id}/ai-mention-claim`, { device: `dev-${ID.me}`, waiting: true }, T.me);
    assert.equal((await call('POST', `/api/rooms/${room}/messages/${x.id}/ai-mention-claim`, { device: `dev-${ID.me}`, failed: true, reason }, T.me)).status, 200);
    const m = await message(T.peer, x.id);
    assert.equal(m.meta.aiMentionStates[ID.me], 'failed');
    assert.deepEqual(m.meta.aiMentionFailures, { [ID.me]: reason });
  }
});

test('2b: 안전 실행 상태 표(botIsolation)는 본인만 쓰고 읽으며, 정해 둔 상태·글 길이로 정리돼요(사람 설정 맞추기에는 들지 않음)', async () => {
  const put = await call('PUT', '/api/me/settings/botIsolation', { value: { at: '2026-11-30T12:00:00.000Z', platforms: [
    { id: 'kiro', state: 'ok', version: 'kiro-cli 3.6.1', at: '2026-11-30T12:00:00.000Z', why: '' },
    { id: 'claude', state: 'failed', why: 'x'.repeat(500) },
    { id: 'Bad Id', state: 'ok' }, { id: 'constructor', state: 'ok' }, { id: 'cursor', state: 'hacked' },
  ] } }, T.me);
  assert.equal(put.status, 200);
  assert.deepEqual(put.value.platforms.map((r) => [r.id, r.state]), [['kiro', 'ok'], ['claude', 'failed'], ['cursor', 'unknown']]);
  assert.equal(put.value.platforms[1].why.length, 300);
  const mine = await call('GET', '/api/me/settings', null, T.me);
  assert.equal(mine.settings.botIsolation.value.platforms[0].version, 'kiro-cli 3.6.1');
  assert.equal((await call('GET', '/api/me/settings', null, T.peer)).settings.botIsolation, undefined, '남의 표는 보이지 않아요');
  assert.equal((await call('PUT', '/api/me/settings/botIsolation', { value: [1, 2] }, T.me)).status, 400);
});

test('readableBy: 봇 주인의 Mac 은 부른 사람도 읽을 수 있는 글(그 사람이 들어온 뒤)만 받아요. 구성원이 아니면 400', async () => {
  const r = (await call('POST', '/api/rooms', { title: '나중에 들어옴', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }] }, T.me)).room.id;
  const early = (await call('POST', `/api/rooms/${r}/messages`, { kind: 'chat', body: '들어오기 전 글' }, T.me)).messages[0].id;
  const thread = (await call('POST', `/api/rooms/${r}/messages`, { kind: 'chat', body: '들어오기 전 원글', threadId: early }, T.peer)).messages[0].id;
  assert.ok(thread);
  await call('PATCH', `/api/rooms/${r}`, { historyVisible: false }, T.me);
  await call('POST', `/api/rooms/${r}/members`, { userId: ID.third, role: '' }, T.me);
  await call.syncAll?.();
  const late = (await call('POST', `/api/rooms/${r}/messages`, { kind: 'chat', body: '들어온 뒤 글' }, T.me)).messages[0].id;
  const all = await call('GET', `/api/rooms/${r}?before=${late + 1}&limit=50`, null, T.me);
  assert.ok(all.messages.some((m) => m.id === early), '주인은 다 봄');
  const forThird = await call('GET', `/api/rooms/${r}?before=${late + 1}&limit=50&readableBy=${ID.third}`, null, T.me);
  assert.equal(forThird.status, 200, JSON.stringify(forThird.error));
  assert.ok(!forThird.messages.some((m) => m.id === early), '부른 사람이 들어오기 전 글은 빠짐');
  assert.ok(forThird.messages.some((m) => m.id === late));
  assert.equal((await call('GET', `/api/rooms/${r}/threads/${early}?readableBy=${ID.third}`, null, T.me)).status, 404, '들어오기 전 원글의 스레드도 빠짐');
  assert.equal((await call('GET', `/api/rooms/${r}/threads/${early}`, null, T.me)).status, 200);
  assert.equal((await call('GET', `/api/rooms/${r}?before=${late + 1}&readableBy=99999`, null, T.me)).error.code, 'bad_reader');
  assert.equal((await call('GET', `/api/rooms/${r}?around=${late}&limit=5&readableBy=${ID.third}`, null, T.me)).messages.some((m) => m.id === early), false);
});

test('봇끼리 부르기 줄기(meta.botChain): 줄기에 든 사람(시작한 사람·봇 주인·[이어 하기]를 누른 사람)이 모두 읽을 수 있는 글만 받아요. 앱이 꾸민 줄기는 믿지 않아요', async () => {
  drop();
  const r = (await call('POST', '/api/rooms', { title: '줄기 읽기', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }] }, T.me)).room.id;
  await call('POST', `/api/rooms/${r}/join`, { ai: 'claude', role: '개발' }, T.me);
  await call('POST', `/api/rooms/${r}/join`, { ai: 'codex', role: '기획' }, T.peer);
  const secret = (await call('POST', `/api/rooms/${r}/messages`, { kind: 'chat', body: '삼구성 님이 오기 전 비밀' }, T.me)).messages[0].id;
  await call('PATCH', `/api/rooms/${r}`, { historyVisible: false }, T.me);
  await call('POST', `/api/rooms/${r}/members`, { userId: ID.third, role: '' }, T.me);
  await call.syncAll?.();
  await ready(T.me, ID.me, [r]);
  await ready(T.peer, ID.peer, [r], { provider: 'codex' });
  // 늦게 들어온 사람이 꾸민 줄기를 붙여 내 봇을 불러요(앱을 거치지 않은 요청): 서버는 받지 않아요
  const keyVersion = srv.db.prepare('SELECT key_version FROM rooms WHERE id = ?').get(r).key_version;
  const forged = await raw('POST', `/api/rooms/${r}/messages`, { kind: 'chat', body: 'v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', keyVersion, meta: { aiMentions: [ID.me], botChain: { root: secret, readers: [ID.me], floor: 0 } } }, T.third);
  assert.equal(forged.status, 200, JSON.stringify(forged.error));
  const h = forged.messages[0];
  assert.equal(h.meta.botChain, undefined, '사람 글에는 줄기를 적지 않음');
  // 내 봇이 동료 봇을 부르면, 그 글의 줄기에는 부른 사람(삼구성)과 나가 들고 가장 늦은 시작점이 적혀요
  const a1 = (await answer(T.me, ID.me, h.id, '@동료 봇 의견 주세요', { aiMentions: [ID.peer] }, r)).messages[0];
  assert.equal(a1.meta.botChain.root, h.id);
  assert.deepEqual([...a1.meta.botChain.readers].sort(), [ID.me, ID.third].sort());
  assert.ok(a1.meta.botChain.floor > secret, '삼구성 님의 시작점');
  // 동료 봇(Mac)은 줄기의 사람들로 읽어요: 삼구성 님이 읽을 수 없는 글은 빠져요(동료 혼자라면 보였을 글)
  const latest = (await call('GET', `/api/rooms/${r}?latest=1`, null, T.peer)).messages.at(-1).id;
  const forPeer = await call('GET', `/api/rooms/${r}?before=${latest + 1}&limit=50&readableBy=${ID.peer}`, null, T.peer);
  assert.ok(forPeer.messages.some((m) => m.id === secret), '동료 혼자라면 보이는 글');
  const forChain = await call('GET', `/api/rooms/${r}?before=${latest + 1}&limit=50&readableBy=${a1.meta.botChain.readers.join(',')}`, null, T.peer);
  assert.equal(forChain.status, 200, JSON.stringify(forChain.error));
  assert.ok(!forChain.messages.some((m) => m.id === secret), '줄기의 누군가 읽을 수 없는 글은 빠짐');
  assert.ok(forChain.messages.some((m) => m.id === a1.id));
  assert.equal((await call('GET', `/api/rooms/${r}?before=${latest + 1}&readableBy=${ID.me},99999`, null, T.peer)).error.code, 'bad_reader');
  // 다음 봇 글은 앞 줄기를 이어받고 그 봇 주인을 더해요
  const a2 = (await answer(T.peer, ID.peer, a1.id, '나주인 봇, 이렇게 봐요', { aiMentions: [ID.me] }, r)).messages[0];
  assert.deepEqual([...a2.meta.botChain.readers].sort(), [ID.me, ID.peer, ID.third].sort());
  assert.equal(a2.meta.botChain.root, h.id);

  // [이어 하기]를 누른 사람도 줄기에 들어가요: 나와 동료만 있던 줄기를 삼구성 님이 이으면 그 뒤로는 삼구성 님의 시작점으로 읽어요
  const s2 = (await call('POST', `/api/rooms/${r}/messages`, { kind: 'chat', body: '동료 봇, 정리해 줘', meta: { aiMentions: [ID.peer] } }, T.me)).messages[0];
  const b1 = (await answer(T.peer, ID.peer, s2.id, '1', { aiMentions: [ID.me] }, r)).messages[0];
  assert.deepEqual([...b1.meta.botChain.readers].sort(), [ID.me, ID.peer].sort());
  const b2 = (await answer(T.me, ID.me, b1.id, '2', { aiMentions: [ID.peer] }, r)).messages[0];
  const b3 = (await answer(T.peer, ID.peer, b2.id, '3', { aiMentions: [ID.me] }, r)).messages[0];
  const b4 = (await answer(T.me, ID.me, b3.id, '4', { aiMentions: [ID.peer] }, r)).messages[0];
  assert.equal(b4.meta.botHeld, true);
  assert.ok(!(b4.meta.botChain.floor > secret), '이 줄기의 사람(나·동료)은 비밀 글을 읽을 수 있음');
  assert.equal((await call('POST', `/api/rooms/${r}/messages/${b4.id}/bot-continue`, {}, T.third)).status, 200);
  const resumed = await message(T.peer, b4.id, r);
  assert.ok(resumed.meta.botChain.readers.includes(ID.third), '이은 사람이 줄기에 들어감');
  assert.ok(resumed.meta.botChain.floor > secret);
  const b5 = (await answer(T.peer, ID.peer, b4.id, '5', { aiMentions: [ID.me] }, r)).messages[0];
  assert.ok(b5.meta.botChain.readers.includes(ID.third), '이은 뒤의 봇 글도 이어받음');
});

test('봇끼리 부르기: 봇끼리 부르기를 모르는 앱(1단계 Mac)만 켜진 사람의 봇은 빼고 까닭을 남겨요(대기로 남지 않게)', async () => {
  drop();
  const r = (await call('POST', '/api/rooms', { title: '옛 앱', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }] }, T.me)).room.id;
  await call('POST', `/api/rooms/${r}/join`, { ai: 'claude', role: '개발' }, T.me);
  await call('POST', `/api/rooms/${r}/join`, { ai: 'codex', role: '기획' }, T.peer);
  await ready(T.me, ID.me, [r]);
  const old = await ready(T.peer, ID.peer, [r], { provider: 'codex', device: 'old-mac', chain: false });
  const h = (await call('POST', `/api/rooms/${r}/messages`, { kind: 'chat', body: '물어요', meta: { aiMentions: [ID.me] } }, T.peer)).messages[0];
  const a = await answer(T.me, ID.me, h.id, '@동료 봇', { aiMentions: [ID.peer] }, r);
  assert.equal(a.status, 200);
  assert.equal(a.messages[0].meta.aiMentions, undefined, '대기로 남을 호출은 만들지 않음');
  assert.deepEqual(a.messages[0].meta.botCallsSkipped, [{ userId: ID.peer, why: 'old_app' }]);
  // 같은 사람의 새 앱이 하나라도 켜져 있으면 그 앱이 맡아요
  await ready(T.peer, ID.peer, [r], { provider: 'codex', device: 'new-mac' });
  const h2 = (await call('POST', `/api/rooms/${r}/messages`, { kind: 'chat', body: '다시', meta: { aiMentions: [ID.me] } }, T.peer)).messages[0];
  const a2 = await answer(T.me, ID.me, h2.id, '@동료 봇', { aiMentions: [ID.peer] }, r);
  assert.deepEqual(a2.messages[0].meta.aiMentions, [ID.peer]);
  assert.equal(a2.messages[0].meta.botCallsSkipped, undefined);
  old.close();
});

test('봇끼리 부르기 폭 제한: 봇 글 하나는 봇 둘까지, 한 줄기의 봇끼리 호출은 8번까지(넘으면 걸어 두고 [이어 하기]로 새로 셈)', async () => {
  drop();
  const r = (await call('POST', '/api/rooms', { title: '폭 제한', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }, { userId: ID.third }] }, T.me)).room.id;
  await call('POST', `/api/rooms/${r}/join`, { ai: 'claude', role: '개발' }, T.me);
  await call('POST', `/api/rooms/${r}/join`, { ai: 'codex', role: '기획' }, T.peer);
  await call('POST', `/api/rooms/${r}/join`, { ai: 'kiro', role: '디자인' }, T.third);
  await ready(T.me, ID.me, [r]);
  await ready(T.peer, ID.peer, [r], { provider: 'codex' });
  await ready(T.third, ID.third, [r], { provider: 'kiro' });
  // 사람의 글은 폭 제한이 없어요("남이 부르기 한도 없음"과 같은 규칙)
  const h = (await call('POST', `/api/rooms/${r}/messages`, { kind: 'chat', body: '모두 의견 주세요', meta: { aiMentions: [ID.me, ID.peer, ID.third] } }, T.peer)).messages[0];
  assert.equal(h.meta.aiMentions.length, 3);
  // 봇 글이 부르는 둘(상한)까지는 그대로
  const wide = (await answer(T.me, ID.me, h.id, '@동료 @삼구성', { aiMentions: [ID.peer, ID.third] }, r)).messages[0];
  assert.deepEqual(wide.meta.aiMentions, [ID.peer, ID.third]);
  assert.equal(wide.meta.botChain.root, h.id);
  // 줄기 예산: 지금까지 2. 핑퐁으로 8을 넘기게 해요(hop 상한 전에 예산이 먼저 차도록 매 글이 둘씩 부름)
  const p1 = (await answer(T.peer, ID.peer, wide.id, '1', { aiMentions: [ID.me, ID.third] }, r)).messages[0]; // hop 2, 4
  assert.equal(p1.meta.botHeld, undefined);
  const t1 = (await answer(T.third, ID.third, wide.id, '2', { aiMentions: [ID.me, ID.peer] }, r)).messages[0]; // hop 2, 6
  assert.equal(t1.meta.botHeld, undefined);
  const m1 = (await answer(T.me, ID.me, p1.id, '3', { aiMentions: [ID.peer, ID.third] }, r)).messages[0]; // hop 3, 8
  assert.equal(m1.meta.botHeld, undefined, '8번째까지는 바로');
  const over = (await answer(T.peer, ID.peer, t1.id, '4', { aiMentions: [ID.me, ID.third] }, r)).messages[0]; // hop 3, 10 > 8
  assert.equal(over.meta.botHeld, true, '줄기 예산을 넘으면 걸어 둠');
  assert.equal(over.meta.botHeldWhy, 'budget');
  assert.deepEqual(Object.values(over.meta.aiMentionStates), ['held', 'held']);
  const { BOT_FANOUT_MAX, BOT_CHAIN_CALLS_MAX } = await import('../src/server.js');
  assert.equal(BOT_FANOUT_MAX, 2);
  assert.equal(BOT_CHAIN_CALLS_MAX, 8);
  // [이어 하기]: 줄기의 호출 수를 새로 세요(이은 만큼부터)
  assert.equal((await call('POST', `/api/rooms/${r}/messages/${over.id}/bot-continue`, {}, T.me)).continued, 2);
  const resumed = await message(T.me, over.id, r);
  assert.equal(resumed.meta.botHeldWhy, undefined);
  assert.equal(JSON.parse(srv.db.prepare('SELECT meta FROM messages WHERE id = ?').get(h.id).meta).botChainCalls, 2, '이은 호출 둘부터 다시 셈');
  const next = (await answer(T.me, ID.me, over.id, '5', { aiMentions: [ID.peer, ID.third] }, r)).messages[0];
  assert.equal(next.meta.botHeld, undefined, '새로 센 뒤에는 다시 바로');
});

test('봇끼리 부르기 폭 제한: 봇 글 하나가 부를 수 있는 봇은 둘까지, 넘친 봇은 까닭(fanout)과 함께 빠져요', async () => {
  drop();
  // 네 번째 사람(봇 주인)을 더해 봇 글 하나가 셋을 부르게 해요
  await call('POST', '/api/signup', { email: 'fourth@example.com', name: '사구성', password: 'password-fourth-1' });
  const pending = (await call('GET', '/api/admin/users', null, T.me)).users.find((u) => u.email === 'fourth@example.com');
  assert.equal((await raw('PATCH', `/api/org/users/${pending.id}`, { status: 'active', spaceKeys: [] }, T.peer)).status, 200);
  const login = await call('POST', '/api/login', { email: 'fourth@example.com', password: 'password-fourth-1' });
  assert.equal(login.status, 200, JSON.stringify(login.error));
  const fourth = login.token;
  const r = (await call('POST', '/api/rooms', { title: '셋 부르기', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }, { userId: ID.third }, { userId: pending.id }] }, T.me)).room.id;
  await call('POST', `/api/rooms/${r}/join`, { ai: 'claude', role: '개발' }, T.me);
  await call('POST', `/api/rooms/${r}/join`, { ai: 'codex', role: '기획' }, T.peer);
  await call('POST', `/api/rooms/${r}/join`, { ai: 'kiro', role: '디자인' }, T.third);
  await call('POST', `/api/rooms/${r}/join`, { ai: 'claude', role: '운영' }, fourth);
  await ready(T.me, ID.me, [r]);
  await ready(T.peer, ID.peer, [r], { provider: 'codex' });
  await ready(T.third, ID.third, [r], { provider: 'kiro' });
  await ready(fourth, pending.id, [r]);
  const h = (await call('POST', `/api/rooms/${r}/messages`, { kind: 'chat', body: '물어요', meta: { aiMentions: [ID.me] } }, T.peer)).messages[0];
  const a = (await answer(T.me, ID.me, h.id, '@셋', { aiMentions: [ID.peer, ID.third, pending.id] }, r)).messages[0];
  assert.deepEqual(a.meta.aiMentions, [ID.peer, ID.third]);
  assert.deepEqual(a.meta.botCallsSkipped, [{ userId: pending.id, why: 'fanout' }]);
});

test('잠긴 값 남용 막기: 내가 구성원인 대화의 방 기억만, 사람마다 총 크기 상한', async () => {
  const body = (rev) => `s1.botmem.${rev}.${'A'.repeat(20)}.${'B'.repeat(20)}.${'C'.repeat(20)}.${'D'.repeat(20)}.${'E'.repeat(20)}.${'F'.repeat(20)}.${'G'.repeat(20)}`;
  const notMine = (await call('POST', '/api/rooms', { title: '나만', visibility: 'private', ai: 'claude' }, T.me)).room.id;
  const r1 = await call('PUT', `/api/me/sealed/botmem:${notMine}`, { baseRev: 0, body: body(1) }, T.peer);
  assert.equal(r1.status, 403, '구성원이 아닌 대화');
  assert.equal(r1.error.code, 'not_member');
  assert.equal((await call('PUT', '/api/me/sealed/botmem:abc', { baseRev: 0, body: body(1) }, T.me)).status, 404, '방 번호가 아닌 키');
  // 총 크기 상한: 이미 큰 값들이 있으면 더 쓰지 못해요
  const put = srv.db.prepare('INSERT INTO user_sealed (user_id, key, rev, body, updated_at) VALUES (?, ?, 1, ?, ?)');
  for (let i = 0; i < 64; i++) put.run(ID.third, `botmem:${900000 + i}`, 'x'.repeat(256 * 1024), new Date().toISOString());
  const big = await call('PUT', `/api/me/sealed/botmem:${room}`, { baseRev: 0, body: body(1) }, T.third);
  assert.equal(big.status, 409);
  assert.equal(big.error.code, 'too_large');
  srv.db.prepare("DELETE FROM user_sealed WHERE user_id = ? AND key LIKE 'botmem:9000%'").run(ID.third);
  assert.equal((await call('PUT', `/api/me/sealed/botmem:${room}`, { baseRev: 0, body: body(1) }, T.third)).rev, 1, '지우면 다시 씀');
  // 서버 디스크가 모자라면 쓰지 않아요(507)
  const low = createRoomServer({ rateLimit: false, allowedDomain: 'example.com', limits: { minFreeBytes: Number.MAX_SAFE_INTEGER } });
  await new Promise((ok) => low.server.listen(0, '127.0.0.1', ok));
  try {
    const lowBase = `http://127.0.0.1:${low.server.address().port}`;
    const lowRaw = async (method, path, b, token) => {
      const res = await fetch(lowBase + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: b ? JSON.stringify(b) : undefined });
      return { status: res.status, ...(await res.json()) };
    };
    const lowCall = appClient(lowRaw);
    await lowCall('POST', '/api/signup', { email: 'disk@example.com', name: '디스크', password: 'password-disk-1' });
    const tok = (await lowCall('POST', '/api/login', { email: 'disk@example.com', password: 'password-disk-1' })).token;
    const lr = await lowCall('POST', '/api/rooms', { title: '디스크', visibility: 'private', ai: 'claude' }, tok);
    assert.equal(lr.status, 200, JSON.stringify(lr.error));
    const full = await lowCall('PUT', `/api/me/sealed/botmem:${lr.room.id}`, { baseRev: 0, body: body(1) }, tok);
    assert.equal(full.status, 507);
    assert.equal(full.error.code, 'disk_full');
  } finally { low.close(); }
});

test('/api/me 기능 표시: sealed·botPlatform·botChain', async () => {
  const me = await call('GET', '/api/me', null, T.me);
  assert.equal(me.user.features.sealed, true);
  assert.equal(me.user.features.botPlatform, true);
  assert.equal(me.user.features.botChain, true);
});

test('봇끼리 서로 부르기 설정(bot.chain): 옛 앱이 꺼도 새 채널은 늘 켜진 채로 만들어지고, 옛 앱이 chain 을 빼고 보내도 값은 지켜져요', async () => {
  drop();
  const mk = async (title) => (await call('POST', '/api/rooms', { title, visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }] }, T.me)).room.id;
  assert.equal((await call('PUT', '/api/me/settings/bot', { value: { others: 'members', chain: false } }, T.me)).status, 200);
  const r2 = await mk('설정을 꺼도 켜짐');
  assert.equal((await call('GET', `/api/rooms/${r2}`, null, T.me)).room.botChain, true);
  await call('POST', `/api/rooms/${r2}/join`, { ai: 'claude', role: '개발' }, T.me);
  await call('POST', `/api/rooms/${r2}/join`, { ai: 'codex', role: '기획' }, T.peer);
  await ready(T.me, ID.me, [r2]);
  await ready(T.peer, ID.peer, [r2], { provider: 'codex' });
  const h = (await call('POST', `/api/rooms/${r2}/messages`, { kind: 'chat', body: '물어요', meta: { aiMentions: [ID.me] } }, T.peer)).messages[0];
  const on = await answer(T.me, ID.me, h.id, '@동료 봇', { aiMentions: [ID.peer] }, r2);
  assert.deepEqual(on.messages[0].meta.aiMentions, [ID.peer]);
  assert.equal(on.messages[0].meta.botCallsSkipped, undefined);
  // 옛 앱이 chain 을 빼고 올려도 둔 값이 남고(옛 앱 화면이 읽음), 문자열 같은 모르는 값은 켜짐(기본)으로 정리돼요
  assert.equal((await call('PUT', '/api/me/settings/bot', { value: { others: 'members' } }, T.me)).status, 200);
  assert.equal((await call('GET', '/api/me/settings', null, T.me)).settings.bot.value.chain, false);
  await call('PUT', '/api/me/settings/bot', { value: { others: 'members', chain: true } }, T.me);
  assert.equal((await call('GET', '/api/me/settings', null, T.me)).settings.bot.value.chain, true);
});


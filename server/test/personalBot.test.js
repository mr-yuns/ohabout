// 사람의 봇 1단계: 별칭(겹침 409), 다른 사람이 내 봇 부르기(설정 기본값 + 대화별, 옛 gameReferee 이어받기),
// 한도 없는 호출과 사용 기록(bot_calls · /api/me/bot/usage), "○○님의 요청" 표시(meta.botRequestBy) 위조 거절, 기능 표시(R-4),
// 별칭 겹침(R-6), 게임 심판 허용을 같은 스위치로(games.js), 새 호출 표기를 아는 앱 표시(botMention).
import { gameConsent } from './support/gameConsent.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { createRoomServer } from '../src/server.js';
import { appClient, openSocket } from './support/client.js';

let srv, base, call, raw;
const T = {};
const ID = {};
let room, other;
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
  // 회사의 최초 신청자(이동료)는 앱 관리자가 승인하면 회사 관리자가 되고, 그 뒤의 사람은 회사 관리자가 승인해요
  const pending = (await call('GET', '/api/admin/users', null, T.me)).users.filter((u) => u.status === 'pending');
  const first = pending.find((u) => u.email === 'peer@example.com');
  assert.equal((await call('POST', `/api/admin/users/${first.id}`, { status: 'active', orgAdmin: true }, T.me)).status, 200);
  T.peer = (await call('POST', '/api/login', { email: 'peer@example.com', password: 'password-peer-1' })).token;
  const third = pending.find((u) => u.email === 'third@example.com');
  assert.equal((await raw('PATCH', `/api/org/users/${third.id}`, { status: 'active', spaceKeys: [] }, T.peer)).status, 200);
  T.third = (await call('POST', '/api/login', { email: 'third@example.com', password: 'password-third-1' })).token;
  for (const u of (await call('GET', '/api/users?q=', null, T.me)).users) ID[u.email.split('@')[0]] = u.id;
  room = (await call('POST', '/api/rooms', { title: '봇 시험', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }, { userId: ID.third }] }, T.me)).room.id;
  await call('POST', `/api/rooms/${room}/join`, { ai: 'claude', role: '개발' }, T.me);
  await call('POST', `/api/rooms/${room}/join`, { ai: 'codex', role: '기획' }, T.peer);
  other = (await call('POST', '/api/rooms', { title: '다른 대화', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }] }, T.me)).room.id;
  await call('POST', `/api/rooms/${other}/join`, { ai: 'claude', role: '개발' }, T.me);
  await call('POST', `/api/rooms/${other}/join`, { ai: 'codex', role: '기획' }, T.peer);
});
after(() => { for (const s of sockets) s.close(); srv.close(); });

// 이 사람의 Mac 이 대화마다 봇 호출을 받을 준비가 됐다고 알립니다(새 앱은 botMention: true 를 함께 보냄).
async function ready(token, id, rooms, { provider = 'claude', device = `dev-${id}`, botMention = true } = {}) {
  const s = await openSocket(WebSocket, base, token);
  sockets.push(s);
  for (const r of rooms) s.send(JSON.stringify({ type: 'ai_status', roomId: r, status: 'online', mentionStatus: 'online', mentionProvider: provider, mentionDevice: device, ...(botMention ? { botMention: true } : {}) }));
  for (let n = 0; n < 100; n++) {
    const snaps = await Promise.all(rooms.map((r) => call('GET', `/api/rooms/${r}`, null, token)));
    if (snaps.every((snap) => snap.members.find((m) => m.userId === id)?.aiMentionStatus === 'online')) return s;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail('봇 호출 준비 상태가 되지 않았어요');
}
const memberOf = async (token, userId, r = room) => (await call('GET', `/api/rooms/${r}`, null, token)).members.find((m) => m.userId === userId);
const callBot = (token, ownerId, body = '봇에게 물어요', r = room) => call('POST', `/api/rooms/${r}/messages`, { kind: 'chat', body, meta: { aiMentions: [ownerId] } }, token);
const setBot = (token, value) => call('PUT', '/api/me/settings/bot', { value }, token);
const setRoom = (token, value, r = room) => call('PUT', `/api/rooms/${r}/me/bot-others`, { value }, token);

test('별칭: 기본 이름은 "○○님의 봇", 정하면 구성원 줄의 botAlias 로 다른 사람에게 보이고, 빈 값이면 기본 이름으로 돌아가요', async () => {
  const first = await call('GET', '/api/me/bot', null, T.me);
  assert.deepEqual(first.bot, { alias: '', defaultName: '나주인님의 봇', name: '나주인님의 봇', platform: '' }); // platform: 봇 기본 플랫폼(2단계, 아직 고르지 않음)
  const set = await call('PUT', '/api/me/bot', { alias: '  도우미  ' }, T.me);
  assert.equal(set.status, 200, JSON.stringify(set.error));
  assert.deepEqual(set.bot, { alias: '도우미', defaultName: '나주인님의 봇', name: '도우미', platform: '' });
  assert.equal((await memberOf(T.peer, ID.me)).botAlias, '도우미');
  assert.equal((await memberOf(T.peer, ID.me, other)).botAlias, '도우미', '내가 있는 모든 대화에 같은 별칭');
  assert.equal((await memberOf(T.me, ID.peer)).botAlias, undefined, '별칭이 없으면 빠짐');
  assert.equal((await call('PUT', '/api/me/bot', { alias: '' }, T.me)).bot.name, '나주인님의 봇');
  assert.equal((await memberOf(T.peer, ID.me)).botAlias, undefined);
  assert.equal((await call('PUT', '/api/me/bot', { alias: '도우미' }, T.me)).status, 200);
  assert.equal((await call('PUT', '/api/me/bot', { alias: 'ㄱ'.repeat(21) }, T.me)).error.code, 'bad_bot_alias');
  assert.equal((await call('PUT', '/api/me/bot', { alias: 3 }, T.me)).error.code, 'bad_bot_alias');
});

test('별칭 겹침 409: 같은 대화의 사람 이름·내 이름·다른 사람의 별칭·기본 봇 이름(정규화해 견줌). 전체 멘션 낱말·"님의 봇"은 400', async () => {
  for (const alias of ['이동료', ' 이 동 료 ', '나주인', '삼구성']) {
    const r = await call('PUT', '/api/me/bot', { alias }, T.me);
    assert.equal(r.status, 409, alias);
    assert.equal(r.error.code, 'bot_alias_taken', alias);
  }
  assert.equal((await call('PUT', '/api/me/bot', { alias: 'DOUMI' }, T.peer)).status, 200);
  assert.equal((await call('PUT', '/api/me/bot', { alias: 'doumi' }, T.me)).error.code, 'bot_alias_taken', '대소문자 무시');
  // "님의 봇"은 어디에 있어도 거절: "이동료님의 봇 도우미"로 남의 봇 호출 표기를 흉내 내 호출을 가로채지 못하게(검토 재현)
  for (const alias of ['전체', 'ALL', 'Everyone', '모두', '아무개님의 봇', '삼구성님의봇', '누구님의 AI', 'a@b', '이동료님의 봇 도우미', '내꺼 이동료님의AI 봇', '이동료 님의 봇2']) assert.equal((await call('PUT', '/api/me/bot', { alias }, T.me)).error.code, 'bad_bot_alias', alias);
  await call('PUT', '/api/me/bot', { alias: '' }, T.peer);
});

test('사람의 /api/me 에는 features.personalBot(R-4)', async () => {
  assert.equal((await raw('GET', '/api/me', null, T.me)).user.features.personalBot, true);
});

test('다른 사람이 내 봇 부르기는 늘 켜짐: 설정·옛 앱의 대화 값을 꺼도 남이 부를 수 있고, 구성원 줄에 botOthersOff 를 싣지 않아요', async () => {
  await ready(T.me, ID.me, [room, other]);
  assert.equal((await callBot(T.peer, ID.me)).status, 200);
  assert.equal((await setBot(T.me, { others: 'off' })).status, 200, '옛 앱이 보낸 값은 받아 두기만');
  assert.equal((await callBot(T.peer, ID.me)).status, 200, '꺼도 부를 수 있어요');
  assert.equal((await memberOf(T.peer, ID.me)).botOthersOff, undefined);
  assert.equal((await memberOf(T.peer, ID.me)).gameRefereeOff, undefined);
  // 옛 앱의 대화별 스위치: 같은 모양으로 답하고(botOthersOff 는 늘 false) 값은 보지 않아요
  assert.deepEqual(await setRoom(T.me, 'off'), { status: 200, botOthers: 'off', botOthersOff: false });
  assert.equal((await memberOf(T.me, ID.me)).botOthers, 'off', '본인 줄에만 옛 앱이 둔 값');
  assert.equal((await memberOf(T.peer, ID.me)).botOthers, undefined);
  assert.equal((await callBot(T.peer, ID.me)).status, 200);
  assert.equal((await callBot(T.peer, ID.me, '다른 대화', other)).status, 200);
  assert.equal((await setRoom(T.me, 'all')).error.code, 'bad_bot_others');
  assert.equal((await setRoom(T.me, null)).botOthers, null);
  await setBot(T.me, { others: 'members' });
});

test('옛 gameReferee 이어받기: bot 이 없는 옛 사용자는 allow 대로, 두 키는 서버가 함께 맞춰요(settings.changed 도 둘 다)', async () => {
  // bot 설정이 아직 없는 옛 사용자(이 시험에서는 DB 에서 지워 흉내)
  srv.db.prepare("DELETE FROM user_settings WHERE user_id = ? AND key IN ('bot', 'gameReferee')").run(ID.peer);
  srv.db.prepare("INSERT INTO user_settings (user_id, key, value, updated_at) VALUES (?, 'gameReferee', ?, ?)").run(ID.peer, JSON.stringify({ allow: false, hourly: 300 }), new Date().toISOString());
  await ready(T.peer, ID.peer, [room], { provider: 'codex' });
  assert.equal((await callBot(T.me, ID.peer)).status, 200, '옛 심판 허용을 꺼 두었어도 부를 수 있어요(늘 켜짐)');
  // 옛 앱이 gameReferee 를 켜면 bot.others 도 켜져요
  const s = await openSocket(WebSocket, base, T.peer);
  sockets.push(s);
  const seen = [];
  s.on('message', (raw) => { const m = JSON.parse(raw); if (m.type === 'settings.changed') seen.push(m); });
  assert.equal((await call('PUT', '/api/me/settings/gameReferee', { value: { allow: true, hourly: 300 } }, T.peer)).status, 200);
  const all = (await call('GET', '/api/me/settings', null, T.peer)).settings;
  assert.deepEqual(all.bot.value, { others: 'members', platform: '', chain: true });
  assert.equal((await callBot(T.me, ID.peer)).status, 200);
  // 새 앱이 bot 을 끄면 옛 앱이 읽는 gameReferee.allow 도 꺼지고 시간당 값은 그대로
  assert.equal((await setBot(T.peer, { others: 'off' })).status, 200);
  assert.deepEqual((await call('GET', '/api/me/settings', null, T.peer)).settings.gameReferee.value, { allow: false, hourly: 300 });
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(seen.some((m) => m.key === 'bot') && seen.some((m) => m.key === 'gameReferee'), '두 키 모두 다른 기기에 알림');
  await setBot(T.peer, { others: 'members' });
  assert.equal((await call('GET', '/api/me/settings', null, T.peer)).settings.gameReferee.value.allow, true);
});

test('한도 없음 + 사용 기록: 남이 20번 연달아 불러도 막히지 않고, /api/me/bot/usage 에 사람·대화별로 묶여요. 내가 부른 것은 세지 않아요', async () => {
  srv.db.prepare('DELETE FROM bot_calls').run();
  for (let i = 0; i < 20; i++) assert.equal((await callBot(T.peer, ID.me, `연달아 ${i}`)).status, 200, `${i + 1}번째`);
  await callBot(T.peer, ID.me, '다른 대화에서', other);
  await callBot(T.me, ID.me, '내가 부름');
  // 90일 지난 줄은 세지 않고, 31일 지난 줄은 30일 수에 들지 않아요
  srv.db.prepare("INSERT INTO bot_calls (owner_id, caller_id, room_id, message_id, kind, at) VALUES (?, ?, ?, 1, 'call', ?)").run(ID.me, ID.peer, room, new Date(Date.now() - 31 * 864e5).toISOString());
  const usage = await call('GET', '/api/me/bot/usage', null, T.me);
  assert.equal(usage.status, 200);
  assert.equal(usage.days7, 21);
  assert.equal(usage.days30, 21);
  assert.deepEqual(usage.people, [{ userId: ID.peer, name: '이동료', n7: 21, n30: 21 }]);
  assert.deepEqual(usage.rooms.map((r) => [r.roomId, r.title, r.n30]), [[room, '봇 시험', 20], [other, '다른 대화', 1]]);
  assert.deepEqual(usage.referee, { n7: 0, n30: 0 });
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM bot_calls WHERE caller_id = owner_id').get().n, 0);
  // 사용 기록에는 내용이 없어요(누가·언제·어느 대화·어느 메시지만)
  assert.deepEqual(Object.keys(srv.db.prepare('SELECT * FROM bot_calls LIMIT 1').get()).sort(), ['at', 'caller_id', 'id', 'kind', 'message_id', 'owner_id', 'room_id']);
  // 고친 글로 다시 부르면 다시 세요
  const sent = await callBot(T.peer, ID.me, '고칠 글');
  const n = srv.db.prepare('SELECT COUNT(*) AS n FROM bot_calls').get().n;
  const edited = await call('PATCH', `/api/rooms/${room}/messages/${sent.messages[0].id}`, { body: '고친 글', aiMentions: [ID.me], expectedBodyRev: 0 }, T.peer);
  assert.equal(edited.status, 200, JSON.stringify(edited.error));
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM bot_calls').get().n, n + 1);
  // 다른 사람의 사용 기록은 볼 수 없어요(본인 것만)
  assert.equal((await call('GET', '/api/me/bot/usage', null, T.peer)).days30, 0);
});

test('"○○님의 요청" 표시: 서버가 원문 글쓴이로 붙이고, 앱이 다른 사람으로 꾸미거나 답이 아닌 글에 붙이면 거절해요(R-5)', async () => {
  const source = (await callBot(T.peer, ID.me, '요청 표시 시험')).messages[0].id;
  const claim = await call('POST', `/api/rooms/${room}/messages/${source}/ai-mention-claim`, { device: `dev-${ID.me}` }, T.me);
  assert.equal(claim.ok, true);
  const answer = (meta) => call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', asAi: true, body: '봇 답', clientId: `ai-mention-${source}-${ID.me}`, aiMentionDevice: `dev-${ID.me}`, aiMentionRevision: 0, meta: { aiMentionReplyTo: source, ...meta } }, T.me);
  assert.equal((await answer({ botRequestBy: ID.third })).error.code, 'bad_bot_request_by', '다른 사람으로 꾸밈');
  assert.equal((await answer({ botRequestBy: 'x' })).error.code, 'bad_bot_request_by');
  const ok = await answer({ botRequestBy: ID.peer });
  assert.equal(ok.status, 200, JSON.stringify(ok.error));
  assert.equal(ok.messages.at(-1).meta.botRequestBy, ID.peer);
  // 옛 앱처럼 보내지 않아도 서버가 붙여요
  const source2 = (await callBot(T.peer, ID.me, '옛 앱 답')).messages[0].id;
  await call('POST', `/api/rooms/${room}/messages/${source2}/ai-mention-claim`, { device: `dev-${ID.me}` }, T.me);
  const old = await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', asAi: true, body: '옛 앱 답', clientId: `ai-mention-${source2}-${ID.me}`, aiMentionDevice: `dev-${ID.me}`, aiMentionRevision: 0, meta: { aiMentionReplyTo: source2 } }, T.me);
  assert.equal(old.messages.at(-1).meta.botRequestBy, ID.peer);
  // 내가 부른 내 봇의 답에는 붙지 않고, 붙여 보내면 거절해요
  const mine = (await callBot(T.me, ID.me, '내 호출')).messages[0].id;
  await call('POST', `/api/rooms/${room}/messages/${mine}/ai-mention-claim`, { device: `dev-${ID.me}` }, T.me);
  const mineAnswer = (meta) => call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', asAi: true, body: '내 답', clientId: `ai-mention-${mine}-${ID.me}`, aiMentionDevice: `dev-${ID.me}`, aiMentionRevision: 0, meta: { aiMentionReplyTo: mine, ...meta } }, T.me);
  assert.equal((await mineAnswer({ botRequestBy: ID.me })).error.code, 'bad_bot_request_by');
  const plain = await mineAnswer({});
  assert.equal(plain.messages.at(-1).meta.botRequestBy, undefined);
  // 봇 호출의 답이 아닌 글(사람 글·AI 글)에는 붙일 수 없어요
  assert.equal((await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '사람 글', meta: { botRequestBy: ID.peer } }, T.me)).error.code, 'bad_bot_request_by');
  assert.equal((await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', asAi: true, body: 'AI 글', meta: { botRequestBy: ID.peer } }, T.me)).error.code, 'bad_bot_request_by');
});

test('봇 호출 표기: 준비된 기기가 모두 새 앱이면 botMention true, 옛 앱이 하나라도 있으면 false(부르는 앱이 옛 표기를 넣음)', async () => {
  assert.equal((await memberOf(T.peer, ID.me)).botMention, true);
  await ready(T.me, ID.me, [room], { device: 'old-mac', botMention: false });
  assert.equal((await memberOf(T.peer, ID.me)).botMention, false);
});

test('게임 심판: 남이 고른 내 봇도 늘 심판이 되고(스위치 없음), 시간당 한도 없이 사용 기록(referee)에 남아요', async () => {
  const wordchain = (token) => call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '', game: { type: 'wordchain', title: '끝말', config: { lives: 2 }, referee: ID.me } }, token);
  await setBot(T.me, { others: 'off' });
  const ok = await wordchain(T.peer);
  assert.equal(ok.status, 200, '옛 앱이 꺼 둔 값과 상관없이 받아요');
  // 남이 정한 심판의 판정은 사용 기록(referee)에 남아요
  const gid = ok.messages[0].id;
  await gameConsent(call, room, [T.me, T.peer, T.third], ['claude']);
  await call('POST', `/api/rooms/${room}/games/${gid}/join`, {}, T.third);
  let g = (await call('POST', `/api/rooms/${room}/games/${gid}/start`, { salt: 'a'.repeat(64) }, T.peer)).game;
  const turnToken = g.state.turn === ID.peer ? T.peer : T.third;
  g = (await call('POST', `/api/rooms/${room}/games/${gid}/move`, { turnSeq: g.turnSeq, kind: 'word', data: { word: `${g.state.letter}차` } }, turnToken)).game;
  srv.db.prepare('DELETE FROM bot_calls').run();
  assert.equal((await call('POST', `/api/rooms/${room}/games/${gid}/judge-claim`, { job: g.state.job.id, device: `dev-${ID.me}` }, T.me)).ok, true);
  assert.equal((await call('POST', `/api/rooms/${room}/games/${gid}/judge-claim`, { job: g.state.job.id, device: `dev-${ID.me}` }, T.me)).ok, true, '같은 일을 다시 맡아도 한 번');
  assert.deepEqual((await call('GET', '/api/me/bot/usage', null, T.me)).referee, { n7: 1, n30: 1 });
  await setRoom(T.me, null);
  await setBot(T.me, { others: 'members' });
});

test('계정을 지우면 별칭과 사용 기록도 지워요', async () => {
  srv.db.prepare("INSERT INTO personal_bots (user_id, alias, alias_key, updated_at) VALUES (?, '지울별칭', '지울별칭', ?)").run(ID.third, new Date().toISOString());
  srv.db.prepare("INSERT INTO bot_calls (owner_id, caller_id, room_id, message_id, kind, at) VALUES (?, ?, ?, 1, 'call', ?)").run(ID.me, ID.third, room, new Date().toISOString());
  const { eraseAccountData } = await import('../src/db.js');
  eraseAccountData(srv.db, ID.third, new Date().toISOString(), Buffer.alloc(32, 1));
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM personal_bots WHERE user_id = ?').get(ID.third).n, 0);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM bot_calls WHERE caller_id = ? OR owner_id = ?').get(ID.third, ID.third).n, 0);
});

test('봇 글의 별칭을 대화 목록 마지막 글(authorBotAlias)과 새 글 알림에 실어요(목록 미리보기도 봇 이름이 같게)', async () => {
  assert.equal((await call('PUT', '/api/me/bot', { alias: '도우미' }, T.me)).status, 200);
  const s = await openSocket(WebSocket, base, T.peer);
  sockets.push(s);
  const seen = [];
  s.on('message', (raw) => { const m = JSON.parse(raw); if (m.type === 'event' && m.event === 'message.created') seen.push(m.data); });
  const source = (await callBot(T.peer, ID.me, '목록 별칭 시험')).messages[0].id;
  await call('POST', `/api/rooms/${room}/messages/${source}/ai-mention-claim`, { device: `dev-${ID.me}` }, T.me);
  const ok = await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', asAi: true, body: '목록에 보일 답', clientId: `ai-mention-${source}-${ID.me}`, aiMentionDevice: `dev-${ID.me}`, aiMentionRevision: 0, meta: { aiMentionReplyTo: source } }, T.me);
  assert.equal(ok.status, 200, JSON.stringify(ok.error));
  const id = ok.messages.at(-1).id;
  for (let n = 0; n < 100 && !seen.some((m) => m.id === id); n++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(seen.find((m) => m.id === id)?.authorBotAlias, '도우미', '새 글 알림');
  assert.equal(seen.find((m) => m.id === source)?.authorBotAlias, undefined, '사람 글에는 없음');
  const rooms = (await call('GET', '/api/rooms', null, T.me)).rooms;
  const last = rooms.find((r) => r.id === room)?.last;
  assert.equal(last?.id, id);
  assert.equal(last.authorBotAlias, '도우미', '목록 마지막 글(앱 내용 계층의 미리보기까지)');
  // 북마크 목록이 쓰는 여러 글 읽기와 내 스레드의 원글(정함 187)
  const { messages } = await call('GET', `/api/rooms/${room}/quote-originals?ids=${id},${source}`, null, T.peer);
  assert.deepEqual(messages.map((m) => [m.id, m.authorBotAlias]), [[id, '도우미'], [source, undefined]]);
  const reply = await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '고마워요', threadId: id, clientId: 'alias-thread-1' }, T.peer);
  assert.equal(reply.status, 200, JSON.stringify(reply.error));
  const thread = (await call('GET', '/api/my-threads', null, T.peer)).threads.find((x) => x.threadId === id);
  assert.deepEqual([thread?.root.authorIsAi, thread?.root.authorBotAlias], [true, '도우미'], '[스레드] 목록');
});

test('나간 사람의 봇 별칭은 싣지 않아요(정함 187): 북마크·내 스레드·글 하나 읽기도 대화처럼 "○○님의 봇". 다시 들어오면 다시 보여요', async () => {
  await call('PUT', '/api/me/bot', { alias: '도우미' }, T.me);
  const [last] = (await call('GET', '/api/my-threads', null, T.peer)).threads.filter((x) => x.root.authorIsAi && x.root.authorId === ID.me);
  const at = last.threadId;
  const read = async () => [
    (await call('GET', `/api/rooms/${room}/messages/${at}`, null, T.peer)).message,
    (await call('GET', `/api/rooms/${room}/quote-originals?ids=${at}`, null, T.peer)).messages[0],
    (await call('GET', '/api/my-threads', null, T.peer)).threads.find((x) => x.threadId === at).root,
  ].map((m) => [m.id, m.authorIsAi, m.authorBotAlias]);
  assert.deepEqual(await read(), Array(3).fill([at, true, '도우미']));
  const row = srv.db.prepare('SELECT * FROM members WHERE room_id = ? AND user_id = ?').get(room, ID.me);
  srv.db.prepare('DELETE FROM members WHERE room_id = ? AND user_id = ?').run(room, ID.me);
  await call('PUT', '/api/me/bot', { alias: '나간 뒤 이름' }, T.me);
  assert.deepEqual(await read(), Array(3).fill([at, true, undefined]));
  srv.db.prepare(`INSERT INTO members (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`).run(...Object.values(row));
  assert.deepEqual(await read(), Array(3).fill([at, true, '나간 뒤 이름']));
  await call('PUT', '/api/me/bot', { alias: '도우미' }, T.me);
});

test('폰 알림 문구: 봇이 보낸 것이면 봇 이름에 조사("도우미가 …"), 사람은 "○○ 님이 …"(검토: "철수님의 봇님이"·사람의 답처럼 보이던 것)', async () => {
  const { PUSH_TEXT } = await import('../src/server.js');
  assert.equal(PUSH_TEXT.chat({ from: '가온' }), '가온 님이 메시지를 보냈어요');
  assert.equal(PUSH_TEXT.chat({ from: '도우미', fromBot: true }), '도우미가 메시지를 보냈어요');
  assert.equal(PUSH_TEXT.reply({ from: '철수님의 봇', fromBot: true }), '철수님의 봇이 내 메시지에 답장했어요');
  assert.equal(PUSH_TEXT.answer({ from: '도우미', fromBot: true }), '도우미가 내 질문에 답했어요');
  assert.equal(PUSH_TEXT.answer({ from: '가온' }), '내 질문에 답이 왔어요');
  for (const [kind, fn] of Object.entries(PUSH_TEXT)) {
    const text = fn({ from: '도우미', fromBot: true, name: '가온', outcome: 'approve', phase: 'soon', gameType: 'dice' });
    assert.doesNotMatch(text, /님의 AI|봇님|(^|[^A-Za-z])AI([^A-Za-z]|$)/, kind);
  }
});

test('남이 부른 내 봇의 답: 부른 사람에게 가는 답장 알림의 보낸이가 봇 이름(별칭)과 fromBot', async () => {
  assert.equal((await call('PUT', '/api/me/bot', { alias: '도우미' }, T.me)).status, 200);
  const s = await openSocket(WebSocket, base, T.peer);
  sockets.push(s);
  const got = [];
  s.on('message', (raw) => { const m = JSON.parse(raw); if (m.type === 'notify') got.push(m); });
  const source = (await callBot(T.peer, ID.me, '알림 보낸이 시험')).messages[0].id;
  await call('POST', `/api/rooms/${room}/messages/${source}/ai-mention-claim`, { device: `dev-${ID.me}` }, T.me);
  const ok = await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', asAi: true, body: '알림 시험 답', clientId: `ai-mention-${source}-${ID.me}`, aiMentionDevice: `dev-${ID.me}`, aiMentionRevision: 0, meta: { aiMentionReplyTo: source, replyTo: source } }, T.me);
  assert.equal(ok.status, 200, JSON.stringify(ok.error));
  const id = ok.messages.at(-1).id;
  for (let n = 0; n < 100 && !got.some((m) => m.messageId === id); n++) await new Promise((r) => setTimeout(r, 10));
  const reply = got.find((m) => m.messageId === id);
  assert.equal(reply?.kind, 'reply');
  assert.equal(reply.from, '도우미');
  assert.equal(reply.fromBot, true);
});

test('사용 기록 90일 정리: 새 호출이 없어도 매시 정리(purge)에서 지워요', async () => {
  const old = new Date(Date.now() - 91 * 864e5).toISOString();
  const fresh = new Date(Date.now() - 89 * 864e5).toISOString();
  const ins = srv.db.prepare('INSERT INTO bot_calls (owner_id, caller_id, room_id, message_id, kind, at) VALUES (?, ?, ?, ?, ?, ?)');
  ins.run(ID.me, ID.peer, room, 1, 'call', old);
  ins.run(ID.me, ID.peer, room, 2, 'call', fresh);
  srv.purge();
  const left = srv.db.prepare('SELECT at FROM bot_calls WHERE at IN (?, ?)').all(old, fresh).map((r) => r.at);
  assert.deepEqual(left, [fresh]);
});

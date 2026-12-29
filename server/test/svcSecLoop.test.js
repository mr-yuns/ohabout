// 서비스 봇 서버 보안 회귀 시험: 받기(svcConnect.receive). 가짜 공급자(fake)를 두 사람이 각자 이어요.
//   10  봇→봇 깊이: 부른 글이 다른 연결로 쓴 우리 서비스 봇 글이면 그 실행의 깊이 + 1(깊이 2 다음에서 끊김)
//   5   목록 밖 요청 수 제한: 공개 안내 답은 (봇, 스레드, 외부 사람)마다 24시간에 한 번 · 같은 스레드·사람은 한 줄로 합침 · 봇마다 50개 · 폰 알림 묶기
//       · 고리 한도에서 멈춘 뒤에도 같은 제한
//   8   외부 허용 목록: 번호가 있는 항목은 번호로만(이름을 바꾼 뒤 그 이름을 가로챔) · 로그인만 적은 항목은 처음 맞은 번호로 굳힘
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import WebSocket from 'ws';
import { createRoomServer } from '../src/server.js';
import { appClient, openSocket } from './support/client.js';

let srv, base, call, dir, now, pushes;
const T = {};
const ID = {};
let posts = 0;
const fake = {
  id: 'fake', label: '가짜', scope: 'user', identity: 'oauth', triggers: true, outGapMs: 0,
  reply: async () => ({ postId: `post-${++posts}` }),
  guide: async () => ({ postId: `guide-${++posts}` }),
};

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'svc-sec-loop-'));
  now = Date.now();
  pushes = [];
  const ios = { platform: 'ios', send: async (m) => { pushes.push(m); return { status: 'ok' }; }, sendBadge: async () => ({ status: 'ok' }), close() {} };
  srv = createRoomServer({
    dbPath: join(dir, 'rooms.db'), rateLimit: false, allowedDomain: 'example.com', serviceBots: true, svcConnectors: true, requestLog: 'off',
    publicUrl: 'https://ohabout.example.com', svcProviders: [fake], clock: () => now, svcTickMs: 3600e3, push: { ios, android: null }, pushDeferMs: 50, svcPushKinds: ['svc_ext_ask'], // 폰 알림 묶음을 보려고 켜요(기본은 보내지 않음)
  });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  call = appClient(raw);
  for (const [k, name] of [['me', '나주인'], ['peer', '이동료']]) await call('POST', '/api/signup', { email: `${k}@example.com`, name, password: `password-${k}-1` });
  T.me = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1' })).token;
  const pending = (await call('GET', '/api/admin/users', null, T.me)).users.find((u) => u.email === 'peer@example.com');
  await call('POST', `/api/admin/users/${pending.id}`, { status: 'active' }, T.me);
  T.peer = (await call('POST', '/api/login', { email: 'peer@example.com', password: 'password-peer-1' })).token;
  for (const u of (await call('GET', '/api/users?q=', null, T.me)).users) ID[u.email.split('@')[0]] = u.id;
  // 주인의 폰(확인 필요 알림을 받음)
  T.phone = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1', client: 'mobile', device: '폰' })).token;
  const reg = await raw('POST', '/api/me/push', { platform: 'ios', token: 'a'.repeat(64), svcBots: 1 }, T.phone);
  assert.equal(reg.status, 200, JSON.stringify(reg.error));
  for (const [k, handle, dev] of [['me', 'bot-a', 'mac-a'], ['peer', 'bot-b', 'mac-b']]) {
    const bot = (await call('POST', '/api/svc-bots', { name: `봇 ${handle}`, handle, hostDevice: dev }, T[k])).bot.id;
    const conn = srv.svcConnect.saveConnection({ scope: 'user', ownerId: ID[k], provider: 'fake', secret: { token: k } });
    assert.equal((await call('PUT', `/api/svc-bots/${bot}/connectors/fake`, { connectionId: conn }, T[k])).status, 200);
    ID[`${k}Bot`] = bot;
    ID[`${k}Conn`] = conn;
  }
});
after(async () => { await srv.close(); rmSync(dir, { recursive: true, force: true }); });

const conn = (id) => srv.svcConnect.connection(id);
const receive = (who, extra) => srv.svcConnect.receive({ provider: 'fake', connection: conn(ID[`${who}Conn`]), bot: ID[`${who}Bot`], payload: { text: 'x' }, ...extra });
/** 실행 Mac 이 받아 원본에 답하고 끝냄 → 그 답 글 번호 */
async function runAndReply(who, device) {
  const [item] = (await call('POST', '/api/svc-bots/inbox/claim', { device }, T[who])).items;
  const r = await call('POST', `/api/svc-bots/runs/${item.runId}/reply`, { body: '답' }, T[who]);
  assert.equal(r.status, 200, JSON.stringify(r.error));
  await call('POST', `/api/svc-bots/inbox/${item.id}/ack`, { device, result: 'done' }, T[who]);
  return { postId: r.postId, depth: item.depth };
}

test('10: 두 사람의 봇이 서로 부르면 깊이를 이어받아 깊이 2 다음(3)에서 끊겨요(고치기 전에는 늘 1이라 끊기지 않음)', async () => {
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.meBot}`, { extAskList: [{ provider: 'fake', id: 'bot-b-user' }] }, T.me)).status, 200);
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.peerBot}`, { extAskList: [{ provider: 'fake', id: 'bot-a-user' }] }, T.peer)).status, 200);
  const thread = 'fake:shared#1';
  // 사람이 A 를 부름(깊이 0) → A 의 답
  assert.equal(receive('me', { kind: 'event', extUser: { id: 'human' }, ref: { thread } }).result, 'queued');
  const a0 = await runAndReply('me', 'mac-a');
  assert.equal(a0.depth, 0);
  // A 의 글이 B 를 부름: 공급자는 "봇 글"이라 깊이 1 을 주지만, 서버가 A 실행의 깊이 + 1 을 이어받아요
  assert.equal(receive('peer', { kind: 'call', fromBot: true, depth: 1, extUser: { id: 'bot-a-user', bot: true }, ref: { thread, postId: a0.postId } }).result, 'queued');
  const b1 = await runAndReply('peer', 'mac-b');
  assert.equal(b1.depth, 1);
  assert.equal(receive('me', { kind: 'call', fromBot: true, depth: 1, extUser: { id: 'bot-b-user', bot: true }, ref: { thread, postId: b1.postId } }).result, 'queued');
  const a2 = await runAndReply('me', 'mac-a');
  assert.equal(a2.depth, 2);
  const cut = receive('peer', { kind: 'call', fromBot: true, depth: 1, extUser: { id: 'bot-a-user', bot: true }, ref: { thread, postId: a2.postId } });
  assert.equal(cut.result, 'depth', '깊이 3에서 끊김');
  assert.ok(srv.db.prepare("SELECT 1 FROM svc_bot_audit WHERE bot_id = ? AND action = 'loop_stop' AND detail = 'depth:3'").get(ID.peerBot));
  // 같은 연결의 우리 글은 깊이와 상관없이 own
  assert.equal(receive('me', { kind: 'call', fromBot: true, extUser: { id: 'bot-b-user', bot: true }, ref: { thread, postId: a2.postId } }).result, 'own');
});

const settle = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const askPushes = () => pushes.filter((m) => m.data?.kind === 'svc_ext_ask');
const pending = () => srv.db.prepare("SELECT * FROM svc_ext_asks WHERE bot_id = ? AND state = 'pending' ORDER BY created_at").all(ID.meBot);
const clearAsks = () => srv.db.prepare('DELETE FROM svc_ext_asks WHERE bot_id = ?').run(ID.meBot);

test('5: 같은 사람이 같은 스레드에서 되풀이해 불러도 공개 안내 답은 24시간에 한 번, 기다리는 요청은 한 줄(가장 새 요청), 폰 알림은 한 번', async () => {
  clearAsks();
  await settle();
  pushes.length = 0;
  const thread = 'fake:public#5';
  const out = [];
  for (let i = 0; i < 5; i++) out.push(receive('me', { kind: 'call', extUser: { id: 'stranger-1', login: 'stranger' }, ref: { thread, postId: `c-${i}` }, payload: { text: `요청 ${i}` } }));
  assert.ok(out.every((r) => r.result === 'asked'));
  assert.equal(out.filter((r) => r.guidance).length, 1, '안내 답은 처음 한 번');
  assert.ok(out[0].guidance);
  const rows = pending();
  assert.equal(rows.length, 1, '한 줄로 합침');
  assert.equal(JSON.parse(rows[0].ext_ref).postId, 'c-4', '가장 새 요청');
  await settle();
  assert.equal(askPushes().length, 1, '폰 알림 한 번');
  // 다른 사람은 따로(안내도 그 사람에게 한 번)
  const other = receive('me', { kind: 'call', extUser: { id: 'stranger-2' }, ref: { thread, postId: 'c-9' } });
  assert.ok(other.guidance);
  assert.equal(pending().length, 2);
  // 24시간이 지나면(기다리던 요청은 만료) 다시 한 번 안내
  now += 24 * 3600e3 + 1;
  srv.svcTick(now);
  const later = receive('me', { kind: 'call', extUser: { id: 'stranger-1', login: 'stranger' }, ref: { thread, postId: 'c-10' } });
  assert.ok(later.guidance, '24시간 뒤에는 다시 안내');
  assert.equal(receive('me', { kind: 'call', extUser: { id: 'stranger-1', login: 'stranger' }, ref: { thread, postId: 'c-11' } }).guidance, undefined);
});

test('외부 요청은 주인 Mac 최근 알림과 주인 폰 푸시에 봇마다 10분에 한 번씩 묶여요', async (t) => {
  clearAsks();
  for (let i = 0; i < 2; i++) { now += 11 * 60e3; srv.svcTick(now); } // 앞 시험의 묶음 알림을 보내고 창을 비움
  await settle();
  pushes.length = 0;
  const [owner, peer, phone] = await Promise.all(['me', 'peer', 'phone'].map((who) => openSocket(WebSocket, base, T[who])));
  t.after(() => { for (const ws of [owner, peer, phone]) ws.close(); });
  const notices = (ws) => ws.events.filter((e) => e.type === 'notify' && e.kind === 'svc_ext_ask');
  for (let i = 0; i < 6; i++) receive('me', { kind: 'call', extUser: { id: `burst-${i}` }, ref: { thread: `fake:burst#${i}` } });
  receive('me', { kind: 'call', extUser: { id: 'burst-0' }, ref: { thread: 'fake:burst#0' } });
  await settle();
  assert.equal(askPushes().length, 1, '첫 요청만 바로');
  assert.equal(owner.events.filter((e) => e.type === 'svc.extAsk').length, 7, '합친 요청도 목록은 갱신');
  assert.equal(notices(owner).length, 1, '합친 요청은 새 최근 알림으로 세지 않음');
  assert.equal(notices(owner)[0].botId, ID.meBot);
  assert.equal(notices(owner)[0].reason, 'unknown');
  assert.equal(notices(owner)[0].sealedPayload, undefined);
  now += 5 * 60e3; srv.svcTick(now); await settle();
  assert.equal(askPushes().length, 1, '10분 안에는 더 보내지 않음');
  assert.equal(notices(owner).length, 1);
  now += 6 * 60e3; srv.svcTick(now); await settle();
  const sent = askPushes();
  assert.equal(sent.length, 2, '창이 지나면 묶어 한 번');
  assert.equal(sent[1].data.botId, ID.meBot);
  assert.match(sent[1].body, /확인할 요청이 5개 더 왔어요/);
  assert.deepEqual(notices(owner).map((n) => [n.reason, n.count]), [['unknown', undefined], ['batch', 5]]);

  receive('me', { kind: 'call', extUser: { id: 'queued-in-window' }, ref: { thread: 'fake:gap#1' } });
  now += 11 * 60e3;
  receive('me', { kind: 'call', extUser: { id: 'just-after-window' }, ref: { thread: 'fake:gap#2' } });
  srv.svcTick(now);
  await settle();
  assert.equal(askPushes().length, 3, '정리 전에 온 다음 요청은 기존 묶음과 함께 알림');
  assert.match(askPushes()[2].body, /확인할 요청이 2개 더 왔어요/);
  assert.deepEqual(notices(owner).map((n) => [n.reason, n.count]), [['unknown', undefined], ['batch', 5], ['batch', 2]]);
  assert.deepEqual(notices(peer), [], '다른 계정은 받지 않음');
  assert.deepEqual(notices(phone), [], '폰은 푸시로 받음');
});

test('5: 봇마다 기다리는 요청은 50개까지(넘으면 받지 않고 안내 답도 없음, 감사 기록 cap)', async () => {
  clearAsks();
  for (let i = 0; i < 50; i++) assert.equal(receive('me', { kind: 'call', extUser: { id: `many-${i}` }, ref: { thread: `fake:many#${i}` } }).result, 'asked');
  const over = receive('me', { kind: 'call', extUser: { id: 'many-50' }, ref: { thread: 'fake:many#50' } });
  assert.equal(over.result, 'asked');
  assert.equal(over.guidance, undefined);
  assert.equal(pending().length, 50);
  assert.ok(srv.db.prepare("SELECT 1 FROM svc_bot_audit WHERE bot_id = ? AND action = 'ext_ask' AND detail = 'unknown:cap'").get(ID.meBot));
  // 이미 있는 줄에 합치는 것은 상한과 상관없이 돼요
  assert.equal(receive('me', { kind: 'call', extUser: { id: 'many-3' }, ref: { thread: 'fake:many#3', postId: 'newer' } }).result, 'asked');
  assert.equal(JSON.parse(pending().find((a) => JSON.parse(a.ext_user).id === 'many-3').ext_ref).postId, 'newer');
  clearAsks();
});

test('fix-review 12: 한 사람은 스레드를 바꿔 가며 기다리는 요청을 5개까지만 둬요(봇 상한 50을 혼자 채워 남의 요청을 막지 못하게)', async () => {
  clearAsks();
  for (let i = 0; i < 5; i++) assert.equal(receive('me', { kind: 'call', extUser: { id: 'flood' }, ref: { thread: `fake:flood#${i}` } }).result, 'asked');
  const over = receive('me', { kind: 'call', extUser: { id: 'flood' }, ref: { thread: 'fake:flood#5' } });
  assert.equal(over.result, 'asked');
  assert.equal(over.guidance, undefined, '넘은 것은 안내 답도 없음');
  for (let i = 6; i < 60; i++) receive('me', { kind: 'call', extUser: { id: 'flood' }, ref: { thread: `fake:flood#${i}` } });
  assert.equal(pending().length, 5, '고치기 전: 한 사람이 50개를 다 채움');
  assert.ok(srv.db.prepare("SELECT 1 FROM svc_bot_audit WHERE bot_id = ? AND action = 'ext_ask' AND detail = 'unknown:requester_cap'").get(ID.meBot));
  // 다른 사람의 요청은 그대로 받아요
  assert.equal(receive('me', { kind: 'call', extUser: { id: 'someone-else' }, ref: { thread: 'fake:other#1' } }).result, 'asked');
  assert.equal(pending().length, 6);
  // 같은 스레드에 합치는 것은 상한과 상관없이 돼요
  assert.equal(receive('me', { kind: 'call', extUser: { id: 'flood' }, ref: { thread: 'fake:flood#2', postId: 'newer' } }).result, 'asked');
  assert.equal(pending().length, 6);
  clearAsks();
});

test('5: 고리 한도에서 멈춘 뒤에도 같은 스레드·같은 사람의 요청은 한 줄로 합쳐요', async () => {
  clearAsks();
  now += 25 * 3600e3;
  srv.svcTick(now);
  const thread = 'fake:loop#1';
  for (let i = 0; i < 3; i++) assert.equal(receive('me', { kind: 'event', extUser: { id: 'ci' }, ref: { thread } }).result, 'queued');
  for (let i = 0; i < 4; i++) assert.equal(receive('me', { kind: 'event', extUser: { id: 'ci' }, ref: { thread, postId: `l-${i}` } }).result, 'loop');
  const loops = pending().filter((a) => a.reason === 'loop');
  assert.equal(loops.length, 1);
  assert.equal(JSON.parse(loops[0].ext_ref).postId, 'l-3');
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM svc_bot_audit WHERE bot_id = ? AND action = 'loop_stop' AND detail = 'thread_10m'").get(ID.meBot).n, 1, '감사 기록도 한 줄');
});

test('8: 외부 허용 목록은 번호가 있으면 번호로만 견주고, 로그인만 적은 항목은 처음 맞은 사람의 번호로 굳혀요', async () => {
  clearAsks();
  const set = (list) => call('PATCH', `/api/svc-bots/${ID.meBot}`, { extAskList: list }, T.me);
  assert.equal((await set([{ provider: 'fake', id: 'gh-1', login: 'octocat' }, { provider: 'fake', login: 'hubot' }])).status, 200);
  const who = (id, login, n) => receive('me', { kind: 'call', extUser: { id, login }, ref: { thread: `fake:allow#${n}` } }).result;
  assert.equal(who('gh-2', 'octocat', 1), 'asked', '고치기 전: 이름만 같아도 통과(이름을 넘겨받은 남)');
  assert.equal(who('gh-1', 'renamed', 2), 'queued', '번호가 같으면 이름이 바뀌어도');
  assert.equal(who('gh-9', 'Hubot', 3), 'queued', '로그인만 적은 항목은 처음 맞은 사람');
  const list = (await call('GET', `/api/svc-bots/${ID.meBot}`, null, T.me)).bot.extAskList;
  assert.deepEqual(list.find((e) => e.login === 'hubot'), { provider: 'fake', login: 'hubot', id: 'gh-9' }, '번호로 굳힘');
  assert.equal(who('gh-10', 'hubot', 4), 'asked', '굳힌 뒤에는 그 이름을 가진 다른 사람이 아님');
  assert.ok(srv.db.prepare("SELECT 1 FROM svc_bot_audit WHERE bot_id = ? AND action = 'ext_allow' AND detail = 'pinned'").get(ID.meBot));
  // 이벤트 규칙의 "부를 수 있는 사람만" 거르기(canAsk)도 같은 규칙
  assert.equal(srv.svcConnect.canAsk(srv.svcBots?.s$?.bot.get(ID.meBot) || srv.db.prepare('SELECT * FROM svc_bots WHERE id = ?').get(ID.meBot), 'fake', { id: 'gh-2', login: 'octocat' }), false);
  await call('PATCH', `/api/svc-bots/${ID.meBot}`, { extAskList: [] }, T.me);
  srv.db.prepare('DELETE FROM svc_bot_inbox WHERE bot_id = ?').run(ID.meBot);
  clearAsks();
});

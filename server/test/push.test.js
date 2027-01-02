// 폰 알림(docs/mobile-design.md 6절): 기기 등록·해제와 지우는 때, 알림 설정, 알림 종류별 발송과 거르기(알림 끈 채널·방해 금지·보고 있는 채널·
// Mac 을 쓰는 중이면 미루기), 내용에 대화 본문이 없음, 쓸 수 없는 토큰 지우기와 다시 시도, 키가 없으면 꺼짐,
// 그리고 실제 발송부(APNs HTTP/2·FCM HTTP v1)를 가짜 Apple·Google 서버에 붙여 본 것.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import http2 from 'node:http2';
import net from 'node:net';
import crypto, { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { appClient, PROTO } from './support/client.js';
import { createRoomServer, configFromEnv } from '../src/server.js';
import { createApns, createFcm, createPushSenders, pushConfigFromEnv } from '../src/push.js';
import { heldTimers } from './support/heldTimers.mjs';
import { until } from './support/until.mjs';

const IOS = (c) => c.repeat(64); // APNs 기기 토큰(16진수 64자)
const ANDROID = (c) => `fcm_${c.repeat(40)}:APA91b`; // FCM 기기 토큰 모양
const SERVER = fileURLToPath(new URL('../src/server.js', import.meta.url));

// 가짜 발송부: 보낸 것을 모으고, plan 에 넣어 둔 결과를 차례로 돌려줍니다(없으면 ok).
// 배지만 바꾸는 알림(sendBadge)은 iOS 에만 있고 badges 에 따로 모읍니다(실제 FCM 발송부에는 없음).
function fakePush() {
  const sent = [];
  const badges = [];
  const plan = { ios: [], android: [], badge: [] };
  const mk = (platform) => ({ platform, send: async (m) => { sent.push({ platform, ...m }); return { status: plan[platform].shift() || 'ok', reason: 'test' }; }, close() {} });
  const ios = { ...mk('ios'), sendBadge: async (m) => { badges.push({ at: Date.now(), ...m }); return { status: plan.badge.shift() || 'ok', reason: 'test' }; } };
  return { sent, badges, plan, senders: { ios, android: mk('android') } };
}
async function setup(names, serverOptions = {}) {
  const srv = createRoomServer({ rateLimit: false, pushRetryMs: [20, 20, 20], pushDeferMs: 250, ...serverOptions });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  const call = appClient(raw);
  const P = {};
  let admin = null;
  let company = null;
  for (const [key, name] of names) {
    const profile = { email: `${key}@example.com`, name, password: 'password-test-1' };
    const made = await call('POST', '/api/signup', profile);
    if (admin) {
      const approved = company
        ? await raw('PATCH', `/api/org/users/${made.user.id}`, { status: 'active' }, company)
        : await call('POST', `/api/admin/users/${made.user.id}`, { status: 'active' }, admin);
      assert.equal(approved.status, 200, approved.error?.message);
    }
    const out = await call('POST', '/api/login', profile);
    assert.equal(out.status, 200, out.error?.message);
    P[key] = { id: out.user.id, token: out.token };
    if (admin) company ||= out.token;
    admin ||= out.token;
  }
  await call.syncAll();
  // 폰으로 로그인하고 알림 기기를 등록합니다. 알림 등록·설정은 잠글 내용이 없는 요청이라 앱의 내용 계층(시험용 사본)을 거치지 않고 그대로 보냅니다.
  const phone = async (key, platform = 'ios', token = platform === 'ios' ? IOS('a') : ANDROID('a')) => {
    const t = (await call('POST', '/api/login', { email: `${key}@example.com`, password: 'password-test-1', client: 'mobile', device: '폰' })).token;
    if (platform) assert.equal((await raw('POST', '/api/me/push', { platform, token }, t)).status, 200);
    return t;
  };
  const prefs = (token, b) => raw('PATCH', '/api/me/push-prefs', b, token);
  return { srv, db: srv.db, base, call, raw, P, phone, prefs, stop: () => srv.close() };
}
function socket(base, token, hello = {}) {
  return new Promise((resolve, reject) => {
    const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
    s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: PROTO, ...hello })));
    s.on('message', (raw) => { if (JSON.parse(raw).type === 'hello') setTimeout(() => resolve(s), 20); });
    s.on('error', reject);
  });
}
const settle = (ms = 120) => new Promise((r) => setTimeout(r, ms));
const keyOf = (token) => `sha256:${createHash('sha256').update(token).digest('hex')}`;
const pushRows = (db) => db.prepare('SELECT * FROM push_devices ORDER BY id').all();
const post = (t, room, token, body, extra = {}) => t.call('POST', `/api/rooms/${room}/messages`, { body, ...extra }, token);
async function room(t, owner, members, title = '주문 개선') {
  const id = (await t.call('POST', '/api/rooms', { title, visibility: 'private', ai: 'none', invite: members.map((k) => ({ userId: t.P[k].id })) }, t.P[owner].token)).room.id;
  await t.call.syncAll();
  return id;
}

test('차단한 작성자의 공동 채널 메시지는 받되 알림은 받지 않고 차단 해제 뒤 다시 받는다', async () => {
  const f = fakePush();
  const t = await setup([['a', '가온'], ['b', '나래'], ['c', '다온']], { push: f.senders });
  let ws;
  try {
    const { P } = t;
    const roomId = await room(t, 'a', ['b', 'c']);
    await t.phone('b', 'ios', IOS('b'));
    await t.phone('c', 'ios', IOS('c'));
    ws = await socket(t.base, P.b.token);
    const events = [];
    ws.on('message', (body) => events.push(JSON.parse(body)));
    const block = '/api/me/blocks/' + P.a.id;
    assert.equal((await t.raw('PUT', block, undefined, P.b.token)).status, 200);
    const posted = (await post(t, roomId, P.a.token, '@나래 님 @다온 님, 공동 채널의 시험 글', { mentions: [P.b.id, P.c.id] })).messages[0];
    await until(() => events.some((m) => m.event === 'message.created' && m.data.id === posted.id));
    await until(() => f.sent.some((m) => m.token === IOS('c') && m.data.messageId === posted.id));
    assert.equal(events.find((m) => m.event === 'message.created' && m.data.id === posted.id).data.blockedByViewer, true);
    assert.ok(!events.some((m) => m.type === 'notify' && m.messageId === posted.id));
    assert.ok(!f.sent.some((m) => m.token === IOS('b') && m.data.messageId === posted.id));
    assert.equal((await t.raw('DELETE', block, undefined, P.b.token)).status, 200);
    const next = (await post(t, roomId, P.a.token, '@나래 님, 차단 해제 뒤 시험 글', { mentions: [P.b.id] })).messages[0];
    await until(() => f.sent.some((m) => m.token === IOS('b') && m.data.messageId === next.id));
  } finally {
    ws?.terminate();
    await t.stop();
  }
});

test('기기 등록·해제: 폰 세션에만, 세션 토큰은 SHA-256 으로만 두고, 로그아웃·해제·기기 끝내기·계정 중지·세션 만료 때 함께 지움', async () => {
  const f = fakePush();
  const t = await setup([['a', '가온'], ['b', '나래']], { push: f.senders });
  try {
    const { call, P, db } = t;
    // Mac 세션·틀린 값은 거절
    assert.equal((await t.raw('POST', '/api/me/push', { platform: 'ios', token: IOS('a') }, P.b.token)).error.code, 'not_mobile');
    const phone = await t.phone('b', null);
    assert.equal((await t.raw('POST', '/api/me/push', { platform: 'windows', token: IOS('a') }, phone)).error.code, 'bad_platform');
    assert.equal((await t.raw('POST', '/api/me/push', { platform: 'ios', token: 'xyz' }, phone)).error.code, 'bad_push_token');
    assert.equal((await t.raw('POST', '/api/me/push', { platform: 'android', token: 'short' }, phone)).error.code, 'bad_push_token');
    // 등록: 그 세션에 하나. session_key 는 세션 토큰의 SHA-256(원문 없음)
    const out = await t.raw('POST', '/api/me/push', { platform: 'ios', token: IOS('a') }, phone);
    assert.deepEqual(out.push, { ios: true, android: true });
    let rows = pushRows(db);
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0].user_id, rows[0].platform, rows[0].token, rows[0].session_key], [P.b.id, 'ios', IOS('a'), keyOf(phone)]);
    assert.ok(!JSON.stringify(db.prepare('SELECT * FROM push_devices').all()).includes(phone), '세션 토큰 원문이 없음');
    assert.equal((await call('GET', '/api/me/devices', null, phone)).devices.find((d) => d.current).push, 'ios');
    // 같은 값으로 다시 등록해도 하나, 토큰이 바뀌면 바꿈
    await t.raw('POST', '/api/me/push', { platform: 'ios', token: IOS('a') }, phone);
    await t.raw('POST', '/api/me/push', { platform: 'ios', token: IOS('b') }, phone);
    rows = pushRows(db);
    assert.deepEqual(rows.map((r) => r.token), [IOS('b')]);
    // 같은 토큰을 다른 세션(같은 폰의 새 로그인)이 등록하면 옮겨 감
    const again = await t.phone('b', 'ios', IOS('b'));
    rows = pushRows(db);
    assert.deepEqual(rows.map((r) => r.session_key), [keyOf(again)]);
    // 해제
    assert.equal((await call('DELETE', '/api/me/push', null, again)).status, 200);
    assert.equal(pushRows(db).length, 0);
    // 로그아웃
    await t.raw('POST', '/api/me/push', { platform: 'ios', token: IOS('c') }, again);
    await call('POST', '/api/logout', null, again);
    assert.equal(pushRows(db).length, 0);
    // 기기 끝내기
    const p2 = await t.phone('b', 'android', ANDROID('d'));
    const id = (await call('GET', '/api/me/devices', null, P.b.token)).devices.find((d) => d.client === 'mobile').id;
    await call('DELETE', `/api/me/devices/${id}`, null, P.b.token);
    assert.equal(pushRows(db).length, 0);
    assert.equal((await call('GET', '/api/me', null, p2)).status, 401);
    // 세션 만료: 만료된 세션의 기기로는 보내지 않고, 정리 때 지움
    const p3 = await t.phone('b', 'ios', IOS('e'));
    db.prepare('UPDATE sessions SET expires_at = ? WHERE token = ?').run(new Date(Date.now() - 1000).toISOString(), keyOf(p3));
    const dm = (await call('POST', '/api/dm', { userId: P.b.id }, P.a.token)).room.id;
    await call.syncAll();
    f.sent.length = 0;
    await post(t, dm, P.a.token, '만료된 폰에는 안 감');
    await settle();
    assert.equal(f.sent.length, 0);
    t.srv.purge();
    assert.equal(pushRows(db).length, 0);
    // 계정 중지
    await t.phone('b', 'ios', IOS('f'));
    assert.equal(pushRows(db).length, 1);
    await call('POST', `/api/admin/users/${P.b.id}`, { status: 'disabled' }, P.a.token);
    assert.equal(pushRows(db).length, 0);
  } finally { await t.stop(); }
});

test('알림 설정: 기본값, 고치기, 틀린 값 거절', async () => {
  const t = await setup([['a', '가온']]);
  try {
    const { call, P } = t;
    const OFF = { mode: 'off', start: '09:00', end: '18:00' };
    assert.deepEqual((await call('GET', '/api/me/push-prefs', null, P.a.token)).prefs, { enabled: true, scope: 'important', quiet: null, dnd: false, hours: OFF, tz: 'Asia/Seoul', deferToMac: true, agentDone: true, agentNeedsYou: true, svcBots: true });
    // 옛 폰의 방해 금지 시간(quiet)은 매일 알림 받는 시간(그 밖의 구간)으로 저장하고, 돌려줄 때 quiet 도 다시 만들어요
    const out = await t.prefs(P.a.token, { scope: 'all', quiet: { from: '22:00', to: '08:00' }, tz: 'Europe/Berlin', deferToMac: false, agentDone: false });
    assert.deepEqual(out.prefs, { enabled: true, scope: 'all', quiet: { from: '22:00', to: '08:00' }, dnd: false, hours: { mode: 'daily', start: '08:00', end: '22:00' }, tz: 'Europe/Berlin', deferToMac: false, agentDone: false, agentNeedsYou: true, svcBots: true });
    assert.deepEqual((await call('GET', '/api/me/push-prefs', null, P.a.token)).prefs.quiet, { from: '22:00', to: '08:00' });
    assert.equal((await t.prefs(P.a.token, { quiet: null })).prefs.quiet, null);
    assert.deepEqual((await call('GET', '/api/me/push-prefs', null, P.a.token)).prefs.hours, { mode: 'off', start: '08:00', end: '22:00' }, '끄면 항상 받음, 시각은 남겨 둠');
    // 새 폰: 방해 금지(바로 켜고 끄기)와 알림 받는 시간(Mac 과 같은 항상·평일만·매일)
    const weekdays = (await t.prefs(P.a.token, { hours: { mode: 'weekdays', start: '09:30', end: '18:00' } })).prefs;
    // 평일만은 옛 폰이 요일을 나타낼 수 없어 같은 시각의 방해 금지 시간으로 보여요(항상 받음보다 실제에 가까움)
    assert.deepEqual([weekdays.hours, weekdays.quiet, weekdays.dnd], [{ mode: 'weekdays', start: '09:30', end: '18:00' }, { from: '18:00', to: '09:30' }, false]);
    // 옛 폰이 quiet 만 바꿔 보내면 평일만은 그대로 두고 시각만 바꿔요
    const oldPhone = (await t.prefs(P.a.token, { quiet: { from: '20:00', to: '08:00' } })).prefs;
    assert.deepEqual([oldPhone.hours, oldPhone.quiet], [{ mode: 'weekdays', start: '08:00', end: '20:00' }, { from: '20:00', to: '08:00' }]);
    // 방해 금지를 켜면 옛 폰에는 하루 종일 막는 방해 금지 시간으로 보여요
    const dnd = (await t.prefs(P.a.token, { dnd: true })).prefs;
    assert.deepEqual([dnd.dnd, dnd.quiet, dnd.hours], [true, { from: '00:00', to: '23:59' }, { mode: 'weekdays', start: '08:00', end: '20:00' }]);
    assert.deepEqual((await call('GET', '/api/me/push-prefs', null, P.a.token)).prefs.quiet, { from: '00:00', to: '23:59' });
    // 옛 폰이 읽어 간 그 구간을 그대로 다시 보내도 알림 받는 시간은 그대로
    assert.deepEqual((await t.prefs(P.a.token, { quiet: { from: '00:00', to: '23:59' }, scope: 'all' })).prefs.hours, { mode: 'weekdays', start: '08:00', end: '20:00' });
    assert.deepEqual((await t.prefs(P.a.token, { hours: { mode: 'daily', start: '07:00', end: '07:00' } })).prefs.quiet, { from: '00:00', to: '23:59' }, '방해 금지 중에는 하루 종일 막음');
    assert.equal((await t.prefs(P.a.token, { dnd: false })).prefs.quiet, null, '방해 금지를 끄면 하루 종일 받음');
    const row = JSON.parse(t.srv.db.prepare('SELECT push FROM user_prefs WHERE user_id = ?').get(P.a.id).push);
    assert.equal('quiet' in row, false, 'quiet 는 저장하지 않음');
    for (const [b, code] of [[{ scope: 'some' }, 'bad_setting'], [{ enabled: 'yes' }, 'bad_setting'], [{ deferToMac: 1 }, 'bad_setting'], [{ dnd: 'on' }, 'bad_setting'], [{ agentNeedsYou: 'off' }, 'bad_setting'], [{ quiet: { from: '22:00', to: '22:00' } }, 'bad_quiet'],
      [{ quiet: { from: '24:00', to: '08:00' } }, 'bad_quiet'], [{ quiet: '22:00-08:00' }, 'bad_quiet'], [{ tz: 'Mars/Olympus' }, 'bad_tz'],
      [{ hours: { mode: 'night', start: '09:00', end: '18:00' } }, 'bad_hours'], [{ hours: { mode: 'daily', start: '9:00', end: '18:00' } }, 'bad_hours'], [{ hours: 'daily' }, 'bad_hours']]) {
      assert.equal((await t.prefs(P.a.token, b)).error.code, code, JSON.stringify(b));
    }
    assert.equal((await call('GET', '/api/me/push-prefs', null, P.a.token)).prefs.scope, 'all', '거절한 요청은 아무것도 바꾸지 않음');
  } finally { await t.stop(); }
});

test('알림 종류별 발송: 다이렉트 메시지·멘션·질문·초대는 기본(중요한 것만)에서도, 채널의 일반 메시지는 모든 새 메시지에서만. 내용에 본문 없음', async () => {
  const f = fakePush();
  const t = await setup([['a', '가온'], ['b', '나래'], ['c', '다온']], { push: f.senders });
  try {
    const { call, P } = t;
    await t.phone('b', 'ios');
    await t.phone('c', 'android');
    // 초대: 채널을 만들며 넣으면 초대 알림
    const r = await room(t, 'a', ['b', 'c'], '결제 개선');
    await until(() => f.sent.filter((s) => s.data.kind === 'invited').length === 2);
    const inv = f.sent.find((s) => s.platform === 'ios' && s.data.kind === 'invited');
    assert.deepEqual([inv.title, inv.body, inv.data.roomId], ['결제 개선', '가온 님이 채널에 초대했어요', r]);
    f.sent.length = 0;
    // 채널의 일반 메시지: 중요한 것만(기본)이면 안 감
    const SECRET = ['환불 정책 초안 비밀', '@다온 님 확인 부탁 비밀', '이번 주 배포 질문 비밀', '1:1 비밀 이야기'];
    await post(t, r, P.a.token, SECRET[0]);
    await settle();
    assert.deepEqual(f.sent, []);
    // 모든 새 메시지로 바꾸면 감(제목 = 채널 이름, 본문 = 종류 문구, 데이터 = 채널·메시지·종류, 배지 = 안 읽은 수)
    await t.prefs(await t.phone('b', null), { scope: 'all' });
    const m1 = (await post(t, r, P.a.token, SECRET[0])).messages[0];
    await until(() => f.sent.length === 1);
    const current = pushRows(t.db).find((entry) => entry.user_id === P.b.id);
    const sid = t.db.prepare('SELECT sid FROM sessions WHERE token = ?').get(current.session_key).sid;
    assert.match(sid, /^[0-9a-f]{24}$/);
    assert.match(f.sent[0].id, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    assert.deepEqual(f.sent[0], { platform: 'ios', id: f.sent[0].id, token: IOS('a'), title: '결제 개선', body: '가온 님이 메시지를 보냈어요', hiddenBody: '새 알림이 있어요.', badge: 2,
      data: { kind: 'chat', roomId: r, messageId: m1.id, recipientId: P.b.id, notificationSession: sid }, threadId: `room-${r}` });
    f.sent.length = 0;
    // 멘션: 중요한 알림이라 다온(기본 범위)에게도 감. 멘션받은 사람에게는 chat 을 따로 보내지 않음
    const m2 = (await post(t, r, P.a.token, SECRET[1], { mentions: [P.c.id] })).messages[0];
    await until(() => f.sent.length === 2);
    assert.deepEqual(f.sent.filter((s) => s.platform === 'android').map((s) => [s.data.kind, s.body, s.data.messageId]), [['mention', '가온 님이 나를 멘션했어요', m2.id]]);
    assert.deepEqual(f.sent.filter((s) => s.platform === 'ios').map((s) => s.data.kind), ['chat']);
    f.sent.length = 0;
    // 질문
    await post(t, r, P.a.token, SECRET[2], { kind: 'question', targetUserId: P.c.id });
    await until(() => f.sent.some((s) => s.platform === 'android'));
    await settle(60);
    assert.deepEqual(f.sent.filter((s) => s.platform === 'android').map((s) => [s.data.kind, s.body]), [['question', '가온 님이 질문했어요']]);
    f.sent.length = 0;
    // 다이렉트 메시지: 중요한 것만이어도 감. 제목은 보낸 사람
    const dm = (await call('POST', '/api/dm', { userId: P.c.id }, P.a.token)).room.id;
    await call.syncAll();
    await post(t, dm, P.a.token, SECRET[3]);
    await until(() => f.sent.length === 1);
    assert.deepEqual([f.sent[0].platform, f.sent[0].title, f.sent[0].body, f.sent[0].data.kind], ['android', '가온', '가온 님이 메시지를 보냈어요', 'chat']);
    // 서버는 본문을 모르므로 어느 알림에도 대화 내용이 없음(잠긴 본문도 없음)
    const all = JSON.stringify(f.sent);
    for (const s of SECRET) assert.ok(!all.includes(s));
    assert.ok(!/v1\.[A-Za-z0-9_-]{16}\./.test(all));
    // 내가 쓴 메시지는 나에게 알리지 않음
    f.sent.length = 0;
    await post(t, dm, P.c.token, '답장');
    await settle();
    assert.deepEqual(f.sent, []);
  } finally { await t.stop(); }
});

test('거르기: 알림 끈 채널(중요한 알림만), 알림 끔, 방해 금지 시간, 폰이 앞에서 그 채널을 보는 중', async () => {
  const f = fakePush();
  const t = await setup([['a', '가온'], ['b', '나래']], { push: f.senders });
  try {
    const { call, P } = t;
    const phone = await t.phone('b', 'ios');
    await t.prefs(phone, { scope: 'all' });
    const r = await room(t, 'a', ['b']);
    const other = await room(t, 'a', ['b'], '다른 채널');
    await settle();
    f.sent.length = 0;
    const sendAndCount = async (body, extra) => { const before = f.sent.length; await post(t, r, P.a.token, body, extra); await settle(); return f.sent.slice(before).map((s) => s.data.kind); };
    // 알림 끈 채널: 일반 메시지는 안 가고 멘션은 감
    await call('PATCH', `/api/rooms/${r}/prefs`, { muted: true }, P.b.token);
    assert.deepEqual(await sendAndCount('조용히'), []);
    assert.deepEqual(await sendAndCount('@나래 님', { mentions: [P.b.id] }), ['mention']);
    // 내 메시지에 달린 답글(own)은 알림 끈 채널에서도 감
    const root = (await post(t, r, P.b.token, '내 원글')).messages[0];
    await settle();
    const before = f.sent.length;
    await sendAndCount('답글 내용', { threadId: root.id });
    assert.deepEqual(f.sent.slice(before).map((s) => [s.data.kind, s.body, s.data.threadId]), [['thread', '가온 님이 답글을 남겼어요', root.id]]);
    await call('PATCH', `/api/rooms/${r}/prefs`, { muted: false }, P.b.token);
    // 알림 끔
    await t.prefs(phone, { enabled: false });
    assert.deepEqual(await sendAndCount('끔'), []);
    await t.prefs(phone, { enabled: true });
    // 방해 금지 시간: 지금을 감싸는 시간이면 안 감(UTC 기준으로 앞뒤 1시간), 지금이 밖이면 감
    const hm = (ms) => new Date(ms).toISOString().slice(11, 16);
    await t.prefs(phone, { tz: 'UTC', quiet: { from: hm(Date.now() - 3600e3), to: hm(Date.now() + 3600e3) } });
    assert.deepEqual(await sendAndCount('방해 금지'), []);
    await t.prefs(phone, { quiet: { from: hm(Date.now() + 3600e3), to: hm(Date.now() + 7200e3) } });
    assert.deepEqual(await sendAndCount('방해 금지 밖'), ['chat']);
    await t.prefs(phone, { quiet: null });
    // 방해 금지: 켜 두는 동안 안 감. 알림 받는 시간(매일): 지금이 그 시간 밖이면 안 가고 안이면 감
    await t.prefs(phone, { dnd: true });
    assert.deepEqual(await sendAndCount('방해 금지 켬'), []);
    await t.prefs(phone, { dnd: false });
    await t.prefs(phone, { hours: { mode: 'daily', start: hm(Date.now() + 3600e3), end: hm(Date.now() + 7200e3) } });
    assert.deepEqual(await sendAndCount('알림 받는 시간 밖'), []);
    await t.prefs(phone, { hours: { mode: 'daily', start: hm(Date.now() - 3600e3), end: hm(Date.now() + 3600e3) } });
    assert.deepEqual(await sendAndCount('알림 받는 시간 안'), ['chat']);
    await t.prefs(phone, { hours: { mode: 'off', start: '09:00', end: '18:00' } });
    // 폰이 앞에서 그 채널을 보고 있으면 안 감. 다른 채널을 보거나 뒤로 가면 감
    const ws = await socket(t.base, phone, { client: 'mobile' });
    ws.send(JSON.stringify({ type: 'view', roomId: r }));
    await settle(40);
    assert.deepEqual(await sendAndCount('보는 중'), []);
    ws.send(JSON.stringify({ type: 'view', roomId: other }));
    await settle(40);
    assert.deepEqual(await sendAndCount('다른 채널을 보는 중'), ['chat']);
    ws.send(JSON.stringify({ type: 'view', roomId: r }));
    await settle(40);
    ws.send(JSON.stringify({ type: 'view', roomId: null, background: true }));
    await settle(40);
    assert.deepEqual(await sendAndCount('뒤로 감'), ['chat']);
    // Mac 이 그 채널을 보고 있어도 폰 알림은 거르지 않음(Mac 활동은 아래의 미루기로 다룸)
    const mac = await socket(t.base, P.b.token);
    mac.send(JSON.stringify({ type: 'view', roomId: r }));
    await settle(40);
    assert.deepEqual(await sendAndCount('Mac 이 보는 중'), ['chat']);
    mac.close();
    ws.close();
  } finally { await t.stop(); }
});

test('채널과 관계없는 알림(가입 신청): 제목은 Oh! About, 본문은 종류 문구', async () => {
  const f = fakePush();
  const t = await setup([['a', '가온']], { push: f.senders });
  try {
    await t.phone('a', 'android');
    f.sent.length = 0;
    await t.call('POST', '/api/signup', { email: 'new@example.com', name: '새사람', password: 'password-test-1' });
    await until(() => f.sent.length >= 1);
    const n = f.sent[0];
    assert.equal(n.title, 'Oh! About');
    assert.ok(['pending', 'org_pending'].includes(n.data.kind), n.data.kind);
    assert.ok(['새사람 님이 가입을 신청했어요', '회사 가입 신청이 왔어요'].includes(n.body), n.body);
    assert.equal(n.data.roomId, undefined);
  } finally { await t.stop(); }
});

test('Mac 을 쓰는 중이면 2분(시험은 250ms) 미루고, 그사이 읽으면 보내지 않음. 설정으로 끄면 바로 보냄', async (one) => {
  const f = fakePush();
  const defers = heldTimers(one, 250);
  const t = await setup([['a', '가온'], ['b', '나래']], { push: f.senders });
  try {
    const { call, P } = t;
    const phone = await t.phone('b', 'ios');
    const dm = (await call('POST', '/api/dm', { userId: P.b.id }, P.a.token)).room.id;
    await call.syncAll();
    const mac = await socket(t.base, P.b.token);
    mac.send(JSON.stringify({ type: 'active' }));
    await settle(40);
    f.sent.length = 0;
    // 읽지 않으면 미룬 뒤에 감
    await post(t, dm, P.a.token, '미뤄짐');
    await until(() => defers.size === 1, '미룸');
    await settle(40);
    assert.equal(f.sent.length, 0, '바로 가지 않음');
    defers.fire();
    await until(() => f.sent.length === 1);
    // 그사이 Mac 에서 읽으면 가지 않음
    mac.send(JSON.stringify({ type: 'active' }));
    await settle(40);
    f.sent.length = 0;
    const m = (await post(t, dm, P.a.token, '읽음')).messages[0];
    await until(() => defers.size === 1, '미룸');
    await call('POST', `/api/rooms/${dm}/read`, { lastId: m.id }, P.b.token);
    defers.fire();
    await settle(60);
    assert.equal(f.sent.length, 0);
    // 설정으로 끄면 Mac 을 쓰는 중이어도 바로 감
    await t.prefs(phone, { deferToMac: false });
    mac.send(JSON.stringify({ type: 'active' }));
    await settle(40);
    await post(t, dm, P.a.token, '바로');
    await until(() => f.sent.length === 1);
    // 폰이 보낸 active 는 미루지 않음
    await t.prefs(phone, { deferToMac: true });
    mac.close();
    await settle(40);
    const ps = await socket(t.base, phone, { client: 'mobile' });
    ps.send(JSON.stringify({ type: 'active' }));
    await settle(40);
    f.sent.length = 0;
    await post(t, dm, P.a.token, '폰 활동');
    await until(() => f.sent.length === 1);
    ps.close();
  } finally { await t.stop(); }
});

test('미룬 단계 담당자 지목 알림은 그사이 거절·취소·다른 사람 지목·단계 넘김으로 끝났으면 보내지 않음', async (one) => {
  const f = fakePush();
  const defers = heldTimers(one, 250);
  const t = await setup([['a', '가온'], ['b', '나래'], ['c', '다온']], { push: f.senders });
  let mac;
  try {
    const { call, P } = t;
    await t.phone('b', 'ios');
    mac = await socket(t.base, P.b.token);
    const make = async () => {
      const { room } = await call('POST', '/api/rooms', { title: '지목', kind: 'feature', role: 'Lead', stages: [{ label: 'Check', roles: ['Lead'] }, { label: 'Next' }],
        invite: ['b', 'c'].map((k) => ({ userId: P[k].id, role: k })) }, P.a.token);
      await call.syncAll();
      return room;
    };
    const revision = (room) => room.stages.find((s) => s.id === room.stage)?.assignment?.revision ?? 0;
    const assign = async (room, key, action, targetId) => {
      const out = await t.raw('POST', `/api/rooms/${room.id}/stage/assignment`, { action, targetId, revision: revision(room), stageId: room.stage, stageSeq: room.stageSeq }, P[key].token);
      assert.equal(out.status, 200, out.error?.message);
      return out.room;
    };
    const passed = () => { while (defers.size) defers.fire(); }; // 미룬 것이 모두(초대·단계를 넘긴 알림도) 돌아옴
    const nominated = (room) => f.sent.filter((m) => m.data.kind === 'stage_nominated' && m.data.roomId === room.id);
    // 지목한 채 두면 미룬 뒤에 감
    const kept = await make();
    mac.send(JSON.stringify({ type: 'active' }));
    await settle(40);
    await assign(kept, 'a', 'nominate', P.b.id);
    await until(() => defers.size === 1, '미룸');
    await settle(40);
    assert.equal(nominated(kept).length, 0, '바로 가지 않음');
    defers.fire();
    await until(() => nominated(kept).length === 1);
    // 그사이 거절함 · 지목한 사람이 취소함 · 다른 사람을 지목함
    for (const end of [(r) => assign(r, 'b', 'cancel'), (r) => assign(r, 'a', 'cancel'), (r) => assign(r, 'a', 'nominate', P.c.id)]) {
      const room = await make();
      mac.send(JSON.stringify({ type: 'active' }));
      await settle(40);
      passed();
      const asked = await assign(room, 'a', 'nominate', P.b.id);
      await until(() => defers.size === 1, '미룸');
      await end(asked);
      passed();
      await settle(60);
      assert.equal(nominated(room).length, 0);
    }
    // 단계를 넘기며 같은 사람을 다음 단계에 또 지목함: 앞 단계의 지목 알림은 가지 않고 새 단계의 것만 감
    const moved = await make();
    mac.send(JSON.stringify({ type: 'active' }));
    await settle(40);
    await assign(moved, 'a', 'nominate', P.b.id);
    const next = await t.raw('POST', `/api/rooms/${moved.id}/stage/advance`, { from: moved.stage, next: { targetId: P.b.id } }, P.a.token);
    assert.equal(next.status, 200, next.error?.message);
    await until(() => { passed(); return nominated(moved).length; }, '새 단계의 것');
    await settle(60);
    passed();
    await settle(60);
    assert.deepEqual(nominated(moved).map((m) => m.body.includes('Next')), [true]);
  } finally {
    mac?.terminate();
    await t.stop();
  }
});

test('앱 아이콘 배지: GET /api/me/badge 는 알림의 배지와 같은 수, 읽으면 iPhone 에만 배지 수만 보냄(모아서 간격마다 마지막 값 하나, 같은 수면 안 보냄)', async (one) => {
  const f = fakePush();
  const GAP = 600e3;
  const gaps = heldTimers(one, (_fn, ms) => ms > GAP / 2 && ms <= GAP); // 앞 배지를 보낸 뒤 남은 간격
  const t = await setup([['a', '가온'], ['b', '나래']], { push: f.senders, badgeGapMs: GAP });
  const afterGap = async () => { await until(() => gaps.size === 1, '간격을 기다림'); gaps.fire(); };
  try {
    const { call, P } = t;
    assert.equal((await t.raw('GET', '/api/me/badge')).status, 401);
    const iphone = await t.phone('b', 'ios', IOS('a'));
    await t.phone('b', 'android', ANDROID('a'));
    const dm = (await call('POST', '/api/dm', { userId: P.b.id }, P.a.token)).room.id;
    await call.syncAll();
    assert.deepEqual(await t.raw('GET', '/api/me/badge', null, iphone), { status: 200, n: 0 });
    const m1 = (await post(t, dm, P.a.token, '하나')).messages[0];
    await until(() => f.sent.filter((s) => s.platform === 'ios').length === 1);
    const m2 = (await post(t, dm, P.a.token, '둘')).messages[0];
    await until(() => f.sent.filter((s) => s.platform === 'ios').length === 2);
    assert.deepEqual(f.sent.filter((s) => s.platform === 'ios').map((s) => s.badge), [1, 2]);
    assert.equal((await t.raw('GET', '/api/me/badge', null, iphone)).n, 2);
    assert.equal((await call('GET', '/api/me/badge', null, P.b.token)).n, 2, 'Mac 세션으로도 같은 수');
    assert.deepEqual(f.badges, [], '읽기 전에는 배지만 보내지 않음');
    // 하나 읽음: 바로 1 을 보냄. iPhone 기기에만(Android 는 없음), 문구 없이 토큰과 수만
    await call('POST', `/api/rooms/${dm}/read`, { lastId: m1.id }, P.b.token);
    await until(() => f.badges.length === 1);
    assert.deepEqual(f.badges.map(({ token, badge }) => ({ token, badge })), [{ token: IOS('a'), badge: 1 }]);
    assert.equal((await t.raw('GET', '/api/me/badge', null, iphone)).n, 1);
    // 잇따라 읽음: 간격 안에서는 모았다가 마지막 값(0) 하나만
    await call('POST', `/api/rooms/${dm}/read`, { lastId: m2.id }, P.b.token);
    await call('POST', `/api/rooms/${dm}/read`, { lastId: m2.id }, P.b.token);
    await until(() => gaps.size === 1, '간격을 기다림');
    await settle(40);
    assert.deepEqual([f.badges.length, gaps.size], [1, 1], '간격 안에서는 보내지 않고 하나만 기다림');
    gaps.fire();
    await until(() => f.badges.length === 2);
    assert.equal(f.badges[1].badge, 0);
    // 수가 그대로면 보내지 않음
    await call('POST', `/api/rooms/${dm}/read`, { lastId: m2.id }, P.b.token);
    await settle(40);
    while (gaps.size) gaps.fire();
    await settle(60);
    assert.equal(f.badges.length, 2);
    // 기기가 없는 사람(가온)이 읽어도 보내지 않음
    const back = (await post(t, dm, P.b.token, '답')).messages[0];
    await call('POST', `/api/rooms/${dm}/read`, { lastId: back.id }, P.a.token);
    await settle(60);
    while (gaps.size) gaps.fire();
    await settle(60);
    assert.equal(f.badges.length, 2);
    // 새 알림이 배지 1 을 실어 간 뒤 "모두 읽음"이면 다시 0 을 보냄(알림에 실은 수도 기억함)
    await post(t, dm, P.a.token, '셋');
    await until(() => f.sent.filter((s) => s.platform === 'ios').length === 3);
    assert.equal(f.sent.filter((s) => s.platform === 'ios').at(-1).badge, 1);
    await call('POST', `/api/rooms/${dm}/read`, { all: true }, P.b.token);
    await afterGap();
    await until(() => f.badges.length === 3);
    assert.equal(f.badges[2].badge, 0);
    // 1:1 대화 지우기: 안 읽은 글이 배지에서 빠짐
    await post(t, dm, P.a.token, '넷');
    await until(() => f.sent.filter((s) => s.platform === 'ios').length === 4);
    await call('POST', `/api/rooms/${dm}/clear`, {}, P.b.token);
    await afterGap();
    await until(() => f.badges.length === 4);
    assert.equal(f.badges[3].badge, 0);
    // 쓸 수 없는 토큰이라고 하면 지움
    await post(t, dm, P.a.token, '다섯');
    await until(() => f.sent.filter((s) => s.platform === 'ios').length === 5);
    f.plan.badge.push('gone');
    await call('POST', `/api/rooms/${dm}/read`, { all: true }, P.b.token);
    await afterGap();
    await until(() => f.badges.length === 5);
    await until(() => !pushRows(t.db).some((r) => r.token === IOS('a')));
    assert.deepEqual(pushRows(t.db).map((r) => r.platform), ['android']);
  } finally { await t.stop(); }
});

test('발송 결과: 쓸 수 없는 토큰은 지우고, 다시 보낼 만한 실패는 정해진 횟수만큼 다시 시도', async () => {
  const f = fakePush();
  const t = await setup([['a', '가온'], ['b', '나래']], { push: f.senders });
  try {
    const { call, P, db } = t;
    await t.phone('b', 'ios');
    const dm = (await call('POST', '/api/dm', { userId: P.b.id }, P.a.token)).room.id;
    await call.syncAll();
    f.sent.length = 0;
    // 두 번 실패 뒤 성공: 세 번 보냄, 토큰은 그대로
    f.plan.ios.push('retry', 'retry');
    await post(t, dm, P.a.token, '다시 시도');
    await until(() => f.sent.length === 3);
    await settle(80);
    assert.equal(f.sent.length, 3);
    assert.equal(pushRows(db).length, 1);
    // 계속 실패: 처음 + 다시 시도 3번에서 멈춤
    f.sent.length = 0;
    f.plan.ios.push('retry', 'retry', 'retry', 'retry', 'retry');
    await post(t, dm, P.a.token, '계속 실패');
    await until(() => f.sent.length === 4);
    await settle(150);
    assert.equal(f.sent.length, 4);
    f.plan.ios.length = 0;
    // 다시 보내도 안 될 실패(fail)는 한 번만
    f.sent.length = 0;
    f.plan.ios.push('fail');
    await post(t, dm, P.a.token, '실패');
    await settle(150);
    assert.equal(f.sent.length, 1);
    assert.equal(pushRows(db).length, 1);
    // 더는 쓸 수 없는 토큰: 지움
    f.sent.length = 0;
    f.plan.ios.push('gone');
    await post(t, dm, P.a.token, '없는 기기');
    await until(() => pushRows(db).length === 0);
    assert.equal(f.sent.length, 1);
    await post(t, dm, P.a.token, '이제 안 감');
    await settle();
    assert.equal(f.sent.length, 1);
  } finally { await t.stop(); }
});

test('키가 없으면 폰 알림은 꺼진 채 동작: health 의 push 가 false, 등록은 받고 아무것도 보내지 않음', async () => {
  const t = await setup([['a', '가온'], ['b', '나래']]);
  try {
    const { call, P } = t;
    const health = await (await fetch(`${t.base}/api/health`)).json();
    assert.deepEqual(health.push, { ios: false, android: false });
    const phone = await t.phone('b', null);
    const out = await t.raw('POST', '/api/me/push', { platform: 'ios', token: IOS('a') }, phone);
    assert.deepEqual([out.status, out.push], [200, { ios: false, android: false }]);
    const dm = (await call('POST', '/api/dm', { userId: P.b.id }, P.a.token)).room.id;
    await call.syncAll();
    assert.equal((await post(t, dm, P.a.token, '알림 없이')).status, 200);
  } finally { await t.stop(); }
  // 한쪽만 있으면 그쪽만 켜짐
  const f = fakePush();
  const one = createRoomServer({ rateLimit: false, push: { ios: f.senders.ios, android: null } });
  await new Promise((r) => one.server.listen(0, '127.0.0.1', r));
  try {
    assert.deepEqual((await (await fetch(`http://127.0.0.1:${one.server.address().port}/api/health`)).json()).push, { ios: true, android: false });
  } finally { await one.close(); }
});

// 시험용 키 파일들
function keyFiles() {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-push-'));
  const ec = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const p8 = join(dir, 'AuthKey_ABCDE12345.p8');
  writeFileSync(p8, ec.privateKey.export({ type: 'pkcs8', format: 'pem' }));
  const sa = join(dir, 'fcm.json');
  writeFileSync(sa, JSON.stringify({ type: 'service_account', project_id: 'ohabout-test', client_email: 'push@ohabout-test.iam.gserviceaccount.com', private_key: rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }), token_uri: 'https://oauth2.googleapis.com/token' }));
  const rsaPem = join(dir, 'rsa.pem');
  writeFileSync(rsaPem, rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }));
  return { dir, p8, sa, rsaPem, ec, rsa };
}

test('발송부 설정: 환경 변수 읽기, 빠지거나 틀린 값은 설정 오류, 키 파일 확인(내용은 오류에 남기지 않음), --check', () => {
  const k = keyFiles();
  assert.deepEqual(pushConfigFromEnv({}), { apns: null, fcm: null });
  assert.deepEqual(createPushSenders(pushConfigFromEnv({})), { ios: null, android: null });
  const env = { APNS_KEY_FILE: k.p8, APNS_KEY_ID: 'ABCDE12345', APNS_TEAM_ID: 'TEAM123456', FCM_SERVICE_ACCOUNT_FILE: k.sa };
  assert.deepEqual(pushConfigFromEnv(env), { apns: { keyFile: k.p8, keyId: 'ABCDE12345', teamId: 'TEAM123456', topic: 'com.ohabout.mobile', env: 'production' }, fcm: { serviceAccountFile: k.sa } });
  assert.equal(pushConfigFromEnv({ ...env, APNS_ENV: 'development' }).apns.env, 'development');
  for (const name of ['APNS_TOPIC', 'APNS_OHABOUT_ENV']) assert.throws(() => pushConfigFromEnv({ ...env, [name]: 'x' }), new RegExp(`${name} 는 더 쓰지 않아요`));
  assert.deepEqual(configFromEnv(env).options.push, pushConfigFromEnv(env));
  const senders = createPushSenders(pushConfigFromEnv(env));
  assert.deepEqual([senders.ios.platform, senders.android.platform], ['ios', 'android']);
  senders.ios.close();
  assert.throws(() => pushConfigFromEnv({ APNS_KEY_FILE: k.p8 }), /APNS_KEY_ID, APNS_TEAM_ID/);
  assert.throws(() => pushConfigFromEnv({ ...env, APNS_KEY_ID: 'short' }), /APNS_KEY_ID/);
  assert.throws(() => pushConfigFromEnv({ ...env, APNS_ENV: 'staging' }), /APNS_ENV/);
  assert.throws(() => pushConfigFromEnv({ APNS_TOPIC: 'com.example.app' }), /APNS_TOPIC/);
  assert.throws(() => createPushSenders(pushConfigFromEnv({ ...env, APNS_KEY_FILE: join(k.dir, 'none.p8') })), /파일이 없어요/);
  assert.throws(() => createPushSenders(pushConfigFromEnv({ ...env, APNS_KEY_FILE: k.rsaPem })), /\.p8\(EC\)/);
  assert.throws(() => createPushSenders(pushConfigFromEnv({ ...env, FCM_SERVICE_ACCOUNT_FILE: k.p8 })), (e) => /JSON 형식/.test(e.message) && !e.message.includes('PRIVATE KEY'));
  // --check: 키가 없으면 꺼짐으로, 있으면 켜짐으로, 읽을 수 없으면 설정 오류로 멈춤
  const check = (extra) => spawnSync(process.execPath, ['--no-warnings', SERVER, '--check'], { encoding: 'utf8', env: { PATH: process.env.PATH, ...extra } });
  let r = check({});
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /폰 알림: iOS 꺼짐 · Android 꺼짐/);
  r = check(env);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /폰 알림: iOS 켜짐 · Android 켜짐/);
  r = check({ ...env, APNS_KEY_FILE: join(k.dir, 'none.p8') });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /설정 오류: iOS 알림 키\(APNS_KEY_FILE\)를 읽을 수 없어요/);
  chmodSync(k.sa, 0o000);
  r = check({ FCM_SERVICE_ACCOUNT_FILE: k.sa });
  chmodSync(k.sa, 0o600);
  if (process.getuid?.() !== 0) assert.match(r.stderr, /읽을 권한이 없어요/);
  r = check({ APP_ORIGINS: 'capacitor://localhost/x' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /APP_ORIGINS/);
});

test('APNs 발송부: HTTP/2 로 /3/device/<토큰>, ES256 JWT(키 ID·팀 ID, 50분마다 새로), 410·BadDeviceToken 은 지울 토큰, 5xx·만료된 인증은 다시 시도', async () => {
  const { ec } = keyFiles();
  const got = [];
  const reply = new Map([[IOS('b'), [410, { reason: 'Unregistered' }]], [IOS('c'), [400, { reason: 'BadDeviceToken' }]], [IOS('d'), [503, { reason: 'ServiceUnavailable' }]], [IOS('e'), [403, { reason: 'ExpiredProviderToken' }]], [IOS('f'), [400, { reason: 'PayloadTooLarge' }]]]);
  const fake = http2.createServer();
  fake.on('stream', (stream, headers) => {
    let body = '';
    stream.setEncoding('utf8');
    stream.on('data', (c) => { body += c; });
    stream.on('end', () => {
      got.push({ headers, body: JSON.parse(body) });
      const [status, out] = reply.get(headers[':path'].split('/').pop()) || [200, null];
      stream.respond({ ':status': status, 'content-type': 'application/json' });
      stream.end(out ? JSON.stringify(out) : '');
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  let clock = Date.parse('2026-11-22T00:00:00Z');
  const apns = createApns({ keyId: 'ABCDE12345', teamId: 'TEAM123456', key: ec.privateKey.export({ type: 'pkcs8', format: 'pem' }), origin: `http://127.0.0.1:${fake.address().port}`, clock: () => clock });
  try {
    const msg = { title: '결제 개선', body: '가온님이 질문했어요', badge: 3, data: { kind: 'question', roomId: 7, messageId: 42 }, threadId: 'room-7' };
    assert.deepEqual(await apns.send({ token: IOS('a'), ...msg }), { status: 'ok' });
    const [first] = got;
    assert.equal(first.headers[':method'], 'POST');
    assert.equal(first.headers[':path'], `/3/device/${IOS('a')}`);
    assert.deepEqual([first.headers['apns-topic'], first.headers['apns-push-type'], first.headers['apns-priority']], ['com.ohabout.mobile', 'alert', '10']);
    assert.equal('apns-collapse-id' in first.headers, false);
    assert.deepEqual(first.body, { kind: 'question', roomId: 7, messageId: 42, aps: { alert: { title: '결제 개선', body: '가온님이 질문했어요' }, sound: 'default', badge: 3, 'thread-id': 'room-7' } });
    // JWT: 머리(ES256, kid) · 내용(iss = 팀 ID, iat) · Apple 이 공개 키로 확인할 수 있는 서명
    const jwt = first.headers.authorization.replace(/^bearer /, '');
    const [h, c, sig] = jwt.split('.');
    assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { alg: 'ES256', kid: 'ABCDE12345' });
    assert.deepEqual(JSON.parse(Buffer.from(c, 'base64url')), { iss: 'TEAM123456', iat: clock / 1000 });
    assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${c}`), { key: ec.publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
    // 50분 안에는 같은 토큰, 지나면 새로
    clock += 49 * 60e3;
    await apns.send({ token: IOS('a'), ...msg });
    assert.equal(got[1].headers.authorization, first.headers.authorization);
    clock += 2 * 60e3;
    await apns.send({ token: IOS('a'), ...msg });
    assert.notEqual(got[2].headers.authorization, first.headers.authorization);
    assert.equal(JSON.parse(Buffer.from(got[2].headers.authorization.split('.')[1], 'base64url')).iat, clock / 1000);
    // 결과 나누기
    assert.deepEqual(await apns.send({ token: IOS('b'), ...msg }), { status: 'gone', reason: 'Unregistered' });
    assert.deepEqual(await apns.send({ token: IOS('c'), ...msg }), { status: 'gone', reason: 'BadDeviceToken' });
    assert.deepEqual(await apns.send({ token: IOS('d'), ...msg }), { status: 'retry', reason: 'ServiceUnavailable' });
    assert.deepEqual(await apns.send({ token: IOS('f'), ...msg }), { status: 'fail', reason: 'PayloadTooLarge' });
    const before = got.length;
    assert.deepEqual(await apns.send({ token: IOS('e'), ...msg }), { status: 'retry', reason: 'ExpiredProviderToken' });
    await apns.send({ token: IOS('a'), ...msg });
    assert.notEqual(got[before + 1].headers.authorization, got[before].headers.authorization, '만료라고 하면 다음에 새 인증 토큰');
    const notificationSession = 'a'.repeat(24);
    await apns.send({ token: IOS('a'), ...msg, data: { ...msg.data, recipientId: 2, notificationSession } });
    assert.equal(got.at(-1).body.notificationSession, notificationSession);
    assert.equal(got.at(-1).body.aps['mutable-content'], 1, '일반 발송도 수신 세션을 확장에서 확인합니다');
    assert.deepEqual(got.at(-1).body.aps.alert, { title: 'Oh! About', body: '새 알림이 있어요.' });
    assert.deepEqual(got.at(-1).body.ohaboutAlert, { title: msg.title, body: msg.body });
    // 모양이 틀린 토큰은 보내지 않고 지울 토큰으로
    assert.deepEqual(await apns.send({ token: 'not-hex', ...msg }), { status: 'gone', reason: 'BadDeviceToken' });
    // 배지만 바꾸는 알림: 문구·소리 없이 aps.badge 만, push-type alert, 우선순위 5. 결과는 send 와 같게 나눔
    assert.deepEqual(await apns.sendBadge({ token: IOS('a'), badge: 0 }), { status: 'ok' });
    const badgeOnly = got.at(-1);
    assert.equal(badgeOnly.headers[':path'], `/3/device/${IOS('a')}`);
    assert.deepEqual([badgeOnly.headers['apns-topic'], badgeOnly.headers['apns-push-type'], badgeOnly.headers['apns-priority']], ['com.ohabout.mobile', 'alert', '5']);
    assert.deepEqual(badgeOnly.body, { aps: { badge: 0 } });
    assert.deepEqual(await apns.sendBadge({ token: IOS('b'), badge: 2 }), { status: 'gone', reason: 'Unregistered' });
    assert.deepEqual(await apns.sendBadge({ token: 'not-hex', badge: 2 }), { status: 'gone', reason: 'BadDeviceToken' });
    assert.deepEqual(await apns.sendBadge({ token: IOS('a'), badge: -1 }), { status: 'fail', reason: 'BadBadge' });
    await apns.send({ token: IOS('a'), ...msg, collapseId: 'svc-ask-7' });
    assert.equal(got.at(-1).headers['apns-collapse-id'], 'svc-ask-7', '같은 번호의 알림은 iPhone 이 앞의 것을 바꿔요');
    await apns.send({ token: IOS('a'), ...msg, preview: true });
    assert.equal(got.at(-1).body.aps['mutable-content'], 1);
    assert.deepEqual(got.at(-1).body.aps.alert, { title: 'Oh! About', body: '새 알림이 있어요.' });
    assert.equal(got.at(-1).body.ohaboutAlert, undefined);
    assert.equal(got[0].body.aps['mutable-content'], undefined, '옛 기기는 그대로');
  } finally { apns.close(); await new Promise((r) => fake.close(r)); }
  // 서버에 닿지 못하면 다시 시도
  const down = createApns({ keyId: 'ABCDE12345', teamId: 'TEAM123456', key: ec.privateKey.export({ type: 'pkcs8', format: 'pem' }), origin: 'http://127.0.0.1:1' });
  assert.deepEqual(await down.send({ token: IOS('a'), title: 't', body: 'b', badge: 0, data: {} }), { status: 'retry', reason: 'network' });
  down.close();
});

// 가짜 Apple 서버: 받은 요청을 got 에 적고(n: 몇 번째 연결인지), plan 에 넣어 둔 방법으로 차례로 답하거나 끊어요(없으면 200).
const AP = http2.constants;
const answer = (st, status, body = '') => { st.respond({ ':status': status }, { endStream: !body }); if (body) st.end(body); };
const CUTS = {
  none() {}, // 답하지 않음
  fin: ({ sock }) => sock.destroy(),
  reset: ({ sock }) => sock.resetAndDestroy(),
  goaway: ({ st, sock }) => { st.session.goaway(AP.NGHTTP2_NO_ERROR, st.id, Buffer.from('{"reason":"Shutdown"}')); setTimeout(() => sock.destroy(), 10); },
  goawayError: ({ st, sock }) => { st.session.goaway(AP.NGHTTP2_ENHANCE_YOUR_CALM, st.id); setTimeout(() => sock.destroy(), 10); },
  goawayAnswer: ({ st }) => { st.session.goaway(AP.NGHTTP2_NO_ERROR, st.id); setTimeout(() => answer(st, 200), 10); },
  session: ({ st }) => st.session.destroy(),
  refused: ({ st }) => st.close(AP.NGHTTP2_REFUSED_STREAM),
  stream: ({ st }) => st.close(AP.NGHTTP2_INTERNAL_ERROR),
  cancel: ({ st }) => st.close(AP.NGHTTP2_CANCEL),
  empty: ({ st }) => st.close(AP.NGHTTP2_NO_ERROR),
  okThenReset: ({ st, sock }) => { st.respond({ ':status': 200 }); setTimeout(() => sock.resetAndDestroy(), 10); },
  badThenFin: ({ st, sock }) => { st.respond({ ':status': 400 }); st.write('{"reason":"BadDev'); setTimeout(() => sock.destroy(), 10); },
  badWithoutWhy: ({ st }) => answer(st, 400),
};
// first: 한꺼번에 받는 수. grow 면 첫 200 뒤에 1000 으로 늘려요(진짜 Apple 이 토큰 방식의 새 연결에 하는 것). most(): 한꺼번에 받고 있던 가장 큰 수
// timeoutMs: 답이 없을 때를 보는 시험만 짧게 정해요. 나머지는 넉넉히 두어, 컴퓨터가 바빠 늦은 답을 시간 초과로 세지 않아요
async function fakeApple(t, { first = 0, grow = true, ...options } = {}) {
  const [got, plan] = [[], []];
  const server = http2.createServer(first ? { settings: { maxConcurrentStreams: first } } : {});
  let [conns, open, most] = [0, 0, 0];
  server.on('sessionError', () => {});
  const wires = new Map(); // 상대 포트 → 진짜 소켓(session.socket 으로는 끊을 수 없음)
  server.on('connection', (sock) => { conns += 1; sock.n = conns; wires.set(sock.remotePort, sock); sock.on('error', () => {}); });
  server.on('stream', (st, headers) => {
    const { session } = st;
    const sock = wires.get(session.socket.remotePort);
    most = Math.max(most, ++open);
    st.on('close', () => { open -= 1; if (first && grow && !sock.grown && st.sentHeaders?.[':status'] === 200 && !session.destroyed) { sock.grown = true; session.settings({ maxConcurrentStreams: 1000 }); } });
    let body = '';
    st.on('error', () => {});
    st.setEncoding('utf8');
    st.on('data', (c) => { body += c; });
    st.on('end', () => {
      got.push({ n: sock.n, token: headers[':path'].split('/').pop(), id: headers['apns-id'], collapse: headers['apns-collapse-id'], body: JSON.parse(body) });
      const how = plan.shift();
      if (typeof how === 'function') how({ st, sock }); else if (how) CUTS[how]({ st, sock }); else answer(st, 200);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { ec } = keyFiles();
  const apns = createApns({ keyId: 'ABCDE12345', teamId: 'TEAM123456', key: ec.privateKey.export({ type: 'pkcs8', format: 'pem' }), origin: `http://127.0.0.1:${server.address().port}`, timeoutMs: 10e3, ...options });
  t.after(() => { apns.close(); server.close(); });
  return { got, plan, apns, most: () => most };
}

test('APNs 연결이 끊김: 답을 받지 못한 알림은 다시 보낼 것으로, 머리만 받은 성공은 받은 것으로 봐요. 다음 알림은 새 연결로', async (t) => {
  const CLOSED = { status: 'retry', reason: 'closed' };
  const table = {
    fin: CLOSED, reset: CLOSED, goaway: CLOSED, goawayError: CLOSED, session: CLOSED, refused: CLOSED, stream: CLOSED, cancel: CLOSED, empty: CLOSED, badThenFin: CLOSED,
    none: { status: 'retry', reason: 'timeout' },
    goawayAnswer: { status: 'ok' }, okThenReset: { status: 'ok' }, badWithoutWhy: { status: 'fail', reason: '400' },
  };
  for (const [how, want] of Object.entries(table)) await t.test(how, async (one) => {
    const f = await fakeApple(one, how === 'none' ? { timeoutMs: 600 } : {});
    const msg = { token: IOS('a'), title: 't', body: 'b', badge: 1, id: '123e4567-e89b-12d3-a456-4266554400a0' };
    assert.deepEqual(await f.apns.send(msg), { status: 'ok' });
    f.plan.push(how);
    assert.deepEqual(await f.apns.send(msg), want);
    assert.deepEqual(await f.apns.send(msg), { status: 'ok' });
    assert.deepEqual(f.got.map((g) => g.n), how === 'badWithoutWhy' ? [1, 1, 1] : [1, 1, 2], '끊긴 연결은 다시 쓰지 않음');
    for (const g of f.got) assert.deepEqual([g.id, g.collapse], [msg.id, msg.id], '다시 보내도 같은 번호라 iPhone 이 하나로 합쳐요');
    f.plan.push(how);
    assert.deepEqual(await f.apns.sendBadge({ token: IOS('a'), badge: 2 }), want, '배지만 보내는 것도 같음');
    assert.deepEqual([f.got.at(-1).id, f.got.at(-1).collapse], [undefined, undefined]);
  });
  await t.test('바꿀 번호가 따로 있으면 그대로', async (one) => {
    const f = await fakeApple(one);
    await f.apns.send({ token: IOS('a'), title: 't', body: 'b', id: '123e4567-e89b-12d3-a456-4266554400a0', collapseId: 'svc-ask-7' });
    assert.equal(f.got[0].collapse, 'svc-ask-7');
  });
  // 이어진 적이 없으면 나간 적도 없어요: 거절, TLS 가 아닌 답, TLS 를 끝내지 않음
  for (const [name, onSocket, want] of [['TLS 가 아님', (sock) => sock.end('hello\n'), 'network'], ['바로 끊음', (sock) => sock.destroy(), 'network'], ['TLS 가 끝나지 않음', () => {}, 'timeout']]) await t.test(name, async (one) => {
    const socks = [];
    const server = net.createServer((sock) => { socks.push(sock); sock.on('error', () => {}); onSocket(sock); });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    one.after(() => { for (const x of socks) x.destroy(); server.close(); });
    const f = await fakeApple(one, { origin: `https://127.0.0.1:${server.address().port}`, ...(want === 'timeout' ? { timeoutMs: 250 } : {}) });
    for (let i = 0; i < 2; i++) assert.deepEqual(await f.apns.send({ token: IOS('a'), title: 't', body: 'b' }), { status: 'retry', reason: want });
    assert.equal(socks.length, 2);
  });
});

test('APNs 연결 하나로 여럿이 가는 중: 하나가 늦거나 하나만 끊겨도 다른 알림은 답을 받고, 옛 연결이 닫혀도 새 연결의 알림은 끊기지 않아요', async (t) => {
  await t.test('하나만 답이 없음', async (one) => {
    const f = await fakeApple(one, { timeoutMs: 1200 });
    const send = (c) => f.apns.send({ token: IOS(c), title: 't', body: 'b' });
    let late; f.plan.push('none', ({ st }) => { late = st; });
    const a = send('a');
    await until(() => f.got.length === 1);
    await settle(600);
    const b = send('b'); // a 보다 늦게 떠나, a 의 시간이 다 된 뒤에 답이 와요
    assert.deepEqual(await a, { status: 'retry', reason: 'timeout' });
    answer(late, 200);
    assert.deepEqual(await b, { status: 'ok' });
  });
  await t.test('하나만 끊김', async (one) => {
    const f = await fakeApple(one);
    f.plan.push('refused', ({ st }) => setTimeout(() => answer(st, 200), 60));
    const out = await Promise.all(['a', 'b'].map((c) => f.apns.send({ token: IOS(c), title: 't', body: 'b' })));
    assert.deepEqual(out, [{ status: 'retry', reason: 'closed' }, { status: 'ok' }]);
  });
  await t.test('닫히는 옛 연결과 새 연결', async (one) => {
    const f = await fakeApple(one);
    f.plan.push(({ st, sock }) => { st.session.goaway(AP.NGHTTP2_NO_ERROR, st.id); setTimeout(() => sock.destroy(), 80); }, ({ st }) => setTimeout(() => answer(st, 200), 120));
    const a = f.apns.send({ token: IOS('a'), title: 't', body: 'b' });
    await until(() => f.got.length === 1);
    await settle(30);
    const b = f.apns.send({ token: IOS('b'), title: 't', body: 'b' });
    assert.deepEqual([await a, await b], [{ status: 'retry', reason: 'closed' }, { status: 'ok' }]);
    assert.deepEqual(f.got.map((g) => g.n), [1, 2]);
  });
});

test('새 APNs 연결에 여럿을 한꺼번에: 상대가 하나씩만 받아도 거절되지 않고 줄을 서서 모두 한 번씩, 온 차례대로 가요', async (t) => {
  const TEN = '0123456789'.split('');
  const sendAll = (f, tokens = TEN) => Promise.all(tokens.map((c) => f.apns.send({ token: IOS(c), title: 't', body: 'b' })));
  const tokens = (f) => f.got.map((g) => g.token[0]);
  const OK = TEN.map(() => ({ status: 'ok' }));
  const slow = ({ st }) => setTimeout(() => answer(st, 200), 15);
  await t.test('첫 성공 전까지 하나만(토큰 방식의 Apple)', async (one) => {
    const f = await fakeApple(one, { first: 1, timeoutMs: 10e3 });
    f.plan.push(slow, ...TEN.map(() => 'none'));
    const all = sendAll(f);
    await until(() => f.got.length === 10); // 첫 성공 뒤에는 나머지가 한꺼번에
    assert.deepEqual([tokens(f), f.got.every((g) => g.n === 1)], [TEN, true]);
    // 아홉이 가던 중에 끊김: 모두 끊긴 것으로 끝나고, 다시 보내면 새 연결 하나로 다 가요
    f.plan.length = 0;
    f.plan.push('fin');
    await f.apns.send({ token: IOS('a'), title: 't', body: 'b' });
    assert.deepEqual(await all, [{ status: 'ok' }, ...Array(9).fill({ status: 'retry', reason: 'closed' })]);
    f.got.length = 0;
    assert.deepEqual(await sendAll(f), OK);
    assert.deepEqual([tokens(f), f.got.every((g) => g.n === 2)], [TEN, true]);
  });
  for (const max of [1, 3]) await t.test(`늘 ${max}개까지`, async (one) => {
    const f = await fakeApple(one, { first: max, grow: false, timeoutMs: 10e3 });
    f.plan.push(...TEN.map(() => slow));
    assert.deepEqual(await sendAll(f), OK);
    assert.deepEqual([tokens(f), f.most(), f.got.every((g) => g.n === 1)], [TEN, max, true]);
  });
  await t.test('줄을 선 채 연결이 닫히면 상대에게 가지 않고, 곧바로 다시 보낼 것으로 끝나요', async (one) => {
    for (const [how, mine] of [['goawayAnswer', { status: 'ok' }], ['fin', { status: 'retry', reason: 'closed' }]]) {
      const f = await fakeApple(one, { first: 1, grow: false });
      f.plan.push(how);
      assert.deepEqual(await sendAll(f), [mine, ...Array(9).fill({ status: 'retry', reason: 'closed' })], how);
      assert.equal(f.got.length, 1, how);
      assert.deepEqual(await sendAll(f), OK);
      assert.deepEqual([tokens(f).slice(1), f.got.slice(1).every((g) => g.n === 2)], [TEN, true], how);
    }
  });
  await t.test('앞의 것이 답을 받지 못해 줄이 막힘', async (one) => {
    const f = await fakeApple(one, { first: 1, grow: false, timeoutMs: 1000 });
    f.plan.push('none');
    const out = await sendAll(f);
    assert.deepEqual([out[0], out.filter((r) => r.status === 'ok').length], [{ status: 'retry', reason: 'timeout' }, 0]); // 나머지는 timeout 이거나, 막힌 것이 빠질 때 가려다 거절됨(closed)
    assert.ok(out.every((r) => r.status === 'retry'));
    f.got.length = 0;
    assert.deepEqual(await sendAll(f), OK);
    assert.deepEqual([tokens(f), f.got.every((g) => g.n === 2)], [TEN, true]);
  });
  // 상대의 설정이 와야 보내요. 보낸 것은 HTTP/2 틀의 종류(1: 요청)로 봐요
  const silent = async (one, onSocket, options = {}) => {
    const wires = [];
    const server = net.createServer((sock) => { const w = { bytes: Buffer.alloc(0), closed: false }; wires.push(w); sock.on('data', (c) => { w.bytes = Buffer.concat([w.bytes, c]); }); sock.on('error', () => {}); sock.on('close', () => { w.closed = true; }); onSocket(sock); });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    one.after(() => server.close());
    const f = await fakeApple(one, { origin: `http://127.0.0.1:${server.address().port}`, ...options });
    const requests = (w) => { let n = 0; for (let i = 24; i + 9 <= w.bytes.length; i += 9 + w.bytes.readUIntBE(i, 3)) if (w.bytes[i + 3] === 1) n += 1; return n; };
    return { ...f, wires, requests };
  };
  await t.test('설정이 끝내 오지 않음', async (one) => {
    const f = await silent(one, () => {}, { timeoutMs: 250 });
    for (const times of [1, 2]) {
      assert.deepEqual(await sendAll(f), Array(10).fill({ status: 'retry', reason: 'timeout' }));
      await until(() => f.wires.length === times && f.wires.every((w) => w.closed));
    }
    assert.deepEqual(f.wires.map(f.requests), [0, 0], '나간 적이 없음');
  });
  await t.test('설정이 오기 전에 닫힘', async (one) => {
    const f = await silent(one, (sock) => setTimeout(() => sock.destroy(), 40));
    assert.deepEqual(await sendAll(f), Array(10).fill({ status: 'retry', reason: 'network' }));
    assert.deepEqual(f.wires.map(f.requests), [0]);
  });
  await t.test('설정이 늦게 옴', async (one) => {
    let sock;
    const f = await silent(one, (x) => { sock = x; });
    const all = sendAll(f);
    await until(() => f.wires[0]?.bytes.length > 24);
    await settle(60);
    assert.equal(f.requests(f.wires[0]), 0);
    sock.write(Buffer.from([0, 0, 0, 4, 0, 0, 0, 0, 0])); // 빈 SETTINGS
    await until(() => f.requests(f.wires[0]) === 10);
    sock.destroy();
    assert.deepEqual(await all, Array(10).fill({ status: 'retry', reason: 'closed' }));
  });
});

test('쉬던 뒤 iPhone 다섯 대에 한꺼번에 가는 알림은 다시 보낼 때를 기다리지 않고 모두 도착해요(Apple 이 새 연결에 하나씩만 받아도)', async (t) => {
  const f = await fakeApple(t, { first: 1, timeoutMs: 10e3 });
  const s = await setup([['a', '가온'], ['b', '나래']], { push: { ios: f.apns, android: null }, pushRetryMs: [60e3, 60e3, 60e3] });
  try {
    const phones = ['a', 'b', 'c', 'd', 'e'];
    for (const c of phones) await s.phone('b', 'ios', IOS(c));
    const dm = (await s.call('POST', '/api/dm', { userId: s.P.b.id }, s.P.a.token)).room.id;
    await s.call.syncAll();
    await post(s, dm, s.P.a.token, '하나');
    await until(() => f.got.length === 5);
    assert.deepEqual(f.got.map((g) => g.token[0]).sort(), phones);
    // 다섯이 가던 중에 연결이 끊김: 곧바로 새 연결로 다섯 모두
    await settle();
    f.got.length = 0;
    f.plan.push('none', 'none', 'none', 'none', 'goaway');
    await post(s, dm, s.P.a.token, '둘');
    await until(() => f.got.length === 10);
    await settle();
    assert.deepEqual([f.got.slice(5).map((g) => g.token[0]).sort(), f.got.length], [phones, 10]);
  } finally { await s.stop(); }
});

test('가던 중에 APNs 연결이 끊긴 알림은 곧바로 새 연결로 다시 보내요: 여럿이면 온 차례대로, 배지는 그때 수로. 되풀이해 끊겨도 네 번까지', async (t) => {
  const f = await fakeApple(t, { timeoutMs: 10e3 });
  const s = await setup([['a', '가온'], ['b', '나래']], { push: { ios: f.apns, android: null }, pushRetryMs: [600, 20, 20], badgeGapMs: 30 });
  try {
    const { call, P } = s;
    await s.phone('b', 'ios');
    const rooms = [];
    for (const n of [1, 2, 3]) rooms.push(await room(s, 'a', ['b'], `방 ${n}`));
    await settle(150); // 초대 알림
    f.got.length = 0;
    const said = () => f.got.filter((g) => g.body.messageId);
    // 셋이 한 연결로 가던 중에 끊김(처음 보낸 것의 배지는 1·2·3)
    f.plan.push('none', 'none', 'goaway');
    const ids = [];
    for (const r of rooms) {
      ids.push((await post(s, r, P.a.token, '@나래 봐 주세요', { mentions: [P.b.id] })).messages[0].id);
      await until(() => said().length >= ids.length);
    }
    await until(() => said().length === 6);
    const [first, second] = [said().slice(0, 3), said().slice(3)];
    assert.deepEqual(first.map((g) => g.body.messageId), ids);
    assert.deepEqual(second.map((g) => g.body.messageId), ids, '온 차례대로');
    assert.deepEqual(second.map((g) => g.id), first.map((g) => g.id), '같은 번호');
    assert.equal(new Set(first.map((g) => g.id)).size, 3);
    assert.ok(first.every((g) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(g.id) && g.collapse === g.id));
    assert.deepEqual(first.map((g) => g.body.aps.badge), [1, 2, 3]);
    assert.deepEqual(second.map((g) => g.body.aps.badge), [3, 3, 3], '옛 수로 덮지 않음');
    assert.ok(second.every((g) => g.n === first[0].n + 1), '새 연결 하나로');
    await settle(100);
    assert.equal(said().length, 6, '받은 것은 다시 보내지 않음');
    // 되풀이해 끊김: 처음 + 바로 + 두 번에서 그만
    f.got.length = 0;
    f.plan.push(...Array(10).fill('fin'));
    await post(s, rooms[0], P.a.token, '@나래 다시', { mentions: [P.b.id] });
    await until(() => said().length === 4);
    await settle(200);
    assert.equal(said().length, 4);
    f.plan.length = 0;
    // 다시 보내기 전에 읽었으면 그만두고, 처음부터 읽은 글의 알림(기한 등)은 그대로 다시 보내요
    f.got.length = 0;
    const again = (await post(s, rooms[1], P.a.token, '읽을 글')).messages[0].id;
    await call('POST', `/api/rooms/${rooms[1]}/read`, { lastId: again }, P.b.token);
    await settle(100);
    f.got.length = 0;
    f.plan.push(({ st }) => answer(st, 503, '{"reason":"Shutdown"}'));
    const last = (await post(s, rooms[1], P.a.token, '@나래 읽어요', { mentions: [P.b.id] })).messages[0].id;
    await until(() => said().length === 1);
    await call('POST', `/api/rooms/${rooms[1]}/read`, { lastId: last }, P.b.token);
    await settle(800);
    assert.equal(said().length, 1, '그사이 읽음');
  } finally { await s.stop(); }
});

test('배지만 바꾸는 알림과 로그아웃 알림도 가던 중에 끊기면 다시 보내요. 배지는 다시 셀 때의 수예요', async (t) => {
  const f = await fakeApple(t, { timeoutMs: 10e3 });
  const s = await setup([['a', '가온'], ['c', '회사 관리자'], ['b', '나래']], { push: { ios: f.apns, android: null }, pushRetryMs: [30, 30, 30], badgeGapMs: 30 });
  try {
    const { call, P } = s;
    await s.phone('b', 'ios');
    const dm = (await call('POST', '/api/dm', { userId: P.b.id }, P.a.token)).room.id;
    await call.syncAll();
    const [m1, m2] = [(await post(s, dm, P.a.token, '하나')).messages[0].id, (await post(s, dm, P.a.token, '둘')).messages[0].id];
    await settle(150);
    const badges = () => f.got.filter((g) => !g.body.aps.alert).map((g) => g.body.aps.badge);
    // 1 을 보내던 중에 다음 것도 읽고 끊김: 다시 보내는 수는 0
    let cut; f.plan.push(({ sock }) => { cut = sock; });
    await call('POST', `/api/rooms/${dm}/read`, { lastId: m1 }, P.b.token);
    await until(() => cut);
    s.db.prepare('UPDATE members SET last_read_id = ? WHERE room_id = ? AND user_id = ?').run(m2, dm, P.b.id);
    cut.destroy();
    await until(() => badges().length === 2);
    assert.deepEqual(badges(), [1, 0]);
    await settle(200);
    assert.deepEqual(badges(), [1, 0]);
    // 늘 끊기면 네 번에서 그만
    await post(s, dm, P.a.token, '셋');
    await settle(100);
    f.got.length = 0;
    f.plan.push(...Array(10).fill('fin'));
    await call('POST', `/api/rooms/${dm}/read`, { all: true }, P.b.token);
    await until(() => badges().length === 4);
    await settle(200);
    assert.deepEqual(badges(), [0, 0, 0, 0]);
    f.plan.length = 0;
    // 로그아웃 알림: 폰 등록은 이미 지워졌어도 다시 보냄
    f.got.length = 0;
    f.plan.push('goaway');
    assert.equal((await call('POST', `/api/admin/users/${P.b.id}/reset-password`, {}, P.c.token)).status, 200);
    const told = () => f.got.filter((g) => g.body.kind === 'temp_password');
    await until(() => told().length === 2);
    assert.equal(told()[0].id, told()[1].id);
    await settle(150);
    assert.equal(told().length, 2);
  } finally { await s.stop(); }
});

// 가상 시계: 서버가 건 타이머를 줄 세워 두고 run(ms) 에서 때가 된 차례로 울려요(진짜 간격 5초·30초·2분으로 한 시간을 기다리지 않고 봄). HTTP 는 그대로 가요.
// stop(): 참이면 그만 돌려요(끝나지 않는 코드에서 시험이 멈추지 않게)
function virtualTime(t) {
  const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
  const queue = new Set();
  let at = 0;
  const flush = async () => { for (let i = 0; i < 3; i++) await new Promise((r) => { setImmediate(r); }); };
  globalThis.setTimeout = (fn, ms = 0, ...args) => { const timer = { at: at + Math.max(1, ms), fn: () => fn(...args), ref: () => timer, unref: () => timer }; queue.add(timer); return timer; };
  globalThis.clearTimeout = (timer) => { if (!queue.delete(timer)) real.clearTimeout(timer); };
  const restore = () => Object.assign(globalThis, real);
  t.after(restore);
  const run = async (ms, stop = () => false) => {
    const end = at + ms;
    for (await flush(); !stop(); await flush()) {
      let next = null;
      for (const timer of queue) if (!next || timer.at < next.at) next = timer;
      if (!next || next.at > end) break;
      queue.delete(next);
      at = next.at;
      next.fn();
    }
    at = end;
  };
  return { run, restore };
}
// 폰 여러 대와 배지: 사람마다 1:1 대화 하나. answers(토큰, 'badge'|'alert') 가 준 답이 0.05~0.3초 뒤에 와요. 보낸 배지는 badges 에
async function badgeWorld(t, phones, answers) {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const badges = [];
  const reply = async (token, kind) => { const out = answers(token, kind, rnd); await new Promise((r) => { setTimeout(r, 50 + rnd() * 250); }); return out; };
  const ios = { platform: 'ios', send: ({ token }) => reply(token, 'alert'), sendBadge: ({ token, badge }) => { badges.push({ token, badge }); return reply(token, 'badge'); }, close() {} };
  const who = phones.map((_, i) => `p${i + 1}`);
  const s = await setup([['a', '가온'], ...who.map((k) => [k, `사람${k}`])], { push: { ios, android: null }, pushRetryMs: [5e3, 30e3, 120e3], badgeGapMs: 2e3 });
  const people = [];
  for (const [i, n] of phones.entries()) {
    const me = s.P[who[i]];
    const tokens = Array.from({ length: n }, (_, j) => `${i}${j}`.padEnd(64, '0'));
    const logins = [];
    for (const token of tokens) logins.push(await s.phone(who[i], 'ios', token));
    people.push({ ...me, tokens, logins, reads: 0, dm: (await s.call('POST', '/api/dm', { userId: me.id }, s.P.a.token)).room.id });
  }
  await s.call.syncAll();
  const say = async (p) => { p.last = (await post(s, p.dm, s.P.a.token, '글')).messages[0].id; };
  const read = async (p) => { p.reads += 1; assert.equal((await s.raw('POST', `/api/rooms/${p.dm}/read`, { lastId: p.last }, p.token)).status, 200); };
  return { ...s, badges, people, say, read, rnd, sentTo: (token) => badges.filter((b) => b.token === token).length };
}
const cutWith = (reason) => ({ status: 'retry', reason });

test('배지를 계속 보내지 못해도 다시 보내기는 끝나요: 사람 다섯 × iPhone 1~5대를 한 시간씩(가상 시계), 읽음 한 번에 기기마다 네 번까지', async (t) => {
  const WHY = ['closed', 'network', 'timeout', 'InvalidProviderToken', '503'];
  let answers = () => ({ status: 'ok' });
  const w = await badgeWorld(t, [1, 2, 3, 4, 5], (...a) => answers(...a));
  const clock = virtualTime(t);
  const HOUR = 3600e3;
  const all = w.people.flatMap((p) => p.tokens);
  try {
    for (const p of w.people) await w.say(p);
    await clock.run(10e3);
    // 모두 늘 실패: 읽음 한 번 뒤 아무도 아무것도 하지 않음
    answers = (token) => cutWith(WHY[token[0]]);
    for (const p of w.people) await w.read(p);
    await clock.run(HOUR, () => w.badges.length > 500);
    assert.deepEqual(all.map(w.sentTo), all.map(() => 4), '처음 + 다시 세 번');
    // 한 시간 동안 마구 섞기: 기기마다 늘 되는 것·가끔 끊기는 것·늘 안 되는 것, 새 글·읽음·로그아웃·등록 지우기·쓸 수 없는 토큰
    w.badges.length = 0;
    for (const p of w.people) p.reads = 0;
    const bad = (token) => (Number(token[1]) + Number(token[0])) % 3; // 0: 늘 안 됨, 1: 반쯤, 2: 늘 됨
    answers = (token, _kind, rnd) => (rnd() < 0.01 ? { status: 'gone', reason: 'Unregistered' } : rnd() < [1, 0.5, 0][bad(token)] ? cutWith(WHY[Math.floor(rnd() * WHY.length)]) : { status: 'ok' });
    const away = new Map(); // 로그아웃하거나 등록을 지운 폰 → 그때까지 간 배지 수
    for (let left = HOUR; left > 0;) {
      const p = w.people[Math.floor(w.rnd() * w.people.length)];
      const what = w.rnd();
      if (what < 0.45) await w.say(p);
      else if (what < 0.95) await w.read(p);
      else if (p.logins.length > 1) {
        assert.equal((await w.raw(...(what < 0.975 ? ['POST', '/api/logout', {}] : ['DELETE', '/api/me/push', null]), p.logins.pop())).status, 200);
        const token = p.tokens[p.logins.length];
        away.set(token, w.sentTo(token));
      }
      const gap = w.rnd() < 0.5 ? w.rnd() * 3e3 : w.rnd() * 60e3; // 잇따르거나 한참 뒤
      await clock.run(gap, () => w.badges.length > 20e3);
      left -= gap;
    }
    await clock.run(180e3, () => w.badges.length > 20e3);
    assert.ok(w.people.every((p) => p.reads > 5) && w.badges.length > 100, '골고루 섞임');
    for (const p of w.people) for (const token of p.tokens) assert.ok(w.sentTo(token) <= 4 * p.reads, `${token.slice(0, 2)}: 읽음 ${p.reads}번에 배지 ${w.sentTo(token)}번`);
    assert.ok(away.size > 1);
    for (const [token, n] of away) assert.equal(w.sentTo(token), n, '알림을 끈 폰에는 다시 보내지 않음');
    const quiet = w.badges.length;
    await clock.run(HOUR, () => w.badges.length > quiet);
    assert.equal(w.badges.length, quiet, '아무도 아무것도 하지 않으면 더 가지 않음');
    // 가던 중과 기다리는 중에 서버를 닫으면 거기서 끝
    await w.phone('p1', 'ios', IOS('f')); // 위에서 모두 떨어져 나갔어도 한 대는 있게
    answers = () => cutWith('network');
    for (const p of w.people) await w.say(p);
    await clock.run(200e3);
    for (const p of w.people) await w.read(p);
    await clock.run(2e3 + 150);
    const last = w.badges.length;
    assert.ok(w.sentTo(IOS('f')) > 0);
    await w.stop();
    await clock.run(HOUR, () => w.badges.length > last);
    assert.equal(w.badges.length, last);
  } finally { clock.restore(); await w.stop(); }
});

test('배지 다시 보내기: 기다리는 사이 글 알림이 맞춰 주면 그만두고, 그 다음 배지는 처음부터 다시 세어요. 새로 읽으면 앞의 것은 그만둬요', async (t) => {
  const plan = [];
  const w = await badgeWorld(t, [1], (_token, kind) => (kind === 'badge' ? plan.shift() : null) || { status: 'ok' });
  const clock = virtualTime(t);
  const [p] = w.people;
  const seen = () => w.badges.map((b) => b.badge);
  try {
    await w.say(p);
    await clock.run(10e3);
    // 세 번 실패하고 2분을 기다리는 사이 새 글이 와서 글 알림이 배지를 맞춤
    plan.push(cutWith('network'), cutWith('network'), cutWith('network'));
    await w.read(p);
    await clock.run(60e3);
    assert.deepEqual(seen(), [0, 0, 0]);
    await w.say(p);
    await clock.run(200e3);
    assert.deepEqual(seen(), [0, 0, 0]);
    // 다음 배지가 한 번 끊김: 곧바로 다시 가요
    plan.push(cutWith('closed'));
    await w.read(p);
    await clock.run(3e3);
    assert.deepEqual(seen(), [0, 0, 0, 0, 0]);
    // 실패하고 기다리는 사이 새로 읽음: 새 수가 처음부터(네 번까지) 가고, 앞의 것은 그 뒤로 다시 가지 않아요
    await w.say(p);
    const first = p.last;
    await w.say(p);
    await clock.run(10e3);
    w.badges.length = 0;
    plan.push(...Array(9).fill(cutWith('network')));
    await w.read({ ...p, last: first });
    await clock.run(3e3);
    await w.read(p);
    await clock.run(200e3);
    assert.deepEqual(seen(), [1, 0, 0, 0, 0]);
  } finally { clock.restore(); await w.stop(); }
});

test('FCM 발송부: 서비스 계정 JWT(RS256)로 OAuth 토큰을 받아 HTTP v1 로 보냄, UNREGISTERED 는 지울 토큰, 401 은 토큰을 새로 받아 다시 시도', async () => {
  const { rsa } = keyFiles();
  const got = { token: [], send: [] };
  let sendReply = null;
  const fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.url === '/token') {
        got.token.push(new URLSearchParams(body));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ access_token: `ya29.test-${got.token.length}`, expires_in: 3599, token_type: 'Bearer' }));
      }
      got.send.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(body) });
      const cut = typeof sendReply?.[0] === 'string' && sendReply.shift();
      if (cut === 'cut') return res.destroy();
      if (cut) { res.writeHead(Number(cut.split('+')[0]) || 200, { 'Content-Length': 500 }); res.write('{"error":'); return setTimeout(() => res.destroy(), 20); }
      const [status, out] = sendReply ? sendReply.shift() || [200, {}] : [200, { name: 'projects/ohabout-test/messages/1' }];
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out));
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${fake.address().port}`;
  const account = { project_id: 'ohabout-test', client_email: 'push@ohabout-test.iam.gserviceaccount.com', private_key: rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }), token_uri: `${origin}/token` };
  let clock = Date.now();
  const fcm = createFcm({ account, endpoint: origin, clock: () => clock });
  try {
    const msg = { title: '가온', body: '가온님이 메시지를 보냈어요', badge: 5, data: { kind: 'chat', roomId: 3, messageId: 9 }, threadId: 'room-3' };
    assert.deepEqual(await fcm.send({ token: ANDROID('a'), ...msg }), { status: 'ok' });
    // OAuth: JWT bearer 방식, 서명과 내용(발급자·범위·받는 곳·1시간)
    const form = got.token[0];
    assert.equal(form.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
    const [h, c, sig] = form.get('assertion').split('.');
    assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { alg: 'RS256', typ: 'JWT' });
    const claims = JSON.parse(Buffer.from(c, 'base64url'));
    assert.deepEqual([claims.iss, claims.scope, claims.aud, claims.exp - claims.iat], [account.client_email, 'https://www.googleapis.com/auth/firebase.messaging', account.token_uri, 3600]);
    assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${c}`), rsa.publicKey, Buffer.from(sig, 'base64url')));
    // 보내기: 프로젝트의 messages:send, 받은 토큰, 데이터는 글자로, 배지는 notification_count
    assert.equal(got.send[0].url, '/v1/projects/ohabout-test/messages:send');
    assert.equal(got.send[0].auth, 'Bearer ya29.test-1');
    assert.deepEqual(got.send[0].body, { message: { token: ANDROID('a'), notification: { title: '가온', body: '가온님이 메시지를 보냈어요' }, data: { kind: 'chat', roomId: '3', messageId: '9' }, android: { priority: 'high', notification: { notification_count: 5, tag: 'room-3' } } } });
    // OAuth 토큰은 만료 1분 전까지 다시 씀
    await fcm.send({ token: ANDROID('a'), ...msg });
    assert.equal(got.token.length, 1);
    clock += 3599e3 - 30e3;
    await fcm.send({ token: ANDROID('a'), ...msg });
    assert.equal(got.token.length, 2);
    // 결과 나누기
    sendReply = [[404, { error: { code: 404, status: 'NOT_FOUND', message: 'Requested entity was not found.', details: [{ '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError', errorCode: 'UNREGISTERED' }] } }]];
    assert.deepEqual(await fcm.send({ token: ANDROID('b'), ...msg }), { status: 'gone', reason: 'UNREGISTERED' });
    sendReply = [[503, { error: { code: 503, status: 'UNAVAILABLE' } }]];
    assert.deepEqual(await fcm.send({ token: ANDROID('a'), ...msg }), { status: 'retry', reason: 'UNAVAILABLE' });
    sendReply = [[400, { error: { code: 400, status: 'INVALID_ARGUMENT', details: [{ errorCode: 'INVALID_ARGUMENT' }] } }]];
    assert.deepEqual(await fcm.send({ token: ANDROID('a'), ...msg }), { status: 'fail', reason: 'INVALID_ARGUMENT' });
    sendReply = [[401, { error: { code: 401, status: 'UNAUTHENTICATED' } }]];
    assert.deepEqual(await fcm.send({ token: ANDROID('a'), ...msg }), { status: 'retry', reason: 'UNAUTHENTICATED' });
    // 답을 받지 못하고 끊김: 다시. 머리만 받은 성공은 받은 것, 끝까지 받지 못한 거절은 까닭을 몰라 다시
    for (const [how, want] of [['cut', { status: 'retry', reason: 'closed' }], ['ok+cut', { status: 'ok' }], ['400+cut', { status: 'retry', reason: 'closed' }], ['503+cut', { status: 'retry', reason: 'closed' }]]) {
      sendReply = [how];
      assert.deepEqual(await fcm.send({ token: ANDROID('a'), ...msg }), want, how);
    }
    sendReply = null;
    // 대화가 없는 알림은 알림의 번호로 묶어, 다시 보내도 하나만 남음
    await fcm.send({ token: ANDROID('a'), ...msg, threadId: '', id: 'one-id' });
    assert.equal(got.send.at(-1).body.message.android.notification.tag, 'one-id');
    await fcm.send({ token: ANDROID('a'), ...msg, id: 'one-id' });
    assert.equal(got.send.at(-1).body.message.android.notification.tag, 'room-3');
    assert.equal(got.token.length, 3, '401 뒤에는 OAuth 토큰을 새로 받음');
    assert.deepEqual(await fcm.send({ token: 'bad token!', ...msg }), { status: 'gone', reason: 'UNREGISTERED' });
    await fcm.send({ token: ANDROID('a'), ...msg, preview: true, data: { ...msg.data, previewVersion: 1, recipientId: 2 } });
    const enhanced = got.send.at(-1).body.message;
    assert.equal(enhanced.notification, undefined);
    assert.deepEqual(enhanced.android, { priority: 'high', ttl: '300s' });
    assert.equal(enhanced.data.previewVersion, '1');
    assert.equal(enhanced.data.previewFallback, msg.body);
    assert.equal(enhanced.data.previewThread, 'room-3');
  } finally { await new Promise((r) => fake.close(r)); }
});


test('네이티브 복호화 지원 기기만 새 푸시를 받고, 내용·열쇠·로그인 토큰은 푸시에 넣지 않습니다', async () => {
  const f = fakePush();
  const t = await setup([['a', '가온'], ['b', '나래']], {push:f.senders});
  try {
    const old = await t.phone('b', 'ios');
    const modern = await t.phone('b', 'android');
    await t.raw('POST', '/api/me/push', {platform:'android',token:ANDROID('a'),previewVersion:1}, modern);
    await t.prefs(modern, {scope:'all',deferToMac:false});
    const id = await room(t, 'a', ['b']);
    await post(t, id, t.P.a.token, '알림에도 서버에도 평문으로 실으면 안 되는 내용');
    await until(() => f.sent.filter((m) => m.data.kind === 'chat').length === 2);
    const newer = f.sent.find((m) => m.platform === 'android' && m.data.kind === 'chat');
    const older = f.sent.find((m) => m.platform === 'ios' && m.data.kind === 'chat');
    assert.equal(newer.preview, true);
    assert.equal(newer.data.recipientId, t.P.b.id);
    assert.equal(newer.data.previewVersion, 1);
    assert.equal(older.preview, undefined);
    assert.equal(older.data.recipientId, t.P.b.id);
    const oldMe = (await t.raw('GET', '/api/me', null, old)).user;
    const newMe = (await t.raw('GET', '/api/me', null, modern)).user;
    assert.equal(older.data.notificationSession, oldMe.notificationSession);
    assert.equal(newer.data.notificationSession, newMe.notificationSession);
    assert.notEqual(older.data.notificationSession, newer.data.notificationSession);
    const serialized = JSON.stringify(f.sent);
    assert.ok(!serialized.includes('알림에도 서버에도 평문'));
    assert.ok(!serialized.includes(modern));
    assert.ok(!serialized.includes(old));
    await t.raw('POST', '/api/me/push', {platform:'android',token:ANDROID('a')}, modern);
    assert.equal(pushRows(t.db).find((d) => d.platform === 'android').preview_version, 0);
  } finally {await t.stop();}
});

// ---------- 서비스 봇 알림(소유자 결정 D-50): 봇 주인의 폰에, 봇 화면이 있는 판으로 등록한 폰에만
const svcSetup = (f, more = {}) => setup([['me', '나주인'], ['you', '이동료']], { push: f.senders, serviceBots: true, svcAskPushMs: 60, ...more });
// 새 판의 폰: 등록에 svcBots: 1 을 실어요
const svcPhone = async (t, key = 'me', c = 'a', more = {}) => {
  const token = await t.phone(key, null);
  assert.equal((await t.raw('POST', '/api/me/push', { platform: 'ios', token: IOS(c), lang: 'ko', svcBots: 1, ...more }, token)).status, 200);
  return token;
};
let svcSeq = 0;
const svcBotOf = async (t, name = 'CI 지킴이') => (await t.call('POST', '/api/svc-bots', { name, handle: `bot-${++svcSeq}`, hostDevice: 'dev-mac-1' }, t.P.me.token)).bot;
// 실행 Mac 이 받아 간 요청(임대 토큰)과 그 실행
const svcRunOf = (t, bot, { roomId = null, state = 'running' } = {}) => {
  const inboxId = String(++svcSeq).padStart(22, 'A');
  t.db.prepare("INSERT INTO svc_bot_inbox (id, bot_id, owner_id, kind, source, state, room_id, lease_device, lease_token, lease_until, created_at, expires_at) VALUES (?, ?, ?, 'chat', 'ohabout', 'claimed', ?, 'dev-mac-1', 'lease-token-1', ?, ?, ?)").run(inboxId, bot.id, t.P.me.id, roomId, Date.now() + 600e3, Date.now(), Date.now() + 86400e3);
  return Number(t.db.prepare("INSERT INTO svc_bot_runs (bot_id, owner_id, inbox_id, kind, room_id, state, created_at, started_at) VALUES (?, ?, ?, 'chat', ?, ?, ?, ?)").run(bot.id, t.P.me.id, inboxId, roomId, state, Date.now(), Date.now()).lastInsertRowid);
};
const svcMark = async (t, run, state) => assert.equal((await t.raw('PATCH', `/api/svc-bots/runs/${run}`, { state, leaseToken: 'lease-token-1' }, t.P.me.token)).status, 200);
const svcSent = (f) => f.sent.filter((m) => String(m.data?.kind || '').startsWith('svc_'));

test('서비스 봇이 확인을 기다리면 주인의 폰에만: 제목은 봇 이름, 본문은 상태, 봇·실행·기다리는 Mac 의 번호만 실음, 한 번만, Mac 소켓 알림은 없음', async () => {
  const f = fakePush();
  const t = await svcSetup(f);
  let mac;
  try {
    await svcPhone(t);
    await svcPhone(t, 'you', 'b');
    mac = await socket(t.base, t.P.me.token);
    const seen = [];
    mac.on('message', (raw) => { const m = JSON.parse(raw); if (m.type === 'notify') seen.push(m.kind); });
    const bot = await svcBotOf(t);
    const run = svcRunOf(t, bot);
    await svcMark(t, run, 'needs_owner');
    await svcMark(t, run, 'needs_owner'); // 같은 상태를 다시 알려도
    await until(() => svcSent(f).length);
    await settle(150);
    const sent = svcSent(f);
    assert.equal(sent.length, 1, '한 번만');
    const [m] = sent;
    assert.equal(m.token, IOS('a'), '주인의 폰에만');
    assert.deepEqual([m.title, m.body], ['CI 지킴이', '확인을 기다려요']);
    const sid = (await t.raw('GET', '/api/me/devices', null, t.P.me.token)).devices.find((d) => d.current).id;
    const { notificationSession, ...data } = m.data;
    assert.match(notificationSession, /^[0-9a-f]{24}$/);
    assert.deepEqual(data, { kind: 'svc_needs_owner', botId: bot.id, runId: run, mac: sid, recipientId: t.P.me.id }, '이것 말고는 싣지 않아요');
    assert.deepEqual([m.threadId, m.collapseId], [`svc-${bot.id}`, `svc-ask-${bot.id}`]);
    assert.deepEqual(seen, [], 'Mac 은 자기 승인 알림이 있어 소켓 알림을 보내지 않아요');
  } finally { mac?.close(); await t.stop(); }
});

test('서비스 봇 알림: 봇 화면이 없는 옛 앱에는 보내지 않고, 새 앱으로 바꿔 다시 등록하면 와요', async () => {
  const f = fakePush();
  const t = await svcSetup(f);
  try {
    const phone = await svcPhone(t, 'me', 'a', { svcBots: undefined });
    const run = svcRunOf(t, await svcBotOf(t));
    await svcMark(t, run, 'needs_owner');
    await settle(200);
    assert.deepEqual(svcSent(f), []);
    await svcMark(t, run, 'running');
    assert.equal((await t.raw('POST', '/api/me/push', { platform: 'ios', token: IOS('a'), lang: 'ko', svcBots: 1 }, phone)).status, 200);
    await svcMark(t, run, 'needs_owner');
    await until(() => svcSent(f).length === 1);
  } finally { await t.stop(); }
});

test('서비스 봇의 확인: 바로 답했으면 알리지 않고, 답한 뒤 곧 다시 기다리면 나중 것 하나만', async (one) => {
  const asks = heldTimers(one, 200);
  const f = fakePush();
  const t = await svcSetup(f, { svcAskPushMs: 200 });
  try {
    await svcPhone(t);
    const run = svcRunOf(t, await svcBotOf(t));
    await svcMark(t, run, 'needs_owner');
    await until(() => asks.size === 1, '잠깐 기다림');
    await svcMark(t, run, 'running');
    asks.fire();
    await settle(60);
    assert.deepEqual(svcSent(f), [], '바로 답함');
    await svcMark(t, run, 'needs_owner');
    await until(() => asks.size === 1, '잠깐 기다림');
    await svcMark(t, run, 'running');
    await svcMark(t, run, 'needs_owner');
    await until(() => asks.size === 2, '새 기다림');
    asks.fire();
    await settle(60);
    assert.deepEqual(svcSent(f), [], '앞 기다림의 차례에는 보내지 않음');
    asks.fire();
    await until(() => svcSent(f).length === 1);
    await settle(60);
    assert.deepEqual([svcSent(f).length, asks.size], [1, 0]);
  } finally { await t.stop(); }
});

test('서비스 봇의 확인: Mac 을 쓰는 중이면 미뤘다가 그사이 답했으면 거두고, 그대로면 보내요. 보내기에 실패해 다시 할 때도 답했으면 그만둬요', async (one) => {
  const defers = heldTimers(one, (_fn, ms) => ms === 250 || ms === 200); // 미룸과 다시 보내기
  const f = fakePush();
  const t = await svcSetup(f, { pushRetryMs: [200] });
  let mac;
  try {
    await svcPhone(t);
    const bot = await svcBotOf(t);
    mac = await socket(t.base, t.P.me.token);
    mac.send(JSON.stringify({ type: 'active' }));
    await settle(40);
    const first = svcRunOf(t, bot);
    await svcMark(t, first, 'needs_owner');
    await until(() => defers.size === 1, '미룸');
    await settle(40);
    assert.deepEqual(svcSent(f), [], '미루는 중');
    await svcMark(t, first, 'running');
    defers.fire();
    await settle(60);
    assert.deepEqual(svcSent(f), [], '그사이 답함');
    mac.send(JSON.stringify({ type: 'active' }));
    await settle(40);
    await svcMark(t, first, 'needs_owner');
    await until(() => defers.size === 1, '미룸');
    defers.fire();
    await until(() => svcSent(f).length === 1);
    mac.close();
    mac = null;
    await settle(40);
    f.plan.ios.push('retry');
    const two = svcRunOf(t, bot);
    await svcMark(t, two, 'needs_owner');
    await until(() => svcSent(f).length === 2);
    await until(() => defers.size === 1, '다시 보내려고 기다림');
    await svcMark(t, two, 'running');
    defers.fire();
    await settle(60);
    assert.equal(svcSent(f).length, 2, '답했으니 다시 보내지 않음');
  } finally { mac?.close(); await t.stop(); }
});

test('서비스 봇 알림: 설정의 서비스 봇 칸·방해 금지를 따르고, 알림을 끈 채널이나 보고 있는 채널의 일이라도 확인은 와요. 지운 봇은 오지 않아요', async () => {
  const f = fakePush();
  const t = await svcSetup(f);
  let ws;
  try {
    const phone = await svcPhone(t);
    const bot = await svcBotOf(t);
    const r = await room(t, 'me', ['you']);
    const run = svcRunOf(t, bot, { roomId: r });
    const again = async () => { await svcMark(t, run, 'running'); await svcMark(t, run, 'needs_owner'); };
    for (const off of [{ svcBots: false }, { dnd: true }, { enabled: false }]) {
      const [k, v] = Object.entries(off)[0];
      assert.equal((await t.prefs(phone, off)).prefs[k], v);
      await again();
      await settle(200);
      assert.deepEqual(svcSent(f), [], k);
      await t.prefs(phone, { [k]: !v });
    }
    assert.equal((await t.prefs(phone, { svcBots: 'x' })).error.code, 'bad_setting');
    assert.equal((await t.raw('PATCH', `/api/rooms/${r}/prefs`, { mute: 'off' }, t.P.me.token)).status, 200);
    ws = await socket(t.base, phone, { viewing: r });
    ws.send(JSON.stringify({ type: 'view', roomId: r }));
    await settle(60);
    await again();
    await until(() => svcSent(f).length === 1);
    assert.deepEqual([svcSent(f)[0].title, svcSent(f)[0].threadId, svcSent(f)[0].data.roomId], ['CI 지킴이', `svc-${bot.id}`, r], '채널 일이어도 제목은 봇 이름');
    await svcMark(t, run, 'running');
    await svcMark(t, run, 'needs_owner');
    t.db.prepare('UPDATE svc_bots SET deleted_at = ? WHERE id = ?').run(Date.now(), bot.id);
    await settle(200);
    assert.equal(svcSent(f).length, 1, '그사이 봇을 지움');
  } finally { ws?.close(); await t.stop(); }
});

test('서비스 봇의 일이 멈추면: 기한이 지난 요청·읽지 못하는 되풀이는 봇 이름으로, 남이 채널에서 빼면 그 채널로. 영어 폰은 영어로', async () => {
  const f = fakePush();
  const t = await svcSetup(f, { svcTickMs: 50 });
  try {
    await svcPhone(t);
    const en = await t.phone('me', null);
    await t.raw('POST', '/api/me/push', { platform: 'android', token: ANDROID('e'), lang: 'en', svcBots: 1 }, en);
    const bot = await svcBotOf(t);
    const of = (kind, platform) => svcSent(f).find((m) => m.data.kind === kind && m.platform === platform);
    t.db.prepare("INSERT INTO svc_bot_inbox (id, bot_id, owner_id, kind, source, state, created_at, expires_at) VALUES (?, ?, ?, 'chat', 'ohabout', 'queued', ?, ?)").run('X'.repeat(22), bot.id, t.P.me.id, Date.now() - 86400e3, Date.now() - 1);
    await until(() => of('svc_run_expired', 'ios') && of('svc_run_expired', 'android'));
    const gone = of('svc_run_expired', 'ios');
    assert.deepEqual([gone.title, gone.body, gone.threadId, gone.collapseId, gone.data.botId], ['CI 지킴이', 'Mac이 꺼져 있어 요청한 일을 하지 못했어요', `svc-${bot.id}`, `svc-end-${bot.id}`, bot.id]);
    assert.equal(of('svc_run_expired', 'android').body, "Couldn't do what was asked because your Mac was off");
    const trig = (await t.call('POST', `/api/svc-bots/${bot.id}/triggers`, { kind: 'schedule', schedule: { tz: 'Asia/Seoul', every: 'day', time: '09:00' }, instructions: '점검' }, t.P.me.token));
    assert.equal(trig.status, 200, trig.error?.message);
    t.db.prepare('UPDATE svc_bot_triggers SET schedule = ?, next_at = ? WHERE bot_id = ?').run(JSON.stringify({ every: 'day', time: '09:00' }), Date.now() - 120e3, bot.id);
    await until(() => of('svc_schedule_broken', 'ios'));
    assert.deepEqual([of('svc_schedule_broken', 'ios').title, of('svc_schedule_broken', 'ios').body], ['CI 지킴이', '되풀이 하나를 멈췄어요. 저장된 시각을 읽을 수 없어요']);
    const r = await room(t, 'me', ['you'], '배포 준비');
    assert.equal((await t.call('PUT', `/api/rooms/${r}/svc-bots/mine`, { botId: bot.id }, t.P.me.token)).status, 200);
    assert.equal((await t.call('DELETE', `/api/rooms/${r}/svc-bots/${bot.id}`, null, t.P.you.token)).status, 200);
    await until(() => of('svc_bot_removed', 'ios'));
    const out = of('svc_bot_removed', 'ios');
    assert.deepEqual([out.title, out.body, out.threadId, out.data.roomId], ['배포 준비', '이동료 님이 서비스 봇 ‘CI 지킴이’를 뺐어요', `room-${r}`, r]);
  } finally { await t.stop(); }
});

// 기한이 막 지난 요청 하나를 줄에 넣고 줄을 정리해요(시계는 시험이 돌려요)
const svcExpire = (t, at, bot, kind = 'schedule') => {
  t.db.prepare("INSERT INTO svc_bot_inbox (id, bot_id, owner_id, kind, source, state, created_at, expires_at) VALUES (?, ?, ?, ?, 'schedule', 'queued', ?, ?)").run(String(++svcSeq).padStart(22, 'E'), bot.id, bot.ownerId, kind, at - 86400e3, at - 1);
};
const HOUR = 3600e3;

test('Mac 이 꺼져 있어 하지 못했다는 알림은 봇마다 한 번: 그 봇의 Mac 이 다시 올 때까지, 서버를 다시 켜도. 잠깐씩 붙었다 떨어져도 하루에 한 번까지', async (t2) => {
  let clock = Date.now();
  const f = fakePush();
  const dir = mkdtempSync(join(tmpdir(), 'svc-away-'));
  const opts = { push: f.senders, dbPath: join(dir, 'room.sqlite'), backupDir: '', clock: () => clock, svcTickMs: 1e9 };
  let t = await svcSetup(f, opts);
  t2.after(() => rmSync(dir, { recursive: true, force: true }));
  let ws;
  let again = null;
  try {
    const { P } = t;
    await svcPhone(t);
    const [one, two] = [await svcBotOf(t, 'CI 지킴이'), await svcBotOf(t, '말벗')];
    ws = await socket(t.base, P.me.token);
    const inApp = [];
    ws.on('message', (raw) => { const m = JSON.parse(raw); if (m.kind === 'svc_run_expired') inApp.push(m); });
    const gone = async (srv, hours, ...bots) => {
      clock += hours * HOUR;
      f.sent.length = 0;
      for (const b of bots) svcExpire(t, clock, b);
      srv.svcTick(clock);
      await settle(60);
      return svcSent(f).map((m) => m.data.botId);
    };
    const claim = async (base, device = 'dev-mac-1') => {
      const r = await fetch(`${base}/api/svc-bots/inbox/claim`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, Authorization: `Bearer ${P.me.token}` }, body: JSON.stringify({ device, max: 1 }) });
      assert.equal(r.status, 200);
    };
    assert.deepEqual(await gone(t.srv, 1, one), [one.id]);
    for (let h = 0; h < 4; h++) assert.deepEqual(await gone(t.srv, 20, one), [], '꺼져 있는 내내');
    assert.deepEqual(await gone(t.srv, 1, one, two), [two.id], '다른 봇은 따로 한 번');
    assert.deepEqual([inApp.length, Object.keys(inApp[0]).sort()], [7, ['botId', 'botName', 'kind', 'type']], '켜져 있는 앱에는 지금처럼 그때마다, 같은 모양으로');
    await claim(t.base, 'other-mac');
    assert.deepEqual(await gone(t.srv, 1, one, two), [], '내 다른 Mac 이 와도 그대로');
    // 서버를 다시 켜도 기억해요
    again = createRoomServer({ rateLimit: false, serviceBots: true, pushRetryMs: [20], pushDeferMs: 250, ...opts });
    await new Promise((r) => again.server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${again.server.address().port}`;
    assert.deepEqual(await gone(again, 30, one, two), []);
    await claim(base);
    clock += 1000;
    await claim(base); // 켜져 있는 동안 몇 번을 와도
    assert.deepEqual(await gone(again, 25, one), [one.id], 'Mac 이 다시 왔다가 또 하루 꺼짐');
    for (let h = 0; h < 7; h++) { await claim(base); assert.deepEqual(await gone(again, 3, one), [], '붙었다 떨어지기를 되풀이'); }
    await claim(base);
    assert.deepEqual(await gone(again, 3, one), [one.id], '그래도 하루에 한 번은 알림');
  } finally { ws?.terminate(); await again?.close(); await t.stop(); }
});

test('하지 못했다는 알림: 둘러보기·기억 정리뿐이면 폰에 보내지 않고, 방해 금지로 보내지 않은 것은 알린 것으로 세지 않아요. Mac 이 돌아오며 정리된 것도 다음을 막지 않아요', async () => {
  let clock = Date.now();
  const f = fakePush();
  const t = await svcSetup(f, { clock: () => clock, svcTickMs: 1e9 });
  let ws;
  try {
    const phone = await svcPhone(t);
    const bot = await svcBotOf(t);
    ws = await socket(t.base, t.P.me.token);
    let inApp = 0;
    ws.on('message', (raw) => { if (JSON.parse(raw).kind === 'svc_run_expired') inApp += 1; });
    const gone = async (...kinds) => {
      clock += HOUR;
      f.sent.length = 0;
      for (const k of kinds) svcExpire(t, clock, bot, k);
      t.srv.svcTick(clock);
      await settle(60);
      return svcSent(f).length;
    };
    assert.equal(await gone('lookaround'), 0);
    assert.equal(await gone('upkeep', 'lookaround'), 0);
    assert.equal(inApp, 2, '켜져 있는 앱에는 지금처럼');
    await t.prefs(phone, { dnd: true });
    assert.equal(await gone('mention'), 0);
    await t.prefs(phone, { dnd: false });
    assert.equal(await gone('lookaround', 'webhook', 'upkeep'), 1, '시킨 일이 섞여 있으면 알림');
    assert.equal(await gone('mention'), 0);
    // Mac 이 돌아와 일을 받으러 온 그때 기한이 지난 것까지 정리돼요
    clock += 30 * HOUR;
    const claim = () => t.raw('POST', '/api/svc-bots/inbox/claim', { device: 'dev-mac-1', max: 1 }, t.P.me.token);
    await claim();
    clock += 30 * HOUR;
    f.sent.length = 0;
    svcExpire(t, clock, bot);
    await claim();
    await settle(60);
    assert.equal(svcSent(f).length, 1);
    clock += 30 * HOUR;
    assert.equal(await gone('schedule'), 1, '돌아온 뒤 다시 꺼졌으면 또 알림');
  } finally { ws?.terminate(); await t.stop(); }
});

test('하지 못했다는 알림을 아무 폰도 받지 못했으면 알린 것이 아니에요: 다음에 만료될 때 다시(그때마다 한 차례만). 한 폰이라도 받았으면 한 번으로 끝', async () => {
  let clock = Date.now();
  const f = fakePush();
  const t = await svcSetup(f, { clock: () => clock, svcTickMs: 1e9 });
  try {
    await svcPhone(t);
    const gone = async (bot, plan = [], want = 0, ms = want ? 60 : 160) => { // want: 와야 할 수(다 온 뒤 ms 만큼 더 오는지 봄)
      clock += HOUR;
      f.sent.length = 0;
      f.plan.ios = plan;
      svcExpire(t, clock, bot);
      t.srv.svcTick(clock);
      await until(() => svcSent(f).length >= want);
      await settle(ms);
      return svcSent(f).map((m) => m.token[0]).join('');
    };
    const FAIL = ['retry', 'retry', 'retry', 'retry'];
    const one = await svcBotOf(t, '하나');
    for (let i = 0; i < 3; i++) assert.equal(await gone(one, [...FAIL], 4), 'aaaa', '만료될 때마다 한 차례(처음과 다시 세 번)');
    assert.equal(await gone(one, ['retry', 'fail'], 2), 'aa');
    assert.equal(await gone(one, ['retry'], 2), 'aa', '푸시가 되살아나 다시 보낸 것이 닿음');
    assert.equal(await gone(one), '');
    // 다시 해 보는 동안 또 만료된 것은 겹쳐 보내지 않아요
    const two = await svcBotOf(t, '둘');
    assert.ok((await gone(two, [...FAIL], 1, 0)).length < 4, '아직 다시 해 보는 중');
    clock += HOUR;
    svcExpire(t, clock, two);
    t.srv.svcTick(clock);
    await until(() => svcSent(f).length >= 4);
    await settle(60);
    assert.equal(svcSent(f).length, 4);
    assert.equal(await gone(two, [], 1), 'a');
    // 폰이 둘: 하나만 받아도 알린 것
    await svcPhone(t, 'me', 'b');
    const three = await svcBotOf(t, '셋');
    assert.equal((await gone(three, ['fail', 'fail'], 2)).length, 2);
    assert.equal((await gone(three, ['ok', 'fail'], 2)).length, 2);
    assert.equal(await gone(three), '');
    // 앱을 다시 깔아 옛 토큰이 모두 거절됨: 새로 등록한 폰에는 다음에 와요
    const four = await svcBotOf(t, '넷');
    assert.equal((await gone(four, ['gone', 'gone'], 2)).length, 2);
    assert.equal(await gone(four), '', '받을 폰이 없는 동안');
    await svcPhone(t, 'me', 'c');
    assert.equal(await gone(four, [], 1), 'c');
    assert.equal(await gone(four), '');
  } finally { await t.stop(); }
});

test('폰 알림을 보내다 DB 오류가 나도 끝난 것으로 세요: 하지 못했다는 알림이 그 봇에서 멈춘 채 남지 않아요', async () => {
  let clock = Date.now();
  const f = fakePush();
  const t = await svcSetup(f, { clock: () => clock, svcTickMs: 1e9 });
  const loose = [];
  const onLoose = (e) => loose.push(e.message);
  process.on('unhandledRejection', onLoose);
  try {
    await svcPhone(t);
    const bot = await svcBotOf(t);
    const gone = async (plan = []) => {
      clock += HOUR;
      f.sent.length = 0;
      f.plan.ios = plan;
      svcExpire(t, clock, bot);
      t.srv.svcTick(clock);
      await settle(120);
      return svcSent(f).length;
    };
    // 쓸 수 없는 토큰을 지우지 못함
    t.db.exec("CREATE TRIGGER stuck BEFORE DELETE ON push_devices BEGIN SELECT RAISE(ABORT, 'disk'); END");
    assert.equal(await gone(['gone']), 1);
    assert.equal(await gone(['gone']), 1, '다음에 만료되면 다시');
    t.db.exec('DROP TRIGGER stuck');
    // 다시 보내려다 읽지 못함
    f.senders.ios.send = async (m) => { f.sent.push({ platform: 'ios', ...m }); t.db.exec('ALTER TABLE push_devices RENAME TO push_gone'); return { status: 'retry', reason: 'test' }; };
    assert.equal(await gone(), 1);
    t.db.exec('ALTER TABLE push_gone RENAME TO push_devices');
    f.senders.ios.send = async (m) => { f.sent.push({ platform: 'ios', ...m }); return { status: 'ok' }; };
    assert.equal(await gone(), 1);
    assert.equal(await gone(), 0, '받았으니 한 번으로 끝');
    assert.deepEqual(loose, []);
  } finally { process.off('unhandledRejection', onLoose); await t.stop(); }
});

test('봇을 다른 Mac 으로 옮기면 하지 못했다는 알림을 새로 세요. 앞 Mac 의 알림이 늦게 닿아도 새 Mac 의 첫 알림을 막지 않아요', async () => {
  let clock = Date.now();
  const f = fakePush();
  const t = await svcSetup(f, { clock: () => clock, svcTickMs: 1e9 });
  try {
    await svcPhone(t);
    const bot = await svcBotOf(t);
    const gone = async (ms = 60) => {
      clock += HOUR;
      f.sent.length = 0;
      svcExpire(t, clock, bot);
      t.srv.svcTick(clock);
      await settle(ms);
      return svcSent(f).length;
    };
    const edit = async (body) => assert.equal((await t.raw('PATCH', `/api/svc-bots/${bot.id}`, body, t.P.me.token)).status, 200);
    const cols = () => ({ ...t.db.prepare('SELECT away_told_at, host_seen_at FROM svc_bots WHERE id = ?').get(bot.id) });
    await t.raw('POST', '/api/svc-bots/inbox/claim', { device: 'dev-mac-1', max: 1 }, t.P.me.token);
    assert.equal(await gone(), 1);
    const was = cols();
    assert.ok(was.away_told_at && was.host_seen_at);
    await edit({ name: '새 이름', hostDevice: 'dev-mac-1' });
    assert.deepEqual(cols(), was, '같은 Mac 이면 그대로');
    assert.equal(await gone(), 0);
    await edit({ hostDevice: 'dev-mac-2', hostName: '새 Mac' });
    assert.deepEqual(cols(), { away_told_at: null, host_seen_at: null });
    assert.equal(await gone(), 1, '새 Mac 이 한 번도 오지 않고 꺼져 있음');
    assert.equal(await gone(), 0);
    // 옮기는 사이에 앞 Mac 의 알림을 다시 보내던 중이었음
    await edit({ hostDevice: 'dev-mac-1' });
    f.plan.ios = ['retry'];
    assert.equal(await gone(5), 1);
    await edit({ hostDevice: 'dev-mac-2' });
    await settle(60);
    assert.deepEqual([svcSent(f).length, cols().away_told_at], [2, null]);
    assert.equal(await gone(), 1);
  } finally { await t.stop(); }
});

test('보고 있는 그 봇·그 작업의 화면이면 그 폰에는 확인을 알리지 않아요. 다른 폰·다른 화면·다른 Mac 의 일·뒤로 간 앱에는 와요', async () => {
  const f = fakePush();
  const t = await svcSetup(f);
  let ws;
  try {
    const { P } = t;
    const looking = await svcPhone(t, 'me', 'a');
    await svcPhone(t, 'me', 'b');
    const mac = (await t.call('GET', '/api/me/devices', null, P.me.token)).devices.find((d) => d.current).id;
    const bot = await svcBotOf(t);
    const run = svcRunOf(t, bot);
    let turn = 0;
    const kinds = {
      svc: async () => { await svcMark(t, run, 'running'); await svcMark(t, run, 'needs_owner'); },
      agent: async (solo, kind = 'agent_needs_you') => { turn += 1; return t.raw('POST', '/api/me/agent-push', { kind, key: solo || `claude:s${turn}`, ai: 'claude', ...(kind === 'agent_done' ? { state: 'done' } : { need: 'approval' }) }, P.me.token); },
    };
    const sentTo = async (go, view) => {
      if (view) ws.send(JSON.stringify({ type: 'view', roomId: 0, ...view }));
      await settle(40);
      f.sent.length = 0;
      await go();
      await settle(160);
      return f.sent.map((m) => m.token[0]).sort().join('');
    };
    ws = await socket(t.base, looking);
    const seen = { mac, botId: bot.id };
    assert.equal(await sentTo(kinds.svc), 'ab', '옛 앱은 seeing 을 보내지 않아 지금처럼');
    assert.equal(await sentTo(kinds.svc, { seeing: seen }), 'b', '그 봇을 보고 있음');
    assert.equal(await sentTo(kinds.svc, { seeing: { ...seen, botId: bot.id + 1 } }), 'ab', '다른 봇');
    assert.equal(await sentTo(kinds.svc, { seeing: { ...seen, mac: 'f'.repeat(24) } }), 'ab', '다른 Mac 에 이어진 화면: 그 확인이 보이지 않음');
    assert.equal(await sentTo(kinds.svc, { seeing: seen, roomId: null, background: true }), 'ab', '앱이 뒤에 있음');
    assert.equal(await sentTo(kinds.svc, {}), 'ab', '화면을 나감');
    for (const bad of [null, 'x', [], { botId: bot.id }]) assert.equal(await sentTo(kinds.svc, { seeing: bad }), 'ab', JSON.stringify(bad));
    const task = (n) => ({ seeing: { mac, solo: `claude:t${n}` } });
    assert.equal(await sentTo(() => kinds.agent('claude:t1'), task(1)), 'b', '그 작업을 보고 있음');
    assert.equal(await sentTo(() => kinds.agent('claude:t1', 'agent_done')), 'b', '끝남도 그 화면에 보임');
    assert.equal(await sentTo(() => kinds.agent('claude:t2')), 'ab', '다른 작업');
    assert.equal(await sentTo(kinds.svc), 'ab', '작업을 보는 중에 온 봇의 확인');
    // 하지 못했다는 알림은 그 봇의 화면을 보고 있어도 와요
    assert.equal(await sentTo(async () => { svcExpire(t, Date.now(), bot); t.srv.svcTick(Date.now()); }, { seeing: seen }), 'ab');
  } finally { ws?.terminate(); await t.stop(); }
});

test('알림 방식 세 가지(모든 글·멘션만·알림 끔): 저장·옛 앱 호환·남의 설정 못 바꿈·폰 알림 거르기', async () => {
  const f = fakePush();
  const t = await setup([['a', '가온'], ['b', '나래'], ['c', '다온']], { push: f.senders });
  try {
    const { call, P, raw } = t;
    const phone = await t.phone('b', 'ios');
    await t.prefs(phone, { scope: 'all' });
    const r = await room(t, 'a', ['b', 'c']);
    await settle();
    f.sent.length = 0;
    const kinds = async (body, extra) => { const before = f.sent.length; await post(t, r, P.a.token, body, extra); await settle(); return f.sent.slice(before).map((s) => s.data.kind); };
    const set = (token, b) => call('PATCH', `/api/rooms/${r}/prefs`, b, token);
    // 기본은 모든 글
    assert.equal((await call('GET', '/api/rooms', null, P.b.token)).rooms.find((x) => x.id === r).mute, 'on');
    // 알림 끔: 응답·방 목록에 mute 'off', muted 도 참(옛 앱은 알림 끔으로 읽음)
    const off = await set(P.b.token, { mute: 'off' });
    assert.deepEqual(off.prefs, { favorite: false, muted: true, mute: 'off' });
    const listed = (await call('GET', '/api/rooms', null, P.b.token)).rooms.find((x) => x.id === r);
    assert.equal(listed.muted, true);
    assert.equal(listed.mute, 'off');
    // 알림 끔: 일반 글도 멘션도 폰으로 안 감
    assert.deepEqual(await kinds('조용히'), []);
    assert.deepEqual(await kinds('@나래 님', { mentions: [P.b.id] }), []);
    // 멘션만: 멘션은 감
    assert.equal((await set(P.b.token, { mute: 'mention' })).prefs.mute, 'mention');
    assert.deepEqual(await kinds('@나래 님 둘째', { mentions: [P.b.id] }), ['mention']);
    // 옛 앱의 muted:true 는 지금 방식을 이어가고(알림 끔이면 그대로), muted:false 는 모두 받음
    await set(P.b.token, { mute: 'off' });
    assert.equal((await set(P.b.token, { muted: true })).prefs.mute, 'off');
    assert.deepEqual((await set(P.b.token, { muted: false })).prefs, { favorite: false, muted: false, mute: 'on' });
    assert.equal(t.db.prepare('SELECT mute_off FROM room_prefs WHERE user_id = ? AND room_id = ?').get(P.b.id, r).mute_off, 0);
    // 앞 값이 꼬여(muted=0, mute_off=1) 있어도 모두 받음으로 읽고, 알림 끔 표시는 muted 일 때만 붙음
    t.db.prepare('UPDATE room_prefs SET muted = 0, mute_off = 1 WHERE user_id = ? AND room_id = ?').run(P.b.id, r);
    assert.equal((await call('GET', '/api/rooms', null, P.b.token)).rooms.find((x) => x.id === r).mute, 'on');
    await set(P.b.token, { mute: 'on' });
    // 모르는 방식은 거절
    assert.equal((await raw('PATCH', `/api/rooms/${r}/prefs`, { mute: 'quiet' }, P.b.token)).status, 400);
    // 내 설정만 바뀜: 다른 사람(a)의 값은 그대로, 방에 없는 사람은 못 바꿈
    await set(P.b.token, { mute: 'off' });
    assert.equal((await call('GET', '/api/rooms', null, P.a.token)).rooms.find((x) => x.id === r).mute, 'on');
    const out = (await call('POST', '/api/rooms', { title: '다른 방', visibility: 'private', ai: 'none', invite: [] }, P.a.token)).room.id;
    const denied = await raw('PATCH', `/api/rooms/${out}/prefs`, { mute: 'off' }, P.c.token);
    assert.ok(denied.status === 403 || denied.status === 404, `status ${denied.status}`);
    assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM room_prefs WHERE room_id = ?').get(out).n, 0);
  } finally { await t.stop(); }
});

test('알림 끔(키워드만) 방은 Mac 소켓 알림에 muteOff 가 붙는다', async () => {
  const t = await setup([['a', '가온'], ['b', '나래']]);
  let ws;
  try {
    const { call, P } = t;
    const r = await room(t, 'a', ['b']);
    await call('PATCH', `/api/rooms/${r}/prefs`, { mute: 'off' }, P.b.token);
    ws = await socket(t.base, P.b.token);
    const got = [];
    ws.on('message', (m) => got.push(JSON.parse(m)));
    await post(t, r, P.a.token, '@나래 님', { mentions: [P.b.id] });
    await until(() => got.some((m) => m.type === 'notify' && m.kind === 'mention'));
    const n = got.find((m) => m.type === 'notify' && m.kind === 'mention');
    assert.equal(n.muted, true);
    assert.equal(n.muteOff, true);
  } finally { ws?.close(); await t.stop(); }
});

test('옛 DB(mute_off 열이 없음)를 열면 열이 생기고 알림 끈 방은 멘션만으로 보인다', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const dir = mkdtempSync(join(tmpdir(), 'mute-off-'));
  const dbPath = join(dir, 'room.db');
  const a = await setup([['a', '가온'], ['b', '나래']], { dbPath });
  const r = await room(a, 'a', ['b']);
  await a.call('PATCH', `/api/rooms/${r}/prefs`, { muted: true }, a.P.b.token);
  const bId = a.P.b.id;
  await a.stop();
  const old = new DatabaseSync(dbPath);
  old.exec('ALTER TABLE room_prefs DROP COLUMN mute_off');
  old.close();
  const srv = createRoomServer({ rateLimit: false, dbPath });
  try {
    assert.ok(srv.db.prepare('PRAGMA table_info(room_prefs)').all().some((c) => c.name === 'mute_off'));
    const row = srv.db.prepare('SELECT muted, mute_off FROM room_prefs WHERE user_id = ? AND room_id = ?').get(bId, r);
    assert.deepEqual({ ...row }, { muted: 1, mute_off: 0 });
  } finally { srv.close(); }
});

test('시험 알림 POST /api/me/push/test: 이 폰(이 세션)에만 보내고, 알림 끔·등록 없음·Mac 세션·키 없음은 보내지 않으며 30초에 한 번', async () => {
  const f = fakePush();
  const t = await setup([['a', '가온']], { push: f.senders });
  try {
    const { P } = t;
    const mine = await t.phone('a', 'ios', IOS('a'));
    const other = await t.phone('a', 'android', ANDROID('b'));
    f.sent.length = 0;
    // Mac 세션은 거절
    assert.equal((await t.raw('POST', '/api/me/push/test', null, P.a.token)).error.code, 'not_mobile');
    // 이 폰에만, 대화 내용 없이 종류 문구로
    assert.deepEqual((await t.raw('POST', '/api/me/push/test', null, mine)).sent, true);
    await until(() => f.sent.length >= 1);
    await settle();
    assert.equal(f.sent.length, 1);
    assert.deepEqual([f.sent[0].token, f.sent[0].data.kind, f.sent[0].data.recipientId], [IOS('a'), 'test', P.a.id]);
    assert.equal(f.sent[0].body, '알림이 잘 와요.');
    assert.equal(f.sent[0].data.roomId, undefined);
    // 알림을 꺼 두면 보내지 않고 까닭을 알려 줌
    assert.equal((await t.prefs(other, { enabled: false })).status, 200);
    assert.deepEqual([(await t.raw('POST', '/api/me/push/test', null, other)).sent, (await t.raw('POST', '/api/me/push/test', null, other)).reason], [false, 'off']);
    // 등록이 없는 폰 세션
    const bare = await t.phone('a', null);
    assert.equal((await t.raw('POST', '/api/me/push/test', null, bare)).reason, 'no_device');
    await settle();
    assert.equal(f.sent.length, 1);
  } finally { await t.stop(); }
  // 요청 수 제한을 켜면 30초에 한 번
  const g = fakePush();
  const limited = await setup([['a', '가온']], { push: g.senders, rateLimit: true });
  try {
    const phone = await limited.phone('a', 'ios', IOS('c'));
    assert.equal((await limited.raw('POST', '/api/me/push/test', null, phone)).sent, true);
    const again = await limited.raw('POST', '/api/me/push/test', null, phone);
    assert.deepEqual([again.status, again.error?.code], [429, 'too_fast']);
  } finally { await limited.stop(); }
  const h = fakePush();
  const lost = await setup([['a', '가온']], { push: h.senders, rateLimit: true });
  try {
    const phone = await lost.phone('a', null);
    assert.equal((await lost.raw('POST', '/api/me/push/test', null, phone)).reason, 'no_device');
    assert.equal((await lost.raw('POST', '/api/me/push', { platform: 'ios', token: IOS('e') }, phone)).status, 200);
    assert.equal((await lost.raw('POST', '/api/me/push/test', null, phone)).sent, true, '다시 등록한 폰에는 바로 보내요');
  } finally { await lost.stop(); }
  // 발송 키가 없는 서버
  const none = await setup([['a', '가온']]);
  try {
    const phone = await none.phone('a', 'ios', IOS('d'));
    assert.equal((await none.raw('POST', '/api/me/push/test', null, phone)).reason, 'no_server');
  } finally { await none.stop(); }
});

test('내 에이전트 세션 알림 POST /api/me/agent-push: Mac 세션만, 본인 폰에만, 제목은 플랫폼 이름 · 세션 제목(한 줄 80자)·본문은 상태(내용 없음), 종류별 끄기·되풀이 막기·Mac 쓰는 중 미루기와 agent_seen', async (one) => {
  const defers = heldTimers(one, 250);
  const f = fakePush();
  const t = await setup([['a', '가온'], ['b', '나래']], { push: f.senders });
  let ws;
  try {
    const { P } = t;
    const phone = await t.phone('a', 'ios');
    await t.phone('b', 'android');
    const send = (body, token = P.a.token) => t.raw('POST', '/api/me/agent-push', body, token);
    const key = 'claude:3f2a9c1e-session';
    assert.equal((await send({ kind: 'agent_done', key, ai: 'claude', name: 'Claude Code', state: 'done' }, phone)).error.code, 'mac_only_push', '폰 세션은 보내지 못함');
    for (const b of [{ kind: 'agent_x', key, ai: 'claude' }, { kind: 'agent_done', key: '../etc', ai: 'claude', state: 'done' }, { kind: 'agent_done', key, ai: 'Claude!', state: 'done' },
      { kind: 'agent_done', key, ai: 'claude', state: 'nope' }, { kind: 'agent_needs_you', key, ai: 'claude', need: 'x' }, { kind: 'agent_done', key, ai: 'claude', name: 3, state: 'done' }, { kind: 'agent_done', key, ai: 'claude', title: ['x'], state: 'done' }]) {
      assert.equal((await send(b)).error.code, 'bad_request', JSON.stringify(b));
    }
    f.sent.length = 0;
    const longTitle = `배포\u200b 스크립트\n점검하고\u0007\ufeff ${'가'.repeat(100)}`;
    assert.equal((await send({ kind: 'agent_done', key, ai: 'claude', name: 'Claude\u202e Code', title: longTitle, state: 'done' })).queued, true);
    await until(() => f.sent.length === 1);
    const m = f.sent[0];
    assert.equal(m.token, IOS('a'), '보낸 사람 본인의 폰에만');
    const shownTitle = `배포 스크립트 점검하고 ${'가'.repeat(100)}`.slice(0, 80);
    assert.equal(m.title, shownTitle, '제목은 세션 제목만(플랫폼 이름 없음), 줄바꿈·제어·폭 없는 글자를 빼고 80자');
    assert.ok(!JSON.stringify(m.data).includes('배포'), '세션 제목은 알림 제목에만(data 에 없음)');
    assert.equal(m.body, '작업이 끝났어요');
    assert.equal(m.threadId, `agent-${key}`);
    assert.deepEqual([m.data.kind, m.data.solo, m.data.ai, m.data.state, m.data.roomId], ['agent_done', key, 'claude', 'done', undefined]);
    assert.match(m.data.mac, /^[0-9a-f]{24}$/, '알린 Mac 의 기기 번호');
    assert.equal((await send({ kind: 'agent_done', key, ai: 'claude', state: 'done' })).reason, 'repeat', '10초 안에 같은 알림은 하나만');
    f.sent.length = 0;
    await send({ kind: 'agent_needs_you', key, ai: 'codex', name: 'Codex', need: 'question' });
    await until(() => f.sent.length === 1);
    assert.deepEqual([f.sent[0].title, f.sent[0].body, f.sent[0].data.need], ['에이전트 작업', '답을 기다려요', 'question'], '세션 제목이 없으면 "에이전트 작업"(플랫폼 이름은 받아도 쓰지 않음)');
    // 종류별 끄기: 나를 기다림만 끄면 끝남은 그대로 옴
    await t.prefs(phone, { agentNeedsYou: false });
    assert.equal((await send({ kind: 'agent_needs_you', key: 'codex:other', ai: 'codex', need: 'approval' })).reason, 'off');
    f.sent.length = 0;
    assert.equal((await send({ kind: 'agent_done', key: 'codex:other', ai: 'codex', name: 'Codex', state: 'failed' })).queued, true);
    await until(() => f.sent.length === 1);
    assert.equal(f.sent[0].body, '작업을 끝내지 못했어요');
    // 영어 기기: 받는 기기의 언어로
    await t.raw('POST', '/api/me/push', { platform: 'ios', token: IOS('a'), lang: 'en' }, phone);
    f.sent.length = 0;
    await send({ kind: 'agent_done', key: 'cursor:c1', ai: 'cursor', name: 'Cursor', state: 'limit' });
    await until(() => f.sent.length === 1);
    assert.equal(f.sent[0].body, 'Stopped at the usage limit');
    assert.equal(f.sent[0].title, 'Agent task', '세션 제목이 없으면 받는 기기 언어의 대체 제목');
    f.sent.length = 0;
    await send({ kind: 'agent_done', key: 'cursor:c2', ai: 'cursor', name: 'Cursor', state: 'skipped' });
    await until(() => f.sent.length === 1);
    assert.equal(f.sent[0].body, 'Skipped this repeat', '되풀이를 건너뜀');
    // Mac 을 쓰는 중이면 미루고, 그사이 agent_seen 이 오면 버림. 오지 않으면 미룬 뒤에 감
    ws = await socket(t.base, P.a.token);
    ws.send(JSON.stringify({ type: 'active' }));
    await settle(40);
    f.sent.length = 0;
    await send({ kind: 'agent_done', key: 'kiro:k1', ai: 'kiro', name: 'Kiro', state: 'done' });
    await until(() => defers.size === 1, '미룸');
    await settle(40);
    assert.equal(f.sent.length, 0, '바로 가지 않음');
    assert.deepEqual(await send({ kind: 'agent_seen', key: 'kiro:k1' }), { status: 200, ok: true });
    defers.fire();
    await settle(60);
    assert.equal(f.sent.length, 0, 'Mac 에서 읽었으면 보내지 않음');
    ws.send(JSON.stringify({ type: 'active' }));
    await settle(40);
    await send({ kind: 'agent_done', key: 'kiro:k2', ai: 'kiro', name: 'Kiro', state: 'done' });
    await until(() => defers.size === 1, '미룸');
    await settle(40);
    assert.equal(f.sent.length, 0);
    defers.fire();
    await until(() => f.sent.length === 1);
    assert.equal(f.sent[0].data.solo, 'kiro:k2');
    assert.equal(f.sent[0].data.deferId, undefined, '안쪽 값은 싣지 않음');
    assert.equal(t.srv.agentWaitCount(), 0, '보낸 뒤 기다림 표가 비어요');
    // 미뤄 둔 사이에 알림을 끄면: 보내지 않고, 돌아온 기다림도 표에서 지워요(일찍 끝나도 남지 않게)
    ws.send(JSON.stringify({ type: 'active' }));
    await settle(40);
    f.sent.length = 0;
    await send({ kind: 'agent_done', key: 'kiro:k4', ai: 'kiro', name: 'Kiro', state: 'done' });
    await until(() => t.srv.agentWaitCount() === 1); // 알림은 요청 처리가 끝난 다음 차례에 정해요(queuePush)
    await t.prefs(phone, { agentDone: false });
    defers.fire();
    await settle(60);
    assert.deepEqual([f.sent.length, t.srv.agentWaitCount()], [0, 0], '끈 알림은 보내지 않고 기다림 표도 비움');
    await t.prefs(phone, { agentDone: true });
    // 방해 금지·알림 받는 시간 밖이면 에이전트 알림도 보내지 않음(PH-027, 채널 알림과 같은 판정이라 미루지도 않음)
    f.sent.length = 0;
    await t.prefs(phone, { dnd: true });
    assert.equal((await send({ kind: 'agent_done', key: 'kiro:k5', ai: 'kiro', name: 'Kiro', state: 'done' })).queued, true);
    await settle(100);
    assert.deepEqual([f.sent.length, t.srv.agentWaitCount(), defers.size], [0, 0, 0], '방해 금지 중에는 보내지 않고 미루지도 않음');
    await t.prefs(phone, { dnd: false });
    const hm = (ms) => new Date(ms).toISOString().slice(11, 16);
    await t.prefs(phone, { tz: 'UTC', hours: { mode: 'daily', start: hm(Date.now() + 3600e3), end: hm(Date.now() + 7200e3) } });
    assert.equal((await send({ kind: 'agent_done', key: 'kiro:k6', ai: 'kiro', name: 'Kiro', state: 'done' })).queued, true);
    await settle(100);
    assert.deepEqual([f.sent.length, t.srv.agentWaitCount(), defers.size], [0, 0, 0], '알림 받는 시간 밖이면 보내지 않음');
    await t.prefs(phone, { hours: { mode: 'off', start: '09:00', end: '18:00' } });
    // 알림을 모두 끄면 보내지 않음
    await t.prefs(phone, { enabled: false });
    assert.equal((await send({ kind: 'agent_done', key: 'kiro:k3', ai: 'kiro', state: 'done' })).reason, 'off');
    assert.ok(!f.sent.some((x) => x.platform === 'android'), '다른 사람의 폰에는 가지 않음');
  } finally {
    ws?.terminate();
    await t.stop();
  }
});

test('새 기기 로그인 요청: 쓰던 기기의 소켓에 바로 알리고 폰에는 푸시를 보내며, 끝나면 소켓에 끝났다고 알린다(QA MR-09·PA7-29)', async (t) => {
  const p = fakePush();
  const mails = [];
  const s = await setup([['a', '가온'], ['b', '나래']], { push: p.senders, accountRecoveryEnabled: true, publicEmailDomains: ['example.com'], mailer: { send: async (m) => mails.push(m) } });
  t.after(s.stop);
  const phone = await s.phone('b');
  const events = [];
  const mac = await socket(s.base, s.P.b.token);
  const other = await socket(s.base, s.P.a.token);
  t.after(() => { mac.close(); other.close(); });
  mac.on('message', (raw) => { const m = JSON.parse(raw); if (m.type === 'key.replacement') events.push(m); });
  other.on('message', (raw) => { if (JSON.parse(raw).type === 'key.replacement') events.push('남에게 감'); });
  const { e2ee, TEST_KDF_N } = await import('./support/client.js');
  const keys = (await e2ee.passwordBundle('next-password-test', { N: TEST_KDF_N })).upload;
  await s.raw('POST', '/api/password/recovery/start', { email: 'b@example.com' });
  const code = mails.at(-1).subject.match(/[0-9]{8}/)[0];
  const ask = (device) => s.raw('POST', '/api/password/recovery/device-request', { email: 'b@example.com', code, publicKey: keys.publicKey, signPublicKey: keys.signPublicKey, device });
  const first = await ask('모르는 iPhone');
  assert.equal(first.status, 200);
  await until(() => p.sent.length === 1 && events.length === 1);
  assert.deepEqual(events, [{ type: 'key.replacement', state: 'waiting', requestId: first.requestId }]);
  const [sent] = p.sent;
  assert.equal(sent.data.kind, 'device_request');
  assert.equal(sent.data.recipientId, s.P.b.id);
  assert.match(sent.body, /새 기기에서 로그인하려고 해요/);
  assert.ok(!JSON.stringify(sent).includes('모르는 iPhone') && !JSON.stringify(sent).includes(first.requestId), '새 기기가 댄 이름과 요청 번호는 푸시에 싣지 않음');
  // 같은 인증번호로 되풀이해도 푸시는 세 번까지. 소켓에는 앞 요청이 끝났다는 것과 새 요청이 가요.
  for (let i = 0; i < 4; i += 1) assert.equal((await ask('다른 기기')).status, 200);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(p.sent.length, 3);
  assert.deepEqual(events.slice(1, 3).map((m) => m.state), ['gone', 'waiting']);
  const last = events.at(-1);
  assert.equal(last.state, 'waiting');
  assert.equal((await s.raw('POST', '/api/me/key-replacement-reject', { requestId: last.requestId }, phone)).status, 200);
  await until(() => events.at(-1).state === 'rejected');
  assert.equal(events.at(-1).requestId, last.requestId);
  assert.ok(!events.includes('남에게 감'));
});

test('새 기기 로그인 요청의 푸시는 방해 금지면 보내지 않고, 알림 받는 시간 밖이어도 보내며, 미루는 사이 끝난 요청은 보내지 않는다', async (t) => {
  const p = fakePush();
  const mails = [];
  let skew = 0;
  const s = await setup([['a', '가온']], { push: p.senders, accountRecoveryEnabled: true, publicEmailDomains: ['example.com'], clock: () => Date.now() + skew, mailer: { send: async (m) => mails.push(m) } });
  t.after(s.stop);
  const phone = await s.phone('a');
  const { e2ee, TEST_KDF_N } = await import('./support/client.js');
  const keys = (await e2ee.passwordBundle('next-password-test', { N: TEST_KDF_N })).upload;
  const ask = async () => {
    skew += 61e3;
    await s.raw('POST', '/api/password/recovery/start', { email: 'a@example.com' });
    return s.raw('POST', '/api/password/recovery/device-request', { email: 'a@example.com', code: mails.at(-1).subject.match(/[0-9]{8}/)[0], publicKey: keys.publicKey, signPublicKey: keys.signPublicKey });
  };
  assert.equal((await s.prefs(phone, { dnd: true })).status, 200);
  assert.equal((await ask()).status, 200);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(p.sent.length, 0);
  const hour = new Date().getUTCHours();
  const hm = (h) => `${String((h + 24) % 24).padStart(2, '0')}:00`;
  assert.equal((await s.prefs(phone, { dnd: false, tz: 'UTC', hours: { mode: 'daily', start: hm(hour + 3), end: hm(hour + 5) } })).status, 200);
  assert.equal((await ask()).status, 200);
  await until(() => p.sent.length === 1);
  // Mac 을 쓰는 중이면 미뤘다가, 그사이 끝났으면 보내지 않아요.
  const mac = await socket(s.base, s.P.a.token);
  t.after(() => mac.close());
  mac.send(JSON.stringify({ type: 'active' }));
  await new Promise((r) => setTimeout(r, 30));
  const held = await ask();
  assert.equal((await s.raw('POST', '/api/me/key-replacement-reject', { requestId: held.requestId }, phone)).status, 200);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(p.sent.length, 1);
});

test('판정 알림도 미리보기 기기에는 풀 수 있게(previewVersion) 보내요: Mac 알림처럼 제목·메모가 보이게', async () => {
  const f = fakePush();
  const t = await setup([['a', '가온'], ['b', '나래']], {push:f.senders});
  try {
    const phone = await t.phone('a', 'android');
    await t.raw('POST', '/api/me/push', {platform:'android',token:ANDROID('a'),previewVersion:1}, phone);
    await t.prefs(phone, {deferToMac:false});
    const id = (await t.call('POST', '/api/rooms', { title: '판정', visibility: 'private', ai: 'claude', invite: [{ userId: t.P.b.id }] }, t.P.a.token)).room.id;
    await t.call.syncAll();
    await t.call('POST', `/api/rooms/${id}/join`, { role: '백엔드', ai: 'claude' }, t.P.b.token);
    const asked = await post(t, id, t.P.a.token, '@나래 가능한가요?', { kind: 'question', targetUserId: t.P.b.id, asAi: true, meta: { needsDecision: true } });
    assert.ok(asked.messages, JSON.stringify(asked).slice(0, 300));
    const q = asked.messages[0];
    const draft = await post(t, id, t.P.b.token, '가능해요.', { kind: 'ai_draft', asAi: true, parentId: q.id, meta: { title: '가능 여부' } });
    assert.ok(draft.messages, JSON.stringify(draft).slice(0, 300));
    const req = draft.messages.find((m) => m.kind === 'decision_request');
    assert.ok(req, JSON.stringify(draft).slice(0, 300));
    const dec = await t.call('POST', `/api/rooms/${id}/decisions`, { requestId: req.id, outcome: 'approve', note: '좋아요' }, t.P.b.token);
    assert.ok(dec.message, JSON.stringify(dec).slice(0, 300));
    await until(() => f.sent.some((m) => m.data.kind === 'decision'));
    const sent = f.sent.find((m) => m.data.kind === 'decision');
    assert.equal(sent.preview, true);
    assert.equal(sent.data.previewVersion, 1);
    assert.equal(sent.data.messageId, dec.message.id);
    assert.ok(!JSON.stringify(f.sent).includes('좋아요'));
  } finally {await t.stop();}
});

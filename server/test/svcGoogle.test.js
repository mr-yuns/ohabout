// 서비스 봇 v2 PR 12(서비스 봇 설계안 9절): Google(Gmail·Calendar) 연결의 서버 쪽(server/src/connectors/google.js + hookPresets/google.mjs).
// 서버는 Google 을 부르지 않아요. 토큰은 주인 Mac 키체인에만 있고, 새 메일·일정은 Mac 이 봉해 보내요. 여기서는:
//   이 Mac 의 로그인 알림(메일·이은 Mac·테스트 모드 7일 → 곧 끝남) · 다시 로그인 필요 상태 · 봇마다 Gmail·Calendar 켜기(기본 꺼짐, 실행 Mac 의 연결만, 보내기 동의)
//   · 규칙 모양(cleanGmailRule·cleanCalendarRule) · 봉한 새 메일 받기 → 대기열(서버는 풀지 못함, 평문 없음) · 실행 Mac 이 아니면 거절 · 멈춘 트리거·연결 끔
//   · 놓친 일정은 감사 기록만 · 고리 한도(같은 스레드 10분에 3번) · Mac 이 쓴 원본 답 결과 · 끊기 → 트리거 멈춤
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRoomServer } from '../src/server.js';
import { createGoogleProviders, GOOGLE_TESTING_MS } from '../src/connectors/google.js';
import { cleanCalendarRule, cleanGmailRule, calendarSkip, gmailRuleSkip } from '../src/hookPresets/google.mjs';
import { inboxContext, sealInbox, svcSecretRows } from '../src/svcSeal.js';
import { appClient } from './support/client.js';
import { decryptText, openKey } from './support/e2ee.mjs';

const DEVICE = 'mac-a';
const SEND = 'https://www.googleapis.com/auth/gmail.send';
const BASE_SCOPES = ['openid', 'email', 'https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.compose', 'https://www.googleapis.com/auth/calendar.readonly'];
let srv, call, dir, room, now;
const T = {};
const ID = {};
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 32);
const newId = () => crypto.randomBytes(16).toString('base64url');

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'svc-google-'));
  now = Date.now();
  srv = createRoomServer({
    dbPath: join(dir, 'rooms.db'), rateLimit: false, allowedDomain: 'example.com', serviceBots: true, svcConnectors: true, requestLog: 'all',
    publicUrl: 'https://ohabout.example.com', svcProviders: createGoogleProviders(), clock: () => now, svcTickMs: 3600e3,
  });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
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
  room = (await call('POST', '/api/rooms', { title: '메일 시험', visibility: 'private', ai: 'claude' }, T.me)).room.id;
  ID.bot = (await call('POST', '/api/svc-bots', { name: '메일 비서', handle: 'mail-aide', hostDevice: DEVICE }, T.me)).bot.id;
  ID.other = (await call('POST', '/api/svc-bots', { name: '다른 Mac 봇', handle: 'other-mac', hostDevice: 'mac-b' }, T.me)).bot.id;
  await call('PUT', `/api/rooms/${room}/svc-bots/mine`, { botId: ID.bot }, T.me);
});
after(async () => {
  await srv.close();
  rmSync(dir, { recursive: true, force: true });
});

const audits = (bot = ID.bot) => srv.db.prepare('SELECT action, source, ext_id, detail FROM svc_bot_audit WHERE bot_id = ? ORDER BY id').all(bot);
function onDisk(marker) {
  srv.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  return readdirSync(dir).filter((f) => f.startsWith('rooms.db')).some((f) => readFileSync(join(dir, f)).includes(Buffer.from(marker)));
}
/** Mac 이 하듯 내 공개 열쇠로 봉한 새 메일 */
function sealed(payload, botId = ID.bot) {
  const me = call.vault(T.me);
  const inboxId = newId();
  return { inboxId, sealed: sealInbox(payload, { userId: me.userId, publicKey: me.publicKey }, { botId, inboxId, at: now }) };
}
function openPayload(item) {
  const me = call.vault(T.me);
  const p = item.sealedPayload.split('.');
  const key = openKey(p.slice(2, 6).join('.'), me.privateKey, inboxContext(me.userId, item.botId, item.id, Number(p[1])));
  return JSON.parse(decryptText(key, p.slice(6).join('.'), { roomId: me.userId, kind: 'svc.inbox', keyVersion: item.botId }));
}
const mail = (o = {}) => ({ provider: 'gmail', device: DEVICE, thread: hash(o.thread || 't1'), extId: hash(o.id || newId()), event: 'mail', ...o.extra });
async function drain() {
  const out = [];
  for (let n = 0; n < 20; n++) {
    const { items } = await call('POST', '/api/svc-bots/inbox/claim', { device: DEVICE, max: 4 }, T.me);
    if (!items.length) return out;
    for (const i of items) { out.push(i); await call('POST', `/api/svc-bots/inbox/${i.id}/ack`, { device: DEVICE, result: 'done' }, T.me); }
  }
  return out;
}

test('규칙 모양: Gmail(검색·라벨·내 메일 빼기 기본 켬) · Calendar(곧 시작 분·초대·거르기)', () => {
  assert.deepEqual(cleanGmailRule({}), { query: '', labels: ['INBOX'], skipOwn: true });
  assert.deepEqual(cleanGmailRule({ query: 'from:ci@example.com subject:실패', labels: ['Label_1'], skipOwn: false }), { query: 'from:ci@example.com subject:실패', labels: ['Label_1'], skipOwn: false });
  assert.throws(() => cleanGmailRule({ body: 1 }), (e) => e.key === 'errors.hookUnknownField');
  assert.throws(() => cleanGmailRule({ query: 'x'.repeat(501) }), /500자/);
  assert.throws(() => cleanGmailRule({ labels: ['나쁜 라벨'] }), /라벨 값/);
  assert.deepEqual(cleanCalendarRule({}), { calendars: ['primary'], soon: true, minutes: 10, invites: false, attendeesOnly: false, acceptedOnly: false, onlineOnly: false, skipOwn: true });
  assert.throws(() => cleanCalendarRule({ minutes: 7 }), /5·10·15·30·60/);
  assert.throws(() => cleanCalendarRule({ soon: false, invites: false }), /하나는 켜/);
  assert.equal(gmailRuleSkip({ labels: ['INBOX'], skipOwn: true }, { labelIds: ['INBOX'], own: true }), 'own_action');
  assert.equal(gmailRuleSkip({ labels: ['INBOX'], skipOwn: false }, { labelIds: ['INBOX'], own: true }), '');
  assert.equal(gmailRuleSkip({ labels: ['INBOX'], query: 'x' }, { labelIds: ['INBOX'] }, { matchedQuery: false }), 'query');
  const mine = { organizer: { self: true }, attendees: [{ self: true, responseStatus: 'accepted' }, { email: 'a@x.com' }] };
  assert.equal(calendarSkip({ soon: true, invites: true, skipOwn: true }, mine, { kind: 'soon' }), '', '곧 시작 알림은 내 일정도 깨워요');
  assert.equal(calendarSkip({ soon: true, invites: true, skipOwn: true }, mine, { kind: 'invite' }), 'own_action');
  assert.equal(calendarSkip({ soon: true, onlineOnly: true }, mine, { kind: 'soon' }), 'online');
});

test('이 Mac 의 로그인 알림: 토큰 없이 메일·Mac·범위만, 테스트 모드면 7일 뒤 끝남(곧 끝남), 같은 Mac 은 고침', async () => {
  const r = await call('PUT', '/api/svc-connect/google', { device: DEVICE, deviceName: 'MacBook Pro', email: 'Kim@Example.com', scopes: BASE_SCOPES, testing: true, clientHint: '1234…apps.googleusercontent.com', loginAt: now }, T.me);
  assert.equal(r.status, 200);
  ID.conn = r.connection.id;
  assert.equal(r.connection.email, 'kim@example.com');
  assert.equal(r.connection.status, 'expiring', '테스트 모드는 7일마다 끊겨 곧 끝남');
  assert.equal(r.connection.expiresAt, new Date(now + GOOGLE_TESTING_MS).toISOString());
  assert.deepEqual(r.connection.google, { device: DEVICE, deviceName: 'MacBook Pro', testing: true, scopes: BASE_SCOPES, clientHint: '1234…apps.googleusercontent.com', loginAt: new Date(now).toISOString() });
  const again = await call('PUT', '/api/svc-connect/google', { device: DEVICE, deviceName: 'MacBook Pro', email: 'kim@example.com', scopes: BASE_SCOPES, testing: false, loginAt: now }, T.me);
  assert.equal(again.connection.id, ID.conn, '같은 Mac 이면 같은 연결');
  assert.equal(again.connection.status, 'ok');
  const all = await call('GET', '/api/svc-connect', null, T.me);
  const g = all.mine.find((c) => c.provider === 'google');
  assert.equal(g.google.deviceName, 'MacBook Pro', '설정 › 연결·폰이 이은 Mac 을 보여요');
  assert.equal(g.hasSecret, false, '서버에 비밀값이 없어요');
  assert.deepEqual(all.providers.filter((p) => ['google', 'gmail', 'calendar'].includes(p.id)).map((p) => p.id), ['google', 'gmail', 'calendar']);
  assert.equal((await call('PUT', '/api/svc-connect/google', { device: DEVICE, email: 'kim@example.com', scopes: ['https://evil.example.com/x'] }, T.me)).status, 400);
  assert.equal((await call('PUT', '/api/svc-connect/google', { device: '../x', email: 'kim@example.com', scopes: [] }, T.me)).status, 400);
});

test('봇마다 켜기: 기본 꺼짐 · 실행 Mac 의 연결만 · 보내기는 동의를 받은 로그인일 때만', async () => {
  assert.deepEqual((await call('GET', `/api/svc-bots/${ID.bot}/connectors`, null, T.me)).connectors, [], '처음에는 아무것도 켜져 있지 않아요');
  const other = await call('PUT', `/api/svc-bots/${ID.other}/connectors/gmail`, { connectionId: ID.conn }, T.me);
  assert.equal(other.status, 409);
  assert.equal(other.error?.code, 'google_other_mac');
  const on = await call('PUT', `/api/svc-bots/${ID.bot}/connectors/gmail`, { connectionId: ID.conn, scopes: [] }, T.me);
  assert.equal(on.status, 200);
  assert.equal(on.connector.status, 'ok');
  assert.deepEqual(on.connector.how, ['부를 수 없어요', '새 이메일이 오면 시작해요']);
  const send = await call('PUT', `/api/svc-bots/${ID.bot}/connectors/gmail`, { connectionId: ID.conn, scopes: ['send'] }, T.me);
  assert.equal(send.error?.code, 'google_scope_missing');
  assert.equal((await call('PUT', `/api/svc-bots/${ID.bot}/connectors/gmail`, { connectionId: ID.conn, scopes: ['delete'] }, T.me)).error?.code, 'bad_scopes');
  await call('PUT', '/api/svc-connect/google', { device: DEVICE, deviceName: 'MacBook Pro', email: 'kim@example.com', scopes: [...BASE_SCOPES, SEND], testing: false, loginAt: now }, T.me);
  assert.deepEqual((await call('PUT', `/api/svc-bots/${ID.bot}/connectors/gmail`, { connectionId: ID.conn, scopes: ['send'] }, T.me)).connector.scopes, ['send']);
  assert.equal((await call('PUT', `/api/svc-bots/${ID.bot}/connectors/calendar`, { connectionId: ID.conn, scopes: ['write'] }, T.me)).error?.code, 'google_scope_missing');
  assert.equal((await call('PUT', `/api/svc-bots/${ID.bot}/connectors/calendar`, { connectionId: ID.conn }, T.me)).status, 200);
  const g = await call('GET', `/api/svc-bots/${ID.bot}/google`, null, T.me);
  assert.deepEqual([g.gmail.flags, g.calendar.state, g.host, g.connections.length], [['send'], 'on', DEVICE, 1]);
  assert.equal((await call('GET', `/api/svc-bots/${ID.bot}/google`, null, T.peer)).status, 404, '남의 봇은 없는 봇');
});

test('봉한 새 메일 → 대기열(서버는 풀지 못하고 평문이 없음) · 실행 Mac 이 아니면 거절 · 트리거가 아니면 거절', async () => {
  const trig = await call('POST', `/api/svc-bots/${ID.bot}/triggers`, { kind: 'gmail', events: { query: 'subject:배포', labels: ['INBOX'] }, replySource: true, targetRoom: room }, T.me);
  assert.equal(trig.status, 200, JSON.stringify(trig));
  ID.trig = trig.trigger.id;
  assert.equal(trig.trigger.connectorId, ID.conn);
  const marker = `배포 실패 알림 ${newId()}`;
  const s = sealed({ source: 'gmail', kind: 'event', event: 'mail', text: marker, ref: { label: `메일 ‘${marker}’` } });
  const r = await call('POST', `/api/svc-bots/${ID.bot}/google/event`, { ...mail({ thread: 'thr-1' }), triggerId: ID.trig, ...s }, T.me);
  assert.equal(r.result, 'queued', JSON.stringify(r));
  const wrongMac = sealed({ text: 'x' });
  assert.equal((await call('POST', `/api/svc-bots/${ID.bot}/google/event`, { ...mail(), device: 'mac-b', triggerId: ID.trig, ...wrongMac }, T.me)).error?.code, 'not_host');
  assert.equal((await call('POST', `/api/svc-bots/${ID.bot}/google/event`, { ...mail(), triggerId: 999999, ...sealed({ text: 'x' }) }, T.me)).error?.code, 'bad_trigger');
  assert.equal((await call('POST', `/api/svc-bots/${ID.bot}/google/event`, { ...mail(), thread: 'not-a-hash', triggerId: ID.trig, ...sealed({ text: 'x' }) }, T.me)).error?.code, 'bad_ref');
  assert.equal((await call('POST', `/api/svc-bots/${ID.bot}/google/event`, { ...mail(), triggerId: ID.trig, inboxId: newId(), sealed: 'plain text' }, T.me)).error?.code, 'bad_sealed');
  const items = await drain();
  assert.equal(items.length, 1);
  const [it] = items;
  assert.deepEqual([it.kind, it.source, it.triggerId, it.roomId, it.askerId], ['ext', 'gmail', ID.trig, room, null], '주인이 부른 것이 아니라 이벤트(안전 모드)');
  assert.equal(it.ext.label, '메일 스레드', '서버에 보이는 곳 이름은 내용이 없는 낱말');
  assert.deepEqual(it.ext.l10n, { key: 'hooks.extLabel.mailThread', params: {} }, '화면이 보는 사람 언어로 다시 그릴 재료');
  assert.equal(openPayload(it).text, marker, '주인 열쇠로만 풀려요');
  assert.equal(onDisk(marker), false, '메일 내용은 서버 디스크에 없어요');
  assert.ok(audits().some((a) => a.action === 'ext_event' && a.source === 'gmail' && /^queued/.test(a.detail)));
});

test('같은 스레드는 10분에 3번까지(고리 한도, 넷째는 내 확인 필요로 봉한 채) · 놓친 일정은 감사 기록만', async () => {
  const results = [];
  for (let i = 0; i < 4; i++) results.push((await call('POST', `/api/svc-bots/${ID.bot}/google/event`, { ...mail({ thread: 'loop-thread' }), triggerId: ID.trig, ...sealed({ text: `회신 ${i}` }) }, T.me)).result);
  assert.deepEqual(results, ['queued', 'queued', 'queued', 'loop']);
  const asks = (await call('GET', '/api/svc-bots/ext-asks', null, T.me)).asks.filter((a) => a.provider === 'gmail');
  assert.equal(asks.length, 1);
  assert.equal(asks[0].reason, 'loop');
  await drain();
  const cal = await call('POST', `/api/svc-bots/${ID.bot}/triggers`, { kind: 'calendar', events: { minutes: 15 } }, T.me);
  assert.equal(cal.status, 200);
  ID.cal = cal.trigger.id;
  const missed = await call('POST', `/api/svc-bots/${ID.bot}/google/event`, { provider: 'calendar', device: DEVICE, thread: hash('ev1'), extId: hash('ev1'), event: 'soon', triggerId: ID.cal, missed: true }, T.me);
  assert.equal(missed.result, 'missed');
  assert.equal((await drain()).length, 0, '놓친 일정은 실행하지 않아요');
  assert.ok(audits().some((a) => a.source === 'calendar' && a.detail === 'missed:soon'));
});

test('이미 받은 요청 번호는 다시 받지 않아요: 끝나서 줄에서 지워진 것도, 한도에 걸려 확인을 기다리는 것도', async () => {
  const post = (s, thread) => call('POST', `/api/svc-bots/${ID.bot}/google/event`, { ...mail({ thread }), triggerId: ID.trig, ...s }, T.me);
  const s = sealed({ text: '한 번만' });
  assert.equal((await post(s, 'once')).result, 'queued');
  assert.equal((await drain()).length, 1);
  assert.equal((await post(s, 'once')).error?.code, 'bad_request_id');
  assert.equal((await drain()).length, 0);
  for (let i = 0; i < 2; i++) await post(sealed({ text: `회신 ${i}` }), 'once');
  const held = sealed({ text: '한도 밖' });
  assert.equal((await post(held, 'once')).result, 'loop');
  assert.equal((await post(held, 'once')).error?.code, 'bad_request_id');
  await drain();
});

test('멈춘 트리거·봇에서 끈 연결은 받지 않아요 · 원본 답 결과(초안)를 실행에 남겨요', async () => {
  await call('PATCH', `/api/svc-bots/${ID.bot}/triggers/${ID.trig}`, { state: 'paused' }, T.me);
  assert.equal((await call('POST', `/api/svc-bots/${ID.bot}/google/event`, { ...mail(), triggerId: ID.trig, ...sealed({ text: 'x' }) }, T.me)).result, 'paused');
  await call('PATCH', `/api/svc-bots/${ID.bot}/triggers/${ID.trig}`, { state: 'on' }, T.me);
  const r = await call('POST', `/api/svc-bots/${ID.bot}/google/event`, { ...mail({ thread: 'reply-thread' }), triggerId: ID.trig, ...sealed({ text: 'y' }) }, T.me);
  assert.equal(r.result, 'queued');
  const { items: [item] } = await call('POST', '/api/svc-bots/inbox/claim', { device: DEVICE }, T.me);
  assert.equal(item.runId, r.runId);
  const replyPath = `/api/svc-bots/runs/${r.runId}/local-reply`;
  assert.equal((await call('POST', replyPath, { state: 'sent', extId: hash('draft-1') }, T.me)).ok, true);
  assert.equal((await call('POST', replyPath, { state: 'failed', error: 'send' }, T.me)).error?.code, 'svc_reply_done');
  await call('POST', `/api/svc-bots/inbox/${item.id}/ack`, { device: DEVICE, result: 'done' }, T.me);
  assert.equal((await call('POST', replyPath, { state: 'sent', leaseToken: item.leaseToken }, T.me)).error?.code, 'lease_lost');
  const run = (await call('GET', `/api/svc-bots/${ID.bot}/runs?limit=50`, null, T.me)).runs.find((x) => x.id === r.runId);
  assert.equal(run.extReply.state ?? run.extReply, 'sent');
  assert.ok(audits().some((a) => a.action === 'ext_reply' && a.source === 'gmail' && a.detail === 'draft'));
  assert.equal((await call('POST', `/api/svc-bots/runs/${r.runId}/local-reply`, { state: 'sent' }, T.peer)).status, 404, '남의 실행은 못 고쳐요');
  assert.equal((await call('POST', `/api/svc-bots/runs/${r.runId}/local-reply`, { state: 'weird' }, T.me)).status, 400);
  await call('PUT', `/api/svc-bots/${ID.bot}/connectors/gmail`, { connectionId: ID.conn, state: 'off' }, T.me);
  assert.equal((await call('POST', `/api/svc-bots/${ID.bot}/google/event`, { ...mail(), triggerId: ID.trig, ...sealed({ text: 'z' }) }, T.me)).result, 'paused');
  await call('PUT', `/api/svc-bots/${ID.bot}/connectors/gmail`, { connectionId: ID.conn, state: 'on' }, T.me);
});

test('다시 로그인 필요(토큰 취소) → 켤 수 없고 칩이 빨강 · 다시 로그인하면 돌아와요 · 끊으면 트리거가 멈춰요', async () => {
  const bad = await call('POST', `/api/svc-connect/google/${ID.conn}/state`, { state: 'relogin', error: 'Google 로그인이 끝났어요(토큰 취소).' }, T.me);
  assert.equal(bad.connection.status, 'relogin');
  assert.equal(bad.connection.lastError, 'Google 로그인이 끝났어요(토큰 취소).', '기기가 보낸 글은 그대로');
  const k = (await call('GET', `/api/svc-bots/${ID.bot}/connectors`, null, T.me)).connectors.find((c) => c.provider === 'gmail');
  assert.equal(k.status, 'relogin');
  assert.equal((await call('PUT', `/api/svc-bots/${ID.bot}/connectors/calendar`, { connectionId: ID.conn, state: 'on' }, T.me)).error?.code, 'connection_not_ready');
  assert.ok(audits().some((a) => a.action === 'token_fail' && a.source === 'google'));
  assert.equal((await call('POST', `/api/svc-connect/google/${ID.conn}/state`, { state: 'relogin' }, T.me)).connection.lastError, 'Google 로그인이 끝났어요.', '글이 없으면 코드로 저장하고 ko 는 예전 글 그대로');
  assert.equal((await call('POST', `/api/svc-connect/google/${ID.conn}/state`, { state: 'relogin' }, T.peer)).status, 404);
  await call('PUT', '/api/svc-connect/google', { device: DEVICE, deviceName: 'MacBook Pro', email: 'kim@example.com', scopes: [...BASE_SCOPES, SEND], testing: false, loginAt: now }, T.me);
  assert.equal((await call('GET', `/api/svc-bots/${ID.bot}/connectors`, null, T.me)).connectors.find((c) => c.provider === 'gmail').status, 'ok');
  assert.equal((await call('DELETE', `/api/svc-connect/connections/${ID.conn}`, null, T.me)).deleted, true);
  const trigs = (await call('GET', `/api/svc-bots/${ID.bot}/triggers`, null, T.me)).triggers.filter((t) => ['gmail', 'calendar'].includes(t.kind));
  assert.ok(trigs.every((t) => t.state === 'paused'), '끊으면 그 연결의 트리거가 멈춰요');
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM svc_google_macs').get().n, 0, '이은 Mac 기록도 지워요');
  // 다른 계정으로 로그인하면 봇이 저절로 그 계정의 메일을 읽지 않아요(봇에서 [다시 연결]을 눌러야 해요)
  const login = (email) => call('PUT', '/api/svc-connect/google', { device: DEVICE, deviceName: 'MacBook Pro', email, scopes: [...BASE_SCOPES, SEND], testing: false, loginAt: now }, T.me);
  const states = async () => (await call('GET', `/api/svc-bots/${ID.bot}/triggers`, null, T.me)).triggers.filter((t) => ['gmail', 'calendar'].includes(t.kind)).map((t) => t.state);
  const other = await login('other@example.com');
  assert.equal(other.resumed, undefined);
  assert.ok((await call('GET', `/api/svc-bots/${ID.bot}/connectors`, null, T.me)).connectors.filter((c) => ['gmail', 'calendar'].includes(c.provider)).every((c) => c.gone && c.connectionId !== other.connection.id));
  assert.ok((await states()).every((s) => s === 'paused'));
  assert.equal((await call('DELETE', `/api/svc-connect/connections/${other.connection.id}`, null, T.me)).deleted, true);
  // 같은 Mac 에서 같은 계정으로 다시 로그인하면 켜 두었던 것과 자동 실행을 이어서 써요(MA6b-05)
  const back = await call('PUT', '/api/svc-connect/google', { device: DEVICE, deviceName: 'MacBook Pro', email: 'kim@example.com', scopes: [...BASE_SCOPES, SEND], testing: false, loginAt: now }, T.me);
  assert.ok(back.resumed?.length, JSON.stringify(back));
  const again = (await call('GET', `/api/svc-bots/${ID.bot}/connectors`, null, T.me)).connectors.find((c) => c.provider === 'gmail');
  assert.deepEqual([again.connectionId, again.state, again.status], [back.connection.id, 'on', 'ok']);
  // 끊지 않은 채 다른 계정을 알려 와도(옛 앱, 이 Mac 의 토큰만 없어짐) 같은 연결의 계정만 바꾸지 않아요: 앞 연결을 끊고 새로 만들어요
  assert.ok((await states()).some((s) => s === 'on'));
  const swap = await login('other@example.com');
  assert.notEqual(swap.connection.id, back.connection.id);
  assert.deepEqual([swap.connection.email, swap.resumed, swap.byAccount], ['other@example.com', undefined, true], '앱은 byAccount 가 없으면 옛 서버로 보고 스스로 꺼요');
  assert.ok((await states()).every((s) => s === 'paused'));
  const mine = (await call('GET', '/api/svc-connect', null, T.me)).mine.filter((c) => c.provider === 'google' && c.baseUrl === DEVICE);
  assert.deepEqual(mine.map((c) => [c.id, c.extAccount, c.bots]), [[swap.connection.id, 'other@example.com', 0]]);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM svc_google_macs').get().n, 1);
  const home = await login('kim@example.com');
  assert.ok(home.resumed?.length, '앞 계정으로 돌아오면 이어져요');
});

test('회사 Google: 관리자가 한 번 넣으면 같은 회사 사람만 받아 가요 · 비밀값은 잠겨 있고 목록에 없음 · 다른 도메인·구성원은 못 바꿈', async () => {
  const ID1 = '1234567890-abc.apps.googleusercontent.com';
  const SECRET = 'GOCSPX-company-secret-marker';
  const role = (email, n) => srv.db.prepare('UPDATE users SET org_admin = ? WHERE email = ?').run(n, email);
  role('me@example.com', 0); role('peer@example.com', 1);
  assert.equal((await call('GET', '/api/svc-connect', null, T.peer)).google.canSet, true, '앱 관리자가 아닌 회사 관리자도 정해요');
  role('peer@example.com', 0);
  const none = await call('GET', '/api/svc-connect', null, T.peer);
  assert.deepEqual(none.google, { org: 'example.com', set: false, testing: false, clientHint: '', canSet: false });
  assert.equal((await call('GET', '/api/svc-connect', null, T.me)).google.canSet, true);
  assert.equal((await call('POST', '/api/svc-connect/google/company/client', {}, T.peer)).error.code, 'no_google_company');
  assert.equal((await call('PUT', '/api/svc-connect/google/company', { clientId: ID1, clientSecret: SECRET }, T.peer)).status, 403);
  assert.equal((await call('PUT', '/api/svc-connect/google/company', { clientId: 'x', clientSecret: SECRET }, T.me)).status, 400);
  assert.equal((await call('PUT', '/api/svc-connect/google/company', { clientId: ID1, clientSecret: '' }, T.me)).status, 400);
  assert.equal((await call('PUT', '/api/svc-connect/google/company', { testing: true }, T.me)).status, 400, '아직 없는데 표시만 바꿀 수는 없어요');
  const set = await call('PUT', '/api/svc-connect/google/company', { clientId: ID1, clientSecret: SECRET, testing: true }, T.me);
  assert.deepEqual(set.google, { org: 'example.com', set: true, testing: true, clientHint: '123456…apps.googleusercontent.com', canSet: true });
  assert.ok(svcSecretRows(srv.db).some((r) => r.aad === 'svcgoogle:example.com'), '서버 열쇠를 바꿀 때 함께 다시 잠가요');
  const seen = await call('GET', '/api/svc-connect', null, T.peer);
  assert.equal(seen.google.set, true);
  assert.ok(!JSON.stringify(seen).includes(SECRET) && !JSON.stringify(seen).includes(ID1), '목록에는 값이 없어요');
  assert.ok(!seen.serverConnections.length && !seen.mine.some((c) => c.scope === 'server'), '남이 고를 수 있는 연결이 아니에요');
  assert.equal((await call('PUT', '/api/svc-connect/google/company', { testing: false }, T.me)).google.testing, false, '표시만 바꿔도 값은 그대로');
  const got = await call('POST', '/api/svc-connect/google/company/client', {}, T.peer);
  assert.deepEqual([got.clientId, got.clientSecret, got.testing], [ID1, SECRET, false]);
  assert.equal(onDisk(SECRET), false, '비밀값은 디스크에 잠겨 있어요');
  // 다른 회사(도메인) 사람과 공개 메일 사람에게는 없어요
  const peer = srv.db.prepare("SELECT id FROM users WHERE email = 'peer@example.com'").get().id;
  for (const email of ['peer@other.example', 'peer@gmail.com']) {
    srv.db.prepare('UPDATE users SET email = ? WHERE id = ?').run(email, peer);
    assert.equal((await call('GET', '/api/svc-connect', null, T.peer)).google.set, false);
    assert.equal((await call('POST', '/api/svc-connect/google/company/client', {}, T.peer)).error.code, 'no_google_company');
    assert.equal((await call('PUT', '/api/svc-connect/google/company', { clientId: ID1, clientSecret: SECRET }, T.peer)).status, 403);
  }
  srv.db.prepare("UPDATE users SET email = 'peer@example.com' WHERE id = ?").run(peer);
  assert.equal((await call('DELETE', '/api/svc-connect/google/company', null, T.peer)).status, 403);
  await call('PUT', '/api/svc-connect/google/company', { clientId: '9999999999-new.apps.googleusercontent.com', clientSecret: SECRET, testing: false }, T.me);
  assert.equal((await call('DELETE', '/api/svc-connect/google/company', null, T.me)).google.set, false);
  assert.equal((await call('DELETE', '/api/svc-connect/google/company', null, T.me)).google.set, false, '이미 없음');
  // 누가 넣고 바꾸고 지웠는지 남아요. 비밀값과 앱 번호는 남기지 않아요
  const log = srv.db.prepare("SELECT * FROM audit WHERE action LIKE 'org.google%' ORDER BY id").all();
  assert.deepEqual(log.map((x) => [x.action, x.actor_email, x.detail]), ['set', 'change', 'change', 'drop'].map((x) => [`org.google_${x}`, 'me@example.com', 'example.com']));
  assert.ok(!JSON.stringify(log).includes(SECRET) && !JSON.stringify(log).includes('googleusercontent'));
  assert.ok((await call('GET', '/api/admin/audit', null, T.me)).entries.every((x) => !x.action.startsWith('org.google')), '회사 안의 일은 앱 관리자 감사 기록에 싣지 않아요');
});

test('답장 초안까지(draft): 그 범위를 받은 로그인일 때만', async () => {
  const COMPOSE = 'https://www.googleapis.com/auth/gmail.compose';
  const login = (scopes) => call('PUT', '/api/svc-connect/google', { device: DEVICE, deviceName: 'MacBook Pro', email: 'kim@example.com', scopes, testing: false, clientHint: '', loginAt: now }, T.me);
  const c = (await login(BASE_SCOPES.filter((s) => s !== COMPOSE))).connection;
  const put = () => call('PUT', `/api/svc-bots/${ID.bot}/connectors/gmail`, { connectionId: c.id, scopes: ['draft'] }, T.me);
  const no = await put();
  assert.deepEqual([no.status, no.error.code], [409, 'google_scope_missing']);
  await login(BASE_SCOPES);
  assert.deepEqual((await put()).connector.scopes, ['draft']);
});

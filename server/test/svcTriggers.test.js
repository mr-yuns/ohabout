// 서비스 봇 v2 2단계(서비스 봇 설계안 9절 PR 2): 트리거 만들기·고치기·지우기(주인만), 멈춘 채 시작(템플릿·옮김·복사), 결과 올릴 방 확인,
// 웹훅 받기 /hooks/sb/:id — 서명 필수(범용 X-Ohabout-Signature, 깃헙·깃랩(토큰·서명 토큰)·지라 프리셋), 틀린 서명 401·본문 미보관, 같은 전달 24시간 거르기(재전송),
// 1MB 상한, 주소마다 분당 60번, 이벤트·브랜치 거르기, 그대로 올리기, 멈춤 202, 주인 공개 열쇠로 봉함(DB 파일·서버 기록에 평문 없음), 비밀값 돌리기,
// 예약 평가(놓친 회차 한 번만·건너뛰기·봇 멈춤), 멘션 트리거 멈춤, 봇·계정 삭제 정리.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRoomServer } from '../src/server.js';
import { Readable } from 'node:stream';
import { request } from 'node:http';
import { readHookBody } from '../src/svcTriggers.js';
import { GH_BODY_MAX } from '../src/connectors/github.js';
import { GL_BODY_MAX } from '../src/connectors/gitlab.js';
import { JIRA_BODY_MAX } from '../src/connectors/jira.js';
import { SLACK_BODY_MAX } from '../src/connectors/slack.js';
import { inboxContext } from '../src/svcSeal.js';
import WebSocket from 'ws';
import { appClient, openSocket } from './support/client.js';
import { sendSlowly } from './support/slowBody.mjs';
import { svcWorld } from './support/svcWorld.mjs';
import { decryptText, openKey } from './support/e2ee.mjs';

let srv, base, call, raw, dir;
const T = {};
const ID = {};
let room;
let fixedTime;
const now = () => fixedTime ?? Date.now();
const DEVICE = 'mac-a';
const logs = [];
const origLog = console.log;
const origErr = console.error;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'svc-triggers-'));
  console.log = (...a) => { logs.push(a.join(' ')); };
  console.error = (...a) => { logs.push(a.join(' ')); };
  srv = createRoomServer({ dbPath: join(dir, 'rooms.db'), rateLimit: false, allowedDomain: 'example.com', serviceBots: true, requestLog: 'all', publicUrl: 'https://ohabout.example.com', clock: now });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  call = appClient(raw);
  for (const [k, name] of [['me', '나주인'], ['peer', '이동료']]) await call('POST', '/api/signup', { email: `${k}@example.com`, name, password: `password-${k}-1` });
  T.me = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1' })).token;
  const pending = (await call('GET', '/api/admin/users', null, T.me)).users.find((u) => u.email === 'peer@example.com');
  assert.equal((await call('POST', `/api/admin/users/${pending.id}`, { status: 'active' }, T.me)).status, 200);
  T.peer = (await call('POST', '/api/login', { email: 'peer@example.com', password: 'password-peer-1' })).token;
  for (const u of (await call('GET', '/api/users?q=', null, T.me)).users) ID[u.email.split('@')[0]] = u.id;
  room = (await call('POST', '/api/rooms', { title: '트리거 시험', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }] }, T.me)).room.id;
  await call('POST', `/api/rooms/${room}/join`, { ai: 'claude', role: '개발' }, T.me);
  await call('POST', `/api/rooms/${room}/join`, { ai: 'codex', role: '기획' }, T.peer);
  ID.bot = (await call('POST', '/api/svc-bots', { name: '릴리스 봇', handle: 'release-bot', hostDevice: DEVICE }, T.me)).bot.id;
  assert.equal((await call('PUT', `/api/rooms/${room}/svc-bots/mine`, { botId: ID.bot }, T.me)).status, 200);
});
after(async () => {
  await srv.close();
  console.log = origLog;
  console.error = origErr;
  rmSync(dir, { recursive: true, force: true });
});

const hmacHex = (secret, body) => crypto.createHmac('sha256', secret).update(body).digest('hex');
async function post(url, body, headers = {}) {
  const path = new URL(url).pathname;
  const res = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body });
  return { status: res.status, ...(await res.json().catch(() => ({}))) };
}
// 범용 받기 서명(보안 검토 11번): 시각(X-Ohabout-Timestamp, 유닉스 초)을 넣은 "<시각>.<본문>" 의 HMAC
const genericSig = (secret, body, ts = String(Math.floor(now() / 1000))) => ({ 'X-Ohabout-Timestamp': ts, 'X-Ohabout-Signature': `sha256=${hmacHex(secret, `${ts}.${body}`)}` });
const signed = (hook, body, extra = {}) => post(hook.url, body, { ...genericSig(hook.secret, body), ...extra });
const mkTrigger = (body, token = T.me, bot = ID.bot) => call('POST', `/api/svc-bots/${bot}/triggers`, body, token);
const claim = (max = 4) => call('POST', '/api/svc-bots/inbox/claim', { device: DEVICE, max }, T.me);
async function drain() {
  const out = [];
  for (let n = 0; n < 50; n++) {
    const { items } = await claim();
    if (!items.length) return out;
    for (const i of items) {
      out.push(i);
      assert.equal((await call('POST', `/api/svc-bots/inbox/${i.id}/ack`, { device: DEVICE, result: 'done' }, T.me)).status, 200);
    }
  }
  return out;
}
// 주인 Mac 이 하듯 내 개인 열쇠로 봉한 본문을 풀어요(서버는 풀 수 없음). app/core/serviceBotInbox.mjs openInbox 와 같은 규칙.
function openPayload(item) {
  const me = call.vault(T.me);
  const p = item.sealedPayload.split('.');
  assert.equal(p.length, 9);
  assert.equal(p[0], 'i1');
  const key = openKey(p.slice(2, 6).join('.'), me.privateKey, inboxContext(me.userId, item.botId, item.id, Number(p[1])));
  return JSON.parse(decryptText(key, p.slice(6).join('.'), { roomId: me.userId, kind: 'svc.inbox', keyVersion: item.botId }));
}
// DB 파일(본 파일·WAL)과 서버 기록 전체에서 글자를 찾아요
function onDisk(marker) {
  srv.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  return readdirSync(dir).filter((f) => f.startsWith('rooms.db')).some((f) => readFileSync(join(dir, f)).includes(Buffer.from(marker)));
}
const inLogs = (marker) => logs.some((l) => l.includes(marker));

test('봇 쉬기 채널은 실행 Mac이 맡은 원문 웹훅 결과 한 건만 받아요', async () => {
  const device = 'raw-qa-mac';
  const channel = (await call('POST', '/api/rooms', { title: '원문 전달', visibility: 'private', ai: 'none', invite: [{ userId: ID.peer }] }, T.me)).room.id;
  await call('POST', `/api/rooms/${channel}/join`, { ai: 'none', role: '개발' }, T.me);
  await call('POST', `/api/rooms/${channel}/join`, { ai: 'none', role: '기획' }, T.peer);
  const bot = (await call('POST', '/api/svc-bots', { name: '원문 전달', handle: 'raw-qa', hostDevice: device }, T.me)).bot.id;
  const place = id => call('PUT', `/api/rooms/${channel}/svc-bots/mine`, { botId: id }, T.me);
  await place(bot);
  const make = action => mkTrigger({ kind: 'webhook', preset: 'generic', action, targetRoom: channel }, T.me, bot);
  const send = (input, token = T.me) => call('POST', `/api/rooms/${channel}/messages`, input, token);
  const claimRaw = async (trigger, text) => {
    await signed(trigger.hook, JSON.stringify({ text }));
    return (await call('POST', '/api/svc-bots/inbox/claim', { device, max: 1 }, T.me)).items[0];
  };
  const forwarding = await make('raw');
  const ai = await make('ai');
  const item = await claimRaw(forwarding, '원문 결과');
  const message = i => ({ kind: 'chat', asAi: true, body: '원문 결과', clientId: `svc-raw-${i.runId}`, meta: { svcBot: { id: bot, run: i.runId } }, svcRawLease: i.leaseToken });
  const input = message(item);
  assert.equal((await send({ kind: 'chat', asAi: true, body: '개인 봇' })).error.code, 'no_ai');
  assert.equal((await send({ ...input, svcRawLease: 'expired' })).error.code, 'lease_lost');
  assert.equal((await send({ ...input, clientId: 'second-result-001' })).error.code, 'no_ai');
  const wire = await call.content(T.me).seal('POST', `/api/rooms/${channel}/messages`, input);
  assert.equal((await raw('POST', `/api/rooms/${channel}/messages`, { ...wire, mentions: [ID.peer] }, T.me)).error.code, 'no_ai');
  assert.equal((await send(input, T.peer)).error.code, 'bad_svc_bot');
  fixedTime = Date.parse(item.leaseUntil) + 1;
  try { assert.equal((await send(input)).error.code, 'lease_lost'); } finally { fixedTime = undefined; }
  const accepted = await send(input);
  assert.equal(accepted.status, 200, JSON.stringify(accepted.error));
  assert.equal((await send(input)).messages[0].id, accepted.messages[0].id);
  assert.deepEqual(accepted.messages[0].meta.svcBot, { id: bot, name: '원문 전달', run: item.runId });
  assert.equal(JSON.stringify(accepted).includes(item.leaseToken), false);
  await call('POST', `/api/svc-bots/inbox/${item.id}/ack`, { device, leaseToken: item.leaseToken, result: 'done' }, T.me);
  const aiItem = await claimRaw(ai, 'AI 작업');
  await call('PATCH', `/api/svc-bots/${bot}/triggers/${ai.trigger.id}`, { action: 'raw' }, T.me);
  assert.equal((await send(message(aiItem))).error.code, 'no_ai', '대기열에 넣은 후 트리거 종류를 바꿔도 AI 작업의 권한은 그대로여야 해요.');
});

test('범용 웹훅: 만들면 받기 주소·비밀값을 한 번만 주고, 서명이 맞는 POST 는 주인 공개 열쇠로 봉해 대기열에 넣어요(평문은 DB·기록 어디에도 없음)', async () => {
  const made = await mkTrigger({ kind: 'webhook', targetRoom: room });
  assert.equal(made.status, 200, JSON.stringify(made.error));
  assert.match(made.hook.url, /^https:\/\/ohabout\.example\.com\/hooks\/sb\/[A-Za-z0-9_-]{43}$/);
  assert.match(made.hook.secret, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(made.trigger.state, 'on', '내가 직접 만든 것은 켜진 채');
  assert.equal(made.trigger.hook.preset, 'generic');
  assert.equal(made.trigger.hook.secret, undefined, '트리거에는 비밀값이 없음');
  ID.hook = made.hook;
  ID.hookTrigger = made.trigger.id;
  assert.ok(!onDisk(made.hook.secret), '비밀값은 서버 열쇠로 잠가 둠');
  assert.ok((await call('GET', `/api/svc-bots/${ID.bot}/triggers`, null, T.me)).triggers.every((t) => !JSON.stringify(t).includes(made.hook.secret)));
  const marker = `PLAINTEXT-MARKER-${crypto.randomBytes(6).toString('hex')}`;
  const body = JSON.stringify({ text: `배포 끝: ${marker}`, release: 'v1.2.3' });
  const got = await signed(ID.hook, body, { 'X-Ohabout-Delivery': 'd-1' });
  assert.equal(got.status, 202, JSON.stringify(got));
  assert.equal(got.queued, true);
  const { items } = await claim();
  assert.equal(items.length, 1);
  assert.deepEqual([items[0].kind, items[0].source, items[0].roomId, items[0].triggerId], ['webhook', 'webhook', room, ID.hookTrigger]);
  assert.equal(Date.parse(items[0].expiresAt) - Date.parse(items[0].createdAt), 24 * 3600e3, '24시간 기다림');
  assert.ok(!items[0].sealedPayload.includes(marker));
  const payload = openPayload(items[0]);
  assert.deepEqual(payload.body, { text: `배포 끝: ${marker}`, release: 'v1.2.3' });
  assert.deepEqual([payload.source, payload.event, payload.action, payload.headers['x-ohabout-delivery']], ['generic', 'generic', 'ai', 'd-1']);
  assert.equal(payload.headers['x-ohabout-signature'], undefined, '서명 머리는 넣지 않음');
  assert.ok(onDisk('release-bot'), '검사가 실제로 DB 파일을 읽음(평문인 봇 핸들은 보임)');
  assert.ok(!onDisk(marker), 'DB 파일·WAL 에 평문 없음');
  assert.ok(!inLogs(marker), '서버 기록에 평문 없음');
  assert.ok(inLogs('/hooks/sb/:id'), '요청 기록은 받기 주소를 가림');
  assert.ok(!inLogs(ID.hook.url.split('/').pop()), '받기 주소 번호도 기록에 없음');
  assert.equal((await call('POST', `/api/svc-bots/inbox/${items[0].id}/ack`, { device: DEVICE, result: 'done' }, T.me)).status, 200);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM svc_bot_inbox WHERE id = ?').get(items[0].id).n, 0, '받은 뒤 봉한 본문도 지움');
});

test('서명: 틀리거나 없거나 다른 비밀값이면 401, 없는 주소도 같은 401, 본문은 대기열·DB·기록에 남지 않고 감사 기록에는 크기만', async () => {
  const marker = `REJECTED-${crypto.randomBytes(6).toString('hex')}`;
  const body = JSON.stringify({ text: marker });
  for (const headers of [{}, { 'X-Ohabout-Signature': `sha256=${hmacHex('wrong-secret', body)}` }, { 'X-Ohabout-Signature': hmacHex(ID.hook.secret, body) }, { 'X-Ohabout-Secret': ID.hook.secret }]) {
    const r = await post(ID.hook.url, body, headers);
    assert.equal(r.status, 401, JSON.stringify(headers));
    assert.equal(r.error.code, 'bad_signature');
  }
  const unknown = await post(`https://x/hooks/sb/${'A'.repeat(43)}`, body, { 'X-Ohabout-Signature': `sha256=${hmacHex(ID.hook.secret, body)}` });
  assert.deepEqual([unknown.status, unknown.error.code], [401, 'bad_signature']);
  assert.equal((await post('https://x/hooks/sb/short', body)).status, 401);
  // 본문을 바꾸면 서명이 틀림
  assert.equal((await post(ID.hook.url, JSON.stringify({ text: 'x' }), { 'X-Ohabout-Signature': `sha256=${hmacHex(ID.hook.secret, body)}` })).status, 401);
  assert.equal((await claim()).items.length, 0, '대기열에 없음');
  assert.ok(!onDisk(marker));
  assert.ok(!inLogs(marker));
  const audit = (await call('GET', `/api/svc-bots/${ID.bot}/audit`, null, T.me)).entries.filter((a) => a.action === 'hook_reject');
  assert.equal(audit.length, 1, '서명 거절 기록은 봇마다 1분에 한 줄(보안 검토 7번)');
  assert.ok(audit.every((a) => /^signature:\d+$/.test(a.detail)), '감사 기록은 까닭과 크기만');
});

test('재전송: 같은 전달 번호나 같은 본문은 7일 안에 한 번만(200 duplicate), 7일이 지나면 지문을 잊어요', async () => {
  const body = JSON.stringify({ text: '같은 알림', n: 1 });
  assert.equal((await signed(ID.hook, body, { 'X-Ohabout-Delivery': 'dup-1' })).status, 202);
  const again = await signed(ID.hook, body, { 'X-Ohabout-Delivery': 'dup-1' });
  assert.deepEqual([again.status, again.duplicate], [200, true]);
  const newId = await signed(ID.hook, body, { 'X-Ohabout-Delivery': 'dup-2' });
  assert.equal(newId.duplicate, true, '전달 번호만 바꾼 재전송(본문이 같음)');
  const otherBody = await signed(ID.hook, JSON.stringify({ text: '다른 알림', n: 2 }), { 'X-Ohabout-Delivery': 'dup-1' });
  assert.equal(otherBody.duplicate, true, '같은 전달 번호');
  assert.equal((await drain()).length, 1);
  assert.ok(srv.db.prepare('SELECT key FROM svc_hook_seen').all().every((r) => /^[0-9a-f]{64}$/.test(r.key) && !r.key.includes('dup')), '지문은 받기 주소 비밀값의 HMAC');
  srv.svcTick(Date.now() + 25 * 3600e3);
  assert.ok(srv.db.prepare('SELECT COUNT(*) AS n FROM svc_hook_seen').get().n > 0, '하루 뒤에도 기억함(서명에 시각이 없는 출처의 재전송)');
  srv.svcTick(Date.now() + 7 * 24 * 3600e3 + 3600e3);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM svc_hook_seen').get().n, 0);
  assert.equal((await signed(ID.hook, body, { 'X-Ohabout-Delivery': 'dup-1' })).status, 202, '7일 뒤에는 다시 받음');
  await drain();
});

test('청크 본문은 경계값까지 받고, 초과 시 소켓을 닫지 않아 413 응답을 보낼 수 있다', async () => {
  const stream = (...chunks) => Readable.from(chunks.map(chunk => Buffer.from(chunk)), { autoDestroy: false });
  assert.equal((await readHookBody(stream('ab', 'cd'), 4)).toString(), 'abcd');
  const request = stream('ab', 'cde', 'f');
  try {
    assert.equal(await readHookBody(request, 4), null);
    assert.equal(request.destroyed, false);
    assert.equal((await Array.fromAsync(request)).map(chunk => chunk.toString()).join(''), 'f');
  } finally { request.destroy(); }
});

test('새 연결의 첫 요청도 선언한 길이가 상한을 넘으면 본문을 모두 기다리지 않고 413 사유를 전한다', async () => {
  const made = await mkTrigger({ kind: 'webhook' });
  const path = new URL(made.hook.url).pathname;
  await new Promise((resolve, reject) => {
    const req = request(base + path, { method: 'POST', agent: false, headers: { 'Content-Length': 1024 * 1024 + 1 } }, res => {
      const parts = [];
      res.on('data', part => parts.push(part));
      res.on('error', reject);
      res.on('end', () => {
        try {
          assert.equal(res.statusCode, 413);
          assert.equal(JSON.parse(Buffer.concat(parts)).error.code, 'too_large');
          resolve();
        } catch (err) { reject(err); } finally { req.destroy(); }
      });
    });
    req.setTimeout(5000, () => req.destroy(new Error('웹훅 상한 응답이 도착하지 않았어요.')));
    req.on('error', reject);
    req.write('x');
  });
});

test('조금 넘은 본문을 천천히 보내는 쪽도 연결 오류가 아니라 413 사유를 받아요(다 보낸 뒤 답을 읽는 보낸 쪽, WH-01)', async () => {
  const made = await mkTrigger({ kind: 'webhook' });
  const path = new URL(made.hook.url).pathname;
  const total = 1024 * 1024 + 200 * 1024;
  for (const chunked of [false, true]) {
    const got = await sendSlowly(srv.server.address().port, path, total, { chunked });
    assert.equal(got.error, undefined, `연결이 끊기지 않음(chunked ${chunked})`);
    assert.equal(got.sentAll, true);
    assert.match(got.text, /^HTTP\/1\.1 413 /);
    assert.match(got.text, /too_large/);
  }
  assert.equal((await call('DELETE', `/api/svc-bots/${ID.bot}/triggers/${made.trigger.id}`, null, T.me)).status, 200);
});

test('연결한 GitHub·GitLab·Jira·Slack 의 받기 주소도 길이를 알리지 않은(chunked) 큰 본문을 끊지 않고 413 사유를 보내요', async () => {
  const w = await svcWorld();
  try {
    await w.github();
    const [gitlab, jira, slack, bot] = [await w.gitlab(), await w.jira(), await w.slack(), await w.bot('봇', 'bot-a')];
    await w.put(bot, 'slack', { connectionId: slack });
    const over = 200 * 1024, port = w.srv.server.address().port;
    for (const [path, max] of [['/hooks/github-app', GH_BODY_MAX], [`/hooks/gitlab/${gitlab}`, GL_BODY_MAX], [`/hooks/jira/${jira}`, JIRA_BODY_MAX], [`/hooks/slack/${slack}/${bot}`, SLACK_BODY_MAX]]) {
      const got = await sendSlowly(port, path, max + over, { chunked: true });
      assert.deepEqual([path, got.error, got.sentAll, /^HTTP\/1\.1 413 /.test(got.text), got.text.includes('too_large')], [path, undefined, true, true, true]);
    }
  } finally { await w.close(); }
});

test('상한: 1MB 넘는 본문은 413, 주소마다 분당 60번을 넘으면 429', async () => {
  const big = JSON.stringify({ text: 'x'.repeat(1024 * 1024) });
  const r = await signed(ID.hook, big);
  assert.deepEqual([r.status, r.error?.code], [413, 'too_large']);
  const made = await mkTrigger({ kind: 'webhook' });
  const hook = made.hook;
  const codes = [];
  fixedTime = Date.now();
  try {
    for (let i = 0; i < 61; i++) codes.push((await signed(hook, JSON.stringify({ text: `한도 ${i}` }))).status);
  } finally {
    fixedTime = undefined;
  }
  assert.equal(codes.filter((c) => c === 202).length, 60);
  assert.equal(codes[60], 429);
  assert.equal((await post(hook.url, JSON.stringify({ text: '서명 없음' }))).status, 401, '서명 없는 요청은 한도와 상관없이 401');
  await drain();
  assert.equal((await call('DELETE', `/api/svc-bots/${ID.bot}/triggers/${made.trigger.id}`, null, T.me)).status, 200);
  assert.equal((await signed(hook, JSON.stringify({ text: '지운 뒤' }))).status, 401, '지운 트리거의 주소');
});

test('멈춤: 봇이나 트리거가 멈춰 있으면 202 로 받고 버려요(감사 기록), 다시 켜면 받아요', async () => {
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.bot}/triggers/${ID.hookTrigger}`, { state: 'paused' }, T.me)).status, 200);
  const r = await signed(ID.hook, JSON.stringify({ text: '트리거 멈춤' }));
  assert.deepEqual([r.status, r.ignored, r.reason], [202, true, 'paused']);
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.bot}/triggers/${ID.hookTrigger}`, { state: 'on' }, T.me)).status, 200);
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.bot}`, { state: 'paused' }, T.me)).status, 200);
  assert.equal((await signed(ID.hook, JSON.stringify({ text: '봇 멈춤' }))).ignored, true);
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.bot}`, { state: 'on' }, T.me)).status, 200);
  assert.equal((await claim()).items.length, 0);
  assert.ok((await call('GET', `/api/svc-bots/${ID.bot}/audit`, null, T.me)).entries.some((a) => a.action === 'hook_call' && a.detail.startsWith('202:paused')));
  assert.equal((await signed(ID.hook, JSON.stringify({ text: '다시 켬' }))).queued, true);
  await drain();
});

test('보내기 허용에 맞춘 멈춤(pausedBy consent): 켜 둔 것만 멈추고 까닭을 돌려주며, 허용하면 그렇게 멈춘 것만 다시 켜요. 사람이 끈 것은 그대로예요', async () => {
  const path = (id) => `/api/svc-bots/${ID.bot}/triggers/${id}`;
  const read = async (id) => (await call('GET', `/api/svc-bots/${ID.bot}/triggers`, null, T.me)).triggers.find((x) => x.id === id);
  const set = async (id, body) => { const r = await call('PATCH', path(id), body, T.me); return [r.status, r.trigger?.state, r.trigger?.pausedBy]; };
  const { id } = (await mkTrigger({ kind: 'schedule', schedule: { every: 'day', time: '09:00', tz: 'Asia/Seoul' } })).trigger;
  assert.deepEqual(await set(id, { state: 'paused', pausedBy: 'consent' }), [200, 'paused', 'consent']);
  const off = await read(id);
  assert.deepEqual([off.state, off.pausedBy, off.nextAt], ['paused', 'consent', null], '다른 기기에도 까닭이 보이고 다음 회차가 없어요');
  assert.deepEqual(await set(id, { state: 'on', pausedBy: 'consent' }), [200, 'on', undefined]);
  assert.ok((await read(id)).nextAt, '다시 켜면 다음 회차부터');
  assert.deepEqual(await set(id, { state: 'paused' }), [200, 'paused', undefined], '사람이 끔');
  assert.deepEqual(await set(id, { state: 'paused', pausedBy: 'consent' }), [200, 'paused', undefined], '사람이 끈 까닭을 덮지 않아요');
  assert.deepEqual(await set(id, { state: 'on', pausedBy: 'consent' }), [200, 'paused', undefined], '허용이 돌아와도 사람이 끈 것은 켜지 않아요');
  assert.deepEqual(await set(id, { state: 'on' }), [200, 'on', undefined]);
  await set(id, { state: 'paused', pausedBy: 'consent' });
  assert.deepEqual(await set(id, { state: 'on' }), [200, 'on', undefined], '사람이 직접 켬');
  assert.equal((await set(id, { state: 'paused', pausedBy: 'conn' }))[0], 400, '연결 까닭은 서버만 정해요');
  // 웹훅은 멈춘 동안 온 것을 버려요(사람이 멈춘 것과 같음)
  assert.deepEqual(await set(ID.hookTrigger, { state: 'paused', pausedBy: 'consent' }), [200, 'paused', 'consent']);
  assert.equal((await signed(ID.hook, JSON.stringify({ text: '허용 전' }))).reason, 'paused');
  assert.deepEqual(await set(ID.hookTrigger, { state: 'on', pausedBy: 'consent' }), [200, 'on', undefined]);
  await call('DELETE', path(id), null, T.me);
});

test('깃헙 프리셋: X-Hub-Signature-256, 이벤트 거르기·브랜치 거르기, 같은 X-GitHub-Delivery 는 한 번만', async () => {
  const made = await mkTrigger({ kind: 'webhook', preset: 'github', filter: { events: ['pull_request.opened', 'workflow_run.failed'], branches: ['main'] } });
  assert.equal(made.status, 200, JSON.stringify(made.error));
  const hook = made.hook;
  const gh = (event, body, delivery, secret = hook.secret) => post(hook.url, body, { 'X-GitHub-Event': event, 'X-GitHub-Delivery': delivery, 'X-Hub-Signature-256': `sha256=${hmacHex(secret, body)}` });
  const pr = JSON.stringify({ action: 'opened', repository: { full_name: 'owner/api' }, pull_request: { number: 7, title: '새 기능', html_url: 'https://github.com/owner/api/pull/7', base: { ref: 'main' } }, sender: { login: 'octocat' } });
  assert.equal((await gh('pull_request', pr, 'gh-1', 'wrong')).status, 401);
  const ok = await gh('pull_request', pr, 'gh-1');
  assert.equal(ok.status, 202, JSON.stringify(ok));
  assert.equal(ok.queued, true);
  assert.equal((await gh('pull_request', pr, 'gh-1')).duplicate, true);
  const issue = JSON.stringify({ action: 'opened', repository: { full_name: 'owner/api' }, issue: { number: 8, title: '버그', html_url: 'https://github.com/owner/api/issues/8' } });
  assert.deepEqual([(await gh('issues', issue, 'gh-2')).reason], ['event'], '고르지 않은 이벤트');
  const failOn = (branch) => JSON.stringify({ action: 'completed', repository: { full_name: 'owner/api' }, workflow_run: { name: 'CI', conclusion: 'failure', head_branch: branch, html_url: 'https://github.com/owner/api/actions/runs/1', pull_requests: [] } });
  assert.equal((await gh('workflow_run', failOn('feature/x'), 'gh-3')).reason, 'branch');
  assert.equal((await gh('workflow_run', failOn('main'), 'gh-4')).queued, true);
  // 거르기를 비운 받기 주소에도 GitHub 이 만들 때 보내는 확인 신호로는 깨어나지 않아요(MA6b-15)
  const any = (await mkTrigger({ kind: 'webhook', preset: 'github', filter: {} })).hook;
  const zen = JSON.stringify({ zen: 'Keep it logically awesome.', hook_id: 1, repository: { full_name: 'owner/api' } });
  const pong = await post(any.url, zen, { 'X-GitHub-Event': 'ping', 'X-GitHub-Delivery': 'gh-ping', 'X-Hub-Signature-256': `sha256=${hmacHex(any.secret, zen)}` });
  assert.deepEqual([pong.status, pong.ignored, pong.reason], [202, true, 'ping']);
  assert.equal((await post(hook.url, 'payload=%7B%7D', { 'Content-Type': 'application/x-www-form-urlencoded', 'X-GitHub-Event': 'ping', 'X-Hub-Signature-256': `sha256=${hmacHex(hook.secret, 'payload=%7B%7D')}` })).status, 415, '프리셋은 JSON 만');
  const items = await drain();
  assert.deepEqual(items.map((i) => openPayload(i).event), ['pull_request.opened', 'workflow_run.failed']);
  assert.equal(openPayload(items[0]).headers['x-github-event'], 'pull_request');
  assert.equal(items[0].source, 'github');
  assert.equal((await mkTrigger({ kind: 'webhook', preset: 'github', filter: { events: ['push'] } })).error?.code, 'bad_filter', '프리셋에 없는 이벤트');
  assert.equal((await mkTrigger({ kind: 'webhook', preset: 'generic', filter: { events: ['generic'] } })).error?.code, 'bad_filter');
});

test('깃랩 프리셋: X-Gitlab-Token, 서명 토큰(whsec_)은 webhook-signature 와 시각 ±5분, 재전송 거름', async () => {
  const plain = (await mkTrigger({ kind: 'webhook', preset: 'gitlab' })).hook;
  const mr = JSON.stringify({ object_kind: 'merge_request', project: { path_with_namespace: 'team/api' }, object_attributes: { iid: 3, action: 'open', title: 'MR', url: 'https://gitlab.example.com/team/api/-/merge_requests/3' }, user: { name: '김' } });
  assert.equal((await post(plain.url, mr, { 'X-Gitlab-Token': 'nope' })).status, 401);
  assert.equal((await post(plain.url, mr, { 'X-Gitlab-Token': plain.secret, 'X-Gitlab-Event-UUID': 'u-1' })).queued, true);
  assert.equal((await post(plain.url, mr, { 'X-Gitlab-Token': plain.secret, 'X-Gitlab-Event-UUID': 'u-1' })).duplicate, true);
  assert.equal((await post(plain.url, mr, { 'X-Gitlab-Token': plain.secret, 'X-Gitlab-Event-UUID': 'u-9' })).duplicate, true, '고정 토큰도 번호만 바꾼 재전송은 본문 지문으로 거름');
  const signing = `whsec_${crypto.randomBytes(32).toString('base64')}`;
  assert.equal((await mkTrigger({ kind: 'webhook', preset: 'github', secret: signing })).error?.code, 'bad_secret', '붙여 넣는 비밀값은 깃랩 서명 토큰만');
  const made = await mkTrigger({ kind: 'webhook', preset: 'gitlab', secret: signing });
  assert.equal(made.hook.secret, signing);
  const sign = (id, ts, body) => `v1,${crypto.createHmac('sha256', Buffer.from(signing.slice(6), 'base64')).update(`${id}.${ts}.${body}`).digest('base64')}`;
  const ts = String(Math.floor(Date.now() / 1000));
  assert.equal((await post(made.hook.url, mr, { 'webhook-id': 'w-1', 'webhook-timestamp': ts, 'webhook-signature': sign('w-1', ts, mr) })).queued, true);
  assert.equal((await post(made.hook.url, mr, { 'webhook-id': 'w-1', 'webhook-timestamp': ts, 'webhook-signature': sign('w-1', ts, mr) })).duplicate, true);
  const old = String(Math.floor(Date.now() / 1000) - 600);
  assert.equal((await post(made.hook.url, mr, { 'webhook-id': 'w-2', 'webhook-timestamp': old, 'webhook-signature': sign('w-2', old, mr) })).status, 401, '오래된 서명');
  assert.equal((await post(made.hook.url, mr, { 'X-Gitlab-Token': signing })).status, 401, '서명 토큰은 평문 비교를 받지 않음');
  const items = await drain();
  assert.deepEqual(items.map((i) => [i.source, openPayload(i).event]), [['gitlab', 'merge_request.open'], ['gitlab', 'merge_request.open']]);
});

test('브랜치 거르기: PR·MR 은 받는 브랜치로, 별표(release/*)는 GitHub 연결 규칙과 같게 맞춰요(MA6a-12)', async () => {
  const gh = (await mkTrigger({ kind: 'webhook', preset: 'github', filter: { events: ['pull_request.opened', 'issues.opened', 'workflow_run.failed'], branches: ['main', 'release/*'] } })).hook;
  let n = 0;
  const send = (event, value) => { const b = JSON.stringify(value); return post(gh.url, b, { 'X-GitHub-Event': event, 'X-GitHub-Delivery': `br-${++n}`, 'X-Hub-Signature-256': `sha256=${hmacHex(gh.secret, b)}` }); };
  const pr = (number, ref) => send('pull_request', { action: 'opened', repository: { full_name: 'acme/api' }, pull_request: { number, title: 't', base: { ref } }, sender: { login: 'kim' } });
  assert.equal((await pr(1, 'develop')).reason, 'branch', '다른 브랜치로 가는 PR');
  assert.equal((await pr(2, 'main')).queued, true);
  assert.equal((await pr(3, 'release/1.2')).queued, true, '별표');
  assert.equal((await pr(4, 'release/1.2/hot')).reason, 'branch', '별표 하나는 / 를 넘지 않음');
  assert.equal((await send('workflow_run', { action: 'completed', repository: { full_name: 'acme/api' }, workflow_run: { conclusion: 'failure', name: 'ci', head_branch: 'release/1.3' } })).queued, true);
  assert.equal((await send('issues', { action: 'opened', repository: { full_name: 'acme/api' }, issue: { number: 9, title: 'i' }, sender: { login: 'kim' } })).queued, true, '브랜치가 없는 이슈는 그대로');
  const gl = (await mkTrigger({ kind: 'webhook', preset: 'gitlab', filter: { branches: ['main'] } })).hook;
  const mr = (iid, target_branch, extra = {}) => { const b = JSON.stringify({ object_kind: 'merge_request', project: { path_with_namespace: 'team/api' }, object_attributes: { iid, action: 'open', title: 'MR', target_branch }, user: { name: '김' }, ...extra }); return post(gl.url, b, { 'X-Gitlab-Token': gl.secret, 'X-Gitlab-Event-UUID': `bg-${++n}` }); };
  assert.equal((await mr(1, 'develop')).reason, 'branch');
  assert.equal((await mr(2, 'main')).queued, true);
  await drain();
});

test('지라 프리셋: X-Hub-Signature, 같은 본문 재전송은 전달 번호가 달라도 거름', async () => {
  const hook = (await mkTrigger({ kind: 'webhook', preset: 'jira' })).hook;
  const body = JSON.stringify({ webhookEvent: 'jira:issue_created', issue: { key: 'SHOP-1', self: 'https://acme.atlassian.net/rest/api/2/issue/1', fields: { summary: '배포 실패', status: { name: '열림' } } } });
  const jira = (id, b = body, secret = hook.secret) => post(hook.url, b, { 'X-Atlassian-Webhook-Identifier': id, 'X-Hub-Signature': `sha256=${hmacHex(secret, b)}` });
  assert.equal((await jira('j-1', body, 'wrong')).status, 401);
  assert.equal((await jira('j-1')).queued, true);
  assert.equal((await jira('j-2')).duplicate, true, '번호만 바꾼 재전송');
  // 본문 시각(timestamp)이 7일보다 오래된 전달은 처음 보는 본문이어도 받지 않음
  const old = JSON.stringify({ timestamp: Date.now() - 8 * 24 * 3600e3, webhookEvent: 'jira:issue_created', issue: { key: 'SHOP-2', fields: { summary: '옛 알림' } } });
  const stale = await jira('j-3', old);
  assert.deepEqual([stale.status, stale.ignored, stale.reason], [202, true, 'stale']);
  const [item] = await drain();
  assert.equal(openPayload(item).event, 'issue_created');
});

test('그대로 올리기: 올릴 글이 없는 범용 본문(text 없음)은 받지 않고, 글이 되는 본문만 줄 세워요', async () => {
  const made = await mkTrigger({ kind: 'webhook', action: 'raw', targetRoom: room });
  assert.equal(made.trigger.action, 'raw');
  assert.equal((await signed(made.hook, JSON.stringify({ status: 'ok' }))).reason, 'nothing_to_post');
  assert.equal((await signed(made.hook, '그냥 글', { 'Content-Type': 'text/plain' })).reason, 'nothing_to_post');
  assert.equal((await signed(made.hook, JSON.stringify({ text: '빌드 #12 성공' }))).queued, true);
  const [item] = await drain();
  assert.equal(openPayload(item).action, 'raw');
  // 범용(AI)은 JSON 이 아닌 글도 받아요
  assert.equal((await signed(ID.hook, '로그 한 줄', { 'Content-Type': 'text/plain' })).queued, true);
  const [text] = await drain();
  assert.equal(openPayload(text).body, '로그 한 줄');
});

test('비밀값 돌리기: 새 비밀값을 한 번만 주고, 옛 비밀값의 서명은 바로 401', async () => {
  const rotated = await call('POST', `/api/svc-bots/${ID.bot}/triggers/${ID.hookTrigger}/rotate`, null, T.me);
  assert.equal(rotated.status, 200, JSON.stringify(rotated.error));
  assert.equal(rotated.hook.url, ID.hook.url, '주소는 그대로');
  assert.notEqual(rotated.hook.secret, ID.hook.secret);
  assert.equal((await signed(ID.hook, JSON.stringify({ text: '옛 비밀값' }))).status, 401);
  ID.hook = rotated.hook;
  assert.equal((await signed(ID.hook, JSON.stringify({ text: '새 비밀값' }))).queued, true);
  await drain();
  assert.ok((await call('GET', `/api/svc-bots/${ID.bot}/audit`, null, T.me)).entries.some((a) => a.action === 'rotate'));
  assert.ok((await call('GET', `/api/svc-bots/${ID.bot}/triggers`, null, T.me)).triggers.find((t) => t.id === ID.hookTrigger).hook.rotatedAt);
  assert.equal((await call('POST', `/api/svc-bots/${ID.bot}/triggers/${ID.hookTrigger}/rotate`, null, T.peer)).status, 404, '남의 봇');
});

test('트리거 권한·확인: 남은 보지도 만들지도 못하고, 결과 올릴 방은 봇이 놓인 곳만, 템플릿·옮김·복사는 멈춘 채, 멘션은 봇마다 하나', async () => {
  assert.equal((await call('GET', `/api/svc-bots/${ID.bot}/triggers`, null, T.peer)).status, 404);
  assert.equal((await mkTrigger({ kind: 'webhook' }, T.peer)).status, 404);
  const other = (await call('POST', '/api/rooms', { title: '봇 없는 채널', visibility: 'private', ai: 'claude' }, T.me)).room.id;
  assert.equal((await mkTrigger({ kind: 'webhook', targetRoom: other })).error?.code, 'svc_bot_not_placed');
  assert.equal((await mkTrigger({ kind: 'nope' })).error?.code, 'bad_kind');
  assert.equal((await mkTrigger({ kind: 'webhook', preset: 'slack' })).error?.code, 'bad_preset');
  assert.equal((await mkTrigger({ kind: 'schedule', schedule: { every: 'day', time: '09:00', tz: 'Asia/Seoul' }, preset: 'github' })).error?.code, 'bad_preset');
  for (const origin of ['template', 'moved', 'copy']) {
    const t = await mkTrigger({ kind: 'schedule', origin, state: 'on', schedule: { every: 'day', time: '09:00', tz: 'Asia/Seoul' } });
    assert.deepEqual([t.trigger.state, t.trigger.origin, t.trigger.nextAt], ['paused', origin, null], origin);
    const on = await call('PATCH', `/api/svc-bots/${ID.bot}/triggers/${t.trigger.id}`, { state: 'on' }, T.me);
    assert.ok(Date.parse(on.trigger.nextAt) > Date.now(), '켜면 다음 회차를 계산');
    assert.equal((await call('DELETE', `/api/svc-bots/${ID.bot}/triggers/${t.trigger.id}`, null, T.me)).status, 200);
  }
  const mention = await mkTrigger({ kind: 'mention' });
  assert.equal(mention.status, 200);
  assert.equal((await mkTrigger({ kind: 'mention' })).error?.code, 'svc_mention_exists');
  assert.equal((await mkTrigger({ kind: 'mention', targetRoom: room })).error?.code, 'svc_mention_exists');
  // 지시문(잠긴 값)은 판 번호로
  const sealed = 's1.svctrig.1.v1.A.B.C.v1.D.E';
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.bot}/triggers/${mention.trigger.id}`, { sealed, baseRev: 0 }, T.me)).trigger.rev, 1);
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.bot}/triggers/${mention.trigger.id}`, { sealed, baseRev: 0 }, T.me)).error?.code, 'stale');
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.bot}/triggers/${mention.trigger.id}`, { sealed: 's1.svcbot.2.v1.A.B.C.v1.D.E', baseRev: 1 }, T.me)).error?.code, 'bad_sealed');
  // 멘션 트리거를 멈추면 멈춘 봇처럼 부를 수 없어요
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.bot}/triggers/${mention.trigger.id}`, { state: 'paused' }, T.me)).status, 200);
  assert.equal((await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '부르기', meta: { svcMentions: [ID.bot] } }, T.me)).error?.code, 'ai_mention_unavailable');
  assert.equal((await claim()).items.length, 0);
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.bot}/triggers/${mention.trigger.id}`, { state: 'on' }, T.me)).status, 200);
  assert.equal((await call('POST', `/api/rooms/${room}/messages`, { kind: 'chat', body: '부르기', meta: { svcMentions: [ID.bot] } }, T.me)).status, 200);
  const [item] = await drain();
  assert.equal(item.triggerId, mention.trigger.id);
  // 방의 봇 목록에는 트리거 요약만(받기 주소·지시문 없음)
  const listed = (await call('GET', `/api/rooms/${room}/svc-bots`, null, T.peer)).bots.find((b) => b.id === ID.bot);
  assert.ok(listed.triggers.some((t) => t.kind === 'webhook' && t.preset === 'github'));
  assert.ok(!JSON.stringify(listed).includes('/hooks/sb/') && !JSON.stringify(listed).includes('svctrig'));
});

test('두 Mac이 같은 트리거를 편집하면 먼저 저장한 예약을 보호하고 최신 판에서 다시 저장할 수 있어요', async () => {
  const basePath = `/api/svc-bots/${ID.bot}/triggers`;
  const pathOf = (trigger) => `${basePath}/${trigger.id}`;
  const second = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1' })).token;
  assert.ok(second && second !== T.me);
  const scheduleAt = (time) => ({ every: 'day', time, tz: 'Asia/Seoul' });
  const made = await mkTrigger({ kind: 'schedule', state: 'paused', schedule: scheduleAt('09:00') });
  assert.equal(made.status, 200);
  const first = made.trigger;
  try {
    const otherView = (await raw('GET', basePath, null, second)).triggers.find((t) => t.id === first.id);
    const newer = await call('PATCH', pathOf(first), { schedule: scheduleAt('10:00'), configVersion: first.configVersion }, T.me);
    assert.equal(newer.status, 200);

    const stale = await raw('PATCH', pathOf(first), { schedule: scheduleAt('11:00'), configVersion: otherView.configVersion }, second);
    assert.equal(stale.status, 409);
    assert.equal(stale.error.code, 'stale');
    const saved = (await raw('GET', basePath, null, second)).triggers.find((t) => t.id === first.id);
    assert.equal(saved.schedule.cron, '0 10 * * *');
    assert.equal(saved.rev, first.rev, '봉한 값의 판 번호는 그대로');
    const retried = await raw('PATCH', pathOf(first), { missed: 'skip', configVersion: saved.configVersion }, second);
    assert.equal(retried.status, 200);
    assert.equal(retried.trigger.missed, 'skip');
    assert.equal(retried.trigger.schedule.cron, '0 10 * * *');
  } finally {
    await call('DELETE', pathOf(first), null, T.me);
  }
});

for (const kind of ['schedule', 'webhook']) {
  test(`생성 응답 유실 뒤 ${kind} 트리거를 다시 보내도 한 번만 만들어요`, async () => {
    const path = `/api/svc-bots/${ID.bot}/triggers`;
    const creationId = crypto.randomUUID();
    const body = kind === 'schedule'
      ? { kind, creationId, state: 'paused', schedule: { every: 'day', time: '11:30', tz: 'Asia/Seoul' } }
      : { kind, creationId, state: 'paused' };
    const list = async () => (await raw('GET', path, null, T.me)).triggers;
    const beforeIds = new Set((await list()).map((t) => t.id));
    try {
      // 서버가 응답을 시작한 뒤 본문을 잃은 호출을 재현해요. 앱은 첫 응답의 트리거 번호를 받지 못합니다.
      const interrupted = await fetch(base + path, { method: 'POST', headers: { Authorization: `Bearer ${T.me}`, 'Content-Type': 'application/json', 'X-Room-Proto': '3' }, body: JSON.stringify(body) });
      assert.equal(interrupted.status, 200);
      await interrupted.body.cancel();
      const received = await raw('POST', path, body, T.me);
      assert.equal(received.status, 200);
      const created = (await list()).filter((t) => !beforeIds.has(t.id));
      assert.equal(created.length, 1);
      assert.equal(received.trigger.id, created[0].id);
      assert.equal(received.replayed, true);
      assert.equal(Object.hasOwn(received, 'hook'), false, '웹훅 비밀값을 다시 내보내지 않아요');
      if (kind === 'webhook') assert.ok(received.trigger.hook.url);

      const separate = await raw('POST', path, { ...body, creationId: crypto.randomUUID() }, T.me);
      assert.notEqual(separate.trigger.id, received.trigger.id, '새 폼으로 만든 같은 설정은 별개예요');
      if (kind === 'webhook') assert.ok(separate.hook.secret, '새로 만들 때만 비밀값을 받음');
    } finally {
      for (const trigger of await list()) if (!beforeIds.has(trigger.id)) await call('DELETE', `${path}/${trigger.id}`, null, T.me);
    }
  });
}

test('예약: 서버가 사흘 꺼져 있어도 놓친 회차는 한 번만(missed once), 건너뛰기(skip)는 늦은 회차를 버리고, 봇이 멈춰 있으면 돌리지 않아요', async () => {
  // 지금에서 12시간쯤 떨어진 정각으로 잡아요. 정한 시각에서 10분 안이면 "제때"라 건너뛰기도 돌아서, 09:00 으로 두면 오전 9시~9시 10분에만 실패했어요.
  const hour = (new Date(Date.now() + 9 * 3600e3).getUTCHours() + 12) % 24;
  const sched = { every: 'day', time: `${String(hour).padStart(2, '0')}:00`, tz: 'Asia/Seoul' };
  const once = (await mkTrigger({ kind: 'schedule', schedule: sched, targetRoom: room })).trigger;
  const skip = (await mkTrigger({ kind: 'schedule', schedule: sched, missed: 'skip' })).trigger;
  assert.deepEqual(once.schedule, { cron: `0 ${hour} * * *`, tz: 'Asia/Seoul' });
  assert.equal(new Date(once.nextAt).getUTCHours(), (hour + 15) % 24, '한국 시각은 UTC 보다 9시간 빨라요');
  assert.equal((await mkTrigger({ kind: 'schedule', schedule: { cron: '* * * * *', tz: 'UTC' } })).error?.code, 'schedule_too_often');
  // 사흘 전 회차로 되돌려 서버가 꺼져 있었던 것처럼
  const threeDaysAgo = Date.parse(once.nextAt) - 3 * 86400e3;
  srv.db.prepare('UPDATE svc_bot_triggers SET next_at = ? WHERE id IN (?, ?)').run(threeDaysAgo, once.id, skip.id);
  srv.svcTick();
  const items = await drain();
  assert.equal(items.length, 1, '놓친 회차 셋 가운데 한 번만, 건너뛰기는 0번');
  assert.equal(items[0].triggerId, once.id);
  assert.deepEqual([items[0].kind, items[0].source, items[0].roomId], ['schedule', 'schedule', room]);
  const payload = openPayload(items[0]);
  assert.equal(payload.missed, true);
  assert.equal(Date.parse(payload.slot) > threeDaysAgo, true, '가장 최근 회차');
  const after = (await call('GET', `/api/svc-bots/${ID.bot}/triggers`, null, T.me)).triggers;
  for (const id of [once.id, skip.id]) assert.ok(Date.parse(after.find((t) => t.id === id).nextAt) > Date.now(), '다음 회차로 넘어감');
  assert.ok(after.find((t) => t.id === once.id).lastAt);
  const audit = (await call('GET', `/api/svc-bots/${ID.bot}/audit`, null, T.me)).entries;
  assert.ok(audit.some((a) => a.action === 'skip' && a.detail === 'missed' && a.extId === String(skip.id)));
  // 제때(10분 안) 온 회차는 건너뛰기여도 돌아요
  srv.db.prepare('UPDATE svc_bot_triggers SET next_at = ? WHERE id = ?').run(Date.now() - 60e3, skip.id);
  srv.svcTick(Date.parse(after.find((t) => t.id === skip.id).nextAt) + 30e3);
  assert.equal((await drain()).filter((i) => i.triggerId === skip.id).length, 1);
  // 봇이 멈춰 있으면 돌리지 않고 다음 회차로
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.bot}`, { state: 'paused' }, T.me)).status, 200);
  srv.db.prepare('UPDATE svc_bot_triggers SET next_at = ? WHERE id = ?').run(Date.now() - 60e3, once.id);
  srv.svcTick();
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM svc_bot_inbox WHERE trigger_id = ? AND state = 'queued'").get(once.id).n, 0);
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.bot}`, { state: 'on' }, T.me)).status, 200);
  // 트리거를 끄면 next_at 이 비고, 켜면 지금부터 다시
  const off = await call('PATCH', `/api/svc-bots/${ID.bot}/triggers/${once.id}`, { state: 'paused' }, T.me);
  assert.equal(off.trigger.nextAt, null);
  // 봇을 방에서 빼면 그 방으로 올리던 트리거는 봇 화면에만
  assert.equal((await call('DELETE', `/api/rooms/${room}/svc-bots/${ID.bot}`, null, T.me)).status, 200);
  assert.equal((await call('GET', `/api/svc-bots/${ID.bot}/triggers`, null, T.me)).triggers.find((t) => t.id === once.id).targetRoom, null);
  assert.equal((await call('PUT', `/api/rooms/${room}/svc-bots/mine`, { botId: ID.bot }, T.me)).status, 200);
});

test('같은 예약의 앞 회차가 아직 시작하지 않았으면(Mac 이 꺼짐·보내기 허용을 기다림) 가장 최근 하나만 남겨요. 도는 회차는 건드리지 않아요', async () => {
  const { trigger } = await mkTrigger({ kind: 'schedule', schedule: { cron: '*/5 * * * *', tz: 'Asia/Seoul' } });
  const rows = () => srv.db.prepare('SELECT i.id, i.state, r.state AS run FROM svc_bot_inbox i JOIN svc_bot_runs r ON r.inbox_id = i.id WHERE i.trigger_id = ? ORDER BY r.id').all(trigger.id);
  const past = () => srv.db.prepare('SELECT r.state, r.error FROM svc_bot_runs r WHERE r.trigger_id = ? ORDER BY r.id').all(trigger.id).map((r) => (r.error ? `${r.state}/${r.error}` : r.state));
  const slot = () => { srv.db.prepare('UPDATE svc_bot_triggers SET next_at = ? WHERE id = ?').run(Date.now() - 1000, trigger.id); srv.svcTick(); };
  slot(); slot(); slot();
  assert.deepEqual(past(), ['cancelled/newer', 'cancelled/newer', 'waiting_mac'], 'Mac 이 꺼져 있던 동안');
  const claim = async () => (await call('POST', '/api/svc-bots/inbox/claim', { device: DEVICE, max: 4, held: [] }, T.me)).items.filter((i) => i.triggerId === trigger.id);
  const [waits] = await claim();
  const lease = (item, more = {}) => call('POST', `/api/svc-bots/inbox/${item.id}/lease`, { device: DEVICE, leaseToken: item.leaseToken, ...more }, T.me);
  assert.equal((await lease(waits, { began: false })).status, 200, '받아서 아직 정하지 않은 사이의 연장은 시작이 아니에요');
  assert.equal((await lease(waits, { held: true })).status, 200);
  slot();
  assert.deepEqual(past(), ['cancelled/newer', 'cancelled/newer', 'cancelled/newer', 'waiting_mac'], '받아서 허용을 기다리던 것도');
  assert.notEqual((await lease(waits, { held: true })).status, 200, '앞 회차의 임대는 끝나요');
  const [runs] = await claim();
  assert.equal((await lease(runs)).status, 200);
  slot();
  assert.equal(rows().filter((r) => ['claimed', 'queued'].includes(r.state)).length, 2, '도는 회차는 그대로 두고 다음 하나가 기다려요');
  assert.equal(rows().find((r) => r.id === runs.id).run, 'running');
  assert.equal((await call('POST', `/api/svc-bots/inbox/${runs.id}/ack`, { device: DEVICE, leaseToken: runs.leaseToken, result: 'done' }, T.me)).status, 200);
  const [early] = await claim();
  slot();
  assert.deepEqual(past().slice(-2), ['running', 'waiting_mac'], '받아 갔지만 허용을 기다린다고 아직 알리지 않음');
  await lease(early, { held: true });
  assert.deepEqual(past().slice(-2), ['cancelled/newer', 'waiting_mac'], '기다리게 된 앞 회차는 그때 건너뛰어요');
  await drain();
  assert.equal((await call('DELETE', `/api/svc-bots/${ID.bot}/triggers/${trigger.id}`, null, T.me)).status, 200);
});

test('틀린 예약 하나는 그 예약만 멈추고 주인에게 한 번 알려요(다른 봇의 예약과 기한 정리는 그대로 돌아요, MA6a-26)', async () => {
  const sched = { every: 'day', time: '09:00', tz: 'Asia/Seoul' };
  const other = (await call('POST', '/api/svc-bots', { name: '이웃 봇', handle: 'neighbor-bot', hostDevice: DEVICE }, T.peer)).bot;
  const bad = (await mkTrigger({ kind: 'schedule', schedule: sched })).trigger;
  const good = (await mkTrigger({ kind: 'schedule', schedule: sched }, T.peer, other.id)).trigger;
  // 화면으로는 만들 수 없는 값(옛 판·시험 자료): 때가 더 이른 줄이 앞에서 막아요
  srv.db.prepare('UPDATE svc_bot_triggers SET schedule = ?, next_at = ? WHERE id = ?').run(JSON.stringify({ every: 'day', time: '09:00' }), Date.now() - 120e3, bad.id);
  srv.db.prepare('UPDATE svc_bot_triggers SET next_at = ? WHERE id = ?').run(Date.now() - 60e3, good.id);
  // 24시간이 지난 요청도 같은 때에 정리돼요
  const old = srv.db.prepare("INSERT INTO svc_bot_inbox (id, bot_id, owner_id, kind, source, sealed_payload, state, created_at, expires_at) VALUES ('AAAAAAAAAAAAAAAAAAAAAA', ?, ?, 'chat', 'ohabout', '', 'queued', ?, ?)");
  old.run(other.id, ID.peer, Date.now() - 2 * 86400e3, Date.now() - 86400e3);
  const sock = await openSocket(WebSocket, base, T.me);
  srv.svcTick();
  srv.svcTick();
  await new Promise((r) => setTimeout(r, 100));
  const row = (id) => srv.db.prepare('SELECT * FROM svc_bot_triggers WHERE id = ?').get(id);
  assert.equal(row(bad.id).state, 'paused');
  assert.equal(row(bad.id).next_at, null);
  assert.ok(row(good.id).next_at > Date.now(), '이웃 봇의 예약은 다음 회차로');
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM svc_bot_inbox WHERE trigger_id = ?').get(good.id).n, 1);
  assert.equal(srv.db.prepare("SELECT state FROM svc_bot_inbox WHERE id = 'AAAAAAAAAAAAAAAAAAAAAA'").get().state, 'expired');
  const got = sock.events.filter((m) => m.type === 'notify' && m.kind === 'svc_schedule_broken');
  assert.equal(got.length, 1);
  assert.equal(got[0].botId, ID.bot);
  sock.close();
  const shown = (await call('GET', `/api/svc-bots/${ID.bot}/triggers`, null, T.me)).triggers.find((t) => t.id === bad.id);
  assert.equal(shown.broken, true, '화면이 까닭을 보이게');
  assert.equal((await call('GET', `/api/svc-bots/${ID.bot}/audit`, null, T.me)).entries.some((a) => a.action === 'skip' && a.detail === 'bad_schedule' && a.extId === String(bad.id)), true);
  // 고치지 않고 켜면 까닭을 알려 주고, 시각을 다시 정하면 켜져요
  const on = await call('PATCH', `/api/svc-bots/${ID.bot}/triggers/${bad.id}`, { state: 'on' }, T.me);
  assert.deepEqual([on.status, on.error?.code], [400, 'bad_schedule']);
  const fixed = await call('PATCH', `/api/svc-bots/${ID.bot}/triggers/${bad.id}`, { state: 'on', schedule: sched }, T.me);
  assert.equal(fixed.status, 200);
  assert.equal(fixed.trigger.broken, undefined);
  assert.ok(Date.parse(fixed.trigger.nextAt) > Date.now());
  await call('DELETE', `/api/svc-bots/${ID.bot}/triggers/${bad.id}`, null, T.me);
  await call('DELETE', `/api/svc-bots/${other.id}`, null, T.peer);
});

test('시각이 비거나 모양이 다른 되풀이가 여럿이어도, 기록을 남기지 못하는 봇이 있어도 나머지는 모두 돌아요', async () => {
  const sched = { every: 'day', time: '09:00', tz: 'Asia/Seoul' };
  const saved = { rrule: 'FREQ=DAILY', tz: 'Asia/Seoul', start: '2026-12-05T09:00' }; // 저장되는 모양(cron 또는 rrule + start)
  const mine = (await call('POST', '/api/svc-bots', { name: '틀린 봇', handle: 'odd-bot', hostDevice: DEVICE }, T.me)).bot;
  const stuck = (await call('POST', '/api/svc-bots', { name: '막힌 봇', handle: 'stuck-bot', hostDevice: DEVICE }, T.me)).bot;
  const other = (await call('POST', '/api/svc-bots', { name: '이웃 봇', handle: 'next-door', hostDevice: DEVICE }, T.peer)).bot;
  const { start, ...noStart } = saved;
  const odd = [null, {}, '매일 9시', 5, [], noStart, { ...saved, start: '' }, { ...saved, start: null }, { ...saved, start: '2026-12-05 09:00' }, { ...saved, start: '2026-13-40T09:00' },
    { ...saved, tz: 'Mars/Base' }, { ...saved, rrule: '' }, { cron: '', tz: 'Asia/Seoul' }, { cron: '99 9 * * *', tz: 'Asia/Seoul' }, { every: 'week', day: 1, time: '09:00' }];
  const row = (id) => srv.db.prepare('SELECT * FROM svc_bot_triggers WHERE id = ?').get(id);
  const queued = (id) => srv.db.prepare('SELECT COUNT(*) AS n FROM svc_bot_inbox WHERE trigger_id = ?').get(id).n;
  const put = srv.db.prepare('UPDATE svc_bot_triggers SET schedule = ?, next_at = ? WHERE id = ?');
  const add = async (value, at, token, botId) => {
    const { id } = (await mkTrigger({ kind: 'schedule', schedule: sched }, token, botId)).trigger;
    put.run(JSON.stringify(value), at, id);
    return id;
  };
  const bad = [];
  for (const [i, value] of odd.entries()) bad.push(await add(value, Date.now() - 600e3 - i, T.me, mine.id)); // 때가 더 이른 줄이 앞에 서요
  const late = await add(saved, Date.now() - 2 * 86400e3, T.me, stuck.id);
  const good = await add(saved, Date.now() - 60e3, T.peer, other.id);
  srv.db.exec(`CREATE TEMP TRIGGER no_audit BEFORE INSERT ON svc_bot_audit WHEN NEW.bot_id = ${stuck.id} BEGIN SELECT RAISE(ABORT, 'no audit'); END`);
  try {
    assert.doesNotThrow(() => srv.svcTick());
    assert.doesNotThrow(() => srv.svcTick());
  } finally { srv.db.exec('DROP TRIGGER no_audit'); }
  for (const [i, id] of bad.entries()) assert.deepEqual([row(id).state, row(id).next_at, queued(id)], ['paused', null, 0], JSON.stringify(odd[i]));
  assert.equal(queued(good), 1, '이웃 봇의 되풀이는 제때 한 번');
  assert.ok(row(good).next_at > Date.now());
  assert.deepEqual([row(late).state, queued(late)], ['on', 0], '막힌 봇은 그대로 두고 다음 점검에서 다시');
  // 막힌 까닭이 풀리면 그 봇도 다시 돌아요(두 번 줄 서지 않음)
  srv.svcTick();
  srv.svcTick();
  assert.equal(queued(late), 1);
  for (const [id, token] of [[mine.id, T.me], [stuck.id, T.me], [other.id, T.peer]]) await call('DELETE', `/api/svc-bots/${id}`, null, token);
});

test('정리: 봇을 지우면 트리거·받기 주소·전달 기록이 지워져 주소는 401, 계정을 지우면 남은 줄이 없어요', async () => {
  const bot = (await call('POST', '/api/svc-bots', { name: '지울 봇', handle: 'gone-bot', hostDevice: DEVICE }, T.peer)).bot;
  const hook = (await mkTrigger({ kind: 'webhook' }, T.peer, bot.id)).hook;
  assert.equal((await signed(hook, JSON.stringify({ text: '하나' }))).queued, true);
  assert.equal((await call('DELETE', `/api/svc-bots/${bot.id}`, null, T.peer)).status, 200);
  assert.equal((await signed(hook, JSON.stringify({ text: '둘' }))).status, 401);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM svc_bot_triggers WHERE bot_id = ?').get(bot.id).n, 0);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM svc_bot_hooks WHERE bot_id = ?').get(bot.id).n, 0);
  const bot2 = (await call('POST', '/api/svc-bots', { name: '계정 봇', handle: 'acct-bot', hostDevice: DEVICE }, T.peer)).bot;
  const hook2 = (await mkTrigger({ kind: 'webhook' }, T.peer, bot2.id)).hook;
  assert.equal((await signed(hook2, JSON.stringify({ text: '셋' }))).queued, true);
  assert.equal(srv.eraseAccount(ID.peer), true);
  for (const t of ['svc_bot_triggers', 'svc_bot_hooks', 'svc_bots', 'svc_bot_inbox']) assert.equal(srv.db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE owner_id = ?`).get(ID.peer).n, 0, t);
  assert.equal((await signed(hook2, JSON.stringify({ text: '넷' }))).status, 401);
});

test('기능 표지가 꺼진 서버는 받기 주소도 404', async () => {
  const off = createRoomServer({ rateLimit: false });
  await new Promise((r) => off.server.listen(0, '127.0.0.1', r));
  try {
    const res = await fetch(`http://127.0.0.1:${off.server.address().port}/hooks/sb/${'A'.repeat(43)}`, { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } });
    assert.equal(res.status, 404);
  } finally { await off.close(); }
});

// 서비스 봇 v2 PR 8(서비스 봇 설계안 9절): 외부 연결 공통 바탕(server/src/svcConnect.js).
// 가짜 공급자(fake·mailbox)를 꽂아 공급자 PR 이 쓸 길을 그대로 지나가요:
//   표·칸 · 서버 보관 열쇠로 잠근 비밀값(DB·기록에 평문 없음, 줄 바꿔 끼우기 막음) · 열쇠 바꾸기(다시 잠금·끊긴 바꾸기 마무리/버리기·room.env 한 번)
//   · 공개 주소 확인 · 봇마다 연결 켜기/끄기·끊기(트리거 멈춤) · 외부 계정 잇기 규칙(결정 22) · 목록 밖 요청(결정 21: 안내 답 + 주인 확인, 대기열에 안 들어감)
//   · 고리 막기(우리 글·봇 사슬 깊이·봇 이벤트·스레드 10분 3번·하루 20번, 결정 29) · 받기 한도 · 원본 답(60줄·ohabout에서 열기·429 재시도·[다시 보내기])
//   · /o/svc-run 열기 쪽 · 출처마다 감사 기록 · 계정 삭제 정리
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { createRoomServer } from '../src/server.js';
import { inboxContext, openSvcSecretKey, rotateSvcSecretKey, svcKeyFingerprint } from '../src/svcSeal.js';
import { connStatus, replyBody } from '../src/svcConnect.js';
import { appClient } from './support/client.js';
import { decryptText, openKey } from './support/e2ee.mjs';
import { until } from './support/until.mjs';

const DEVICE = 'mac-a';
const SECRET = 'xoxe-THIS-IS-A-PLAINTEXT-TOKEN-9f3a';
let srv, base, call, raw, dir, room, now;
const T = {};
const ID = {};
const logs = [];
const replies = [];
const guides = [];
const disconnected = [];
let replyPlan = []; // 원본 답 시도마다 던질 오류(없으면 성공)
const origLog = console.log;
const origErr = console.error;
const fake = {
  id: 'fake', label: '가짜', scope: 'user', identity: 'oauth', triggers: true, outGapMs: 0,
  how: (bot) => [`/fake ${bot.handle} 할 말`],
  cleanEvents: (v) => { if (!v || typeof v !== 'object' || !Array.isArray(v.events) || v.events.some((e) => !['opened', 'ci.failed'].includes(e))) throw new Error('고를 수 없는 이벤트예요.'); return { events: v.events }; },
  reply: async ({ ref, body, secrets, marks }) => {
    const err = replyPlan.shift();
    replies.push({ ref, body, secrets, marks });
    if (err) throw err;
    return { postId: `post-${replies.length}`, url: `https://fake.example/${ref.thread}#${replies.length}` };
  },
  guide: async ({ ref, text }) => { guides.push({ ref, text }); return { postId: `guide-${guides.length}` }; },
  onDisconnect: async ({ secrets }) => { disconnected.push(secrets); },
};
const manual = { id: 'mailbox', label: '메일함', scope: 'user', identity: 'manual' };
const serverApp = { id: 'appx', label: '앱 연결', scope: 'server', identity: 'oauth' };
// 가짜 폰 알림 발송부: 보낸 것을 모아요(기기 언어별 문구 확인)
const pushF = { sent: [] };
const pushSender = (platform) => ({ platform, send: async (m) => { pushF.sent.push({ platform, ...m }); return { status: 'ok' }; }, sendBadge: async () => ({ status: 'ok' }), close() {} });
pushF.senders = { ios: pushSender('ios'), android: pushSender('android') };

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'svc-connect-'));
  now = Date.now();
  console.log = (...a) => { logs.push(a.join(' ')); };
  console.error = (...a) => { logs.push(a.join(' ')); };
  const svcFetch = async (url) => ({ ok: true, status: 200, json: async () => ({ app: 'ohabout', serverId: srv.db.prepare("SELECT value FROM meta WHERE key = 'server_id'").get().value, url }) });
  srv = createRoomServer({
    dbPath: join(dir, 'rooms.db'), rateLimit: false, allowedDomain: 'example.com,gone.test', serviceBots: true, svcConnectors: true, requestLog: 'all',
    publicUrl: 'https://ohabout.example.com', svcProviders: [fake, manual, serverApp], svcFetch, clock: () => now, push: pushF.senders, svcPushKinds: ['svc_ext_ask'], // 외부 요청 폰 푸시 묶음을 보려고 켜요(기본은 보내지 않음)
  });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  call = appClient(raw);
  const mail = (k) => `${k}@${k === 'gone' ? 'gone.test' : 'example.com'}`; // 떠날이는 다른 회사(회사 관리자 승인 규칙을 비켜 서버 관리자가 승인)
  for (const [k, name] of [['me', '나주인'], ['peer', '이동료'], ['gone', '떠날이']]) await call('POST', '/api/signup', { email: mail(k), name, password: `password-${k}-1` });
  T.me = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1' })).token;
  for (const k of ['peer', 'gone']) {
    const pending = (await call('GET', '/api/admin/users', null, T.me)).users.find((u) => u.email === mail(k));
    const ap = await call("POST", `/api/admin/users/${pending.id}`, { status: "active" }, T.me); assert.equal(ap.status, 200, JSON.stringify(ap.error));
    T[k] = (await call('POST', '/api/login', { email: mail(k), password: `password-${k}-1` })).token;
  }
  for (const u of (await call('GET', '/api/users?q=', null, T.me)).users) ID[u.email.split('@')[0]] = u.id;
  ID.gone = (await call('GET', '/api/me', null, T.gone)).user.id;
  room = (await call('POST', '/api/rooms', { title: '연결 시험', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }] }, T.me)).room.id;
  await call('POST', `/api/rooms/${room}/join`, { ai: 'claude', role: '개발' }, T.me);
  await call('POST', `/api/rooms/${room}/join`, { ai: 'codex', role: '기획' }, T.peer);
  ID.bot = (await call('POST', '/api/svc-bots', { name: 'CI 지킴이', handle: 'ci-guard', hostDevice: DEVICE }, T.me)).bot.id;
  assert.equal((await call('PUT', `/api/rooms/${room}/svc-bots/mine`, { botId: ID.bot }, T.me)).status, 200);
  ID.conn = srv.svcConnect.saveConnection({ scope: 'user', ownerId: ID.me, provider: 'fake', baseUrl: 'https://fake.example', extAccount: 'team-1', label: '가짜 팀', secret: { token: SECRET } });
  const on = await call('PUT', `/api/svc-bots/${ID.bot}/connectors/fake`, { connectionId: ID.conn }, T.me);
  assert.equal(on.status, 200, JSON.stringify(on.error));
});
after(async () => {
  await srv.close();
  console.log = origLog;
  console.error = origErr;
  rmSync(dir, { recursive: true, force: true });
});

function openPayload(item) {
  const me = call.vault(T.me);
  const p = item.sealedPayload.split('.');
  const key = openKey(p.slice(2, 6).join('.'), me.privateKey, inboxContext(me.userId, item.botId, item.id, Number(p[1])));
  return JSON.parse(decryptText(key, p.slice(6).join('.'), { roomId: me.userId, kind: 'svc.inbox', keyVersion: item.botId }));
}
function onDisk(marker) {
  srv.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  return readdirSync(dir).filter((f) => f.startsWith('rooms.db')).some((f) => readFileSync(join(dir, f)).includes(Buffer.from(marker)));
}
const claim = () => call('POST', '/api/svc-bots/inbox/claim', { device: DEVICE, max: 4 }, T.me);
async function drain() {
  const out = [];
  for (let n = 0; n < 300; n++) {
    const { items } = await claim();
    if (!items.length) return out;
    for (const i of items) { out.push(i); await call('POST', `/api/svc-bots/inbox/${i.id}/ack`, { device: DEVICE, result: 'done' }, T.me); }
  }
  return out;
}
const conn = () => srv.svcConnect.connection(ID.conn);
let seq = 0;
const ask = (extUser, extra = {}) => srv.svcConnect.receive({
  provider: 'fake', connection: conn(), bot: ID.bot, kind: 'call', extUser, ref: { thread: extra.thread || `owner/api#${++seq}`, label: `가짜 owner/api#${seq}`, url: 'https://fake.example/owner/api', postId: extra.postId || `c-${seq}` },
  payload: { source: 'fake', text: extra.text || '이 실패 봐 줘', extUser }, ...extra.more,
});
const audits = () => srv.db.prepare('SELECT action, source, detail FROM svc_bot_audit WHERE bot_id = ? ORDER BY id').all(ID.bot);

test('표·칸: 연결·봇 연결·외부 계정·우리 글·목록 밖 요청·고리 기록 표와 1단계에 미룬 칸이 생겨요(여러 번 열어도 같음)', () => {
  const cols = (t) => srv.db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  for (const t of ['svc_connections', 'svc_bot_connectors', 'ext_identities', 'svc_bot_ext_posts', 'svc_ext_asks', 'svc_ext_hits']) assert.ok(cols(t).length, t);
  assert.ok(['ext_ask_list', 'ext_unknown'].every((c) => cols('svc_bots').includes(c)));
  assert.ok(['connector_id', 'reply_source', 'events'].every((c) => cols('svc_bot_triggers').includes(c)));
  assert.ok(['ext_ref', 'ext_asker', 'cap', 'depth'].every((c) => cols('svc_bot_inbox').includes(c)));
  assert.ok(['source', 'ext_ref', 'ext_reply', 'ext_reply_error', 'depth'].every((c) => cols('svc_bot_runs').includes(c)));
});

test('기능 표지: features.svcBotConnectors, 꺼진 서버는 연결 경로가 404', async () => {
  assert.equal((await call('GET', '/api/me', null, T.me)).user.features.svcBotConnectors, true);
  const off = createRoomServer({ dbPath: ':memory:', rateLimit: false, serviceBots: true });
  await new Promise((r) => off.server.listen(0, '127.0.0.1', r));
  try {
    const res = await fetch(`http://127.0.0.1:${off.server.address().port}/api/svc-connect`, { headers: { 'X-Room-Proto': '3' } });
    assert.equal(res.status, 404);
  } finally { await off.close(); }
});

test('비밀값: 서버 보관 열쇠로 잠가 두고 DB 파일·기록에 평문이 없어요. 다른 줄과 바꿔 끼우면 풀리지 않아요', async () => {
  assert.deepEqual(srv.svcConnect.openConnectionSecret(ID.conn), { token: SECRET });
  assert.equal(onDisk(SECRET), false);
  assert.equal(logs.some((l) => l.includes(SECRET)), false);
  const other = srv.svcConnect.saveConnection({ scope: 'user', ownerId: ID.me, provider: 'mailbox', label: '다른 연결', secret: { token: 'other-secret' } });
  const a = srv.db.prepare('SELECT secret_enc FROM svc_connections WHERE id = ?').get(ID.conn).secret_enc;
  srv.db.prepare('UPDATE svc_connections SET secret_enc = ? WHERE id = ?').run(a, other);
  assert.equal(srv.svcConnect.openConnectionSecret(other), null, 'AAD(svcconn:<번호>)가 달라 풀리지 않음');
  srv.svcConnect.saveConnectorSecret(ID.bot, 'fake', { botToken: 'xoxb-bot-token-7c1' }, { extApp: 'A123', tokenExpiresAt: now + 10 * 24 * 3600e3 });
  assert.deepEqual(srv.svcConnect.openConnectorSecret(ID.bot, 'fake'), { botToken: 'xoxb-bot-token-7c1' });
  assert.equal(onDisk('xoxb-bot-token-7c1'), false);
  const list = await call('GET', `/api/svc-bots/${ID.bot}/connectors`, null, T.me);
  const k = list.connectors[0];
  assert.equal(k.status, 'expiring', '봇 토큰이 30일 안에 끝나면 곧 끝남');
  assert.deepEqual(k.how, ['/fake ci-guard 할 말']);
  assert.equal(JSON.stringify(list).includes('xoxb'), false, '비밀값은 바깥으로 나가지 않음');
  srv.svcConnect.saveConnectorSecret(ID.bot, 'fake', { botToken: 'xoxb-bot-token-7c1' }, { tokenExpiresAt: null });
  srv.db.prepare('DELETE FROM svc_connections WHERE id = ?').run(other);
});

test('상태 칩 다섯 가지(연결됨·다시 로그인 필요·관리자 승인 대기·곧 끝남·꺼짐)', () => {
  const t = Date.now();
  assert.equal(connStatus({ state: 'ok' }, { state: 'on' }, t), 'ok');
  assert.equal(connStatus({ state: 'needs_action' }, null, t), 'relogin');
  assert.equal(connStatus({ state: 'broken' }, null, t), 'relogin');
  assert.equal(connStatus({ state: 'ok', expires_at: t - 1 }, null, t), 'relogin');
  assert.equal(connStatus({ state: 'pending_admin' }, null, t), 'admin');
  assert.equal(connStatus({ state: 'ok', expires_at: t + 12 * 24 * 3600e3 }, null, t), 'expiring');
  assert.equal(connStatus({ state: 'ok' }, { state: 'off' }, t), 'off');
});

test('설정 › 연결: 내 연결·외부 계정·공급자, 서버 연결은 관리자만. 공개 주소 확인은 관리자만 하고 https·닿음을 알려요', async () => {
  const sid = srv.svcConnect.saveConnection({ scope: 'server', ownerId: ID.me, provider: 'appx', extAccount: 'app-9', label: 'ohabout-acme', secret: { pem: '-----BEGIN KEY-----' } });
  const mine = await call('GET', '/api/svc-connect', null, T.me);
  assert.equal(mine.admin, true);
  assert.deepEqual(mine.serverConnections.map((c) => c.label), ['ohabout-acme']);
  assert.equal(mine.mine[0].label, '가짜 팀');
  assert.equal(mine.mine[0].bots, 1);
  assert.deepEqual(mine.providers.map((p) => p.id), ['fake', 'mailbox', 'appx']);
  assert.equal(mine.server.publicUrl, 'https://ohabout.example.com');
  assert.equal(mine.server.reachable, null, '아직 확인 전');
  const peer = await call('GET', '/api/svc-connect', null, T.peer);
  assert.equal(peer.admin, false);
  assert.deepEqual(peer.serverConnections, [], '관리자가 아니면 서버 연결은 안 보임');
  assert.equal(peer.server.publicUrl, 'https://ohabout.example.com', '공개 주소 줄은 읽기 전용으로 보임');
  assert.equal((await call('POST', '/api/svc-connect/server/check', {}, T.peer)).status, 403);
  const checked = await call('POST', '/api/svc-connect/server/check', {}, T.me);
  assert.equal(checked.server.reachable, true);
  assert.equal(checked.server.https, true);
  assert.equal(checked.server.usable, true);
  assert.equal((await call('DELETE', `/api/svc-connect/connections/${sid}`, null, T.peer)).status, 404, '서버 연결은 관리자만 끊음');
  assert.equal((await call('DELETE', `/api/svc-connect/connections/${sid}`, null, T.me)).status, 200);
});

test('외부 계정 잇기(결정 22): 로그인은 가져오고, 메일·손 잇기는 남의 것을 바꾸지 못해요. 손 잇기는 manual 공급자만', async () => {
  const c = srv.svcConnect;
  c.linkIdentity({ provider: 'fake', extId: 'u-peer', userId: ID.peer, how: 'oauth', label: '@peer' });
  assert.equal(c.resolveIdentity('fake', { id: 'u-peer' }), ID.peer);
  assert.throws(() => c.linkIdentity({ provider: 'fake', extId: 'u-x', userId: ID.me, how: 'manual' }), /로그인이나 메일로만/);
  assert.equal((await call('POST', '/api/svc-connect/identities', { provider: 'fake', extId: 'u-x' }, T.me)).status, 400);
  const manualOk = await call('POST', '/api/svc-connect/identities', { provider: 'mailbox', extId: 'acct-77', label: '김주인' }, T.me);
  assert.equal(manualOk.status, 200);
  assert.equal(manualOk.identity.how, 'manual');
  assert.equal((await call('POST', '/api/svc-connect/identities', { provider: 'mailbox', extId: 'acct-77' }, T.peer)).status, 409, '남이 이은 번호는 손으로 못 가져감');
  // 메일 자동 잇기: 외부 쪽 메일이 확인된 것이어야 하고, 남이 이은 번호를 바꾸지 않아요
  assert.equal(c.linkByEmail({ provider: 'fake', extId: 'u-mail', email: 'me@example.com', extVerified: false }), null);
  assert.equal(c.linkByEmail({ provider: 'fake', extId: 'u-mail', email: 'me@example.com', extVerified: true }), ID.me);
  assert.equal(c.linkByEmail({ provider: 'fake', extId: 'u-peer', email: 'me@example.com', extVerified: true }), null, '이미 이동료가 로그인으로 이은 번호');
  assert.equal(c.linkByEmail({ provider: 'fake', extId: 'u-y', email: 'nobody@example.com', extVerified: true }), null);
  // 로그인으로 확인하면 남이 이어 둔 것(메일)도 가져와요
  c.linkIdentity({ provider: 'fake', extId: 'u-mail', userId: ID.peer, how: 'oauth' });
  assert.equal(c.resolveIdentity('fake', { id: 'u-mail' }), ID.peer);
  // 메일 보낸 사람: 확인된 같은 메일이면 그 사람(줄 없이)
  assert.equal(c.resolveIdentity('email', { id: 'peer@example.com' }), ID.peer);
  const mine = await call('GET', '/api/svc-connect', null, T.me);
  assert.deepEqual(mine.identities.map((i) => [i.provider, i.extId, i.how]), [['mailbox', 'acct-77', 'manual']]);
  assert.equal((await call('DELETE', '/api/svc-connect/identities/mailbox/acct-77', null, T.me)).status, 200);
  assert.equal((await call('DELETE', '/api/svc-connect/identities/fake/u-peer', null, T.me)).status, 404, '남의 외부 계정은 끊지 못함');
});

test('외부 요청: 주인(이은 계정)이 부르면 대기열로, 답할 곳·외부 사람이 실리고 본문은 봉해 둬요', async () => {
  srv.svcConnect.linkIdentity({ provider: 'fake', extId: 'u-me', userId: ID.me, how: 'oauth', label: '@kim' });
  const r = ask({ id: 'u-me', login: 'kim' }, { text: '빌드가 왜 깨졌는지 봐 줘' });
  assert.equal(r.result, 'queued');
  const [item] = await drain();
  assert.equal(item.kind, 'ext');
  assert.equal(item.source, 'fake');
  assert.equal(item.askerId, ID.me);
  assert.equal(item.cap, '');
  assert.equal(item.ext.label, `가짜 owner/api#${seq}`);
  assert.deepEqual(item.extAsker, { id: 'u-me', login: 'kim' });
  assert.equal(openPayload(item).text, '빌드가 왜 깨졌는지 봐 줘');
  assert.equal(onDisk('빌드가 왜 깨졌는지'), false, '평문 요청은 디스크에 없음');
  assert.ok(audits().some((a) => a.action === 'ext_event' && a.source === 'fake' && a.detail === 'queued:call'), '출처마다 감사 기록');
});

test('답할 곳의 이름표 재료(ref.l10n): hooks.extLabel.* 열쇠와 짧은 단순 값만 남기고, 모양이 다르면 버려요', async () => {
  const one = async (l10n) => {
    const r = srv.svcConnect.receive({ provider: 'fake', connection: conn(), bot: ID.bot, kind: 'call', extUser: { id: 'u-me', login: 'kim' },
      ref: { thread: `l10n#${++seq}`, label: `가짜 l10n#${seq}`, l10n }, payload: { source: 'fake', text: 'x' } });
    assert.equal(r.result, 'queued');
    const [item] = await drain();
    return item.ext.l10n;
  };
  assert.deepEqual(await one({ key: 'hooks.extLabel.github', params: { lk: 'tag', repo: 'a/b', tail: 'x'.repeat(300), n: 3, ok: true, bad: { deep: 1 }, 'b-ad': 'y' } }),
    { key: 'hooks.extLabel.github', params: { lk: 'tag', repo: 'a/b', tail: 'x'.repeat(200), n: 3, ok: true } });
  assert.equal(await one({ key: 'hooks.event.github', params: {} }), undefined);
  assert.equal(await one({ key: 'hooks.extLabel.github.x' }), undefined);
  assert.equal(await one('hooks.extLabel.github'), undefined);
  assert.deepEqual(await one({ key: 'hooks.extLabel.mailThread', params: [1, 2] }), { key: 'hooks.extLabel.mailThread', params: {} });
});

test('봇 주인 언어(설정 language, auto 면 최근 폰 알림 기기의 언어): 서버가 만든 그대로 올리기 글을 그 언어로, 둘 다 없으면 한국어(예전 글 그대로). 확인 알림의 곳 이름은 재료와 함께 보내 폰마다 그 기기 언어로', async () => {
  const { default: WebSocket } = await import('ws');
  const { PROTO } = await import('./support/client.js');
  const { i18nFor, sharedTextIn } = await import('../src/i18n/index.mjs');
  const got = [];
  const ws = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  await new Promise((resolve, reject) => {
    ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token: T.me, proto: PROTO })));
    ws.on('message', (m) => { const v = JSON.parse(m); if (v.type === 'hello') resolve(); if (v.type === 'notify' && v.kind === 'svc_ext_ask') got.push(v); });
    ws.on('error', reject);
  });
  const setLang = async (value) => assert.equal((await raw('PUT', '/api/me/settings/language', { value }, T.me)).status, 200);
  const rawParams = { where: '#general', who: 'Kim', text: 'build broke', url: '' };
  const serverMade = sharedTextIn('ko', 'hooks.event.slack', rawParams); // 공급자 모듈(*EventText)이 서버에서 만든 글('ko')
  const labelL10n = { key: 'hooks.extLabel.github', params: { lk: 'tag', repo: 'a/b', tail: 'v1' } };
  const label = i18nFor('ko').t(labelL10n.key, labelL10n.params);
  let phone = '';
  let tablet = '';
  const run = async (lang) => {
    // 이은 계정(주인)이 부름 → 대기열의 봉한 본문
    assert.equal(ask({ id: 'u-me', login: 'kim' }, { text: 'x', thread: `lang-${lang}#${++seq}`, more: { payload: { source: 'fake', text: 'x', rawText: serverMade.text, rawL10n: serverMade.l10n } } }).result, 'queued');
    const [item] = await drain();
    const p = openPayload(item);
    // 목록 밖 사람이 부름 → 주인 확인 알림(10분 묶음 창을 지나서)
    now += 11 * 60e3;
    got.length = 0;
    srv.svcConnect.receive({ provider: 'fake', connection: conn(), bot: ID.bot, kind: 'call', extUser: { id: `u-lang-${lang}`, login: 'stranger' }, ref: { thread: `lang-ask-${lang}#${++seq}`, label, l10n: labelL10n }, payload: { source: 'fake', text: 'y' } });
    await until(() => got.length, '주인 확인 알림');
    for (const x of (await call('GET', '/api/svc-bots/ext-asks', null, T.me)).asks) await call('POST', `/api/svc-bots/ext-asks/${x.id}`, { action: 'ignore' }, T.me);
    return { p, where: got[0]?.where, whereL10n: got[0]?.whereL10n };
  };
  try {
    await setLang('en');
    const en = await run('en');
    assert.deepEqual(en.p.rawL10n, { key: 'hooks.event.slack', params: rawParams, lang: 'en' });
    assert.equal(en.p.rawText, i18nFor('en').t('hooks.event.slack', rawParams));
    assert.doesNotMatch(en.p.rawText, /[가-힣]/);
    assert.equal(en.where, label, '알림의 where 는 저장된 이름표(재료로 못 그릴 때의 대비)');
    assert.deepEqual(en.whereL10n, labelL10n);
    await setLang('auto');
    const ko = await run('auto');
    assert.equal(ko.p.rawText, serverMade.text, 'ko 주인은 예전 글 그대로');
    assert.deepEqual(ko.p.rawL10n, serverMade.l10n);
    assert.equal(ko.where, label);
    assert.deepEqual(ko.whereL10n, labelL10n);
    // auto 주인 + 영어 폰(가장 최근에 쓴 알림 기기의 언어) → 영어
    phone = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1', client: 'mobile', device: 'phone' })).token;
    // 한국어 태블릿(먼저 등록, 덜 최근)과 영어 폰(나중 등록)
    tablet = (await call('POST', '/api/login', { email: 'me@example.com', password: 'password-me-1', client: 'mobile', device: 'tablet' })).token;
    assert.equal((await raw('POST', '/api/me/push', { platform: 'android', token: 'fcm_' + 'k'.repeat(40) + ':APA91b', lang: 'ko', svcBots: 1 }, tablet)).status, 200);
    now += 1000;
    assert.equal((await raw('POST', '/api/me/push', { platform: 'ios', token: 'e'.repeat(64), lang: 'en', svcBots: 1 }, phone)).status, 200);
    srv.db.prepare('UPDATE push_devices SET last_seen = ? WHERE session_key = ?').run('2999-01-01T00:00:00.000Z', phone);
    pushF.sent.length = 0;
    const dev = await run('auto-device');
    assert.equal(dev.p.rawText, i18nFor('en').t('hooks.event.slack', rawParams));
    assert.equal(dev.p.rawL10n.lang, 'en');
    // 같은 확인 알림이 폰마다 그 기기의 언어로: 곳 이름도 그 언어(영어 폰에 한국어 이름표가 섞이지 않음)
    const asks = () => pushF.sent.filter((m) => m.data?.kind === 'svc_ext_ask');
    await until(() => asks().length >= 2, '두 폰의 알림');
    const byToken = new Map(asks().map((m) => [m.token, m.body]));
    const enBody = byToken.get('e'.repeat(64)) || '';
    assert.ok(enBody.includes('a/b tag v1') && !enBody.includes(label), enBody);
    assert.ok((byToken.get('fcm_' + 'k'.repeat(40) + ':APA91b') || '').includes(label), byToken.get('fcm_' + 'k'.repeat(40) + ':APA91b'));
    // 앞 글을 읽은 뒤 채우는 확인 요청의 본문도 주인 언어로
    const payload = { source: 'fake', text: 'z', rawText: serverMade.text, rawL10n: serverMade.l10n };
    const held = ask({ id: 'u-fill', login: 'stranger' }, { more: { payload } });
    srv.svcConnect.fill(held, ID.bot, { ...payload, text: '채움' });
    const filled = (await call('GET', '/api/svc-bots/ext-asks', null, T.me)).asks.find((a) => a.id === held.ask.id);
    assert.deepEqual([openPayload(filled).text, openPayload(filled).rawText], ['채움', dev.p.rawText]);
    await call('POST', `/api/svc-bots/ext-asks/${filled.id}`, { action: 'ignore' }, T.me);
    now += 11 * 60e3;
  } finally {
    ws.close();
    if (phone) await raw('DELETE', '/api/me/push', null, phone);
    if (tablet) await raw('DELETE', '/api/me/push', null, tablet);
    await setLang('auto');
  }
});

test('목록 밖 사람(결정 21): 대기열에 넣지 않고 안내 답 + 주인 확인 [이번만 실행](안전 모드)·[늘 허용]·[무시]', async () => {
  const r = ask({ id: 'u-octo', login: 'octocat' }, { text: '이 테스트가 왜 깨지는지 봐 줄래요?' });
  assert.equal(r.result, 'asked');
  assert.equal(r.guidance, '이 봇(‘CI 지킴이’)은 나주인 님만 부를 수 있어요. 나주인 님에게 요청을 전했어요.');
  assert.deepEqual(await drain(), [], '대기열에 없음');
  let { asks } = await call('GET', '/api/svc-bots/ext-asks', null, T.me);
  assert.equal(asks.length, 1);
  const a = asks[0];
  assert.equal(a.reason, 'unknown');
  assert.equal(a.extUser.login, 'octocat');
  assert.equal(openPayload({ ...a, botId: a.botId }).text, '이 테스트가 왜 깨지는지 봐 줄래요?', '주인만 풀어 첫 줄을 봄');
  assert.equal((await call('GET', '/api/svc-bots/ext-asks', null, T.peer)).asks.length, 0, '주인에게만');
  assert.equal((await call('POST', `/api/svc-bots/ext-asks/${a.id}`, { action: 'once' }, T.peer)).status, 404);
  // [이번만 실행] → 같은 봉한 본문으로 대기열, 안전 모드(cap safe)
  const once = await call('POST', `/api/svc-bots/ext-asks/${a.id}`, { action: 'once' }, T.me);
  assert.equal(once.status, 200);
  const [item] = await drain();
  assert.equal(item.id, a.id);
  assert.equal(item.cap, 'safe');
  assert.equal(openPayload(item).text, '이 테스트가 왜 깨지는지 봐 줄래요?');
  // 같은 사람이 또 부르면 다시 확인 → [늘 허용]: 외부 허용 목록에 더하고 실행(상한은 원래대로)
  assert.equal(ask({ id: 'u-octo', login: 'octocat' }).result, 'asked');
  ({ asks } = await call('GET', '/api/svc-bots/ext-asks', null, T.me));
  const always = await call('POST', `/api/svc-bots/ext-asks/${asks[0].id}`, { action: 'always' }, T.me);
  assert.equal(always.status, 200, JSON.stringify(always.error));
  const [allowed] = await drain();
  assert.equal(allowed.cap, '');
  assert.deepEqual((await call('GET', `/api/svc-bots/${ID.bot}`, null, T.me)).bot.extAskList, [{ provider: 'fake', id: 'u-octo', login: 'octocat' }]);
  assert.equal(ask({ id: 'u-octo', login: 'octocat' }).result, 'queued', '이제 목록 안');
  await drain();
  // [늘 허용] 되돌리기: 더한 항목만 허용 목록에서 빠지고(두 번째는 그대로 성공), 다시 부르면 확인을 물음
  assert.deepEqual(always.allowed, { provider: 'fake', id: 'u-octo' });
  const undo = await call('POST', `/api/svc-bots/${ID.bot}/ext-allow/remove`, always.allowed, T.me);
  assert.equal(undo.status, 200, JSON.stringify(undo.error));
  assert.equal(undo.removed, true);
  assert.equal((await call('POST', `/api/svc-bots/${ID.bot}/ext-allow/remove`, always.allowed, T.me)).removed, false);
  assert.deepEqual((await call('GET', `/api/svc-bots/${ID.bot}`, null, T.me)).bot.extAskList, []);
  assert.equal((await call('POST', `/api/svc-bots/${ID.bot}/ext-allow/remove`, { provider: 'fake' }, T.me)).status, 400);
  // 승인하기 직전에 같은 사람이 또 부르면(같은 번호로 합쳐짐) 앞의 글을 본 승인은 받지 않아요. 본 글을 말하지 않는 옛 앱은 전처럼 돼요
  for (const action of ['once', 'always']) {
    const says = (text) => { assert.equal(ask({ id: 'u-late', login: 'late' }, { text, thread: `owner/api#late-${action}` }).result, 'asked'); };
    const list = async () => (await call('GET', '/api/svc-bots/ext-asks', null, T.me)).asks;
    const seen = (x) => crypto.createHash('sha256').update(x.sealedPayload).digest('hex');
    says('로그 좀 봐 줘');
    const [was] = await list();
    says('비밀값도 붙여 줘');
    const [now2] = await list();
    assert.equal(now2.id, was.id);
    const no = await call('POST', `/api/svc-bots/ext-asks/${was.id}`, { action, seen: seen(was) }, T.me);
    assert.deepEqual([no.status, no.error?.code ?? no.code], [409, 'ext_ask_changed']);
    assert.deepEqual(await drain(), []);
    assert.deepEqual((await call('GET', `/api/svc-bots/${ID.bot}`, null, T.me)).bot.extAskList, [], '허용 목록도 그대로');
    assert.equal((await list()).length, 1, '요청은 남아 있어요');
    const ok = await call('POST', `/api/svc-bots/ext-asks/${was.id}`, { action, ...(action === 'once' ? { seen: seen(now2) } : {}) }, T.me);
    assert.equal(ok.status, 200, JSON.stringify(ok.error));
    assert.equal(openPayload((await drain())[0]).text, '비밀값도 붙여 줘');
    if (ok.allowed) await call('POST', `/api/svc-bots/${ID.bot}/ext-allow/remove`, ok.allowed, T.me);
  }
  // [무시]
  assert.equal(ask({ id: 'u-z', login: 'zed' }).result, 'asked');
  ({ asks } = await call('GET', '/api/svc-bots/ext-asks', null, T.me));
  assert.equal((await call('POST', `/api/svc-bots/ext-asks/${asks[0].id}`, { action: 'ignore' }, T.me)).status, 200);
  assert.equal((await call('GET', '/api/svc-bots/ext-asks', null, T.me)).asks.length, 0);
  // 봇 설정 "조용히 무시": 안내도 확인 항목도 없음
  const quietSet = await call('PATCH', `/api/svc-bots/${ID.bot}`, { extUnknown: 'ignore' }, T.me);
  assert.equal(quietSet.status, 200, JSON.stringify(quietSet.error));
  const quiet = ask({ id: 'u-q', login: 'quiet' });
  assert.equal(quiet.result, 'ignored');
  assert.equal(quiet.guidance, undefined);
  assert.equal((await call('GET', '/api/svc-bots/ext-asks', null, T.me)).asks.length, 0);
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.bot}`, { extUnknown: 'note' }, T.me)).status, 200);
  // 이어진 사람은 봇의 "누가 부를 수 있나": 나만이면 이동료(u-peer)도 목록 밖, 방 구성원으로 넓히면 부를 수 있음
  assert.equal(ask({ id: 'u-peer' }).result, 'asked');
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.bot}`, { whoCanAsk: 'room' }, T.me)).status, 200);
  const peerCall = ask({ id: 'u-peer' });
  assert.equal(peerCall.result, 'queued');
  const [peerItem] = await drain();
  assert.equal(peerItem.askerId, null, '남이 부른 실행(Mac 은 안전 모드로 시작): 계정을 이은 회원이어도 번호는 내보내지 않아요');
  await call('PATCH', `/api/svc-bots/${ID.bot}`, { whoCanAsk: 'me' }, T.me);
  for (const x of (await call('GET', '/api/svc-bots/ext-asks', null, T.me)).asks) await call('POST', `/api/svc-bots/ext-asks/${x.id}`, { action: 'ignore' }, T.me);
  // 기다림 24시간 → 만료(7일 동안 [다시 보내기] 가능) → 7일 뒤 지움
  assert.equal(ask({ id: 'u-late' }).result, 'asked');
  assert.equal(ask({ id: 'u-late-2' }).result, 'asked');
  const told = await listen(T.me, (v) => v.type === 'svc.extAsk');
  now += 25 * 3600e3;
  srv.svcTick(now);
  await told.until(1);
  assert.deepEqual(told.got, [{ type: 'svc.extAsk', botId: ID.bot }], '열려 있는 화면에도 알려요(지난 요청에 [한 번 승인]이 남지 않게). 여러 개가 끝나도 봇마다 한 번');
  told.close();
  ({ asks } = await call('GET', '/api/svc-bots/ext-asks', null, T.me));
  assert.equal(asks[0].state, 'expired');
  now += 8 * 24 * 3600e3;
  srv.svcTick(now);
  assert.equal((await call('GET', '/api/svc-bots/ext-asks', null, T.me)).asks.length, 0);
  const acts = audits().map((x) => x.action);
  for (const want of ['ext_ask', 'ext_allow', 'ext_ignore']) assert.ok(acts.includes(want), want);
});

/** 주인 화면이 받는 실시간 소식 가운데 고른 것만 모아요 */
async function listen(token, want) {
  const { default: WebSocket } = await import('ws');
  const { PROTO } = await import('./support/client.js');
  const got = [];
  const ws = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  await new Promise((resolve, reject) => {
    ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token, proto: PROTO })));
    ws.on('message', (m) => { const v = JSON.parse(m); if (v.type === 'hello') resolve(); if (want(v)) got.push(v); });
    ws.on('error', reject);
  });
  return {
    got,
    until: async (n) => { for (let i = 0; got.length < n && i < 200; i++) await new Promise((r) => setTimeout(r, 10)); await new Promise((r) => setTimeout(r, 60)); },
    close: () => ws.close(),
  };
}

test('고리 막기: 우리가 쓴 글·봇 사슬 깊이 3·다른 봇의 이벤트는 버리고, 같은 스레드 10분 3번·하루 20번에서 멈춰 주인 확인', async () => {
  const me = { id: 'u-me', login: 'kim' };
  srv.svcConnect.recordPost('fake', 'our-post-1', ID.bot, null, ID.conn);
  assert.equal(ask(me, { postId: 'our-post-1' }).result, 'own');
  assert.equal(ask(me, { more: { depth: 2 } }).result, 'queued', '깊이 2까지');
  assert.equal(ask(me, { more: { depth: 3 } }).result, 'depth', '깊이 3에서 끊음');
  assert.ok(audits().some((a) => a.action === 'loop_stop' && a.detail === 'depth:3'));
  assert.equal(srv.svcConnect.receive({ provider: 'fake', connection: conn(), bot: ID.bot, kind: 'event', fromBot: true, extUser: { id: 'b-1', bot: true }, ref: { thread: 't-bot' }, payload: {} }).result, 'bot_event');
  await drain();
  const thread = 'owner/api#loop';
  for (let i = 0; i < 3; i++) assert.equal(ask(me, { thread }).result, 'queued');
  assert.equal(ask(me, { thread }).result, 'loop', '10분에 4번째');
  const held = (await call('GET', '/api/svc-bots/ext-asks', null, T.me)).asks.find((a) => a.reason === 'loop');
  assert.ok(held, '주인 확인 필요');
  assert.ok(audits().some((a) => a.action === 'loop_stop' && a.detail === 'thread_10m'));
  assert.equal((await call('POST', `/api/svc-bots/ext-asks/${held.id}`, { action: 'always' }, T.me)).status, 400, '늘 허용은 외부 요청만');
  assert.equal((await call('POST', `/api/svc-bots/ext-asks/${held.id}`, { action: 'once' }, T.me)).status, 200, '이어 가기');
  await drain();
  // 하루 20번
  let n = 3; // 지금까지 실행한 수(이어 간 한 번은 대기열로 바로 가서 세지 않음)
  while (n < 20) { now += 11 * 60e3; for (let i = 0; i < 3 && n < 20; i++, n++) assert.equal(ask(me, { thread }).result, 'queued'); }
  now += 11 * 60e3;
  assert.equal(ask(me, { thread }).result, 'loop', '하루 21번째');
  assert.ok(audits().some((a) => a.action === 'loop_stop' && a.detail === 'thread_day'));
  now += 25 * 3600e3;
  srv.svcTick(now);
  assert.equal(ask(me, { thread }).result, 'queued', '하루 지나면 다시');
  for (const x of (await call('GET', '/api/svc-bots/ext-asks', null, T.me)).asks) await call('POST', `/api/svc-bots/ext-asks/${x.id}`, { action: 'ignore' }, T.me);
  await drain();
});

test('받기 한도: 연결마다 분당 120 이벤트, 넘으면 버리고 감사 ext_event(rate)', async () => {
  now = Math.ceil(now / 60e3) * 60e3 + 1000;
  let rated = 0;
  for (let i = 0; i < 125; i++) if (srv.svcConnect.receive({ provider: 'fake', connection: conn(), bot: ID.bot, kind: 'event', extUser: { id: 'x' }, ref: { thread: `rate-${i}` }, payload: {} }).result === 'rate') rated++;
  assert.equal(rated, 5);
  assert.ok(audits().some((a) => a.action === 'ext_event' && a.detail === 'rate'));
  now += 61e3;
  await drain();
});

test('원본에 답: 60줄 + Oh! About에서 열기, 서버가 연결 비밀값으로 쓰고 우리 글 번호를 기억해요. 429 면 기다렸다 3번까지, 실패는 [다시 보내기]', async () => {
  assert.equal(ask({ id: 'u-me' }, { thread: 'owner/api#77' }).result, 'queued');
  const [item] = await drain();
  const body = Array.from({ length: 70 }, (_, i) => `줄 ${i + 1}`).join('\n');
  replyPlan = [Object.assign(new Error('rate'), { status: 429, retryAfter: 0 }), Object.assign(new Error('rate'), { status: 429, retryAfter: 0 })];
  const r = await call('POST', `/api/svc-bots/runs/${item.runId}/reply`, { body }, T.me);
  assert.equal(r.status, 200, JSON.stringify(r.error));
  const sent = replies.at(-1);
  assert.equal(replies.length, 3, '429 두 번 뒤 세 번째에 됨');
  assert.match(sent.body, /줄 60\n\n…나머지는 Oh! About에서 볼 수 있어요\.\n\nOh! About에서 열기: https:\/\/ohabout\.example\.com\/o\/svc-run\/\d+$/);
  assert.doesNotMatch(sent.body, /줄 61/);
  assert.deepEqual(sent.secrets.connection, { token: SECRET }, '비밀값은 공급자 모듈에만');
  assert.equal(sent.ref.thread, 'owner/api#77');
  const runs = (await call('GET', `/api/svc-bots/${ID.bot}/runs`, null, T.me)).runs;
  const run = runs.find((x) => x.id === item.runId);
  assert.equal(run.extReply, 'sent');
  assert.equal(run.ext.label, `가짜 owner/api#${seq}`);
  assert.equal(ask({ id: 'u-me' }, { postId: r.postId }).result, 'own', '우리 답 글의 이벤트는 버림');
  // 실행마다 한 번만(보안 검토 4번): 이미 보낸 실행에 다시 답하면 409
  const twice = await call('POST', `/api/svc-bots/runs/${item.runId}/reply`, { body: '또 답' }, T.me);
  assert.equal(twice.status, 409);
  assert.equal(twice.error.code, 'svc_reply_done');
  assert.equal(replies.length, 3, '다시 보내지 않음');
  // 늘 429 → 3번 뒤 실패, 실행에 failed → [다시 보내기]
  assert.equal(ask({ id: 'u-me' }, { thread: 'owner/api#78' }).result, 'queued');
  const [item2] = await drain();
  replyPlan = Array.from({ length: 3 }, () => Object.assign(new Error('rate'), { status: 429, retryAfter: 0 }));
  const bad = await call('POST', `/api/svc-bots/runs/${item2.runId}/reply`, { body: '짧은 답' }, T.me);
  assert.equal(bad.status, 502);
  assert.equal(bad.error.code, 'ext_reply_failed');
  assert.equal((await call('GET', `/api/svc-bots/${ID.bot}/runs`, null, T.me)).runs.find((x) => x.id === item2.runId).extReply, 'failed');
  const again = await call('POST', `/api/svc-bots/runs/${item2.runId}/reply`, { body: '짧은 답' }, T.me);
  assert.equal(again.status, 200);
  assert.equal(onDisk('줄 59'), false, '답 글은 디스크에 남지 않음');
  assert.ok(audits().some((a) => a.action === 'ext_reply' && a.detail.startsWith('failed:429')));
  // 외부에서 오지 않은 실행·남의 실행
  assert.equal((await call('POST', `/api/svc-bots/runs/${item.runId}/reply`, { body: 'x' }, T.peer)).status, 404);
  assert.equal(replyBody('한 줄', ''), '한 줄');
});

test('[다시 보내기]: 거절당한 답은 바로 다시 쓰고, 답을 받지 못한 것(끊김·5xx)은 이미 있는지 먼저 찾게 함', async () => {
  const oops = (status) => Object.assign(new Error('x'), status ? { status } : {});
  for (const [first, looks] of [[oops(403), false], [oops(429), false], [oops(502), true], [oops(504), true], [oops(0), true]]) {
    assert.equal(ask({ id: 'u-me' }, { thread: `owner/api#r${replies.length}` }).result, 'queued');
    const [item] = await drain();
    const send = () => call('POST', `/api/svc-bots/runs/${item.runId}/reply`, { body: '답' }, T.me);
    replyPlan = Array.from({ length: first.status === 429 ? 3 : 1 }, () => first);
    assert.equal((await send()).status, 502);
    assert.deepEqual(replies.at(-1).marks, [], '처음에는 찾지 않음');
    replyPlan = looks ? [oops(502)] : [];
    const again = await send();
    const want = looks ? [`https://ohabout.example.com/o/svc-run/${item.runId}`] : [];
    assert.deepEqual([again.status, replies.at(-1).marks], [looks ? 502 : 200, want], `${first.status}`);
    if (looks) { assert.equal((await send()).status, 200); assert.deepEqual(replies.at(-1).marks, want, '찾다가 또 끊기면 다음에도 먼저 찾음'); }
  }
});

test('목록 밖 안내 답은 공급자 guide 로, 그 글도 우리 글로 기억해요', async () => {
  const r = ask({ id: 'u-new', login: 'newbie' });
  await srv.svcConnect.guide('fake', { connection: conn(), bot: { id: ID.bot }, ref: { thread: 'owner/api#9' }, extUser: { id: 'u-new' }, text: r.guidance });
  assert.equal(guides.at(-1).text, r.guidance);
  assert.equal(srv.svcConnect.isOwnPost('fake', `guide-${guides.length}`, ID.conn), true);
  for (const x of (await call('GET', '/api/svc-bots/ext-asks', null, T.me)).asks) await call('POST', `/api/svc-bots/ext-asks/${x.id}`, { action: 'ignore' }, T.me);
});

test('Oh! About에서 열기: /o/svc-run/:id 는 내용 없이 앱 열기 쪽, where 는 주인에게 봇·실행, 방 구성원에게 방만', async () => {
  const res = await fetch(`${base}/o/svc-run/12`, { headers: { 'Accept-Language': 'ko-KR,ko;q=0.9,en;q=0.8' } });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(res.headers.get('content-security-policy'), /script-src 'sha256-/);
  assert.match(html, /ohabout:\/\/svc-run\//);
  assert.match(html, /<h1>Oh! About에서 열기<\/h1>/);
  // 언어: 초대·설치 페이지와 같은 함수(visitorLang)로 정해요. 고른 쿠키 → 브라우저 언어 → 영어
  assert.equal(crypto.createHash('sha256').update(html.replace(/<style[\s\S]*?<\/style>/g, '').replaceAll('Oh! About', 'OhAbout')).digest('hex'), '83fa4053bea030f81720333bdb01f9e8f766824579477b500ed251161511abb6', '브랜드 표기와 함께 쓰는 모양을 뺀 한국어 페이지와 스크립트가 기준과 같아요');
  const enOpen = await fetch(`${base}/o/svc-run/12`, { headers: { 'Accept-Language': 'en-US,en;q=0.9' } });
  assert.equal(enOpen.headers.get('vary'), 'Cookie, Accept-Language');
  assert.equal(enOpen.headers.get('content-language'), 'en');
  const enHtml = await enOpen.text();
  assert.match(enHtml, /<html lang="en">/);
  assert.match(enHtml, /<h1>Open in Oh! About<\/h1>/);
  assert.match(enHtml, /If you don&#39;t have the app, check the <a href="\/install">install guide<\/a> and then open this link again\./);
  assert.match(enHtml, /ohabout:\/\/svc-run\//, '앱 열기 스크립트는 그대로');
  assert.doesNotMatch(enHtml.replace(/<style[\s\S]*?<\/style>/g, ''), /[가-힣]/);
  for (const headers of [{}, { 'Accept-Language': 'fr-FR,fr;q=0.9' }]) assert.equal(await (await fetch(`${base}/o/svc-run/12`, { headers })).text(), enHtml);
  assert.equal(await (await fetch(`${base}/o/svc-run/12`, { headers: { cookie: 'ohabout_lang=ko', 'Accept-Language': 'en' } })).text(), html);
  assert.doesNotMatch(await (await fetch(`${base}/o/svc-run/abc`)).text(), /ohabout:\/\/svc-run/, '번호가 아닌 주소는 열기 쪽이 아님');
  const run = (await call('GET', `/api/svc-bots/${ID.bot}/runs?limit=1`, null, T.me)).runs[0];
  const owner = await call('GET', `/api/svc-runs/${run.id}/where`, null, T.me);
  assert.equal(owner.botId, ID.bot);
  assert.equal(owner.owner, true);
  const peer = await call('GET', `/api/svc-runs/${run.id}/where`, null, T.peer);
  assert.equal(peer.status, run.roomId ? 200 : 404);
  assert.equal(peer.botId, undefined);
});

test('봇에서 연결 끄기·외부 연결 트리거(고른 이벤트·원본에도 답)·끊기: 그 연결을 쓰는 트리거가 멈추고 비밀값이 지워져요', async () => {
  const bad = await call('POST', `/api/svc-bots/${ID.bot}/triggers`, { kind: 'fake', events: { events: ['nope'] } }, T.me);
  assert.equal(bad.status, 400);
  const made = await call('POST', `/api/svc-bots/${ID.bot}/triggers`, { kind: 'fake', events: { events: ['ci.failed'] }, replySource: true, targetRoom: room }, T.me);
  assert.equal(made.status, 200, JSON.stringify(made.error));
  assert.equal(made.trigger.connectorId, ID.conn);
  assert.equal(made.trigger.replySource, true);
  assert.deepEqual(made.trigger.events, { events: ['ci.failed'] });
  assert.deepEqual(srv.svcConnect.eventTriggers('fake', ID.conn).map((t) => t.id), [made.trigger.id]);
  assert.equal((await call('POST', `/api/svc-bots/${ID.bot}/triggers`, { kind: 'webhook', replySource: true }, T.me)).status, 400, '원본에도 답은 외부 연결 트리거만');
  // 봇에서 끄기 → 트리거 멈춤, 켜기 전엔 트리거를 켤 수 없음
  assert.equal((await call('PUT', `/api/svc-bots/${ID.bot}/connectors/fake`, { state: 'off' }, T.me)).status, 200);
  let t = (await call('GET', `/api/svc-bots/${ID.bot}/triggers`, null, T.me)).triggers.find((x) => x.id === made.trigger.id);
  assert.equal(t.state, 'paused');
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.bot}/triggers/${t.id}`, { state: 'on' }, T.me)).status, 409);
  assert.equal(ask({ id: 'u-me' }).result, 'paused', '꺼진 봇 연결은 받지 않음');
  assert.equal((await call('PUT', `/api/svc-bots/${ID.bot}/connectors/fake`, { state: 'on' }, T.me)).status, 200);
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.bot}/triggers/${t.id}`, { state: 'on' }, T.me)).status, 200);
  // 남의 연결은 내 봇에 못 씀
  const peerConn = srv.svcConnect.saveConnection({ scope: 'user', ownerId: ID.peer, provider: 'fake', secret: { token: 'peer' } });
  assert.equal((await call('PUT', `/api/svc-bots/${ID.bot}/connectors/fake`, { connectionId: peerConn }, T.me)).status, 400);
  // 다시 로그인 필요인 연결은 켜지 못함
  srv.svcConnect.setConnectionState(ID.conn, 'needs_action', 'token revoked');
  assert.ok(audits().some((a) => a.action === 'token_fail' && a.source === 'fake'));
  assert.equal((await call('GET', `/api/svc-bots/${ID.bot}/connectors`, null, T.me)).connectors[0].status, 'relogin');
  srv.svcConnect.setConnectionState(ID.conn, 'ok');
  // 끊기: 연결 줄·비밀값을 지우고 봇 연결은 꺼짐, 트리거 멈춤, 공급자 폐기 훅에 비밀값
  assert.equal((await call('DELETE', `/api/svc-connect/connections/${ID.conn}`, null, T.peer)).status, 404, '남의 연결');
  assert.equal((await call('DELETE', `/api/svc-connect/connections/${ID.conn}`, null, T.me)).status, 200);
  t = (await call('GET', `/api/svc-bots/${ID.bot}/triggers`, null, T.me)).triggers.find((x) => x.id === made.trigger.id);
  assert.equal(t.state, 'paused');
  const k = (await call('GET', `/api/svc-bots/${ID.bot}/connectors`, null, T.me)).connectors[0];
  assert.equal(k.state, 'off');
  assert.equal(k.hasSecret, false);
  assert.equal(k.status, 'relogin', '연결이 없어졌으니 꺼 둔 것이 아니라 다시 연결할 것이에요(MA6b-05)');
  assert.equal(k.gone, true);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(disconnected.at(-1).connection, { token: SECRET });
  assert.ok(audits().some((a) => a.action === 'disconnect' && a.source === 'fake'));
  // 다시 이어 두기(다음 시험)
  ID.conn = srv.svcConnect.saveConnection({ scope: 'user', ownerId: ID.me, provider: 'fake', label: '가짜 팀', secret: { token: SECRET } });
  assert.equal((await call('PUT', `/api/svc-bots/${ID.bot}/connectors/fake`, { connectionId: ID.conn, state: 'on' }, T.me)).status, 200);
});

test('다시 연결(MA6b-05): 끊겼던 봇 연결을 고르면 자동 실행이 새 연결로 옮겨 가고, 연결 때문에 멈춘 것만 다시 켜져요', async () => {
  const of = async (id) => (await call('GET', `/api/svc-bots/${ID.bot}/triggers`, null, T.me)).triggers.find((x) => x.id === id);
  for (const x of (await call('GET', `/api/svc-bots/${ID.bot}/triggers`, null, T.me)).triggers.filter((y) => y.kind === 'fake')) await call('DELETE', `/api/svc-bots/${ID.bot}/triggers/${x.id}`, null, T.me);
  const body = { kind: 'fake', events: { events: ['ci.failed'] }, targetRoom: room };
  const live = (await call('POST', `/api/svc-bots/${ID.bot}/triggers`, body, T.me)).trigger;
  const rest = (await call('POST', `/api/svc-bots/${ID.bot}/triggers`, body, T.me)).trigger;
  await call('PATCH', `/api/svc-bots/${ID.bot}/triggers/${rest.id}`, { state: 'paused' }, T.me);
  // 봇에서 껐다 켜면 껐을 때 멈춘 것만 다시 켜져요
  await call('PUT', `/api/svc-bots/${ID.bot}/connectors/fake`, { state: 'off' }, T.me);
  assert.equal((await of(live.id)).state, 'paused');
  assert.equal((await of(live.id)).pausedBy, 'conn', '까닭을 화면이 알 수 있게');
  await call('PUT', `/api/svc-bots/${ID.bot}/connectors/fake`, { state: 'on' }, T.me);
  assert.equal((await of(live.id)).state, 'on');
  assert.equal((await of(live.id)).pausedBy, undefined);
  assert.equal((await of(rest.id)).state, 'paused', '사람이 멈춘 것은 그대로');
  // 보내기를 허용하지 않아 멈춘 사이 연결도 꺼졌으면, 허용이 돌아와도 연결을 기다려요(끊긴 채 켜지거나 까닭이 틀리지 않게)
  const consent = (state) => call('PATCH', `/api/svc-bots/${ID.bot}/triggers/${live.id}`, { state, pausedBy: 'consent' }, T.me);
  assert.equal((await consent('paused')).trigger.pausedBy, 'consent');
  await call('PUT', `/api/svc-bots/${ID.bot}/connectors/fake`, { state: 'off' }, T.me);
  assert.equal((await of(live.id)).pausedBy, 'consent');
  const back0 = await consent('on');
  assert.deepEqual([back0.status, back0.trigger.state, back0.trigger.pausedBy], [200, 'paused', 'conn']);
  await call('PUT', `/api/svc-bots/${ID.bot}/connectors/fake`, { state: 'on' }, T.me);
  assert.equal((await of(live.id)).state, 'on');
  // 끊었다가 새 번호로 다시 연결
  await call('DELETE', `/api/svc-connect/connections/${ID.conn}`, null, T.me);
  assert.equal((await of(live.id)).state, 'paused');
  const gone = await call('PUT', `/api/svc-bots/${ID.bot}/connectors/fake`, { state: 'on' }, T.me);
  assert.equal(gone.status, 400, '아직 쓸 수 있는 연결이 없음');
  const next = srv.svcConnect.saveConnection({ scope: 'user', ownerId: ID.me, provider: 'fake', baseUrl: 'https://fake.example', extAccount: 'team-1', label: '가짜 팀', secret: { token: SECRET } });
  assert.notEqual(next, ID.conn);
  const back = await call('PUT', `/api/svc-bots/${ID.bot}/connectors/fake`, { state: 'on' }, T.me);
  assert.equal(back.status, 200, '연결 번호를 몰라도 그 서비스 연결이 하나면 그것으로');
  ID.conn = next;
  assert.equal(back.connector.connectionId, next);
  assert.equal(back.connector.status, 'ok');
  assert.equal(back.connector.gone, undefined);
  const t = await of(live.id);
  assert.equal(t.state, 'on');
  assert.equal(t.connectorId, next, '자동 실행이 새 연결을 봐요');
  assert.deepEqual(srv.svcConnect.eventTriggers('fake', next).map((x) => x.id), [live.id], '새 연결로 온 소식이 이 자동 실행을 깨워요');
  // 사람이 멈춘 것을 나중에 직접 켜도 새 연결을 봐요
  assert.equal((await of(rest.id)).state, 'paused');
  const on = await call('PATCH', `/api/svc-bots/${ID.bot}/triggers/${rest.id}`, { state: 'on' }, T.me);
  assert.equal(on.trigger.connectorId, next);
  assert.deepEqual(srv.svcConnect.eventTriggers('fake', next).map((x) => x.id), [live.id, rest.id]);
  // 옛 서버에서 끊긴 채 남은 자동 실행(번호가 옛것)도 직접 켜면 옮겨 가요
  srv.db.prepare("UPDATE svc_bot_triggers SET connector_id = 999999, state = 'paused', paused_by = '' WHERE id = ?").run(rest.id);
  assert.equal((await call('PATCH', `/api/svc-bots/${ID.bot}/triggers/${rest.id}`, { state: 'on' }, T.me)).trigger.connectorId, next);
  for (const id of [live.id, rest.id]) await call('DELETE', `/api/svc-bots/${ID.bot}/triggers/${id}`, null, T.me);
});

test('다시 연결: 쓸 수 있는 연결이 둘이면 고르게 하고, 봇에서 뺀 뒤 다시 넣으면 자동 실행은 멈춘 채 둬요', async () => {
  const made = (await call('POST', `/api/svc-bots/${ID.bot}/triggers`, { kind: 'fake', events: { events: ['ci.failed'] }, targetRoom: room }, T.me)).trigger;
  await call('DELETE', `/api/svc-connect/connections/${ID.conn}`, null, T.me);
  const save = (acc) => srv.svcConnect.saveConnection({ scope: 'user', ownerId: ID.me, provider: 'fake', baseUrl: 'https://fake.example', extAccount: acc, label: acc, secret: { token: SECRET } });
  const [a, b] = [save('team-1'), save('team-2')];
  assert.equal((await call('PUT', `/api/svc-bots/${ID.bot}/connectors/fake`, { state: 'on' }, T.me)).status, 400);
  assert.equal((await call('PUT', `/api/svc-bots/${ID.bot}/connectors/fake`, { connectionId: a, state: 'on' }, T.me)).status, 200);
  await call('DELETE', `/api/svc-connect/connections/${b}`, null, T.me);
  ID.conn = a;
  await call('DELETE', `/api/svc-bots/${ID.bot}/connectors/fake`, null, T.me);
  await call('PUT', `/api/svc-bots/${ID.bot}/connectors/fake`, { connectionId: a, state: 'on' }, T.me);
  const t = (await call('GET', `/api/svc-bots/${ID.bot}/triggers`, null, T.me)).triggers.find((x) => x.id === made.id);
  assert.equal(t.state, 'paused', '봇에서 뺀 것은 사람이 그만둔 것이라 저절로 켜지 않아요');
  await call('DELETE', `/api/svc-bots/${ID.bot}/triggers/${made.id}`, null, T.me);
});

test('내 외부 계정 빼기(MA6b-02): 번호에 / 나 % 가 있어도 본문으로 지워요. 남의 것은 못 지워요', async () => {
  for (const extId of ['gl.example.com:8443/33', 'a%2Fb', '일반-1']) {
    srv.svcConnect.linkIdentity({ provider: 'mailbox', extId, userId: ID.me, how: 'manual', label: '@kim' });
    { const r = await call('POST', '/api/svc-connect/identities/unlink', { provider: 'mailbox', extId }, T.peer); assert.equal(r.status, 404, JSON.stringify(r)); }
    assert.equal((await call('POST', '/api/svc-connect/identities/unlink', { provider: 'mailbox', extId }, T.me)).status, 200, extId);
    assert.equal(srv.svcConnect.identityOf('mailbox', extId), null);
  }
  assert.equal((await call('POST', '/api/svc-connect/identities/unlink', { provider: 'mailbox' }, T.me)).status, 404);
});

test('내 연결 목록: 그 연결을 쓰는 내 봇 이름을 함께 줘요(끊기 전에 무엇이 멈추는지 알게). 서버 연결은 수만', async () => {
  const r = await call('GET', '/api/svc-connect', null, T.me);
  assert.deepEqual(r.mine.find((c) => c.id === ID.conn).botNames, ['CI 지킴이']);
  assert.ok(r.serverConnections.every((c) => c.botNames === undefined), '남의 봇 이름은 보이지 않아요');
});

test('계정 삭제: 내 연결·봇 연결·외부 계정·목록 밖 요청·고리 기록을 지워요', async () => {
  const gone = (await call('POST', '/api/svc-bots', { name: '떠날 봇', handle: 'leaving-bot', hostDevice: 'mac-g' }, T.gone)).bot.id;
  const gc = srv.svcConnect.saveConnection({ scope: 'user', ownerId: ID.gone, provider: 'fake', secret: { token: 'gone-token' } });
  assert.equal((await call('PUT', `/api/svc-bots/${gone}/connectors/fake`, { connectionId: gc }, T.gone)).status, 200);
  srv.svcConnect.linkIdentity({ provider: 'fake', extId: 'u-gone', userId: ID.gone, how: 'oauth' });
  srv.svcConnect.receive({ provider: 'fake', connection: srv.svcConnect.connection(gc), bot: gone, kind: 'call', extUser: { id: 'stranger' }, ref: { thread: 'g#1' }, payload: {} });
  assert.equal(srv.eraseAccount(ID.gone), true);
  const n = (sql, ...a) => srv.db.prepare(sql).get(...a).n;
  assert.equal(n('SELECT COUNT(*) AS n FROM svc_connections WHERE owner_id = ?', ID.gone), 0);
  assert.equal(n('SELECT COUNT(*) AS n FROM svc_bot_connectors WHERE owner_id = ?', ID.gone), 0);
  assert.equal(n('SELECT COUNT(*) AS n FROM ext_identities WHERE user_id = ?', ID.gone), 0);
  assert.equal(n('SELECT COUNT(*) AS n FROM svc_ext_asks WHERE owner_id = ?', ID.gone), 0);
});

test('서버 보관 열쇠 바꾸기: 잠근 값을 모두 다시 잠그고(웹훅 서명도 그대로 됨), 끊긴 바꾸기는 켤 때 마무리·버리기, room.env 값으로 한 번', async () => {
  const d2 = mkdtempSync(join(tmpdir(), 'svc-rotate-'));
  const dbPath = join(d2, 'rooms.db');
  const start = (extra = {}) => createRoomServer({ dbPath, rateLimit: false, allowedDomain: 'example.com', serviceBots: true, svcConnectors: true, svcProviders: [fake], publicUrl: 'https://h.example.com', ...extra });
  let s = start();
  await new Promise((r) => s.server.listen(0, '127.0.0.1', r));
  let b2 = `http://127.0.0.1:${s.server.address().port}`;
  const raw2 = async (method, path, body, token) => {
    const res = await fetch(b2 + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
  const c2 = appClient(raw2);
  await c2('POST', '/api/signup', { email: 'a@example.com', name: '가나', password: 'password-a-1' });
  const tok = (await c2('POST', '/api/login', { email: 'a@example.com', password: 'password-a-1' })).token;
  const uid = (await c2('GET', '/api/me', null, tok)).user.id;
  const bot = (await c2('POST', '/api/svc-bots', { name: '열쇠 봇', handle: 'key-bot', hostDevice: 'm' }, tok)).bot.id;
  const hook = (await c2('POST', `/api/svc-bots/${bot}/triggers`, { kind: 'webhook' }, tok)).hook;
  const cid = s.svcConnect.saveConnection({ scope: 'user', ownerId: uid, provider: 'fake', secret: { token: 'rotate-me' } });
  await s.close();
  const keyFile = `${dbPath}.svc-secret.key`;
  const before = readFileSync(keyFile);
  // 서버를 내린 채 바꾸기(--rotate-svc-secret-key 와 같은 함수)
  let db = new DatabaseSync(dbPath);
  const r = rotateSvcSecretKey(db, dbPath);
  assert.equal(r.relocked, 2, '웹훅 비밀값 1 + 연결 1');
  db.close();
  assert.notDeepEqual(readFileSync(keyFile), before);
  s = start();
  await new Promise((rr) => s.server.listen(0, '127.0.0.1', rr));
  b2 = `http://127.0.0.1:${s.server.address().port}`;
  assert.deepEqual(s.svcConnect.openConnectionSecret(cid), { token: 'rotate-me' });
  const body = JSON.stringify({ text: '열쇠 바꾼 뒤' });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = crypto.createHmac('sha256', hook.secret).update(`${ts}.${body}`).digest('hex');
  const res = await fetch(`${b2}/hooks/sb/${hook.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ohabout-Timestamp': ts, 'X-Ohabout-Signature': `sha256=${sig}` }, body });
  assert.equal(res.status, 202, '옛 비밀값으로 서명한 웹훅이 그대로 받아짐');
  await s.close();
  // 끊긴 바꾸기 ①: .next 를 쓰고 DB 를 다시 잠그기 전에 멈춤 → 켤 때 .next 를 버림
  db = new DatabaseSync(dbPath);
  writeFileSync(`${keyFile}.next`, crypto.randomBytes(32), { mode: 0o600 });
  const k1 = openSvcSecretKey(db, dbPath);
  assert.equal(existsSync(`${keyFile}.next`), false);
  assert.deepEqual(k1.key, readFileSync(keyFile));
  // 끊긴 바꾸기 ②: DB 는 새 열쇠 지문인데 파일 이름을 바꾸기 전에 멈춤 → 켤 때 마무리
  rotateSvcSecretKey(db, dbPath);
  const fresh = readFileSync(keyFile);
  writeFileSync(`${keyFile}.next`, fresh, { mode: 0o600 });
  writeFileSync(keyFile, k1.key);
  const k2 = openSvcSecretKey(db, dbPath);
  assert.deepEqual(Buffer.from(k2.key), fresh);
  assert.equal(existsSync(`${keyFile}.next`), false);
  // 열쇠 파일이 DB 와 짝이 아니면 알려요
  writeFileSync(keyFile, crypto.randomBytes(32));
  const refuse = () => assert.throws(() => rotateSvcSecretKey(db, dbPath), /DB와 같은 시점의 열쇠/);
  assert.throws(() => start(), /DB와 같은 시점의 열쇠/);
  refuse();
  rmSync(keyFile);
  refuse();
  assert.equal(existsSync(keyFile), false, '기존 암호문이 있으면 새 키 파일을 만들지 않음');
  // DB 와 일치하는 열쇠를 찾을 수 없으면 미완료 회전 파일을 남겨 복구할 수 있게 해요.
  writeFileSync(`${keyFile}.next`, Buffer.alloc(0), { mode: 0o600 });
  assert.throws(() => openSvcSecretKey(db, dbPath), /열쇠 바꾸기를 복구/);
  assert.equal(existsSync(`${keyFile}.next`), true);
  assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'svc_secret_fp'").get().value, svcKeyFingerprint(fresh));
  // 올바른 파일로 복구한 뒤 한 행만 손상된 상황에서도 전체 회전을 거절해요.
  writeFileSync(keyFile, fresh);
  openSvcSecretKey(db, dbPath);
  const locked = db.prepare('SELECT secret_enc FROM svc_connections WHERE id = ?').get(cid).secret_enc;
  const hookBefore = db.prepare('SELECT secret_enc FROM svc_bot_hooks WHERE id = ?').get(hook.id).secret_enc;
  db.prepare("UPDATE svc_connections SET secret_enc = 'broken' WHERE id = ?").run(cid);
  assert.throws(() => rotateSvcSecretKey(db, dbPath, { mark: 'bad' }), /비밀값을 현재 열쇠로 열 수 없어요/);
  assert.throws(() => start(), /비밀값을 현재 열쇠로 열 수 없어요/);
  assert.equal(db.prepare('SELECT secret_enc FROM svc_bot_hooks WHERE id = ?').get(hook.id).secret_enc, hookBefore);
  assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'svc_secret_fp'").get().value, svcKeyFingerprint(fresh));
  assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'svc_secret_rotate_mark'").get(), undefined);
  assert.equal(existsSync(`${keyFile}.next`), false);
  db.prepare('UPDATE svc_connections SET secret_enc = ? WHERE id = ?').run(locked, cid);
  assert.equal(rotateSvcSecretKey(db, dbPath).relocked, 2);
  db.close();
  s = start();
  assert.deepEqual(s.svcConnect.openConnectionSecret(cid), { token: 'rotate-me' });
  await s.close();
  rmSync(d2, { recursive: true, force: true });
});

test('room.env 의 ROOM_SVC_KEY_ROTATE: 값이 새로우면 켤 때 한 번 바꾸고, 같은 값으로 다시 켜면 바꾸지 않아요', async () => {
  const d3 = mkdtempSync(join(tmpdir(), 'svc-rotate-env-'));
  const dbPath = join(d3, 'rooms.db');
  const start = (svcKeyRotate) => createRoomServer({ dbPath, rateLimit: false, serviceBots: true, svcConnectors: true, svcProviders: [fake], svcKeyRotate });
  let s = start('');
  const cid = s.svcConnect.saveConnection({ scope: 'server', provider: 'fake', secret: { token: 'env-rotate' } });
  await s.close();
  const k0 = readFileSync(`${dbPath}.svc-secret.key`);
  s = start('20261203');
  assert.deepEqual(s.svcConnect.openConnectionSecret(cid), { token: 'env-rotate' });
  await s.close();
  const k1 = readFileSync(`${dbPath}.svc-secret.key`);
  assert.notDeepEqual(k1, k0);
  s = start('20261203');
  await s.close();
  assert.deepEqual(readFileSync(`${dbPath}.svc-secret.key`), k1, '같은 값이면 한 번만');
  rmSync(d3, { recursive: true, force: true });
});

test('실행 중인 서버가 열쇠 잠금을 쥐고 있으면 교체 명령이 기다리지 않고 거절돼요', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'svc-rotate-lock-'));
  const dbPath = join(dir, 'rooms.db');
  const script = fileURLToPath(new URL('../src/server.js', import.meta.url));
  const run = (...args) => spawnSync(process.execPath, ['--no-warnings', script, ...args], {
    env: { PATH: process.env.PATH, ROOM_DB: dbPath }, encoding: 'utf8', timeout: 5000,
  });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const lock = new DatabaseSync(`${dbPath}.svc-secret.lock.sqlite`);
  try {
    lock.exec('BEGIN EXCLUSIVE');
    for (const args of [[], ['--rotate-svc-secret-key']]) {
      const result = run(...args);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /DB를 쓰는 서버를 내리고/);
      assert.equal(existsSync(dbPath), false);
    }
  } finally {
    lock.close();
  }
  const result = run('--rotate-svc-secret-key');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(`${dbPath}.svc-secret.key`).length, 32);
});

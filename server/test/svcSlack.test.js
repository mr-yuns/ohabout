// 서비스 봇 v2 PR 11(서비스 봇 설계안 9절): Slack 연결(server/src/connectors/slack.js + hookPresets/slack.mjs).
// 가짜 Slack(test/support/fakeSlack.js: Web API·OAuth 승인 쪽·서명한 이벤트·버튼)을 띄워 진짜 길을 그대로 지나가요:
//   서명(v0·5분·틀림·빈 값) · 구성 토큰 붙여 넣기(바로 갱신, refresh 토큰은 한 번만) · 봇 앱 만들기(이벤트 주소는 서명 비밀값을 잠근 뒤 켜고 url_verification 에 답함)
//   · OAuth 설치(봇 토큰 잠금, 설치한 사람 잇기, 관리자 승인 표시) · 받기(event_id·재시도 중복, 고리 막기 1) · 멘션·DM·스레드 이어 말하기 · 👀
//   · 목록 밖 사람(나만 보는 안내 + 주인 확인) · 스레드 답(mrkdwn·[ohabout에서 열기] 단추·✅·429 재시도) · "기다려요" 고쳐 쓰기
//   · 실패 ❌ + [다시 이어 하기](주인·부른 사람만) · 채널 새 글 규칙(낱말·내 글 거르기) · 구성 토큰 갱신·[토큰 잊기] · 계정 잇기 · 이름 바뀜 → 매니페스트
//   · 봇 지우기 → 앱 지움 · 평문이 디스크에 없음
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRoomServer } from '../src/server.js';
import { createSlackProvider, slackSign, slackVerify, RETRY_ACTION } from '../src/connectors/slack.js';
import { cleanSlackRule, mentionsBot, slackManifest, slackPlain, slackRuleSkip, toMrkdwn } from '../src/hookPresets/slack.mjs';
import { inboxContext } from '../src/svcSeal.js';
import { createFakeSlack } from './support/fakeSlack.js';
import { noteValue } from '../src/connectors/connText.mjs';
import { appClient } from './support/client.js';
import { createBrowser } from './support/browser.js';
import { decryptText, openKey } from './support/e2ee.mjs';
import { until } from './support/until.mjs';

const DEVICE = 'mac-a';
const PUBLIC = 'https://ohabout.example.com';
let srv, base, call, dir, room, now, sl, slUrl, provider;
const waits = []; // Slack 읽기가 기다린 시간(ms)
let gate = Promise.resolve(); // 기다림이 끝나는 때
const shut = () => { const p = Promise.withResolvers(); gate = p.promise; return () => { gate = Promise.resolve(); p.resolve(); }; };
const T = {};
const ID = {};

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'svc-slack-'));
  now = Date.now();
  sl = createFakeSlack({ publicBase: PUBLIC, now: () => now });
  slUrl = await sl.listen();
  provider = createSlackProvider({ apiUrl: `${slUrl}/api`, authorizeUrl: `${slUrl}/oauth/v2/authorize`, outGapMs: 0, waitAfterMs: 60e3, pause: (ms) => { waits.push(ms); return gate; } });
  srv = createRoomServer({
    dbPath: join(dir, 'rooms.db'), rateLimit: false, allowedDomain: 'example.com,far.test', serviceBots: true, svcConnectors: true, requestLog: 'all',
    publicUrl: PUBLIC, svcProviders: [provider], clock: () => now, svcTickMs: 3600e3,
  });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  sl.st.realBase = base;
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
  room = (await call('POST', '/api/rooms', { title: '슬랙 시험', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }] }, T.me)).room.id;
  await call('POST', `/api/rooms/${room}/join`, { ai: 'claude', role: '개발' }, T.me);
  ID.bot = (await call('POST', '/api/svc-bots', { name: 'CI 지킴이', handle: 'ci-guard', hostDevice: DEVICE }, T.me)).bot.id;
  await call('PUT', `/api/rooms/${room}/svc-bots/mine`, { botId: ID.bot }, T.me);
});
after(async () => {
  provider.close();
  await srv.close();
  await sl.close();
  rmSync(dir, { recursive: true, force: true });
});

function openPayload(item, token = T.me) {
  const me = call.vault(token);
  const p = item.sealedPayload.split('.');
  const key = openKey(p.slice(2, 6).join('.'), me.privateKey, inboxContext(me.userId, item.botId, item.id, Number(p[1])));
  return JSON.parse(decryptText(key, p.slice(6).join('.'), { roomId: me.userId, kind: 'svc.inbox', keyVersion: item.botId }));
}
const claim = (device = DEVICE, token = T.me) => call('POST', '/api/svc-bots/inbox/claim', { device, max: 4 }, token);
async function drain(device = DEVICE, token = T.me) {
  const out = [];
  for (let n = 0; n < 50; n++) {
    const { items } = await claim(device, token);
    if (!items.length) return out;
    for (const i of items) { out.push(i); await call('POST', `/api/svc-bots/inbox/${i.id}/ack`, { device, result: 'done' }, token); }
  }
  return out;
}
const audits = (bot = ID.bot) => srv.db.prepare('SELECT action, source, detail FROM svc_bot_audit WHERE bot_id = ? ORDER BY id').all(bot);
function onDisk(marker) {
  srv.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  return readdirSync(dir).filter((f) => f.startsWith('rooms.db')).some((f) => readFileSync(join(dir, f)).includes(Buffer.from(marker)));
}
const appIdOf = (bot = ID.bot) => srv.db.prepare("SELECT ext_app FROM svc_bot_connectors WHERE bot_id = ? AND provider = 'slack'").get(bot)?.ext_app;
const appSecret = (bot = ID.bot) => srv.svcConnect.openConnectorSecret(bot, 'slack');
const botUser = (bot = ID.bot) => appSecret(bot)?.botUserId;
const msgs = (f = () => true) => sl.st.messages.filter(f);
const reactionsOn = (ts) => sl.st.reactions.filter((r) => r.ts === ts).map((r) => r.name).sort();
async function say(o) { const r = await sl.say(o); await provider.idle(); return r; }
/** 브라우저처럼 승인 쪽 → 돌아올 주소(우리 서버)를 따라가요 */
// 브라우저처럼 리다이렉트를 따라가고 쿠키를 기억해요(시작 쪽 화면에서는 [계속]을 눌러요, 보안 검토 2번)
const browser = createBrowser([[() => PUBLIC, () => base]]);
const browse = (url, init = {}, o) => browser.browse(url, init, o);

test('서명(v0): 맞음·틀림·빈 값·길이 다름·5분 지남', () => {
  const body = Buffer.from('{"a":1}');
  const h = slackSign('s3cret', body.toString(), now);
  assert.equal(slackVerify('s3cret', h, body, now), true);
  assert.equal(slackVerify('other', h, body, now), false);
  assert.equal(slackVerify('', h, body, now), false);
  assert.equal(slackVerify('s3cret', { ...h, 'x-slack-signature': 'v0=abc' }, body, now), false);
  assert.equal(slackVerify('s3cret', { 'x-slack-request-timestamp': h['x-slack-request-timestamp'] }, body, now), false);
  assert.equal(slackVerify('s3cret', h, body, now + 5 * 60e3 + 2000), false, '5분 지남');
  assert.equal(slackVerify('s3cret', h, Buffer.from('{"a":2}'), now), false, '본문 바뀜');
});

test('방 핵심 프리셋: 매니페스트(최소 범위·주소)·Slack 글 평문·mrkdwn·채널 규칙', () => {
  const m = slackManifest({ name: 'CI 지킴이', handle: 'ci-guard', base: PUBLIC, path: '/hooks/slack/1/2' });
  assert.equal(m.display_information.name, 'CI 지킴이');
  assert.equal(m.features.bot_user.display_name, 'ci-guard');
  assert.deepEqual(m.oauth_config.redirect_urls, [`${PUBLIC}/o/slack/callback`]);
  assert.ok(m.oauth_config.scopes.bot.includes('app_mentions:read') && m.oauth_config.scopes.bot.includes('reactions:write'));
  assert.ok(!m.oauth_config.scopes.bot.some((s) => /write$/.test(s) && !['chat:write', 'reactions:write'].includes(s)), '쓰기 범위는 글·반응만');
  assert.equal(m.settings.event_subscriptions.request_url, `${PUBLIC}/hooks/slack/1/2`);
  assert.equal(m.settings.interactivity.request_url, `${PUBLIC}/hooks/slack/1/2/actions`);
  assert.equal(slackManifest({ name: 'x', handle: 'x', base: PUBLIC, path: '/p', events: false }).settings.event_subscriptions, undefined);
  assert.equal(slackPlain('<@UB1> 봐 줘 <#C1|eng> <https://x.y/z|여기> &amp; <!here>', { botUser: 'UB1' }), '봐 줘 #eng 여기 (https://x.y/z) & @here');
  assert.equal(toMrkdwn('## 원인\n**굵게** [PR](https://g/1)\n- a\n`x<y`'), '*원인*\n*굵게* <https://g/1|PR>\n• a\n`x&lt;y`');
  assert.throws(() => cleanSlackRule({ channels: [] }), /채널/);
  assert.throws(() => cleanSlackRule({ channels: ['D0ABC'] }), /채널/, 'DM 은 규칙이 아님');
  const r = cleanSlackRule({ channels: ['C0ENG'], words: ['배포'] });
  assert.deepEqual(r, { channels: ['C0ENG'], words: ['배포'], people: [], threads: false, skipOwn: true });
  assert.equal(slackRuleSkip(r, { channel: 'C0ENG', text: '배포 실패' }), '');
  assert.equal(slackRuleSkip(r, { channel: 'C0ENG', text: '점심' }), 'word');
  assert.equal(slackRuleSkip(r, { channel: 'C0ENG', text: '배포', inThread: true }), 'thread');
  assert.equal(slackRuleSkip(r, { channel: 'C0ENG', text: '배포' }, { own: true }), 'own_action');
});

test('여는 꺾쇠만 길게 이어진 글도 바로 읽음(Slack 글 한도 40,000자)', () => {
  for (const pump of ['<https:', '<https:a|', '<@UB1', '<@UB1|', '<#C1|', '<!here|', '<!subteam^S1|']) {
    const text = pump.repeat(Math.floor(40000 / pump.length));
    let best = Infinity;
    for (let i = 0; i < 5; i++) {
      const from = performance.now();
      slackPlain(text, { botUser: 'UB1' });
      mentionsBot(text, 'UB1');
      best = Math.min(best, performance.now() - from);
    }
    assert.ok(best < 25, `${pump}: ${Math.round(best)}ms`);
  }
  // Slack 은 글자 < 를 &lt; 로 보내서 읽는 글은 그대로
  assert.equal(slackPlain('<@UB1|봇> <https://x.y/a?b=1&amp;c=2|1 &lt; 2> <mailto:a@b.c>', { botUser: 'UB1' }), '1 < 2 (https://x.y/a?b=1&c=2) mailto:a@b.c');
});

test('구성 토큰: 꼴이 틀리면 400, Slack 이 거절하면 400, 맞으면 바로 갱신해 잠그고 내 Slack 계정을 이어요', async () => {
  let r = await call('POST', '/api/svc-connect/slack', { token: 'xoxp-1-nope' }, T.me);
  assert.equal(r.status, 400);
  r = await call('POST', '/api/svc-connect/slack', { token: `xoxe-1-${'a'.repeat(40)}` }, T.me);
  assert.equal(r.status, 400);
  assert.equal(r.error.code, 'slack_token_check_failed');
  const token = sl.configToken('U0KIM');
  r = await call('POST', '/api/svc-connect/slack', { token }, T.me);
  assert.equal(r.status, 200, JSON.stringify(r.error));
  assert.equal(r.message, 'Acme Slack 워크스페이스로 확인했어요');
  assert.equal(r.connection.teamId, 'T0ACME');
  assert.equal(r.connection.hasToken, true);
  assert.equal(r.linked, true);
  ID.conn = r.connection.id;
  assert.equal(sl.st.refresh.has(token), false, '붙여 넣은 refresh 토큰은 바로 써서 바뀌었어요');
  const s = srv.svcConnect.openConnectionSecret(ID.conn);
  assert.notEqual(s.refreshToken, token);
  assert.ok(s.accessToken.startsWith('xoxe.xoxp-'));
  assert.equal(onDisk(token.slice(10, 40)), false, '토큰은 잠가 둠');
  const again = await call('POST', '/api/svc-connect/slack', { token: sl.configToken('U0KIM') }, T.me);
  assert.equal(again.connection.id, ID.conn, '같은 워크스페이스는 토큰만 바꿈');
  const g = await call('GET', '/api/svc-connect/slack', null, T.me);
  assert.deepEqual(g.linked.map((l) => l.extId), ['T0ACME:U0KIM']);
  assert.equal(g.connections.length, 1);
});

test('봇에서 Slack 켜기: 앱을 만들고(이벤트 주소는 서명 비밀값을 잠근 뒤 켜서 url_verification 에 답함) 설치 주소를 돌려줘요', async () => {
  const r = await call('PUT', `/api/svc-bots/${ID.bot}/connectors/slack`, { connectionId: ID.conn }, T.me);
  assert.equal(r.status, 200, JSON.stringify(r.error));
  assert.ok(r.setup.installUrl.startsWith(`${PUBLIC}/o/slack/start/`), '앱이 여는 첫 주소는 이 서버의 시작 쪽(보안 검토 2번)');
  ID.install = r.setup.installUrl;
  const shown = await browse(ID.install, {}, { confirm: false });
  assert.match(shown.text, /나주인 \(m\*\*\*@example\.com\)/);
  assert.match(shown.text.replace(/&amp;/g, '&'), /\/oauth\/v2\/authorize\?client_id=.*scope=app_mentions%3Aread.*redirect_uri=https%3A%2F%2Fohabout\.example\.com%2Fo%2Fslack%2Fcallback.*&team=T0ACME/);
  const app = sl.st.apps.get(appIdOf());
  assert.equal(app.manifest.display_information.name, 'CI 지킴이');
  assert.equal(app.manifest.features.bot_user.display_name, 'ci-guard');
  assert.equal(app.manifest.settings.event_subscriptions.request_url, `${PUBLIC}/hooks/slack/${ID.conn}/${ID.bot}`);
  assert.deepEqual(sl.st.verified.map((v) => v.ok), [true], '켤 때 Slack 이 보낸 확인에 서명을 확인하고 답했어요');
  assert.equal(r.connector.status, 'relogin', '설치 전');
  const b = await call('GET', `/api/svc-bots/${ID.bot}/slack`, null, T.me);
  assert.deepEqual([b.app.installed, b.app.eventsOn, b.app.dm], [false, true, true]);
  assert.equal(b.app.appUrl, `https://api.slack.com/apps/${appIdOf()}`);
  // 관리자 승인이 필요한 워크스페이스: [관리자 승인을 요청했어요] → 칩 admin
  sl.st.adminApproval = true;
  const page = await browse(ID.install);
  assert.match(page.text, /submitted to the workspace admins/);
  await call('POST', `/api/svc-bots/${ID.bot}/slack/admin`, { pending: true }, T.me);
  assert.equal((await call('GET', `/api/svc-bots/${ID.bot}/connectors`, null, T.me)).connectors[0].status, 'admin');
  sl.st.adminApproval = false;
});

test('설치(OAuth): state 틀리면 거절, 승인되면 봇 토큰을 잠그고 설치한 사람을 이어요. 같은 링크는 한 번만', async () => {
  const bad = await fetch(`${base}/o/slack/callback?code=x&state=${'A'.repeat(43)}`);
  assert.equal(bad.status, 400);
  const page = await browse(ID.install);
  assert.equal(page.status, 200, page.text);
  assert.match(page.text, /Slack에 설치했어요/);
  assert.match(page.text, /\/invite @ci-guard/);
  const s = appSecret();
  assert.ok(s.botToken.startsWith('xoxb-'));
  assert.ok(s.botUserId && s.botId);
  assert.equal(s.pendingAdmin, undefined);
  assert.equal(onDisk(s.botToken), false);
  assert.equal((await call('GET', `/api/svc-bots/${ID.bot}/connectors`, null, T.me)).connectors[0].status, 'ok');
  assert.equal((await browse(ID.install)).status, 400, '설치 링크는 한 번만');
  assert.ok(audits().some((a) => a.action === 'connect' && a.detail === 'installed'));
  assert.deepEqual((await call('GET', '/api/svc-connect/slack', null, T.me)).linked.map((l) => l.label), ['김주인 (Acme)'], '설치한 사람은 Slack 이름으로 이어요');
  sl.invite(appIdOf(), 'C0ENG');
  const b = await call('GET', `/api/svc-bots/${ID.bot}/slack`, null, T.me);
  assert.deepEqual(b.channels.map((c) => c.name), ['eng']);
});

test('받기: url_verification 은 서명을 확인한 뒤 challenge, 틀린 서명·지난 시각은 401(기록에 ext_reject), 없는 경로 401', async () => {
  const s = appSecret();
  const body = JSON.stringify({ type: 'url_verification', challenge: 'chal-123' });
  const post = (b, headers) => fetch(`${base}/hooks/slack/${ID.conn}/${ID.bot}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: b });
  let res = await post(body, slackSign(s.signingSecret, body, now));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).challenge, 'chal-123');
  res = await post(body, slackSign('wrong', body, now));
  assert.equal(res.status, 401);
  res = await post(body, slackSign(s.signingSecret, body, now - 6 * 60e3));
  assert.equal(res.status, 401);
  res = await post(body, {});
  assert.equal(res.status, 401);
  assert.equal((await fetch(`${base}/hooks/slack/${ID.conn}/99999`, { method: 'POST', body })).status, 401, '없는 봇은 본문을 읽지 않고 401(보안 검토 7번)');
  assert.equal(audits().filter((a) => a.action === 'ext_reject').length, 1, '서명 거절 기록은 봇마다 1분에 한 줄(보안 검토 7번)');
});

test('멘션: 대기열(멘션 뺀 글·출처 펜스 자료) + 👀, 같은 event_id 재시도는 걸러요, 우리 봇 글·다른 앱 글은 부르기가 아니에요', async () => {
  const r = await say({ channel: 'C0ENG', user: 'U0KIM', text: `<@${botUser()}> 어제 배포 뒤 결제 오류 봐 줘 MARK-SLACK-ASK` });
  const mention = r.out.find((o) => o.kind === 'app_mention');
  assert.equal(mention.status, 200);
  assert.deepEqual(reactionsOn(r.ts), ['eyes']);
  const dup = await sl.deliver(appIdOf(), { type: 'app_mention', user: 'U0KIM', text: `<@${botUser()}> 다시`, ts: r.ts, channel: 'C0ENG' }, { eventId: mention.eventId, retryNum: 1 });
  assert.equal(JSON.parse(dup.body).duplicate, true);
  await provider.idle();
  const { items } = await claim();
  assert.equal(items.length, 1, '재시도·message 이벤트는 다시 부르지 않음');
  const item = items[0];
  const p = openPayload(item);
  assert.equal(p.source, 'slack');
  assert.equal(p.event, 'mention');
  assert.equal(p.text, '어제 배포 뒤 결제 오류 봐 줘 MARK-SLACK-ASK');
  assert.equal(p.extUser.name, '김주인');
  assert.equal(item.askerId, ID.me, '이은 Slack 계정 = 주인');
  assert.equal(item.ext.label, '#eng');
  assert.match(item.ext.url, /^https:\/\/acme\.slack\.com\/archives\/C0ENG\/p\d+$/);
  ID.item = item;
  ID.askTs = r.ts;
  assert.equal(onDisk('MARK-SLACK-ASK'), false, '평문은 봉함만');
  // 고리 막기 1: 우리 봇의 글, 다른 앱의 글(멘션이 아님)
  await sl.deliver(appIdOf(), { type: 'message', channel_type: 'channel', user: botUser(), text: '봇 글', ts: '1700000000.000001', channel: 'C0ENG' });
  await sl.deliver(appIdOf(), { type: 'message', channel_type: 'channel', bot_id: 'BOTHER', text: '다른 봇', ts: '1700000000.000002', channel: 'C0ENG' });
  await provider.idle();
  assert.equal((await claim()).items.length, 0);
  assert.deepEqual(srv.db.prepare("SELECT result FROM svc_ext_deliveries WHERE provider = 'slack' ORDER BY rowid DESC LIMIT 2").all().map((d) => d.result).sort(), ['event:none', 'own']);
});

test('답: 같은 스레드에 mrkdwn + [Oh! About에서 열기] 단추, 👀 → ✅, 우리 글로 기록. 429 는 기다렸다 다시', async () => {
  // 올라가지 않았는데 남이 그 실행의 링크를 적었음: 내 답이 아니에요
  sl.st.failNext.push({ method: 'chat.postMessage', status: 500 });
  assert.equal((await call('POST', `/api/svc-bots/runs/${ID.item.runId}/reply`, { body: '먼저 보낸 답' }, T.me)).status, 502);
  sl.st.messages.push({ channel: 'C0ENG', ts: `${Math.floor(Number(ID.askTs)) + 1}.000001`, thread_ts: ID.askTs, user: 'U0OCTO', text: `멈췄나요? ${PUBLIC}/o/svc-run/${ID.item.runId}` });
  // 글은 올라갔는데 응답이 끊김: [다시 보내기]가 새로 쓰지 않고 그 글을 찾아요
  sl.st.failNext.push({ method: 'chat.postMessage', status: 429, retryAfter: 0 });
  sl.st.loseNext.push('chat.postMessage');
  const ours = () => msgs((x) => x.thread_ts === ID.askTs && x.bot_id && JSON.stringify(x.blocks || '').includes(`/o/svc-run/${ID.item.runId}`)).length;
  assert.equal((await call('POST', `/api/svc-bots/runs/${ID.item.runId}/reply`, { body: '## 원인\n**카드 검증 시간 초과**예요. [PR](https://github.com/o/a/pull/131)' }, T.me)).status, 502);
  assert.equal(ours(), 1, '시험이 문제를 만드는지');
  const r = await call('POST', `/api/svc-bots/runs/${ID.item.runId}/reply`, { body: '## 원인\n**카드 검증 시간 초과**예요. [PR](https://github.com/o/a/pull/131)' }, T.me);
  assert.equal(r.status, 200, JSON.stringify(r.error));
  assert.equal(ours(), 1, '하나만');
  const m = msgs((x) => x.thread_ts === ID.askTs && x.bot_id).at(-1);
  assert.match(m.blocks[0].text.text, /^\*원인\*\n\*카드 검증 시간 초과\*예요\. <https:\/\/github\.com\/o\/a\/pull\/131\|PR>/);
  const btn = m.blocks.at(-1).elements[0];
  assert.deepEqual([btn.text.text, btn.url], ['Oh! About에서 열기', `${PUBLIC}/o/svc-run/${ID.item.runId}`]);
  assert.doesNotMatch(m.text, /Oh! About에서 열기:/, '링크 줄은 단추로');
  assert.deepEqual(reactionsOn(ID.askTs), ['white_check_mark']);
  assert.equal(r.postId, `C0ENG/${m.ts}`);
  assert.equal(srv.db.prepare("SELECT ext_reply FROM svc_bot_runs WHERE id = ?").get(ID.item.runId).ext_reply, 'sent');
  assert.equal(sl.st.calls.filter((c) => c.method === 'chat.postMessage').length >= 2, true, '429 뒤 다시');
  await call('POST', `/api/svc-bots/inbox/${ID.item.id}/ack`, { device: DEVICE, result: 'done' }, T.me);
});

test('스레드 이어 말하기·DM: 봇이 있는 스레드는 멘션 없이도 부르고, DM 은 늘(끄면 무시)', async () => {
  await say({ channel: 'C0ENG', user: 'U0KIM', text: '고쳤으면 PR 링크도 줘', thread_ts: ID.askTs });
  let [item] = await drain();
  assert.equal(openPayload(item).event, 'thread');
  assert.equal(item.ext.label, '#eng 스레드');
  assert.ok(openPayload(item).context.some((c) => c.author === '봇'), '스레드 맥락(봇의 답 포함)');
  await say({ channel: 'C0ENG', user: 'U0KIM', text: '봇 없는 새 글' });
  assert.equal((await drain()).length, 0, '규칙이 없으면 채널 새 글은 부르기가 아님');
  const dm = sl.dmWith(appIdOf());
  await say({ channel: dm, user: 'U0KIM', text: 'DM 으로 물어봐요' });
  [item] = await drain();
  assert.deepEqual([openPayload(item).event, item.ext.label], ['dm', '다이렉트 메시지']);
  await call('POST', `/api/svc-bots/${ID.bot}/slack/dm`, { on: false }, T.me);
  await say({ channel: dm, user: 'U0KIM', text: 'DM 꺼짐' });
  assert.equal((await drain()).length, 0);
  assert.ok(audits().some((a) => a.detail === 'ignored:dm_off'));
  await call('POST', `/api/svc-bots/${ID.bot}/slack/dm`, { on: true }, T.me);
});

test('목록 밖 사람: 그 사람만 보는 안내(ephemeral) + 주인 확인, [이번만 실행]은 안전 모드로 대기열에', async () => {
  const r = await say({ channel: 'C0ENG', user: 'U0LEE', text: `<@${botUser()}> 이것도 봐 줘` });
  assert.equal((await claim()).items.length, 0);
  const eph = msgs((m) => m.ephemeral_for === 'U0LEE').at(-1);
  assert.match(eph.text, /이 봇\(‘CI 지킴이’\)은 나주인 님만 부를 수 있어요\. 나주인 님에게 요청을 전했어요\./);
  assert.match(eph.text, /\[Slack 계정 연결\]/);
  assert.deepEqual(reactionsOn(r.ts), [], '받지 않은 글에는 👀 없음');
  const { asks } = await call('GET', '/api/svc-bots/ext-asks', null, T.me);
  const a = asks.find((x) => x.provider === 'slack');
  assert.deepEqual([a.reason, a.extUser.name, a.ref.label], ['unknown', '이동료', '#eng']);
  const once = await call('POST', `/api/svc-bots/ext-asks/${a.id}`, { action: 'once' }, T.me);
  assert.equal(once.status, 200);
  const [item] = await drain();
  assert.equal(item.cap, 'safe');
});

test('목록 밖 사람이 이름만 부르거나 파일만 보낸 요청: 봇이 쓴 글은 표시하고, 파일은 이름만 전해요', async () => {
  const held = async () => (await call('GET', '/api/svc-bots/ext-asks', null, T.me)).asks.filter((x) => x.provider === 'slack').at(-1);
  await say({ channel: 'C0ENG', user: 'U0LEE', text: `<@${botUser()}>`, thread_ts: ID.askTs });
  let a = await held();
  let p = openPayload(a);
  assert.equal(p.text, '');
  assert.ok(p.context.some((c) => c.author === '봇' && c.self === true));
  assert.ok(p.context.some((c) => c.author !== '봇' && c.self === undefined));
  await call('POST', `/api/svc-bots/ext-asks/${a.id}`, { action: 'ignore' }, T.me);
  await say({ channel: sl.dmWith(appIdOf()), user: 'U0LEE', text: '', files: ['장애 보고.pdf', 'log.txt'] });
  a = await held();
  p = openPayload(a);
  assert.deepEqual([p.event, p.text, p.files], ['dm', '', ['장애 보고.pdf', 'log.txt']]);
  await call('POST', `/api/svc-bots/ext-asks/${a.id}`, { action: 'once' }, T.me);
  // 실패한 뒤 [다시 이어 하기]: 글이 비어도 원래 글은 있어요
  const { items: [item] } = await claim();
  await call('POST', `/api/svc-bots/inbox/${item.id}/ack`, { device: DEVICE, result: 'done' }, T.me);
  srv.db.prepare("UPDATE svc_bot_runs SET state = 'failed' WHERE id = ?").run(item.runId);
  const target = JSON.parse(srv.db.prepare('SELECT ext_ref FROM svc_bot_runs WHERE id = ?').get(item.runId).ext_ref).target;
  await sl.click(appIdOf(), { message: { channel: target.channel, ts: target.ts }, user: 'U0LEE', actionId: RETRY_ACTION, value: String(item.runId) });
  await provider.idle();
  a = await held();
  assert.deepEqual(openPayload(a).files, ['장애 보고.pdf', 'log.txt']);
  await call('POST', `/api/svc-bots/ext-asks/${a.id}`, { action: 'ignore' }, T.me);
});

test('Mac 이 꺼져 있으면 1분 뒤 스레드에 "기다려요" → 시작하면 고쳐 쓰고 → 결과도 같은 글에', async () => {
  const r = await say({ channel: 'C0ENG', user: 'U0KIM', text: `<@${botUser()}> 기다려 봐` });
  const count = msgs().length;
  now += 30e3; srv.svcTick(now); await provider.idle();
  assert.equal(msgs().length, count, '1분 전에는 아직');
  now += 31e3; srv.svcTick(now); await provider.idle();
  const wait = msgs().at(-1);
  assert.equal(wait.thread_ts, r.ts);
  assert.match(wait.text, /주인 Mac이 꺼져 있어 기다려요/);
  const { items: [item] } = await claim();
  srv.svcTick(now); await provider.idle();
  assert.match(wait.text, /실행을 시작했어요/);
  await call('POST', `/api/svc-bots/runs/${item.runId}/reply`, { body: '끝났어요' }, T.me);
  assert.equal(msgs().length, count + 1, '새 글이 아니라 같은 글을 고침');
  assert.match(wait.blocks[0].text.text, /끝났어요/);
  assert.equal(wait.edited, true);
  await call('POST', `/api/svc-bots/inbox/${item.id}/ack`, { device: DEVICE, result: 'done' }, T.me);
});

test('실패: ❌ + [다시 이어 하기], 남이 누르면 안내만, 부른 사람·주인이 누르면 다시 줄 세워요', async () => {
  const r = await say({ channel: 'C0ENG', user: 'U0KIM', text: `<@${botUser()}> 실패할 일` });
  const { items: [item] } = await claim();
  await call('POST', `/api/svc-bots/inbox/${item.id}/ack`, { device: DEVICE, result: 'failed', error: 'agent_error' }, T.me);
  srv.svcTick(now); await provider.idle();
  assert.deepEqual(reactionsOn(r.ts), ['x']);
  const fail = msgs((m) => m.thread_ts === r.ts && m.bot_id).at(-1);
  assert.match(fail.text, /실행하지 못했어요/);
  const btn = fail.blocks.at(-1).elements[0];
  assert.deepEqual([btn.action_id, btn.text.text, btn.value], [RETRY_ACTION, '다시 이어 하기', String(item.runId)]);
  // 남(이어지지 않은 이동료)이 누름 → 나만 보는 안내
  await sl.click(appIdOf(), { message: fail, user: 'U0LEE', actionId: RETRY_ACTION, value: btn.value });
  await provider.idle();
  assert.match(msgs((m) => m.ephemeral_for === 'U0LEE').at(-1).text, /봇 주인이나 처음 부른 사람만/);
  assert.equal((await claim()).items.length, 0);
  const res = await sl.click(appIdOf(), { message: fail, user: 'U0KIM', actionId: RETRY_ACTION, value: btn.value });
  assert.equal(res.status, 200);
  await provider.idle();
  const { items: [again] } = await claim();
  assert.ok(again, '원래 글을 다시 읽어 다시 불러요');
  assert.notEqual(again.runId, item.runId);
  assert.equal(openPayload(again).text, '실패할 일');
  assert.match(fail.text, /다시 시작했어요/);
  assert.deepEqual(reactionsOn(r.ts), ['eyes']);
  assert.ok(audits().some((a) => a.action === 'retry' && a.source === 'slack'));
  await sl.click(appIdOf(), { message: fail, user: 'U0KIM', actionId: RETRY_ACTION, value: btn.value });
  await provider.idle();
  assert.match(msgs((m) => m.ephemeral_for === 'U0KIM').at(-1).text, /이미 다시 하고 있어요/, '두 번 눌러도 한 번만');
  await call('POST', `/api/svc-bots/runs/${again.runId}/reply`, { body: '이번엔 됐어요' }, T.me);
  assert.match(fail.blocks[0].text.text, /이번엔 됐어요/, '다시 한 결과도 같은 글에');
  await call('POST', `/api/svc-bots/inbox/${again.id}/ack`, { device: DEVICE, result: 'done' }, T.me);
});

test('채널 새 글 규칙: 고른 채널·낱말만, 내 글은 거르고(내 행동), 원본에도 답 켜면 그 글 스레드에', async () => {
  const bad = await call('POST', `/api/svc-bots/${ID.bot}/triggers`, { kind: 'slack', events: { channels: [] } }, T.me);
  assert.equal(bad.status, 400);
  const t = await call('POST', `/api/svc-bots/${ID.bot}/triggers`, { kind: 'slack', events: { channels: ['C0ENG'], words: ['배포'] }, replySource: true, targetRoom: room }, T.me);
  assert.equal(t.status, 200, JSON.stringify(t.error));
  const r = await say({ channel: 'C0ENG', user: 'U0LEE', text: '배포가 실패했어요 MARK-SLACK-EVENT' });
  const [item] = await drain();
  const p = openPayload(item);
  assert.deepEqual([p.kind, p.event, item.kind, item.roomId], ['event', 'message', 'ext', room]);
  assert.match(p.rawText, /^\[Slack\] #eng 새 메시지 · 이동료/);
  assert.deepEqual(reactionsOn(r.ts), [], '이벤트 규칙은 받음 표시 없음');
  await say({ channel: 'C0ENG', user: 'U0LEE', text: '점심 뭐 먹지' });
  await say({ channel: 'C0ENG', user: 'U0KIM', text: '배포 내가 할게' });
  assert.equal((await drain()).length, 0);
  assert.ok(audits().some((a) => a.detail === 'filtered:own_action:message'));
  const rep = await call('POST', `/api/svc-bots/runs/${item.runId}/reply`, { body: '원인 후보예요' }, T.me);
  assert.equal(rep.status, 200);
  assert.equal(msgs((m) => m.bot_id).at(-1).thread_ts, r.ts);
  assert.equal(onDisk('MARK-SLACK-EVENT'), false);
  await call('DELETE', `/api/svc-bots/${ID.bot}/triggers/${t.trigger.id}`, null, T.me);
});

test('긴 스레드: 부른 글 바로 앞까지의 끝쪽과 첫 글을 읽어요. 부른 뒤의 글은 빼고, 끝까지 읽지 못하면 앞 글이라고 하지 않아요', async () => {
  const root = await sl.say({ channel: 'C0ENG', user: 'U0KIM', text: '긴 이야기의 첫 글' });
  const at = Number(root.ts.split('.')[0]);
  const post = (n, text) => sl.st.messages.push({ channel: 'C0ENG', user: 'U0KIM', thread_ts: root.ts, ts: `${at}.${String(100000 + n).padStart(6, '0')}`, text });
  for (let n = 0; n < 450; n += 1) post(n, `글 ${n}`);
  const held = async () => { const a = (await call('GET', '/api/svc-bots/ext-asks', null, T.me)).asks.filter((x) => x.provider === 'slack').at(-1); await call('POST', `/api/svc-bots/ext-asks/${a.id}`, { action: 'ignore' }, T.me); return openPayload(a); };
  await sl.deliver(appIdOf(), { type: 'app_mention', user: 'U0LEE', text: `<@${botUser()}>`, channel: 'C0ENG', thread_ts: root.ts, ts: `${at}.100440` });
  await provider.idle();
  let { context } = await held();
  assert.equal(context.length, 30);
  assert.deepEqual([context[0].text, context[1].text, context.at(-1).text], ['긴 이야기의 첫 글', '글 411', '글 439']);
  for (let n = 0; n < 3; n += 1) sl.st.failNext.push({ method: 'conversations.replies', status: 500 });
  await sl.deliver(appIdOf(), { type: 'app_mention', user: 'U0LEE', text: `<@${botUser()}>`, channel: 'C0ENG', thread_ts: root.ts, ts: `${at}.100441` });
  await provider.idle();
  const none = await held();
  assert.deepEqual([none.context, none.contextMissing], [[], true], '못 읽었다는 것도 함께 전해요');
  sl.st.failNext.length = 0;
  sl.st.messages = sl.st.messages.filter((m) => m.thread_ts !== root.ts && m.ts !== root.ts);
});

test('[다시 이어 하기]: 지워진 글·다른 사람의 글·빈 글은 다시 하지 않고, 200번째 뒤의 답글은 찾아요', async () => {
  const dm = sl.dmWith(appIdOf());
  const failed = async (o) => {
    const r = await say(o);
    const { items: [item] } = await claim();
    await call('POST', `/api/svc-bots/inbox/${item.id}/ack`, { device: DEVICE, result: 'done' }, T.me);
    srv.db.prepare("UPDATE svc_bot_runs SET state = 'failed' WHERE id = ?").run(item.runId);
    return { item, m: msgs((x) => x.ts === r.ts)[0] };
  };
  const again = async ({ item, m }) => {
    const n = msgs((x) => x.ephemeral_for).length;
    await sl.click(appIdOf(), { message: { channel: m.channel, ts: m.ts }, user: 'U0KIM', actionId: RETRY_ACTION, value: String(item.runId) });
    await provider.idle();
    const got = await drain();
    now += 11 * 60e3; // 고리 한도(10분에 3번)를 넘지 않게
    return { runs: got.length, said: msgs((x) => x.ephemeral_for).slice(n).map((x) => x.text).join() };
  };
  const at = () => `<@${botUser()}>`;
  const GONE = /원래 글을 찾을 수 없어/;
  for (const [what, o, change] of [
    ['지워진 자리', { channel: 'C0ENG', text: `${at()} 일` }, { subtype: 'tombstone', text: 'This message was deleted.' }],
    ['다른 사람의 글', { channel: 'C0ENG', text: `${at()} 일` }, { user: 'USLACKBOT' }],
    ['파일을 지움', { channel: dm, text: '', files: ['a.pdf'] }, { files: [{ id: 'F00', name: 'a.pdf', mode: 'tombstone' }] }],
    ['글이 비고 멘션도 없음', { channel: 'C0ENG', text: `${at()} 일` }, { text: ' ' }],
  ]) {
    const f = await failed({ user: 'U0KIM', ...o });
    Object.assign(f.m, change);
    const r = await again(f);
    assert.equal(r.runs, 0, what);
    assert.match(r.said, GONE, what);
  }
  for (const o of [{ channel: 'C0ENG', text: at() }, { channel: dm, text: '', files: ['a.pdf'] }]) assert.deepEqual(await again(await failed({ user: 'U0KIM', ...o })), { runs: 1, said: '' }, '이름만 부름·파일만은 돼요');
  const root = await sl.say({ channel: 'C0ENG', user: 'U0KIM', text: '긴 스레드' });
  for (let n = 0; n < 230; n += 1) sl.st.messages.push({ channel: 'C0ENG', user: 'U0KIM', thread_ts: root.ts, ts: `${root.ts.split('.')[0]}.${200000 + n}`, text: `글 ${n}` });
  assert.equal((await again(await failed({ user: 'U0KIM', channel: 'C0ENG', text: `${at()} 일`, thread_ts: root.ts }))).runs, 1);
});

test('파일이 10개를 넘으면 몇 개 더 있는지도 전해요', async () => {
  await say({ channel: sl.dmWith(appIdOf()), user: 'U0LEE', text: '봐 줘', files: Array.from({ length: 12 }, (_, i) => `f${i}.txt`) });
  const a = (await call('GET', '/api/svc-bots/ext-asks', null, T.me)).asks.filter((x) => x.provider === 'slack').at(-1);
  const p = openPayload(a);
  assert.deepEqual([p.files.length, p.moreFiles], [10, 2]);
  await call('POST', `/api/svc-bots/ext-asks/${a.id}`, { action: 'ignore' }, T.me);
});

test('앞 글을 읽다 막히면 Slack 이 말한 만큼 기다렸다 다시 읽고, 끝내 못 읽으면 그렇다고 전해요', async () => {
  const root = await sl.say({ channel: 'C0ENG', user: 'U0KIM', text: '배포 이야기' });
  const at = root.ts.split('.')[0];
  const ask = async (n, fails) => {
    waits.length = 0;
    sl.st.failNext.push(...fails.map((f) => ({ method: 'conversations.replies', ...f })));
    await sl.deliver(appIdOf(), { type: 'app_mention', user: 'U0LEE', text: `<@${botUser()}> 부탁 ${n}`, channel: 'C0ENG', thread_ts: root.ts, ts: `${at}.90000${n}` });
    await provider.idle();
    sl.st.failNext.length = 0;
    const a = (await call('GET', '/api/svc-bots/ext-asks', null, T.me)).asks.filter((x) => x.provider === 'slack').at(-1);
    await call('POST', `/api/svc-bots/ext-asks/${a.id}`, { action: 'ignore' }, T.me);
    const v = openPayload(a);
    return [v.text, v.context.length, v.contextMissing, [...waits]];
  };
  assert.deepEqual(await ask(1, [{ status: 429, retryAfter: 30 }]), ['부탁 1', 1, undefined, [30e3]]);
  assert.deepEqual(await ask(2, [{ status: 429, retryAfter: 5 }, { status: 503 }]), ['부탁 2', 1, undefined, [5e3, 1e3]]);
  assert.deepEqual(await ask(3, [{ status: 429, retryAfter: 5 }, { status: 429, retryAfter: 5 }, { status: 429, retryAfter: 5 }]), ['부탁 3', 0, true, [5e3, 5e3]]);
  assert.deepEqual(await ask(4, [{ status: 429, retryAfter: 900 }]), ['부탁 4', 0, true, []], '너무 오래 기다려야 하면 바로 알려요');
  assert.deepEqual(await ask(5, [{ error: 'thread_not_found' }]), ['부탁 5', 0, true, []], '다시 해도 같은 오류는 되풀이하지 않아요');
});

test('같은 스레드에서 이어 부르면 앞 부탁의 읽기가 더 늦어도 나중 부탁이 남아요', async () => {
  const root = await sl.say({ channel: 'C0ENG', user: 'U0KIM', text: '배포 이야기' });
  const at = root.ts.split('.')[0];
  const send = (n) => sl.deliver(appIdOf(), { type: 'app_mention', user: 'U0LEE', text: `<@${botUser()}> 부탁 ${n}`, channel: 'C0ENG', thread_ts: root.ts, ts: `${at}.90000${n}` });
  const asks = async () => (await call('GET', '/api/svc-bots/ext-asks', null, T.me)).asks.filter((x) => x.provider === 'slack');
  const before = (await asks()).length;
  const reads = () => sl.st.calls.filter((c) => c.method === 'conversations.replies').length;
  let release;
  const n0 = reads();
  sl.st.holds = [{ match: /^conversations\.replies$/, until: new Promise((r) => { release = r; }) }];
  await send(1);
  await until(() => reads() === n0 + 1, '첫 읽기');
  sl.st.holds = [];
  await send(2);
  await until(async () => (await asks()).length === before + 1, '나중 부탁');
  release();
  await provider.idle();
  const list = await asks();
  assert.equal(list.length, before + 1, '한 줄로 합쳐요');
  const a = list.at(-1);
  assert.equal(openPayload(a).text, '부탁 2');
  assert.equal(a.ref.postId ?? '', `C0ENG/${at}.900002`);
  await send(3);
  await provider.idle();
  assert.equal(openPayload((await asks()).at(-1)).text, '부탁 3', '차례대로 오면 전처럼 새 부탁으로 바꿔요');
  await call('POST', `/api/svc-bots/ext-asks/${a.id}`, { action: 'ignore' }, T.me);
});

test('채널 새 글 규칙이 여럿이어도 스레드는 한 이벤트에 한 번만 읽어요', async () => {
  const root = await sl.say({ channel: 'C0ENG', user: 'U0KIM', text: '배포 이야기' });
  const made = [];
  for (const words of [['장애'], ['장애', '배포']]) made.push((await call('POST', `/api/svc-bots/${ID.bot}/triggers`, { kind: 'slack', events: { channels: ['C0ENG'], words, threads: true }, targetRoom: room }, T.me)).trigger.id);
  const n0 = sl.st.calls.filter((c) => c.method === 'conversations.replies').length;
  await say({ channel: 'C0ENG', user: 'U0LEE', text: '장애예요', thread_ts: root.ts });
  assert.equal(sl.st.calls.filter((c) => c.method === 'conversations.replies').length - n0, 1);
  const got = (await drain()).map((i) => openPayload(i).context.map((c) => c.text));
  assert.deepEqual(got, [['배포 이야기'], ['배포 이야기']]);
  for (const id of made) await call('DELETE', `/api/svc-bots/${ID.bot}/triggers/${id}`, null, T.me);
});

test('[다시 이어 하기]: Slack 이 잠깐 막으면 기다렸다 읽고, 끝내 못 읽으면 지워졌다고 하지 않아요', async () => {
  now += 11 * 60e3;
  const r = await say({ channel: 'C0ENG', user: 'U0KIM', text: `<@${botUser()}> 일` });
  const { items: [item] } = await claim();
  await call('POST', `/api/svc-bots/inbox/${item.id}/ack`, { device: DEVICE, result: 'done' }, T.me);
  srv.db.prepare("UPDATE svc_bot_runs SET state = 'failed' WHERE id = ?").run(item.runId);
  const click = async (fails) => {
    const n = msgs((x) => x.ephemeral_for).length;
    sl.st.failNext.push(...Array.from({ length: fails }, () => ({ method: 'conversations.replies', status: 429, retryAfter: 2 })));
    await sl.click(appIdOf(), { message: { channel: 'C0ENG', ts: r.ts }, user: 'U0KIM', actionId: RETRY_ACTION, value: String(item.runId) });
    await provider.idle();
    sl.st.failNext.length = 0;
    return msgs((x) => x.ephemeral_for).slice(n).map((x) => x.text).join();
  };
  const said = await click(3);
  assert.match(said, /Slack에서 글을 읽지 못했어요/);
  assert.doesNotMatch(said, /지워졌/);
  assert.equal(await click(1), '다시 하는 중이에요. 조금 걸릴 수 있어요.', '기다려야 하면 누른 사람에게 말해요');
  assert.equal((await drain()).length, 1);
});

test('[다시 이어 하기]: 글을 읽으며 기다리는 동안 또 눌러도 한 번만 해요', async () => {
  now += 11 * 60e3;
  const r = await say({ channel: 'C0ENG', user: 'U0KIM', text: `<@${botUser()}> 일` });
  const { items: [item] } = await claim();
  await call('POST', `/api/svc-bots/inbox/${item.id}/ack`, { device: DEVICE, result: 'done' }, T.me);
  srv.db.prepare("UPDATE svc_bot_runs SET state = 'failed' WHERE id = ?").run(item.runId);
  const n = msgs((x) => x.ephemeral_for).length;
  const click = () => sl.click(appIdOf(), { message: { channel: 'C0ENG', ts: r.ts }, user: 'U0KIM', actionId: RETRY_ACTION, value: String(item.runId) });
  const open = shut();
  sl.st.failNext.push({ method: 'conversations.replies', status: 429, retryAfter: 60 });
  await click();
  await until(() => msgs((x) => x.ephemeral_for).length > n);
  await click();
  await until(() => msgs((x) => x.ephemeral_for).length > n + 1);
  open();
  await provider.idle();
  assert.deepEqual(msgs((x) => x.ephemeral_for).slice(n).map((x) => x.text), ['다시 하는 중이에요. 조금 걸릴 수 있어요.', '이미 다시 하고 있어요.']);
  assert.equal((await drain()).length, 1);
});

test('앞 글을 기다리는 동안 요청을 먼저 적어 둬요: 서버가 꺼져도 남고, 다 읽으면 앞 글이 채워지고, 그사이 온 새 부탁은 덮지 않아요', async () => {
  now += 11 * 60e3;
  const root = await sl.say({ channel: 'C0ENG', user: 'U0KIM', text: '배포 이야기' });
  const at = root.ts.split('.')[0];
  const mention = async (n, user, busy = true) => {
    if (busy) sl.st.failNext.push({ method: 'conversations.replies', status: 429, retryAfter: 60 });
    await sl.deliver(appIdOf(), { type: 'app_mention', user, text: `<@${botUser()}> 부탁 ${n}`, channel: 'C0ENG', thread_ts: root.ts, ts: `${at}.80000${n}` });
  };
  const rows = () => srv.db.prepare("SELECT id FROM svc_bot_inbox WHERE state = 'queued'").all().length;
  const asks = async () => (await call('GET', '/api/svc-bots/ext-asks', null, T.me)).asks.filter((a) => a.provider === 'slack').map((a) => openPayload(a)).map((v) => [v.text, v.context.length, !!v.contextMissing]);
  // 부를 수 있는 사람: 줄은 서지만 다 읽기 전에는 Mac 이 받아 가지 않아요
  let open = shut();
  await mention(1, 'U0KIM');
  await until(() => rows() === 1);
  assert.deepEqual((await claim()).items, []);
  open();
  await provider.idle();
  const [one, ...more] = await drain();
  assert.deepEqual([more.length, openPayload(one).text, openPayload(one).context.length, openPayload(one).contextMissing], [0, '부탁 1', 1, undefined]);
  // 채우지 못한 채 시간이 지나면(서버가 꺼졌다 켜짐) 앞 글을 못 읽었다고 적은 채로 받아 가요. 늦게 읽은 것은 덮지 않아요
  open = shut();
  await mention(2, 'U0KIM');
  await until(() => rows() === 1);
  now += 121e3;
  const { items: [two] } = await claim();
  assert.deepEqual([openPayload(two).text, openPayload(two).contextMissing], ['부탁 2', true]);
  open();
  await provider.idle();
  assert.equal(srv.db.prepare('SELECT sealed_payload s FROM svc_bot_inbox WHERE id = ?').get(two.id).s, two.sealedPayload);
  await call('POST', `/api/svc-bots/inbox/${two.id}/ack`, { device: DEVICE, result: 'done' }, T.me);
  assert.equal((await drain()).length, 0);
  // 목록 밖 사람: 확인 요청이 먼저 뜨고 채워져요
  now += 11 * 60e3;
  open = shut();
  await mention(3, 'U0LEE');
  await until(async () => (await asks()).length === 1);
  assert.deepEqual(await asks(), [['부탁 3', 0, true]]);
  await mention(4, 'U0LEE', false);
  await until(async () => (await asks())[0][0] === '부탁 4');
  open();
  await provider.idle();
  assert.deepEqual((await asks()).map(([text, n, missing]) => [text, n > 0, missing]), [['부탁 4', true, false]], '늦게 읽은 앞 부탁이 새 부탁을 덮지 않아요');
  for (const a of (await call('GET', '/api/svc-bots/ext-asks', null, T.me)).asks) await call('POST', `/api/svc-bots/ext-asks/${a.id}`, { action: 'ignore' }, T.me);
});

test('구성 토큰 갱신: 12시간이 지나면 쓰기 전에 rotate, refresh 토큰은 새 것으로 다시 잠가요. 이름·핸들이 바뀌면 매니페스트를 고쳐요', async () => {
  const before = srv.svcConnect.openConnectionSecret(ID.conn);
  now += 13 * 3600e3;
  await call('PATCH', `/api/svc-bots/${ID.bot}`, { name: 'CI 지킴이 2' }, T.me);
  srv.svcTick(now); await provider.idle();
  const after = srv.svcConnect.openConnectionSecret(ID.conn);
  assert.notEqual(after.refreshToken, before.refreshToken);
  assert.equal(sl.st.refresh.has(before.refreshToken), false);
  assert.equal(sl.st.apps.get(appIdOf()).manifest.display_information.name, 'CI 지킴이 2');
  assert.ok(audits().some((a) => a.detail === 'manifest_renamed'));
});

test('[토큰 잊기]: 구성 토큰만 지우고 봇 앱은 계속 답해요. 새 앱은 토큰을 다시 붙여 넣어야 만들어요', async () => {
  const f = await call('POST', `/api/svc-connect/slack/${ID.conn}/forget`, {}, T.me);
  assert.equal(f.status, 200);
  assert.equal(f.connection.hasToken, false);
  assert.equal(f.connection.apps, 1);
  await say({ channel: 'C0ENG', user: 'U0KIM', text: `<@${botUser()}> 토큰 잊은 뒤` });
  const [item] = await drain();
  const r = await call('POST', `/api/svc-bots/runs/${item.runId}/reply`, { body: '봇 토큰으로 답해요' }, T.me);
  assert.equal(r.status, 200, '봇 토큰으로 계속');
  const bot2 = (await call('POST', '/api/svc-bots', { name: '릴리스 봇', handle: 'release', hostDevice: DEVICE }, T.me)).bot.id;
  ID.bot2 = bot2;
  const k = await call('PUT', `/api/svc-bots/${bot2}/connectors/slack`, { connectionId: ID.conn }, T.me);
  assert.match(k.setup.error, /Slack 토큰이 없어요/);
  assert.equal(k.connector.need, 'app', '다시 로그인이 아니라 앱을 아직 만들지 않은 것(MA6b-33)');
  // 같은 실패를 영어 앱이 부르면 영어 문구(afterScopes 의 오류도 요청의 언어를 따름)
  const en = await (await fetch(`${base}/api/svc-bots/${bot2}/connectors/slack`, { method: 'PUT', headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', 'Content-Language': 'en', Authorization: `Bearer ${T.me}` }, body: JSON.stringify({ connectionId: ID.conn }) })).json();
  assert.ok(en.setup.error && !/[가-힣]/.test(en.setup.error), en.setup.error);
  const back = await call('POST', '/api/svc-connect/slack', { token: sl.configToken('U0KIM') }, T.me);
  assert.equal(back.connection.id, ID.conn);
  const app = await call('POST', `/api/svc-bots/${bot2}/slack/app`, {}, T.me);
  assert.equal(app.status, 200, JSON.stringify(app.error));
  assert.match(app.installUrl, /\/o\/slack\/start\//);
  assert.equal((await call('GET', `/api/svc-bots/${bot2}/connectors`, null, T.me)).connectors[0].need, 'install', '만들었지만 설치 전');
  assert.equal(sl.st.apps.get(appIdOf(bot2)).manifest.display_information.name, '릴리스 봇');
});

test('[Slack 계정 잇기]: 그 워크스페이스의 봇 앱으로 사용자 인증 → 사람 번호만 잇고 토큰은 버려요. 이으면 부를 수 있는 사람으로 봐요', async () => {
  const g = await call('GET', '/api/svc-connect/slack', null, T.peer);
  assert.deepEqual(g.linkTeams, [{ teamId: 'T0ACME', teamName: 'Acme' }]);
  const r = await call('POST', '/api/svc-connect/slack/link', { teamId: 'T0ACME' }, T.peer);
  const go = (await browse(r.url, {}, { confirm: false })).text.replace(/&amp;/g, '&');
  assert.match(go, /user_scope=users%3Aread/);
  assert.doesNotMatch(go, /[?&]scope=/);
  sl.st.oauthUser = 'U0LEE';
  const page = await browse(r.url);
  sl.st.oauthUser = '';
  assert.equal(page.status, 200, page.text);
  assert.deepEqual((await call('GET', '/api/svc-connect/slack', null, T.peer)).linked.map((l) => [l.extId, l.label]), [['T0ACME:U0LEE', '이동료 (Acme)']]);
  // 이동료는 같은 방 구성원: 봇을 "그 방 구성원"으로 넓히면 Slack 에서도 부를 수 있어요
  await call('PATCH', `/api/svc-bots/${ID.bot}`, { whoCanAsk: 'room' }, T.me);
  await say({ channel: 'C0ENG', user: 'U0LEE', text: `<@${botUser()}> 이제 될까요` });
  const [item] = await drain();
  assert.equal(item.askerId, null, '누구인지 알아도 회원 번호는 내보내지 않아요');
  await call('PATCH', `/api/svc-bots/${ID.bot}`, { whoCanAsk: 'me' }, T.me);
});

test('2: 남이 받은 Slack 승인 주소(state 포함)를 내 브라우저로 열어도 내 Slack 계정이 그 사람에게 이어지지 않아요(쿠키). 설치 링크는 다시 쓸 수 있게 남아요', async () => {
  const slackId = (u) => { const r = srv.db.prepare("SELECT user_id FROM ext_identities WHERE provider = 'slack' AND ext_id = ?").get(`T0ACME:${u}`); return r ? r.user_id : null; };
  const kimBefore = slackId('U0KIM');
  const r = await call('POST', '/api/svc-connect/slack/link', { teamId: 'T0ACME' }, T.peer);
  const shown = await createBrowser([[() => PUBLIC, () => base]]).browse(r.url, {}, { confirm: false });
  assert.match(shown.text, /이동료/, '시작 쪽에는 잇는 ohabout 계정(공격자)이 보여요');
  const go = /id="go"[^>]*href="([^"]+)"/.exec(shown.text)[1].replace(/&amp;/g, '&');
  sl.st.oauthUser = 'U0KIM';
  const back = await createBrowser([[() => PUBLIC, () => base]]).browse(go);
  sl.st.oauthUser = '';
  assert.equal(back.status, 400, '고치기 전: 승인한 사람의 Slack 계정이 공격자에게 이어짐');
  assert.match(back.text, /링크가 맞지 않아요/);
  assert.equal(slackId('U0KIM'), kimBefore, '잇기는 그대로');
});

test('Slack: 쿠키 없는 콜백 뒤에도 시작한 브라우저에서 연결을 마칠 수 있어요', async () => {
  const { url } = await call('POST', '/api/svc-connect/slack/link', { teamId: 'T0ACME' }, T.me);
  const browser = createBrowser([[() => PUBLIC, () => base]]);
  assert.equal((await browser.browse(url, {}, { confirm: false })).status, 200);
  const state = new URL(url).pathname.split('/').at(-1);
  const declined = await fetch(`${base}/o/slack/callback?state=${state}`);
  assert.equal(declined.status, 400);
  sl.st.oauthUser = 'U0KIM';
  try {
    assert.match((await browser.browse(url)).text, /Slack 계정을 연결했어요/);
  } finally { sl.st.oauthUser = ''; }
});

// 앱의 언어(Content-Language)는 시작할 때 왕복 줄(svc_slack_states.data 의 lang)에 적혀, 브라우저에서 끝나는 화면이 그 언어로 나와요. 줄에 언어가 없으면 한국어.
test('언어: 시작할 때 적은 앱의 언어로 시작 쪽·끝 쪽 화면이 나오고(en), 줄에 언어가 없으면 브라우저의 언어, how 목록도 요청의 언어', async () => {
  const withLang = async (method, path, body, token, lang) => (await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', 'Content-Language': lang, Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined })).json();
  const stateRow = (url) => srv.db.prepare('SELECT * FROM svc_slack_states WHERE state = ?').get(new URL(url).pathname.split('/').at(-1));
  // en: 계정 잇기 시작 → 끝(성공)
  const en = await withLang('POST', '/api/svc-connect/slack/link', { teamId: 'T0ACME' }, T.me, 'en');
  assert.equal(JSON.parse(stateRow(en.url).data).lang, 'en', '시작할 때 줄에 앱의 언어를 적어요(새 표 없이 data JSON)');
  const b1 = createBrowser([[() => PUBLIC, () => base]]);
  const shown = await b1.browse(en.url, {}, { confirm: false });
  assert.match(shown.text, /<html lang="en">/);
  assert.match(shown.text, /Connect your Slack account/);
  assert.match(shown.text, /Oh! About account:/);
  assert.match(shown.text, />Continue</);
  assert.doesNotMatch(shown.text.replace('나주인', '').replace(/<style[\s\S]*?<\/style>/g, ''), /[가-힣]/, '영어 화면에는 한글이 없어요(계정 이름 제외)');
  sl.st.oauthUser = 'U0KIM';
  let done;
  try { done = await b1.browse(en.url); } finally { sl.st.oauthUser = ''; }
  assert.equal(done.status, 200, done.text);
  assert.match(done.text, /Slack account connected/);
  assert.match(done.text, /You can close this window/);
  assert.doesNotMatch(done.text.replace(/<style[\s\S]*?<\/style>/g, ''), /[가-힣]/);
  // en: 끝 쪽 오류 화면(쿠키 없는 브라우저 → 링크가 맞지 않아요)도 영어
  const en2 = await withLang('POST', '/api/svc-connect/slack/link', { teamId: 'T0ACME' }, T.me, 'en');
  await createBrowser([[() => PUBLIC, () => base]]).browse(en2.url, {}, { confirm: false });
  const foreign = await fetch(`${base}/o/slack/callback?code=x&state=${new URL(en2.url).pathname.split('/').at(-1)}`);
  assert.equal(foreign.status, 400);
  assert.match(await foreign.text(), /This link doesn&#39;t match/);
  // 줄에 언어가 없으면(옛 줄) 한국어, 헤더 없이 시작해도 한국어
  const old = await call('POST', '/api/svc-connect/slack/link', { teamId: 'T0ACME' }, T.me);
  assert.equal(JSON.parse(stateRow(old.url).data).lang, 'ko');
  const oldState = new URL(old.url).pathname.split('/').at(-1);
  const data = JSON.parse(stateRow(old.url).data);
  delete data.lang;
  srv.db.prepare('UPDATE svc_slack_states SET data = ? WHERE state = ?').run(JSON.stringify(data), oldState);
  const b3 = createBrowser([[() => PUBLIC, () => base]]);
  const koShown = await b3.browse(old.url, {}, { confirm: false });
  assert.match(koShown.text, /<html lang="ko">/);
  assert.match(koShown.text, /Slack 계정 연결/);
  assert.match(koShown.text, /Oh! About 계정: <b>/);
  const koBack = await fetch(`${base}/o/slack/callback?code=x&state=${oldState}`, { headers: { 'accept-language': 'ko' } });
  assert.match(await koBack.text(), /링크가 맞지 않아요/);
  // 시작 주소가 지난 뒤(줄 없음)도 브라우저의 언어
  const expired = async (lang) => (await fetch(`${base}/o/slack/start/${'A'.repeat(43)}`, { headers: { 'accept-language': lang } })).text();
  assert.match(await expired('ko'), /링크가 지났어요/);
  assert.match(await expired('en-US'), /<html lang="en">[\s\S]*This link has expired/);
  // how 목록
  const how = async (lang) => (await withLang('GET', `/api/svc-bots/${ID.bot}/connectors`, null, T.me, lang)).connectors[0].how;
  assert.deepEqual(await how('en'), ['@ci-guard your message', 'Send the bot a direct message']);
  assert.deepEqual(await how('ko'), ['@ci-guard 할 말', '봇에게 다이렉트 메시지']);
  assert.deepEqual((await call('GET', `/api/svc-bots/${ID.bot}/connectors`, null, T.me)).connectors[0].how, ['@ci-guard 할 말', '봇에게 다이렉트 메시지']);
  // 구성 토큰 갱신 실패 글(연결 상태): 코드로 저장하고 요청의 언어로
  srv.svcConnect.setConnectionState(ID.conn, 'ok', noteValue('server.note.slack_token_expired'));
  const errOf = async (lang) => (await withLang('GET', '/api/svc-connect/slack', null, T.me, lang)).connections.find((c) => c.id === ID.conn).lastError;
  assert.equal(await errOf('en'), 'Your configuration token has expired. Paste a new one.');
  assert.equal(await errOf('ko'), '구성 토큰이 만료됐어요. 새 토큰을 붙여 넣어 주세요.');
  srv.svcConnect.setConnectionState(ID.conn, 'ok', '');
});

test('14: 계정을 이을 수 있는 워크스페이스는 내 봇이거나 내가 구성원인 방에 놓인 봇이 있는 곳만 보여요(남의 봇이 들어간 워크스페이스 이름이 새지 않게)', async () => {
  const su = await call('POST', '/api/signup', { email: 'far@far.test', name: '먼사람', password: 'password-far-1' });
  assert.ok(!su.error, JSON.stringify(su.error));
  const pending = (await call('GET', '/api/admin/users', null, T.me)).users.find((u) => u.email === 'far@far.test');
  const ap = await call('POST', `/api/admin/users/${pending.id}`, { status: 'active' }, T.me);
  assert.equal(ap.status, 200, JSON.stringify(ap.error));
  const lg = await call('POST', '/api/login', { email: 'far@far.test', password: 'password-far-1' });
  assert.ok(lg.token, JSON.stringify(lg.error));
  const far = lg.token;
  assert.deepEqual((await call('GET', '/api/svc-connect/slack', null, far)).linkTeams, [], '고치기 전: 다른 사람 봇의 워크스페이스가 모두 보임');
  const r = await call('POST', '/api/svc-connect/slack/link', { teamId: 'T0ACME' }, far);
  assert.equal(r.status, 404, '번호로 물어도 없는 것과 같아요');
  assert.equal(r.error.code, 'slack_no_app');

  // 1:1 대화에 놓인 봇: 함께 쓰는 워크스페이스에 있는 동안만이에요(빠져도 대화의 구성원 줄은 남아요)
  const dm = (await call('POST', '/api/dm', { userId: pending.id }, T.me)).room.id, owner = srv.db.prepare('SELECT owner_id AS id FROM svc_bots WHERE id = ?').get(ID.bot).id;
  srv.db.prepare('INSERT INTO svc_bot_places (bot_id, room_id, owner_id, placed_by, placed_at) VALUES (?, ?, ?, ?, ?)').run(ID.bot, dm, owner, owner, Date.now());
  assert.deepEqual((await call('GET', '/api/svc-connect/slack', null, far)).linkTeams.map((x) => x.teamId), ['T0ACME']);
  const other = Number(srv.db.prepare("INSERT INTO spaces (name, description, is_default, created_by, created_at, org) VALUES ('먼사람이 없는 곳', '', 0, ?, ?, '')").run(owner, new Date().toISOString()).lastInsertRowid);
  srv.db.prepare('INSERT INTO space_members (space_id, user_id, is_admin, joined_at) VALUES (?, ?, 1, ?)').run(other, owner, new Date().toISOString());
  srv.db.prepare('UPDATE rooms SET space_id = ? WHERE id = ?').run(other, dm);
  assert.deepEqual((await call('GET', '/api/svc-connect/slack', null, far)).linkTeams, []);
  assert.equal((await call('POST', '/api/svc-connect/slack/link', { teamId: 'T0ACME' }, far)).status, 404);
  srv.db.prepare('DELETE FROM svc_bot_places WHERE room_id = ?').run(dm);
});

test('토큰이 취소되면(tokens_revoked) 다시 연결 필요, 봇을 지우면 앱을 Slack 에서 지워요(결정 31)', async () => {
  const app2 = appIdOf(ID.bot2);
  const del = await call('DELETE', `/api/svc-bots/${ID.bot2}`, null, T.me);
  assert.ok([200, 204].includes(del.status), JSON.stringify(del));
  await until(() => sl.st.apps.get(app2).deleted, 'Slack 에서 지움');
  await sl.deliver(appIdOf(), { type: 'tokens_revoked', tokens: { bot: [botUser()] } });
  await provider.idle();
  assert.equal((await call('GET', `/api/svc-bots/${ID.bot}/connectors`, null, T.me)).connectors[0].status, 'relogin');
  assert.ok(audits().some((a) => a.action === 'token_fail' && a.detail === 'tokens_revoked'));
});

test('워크스페이스 연결 끊기: 그 연결로 만든 봇 앱을 지우고 봇 연결을 꺼요', async () => {
  const app = appIdOf();
  const r = await call('DELETE', `/api/svc-connect/connections/${ID.conn}`, null, T.me);
  assert.equal(r.status, 200);
  assert.equal(sl.st.apps.get(app).deleted, true);
  assert.deepEqual(r.apps, { deleted: 1, left: [] });
  assert.equal((await call('GET', `/api/svc-bots/${ID.bot}/connectors`, null, T.me)).connectors[0].state, 'off');
});

test('토큰을 잊은 뒤 끊으면 Slack 에 앱이 남아요: 지웠다고 하지 않고 무엇이 남았는지 알려요(MA6b-07)', async () => {
  const c = await call('POST', '/api/svc-connect/slack', { token: sl.configToken('U0KIM') }, T.me);
  assert.equal(c.status, 200, JSON.stringify(c.error));
  await call('PUT', `/api/svc-bots/${ID.bot}/connectors/slack`, { connectionId: c.connection.id }, T.me);
  const app = appIdOf();
  assert.ok(app);
  await call('POST', `/api/svc-connect/slack/${c.connection.id}/forget`, {}, T.me);
  const r = await call('DELETE', `/api/svc-connect/connections/${c.connection.id}`, null, T.me);
  assert.equal(r.apps.deleted, 0);
  assert.equal(r.apps.left.length, 1);
  assert.ok(r.apps.left[0].name && r.apps.left[0].url.endsWith(`/${app}`), JSON.stringify(r.apps));
  assert.ok(!sl.st.apps.get(app).deleted);
});

test('토큰 확인 실패는 까닭을 나눠 말해요: 잦은 요청·서비스 고장(MA6b-12)', async () => {
  const code = async () => (await call('POST', '/api/svc-connect/slack', { token: sl.configToken('U0KIM') }, T.me)).error;
  sl.st.failNext.push({ method: 'tooling.tokens.rotate', status: 429, retryAfter: 1 });
  assert.match((await code()).message, /요청이 너무 잦다고/);
  sl.st.failNext.push({ method: 'tooling.tokens.rotate', status: 500 });
  assert.match((await code()).message, /Slack에 문제가 있는 것 같아요/);
  sl.st.failNext.push({ method: 'tooling.tokens.rotate', error: 'invalid_refresh_token' });
  assert.match((await code()).message, /이 토큰을 받지 않았어요/);
});

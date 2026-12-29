// 서비스 봇 v2 PR 10(서비스 봇 설계안 9절): Jira 연결(server/src/connectors/jira.js + hookPresets/jira.mjs).
// 가짜 Jira(test/support/fakeJira.js: Cloud /rest/api/3 + Data Center /rest/api/2, 관리자 웹훅 /rest/webhooks/1.0)를 띄워 진짜 길을 지나가요:
//   토큰 확인(Cloud 메일+API 토큰·DC PAT) · 내 계정 잇기(accountId) · 봇마다 프로젝트 → 서버가 웹훅(JQL·비밀값)을 만듦(관리자가 아니면 손으로 만들기 안내)
//   · 받기(X-Hub-Signature·X-Ohabout-Secret·전달 번호 중복) · 부르기(/ohabout·접두어 바꾸기·@핸들·라벨, {code} 무시) · 머리말 붙은 우리 글 무시
//   · 목록 밖 사람(공개 안내 댓글 + 주인 확인) · 원본 답(Cloud ADF·DC 위키 글, 머리말) · "기다려요" 고쳐 쓰기
//   · 이벤트 규칙(생김·전환(상태 거르기)·내 행동 빼기) · 끊기 → 웹훅 지움 · 평문이 디스크에 없음
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRoomServer } from '../src/server.js';
import { createJiraProvider, jiraBase, toAdf, toWiki } from '../src/connectors/jira.js';
import { adfText, cleanJiraRule, jiraCalls, jiraClassify, jiraMentions, jiraRuleSkip } from '../src/hookPresets/jira.mjs';
import { inboxContext } from '../src/svcSeal.js';
import { createFakeJira, jiraPayload as P } from './support/fakeJira.js';
import { appClient } from './support/client.js';
import { decryptText, openKey } from './support/e2ee.mjs';

const DEVICE = 'mac-a';
const PUBLIC = 'https://ohabout.example.com';
const API_TOKEN = 'ATATT3xFfGF0-cloud-token-0001';
const DC_PAT = 'NjM4dc-personal-access-token-02';
let srv, base, call, dir, room, now, jr, jrUrl, host, provider;
const T = {};
const ID = {};

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'svc-jira-'));
  now = Date.now();
  jr = createFakeJira({ publicBase: PUBLIC });
  jrUrl = await jr.listen();
  host = new URL(jrUrl).host;
  jr.cloudAuth('me@example.com', API_TOKEN, 'acc-kim', true);
  jr.cloudAuth('peer@example.com', 'ATATT3xFfGF0-peer-token-0003', 'acc-lee', false);
  jr.dcAuth(DC_PAT, 'kim');
  provider = createJiraProvider({ outGapMs: 0, waitAfterMs: 60e3, allowLocal: true });
  srv = createRoomServer({
    dbPath: join(dir, 'rooms.db'), rateLimit: false, allowedDomain: 'example.com', serviceBots: true, svcConnectors: true, requestLog: 'off',
    publicUrl: PUBLIC, svcProviders: [provider], clock: () => now, svcTickMs: 3600e3,
  });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  jr.st.realBase = base;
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
  room = (await call('POST', '/api/rooms', { title: '지라 시험', visibility: 'private', ai: 'claude', invite: [{ userId: ID.peer }] }, T.me)).room.id;
  await call('POST', `/api/rooms/${room}/join`, { ai: 'claude', role: '개발' }, T.me);
  ID.bot = (await call('POST', '/api/svc-bots', { name: 'CI 지킴이', handle: 'ci-guard', hostDevice: DEVICE }, T.me)).bot.id;
  await call('PUT', `/api/rooms/${room}/svc-bots/mine`, { botId: ID.bot }, T.me);
});
after(async () => {
  provider.close();
  await srv.close();
  await jr.close();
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
const deliver = async (payload, opts) => { const r = await jr.deliver(payload, opts); await provider.idle(); return r; };
const kim = P.user('acc-kim', '김주인');
const octo = P.user('acc-octo', '옥토');
const lee = P.user('acc-lee', '이동료');
const site = () => jrUrl;

// ---------- 순수 함수

test('부르기 읽기: /ohabout 줄·바꾼 접두어·@핸들, {code}·{quote}·bq.·``` 안은 무시, 라벨 ohabout:핸들', () => {
  assert.deepEqual(jiraMentions('/ohabout CI-Guard 이 실패 봐 줘\n{code}/ohabout no{code}\n{quote}@no 인용{quote}\nbq. @no2 인용\n그리고 @rev 둘'), [{ handle: 'ci-guard', ask: '이 실패 봐 줘', line: '/ohabout CI-Guard 이 실패 봐 줘' }, { handle: 'rev', ask: '둘', line: '그리고 @rev 둘' }]);
  assert.deepEqual(jiraMentions('!bot ci-guard 봐', '!bot'), [{ handle: 'ci-guard', ask: '봐', line: '!bot ci-guard 봐' }]);
  assert.deepEqual(jiraMentions('!bot ci-guard 봐'), [], '기본 접두어가 아니면 아님');
  assert.deepEqual(jiraCalls(P.updated({ items: [{ field: 'labels', fromString: 'a', toString: 'a ohabout:ci-guard' }] })), [{ handle: 'ci-guard', how: 'label', ask: '' }]);
  const adf = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '/ohabout ci-guard ' }, { type: 'text', text: 'ADF 본문' }] }] };
  assert.equal(adfText(adf).trim(), '/ohabout ci-guard ADF 본문');
  assert.deepEqual(jiraCalls(P.comment({ body: adf })).map((c) => c.handle), ['ci-guard'], 'ADF 댓글도 읽음');
});

test('이벤트 이름표(4.2 Jira 열): 생김·전환·담당·라벨·그 밖의 바뀜·댓글, 사람 번호는 호스트/accountId', () => {
  const o = { host: 'j.example.com', site: 'https://j.example.com' };
  const c = jiraClassify(P.created({}), o)[0];
  assert.equal(c.event, 'issue.opened');
  assert.equal(c.thread, 'jira:j.example.com/SHOP-12');
  assert.equal(c.url, 'https://j.example.com/browse/SHOP-12');
  assert.equal(c.sender.id, 'j.example.com/acc-lee');
  const t = jiraClassify(P.updated({ status: '완료', items: [{ field: 'status', fromString: '진행 중', toString: '완료' }, { field: 'summary' }] }), o);
  assert.deepEqual(t.map((e) => e.event), ['issue.transitioned']);
  assert.equal(t[0].toStatus, '완료');
  assert.equal(t[0].done, true);
  assert.deepEqual(jiraClassify(P.updated({ items: [{ field: 'assignee', toString: '김주인' }] }), o).map((e) => e.event), ['issue.assigned']);
  assert.deepEqual(jiraClassify(P.updated({ items: [{ field: 'priority' }] }), o).map((e) => e.event), ['issue.updated']);
  assert.equal(jiraClassify(P.comment({ body: 'hi', id: '777' }), o)[0].postId, 'c777');
  assert.deepEqual(jiraClassify({ webhookEvent: 'jira:issue_created', issue: { key: 'bad key' } }, o), []);
  const rule = cleanJiraRule({ groups: ['status'], projects: ['SHOP'], statuses: ['완료'] });
  assert.equal(rule.skipOwn, true);
  assert.throws(() => cleanJiraRule({ groups: [] }), /하나 이상/);
  assert.throws(() => cleanJiraRule({ groups: ['status'], projects: ['vio'] }), /프로젝트 키/);
  assert.equal(jiraRuleSkip(rule, t[0], {}), '');
  assert.equal(jiraRuleSkip(rule, { ...t[0], toStatus: '진행 중' }, {}), 'status');
  assert.equal(jiraRuleSkip(rule, t[0], { own: true }), 'own_action');
  assert.equal(jiraBase('https://acme.atlassian.net').cloud, true);
  assert.equal(jiraBase('https://jira.example.com/jira').cloud, false);
  assert.throws(() => jiraBase('http://jira.example.com'), /https/);
});

test('답 글 모양: Cloud 는 ADF(제목·목록·코드 블록·굵게·줄 코드·링크), Data Center 는 위키 글', () => {
  const doc = toAdf('🤖 머리\n\n# 원인\n**시험 시간 초과**예요 `npm test`\n- 하나\n- 둘\n```js\nconst a = {};\n```\nohabout에서 열기: https://ohabout.example.com/o/svc-run/3');
  assert.equal(doc.type, 'doc');
  assert.equal(doc.version, 1);
  assert.deepEqual(doc.content.map((n) => n.type), ['paragraph', 'heading', 'paragraph', 'bulletList', 'codeBlock', 'paragraph']);
  assert.deepEqual(doc.content[2].content[0], { type: 'text', text: '시험 시간 초과', marks: [{ type: 'strong' }] });
  assert.equal(doc.content[4].attrs.language, 'js');
  const link = doc.content[5].content.find((n) => n.marks?.[0]?.type === 'link');
  assert.equal(link.marks[0].attrs.href, 'https://ohabout.example.com/o/svc-run/3');
  assert.equal(adfText(doc).includes('시험 시간 초과'), true);
  assert.equal(toWiki('## 제목\n- **굵게** `코드` {macro}\n```\nx{}\n```'), 'h3. 제목\n* *굵게* {{코드}} \\{macro\\}\n{noformat}\nx{}\n{noformat}');
});

// ---------- 연결

test('연결(Cloud): 메일·API 토큰을 확인해 잠가 두고 내 Jira 계정(accountId)을 이어요. 틀린 토큰·메일 없음은 거절', async () => {
  assert.equal((await call('POST', '/api/svc-connect/jira', { site: site(), flavor: 'cloud', email: 'me@example.com', token: 'ATATT3xFfGF0-wrong-token-00' }, T.me)).status, 400);
  assert.equal((await call('POST', '/api/svc-connect/jira', { site: site(), flavor: 'cloud', token: API_TOKEN }, T.me)).error.code, 'bad_email');
  assert.equal((await call('POST', '/api/svc-connect/jira', { site: site(), flavor: 'cloud', email: 'me@example.com', token: API_TOKEN, prefix: '@nope' }, T.me)).error.code, 'bad_prefix');
  const r = await call('POST', '/api/svc-connect/jira', { site: site(), flavor: 'cloud', email: 'me@example.com', token: API_TOKEN }, T.me);
  assert.equal(r.status, 200, JSON.stringify(r.error));
  ID.conn = r.connection.id;
  assert.equal(r.connection.flavor, 'cloud');
  assert.equal(r.connection.account, '김주인');
  assert.equal(r.connection.prefix, '/ohabout');
  // 다시 연결하는 창은 확인만 먼저 해요(MA6b-16): 쓰던 토큰이 그대로고, 틀린 토큰은 여기서 걸려요
  const row = () => srv.db.prepare('SELECT * FROM svc_connections WHERE id = ?').get(ID.conn);
  const before = row();
  const seen = await call('POST', '/api/svc-connect/jira', { id: ID.conn, site: site(), flavor: 'cloud', email: 'me@example.com', token: API_TOKEN, check: true }, T.me);
  assert.deepEqual([seen.status, seen.checked, seen.connection], [200, true, undefined]);
  assert.equal((await call('POST', '/api/svc-connect/jira', { id: ID.conn, site: site(), flavor: 'cloud', email: 'me@example.com', token: 'ATATT3xFfGF0-wrong-token-00', check: true }, T.me)).status, 400);
  assert.deepEqual(row(), before);
  const ids = (await call('GET', '/api/svc-connect', null, T.me)).identities;
  assert.ok(ids.some((i) => i.provider === 'jira' && i.extId === `${host}/acc-kim`));
  assert.equal(onDisk(API_TOKEN), false, '토큰이 평문으로 디스크에 없음');
});

test('봇에서 프로젝트 고르기 → 서버가 Jira 관리자 웹훅을 만들어요(JQL 로 고른 프로젝트만, 비밀값으로 서명)', async () => {
  const projects = await call('GET', `/api/svc-connect/jira/${ID.conn}/projects`, null, T.me);
  assert.deepEqual(projects.projects.map((p) => p.key), ['SHOP', 'PPP']);
  assert.equal((await call('PUT', `/api/svc-bots/${ID.bot}/connectors/jira`, { connectionId: ID.conn, scopes: ['NOPE'] }, T.me)).error.code, 'jira_project_unreachable');
  assert.equal((await call('PUT', `/api/svc-bots/${ID.bot}/connectors/jira`, { connectionId: ID.conn, scopes: ['vio'] }, T.me)).status, 400);
  const r = await call('PUT', `/api/svc-bots/${ID.bot}/connectors/jira`, { connectionId: ID.conn, scopes: ['SHOP'] }, T.me);
  assert.equal(r.status, 200, JSON.stringify(r.error));
  assert.equal(r.setup.hook.state, 'ok');
  assert.equal(jr.st.hooks.length, 1);
  const h = jr.st.hooks[0];
  assert.equal(h.url, `${PUBLIC}/hooks/jira/${ID.conn}`);
  assert.equal(h.filters['issue-related-events-section'], 'project in (SHOP)');
  assert.deepEqual(h.events, ['jira:issue_created', 'jira:issue_updated', 'comment_created']);
  assert.ok(h.secret.length >= 24);
  assert.deepEqual(r.connector.how, ['/ohabout ci-guard 할 말', '@ci-guard 할 말', '라벨 ohabout:ci-guard']);
  const howEn = (await (await fetch(`${base}/api/svc-bots/${ID.bot}/connectors`, { headers: { 'X-Room-Proto': '3', 'Content-Language': 'en', Authorization: `Bearer ${T.me}` } })).json()).connectors.find((k) => k.provider === 'jira').how;
  assert.deepEqual(howEn, ['/ohabout ci-guard your message', '@ci-guard your message', 'Label ohabout:ci-guard']);
  await call('PUT', `/api/svc-bots/${ID.bot}/connectors/jira`, { scopes: ['SHOP', 'PPP'] }, T.me);
  assert.equal(jr.st.hooks.length, 1, '웹훅은 하나, 거르기만 고침');
  assert.equal(jr.st.hooks[0].filters['issue-related-events-section'], 'project in (PPP, SHOP)');
});

test('관리자가 아니면 손으로 만들기 안내(관리자에게 보낼 글·자동화 헤더), X-Ohabout-Secret 헤더로도 받아요', async () => {
  const c = await call('POST', '/api/svc-connect/jira', { site: site(), flavor: 'cloud', email: 'peer@example.com', token: 'ATATT3xFfGF0-peer-token-0003' }, T.peer);
  assert.equal(c.status, 200, JSON.stringify(c.error));
  const bot = (await call('POST', '/api/svc-bots', { name: '동료 봇', handle: 'peer-bot', hostDevice: 'mac-p' }, T.peer)).bot.id;
  const r = await call('PUT', `/api/svc-bots/${bot}/connectors/jira`, { connectionId: c.connection.id, scopes: ['SHOP'] }, T.peer);
  assert.equal(r.setup.hook.state, 'manual');
  assert.equal(r.setup.manual.url, `${PUBLIC}/hooks/jira/${c.connection.id}`);
  assert.match(r.setup.manual.adminText, /URL: https:\/\/ohabout\.example\.com\/hooks\/jira\//);
  assert.match(r.setup.manual.adminText, /project in \(SHOP\)/);
  assert.ok(r.setup.manual.secret && !r.setup.manual.adminText.includes(r.setup.manual.secret), '보낼 글에는 비밀값을 넣지 않아요(MA6b-28)');
  assert.equal(r.setup.manual.header, 'X-Ohabout-Secret');
  // 웹훅 줄의 까닭은 코드+자리 값으로 저장되고 요청의 언어로 그려요(ko 는 예전 글 그대로, 예전 줄의 한국어 글은 저장된 그대로)
  assert.equal(r.setup.hook.error, '이 토큰은 Jira 관리자가 아니라 웹훅을 만들 수 없어요.');
  assert.match(srv.db.prepare("SELECT error FROM svc_ext_hooks WHERE provider = 'jira' AND connection_id = ?").get(c.connection.id).error, /^\{"key":"server\.note\.jira_hook_manual"/);
  const enGet = await (await fetch(`${base}/api/svc-bots/${bot}/jira`, { headers: { 'X-Room-Proto': '3', 'Content-Language': 'en', Authorization: `Bearer ${T.peer}` } })).json();
  assert.equal(enGet.hook.error, "This token isn't from a Jira admin, so it can't create the webhook.");
  assert.match(enGet.manual.adminText, /^In Jira, go to Settings › System › Webhooks and create a webhook\.\n· URL: /);
  assert.match(enGet.manual.adminText, /· Events: issue created · issue updated · comment created/);
  assert.doesNotMatch(enGet.manual.adminText, /[가-힣]/);
  assert.match((await call('GET', `/api/svc-bots/${bot}/jira`, null, T.peer)).manual.adminText, /^Jira 설정 › 시스템 › 웹훅에서 웹훅을 하나 만들어 주세요\.\n· URL: /);
  srv.db.prepare("UPDATE svc_ext_hooks SET error = ? WHERE provider = 'jira' AND connection_id = ?").run('웹훅을 만들지 못했어요(500).', c.connection.id);
  assert.equal((await (await fetch(`${base}/api/svc-bots/${bot}/jira`, { headers: { 'X-Room-Proto': '3', 'Content-Language': 'en', Authorization: `Bearer ${T.peer}` } })).json()).hook.error, '웹훅을 만들지 못했어요(500).', '예전 줄은 저장된 그대로');
  const ok = await deliver(P.created({ by: lee, key: 'SHOP-1', site: site() }), { url: r.setup.manual.url, secret: r.setup.manual.secret, header: true });
  assert.equal(ok.status, 202);
  assert.equal((await call('GET', `/api/svc-bots/${bot}/jira`, null, T.peer)).hook.state, 'ok', '첫 전달이 오면 연결됨');
  assert.equal((await deliver(P.created({ key: 'SHOP-1' }), { url: r.setup.manual.url, secret: 'wrong-secret-0000000000', header: true })).status, 401);
  await call('DELETE', `/api/svc-bots/${bot}`, null, T.peer);
});

// ---------- 받기·부르기

test('받기: 서명이 없거나 틀리면 401, 같은 전달 번호·같은 본문은 7일에 한 번, 7일보다 오래된 본문 시각은 받지 않음', async () => {
  const body = P.comment({ by: lee, body: '그냥 댓글', id: '30001', site: site() });
  assert.equal((await deliver(body, { secret: 'wrong-secret-000000000000' })).status, 401);
  assert.equal((await deliver(body, { id: 'w-1' })).status, 202);
  assert.equal((await deliver(body, { id: 'w-1' })).body.duplicate, true);
  assert.equal((await deliver(body, { id: 'w-2' })).body.duplicate, true);
  const stale = { ...P.comment({ by: lee, body: '옛 댓글', id: '30002', site: site() }), timestamp: Date.now() - 8 * 24 * 3600e3 };
  const old = await deliver(stale, { id: 'w-3' });
  assert.deepEqual([old.status, old.body.reason], [200, 'stale']);
  const list = await call('GET', `/api/svc-connect/jira/${ID.conn}/deliveries`, null, T.me);
  assert.ok(list.deliveries.some((d) => d.id === 'w-1' && d.event === 'comment_created'));
  assert.ok(list.deliveries.some((d) => d.id === 'w-3' && d.result === 'stale'));
});

test('부르기: 8천 자 뒤에서 불러도 찾고, 부른 줄을 함께 보내요', async () => {
  await deliver(P.comment({ by: kim, body: `${'나 '.repeat(4100)}\n/ohabout ci-guard 요약해 줘`, id: '30171', site: site() }));
  const [item] = await drain();
  assert.equal(openPayload(item).line, '/ohabout ci-guard 요약해 줘');
});

test('부르기: 주인 댓글의 /ohabout 핸들 → 대기열(주인 요청), 맥락에 이슈·앞 댓글, 평문이 디스크에 없음', async () => {
  jr.st.comments.push({ id: 1, key: 'SHOP-12', body: '앞 댓글: 배포 로그 봐 주세요', author: 'acc-lee', api: '3' });
  await deliver(P.comment({ by: kim, body: '/ohabout ci-guard 원인 봐 줘 MARK-JIRA-1\n둘째 줄', id: '30101', site: site() }));
  const [item] = await drain();
  assert.equal(item.source, 'jira');
  assert.equal(item.askerId, ID.me);
  assert.equal(item.ext.thread, `jira:${host}/SHOP-12`);
  assert.equal(item.ext.label, 'SHOP-12');
  const p = openPayload(item);
  assert.match(p.text, /MARK-JIRA-1\s+둘째 줄/, '부른 줄만이 아니라 글 전체');
  assert.ok(p.context.some((c) => /배포 로그/.test(c.text)));
  assert.ok(p.context.some((c) => /배포가 느려요/.test(c.text)));
  assert.equal(onDisk('MARK-JIRA-1'), false);
  // 접두어를 바꾸면 그 꼴로 불러요
  assert.equal((await call('PATCH', `/api/svc-connect/jira/${ID.conn}`, { prefix: '!bot' }, T.me)).connection.prefix, '!bot');
  await deliver(P.comment({ by: kim, body: '!bot ci-guard 접두어', id: '30102', key: 'SHOP-13', site: site() }));
  assert.equal((await drain()).length, 1);
  await deliver(P.comment({ by: kim, body: '/ohabout ci-guard 옛 접두어', id: '30103', key: 'SHOP-13', site: site() }));
  assert.equal((await drain()).length, 0, '바꾼 뒤에는 옛 접두어가 아님');
  await call('PATCH', `/api/svc-connect/jira/${ID.conn}`, { prefix: '/ohabout' }, T.me);
  await deliver(P.comment({ by: kim, body: '@ci-guard 골뱅이 꼴', id: '30104', key: 'SHOP-14', site: site() }));
  assert.equal((await drain()).length, 1);
  await deliver(P.comment({ by: kim, body: '/ohabout ci-guard 다른 프로젝트', id: '30105', key: 'XYZ-1', site: site() }));
  assert.equal((await drain()).length, 0, '고르지 않은 프로젝트');
});

test('앞 댓글을 읽지 못한 부르기는 그렇다고 함께 전해요(제목은 받은 것이라 남아요)', async () => {
  jr.st.failNext.push({ match: /GET .*\/comment$/, status: 500 });
  await deliver(P.comment({ by: kim, body: '/ohabout ci-guard 봐 줘', id: '30161', key: 'SHOP-61', site: site() }));
  const [item] = await drain();
  jr.st.failNext.length = 0;
  const p = openPayload(item);
  assert.deepEqual([p.contextMissing, p.context.length], [true, 1]);
});

test('목록 밖 사람이 부르면: 대기열에 안 들어가고 같은 이슈에 머리말 붙은 안내 댓글(ADF) + 주인 확인 필요', async () => {
  const n = jr.st.comments.length;
  await deliver(P.comment({ by: octo, body: '/ohabout ci-guard 내 것도', id: '30201', key: 'SHOP-20', site: site() }));
  assert.equal((await drain()).length, 0);
  const g = jr.st.comments[n];
  assert.equal(g.key, 'SHOP-20');
  assert.equal(g.body.type, 'doc');
  assert.match(adfText(g.body), /🤖 ‘CI 지킴이’ · Oh! About 서비스 봇[\s\S]*나주인 님만 부를 수 있어요/);
  const a = (await call('GET', '/api/svc-bots/ext-asks', null, T.me)).asks.find((x) => x.provider === 'jira');
  assert.equal(a.extUser.name, '옥토');
  await call('POST', `/api/svc-bots/ext-asks/${a.id}`, { action: 'ignore' }, T.me);
});

test('답은 올라갔는데 Jira 의 응답이 끊기면: [다시 보내기]가 새로 쓰지 않고 그 답을 찾음', async () => {
  await deliver(P.comment({ by: kim, body: '/ohabout ci-guard 봐줘', id: '30961', key: 'SHOP-61', site: site() }));
  const [item] = await drain();
  const send = () => call('POST', `/api/svc-bots/runs/${item.runId}/reply`, { body: '끊긴 답' }, T.me);
  const mine = () => jr.st.comments.filter((c) => c.key === 'SHOP-61' && JSON.stringify(c.body).includes('끊긴 답'));
  jr.st.loseNext.push(/^POST .*\/comment$/);
  assert.equal((await send()).status, 502);
  assert.equal(mine().length, 1, '시험이 문제를 만드는지');
  const r = await send();
  assert.equal(r.status, 200, JSON.stringify(r.error));
  assert.deepEqual([mine().length, r.postId], [1, `c${mine()[0].id}`]);
  // 남이 그 실행의 링크를 적은 댓글은 내 답이 아님
  await deliver(P.comment({ by: kim, body: '/ohabout ci-guard 봐줘', id: '30962', key: 'SHOP-62', site: site() }));
  const [next] = await drain();
  const send2 = () => call('POST', `/api/svc-bots/runs/${next.runId}/reply`, { body: '끊긴 답' }, T.me);
  jr.st.failNext.push({ match: /^POST .*\/comment$/, status: 500 });
  assert.equal((await send2()).status, 502);
  jr.st.comments.push({ id: 99062, key: 'SHOP-62', author: 'acc-octo', body: `멈췄나요? ${PUBLIC}/o/svc-run/${next.runId}` });
  assert.equal((await send2()).status, 200);
  assert.equal(jr.st.comments.filter((c) => c.key === 'SHOP-62' && JSON.stringify(c.body).includes('끊긴 답')).length, 1);
});

test('원본 답(Cloud): 머리말 + 결과 + Oh! About에서 열기를 ADF 댓글로, 우리 댓글(머리말·글 번호)은 다시 트리거가 아님', async () => {
  await deliver(P.comment({ by: kim, body: '/ohabout ci-guard 요약 부탁', id: '30301', key: 'SHOP-30', site: site() }));
  const [item] = await drain();
  const r = await call('POST', `/api/svc-bots/runs/${item.runId}/reply`, { body: '**원인**은 시험 시간 초과예요. MARK-JIRA-REPLY\n- 다시 돌려 보세요' }, T.me);
  assert.equal(r.status, 200, JSON.stringify(r.error));
  const posted = jr.st.comments.at(-1);
  assert.equal(posted.api, '3');
  assert.equal(posted.author, 'acc-kim', '주인 이름');
  const text = adfText(posted.body);
  assert.match(text, /^🤖 ‘CI 지킴이’ · Oh! About 서비스 봇/);
  assert.match(text, /MARK-JIRA-REPLY/);
  assert.match(text, new RegExp(`Oh! About에서 열기: ${PUBLIC}/o/svc-run/${item.runId}`));
  assert.ok(posted.body.content.some((n) => n.type === 'bulletList'));
  assert.match(r.url, /\/browse\/SHOP-30\?focusedCommentId=\d+$/);
  // 우리 댓글이 웹훅으로 돌아와도(주인 이름이라 보낸 사람이 주인) 트리거가 아님
  await deliver(P.comment({ by: kim, body: `${text}\n/ohabout ci-guard 다시`, id: String(posted.id), key: 'SHOP-30', site: site() }));
  assert.equal((await drain()).length, 0);
  for (const [i, brand] of ['ohabout', 'OhAbout', 'Oh! About'].entries()) {
    await deliver(P.comment({ by: kim, body: `🤖 ‘CI 지킴이’ · ${brand} 서비스 봇\n\n/ohabout ci-guard 머리말 글`, id: String(39997 + i), key: 'SHOP-30', site: site() }));
  }
  assert.equal((await drain()).length, 0, '머리말 붙은 주인 글');
  assert.equal(onDisk('MARK-JIRA-REPLY'), false);
});

test('Mac 이 꺼져 있으면 1분 뒤 "기다려요" 댓글 → 시작하면 고쳐 쓰고 → 결과도 같은 댓글에', async () => {
  await deliver(P.comment({ by: kim, body: '/ohabout ci-guard 기다려', id: '30401', key: 'SHOP-40', site: site() }));
  const count = jr.st.comments.length;
  now += 61e3; srv.svcTick(now); await provider.idle();
  const wait = jr.st.comments.at(-1);
  assert.equal(jr.st.comments.length, count + 1);
  assert.match(adfText(wait.body), /주인 Mac이 꺼져 있어 기다려요/);
  const { items: [item] } = await claim();
  srv.svcTick(now); await provider.idle();
  assert.match(adfText(wait.body), /실행을 시작했어요/);
  await call('POST', `/api/svc-bots/runs/${item.runId}/reply`, { body: '끝 MARK-JIRA-WAIT' }, T.me);
  assert.equal(jr.st.comments.length, count + 1, '같은 댓글을 고침');
  assert.match(adfText(wait.body), /끝 MARK-JIRA-WAIT/);
  await call('POST', `/api/svc-bots/inbox/${item.id}/ack`, { device: DEVICE, result: 'done' }, T.me);
});

// ---------- 이벤트 규칙

test('이벤트 규칙: 새 이슈·전환(상태 거르기), 내 행동은 빼고, 원본에도 답하면 그 이슈에 댓글', async () => {
  const t = await call('POST', `/api/svc-bots/${ID.bot}/triggers`, { kind: 'jira', events: { groups: ['new', 'status'], projects: ['SHOP'], statuses: ['완료'] }, replySource: true, targetRoom: room }, T.me);
  assert.equal(t.status, 200, JSON.stringify(t.error));
  ID.trig = t.trigger.id;
  assert.equal((await call('POST', `/api/svc-bots/${ID.bot}/triggers`, { kind: 'jira', events: { groups: ['nope'] } }, T.me)).status, 400);
  await deliver(P.created({ by: lee, key: 'SHOP-50', site: site() }));
  const [a] = await drain();
  const p = openPayload(a);
  assert.equal(p.event, 'issue.opened');
  assert.match(p.rawText, /^\[Jira\] SHOP-50 \[버그\] 새 이슈 · 배포가 느려요/);
  await deliver(P.created({ by: kim, key: 'SHOP-51', site: site() }));
  assert.equal((await drain()).length, 0, '내가 만든 이슈는 내 행동');
  assert.ok(audits().some((x) => x.detail === 'filtered:own_action:issue.opened'));
  await deliver(P.updated({ by: lee, key: 'SHOP-50', status: '진행 중', items: [{ field: 'status', fromString: '할 일', toString: '진행 중' }], site: site() }));
  assert.equal((await drain()).length, 0, '완료가 아닌 전환');
  await deliver(P.updated({ by: lee, key: 'SHOP-52', status: '완료', items: [{ field: 'status', fromString: '진행 중', toString: '완료' }], site: site() }));
  const [b] = await drain();
  assert.equal(openPayload(b).event, 'issue.transitioned');
  const r = await call('POST', `/api/svc-bots/runs/${b.runId}/reply`, { body: '완료 확인했어요' }, T.me);
  assert.equal(r.status, 200, JSON.stringify(r.error));
  assert.equal(jr.st.comments.at(-1).key, 'SHOP-52');
});

test('Data Center: 개인 토큰(Bearer)·REST v2·위키 글 댓글', async () => {
  const c = await call('POST', '/api/svc-connect/jira', { site: site(), flavor: 'dc', token: DC_PAT }, T.me);
  assert.equal(c.status, 200, JSON.stringify(c.error));
  assert.equal(c.connection.flavor, 'dc');
  const bot = (await call('POST', '/api/svc-bots', { name: 'DC 봇', handle: 'dc-bot', hostDevice: DEVICE }, T.me)).bot.id;
  const r = await call('PUT', `/api/svc-bots/${bot}/connectors/jira`, { connectionId: c.connection.id, scopes: ['PPP'] }, T.me);
  assert.equal(r.status, 200, JSON.stringify(r.error));
  assert.equal(r.setup.hook.state, 'manual', 'DC 토큰 주인이 관리자가 아님');
  await deliver({ ...P.comment({ by: { key: 'kim', name: 'kim', displayName: '김주인(DC)' }, body: '/ohabout dc-bot 봐 줘', id: '40001', key: 'PPP-1', site: site() }) }, { url: r.setup.manual.url, secret: r.setup.manual.secret });
  const [item] = await drain();
  assert.ok(item, '주인이 이은 DC 계정(key)으로 부름');
  const out = await call('POST', `/api/svc-bots/runs/${item.runId}/reply`, { body: '**DC** 답 `코드`' }, T.me);
  assert.equal(out.status, 200, JSON.stringify(out.error));
  const posted = jr.st.comments.at(-1);
  assert.equal(posted.api, '2');
  assert.equal(posted.body, `🤖 ‘DC 봇’ · Oh! About 서비스 봇\n\n*DC* 답 {{코드}}\n\nOh! About에서 열기: ${PUBLIC}/o/svc-run/${item.runId}`);
  await call('DELETE', `/api/svc-bots/${bot}`, null, T.me);
});

test('끊기: 서버가 만든 Jira 웹훅을 지우고 트리거를 멈춰요', async () => {
  assert.equal(jr.st.hooks.length, 1);
  const d = await call('DELETE', `/api/svc-connect/connections/${ID.conn}`, null, T.me);
  assert.equal(d.status, 200);
  await new Promise((ok) => setTimeout(ok, 50));
  assert.equal(jr.st.hooks.length, 0);
  const trig = (await call('GET', `/api/svc-bots/${ID.bot}/triggers`, null, T.me)).triggers.find((x) => x.id === ID.trig);
  assert.equal(trig.state, 'paused');
  assert.equal(onDisk(API_TOKEN), false);
});

test('다시 연결(MA6b-05): 같은 Jira 에 다시 연결하면 고른 프로젝트·자동 실행·웹훅을 이어서 써요', async () => {
  const r = await call('POST', '/api/svc-connect/jira', { site: site(), flavor: 'cloud', email: 'me@example.com', token: API_TOKEN }, T.me);
  assert.equal(r.status, 200, JSON.stringify(r.error));
  assert.ok(r.resumed?.length, JSON.stringify(r));
  ID.conn = r.connection.id;
  const k = (await call('GET', `/api/svc-bots/${ID.bot}/connectors`, null, T.me)).connectors.find((x) => x.provider === 'jira');
  assert.deepEqual([k.connectionId, k.state, k.status], [ID.conn, 'on', 'ok']);
  assert.equal((await call('GET', `/api/svc-bots/${ID.bot}/triggers`, null, T.me)).triggers.find((x) => x.id === ID.trig).state, 'on');
  assert.equal(jr.st.hooks.length, 1);
});

test('프로젝트 고르기: 찾는 말로 찾고, 다 못 보였으면 더 있다고 알려요(MA6b-08)', async () => {
  const all = await call('GET', `/api/svc-connect/jira/${ID.conn}/projects`, null, T.me);
  assert.equal(all.more, false);
  for (let i = 1; i <= 120; i++) jr.st.projects.set(`LOT${i}`, { id: String(9000 + i), key: `LOT${i}`, name: `묶음 ${i}` });
  assert.equal((await call('GET', `/api/svc-connect/jira/${ID.conn}/projects`, null, T.me)).more, true);
  const hit = await call('GET', `/api/svc-connect/jira/${ID.conn}/projects?q=${encodeURIComponent('묶음 119')}`, null, T.me);
  assert.deepEqual([hit.projects.map((p) => p.key), hit.more], [['LOT119'], false]);
  for (let i = 1; i <= 120; i++) jr.st.projects.delete(`LOT${i}`);
});

test('토큰 확인 실패는 까닭을 나눠 말해요: 주소·잦은 요청·서비스 고장(MA6b-12). 웹훅만 못 만들면 연결은 그대로예요(MA6b-22)', async () => {
  const say = async (status) => {
    jr.st.failNext.push({ match: /myself/, status });
    return (await call('POST', '/api/svc-connect/jira', { site: site(), flavor: 'cloud', email: 'me@example.com', token: API_TOKEN }, T.me)).error.message;
  };
  assert.match(await say(404), /주소를 확인/);
  assert.match(await say(429), /요청이 너무 잦다고/);
  assert.match(await say(500), /Jira에 문제가 있는 것 같아요/);
  srv.db.prepare("UPDATE svc_ext_hooks SET state = 'failed' WHERE provider = 'jira' AND connection_id = ?").run(ID.conn);
  assert.equal((await call('GET', `/api/svc-bots/${ID.bot}/connectors`, null, T.me)).connectors.find((x) => x.provider === 'jira').status, 'ok');
});

// 폰 알림 문구의 언어(Task 6.2): 기기가 등록한 lang 대로 받는 사람마다 문구를 만들어요. lang 이 없는 옛 기기는 한국어 그대로예요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appClient, PROTO } from './support/client.js';
import { createRoomServer, PUSH_TEXT } from '../src/server.js';
import { createI18n } from '../src/i18n/index.mjs';

const IOS = (c) => c.repeat(64);
const ANDROID = (c) => `fcm_${c.repeat(40)}:APA91b`;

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
const until = async (fn, ms = 3000) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error('시간 안에 일어나지 않았어요'); await new Promise((r) => setTimeout(r, 10)); } };

const pushLang = (db) => db.prepare('SELECT token, lang FROM push_devices ORDER BY id').all().map((r) => ({ ...r }));
async function phoneWith(t, key, platform, token, lang, extra = {}) {
  const session = (await t.call('POST', '/api/login', { email: `${key}@example.com`, password: 'password-test-1', client: 'mobile', device: '폰' })).token;
  const res = await t.raw('POST', '/api/me/push', { platform, token, ...(lang === undefined ? {} : { lang }), ...extra }, session);
  return { session, res };
}
async function inviteRoom(t, owner, members, title) {
  const id = (await t.call('POST', '/api/rooms', { title, visibility: 'private', ai: 'none', invite: members.map((k) => ({ userId: t.P[k].id })) }, t.P[owner].token)).room.id;
  await t.call.syncAll();
  return id;
}

test('기기 등록의 lang: 언어 태그 모양이면 받아 가장 맞는 팩(없으면 en)을 저장, 모양이 틀린 값만 400, 없으면 비워 두고(한국어), 다시 등록하면 고침', async () => {
  const f = fakePush();
  const t = await setup([['a', '가온'], ['b', '나래']], { push: f.senders });
  try {
    for (const bad of [7, 'x', 'not a tag', '한국어', 'en-', 'a'.repeat(36), '__proto__', {}]) {
      const r = await phoneWith(t, 'b', 'ios', IOS('a'), bad);
      assert.equal(r.res.status, 400, JSON.stringify(bad));
      assert.equal(r.res.error.code, 'bad_push_lang');
    }
    assert.deepEqual(pushLang(t.db), []);
    const legacy = await phoneWith(t, 'b', 'ios', IOS('a'));
    assert.equal(legacy.res.status, 200);
    assert.deepEqual(pushLang(t.db), [{ token: IOS('a'), lang: null }], '없으면 NULL(한국어)');
    const set = async (lang) => { assert.equal((await t.raw('POST', '/api/me/push', { platform: 'ios', token: IOS('a'), lang }, legacy.session)).status, 200); return pushLang(t.db); };
    assert.deepEqual(await set('en'), [{ token: IOS('a'), lang: 'en' }], '같은 토큰도 언어가 바뀌면 고침');
    assert.deepEqual(await set('ko'), [{ token: IOS('a'), lang: 'ko' }]);
    assert.deepEqual(await set('ja'), [{ token: IOS('a'), lang: 'en' }], '모르는 언어는 en');
    assert.deepEqual(await set('ko-KR'), [{ token: IOS('a'), lang: 'ko' }], '지역이 붙은 코드는 맞는 팩');
    assert.deepEqual(await set('EN'), [{ token: IOS('a'), lang: 'en' }]);
  } finally { await t.stop(); }
});

test('별칭 없는 봇이 보낸 알림: 보낸 사람 이름이 받는 사람의 언어로(en "가온\'s bot", ko 는 예전 그대로)', async () => {
  const f = fakePush();
  const t = await setup([['a', '가온'], ['b', '나래']], { push: f.senders });
  try {
    await phoneWith(t, 'b', 'ios', IOS('b'), 'en');
    await phoneWith(t, 'b', 'android', ANDROID('b'));
    const r = (await t.call('POST', '/api/rooms', { title: '봇 시험', visibility: 'private', ai: 'claude', invite: [{ userId: t.P.b.id }] }, t.P.a.token)).room.id;
    await t.call.syncAll();
    f.sent.length = 0;
    const sent = await t.call('POST', `/api/rooms/${r}/messages`, { kind: 'chat', asAi: true, body: '@나래 님 봇이 보낸 글', mentions: [t.P.b.id] }, t.P.a.token);
    assert.equal(sent.status, 200, JSON.stringify(sent.error));
    await until(() => f.sent.some((m) => m.data.kind === 'mention' && m.token === IOS('b')) && f.sent.some((m) => m.data.kind === 'mention' && m.token === ANDROID('b')));
    const en = f.sent.find((m) => m.token === IOS('b') && m.data.kind === 'mention');
    const ko = f.sent.find((m) => m.token === ANDROID('b') && m.data.kind === 'mention');
    assert.equal(en.body, "가온's bot mentioned you");
    assert.equal(ko.body, '가온님의 봇이 나를 멘션했어요');
    assert.equal(en.hiddenBody, 'You have a new notification.');
    assert.equal(ko.hiddenBody, '새 알림이 있어요.');
  } finally { await t.stop(); }
});

test('발송은 기기의 언어로: en 기기는 영어, lang 이 없는 옛 기기는 지금과 같은 한국어, 한 사람의 두 기기는 각자 다른 문구', async () => {
  const f = fakePush();
  const t = await setup([['a', '가온'], ['b', '나래'], ['c', '다온']], { push: f.senders });
  try {
    await phoneWith(t, 'b', 'ios', IOS('b'), 'en');
    await phoneWith(t, 'c', 'android', ANDROID('c'));
    const r = await inviteRoom(t, 'a', ['b', 'c'], '결제 개선');
    await until(() => f.sent.filter((s) => s.data.kind === 'invited').length === 2);
    const en = f.sent.find((s) => s.token === IOS('b'));
    const ko = f.sent.find((s) => s.token === ANDROID('c'));
    assert.deepEqual([en.title, en.body, en.data.roomId, en.data.kind], ['결제 개선', '가온 invited you to a channel', r, 'invited']);
    assert.deepEqual([ko.title, ko.body, ko.data.roomId, ko.data.kind], ['결제 개선', '가온 님이 채널에 초대했어요', r, 'invited']);
    // 같은 사람(b)이 폰 하나를 더 등록: 같은 알림이 기기마다 자기 언어로 간다(보내는 쪽 하나가 문구 둘을 보냄)
    await phoneWith(t, 'b', 'ios', IOS('d'), 'ko');
    f.sent.length = 0;
    await t.call('POST', `/api/rooms/${r}/messages`, { body: '@나래 님 확인 부탁', mentions: [t.P.b.id] }, t.P.a.token);
    await until(() => f.sent.filter((s) => s.data.kind === 'mention').length === 2);
    const texts = new Map(f.sent.filter((s) => s.data.kind === 'mention').map((s) => [s.token, s.body]));
    assert.equal(texts.get(IOS('b')), '가온 mentioned you');
    assert.equal(texts.get(IOS('d')), '가온 님이 나를 멘션했어요');
  } finally { await t.stop(); }
});

test('PUSH_KINDS 는 ko·en 사전의 종류 키와 같다(종류가 아닌 문구 키 제외)', async () => {
  const { default: koPush } = await import('../src/i18n/ko/push.mjs');
  const { default: enPush } = await import('../src/i18n/en/push.mjs');
  const rest = ['fallback', 'hidden', 'botOf', 'botNameless'];
  const kinds = Object.keys(koPush).filter((k) => !rest.includes(k)).sort();
  assert.deepEqual(Object.keys(PUSH_TEXT).sort(), kinds);
  assert.deepEqual(Object.keys(enPush).filter((k) => !rest.includes(k)).sort(), kinds);
});

test('push 사전: ko 는 예전 PUSH_TEXT 문구 그대로, en 은 모든 종류가 한글 없이 문장으로', () => {
  assert.equal(PUSH_TEXT.chat({ from: '가온' }), '가온 님이 메시지를 보냈어요');
  assert.equal(PUSH_TEXT.chat({ from: '봇방', fromBot: true, fromSvc: true }), '서비스 봇 ‘봇방’이 메시지를 보냈어요');
  assert.equal(PUSH_TEXT.svc_needs_owner({ botName: 'CI' }), '서비스 봇 ‘CI’가 확인을 기다려요');
  assert.equal(PUSH_TEXT.svc_ext_ask({ botName: 'CI', reason: 'batch', count: 3 }), '서비스 봇 ‘CI’에 확인할 요청이 3개 더 왔어요');
  assert.equal(PUSH_TEXT.game_turn({ gameType: 'dice' }), `${createI18n('ko').t('games.names.dice')}에서 내 차례예요`);
  const en = createI18n('en');
  const hangul = /[가-힣ㄱ-ㅎ]/;
  const sample = { from: 'Dana', name: 'Dana', fromBot: true, outcome: 'approve', phase: 'soon', gameType: 'dice', botName: 'CI helper', who: 'Sam', provider: 'GitHub', where: 'repo', count: 3 };
  for (const kind of Object.keys(PUSH_TEXT)) {
    const text = en.t(`push.${kind}`, sample);
    assert.doesNotMatch(text, hangul, kind);
    assert.ok(text.length > 5 && !text.startsWith('push.'), kind);
  }
  assert.equal(en.t('push.chat', { from: 'Dana' }), 'Dana sent a message');
  assert.equal(en.t('push.chat', { from: 'CI', fromBot: true, fromSvc: true }), 'Service bot "CI" sent a message');
  assert.equal(en.t('push.svc_ext_ask', { botName: 'CI', reason: 'batch', count: 1 }), '1 more request for service bot "CI" needs your confirmation');
  assert.equal(en.t('push.svc_ext_ask', { botName: 'CI', reason: 'batch', count: 3 }), '3 more requests for service bot "CI" need your confirmation');
  assert.equal(en.t('push.fallback'), 'You have a new notification');
  assert.equal(createI18n('ko').t('push.fallback'), '새 알림이 있어요');
});

test('push decision chosen has no option text (ko/en)', () => {
  assert.equal(PUSH_TEXT.decision({ from: '가온', outcome: 'chosen' }), '가온 님이 골랐어요');
  assert.equal(createI18n('en').t('push.decision', { from: 'Dana', outcome: 'chosen' }), 'Dana chose an option');
});

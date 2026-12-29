// 폰 알림 등록(src/bridge/push.js): 권한 → 토큰 → POST /api/me/push, 로그아웃 때 DELETE, 알림을 누르면 그 방으로.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PushFlow, pushTarget } from '../src/bridge/push.js';
import { setLocale } from '@core/i18n/index.mjs';

function fakePlugin({ receive = 'prompt', grant = 'granted', token = 'a'.repeat(64) } = {}) {
  const listeners = {};
  const calls = [];
  return {
    calls,
    listeners,
    addListener: async (name, fn) => { (listeners[name] ||= []).push(fn); calls.push(['listen', name]); return { remove() {} }; },
    checkPermissions: async () => { calls.push(['check']); return { receive }; },
    requestPermissions: async () => { calls.push(['request']); return { receive: grant }; },
    register: async () => { calls.push(['register']); setTimeout(() => listeners.registration?.forEach((fn) => fn({ value: token })), 0); },
    fire: (name, data) => listeners[name]?.forEach((fn) => fn(data)),
  };
}
const wait = () => new Promise((r) => setTimeout(r, 5));
const scope = { recipientId: 2, notificationSession: 'a'.repeat(24) };

test('로그인만으로는 권한을 묻지 않고, 알림 안내에서 허용하면 받은 토큰을 서버에 등록하며, 로그아웃 때 지웁니다', async () => {
  const plugin = fakePlugin();
  const states = [];
  const flow = new PushFlow({ plugin, platform: 'ios', enabled: true, onState: (s) => states.push(s) });
  const sent = [];
  await flow.start(async (m, p, b) => { sent.push([m, p, b]); return { ok: true }; });
  await wait();
  // 로그인(start)만으로는 iOS 권한 창을 띄우지 않아요: 확인만 하고 'ask' 로 멈춤
  assert.deepEqual(plugin.calls.filter((c) => c[0] !== 'listen').map((c) => c[0]), ['check']);
  assert.equal(flow.state, 'ask');
  assert.equal(flow.permission, 'prompt');
  assert.equal(sent.length, 0);
  // [알림 켜기]를 눌렀을 때만 묻고 등록
  assert.equal(await flow.allow(), 'granted');
  await wait();
  assert.deepEqual(plugin.calls.filter((c) => c[0] !== 'listen').map((c) => c[0]), ['check', 'request', 'register']);
  assert.deepEqual(sent, [['POST', '/api/me/push', { platform: 'ios', token: 'a'.repeat(64), lang: 'ko', svcBots: 1 }]]);
  assert.equal(flow.state, 'registered');
  await flow.stop();
  assert.deepEqual(sent.at(-1), ['DELETE', '/api/me/push', undefined]);
  assert.ok(states.includes('registered'));
  assert.equal(flow.permission, '');
});

test('이미 허용한 폰은 로그인하면 묻지 않고 바로 등록합니다', async () => {
  const plugin = fakePlugin({ receive: 'granted' });
  const flow = new PushFlow({ plugin, platform: 'ios', enabled: true });
  const sent = [];
  await flow.start(async (m, p, b) => { sent.push([m, p, b]); return { ok: true }; });
  await wait();
  assert.equal(plugin.calls.some((c) => c[0] === 'request'), false);
  assert.equal(flow.permission, 'granted');
  assert.equal(flow.state, 'registered');
  assert.equal(sent.length, 1);
});

test('알림 안내에서 거절하면 등록하지 않고, 지원하지 않는 기기는 권한이 unsupported 예요', async () => {
  const plugin = fakePlugin({ grant: 'denied' });
  const flow = new PushFlow({ plugin, platform: 'android', enabled: true });
  const sent = [];
  const seen = [];
  flow.watch((state, permission) => seen.push(`${state}:${permission}`));
  await flow.start(async (...a) => sent.push(a));
  assert.equal(flow.state, 'ask');
  assert.equal(await flow.allow(), 'denied');
  assert.equal(flow.state, 'denied');
  assert.equal(plugin.calls.some((c) => c[0] === 'register'), false);
  assert.equal(sent.length, 0);
  assert.deepEqual(seen, ['ask:prompt', 'denied:denied']);
  const off = new PushFlow({ platform: 'web', enabled: false });
  assert.equal(off.permission, 'unsupported');
});

test('등록 응답을 기다리는 동안 계정을 닫으면 그 등록을 끝낸 뒤 지웁니다', async () => {
  const plugin = fakePlugin({ receive: 'granted' });
  const flow = new PushFlow({ plugin, platform: 'ios', enabled: true });
  let entered, release;
  const started = new Promise((r) => { entered = r; });
  const waitForPost = new Promise((r) => { release = r; });
  const calls = [];
  await flow.start(async (method) => {
    calls.push(method);
    if (method === 'POST') { entered(); await waitForPost; }
  });
  await started;
  const stop = flow.stop();
  assert.deepEqual(calls, ['POST']);
  release();
  await stop;
  assert.deepEqual(calls, ['POST', 'DELETE']);
  assert.equal(flow.registered, false);
});

test('Android 를 google-services.json 없이 빌드했으면 알림을 아예 켜지 않습니다(register 를 부르지 않음)', async () => {
  const plugin = fakePlugin();
  const flow = new PushFlow({ plugin, platform: 'android', enabled: false });
  await flow.listen();
  await flow.start(async () => ({}));
  assert.equal(flow.state, 'off');
  assert.equal(plugin.calls.length, 0);
});

test('알림을 누르면 data 의 방·글로 갑니다(모양이 틀린 값은 버림)', async () => {
  const plugin = fakePlugin();
  const opened = [];
  const flow = new PushFlow({ plugin, platform: 'ios', enabled: true, onOpen: (t) => opened.push(t) });
  await flow.listen();
  plugin.fire('pushNotificationActionPerformed', { actionId: 'tap', notification: { data: { ...scope, roomId: '12', messageId: '345' } } });
  plugin.fire('pushNotificationActionPerformed', { actionId: 'tap', notification: { data: { roomId: 'invalid' } } });
  assert.deepEqual(opened, [{ ...scope, roomId: 12, messageId: 345, threadId: null }]);
  assert.equal(pushTarget({ ...scope, roomId: '-3' }), null);
  assert.equal(pushTarget({ roomId: '12', messageId: '345' }), null);
  assert.equal(pushTarget({ ...scope, recipientId: true, roomId: '12' }), null);
});

test('알림 닫기와 누르기 외의 동작으로는 대화를 열지 않습니다', async () => {
  const plugin = fakePlugin();
  const opened = [];
  const flow = new PushFlow({ plugin, platform: 'ios', enabled: true, onOpen: target => opened.push(target) });
  await flow.listen();
  const notification = { data: { ...scope, roomId: 12, messageId: 345 } };
  for (const actionId of ['dismiss', 'mark-as-read', undefined]) {
    plugin.fire('pushNotificationActionPerformed', { actionId, notification });
  }
  assert.deepEqual(opened, []);
});

test('알림의 스레드 위치를 보존하고 숫자가 아닌 위치는 버립니다', async () => {
  const plugin = fakePlugin();
  const opened = [];
  const flow = new PushFlow({ plugin, platform: 'ios', enabled: true, onOpen: (t) => opened.push(t) });
  await flow.listen();
  plugin.fire('pushNotificationActionPerformed', {
    actionId: 'tap',
    notification: { data: { ...scope, roomId: '12', messageId: '345', threadId: '346' } },
  });
  plugin.fire('pushNotificationActionPerformed', {
    actionId: 'tap',
    notification: { data: { ...scope, roomId: '12', messageId: 'not-a-number', threadId: '346' } },
  });
  assert.deepEqual(opened, [
    { ...scope, roomId: 12, messageId: 345, threadId: 346 },
    { ...scope, roomId: 12, messageId: null, threadId: 346 },
  ]);
});

test('등록 오류는 앱을 멈추지 않고 상태로만 알립니다(APNs 서명·FCM 설정이 없을 때)', async () => {
  const plugin = fakePlugin({ receive: 'granted' });
  plugin.register = async () => { setTimeout(() => plugin.fire('registrationError', { error: 'no aps-environment' }), 0); };
  const flow = new PushFlow({ plugin, platform: 'ios', enabled: true });
  await flow.start(async () => ({}));
  await wait();
  assert.equal(flow.state, 'failed');
});


test('네이티브 보호 저장소가 준비됐을 때만 미리 보기 지원을 등록합니다', async () => {
  const plugin = fakePlugin({receive:'granted'});
  const preview = {version:1};
  const flow = new PushFlow({plugin,preview,platform:'android',enabled:true});
  const requests = [];
  await flow.start(async (method,path,body) => {requests.push(body);});
  await wait();
  assert.equal(requests.at(-1).previewVersion, 1);
  preview.version = 0;
  await flow.start(async (method,path,body) => {requests.push(body);});
  assert.equal(requests.at(-1).previewVersion, undefined);
});

test('미리 보기 준비가 등록 뒤에 바뀌면 등록을 다시 올려 서버가 본문 미리 보기를 쓰게 합니다(바뀌지 않았으면 그대로)', async () => {
  const plugin = fakePlugin({ receive: 'granted' });
  const preview = { version: 0 };
  const flow = new PushFlow({ plugin, preview, platform: 'ios', enabled: true });
  const requests = [];
  await flow.start(async (method, path, body) => { requests.push(body); });
  await wait();
  assert.equal(requests.length, 1);
  assert.equal(requests[0].previewVersion, undefined, '보관소가 아직 잠겨 있을 때 등록');
  await flow.previewChanged();
  assert.equal(requests.length, 1, '바뀌지 않았으면 다시 올리지 않음');
  preview.version = 1;
  await flow.previewChanged();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].previewVersion, 1);
  await flow.previewChanged();
  assert.equal(requests.length, 2);
});

test('등록 때 앱 언어(lang)를 보내고, 언어가 바뀌면 같은 토큰을 새 언어로 다시 올립니다', async () => {
  setLocale('en');
  try {
    const plugin = fakePlugin({ receive: 'granted' });
    const flow = new PushFlow({ plugin, platform: 'ios', enabled: true });
    const sent = [];
    await flow.start(async (m, p, b) => { sent.push([m, p, b]); return { ok: true }; });
    await wait();
    assert.deepEqual(sent.map((x) => x[2]?.lang), ['en']);
    setLocale('ko');
    await wait();
    assert.deepEqual(sent.map((x) => x[2]?.lang), ['en', 'ko']);
    assert.equal(sent[1][2].token, 'a'.repeat(64));
    // 같은 언어로 다시 정해도 다시 올리지 않아요
    setLocale('ko');
    await wait();
    assert.equal(sent.length, 2);
    await flow.stop();
  } finally { setLocale('ko'); }
});

test('올리는 동안 언어가 바뀌면(첫 등록 중이거나 en→ko→en) 마지막 언어로 한 번 더 올립니다', async () => {
  setLocale('ko');
  try {
    const plugin = fakePlugin({ receive: 'granted' });
    const flow = new PushFlow({ plugin, platform: 'ios', enabled: true });
    const sent = [];
    const release = [];
    await flow.start((m, p, b) => { if (m !== 'POST') return Promise.resolve({ ok: true }); sent.push(b?.lang); return new Promise((r) => release.push(() => r({ ok: true }))); });
    await wait();
    assert.deepEqual(sent, ['ko'], '첫 등록이 올라가는 중');
    setLocale('en'); // 등록이 끝나기 전(registered 아님)
    setLocale('ko');
    setLocale('en');
    await wait();
    assert.deepEqual(sent, ['ko']);
    release.shift()();
    await wait();
    assert.deepEqual(sent, ['ko', 'en'], '끝난 뒤 마지막 언어로 한 번 더');
    release.shift()();
    await wait();
    assert.equal(sent.length, 2);
    await flow.stop();
  } finally { setLocale('ko'); }
});

test('내 에이전트 알림(agent_done·agent_needs_you)을 누르면 그 세션으로 갑니다: 세션 키·플랫폼·알린 Mac 만 받고 모양이 틀리면 버림', async () => {
  const { pushRoute } = await import('../src/ui/pushRoute.js');
  const mac = 'b'.repeat(24);
  const t = pushTarget({ ...scope, kind: 'agent_needs_you', solo: 'solo:claude:3f2a', ai: 'claude', mac, need: 'approval', name: 'x' });
  assert.deepEqual(t, { ...scope, kind: 'agent_needs_you', solo: 'solo:claude:3f2a', ai: 'claude', mac, need: 'approval' });
  assert.deepEqual(pushRoute(t), { to: 'solo', key: 'solo:claude:3f2a', ai: 'claude', mac });
  assert.deepEqual(pushTarget({ ...scope, kind: 'agent_done', solo: 'solo:codex:a', ai: 'codex', mac: 'bad', state: 'done' }), { ...scope, kind: 'agent_done', solo: 'solo:codex:a', ai: 'codex' }, '틀린 Mac 번호는 버림');
  for (const bad of [{ solo: '../x', ai: 'claude' }, { solo: 'solo:claude:a', ai: 'Claude!' }, { solo: 'solo:claude:a' }, { solo: 7, ai: 'claude' }]) {
    assert.equal(pushTarget({ ...scope, kind: 'agent_done', ...bad }), null, JSON.stringify(bad));
  }
  assert.equal(pushTarget({ ...scope, kind: 'other', solo: 'solo:claude:a', ai: 'claude' }), null, '다른 종류는 세션 키로 열지 않음');
  const app = (await import('node:fs')).readFileSync(new URL('../src/ui/MobileApp.jsx', import.meta.url), 'utf8');
  assert.match(app, /if \(r\.to === 'solo'\) \{/);
  assert.match(app, /entry\('homeAi\.chat', \{ key: r\.key, ai: r\.ai, name: '', cwd: '', mac: r\.mac, push: true \}\)/);
});

test('폰 설정 아래 안내: 푸시 서비스를 거치는 것에 내 에이전트 세션 제목도 적어요(ko·en)', async () => {
  const ko = (await import('@core/i18n/ko/mobile.mjs')).default;
  const en = (await import('@core/i18n/en/mobile.mjs')).default;
  assert.match(ko.me.pushPrivacy, /에이전트 작업 제목/);
  assert.match(en.me.pushPrivacy, /agent task titles/);
});

test('단계 담당자 지목 알림을 누르면 그 채널을 열고 진행 단계 시트(수락·거절 자리)를 띄웁니다', async () => {
  const { pushRoute } = await import('../src/ui/pushRoute.js');
  const t = pushTarget({ ...scope, kind: 'stage_nominated', roomId: '12' });
  assert.deepEqual(t, { ...scope, roomId: 12, messageId: null, threadId: null, kind: 'stage_nominated' });
  assert.deepEqual(pushRoute(t), { to: 'room', roomId: 12, threadId: null, focusId: null, stage: true });
  // 다른 종류는 예전처럼 방만(종류를 싣지 않음), 방이 없는 지목 알림은 버림
  assert.deepEqual(pushRoute(pushTarget({ ...scope, kind: 'turn', roomId: 12 })), { to: 'room', roomId: 12, threadId: null, focusId: null });
  assert.equal(pushTarget({ ...scope, kind: 'stage_nominated' }), null);
  const { readFileSync } = await import('node:fs');
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  assert.match(read('../src/ui/MobileApp.jsx'), /openRoom\(r\.roomId, \{ threadId: r\.threadId, focusId: r\.focusId, fresh: true, stage: !!r\.stage \}\)/);
  assert.match(read('../src/ui/MobileApp.jsx'), /entry\('room', \{ roomId: id, focusId: threadId \|\| focusId, \.\.\.\(stage \? \{ stage: true \} : \{\}\), \.\.\.\(invite \? \{ invite: true \} : \{\}\) \}\)/);
  assert.match(read('../src/ui/routes.jsx'), /openStage=\{!!p\.stage\}/);
  assert.match(read('../src/ui/RoomScreen.jsx'), /if \(openStage && stageRoom && !stageAsked\.current\) \{ stageAsked\.current = true; setStageOpen\(true\); \}/);
  // 앱이 앞에 있을 때의 알림 줄 문구(기본 단계 이름은 지금 언어로)
  const { createServer } = await import('vite');
  const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { notifyText } = await server.ssrLoadModule('/src/ui/Notices.jsx');
    const i18n = await server.ssrLoadModule('@core/i18n/index.mjs');
    const m = { kind: 'stage_nominated', from: 'Ann', stageLabel: '구현', roomId: 12 };
    assert.equal(notifyText(m), 'Ann 님이 ‘구현’ 단계를 맡아 달라고 요청했어요.');
    try {
      i18n.setLocale('en');
      assert.equal(notifyText(m), 'Ann asked you to take the "Build" stage.');
    } finally { i18n.setLocale('ko'); }
  } finally { await server.close(); }
});

test('PA7-11 설정 앱에서 알림을 허용하고 돌아오면 권한 창 없이 바로 등록하고, 실패한 등록은 다시 올려요', async () => {
  let receive = 'denied';
  let asked = 0;
  let registers = 0;
  let listeners = {};
  const plugin = {
    addListener: async (name, fn) => { listeners[name] = fn; },
    checkPermissions: async () => ({ receive }),
    requestPermissions: async () => { asked += 1; return { receive }; },
    register: async () => { registers += 1; listeners.registration?.({ value: 'tok' }); },
  };
  let down = true;
  const posts = [];
  const api = async (method, path) => { posts.push(`${method} ${path}`); if (down) throw new Error('끊김'); return {}; };
  const flow = new PushFlow({ plugin, platform: 'ios', enabled: true });
  await flow.start(api);
  assert.equal(flow.state, 'denied');
  await flow.recheck();
  assert.deepEqual([flow.state, registers], ['denied', 0]);
  receive = 'granted';
  const states = [];
  const off = flow.watch((state, permission) => states.push(`${state}:${permission}`));
  await flow.recheck();
  off();
  assert.equal(states[0], 'waiting:granted', '등록이 끝나기를 기다리지 않고 바로 화면에 알림(D-34 18번)');
  await new Promise((r) => setTimeout(r));
  assert.deepEqual([flow.state, registers, asked], ['failed', 1, 0]);
  down = false;
  await flow.recheck({ force: true });
  await new Promise((r) => setTimeout(r));
  assert.deepEqual([flow.state, asked], ['registered', 0]);
  const n = posts.length;
  await flow.recheck();
  assert.equal(posts.length, n, '이미 등록돼 있으면 다시 올리지 않아요');
});

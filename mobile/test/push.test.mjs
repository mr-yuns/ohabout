// 폰 알림 등록(src/bridge/push.js): 권한 → 토큰 → POST /api/me/push, 로그아웃 때 DELETE, 알림을 누르면 그 방으로.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PushFlow, pushTarget } from '../src/bridge/push.js';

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

test('권한을 묻고 받은 토큰을 서버에 등록하며, 로그아웃 때 지웁니다', async () => {
  const plugin = fakePlugin();
  const states = [];
  const flow = new PushFlow({ plugin, platform: 'ios', enabled: true, onState: (s) => states.push(s) });
  const sent = [];
  await flow.start(async (m, p, b) => { sent.push([m, p, b]); return { ok: true }; });
  await wait();
  assert.deepEqual(plugin.calls.filter((c) => c[0] !== 'listen').map((c) => c[0]), ['check', 'request', 'register']);
  assert.deepEqual(sent, [['POST', '/api/me/push', { platform: 'ios', token: 'a'.repeat(64) }]]);
  assert.equal(flow.state, 'registered');
  await flow.stop();
  assert.deepEqual(sent.at(-1), ['DELETE', '/api/me/push', undefined]);
  assert.ok(states.includes('registered'));
});

test('권한을 거절하면 등록하지 않습니다', async () => {
  const plugin = fakePlugin({ grant: 'denied' });
  const flow = new PushFlow({ plugin, platform: 'android', enabled: true });
  const sent = [];
  await flow.start(async (...a) => sent.push(a));
  assert.equal(flow.state, 'denied');
  assert.equal(plugin.calls.some((c) => c[0] === 'register'), false);
  assert.equal(sent.length, 0);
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
  const plugin = fakePlugin();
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

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createInviteFlow, listenInviteUrls } from '../src/ui/inviteFlow.js';

const FIRST = 'A'.repeat(43);
const NEXT = 'B'.repeat(42) + 'A';
const link = (token) => `ohabout://invite/${token}`;
const accepted = { roomId: 30, spaceId: 7 };
const tick = () => new Promise((resolve) => setImmediate(resolve));
const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

function fixture({ secureValues = new Map() } = {}) {
  const calls = [];
  const navigations = [];
  let reply = async () => accepted;
  let state = null;
  const room = {
    user: null,
    epoch: 0,
    secure: {
      get: async (key) => secureValues.get(key),
      set: async (key, value) => { secureValues.set(key, value); },
      remove: async (key) => { secureValues.delete(key); },
    },
    api: async (...call) => { calls.push(call); return reply(); },
    park: async () => { room.user = null; room.epoch++; },
  };
  const flow = createInviteFlow(room, (next) => { state = next; });
  const login = (id) => { room.user = { id }; room.epoch++; };
  const accept = () => flow.accept(room.user?.id, (result) => navigations.push(result));

  return { room, flow, secureValues, calls, navigations, login, accept, state: () => state, respond: (fn) => { reply = fn; } };
}

test('가입 대기에는 요청을 보내지 않고, 앱 재시작과 로그인 뒤 같은 초대로 참여한다', async () => {
  const f = fixture();
  f.flow.open(link(FIRST));
  await tick();
  assert.equal(f.state().pending, true);
  assert.doesNotMatch(JSON.stringify(f.state()), new RegExp(FIRST));
  await f.accept();
  assert.deepEqual(f.calls, []);

  const restarted = fixture({ secureValues: f.secureValues });
  await restarted.flow.restore();
  assert.equal(restarted.state().pending, true);
  restarted.login(6);
  await restarted.accept();
  assert.deepEqual(restarted.calls, [['POST', '/api/invite-links/accept', { token: FIRST }]]);
  assert.deepEqual(restarted.navigations, [accepted]);
  assert.equal(restarted.state().pending, false);
  await tick();
  assert.equal(restarted.secureValues.size, 0);
});

test('만료·다른 계정 오류에서 초대 토큰과 서버 오류 원문을 노출하지 않고 계정을 바꿔 쓸 수 있다', async () => {
  const f = fixture();
  f.login(1);
  f.flow.open(link(FIRST));
  f.respond(() => { throw Object.assign(new Error(FIRST), { code: 'invalid_invite' }); });
  await f.accept();
  assert.equal(f.state().problem, 'invalid_invite');
  assert.doesNotMatch(JSON.stringify(f.state()), new RegExp(FIRST));
  assert.deepEqual(f.navigations, []);

  await f.flow.switchAccount(f.room.user.id);
  assert.equal(f.room.user, null);
  assert.equal(f.state().pending, true);
  assert.equal(f.state().problem, '');
  f.login(2);
  f.respond(async () => accepted);
  await f.accept();
  assert.deepEqual(f.navigations, [accepted]);
  assert.equal(f.calls.length, 2);
});

test('응답을 기다리는 중 중복 탭은 무시하고, 연결이 복구되면 같은 초대로 재시도한다', async () => {
  const f = fixture();
  f.login(1);
  f.flow.open(link(FIRST));
  const attempt = deferred();
  f.respond(() => attempt.promise);

  const first = f.accept();
  assert.equal(f.state().busy, true);
  await f.accept();
  assert.equal(f.calls.length, 1);
  attempt.reject(new TypeError('transport offline'));
  await first;

  assert.equal(f.state().problem, 'retry');
  assert.equal(f.state().pending, true);
  f.respond(async () => accepted);
  await f.accept();
  assert.equal(f.calls.length, 2);
  assert.deepEqual(f.navigations, [accepted]);
});

test('앞서 연 초대의 응답은 같은 계정에서 새 초대를 덮지 않는다', async () => {
  const f = fixture();
  f.login(1);
  f.flow.open(link(FIRST));
  const attempt = deferred();
  f.respond(() => attempt.promise);

  const first = f.accept();
  f.flow.open(link(NEXT));
  attempt.resolve(accepted);
  await first;
  assert.deepEqual(f.navigations, []);
  assert.equal(f.state().pending, true);
  assert.equal(f.state().busy, false);

  f.respond(async () => ({ roomId: 81, spaceId: 13 }));
  await f.accept();
  assert.deepEqual(f.calls[1], ['POST', '/api/invite-links/accept', { token: NEXT }]);
  assert.deepEqual(f.navigations, [{ roomId: 81, spaceId: 13 }]);
});

test('화면에 표시한 계정과 현재 세션이 다르면 참여 요청을 시작하지 않는다', async () => {
  const f = fixture();
  f.login(2);
  f.flow.open(link(FIRST));
  await f.flow.accept(1, (result) => f.navigations.push(result));
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.navigations, []);
  assert.equal(f.state().pending, true);
});

test('초대를 수락하던 로그인 세션이 바뀌면 예전 응답으로 새 세션을 이동시키지 않는다', async () => {
  const f = fixture();
  f.login(1);
  f.flow.open(link(FIRST));
  const attempt = deferred();
  f.respond(() => attempt.promise);

  const first = f.accept();
  f.login(2);
  attempt.resolve(accepted);
  await first;
  assert.deepEqual(f.navigations, []);
  assert.equal(f.state().pending, true);
  assert.equal(f.state().busy, false);
});

test('보호 저장소의 늦은 값은 방금 네이티브에서 연 새 초대를 덮지 않는다', async () => {
  const f = fixture();
  const read = deferred();
  f.room.secure.get = () => read.promise;
  const restoring = f.flow.restore();
  f.flow.open(link(NEXT));
  read.resolve(JSON.stringify({ token: FIRST, at: Date.now() }));
  await restoring;
  f.login(1);
  await f.accept();
  assert.deepEqual(f.calls, [['POST', '/api/invite-links/accept', { token: NEXT }]]);
});

test('명시적으로 닫은 초대는 복원되지 않는다', async () => {
  const f = fixture();
  f.flow.open(link(FIRST));
  f.flow.dismiss();
  await tick();
  assert.equal(f.state().pending, false);
  assert.equal(f.secureValues.size, 0);
});

test('Capacitor의 종료 상태 초대와 실행 중 URL을 읽고, 늦은 시작 URL이 방금 연 초대를 덮지 않는다', async () => {
  const urls = [];
  let opened;
  let removed = 0;
  const launch = deferred();
  const app = {
    addListener(name, fn) { assert.equal(name, 'appUrlOpen'); opened = fn; return Promise.resolve({ remove: () => removed++ }); },
    getLaunchUrl: () => launch.promise,
  };
  const stop = listenInviteUrls(app, (url) => { urls.push(url); return true; });
  launch.resolve({ url: link(FIRST) });
  await tick();
  assert.deepEqual(urls, [link(FIRST)]);
  opened({ url: link(NEXT) });
  assert.deepEqual(urls, [link(FIRST), link(NEXT)]);
  stop();
  await tick();
  assert.equal(removed, 1);

  const pending = deferred();
  const cancel = listenInviteUrls({ ...app, getLaunchUrl: () => pending.promise }, (url) => { urls.push(url); return true; });
  opened({ url: link(NEXT) });
  pending.resolve({ url: link(FIRST) });
  await tick();
  assert.deepEqual(urls, [link(FIRST), link(NEXT), link(NEXT)]);
  cancel();
});

test('초대 확인 시트는 현재 계정과 참여 동작, 오류에서 계정 전환 경로를 보여 준다', async () => {
  const vite = await createServer({root:fileURLToPath(new URL('..', import.meta.url)),logLevel:'silent',server:{middlewareMode:true,hmr:false},appType:'custom'});
  try {
    const { default: InviteSheet } = await vite.ssrLoadModule('/src/ui/InviteSheet.jsx');
    const props = { user: { email: 'member@example.invalid' }, onAccept() {}, onSwitch() {}, onClose() {} };
    const draw = (problem) => renderToStaticMarkup(React.createElement(InviteSheet, { ...props, invite: { pending: true, busy: false, problem } }));
    assert.match(draw(''), /member@example.invalid/);
    assert.match(draw(''), /채널 참여/);
    assert.match(draw('invalid_invite'), /계정 바꾸기/);
    assert.doesNotMatch(draw('invalid_invite'), /채널 참여/);
    assert.match(draw('retry'), /다시 시도/);
  } finally { await vite.close(); }
});

test('iPhone과 Android가 ohabout 초대 링크만 받는다', () => {
  const plist = readFileSync(new URL('../ios/App/App/Info.plist', import.meta.url), 'utf8');
  const schemes = plist.match(/<key>CFBundleURLSchemes<\/key>\s*<array>([\s\S]*?)<\/array>/)[1];
  const manifest = readFileSync(new URL('../android/app/src/main/AndroidManifest.xml', import.meta.url), 'utf8');
  const intent = [...manifest.matchAll(/<intent-filter>([\s\S]*?)<\/intent-filter>/g)].find(([, body]) => body.includes('android.intent.action.VIEW'))?.[1];
  assert.ok(intent?.includes('android.intent.category.BROWSABLE'));
  assert.deepEqual([...schemes.matchAll(/<string>([^<]+)<\/string>/g)].map((m) => m[1]), ['ohabout']);
  assert.deepEqual([...intent.matchAll(/android:scheme="([^"]+)"/g)].map((m) => m[1]), ['ohabout']);
  assert.ok(intent.includes('android:scheme="ohabout" android:host="invite"'));
});

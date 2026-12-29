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

test('받은 링크는 공식 주소와 지금 연결된 서버의 주소만 열고, 요청은 늘 연결된 서버에만 보낸다', async () => {
  const f = fixture();
  f.room.serverUrl = 'https://chat.example.com';
  f.login(6);
  for (const url of [`https://other.example.com/invite#${FIRST}`, `http://chat.example.com/invite#${FIRST}`, `https://chat.example.com@other.example.com/invite#${FIRST}`]) assert.equal(f.flow.open(url), false, url);
  assert.equal(f.state(), null);
  for (const url of [`https://chat.example.com/invite#${FIRST}`, `https://www.ohabout.com/invite#${FIRST}`]) {
    assert.equal(f.flow.open(url), true, url);
    await f.accept();
  }
  assert.deepEqual(f.calls, Array(2).fill(['POST', '/api/invite-links/accept', { token: FIRST }]), '링크의 주소는 요청에 쓰지 않음');
});

test('받아 둔 초대는 그때 연결된 서버에서만 묻고, 그 서버로 돌아오면 다시 물음', async () => {
  const secureValues = new Map();
  const on = async (serverUrl) => {
    const f = fixture({ secureValues });
    f.room.serverUrl = serverUrl;
    await f.flow.restore();
    f.login(6);
    await f.accept();
    await tick();
    return f;
  };
  const first = fixture({ secureValues });
  first.room.serverUrl = 'https://chat.example.com';
  first.flow.open(link(FIRST));
  await tick();
  const other = await on('https://www.ohabout.com');
  assert.deepEqual([other.state()?.pending ?? false, other.calls], [false, []], '다른 서버에는 비밀값을 보내지 않음');
  assert.equal((await on('https://chat.example.com')).calls.length, 1);
  // 서버를 적지 않은 예전 것은 지금처럼
  secureValues.set('pendingInvite', JSON.stringify({ token: FIRST, at: Date.now() }));
  assert.equal((await on('https://www.ohabout.com')).calls.length, 1);
});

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

test('다른 이메일의 초대는 초대 토큰과 서버 오류 원문을 노출하지 않고 계정을 바꿔 쓸 수 있다', async () => {
  const f = fixture();
  f.login(1);
  f.flow.open(link(FIRST));
  f.respond(() => { throw Object.assign(new Error(FIRST), { code: 'invalid_invite', detail: { reason: 'account' } }); });
  await f.accept();
  assert.equal(f.state().problem, 'account');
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

const refusal = (reason) => () => { throw Object.assign(new Error('x'), { status: 404, code: 'invalid_invite', ...(reason ? { detail: { reason } } : {}) }); };

test('S2M-01: 끝난 링크는 바로 버려서 앱을 다시 켜거나 계정을 바꿔도 다시 묻지 않고, 까닭은 닫을 때까지 보인다', async () => {
  const f = fixture();
  f.login(1);
  f.flow.open(link(FIRST));
  f.respond(refusal('ended'));
  await f.accept();
  await tick();
  assert.deepEqual([f.state().pending, f.state().problem], [true, 'ended']);
  assert.equal(f.secureValues.size, 0);
  await f.accept();
  assert.equal(f.calls.length, 1, '다시 누를 것이 없음');
  await f.room.park();
  f.login(2);
  await f.flow.enter(2);
  assert.deepEqual([f.state().pending, f.state().problem], [false, ''], '다음 계정에는 묻지 않음');
  f.flow.open(link(NEXT));
  assert.deepEqual([f.state().pending, f.state().problem], [true, '']);
});

test('S2M-01: 까닭을 주지 않는 옛 서버의 거절은 링크를 버리지 않고, 다시 해도 안 되는 거절은 서버의 말을 보인다', async () => {
  const f = fixture();
  f.login(1);
  f.flow.open(link(FIRST));
  f.respond(refusal());
  await f.accept();
  await tick();
  assert.equal(f.state().problem, 'unknown');
  assert.equal(f.secureValues.size, 1, '다른 계정의 것일 수 있어 남김');
  const g = fixture();
  g.login(1);
  g.flow.open(link(FIRST));
  g.respond(() => { throw Object.assign(new Error('회사 워크스페이스만'), { status: 403, code: 'org_only_space' }); });
  await g.accept();
  assert.deepEqual([g.state().problem, g.state().note], ['refused', '회사 워크스페이스만']);
  await g.accept();
  assert.equal(g.calls.length, 1);
});

test('S2M-02: 로그인 화면이 바로 들어간다고 알린 초대는 로그인하면 묻지 않고 참여하고, 안 되면 시트로 까닭을 보인다', async () => {
  const enter = (f) => f.flow.enter(f.room.user.id, (r) => f.navigations.push(r));
  const f = fixture();
  f.flow.open(link(FIRST));
  f.flow.promise();
  assert.equal(f.state().quiet, true);
  f.login(6);
  const attempt = deferred();
  f.respond(() => attempt.promise);
  const going = enter(f);
  assert.deepEqual([f.state().quiet, f.state().busy], [true, true], '묻는 시트를 띄우지 않음');
  attempt.resolve(accepted);
  await going;
  assert.deepEqual(f.navigations, [accepted]);
  assert.deepEqual([f.state().pending, f.state().quiet], [false, false]);

  const fail = fixture();
  fail.flow.open(link(FIRST));
  fail.flow.promise();
  fail.login(6);
  fail.respond(() => { throw new TypeError('offline'); });
  await enter(fail);
  assert.deepEqual([fail.state().pending, fail.state().quiet, fail.state().problem], [true, false, 'retry']);

  const signedIn = fixture(); // 이미 로그인한 채 연 초대는 한 번 눌러요
  signedIn.login(6);
  signedIn.flow.open(link(FIRST));
  await enter(signedIn);
  assert.deepEqual([signedIn.calls, signedIn.state().quiet], [[], false]);

  const back = fixture(); // 계정을 바꾸려다 그대로 돌아온 사람은 참여를 고른 것이 아니에요
  back.login(6);
  back.flow.open(link(FIRST));
  await back.flow.switchAccount(6);
  back.flow.promise();
  back.login(6);
  await enter(back);
  assert.deepEqual([back.calls, back.state().pending, back.state().quiet], [[], true, false]);
});

test('바로 들어간다고 알린 초대는 참여하거나 시트가 떠요: 앞 계정의 거절·끝나지 않은 요청이 새 로그인을 막지 않음', async (t) => {
  const enter = (f) => f.flow.enter(f.room.user.id, (r) => f.navigations.push(r));
  const signOut = (f) => { f.room.user = null; f.room.epoch++; f.flow.promise(); }; // 만료·다른 기기에서 로그아웃 → 로그인 화면이 알림
  const shown = (f) => f.state().pending && !f.state().quiet; // InviteSheet 이 열리는 조건
  const noAccess = () => { throw Object.assign(new Error('회사 워크스페이스만'), { status: 403, code: 'org_only_space' }); };
  for (const [problem, no] of [['account', refusal('account')], ['unknown', refusal()], ['refused', noAccess]]) await t.test(problem, async () => {
    const f = fixture();
    f.login(1);
    f.flow.open(link(FIRST));
    f.respond(no);
    await f.accept();
    assert.equal(f.state().problem, problem);
    signOut(f);
    f.respond(async () => accepted);
    f.login(2);
    await enter(f);
    assert.deepEqual([f.calls.length, f.navigations, f.state().pending], [2, [accepted], false], '맞는 계정으로 참여');
    const g = fixture(); // 같은 계정으로 다시 로그인: 까닭과 함께 시트
    g.login(1);
    g.flow.open(link(FIRST));
    g.respond(no);
    await g.accept();
    signOut(g);
    g.login(1);
    await enter(g);
    assert.deepEqual([shown(g), g.state().problem, g.state().busy], [true, problem, false]);
  });
  await t.test('알리지 않은 채 사람만 바뀌어도 앞 계정의 까닭은 비움', async () => {
    const f = fixture();
    f.login(1);
    f.flow.open(link(FIRST));
    f.respond(refusal('account'));
    await f.accept();
    f.login(2);
    await enter(f);
    assert.deepEqual([shown(f), f.state().problem], [true, '']);
  });
  for (const [name, end] of [['끊김', (slow) => slow.reject(new TypeError('offline'))], ['거절', (slow) => slow.reject(Object.assign(new Error('x'), { status: 404, code: 'invalid_invite', detail: { reason: 'ended' } }))], ['참여됨', (slow) => slow.resolve({ roomId: 1, spaceId: 1 })]]) await t.test(`앞 계정의 늦은 답: ${name}`, async () => {
    const f = fixture();
    f.flow.open(link(FIRST));
    f.flow.promise();
    f.login(1);
    const slow = deferred();
    f.respond(() => slow.promise);
    const old = enter(f);
    signOut(f);
    f.login(2);
    const mine = deferred();
    f.respond(() => mine.promise);
    const now = enter(f);
    const before = { ...f.state() };
    assert.deepEqual([before.quiet, before.busy], [true, true]);
    end(slow);
    await old;
    assert.deepEqual(f.state(), before, '새 계정의 상태를 건드리지 않음');
    mine.resolve(accepted);
    await now;
    assert.deepEqual([f.navigations, f.state().pending, f.state().quiet], [[accepted], false, false]);
  });
  await t.test('참여하는 사이 새 링크를 열면 그 링크는 물어봄', async () => {
    const f = fixture();
    f.flow.open(link(FIRST));
    f.flow.promise();
    f.login(1);
    const slow = deferred();
    f.respond(() => slow.promise);
    const going = enter(f);
    f.flow.open(link(NEXT));
    assert.deepEqual([shown(f), f.state().busy], [true, false]);
    slow.resolve(accepted);
    await going;
    assert.deepEqual([shown(f), f.navigations], [true, []]);
  });
  await t.test('계정을 바꾸려 떠났던 사람도 그 뒤 새 링크는 알린 대로 바로 들어감', async () => {
    const f = fixture();
    f.login(6);
    f.flow.open(link(FIRST));
    await f.flow.switchAccount(6);
    f.flow.promise();
    f.login(7);
    await enter(f);
    signOut(f);
    f.flow.open(link(NEXT));
    f.flow.promise();
    f.login(6);
    await enter(f);
    assert.equal(f.navigations.length, 2);
  });
  await t.test('참여한 뒤의 일이 실패해도 조용한 채로 남지 않음', async () => {
    const f = fixture();
    f.flow.open(link(FIRST));
    f.flow.promise();
    f.login(1);
    await f.flow.enter(1, () => { throw new Error('화면'); }).catch(() => {});
    assert.equal(f.state().quiet, false);
  });
});

test('초대와 상관없는 403(다른 곳에서 막음)은 초대를 버리게 하지 않고 서버의 말과 [다시 시도]를 보여요', async () => {
  for (const [error, note] of [[{ status: 403, code: 'cross_site', message: '다시 열어 주세요.' }, '다시 열어 주세요.'], [{ status: 403, message: '' }, '']]) {
    const f = fixture();
    f.login(1);
    f.flow.open(link(FIRST));
    f.respond(() => { throw Object.assign(new Error(error.message), error); });
    await f.accept();
    assert.deepEqual([f.state().problem, f.state().note], ['retry', note]);
    f.respond(async () => accepted);
    await f.accept();
    assert.deepEqual(f.navigations, [accepted]);
  }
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
    const draw = (problem, more) => renderToStaticMarkup(React.createElement(InviteSheet, { ...props, invite: { pending: true, busy: false, problem, ...more } }));
    assert.match(draw(''), /member@example.invalid/);
    assert.match(draw(''), /채널 참여/);
    assert.match(draw('account'), /계정 바꾸기/);
    assert.doesNotMatch(draw('account'), /채널 참여/);
    assert.match(draw('unknown'), /링크가 지났으면 다시 받아 주세요\..*계정 바꾸기/s);
    assert.match(draw('ended'), /새 링크를 받아 주세요\..*닫기/s);
    assert.doesNotMatch(draw('ended'), /계정|채널 참여|다시 시도/);
    assert.match(draw('refused', { note: '들어갈 수 없는 계정' }), /들어갈 수 없는 계정/);
    assert.doesNotMatch(draw('refused', { note: '들어갈 수 없는 계정' }), /다시 시도|계정 바꾸기/);
    assert.doesNotMatch(draw('', { quiet: true }), /채널 참여/);
    assert.doesNotMatch(draw('', { naming: true }), /채널 참여/, '이름을 묻는 동안');
    assert.match(draw('', { title: '🚀 <b>Launch</b> & 준비' }), /<p class="invite-room"># 🚀 &lt;b&gt;Launch&lt;\/b&gt; &amp; 준비<\/p>.*member@example\.invalid/s, '이름은 글자 그대로');
    assert.match(draw('retry', { title: '출시 준비' }), /invite-room/);
    for (const problem of ['ended', 'refused', 'account', 'unknown']) assert.doesNotMatch(draw(problem, { title: '출시 준비' }), /출시 준비/, problem);
    assert.doesNotMatch(draw(''), /invite-room/);
    assert.match(draw('retry'), /다시 시도/);
    // 받지 않는 초대의 까닭은 Mac 과 같은 말이고, 그 위에 '이 계정으로 참여해요'라고 하지 않아요(S2P-04)
    const at = (file) => vite.ssrLoadModule('/@fs' + fileURLToPath(new URL(`../../app/${file}`, import.meta.url)));
    const { t, setLocale } = await at('core/i18n/index.mjs'), { I18nProvider } = await at('src/lib/i18n.jsx');
    try {
      for (const locale of ['ko', 'en']) for (const [problem, key] of [['account', 'inviteOtherAccount'], ['unknown', 'inviteBadAccount']]) {
        setLocale(locale);
        const sheet = React.createElement(InviteSheet, { ...props, invite: { pending: true, busy: false, problem } });
        const text = renderToStaticMarkup(React.createElement(I18nProvider, { locale }, sheet)).replaceAll('&#x27;', "'");
        const why = t(`nav.app.${key}`, { email: props.user.email });
        assert.ok(text.includes(`>${why}<`), `${locale}: ${text}`);
        assert.equal(text.split(props.user.email).length, 2, `${locale}: 계정은 까닭에서 한 번만: ${text}`);
      }
    } finally { setLocale('ko'); }
  } finally { await vite.close(); }
});

test('들어가기 전에 채널 이름을 묻고, 받을 때까지 시트를 잠깐 미룸. 모르면 이름 없이 뜸', async () => {
  const f = fixture(), asked = [];
  let answer = deferred();
  f.room.inviteTitle = (token) => { asked.push(token); return answer.promise; };
  f.flow.open(link(FIRST));
  await tick();
  assert.deepEqual([asked, f.state().naming], [[], undefined], '로그인 전에는 묻지 않음');
  f.login(6);
  await f.flow.enter(6, () => {});
  assert.deepEqual([asked, f.state().pending, f.state().naming, f.state().title], [[FIRST], true, true, undefined]);
  answer.resolve('🚀 Launch plan');
  await tick();
  assert.deepEqual([f.state().naming, f.state().title], [undefined, '🚀 Launch plan']);
  assert.equal(JSON.stringify(f.state()).includes(FIRST), false);
  // 새로 받은 링크: 앞 이름을 보이지 않고, 앞 링크의 늦은 답도 버림
  answer = deferred(); f.flow.open(link(NEXT));
  const late = answer; answer = deferred(); f.flow.open(link(FIRST));
  late.resolve('앞 링크의 채널'); await tick();
  assert.deepEqual([f.state().naming, f.state().title], [true, undefined]);
  // 답이 늦으면 이름 없이 뜨고, 뒤에 오면 채움
  await new Promise((r) => setTimeout(r, 900));
  assert.deepEqual([f.state().pending, f.state().naming, f.state().title], [true, undefined, undefined]);
  answer.resolve('늦은 이름'); await tick();
  assert.equal(f.state().title, '늦은 이름');
  // 참여하면 남지 않음
  await f.accept();
  assert.deepEqual([f.state().pending, f.state().title, f.navigations.length], [false, undefined, 1]);
  // 받지 못하면(끝난 링크·끊김) 지금 화면 그대로
  answer = deferred(); f.flow.open(link(NEXT)); answer.reject(new Error('끊김')); await tick();
  assert.deepEqual([f.state().pending, f.state().naming, f.state().title], [true, undefined, undefined]);
});

test('계정을 바꾸면 앞 계정에서 본 채널 이름이 남지 않음', async () => {
  const f = fixture();
  let title = '비공개 채널';
  f.room.inviteTitle = async () => title;
  f.login(6); f.flow.open(link(FIRST)); await tick(); await tick();
  assert.equal(f.state().title, '비공개 채널');
  await f.flow.switchAccount(6);
  title = ''; f.login(7);
  await f.flow.enter(7, () => {}); await tick();
  assert.deepEqual([f.state().pending, f.state().title, f.state().naming], [true, undefined, undefined]);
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

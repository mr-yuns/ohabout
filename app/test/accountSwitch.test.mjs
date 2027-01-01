// QA PA7-05·PA7-07: 계정 바꾸기는 새 계정이 정말 이어질 때만 지금 계정을 세워 둬요.
import test from 'node:test';
import { cantReturn } from '../src/lib/notices.js';
import { cardName, ownName } from '../src/lib/profileEdit.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runAccountSwitch } from '../electron/accountSwitch.mjs';
import { lateLogin, waitAtMost } from '../electron/savedAccounts.mjs';
import { createReopen } from '../electron/reopen.mjs';

function mac({ check, unlock, parkFails = false, openFails = false, me = 'b' } = {}) {
  const m = { me, epoch: 1, list: ['a', 'b'], log: [], keys: { privateKey: new Uint8Array(4).fill(7), signKey: new Uint8Array(4).fill(7) } };
  m.run = () => runAccountSwitch({
    unlock,
    check: async () => { m.log.push('check'); return check(m); },
    mark: () => m.epoch,
    changed: () => Object.assign(new Error('바뀜'), { code: 'changed' }),
    signedIn: () => m.me,
    park: async () => { if (parkFails) throw new Error('세워 둘 수 없음'); m.log.push('park'); m.me = null; m.epoch += 1; },
    open: async (r) => { m.log.push('open'); if (openFails) throw new Error('열지 못함'); m.me = r.user; },
    close: async () => { m.log.push('close'); m.me = null; },
    drop: (r) => { m.log.push('drop'); m.why = r.status; m.list = m.list.filter((x) => x !== 'a'); },
  });
  return m;
}

test('서버에 닿지 못하면 지금 계정도 목록도 그대로예요', async () => {
  const m = mac({ check: () => ({ status: 'offline' }) });
  assert.deepEqual(await m.run(), { status: 'offline', stayed: true });
  assert.deepEqual([m.me, m.list, m.log], ['b', ['a', 'b'], ['check']]);
});

test('이 Mac 이 아직 풀지 못한 계정이면 서버에 묻지 않고 돌려보내요(열쇠 파일도 목록도 그대로)', async () => {
  const m = mac({ unlock: async () => false, check: () => ({ status: 'expired' }) });
  assert.deepEqual(await m.run(), { status: 'sealed', stayed: true });
  assert.deepEqual([m.me, m.list, m.log], ['b', ['a', 'b'], []]);
  assert.equal((await mac({ me: null, unlock: async () => false }).run()).stayed, false);
  // 다시 물어 풀리면 그대로 이어서 바꿔요
  const n = mac({ unlock: async () => true, check: (x) => ({ status: 'ok', user: 'a', keys: x.keys }) });
  assert.equal((await n.run()).status, 'ok');
});

test('로그인이 끝난 계정이면 그 계정만 목록에서 빠지고 지금 계정은 그대로이며 까닭을 돌려줘요', async () => {
  const m = mac({ check: () => ({ status: 'expired', reason: 'password_changed' }) });
  assert.deepEqual(await m.run(), { status: 'expired', reason: 'password_changed', stayed: true });
  assert.deepEqual([m.me, m.list, m.log], ['b', ['b'], ['check', 'drop']]);
  // 로그인 화면에서 고른 것이면 머물 계정이 없어요.
  assert.equal((await mac({ me: null, check: () => ({ status: 'locked' }) }).run()).stayed, false);
});

test('이 Mac 에 열쇠만 없는 것은 끝난 것이 아니에요: 목록에 두고 비밀번호를 받아요', async () => {
  const m = mac({ check: () => ({ status: 'locked', noKeys: true }) });
  assert.deepEqual(await m.run(), { status: 'locked', noKeys: true, stayed: true });
  assert.deepEqual([m.list, m.log], [['a', 'b'], ['check']]);
  const n = mac({ check: () => ({ status: 'locked' }) }); // 열쇠가 서버와 다름
  await n.run();
  assert.deepEqual([n.list, n.why], [['b'], 'locked']);
});

test('이어지면 확인 → 세워 두기 → 열기 차례예요', async () => {
  const m = mac({ check: (x) => ({ status: 'ok', user: 'a', keys: x.keys }) });
  assert.deepEqual(await m.run(), { status: 'ok', user: 'a' });
  assert.deepEqual([m.me, m.log], ['a', ['check', 'park', 'open']]);
});

test('확인하는 사이 로그인이 바뀌면 그만두고 꺼낸 것을 지워요', async () => {
  const m = mac({ check: (x) => { x.epoch += 1; return { status: 'ok', user: 'a', keys: x.keys }; } });
  await assert.rejects(m.run(), { code: 'changed' });
  assert.deepEqual([m.me, m.log], ['b', ['check']]);
  assert.ok(m.keys.privateKey.every((x) => x === 0) && m.keys.signKey.every((x) => x === 0));
});

test('지금 계정을 세워 둘 수 없으면 바꾸지 않고, 여는 중에 실패하면 두 계정을 모두 목록에 남겨요', async () => {
  const a = mac({ parkFails: true, check: (x) => ({ status: 'ok', user: 'a', keys: x.keys }) });
  await assert.rejects(a.run(), /세워 둘 수 없음/);
  assert.deepEqual([a.me, a.log], ['b', ['check']]);
  assert.ok(a.keys.privateKey.every((x) => x === 0));
  const b = mac({ openFails: true, check: (x) => ({ status: 'ok', user: 'a', keys: x.keys }) });
  assert.deepEqual(await b.run(), { status: 'failed', message: '열지 못함' });
  assert.deepEqual([b.list, b.log], [['a', 'b'], ['check', 'park', 'open', 'close']]);
});

/** App.jsx 의 계정 바꾸기를 그대로 떼어 돌려 봐요: 메인에 맡긴 것과 설정 맞추기·보내기를 멈추고 푼 차례 */
async function switching(answer, { user = { id: 1 }, id = 'a', go = true } = {}) {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const code = app.slice(app.indexOf('  async function switchAccount(id'), app.indexOf('  switchAccountRef.current = switchAccount;'));
  const log = []; const say = (name) => () => { log.push(name); };
  const env = {
    user, switchingAccount: false, switchAsking: { current: false }, switchingRef: { current: false }, connectedRef: { current: true }, switchAccountRef: {}, sealedLogin: false, config: {}, tNow: (k) => k, cantReturn, goneNotice: (k) => k, cardName, ownName,
    window: { room: { switchAccountAsk: async () => { log.push('묻기'); return go; }, accounts: async () => [], switchAccount: async () => { log.push('메인'); if (answer instanceof Error) throw answer; return answer; } } },
    shared: { hold: say('멈춤'), release: say('이음') }, sendLine: { hold: say('글멈춤'), release: say('글이음') }, resetSession: say('비움'), resumeLogin: say('지난 로그인'), setUser: say('새 계정'),
    ...Object.fromEntries(['notify', 'setSwitchingAccount', 'setSealedLogin', 'setAuthNotice', 'settleHeldDrafts', 'setAddFrom', 'setConfig'].map((k) => [k, () => {}])),
  };
  await new Function(...Object.keys(env), `${code}\nreturn switchAccount;`)(...Object.values(env))(id);
  return log.join(' ');
}

test('계정을 바꾸는 동안에는 설정을 올리지 않고(앞 계정의 것이 새 계정에 담기지 않게), 바꾸지 못하면 이어서 맞춰요', async () => {
  assert.equal(await switching({ status: 'ok', user: { id: 2 } }), '묻기 멈춤 글멈춤 메인 비움 새 계정', '비우면서(restart·sendLine.clear) 풀려요');
  assert.equal(await switching({ status: 'none' }, { id: null }), '묻기 멈춤 글멈춤 메인 비움', '다른 계정 추가');
  assert.equal(await switching({ status: 'failed', message: 'x' }), '묻기 멈춤 글멈춤 메인 비움', '여는 중에 실패하면 앞 계정은 세워 둔 것');
  for (const r of [{ status: 'cancelled' }, undefined, { status: 'offline', stayed: true }, { status: 'expired', stayed: true }, { status: 'sealed', stayed: true }, new Error('세워 둘 수 없음')]) assert.equal(await switching(r), '묻기 멈춤 글멈춤 메인 글이음 이음', JSON.stringify(r));
  assert.equal(await switching({}, { go: false }), '묻기', '일하는 중이라 묻는 동안에는 멈추지 않아요');
  assert.equal(await switching({ status: 'offline', resume: true }, { user: null }), '묻기 멈춤 글멈춤 메인 글이음 이음 지난 로그인', '로그인 화면에서 골라도 멈춘 채 남지 않아요');
  assert.equal(await switching({ status: 'ok', user: { id: 2 } }, { user: null }), '묻기 멈춤 글멈춤 메인 글이음 이음 새 계정');
  assert.equal(await switching({ status: 'sealed' }, { user: null }), '묻기 멈춤 글멈춤 메인 글이음 이음');
});

test('화면은 머문 때(stayed) 비우지 않고 알림 줄만, 끝난 계정이면 다시 로그인하는 길을 함께 줘요', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const fn = app.slice(app.indexOf('async function switchAccount(id'), app.indexOf('async function logout()'));
  const stay = fn.indexOf('if (r.stayed || r.resume) {');
  assert.ok(stay > 0 && stay < fn.indexOf('if (user) resetSession(true)'), '화면을 비우기 전에 갈라져요');
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const sw = main.slice(main.indexOf("handle('account:switch', "), main.indexOf("handle('account:remove'"));
  assert.match(sw, /const side = new Connection\(\);/);
});

test("'다시 로그인'이 붙어 있던 줄은 바로 이메일을 채운 비밀번호 칸으로, 표시가 없던 줄은 화면을 두고 알림으로. 바꿔도 되는지는 한 번만 물어요", async () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const code = app.slice(app.indexOf('async function switchAccount(id'), app.indexOf('  switchAccountRef.current = switchAccount;'));
  const press = async (id, opts, status = 'expired', { reason, answer, ...own } = {}) => {
    const m = { asked: [], asks: [], notes: [], cfg: {}, reset: 0, add: undefined };
    const room = { switchAccountAsk: async (x) => { m.asks.push(x); return true; }, accounts: async () => [{ id: 'b', current: true }],
      switchAccount: async (x, o) => { m.asked.push([x, o.relogin || null]); return answer || (x ? { status, ...(reason ? { reason } : {}), stayed: true, name: '이동료', email: 'a@x.test', serverUrl: 'https://a.example' } : { status: 'none', email: o.relogin.email, serverUrl: o.relogin.serverUrl }); } };
    const ref = { current: null };
    const env = { window: { room }, user: { id: 2 }, switchingAccount: false, sealedLogin: false, config: {}, switchAsking: { current: false }, switchingRef: { current: false }, connectedRef: { current: true }, shared: { hold() {}, release() {} }, sendLine: { hold() {}, release() {} }, switchAccountRef: ref, notify: (text, _a, _b, action) => m.notes.push([text, action]), tNow: (k) => k, cantReturn, expiredNotice: (k) => `까닭 ${k}`, goneNotice: (k, n) => `${n} 까닭 ${k}`, setSwitchingAccount() {},
      resetSession: () => { m.reset += 1; }, settleHeldDrafts() {}, setSealedLogin: (x) => { m.sealed = x; }, setAuthNotice: (x) => { m.notice = x; }, setUser() {}, resumeLogin() {}, setAddFrom: (x) => { m.add = x; }, setConfig: (f) => { m.cfg = f(m.cfg); }, ...own };
    ref.current = new Function(...Object.keys(env), `${code}; return switchAccount;`)(...Object.values(env));
    m.email = await ref.current(id, opts);
    return m;
  };
  const relogin = { email: 'a@x.test', serverUrl: 'https://a.example' };
  const there = (m) => assert.deepEqual([m.asked, m.cfg, m.reset, m.add], [[['a', null], [null, relogin]], { serverUrl: 'https://a.example', lastEmail: 'a@x.test' }, 1, { id: 'b', add: false }], '비밀번호 칸으로 가고, 취소하면 쓰던 계정으로');
  const marked = await press('a', { ended: true });
  there(marked);
  assert.deepEqual([marked.asks, marked.notes], [['a'], []]);
  const plain = await press('a');
  assert.deepEqual([plain.asked.length, plain.reset, plain.notes[0][0], plain.notes[0][1].label], [1, 0, 'nav.app.acctExpired', 'nav.app.acctRelogin']);
  await plain.notes[0][1].run();
  there(plain);
  const away = await press('a', { ended: true }, 'offline');
  assert.deepEqual([away.asked.length, away.reset, away.notes[0][0]], [1, 0, 'nav.app.acctStayed'], '서버에 닿지 못하면 쓰던 계정 그대로');
  for (const reason of ['account_deleted', 'disabled']) {
    const gone = await press('a', { ended: true }, 'expired', { reason });
    assert.deepEqual([gone.asked.length, gone.reset, gone.notes], [1, 0, [[`이동료 까닭 ${reason}`, null]]], '다시 들어갈 수 없는 계정이면 쓰던 계정에 두고 어느 계정인지와 까닭만');
    const out = await press('a', {}, '', { user: null, answer: { status: 'expired', reason, name: '이동료', email: '', serverUrl: 'https://a.example' } });
    assert.deepEqual([out.notice, out.cfg, out.email], [`이동료 까닭 ${reason}`, { serverUrl: 'https://a.example', lastEmail: '' }, ''], '로그인 화면에서도 그 이메일을 채우지 않고, 화면의 서버는 메인이 옮겨 간 서버와 같아요');
  }
  const none = { status: 'none', email: 'a@x.test', serverUrl: 'https://a.example' };
  const shut = await press('a', {}, '', { user: null, sealedLogin: true, answer: { ...none, kept: true } });
  assert.deepEqual([shut.sealed, shut.notice, shut.email], [true, undefined, 'a@x.test'], '키체인을 거절한 화면의 까닭과 [앱 다시 열기]는 그대로');
  const moved = await press('a', {}, '', { user: null, sealedLogin: true, answer: none });
  assert.deepEqual([moved.sealed, moved.notice, moved.email], [false, '', 'a@x.test'], '다른 서버로 옮겨 풀 로그인이 자리에 없으면 다시 열어도 이어지지 않으니 보이지 않아요');
  const open = await press('a', {}, '', { user: null, answer: none });
  assert.deepEqual([open.sealed, open.notice, open.email], [false, '', 'a@x.test']);
  assert.match(app, /onSwitch=\{\(id, ended\) => \{ setAccountsOpen\(false\); switchAccount\(id, \{ ended \}\); \}\}/);
  assert.match(readFileSync(new URL('../src/components/Auth.jsx', import.meta.url), 'utf8'), /onSwitch\(a\.id, a\.ended\)/);
});

test('풀지 못한 로그인: 켤 때도 바꿀 때도 끝난 것으로 치지 않고, 앱을 다시 열어 키체인을 다시 물을 수 있어요', () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const main = read('electron/main.mjs');
  const restore = main.slice(main.indexOf("handle('auth:restore'"), main.indexOf('const authApi'));
  const shut = restore.indexOf('keepShut(');
  assert.ok(shut > 0 && shut < restore.indexOf('keyStore.clear()'), '열쇠 파일을 지우기 전에 갈라져요');
  assert.match(restore, /return \{ status: 'sealed' \};/);
  const sw = main.slice(main.indexOf("handle('account:switch', "), main.indexOf("handle('account:remove'"));
  assert.match(sw, /unlock: async \(\) => \{[^}]*await openLogins\(\)/);
  assert.match(main, /const work = store\.openSecrets\(\)[^\n]*\n\s*await waitAtMost\(work, KEYCHAIN_WAIT_MS, /, '답이 없으면 오래 붙잡지 않아요');
  assert.match(main, /handle\('app:reopen', \(\) => \{ reopen\.want\(\); quitAgain\(\); \}\);/);
  assert.match(main, /app\.on\('will-quit', [^\n]*reopen\.relaunch\(\);/);
  const app = read('src/App.jsx');
  assert.match(app, /if \(!\['ok', 'sealed'\]\.includes\(r\.status\)\) \{ clearSessionKeys/, '로그인이 끝난 것이 아니라 쓰던 글을 지우지 않아요');
  assert.match(app, /if \(r\.status === 'sealed'\) return fail\(tNow\('nav\.app\.acctSealed'\), \{ label: tNow\('nav\.app\.reopen'\), run: \(\) => window\.room\.reopenApp\(\) \}\);/);
  assert.match(app, /onReopen=\{sealedLogin \? /);
});

test('계정을 바꾸는 틈에 꺼져도 로그인이 끝나지 않아요: 켤 때 토큰의 주인에 맞는 열쇠 파일로, 덮기 전에는 앞 계정의 파일로', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const restore = main.slice(main.indexOf("handle('auth:restore'"), main.indexOf('const authApi'));
  assert.match(restore, /const keyFile = await keysAtStart\(\{ token, [^\n]*\n\s*const r = await restoreSaved\(\{ keyStore: keyFile, serverUrl: keyBase,/);
  assert.match(restore, /if \(keyFile !== keyStore\) \{[^\n]*\n\s*await keepKeys\([^\n]*\n\s*await keyStore\.save\(r\.keys\);/, '앞 계정의 열쇠를 그 계정의 파일에 둔 뒤 맞춰요');
  const start = main.slice(main.indexOf('async function startSession('), main.indexOf('let aiAvailabilityProbe;'));
  assert.match(start, /if \(remember\) await keepKeys\(/);
  assert.ok(start.indexOf('await keepKeys(') < start.indexOf('keyStore.save('), '새 열쇠가 덮기 전에');
  const sw = main.slice(main.indexOf("handle('account:switch', "), main.indexOf("handle('account:remove'"));
  assert.match(sw, /const file = orchestrator\.me \? accountKeys\(target\.id\) : await keysOf\(target, /);
  assert.match(sw, /keyStore: \{ load: \(o\) => file\.load\(o\), clear\(\) \{\} \}/, '확인하는 것만으로는 지우지 않아요');
  assert.match(sw, /return r\.noKeys \? keylessLogin\(r, api\) : r;/);
});

test('[앱 다시 열기]: 끄기를 마치면 한 번만 다시 켜고, 끄기를 그만두면 다음에 그냥 끌 때는 켜지 않아요', () => {
  let count = 0;
  const reopen = createReopen({ relaunch: () => { count += 1; } });
  assert.equal(reopen.relaunch(), false, '그냥 끄기');
  reopen.want();
  reopen.cancel();
  assert.equal(reopen.relaunch(), false);
  reopen.want();
  assert.deepEqual([reopen.relaunch(), reopen.relaunch(), count], [true, false, 1], '마감 시간과 will-quit 이 겹쳐도 하나만');
});

test('키체인 물음에 답이 없으면 기다리기를 그만두고, 늦게 온 허용은 한 번만 알려요', async () => {
  let go;
  let late = 0;
  assert.equal(await waitAtMost(new Promise((ok) => { go = ok; }), 5, () => { late += 1; }), false);
  assert.equal(late, 0);
  go();
  await new Promise((ok) => setTimeout(ok, 0));
  assert.equal(late, 1);
  assert.equal(await waitAtMost(Promise.resolve(), 1000, () => { late += 1; }), true);
  assert.equal(late, 1, '제때 온 답은 늦은 것이 아님');
});

test('늦게 풀린 지난 로그인은 로그인한 사람이 없을 때만 이어 가고, 로그인하는 중에는 끼어들지 않아요', async () => {
  const tick = () => new Promise((ok) => setTimeout(ok, 2));
  const m = { me: null, token: 'tok-A', resumed: 0 };
  const late = lateLogin({ waiting: () => !m.me && !!m.token, resume: () => { m.resumed += 1; } });
  late.opened();
  late.opened();
  await tick();
  assert.equal(m.resumed, 1, '두 번 골랐어도 한 번만');
  // 그사이 다른 계정으로 로그인했음
  m.me = 'c';
  late.opened();
  await tick();
  assert.equal(m.resumed, 1);
  m.me = null;
  // 비밀번호로 로그인하는 중에 허용: 로그인되면 그대로 두고, 실패하면 그때 이어 가요
  let done;
  let running = late.during(() => new Promise((ok) => { done = ok; }));
  late.opened();
  await tick();
  assert.equal(m.resumed, 1);
  m.me = 'c';
  done();
  await running;
  assert.equal(m.resumed, 1);
  m.me = null;
  let fail;
  running = late.during(() => new Promise((_ok, no) => { fail = no; }));
  late.opened();
  await tick();
  fail(new Error('비밀번호가 달라요'));
  await assert.rejects(running);
  assert.equal(m.resumed, 2);
  // 화면이 답(resume)을 받아 이어 가는 것이면 한 번 더 부르지 않아요
  assert.deepEqual(await late.during(async () => { late.opened(); return { status: 'offline', resume: true }; }), { status: 'offline', resume: true });
  await tick();
  assert.equal(m.resumed, 2);
});

test('도는 로그인 요청이 끝날 때까지 계정 빼기가 기다려요(겹친 요청이 모두 끝나야 하고, 실패로 끝나도)', async () => {
  const late = lateLogin({ waiting: () => false, resume() {} });
  await late.idle();
  const log = [];
  let ok;
  let no;
  const one = late.during(() => new Promise((done) => { ok = done; }));
  const two = late.during(() => new Promise((_done, fail) => { no = fail; }));
  const removes = [late.idle().then(() => log.push('빼기 1')), late.idle().then(() => log.push('빼기 2'))];
  ok();
  await one;
  await new Promise((done) => setTimeout(done, 0));
  assert.deepEqual(log, []);
  no(new Error('비밀번호가 달라요'));
  await assert.rejects(two);
  await Promise.all(removes);
  assert.deepEqual(log, ['빼기 1', '빼기 2']);
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const main = read('electron/main.mjs');
  // 로그인을 여는 요청(startSession 을 부르는 길)은 모두 이 문을 지나요
  const calls = main.match(/const SIGN_IN_CALLS = new Set\(\[([^\]]*)\]\)/)[1];
  for (const name of ['auth:restore', 'auth:login', 'auth:resetFinish', 'auth:recoveryFinish', 'auth:deviceRecoveryFinish', 'account:switch', 'identity:finish']) assert.ok(calls.includes(`'${name}'`), name);
  assert.match(main, /\.ok\) return false;\n\s*await lateSignIn\.idle\(\);[^\n]*\n\s*const target = /, '기다린 뒤의 목록에서 찾아요');
  const auth = read('src/components/Auth.jsx');
  assert.match(auth, /<SavedAccounts [^>]*locked=\{busy\} \/>/);
  assert.equal(auth.split('disabled={locked}').length - 1 >= 2, true, '고르기와 × 를 함께 잠가요');
});

test('로그인 화면에는 거기서 부른 알림만 보여요: 로그아웃한 앞사람의 늦은 실패는 보이지도 읽히지도 않아요', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /const notify = useCallback\(\(text, roomId = null, tone = 'info', action = null, out = false\) => \{/, '표시가 없으면 로그인 화면에 보이지 않아요');
  assert.doesNotMatch(app, /out: !userRef\.current/);
  const fn = app.slice(app.indexOf('async function switchAccount(id'), app.indexOf('async function logout()') > 0 ? app.indexOf('async function logout()') : app.indexOf('async function logout('));
  assert.match(fn, /const fail = \(text, action = null\) => notify\(text, null, 'error', action, !user\);/, '누른 때 로그인 화면이었는지로 정해요');
  assert.equal(fn.split("'error'").length, 2, '실패는 모두 fail 로');
  const area = app.slice(app.indexOf('const toastArea = '), app.indexOf("if (boot === 'loading')"));
  assert.equal(area.split('toast && (user || toast.out)').length, 3, '줄과 화면 읽기 영역이 같은 조건');
});

test('거절된 로그인 화면: 뺀 계정의 지난 로그인도 지우고, 다시 눌러 또 거절되면 알림으로 보여요', () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const main = read('electron/main.mjs');
  const remove = main.slice(main.indexOf("handle('account:remove'"), main.indexOf("handle('auth:logout'"));
  assert.match(remove, /const login = await forgetLoginOf\(target\);[^\n]*\n[^\n]*\n\s*forgetAccount\(target\);\n\s*for \(const a of ending\) await logoutParked\(a\);/);
  const forget = main.slice(main.indexOf('async function forgetLoginOf('), main.indexOf('const KEYCHAIN_WAIT_MS'));
  assert.match(forget, /if \(!token \|\| orchestrator\.me \|\| store\.raw\('token'\) !== token\) return '';/, '보는 사이 로그인했으면 그 로그인을 지우지 않아요');
  assert.match(forget, /store\.set\('token', ''\);[^\n]*\n\s*if \(keys\) keyStore\.clear\(\);/, '토큰을 먼저 지우고, 열쇠 파일은 이 계정 것일 때만');
  assert.match(main, /drop: async \(r\) => \{\n\s*await forgetLoginOf\(target\);\n\s*endAccount\(target\.id, r\.reason\);/);
  assert.match(main, /if \(!orchestrator\.me && store\.get\('token'\)\) r\.resume = true;/);
  const app = read('src/App.jsx');
  assert.match(app, /if \(sealedLogin\) fail\(tNow\('nav\.app\.acctSealed'\)\); else setAuthNotice\(tNow\('nav\.app\.sealedLogin'\)\);/);
  assert.match(app, /if \(!user\) \{\n    return \(<>\n      <Auth [\s\S]*?\n      \{toastArea\(\)\}\n    <\/>\);/, '로그인 화면에서도 알림이 보여요');
  assert.match(app, /window\.room\.onLoginOpened\?\.\(\(\) => \{ if \(!userRef\.current\) void resumeLogin\(\); \}\)/);
});

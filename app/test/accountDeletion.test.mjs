// Mac 계정 삭제(electron/accountDeletion.mjs): 요청 기록·재확인 로직(바깥 동작은 가짜), 실제 방 서버와의 한 바퀴, 화면 글 규칙.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRoomServer } from '../../server/src/server.js';
import * as e2ee from '../electron/e2ee.mjs';
import * as account from '../electron/account.mjs';
import { Connection } from '../electron/connection.mjs';
import { readKoSource } from './koSource.mjs';
import { DeletionRecord, createAccountDeletion, accountKey, shouldCheckOnStart, deferUnauthorized, DELETION_PATH } from '../electron/accountDeletion.mjs';
import { isAccountDeletionSend } from '../electron/ipcGuard.mjs';
import { expiredNotice } from '../src/lib/notices.js';
import { handoffText } from '../src/lib/accountDeletion.js';

const N = { N: e2ee.KDF_MIN_N, minN: e2ee.KDF_MIN_N };
const mask = (buf) => Buffer.from(buf).map((b, i) => b ^ (0x5a + (i % 7)));
const fakeSafeStorage = () => ({ isEncryptionAvailable: () => true, encryptString: (text) => mask(Buffer.from(text, 'utf8')), decryptString: (buf) => mask(buf).toString('utf8') });
const newRecord = () => new DeletionRecord({ dir: join(mkdtempSync(join(tmpdir(), 'ohabout-deletion-')), 'account-deletion'), safeStorage: fakeSafeStorage() });
const first = async (record) => (await record.list())[0] || null; // 계정이 하나뿐인 시험에서 남은 기록
const REQUEST_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

// 바깥 동작을 가짜로 둔 삭제 처리기. posts: 서버로 간 POST 본문, answers: POST 에 줄 답(차례대로, Error 면 던짐)
function fakeSetup({ answers = [], session = { user: { id: 7, email: 'a@example.invalid' }, token: 'tok', serverUrl: 'http://x', base: 'ohabout-server:s', epoch: 'e1' } } = {}) {
  const record = newRecord();
  const calls = { posts: [], ended: [], proofs: [], signed: [] };
  const state = { session };
  const deletion = createAccountDeletion({
    record,
    session: () => state.session,
    connect: () => ({
      async api(method, path, body) {
        if (path === '/api/health') return { serverId: 'srv-1' };
        assert.equal(path, DELETION_PATH);
        calls.posts.push(body);
        const next = answers.shift();
        if (next instanceof Error) throw next;
        return typeof next === 'function' ? next(body) : next;
      },
    }),
    proof: async (_api, input) => { calls.proofs.push(input); return 'login-value'; },
    sign: (text) => { calls.signed.push(text); return 'sig'; },
    endLocal: async (rec, result) => { calls.ended.push({ rec, result }); },
  });
  return { record, calls, deletion, state };
}
const removed = (body) => ({ requestId: body.requestId, state: 'server_removed' });
const apiError = (status, code, message = '실패') => Object.assign(new Error(message), { status, code });

test('삭제 성공: 서명 글에 서버 번호·계정·요청 번호가 들어가고, 요청 기록을 먼저 남긴 뒤 보내며, 끝나면 기록을 지우고 이 Mac 을 정리한다', async () => {
  const { record, calls, deletion } = fakeSetup({ answers: [removed] });
  const out = await deletion.delete('pw');
  assert.equal(out.state, 'server_removed');
  assert.deepEqual(calls.proofs, [{ email: 'a@example.invalid', currentPassword: 'pw' }]);
  const [post] = calls.posts;
  assert.match(post.requestId, REQUEST_ID);
  assert.deepEqual(Object.keys(post).sort(), ['currentLoginKey', 'deletionSig', 'requestId']);
  assert.equal(calls.signed[0], e2ee.authorDeletionText('srv-1', 7, post.requestId));
  assert.equal(calls.ended.length, 1);
  assert.equal(calls.ended[0].rec.userId, 7);
  assert.equal(await first(record), null);
  assert.equal(deletion.pending(), false);
});

test('요청 기록은 서버에 보내기 전에 남고, 계정마다 파일 하나(0600)로 둔다', async () => {
  const { record, deletion } = fakeSetup({ answers: [(body) => { throw Object.assign(new Error('끊김'), { requestId: body.requestId }); }] });
  await assert.rejects(deletion.delete('pw'), /끊김/);
  const saved = await first(record);
  assert.match(saved.requestId, REQUEST_ID);
  assert.equal(saved.token, 'tok');
  assert.equal(statSync(record.fileOf(accountKey(saved))).mode & 0o777, 0o600);
  assert.equal(deletion.pending(), true);
});

test('서버가 거절하면(비밀번호 틀림 등) 기록을 지우고 처음으로 돌아간다. 이 Mac 은 그대로다', async () => {
  const { record, calls, deletion } = fakeSetup({ answers: [apiError(400, 'bad_password', '지금 비밀번호가 맞지 않아요.')] });
  await assert.rejects(deletion.delete('pw'), { code: 'bad_password', message: '지금 비밀번호가 맞지 않아요.' });
  assert.equal(await first(record), null);
  assert.equal(deletion.pending(), false);
  assert.equal(calls.ended.length, 0);
});

test('관리자 권한을 넘겨야 하면 서버의 거절 이유(handoffs)가 그대로 전해지고 화면 글로 바뀐다', async () => {
  const handoffs = [{ kind: 'server' }, { kind: 'organization', domain: 'example.com' }, { kind: 'workspace', spaceId: 3, name: '디자인' }];
  const { deletion } = fakeSetup({ answers: [Object.assign(apiError(409, 'account_deletion_handoff'), { detail: { handoffs } })] });
  const error = await deletion.delete('pw').catch((e) => e);
  assert.equal(error.code, 'account_deletion_handoff');
  assert.deepEqual(error.detail.handoffs, handoffs);
  assert.deepEqual(handoffs.map(handoffText), ['앱 관리자', 'example.com 회사 대표 관리자', '디자인 워크스페이스 관리자']);
});

test('응답이 끊기면 같은 요청 번호로 결과만 다시 묻고(비밀번호 없이), 접수 안 됐으면 기록을 지운다', async () => {
  const { record, calls, deletion } = fakeSetup({ answers: [new Error('응답 끊김'), (body) => ({ requestId: body.requestId, state: 'not_received' })] });
  await assert.rejects(deletion.delete('pw'), /응답 끊김/);
  const sent = calls.posts[0];
  await assert.rejects(deletion.delete('pw'), { code: 'deletion_pending' });
  assert.equal(calls.posts.length, 1);
  const checked = await deletion.check();
  assert.equal(checked.state, 'not_received');
  assert.deepEqual(calls.posts[1], { requestId: sent.requestId });
  assert.equal(await first(record), null);
  assert.equal(deletion.pending(), false);
  assert.equal(calls.ended.length, 0);
});

test('끊긴 뒤 결과 확인에서 서버가 지웠으면 이 Mac 을 정리하고 기록을 지운다. 처리 중이면 기록을 남긴다', async () => {
  const lost = fakeSetup({ answers: [new Error('끊김'), removed] });
  await assert.rejects(lost.deletion.delete('pw'), /끊김/);
  assert.equal((await lost.deletion.check()).state, 'server_removed');
  assert.equal(lost.calls.ended.length, 1);
  assert.equal(await first(lost.record), null);

  const slow = fakeSetup({ answers: [(body) => ({ requestId: body.requestId, state: 'processing' })] });
  assert.equal((await slow.deletion.delete('pw')).state, 'processing');
  assert.equal(slow.calls.ended.length, 1);
  assert.ok(await first(slow.record));
  assert.equal(slow.deletion.pending(), true);
});

test('기록이 없으면 확인할 것이 없다. 다른 요청 번호의 답이나 모르는 상태는 받아들이지 않는다', async () => {
  const none = fakeSetup();
  assert.equal(await none.deletion.check(), null);
  const other = fakeSetup({ answers: [() => ({ requestId: 'someone-else', state: 'server_removed' })] });
  await assert.rejects(other.deletion.delete('pw'), { code: 'deletion_unconfirmed' });
  assert.equal(other.calls.ended.length, 0);
  assert.ok(await first(other.record), '결과를 모르면 기록을 남겨 다시 확인하게 합니다');
});

test('확인이 401 이면 기록만 지우고 이 Mac 자료는 남긴다(계정이 살아 있을 수 있음). 저장된 로그인이 그 요청의 로그인이면 로그인만 끝낸다', async () => {
  const record = newRecord();
  const calls = { ended: [], expired: [] };
  const make = (storedToken) => createAccountDeletion({
    record, session: () => null, connect: () => ({ api: async () => { throw apiError(401, 'unauthorized'); } }), proof: async () => 'k', sign: () => 's',
    endLocal: async (rec) => { calls.ended.push(rec.userId); },
    expired: async (rec) => { if (storedToken === rec.token) calls.expired.push(rec.userId); },
  });
  const rec = { requestId: 'r', serverUrl: 'http://x', base: 'b', token: 'sent-token', userId: 7 };
  await record.set(rec);
  const same = make('sent-token');
  assert.equal(await same.check(), null);
  assert.deepEqual(calls, { ended: [], expired: [7] });
  assert.equal(await first(record), null);
  assert.equal(same.pending(), false);
});

test('삭제 응답이 끊김 → 로그아웃 → 같은 계정으로 다시 로그인 → 옛 토큰으로 확인(401): 살아 있는 계정의 자료는 지우지 않고 새 로그인도 끝내지 않는다', async () => {
  const { record, calls, deletion } = fakeSetup({ answers: [new Error('응답 끊김'), apiError(401, 'unauthorized')] });
  await assert.rejects(deletion.delete('pw'), /응답 끊김/);
  assert.ok(await first(record));
  // 다시 로그인한 뒤에는 저장된 토큰이 달라서 expired 가 아무것도 하지 않아야 합니다(main 의 expired 와 같은 비교).
  const stored = 'new-login-token';
  const sent = await first(record);
  assert.notEqual(stored, sent.token);
  assert.equal(await deletion.check(), null);
  assert.equal(calls.ended.length, 0, 'AI 기록·예약·대화 기록 등 이 Mac 자료를 지우지 않음');
  assert.equal(await first(record), null);
  assert.equal(deletion.pending(), false);
});

test('이 Mac 정리에 실패하면(deletion_cleanup) 요청 기록을 남겨 다시 확인할 때 이어서 정리한다', async () => {
  const { record, calls, deletion } = fakeSetup({ answers: [removed, removed] });
  let fail = true;
  const retry = createAccountDeletion({
    record, session: () => null, connect: () => ({ api: async (_m, _p, body) => removed(body) }), proof: async () => 'k', sign: () => 's',
    endLocal: async (rec) => { calls.ended.push(rec); if (fail) throw Object.assign(new Error('마저 지워야 해요'), { code: 'deletion_cleanup' }); },
  });
  await record.set({ requestId: 'r', serverUrl: 'http://x', base: 'b', token: 't', userId: 3 });
  await assert.rejects(retry.check(), { code: 'deletion_cleanup' });
  assert.ok(await first(record), '정리가 끝나기 전에는 기록을 지우지 않습니다');
  fail = false;
  await retry.load();
  assert.equal(retry.pending(accountKey({ base: 'b', userId: 3 })), true);
  assert.equal(calls.ended.length, 1);
  assert.equal((await retry.check(accountKey({ base: 'b', userId: 3 }))).state, 'server_removed');
  assert.equal(calls.ended.length, 2, '다시 확인하면 정리를 이어서 합니다');
  assert.equal(await first(record), null);
  assert.ok(deletion);
});

test('삭제 요청 기록은 계정마다 따로다: 다른 계정의 남은 기록이 이 계정의 삭제를 막지 않고, 확인은 그 계정만 건드린다', async () => {
  const { record, calls, deletion } = fakeSetup({ answers: [removed] });
  await record.set({ requestId: 'old-request', serverUrl: 'http://x', base: 'ohabout-server:s', token: 'other-token', userId: 99 });
  await deletion.load();
  assert.equal(deletion.pending(), false, '지금 계정(7)에는 남은 요청이 없습니다');
  assert.equal(deletion.pending(accountKey({ base: 'ohabout-server:s', userId: 99 })), true);
  assert.equal((await deletion.delete('pw')).state, 'server_removed');
  assert.equal(calls.ended.length, 1);
  assert.equal(calls.ended[0].rec.userId, 7);
  assert.deepEqual((await record.list()).map((r) => r.userId), [99], '99 의 기록은 그대로');
});

test('서버에 보내기 직전에 "삭제 진행 중"을 알리고 답이 오면(성공·실패 모두) 푼다', async () => {
  const order = [];
  const record = newRecord();
  const deletion = createAccountDeletion({
    record, session: () => ({ user: { id: 1, email: 'a@example.invalid' }, token: 't', serverUrl: 'http://x', base: 'b', epoch: 'e' }),
    connect: () => ({ api: async (_m, path, body) => { if (path === '/api/health') return { serverId: 's' }; order.push('post'); throw apiError(400, 'bad_password'); } }),
    proof: async () => 'k', sign: () => 's', endLocal: async () => {},
    sending: () => order.push('sending'), settled: () => order.push('settled'),
  });
  await assert.rejects(deletion.delete('pw'), { code: 'bad_password' });
  assert.deepEqual(order, ['sending', 'post', 'settled']);
});

test('앱을 켤 때: 남은 삭제 기록은 로그인이 없거나 그 요청을 보낸 로그인일 때만 먼저 확인하고, 다른 계정의 저장된 로그인은 평소처럼 되살린다', () => {
  const rec = { token: 'sent-token' };
  assert.equal(shouldCheckOnStart(null, ''), false);
  assert.equal(shouldCheckOnStart(rec, ''), true);
  assert.equal(shouldCheckOnStart(rec, 'sent-token'), true);
  assert.equal(shouldCheckOnStart(rec, 'another-account-token'), false);
});

test('삭제를 보내는 중인 계정의 "계정 삭제됨" 로그인 끝남 알림만 미룬다(다른 이유·다른 계정은 그대로 처리)', () => {
  assert.equal(deferUnauthorized('account_deleted', 'b\n1', 'b\n1'), true);
  assert.equal(deferUnauthorized('account_deleted', null, 'b\n1'), false);
  assert.equal(deferUnauthorized('account_deleted', 'b\n1', 'b\n2'), false);
  assert.equal(deferUnauthorized('expired', 'b\n1', 'b\n1'), false);
});

test('요청을 만드는 사이 계정이 바뀌면 서버에 보내지 않고 기록도 남기지 않는다. 로그인이 풀려 있어도 보내지 않는다', async () => {
  const record = newRecord();
  const posts = [];
  const state = { session: { user: { id: 1, email: 'a@example.invalid' }, token: 't', serverUrl: 'http://x', base: 'b', epoch: 'e1' } };
  const deletion = createAccountDeletion({
    record, session: () => state.session,
    connect: () => ({ api: async (_method, path, body) => { if (path === '/api/health') return { serverId: 's' }; posts.push(body); return {}; } }),
    // 서명을 만든 직후 다른 계정으로 바뀐 것처럼 epoch 를 바꿉니다.
    proof: async () => 'k', sign: () => { state.session = { ...state.session, epoch: 'e2' }; return 'sig'; }, endLocal: async () => {},
  });
  await assert.rejects(deletion.delete('pw'), { code: 'session_changed' });
  assert.equal(posts.length, 0);
  assert.equal(await first(record), null);
  await assert.rejects(fakeSetup({ session: null }).deletion.delete('pw'), { code: 'locked' });
});

test('삭제 요청은 일반 API 통로로 직접 보낼 수 없고(조회만 가능), 보내는 길은 account:delete 하나다', () => {
  assert.equal(isAccountDeletionSend('POST', '/api/me/account-deletion'), true);
  assert.equal(isAccountDeletionSend('post', '/api/me/account-deletion'), true);
  assert.equal(isAccountDeletionSend('GET', '/api/me/account-deletion'), false);
  assert.equal(isAccountDeletionSend('POST', '/api/me'), false);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const pre = readFileSync(new URL('../electron/preload.cjs', import.meta.url), 'utf8');
  assert.match(main, /if \(isAccountDeletionSend\(method, path\)\) throw/);
  assert.match(main, /handle\('account:delete', async \(password\) => .*cleanText\(password, 1000, 'password'\)/);
  assert.match(main, /handle\('account:deletionCheck'/);
  assert.match(main, /handle\('account:deletionPending'/);
  assert.match(pre, /deleteAccount: \(password\) => call\('account:delete', password\),/);
  assert.match(pre, /checkAccountDeletion: \(\) => call\('account:deletionCheck'\),/);
  assert.match(pre, /accountDeletionPending: \(\) => call\('account:deletionPending'\),/);
});

test('화면 글: 삭제 카드·확인 창·로그인 화면 안내에 금지어가 없고, 폰과 같은 문구·단계를 쓴다', () => {
  const ui = readKoSource(new URL('../src/dialogs/AccountDelete.jsx', import.meta.url), 'utf8');
  const notices = [expiredNotice('deletion_removed'), expiredNotice('deletion_processing'), expiredNotice('account_deleted')].join('\n');
  const BANNED = /열쇠|(?<![가-힣])키(?![가-힣])|지문|본인 확인 번호|내 번호|암호문|서명|잠긴 값|풀 수 없|격리|복구 증명|구성원 확인|huddle|Oh! About|Collab Room|채팅방|그룹 채팅/i;
  const text = [...ui.matchAll(/(['"`>])([^'"`<>{}\n]*[가-힣][^'"`<>{}\n]*)/g)].map((m) => m[2]).join('\n') + notices;
  assert.doesNotMatch(text, BANNED);
  for (const phrase of ['계정과 프로필, 내가 쓴 메시지와 첨부가 삭제돼요.', '동료가 쓴 글은 남아요. 백업과 외부 서비스에 있는 사본은 따로 정리돼요.',
    '삭제한 계정을 되돌릴 수 없다는 점을 확인했어요', '먼저 넘겨야 할 권한', '다른 관리자를 정하면 계정을 삭제할 수 있어요.', '계정 영구 삭제',
    '삭제 요청이 접수되지 않았어요. 다시 시도해 주세요.', '삭제됐는지 확인하지 못했어요.']) assert.ok(ui.includes(phrase), phrase);
  assert.equal(expiredNotice('account_deleted'), '계정 삭제 요청으로 로그인이 끝났어요.');
  assert.equal(expiredNotice('deletion_removed'), '계정이 삭제됐어요.');
});

// ---------- 실제 방 서버(임시, 삭제 켬)와 한 바퀴 ----------
async function liveSetup(t) {
  const srv = createRoomServer({ accountDeletionEnabled: true, rateLimit: false, publicEmailDomains: ['example.invalid'] });
  await new Promise((resolve) => srv.server.listen(0, '127.0.0.1', resolve));
  const serverUrl = `http://127.0.0.1:${srv.server.address().port}`;
  t.after(() => srv.close());
  const connect = ({ token } = {}) => { const c = new Connection(); c.configure({ serverUrl, token: token || '' }); return c; };
  const anon = connect();
  const password = 'mac-deletion-fixture';
  const adminMail = 'admin@example.invalid';
  const memberMail = 'mac-deletion@example.invalid';
  await account.signup((m, p, b) => anon.api(m, p, b), { email: adminMail, name: '운영자', title: '', password }, N);
  const admin = await account.login((m, p, b) => anon.api(m, p, b), { email: adminMail, password }, N);
  const adminConn = connect({ token: admin.token });
  const signed = await account.signup((m, p, b) => anon.api(m, p, b), { email: memberMail, name: '삭제 대상', title: '', password }, N);
  await adminConn.api('POST', `/api/admin/users/${signed.user.id}`, { status: 'active', orgAdmin: false });
  const login = await account.login((m, p, b) => anon.api(m, p, b), { email: memberMail, password }, N);
  return { srv, serverUrl, connect, anon, password, memberMail, adminConn, login, admin };
}

function liveDeletion(env, login, { lose = null } = {}) {
  const record = newRecord();
  const ended = [];
  const session = { user: login.user, token: login.token, serverUrl: env.serverUrl, base: 'ohabout-server:test', epoch: 'e1' };
  const deletion = createAccountDeletion({
    record, session: () => session,
    connect: ({ token }) => {
      const c = env.connect({ token });
      if (!lose) return c;
      return { api: async (method, path, body) => { const out = await c.api(method, path, body); if (lose.on && method === 'POST' && body?.currentLoginKey) { lose.on = false; throw new Error('응답 끊김'); } return out; } };
    },
    proof: (api, input) => account.accountDeletionProof(api, input, N),
    sign: (text) => e2ee.sign(login.signKey, text),
    endLocal: async (rec, result) => { ended.push({ rec, result }); },
  });
  return { record, ended, deletion };
}

test('실서버: 틀린 비밀번호는 거절돼 아무것도 지워지지 않고, 맞는 비밀번호로 삭제하면 같은 메일로 다시 로그인할 수 없다', async (t) => {
  const env = await liveSetup(t);
  const { record, ended, deletion } = liveDeletion(env, env.login);
  assert.equal((await env.anon.api('GET', '/api/health')).accountDeletion, true);
  assert.deepEqual((await env.connect({ token: env.login.token }).api('GET', DELETION_PATH)).handoffs, []);
  await assert.rejects(deletion.delete('wrong-mac-fixture'), { code: 'bad_password' });
  assert.equal(await first(record), null);
  assert.equal(ended.length, 0);
  const out = await deletion.delete(env.password);
  assert.equal(out.state, 'server_removed');
  assert.equal(ended.length, 1);
  assert.equal(await first(record), null);
  await assert.rejects(env.connect({ token: env.login.token }).api('GET', '/api/me'), { status: 401 });
  await assert.rejects(account.login((m, p, b) => env.anon.api(m, p, b), { email: env.memberMail, password: env.password }, N));
});

test('실서버: 요청은 서버에 닿았는데 응답이 끊기면 [삭제 결과 확인]으로 같은 요청 번호의 결과(삭제됨)를 받는다', async (t) => {
  const env = await liveSetup(t);
  const { record, ended, deletion } = liveDeletion(env, env.login, { lose: { on: true } });
  await assert.rejects(deletion.delete(env.password), /응답 끊김/);
  assert.equal(deletion.pending(), true);
  assert.ok(await first(record));
  const out = await deletion.check();
  assert.equal(out.state, 'server_removed');
  assert.equal(ended.length, 1);
  assert.equal(await first(record), null);
  await assert.rejects(account.login((m, p, b) => env.anon.api(m, p, b), { email: env.memberMail, password: env.password }, N));
});

test('실서버: 앱 관리자가 하나뿐이면 먼저 넘겨야 할 권한(앱 관리자)을 알려 주고 삭제하지 않는다', async (t) => {
  const env = await liveSetup(t);
  const { record, ended, deletion } = liveDeletion(env, env.admin);
  const handoffs = (await env.connect({ token: env.admin.token }).api('GET', DELETION_PATH)).handoffs;
  assert.deepEqual(handoffs.map((h) => h.kind), ['server']);
  const error = await deletion.delete(env.password).catch((e) => e);
  assert.equal(error.code, 'account_deletion_handoff');
  assert.deepEqual(error.detail.handoffs.map(handoffText), ['앱 관리자']);
  assert.equal(await first(record), null);
  assert.equal(ended.length, 0);
  assert.deepEqual(await record.list(), []);
});

test('checkAll: 다른 계정이 로그인해 있어도 남은 요청 기록 전부를 확인한다. 확인하지 못한 것은 기록을 남긴다', async () => {
  const record = newRecord();
  const ended = [];
  await record.set({ requestId: 'req-a', serverUrl: 'http://x', base: 'b', token: 'ta', userId: 1 });
  await record.set({ requestId: 'req-b', serverUrl: 'http://x', base: 'b', token: 'tb', userId: 2 });
  const deletion = createAccountDeletion({
    record,
    session: () => ({ user: { id: 3, email: 'c@example.invalid' }, token: 'tc', serverUrl: 'http://x', base: 'b', epoch: 'e' }), // 지금은 다른 계정(3)이 로그인
    connect: ({ token }) => ({ api: async (_m, _p, body) => { if (token === 'tb') throw new Error('서버에 닿지 못함'); return removed(body); } }),
    proof: async () => 'k', sign: () => 's', endLocal: async (rec) => { ended.push(rec.userId); },
  });
  assert.equal(await deletion.checkAll(), 1);
  assert.deepEqual(ended, [1]);
  assert.deepEqual((await record.list()).map((r) => r.userId), [2]);
});

test('뒤에서 먼저 확인해 기록이 없어져도, 로그인 화면이 물으면 마지막에 안 결과를 그대로 말한다(없던 일처럼 말하지 않음)', async () => {
  const setup = fakeSetup({ answers: [new Error('끊김'), removed] });
  await assert.rejects(setup.deletion.delete('pw'), /끊김/);
  setup.state.session = null;
  assert.equal(setup.deletion.last(), null, '아직 모름');
  assert.equal(await setup.deletion.checkAll(), 1);
  assert.equal(await setup.deletion.check(), null);
  assert.deepEqual(setup.deletion.last(), { state: 'server_removed' });
  assert.match(readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8'), /handle\('account:deletionCheck', async \(\) => \{ const r = await accountDeletion\.check\(\); return r \? \{ state: r\.state \} : accountDeletion\.last\(\); \}\);/);
});

// 신고에서 사용 중지와 되돌리기(보안 검토 M1·L4): 사람과 신고를 한 요청·한 트랜잭션으로 바꾸고, 그사이 다른 관리자가 한 일은 풀지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRoomServer } from '../src/server.js';
import { appClient, PROTO_HEADER } from './support/client.js';

const PW = 'fixture-password';

async function fixture(t) {
  const server = createRoomServer({ rateLimit: false, backupDir: '' });
  t.after(async () => { await server.close(); server.db.close(); });
  await new Promise((resolve) => server.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { ...PROTO_HEADER, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body == null ? undefined : JSON.stringify(body) });
    return { status: res.status, ...await res.json() };
  };
  const app = appClient(raw, { approve: 'grant' });
  const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r)); return r; };
  const login = async (email) => ok(await app('POST', '/api/login', { email, password: PW })).token;
  const join = async (name, by = null) => {
    const email = `${name}@example.com`;
    const { user } = ok(await app('POST', '/api/signup', { email, name, password: PW }));
    if (by) ok(await raw('POST', `/api/admin/users/${user.id}`, { status: 'active' }, by.token));
    return { id: user.id, email, token: await login(email) };
  };
  const a = await join('가관리');
  const b = await join('나관리', a);
  ok(await raw('POST', `/api/admin/users/${b.id}`, { isAdmin: true }, a.token));
  // 첫 구성원(b)이 회사 관리자라 뒤의 가입은 b 가 승인해요
  const bad = await join('송태오', b);
  const good = await join('윤서아', b);
  const report = async (target = bad, reason = 'spam') => ok(await raw('POST', '/api/reports', { clientId: randomUUID(), kind: 'user', targetUserId: target.id, reason, note: '', consent: true, consentVersion: 1 }, good.token)).report.id;
  const one = async (id) => ok(await raw('GET', `/api/admin/reports?before=${id + 1}`, undefined, a.token)).items.find((x) => x.id === id);
  const now = async (id) => { const x = await one(id); return [x.status, x.resolutionNote, x.reviewerName, x.targetStatus, x.version]; };
  const suspend = (id, body, who = a) => raw('POST', `/api/admin/reports/${id}/suspend`, body, who.token);
  const undo = (id, body, who = a) => raw('POST', `/api/admin/reports/${id}/suspend/undo`, body, who.token);
  const save = async (id, status, resolutionNote, who = b) => ok(await raw('PATCH', `/api/admin/reports/${id}`, { status, resolutionNote, version: (await one(id)).version }, who.token));
  const use = async (status, who = b, target = bad) => ok(await raw('POST', `/api/admin/users/${target.id}`, { status }, who.token));
  const log = () => server.db.prepare("SELECT action FROM audit WHERE action IN ('user.disable', 'user.enable') ORDER BY id").all().map((x) => x.action);
  return { server, raw, ok, login, a, b, bad, good, report, now, suspend, undo, save, use, log };
}

test('한 요청으로 사람을 중지하고 신고를 처리 완료로 두며, 되돌리면 둘 다 앞으로 돌아가요', async (t) => {
  const f = await fixture(t);
  const id = await f.report();
  await f.save(id, 'reviewing', '');
  const done = f.ok(await f.suspend(id, { version: 2, resolutionNote: ' 되풀이해서 올림 ' }));
  assert.equal(done.changed, true);
  assert.equal(done.overdue, 0);
  assert.deepEqual([done.report.status, done.report.targetStatus, done.report.version, done.report.resolutionNote], ['resolved', 'disabled', 3, '되풀이해서 올림']);
  assert.equal((await f.raw('GET', '/api/me', undefined, f.bad.token)).status, 401, '바로 로그아웃');
  const back = f.ok(await f.undo(id, { version: 3, status: 'reviewing', undo: done.undo }));
  assert.equal(back.changed, true);
  assert.equal(back.undo, undefined);
  assert.deepEqual(await f.now(id), ['reviewing', '되풀이해서 올림', '가관리', 'active', 4]);
  assert.deepEqual(f.log(), ['user.disable', 'user.enable']);
  assert.deepEqual(f.ok(await f.undo(id, { version: 4, status: 'new', undo: done.undo })).changed, false, '두 번 되돌리지 않음');
  assert.deepEqual(await f.now(id), ['reviewing', '되풀이해서 올림', '가관리', 'active', 4]);
});

test('이미 같은 상태와 메모면 신고의 담당자는 바뀌지 않고 사람만 중지해요', async (t) => {
  const f = await fixture(t);
  const id = await f.report();
  await f.save(id, 'resolved', '나관리의 메모');
  const done = f.ok(await f.suspend(id, { version: 2, resolutionNote: '나관리의 메모' }));
  assert.deepEqual(await f.now(id), ['resolved', '나관리의 메모', '나관리', 'disabled', 2]);
  assert.equal(f.ok(await f.undo(id, { version: 2, status: 'resolved', undo: done.undo })).changed, true);
  assert.deepEqual(await f.now(id), ['resolved', '나관리의 메모', '나관리', 'active', 2]);
});

test('이미 중지된 사람이면 아무것도 바꾸지 않고 그대로 알리며, 되돌릴 것도 없어요', async (t) => {
  const f = await fixture(t);
  const id = await f.report();
  await f.use('disabled');
  await f.save(id, 'resolved', '나관리: 확인하고 중지함');
  for (const version of [1, 2]) {
    const r = f.ok(await f.suspend(id, { version, resolutionNote: '낡은 화면의 메모' }));
    assert.deepEqual([r.changed, r.undo, r.report.targetStatus, r.report.version], [false, undefined, 'disabled', 2]);
  }
  assert.deepEqual(await f.now(id), ['resolved', '나관리: 확인하고 중지함', '나관리', 'disabled', 2]);
  // 되돌리기 번호를 지어 보내거나 다른 관리자의 것을 보내도 풀리지 않아요
  const mark = f.server.db.prepare("SELECT id FROM audit WHERE action = 'user.disable'").get().id;
  for (const undo of [mark, 1, 0, -1, '1', null, undefined]) {
    const r = await f.undo(id, { version: 2, status: 'new', undo });
    assert.ok(r.status === 400 || (r.status === 200 && r.changed === false), JSON.stringify([undo, r.status]));
  }
  assert.deepEqual(await f.now(id), ['resolved', '나관리: 확인하고 중지함', '나관리', 'disabled', 2]);
  assert.deepEqual(f.log(), ['user.disable']);
});

test('그사이 다른 관리자가 신고를 처리했으면 중지하지 않고 지금 상태를 돌려줘요', async (t) => {
  const f = await fixture(t);
  const id = await f.report();
  await f.save(id, 'dismissed', '문제없음');
  const r = f.ok(await f.suspend(id, { version: 1, resolutionNote: '내 메모' }));
  assert.deepEqual([r.changed, r.undo, r.report.status, r.report.resolutionNote, r.report.targetStatus], [false, undefined, 'dismissed', '문제없음', 'active']);
  assert.deepEqual(await f.now(id), ['dismissed', '문제없음', '나관리', 'active', 2]);
  assert.deepEqual(f.log(), []);
});

test('되돌리기: 그사이 신고를 다시 저장했거나, 사람을 다시 쓰게 했거나 새로 중지했으면 풀지 않아요', async (t) => {
  const f = await fixture(t);
  const cases = {
    '신고를 다시 저장': async (id) => { await f.save(id, 'resolved', '나관리: 확정'); return ['resolved', '나관리: 확정', '나관리', 'disabled', 3]; },
    '다시 쓰게 함': async () => { await f.use('active'); return ['resolved', '', '가관리', 'active', 2]; },
    '다시 쓰게 했다가 새로 중지': async () => { await f.use('active'); await f.use('disabled'); return ['resolved', '', '가관리', 'disabled', 2]; },
  };
  const reasons = ['spam', 'harassment', 'privacy']; // 같은 까닭의 신고는 앞 신고 하나로 합쳐져요
  for (const [name, between] of Object.entries(cases)) {
    await f.use('active');
    const id = await f.report(f.bad, reasons.shift());
    const done = f.ok(await f.suspend(id, { version: 1, resolutionNote: '' }));
    assert.equal(done.changed, true, name);
    const want = await between(id);
    const r = f.ok(await f.undo(id, { version: 2, status: 'new', undo: done.undo }));
    assert.equal(r.changed, false, name);
    assert.deepEqual(await f.now(id), want, name);
  }
});

test('중지를 보고 다른 관리자가 같은 사람의 다른 신고를 처리 완료로 닫았으면 되돌리지 않아요. 기각했거나 내가 닫았거나 다른 사람의 신고면 되돌려요', async (t) => {
  const f = await fixture(t);
  const [first, second] = [await f.report(f.bad, 'spam'), await f.report(f.bad, 'harassment')];
  const byUser = async () => f.ok(await f.raw('POST', `/api/admin/users/${f.bad.id}`, { status: 'disabled' }, f.a.token)).undo;
  let version = 1;
  const tick = () => new Promise((resolve) => { setTimeout(resolve, 5); }); // 앞뒤를 시각(밀리초)으로 가려서, 잇단 요청이 같은 때로 적히지 않게
  const stop = async () => { await tick(); const r = f.ok(await f.suspend(first, { version, resolutionNote: '' })); assert.equal(r.changed, true); version = r.report.version; await tick(); return r.undo; };
  const back = async (undo) => { const r = f.ok(await f.undo(first, { version, status: 'new', undo })); version = r.report.version; return r.changed; };

  await f.save(second, 'resolved', '중지하기 전에 닫음');
  assert.equal(await back(await stop()), true);
  let mark = await stop();
  await f.save(second, 'dismissed', '문제없음');
  assert.equal(await back(mark), true);
  mark = await stop();
  await f.save(second, 'resolved', '내가 닫음', f.a);
  assert.equal(await back(mark), true);
  mark = await stop();
  await f.save(await f.report(f.b), 'resolved', '다른 사람의 신고', f.a);
  assert.equal(await back(mark), true);

  // 전에 처리 완료된 신고의 메모만 고치거나 그대로 다시 저장한 것은 새로 처리한 것이 아니에요
  for (const note of ['메모의 오타만 고침', '메모의 오타만 고침']) {
    mark = await stop();
    await f.save(second, 'resolved', note);
    assert.equal(await back(mark), true, note);
  }
  await f.save(second, 'dismissed', '문제없음');
  mark = await stop();
  await f.save(second, 'resolved', '중지된 것을 확인함'); // 기각했던 것을 뒤집음
  assert.equal(await back(mark), false);
  assert.deepEqual((await f.now(second)).slice(0, 4), ['resolved', '중지된 것을 확인함', '나관리', 'disabled']);
  assert.equal((await f.now(first))[0], 'resolved');
  // 사용자 관리에서 한 중지도 같아요. 되돌리기가 아닌 [다시 사용]은 그대로 돼요
  await f.use('active', f.a);
  mark = await byUser();
  await tick();
  await f.save(second, 'resolved', '저장만 다시 함');
  assert.equal(f.ok(await f.raw('POST', `/api/admin/users/${f.bad.id}`, { status: 'active', undo: mark }, f.a.token)).changed, true);
  await f.save(second, 'reviewing', '');
  mark = await byUser();
  await tick();
  await f.save(second, 'resolved', '다시 확인함');
  const moved = await f.raw('POST', `/api/admin/users/${f.bad.id}`, { status: 'active', undo: mark }, f.a.token);
  assert.deepEqual([moved.status, moved.error?.code], [409, 'undo_moved']);
  await f.use('active', f.a);
  assert.equal((await f.now(second))[3], 'active');
});

test('가운데서 잘못되면 사람도 신고도 그대로예요(한 트랜잭션)', async (t) => {
  const f = await fixture(t);
  const id = await f.report();
  f.server.db.exec("CREATE TRIGGER fail_disable BEFORE UPDATE OF status ON users WHEN NEW.status = 'disabled' BEGIN SELECT RAISE(ABORT, 'fixture'); END");
  assert.equal((await f.suspend(id, { version: 1, resolutionNote: '메모' })).status, 500);
  assert.deepEqual(await f.now(id), ['new', '', '', 'active', 1]);
  f.server.db.exec('DROP TRIGGER fail_disable');
  const done = f.ok(await f.suspend(id, { version: 1, resolutionNote: '메모' }));
  f.server.db.exec("CREATE TRIGGER fail_enable BEFORE UPDATE OF status ON users WHEN NEW.status = 'active' BEGIN SELECT RAISE(ABORT, 'fixture'); END");
  assert.equal((await f.undo(id, { version: 2, status: 'new', undo: done.undo })).status, 500);
  assert.deepEqual(await f.now(id), ['resolved', '메모', '가관리', 'disabled', 2]);
});

test('막히는 것: 관리자 아님·나 자신에 대한 신고·탈퇴한 사람·없는 신고·잘못된 값', async (t) => {
  const f = await fixture(t);
  const id = await f.report();
  assert.equal((await f.raw('POST', `/api/admin/reports/${id}/suspend`, { version: 1 })).status, 401);
  for (const path of ['suspend', 'suspend/undo']) assert.equal((await f.raw('POST', `/api/admin/reports/${id}/${path}`, { version: 1, status: 'new', undo: 1 }, f.good.token)).status, 403, path);
  for (const body of [{}, { version: 0 }, { version: '1' }, { version: 1, resolutionNote: 7 }, { version: 1, resolutionNote: 'x'.repeat(2001) }]) assert.equal((await f.suspend(id, body)).status, 400, JSON.stringify(body).slice(0, 60));
  for (const body of [{ version: 1, undo: 1 }, { version: 1, status: 'open', undo: 1 }, { status: 'new', undo: 1 }]) assert.equal((await f.undo(id, body)).status, 400);
  const none = await f.suspend(999, { version: 1 });
  assert.equal(none.error.code, 'report_missing');
  // 나에 대한 신고: 다른 앱 관리자가 있으면 없는 신고와 같은 답, 혼자면 자기 자신은 중지하지 못해요(D-36)
  const own = await f.report(f.a);
  assert.deepEqual(await f.suspend(own, { version: 1 }), none);
  assert.deepEqual(await f.undo(own, { version: 1, status: 'new', undo: 1 }), none);
  f.ok(await f.raw('POST', `/api/admin/users/${f.b.id}`, { isAdmin: false }, f.a.token));
  assert.equal((await f.suspend(own, { version: 1 })).error.code, 'no_user');
  assert.deepEqual(await f.now(id), ['new', '', '', 'active', 1]);
  assert.deepEqual(f.log(), []);
});

test('사용자 관리의 중지도 바뀌었는지 알리고, 되돌리기는 내가 한 중지만 풀어요', async (t) => {
  const f = await fixture(t);
  const first = await f.use('disabled', f.b);
  assert.equal(first.changed, true);
  const late = await f.use('disabled', f.a);
  assert.deepEqual([late.changed, late.undo], [false, undefined], '이미 중지됨');
  await f.use('active', f.b);
  const mine = await f.use('disabled', f.a);
  await f.use('active', f.b);
  await f.use('disabled', f.b);
  const r = await f.raw('POST', `/api/admin/users/${f.bad.id}`, { status: 'active', undo: mine.undo }, f.a.token);
  assert.deepEqual([r.status, r.error.code], [409, 'undo_moved']);
  assert.equal(f.server.db.prepare('SELECT status FROM users WHERE id = ?').get(f.bad.id).status, 'disabled');
  assert.equal((await f.use('active', f.a)).changed, true, '1.0.97 앱처럼 번호 없이 보내면 그대로');
});

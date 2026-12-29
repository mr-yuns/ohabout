// 앱 관리자 본인에 대한 신고(D-36): 다른 앱 관리자만 보고 처리해요. 앱 관리자가 한 사람뿐이면 보이되 신고한 사람은 서버가 빼요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoomServer } from '../src/server.js';
import { eraseAccountData, openDb } from '../src/db.js';
import { appClient, PROTO_HEADER } from './support/client.js';

const MINE = '/api/reports';
const ADMIN = '/api/admin/reports';

async function fixture(t) {
  let clock = Date.now();
  const server = createRoomServer({ rateLimit: false, clock: () => clock });
  t.after(async () => { await server.close(); server.db.close(); });
  await new Promise((resolve) => server.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const res = await fetch(origin + path, {
      method,
      headers: { ...PROTO_HEADER, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, ...await res.json() };
  };
  const app = appClient(raw);
  const password = 'own-report-fixture';
  const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r)); return r; };
  let root = null;
  let boss = null; // 첫 구성원이 회사 관리자가 되어 뒤의 가입을 승인해요
  async function join(name, label) {
    const { user } = ok(await app('POST', '/api/signup', { email: `${name}@example.com`, name: label, password }));
    if (root && !boss) ok(await app('POST', `/api/admin/users/${user.id}`, { status: 'active', orgAdmin: false }, root.token));
    else if (root) ok(await raw('PATCH', `/api/org/users/${user.id}`, { status: 'active', spaceKeys: [] }, boss.token));
    const { token } = ok(await app('POST', '/api/login', { email: `${name}@example.com`, password }));
    const who = { id: user.id, token, email: `${name}@example.com` };
    if (root && !boss) boss = who;
    return who;
  }
  root = await join('operator', '운영이');
  const reporter = await join('reporter', '알린이');
  const second = await join('second', '둘째');
  const member = await join('member', '구성원');
  const setUser = async (who, body, by = root) => ok(await raw('POST', `/api/admin/users/${who.id}`, body, by.token));
  const report = async (from, target, over = {}) => ok(await raw('POST', MINE, { clientId: randomUUID(), kind: 'user', targetUserId: target.id, reason: 'harassment', note: '설명 글', consent: true, consentVersion: 1, ...over }, from.token)).report.id;
  const list = async (who, query = '') => ok(await raw('GET', `${ADMIN}${query}`, undefined, who.token));
  const ids = async (who, query) => (await list(who, query)).items.map((x) => x.id);
  const patch = (who, id, body) => raw('PATCH', `${ADMIN}/${id}`, body, who.token);
  return { server, raw, app, ok, root, reporter, second, member, setUser, report, list, ids, patch, wait: (ms) => { clock += ms; } };
}

test('다른 앱 관리자가 있으면: 본인의 목록·상태로 거른 목록·이어 읽기·늦은 신고 수·처리에서 빠지고, 다른 앱 관리자는 그대로 봐요', async (t) => {
  const f = await fixture(t);
  await f.setUser(f.second, { isAdmin: true });
  const other = await f.report(f.reporter, f.member);
  const own = await f.report(f.reporter, f.root);
  f.wait(86400_000 + 1);
  assert.deepEqual(await f.ids(f.root), [other]);
  assert.deepEqual(await f.ids(f.root, '?status=new'), [other]);
  assert.deepEqual(await f.ids(f.root, `?before=${own + 1}`), [other], '번호를 짐작해 바로 위부터 물어도');
  assert.equal((await f.list(f.root)).overdue, 1);
  const seen = await f.list(f.second);
  assert.deepEqual(seen.items.map((x) => x.id), [own, other]);
  assert.equal(seen.overdue, 2);
  assert.equal(seen.items[0].reporterName, '알린이');
  // 번호를 짐작해 처리하면 없는 번호와 같은 답이고 아무것도 바뀌지 않아요(버전이 틀려도, 메모가 있어도)
  const none = await f.patch(f.root, 999999, { status: 'resolved', version: 1 });
  assert.equal(none.status, 404);
  for (const body of [{ status: 'resolved', version: 1 }, { status: 'resolved', version: 7, resolutionNote: '메모' }]) assert.deepEqual(await f.patch(f.root, own, body), none);
  assert.equal((await f.list(f.second)).items[0].version, 1);
  // 남의 신고를 처리한 답의 늦은 신고 수에도 섞이지 않아요
  assert.equal(f.ok(await f.patch(f.root, other, { status: 'resolved', version: 1 })).overdue, 0);
  assert.equal(f.ok(await f.patch(f.second, own, { status: 'reviewing', version: 1 })).report.reviewerName, '둘째');
});

test('앱 관리자가 한 사람뿐이면: 보이고 처리할 수 있지만 신고한 사람과 메시지를 가리키는 번호는 없어요', async (t) => {
  const f = await fixture(t);
  // 신고한 사람과 둘만 있는 다이렉트 메시지라 방 번호만으로도 누구인지 알 수 있어요
  const dm = f.ok(await f.app('POST', '/api/dm', { userId: f.root.id }, f.reporter.token)).room;
  const message = f.ok(await f.app('POST', `/api/rooms/${dm.id}/messages`, { kind: 'chat', body: '원문' }, f.root.token)).messages[0];
  const own = await f.report(f.reporter, f.root, { kind: 'message', roomId: dm.id, messageId: message.id, bodyRev: message.bodyRev, excerpt: '발췌 글' });
  const other = await f.report(f.reporter, f.member);
  f.wait(86400_000 + 1);
  const page = await f.list(f.root);
  assert.equal(page.overdue, 2);
  const [normal, mine] = page.items;
  assert.equal(normal.id, other);
  assert.equal(normal.reporterId, f.reporter.id, '남에 대한 신고는 그대로');
  assert.equal(mine.id, own);
  // 1.0.97 앱은 이름 없이 "사용자 {번호}"를 그려서, 번호는 빈 글로 보내요(값이 없으면 그 앱에 "{id}"가 그대로 보여요)
  assert.equal(mine.reporterId, '');
  assert.equal(mine.reporterName, '');
  assert.deepEqual([mine.roomId, mine.messageId, mine.bodyRev], [null, null, null]);
  assert.deepEqual([mine.excerpt, mine.note, mine.canSuspend], ['발췌 글', '', false], '발췌는 그대로, 신고한 사람이 쓴 설명은 누구인지 드러낼 수 있어 싣지 않아요');
  const clean = (x) => { assert.doesNotMatch(JSON.stringify(x), /알린이|reporter@/); for (const key of ['reporterId', 'targetUserId', 'roomId', 'messageId', 'reviewerId']) assert.notEqual(x[key], f.reporter.id, key); };
  clean(mine);
  const done = f.ok(await f.patch(f.root, own, { status: 'resolved', version: 1, resolutionNote: '내 메모' }));
  clean(done.report);
  assert.deepEqual([done.report.status, done.report.resolutionNote, done.report.reviewerName, done.overdue], ['resolved', '내 메모', '운영이', 1]);
  assert.deepEqual([(await f.ids(f.root, '?status=resolved')), (await f.ids(f.root, '?status=new'))], [[own], [other]], '상태로 거를 때도 내가 저장한 상태로');
  assert.equal((await f.list(f.root)).items[1].resolutionNote, '내 메모', '다시 열어도 그대로');
  assert.equal((await f.patch(f.root, own, { status: 'new', version: 1 })).status, 409, '낡은 화면에서 저장하면 부딪힘');
  // 다시 접수로 두면 늦은 신고 수에 들어가요
  assert.equal(f.ok(await f.patch(f.root, own, { status: 'new', version: 2 })).overdue, 2);
});

test('본인이 닫은 것은 진짜 신고를 바꾸지 않아요: 신고한 사람이 보는 것과 보관 기간은 그대로', async (t) => {
  const f = await fixture(t);
  const own = await f.report(f.reporter, f.root);
  const reporterSees = async () => (await f.raw('GET', MINE, undefined, f.reporter.token)).items;
  const before = await reporterSees();
  f.wait(5000);
  f.ok(await f.patch(f.root, own, { status: 'dismissed', version: 1, resolutionNote: '.' }));
  assert.deepEqual(await reporterSees(), before);
  assert.equal(before[0].status, 'new');
  assert.equal((await f.list(f.root)).items[0].expiresAt, undefined, '정리될 날이 잡히지 않음');
});

test('앱 관리자의 수가 바뀌는 때마다 그때의 수로 정해요: 더함 · 사용 중지 · 다시 사용 · 회수 · 탈퇴', async (t) => {
  const f = await fixture(t);
  const own = await f.report(f.reporter, f.root);
  const sees = async () => { const x = (await f.list(f.root)).items[0]; return x ? (x.reporterName ? '모두' : '이름 없이') : '없음'; };
  assert.equal(await sees(), '이름 없이');
  await f.setUser(f.second, { isAdmin: true });
  assert.equal(await sees(), '없음');
  assert.equal((await f.patch(f.root, own, { status: 'resolved', version: 1 })).status, 404, '화면에 남아 있던 신고도 처리할 수 없음');
  await f.setUser(f.second, { status: 'disabled' });
  assert.equal(await sees(), '이름 없이', '사용 중지된 앱 관리자는 볼 수 없으니 치지 않음');
  await f.setUser(f.second, { status: 'active' });
  assert.equal(await sees(), '없음');
  await f.setUser(f.second, { isAdmin: false });
  assert.equal(await sees(), '이름 없이');
  await f.setUser(f.second, { isAdmin: true });
  assert.equal(await sees(), '없음');
  eraseAccountData(f.server.db, f.second.id, '2026-12-24T00:00:00Z', 'fixture-proof-key');
  assert.equal(await sees(), '이름 없이');
});

test('구성원이던 때 받은 신고도 앱 관리자가 되면 본인에게 보이지 않고, 신고한 사람이 앱 관리자면 그 사람은 봐요', async (t) => {
  const f = await fixture(t);
  const before = await f.report(f.reporter, f.second);
  await f.setUser(f.second, { isAdmin: true });
  assert.deepEqual(await f.ids(f.second), []);
  assert.deepEqual(await f.ids(f.root), [before]);
  const byAdmin = await f.report(f.second, f.root);
  assert.deepEqual(await f.ids(f.root), [before]);
  assert.deepEqual(await f.ids(f.second), [byAdmin]);
});

test('신고된 앱 관리자가 다른 앱 관리자를 잠깐 빼고 자기 신고를 닫아도, 돌아온 사람에게는 처음 그대로예요', async (t) => {
  for (const [name, out, back] of [['사용 중지', { status: 'disabled' }, { status: 'active' }], ['관리자 회수', { isAdmin: false }, { isAdmin: true }]]) await t.test(name, async (t) => {
    const f = await fixture(t);
    await f.setUser(f.second, { isAdmin: true });
    const own = await f.report(f.reporter, f.root);
    f.ok(await f.patch(f.second, own, { status: 'reviewing', version: 1, resolutionNote: '둘째가 모은 근거' }));
    const { version: _v, ...before } = (await f.list(f.second)).items[0];
    const off = await f.setUser(f.second, out);
    const [mine] = (await f.list(f.root)).items;
    assert.deepEqual([mine.status, mine.resolutionNote, mine.reviewerId, mine.reviewerName], ['reviewing', '', null, ''], '남의 메모와 이름은 보이지 않음');
    const done = f.ok(await f.patch(f.root, own, { status: 'dismissed', version: mine.version, resolutionNote: '.' })).report;
    assert.deepEqual([done.status, done.resolutionNote, done.reviewerName], ['dismissed', '.', '운영이']);
    await f.setUser(f.second, { ...back, ...(off.undo ? { undo: off.undo } : {}) });
    if (off.undo) f.second.token = f.ok(await f.app('POST', '/api/login', { email: f.second.email, password: 'own-report-fixture' })).token;
    const { version, ...after } = (await f.list(f.second)).items[0];
    assert.deepEqual(after, before);
    // 다른 앱 관리자가 저장하면 본인이 적어 둔 것은 비워요
    f.ok(await f.patch(f.second, own, { status: 'resolved', version, resolutionNote: '확인함' }));
    await f.setUser(f.second, { isAdmin: false });
    const [again] = (await f.list(f.root)).items;
    assert.deepEqual([again.status, again.resolutionNote, again.reviewerName], ['resolved', '', '']);
  });
});

test('옛 서버로 되돌렸다 와도: 칸이 없던 때나 그사이 본인이 저장한 것은 본인에게 그대로 보이고, 다시 켜도 덮지 않아요', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'own-reports-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'a.db');
  let db = openDb(file);
  const add = (id, admin) => db.prepare(`INSERT INTO users (id, email, name, login_hash, kdf_salt, kdf_n, public_key, enc_private_key, sign_public_key, enc_sign_key, status, is_admin, created_at)
    VALUES (?, ?, ?, '', '', 0, '', '', '', '', 'active', ?, '2026-01-01')`).run(id, `u${id}@example.com`, `사람${id}`, admin);
  add(1, 1); add(2, 0); add(3, 1);
  for (const [id, by] of [[1, 1], [2, 3], [3, null]]) db.prepare(`INSERT INTO moderation_reports (id, client_id, reporter_id, target_user_id, kind, reason, excerpt, note, consent_version, status, resolution_note, resolved_by, created_at, updated_at)
    VALUES (?, ?, 2, 1, 'user', 'spam', '', '', 1, 'reviewing', '메모', ?, '2026-01-01', '2026-01-01')`).run(id, `c${id}`, by);
  db.exec('ALTER TABLE moderation_reports DROP COLUMN own_status; ALTER TABLE moderation_reports DROP COLUMN own_note'); // 칸이 없던 DB
  db.close();
  const rows = () => db.prepare('SELECT own_status AS status, own_note AS note, resolution_note AS kept FROM moderation_reports ORDER BY id').all().map((x) => ({ ...x }));
  const none = { status: null, note: '', kept: '메모' };
  db = openDb(file);
  assert.deepEqual(rows(), [{ status: 'reviewing', note: '메모', kept: '메모' }, none, none], '본인이 저장한 줄만');
  // 새 서버에서 고친 뒤에는 다시 켜도 그대로
  db.exec("UPDATE moderation_reports SET own_status = 'dismissed', own_note = '새 메모' WHERE id = 1");
  // 옛 서버는 두 칸을 모르고 적어요
  db.exec("UPDATE moderation_reports SET status = 'resolved', resolution_note = '사이 메모', resolved_by = 1 WHERE id = 3");
  db.close();
  db = openDb(file);
  assert.deepEqual(rows(), [{ status: 'dismissed', note: '새 메모', kept: '메모' }, none, { status: 'resolved', note: '사이 메모', kept: '사이 메모' }]);
  eraseAccountData(db, 1, '2026-12-24T00:00:00Z', 'fixture-proof-key');
  assert.deepEqual(rows(), Array(3).fill({ status: null, note: '', kept: '' }), '탈퇴하면 함께 비움');
  db.close();
});

test('회사 관리자와 바꾼 기록에는 신고가 없어요', async (t) => {
  const f = await fixture(t);
  const own = await f.report(f.reporter, f.root);
  await f.report(f.second, f.member);
  const boss = f.reporter; // 회사 대표 관리자
  for (const token of [boss.token, f.second.token]) {
    assert.equal((await f.raw('GET', ADMIN, undefined, token)).status, 403);
    assert.equal((await f.raw('PATCH', `${ADMIN}/${own}`, { status: 'resolved', version: 1 }, token)).status, 403);
  }
  f.ok(await f.patch(f.root, own, { status: 'resolved', version: 1 }));
  const logs = JSON.stringify([await f.raw('GET', '/api/org/audit', undefined, boss.token), await f.raw('GET', '/api/admin/audit?limit=100', undefined, f.root.token)]);
  assert.doesNotMatch(logs, /신고|설명 글/);
  assert.equal(f.server.db.prepare("SELECT COUNT(*) AS n FROM audit WHERE action LIKE '%report%'").get().n, 0);
  assert.doesNotMatch(JSON.stringify(await f.raw('GET', '/api/org', undefined, boss.token)), /설명 글/);
});

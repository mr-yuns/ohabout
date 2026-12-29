import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoomServer } from '../src/server.js';
import { appClient, PROTO_HEADER } from './support/client.js';

const PATH = '/api/reports';
const ADMIN = '/api/admin/reports';

async function fixture(t, options = {}) {
  const server = createRoomServer({ rateLimit: false, ...options });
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
  const password = 'private-report-fixture';
  const signup = (name) => app('POST', '/api/signup', { email: `${name}@example.com`, name, password });
  const login = (name) => app('POST', '/api/login', { email: `${name}@example.com`, password });
  assert.equal((await signup('operator')).status, 200);
  const operator = await login('operator');
  let companyAdminToken = null;
  async function member(name) {
    const account = await signup(name);
    assert.equal(account.status, 200);
    const approval = companyAdminToken
      ? await raw('PATCH', `/api/org/users/${account.user.id}`, { status: 'active', spaceKeys: [] }, companyAdminToken)
      : await app('POST', `/api/admin/users/${account.user.id}`, { status: 'active', orgAdmin: false }, operator.token);
    assert.equal(approval.status, 200);
    const result = await login(name);
    assert.equal(result.status, 200);
    if (!companyAdminToken) companyAdminToken = result.token;
    return result;
  }
  const reporter = await member('reporter');
  const author = await member('author');
  const outsider = await member('outsider');
  const channel = await app('POST', '/api/rooms', { title: '암호화 시험 대화', kind: 'discussion', invite: [{ userId: reporter.user.id }] }, author.token);
  assert.equal(channel.status, 200);
  const room = channel.room;
  const messages = `/api/rooms/${room.id}/messages`;
  const posted = await app('POST', messages, { kind: 'chat', body: '운영자가 직접 볼 수 없는 암호화 원문' }, author.token);
  assert.equal(posted.status, 200);
  const message = posted.messages[0];
  const report = { clientId: randomUUID(), kind: 'message', targetUserId: author.user.id, roomId: room.id,
    messageId: message.id, bodyRev: message.bodyRev, reason: 'harassment', excerpt: '사용자가 선택한 발췌문', note: '추가 설명', consent: true, consentVersion: 1 };
  return { server, raw, app, operator, reporter, author, outsider, messages, report };
}

test('메시지 신고는 확인한 사람의 발췌문만 운영자에게 전달하고 중복 제출을 막는다', async (t) => {
  const { raw, operator, reporter, author, outsider, report } = await fixture(t);
  assert.equal((await raw('POST', PATH, report)).status, 401);
  assert.equal((await raw('POST', PATH, { ...report, consent: false }, reporter.token)).error?.code, 'report_consent');
  assert.equal((await raw('POST', PATH, { ...report, consentVersion: 2 }, reporter.token)).error?.code, 'report_consent');
  assert.equal((await raw('POST', PATH, report, outsider.token)).status, 404);
  assert.equal((await raw('POST', PATH, report, author.token)).error?.code, 'report_self');
  assert.equal((await raw('POST', PATH, { ...report, targetUserId: outsider.user.id }, reporter.token)).status, 404);

  const accepted = await raw('POST', PATH, report, reporter.token);
  assert.equal(accepted.status, 200);
  assert.equal(accepted.report.status, 'new');
  assert.deepEqual(await raw('POST', PATH, report, reporter.token), accepted);
  assert.deepEqual(await raw('POST', PATH, { ...report, clientId: randomUUID() }, reporter.token), accepted);
  assert.equal((await raw('POST', PATH, { ...report, note: '다른 메모' }, reporter.token)).status, 409);
  assert.equal((await raw('GET', ADMIN, undefined, reporter.token)).status, 403);
  assert.equal((await raw('GET', ADMIN, undefined, author.token)).status, 403);
  assert.deepEqual((await raw('GET', PATH, undefined, author.token)).items, []);
  const items = (await raw('GET', ADMIN, undefined, operator.token)).items;
  assert.equal(items.length, 1);
  assert.equal(items[0].reporterId, reporter.user.id);
  assert.equal(items[0].reporterName, reporter.user.name);
  // 신고한 사람은 누구를 무엇으로 신고했는지 알아볼 수 있고, 처리한 사람·관리자 메모는 받지 않아요
  const [own] = (await raw('GET', PATH, undefined, reporter.token)).items;
  assert.equal(own.targetName, author.user.name);
  assert.equal(own.excerpt, report.excerpt);
  assert.ok(!('reviewerName' in own) && !('resolutionNote' in own) && !('reporterName' in own));
  assert.equal(items[0].excerpt, report.excerpt);
  assert.equal(items[0].note, report.note);
  assert.equal(items[0].consentVersion, 1);
  assert.equal(items[0].consentedAt, items[0].createdAt);
  assert.doesNotMatch(JSON.stringify(items), /운영자가 직접 볼 수 없는 암호화 원문/);
});

test('메시지가 수정되면 이전 발췌문 제출을 거절하고 운영자 상태 변경은 이전 버전을 덮어쓰지 않는다', async (t) => {
  const { raw, app, operator, reporter, author, messages, report } = await fixture(t);
  const edited = await app('PATCH', `${messages}/${report.messageId}`, { body: '수정된 내용' }, author.token);
  assert.equal(edited.status, 200);
  const stale = await raw('POST', PATH, report, reporter.token);
  assert.equal(stale.error?.code, 'report_message_changed');
  const correct = { ...report, clientId: randomUUID(), bodyRev: edited.message.bodyRev, excerpt: '' };
  const accepted = await raw('POST', PATH, correct, reporter.token);
  assert.equal(accepted.status, 200);
  const change = `${ADMIN}/${accepted.report.id}`;
  assert.equal((await raw('PATCH', change, { status: 'reviewing', version: 1 }, author.token)).status, 403);
  const result = await raw('PATCH', change, { status: 'reviewing', version: 1 }, operator.token);
  assert.equal(result.report.status, 'reviewing');
  assert.equal(result.report.version, 2);
  assert.equal((await raw('PATCH', change, { status: 'dismissed', version: 1 }, operator.token)).error?.code, 'report_version_changed');
  assert.equal((await raw('PATCH', change, { status: 'resolved', version: 2, resolutionNote: '운영 내부 확인 사항' }, operator.token)).report.status, 'resolved');
  const mine = await raw('GET', PATH, undefined, reporter.token);
  assert.equal(mine.items[0].status, 'resolved');
  assert.doesNotMatch(JSON.stringify(mine), /운영 내부 확인 사항/);
  // 처리가 끝난 뒤에도 신고한 사람은 누가 처리했는지, 신고당한 사람은 신고가 있었는지조차 몰라요
  for (const key of ['reviewerId', 'reviewerName', 'resolutionNote', 'reporterId', 'reporterName', 'note', 'version']) assert.ok(!(key in mine.items[0]), key);
  assert.deepEqual(await raw('GET', PATH, undefined, author.token), { status: 200, items: [], next: null });
});

test('계정 신고와 계정 삭제가 겹쳐도 작성자 자료의 삭제 범위를 지킨다', async (t) => {
  const { raw, server, operator, reporter, author, report } = await fixture(t);
  assert.equal((await raw('POST', PATH, { clientId: randomUUID(), kind: 'user', targetUserId: author.user.id,
    reason: 'other', note: '프로필 신고의 상세 내용', consent: true, consentVersion: 1 }, reporter.token)).status, 200);
  assert.equal((await raw('POST', PATH, report, reporter.token)).status, 200);
  assert.equal(server.eraseAccount(author.user.id), true);
  const review = await raw('GET', ADMIN, undefined, operator.token);
  assert.equal(review.items.length, 2);
  assert.ok(review.items.every((item) => item.excerpt === '' && item.note === '' && item.resolutionNote === ''));
  assert.ok(review.items.every((item) => item.targetDeleted && item.targetUserId === null && item.roomId === null && item.messageId === null && item.bodyRev === null));
  const redacted = review.items[0];
  assert.equal((await raw('PATCH', `${ADMIN}/${redacted.id}`, {
    status: 'resolved', version: redacted.version, resolutionNote: '탈퇴 계정의 정보를 다시 넣는 메모',
  }, operator.token)).error?.code, 'report_redacted');
  assert.equal((await raw('PATCH', `${ADMIN}/${redacted.id}`, { status: 'resolved', version: redacted.version }, operator.token)).status, 200);
  assert.equal(server.eraseAccount(reporter.user.id), true);
  assert.deepEqual((await raw('GET', ADMIN, undefined, operator.token)).items, []);
});

test('처리 대기 신고를 운영자에게 알리고, 보존 기한이 지난 완료 신고는 복원 사본에서도 정리한다', async (t) => {
  const day = 86400_000;
  let clock = Date.now();
  const options = { clock: () => clock, reportKeepDays: 3, backupDir: '' };
  const { raw, server, operator, reporter, report } = await fixture(t, options);
  async function fileReport(note) {
    const response = await raw('POST', PATH, { ...report, clientId: randomUUID(), note }, reporter.token);
    assert.equal(response.status, 200);
    return response.report.id;
  }
  const closed = await fileReport('운영자 처리 후 보존할 신고');
  const pending = await fileReport('검토 전 보존할 신고');
  const queue = () => raw('GET', ADMIN, undefined, operator.token);
  assert.equal((await queue()).overdue, 0);
  clock += day;
  assert.equal((await queue()).overdue, 2);
  assert.ok(!Object.hasOwn(await raw('GET', PATH, undefined, reporter.token), 'overdue'));
  assert.equal((await raw('PATCH', `${ADMIN}/${closed}`, { status: 'resolved', version: 1 }, operator.token)).status, 200);
  assert.equal((await queue()).overdue, 1);
  clock += 3 * day - 1;
  server.purge(true);
  assert.ok((await queue()).items.some((item) => item.id === closed));

  const temp = mkdtempSync(join(tmpdir(), 'ohabout-report-restore-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const dbPath = join(temp, 'older.db');
  server.db.prepare('VACUUM INTO ?').run(dbPath);
  clock += 1;
  server.purge(true);
  assert.deepEqual((await queue()).items.map((item) => item.id), [pending]);
  assert.deepEqual((await raw('GET', PATH, undefined, reporter.token)).items.map((item) => item.id), [pending]);
  const restored = createRoomServer({ ...options, dbPath });
  await restored.close();
  assert.deepEqual(restored.db.prepare('SELECT id FROM moderation_reports').all().map((row) => row.id), [pending]);
  restored.db.close();
});

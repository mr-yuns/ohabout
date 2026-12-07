// 내 진행 방식(stage_presets): 본인 것만 읽고 쓰기, 값 검사(이름·단계·작업 흐름·서식), 상한, 지우기와 계정 정리
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { appClient, fileTransport } from './support/client.js';
import { createRoomServer } from '../src/server.js';

let srv, base;
const T = {};
const ID = {};
const P = '/api/me/stage-presets';
before(async () => {
  srv = createRoomServer({ rateLimit: false });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  await call('POST', '/api/signup', { email: 'admin@example.com', name: '관리자', password: 'password-test-1' });
  await call('POST', '/api/signup', { email: 'back@example.com', name: '윤백엔드', password: 'password-test-2' });
  T.admin = (await call('POST', '/api/login', { email: 'admin@example.com', password: 'password-test-1' })).token;
  for (const u of (await call('GET', '/api/admin/users', null, T.admin)).users.filter((u) => u.status === 'pending')) await call('POST', `/api/admin/users/${u.id}`, { status: 'active', orgAdmin: false }, T.admin);
  T.back = (await call('POST', '/api/login', { email: 'back@example.com', password: 'password-test-2' })).token;
  for (const u of (await call('GET', '/api/users?q=', null, T.admin)).users) ID[u.email.split('@')[0]] = u.id;
});
after(() => srv.close());

const call = appClient(rawCall, { files: fileTransport(() => base) });
async function rawCall(method, path, body, token, at = base) {
  const res = await fetch(at + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json()) };
}
const ISSUE = [{ label: '원인 파악', roles: ['프론트', '백엔드'] }, { label: '수정', roles: ['프론트', '백엔드'] }, { label: '검증·완료', roles: ['QA'] }];
const L = (...names) => names.map((label) => ({ label }));

test('저장하고 읽기: 단계는 이름·담당 역할만(id 없음), 작업 흐름·서식, 로그인해야 함', async () => {
  assert.equal((await call('GET', P)).status, 401);
  assert.deepEqual((await call('GET', P, null, T.admin)).presets, []);
  const made = await call('POST', P, { name: '  우리   이슈 ', stages: [{ id: 'plan', ...ISSUE[0] }, ...ISSUE.slice(1)], flow: false, guide: '## 현상\n\n' }, T.admin);
  assert.equal(made.status, 200);
  assert.equal(made.preset.name, '우리 이슈');
  assert.deepEqual(made.preset.stages, ISSUE);
  assert.equal(made.preset.flow, false);
  assert.equal(made.preset.guide, '## 현상');
  assert.ok(made.preset.createdAt && made.preset.updatedAt);
  // 담당 역할을 주지 않은 단계는 이름으로 정한 기본값, 작업 흐름은 주지 않으면 켜짐
  const b = await call('POST', P, { name: '간단', stages: L('기획', 'BE 작업') }, T.admin);
  assert.deepEqual(b.preset.stages, [{ label: '기획', roles: ['기획'] }, { label: 'BE 작업', roles: ['백엔드'] }]);
  assert.equal(b.preset.flow, true);
  assert.equal(b.preset.guide, '');
  assert.equal(b.preset.link, false); // 링크 칸 보이기: 주지 않으면 꺼짐
  assert.equal(made.preset.link, false);
  // 진행 방식의 새 단계 이름은 이름으로 정한 담당 역할이 없음(역할이 저장되지 않은 방의 담당이 바뀌지 않게, 역할은 목록에 적음)
  const bare = await call('POST', P, { name: '이름만', stages: L('원인 파악', '수정', '검증·완료', '기획(기술검토 포함)') }, T.admin);
  assert.deepEqual(bare.preset.stages.map((s) => s.roles), [[], [], [], []]);
  await call('DELETE', `${P}/${bare.preset.id}`, null, T.admin);
  const list = (await call('GET', P, null, T.admin)).presets;
  assert.deepEqual(list.map((p) => p.name), ['우리 이슈', '간단']);
  // DB 에는 id 없는 단계 JSON
  assert.equal(srv.db.prepare('SELECT stages FROM stage_presets WHERE id = ?').get(made.preset.id).stages, JSON.stringify(ISSUE));
  T.issue = made.preset.id;
  T.simple = b.preset.id;
});

test('나만: 남의 방식은 목록에 없고, 고치기·지우기는 404', async () => {
  assert.deepEqual((await call('GET', P, null, T.back)).presets, []);
  const patched = await call('PATCH', `${P}/${T.issue}`, { name: '가로채기' }, T.back);
  assert.deepEqual([patched.status, patched.error.code], [404, 'no_preset']);
  const removed = await call('DELETE', `${P}/${T.issue}`, null, T.back);
  assert.deepEqual([removed.status, removed.error.code], [404, 'no_preset']);
  assert.equal((await call('GET', P, null, T.admin)).presets.find((p) => p.id === T.issue).name, '우리 이슈');
  // 다른 사람은 같은 이름을 따로 쓸 수 있음
  assert.equal((await call('POST', P, { name: '우리 이슈', stages: L('가', '나') }, T.back)).status, 200);
  assert.equal((await call('PATCH', `${P}/999999`, { name: 'x' }, T.admin)).status, 404);
});

test('값 검사: 이름 1~30자·겹침 불가(대소문자 무시), 단계는 방의 단계 규칙, 작업 흐름은 불리언, 서식은 글자 100,000자', async () => {
  const bad = async (body, code, status = 400) => {
    const r = await call('POST', P, body, T.admin);
    assert.deepEqual([r.status, r.error?.code], [status, code], JSON.stringify(body).slice(0, 80));
  };
  await bad({ name: '', stages: L('가', '나') }, 'bad_name');
  await bad({ name: '​ ', stages: L('가', '나') }, 'bad_name');
  await bad({ stages: L('가', '나') }, 'bad_name');
  await bad({ name: '가'.repeat(31), stages: L('가', '나') }, 'bad_name');
  await bad({ name: ' 우리 이슈 ', stages: L('가', '나') }, 'preset_exists', 409);
  await bad({ name: 'Bug', stages: L('가') }, 'bad_stages');
  await bad({ name: 'Bug', stages: L(...Array.from({ length: 13 }, (_, i) => `단계${i}`)) }, 'bad_stages');
  await bad({ name: 'Bug', stages: L('가', '가') }, 'bad_stages');
  await bad({ name: 'Bug', stages: [{ label: '가', roles: ['a', 'b', 'c', 'd', 'e', 'f'] }, { label: '나' }] }, 'bad_stages');
  await bad({ name: 'Bug' }, 'bad_stages');
  await bad({ name: 'Bug', stages: L('가', '나'), flow: 'yes' }, 'bad_flow');
  await bad({ name: 'Bug', stages: L('가', '나'), guide: 3 }, 'bad_guide');
  await bad({ name: 'Bug', stages: L('가', '나'), link: 'yes' }, 'bad_link');
  await bad({ name: 'Bug', stages: L('가', '나'), guide: '가'.repeat(100001) }, 'bad_guide');
  assert.equal((await call('POST', P, { name: '가'.repeat(30), stages: L('가', '나'), guide: '가'.repeat(100000) }, T.admin)).status, 200);
  // 대소문자만 다른 이름
  assert.equal((await call('POST', P, { name: 'Team Way', stages: L('가', '나') }, T.admin)).status, 200);
  await bad({ name: 'team way', stages: L('가', '나') }, 'preset_exists', 409);
});

test('고치기: 준 항목만 바꾸고, 이름 겹침은 자기 자신 빼고 막음', async () => {
  const renamed = await call('PATCH', `${P}/${T.simple}`, { name: '간단한 방식' }, T.admin);
  assert.equal(renamed.status, 200);
  assert.equal(renamed.preset.name, '간단한 방식');
  assert.deepEqual(renamed.preset.stages, [{ label: '기획', roles: ['기획'] }, { label: 'BE 작업', roles: ['백엔드'] }]);
  assert.equal((await call('PATCH', `${P}/${T.simple}`, { name: '간단한 방식' }, T.admin)).status, 200); // 자기 이름 그대로
  assert.equal((await call('PATCH', `${P}/${T.simple}`, { name: '우리 이슈' }, T.admin)).error.code, 'preset_exists');
  // 덮어쓰기(이름 없이 단계·흐름·서식·링크 칸)
  const over = await call('PATCH', `${P}/${T.simple}`, { stages: ISSUE, flow: false, guide: '서식', link: true }, T.admin);
  assert.deepEqual([over.preset.name, over.preset.stages, over.preset.flow, over.preset.guide, over.preset.link], ['간단한 방식', ISSUE, false, '서식', true]);
  assert.equal((await call('PATCH', `${P}/${T.simple}`, { name: '간단한 방식' }, T.admin)).preset.link, true); // 주지 않은 항목은 그대로
  assert.equal((await call('PATCH', `${P}/${T.simple}`, { stages: L('가') }, T.admin)).error.code, 'bad_stages');
  assert.equal((await call('PATCH', `${P}/${T.simple}`, { flow: null }, T.admin)).error.code, 'bad_flow');
});

test('한 사람 20개까지: 넘으면 거절, 지우면 다시 저장할 수 있음', async () => {
  const have = (await call('GET', P, null, T.admin)).presets.length;
  for (let i = have; i < 20; i++) assert.equal((await call('POST', P, { name: `방식 ${i}`, stages: L('가', '나') }, T.admin)).status, 200);
  const over = await call('POST', P, { name: '하나 더', stages: L('가', '나') }, T.admin);
  assert.deepEqual([over.status, over.error.code], [400, 'too_many_presets']);
  // 다른 사람의 개수와는 따로
  assert.equal((await call('POST', P, { name: '하나 더', stages: L('가', '나') }, T.back)).status, 200);
  const del = await call('DELETE', `${P}/${T.simple}`, null, T.admin);
  assert.deepEqual([del.status, del.ok], [200, true]);
  assert.equal((await call('DELETE', `${P}/${T.simple}`, null, T.admin)).status, 404); // 이미 지움
  assert.equal((await call('POST', P, { name: '하나 더', stages: L('가', '나') }, T.admin)).status, 200);
  assert.equal((await call('GET', P, null, T.admin)).presets.length, 20);
});

test('계정 정리: 사용자 줄이 지워지면 그 사람의 방식도 함께 지워짐', async () => {
  const n = () => srv.db.prepare('SELECT COUNT(*) AS n FROM stage_presets WHERE user_id = ?').get(ID.back).n;
  assert.ok(n() > 0);
  // 사용자를 지우는 화면은 아직 없습니다. 지우게 되면 다른 표의 참조를 먼저 지운 뒤 사용자 줄을 지우고, 방식은 ON DELETE CASCADE 로 함께 지워집니다.
  // 사용자 줄을 가리키는 다른 표의 줄을 먼저 지웁니다(내 방식 표는 빼고).
  const tables = srv.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name);
  for (const t of tables) {
    if (t === 'stage_presets') continue;
    for (const fk of srv.db.prepare(`PRAGMA foreign_key_list(${t})`).all()) if (fk.table === 'users') srv.db.prepare(`DELETE FROM ${t} WHERE ${fk.from} = ?`).run(ID.back);
  }
  srv.db.prepare('DELETE FROM users WHERE id = ?').run(ID.back);
  assert.equal(n(), 0);
});

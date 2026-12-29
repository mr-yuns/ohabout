// 개선 요청 시험: 보내기·검증, 서버 관리자 전용 목록·상태·삭제, 첨부(형식·서명·크기·개수·경로 조작·남의 요청), 하루 한도, 알림
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { appClient, fileTransport } from './support/client.js';
import { createRoomServer } from '../src/server.js';

let srv, base, dir;
const T = {};
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(120, 7)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 3)]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), Buffer.alloc(40, 1)]);
const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(40, 2)]);
const TEXT = Buffer.from('<html><script>alert(1)</script></html>');

const call = appClient(rawCall, { files: fileTransport(() => base) });
async function rawCall(method, path, body, token, at = base) {
  const res = await fetch(at + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json()) };
}
const hdr = (token) => ({ 'X-Room-Proto': '3', Authorization: `Bearer ${token}` });
// 첨부 올리기: 이름은 앱이 하듯 X-File-Name 헤더(URL 인코딩)로 보냅니다.
async function up(token, id, name, bytes) {
  const res = await fetch(`${base}/api/feedback/${id}/files`, { method: 'POST', headers: { ...hdr(token), 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(name) }, body: bytes });
  return { status: res.status, ...(await res.json()) };
}
const get = (token, id, fileId) => fetch(`${base}/api/feedback/${id}/files/${fileId}`, { headers: hdr(token) });
const send = (token, extra = {}) => call('POST', '/api/feedback', { kind: 'request', title: '제목', body: '원하는 것: 다크 모드', appVersion: '0.5.3', os: 'macOS 15.1', ...extra }, token);

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ohabout-feedback-test-'));
  srv = createRoomServer({ dbPath: join(dir, 'rooms.db'), rateLimit: false, limits: { feedbackPerDay: 100, feedbackFileMax: 4096 } });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  await call('POST', '/api/signup', { email: 'admin@example.com', name: '관리자', password: 'password-test-1' });
  for (const [email, name] of [['a@example.com', '가나'], ['b@example.com', '다라']]) await call('POST', '/api/signup', { email, name, password: 'password-test-2' });
  T.admin = (await call('POST', '/api/login', { email: 'admin@example.com', password: 'password-test-1' })).token;
  const pending = (await call('GET', '/api/admin/users', null, T.admin)).users.filter((u) => u.status === 'pending');
  await call('POST', `/api/admin/users/${pending.find((u) => u.email === 'a@example.com').id}`, { status: 'active', orgAdmin: true }, T.admin);
  T.a = (await call('POST', '/api/login', { email: 'a@example.com', password: 'password-test-2' })).token;
  await rawCall('PATCH', `/api/org/users/${pending.find((u) => u.email === 'b@example.com').id}`, { status: 'active', spaceKeys: [] }, T.a);
  T.b = (await call('POST', '/api/login', { email: 'b@example.com', password: 'password-test-2' })).token;
});
after(async () => { await srv.close(); rmSync(dir, { recursive: true, force: true }); });

test('보내기: 로그인한 사람이 보내면 번호를 받고, 내용은 평문으로 저장되며, 보낸 사람·버전이 함께 남음', async () => {
  const r = await send(T.a, { kind: 'issue', title: '  멈춰요  ', body: '어떤 일이 있었나요: 멈춤\n\n다시 해 보는 순서:\n1. 열기' });
  assert.equal(r.status, 200);
  assert.ok(Number.isInteger(r.id));
  const row = srv.db.prepare('SELECT * FROM feedback WHERE id = ?').get(r.id);
  assert.equal(row.kind, 'issue');
  assert.equal(row.title, '멈춰요');
  assert.equal(row.body, '어떤 일이 있었나요: 멈춤\n\n다시 해 보는 순서:\n1. 열기');
  assert.equal(row.app_version, '0.5.3');
  assert.equal(row.os, 'macOS 15.1');
  assert.equal(row.status, 'new');
  assert.equal((await call('POST', '/api/feedback', { kind: 'request', title: 'x', body: 'y' })).status, 401);
});

test('보내기 검증: 종류·제목(80자)·내용(5,000자)·빈 값을 서버가 거절', async () => {
  assert.equal((await send(T.a, { kind: 'bug' })).error.code, 'bad_kind');
  assert.equal((await send(T.a, { title: '   ' })).error.code, 'empty_title');
  assert.equal((await send(T.a, { title: 'ㅇ'.repeat(81) })).error.code, 'title_too_long');
  assert.equal((await send(T.a, { title: 'ㅇ'.repeat(80) })).status, 200);
  assert.equal((await send(T.a, { body: ' \n ' })).error.code, 'empty_body');
  assert.equal((await send(T.a, { body: 'ㅇ'.repeat(5001) })).error.code, 'body_too_long');
  assert.equal((await send(T.a, { body: 'ㅇ'.repeat(5000) })).status, 200);
  assert.equal((await send(T.a, { title: 123 })).error.code, 'empty_title');
  // 버전·OS 는 모양이 맞지 않으면 비우고, 위험한 글자는 지웁니다.
  const r = await send(T.a, { appVersion: '<script>', os: 'mac<b>OS</b>\n15' });
  const row = srv.db.prepare('SELECT * FROM feedback WHERE id = ?').get(r.id);
  assert.equal(row.app_version, '');
  assert.equal(row.os, 'macbOSb15');
});

test('목록·상태·삭제는 서버 관리자만 할 수 있음', async () => {
  const r = await send(T.a, { title: '권한 시험' });
  assert.equal((await call('GET', '/api/feedback', null, T.a)).status, 403);
  assert.equal((await call('PATCH', `/api/feedback/${r.id}`, { status: 'seen' }, T.a)).status, 403);
  assert.equal((await call('DELETE', `/api/feedback/${r.id}`, null, T.a)).status, 403);
  const list = await call('GET', '/api/feedback', null, T.admin);
  assert.equal(list.status, 200);
  const mine = list.items.find((x) => x.id === r.id);
  assert.equal(mine.title, '권한 시험');
  assert.equal(mine.user.name, '가나');
  assert.equal(mine.user.email, 'a@example.com');
  assert.equal(mine.status, 'new');
  assert.equal(list.items[0].id, r.id, '최근 것부터');
  assert.equal((await call('PATCH', `/api/feedback/${r.id}`, { status: 'bad' }, T.admin)).error.code, 'bad_status');
  assert.equal((await call('PATCH', '/api/feedback/999999', { status: 'seen' }, T.admin)).status, 404);
  for (const status of ['seen', 'done', 'new']) assert.equal((await call('PATCH', `/api/feedback/${r.id}`, { status }, T.admin)).item.status, status);
  assert.equal((await call('DELETE', '/api/feedback/999999', null, T.admin)).status, 404);
  assert.equal((await call('DELETE', `/api/feedback/${r.id}`, null, T.admin)).status, 200);
  assert.equal((await call('GET', '/api/feedback', null, T.admin)).items.some((x) => x.id === r.id), false);
});

test('목록은 쪽으로 나뉨: next 로 이어서 받고 같은 글이 겹치지 않음', async () => {
  for (let i = 0; i < 52; i++) await send(T.b, { title: `쪽 ${i}` });
  const first = await call('GET', '/api/feedback', null, T.admin);
  assert.equal(first.items.length, 50);
  assert.ok(first.next);
  const second = await call('GET', `/api/feedback?before=${first.next}`, null, T.admin);
  assert.ok(second.items.length >= 1);
  assert.ok(second.items.every((x) => x.id < first.next));
  assert.equal(new Set([...first.items, ...second.items].map((x) => x.id)).size, first.items.length + second.items.length);
});

test('목록: 상태로 물으면 뒤쪽에 있어도 그 상태의 의견만 받음(앱의 새 것만)', async () => {
  const old = await send(T.b, { title: '오래된 새 의견' });
  for (let i = 0; i < 51; i++) { const r = await send(T.admin, { title: `읽은 것 ${i}` }); await call('PATCH', `/api/feedback/${r.id}`, { status: 'seen' }, T.admin); }
  assert.equal((await call('GET', '/api/feedback', null, T.admin)).items.some((x) => x.id === old.id), false);
  const fresh = await call('GET', '/api/feedback?status=new', null, T.admin);
  assert.ok(fresh.items.some((x) => x.id === old.id));
  assert.ok(fresh.items.every((x) => x.status === 'new'));
  assert.equal((await call('GET', '/api/feedback?status=all', null, T.admin)).status, 400);
});

test('첨부: 작성자만 올리고, 서버 관리자와 작성자만 받으며, 남의 요청에는 붙일 수 없음', async () => {
  const { id } = await send(T.a, { title: '첨부' });
  const png = await up(T.a, id, '화면 캡처.png', PNG);
  assert.equal(png.status, 200);
  assert.equal(png.file.mime, 'image/png');
  assert.equal(png.file.name, '화면 캡처.png');
  assert.equal(png.file.size, PNG.length);
  assert.equal((await up(T.a, id, 'clip.mp4', MP4)).file.mime, 'video/mp4');
  assert.equal((await up(T.a, id, 'clip.WEBM', WEBM)).file.mime, 'video/webm');
  assert.equal((await up(T.a, id, 'photo.jpeg', JPG)).file.mime, 'image/jpeg');
  // 남이 붙이기: 관리자도 안 됨, 다른 사람도 안 됨(요청이 있는지도 알려 주지 않음)
  assert.equal((await up(T.b, id, 'x.png', PNG)).status, 404);
  assert.equal((await up(T.admin, id, 'x.png', PNG)).status, 404);
  assert.equal((await up(T.a, 999999, 'x.png', PNG)).status, 404);
  assert.equal((await fetch(`${base}/api/feedback/${id}/files`, { method: 'POST', body: PNG, headers: { 'X-File-Name': 'x.png' } })).status, 401);
  // 받기: 작성자와 관리자는 같은 바이트, 다른 사람은 404
  for (const token of [T.a, T.admin]) {
    const res = await get(token, id, png.file.id);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/png');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.match(res.headers.get('content-disposition'), /^attachment; filename\*=UTF-8''/);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), PNG);
  }
  assert.equal((await get(T.b, id, png.file.id)).status, 404);
  assert.equal((await fetch(`${base}/api/feedback/${id}/files/${png.file.id}`)).status, 401);
  // 다른 요청 번호로 이 파일을 받을 수 없음
  const other = await send(T.a, { title: '다른 요청' });
  assert.equal((await get(T.a, other.id, png.file.id)).status, 404);
  assert.equal((await get(T.admin, id, '..')).status, 404);
  assert.equal((await get(T.admin, id, 'nope')).status, 404);
  // 관리자 목록에 첨부가 보임
  const item = (await call('GET', '/api/feedback', null, T.admin)).items.find((x) => x.id === id);
  assert.deepEqual(item.files.map((f) => f.name).sort(), ['clip.WEBM', 'clip.mp4', 'photo.jpeg', '화면 캡처.png']);
});

test('첨부 형식: 허용 밖 확장자·내용이 확장자와 다른 파일(앞부분 서명)을 거절하고 남기지 않음', async () => {
  const { id } = await send(T.a, { title: '형식' });
  assert.equal((await up(T.a, id, 'run.exe', PNG)).error.code, 'bad_type');
  assert.equal((await up(T.a, id, 'page.html', TEXT)).error.code, 'bad_type');
  assert.equal((await up(T.a, id, 'noext', PNG)).error.code, 'bad_type');
  assert.equal((await up(T.a, id, '.png', PNG)).error.code, 'bad_type');
  assert.equal((await up(T.a, id, 'fake.png', TEXT)).error.code, 'bad_type', '이름만 png 인 HTML');
  assert.equal((await up(T.a, id, 'fake.mp4', PNG)).error.code, 'bad_type', '그림을 동영상 이름으로');
  assert.equal((await up(T.a, id, 'fake.webm', MP4)).error.code, 'bad_type');
  assert.equal((await up(T.a, id, 'tiny.png', Buffer.from([0x89, 0x50]))).error.code, 'bad_type', '서명보다 짧은 파일');
  assert.equal((await up(T.a, id, 'empty.png', Buffer.alloc(0))).error.code, 'empty');
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM feedback_files WHERE feedback_id = ?').get(id).n, 0);
  assert.deepEqual(existsSync(join(dir, 'feedback', String(id))) ? readdirSync(join(dir, 'feedback', String(id))) : [], []);
  assert.deepEqual(readdirSync(join(dir, 'files', '.tmp')), [], '받다 만 파일이 남지 않음');
});

test('첨부 이름 정리: 경로 조작·제어 문자·긴 이름이 저장 경로에 영향을 주지 않음', async () => {
  const { id } = await send(T.a, { title: '이름' });
  for (const name of ['../../../etc/evil.png', '..\\..\\win.png', '%2e%2e%2fescape.png', 'a‮gnp.png']) {
    const r = await up(T.a, id, name, PNG);
    assert.equal(r.status, 200, name);
    assert.ok(!/[\\/]/.test(r.file.name) && !/[‮]/.test(r.file.name), r.file.name);
    // 디스크의 이름은 서버가 만든 번호입니다(올린 이름과 무관).
    assert.ok(existsSync(join(dir, 'feedback', String(id), r.file.id)));
  }
  assert.equal(existsSync(join(dir, 'evil.png')), false);
  assert.equal(existsSync(join(dir, 'feedback', 'evil.png')), false);
  assert.deepEqual(readdirSync(join(dir, 'feedback', String(id))).every((n) => /^[0-9a-f]{32}$/.test(n)), true);
  const names = srv.db.prepare('SELECT name FROM feedback_files WHERE feedback_id = ?').all(id).map((r) => r.name);
  assert.ok(names.includes('evil.png') && names.includes('win.png'));
});

test('첨부 크기: 알린 크기·실제 크기가 한도(이 시험에서는 4KB)를 넘으면 413 이고 남지 않음', async () => {
  const { id } = await send(T.a, { title: '크기' });
  const big = Buffer.concat([PNG, Buffer.alloc(5000, 1)]);
  assert.equal((await up(T.a, id, 'big.png', big)).status, 413);
  // 크기를 알리지 않고(chunked) 보내도 받는 도중 한도를 넘으면 그만 받습니다.
  const status = await new Promise((resolve, reject) => {
    const req = http.request(`${base}/api/feedback/${id}/files`, { method: 'POST', headers: { ...hdr(T.a), 'X-File-Name': 'chunk.png', 'Transfer-Encoding': 'chunked' } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('error', reject);
    req.write(PNG);
    req.write(Buffer.alloc(3000, 2));
    req.write(Buffer.alloc(3000, 2));
    req.end();
  });
  assert.equal(status, 413);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM feedback_files WHERE feedback_id = ?').get(id).n, 0);
  assert.deepEqual(readdirSync(join(dir, 'files', '.tmp')), []);
  assert.equal((await up(T.a, id, 'ok.png', PNG)).status, 200, '한도 안의 파일은 올라감');
});

test('첨부 개수: 한 요청에 5개까지, 여섯 번째는 거절', async () => {
  const { id } = await send(T.a, { title: '개수' });
  for (let i = 0; i < 5; i++) assert.equal((await up(T.a, id, `p${i}.png`, PNG)).status, 200);
  const sixth = await up(T.a, id, 'p5.png', PNG);
  assert.equal(sixth.status, 409);
  assert.equal(sixth.error.code, 'too_many_files');
  // 동시에 올려도 5개를 넘지 않음
  const racing = await send(T.a, { title: '동시' });
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => up(T.a, racing.id, `r${i}.png`, PNG)));
  assert.equal(results.filter((r) => r.status === 200).length, 5);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM feedback_files WHERE feedback_id = ?').get(racing.id).n, 5);
});

test('지우기: 요청과 첨부 파일(디스크)이 함께 사라지고 받기도 막힘', async () => {
  const { id } = await send(T.a, { title: '지울 것' });
  const f = (await up(T.a, id, 'gone.png', PNG)).file;
  assert.ok(existsSync(join(dir, 'feedback', String(id), f.id)));
  assert.equal((await call('DELETE', `/api/feedback/${id}`, null, T.admin)).status, 200);
  assert.equal(existsSync(join(dir, 'feedback', String(id))), false);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM feedback_files WHERE feedback_id = ?').get(id).n, 0);
  assert.equal((await get(T.admin, id, f.id)).status, 404);
  assert.equal((await up(T.a, id, 'late.png', PNG)).status, 404);
});

test('새 요청이 오면 서버 관리자에게만 알림이 감', async () => {
  const open = (token) => new Promise((resolve) => {
    const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
    s.events = [];
    s.on('message', (raw) => { const m = JSON.parse(raw); s.events.push(m); if (m.type === 'hello') resolve(s); });
    s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: 3 })));
  });
  const [sa, sb] = [await open(T.admin), await open(T.b)];
  await send(T.a, { title: '알림' });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(sa.events.filter((m) => m.type === 'notify' && m.kind === 'feedback').length, 1);
  assert.equal(sa.events.find((m) => m.kind === 'feedback').from, '가나');
  assert.equal(sb.events.some((m) => m.kind === 'feedback'), false);
  sa.close(); sb.close();
});

test('하루 한도: 한 사람이 하루에 보낼 수 있는 수를 넘으면 429(다른 사람은 영향 없음)', async () => {
  const s2 = createRoomServer({ rateLimit: false, limits: { feedbackPerDay: 3 } });
  await new Promise((r) => s2.server.listen(0, '127.0.0.1', r));
  const b2 = `http://127.0.0.1:${s2.server.address().port}`;
  try {
    const c = appClient((m, p, b, t) => rawCall(m, p, b, t, b2), {});
    await c('POST', '/api/signup', { email: 'admin@example.com', name: '관리자', password: 'password-test-1' });
    await c('POST', '/api/signup', { email: 'u@example.com', name: '유저', password: 'password-test-2' });
    const admin = (await c('POST', '/api/login', { email: 'admin@example.com', password: 'password-test-1' })).token;
    for (const u of (await c('GET', '/api/admin/users', null, admin)).users.filter((u) => u.status === 'pending')) await c('POST', `/api/admin/users/${u.id}`, { status: 'active', orgAdmin: false }, admin);
    const user = (await c('POST', '/api/login', { email: 'u@example.com', password: 'password-test-2' })).token;
    const body = { kind: 'request', title: '한도', body: '내용' };
    for (let i = 0; i < 3; i++) assert.equal((await c('POST', '/api/feedback', body, user)).status, 200);
    const over = await c('POST', '/api/feedback', body, user);
    assert.equal(over.status, 429);
    assert.equal(over.error.code, 'feedback_limited');
    assert.equal((await c('POST', '/api/feedback', body, admin)).status, 200);
    // 24시간이 지난 요청은 세지 않음
    s2.db.prepare('UPDATE feedback SET created_at = ? WHERE user_id != 1').run(new Date(Date.now() - 25 * 3600e3).toISOString());
    assert.equal((await c('POST', '/api/feedback', body, user)).status, 200);
  } finally {
    await s2.close();
  }
});

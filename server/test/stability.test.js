// 안정화 1단계(서버·운영) 시험: 상태 확인과 스스로 끝내기, 디스크 여유 방어, 트랜잭션, 소켓 처리기의 오류,
// 받았다는 확인의 판 번호(X-Room-Ack), 판정 글의 받을 사람, 개선 요청 첨부의 상한과 정리, 요청 로그, 백업 날짜.
// DB 오류는 시험 DB 에 트리거(RAISE)나 page 상한(max_page_count)을 걸어 일부러 냅니다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { appClient, fileTransport, openSocket, PROTO, ACK } from './support/client.js';
import { backupDay, createRoomServer, errorBurst, maskPath } from '../src/server.js';

const HEALTHCHECK = fileURLToPath(new URL('../src/healthcheck.js', import.meta.url));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const dirs = [];
const servers = [];
after(async () => {
  for (const s of servers) await s.close().catch(() => {});
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

// 서버 한 대와 두 사람(가온: 관리자, 나래)이 있는 비공개 방을 만듭니다.
async function boot(options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-stab-'));
  dirs.push(dir);
  const srv = createRoomServer({ dbPath: join(dir, 'rooms.db'), rateLimit: false, backupDir: '', ...options });
  servers.push(srv);
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const port = srv.server.address().port;
  const base = `http://127.0.0.1:${port}`;
  const raw = async (method, path, body, token, headers = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, 'X-Room-Ack': ACK, ...headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, ...JSON.parse((await res.text()) || '{}') };
  };
  const call = appClient(raw, { files: fileTransport(() => base), store: true });
  const P = {};
  const join_ = async (key, name) => {
    const email = `${key}@example.com`;
    const { user } = await call('POST', '/api/signup', { email, name, password: 'password-test-1' });
    if (!P.b && P.a) assert.equal((await call('POST', `/api/admin/users/${user.id}`, { status: 'active' }, P.a.token)).status, 200);
    if (P.b) assert.equal((await raw('PATCH', `/api/org/users/${user.id}`, { status: 'active' }, P.b.token)).status, 200);
    const out = await call('POST', '/api/login', { email, password: 'password-test-1' });
    assert.equal(out.status, 200, out.error?.message);
    P[key] = { id: out.user.id, token: out.token };
  };
  await join_('a', '가온');
  await join_('b', '나래');
  const room = (await call('POST', '/api/rooms', { title: '안정화 방', visibility: 'private', role: '기획', ai: 'claude', invite: [{ userId: P.b.id }] }, P.a.token)).room.id;
  await call('POST', `/api/rooms/${room}/join`, { role: '개발', ai: 'claude' }, P.b.token);
  await call.syncAll();
  return { srv, dir, port, base, raw, call, P, room, join: join_ };
}
// console.error·console.log 로 나간 줄을 모읍니다(시험 출력에 섞이지 않게).
function capture() {
  const lines = [];
  const orig = { error: console.error, log: console.log };
  console.error = (...a) => lines.push(a.map(String).join(' '));
  console.log = (...a) => lines.push(a.map(String).join(' '));
  return { lines, json: () => lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean), restore: () => Object.assign(console, orig) };
}
const health = async (t) => (await fetch(`${t.base}/api/health`)).json();
// 서버가 같은 프로세스에서 돌므로 기다리는 동안 이벤트 루프를 막지 않게 비동기로 부릅니다.
const runHealthcheck = (port, extraEnv = {}) => new Promise((resolve) => {
  execFile(process.execPath, ['--no-warnings', HEALTHCHECK], { env: { ...process.env, PORT: String(port), ROOM_TLS_CERT: '', PUBLIC_URL: '', ALLOWED_HOSTS: '', ...extraEnv }, encoding: 'utf8' }, (e, stdout, stderr) => resolve({ status: e ? e.code : 0, stderr }));
});

test('S3b 상태 확인: ALLOWED_HOSTS 를 정한 서버에도 컨테이너 HEALTHCHECK 가 그 이름으로 물어 통과한다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-stab-'));
  dirs.push(dir);
  const srv = createRoomServer({ dbPath: join(dir, 'rooms.db'), rateLimit: false, backupDir: '', allowedHosts: ['room.example.test'] });
  servers.push(srv);
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const port = srv.server.address().port;
  assert.equal((await runHealthcheck(port)).status, 1, '이름 없이 물으면 421 이라 실패');
  assert.equal((await runHealthcheck(port, { PUBLIC_URL: 'https://room.example.test' })).status, 0);
  assert.equal((await runHealthcheck(port, { ALLOWED_HOSTS: 'room.example.test, other.example.test' })).status, 0);
});

test('S3 상태 확인: DB 에 쓰지 못하면 healthy:false 와 이유 코드(ok 는 방 서버 표시라 그대로 true), 컨테이너 HEALTHCHECK 도 실패', async () => {
  const t = await boot();
  let h = await health(t);
  assert.equal(h.ok, true);
  assert.equal(h.healthy, true);
  assert.ok(!h.problems.includes('db_write_failed'));
  assert.equal((await runHealthcheck(t.port)).status, 0);
  t.srv.db.exec("CREATE TRIGGER fail_probe_u BEFORE UPDATE ON health_probe BEGIN SELECT RAISE(ABORT, 'probe'); END; CREATE TRIGGER fail_probe_i BEFORE INSERT ON health_probe BEGIN SELECT RAISE(ABORT, 'probe'); END;");
  h = await health(t);
  assert.equal(h.ok, true, '앱이 방 서버로 알아보는 값은 그대로');
  assert.equal(h.healthy, false);
  assert.ok(h.problems.includes('db_write_failed'));
  assert.equal((await t.raw('GET', '/api/admin/health', null, t.P.a.token)).warnings.find((w) => w.code === 'db_write_failed').level, 'error');
  const r = await runHealthcheck(t.port);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /db_write_failed/);
  t.srv.db.exec('DROP TRIGGER fail_probe_u; DROP TRIGGER fail_probe_i;');
  assert.equal((await health(t)).healthy, true);
});

test('S3 스스로 끝내기: DB 쓰기 확인이 연달아 실패하면 onFatal 을 부름(한두 번 실패는 넘김), 처리 못 한 오류가 1분에 5번이면 끝냄', async () => {
  const reasons = [];
  const out = capture();
  const t = await boot({ watchMs: 20, watchFails: 3, onFatal: (why) => reasons.push(why) });
  t.srv.db.exec("CREATE TRIGGER fail_probe BEFORE UPDATE ON health_probe BEGIN SELECT RAISE(ABORT, 'probe'); END;");
  t.srv.probeDb(); // 첫 줄은 INSERT 라 트리거에 걸리지 않음. 이 뒤로는 모두 UPDATE
  for (let i = 0; i < 50 && !reasons.length; i += 1) await wait(20);
  out.restore();
  assert.deepEqual(reasons.slice(0, 1), ['db_write_failed']);
  assert.ok(out.json().filter((l) => l.msg === 'db_probe_failed').length >= 3);
  t.srv.db.exec('DROP TRIGGER fail_probe');
  // 처리하지 못한 오류: 1분 안에 5번째에서 true
  const burst = errorBurst(5, 60e3);
  assert.deepEqual([1, 2, 3, 4].map((i) => burst(i * 1000)), [false, false, false, false]);
  assert.equal(burst(5000), true);
  const slow = errorBurst(5, 60e3);
  assert.deepEqual([0, 70e3, 140e3, 210e3, 280e3].map((at) => slow(at)), [false, false, false, false, false], '드문드문 나면 끝내지 않음');
});

test('S3 스스로 끝내기: 디스크가 가득 차서 쓰지 못할 때는 끝내지 않고 버팀(다시 띄워도 낫지 않음)', async () => {
  const reasons = [];
  const out = capture();
  const t = await boot({ watchMs: 20, watchFails: 3, onFatal: (why) => reasons.push(why), limits: { minFreeBytes: Number.MAX_SAFE_INTEGER } });
  t.srv.db.exec("CREATE TRIGGER fail_probe BEFORE UPDATE ON health_probe BEGIN SELECT RAISE(ABORT, 'probe'); END;");
  t.srv.probeDb();
  // 감시가 세 번 실패할 때까지 기다립니다(정한 시간만 기다리면 부하가 걸린 러너에서 그사이 한두 번만 돌 수 있음). 끝낼 상황이면 세 번째 실패에서 onFatal 을 부릅니다.
  const probeFails = () => out.json().filter((l) => l.msg === 'db_probe_failed').length;
  for (let i = 0; i < 250 && probeFails() < 3; i += 1) await wait(20);
  out.restore();
  t.srv.db.exec('DROP TRIGGER fail_probe');
  assert.deepEqual(reasons, []);
  const lines = out.json().filter((l) => l.msg === 'db_probe_failed');
  assert.ok(lines.length >= 3 && lines.every((l) => l.disk_full === true), '디스크 가득으로 남김');
});

test('S7 디스크 여유: 기준보다 적으면 글·판정은 507(disk_full)로 거절하고 health 에 알림. DB 가 가득 차서 쓰지 못한 오류(SQLITE_FULL)도 500 대신 507', async () => {
  const out = capture();
  const t = await boot({ limits: { minFreeBytes: Number.MAX_SAFE_INTEGER } });
  const r = await t.call('POST', `/api/rooms/${t.room}/messages`, { body: '디스크가 찼을 때' }, t.P.a.token);
  out.restore();
  assert.equal(r.status, 507);
  assert.equal(r.error.code, 'disk_full');
  const h = await health(t);
  assert.ok(h.problems.includes('disk_full'));
  assert.equal(h.healthy, true, '디스크 여유는 다시 띄워도 낫지 않아 healthy 를 내리지 않음');
  assert.equal(t.srv.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE kind = 'chat'").get().n, 0);

  const u = await boot();
  const before = u.srv.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n;
  u.srv.db.exec('PRAGMA max_page_count = 1'); // 지금 크기보다 커질 수 없게(SQLite 가 SQLITE_FULL 로 거절)
  const log = capture();
  const full = await u.call('POST', `/api/rooms/${u.room}/messages`, { body: '가'.repeat(15000) }, u.P.a.token);
  log.restore();
  u.srv.db.exec('PRAGMA max_page_count = 1073741823');
  assert.equal(full.status, 507, JSON.stringify(full));
  assert.equal(full.error.code, 'disk_full');
  assert.equal(u.srv.db.prepare('SELECT COUNT(*) AS n FROM messages').get().n, before);
});

test('S9 트랜잭션: 글을 쓰다 판정 요청에서 실패하면 글도 남지 않고 소켓 알림도 가지 않음, 나가기가 중간에 실패하면 그대로 구성원', async () => {
  const t = await boot();
  const { call, P, room, srv } = t;
  const question = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'question', body: '판정이 필요한 질문', targetUserId: P.b.id, meta: { needsDecision: true } }, P.a.token)).messages[0];
  const sa = await openSocket(WebSocket, t.base, P.a.token);
  const count = () => srv.db.prepare('SELECT COUNT(*) AS n FROM messages WHERE room_id = ?').get(room).n;
  const n0 = count();
  srv.db.exec("CREATE TRIGGER fail_request BEFORE INSERT ON messages WHEN NEW.kind = 'decision_request' BEGIN SELECT RAISE(ABORT, 'request'); END;");
  const out = capture();
  const failed = await call('POST', `/api/rooms/${room}/messages`, { body: '직접 단 답', threadId: question.id }, P.b.token);
  await wait(80);
  out.restore();
  assert.equal(failed.status, 500);
  assert.equal(count(), n0, '답 글도 되돌림');
  assert.ok(!sa.events.some((e) => e.event === 'message.created' && e.data?.threadId === question.id), '되돌린 글을 알리지 않음');
  const line = out.json().find((l) => l.msg === 'request' && l.status === 500);
  assert.equal(line.path, '/api/rooms/:n/messages');
  assert.equal(line.err.code, 'ERR_SQLITE_ERROR');
  srv.db.exec('DROP TRIGGER fail_request');
  const ok = await call('POST', `/api/rooms/${room}/messages`, { body: '직접 단 답', threadId: question.id }, P.b.token);
  assert.deepEqual(ok.messages.map((m) => m.kind), ['chat', 'decision_request']);
  const request = ok.messages[1];
  await wait(50);
  assert.ok(sa.events.some((e) => e.event === 'message.created' && e.data?.id === request.id), '커밋한 뒤에는 알림');
  sa.close();

  // 나가기: 판정 요청 닫기 → 구성원 빼기 → 안내 글. 안내 글에서 실패하면 모두 되돌림
  srv.db.exec("CREATE TRIGGER fail_note BEFORE INSERT ON messages WHEN NEW.kind = 'system' BEGIN SELECT RAISE(ABORT, 'note'); END;");
  const log = capture();
  const left = await call('POST', `/api/rooms/${room}/leave`, {}, P.b.token);
  log.restore();
  assert.equal(left.status, 500);
  assert.ok(srv.db.prepare('SELECT 1 FROM members WHERE room_id = ? AND user_id = ?').get(room, P.b.id), '그대로 구성원');
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM decisions WHERE request_id = ?').get(request.id).n, 0, '판정 요청도 닫히지 않음');
  srv.db.exec('DROP TRIGGER fail_note');
  // 되돌린 뒤에도 구성원 캐시가 맞아 글을 계속 씀
  assert.equal((await call('POST', `/api/rooms/${room}/messages`, { body: '나가지 않았어요' }, P.b.token)).messages.length, 1);
  assert.equal((await call('POST', `/api/rooms/${room}/leave`, {}, P.b.token)).ok, true);
  assert.ok(!srv.db.prepare('SELECT 1 FROM members WHERE room_id = ? AND user_id = ?').get(room, P.b.id));
  assert.equal(srv.db.prepare("SELECT outcome FROM decisions WHERE request_id = ?").get(request.id).outcome, 'closed');
});

test('S10 소켓 처리기: 메시지를 처리하다 DB 오류가 나도 그 소켓은 계속 받음(오류는 로그 한 줄)', async () => {
  const t = await boot();
  const s = await openSocket(WebSocket, t.base, t.P.a.token);
  t.srv.db.exec("CREATE TRIGGER fail_status BEFORE UPDATE OF ai_status ON members BEGIN SELECT RAISE(ABORT, 'status'); END;");
  const out = capture();
  s.send(JSON.stringify({ type: 'ai_status', roomId: t.room, status: 'online' }));
  await wait(50);
  s.send(JSON.stringify({ type: 'ping' }));
  for (let i = 0; i < 40 && !s.events.some((e) => e.type === 'pong'); i += 1) await wait(10);
  out.restore();
  assert.ok(s.events.some((e) => e.type === 'pong'), '같은 소켓이 다음 메시지에 답함');
  const line = out.json().find((l) => l.msg === 'socket_message_failed');
  assert.equal(line.user, t.P.a.id);
  assert.equal(line.err.code, 'ERR_SQLITE_ERROR');
  t.srv.db.exec('DROP TRIGGER fail_status');
  s.send(JSON.stringify({ type: 'ai_status', roomId: t.room, status: 'online' }));
  for (let i = 0; i < 40 && t.srv.db.prepare('SELECT ai_status FROM members WHERE room_id = ? AND user_id = ?').get(t.room, t.P.a.id).ai_status !== 'online'; i += 1) await wait(10);
  assert.equal(t.srv.db.prepare('SELECT ai_status FROM members WHERE room_id = ? AND user_id = ?').get(t.room, t.P.a.id).ai_status, 'online');
  s.close();
});

test('stab-data #7 받았다는 확인(옛 앱 호환): X-Room-Ack 이 있든 없든 받아 주고, 확인이 모여도 글을 지우지 않음', async () => {
  const t = await boot();
  const m = (await t.call('POST', `/api/rooms/${t.room}/messages`, { body: '확인할 글' }, t.P.a.token)).messages[0];
  const row = t.srv.db.prepare('SELECT body_rev FROM messages WHERE id = ?').get(m.id);
  const out = capture();
  const old = await t.raw('POST', '/api/delivery/ack', { items: [[m.id, row.body_rev]] }, t.P.a.token, { 'X-Room-Ack': '' });
  const old2 = await t.raw('POST', '/api/delivery/ack', { items: [[m.id, row.body_rev]] }, t.P.b.token, { 'X-Room-Ack': '1' });
  out.restore();
  assert.deepEqual([old.status, old.confirmed, old2.status, old2.confirmed], [200, 1, 200, 1]);
  assert.equal(out.json().filter((l) => l.msg === 'ack_refused_old_app').length, 0);
  assert.equal(t.srv.db.prepare('SELECT COUNT(*) AS n FROM receipts').get().n, 2);
  // 두 사람 모두 확인했지만 내용은 그대로
  t.srv.purge();
  assert.ok(t.srv.db.prepare('SELECT body FROM messages WHERE id = ?').get(m.id).body.startsWith('v1.'));
  assert.equal((await t.raw('GET', '/api/health')).keeps, true);
});

test('stab-data #11 판정 글의 받을 사람(옛 앱의 따라잡기): 질문 뒤에 들어온 구성원에게는 그 판정 요청·판정 글을 주지 않음', async () => {
  const t = await boot();
  const { call, P, room, srv } = t;
  await t.join('c', '다솜');
  srv.db.prepare('UPDATE rooms SET history_visible = 0 WHERE id = ?').run(room); // 이전 대화 보이기를 끈 방(들어온 뒤의 글부터)
  const question = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'question', body: '들어오기 전의 질문', targetUserId: P.b.id, meta: { needsDecision: true } }, P.a.token)).messages[0];
  await call('POST', `/api/rooms/${room}/members`, { userId: P.c.id, role: '디자인' }, P.a.token);
  await call('POST', `/api/rooms/${room}/join`, { role: '디자인', ai: 'claude' }, P.c.token);
  await call.syncAll();
  const [draft, request] = (await call('POST', `/api/rooms/${room}/messages`, { kind: 'ai_draft', asAi: true, parentId: question.id, body: '답', meta: { title: '답 제목' } }, P.b.token)).messages;
  assert.equal(request.kind, 'decision_request');
  const decided = await call('POST', `/api/rooms/${room}/decisions`, { requestId: request.id, outcome: 'approve', note: '좋아요' }, P.b.token);
  // 다솜의 따라잡기에는 답 글만 오고, 가리키는 질문을 받을 수 없는 판정 요청·판정 글은 오지 않음
  const forC = (await t.raw('GET', '/api/delivery', null, P.c.token)).messages.map((x) => x.id);
  assert.ok(forC.includes(draft.id));
  assert.ok(!forC.includes(request.id) && !forC.includes(decided.message.id) && !forC.includes(question.id));
  const forA = (await t.raw('GET', '/api/delivery', null, P.a.token)).messages.map((x) => x.id);
  assert.ok([question.id, draft.id, request.id, decided.message.id].every((id) => forA.includes(id)));
  // 어느 글도 지워지지 않음
  for (const id of [question.id, draft.id, request.id, decided.message.id]) assert.ok(srv.db.prepare('SELECT body FROM messages WHERE id = ?').get(id).body);
});

test('S7 개선 요청 첨부: 방 첨부와 따로 상한을 두고, 끝낸 지 90일이 지난 요청의 첨부는 지움', async () => {
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(120, 7)]);
  const t = await boot({ limits: { feedbackPerDay: 100, feedbackFilesTotalBytes: 300, filesTotalBytes: 1000 } });
  const { call, P, srv } = t;
  const upload = async (id, bytes) => {
    const res = await fetch(`${t.base}/api/feedback/${id}/files`, { method: 'POST', headers: { 'X-Room-Proto': PROTO, Authorization: `Bearer ${P.a.token}`, 'X-File-Name': 'shot.png' }, body: bytes });
    return { status: res.status, ...(await res.json()) };
  };
  const id = (await call('POST', '/api/feedback', { kind: 'request', title: '첨부 정리', body: '내용' }, P.a.token)).id;
  const first = await upload(id, PNG);
  assert.equal(first.status, 200);
  assert.equal((await upload(id, PNG)).status, 200);
  const out = capture();
  const over = await upload(id, PNG); // 개선 요청 첨부 상한(300바이트)을 넘음
  out.restore();
  assert.equal(over.status, 507);
  // 방 첨부는 개선 요청 첨부가 차지한 양과 상관없이 자기 상한까지 올라감
  assert.ok((await call.content(P.a.token).uploadFile(t.room, Buffer.alloc(500, 1), { name: 'a.bin', mime: 'application/octet-stream' })).id);
  assert.ok(!(await health(t)).problems.includes('files_full'));
  // 끝냄으로 바꾸면 끝낸 때를 적고, 90일이 지나면 첨부(파일과 줄)만 지움
  assert.equal((await call('PATCH', `/api/feedback/${id}`, { status: 'done' }, P.a.token)).item.status, 'done');
  assert.ok(srv.db.prepare('SELECT done_at FROM feedback WHERE id = ?').get(id).done_at);
  const path = join(t.dir, 'feedback', String(id), first.file.id);
  assert.ok(existsSync(path));
  srv.purge();
  assert.ok(existsSync(path), '끝낸 지 얼마 안 된 요청은 그대로');
  srv.db.prepare('UPDATE feedback SET done_at = ? WHERE id = ?').run(new Date(Date.now() - 91 * 864e5).toISOString(), id);
  srv.purge();
  assert.ok(!existsSync(path));
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM feedback_files WHERE feedback_id = ?').get(id).n, 0);
  assert.ok(srv.db.prepare('SELECT id FROM feedback WHERE id = ?').get(id), '요청 글은 남김');
  // 다시 열면 끝낸 때를 지움
  await call('PATCH', `/api/feedback/${id}`, { status: 'seen' }, P.a.token);
  assert.equal(srv.db.prepare('SELECT done_at FROM feedback WHERE id = ?').get(id).done_at, '');
});

test('S5 요청 로그: 한 줄 JSON 에 방법·가린 경로·상태·시간·사용자 번호를 남기고, 토큰·잠긴 본문은 남기지 않음', async () => {
  assert.equal(maskPath('/api/rooms/12/files/0123456789abcdef0123?x=1'), '/api/rooms/:n/files/:id');
  assert.equal(maskPath('/api/delivery?after=42'), '/api/delivery');
  const t = await boot({ requestLog: 'changes' });
  const out = capture();
  await t.call('POST', `/api/rooms/${t.room}/messages`, { body: '로그에 남으면 안 되는 본문' }, t.P.a.token);
  await t.call('GET', `/api/rooms/${t.room}`, null, t.P.a.token);
  await wait(30);
  out.restore();
  const lines = out.json().filter((l) => l.msg === 'request');
  const post = lines.find((l) => l.method === 'POST' && l.path === '/api/rooms/:n/messages');
  assert.equal(post.status, 200);
  assert.equal(post.user, t.P.a.id);
  assert.ok(Number.isInteger(post.ms) && post.level === 'info');
  assert.ok(!lines.some((l) => l.method === 'GET' && l.status === 200), 'changes 는 읽기 요청을 남기지 않음');
  const text = out.lines.join('\n');
  assert.ok(!text.includes(t.P.a.token) && !/v1\.[A-Za-z0-9_-]{16}\./.test(text) && !text.includes('example.com'));
});

test('S4 백업 날짜: 한국 시각 새벽 4시에 날짜 이름이 바뀜', () => {
  assert.equal(backupDay(Date.UTC(2026, 10, 14, 18, 59)), '2026-11-14'); // KST 11-15 03:59
  assert.equal(backupDay(Date.UTC(2026, 10, 14, 19, 0)), '2026-11-15'); // KST 11-15 04:00
  assert.equal(backupDay(Date.UTC(2026, 10, 15, 14, 0)), '2026-11-15'); // KST 11-15 23:00
});

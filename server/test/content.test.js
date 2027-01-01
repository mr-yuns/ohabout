// 내용 잠그기(종단간 암호화 2단계, docs/e2ee-design.md 3·5·8절)
// 앱이 방 열쇠로 잠가 올리므로 서버의 DB·첨부 파일·실시간 이벤트·응답 어디에도 평문이 없어야 하고,
// 다른 구성원의 앱은 풀어 읽으며, 방에서 빠진 사람은 그 뒤 글을 받아도 풀 수 없어야 합니다.
// 시험은 앱을 흉내 낸 요청(call)과, 서버가 실제로 주고받는 값을 그대로 보는 요청(rawCall)을 함께 씁니다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import WebSocket from 'ws';
import { appClient, e2ee, fileTransport, PROTO } from './support/client.js';
import { createRoomServer } from '../src/server.js';

let srv, base, dir;
const wire = []; // 서버와 오간 요청·응답 본문(잠근 뒤의 값 그대로)
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ohabout-content-'));
  srv = createRoomServer({ dbPath: join(dir, 'rooms.db'), rateLimit: false, backupDir: '' });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
});
after(async () => {
  await srv.close();
  rmSync(dir, { recursive: true, force: true });
});

async function rawCall(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (token) wire.push(JSON.stringify(body ?? null), text);
  return { status: res.status, ...JSON.parse(text) };
}
const call = appClient(rawCall, { files: fileTransport(() => base) });
const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const ws = (token) => new Promise((resolve) => {
  // 앱처럼 주소에 토큰을 싣지 않고 붙은 뒤 첫 메시지로 인증합니다(주소에 토큰을 실은 연결은 서버가 받지 않음). hello 가 오면 연결된 것입니다.
  const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  s.raw = [];
  s.on('message', (data) => { s.raw.push(String(data)); if (JSON.parse(data).type === 'hello') resolve(s); });
  s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: Number(PROTO) })));
});
// 디스크에 남은 것 전부: DB 파일(-wal 포함)과 첨부 폴더의 파일들
function diskBytes() {
  srv.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const out = [];
  const walk = (path) => {
    for (const name of readdirSync(path)) {
      const full = join(path, name);
      if (statSync(full).isDirectory()) walk(full);
      else out.push(readFileSync(full));
    }
  };
  walk(dir);
  return Buffer.concat(out);
}

const P = {}; // 이름 → { id, token }
const T = {};
// 서버 어디에도 나오면 안 되는 문장·이름·주소(시험마다 다른 말이라 다른 곳과 겹치지 않음)
const SECRET = {
  chat: '분기 매출 목표는 삼백억입니다',
  reply: '댓글로만 남기는 인수 협상 일정',
  question: '고객사 계약 해지 조건이 뭔가요',
  draftTitle: '해지 조건 요약 제목',
  draftBody: '위약금은 잔여 기간의 절반입니다',
  sources: 'contracts/acme-2026.md 의 7조',
  note: '법무 검토 뒤 조건부로 승인함',
  guide: '이 방에서는 미공개 실적을 근거로 답하세요',
  link: 'https://jira.example.com/browse/SECRETDEAL-7781',
  artifactTitle: '인수 제안서 최종본',
  artifactUrl: 'https://docs.example.com/secret-deal-7781',
  artifactKind: '극비계약서',
  fileName: '미공개-실적표-2026.csv',
  fileBody: '월,매출\n1,9912345678\n',
  edited: '고쳐 쓴 문장에도 비밀 숫자 42가 있습니다',
};

test('준비: 세 사람이 가입하고 비공개 방에 모임', async () => {
  for (const [key, name] of [['a', '가온'], ['b', '나래'], ['c', '다솜']]) {
    await call('POST', '/api/signup', { email: `${key}@example.com`, name, password: 'password-test-1' });
    if (key !== 'a') {
      const id = (await call('GET', '/api/admin/users', null, P.a.token)).users.find((u) => u.email === `${key}@example.com`).id;
      if (key === 'b') await call('POST', `/api/admin/users/${id}`, { status: 'active', orgAdmin: true }, P.a.token);
      else await rawCall('PATCH', `/api/org/users/${id}`, { status: 'active', spaceKeys: [] }, P.b.token);
    }
    const out = await call('POST', '/api/login', { email: `${key}@example.com`, password: 'password-test-1' });
    P[key] = { id: out.user.id, token: out.token };
  }
  const snap = await call('POST', '/api/rooms', { title: '협의 방', visibility: 'private', role: '기획', ai: 'claude', invite: [{ userId: P.b.id }, { userId: P.c.id }] }, P.a.token);
  T.room = snap.room.id;
  assert.equal(snap.keyState, 'ready');
  for (const key of ['b', 'c']) await call('POST', `/api/rooms/${T.room}/join`, { role: '개발', ai: 'claude' }, P[key].token);
});

test('글·댓글·질문·AI 답·판정 메모·AI 지침·산출물·첨부를 올려도 DB·첨부 파일·이벤트·응답에 평문이 없음', async () => {
  const sb = await ws(P.b.token);
  T.sb = sb;
  await wait();
  const room = `/api/rooms/${T.room}`;
  const client = call.content(P.a.token);
  const transport = client.upload;
  const meta = { name: SECRET.fileName, mime: 'text/csv', uploadId: '22c6785d-6e42-4318-8a32-0cb2c73ac83a' };
  let lostId;
  client.upload = async (...args) => {
    const result = await transport(...args); // 서버가 저장한 뒤 성공 응답만 유실
    lostId = result.file.id;
    throw new Error('응답 끊김');
  };
  try {
    await assert.rejects(client.uploadFile(T.room, Buffer.from(SECRET.fileBody), meta), /응답 끊김/);
  } finally { client.upload = transport; }
  const file = await client.uploadFile(T.room, Buffer.from(SECRET.fileBody), meta);
  assert.equal(file.id, lostId);
  assert.equal(srv.db.prepare('SELECT count(*) AS n FROM files WHERE room_id = ?').get(T.room).n, 1);
  T.file = file;
  T.chat = (await call('POST', `${room}/messages`, { body: `@나래 ${SECRET.chat}`, files: [file.id] }, P.a.token)).messages[0];
  assert.equal(T.chat.body, `@나래 ${SECRET.chat}`); // 보낸 앱은 평문으로 돌려받음
  assert.deepEqual(T.chat.meta.mentions, [P.b.id]);
  T.reply = (await call('POST', `${room}/messages`, { body: SECRET.reply, threadId: T.chat.id }, P.b.token)).messages[0];
  T.question = (await call('POST', `${room}/messages`, { kind: 'question', body: SECRET.question, targetUserId: P.b.id, meta: { needsDecision: true } }, P.a.token)).messages[0];
  const answered = await call('POST', `${room}/messages`, { kind: 'ai_draft', asAi: true, parentId: T.question.id, questionBasis: SECRET.question, body: SECRET.draftBody, meta: { title: SECRET.draftTitle, sources: SECRET.sources } }, P.b.token);
  [T.draft, T.request] = answered.messages;
  assert.equal(T.draft.meta.title, SECRET.draftTitle);
  assert.equal(T.request.kind, 'decision_request');
  assert.equal(T.request.meta.title, SECRET.draftTitle);
  assert.equal(T.request.meta.questionBasis, SECRET.question);
  assert.equal(T.draft.meta.questionBasis, undefined);
  const decided = await call('POST', `${room}/decisions`, { requestId: T.request.id, outcome: 'conditional', note: SECRET.note }, P.b.token);
  assert.equal(decided.decision.note, SECRET.note);
  assert.equal(decided.decision.title, SECRET.draftTitle);
  T.decisionMessage = decided.message;
  assert.equal((await call('PATCH', room, { aiGuide: SECRET.guide }, P.a.token)).room.aiGuide, SECRET.guide);
  assert.equal((await call('PATCH', room, { link: SECRET.link }, P.a.token)).room.link, SECRET.link); // 이 방의 기준 링크도 방 열쇠로 잠김
  const artifacts = (await call('POST', `${room}/artifacts`, { kind: SECRET.artifactKind, title: SECRET.artifactTitle, url: SECRET.artifactUrl, ref: 'DEAL-7781', status: 'confirmed' }, P.a.token)).artifacts;
  assert.equal(artifacts[0].title, SECRET.artifactTitle);
  await call('POST', `${room}/messages/${T.chat.id}/pin`, { on: true }, P.a.token);
  const edit = (await call('POST', `${room}/messages`, { body: '곧 고칠 글' }, P.a.token)).messages[0];
  assert.equal((await call('PATCH', `${room}/messages/${edit.id}`, { body: SECRET.edited }, P.a.token)).message.body, SECRET.edited);
  // 모아 보는 응답도 받아 둠(방 목록의 마지막 글, 내 차례, 내보내기, 스레드, 방 전체)
  for (const path of ['/api/rooms', '/api/my-turn', `${room}/decisions/export`, `${room}/threads/${T.chat.id}`, room, `${room}/open-questions`]) await rawCall('GET', path, null, P.b.token);
  await wait(120);

  const disk = diskBytes();
  const events = sb.raw.join('\n');
  const traffic = wire.join('\n');
  assert.ok(sb.raw.some((t) => t.includes('"message.created"')) && sb.raw.some((t) => t.includes('"notify"')), '이벤트와 알림을 받았어야 함');
  // 훑는 방법이 맞는지: 서버가 알아도 되는 값(방 이름)은 세 곳 모두에서 그대로 찾아짐
  assert.ok(disk.includes(Buffer.from('협의 방')) && traffic.includes('협의 방') && events.includes(`"roomId":${T.room}`));
  for (const [name, text] of [...Object.entries(SECRET), ['ref', 'DEAL-7781']]) {
    assert.ok(!disk.includes(Buffer.from(text)), `DB·첨부 파일에 평문이 남음: ${name}`);
    assert.ok(!events.includes(text) && !events.includes(JSON.stringify(text).slice(1, -1)), `실시간 이벤트에 평문이 실림: ${name}`);
    assert.ok(!traffic.includes(text) && !traffic.includes(JSON.stringify(text).slice(1, -1)), `요청·응답에 평문이 실림: ${name}`);
  }
  // 서버가 아는 것(설계안 3절의 왼쪽 칸)은 그대로 평문: 종류, 대상, 판정 필요 여부, 결과, 부른 사람, 첨부 크기, 열쇠 번호
  const row = srv.db.prepare('SELECT * FROM messages WHERE id = ?').get(T.question.id);
  assert.equal(row.kind, 'question');
  assert.equal(row.target_user_id, P.b.id);
  assert.equal(JSON.parse(row.meta).needsDecision, true);
  assert.equal(row.key_version, 1);
  assert.match(row.body, /^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+$/);
  assert.deepEqual(JSON.parse(srv.db.prepare('SELECT meta FROM messages WHERE id = ?').get(T.chat.id).meta), { files: [{ id: file.id, size: Buffer.byteLength(SECRET.fileBody) + 28 }], mentions: [P.b.id], people: [P.b.id] });
  assert.deepEqual(JSON.parse(srv.db.prepare('SELECT meta FROM messages WHERE id = ?').get(T.draft.id).meta), { questionRev:T.question.bodyRev, redraft:false, botPlatform: 'claude' }); // 본문·제목·원 질문 미리보기는 평문 메타데이터에 없음(봇 글이 쓴 플랫폼 id 만 평문, 2단계)
  assert.equal(srv.db.prepare('SELECT outcome FROM decisions WHERE request_id = ?').get(T.request.id).outcome, 'conditional');
  assert.deepEqual(srv.db.prepare('PRAGMA table_info(files)').all().map((c) => c.name).sort(), ['created_at', 'id', 'message_id', 'room_id', 'size', 'upload_id', 'uploaded_by']);
  // 알림에는 어느 방의 어느 글인지만 있고 내용은 없음
  const notifies = sb.raw.map((t) => JSON.parse(t)).filter((e) => e.type === 'notify');
  assert.ok(notifies.some((n) => n.kind === 'mention' && n.messageId === T.chat.id));
  assert.ok(notifies.every((n) => n.body === undefined));
});

test('다른 구성원의 앱이 풀어 읽음: 글·댓글·첨부·판정·AI 지침·산출물과, 앱이 채우는 미리보기·알림·내 차례·내보내기', async () => {
  const room = `/api/rooms/${T.room}`;
  const snap = await call('GET', room, null, P.c.token);
  const byId = new Map(snap.messages.map((m) => [m.id, m]));
  assert.equal(byId.get(T.chat.id).body, `@나래 ${SECRET.chat}`);
  assert.deepEqual(byId.get(T.chat.id).meta.files, [{ id: T.file.id, name: SECRET.fileName, mime: 'text/csv', size: Buffer.byteLength(SECRET.fileBody), image: false }]);
  assert.equal(byId.get(T.question.id).body, SECRET.question);
  assert.equal(byId.get(T.draft.id).body, SECRET.draftBody);
  assert.equal(byId.get(T.draft.id).meta.sources, SECRET.sources);
  assert.equal(byId.get(T.request.id).decision.note, SECRET.note);
  assert.equal(byId.get(T.decisionMessage.id).meta.title, SECRET.draftTitle);
  assert.equal(byId.get(T.decisionMessage.id).body, SECRET.note);
  assert.ok(snap.messages.every((m) => !m.locked && m.keyVersion === undefined));
  assert.equal(snap.room.aiGuide, SECRET.guide);
  assert.deepEqual([snap.room.link, snap.room.linkLocked, snap.room.linkKey], [SECRET.link, undefined, undefined]);
  assert.deepEqual(snap.artifacts.map((a) => [a.kind, a.title, a.url, a.ref, a.status]), [[SECRET.artifactKind, SECRET.artifactTitle, SECRET.artifactUrl, 'DEAL-7781', 'confirmed']]);
  assert.equal(snap.decisions[0].title, SECRET.draftTitle);
  assert.equal(snap.pins[0].body, `@나래 ${SECRET.chat}`);
  assert.equal(snap.keyState, 'ready');
  assert.equal((await call('GET', `${room}/threads/${T.chat.id}`, null, P.c.token)).replies[0].body, SECRET.reply);
  // 첨부: 받은 것은 잠긴 바이트이고, 글에 든 파일 열쇠로 풀면 원래 내용
  const got = await call.content(P.c.token).downloadFile(T.room, T.file.id);
  assert.equal(got.bytes.toString(), SECRET.fileBody);
  assert.equal(got.name, SECRET.fileName);
  // 방 목록의 마지막 글 미리보기는 앱이 풀어서 채움
  assert.equal((await call('GET', '/api/rooms', null, P.c.token)).rooms.find((r) => r.id === T.room).last.body, SECRET.edited);
  // 내 차례: 가온이 한 질문은 답이 와서 끝났고, 새 질문을 하면 받은 사람의 차례에 제목(첫 줄)이 채워짐
  const q2 = (await call('POST', `${room}/messages`, { kind: 'question', body: '둘째 질문의 첫 줄\n둘째 줄', targetUserId: P.c.id, meta: { needsDecision: true, dueAt: new Date(Date.now() + 3600e3).toISOString() } }, P.a.token)).messages[0];
  const turn = await call('GET', '/api/my-turn', null, P.c.token);
  assert.deepEqual(turn.questions.map((x) => [x.messageId, x.title]), [[q2.id, '둘째 질문의 첫 줄']]);
  assert.equal((await call('GET', '/api/my-turn', null, P.a.token)).waiting[0].title, '둘째 질문의 첫 줄');
  // 알림: 서버가 보낸 것에는 내용이 없고, 받은 앱이 그 글을 풀어 채움
  await wait(80);
  const notify = T.sb.raw.map((t) => JSON.parse(t)).find((n) => n.type === 'notify' && n.kind === 'mention');
  assert.equal((await call.content(P.b.token).describeNotify(notify)).body, `@나래 ${SECRET.chat}`);
  const answer = { type: 'notify', kind: 'answer', roomId: T.room, messageId: T.draft.id };
  assert.equal((await call.content(P.a.token).describeNotify(answer)).body, SECRET.draftTitle);
  // 기한 알림(서버는 제목 없이 글 번호·기한만 보냄)도 앱이 제목을 채움
  const sc = await ws(P.c.token);
  await wait();
  srv.checkDue(Date.now() + 3600e3 + 1000);
  await wait(80);
  const due = sc.raw.map((t) => JSON.parse(t)).find((n) => n.type === 'notify' && n.kind === 'due');
  assert.equal(due.messageId, q2.id);
  assert.equal(due.body, undefined);
  assert.equal((await call.content(P.c.token).describeNotify(due)).body, '둘째 질문의 첫 줄');
  sc.close();
  // 결정 내보내기: 서버는 잠긴 채로 주고, 앱이 풀어서 질문·답·메모를 채움
  const exported = await call('GET', `${room}/decisions/export`, null, P.c.token);
  assert.equal(exported.decisions.length, 1);
  assert.equal(exported.decisions[0].note, SECRET.note);
  assert.equal(exported.decisions[0].question.body, SECRET.question);
  assert.deepEqual([exported.decisions[0].answer.title, exported.decisions[0].answer.body, exported.decisions[0].answer.sources], [SECRET.draftTitle, SECRET.draftBody, SECRET.sources]);
  // 실시간 이벤트도 받은 앱이 풀어서 봄
  const created = T.sb.raw.map((t) => JSON.parse(t)).find((e) => e.event === 'message.created' && e.data.id === T.chat.id);
  assert.ok(!created.data.body.includes('매출'));
  assert.equal(call.content(P.b.token).openEvent(created).data.body, `@나래 ${SECRET.chat}`);
});

test('스레드 답글의 채널 사본: 다른 구성원이 사본에서 답글의 파일을 받고, 답글을 지우면 받을 수 없음', async () => {
  const room = `/api/rooms/${T.room}`;
  const file = await call.content(P.a.token).uploadFile(T.room, Buffer.from('현장 사진'), { name: '현장.txt', mime: 'text/plain' });
  const reply = (await call('POST', `${room}/messages`, { body: '', files: [file.id], threadId: T.chat.id }, P.a.token)).messages[0];
  const copy = (await call('POST', `${room}/messages`, { kind: 'chat', body: '파일 1개', meta: { fromThread: T.chat.id, fromThreadFiles: 1 }, threadReply: { id: reply.id, files: [file.id] } }, P.a.token)).messages[0];
  assert.deepEqual([copy.meta.threadFiles.reply, copy.meta.files], [reply.id, undefined]);
  const raw = await rawCall('GET', `${room}/messages/${copy.id}`, null, P.c.token);
  assert.doesNotMatch(JSON.stringify(raw), /현장|threadFiles/);
  const seen = (await call('GET', `${room}/messages/${copy.id}`, null, P.c.token)).message;
  assert.deepEqual(seen.meta.threadFiles, { reply: reply.id, files: [file] });
  call.content(P.c.token).files.clear(); // 답글을 아직 읽지 않은 앱
  assert.equal((await call.content(P.c.token).downloadFile(T.room, file.id)).bytes.toString(), '현장 사진');
  await call('DELETE', `${room}/messages/${reply.id}`, null, P.a.token);
  assert.equal((await call('GET', `${room}/messages/${reply.id}`, null, P.c.token)).message.deleted, true);
  await assert.rejects(call.content(P.c.token).downloadFile(T.room, file.id), (e) => e.code === 'gone');
  await call('DELETE', `${room}/messages/${copy.id}`, null, P.a.token);
});

test('AI 글의 투표·사다리 블록(```ohabout-activity)은 서버를 거쳐 다른 구성원이 풀어 읽어도 JSON 이 남지 않음(채널 AI 글은 미리보기 블록 하나)', async () => {
  const room = `/api/rooms/${T.room}`;
  const poll = JSON.stringify({ kind: 'poll', question: '점심', options: ['국밥', '피자'] });
  const variant = '점심을 정해요.\n```json ohabout-activity\n' + poll + '\n```';
  const note = (await call('POST', `${room}/messages`, { kind: 'ai_note', asAi: true, body: variant, meta: { shared: true } }, P.b.token)).messages[0];
  const chat = (await call('POST', `${room}/messages`, { kind: 'chat', asAi: true, body: variant }, P.b.token)).messages[0];
  const seen = new Map((await call('GET', room, null, P.a.token)).messages.map((m) => [m.id, m]));
  assert.equal(seen.get(note.id).body, '점심을 정해요.\n\n투표·사다리는 채널 본문에서 만들 수 있어요.');
  assert.doesNotMatch(seen.get(note.id).body, /ohabout-activity|"kind"/);
  // 채널 본문의 AI 글은 화면이 미리보기로 보일 수 있게 규칙대로의 블록 하나로 바뀌어 남습니다.
  assert.equal(seen.get(chat.id).body, '점심을 정해요.\n\n```ohabout-activity\n' + poll + '\n```');
});

test('서버는 잠기지 않은 글과 지금 열쇠가 아닌 글을 받지 않음', async () => {
  const room = `/api/rooms/${T.room}`;
  assert.equal((await rawCall('POST', `${room}/messages`, { body: '평문으로 보낸 글', keyVersion: 1 }, P.a.token)).error.code, 'not_sealed');
  const sealed = await call.content(P.a.token).seal('POST', `${room}/messages`, { body: '모양은 맞는 글' });
  assert.equal((await rawCall('POST', `${room}/messages`, { ...sealed, keyVersion: 2 }, P.a.token)).error.code, 'key_stale'); // 아직 없는 번호
  assert.equal((await rawCall('POST', `${room}/messages`, { ...sealed, keyVersion: undefined }, P.a.token)).error.code, 'key_stale');
  assert.equal((await rawCall('POST', `${room}/messages`, { ...sealed, body: `v1.${'A'.repeat(16)}.${'A'.repeat(100001)}` }, P.a.token)).error.code, 'too_long'); // 잠긴 크기 한도
  assert.equal((await rawCall('PATCH', room, { aiGuide: '평문 지침', aiGuideKey: 1 }, P.a.token)).error.code, 'not_sealed');
  assert.equal((await rawCall('PATCH', room, { aiGuide: `v1.${'A'.repeat(16)}.${'A'.repeat(500001)}`, aiGuideKey: 1 }, P.a.token)).error.code, 'too_long'); // 잠긴 지침의 크기 한도
  // 링크: 서버는 평문을 받지 않고, 앱은 http·https 가 아닌 주소를 보내지 않음(보내기 전에 거절)
  assert.equal((await rawCall('PATCH', room, { link: 'https://example.com/plain', linkKey: 1 }, P.a.token)).error.code, 'not_sealed');
  assert.equal((await rawCall('PATCH', room, { link: `v1.${'A'.repeat(16)}.${'A'.repeat(8001)}`, linkKey: 1 }, P.a.token)).error.code, 'too_long');
  const nLink = wire.length;
  for (const bad of ['javascript:alert(1)', 'ABC-1234', 'file:///etc/passwd']) assert.equal((await call('PATCH', room, { link: bad }, P.a.token)).error.code, 'bad_link', bad);
  assert.equal(wire.length, nLink);
  // AI 지침은 100,000자까지: 잠가 올리면 서버가 받고, 100,001자는 앱이 보내지 않음
  assert.equal((await call('PATCH', room, { aiGuide: '가'.repeat(100000) }, P.a.token)).room.aiGuide, '가'.repeat(100000));
  const nGuide = wire.length;
  assert.equal((await call('PATCH', room, { aiGuide: '가'.repeat(100001) }, P.a.token)).error.code, 'too_long');
  assert.equal(wire.length, nGuide);
  assert.equal((await rawCall('POST', `${room}/artifacts`, { title: '평문 산출물', url: 'https://example.com' }, P.a.token)).error.code, 'not_sealed');
  assert.equal((await rawCall('POST', `${room}/messages`, sealed, P.a.token)).status, 200);
  // 글자 수(20,000자)는 앱이 확인하고, 넘으면 서버로 보내지 않음
  const n = wire.length;
  assert.equal((await call('POST', `${room}/messages`, { body: '가'.repeat(20001) }, P.a.token)).error.code, 'too_long');
  assert.equal(wire.length, n);
});

test('AI 지침과 링크를 한 PATCH로 올리면 하나의 계획 버전으로 함께 저장되고, 한 필드가 잘못되면 둘 다 바뀌지 않음', async () => {
  const room = `/api/rooms/${T.room}`;
  const before = await call('GET', room, null, P.a.token);
  const guide = '원자 저장 지침 2026';
  const link = 'https://example.com/atomic-guide-2026';
  const saved = await call('PATCH', room, { aiGuide: guide, link }, P.a.token);
  assert.equal(saved.room.aiGuide, guide);
  assert.equal(saved.room.link, link);
  assert.equal(saved.room.planRevision, before.room.planRevision + 1);
  const current = await call('GET', room, null, P.a.token);
  const guideOnly = await call.content(P.a.token).seal('PATCH', room, { aiGuide: '보존되어야 하는 지침' });
  const malformed = { ...guideOnly, link: '평문 링크' };
  assert.equal((await rawCall('PATCH', room, malformed, P.a.token)).error.code, 'not_sealed');
  const after = await call('GET', room, null, P.a.token);
  assert.equal(after.room.aiGuide, current.room.aiGuide);
  assert.equal(after.room.link, current.room.link);
  assert.equal(after.room.planRevision, current.room.planRevision);
});

test('방에서 빠진 사람은 그 뒤 글을 받아도 풀 수 없고, 옛 열쇠 번호로 잠근 글은 거절된 뒤 새 열쇠로 다시 보내짐', async () => {
  const room = `/api/rooms/${T.room}`;
  const gone = call.content(P.c.token);
  // 빠지기 전의 글은 다솜이 가진 열쇠(1번)로 풀림
  const before = (await rawCall('GET', `${room}/messages/${T.chat.id}`, null, P.c.token)).message;
  assert.equal(gone.openMessage(before).body, `@나래 ${SECRET.chat}`);
  const oldKey = Buffer.from(gone.vault.roomKey(T.room, 1));

  assert.equal((await call('POST', `${room}/leave`, {}, P.c.token)).ok, true);
  assert.equal(srv.db.prepare('SELECT key_stale FROM rooms WHERE id = ?').get(T.room).key_stale, 1);
  // 가온의 앱은 아직 열쇠가 바뀌어야 하는 줄 모르고 1번 열쇠로 잠가 보냄 → 서버가 거절
  const stale = await call.content(P.a.token).seal('POST', `${room}/messages`, { body: '빠진 뒤의 비밀 이야기' });
  assert.equal(stale.keyVersion, 1);
  const refused = await rawCall('POST', `${room}/messages`, stale, P.a.token);
  assert.equal(refused.status, 409);
  assert.equal(refused.error.code, 'key_stale');
  // 앱은 열쇠를 다시 맞춘 뒤(새 열쇠 2번을 만들어 남은 구성원에게만 잠가 올림) 다시 잠가 보냄
  const sent = await call('POST', `${room}/messages`, { body: '빠진 뒤의 비밀 이야기' }, P.a.token);
  assert.equal(sent.messages[0].body, '빠진 뒤의 비밀 이야기');
  const row = srv.db.prepare('SELECT body, key_version FROM messages WHERE id = ?').get(sent.messages[0].id);
  assert.equal(row.key_version, 2);
  assert.equal(srv.db.prepare('SELECT key_stale FROM rooms WHERE id = ?').get(T.room).key_stale, 0);
  assert.deepEqual(srv.db.prepare('SELECT user_id FROM room_keys WHERE room_id = ? AND version = 2 ORDER BY user_id').all(T.room).map((k) => k.user_id), [P.a.id, P.b.id]);
  // 남은 구성원(나래)은 새 글을 읽음
  assert.equal((await call('GET', `${room}/messages/${sent.messages[0].id}`, null, P.b.token)).message.body, '빠진 뒤의 비밀 이야기');
  // 빠진 사람: 서버가 글을 주지 않고(403), 어떻게든 잠긴 글을 손에 넣어도 가진 열쇠로는 풀리지 않음
  assert.equal((await rawCall('GET', `${room}/messages/${sent.messages[0].id}`, null, P.c.token)).status, 404);
  const leaked = { id: sent.messages[0].id, roomId: T.room, kind: 'chat', keyVersion: 2, body: row.body, meta: {} };
  const seen = gone.openMessage(leaked);
  assert.equal(seen.body, '');
  assert.equal(seen.locked, 'waiting'); // 2번 열쇠를 받은 적이 없음
  for (const keyVersion of [1, 2]) assert.throws(() => e2ee.decryptText(oldKey, row.body, { roomId: T.room, kind: 'msg.chat', keyVersion }), /메시지를 열지 못했어요/);
  // 열쇠를 다시 맞춰도 받을 수 없음(서버가 구성원이 아닌 사람에게 열쇠를 주지 않음)
  await gone.vault.sync();
  assert.equal(gone.vault.roomState(T.room), 'waiting');
  assert.equal(gone.openMessage(leaked).locked, 'waiting');
  // 고치기도 지금 열쇠로: 1번 열쇠로 쓴 글을 고치면 2번 열쇠로 다시 잠겨 저장됨(첨부 정보는 그대로 따라감)
  const edited = await call('PATCH', `${room}/messages/${T.chat.id}`, { body: `@나래 ${SECRET.chat} (고침)` }, P.a.token);
  assert.equal(edited.message.meta.files[0].name, SECRET.fileName);
  assert.equal(srv.db.prepare('SELECT key_version FROM messages WHERE id = ?').get(T.chat.id).key_version, 2);
  assert.equal((await call.content(P.b.token).downloadFile(T.room, T.file.id)).bytes.toString(), SECRET.fileBody);
});

test('변조한 글은 앱이 죽지 않고 "열 수 없는 글"로 보임: 내용이 바뀐 글, 다른 방·다른 종류에서 옮겨 붙인 글, 잠기지 않은 글', async () => {
  const room = `/api/rooms/${T.room}`;
  const other = (await call('POST', '/api/rooms', { title: '다른 방', visibility: 'private', ai: 'none', invite: [{ userId: P.b.id }] }, P.a.token)).room.id;
  const foreign = (await call('POST', `/api/rooms/${other}/messages`, { body: '다른 방에서 쓴 글' }, P.a.token)).messages[0];
  const ids = {};
  for (const name of ['flipped', 'moved', 'retyped', 'plain', 'fine']) ids[name] = (await call('POST', `${room}/messages`, { body: `변조 시험 ${name}` }, P.a.token)).messages[0].id;
  const bodyOf = (id) => srv.db.prepare('SELECT body FROM messages WHERE id = ?').get(id).body;
  const set = srv.db.prepare('UPDATE messages SET body = ?, key_version = ?, kind = ? WHERE id = ?');
  // 서버(또는 DB 를 고칠 수 있는 사람)가 한 일을 흉내 냅니다.
  const sealed = bodyOf(ids.flipped);
  set.run(sealed.slice(0, -3) + (sealed.at(-3) === 'A' ? 'B' : 'A') + sealed.slice(-2), 2, 'chat', ids.flipped); // 한 글자 바꿈
  set.run(bodyOf(foreign.id), 1, 'chat', ids.moved); // 다른 방의 잠긴 글을 옮겨 붙임
  set.run(bodyOf(ids.retyped), 2, 'question', ids.retyped); // 일반 글을 질문으로 종류만 바꿈
  set.run('서버가 끼워 넣은 평문', 0, 'chat', ids.plain); // 잠기지 않은 글

  const snap = await call('GET', room, null, P.b.token);
  assert.equal(snap.status, 200);
  const byId = new Map(snap.messages.map((m) => [m.id, m]));
  for (const name of ['flipped', 'moved', 'retyped', 'plain']) {
    assert.equal(byId.get(ids[name]).locked, 'failed', name);
    assert.equal(byId.get(ids[name]).body, '', name);
  }
  assert.ok(!JSON.stringify(snap).includes('끼워 넣은 평문'));
  // 같은 응답의 멀쩡한 글은 그대로 풀림
  assert.equal(byId.get(ids.fine).body, '변조 시험 fine');
  assert.equal(byId.get(ids.fine).locked, undefined);
  // 방 목록의 마지막 글이 변조된 글이어도 목록은 그대로 나옴
  set.run('또 끼워 넣은 평문', 0, 'chat', ids.fine);
  const list = await call('GET', '/api/rooms', null, P.b.token);
  const last = list.rooms.find((r) => r.id === T.room).last;
  assert.deepEqual([last.body, last.locked], ['', 'failed']);
  // 변조된 판정 메모·AI 지침·산출물도 같은 방식으로 표시만 남김
  srv.db.prepare("UPDATE rooms SET ai_guide = ? WHERE id = ?").run(bodyOf(ids.moved), T.room);
  srv.db.prepare('UPDATE artifacts SET body = ? WHERE room_id = ?').run(bodyOf(ids.moved), T.room);
  srv.db.prepare('UPDATE decisions SET body = ? WHERE room_id = ? AND outcome = ?').run(bodyOf(ids.moved), T.room, 'conditional');
  const again = await call('GET', room, null, P.b.token);
  assert.deepEqual([again.room.aiGuide, again.room.aiGuideLocked], ['', 'failed']);
  assert.deepEqual([again.artifacts[0].title, again.artifacts[0].url, again.artifacts[0].locked], ['', '', 'failed']);
  assert.deepEqual([again.decisions[0].note, again.decisions[0].locked], ['', 'failed']);
  // 열 수 없는 글은 고칠 수 없음(첨부 정보를 잃지 않게)
  assert.equal((await call('PATCH', `${room}/messages/${ids.flipped}`, { body: '덮어쓰기' }, P.a.token)).error.code, 'cannot_open');
  T.sb.close();
});

test('열쇠를 아직 못 받은 방은 "열쇠를 기다리는 중"으로 보이고, 열쇠를 받으면 저절로 풀림', async () => {
  // 가온이 만든 비공개 방에 다솜을 열쇠 없이 초대합니다(초대한 앱이 열쇠를 싣지 못한 경우를 흉내: 서버에 직접 요청).
  const roomId = (await call('POST', '/api/rooms', { title: '늦게 받는 방', visibility: 'private', ai: 'none' }, P.a.token)).room.id;
  assert.equal((await rawCall('POST', `/api/rooms/${roomId}/members`, { userId: P.c.id }, P.a.token)).status, 200);
  await call('POST', `/api/rooms/${roomId}/messages`, { body: '초대한 뒤에 쓴 글' }, P.a.token);
  // 다솜의 앱: 방은 보이지만 글은 "열쇠를 기다리는 중"(오류가 나지 않음). 열쇠 요청을 남김
  const waiting = await call.content(P.c.token).request('GET', `/api/rooms/${roomId}`);
  assert.equal(waiting.keyState, 'waiting');
  assert.deepEqual(waiting.messages.filter((m) => m.kind !== 'system').map((m) => [m.body, m.locked]), [['', 'waiting']]);
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM key_requests WHERE kind = 'room' AND target_id = ? AND user_id = ?").get(roomId, P.c.id).n, 1);
  assert.equal((await call.content(P.c.token).request('POST', `/api/rooms/${roomId}/messages`, { body: '열쇠 없이 쓰기' }).catch((e) => e)).code, 'key_waiting');
  // 열쇠를 가진 가온의 앱이 접속해도 바로 건네주지 않습니다. 가온은 이 방의 열쇠를 다솜에게 건넨 적이 없으므로(서버만 다솜을 참여자라고 함)
  // 가온의 화면에 확인이 뜨고, 가온이 승인하기 전에는 열쇠가 가지 않습니다.
  let changed = 0;
  call.content(P.c.token).vault.on('changed', () => { changed += 1; });
  await call.content(P.a.token).vault.sync();
  await call.content(P.c.token).vault.sync();
  assert.equal((await call.content(P.c.token).request('GET', `/api/rooms/${roomId}`)).keyState, 'waiting');
  const ask = call.asks.find((x) => x.token === P.a.token && x.kind === 'room' && x.targetId === roomId && x.userId === P.c.id);
  assert.equal(ask.reason, 'new');
  // 가온이 "건네주기"를 누르면 건네주고, 다솜의 앱이 받으면 'changed' 를 알린 뒤 같은 글이 풀려 보임
  call.keys(P.a.token).answer(ask.id, 'grant');
  await call.content(P.a.token).vault.sync();
  await call.content(P.c.token).vault.sync();
  assert.ok(changed >= 1);
  const ready = await call('GET', `/api/rooms/${roomId}`, null, P.c.token);
  assert.equal(ready.keyState, 'ready');
  assert.deepEqual(ready.messages.filter((m) => m.kind !== 'system').map((m) => [m.body, m.locked]), [['초대한 뒤에 쓴 글', undefined]]);
});

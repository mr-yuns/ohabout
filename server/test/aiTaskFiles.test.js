// "내 AI에게 맡기기"의 결과를 보낼 때 붙이는 첨부(AI 답·판정)를 서버가 받는지, 권한·잠금·옛 앱 호환을 지키는지 봅니다.
// - AI 답(ai_draft)에 내가 올린 파일을 붙일 수 있고, 질문한 사람이 받아 풀 수 있음
// - 판정에 파일을 붙이면 방에 남는 판정 글에 붙고(구성원만 받음), 이름·열쇠는 판정 내용과 함께 잠김
// - 남이 올린 파일·이미 붙은 파일·다른 방의 파일·5개 넘는 파일은 거절
// - 첨부 없는 판정(옛 앱)은 예전 그대로이고, /api/health 가 draftFiles·decisionFiles 를 알림
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { appClient, fileTransport, PROTO } from './support/client.js';
import { createRoomServer } from '../src/server.js';

let srv, base, dir;
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ohabout-aitask-'));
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
  return { status: res.status, ...JSON.parse(await res.text()) };
}
const call = appClient(rawCall, { files: fileTransport(() => base) });
const P = {};
const T = {};
const upload = (who, name, text, room = T.room) => call.content(P[who].token).uploadFile(room, Buffer.from(text), { name, mime: 'text/plain' });

test('준비: 세 사람이 비공개 방에 모이고 다른 방도 하나 있음', async () => {
  for (const [key, name] of [['a', '가온'], ['b', '나래'], ['c', '다솜']]) {
    await call('POST', '/api/signup', { email: `${key}@acme.example`, name, password: 'password-test-1' });
    if (key === 'b') { const users = await call('GET', '/api/admin/users', null, P.a.token); await call('POST', `/api/admin/users/${users.users.find((u) => u.email === `${key}@acme.example`).id}`, { status: 'active', orgAdmin: true }, P.a.token); }
    if (key === 'c') { const users = await call('GET', '/api/admin/users', null, P.a.token); await rawCall('PATCH', `/api/org/users/${users.users.find((u) => u.email === `${key}@acme.example`).id}`, { status: 'active', spaceKeys: [] }, P.b.token); }
    const out = await call('POST', '/api/login', { email: `${key}@acme.example`, password: 'password-test-1' });
    P[key] = { id: out.user.id, token: out.token };
  }
  const snap = await call('POST', '/api/rooms', { title: '맡기기 방', visibility: 'private', role: '기획', ai: 'claude', invite: [{ userId: P.b.id }, { userId: P.c.id }] }, P.a.token);
  T.room = snap.room.id;
  for (const key of ['b', 'c']) await call('POST', `/api/rooms/${T.room}/join`, { role: '개발', ai: 'claude' }, P[key].token);
  T.other = (await call('POST', '/api/rooms', { title: '나래 혼자 방', visibility: 'private', role: '개발', ai: 'claude' }, P.b.token)).room.id;
});

test('/api/health 가 AI 답·판정 첨부를 받는다고 알림', async () => {
  const health = await rawCall('GET', '/api/health');
  assert.equal(health.draftFiles, true);
  assert.equal(health.decisionFiles, true);
});

test('AI 답(ai_draft)에 내가 올린 파일을 붙이고, 질문한 사람이 받아 풂', async () => {
  const room = `/api/rooms/${T.room}`;
  T.question = (await call('POST', `${room}/messages`, { kind: 'question', body: '이번 스프린트에 다크 모드까지 될까요?', targetUserId: P.b.id, meta: { needsDecision: true } }, P.a.token)).messages[0];
  const file = await upload('b', '일정표.txt', '토큰 정리 3일, 적용 4일');
  const posted = await call('POST', `${room}/messages`, { kind: 'ai_draft', asAi: true, parentId: T.question.id, questionBasis: T.question.body, body: '이번 스프린트에는 어려워요.', files: [file.id], meta: { title: '다크 모드 일정' } }, P.b.token);
  const [draft, request] = posted.messages;
  assert.equal(draft.kind, 'ai_draft');
  assert.equal(request.kind, 'decision_request'); // 판정이 필요한 질문이면 예전처럼 판정 요청이 생김
  assert.deepEqual(draft.meta.files.map((f) => f.name), ['일정표.txt']);
  const row = srv.db.prepare('SELECT message_id FROM files WHERE id = ?').get(file.id);
  assert.equal(row.message_id, draft.id);
  // 질문한 사람이 받아 풀 수 있음(글이 풀려 파일 열쇠를 기억한 뒤)
  const seen = await call('GET', `${room}/messages/${draft.id}`, null, P.a.token);
  assert.equal(seen.message.meta.files[0].name, '일정표.txt');
  const got = await call.content(P.a.token).downloadFile(T.room, file.id);
  assert.equal(Buffer.from(got.bytes).toString(), '토큰 정리 3일, 적용 4일');
  T.request = request;
});

test('판정에 파일을 붙이면 판정 글에 붙고, 이름·열쇠는 잠긴 내용에만 있음', async () => {
  const room = `/api/rooms/${T.room}`;
  const file = await upload('b', '대비-측정.txt', '비밀번호 찾기 링크 대비 3.1:1');
  const out = await call('POST', `${room}/decisions`, { requestId: T.request.id, outcome: 'conditional', note: '색만 바꾸면 배포해도 돼요', files: [file.id] }, P.b.token);
  assert.equal(out.decision.outcome, 'conditional');
  assert.equal(out.decision.note, '색만 바꾸면 배포해도 돼요');
  assert.equal(out.message.kind, 'decision');
  assert.deepEqual(out.message.meta.files.map((f) => f.name), ['대비-측정.txt']);
  // 서버 DB 에는 파일 이름이 평문으로 남지 않음
  const stored = srv.db.prepare('SELECT meta, body FROM messages WHERE id = ?').get(out.message.id);
  assert.ok(!stored.meta.includes('대비-측정') && !stored.body.includes('대비-측정'));
  assert.equal(srv.db.prepare('SELECT message_id FROM files WHERE id = ?').get(file.id).message_id, out.message.id);
  // 같은 방 구성원(질문한 사람·다른 구성원)은 판정 글을 풀고 첨부를 받음
  for (const who of ['a', 'c']) {
    const seen = await call('GET', `${room}/messages/${out.message.id}`, null, P[who].token);
    assert.equal(seen.message.meta.files[0].name, '대비-측정.txt');
    const got = await call.content(P[who].token).downloadFile(T.room, file.id);
    assert.equal(Buffer.from(got.bytes).toString(), '비밀번호 찾기 링크 대비 3.1:1');
  }
});

test('판정 첨부의 권한: 남의 파일·붙은 파일·다른 방 파일·6개 이상은 거절하고 판정도 남지 않음', async () => {
  const room = `/api/rooms/${T.room}`;
  const question = (await call('POST', `${room}/messages`, { kind: 'question', body: '로그인 화면 개편안 배포해도 될까요?', targetUserId: P.b.id, meta: { needsDecision: true } }, P.a.token)).messages[0];
  const [, request] = (await call('POST', `${room}/messages`, { kind: 'ai_draft', asAi: true, parentId: question.id, questionBasis: question.body, body: '대비만 고치면 돼요.', meta: { title: '개편안' } }, P.b.token)).messages;
  const theirs = await upload('a', '가온의-파일.txt', 'x');
  const elsewhere = await upload('b', '다른방.txt', 'y', T.other);
  const attached = srv.db.prepare('SELECT id FROM files WHERE message_id IS NOT NULL').get().id;
  const raw = async (files) => rawCall('POST', `${room}/decisions`, { requestId: request.id, outcome: 'approve', body: `v1.${'A'.repeat(16)}.${'A'.repeat(32)}`, keyVersion: 1, files }, P.b.token);
  for (const files of [[theirs.id], [elsewhere.id], [attached], ['nope']]) {
    const r = await raw(files);
    assert.equal(r.status, 400);
    assert.equal(r.error.code, 'bad_file');
  }
  const many = [];
  for (let i = 0; i < 6; i += 1) many.push((await upload('b', `f${i}.txt`, `z${i}`)).id);
  const r = await raw(many);
  assert.equal(r.error.code, 'too_many_files');
  // 거절된 요청은 판정을 남기지 않아, 바른 첨부로 다시 판정할 수 있음
  assert.equal(srv.db.prepare('SELECT count(*) AS n FROM decisions WHERE request_id = ?').get(request.id).n, 0);
  const ok = await call('POST', `${room}/decisions`, { requestId: request.id, outcome: 'approve', note: '', files: many.slice(0, 2) }, P.b.token);
  assert.equal(ok.message.meta.files.length, 2);
});

test('첨부 없는 판정(옛 앱)과 ai_note 외 종류의 첨부 거절은 그대로', async () => {
  const room = `/api/rooms/${T.room}`;
  const question = (await call('POST', `${room}/messages`, { kind: 'question', body: '옛 앱 판정', targetUserId: P.b.id, meta: { needsDecision: true } }, P.a.token)).messages[0];
  const [, request] = (await call('POST', `${room}/messages`, { kind: 'ai_draft', asAi: true, parentId: question.id, questionBasis: question.body, body: '옛 답', meta: { title: '옛 판정' } }, P.b.token)).messages;
  const out = await call('POST', `${room}/decisions`, { requestId: request.id, outcome: 'reject', note: '이유' }, P.b.token);
  assert.equal(out.message.meta.files, undefined);
  // 다시 조사 요청(redraft)에는 여전히 첨부를 붙일 수 없음
  const file = await upload('b', 'r.txt', 'r');
  const q2 = (await call('POST', `${room}/messages`, { kind: 'question', body: '하나 더', targetUserId: P.b.id, meta: { needsDecision: true } }, P.a.token)).messages[0];
  const [, r2] = (await call('POST', `${room}/messages`, { kind: 'ai_draft', asAi: true, parentId: q2.id, questionBasis: q2.body, body: '답', meta: { title: 't' } }, P.b.token)).messages;
  const bad = await rawCall('POST', `${room}/messages`, { kind: 'redraft', parentId: r2.id, body: `v1.${'A'.repeat(16)}.${'A'.repeat(32)}`, keyVersion: 1, files: [file.id] }, P.b.token);
  assert.equal(bad.error.code, 'bad_file');
});

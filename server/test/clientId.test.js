// 보내자마자 보이기(앱의 낙관적 표시): 앱이 글마다 붙여 보내는 글 식별자(clientId)로, 응답을 받지 못해 같은 글을 다시 보내도 서버가 글을 한 번만 만듭니다.
//   · 같은 사람·같은 방·같은 식별자면 처음 만든 글을 그대로 돌려주고(repeated), 새 글 이벤트·알림도 다시 보내지 않습니다.
//   · 식별자가 다르거나 없으면(예전 앱) 지금처럼 새 글을 만듭니다. 모양이 맞지 않는 식별자는 없는 것으로 봅니다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { appClient, fileTransport, PROTO, ACK } from './support/client.js';
import { createRoomServer } from '../src/server.js';

let srv, base, dir;
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ohabout-clientid-'));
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
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO, 'X-Room-Ack': ACK, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...JSON.parse(await res.text()) };
}
const call = appClient(rawCall, { files: fileTransport(() => base), store: true });
const P = {};
let room;
const count = () => srv.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE room_id = ? AND kind = 'chat'").get(room).n;

test('준비: 두 사람과 방 하나', async () => {
  for (const [key, name] of [['a', '가온'], ['b', '나래']]) {
    await call('POST', '/api/signup', { email: `${key}@example.com`, name, password: 'password-test-1' });
    if (key !== 'a') await call('POST', `/api/admin/users/${(await call('GET', '/api/admin/users', null, P.a.token)).users.find((u) => u.email === `${key}@example.com`).id}`, { status: 'active', orgAdmin: false }, P.a.token);
    const out = await call('POST', '/api/login', { email: `${key}@example.com`, password: 'password-test-1' });
    P[key] = { id: out.user.id, token: out.token };
  }
  room = (await call('POST', '/api/rooms', { title: '보내기 시험', visibility: 'private', ai: 'none', invite: [{ userId: P.b.id }] }, P.a.token)).room.id;
  assert.ok(room);
});

test('같은 식별자로 다시 보내면 처음 만든 글을 돌려주고 새로 만들지 않음', async () => {
  const before = count();
  const first = await call('POST', `/api/rooms/${room}/messages`, { body: '안녕하세요', clientId: 'c-abcdef123456' }, P.a.token);
  assert.equal(first.messages.length, 1);
  assert.ok(!first.repeated);
  const again = await call('POST', `/api/rooms/${room}/messages`, { body: '안녕하세요', clientId: 'c-abcdef123456' }, P.a.token);
  assert.equal(again.repeated, true);
  assert.equal(again.messages[0].id, first.messages[0].id);
  assert.equal(count(), before + 1);
});

test('식별자가 다르거나, 없거나, 다른 사람이 같은 식별자를 쓰면 새 글', async () => {
  const before = count();
  await call('POST', `/api/rooms/${room}/messages`, { body: '둘째', clientId: 'c-zzzzzz999999' }, P.a.token);
  await call('POST', `/api/rooms/${room}/messages`, { body: '셋째' }, P.a.token);
  await call('POST', `/api/rooms/${room}/messages`, { body: '셋째' }, P.a.token);
  const other = await call('POST', `/api/rooms/${room}/messages`, { body: '나래의 글', clientId: 'c-abcdef123456' }, P.b.token);
  assert.ok(!other.repeated);
  assert.equal(other.messages[0].authorId, P.b.id);
  assert.equal(count(), before + 4);
});

test('모양이 맞지 않는 식별자는 없는 것으로 봄', async () => {
  const before = count();
  await call('POST', `/api/rooms/${room}/messages`, { body: '짧은 식별자', clientId: 'x' }, P.a.token);
  await call('POST', `/api/rooms/${room}/messages`, { body: '짧은 식별자', clientId: 'x' }, P.a.token);
  await call('POST', `/api/rooms/${room}/messages`, { body: '이상한 식별자', clientId: 'a b c d e f g h' }, P.a.token);
  assert.equal(count(), before + 3);
});

test('서버를 재시작해도 같은 clientId는 기존 메시지를 돌려주고 중복 생성하지 않음', async () => {
  const id = 'c-restart-unique-123';
  const first = await call('POST', `/api/rooms/${room}/messages`, { body: '재시작 전 메시지', clientId: id }, P.a.token);
  const before = count();
  await srv.close();
  srv = createRoomServer({ dbPath: join(dir, 'rooms.db'), rateLimit: false, backupDir: '' });
  await new Promise((resolve) => srv.server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  const repeated = await call('POST', `/api/rooms/${room}/messages`, { body: '재시작 전 메시지', clientId: id }, P.a.token);
  assert.equal(repeated.repeated, true);
  assert.equal(repeated.messages[0].id, first.messages[0].id);
  assert.equal(count(), before);
});

test('방 서버 재시작 뒤에도 검토한 제안의 건수와 원래 승인 번호를 조회한다', async () => {
  const made = await call('POST','/api/rooms',{title:'제안 재시작',kind:'feature',ai:'codex',invite:[{userId:P.b.id}]},P.a.token);
  const feature = (await call('GET', `/api/rooms/${made.room.id}`, null, P.a.token)).room;
  const path = `/api/rooms/${feature.id}/plans`;
  const body = {clientId:'plan-restart-001',expectedStageId:feature.stage,expectedStageSeq:feature.stageSeq,expectedPlanRevision:feature.planRevision,
    items:[{stageId:feature.stage,title:'검토표',note:'3개 확인'}],questions:[{to:P.b.id,text:'일정을 확인해 주세요.'}]};
  const sent = await call('POST',path+'/approve',body,P.a.token);
  assert.equal(sent.status,200,JSON.stringify(sent.error));
  assert.deepEqual(sent.receipt,{tasks:1,questions:1,reused:0});
  await srv.close();
  srv.db.close();
  srv = createRoomServer({dbPath:join(dir,'rooms.db'),rateLimit:false,backupDir:''});
  await new Promise(resolve => srv.server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  assert.deepEqual((await rawCall('GET',path+'/sent/'+body.clientId,null,P.a.token)).receipt,sent.receipt);
  const retry = await rawCall('POST',path+'/approve',{clientId:body.clientId},P.a.token);
  assert.equal(retry.repeated,true);
  assert.deepEqual(retry.receipt,sent.receipt);
  const snap = await call('GET',`/api/rooms/${feature.id}`,null,P.b.token);
  assert.equal(snap.tasks.length,1);
  assert.equal(snap.messages.filter(m=>m.kind==='question').length,1);
});

test('검토한 AI 답과 판정 요청은 첫 응답을 잃고 재전송해도 두 줄이 그대로 돌아온다', async () => {
  await call('POST', `/api/rooms/${room}/join`, {role:'검토',ai:'codex'},P.b.token);
  const post = (token, body) => call('POST', `/api/rooms/${room}/messages`, body, token);
  const question = await post(P.a.token, {kind:'question',targetUserId:P.b.id,body:'일정을 승인할까요?',meta:{needsDecision:true,decisionKind:'tech'}});
  const input = {kind:'ai_draft',asAi:true,parentId:question.messages[0].id,body:'첫 검토 답',meta:{title:'일정',sources:'공개 근거'},clientId:'answer-bundle-accepted'};
  const first = await post(P.b.token,input);
  assert.deepEqual(first.messages.map(m=>m.kind), ['ai_draft','decision_request']);
  const resent = await post(P.b.token,{ ...input, body:'나중 수정한 값' });
  assert.equal(resent.repeated,true);
  assert.deepEqual(resent.messages.map(m=>m.id),first.messages.map(m=>m.id));
  assert.equal(resent.messages[0].body,'첫 검토 답');
  const lookup = `/api/rooms/${room}/messages/sent/${input.clientId}`;
  assert.deepEqual((await call('GET',lookup,null,P.a.token)).messages,[]);
  assert.equal((await call('GET',lookup,null,P.b.token)).messages[0].body,'첫 검토 답');
});

test('같은 ID의 DM 재전송은 대화 나가기 전 메시지를 읽거나 다시 만들지 않는다', async () => {
  const dm = (await call('POST','/api/dm',{userId:P.b.id},P.a.token)).room.id;
  const path = `/api/rooms/${dm}/messages`;
  const input = {body:'DM 확인용 메시지',clientId:'dm-test-original'};
  const initial = await call('POST',path,input,P.a.token);
  assert.equal(initial.messages[0].body,input.body);
  await call('POST',`/api/rooms/${dm}/clear`,{},P.a.token);
  assert.equal((await call('GET',path+'/sent/'+input.clientId,null,P.a.token)).error.code,'post_unavailable');
  assert.equal((await call('POST',path,input,P.a.token)).error.code,'post_unavailable');
  await call('POST',`/api/rooms/${dm}/clear`,{},P.b.token);
  const again = await call('POST',path,input,P.a.token);
  assert.equal(again.error.code,'post_unavailable');
  assert.equal(srv.db.prepare("SELECT COUNT(*) n FROM messages WHERE room_id=? AND kind='chat'").get(dm).n,1);
  // 데이터 보존 정리로 원문 행 자체가 사라져도 요청 번호만 남고, 재전송이 원문을 되살리지 않습니다.
  srv.db.prepare('DELETE FROM messages WHERE id=?').run(initial.messages[0].id);
  assert.equal((await call('POST',path,input,P.a.token)).error.code,'post_unavailable');
  const receipt = srv.db.prepare('SELECT first_id, message_ids FROM message_client_receipts WHERE room_id=? AND user_id=? AND client_id=?').get(dm,P.a.id,input.clientId);
  assert.equal(receipt.first_id,null);
  assert.deepEqual(JSON.parse(receipt.message_ids),[]);
});

test('같은 clientId 동시 요청도 하나의 메시지만 커밋함', async () => {
  const id = 'c-concurrent-unique-123';
  const before = count();
  const responses = await Promise.all(Array.from({ length: 8 }, () => call('POST', `/api/rooms/${room}/messages`, { body: '동시 재시도', clientId: id }, P.a.token)));
  assert.equal(count(), before + 1);
  const ids = new Set(responses.map((response) => response.messages[0].id));
  assert.equal(ids.size, 1);
  assert.equal(responses.filter((response) => response.repeated).length, 7);
});

test('지난 대화를 숨긴 채널은 다시 초대받아도 전송 번호로 이전 글을 열거나 복구하지 못한다', async () => {
  const isolated = (await call('POST', '/api/rooms', {
    title: '재초대 점검', invite: [{ userId: P.b.id }],
  }, P.a.token)).room.id;
  const path = `/api/rooms/${isolated}`;
  assert.equal((await call('PATCH', path, { historyVisible: false }, P.a.token)).status, 200);
  const input = { body: '재초대 전 내 글', clientId: 'question-rejoin-test' };
  const first = await call('POST', path + '/messages', input, P.b.token);
  assert.equal(first.status, 200);
  const lookup = path + '/messages/sent/' + input.clientId;
  assert.deepEqual((await call('GET', `/api/rooms/${room}/messages/sent/${input.clientId}`, null, P.b.token)).messages, []);
  assert.equal((await call('POST', path + '/leave', {}, P.b.token)).status, 200);
  assert.equal((await call('GET', lookup, null, P.b.token)).error.code, 'no_room');
  assert.equal((await call('POST', path + '/members', { userId: P.b.id }, P.a.token)).status, 200);
  assert.equal((await call('GET', lookup, null, P.b.token)).error.code, 'post_unavailable');
  assert.equal((await call('POST', path + '/messages', input, P.b.token)).error.code, 'post_unavailable');
  assert.equal(srv.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE room_id=? AND kind='chat'").get(isolated).n, 1);
});

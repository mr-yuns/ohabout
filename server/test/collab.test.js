// AI 협업 기능 시험: 여러 사람에게 질문, 판정 기한과 알림, 방별 AI 지침, "내 차례", 결정 내보내기, 안 읽은 글 수
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { appClient } from './support/client.js';
import { createRoomServer } from '../src/server.js';

let srv, base;
const T = {};
const ID = {};
const DAY = 864e5;
before(async () => {
  srv = createRoomServer({ rateLimit: false, allowedDomain: 'example.com', dueCheckMs: 3600e3 });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
  const root = { email: 'operator@example.com', name: '앱 관리자', password: 'password-test-root' };
  await call('POST', '/api/signup', root);
  const admin = (await call('POST', '/api/login', root)).token;
  for (const [key, name] of [['plan', '정기획'], ['back', '윤백엔드'], ['pub', '한퍼블'], ['front', '김프론트'], ['out', '외부인']]) {
    const profile = { email: `${key}@example.com`, name, password: 'password-test-2' };
    const { user } = await call('POST', '/api/signup', profile);
    const approved = key === 'plan'
      ? await call('POST', `/api/admin/users/${user.id}`, { status: 'active' }, admin)
      : await rawCall('PATCH', `/api/org/users/${user.id}`, { status: 'active' }, T.plan);
    assert.equal(approved.status, 200, approved.error?.message);
    T[key] = (await call('POST', '/api/login', profile)).token;
  }
  for (const u of (await call('GET', '/api/users?q=', null, T.plan)).users) ID[u.email.split('@')[0]] = u.id;
  // 비공개 방: 윤백엔드가 만들고 정기획·한퍼블·김프론트를 초대(외부인은 구성원이 아님). 윤백엔드·한퍼블은 AI 를 씁니다.
  const snap = await call('POST', '/api/rooms', { title: '주문 취소 개선', visibility: 'private', ai: 'claude', invite: [{ userId: ID.plan }, { userId: ID.pub }, { userId: ID.front }] }, T.back);
  assert.equal(snap.status, 200, snap.error?.message);
  T.room = snap.room.id;
  await call('POST', `/api/rooms/${T.room}/join`, { ai: 'codex', role: '퍼블리싱' }, T.pub);
});
after(() => srv.close());

// 앱이 하듯 비밀번호를 로그인용 값으로 바꿔 보냅니다(support/client.js).
const call = appClient(rawCall);
async function rawCall(method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Room-Proto': '3', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json()) };
}
const ws = (token, viewing) => new Promise((resolve) => {
  // 앱처럼 주소에 토큰을 싣지 않고 붙은 뒤 첫 메시지로 인증합니다(주소에 토큰을 실은 연결은 서버가 받지 않음). hello 가 오면 연결된 것입니다.
  const s = new WebSocket(`${base.replace('http', 'ws')}/ws`);
  s.events = [];
  s.on('message', (raw) => {
    const m = JSON.parse(raw);
    s.events.push(m);
    if (m.type === 'hello') { if (viewing) s.send(JSON.stringify({ type: 'view', roomId: viewing })); resolve(s); }
  });
  s.on('open', () => s.send(JSON.stringify({ type: 'auth', token, proto: 3 })));
});
const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const post = (token, body, room = T.room) => call('POST', `/api/rooms/${room}/messages`, body, token);
const ask = (token, body, extra = {}, room = T.room) => post(token, { kind: 'question', body, ...extra }, room);
const draft = (token, questionId, body, meta = {}, room = T.room) => post(token, { kind: 'ai_draft', asAi: true, parentId: questionId, body, meta: { title: '답 제목', ...meta } }, room);
const notifies = (s, kind) => s.events.filter((e) => e.type === 'notify' && e.kind === kind);

test('a reviewed reply and its decision commit together and recover by receipt', async () => {
  const {room} = await call('POST', '/api/rooms', {title:'Policy decision', kind:'discussion', visibility:'private',
    ai:'none', invite:[{userId:ID.back}, {userId:ID.pub}]}, T.plan);
  const path = `/api/rooms/${room.id}`;
  for (const token of [T.back, T.pub]) await call('POST', path + '/join', {ai:'none'}, token);
  const [question] = (await ask(T.plan, 'What is the new return window?', {targetUserId:ID.back, meta:{needsDecision:true}}, room.id)).messages;
  const route = path + '/questions/' + question.id + '/decision-reply';
  const input = {body:'Extend the return window by seven days.', questionBasis:question.body,
    expectedQuestionRev:question.bodyRev, clientId:'review-answer-one-tap'};
  assert.notEqual((await call('POST',route,input,T.pub)).status,200);
  const stale = await call('POST',route,{...input,expectedQuestionRev:question.bodyRev+1},T.back);
  assert.equal(stale.error.code,'question_changed');
  const probe = await call('GET',path+'?latest=1',null,T.back);
  assert.equal(probe.decisions.length,0);

  const [one,two] = await Promise.all([call('POST',route,input,T.back),call('POST',route,input,T.back)]);
  assert.equal(one.status, 200, JSON.stringify(one.error));
  assert.equal(two.status, 200, JSON.stringify(two.error));
  assert.equal(Number(!!one.repeated)+Number(!!two.repeated),1);
  assert.deepEqual(one.messages.map(m=>m.kind), ['chat','decision_request','decision']);
  assert.deepEqual(one.messages.map(m=>m.id), two.messages.map(m=>m.id));
  assert.equal(one.decision.note, input.body);
  const receipt = await call('GET',path+'/messages/sent/'+input.clientId,null,T.back);
  assert.deepEqual(receipt.messages.map(m=>m.id), one.messages.map(m=>m.id));
  assert.equal((await call('POST',route,{...input,clientId:'another-device-reply'},T.back)).error.code,'decided');
  const shared = await call('GET',path+'?latest=1',null,T.pub);
  assert.equal(shared.decisions.length,1);
  assert.equal(shared.decisions[0].title, question.body);
  assert.equal(shared.decisions[0].note, input.body);
  const raw = await rawCall('GET',path+'?latest=1',null,T.pub);
  assert.ok(!JSON.stringify(raw).includes(input.body));
  assert.ok(!JSON.stringify(raw).includes(question.body));

  const edit = await call('PATCH',path+'/messages/'+question.id,{body:'What is the revised window?',expectedBodyRev:question.bodyRev},T.plan);
  assert.equal(edit.status,200);
  assert.equal((await call('POST',route,{...input,clientId:'old-screen-answer'},T.back)).error.code,'question_changed');
  const newRevision = {...input,body:'Change it to ten days.',questionBasis:edit.message.body,expectedQuestionRev:edit.message.bodyRev};
  const concurrent = await Promise.all(['device-one-answer','device-two-answer'].map(clientId=>
    call('POST',route,{...newRevision,clientId},T.back)));
  assert.deepEqual(concurrent.map(r=>r.status).sort(), [200,409]);
  assert.equal(concurrent.find(r=>r.status===200).decision.note, newRevision.body);
  const [other] = (await ask(T.plan,'Different question', {targetUserId:ID.back,meta:{needsDecision:true}},room.id)).messages;
  assert.equal((await call('POST',path+'/questions/'+other.id+'/decision-reply',input,T.back)).error.code,'post_unavailable');
  // Force the last write to fail after a valid reply and request have been prepared.
  const failId = 'rollback-entire-decision';
  const wire = await rawCall('GET',path+'/messages/sent/'+input.clientId,null,T.back);
  const invalid = {body:wire.messages[0].body,requestBody:wire.messages[1].body,decisionBody:'invalid',
    keyVersion:wire.messages[0].keyVersion,expectedQuestionRev:other.bodyRev,clientId:failId};
  assert.equal((await rawCall('POST',path+'/questions/'+other.id+'/decision-reply',invalid,T.back)).status,400);
  assert.deepEqual((await call('GET',path+'/messages/sent/'+failId,null,T.back)).messages,[]);
  const retry = await call('POST',path+'/questions/'+other.id+'/decision-reply',{...input,clientId:failId,expectedQuestionRev:other.bodyRev,questionBasis:other.body},T.back);
  assert.equal(retry.status,200);

});

test('답과 함께 고른 판정(동의·조건부·반대)이 그대로 남고, 고르지 않은 옛 앱의 답은 "답변으로 정함"이다', async t => {
  assert.equal((await call('GET', '/api/me', null, T.back)).user.features.decisionReplyOutcome, true);
  const {room} = await call('POST', '/api/rooms', {title:'Refund decision', kind:'discussion', visibility:'private', ai:'none', invite:[{userId:ID.back}]}, T.plan);
  t.after(() => call('PATCH', `/api/rooms/${room.id}`, { archived: true }, T.plan));
  const path = `/api/rooms/${room.id}`;
  await call('POST', path + '/join', {ai:'none'}, T.back);
  for (const [i, [outcome, choice]] of [['reject'], ['conditional'], ['approve'], [undefined, 'reply']].entries()) {
    const [question] = (await ask(T.plan, `Keep refunds ${i}?`, {targetUserId:ID.back, meta:{needsDecision:true, decisionKind:'review'}}, room.id)).messages;
    const input = {body:'**No.** It hides the total.', questionBasis:question.body, expectedQuestionRev:question.bodyRev, clientId:`outcome-choice-${i}`, ...(outcome ? {outcome} : {})};
    const sent = await call('POST', `${path}/questions/${question.id}/decision-reply`, input, T.back);
    assert.equal(sent.status, 200, JSON.stringify(sent.error));
    assert.deepEqual([sent.decision.outcome, sent.decision.choice], [outcome || 'approve', choice]);
    assert.equal(sent.messages[2].meta.outcome, outcome || 'approve');
  }
  const [question] = (await ask(T.plan, 'Keep refunds?', {targetUserId:ID.back, meta:{needsDecision:true}}, room.id)).messages;
  const bad = await call('POST', `${path}/questions/${question.id}/decision-reply`, {body:'x', questionBasis:question.body, expectedQuestionRev:question.bodyRev, clientId:'outcome-choice-bad', outcome:'chosen'}, T.back);
  assert.equal(bad.error.code, 'bad_outcome');
  assert.deepEqual((await call('GET', path + '/messages/sent/outcome-choice-bad', null, T.back)).messages, [], '거절하면 답도 올라가지 않음');
});

test('only the recipient can start a workspace decision review, including on an older client', async t => {
  const { room } = await call('POST', '/api/rooms', { title: 'Artwork', visibility: 'private', ai: 'claude',
    invite: [{ userId: ID.pub }] }, T.back);
  t.after(() => call('PATCH', `/api/rooms/${room.id}`, { archived: true }, T.back));
  await call('POST', `/api/rooms/${room.id}/join`, { ai: 'claude' }, T.pub);
  const path = `/api/rooms/${room.id}/messages`;
  const { messages } = await call('POST', path, { kind: 'question', targetUserId: ID.pub, body: 'Review the artwork?',
    meta: { needsDecision: true, decisionKind: 'review', workspaceReview: true } }, T.back);
  const question = messages[0];
  assert.equal(question.meta.workspaceReview, true);
  const inbox = await call('GET', `/api/rooms/${room.id}/open-questions`, null, T.pub);
  assert.equal(inbox.questions.find(q => q.id === question.id)?.meta.workspaceReview, true);
  const claim = `${path}/${question.id}/claim`;
  assert.equal((await call('POST', claim, { device: 'old-mac', onlyIfUnanswered: true }, T.pub)).status, 409);
  assert.equal((await call('POST', claim, { device: 'old-mac' }, T.back)).status, 403);
  assert.equal((await call('POST', claim, { device: 'old-mac' }, T.pub)).status, 200);
  await call('POST', claim, { device: 'old-mac', release: true }, T.pub);
});

test('직접 답한 담당자의 늦은 자동 조사는 판정을 다시 열지 않고 수동 공유와 다른 담당자의 답은 허용한다', async t => {
  const { room } = await call('POST', '/api/rooms', {
    title: '직접 답과 자동 조사', visibility: 'private', ai: 'none', invite: [{ userId: ID.back }, { userId: ID.pub }],
  }, T.plan);
  t.after(() => call('PATCH', `/api/rooms/${room.id}`, { archived: true }, T.plan));
  const path = `/api/rooms/${room.id}`;
  for (const token of [T.back, T.pub]) await call('POST', path + '/join', { ai: 'codex' }, token);
  const [question] = (await ask(T.plan, '검토해 주세요.', {
    targetUserIds: [ID.back, ID.pub], meta: { needsDecision: true },
  }, room.id)).messages;
  const claim = () => call('POST', `${path}/messages/${question.id}/claim`, { device: 'auto-test', onlyIfUnanswered: true }, T.back);
  const publish = (token, extra) => post(token, {
    kind: 'ai_draft', asAi: true, parentId: question.id, body: '추가 검토', ...extra,
  }, room.id);
  const automatic = { onlyIfUnanswered: true, clientId: 'automatic-result-1' };
  assert.equal((await claim()).ok, true);
  const [, direct] = (await post(T.back, { kind: 'chat', threadId: question.id, body: '직접 확인했습니다.' }, room.id)).messages;
  assert.equal((await publish(T.back, automatic)).error.code, 'answered');
  assert.equal((await claim()).error.code, 'answered');
  await call('POST', path + '/decisions', { requestId: direct.id, outcome: 'approve' }, T.back);
  assert.equal((await publish(T.back, automatic)).error.code, 'answered');
  const snap = await call('GET', path + '?latest=1', null, T.plan);
  assert.equal(snap.messages.filter(m => m.kind === 'ai_draft').length, 0);
  assert.deepEqual(snap.decisions.map(d => [d.requestId, d.outcome]), [[direct.id, 'approve']]);
  assert.equal((await call('GET', '/api/my-turn', null, T.back)).decisions.filter(d => d.roomId === room.id).length, 0);
  const other = await publish(T.pub, automatic);
  assert.equal(other.messages[1].targetUserId, ID.pub);
  assert.equal((await publish(T.pub, automatic)).repeated, true);
  assert.equal((await publish(T.back, { clientId: 'reviewed-result-1' })).messages[1].targetUserId, ID.back);
});

test('질문 수정과 AI 답 게시가 겹치면 오래된 답을 거절하고 최신 판만 한 번 저장', async () => {
  const { room } = await call('POST', '/api/rooms', { title:'배포 일정 수정', kind:'discussion', ai:'none', invite:[{userId:ID.pub},{userId:ID.front}] }, T.plan);
  const path = `/api/rooms/${room.id}`;
  await call('POST', path+'/join', { ai:'codex' }, T.plan);
  await call('POST', path+'/join', { ai:'codex' }, T.pub);
  const qn = (await ask(T.plan, '금요일 배포 가능 여부를 확인해 주세요.', { targetUserId: ID.pub, meta:{needsDecision:true} }, room.id)).messages[0];
  const oldRev = qn.bodyRev;
  const edited = await call('PATCH', `/api/rooms/${room.id}/messages/${qn.id}`, { body: '월요일 배포 가능 여부를 확인해 주세요.' }, T.plan);
  assert.equal(edited.message.bodyRev, oldRev + 1);
  const stale = await post(T.pub, { kind: 'ai_draft', asAi: true, parentId: qn.id, body: '금요일 기준 답', expectedQuestionRev: oldRev, clientId: 'question-revision-stale' }, room.id);
  assert.equal(stale.error.code, 'question_changed');
  const close = await call('POST', `${path}/messages/${qn.id}/close`, {expectedQuestionRev:oldRev}, T.pub);
  assert.equal(close.error.code,'question_changed');
  const noteByOther = await post(T.plan,{kind:'ai_note',asAi:true,body:'시험 안내',meta:{replyTo:qn.id,questionChanged:true}},room.id);
  assert.equal(noteByOther.error.code,'bad_question_changed');
  const afterStale = await call('GET', `/api/rooms/${room.id}?latest=1`, null, T.plan);
  assert.ok(!afterStale.messages.some(m => m.kind === 'ai_draft' || m.kind === 'decision_request'));
  const fresh = await post(T.pub, { kind: 'ai_draft', asAi: true, parentId: qn.id, body: '월요일 기준 답', expectedQuestionRev: edited.message.bodyRev, clientId: 'question-revision-fresh' }, room.id);
  assert.deepEqual(fresh.messages.map((m) => m.kind), ['ai_draft', 'decision_request']);
  const repeated = await post(T.pub, { kind: 'ai_draft', asAi: true, parentId: qn.id, body: '다른 답', expectedQuestionRev: oldRev, clientId: 'question-revision-fresh' }, room.id);
  assert.equal(repeated.repeated, true);
  assert.deepEqual(repeated.messages.map(m => m.id), fresh.messages.map(m => m.id));
  const final = await call('GET', `/api/rooms/${room.id}?latest=1`, null, T.plan);
  assert.equal(final.messages.filter(m => m.kind === 'decision_request').length, 1);
  assert.deepEqual(final.messages.filter((m) => m.kind === 'ai_draft' && m.parentId === qn.id).map((m) => m.body), ['월요일 기준 답']);
  await call('POST', `/api/rooms/${room.id}/join`, { ai: 'codex', role: '프론트' }, T.front);
  const legacy = await ask(T.plan, '옛 앱 질문', { targetUserId: ID.front }, room.id);
  await call('PATCH', `/api/rooms/${room.id}/messages/${legacy.messages[0].id}`, { body: '옛 앱 질문 수정' }, T.plan);
  const legacyDraft = await post(T.front, { kind: 'ai_draft', asAi: true, parentId: legacy.messages[0].id, body: '옛 앱 답' }, room.id);
  assert.equal(legacyDraft.messages[0].kind, 'ai_draft');
});

test('게시된 AI 답 이후 원문이 바뀌면 이전 판정은 보존하고 수정된 질문의 새 요청만 승인한다', async () => {
  const { room } = await call('POST', '/api/rooms', {title:'게시 후 조건 변경',kind:'discussion',visibility:'private',ai:'none',invite:[{userId:ID.back}]}, T.plan);
  const path = `/api/rooms/${room.id}`;
  await call('POST',path+'/join',{ai:'codex'},T.back);
  const qn = (await ask(T.plan,'금요일 배포',{targetUserId:ID.back,meta:{needsDecision:true}},room.id)).messages[0];
  const answer = async (rev,body,redraft=false) => (await post(T.back,{kind:'ai_draft',asAi:true,parentId:qn.id,expectedQuestionRev:rev,body,meta:{redraft,title:'배포 검토'}},room.id)).messages;
  const [friday, old] = await answer(qn.bodyRev,'금요일 기준 답');
  const decide = id => call('POST',path+'/decisions',{requestId:id,outcome:'approve'},T.back);
  const monday = (await call('PATCH',path+'/messages/'+qn.id,{body:'월요일 배포'},T.plan)).message;
  assert.equal(monday.body,'월요일 배포');
  for (const token of [T.plan,T.back]) {
    const snap = await call('GET',path+'?latest=1',null,token);
    assert.equal(snap.messages.find(m=>m.id===friday.id).meta.outdatedQuestion,true);
    assert.equal(snap.messages.find(m=>m.id===old.id).meta.outdatedQuestion,true);
    assert.equal(snap.messages.find(m=>m.id===qn.id).questionDecisions[0].outdatedQuestion,true);
    assert.equal(snap.openRequests.find(r=>r.id===old.id).outdatedQuestion,true);
  }
  const mine = await call('GET','/api/my-turn',null,T.back);
  assert.equal(mine.decisions.find(d=>d.messageId===old.id).outdatedQuestion,true);
  const denied=await decide(old.id);
  assert.deepEqual([denied.status,denied.error.code],[409,'question_changed']);
  assert.equal((await call('GET',path+'?latest=1',null,T.plan)).decisions.length,0);
  const [current,fresh]=await answer(monday.bodyRev,'월요일 기준 답',true);
  assert.equal(current.meta.questionRev,monday.bodyRev);
  assert.equal(fresh.meta.outdatedQuestion,undefined);
  assert.equal((await decide(fresh.id)).decision.outcome,'approve');
  const end=await call('GET',path+'?latest=1',null,T.plan);
  assert.equal(end.messages.find(m=>m.id===old.id).decision.outcome,'superseded');
  assert.deepEqual(end.decisions.map(d=>d.requestId),[fresh.id]);
  assert.deepEqual(end.messages.filter(m=>m.kind==='ai_draft').map(m=>m.body),['금요일 기준 답','월요일 기준 답']);
});

test('구형 미결 요청은 게시 후 원문 수정 시각으로 구분하고, 새 원문에 직접 쓴 답만 판정한다', async () => {
  const {room} = await call('POST', '/api/rooms', {title:'판정 호환',kind:'discussion',ai:'none',invite:[{userId:ID.back}]}, T.plan);
  const path = `/api/rooms/${room.id}`;
  await call('POST',path+'/join',{ai:'codex'},T.back);
  const makeQuestion = async () => (await ask(T.plan,'금요일 기준',{targetUserId:ID.back,meta:{needsDecision:true}},room.id)).messages[0];
  const qn = await makeQuestion();
  const [answer, request] = (await draft(T.back, qn.id, '확인했습니다.', {}, room.id)).messages;
  srv.db.prepare("UPDATE messages SET meta=json_remove(meta,'$.questionRev'), created_at=? WHERE id IN (?,?)")
    .run('2026-01-01T00:00:00.000Z',answer.id,request.id);
  await call('PATCH',path+'/messages/'+qn.id,{body:'월요일 기준'},T.plan);
  const old = (await call('GET',path+'/messages/'+request.id,null,T.back)).message;
  assert.equal(old.meta.outdatedQuestion,true);
  const sample = (await call('GET',path+'?around='+qn.id+'&limit=1',null,T.plan)).messages[0];
  assert.equal(sample.questionDecisions[0].outdatedQuestion,true);
  const normal = await makeQuestion();
  const [first,direct] = (await post(T.back,{kind:'chat',threadId:normal.id,body:'해당 조건이면 가능합니다.',expectedQuestionRev:normal.bodyRev},room.id)).messages;
  assert.equal(direct.meta.direct,true);
  assert.equal(direct.meta.questionRev,normal.bodyRev);
  srv.db.prepare("UPDATE messages SET meta=json_remove(meta,'$.questionRev'), created_at=? WHERE id=?").run('2026-01-01T00:00:00.000Z',direct.id);
  const latest = (await call('PATCH',path+'/messages/'+normal.id,{body:'월요일 기준'},T.plan)).message;
  const get = async id => (await call('GET',path+'/messages/'+id,null,T.back)).message;
  const decide = id => call('POST',path+'/decisions',{requestId:id,outcome:'approve'},T.back);
  assert.equal((await get(direct.id)).meta.outdatedQuestion,true);
  assert.equal((await decide(direct.id)).error.code,'question_changed');
  const [second,fresh] = (await post(T.back,{kind:'chat',threadId:normal.id,body:'월요일 조건도 확인했어요.',expectedQuestionRev:latest.bodyRev},room.id)).messages;
  assert.equal(fresh.meta.questionRev,latest.bodyRev);
  assert.ok(!fresh.meta.outdatedQuestion);
  assert.equal((await get(direct.id)).decision.outcome,'superseded');
  // 다른 기기의 오프라인 답이 늦게 도착해도 월요일 판정 요청은 그대로 남습니다.
  const delayed=await post(T.back,{kind:'chat',threadId:normal.id,body:'예전 화면에서 작성한 금요일 답',expectedQuestionRev:normal.bodyRev},room.id);
  assert.equal(delayed.messages.length,1);
  assert.equal(delayed.messages[0].meta.outdatedQuestion,true);
  assert.equal((await get(fresh.id)).decision,null);
  assert.equal((await decide(fresh.id)).decision.outcome,'approve');
  const thread = await call('GET',path+'/threads/'+normal.id,null,T.back);
  assert.deepEqual(thread.replies.map(m => [m.id,!!m.meta.outdatedQuestion]), [[first.id,true],[second.id,false],[delayed.messages[0].id,true]]);
  assert.equal(thread.replies[0].body,'해당 조건이면 가능합니다.');
});

test('여러 사람에게 질문: 질문은 하나, 받은 사람마다 따로 답하고 따로 판정', async () => {
  const sBack = await ws(T.back);
  const sPub = await ws(T.pub);
  const sFront = await ws(T.front);
  const r = await ask(T.plan, '취소 사유를 필수로 받아도 될까요?', { targetUserIds: [ID.back, ID.pub], meta: { needsDecision: true } });
  assert.equal(r.messages.length, 1); // 방에는 질문 하나
  const qn = r.messages[0];
  assert.equal(qn.targetUserId, ID.back);
  assert.deepEqual(qn.meta.targets.map((t) => t.userId), [ID.back, ID.pub]);
  assert.deepEqual(qn.meta.targets.map((t) => t.name), ['윤백엔드', '한퍼블']);
  assert.deepEqual(qn.meta.targets.map((t) => t.ai), ['claude', 'codex']);
  await wait();
  // 받은 두 사람에게만 질문 알림이 가고, 받지 않은 사람에게는 가지 않음
  assert.equal(notifies(sBack, 'question').length, 1);
  assert.equal(notifies(sPub, 'question').length, 1);
  assert.equal(notifies(sFront, 'question').length, 0);

  // 각자의 AI 가 맡을 질문 목록에 둘 다 보이고, 받지 않은 사람에게는 안 보임
  const open = async (k) => (await call('GET', `/api/rooms/${T.room}/open-questions`, null, T[k])).questions.map((x) => x.id);
  assert.ok((await open('back')).includes(qn.id));
  assert.ok((await open('pub')).includes(qn.id));
  assert.ok(!(await open('front')).includes(qn.id));

  // 맡기는 사람마다 따로: 두 사람의 기기가 같은 질문을 동시에 맡을 수 있고, 같은 사람의 다른 기기는 못 맡음
  const claim = (k, device, extra = {}) => call('POST', `/api/rooms/${T.room}/messages/${qn.id}/claim`, { device, ...extra }, T[k]);
  assert.equal((await claim('back', 'mac-b1')).ok, true);
  assert.equal((await claim('pub', 'mac-p1')).ok, true);
  assert.equal((await claim('back', 'mac-b2')).error.code, 'claimed');
  assert.equal((await claim('front', 'mac-f1')).error.code, 'not_target');
  // 맡은 기기 정보는 밖으로 나가지 않음
  assert.equal((await call('GET', `/api/rooms/${T.room}/messages/${qn.id}`, null, T.plan)).message.meta.claims, undefined);
  // 조사 실패: 맡은 기기가 풀면서 적으면 물어본 사람에게도 그 사람만 실패로 보이고(봇이 꺼져 안내 글을 못 올려도), 다시 맡으면 지워짐
  const failedBy = async () => (await call('GET', `/api/rooms/${T.room}/messages/${qn.id}`, null, T.plan)).message.meta.failedBy;
  assert.equal((await claim('back', 'mac-b2', { release: true, failed: true })).ok, true);
  assert.equal(await failedBy(), undefined, '다른 기기가 조사하는 중이면 실패로 적지 않음');
  assert.equal((await claim('back', 'mac-b1', { release: true })).ok, true);
  assert.equal(await failedBy(), undefined, '실패라고 하지 않은 풀기');
  assert.equal((await claim('back', 'mac-b1', { release: true, failed: true })).ok, true);
  assert.equal((await claim('back', 'mac-b1', { release: true, failed: true })).ok, true);
  assert.deepEqual(await failedBy(), [ID.back]);
  assert.equal((await claim('front', 'mac-f1', { release: true, failed: true })).error.code, 'not_target');
  // 멈췄거나 취소한 질문은 같은 사람의 다른 Mac 도 스스로 맡지 못하고(옛 앱의 자동 맡기도 같은 모양), 사람이 누른 [다시 조사]만 맡음. 남의 맡기는 그대로
  assert.equal((await claim('back', 'mac-b2', { onlyIfUnanswered: true })).error.code, 'closed');
  assert.deepEqual(await failedBy(), [ID.back], '거절된 맡기는 표시를 지우지 않음');
  assert.equal((await claim('pub', 'mac-p1', { onlyIfUnanswered: true })).ok, true);
  assert.equal((await claim('back', 'mac-b2', { onlyIfUnanswered: true, manual: true })).ok, true);
  assert.equal(await failedBy(), undefined);
  assert.equal((await claim('back', 'mac-b2', { release: true, failed: true })).ok, true);
  assert.equal((await claim('back', 'mac-b1')).ok, true, '옛 앱의 [다시 조사]');
  assert.equal(await failedBy(), undefined);

  // 한도로 조사하지 않음: 물어본 사람에게 보이지만, 같은 사람의 다른 Mac 은 스스로 맡을 수 있고 맡으면 지워짐
  const marks = async () => { const { limitedBy, failedBy: f } = (await call('GET', `/api/rooms/${T.room}/messages/${qn.id}`, null, T.plan)).message.meta; return [limitedBy, f]; };
  assert.equal((await claim('back', 'mac-b2', { release: true, limited: true })).ok, true);
  assert.deepEqual(await marks(), [undefined, undefined], '다른 기기가 조사하는 중이면 적지 않음');
  assert.equal((await claim('back', 'mac-b1', { release: true })).ok, true);
  assert.equal((await claim('back', 'mac-b1', { release: true, limited: true })).ok, true);
  assert.equal((await claim('back', 'mac-b1', { release: true, limited: true })).ok, true);
  assert.deepEqual(await marks(), [[ID.back], undefined]);
  assert.equal((await claim('back', 'mac-b2', { onlyIfUnanswered: true })).ok, true);
  assert.deepEqual(await marks(), [undefined, undefined]);
  assert.equal((await claim('back', 'mac-b2', { release: true, limited: true })).ok, true);
  assert.equal((await claim('back', 'mac-b2', { release: true, failed: true })).ok, true);
  assert.deepEqual(await marks(), [undefined, [ID.back]], '그 뒤에 멈추거나 실패하면 실패로');
  assert.equal((await claim('back', 'mac-b1', { release: true, limited: true })).ok, true);
  assert.deepEqual(await marks(), [undefined, [ID.back]], '멈춘 질문은 멈춘 채로');
  assert.equal((await claim('back', 'mac-b1')).ok, true);

  // 받지 않은 사람은 답을 올릴 수 없음
  await call('POST', `/api/rooms/${T.room}/join`, { ai: 'claude' }, T.front);
  assert.equal((await draft(T.front, qn.id, '제가 답할게요')).error.code, 'not_target');

  // 윤백엔드의 AI 가 답하면 윤백엔드에게만 판정 요청이 생김
  const d1 = await draft(T.back, qn.id, '가능해요. 서버에서 사유 값을 이미 받고 있어요.');
  assert.deepEqual(d1.messages.map((m) => m.kind), ['ai_draft', 'decision_request']);
  assert.equal(d1.messages[1].targetUserId, ID.back);
  // 같은 사람이 또 답할 수는 없지만, 다른 받은 사람은 자기 답을 올릴 수 있음
  assert.equal((await draft(T.back, qn.id, '또 답')).error.code, 'answered');
  assert.equal((await claim('back', 'mac-b1')).error.code, 'answered');
  assert.ok(!(await open('back')).includes(qn.id));
  assert.ok((await open('pub')).includes(qn.id));
  const d2 = await draft(T.pub, qn.id, '화면에서는 입력칸 하나를 더하면 돼요.');
  assert.deepEqual(d2.messages.map((m) => m.kind), ['ai_draft', 'decision_request']);
  assert.equal(d2.messages[1].targetUserId, ID.pub);

  // 한퍼블이 다시 조사해 답을 올리면 한퍼블의 이전 요청만 닫히고, 윤백엔드의 요청은 그대로
  const d3 = await draft(T.pub, qn.id, '다시 보니 입력칸 두 개가 필요해요.', { redraft: true });
  const snap = await call('GET', `/api/rooms/${T.room}`, null, T.plan);
  const reqOf = (id) => snap.messages.find((m) => m.id === id);
  assert.equal(reqOf(d2.messages[1].id).decision.outcome, 'superseded');
  assert.equal(reqOf(d1.messages[1].id).decision, null);
  assert.equal(reqOf(d3.messages[1].id).decision, null);

  // 판정은 각자 자기 요청만
  assert.equal((await call('POST', `/api/rooms/${T.room}/decisions`, { requestId: d1.messages[1].id, outcome: 'approve' }, T.pub)).error.code, 'not_decider');
  const firstDecision = await call('POST', `/api/rooms/${T.room}/decisions`, { requestId: d1.messages[1].id, outcome: 'approve' }, T.back);
  assert.equal(firstDecision.decision.outcome, 'approve');
  assert.equal(firstDecision.decision.decisionKind, 'tech');
  const thirdDecision = await call('POST', `/api/rooms/${T.room}/decisions`, { requestId: d3.messages[1].id, outcome: 'conditional', note: '입력칸은 하나로' }, T.pub);
  assert.equal(thirdDecision.decision.outcome, 'conditional');
  assert.equal(thirdDecision.decision.decisionKind, 'tech');
  for (const s of [sBack, sPub, sFront]) s.close();
});

test('8일 전 원문 한 건을 읽어도 페이지 밖의 수신자별 최신 판정과 대기를 돌려준다', async () => {
  const { room } = await call('POST', '/api/rooms', { title: '지난주 판정', visibility: 'private', ai: 'none', invite: [{ userId: ID.back }, { userId: ID.pub }] }, T.plan);
  const path = `/api/rooms/${room.id}`;
  const [question] = (await ask(T.plan, '지난주 질문', { targetUserIds: [ID.back, ID.pub], meta: { needsDecision: true } }, room.id)).messages;
  const read = async () => (await call('GET', `${path}?around=${question.id}&limit=1`, null, T.plan)).messages;
  assert.deepEqual((await read())[0].questionDecisions, []);
  const answer = async (who, body) => (await post(T[who], { kind: 'chat', threadId: question.id, body }, room.id)).messages.find(m => m.kind === 'decision_request');
  const back = await answer('back', '가능합니다.');
  await call('POST', `${path}/decisions`, { requestId: back.id, outcome: 'approve' }, T.back);
  const pub = await answer('pub', '검토 중입니다.');
  srv.db.prepare('UPDATE messages SET created_at = ? WHERE room_id = ?').run(new Date(Date.now() - 8 * 864e5).toISOString(), room.id);
  const [original] = await read();
  assert.equal(original.id, question.id);
  const records = [
    { requestId: back.id, targetUserId: ID.back, outcome: 'approve', questionRev:question.bodyRev },
    { requestId: pub.id, targetUserId: ID.pub, outcome: null, questionRev:question.bodyRev },
  ];
  assert.deepEqual(original.questionDecisions, records);
  assert.deepEqual((await call('GET', `${path}/messages/${question.id}`, null, T.plan)).message.questionDecisions, records);
  assert.equal((await call('GET', `${path}/messages/${question.id}`, null, T.out)).status, 404);
});

test('여러 사람에게 질문: 닫기는 닫은 사람만, 받을 수 없는 사람·사람 수·AI 질문 제한', async () => {
  const qn = (await ask(T.plan, '배포 날짜를 금요일로 해도 될까요?', { targetUserIds: [ID.back, ID.pub] })).messages[0];
  // 윤백엔드가 AI 답을 올리지 않기로 해도 한퍼블의 AI 는 계속 맡을 수 있음
  assert.equal((await call('POST', `/api/rooms/${T.room}/messages/${qn.id}/close`, {}, T.back)).ok, true);
  const after = (await call('GET', `/api/rooms/${T.room}/messages/${qn.id}`, null, T.plan)).message;
  assert.deepEqual(after.meta.closedBy, [ID.back]);
  assert.equal(after.meta.closed, undefined);
  assert.equal((await call('POST', `/api/rooms/${T.room}/messages/${qn.id}/claim`, { device: 'mac-b1' }, T.back)).error.code, 'closed');
  assert.equal((await call('POST', `/api/rooms/${T.room}/messages/${qn.id}/claim`, { device: 'mac-p1' }, T.pub)).ok, true);
  const open = async (k) => (await call('GET', `/api/rooms/${T.room}/open-questions`, null, T[k])).questions.map((x) => x.id);
  assert.ok(!(await open('back')).includes(qn.id));
  assert.ok((await open('pub')).includes(qn.id));
  // 한퍼블이 스레드에 직접 답하면 한퍼블에게도 더는 열린 질문이 아님
  await post(T.pub, { kind: 'chat', body: '금요일 좋아요', threadId: qn.id });
  assert.ok(!(await open('pub')).includes(qn.id));

  // 방 구성원이 아닌 사람, 나 자신이 섞여 있으면 받지 않음
  assert.equal((await ask(T.plan, 'x', { targetUserIds: [ID.back, ID.out] })).error.code, 'bad_target');
  assert.equal((await ask(T.plan, 'x', { targetUserIds: [ID.back, ID.plan] })).error.code, 'self_question');
  assert.equal((await ask(T.plan, 'x', { targetUserIds: Array.from({ length: 11 }, (_, i) => 1000 + i) })).error.code, 'too_many_targets');
  // AI 는 한 번에 한 사람에게만 질문
  assert.equal((await post(T.back, { kind: 'question', asAi: true, body: 'x', targetUserIds: [ID.plan, ID.pub] })).error.code, 'ai_single_target');
  // 같은 사람을 두 번 적으면 한 사람 질문으로 남고, 예전 방식(targetUserId)도 그대로
  const one = (await ask(T.plan, '한 사람에게', { targetUserIds: [ID.back, ID.back] })).messages[0];
  assert.equal(one.targetUserId, ID.back);
  assert.equal(one.meta.targets, undefined);
  const old = (await ask(T.plan, '예전 방식', { targetUserId: ID.pub })).messages[0];
  assert.equal(old.targetUserId, ID.pub);
  assert.equal(old.targetName, '한퍼블');
});

test('판정 기한: 질문에 달면 판정 요청에 따라가고, 하루 전과 지난 직후에 한 번씩만 알림', async () => {
  const sBack = await ws(T.back);
  const sPlan = await ws(T.plan);
  const now = Date.now();
  const dueAt = new Date(now + 3 * DAY).toISOString();
  // 기한은 판정이 필요한 질문에만 붙고, 지난 날짜·잘못된 날짜는 받지 않음
  assert.equal((await ask(T.plan, 'x', { targetUserId: ID.back, meta: { needsDecision: true, dueAt: '어제' } })).error.code, 'bad_due');
  assert.equal((await ask(T.plan, 'x', { targetUserId: ID.back, meta: { needsDecision: true, dueAt: new Date(now - DAY).toISOString() } })).error.code, 'bad_due');
  assert.equal((await ask(T.plan, '기한 없는 질문', { targetUserId: ID.back, meta: { needsDecision: false, dueAt } })).messages[0].meta.dueAt, undefined);

  const qn = (await ask(T.plan, '환불 계산을 서버에서 해도 될까요?', { targetUserId: ID.back, meta: { needsDecision: true, dueAt } })).messages[0];
  assert.equal(qn.meta.dueAt, dueAt);
  const d = await draft(T.back, qn.id, '가능해요.');
  const req = d.messages[1];
  assert.equal(req.meta.dueAt, dueAt);
  assert.equal(req.meta.dueSent, undefined); // 알림을 보냈는지는 서버 안에서만 씀

  // 아직 하루 넘게 남았으면 알리지 않음
  srv.checkDue(now);
  await wait();
  assert.equal(notifies(sBack, 'due').length, 0);
  // 하루 안으로 들어오면 판정할 사람에게만 한 번
  srv.checkDue(Date.parse(dueAt) - 12 * 3600e3);
  srv.checkDue(Date.parse(dueAt) - 11 * 3600e3);
  await wait();
  assert.equal(notifies(sBack, 'due').length, 1);
  assert.equal(notifies(sBack, 'due')[0].phase, 'soon');
  assert.equal(notifies(sBack, 'due')[0].messageId, req.id);
  assert.equal(notifies(sBack, 'due')[0].dueAt, dueAt);
  assert.equal(notifies(sPlan, 'due').length, 0);
  // 기한이 지나면 한 번 더, 그 뒤로는 반복하지 않음
  srv.checkDue(Date.parse(dueAt) + 60e3);
  srv.checkDue(Date.parse(dueAt) + 3600e3);
  await wait();
  assert.deepEqual(notifies(sBack, 'due').map((e) => e.phase), ['soon', 'over']);
  // 판정하고 나면 더는 알리지 않음
  await call('POST', `/api/rooms/${T.room}/decisions`, { requestId: req.id, outcome: 'approve' }, T.back);
  srv.checkDue(Date.parse(dueAt) + 2 * 3600e3);
  await wait();
  assert.equal(notifies(sBack, 'due').length, 2);
  sBack.close();
  sPlan.close();
});

test('판정 기한: 꺼 둔 사람은 켰을 때 받고, 답이 오기 전의 질문도 알리며 요청으로 넘어가도 되풀이하지 않음', async () => {
  const now = Date.now();
  const dueAt = new Date(now + 2 * DAY).toISOString();
  const qn = (await ask(T.plan, '쿠폰 복구 규칙을 바꿔도 될까요?', { targetUserId: ID.pub, meta: { needsDecision: true, dueAt } })).messages[0];
  const soon = Date.parse(dueAt) - 3600e3;
  // 한퍼블이 접속해 있지 않으면 보내지 않고, 보냈다고 적지도 않음
  srv.checkDue(soon);
  const sPub = await ws(T.pub);
  await wait();
  assert.equal(notifies(sPub, 'due').length, 0);
  srv.checkDue(soon);
  await wait();
  assert.equal(notifies(sPub, 'due').length, 1);
  assert.equal(notifies(sPub, 'due')[0].messageId, qn.id); // 아직 답이 없으니 질문을 가리킴
  srv.checkDue(soon + 60e3);
  await wait();
  assert.equal(notifies(sPub, 'due').length, 1);
  // 답이 올라와 판정 요청이 생겨도 "하루 전" 알림을 또 보내지 않음
  const d = await draft(T.pub, qn.id, '조건부로 가능해요.');
  srv.checkDue(soon + 120e3);
  await wait();
  assert.equal(notifies(sPub, 'due').length, 1);
  // 판정 요청 알림에는 기한이 함께 감
  assert.equal(notifies(sPub, 'decision_request').at(-1).dueAt, dueAt);
  // 지난 뒤에는 요청을 가리키는 알림이 한 번
  srv.checkDue(Date.parse(dueAt) + 60e3);
  srv.checkDue(Date.parse(dueAt) + 120e3);
  await wait();
  assert.deepEqual(notifies(sPub, 'due').map((e) => [e.phase, e.messageId]), [['soon', qn.id], ['over', d.messages[1].id]]);
  // 기한이 하루도 안 남은 채 온 질문은 질문 알림에 기한이 함께 가고, "하루 전" 알림은 따로 가지 않음(지난 뒤 알림만 감)
  const shortDue = new Date(now + 3600e3).toISOString();
  const q2 = (await ask(T.plan, '오늘 안에 정해야 해요', { targetUserId: ID.pub, meta: { needsDecision: true, dueAt: shortDue } })).messages[0];
  await wait();
  assert.equal(notifies(sPub, 'question').at(-1).dueAt, shortDue);
  srv.checkDue(now + 60e3);
  await wait();
  assert.equal(notifies(sPub, 'due').filter((e) => e.messageId === q2.id).length, 0);
  srv.checkDue(Date.parse(shortDue) + 1000);
  srv.checkDue(Date.parse(shortDue) + 2000);
  await wait();
  assert.deepEqual(notifies(sPub, 'due').filter((e) => e.messageId === q2.id).map((e) => e.phase), ['over']);
  await call('POST', `/api/rooms/${T.room}/messages/${q2.id}/close`, {}, T.pub);
  sPub.close();
});

test('방별 AI 지침: 만든 사람과 공간·서버 관리자만 고치고, 누구나 보며, 바꾸면 방에 한 줄이 남음', async () => {
  const sFront = await ws(T.front, T.room);
  await call('POST', `/api/rooms/${T.room}/read`, { all: true }, T.front);
  const before = (await call('GET', '/api/rooms', null, T.front)).rooms.find((r) => r.id === T.room).unread;
  // 방을 만든 사람(윤백엔드)이 정함
  const r = await call('PATCH', `/api/rooms/${T.room}`, { aiGuide: '  4.0 기준으로 답해 주세요.  ' }, T.back);
  assert.equal(r.room.aiGuide, '4.0 기준으로 답해 주세요.');
  // 참여자 누구나 방 정보에서 내용을 봄. 고칠 수 있는지도 함께 옴
  const snapFront = await call('GET', `/api/rooms/${T.room}`, null, T.front);
  assert.equal(snapFront.room.aiGuide, '4.0 기준으로 답해 주세요.');
  assert.equal(snapFront.canEditGuide, true); // 방 구성원이면 누구나(기획 담당이 방을 만들지 않았어도 고칠 수 있게)
  assert.equal((await call('GET', `/api/rooms/${T.room}`, null, T.back)).canEditGuide, true);
  assert.equal((await call('GET', `/api/rooms/${T.room}`, null, T.plan)).canEditGuide, true); // 서버 관리자
  // 방에 한 줄: 누가 바꿨는지만 남고 안 읽음 수는 늘지 않음
  const line = snapFront.messages.at(-1);
  assert.equal(line.kind, 'system');
  assert.equal(line.meta.event, 'ai_guide');
  assert.equal(line.authorName, '윤백엔드');
  assert.equal((await call('GET', '/api/rooms', null, T.front)).rooms.find((x) => x.id === T.room).unread, before);
  await wait();
  assert.ok(sFront.events.some((e) => e.event === 'message.created' && e.data.kind === 'system'));
  // 이벤트에는 잠긴 지침이 오고, 받은 앱이 풀어서 봄
  const changed = sFront.events.find((e) => e.event === 'room.changed');
  assert.ok(!JSON.stringify(changed).includes('4.0 기준'));
  assert.equal(call.content(T.front).openEvent(changed).data.aiGuide, '4.0 기준으로 답해 주세요.');

  // 방 구성원도 고치고(누가 바꿨는지 방에 한 줄이 남음), 서버 관리자도 고침
  assert.equal((await call('PATCH', `/api/rooms/${T.room}`, { aiGuide: '기획을 고쳤어요.' }, T.front)).room.aiGuide, '기획을 고쳤어요.');
  assert.equal((await call('PATCH', `/api/rooms/${T.room}`, { aiGuide: '5.0 기준으로 답해 주세요.' }, T.plan)).room.aiGuide, '5.0 기준으로 답해 주세요.');
  // 100,000자를 넘으면 자르지 않고 돌려보냄
  assert.equal((await call('PATCH', `/api/rooms/${T.room}`, { aiGuide: '가'.repeat(100001) }, T.back)).error.code, 'too_long');
  assert.equal((await call('PATCH', `/api/rooms/${T.room}`, { aiGuide: '가'.repeat(100000) }, T.back)).room.aiGuide.length, 100000);
  // 같은 내용으로 저장하면 줄을 남기지 않고, 지우면 "지웠어요" 줄이 남음
  const count = async () => (await call('GET', `/api/rooms/${T.room}`, null, T.back)).messages.filter((m) => m.kind === 'system').length;
  const n = await count();
  await call('PATCH', `/api/rooms/${T.room}`, { aiGuide: '가'.repeat(100000) }, T.back);
  assert.equal(await count(), n);
  await call('PATCH', `/api/rooms/${T.room}`, { aiGuide: '' }, T.back);
  const snap = await call('GET', `/api/rooms/${T.room}`, null, T.back);
  assert.equal(snap.room.aiGuide, '');
  assert.equal(snap.messages.at(-1).meta.cleared, true);
  // 방 설정의 다른 항목만 바꿀 때는 지침이 그대로
  await call('PATCH', `/api/rooms/${T.room}`, { aiGuide: '4.0 기준' }, T.back);
  await call('PATCH', `/api/rooms/${T.room}`, { description: '취소 흐름 정리' }, T.front);
  assert.equal((await call('GET', `/api/rooms/${T.room}`, null, T.front)).room.aiGuide, '4.0 기준');
  sFront.close();
});

test('방별 AI 지침: 공간 관리자는 자기 공간의 방 지침을 고칠 수 있고, 다른 공간 사람은 볼 수도 없음', async () => {
  const space = (await call('POST', '/api/spaces', { name: '주문팀' }, T.plan)).space;
  for (const k of ['back', 'pub']) await call('POST', `/api/spaces/${space.id}/members`, { userId: ID[k] }, T.plan);
  await call('PATCH', `/api/spaces/${space.id}/members/${ID.pub}`, { isAdmin: true }, T.plan);
  const room = (await call('POST', '/api/rooms', { title: '팀 방', spaceId: space.id, invite: [{ userId: ID.pub }] }, T.back)).room;
  // 한퍼블은 방을 만들지 않았지만 공간 관리자라 고칠 수 있음
  const members = (await call('GET', `/api/spaces/${space.id}/members`, null, T.plan)).members;
  assert.equal(members.find((m) => m.id === ID.pub).spaceAdmin, true);
  assert.equal((await call('GET', `/api/rooms/${room.id}`, null, T.pub)).canEditGuide, true);
  assert.equal((await call('PATCH', `/api/rooms/${room.id}`, { aiGuide: '주문팀 용어로 답해 주세요.' }, T.pub)).room.aiGuide, '주문팀 용어로 답해 주세요.');
  // 공간 구성원이 아닌 사람은 방도 지침도 볼 수 없음
  assert.equal((await call('GET', `/api/rooms/${room.id}`, null, T.out)).error.code, 'no_room');
  assert.equal((await call('PATCH', `/api/rooms/${room.id}`, { aiGuide: 'x' }, T.out)).error.code, 'no_room');
  T.teamRoom = room.id;
  T.space = space.id;
});

test('내 차례: 내 판정 요청, 나에게 온 답 없는 질문, 내가 기다리는 질문을 모든 공간에서 모음', async () => {
  const fresh = (await call('POST', '/api/rooms', { title: '내 차례 시험', visibility: 'private', ai: 'claude', invite: [{ userId: ID.plan }, { userId: ID.pub }, { userId: ID.front }] }, T.back)).room.id;
  await call('POST', `/api/rooms/${fresh}/join`, { ai: 'codex' }, T.pub);
  const turn = async (k) => call('GET', '/api/my-turn', null, T[k]);
  const inRoom = (list, room = fresh) => list.filter((x) => x.roomId === room);
  const dueAt = new Date(Date.now() + 5 * DAY).toISOString();

  // 정기획이 윤백엔드·한퍼블에게 판정이 필요한 질문(기한 있음), 김프론트에게 보통 질문
  const q1 = (await ask(T.plan, '결제 취소 API 를 바꿔도 될까요?\n자세한 내용은 아래', { targetUserIds: [ID.back, ID.pub], meta: { needsDecision: true, dueAt } }, fresh)).messages[0];
  const q2 = (await ask(T.plan, '버튼 문구는 무엇이 좋을까요?', { targetUserId: ID.front }, fresh)).messages[0];

  // (나) 받은 사람에게는 "나에게 온 질문", (다) 질문한 사람에게는 "기다리는 질문"
  let back = await turn('back');
  assert.deepEqual(inRoom(back.questions).map((x) => x.messageId), [q1.id]);
  assert.equal(inRoom(back.questions)[0].title, '결제 취소 API 를 바꿔도 될까요?');
  assert.equal(inRoom(back.questions)[0].from, '정기획');
  assert.equal(inRoom(back.questions)[0].dueAt, dueAt);
  assert.equal(inRoom(back.questions)[0].roomTitle, '내 차례 시험');
  let plan = await turn('plan');
  assert.deepEqual(inRoom(plan.waiting).map((x) => x.messageId).sort(), [q1.id, q2.id].sort());
  assert.deepEqual(inRoom(plan.waiting).find((x) => x.messageId === q1.id).waitingFor.map((w) => [w.name, w.what]), [['윤백엔드', 'answer'], ['한퍼블', 'answer']]);
  assert.equal(inRoom(plan.questions).length, 0);

  // 윤백엔드의 AI 가 답하면: 윤백엔드에게는 질문이 빠지고 판정 요청(가)이 생김. 정기획은 윤백엔드의 판정과 한퍼블의 답을 기다림
  const d = await draft(T.back, q1.id, '가능해요.', {}, fresh);
  back = await turn('back');
  assert.equal(inRoom(back.questions).length, 0);
  assert.deepEqual(inRoom(back.decisions).map((x) => x.messageId), [d.messages[1].id]);
  assert.equal(inRoom(back.decisions)[0].dueAt, dueAt);
  assert.equal(inRoom(back.decisions)[0].from, '정기획');
  assert.equal(inRoom(back.decisions)[0].fromId, ID.plan, '물은 사람(글쓴이는 답할 윤백엔드라 얼굴을 그릴 수 없음)');
  plan = await turn('plan');
  assert.deepEqual(inRoom(plan.waiting).find((x) => x.messageId === q1.id).waitingFor.map((w) => [w.name, w.what]), [['윤백엔드', 'decision'], ['한퍼블', 'answer']]);

  // 판정하면 (가)에서 빠짐. 한퍼블이 AI 없이 직접 답하면 한퍼블에게도 판정 요청이 생기고(#72), 판정까지 하면 정기획의 기다림이 끝남
  await call('POST', `/api/rooms/${fresh}/decisions`, { requestId: d.messages[1].id, outcome: 'approve' }, T.back);
  assert.equal(inRoom((await turn('back')).decisions).length, 0);
  const direct = await post(T.pub, { kind: 'chat', body: '화면은 그대로 둬도 돼요', threadId: q1.id }, fresh);
  assert.equal(direct.messages[1].kind, 'decision_request');
  assert.deepEqual(inRoom((await turn('pub')).decisions).map((x) => x.messageId), [direct.messages[1].id]);
  plan = await turn('plan');
  assert.deepEqual(inRoom(plan.waiting).find((x) => x.messageId === q1.id).waitingFor.map((w) => [w.name, w.what]), [['한퍼블', 'decision']]);
  await call('POST', `/api/rooms/${fresh}/decisions`, { requestId: direct.messages[1].id, outcome: 'approve' }, T.pub);
  plan = await turn('plan');
  assert.ok(!inRoom(plan.waiting).some((x) => x.messageId === q1.id));
  // 김프론트가 AI 답을 올리지 않기로 닫으면 김프론트의 할 일에서도, 정기획의 기다림에서도 빠짐
  assert.deepEqual(inRoom((await turn('front')).questions).map((x) => x.messageId), [q2.id]);
  await call('POST', `/api/rooms/${fresh}/messages/${q2.id}/close`, {}, T.front);
  assert.equal(inRoom((await turn('front')).questions).length, 0);
  assert.equal(inRoom((await turn('plan')).waiting).length, 0);

  // 다른 공간의 방도 함께 모이고, 공간 이름이 붙음
  const q3 = (await ask(T.back, '팀 방 질문이에요', { targetUserId: ID.pub }, T.teamRoom)).messages[0];
  const pub = await turn('pub');
  const item = pub.questions.find((x) => x.messageId === q3.id);
  assert.equal(item.spaceName, '주문팀');
  assert.equal(item.spaceId, T.space);
  // 방에서 나가거나 방이 보관되면 내 차례에서 빠짐. 지운 질문도 빠짐
  await call('PATCH', `/api/rooms/${T.teamRoom}`, { archived: true }, T.back);
  assert.ok(!(await turn('pub')).questions.some((x) => x.messageId === q3.id));
  await call('PATCH', `/api/rooms/${T.teamRoom}`, { archived: false }, T.back);
  assert.ok((await turn('pub')).questions.some((x) => x.messageId === q3.id));
  await call('DELETE', `/api/rooms/${T.teamRoom}/messages/${q3.id}`, null, T.back);
  assert.ok(!(await turn('pub')).questions.some((x) => x.messageId === q3.id));
  // 방 구성원이 아닌 사람에게는 아무것도 보이지 않음
  const out = await turn('out');
  assert.deepEqual([out.decisions.length, out.questions.length, out.waiting.length], [0, 0, 0]);
  assert.equal((await call('GET', '/api/my-turn')).error.code, 'unauthorized');
});

test('내 차례: 답변이 끝난 새 질문 200건이 앞선 미응답 질문을 밀어내지 않는다', async () => {
  const { room } = await call('POST', '/api/rooms', {
    title: '질문 이력', visibility: 'private', ai: 'none', invite: [{ userId: ID.back }],
  }, T.plan);
  const target = { targetUserId: ID.back };
  const oldest = (await ask(T.plan, '대기 중인 일반 질문', target, room.id)).messages[0];
  for (let i = 0; i < 200; i++) {
    const question = (await ask(T.plan, '최근 질문 ' + i, target, room.id)).messages[0];
    const reply = await post(T.back, { kind: 'chat', body: '답했습니다.', threadId: question.id }, room.id);
    assert.equal(reply.messages[0].threadId, question.id);
  }
  const turnIds = async (token, list) => (await call('GET', '/api/my-turn', null, token))[list]
    .filter(item => item.roomId === room.id).map(item => item.messageId);
  assert.deepEqual(await turnIds(T.back, 'questions'), [oldest.id]);
  assert.deepEqual(await turnIds(T.plan, 'waiting'), [oldest.id]);
  srv.db.prepare('UPDATE messages SET created_at = ? WHERE id = ?')
    .run(new Date(Date.now() - 31 * DAY).toISOString(), oldest.id);
  assert.deepEqual(await turnIds(T.plan, 'waiting'), []);
  assert.deepEqual(await turnIds(T.back, 'questions'), []);
});

test('답하기 전의 임박한 질문도 상한보다 먼저 선택하고 직접 답하면 같은 기한의 판정 한 건으로 이어진다', async t => {
  const { room } = await call('POST', '/api/rooms', {
    title: '질문 기한 우선순위', visibility: 'private', ai: 'none', invite: [{ userId: ID.out }],
  }, T.back);
  t.after(() => call('PATCH', `/api/rooms/${room.id}`, { archived: true }, T.back));
  const question = async dueAt => (await ask(T.back, '검토 질문', {
    targetUserId: ID.out, meta: { needsDecision: !!dueAt, ...(dueAt ? { dueAt } : {}) },
  }, room.id)).messages[0].id;
  const later = new Date(Date.now() + 7 * DAY).toISOString();
  const dated = [], undated = [];
  for (let i = 0; i < 200; i++) {
    if (i % 2) dated.push(await question(later));
    else undated.push(await question());
  }
  const dueAt = new Date(Date.now() + 3600e3).toISOString();
  const urgent = await question(dueAt);
  const turn = () => call('GET', '/api/my-turn', null, T.out);
  const before = await turn();
  assert.deepEqual(before.questions.map(q => q.messageId), [urgent, ...dated, ...undated.slice(0, -1)]);
  assert.equal(before.decisions.length, 0);
  const { messages: [reply, request] } = await post(T.out, { kind: 'chat', body: '가능합니다.', threadId: urgent }, room.id);
  assert.equal(request.meta.questionId, urgent);
  assert.equal(request.meta.draftId, reply.id);
  const after = await turn();
  assert.deepEqual(after.questions.map(q => q.messageId), [...dated, ...undated]);
  assert.deepEqual(after.decisions.map(d => [d.messageId, d.dueAt]), [[request.id, dueAt]]);
});

test('내가 할 일은 마감이 임박한 판정을 먼저 고른 뒤 200건으로 제한한다', async () => {
  const { room } = await call('POST', '/api/rooms', {
    title: '판정 기한 우선순위', visibility: 'private', ai: 'none', invite: [{ userId: ID.out }],
  }, T.back);
  const request = async dueAt => {
    const { messages: [question] } = await ask(T.back, '검토해 주세요.', {
      targetUserId: ID.out, meta: { needsDecision: true, ...(dueAt ? { dueAt } : {}) },
    }, room.id);
    const { messages } = await post(T.out, { kind: 'chat', body: '검토 답변', threadId: question.id }, room.id);
    return messages.find(m => m.kind === 'decision_request').id;
  };
  const later = new Date(Date.now() + 7 * DAY).toISOString();
  const dated = [], undated = [];
  for (let i = 0; i < 200; i++) {
    if (i % 2) dated.push(await request(later));
    else undated.push(await request());
  }
  const urgent = await request(new Date(Date.now() + 3600e3).toISOString());
  const turn = await call('GET', '/api/my-turn', null, T.out);
  assert.deepEqual(turn.decisions.map(m => m.messageId), [urgent, ...dated, ...undated.slice(0, -1)]);
});

test('발신자의 기한 있는 미결 질문은 최근 일반 질문에 밀리지 않고 판정이 끝나면 빠진다', async t => {
  const { room } = await call('POST', '/api/rooms', {
    title: '보낸 질문 기한', visibility: 'private', ai: 'none', invite: [{ userId: ID.back }],
  }, T.out);
  t.after(() => call('PATCH', `/api/rooms/${room.id}`, { archived: true }, T.out));
  const dueAt = new Date(Date.now() + 3600e3).toISOString();
  const question = async deadline => (await ask(T.out, '확인 요청', {
    targetUserId: ID.back, meta: deadline ? { needsDecision: true, dueAt: deadline } : {},
  }, room.id)).messages[0].id;
  const answer = async id => (await post(T.back, { kind: 'chat', body: '확인했습니다.', threadId: id }, room.id)).messages[1].id;
  const settle = async requestId => {
    const result = await call('POST', `/api/rooms/${room.id}/decisions`, { requestId, outcome: 'approve' }, T.back);
    assert.equal(result.decision.outcome, 'approve');
  };
  await settle(await answer(await question(dueAt)));
  const urgent = await question(dueAt);
  const recent = [];
  for (let i = 0; i < 200; i++) recent.unshift(await question());
  const read = () => call('GET', '/api/my-turn', null, T.out);
  const before = await read();
  assert.equal(before.waitingHasMore, true);
  assert.deepEqual(before.waiting.map(row => row.messageId), [urgent, ...recent.slice(0, -1)]);
  const request = await answer(urgent);
  const deciding = await read();
  assert.equal(deciding.waiting[0].messageId, urgent);
  assert.equal(deciding.waiting[0].waitingFor[0].what, 'decision');
  await settle(request);
  const after = await read();
  assert.equal(after.waitingHasMore, false);
  assert.deepEqual(after.waiting.map(row => row.messageId), recent);
});

test('기다리는 중 200건과 201건을 구분하고 한 건에 답하면 이전 질문이 표시된다', async () => {
  const { room } = await call('POST', '/api/rooms', {
    title: '대기 목록 한도', visibility: 'private', ai: 'none', invite: [{ userId: ID.back }],
  }, T.out);
  const newQuestion = async () => (await ask(T.out, '일정 확인', { targetUserId: ID.back }, room.id)).messages[0].id;
  const read = () => call('GET', '/api/my-turn', null, T.out);
  const alreadyAnswered = await newQuestion();
  await post(T.back, { kind: 'chat', body: '이전 답변', threadId: alreadyAnswered }, room.id);
  const ids = [];
  for (let i = 0; i < 200; i++) ids.push(await newQuestion());
  const exact = await read();
  assert.equal(exact.waitingHasMore, false);
  assert.equal(exact.waiting.length, 200);
  const newest = await newQuestion();
  const extra = await read();
  assert.equal(extra.waitingHasMore, true);
  assert.deepEqual(extra.waiting.map(row => row.messageId), [newest, ...ids.slice(1).reverse()]);
  await post(T.back, { kind: 'chat', body: '확인했습니다.', threadId: newest }, room.id);
  const after = await read();
  assert.equal(after.waitingHasMore, false);
  assert.deepEqual(after.waiting.map(row => row.messageId), ids.reverse());
});

test('결정 내보내기: 방 전체 판정을 질문·AI 답과 함께 돌려주고, 닫힌 요청은 빼며, 볼 수 없는 사람은 못 받음', async () => {
  const room = (await call('POST', '/api/rooms', { title: '내보내기 시험', visibility: 'private', ai: 'claude', invite: [{ userId: ID.plan }] }, T.back)).room.id;
  const q1 = (await ask(T.plan, '주문 취소 뒤 재고를 바로 되돌려도 될까요?', { targetUserId: ID.back, meta: { needsDecision: true } }, room)).messages[0];
  const d1 = await draft(T.back, q1.id, '처음 답', { title: '재고 복구 시점' }, room);
  // 다시 조사한 답으로 바뀐 요청은 내보내기에 넣지 않음
  const d2 = await draft(T.back, q1.id, '가능해요.\n- 재고 서비스가 취소 이벤트를 받아요', { title: '재고 복구 시점', sources: 'stock/handler.js', redraft: true }, room);
  await call('POST', `/api/rooms/${room}/decisions`, { requestId: d2.messages[1].id, outcome: 'conditional', note: '배치 시간은 피해 주세요' }, T.back);
  // 판정이 많아 화면에 불러온 범위를 넘어도 모두 들어가는지: 글을 많이 쌓은 뒤 두 번째 판정
  for (let i = 0; i < 130; i++) await post(T.plan, { kind: 'chat', body: `잡담 ${i}` }, room);
  const q2 = (await ask(T.plan, '환불 문구를 바꿔도 될까요?', { targetUserId: ID.back, meta: { needsDecision: true, decisionKind: 'review' } }, room)).messages[0];
  const d3 = await post(T.back, { kind: 'chat', body: '동의해요.', threadId: q2.id }, room);
  await call('POST', `/api/rooms/${room}/decisions`, { requestId: d3.messages[1].id, outcome: 'approve' }, T.back);

  await call('PUT', '/api/me/bot', { alias: '재고봇' }, T.back);
  const out = await call('GET', `/api/rooms/${room}/decisions/export`, null, T.plan);
  await call('PUT', '/api/me/bot', { alias: '' }, T.back);
  assert.deepEqual(out.decisions.map((d) => d.answer.authorBotAlias), ['재고봇', undefined], '내보낸 글의 봇 이름도 대화와 같게(사람 글에는 없음)');
  assert.equal(out.room.title, '내보내기 시험');
  assert.equal(out.decisions.length, 2);
  const [a, b] = out.decisions;
  assert.equal(a.title, '재고 복구 시점');
  assert.equal(a.outcome, 'conditional');
  assert.equal(a.note, '배치 시간은 피해 주세요');
  assert.equal(a.decidedByName, '윤백엔드');
  assert.equal(a.decisionKind, 'tech');
  assert.equal(a.question.body, '주문 취소 뒤 재고를 바로 되돌려도 될까요?');
  assert.equal(a.question.authorName, '정기획');
  assert.equal(a.answer.body, '가능해요.\n- 재고 서비스가 취소 이벤트를 받아요');
  assert.equal(a.answer.sources, 'stock/handler.js');
  assert.equal(a.answer.authorIsAi, true);
  assert.equal(b.answer.authorIsAi, false);
  assert.equal(b.answer.body, '동의해요.');
  assert.equal(b.decisionKind, 'review');
  assert.equal(b.outcome, 'approve');
  const single = await call('GET', `/api/rooms/${room}/decisions/export?requestId=${b.requestId}`, null, T.plan);
  assert.deepEqual(single.decisions.map(d => d.requestId), [b.requestId]);
  const missing = await call('GET', `/api/rooms/${room}/decisions/export?requestId=0`, null, T.plan);
  assert.deepEqual(missing.decisions, []);
  assert.ok(!out.decisions.some((x) => x.requestId === d1.messages[1].id));
  // 화면이 처음 받는 방 내용에는 첫 판정의 질문이 들어 있지 않음(그래서 서버 조회가 필요)
  const snap = await call('GET', `/api/rooms/${room}?latest=1`, null, T.plan);
  assert.ok(!snap.messages.some((m) => m.id === q1.id));
  assert.equal(snap.decisions.find((d) => d.requestId === d2.messages[1].id).decisionKind, 'tech');
  assert.equal(snap.decisions.find((d) => d.requestId === d3.messages[1].id).decisionKind, 'review');
  // 지운 질문은 내용 없이 나감
  await call('DELETE', `/api/rooms/${room}/messages/${q2.id}`, null, T.plan);
  assert.equal((await call('GET', `/api/rooms/${room}/decisions/export`, null, T.plan)).decisions[1].question, null);
  // 비공개 방이라 참여자가 아닌 사람은 받지 못함
  assert.equal((await call('GET', `/api/rooms/${room}/decisions/export`, null, T.pub)).error.code, 'no_room');
  assert.equal((await call('GET', `/api/rooms/${room}/decisions/export`)).error.code, 'unauthorized');
});

test('직접 답변을 판정한 뒤 정정하면 판정 시점의 답을 내보내고 삭제하면 두 본문을 숨긴다', async () => {
  const room = (await call('POST', '/api/rooms', {
    title: '점검 시간', visibility: 'private', ai: 'none', invite: [{ userId: ID.back }],
  }, T.plan)).room.id;
  const path = `/api/rooms/${room}`;
  const question = (await ask(T.plan, '점검 시간은?', { targetUserId: ID.back, meta: { needsDecision: true } }, room)).messages[0];
  const [answer, request] = (await post(T.back, { kind: 'chat', threadId: question.id, body: '30분' }, room)).messages;
  const edit = body => call('PATCH', `${path}/messages/${answer.id}`, { body }, T.back);
  const decide = () => call('POST', path + '/decisions', { requestId: request.id, outcome: 'approve', note: '입회 조건' }, T.back);
  const exported = async () => (await call('GET', path + '/decisions/export', null, T.plan)).decisions;
  // 판정 뒤 답글 수정 표시(answerEdited): 방 내용의 판정 기록과 카드(요청 글의 decision)
  const shown = async () => {
    const snap = await call('GET', path, null, T.plan);
    const card = (await call('GET', `${path}/messages/${request.id}`, null, T.plan)).message.decision;
    return [snap.decisions.find(d => d.requestId === request.id)?.answerEdited, card?.answerEdited];
  };

  // 내 차례의 판정 항목: 직접 쓴 답글에서 생긴 요청이라 direct(폰 스레드가 "답글만으로는 판정이 끝나지 않아요" 줄을 이 요청에만 띄움)
  const turnItem = async (id) => (await call('GET', '/api/my-turn', null, T.back)).decisions.find(d => d.messageId === id);
  assert.equal((await turnItem(request.id))?.direct, true);
  assert.equal((await edit('45분')).message.body, '45분');
  const sealed = (await rawCall('GET', `${path}/messages/${answer.id}`, null, T.back)).message;
  const raced = await rawCall('POST', path + '/decisions', {
    requestId: request.id, outcome: 'approve', keyVersion: sealed.keyVersion, body: sealed.body, expectedAnswerRev: 0,
  }, T.back);
  assert.equal(raced.error.code, 'answer_changed');
  assert.deepEqual(await exported(), []);
  const fromOldView = await call('POST', path + '/decisions', { requestId: request.id, outcome: 'approve', expectedAnswerRev: 0 }, T.back);
  assert.equal(fromOldView.error.code, 'answer_changed');
  assert.equal((await decide()).decision.outcome, 'approve');
  const [beforeEdit] = await exported();
  assert.equal(beforeEdit.title, '45분');
  assert.equal(beforeEdit.answer.body, '45분');
  assert.ok(!beforeEdit.answerChanged);
  assert.deepEqual(await shown(), [undefined, undefined], '판정 전에 고친 답글은 표시하지 않음');

  // 판정 뒤에 답글을 고치면 판정 기록을 다시 방송해요(보고 있는 화면의 판정 카드·기록이 바로 표시를 붙임)
  const watcher = await ws(T.plan, room);
  await wait();
  assert.equal((await edit('90분')).message.body, '90분');
  await wait();
  const rebroadcast = watcher.events.filter(e => e.event === 'decision.created' && e.data?.requestId === request.id);
  watcher.close();
  assert.equal(rebroadcast.length, 1);
  assert.equal(rebroadcast[0].data.answerEdited, true);
  assert.equal((await decide()).error.code, 'decided');
  const records = await exported();
  assert.equal(records.length, 1);
  assert.equal(records[0].note, '입회 조건');
  assert.equal(records[0].answer.body, '90분');
  assert.equal(records[0].answerChanged, true);
  assert.equal(records[0].approvedAnswerText, '45분');
  const raw = await rawCall('GET', path + '/decisions/export', null, T.plan);
  assert.ok(raw.decisions[0].approvedAnswer.body);
  assert.ok(!JSON.stringify(raw).includes('45분'));
  assert.ok(!JSON.stringify(raw).includes('90분'));
  assert.equal((await call('GET', path + '/decisions/export', null, T.out)).error.code, 'no_room');
  // 판정 뒤에 고친 답글(90분)은 판정 기록과 카드 모두에 표시
  assert.deepEqual(await shown(), [true, true]);
  // 판 번호를 남기기 전의 옛 판정(스냅숏 없음)은 표시하지 않음
  srv.db.prepare('DELETE FROM decision_answer_snapshots WHERE request_id = ?').run(request.id);
  assert.deepEqual(await shown(), [undefined, undefined]);

  await call('DELETE', `${path}/messages/${answer.id}`, null, T.back);
  const afterDelete = (await rawCall('GET', path + '/decisions/export', null, T.plan)).decisions[0];
  assert.equal(afterDelete.answer, null);
  assert.ok(!afterDelete.approvedAnswer);
  assert.equal(srv.db.prepare('SELECT COUNT(*) AS n FROM decision_answer_snapshots WHERE message_id = ?').get(answer.id).n, 0);
});

test('안 읽은 글 수: 방 내용에 함께 오고, 읽으면 0이 됨', async () => {
  const room = (await call('POST', '/api/rooms', { title: '요약 시험', visibility: 'private', invite: [{ userId: ID.plan }] }, T.back)).room.id;
  await call('POST', `/api/rooms/${room}/read`, { all: true }, T.plan);
  for (let i = 0; i < 12; i++) await post(T.back, { kind: 'chat', body: `진행 상황 ${i}` }, room);
  await post(T.plan, { kind: 'chat', body: '내 글은 세지 않아요' }, room);
  const snap = await call('GET', `/api/rooms/${room}`, null, T.plan);
  assert.equal(snap.unreadCount, 12);
  // after=0 은 처음부터 읽기(요약할 구간을 읽을 때 씀). 참여자가 아닌 사람은 못 읽음
  const fromStart = await call('GET', `/api/rooms/${room}?after=0`, null, T.plan);
  assert.equal(fromStart.messages.length, 13);
  assert.equal(fromStart.room, undefined);
  assert.equal((await call('GET', `/api/rooms/${room}?after=0`, null, T.pub)).error.code, 'no_room');
  assert.equal(snap.firstUnreadId, snap.messages[0].id);
  await call('POST', `/api/rooms/${room}/read`, { lastId: snap.messages.at(-1).id }, T.plan);
  assert.equal((await call('GET', `/api/rooms/${room}`, null, T.plan)).unreadCount, 0);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { editReviewField, ReviewDraftMemory } from '../electron/answerReviewDrafts.mjs';
import './support/flowHarness.mjs';
const { Orchestrator } = await import('../electron/orchestrator.mjs');

test('검토 중 편집은 창의 채널·카드별로 남고 비운 출처도 원안과 구분한다', () => {
  const rooms = new Map();
  const first = Object.freeze({ id: 'one', share: 'AI 원안', sources: '일정표' });
  const second = { ...first, id: 'two' };
  editReviewField(rooms, 1, first, 'share', '담당자 수정');
  editReviewField(rooms, 1, first, 'sources', '');
  editReviewField(rooms, 2, first, 'share', '다른 채널');
  editReviewField(rooms, 1, second, 'sources', '회의록');
  assert.deepEqual(rooms.get(1).get(first.id), { share: '담당자 수정', sources: '' });
  assert.deepEqual(rooms.get(2).get(first.id), { share: '다른 채널' });
  assert.deepEqual(rooms.get(1).get(second.id), { sources: '회의록' });
  editReviewField(rooms, 2, first, 'share', first.share);
  assert.equal(rooms.has(2), false);
});

test('메인 메모리는 창이 닫혀도 편집을 복원하고 로그인·채널·검토 종료 때 해당 범위만 비운다', () => {
  const memory = new ReviewDraftMemory();
  const entry = { id: 'review', type: 'answer', status: 'pending', share: '원안', sources: '일정표' };
  memory.edit(null, 1, entry, 'share', '주 창 편집');
  memory.edit(null, 1, entry, 'sources', '');
  memory.edit(1, 1, entry, 'share', '별도 창 편집');
  memory.edit(1, 2, entry, 'share', '범위 밖');
  memory.edit(null, 2, entry, 'share', '둘째 채널');
  const restore = view => new Map(memory.restore(view).map(([room, edits]) => [room, new Map(edits)]));
  assert.deepEqual(restore(null).get(1).get(entry.id), { share: '주 창 편집', sources: '' });
  assert.deepEqual(restore(1).get(1).get(entry.id), { share: '별도 창 편집' });
  assert.equal(restore(1).has(2), false);
  memory.drop(1, entry.id);
  memory.edit(null, 1, { ...entry, status: 'shared' }, 'share', '늦게 도착한 입력');
  assert.equal(restore(null).has(1), false);
  assert.equal(restore(1).size, 0);
  assert.equal(restore(null).get(2).get(entry.id).share, '둘째 채널');
  memory.drop(2);
  assert.equal(restore(null).size, 0);
  memory.edit(null, 1, entry, 'share', '이전 계정');
  memory.drop();
  assert.equal(restore(null).size, 0);
  assert.equal(new ReviewDraftMemory().restore(null).length, 0);
});

function harness(entry) {
  const rows = [entry];
  const events = [];
  const orch = Object.create(Orchestrator.prototype);
  orch.reviewActions = new Set();
  orch.gone = new Set();
  orch.epoch = 0;
  orch.dms = new Map([[1, false]]); // 방 목록으로 안 방 종류(채널): 글의 "채널"
  orch.logs = {
    readLog: () => rows,
    updateLog: (_room, id, patch) => {
      const row = rows.find(x => x.id === id);
      Object.assign(row, patch);
      return row;
    },
  };
  orch.reportReview = () => {};
  orch.emit = (event, room, row) => events.push([event, room, row]);
  return { orch, rows, events };
}

test('검토할 때 원문이 달라지면 옛 답을 보내지 않고 재조사만 제시한다', async () => {
  const entry = { id: 'friday', type: 'answer', status: 'pending', questionId: 9,
    questionRev: 0, questionText: '금요일', share: '금요일 답' };
  const { orch, rows } = harness(entry);
  orch.me = { id: 5, name: '담당자' };
  const writes = [];
  orch.conn = { api: async (method, path, body) => {
    if (method === 'GET') return { message: { id: 9, kind: 'question', body: '월요일', bodyRev: 1 } };
    writes.push(body); return { messages: [{ kind: body.kind }] };
  } };
  await orch.resolveReview(1, entry.id, 'share');
  await new Promise((r) => setImmediate(r)); // 그 방에서 보이는 내 이름을 물은 뒤에 안내를 올려요
  assert.equal(rows[0].status, 'stale');
  assert.equal(rows[0].currentQuestionText, '월요일');
  assert.deepEqual(writes.map(b => b.kind), ['ai_note']);
  assert.equal(writes[0].meta.questionChanged, true);
  assert.ok(!writes[0].body.includes('금요일 답'));
});

test('이미 저장한 답의 응답을 잃었으면 질문 수정 뒤 재시도에서도 실제 공개본만 복원한다', async () => {
  const {orch,rows} = harness({id:'sent',type:'answer',questionId:9,questionRev:0,questionText:'금요일',status:'pending',publishPending:true,clientId:'answer-sent'});
  const calls = [];
  orch.conn = {api: async (method, path) => {
    calls.push([method,path]);
    return {messages:[{id:77,kind:'ai_draft',body:'이미 게시된 답',meta:{}}]};
  }};
  await orch.resolveReview(1,'sent','share',{share:'두 번째 답'});
  assert.deepEqual(calls, [['GET','/api/rooms/1/messages/sent/answer-sent']]);
  assert.deepEqual([rows[0].status, rows[0].share, rows[0].postedId], ['shared','이미 게시된 답',77]);
});

test('수정된 질문의 옛 검토 카드에서 재조사를 두 번 눌러도 한 건만 예약한다', async () => {
  const {orch,rows} = harness({id:'old',type:'answer',status:'stale',questionId:12});
  orch.questionRuns = new Map();
  orch.notReadyReason = () => ''; orch.notReadyWhy = () => null;
  const calls = [];
  orch.enqueueAnswer = (...args) => calls.push(args);
  assert.equal(await orch.resolveReview(1,'old','retry'), true);
  await assert.rejects(orch.resolveReview(1,'old','retry'),/이미 처리/);
  assert.equal(rows[0].status, 'superseded');
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1], 12);
  assert.ok(!calls[0][2].retry && !calls[0][2].redraft, '다른 기기가 먼저 게시했다면 다시 쓰지 않는다');
});

function unchangedQuestion(api) {
  return { api: (method, path, body) => {
    const question = method === 'GET' && path.match(/\/messages\/(\d+)$/);
    if (question) return Promise.resolve({ message: { id: Number(question[1]), kind: 'question', body: '질문', bodyRev: 0 } });
    return api(method, path, body);
  } };
}

test('질문 삭제를 받으면 대기 중인 검토만 종료하고 이미 공유한 답과 개인 조사 내용은 보존한다', async () => {
  const { orch, rows, events } = harness({ id: 'pending', type: 'answer', questionId: 9, status: 'pending', share: '조사 결과' });
  rows.push({ id: 'old', type: 'answer', questionId: 9, status: 'stale' },
    { id: 'sent', type: 'answer', questionId: 9, status: 'shared' },
    { id: 'other', type: 'answer', questionId: 10, status: 'pending' });
  const deleted = { id: 9, kind: 'question', deleted: true };
  await orch.refreshReviewedQuestion(1, deleted);
  await orch.refreshReviewedQuestion(1, deleted);
  assert.deepEqual(rows.map(e => e.status), ['question_deleted', 'question_deleted', 'shared', 'pending']);
  assert.equal(rows[0].share, '조사 결과');
  assert.match(rows[0].reason, /삭제/);
  assert.equal(orch.pendingReviews(1), 1);
  assert.deepEqual(events.map(([kind]) => kind), ['log', 'log']);
});

test('재접속 때 열린 목록에 없는 원문을 확인하고, 응답 누락이나 연결 실패만으로 검토를 닫지 않는다', async () => {
  const { orch, rows } = harness({ id: 'first', type: 'answer', questionId: 1, status: 'pending' });
  for (let id = 2; id <= 52; id++) rows.push({ id: 'card-' + id, type: 'answer', questionId: id, status: 'pending' });
  const batches = [];
  orch.conn = { api: async (_method, path) => {
    const ids = path.split('?ids=')[1].split(',').map(Number);
    batches.push(ids);
    if (batches.length === 1) throw new Error('연결 끊김');
    return { messages: [{ id: 52, roomId: 1, kind: 'question', deleted: true }] };
  } };
  await orch.refreshMissingReviewSources(1, [{ id: 1 }]);
  assert.deepEqual(batches.map(batch => batch.length), [50, 1]);
  assert.ok(batches.flat().every(id => id !== 1));
  assert.equal(rows.at(-1).status, 'question_deleted');
  assert.equal(orch.pendingReviews(1), 51);
  orch.conn.api = async () => ({ messages: [] });
  await orch.refreshMissingReviewSources(1, []);
  assert.equal(orch.pendingReviews(1), 51);
});

test('원문 삭제 전에 게시 응답을 잃어도 검토는 닫고 재연결에서 실제 게시 결과를 복원한다', async () => {
  const { orch, rows } = harness({ id: 'lost', type: 'answer', questionId: 9, status: 'pending', publishPending: true, clientId: 'answer-lost' });
  const deleted = { id: 9, kind: 'question', deleted: true };
  orch.conn = { api: async () => { throw new Error('연결 끊김'); } };
  await orch.refreshReviewedQuestion(1, deleted);
  assert.deepEqual([rows[0].status, rows[0].publishPending, orch.pendingReviews(1)], ['question_deleted', true, 0]);
  orch.conn.api = async (method, path) => {
    assert.equal(method, 'GET');
    assert.equal(path, '/api/rooms/1/messages/sent/answer-lost');
    return { messages: [{ id: 77, kind: 'ai_draft', body: '게시된 답' }] };
  };
  await orch.refreshReviewedQuestion(1, deleted);
  assert.deepEqual([rows[0].status, rows[0].postedId, rows[0].publishPending], ['shared', 77, false]);
});

test('검토 답을 다시 보내도 질문별 clientId를 유지하고 서버에 이미 있으면 shared로 복구한다', async () => {
  const { orch, rows, events } = harness({ id: 'answer-1', type: 'answer', status: 'pending', questionId: 12, title: '제목', share: '결과', sources: '' });
  const calls = [];
  orch.conn = unchangedQuestion(async (method, path, body) => {
    calls.push([method, path, body]);
    return { repeated: true, messages: [{ kind: 'ai_draft', body: '확인', meta: { title: '답', sources: '' } }] };
  });
  await orch.resolveReview(1, 'answer-1', 'share');
  assert.equal(rows[0].status, 'shared');
  assert.equal(rows[0].reason,'먼저 채널에 올라간 내용으로 표시했어요.');
  assert.deepEqual([rows[0].share, rows[0].title, rows[0].sources], ['확인','답','']);
  assert.equal(calls[0][2].clientId, 'answer-12-answer-1');
  assert.equal(calls[0][2].onlyIfUnanswered, undefined);
  assert.equal(events.at(-1)[2].status, 'shared');
});

test('자동 조사 게시에는 미응답 조건을 보내고 담당자가 직접 시작한 조사에는 적용하지 않는다', async () => {
  const { orch, rows } = harness({ id: 'initial' });
  const posts = [];
  orch.me = { id: 5 };
  orch.store = { room: () => ({}) };
  orch.reviewFirst = () => false;
  orch.quoteOriginals = async () => new Map();
  // the bot rewrote the answer and every delivery item is in it (agent -> bot -> channel): it goes up without my review
  orch.relayToChannel = async (_room, { body }) => ({ text: body, original: body, by: 'bot', needsReview: false });
  orch.logs.appendLog = (_room, item) => {
    const row = { ...item, id: 'entry-' + rows.length };
    rows.push(row);
    return row;
  };
  orch.runAi = async () => ({ blocked: [], text: '[제목] 일정\n[공유] 오늘 가능합니다.\n[조사한 곳] 일정표\n[메모] 없음' });
  orch.conn = unchangedQuestion(async (method, _path, body) => {
    if (method === 'GET') return { messages: [] };
    posts.push(body);
    return { messages: [{ id: 55, kind: 'ai_draft', body: body.body }] };
  });
  for (const onlyIfUnanswered of [true, false]) {
    await orch.investigate(1, { id: 13, bodyRev: 0, body: '질문' }, { asker: '질문자', onlyIfUnanswered });
  }
  assert.deepEqual(posts.map(p => p.onlyIfUnanswered), [true, undefined]);
});

test('postDraft는 기존 pending 로그에도 안정적인 질문별 clientId를 넣는다', async () => {
  const { orch } = harness({ id: 'answer-2', type: 'answer', status: 'pending', questionId: 13 });
  const calls = [];
  orch.conn = unchangedQuestion(async (...args) => { calls.push(args); return { messages: [{ id: 40 }] }; });
  await orch.postDraft(1, { id: 'log-13', questionId: 13, share: '확인', title: '답', sources: '' });
  assert.equal(calls[0][2].clientId, 'answer-13-log-13');
  await orch.postDraft(1, { questionId: 13, share: '확인', clientId: 'answer-custom' });
  assert.equal(calls[1][2].clientId, 'answer-custom');
});

test('다른 clientId의 answered 충돌은 pending 답을 shared로 위장하지 않는다', async () => {
  const { orch, rows } = harness({ id: 'log-14', type: 'answer', status: 'pending', questionId: 14, title: '답', share: '내 초안' });
  const error = Object.assign(new Error('이미 답했어요'), { code: 'answered' });
  orch.conn = unchangedQuestion(async () => { throw error; });
  await assert.rejects(orch.resolveReview(1, 'log-14', 'share'), { code: 'answered' });
  assert.equal(rows[0].status, 'discarded');
});

test('두 창에서 같은 검토 답을 동시에 처리하면 두 번째는 시작 전에 막힌다', async () => {
  const { orch } = harness({ id: 'log-15', type: 'answer', status: 'pending', questionId: 15, title: '답', share: '내 초안' });
  let release;
  orch.conn = unchangedQuestion(async () => new Promise(resolve => { release = resolve; }));
  const first = orch.resolveReview(1, 'log-15', 'share');
  await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(orch.resolveReview(1, 'log-15', 'share'), /다른 창/);
  release({ messages: [{ kind: 'ai_draft', body: '내 초안', meta: {} }] });
  await first;
});

test('응답이 유실된 공유를 버리려 할 때 서버의 실제 공개본을 확인한다', async () => {
  const {orch,rows}=harness({id:'recv',type:'answer',status:'pending',questionId:26,title:'제목',share:'내 원문',sources:'비공개 참고'});
  const calls=[];
  orch.conn=unchangedQuestion(async (method,path,body)=>{
    calls.push({method,path,body});
    if(method==='POST')throw Object.assign(Error('응답 유실'),{code:'offline'});
    return {messages:[{id:9,kind:'ai_draft',body:'팀 검토본',meta:{title:'제목',sources:''}}]};
  });
  await assert.rejects(orch.resolveReview(1,'recv','share',{share:'팀 검토본',sources:''}),{code:'offline'});
  assert.equal(rows[0].publishPending,true);
  await orch.resolveReview(1,'recv','discard');
  assert.deepEqual([rows[0].status,rows[0].share,rows[0].sources,rows[0].postedId],['shared','팀 검토본','',9]);
  assert.deepEqual(calls.map(c=>c.method),['POST','GET']);
  assert.ok(calls[1].path.endsWith('/'+calls[0].body.clientId));
});

test('로그아웃한 뒤 끝난 검토 쓰기는 새 계정의 기록을 확정하지 않는다', async () => {
  const {orch,rows}=harness({id:'leaving',type:'answer',status:'pending',questionId:27,title:'제목',share:'원래'});
  let done;
  orch.conn=unchangedQuestion(()=>new Promise(r=>{done=r}));
  const pending=orch.resolveReview(1,'leaving','share');
  await new Promise(resolve => setImmediate(resolve));
  orch.epoch++;
  done({messages:[{id:12,kind:'ai_draft',body:'이전 계정의 답',meta:{}}]});
  await assert.rejects(pending,/계정/);
  assert.equal(rows[0].status,'pending');
  assert.equal(rows[0].postedId,undefined);
});

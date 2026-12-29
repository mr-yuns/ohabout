// 같은 역할이 여럿인 단계의 맡기(선점)와 나눠 맡기: 가짜 방 서버·가짜 AI 를 꽂은 실제 조정부로 고리 전체를 봅니다(docs/flow-design.md 3절 "맡기").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auto, BRIEF, FakeServer, fakeDisk, isBrief, settle, sleep, startApp, taskTitleIn, until } from './support/flowHarness.mjs';
import { advanceState, claimOf, cleanStageRoles, planTurn, stageClaims, stageCovered, stageResponders } from '../electron/stageRoles.mjs';
import { flowOf, givenTask, nextTask, parsePlan, planCheck, planOwner, planPrompt, resolveMember, splitMates } from '../electron/flow.mjs';
import { turnStageRow } from '../src/lib/flow.js';
import { assignNotifyText, assignedLine, assigneeLine, canRecallTask, objectJosa, progressLine, returnedNotifyText, canDeclineTask, checkCount, claimLines, claimView, judgeInfos, judgeLine } from '../src/lib/flow.js';

auto.on = true; // 스스로 제안하고 이어 하는 것을 보는 시험이라, 따로 적지 않으면 자동 진행을 켠 채널이에요

const GUIDE = '주문을 취소하면 환불 안내를 보여 준다. 부분 취소는 다루지 않는다.';
const STAGES = () => [{ id: 'be', label: 'BE 작업', roles: ['백엔드'] }, { id: 'fe', label: 'FE 작업', roles: ['프론트'] }, { id: 'done', label: '완료', roles: [] }];
const YUN = { id: 5, name: '윤백엔드' };
const JUNG = { id: 6, name: '정백엔드' };
const MEMBERS = () => [{ userId: 5, name: '윤백엔드', role: '백엔드' }, { userId: 6, name: '정백엔드', role: '백엔드' }, { userId: 7, name: '한프론트', role: '프론트' }];

test('FE·BE 표기가 달라도 같은 단계와 분담 후보를 찾고 질문 수신자가 여럿이면 확인한다', () => {
  const [be, fe] = STAGES();
  const members = [
    {userId:1, name:'기획자', role:'기획'}, {userId:2, name:'프론트 담당', role:'프론트엔드'},
    {userId:3, name:'개발자 A', role:'BE'}, {userId:4, name:'개발자 B', role:'백엔드'},
    {userId:5, name:'파트 리드', role:'BE 플랫폼'},
  ];
  assert.deepEqual(stageResponders(fe, members), [2]);
  assert.deepEqual(stageResponders(be, members), [3, 4]);
  assert.deepEqual(claimOf({stage:be, members, tasks:[], userId:3}).ids, [3, 4]);
  assert.deepEqual(cleanStageRoles(['FE', '프론트엔드', 'BE 플랫폼']).roles, ['FE', 'BE 플랫폼']);
  assert.deepEqual(resolveMember('백엔드', members, 1), {problem:'ambiguous'});
  assert.equal(resolveMember('@FE 담당', members, 1).userId, 2);
  assert.equal(resolveMember('개발자 A(백엔드)', members, 1).userId, 3);
});

const script = ({ plan, work }) => (call, n) => (call.mode === 'chat' ? work(call, n) : isBrief(call) ? BRIEF : plan(call, n));
const PLAN = (...lines) => `[판단] 있음 — 백엔드 일\n[할 일]\n${lines.map((l) => `- ${l}`).join('\n')}\n[질문]\n없음\n[메모]\n기획 1절`;
const DONE = (text = '끝냈어요.') => `[상태] 완료\n[결과] ${text}\n[넘길 내용] 없음\n[질문] 없음\n[메모] -`;
const untilAbort = (call) => new Promise((_, reject) => call.signal.addEventListener('abort', () => reject(new Error('aborted'))));
const taskOf = (server, title) => server.tasks.find((t) => t.title === title);
const plans = (app) => app.calls.filter((c) => c.mode !== 'chat' && !isBrief(c));
const works = (app) => app.calls.filter((c) => c.mode === 'chat');
const NO_PLAN = () => assert.fail('맡은 사람이 있으면 같은 역할의 AI는 조사하지 않음');

test('revision 하네스: 같은 GET 판을 쓴 두 PATCH 중 하나만 적용되고 뒤 요청은 task_changed가 된다', () => {
  const server = new FakeServer({ stages: STAGES(), guide: GUIDE, members: MEMBERS() });
  server.handle(YUN, 'POST', '/api/rooms/1/tasks', { items: [{ stageId: 'be', title: '경합 할 일' }] });
  const task = taskOf(server, '경합 할 일');
  assert.equal(task.revision, 0);
  server.handle(YUN, 'PATCH', `/api/rooms/1/tasks/${task.id}`, { status: 'doing', expectedRevision: 0 });
  assert.equal(task.revision, 1);
  assert.throws(() => server.handle(YUN, 'PATCH', `/api/rooms/1/tasks/${task.id}`, { status: 'done', expectedRevision: 0 }), { code: 'task_changed' });
  assert.equal(task.status, 'doing');
});

test('작업 완료는 할 일 상태와 결과 메시지를 한 번에 만들고 같은 번호 재시도는 한 건으로 돌려준다', () => {
  const server = new FakeServer({ stages: STAGES(), guide: GUIDE, members: MEMBERS() });
  server.handle(YUN, 'POST', '/api/rooms/1/tasks', { items: [{ stageId: 'be', title: '원자적 완료' }] });
  const task = taskOf(server, '원자적 완료');
  server.handle(YUN, 'PATCH', `/api/rooms/1/tasks/${task.id}`, { status: 'doing', expectedRevision: 0 });
  const input = { clientId: 'complete-retry-1', task: { expectedRevision: 1, note: '완료 메모', handoff: '다음 담당자 참고' }, message: { body: '결과를 확인했습니다.' } };
  const first = server.handle(YUN, 'POST', `/api/rooms/1/tasks/${task.id}/complete`, input);
  assert.equal(first.messages.length, 1);
  assert.deepEqual([task.status, task.note, task.handoff, server.messages.filter((m) => m.kind === 'ai_note').length], ['done', '완료 메모', '다음 담당자 참고', 1]);
  assert.equal(first.messages[0].meta.completedTaskId, task.id);
  const repeated = server.handle(YUN, 'POST', `/api/rooms/1/tasks/${task.id}/complete`, { ...input, message: { body: '다른 결과' } });
  assert.equal(repeated.repeated, true);
  assert.equal(repeated.messages[0].id, first.messages[0].id);
  assert.equal(server.messages.filter((m) => m.kind === 'ai_note').length, 1);
  assert.equal(server.handle(YUN, 'GET', '/api/rooms/1/messages/sent/complete-retry-1').messages[0].id, first.messages[0].id);
});

test('작업 완료의 오래된 판 번호와 다른 담당자는 결과도 할 일도 바꾸지 못한다', () => {
  const server = new FakeServer({ stages: STAGES(), guide: GUIDE, members: MEMBERS() });
  server.handle(YUN, 'POST', '/api/rooms/1/tasks', { items: [{ stageId: 'be', title: '완료 경합' }] });
  const task = taskOf(server, '완료 경합');
  server.handle(YUN, 'PATCH', `/api/rooms/1/tasks/${task.id}`, { status: 'doing', expectedRevision: 0 });
  assert.throws(() => server.handle(YUN, 'POST', `/api/rooms/1/tasks/${task.id}/complete`, { clientId: 'stale-complete', task: { expectedRevision: 0 }, message: { body: '늦은 결과' } }), { code: 'task_changed' });
  assert.equal(task.status, 'doing');
  assert.throws(() => server.handle(JUNG, 'POST', `/api/rooms/1/tasks/${task.id}/complete`, { clientId: 'other-complete', task: { expectedRevision: 1 }, message: { body: '남의 결과' } }), { code: 'not_task_owner' });
  assert.equal(server.messages.filter((m) => m.kind === 'ai_note').length, 0);
});

test('stale 결과의 질문 대기는 질문과 로컬 wait를 남기지 않는다', async () => {
  const server = new FakeServer({ stages: STAGES(), guide: GUIDE, members: MEMBERS() });
  const yun = startApp(server, YUN, { ai: async () => DONE() });
  server.handle(YUN, 'POST', '/api/rooms/1/tasks', { items: [{ stageId: 'be', title: 'stale 질문' }] });
  const task = taskOf(server, 'stale 질문');
  server.handle(YUN, 'PATCH', `/api/rooms/1/tasks/${task.id}`, { status: 'doing', expectedRevision: task.revision });
  await assert.rejects(yun.orch.flow.postBlocked(1, {
    taskId: task.id, title: task.title, revision: 0, share: '막혔어요.',
    questions: [{ to: 6, toName: '정백엔드', text: '확인해 주세요.' }],
  }), { code: 'task_changed' });
  assert.equal(server.messages.filter((message) => message.kind === 'question').length, 0);
  assert.equal(yun.disk.store.room(1).flow?.wait?.[task.id], undefined);
  yun.quit();
});

test('다른 작업이 먼저 만든 doing 상태는 stale 실패 복구가 취소하지 않는다', async () => {
  const server = new FakeServer({ stages: STAGES(), guide: GUIDE, members: MEMBERS() });
  const yun = startApp(server, YUN, { ai: async () => DONE() });
  server.handle(YUN, 'POST', '/api/rooms/1/tasks', { items: [{ stageId: 'be', title: '다른 Mac 작업' }] });
  const task = taskOf(server, '다른 Mac 작업');
  server.handle(YUN, 'PATCH', `/api/rooms/1/tasks/${task.id}`, { status: 'doing', expectedRevision: 0 });
  await yun.orch.flow.workFailed(1, { ...task, revision: 0 }, { doingRevision: 0, flowWhy: 'user' });
  assert.equal(task.status, 'doing');
  assert.equal(task.revision, 1);
  yun.quit();
});

// ---------- 순수 함수

const BE = { id: 'be', label: 'BE 작업', roles: ['백엔드'] };
const JUDGE = { id: 'j', label: '기술 검토', roles: [] };
const people = () => [
  { userId: 5, name: '윤백엔드', role: '백엔드', ai: 'claude', aiStatus: 'online', online: true },
  { userId: 6, name: '정백엔드', role: '백엔드', ai: 'claude', aiStatus: 'online', online: true },
  { userId: 7, name: '한프론트', role: '프론트', ai: 'claude', aiStatus: 'online', online: true },
  { userId: 8, name: '최백엔드', role: ' 백엔드 ', ai: 'claude', aiStatus: 'online', online: true, disabled: true },
];
const T = (id, ownerId, status = 'todo', extra = {}) => ({ id, stageId: 'be', ownerId, status, stageSeq: 2, ...extra });

test('맡은 사람 판정: 같은 역할(대소문자·빈칸 무시, 중지된 계정 제외)에서 이번 방문에 먼저 할 일을 올린 사람. 스스로 올린 할 일을 먼저 봄', () => {
  const at = (tasks, stage = BE) => stageClaims({ stage, members: people(), tasks, stageSeq: 2 });
  // 묶음의 열쇠는 역할의 이름표(roleKey: 기본 역할은 'backend' 처럼 이름표로 맞춤)
  assert.deepEqual([...at([]).entries()], [['backend', { ids: [5, 6], claimer: null, owners: [] }]]);
  assert.equal(at([T(3, 6), T(4, 5)]).get('backend').claimer, 6, '먼저 올린 사람');
  assert.equal(at([T(3, 6, 'dropped'), T(4, 5)]).get('backend').claimer, 5, '"안 함"은 세지 않음');
  assert.equal(at([T(3, 6, 'todo', { stageSeq: 1 }), T(4, 5)]).get('backend').claimer, 5, '지난 방문은 세지 않음');
  // 나눠 맡김: 맡긴 사람(5)이 먼저 맡긴 것보다 스스로 올린 할 일을 기준으로
  const split = at([T(3, 6, 'todo', { createdBy: 5 }), T(4, 5, 'todo', { createdBy: 5 })]).get('backend');
  assert.deepEqual([split.claimer, split.owners], [5, [6, 5]]);
  // 담당자가 없는 단계(AI가 판단): 역할별로. 혼자인 역할(프론트)은 묶지 않음
  assert.deepEqual([...at([{ ...T(3, 6), stageId: 'j' }], JUDGE).entries()], [['backend', { ids: [5, 6], claimer: 6, owners: [6] }]]);
  assert.equal(claimOf({ stage: JUDGE, members: people(), tasks: [], stageSeq: 2, userId: 7 }), null);
  // 맡은 사람이 있으면 같은 역할의 다른 사람은 응답한 것으로 봄. 다른 역할은 아님
  const opts = (tasks) => ({ members: people(), tasks, passes: [], stageSeq: 2 });
  assert.deepEqual([stageCovered(6, BE, opts([T(3, 5)])), stageCovered(5, BE, opts([T(3, 5)])), stageCovered(6, BE, opts([]))], [true, true, false]);
  assert.equal(stageCovered(7, JUDGE, opts([{ ...T(3, 5), stageId: 'j' }])), false, '역할이 다른 사람은 각자 판단');
});

test('맡은 사람이 있으면: 넘기기 조건에서 같은 역할의 다른 사람을 기다리지 않고, 제안 차례에서 건너뜀', () => {
  const t0 = Date.parse('2026-11-15T00:00:00Z');
  const room = { stage: 'be', stages: [BE, { id: 'fe', label: 'FE 작업', roles: ['프론트'] }], stageSeq: 2, stageAt: new Date(t0).toISOString() };
  const st = (tasks) => advanceState({ room, members: people(), tasks, passes: [], now: t0 + 60e3 });
  assert.deepEqual([st([T(3, 5, 'done')]).ready, st([T(3, 5, 'done')]).askIds], [true, [5]]);
  assert.equal(st([T(3, 5, 'done'), T(4, 6, 'todo', { createdBy: 5 })]).ready, false, '나눠 맡은 사람의 할 일이 끝나야 넘김');
  assert.deepEqual(st([T(3, 5, 'done'), T(4, 6, 'done', { createdBy: 5 })]).askIds.sort(), [5, 6]);
  // 제안 차례: 앞사람(5)이 꺼져 있으면 6이 바로. 5가 맡았으면 6의 차례는 오지만 planCheck 가 'claimed' 로 막음
  const off = people().map((m) => (m.userId === 5 ? { ...m, online: false } : m));
  assert.equal(planTurn({ room, members: off, tasks: [], passes: [], meId: 6, now: t0 }).mine, true);
  assert.equal(planTurn({ room, members: people(), tasks: [], passes: [], meId: 6, now: t0 + 1000 }).mine, false);
  assert.equal(planTurn({ room, members: people(), tasks: [T(3, 5)], passes: [], meId: 6, now: t0 + 1000 }).mine, true);
});

test('나눔 표기: [할 일] 줄 끝의 "@이름"은 같은 역할 구성원이면 그 사람, 없는 이름·다른 역할·"@나"·내 이름은 나. 맡은 사람이 있으면 조사하지 않음', () => {
  const parsed = parsePlan('[판단] 있음\n[할 일]\n- 목록 API | 1절 @나\n- 취소 API | 2절 @정백엔드\n- 환불 API @ 한프론트\n- 메일 알림 | a@b.com 으로 보냄\n[질문]\n없음');
  assert.deepEqual(parsed.items, [
    { title: '목록 API', note: '1절', owner: '나' }, { title: '취소 API', note: '2절', owner: '정백엔드' },
    { title: '환불 API', note: '', owner: '한프론트' }, { title: '메일 알림', note: 'a@b.com 으로 보냄' },
  ]);
  const mates = people().filter((m) => m.userId === 6);
  assert.deepEqual(['나', '정백엔드', '정백엔드 님', '한프론트', '윤백엔드', '없는사람', ''].map((n) => planOwner(n, mates, 5)?.userId ?? null), [null, 6, 6, null, null, null, null]);
  const snap = (tasks) => ({ room: { id: 1, kind: 'feature', flow: true, aiGuide: '기획', stage: 'be', stages: [BE, { id: 'done', label: '완료', roles: [] }], stageSeq: 2 }, members: people(), tasks, passes: [] });
  assert.deepEqual([planCheck({ snap: snap([T(3, 5)]), meId: 6 }).why, planCheck({ snap: snap([T(3, 5)]), meId: 6 }).claimer], ['claimed', 5]);
  assert.equal(planCheck({ snap: snap([T(3, 5)]), meId: 6, manual: true }).run, true, '단추로는 나눠 맡을 일을 제안받음');
  assert.equal(planCheck({ snap: snap([]), meId: 6 }).run, true);
  // 나눠 맡길 수 있는 사람: 내가 맡았거나 아직 아무도 맡지 않았을 때만
  assert.deepEqual([splitMates(snap([]), 5).map((m) => m.userId), splitMates(snap([T(3, 5)]), 5).map((m) => m.userId), splitMates(snap([T(3, 5)]), 6)], [[6], [6], []]);
  assert.match(planPrompt({ snap: snap([T(3, 5, 'todo', { title: '목록 API' })]), meId: 6 }), /같은 역할의 다른 구성원이 이 단계를 맡았습니다[^\n]*\n<room_message_[0-9a-f]+>\n윤백엔드\n/);
  assert.doesNotMatch(planPrompt({ snap: snap([T(3, 5, 'todo', { title: '목록 API' })]), meId: 6 }), /"@나"/, '맡지 않은 사람에게는 나눠 맡기 규칙이 없음');
});

test('화면: 응답할 사람 줄 "○○ 님이 담당해요", 단계 카드의 담당 줄, [넘겨받기]·[담당 넘기기]·[돌려보내기]를 보일 때', () => {
  const room = { stage: 'be', stages: [BE, { id: 'done', label: '완료', roles: [] }], stageSeq: 2, flow: true };
  const members = people();
  const infos = judgeInfos(BE, { room, members, tasks: [T(3, 5)], passes: [], meId: 6 });
  assert.deepEqual(infos.map((p) => [p.userId, p.state]), [[5, 'tasks'], [6, 'claimed']]);
  assert.equal(judgeLine(infos[1]), '윤백엔드 님이 담당해요.');
  assert.deepEqual(claimLines(BE, { room, members, tasks: [T(3, 5)] }), ['백엔드 · 윤백엔드 담당']);
  assert.deepEqual(claimLines(BE, { room, members, tasks: [T(3, 5, 'todo', { createdBy: 5 }), T(4, 6, 'todo', { createdBy: 5 })] }), ['백엔드 · 윤백엔드·정백엔드 담당']);
  assert.deepEqual(claimLines(BE, { room, members, tasks: [] }), []);
  // 내가 맡기: 맡은 사람의 할 일이 모두 시작 전일 때만
  assert.equal(claimView(BE, { room, members, tasks: [T(3, 5)], meId: 6 }).take, '윤백엔드');
  assert.equal(claimView(BE, { room, members, tasks: [T(3, 5, 'doing')], meId: 6 }).take, '');
  // 맡기 그만두기: 내가 맡았고 끝낸 할 일이 없을 때
  assert.deepEqual([claimView(BE, { room, members, tasks: [T(3, 5)], meId: 5 }).release, claimView(BE, { room, members, tasks: [T(3, 5), T(4, 5, 'done')], meId: 5 }).release], [true, false]);
  assert.deepEqual(claimView(BE, { room, members, tasks: [], meId: 5 }).mates, [{ userId: 6, name: '정백엔드' }]);
  assert.deepEqual(claimView(BE, { room, members, tasks: [T(3, 6)], meId: 5 }).mates, [], '남이 맡았으면 나눠 맡기지 못함');
  // 맡지 않기: 남이 맡긴, 아직 시작하지 않은 내 할 일
  assert.deepEqual([canDeclineTask(T(4, 6, 'todo', { createdBy: 5 }), 6), canDeclineTask(T(4, 6, 'doing', { createdBy: 5 }), 6), canDeclineTask(T(4, 6), 6)], [true, false, false]);
});

test('맡겨진 할 일의 승인 표시: 맡은 사람 ≠ 올린 사람이고 시작 전이면 승인 전. 승인 전에는 다음 할 일로 고르지 않고 흐름 상태는 확인 대기', () => {
  const given = T(4, 6, 'todo', { createdBy: 5, title: '취소 API' });
  assert.deepEqual([givenTask(given, 6), givenTask({ ...given, createdBy: 6 }, 6), givenTask({ ...given, status: 'doing' }, 6), givenTask(T(3, 6), 6)], [true, false, false, false]);
  assert.equal(nextTask([given], { meId: 6, stageId: 'be' }), null);
  assert.equal(nextTask([{ ...given, createdBy: 6 }], { meId: 6, stageId: 'be' }).id, 4);
  assert.deepEqual(flowOf({ given: [{ id: 4 }] }), { flow: 'plan_review', taskId: null });
  assert.equal(checkCount({ assigned: [{ id: 4 }], plans: [{}] }), 2);
  assert.equal(assignedLine({ fromName: '윤백엔드', title: '취소 API' }), '윤백엔드 님이 「취소 API」 분담을 요청했어요.');
  assert.deepEqual([objectJosa('목록 정리'), objectJosa('BE 작업'), objectJosa('취소 API'), objectJosa('HTML'), objectJosa('v3'), objectJosa('…')], ['를', '을', '를', '을', '을', '을(를)']);
  assert.equal(assigneeLine({ userId: 6, flow: 'plan_review' }, [given]), '분담 요청을 확인하고 있어요.');
});

test('알림 문구: 분담 요청과 돌려보냄', () => {
  assert.equal(returnedNotifyText({ from: '정백엔드', taskTitle: '주문 취소 API' }), '정백엔드 님이 「주문 취소 API」를 돌려보냈어요.');
  assert.equal(returnedNotifyText({ from: '정백엔드' }), '정백엔드 님이 분담 요청을 돌려보냈어요.');
  assert.equal(assignNotifyText({ from: '윤백엔드', taskTitle: '목록 정리' }), '윤백엔드 님이 「목록 정리」 분담을 요청했어요.');
});

// ---------- 고리 전체

test('맡기(작은 일): 먼저 할 일을 올린 사람이 맡아 끝내고, 같은 역할의 다른 사람은 AI 조사 0번으로 응답한 것으로 쳐 단계가 넘어감', async () => {
  const server = new FakeServer({ stages: STAGES(), guide: GUIDE, members: MEMBERS() });
  const yun = startApp(server, YUN, { approve: true, ai: script({ plan: () => PLAN('취소 API에 사유 반영 | 기획 1절'), work: () => DONE() }) });
  const jung = startApp(server, JUNG, { approve: true, planTurnMs: 60e3, planBusyMs: 60e3, ai: script({ plan: NO_PLAN, work: () => DONE() }) });
  await Promise.all([yun.orch.sync(), jung.orch.sync()]);
  await until(() => yun.state().plans.length === 1, '앞사람의 제안');
  assert.match(plans(yun)[0].prompt, /작은 일은 나누지 않고 줄 끝에 아무것도 붙이지 않습니다/, '같은 역할이 둘이면 나눠 맡기 규칙이 실림');
  await yun.orch.resolvePlan(1, yun.state().plans[0].id, 'approve');
  await until(() => server.room.stage === 'fe', '맡은 사람이 끝내고 넘김');
  await settle(yun, jung);
  assert.deepEqual([plans(jung).length, works(jung).length], [0, 0], '같은 역할의 다른 사람은 AI를 쓰지 않음');
  assert.equal(taskOf(server, '취소 API에 사유 반영').status, 'done');
  assert.deepEqual(yun.confirms, ['‘주문 취소 개선’ 채널을 ‘FE 작업’ 단계로 넘길까요?']);
  // 다른 사람의 "내 차례"에는 실리지 않았음(넘어간 뒤라 지금은 FE 단계)
  assert.equal(server.passes.length, 0, '서버에 표시를 남기지 않고 판정으로 응답한 것으로 봄');
});

test('나눠 맡기(큰 일): 맡은 사람의 AI가 부분별로 나눠 같은 역할 구성원에게 맡기고, 맡겨진 사람이 승인해야 그 사람의 AI가 작업. 둘 다 끝나야 넘김', async () => {
  const server = new FakeServer({ stages: STAGES(), guide: GUIDE, members: MEMBERS() });
  let release;
  const gate = new Promise((r) => { release = r; });
  const yun = startApp(server, YUN, { approve: true, ai: script({ plan: () => PLAN('주문 목록 API | 1절 @나', '주문 취소 API | 2절 @정백엔드', '환불 안내 API | 3절 @한프론트'), work: () => DONE() }) });
  const jung = startApp(server, JUNG, { approve: true, planTurnMs: 60e3, planBusyMs: 60e3, ai: script({ plan: NO_PLAN, work: async () => { await gate; return DONE('취소 API 끝'); } }) });
  await Promise.all([yun.orch.sync(), jung.orch.sync()]);
  await until(() => yun.state().plans.length === 1, '맡은 사람의 제안');
  // 프롬프트: 같은 역할 구성원 이름과 나눠 맡기 규칙
  assert.match(plans(yun)[0].prompt, /같은 역할의 다른 구성원[^\n]*:\n<room_message_[0-9a-f]+>\n- 정백엔드\n<\/room_message_[0-9a-f]+>\n이 단계의 일이 크고 서로 독립적인 부분으로 나눌 수 있으면/);
  // 다른 역할에 붙인 항목은 승인하거나 실행할 수 없습니다.
  assert.deepEqual(yun.state().plans[0].items.map((i) => [i.title, i.ownerId ?? null]), [['주문 목록 API', null], ['주문 취소 API', 6]]);
  await yun.orch.resolvePlan(1, yun.state().plans[0].id, 'approve');
  const cancel = taskOf(server, '주문 취소 API');
  assert.deepEqual([cancel.ownerId, cancel.createdBy], [6, 5], '맡긴 할 일은 그 사람의 할 일로 올라감');
  assert.deepEqual(server.notified, [{ kind: 'assign', to: 6, from: '윤백엔드', title: '주문 취소 API' }]);
  // 맡겨진 사람: 확인 카드("맡겨진 할 일")가 뜨고, 승인 전에는 AI가 작업하지 않음(흐름 상태는 확인 대기)
  await until(() => jung.state().assigned.length === 1, '맡겨진 할 일 확인 카드');
  assert.deepEqual(jung.state().assigned.map((a) => [a.id, a.title, a.note, a.fromName]), [[cancel.id, '주문 취소 API', '2절', '윤백엔드']]);
  await assert.rejects(jung.orch.flowStart(1, cancel.id), { code: 'not_approved' });
  // 맡은 사람의 일이 끝나도 맡겨진 사람의 일이 승인 전이면 끝나지 않은 할 일이라 넘기지 않음
  await until(() => taskOf(server, '주문 목록 API').status === 'done' && !taskOf(server, '환불 안내 API'), '맡은 사람의 할 일');
  await settle(yun, jung);
  assert.deepEqual([works(jung).length, taskOf(server, '주문 취소 API').status, server.member(6).flow, server.room.stage, yun.confirms.length], [0, 'todo', 'plan_review', 'be', 0]);
  // 승인(제목을 고쳐서): 내가 다시 잠가 올린 사람이 나로 바뀌고, 그때부터 내 AI가 작업
  await jung.orch.resolveAssigned(1, cancel.id, 'approve', { title: '주문 취소 API(사유 포함)' });
  assert.deepEqual([taskOf(server, '주문 취소 API(사유 포함)').createdBy, jung.state().assigned.length], [6, 0]);
  await until(() => taskOf(server, '주문 취소 API(사유 포함)').status === 'doing', '승인한 뒤 맡겨진 사람이 자기 AI로 작업');
  await sleep(150);
  assert.deepEqual([server.room.stage, yun.confirms.length, jung.confirms.length], ['be', 0, 0]);
  release();
  await until(() => server.room.stage === 'fe', '둘 다 끝나면 넘김');
  assert.deepEqual([plans(jung).length, works(jung).length], [0, 1]);
  assert.ok(taskTitleIn(works(jung)[0].prompt, '주문 취소 API(사유 포함)'), '승인할 때 고친 제목으로 작업');
});

test('돌려보내기: 분담 요청을 거절하면 다시 잠그지 않고 요청한 사람의 할 일로 돌아가, 다시 승인할 필요 없이 그 사람의 AI가 이어 함(알림 한 줄)', async () => {
  const server = new FakeServer({ stages: STAGES(), guide: GUIDE, members: MEMBERS() });
  const yun = startApp(server, YUN, { approve: true, ai: script({ plan: () => PLAN('주문 목록 API | 1절', '주문 취소 API | 2절 @정백엔드'), work: () => DONE() }) });
  const jung = startApp(server, JUNG, { approve: true, ai: script({ plan: NO_PLAN, work: () => assert.fail('돌려보낸 일') }) });
  await Promise.all([yun.orch.sync(), jung.orch.sync()]);
  await until(() => yun.state().plans.length === 1, '제안');
  await yun.orch.resolvePlan(1, yun.state().plans[0].id, 'approve');
  await until(() => taskOf(server, '주문 목록 API').status === 'done', '내 할 일');
  const cancel = taskOf(server, '주문 취소 API');
  assert.equal(cancel.status, 'todo');
  // 남이 맡긴 것이 아닌 할 일이나 시작한 할 일은 돌려보낼 수 없음
  await assert.rejects(yun.orch.flowClaim(1, 'decline', taskOf(server, '주문 목록 API').id), { code: 'no_task' });
  await until(() => jung.state().assigned.length === 1, '확인 카드');
  await jung.orch.resolveAssigned(1, cancel.id, 'decline');
  assert.deepEqual([taskOf(server, '주문 취소 API').ownerId, taskOf(server, '주문 취소 API').createdBy, jung.state().assigned.length], [5, 5, 0], '올린 사람 그대로(다시 잠그지 않음)');
  assert.deepEqual(server.notified.map((n) => [n.kind, n.to, n.from]), [['assign', 6, '윤백엔드'], ['returned', 5, '정백엔드']]);
  // 돌려받은 사람에게는 카드 없이 바로 내 할 일: 그 사람의 AI가 이어 하고 넘김
  await until(() => server.room.stage === 'fe', '요청한 사람의 AI가 이어 하고 넘김');
  assert.equal(yun.flows.some((f) => (f.assigned || []).length > 0), false, '돌려받은 할 일은 분담 요청 카드로 뜨지 않음');
  assert.equal(works(jung).length, 0);
});

// 맡은 사람(윤백엔드)이 할 일을 올린 뒤 작업을 멈춰 할 일이 아직 시작 전("할 일")인 상태를 만듭니다.
async function claimedButIdle({ jungAi }) {
  const server = new FakeServer({ stages: STAGES(), guide: GUIDE, members: MEMBERS() });
  const yun = startApp(server, YUN, { approve: true, ai: script({ plan: () => PLAN('취소 API에 사유 반영 | 1절'), work: (c) => untilAbort(c) }) });
  const jung = startApp(server, JUNG, { approve: true, planTurnMs: 60e3, planBusyMs: 60e3, ai: jungAi });
  await Promise.all([yun.orch.sync(), jung.orch.sync()]);
  await until(() => yun.state().plans.length === 1, '제안');
  await yun.orch.resolvePlan(1, yun.state().plans[0].id, 'approve');
  await until(() => yun.state().running?.kind === 'work', '작업 시작');
  assert.equal(yun.orch.flowStop(1), true);
  await until(() => !yun.state().running && taskOf(server, '취소 API에 사유 반영').status === 'todo', '멈춤');
  return { server, yun, jung };
}

test('맡기 그만두기: 맡은 사람이 그만두면 남은 할 일은 "안 함"이 되고 같은 역할의 다음 사람의 AI가 이어 맡음', async () => {
  const { server, yun, jung } = await claimedButIdle({ jungAi: script({ plan: () => PLAN('취소 API에 사유 반영 | 1절'), work: () => DONE() }) });
  await settle(yun, jung);
  assert.equal(plans(jung).length, 0, '맡은 사람이 있는 동안에는 조사하지 않음');
  await yun.orch.flowClaim(1, 'release');
  assert.equal(taskOf(server, '취소 API에 사유 반영').status, 'dropped');
  assert.deepEqual(server.passes.map((p) => [p.userId, p.byAi]), [[5, false]]);
  await until(() => jung.state().plans.length === 1, '다음 사람의 AI가 조사');
  await jung.orch.resolvePlan(1, jung.state().plans[0].id, 'approve');
  await until(() => server.room.stage === 'fe', '다음 사람이 끝내고 넘김');
  assert.equal(server.tasks.find((t) => t.status === 'done').ownerId, 6);
});

// 뒷사람(정백엔드)이 먼저 켜져 조사를 줄에 세웠는데, 그 채널의 다른 일(busy)이 끝나기를 기다리는 상태를 만듭니다.
async function waitingPlan({ jungAi = script({ plan: () => PLAN('취소 API에 사유 반영 | 1절'), work: () => DONE() }), disk } = {}) {
  const server = new FakeServer({ stages: STAGES(), guide: GUIDE, members: MEMBERS() });
  const jung = startApp(server, JUNG, { approve: true, planTurnMs: 0, planBusyMs: 0, ai: jungAi, ...(disk ? { disk } : {}) });
  let free;
  const busy = new Promise((r) => { free = r; });
  jung.orch.enqueue(1, '내 다른 일', () => busy);
  await jung.orch.sync();
  await until(() => jung.orch.flow.active.get(1)?.kind === 'plan', '조사가 줄에 섬');
  return { server, jung, free };
}
const planMarks = (app) => Object.keys(app.orch.flow.local(1).planned || {}).length;

test('이어 맡기: 뒷사람의 조사가 줄에서 기다리는 사이 앞사람이 맡았다가 그만두면, 뒷사람의 AI가 이어 맡음(한 번만 조사)', async () => {
  const { server, jung, free } = await waitingPlan();
  const yun = startApp(server, YUN, { approve: true, ai: script({ plan: () => PLAN('취소 API에 사유 반영 | 1절'), work: (c) => untilAbort(c) }) });
  await yun.orch.sync();
  await until(() => yun.state().plans.length === 1, '앞사람의 제안');
  await yun.orch.resolvePlan(1, yun.state().plans[0].id, 'approve');
  await until(() => yun.state().running?.kind === 'work', '작업 시작');
  yun.orch.flowStop(1);
  await until(() => !yun.state().running, '멈춤');
  free();
  await settle(yun, jung);
  assert.deepEqual([plans(jung).length, planMarks(jung)], [0, 0], '맡은 사람이 있어 AI를 부르지 않았으니 조사한 것으로 적지 않음');
  await yun.orch.flowClaim(1, 'release');
  await until(() => jung.state().plans.length === 1, '다음 사람의 AI가 조사');
  await settle(yun, jung);
  assert.deepEqual([plans(jung).length, plans(yun).length, planMarks(jung)], [1, 1, 1], '두 번 조사하지 않고, 그만둔 사람도 다시 조사하지 않음');
});

test('이어 맡기: 뒷사람의 AI가 조사하는 사이 앞사람이 맡아 버려진 조사도, 앞사람이 그만두면 다시 조사함', async () => {
  let answer;
  const gate = new Promise((r) => { answer = r; });
  const { server, jung, free } = await waitingPlan({ jungAi: script({ plan: async () => { await gate; return PLAN('취소 API에 사유 반영 | 1절'); }, work: () => DONE() }) });
  free();
  await until(() => plans(jung).length === 1, '조사하는 중');
  server.handle(YUN, 'POST', '/api/rooms/1/tasks', { items: [{ stageId: 'be', title: '앞사람의 일' }] });
  answer();
  await until(() => !jung.orch.flow.active.has(1), '조사가 끝남');
  await settle(jung);
  assert.deepEqual([jung.state().plans.length, plans(jung).length, planMarks(jung)], [0, 1, 0], '맡은 사람이 있어 버림');
  server.handle(YUN, 'PATCH', `/api/rooms/1/tasks/${taskOf(server, '앞사람의 일').id}`, { status: 'dropped' });
  jung.orch.flow.schedule(1);
  await until(() => jung.state().plans.length === 1, '다시 조사');
  assert.equal(plans(jung).length, 2);
});

test('AI를 부르기 전에 돌아간 조사는 조사한 것으로 적지 않음: 자동 제안 끔·진행 단계 끔·보관·사람이 멈춤·앱 끄기, 까닭이 풀리면 한 번 조사', async () => {
  const cases = {
    auto: [({ jung }) => jung.orch.flow.setAuto(1, false), ({ jung }) => jung.orch.flow.setAuto(1, true)],
    flow: [({ server }) => { server.room.flow = false; }, ({ server }) => { server.room.flow = true; }],
    stages: [({ server, jung }) => { server.room.kind = 'free'; jung.orch.flow.stagesOff(1); }, ({ server }) => { server.room.kind = 'feature'; }],
    archived: [({ server }) => { server.room.archived = true; }, ({ server }) => { server.room.archived = false; }],
    stop: [({ jung }) => jung.orch.flowStop(1), ({ jung }) => jung.orch.flow.resume(1)],
    quit: [({ jung }) => { jung.orch.closing = true; }, ({ jung }) => jung.orch.resumeAfterQuit()],
  };
  for (const [name, [off, on]] of Object.entries(cases)) {
    const world = await waitingPlan();
    const { jung, free } = world;
    off(world);
    free();
    await until(() => !jung.orch.flow.active.has(1), `${name}: 조사가 줄에서 빠짐`);
    await settle(jung);
    assert.deepEqual([plans(jung).length, planMarks(jung), jung.orch.flowLimiter.all.length], [0, 0, 1], `${name}: 부르지 않음, 되풀이해 세우지도 않음`);
    on(world);
    if (name !== 'quit') jung.orch.flow.schedule(1);
    await until(() => jung.state().plans.length === 1, `${name}: 풀린 뒤 조사`);
    await settle(jung);
    assert.equal(plans(jung).length, 1, `${name}: 한 번만`);
  }
});

test('사람이 누른 제안받기도 부르기 전에 돌아가면 조사한 것으로 적지 않고, 조사하다 앱이 갑자기 꺼져도 다시 켜면 조사함', async () => {
  const { server, jung, free } = await waitingPlan();
  jung.orch.flow.setAuto(1, false);
  free();
  await until(() => !jung.orch.flow.active.has(1), '스스로 하는 조사는 끔');
  await settle(jung);
  let go;
  const busy = new Promise((r) => { go = r; });
  jung.orch.enqueue(1, '내 다른 일', () => busy);
  await jung.orch.flowPlan(1);
  server.room.archived = true;
  go();
  await until(() => !jung.orch.flow.active.has(1), '누른 조사가 줄에서 빠짐');
  assert.deepEqual([plans(jung).length, planMarks(jung)], [0, 0]);
  // 갑자기 꺼짐: 표시만 남고 끝을 적지 못함
  const disk = fakeDisk({ roomId: 1 });
  const cut = await waitingPlan({ disk });
  assert.equal(planMarks(cut.jung), 1);
  cut.jung.orch.stop();
  cut.free();
  const again = startApp(cut.server, JUNG, { approve: true, disk, planTurnMs: 0, planBusyMs: 0, ai: script({ plan: () => PLAN('취소 API에 사유 반영 | 1절'), work: () => DONE() }) });
  await again.orch.sync();
  await until(() => again.state().plans.length === 1, '다시 켠 뒤 조사');
  assert.equal(plans(again).length, 1);
});

test('갑자기 꺼지기를 되풀이하면 조사는 두 번에서 멈추고 진행 현황에 [다시]가 보임', async () => {
  const server = new FakeServer({ stages: STAGES(), guide: GUIDE, members: MEMBERS() });
  const disk = fakeDisk({ roomId: 1 });
  let asked = 0;
  let last;
  for (let i = 0; i < 5; i += 1) {
    last = startApp(server, JUNG, { approve: true, disk, planTurnMs: 0, planBusyMs: 0, ai: (c) => { if (isBrief(c)) return BRIEF; asked += 1; return new Promise(() => {}); } });
    const before = asked;
    await last.orch.sync();
    if (i < 2) await until(() => asked > before, '조사하는 중'); else await sleep(60); // 이 AI 는 끝나지 않아 settle 로 기다리지 않아요
    if (i < 4) last.orch.stop(); // 끝을 적지 못하고 꺼짐
  }
  assert.equal(asked, 2);
  assert.ok(last.state().planFailed, '[다시]');
  last.orch.stop();
});

test('끄는 중에 미룬 조사의 표시는 로그아웃하면 지워 다음 계정에 남지 않음', async () => {
  const server = new FakeServer({ stages: STAGES(), guide: GUIDE, members: MEMBERS() });
  const jung = startApp(server, JUNG, { approve: true, planTurnMs: 0, planBusyMs: 0, ai: script({ plan: () => PLAN('취소 API에 사유 반영 | 1절'), work: () => DONE() }) });
  jung.orch.closing = true;
  await jung.orch.sync();
  await settle(jung);
  assert.deepEqual([...jung.orch.flow.quitPlans], [1]);
  jung.orch.setUser(null);
  assert.equal(jung.orch.flow.quitPlans.size, 0);
});

test('질문의 답을 읽는 사이 사람이 [할 일 제안받기]를 누르면 그 조사 하나만 함', async () => {
  const server = new FakeServer({ stages: STAGES(), guide: GUIDE, members: MEMBERS() });
  const q = server.post(6, { kind: 'question', targetUserId: 7, body: '색은요?' }).messages[0];
  server.handle(JUNG, 'POST', '/api/rooms/1/tasks', { items: [{ stageId: 'be', title: '지난 일' }] });
  Object.assign(server.tasks[0], { status: 'waiting', questionId: q.id, stageSeq: 1 }); // 지난 방문에서 답을 기다리던 내 할 일
  server.room.stageSeq = 2;
  const jung = startApp(server, JUNG, { approve: true, start: false, planTurnMs: 0, planBusyMs: 0, ai: async (c) => { if (isBrief(c)) return BRIEF; await sleep(20); return PLAN('취소 API에 사유 반영 | 1절'); } });
  const { flow } = jung.orch;
  const read = flow.newAnswers.bind(flow);
  let go;
  const gate = new Promise((r) => { go = r; });
  let held = false;
  flow.newAnswers = async (...a) => { const got = await read(...a); if (!held) { held = true; await gate; } return got; };
  const syncing = jung.orch.sync();
  await until(() => held, '답을 읽는 중');
  await jung.orch.flowPlan(1);
  go();
  await syncing;
  await until(() => jung.state().plans.length > 0, '제안');
  await settle(jung);
  assert.deepEqual([plans(jung).length, jung.state().plans.length], [1, 1]);
});

test('1시간 한도: 스스로 하는 제안만 세고 막으며, 사람이 누른 제안받기는 세지도 막지도 않음', async () => {
  const server = new FakeServer({ stages: STAGES(), guide: GUIDE, members: MEMBERS() });
  const disk = fakeDisk({ roomId: 1 });
  disk.store.set('prefs', { limits: { perAskerPerHour: 1, totalPerHour: 1 } });
  const jung = startApp(server, JUNG, { approve: true, disk, planTurnMs: 0, planBusyMs: 0, ai: script({ plan: () => PLAN('취소 API에 사유 반영 | 1절'), work: () => DONE() }) });
  jung.orch.flowLimiter.take('plan:1'); // 이번 시간의 한도를 다 씀
  await jung.orch.sync();
  await settle(jung);
  assert.deepEqual([plans(jung).length, planMarks(jung)], [0, 0], '스스로 하는 제안은 쉼');
  assert.equal(jung.notices.filter((x) => /자동 할 일 제안은 1시간에 1번까지예요/.test(x)).length, 1);
  assert.ok(!jung.notices.some((x) => /사용 한도|1시간 한도/.test(x)), 'AI 사용 한도로 읽히지 않음');
  await jung.orch.flowPlan(1);
  await until(() => jung.state().plans.length === 1, '누른 제안');
  assert.deepEqual([plans(jung).length, jung.orch.flowLimiter.all.length], [1, 1], '누른 것은 세지 않음');
});

test('내가 맡기: 맡은 사람이 아직 할 일을 시작하지 않았으면 같은 역할의 다른 사람이 넘겨받아 자기 AI로 함. 시작했으면 넘겨받지 못함', async () => {
  const { server, yun, jung } = await claimedButIdle({ jungAi: script({ plan: NO_PLAN, work: () => DONE() }) });
  // 맡은 사람 자신은 넘겨받을 것이 없음
  await assert.rejects(yun.orch.flowClaim(1, 'take'), { code: 'no_claim' });
  await jung.orch.flowClaim(1, 'take');
  const t = taskOf(server, '취소 API에 사유 반영');
  assert.deepEqual([t.ownerId, t.createdBy], [6, 6]);
  await until(() => server.room.stage === 'fe', '넘겨받은 사람이 끝내고 넘김');
  assert.equal(works(jung).length, 1);
  // 시작한 할 일은 넘겨받지 못함(서버도 막음)
  server.enter('be');
  server.tasks.push({ id: 99, roomId: 1, stageId: 'be', ownerId: 5, ownerName: '윤백엔드', createdBy: 5, title: '진행 중인 일', note: '', status: 'doing', byAi: false, questionId: null, order: 9, doneAt: null, updatedAt: new Date().toISOString(), stageSeq: server.room.stageSeq });
  await assert.rejects(jung.orch.flowClaim(1, 'take'), { code: 'task_started' });
  await assert.rejects(Promise.resolve().then(() => server.handle(JUNG, 'PATCH', '/api/rooms/1/tasks/99', { ownerId: 6 })), { code: 'task_started' });
});

test('맡은 사람의 앱이 꺼져 있으면 건너뛰고 다음 사람이 맡음. 나중에 켠 앞사람의 AI는 조사하지 않음', async () => {
  const server = new FakeServer({ stages: STAGES(), guide: GUIDE, members: MEMBERS() });
  const jung = startApp(server, JUNG, { approve: true, planTurnMs: 60e3, planBusyMs: 60e3, ai: script({ plan: () => PLAN('취소 API에 사유 반영 | 1절'), work: (c) => untilAbort(c) }) });
  await jung.orch.sync();
  await until(() => jung.state().plans.length === 1, '앞사람이 꺼져 있어 바로 다음 사람의 차례');
  await jung.orch.resolvePlan(1, jung.state().plans[0].id, 'approve');
  await until(() => taskOf(server, '취소 API에 사유 반영')?.status === 'doing', '맡은 사람의 작업');
  const yun = startApp(server, YUN, { approve: true, ai: script({ plan: NO_PLAN, work: () => DONE() }) });
  await yun.orch.sync();
  await sleep(150);
  assert.equal(plans(yun).length, 0);
  // 나중에 켠 사람의 "내 차례"에도 실리지 않음(맡은 사람이 있어 응답한 것으로 봄)
  assert.deepEqual(server.handle(YUN, 'GET', '/api/my-turn').stages, []);
  assert.equal(jung.orch.flowStop(1), true);
});

test('멈추기: 할 일 줄의 [멈추기]는 이 방의 흐름 작업을 멈춰 다음 할 일로 넘어가지 않고, 앱을 다시 켜도 유지. [이어 하기]로 다시 함', async () => {
  const server = new FakeServer({ stages: STAGES(), guide: GUIDE, members: MEMBERS() });
  const disk = fakeDisk();
  let n = 0;
  const ai = script({ plan: () => PLAN('주문 목록 API | 1절', '주문 취소 API | 2절'), work: (c) => (++n === 1 ? untilAbort(c) : DONE()) });
  let yun = startApp(server, YUN, { approve: true, disk, ai });
  await yun.orch.sync();
  await until(() => yun.state().plans.length === 1, '제안');
  await yun.orch.resolvePlan(1, yun.state().plans[0].id, 'approve');
  await until(() => yun.state().running?.kind === 'work' && works(yun).length === 1, '첫 할 일 작업'); // 내 AI 가 실제로 일을 시작한 뒤 멈춤(참고 폴더 훑기 뒤)
  assert.equal(yun.orch.flowStop(1), true);
  await until(() => !yun.state().running, '멈춤');
  await settle(yun);
  assert.deepEqual([works(yun).length, yun.state().stopped, server.tasks.map((t) => t.status)], [1, true, ['todo', 'todo']], '다음 할 일로 넘어가지 않음');
  const line = progressLine({ room: server.room, tasks: server.tasks, members: server.members, meId: 5, flow: yun.state() });
  assert.deepEqual([line.text, line.cta], ['작업 공간의 작업을 멈췄어요', { kind: 'resume', label: '이어 하기' }]);
  // 앱을 다시 켜도 멈춘 채
  yun.quit();
  yun = startApp(server, YUN, { approve: true, disk, ai });
  await yun.orch.sync();
  await settle(yun);
  assert.deepEqual([works(yun).length, yun.state().stopped], [0, true]);
  // [이어 하기]: 멈춘 할 일부터 다시 해 모두 끝냄
  yun.orch.flowResume(1);
  await until(() => server.room.stage === 'fe', '이어 해서 끝내고 넘김');
  assert.equal(yun.state().stopped, false);
});

test('담당 넘기기: 내 AI가 일하는 중이어도 승인하면 작업을 멈춘 뒤 넘기고(결과는 만들지 않음), 같은 역할의 다음 사람이 이어 담당', async () => {
  const server = new FakeServer({ stages: STAGES(), guide: GUIDE, members: MEMBERS() });
  const yun = startApp(server, YUN, { approve: true, ai: script({ plan: () => PLAN('취소 API에 사유 반영 | 1절'), work: (c) => untilAbort(c) }) });
  const jung = startApp(server, JUNG, { approve: true, planTurnMs: 60e3, planBusyMs: 60e3, ai: script({ plan: () => PLAN('취소 API에 사유 반영 | 1절'), work: () => DONE() }) });
  await Promise.all([yun.orch.sync(), jung.orch.sync()]);
  await until(() => yun.state().plans.length === 1, '제안');
  await yun.orch.resolvePlan(1, yun.state().plans[0].id, 'approve');
  await until(() => yun.state().running?.kind === 'work', '작업 중');
  await yun.orch.flowClaim(1, 'release');
  assert.deepEqual([yun.state().running, yun.state().results.length, server.tasks[0].status, yun.state().stopped], [null, 0, 'dropped', false]);
  await until(() => jung.state().plans.length === 1, '다음 사람이 이어 담당');
  await jung.orch.resolvePlan(1, jung.state().plans[0].id, 'approve');
  await until(() => server.room.stage === 'fe', '다음 사람이 끝내고 넘김');
});

// ---------- 검토 뒤 고친 것

test('담당 판정: 승인 전의 분담 요청만 있으면 담당이 없음(다음 사람이 이어 담당). 분담 대상에서 예전 앱은 빼고, AI 제안 후보에서는 AI를 쓰지 않는 사람도 뺌', () => {
  const pending = T(4, 6, 'todo', { createdBy: 5 });
  assert.equal(stageClaims({ stage: BE, members: people(), tasks: [pending], stageSeq: 2 }).get('backend').claimer, null);
  assert.equal(stageClaims({ stage: BE, members: people(), tasks: [{ ...pending, createdBy: 6 }], stageSeq: 2 }).get('backend').claimer, 6, '승인하면 담당 후보');
  assert.equal(stageClaims({ stage: BE, members: people(), tasks: [{ ...pending, status: 'doing' }], stageSeq: 2 }).get('backend').claimer, 6);
  const snap = (members) => ({ room: { id: 1, kind: 'feature', flow: true, aiGuide: '기획', stage: 'be', stages: [BE, { id: 'done', label: '완료', roles: [] }], stageSeq: 2 }, members, tasks: [], passes: [] });
  const with6 = (extra) => people().map((m) => (m.userId === 6 ? { ...m, ...extra } : m));
  assert.deepEqual(splitMates(snap(with6({ flowApp: false })), 5), [], '예전 앱(접속해 있음)은 뺌');
  assert.deepEqual(splitMates(snap(with6({ flowApp: false, online: false })), 5).map((m) => m.userId), [6], '꺼져 있으면 알 수 없어 둠');
  assert.deepEqual([splitMates(snap(with6({ ai: 'none' })), 5).map((m) => m.userId), splitMates(snap(with6({ ai: 'none' })), 5, { forAi: true })], [[6], []]);
  assert.deepEqual(claimView(BE, { room: snap().room, members: with6({ flowApp: false }), tasks: [], meId: 5 }).mates, []);
  assert.doesNotMatch(planPrompt({ snap: snap(with6({ ai: 'none' })), meId: 5 }), /정백엔드/, 'AI를 쓰지 않는 사람은 AI의 분담 제안 후보에 싣지 않음');
  // 거두기: 내가 요청했고 아직 승인되지 않은 할 일만
  assert.deepEqual([canRecallTask(pending, 5), canRecallTask({ ...pending, createdBy: 6 }, 5), canRecallTask(pending, 6)], [true, false, false]);
  // 내 차례: 멈춘 방
  assert.match(turnStageRow({ type: 'stage', stageLabel: 'BE 작업', tasks: 1, openTasks: 1 }, { stopped: 1 }).sub, /작업 공간의 작업을 멈췄어요/);
});

test('"내 AI" 창의 [중지]도 이 방의 흐름 작업을 멈춤(다음 할 일로 넘어가지 않음). 멈춘 상태는 단계가 바뀌어도 유지', async () => {
  const server = new FakeServer({ stages: STAGES(), guide: GUIDE, members: MEMBERS() });
  const yun = startApp(server, YUN, { approve: true, ai: script({ plan: () => PLAN('주문 목록 API | 1절', '주문 취소 API | 2절'), work: (c) => untilAbort(c) }) });
  await yun.orch.sync();
  await until(() => yun.state().plans.length === 1, '제안');
  await yun.orch.resolvePlan(1, yun.state().plans[0].id, 'approve');
  await until(() => yun.state().running?.kind === 'work' && works(yun).length === 1, '작업 중'); // 실제로 일을 시작한 뒤
  assert.equal(yun.orch.cancel(1), true); // "내 AI" 창의 [중지](ai:stop)
  await until(() => !yun.state().running, '멈춤');
  await settle(yun);
  assert.deepEqual([works(yun).length, yun.state().stopped], [1, true]);
  server.enter('fe');
  await settle(yun);
  assert.equal(yun.state().stopped, true, '사람이 멈춘 것이라 단계가 바뀌어도 유지');
});

test('담당 넘기기: 내가 요청한 승인 전 분담 요청도 함께 거두고(받은 사람의 카드가 사라짐), 담당을 넘긴 사람에게는 돌려보낼 수 없음', async () => {
  const server = new FakeServer({ stages: STAGES(), guide: GUIDE, members: MEMBERS() });
  // 내 AI는 넘길 때까지 일을 끝내지 않습니다(끝낸 할 일이 생기면 담당을 넘길 수 없음). 넘기기가 일하는 AI를 멈춤.
  // 다음 단계로 넘길지 물으면 넘기지 않습니다(아래 서버 확인은 이 단계에 머문 채로 봄. 기다리는 시간이 지나도 단계가 바뀌지 않게).
  const yun = startApp(server, YUN, { approve: true, confirm: () => ({ ok: false, dismissed: false }), disk: fakeDisk({ room: { flowAuto: false } }), ai: script({ plan: () => PLAN('주문 목록 API | 1절', '주문 취소 API | 2절 @정백엔드'), work: (c) => untilAbort(c) }) });
  const jung = startApp(server, JUNG, { approve: true, planTurnMs: 60e3, planBusyMs: 60e3, ai: script({ plan: NO_PLAN, work: () => DONE() }) });
  await Promise.all([yun.orch.sync(), jung.orch.sync()]);
  await yun.orch.flowPlan(1);
  await until(() => yun.state().plans.length === 1, '제안');
  await yun.orch.resolvePlan(1, yun.state().plans[0].id, 'approve');
  await until(() => jung.state().assigned.length === 1, '분담 요청 카드');
  await until(() => yun.state().running?.kind === 'work' && works(yun).length === 1, '내 AI가 내 할 일을 하는 중');
  await yun.orch.flowClaim(1, 'release');
  assert.deepEqual([works(yun).length, yun.state().running ?? null], [1, null], '일하던 AI를 멈추고 넘김');
  assert.deepEqual(server.tasks.map((t) => [t.title, t.status]), [['주문 목록 API', 'dropped'], ['주문 취소 API', 'dropped']]);
  await until(() => jung.state().assigned.length === 0, '받은 사람의 카드가 사라짐');
  // 서버: 돌려받을 사람이 "할 일 없음"을 남겼으면 돌려보낼 수 없음
  const t = { id: 50, roomId: 1, stageId: 'be', ownerId: 6, ownerName: '정백엔드', createdBy: 5, title: '남은 일', note: '', status: 'todo', byAi: true, questionId: null, order: 50, doneAt: null, updatedAt: new Date().toISOString(), stageSeq: server.room.stageSeq };
  server.tasks.push(t);
  assert.throws(() => server.handle(JUNG, 'PATCH', '/api/rooms/1/tasks/50', { ownerId: 5 }), { code: 'creator_passed', message: '윤백엔드 님이 담당을 넘겨서 돌려보낼 수 없어요.' });
});

test('담당 넘기기: 방 상태를 읽은 직후 내 AI가 할 일을 끝내면 넘기지 않고, 남은 할 일과 분담 요청도 그대로 둠', async () => {
  const server = new FakeServer({ stages: STAGES(), guide: GUIDE, members: MEMBERS() });
  let finish = null;
  const yun = startApp(server, YUN, { approve: true, confirm: () => ({ ok: false, dismissed: false }), disk: fakeDisk({ room: { flowAuto: false } }), ai: script({ plan: () => PLAN('주문 목록 API | 1절', '주문 취소 API | 2절 @정백엔드'), work: () => new Promise((resolve) => { finish = () => resolve(DONE()); }) }) });
  const jung = startApp(server, JUNG, { approve: true, planTurnMs: 60e3, planBusyMs: 60e3, ai: script({ plan: NO_PLAN, work: () => DONE() }) });
  await Promise.all([yun.orch.sync(), jung.orch.sync()]);
  await yun.orch.flowPlan(1);
  await until(() => yun.state().plans.length === 1, '제안');
  await yun.orch.resolvePlan(1, yun.state().plans[0].id, 'approve');
  await until(() => jung.state().assigned.length === 1, '분담 요청 카드');
  await until(() => yun.state().running?.kind === 'work' && finish, '내 AI가 내 할 일을 하는 중');
  // 넘기기가 처음 읽은 방 상태에는 끝낸 할 일이 없고, 그 답이 돌아오기 전에 내 AI의 결과가 올라옴
  const api = yun.conn.api;
  let armed = true;
  let read = null;
  yun.conn.api = async (method, path, body) => {
    const first = armed;
    armed = false;
    if (first) read = `${method} ${path}`;
    const out = await api(method, path, body);
    if (first) {
      finish();
      await until(() => taskOf(server, '주문 목록 API').status === 'done', '내 AI가 끝냄');
    }
    return out;
  };
  const released = yun.orch.flowClaim(1, 'release');
  assert.equal(read, 'GET /api/rooms/1', '넘기기가 처음 읽는 방 상태');
  await assert.rejects(released, { code: 'has_done' });
  assert.deepEqual(server.tasks.map((t) => [t.title, t.status]), [['주문 목록 API', 'done'], ['주문 취소 API', 'todo']], '남은 할 일과 분담 요청을 거두지 않음');
  assert.deepEqual(server.passes, [], '"할 일 없음"을 남기지 않음');
  assert.equal(jung.state().assigned.length, 1, '받은 사람의 카드가 그대로');
});

test('거두기: 답하지 않은 분담 요청을 거두면 다시 승인 없이 내 할 일로 돌아와 내 AI가 함', async () => {
  const server = new FakeServer({ stages: STAGES(), guide: GUIDE, members: MEMBERS() });
  const yun = startApp(server, YUN, { approve: true, ai: script({ plan: () => PLAN('주문 목록 API | 1절', '주문 취소 API | 2절 @정백엔드'), work: () => DONE() }) });
  const jung = startApp(server, JUNG, { approve: true, ai: script({ plan: NO_PLAN, work: () => assert.fail('거둔 일') }) });
  await Promise.all([yun.orch.sync(), jung.orch.sync()]);
  await until(() => yun.state().plans.length === 1, '제안');
  await yun.orch.resolvePlan(1, yun.state().plans[0].id, 'approve');
  await until(() => jung.state().assigned.length === 1, '받은 사람은 답하지 않음');
  const cancel = taskOf(server, '주문 취소 API');
  await assert.rejects(jung.orch.flowClaim(1, 'recall', cancel.id), { code: 'no_task' });
  await yun.orch.flowClaim(1, 'recall', cancel.id);
  assert.deepEqual([cancel.ownerId, cancel.createdBy], [5, 5]);
  await until(() => server.room.stage === 'fe', '내 AI가 이어 하고 넘김');
  assert.equal(yun.flows.some((f) => (f.assigned || []).length > 0), false, '거둔 할 일은 다시 승인하지 않음');
});

test('AI가 판단하는 단계: 같은 역할을 담당하는 사람의 제안 프롬프트에 같은 역할 구성원 이름과 그 사람의 앞 단계 넘길 내용이 실림', async () => {
  const stages = [{ id: 'be', label: 'BE 작업', roles: ['백엔드'] }, { id: 'qa', label: '검증', roles: [] }, { id: 'done', label: '완료', roles: [] }];
  const server = new FakeServer({ stages, guide: GUIDE, members: MEMBERS() });
  server.tasks.push({ id: 90, roomId: 1, stageId: 'be', ownerId: 6, ownerName: '정백엔드', createdBy: 6, title: '주문 취소 API', note: '취소 API 를 만들었어요.', handoff: 'POST /orders/:id/cancel { reason } → 200', status: 'done', byAi: true, questionId: null, order: 1, doneAt: new Date().toISOString(), updatedAt: new Date().toISOString(), stageSeq: 1 });
  server.enter('qa');
  const yun = startApp(server, YUN, { approve: true, ai: script({ plan: () => PLAN('취소 API 검증 | 1절'), work: () => DONE() }) });
  await yun.orch.sync();
  await until(() => plans(yun).length === 1, '담당이 될 사람의 판단');
  const prompt = plans(yun)[0].prompt;
  assert.match(prompt, /이 단계에서 나는 같은 역할을 대표해 응답합니다[^\n]*\n<room_message_[0-9a-f]+>\n- 정백엔드\n/);
  assert.match(prompt, /POST \/orders\/:id\/cancel \{ reason \} → 200/);
  assert.match(prompt, /내 역할\(같은 역할 구성원 포함\)의 결과물에 필요한 일만/);
});

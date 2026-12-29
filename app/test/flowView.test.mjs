// 작업 흐름 화면의 판단(src/lib/flow.js): 진행 줄 문구, 단계·할 일 보기, 넘기기 확인 글, 내 차례·알림 문구, 담당 역할 고르기
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  addRole, advanceAsk, advanceInfo, approvalContext, arrivalText, assigneeLine, canApprovePlan, cleanTaskTitle, flowDoneNote, newArrivals,
  progressLine, replyTaskTitles, roleCells, stepRoles, stepperFit, stageState, stageTasks, statusMoves, taskCounts, toggleRole, turnNotifyText, turnStageRow,
} from '../src/lib/flow.js';
import { turnKey, turnLists } from '../src/lib/myTurn.js';
import { stageErrors } from '../src/lib/stages.js';
import { createBlockReason } from '../src/lib/createBlock.js';

test('비공개 답을 할 일로 가져올 때 목록 항목을 고를 수 있고 코드 예시는 후보에서 빠짐', () => {
  const reply = '확인할 일\n1. **예산 한도 확인**\n- [ ] 결재선 검증\n~~~js\n- 코드 예시\n~~~\n- 결재선 검증';
  assert.deepEqual(replyTaskTitles(reply), ['예산 한도 확인', '결재선 검증']);
  assert.deepEqual(replyTaskTitles('일정을 확정해 주세요.\n참고 사항'), ['일정을 확정해 주세요.']);
  assert.deepEqual(replyTaskTitles('~~~\n- 명령만 있는 예시\n~~~'), []);
});

const stages = [
  { id: 's1', label: '기획', roles: ['기획'] },
  { id: 's2', label: '디자인', roles: ['디자인'] },
  { id: 's3', label: '퍼블리싱', roles: ['퍼블리싱'] },
  { id: 's4', label: '완료', roles: [] },
];
const members = [
  { userId: 1, name: '김기획', role: '기획', ai: 'claude', aiStatus: 'online' },
  { userId: 2, name: '박디자인', role: '디자인', ai: 'claude', aiStatus: 'online' },
  { userId: 3, name: '한퍼블', role: '퍼블리싱', ai: 'none', aiStatus: 'offline' },
];
const room = (stage = 's2') => ({ kind: 'feature', stage, stages, flow: true, aiGuide: '주문 취소 기획', stageSeq: 0, stageAt: new Date().toISOString() }); // 방금 들어온 단계
const task = (id, stageId, status, extra = {}) => ({ id, stageId, status, title: `할 일 ${id}`, ownerId: 2, ownerName: '박디자인', ...extra });
const online = new Set([1, 2, 3]);
const line = (o = {}) => progressLine({ room: room(), tasks: [], members, meId: 1, online, ...o });

test('진행 줄: 기능 개발 방이 아니면 없음, 단계 번호와 이름이 붙음', () => {
  assert.equal(progressLine({ room: { kind: 'discussion' }, tasks: [], members, meId: 1 }), null);
  assert.equal(progressLine({ room: { kind: 'feature', dm: true, stage: 's1', stages }, tasks: [], members, meId: 1 }), null);
  const l = line();
  assert.equal(l.n, '②');
  assert.equal(l.label, '디자인');
});

test('진행 줄: 아직 할 일이 없어요 / 모두 마쳤어요 / 남았어요 / 할 일 수', () => {
  assert.equal(line().text, '박디자인님의 할 일 확인을 기다리는 중'); // AI는 켜져 있는데 아직 응답(할 일·할 일 없음)이 없음
  assert.equal(line({ meId: 2 }).text, '내 할 일 확인을 기다리는 중');
  assert.equal(line({ room: room('s3') }).text, '아직 할 일이 없어요'); // AI를 쓰지 않는 담당자는 기다리는 것으로 보이지 않음
  assert.equal(line().countText, '');
  const open = line({ tasks: [task(1, 's2', 'done'), task(2, 's2', 'todo'), task(3, 's2', 'dropped')] });
  assert.equal(open.text, '할 일 1개가 남았어요');
  assert.equal(open.countText, '할 일 1/2'); // 안 함은 세지 않음
  assert.equal(line({ tasks: [task(1, 's2', 'done')] }).text, '박디자인 님에게 넘길지 묻고 있어요'); // 나는 이 단계 담당이 아니라 넘길 수 없음(단추 없음)
  assert.equal(line({ tasks: [task(1, 's2', 'done')] }).cta, null);
  assert.equal(line({ tasks: [task(1, 's2', 'done')], meId: 2 }).text, '이 단계에 등록된 할 일을 모두 마쳤어요. 다음 단계로 넘길 수 있어요');
  assert.equal(line({ tasks: [task(1, 's1', 'todo')] }).countText, ''); // 다른 단계의 할 일은 세지 않음
});

test('진행 줄: 담당자의 AI 흐름 상태(정리 중 · 제안 확인 · 작업 중 · 결과 확인)', () => {
  const withFlow = (flow, flowTaskId = null, meId = 1, tasks = []) => line({ members: members.map((m) => (m.userId === 2 ? { ...m, flow, flowTaskId } : m)), meId, tasks });
  assert.equal(withFlow('planning').text, '박디자인님의 작업 공간에서 할 일을 정리하는 중');
  assert.equal(withFlow('plan_review').text, '박디자인님의 에이전트가 낸 제안 확인을 기다리는 중');
  assert.equal(withFlow('working', 7, 1, [task(7, 's2', 'doing', { title: '시안 정리' })]).text, '박디자인님의 작업 공간에서 「시안 정리」 작업 중');
  assert.equal(withFlow('working', 7, 2, [task(7, 's2', 'doing', { title: '시안 정리' })]).text, '내 작업 공간에서 「시안 정리」 작업 중');
  assert.equal(withFlow('result_review').text, '박디자인님의 작업 공간에서 끝낸 결과 확인을 기다리는 중');
  assert.equal(withFlow('working', 7, 1, [task(7, 's2', 'doing', { title: '시안 정리' })]).tone, 'busy');
  assert.equal(withFlow('plan_review').tone, 'wait');
});

test('진행 줄: 답을 기다리는 중, 앱이 꺼져 있어요, 담당자가 없어요, 모두 끝났어요', () => {
  assert.equal(line({ tasks: [task(1, 's2', 'waiting', { title: '색상 확인' })] }).text, '「색상 확인」 답을 기다리는 중');
  assert.equal(line({ tasks: [task(1, 's2', 'waiting'), task(2, 's2', 'waiting')] }).text, '할 일 2개가 답을 기다리는 중');
  const off = line({ online: new Set([1, 3]) });
  assert.equal(off.text, '박디자인님의 앱이 꺼져 있어요');
  assert.equal(off.tone, 'warn');
  // 앱이 꺼져 있어도 할 일이 모두 끝났으면 "넘길 차례"가 먼저
  assert.equal(line({ online: new Set([1, 3]), tasks: [task(1, 's2', 'done')] }).text, '이 단계에 등록된 할 일을 모두 마쳤어요. 다음 단계로 넘길 수 있어요'); // 물을 사람의 앱이 꺼져 있으면 접속해 있는 구성원 누구나 넘길 수 있음
  // AI 를 쓰지 않는 담당자는 앱이 꺼져 있어도 손으로 일하므로 꺼짐으로 보지 않음
  assert.equal(line({ room: room('s3'), online: new Set([1, 2]) }).text, '아직 할 일이 없어요');
  assert.equal(line({ members: members.filter((m) => m.userId !== 2) }).text, '내 할 일 확인을 기다리는 중'); // 디자인 역할의 구성원이 없으면 구성원 모두가 응답할 사람
  assert.equal(line({ room: room('s4') }).text, '마지막 단계에 등록된 할 일이 없어요');
  assert.equal(line({ room: room('s4'), tasks: [task(1, 's4', 'todo')] }).text, '할 일 1개가 남았어요'); // 마지막 단계에 남은 일이 있으면 계속
});

test('진행 줄: 내가 확인할 것 수(제안 + 결과)와 읽어 주는 글', () => {
  const l = line({ flow: { plans: [{ id: 'a' }], results: [{ id: 'b' }, { id: 'c' }] }, tasks: [task(1, 's2', 'todo')] });
  assert.equal(l.checks, 3);
  assert.match(l.aria, /확인할 것 3/);
  assert.match(l.aria, /② 디자인/);
  assert.equal(line().checks, 0);
});

test('단계 상태와 할 일 수', () => {
  assert.deepEqual(stages.map((s) => stageState(stages, 's2', s.id)), ['done', 'now', 'next', 'next']);
  const list = stageTasks([task(1, 's2', 'todo'), task(2, 's2', 'dropped'), task(3, 's1', 'done')], 's2');
  assert.deepEqual(list.map((t) => t.id), [1]);
  assert.deepEqual(taskCounts([task(1, 's2', 'todo'), task(2, 's2', 'doing'), task(3, 's2', 'done'), task(4, 's2', 'waiting')]), { total: 4, done: 1, open: 3 });
});

test('담당자 한 줄: AI 상태, 앱 꺼짐, AI 안 씀', () => {
  const info = (extra) => ({ name: '박', usesAi: true, off: false, notReady: '', flow: '', flowTaskId: null, ...extra });
  assert.equal(assigneeLine(info({ flow: 'planning' }), []), '작업 공간에서 할 일을 정리하고 있어요.');
  assert.equal(assigneeLine(info({ flow: 'working', flowTaskId: 3 }), [task(3, 's2', 'doing', { title: '시안' })]), '작업 공간에서 「시안」 작업 중이에요.');
  assert.equal(assigneeLine(info({ off: true }), []), '앱이 꺼져 있어요.');
  // 말씨 기준(docs/glossary.md): '쓰다' → '사용'
  assert.equal(assigneeLine(info({ usesAi: false }), []), '할 일을 직접 관리해요.');
  assert.equal(assigneeLine(info({ notReady: '폴더를 골라 주세요.' }), []), '폴더를 골라 주세요.');
  assert.equal(assigneeLine(info(), []), '에이전트가 대기 중이에요.');
});

test('단계 넘기기: 끝나지 않은 할 일이 있으면 몇 개인지 알리고, 늘 단계 이름으로 묻고, 마지막 단계는 없음', () => {
  const info = advanceInfo({ room: room(), tasks: [task(1, 's2', 'done'), task(2, 's2', 'doing'), task(3, 's2', 'dropped')] });
  assert.equal(info.open, 1);
  assert.equal(info.done, 1);
  assert.equal(info.next.label, '퍼블리싱');
  assert.equal(info.last, false);
  assert.equal(advanceInfo({ room: room('s4'), tasks: [] }).last, true);
  assert.equal(advanceAsk({ open: 2, fromLabel: '디자인', toLabel: '퍼블리싱' }), '‘퍼블리싱’ 단계로 넘길까요?\n끝나지 않은 할 일이 2개 있어요.');
  assert.equal(advanceAsk({ open: 0, fromLabel: '디자인', toLabel: '퍼블리싱' }), '‘퍼블리싱’ 단계로 넘길까요?');
  assert.equal(advanceAsk({ open: 0, fromLabel: '기획', toLabel: 'BE 작업' }), '‘BE 작업’ 단계로 넘길까요?');
  assert.equal(advanceAsk({ open: 0, fromLabel: '검증', toLabel: '완료' }), '‘완료’ 단계로 넘길까요?');
  assert.equal(advanceAsk({ open: 0, fromLabel: '검증', toLabel: '출시 준비물' }), '‘출시 준비물’ 단계로 넘길까요?');
});

test('내 할 일의 상태 바꾸기: 진행 중으로·완료·안 함·되돌리기(작업 공간의 [시작]과 이름이 겹치지 않음)', () => {
  const to = (status) => statusMoves({ status }).map((m) => `${m.label}:${m.to}`);
  assert.deepEqual(to('todo'), ['진행 중으로 표시:doing', '완료:done', '안 함으로 표시:dropped']);
  assert.deepEqual(to('doing'), ['완료:done', '되돌리기:todo', '안 함으로 표시:dropped']);
  assert.deepEqual(to('waiting'), ['완료:done', '되돌리기:todo', '안 함으로 표시:dropped']);
  assert.deepEqual(to('done'), ['되돌리기:todo']);
  assert.deepEqual(to('dropped'), ['되돌리기:todo']);
  assert.deepEqual(statusMoves(null), []);
});

test('제안 승인: 올릴 것이 하나는 있어야 하고 할 일 제목은 비울 수 없음, 제목은 한 줄 200자로 다듬음', () => {
  assert.equal(canApprovePlan([], []), false);
  assert.equal(canApprovePlan([{ title: '  ' }], []), false);
  assert.equal(canApprovePlan([{ title: '시안 정리' }], []), true);
  assert.equal(canApprovePlan([], [{ to: 2, text: '색상은?' }]), true);
  assert.equal(cleanTaskTitle('  시안\n  정리​ '), '시안 정리');
  assert.equal([...cleanTaskTitle('가'.repeat(300))].length, 200);
});

test('내 차례: 단계 줄·확인 줄이 질문·판정 뒤에 모이고 수에 셈', () => {
  const turn = {
    decisions: [{ type: 'decision', messageId: 5, createdAt: '2026-11-01T00:00:00Z' }], questions: [],
    waiting: [{ type: 'waiting', messageId: 6, createdAt: '2026-11-01T00:00:00Z' }],
    stages: [{ type: 'stage', roomId: 10, roomTitle: '주문 취소', stageId: 's2', stageLabel: '디자인', tasks: 0, openTasks: 0, myOpenTasks: 0, updatedAt: '2026-11-02T00:00:00Z' }],
  };
  const rooms = [{ id: 10, title: '주문 취소', joined: true }, { id: 11, title: '결제 개선', joined: true, spaceId: 3, updatedAt: '2026-11-03T00:00:00Z' }, { id: 12, title: '보관', joined: true, archived: true }];
  const checks = { 10: { plans: 1, results: 0 }, 11: { plans: 0, results: 2 }, 12: { plans: 1, results: 0 } };
  const { mine, waiting, count } = turnLists(turn, checks, rooms);
  assert.deepEqual(mine.map(turnKey), ['decision5', 'stage:10:s2', 'flow:11:']);
  assert.deepEqual(mine[1].checks, { plans: 1, results: 0 });
  assert.equal(count, 3); // 보관된 방의 확인은 넣지 않음
  assert.equal(waiting.length, 1);
  assert.deepEqual(turnLists(turn).mine.map(turnKey), ['decision5', 'stage:10:s2']); // 확인할 것을 모르면 단계 줄만
});

test('내 차례 줄 문구와 알림 문구', () => {
  assert.deepEqual(turnStageRow({ type: 'stage', stageLabel: '디자인', tasks: 0, openTasks: 0 }, { plans: 1, results: 0 }), { title: '‘디자인’ 단계 · 내 차례예요', sub: '확인할 제안 1개 · 아직 할 일이 없어요' });
  assert.deepEqual(turnStageRow({ type: 'stage', stageLabel: '디자인', tasks: 4, openTasks: 3 }, null), { title: '‘디자인’ 단계 · 내 차례예요', sub: '끝나지 않은 할 일 3개' });
  assert.deepEqual(turnStageRow({ type: 'flow' }, { plans: 0, results: 2 }), { title: '내 에이전트가 확인을 기다려요', sub: '확인할 결과 2개' });
  assert.equal(turnNotifyText({ roomTitle: '주문 취소 개선', stageLabel: '디자인' }), '‘주문 취소 개선’ 채널이 디자인 단계가 됐어요. 내 차례예요.');
});

test('새로 도착한 확인할 것: 앞서 알던 것·오래된 것은 알리지 않음', () => {
  const now = Date.parse('2026-11-14T12:00:00Z');
  const fresh = (s) => new Date(now - s * 1000).toISOString();
  const flow = { plans: [{ id: 'p1', type: 'plan', at: fresh(5) }], results: [{ id: 'r1', type: 'result', outcome: 'done', at: fresh(500) }, { id: 'r2', type: 'result', outcome: 'blocked', at: fresh(10) }] };
  assert.deepEqual(newArrivals(undefined, flow, now).map((e) => e.id), ['p1', 'r2']); // r1 은 오래됨
  assert.deepEqual(newArrivals(new Set(['p1']), flow, now).map((e) => e.id), ['r2']);
  assert.equal(arrivalText([flow.plans[0]], '주문 취소'), '내 에이전트가 ‘주문 취소’ 채널의 할 일을 제안했어요.');
  assert.equal(arrivalText([{ type: 'result', outcome: 'done' }], '주문 취소'), '‘주문 취소’ 채널의 할 일을 끝냈어요.');
  assert.equal(arrivalText([{ type: 'result', outcome: 'blocked' }], '주문 취소'), '내 에이전트가 ‘주문 취소’ 채널의 할 일에서 막혔어요.');
  assert.equal(arrivalText(flow.plans.concat(flow.results), '주문 취소'), '‘주문 취소’ 채널에서 확인할 것이 3건 있어요.');
  assert.equal(arrivalText([], '주문 취소'), '');
});

test('권한 승인 창: 할 일 제안 조사는 "○○의 질문"이 아니라 기획을 읽는 중이라고 안내', () => {
  const mine = approvalContext({ context: { kind: 'chat' } });
  assert.equal(mine.asked, false);
  assert.equal(mine.sub, '내 요청을 처리하는 중이에요.');
  const plan = approvalContext({ context: { kind: 'question', asker: '이 채널의 기획(할 일 제안)' } });
  assert.equal(plan.asked, true);
  assert.equal(plan.sub, '작업 공간에서 기획을 읽고 할 일을 제안하는 중이에요.');
  assert.doesNotMatch(plan.sub + plan.warn, /질문을 조사|님이/);
  assert.equal(plan.note, '이 Mac의 주인만 승인할 수 있어요.');
  const asked = approvalContext({ context: { kind: 'question', asker: '윤백엔드' } });
  assert.equal(asked.sub, '윤백엔드 님이 보낸 질문을 조사하는 중이에요.');
  assert.match(asked.warn, /받은 질문/);
  // 내 채널의 기준 문서 조사: 내 일이라 "받은 질문" 경고 없이 무엇을 하는 중인지만
  const brief = approvalContext({ context: { kind: 'brief', asker: '이 채널의 기준 문서(현황 조사)' } });
  assert.deepEqual([brief.asked, brief.warn], [false, '']);
  assert.match(brief.sub, /봇 지침과 링크를 읽고/);
  assert.doesNotMatch(brief.sub, /질문|님이/);
});

test('단계 담당 역할 고르기: 켜고 끄기, 직접 입력, 5개까지, 겹치면 그대로', () => {
  assert.deepEqual(toggleRole([], '백엔드'), ['백엔드']);
  assert.deepEqual(toggleRole(['백엔드', '프론트'], ' 백엔드 '), ['프론트']);
  const five = ['기획', '디자인', '퍼블리싱', '프론트', '백엔드'];
  assert.equal(toggleRole(five, 'QA'), five);
  assert.deepEqual(toggleRole(five, '기획'), ['디자인', '퍼블리싱', '프론트', '백엔드']);
  assert.deepEqual(addRole(['백엔드'], '  데이터   엔지니어 '), ['백엔드', '데이터 엔지니어']);
  assert.deepEqual(addRole(['QA'], 'qa'), ['QA']);
  assert.deepEqual(addRole(['QA'], '   '), ['QA']);
  assert.equal(addRole(five, '보안'), five);
});

test('방 본문: 내 AI가 끝낸 할 일의 글은 제목과 요약으로 나눔', () => {
  assert.deepEqual(flowDoneNote('「시안 정리」 할 일을 끝냈어요.\n\n메인 시안을 정리했어요.\n경로는 design/main.fig 예요.'), { title: '시안 정리', summary: '메인 시안을 정리했어요.\n경로는 design/main.fig 예요.' });
  assert.deepEqual(flowDoneNote('「시안 정리」 할 일을 끝냈어요.'), { title: '시안 정리', summary: '' });
  assert.equal(flowDoneNote('시안 정리 할 일을 끝냈어요.'), null);
  assert.equal(flowDoneNote('「시안」 할 일을 끝냈어요. 그리고 더 있어요'), null);
  assert.equal(flowDoneNote(undefined), null);
});

test('응답할 사람: 담당자들, 담당자가 없는 단계는 구성원 모두. 누가 보고 있는지·할 일 없음인지·누구 응답을 기다리는지', async () => {
  const { judgeInfos, judgeLine, judgeWaiting, stageKind, rolesText, rolesHint, canAdvanceNow } = await import('../src/lib/flow.js');
  const free = [{ id: 'f1', label: '기획 검토', roles: [] }, { id: 'f2', label: '기획 확정', roles: [] }, { id: 'f3', label: '완료', roles: [] }];
  const who = [
    { userId: 1, name: '김기획', role: '기획', ai: 'claude', aiStatus: 'online' },
    { userId: 2, name: '박디자인', role: '디자인', ai: 'claude', aiStatus: 'online', flow: 'planning' },
    { userId: 3, name: '한퍼블', role: '퍼블리싱', ai: 'none', aiStatus: 'offline' },
    { userId: 4, name: '윤백엔드', role: '백엔드', ai: 'codex', aiStatus: 'offline' },
    { userId: 5, name: '이프론트', role: '프론트', ai: 'claude', aiStatus: 'online' },
    { userId: 6, name: '중지됨', role: 'QA', ai: 'claude', aiStatus: 'online', disabled: true },
  ];
  const at0 = new Date(Date.now() - 60e3).toISOString();
  const rm = (stage, over = {}) => ({ kind: 'feature', stage, stages: free, flow: true, aiGuide: '기획', stageSeq: 2, stageAt: at0, ...over });
  const passes = [{ stageId: 'f1', stageSeq: 2, userId: 5, byAi: true, note: '검토할 화면이 없음' }, { stageId: 'f2', stageSeq: 2, userId: 1, byAi: false, note: '' }, { stageId: 'f1', stageSeq: 1, userId: 4, byAi: true, note: '예전 방문의 표시' }];
  const tasks = [task(1, 'f1', 'todo', { ownerId: 1, stageSeq: 2 }), task(2, 'f1', 'dropped', { ownerId: 4, stageSeq: 2 }), task(3, 'f1', 'done', { ownerId: 2, stageSeq: 1 })];
  const infos = judgeInfos(free[0], { room: rm('f1'), members: who, tasks, passes, meId: 1, online: new Set([1, 2, 3, 5]) });
  // 지금 단계는 이번 방문의 할 일·표시만 봄(박디자인의 예전 완료 할 일, 윤백엔드의 예전 표시는 세지 않음)
  assert.deepEqual(infos.map((p) => [p.name, p.state]), [['김기획', 'tasks'], ['박디자인', 'judging'], ['한퍼블', 'manual'], ['윤백엔드', 'off'], ['이프론트', 'pass']]);
  // 말씨 기준(docs/glossary.md): '쓰다' → '사용'
  assert.deepEqual(infos.map((p) => judgeLine(p, tasks)), ['할 일 1개가 남았어요.', '작업 공간에서 할 일이 있는지 보고 있어요.', '할 일을 직접 관리해요.', '앱이 꺼져 있어요.', '이 단계에서 할 일 없음(에이전트 판단)']);
  assert.deepEqual(judgeWaiting(infos).map((p) => p.name), ['박디자인']);
  const f2 = judgeInfos(free[1], { room: rm('f2'), members: who, tasks, passes, meId: 2 });
  assert.deepEqual([judgeLine(f2[0], tasks), judgeLine(f2[4], tasks)], ['이 단계에서 할 일 없음(직접 표시)', '아직 할 일을 등록하지 않았어요.']); // 손으로 한 표시 / AI는 켜져 있는데 응답 없음
  assert.deepEqual([stageKind(rm('f1'), free[0], who), stageKind(rm('f1'), free[2], who), stageKind(room(), stages[1], members), stageKind(room(), stages[1], members.filter((m) => m.userId !== 2))], ['judged', 'closing', 'assigned', 'judged']);
  assert.deepEqual(judgeInfos(stages[1], { room: room(), members, tasks: [], passes: [], meId: 1 }).map((p) => p.name), ['박디자인']); // 담당 단계는 담당자만
  assert.deepEqual(judgeInfos(free[2], { room: rm('f3'), members: who, tasks: [], passes: [], meId: 1 }), []); // 흐름을 닫는 단계는 응답할 사람이 없음
  // 진행 줄: 실제로 도는 상태(구성원의 흐름 상태)일 때만 "…보는 중"
  const at = (stage, o = {}) => progressLine({ room: rm(stage), tasks: [], passes: [], members: who, meId: 1, online: new Set([1, 2, 3, 5]), ...o });
  assert.deepEqual([at('f1').text, at('f1').tone], ['박디자인님의 작업 공간에서 할 일이 있는지 보는 중', 'busy']);
  const quiet = who.map((m) => ({ ...m, flow: '' }));
  assert.deepEqual([at('f1', { members: quiet }).text, at('f1', { members: quiet }).tone], ['3명의 할 일 확인을 기다리는 중', 'wait']);
  assert.equal(at('f1', { tasks, passes }).text, '박디자인님의 작업 공간에서 할 일이 있는지 보는 중');
  assert.equal(at('f1', { tasks, passes, members: quiet }).text, '할 일 1개가 남았어요');
  const done = [task(1, 'f1', 'done', { ownerId: 1, stageSeq: 2 })];
  assert.equal(at('f1', { tasks: done, passes, members: quiet }).text, '박디자인님의 할 일 확인을 기다리는 중');
  assert.equal(at('f1', { tasks: done, passes: [...passes, { stageId: 'f1', stageSeq: 2, userId: 2 }], members: quiet }).text, '이 단계에 등록된 할 일을 모두 마쳤어요. 다음 단계로 넘길 수 있어요');
  const allPass = [1, 2, 5].map((userId) => ({ stageId: 'f2', stageSeq: 2, userId }));
  assert.equal(at('f2', { passes: allPass, members: quiet }).text, '이 단계에 등록된 할 일이 없어요. 확인하고 넘길 수 있어요');
  assert.equal(at('f3').text, '마지막 단계에 등록된 할 일이 없어요');
  // 넘길 차례(단추를 도드라지게): 방 서버·메인 프로세스와 같은 규칙
  assert.equal(canAdvanceNow({ room: rm('f2'), members: quiet, tasks: [], passes: allPass, meId: 1 }), true);
  assert.equal(canAdvanceNow({ room: rm('f2'), members: quiet, tasks: [], passes: allPass.slice(0, 2), meId: 1 }), false); // 이프론트를 기다림(1분밖에 안 지남)
  assert.equal(canAdvanceNow({ room: rm('f2', { stageAt: new Date(Date.now() - 6 * 60e3).toISOString() }), members: quiet, tasks: [], passes: allPass.slice(0, 2), meId: 1 }), true); // 5분이 지나면 기다리지 않음
  assert.equal(canAdvanceNow({ room: rm('f2', { flow: false }), members: quiet, tasks: [], passes: allPass, meId: 1 }), false);
  // 문구
  assert.deepEqual([rolesText({ label: '기술 검토' }), rolesText({ label: '완료' }, true), rolesText({ label: '완료' }, false), rolesText({ label: '디자인', roles: ['디자인', '퍼블리싱'] })], ['에이전트가 판단', '정하지 않음', '에이전트가 판단', '디자인, 퍼블리싱']);
  assert.equal(rolesHint({ label: '디자인' }), '정하지 않으면 각자의 에이전트가 판단해요.');
  assert.equal(rolesHint({ label: '완료' }, true), '', '흐름을 닫는 마지막 단계는 설명이 없음');
  assert.deepEqual(turnStageRow({ type: 'stage', stageLabel: '기획 확정', judged: true, tasks: 0, openTasks: 0, myOpenTasks: 0 }), { title: '‘기획 확정’ 단계 · 내 차례예요', sub: '할 일이 있는지 정할 차례예요' });
  assert.equal(turnStageRow({ type: 'stage', stageLabel: '기획 검토', judged: true, tasks: 3, openTasks: 2, myOpenTasks: 1 }).sub, '끝나지 않은 할 일 1개');
  assert.deepEqual(turnStageRow({ type: 'advance', stageLabel: '기획 확정', nextLabel: '디자인 작업' }), { title: '‘기획 확정’ 단계 · 넘길 차례예요', sub: '‘디자인 작업’ 단계로 넘길 수 있어요' });
  const lists = turnLists({ stages: [{ type: 'stage', roomId: 1, stageId: 'a', updatedAt: '2026-11-14T00:00:00Z' }], advances: [{ type: 'advance', roomId: 2, stageId: 'b', updatedAt: '2026-11-14T00:01:00Z' }] });
  assert.deepEqual([lists.mine.map((x) => x.type), lists.count, turnKey(lists.mine[1])], [['stage', 'advance'], 2, 'advance:2:b']);
});

test('진행 줄의 바로 가기: 작업 흐름이 꺼진 방, 기획이 없는 방, 내 AI가 준비되지 않은 방', () => {
  const off = line({ room: { ...room(), flow: false } });
  // [내 작업 공간 보기] 단추는 없음(옆 칸의 작업 공간 탭과 같은 입구): 단추가 없으면 진행 줄은 머리의 진행 칩으로 접혀요
  assert.deepEqual([off.text, off.tone, off.cta], ['내 작업 공간에서 자료를 검토하고 일을 시작할 수 있어요.', 'idle', null]);
  assert.equal(line({ room: { ...room(), flow: false }, tasks: [task(1, 's2', 'todo')] }).text, '할 일 1개가 남았어요');
  // 새 채널은 작업 흐름을 끈 채로 만들어짐: 아무 일도 없는 첫 단계면 [시작](AI·모델·승인 방식·폴더를 고르는 시작 창을 엶)
  const fresh = line({ room: { ...room('s1'), flow: false } });
  assert.deepEqual([fresh.text, fresh.tone, fresh.cta], ['내 작업 공간에서 자료를 검토하고 일을 시작할 수 있어요.', 'idle', null]);
  assert.equal(line({ room: { ...room('s1'), flow: false }, tasks: [task(1, 's1', 'todo')] }).cta, null);
  // 꺼진 방에서는 누가 "판단하는 중"·"기다리는 중"으로 보이지 않음
  assert.ok(!/기다리는 중|보는 중/.test(off.text));
  const noGuide = line({ room: { ...room(), aiGuide: '  ' } });
  assert.deepEqual([noGuide.text, noGuide.cta], ['봇 지침을 올리면 시작해요', { kind: 'guide', label: '올리기' }]);
  // 내 차례인데 내 AI가 준비되지 않음: 이유 한 줄과 바로 가는 단추
  const notReady = line({ meId: 2, flow: { ready: false, notReady: '참고할 폴더를 아직 고르지 않아서', plans: [], results: [] } });
  assert.deepEqual([notReady.text, notReady.tone, notReady.cta], ['참고할 폴더를 아직 고르지 않아서 작업 공간을 사용할 수 없어요', 'warn', { kind: 'setup', label: '작업 공간 보기' }]);
  assert.equal(line({ meId: 2, flow: { ready: true, plans: [], results: [] } }).cta, null);
  assert.equal(line({ meId: 1, flow: { ready: false, notReady: '참고할 폴더를 아직 고르지 않아서' } }).cta, null); // 내 차례가 아니면 내 AI 사정을 보이지 않음
});

test('넘기기 물음의 모습: 한 사람에게만 묻고, 나머지에게는 누구에게 묻는지와 [넘기기]. 응답 없는 단계는 기다린 뒤 구성원 모두에게 열림', async () => {
  const { advanceView, judgeInfos, judgeLine, judgeWaiting, rolesHint, turnEvent } = await import('../src/lib/flow.js');
  const t0 = Date.now();
  const who = [
    { userId: 1, name: '김기획', role: '기획', ai: 'claude', aiStatus: 'online', online: true, flowApp: true },
    { userId: 2, name: '박디자인', role: '디자인', ai: 'claude', aiStatus: 'online', online: true, flowApp: true },
    { userId: 3, name: '한퍼블', role: '디자인', ai: 'claude', aiStatus: 'online', online: true, flowApp: false }, // 예전 앱
  ];
  const rm = { ...room(), stageSeq: 1, stageAt: new Date(t0 - 60e3).toISOString() };
  const done = (id, ownerId, sec) => task(id, 's2', 'done', { ownerId, stageSeq: 1, doneAt: new Date(t0 - sec * 1e3).toISOString() });
  const args = (o = {}) => ({ room: rm, members: who, tasks: [done(1, 2, 30), done(2, 3, 10)], passes: [], meId: 2, now: t0, ...o });
  // 예전 앱을 쓰는 사람: 보는 사람이 할 일이 없는 속사정이라 줄에 따로 말하지 않고(D-24), 기다리는 사람으로 세지 않음
  const infos = judgeInfos(stages[1], { room: rm, members: who, tasks: [], passes: [], meId: 1 });
  assert.deepEqual(infos.map((p) => [p.name, p.state, judgeLine(p, [])]), [['박디자인', 'wait', '아직 할 일을 등록하지 않았어요.'], ['한퍼블', 'old', '아직 할 일을 등록하지 않았어요.']]);
  // 마지막으로 끝낸 한퍼블은 예전 앱이라 건너뛰고 박디자인에게 물음
  assert.deepEqual([advanceView(args()).asker, advanceView(args()).mine], [2, true]);
  const mine = progressLine({ ...args(), online });
  assert.deepEqual([mine.text, mine.cta], ['이 단계에 등록된 할 일을 모두 마쳤어요. 다음 단계로 넘길 수 있어요', { kind: 'advance', label: '넘기기' }]);
  // 다른 담당자에게는 누구에게 묻는지와 [넘기기](직접 넘길 수 있음). 담당자가 아닌 사람에게는 단추가 없음
  const other = progressLine({ ...args({ meId: 3 }), online });
  assert.deepEqual([other.text, other.tone, other.cta], ['박디자인 님에게 넘길지 묻고 있어요', 'wait', { kind: 'advance', label: '넘기기' }]);
  assert.equal(progressLine({ ...args({ meId: 1 }), online }).cta, null);
  // 접속해 있는 담당자가 30분 동안 응답하지 않으면 구성원 누구나 넘길 수 있음(담당자의 앱이 꺼져 있으면 5분)
  const ago = (min) => ({ ...rm, stageAt: new Date(t0 - min * 60e3).toISOString() });
  const open = progressLine({ ...args({ room: ago(31), tasks: [], meId: 1 }), online });
  assert.deepEqual([open.text, open.tone, open.cta, advanceView(args({ room: ago(31), tasks: [], meId: 1 })).open], ['이번 단계에 담당자의 할 일이 등록되지 않았어요. 넘길 수 있어요', 'idle', { kind: 'advance', label: '넘기기' }, true]);
  assert.equal(progressLine({ ...args({ tasks: [], meId: 1 }), online }).cta, null); // 그 전에는 담당자만
  // 수락한 담당자가 있는 단계는 "담당자의 할 일이 등록되지 않았어요" 대신 누가 맡고 있는지를 말해요(넘기기 단추는 그대로). 나가거나 멈춘 담당자는 옛 글.
  const led = (ownerId, o = {}) => { const room = ago(31); return progressLine({ ...args({ room: { ...room, stages: room.stages.map((s) => (s.id === room.stage ? { ...s, assignment: { revision: 2, ownerId, nextId: null } } : s)) }, tasks: [], meId: 1, ...o }), online }); };
  assert.deepEqual([led(2).text, led(2).tone, led(2).cta], ['박디자인 님이 이 단계를 맡고 있어요. 등록된 할 일은 아직 없어요', 'idle', { kind: 'advance', label: '넘기기' }]);
  assert.equal(led(1).text, '내가 이 단계를 맡고 있어요. 등록된 할 일은 아직 없어요');
  assert.equal(led(99).text, open.text);
  // 담당자 지정(지목) 대기 중: 기다리는 시간이 지나 누구나 넘길 수 있으면 [담당자 확인] 옆에 [넘기기](보조 단추)도 있어요(제안 7, 단계 카드와 같은 규칙).
  const nominee = (min, o = {}) => { const room = ago(min); return progressLine({ ...args({ room: { ...room, stages: room.stages.map((s) => (s.id === room.stage ? { ...s, assignment: { revision: 3, ownerId: null, nextId: 3, byId: 1 } } : s)) }, tasks: [], meId: 1, ...o }), online }); };
  assert.deepEqual([nominee(31).text, nominee(31).cta, nominee(31).cta2], ['한퍼블님의 수락을 기다리고 있어요.', { kind: 'assignment', label: '담당자 확인' }, { kind: 'advance', label: '넘기기' }]);
  assert.equal(nominee(6).cta2, undefined); // 아직 열리지 않았으면 [담당자 확인]만
  assert.equal(nominee(6).cta.kind, 'assignment');
  // 멈춤·막힌 할 일 같은 더 급한 상태는 지목 대기 줄에 가려지지 않아요.
  assert.deepEqual([nominee(31, { flow: { stopped: true } }).text, nominee(31, { flow: { stopped: true } }).cta.kind], ['작업 공간의 작업을 멈췄어요', 'resume']);
  const busy = who.map((m) => (m.userId === 2 ? { ...m, flow: 'working' } : m));
  assert.match(nominee(31, { members: busy }).text, /^박디자인/);
  assert.equal(progressLine({ ...args({ room: ago(6), tasks: [], meId: 1 }), online }).cta, null);
  const gone = who.map((m) => (m.userId === 2 ? { ...m, online: false, aiStatus: 'offline' } : m));
  assert.deepEqual(progressLine({ ...args({ room: ago(6), tasks: [], meId: 1, members: gone }), online: new Set([1, 3]) }).cta, { kind: 'advance', label: '넘기기' });
  // 담당자가 제안을 확인하지 않은 채(plan_review)로는 몇 시간이 지나도 다른 구성원에게 열리지 않음
  const reviewing = who.map((m) => (m.userId === 2 ? { ...m, flow: 'plan_review' } : m));
  const held = progressLine({ ...args({ room: ago(600), tasks: [], meId: 1, members: reviewing }), online });
  assert.deepEqual([held.text, held.cta, advanceView(args({ room: ago(600), tasks: [], meId: 1, members: reviewing })).open], ['박디자인님의 에이전트가 낸 제안 확인을 기다리는 중', null, false]);
  // 물음이 한 바퀴를 다 돌면(물을 사람이 모두 답하지 않음) 누구에게 묻는다고 하지 않고, 넘길 수 있는 사람에게 [넘기기]만 남김
  const over = { ...args({ now: t0 + 10 * 60e3 }), online };
  assert.deepEqual([advanceView(over).over, advanceView(over).asker, progressLine(over).text, progressLine(over).cta], [true, null, '이 단계에 등록된 할 일을 모두 마쳤어요. 다음 단계로 넘길 수 있어요', { kind: 'advance', label: '넘기기' }]);
  assert.deepEqual([progressLine({ ...over, meId: 1 }).text, progressLine({ ...over, meId: 1 }).cta], ['이 단계에 등록된 할 일을 모두 마쳤어요', null]);
  // 물을 수 있는 사람이 모두 꺼져 있거나 예전 앱이면(창을 띄울 곳이 없음): 접속해 있는 구성원 누구나 넘길 수 있음
  const away = { ...args({ members: gone, meId: 1 }), online: new Set([1, 3]) };
  assert.deepEqual([advanceView(away).open, progressLine(away).text, progressLine(away).cta], [true, '이 단계에 등록된 할 일을 모두 마쳤어요. 다음 단계로 넘길 수 있어요', { kind: 'advance', label: '넘기기' }]);
  // 자동 제안을 꺼도 작업 공간 사용 여부는 알 수 없음
  const solo = judgeInfos(stages[1], { room: rm, members: who.map((m) => (m.userId === 2 ? { ...m, flowAuto: 'off' } : m)), tasks: [], passes: [], meId: 1 });
  assert.deepEqual([solo[0].state, judgeLine(solo[0], []), judgeWaiting(solo).length], ['self', '작업 공간에서 에이전트와 할 일을 정해요.', 0]);
  // 아직 정하지 않은 사람은 끈 사람과 같게 보임(남이 할 일이 없음, D-24). 본인의 진행 줄에는 [정하기](진행 현황의 스위치로)
  const unset = who.map((m) => (m.userId === 2 ? { ...m, flowAuto: 'unset' } : m));
  const undecided = judgeInfos(stages[1], { room: rm, members: unset, tasks: [], passes: [], meId: 1 });
  assert.deepEqual([undecided[0].state, judgeLine(undecided[0], []), judgeWaiting(undecided).length], ['unset', '작업 공간에서 에이전트와 할 일을 정해요.', 0]);
  const decide = progressLine({ ...args({ tasks: [], members: unset }), online, flow: { auto: false, autoSet: false, ready: true, plans: [], results: [] } });
  assert.deepEqual([decide.text, decide.cta], ['에이전트가 할 일을 먼저 제안할까요?', { kind: 'auto', label: '정하기' }]);
  // 켜도 스스로 제안하지 않는 채널에서는 묻지 않음(D-24)
  assert.notEqual(progressLine({ ...args({ tasks: [], members: unset }), online, flow: { auto: false, autoSet: false, autoIdle: true, ready: true, plans: [], results: [] } }).cta?.kind, 'auto');
  // 직접 연 협업 작업 공간은 자동 제안 설정을 따로 정하지 않아도 자동 제안을 보내지 않음
  for (const autoSet of [true, false]) {
    assert.equal(progressLine({ ...args({ tasks: [], members: who.map((m) => (m.userId === 2 ? { ...m, flowAuto: 'off' } : m)) }), online, flow: { auto: false, autoSet, ready: true, plans: [], results: [] } }).cta, null);
  }
  // 누가 접속해 있는지는 화면이 실시간으로 아는 값으로 봄: 방을 읽은 뒤에 담당자의 앱이 꺼졌으면(구성원 줄에는 아직 접속 중) 5분 뒤에 열림
  const stale = { ...args({ room: ago(6), tasks: [], meId: 1 }), online: new Set([1, 3]) };
  assert.deepEqual([advanceView(stale).open, progressLine(stale).text, progressLine(stale).cta], [true, '이번 단계에 담당자의 할 일이 등록되지 않았어요. 넘길 수 있어요', { kind: 'advance', label: '넘기기' }]);
  // 기획이 없는 방(스스로 묻지 않음)도 열렸으면 누구나 넘길 수 있다는 것이 보임
  const bare = { ...args({ room: { ...ago(6), aiGuide: '' }, tasks: [], meId: 1, members: gone }), online: new Set([1, 3]) };
  assert.deepEqual([advanceView(bare).ready, progressLine(bare).text, progressLine(bare).cta], [false, '이번 단계에 담당자의 할 일이 등록되지 않았어요. 넘길 수 있어요', { kind: 'advance', label: '넘기기' }]);
  assert.equal(progressLine({ ...args({ room: { ...ago(2), aiGuide: '' }, tasks: [], meId: 1, members: gone }), online: new Set([1, 3]) }).cta.kind, 'guide');
  assert.equal(judgeInfos(stages[1], { room: rm, members: who.map((m) => (m.userId === 2 ? { ...m, flowAuto: 'on' } : m)), tasks: [], passes: [], meId: 1 })[0].state, 'wait');
  // 손으로 "할 일 없음"만 있는 단계: 사실대로("AI가 할 일이 없는 단계"라고 하지 않음)
  const manual = progressLine({ ...args({ tasks: [], passes: [{ stageId: 's2', stageSeq: 1, userId: 2, byAi: false, createdAt: new Date(t0 - 60e3).toISOString() }], members: who.slice(0, 2) }), online });
  assert.equal(manual.text, '이 단계에 등록된 할 일이 없어요. 확인하고 넘길 수 있어요');
  // 방에 막 들어와 역할·AI를 정하지 않은 사람(담당자가 없는 단계의 구성원)
  const fresh = [{ userId: 1, name: '김기획', role: '', ai: 'none', aiStatus: 'offline' }];
  const first = progressLine({ room: { ...room('s1'), stages: [{ id: 's1', label: '기획 검토', roles: [] }, stages[3]] }, tasks: [], passes: [], members: fresh, meId: 1, now: t0 });
  assert.deepEqual([first.text, first.cta], ['내 역할을 정하면 시작해요', { kind: 'setup', label: '정하기' }]);
  // 담당자가 있는 단계에서도(역할이 없어 응답할 사람이 아니어도) 같은 안내. 기획이 없는 방에서는 기획 안내가 먼저
  const newbie = [...who, { userId: 9, name: '새구성원', role: '', ai: 'none', aiStatus: 'offline' }];
  const setup = progressLine({ ...args({ tasks: [], members: newbie, meId: 9 }), online });
  assert.deepEqual([setup.text, setup.cta], ['내 역할을 정하면 시작해요', { kind: 'setup', label: '정하기' }]);
  assert.equal(progressLine({ ...args({ tasks: [], members: newbie, meId: 9, room: { ...rm, aiGuide: '' } }), online }).cta.kind, 'guide');
  assert.equal(progressLine({ ...args({ tasks: [], members: newbie, meId: 1 }), online }).text, '박디자인님의 할 일 확인을 기다리는 중'); // 역할을 정한 사람에게는 보이지 않음
  // 단계 고치기의 안내: 마지막 "완료"류 단계
  assert.deepEqual([rolesHint({ label: '완료' }, true), rolesHint({ label: '완료' }, false), rolesHint({ label: 'E2E 테스트' }, true)], ['', '정하지 않으면 각자의 에이전트가 판단해요.', '정하지 않으면 각자의 에이전트가 판단해요.']);
  // "내 차례" 다시 읽기: 내가 참여한, 작업 흐름을 켠 기능 개발 방의 이벤트일 때만. 기다리는 중인 줄(pending)은 목록에 넣지 않음
  assert.deepEqual([turnEvent('tasks.changed', { joined: true, kind: 'feature', flow: true }), turnEvent('tasks.changed', { joined: true, kind: 'feature', flow: false }), turnEvent('room.changed', { joined: true, kind: 'feature', flow: false }), turnEvent('passes.changed', { joined: false, kind: 'feature', flow: true }), turnEvent('tasks.changed', undefined), turnEvent('message.created', { joined: true, kind: 'feature', flow: true })], [true, false, true, false, false, false]);
  assert.equal(turnLists({ advances: [{ type: 'advance', pending: true, roomId: 1, until: 'x' }, { type: 'advance', roomId: 2, stageId: 'b' }] }).count, 1);
});

test('진행 단계 보기 줄: 폭이 모자라면 앞쪽만 보이고 +N 한 칸으로 줄임', () => {
  assert.deepEqual(stepperFit(500, 7), { shown: 7, more: 0 });
  assert.deepEqual(stepperFit(300, 12), { shown: 3, more: 9 }); // 4칸 중 마지막은 "+N"
  assert.deepEqual(stepperFit(0, 5), { shown: 5, more: 0 }); // 너비를 모르면 모두
  assert.deepEqual(stepperFit(40, 5), { shown: 1, more: 4 });
  const s = (label, roles) => ({ label, roles });
  assert.equal(stepRoles(s('디자인', ['디자인', '프론트'])), '디자인, 프론트');
  assert.equal(stepRoles(s('디자인', [])), '에이전트가 판단');
  assert.equal(stepRoles(s('완료', []), true), ''); // 마지막 완료류 단계는 비움
});

test('진행 단계 편집 줄: 담당 역할 칸, 이름 오류(빈 이름은 건드린 줄만, 겹침, 길이)', () => {
  const six = ['기획', '디자인', '퍼블리싱', '프론트', '백엔드'];
  assert.deepEqual(roleCells({ label: 'x', roles: six }), { chips: ['기획', '디자인'], more: 3, text: '' });
  assert.deepEqual(roleCells({ label: 'x', roles: [] }), { chips: [], more: 0, text: '에이전트가 판단' });
  assert.equal(roleCells({ label: '완료', roles: [] }, true).text, '정하지 않음');
  const list = [{ label: '기획' }, { label: '' }, { label: ' 기획 ' }, { label: '가'.repeat(21) }];
  // 말씨 기준(docs/glossary.md): 글자 수 한도는 '쓸 수 있어요' → '입력할 수 있어요'
  assert.deepEqual(stageErrors(list).rows, ['같은 이름의 단계가 있어요.', '', '같은 이름의 단계가 있어요.', '이름은 20자까지 입력할 수 있어요.']);
  assert.equal(stageErrors(list, { touched: new Set([1]) }).rows[1], '이름을 입력해 주세요.');
  assert.deepEqual(stageErrors(list.map((x, i) => (i === 2 ? { ...x, was: '' } : x))).rows.slice(0, 3), ['', '', '같은 이름의 단계가 있어요.'], '겹친 이름은 고친 줄에만');
});

test('새 방 [만들기]: AI 지침이 한도를 넘으면 막고 안내', () => {
  assert.equal(createBlockReason({ title: '방', stagesError: '', guideOver: true, guideMax: 100000 }), '봇 지침은 100,000자까지 넣을 수 있어요.');
  assert.equal(createBlockReason({ title: '방', stagesError: '단계 오류', guideOver: true, guideMax: 100000 }), '단계 오류');
  assert.equal(createBlockReason({ title: '방', stagesError: '' }), '');
});

test('확인할 것에 질문 답의 확인 대기도 셈, [모두 승인]으로 올릴 수 있는 결과, 오래 걸리는 작업의 경과 시간', async () => {
  const { approvableResults, checkCount, elapsedNote, turnStageRow } = await import('../src/lib/flow.js');
  const flow = { plans: [{ id: 'p' }], results: [{ id: 'r1' }, { id: 'r2' }], answers: [{ id: 'a' }] };
  assert.equal(checkCount(flow), 4);
  assert.equal(line({ flow, tasks: [task(1, 's2', 'todo')] }).checks, 4);
  assert.match(line({ flow, tasks: [task(1, 's2', 'todo')] }).aria, /확인할 것 4/);
  assert.equal(turnStageRow({ type: 'stage', stageLabel: '디자인', tasks: 1, openTasks: 1 }, { plans: 0, results: 1, answers: 2 }).sub, '확인할 결과 1개 · 확인할 답 2개 · 끝나지 않은 할 일 1개');
  assert.equal(turnLists({ stages: [] }, { 7: { plans: 0, results: 0, answers: 1 } }, [{ id: 7, title: '방', joined: true }]).mine.length, 1); // 답만 확인 대기여도 "내 차례"에 보임
  // [모두 승인]: 끝낸 일의 결과 가운데 따로 확인할 이유가 없는 것만(막힌 할 일·비밀값·형식 어긋남·빈 글은 하나씩)
  const results = [{ id: 1, outcome: 'done', share: '끝', reason: '' }, { id: 2, outcome: 'done', share: '끝', reason: '비밀값처럼 보이는 내용' }, { id: 3, outcome: 'blocked', share: '막힘' }, { id: 4, outcome: 'done', share: '  ' }, { id: 5, outcome: 'done', share: '또 끝' }];
  assert.deepEqual(approvableResults(results).map((r) => r.id), [1, 5]);
  // 다른 사람·바깥의 글이 함께 넘어간 결과: 까닭의 말이 비어도 판정 값(foreign)으로 빼요
  assert.deepEqual(approvableResults([{ ...results[0], foreign: 'members' }, { ...results[0], foreign: 'external', reason: '' }]), []);
  // 경과 시간: 3분이 넘으면 붙임
  const t0 = Date.parse('2026-11-14T00:00:00Z');
  assert.deepEqual([elapsedNote('2026-11-14T00:00:00Z', t0 + 179e3), elapsedNote('2026-11-14T00:00:00Z', t0 + 4 * 60e3 + 5e3), elapsedNote(null, t0), elapsedNote('x', t0)], ['', ' · 4분째', '', '']);
  const busy = [{ userId: 1, name: '김기획', role: '기획', ai: 'claude', aiStatus: 'online' }, { userId: 2, name: '박디자인', role: '디자인', ai: 'claude', aiStatus: 'busy', flow: 'working', flowTaskId: 1, flowAt: '2026-11-14T00:00:00Z' }];
  const work = (ms) => line({ members: busy, tasks: [task(1, 's2', 'doing', { title: '시안 정리' })], now: t0 + ms }).text;
  assert.deepEqual([work(60e3), work(5 * 60e3)], ['박디자인님의 작업 공간에서 「시안 정리」 작업 중', '박디자인님의 작업 공간에서 「시안 정리」 작업 중 · 5분째']);
  // 다른 사람의 화면: 방을 읽을 때는 대기 중이었고 작업 시작은 member.flow 이벤트로 받음. 그 이벤트의 flowAt 으로 경과 시간을 셈
  // (예전에는 이벤트를 반영할 때 flowAt 을 버려, 방을 다시 읽기 전까지 "N분째"가 보이지 않았음)
  const { applyMemberFlow } = await import('../src/lib/flow.js');
  const idle = [busy[0], { ...busy[1], flow: '', flowTaskId: null, flowAt: null }];
  const got = applyMemberFlow(idle, { userId: 2, flow: 'working', flowTaskId: 1, flowAuto: 'on', flowAt: '2026-11-14T00:00:00Z' });
  assert.equal(got[0], idle[0]);
  assert.deepEqual([got[1].flow, got[1].flowTaskId, got[1].flowAt, got[1].flowAuto], ['working', 1, '2026-11-14T00:00:00Z', 'on']);
  assert.equal(line({ members: got, tasks: [task(1, 's2', 'doing', { title: '시안 정리' })], now: t0 + 6 * 60e3 }).text, '박디자인님의 작업 공간에서 「시안 정리」 작업 중 · 6분째');
  // 예전 서버(flowAt·flowAuto 없음)는 지금 값을 두고, 상태가 비면 시작된 때를 지움
  assert.deepEqual([applyMemberFlow(got, { userId: 2, flow: 'working', flowTaskId: 1 })[1].flowAt, applyMemberFlow(got, { userId: 2, flow: 'working', flowTaskId: 1 })[1].flowAuto], ['2026-11-14T00:00:00Z', 'on']);
  assert.equal(applyMemberFlow(got, { userId: 2, flow: '', flowTaskId: null, flowAt: null })[1].flowAt, null);
  // 화면은 member.flow 이벤트를 이 함수로 반영하고(보고 있는 방과 기억해 둔 방 모두 lib/roomCache.js applyRoomEvent), 방이 열려 있는 동안 20초마다 진행 줄을 다시 그림
  const { applyRoomEvent } = await import('../src/lib/roomCache.js');
  assert.equal(applyRoomEvent({ members: idle, messages: [] }, 'member.flow', { userId: 2, flow: 'working', flowTaskId: 1, flowAt: '2026-11-14T00:00:00Z' }).members[1].flowAt, '2026-11-14T00:00:00Z');
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /applyRoomEvent\(s, event, data\)/);
  assert.match(app, /setInterval\(\(\) => setFlowTick\(\(n\) => n \+ 1\), 20000\)/);
});

test('진행 줄: 내 AI가 멈춘 할 일과 [AI로 시작], AI 사용 한도로 멈춤(나·다른 구성원)', async () => {
  const { judgeInfos, judgeLine, turnStageRow } = await import('../src/lib/flow.js');
  const mine = [task(7, 's2', 'todo', { ownerId: 2, title: '시안 검증' })];
  const base = { ready: true, plans: [], results: [], answers: [], running: null, paused: null };
  const stuck = line({ meId: 2, tasks: mine, flow: { ...base, held: { 7: '막혔는데 물어볼 담당자를 찾지 못했어요.' } } });
  assert.deepEqual([stuck.text, stuck.tone, stuck.cta], ['내 에이전트가 「시안 검증」에서 멈췄어요', 'warn', { kind: 'start', label: '시작', taskId: 7 }]);
  assert.equal(line({ meId: 2, tasks: mine, flow: { ...base, held: {} } }).cta, null);
  assert.equal(line({ meId: 1, tasks: mine, flow: { ...base, held: { 7: 'x' } } }).cta, null); // 남의 할 일
  assert.equal(turnStageRow({ type: 'stage', stageLabel: '검증', tasks: 1, openTasks: 1 }, { held: 1 }).sub, '멈춘 할 일 1개 · 끝나지 않은 할 일 1개');
  // 내 AI가 한도에 걸림: 풀리는 때를 알면 함께(다른 화면과 같은 글. until 은 다시 시작하는 때라 풀린 때는 1분 앞)
  const later = new Date(); later.setDate(later.getDate() + 1); later.setHours(14, 41, 0, 0);
  assert.deepEqual([line({ meId: 2, tasks: mine, flow: { ...base, held: {}, paused: { until: later.getTime(), when: '14:40' } } }).text, line({ meId: 2, tasks: mine, flow: { ...base, held: {}, paused: { until: 1, when: '' } } }).text], ['사용 한도에 걸렸어요 · 내일 오후 2:40에 풀려요', '사용 한도에 걸렸어요']);
  // 다른 구성원의 AI가 한도로 멈춤(구성원 줄의 aiWhy: 'limit')
  const others = members.map((m) => (m.userId === 2 ? { ...m, aiStatus: 'offline', aiWhy: 'limit' } : m));
  assert.equal(line({ members: others, tasks: mine }).text, `${members.find((m) => m.userId === 2).name}님의 에이전트가 사용 한도로 멈췄어요`);
  const info = judgeInfos(stages[1], { room: room(), members: others, tasks: [], passes: [], meId: 1, online });
  assert.equal(judgeLine(info.find((p) => p.userId === 2), []), '사용 한도로 멈췄어요.');
});

test('보호하는 곳(workGuard): 대소문자·정규화가 달라도 같은 곳으로 보고, Codex 프로필용 경로에 흔한 대소문자 꼴을 함께 넣음', async () => {
  const { guardedPath, codexGuardPaths, GUARDED_NAMES } = await import('../electron/ai/workGuard.mjs');
  for (const p of ['.git/config', '.GIT/hooks/pre-commit', 'a/b/.Claude/settings.local.json', '.codex', 'AGENTS.md', 'agents.MD', 'x/CLAUDE.md', '.mcp.json', '.github/workflows/ci.yml', '.GitHub/workflows', '.husky/pre-push', '.vscode/tasks.json', '.cursor/rules', '.omx/x', '.omp/mcp.json', '.OMP/config.yml', 'mcp.json', 'opencode.json', 'opencode.jsonc', '.opencode/opencode.json', '.ｇｉｔ/config', './.git/config', '.git\\config']) assert.equal(guardedPath(p), true, p);
  for (const p of ['src/a.js', 'docs/git.md', '.github/CODEOWNERS', 'workflows/ci.yml', 'README.md', '.gitignore', 'claude.md.bak', '']) assert.equal(guardedPath(p), false, p);
  const paths = codexGuardPaths();
  for (const p of ['.git', '.GIT', '.Git', '.claude', '.CLAUDE', '.Claude', 'CLAUDE.md', 'claude.md', 'AGENTS.md', '.github/workflows', '.GITHUB/WORKFLOWS']) assert.ok(paths.includes(p), p);
  assert.ok(GUARDED_NAMES.every((n) => paths.includes(n)));
});

test('진행 줄: 방을 만든 직후 2분 동안 첫 단계의 넘기기 물음은 미루지만 [넘기기]는 그대로', () => {
  const now = Date.now();
  const first = { ...room('s1'), createdAt: new Date(now).toISOString() };
  const passes = [{ stageId: 's1', userId: 1, stageSeq: 0, byAi: true, createdAt: new Date(now).toISOString() }];
  const at = (r, ms) => line({ room: r, passes, now: now + ms });
  assert.deepEqual([at(first, 1000).text, at(first, 1000).cta?.kind], ['이 단계에 등록된 할 일이 없어요', 'advance']);
  assert.deepEqual([at(first, 2 * 60e3 + 1000).text, at(first, 2 * 60e3 + 1000).cta?.kind], ['이 단계에 등록된 할 일이 없어요. 확인하고 넘길 수 있어요', 'advance']);
});

test('last stage reports unfinished work elsewhere and never infers channel completion from an empty list', () => {
  const last = { ...room('s4'), stages: stages.map(s => s.id === 's4' ? { ...s, roles: ['디자인'] } : s) };
  for (const state of ['todo','doing','waiting']) {
    const result = line({ room: last, tasks: [task(1,'s2',state), task(2,'s1','dropped')] });
    assert.equal(result.text, '이전 단계에 할 일 1개가 남았어요');
    assert.equal(result.tone, 'warn');
    assert.equal(result.cta, null);
  }
  assert.equal(line({ room: last }).tone, 'idle');
  assert.equal(line({ room: last }).text, '마지막 단계에 등록된 할 일이 없어요');
  assert.equal(line({ room: last, tasks: [task(1,'s4','done')] }).text, '등록된 할 일을 모두 마쳤어요');
});

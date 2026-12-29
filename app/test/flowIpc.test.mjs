// 작업 흐름의 IPC: 화면에서 온 값의 확인(ipcGuard.mjs)과, 메인 프로세스·preload 가 여는 통로(docs/flow-design.md 9절)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignedEdit, planEdit, resultEdit, stageNo, taskItems, taskPatch } from '../electron/ipcGuard.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('할 일 수정과 분담 응답에는 실제로 본 판 번호를 그대로 전달한다', () => {
  assert.deepEqual(taskPatch({ status: 'done', expectedRevision: 0 }), { status: 'done', expectedRevision: 0 });
  assert.deepEqual(taskPatch({ status: 'done', handoff: '다음 담당자가 확인할 내용' }), { status: 'done', handoff: '다음 담당자가 확인할 내용' });
  assert.deepEqual(assignedEdit({ expectedRevision: 3 }), { expectedRevision: 3 });
  for (const value of [-1, '0', null, 1.5, Infinity]) {
    assert.throws(() => taskPatch({ note: '변경', expectedRevision: value }));
    assert.throws(() => assignedEdit({ expectedRevision: value }));
  }
  assert.throws(() => taskPatch({ expectedRevision: 1 }));
});

test('화면에서 온 값 확인(ipcGuard): 단계 번호·할 일·고친 제안·고친 결과', () => {
  assert.equal(stageNo('s1a2b3c4d5e'), 's1a2b3c4d5e');
  for (const bad of ['', '../x', 's 1', 5, null, 'a'.repeat(41)]) assert.throws(() => stageNo(bad), /진행 단계/);
  assert.deepEqual(taskItems([{ stageId: 's1', title: ' 시안\n정리 ', note: '메모', byAi: true }]), [{ stageId: 's1', title: '시안 정리', note: '메모' }]); // byAi 는 화면이 정하지 못함
  assert.deepEqual(taskItems([{ stageId: 's1', title: '분담할 일', ownerId: 7 }]), [{ stageId: 's1', title: '분담할 일', note: '', ownerId: 7 }]);
  assert.throws(() => taskItems([{ stageId: 's1', title: '분담할 일', ownerId: 'abc' }]), /번호/);
  assert.throws(() => taskItems([]), /20개까지/);
  assert.throws(() => taskItems(Array.from({ length: 21 }, () => ({ stageId: 's1', title: 'x' }))), /20개까지/);
  assert.throws(() => taskItems([{ stageId: 's1', title: '  ' }]), /할 일을 입력/);
  assert.throws(() => taskItems([{ stageId: 's1', title: '가'.repeat(201) }]), /너무 길어요/);
  assert.deepEqual(taskPatch({ status: 'done', note: '끝', order: 3, extra: 1 }), { status: 'done', note: '끝', order: 3 });
  assert.deepEqual(taskPatch({ status: 'waiting', questionId: '12' }), { status: 'waiting', questionId: 12 });
  assert.deepEqual(taskPatch({ title: '고친 제목', expectedRevision: 3 }), { title: '고친 제목', expectedRevision: 3 });
  for (const bad of [{}, { status: 'gone' }, { order: -1 }, { order: 1.5 }, { expectedRevision: -1 }, { expectedRevision: 1.5 }, { questionId: 'x' }, { title: '' }, null, []]) assert.throws(() => taskPatch(bad));
  assert.deepEqual(planEdit(undefined), {});
  assert.deepEqual(planEdit({ items: [{ title: '시안', note: '' }], questions: [{ to: 1, text: '범위는요?', toName: '아무 이름' }] }), { items: [{ title: '시안', note: '' }], questions: [{ to: 1, text: '범위는요?' }] });
  assert.deepEqual(planEdit({ items: [] }), { items: [] });
  for (const bad of ['x', [], { items: 'x' }, { items: [{ title: '' }] }, { questions: [{ to: 0, text: 'q' }] }, { questions: Array.from({ length: 4 }, () => ({ to: 1, text: 'q' })) }]) assert.throws(() => planEdit(bad));
  assert.deepEqual(resultEdit({ share: '고친 글', other: 1 }), { share: '고친 글' });
  assert.throws(() => resultEdit({ share: 'x'.repeat(20001) }), /너무 길어요/);
});

test('통로: preload 가 여는 이름마다 메인 프로세스의 처리기가 있고, 번호·글은 ipcGuard 로 확인함', () => {
  const main = read('../electron/main.mjs');
  const preload = read('../electron/preload.cjs');
  const channels = ['tasks:list', 'tasks:add', 'tasks:update', 'flow:advance', 'flow:claim', 'flow:pass', 'flow:state', 'flow:states', 'flow:setAuto', 'flow:plan', 'flow:brief', 'flow:direction', 'flow:answerPlan', 'flow:start', 'flow:unqueue', 'flow:note', 'flow:stop', 'flow:resolvePlan', 'flow:resolveResult', 'flow:resolveAssigned', 'flow:resume',
    'flow:review', 'flow:reviewAccept', 'flow:reviewDismiss', 'flow:reviewFromAnswer', 'flow:consultSend', 'flow:consultDiscard', 'flow:consultAnswer', 'flow:consultReask'];
  assert.deepEqual((preload.match(/call\('(tasks|flow):[a-zA-Z]+'/g) || []).map((x) => x.slice(6, -1)).sort(), [...channels].sort());
  for (const ch of channels) {
    const line = main.split('\n').find((l) => l.startsWith(`handle('${ch}'`));
    assert.ok(line, ch);
    if (ch !== 'flow:states') assert.match(main.slice(main.indexOf(line), main.indexOf(line) + 400), /roomNo\(roomId\)/, ch); // 방 번호는 늘 확인
  }
  assert.match(main, /handle\('tasks:add', \(roomId, items\) => content\.addTasks\(roomNo\(roomId\), taskItems\(items\)\)\);/);
  assert.match(main, /handle\('tasks:update', \(roomId, taskId, patch\) => content\.updateTask\(roomNo\(roomId\), idNo\(taskId, 'taskNo'\), taskPatch\(patch\)\)\);/);
  assert.match(main, /orchestrator\.resolvePlan\(roomNo\(roomId\), uuid\(entryId, 'entryNo'\), action, planEdit\(edited\)\)/);
  assert.match(main, /orchestrator\.resolveResult\(roomNo\(roomId\), uuid\(entryId, 'entryNo'\), action, resultEdit\(edited\)\)/);
  // 메인 → 화면: 흐름 상태가 바뀌면 flow:changed
  assert.match(main, /orchestrator\.on\('flow', \(roomId, state\) => \{ send\('flow:changed', \{ roomId, state \}\); remoteAi\.workspace\(roomId\); \}\);/);
  assert.match(preload, /onFlow: \(fn\) => on\('flow:changed', fn\)/);
  // 단계를 넘길지는 화면의 확인 창(confirmGate)으로만 묻고, 창이 준비되지 않았으면 묻지 않음(네이티브 창을 띄우지 않음)
  // 떠 있던 창이 화면을 다시 읽으며 사라진 것(gone)도 "띄우지 못함"(null)으로 돌려, 화면이 준비됐을 때 다시 묻게 함
  assert.match(main, /const askFlowConfirm = \(\{ message, signal \}\) => \(confirmGate\.available \? confirmGate\.ask\(\{ message, dismissable: true, signal \}\)\.then\(\(r\) => \(r\?\.gone \? null : r\)\) : Promise\.resolve\(null\)\);/);
  assert.match(main, /orchestrator\.on\('flowRemind', /);
  assert.match(main, /askConfirm: askFlowConfirm,/);
  // 화면이 방 정보를 읽으면 그 방의 흐름을 확인
  assert.match(main, /if \(roomRead\) orchestrator\.flowCheck\(Number\(roomRead\[1\]\)\);/);
});

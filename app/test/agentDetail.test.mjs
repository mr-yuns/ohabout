// 보조 에이전트 상세 화면 모양(lib/agentDetail.js): Mac(AgentPane)·폰(AgentDetail)이 함께 써요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentFiles, agentView, autoNoteAgent, childParts, findAgentPart, longPrompt, partLists } from '../src/lib/agentDetail.js';
import { agentRefOf, agentRefOfTask } from '../src/lib/agentPane.js';

const agent = { id: 'toolu_a', kind: 'tool', tool: 'Agent', group: 'agent', label: '보조 AI', target: '폰 점검', input: '폰 화면을 점검해 줘', status: 'done', output: '세 곳을 고쳤어요', task: { id: 'a1', state: 'done', endedAt: 30 }, startedAt: 10 };
const kids = [{ id: 'r1', kind: 'tool', tool: 'Read', group: 'read', status: 'done', sub: true, parent: 'toolu_a' }, { id: 'd1', kind: 'diff', file: 'a.css', path: '/w/a.css', added: 2, removed: 1, status: 'done', sub: true, parent: 'toolu_a' }];

test('대화 조각에서 보조 에이전트 줄 찾기: 진행 → 기록 새 줄부터, 조각 번호·도구 번호(폰 ref)·작업판 번호·자식 대화', () => {
  const entries = [{ type: 'ai', parts: [agent, ...kids] }];
  const lists = partLists(entries, []);
  assert.equal(findAgentPart(lists, { partId: 'toolu_a' }).part, agent);
  assert.equal(findAgentPart(lists, { taskId: 'a1' }).part, agent);
  assert.equal(findAgentPart([[{ ...agent, id: 'p3', ref: 'toolu_a' }]], { toolUseId: 'toolu_a' }).part.id, 'p3');
  assert.equal(findAgentPart([[{ ...agent, thread: 'T-child' }]], { thread: 'T-child' }).part.thread, 'T-child');
  assert.equal(findAgentPart(lists, { partId: 'nope' }), null);
  assert.deepEqual(childParts([agent, ...kids], 'toolu_a').map((p) => [p.id, p.parent, p.sub]), [['r1', undefined, undefined], ['d1', undefined, undefined]]);
});

test('상세 모양: 읽은 상세가 먼저, 없으면(ACP·기록 없음) 대화 조각·작업판 줄로', () => {
  const hit = { part: agent, parts: [agent, ...kids] };
  const fromParts = agentView({ hit, log: { id: 'a1', source: 'none', rev: 'x' } });
  assert.deepEqual([fromParts.title, fromParts.prompt, fromParts.state, fromParts.result, fromParts.items.length, fromParts.missing], ['폰 점검', '폰 화면을 점검해 줘', 'done', '세 곳을 고쳤어요', 2, false]);
  const read = agentView({ hit, log: { id: 'a1', source: 'claude', title: '읽은 이름', agentType: 'Explore', model: 'm', state: 'done', prompt: '긴 지시', items: [{ id: 'x', kind: 'text', text: '글' }], result: '읽은 결과' } });
  assert.deepEqual([read.title, read.agentType, read.prompt, read.result, read.items.length], ['읽은 이름', 'Explore', '긴 지시', '읽은 결과', 1]);
  const running = agentView({ hit: { part: { ...agent, status: 'running', task: { id: 'a1', state: 'running' } }, parts: [] }, row: { id: 'a1', state: 'running', summary: '파일을 읽는 중', startedAt: 5 } });
  assert.deepEqual([running.live, running.result, running.note, running.startedAt], [true, '', '파일을 읽는 중', 5]);
  assert.equal(agentView({ log: { source: 'none' } }).missing, true, '기록도 대화 조각도 없으면 알림');
  // 폰: Mac 이 줄여 보낸 parts
  assert.equal(agentView({ log: { source: 'claude', parts: [{ id: 'p', kind: 'tool' }] } }).items.length, 1);
});

test('고친 파일: Mac 이 모아 보낸 files 를 쓰고, 없으면 diff 조각을 파일마다 한 줄로(거절·실패는 뺌)', () => {
  assert.deepEqual(agentFiles({ files: [{ file: 'x', added: 1, removed: 0 }] }, []), [{ file: 'x', added: 1, removed: 0 }]);
  assert.deepEqual(agentFiles(null, [...kids, { id: 'd2', kind: 'diff', file: 'a.css', path: '/w/a.css', added: 1, removed: 0, status: 'done', created: true }, { id: 'd3', kind: 'diff', file: 'b', status: 'denied', added: 9 }]), [{ file: 'a.css', added: 3, removed: 1, created: true }]);
});

test('"‘X’ 끝남" 줄: 이름이 맞는 보조 에이전트가 하나면 그 줄, 여럿·없으면 null(목록)', () => {
  const board = [{ id: 'a1', kind: 'agent', title: '폰 점검', state: 'done' }, { id: 'a2', kind: 'agent', title: '문서', state: 'done' }, { id: 'a3', kind: 'agent', title: '문서', state: 'done' }];
  assert.equal(autoNoteAgent({ autoTask: '폰 점검' }, board).id, 'a1');
  assert.equal(autoNoteAgent({ autoTask: '문서' }, board), null);
  assert.equal(autoNoteAgent({}, board), null);
});

test('여는 값과 긴 지시 접기', () => {
  assert.deepEqual(agentRefOf({ ...agent, thread: 'T' }), { partId: 'toolu_a', toolUseId: 'toolu_a', taskId: 'a1', thread: 'T', title: '폰 점검' });
  assert.deepEqual(agentRefOfTask({ id: 'a1', toolUseId: 'toolu_a', title: '점검' }), { taskId: 'a1', toolUseId: 'toolu_a', partId: 'toolu_a', title: '점검' });
  assert.equal(longPrompt('a\nb'), false);
  assert.equal(longPrompt('1\n2\n3\n4\n5\n6\n7'), true);
  assert.equal(longPrompt('x'.repeat(401)), true);
});

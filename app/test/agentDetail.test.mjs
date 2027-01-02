// 보조 에이전트 상세 화면 모양(lib/agentDetail.js): Mac(AgentPane)·폰(AgentDetail)이 함께 써요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentFiles, agentFlow, agentView, autoNoteAgent, childParts, findAgentPart, firstLine, launchNotice, modelName, partLists, shortAgentType, stateLook, stepsSummary } from '../src/lib/agentDetail.js';
import { setLocale } from '../core/i18n/index.mjs';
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
  assert.deepEqual([fromParts.title, fromParts.prompt, fromParts.state, fromParts.result, fromParts.items.length], ['폰 점검', '폰 화면을 점검해 줘', 'done', '세 곳을 고쳤어요', 2]);
  const read = agentView({ hit, log: { id: 'a1', source: 'claude', title: '읽은 이름', agentType: 'Explore', model: 'm', state: 'done', prompt: '긴 지시', items: [{ id: 'x', kind: 'text', text: '글' }], result: '읽은 결과' } });
  assert.deepEqual([read.title, read.agentType, read.prompt, read.result, read.items.length], ['읽은 이름', 'Explore', '긴 지시', '읽은 결과', 1]);
  const running = agentView({ hit: { part: { ...agent, status: 'running', task: { id: 'a1', state: 'running' } }, parts: [] }, row: { id: 'a1', state: 'running', summary: '파일을 읽는 중', startedAt: 5 } });
  assert.deepEqual([running.live, running.result, running.note, running.startedAt], [true, '', '파일을 읽는 중', 5]);
  // 폰: Mac 이 줄여 보낸 parts
  assert.equal(agentView({ log: { source: 'claude', parts: [{ id: 'p', kind: 'tool' }] } }).items.length, 1);
});

test('고친 파일: Mac 이 모아 보낸 files 를 쓰고, 없으면 diff 조각을 파일마다 한 줄로(거절·실패는 뺌)', () => {
  assert.deepEqual(agentFiles({ files: [{ file: 'x', added: 1, removed: 0 }] }, []), [{ file: 'x', added: 1, removed: 0 }]);
  assert.deepEqual(agentFiles(null, [...kids, { id: 'd2', kind: 'diff', file: 'a.css', path: '/w/a.css', added: 1, removed: 0, status: 'done', created: true }, { id: 'd3', kind: 'diff', file: 'b', status: 'denied', added: 9 }]), [{ file: 'a.css', added: 3, removed: 1 }]); // 앞에서 고친(있던) 파일이라 새 파일이 아님
});

test('"‘X’ 끝남" 줄: 이름이 맞는 보조 에이전트가 하나면 그 줄, 여럿·없으면 null(목록)', () => {
  const board = [{ id: 'a1', kind: 'agent', title: '폰 점검', state: 'done' }, { id: 'a2', kind: 'agent', title: '문서', state: 'done' }, { id: 'a3', kind: 'agent', title: '문서', state: 'done' }];
  assert.equal(autoNoteAgent({ autoTask: '폰 점검' }, board).id, 'a1');
  assert.equal(autoNoteAgent({ autoTask: '문서' }, board), null);
  assert.equal(autoNoteAgent({}, board), null);
});

test('여는 값과 접힌 지시의 첫 줄', () => {
  assert.deepEqual(agentRefOf({ ...agent, thread: 'T' }), { partId: 'toolu_a', toolUseId: 'toolu_a', taskId: 'a1', thread: 'T', title: '폰 점검' });
  assert.deepEqual(agentRefOfTask({ id: 'a1', toolUseId: 'toolu_a', title: '점검' }), { taskId: 'a1', toolUseId: 'toolu_a', partId: 'toolu_a', title: '점검' });
  assert.equal(firstLine('\n\n  ## 할 일\n자세히'), '할 일', '빈 줄을 건너뛰고 머리 표시는 뺌');
  assert.equal(firstLine('> 인용\n둘'), '인용');
  assert.equal(firstLine('- 목록'), '목록');
  assert.equal(firstLine('x'.repeat(250)), `${'x'.repeat(200)}…`);
  assert.equal(firstLine(''), '');
});

test('결과 칸: 백그라운드로 띄운 부모 도구의 "Async agent launched…" 출력은 결과로 쓰지 않고, 마지막 답 글 → 작업판 결과 순', () => {
  const launch = 'Async agent launched successfully. (This tool result is internal metadata …)\nagentId: a012c0f40f7b1f374 (internal ID)\nThe agent is working in the background.';
  assert.equal(launchNotice(launch), true);
  assert.equal(launchNotice('agentId: abc\nThe agent is working in the background. You will be notified'), true);
  assert.equal(launchNotice('세 곳을 고쳤어요'), false);
  const bg = { ...agent, output: launch, task: { id: 'a1', state: 'done' } };
  const hit = { part: bg, parts: [bg] };
  assert.equal(agentView({ hit }).result, '', '부모 출력이 띄움 알림뿐이면 결과 칸을 숨겨요');
  assert.equal(agentView({ hit, row: { id: 'a1', state: 'done', result: '3% 빨라졌어요' } }).result, '3% 빨라졌어요', '작업판 결과');
  assert.equal(agentView({ hit, row: { id: 'a1', state: 'done', result: '작업판' }, log: { id: 'a1', source: 'claude', state: 'done', items: [], result: '마지막 답' } }).result, '마지막 답', '마지막 답 글이 먼저');
  assert.equal(agentView({ hit: { part: { ...agent }, parts: [agent] } }).result, '세 곳을 고쳤어요', '앞에서 돈 보조 에이전트는 부모 출력이 그 답');
});

test('결과 칸: 실패·한도·멈춤이면 오류만(빨간 글), 성공처럼 읽히는 마지막 글은 한 일의 끝으로', () => {
  const log = { id: 'a2', source: 'claude', state: 'failed', error: 'ui-shot.mjs 가 종료 코드 1로 끝났어요', items: [{ id: 'r', kind: 'tool', tool: 'Read', status: 'done' }], result: '간격을 맞췄어요' };
  const v = agentView({ log });
  assert.deepEqual([v.result, v.error], ['', 'ui-shot.mjs 가 종료 코드 1로 끝났어요']);
  assert.deepEqual(v.items.map((x) => [x.kind, x.text || '']), [['tool', ''], ['text', '간격을 맞췄어요']]);
  // 한 일에 이미 있으면 다시 붙이지 않아요
  assert.equal(agentView({ log: { ...log, items: [...log.items, { id: 't', kind: 'text', text: '간격을 맞췄어요' }] } }).items.length, 2);
  // 작업판 줄로만 아는 실패(기록 없음): 작업판 결과 요약도 결과 칸에 보이지 않아요
  const row = agentView({ row: { id: 'a2', state: 'failed', error: '종료 코드 1', result: '간격을 맞췄어요' } });
  assert.deepEqual([row.result, row.error], ['', '종료 코드 1']);
  // 한도: 'rate_limit' 같은 내부 낱말은 오류 글로 보이지 않아요(상태 낱말 "한도로 멈춤"이 머리에 있음)
  assert.deepEqual(['result', 'error'].map((k) => agentView({ row: { id: 'a3', state: 'limit', error: 'rate_limit', result: '반쯤 했어요' } })[k]), ['', '']);
  // 멈춤
  assert.equal(agentView({ log: { ...log, state: 'stopped', error: '' } }).result, '');
});

test('모델 이름: 입력칸 칩과 같은 이름(목록 → Claude 번호 모양), 모르면 받은 그대로', () => {
  assert.equal(modelName('claude-sonnet-4-5'), 'Sonnet 4.5');
  assert.equal(modelName('claude-opus-4-1-20250805'), 'Opus 4.1');
  assert.equal(modelName('claude-haiku-4-5-20251001'), 'Haiku 4.5');
  assert.equal(modelName('claude-3-5-sonnet-20241022'), 'Sonnet 3.5');
  assert.equal(modelName('claude-opus-5'), 'Opus 5');
  assert.equal(modelName('sonnet', [{ id: 'sonnet', name: 'Sonnet 5.5' }]), 'Sonnet 5.5', '목록에 같은 번호');
  assert.equal(modelName('claude-sonnet-4-5', [{ id: 'x', name: 'SONNET 4.5' }]), 'SONNET 4.5', '목록의 글');
  assert.equal(modelName('gpt-5.1-codex'), 'gpt-5.1-codex');
  assert.equal(modelName('inherit'), 'inherit');
  assert.equal(modelName(''), '');
  assert.equal(agentView({ log: { source: 'claude', model: 'claude-sonnet-4-5', items: [] } }).model, 'Sonnet 4.5');
});

test('상태: 작업판을 아는데 판에 없는 도는 조각은 돌고 있다고 보지 않아요(Mac agentRunCounts 와 같은 규칙, 다시 읽기 멈춤)', () => {
  const part = { id: 'toolu_1', kind: 'tool', group: 'agent', status: 'running', task: { id: 'a1', state: 'running' } };
  const hit = { part, parts: [part] };
  assert.equal(agentView({ hit }).live, true, '작업판을 모르면 조각 상태 그대로');
  assert.deepEqual([agentView({ hit, board: new Map() }).state, agentView({ hit, board: new Map() }).live], ['done', false]);
  assert.equal(agentView({ hit, board: [] }).live, false, '폰은 작업판 배열');
  assert.equal(agentView({ hit, board: new Map(), row: { id: 'a1', state: 'running' } }).live, true, '판에 있으면 판의 상태');
  const fg = { id: 'toolu_2', kind: 'tool', group: 'agent', status: 'running' };
  assert.equal(agentView({ hit: { part: fg, parts: [fg] }, board: new Map() }).live, true, '작업 번호가 없는 앞쪽 보조 에이전트는 조각 상태');
  // Codex 자식은 작업판에 없는 것이 정상: 개발 서버가 돌아 판이 와 있어도, 그 기록을 아직(또는 끝내) 못 읽어도 조각의 상태
  const kid = { id: 'c1', kind: 'tool', group: 'agent', status: 'done', thread: 'T2', task: { id: 'T2', state: 'running' } };
  const server = { id: 'term1', kind: 'terminal', state: 'running' };
  for (const board of [new Map([['term1', server]]), [server]]) for (const log of [null, { id: 'T2', source: 'none' }]) {
    assert.deepEqual([agentView({ hit: { part: kid, parts: [kid] }, log, board }).state, agentView({ hit: { part: kid, parts: [kid] }, log, board }).live], ['running', true]);
  }
});

test('머리 꼬리표: 종류는 플러그인 접두어를 뺀 짧은 이름, 상태 알약은 O 고리·아이콘·색', () => {
  assert.equal(shortAgentType('oh-my-claudecode:executor'), 'executor');
  assert.equal(shortAgentType('plugin:sub:Explore'), 'Explore');
  assert.equal(shortAgentType('general-purpose'), 'general-purpose');
  assert.equal(shortAgentType('odd:'), 'odd:', '접두어만 있으면 그대로');
  assert.equal(shortAgentType(''), '');
  assert.deepEqual(stateLook('running'), { mark: 'work', tone: '' });
  assert.deepEqual(stateLook('paused'), { mark: 'work', tone: '' });
  assert.deepEqual(stateLook('waiting'), { mark: 'clock', tone: 'warn' });
  assert.deepEqual(stateLook('limit'), { mark: 'clock', tone: 'warn' });
  assert.deepEqual(stateLook('failed'), { mark: 'close', tone: 'bad' });
  assert.deepEqual(stateLook('stopped'), { mark: 'stop', tone: '' });
  assert.deepEqual(stateLook('done'), { mark: 'check', tone: '' });
  assert.deepEqual(stateLook(''), { mark: '', tone: '' });
});

const think = (id, extra = {}) => ({ id, kind: 'thinking', text: '생각', done: true, ...extra });
const cmd = (id, status = 'done') => ({ id, kind: 'tool', tool: 'Bash', group: 'command', label: '명령', target: 'npm test', status });
const read = (id) => ({ id, kind: 'tool', tool: 'Read', group: 'read', label: '읽기', target: 'a.js', status: 'done' });
const say = (id, text) => ({ id, kind: 'text', text });

test('묶음 한 줄 요약: 메인 대화의 이어진 일 글 + 생각 수, 실패 꼬리, 하는 중이면 그 일(ko·en)', () => {
  try {
    setLocale('ko');
    const s = stepsSummary([think('t1'), cmd('c1'), cmd('c2'), think('t2'), cmd('c3', 'error')]);
    assert.equal(s.label, '명령 3개 실행함 · 생각 2번');
    assert.deepEqual(s.tail.map((x) => x.text), ['1개 실패']);
    assert.equal(s.running, false);
    assert.equal(s.text, '명령 3개 실행함 · 생각 2번 · 1개 실패');
    const now = stepsSummary([think('t1'), cmd('c1'), cmd('c2', 'running')]);
    assert.deepEqual([now.label, now.target, now.running], ['명령을 실행하는 중', 'npm test', true]);
    assert.deepEqual([stepsSummary([cmd('c1'), think('t9', { done: false })]).label, stepsSummary([cmd('c1'), think('t9', { done: false })]).running], ['생각하는 중', true]);
    assert.equal(stepsSummary([think('a'), think('b')]).label, '생각 2번');
    assert.equal(stepsSummary([{ id: 'x', kind: 'todo', items: [] }, { id: 'y', kind: 'todo', items: [] }]).label, '작업 과정', '셀 것이 없으면 접은 줄 이름');
    setLocale('en');
    assert.equal(stepsSummary([think('t1'), cmd('c1'), read('r1')]).label, 'Ran 1 command · Read 1 file · Thought once');
    assert.equal(stepsSummary([think('t1'), think('t2'), cmd('c1')]).label, 'Ran 1 command · Thought 2 times');
  } finally { setLocale('ko'); }
});

test('한 일 흐름: 글 사이의 생각·도구는 묶음 한 줄, 하나면 그 줄 그대로, 요약·받은 말·알림은 따로', () => {
  const items = [
    think('t1'), cmd('c1'), say('s1', '먼저 볼게요'),
    think('t2'),
    say('s2', '고쳤어요'),
    { id: 'n1', kind: 'notice', compact: true, text: '기록을 요약하고 이어 감', body: 'This session is being continued…' },
    { id: 'n2', kind: 'notice', message: true, text: '받은 말: 이것도', body: '이것도' },
    read('r1'), { id: 'n3', kind: 'notice', tone: 'error', text: '실패했어요' }, cmd('c2'), cmd('c3'),
    { id: 'sub', kind: 'text', text: '안쪽 글', parent: 'c3' },
    say('s3', '   '),
  ];
  const flow = agentFlow(items);
  assert.deepEqual(flow.map((b) => b.kind), ['steps', 'text', 'part', 'text', 'compact', 'message', 'part', 'part', 'steps']);
  assert.deepEqual(flow[0].parts.map((p) => p.id), ['t1', 'c1']);
  assert.equal(flow[0].id, 'steps:t1', '묶음 번호는 첫 조각으로(펼침 기억)');
  assert.equal(flow[0].label, '명령 1개 실행함 · 생각 1번');
  assert.equal(flow[2].part.id, 't2', '하나뿐이면 묶지 않음');
  assert.equal(flow[4].body, 'This session is being continued…');
  assert.equal(flow[5].text, '이것도', '받은 말은 원문(body)');
  assert.equal(flow[7].part.tone, 'error', '오류 알림은 접지 않음');
  assert.deepEqual(flow[8].parts.map((p) => p.id), ['c2', 'c3', 'sub'], '안쪽 글(parent)은 묶음 안에');
  assert.equal(flow[0].open, false);
  assert.equal(flow[8].open, false, '끝났으면 맨 끝 묶음도 접힘');
  assert.equal(agentFlow(items, { live: true }).at(-1).open, true, '도는 중이면 맨 끝 묶음은 펼침');
  assert.equal(agentFlow(items, { live: true })[0].open, false);
  const running = agentFlow([cmd('a', 'running'), cmd('b'), say('s', '중간')]);
  assert.equal(running[0].open, true, '안에 도는 일이 있으면 펼침');
  assert.equal(running[0].running, true);
  assert.deepEqual(agentFlow([{ id: 'm', kind: 'notice', message: true, text: '받은 말: 옛 글' }])[0], { kind: 'message', id: 'm', text: '받은 말: 옛 글' }, '원문이 없으면 알림 글');
  assert.deepEqual(agentFlow(null), []);
});

test('앞부분 생략: 조각 수로 뺀 것은 개수, 파일 끝만 읽어 뺀 것은 모름(0)', () => {
  assert.deepEqual([agentView({ log: { source: 'claude', items: [], more: true, dropped: 12 } }).cut, agentView({ log: { source: 'claude', items: [], more: true, dropped: 12 } }).cutCount], [true, 12]);
  assert.equal(agentView({ log: { source: 'claude', items: [], cut: true, more: true, dropped: 12 } }).cutCount, 0);
  assert.equal(agentView({ log: { source: 'claude', parts: [], partsDropped: 3, dropped: 3 } }).cutCount, 3, '폰: Mac 이 보낸 dropped');
  assert.deepEqual([agentView({ log: { source: 'claude', parts: [], partsDropped: 1 } }).cut, agentView({ log: { source: 'claude', parts: [], partsDropped: 1 } }).cutCount], [true, 0], '옛 Mac: 개수를 모름');
});

test('보조 에이전트 흐름: 만든 그림만 그 일 바로 아래 제자리에, 찍은 화면은 그 일의 줄에(대화 흐름과 같음)', () => {
  const shot = (id, ref, group = 'browser') => ({ id, kind: 'tool', tool: 'screenshot', group, status: 'done', images: [{ ref }] });
  const read = { id: 'r1', kind: 'tool', tool: 'Read', group: 'read', status: 'done' };
  const kinds = (items) => agentFlow(items).map((b) => (b.kind === 'pics' ? b.images.map((x) => x.ref) : b.kind));
  assert.deepEqual(kinds([{ id: 'x1', kind: 'text', text: '봐요' }, shot('s1', 'a.png'), shot('s2', 'b.png'), read, { id: 'x2', kind: 'text', text: '끝' }]), ['text', 'steps', 'text']);
  assert.deepEqual(kinds([shot('m1', 'a.png', 'imageGen'), shot('m2', 'b.png', 'imageGen'), read]), ['steps', ['a.png', 'b.png'], 'part']);
});

test('대화의 보조 에이전트 줄이 도는 중이면 읽은 기록이 멈춤이어도 도는 중(작업판 줄이 있으면 그 줄이 먼저)', () => {
  const part = { id: 'agent:T1', kind: 'tool', tool: 'agent', group: 'agent', thread: 'T1', status: 'running' };
  const hit = { part, parts: [part] };
  const log = { id: 'T1', source: 'codex', state: 'stopped', items: [], rev: 'r' };
  const v = agentView({ log, hit });
  assert.deepEqual([v.state, v.live], ['running', true]);
  assert.equal(agentView({ log, hit: { part: { ...part, status: 'stopped' }, parts: [] } }).state, 'stopped', '줄도 멈췄으면 멈춤');
  assert.equal(agentView({ log, hit, row: { id: 'T1', state: 'stopped' } }).state, 'stopped', '작업판 줄이 있으면 기록 → 줄 순서 그대로');
  assert.equal(agentView({ log: { ...log, state: 'failed' }, hit }).state, 'failed', '실패는 그대로');
});

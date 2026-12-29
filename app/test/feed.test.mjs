// 내 AI 진행 조각: Claude·Codex 이벤트를 조각(생각·도구·diff·할 일·글)으로 옮기는 변환의 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveFeed, diffBlock, diffStats, clipOutput, finalParts, DIFF_LINES } from '../electron/ai/feed.mjs';
import { toolStep, showTool } from '../electron/ai/claude.mjs';
import { showCodexEvent } from '../electron/ai/codex.mjs';

const collect = (opts) => {
  const seen = [];
  const feed = liveFeed((p) => seen.push(p), opts);
  return { feed, seen };
};
const shape = (parts) => parts.map((p) => (p.kind === 'text' || p.kind === 'thinking' ? `${p.kind}:${p.text}` : p.kind === 'tool' ? `tool:${p.label}·${p.target}·${p.status}` : p.kind === 'diff' ? `diff:${p.file}+${p.added}-${p.removed}·${p.status}` : p.kind === 'todo' ? `todo:${p.items.map((i) => `${i.status}/${i.text}`).join(',')}` : p.kind));

test('조각: 생각·글·도구가 순서대로 따로 쌓이고, 생각은 닫힐 때 걸린 시간이 붙음', () => {
  let t = 1000;
  const { feed, seen } = collect({ now: () => t });
  feed.thinking('먼저 ');
  feed.thinking('구조를 봐야겠다.');
  t = 4200;
  feed.part();
  feed.text('기존 구현을 ');
  feed.text('확인할게요.');
  feed.tool('u1', { tool: 'Read', label: '파일 읽기', target: 'A.java', group: 'read', input: '/w/A.java' });
  feed.tool('u1', { tool: 'Read', label: '파일 읽기', target: 'A.java', group: 'read' }); // 같은 호출은 한 번만
  feed.toolDone('u1', { output: 'class A {}' });
  feed.text('두 개예요.');
  const parts = feed.parts();
  assert.deepEqual(shape(parts), ['thinking:먼저 구조를 봐야겠다.', 'text:기존 구현을 확인할게요.', 'tool:파일 읽기·A.java·done', 'text:두 개예요.']);
  assert.equal(parts[0].done, true);
  assert.equal(parts[0].ms, 3200);
  assert.equal(parts[2].output, 'class A {}');
  // 바뀔 때마다 새 객체를 넘깁니다(화면이 객체가 같으면 다시 그리지 않음).
  assert.notEqual(seen[0], seen[1]);
  assert.equal(new Set(parts.map((p) => p.id)).size, parts.length);
  assert.doesNotThrow(() => liveFeed(undefined).tool('x', {}));
});

test('조각: 할 일 목록은 하나만 두고 고쳐 쓰며, 체크 표시가 바뀜', () => {
  const { feed } = collect();
  feed.plan([{ text: '기존 구현 확인', status: 'in_progress' }, { text: '시험 추가', status: 'pending' }]);
  feed.text('시작합니다.');
  feed.plan([{ text: '기존 구현 확인', status: 'completed' }, { text: '시험 추가', status: 'inProgress' }]);
  assert.deepEqual(shape(feed.parts()), ['todo:done/기존 구현 확인,running/시험 추가', 'text:시작합니다.']);
});

test('조각: 명령 출력은 앞뒤 일부만 두고 가운데를 덜어 냄', () => {
  const { feed } = collect();
  feed.tool('c1', { label: '명령 실행', target: 'npm test', group: 'command' });
  feed.output('c1', 'a'.repeat(1500));
  feed.output('c1', 'b'.repeat(3000));
  feed.output('c1', 'c'.repeat(1000));
  const out = feed.parts()[0].output;
  assert.ok(out.startsWith('a'.repeat(1500) + 'b'.repeat(500)));
  assert.ok(out.endsWith('b'.repeat(1000) + 'c'.repeat(1000)));
  assert.match(out, /1,500자 생략/);
  assert.equal(clipOutput('짧음'), '짧음');
  assert.match(clipOutput('x'.repeat(5000)), /^x{2000}\n… \(1,000자 생략\) …\nx{2000}$/);
});

test('조각: diff 는 넣은 줄·지운 줄을 세고 머리줄을 빼며, 길면 앞부분만', () => {
  assert.deepEqual(diffStats('--- a/b.js\n+++ b/b.js\n@@ -1 +1 @@\n-x\n+y\n+z'), { added: 2, removed: 1, diff: '@@ -1 +1 @@\n-x\n+y\n+z' });
  assert.equal(diffBlock('a', 'b\nc'), '-a\n+b\n+c');
  const long = diffStats(diffBlock('', Array.from({ length: DIFF_LINES + 50 }, (_, i) => `줄 ${i}`).join('\n')));
  assert.equal(long.added, DIFF_LINES + 50);
  assert.match(long.diff, /50줄 더 있어요\)$/);
});

test('Claude: 도구 호출을 칸으로, 파일 수정은 diff 로, 할 일 도구는 목록으로 바꿈', () => {
  const { feed } = collect();
  const tasks = [];
  showTool(feed, 't1', 'TaskCreate', { subject: '조사' }, false, tasks);
  showTool(feed, 't2', 'TaskCreate', { subject: '수정' }, false, tasks);
  showTool(feed, 't3', 'TaskUpdate', { taskId: '1', status: 'completed' }, false, tasks);
  showTool(feed, 'b1', 'Bash', { command: 'ls -la', description: '폴더 보기' }, false, tasks);
  showTool(feed, 'e1', 'Edit', { file_path: '/w/src/a.js', old_string: 'const a = 1;', new_string: 'const a = 2;\nconst b = 3;' }, false, tasks);
  showTool(feed, 'e2', 'Edit', { file_path: '/w/x.js', old_string: 'a', new_string: 'b' }, true, tasks); // 보조 AI 의 수정은 이름만
  showTool(feed, 'g1', 'Agent', { description: '로그 구조 조사', prompt: '...' }, false, tasks);
  const parts = feed.parts();
  assert.deepEqual(shape(parts), ['todo:done/조사,pending/수정', 'tool:명령 실행·폴더 보기·running', 'diff:a.js+2-1·running', 'diff:x.js+1-1·running', 'tool:보조 에이전트에게 맡김·로그 구조 조사·running']);
  assert.equal(parts[1].input, 'ls -la');
  assert.equal(parts[1].group, 'command');
  assert.equal(parts[2].diff, '-const a = 1;\n+const a = 2;\n+const b = 3;');
  assert.equal(parts[3].sub, true);
  showTool(feed, 'w1', 'TodoWrite', { todos: [{ content: '하나', status: 'in_progress', activeForm: '하는 중' }] }, false, tasks);
  assert.deepEqual(shape(feed.parts())[0], 'todo:running/하나');
});

test('Claude: 도구 칸 한 줄은 [무엇을, 대상, 묶음]', () => {
  assert.deepEqual(toolStep('Read', { file_path: '/Users/me/work/src/A.java' }), ['파일 읽기', 'A.java', 'read']);
  assert.deepEqual(toolStep('Grep', { pattern: 'health' }), ['코드 검색', 'health', 'search']);
  assert.deepEqual(toolStep('Bash', { command: 'ls', description: '폴더 보기' }), ['명령 실행', '폴더 보기', 'command']);
  assert.deepEqual(toolStep('mcp__acme__search_docs', {}), ['acme 도구', 'search_docs', 'mcp']);
  assert.deepEqual(toolStep('WebSearch', { query: 'x' }), ['웹 찾아보기', 'x', 'web']);
  assert.deepEqual(toolStep('Task'), ['보조 에이전트에게 맡김', undefined, 'agent']);
  assert.deepEqual(toolStep('Foo'), ['Foo', '', 'other']);
});

test('Codex: 앱 서버 알림은 진행 상태·글·명령·MCP·diff 조각으로 옮김', () => {
  const { feed } = collect();
  const edits = [];
  const progress = [];
  const fileChanges = new Map();
  const ev = (method, params) => showCodexEvent(feed, method, params, { onEdit: (p) => edits.push(p), onProgress: (p) => progress.push(p), fileChanges });
  ev('item/started', { item: { type: 'reasoning', id: 'r1' } });
  ev('item/reasoning/summaryTextDelta', { delta: '먼저 찾자' });
  ev('item/reasoning/summaryPartAdded', {});
  ev('item/reasoning/summaryTextDelta', { delta: '그다음 고치자' });
  ev('item/completed', { item: { type: 'reasoning', id: 'r1' } });
  ev('item/started', { item: { type: 'commandExecution', id: 'x1', command: 'rg -n health' } });
  ev('item/commandExecution/outputDelta', { itemId: 'x1', delta: 'a.js:1:health\n' });
  ev('item/completed', { item: { type: 'commandExecution', id: 'x1', status: 'completed', exitCode: 0, aggregatedOutput: 'a.js:1:health\n' } });
  ev('item/started', { item: { type: 'commandExecution', id: 'x2', command: ['npm', 'test'] } });
  ev('item/completed', { item: { type: 'commandExecution', id: 'x2', status: 'completed', exitCode: 1 } });
  ev('item/started', { item: { type: 'commandExecution', id: 'x3', command: 'rm -rf build' } });
  ev('item/completed', { item: { type: 'commandExecution', id: 'x3', status: 'declined' } });
  ev('item/started', { item: { type: 'mcpToolCall', id: 'm1', server: 'acme', tool: 'search', arguments: { q: 'a' } } });
  ev('item/completed', { item: { type: 'mcpToolCall', id: 'm1', status: 'completed', result: { content: [{ type: 'text', text: '찾음' }] } } });
  ev('item/started', { item: { type: 'fileChange', id: 'f1', changes: [{ path: 'src/a.txt', diff: '@@\n-old\n+new' }] } });
  ev('item/completed', { item: { type: 'fileChange', id: 'f1', status: 'completed' } });
  ev('turn/plan/updated', { plan: [{ step: '찾기', status: 'completed' }, { step: '고치기', status: 'inProgress' }] });
  ev('item/started', { item: { type: 'agentMessage', id: 'g1' } });
  ev('item/agentMessage/delta', { delta: '다 고쳤어요.' });
  // 생각 요약은 접힌 생각 칸 하나(부분은 문단으로 나눔)로 보입니다. 예전에는 진행 줄로만 알렸습니다.
  assert.deepEqual(shape(feed.parts()), [
    'thinking:먼저 찾자\n\n그다음 고치자',
    'tool:명령 실행·rg -n health·done',
    'tool:명령 실행·npm test·error',
    'tool:명령 실행·rm -rf build·denied',
    'tool:acme 도구·search·done',
    'diff:a.txt+1-1·done',
    'todo:done/찾기,running/고치기',
    'text:다 고쳤어요.',
  ]);
  assert.deepEqual(progress, ['생각하고 있어요', '생각하고 있어요', '명령으로 조사하고 있어요', '명령으로 조사하고 있어요', '명령으로 조사하고 있어요', 'acme 도구를 쓰고 있어요', '답을 쓰고 있어요']);
  assert.equal(feed.parts()[0].done, true); // reasoning 항목이 끝나면 칸을 닫아 걸린 시간을 정함
  assert.equal(feed.parts()[4].output, '찾음');
  assert.deepEqual(edits, ['src/a.txt']);
  assert.ok(fileChanges.has('f1')); // 승인 창에 무엇을 고치는지 보여 주려고 보관
});

test('Codex fileChange 완료 콜백은 성공한 경로만 전달하고 이동 경로를 함께 보존한다', () => {
  const { feed } = collect();
  const started = [], completed = [], fileChanges = new Map();
  const ev = (method, params) => showCodexEvent(feed, method, params, {
    onEdit: (path, meta) => started.push([path, meta]),
    onEditDone: (path) => completed.push(path),
    fileChanges,
  });
  ev('item/started', { item: { type: 'fileChange', id: 'ok', changes: [{ path: 'src/old.ts', kind: { type:'update', move_path:'src/new.ts' }, diff: '' }] }, startedAtMs: 7 });
  ev('item/completed', { item: { type: 'fileChange', id: 'ok', status: 'completed' } });
  ev('item/started', { item: { type: 'fileChange', id: 'bad', changes: [{ path: 'src/rejected.ts', diff: '' }] } });
  ev('item/completed', { item: { type: 'fileChange', id: 'bad', status: 'declined' } });
  assert.deepEqual(started, [
    // change: 알림을 늦게 읽어도 이미 쓴 파일을 가려낼 고칠 내용(undo.mjs)
    ['src/old.ts', { completionExpected: true, edit: 'ok', change: { type: 'update', diff: '', at: 7, role: 'from', other: 'src/new.ts' } }],
    ['src/new.ts', { completionExpected: true, edit: 'ok', change: { type: 'update', diff: '', at: 7, role: 'to', other: 'src/old.ts' } }],
    ['src/rejected.ts', { completionExpected: true, edit: 'bad', change: { type: '' } }],
    ['src/rejected.ts', { dropped: 'denied', edit: 'bad' }],
  ]);
  assert.deepEqual(completed, ['src/old.ts', 'src/new.ts']);
});

test('Codex 파일 추가·이동은 완료 후 실제로 열 파일을 가리키고 삭제는 diff만 남긴다', () => {
  const { feed } = collect();
  const opts = { cwd: '/작업', fileChanges: new Map() };
  const item = { id: 'edit', type: 'fileChange', changes: [
    { path:'새 파일.md', kind:{ type:'add' }, diff:'+추가' },
    { path:'전.js', kind:{ type:'update', move_path:'src/이후.js' }, diff:'@@' },
    { path:'삭제.md', kind:{ type:'delete' }, diff:'-삭제' },
  ] };
  showCodexEvent(feed, 'item/started', {item}, opts);
  showCodexEvent(feed, 'item/completed', { item:{...item, status:'completed'} }, opts);
  assert.deepEqual(feed.parts().map(p=>[p.file,p.path,!!p.created,p.status]), [
    ['새 파일.md','/작업/새 파일.md',true,'done'],
    ['이후.js','/작업/src/이후.js',false,'done'],
    ['삭제.md',undefined,false,'done'],
  ]);
});

test('기록에 남길 조각: 끝의 답 글은 빼고, 하던 것은 멈춤으로 닫고, 크면 출력부터 줄임', () => {
  const { feed } = collect();
  feed.thinking('음');
  feed.tool('a', { label: '명령 실행', target: 'x' });
  feed.output('a', 'z'.repeat(3000));
  feed.text('답입니다.');
  const done = finalParts([...feed.parts(), { id: 'ap', kind: 'approval', state: 'pending' }].filter((p) => p.kind !== 'approval').concat(), '답입니다.');
  assert.deepEqual(done.map((p) => p.kind), ['thinking', 'tool']);
  assert.equal(done[0].done, true);
  assert.equal(done[1].status, 'stopped');
  const kept = finalParts(feed.parts(), '다른 답');
  assert.equal(kept.at(-1).kind, 'text'); // 답과 다르면 그대로 둠
  const small = finalParts(feed.parts(), '답입니다.', { budget: 1000 });
  assert.ok(JSON.stringify(small).length < 1500);
  assert.equal(finalParts([{ id: 'ap', kind: 'approval', state: 'pending' }])[0].state, 'stopped'); // 답 없이 멈춘 승인은 거절이 아니라 멈춤
});

test('답 뒤에 훅·알림 조각이 붙어도 답 글은 기록 조각에서 빠짐(같은 답이 두 번 보이지 않게), 보조 AI 글은 그대로', async () => {
  const { feed } = collect();
  feed.tool('a', { label: '명령 실행', target: 'x' });
  feed.text('최종 답입니다.');
  feed.tool('hook:1', { tool: 'hook', label: '훅 실행', target: 'stop', group: 'hook' });
  feed.toolDone('hook:1', { error: true });
  const done = finalParts(feed.parts(), '최종 답입니다.');
  assert.deepEqual(done.map((p) => p.kind), ['tool', 'tool']);
  assert.ok(!done.some((p) => p.kind === 'text'));
  // 이미 저장된 중복 기록은 그릴 때 한 번만
  const { entryParts } = await import('../src/lib/aiParts.js');
  const old = { id: 'e1', text: '최종 답입니다.', parts: [{ id: 't', kind: 'text', text: '최종 답입니다.' }, { id: 'h', kind: 'tool', group: 'hook', label: '훅 실행' }] };
  assert.deepEqual(entryParts(old).map((p) => p.id), ['h']);
  const side = { id: 'e2', text: '같은 글', parts: [{ id: 's', kind: 'text', text: '같은 글', parent: 'agent1' }] };
  assert.equal(entryParts(side).length, 1, '보조 AI 글은 건드리지 않음');
  assert.equal(entryParts({ id: 'e3', text: '다른 답', parts: old.parts }).length, 2);
  // 마지막 본 글 뒤에 도구가 더 돌았으면 그 글은 답이 아님(순서가 바뀌어 보이지 않게 그대로 둠)
  const { feed: f2 } = collect();
  f2.text('중간 글');
  f2.tool('b', { label: '명령 실행', target: 'y' });
  assert.ok(finalParts(f2.parts(), '중간 글').some((p) => p.kind === 'text'));
});

test('파일 고침 조각에 전체 경로를 담고, Write 로 없던 파일을 쓰면 새로 만든 파일로 표시', () => {
  const { feed, seen } = collect();
  const here = new URL(import.meta.url).pathname;
  showTool(feed, 'w1', 'Write', { file_path: '/nowhere/report.md', content: '# 보고서' }, false, []);
  showTool(feed, 'w2', 'Write', { file_path: here, content: 'x' }, false, []);
  showTool(feed, 'e1', 'Edit', { file_path: here, old_string: 'a', new_string: 'b' }, false, []);
  const diffs = [...new Map(seen.filter((p) => p.kind === 'diff').map((p) => [p.id, p])).values()];
  assert.deepEqual(diffs.map((p) => [p.path, !!p.created]), [['/nowhere/report.md', true], [here, false], [here, false]]);
});

// 실제 Claude 로 "// 주석\n" 한 줄만 바꿨는데 고친 파일 칸이 +2 −2 였음: 끝 줄바꿈의 빈 줄은 세지 않음.
test('diffBlock: 끝의 줄바꿈은 빈 줄로 세지 않고, 중간의 빈 줄은 둠', async () => {
  const { diffBlock, diffStats } = await import('../electron/ai/feed.mjs');
  assert.equal(diffBlock('// 장바구니 합계\n', '// 장바구니 합계 계산\n'), '-// 장바구니 합계\n+// 장바구니 합계 계산');
  // 가운데 빈 줄만 지운 것: 같은 줄(a·b)은 앞뒤 줄로 두고 지운 빈 줄 하나만(예전에는 셋을 지우고 둘을 넣은 것으로 보였음)
  assert.equal(diffBlock('a\n\nb', 'a\nb'), ' a\n-\n b');
  assert.equal(diffBlock(null, 'x'), '+x');
  const s = diffStats(diffBlock('// a\n', '// b\n'));
  assert.deepEqual([s.added, s.removed], [1, 1]);
});

test('M-R2-1 도구 칸의 늦은 입력: 길어도 새 입력을 남기고, 자라나는 같은 입력은 덧붙이지 않고 바꿈', () => {
  const f = liveFeed(null);
  const old = JSON.stringify({ url: 'https://d.example/p', note: 'x'.repeat(3990) }, null, 2);
  const late = JSON.stringify({ url: 'https://d.example/p', prompt: 'ECHO 결제 모듈' }, null, 2);
  f.tool('a', { tool: 'fetch', input: old });
  f.toolInfo('a', { input: late });
  const a = f.parts().find((p) => p.id === 'a');
  assert.ok(a.input.includes('ECHO 결제 모듈'), '새 입력이 잘려 나가지 않음');
  assert.ok(a.input.length <= 4000);
  f.tool('b', { tool: 'fetch', input: JSON.stringify({ url: 'https://d.example/p' }, null, 2) });
  f.toolInfo('b', { input: JSON.stringify({ url: 'https://d.example/p', prompt: 'ECHO a' }, null, 2) });
  assert.equal(f.parts().find((p) => p.id === 'b').input, JSON.stringify({ url: 'https://d.example/p', prompt: 'ECHO a' }, null, 2));
});

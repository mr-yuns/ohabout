// 입력칸 위 상태 줄의 "지금 하는 일"(lib/aiDoing.js): 조각 → 글(ko·en), 틈에서 늦게 돌아가기, 조각으로 안 보이는 단계
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOLD_MS, WRITE_MS, doingLabel, doingOf, doingStep, useDoing, waitsForMe } from '../src/lib/aiDoing.js';
import { liveFeed } from '../electron/ai/feed.mjs';
import { updateTranslator } from '../electron/ai/acp.mjs';
import { setLocale, t } from '../core/i18n/index.mjs';

let seq = 0;
const tool = (group, status = 'running', extra = {}) => ({ id: `t${++seq}`, kind: 'tool', tool: 'x', group, status, sub: false, ...extra });
const say = (parts, opt) => doingLabel(doingOf(parts, opt));
const inEn = (fn) => { setLocale('en'); try { return fn(); } finally { setLocale('ko'); } };
setLocale('ko');
/** 시각마다 조각을 넣어 보이는 글을 차례로 */
const play = (steps) => { let cur = null; return steps.map(([now, parts, opt]) => { cur = doingStep(cur, parts, { ...opt, now }); return doingLabel(cur.shown); }); };

test('도구 하나·여럿·섞임: 가장 늦게 시작한 종류의 글, 그 종류가 둘 이상이면 개수, 끝난 것은 세지 않음', () => {
  assert.equal(say([tool('command')]), '명령을 실행하는 중');
  const two = [tool('command', 'done'), tool('command'), tool('command')];
  assert.equal(say(two), '명령 2개를 실행하는 중');
  assert.equal(inEn(() => say(two)), 'Running 2 commands');
  assert.equal(say([tool('command'), tool('command'), tool('read')]), '파일을 읽는 중', '늦게 시작한 종류');
  assert.equal(say([tool('read'), tool('command'), tool('read')]), '파일 2개를 읽는 중', '사이에 다른 종류가 있어도 같은 종류를 셈');
  assert.equal(say([tool('command'), tool('read', 'done')]), '명령을 실행하는 중', '늦게 시작했어도 끝난 것은 아님');
  assert.equal(say([{ id: 'd1', kind: 'diff', file: 'a.js', status: 'running' }]), '파일을 고치는 중');
  assert.equal(say([{ id: 'd:0', kind: 'diff', status: 'running' }, { id: 'd:1', kind: 'diff', status: 'running' }]), '파일 2개를 고치는 중', 'Codex 의 여러 파일 고치기');
  assert.equal(say([tool('other')]), '도구를 사용하는 중', '모르는 묶음은 대화 줄과 같은 글');
});

test('새 문구는 종류마다 ko·en 이 있고 영어는 단수·복수가 맞음', () => {
  for (const kind of ['read', 'command', 'edit', 'mcp', 'agent', 'hook', 'imageView', 'imageGen']) {
    assert.match(doingLabel({ kind, n: 3 }), /3.*는 중$/, kind);
    const [one, many] = inEn(() => [t(`ai.live.many.${kind}`, { n: 1 }), doingLabel({ kind, n: 3 })]);
    assert.match(many, /\b3\b/);
    assert.match(one, /\b1\b/);
    assert.doesNotMatch(one, /(files|commands|tools|agents|hooks|images)\b/, one);
  }
  // 찾기·웹은 개수를 세지 않아요
  for (const n of [1, 4]) assert.deepEqual(['search', 'web'].map((kind) => doingLabel({ kind, n })), ['코드를 찾는 중', '웹을 찾는 중']);
});

test('끝나지 않은 도구 뒤에 시작한 생각·답 글이 먼저 보이고, 글이 멎으면 도는 도구로 돌아감', () => {
  const server = tool('command'); // 개발 서버처럼 끝나지 않는 명령
  const agent = tool('agent');
  const k = { id: 'k', kind: 'thinking', text: '음', done: false };
  const x = (text) => ({ id: 'x', kind: 'text', text });
  assert.equal(say([server, k]), '생각하는 중');
  assert.equal(say([agent, x('답')], { agents: 1 }), '답을 쓰는 중', '백그라운드 보조 에이전트가 도는 동안');
  assert.equal(say([server, x('볼게요'), tool('read')]), '파일을 읽는 중', '글보다 늦게 시작한 도구');
  assert.equal(say([server, { ...k, done: true }]), '명령을 실행하는 중', '끝난 생각');
  assert.deepEqual(play([[0, [server]], [100, [server, k]], [900, [server, { ...k, done: true }, x('가')]], [2000, [server, k, x('가나')]], [2000 + WRITE_MS, [server, k, x('가나')]], [6000, [server, k, x('가나다')]]]),
    ['명령을 실행하는 중', '생각하는 중', '답을 쓰는 중', '답을 쓰는 중', '명령을 실행하는 중', '답을 쓰는 중']);
  assert.equal(doingStep(doingStep(null, [server, x('가')], { now: 0 }), [server, x('가')], { now: WRITE_MS }).wakeAt, 0, '돌아간 뒤에는 다시 볼 때가 없음');
});

test('사람의 답을 기다리는지: 승인 요청과 질문(폰 상태 줄·진행 칸이 함께 써요)', () => {
  assert.equal(waitsForMe([tool('command'), { id: 'a', kind: 'approval', state: 'pending' }]), true);
  assert.equal(waitsForMe([{ id: 'q', kind: 'question', state: 'asking' }]), true);
  assert.equal(waitsForMe([{ id: 'a', kind: 'approval', state: 'once' }, { id: 'q', kind: 'question', state: 'answered' }, tool('command')]), false);
  for (const none of [[], null, undefined, [null]]) assert.equal(waitsForMe(none), false);
});

test('보조 에이전트: 그것만 돌면 화면이 세는 수로, 다른 도구와 함께면 그 도구가 앞, 그 안의 일은 본 차례로 세지 않음', () => {
  const agents = [tool('agent'), tool('agent')];
  assert.equal(say(agents, { agents: 3 }), '보조 에이전트 3개가 일하는 중', '작업판의 수(꼬리와 같은 값)');
  assert.equal(say(agents), '보조 에이전트 2개가 일하는 중', '수를 모르면 도는 줄');
  assert.equal(say([tool('agent')], { agents: 1 }), '보조 에이전트 1개가 일하는 중');
  assert.deepEqual(inEn(() => [say([tool('agent')]), say(agents, { agents: 3 })]), ['1 sub-agent working', '3 sub-agents working']);
  assert.equal(say([tool('command'), ...agents], { agents: 2 }), '명령을 실행하는 중', '보조 에이전트가 늦게 시작했어도 도구 글이 앞');
  const inside = [tool('command', 'running', { sub: true, parent: agents[0].id }), { id: 's1', kind: 'text', text: '보조 글', parent: agents[0].id }];
  assert.equal(say([...agents, ...inside], { agents: 2 }), '보조 에이전트 2개가 일하는 중');
  assert.equal(say([tool('agent', 'done'), ...inside], { agents: 1 }), '', '백그라운드로 도는 보조 에이전트의 일을 본 차례로 보이지 않음');
  assert.equal(say([{ ...tool('other'), tool: 'agent' }]), '보조 에이전트가 일하는 중', 'Codex 가 보조 에이전트를 기다림(수를 모름)');
});

test('생각·답 쓰기·틈·승인 대기·빈 조각', () => {
  assert.equal(say([tool('read', 'done'), { id: 'k', kind: 'thinking', text: '음', done: false }]), '생각하는 중');
  assert.equal(say([{ id: 'k', kind: 'thinking', text: '음', done: true, ms: 10 }]), '', '끝난 생각');
  assert.equal(say([{ id: 'x', kind: 'text', text: '답' }]), '답을 쓰는 중');
  assert.equal(inEn(() => say([{ id: 'x', kind: 'text', text: 'Hi' }])), 'Writing an answer');
  assert.equal(say([{ id: 'x', kind: 'text', text: '볼게요' }, tool('read', 'done')]), '', '도구가 끝나고 다음 신호 전');
  assert.equal(say([{ id: 'x', kind: 'text', text: '' }]), '', '아직 빈 글');
  assert.equal(say([tool('command'), { id: 'a', kind: 'approval', state: 'pending' }]), '', '승인을 기다리는 도구는 도는 것이 아님');
  assert.equal(say([tool('command'), { id: 'a', kind: 'approval', state: 'once' }]), '명령을 실행하는 중');
  assert.equal(say([{ id: 'q', kind: 'question', state: 'asking' }]), '');
  for (const none of [[], null, undefined, [null]]) assert.deepEqual(doingOf(none), { kind: '', n: 0 });
});

test('ACP 가 보내는 모양도 같은 코드로: 읽기 → 고치기(도구 칸과 고친 파일 칸이 함께여도 하나) → 답', () => {
  const feed = liveFeed(null, { persist: false });
  const put = updateTranslator(feed, { cwd: '/w' });
  const now = () => say(feed.parts());
  put({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: '보자' } });
  assert.equal(now(), '생각하는 중');
  put({ sessionUpdate: 'tool_call', toolCallId: 'a', kind: 'read', title: 'Read', status: 'in_progress', locations: [{ path: '/w/a.js' }] });
  put({ sessionUpdate: 'tool_call', toolCallId: 'b', kind: 'read', title: 'Read', status: 'in_progress', locations: [{ path: '/w/b.js' }] });
  assert.equal(now(), '파일 2개를 읽는 중');
  put({ sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'completed' });
  assert.equal(now(), '파일을 읽는 중');
  put({ sessionUpdate: 'tool_call_update', toolCallId: 'b', status: 'completed' });
  assert.equal(now(), '');
  put({ sessionUpdate: 'tool_call', toolCallId: 'c', kind: 'other', title: 'patch', status: 'in_progress', content: [{ type: 'diff', path: '/w/a.js', oldText: 'a', newText: 'b' }] });
  assert.equal(now(), '파일을 고치는 중', '도구 칸과 고친 파일 칸을 둘로 세지 않음');
  put({ sessionUpdate: 'tool_call_update', toolCallId: 'c', status: 'completed' });
  put({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '고쳤어요' } });
  assert.equal(now(), '답을 쓰는 중');
});

test('새 일은 바로, "작업 중"으로 돌아가는 것만 잠깐 늦게(그 사이 새 일이 오면 깜빡이지 않음)', () => {
  const run = tool('command');
  const done = { ...run, status: 'done' };
  const read = tool('read');
  assert.deepEqual(play([[0, [run]], [100, [done]], [100 + HOLD_MS - 1, [done]], [100 + HOLD_MS, [done]]]), ['명령을 실행하는 중', '명령을 실행하는 중', '명령을 실행하는 중', '']);
  assert.deepEqual(play([[0, [run]], [100, [done]], [200, [done, read]]]), ['명령을 실행하는 중', '명령을 실행하는 중', '파일을 읽는 중']);
  // 틈에 조각이 자꾸 바뀌어도(보조 에이전트 소식 등) 늦추는 시간이 늘지 않음
  assert.deepEqual(play([[0, [run]], [100, [done]], [400, [{ ...done }]], [650, [{ ...done }]]]).at(-1), '');
  assert.equal(doingStep(doingStep(null, [run], { now: 0 }), [done], { now: 100 }).wakeAt, 100 + HOLD_MS);
  assert.deepEqual(play([[0, [done]]]), [''], '처음부터 틈이면 바로 작업 중');
});

test('답 글이 더 자라지 않으면 "답을 쓰는 중"을 이어 가지 않음', () => {
  const x = (text) => [{ id: 'x', kind: 'text', text }];
  assert.deepEqual(play([[0, x('가')], [1000, x('가나')], [1000 + WRITE_MS - 1, x('가나')], [1000 + WRITE_MS, x('가나')], [9000, x('가나다')]]),
    ['답을 쓰는 중', '답을 쓰는 중', '답을 쓰는 중', '', '답을 쓰는 중']);
});

test('조각으로 안 보이는 단계: 기록 요약·검토·다시 시도만(언제 끝났는지 확실한 것), 훅은 쓰지 않음, 도는 도구가 먼저', () => {
  const gap = [tool('read', 'done')];
  const at = (progress, parts = gap) => play([[0, parts, { progress }]])[0];
  assert.equal(at(t('notes.local.status.compacting')), '기록을 줄이는 중');
  assert.equal(at(t('agents.progress.compacting')), '기록을 요약해 줄이는 중');
  assert.equal(at(t('agents.progress.reviewing')), '변경을 검토하는 중');
  assert.equal(at(t('agents.progress.reviewing'), [tool('command')]), '명령을 실행하는 중');
  for (const k of ['agents.progress.hook', 'agents.progress.runCommand', 'agents.progress.thinking']) assert.equal(at(t(k)), '', k);
  const ko = t('agents.progress.reviewing');
  assert.equal(inEn(() => at(ko)), 'Reviewing the changes', '폰과 Mac 의 언어가 달라도 보는 사람의 언어로');
  // 다시 시도: 그 뒤로 새 조각이 오면 끝난 것
  const retry = { progress: t('notes.local.status.retryingN', { n: 2 }) };
  assert.deepEqual(play([[0, gap], [1000, gap, retry], [5000, [...gap], retry], [6000, [...gap, tool('read', 'done')], retry], [6000 + HOLD_MS, [...gap, tool('read', 'done')], retry]]).slice(0, 4),
    ['', '다시 시도하는 중 · 2번째', '다시 시도하는 중 · 2번째', '다시 시도하는 중 · 2번째']);
  // 화면을 열 때 이미 있던 글은 끝난 다시 시도일 수 있어 쓰지 않음
  assert.deepEqual(play([[0, gap, retry], [1000, gap, retry]]), ['', '']);
});

test('계획 쓰기(Codex item/plan/delta): 실행부가 끝나면 지우므로 그동안만, 앞의 생각·도구보다 먼저, 새 조각이 오면 그 일', () => {
  const plan = { progress: t('agents.progress.writingPlan') };
  const k = { id: 'k', kind: 'thinking', text: '음', done: false };
  const read = tool('read');
  assert.deepEqual(play([[0, [k]], [100, [k], plan], [9000, [k], plan], [9100, [k, read], plan], [9200, [k, read]]]),
    ['생각하는 중', '계획을 쓰는 중', '계획을 쓰는 중', '파일을 읽는 중', '파일을 읽는 중']);
  assert.deepEqual(play([[0, [], plan], [100, [], { progress: '' }], [100 + HOLD_MS, [], { progress: '' }]]), ['계획을 쓰는 중', '계획을 쓰는 중', '']);
  assert.equal(inEn(() => play([[0, [], plan]])[0]), 'Writing the plan');
  assert.equal(play([[0, [{ id: 'a', kind: 'approval', state: 'pending' }], plan]])[0], '', '승인을 기다리는 동안은 아님');
});

test('useDoing: 늦춘 때가 되면 스스로 다시 그리고, 화면이 닫히면 타이머를 남기지 않음', async (ctx) => {
  const doc = { nodeType: 9, addEventListener() {}, removeEventListener() {} };
  const box = { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, addEventListener() {}, removeEventListener() {}, textContent: '' };
  const view = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} };
  doc.defaultView = view;
  const before = { window: globalThis.window, document: globalThis.document, IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: view, document: doc, IS_REACT_ACT_ENVIRONMENT: true });
  ctx.after(() => { for (const [k, v] of Object.entries(before)) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; } });
  const { default: React, act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  ctx.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1000 });
  const waits = new Set();
  const set = globalThis.setTimeout, clear = globalThis.clearTimeout;
  globalThis.setTimeout = (fn, ms) => { const id = set(() => { waits.delete(id); fn(); }, ms); waits.add(id); return id; };
  globalThis.clearTimeout = (id) => { waits.delete(id); clear(id); };
  ctx.after(() => { globalThis.setTimeout = set; globalThis.clearTimeout = clear; });
  const seen = [];
  const Line = ({ parts }) => { seen.push(doingLabel(useDoing(parts))); return null; };
  const root = createRoot(box);
  const draw = (parts) => act(async () => root.render(React.createElement(Line, { parts })));
  const run = tool('command');
  await draw([run]);
  assert.equal(waits.size, 0, '도는 동안은 타이머가 없음');
  await draw([{ ...run, status: 'done' }]);
  assert.equal(seen.at(-1), '명령을 실행하는 중');
  assert.equal(waits.size, 1);
  await act(async () => ctx.mock.timers.tick(HOLD_MS + 10));
  assert.equal(seen.at(-1), '', '새 조각이 없어도 스스로 돌아감');
  await draw([{ id: 'x', kind: 'text', text: '가' }]);
  assert.equal(waits.size, 1, '글이 멎는지 볼 타이머');
  await act(async () => root.unmount());
  assert.equal(waits.size, 0, '닫히면 치움');
});

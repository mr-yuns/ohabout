// 일하는 중에 끼워 넣은 내 말(steered)을 보낸 자리에 그리기: 순수 재배치(lib/steerOrder.js)·폰으로 보내는 자리(remoteAi slimEntry)·
// 조정부가 남기는 자리(streamId·afterPart, 답 줄의 steers)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeSteers, splitParts, liveSegments, steerAnchor } from '../src/lib/steerOrder.js';
import { entryFlags, entryTook } from '../src/lib/aiParts.js';
import { foldBgEdits } from '../src/lib/aiTasks.js';
import { slimEntry, slimPage } from '../electron/remoteAi.mjs';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');

const tool = (id, extra = {}) => ({ id, kind: 'tool', tool: 'Read', label: '읽기', target: `${id}.js`, group: 'read', status: 'done', ...extra });
const text = (id, t) => ({ id, kind: 'text', text: t });
const at = (s) => new Date(Date.UTC(2026, 11, 21, 3, 0, s)).toISOString();
const types = (rows) => rows.map((e) => `${e.type}:${e.id}`);
const ids = (parts) => parts.map((p) => p.id);

test('한 번 끼워 넣기: 그때까지 한 일 → 끼워 넣은 말 → 그 뒤의 일·답 순서, 기록 줄 자체는 그대로', () => {
  const first = { id: 'm1', type: 'me', text: '고쳐 줘', at: at(0) };
  const steer = { id: 'm2', type: 'me', text: '테스트도', steered: true, streamId: 'c1', afterPart: 't2', at: at(20) };
  const ai = { id: 'a1', type: 'ai', text: '다 했어요', streamId: 'c1', at: at(60), took: 60e3, parts: [tool('t1'), text('t2', '먼저 읽었어요'), tool('t3'), tool('t4')] };
  const entries = [first, steer, ai];
  const snapshot = JSON.stringify(entries);
  const { rows, live } = placeSteers(entries);
  assert.deepEqual(types(rows), ['me:m1', 'aiSteps:a1~0', 'me:m2', 'ai:a1']);
  assert.deepEqual(ids(rows[1].parts), ['t1', 't2']);
  assert.deepEqual(ids(rows[3].parts), ['t3', 't4']);
  assert.deepEqual(ids(rows[3].turnParts), ['t1', 't2', 't3', 't4'], '바뀐 파일 카드는 차례 전체로 셈');
  assert.equal(rows[2], steer, '끼워 넣은 말은 같은 줄을 그대로 씀(복사·고쳐 보내기 판단이 같음)');
  // 걸린 시간: 시작(60초 전)→끼워 넣은 때(20초)→끝(60초)
  assert.equal(rows[1].took, 20e3);
  assert.equal(rows[3].took, 40e3);
  assert.deepEqual(live, []);
  assert.equal(JSON.stringify(entries), snapshot, '기록 자료는 바꾸지 않음');
  // 고쳐 보내기·다시 하기·"답을 받지 못했어요"
  const flags = entryFlags(rows);
  assert.equal(flags.lastMe, 0, '끼워 넣은 말은 고쳐 보내기 대상이 아님');
  assert.equal(flags.lastAi, 3);
  assert.ok(flags.flags.every((f) => !f.unanswered));
  assert.deepEqual(entryTook(rows), [0, 0, 0, 40e3]);
});

test('여러 번 끼워 넣기·조각 0개·자리 조각을 찾지 못함·보조 AI 안의 조각은 부모 쪽에', () => {
  const parts = [tool('t1'), tool('ag', { group: 'agent', tool: 'Agent' }), tool('k1', { parent: 'ag' }), tool('t2'), tool('k2', { parent: 'ag' }), text('t3', '마무리')];
  const entries = [
    { id: 'm1', type: 'me', text: '시작', at: at(0) },
    { id: 's0', type: 'me', text: '맨 처음 덧붙임', steered: true, streamId: 'c9', afterPart: '', at: at(1) },
    { id: 's1', type: 'me', text: '하나', steered: true, streamId: 'c9', afterPart: 'k1', at: at(10) },
    { id: 's2', type: 'me', text: '둘', steered: true, streamId: 'c9', afterPart: 't2', at: at(20) },
    { id: 'a9', type: 'ai', text: '끝', streamId: 'c9', at: at(30), parts },
  ];
  const { rows } = placeSteers(entries);
  // 조각이 없을 때 끼워 넣은 말은 한 일 없이 바로, 빈 묶음은 줄을 만들지 않음
  assert.deepEqual(types(rows), ['me:m1', 'me:s0', 'aiSteps:a9~1', 'me:s1', 'aiSteps:a9~2', 'me:s2', 'ai:a9']);
  assert.deepEqual(ids(rows[2].parts), ['t1', 'ag', 'k1', 'k2'], '나중에 온 보조 AI 안의 조각(k2)도 부모 칸 묶음에');
  assert.deepEqual(ids(rows[4].parts), ['t2']);
  assert.deepEqual(ids(rows[6].parts), ['t3']);
  assert.equal(rows[2].took, undefined, '걸린 시간을 모르면 나누지 않음');
  // 자리 조각이 기록에서 빠졌으면(빈 글 등) 맨 끝, 자리가 거꾸로 와도 앞 자리보다 앞으로 가지 않음
  assert.deepEqual(splitParts(parts, ['nope']).map(ids), [ids(parts), []]);
  assert.deepEqual(splitParts(parts, ['t2', 't1']).map(ids), [['t1', 'ag', 'k1', 't2', 'k2'], [], ['t3']]);
  assert.deepEqual(splitParts([], ['']).map(ids), [[], []]);
});

test('자리 표시가 없는 옛 기록·다른 차례는 예전처럼(같은 배열), 오류 줄(멈춤)도 나눔', () => {
  const old = [{ id: 'm1', type: 'me', text: 'a' }, { id: 'm2', type: 'me', text: 'b', steered: true }, { id: 'a1', type: 'ai', text: 'c', streamId: 'c1', parts: [tool('t1')] }];
  assert.equal(placeSteers(old).rows, old);
  // 답 줄이 다른 차례면 옮기지 않음(그 차례의 답이 없음)
  const other = [{ id: 'm2', type: 'me', text: 'b', steered: true, streamId: 'c1', afterPart: 't1' }, { id: 'a2', type: 'ai', text: 'c', streamId: 'c2', parts: [tool('t1')] }];
  assert.deepEqual(types(placeSteers(other).rows), ['me:m2', 'ai:a2']);
  const stopped = [{ id: 'm2', type: 'me', text: 'b', steered: true, streamId: 'c1', afterPart: 't1' }, { id: 'e1', type: 'error', stopped: true, text: '멈췄어요', streamId: 'c1', parts: [tool('t1'), tool('t2')] }];
  const r = placeSteers(stopped).rows;
  assert.deepEqual(types(r), ['aiSteps:e1~0', 'me:m2', 'error:e1']);
  assert.deepEqual(ids(r[2].parts), ['t2']);
  // 차례 사이 편집 묶기(foldBgEdits)와 함께: 편집 줄은 그대로 답 줄에 붙고 나눈 마지막 줄이 가짐
  const bg = { id: 'b1', type: 'ai', auto: 'edit', undo: { files: ['a.js'] }, text: '고침' };
  const withBg = placeSteers(foldBgEdits([bg, ...stopped.slice(0, 1), { ...stopped[1], type: 'ai', stopped: false }])).rows;
  assert.ok(withBg.some((e) => e.type === 'ai' && e.id === 'e1'));
});

test('일하는 중: 그 차례에 끼워 넣은 말은 기록 줄에서 빼 진행 조각 사이에(같은 자리 규칙)', () => {
  const steer = { id: 's1', type: 'me', text: '이것도', steered: true, streamId: 'c5', afterPart: 'p2', at: at(5) };
  const entries = [{ id: 'm1', type: 'me', text: '시작' }, steer];
  const { rows, live } = placeSteers(entries, { liveStreamId: 'c5' });
  assert.deepEqual(types(rows), ['me:m1']);
  assert.deepEqual(live, [{ entry: steer, after: 'p2' }]);
  const segs = liveSegments([tool('p1'), tool('p2'), tool('p3')], live);
  assert.deepEqual(segs.map((s) => [ids(s.parts), s.me?.id || null]), [[['p1', 'p2'], 's1'], [['p3'], null]]);
  assert.deepEqual(liveSegments([tool('p1')], []).map((s) => ids(s.parts)), [['p1']]);
  // 진행이 끝나 답 줄이 오면 그 답 줄 쪽으로
  const done = placeSteers([...entries, { id: 'a5', type: 'ai', text: '끝', streamId: 'c5', parts: [tool('p1'), tool('p2'), tool('p3')] }], { liveStreamId: null });
  assert.deepEqual(types(done.rows), ['me:m1', 'aiSteps:a5~0', 'me:s1', 'ai:a5']);
  // 다른 차례가 도는 중이면 진행 칸으로 옮기지 않음
  assert.deepEqual(types(placeSteers(entries, { liveStreamId: 'c6' }).rows), ['me:m1', 'me:s1']);
});

test('끼워 넣을 때 기록할 자리: 마지막 조각 번호(빈 글 조각은 건너뜀), 조각이 없으면 빈 글', () => {
  assert.equal(steerAnchor([tool('t1'), text('t2', '  ')]), 't1');
  assert.equal(steerAnchor([tool('t1'), text('t2', '읽는 중')]), 't2');
  assert.equal(steerAnchor([]), '');
});

test('폰으로 보내는 자료: 내 말에 자리(streamId·afterPart), 답 줄에 폰 쪽 조각 번호로 바꾼 steers. 폰은 같은 함수로 그 자리에', () => {
  const steer = { id: 's1', type: 'me', text: '이것도', steered: true, streamId: 'c1', afterPart: 't2', at: at(5) };
  const ai = { id: 'a1', type: 'ai', text: '다 했어요', streamId: 'c1', at: at(9), took: 9e3, steers: [{ id: 's1', after: 't2' }],
    parts: [tool('t1'), text('t2', '먼저 읽었어요'), { id: 'e0', kind: 'text', text: '  ' }, tool('t3')] };
  const me = slimEntry(steer);
  assert.deepEqual([me.steered, me.streamId, me.afterPart], [true, 'c1', 't2']);
  assert.equal(slimEntry({ id: 'x', type: 'me', text: 'a' }).afterPart, undefined, '보통 말에는 없음');
  const slim = slimEntry(ai);
  assert.deepEqual(slim.parts.map((p) => p.id), ['p1', 'p2', 'p3']);
  assert.deepEqual(slim.steers, [{ id: 's1', after: 'p2' }]);
  // 폰: 받은 줄로 같은 재배치(폰 쪽 번호 기준)
  const phone = placeSteers([{ id: 'm1', type: 'me', text: '시작' }, me, slim]).rows;
  assert.deepEqual(types(phone), ['me:m1', 'aiSteps:a1~0', 'me:s1', 'ai:a1']);
  assert.deepEqual(ids(phone[1].parts), ['p1', 'p2']);
  assert.deepEqual(ids(phone[3].parts), ['p3']);
  // 쪽으로 보낼 때도(조각이 자리에 안 들어가 빠져도 steers 는 남아 맨 끝 규칙)
  const page = slimPage([steer, ai]);
  assert.deepEqual(page[1].steers, [{ id: 's1', after: 'p2' }]);
  // 조각 없는 답 줄·자리 조각이 없는 경우
  assert.deepEqual(slimEntry({ ...ai, parts: undefined }).steers, [{ id: 's1', after: '' }]);
  assert.deepEqual(slimEntry({ ...ai, steers: [{ id: 's1', after: 'gone' }] }).steers, [{ id: 's1', after: 'p3' }]);
  // 멈춘 줄: 글 조각은 따로(said) 보내도 자리는 거르기 전 조각으로 셈
  const stop = slimEntry({ id: 'e1', type: 'error', stopped: true, text: '멈췄어요', streamId: 'c1', steers: [{ id: 's1', after: 't2' }], parts: [tool('t1'), text('t2', '읽었어요'), tool('t3')] });
  assert.deepEqual(stop.steers, [{ id: 's1', after: 'p1' }]);
});

function startOrch(runner) {
  const me = { id: 1, name: '윤시험', email: 'me@test.local' };
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'claude' }], flow: false, title: '주문 취소 개선' });
  const disk = fakeDisk({});
  const logs = [];
  const orch = new Orchestrator({ connection: server.connect(me), askApproval: async () => 'deny', deviceId: 'd1', liveDelay: 5, deps: { store: disk.store, logs: disk.logs, runners: { claude: runner, codex: runner }, sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {} } } });
  orch.on('log', (roomId, e) => logs.push(e));
  orch.setUser(me);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true } });
  return { orch, logs };
}

test('조정부: 끼워 넣은 말에 그 차례·그때 마지막 조각을 남기고, 차례의 답 줄에 자리 목록(steers)을 남김', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  let args0;
  const runner = async (args) => {
    args0 = args;
    args.onPart?.(tool('t1'));
    args.onPart?.(text('t2', '읽었어요'));
    args.onSteer?.({ send: async () => true });
    await gate;
    args.onPart?.(tool('t3'));
    args.onSteer?.(null);
    return { text: '답', sessionId: 'S1', blocked: [] };
  };
  const { orch, logs } = startOrch(runner);
  orch.chat(1, '오래 걸리는 일');
  await until(() => orch.steers.has(1) && orch.live.parts(1).length === 2, '조각 두 개와 통로');
  assert.deepEqual(await orch.steer(1, '이것도'), { ok: true });
  const steered = logs.find((e) => e.steered);
  assert.equal(steered.streamId, orch.live.streamId(1));
  assert.equal(steered.afterPart, 't2');
  release();
  await until(() => logs.some((e) => e.type === 'ai'), '답');
  const ai = logs.find((e) => e.type === 'ai');
  assert.equal(ai.streamId, steered.streamId);
  assert.deepEqual(ai.steers, [{ id: steered.id, after: 't2' }]);
  assert.ok(args0);
  const { rows } = placeSteers(logs);
  assert.deepEqual(rows.map((e) => e.type), ['me', 'aiSteps', 'me', 'ai']);
  assert.deepEqual(ids(rows.at(-1).parts), ['t3']);
  // 다음 차례의 답에는 지난 자리를 붙이지 않음
  assert.deepEqual(orch.steersOf(1, steered.streamId), {});
});

test('Mac 대화 칸(AiChat): 끝난 차례·일하는 중 모두 끼워 넣은 말이 그 자리에, 옛 기록은 예전처럼(ko·en)', async () => {
  const { build } = await import('esbuild');
  const path = await import('node:path');
  const fs = await import('node:fs');
  const { pathToFileURL } = await import('node:url');
  const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-steer-order-'));
  try {
    const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
    const entry = path.join(dir, 'entry.jsx');
    fs.writeFileSync(entry, [
      `export { I18nProvider } from ${JSON.stringify(src('lib/i18n.jsx'))};`,
      `export { AiChat } from ${JSON.stringify(src('components/AiChat.jsx'))};`,
      `export { setLocale } from ${JSON.stringify(new URL('../core/i18n/index.mjs', import.meta.url).pathname)};`,
    ].join('\n'));
    const out = path.join(dir, 'bundle.mjs');
    await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
    globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
    const m = await import(pathToFileURL(out).href);
    const React = (await import('react')).default;
    const { renderToStaticMarkup } = await import('react-dom/server');
    const draw = (locale, props) => { m.setLocale(locale); try { return renderToStaticMarkup(React.createElement(m.I18nProvider, { locale }, React.createElement(m.AiChat, props))); } finally { m.setLocale('ko'); } };
    const api = new Proxy({ folder: '/w', home: false, scope: { kind: 'solo', key: 'k1' } }, { get: (o, k) => (k in o ? o[k] : () => Promise.resolve(null)) });
    const chat = (extra) => ({ api, scopeKey: 'k1', ai: 'claude', ready: true, working: false, activity: null, entries: [], live: { on: false, parts: [], queue: [] }, approvals: [], draftKey: 'k1', folder: '/w', loaded: true, onToast() {}, ...extra });
    const before = (html, a, b) => { const i = html.indexOf(a); const j = html.indexOf(b); assert.ok(i >= 0 && j >= 0 && i < j, `${a} 가 ${b} 보다 위`); };
    const first = { id: 'm1', type: 'me', text: '첫 요청', at: at(0) };
    const steer = { id: 's1', type: 'me', text: '테스트도 돌려 줘', steered: true, streamId: 'c1', afterPart: 't2', at: at(20) };
    const ai = { id: 'a1', type: 'ai', text: '다 했어요', streamId: 'c1', at: at(60), took: 60e3, parts: [tool('t1'), text('t2', '먼저 읽었어요'), tool('t3'), { id: 'd1', kind: 'diff', file: 'a.js', path: '/w/a.js', added: 2, removed: 1, diff: '+x', status: 'done' }] };
    const done = draw('ko', chat({ entries: [first, steer, ai] }));
    before(done, '작업함 · 20초', '먼저 읽었어요');
    before(done, '먼저 읽었어요', '테스트도 돌려 줘');
    before(done, '테스트도 돌려 줘', '작업함 · 40초');
    before(done, '작업함 · 40초', '다 했어요');
    assert.match(done, /진행 중에 보냄/);
    assert.equal((done.match(/data-kind="aiSteps"/g) || []).length, 1);
    assert.equal((done.match(/class="ai-reply-actions last"/g) || []).length, 1, '답 동작 줄은 차례의 마지막 줄에만');
    assert.match(draw('en', chat({ entries: [first, steer, ai] })), /Sent while working/);
    // 일하는 중: 그때까지 한 일 다음에 내 말, 그 뒤의 일은 그 아래
    const live = { on: true, streamId: 'c1', startedAt: Date.now() - 5000, parts: [tool('t1'), text('t2', '먼저 읽었어요'), tool('t3', { status: 'running', target: 'test.js' })], queue: [] };
    const working = draw('ko', chat({ working: true, activity: { text: 'x' }, entries: [first, steer], live }));
    before(working, '첫 요청', '먼저 읽었어요');
    before(working, '먼저 읽었어요', '테스트도 돌려 줘');
    before(working, '테스트도 돌려 줘', 'test.js');
    assert.equal((working.match(/class="ai-reply live"/g) || []).length, 2);
    // 옛 기록(자리 표시 없음): 예전처럼 답 줄 위
    const oldSteer = { id: 's1', type: 'me', text: '테스트도 돌려 줘', steered: true, at: at(20) };
    const old = draw('ko', chat({ entries: [first, oldSteer, { ...ai, streamId: undefined }] }));
    before(old, '테스트도 돌려 줘', '작업함');
    assert.equal((old.match(/작업함/g) || []).length, 1);
    assert.doesNotMatch(old, /aiSteps/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// 폰의 에이전트 대화(src/ui/AiParts.jsx AiChat)를 가짜 화면에 그려 실제 동작을 봐요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React, { act } from 'react';
import { fakePage, findAll, propsOf } from './support/dom.mjs';
import { ANSWER, cardEndings, cardLive, numbered } from '../../app/test/support/cardEndings.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
class Bus { m = new Map(); on(k, f) { if (!this.m.has(k)) this.m.set(k, new Set()); this.m.get(k).add(f); } off(k, f) { this.m.get(k)?.delete(f); } emit(k, v) { for (const f of [...(this.m.get(k) || [])]) f(v); } }
const scope = { kind: 'solo', key: 'claude:x' };

/** AiChat 하나를 띄움: entries(기록) · live(지금 진행) → { box, remote, stream(조각), tick, close } */
async function chat(t, { entries, live, view = 'compact', wait: limit = null, props = {} }) {
  let end = async () => {};
  t.after(() => end()); // 가짜 화면을 거두기 전에 먼저
  const doc = fakePage(t);
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  end = () => server.close();
  const { AiChat } = await server.ssrLoadModule('/src/ui/AiParts.jsx');
  const { I18nProvider } = await server.ssrLoadModule('@app/lib/i18n.jsx');
  (await server.ssrLoadModule('@core/i18n/index.mjs')).setLocale('ko');
  (await server.ssrLoadModule('@app/lib/aiView.js')).setAiView(view);
  const { createRoot } = await import('react-dom/client');
  const mac = { sid: 'mac-session-000001', device: '맥', online: true };
  const remote = Object.assign(new Bus(), {
    macs: [mac], macGen: 1, mac, info: async () => ({ ais: [{ id: 'claude', name: 'Claude' }], steer: true }), limits: async () => ({ platforms: [] }),
    solo: { watch: async () => ({ live, extra: { at: Date.now(), tasks: [], ...(limit ? { wait: limit } : {}) }, recent: [], queued: 0 }), unwatch: async () => {}, history: async () => ({ entries, cursor: null }) },
    tasks: {}, queue: {}, wait: {}, turn: {}, review: {}, ai: { image: async () => '' },
  });
  const room = Object.assign(new Bus(), { remote, epoch: 1, state: {} });
  const box = doc.createElement('div');
  const root = createRoot(box);
  const wait = (ms) => act(async () => { await new Promise((r) => { setTimeout(r, ms); }); });
  const keep = { me: { id: 1, name: '나' }, toast() {}, onBack() {} };
  await act(async () => root.render(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(AiChat, { room, scope, ai: 'claude', title: '작업', sub: '', intro: '', placeholder: '물어보기', ...keep, ...props }))));
  await wait(60);
  end = async () => { await act(async () => root.unmount()); await server.close(); };
  return { doc, box, remote, wait, stream: async (items) => { await act(async () => remote.emit('stream', { scope, items })); await wait(40); }, entry: async (entry) => { await act(async () => remote.emit('entry', { scope, entry })); await wait(40); } };
}

const at = (n) => new Date(Date.now() - n * 60e3).toISOString();
const pairs = (n) => Array.from({ length: n }, (_, i) => [{ id: `m${i}`, type: 'me', text: `물음 ${i}`, at: at(n - i + 1) }, { id: `a${i}`, type: 'ai', text: `답 ${i}`, at: at(n - i), took: 5000, parts: [] }]).flat();

test('글이 흘러나오는 동안 지난 답은 다시 그려지지 않음', async (t) => {
  let drawn = 0;
  const entryExtra = (e) => { if (e.type === 'ai') drawn += 1; return null; }; // 답 한 줄이 그려질 때마다 한 번 불려요
  const live = { streamId: 's1', kind: 'chat', startedAt: Date.now() - 5e3, elapsed: 5e3, parts: [{ id: 't1', kind: 'text', text: '글' }] };
  const c = await chat(t, { entries: [...pairs(5), { id: 'mlast', type: 'me', text: '고쳐 줘', at: at(0) }], live, props: { entryExtra } });
  assert.ok(drawn >= 5, '처음에는 그려짐');
  drawn = 0;
  for (let i = 0; i < 4; i++) await c.stream([{ streamId: 's1', changes: [{ id: 't1', kind: 'text', from: 1 + i, add: '더' }] }]);
  assert.match(findAll(c.box, (x) => x.attrs?.class === 'ai-row ai live')[0]?.textContent || c.box.textContent, /글더/);
  assert.equal(drawn, 0);
});

test('지난 답을 길게 누르면 메뉴 하나([복사]·[글 골라 복사]), 단추·링크·코드에서는 뜨지 않고 마지막 답에는 없음', async (t) => {
  const text = '답이에요. [링크](https://example.com)\n\n```js\nconst a = 1;\n```';
  const work = [{ id: 'r', kind: 'tool', tool: 'Read', group: 'read', label: '읽기', target: 'a.js', status: 'done' }];
  const c = await chat(t, { entries: [{ id: 'm0', type: 'me', text: '물음', at: at(3) }, { id: 'a0', type: 'ai', text, at: at(2), took: 5e3, parts: work }, { id: 'm1', type: 'me', text: '또', at: at(1) }, { id: 'a1', type: 'ai', text: '마지막', at: at(0), took: 5e3, parts: [] }], live: null });
  const cards = () => findAll(c.box, (x) => /^ai-card( |$)/.test(x.attrs?.class || ''));
  const [past, last] = cards();
  assert.match(past.attrs.class, /\bhold\b/);
  assert.equal(last.attrs.class, 'ai-card', '마지막 답은 아래에 복사 단추가 있고 글을 바로 골라요');
  assert.equal(propsOf(last).onTouchStart, undefined);
  const all = () => [...new Set([...findAll(c.doc.body, () => true), ...findAll(c.box, () => true)])];
  const items = () => all().filter((x) => x.attrs?.class?.split(' ')[0] === 'sheet-item' && !/변경 사항/.test(x.textContent));
  const menu = () => items().map((x) => x.textContent);
  const long = async (target) => {
    const e = { target, currentTarget: past, touches: [{ clientX: 10, clientY: 10 }], preventDefault() {} };
    await act(async () => propsOf(past).onTouchStart(e));
    await c.wait(520);
    await act(async () => { propsOf(past).onTouchEnd(e); propsOf(past).onContextMenu(e); });
    await c.wait(20);
  };
  const inPast = (ok) => findAll(past, (x) => x.nodeType === 1 && ok(x))[0];
  for (const [name, el] of [['접은 줄', inPast((x) => x.tagName === 'BUTTON')], ['링크', inPast((x) => x.tagName === 'A')], ['코드', inPast((x) => x.tagName === 'PRE')]]) {
    assert.ok(el, name);
    await long(el);
    assert.deepEqual(menu(), [], name);
  }
  await long(inPast((x) => x.tagName === 'P'));
  assert.deepEqual(menu(), ['복사', '글 골라 복사']);
  const pick = items().find((x) => x.textContent === '글 골라 복사');
  await act(async () => propsOf(pick).onClick({}));
  assert.deepEqual(menu(), [], '같은 시트가 골라지는 글로 바뀜');
  assert.match(all().find((x) => x.attrs?.class === 'held-pick selectable')?.textContent || '', /답이에요/);
  // 화면 읽기: 길게 누르지 않아도 찾는 단추
  const heard = inPast((x) => x.attrs.class === 'sr-only' && x.tagName === 'BUTTON');
  assert.equal(heard.textContent, '이 답 복사하기');
  const css = readFileSync(new URL('../src/mobile.css', import.meta.url), 'utf8');
  assert.match(css, /\.ai-card\.hold :is\(\.msg-body, \.selectable\) \{ -webkit-user-select: none; user-select: none; \}/, '기본 글 고르기와 함께 뜨지 않음');
});

// 도는 차례 하나를 펼쳐 두고 끝냄 → 끝난 줄의 펼침(aria-expanded)과 펼친 목록
const read = (id, target) => ({ id, kind: 'tool', tool: 'Read', group: 'read', label: '읽기', target, status: 'done' });
const run = (id, target) => ({ id, kind: 'tool', tool: 'Bash', group: 'command', label: '명령', target, input: target, output: 'ok', status: 'done', exit: 0 });
const WORK = [read('toolu_1', 'a.js'), run('toolu_2', 'npm test'), { id: 't1', kind: 'text', text: '합계가 다른 곳을 찾았어요.' }];
const short = (parts) => parts.map((p, i) => ({ ...p, id: `p${i + 1}` })); // Mac 은 기록에 남기며 번호를 새로 매겨요
const lineOf = (box) => findAll(box, (x) => x.attrs?.class === 'turn-fold-line');

for (const [name, turn] of [['차례 번호를 받음', { turn: 's1' }], ['옛 Mac(번호 없음)', {}]]) {
  test(`도는 동안 펼친 목록은 끝난 뒤에도 펼친 채: ${name}`, async (t) => {
    const c = await chat(t, { entries: [{ id: 'm', type: 'me', text: '고쳐 줘', at: at(1) }], live: { streamId: 's1', kind: 'chat', startedAt: Date.now() - 5e3, elapsed: 5e3, parts: WORK } });
    const [line] = lineOf(c.box);
    assert.equal(line.attrs['aria-expanded'], 'false');
    await act(async () => propsOf(line).onClick({}));
    await c.entry({ id: 'log-1', type: 'ai', text: '다 고쳤어요.', at: at(0), took: 6e3, parts: short(WORK), ...turn });
    await c.stream([{ streamId: 's1', end: true }]);
    assert.match(findAll(c.box, (x) => x.attrs?.class === 'ai-actions-time')[0].textContent, / · 6초$/);
    assert.deepEqual(lineOf(c.box).map((x) => x.attrs['aria-expanded']), ['true']);
  });
}

test('끼워 넣은 말로 나눈 차례도 앞 묶음을 펼친 채로 끝냄', async (t) => {
  const me = { id: 'st', type: 'me', text: '이것도', steered: true, streamId: 's1', afterPart: 'toolu_2', at: at(0.5) };
  const more = [read('toolu_3', 'b.js'), run('toolu_4', 'npm run lint')];
  const parts = [...WORK.slice(0, 2), ...more];
  const c = await chat(t, { entries: [{ id: 'm', type: 'me', text: '고쳐 줘', at: at(1) }, me], live: { streamId: 's1', kind: 'chat', startedAt: Date.now() - 60e3, elapsed: 60e3, parts } });
  assert.equal(lineOf(c.box).length, 1, '뒤 묶음의 일은 하는 중 줄이 맡음');
  await act(async () => propsOf(lineOf(c.box)[0]).onClick({}));
  await c.entry({ id: 'log-1', type: 'ai', text: '다 고쳤어요.', at: at(0), took: 60e3, turn: 's1', parts: short(parts), steers: [{ id: 'st', after: 'p2' }] });
  await c.stream([{ streamId: 's1', end: true }]);
  assert.deepEqual(lineOf(c.box).map((x) => x.attrs['aria-expanded']), ['true', 'false']);
});

test('자세히 보기: 펼친 단계 줄도 끝난 뒤에 펼친 채(번호가 새로 매겨져도)', async (t) => {
  const parts = [{ id: 'x1', kind: 'text', text: '먼저 시험을 돌려요.' }, run('toolu_2', 'npm test'), { id: 'x2', kind: 'text', text: '다시 돌려요.' }, run('toolu_4', 'npm test')];
  const c = await chat(t, { view: 'verbose', entries: [{ id: 'm', type: 'me', text: '고쳐 줘', at: at(1) }], live: { streamId: 's1', kind: 'chat', startedAt: Date.now() - 5e3, elapsed: 5e3, parts } });
  const heads = () => findAll(c.box, (x) => x.tagName === 'BUTTON' && x.attrs?.class === 'ai-step-head');
  assert.equal(heads().length, 2);
  await act(async () => propsOf(heads()[1]).onClick({}));
  await c.entry({ id: 'log-1', type: 'ai', text: '다 고쳤어요.', at: at(0), took: 6e3, turn: 's1', parts: short(parts) });
  await c.stream([{ streamId: 's1', end: true }]);
  assert.deepEqual(heads().map((x) => x.attrs['aria-expanded']), ['false', 'true']);
});

test('하는 중 줄을 누르면 이 차례의 일, 줄을 누르면 명령과 결과, 차례가 끝나도 보던 목록이 남음', async (t) => {
  const parts = [{ id: 't1', kind: 'text', text: '시험을 돌려 볼게요.' }, run('toolu_1', 'npm test'), run('toolu_2', 'npm run lint')];
  const c = await chat(t, { entries: [{ id: 'm', type: 'me', text: '고쳐 줘', at: at(1) }], live: { streamId: 's1', kind: 'chat', startedAt: Date.now() - 5e3, elapsed: 5e3, parts } });
  assert.equal(lineOf(c.box).length, 0, '마지막 말 뒤의 일은 대화가 아니라 하는 중 줄에');
  const all = () => [...new Set([...findAll(c.doc.body, () => true), ...findAll(c.box, () => true)])];
  const rows = () => all().filter((x) => x.attrs?.class === 'turn-step-line');
  const press = async (el) => { await act(async () => propsOf(el).onClick({ currentTarget: el, target: el, preventDefault() {}, stopPropagation() {} })); await c.wait(40); };
  await press(all().find((x) => x.attrs?.class === 'ai-task-strip-btn'));
  assert.equal(rows().length, 2);
  await c.entry({ id: 'log-1', type: 'ai', text: '다 고쳤어요.', at: at(0), took: 6e3, turn: 's1', parts: short(parts) });
  await c.stream([{ streamId: 's1', end: true }]);
  assert.equal(rows().length, 2, '끝난 뒤에도 보던 목록');
  await press(rows()[0]);
  const shown = all().filter((x) => x.tagName === 'PRE').map((x) => x.textContent);
  assert.deepEqual(shown, ['npm test', 'ok']);
  await c.wait(400);
});

test('화면 읽기: 흘러나오는 글은 읽지 않고, 끝나면 다 쓴 답을 한 번 읽음', async (t) => {
  const live = { streamId: 's1', kind: 'chat', startedAt: Date.now() - 5e3, elapsed: 5e3, parts: [{ id: 't1', kind: 'text', text: '합계를' }] };
  const c = await chat(t, { entries: [{ id: 'm', type: 'me', text: '고쳐 줘', at: at(1) }], live });
  const heard = () => findAll(c.box, (x) => x.attrs?.['aria-live'] || ['status', 'alert', 'log'].includes(x.attrs?.role)).map((x) => x.textContent).join(' ');
  await c.stream([{ streamId: 's1', changes: [{ id: 't1', kind: 'text', from: 3, add: ' 고치는 중' }] }]);
  assert.match(c.box.textContent, /합계를/);
  assert.doesNotMatch(heard(), /합계를/);
  await c.entry({ id: 'log-1', type: 'ai', text: '합계를 **고쳤어요**.', at: at(0), took: 6e3, turn: 's1', parts: [] });
  await c.stream([{ streamId: 's1', end: true }]);
  assert.match(heard(), /답을 다 썼어요\. 합계를 고쳤어요\./);
});

test('질문 카드에 쓴 답은 카드에 한 번만 보임(S2A-90, Mac 과 같음)', async (t) => {
  const card = { id: 'q1', kind: 'question', title: '', state: 'answered', questions: [{ id: 'q:0', question: '색은 무엇으로 할까요?', options: [{ label: '빨강' }] }], answers: { 'q:0': '연두색이 좋아요' } };
  const c = await chat(t, { entries: [
    { id: 'm1', type: 'me', text: '물어봐', at: at(3) }, { id: 'st', type: 'me', text: '연두색이 좋아요', askRef: 'q1', steered: true, streamId: 's0', afterPart: 'x', at: at(2) }, { id: 'a1', type: 'ai', text: '했어요', at: at(2), parts: [], questions: [card] },
    { id: 'm2', type: 'me', text: '연두색이 좋아요', askRef: 'q1', at: at(1) }, { id: 'a2', type: 'ai', text: '또 했어요', at: at(0), parts: [] },
  ], live: null });
  assert.deepEqual(findAll(c.box, (x) => x.attrs?.class === 'ai-bubble-text').map((x) => x.textContent), ['물어봐']);
  assert.equal(c.box.textContent.split('연두색이 좋아요').length - 1, 1);
  assert.doesNotMatch(c.box.textContent, /진행 중에 보냄/);
});

test('답한 질문 카드는 도는 동안에도 끝난 뒤에도 묻던 자리에, 답보다 앞에(S2A-89, Mac 과 같음)', async (t) => {
  const { slimEntry } = await import('../../app/electron/remoteAi.mjs');
  const ask = { id: 'ask:1', kind: 'question', title: '', state: 'answered', questions: [{ id: 'q:0', question: '어느 색으로 할까요?', options: [{ label: '파랑' }, { label: '빨강' }] }], answers: { 'q:0': '파랑' } };
  const read = (id, target) => ({ id, kind: 'tool', tool: 'Read', group: 'read', label: '읽기', target, status: 'done' });
  const parts = [{ id: 't0', kind: 'text', text: '먼저 물어볼게요' }, read('r1', 'a.js'), ask, read('r2', 'b.js'), { id: 't1', kind: 'text', text: '파랑으로 바꿨어요' }];
  const order = (box, words) => { const all = box.textContent; const at = words.map((w) => all.indexOf(w)); assert.ok(at.every((n) => n >= 0), `${words} / ${all}`); assert.deepEqual([...at].sort((a, b) => a - b), at, all); assert.equal(all.split('어느 색으로 할까요?').length - 1, 1); };
  const asked = { id: 'm', type: 'me', text: '바꿔 줘', at: at(1) };
  const words = ['어느 색으로 할까요?', '파랑으로 바꿨어요'];
  const look = (name, opts, ...orders) => t.test(name, async (t2) => { const c = await chat(t2, opts); for (const o of orders) order(c.box, o); });
  for (const view of ['compact', 'verbose']) {
    await look(`${view} 도는 중`, { view, entries: [asked], live: { streamId: 's1', kind: 'chat', startedAt: Date.now() - 5e3, elapsed: 5e3, parts } }, words, ['먼저 물어볼게요', words[0]]);
    const row = slimEntry({ id: 'a', type: 'ai', text: '파랑으로 바꿨어요', at: at(0), took: 5000, streamId: 's1', parts: parts.slice(0, -1) });
    await look(`${view} 끝남`, { view, entries: [asked, row], live: null }, words, ...(view === 'verbose' ? [['a.js', words[0], 'b.js']] : []));
    // 묻던 자리를 모르는 옛 Mac 의 줄도 답보다 앞
    await look(`${view} 옛 Mac`, { view, entries: [asked, { ...row, parts: row.parts.map(({ ref, ...p }) => p) }], live: null }, words);
  }
  // 멈춘 차례도 답한 질문이 남아요
  await look('멈춤', { entries: [asked, slimEntry({ id: 'e', type: 'error', stopped: true, text: '멈췄어요', at: at(0), streamId: 's1', parts })], live: null }, words);
});

test('질문 카드에 쓴 답은 차례가 어떻게 끝나든 폰에 꼭 한 번 보임(보기 방식 둘)', async (t) => {
  const { liveView, slimPage } = await import('../../app/electron/remoteAi.mjs');
  const count = (c, said = ANSWER) => c.box.textContent.split(said).length - 1;
  const names = Object.keys(cardEndings);
  for (const view of ['compact', 'verbose']) await t.test(view, async (t2) => {
    // 끝나는 모양마다 번호를 붙여 한 대화에 이어 두고, 맨 끝에 지금 도는 차례를
    const { entries, parts } = cardLive(true);
    const c = await chat(t2, { view, entries: slimPage([...names.flatMap((name, i) => numbered(cardEndings[name], i + 1)), ...entries]), live: liveView({ streamId: 's1', kind: 'chat', startedAt: Date.now() - 5e3, parts }) });
    const seen = () => Object.fromEntries([...names.map((name, i) => [name, count(c, `${ANSWER} ${i + 1}번`)]), ['지금 도는 차례', count(c) - names.reduce((n, _, i) => n + count(c, `${ANSWER} ${i + 1}번`), 0)]]);
    const once = Object.fromEntries([...names, '지금 도는 차례'].map((name) => [name, 1]));
    assert.deepEqual(seen(), once);
    // 보고 있는 동안 오류로 끝남: 끝난 줄에 카드가 그대로
    await c.entry(slimPage([cardEndings['오류'].at(-1)])[0]);
    await c.stream([{ streamId: 's1', end: true }]);
    assert.deepEqual(seen(), once);
  });
  await t.test('진행 조각의 앞이 빠져 카드를 받지 못함', async (t2) => {
    const { entries, parts } = cardLive(false);
    const c = await chat(t2, { entries: slimPage(entries), live: liveView({ streamId: 's1', kind: 'chat', startedAt: Date.now() - 5e3, parts }) });
    assert.equal(count(c), 1, c.box.textContent);
  });
  // 한도 카드가 같은 말을 하며 떠 있어 줄을 두지 않아도 답은 남아요
  await t.test('한도 카드가 떠 있음', async (t2) => {
    const c = await chat(t2, { entries: slimPage(cardEndings['한도']), live: null, wait: { state: 'waiting', resetAt: Date.now() + 36e5 } });
    assert.equal(count(c), 1, c.box.textContent);
  });
});

test('간단히 보기: 긴 차례의 앞쪽에서 답한 질문은 스스로 이어 답한 차례와 합쳐져도(끝난 뒤·도는 중) 한 번 보임', async (t) => {
  const { liveView, slimPage } = await import('../../app/electron/remoteAi.mjs');
  const [me, steered, done] = cardEndings['끝남(도는 중에 답함)'];
  const many = Array.from({ length: 70 }, (_, i) => ({ id: `n${i}`, kind: 'tool', tool: 'Read', group: 'read', label: '읽기', target: `${i}.js`, status: 'done' }));
  const helper = { id: 'g1', kind: 'tool', tool: 'agent', group: 'agent', label: '보조 에이전트', target: '점검', status: 'done', bg: true, task: { id: 'g1', state: 'running', bg: true } };
  const rows = [me, steered, { ...done, id: 'a1', text: '맡겨 두었어요', parts: [...done.parts, ...many, helper] }];
  const last = { id: 'a9', type: 'ai', auto: true, text: '다 모았어요', streamId: 's9', at: new Date(Date.parse(done.at) + 120e3).toISOString(), took: 1000, parts: [{ id: 'x1', kind: 'text', text: '다 모았어요' }] };
  for (const [name, entries, live] of [
    ['끝난 뒤', [...rows, last], null],
    ['도는 중', rows, liveView({ streamId: 's9', kind: 'chat', startedAt: Date.now() - 5e3, auto: true, parts: last.parts })],
  ]) await t.test(name, async (t2) => {
    const c = await chat(t2, { entries: slimPage(entries), live });
    assert.deepEqual([c.box.textContent.split(ANSWER).length - 1, c.box.textContent.includes('다 모았어요'), c.box.textContent.includes('맡겨 두었어요')], [1, true, true], c.box.textContent); // 앞의 안내도 본문으로 남음
    assert.ok(c.box.textContent.indexOf('맡겨 두었어요') < c.box.textContent.indexOf('다 모았어요'));
  });
});

test('질문이 든 앞쪽 기록을 이어 받으면 말풍선은 카드로 바뀜', async (t) => {
  const { slimPage } = await import('../../app/electron/remoteAi.mjs');
  const { withCards = (x) => x } = await import('../../app/src/lib/steerOrder.js');
  const rows = slimPage(cardEndings['끝남(끝난 뒤에 답함)']);
  const inCard = (list) => !!withCards(list).find((e) => e.text === ANSWER).inCard;
  assert.deepEqual([inCard(rows.slice(2)), inCard(rows)], [false, true]);
});

// 보조 에이전트 상세 화면(설계 agent-activity P4, src/ui/AgentDetail.jsx): Mac 이 상세를 못 읽어도(ACP·옛 Mac) 아래 대화의 조각과 작업판 줄로 그리고,
// 대화 안 보조 에이전트 줄은 누르면 상세로 가는 줄(펼치는 줄이 아님)이 됩니다. 가짜 remote·서버 그리기로만 돌립니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ko } from './support/dict.mjs';
import { El, fakePage, findAll, propsOf } from './support/dom.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
async function withVite(fn) {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try { await fn((p) => server.ssrLoadModule(p)); } finally { await server.close(); }
}

const agent = { id: 'p1', ref: 'toolu_a', kind: 'tool', tool: 'Agent', group: 'agent', label: '보조 에이전트', target: '폰 화면 점검', input: '폰 화면 문구를 모두 점검해 줘', status: 'running', task: { id: 'a1', state: 'running' }, startedAt: Date.now() - 65e3 };
const kids = [
  { id: 'p2', kind: 'tool', tool: 'Read', group: 'read', label: '읽기', target: 'Home.jsx', status: 'done', sub: true, parent: 'p1' },
  { id: 'p3', kind: 'diff', file: 'home.css', added: 3, removed: 1, status: 'done', sub: true, parent: 'p1' },
];

const never = { mac: { sid: 'x' }, tasks: { log: () => new Promise(() => {}) } };
const runRow = { id: 'a1', kind: 'agent', title: '폰 화면 점검', state: 'running', toolUseId: 'toolu_a', startedAt: Date.now() - 65e3, summary: '문구를 비교하는 중' };
const drawIn = async (load) => {
  const { I18nProvider } = await load('@app/lib/i18n.jsx');
  const { setLocale } = await load('@core/i18n/index.mjs');
  return (locale, el) => { setLocale(locale); try { return renderToStaticMarkup(React.createElement(I18nProvider, { locale }, el)); } finally { setLocale('ko'); } };
};

test('보조 에이전트 판: Mac 이 기록을 못 읽어도 대화 조각·작업판 줄로 받은 지시·한 일 한 줄·지금 하는 일을 그림(ko·en)', async () => {
  await withVite(async (load) => {
    const { default: AgentPage } = await load('/src/ui/AgentDetail.jsx');
    const draw = await drawIn(load);
    const scope = { kind: 'solo', key: 'claude:k' };
    const snap = { entries: [{ id: 'e1', type: 'ai', parts: [agent, ...kids] }], parts: [], board: [runRow], stopTask: async () => {} };
    const el = React.createElement(AgentPage, { id: 'a1', remote: never, scope, agentRef: { toolUseId: 'toolu_a', taskId: 'a1', partId: 'p1' }, snap, toast() {} });
    const html = draw('ko', el);
    assert.match(html, /class="step-card" aria-label="받은 지시"><header><b>받은 지시<\/b>/);
    assert.match(html, /<p class="work-ask selectable clip">폰 화면 문구를 모두 점검해 줘<\/p>/, '받은 지시는 접지 않고 세 줄까지');
    assert.match(html, /<h3 class="sr-only">한 일<\/h3>/);
    assert.match(html, /class="turn-fold-line" aria-expanded="false"><span class="turn-fold-label">파일 1개 읽음, 파일 1개 고침<\/span>/, '한 일은 회색 한 줄');
    const only = draw('ko', React.createElement(AgentPage, { id: 'a2', remote: never, scope, agentRef: { toolUseId: 'toolu_a', taskId: 'a1', partId: 'p1' }, snap: { ...snap, entries: [{ id: 'e1', type: 'ai', parts: [agent, kids[1]] }] }, toast() {} }));
    assert.match(only, /<span class="turn-fold-label">home\.css 고침<\/span><span class="ai-diff-n"><span class="add">\+3<\/span> <span class="del">−1<\/span>/, '한 파일만 고쳤으면 이름과 고친 줄 수');
    assert.match(html, /class="agent-doing"><i class="spin md work"[^]*?<span>문구를 비교하는 중<\/span><span class="turn-time">· 1분/, '도는 동안 O 고리와 하는 일');
    assert.doesNotMatch(html, /결과|part-files|work-say/, '도는 중에는 결과·바뀐 파일 카드가 없고, 받을 길이 없으면 메시지 칸도 없음');
    const en = draw('en', el);
    assert.match(en, /Instructions[\s\S]*Work/);
  });
});

test('보조 에이전트 판: 끝나면 머리 오른쪽에 상태와 걸린 시간, 결과와 바뀐 파일 카드', async () => {
  await withVite(async (load) => {
    const { default: AgentPage } = await load('/src/ui/AgentDetail.jsx');
    const draw = await drawIn(load);
    const end = Date.now();
    const done = { ...agent, status: 'done', output: '모두 맞았어요', startedAt: end - 192e3, task: { id: 'a1', state: 'done', endedAt: end } };
    const snap = { entries: [{ id: 'e1', type: 'ai', parts: [done, ...kids] }], parts: [], board: [], stopTask: async () => {} };
    const html = draw('ko', React.createElement(AgentPage, { id: 'a1', remote: never, scope: { kind: 'solo', key: 'k' }, agentRef: { toolUseId: 'toolu_a', taskId: 'a1', partId: 'p1' }, snap, toast() {}, onFile() {}, onFiles() {} }));
    assert.match(html, /<span class="step-card-meta">[^<]*끝남 · 3분 12초/);
    assert.match(html, /<h3>결과<\/h3>[^]*?모두 맞았어요/);
    assert.match(html, /class="part-files[^]*?바뀐 파일 1개[^]*?변경 보기[^]*?home\.css/);
    assert.doesNotMatch(html, /agent-doing/);
  });
});

test('대화 안 보조 에이전트 줄: 상세로 가는 길이 있으면 누르면 가는 줄(›), 없으면 지금처럼 펼치는 줄', async () => {
  await withVite(async (load) => {
    const { AgentSteps } = await load('/src/ui/AiSteps.jsx');
    const { AgentOpen } = await load('/src/ui/agentOpen.js');
    const { I18nProvider } = await load('@app/lib/i18n.jsx');
    const draw = (el) => renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'ko' }, el));
    const parts = [{ ...agent, status: 'done', task: { id: 'a1', state: 'done' } }, ...kids, { id: 'p9', kind: 'text', text: '다 봤어요' }];
    const plain = draw(React.createElement(AgentSteps, { parts }));
    const linked = draw(React.createElement(AgentOpen.Provider, { value: () => {} }, React.createElement(AgentSteps, { parts })));
    const row = (html) => html.slice(Math.max(0, html.indexOf('폰 화면 점검') - 600), html.indexOf('폰 화면 점검'));
    assert.match(row(plain), /aria-expanded/);
    assert.doesNotMatch(row(linked), /aria-expanded/);
  });
});

test('보조 에이전트 판의 흐름: 글은 대화처럼, 그 사이의 일은 회색 한 줄, 요약 구분 줄과 받은 말은 접힘(ko·en)', async () => {
  await withVite(async (load) => {
    const { default: AgentPage } = await load('/src/ui/AgentDetail.jsx');
    const draw = await drawIn(load);
    const kid = (p) => ({ ...p, sub: true, parent: 'p1' });
    const steps = [
      kid({ id: 'k1', kind: 'thinking', text: '어디부터', done: true }),
      kid({ id: 'k2', kind: 'tool', tool: 'Bash', group: 'command', label: '명령', target: 'npm test', status: 'done' }),
      kid({ id: 'k3', kind: 'tool', tool: 'Bash', group: 'command', label: '명령', target: 'npm run lint', status: 'error' }),
      kid({ id: 'k4', kind: 'text', text: '먼저 문구를 볼게요' }),
      kid({ id: 'k5', kind: 'notice', compact: true, text: '기록을 요약하고 이어 감', body: 'This session is being continued from a previous conversation' }),
      kid({ id: 'k6', kind: 'notice', message: true, text: '받은 말: 이것도 봐 줘', body: '이것도 봐 줘' }),
    ];
    const snap = { entries: [{ id: 'e1', type: 'ai', parts: [agent, ...steps] }], parts: [], board: [runRow], stopTask: async () => {} };
    const el = React.createElement(AgentPage, { id: 'a1', remote: never, scope: { kind: 'solo', key: 'claude:tidy' }, agentRef: { toolUseId: 'toolu_a', taskId: 'a1', partId: 'p1' }, snap, toast() {} });
    const html = draw('ko', el);
    assert.match(html, /<span class="turn-fold-label">[^<]*명령 2개 실행[^<]*<\/span>/);
    assert.doesNotMatch(html, /npm run lint/, '글 앞의 일은 접힘');
    assert.ok(html.indexOf('명령 2개') < html.indexOf('먼저 문구를 볼게요'));
    assert.match(html, /class="agent-detail-rule" aria-expanded="false"><span>기록을 요약하고 이어 감<\/span>/);
    assert.doesNotMatch(html, /This session is being continued/);
    assert.match(html, /agent-detail-quote said[^]*?받은 말<\/span><span class="agent-detail-quote-first">이것도 봐 줘/);
    const en = draw('en', el);
    assert.match(en, /[Rr]an 2 commands/);
    assert.match(en, /Summarized the history and kept going/);
  });
});

test('판 머리의 [멈추기]: 멈출 길이 있는 도는 일에만, 실패하면 알림 줄로, 종류 이름은 전체 이름을 읽어 줌', async (t) => {
  const doc = fakePage(t);
  await withVite(async (load) => {
    const { default: AgentPage } = await load('/src/ui/AgentDetail.jsx');
    const { I18nProvider } = await load('@app/lib/i18n.jsx');
    const { createRoot } = await import('react-dom/client');
    const calls = [];
    let fail = false;
    const stopTask = async (id) => { calls.push(id); if (fail) throw new Error('nope'); return { stopped: true }; };
    const log = { id: 'a1', title: '점검', agentType: 'oh-my-claudecode:executor', state: 'running', source: 'claude', items: [], rev: '1' };
    const remote = { mac: { sid: 'x' }, tasks: { log: async () => ({ log }) } };
    const row = { id: 'a1', kind: 'agent', title: '점검', state: 'running', startedAt: Date.now() - 5e3 };
    const toasts = [];
    let head = null;
    const container = new El('div', doc);
    const root = createRoot(container);
    const draw = (snap) => act(async () => root.render(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(AgentPage, { id: 'a1', remote, scope: { kind: 'solo', key: 'claude:stop' }, agentRef: { taskId: 'a1' }, snap, toast: (m) => toasts.push(m), onHead: (h) => { head = h; } }))));
    await draw({ entries: [], parts: [], board: [row], stopTask });
    try {
      assert.equal(head.title, '점검');
      const meta = findAll(container, (x) => x.attrs?.class === 'step-card-meta')[0];
      assert.equal(meta.textContent, 'executor');
      assert.equal(meta.attrs['aria-label'], 'oh-my-claudecode:executor');
      await act(async () => { await head.stop(); });
      assert.deepEqual(calls, ['a1']);
      assert.equal(toasts.length, 0);
      fail = true;
      await act(async () => { await head.stop(); });
      assert.equal(toasts.length, 1, '실패하면 까닭을 알려요');
      await draw({ entries: [], parts: [], board: [row], stopTask: null });
      assert.equal(head.stop, null, '멈추는 길이 없는 Mac 이면 단추 없음');
    } finally { await act(async () => root.unmount()); }
  });
});

test('기다림·한도 상태: 머리 오른쪽에 warn 색 글, O 고리 없음', async () => {
  await withVite(async (load) => {
    const { default: AgentPage } = await load('/src/ui/AgentDetail.jsx');
    const { I18nProvider } = await load('@app/lib/i18n.jsx');
    for (const [state, word] of [['waiting', /승인|기다/], ['limit', /한도/]]) {
      const snap = { entries: [], parts: [], board: [{ id: 'a1', kind: 'agent', title: '점검', state, startedAt: Date.now() - 65e3 }] };
      const html = renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(AgentPage, { id: 'a1', remote: never, scope: { kind: 'solo', key: `claude:${state}` }, agentRef: { taskId: 'a1' }, snap, toast() {} })));
      const meta = html.match(/<span class="step-card-meta warn">([^<]*)<\/span>/);
      assert.ok(meta, state);
      assert.match(meta[1], word);
      assert.doesNotMatch(html, /spin/, `${state}: O 고리 없음`);
    }
  });
});

test('작업판을 주지 않는 플랫폼(ACP·Codex)의 도는 보조 에이전트: 폰도 Mac 과 같은 판정으로 도는 것으로 보고, 카드·판·상세에서 멈출 수 있음', async () => {
  await withVite(async (load) => {
    const { extraOf, feedBoard } = await load('/src/ui/aiFeed.js');
    const { nowList, progressCard } = await load('@app/lib/turnProgress.js');
    const { default: AgentPage } = await load('/src/ui/AgentDetail.jsx');
    const { boardOf } = await load('@app/lib/aiTasks.js');
    const draw = await drawIn(load);
    // 띄우는 호출은 끝났고 일은 아직 도는 중(조각의 task 가 말함)
    const part = { id: 'g1', kind: 'tool', tool: 'agent', group: 'agent', label: '보조 에이전트', target: '서버 확인', status: 'done', task: { id: 't9', state: 'running', stop: true }, startedAt: Date.now() - 60e3 };
    const state = (extra, on) => ({ live: { on, streamId: on ? 's1' : null, parts: [part] }, ...extraOf(extra) });
    const rows = (s) => { const m = feedBoard(s); return m && [...m.values()]; };
    const board = rows(state({ steer: 'now', at: Date.now() }, true));
    assert.equal(board, null, '차례가 도는데 작업판이 없으면 모름');
    assert.equal(nowList([part], { board, boardKnown: !!board }).live.length, 1);
    assert.deepEqual(progressCard([part], { board, boardKnown: !!board }).stoppable, ['t9']);
    let head = null;
    const snap = { entries: [], parts: [part], board, skew: 0, stopTask: async () => {} };
    const page = (x) => draw('ko', React.createElement(AgentPage, { id: 't9', remote: never, scope: { kind: 'solo', key: 'k' }, agentRef: { toolUseId: 'g1', taskId: 't9', partId: 'g1' }, snap: { ...snap, ...x }, toast() {}, onHead: (h) => { head = h; } }));
    assert.match(page({}), /class="agent-doing"><i class="spin/, '상세도 도는 중');
    assert.doesNotMatch(page({ board: rows(state({}, false)) }), /agent-doing/, '차례가 쉬는데 작업판이 없으면 끝난 것(앱을 다시 켬)');
    assert.equal(head, null);
    // 두 화면의 값이 같음: 온 판·빈 판·모름
    for (const [extra, on] of [[{ tasks: [runRow] }, true], [{ tasks: [] }, true], [{}, true], [{}, false], [{ tasks: [runRow] }, false]]) {
      assert.deepEqual(feedBoard(state(extra, on)), boardOf({ streamId: on ? 's1' : null, extra }), JSON.stringify([extra, on]));
    }
  });
  const src = readFileSync(new URL('../src/ui/AiParts.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /boardKnown: true/, '받지 않은 작업판을 안다고 하지 않음');
});

test('"지금 하는 일"의 [멈추기]: 두 번 눌러도 한 번만 가고, 그동안 "멈추는 중"으로 들리며 다시 눌리지 않음. 끊긴 동안은 꺼져 있음', async (t) => {
  const doc = fakePage(t);
  await withVite(async (load) => {
    const { NowPage } = await load('/src/ui/WorkSheet.jsx');
    const { TaskBoard } = await load('/src/ui/AiSteps.jsx');
    const { I18nProvider } = await load('@app/lib/i18n.jsx');
    const { nowList } = await load('@app/lib/turnProgress.js');
    const { stopTasks } = await load('@app/lib/stopTasks.js');
    const { createRoot } = await import('react-dom/client');
    const board = ['화면 확인', '서버 확인'].map((title, i) => ({ id: `a${i}`, kind: 'agent', title, state: 'running', startedAt: Date.now() - 5e3 }));
    const rows = nowList([], { board, boardKnown: true });
    const calls = [];
    const said = [];
    let release = null;
    let fail = false;
    const one = (id) => { calls.push(id); return new Promise((done, bad) => { const was = release; release = () => { was?.(); if (fail) bad(new Error('Mac이 답하지 않아요')); else done({ stopped: true }); }; }); };
    const onStop = (ids) => stopTasks(ids, one, (m) => said.push(m));
    const box = new El('div', doc);
    const root = createRoot(box);
    const draw = (offAt = 0, remote = { mac: null, macs: [{ sid: 'x' }] }) => act(async () => root.render(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(TaskBoard, { tasks: board, offAt }, React.createElement(NowPage, { rows, remote, onOpen() {}, onStop })))));
    const settle = () => act(async () => { const r = release; release = null; r?.(); await new Promise((x) => { setTimeout(x, 700); }); });
    const buttons = () => findAll(box, (x) => x.tagName === 'BUTTON' && (String(x.attrs.class).includes('now-stop') || String(x.attrs.class).includes('turn-stop-all')));
    await draw();
    try {
      const [all, first] = buttons();
      assert.equal(first.attrs['aria-label'], '화면 확인 멈추기');
      await act(async () => { propsOf(first).onClick({}); propsOf(first).onClick({}); });
      assert.deepEqual(calls.splice(0), ['a0'], '두 번 눌러도 한 번');
      assert.deepEqual([first.attrs['aria-label'], first.attrs['aria-busy'], 'disabled' in first.attrs], ['화면 확인 멈추는 중', 'true', true]);
      await settle();
      assert.deepEqual([first.attrs['aria-label'], 'disabled' in first.attrs], ['화면 확인 멈추기', false], '답이 오면 풀림');
      fail = true;
      await act(async () => { propsOf(all).onClick({}); propsOf(all).onClick({}); });
      assert.deepEqual(calls.splice(0), ['a0', 'a1']);
      await settle();
      assert.deepEqual(said, ['2개를 멈추지 못했어요. Mac이 답하지 않아요'], '안 된 것이 여럿이어도 알림은 한 번');
      await draw(Date.now());
      assert.ok(buttons().every((x) => 'disabled' in x.attrs), '끊긴 동안은 꺼 둠');
      // 판은 화면의 띠를 가려서 까닭을 한마디로만(D-39). 다시 이어져 새로 받는 사이에는 꺼졌다고 하지 않음
      const says = () => findAll(box, (x) => String(x.attrs?.class || '').includes('agent-detail-hint')).map((x) => x.textContent);
      assert.deepEqual(says(), ['Mac 꺼짐']);
      await draw(Date.now(), { mac: { sid: 'x' }, macs: [{ sid: 'x' }], phoneUseOff: true });
      assert.deepEqual(says(), ['폰 사용 꺼짐']);
      await draw(Date.now(), { mac: { sid: 'x' }, macs: [{ sid: 'x' }] });
      assert.deepEqual(says(), []);
      await draw();
      assert.deepEqual(says(), []);
    } finally { await act(async () => root.unmount()); }
  });
});

test('멈춘 까닭을 열면: 묶음 이름이 "멈춤"이라 줄에는 까닭만 말하고(멈춤을 두 번 말하지 않음), 도는 것이 없으면 "지금 하는 일"이라 하지 않음', async () => {
  await withVite(async (load) => {
    const { NowPage, TaskPage, listTitle } = await load('/src/ui/WorkSheet.jsx');
    const { StatusStrip } = await load('/src/ui/AiTasks.jsx');
    const { nowList } = await load('@app/lib/turnProgress.js');
    const draw = await drawIn(load);
    const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    const why = '승인 방식이 달라 멈췄어요.';
    const cut = { id: 't1', kind: 'terminal', title: 'node --test --watch', state: 'stopped', error: why, startedAt: 1000, endedAt: 19000, steps: [] };
    const run = { id: 'a1', kind: 'agent', title: '서버 확인', state: 'running', startedAt: 1, steps: [] };
    const rowsOf = (...board) => nowList([], { board, boardKnown: true });
    const page = (rows) => text(draw('ko', React.createElement(NowPage, { rows, onOpen() {}, onStop() {} })));
    const list = page(rowsOf(cut));
    assert.match(list, /node --test --watch 승인 방식이 달라 멈췄어요\. · 18초/);
    assert.equal(list.split('멈춤').length - 1, 1);
    assert.doesNotMatch(list, /끝남/);
    assert.match(page(rowsOf({ ...cut, error: '' })), /멈춤 1 node --test --watch 18초/, '까닭이 없으면 걸린 시간만');
    assert.match(page(rowsOf({ ...cut, state: 'failed', error: '포트를 쓰는 중' })), /실패 · 포트를 쓰는 중/, '실패의 까닭은 낱말과 함께');
    const one = text(draw('ko', React.createElement(TaskPage, { x: cut })));
    const { TaskBoard } = await load('/src/ui/AiSteps.jsx');
    const offOne = (x) => text(draw('ko', React.createElement(TaskBoard, { tasks: [x], offAt: Date.now() }, React.createElement(TaskPage, { x, remote: { mac: null, macs: [{ sid: 'x' }] } }))));
    assert.match(offOne({ ...cut, state: 'running', endedAt: 0, error: '' }), /^ Mac 꺼짐 /, '도는 줄을 열어 둔 판도 같은 한마디');
    assert.doesNotMatch(offOne(cut), /Mac 꺼짐/, '끝난 일은 달라질 것이 없음');
    assert.equal(one.split(why).length - 1, 1);
    assert.doesNotMatch(one, /멈춤/);
    const t = (key) => ko(key);
    assert.equal(listTitle(rowsOf(cut), t), ko('ai.tasks.title'));
    assert.equal(listTitle(rowsOf(cut, run), t), ko('ai.tasks.nowTitle'));
    assert.equal(listTitle(null, t), ko('ai.tasks.nowTitle'));
    assert.equal(listTitle(rowsOf(cut), t, { shown: [{}], over: false }), ko('ai.tasks.nowTitle'));
    assert.equal(listTitle(rowsOf(cut), t, { shown: [{}], over: true }), ko('ai.fold.steps'), '끝난 차례의 한 일');
    // 여는 줄의 화면 읽기 설명도 같은 말
    const strip = (tasks) => draw('ko', React.createElement(StatusStrip, { tasks, onOpen() {} }));
    assert.match(strip([cut]), new RegExp(`aria-description="${ko('ai.tasks.title')}"`));
    assert.match(strip([cut, run]), new RegExp(`aria-description="${ko('ai.tasks.nowTitle')}"`));
  });
});

test('"지금 하는 일" 판을 연 채 다 끝나면 따로 말하지 않고, 하던 일이 끝난 일로 남음', async () => {
  await withVite(async (load) => {
    const { NowPage } = await load('/src/ui/WorkSheet.jsx');
    const { endedAs, heldRows, nowList, overRows } = await load('@app/lib/turnProgress.js');
    const draw = await drawIn(load);
    const page = (rows) => draw('ko', React.createElement(NowPage, { rows, onOpen() {}, onStop() {} }));
    const ended = { id: 'a', title: '화면 확인', state: 'done', took: 2000, depth: 0 };
    assert.match(page({ live: [], bg: [], done: [ended] }), /^<section class="now-group"><header><h3>끝남/);
    // 차례가 끝나 작업판과 조각이 함께 비면: 마지막에 보던 줄이 그대로, 도는 표시와 멈추기만 없음
    const was = nowList([], { board: [{ id: 'a1', kind: 'agent', title: '서버 확인', state: 'running', startedAt: 1, steps: [] }], boardKnown: true });
    const after = page(overRows(was));
    assert.match(after, /<h3>끝남 <span>1<\/span><\/h3>[\s\S]*서버 확인/);
    assert.doesNotMatch(after, /일하는 중|now-stop/);
    // 그 차례를 멈췄거나 실패했으면 끝난 척하지 않고 그 모습으로
    const me = { type: 'me', text: '해 줘' };
    assert.deepEqual([[me, { type: 'ai' }], [me, { type: 'error', stopped: true }], [me, { type: 'error', text: '끊김' }], [{ type: 'error' }, me, { type: 'ai' }], [{ type: 'error' }, me], [], null].map(endedAs), ['done', 'stopped', 'failed', 'done', '', '', '']);
    // 연 채 다음 차례가 이어져도 앞에서 정해진 모습은 그대로, 새 일이 보이면 다시 정함. 답 줄이 늦게 오면 앞 차례의 실패를 비추지 않음
    const none = nowList([], { board: [], boardKnown: true });
    const turn1 = [{ type: 'error' }, me], done1 = [...turn1, { type: 'ai' }], turn2 = [...done1, me], fail2 = [...turn2, { type: 'error' }];
    let held = {};
    const seen = [[was, turn1], [none, turn1], [none, done1], [none, turn2], [none, fail2], [was, turn2], [none, fail2]].map(([rows, entries]) => { held = heldRows(held, rows, entries); return (held.shown.live[0] || held.shown.done[0]).state; });
    assert.deepEqual(seen, ['running', 'done', 'done', 'done', 'done', 'running', 'failed']);
    assert.equal(heldRows({}, none, fail2).shown, undefined, '본 일이 없으면 남길 것도 없음');
    // 지금 하는 일을 연 채 차례가 끝나면 돌던 줄이 끝난 모습으로 바뀌고, 다음 차례의 새 일이 보일 때까지 그대로예요
    const { heldSteps } = await load('@app/lib/turnProgress.js');
    const doing = [{ id: 'a', kind: 'tool', status: 'error' }, { id: 'b', kind: 'tool', status: 'running' }];
    let kept = {};
    const looks = [[doing, turn1], [[], done1], [[], turn2], [[], fail2], [doing, turn2], [[], fail2]].map(([list, entries]) => { kept = heldSteps(kept, list, entries); return `${kept.shown.map((x) => x.status).join()} ${kept.over}`; });
    assert.deepEqual(looks, ['error,running false', 'error,done true', 'error,done true', 'error,done true', 'error,running false', 'error,stopped true']);
    assert.deepEqual(heldSteps({}, [], done1), {}, '본 일이 없으면 남길 것도 없음');
    assert.match(page(overRows(was, 'stopped')), /<h3>멈춤 <span>1<\/span>[\s\S]*now-row bad stopped[\s\S]*서버 확인/, '사람이 멈춘 것은 빨갛지 않게(Mac 과 같음)');
    assert.match(page(overRows(was, 'failed')), /now-row bad[\s\S]*서버 확인[\s\S]*실패/);
  });
  const src = readFileSync(new URL('../src/ui/WorkSheet.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /nowOver/);
  assert.match(src, /last\.current = \{ \.\.\.last\.current, \.\.\.heldRows\(last\.current, rows, snap\.entries\) \}/);
});

test('보조 에이전트 판을 연 채 끝나면 한 번 더 새로 읽어 결과가 나옴(작업판이 없는 플랫폼), 늦게 온 앞 답은 버리고, 처음 읽기가 안 되면 다시 읽음', async (t) => {
  const doc = fakePage(t);
  t.mock.timers.enable({ apis: ['setInterval'] });
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  t.after(() => { delete globalThis.ResizeObserver; });
  await withVite(async (load) => {
    const { default: AgentPage } = await load('/src/ui/AgentDetail.jsx');
    const { I18nProvider } = await load('@app/lib/i18n.jsx');
    const { TaskBoard } = await load('/src/ui/AiSteps.jsx');
    const { createRoot } = await import('react-dom/client');
    const asks = [];
    const remote = { mac: { sid: 'x' }, tasks: { log: (_s, ref) => new Promise((done, fail) => { asks.push({ rev: ref.rev, done, fail }); }) } };
    const part = { id: 'p1', ref: 'tc1', kind: 'tool', tool: 'agent', group: 'agent', label: '보조 에이전트', target: '합계 확인', status: 'running', startedAt: Date.now() - 5e3 };
    const box = new El('div', doc);
    const root = createRoot(box);
    const draw = (p, offAt = 0) => act(async () => root.render(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(TaskBoard, { tasks: null, offAt },
      React.createElement(AgentPage, { id: 'p1', remote, scope: { kind: 'solo', key: 'k' }, agentRef: { toolUseId: 'tc1', partId: 'p1' }, snap: { entries: [], parts: [p], board: null, skew: 0 }, toast() {} })))));
    const answer = (n, log) => act(async () => { asks[n].done({ log }); });
    try {
      await draw(part);
      assert.equal(asks.length, 1);
      await act(async () => { asks[0].fail(new Error('시간이 지났어요')); });
      await act(async () => t.mock.timers.tick(4100));
      assert.equal(asks.length, 2, '처음 읽기가 안 됐으면 다시');
      await answer(1, { id: 'tc1', source: 'none', rev: 'none|||', prompt: '맡긴 글' });
      await act(async () => t.mock.timers.tick(4100));
      assert.deepEqual([asks.length, asks[2].rev], [3, 'none|||']);
      await draw({ ...part, status: 'done' });
      assert.deepEqual([asks.length, asks[3].rev], [4, ''], '끝나면 판 번호 없이 한 번 더');
      await answer(3, { id: 'tc1', source: 'none', rev: 'none|r10||', prompt: '맡긴 글', result: '세 곳 모두 맞았어요.' });
      await answer(2, { id: 'tc1', source: 'none', rev: 'none|||', prompt: '맡긴 글' });
      assert.match(box.textContent, /세 곳 모두 맞았어요\./);
      assert.doesNotMatch(box.textContent, /아직 한 일이 없어요/);
      await act(async () => t.mock.timers.tick(10e3));
      assert.equal(asks.length, 4, '끝난 뒤에는 더 읽지 않음');
      // 짧은 끊김(offAt 은 아직 0): 연결 글을 비추지 않음. 길게 끊겨야 말함
      remote.mac = null;
      remote.macs = [{ sid: 'x' }];
      await draw(part);
      assert.doesNotMatch(box.textContent, /Mac/);
      await draw(part, Date.now());
      assert.match(box.textContent, /Mac 꺼짐/);
    } finally { await act(async () => root.unmount()); }
  });
});

test('판을 오른쪽으로 밀면 앞 판으로, 옆으로 밀리는 코드·표에서 시작하면 판은 그대로(그 칸이 밀림)', async (t) => {
  const doc = fakePage(t);
  await withVite(async (load) => {
    const { WorkSheet } = await load('/src/ui/WorkSheet.jsx');
    const { I18nProvider } = await load('@app/lib/i18n.jsx');
    const { createRoot } = await import('react-dom/client');
    const board = [{ id: 'b1', kind: 'shell', title: '서버 켜기', state: 'running', startedAt: Date.now() - 5e3 }];
    const snap = { entries: [], parts: [], board, stopTask: async () => {} };
    const box = new El('div', doc);
    const root = createRoot(box);
    const ctl = { current: null };
    await act(async () => root.render(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(WorkSheet, { ctl, remote: never, scope: { kind: 'solo', key: 'k' }, snap, toast() {} }))));
    try {
      const sheet = () => findAll(doc.body, (x) => String(x.attrs?.class || '').startsWith('work-sheet'))[0] || findAll(box, (x) => String(x.attrs?.class || '').startsWith('work-sheet'))[0];
      const pages = () => findAll(sheet(), (x) => /^work-page/.test(x.attrs?.class || '')).length;
      // 누른 곳: 옆으로 밀리는 칸(wide)·다 보이는 코드·보통 글
      const spot = (over) => ({ closest: (sel) => (over === null || /input/.test(sel) ? null : { scrollWidth: over ? 900 : 300, clientWidth: 300, parentElement: null }) });
      const swipe = async (target, dx, dy = 0) => {
        const on = propsOf(sheet());
        const at = (x, y) => ({ target, touches: [{ clientX: 100 + x, clientY: 100 + y }] });
        await act(async () => { on.onTouchStart?.(at(0, 0)); for (const k of [0.3, 0.7, 1]) on.onTouchMove?.(at(dx * k, dy * k)); on.onTouchEnd?.({ touches: [] }); });
      };
      await act(async () => ctl.current.open({ list: true }));
      assert.equal(pages(), 1);
      const into = async () => { const row = findAll(sheet(), (x) => x.attrs?.class === 'now-open')[0]; await act(async () => propsOf(row).onClick({})); assert.equal(pages(), 2); };
      await into();
      await swipe(spot(true), 160);
      assert.equal(pages(), 2, '옆으로 밀리는 칸');
      await swipe(spot(null), 40);
      assert.equal(pages(), 2, '조금 밀면 제자리');
      await swipe(spot(null), 100, 140);
      assert.equal(pages(), 2, '아래로 굴리는 손가락');
      await swipe(spot(false), 160);
      assert.equal(pages(), 1, '밀 것이 없는 코드');
      await into();
      await swipe(spot(null), 160);
      assert.equal(pages(), 1, '보통 글');
    } finally { await act(async () => root.unmount()); }
  });
});

test('한 일 판: 내용만큼만 올라오고(보조 에이전트·파일만 큰 판), 할 일은 카드와 같은 모양, 말의 온 글은 제목으로 되풀이하지 않음', async (t) => {
  const doc = fakePage(t);
  await withVite(async (load) => {
    const { WorkSheet } = await load('/src/ui/WorkSheet.jsx');
    const { I18nProvider } = await load('@app/lib/i18n.jsx');
    const { stepRows } = await load('@app/lib/turnProgress.js');
    const { createRoot } = await import('react-dom/client');
    const box = new El('div', doc);
    const root = createRoot(box);
    const ctl = { current: null };
    const snap = { entries: [], parts: [], board: [], stopTask: async () => {} };
    await act(async () => root.render(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(WorkSheet, { ctl, remote: never, scope: { kind: 'solo', key: 'k' }, snap, toast() {} }))));
    try {
      const cls = (x) => String(x.attrs?.class || '');
      const all = (test) => [...findAll(doc.body, test), ...findAll(box, test)];
      const sheet = () => all((x) => cls(x).startsWith('work-sheet'))[0];
      const text = (x) => (x.nodeType === 3 ? x.data ?? x.nodeValue ?? '' : x.childNodes?.length ? [...x.childNodes].map(text).join('') : x.textContent || '');
      const title = () => text(all((x) => cls(x) === 'sheet-title')[0]);
      const rows = stepRows([{ id: 's', kind: 'text', text: '세 곳을 고쳤어요. 이제 시험을 돌릴게요.' }, { id: 'td', kind: 'todo', items: [{ text: '읽기', status: 'done' }, { text: '고치기', status: 'pending' }] }], { withTodo: true });
      const [said, todo] = rows;
      await act(async () => ctl.current.open({ step: todo }));
      assert.equal(cls(sheet()), 'work-sheet');
      assert.equal(title(), '할 일');
      assert.equal(findAll(sheet(), (x) => cls(x) === 'turn-dot').length, 2);
      assert.equal(findAll(sheet(), (x) => cls(x) === 'ai-step-todo').length, 0);
      await act(async () => ctl.current.open({ step: said }));
      assert.equal(title(), '작업 과정');
      assert.match(text(sheet()), /세 곳을 고쳤어요\. 이제 시험을 돌릴게요\./);
      await act(async () => ctl.current.open({ agent: { toolUseId: 'u1', title: '합계 확인' } }));
      assert.equal(cls(sheet()), 'work-sheet tall');
      await act(async () => ctl.current.open({ step: todo }));
      assert.equal(cls(sheet()), 'work-sheet', '새로 열면 다시 내용만큼');
    } finally { await act(async () => root.unmount()); }
  });
});

test('남은 되풀이는 "지금 하는 일"의 백그라운드 구획에 [멈추기]와 함께 보이고, 돌고 있다고 말하지 않음', async (t) => {
  const doc = fakePage(t);
  await withVite(async (load) => {
    const { NowPage } = await load('/src/ui/WorkSheet.jsx');
    const { I18nProvider } = await load('@app/lib/i18n.jsx');
    const { nowList } = await load('@app/lib/turnProgress.js');
    const { createRoot } = await import('react-dom/client');
    const board = [{ id: 'c1', kind: 'repeat', title: '배포를 확인해', state: 'running', steps: [] }, { id: 'c2', kind: 'repeat', title: '', state: 'running', steps: [] }];
    const calls = [];
    const box = new El('div', doc);
    const root = createRoot(box);
    await act(async () => root.render(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(NowPage, { rows: nowList([], { board, boardKnown: true }), onOpen() {}, onStop: async (ids) => { calls.push(...ids); } }))));
    try {
      const stops = findAll(box, (x) => x.tagName === 'BUTTON' && String(x.attrs.class).includes('now-stop'));
      assert.deepEqual(stops.map((x) => x.attrs['aria-label']), ['배포를 확인해 멈추기', '되풀이 멈추기']);
      assert.deepEqual(findAll(box, (x) => x.attrs?.class === 'now-say').map((x) => x.textContent), ['되풀이', '']);
      await act(async () => propsOf(stops[0]).onClick({}));
      assert.deepEqual(calls, ['c1']);
    } finally { await act(async () => root.unmount()); }
  });
});

// 폰의 진행 화면(ui/TurnProgress.jsx·WorkSheet.jsx·AiTasks.jsx StatusStrip, 설계 design/agent-progress 넷째 판): 지난 일 한 줄·할 일 카드·상태 줄·판
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const h = React.createElement;
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
async function withVite(fn) {
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const load = (p) => server.ssrLoadModule(p);
    const { I18nProvider } = await load('@app/lib/i18n.jsx');
    const { setLocale } = await load('@core/i18n/index.mjs');
    const draw = (locale, el) => { setLocale(locale); try { return renderToStaticMarkup(h(I18nProvider, { locale }, el)); } finally { setLocale('ko'); } };
    await fn(load, draw);
  } finally { await server.close(); }
}
const now = Date.now();
const tool = (id, group, target, extra = {}) => ({ id, kind: 'tool', tool: group, group, label: group, target, status: 'done', ...extra });
const board = [
  { id: 'a1', kind: 'agent', title: '화면 합계 확인', state: 'running', startedAt: now - 140e3, toolUseId: 'u1', summary: '주문서의 금액을 비교하는 중' },
  { id: 'a2', kind: 'agent', title: '서버 합계 확인', state: 'running', startedAt: now - 130e3, toolUseId: 'u2' },
];
const PARTS = [
  { id: 't0', kind: 'text', text: '먼저 볼게요' }, tool('r1', 'read', 'a.js'), tool('r2', 'read', 'b.js'), tool('c1', 'command', 'npm test'),
  { id: 't1', kind: 'text', text: '합계가 다른 곳을 찾았어요.' },
  { id: 'td', kind: 'todo', items: [{ text: '코드 읽기', status: 'done' }, { text: '합계 견주기', doing: '합계를 견주는 중', status: 'running' }, { text: '시험 돌리기', status: 'pending' }] },
  tool('u1', 'agent', '화면 합계 확인', { status: 'running' }), tool('u2', 'agent', '서버 합계 확인', { status: 'running' }),
];

test('도는 답(ko·en): 쓴 글은 모두 보이고 사이의 일은 닫힌 한 줄, 답 안에는 O 고리가 없음', async () => {
  await withVite(async (load, draw) => {
    const { TurnFlow } = await load('/src/ui/TurnProgress.jsx');
    const html = draw('ko', h(TurnFlow, { parts: PARTS, foldKey: 's1', live: true }));
    assert.match(html, /먼저 볼게요[\s\S]*class="turn-fold-line" aria-expanded="false"><span class="turn-fold-label">파일 2개 읽음, 명령 1개 실행<\/span>[\s\S]*합계가 다른 곳을 찾았어요/);
    assert.equal((html.match(/class="turn-fold"/g) || []).length, 1, '아직 도는 일은 줄이 아님');
    assert.doesNotMatch(html, /npm test|코드 읽기|class="spin|turn-steps/);
    assert.match(draw('en', h(TurnFlow, { parts: PARTS, foldKey: 's1', live: true })), /Read 2 files, ran 1 command/);
  });
});

test('도는 답·끝난 답: 중간 글의 표와 코드는 마크다운 본문 그대로, 사이의 일은 한 줄씩. 마지막 말 뒤의 일은 하는 중 줄이 맡으면 빠짐', async () => {
  await withVite(async (load, draw) => {
    const { TurnParts, LiveParts } = await load('/src/ui/AiSteps.jsx');
    const parts = [
      { id: 't0', kind: 'text', text: '| 항목 | 금액 |\n| --- | --- |\n| 사과 | 3 |' }, tool('r1', 'read', 'a.js'), tool('r2', 'read', 'b.js'),
      { id: 't1', kind: 'text', text: '```js\nconst total = 3;\n```' }, tool('c1', 'command', 'npm test'), tool('c2', 'command', 'npm run lint'),
    ];
    const done = draw('ko', h(TurnParts, { foldKey: 'd', parts }));
    const live = draw('ko', h(LiveParts, { parts, on: true, quiet: true, foldKey: 'l' }));
    for (const html of [done, live]) {
      assert.match(html, /<table[\s\S]*사과[\s\S]*파일 2개 읽음[\s\S]*<pre[\s\S]*total[\s\S]*명령 2개 실행/);
      assert.equal((html.match(/class="turn-fold"/g) || []).length, 2);
      assert.doesNotMatch(html, /ai-step-text|npm test/);
    }
    const taken = draw('ko', h(LiveParts, { parts, on: true, quiet: true, foldKey: 'n', now: true }));
    assert.match(taken, /total/);
    assert.equal((taken.match(/class="turn-fold"/g) || []).length, 1);
    assert.doesNotMatch(taken, /명령 2개/);
  });
});

test('할 일 카드: 하는 중인 할 일 아래 보조 에이전트, 둘 이상이면 [모두 멈추기], 멈추는 길이 없는 Mac 이면 단추 없음', async () => {
  await withVite(async (load, draw) => {
    const { ProgressCard } = await load('/src/ui/TurnProgress.jsx');
    const { progressCard } = await load('@app/lib/turnProgress.js');
    // 화면을 불러오는 데 오래 걸려도(바쁜 컴퓨터) 지난 시간이 같게 지금을 기준으로
    const card = progressCard(PARTS, { board: board.map((x) => ({ ...x, startedAt: x.startedAt + (Date.now() - now) })), boardKnown: true });
    const html = draw('ko', h(ProgressCard, { card, onStop() {} }));
    assert.match(html, /<b>할 일<\/b>[\s\S]*aria-label="3개 중 1개 끝남">1\/3</);
    assert.match(html, /<li class="running">[\s\S]*합계 견주기<\/span>[\s\S]*모두 멈추기[\s\S]*<ul class="turn-agents"[\s\S]*화면 합계 확인<\/span><span class="turn-agent-note">주문서의 금액을 비교하는 중<\/span>[\s\S]*2분 \d+초/);
    assert.equal((html.match(/class="turn-agent-line" aria-haspopup="dialog"/g) || []).length, 2, '줄마다 판을 여는 단추');
    assert.doesNotMatch(draw('ko', h(ProgressCard, { card })), /모두 멈추기/);
    assert.doesNotMatch(html, /class="spin/, 'O 고리는 상태 줄에만');
    assert.equal(draw('ko', h(ProgressCard, { card: null })), '');
    const only = draw('ko', h(ProgressCard, { card: { ...card, rows: [], items: card.items.map((x) => ({ ...x, rows: [] })) }, onStop() {} }));
    assert.match(only, /class="turn-dot" role="img" aria-label="하는 중"/, '화면 읽기에서 "선택됨"이 아니라 "하는 중"');
    assert.doesNotMatch(only, /<button|<input|aria-checked|aria-selected|aria-pressed|role="(?:radio|checkbox|option|button)"|tabindex/i, '할 일은 보기만');
  });
});

test('상태 줄: 도는 중에는 고리·하는 일·시간과 ›, 잘 끝나면 간단히 보기에서 사라지고, 실패는 까닭을 먼저 말하며 남음', async () => {
  await withVite(async (load, draw) => {
    const { StatusStrip } = await load('/src/ui/AiTasks.jsx');
    const { LiveText, TaskBoard } = await load('/src/ui/AiSteps.jsx');
    const strip = (p) => draw('ko', h(TaskBoard, { tasks: board, heardAt: Date.now() }, h(StatusStrip, { quiet: true, scope: 'q', onOpen() {}, ...p })));
    const live = strip({ tasks: board, live: h(LiveText, { since: Date.now() - 252e3, parts: PARTS, quiet: true }) });
    assert.match(live, /<button type="button" class="ai-task-strip-btn" aria-haspopup="dialog" aria-description="지금 하는 일"><i class="spin md work"/);
    assert.match(live.replace(/<[^>]+>/g, ''), /^합계를 견주는 중 · 4분 \d+초$/, '하는 중인 할 일의 글, 보조 에이전트 수는 카드가 보이므로 없음');
    const done = [{ ...board[0], state: 'done', endedAt: now - 1000 }];
    assert.equal(strip({ tasks: done }), '');
    assert.match(strip({ tasks: done, quiet: false }), /ai-task-strip done/, '보통·자세히 보기는 예전대로');
    const failed = strip({ tasks: [...done, { ...board[1], state: 'failed', endedAt: now - 1000, error: '포트가 이미 쓰이고 있어요' }] });
    assert.match(failed, /실패/);
    assert.match(failed, /class="ai-task-close"/);
    assert.doesNotMatch(strip({ tasks: board, onOpen: null }), /<button/, '볼 것이 없으면 누르는 줄이 아님');
  });
});

test('판(WorkSheet): 앱의 Sheet 하나 안에서 옆으로 들어가고, ‹ 와 Android 뒤로가 한 판만 뒤로 가며, 대화는 보이는 채', () => {
  const src = read('../src/ui/WorkSheet.jsx');
  assert.match(src, /<Sheet open=\{open\} onClose=\{close\} title=\{name\} head=/);
  assert.equal((src.match(/<Sheet /g) || []).length, 1);
  assert.match(src, /stack\.length > 1 \? <button type="button" className="icon-btn work-back" data-close/);
  assert.match(src, /hidden=\{!on\}/, '앞 판은 살아 있어 보던 자리로 돌아옴');
  const css = read('../src/ui/workSheet.css');
  assert.match(css, /\.sheet:has\(> \.sheet-items > \.work-sheet\.tall\) \{ height: calc\(100% - max\(64px, var\(--top, 0px\) \+ var\(--sp-2\)\)\); max-height: none; \}/);
  const chat = read('../src/ui/AiParts.jsx');
  assert.match(chat, /<WorkSheet ctl=\{work\}/);
  assert.doesNotMatch(read('../src/ui/routes.jsx'), /agentDetail/, '보조 에이전트는 대화를 밀어내는 화면이 아니라 판');
});

test('폰 누름 자리: 접은 줄·카드의 줄·판의 줄은 44 이상', () => {
  const css = read('../src/ui/turnProgress.css') + read('../src/ui/workSheet.css');
  for (const sel of ['.turn-fold-line', '.turn-step-line', '.turn-agent-line', '.turn-all', '.now-open', '.work-head']) {
    const rule = css.split('\n').find((l) => l.startsWith(`${sel} {`));
    assert.match(rule || '', /min-height: (?:var\(--tap\)|4[4-9]px|5\dpx)/, sel);
  }
  assert.match(css, /\.turn-stop-all::after \{[^}]*height: var\(--tap\)/);
});

test('Mac 이 끊기면(P1): 고리와 시계 없이 판을 여는 길만 남고(까닭은 위의 띠만 말함, D-39), 멈추기는 꺼 두고, 다시 이어지면 지금 모습으로', async () => {
  await withVite(async (load, draw) => {
    const { LiveText, TaskBoard } = await load('/src/ui/AiSteps.jsx');
    const { StatusStrip } = await load('/src/ui/AiTasks.jsx');
    const { ProgressCard } = await load('/src/ui/TurnProgress.jsx');
    const { progressCard } = await load('@app/lib/turnProgress.js');
    const { ScopeFeed } = await load('/src/ui/aiFeed.js');
    const now = Date.now();
    const board = [1, 2].map((n) => ({ id: `a${n}`, kind: 'agent', title: `일 ${n}`, state: 'running', startedAt: now - 190e3, toolUseId: `u${n}` }));
    const strip = (offAt, locale = 'ko', p = {}) => draw(locale, h(TaskBoard, { tasks: board, heardAt: now, offAt }, h(StatusStrip, { live: h(LiveText, { since: now - 60e3, parts: [], quiet: true }), tasks: board, quiet: true, scope: 'q', off: !!offAt, onOpen() {}, ...p })));
    assert.match(strip(0), /spin md work/);
    const off = strip(now - 60e3);
    assert.match(off, /^<div class="ai-task-strip off"><button type="button" class="ai-task-strip-btn" aria-haspopup="dialog"><span class="ai-task-strip-text">지금 하는 일<\/span><svg/, '판의 제목과 같은 말');
    assert.doesNotMatch(off, /spin|ai-task-dot|live-clock|\d+(초|분)|Mac/, '고리도 시계도 없고, 까닭을 되풀이하지 않음');
    assert.match(strip(now, 'ko', { offName: '백그라운드 작업' }), /ai-task-strip-text">백그라운드 작업</, '판에 끝난 것만 있으면 그 판의 제목으로');
    assert.match(strip(now, 'en'), /ai-task-strip-text">In progress</);
    assert.equal(strip(now, 'ko', { onOpen: null }), '', '열 것이 없으면 줄을 두지 않음');
    assert.equal(strip(now, 'ko', { live: null, onOpen: null }), '');
    assert.match(read('../src/ui/AiParts.jsx'), /onOpen=\{hasNow \? openNow : null\} off=\{!!cut\} offName=\{listTitle\(nowRows, t\)\}/);
    // 카드의 시간은 끊긴 때에 멈추고 [모두 멈추기]는 눌리지 않음
    const card = progressCard([], { board, boardKnown: true, now });
    const drawn = (offAt) => draw('ko', h(TaskBoard, { tasks: board, offAt }, h(ProgressCard, { card, onStop() {} })));
    assert.match(drawn(now - 60e3), /turn-time">2분 10초/);
    assert.match(drawn(0), /turn-time">3분 10초/);
    assert.match(drawn(now - 60e3), /<button[^>]*class="turn-stop-all"[^>]*disabled/);
    assert.doesNotMatch(drawn(0), /<button[^>]*class="turn-stop-all"[^>]*disabled/);
    // 다시 이어져도 새로 받을 때까지는 '모름', 받으면 끝난 일은 끝난 것으로
    const handlers = new Map();
    let reply = { live: { streamId: 's1', kind: 'chat', startedAt: now, elapsed: 0, parts: [{ id: 'c1', kind: 'tool', status: 'running' }] }, extra: {}, recent: [] };
    const remote = { mac: { sid: 'm1' }, macs: [], on: (e, f) => handlers.set(e, f), off() {}, solo: { watch: async () => reply, unwatch: async () => {}, history: async () => ({ entries: [], cursor: null }) }, tasks: {}, queue: {}, wait: {} };
    const feed = new ScopeFeed({ remote, scope: { kind: 'solo', key: 'k' }, timers: { set: () => 0, clear() {} } });
    const settle = () => new Promise((r) => { setTimeout(r, 20); });
    feed.start(); await settle();
    assert.deepEqual([feed.state.live.on, feed.state.stale], [true, false]);
    remote.mac = null; handlers.get('macs')();
    assert.deepEqual([feed.state.live.on, feed.state.stale], [true, true]);
    reply = { live: null, extra: {}, recent: [] };
    remote.mac = { sid: 'm1' }; handlers.get('macs')();
    assert.equal(feed.state.stale, true, '아직 새로 받지 못함');
    await settle();
    assert.deepEqual([feed.state.live.on, feed.state.stale], [false, false], '끊긴 사이에 끝난 일');
    feed.stop();
  });
});

test('생각(폰은 생각 글을 받지 않음)은 간단히 보기에서 보이지 않음: 목록의 줄에도, 답에도', async () => {
  await withVite(async (load, draw) => {
    const { TurnFlow, StepList } = await load('/src/ui/TurnProgress.jsx');
    const thought = { id: 'th', kind: 'thinking', done: true, ms: 3000 };
    const list = draw('ko', h(StepList, { parts: [thought, tool('c1', 'command', 'npm test')] }));
    assert.doesNotMatch(list, /생각/);
    assert.equal((list.match(/<li>/g) || []).length, 1);
    const flow = draw('ko', h(TurnFlow, { parts: [thought, { id: 't', kind: 'text', text: '고칠게요.' }], foldKey: 'q' }));
    assert.match(flow, /고칠게요/);
    assert.doesNotMatch(flow, /생각|turn-fold/);
  });
});

test('상태 줄의 보조 에이전트 수는 "지금 하는 일" 판이 세는 것과 같음: 맡기는 호출은 끝났어도 도는 것(Codex·ACP)까지', async () => {
  await withVite(async (load, draw) => {
    const { LiveText, TaskBoard } = await load('/src/ui/AiSteps.jsx');
    const { liveAgents, nowList } = await load('@app/lib/turnProgress.js');
    const kid = (id, state, extra = {}) => tool(id, 'agent', id, { task: { id: `T-${id}`, state }, thread: `T-${id}`, ...extra });
    const server = { id: 'term1', kind: 'terminal', title: 'npm run dev', state: 'running', startedAt: now - 9e3 };
    for (const [parts, tasks, want] of [[[kid('a', 'running'), kid('b', 'running'), kid('c', 'completed')], null, 2], [[kid('a', 'running'), kid('b', 'completed')], [server], 1], [PARTS, board, 2]]) {
      assert.equal(liveAgents(parts, { board: tasks }), want);
      assert.equal(nowList(parts, { board: tasks, boardKnown: !!tasks }).live.length, want);
      const said = draw('ko', h(TaskBoard, { tasks, heardAt: Date.now() }, h(LiveText, { since: now - 9e3, parts: [...parts, tool('x', 'command', 'npm test', { status: 'running' })] }))).replace(/<[^>]+>/g, '');
      assert.match(said, new RegExp(`보조 에이전트 ${want}개`), said);
    }
  });
});

test('답(폰): 찍은 화면은 낸 일의 줄 오른쪽 끝에, 만든 그림은 그 줄 아래에(Mac 과 같음). 대화가 준 그림 줄(PicStrip)로 그려요', async () => {
  await withVite(async (load, draw) => {
    const { TurnFlow } = await load('/src/ui/TurnProgress.jsx');
    const { PicStrip } = await load('/src/ui/agentOpen.js');
    const Strip = ({ refs, line }) => h('div', { className: line ? 'small' : 'strip' }, refs.join(','));
    const parts = [{ id: 'a', kind: 'text', text: '찍어 볼게요' }, tool('s1', 'browser', 'shot', { images: ['r1.png', 'r2.png'] }), { id: 'b', kind: 'text', text: '버튼이 보여요' }, tool('s2', 'imageGen', 'cat', { images: ['r3.png'] })];
    const html = draw('ko', h(PicStrip.Provider, { value: Strip }, h(TurnFlow, { parts, foldKey: 's' })));
    assert.match(html, /찍어 볼게요[\s\S]*turn-fold-row"><button[^>]*turn-fold-line[\s\S]*<\/button><div class="small">r1.png,r2.png<\/div>[\s\S]*버튼이 보여요[\s\S]*<div class="strip">r3.png<\/div>/);
    assert.doesNotMatch(draw('ko', h(TurnFlow, { parts, foldKey: 's' })), /strip|small|turn-fold-row/, '그림 줄을 주지 않은 곳(대화 밖)은 그리지 않음');
  });
});

// 입력칸 위 승인 칸·할 일 줄과 지난 답 동작(PR 2): 순수 계산 + 그린 모양(ko·en)
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-ai-dock-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, [
  `export { I18nProvider } from ${JSON.stringify(src('lib/i18n.jsx'))};`,
  `export { ApprovalDock, Docked, PartList, PartsView, TodoStrip, TurnParts } from ${JSON.stringify(src('components/AiParts.jsx'))};`,
  `export { AiChat } from ${JSON.stringify(src('components/AiChat.jsx'))};`,
  `export { dockedGroup, dockedWaitText, dockIndex, dockParts, dockStep, showPlan, todoStrip } from ${JSON.stringify(src('lib/aiParts.js'))};`,
  `export { setLocale } from ${JSON.stringify(new URL('../core/i18n/index.mjs', import.meta.url).pathname)};`,
].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
const m = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');
const draw = (locale, node) => {
  m.setLocale(locale);
  try { return renderToStaticMarkup(React.createElement(m.I18nProvider, { locale }, node)); } finally { m.setLocale('ko'); }
};

const req = (id, extra = {}) => ({ id, kind: 'tool', tool: 'Bash', ai: 'claude', roomId: 'solo:claude:k1', roomTitle: 'Session', summary: `cmd ${id}`, detail: `cmd ${id}`, dm: null, ...extra });
const part = (id, state = 'pending', extra = {}) => ({ id: `ap${id}`, kind: 'approval', approvalId: id, state, tool: 'Bash', summary: `cmd ${id}`, ...extra });

test('dockParts: 승인 요청마다 진행 말풍선의 조각을 쓰고, 없으면 요청으로 조각을 만들어 orphan 으로 표시', () => {
  const live = [part(1), { id: 't', kind: 'text', text: 'x' }];
  const list = m.dockParts([req(1), req(2, { form: true, server: 'srv' })], live);
  assert.deepEqual(list.map((d) => [d.id, d.orphan]), [[1, false], [2, true]]);
  assert.equal(list[0].part, live[0]);
  assert.deepEqual(list[1].part, { id: 'a2', kind: 'approval', approvalId: 2, tool: 'Bash', form: true, server: 'srv', summary: 'cmd 2', state: 'pending', expiresAt: null });
  assert.deepEqual(m.dockParts([], live), []);
  assert.deepEqual(m.dockParts(undefined, undefined), []);
});

test('계획 글이 대화에 그려질 때만 칸이 단추 줄로 줄어들어요: 접힌 보조 에이전트 안이거나 글이 없으면 칸이 글까지 보임', () => {
  const plan = (id, extra) => req(id, { kind: 'plan', tool: 'ExitPlanMode', detail: 'PLAN-TEXT', ...extra });
  const pp = (id, extra) => part(id, 'pending', { tool: 'ExitPlanMode', summary: '', ...extra });
  const read = (r, parts) => m.dockParts([r], parts)[0].read;
  assert.equal(read(plan(1), [pp(1)]), true);
  assert.equal(read(plan(1), []), false, '진행에 조각이 없음');
  assert.equal(read(plan(1), [{ id: 'sub', kind: 'tool' }, pp(1, { parent: 'sub' })]), false, '보조 에이전트 안은 접혀 있음');
  assert.equal(read(plan(1, { detail: '' }), [pp(1)]), false, '글을 받지 못함');
  const dockOf = (r, parts) => draw('ko', React.createElement(m.ApprovalDock, { list: m.dockParts([r], parts), index: 0, onPick() {}, onToast() {}, dockRef: null }));
  assert.ok(!dockOf(plan(1), [pp(1)]).includes('PLAN-TEXT'), '대화에 있으면 단추 줄만');
  assert.ok(dockOf(plan(1), [{ id: 'sub', kind: 'tool' }, pp(1, { parent: 'sub' })]).includes('PLAN-TEXT'));
});

test('showPlan: 넘겨 온 요청이 계획이면 같은 대화 안의 그 계획 글로 굴려요', () => {
  const seen = [];
  const talk = { querySelector: (q) => (q === '[data-plan="7"]' ? { scrollIntoView: (o) => seen.push(o) } : null), parentElement: null };
  const box = { parentElement: { querySelector: () => null, parentElement: talk } };
  assert.equal(m.showPlan(box, 7), true);
  assert.deepEqual(seen, [{ block: 'start' }]);
  assert.equal(m.showPlan(box, 8), false, '계획이 아니면 그대로');
  assert.equal(m.showPlan(null, 7), false);
  // 두 앱 모두 넘길 때 불러요
  assert.match(fs.readFileSync(src('components/AiParts.jsx'), 'utf8'), /onPick\(id\); if \(showPlan\(dockRef\?\.current, id\)\) onPlanShown\?\.\(id\);/);
  assert.match(fs.readFileSync(new URL('../../mobile/src/ui/AiSteps.jsx', import.meta.url), 'utf8'), /dock\.setId\(id\); if \(showPlan\(dock\.ref\.current, id\)\) onPlanShown\?\.\(id\);/);
});

test('기다리는 요청이 여럿이어도 계획 글은 대화에 그대로 보여요(칸의 [진행하기]만 남지 않게)', () => {
  const plan = req(2, { kind: 'plan', tool: 'ExitPlanMode', detail: 'PLAN-TEXT' });
  const parts = [part(1), part(2, 'pending', { tool: 'ExitPlanMode', summary: '' }), part(3)];
  const approvals = new Map([[1, req(1)], [2, plan], [3, req(3)]]);
  const html = draw('ko', React.createElement(m.Docked.Provider, { value: { ids: new Set([1, 2, 3]), focus() {} } }, React.createElement(m.PartList, { parts, sid: 's', approvals, onToast() {} })));
  assert.ok(html.includes('PLAN-TEXT'), '앞에 다른 요청이 있어도 계획 글을 그림');
  assert.deepEqual(m.dockedGroup(parts, new Set([1, 2, 3])), { first: 'ap1', count: 2 }, '계획은 제자리에 있으니 묶음 수에서 빠짐');
});

test('계획 글이 보이는지 아직 재지 못한 동안(처음 그린 순간)에는 [진행하기]와 [⌄]가 꺼져 있어요. 글까지 함께 보이는 칸은 켜져 있어요', () => {
  const plan = req(2, { kind: 'plan', tool: 'ExitPlanMode', detail: 'PLAN-TEXT' });
  const dock = (read) => draw('ko', React.createElement(m.ApprovalDock, { list: [{ id: 2, req: plan, part: part(2, 'pending', { tool: 'ExitPlanMode', summary: '' }), read }], index: 0, onPick() {}, onToast() {}, dockRef: { current: null } }));
  const go = (html) => [...html.matchAll(/<button[^>]*class="btn primary"[^>]*>/g)].map((x) => /disabled=""/.test(x[0]));
  assert.deepEqual(go(dock(true)), [true, true]);
  assert.deepEqual(go(dock(false)), [false, false]);
});

test('dockIndex·dockStep: 고른 번호가 없으면 처음, ‹ › 는 끝에서 돌아감', () => {
  const list = [{ id: 5 }, { id: 8 }, { id: 9 }];
  assert.equal(m.dockIndex(list, 8), 1);
  assert.equal(m.dockIndex(list, 99), 0, '답해서 사라진 번호는 처음으로');
  assert.equal(m.dockIndex(list, null), 0);
  assert.equal(m.dockIndex([], 5), -1);
  assert.equal(m.dockStep(0, -1, 3), 2);
  assert.equal(m.dockStep(2, 1, 3), 0);
  assert.equal(m.dockStep(1, 1, 3), 2);
  assert.equal(m.dockStep(0, 1, 0), 0);
});

test('todoStrip: 완료 수·지금 하는 항목, 하는 중이 없으면 아직 안 한 첫 항목, 목록이 없으면 null', () => {
  const todo = (items) => ({ id: 'todo', kind: 'todo', items });
  const s = m.todoStrip([{ id: 't', kind: 'text', text: 'x' }, todo([{ text: 'a', status: 'done' }, { text: 'b', status: 'running' }, { text: 'c', status: 'todo' }])]);
  assert.equal(s.done, 1); assert.equal(s.total, 3); assert.equal(s.current, 'b');
  assert.equal(m.todoStrip([todo([{ text: 'a', status: 'done' }, { text: 'c', status: 'pending' }])]).current, 'c');
  assert.equal(m.todoStrip([todo([{ text: 'a', status: 'done' }])]).current, '');
  assert.equal(m.todoStrip([todo([])]), null);
  assert.equal(m.todoStrip([{ id: 't', kind: 'text', text: 'x' }]), null);
  assert.equal(m.todoStrip(undefined), null);
});

test('승인 칸에 올라간 승인: 말풍선에는 한 줄만, 칸에는 카드와 1/3 넘김', () => {
  const approvals = new Map([[1, req(1)], [2, req(2)], [3, req(3)]]);
  const ctx = { ids: new Set([1]), focus() {} };
  const parts = [part(1), part(2)];
  const inLog = (locale) => draw(locale, React.createElement(m.Docked.Provider, { value: ctx }, React.createElement(m.PartList, { parts, sid: 's', approvals, onToast() {} })));
  const ko = inLog('ko');
  assert.ok(ko.includes('승인 기다리는 중 · '), '한 줄');
  assert.equal((ko.match(/class="pm ai-approval pending"/g) || []).length, 1, '올라가지 않은 승인(2)만 카드로 남음');
  assert.match(ko, /<button type="button" class="part-head"[^>]*title="[^"]+"/);
  assert.ok(inLog('en').includes('Waiting for approval · '));

  const list = m.dockParts([req(1), req(2), req(3)], [part(1), part(2), part(3)]).map((d) => ({ ...d, req: approvals.get(d.id) }));
  const dock = (locale, index) => draw(locale, React.createElement(m.ApprovalDock, { list, index, onPick() {}, onToast() {} }));
  const first = dock('ko', 0);
  assert.ok(first.includes('1/3') && first.includes('data-request-id="1"') && !first.includes('data-request-id="2"'));
  assert.ok(first.includes('aria-label="이전 요청"') && first.includes('aria-label="다음 요청"'));
  assert.ok(dock('ko', 2).includes('3/3'));
  assert.ok(dock('en', 1).includes('aria-label="Next request"'));
  const one = draw('ko', React.createElement(m.ApprovalDock, { list: list.slice(0, 1), index: 0, onPick() {}, onToast() {} }));
  assert.ok(!one.includes('1/1') && one.includes('data-request-id="1"'), '한 건이면 넘김 없음');
  assert.equal(draw('ko', React.createElement(m.ApprovalDock, { list: [], index: -1, onPick() {}, onToast() {} })), '');
});

test('dockedWaitText: 승인은 도구·요약, 질문은 첫 질문, 계획은 주어 없이, 여럿은 N건(에이전트 이름에 조사를 붙이지 않음)', () => {
  const ko = (fn) => { m.setLocale('ko'); return fn(); };
  const en = (fn) => { m.setLocale('en'); try { return fn(); } finally { m.setLocale('ko'); } };
  const tool = req(1);
  assert.equal(ko(() => m.dockedWaitText(tool, { part: part(1), tool: '명령 실행 (Bash)' })), '승인 기다리는 중 · 명령 실행 (Bash) · cmd 1');
  const ask = req(2, { kind: 'choice', choice: true, questions: [{ id: 'q', question: '어느 폴더로\n옮길까요?', options: [] }] });
  assert.equal(ko(() => m.dockedWaitText(ask, { part: part(2) })), '답 기다리는 중 · 어느 폴더로 옮길까요?');
  assert.equal(en(() => m.dockedWaitText({ ...ask, questions: [{ id: 'q', question: 'Which folder should I move it to?' }] }, { part: part(2) })), 'Waiting for an answer · Which folder should I move it to?');
  assert.equal(ko(() => m.dockedWaitText(req(3, { form: true, message: '토큰을 넣어 주세요' }))), '답 기다리는 중 · 토큰을 넣어 주세요');
  assert.equal(ko(() => m.dockedWaitText(req(3, { kind: 'form' }))), '답 기다리는 중', '물음 글이 없으면 주어 없이');
  assert.equal(ko(() => m.dockedWaitText(req(4, { kind: 'plan' }))), '계획 승인 기다리는 중');
  assert.equal(ko(() => m.dockedWaitText(null, { part: part(4, 'pending', { tool: 'ExitPlanMode' }) })), '계획 승인 기다리는 중', '요청을 아직 못 받아도 조각으로');
  assert.equal(en(() => m.dockedWaitText(req(4, { kind: 'plan' }))), 'Waiting for plan approval');
  assert.equal(ko(() => m.dockedWaitText(tool, { count: 3 })), '승인 기다리는 중 · 3건');
  for (const text of [ko(() => m.dockedWaitText(ask)), ko(() => m.dockedWaitText(req(4, { kind: 'plan' })))]) assert.doesNotMatch(text, /Claude Code가|승인 기다리는 중 · Claude/);
  // 승인 칸이 같은 요청을 보이는 동안의 조용한 한 줄(설계 agent-activity P6)
  assert.equal(ko(() => m.dockedWaitText(tool, { part: part(1), brief: true })), '승인을 기다려요');
  assert.equal(ko(() => m.dockedWaitText(ask, { brief: true })), '답을 기다려요');
  assert.equal(ko(() => m.dockedWaitText(req(4, { kind: 'plan' }), { brief: true })), '계획 승인을 기다려요');
  assert.equal(ko(() => m.dockedWaitText(tool, { count: 3, brief: true })), '승인 3건을 기다려요');
  assert.equal(en(() => m.dockedWaitText(tool, { brief: true })), 'Waiting for approval');
});

test('dockedGroup: 올라간 기다리는 요청이 둘 이상일 때만 첫 줄과 건수', () => {
  const ids = new Set([1, 2, 3]);
  assert.deepEqual(m.dockedGroup([part(1), part(2), part(3, 'once')], ids), { first: 'ap1', count: 2 });
  assert.equal(m.dockedGroup([part(1)], ids), null, '하나면 그대로 한 줄');
  assert.equal(m.dockedGroup([part(1), part(2)], new Set([1])), null);
  assert.equal(m.dockedGroup([part(1), part(2)], ids, (id) => id === 1), null, '요청이 없는 줄은 세지 않음');
  assert.equal(m.dockedGroup(undefined, ids), null);
});

test('승인 여러 건이 칸에 올라가면 말풍선에는 "승인 기다리는 중 · N건" 한 줄만', () => {
  const approvals = new Map([[1, req(1)], [2, req(2)], [3, req(3)]]);
  const ctx = { ids: new Set([1, 2, 3]), focus() {} };
  const inLog = (locale) => draw(locale, React.createElement(m.Docked.Provider, { value: ctx }, React.createElement(m.PartList, { parts: [part(1), part(2), part(3)], sid: 's', approvals, onToast() {} })));
  const ko = inLog('ko');
  assert.equal((ko.match(/ai-dock-row/g) || []).length, 1);
  assert.ok(ko.includes('승인 기다리는 중 · 3건'));
  assert.ok(inLog('en').includes('Waiting for approval · 3'));
});

test('승인 칸의 ‹ 1/3 › 는 카드 머리 줄 안에 있음', () => {
  const approvals = new Map([[1, req(1)], [2, req(2)]]);
  const list = m.dockParts([req(1), req(2)], [part(1), part(2)]).map((d) => ({ ...d, req: approvals.get(d.id) }));
  const html = draw('ko', React.createElement(m.ApprovalDock, { list, index: 0, onPick() {}, onToast() {} }));
  const [head, pager, body] = ['class="pm-head"', 'ai-dock-pager', 'class="pm-scroll"'].map((x) => html.indexOf(x));
  assert.ok(head > 0 && pager > head && body > pager, '카드 위에 따로 뜨지 않고 머리 줄 안에');
});

test('할 일 줄: "할 일 3/7 · 지금 하는 일", 접힌 채로 시작하고 영어도 같은 모양', () => {
  const items = [{ text: 'Read', status: 'done' }, { text: 'Fix', status: 'done' }, { text: 'Run tests', status: 'running' }, { text: 'Ship', status: 'todo' }];
  const strip = m.todoStrip([{ id: 'todo', kind: 'todo', items }]);
  const ko = draw('ko', React.createElement(m.TodoStrip, { strip }));
  assert.ok(ko.includes('할 일 2/4 · Run tests') && ko.includes('aria-expanded="false"') && !ko.includes('part-todos'));
  assert.ok(draw('en', React.createElement(m.TodoStrip, { strip })).includes('To-do 2/4 · Run tests'));
});

const api = new Proxy({ folder: '/w', home: false, scope: { kind: 'solo', key: 'k1' } }, { get: (o, k) => (k in o ? o[k] : () => Promise.resolve(null)) });
const entries = [
  { id: 'm1', type: 'me', text: 'First', at: '2026-12-07T01:00:00Z' },
  { id: 'a1', type: 'ai', text: 'Old answer', at: '2026-12-07T01:01:00Z' },
  { id: 'm2', type: 'me', text: 'Second', at: '2026-12-07T01:02:00Z' },
  { id: 'a2', type: 'ai', text: 'New answer', at: '2026-12-07T01:03:00Z' },
];
const chat = (extra) => ({ api, scopeKey: 'k1', ai: 'claude', ready: true, working: false, activity: null, entries, live: { on: false, parts: [], queue: [] }, approvals: [], draftKey: 'k1', folder: '/w', loaded: true, onToast() {}, ...extra });

test('AiChat: 승인은 입력칸 위 칸에만 카드로, 말풍선에는 한 줄만 / 마지막 답의 동작만 늘 보임', () => {
  const todo = { id: 'todo', kind: 'todo', items: [{ text: 'a', status: 'done' }, { text: 'Run tests', status: 'running' }] };
  const live = { on: true, streamId: 's1', startedAt: Date.now() - 5000, parts: [todo, part(7)], queue: [] };
  const html = draw('ko', React.createElement(m.AiChat, chat({ working: true, activity: { text: 'x' }, live, approvals: [req(7), req(8)] })));
  const wrapAt = html.indexOf('class="ai-composer-wrap"');
  assert.ok(wrapAt > 0);
  const log = html.slice(0, wrapAt);
  const wrap = html.slice(wrapAt);
  assert.ok(!log.includes('class="ai-approval pending"'), '말풍선 안에는 카드가 없음');
  assert.ok(log.includes('승인 기다리는 중 · '), '말풍선 안 한 줄');
  assert.ok(!html.includes('class="ai-status'), '승인 칸에 카드가 있으면 상태 줄의 기다림 글을 되풀이하지 않고, 중지는 입력칸에 있어 줄째 없음(표시 하나)');
  assert.ok(!wrap.slice(wrap.indexOf('class="ai-dock"')).includes('class="ai-approval-sum"'), '승인 칸 카드에 도구·요약 부제를 겹쳐 두지 않음');
  assert.ok(wrap.includes('class="ai-dock"') && wrap.includes('1/2') && wrap.includes('data-request-id="7"'), '승인 칸');
  assert.ok(wrap.indexOf('class="ai-dock"') < wrap.indexOf('class="composer-wrap"'), '입력칸 위');
  assert.ok(log.includes('class="turn-card"') && log.includes('>1/2<') && log.includes('Run tests') && !wrap.includes('ai-todo-strip'), '간단히 보기: 할 일은 대화 안 카드 하나로(설계 agent-progress 셋째 판)');
  assert.ok(!log.includes('part-todo'), '진행 안에서는 할 일 조각을 숨김');
  // 끝난 뒤(진행 없음): 줄과 칸이 사라짐
  const idle = draw('ko', React.createElement(m.AiChat, chat()));
  assert.ok(!idle.includes('ai-dock') && !idle.includes('turn-card'));
  // 동작 줄: 마지막 AI 답만 .last
  assert.equal((idle.match(/class="ai-reply-actions last"/g) || []).length, 1);
  assert.equal((idle.match(/class="ai-reply-actions"/g) || []).length, 1);
});

test('좁은 채널 작업 공간 칸: 승인 카드 높이를 낮추고, 흐름 카드는 승인 칸이 뜬 동안 한 줄, 도구가 없으면 도구 줄 없음, 머리 줄은 칩 줄과 한 줄(최종 검토 M3)', () => {
  const css = fs.readFileSync(src('styles.css'), 'utf8');
  const panel = fs.readFileSync(src('components/WorkspacePanel.jsx'), 'utf8');
  assert.match(css, /\.side-panel \.ai-dock \.ai-approval \{ max-height: min\(30vh, 260px\); \}/);
  assert.match(css, /\.side-panel\.ai-panel:has\(\.ai-dock\) \.ws-flow-slot:not\(:focus-within\) \.flow-go \{ flex-wrap: nowrap;/);
  assert.match(panel, /<div className="ws-flow-slot" tabIndex=\{-1\}>\s*<FlowStartRow /, '흐름 부품은 그대로, 감싸는 자리만');
  assert.match(panel, /if \(!tools \|\| plugins\.length \+ servers\.length === 0\) return failed;/);
  assert.match(css, /:has\(> \.ws-head\):not\(:has\(> \.ai-memory-sec\)\) > \.panel-head \{ position: absolute;/);
  // 좁은 카드 발: 체크 상자 묶음은 늘 제 줄에 한 줄에 하나씩(실측 13), 단추는 오른쪽 끝(S5)
  assert.match(css, /\.approval-remember \{ flex: 1 0 100%; min-width: 0; display: flex; flex-direction: column;/);
  assert.match(css, /\.ai-approval \{ container-type: inline-size; \}\n@container \(max-width: 520px\) \{\n  \.ai-approval-foot > \.grow \{ display: none; \}/);
});

test('단계 줄은 답 글보다 흐리게(바뀐 파일 카드는 그대로), 폰도 같음(최종 검토 S1)', () => {
  const css = fs.readFileSync(src('styles.css'), 'utf8');
  assert.match(css, /\.ai-log :is\(\.part-tool, \.part-group, \.part-run, \.part-think, \.part-diff, \.part-line\) > :is\(\.part-head, \.part-head-row > \.part-head\) \.part-label \{ font-weight: 400; color: var\(--sub\); \}/);
  assert.match(fs.readFileSync(src('components/turnProgress.css'), 'utf8'), /\.file-line \{[^}]*font-size: var\(--fs-body\); color: var\(--ink\);/);
  const phone = fs.readFileSync(new URL('../../mobile/src/mobile.css', import.meta.url), 'utf8');
  assert.match(phone, /\.ai-step-label \{[^}]*font-weight: 400; color: var\(--sub\); \}/);
});

test('끝난 차례의 접은 줄은 걸린 시간만(실패 수·종류 셈 없음), 실패·중지한 차례는 표시만 남김(설계 agent-progress 셋째 판)', () => {
  const work = [{ id: 'c1', kind: 'tool', group: 'command', status: 'error', label: 'x', target: 'npm test' }, { id: 'c2', kind: 'tool', group: 'command', status: 'done', label: 'x', target: 'npm test' }, { id: 't', kind: 'text', text: '고쳤어요.' }];
  const fold = (failed) => draw('ko', React.createElement(m.PartsView.Provider, { value: 'compact' }, React.createElement(m.TurnParts, { parts: work, sid: 's', took: 1000, answer: false, failed, onToast() {} })));
  assert.match(fold(false), /class="turn-fold part-work"><button type="button" class="turn-fold-line" aria-expanded="false"><span class="turn-fold-label">1초 동안 작업함<\/span>/);
  assert.doesNotMatch(fold(false), /실패|명령/);
  assert.match(fold(true), /class="turn-fold part-work failed"/);
  assert.match(fs.readFileSync(src('components/AiChat.jsx'), 'utf8'), /<TurnParts parts=\{parts\} sid=\{sid\} foldKey=\{foldOf\(e\)\} took=\{took\} answer=\{false\} failed onToast/, '오류·중지 줄의 차례는 failed');
  const phone = fs.readFileSync(new URL('../../mobile/src/ui/AiSteps.jsx', import.meta.url), 'utf8');
  assert.match(phone, /<StepFold k=\{`\$\{foldKey\}:work`\} label=\{doneLabel\(took\)\} head=/, '폰도 걸린 시간만');
});

test('상태 줄: 일하는 내내 O 고리와 지금 하는 일, 승인을 기다리면 고리 없음, 보조 에이전트만 돌면 꼬리의 수를 겹쳐 쓰지 않음', () => {
  const at = (parts, extra = {}, activity = { label: '처리하는 중' }, locale = 'ko') => {
    const live = { on: true, streamId: 's9', startedAt: Date.now() - 36e3, parts, queue: [], ...extra };
    const html = draw(locale, React.createElement(m.AiChat, chat({ working: true, activity, live })));
    const line = /<(div|button)[^>]*class="ai-status-line[\s\S]*?<\/\1>/.exec(html)?.[0] || '';
    return { spin: (line.match(/class="spin sm work"/g) || []).length, shimmer: /ai-shimmer/.test(line), text: line.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, '') };
  };
  const run = (id, group, extra = {}) => ({ id, kind: 'tool', tool: 'x', group, status: 'running', label: 'x', target: 'y', ...extra });
  // toolUseId: 그 일을 맡긴 도구 호출(실제 작업판 줄에는 늘 있음). 첫째가 아래 조각 'a' 와 같은 일
  const tasks = [1, 2, 3].map((n) => ({ id: `a${n}`, kind: 'agent', state: 'running', fg: true, title: `일 ${n}`, toolUseId: n === 1 ? 'a' : `u${n}`, startedAt: Date.now(), lastAt: Date.now() }));
  assert.deepEqual(at([]), { spin: 1, shimmer: false, text: '준비하는 중 · 36초' }, '첫 조각 전에도 같은 시계');
  assert.equal(at([], { extra: { tasks } }).text, '준비하는 중 · 36초', '보조 에이전트는 할 일 카드가 보이므로 꼬리에 두지 않음');
  assert.match(at([], { startedAt: Date.now() - 300e3 }).text, /^준비하는 중 · 5분 .*소식이 없어요/);
  assert.equal(at([], { startedAt: 0 }).text, '준비하는 중', '시작을 모르면 시간 없이');
  assert.deepEqual(at([run('a', 'command'), run('b', 'command')]), { spin: 1, shimmer: false, text: '명령 2개를 실행하는 중 · 36초' });
  assert.equal(at([run('a', 'agent')], { extra: { tasks } }).text, '보조 에이전트 3개가 일하는 중 · 36초');
  assert.equal(at([run('a', 'agent'), run('b', 'read')], { extra: { tasks } }).text, '파일을 읽는 중 · 36초');
  assert.equal(at([run('a', 'agent'), run('b', 'read')], { extra: { tasks } }, undefined, 'en').text, 'Reading files · 36s');
  assert.equal(at([run('a', 'command', { status: 'done' })]).text, '작업 중 · 36초');
  assert.equal(at([run('a', 'command')], {}, { label: '질문을 조사하는 중', why: 'question' }).text, '질문을 조사하는 중 · 36초', '종류가 있는 일의 글은 그대로');
  const wait = at([run('a', 'command'), { id: 'p', kind: 'approval', approvalId: 77, tool: 'Bash', summary: 'x', state: 'pending' }]);
  assert.equal(wait.spin, 0, '사람을 기다리는 동안은 고리 없음');
  assert.doesNotMatch(wait.text, /실행하는 중/);
});

test('중지는 상용 앱처럼 입력칸의 보내기 자리: 일하는 중 빈 입력칸이면 ■ 중지, 글이 있으면 ■ 와 ↑ 를 함께, 상태 줄에는 [중지]가 없음(최종 검토 S4)', () => {
  const live = { on: true, streamId: 's1', startedAt: Date.now() - 5000, parts: [{ id: 'c', kind: 'tool', group: 'command', status: 'running', label: 'x', target: 'npm test' }], queue: [] };
  const html = draw('ko', React.createElement(m.AiChat, chat({ working: true, activity: { text: 'x' }, live })));
  assert.match(html, /<button type="button" class="send stop" aria-label="멈추기"[^>]*><span class="stop-square" aria-hidden="true"><\/span><\/button>/);
  assert.match(html, /class="ai-status quiet"><span class="sr-only" aria-live="polite"><\/span><div class="ai-status-line static"><i class="spin sm work" aria-hidden="true">(?:<b [^>]*><\/b>){6}<\/i><span class="ai-status-text"><span class="live-time">명령을 실행하는 중 · 5초<\/span><\/span><\/div><\/div>/, '상태 줄은 O 고리와 지금 하는 일·시계만');
  assert.ok(html.indexOf('class="ai-status quiet"') > html.indexOf('class="ai-composer-wrap"') && html.indexOf('class="ai-status quiet"') < html.indexOf('class="composer-wrap"'), '상태 줄은 기록 밖 입력칸 바로 위 한 자리(설계 agent-activity P2)');
  assert.ok(draw('en', React.createElement(m.AiChat, chat({ working: true, activity: { text: 'x' }, live }))).includes('class="send stop" aria-label="Stop"'));
  const idle = draw('ko', React.createElement(m.AiChat, chat()));
  assert.ok(!idle.includes('send stop') && idle.includes('class="send"'), '쉬는 동안은 보내기');
  // 폰 입력칸 멈추기도 같은 글(ai.chat.stop)과 같은 네모
  const phone = fs.readFileSync(new URL('../../mobile/src/ui/AiParts.jsx', import.meta.url), 'utf8');
  assert.match(phone, /\{busy \? \(\s*<button type="button" className=\{`composer-send stop\$\{typed \? ' side' : ''\}`\}[^>]*aria-label=\{t\('ai\.chat\.stop'\)\}>/);
  // 글을 쓰는 중에도 멈출 수 있게 ■ 는 일하는 동안 늘 있고, ↑ 는 빈 입력칸일 때만 빠짐(DP-65)
  const mac = fs.readFileSync(src('components/AiChat.jsx'), 'utf8');
  assert.match(mac, /\{working && \(\s*<Tip text=\{t\('ai\.chat\.stopTip'\)\}[^\n]*className="send stop"[^\n]*\n\s*\)\}\s*\{!stopNow && \(\s*<button className=\{`send/);
  assert.match(phone, /\{busy && !typed \? null : \(\s*<button type="button" className=\{`composer-send\$\{canSend/);
});

test('에이전트 탭과 채널 작업 공간 칸은 같은 대화를 같은 모양으로: 진행·답 글 규칙은 공통 부모(.ai-panel)에, 에이전트 탭 전용은 자리(열 너비·머리·입력칸)만(최종 검토 S6)', () => {
  const css = ['styles.css', 'shell.css', 'home.css'].map((f) => fs.readFileSync(src(f), 'utf8')).join('\n');
  const only = [...css.matchAll(/^([^{}\n]*\.solo-chat[^{]*)\{/gm)].map((m) => m[1].trim());
  const content = only.filter((sel) => /\.(part|ai-text|ai-reply|ai-approval|ai-log-inner \{|ctx-ring|ai-dock|ai-undo)/.test(sel) && !/is-start/.test(sel));
  assert.deepEqual(content, [], '대화 내용을 에이전트 탭에만 다르게 그리는 규칙이 없음');
  assert.match(css, /\.ai-panel \.ai-text code \{ font: var\(--fs-meta\) var\(--mono\); background: var\(--chip\);/, '인라인 코드 바탕은 두 곳 모두 칸 바탕보다 한 단계 진하게');
  assert.match(css, /\.ai-panel \.part-head \{ font-size: var\(--fs-ui\);/);
  assert.match(css, /\.solo-chat \{ --ai-column: 700px; \}/, '글 크기는 두 곳 모두 사용자의 대화 글 크기(⌘+ ⌘−)');
});

test('검토 창을 연 에이전트 탭 머리: 브랜치가 한 글자로 남지 않고(6글자 아래로 줄지 않음), 좁으면 [터미널로 보기]는 아이콘만·브랜치는 숨김(최종 검토 S8)', () => {
  const css = fs.readFileSync(src('home.css'), 'utf8');
  const home = fs.readFileSync(src('components/Home.jsx'), 'utf8');
  assert.match(css, /\.solo-heading \.solo-sub :is\(\.solo-folder, \.solo-branch\) \{ min-width: auto; \}/);
  assert.match(css, /@container solo-head \(max-width: 560px\) \{\n  \.solo-term-btn \.solo-term-text \{ display: none; \}[\s\S]*?\.solo-heading \.solo-sub \.solo-branch \{ display: none; \}/);
  assert.match(home, /aria-label=\{t\('workspace\.viewTerminal'\)\}[^>]*><Icon\.Terminal size=\{14\} \/><span className="solo-term-text">/, '글을 숨겨도 이름은 남음');
});

test('할 일 목록의 끝난 항목은 초록 칠 대신 흐린 체크(Mac·폰, 최종 검토 S16)', () => {
  assert.match(fs.readFileSync(src('styles.css'), 'utf8'), /\.part-todos li\.done \.todo-box \{ background: transparent; border-color: var\(--line-strong\); color: var\(--sub\); \}/);
  assert.match(fs.readFileSync(new URL('../../mobile/src/mobile.css', import.meta.url), 'utf8'), /\.ai-todo li\.done svg \{ color: var\(--sub\); \}/);
});

test('승인 카드: 여섯 줄까지는 접지 않고 명령 그대로, 더 길면 "N줄 모두 보기"(최종 검토 N3, 2026-12-22 확정 시안)', () => {
  const one = { ...req(1), detail: 'npm test -- cart', lines: 1 };
  const six = { ...req(3), detail: 'a\nb\nc\nd\ne\nf', lines: 6 };
  const many = { ...req(2), detail: 'a\nb\nc\nd\ne\nf\ng\nh', lines: 8 };
  const list = (r) => [{ id: r.id, req: r, part: part(r.id), orphan: false }];
  const short = draw('ko', React.createElement(m.ApprovalDock, { list: list(one), index: 0, onPick() {}, onToast() {} }));
  assert.match(short, /이 명령을 실행할까요\?/);
  assert.ok(short.includes('npm test -- cart'), '명령 그대로');
  assert.ok(!short.includes('class="pm-fold"'), '접기 줄 없음');
  assert.ok(!draw('ko', React.createElement(m.ApprovalDock, { list: list(six), index: 0, onPick() {}, onToast() {} })).includes('class="pm-fold"'));
  const long = draw('ko', React.createElement(m.ApprovalDock, { list: list(many), index: 0, onPick() {}, onToast() {} }));
  assert.match(long, /class="pm-fold" aria-expanded="false">8줄 모두 보기/);
  assert.match(long, /class="btn primary"[^>]*>끝까지 보기/, '가려진 줄이 있으면 승인 대신 [끝까지 보기]');
});

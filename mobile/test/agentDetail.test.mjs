// 보조 에이전트 상세 화면(설계 agent-activity P4, src/ui/AgentDetail.jsx): Mac 이 상세를 못 읽어도(ACP·옛 Mac) 아래 대화의 조각과 작업판 줄로 그리고,
// 대화 안 보조 에이전트 줄은 누르면 상세로 가는 줄(펼치는 줄이 아님)이 됩니다. 가짜 remote·서버 그리기로만 돌립니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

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

test('상세 화면: Mac 이 기록을 못 읽어도 대화 조각·작업판 줄로 이름·지시·한 일·바뀐 파일·[멈추기]를 그림(ko·en)', async () => {
  await withVite(async (load) => {
    const { default: AgentDetail } = await load('/src/ui/AgentDetail.jsx');
    const { rememberScope } = await load('/src/ui/agentOpen.js');
    const { I18nProvider } = await load('@app/lib/i18n.jsx');
    const { setLocale } = await load('@core/i18n/index.mjs');
    const draw = (locale, el) => { setLocale(locale); try { return renderToStaticMarkup(React.createElement(I18nProvider, { locale }, el)); } finally { setLocale('ko'); } };
    const scope = { kind: 'solo', key: 'claude:k' };
    rememberScope(scope, { entries: [{ id: 'e1', type: 'ai', parts: [agent, ...kids] }], parts: [], tasks: [{ id: 'a1', kind: 'agent', title: '폰 화면 점검', state: 'running', toolUseId: 'toolu_a', startedAt: Date.now() - 65e3, summary: '문구를 비교하는 중' }], send: async () => {}, ready: true, stopTask: async () => ({ stopped: true }) });
    const room = { remote: { mac: { sid: 'x' }, tasks: { log: () => new Promise(() => {}) } } };
    const html = draw('ko', React.createElement(AgentDetail, { room, scope, agentRef: { toolUseId: 'toolu_a', taskId: 'a1', partId: 'p1' }, toast() {}, onBack() {} }));
    assert.match(html, /폰 화면 점검/);
    assert.match(html, /돌고 있음/);
    assert.match(html, /문구를 비교하는 중/, '도는 동안 진행 요약');
    assert.match(html, /멈추기/);
    assert.match(html, /받은 지시[\s\S]*폰 화면 문구를 모두 점검해 줘/);
    assert.match(html, /한 일[\s\S]*Home\.jsx/);
    assert.match(html, /home\.css[\s\S]*\+3[\s\S]*−1/);
    assert.doesNotMatch(html, /결과/, '도는 중에는 결과 칸 없음');
    const en = draw('en', React.createElement(AgentDetail, { room, scope, agentRef: { toolUseId: 'toolu_a' }, toast() {}, onBack() {} }));
    assert.match(en, /Instructions[\s\S]*Work/);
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

test('상세 화면 정리(Mac 과 같은 차례·문구): 상태 알약 O 고리, 접힌 지시, 칸 제목 없이 묶음 한 줄·요약 구분 줄·받은 말, 머리의 [멈추기] 아이콘(ko·en)', async () => {
  await withVite(async (load) => {
    const { default: AgentDetail } = await load('/src/ui/AgentDetail.jsx');
    const { rememberScope } = await load('/src/ui/agentOpen.js');
    const { I18nProvider } = await load('@app/lib/i18n.jsx');
    const { setLocale } = await load('@core/i18n/index.mjs');
    const draw = (locale, el) => { setLocale(locale); try { return renderToStaticMarkup(React.createElement(I18nProvider, { locale }, el)); } finally { setLocale('ko'); } };
    const kid = (p) => ({ ...p, sub: true, parent: 'p1' });
    const steps = [
      kid({ id: 'k1', kind: 'thinking', text: '어디부터', done: true }),
      kid({ id: 'k2', kind: 'tool', tool: 'Bash', group: 'command', label: '명령', target: 'npm test', status: 'done' }),
      kid({ id: 'k3', kind: 'tool', tool: 'Bash', group: 'command', label: '명령', target: 'npm run lint', status: 'error' }),
      kid({ id: 'k4', kind: 'text', text: '먼저 문구를 볼게요' }),
      kid({ id: 'k5', kind: 'notice', compact: true, text: '기록을 요약하고 이어 감', body: 'This session is being continued from a previous conversation' }),
      kid({ id: 'k6', kind: 'notice', message: true, text: '받은 말: 이것도 봐 줘', body: '이것도 봐 줘' }),
    ];
    const scope = { kind: 'solo', key: 'claude:tidy' };
    rememberScope(scope, { entries: [{ id: 'e1', type: 'ai', parts: [{ ...agent, input: '폰 화면 문구를 모두 점검해 줘\n둘째 줄' }, ...steps] }], parts: [], tasks: [{ id: 'a1', kind: 'agent', title: '폰 화면 점검', state: 'running', toolUseId: 'toolu_a', startedAt: Date.now() - 65e3, summary: '문구를 비교하는 중' }], send: async () => {}, ready: true, stopTask: async () => ({ stopped: true }) });
    const room = { remote: { mac: { sid: 'x' }, tasks: { log: () => new Promise(() => {}) } } };
    const el = React.createElement(AgentDetail, { room, scope, agentRef: { toolUseId: 'toolu_a', taskId: 'a1', partId: 'p1' }, toast() {}, onBack() {} });
    const html = draw('ko', el);
    assert.match(html, /<header[^]*?aria-label="멈추기"[^]*?<\/header>/, '[멈추기]는 머리 줄의 아이콘 단추');
    assert.match(html, /agent-detail-pill"><i class="spin sm work"[^]*?돌고 있음 · 1분/);
    assert.match(html, /agent-detail-note"><i class="spin md work"[^]*?문구를 비교하는 중/);
    assert.match(html, /aria-expanded="false"[^]*?받은 지시<\/span><span class="agent-detail-quote-first">폰 화면 문구를 모두 점검해 줘<\/span>/);
    assert.doesNotMatch(html, /둘째 줄/);
    assert.match(html, /<h3 class="sr-only">한 일<\/h3>/);
    assert.match(html, /명령 2개 실행함 · 생각 1번<\/span>[^]*?1개 실패/);
    assert.doesNotMatch(html, /npm run lint/, '글 앞의 묶음은 접힘');
    assert.match(html, /먼저 문구를 볼게요/);
    assert.match(html, /class="agent-detail-rule" aria-expanded="false"><span>기록을 요약하고 이어 감<\/span>/);
    assert.doesNotMatch(html, /This session is being continued/);
    assert.match(html, /agent-detail-quote said[^]*?받은 말<\/span><span class="agent-detail-quote-first">이것도 봐 줘/);
    const en = draw('en', el);
    assert.match(en, /Ran 2 commands · Thought once/);
    assert.match(en, /Summarized the history and kept going/);
  });
});

test('단계 묶음 머리의 대상(지금 도는 명령)은 펼쳐도 한 줄 말줄임(좁은 폭에서 단어 중간이 꺾이지 않게)', () => {
  const css = readFileSync(new URL('../src/mobile.css', import.meta.url), 'utf8');
  assert.match(css, /\.ai-step\.agent-steps\.open > \.ai-step-head > \.ai-step-target \{ white-space: nowrap; overflow-wrap: normal; \}/);
  // 일반 단계는 그대로 펼치면 전체가 보여요
  assert.match(css, /\.ai-step\.open \.ai-step-target \{ white-space: normal; overflow-wrap: anywhere; \}/);
});

// 눌러 보는 시험용 가짜 화면(app/test/agentPaneTidy.test.mjs 와 같은 방식)
class El {
  constructor(tag, doc) { this.tagName = String(tag).toUpperCase(); this.nodeName = this.tagName; this.nodeType = 1; this.namespaceURI = 'http://www.w3.org/1999/xhtml'; this.ownerDocument = doc; this.childNodes = []; this.parentNode = null; this.attrs = {}; this.dataset = {}; this.style = { setProperty() {}, removeProperty() {} }; }
  get firstChild() { return this.childNodes[0] || null; }
  get lastChild() { return this.childNodes.at(-1) || null; }
  appendChild(c) { c.parentNode?.removeChild(c); this.childNodes.push(c); c.parentNode = this; return c; }
  insertBefore(c, ref) { c.parentNode?.removeChild(c); const i = this.childNodes.indexOf(ref); this.childNodes.splice(i < 0 ? this.childNodes.length : i, 0, c); c.parentNode = this; return c; }
  removeChild(c) { this.childNodes = this.childNodes.filter((x) => x !== c); c.parentNode = null; return c; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  removeAttribute(k) { delete this.attrs[k]; }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  hasAttribute(k) { return k in this.attrs; }
  closest() { return null; }
  getBoundingClientRect() { return { top: 0, left: 0, width: 0, height: 0, bottom: 0, right: 0 }; }
  addEventListener() {}
  removeEventListener() {}
  set textContent(v) { this.childNodes = []; if (v !== '' && v != null) this.appendChild(this.ownerDocument.createTextNode(String(v))); }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
}
const findAll = (node, ok, out = []) => { if (ok(node)) out.push(node); for (const c of node.childNodes || []) findAll(c, ok, out); return out; };

test('[멈추기]: 누르는 동안 O 고리로 바뀌고 다시 눌리지 않으며, 응답이 오거나 실패하면 풀림 · 종류 꼬리표에 전체 이름', async (t) => {
  const doc = { nodeType: 9, visibilityState: 'visible', hidden: false, activeElement: null, body: null, addEventListener() {}, removeEventListener() {} };
  doc.createElement = (tag) => new El(tag, doc);
  doc.createElementNS = (ns, tag) => Object.assign(new El(tag, doc), { namespaceURI: ns });
  doc.createTextNode = (text) => ({ nodeType: 3, nodeName: '#text', nodeValue: text, parentNode: null, get textContent() { return this.nodeValue; } });
  doc.documentElement = new El('html', doc);
  doc.body = new El('body', doc);
  const view = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), navigator: {} };
  doc.defaultView = view;
  const keys = ['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'];
  const before = Object.fromEntries(keys.map((k) => [k, globalThis[k]]));
  Object.assign(globalThis, { window: view, document: doc, IS_REACT_ACT_ENVIRONMENT: true });
  t.after(() => { for (const k of keys) { if (before[k] === undefined) delete globalThis[k]; else globalThis[k] = before[k]; } });
  await withVite(async (load) => {
    const { default: AgentDetail } = await load('/src/ui/AgentDetail.jsx');
    const { rememberScope } = await load('/src/ui/agentOpen.js');
    const { I18nProvider } = await load('@app/lib/i18n.jsx');
    const { createRoot } = await import('react-dom/client');
    const scope = { kind: 'solo', key: 'claude:stop' };
    const calls = [];
    let release;
    let mode = 'ok';
    const stopTask = () => { calls.push(1); return new Promise((res, rej) => { release = () => (mode === 'ok' ? res({ stopped: true }) : rej(new Error('nope'))); }); };
    rememberScope(scope, { entries: [], parts: [], tasks: [{ id: 'a1', kind: 'agent', title: '점검', state: 'running', startedAt: Date.now() - 5e3 }], send: async () => {}, ready: true, stopTask });
    const log = { id: 'a1', title: '점검', agentType: 'oh-my-claudecode:executor', state: 'running', source: 'claude', items: [], rev: '1' };
    const room = { remote: { mac: { sid: 'x' }, tasks: { log: async () => ({ log }) } } };
    const toasts = [];
    const container = new El('div', doc);
    const root = createRoot(container);
    await act(async () => root.render(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(AgentDetail, { room, scope, agentRef: { taskId: 'a1' }, toast: (m) => toasts.push(m), onBack() {} }))));
    try {
    const tag = findAll(container, (x) => x.attrs?.class === 'agent-detail-tag')[0];
    assert.equal(tag.textContent, 'executor');
    assert.equal(tag.attrs.title, 'oh-my-claudecode:executor');
    assert.equal(tag.attrs['aria-label'], 'oh-my-claudecode:executor');
    const stopBtn = () => findAll(container, (x) => x.tagName === 'BUTTON' && ['멈추기', '멈추는 중'].includes(x.attrs['aria-label']))[0];
    const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps'))];
    assert.equal(stopBtn().attrs['aria-busy'], undefined);
    // 연달아 두 번 눌러도 한 번만 가요
    await act(async () => { props(stopBtn()).onClick({}); props(stopBtn()).onClick({}); });
    assert.equal(calls.length, 1, '처리 중에는 다시 누를 수 없음');
    const busy = stopBtn();
    assert.equal(busy.attrs['aria-busy'], 'true');
    assert.equal(busy.attrs.disabled, '');
    assert.equal(busy.attrs['aria-label'], '멈추는 중');
    assert.equal(findAll(busy, (x) => String(x.attrs?.class || '').includes('work')).length, 1, 'O 고리');
    assert.equal(findAll(busy, (x) => x.tagName === 'SVG').length, 0, '아이콘 대신');
    await act(async () => release());
    assert.equal(stopBtn().attrs['aria-busy'], undefined, '응답이 오면 풀림');
    assert.equal(findAll(stopBtn(), (x) => x.tagName === 'SVG').length, 1);
    // 실패해도 풀리고 알려요
    mode = 'fail';
    await act(async () => { props(stopBtn()).onClick({}); });
    assert.equal(stopBtn().attrs['aria-busy'], 'true');
    await act(async () => release());
    assert.equal(stopBtn().attrs['aria-busy'], undefined, '실패하면 풀림');
    assert.equal(calls.length, 2);
    assert.equal(toasts.length, 1);
    } finally { await act(async () => root.unmount()); }
  });
});

test('기다림·한도 상태의 알약: 시계 아이콘에 warn 색, O 고리 없음', async () => {
  await withVite(async (load) => {
    const { default: AgentDetail } = await load('/src/ui/AgentDetail.jsx');
    const { rememberScope } = await load('/src/ui/agentOpen.js');
    const { I18nProvider } = await load('@app/lib/i18n.jsx');
    for (const state of ['waiting', 'limit']) {
      const scope = { kind: 'solo', key: `claude:pill-${state}` };
      rememberScope(scope, { entries: [], parts: [], tasks: [{ id: 'a1', kind: 'agent', title: '점검', state, startedAt: Date.now() - 65e3 }], send: async () => {}, ready: true });
      const room = { remote: { mac: { sid: 'x' }, tasks: { log: () => new Promise(() => {}) } } };
      const html = renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(AgentDetail, { room, scope, agentRef: { taskId: 'a1' }, toast() {}, onBack() {} })));
      const pill = html.match(/<span class="agent-detail-pill([^"]*)">(.*?)<\/span><\/span>/);
      assert.ok(pill, state);
      assert.equal(pill[1].trim(), 'warn', state);
      assert.match(pill[2], /^<svg/, `${state}: 시계 아이콘`);
      assert.doesNotMatch(pill[2], /spin/, `${state}: O 고리 없음`);
    }
  });
});

// 보조 에이전트 칸(확정 시안 2, design/agent-progress 셋째 판): 머리는 한 줄(제목 · 시간 · [멈추기] · [닫기]), 받은 지시 카드(세 줄까지 · [더 보기] · [작업에서 보기]),
// 한 일은 대화처럼(글과 회색 한 줄·요약 구분 줄·받은 말), 도는 중이면 맨 아래에 O 고리와 하는 일, 끝났으면 결과와 바뀐 파일.
// 대화 조각으로 채우는 길은 서버 그리기(정적), 기록(api.agentLog)으로 채우는 길은 작은 가짜 DOM 에 실제 React 로 그려요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const workDir = mkdtempSync(join(fileURLToPath(new URL('.', import.meta.url)), '.tmp-agent-tidy-'));
after(() => rmSync(workDir, { recursive: true, force: true }));
const src = (p) => JSON.stringify(fileURLToPath(new URL(p, import.meta.url)));

let mods = null;
async function load() {
  if (mods) return mods;
  const outfile = join(workDir, 'pane.mjs');
  await build({
    stdin: { contents: `export { default as AgentPane } from ${src('../src/components/AgentPane.jsx')}; export { I18nProvider } from ${src('../src/lib/i18n.jsx')}; export { setLocale } from ${src('../core/i18n/index.mjs')};`, resolveDir: workDir, loader: 'jsx' },
    outfile, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], logLevel: 'silent', loader: { '.md': 'text', '.svg': 'text', '.png': 'dataurl', '.css': 'empty' },
  });
  mods = await import(pathToFileURL(outfile).href);
  return mods;
}

const agent = { id: 'p1', kind: 'tool', tool: 'Agent', group: 'agent', label: '보조 에이전트', target: '폰 화면 점검', input: '폰 화면 문구를 모두 점검해 줘\n둘째 줄은 접힌 채 안 보임', status: 'running', task: { id: 'a1', state: 'running' }, startedAt: Date.now() - 65e3 };
const kid = (p) => ({ ...p, sub: true, parent: 'p1' });
const kids = [
  kid({ id: 'k1', kind: 'thinking', text: '어디부터', done: true }),
  kid({ id: 'k2', kind: 'tool', tool: 'Bash', group: 'command', label: '명령', target: 'npm test', status: 'done' }),
  kid({ id: 'k3', kind: 'tool', tool: 'Bash', group: 'command', label: '명령', target: 'npm run lint', status: 'error' }),
  kid({ id: 'k4', kind: 'text', text: '먼저 문구를 볼게요' }),
  kid({ id: 'k5', kind: 'notice', compact: true, text: '기록을 요약하고 이어 감', body: 'This session is being continued from a previous conversation' }),
  kid({ id: 'k6', kind: 'notice', message: true, text: '받은 말: 이것도 봐 줘', body: '이것도 봐 줘' }),
  kid({ id: 'k7', kind: 'thinking', text: '다음', done: true }),
  kid({ id: 'k8', kind: 'tool', tool: 'Read', group: 'read', label: '읽기', target: 'Home.jsx', status: 'running' }),
];

test('정적: 머리는 제목·시간·멈추기·닫기 한 줄, 받은 지시 카드, 대화처럼 회색 한 줄로 접은 일, 맨 아래에 하는 일(ko·en)', async () => {
  const { AgentPane, I18nProvider, setLocale } = await load();
  const { default: React } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const board = new Map([['a1', { id: 'a1', kind: 'agent', title: '폰 화면 점검', state: 'running', toolUseId: 'p1', startedAt: Date.now() - 65e3, summary: '문구를 비교하는 중' }]]);
  const props = { api: { stopTask: async () => {} }, scopeKey: 'solo:claude:x', request: { taskId: 'a1', toolUseId: 'p1', partId: 'p1', n: 1 }, entries: [{ id: 'e1', type: 'ai', parts: [agent, ...kids] }], board, onClose() {} };
  const draw = (locale) => { setLocale(locale); try { return renderToStaticMarkup(React.createElement(I18nProvider, { locale }, React.createElement(AgentPane, props))); } finally { setLocale('ko'); } };
  const html = draw('ko');
  const head = html.slice(0, html.indexOf('sinfo-scroll'));
  assert.match(head, /<h2 title="폰 화면 점검">폰 화면 점검<\/h2>/);
  assert.match(head, /pane-time">1분 5초<\/span>[\s\S]*aria-label="멈추기"[\s\S]*aria-label="닫기"/, '일하는 중에는 시간만');
  assert.doesNotMatch(head, /spin|대화에서 보기/, '도는 표시는 맨 아래 한 줄에만');
  assert.match(html, /agent-ask"[^]*?<b>받은 지시<\/b><\/header><p class="clip">폰 화면 문구를 모두 점검해 줘\n둘째 줄은 접힌 채 안 보임<\/p>/, '지시는 세 줄까지 그대로');
  assert.match(html, /<footer><button type="button">대화에서 보기<\/button><\/footer>/, '짧은 지시에는 [더 보기]가 없음');
  assert.match(html, /<h3 class="sr-only">한 일<\/h3>/, '칸 제목은 화면 읽기에만');
  assert.match(html, /turn-fold-line" aria-expanded="false"><span class="turn-fold-label" title="명령 2개 실행, 1개 실패">명령 2개 실행, 1개 실패<\/span>/, '글 앞의 일은 회색 한 줄');
  assert.doesNotMatch(html, /npm run lint/, '접힌 묶음 안은 그리지 않음');
  assert.match(html, /먼저 문구를 볼게요/);
  assert.match(html, /class="agent-rule" aria-expanded="false"><span>기록을 요약하고 이어 감<\/span>/, '요약은 구분 줄');
  assert.doesNotMatch(html, /This session is being continued/, '요약 원문은 눌러야 보임');
  assert.match(html, /agent-quote said[^]*?받은 말<\/span><span class="agent-quote-first">이것도 봐 줘/);
  assert.match(html, /<p class="agent-doing"><i class="spin sm work"[^]*?<span title="문구를 비교하는 중">문구를 비교하는 중<\/span><\/p><\/section>/, '흐름의 맨 끝에 O 고리와 하는 일');
  assert.doesNotMatch(html, /Home\.jsx/, '도는 일은 접은 줄의 셈에 넣지 않음');
  assert.doesNotMatch(html, /agent-say/, '받을 길이 없으면 메시지 칸을 두지 않음');
  assert.doesNotMatch(html, /결과/, '도는 중에는 결과 칸 없음');
  const en = draw('en');
  assert.match(en, />Show in chat<\/button>/);
  assert.match(en, /<b>Instructions<\/b>/);
  assert.match(en, /Ran 2 commands, 1 failed/);
  assert.match(en, /Summarized the history and kept going/);
});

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
  addEventListener() {}
  removeEventListener() {}
  set textContent(v) { this.childNodes = []; if (v !== '' && v != null) this.appendChild(this.ownerDocument.createTextNode(String(v))); }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
}
const findAll = (node, ok, out = []) => { if (ok(node)) out.push(node); for (const c of node.childNodes || []) findAll(c, ok, out); return out; };
const cls = (x) => String(x.attrs?.class || '').split(' ');

test('기록으로: 끝난 에이전트는 상태와 시간·종류(접두어 뺌)·모델, 앞부분 생략 개수 구분 줄, 요약 줄을 누르면 원문, 결과 카드', async (t) => {
  const doc = { nodeType: 9, visibilityState: 'visible', activeElement: null, body: null, addEventListener() {}, removeEventListener() {} };
  doc.createElement = (tag) => new El(tag, doc);
  doc.createElementNS = (ns, tag) => Object.assign(new El(tag, doc), { namespaceURI: ns });
  doc.createTextNode = (text) => ({ nodeType: 3, nodeName: '#text', nodeValue: text, parentNode: null, get textContent() { return this.nodeValue; } });
  doc.documentElement = new El('html', doc);
  doc.body = new El('body', doc);
  const view = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), room: {} };
  doc.defaultView = view;
  const before = { ResizeObserver: globalThis.ResizeObserver, window: globalThis.window, document: globalThis.document, raf: globalThis.requestAnimationFrame, act: globalThis.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: view, document: doc, requestAnimationFrame: () => 0, ResizeObserver: class { observe() {} disconnect() {} }, IS_REACT_ACT_ENVIRONMENT: true });
  t.after(() => { for (const [k, v] of Object.entries({ ResizeObserver: before.ResizeObserver, window: before.window, document: before.document, requestAnimationFrame: before.raf, IS_REACT_ACT_ENVIRONMENT: before.act })) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; } });
  const { AgentPane } = await load();
  const { default: React, act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const container = new El('div', doc);
  const root = createRoot(container);
  const log = {
    id: 'A', title: '화면 문구 정리', agentType: 'oh-my-claudecode:executor', model: 'claude-sonnet-4-5', state: 'done', startedAt: 1000, endedAt: 1000 + 125e3, source: 'claude', rev: 'r1',
    prompt: '문구를 정리해 줘', more: true, dropped: 7, result: '세 곳을 고쳤어요.',
    items: [{ id: 'c1', kind: 'tool', tool: 'Bash', group: 'command', label: '명령', target: 'npm test', status: 'done' }, { id: 'n1', kind: 'notice', compact: true, text: '기록을 요약하고 이어 감', body: '요약 원문입니다' }, { id: 's1', kind: 'text', text: '다 봤어요' }],
  };
  const api = { agentLog: async () => log };
  await act(async () => root.render(React.createElement(AgentPane, { api, scopeKey: 'solo:claude:x', request: { taskId: 'A', n: 1 }, entries: [], onClose() {} })));
  const text = (x) => x.textContent;
  assert.equal(text(findAll(container, (x) => cls(x).includes('pane-time'))[0]), '끝남 · 2분 5초');
  const meta = findAll(findAll(container, (x) => cls(x).includes('agent-ask'))[0], (x) => x.tagName === 'SPAN')[0];
  assert.equal(text(meta), 'executor · Sonnet 4.5');
  assert.equal(meta.attrs.title, 'oh-my-claudecode:executor', '전체 이름은 title');
  const rules = findAll(container, (x) => cls(x).includes('agent-rule'));
  assert.deepEqual(rules.map(text), ['앞의 7개는 빼고 보여요', '기록을 요약하고 이어 감']);
  assert.equal(rules[1].tagName, 'BUTTON');
  assert.equal(rules[1].attrs['aria-expanded'], 'false');
  assert.doesNotMatch(text(container), /요약 원문입니다/);
  // 가짜 DOM 은 사건을 보내지 않아 React 가 붙인 처리 함수를 직접 불러요
  const key = Object.keys(rules[1]).find((k) => k.startsWith('__reactProps'));
  await act(async () => rules[1][key].onClick());
  assert.match(text(container), /요약 원문입니다/);
  assert.equal(findAll(container, (x) => cls(x).includes('agent-rule'))[1].attrs['aria-expanded'], 'true');
  assert.match(text(container), /결과세 곳을 고쳤어요\./);
  assert.equal(findAll(container, (x) => x.tagName === 'H3' && !cls(x).includes('sr-only')).map(text).join(), '결과', '보이는 칸 제목은 결과뿐');
  await act(async () => root.unmount());
});

test('기다림·한도 상태: 시간 앞에 상태를 주의 색으로, O 고리는 없음', async () => {
  const { AgentPane, I18nProvider } = await load();
  const { default: React } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  for (const state of ['waiting', 'limit']) {
    const board = new Map([['a1', { id: 'a1', kind: 'agent', title: '폰 화면 점검', state, toolUseId: 'p1', startedAt: Date.now() - 65e3 }]]);
    const props = { api: { stopTask: async () => {} }, scopeKey: 'solo:claude:x', request: { taskId: 'a1', toolUseId: 'p1', partId: 'p1', n: 1 }, entries: [{ id: 'e1', type: 'ai', parts: [{ ...agent, status: 'done', task: { id: 'a1', state } }, ...kids] }], board, onClose() {} };
    const html = renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(AgentPane, props)));
    assert.match(html, new RegExp(`pane-time warn">${state === 'waiting' ? '승인 기다리는 중 · 1분 5초' : '한도로 멈춤'}`), state);
    assert.doesNotMatch(html, /spin sm work/, `${state}: O 고리 없음`);
  }
});

test('보조 에이전트에게 말 걸기 칸은 없음(어느 플랫폼도 받지 않음), ACP 처럼 멈추는 길만 준 조각도 [멈추기]', async () => {
  const { AgentPane, I18nProvider } = await load();
  const { default: React } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { readFileSync } = await import('node:fs');
  const props = { api: { stopTask: async () => {} }, scopeKey: 'solo:acp:x', request: { partId: 'p1', n: 1 }, board: null, onClose() {} };
  const draw = (task) => renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(AgentPane, { ...props, entries: [{ id: 'e1', type: 'ai', parts: [{ ...agent, task }, ...kids] }] })));
  assert.match(draw({ id: 'a1', state: 'running', stop: true }), /aria-label="멈추기"/);
  assert.doesNotMatch(draw({ id: 'a1', state: 'running' }), /aria-label="멈추기"/, '멈추는 길이 없으면 단추도 없음');
  const code = readFileSync(new URL('../src/components/AgentPane.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(code, /AgentSay|agentSay|agent-say/, '받는 플랫폼이 없는 메시지 칸은 Mac·폰 모두에서 뺐어요');
});

test('작업판을 주지 않는 플랫폼(ACP·읽기 전의 Codex): 홈이 실제로 넘기는 판으로도 도는 보조 에이전트는 "돌고 있음"과 [멈추기]', async () => {
  const [{ liveFeed }, { updateTranslator }, { boardOf }, { agentView }, { progressCard }] = await Promise.all(['../electron/ai/feed.mjs', '../electron/ai/acp.mjs', '../src/lib/aiTasks.js', '../src/lib/agentDetail.js', '../src/lib/turnProgress.js'].map((p) => import(p)));
  const { default: React } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  // 홈이 넘기는 값: 소스의 그 식을 그대로 셈
  const expr = /const agentBoard = useMemo\(\(\) => \((.+?)\), \[agentReq/.exec(read('../src/components/Home.jsx'))[1];
  const homeBoard = (panelLive) => new Function('agentReq', 'panelLive', 'boardOf', `return ${expr}`)({ n: 1 }, panelLive, boardOf);
  assert.match(read('../src/components/AiChat.jsx'), /const boardById = useMemo\(\(\) => boardOf\(live\)/, '대화 화면도 같은 함수');
  const feed = liveFeed(null);
  updateTranslator(feed)({ sessionUpdate: 'subagent_update', sessionId: 'kid', title: '시험 조사', capabilities: { cancel: {} }, state: { state: 'running' } });
  const parts = feed.parts();
  const running = { streamId: 's1', parts, extra: {} };
  assert.equal(homeBoard(running), null, '도는데 판이 없으면 모름');
  assert.deepEqual([...homeBoard({ streamId: null, parts: [], extra: {} })], [], '쉬는 중이면 빈 판(다시 켠 뒤 영원히 돌지 않게)');
  assert.deepEqual([...homeBoard({ streamId: 's1', extra: { tasks: [{ id: 'a', kind: 'agent', state: 'running' }] } }).keys()], ['a']);
  const ref = progressCard(parts).rows[0].ref;
  assert.equal(agentView({ hit: { part: parts[0], parts }, ref, board: homeBoard(running) }).state, 'running');
  const { AgentPane, I18nProvider, setLocale } = await load();
  setLocale('ko');
  const draw = (live) => renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(AgentPane, { api: { stopTask: async () => {} }, request: { n: 1, ...ref }, entries: [], liveParts: parts, board: homeBoard(live), onClose() {} })));
  assert.match(draw(running), /aria-label="멈추기"/);
  assert.doesNotMatch(draw({ streamId: null, extra: {} }), /aria-label="멈추기"/);
});

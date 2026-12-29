// 보조 에이전트 상세 창(AgentPane, 설계 agent-activity P4): A 를 연 직후 B 로 바꾸면 A 의 늦은 답이 B 화면을 덮어쓰지 않는지(요청 번호로 버림).
// 부르는 쪽(Home·AiChat)은 key={request.n} 도 주지만, 여기서는 key 없이 같은 부품을 다시 써도 막히는지 봅니다. 실제 React 로 그려요(작은 가짜 DOM).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const workDir = mkdtempSync(join(fileURLToPath(new URL('.', import.meta.url)), '.tmp-agent-pane-'));
after(() => rmSync(workDir, { recursive: true, force: true }));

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
const find = (node, ok) => { if (ok(node)) return node; for (const c of node.childNodes || []) { const hit = find(c, ok); if (hit) return hit; } return null; };

test('A 를 연 직후 B 로 바꾸면 늦게 온 A 의 답은 버리고 B 를 보여요', async (t) => {
  const doc = { nodeType: 9, visibilityState: 'visible', activeElement: null, body: null, addEventListener() {}, removeEventListener() {} };
  doc.createElement = (tag) => new El(tag, doc);
  doc.createElementNS = (ns, tag) => Object.assign(new El(tag, doc), { namespaceURI: ns });
  doc.createTextNode = (text) => ({ nodeType: 3, nodeName: '#text', nodeValue: text, parentNode: null, get textContent() { return this.nodeValue; } });
  doc.documentElement = new El('html', doc);
  doc.body = new El('body', doc);
  const view = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), room: {} };
  doc.defaultView = view;
  const before = { window: globalThis.window, document: globalThis.document, raf: globalThis.requestAnimationFrame, act: globalThis.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: view, document: doc, requestAnimationFrame: () => 0, IS_REACT_ACT_ENVIRONMENT: true });
  t.after(() => { for (const [k, v] of Object.entries({ window: before.window, document: before.document, requestAnimationFrame: before.raf, IS_REACT_ACT_ENVIRONMENT: before.act })) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; } });
  const outfile = join(workDir, 'AgentPane.mjs');
  await build({ entryPoints: [fileURLToPath(new URL('../src/components/AgentPane.jsx', import.meta.url))], outfile, bundle: true, format: 'esm', platform: 'node',
    external: ['react', 'react-dom'], logLevel: 'silent', loader: { '.md': 'text', '.svg': 'text', '.png': 'dataurl', '.css': 'empty' } });
  const { default: AgentPane } = await import(pathToFileURL(outfile).href);
  const { default: React, act } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const container = new El('div', doc);
  const root = createRoot(container);

  const waiting = new Map(); // 작업 번호 → 답 보내기
  const api = { agentLog: (ref) => new Promise((resolve) => waiting.set(ref.taskId, resolve)) };
  const draw = (taskId, n) => React.createElement(AgentPane, { api, scopeKey: 'solo:claude:x', request: { taskId, n }, entries: [], onClose() {} });
  const title = () => find(container, (x) => x.tagName === 'H2')?.textContent;
  await act(async () => root.render(draw('A', 1)));
  await act(async () => root.render(draw('B', 2)));
  assert.deepEqual([...waiting.keys()], ['A', 'B']);
  await act(async () => waiting.get('B')({ id: 'B', title: 'B 작업', state: 'done', rev: 'b1', source: 'claude' }));
  assert.equal(title(), 'B 작업');
  await act(async () => waiting.get('A')({ id: 'A', title: 'A 작업', state: 'done', rev: 'a1', source: 'claude' }));
  assert.equal(title(), 'B 작업', '늦게 온 A 의 답은 버림');
  await act(async () => root.unmount());
});

// 폰의 [질문에 답하기] 시트를 실제로 눌러 봐요(S2A-18): 채워 넣는 글은 초안만, 결정으로 남기려면 동의·조건부 동의·반대 가운데 하나를 골라야 보내져요(Mac ShareBox 와 같음).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React, { act } from 'react';
import { mountMini } from '../../app/test/support/miniDom.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = fs.mkdtempSync(path.join(here, '.tmp-wdsheet-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const at = (p) => JSON.stringify(path.join(here, '..', p));
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, `export { WorkspaceDecisionAction } from ${at('src/ui/WorkspaceDecisionAction.jsx')};`);
const out = path.join(dir, 'bundle.mjs');
await build({
  entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', define: { 'import.meta.env.DEV': 'false' },
  alias: { '@app': path.join(here, '../../app/src'), '@core': path.join(here, '../../app/core') }, nodePaths: [path.join(here, '../node_modules')], loader: { '.md': 'text', '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
const listen = { addEventListener() {}, removeEventListener() {} };
const storage = { getItem: () => null, setItem() {}, removeItem() {} };
const reduced = () => ({ matches: true, ...listen });
globalThis.window ??= { room: {}, ...listen, matchMedia: reduced, localStorage: storage };
globalThis.document ??= { ...listen, documentElement: { toggleAttribute() {}, hasAttribute: () => true, dataset: {} } };
globalThis.requestAnimationFrame ??= (fn) => setTimeout(fn, 0);
globalThis.cancelAnimationFrame ??= clearTimeout;
globalThis.getComputedStyle ??= () => ({ getPropertyValue: () => '', overflowY: '' });
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
const { WorkspaceDecisionAction } = await import(pathToFileURL(out).href);
const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps'))];
const event = (el, more = {}) => ({ preventDefault() {}, stopPropagation() {}, currentTarget: el, target: el, nativeEvent: {}, ...more });
const pause = (ms = 5) => act(async () => { await new Promise((ok) => setTimeout(ok, ms)); });

async function sheet(tt, { text, features = { decisionReplyOutcome: true }, meta = { needsDecision: true, decisionKind: 'review' } }) {
  const m = await mountMini(tt, act);
  const make = m.doc.createElement;
  m.doc.createElement = (tag) => Object.assign(make(tag), { style: { setProperty() {} }, closest: () => null, matches: () => false, scrollTo() {}, scrollIntoView() {}, setPointerCapture() {}, offsetHeight: 0, scrollTop: 0, scrollHeight: 0, clientHeight: 0, getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }) });
  Object.assign(m.doc.body, { closest: () => null, focus() {} });
  Object.assign(m.view, { matchMedia: reduced, localStorage: storage });
  const sent = [];
  const question = { id: 13, roomId: 7, kind: 'question', targetUserId: 2, bodyRev: 2, body: '그대로 더할까요?', authorName: '이도윤', meta };
  const room = { epoch: 1, serverUrl: 'http://test.local', api: async (method, url, body) => {
    if (method === 'GET') return { message: question };
    sent.push([url, body]);
    return { messages: [{ id: 40, kind: 'chat' }] };
  } };
  await m.render(React.createElement(WorkspaceDecisionAction, { room, roomId: 7, me: { id: 2, features }, entry: { id: 'e1', type: 'ai', text, decisionReview: { questionId: 13, questionRev: 2 } }, toast() {}, onView() {} }));
  const all = (sel) => [...m.doc.body.querySelectorAll(sel)];
  const find = (label) => all('button').filter((b) => b.textContent === label).at(-1);
  const press = async (label) => { const b = find(label); assert.ok(b, `단추: ${label} · ${m.doc.body.textContent}`); await act(async () => { await props(b).onClick(event(b)); }); await pause(); };
  await press('질문에 답하기');
  await pause(20);
  return { all, find, press, sent, draft: () => props(all('textarea')[0]).value, off: (label) => !!props(find(label)).disabled };
}
const ANSWER = '**현재 코드 동작**: 분석\n\n이대로 보낼까요?\n\n## 답변 초안\n네, 그대로 더해요.';

test('초안만 채워지고, 판정을 골라야 보내지며, 고른 판정이 함께 가요', async (tt) => {
  const w = await sheet(tt, { text: ANSWER });
  assert.equal(w.draft(), '네, 그대로 더해요.');
  assert.ok(['동의', '조건부 동의', '반대'].every((x) => w.find(x)));
  assert.equal(w.off('채널에 보내기'), true, '고르기 전에는 보내지지 않음');
  await w.press('반대');
  assert.equal(props(w.find('반대'))['aria-pressed'], true);
  assert.equal(w.off('채널에 보내기'), false);
  await w.press('채널에 보내기');
  assert.equal(w.sent[0][0], '/api/rooms/7/questions/13/decision-reply');
  assert.deepEqual([w.sent[0][1].outcome, w.sent[0][1].body], ['reject', '네, 그대로 더해요.']);
});

test('기술 검토 질문이면 가능·조건부 가능·불가, 초안을 따로 쓰지 않았으면 비워 두고 [에이전트 답 가져오기]', async (tt) => {
  const w = await sheet(tt, { text: '분석만 있어요.', meta: { needsDecision: true, decisionKind: 'tech' } });
  assert.ok(['가능', '조건부 가능', '불가'].every((x) => w.find(x)));
  assert.equal(w.draft(), '');
  await w.press('에이전트 답 가져오기');
  assert.equal(w.draft(), '분석만 있어요.');
});

test('고른 판정을 모르는 옛 서버에는 답만 보내요(판정은 채널의 카드에서)', async (tt) => {
  const w = await sheet(tt, { text: ANSWER, features: { decisionReply: true } });
  assert.equal(w.find('동의'), undefined);
  await w.press('채널에 보내기');
  assert.equal(w.sent[0][0], '/api/rooms/7/messages');
});

// 폰 '다시 하기' 단추(src/ui/parts.jsx RetryButton·FailRetry, Mac app/src/ui.jsx 와 같은 모양, 2026-12-21 소유자: ↻ + 글자 한 단추).
// 아이콘과 글자가 한 <button> 안, 단추 전체가 누르는 칸(44pt), 처리 중 ↻ 가 돌고 응답 전 두 번 눌러도 한 번. 앱 전체 막는 시험은 app/test/retryIcons.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const here = fileURLToPath(new URL('..', import.meta.url));
const h = React.createElement;
const css = (p) => fs.readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

async function withParts(fn) {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    return await fn(await server.ssrLoadModule('/src/ui/parts.jsx'));
  } finally {
    await server.close();
  }
}

// 화면 없이 훅만 돌려 보는 자리(pull-fail.test.mjs 와 같은 방식)
async function mountProbe(t, render) {
  const { createRoot } = await import('react-dom/client');
  const doc = { nodeType: 9, hidden: false, activeElement: null, addEventListener() {}, removeEventListener() {} };
  const container = { nodeType: 1, tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, addEventListener() {}, removeEventListener() {} };
  const view = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} };
  doc.defaultView = view;
  const before = { window: globalThis.window, document: globalThis.document, act: globalThis.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: view, document: doc, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    for (const [k, v] of Object.entries({ window: before.window, document: before.document, IS_REACT_ACT_ENVIRONMENT: before.act })) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
  });
  await act(async () => root.render(render()));
}

test('폰 RetryButton·FailRetry: ↻ 와 글자가 한 <button>(btn sm), 보이는 글자가 이름, 실패 글을 가리킴', async () => {
  await withParts(async ({ RetryButton, FailRetry, ErrorLine }) => {
    const html = renderToStaticMarkup(h(RetryButton, { onClick() {} }));
    assert.match(html, /^<button type="button" class="btn sm retry-btn"><svg [^>]*>[\s\S]*?<\/svg>다시 시도<\/button>$/);
    assert.equal((html.match(/<button/g) || []).length, 1);
    assert.doesNotMatch(html, /aria-label|title=/);
    assert.match(renderToStaticMarkup(h(RetryButton, { className: 'btn primary lg wide', onClick() {} }, '지금 다시 시도')), /^<button type="button" class="btn primary lg wide retry-btn"><svg [\s\S]*<\/svg>지금 다시 시도<\/button>$/);
    assert.match(renderToStaticMarkup(h(RetryButton, { busy: true, onClick() {} }, '다시 보내기')), /aria-busy="true"><i class="spin icon-spin" aria-hidden="true"><svg [\s\S]*<\/svg><\/i>다시 보내기<\/button>$/);
    const fail = renderToStaticMarkup(h(FailRetry, { text: '불러오지 못했어요.', onClick() {} }));
    const m = fail.match(/^<span class="fail-retry"><span id="([^"]+)">불러오지 못했어요\.<\/span> <button type="button" class="btn sm retry-btn" aria-describedby="([^"]+)"><svg [\s\S]*<\/svg>다시 시도<\/button><\/span>$/);
    assert.ok(m, fail);
    assert.equal(m[1], m[2]);
    assert.match(renderToStaticMarkup(h(ErrorLine, { text: 'x', onRetry() {}, retryLabel: '목록 다시 받기' })), /<\/svg>목록 다시 받기<\/button><\/span><\/div>$/);
  });
  // 줄 안에서는 보이는 높이 32(줄 높이를 늘리지 않음), 누르는 칸은 ::after 로 44
  const mobile = css('mobile.css');
  assert.match(mobile, /\.fail-retry > \.btn \{ min-height: 32px; margin-block: -6px; vertical-align: middle; \}/);
  assert.match(mobile, /\.ai-changed-go, \.fail-retry > \.btn\) \{ position: relative; \}/);
  assert.match(mobile, /\.ai-changed-go, \.fail-retry > \.btn\)::after \{\n {2}content: ''; position: absolute; left: 50%; top: 50%; width: max\(100%, 44px\); height: max\(100%, 44px\);/);
  assert.match(mobile, /\.btn \{\n[^}]*min-height: var\(--tap\);/, '그 밖의 RetryButton 은 btn 의 44pt 그대로');
});

test('폰 RetryButton: Promise 처리 함수는 응답 전에 두 번 눌러도 한 번, 받는 동안 ↻ 가 돎', async (t) => {
  await withParts(async ({ RetryButton }) => {
    let calls = 0;
    let done;
    let el = null;
    function Slow() { el = RetryButton({ onClick: () => { calls += 1; return new Promise((r) => { done = r; }); }, children: '다시 보내기' }); return null; }
    await mountProbe(t, () => h(Slow));
    await act(async () => { el.props.onClick({}); el.props.onClick({}); });
    assert.equal(calls, 1, 'Promise 처리 함수: 두 번 눌러도 한 번');
    assert.equal(el.props['aria-busy'], true, '받는 동안 ↻ 가 돎');
    await act(async () => { el.props.onClick({}); });
    assert.equal(calls, 1);
    await act(async () => { done(); await new Promise((r) => setTimeout(r, 700)); });
    assert.equal(el.props['aria-busy'], undefined, '끝나면 멈춤');
  });
});

test('폰 RetryButton: 동기 처리 함수도 두 번 눌러 한 번, 최소 표시 시간만큼 ↻ 가 돎', async (t) => {
  await withParts(async ({ RetryButton }) => {
    let calls = 0;
    let el = null;
    function Sync() { el = RetryButton({ onClick: () => { calls += 1; } }); return null; }
    await mountProbe(t, () => h(Sync));
    await act(async () => { el.props.onClick({}); el.props.onClick({}); });
    assert.equal(calls, 1);
    assert.equal(el.props['aria-busy'], true);
    await act(async () => { await new Promise((r) => setTimeout(r, 700)); });
  });
});

test('폰 RetryButton: 처음(first)은 ↻ 없이 글자, 다시로 바뀌어도 같은 <button>(포커스 그대로), 처리 중 .busy·오류는 onError(없으면 console.error)', async (t) => {
  await withParts(async ({ RetryButton }) => {
    assert.equal(renderToStaticMarkup(h(RetryButton, { first: true, onClick() {} }, '참여하기')), '<button type="button" class="btn sm retry-btn">참여하기</button>');
    assert.match(renderToStaticMarkup(h(RetryButton, { busy: true, onClick() {} }, '다시 보내기')), /^<button type="button" class="btn sm retry-btn busy" aria-busy="true">/);
    assert.match(renderToStaticMarkup(h(RetryButton, { first: true, busy: true, onClick() {} }, '참여하기')), /aria-busy="true"><span class="spin md" aria-hidden="true"><\/span>참여하기<\/button>$/);
    const { mountMini } = await import('../../app/test/support/miniDom.mjs');
    const m = await mountMini(t, act);
    await m.render(h(RetryButton, { className: 'btn primary lg wide', first: true, onClick() {} }, '참여하기'));
    const btn = m.container.querySelector('button');
    assert.equal(btn.querySelector('svg'), null);
    btn.focus();
    await m.render(h(RetryButton, { className: 'btn primary lg wide', first: false, onClick() {} }, '다시 시도'));
    assert.equal(m.container.querySelector('button'), btn, '같은 요소');
    assert.equal(m.doc.activeElement, btn, '포커스 그대로');
    assert.ok(btn.querySelector('svg'));
    let caught = null;
    let el = null;
    function Fails() { el = RetryButton({ onClick: () => { throw new Error('x'); }, onError: (e) => { caught = e; } }); return null; }
    await m.render(h(Fails));
    await act(async () => { el.props.onClick({}); await new Promise((r) => setTimeout(r, 700)); });
    assert.equal(caught?.message, 'x');
    const logged = [];
    const orig = console.error;
    console.error = (e) => logged.push(e);
    try {
      function Quiet() { el = RetryButton({ onClick: async () => { throw new Error('y'); } }); return null; }
      await m.render(h(Quiet));
      await act(async () => { el.props.onClick({}); await new Promise((r) => setTimeout(r, 700)); });
    } finally { console.error = orig; }
    assert.equal(logged[0]?.message, 'y');
  });
  // 움직임 줄이기: ↻ 가 멈춰도 흐린 단추로 처리 중
  assert.match(css('mobile.css'), /:where\(html\[data-reduced-motion\]\) \.retry-btn\.busy \{ opacity: \.55; \}/);
});

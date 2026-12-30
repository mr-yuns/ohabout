// 폰 '다시 하기' 부품(src/ui/parts.jsx). Mac app/src/ui.jsx 와 같은 이름·같은 자리표예요(2026-12-23, docs/design/principles.md).
// 그림과 글자를 함께 쓰지 않고, 누르는 칸은 44 이상, 응답 전 두 번 눌러도 한 번. 앱 전체 막는 시험은 app/test/retryIcons.test.mjs.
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

const html = (C, props, ...kids) => renderToStaticMarkup(h(C, props, ...kids));

test('폰 RetryButton·RefreshButton: 글자만 / ↻ 그림만, 처리 중에는 글자 자리에 도는 표시·↻ 가 돎', async () => {
  await withParts(async ({ RetryButton, RefreshButton }) => {
    assert.equal(html(RetryButton, { onClick() {} }), '<button type="button" class="btn sm retry-btn"><span class="retry-label">다시 시도</span></button>');
    assert.equal(html(RetryButton, { className: 'btn primary lg wide', onClick() {} }, '지금 다시 시도'), '<button type="button" class="btn primary lg wide retry-btn"><span class="retry-label">지금 다시 시도</span></button>');
    assert.equal(html(RetryButton, { busy: true, busyText: '보내는 중', onClick() {} }, '다시 보내기'),
      '<button type="button" class="btn sm retry-btn busy" aria-busy="true"><span class="retry-label">다시 보내기</span><i class="spin sm" aria-hidden="true"></i><span class="sr-only">보내는 중</span></button>');
    assert.match(html(RefreshButton, { onClick() {} }), /^<button type="button" class="icon-btn refresh-btn" aria-label="새로고침"><svg [\s\S]*<\/svg><\/button>$/);
    assert.match(html(RefreshButton, { label: '다시 하기', busy: true, onClick() {} }), /aria-label="다시 하기" aria-busy="true"><i class="spin icon-spin" aria-hidden="true"><svg /);
  });
});

test('폰 LoadFail·ErrorState·FailRow·NotLoadedRow: 실패를 알리는 글 하나, 단추 하나', async () => {
  await withParts(async ({ LoadFail, ErrorState, FailRow, NotLoadedRow, ErrorLine }) => {
    const whole = html(LoadFail, { onRetry() {} });
    const m = whole.match(/^<div class="load-fail" role="alert"><p id="([^"]+)" class="load-fail-text">불러오지 못했어요<\/p><div class="load-fail-acts"><button type="button" class="btn retry-btn" aria-describedby="([^"]+)"><span class="retry-label">다시 시도<\/span><\/button><\/div><\/div>$/);
    assert.ok(m, whole);
    assert.equal(m[1], m[2], '단추가 실패 글을 가리킴');
    assert.match(html(ErrorState, { onRetry() {} }), /^<div class="load-fail whole" role="alert">/);
    assert.doesNotMatch(html(ErrorState, { error: Object.assign(new Error('서버 오류예요.'), { code: 'server_error', status: 500 }), onRetry() {} }), /load-fail-why/, '다시 해 보는 것 말고 할 일이 없으면 까닭 없음');
    const row = html(FailRow, { onRetry() {} });
    assert.match(row, /^<span class="fail-row-box" role="alert"><button type="button" class="fail-row"><span class="fail-row-text">불러오지 못했어요<\/span><span class="fail-row-icon"><svg [\s\S]*<\/svg><span class="sr-only">다시 시도<\/span><\/span><\/button><\/span>$/);
    assert.match(html(NotLoadedRow, { onRetry() {} }), /class="fail-row nav-row"/, '설정 묶음에서는 옆 줄과 같은 줄 모양');
    assert.match(html(ErrorLine, { text: 'x', onRetry() {} }), /^<div class="error-line"><span class="fail-row-box"/);
    assert.equal(html(ErrorLine, { text: 'x' }), '<div class="inline-error error-line" role="alert"><span>x</span></div>');
  });
});

test('폰 누르는 칸: 실패 줄 48, ↻ 그림 단추 44, 글자 단추 44', () => {
  const mobile = css('mobile.css');
  assert.match(mobile, /--fail-h: 48px;/);
  assert.match(mobile, /\.icon-btn \{[^}]*(?:min-)?width: var\(--tap\)/);
  assert.match(mobile, /\.btn \{\n[^}]*min-height: var\(--tap\);/);
});

test('폰 RetryButton: Promise 처리 함수는 응답 전에 두 번 눌러도 한 번, 받는 동안 처리 중', async (t) => {
  await withParts(async ({ RetryButton }) => {
    let calls = 0;
    let done;
    let el = null;
    function Slow() { el = RetryButton({ onClick: () => { calls += 1; return new Promise((r) => { done = r; }); }, children: '다시 보내기' }); return null; }
    await mountProbe(t, () => h(Slow));
    await act(async () => { el.props.onClick({}); el.props.onClick({}); });
    assert.equal(calls, 1, 'Promise 처리 함수: 두 번 눌러도 한 번');
    assert.equal(el.props['aria-busy'], true, '받는 동안 처리 중');
    await act(async () => { el.props.onClick({}); });
    assert.equal(calls, 1);
    await act(async () => { done(); await new Promise((r) => setTimeout(r, 700)); });
    assert.equal(el.props['aria-busy'], undefined, '끝나면 멈춤');
  });
});

test('폰 RetryButton: 동기 처리 함수도 두 번 눌러 한 번, 최소 표시 시간만큼 처리 중', async (t) => {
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

test('폰 RetryButton: 오류는 onError, 없으면 console.error 로 남김', async (t) => {
  await withParts(async ({ RetryButton }) => {
    let caught = null;
    let el = null;
    function Fails() { el = RetryButton({ onClick: () => { throw new Error('x'); }, onError: (e) => { caught = e; } }); return null; }
    await mountProbe(t, () => h(Fails));
    await act(async () => { el.props.onClick({}); await new Promise((r) => setTimeout(r, 700)); });
    assert.equal(caught?.message, 'x');
  });
});

test('폰 RetryButton: onError 가 없으면 오류를 삼키지 않고 console.error 로 남김', async (t) => {
  await withParts(async ({ RetryButton }) => {
    let el = null;
    const logged = [];
    const orig = console.error;
    console.error = (e) => logged.push(e);
    try {
      function Quiet() { el = RetryButton({ onClick: async () => { throw new Error('y'); } }); return null; }
      await mountProbe(t, () => h(Quiet));
      await act(async () => { el.props.onClick({}); await new Promise((r) => setTimeout(r, 700)); });
    } finally { console.error = orig; }
    assert.equal(logged[0]?.message, 'y');
  });
  // 움직임 줄이기: 도는 표시가 멈춰도 흐린 줄·단추로 처리 중
  assert.match(css('../../app/src/ui/retry.css'), /:where\(html\[data-reduced-motion\]\) :is\(\.fail-row\.busy/);
});

test('폰은 화면을 당겨서 새로 고쳐요: 늘 보이는 "새로고침" 단추를 또 두지 않아요(2026-12-30 소유자)', () => {
  const dir = new URL('../src/ui/', import.meta.url);
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.jsx') && f !== 'parts.jsx')) {
    const src = fs.readFileSync(new URL(file, dir), 'utf8');
    for (const [tag] of src.matchAll(/<RefreshButton\b[^\n]*/g)) assert.match(tag, /\blabel=\{t\(/, `${file}: ↻ 는 다시 하기처럼 하는 일이 따로 있을 때만`);
    assert.doesNotMatch(src, /'misc\.notice\.refresh'|onClick=\{(?:recheck|refresh|pullList)\}/, `${file}: 당겨서 하는 일을 단추로 또 둠`);
  }
});

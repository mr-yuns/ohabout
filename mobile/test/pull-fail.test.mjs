// 폰 공용 부품(src/ui/parts.jsx): 당기기 실패 줄 + [다시 시도](U-001), 아래 끝 당기기, [다시 시도] 모양 하나(U-010),
// 입력칸이 있는 화면의 알림 줄 자리(U-011).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const here = fileURLToPath(new URL('..', import.meta.url));
const h = React.createElement;

async function withParts(fn) {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    return await fn(await server.ssrLoadModule('/src/ui/parts.jsx'));
  } finally {
    await server.close();
  }
}

// 화면 없이 훅만 돌려 보는 자리(app/test/alertSourcesAccount.test.mjs 와 같은 방식)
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
  return root;
}
const wait = (ms) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

test('당기기 실패: 던지면 한 줄 + [다시 시도](같은 새로 읽기), 성공하면 지움', async (t) => {
  await withParts(async ({ usePull, PULL_MIN_MS }) => {
    let seen = null;
    let fail = true;
    let calls = 0;
    const refresh = async () => { calls += 1; if (fail) throw new Error('연결이 끊겼어요.'); };
    function Probe() { seen = usePull(refresh); return null; }
    await mountProbe(t, () => h(Probe));
    assert.equal(seen.error, '');
    assert.equal(seen.failLine, null);
    await act(async () => { void seen.retry(); });
    await wait(PULL_MIN_MS + 50);
    assert.equal(calls, 1);
    assert.equal(seen.error, '새로고침하지 못했어요.');
    const html = renderToStaticMarkup(h(React.Fragment, null, seen.indicator));
    assert.match(html, /^<div class="pull"[\s\S]*<\/div><div class="inline-error error-line pull-fail" role="alert"><span>새로고침하지 못했어요\.<\/span><button type="button" class="btn text sm">다시 시도<\/button><\/div>/, '맨 위 칸: 표시 아래 한 줄');
    fail = false;
    await act(async () => { void seen.retry(); });
    await wait(PULL_MIN_MS + 50);
    assert.equal(seen.error, '', '성공하면 실패 줄을 지움');
    assert.equal(seen.failLine, null);
  });
});

test('아래 끝 당기기(방·스레드·작업 대화): 맨 아래에서 위로 밀어 올릴 때만, 실패 줄은 표시 위', async (t) => {
  await withParts(async ({ usePull, atPullEdge, PULL_MIN_MS }) => {
    assert.equal(atPullEdge({ scrollTop: 400, clientHeight: 600, scrollHeight: 1000 }, 'bottom'), true);
    assert.equal(atPullEdge({ scrollTop: 0, clientHeight: 600, scrollHeight: 1000 }, 'bottom'), false);
    assert.equal(atPullEdge({ scrollTop: 0 }), true);
    let seen = null;
    function Probe() { seen = usePull(async () => { throw new Error('x'); }, { edge: 'bottom' }); return null; }
    await mountProbe(t, () => h(Probe));
    assert.equal(seen.edge, 'bottom');
    await act(async () => { void seen.retry(); });
    await wait(PULL_MIN_MS + 50);
    const html = renderToStaticMarkup(h(React.Fragment, null, seen.indicator));
    assert.ok(html.indexOf('pull-fail') < html.indexOf('class="pull bottom'), html);
  });
});

test('[다시 시도] 모양 하나: 글 + 바로 오른쪽 작은 글자 단추(Mac ErrorLine 과 같은 단추), 다시 할 수 없으면 글만', async () => {
  await withParts(async ({ ErrorLine, ErrorState }) => {
    assert.equal(renderToStaticMarkup(h(ErrorLine, { text: '불러오지 못했어요.', onRetry() {} })),
      '<div class="inline-error error-line" role="alert"><span>불러오지 못했어요.</span><button type="button" class="btn text sm">다시 시도</button></div>');
    assert.doesNotMatch(renderToStaticMarkup(h(ErrorLine, { text: 'x' })), /<button/);
    // 비었을 때의 오류 화면은 [다시 시도] 아래 한 줄을 둘 수 있음(U-095 '아래로 당겨도 다시 시도해요.')
    assert.match(renderToStaticMarkup(h(ErrorState, { text: 'x', onRetry() {}, hint: '아래로 당겨도 다시 시도해요.' })), /<p class="empty-text error-state-hint">아래로 당겨도 다시 시도해요\.<\/p>/);
  });
});

test('알림 줄 자리: 입력칸이 있는 화면은 머리줄 아래(top), 띄울 때 정할 수도 있고, 옛 꼴(ms, action)도 그대로', async (t) => {
  await withParts(async ({ useToast, useToastPlace, toastPlace }) => {
    assert.equal(toastPlace(), 'bottom');
    let shown = null;
    let place = true;
    function Probe() { const [node, toast] = useToast(); useToastPlace('top', place); shown = { node, toast }; return null; }
    const root = await mountProbe(t, () => h(Probe));
    assert.equal(toastPlace(), 'top', '방 화면이 보이는 동안');
    await act(async () => shown.toast('판정했어요.'));
    assert.match(renderToStaticMarkup(shown.node), /^<div class="toast  top" role="status">/);
    await act(async () => shown.toast('복사했어요.', 'info', { place: 'bottom' }));
    assert.doesNotMatch(renderToStaticMarkup(shown.node), /class="toast[^"]* top"/, '띄울 때 정한 자리가 먼저');
    let undone = 0;
    await act(async () => shown.toast('보관했어요.', '', undefined, { label: '되돌리기', onClick: () => { undone += 1; } }));
    assert.match(renderToStaticMarkup(shown.node), /<button type="button" class="toast-action">되돌리기<\/button>/, '옛 꼴(ms, action)');
    assert.equal(undone, 0);
    place = false;
    await act(async () => root.render(h(Probe)));
    assert.equal(toastPlace(), 'bottom', '화면이 가려지면 원래대로');
  });
});

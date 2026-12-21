// 폰 공용 부품(src/ui/parts.jsx): 당기기 실패는 화면 안 줄 대신 앱 맨 위 안내 띠(@app/lib/appNotice.js, 2026-12-15 소유자 결정),
// 아래 끝 당기기, 처음 못 불러온 화면은 중립 빈 화면 + 띠, 알림 줄(토스트)은 가운데 위 한 자리(@app/ui/toast.css).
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
    const parts = await server.ssrLoadModule('/src/ui/parts.jsx');
    const notice = await server.ssrLoadModule('@app/lib/appNotice.js'); // parts.jsx 와 같은 모듈(같은 띠 상태)
    notice.resetFails();
    return await fn(parts, notice);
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

test('당기기 실패: 화면 안 줄 없이 앱 맨 위 안내 띠에 올리고(↻ = 같은 새로 읽기), 성공하면 띠에서 내림', async (t) => {
  await withParts(async ({ usePull, PULL_MIN_MS }, { currentFail, retryFails }) => {
    let seen = null;
    let fail = true;
    let calls = 0;
    const refresh = async () => { calls += 1; if (fail) throw new Error('연결이 끊겼어요.'); };
    function Probe() { seen = usePull(refresh); return null; }
    await mountProbe(t, () => h(Probe));
    assert.equal(seen.error, undefined, '화면에 둘 실패 글이 없음');
    assert.equal(seen.failLine, undefined);
    assert.equal(currentFail(), null);
    await act(async () => { void seen.retry(); });
    await wait(PULL_MIN_MS + 50);
    assert.equal(calls, 1);
    assert.deepEqual(currentFail(), { text: '', count: 1 }, "띠의 기본 글('새로고침하지 못했어요.')");
    const html = renderToStaticMarkup(h(React.Fragment, null, seen.indicator));
    assert.doesNotMatch(html, /pull-fail|role="alert"|다시 시도/, '표시 옆 실패 줄 없음');
    fail = false;
    await act(async () => { await retryFails(); });
    await wait(PULL_MIN_MS + 50);
    assert.equal(calls, 2, '띠의 ↻ 는 같은 새로 읽기');
    assert.equal(currentFail(), null, '성공하면 띠에서 내림');
  });
});

test('아래 끝 당기기(방·스레드·작업 대화): 맨 아래에서 위로 밀어 올릴 때만, 표시는 아래', async (t) => {
  await withParts(async ({ usePull, atPullEdge }) => {
    assert.equal(atPullEdge({ scrollTop: 400, clientHeight: 600, scrollHeight: 1000 }, 'bottom'), true);
    assert.equal(atPullEdge({ scrollTop: 0, clientHeight: 600, scrollHeight: 1000 }, 'bottom'), false);
    assert.equal(atPullEdge({ scrollTop: 0 }), true);
    let seen = null;
    function Probe() { seen = usePull(async () => {}, { edge: 'bottom' }); return null; }
    await mountProbe(t, () => h(Probe));
    assert.equal(seen.edge, 'bottom');
    assert.match(renderToStaticMarkup(h(React.Fragment, null, seen.indicator)), /class="pull bottom/);
  });
});

test('처음 못 불러온 화면: 붉은 글 + [다시 시도] 대신 중립 빈 화면, 까닭과 ↻ 는 안내 띠(사라지면 내림)', async (t) => {
  await withParts(async ({ ErrorLine, ErrorState, LoadFailed }, { currentFail, retryFails }) => {
    // 칸 안 작은 불러오기 실패 줄: 실패 글 + ↻ 아이콘 단추(이름·말풍선 '다시 시도', 글자 단추 없음, 2026-12-21 소유자). 다시 할 수 없으면 글만
    const line = renderToStaticMarkup(h(ErrorLine, { text: '불러오지 못했어요.', onRetry() {} }));
    assert.match(line, /^<div class="inline-error error-line" role="alert"><span>불러오지 못했어요\.<\/span><button type="button" class="retry-icon" aria-label="다시 시도" title="다시 시도"><svg [^>]*aria-hidden="true">[\s\S]*<\/svg><\/button><\/div>$/);
    assert.doesNotMatch(line, />다시 시도</, '단추 안에 글자 없음');
    assert.match(renderToStaticMarkup(h(ErrorLine, { text: 'x', onRetry() {}, retryLabel: '목록 다시 받기' })), /aria-label="목록 다시 받기" title="목록 다시 받기"/);
    assert.doesNotMatch(renderToStaticMarkup(h(ErrorLine, { text: 'x' })), /<button/);
    const empty = renderToStaticMarkup(h(LoadFailed));
    assert.doesNotMatch(empty, /role="alert"|<button|다시 시도/);
    let retried = 0;
    let drawn = '';
    // 화면 없이 훅만 돌려요: ErrorState 가 그릴 것은 글로 바꿔 보고, 자리에는 아무것도 두지 않아요.
    function Probe() { drawn = renderToStaticMarkup(ErrorState({ text: '채널을 불러오지 못했어요.', onRetry: () => { retried += 1; } })); return null; }
    const root = await mountProbe(t, () => h(Probe));
    assert.equal(drawn, empty, '중립 빈 화면(LoadFailed)과 같음');
    assert.deepEqual(currentFail(), { text: '채널을 불러오지 못했어요.', count: 1 });
    await act(async () => { await retryFails(); });
    assert.equal(retried, 1);
    await act(async () => root.render(null));
    assert.equal(currentFail(), null, '화면이 사라지면 띠에서 내림');
  });
});

test('알림 줄: 자리는 한 곳(가운데 위, @app/ui/toast.css), 아이콘 + 글, 옛 꼴(ms, action)도 그대로', async (t) => {
  await withParts(async ({ useToast, useToastPlace, toastPlace }) => {
    assert.equal(useToastPlace, undefined, '화면마다 위·아래를 고르던 자리 없음');
    assert.equal(toastPlace, undefined);
    let shown = null;
    function Probe() { const [node, toast] = useToast(); shown = { node, toast }; return null; }
    await mountProbe(t, () => h(Probe));
    await act(async () => shown.toast('판정했어요.'));
    assert.match(renderToStaticMarkup(shown.node), /^<div class="toast " role="status"><svg[\s\S]*<span>판정했어요\.<\/span><\/div>$/);
    await act(async () => shown.toast('못 했어요.', 'error'));
    assert.match(renderToStaticMarkup(shown.node), /^<div class="toast bad"/);
    let undone = 0;
    await act(async () => shown.toast('보관했어요.', '', undefined, { label: '되돌리기', onClick: () => { undone += 1; } }));
    assert.match(renderToStaticMarkup(shown.node), /<button type="button" class="toast-action">되돌리기<\/button>/, '옛 꼴(ms, action)');
    assert.equal(undone, 0);
  });
});

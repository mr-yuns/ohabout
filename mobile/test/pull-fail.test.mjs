// 폰 공용 부품(src/ui/parts.jsx): 당기기 실패는 짧은 알림 줄 하나(@app/lib/appNotice.js notePullFail),
// 아래 끝 당기기, 처음 못 불러온 화면은 가운데 한 줄 + [다시 시도](LoadFail), 알림 줄(토스트)은 가운데 위 한 자리(@app/ui/toast.css).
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

test('당기기 실패: 보이던 목록은 그대로, 짧은 알림 줄 하나로만 알림(띠·화면 안 줄 없음). 여러 칸이 함께 실패해도 한 번, 끊긴 동안과 이미 실패가 보이는 화면에서는 알리지 않음', async (t) => {
  await withParts(async ({ usePull, PULL_MIN_MS }, { currentFail, noteConn, onPullFail, reportFail, clearFail, notePullFail }) => {
    let seen = null;
    let calls = 0;
    let told = 0;
    let back = 0;
    t.after(onPullFail(() => { told += 1; }));
    const refresh = async () => { calls += 1; throw new Error('연결이 끊겼어요.'); };
    function Probe() { seen = usePull(refresh); return null; }
    await mountProbe(t, () => h(Probe));
    assert.equal(seen.error, undefined, '화면에 둘 실패 글이 없음');
    await act(async () => { void seen.retry(); });
    await wait(PULL_MIN_MS + 50);
    assert.equal(calls, 1);
    assert.equal(told, 1, '짧은 알림 줄 한 번');
    assert.equal(currentFail(), null, '맨 위 띠에는 올리지 않음');
    assert.doesNotMatch(renderToStaticMarkup(h(React.Fragment, null, seen.indicator)), /pull-fail|role="alert"|다시 시도/, '표시 옆 실패 줄 없음');
    const far = Date.now() + 10_000; // 겹쳐 알리지 않는 시간(1초)이 지난 뒤
    notePullFail(far);
    notePullFail(far + 200);
    assert.equal(told, 2, '한꺼번에 실패한 칸은 한 번만');
    const spot = {};
    reportFail(spot, { spot: true });
    notePullFail(far + 5000);
    assert.equal(told, 2, "이미 '불러오지 못했어요'가 보이는 화면에서는 알리지 않음");
    clearFail(spot);
    noteConn(false, () => { back += 1; });
    notePullFail(far + 10_000);
    assert.equal(told, 2, '끊긴 동안은 띠가 알림');
    await act(async () => { void seen.retry(); });
    await wait(PULL_MIN_MS + 50);
    assert.equal(back, 1, '끊긴 동안 당기면 기다리지 않고 바로 다시 붙어 봄');
    noteConn(true);
  });
});

test('대화 화면(방·스레드·작업·봇 대화): 끌어서 새로 읽는 동작이 없고, 띠의 [다시 시도]로는 읽으며 표시는 아래(2026-12-28 소유자)', async (t) => {
  await withParts(async ({ usePull }) => {
    let seen = null, read = 0;
    function Probe() { seen = usePull(async () => { read += 1; }, { edge: 'bottom' }); return null; }
    await mountProbe(t, () => h(Probe));
    assert.deepEqual([seen.edge, Object.keys(seen.bind)], ['bottom', []]);
    assert.match(renderToStaticMarkup(h(React.Fragment, null, seen.indicator)), /class="pull bottom/);
    await act(async () => { void seen.retry(); });
    assert.equal(read, 1);
  });
});

test('처음 못 불러온 화면: 가운데 한 줄 + [다시 시도] 하나, 띠에는 올리지 않고, 다시 붙으면 스스로 읽음(화면이 사라지면 그만)', async (t) => {
  await withParts(async ({ ErrorState }, { currentFail, noteConn }) => {
    let retried = 0;
    let drawn = null;
    // 화면 없이 훅만 돌려요: ErrorState 가 돌려준 LoadFail 을 그 자리에서 불러 훅을 Probe 가 들게 해요.
    function Probe() { const el = ErrorState({ onRetry: async () => { retried += 1; } }); drawn = el.type(el.props); return null; }
    const root = await mountProbe(t, () => h(Probe));
    const text = () => renderToStaticMarkup(drawn);
    assert.match(text(), /불러오지 못했어요<\/p>/);
    assert.equal(currentFail(), null, '같은 실패를 띠에서 또 알리지 않음');
    await act(async () => { noteConn(false); });
    assert.match(text(), /연결되면 보여 드려요/);
    assert.match(text(), /load-fail-acts off"><button[^>]*aria-disabled="true"/, '끊긴 동안에는 단추가 보이지 않고 누를 수 없음(자리와 초점만 지킴)');
    await act(async () => { noteConn(true); });
    assert.equal(retried, 1, '다시 붙으면 스스로 읽음');
    await act(async () => root.render(null));
    await act(async () => { noteConn(false); noteConn(true); });
    assert.equal(retried, 1, '화면이 사라지면 더 읽지 않음');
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

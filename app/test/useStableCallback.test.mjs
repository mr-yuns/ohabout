// useStableCallback(lib/useStableCallback.js): 늘 같은 함수이고, 같은 커밋의 자식 layout 효과에서 불러도 이번 그림의 함수를 불러요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { useStableCallback } from '../src/lib/useStableCallback.js';

test('자식의 layout 효과에서 불러도 마지막으로 그린 때의 함수를 부름(정체는 그대로)', async (t) => {
  const seen = [];
  const ids = new Set();
  function Child({ cb }) {
    useLayoutEffect(() => { seen.push(cb()); });
    return null;
  }
  function Parent({ v }) {
    const cb = useStableCallback(() => v);
    ids.add(cb);
    return React.createElement(Child, { cb, v });
  }
  // DOM 을 그리지 않는 부품이라 효과를 돌릴 빈 컨테이너와 문서 대역만 둬요.
  const doc = { nodeType: 9, activeElement: null, addEventListener() {}, removeEventListener() {} };
  const view = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {} };
  doc.defaultView = view;
  const container = { nodeType: 1, tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, addEventListener() {}, removeEventListener() {} };
  const before = { window: globalThis.window, document: globalThis.document, act: globalThis.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: view, document: doc, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    for (const [k, v] of Object.entries({ window: before.window, document: before.document, IS_REACT_ACT_ENVIRONMENT: before.act })) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
  });
  await act(async () => root.render(React.createElement(Parent, { v: 1 })));
  await act(async () => root.render(React.createElement(Parent, { v: 2 })));
  await act(async () => root.render(React.createElement(Parent, { v: 3 })));
  assert.deepEqual(seen, [1, 2, 3]);
  assert.equal(ids.size, 1, '돌려주는 함수는 늘 같음');
});

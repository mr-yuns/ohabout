// 당겨서 새로고침(U-013): 알림 자료(useThreads·useAgentUnread)를 다시 읽다 실패하면 throw 하고(실패 줄은 당기기 표시가 그림),
// 보이던 스레드·에이전트 줄은 지우지 않는지 봅니다. 성공하면 새 목록으로 바뀌어요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const workDir = mkdtempSync(join(fileURLToPath(new URL('.', import.meta.url)), '.tmp-alert-pull-'));
after(() => rmSync(workDir, { recursive: true, force: true }));

test('스레드·에이전트 새 답변을 당겨 다시 읽다 실패하면 throw 하고 보이던 줄은 그대로', async (t) => {
  const outfile = join(workDir, 'useAlertSources.mjs');
  await build({ entryPoints: [fileURLToPath(new URL('../src/lib/useAlertSources.js', import.meta.url))], outfile, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], logLevel: 'silent' });
  const { useThreads, useAgentUnread, reloadAgentUnread } = await import(pathToFileURL(outfile).href);
  const { default: React, act } = await import('react');
  const { createRoot } = await import('react-dom/client');

  const doc = { nodeType: 9, hidden: false, hasFocus: () => true, activeElement: null, addEventListener() {}, removeEventListener() {} };
  const container = { nodeType: 1, tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, addEventListener() {}, removeEventListener() {} };
  let fail = false;
  let n = 1;
  const threadRow = (id) => ({ roomId: 1, threadId: id, unread: 1, lastId: id, lastAt: '', root: { body: `글${id}`, authorName: '가' } });
  const view = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {},
    room: {
      threadHidden: async () => [],
      api: async () => { if (fail) throw new Error('서버에 닿지 않아요.'); return { threads: [threadRow(n)] }; },
      soloUnreadReplies: async () => { if (fail) throw new Error('읽지 못했어요.'); return [{ key: `k${n}` }]; },
    } };
  doc.defaultView = view;
  const before = { window: globalThis.window, document: globalThis.document, act: globalThis.IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: view, document: doc, IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    for (const [k, v] of Object.entries({ window: before.window, document: before.document, IS_REACT_ACT_ENVIRONMENT: before.act })) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
  });
  let seen = null;
  function Probe() {
    seen = { threads: useThreads({ active: true, key: 1 }), agents: useAgentUnread({ active: true, key: 1 }) };
    return null;
  }
  const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  await act(async () => root.render(React.createElement(Probe)));
  await flush();
  assert.deepEqual(seen.threads.items.map((x) => x.threadId), [1]);
  assert.deepEqual(seen.agents, [{ key: 'k1' }]);

  fail = true;
  await act(async () => { await assert.rejects(seen.threads.refresh()); });
  await act(async () => { await assert.rejects(reloadAgentUnread()); });
  await flush();
  assert.deepEqual(seen.threads.items.map((x) => x.threadId), [1], '실패해도 보이던 스레드는 그대로');
  assert.equal(seen.threads.error, '', '실패 줄은 당기기 표시가 그려요(목록 오류로 바꾸지 않음)');
  assert.deepEqual(seen.agents, [{ key: 'k1' }], '실패해도 보이던 에이전트 줄은 그대로');

  fail = false;
  n = 2;
  await act(async () => { await seen.threads.refresh(); await reloadAgentUnread(); });
  await flush();
  assert.deepEqual(seen.threads.items.map((x) => x.threadId), [2]);
  assert.deepEqual(seen.agents, [{ key: 'k2' }]);
});

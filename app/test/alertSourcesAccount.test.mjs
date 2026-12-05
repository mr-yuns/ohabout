// 계정을 바꾸면(active 는 계속 true) 알림 자료(useThreads·useAgentUnread)가 이전 계정의 스레드·줄을 비우고 새 계정으로 다시 받는지 봅니다.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const workDir = mkdtempSync(join(fileURLToPath(new URL('.', import.meta.url)), '.tmp-alert-sources-'));
after(() => rmSync(workDir, { recursive: true, force: true }));

test('계정 key 가 바뀌면 이전 계정의 스레드·에이전트 줄을 비우고, 늦게 온 이전 계정 응답은 버린다', async (t) => {
  const outfile = join(workDir, 'useAlertSources.mjs');
  await build({ entryPoints: [fileURLToPath(new URL('../src/lib/useAlertSources.js', import.meta.url))], outfile, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], logLevel: 'silent' });
  const { useThreads, useAgentUnread } = await import(pathToFileURL(outfile).href);
  const { default: React, act } = await import('react');
  const { createRoot } = await import('react-dom/client');

  const doc = { nodeType: 9, hidden: false, hasFocus: () => true, activeElement: null, addEventListener() {}, removeEventListener() {} };
  const container = { nodeType: 1, tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, addEventListener() {}, removeEventListener() {} };
  // 계정마다 다른 답을 주고, 이전 계정 응답은 풀어 줄 때까지 붙잡아 두어 "늦게 온 응답"을 만들어요.
  let who = 'a';
  const gates = [];
  const threadRow = (n) => ({ roomId: 1, threadId: n, unread: 1, lastId: n, lastAt: '', root: { body: `글${n}`, authorName: '가' } });
  const view = { document: doc, HTMLIFrameElement: class {}, addEventListener() {}, removeEventListener() {},
    room: {
      threadHidden: async () => [],
      api: (method, path) => { const mine = who; return new Promise((res) => { gates.push(() => res({ threads: [threadRow(mine === 'a' ? 1 : 2)] })); }); },
      soloUnreadReplies: async () => [{ key: `k-${who}` }],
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
  function Probe({ id }) {
    const threads = useThreads({ active: true, key: id });
    const agents = useAgentUnread({ active: true, key: id });
    seen = { threads, agents };
    return null;
  }
  const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });

  await act(async () => root.render(React.createElement(Probe, { id: 'a' })));
  await flush();
  gates.splice(0).forEach((open) => open());
  await flush();
  assert.deepEqual(seen.threads.items.map((x) => x.threadId), [1]);
  assert.deepEqual(seen.agents, [{ key: 'k-a' }]);

  // b 로 바꾸되, a 의 스레드 요청이 아직 끝나지 않은 채로(늦게 옴) 바꿔요.
  await act(async () => { await Promise.resolve(); });
  who = 'b';
  await act(async () => root.render(React.createElement(Probe, { id: 'b' })));
  assert.equal(seen.threads.items, null, '바로 비우고 새로 읽는 중');
  await flush();
  assert.deepEqual(seen.agents, [{ key: 'k-b' }]);
  const [forB] = gates.splice(0).slice(-1);
  forB();
  await flush();
  assert.deepEqual(seen.threads.items.map((x) => x.threadId), [2]);

  // 이전 계정 요청이 계정이 바뀐 뒤 늦게 끝나도 반영하지 않아요.
  who = 'a';
  await act(async () => root.render(React.createElement(Probe, { id: 'a2' })));
  const lateA = gates.splice(0).slice(-1)[0];
  who = 'b';
  await act(async () => root.render(React.createElement(Probe, { id: 'b2' })));
  const fromB = gates.splice(0).slice(-1)[0];
  lateA();
  await flush();
  assert.equal(seen.threads.items, null, '이전 계정 응답은 버림');
  fromB();
  await flush();
  assert.deepEqual(seen.threads.items.map((x) => x.threadId), [2]);
});

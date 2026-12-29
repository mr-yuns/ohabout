import { test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import useServiceBots from '../src/lib/useServiceBots.js';
import { createSvcIpc } from '../electron/serviceBots/ipc.mjs';
import { generateKeyPair, generateSignKeyPair } from '../core/e2ee.mjs';

const reads = () => Promise.withResolvers();
test('생성 중 서버·로그인 세션이 바뀌면 같은 번호의 봇과 트리거에 후속 쓰기를 하지 않는다', async () => {
  const keys = { userId: 1, ...generateKeyPair(), ...generateSignKeyPair() };
  const bot = { id: 1, rev: 0, hostDevice: 'mac' };
  const steps = ['POST /api/svc-bots', 'PATCH /api/svc-bots/1', 'POST /api/svc-bots/1/triggers', 'PATCH /api/svc-bots/1/triggers/1', 'GET /api/svc-bots/1'];
  for (const nextSession of ['server-B/login-1', 'server-A/login-2']) {
    for (const [index, step] of steps.entries()) {
      for (const fail of [false, true]) {
        let session = 'server-A/login-1';
        const pending = reads(), reached = reads();
        const calls = [], folders = [];
        const ipc = createSvcIpc({ me: () => keys, device: () => 'mac', session: () => session,
          home: { ensure: () => folders.push(session) },
          api: async (method, path, body) => {
            calls.push([session, method + ' ' + path]);
            if (method + ' ' + path === step) {
              reached.resolve();
              await pending.promise;
              if (fail) throw new Error('늦은 요청 실패');
            }
            return path.includes('/triggers') ? { trigger: { id: 1, rev: 0 } } : { bot: { ...bot, ...body } };
          } });
        const result = ipc.createServiceBot({ expectedSession: session, name: 'QA', handle: 'qa', triggers: [{ kind: 'mention', instructions: 'QA' }] });
        await reached.promise;
        session = nextSession;
        pending.resolve();
        await assert.rejects(result);
        assert.deepEqual(folders, []);
        assert.deepEqual(calls, steps.slice(0, index + 1).map(s => ['server-A/login-1', s]));
      }
    }
  }
});

test('계정 전환 중 남아 있던 이전 화면에서 만들기를 눌러도 새 서버에는 첫 POST도 보내지 않는다', async () => {
  const keys = { userId: 1, ...generateKeyPair(), ...generateSignKeyPair() };
  let session = 'server-A/login-1';
  const calls = [];
  const ipc = createSvcIpc({ me: () => keys, device: () => 'mac', session: () => session, home: {},
    api: async (...args) => { calls.push(args); throw new Error('이전 화면에서 보낸 요청'); } });
  const expectedSession = ipc.device().session;
  for (const next of ['server-B/login-1', 'server-A/login-2']) {
    session = next;
    await assert.rejects(ipc.createServiceBot({ name: '이전 창', expectedSession }), { code: 'session_changed' });
    await assert.rejects(ipc.createServiceBot({ name: '세션 없이' }), { code: 'session_changed' });
  }
  assert.deepEqual(calls, []);
});

test('같은 사용자·봇 번호를 쓰는 다른 서버나 재로그인의 응답을 버리고, 생성 직전의 목록은 다시 읽는다', async t => {
  // 이 훅은 DOM을 그리지 않습니다. 실제 React가 상태·구독·정리 순서를 실행할 빈 컨테이너만 만듭니다.
  const doc = { nodeType: 9, addEventListener() {}, removeEventListener() {}, activeElement: null };
  const view = { document: doc, HTMLIFrameElement: class {} };
  doc.defaultView = view;
  const container = { nodeType: 1, tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml',
    ownerDocument: doc, addEventListener() {}, removeEventListener() {} };
  const previousWindow = globalThis.window, previousAct = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.window = view;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow;
    if (previousAct === undefined) delete globalThis.IS_REACT_ACT_ENVIRONMENT; else globalThis.IS_REACT_ACT_ENVIRONMENT = previousAct;
  });
  const gen = { current: 1 };
  const user = { id: 1, features: { serviceBots: true } };
  let svc, listener, subscriptions = 0, removals = 0;
  const lists = [];
  const details = [];
  let waits = [{ provider: 'claude', roomId: null, botIds: [1] }], tell; // 자동 실행의 보내기 물음
  view.room = {
    svcBots: () => { const read = reads(); lists.push(read); return read.promise; },
    svcBot: () => { const read = reads(); details.push(read); return read.promise; },
    svcBotTriggers: async () => [], svcBotRuns: async () => [], svcBotsAutoAsks: async () => waits, onSvcBotsAutoAsks: fn => { tell = fn; return () => {}; },
    onEvent: fn => { listener = fn; subscriptions++; return () => { removals++; }; },
  };
  function Probe({ server }) { svc = useServiceBots(user, server, gen); return null; }
  const render = server => act(async () => root.render(React.createElement(Probe, { server })));
  const a = { id: 1, name: 'A' }, b = { id: 1, name: 'B' }, created = { id: 2, name: '새 봇' };
  await render('server-A');
  const old = svc, oldListener = listener, oldTell = tell;
  assert.deepEqual(svc.autoAsks, waits);
  waits = [];
  await act(async () => oldListener({ type: 'svc.changed', botId: 1 }));
  await render('server-B');
  assert.deepEqual([subscriptions, removals, svc.bots], [2, 1, null]);
  await act(async () => { old.addBot(a); oldListener({ type: 'svc.changed', botId: 1 }); oldTell(old.autoAsks); lists[0].resolve([a]); details[0].resolve(a); });
  assert.equal(details.length, 1);
  assert.deepEqual(svc.autoAsks, [], '다른 서버의 물음은 보이지 않아요');
  await act(async () => tell(old.autoAsks));
  assert.deepEqual(svc.autoAsks, old.autoAsks);
  assert.equal(svc.bots, null);
  await act(async () => lists[1].resolve([b]));
  assert.deepEqual(svc.bots, [b]);
  const reloading = svc.reload();
  await act(async () => svc.addBot(created));
  await act(async () => lists[2].resolve([b])); // 만든 봇이 없던 시점의 목록
  assert.deepEqual(svc.bots, [b, created]);
  await act(async () => { lists[3].resolve([b, created]); await reloading; });
  const sameAccount = svc;
  gen.current++;
  assert.equal(sameAccount.isCurrent(), false);
  await render('server-B');
  await act(async () => sameAccount.addBot(a));
  assert.deepEqual([subscriptions, removals, svc.bots], [3, 2, null]);
});

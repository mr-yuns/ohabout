// 서비스 봇 v2 6단계(나) 폰 남은 일(5단계 인계 "7단계·그 뒤"):
//   · "내 확인 필요" 카드에 "3분 전"(Mac 이 실은 만든 시각, 목업 31)
//   · 실행 시트 [단계 기록 보기]: 켜진 Mac 에 차례로 물어(실행 Mac 이 아니면 not_host → 다음 Mac) 쪽을 이어 붙임, Mac 이 꺼져 있으면 "실행한 Mac이 꺼져 있어요"
//   · 폰 알림을 누르면: 확인 대기 → 에이전트 탭 › [서비스 봇] 칸 + 그 실행의 승인 시트, 봇 뺌·만료 → 그 봇 자세히, 그 밖 → 채널
//   실제 기기의 알림 누르기(APNs·FCM → pushNotificationActionPerformed)는 기기에서만 확인할 수 있어 여기서는 플러그인 흉내로 봐요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PushFlow, pushTarget } from '../src/bridge/push.js';
import { RemoteAi } from '../src/bridge/remote.js';
import { pushRoute, svcAskFor, SVC_PUSH_KINDS } from '../src/ui/pushRoute.js';
import { RUN_LOG_PARTS_MAX, loadRunLog } from '../src/ui/serviceBots.js';
import { ko } from './support/dict.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const noop = () => {};
const SESSION = 'c'.repeat(24);
const scope = { recipientId: '3', notificationSession: SESSION };

test('알림 값: 서비스 봇 알림은 방이 없어도 받고(종류·봇·실행 번호), 모르는 종류·모양이 틀린 값은 버려요', () => {
  assert.deepEqual(pushTarget({ ...scope, kind: 'svc_needs_owner', botId: '7', runId: '12', roomId: '50' }),
    { roomId: 50, recipientId: 3, notificationSession: SESSION, messageId: null, threadId: null, kind: 'svc_needs_owner', botId: 7, runId: 12 });
  assert.deepEqual(pushTarget({ ...scope, kind: 'svc_run_expired', botId: '7' }), { roomId: null, recipientId: 3, notificationSession: SESSION, messageId: null, threadId: null, kind: 'svc_run_expired', botId: 7, runId: null });
  assert.equal(pushTarget({ ...scope, kind: 'mention' }), null, '방 알림인데 방이 없음');
  assert.equal(pushTarget({ ...scope, kind: 'svc_hack', botId: '7' }), null);
  assert.equal(pushTarget({ kind: 'svc_run_expired', botId: '7' }), null, '받는 사람·세션이 없으면 버림');
  assert.equal(pushTarget({ ...scope, kind: 'svc_run_expired', botId: '-1' }).botId, null);
  // 방 알림은 그대로(스레드·글 위치)
  assert.deepEqual(pushTarget({ ...scope, kind: 'mention', roomId: '5', messageId: '9', threadId: '8' }), { roomId: 5, recipientId: 3, notificationSession: SESSION, messageId: 9, threadId: 8 });
});

test('갈 곳: 확인 대기 → 서비스 봇 칸 + 승인 시트, 뺌·만료 → 그 봇 자세히(번호가 없으면 칸), 그 밖 → 채널', () => {
  assert.deepEqual(pushRoute({ kind: 'svc_needs_owner', botId: 7, runId: 12, roomId: 50 }), { to: 'svcAsk', botId: 7, runId: 12 });
  assert.deepEqual(pushRoute({ kind: 'svc_bot_removed', botId: 7, roomId: 50 }), { to: 'svcBot', botId: 7 });
  assert.deepEqual(pushRoute({ kind: 'svc_run_expired', botId: 7 }), { to: 'svcBot', botId: 7 });
  assert.deepEqual(pushRoute({ kind: 'svc_run_expired', botId: null }), { to: 'svc' });
  assert.deepEqual(pushRoute({ roomId: 5, messageId: 9, threadId: 8 }), { to: 'room', roomId: 5, threadId: 8, focusId: 9 });
  assert.equal(pushRoute(null), null);
  assert.equal(pushRoute({ roomId: null }), null);
  // 서버가 보내는 서비스 봇 알림 종류와 짝(서버 PUSH_KINDS, 문구는 사전 push.*)
  const server = read('../../server/src/server.js');
  const dict = read('../../server/src/i18n/ko/push.mjs');
  for (const k of SVC_PUSH_KINDS) {
    assert.match(server, /const PUSH_KINDS = Object\.keys\(koPush\)/); // 종류는 한국어 push 사전의 키에서 와요
    assert.match(dict, new RegExp(`  ${k}: `), k);
  }
});

test('알림이 가리킨 확인 찾기: 실행 번호가 있으면 그 실행, 예전 알림은 같은 봇만 확인', () => {
  const list = [{ id: 'x', tool: 'Bash' }, { id: 'a', svcBot: { botId: 7, runId: 11 } }, { id: 'b', svcBot: { botId: 7, runId: 12 } }];
  assert.equal(svcAskFor(list, { botId: 7, runId: 12 }).id, 'b');
  assert.equal(svcAskFor(list, { botId: 7, runId: 99 }), null);
  assert.equal(svcAskFor(list, { botId: 8, runId: 12 }), null);
  assert.equal(svcAskFor(list, { botId: 7 }).id, 'a');
  assert.equal(svcAskFor(list, { botId: 8, runId: 99 }), null);
  assert.equal(svcAskFor(undefined, { botId: 7 }), null);
});

test('플러그인 흉내: 알림을 누르면(tap) 서비스 봇 알림도 onOpen 으로 넘어가요', async () => {
  const listeners = {};
  const plugin = { addListener: async (ev, fn) => { listeners[ev] = fn; } };
  const opened = [];
  const flow = new PushFlow({ plugin, platform: 'ios', enabled: true, onOpen: (t) => opened.push(t) });
  await flow.listen();
  listeners.pushNotificationActionPerformed({ actionId: 'tap', notification: { data: { ...scope, kind: 'svc_needs_owner', botId: '7', runId: '12' } } });
  listeners.pushNotificationActionPerformed({ actionId: 'other', notification: { data: { ...scope, kind: 'svc_run_expired', botId: '7' } } });
  assert.equal(opened.length, 1);
  assert.deepEqual(pushRoute(opened[0]), { to: 'svcAsk', botId: 7, runId: 12 });
});

test('폰 앱 연결: 알림 갈 곳으로 탭·칸을 바꾸고, 승인 목록이 오면 그 시트를 열어요', () => {
  const app = read('../src/ui/MobileApp.jsx');
  assert.match(app, /const r = pushRoute\(t\);/);
  assert.match(app, /if \(r\.to === 'svcBot'\) return setStack\(\[HOME, entry\('svcBot', \{ botId: r\.botId \}\)\]\);/);
  assert.match(app, /setTabReq\(\(q\) => \(\{ tab: 'ai', seg: 'svc'/);
  assert.match(app, /refreshApprovals\(\)\.then\(\(items\) =>/);
  assert.match(app, /const hit = svcAskFor\(items, r\);/);
  assert.match(app, /openApproval\(hit\.id, \{ fallback: false \}\)/);
  assert.match(read('../src/ui/Tabs.jsx'), /segReq=\{c\.tabReq\}/);
  assert.match(read('../src/ui/HomeAi.jsx'), /useEffect\(\(\) => \{ if \(segReq\?\.seg\)/);
});

// 실행 기록: Mac 흉내(쪽 나누기는 Mac 시험 app/test/svcRemoteLog.test.mjs)
function fakeRemote(macs, answer) {
  const calls = [];
  return { calls, macs, svcBots: { runLog: async (sid, botId, runId, part) => { calls.push([sid, part]); return answer(sid, part); } } };
}
const notHost = () => { throw Object.assign(new Error('아님'), { code: 'not_host' }); };

test('실행 기록 받기: 켜진 Mac 이 없으면 "실행한 Mac이 꺼져 있어요"', async () => {
  assert.deepEqual(await loadRunLog(fakeRemote([{ sid: 'm1', online: false }], notHost), 7, 12), { offline: true });
  assert.deepEqual(await loadRunLog({ macs: [] }, 7, 12), { offline: true });
  assert.match(ko('mobile.svc.logOffline'), /^실행한 Mac이 꺼져 있어요/);
});

test('실행 기록 받기: 실행 Mac 이 아니면 다음 켜진 Mac, 거기서 쪽을 차례로 받아 이어 붙여요', async () => {
  const r = fakeRemote([{ sid: 'm1', online: true }, { sid: 'm2', online: true }], (sid, part) => {
    if (sid === 'm1') return notHost();
    return part === 0 ? { log: { steps: ['읽기', '시험'], textLength: 6 }, parts: 3 } : { text: part === 1 ? '첫 쪽' : '둘째' };
  });
  const out = await loadRunLog(r, 7, 12);
  assert.deepEqual(out.log.steps, ['읽기', '시험']);
  assert.equal(out.log.text, '첫 쪽둘째');
  assert.equal(out.log.cut, undefined);
  assert.deepEqual(r.calls, [['m1', 0], ['m2', 0], ['m2', 1], ['m2', 2]]);
});

test('실행 기록 받기: 실행 Mac 에 기록이 없으면 none, 모든 켜진 Mac 이 실행 Mac 이 아니면 offline, 다른 오류는 그대로', async () => {
  assert.deepEqual(await loadRunLog(fakeRemote([{ sid: 'm1', online: true }], () => ({ log: null, parts: 0 })), 7, 12), { none: true });
  assert.match(ko('mobile.svc.logNone'), /단계 기록이 남아 있지 않아요/);
  assert.deepEqual(await loadRunLog(fakeRemote([{ sid: 'm1', online: true }], notHost), 7, 12), { offline: true });
  await assert.rejects(loadRunLog(fakeRemote([{ sid: 'm1', online: true }], () => { throw Object.assign(new Error('끊김'), { code: 'locked' }); }), 7, 12), /끊김/);
});

test('실행 기록 받기: 쪽이 너무 많으면 RUN_LOG_PARTS_MAX 쪽까지만 받고 cut', async () => {
  const r = fakeRemote([{ sid: 'm1', online: true }], (sid, part) => (part === 0 ? { log: { steps: [] }, parts: 50 } : { text: 'x' }));
  const out = await loadRunLog(r, 7, 12);
  assert.equal(out.log.cut, true);
  assert.equal(out.log.text.length, RUN_LOG_PARTS_MAX - 1);
});

test('원격: requestTo 는 정한 켜진 Mac 에만 보내고, 꺼져 있으면 offline', async () => {
  const sent = [];
  const e2ee = await import('@core/e2ee.mjs');
  const pair = e2ee.generateKeyPair();
  const remote = new RemoteAi({ send: (m) => { sent.push(m); return true; }, me: () => ({ userId: 3, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() }), timeoutMs: 50 });
  remote.macs = [{ sid: 'd'.repeat(24), online: true }, { sid: 'e'.repeat(24), online: false }];
  await assert.rejects(remote.svcBots.runLog('e'.repeat(24), 7, 12), (e) => e.code === 'offline');
  await assert.rejects(remote.svcBots.runLog('d'.repeat(24), 7, 12, 1), (e) => e.code === 'timeout');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].toSid, 'd'.repeat(24));
});

test('화면: 확인 카드에 "3분 전", 실행 시트에 [단계 기록 보기]', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { AskCard, RunSheet } = await server.ssrLoadModule('/src/ui/ServiceBots.jsx');
    const { ApprovalContext } = await server.ssrLoadModule('/src/ui/Approvals.jsx');
    const bash = { id: 'a2', kind: 'tool', tool: 'Bash', canRespond: true, scope: { kind: 'room', roomId: 50 }, roomTitle: '배포 준비', detail: 'npm test', svcBot: { botId: 1, botName: 'CI 지킴이', runId: 9 }, createdAt: new Date(Date.now() - 3 * 60e3).toISOString() };
    const wrap = (node) => renderToStaticMarkup(React.createElement(ApprovalContext.Provider, { value: { list: [bash], open: noop, respond: noop } }, node));
    assert.match(wrap(React.createElement(AskCard, { a: bash, where: '배포 준비' })), /배포 준비 · 3분 전/);
    assert.doesNotMatch(wrap(React.createElement(AskCard, { a: { ...bash, createdAt: undefined }, where: '배포 준비' })), /분 전/, '옛 Mac 은 시각 없음');
    const sheet = renderToStaticMarkup(React.createElement(RunSheet, { run: { id: 9, botId: 1, kind: 'mention', state: 'done', roomId: 50 }, bot: { id: 1, name: 'CI 지킴이' }, onClose: noop }));
    assert.match(sheet, /단계 기록 보기/);
  } finally { await server.close(); }
});

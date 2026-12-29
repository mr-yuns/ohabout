// 서비스 봇 실행기 안내(svcBots:notice)가 사용자에게 닿는지: 종류(kind) 붙이기, 알림 줄로 바꾸기, 구독·해제, 주 창에서만 받기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import useServiceBots from '../src/lib/useServiceBots.js';
import { svcNoticeToast } from '../src/lib/svcNotice.js';
import { toastTone, toastMs } from '../src/lib/toast.js';
import { koT } from '../core/i18n/index.mjs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('안내 종류: security 는 경고 톤에 [설정 › 기억 열기], info 는 [봇 홈 열기]', () => {
  assert.deepEqual(svcNoticeToast({ botId: 3, kind: 'security', text: '기억이 바뀌었어요.' }), {
    text: '기억이 바뀌었어요.', tone: 'warning', action: { svc: { botId: 3, tab: 'memory' }, label: '설정 › 기억 열기' },
  });
  assert.deepEqual(svcNoticeToast({ botId: 3, kind: 'info', text: '제안 1개를 남겼어요.' }), {
    text: '제안 1개를 남겼어요.', tone: 'info', action: { svc: { botId: 3, tab: 'home' }, label: '봇 홈 열기' },
  });
  // 종류가 없는 옛 안내는 정보로, 모양이 깨진 안내는 버려요
  assert.equal(svcNoticeToast({ botId: 3, text: '안내' }).tone, 'info');
  for (const bad of [null, {}, { botId: 3, text: '' }, { botId: 'x', text: 'a' }, { text: 'a' }]) assert.equal(svcNoticeToast(bad), null);
  assert.equal(toastTone('warning'), 'warning');
  assert.ok(toastMs('가나다', 'warning') > toastMs('가나다', 'info'));
});

test('실행기: 기억 바뀜·되돌림은 security, 제안은 info 로 보냄', () => {
  const runner = read('electron/serviceBots/runner.mjs');
  const notices = [...runner.matchAll(/this\.emit\('notice', \{[^\n]*\}\);/g)].map((m) => m[0]);
  assert.equal(notices.length, 10);
  const kinds = notices.map((n) => n.match(/kind: '(\w+)'/)?.[1]);
  assert.deepEqual(kinds.sort(), ['info', 'security', 'security', 'security', 'security', 'security', 'security', 'security', 'security', 'security']);
  // 끝내지 못한 실행이 git 설정을 바꿔 놓은 것
  assert.match(notices.find((n) => n.includes('note.blockedConfigChanged')), /kind: 'security'/);
  // 주인 서명이 확인되지 않은 설정·요청으로 안전 모드가 된 실행도 security(사람에게는 할 일만 알려요)
  assert.match(notices.find((n) => n.includes('svc.resaveSettings')), /kind: 'security'/);
  assert.match(notices.find((n) => n.includes('svc.resaveTrigger')), /kind: 'security'/);
  assert.match(notices.find((n) => n.includes('svc.unsignedAsk')), /kind: 'security'/);
  assert.match(koT('notes.local.svc.resaveSettings', { bot: 'x' }), /Mac에서 봇 설정을 한 번 다시 저장해 주세요/);
  // 끊긴 실행이 고쳤을 수도, 주인이 옛 앱에서 고쳤을 수도 있는 성격 글: 두고 알려요
  assert.match(notices.find((n) => n.includes('svc.soulKept')), /kind: 'security'/);
  // 글은 사전 키로(보는 사람 언어로 그림)
  assert.match(notices.find((n) => n.includes('svc.suggested')), /kind: 'info'/);
  assert.match(notices.find((n) => n.includes('svc.memoryChanged')), /kind: 'security'/);
  assert.match(koT('notes.local.svc.suggested', { bot: 'x', n: 2 }), /제안 2개/);
  assert.match(koT('notes.local.svc.memoryChanged', { bot: 'x' }), /기억이 밖에서 온 글을 읽은 뒤/);
});

test('주 창에서만 받음: 별도 창은 서비스 봇 훅을 끄고, 알림 줄이 봇 화면을 엶', () => {
  const app = read('src/App.jsx');
  assert.match(app, /useServiceBots\(config\.windowRoomId \|\| switchingAccount \? null : user,[^\n]*svcNoticeToast\(n\)/);
  assert.match(app, /if \(t\.action\?\.svc\) return openSvc\(t\.action\.svc\);/);
});

test('훅: 안내를 구독해 알림으로 넘기고, 세션이 바뀐 뒤 늦은 안내는 버리고, 사라질 때 해제함', async (t) => {
  const doc = { nodeType: 9, addEventListener() {}, removeEventListener() {}, activeElement: null };
  const view = { document: doc, HTMLIFrameElement: class {} };
  doc.defaultView = view;
  const container = { nodeType: 1, tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: doc, addEventListener() {}, removeEventListener() {} };
  const previousWindow = globalThis.window, previousAct = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.window = view;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(container);
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow;
    if (previousAct === undefined) delete globalThis.IS_REACT_ACT_ENVIRONMENT; else globalThis.IS_REACT_ACT_ENVIRONMENT = previousAct;
  });
  const gen = { current: 1 };
  let handler = null, subs = 0, offs = 0;
  view.room = {
    svcBots: async () => [], svcBot: async () => ({}), svcBotTriggers: async () => [], svcBotRuns: async () => [],
    onSvcBotsNotice: (fn) => { handler = fn; subs++; return () => { offs++; handler = null; }; },
  };
  const got = [];
  const user = { id: 1, features: { serviceBots: true } };
  function Probe({ u }) { useServiceBots(u, 'server-A', gen, (n) => got.push(n)); return null; }
  await act(async () => root.render(React.createElement(Probe, { u: user })));
  assert.equal(subs, 1);
  const n = { botId: 1, kind: 'security', text: '기억이 바뀌었어요.' };
  await act(async () => handler(n));
  assert.deepEqual(got, [n]);
  // 다시 그려도(새 콜백) 구독은 그대로
  await act(async () => root.render(React.createElement(Probe, { u: user })));
  assert.deepEqual([subs, offs], [1, 0]);
  // 로그아웃·계정 바꿈 뒤 늦게 온 안내는 버림
  const late = handler;
  gen.current++;
  late({ botId: 1, kind: 'info', text: '늦은 안내' });
  assert.equal(got.length, 1);
  // 서비스 봇을 끈 계정·별도 창(user=null)이면 구독하지 않고, 사라질 때 해제
  await act(async () => root.render(React.createElement(Probe, { u: null })));
  assert.equal(offs, 1);
  assert.equal(subs, 1, 'null 사용자에서는 새 구독 없음');
  await act(async () => root.render(React.createElement(Probe, { u: user })));
  const before = offs;
  await act(async () => root.unmount());
  assert.equal(offs, before + 1);
  assert.equal(handler, null);
});

test('짝 맞춤 시험의 정규식이 `이름: fn =>` 꼴의 preload 항목도 읽음', () => {
  const pre = read('electron/preload.cjs');
  const keys = [...pre.matchAll(/^\s{2}([A-Za-z0-9_]+):\s*(?:\(|[A-Za-z_]\w*\s*=>)/gm)].map((m) => m[1]);
  assert.ok(keys.includes('onSvcBotsNotice'));
  assert.ok(keys.includes('onSvcBotsAsks'));
});

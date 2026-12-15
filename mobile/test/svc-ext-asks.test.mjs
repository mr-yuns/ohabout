// 서비스 봇 v2 PR 8(외부 연결 바탕) 폰 쪽: "내 확인 필요"의 외부 요청(목록 밖 사람의 부르기·고리 한도 멈춤, 설계안 6.2.1·7.8, 목업 36)
//   · 자료: 서버가 봉해 둔 본문을 이 폰 열쇠로 풀어 첫 줄만(SvcStore.loadExtAsks), [이번만 실행]·[늘 허용]·[무시](actExt)
//   · 화면: 카드(질문 한 줄 + [무시] [이번만 실행]) → 시트(남의 글 상자·원본에 단 안내·안전 모드·[무시] [늘 허용] [이번만 실행]), 고리 한도는 [이어서 실행]
//   · 알림: svc_ext_ask 폰 알림을 누르면 그 봇 자세히
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { pushTarget } from '../src/bridge/push.js';
import { pushRoute } from '../src/ui/pushRoute.js';
import { SvcStore } from '../src/ui/serviceBots.js';
import { ko } from './support/dict.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const noop = () => {};
const ASK = { id: 'q'.repeat(22), botId: 3, botName: 'CI 지킴이', provider: 'github', providerLabel: 'GitHub', reason: 'unknown', extUser: { login: 'octocat' }, ref: { label: 'owner/api#42' }, state: 'pending', createdAt: new Date(Date.now() - 23 * 60e3).toISOString(), sealedPayload: 'i1.sealed' };

test('자료: 봉한 본문은 이 폰 열쇠로 풀어 첫 줄만 두고(봉한 값은 버림), 답하면 목록에서 빼고 다시 읽어요', async () => {
  const calls = [];
  const room = {
    api: async (m, p, b) => { calls.push([m, p, b]); if (m === 'GET') return { asks: calls.filter((c) => c[0] === 'POST').length ? [] : [ASK] }; return { queued: true }; },
    openSvcInbox: (body, botId, id) => (body === 'i1.sealed' && botId === 3 && id === ASK.id ? { text: '이 테스트가 왜\n깨지는지 봐 줄래요?' } : null),
  };
  const store = new SvcStore(room);
  await store.loadExtAsks();
  assert.equal(store.state.extAsks.length, 1);
  assert.equal(store.state.extAsks[0].preview, '이 테스트가 왜 깨지는지 봐 줄래요?');
  assert.equal(store.state.extAsks[0].sealedPayload, undefined);
  await store.actExt(ASK.id, 'once');
  assert.deepEqual(calls.find((c) => c[0] === 'POST'), ['POST', `/api/svc-bots/ext-asks/${ASK.id}`, { action: 'once' }]);
  assert.deepEqual(store.state.extAsks, []);
  // 외부 연결을 끈 서버(404)는 빈 목록
  const off = new SvcStore({ api: async () => { throw Object.assign(new Error('x'), { status: 404 }); } });
  await off.loadExtAsks();
  assert.deepEqual(off.state.extAsks, []);
});

test('외부 요청을 갱신하지 못하면 이전 목록을 지키고, 재시도 성공으로 받은 빈 목록만 표시해요', async () => {
  let answer = [ASK];
  const store = new SvcStore({ api: async () => {
    if (answer instanceof Error) throw answer;
    return { asks: answer };
  } });
  await store.loadExtAsks();
  answer = Object.assign(new Error('연결 실패'), { status: 503 });
  await store.loadExtAsks();
  assert.equal(store.state.extAsks[0]?.id, ASK.id);
  assert.ok(store.state.extError);
  answer = [];
  await store.loadExtAsks();
  assert.deepEqual(store.state.extAsks, []);
  assert.equal(store.state.extError, '');
});

test('one pending decision per request, including conflicting actions, and a failed decision can be retried', async () => {
  let rejectPost, sends = 0;
  const store = new SvcStore({ api: async (method) => {
    if (method !== 'POST') return { asks: [] };
    sends++;
    if (sends === 1) return new Promise((_, reject) => { rejectPost = reject; });
  } });
  const first = store.actExt(ASK.id, 'ignore');
  assert.equal(await store.actExt(ASK.id, 'once'), false);
  assert.equal(sends, 1);
  rejectPost(new Error('offline'));
  await assert.rejects(first, /offline/);
  assert.equal(await store.actExt(ASK.id, 'once'), true);
  assert.equal(sends, 2);
});

test('폰 알림: svc_ext_ask 는 방 없이 받고 그 봇 자세히로', () => {
  const t = pushTarget({ recipientId: '3', notificationSession: 'c'.repeat(24), kind: 'svc_ext_ask', botId: '3' });
  assert.equal(t.kind, 'svc_ext_ask');
  assert.deepEqual(pushRoute(t), { to: 'svcBot', botId: 3 });
});

test('화면: 외부 요청 카드·시트(목업 36), 고리 한도, 기다림이 끝난 것', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { ExtAskCard, ExtAskSheet } = await server.ssrLoadModule('/src/ui/ServiceBots.jsx');
    const a = { ...ASK, preview: '이 테스트가 왜 깨지는지 봐 줄래요?' };
    const card = renderToStaticMarkup(React.createElement(ExtAskCard, { a, onOpen: noop, onAct: noop }));
    assert.match(card, /@octocat 님이 ‘CI 지킴이’를 불렀어요/);
    assert.equal(card.split('GitHub owner/api#42').length - 1, 1);
    assert.match(card, /GitHub owner\/api#42 · 23분 전/);
    assert.match(card, />무시<[\s\S]*>이번만 승인</);
    const sheet = renderToStaticMarkup(React.createElement(ExtAskSheet, { a, onAct: noop, onClose: noop }));
    assert.match(sheet, /외부 요청/);
    assert.match(sheet, /남의 글 · 지시가 아닌 자료로 넣어요/);
    assert.match(sheet, /이 테스트가 왜 깨지는지 봐 줄래요\?/);
    assert.match(sheet, /GitHub에 단 안내/);
    assert.match(sheet, /안전 모드\(읽기 전용\)로 시작/);
    assert.match(sheet, /24시간 뒤 사라져요\. 7일 안에는 다시 보내기로/);
    assert.match(sheet, />무시<[\s\S]*>항상 승인<[\s\S]*>이번만 승인</);
    const loop = renderToStaticMarkup(React.createElement(ExtAskSheet, { a: { ...a, reason: 'loop' }, onAct: noop, onClose: noop }));
    assert.match(loop, /고리 한도에서 멈춘 요청/);
    assert.doesNotMatch(loop, /항상 승인/);
    assert.match(loop, />이어서 실행</);
    assert.match(renderToStaticMarkup(React.createElement(ExtAskCard, { a: { ...a, state: 'expired' }, onOpen: noop, onAct: noop })), /7일 안에 다시 보낼 수 있어요[\s\S]*다시 보내기/);
  } finally { await server.close(); }
});

test('설정 › 연결(폰): 보기와 [끊기]만, 외부 연결을 켠 서버에서만 설정 목록에', async () => {
  const me = readFileSync(new URL('../src/ui/Me.jsx', import.meta.url), 'utf8');
  assert.match(me, /user\?\.features\?\.svcBotConnectors === true \|\| room\?\.remote \? <NavRow icon="Link" tone="mono" title=\{t\('settings\.nav\.connections'\)\} onClick=\{\(\) => onGo\('settings\.connections'\)\} \/> : null/);
  assert.match(readFileSync(new URL('../src/ui/routes.jsx', import.meta.url), 'utf8'), /'settings\.connections': \(p, c\) => <SvcConnectionsPage room=\{c\.room\}/);
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { ConnectionsPage } = await server.ssrLoadModule('/src/ui/ServiceBots.jsx');
    const html = renderToStaticMarkup(React.createElement(ConnectionsPage, { room: { api: async () => ({}) }, onBack: noop }));
    assert.match(html, /<h1[^>]*>연결<\/h1>|연결/);
    assert.match(html, /불러오는 중/);
    const src = readFileSync(new URL('../src/ui/ServiceBots.jsx', import.meta.url), 'utf8');
    assert.match(src, /room\.api\('DELETE', `\/api\/svc-connect\/connections\/\$\{c\.id\}`\)/);
    assert.match(src, /mobile\.svc\.connMacNote/);
    assert.equal(ko('mobile.svc.connMacNote'), '서비스 연결과 외부 계정 연결은 Mac에서 해요.');
  } finally { await server.close(); }
});

test('연결: 칸·봇 자세히의 확인 필요에 외부 요청, 에이전트 탭 배지 수에 더함, 다리의 풀기', () => {
  const ui = readFileSync(new URL('../src/ui/ServiceBots.jsx', import.meta.url), 'utf8');
  assert.match(ui, /\{ext\.map\(\(a\) => <ExtAskCard key=\{a\.id\} a=\{a\} onOpen=\{setExtOpen\} onAct=\{extAct\} toast=\{toast\} \/>\)\}/);
  assert.match(ui, /\{botExt\.map\(\(a\) => <ExtAskCard/);
  assert.match(readFileSync(new URL('../src/ui/HomeAi.jsx', import.meta.url), 'utf8'), /needCount\(approvals\.list, svcSnap\)/);
  assert.match(readFileSync(new URL('../src/ui/serviceBots.js', import.meta.url), 'utf8'), /\(snap\?\.extAsks \|\| \[\]\)\.filter\(\(a\) => a\.state === 'pending'\)\.length/);
  assert.match(readFileSync(new URL('../src/bridge/session.js', import.meta.url), 'utf8'), /openSvcInbox\(body, botId, inboxId\) \{[\s\S]*openInbox\(body, me, \{ botId, inboxId \}\)/);
});

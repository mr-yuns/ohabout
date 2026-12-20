// 폰에는 서비스 봇이 없어요(결정 D2): 화면·경로·멘션·확인은 모두 Mac 에서, 폰은 채널에 올라온 봇 글만 그려요.
//   알림(svc_*)은 방이 실려 왔으면 그 방, 없으면 홈으로. 설정에는 에이전트 연결(보기만)만 남아요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { pushTarget } from '../src/bridge/push.js';
import { pushRoute, SVC_PUSH_KINDS } from '../src/ui/pushRoute.js';
import { mentionChoices, messageRequest } from '../src/ui/roomDraft.js';
import { roomSheetItems } from '../src/ui/rowActions.js';
import { MobileRoom } from '../src/bridge/session.js';
import { memoryBackends, memoryPrefs, memorySecure } from './support/fakes.mjs';
import { e2ee } from '@core/index.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const noop = () => {};
const SESSION = 'a'.repeat(24);

test('알림: 서비스 봇 알림은 방이 있으면 그 방, 없으면 홈(서비스 봇 화면이 없어요)', () => {
  for (const kind of SVC_PUSH_KINDS) {
    const t = pushTarget({ kind, recipientId: 3, notificationSession: SESSION, botId: 7, runId: 12 });
    assert.deepEqual(t, { roomId: null, recipientId: 3, notificationSession: SESSION, messageId: null, threadId: null, kind });
    assert.deepEqual(pushRoute(t), { to: 'home' });
  }
  assert.deepEqual(pushRoute({ kind: 'svc_needs_owner', roomId: 50, messageId: 9 }), { to: 'room', roomId: 50, threadId: null, focusId: 9 });
  assert.deepEqual(pushRoute({ roomId: 5, messageId: 9, threadId: 8 }), { to: 'room', roomId: 5, threadId: 8, focusId: 9 });
  assert.equal(pushRoute({ kind: 'other' }), null);
  assert.equal(pushRoute(null), null);
  assert.equal(pushTarget({ kind: 'other', recipientId: 3, notificationSession: SESSION }), null, '방도 없고 서비스 봇 알림도 아니면 버려요');
  const app = read('../src/ui/MobileApp.jsx');
  assert.match(app, /if \(r\.to === 'room'\) return openRoom\(r\.roomId, /);
  assert.match(app, /setStack\(\[HOME\]\);\n\s*setTabReq\(\(q\) => \(\{ tab: 'home', /);
});

test('화면·경로: 서비스 봇 화면·대기 목록·연결 페이지가 없고, 설정에는 에이전트 연결(보기만)만', () => {
  for (const gone of ['ServiceBots.jsx', 'ServiceBotsSettings.jsx', 'BotChat.jsx', 'serviceBots.js', 'serviceBots.css']) {
    assert.equal(existsSync(new URL(`../src/ui/${gone}`, import.meta.url)), false, gone);
  }
  const routes = read('../src/ui/routes.jsx');
  assert.doesNotMatch(routes, /svcBots:|svcQueue:|svcBot:|'settings\.connections'|svcOn=/);
  assert.match(routes, /'settings\.agents': \(p, c\) => <AgentConnectionsPage room=\{c\.room\} user=\{c\.user\} shared=\{c\.shared\} toast=\{c\.toast\} onBack=\{c\.back\} onConsent=\{\(\) => c\.go\('settings\.aiPermissions'\)\} \/>/);
  const me = read('../src/ui/Me.jsx');
  assert.match(me, /<NavRow icon="Link" tone="mono" title=\{t\('settings\.nav\.ai'\)\} onClick=\{\(\) => onGo\('settings\.agents'\)\} \/>/);
  assert.doesNotMatch(me, /svcBotConnectors/);
  const tabs = read('../src/ui/HomeAi.jsx');
  assert.doesNotMatch(tabs, /AgentSeg|SvcPane|svcOn|onSvcBot/);
  const home = read('../src/ui/Home.jsx');
  assert.doesNotMatch(home, /HomeSvcSection|svcbot/);
});

test('방: ⋯ 시트에 서비스 봇 항목이 없고, 방 정보에 서비스 봇 줄이 없어요', () => {
  const me = { id: 1 };
  const items = roomSheetItems({ id: 5, title: '배포', joined: true, role: 'owner' }, me, { surface: 'header' });
  assert.ok(!items.some((x) => x.id === 'svcBots'));
  assert.doesNotMatch(read('../src/ui/RoomDetails.jsx'), /RoomSvcSection|focus/);
  assert.doesNotMatch(read('../src/ui/RoomScreen.jsx'), /SvcRoomContext|useRoomSvc|svcBots/);
  assert.doesNotMatch(read('../src/ui/RowActions.jsx'), /SvcRoomContext|useRoomSvc|svcOn/);
});

test('멘션: 후보에 서비스 봇이 없고 보낼 때 meta.svcMentions 를 붙이지 않아요', () => {
  const members = [{ userId: 1, name: '나' }, { userId: 2, name: 'CI 지킴이' }];
  assert.deepEqual(mentionChoices(members, 1, 'CI').map((m) => m.userId), [2], '사람만');
  const req = messageRequest({ text: '@CI 지킴이 봐 줘', rawText: '@CI 지킴이 봐 줘' }, { members, meId: 1 });
  assert.equal(req.meta?.svcMentions, undefined);
  assert.doesNotMatch(read('../src/ui/Composer.jsx'), /SvcPick|svcBots|m\.svcBot/);
});

test('봇 호출 동의: 내 봇·남의 봇만 묻고, 예전에 남긴 서비스 봇 호출은 거절해요', async () => {
  const room = new MobileRoom({ secure: memorySecure(), prefs: memoryPrefs(), openBackend: (n) => memoryBackends().open(n), dropBackend: noop, fetch: async () => { throw new Error('no net'); }, WebSocket: class {} });
  room.vault.me = { userId: 7, ...e2ee.generateKeyPair(), ...e2ee.generateSignKeyPair() };
  room.user = { id: 7 };
  room.api = async () => assert.fail('서비스 봇 설정을 읽지 않아요');
  const opts = { roomId: 12, userId: 7, meta: { aiMentions: [7, 8] }, members: [{ userId: 7, ai: 'codex' }, { userId: 8, ai: 'claude' }] };
  await assert.rejects(room.authorizeBotCalls(opts), { code: 'consent_required' });
  room.conn.connected = true;
  room.requestAiConsent = async (grants) => {
    assert.deepEqual(grants, [{ provider: 'codex', scope: 'bot', roomId: 12, version: 1 }, { provider: 'claude', scope: 'bot', roomId: 12, version: 1 }]);
    return true;
  };
  await room.authorizeBotCalls(opts);
  await assert.rejects(room.authorizeBotCalls({ ...opts, meta: { aiMentions: [7], svcMentions: [3] } }), { code: 'unknown_ai_provider' });
  room.requestAiConsent = async () => { room.epoch++; return true; };
  await assert.rejects(room.authorizeBotCalls(opts), { code: 'consent_changed' });
  for (const gone of ['svcAsk', 'svcSaveSettings', 'svcSaveTriggerText', 'openSvcSealed', 'openSvcInbox', 'authorizeService']) assert.equal(typeof room[gone], 'undefined', gone);
});

test('채널 진행 카드: 이름 줄은 봇 이름 + "서비스 봇" + 주인 + 요청한 사람, 상태만 보이고 단추는 없어요', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const Message = (await server.ssrLoadModule('/src/ui/Message.jsx')).default;
    const people = new Map([[1, { userId: 1, name: '나주인' }], [2, { userId: 2, name: '이동료' }]]);
    const base = { id: 70, roomId: 50, kind: 'chat', authorId: 1, authorName: '나주인', authorIsAi: true, editedAt: '2026-12-02T00:01:00Z', createdAt: '2026-12-02T00:00:00Z', reactions: [],
      meta: { svcBot: { id: 1, name: 'CI 지킴이', run: 9 }, svcAskedBy: 2 } };
    const draw = (m) => renderToStaticMarkup(React.createElement(Message, { m, room: {}, roomId: 50, me: { id: 1, name: '나주인' }, names: [], byId: new Map(), people, onMenu: noop, onReply: noop, onThread: noop, onReact: noop, onFile: noop }));
    const wait = draw({ ...base, body: '🟠 주인의 확인을 기다려요 · 서비스 봇 PC 작업' });
    assert.match(wait, /class="msg-author">CI 지킴이</);
    assert.ok(wait.includes('svc-tag">서비스 봇') && wait.includes('나주인 님') && wait.includes('이동료님의 요청'));
    assert.ok(!wait.includes('수정됨'), '실행 Mac 이 고쳐 가는 카드라 수정됨을 보이지 않아요');
    assert.ok(wait.includes('주인의 확인을 기다려요') && wait.includes('기한 없음'));
    assert.doesNotMatch(wait, /svc-card-btns|>(승인|거절|허용)<\/button>/, '허용·거절은 Mac 에서');
    const done = draw({ ...base, body: '고쳤어요\n\n— PR #128 https://github.com/o/r/pull/128 · 파일 4개 바뀜 · 6분' });
    assert.match(done, /<a class="svc-chip acc" href="https:\/\/github.com\/o\/r\/pull\/128"[^>]*>PR #128<\/a>/);
    assert.ok(done.includes('파일 4개 바뀜') && !done.includes('— PR'));
  } finally { await server.close(); }
});

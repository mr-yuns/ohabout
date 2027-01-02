// 폰의 서비스 봇(D-41)에 없는 것: 만들기·지우기·사진·폴더·저장소·연결·실행 Mac 옮기기는 모두 Mac 에서만 해요.
//   폰은 보기·글 보내기·지금 하기·멈추기·승인·확인할 것에 답하기(화면: test/svc-bots.test.mjs)와 채널에서 @ 로 부르기(test/svc-mention.test.mjs),
//   그리고 봇 설정·자동 실행 켜고 끄기·기억 보기(WP10, 2027-01-02 소유자 결정)를 해요. 바꾸는 것은 모두 내 Mac 에 부탁해요(서버에 직접 쓰지 않음).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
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
import { koT } from '@core/i18n/index.mjs';
import { calledRows } from '@app/lib/botConsent.js';

const here = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const noop = () => {};
const SESSION = 'a'.repeat(24);

test('알림: 확인 기다림·끝내지 못한 일·멈춘 되풀이는 그 봇 화면(그 일·그 Mac·자동 실행까지), 그 밖은 방이 있으면 그 방, 없으면 홈', () => {
  const base = { recipientId: 3, notificationSession: SESSION };
  for (const kind of SVC_PUSH_KINDS) {
    const t = pushTarget({ kind, ...base, botId: '7', runId: '12', roomId: 50, mac: 'b'.repeat(24) });
    assert.deepEqual(t, { roomId: 50, ...base, messageId: null, threadId: null, kind, botId: 7, runId: 12, mac: 'b'.repeat(24) });
    const bot = ['svc_needs_owner', 'svc_run_expired', 'svc_schedule_broken'].includes(kind);
    assert.deepEqual(pushRoute(t), bot ? { to: 'svcBot', botId: 7, runId: 12, mac: 'b'.repeat(24), autos: kind === 'svc_schedule_broken' } : { to: 'room', roomId: 50, threadId: null, focusId: null }, kind);
    assert.deepEqual(pushRoute(pushTarget({ kind, ...base })), { to: 'home' }, '어느 봇인지도 방도 모르면 홈');
  }
  assert.deepEqual(pushRoute(pushTarget({ kind: 'svc_needs_owner', ...base, botId: 7, runId: 'x', mac: '../a' })), { to: 'svcBot', botId: 7, runId: 0, mac: '', autos: false }, '모양이 틀린 값은 버려요');
  for (const botId of ['7x', -1, 0, null, {}]) assert.ok(!('botId' in pushTarget({ kind: 'svc_needs_owner', ...base, botId })), '번호가 아닌 값은 싣지 않아요');
  assert.deepEqual(pushRoute({ roomId: 5, messageId: 9, threadId: 8, botId: 7 }), { to: 'room', roomId: 5, threadId: 8, focusId: 9 }, '봇 알림이 아니면 봇 번호를 보지 않아요');
  assert.equal(pushRoute({ kind: 'other' }), null);
  assert.equal(pushRoute(null), null);
  assert.equal(pushTarget({ kind: 'other', ...base }), null, '방도 없고 서비스 봇 알림도 아니면 버려요');
  const app = read('../src/ui/MobileApp.jsx');
  assert.match(app, /if \(r\.to === 'room'\) return openRoom\(r\.roomId, /);
  assert.match(app, /if \(r\.to === 'svcBot'\) \{ setNav\(\(n\) => openIn\(n, 'svc', \[entry\('svcBot\.chat', \{ botId: r\.botId, name: '', push: \{ runId: r\.runId, mac: r\.mac, autos: r\.autos \} \}\)\]\)\); return undefined; \}/);
  assert.match(app, /const doing = stack\.findLast\(\(v\) => v\.kind === 'homeAi\.chat' \|\| v\.kind === 'svcBot\.chat'\);/, '봇 화면을 나가면 알림이 잠깐 바꾼 Mac 을 되돌려요');
  assert.match(app, /setNav\(\(n\) => openIn\(n, n\.tab, \[\]\)\);/, '홈 = 지금 탭의 목록');
});

test('폰에는 서비스 봇을 만들거나 지우는 화면·요청이 없어요: 봇 화면 하나(보기·시키기·설정 시트)뿐, 바꾸는 것은 Mac 에 부탁해요', () => {
  for (const gone of ['ServiceBots.jsx', 'ServiceBotsSettings.jsx', 'BotChat.jsx', 'serviceBots.js', 'serviceBots.css']) {
    assert.equal(existsSync(new URL(`../src/ui/${gone}`, import.meta.url)), false, gone);
  }
  const routes = read('../src/ui/routes.jsx');
  assert.deepEqual(routes.match(/'?svc[\w.]*'?: \(p, c\)/g), ["'svcBot.chat': (p, c)"], '봇 화면은 하나');
  assert.doesNotMatch(routes, /'settings\.connections'/);
  assert.match(routes, /'settings\.agents': \(p, c\) => <AgentConnectionsPage room=\{c\.room\} user=\{c\.user\} shared=\{c\.shared\} toast=\{c\.toast\} onBack=\{c\.back\} onConsent=\{\(\) => c\.go\('settings\.aiPermissions'\)\} \/>/);
  const me = read('../src/ui/Me.jsx');
  assert.match(me, /<NavRow icon="Link" tone="mono" title=\{t\('settings\.nav\.ai'\)\} onClick=\{\(\) => onGo\('settings\.agents'\)\} \/>/);
  assert.doesNotMatch(me, /svcBotConnectors/);
  // Mac 에 보내는 요청은 이것뿐이고(만들기·항상 승인은 없음. 실행 기록 읽기·[다시 하기]·기억 정리 [되돌리기]·설정 제안 적용·설정·자동 실행·둘러보기 제안·[다시 보내기]·기억 보기는 Mac 봇 화면과 같게), 서버의 서비스 봇 경로는 읽기만 해요
  const bridge = read('../src/bridge/remote.js');
  assert.deepEqual([...new Set(bridge.match(/request\('svcBots\.\w+'/g))].sort(), ['applySetup', 'ask', 'cancel', 'extAct', 'list', 'memory', 'memoryOk', 'noSend', 'open', 'resendReply', 'retry', 'retryRun', 'revertUpkeep', 'runLog', 'runNow', 'settings', 'suggest', 'todo', 'trigger'].map((x) => `request('svcBots.${x}'`));
  const ui = readdirSync(new URL('../src/ui/', import.meta.url)).filter((f) => /\.jsx?$/.test(f)).map((f) => read(`../src/ui/${f}`)).join('\n');
  const calls = ui.match(/'\w+', [`'][^`']*svc-bots[^`']*[`']/g);
  assert.ok(calls.length && calls.every((x) => x.startsWith("'GET', ")), calls.join(' '));
  assert.doesNotMatch(read('../src/ui/Home.jsx'), /HomeSvcSection|svcbot/);
});

test('방: ⋯ 시트에 서비스 봇 항목이 없고, 방 정보에 서비스 봇 줄이 없어요', () => {
  const me = { id: 1 };
  const items = roomSheetItems({ id: 5, title: '배포', joined: true, role: 'owner' }, me, { surface: 'header' });
  assert.ok(!items.some((x) => x.id === 'svcBots'));
  assert.doesNotMatch(read('../src/ui/RoomDetails.jsx'), /RoomSvcSection|focus/);
  assert.doesNotMatch(read('../src/ui/RoomScreen.jsx'), /SvcRoomContext|useRoomSvc|svcBots/);
  assert.doesNotMatch(read('../src/ui/RowActions.jsx'), /SvcRoomContext|useRoomSvc|svcOn/);
});

test('멘션: 이 채널에 둔 봇이 없으면 사람만 후보이고, 같은 이름의 사람을 봇으로 부르지 않아요', () => {
  const members = [{ userId: 1, name: '나' }, { userId: 2, name: 'CI 지킴이' }];
  assert.deepEqual(mentionChoices(members, 1, 'CI').map((m) => m.userId), [2], '사람만');
  const req = messageRequest({ text: '@CI 지킴이 봐 줘', rawText: '@CI 지킴이 봐 줘' }, { members, meId: 1 });
  assert.deepEqual([req.mentions, req.meta?.svcMentions], [[2], undefined]);
});

test('봇 호출 동의: 내 봇·남의 봇을 묻고, 서비스 봇은 서버가 알려 준 플랫폼으로 물어요(모르면 보내지 않아요)', async () => {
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
  assert.equal(await room.authorizeBotCalls(opts), opts.meta);
  const yes = room.requestAiConsent;
  // 보내는 글에서 한 봇만 거절하면 그 봇만 빠져요. 다시 부르기(how 없이)는 빼고 보낼 글이 없어요
  room.requestAiConsent = async (grants, { post }) => (post ? { without: [grants[1]] } : false);
  assert.deepEqual(await room.authorizeBotCalls({ ...opts, meta: { ...opts.meta, replyTo: 4 }, how: 'send' }), { replyTo: 4, aiMentions: [7] });
  room.requestAiConsent = async () => false;
  await assert.rejects(room.authorizeBotCalls(opts), { code: 'consent_declined' }, '내가 취소했으면 연결 문제가 아니에요(PA5-41)');
  room.requestAiConsent = yes;
  // 서비스 봇(S2B-28): 봇 설정은 읽지 않고, 부를 수 있는 봇에 서버가 붙여 준 이름만 봐요. 내 봇도 남의 봇도 같아요
  const svc = { roomId: 12, userId: 7, meta: { svcMentions: [3, 4] }, members: [] };
  const listed = [{ id: 3, ownerId: 9, ownerName: '이도윤', name: 'CI 지킴이', platform: 'codex' }, { id: 4, ownerId: 7, ownerName: '나주인', name: '내 봇', platform: 'claude' }];
  room.api = async (method, path) => { assert.equal(`${method} ${path}`, 'GET /api/rooms/12/svc-bots'); return { bots: listed }; };
  room.requestAiConsent = async (grants) => {
    assert.deepEqual(grants, [{ provider: 'codex', scope: 'service', roomId: 12, version: 1 }, { provider: 'claude', scope: 'service', roomId: 12, version: 1 }]);
    assert.deepEqual([calledRows(koT, grants[0])[0].text, calledRows(koT, grants[1])], ['이도윤님의 ‘CI 지킴이’', []], '남의 봇이면 누구의 어느 봇인지');
    return true;
  };
  await room.authorizeBotCalls(svc);
  for (const platform of ['', undefined]) { listed[0].platform = platform; await assert.rejects(room.authorizeBotCalls(svc), { code: 'unknown_ai_provider' }); }
  room.api = async () => assert.fail('서비스 봇을 부르지 않으면 읽지 않아요');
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
    assert.ok(wait.includes('주인의 확인을 기다려요') && !wait.includes('기한 없음'));
    assert.doesNotMatch(wait, /svc-card-btns|>(승인|거절|허용)<\/button>/, '허용·거절은 Mac 에서');
    const done = draw({ ...base, body: '고쳤어요\n\n— PR #128 https://github.com/o/r/pull/128 · 파일 4개 바뀜 · 6분' });
    assert.match(done, /<a class="svc-chip acc" href="https:\/\/github.com\/o\/r\/pull\/128"[^>]*><svg[^]*?<\/svg>PR #128<\/a>/, '링크 칩은 Mac 카드처럼 가지 그림과 함께');
    const card = read('../src/ui/SvcMessage.jsx');
    assert.match(card, /<span>\{run\?\.expiresAt \? t\('chat\.msg\.macOffUntil', \{ until: whenText\(run\.expiresAt\) \}\) : t\('chat\.msg\.macOff'\)\}<\/span>/, 'Mac 이 꺼져 기다리는 카드도 Mac 카드와 같은 말(언제까지)');
    assert.match(card, /\{t\('chat\.msg\.goCheck'\)\}<Icon\.Right size=\{11\} \/><\/button>/);
    assert.ok(done.includes('파일 4개 바뀜') && !done.includes('— PR'));
    assert.match(done, /<time class="msg-time">[^<]+ · 6분<\/time>/, '걸린 시간은 시각 옆');
    assert.doesNotMatch(done, /svc-chip">6분/);
    // 그대로 올린 소식은 제목 링크와 둘째 줄로. 긴 주소와 그림 글자는 보이지 않아요
    const posted = draw({ ...base, body: '🔀 owner/web#77 결제 단추 고치기\nseojun 님이 열었어요 · → main\nhttps://github.com/owner/web/pull/77', l10n: { key: 'hooks.hook.github.pr', params: { repo: 'owner/web', number: 77, title: '결제 단추 고치기', who: 'seojun', action: 'opened', reviewer: '', base: 'main', url: 'https://github.com/owner/web/pull/77' }, lang: 'ko' } });
    assert.match(posted, /<a href="https:\/\/github.com\/owner\/web\/pull\/77"[^>]*>결제 단추 고치기<span class="svc-posted-ref"> #77<\/span>/);
    assert.ok(posted.includes('<p>seojun 님이 열었어요 · main으로 · owner/web</p>') && !posted.includes('🔀') && !posted.includes('>https://'));
  } finally { await server.close(); }
});

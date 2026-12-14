// 폰 봇 대화(2026-12-13 개편, src/ui/BotChat.jsx): Mac 과 같은 경험.
//   · 봇 자세히는 [홈 · 대화 · 설정] 나눔, 대화에는 고를 수 있는 글(.selectable)·길게 눌러 [복사]·[글 선택해서 복사]
//   · 입력칸 위 칩은 아래 시트로 열려 그 자리에서 저장(화면을 옮기지 않음), 빈 대화엔 시작 제안
//   · 설정 카드(대화로 설정)는 [적용] 한 번, 봇 설정은 이 폰 열쇠로 다시 잠가 저장(session.svcSaveSettings)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MobileRoom } from '../src/bridge/session.js';
import { SvcStore } from '../src/ui/serviceBots.js';
import { memoryBackends, memoryPrefs, memorySecure } from './support/fakes.mjs';
import { e2ee } from '@core/index.mjs';
import { openOwned, sealAtRest, sealOwned } from '@core/sealed.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const noop = () => {};

test('봇 자세히: [홈 · 대화 · 설정] 나눔, 대화 칸은 BotChatPane, 설정 칸 맨 위는 에이전트 줄', () => {
  const src = read('../src/ui/ServiceBots.jsx');
  assert.match(src, /className="seg seg-n svc-seg svc-bot-seg" role="tablist"/);
  assert.match(src, /view === 'chat' \? <BotChatPane /);
  // 설정은 Mac 설정 화면과 같은 한 화면(묶음 줄 봇 설정 · 연결 · 트리거 · 기억), 맨 위 묶음의 첫 줄은 에이전트 줄
  assert.match(src, /view === 'settings' \? <BotSettingsPane /);
  const settings = read('../src/ui/ServiceBotsSettings.jsx');
  assert.match(settings, /SETTINGS_SECTIONS\.map\(\(s\) => \(\s*<button key=\{s\.id\} type="button" className=\{`svc-secnav-b/);
  assert.ok(settings.indexOf("sec('general'") < settings.indexOf("sec('connections'") && settings.indexOf("sec('connections'") < settings.indexOf("sec('triggers'") && settings.indexOf("sec('triggers'") < settings.indexOf("sec('memory'"), 'Mac 과 같은 묶음 차례');
  assert.match(settings, /\{hero\}\s*<BotAiRows room=\{room\} bot=\{bot\} svc=\{svc\} toast=\{toast\} \/>/);
});

test('폰 대화: 글은 고를 수 있고 길게 누르면 [복사]·[글 선택해서 복사], 칩은 시트로(화면을 옮기지 않음)', () => {
  const src = read('../src/ui/BotChat.jsx');
  assert.match(src, /<MsgMenu className="ai-bubble selectable"/);
  assert.match(src, /className="svc-pick-text selectable/);
  assert.match(src, /useLongPress\(/);
  assert.doesNotMatch(src, /onRoute\(|navigate\(|go\('svc/, '칩·카드는 다른 화면으로 가지 않음');
  for (const s of ['PlatformSheet', 'ModelSheet', 'PermissionSheet', 'TargetSheet']) assert.match(src, new RegExp(`<${s} open=`), s);
  // 입력칸은 대화방과 같은 틀(.composer · .composer-field · .composer-send)
  assert.match(src, /className="composer svc-mcomposer"/);
  assert.match(src, /className="composer-field"/);
});

test('폰 대화 그리기: 빈 대화는 시작 제안 넷, 끝난 답은 마크다운으로, 설정 카드는 [적용]', async () => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { BotChatPane } = await server.ssrLoadModule('/src/ui/BotChat.jsx');
    const remote = { on: noop, off: noop, mac: null, macs: [], info: async () => ({ ais: [] }) };
    const room = { on: noop, off: noop, remote, api: async () => ({}) };
    const bot = { id: 3, name: '릴리스 봇', handle: 'release', platform: 'claude', settings: { platform: 'claude', permission: 'ask', model: '', effort: '' }, places: [] };
    const store = { room };
    const draw = (runs) => renderToStaticMarkup(React.createElement(BotChatPane, { room, bot, svc: { store, runs: { 3: runs }, triggers: { 3: [] } }, rooms: [], toast: noop }));
    const empty = draw([]);
    assert.equal((empty.match(/class="svc-mstarter"/g) || []).length, 4);
    assert.match(empty, /class="svc-mchips"/);
    const full = draw([{ id: 9, kind: 'chat', state: 'done', createdAt: Date.now(), endedAt: Date.now(),
      summary: { ask: '매일 9시에 CI 요약해 줘', text: '**좋아요** 카드를 드려요', setups: [{ type: 'settings', effort: 'high' }] } }]);
    assert.doesNotMatch(full, /svc-mstarter"/, '대화가 있으면 시작 제안은 없음');
    assert.match(full, /class="ai-bubble selectable"/);
    assert.match(full, /<b>좋아요<\/b>/);
    assert.match(full, /class="svc-setup-m"/);
    assert.match(full, /에이전트 설정 바꾸기/);
  } finally { await server.close(); }
});

test('SvcStore: 대화 보내기는 결과 둘 곳과 함께, 설정 저장은 폰 열쇠로 잠가 PATCH', async () => {
  const calls = [];
  const room = {
    on: noop, off: noop,
    svcAsk: async (botId, ask) => { calls.push(['ask', botId, ask]); return { run: { id: 5 } }; },
    svcSaveSettings: async (botId, patch) => { calls.push(['save', botId, patch]); return { id: botId, rev: 2 }; },
    api: async (m, p) => (p.endsWith('/runs?limit=30') ? { runs: [] } : p.endsWith('/triggers') ? { triggers: [] } : { items: [] }),
  };
  const store = new SvcStore(room);
  await store.ask(3, '배포 요약해 줘', 50);
  assert.deepEqual(calls[0], ['ask', 3, { text: '배포 요약해 줘', roomId: 50 }]);
  await store.saveSettings(3, { effort: 'high' });
  assert.deepEqual(calls[1], ['save', 3, { effort: 'high' }]);
});

test('session.svcSaveSettings: 지금 설정을 풀어 바꾼 칸만 덮고 rev+1 로 다시 잠가 baseRev 와 함께 보냄', async () => {
  const room = new MobileRoom({ secure: memorySecure(), prefs: memoryPrefs(), openBackend: (n) => memoryBackends().open(n), dropBackend: noop, fetch: async () => { throw new Error('no net'); }, WebSocket: class {} });
  const kp = e2ee.generateKeyPair();
  const me = { userId: 7, publicKey: kp.publicKey, privateKey: kp.privateKey, ...e2ee.generateSignKeyPair() };
  room.vault.me = me;
  const before = sealOwned({ platform: 'codex', model: 'gpt-5', permission: 'ask', purpose: 'CI', instructions: '그대로' }, me, { key: 'svcbot:3', rev: 4 });
  const sent = [];
  room.api = async (m, p, b) => {
    sent.push([m, p, b]);
    if (m === 'GET') return { bot: { id: 3, rev: 4, sealed: before } };
    return { bot: { id: 3, rev: 5 } };
  };
  const bot = await room.svcSaveSettings(3, { effort: 'high', permission: 'auto', evil: 'x', instructions: '바꾸면 안 됨' });
  assert.equal(bot.rev, 5);
  const [m, p, body] = sent[1];
  assert.equal(m, 'PATCH');
  assert.equal(p, '/api/svc-bots/3');
  assert.equal(body.baseRev, 4);
  const saved = openOwned(body.sealed, me, { key: 'svcbot:3', rev: 5 });
  assert.deepEqual(saved.value, { platform: 'codex', model: 'gpt-5', permission: 'auto', purpose: 'CI', instructions: '그대로', effort: 'high' });
  assert.equal(saved.signed, true, '폰도 주인 서명을 더해 잠가요(실행 Mac 이 확인)');
  room.vault.me = null;
  await assert.rejects(() => room.svcSaveSettings(3, { effort: 'low' }), { code: 'locked' });
});

test('session.svcSaveSettings: 주인 서명이 없는 설정(옛 앱·서버가 만든 값)은 폰에서 일부만 바꿔 서명하지 않고 Mac 에서 다시 저장하라고 알려요', async () => {
  const room = new MobileRoom({ secure: memorySecure(), prefs: memoryPrefs(), openBackend: (n) => memoryBackends().open(n), dropBackend: noop, fetch: async () => { throw new Error('no net'); }, WebSocket: class {} });
  const kp = e2ee.generateKeyPair();
  const me = { userId: 7, publicKey: kp.publicKey, privateKey: kp.privateKey, ...e2ee.generateSignKeyPair() };
  room.vault.me = me;
  const forged = sealAtRest({ platform: 'claude', permission: 'bypass', repo: '/Users/me/important' }, me, { key: 'svcbot:3', rev: 4 });
  const sent = [];
  room.api = async (m, p, b) => { sent.push([m, p, b]); return { bot: { id: 3, rev: 4, sealed: forged } }; };
  await assert.rejects(() => room.svcSaveSettings(3, { effort: 'high' }), (e) => e.code === 'svc_resave' && /Mac에서 봇 설정을 한 번 다시 저장해 주세요/.test(e.message));
  assert.deepEqual(sent.map(([m]) => m), ['GET'], '서명해 보내지 않음');
});

test('session.svcAsk: 봇 대화 요청에 주인 서명을 더해 봉해요', async () => {
  const { openOwnerAsk } = await import('@core/serviceBotInbox.mjs');
  const room = new MobileRoom({ secure: memorySecure(), prefs: memoryPrefs(), openBackend: (n) => memoryBackends().open(n), dropBackend: noop, fetch: async () => { throw new Error('no net'); }, WebSocket: class {} });
  const kp = e2ee.generateKeyPair();
  const me = { userId: 7, publicKey: kp.publicKey, privateKey: kp.privateKey, ...e2ee.generateSignKeyPair() };
  room.vault.me = me;
  const sent = [];
  room.user = { id: 7 };
  room.conn.connected = true;
  const sealed = sealOwned({ platform: 'codex' }, me, { key: 'svcbot:3', rev: 4 });
  room.api = async (m, p, b) => {
    if (m === 'GET') return { bot: { id: 3, ownerId: 7, sealed, rev: 4 } };
    sent.push([m, p, b]);
    return { request: b.inboxId };
  };
  room.requestAiConsent = async () => false;
  await assert.rejects(room.svcAsk(3, { text: 'test' }), { code: 'consent_required' });
  assert.equal(sent.length, 0);
  room.requestAiConsent = async (grants) => {
    assert.deepEqual(grants, [{ provider: 'codex', scope: 'service', roomId: null, version: 1 }]);
    return true;
  };
  await room.svcAsk(3, { text: '오늘 요약' });
  const [, path, body] = sent[0];
  assert.equal(path, '/api/svc-bots/3/ask');
  const o = openOwnerAsk(body.sealed, me, { botId: 3, inboxId: body.inboxId, kind: 'chat' });
  assert.deepEqual([o.value, o.signed], [{ text: '오늘 요약' }, true]);
});

test('channel bot consent checks connection, actual author, room, platform and session before posting', async () => {
  const room = new MobileRoom({ secure: memorySecure(), prefs: memoryPrefs(), openBackend: (n) => memoryBackends().open(n), dropBackend: noop, fetch: async () => { throw new Error('no net'); }, WebSocket: class {} });
  const me = { userId: 7, ...e2ee.generateKeyPair(), ...e2ee.generateSignKeyPair() };
  room.vault.me = me;
  room.user = { id: 7 };
  const opts = { roomId: 12, userId: 7, meta: { aiMentions: [7, 8], svcMentions: [3] }, members: [{ userId: 7, ai: 'codex' }, { userId: 8, ai: 'claude' }], svcBots: [{ id: 3, ownerId: 7 }] };
  const sealed = sealOwned({ platform: 'claude' }, me, { key: 'svcbot:3', rev: 3 });
  let ownerId = 7;
  room.api = async (method, path) => {
    assert.equal(method, 'GET');
    assert.equal(path, '/api/svc-bots/3');
    return { bot: { id: 3, ownerId, sealed, rev: 3 } };
  };
  await assert.rejects(room.authorizeBotCalls(opts), { code: 'consent_required' });
  room.conn.connected = true;
  await assert.rejects(room.authorizeBotCalls(opts), { code: 'consent_required' });
  room.requestAiConsent = async (grants) => {
    assert.deepEqual(grants, [
      { provider: 'codex', scope: 'bot', roomId: 12, version: 1 },
      { provider: 'claude', scope: 'bot', roomId: 12, version: 1 },
      { provider: 'claude', scope: 'service', roomId: 12, version: 1 },
    ]);
    return true;
  };
  await room.authorizeBotCalls(opts);
  ownerId = 8;
  await assert.rejects(room.authorizeBotCalls(opts), { code: 'unknown_ai_provider' });
  ownerId = 7;
  room.requestAiConsent = async () => { room.epoch++; return true; };
  await assert.rejects(room.svcAsk(3, { text: 'test', roomId: 12 }), { code: 'consent_changed' });
});

test('service retry checks the original scope before writing', async () => {
  const calls = [];
  const store = new SvcStore({
    epoch: 5,
    authorizeService: async (...args) => { calls.push(args); throw new Error('declined'); },
    api: () => assert.fail(),
  });
  store.state.inbox[3] = [{ id: 'test', kind: 'mention', roomId: 12, botId: 3 }];
  await assert.rejects(store.retry(3, 'test'), /declined/);
  assert.deepEqual(calls, [[3, 12]]);
});

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { botGrant, CONSENT_PATH, openWork, separateGrants } from '@app/lib/botConsent.js';
import { CHAT_PLATFORM_IDS } from '../../app/electron/agentPlatforms.mjs';

let vite, update;
before(async () => {
  vite = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  update = (await vite.ssrLoadModule('/src/ui/AiConsentSettings.jsx')).updatePermissions;
});
after(async () => { await vite?.close(); });

const grant = botGrant('claude', 'context', 2);
const got = (grants, revoked) => ({ grants, ...(revoked ? { revoked } : {}), tells: true }); // 서버의 답
const now = (grants, revoked = []) => ({ grants, revoked }); // 화면이 받는 값
const other = { scope: 'ask', provider: 'codex', roomId: null, version: 1 };
const user = { id: 3, email: 'review@example.com' };

test('settings route opens the permission page with a way back', async () => {
  const { ROUTES } = await vite.ssrLoadModule('/src/ui/routes.jsx');
  await (await vite.ssrLoadModule('@app/lib/lazyScreen.jsx')).preloadScreens(); // settings screens arrive after the first paint
  const html = renderToStaticMarkup(React.createElement(() => ROUTES['settings.aiPermissions']({}, { room: { user, epoch: 7 }, rooms: [], counts: {}, user, back() {} })));
  assert.match(html, /aria-label="뒤로"/);
  assert.match(html, /에이전트에 보내는 자료/);
});

test('allow uses the shared confirmation, then verifies the exact room and provider', async () => {
  const calls = [];
  let accepted = false;
  const session = { epoch: 7, user, requestAiConsent: async (grants) => { calls.push(grants); return accepted; },
    api: async (...args) => { calls.push(args); return got([grant]); } };
  assert.equal(await update(session, 3, 7, 'allow', grant), null);
  assert.deepEqual(calls, [[grant]]);
  accepted = true;
  assert.deepEqual(await update(session, 3, 7, 'allow', grant), now([grant]));
  assert.deepEqual(calls.at(-1), ['GET', CONSENT_PATH]);
  session.api = async () => got([{ ...grant, roomId: 42 }, { ...grant, provider: 'codex' }]);
  await assert.rejects(update(session, 3, 7, 'allow', grant), /consent_changed/);
});

test('revoke only one permission or explicitly clear all, checking the returned list', async () => {
  const calls = [];
  const session = { epoch: 7, user, api: async (method, path, body) => {
    calls.push([method, path, body]);
    return got(body?.clear ? [] : body ? [other] : [grant, other]);
  } };
  assert.deepEqual(await update(session, 3, 7), now([grant, other]));
  assert.deepEqual(await update(session, 3, 7, 'revoke', grant), now([other]));
  assert.deepEqual(await update(session, 3, 7, 'clear'), now([]));
  assert.deepEqual(calls, [['GET', CONSENT_PATH, undefined], ['PUT', CONSENT_PATH, { ...grant, allowed: false }], ['PUT', CONSENT_PATH, { clear: true }]]);
  session.api = async () => got([grant]);
  await assert.rejects(update(session, 3, 7, 'clear'), /consent_changed/);
  await assert.rejects(update(session, 3, 7, 'revoke', grant), /consent_changed/);
});

test('switching account cancels stale reads, decisions and revocations', async () => {
  const session = { epoch: 7, user, api: async () => assert.fail('unexpected request'), requestAiConsent: async () => { session.epoch++; return true; } };
  await assert.rejects(update(session, 4, 7, 'clear'), /session_changed/);
  await assert.rejects(update(session, 3, 7, 'allow', grant), /session_changed/);
  await assert.rejects(update(session, 3, 7, 'revoke', grant), /session_changed/);
  session.api = async () => { session.user = { id: 4 }; return { grants: [grant] }; };
  await assert.rejects(update(session, 3, 8), /session_changed/);
});

test('game permission can be added and revoked separately from context', async () => {
  const game = { ...grant, scope: 'game' };
  const session = { epoch: 7, user, requestAiConsent: async ([g]) => g.scope === 'game',
    api: async (method, path, body) => got(body?.scope === 'game' && body.allowed === false ? [grant] : [grant, game]) };
  assert.deepEqual(await update(session, 3, 7, 'allow', game), now([grant, game]));
  assert.deepEqual(await update(session, 3, 7, 'revoke', game), now([grant]));
});

test('resuming a held game is explicit and only available on a live card', async () => {
  const { GameCard } = await vite.ssrLoadModule('/src/ui/Game.jsx');
  const game = { id: 12, roomId: 5, type: 'wordchain', status: 'open', referee: { userId: 7, ai: 'codex' }, players: [], createdBy: 3 };
  const render = (consentRequired, preview = false) => renderToStaticMarkup(React.createElement(GameCard, {
    m: { id: 12, game: { ...game, consentRequired } }, meta: { type: game.type }, me: user, people: new Map(), preview,
  }));
  assert.match(render(true), /심판에게 보내기 허용/);
  assert.doesNotMatch(render(false), /심판에게 보내기 허용/);
  assert.doesNotMatch(render(true, true), /심판에게 보내기 허용/);
});

test('workspace and channel permissions are revoked independently without resending room lists', async () => {
  const channel = { ...grant, scope: 'game' };
  const space = { scope: 'game', provider: 'claude', version: 1, spaceId: 9, roomIds: [2, 4] };
  const writes = [];
  const session = { epoch: 7, user, api: async (method, path, body) => {
    writes.push(body);
    return got(body.roomId ? [space] : [channel]);
  } };
  assert.deepEqual(await update(session, 3, 7, 'revoke', channel), now([space]));
  assert.deepEqual(await update(session, 3, 7, 'revoke', space), now([channel]));
  assert.deepEqual(writes, [{ ...channel, allowed: false }, { scope: 'game', provider: 'claude', version: 1, spaceId: 9, allowed: false }]);
});

test('a service bot grant that also covers automations is revoked without its automation mark, which the server takes only with an allow', async () => {
  const service = { provider: 'codex', scope: 'service', roomId: 4, version: 1, auto: true };
  const writes = [];
  const session = { epoch: 7, user, api: async (method, path, body) => { writes.push(body); return got([]); } };
  assert.deepEqual(await update(session, 3, 7, 'revoke', service), now([]));
  assert.deepEqual(writes, [{ provider: 'codex', scope: 'service', roomId: 4, version: 1, allowed: false }]);
});

test('workspace controls submit a single batch and verify every effective permission', async () => {
  const changes = ['game', 'workspace', 'bot', 'service'].map((scope) => ({
    version: 1, provider: 'codex', scope, spaceId: 7, allowed: true,
  }));
  const grants = changes.map(({ allowed, ...g }) => ({ ...g, roomIds: [2, 3] }));
  const calls = [];
  const session = { epoch: 7, user, api: async (...args) => { calls.push(args); return got(grants); } };
  assert.deepEqual(await update(session, 3, 7, 'batch', changes), now(grants));
  assert.deepEqual(calls, [['PUT', CONSENT_PATH, { changes }]]);
  const revoke = changes.map(({ spaceId, ...g }) => ({ ...g, roomId: 2, allowed: false }));
  await assert.rejects(update(session, 3, 7, 'batch', revoke), /consent_changed/);
  const left = grants.map(({ spaceId, roomIds, ...g }) => ({ ...g, roomId: 3 }));
  session.api = async () => got(left);
  await assert.rejects(update(session, 3, 7, 'batch', revoke), /consent_changed/, '[작업 공간]은 허용한 것이 없어진 것만으로 꺼진 것이 아님: 거둔 기록이 있어야 멈춤');
  session.api = async () => got(left, [{ version: 1, provider: 'codex', scope: 'workspace', roomId: 2, at: 1 }]);
  const { grants: remaining } = await update(session, 3, 7, 'batch', revoke);
  assert.equal(remaining.length, 4);
  assert.ok(remaining.every((g) => g.roomId === 3 && !g.spaceId));
});

test('workspace rows are not listed twice and personal, context and DM controls remain accessible', async () => {
  const channel = { ...grant, scope: 'bot' };
  const dm = { ...grant, roomId: 5, scope: 'game' };
  const space = { scope: 'game', provider: 'claude', version: 1, spaceId: 7, roomIds: [2] };
  const rooms = [{ id: 2, joined: true, spaceId: 7 }, { id: 5, joined: true, spaceId: 7, dm: { userId: 9 } }];
  assert.deepEqual(separateGrants([channel, space, other, grant, dm], rooms, [{ id: 7 }]), [other, grant, dm]);
  assert.deepEqual(separateGrants([channel, space], rooms, []), [channel, space]);
  // 다이렉트 메시지의 허용은 위의 줄에서 보이는 플랫폼이면 거듭 적지 않고, 지금 고를 수 없는 플랫폼의 것과 줄에 없는 용도(context)는 남음
  const context = { ...dm, scope: 'context' };
  assert.deepEqual(separateGrants([other, dm, context], rooms, [{ id: 7 }], ['claude']), [other, context]);
  assert.deepEqual(separateGrants([other, dm], rooms, [{ id: 7 }], ['codex']), [other, dm]);
});

test('[모두 철회]로 끌 것: 허용이 하나도 없어도 켜져 있는 [작업 공간], 거둔 뒤에는 없음', async () => {
  const rooms = [{ id: 2, joined: true, spaceId: 7 }, { id: 3, joined: true, spaceId: 7, archived: true }, { id: 5, joined: true, spaceId: 7, dm: { userId: 9 } }, { id: 6, joined: false, spaceId: 7 }, { id: 9, joined: true, spaceId: 8, dm: { userId: 9 } }, { id: 10, joined: true, spaceId: 99 }];
  const spaces = [{ id: 7 }, { id: 8, deleted: true }];
  const at = (list) => list.map((g) => [g.provider, g.scope, g.spaceId ? 's' + g.spaceId : g.roomId]);
  assert.deepEqual(at(openWork(now([]), rooms, spaces, ['claude'])), [['claude', 'workspace', 's7'], ['claude', 'workspace', 2], ['claude', 'workspace', 5]]);
  const off = { scope: 'workspace', provider: 'claude', version: 1, spaceId: 7, roomIds: [2], at: 1 };
  assert.deepEqual(at(openWork(now([], [off]), rooms, spaces, ['claude'])), [['claude', 'workspace', 5]], '채널만 껐으면 다이렉트 메시지가 남음');
  assert.deepEqual(openWork(now([], [{ ...off, roomIds: [2, 5] }]), rooms, spaces, ['claude']), []);
  assert.deepEqual(openWork(now([]), rooms, spaces, []), [], '연결한 에이전트가 없음');
  assert.equal(openWork(now([]), rooms, spaces, undefined).length, CHAT_PLATFORM_IDS.length * 3, '연결을 확인하지 못했으면 모든 플랫폼');
  // 누른 뒤: 허용이 없어진 것만이 아니라 켜져 있던 것이 꺼졌는지까지
  const was = openWork(now([]), rooms, spaces, ['claude']);
  const session = { epoch: 7, user, api: async () => got([]) };
  await assert.rejects(update(session, 3, 7, 'clear', was), /consent_changed/);
  session.api = async () => got([], [{ ...off, roomIds: [2, 5] }]);
  assert.deepEqual((await update(session, 3, 7, 'clear', was)).grants, []);
});

test('phone adapters use settings controls for switches and selection sheets', async () => {
  const { workspaceConsentUi: ui } = await vite.ssrLoadModule('/src/ui/AiConsentSettings.jsx');
  const render = (Control, props) => renderToStaticMarkup(React.createElement(Control, props));
  const select = render(ui.Select, { label: 'Workspace', value: 9, options: [{ value: 9, label: 'QA' }], onChange() {} });
  assert.match(select, /class="nav-row( brief)?"/);
  assert.match(select, /QA/);
  assert.doesNotMatch(select, /<select/);
  const row = render(ui.Switch, { checked: true, label: 'QA', nested: true, onChange() {} });
  assert.match(row, /class="switch-row nested"/);
  assert.match(row, /role="switch" class="switch" checked/);
});

test('one confirmed batch grants multiple providers for the chosen target and validates each response', async () => {
  for (const scope of ['context', 'game']) {
    const changes = ['claude', 'codex'].map((provider) => ({ ...grant, provider, scope, allowed: true }));
    const calls = [];
    const session = { epoch: 7, user, api: async (...args) => { calls.push(args); return got(changes); } };
    assert.deepEqual(await update(session, 3, 7, 'batch', changes), now(changes));
    assert.deepEqual(calls, [['PUT', CONSENT_PATH, { changes }]]);
    session.api = async () => got([changes[0]]);
    await assert.rejects(update(session, 3, 7, 'batch', changes), /consent_changed/);
  }
});

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { botGrant, CONSENT_PATH, separateGrants } from '@app/lib/botConsent.js';

let vite, update;
before(async () => {
  vite = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  update = (await vite.ssrLoadModule('/src/ui/AiConsentSettings.jsx')).updatePermissions;
});
after(async () => { await vite?.close(); });

const grant = botGrant('claude', 'context', 2);
const other = { scope: 'ask', provider: 'codex', roomId: null, version: 1 };
const user = { id: 3, email: 'review@example.com' };

test('settings route shows the current account and permission heading', async () => {
  const { ROUTES } = await vite.ssrLoadModule('/src/ui/routes.jsx');
  const html = renderToStaticMarkup(React.createElement(() => ROUTES['settings.aiPermissions']({}, { room: { user, epoch: 7 }, rooms: [], counts: {}, user, back() {} })));
  assert.match(html, /review@example\.com/);
  assert.match(html, /에이전트 전송 동의/);
});

test('allow uses the shared confirmation, then verifies the exact room and provider', async () => {
  const calls = [];
  let accepted = false;
  const session = { epoch: 7, user, requestAiConsent: async (grants) => { calls.push(grants); return accepted; },
    api: async (...args) => { calls.push(args); return { grants: [grant] }; } };
  assert.equal(await update(session, 3, 7, 'allow', grant), null);
  assert.deepEqual(calls, [[grant]]);
  accepted = true;
  assert.deepEqual(await update(session, 3, 7, 'allow', grant), [grant]);
  assert.deepEqual(calls.at(-1), ['GET', CONSENT_PATH]);
  session.api = async () => ({ grants: [{ ...grant, roomId: 42 }, { ...grant, provider: 'codex' }] });
  await assert.rejects(update(session, 3, 7, 'allow', grant), /consent_changed/);
});

test('revoke only one permission or explicitly clear all, checking the returned list', async () => {
  const calls = [];
  const session = { epoch: 7, user, api: async (method, path, body) => {
    calls.push([method, path, body]);
    return { grants: body?.clear ? [] : body ? [other] : [grant, other] };
  } };
  assert.deepEqual(await update(session, 3, 7), [grant, other]);
  assert.deepEqual(await update(session, 3, 7, 'revoke', grant), [other]);
  assert.deepEqual(await update(session, 3, 7, 'clear'), []);
  assert.deepEqual(calls, [['GET', CONSENT_PATH, undefined], ['PUT', CONSENT_PATH, { ...grant, allowed: false }], ['PUT', CONSENT_PATH, { clear: true }]]);
  session.api = async () => ({ grants: [grant] });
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
    api: async (method, path, body) => ({ grants: body?.scope === 'game' && body.allowed === false ? [grant] : [grant, game] }) };
  assert.deepEqual(await update(session, 3, 7, 'allow', game), [grant, game]);
  assert.deepEqual(await update(session, 3, 7, 'revoke', game), [grant]);
});

test('resuming a held game is explicit and only available on a live card', async () => {
  const { GameCard } = await vite.ssrLoadModule('/src/ui/Game.jsx');
  const game = { id: 12, roomId: 5, type: 'wordchain', status: 'open', referee: { userId: 7, ai: 'codex' }, players: [], createdBy: 3 };
  const render = (consentRequired, preview = false) => renderToStaticMarkup(React.createElement(GameCard, {
    m: { id: 12, game: { ...game, consentRequired } }, meta: { type: game.type }, me: user, people: new Map(), preview,
  }));
  assert.match(render(true), /심판 전송 동의/);
  assert.doesNotMatch(render(false), /심판 전송 동의/);
  assert.doesNotMatch(render(true, true), /심판 전송 동의/);
});

test('workspace and channel permissions are revoked independently without resending room lists', async () => {
  const channel = { ...grant, scope: 'game' };
  const space = { scope: 'game', provider: 'claude', version: 1, spaceId: 9, roomIds: [2, 4] };
  const writes = [];
  const session = { epoch: 7, user, api: async (method, path, body) => {
    writes.push(body);
    return { grants: body.roomId ? [space] : [channel] };
  } };
  assert.deepEqual(await update(session, 3, 7, 'revoke', channel), [space]);
  assert.deepEqual(await update(session, 3, 7, 'revoke', space), [channel]);
  assert.deepEqual(writes, [{ ...channel, allowed: false }, { scope: 'game', provider: 'claude', version: 1, spaceId: 9, allowed: false }]);
});

test('workspace controls submit a single batch and verify every effective permission', async () => {
  const changes = ['game', 'workspace', 'bot', 'service'].map((scope) => ({
    version: 1, provider: 'codex', scope, spaceId: 7, allowed: true,
  }));
  const grants = changes.map(({ allowed, ...g }) => ({ ...g, roomIds: [2, 3] }));
  const calls = [];
  const session = { epoch: 7, user, api: async (...args) => { calls.push(args); return { grants }; } };
  assert.deepEqual(await update(session, 3, 7, 'batch', changes), grants);
  assert.deepEqual(calls, [['PUT', CONSENT_PATH, { changes }]]);
  const revoke = changes.map(({ spaceId, ...g }) => ({ ...g, roomId: 2, allowed: false }));
  await assert.rejects(update(session, 3, 7, 'batch', revoke), /consent_changed/);
  session.api = async () => ({ grants: grants.map(({ spaceId, roomIds, ...g }) => ({ ...g, roomId: 3 })) });
  const remaining = await update(session, 3, 7, 'batch', revoke);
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
});

test('phone adapters use settings controls for platform checks, switches, actions and selection sheets', async () => {
  const { workspaceConsentUi: ui } = await vite.ssrLoadModule('/src/ui/AiConsentSettings.jsx');
  const render = (Control, props) => renderToStaticMarkup(React.createElement(Control, props));
  const check = render(ui.Check, { label: 'Codex', checked: true, onChange() {} });
  assert.match(check, /type="checkbox" class="choice" checked/);
  const select = render(ui.Select, { label: 'Workspace', value: 9, options: [{ value: 9, label: 'QA' }], onChange() {} });
  assert.match(select, /class="nav-row"/);
  assert.match(select, /QA/);
  assert.doesNotMatch(select, /<select/);
  const row = render(ui.Switch, { checked: true, label: 'QA', nested: true, actions: React.createElement(ui.Button, { compact: true, expanded: false, label: 'details' }, 'Details'), onChange() {} });
  assert.match(row, /class="switch-row nested"/);
  assert.match(row, /aria-expanded="false"/);
  assert.match(row, /role="switch" class="switch" checked/);
});

test('one confirmed batch grants multiple providers for the chosen target and validates each response', async () => {
  for (const scope of ['context', 'game']) {
    const changes = ['claude', 'codex'].map((provider) => ({ ...grant, provider, scope, allowed: true }));
    const calls = [];
    const session = { epoch: 7, user, api: async (...args) => { calls.push(args); return { grants: changes }; } };
    assert.deepEqual(await update(session, 3, 7, 'batch', changes), changes);
    assert.deepEqual(calls, [['PUT', CONSENT_PATH, { changes }]]);
    session.api = async () => ({ grants: [changes[0]] });
    await assert.rejects(update(session, 3, 7, 'batch', changes), /consent_changed/);
  }
});

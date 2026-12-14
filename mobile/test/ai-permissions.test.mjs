import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { botGrant, CONSENT_PATH } from '@app/lib/botConsent.js';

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

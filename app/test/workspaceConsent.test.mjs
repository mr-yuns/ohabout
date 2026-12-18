import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import { CHAT_PLATFORM_IDS } from '../electron/agentPlatforms.mjs';

const spaces = [{ id: 42, name: 'Team' }, { id: 57, name: 'Other' }];
const rooms = [
  { id: 3, title: 'Docs', spaceId: 42, joined: true },
  { id: 4, title: 'Design', spaceId: 42, joined: true },
  { id: 5, title: 'Other workspace', spaceId: 57, joined: true },
  { id: 6, title: 'Unjoined', spaceId: 42, joined: false },
  { id: 7, title: 'Direct', spaceId: 42, joined: true, dm: { userId: 9 } },
  { id: 8, title: 'Archive', spaceId: 42, joined: true, archived: true },
];
const grants = ['bot', 'service', 'game', 'workspace'].map(scope => ({
  version: 1, scope, provider: 'codex', spaceId: 42, roomIds: [3, 4],
}));
const states = (markup) => [...markup.matchAll(/role="switch"[^>]*aria-checked="(true|false)"/g)].map(m => m[1] === 'true');

test('workspace hierarchy follows saved choices across settings and channel screens', async (t) => {
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent',
    server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  t.after(() => server.close());
  const { default: WorkspaceConsent, ProviderPicker } = await server.ssrLoadModule('/src/components/WorkspaceConsent.jsx');
  const { workspaceConsentUi: ui } = await server.ssrLoadModule('/src/components/WorkspaceConsentMac.jsx');
  const { I18nProvider } = await server.ssrLoadModule('/src/lib/i18n.jsx');
  const render = (props = {}, locale = 'en') => renderToStaticMarkup(React.createElement(I18nProvider, { locale },
    React.createElement(WorkspaceConsent, { ui, spaces, rooms, grants, onChange: assert.fail, ...props })));

  const selection = renderToStaticMarkup(React.createElement(ProviderPicker, {
    ui, selected: ['claude', 'codex'], onChange: assert.fail,
  }));
  assert.match(selection, /Anthropic/);
  assert.match(selection, /OpenAI/);
  assert.deepEqual(states(selection), []);
  const allPlatforms = renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'en' },
    React.createElement(ProviderPicker, { ui, selected: CHAT_PLATFORM_IDS, onChange: assert.fail })));
  assert.ok(allPlatforms.includes('Sharing available on ' + CHAT_PLATFORM_IDS.length + ' platforms'));
  assert.ok(allPlatforms.includes('>All selected<'), 'the count lives in the section title only');
  const full = render();
  assert.deepEqual(states(full), [true, true, true]);
  assert.match(full, /OpenAI/);
  assert.match(full, /All channels/);
  assert.deepEqual(states(render({ grants: grants.map((g) => ({ ...g, spaceId: 57 })) })), [false, false, false]);
  assert.doesNotMatch(full, /Other workspace|Unjoined|>Direct<|Archive/);
  const retained = grants.map(({ spaceId, roomIds, ...grant }) => ({ ...grant, roomId: 4 }));
  const partial = render({ grants: retained });
  // A partly allowed row shows its switch on with a 'Partially allowed' note (owner photo, 2026-12-16).
  assert.deepEqual(states(partial), [true, false, true]);
  assert.match(partial, /Partially allowed/);
  assert.match(partial, /Channels: 2 · Allowed: 1/);
  assert.doesNotMatch(partial, /Turn all off|· Workspace/);
  assert.deepEqual(states(render({ roomId: 4, grants: retained, spaceId: 57 })), [true, true, false]);
  assert.deepEqual(states(render({ grants: [], spaceId: 57 })), [false, false]);
  const partialScope = render({ grants: [grants[0]] });
  assert.deepEqual(states(partialScope), [true, true, true]);
  assert.match(partialScope, /Allowed: 2/);
  assert.deepEqual(states(render({ roomId: 7 })), []);
  assert.deepEqual(states(render({ roomId: 8 })), []);
  assert.deepEqual(states(render({ grants: [], rooms: [] }, 'ko')), [false]);
  assert.deepEqual(states(render({ grants: [], rooms: [], spaces: [] })), []);
  assert.equal((render({ busy: true }).match(/role="switch"[^>]*disabled/g) || []).length, 3);
  // 다시 들어와도 고른 플랫폼이 그대로(2026-12-18 소유자 사진): 저장된 허용이 있는 플랫폼을 모두 고른 채로 보여요(예전에는 첫 플랫폼 하나만).
  const everyone = CHAT_PLATFORM_IDS.flatMap((provider) => grants.map((g) => ({ ...g, provider })));
  const back = render({ grants: everyone });
  assert.ok(back.includes('>All selected<'), 'all saved providers come back selected');
  assert.deepEqual(states(back), [true, true, true]);
  const two = render({ grants: ['claude', 'codex'].flatMap((provider) => grants.map((g) => ({ ...g, provider }))) });
  assert.match(two, /Claude Code · Anthropic, Codex · OpenAI/);
  // 고르기만 하고 나가도(허용을 켜지 않아도) 다시 들어오면 고른 그대로(2026-12-18 소유자 재지적): 이 기기에 워크스페이스마다 남겨요.
  const { readPicked, writePicked, PICKED_KEY } = await server.ssrLoadModule('/src/components/WorkspaceConsent.jsx');
  const kept = new Map();
  const store = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)) };
  const before = globalThis.localStorage;
  globalThis.localStorage = store;
  t.after(() => { globalThis.localStorage = before; });
  assert.equal(readPicked(42), null, '고른 기록이 없으면 허용을 저장한 플랫폼으로');
  writePicked(42, [...CHAT_PLATFORM_IDS].reverse());
  assert.deepEqual(readPicked(42), CHAT_PLATFORM_IDS, '목록 차례로');
  assert.ok(render().includes('>All selected<'), 'Claude 허용만 있어도 고른 전체가 그대로');
  assert.equal(readPicked(57), null, '다른 워크스페이스는 따로');
  assert.match(render({ spaceId: 57, grants: [] }), /Claude Code · Anthropic/);
  writePicked(57, ['codex']);
  assert.ok(render().includes('>All selected<'), '다른 워크스페이스에 남겨도 이 워크스페이스는 그대로');
  assert.deepEqual(JSON.parse(kept.get(PICKED_KEY)), { 42: CHAT_PLATFORM_IDS, 57: ['codex'] });
  kept.set(PICKED_KEY, '{broken');
  assert.equal(readPicked(42), null, '깨진 값은 무시');
});

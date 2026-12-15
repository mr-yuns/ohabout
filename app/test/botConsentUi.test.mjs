import test from 'node:test';
import assert from 'node:assert/strict';
import { separateGrants, botGrant, botGrants, gameGrant, gameConsentFor, hasGrant, providerName, readGrants, requireGrants } from '../src/lib/botConsent.js';
import { withRoomMacro } from '../src/lib/roomMacros.js';

const personal = botGrant('codex', 'bot', 42);
const service = botGrant('codex', 'service', 42);
const current = () => true;

function server() {
  let grants = [];
  const calls = [];
  const api = async (method, path, data) => {
    assert.equal(path, '/api/me/ai-consents');
    calls.push({ method, data });
    if (method === 'PUT') {
      const { allowed, ...grant } = data;
      grants = grants.filter((g) => !hasGrant([g], grant));
      if (allowed) grants.push(grant);
    }
    return { grants };
  };
  return { calls, api };
}

test('own macro and another member share a provider grant only within one room and scope', async () => {
  const meta = withRoomMacro({ aiMentions: [2, 3], svcMentions: [5] }, { id: 9, rev: 1 }, 1);
  assert.ok(meta.aiMentions.includes(1));
  const grants = await botGrants({ roomId: 42, meta, members: [
    { userId: 1, ai: 'codex' }, { userId: 2, ai: 'codex' }, { userId: 3, ai: 'claude' },
  ], userId: 1, svcBots: [{ id: 5, ownerId: 1 }], getBot: async (id) => ({ id, ownerId: 1, settings: { platform: 'codex' } }) });
  assert.deepEqual(grants, [personal, { ...personal, provider: 'claude' }, service]);
  assert.match(providerName('codex'), /OpenAI/);
  assert.match(providerName('claude'), /Anthropic/);
  for (const patch of [{ scope: 'context' }, { roomId: 9 }, { provider: 'claude' }, { version: 0 }]) {
    assert.equal(hasGrant([{ ...personal, ...patch }], personal), false);
  }
  assert.equal(hasGrant([service], botGrant('codex', 'service', null)), false);
});

test('unavailable provider or another owner never inherits a default platform', async () => {
  const base = { roomId: 42, userId: 1 };
  for (const options of [
    { meta: { aiMentions: [2] } },
    { meta: { aiMentions: [2] }, members: [{ userId: 2, ai: 'none' }] },
    { meta: { svcMentions: [8] }, svcBots: [{ id: 8, ownerId: 2 }], getBot: () => assert.fail() },
    { meta: { svcMentions: [8] }, svcBots: [{ id: 8, ownerId: 1 }], getBot: () => ({ id: 7, settings: { platform: 'codex' } }) },
  ]) await assert.rejects(botGrants({ ...base, ...options }), { code: 'unknown_ai_provider' });
});

test('cancel, allow, repeat and revoke use live grants and never copy a request into settings', async () => {
  const { api, calls } = server();
  assert.equal(await requireGrants(api, [personal, service], (g) => g === personal, current), false);
  assert.deepEqual(calls.map((c) => c.method), ['GET']);
  assert.equal(await requireGrants(api, [personal], () => true, current), true);
  assert.deepEqual(calls.at(-1), { method: 'PUT', data: { ...personal, allowed: true } });
  assert.equal(await requireGrants(api, [personal], () => assert.fail(), current), true);
  assert.deepEqual(await readGrants(api, { ...personal, allowed: false }), []);
  assert.equal(await requireGrants(api, [personal], () => false, current), false);
});

test('session switch, offline, malformed and refused saves stop sending', async () => {
  const { api, calls } = server();
  let live = true;
  assert.equal(await requireGrants(api, [personal], () => { live = false; return true; }, () => live), false);
  assert.equal(calls.length, 1);
  for (const broken of [async () => { throw Error('offline'); }, async () => ({}), async () => ({ grants: [] })]) {
    await assert.rejects(requireGrants(broken, [personal], current, current));
  }
});

test('game grants pin the current referee and resolve a new referee from room membership', () => {
  const game = { roomId: 42, referee: { userId: 2, ai: 'codex' } };
  const members = [{ userId: 2, ai: 'claude' }, { userId: 3, ai: 'gemini' }];
  const grant = { ...personal, scope: 'game' };
  assert.deepEqual(gameConsentFor({ roomId: 42, referee: 2 }, 'create', null, members), { ...grant, provider: 'claude' });
  for (const path of ['join', 'start', 'move', 'resume']) {
    assert.deepEqual(gameConsentFor(game, path, { kind: 'answer', data: { text: 'secret' } }, members), grant);
  }
  assert.deepEqual(gameConsentFor(game, 'referee', { userId: 3 }, members), { ...grant, provider: 'gemini' });
  assert.throws(() => gameConsentFor(game, 'referee', { userId: 4 }, members), { code: 'unknown_ai_provider' });
  assert.throws(() => gameConsentFor({ ...game, referee: { userId: 2 } }, 'resume', null, members), { code: 'unknown_ai_provider' });
  assert.equal(gameGrant('none', 42), null);
  assert.equal(gameGrant('codex', null), null);
  assert.equal(hasGrant([personal, service, { ...grant, scope: 'context' }, { ...grant, roomId: 3 }], grant), false);
});

test('manual game controls and games without a referee never ask to share data', () => {
  for (const path of ['create', 'join', 'start', 'move']) {
    assert.equal(gameConsentFor({ roomId: 42 }, path), null);
  }
  const game = { roomId: 42, referee: { userId: 2, ai: 'codex' } };
  for (const path of ['human', 'leave', 'end', 'cancel']) assert.equal(gameConsentFor(game, path), null);
  for (const kind of ['vote', 'skip', 'night']) assert.equal(gameConsentFor(game, 'move', { kind }), null);
});

test('workspace is preselected only on eligible channels, and the dialog requires explicit approval', async () => {
  const [{ createServer }, React, { renderToStaticMarkup }, { fileURLToPath }] = await Promise.all([
    import('vite'), import('react'), import('react-dom/server'), import('node:url'),
  ]);
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { ConsentDialog, ConsentRooms } = await server.ssrLoadModule('/src/components/BotConsent.jsx');
    const render = (scope, room = {}) => React.createElement(ConsentRooms.Provider, {
      value: { rooms: [{ id: 42, spaceId: 9, title: 'Demo', ...room }], spaces: [{ id: 9, name: 'Project' }] },
    }, React.createElement(ConsentDialog, { grant: { ...personal, scope }, finish: () => assert.fail() }));
    for (const scope of ['game', 'bot', 'service', 'workspace']) {
      const html = renderToStaticMarkup(render(scope));
      const radios = html.match(/<button [^>]*role="radio"[^>]*>/g);
      assert.equal(radios.length, 2);
      assert.match(radios[0], /aria-checked="false"/);
      assert.match(radios[1], /aria-checked="true"/);
      assert.match(html, /Project/);
    }
    for (const dialog of [render('context'), render('game', { dm: { userId: 5 } }), render('bot', { spaceId: null })]) {
      assert.doesNotMatch(renderToStaticMarkup(dialog), /role="radio"/);
    }
  } finally { await server.close(); }
});

test('Mac setup and settings expose permissions while personal, DM and context grants stay separate; channel settings do not repeat them', async () => {
  const [{ createServer }, React, { renderToStaticMarkup }, { fileURLToPath }, { default: ko }] = await Promise.all([
    import('vite'), import('react'), import('react-dom/server'), import('node:url'), import('../core/i18n/ko/index.mjs'),
  ]);
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { default: Onboarding } = await server.ssrLoadModule('/src/components/Onboarding.jsx');
    const { default: RoomSettingsPane } = await server.ssrLoadModule('/src/components/RoomSettingsPane.jsx');
    const { default: Settings } = await server.ssrLoadModule('/src/dialogs/Settings.jsx');
    const room = { id: 42, title: 'Demo', spaceId: 9, joined: true, kind: 'discussion' };
    const rooms = [room, { id: 5, dm: { userId: 2 } }, { id: 6, archived: true }];
    const other = [{ ...personal, roomId: 5 }, { ...personal, roomId: 6 }, { ...personal, scope: 'context' }, { ...service, roomId: null }];
    const controls = ['bot', 'workspace', 'game', 'service'].map((scope) => ({ ...personal, scope }));
    const space = { scope: 'bot', spaceId: 9, roomIds: [42], provider: 'codex', version: 1 };
    assert.deepEqual(separateGrants([...controls, space, ...other], rooms, [{ id: 9 }]), other);
    assert.deepEqual(separateGrants([space, personal], rooms, [{ id: 10 }]), [space, personal]);
    const render = (component, props) => renderToStaticMarkup(React.createElement(component, props));
    const user = { id: 1, name: 'Demo', features: {} };
    const heading = ko.composer.consent.heading;
    for (const flow of ['full', 'device']) {
      assert.ok(render(Onboarding, { user, prefs: {}, flow, step: 'agents' }).includes(heading));
    }
    const original = globalThis.window;
    try {
      globalThis.window = { room: {} };
      // 에이전트 전송 동의는 설정 › 에이전트 연결 안의 한 묶음(따로 된 왼쪽 메뉴 탭 없음). 옛 탭 이름으로 열어도 그 탭이 열려요.
      for (const initialTab of ['ai', 'consent']) {
        const html = render(Settings, { user, rooms, prefs: {}, initialTab });
        assert.ok(html.includes('data-section="consent"') && html.includes(heading), initialTab);
      }
      assert.ok(!render(Settings, { user, rooms, prefs: {}, initialTab: 'bot' }).includes('data-tab="consent"'));
    } finally {
      if (original === undefined) delete globalThis.window;
      else globalThis.window = original;
    }
    // r3: 에이전트 전송 동의는 설정·처음 설정 한 곳에서만 해요. 채널 설정(옆 칸)에는 다시 두지 않아요.
    const settings = (room) => render(RoomSettingsPane, { snap: { me: { userId: 1 }, room, members: [] }, onBack() {} });
    globalThis.window = { room: {} };
    try {
      const html = settings(room);
      assert.ok(html.includes(ko.room.dlg.settingsTitle));
      assert.ok(!html.includes(heading));
    } finally {
      if (original === undefined) delete globalThis.window;
      else globalThis.window = original;
    }
  } finally { await server.close(); }
});

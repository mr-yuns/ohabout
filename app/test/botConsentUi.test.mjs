import test from 'node:test';
import assert from 'node:assert/strict';
import { approveAuto, approveRetry, readConsents, separateGrants, botGrant, botGrants, calledRows, gameGrant, gameConsentFor, hasGrant, ownedServiceGrant, providerName, readGrants, receiverName, requireGrants } from '../src/lib/botConsent.js';
import { withRoomMacro } from '../src/lib/roomMacros.js';
import { koT } from '../core/i18n/index.mjs';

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
  assert.equal(receiverName('claude'), providerName('claude'));
  assert.equal(receiverName('opencode'), 'OpenCode', '묻는 창에서 ACP 는 이름만');
  for (const patch of [{ scope: 'context' }, { roomId: 9 }, { provider: 'claude' }, { version: 0 }]) {
    assert.equal(hasGrant([{ ...personal, ...patch }], personal), false);
  }
  assert.equal(hasGrant([service], botGrant('codex', 'service', null)), false);
});

test('남의 서비스 봇(S2B-28): 서버가 알려 준 플랫폼으로 묻고, 누구의 봇인지 묻는 창에 보여요. 보내기 직전에 다시 읽어 바뀐 플랫폼은 새로 물어요', async () => {
  const listed = [{ id: 8, ownerId: 2, ownerName: '이도윤', name: 'CI 지킴이', platform: 'claude' }, { id: 5, ownerId: 1, ownerName: '나', name: '내 봇', platform: 'codex' }, { id: 9, ownerId: 3, ownerName: '김하나', name: '번역', platform: 'codex' }];
  const seen = [];
  const read = async (method, path) => { seen.push(`${method} ${path}`); return { bots: listed }; };
  const getBot = async (id) => ({ id, ownerId: 1, settings: { platform: 'codex' } });
  const call = (ids, more = {}) => botGrants({ roomId: 42, meta: { svcMentions: ids }, userId: 1, svcBots: listed.map((b) => ({ ...b, platform: 'gemini' })), getBot, api: read, ...more });
  const [grant] = await call([8]);
  assert.deepEqual(grant, { provider: 'claude', scope: 'service', roomId: 42, version: 1 }, '목록에 남아 있던 옛 이름이 아니라 지금 이름');
  assert.deepEqual(seen, ['GET /api/rooms/42/svc-bots']);
  assert.deepEqual(calledRows(koT, grant), [{ id: 'bot', label: '부르는 봇', text: '이도윤님의 ‘CI 지킴이’' }]);
  assert.doesNotMatch(JSON.stringify(grant), /이도윤|CI/, '서버에 저장하는 허용에는 넣지 않아요');
  // 내 봇만 부르면 지금처럼 이 Mac 의 설정으로 보고, 채널 목록을 다시 읽지 않아요
  assert.deepEqual([calledRows(koT, (await call([5]))[0]), seen.length], [[], 1]);
  // 같은 플랫폼의 봇을 함께 부르면 한 번에 묻고, 부르는 남의 봇을 모두 보여요
  const both = await call([5, 9]);
  assert.deepEqual([both.length, calledRows(koT, both[0])[0].text], [1, '김하나님의 ‘번역’']);
  assert.equal((await call([8, 9])).length, 2, '플랫폼마다');
  // 폰은 봇 설정을 읽지 않아 내 봇도 서버가 알려 준 이름으로
  assert.deepEqual((await call([5], { getBot: undefined, svcBots: [] })).map((g) => g.provider), ['codex']);
  // 플랫폼이 바뀌면 앞서 허용했어도 새 플랫폼으로 다시 물어요
  const { api } = server();
  const asked = [];
  const ask = (g) => { asked.push(g.provider); return true; };
  await requireGrants(api, await call([8]), ask, current);
  await requireGrants(api, await call([8]), ask, current);
  listed[0].platform = 'codex';
  await requireGrants(api, await call([8]), ask, current);
  assert.deepEqual(asked, ['claude', 'codex']);
  // 주인이 정하지 않음(빈 이름) · 이 이름을 모르는 서버(칸 없음) · 채널에서 뺀 봇 · 이 앱이 모르는 플랫폼: 짐작하지 않고 보내지 않아요
  for (const platform of ['', undefined, 'someday-ai', 7]) { listed[0].platform = platform; await assert.rejects(call([8]), { code: 'unknown_ai_provider' }); }
  await assert.rejects(call([77]), { code: 'unknown_ai_provider' });
  await assert.rejects(call([8], { api: async () => { throw new Error('offline'); } }), /offline/, '읽지 못하면 묻지도 보내지도 않아요');
});

test('설정(S2B-28): 연결하지 않은 플랫폼의 허용은 스위치 줄에 없으니 따로 보여 거둘 수 있어요', () => {
  const rooms = [{ id: 42, spaceId: 9, title: '개발' }, { id: 43, spaceId: 9, title: '이도윤', dm: { id: 2 } }];
  const dm = botGrant('codex', 'service', 43);
  const space = { provider: 'codex', scope: 'service', spaceId: 9, version: 1, roomIds: [42] };
  const list = (ids) => separateGrants([service, space, dm], rooms, [{ id: 9 }], ids);
  assert.deepEqual(list([]), [service, space, dm], '에이전트를 하나도 잇지 않은 사람');
  assert.deepEqual(list(['claude']), [service, space, dm], '다른 플랫폼만 이은 사람');
  assert.deepEqual(list(['codex']), []);
});

test('unavailable provider or another owner never inherits a default platform', async () => {
  const base = { roomId: 42, userId: 1 };
  for (const options of [
    { meta: { aiMentions: [2] } },
    { meta: { aiMentions: [2] }, members: [{ userId: 2, ai: 'none' }] },
    { meta: { svcMentions: [8] }, svcBots: [{ id: 8, ownerId: 2 }], getBot: () => assert.fail() },
    { meta: { svcMentions: [8] }, svcBots: [{ id: 8, ownerId: 1 }], getBot: () => ({ id: 7, settings: { platform: 'codex' } }) },
  ]) await assert.rejects(botGrants({ ...base, ...options }), { code: 'unknown_ai_provider' });
  // 플랫폼은 정해져 있지만 설정을 확인하지 못한 봇은 까닭이 달라요(할 일: 봇 설정을 보고 다시 저장)
  await assert.rejects(ownedServiceGrant(8, null, 1, () => ({ id: 8, ownerId: 1, settingsUnsigned: true, settings: { platform: 'codex' } })), { code: 'bot_settings_unsigned' });
  assert.match(koT('composer.consent.unsigned'), /봇 화면에서 .*\[그대로 사용\]/);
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

test('서비스 봇의 자동 실행은 직접 시키는 일만 허용했으면 한 번 더 물어요(정함 149). 표지를 적어 두는 서버에만 적고, 모르는 옛 서버에서는 지금처럼 해요', async () => {
  const keeps = (tells) => {
    let grants = [];
    const sent = [];
    const api = async (method, path, data) => {
      for (const d of method === 'PUT' ? data.changes || [data] : []) {
        sent.push(d);
        const { allowed, ...grant } = d;
        if (!tells && 'auto' in grant) throw Error('bad_ai_consent');
        grants = grants.filter((g) => !(g.provider === grant.provider && g.scope === grant.scope && g.roomId === grant.roomId));
        if (allowed) grants.push(grant);
      }
      return { grants, tells: true, ...(tells ? { auto: true } : {}) };
    };
    return { sent, api, put: (list) => { grants = list; } };
  };
  const auto = { ...service, auto: true };
  const asked = [];
  const ask = (grant, more) => { asked.push([grant, more]); return true; };
  const s = keeps(true);
  s.put([service]);
  assert.equal(await requireGrants(s.api, [service], () => assert.fail(), current), true, '직접 시키는 일은 앞의 허용 그대로');
  assert.equal(await requireGrants(s.api, [auto], ask, current), true);
  assert.deepEqual([asked, s.sent], [[[auto, { posts: null, files: false, call: false, again: true, off: [] }]], [{ ...auto, allowed: true }]]);
  assert.equal(await requireGrants(s.api, [auto], () => assert.fail(), current), true, '다시 묻지 않아요');
  // 처음부터 묻는 창과 설정의 스위치는 자동 실행까지 말하니 함께 적어요. 다른 용도와 거두기에는 적지 않아요
  s.put([]);
  s.sent.length = 0;
  await requireGrants(s.api, [service, personal], ask, current);
  assert.deepEqual(asked.slice(1).map(([, more]) => more.again), [false, false]);
  await readConsents(s.api, { ...service, allowed: false });
  await readConsents(s.api, { changes: [{ ...personal, allowed: true }, { ...service, allowed: true }] });
  assert.deepEqual(s.sent, [{ ...auto, allowed: true }, { ...personal, allowed: true }, { ...service, allowed: false }, { ...personal, allowed: true }, { ...auto, allowed: true }]);
  const old = keeps(false);
  old.put([service]);
  assert.equal(await requireGrants(old.api, [auto], () => assert.fail(), current), true, '옛 서버: 앞의 허용으로 봐요');
  old.put([]);
  assert.equal(await requireGrants(old.api, [auto], () => true, current), true);
  assert.deepEqual(old.sent, [{ ...service, allowed: true }]);
});

test('자동 실행을 켜거나 다시 할 때만 자동 실행의 허용을 물어요. 직접 시킨 일의 [다시 시도]는 앞의 허용으로 해요', async () => {
  const asked = [];
  const svc = { approveService: async (...args) => { asked.push(args); return true; } };
  const b = { id: 3, state: 'on', places: [{ roomId: 42 }], settings: { platform: 'claude' } };
  await approveAuto(svc, b, { kind: 'schedule', action: 'ai', targetRoom: 42 });
  await approveAuto(svc, b, { kind: 'webhook', action: 'raw' });
  for (const kind of ['chat', 'manual', 'mention', 'schedule', 'webhook', 'ext']) await approveRetry(svc, b, { kind, roomId: 42 });
  assert.deepEqual(asked, [[3, 42, true], [3, 42, false], [3, 42, false], [3, 42, false], [3, 42, true], [3, 42, true], [3, 42, true]]);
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

// 좁은 쪽('이 채널만')이 먼저 골라져요(2026-12-22 결정 45: 게임 한 판을 열려다 워크스페이스 전체에 동의하지 않게)
test('eligible channels offer both scopes with this channel preselected, and the dialog requires explicit approval', async () => {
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
      assert.match(radios[0], /aria-checked="true"/);
      assert.match(radios[1], /aria-checked="false"/);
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
      // 에이전트에 보내는 자료는 설정의 제 탭('개인정보와 안전' 묶음, 2026-12-23 확정 시안). 탭 이름과 제목이 같은 글이고, 에이전트 연결 탭에는 다시 두지 않아요.
      const consent = render(Settings, { user, rooms, prefs: {}, initialTab: 'consent' });
      assert.match(consent, /data-tab="consent"[^>]*aria-(?:selected|current)="(?:true|page)"|aria-(?:selected|current)="(?:true|page)"[^>]*data-tab="consent"/);
      assert.ok(consent.includes(`<h2>${heading}</h2>`));
      const ai = render(Settings, { user, rooms, prefs: {}, initialTab: 'ai' });
      assert.ok(ai.includes('data-tab="consent"') && !ai.includes(`<h2>${heading}</h2>`));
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

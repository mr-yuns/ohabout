// 남의 서비스 봇 부르기(S2B-28, 정함 140): 주인이 넓혀 준 봇을 부르면 누구의 봇에게, 어느 플랫폼으로 가는지 한 번 묻고 기억해요.
// 주인의 앱은 지금 설정의 플랫폼 이름만 서버에 적어 두고, 이 이름을 모르는 서버에는 아무것도 보내지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundle, screen } from './botScreen.mjs';
import { createSvcIpc } from '../electron/serviceBots/ipc.mjs';
import { generateKeyPair, generateSignKeyPair } from '../core/e2ee.mjs';
import { sealAtRest, sealOwned } from '../core/sealed.mjs';

const UI = await bundle({ useBotConsent: 'components/BotConsent.jsx', ConsentRooms: 'components/BotConsent.jsx' });
const me = (() => { const k = generateKeyPair(); return { userId: 1, publicKey: k.publicKey, privateKey: k.privateKey, ...generateSignKeyPair() }; })();

test('부르면 묻는 창에 누구의 어느 봇인지와 플랫폼이 보이고, [보내기]면 그 플랫폼의 허용이 저장돼요. 다음에는 묻지 않아요', async (t) => {
  const grants = [];
  const puts = [];
  let platform = 'codex';
  const ui = await screen(t, {
    svcBot: async () => assert.fail('남의 봇 설정은 읽지 않아요'),
    api: async (m, p, b) => {
      if (p === '/api/rooms/42/svc-bots') return { bots: [{ id: 8, ownerId: 2, ownerName: '이도윤', name: 'CI 지킴이', canAsk: true, platform }] };
      if (m === 'PUT') { puts.push(b); const { allowed, ...g } = b; if (allowed) grants.push(g); }
      return { grants };
    },
  });
  let result;
  const Screen = () => {
    const consent = UI.useBotConsent('a', [], 1);
    const go = () => { result = consent.channel({ roomId: 42, meta: { svcMentions: [8] }, members: [], svcBots: [{ id: 8, ownerId: 2 }], userId: 1 }); result.catch(() => {}); };
    return ui.React.createElement('div', null, ui.React.createElement('button', { type: 'button', onClick: go }, '부르기'), consent.dialog);
  };
  await ui.show(Screen, {});
  await ui.press('부르기');
  assert.match(ui.text(), /Codex · OpenAI에 서비스 봇 자료를 보낼까요\?/);
  assert.match(ui.text(), /부르는 봇이도윤님의 ‘CI 지킴이’/);
  await ui.press('보내기');
  assert.deepEqual(await result, { svcMentions: [8] });
  assert.deepEqual(puts, [{ provider: 'codex', scope: 'service', roomId: 42, version: 1, allowed: true }], '이름은 서버에 보내지 않아요');
  await ui.press('부르기');
  assert.deepEqual(await result, { svcMentions: [8] });
  assert.equal(puts.length, 1, '기억해서 다시 묻지 않아요');
  // 주인이 플랫폼을 바꿈: 몰래 넘어가지 않고 새 플랫폼으로 다시 물어요
  platform = 'claude';
  await ui.press('부르기');
  assert.match(ui.text(), /Claude Code · Anthropic에/);
  await ui.press('보내지 않기');
  assert.equal(await result, null);
  assert.equal(puts.length, 1);
  // 주인이 정하지 않았거나 알 수 없음: 까닭을 말하고 보내지 않아요
  platform = '';
  await ui.press('부르기');
  await assert.rejects(result, /플랫폼을 확인하지 못해 보내지 않았어요/);
});

test('보내기 직전에 다시 읽었더니 봇이 멈춰 있으면(정함 176): 허용을 묻지 않고 바로 까닭을 말해요', async (t) => {
  const ui = await screen(t, { api: async (m, p) => (p === '/api/rooms/42/svc-bots' ? { bots: [{ id: 8, ownerId: 2, ownerName: '이도윤', name: 'CI 지킴이', canAsk: true, platform: 'codex', state: 'paused' }] } : assert.fail(p)) });
  let result;
  const Screen = () => {
    const consent = UI.useBotConsent('a', [], 1);
    const go = () => { result = consent.channel({ roomId: 42, meta: { svcMentions: [8] }, members: [], svcBots: [{ id: 8, ownerId: 2, state: 'on' }], userId: 1 }, 'send'); result.catch(() => {}); };
    return ui.React.createElement('div', null, ui.React.createElement('button', { type: 'button', onClick: go }, '부르기'), consent.dialog);
  };
  await ui.show(Screen, {});
  await ui.press('부르기');
  await assert.rejects(result, /^Error: 쉬고 있어서 부를 수 없는 봇이 있어요\.$/);
  assert.doesNotMatch(ui.text(), /보낼까요/);
});

const settings = (platform) => ({ platform, permission: 'ask', purpose: '비밀 목적', model: 'secret-model', folder: '/Users/me/secret' });
const ipcOf = (bots, extra = {}) => {
  const patches = [];
  const api = async (m, p, b) => {
    if (m === 'GET' && p === '/api/svc-bots') return { bots };
    if (m === 'PATCH') { patches.push([p, b]); if (extra.fail) throw extra.fail; return { bot: { ...bots[0], ...b, rev: b.sealed ? b.baseRev + 1 : b.baseRev } }; }
    return {};
  };
  return { patches, ipc: createSvcIpc({ api, me: () => me, device: () => 'mac', runner: {}, home: { state: () => ({}), files: () => ({}) }, respond: () => true }) };
};
const row = (id, value, extra = {}) => ({ id, rev: 3, hostDevice: 'mac', sealed: value ? sealOwned(value, me, { key: `svcbot:${id}`, rev: 3 }) : '', ...extra });

test('주인의 앱: 설정을 저장할 때 플랫폼 이름만 함께 적고, 비어 있거나 다른 봇은 목록을 읽을 때 맞춰요', async () => {
  const { patches, ipc } = ipcOf([
    row(1, settings('claude'), { platform: '' }), row(2, settings('codex'), { platform: 'claude' }), row(3, settings('claude'), { platform: 'claude' }),
    row(4, null, { platform: '' }), row(5, settings('claude')), { ...row(6, null, { platform: '' }), sealed: sealAtRest(settings('claude'), me, { key: 'svcbot:6', rev: 3 }) },
  ]);
  await ipc.list();
  assert.deepEqual(patches, [['/api/svc-bots/1', { platform: 'claude', baseRev: 3 }], ['/api/svc-bots/2', { platform: 'codex', baseRev: 3 }]],
    '맞는 것 · 설정이 없는 것 · 이 이름을 모르는 서버(5) · 주인 서명이 없는 설정(6)은 보내지 않아요');
  patches.length = 0;
  await ipc.saveSettings(1, settings('codex'), 3);
  const [[path, body]] = patches;
  assert.deepEqual([path, Object.keys(body).sort(), body.platform], ['/api/svc-bots/1', ['baseRev', 'platform', 'sealed'], 'codex']);
  assert.doesNotMatch(JSON.stringify(body), /비밀 목적|secret/, '모델·폴더·하는 일은 잠근 채로만');
  // 적지 못해도 목록은 그대로 보여요
  const off = ipcOf([row(1, settings('claude'), { platform: '' })], { fail: new Error('offline') });
  assert.equal((await off.ipc.list())[0].settings.platform, 'claude');
});

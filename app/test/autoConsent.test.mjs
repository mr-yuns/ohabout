// 자동 실행이 보내기 허용을 따르게 맞추기(electron/serviceBots/autoConsent.mjs, D-52 · 정함 132): 정한 적 없으면 물을 목록에 넣고, 거두거나 거절하면 정말 끄고, 다시 허용하면 그렇게 꺼진 것만 켜요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoGrant } from '../core/serviceBotAuto.mjs';
import { createAutoConsent, grantState } from '../electron/serviceBots/autoConsent.mjs';

const ROOM = 50;
const grant = (roomId = null, provider = 'claude') => ({ provider, scope: 'service', roomId, version: 1 });
const need = (...at) => ({ ...grant(...at), auto: true }); // 자동 실행까지 물은 허용(정함 149)
const bot = (id, extra = {}) => ({ id, state: 'on', hostDevice: 'mac-a', places: [{ roomId: ROOM }], settings: { platform: 'claude' }, ...extra });
const trg = (id, extra = {}) => ({ id, kind: 'schedule', action: 'ai', state: 'on', targetRoom: null, ...extra });
const settle = () => new Promise((r) => setTimeout(r, 25));

/** 서버처럼 움직이는 가짜: pausedBy 의 규칙은 server/test/svcTriggers.test.js 가 봐요 */
function world({ bots = [bot(3)], triggers = { 3: [trg(1)] }, grants = [], revoked = [], held = [], marks = false } = {}) {
  const w = { bots, triggers, grants, revoked, held, said: [], patches: [], asks: [], order: [], me: 'a', fail: null, on: true };
  w.auto = createAutoConsent({
    bots: async () => { w.order.push('bots'); if (w.fail) throw w.fail; return w.bots; },
    triggers: async (id) => { w.order.push('triggers'); return w.triggers[id] || []; },
    consents: async () => { w.order.push('consents'); return { grants: w.grants, revoked: w.revoked, ...(marks ? { auto: true } : {}) }; },
    api: async (method, path, body) => {
      const id = Number(path.split('/').at(-1));
      const t = Object.values(w.triggers).flat().find((x) => x.id === id);
      w.patches.push([method, id, body.state, body.pausedBy]);
      t.state = body.state; t.pausedBy = body.state === 'paused' ? body.pausedBy : undefined;
      return { trigger: t };
    },
    who: () => w.me, online: () => w.on, held: () => w.held, said: { get: () => w.said, set: (rows) => { w.said = rows; } },
    changed: (asks) => { w.asks = asks; }, waitMs: 1, settleMs: 80, retryMs: 5,
  });
  w.sync = async () => { w.auto.poke(); await settle(); };
  return w;
}

test('허용의 단위는 봇에게 직접 시킬 때와 같아요: 결과를 올리는 채널이 있으면 그 채널, 없으면 개인. 그대로 올리기·멘션·플랫폼 없는 봇은 묻지 않아요', () => {
  assert.deepEqual(autoGrant(bot(3), trg(1)), need());
  assert.deepEqual(autoGrant(bot(3), trg(1, { targetRoom: ROOM })), need(ROOM));
  assert.deepEqual(autoGrant(bot(3), trg(1, { targetRoom: 99 })), need(), '봇이 없는 채널에는 올리지 않으니 개인');
  for (const kind of ['webhook', 'github', 'lookaround', 'upkeep']) assert.deepEqual(autoGrant(bot(3), { kind }), need(), kind);
  assert.equal(autoGrant(bot(3), trg(1, { kind: 'webhook', action: 'raw' })), null);
  assert.equal(autoGrant(bot(3), { kind: 'mention', action: 'ai' }), null);
  assert.equal(autoGrant(bot(3, { settings: {} }), trg(1)), null);
  assert.equal(autoGrant(bot(3, { settings: null }), trg(1)), null);
  assert.deepEqual([grantState({ grants: [grant()] }, grant()), grantState({ grants: [], revoked: [grant()] }, grant()), grantState({ grants: [], revoked: [] }, grant())], ['yes', 'off', 'ask']);
});

test('새 버전 전부터 켜 둔 것: 끄지 않고 물을 목록에 넣어요. 같은 허용이면 한 번만 묻고, 꺼진 것·쉬는 봇·돌릴 Mac 이 없는 봇·이미 허용한 것은 묻지 않아요', async () => {
  const w = world({
    bots: [bot(3), bot(4), bot(5, { state: 'paused' }), bot(6, { hostDevice: '' }), bot(7, { settings: { platform: 'codex' } })],
    triggers: { 3: [trg(1), trg(2, { targetRoom: ROOM }), trg(9, { state: 'paused' })], 4: [trg(3)], 5: [trg(4)], 6: [trg(5)], 7: [trg(6)] },
    grants: [grant(null, 'codex')],
  });
  await w.sync();
  assert.deepEqual(w.asks, [{ ...need(), botIds: [3, 4] }, { ...need(ROOM), botIds: [3] }]);
  assert.deepEqual(w.auto.asks(), w.asks);
  assert.deepEqual(w.patches, []);
  assert.equal(w.order.at(-1), 'consents', '허용은 맨 뒤에 읽어요(허용하고 바로 켠 것을 옛 허용으로 끄지 않게)');
});

test('거절: 그 허용이 필요한 자동 실행을 모두 끄고(까닭 consent), 다른 채널 것은 그대로. 다시 허용하면 그렇게 꺼진 것만 켜져요', async () => {
  const w = world({ bots: [bot(3), bot(4)], triggers: { 3: [trg(1), trg(2, { targetRoom: ROOM })], 4: [trg(3), trg(4, { state: 'paused' })] } });
  await w.sync();
  await w.auto.decline({ ...grant(), botIds: [3, 4] });
  await settle();
  assert.deepEqual(w.patches, [['PATCH', 1, 'paused', 'consent'], ['PATCH', 3, 'paused', 'consent']]);
  assert.deepEqual(w.asks, [{ ...need(ROOM), botIds: [3] }], '답한 것은 다시 묻지 않아요');
  assert.deepEqual(w.said, [need()]);
  w.patches.length = 0;
  w.grants = [grant()];
  await w.sync();
  assert.deepEqual(w.patches, [['PATCH', 1, 'on', 'consent'], ['PATCH', 3, 'on', 'consent']], '사람이 끈 4번은 그대로');
  assert.deepEqual(w.said, [], '거절한 기억도 지워요');
});

test('설정에서 거두면 켜져 있던 것이 꺼지고, 다시 허용하면 이어져요. 워크스페이스 전체 허용도 그 채널의 허용으로 봐요', async () => {
  const w = world({ triggers: { 3: [trg(1), trg(2, { targetRoom: ROOM })] }, grants: [grant(), { provider: 'claude', scope: 'service', spaceId: 9, roomIds: [ROOM], version: 1 }] });
  await w.sync();
  assert.deepEqual([w.patches, w.asks], [[], []]);
  w.revoked = [w.grants.shift()];
  await w.sync();
  assert.deepEqual(w.patches, [['PATCH', 1, 'paused', 'consent']]);
  assert.deepEqual(w.asks, [], '거둔 것을 다시 묻지 않아요');
  w.patches.length = 0;
  w.grants.push(...w.revoked.splice(0));
  await w.sync();
  assert.deepEqual(w.patches, [['PATCH', 1, 'on', 'consent']]);
});

test('기다리는 실행을 어떻게 할지: 허용 · 거둠 · 자동 실행이 꺼짐 · 부르기에 보내지 않기로 함 · 아직 정하지 않음', async () => {
  const w = world();
  const at = { botId: 3, triggerId: 1 };
  assert.equal(await w.auto.decide(grant(), at), 'ask');
  w.triggers[3][0].state = 'paused';
  assert.equal(await w.auto.decide(grant(), at), 'gone', '사람이 끔: 보내지 않기로 한 것과 까닭이 달라요');
  w.triggers[3][0].pausedBy = 'consent';
  assert.equal(await w.auto.decide(grant(), at), 'no');
  assert.equal(await w.auto.decide(grant(), { botId: 3, triggerId: 77 }), 'gone', '지운 자동 실행');
  assert.equal(await w.auto.decide(grant(), { botId: 3 }), 'ask', '연결의 직접 부르기');
  w.said = [need()];
  assert.equal(await w.auto.decide(grant(), { botId: 3 }), 'no');
  w.revoked = [grant()];
  assert.equal(await w.auto.decide(grant(), at), 'off');
  w.grants = [grant()];
  assert.equal(await w.auto.decide(grant(), at), 'yes');
});

test('자동 실행 없이 온 부르기가 기다리면 그것도 물을 목록에 넣어요', async () => {
  const w = world({ triggers: {}, held: [{ grant: need(), botId: 3, triggerId: null }] });
  await w.sync();
  assert.deepEqual(w.asks, [{ ...need(), botIds: [3] }]);
  // 기다리는 사이 봇이 쓰는 AI 를 바꿨거나 봇을 쉬게 했으면 옛 물음을 바로 거둬요
  w.bots = [bot(3, { settings: { platform: 'codex' } })];
  await w.sync();
  assert.deepEqual(w.asks, []);
  w.bots = [bot(3, { state: 'paused' })];
  await w.sync();
  assert.deepEqual(w.asks, []);
});

test('기다리는 자동 실행의 물음은 지금 설정을 따라요: 기다리는 사이 AI 를 바꾸거나 자동 실행을 끄면 옛 물음이 남지 않아요', async () => {
  const w = world({ held: [{ grant: need(), botId: 3, triggerId: 1 }] });
  await w.sync();
  assert.deepEqual(w.asks, [{ ...need(), botIds: [3] }]);
  w.bots = [bot(3, { settings: { platform: 'codex' } })];
  await w.sync();
  assert.deepEqual(w.asks, [{ ...need(null, 'codex'), botIds: [3] }], '새 AI 로 다시 물어요');
  w.grants = [need(null, 'codex')];
  await w.sync();
  assert.deepEqual(w.asks, [], '새 AI 를 허용했으면 옛 AI 는 묻지 않아요');
  w.grants = [];
  w.triggers[3][0].state = 'paused';
  await w.sync();
  assert.deepEqual(w.asks, []);
});

test('실행기가 지금 설정과 다른 허용을 계속 기다리면 그것도 물어요. 막 바꾼 것은 잠깐 두고 봐요. 보내지 않기로 하면 자동 실행은 켜 둔 채 그 일만 그만둬요', async () => {
  const w = world({ bots: [bot(3, { places: [{ roomId: ROOM }, { roomId: 60 }] })], triggers: { 3: [trg(1, { targetRoom: 60 })] }, grants: [grant(60)], held: [{ grant: need(ROOM), botId: 3, triggerId: 1 }] });
  const at = { botId: 3, triggerId: 1 };
  await w.sync();
  assert.deepEqual(w.asks, [], '실행기가 곧 다시 볼 수 있어요');
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(w.asks, [{ ...need(ROOM), botIds: [3] }], '다른 알림이 없어도 스스로 다시 봐요');
  assert.equal(await w.auto.decide(need(ROOM), at), 'ask');
  await w.auto.decline(need(ROOM));
  await settle();
  assert.equal(await w.auto.decide(need(ROOM), at), 'no');
  assert.deepEqual([w.triggers[3][0].state, w.patches], ['on', []]);
  w.held = [];
  await w.sync();
  assert.deepEqual(w.asks, []);
  // 지금 설정이 쓰는 허용이면 다시 켠 뒤에는 앞의 거절이 남지 않아요
  w.triggers[3][0].targetRoom = ROOM;
  assert.equal(await w.auto.decide(need(ROOM), at), 'ask');
  // 끈 자동 실행의 것은 묻지 않아요(실행기가 스스로 끝냄)
  Object.assign(w.triggers[3][0], { targetRoom: 60, state: 'paused' });
  Object.assign(w, { said: [], held: [{ grant: need(ROOM), botId: 3, triggerId: 1 }] });
  await w.sync();
  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(w.asks, []);
});

test('거절해 꺼진 것을 받은 그대로 올리기로 바꾸면 다시 켜고, 사람이 끈 것은 두어요', async () => {
  const off = { action: 'raw', kind: 'webhook', state: 'paused' };
  const w = world({ triggers: { 3: [trg(1, { ...off, pausedBy: 'consent' }), trg(2, off), trg(3, { state: 'paused', pausedBy: 'consent' })] } });
  await w.sync();
  assert.deepEqual(w.patches, [['PATCH', 1, 'on', 'consent']]);
});

test('예전에 직접 시키는 일만 허용했으면 자동 실행은 한 번 물어요(정함 149). 자동 실행까지 물은 허용이면 다시 묻지 않고, 표지를 모르는 서버에서는 지금처럼 허용으로 봐요', async () => {
  const w = world({ marks: true, bots: [bot(3), bot(4, { settings: { platform: 'codex' } })], triggers: { 3: [trg(1), trg(2, { targetRoom: ROOM })], 4: [] }, grants: [grant(), need(ROOM), grant(null, 'codex')] });
  await w.sync();
  assert.deepEqual(w.asks, [{ ...need(), again: true, botIds: [3] }], '자동 실행이 없는 봇의 것은 묻지 않아요');
  assert.equal(await w.auto.decide(grant(), { botId: 3, triggerId: 1 }), 'ask', '답하기 전에는 보내지 않고 기다려요');
  assert.equal(await w.auto.allowed(grant()), false);
  w.grants = [need(), need(ROOM)];
  await w.sync();
  assert.deepEqual([w.asks, await w.auto.decide(grant(), { botId: 3, triggerId: 1 }), await w.auto.allowed(grant())], [[], 'yes', true]);
  // 자동 실행은 보내지 않기로 해도 직접 시키는 일의 허용은 그대로예요: 자동 실행만 꺼요
  w.grants = [grant()];
  await w.sync();
  await w.auto.decline({ ...need(), again: true, botIds: [3] });
  await settle();
  assert.deepEqual([w.patches, w.asks, w.grants], [[['PATCH', 1, 'paused', 'consent']], [{ ...need(ROOM), botIds: [3] }], [grant()]]);
  await w.sync();
  assert.deepEqual(w.patches.length, 1, '거절한 것을 저절로 다시 켜지 않아요');
  const old = world({ grants: [grant()] });
  await old.sync();
  assert.deepEqual([old.asks, await old.auto.decide(grant(), { botId: 3, triggerId: 1 })], [[], 'yes']);
});

test('연결이 끊긴 동안에는 묻던 것을 그대로 두고, 계정이 바뀌면 앞 계정의 물음을 바로 보이지 않아요', async () => {
  const w = world();
  await w.sync();
  const { length } = w.order;
  w.on = false;
  await w.sync();
  assert.deepEqual([w.asks, w.auto.asks(), w.order.length], [[{ ...need(), botIds: [3] }], w.asks, length]);
  w.me = 'b';
  assert.deepEqual(w.auto.asks(), []);
});

test('읽지 못하면 아무것도 바꾸지 않고 다시 해요. 읽는 사이 계정이 바뀌면 그만둬요', async () => {
  const w = world({ revoked: [grant()] });
  w.fail = new Error('끊김');
  await w.sync();
  assert.deepEqual(w.patches, []);
  w.fail = null;
  await settle();
  assert.deepEqual(w.patches, [['PATCH', 1, 'paused', 'consent']], '저절로 다시 해요');
  const other = world({ revoked: [grant()] });
  const read = other.triggers;
  Object.defineProperty(other, 'triggers', { get() { other.me = 'b'; return read; } });
  other.auto.poke();
  await new Promise((r) => setTimeout(r, 4));
  assert.deepEqual(other.patches, [], '앞 계정의 허용으로 바꾸지 않아요');
});

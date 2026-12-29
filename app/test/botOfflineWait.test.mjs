// 끊긴 채 봇을 부른 글은 5분 안에 연결되면 한 번 보내고, 더 오래 끊겼으면 그만둬요(몇 시간 뒤에 AI 일이 갑자기 시작되지 않게).
// Mac·폰 입력칸이 같이 쓰는 useHeldSend 를 실제로 그려서 봐요. 보내는 줄(outbox)의 같은 규칙은 sendQueue.test.mjs.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { mountMini } from './support/miniDom.mjs';
import { BOT_HELD_MAX_MS, BOT_OFFLINE_WAIT_MS, botWaitOver, callsBot, countSince, heldSend } from '../src/lib/sendBlock.js';
import { useHeldSend } from '../src/lib/useHeldSend.js';

const MIN = 60_000;
const START = Date.UTC(2026, 11, 23, 9, 0);

// 입력칸 하나: set({ connected, ready, text … }) 로 값을 바꾸고 press() 로 보내기를 누름
async function composer(t, first, apis = ['Date', 'setTimeout']) {
  mock.timers.enable({ apis, now: START });
  t.after(() => mock.timers.reset());
  const m = await mountMini(t, act);
  const sent = [];
  let now = { key: 'draft:1', text: '@하늘봇 확인해 줘', stopped: false, ready: true, connected: true, bot: true, ...first };
  let held; let hold;
  function Probe(p) { [held, hold] = useHeldSend({ ...p, callsBot: () => p.bot, send: () => sent.push(p.text) }); return null; }
  const draw = () => m.render(React.createElement(Probe, now));
  await draw();
  return {
    sent, waiting: () => !!held, set: (over) => { now = { ...now, ...over }; return draw(); },
    press: (at) => act(async () => hold(false, 0, at)), pass: (ms) => act(async () => { mock.timers.tick(ms); }),
    sleep: (ms) => mock.timers.setTime(Date.now() + ms), // 잠듦: 시각만 지나고 타이머는 울리지 않음
  };
}

test('끊긴 채 봇을 부르고 5분 안에 연결되면 한 번만 보냄', async (t) => {
  const c = await composer(t, { connected: false });
  await c.press(); assert.ok(c.waiting());
  await c.pass(5 * MIN - 1000); assert.ok(c.waiting(), '4분 59초까지는 기다림');
  await c.set({ connected: true });
  assert.deepEqual(c.sent, ['@하늘봇 확인해 줘']);
  await c.set({ connected: false }); await c.set({ connected: true });
  assert.equal(c.sent.length, 1);
});

test('5분이 지나면 끊긴 채로도 기다리기를 그만두고, 나중에 연결돼도 보내지 않음(다시 누르면 보냄)', async (t) => {
  const c = await composer(t, { connected: false });
  await c.press(); await c.pass(5 * MIN);
  assert.equal(c.waiting(), false, '보내기 단추가 돌아옴');
  await c.pass(180 * MIN); await c.set({ connected: true });
  assert.deepEqual(c.sent, []);
  await c.press(); assert.equal(c.sent.length, 1);
});

test('컴퓨터가 잠들어 타이머가 멈췄어도 깨어나 연결된 그 순간 실제 시각으로 세어 보내지 않음', async (t) => {
  const c = await composer(t, { connected: false }, ['Date']);
  await c.press(); c.sleep(180 * MIN);
  assert.ok(c.waiting(), '타이머는 아직 울리지 않음');
  await c.set({ connected: true });
  assert.deepEqual([c.sent, c.waiting()], [[], false]);
});

test('잠깐 잠들었다가 5분 안에 깨어 연결되면 보냄', async (t) => {
  const c = await composer(t, { connected: false }, ['Date']);
  await c.press(); c.sleep(4 * MIN); await c.set({ connected: true });
  assert.equal(c.sent.length, 1);
});

test('파일을 올리거나 메시지를 여는 동안은 연결돼 있으면 시간을 세지 않고, 그사이 끊긴 시간만 셈', async (t) => {
  const c = await composer(t, { ready: false });
  await c.press(); await c.pass(15 * MIN); await c.set({});
  assert.ok(c.waiting(), '연결돼 있으면 5분보다 오래 걸려도 기다림');
  await c.set({ connected: false }); await c.pass(4 * MIN); await c.set({ connected: true });
  await c.set({ connected: false }); await c.pass(4 * MIN); // 다시 끊기면 새로 셈
  assert.ok(c.waiting());
  await c.set({ connected: true, ready: true });
  assert.equal(c.sent.length, 1);
});

test('봇을 부른 글은 올리기가 오래 걸려도 누른 때부터 30분까지만 기다림(잠든 시간 포함). 일반 글은 그대로 기다림', async (t) => {
  assert.equal(BOT_HELD_MAX_MS, 30 * MIN);
  const c = await composer(t, { ready: false });
  await c.press(); await c.pass(30 * MIN - 1000); assert.ok(c.waiting());
  await c.pass(1000); assert.equal(c.waiting(), false, '연결된 채로도 단추가 돌아옴');
  await c.set({ ready: true }); assert.deepEqual(c.sent, []);
  await c.set({ ready: false }); await c.press(); c.sleep(180 * MIN); await c.set({ ready: true });
  assert.deepEqual([c.sent, c.waiting()], [[], false], '잠들었다 깨어 올리기가 끝난 그 순간에도 지난 시간으로 셈');
  await c.set({ ready: false, bot: false, text: '보고서예요' }); await c.press(); await c.pass(180 * MIN); await c.set({ ready: true });
  assert.deepEqual(c.sent, ['보고서예요']);
});

test('다른 대화에 다녀와도 30분은 처음 누른 때부터 셈', async (t) => {
  const c = await composer(t, { ready: false });
  await c.press(Date.now() - 29 * MIN); assert.ok(c.waiting());
  await c.pass(MIN); assert.equal(c.waiting(), false);
});

test('봇을 부르지 않는 글은 예전처럼 연결될 때까지 기다림', async (t) => {
  const c = await composer(t, { connected: false, bot: false, text: '보고서예요' });
  await c.press(); await c.pass(60 * MIN); assert.ok(c.waiting());
  await c.set({ connected: true });
  assert.deepEqual(c.sent, ['보고서예요']);
});

test('메시지가 아직 열리지 않은 대화에서 누른 보내기도 5분까지만 기다림(어떤 글이든, 잠든 시간 포함)', async (t) => {
  const c = await composer(t, { ready: false, opening: true, bot: false, text: '안녕하세요' });
  await c.press(); await c.pass(4 * MIN); assert.ok(c.waiting());
  await c.set({ ready: true, opening: false }); assert.deepEqual(c.sent, ['안녕하세요']);
  await c.set({ ready: false, opening: true }); await c.press(); await c.pass(5 * MIN);
  assert.equal(c.waiting(), false, '단추가 끝없이 돌지 않음');
  await c.press(); c.sleep(180 * MIN); await c.set({ ready: true, opening: false });
  assert.equal(c.sent.length, 1, '몇 시간 뒤에 열려도 저절로 가지 않음');
});

test('기다리는 동안 글을 고치면 그만둠', async (t) => {
  const c = await composer(t, { connected: false });
  await c.press(); await c.set({ text: '@하늘봇 확인하지 마' }); assert.equal(c.waiting(), false);
  await c.set({ connected: true }); assert.deepEqual(c.sent, []);
});

test('규칙의 경계와 봇을 부르는 글 가리기', () => {
  const now = { key: 'a', text: 'b', ready: true, now: START + BOT_OFFLINE_WAIT_MS };
  assert.equal(heldSend({ key: 'a', text: 'b', offAt: START }, now), 'drop');
  assert.equal(heldSend({ key: 'a', text: 'b', offAt: START + 1 }, now), 'send');
  assert.equal(heldSend({ key: 'a', text: 'b', offAt: 0 }, now), 'send', '세지 않는 기다림');
  assert.equal(botWaitOver(0, START), false);
  const long = { key: 'a', text: 'b', offAt: 0, at: START + BOT_OFFLINE_WAIT_MS - BOT_HELD_MAX_MS };
  assert.deepEqual([heldSend(long, { ...now, bot: true }), heldSend(long, now), heldSend({ ...long, at: long.at + 1 }, { ...now, bot: true })], ['drop', 'send', 'send']);
  assert.deepEqual([countSince(0, true, 7), countSince(3, true, 7), countSince(3, false, 7)], [7, 3, 0]);
  assert.deepEqual([{ aiMentions: [2] }, { svcMentions: [3] }, { roomMacro: { item: 1 } }, { aiMentions: [] }, {}, undefined].map(callsBot), [true, true, true, false, false, false]);
});

test('Mac·폰 입력칸이 이 규칙을 씀: 봇을 부르는 글만 입력칸에서 5분까지 기다리고, 일반 글은 줄을 섬(폰은 질문을 끊긴 동안 보낼 수 없음)', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  const mac = read('../src/components/Composer.jsx');
  assert.match(mac, /if \(!connected && calls\.bot\) \{[^\n]*holdSend\(true\); return; \}/);
  assert.match(mac, /useHeldSend\(\{[\s\S]{0,900}connected, opening: !!keyWaiting,\n\s*callsBot: \(\) => asking \|\| !!callsIn\(members\)\.bot,/, '질문도 받는 사람의 에이전트가 조사를 시작하니 같은 제한');
  assert.match(mac, /bot: aiResolved\.ids\.length > 0 \|\| svc\.ids\.length > 0 \|\| !!macro \};/);
  const phone = read('../../mobile/src/ui/Composer.jsx');
  assert.match(phone, /const cut = offline && !online;/, '연결 띠가 떠 있어도 서버에 닿으면(다른 기기의 연결이 많아 실시간만 막힘) 막지 않음');
  assert.match(phone, /const canSend = !busy && !waiting && \(asking \? !cut && /);
  assert.match(phone, /const waitsNet = \(\) => !online && startsAi\(\);/);
  assert.match(phone, /if \(uploading \|\| waitsNet\(\)\) \{ holdSend\(\); return; \}/);
  assert.match(phone, /useHeldSend\(\{[\s\S]{0,360}connected: !waitsNet\(\), callsBot: startsAi,/);
  assert.match(phone, /const startsAi = \(\) => asking \|\| !!macroPick \|\| \(!dm && !thread && !!roomMacroOf\(text, null, roomBot\)\) \|\| botsIn\(\{ text, aiPicks \}, members\)\.ids\.length > 0 \|\| svcIn\(\{ text \}, members, svcBots\)\.ids\.length > 0;/);
});

// 허용을 저장하는 시트는 뜬 직후의 누름을 받지 않아요(정함 172): [보내기]를 두 번 두드린 손이 읽지 않은 허용을 저장하지 않게. Mac 은 app/test/consentSettle.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act } from 'react';
import { consentStore } from '../../app/test/support/consentStore.mjs';
import { handClock, tap } from '../../app/test/support/tap.mjs';
import { SETTLE_MS } from '../../app/src/lib/pressGuard.js';
import { load, phone, quietRoom } from './support/screen.mjs';

const { default: AiConsentPrompt } = await load('ui/AiConsentPrompt.jsx');
const { ConfirmSheet } = await load('ui/parts.jsx');
const bot = { provider: 'claude', scope: 'bot', roomId: 8, version: 1 };

async function open(t) {
  const net = consentStore({ rooms: { 1: [8] } });
  const pass = handClock(t);
  const s = await phone(t);
  const room = quietRoom({ epoch: 1, user: { id: 3 }, api: net.api });
  await s.open(AiConsentPrompt, { room, userId: 3, rooms: [{ id: 8, title: '점심방', spaceId: 1, joined: true }], spaces: [{ id: 1, name: '가나다 팀' }], toast: assert.fail });
  const settle = async () => { for (let i = 0; i < 4; i += 1) await s.settle(); };
  const ask = async () => { const out = {}; await act(async () => { room.requestAiConsent([bot], { post: 'send' }).then((v) => { out.answer = v; }); }); await settle(); return out; };
  const press = async (el, type) => { let e; await act(async () => { e = tap(typeof el === 'string' ? s.button(el) : el, type); await e.done; }); await settle(); return e; };
  return { ...s, net, pass, ask, press, box: () => s.all('[role="dialog"]')[0] };
}

test('[보내기]를 두 번 두드려도 두 번째 두드림은 묻는 시트의 답이 아니에요. 보고 누르면 바로 받아요', async (t) => {
  const p = await open(t);
  const out = await p.ask();
  for (const at of [100, 300, SETTLE_MS - 401]) {
    p.pass(at);
    for (const label of ['보내기', '봇 빼고 보내기']) assert.equal((await p.press(label)).prevented, true, label);
  }
  assert.deepEqual([out, p.net.puts], [{}, []]);
  assert.equal(p.all('[data-settling]').length, 0, '모양은 그대로');
  p.pass(1);
  await p.press('보내기');
  assert.equal(out.answer, true);
  assert.equal(p.net.puts.length, 1);
  assert.equal(p.all('[role="dialog"]').length, 0, '답하면 시트가 닫혀요');
});

test('뜬 직후 바탕을 두드려도 닫히지 않고, × 는 언제나 닫아요. 이어서 뜬 시트는 처음부터 다시 세요', async (t) => {
  const p = await open(t);
  const out = await p.ask();
  const back = async () => { await p.press(p.box().parentNode, 'PointerDown'); await p.press(p.box().parentNode); };
  p.pass(100);
  await back();
  assert.deepEqual(out, {});
  p.pass(SETTLE_MS);
  await back();
  assert.equal(out.answer, false);
  const next = await p.ask();
  p.pass(100);
  await p.press('봇 빼고 보내기');
  assert.deepEqual(next, {});
  await p.press(p.all('[data-close]')[0]);
  assert.equal(next.answer, false);
  assert.deepEqual(p.net.puts, []);
});

test('다른 확인 시트는 그대로예요: 뜬 직후의 누름도 받아요', async (t) => {
  const p = await open(t);
  let got = 0;
  await p.open(ConfirmSheet, { open: true, title: '지울까요?', onClose() {}, onConfirm: () => { got += 1; } });
  await p.press('지우기');
  assert.equal(got, 1);
});

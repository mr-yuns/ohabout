// 허용을 저장하는 창은 뜬 직후의 누름을 받지 않아요(정함 172): [보내기]를 두 번 누르거나 Enter 를 이어 누른 손이 읽지 않은 창의 답이 되지 않게.
// 폰은 mobile/test/consent-settle.test.mjs, 문의 규칙은 test/pressGuard.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act } from 'react';
import { consentStore } from './support/consentStore.mjs';
import { loadMac, mac } from './support/macScreen.mjs';
import { handClock, tap } from './support/tap.mjs';
import { SETTLE_KEY_MS, SETTLE_MS } from '../src/lib/pressGuard.js';

const UI = await loadMac({ useBotConsent: 'src/components/BotConsent.jsx#useBotConsent', Rooms: 'src/components/BotConsent.jsx#ConsentRooms', Modal: 'src/ui.jsx#Modal' });
const FILE = { id: 'f1', name: '배포 순서.md', size: 900 };

async function open(t) {
  const net = consentStore({ rooms: { 1: [8] } });
  const pass = handClock(t);
  const ui = await mac(t, UI, { room: { api: net.api } });
  const h = ui.h;
  let consent;
  const Ask = () => { consent = UI.useBotConsent('me', [], 1); return consent.dialog || null; };
  await ui.open(() => h(UI.Rooms.Provider, { value: { rooms: [{ id: 8, title: '점심방', spaceId: 1, joined: true }], spaces: [{ id: 1, name: '가나다 팀' }] } }, h(Ask)), {});
  const settle = async () => { for (let i = 0; i < 4; i += 1) await ui.settle(); };
  const send = async () => {
    const out = {};
    await act(async () => { consent.channel({ roomId: 8, meta: { aiMentions: [1] }, files: [FILE], members: [{ userId: 1, name: '나', ai: 'claude' }], userId: 1 }, 'send').then((meta) => { out.meta = meta; }); });
    await settle();
    return out;
  };
  /** 진짜 누름처럼 창을 감싼 문을 지나요 */
  const press = async (el, type, extra) => { let e; await act(async () => { e = tap(typeof el === 'string' ? ui.button(el) : el, type, extra); await e.done; }); await settle(); return e; };
  return { ...ui, net, pass, send, press, box: () => ui.all('[role="dialog"]')[0] };
}

test('[보내기]를 두 번 눌러도 두 번째 누름은 묻는 창의 답이 아니에요. 보고 누르면 바로 받아요', async (t) => {
  const ui = await open(t);
  const out = await ui.send();
  for (const at of [100, 300, SETTLE_MS - 401]) {
    ui.pass(at);
    for (const label of ['보내기', '봇 빼고 보내기', '가나다 팀 전체']) assert.equal((await ui.press(label, 'Click', { detail: 2 })).prevented, true, label);
    await ui.press(ui.all('[role="switch"]')[0]);
  }
  assert.deepEqual([out, ui.net.puts], [{}, []]);
  assert.equal(ui.all('[role="switch"]')[0].getAttribute('aria-checked'), 'true', '스위치도 그대로');
  // 받지 않는 동안에도 모양은 그대로: 흐려지지 않고 알리는 글도 없어요
  assert.equal(ui.all('[data-settling]').length, 0);
  ui.pass(1);
  await ui.press('보내기');
  assert.deepEqual(out, { meta: { aiMentions: [1] } });
  assert.equal(ui.net.puts.length, 2);
});

test('글쇠: 첫 초점은 단추가 아니라 창이라 이어 누른 Enter 가 아무것도 고르지 않고, 단추로 옮겨 간 글쇠도 1초는 받지 않아요', async (t) => {
  const ui = await open(t);
  const out = await ui.send();
  assert.equal(ui.doc.activeElement?.getAttribute('role'), 'dialog', '화면 읽기도 창의 제목부터');
  assert.equal(ui.box().getAttribute('tabindex'), '-1');
  assert.match(ui.box().getAttribute('aria-label'), /보낼까요\?$/);
  assert.equal(ui.all('button').some((b) => b.hasAttribute('data-autofocus') || b.hasAttribute('autofocus')), false);
  ui.pass(SETTLE_MS + 100);
  await ui.press('봇 빼고 보내기', 'Click', { detail: 0 });
  assert.deepEqual([out, ui.net.puts], [{}, []]);
  ui.pass(SETTLE_KEY_MS - SETTLE_MS);
  await ui.press('봇 빼고 보내기', 'Click', { detail: 0 });
  assert.deepEqual([out, ui.net.puts], [{ meta: {} }, []]);
});

test('× 는 언제나 닫고, 바깥은 자리 잡은 뒤에만 닫아요. 이어서 뜬 창은 처음부터 다시 세요', async (t) => {
  const ui = await open(t);
  const out = await ui.send();
  const back = () => ui.box().parentNode;
  ui.pass(100);
  assert.equal((await ui.press(back(), 'MouseDown')).prevented, true);
  assert.deepEqual([out, !!ui.box()], [{}, true], '두 번째 누름이 바탕에 떨어져도 그대로');
  ui.pass(SETTLE_MS);
  await ui.press(back(), 'MouseDown');
  assert.deepEqual([out, !!ui.box()], [{ meta: null }, false]);
  const next = await ui.send();
  ui.pass(100);
  await ui.press('봇 빼고 보내기');
  assert.deepEqual(next, {}, '앞 창이 오래 떠 있었어도 새 창은 새로');
  await ui.press(ui.all('.modal-x')[0]);
  assert.deepEqual([next, ui.net.puts], [{ meta: null }, []]);
});

test('다른 창은 그대로예요: 첫 초점은 첫 칸이고 뜬 직후의 누름도 받아요', async (t) => {
  const ui = await open(t);
  let got = 0;
  await ui.open(() => ui.h(UI.Modal, { title: '지울까요?', onClose() {}, foot: ui.h('button', { type: 'button', 'data-autofocus': true, onClick: () => { got += 1; } }, '지우기') }), {});
  assert.equal(ui.doc.activeElement?.textContent, '지우기');
  await ui.press('지우기');
  assert.equal(got, 1);
});

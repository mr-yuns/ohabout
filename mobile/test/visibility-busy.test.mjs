// 채널 설정의 공개 범위(폰): 비공개로 바꾸는 데 몇 초 걸려도 바뀐 것처럼 보이지 않고, 두 번 보내지 않고, 화면을 닫아도 이어져요(@app/lib/roomVisibility.js, Mac 과 같음).
import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { server } from './support/stage.mjs';
import { mountMini } from '../../app/test/support/miniDom.mjs';
import { i18nFor } from '../../app/core/i18n/index.mjs';

test.after(() => server.close());
globalThis.requestAnimationFrame ||= (fn) => setTimeout(fn, 0);
globalThis.cancelAnimationFrame ||= clearTimeout;
const { t } = i18nFor('ko');
const wait = async (ms = 5) => { for (let left = ms; left >= 0; left -= 10) await act(() => new Promise((r) => { setTimeout(r, 10); })); };
const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps'))];
const PRIVATE = t('room.dlg.visPrivate'), PUBLIC = t('room.dlg.visPublic');

async function open(tt, roomId) {
  const { default: RoomSettings } = await server.ssrLoadModule('/src/ui/RoomSettings.jsx');
  const { I18nProvider } = await server.ssrLoadModule('@app/lib/i18n.jsx');
  const sent = [], held = [], toasts = [];
  const c = { user: { id: 4 }, spaces: [], rooms: [], back() {}, go() {}, refreshAll: async () => {}, toast: (...x) => toasts.push(x), room: { on() {}, off() {}, api: async (method, url, body) => {
    if (method === 'PATCH') { sent.push(body); return new Promise((ok, no) => { held.push({ ok, no }); }); }
    if (url.startsWith(`/api/rooms/${roomId}?`)) return { room: { id: roomId, title: '출시', kind: 'discussion', visibility: 'public', historyVisible: true }, me: { userId: 4 }, tasks: [], canEditContext: true, canEditGuide: true };
    return new Promise(() => {}); // 채널 봇 읽기는 보지 않아요
  } } };
  const dom = await mountMini(tt, act);
  Object.assign(window, { matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }) });
  document.documentElement.html = true;
  const make = document.createElement;
  document.createElement = (tag) => Object.assign(make(tag), { animate: () => ({ cancel() {} }) });
  const draw = async () => { await dom.render(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(RoomSettings, { c, roomId, start: 'visibility' }))); await wait(30); };
  const row = (label) => [...document.body.querySelectorAll('.pm-opt')].find((b) => b.querySelector('b').textContent === label);
  const look = (label) => { const b = row(label); return { on: b.getAttribute('aria-checked') === 'true', busy: b.getAttribute('aria-busy') === 'true', spin: !!b.querySelector('.spin') }; };
  await draw();
  return { sent, toasts, draw, look, close: () => dom.render(null),
    press: async (label) => { await act(async () => { props(row(label)).onClick({ preventDefault() {} }); }); await wait(); },
    answer: async (error) => { const { ok, no } = held.shift(); await act(async () => { if (error) no(new Error(error)); else ok({}); }); await wait(450); } };
}

test('비공개로 바꾸는 동안 고른 줄에서 돌고, 아직 공개로 보이며, 다시 눌러도 한 번만 보낸다', async (tt) => {
  const s = await open(tt, 81);
  await s.press(PRIVATE);
  assert.deepEqual([s.look(PRIVATE), s.look(PUBLIC)], [{ on: false, busy: true, spin: true }, { on: true, busy: false, spin: false }]);
  await s.press(PRIVATE); await s.press(PUBLIC);
  assert.deepEqual(s.sent, [{ visibility: 'private' }]);
  await s.answer();
  assert.deepEqual([s.look(PRIVATE), s.look(PUBLIC), s.toasts], [{ on: true, busy: false, spin: false }, { on: false, busy: false, spin: false }, []]);
});

test('바꾸는 중에 화면을 닫아도 이어지고, 다시 열면 도는 표시가 남아 있으며, 실패는 알림으로 알리고 공개로 남는다', async (tt) => {
  const s = await open(tt, 82);
  await s.press(PRIVATE);
  await s.close(); await s.draw();
  assert.equal(s.look(PRIVATE).spin, true);
  await s.press(PRIVATE);
  assert.equal(s.sent.length, 1);
  await s.close();
  await s.answer('연결할 수 없어요');
  assert.deepEqual(s.toasts, [['연결할 수 없어요', 'bad']]);
  await s.draw();
  assert.deepEqual([s.look(PUBLIC).on, s.look(PRIVATE).busy], [true, false]);
});

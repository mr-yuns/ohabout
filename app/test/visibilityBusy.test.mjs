// 채널 설정의 공개 범위(Mac): 비공개로 바꾸는 데 몇 초 걸려도 바뀐 것처럼 보이지 않고, 두 번 보내지 않고, 칸을 닫아도 실패를 알려요(lib/roomVisibility.js).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { act } from 'react';
import { forMenus } from './support/menuDom.mjs';
import { mountMini } from './support/miniDom.mjs';
import { i18nFor } from '../core/i18n/index.mjs';

const { t } = i18nFor('ko');
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-visibility-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
fs.writeFileSync(path.join(dir, 'entry.jsx'), [
  `export { default as RoomSettingsPane } from ${JSON.stringify(src('components/RoomSettingsPane.jsx'))};`,
  `export { I18nProvider } from ${JSON.stringify(src('lib/i18n.jsx'))};`,
].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [path.join(dir, 'entry.jsx')], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
globalThis.requestAnimationFrame ||= (fn) => setTimeout(fn, 0);
globalThis.cancelAnimationFrame ||= clearTimeout;
const ui = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const h = React.createElement;
const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps'))];

// 요청은 답을 줄 때까지 붙들려 있어요
async function open(tt, roomId, visibility = 'public') {
  const m = forMenus(tt, await mountMini(tt, act)), sent = [], held = [], toasts = [];
  m.view.room = { onEvent: () => () => {}, api: async (method, url, body) => {
    if (method !== 'PATCH') return new Promise(() => {}); // 채널 봇 읽기는 보지 않아요
    sent.push(body);
    return new Promise((ok, no) => { held.push({ ok, no }); });
  } };
  window.room = m.view.room;
  const room = { id: roomId, kind: 'discussion', title: '출시', visibility, historyVisible: true };
  const draw = (more = {}) => m.render(h(ui.I18nProvider, { locale: 'ko' }, h(ui.RoomSettingsPane, { snap: { room: { ...room, ...more }, me: { userId: 1 }, members: [], tasks: [], canEditContext: true }, space: null, startPage: 'visibility', onBack() {}, onToast: (...x) => toasts.push(x) })));
  const wait = (ms = 5) => act(async () => { await new Promise((done) => { setTimeout(done, ms); }); });
  const row = (label) => [...m.doc.body.querySelectorAll('.rs-pick')].find((b) => b.querySelector('b').textContent === label);
  const look = (label) => { const b = row(label); return { on: b.getAttribute('aria-checked') === 'true', busy: b.getAttribute('aria-busy') === 'true', spin: !!b.querySelector('.spin') }; };
  const press = async (label) => { await act(async () => { props(row(label)).onClick({ preventDefault() {} }); }); await wait(); };
  const answer = async (error) => { const { ok, no } = held.shift(); await act(async () => { if (error) no(typeof error === 'string' ? new Error(error) : error); else ok({}); }); await wait(450); };
  await draw();
  return { m, sent, toasts, draw, wait, look, press, answer, text: () => m.doc.body.textContent, said: () => m.doc.body.querySelector('.sr-only').textContent, close: () => m.render(null) };
}
const PRIVATE = t('room.dlg.visPrivate'), PUBLIC = t('room.dlg.visPublic');

test('비공개로 바꾸는 동안 고른 줄에서 돌고, 아직 공개로 보이며, 다시 눌러도 한 번만 보낸다', async (tt) => {
  const s = await open(tt, 71);
  await s.press(PRIVATE);
  assert.deepEqual([s.look(PRIVATE), s.look(PUBLIC)], [{ on: false, busy: true, spin: true }, { on: true, busy: false, spin: false }]);
  await s.press(PRIVATE);
  await s.press(PUBLIC);
  assert.deepEqual(s.sent, [{ visibility: 'private' }]);
  assert.equal(s.said(), t('room.dlg.saving'), '화면을 보지 않아도 알 수 있게');
  await s.answer();
  assert.equal(s.said(), '');
  assert.deepEqual([s.look(PRIVATE), s.look(PUBLIC)], [{ on: true, busy: false, spin: false }, { on: false, busy: false, spin: false }], '방의 값이 오기 전에도 끝난 값으로');
  await s.draw({ visibility: 'private' });
  assert.equal(s.look(PRIVATE).on, true);
});

test('실패하면 공개로 남고 그 자리에서 까닭을 보이며 다시 누를 수 있다', async (tt) => {
  const s = await open(tt, 72);
  await s.press(PRIVATE);
  await s.answer('연결할 수 없어요');
  assert.deepEqual([s.look(PUBLIC).on, s.look(PRIVATE).busy, s.toasts], [true, false, []]);
  assert.ok(s.text().includes('연결할 수 없어요'));
  await s.press(PRIVATE);
  assert.equal(s.sent.length, 2);
  await s.answer();
});

test('바꾸는 중에 칸을 닫아도 이어지고, 다시 열면 도는 표시가 남아 있으며, 닫은 뒤의 실패는 알림으로 알린다', async (tt) => {
  const s = await open(tt, 73);
  await s.press(PRIVATE);
  await s.close();
  await s.draw();
  assert.equal(s.look(PRIVATE).spin, true);
  await s.press(PRIVATE);
  assert.equal(s.sent.length, 1, '다시 열어 눌러도 두 번 보내지 않음');
  await s.close();
  await s.answer('연결할 수 없어요');
  assert.deepEqual(s.toasts, [['연결할 수 없어요', 73, 'error']]);
  await s.draw();
  assert.deepEqual([s.look(PUBLIC).on, s.look(PRIVATE).busy], [true, false]);
});

test('바꾸는 중에 계정을 바꿔 그만둔 것은 다음 계정에 실패로 알리지 않는다', async (tt) => {
  const s = await open(tt, 74);
  await s.press(PRIVATE);
  await s.close();
  await s.answer(Object.assign(new Error('다시 시도해 주세요'), { code: 'session_changed' }));
  assert.deepEqual(s.toasts, []);
});

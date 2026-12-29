// 채널 설정 › 입장 인사·매크로(MA4c-04~07·PA4-05): 스위치는 누르는 즉시, 글은 [저장] 하나, 쓰던 글은 다른 저장에 지워지지 않고, 실패한 까닭은 누른 자리에서 보여요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { setLocale } from '../core/i18n/index.mjs';
import { putToken } from '../src/lib/roomBotForm.js';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-roombot-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
async function bundle(entry, name) {
  const out = path.join(dir, name);
  await build({ entryPoints: [new URL(entry, import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
  return import(pathToFileURL(out).href);
}
const storage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.localStorage ??= storage;
globalThis.window ??= { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), localStorage: storage };
globalThis.requestAnimationFrame ??= (fn) => setTimeout(fn, 0);
globalThis.cancelAnimationFrame ??= clearTimeout;
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
const React = (await import('react')).default;
const { mountMini } = await import('./support/miniDom.mjs');
const { default: RoomBotPage } = await bundle('../src/components/RoomBotSettings.jsx', 'page.mjs');

const props = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps'))];
const tick = () => new Promise((r) => setTimeout(r, 5));

/** 서버 흉내: 어떤 변경에도 bot.rev 를 올려요(server/src/roomBot.js 와 같음). fail(요청)이 글을 돌려주면 그 까닭으로 거절해요. */
function fakeBot(seed = {}) {
  const s = { bot: { on: true, name: '', rev: 1, canEdit: true, ...seed.bot }, items: seed.items || [] };
  const calls = [];
  const srv = { s, calls, fail: null };
  srv.api = async (method, url, body) => {
    calls.push([method, url.replace('/api/rooms/3/bot', ''), body]);
    const why = method !== 'GET' && srv.fail?.(method, url, body);
    if (why) throw Object.assign(new Error(why), why === 'stale' ? { code: 'room_bot_stale' } : {});
    if (method === 'PATCH' && url.endsWith('/bot')) s.bot = { ...s.bot, ...body };
    if (method === 'POST') s.items = [...s.items, { id: 100 + s.items.length, rev: 1, mode: 'text', ...body }];
    if (method === 'PATCH' && /items\/\d+$/.test(url)) { const id = Number(url.split('/').pop()); const { baseRev: _, ...patch } = body; s.items = s.items.map((it) => (it.id === id ? { ...it, ...patch, rev: it.rev + 1 } : it)); }
    if (method !== 'GET') s.bot = { ...s.bot, rev: s.bot.rev + 1 };
    return structuredClone(s);
  };
  return srv;
}

async function open(t, srv, extra = {}) {
  setLocale('ko');
  const { container, render } = await mountMini(t, React.act);
  Object.assign(globalThis.window, { room: { api: srv.api, onEvent: () => () => {} }, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), localStorage: storage });
  const seen = { edited: [], done: 0 };
  const show = () => render(React.createElement(RoomBotPage, { key: seen.round = (seen.round || 0) + 1, roomId: 3, onEdited: (v) => seen.edited.push(v), onLeave() {}, onDone: () => { seen.done += 1; }, ...extra }));
  await show();
  await React.act(tick);
  const $ = (sel) => (sel.startsWith('#') ? container.querySelectorAll('input,textarea').find((el) => props(el).id === sel.slice(1)) : container.querySelector(sel)) || null;
  const all = (sel) => container.querySelectorAll(sel);
  const act = async (fn) => { await React.act(async () => { fn(); await tick(); }); };
  return {
    container, seen, $, all, show, again: async () => { await show(); await React.act(tick); },
    type: (el, value) => act(() => props(el).onChange({ target: { value }, currentTarget: el })),
    press: (el) => act(() => props(el).onClick({ currentTarget: el, stopPropagation() {}, preventDefault() {} })),
    save: () => all('button').filter((b) => b.textContent.startsWith('저장')),
    toggle: (label) => all('button').find((b) => props(b)?.role === 'switch' && props(b)['aria-label'] === label) || all('input').find((b) => props(b)['aria-label'] === label),
  };
}

test('글을 쓰는 동안 [저장]은 하나뿐이고, 다른 칸을 저장하거나 스위치를 눌러도 적던 봇 이름이 남아요', async (t) => {
  const srv = fakeBot({ items: [{ id: 1, kind: 'join', mode: 'text', on: true, rev: 1, text: '어서 와요' }] });
  const ui = await open(t, srv);
  assert.equal(ui.save().length, 1);
  await ui.type(ui.$('#rb-name'), '배포봇');
  await ui.type(ui.$('#rb-join'), '어서 와요, {name} 님');
  assert.equal(ui.save().length, 1);
  assert.equal(ui.seen.edited.at(-1), true);
  await ui.press(ui.toggle('입장 인사'));
  assert.deepEqual(srv.calls.at(-1), ['PATCH', '/items/1', { baseRev: 1, on: false }]);
  assert.equal(props(ui.$('#rb-name')).value, '배포봇');
  assert.equal(props(ui.$('#rb-join')).value, '어서 와요, {name} 님');
  await ui.press(ui.save()[0]);
  assert.equal(srv.s.bot.name, '배포봇');
  assert.equal(srv.s.items[0].text, '어서 와요, {name} 님');
  assert.equal(ui.seen.done, 1);
});

test('문구가 아직 없어도 스위치를 켜면 바로 저장돼요(예시 글로). 저장에 실패하면 스위치가 돌아오고 까닭이 보여요', async (t) => {
  const srv = fakeBot();
  const ui = await open(t, srv);
  srv.fail = () => '서버에 연결하지 못했어요.';
  await ui.press(ui.toggle('입장 인사'));
  assert.equal(props(ui.toggle('입장 인사'))['aria-checked'], false);
  assert.ok(ui.$('.pane-sub-note').textContent.includes('서버에 연결하지 못했어요.'));
  srv.fail = null;
  await ui.press(ui.toggle('입장 인사'));
  assert.deepEqual(srv.calls.at(-1), ['POST', '/items', { kind: 'join', on: true, text: '{name} 님, {channel}에 오신 걸 환영해요!' }]);
  assert.equal(props(ui.toggle('입장 인사'))['aria-checked'], true);
  assert.equal(ui.$('.pane-sub-note'), null);
  assert.equal(props(ui.$('#rb-join')).value, '{name} 님, {channel}에 오신 걸 환영해요!');
  assert.equal(ui.seen.edited.includes(true), false, '스위치만 눌렀으면 저장할 글이 없음');
});

test('저장에 실패하면 쓰던 글을 그대로 두고 까닭은 [저장] 위에 보여요. 칸을 닫았다 열어도 쓰던 글이 있어요', async (t) => {
  const srv = fakeBot({ items: [{ id: 1, kind: 'join', mode: 'text', on: true, rev: 1, text: '어서 와요' }] });
  const ui = await open(t, srv);
  await ui.type(ui.$('#rb-join'), '반가워요');
  srv.fail = () => 'stale';
  await ui.press(ui.save()[0]);
  assert.ok(ui.$('.pane-sub-note').textContent.startsWith('저장하면 다른 사람이 방금 바꾼'));
  assert.equal(props(ui.$('#rb-join')).value, '반가워요');
  assert.equal(ui.seen.done, 0);
  await ui.again();
  assert.equal(props(ui.$('#rb-join')).value, '반가워요');
  srv.fail = null;
  await ui.press(ui.save()[0]);
  assert.equal(srv.s.items[0].text, '반가워요');
  await ui.again();
  assert.equal(ui.seen.edited.at(-1), false);
});

test('저장하는 동안 더 쓴 글은 지워지지 않고, 화면도 닫히지 않아 이어서 저장할 수 있어요', async (t) => {
  const srv = fakeBot({ items: [{ id: 1, kind: 'join', mode: 'text', on: true, rev: 1, text: '어서 와요' }] });
  const send = srv.api; let go; const hold = new Promise((ok) => { go = ok; });
  srv.api = async (method, ...rest) => { if (method === 'PATCH') await hold; return send(method, ...rest); };
  const ui = await open(t, srv);
  await ui.type(ui.$('#rb-join'), '반가워요');
  await ui.press(ui.save()[0]);
  await ui.type(ui.$('#rb-join'), '반가워요. 공지부터 봐 주세요');
  await React.act(async () => { go(); await tick(); await tick(); });
  assert.equal(srv.s.items[0].text, '반가워요', '누른 때의 글로 저장');
  assert.equal(props(ui.$('#rb-join')).value, '반가워요. 공지부터 봐 주세요');
  assert.equal(ui.seen.done, 0);
  assert.equal(ui.seen.edited.at(-1), true);
  for (let i = 0; i < 100 && ui.save()[0].getAttribute('aria-busy') === 'true'; i += 1) await React.act(() => new Promise((ok) => setTimeout(ok, 20))); // 처리 중에는 눌리지 않아요
  await ui.press(ui.save()[0]);
  assert.equal(srv.s.items[0].text, '반가워요. 공지부터 봐 주세요');
  assert.equal(ui.seen.done, 1);
});

test('끈 매크로도 /이름이 그대로 보이고, 줄에는 스위치와 ⋯만 있어요', async (t) => {
  const srv = fakeBot({ items: [{ id: 5, kind: 'macro', mode: 'text', on: false, rev: 1, name: '배포체크', desc: '배포 전 점검', text: 'x' }] });
  const ui = await open(t, srv);
  const row = ui.$('.room-bot-macro');
  assert.equal(row.querySelector('.room-bot-macro-text').textContent, '/배포체크사용 안 함 · 보낼 문구 · 배포 전 점검');
  assert.equal(row.querySelectorAll('.chip').length, 0);
  const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.room-bot-macro-text \{ flex: 1 1 0; min-width: 0;/);
});

test('이름 넣기: 고른 자리에 {name} 을 넣고 그 뒤에 커서를 둬요', () => {
  assert.deepEqual(putToken('어서 와요', 0, 0, '{name}'), { text: '{name}어서 와요', caret: 6 });
  assert.deepEqual(putToken('AB', 1, 2, '{name}'), { text: 'A{name}', caret: 7 });
  assert.deepEqual(putToken('AB', undefined, undefined, '{channel}'), { text: 'AB{channel}', caret: 11 });
});

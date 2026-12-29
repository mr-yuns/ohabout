// 채널 화면의 조용한 동작(D-24): 사람에게 시키던 일을 앱이 저절로 해요. 부품은 Mac 과 함께 써요(app/src/lib).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { mount, read, server } from './support/stage.mjs';
import { mountMini } from '../../app/test/support/miniDom.mjs';

test.after(() => server.close());
const step = (ms) => act(() => new Promise((r) => setTimeout(r, ms)));
const wait = async (ms) => { for (let left = ms; left >= 0; left -= 10) await step(10); }; // 그리기는 act 가 끝날 때 되어 짧게 나눠 기다려요

test('목록 끝이 보이는 동안 누르지 않아도 지난 쪽을 이어 읽어요: 실패하면 멈추고, 찾은 것이 없으면 쉬어 가며', async (t) => {
  const { useReadOn, READ_ON_FAST, READ_ON_REST } = await server.ssrLoadModule('@app/lib/useReadOn.js');
  const before = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class { constructor(fn) { this.fn = fn; } observe() { this.fn([{ isIntersecting: true }]); } disconnect() {} };
  t.after(() => { globalThis.IntersectionObserver = before; });
  let pages = 0;
  let set;
  await mount(t, function Probe() {
    const [s, put] = React.useState({ loading: false, stop: false, count: 0, more: true });
    set = (x) => act(async () => put((o) => ({ ...o, ...x })));
    const { end } = useReadOn({ id: '1:test', ...s, onMore: () => { pages += 1; put((o) => ({ ...o, loading: true })); setTimeout(() => put((o) => ({ ...o, loading: false })), 15); } });
    end.current = {};
    return null;
  });
  const from = performance.now();
  const most = () => READ_ON_FAST + Math.floor((performance.now() - from) / READ_ON_REST); // 컴퓨터가 바빠 늦게 재도 맞게 실제 지난 시간으로
  await wait(400);
  assert.ok(pages >= READ_ON_FAST && pages <= most(), `잇달아 읽다가 다섯 쪽 뒤에는 쉬어요: ${pages}`);
  await wait(1050);
  assert.ok(pages > READ_ON_FAST && pages <= most(), `쉰 다음에도 이어 읽어요: ${pages}`);
  await set({ count: 3 });
  await wait(120);
  assert.ok(pages > READ_ON_FAST + 2, '새로 찾으면 다시 바로');
  await set({ stop: true });
  const had = pages;
  await wait(120);
  assert.equal(pages, had);
});

test('찾은 것 없이 스무 쪽을 읽으면 멈추고 [더 보기]를 둬요: 다시 열어도 멈춘 그대로, 누르면 이어 읽고, "없어요"라고 하지 않아요', async (t) => {
  const { READ_ON_STOP } = await server.ssrLoadModule('@app/lib/useReadOn.js');
  const { clearReads, dryOf, setDry } = await server.ssrLoadModule('@app/lib/roomReads.js');
  const { default: RoomShelf } = await server.ssrLoadModule('/src/ui/RoomShelf.jsx');
  const { I18nProvider } = await server.ssrLoadModule('@app/lib/i18n.jsx');
  const before = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class { constructor(fn) { this.fn = fn; } observe() { this.fn([{ isIntersecting: true }]); } disconnect() {} };
  t.after(() => { globalThis.IntersectionObserver = before; clearReads(); });
  let pages = 0;
  const shelf = { photo: [], file: [], link: [], act: [] };
  const Probe = () => {
    const [loading, setLoading] = React.useState(false);
    return React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(RoomShelf, { only: 'act', room: {}, roomId: 7, shelf, hasMore: true, loadingOlder: loading, onJump() {}, onFile() {},
      onLoadOlder: () => { pages += 1; setLoading(true); setTimeout(() => setLoading(false), 5); } }));
  };
  const dom = await mountMini(t, act);
  const show = async () => { await dom.render(null); await dom.render(React.createElement(Probe)); return dom.container; };
  setDry('7:act', READ_ON_STOP - 2); // 열여덟 쪽째까지 읽은 뒤
  const first = await show();
  for (let i = 0; i < 40 && dryOf('7:act') < READ_ON_STOP; i += 1) await wait(100);
  await wait(300);
  assert.equal(pages, 2);
  assert.match(first.textContent, /더 보기/);
  assert.doesNotMatch(first.textContent, /없어요/);
  await wait(1100);
  assert.equal(pages, 2, '멈춘 뒤에는 읽지 않음');
  const again = await show(); // 화면을 다시 열어도 저절로 스무 쪽을 또 읽지 않음
  await wait(200);
  assert.equal(pages, 2);
  const more = again.querySelectorAll('button').find((b) => b.textContent === '더 보기');
  await act(async () => more[Object.keys(more).find((k) => k.startsWith('__reactProps$'))].onClick({}));
  await wait(200);
  assert.ok(pages > 2, '누르면 이어 읽음');
});

test('읽는 표시를 그리기 전에 답이 와도 이어 읽어요: 답이 빨라 loading 이 한 번도 그려지지 않으면 목록 끝에서 멈춰 버리던 것', async (t) => {
  const { useReadOn } = await server.ssrLoadModule('@app/lib/useReadOn.js');
  const before = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class { constructor(fn) { this.fn = fn; } observe() { this.fn([{ isIntersecting: true }]); } disconnect() {} };
  t.after(() => { globalThis.IntersectionObserver = before; });
  let pages = 0;
  let stop;
  await mount(t, function Probe() {
    const [s, put] = React.useState({ loading: false, count: 0, more: true });
    stop = () => act(async () => put((o) => ({ ...o, more: false })));
    const { end } = useReadOn({ id: '3:test', ...s, onMore: async () => { pages += 1; put((o) => ({ ...o, loading: true })); await null; put((o) => ({ ...o, loading: false })); } });
    end.current = {};
    return null;
  });
  await wait(150);
  assert.ok(pages > 1, `찾은 것이 없어도 다음 쪽을 읽음(${pages}쪽)`);
  await stop();
});

test('이어 읽기는 사람이 볼 때만: 앱이 뒤로 가거나 다른 화면이 덮으면 멈추고, 다시 보이면 이어 읽어요', async (t) => {
  const { useReadOn } = await server.ssrLoadModule('@app/lib/useReadOn.js');
  const before = globalThis.IntersectionObserver;
  t.after(() => { globalThis.IntersectionObserver = before; });
  globalThis.IntersectionObserver = class { constructor(fn) { this.fn = fn; } observe() { this.fn([{ isIntersecting: true }]); } disconnect() {} };
  const heard = new Set();
  const list = { covered: false, closest: (sel) => (sel === '[inert]' && list.covered ? {} : null) }; // 목록 끝
  const own = { closest: () => null, contains: (el) => el === list }; // 목록이 있는 밀려 들어온 화면
  const sheet = { closest: () => null, contains: () => false }; // 그 위에 뜬 시트·사진 보기
  const doc = { modals: [own], querySelectorAll: () => doc.modals, addEventListener: (k, fn) => { if (k === 'visibilitychange') heard.add(fn); }, removeEventListener: (k, fn) => heard.delete(fn) };
  let pages = 0;
  let stop;
  await mount(t, function Probe() {
    const [s, put] = React.useState({ loading: false, count: 0, more: true });
    stop = () => act(async () => put((o) => ({ ...o, more: false })));
    const { end } = useReadOn({ id: '2:test', ...s, onMore: () => { pages += 1; put((o) => ({ ...o, loading: true })); setTimeout(() => put((o) => ({ ...o, loading: false, count: o.count + 1 })), 15); } });
    end.current = list;
    return null;
  });
  Object.assign(document, doc);
  await wait(120);
  assert.ok(pages > 1, '보이는 동안은 이어 읽음');
  const paused = async (name, on, back) => {
    on(); await wait(60);
    const had = pages;
    await wait(700);
    assert.equal(pages, had, `${name}: 멈춤`);
    back(); await wait(700);
    assert.ok(pages > had, `${name}: 다시 보이면 이어 읽음`);
  };
  const look = (hidden) => { document.hidden = hidden; for (const fn of [...heard]) fn(); };
  await paused('앱이 뒤로 감', () => look(true), () => look(false));
  await paused('다른 화면이 쌓임', () => { list.covered = true; }, () => { list.covered = false; });
  await paused('시트·사진 보기가 위에 뜸', () => doc.modals.push(sheet), () => doc.modals.pop());
  await stop(); await wait(60); // 읽던 쪽까지 끝내고 마쳐요
});

test('모아보기: 지난 쪽을 더 읽어 목록을 새로 만들어도 내용이 같은 줄은 다시 그리지 않아요', async () => {
  const { shelfOf, sameItem } = await server.ssrLoadModule('/src/ui/RoomShelf.jsx');
  const at = (id, x) => ({ id, authorName: '가온', createdAt: '2026-12-01T01:00:00.000Z', body: '', meta: {}, ...x });
  const now = () => [at(10, { body: 'https://example.com/a' }), at(11, { meta: { files: [{ id: 'f1', name: '순서.pdf', size: 1200 }] } }), at(12, { meta: { files: [{ id: 'f2', name: '화면.png', mime: 'image/png', size: 900 }] } }), at(13, { meta: { poll: { question: '언제?', options: ['1', '2'] } } })];
  const before = shelfOf(now(), String);
  const after = shelfOf([at(3, { body: 'https://example.com/older' }), ...now()], String);
  const room = {};
  for (const kind of ['photo', 'file', 'link', 'act']) {
    const [a, b] = [before[kind][0], after[kind][0]];
    assert.ok(a && a !== b, kind);
    assert.equal(sameItem({ kind, x: a, room, roomId: 1 }, { kind, x: b, room, roomId: 1 }), true, kind);
  }
  const poll = before.act[0];
  assert.equal(sameItem({ kind: 'act', x: poll, room, roomId: 1 }, { kind: 'act', x: { ...poll, closed: !poll.closed }, room, roomId: 1 }), false, '마감되면 다시 그림');
  assert.equal(sameItem({ kind: 'act', x: poll, room, roomId: 1 }, { kind: 'act', x: { ...poll, msg: { ...poll.msg, authorName: '나래' } }, room, roomId: 1 }), false, '이름이 바뀌면 다시 그림');
});

test('프로필의 [사용자 차단]은 내보내기와 같은 묻기 시트로 물어요(칸 안에 글과 단추가 끼어들지 않음)', async () => {
  const { BlockAsk } = await server.ssrLoadModule('/src/ui/Profile.jsx');
  const { I18nProvider } = await server.ssrLoadModule('@app/lib/i18n.jsx');
  const draw = (props) => renderToStaticMarkup(React.createElement(I18nProvider, { locale: 'ko' }, React.createElement(BlockAsk, { open: true, text: '가온 님을 차단할까요?\n글을 숨겨요.', action: '사용자 차단', danger: true, onConfirm() {}, onClose() {}, ...props })));
  assert.match(draw(), /<h2[^>]*>가온 님을 차단할까요\?<\/h2>[\s\S]*confirm-note">글을 숨겨요\.<[\s\S]*danger-solid[^>]*>사용자 차단</);
  assert.match(draw({ error: '바꾸지 못했어요.' }), /role="alert">바꾸지 못했어요\.</); // 실패하면 까닭이 시트에 남음
  assert.match(read('ui/Profile.jsx'), /<ProfileBlockAction [^>]*Ask=\{BlockAsk\}/);
  assert.match(readFileSync(new URL('../../app/src/components/UserBlocks.jsx', import.meta.url), 'utf8'), /if \(Ask\) return <>\{open\}<Ask open=\{confirm\} [^>]*onConfirm=\{apply\} onClose=\{close\} \/><\/>;\n {2}if \(!confirm\) return open;/);
});

test('채널 화면이 그리는 부품은 모두 불러왔거나 그 파일에 있어요(없으면 그 줄이 보일 때 화면이 멈춰요)', () => {
  for (const file of ['RoomDetails', 'RoomMembers', 'RoomShelf', 'RoomSettings', 'RoomInvite', 'InviteSheet', 'Profile', 'ReportsBlocks', 'RoomBotSettings']) {
    const text = read(`ui/${file}.jsx`);
    const used = new Set([...text.matchAll(/<([A-Z]\w*)[\s/>]/g)].map((m) => m[1]));
    const missing = [...used].filter((name) => !new RegExp(`(?:import [^;]*\\b${name}\\b[^;]*from|(?:function|const|let|class) ${name}\\b|\\[[^\\]]*\\b${name}\\b[^\\]]*\\]\\) =>|[:{,] *${name}\\b[^;]*\\}\\) ?(?:\\{|=>))`).test(text));
    assert.deepEqual(missing, [], file);
  }
});

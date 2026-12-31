// 왼쪽 목록(ui/SideMenu.jsx): ☰ 로 열고 덮개·Esc 로 닫히는지, 줄, 네 묶음, 새로 만들기를 그려서 눌러 봐요.
import test from 'node:test';
import assert from 'node:assert/strict';
import React, { useState } from 'react';
import { load, memoryPrefs, phone, quietRoom } from './support/screen.mjs';
import { join, mac } from './support/twoMacs.mjs';
import { ko } from './support/dict.mjs';

const { default: SideShell } = await load('ui/SideMenu.jsx');
const { taskPlace } = await load('ui/aiState.js');
const { RemoteAi } = await load('bridge/remote.js');

const at = (h) => `2026-12-24T0${h}:00:00.000Z`;
const ROOMS = [
  { id: 1, title: '개발', joined: true, unread: 4, mentions: 2, last: { createdAt: at(3) } },
  { id: 2, title: '최유나', joined: true, dm: { userId: 3 }, unread: 0, last: { createdAt: at(1) } },
];
const TASK = { key: 'solo:claude:k1', ai: 'claude', name: '장바구니', cwd: '/w', at: Date.parse(at(2)) };

async function world(t, { features = {}, more = {}, open = false } = {}) {
  const s = await phone(t);
  const keys = [];
  s.view.addEventListener = (type, fn) => { if (type === 'keydown') keys.push(fn); };
  s.view.removeEventListener = (type, fn) => { const i = keys.indexOf(fn); if (i >= 0) keys.splice(i, 1); };
  const p = join(RemoteAi, [mac('a', { device: 'MacBook' })]);
  const went = [];
  const user = { id: 7, name: '나', features };
  const room = quietRoom({ remote: p.remote, user, rooms: ROOMS, prefs: memoryPrefs(), api: async () => ({ items: [], bots: [] }) });
  const c = {
    room, user, me: { id: 7 }, spaces: [], space: null, rooms: ROOMS, alertTasks: [TASK], alertThreads: [], turn: { list: { decisions: [], questions: [] } }, counts: {},
    go: (...x) => went.push(['go', ...x]), openRoom: (...x) => went.push(['openRoom', ...x]), openAt: (...x) => went.push(['openAt', ...x]), newTask: () => went.push(['newTask']), ...more,
  };
  let setOpen;
  function Page() {
    const [shown, set] = useState(open);
    setOpen = set;
    return React.createElement(SideShell, { c, open: shown, setOpen: set, root: true }, React.createElement('p', null, '본문'));
  }
  await s.open(Page, {});
  const settle = async () => { for (let i = 0; i < 4; i += 1) await s.settle(); };
  const label = (el) => el.getAttribute('aria-label') || el.textContent;
  return {
    s, c, went, settle, label, keys,
    openMenu: async () => { await s.run(() => setOpen(true)); await settle(); },
    isOpen: () => s.all('.side-root')[0].getAttribute('class').split(' ').includes('open'),
    inert: () => ['.side-menu', '.side-shell'].map((x) => s.all(x)[0].hasAttribute('inert')),
    rows: () => s.all('.menu-row'),
    esc: async () => { await s.run(() => { for (const fn of [...keys]) fn({ key: 'Escape', preventDefault() {}, stopPropagation() {} }); }); },
  };
}

test('☰(setOpen)로 열면 목록이 그려지고 본문은 눌리지 않아요. 덮개와 Esc 로 닫혀요', async (t) => {
  const v = await world(t);
  assert.deepEqual([v.isOpen(), v.inert(), v.rows().length, v.s.all('.side-cover').length], [false, [true, false], 0, 0], '열기 전에는 그리지 않아요');
  await v.openMenu();
  assert.deepEqual([v.isOpen(), v.inert()], [true, [false, true]]);
  assert.equal(v.label(v.s.all('.side-cover')[0]), ko('mobile.side.close'));
  await v.s.on('.side-cover', 'onClick'); await v.settle();
  assert.deepEqual([v.isOpen(), v.inert()], [false, [true, false]]);
  await v.openMenu();
  await v.esc();
  assert.equal(v.isOpen(), false);
});

test('시트가 열려 있으면 Esc 는 목록이 아니라 시트의 것', async (t) => {
  const v = await world(t);
  await v.openMenu();
  const find = v.s.doc.querySelector;
  v.s.doc.querySelector = (sel) => (sel === 'body > .sheet-back' ? {} : find(sel));
  await v.esc();
  assert.equal(v.isOpen(), true);
  v.s.doc.querySelector = find;
});

test('위에는 달력·메모·채널 둘러보기·도구만, 누르면 그 화면으로 가며 닫혀요. 알림·질문·스레드·북마크·끝난 작업은 두지 않아요', async (t) => {
  const more = { counts: { activity: 6 }, turn: { list: { decisions: [{ id: 1 }], questions: [{ id: 2 }] } }, alertThreads: [{ unread: 4 }] };
  const v = await world(t, { features: { memos: true }, more });
  await v.openMenu();
  const menu = () => v.rows().filter((x) => !x.getAttribute('class').includes('recent'));
  assert.deepEqual(menu().map(v.label), [ko('home.cal.title'), ko('mobile.side.memos'), ko('nav.browseChannels'), ko('nav.lists.tools')]);
  for (const [i, to] of ['calendar', 'memos', 'browseChannels', 'tools'].entries()) {
    await v.openMenu();
    await v.s.on(menu()[i], 'onClick'); await v.settle();
    assert.deepEqual([v.went.splice(0), v.isOpen()], [[['go', to]], false], to);
  }
});

test('메모를 쓰지 않는 사람은 채널 둘러보기·도구만. 아래 톱니·검색', async (t) => {
  const v = await world(t, { open: true });
  await v.settle();
  assert.deepEqual(v.rows().filter((x) => !x.getAttribute('class').includes('recent')).map(v.label), [ko('nav.browseChannels'), ko('nav.lists.tools')]);
  await v.s.press(ko('settings.title')); await v.settle();
  assert.deepEqual([v.went.splice(0), v.isOpen()], [[['go', 'settings']], false]);
  await v.openMenu();
  await v.s.on('.menu-find', 'onClick'); await v.settle();
  assert.deepEqual([v.went, v.isOpen()], [[['go', 'search']], false]);
});

test('채널·다이렉트 메시지·에이전트 묶음: 채널·DM 은 openRoom, 작업은 openAt 으로 바로 엶', async (t) => {
  const v = await world(t, { open: true });
  await v.settle();
  assert.deepEqual(v.s.all('.menu-scroll')[0].getElementsByTagName('*').filter((x) => x.tagName === 'H2').map((x) => x.textContent), [ko('nav.lists.channel'), '다이렉트 메시지', ko('nav.lists.agent')]);
  const recents = () => v.s.all('.menu-row.recent');
  assert.deepEqual(recents().map(v.label), [`개발, ${ko('mobile.parts.count', { n: 2 })}`, '최유나', '장바구니']);
  for (const [i, want] of [['openRoom', 1, { fresh: true, swap: true }], ['openRoom', 2, { fresh: true, swap: true }], ['openAt', 'ai', ...taskPlace(TASK)]].entries()) {
    await v.openMenu();
    await v.s.on(recents()[i], 'onClick'); await v.settle();
    assert.deepEqual([v.went.splice(0), v.isOpen()], [[want], false]);
  }
});

test('새로 만들기: 새 작업 · 새 채널 · 새 메시지', async (t) => {
  const v = await world(t, { open: true });
  await v.settle();
  const pick = async (i) => {
    await v.openMenu();
    await v.s.press(ko('mobile.side.write')); await v.settle();
    assert.equal(v.s.all('.sheet-item').length, 3);
    await v.s.on(v.s.all('.sheet-item')[i], 'onClick'); await v.settle();
    assert.equal(v.isOpen(), false);
    return v.went.splice(0);
  };
  assert.deepEqual(await pick(0), [['newTask']]);
  assert.deepEqual(await pick(1), [['go', 'groupPick']]);
  assert.deepEqual(await pick(2), [['go', 'dmPick']]);
});

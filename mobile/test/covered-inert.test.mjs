// 앱 위를 통째로 덮는 화면(처음 설정·기본 워크스페이스 정하기·찾기) 뒤에 가려진 것은 화면 읽기와 초점에서도 빠져요(S5P-51).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { load, phone, quietRoom } from './support/screen.mjs';
import { join } from './support/twoMacs.mjs';

const { default: Nav } = await load('ui/Nav.jsx');
const { default: Search } = await load('ui/Search.jsx');
const { RemoteAi } = await load('bridge/remote.js');
const h = React.createElement;

test('쌓인 화면은 덮여 있는 동안만 막혀요', async (t) => {
  const v = await phone(t);
  const view = (covered) => ({ stack: [{ key: 'home', kind: 'home' }], onBack() {}, covered, render: () => h('p', null, '홈') });
  const shut = () => v.all('.nav')[0].hasAttribute('inert') || v.all('.nav')[0].inert === true;
  await v.open(Nav, view(true)); assert.equal(shut(), true);
  await v.open(Nav, view(false)); assert.equal(shut(), false);
});

test('MobileApp 은 처음 설정과 기본 워크스페이스 정하기가 떠 있는 동안 쌓인 화면을 막아요', () => {
  const app = readFileSync(new URL('../src/ui/MobileApp.jsx', import.meta.url), 'utf8');
  assert.match(app, /<SideShell [^\n]*covered=\{!!setupOpen \|\| needHome\}/);
  assert.match(app, /<Nav stack=\{stack\} parked=\{parkedLayers\} onBack=\{back\} covered=\{!!setupOpen \|\| needHome\}/);
  assert.match(app, /<TabBar [^\n]*hidden=\{!tabbed \|\| !!setupOpen \|\| needHome\}/);
  assert.match(app, /\{needHome \? <OrgHomeGate /);
  assert.match(app, /\{setupOpen \? <Setup /);
});

test('찾기가 덮은 목록과 머리는 막히고, 닫으면 풀려요. 본래 막혀 있던 것은 그대로예요', async (t) => {
  const v = await phone(t);
  const p = join(RemoteAi, []);
  const c = { room: quietRoom({ remote: p.remote, epoch: 1, user: { id: 7 } }), rooms: [], spaces: [], users: [], user: { id: 7 }, prefs: quietRoom().prefs, toast() {}, go() {}, openRoom() {} };
  const Home = ({ searching }) => h('div', { className: 'home' }, searching ? h(Search, { c, onClose() {} }) : null, h('header', null, '홈'), h('div', { className: 'list' }, '목록'), h('div', { className: 'shut', inert: true }, '숨은 것'));
  const shut = () => ['header', '.list', '.shut'].map((s) => { const el = v.all(s).at(-1); return el.inert === true || el.hasAttribute('inert'); });
  await v.open(Home, { searching: false }); assert.deepEqual(shut(), [false, false, true]);
  await v.open(Home, { searching: true });
  const box = v.all('.search-screen')[0];
  assert.deepEqual([box.parentNode.children.filter((x) => x !== box).map((x) => x.inert === true || x.hasAttribute('inert')), !!box.inert], [[true, true, true], false]);
  await v.open(Home, { searching: false }); assert.deepEqual(shut(), [false, false, true]);
});

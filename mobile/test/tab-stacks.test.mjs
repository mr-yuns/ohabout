// 아래 탭마다 보던 화면 묶음을 기억하는 규칙(ui/tabStacks.js). 화면 없이 순수 함수로 봐요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HOME, TABBED, TAB_IDS, dropRoomTabs, isSwap, mapStacks, openIn, pickTab, settleDm, shownTab, startNav, tabOfScreen, withStack } from '../src/ui/tabStacks.js';

const e = (kind, params = {}) => ({ key: `${kind}:${JSON.stringify(params)}`, kind, params });
const room = (id) => e('room', { roomId: id });
const thread = (id) => e('thread', { roomId: id, threadId: 1 });
const task = e('homeAi.chat', { key: 'k' });
const bot = e('svcBot.chat', { botId: 3 });
const search = e('search');
const isDm = (id) => id === 9;
const kinds = (stack) => stack.map((x) => x.kind);
const parkedKinds = (nav) => Object.fromEntries(Object.entries(nav.parked).map(([k, s]) => [k, kinds(s)]));

test('탭 넷, 아래 탭은 목록과 대화에만', () => {
  assert.deepEqual(TAB_IDS, ['channel', 'dm', 'ai', 'svc']);
  for (const k of ['home', 'room', 'thread', 'channelAi.room', 'homeAi.chat', 'svcBot.chat']) assert.ok(TABBED.has(k), k);
  for (const k of ['settings', 'search', 'notifications', 'groupPick']) assert.ok(!TABBED.has(k), k);
  assert.deepEqual(startNav(), { tab: 'channel', stack: [HOME], parked: {} });
});

test('shownTab: 지금 보는 대화의 탭(다른 탭에서 넘어온 것도), 목록·잠깐 들르는 화면이면 지금 탭', () => {
  const at = (tab, ...stack) => shownTab({ tab, stack: [HOME, ...stack], parked: {} }, isDm);
  assert.deepEqual([at('dm'), at('channel', room(9)), at('dm', room(1)), at('channel', thread(9)), at('channel', task), at('channel', bot), at('ai', search)], ['dm', 'dm', 'channel', 'dm', 'ai', 'svc', 'ai']);
  const work = e('channelAi.room', { roomId: 1 });
  assert.deepEqual([tabOfScreen(work, isDm, 'ai'), tabOfScreen(work, isDm, 'channel')], ['ai', 'channel'], '에이전트 목록에서 연 채널 작업은 그 탭 그대로');
});

test('pickTab: 다른 탭에 다녀와도 보던 대화 그대로, 밀지 않고 바로', () => {
  let nav = { tab: 'channel', stack: [HOME, room(1), thread(1)], parked: {} };
  nav = pickTab(nav, 'ai', isDm);
  assert.deepEqual([nav.tab, kinds(nav.stack), parkedKinds(nav), isSwap(nav.stack)], ['ai', ['home'], { channel: ['home', 'room', 'thread'] }, true]);
  nav = pickTab(nav, 'channel', isDm);
  assert.deepEqual([nav.tab, kinds(nav.stack), parkedKinds(nav), isSwap(nav.stack)], ['channel', ['home', 'room', 'thread'], {}, true], '목록만 보던 에이전트 탭은 두지 않아요');
});

test('pickTab: 보는 탭을 다시 누르면 그 목록으로(밀려 나감), 이미 목록이면 그대로', () => {
  const list = startNav('dm');
  assert.equal(pickTab(list, 'dm', isDm), list, '맨 위로 올리는 것은 화면이');
  const nav = pickTab({ tab: 'channel', stack: [HOME, room(1)], parked: {} }, 'channel', isDm);
  assert.deepEqual([nav.tab, kinds(nav.stack), isSwap(nav.stack)], ['channel', ['home'], false]);
});

test('pickTab: 다른 탭의 대화를 열어 보던 중이면 그 대화의 탭이 골라진 것으로, 지금 탭을 누르면 이 탭의 것까지만 걷어요', () => {
  const mixed = { tab: 'channel', stack: [HOME, room(1), task], parked: { ai: [HOME, task] } };
  const again = pickTab(mixed, 'ai', isDm); // 골라진 것(ai)을 누름: 에이전트 목록으로
  assert.deepEqual([again.tab, kinds(again.stack), parkedKinds(again), isSwap(again.stack)], ['ai', ['home'], { channel: ['home', 'room'] }, true], '넘어오기 전에 보던 채널은 그 탭에 남아요');
  const back = pickTab(mixed, 'channel', isDm);
  assert.deepEqual([back.tab, kinds(back.stack), isSwap(back.stack)], ['channel', ['home', 'room'], true]);
  const later = pickTab(pickTab(mixed, 'svc', isDm), 'channel', isDm); // 다른 탭에 다녀와도 누른 탭의 것이 열려요
  assert.deepEqual([later.tab, kinds(later.stack), shownTab(later, isDm)], ['channel', ['home', 'room'], 'channel']);
});

test('park: 위에 잠깐 들른 화면(알림·찾기)은 두고 오지 않고, 대화가 없으면 아무것도 두지 않아요', () => {
  const nav = pickTab({ tab: 'channel', stack: [HOME, room(1), search], parked: {} }, 'ai', isDm);
  assert.deepEqual(parkedKinds(nav), { channel: ['home', 'room'] });
  assert.deepEqual(pickTab({ tab: 'channel', stack: [HOME, search], parked: {} }, 'ai', isDm).parked, {});
});

test('openIn: 보던 묶음은 그 탭에 두고 열 탭은 새것으로. slide 를 끄면 바로', () => {
  const from = { tab: 'channel', stack: [HOME, room(1)], parked: { ai: [HOME, e('homeAi.chat', { key: 'old' })] } };
  const nav = openIn(from, 'ai', [task]);
  assert.deepEqual([nav.tab, nav.stack[1], parkedKinds(nav), isSwap(nav.stack)], ['ai', task, { channel: ['home', 'room'] }, false]);
  assert.equal(isSwap(openIn(from, 'svc', [bot], { slide: false }).stack), true);
  const list = openIn(from, 'channel', []);
  assert.deepEqual([kinds(list.stack), parkedKinds(list)], [['home'], { ai: ['home', 'homeAi.chat'] }], '지금 탭을 새로 열면 지금 것은 남지 않아요');
});

test('withStack·mapStacks: 바뀐 것이 없으면 받은 것을 그대로, 둔 묶음까지 거르고 비면 두지 않아요', () => {
  const nav = { tab: 'ai', stack: [HOME, task], parked: { channel: [HOME, room(1), thread(1)], dm: [HOME, room(9)] } };
  assert.equal(withStack(nav, (s) => s), nav);
  assert.deepEqual(kinds(withStack(nav, [HOME]).stack), ['home']);
  assert.equal(mapStacks(nav, (s) => s), nav);
  const without = (id) => (s) => (s.some((x) => x.params.roomId === id) ? s.filter((x) => x.params.roomId !== id) : s);
  assert.deepEqual(parkedKinds(mapStacks(nav, without(9))), { channel: ['home', 'room', 'thread'] });
});

test('settleDm: 방 목록보다 먼저 연 방이 다이렉트 메시지였으면 탭만 맞춰요', () => {
  const nav = { tab: 'channel', stack: [HOME, room(9)], parked: { dm: [HOME, room(9)] } };
  assert.deepEqual(settleDm(nav, isDm), { ...nav, tab: 'dm', parked: {} });
  for (const same of [{ tab: 'channel', stack: [HOME, room(1)], parked: {} }, { tab: 'channel', stack: [HOME, room(1), room(9)], parked: {} }, { tab: 'ai', stack: [HOME, room(9)], parked: {} }, startNav()]) assert.equal(settleDm(same, isDm), same);
});

test('dropRoomTabs: 워크스페이스를 바꾸면 채널·DM 에 둔 대화만 버려요', () => {
  const nav = { tab: 'ai', stack: [HOME, task], parked: { channel: [HOME, room(1)], dm: [HOME, room(9)], svc: [HOME, bot] } };
  assert.deepEqual(Object.keys(dropRoomTabs(nav).parked), ['svc']);
});

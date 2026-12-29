import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyCard, undoCard, screenTarget, askContextOf } from '../src/lib/askCards.js';
import { SCREENS } from '../core/appActions.mjs';

const prefsCtx = (start = {}) => {
  let p = { notifyKeywords: [], theme: { mode: 'system', accent: 'blue' }, dnd: false, notifications: true, ...start };
  const writes = [];
  return { writes, now: () => p, getPrefs: async () => structuredClone(p), setPrefs: async (patch) => { writes.push(patch); p = { ...p, ...patch }; return structuredClone(p); } };
};

test('applyCard: 카드에 적힌 값 그대로만 실행하고, 값이 바뀐 카드는 실행하지 않아요', async () => {
  const ctx = prefsCtx({ dnd: false });
  const card = { id: 'c', kind: 'D', action: 'notify.dnd', args: { on: true }, summary: '방해 금지를 켜요. 알림 대신 Dock 숫자만 보여요' };
  const rec = await applyCard(card, ctx);
  assert.deepEqual(ctx.writes, [{ dnd: true }]);
  assert.equal(await undoCard(card, rec, ctx), 'undone');
  assert.deepEqual(ctx.writes.at(-1), { dnd: false });
  await assert.rejects(applyCard({ ...card, args: { on: true, extra: 1 } }, ctx), /카드 내용이 바뀌어 실행하지 않았어요/);
  await assert.rejects(applyCard({ ...card, action: 'room.delete' }, ctx), /카드 내용이 바뀌어 실행하지 않았어요/);
});

test('screenTarget: 설정 탭 14개는 settingsTabFor 로, 메뉴 화면은 메뉴 명령으로, 못 여는 것은 null', () => {
  assert.deepEqual(screenTarget({ kind: 'B', action: 'settings.blocked' }, { user: { userBlocks: true } }), { settings: 'blocked' });
  assert.equal(screenTarget({ kind: 'B', action: 'settings.users' }, { user: {} }), null);
  assert.deepEqual(screenTarget({ kind: 'B', action: 'settings.org' }, { user: {}, hasOrg: false }), { settings: 'account' });
  assert.deepEqual(screenTarget({ kind: 'B', action: 'newRoom' }, { user: {} }), { menu: 'newRoom' });
  for (const s of SCREENS.filter((x) => x.menu)) assert.deepEqual(screenTarget({ kind: 'B', action: s.id }, { user: {} }), { menu: s.menu });
});

test('App: 메뉴 명령과 카드 [열기]가 같은 runMenu 를 쓰고, 묻기에 보는 채널·판 키를 넘겨요', () => {
  const a = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(a, /window\.room\.onMenu\(\(cmd\) => runMenuRef\.current\?\.\(cmd\)\)/);
  assert.match(a, /screenTarget\(card, \{ user, hasOrg: hasOrg\(org\) \}\)/);
  assert.match(a, /context: askContextOf\(snap\?\.room\?\.id, thread\?\.rootId\)/);
  assert.match(a, /onNoticed=\{\(key\) => savePrefs\(\{ askAiNoticed: key \}\)\}/);
});

test('보던 채널: 홈처럼 채널이 없으면 null 이라 묻기가 막히지 않아요', () => {
  assert.equal(askContextOf(null, null), null);
  assert.equal(askContextOf(undefined, 5), null, '채널 없이 스레드만 있을 수는 없어요');
  assert.deepEqual(askContextOf(12, null), { roomId: 12, threadId: null });
  assert.deepEqual(askContextOf(12, 34), { roomId: 12, threadId: 34 });
  assert.match(readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8'), /context: askContextOf\(snap\?\.room\?\.id, thread\?\.rootId\)/);
});

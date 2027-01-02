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

test('카드 실행은 core 한 곳(Mac 화면·폰 원격 카드가 같이 씀), 계정 설정을 바꾸는 일만 account 표시', async () => {
  const core = await import('../core/appActions.mjs');
  assert.equal(applyCard, core.applyCard);
  assert.equal(undoCard, core.undoCard);
  assert.deepEqual(core.APP_ACTIONS.filter((a) => a.account).map((a) => a.id), ['appearance.mode', 'appearance.accent'], '밝기·강조색은 계정 값(theme)이라 폰이 계정 설정 길로');
  const { SETTING_KEYS } = await import('../core/settings.mjs');
  for (const a of core.APP_ACTIONS) {
    const ctx = prefsCtx();
    const clean = core.cleanProposal(a.id, a.id === 'notify.keywords.add' ? { words: ['배포'] } : a.id === 'appearance.mode' ? { mode: 'dark' } : a.id === 'appearance.accent' ? { accent: 'green' } : { on: true });
    await core.applyCard({ kind: clean.kind, action: clean.action, args: clean.args }, ctx);
    const keys = Object.keys(ctx.writes[0]);
    assert.equal(keys.every((k) => SETTING_KEYS.includes(k)), !!a.account, `${a.id}: account 표시와 바꾸는 키(${keys})가 맞아요`);
  }
});

test('묻기 답의 [복사]: Mac 도 폰처럼 동작 줄 맨 앞, 답 글 그대로, 같은 알림(ai.task.copied·copyFailed)', () => {
  const panel = readFileSync(new URL('../src/dialogs/AskPanel.jsx', import.meta.url), 'utf8');
  assert.match(panel, /<div className="ak-acts">\n\s*<button type="button" className="btn" onClick=\{\(\) => onCopy\(turn\)\}><Icon\.Copy size=\{15\} \/>\{t\('ai\.task\.copy'\)\}<\/button>\n\s*<button ref=\{share\}/);
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /onCopy=\{\(turn\) => copied\(turn\.text, tNow\('ai\.task\.copied'\)\)\}/);
  assert.match(app, /const copied = useCallback\(async \(text, done\) => \{ const ok = await copyText\(text\); notify\(ok \? done : tNow\('ai\.task\.copyFailed'\)/);
  const phone = readFileSync(new URL('../../mobile/src/ui/Ask.jsx', import.meta.url), 'utf8');
  assert.match(phone, /const copyAnswer = async \(turn\) => \{ const ok = await copyText\(turn\.text\); c\.toast\(ok \? t\('ai\.task\.copied'\) : t\('ai\.task\.copyFailed'\)/);
});

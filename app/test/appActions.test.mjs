import { test } from 'node:test';
import assert from 'node:assert/strict';
import { koT } from '../core/i18n/index.mjs';
import { FEATURE_ROWS } from './fixtures/featureTable.mjs';
import { readFileSync } from 'node:fs';
import { APP_ACTIONS, X_PREF_KEYS, SCREENS, SETTINGS_TABS, actionById, actionList, cleanProposal, cleanScreen, proposalProblem, settingsTabFor } from '../core/appActions.mjs';
const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const SAMPLE = { 'notify.keywords.add': { words: ['배포'] }, 'notify.dnd': { on: true }, 'notify.enabled': { on: false }, 'appearance.mode': { mode: 'dark' }, 'appearance.accent': { accent: 'green' } };
const prefsCtx = (start = {}) => {
  let p = { notifyKeywords: [], theme: { mode: 'system', accent: 'blue' }, dnd: false, notifications: true, ...start };
  const writes = [];
  return { writes, now: () => p, getPrefs: async () => structuredClone(p), setPrefs: async (patch) => { writes.push(patch); p = { ...p, ...patch }; return structuredClone(p); } };
};

test('기능 표 사본: 400줄, X 78줄', () => {
  assert.equal(FEATURE_ROWS.length, 400);
  assert.equal(FEATURE_ROWS.filter((r) => r.mode === 'X').length, 78);
});

test('카탈로그: 모든 일은 기능 표의 같은 방식 줄이고 X 줄은 하나도 없어요', () => {
  assert.deepEqual(APP_ACTIONS.map((a) => a.id), ['notify.keywords.add', 'notify.dnd', 'notify.enabled', 'appearance.mode', 'appearance.accent']);
  for (const a of APP_ACTIONS) {
    const row = FEATURE_ROWS.find((r) => r.area === a.feature.area && r.name === a.feature.name);
    assert.ok(row, a.id);
    assert.notEqual(row.mode, 'X', a.id);
    assert.equal(row.mode, a.mode, a.id);
  }
});

test('카탈로그: 어떤 일도 보안 설정(X_PREF_KEYS)을 쓰지 않아요', async () => {
  for (const a of APP_ACTIONS) {
    const ctx = prefsCtx();
    await a.run(a.clean(SAMPLE[a.id], {}), ctx);
    const keys = ctx.writes.flatMap((w) => Object.keys(w));
    assert.ok(keys.length > 0, a.id);
    for (const k of keys) assert.ok(!X_PREF_KEYS.includes(k), `${a.id} → ${k}`);
  }
});

test('clean·summary 표', () => {
  const rows = [
    ['notify.keywords.add', { words: ['배포'] }, { words: ['배포'] }, '‘배포’가 들어간 메시지가 오면 알려요'],
    ['notify.keywords.add', { words: [' 배포 ', '배포', '장애\n'] }, { words: ['배포', '장애'] }, '‘배포’·‘장애’가 들어간 메시지가 오면 알려요'],
    ['notify.keywords.add', { words: ['배포'], extra: 1 }, { words: ['배포'] }],
    ['notify.keywords.add', { words: [] }, null],
    ['notify.keywords.add', { words: ['가'.repeat(41)] }, null],
    ['notify.keywords.add', { words: ['1', '2', '3', '4', '5', '6'] }, null],
    ['notify.dnd', { on: true }, { on: true }, '방해 금지를 켜요. 알림 대신 Dock 숫자만 보여요'],
    ['notify.dnd', { on: false }, { on: false }, '방해 금지를 꺼요'],
    ['notify.dnd', { on: 'yes' }, null],
    ['notify.enabled', { on: false }, { on: false }, '이 Mac의 알림을 모두 꺼요'],
    ['notify.enabled', { on: true }, { on: true }, '이 Mac의 알림을 켜요'],
    ['appearance.mode', { mode: 'dark' }, { mode: 'dark' }, '화면을 어둡게 바꿔요'],
    ['appearance.mode', { mode: 'light' }, { mode: 'light' }, '화면을 밝게 바꿔요'],
    ['appearance.mode', { mode: 'system' }, { mode: 'system' }, '화면 밝기를 Mac 설정에 맞춰요'],
    ['appearance.mode', { mode: 'sepia' }, null],
    ['appearance.accent', { accent: 'green' }, { accent: 'green' }, '강조색을 ‘초록’ 색으로 바꿔요'],
    ['appearance.accent', { accent: 'custom' }, null],
  ];
  for (const [id, raw, want, summary] of rows) {
    const a = actionById(id);
    assert.deepEqual(a.clean(raw, {}), want, `${id} ${JSON.stringify(raw)}`);
    if (summary) assert.equal(a.summary(want), summary);
  }
});

test('cleanProposal: 모르는 일·X 일·틀린 값은 null, 맞으면 카드 모양', () => {
  assert.equal(cleanProposal('account.delete', {}), null);
  assert.equal(cleanProposal('room.create', { title: 'x' }), null);
  assert.equal(cleanProposal('notify.dnd', { on: 1 }), null);
  assert.deepEqual(cleanProposal('notify.dnd', { on: true }), { kind: 'D', action: 'notify.dnd', args: { on: true }, summary: '방해 금지를 켜요. 알림 대신 Dock 숫자만 보여요' });
  assert.deepEqual(actionList('appearance').map((x) => x.id), ['appearance.mode', 'appearance.accent']);
  assert.ok(actionList().every((x) => typeof x.about === 'string' && x.about.length > 0));
});

test('[적용]·[되돌리기]: 적용 때의 값으로만 되돌리고, 그사이 바뀌었으면 건드리지 않아요', async () => {
  const a = actionById('notify.keywords.add');
  const ctx = prefsCtx({ notifyKeywords: ['장애'] });
  const rec = await a.run({ words: ['배포'] }, ctx);
  assert.deepEqual(ctx.now().notifyKeywords, ['장애', '배포']);
  assert.deepEqual(rec, { before: { notifyKeywords: ['장애'] }, applied: { notifyKeywords: ['장애', '배포'] } });
  await ctx.setPrefs({ notifyKeywords: ['장애', '배포', '점검'] }); // 사용자가 직접 더함
  assert.equal(await a.undo(rec, ctx), 'changed');
  assert.deepEqual(ctx.now().notifyKeywords, ['장애', '배포', '점검']);
  const t = actionById('appearance.mode');
  const ctx2 = prefsCtx({ theme: { mode: 'light', accent: 'teal' } });
  const rec2 = await t.run({ mode: 'dark' }, ctx2);
  assert.deepEqual(ctx2.now().theme, { mode: 'dark', accent: 'teal' });
  assert.equal(await t.undo(rec2, ctx2), 'undone');
  assert.deepEqual(ctx2.now().theme, { mode: 'light', accent: 'teal' });
  const full = prefsCtx({ notifyKeywords: Array.from({ length: 20 }, (_, i) => `k${i}`) });
  await assert.rejects(a.run({ words: ['배포'] }, full), /낱말 알림은 20개까지예요/);
});

test('낱말 알림 카드: 있던 낱말과 새 낱말이 20개를 넘으면 일부만 넣지 않고 거절해요', async () => {
  const a = actionById('notify.keywords.add');
  const k18 = Array.from({ length: 18 }, (_, i) => `k${i}`);
  const ctx = prefsCtx({ notifyKeywords: k18 });
  await assert.rejects(a.run({ words: ['a', 'b', 'c', 'd', 'e'] }, ctx), /낱말 알림은 20개까지예요\. 2개만 더할 수 있어요/);
  assert.deepEqual(ctx.now().notifyKeywords, k18, '아무것도 바뀌지 않아요');
  assert.deepEqual(ctx.writes, []);
  // 이미 있는 낱말(대소문자만 다른 것 포함)은 새 낱말로 세지 않아요
  const rec = await a.run({ words: ['K0', 'k1', 'a', 'b'] }, ctx);
  assert.deepEqual(rec.applied.notifyKeywords, [...k18, 'a', 'b']);
  assert.equal(proposalProblem('notify.keywords.add', { words: ['a', 'b', 'c'] }, { notifyKeywords: k18 }), '낱말 알림은 20개까지예요. 2개만 더할 수 있어요.');
  assert.equal(proposalProblem('notify.keywords.add', { words: ['K0', 'a'] }, { notifyKeywords: k18 }), '');
  assert.equal(proposalProblem('notify.keywords.add', { words: ['a'] }, {}), '');
  assert.equal(proposalProblem('notify.dnd', { on: true }, { notifyKeywords: k18 }), '');
});

test('설정 탭: Settings.jsx 의 탭 17개와 같은 id·이름·차례', () => {
  // 탭 이름은 사전 키(settings.nav.<id>)로 옮겼어요. 한국어로 풀어 비교해요.
  const found = [...src('src/dialogs/Settings.jsx').matchAll(/\{ id: '([a-z]+)', group: '[^']+',(?: admin: true,)? label: t\('settings\.nav\.([a-z]+)'\)/g)].map((m) => [m[1], koT(`settings.nav.${m[2]}`)]);
  assert.equal(found.length, 17);
  assert.deepEqual(found, SETTINGS_TABS.map((t) => [t.id, t.label]));
  // 목록에 없는 탭은 계정 탭으로 가 버려요: 새로 생긴 '에이전트에 보내는 자료'도 제 탭으로 열려야 해요
  assert.equal(settingsTabFor('consent', { user: {} }), 'consent');
  // 연결한 서비스: 서버가 바깥 서비스 연결을 할 때만 있는 탭
  assert.equal(settingsTabFor('services', { user: { features: { svcBotConnectors: true } } }), 'services');
  assert.equal(settingsTabFor('services', { user: {} }), 'account');
});

test('화면 목록: 24개, 모두 기능 표에 있는 줄(설정의 X 탭은 열기만)', () => {
  assert.equal(SCREENS.length, 24);
  for (const s of SCREENS) assert.ok(FEATURE_ROWS.some((r) => r.area === s.feature.area && r.name === s.feature.name), s.id);
});

test('열 수 있는지: 관리자·신고·차단·연결 탭은 그 계정에서만, 미리 채우기는 버려요', () => {
  assert.equal(cleanScreen('settings.users', {}, { isAdmin: false }), null);
  assert.deepEqual(cleanScreen('settings.users', {}, { isAdmin: true }), { kind: 'B', action: 'settings.users', args: {}, summary: '설정 › 사용자 관리 화면을 열어요' });
  assert.equal(cleanScreen('settings.moderation', {}, { isAdmin: true, moderationReports: false }), null);
  assert.ok(cleanScreen('settings.blocked', {}, { userBlocks: true }));
  assert.equal(cleanScreen('settings.server', {}, { isAdmin: false, features: { svcBotConnectors: true } }), null);
  assert.ok(cleanScreen('settings.server', {}, { isAdmin: true, features: {} }), '서버 탭(서버 상태·서버 연결·감사 기록)은 앱 관리자');
  assert.equal(cleanScreen('nope', {}, {}), null);
  assert.deepEqual(cleanScreen('home', { x: 1 }, {}), { kind: 'B', action: 'home', args: {}, summary: '홈을 열어요' });
});

test('settingsTabFor: 모르는 탭·못 여는 탭은 계정, 회사는 회사 정보가 있을 때만', () => {
  assert.equal(settingsTabFor('blocked', { user: { userBlocks: true } }), 'blocked');
  assert.equal(settingsTabFor('blocked', { user: {} }), 'account');
  assert.equal(settingsTabFor('org', { user: {}, hasOrg: false }), 'account');
  assert.equal(settingsTabFor('org', { user: {}, hasOrg: true }), 'org');
  assert.equal(settingsTabFor('x', { user: {} }), 'account');
});

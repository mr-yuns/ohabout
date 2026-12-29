// 폰의 사용자 설정(즐겨찾는 사람·대화 그룹): 서버가 기준, 기기 사본, 올리기, 실시간 알림, 대화 그룹 거르기 시트
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ko } from './support/dict.mjs';
import { load, phone } from './support/screen.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const noop = () => {};
const withServer = async (fn) => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try { await fn(server); } finally { await server.close(); }
};
const memoryPrefs = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => { if (v) m.set(k, v); else m.delete(k); } }; };

test('기기 사본: 읽을 때 값을 정리하고 올리지 못한 키(dirty)를 함께 기억', async () => {
  await withServer(async (server) => {
    const { readCache, EMPTY } = await server.ssrLoadModule('/src/ui/sharedSettings.js');
    const prefs = memoryPrefs();
    assert.deepEqual(readCache(prefs, 7), { values: EMPTY, dirty: {}, picked: {}, sent: {}, was: {} });
    prefs.set('shared.7', JSON.stringify({ values: { favoritePeople: [3, 3, 'x'], chatGroups: 'bad', labsWork: true }, dirty: { chatGroups: '2026-01-01T00:00:00.000Z', labsWork: 'x', nope: 'y' }, picked: { chatGroups: 5, theme: 7, nope: 9 }, sent: { chatGroups: [], theme: [{ v: 1, by: 2 }] }, was: { chatGroups: [], favoritePeople: [3] } }));
    // theme 은 2026-11 더한 화면 테마(맥과 함께 씀). 사본에 없으면 기본값(시스템 따르기·파랑).
    // gameReferee 는 옛 앱이 읽는 게임 심판 허용(기본 켜짐). 사본에 없으면 기본값.
    // bot 은 "다른 사람이 내 봇 부르기" 기본값(봇·작업 공간 개편 1단계). 정한 적 없으면 null 이고 옛 gameReferee 를 따라요.
    // 마무리 단계: 게임 심판 설정에 시간당 판정 한도(hourly, 기본 120)가 더해졌어요.
    assert.deepEqual(readCache(prefs, 7), { values: { favoritePeople: [3], chatGroups: [], theme: { mode: 'system', accent: 'blue' }, gameReferee: { allow: true, hourly: 120 }, bot: null, onboarding: null, language: 'auto' }, dirty: { chatGroups: '2026-01-01T00:00:00.000Z' }, picked: { chatGroups: 5 }, sent: { chatGroups: [] }, was: { chatGroups: [] } }); // 올리지 못한 키와 그 바탕 서버 시각, 고른 때, 고치기 직전에 보던 목록
    prefs.set('shared.6', JSON.stringify({ values: { bot: { others: 'off', extra: 1 } }, dirty: {} }));
    assert.deepEqual(readCache(prefs, 6).values.bot, { others: 'off', platform: '', chain: true }, '정한 봇 설정은 정리해서 읽음(기본 플랫폼·봇끼리 부르기 칸 함께)');
    prefs.set('shared.5', JSON.stringify({ values: {}, dirty: ['favoritePeople'] })); // 옛 사본(키 목록)
    assert.deepEqual(readCache(prefs, 5).dirty, { favoritePeople: '' });
    assert.deepEqual(readCache(prefs, 8).values, EMPTY); // 계정마다 따로
    prefs.set('shared.9', '{깨진');
    assert.deepEqual(readCache(prefs, 9).values, EMPTY);
  });
});

test('서버 연결: 시작에 GET /api/me/settings, 바꾸면 PUT, settings.changed 를 받음(Mac 과 같은 맞춤 규칙)', () => {
  const src = read('src/ui/sharedSettings.js');
  assert.match(src, /room\.api\('GET', '\/api\/me\/settings'\)/);
  assert.match(src, /createKeyedWriter\(\{/); // 키마다 한 번에 하나씩 올림
  assert.match(src, /const body = putBody\(key, value, \{ \.\.\.ctx, was: was\.current\[key\], sent: sent\.current\[key\], clock: clock\.current \}\);[\s\S]{0,300}?save\(ctx\.owner\);\n[^\n]*\n\s+return room\.api\('PUT', `\/api\/me\/settings\/\$\{key\}`, body\)\./); // 못 올림 표시를 먼저 남기고 올림
  assert.match(src, /takeChange\(meta\.current, m, /);
  assert.match(src, /writer\.current\.busy\(m\.key\)\) \{ [^\n]*heard\.current\[m\.key\] = m; return; \}/); // 올리는 중인 키의 알림은 다 올린 뒤에 봄
  assert.match(src, /if \(owner !== userRef\.current\) (return;|\{ [^\n]*return; \})/); // 쓰기를 시작한 뒤 계정이 바뀌었으면 결과·실패 표시를 남기지 않음
  assert.match(src, /idle\(plan\.apply\)/);
  assert.match(src, /from '@core\/settingsSync\.mjs'/);
  assert.match(src, /room\.on\('foreground', load\)/);
  const app = read('src/ui/MobileApp.jsx');
  assert.match(app, /useSharedSettings\(\{ room, enabled: phase === 'main' && !!user, userId: user\?\.id, onRefused: \(e\) => toast\(errorText\(e\), 'bad'\) \}\)/);
  assert.doesNotMatch(app, /othersMoved|botMovedNotice/); // 부르기는 늘 켜져 있어 옛 게임 심판 허용을 옮겼다는 알림이 없어요
  assert.match(src, /pairedSettings\(key, checked\.value, valuesRef\.current\)/); // 봇 설정과 옛 게임 심판 설정을 함께 맞춤
  assert.match(app, /shared: shared\.values, setShared: shared\.set, replaySetup, groupSel, setGroupSel/);
  // 어느 칩을 보는지는 이 폰에만, 채널 탭(예전 대화 탭 값을 이어 씀)·DM 탭 따로
  assert.match(app, /room\.prefs\?\.set\(kind === 'dm' \? 'dmGroupSel' : 'chatGroupSel'/);
});

test('즐겨찾는 그룹: 거르기 시트에 전체·안 읽음 다음 그 종류의 그룹과 새 그룹, 고른 그룹은 고치기 메뉴(이름 바꾸기·방 선택·그룹 지우기)', async (t) => {
  const { GroupFilter } = await load('ui/ChatGroups.jsx');
  const p = await phone(t);
  const groups = [{ id: 'a', name: '우리 팀', roomIds: [10] }, { id: 'b', name: '프로젝트', roomIds: [] }];
  const kinds = [{ id: 'all', label: '전체' }, { id: 'unread', label: '안 읽음' }];
  for (const [kind, label, pick] of [['channel', '채널 거르기', '채널 선택'], ['dm', '다이렉트 메시지 거르기', '다이렉트 메시지 선택']]) {
    const did = [];
    const c = { go: (...x) => did.push(x), setShared: async (...x) => did.push(x), shared: { chatGroups: groups }, rooms: [], toast: noop };
    const show = (selected, kindValue) => p.open(GroupFilter, { c, rooms: [], kind, label, groups, selected, onSelect: (id) => did.push(['그룹', id]), kinds, kindValue, onKind: (id) => did.push(['거르기', id]) });
    await show('전체', 'all');
    await p.press(label);
    const names = () => p.all('input').filter((x) => p.propsOf(x).name === 'list-filter').map((x) => x.closest('label').textContent);
    assert.deepEqual(names(), ['전체', '안 읽음', '우리 팀', '프로젝트']);
    assert.equal(p.button(ko('mobile.side.editGroup', { name: '우리 팀' })), null, '고른 그룹이 없으면 고치기도 없음');
    await p.on(p.all('input').filter((x) => p.propsOf(x).name === 'list-filter')[1], 'onChange');
    await p.press(label);
    await p.on(p.all('input').filter((x) => p.propsOf(x).name === 'list-filter')[2], 'onChange');
    assert.deepEqual(did.splice(0), [['거르기', 'unread'], ['그룹', 'a']]);
    await p.press(label);
    await p.press('새 그룹');
    assert.deepEqual(did.splice(0), [['chatGroup', { fields: 'both', kind }]]);
    await show('a', '');
    const edit = async (act) => { await p.press(label); await p.press(ko('mobile.side.editGroup', { name: '우리 팀' })); await p.press(act); };
    await edit(pick);
    assert.deepEqual(did.splice(0), [['chatGroup', { fields: 'rooms', groupId: 'a', kind }]]);
    await edit('이름 바꾸기');
    assert.equal(p.all('input').find((x) => p.propsOf(x).name !== 'list-filter').value, '우리 팀');
    await p.press('취소');
    await edit('그룹 삭제');
    assert.match(p.text(), /‘우리 팀’ 그룹을 삭제할까요\?/);
    await p.press('삭제');
    assert.deepEqual(did.splice(0), [['그룹', '전체'], ['chatGroups', [groups[1]]]]);
  }
  // 방 줄 시트에는 그룹 칸 없이 즐겨찾기 · 알림 · 모두 읽음 · 나가기(그룹 메뉴의 고르기로 넣어요)
  const { SheetItems } = await load('ui/RowActions.jsx');
  const { roomSheetItems } = await load('ui/rowActions.js');
  assert.ok(!roomSheetItems({ id: 10, joined: true }, { id: 1 }).some((x) => x.id === 'groupNew' || String(x.id).startsWith('group:') || x.title));
  await p.open(SheetItems, { items: roomSheetItems({ id: 10, title: '제품', joined: true }, { id: 1 }), onPick: noop });
  assert.match(p.text(), /즐겨찾기에 추가/);
  assert.match(read('src/ui/Chats.jsx'), /onLong=\{actions\.openMenu\}/);
});

test('프로필: 메시지 보내기와 ☆ 즐겨찾기(공유 설정 favoritePeople), 메시지의 이름·아바타 누르기로 열림', async () => {
  await withServer(async (server) => {
    const { default: Profile } = await server.ssrLoadModule('/src/ui/Profile.jsx');
    const c = { room: { on: noop, off: noop, api: async () => ({}) }, me: { id: 1 }, toast: noop, back: noop, go: noop, openRoom: noop, refreshAll: async () => {}, setShared: noop, shared: { favoritePeople: [2] } };
    const html = renderToStaticMarkup(React.createElement(Profile, { c, person: { id: 2, name: '다은', email: 'a@b.c' }, fromPicker: false }));
    assert.match(html, /메시지 보내기/);
    assert.match(html, /aria-pressed="true"/);
    // B4: ★ 는 머리줄이 아니라 동그란 동작 줄의 [즐겨찾기] 하나
    assert.match(html, /<button type="button" class="pf-act on" aria-pressed="true" aria-label="즐겨찾는 사람에서 빼기">/, '동작 줄 ★ 하나');
    assert.doesNotMatch(html, /pf-fav/, '머리줄 ★ 없음');
    const mine = renderToStaticMarkup(React.createElement(Profile, { c, person: { id: 1, name: '나' } }));
    assert.doesNotMatch(mine, /메시지 보내기|즐겨찾기/, '내 프로필에는 보내기·즐겨찾기가 없음');
    // B4: 동그란 아이콘 단추 줄, 그 사람과의 다이렉트 메시지에서 열면 [메시지] 없음
    assert.match(html, /<div class="pf-actions"><button type="button" class="pf-act" [^>]*aria-label="메시지 보내기"/);
    const fromDm = renderToStaticMarkup(React.createElement(Profile, { c: { ...c, rooms: [{ id: 30, dm: { userId: 2 } }] }, person: { id: 2, name: '다은' }, fromRoom: 30 }));
    assert.doesNotMatch(fromDm, /메시지 보내기/);
    assert.match(fromDm, /즐겨찾는 사람에서 빼기/);
    assert.match(read('src/ui/routes.jsx'), /c\.go\('profile', \{ userId: person\.id, person, fromRoom: p\.roomId \}\)/);
    const msg = read('src/ui/Message.jsx');
    assert.match(msg, /aria-label=\{t\('nav\.people\.viewProfileOf', \{ name: m\.authorName \}\)\}/);
    assert.equal(ko('nav.people.viewProfileOf', { name: '다은' }), '다은 프로필 보기');
    assert.match(read('src/ui/routes.jsx'), /onProfile=\{\(person\) => c\.go\('profile', \{ userId: person\.id, person \}\)\}/);
  });
});

test('칩·그룹 시트: 닫히는 동안(room·menu·confirm 이 null) 눌려도 오류 없이 무시', async () => {
  const src = read('src/ui/ChatGroups.jsx');
  assert.match(src, /const g = menu; if \(!g\) return; close\(\);/);
  assert.match(src, /onClick=\{\(\) => \{ if \(!menu\) return; setConfirm\(menu\); close\(\); \}\}/);
  assert.match(src, /if \(!g\) return; \/\/ 닫히는 동안/);
  // 방 줄 시트(RowActions.jsx): 닫히는 동안 눌린 항목은 무시
  assert.match(read('src/ui/RowActions.jsx'), /const row = menu; if \(!row\) return; setMenu\(null\); void run\(row, id\);/);
});

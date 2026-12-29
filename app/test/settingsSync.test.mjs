// 서버 사용자 설정 맞추기: 키·값 검사, 서버가 기준, 처음 한 번 올리기(옮겨 오기), 올리지 못한 값 다시 올리기, 실시간 알림 받기, 서버·Mac·폰 사본이 같음
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { SETTING_KEYS, cleanChatGroups, cleanFavoritePeople, cleanSetting, mergeLists, pickedLater, readPick } from '../core/settings.mjs';
import { acceptChange, changedSince, clockSteady, dirtyMap, editOf, heardClock, isDefaultSetting, learnClock, mergeSetting, pairedSettings, planSync, putBody, readAgain, readClock, relearn, rememberSent, sameSetting, takeChange } from '../core/settingsSync.mjs';
import { notStored } from '../core/settingsWriter.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('키는 favoritePeople · chatGroups · theme · gameReferee · bot · onboarding 뿐이고(labsWork 는 정식 기능이 되어 없어짐), 값은 같은 규칙으로 정리', () => {
  // theme: 2026-11 디자인 원칙(docs/design/principles.md 2장)의 밝기·강조색. Mac·폰이 함께 씁니다.
  // gameReferee: 옛 앱의 "다른 사람이 내 AI를 게임 심판으로 쓰기". 새 앱은 bot.others 를 쓰고 두 키를 함께 맞춰요(옛 앱 호환).
  // bot: 사람의 봇 설정. others 는 "다른 사람이 내 봇 부르기"의 기본값(docs/features.md "봇")
  assert.deepEqual(SETTING_KEYS, ['favoritePeople', 'chatGroups', 'theme', 'gameReferee', 'bot', 'onboarding', 'language']);
  // onboarding: 처음 설정 진행(계정 단위). 모르는 값은 "시작하지 않음", 시각은 ISO 모양만
  assert.deepEqual(cleanSetting('onboarding', { v: 9, profile: true, look: 'yes', done: true, at: '2026-12-06T01:02:03.000Z', extra: 1 }).value, { v: 1, profile: true, look: false, done: true, at: '2026-12-06T01:02:03.000Z' });
  assert.deepEqual(cleanSetting('onboarding', { at: '어제' }).value, { v: 1, profile: false, look: false, done: false, at: '' });
  assert.equal(cleanSetting('onboarding', 'done').ok, false);
  assert.equal(cleanSetting('onboarding', [true]).ok, false);
  assert.equal(isDefaultSetting('onboarding', { profile: false, look: false, done: false }), true);
  assert.equal(isDefaultSetting('onboarding', { done: true }), false);
  // 합치기: 어느 기기에서든 마친 단계는 마친 것으로
  assert.deepEqual(mergeSetting('onboarding', { profile: true, at: '2026-12-06T01:00:00.000Z' }, { look: true, done: true, at: '2026-12-06T02:00:00.000Z' }), { v: 1, profile: true, look: true, done: true, at: '2026-12-06T02:00:00.000Z' });
  assert.deepEqual(cleanSetting('bot', { others: 'off', extra: 1 }).value, { others: 'off', platform: '', chain: true });
  assert.deepEqual(cleanSetting('bot', { others: 'everyone' }).value, { others: 'members', platform: '', chain: true });
  assert.deepEqual(cleanSetting('bot', {}).value, { others: 'members', platform: '', chain: true });
  assert.equal(cleanSetting('bot', 'off').ok, false);
  assert.equal(cleanSetting('bot', ['off']).ok, false);
  // 마무리 단계: 시간당 판정 한도(hourly, 60·120·300 가운데, 기본 120)가 더해져 정리한 값에 늘 hourly 가 붙어요.
  assert.deepEqual(cleanSetting('gameReferee', { allow: false, extra: 1 }).value, { allow: false, hourly: 120 });
  assert.deepEqual(cleanSetting('gameReferee', {}).value, { allow: true, hourly: 120 });
  assert.equal(cleanSetting('gameReferee', false).ok, false);
  assert.deepEqual(cleanSetting('theme', { mode: 'dark', accent: 'green' }).value, { mode: 'dark', accent: 'green' });
  assert.deepEqual(cleanSetting('theme', { mode: 'sepia', accent: 'chartreuse', extra: 1 }).value, { mode: 'system', accent: 'blue' });
  // 강조색 9종 + 직접 고르기(custom 은 #rrggbb 일 때만 남기고 소문자로, 색이 없거나 틀리면 accent 를 blue 로)
  for (const accent of ['blue', 'indigo', 'violet', 'pink', 'red', 'orange', 'green', 'teal', 'mono']) assert.equal(cleanSetting('theme', { mode: 'light', accent }).value.accent, accent);
  assert.deepEqual(cleanSetting('theme', { mode: 'dark', accent: 'custom', custom: '#E0527A' }).value, { mode: 'dark', accent: 'custom', custom: '#e0527a' });
  assert.deepEqual(cleanSetting('theme', { accent: 'pink', custom: '#e0527a' }).value, { mode: 'system', accent: 'pink', custom: '#e0527a' });
  for (const bad of [undefined, '', 'e0527a', '#e0527', '#e0527a0', '#gg0000', 12, null, ['#e0527a']]) assert.deepEqual(cleanSetting('theme', { accent: 'custom', custom: bad }).value, { mode: 'system', accent: 'blue' }, String(bad));
  assert.equal(cleanSetting('theme', ['dark']).ok, false);
  assert.equal(cleanSetting('compactChat', true).ok, false);
  assert.equal(cleanSetting('labsWork', true).ok, false);
  assert.deepEqual(cleanFavoritePeople([2, 2, 'x', -1, 5]), [2, 5]);
  assert.equal(cleanFavoritePeople(Array.from({ length: 600 }, (_, i) => i + 1)).length, 500);
  assert.equal(cleanChatGroups(Array.from({ length: 60 }, (_, i) => ({ id: `g${i}`, name: `그룹${i}` }))).length, 50);
  assert.equal(cleanChatGroups([{ id: 'a', name: 'ㄱ'.repeat(25) }])[0].name.length, 20);
  assert.equal(cleanSetting('chatGroups', 'x').ok, false);
});

test('서버가 기준: 서버 값은 기기에 적용하고, 서버에 없고 기기에도 기본값뿐이면 아무것도 안 함', () => {
  const plan = planSync({
    server: { favoritePeople: { value: [3, 3, 4], updatedAt: '2026-01-02T00:00:00.000Z' } },
    local: { favoritePeople: [9], chatGroups: [] },
  });
  assert.deepEqual(plan.apply, { favoritePeople: [3, 4] });
  assert.deepEqual(plan.upload, {});
  assert.deepEqual(plan.meta, { favoritePeople: '2026-01-02T00:00:00.000Z' });
});

test('옮겨 오기: 서버에 없는 키에 기기 값(기본값이 아님)이 있으면 한 번 올림', () => {
  const plan = planSync({ server: {}, local: { favoritePeople: [7], chatGroups: [{ id: 'a', name: '팀', roomIds: [1] }] } });
  assert.deepEqual(plan.upload, { favoritePeople: [7], chatGroups: [{ id: 'a', name: '팀', roomIds: [1] }] });
  assert.deepEqual(plan.apply, {});
  // 서버에 값이 생긴 뒤에는 서버가 이김(다시 올리지 않음)
  const later = planSync({ server: { favoritePeople: { value: [], updatedAt: 'z' } }, local: { favoritePeople: [5] } });
  assert.deepEqual(later.upload, {});
  assert.deepEqual(later.apply, { favoritePeople: [] });
});

test('올리지 못한 값(dirty): 서버가 바탕 그대로면 내 값을 올리고, 그 사이 서버가 바뀌었으면 합쳐서 올리고 기기에도 적용', () => {
  const same = planSync({ server: { favoritePeople: { value: [1], updatedAt: 'a' } }, local: { favoritePeople: [1, 2] }, dirty: { favoritePeople: 'a' } });
  assert.deepEqual(same.upload, { favoritePeople: [1, 2] });
  assert.deepEqual(same.apply, {});
  const none = planSync({ server: {}, local: { favoritePeople: [4] }, dirty: { favoritePeople: '' } }); // 서버에 아직 없던 키
  assert.deepEqual(none.upload, { favoritePeople: [4] });
  // 서버가 그 사이 [1, 9] 로 바뀜: 서버 순서 먼저, 내가 더한 2 는 뒤에(합집합) — 덮어써서 9 를 지우지 않음
  const newer = planSync({ server: { favoritePeople: { value: [1, 9], updatedAt: 'b' } }, local: { favoritePeople: [1, 2] }, dirty: { favoritePeople: 'a' } });
  assert.deepEqual(newer.upload, { favoritePeople: [1, 9, 2] });
  assert.deepEqual(newer.apply, { favoritePeople: [1, 9, 2] });
  assert.deepEqual(newer.meta, { favoritePeople: 'b' });
  // 옛 표기(키 목록)는 바탕을 모르는 것으로 보고 서버가 있으면 합침
  assert.deepEqual(planSync({ server: { favoritePeople: { value: [9], updatedAt: 'b' } }, local: { favoritePeople: [2] }, dirty: ['favoritePeople'] }).upload, { favoritePeople: [9, 2] });
  assert.deepEqual(dirtyMap(['chatGroups', 'nope']), { chatGroups: '' });
  assert.equal(isDefaultSetting('chatGroups', []), true);
  assert.equal(isDefaultSetting('chatGroups', [{ id: 'a', name: 'x', roomIds: [] }]), false);
});

test('합치기: 대화 그룹은 번호별로 서버 것이 먼저(이름은 서버 것·대화는 합집합), 기기에만 있는 그룹은 뒤에', () => {
  const server = [{ id: 'a', name: '서버 이름', roomIds: [1, 2] }, { id: 'b', name: '다른 기기에서 만듦', roomIds: [5] }];
  const local = [{ id: 'a', name: '내 이름', roomIds: [2, 3] }, { id: 'c', name: '내가 만듦', roomIds: [7] }];
  assert.deepEqual(mergeSetting('chatGroups', server, local), [
    { id: 'a', name: '서버 이름', roomIds: [1, 2, 3] }, { id: 'b', name: '다른 기기에서 만듦', roomIds: [5] }, { id: 'c', name: '내가 만듦', roomIds: [7] },
  ]);
  assert.deepEqual(mergeSetting('favoritePeople', [3, 4], [4, 5, 3]), [3, 4, 5]);
  assert.deepEqual(mergeSetting('favoritePeople', 'bad', [2]), [2]);
  assert.deepEqual(mergeSetting('favoritePeople', [2], 'bad'), [2]);
});

test('실시간 알림: 아는 것보다 늦은 것만 받고, 모르는 키·잘못된 값·오래된 것은 버림', () => {
  const meta = { favoritePeople: '2026-01-02T00:00:00.000Z' };
  const msg = (over) => ({ type: 'settings.changed', key: 'favoritePeople', value: [4], updatedAt: '2026-01-03T00:00:00.000Z', ...over });
  assert.deepEqual(acceptChange(meta, msg()), { key: 'favoritePeople', value: [4], updatedAt: '2026-01-03T00:00:00.000Z' });
  assert.equal(acceptChange(meta, msg({ updatedAt: '2026-01-02T00:00:00.000Z' })), null); // 같은 것(내가 쓴 것의 되돌아온 알림)
  assert.equal(acceptChange(meta, msg({ updatedAt: '2026-01-01T00:00:00.000Z' })), null);
  assert.equal(acceptChange(meta, msg({ key: 'dnd' })), null);
  assert.equal(acceptChange(meta, msg({ value: 'x' })), null);
  assert.equal(acceptChange({}, msg({ key: 'labsWork', value: true })), null); // 옛 실험실 키는 받지 않음
  assert.equal(acceptChange(meta, { type: 'other' }), null);
  assert.deepEqual(acceptChange({}, msg({ value: [3, 3] }))?.value, [3]);
});

test('같은 규칙을 쓰는 사본: server/src/userSettings.mjs 는 core/settings.mjs 와 같고, 폰 시험 도우미도 같은 코어를 씀', () => {
  const server = new URL('../../server/src/userSettings.mjs', import.meta.url);
  if (existsSync(server)) assert.equal(readFileSync(server, 'utf8'), read('core/settings.mjs'));
  assert.match(read('electron/chatGroups.mjs'), /from '\.\.\/core\/settings\.mjs'/);
});

test('Mac 연결: 서버에서 읽어 적용하고(시작·다시 연결) 바꾸면 올리고 실시간 알림을 받음', () => {
  const app = read('src/App.jsx'); const shared = read('src/lib/sharedPrefs.js'); // 움직임은 settingsTwoMacs·settingsManyMacs 에서 그대로 돌려 봄
  assert.match(shared, /api\('GET', '\/api\/me\/settings'\)/);
  assert.match(shared, /api\('PUT', `\/api\/me\/settings\/\$\{key\}`/);
  assert.match(app, /msg\.type === 'settings\.changed'\) \{\n\s+shared\.hear\(msg\);/);
  assert.match(app, /shared\.load\(\); \/\/ 끊긴 사이/);
  assert.match(app, /setPrefs\(saved\); \}\)\.catch\(\(\) => \{\}\)\.then\(\(\) => shared\.load\(\)\)/); // 켤 때
  assert.match(app, /sharedLead\.current \|\|= leadWindow\(\{ main: !config\.windowRoomId, onLead: \(\) => void shared\.load\(\) \}\)/); // 서버와는 창 하나만 맞춤
  assert.match(app, /if \(isEditNote\(e\.key\)\) shared\.work\(\);/); // 별도 창에서 고친 것
  assert.match(app, /sharedRef\.current\.restart\(hold === false\);/); // 로그아웃(이 계정의 것을 잊음)·만료·계정 바꾸기(남김)
  // 사람이 고친 것은 모두 shared.save 로 저장해요: 메인에 바로 적으면 서버에 올라가지 않아요(그룹·별·테마, 설정 창, 묻기 카드)
  assert.equal(app.match(/shared\.save\(patch\)/g).length, 3);
  assert.doesNotMatch(app, /window\.room\.setPrefs\(/);
});

test('같은 값 알아보기', () => {
  assert.equal(sameSetting([1, 2], [1, 2]), true);
  assert.equal(sameSetting([1, 2], [2, 1]), false);
  assert.equal(sameSetting(undefined, [1]), false);
});

// 코드 리뷰(2026-11): 테마는 목록이 아니라 객체라 예전 합치기(목록용)에서 예외가 나 그 기기의 공유 설정 동기화가 통째로 멈췄습니다.
test('테마: 올리지 못한 테마가 있는데 그 사이 서버가 바뀌면 이 기기 값이 이기고, 다른 키 동기화는 멈추지 않음', async () => {
  const { planSync, mergeSetting } = await import('../core/settingsSync.mjs');
  assert.deepEqual(mergeSetting('theme', { mode: 'light', accent: 'teal' }, { mode: 'dark', accent: 'violet' }), { mode: 'dark', accent: 'violet' });
  const plan = planSync({
    server: { theme: { value: { mode: 'light', accent: 'teal' }, updatedAt: 'T1' }, favoritePeople: { value: [3], updatedAt: 'T1' } },
    local: { theme: { mode: 'dark', accent: 'violet' }, favoritePeople: [] },
    dirty: { theme: 'T0' },
  });
  assert.deepEqual(plan.upload.theme, { mode: 'dark', accent: 'violet' });
  assert.deepEqual(plan.apply.favoritePeople, [3]);
});

test('봇 설정: 기본값·합치기(한 값이라 기기 값이 이김)·옛 gameReferee 옮기기·두 키 함께 맞추기', () => {
  assert.equal(isDefaultSetting('bot', { others: 'members' }), true);
  assert.equal(isDefaultSetting('bot', undefined), true);
  assert.equal(isDefaultSetting('bot', { others: 'off' }), false);
  assert.deepEqual(mergeSetting('bot', { others: 'members' }, { others: 'off' }), { others: 'off', platform: '', chain: true });
  assert.deepEqual(mergeSetting('bot', 'bad', 'bad'), { others: 'members', platform: '', chain: true });
  // 옮기기: 서버에 bot 이 없는 옛 사용자는 gameReferee.allow 를 이어받아 적용하고 서버에도 한 번 올려요(옛 앱이 읽는 값, 알림은 없음).
  const off = planSync({ server: { gameReferee: { value: { allow: false, hourly: 300 }, updatedAt: 'a' } }, local: {} });
  assert.deepEqual(off.apply.bot, { others: 'off', platform: '', chain: true });
  assert.deepEqual(off.upload, { bot: { others: 'off', platform: '', chain: true } });
  const on = planSync({ server: { gameReferee: { value: { allow: true, hourly: 120 }, updatedAt: 'a' } }, local: {} });
  assert.deepEqual(on.upload, { bot: { others: 'members', platform: '', chain: true } });
  // 서버에 bot 이 이미 있으면 옮기지 않고 서버 값을 따라요
  const done = planSync({ server: { gameReferee: { value: { allow: false }, updatedAt: 'a' }, bot: { value: { others: 'members' }, updatedAt: 'b' } }, local: {} });
  assert.deepEqual(done.apply.bot, { others: 'members', platform: '', chain: true });
  assert.deepEqual(done.upload, {});
  // 이 기기에서 바꿔 두고 올리지 못한 봇 설정이 있으면 그 값이 이겨요(옛 값으로 덮지 않음)
  const mine = planSync({ server: { gameReferee: { value: { allow: false }, updatedAt: 'a' } }, local: { bot: { others: 'members' } }, dirty: { bot: '' } });
  assert.deepEqual(mine.upload, { bot: { others: 'members', platform: '', chain: true } });
  // 두 키 함께 맞추기: 시간당 값은 그대로 두고 허용만, 이미 같으면 아무것도 하지 않아요
  assert.deepEqual(pairedSettings('bot', { others: 'off' }, { gameReferee: { allow: true, hourly: 300 } }), { gameReferee: { allow: false, hourly: 300 } });
  assert.deepEqual(pairedSettings('bot', { others: 'off' }, { gameReferee: { allow: false, hourly: 300 } }), {});
  assert.deepEqual(pairedSettings('bot', { others: 'members' }, {}), { gameReferee: { allow: true, hourly: 120 } });
  assert.deepEqual(pairedSettings('gameReferee', { allow: false }, { bot: { others: 'members' } }), { bot: { others: 'off', platform: '', chain: true } });
  assert.deepEqual(pairedSettings('gameReferee', { allow: true }, { bot: { others: 'members' } }), {});
  assert.deepEqual(pairedSettings('theme', { mode: 'dark' }, {}), {});
});

test('봇 기본 플랫폼(bot.platform, 2단계): 정리·기본값 판단·합치기에서 함께 다니고, 옛 gameReferee 를 바꿔도 지워지지 않아요', () => {
  assert.deepEqual(cleanSetting('bot', { others: 'off', platform: 'kiro' }).value, { others: 'off', platform: 'kiro', chain: true });
  assert.deepEqual(cleanSetting('bot', { platform: 'Bad Id' }).value, { others: 'members', platform: '', chain: true });
  assert.deepEqual(cleanSetting('bot', { platform: 'constructor' }).value.platform, '');
  assert.equal(isDefaultSetting('bot', { others: 'members', platform: 'claude' }), false, '플랫폼을 고르면 올릴 값');
  assert.deepEqual(pairedSettings('gameReferee', { allow: false }, { bot: { others: 'members', platform: 'kiro' } }), { bot: { others: 'off', platform: 'kiro', chain: true } });
  assert.deepEqual(mergeSetting('bot', { others: 'members', platform: 'kiro' }, { others: 'off', platform: 'kiro' }), { others: 'off', platform: 'kiro', chain: true });
});

test('한 값: 못 올린 값보다 서버 값을 나중에 골랐으면 서버를 따르고 표시를 지움. 고른 때는 서버의 chosenAt 과 "얼마 전"으로 견줌', () => {
  const T0 = Date.parse('2027-01-01T00:00:00.000Z');
  const iso = (ms) => new Date(ms).toISOString();
  const [mine, theirs] = [{ mode: 'dark', accent: 'green' }, { mode: 'light', accent: 'pink' }];
  const plan = (remote, picked, clock = { now: T0, serverNow: iso(T0) }) => planSync({ server: { theme: { value: theirs, ...remote } }, local: { theme: mine }, dirty: { theme: 'base' }, picked: picked ? { theme: picked } : {}, clock });
  const follows = (p) => { assert.deepEqual([p.apply.theme, p.upload.theme, p.settled], [theirs, undefined, ['theme']]); };
  const keeps = (p) => { assert.deepEqual([p.upload.theme, p.settled], [mine, []]); };
  follows(plan({ updatedAt: iso(T0 - 1000) }, T0 - 5000));
  keeps(plan({ updatedAt: iso(T0 - 9000) }, T0 - 5000)); // 끊긴 동안 나중에 고른 것은 버리지 않음
  keeps(plan({ updatedAt: iso(T0 - 1000), chosenAt: iso(T0 - 9000) }, T0 - 5000)); // 늦게 올라왔을 뿐 먼저 고른 값
  follows(plan({ updatedAt: iso(T0 - 1000), chosenAt: iso(T0 - 3000) }, T0 - 5000));
  keeps(plan({ updatedAt: 'base' }, T0 - 5000)); // 서버가 그대로
  keeps(plan({ updatedAt: iso(T0 - 1000) }, 0)); // 고른 때를 모르는 옛 표시
  // 서버 시계가 한 시간 다름: 서버 시각끼리 견준 "1초 전"으로 봄
  for (const skew of [-3600e3, 3600e3]) {
    follows(plan({ updatedAt: iso(T0 + skew - 1000) }, T0 - 5000, { now: T0, serverNow: iso(T0 + skew) }));
    keeps(plan({ updatedAt: iso(T0 + skew - 9000) }, T0 - 5000, { now: T0, serverNow: iso(T0 + skew) }));
  }
  // 목록은 고른 때와 상관없이 합침
  const list = planSync({ server: { favoritePeople: { value: [1], updatedAt: iso(T0 - 1000) } }, local: { favoritePeople: [2] }, dirty: { favoritePeople: 'base' }, picked: { favoritePeople: T0 - 5000 }, clock: { now: T0, serverNow: iso(T0) } });
  assert.deepEqual([list.upload.favoritePeople, list.settled], [[1, 2], []]);
});

test('실시간 알림을 따를지 합칠지: 표시가 없으면 따르고, 한 값은 나중에 고른 것이면 따르고, 목록은 합침', () => {
  const T0 = Date.parse('2027-01-01T00:00:00.000Z');
  const msg = (over) => ({ type: 'settings.changed', key: 'theme', value: { mode: 'dark', accent: 'pink' }, updatedAt: '2030-01-01T00:00:10.000Z', ...over });
  const merge = (over, mark) => takeChange({}, msg(over), { now: T0, ...mark })?.merge;
  assert.equal(merge({}, {}), false);
  assert.equal(merge({}, { waiting: true, at: T0 - 5000 }), false);
  assert.equal(merge({}, { waiting: true }), false, '고른 때를 모르는 옛 표시보다 방금 온 알림이 새것');
  assert.equal(merge({ chosenAt: '2030-01-01T00:00:00.000Z' }, { waiting: true, at: T0 - 5000 }), true, '10초 전에 고른 것이 늦게 올라옴');
  assert.equal(merge({ chosenAt: '2030-01-01T00:00:08.000Z' }, { waiting: true, at: T0 - 5000 }), false);
  assert.equal(merge({ key: 'favoritePeople', value: [1] }, { waiting: true, at: T0 - 5000 }), true);
  assert.equal(merge({ key: 'favoritePeople', value: [1] }, {}), false);
  assert.equal(takeChange({ theme: '2031' }, msg(), { waiting: true }), null);
});

test('느린 인터넷에서 늦게 온 알림: 재 둔 서버 시계로 봐서, 그 뒤에 고른 못 올린 내 값을 덮지 않음', () => {
  const T0 = Date.parse('2027-01-01T00:00:00.000Z'); const SKEW = 3600e3; // 서버 시계가 1시간 빠름
  const iso = (ms) => new Date(ms).toISOString();
  const merge = (ago, over = {}) => takeChange({}, { type: 'settings.changed', key: 'theme', value: { mode: 'dark', accent: 'pink' }, updatedAt: iso(T0 + SKEW - ago) }, { now: T0, tick: 9000, waiting: true, at: T0 - 5000, clock: { skew: SKEW, wall: T0 - 9000, tick: 0 }, ...over }).merge;
  assert.equal(merge(8000), true, '8초 전에 저장된 것을 이제 들음. 내가 고른 것(5초 전)이 나중');
  assert.equal(merge(3000), false);
  assert.equal(merge(-4000), false, '서버 시계가 그 사이 앞으로 간 것: 저장되자마자 온 것으로 봄');
  assert.equal(merge(8000, { clock: null }), false, '서버 시계를 모르면 전처럼 저장되자마자 온 것으로 봄');
  assert.equal(merge(8000, { tick: 5000 }), false, '잰 뒤 기기 시계가 바뀌었으면 믿지 않음');
});

test('서버 시계 재기: 가장 빨리 닿은 물음을 쓰고, 어느 쪽 시계든 바뀌면 새로 잼. 시각을 모르는 예전 서버는 재지 않음', () => {
  const T0 = Date.parse('2027-01-01T00:00:00.000Z');
  const ask = (at, out, back, skew = 5000) => [{ asked: T0 + at, got: T0 + at + out + back, serverNow: new Date(T0 + at + out + skew).toISOString() }, at + out + back]; // 닿는 데 out, 답이 오는 데 back
  const first = learnClock(null, ...ask(0, 400, 100));
  assert.deepEqual(first, { skew: 5400, wall: T0, tick: 0 }, '물은 때를 적음');
  const fast = learnClock(first, ...ask(1000, 50, 900));
  assert.deepEqual([fast.skew, learnClock(fast, ...ask(3000, 700, 10)).skew], [5050, 5050], '느린 물음은 앞의 것을 바꾸지 않음');
  assert.deepEqual([learnClock(fast, ...ask(3000, 60, 10, 9000)).skew, learnClock(fast, ...ask(3000, 60, 10, 2000)).skew], [9060, 2060], '서버 시계가 앞으로·뒤로 바뀜');
  const [clock, tick] = ask(3000, 60, 10);
  assert.equal(learnClock(fast, clock, tick - 2000).skew, 5060, '기기 시계만 앞으로 감(바꿨거나 잠듦)');
  for (const jump of [-4000, 4000]) for (const old of [null, first]) { // 답을 기다리는 사이에 기기 시계가 바뀜: 어느 시계로 물었는지 몰라 새로 잴 때까지 믿지 않음
    const [moved, at] = ask(3000, 60, 10); assert.equal(clockSteady(learnClock(old, { ...moved, got: moved.got + jump }, at, at - 70), moved.got + jump, at), false, `${jump}`);
  }
  for (const serverNow of [undefined, '', 'x']) assert.equal(learnClock(fast, { asked: T0, got: T0, serverNow }, 0), null);
  // 올린 답으로도 다시 잼. 올린 답에 시각이 없는 서버면 재 둔 것 그대로
  const again = (old, out, now) => { const [clock, tick] = ask(5000, out, 10); return relearn(old, clock.asked, 5000, now === undefined ? clock.serverNow : now, clock.got, tick); };
  assert.deepEqual([again(first, 30).skew, again(first, 900).skew, again(null, 30).skew, again(first, 30, ''), again(null, 30, '')], [5030, 5400, 5030, first, null]);
  const day = 864e5; const steady = (wall, passed) => clockSteady({ skew: 0, wall: T0, tick: 100 }, T0 + wall, 100 + passed);
  assert.deepEqual([steady(0, 0), steady(400, 0), steady(day, day - 900), steady(600, 0), steady(-600, 0), steady(3600e3, 1000), clockSteady(null)], [true, true, true, false, false, false, false]);
  // 다른 기기의 알림에 적힌 때가 재 둔 서버 시계보다 1초 넘게 앞날이면 버림. 기기 시계가 바뀐 뒤면(어차피 다시 잼) 그대로
  const kept = { skew: 5000, wall: T0, tick: 100 }; const after = (at, moved = 0) => heardClock(kept, T0 + 1000 + 5000 + at, T0 + 1000 + moved, 1100);
  assert.deepEqual([-day, 0, 1000, 1001, day, NaN].map((at) => after(at) === kept), [true, true, true, false, false, true]);
  assert.deepEqual([after(1001), after(day, 600) === kept, heardClock(null, T0)], [null, true, null]);
});

test('올릴 내용: 서버 시계를 재 뒀으면 고른 때를 서버 시계로도 붙임(chosenAt). 믿을 수 없으면 붙이지 않음', () => {
  const T0 = Date.parse('2027-01-01T00:00:00.000Z'); const clock = { skew: 5000, wall: T0 - 10e3, tick: 0 };
  const body = (over, now = T0, tick = 10e3, key = 'theme') => putBody(key, 'x', { base: 'b', at: T0 - 3000, clock, ...over }, now, tick);
  assert.deepEqual(body(), { value: 'x', baseUpdatedAt: 'b', chosenAgo: 3000, chosenAt: '2027-01-01T00:00:02.000Z' });
  const plain = { value: 'x', baseUpdatedAt: 'b', chosenAgo: 3000 };
  assert.deepEqual([body({ clock: null }), body({}, T0, 5000), body({}, T0, 15e3)], [plain, plain, plain], '서버 시계를 모름 · 잰 뒤 기기 시계가 앞으로·뒤로 감');
  assert.deepEqual(body({ at: T0 + 1 }), { ...plain, chosenAgo: 0 }, '지금보다 뒤에 고름: 고를 때와 보낼 때 시계가 다름');
  assert.deepEqual(body({ at: 0 }), { value: 'x', baseUpdatedAt: 'b' });
  assert.deepEqual(putBody('favoritePeople', [1], { at: T0, was: [1], clock }, T0, 10e3), { value: [1], was: [1] });
});

test('고른 때 읽기(서버): 가는 데 걸린 시간은 0~15분일 때만 믿고, 앞으로 어긋난 시각은 지금으로 봄', () => {
  const T0 = Date.parse('2027-01-01T00:00:00.000Z'); const at = (ago) => new Date(T0 - ago).toISOString();
  const pick = (chosenAgo, chosenAt) => readPick({ chosenAgo, chosenAt }, T0);
  assert.deepEqual([pick(0, at(800)), pick(5000, at(5800)), pick(0, at(-900)), pick(0, at(900e3))], [{ ago: 0, trip: 800 }, { ago: 5000, trip: 800 }, { ago: 0, trip: 0 }, { ago: 0, trip: 900e3 }]);
  for (const bad of [at(-1100), at(-3600e3), at(900001), 'x', '', T0, null, undefined, {}]) assert.deepEqual(pick(0, bad), { ago: 0, trip: null }, String(bad));
  assert.deepEqual([pick(5000, at(3000)), pick(-5, at(800)), readPick(null, T0)], [{ ago: 5000, trip: null }, { ago: 0, trip: 800 }, { ago: 0, trip: null }]);
  // 지금 값보다 먼저 고른 것인지: 가는 시간까지 아는 것끼리는 고른 때로, 한쪽이라도 모르면(옛 앱) 닿은 때에서 센 것끼리
  const later = (cur, sure, p) => pickedLater({ at: at(cur), sure }, p, T0);
  assert.deepEqual([later(500, true, { ago: 0, trip: 800 }), later(900, true, { ago: 0, trip: 800 }), later(500, false, { ago: 0, trip: 800 })], [true, false, false]);
  assert.deepEqual([later(500, true, { ago: 800, trip: null }), later(500, false, { ago: 800, trip: null }), later(-5, true, { ago: 0, trip: null }), later(-5, false, { ago: 0, trip: 800 })], [true, true, false, false], '지금 고른 것과 고른 때를 모르는 1.0.97 은 같은 순간에 저장된 것보다 나중');
  assert.deepEqual([0, -1, -1000, -1001].map((at) => later(at, false, { ago: 800, trip: null })).concat(later(-600e3, true, { ago: 0, trip: 800 })), [true, true, true, false, false], '지금 값이 1초 넘게 앞날이면(서버 시계가 뒤로 감) 견주지 않음. 1초까지는 잇달아 저장하며 밀린 것');
});

test('올릴 내용: 고른 지 얼마나 됐는지는 값이 하나뿐인 설정에만 붙임', () => {
  assert.deepEqual(putBody('theme', 'x', { base: 'b', at: 1000 }, 4000), { value: 'x', baseUpdatedAt: 'b', chosenAgo: 3000 });
  assert.deepEqual(putBody('theme', 'x', { base: '', at: 5000 }, 4000), { value: 'x', chosenAgo: 0 }); // 기기 시계를 뒤로 돌림
  assert.deepEqual(putBody('theme', 'x', {}), { value: 'x' });
  // 목록에는 고치기 직전에 보던 목록(was)을 붙임. 모르면 빈 목록(더하기만). 결과를 모르는 채 보냈다가 도로 뺀 것도 넣어, 서버에 닿았으면 빠지게
  assert.deepEqual(putBody('chatGroups', [], { at: 1000 }, 4000), { value: [], was: [] });
  assert.deepEqual(putBody('favoritePeople', [1, 3], { base: 'b', was: [1, 2] }), { value: [1, 3], baseUpdatedAt: 'b', was: [1, 2] });
  assert.deepEqual(putBody('favoritePeople', [1], { was: [1], sent: rememberSent('favoritePeople', undefined, [1, 5]) }).was, [1, 5]);
  const g = (id, ...roomIds) => ({ id, name: id, roomIds });
  assert.deepEqual(putBody('chatGroups', [g('a', 1)], { was: [g('a', 1)], sent: rememberSent('chatGroups', undefined, [g('a', 1, 2), g('n', 9)]) }).was, [g('a', 1, 2), g('n', 9)]);
});

test('목록 세 갈래 합치기: 더한 것·뺀 것만 얹고, 한쪽이 뺀 것은 되살아나지 않음', () => {
  const people = (was, server, mine) => mergeLists('favoritePeople', was, server, mine);
  // [고치기 직전, 서버(다른 기기), 내 것, 결과]
  for (const [name, was, server, mine, want] of [
    ['둘 다 그대로', [1], [1], [1], [1]],
    ['다른 기기만 더함', [1], [1, 2], [1], [1, 2]],
    ['나만 더함', [1], [1], [1, 3], [1, 3]],
    ['저마다 다른 것을 더함', [1], [1, 2], [1, 3], [1, 2, 3]],
    ['둘 다 같은 것을 더함', [1], [1, 2], [1, 2], [1, 2]],
    ['다른 기기가 뺌', [1, 2], [1], [1, 2], [1]],
    ['내가 뺌', [1, 2], [1, 2], [1], [1]],
    ['둘 다 뺌', [1, 2], [1], [1], [1]],
    ['내가 빼는 사이 다른 기기가 더함', [1, 2], [1, 2, 3], [1], [1, 3]],
    ['내가 더하는 사이 다른 기기가 뺌', [1, 2], [1], [1, 2, 3], [1, 3]],
    ['저마다 다른 것을 뺌', [1, 2, 3], [1, 3], [1, 2], [1]],
    ['내가 모두 뺌', [1, 2], [1, 2, 3], [], [3]],
    ['고치기 직전을 모름: 더하기만', [], [1, 2], [2, 3], [1, 2, 3]],
  ]) {
    assert.deepEqual(people(was, server, mine), want, name);
    assert.deepEqual(people(mine, want, mine), want, `${name}: 이어 고칠 것이 없으면 그대로`);
    if (was.length) assert.deepEqual(people(was, want, mine), want, `${name}: 같은 것을 다시 보내도 같음`);
  }
  const G = (id, name, ...roomIds) => ({ id, name, roomIds });
  const groups = (was, server, mine) => mergeLists('chatGroups', was, server, mine);
  for (const [name, was, server, mine, want] of [
    ['내가 지운 그룹에 다른 기기가 대화를 넣음', [G('a', 'A', 1)], [G('a', 'A', 1, 2)], [], []],
    ['다른 기기가 지운 그룹의 이름을 내가 바꿈', [G('a', 'A', 1)], [], [G('a', 'B', 1)], []],
    ['저마다 그룹을 만듦', [], [G('a', 'A')], [G('b', 'B')], [G('a', 'A'), G('b', 'B')]],
    ['그룹 안의 대화도 같은 규칙', [G('a', 'A', 1, 2)], [G('a', 'A', 2, 3)], [G('a', 'A', 1, 4)], [G('a', 'A', 3, 4)]],
    ['나만 이름을 바꿈', [G('a', 'A')], [G('a', 'A', 1)], [G('a', 'B')], [G('a', 'B', 1)]],
    ['다른 기기만 이름을 바꿈', [G('a', 'A')], [G('a', 'B')], [G('a', 'A', 1)], [G('a', 'B', 1)]],
    ['둘 다 이름을 바꿈: 나중에 닿은 내 것', [G('a', 'A')], [G('a', 'B')], [G('a', 'C')], [G('a', 'C')]],
  ]) assert.deepEqual(groups(was, server, mine), want, name);
  const n = (from, k) => Array.from({ length: k }, (_, i) => from + i);
  assert.equal(people([], n(1, 400), n(301, 400)), null, '한도를 넘으면 합치지 않음');
  assert.deepEqual(people(n(1, 100), n(1, 500), n(101, 100)), [...n(101, 400)], '뺀 만큼 자리가 남');
});

test('서버에 물어본 시계는 보낸 때와 받은 때의 가운데, 읽는 사이에 바뀐 키만 앎, 앞날의 고른 때는 믿지 않음', () => {
  assert.deepEqual(readClock(1000, 's', 3000), { now: 2000, asked: 1000, got: 3000, serverNow: 's' });
  assert.deepEqual(changedSince({ theme: 'b', bot: 'a' }, { theme: 'b', bot: 'c', language: 'd' }), { bot: 'c', language: 'd' });
  assert.deepEqual(changedSince({}, undefined), {});
  const T0 = Date.parse('2027-01-01T00:00:00.000Z');
  const iso = (ms) => new Date(ms).toISOString();
  const [green, pink] = [{ mode: 'light', accent: 'green' }, { mode: 'light', accent: 'pink' }];
  const plan = (at, updatedAt = iso(T0 - 60e3)) => planSync({ server: { theme: { value: green, updatedAt } }, local: { theme: pink }, dirty: { theme: 'base' }, picked: { theme: at }, clock: readClock(T0 - 100, iso(T0), T0) });
  assert.deepEqual(plan(T0 + 3600e3).apply.theme, green, '앞날에 고름: 그 사이 바뀐 서버 값');
  assert.deepEqual(plan(T0 + 3600e3, 'base').upload.theme, pink, '서버가 그대로면 내 값');
  assert.deepEqual([plan(T0 - 10).upload.theme, plan(0).upload.theme], [pink, pink], '방금 고름 · 고른 때를 모르는 옛 표시');
  const heard = (at) => takeChange({}, { type: 'settings.changed', key: 'theme', value: green, updatedAt: iso(T0) }, { waiting: true, at, now: T0 }).merge;
  assert.deepEqual([heard(T0 + 3600e3), heard(T0 - 1000)], [false, false]);
});

test('못 올린 목록: 적어 둔 바탕(was)과 견줘 합치고, 올릴 때 쓸 새 바탕을 돌려줌', () => {
  const plan = (updatedAt, was) => planSync({ server: { favoritePeople: { value: [1, 2, 9], updatedAt } }, local: { favoritePeople: [1, 3] }, dirty: { favoritePeople: 'a' }, was: was ? { favoritePeople: was } : {} });
  const seen = (p) => [p.apply.favoritePeople, p.upload.favoritePeople, p.was.favoritePeople];
  assert.deepEqual(seen(plan('b', [1, 2])), [[1, 9, 3], [1, 9, 3], [1, 2, 9]], '서버가 바뀜: 내가 뺀 2 는 빠지고 다른 기기가 더한 9 는 남음');
  assert.deepEqual(seen(plan('b')), [[1, 2, 9, 3], [1, 2, 9, 3], [1, 2, 9]], '바탕을 모르는 옛 표시: 합집합');
  assert.deepEqual(seen(plan('a', [1, 2])), [undefined, [1, 3], [1, 2]], '서버가 그대로: 적어 둔 바탕');
  assert.deepEqual(seen(plan('a')), [undefined, [1, 3], [1, 2, 9]], '바탕을 모르지만 서버가 그대로면 서버 목록이 바탕');
});

test('합친 목록이 한도를 넘으면 올리지도 덮지도 않고 알릴 키로 돌려줌(64KB · 그룹 50개 · 기기 값만으로도 넘침)', () => {
  const group = (id, n) => ({ id, name: id, roomIds: Array.from({ length: n }, (_, i) => 100000 + i) });
  const many = (p, k, n) => Array.from({ length: k }, (_, i) => group(`${p}${i}`, n));
  const plan = (server, local, dirty = { chatGroups: 'a' }) => planSync({ server: { chatGroups: { value: server, updatedAt: 'b' } }, local: { chatGroups: local }, dirty });
  for (const [server, local] of [[many('s', 11, 480), many('m', 11, 480)], [many('s', 30, 1), many('m', 30, 1)], [[], many('m', 40, 480)]]) {
    const p = plan(server, local);
    assert.deepEqual([p.apply, p.upload, p.meta, p.over.chatGroups.key], [{}, {}, { chatGroups: 'b' }, 'errors.setting_too_big']);
  }
  assert.deepEqual(plan(many('s', 20, 1), many('m', 30, 1)).over, {});
  assert.equal(mergeSetting('favoritePeople', Array.from({ length: 400 }, (_, i) => i + 1), Array.from({ length: 400 }, (_, i) => i + 301)), null);
  assert.deepEqual(plan([group('s', 1)], many('m', 40, 480), {}).over, {}, '올리지 못한 변경이 없으면 서버 값');
});

test('결과를 모르는 채 보낸 값: 서버 값이 뒤늦게 닿은 내 옛 선택이면 나중 선택을 올림. 그 뒤에 저장된 같은 값은 다른 기기의 새 선택', () => {
  const T0 = Date.parse('2027-01-01T00:00:00.000Z');
  const iso = (ms) => new Date(ms).toISOString();
  const [green, pink] = [{ mode: 'light', accent: 'green' }, { mode: 'light', accent: 'pink' }];
  const sent = rememberSent('theme', undefined, green, T0 - 60e3); // 초록을 보냈다가 60초 전에 실패를 앎
  const plan = (value, savedAt, skew = 0, list = sent) => planSync({
    server: { theme: { value, updatedAt: iso(savedAt + skew) } }, local: { theme: pink }, dirty: { theme: 'base' }, picked: { theme: T0 - 70e3 }, sent: { theme: list }, clock: { now: T0, serverNow: iso(T0 + skew) },
  });
  for (const skew of [0, -3600e3, 3600e3]) {
    assert.deepEqual([plan(green, T0 - 61e3, skew).upload.theme, plan(green, T0 - 61e3, skew).settled], [pink, []], '내 옛 선택');
    assert.deepEqual([plan(green, T0 - 55e3, skew).upload.theme], [pink], '실패를 안 뒤 조금 늦게 닿음');
    assert.deepEqual([plan(green, T0 - 20e3, skew).apply.theme, plan(green, T0 - 20e3, skew).settled], [green, ['theme']], '한참 뒤에 저장된 같은 값은 다른 기기가 고름');
  }
  assert.deepEqual(plan({ ...green, mode: 'dark' }, T0 - 61e3).settled, ['theme'], '보낸 적 없는 값');
  assert.deepEqual(plan(pink, T0 - 61e3, 0, rememberSent('theme', sent, pink, T0 - 60e3)), { ...plan(pink, T0 - 61e3), upload: {}, settled: ['theme'] }, '나중 선택이 이미 닿았으면 다시 올리지 않음');
  // 알림으로 온 때
  const merge = (value, by) => takeChange({}, { type: 'settings.changed', key: 'theme', value, updatedAt: iso(T0) }, { waiting: true, at: T0 - 70e3, sent: [{ v: green, by }], now: T0 }).merge;
  assert.deepEqual([merge(green, T0 - 2e3), merge(green, T0 - 60e3), merge(pink, T0 - 2e3)], [true, false, false]);
  // 목록: 같은 값은 하나로(가장 늦은 때), 여덟 개까지. 목록은 하나로 모으고(아래 '결과를 모르는 목록'), 처음 설정은 남기지 않음
  assert.deepEqual(rememberSent('theme', sent, green, T0), [{ v: green, by: T0 }]);
  assert.equal(Array.from({ length: 20 }, (_, i) => i).reduce((list, i) => rememberSent('theme', list, i, T0), []).length, 8);
  assert.deepEqual(rememberSent('favoritePeople', rememberSent('favoritePeople', undefined, [1, 2], T0 - 1), [2, 3], T0), [{ v: [2, 3, 1], by: T0 }]);
  assert.deepEqual(rememberSent('onboarding', undefined, {}, T0), []);
});

test('읽는 사이에 더 새것을 알게 된 키는 오래된 답을 버림(적용·올리기·표시 모두 그대로)', () => {
  const server = { theme: { value: { mode: 'dark', accent: 'blue' }, updatedAt: 'b' }, favoritePeople: { value: [1], updatedAt: 'b' } };
  const old = planSync({ server, local: { theme: { mode: 'light', accent: 'pink' }, favoritePeople: [1, 2] }, dirty: { favoritePeople: 'c' }, known: { theme: 'c', favoritePeople: 'c' } });
  assert.deepEqual([old.apply, old.upload, old.meta, old.settled, old.over, old.skipped], [{}, {}, {}, [], {}, ['favoritePeople', 'theme']]);
  const same = planSync({ server, local: {}, known: { theme: 'b', favoritePeople: 'a' } });
  assert.deepEqual([same.apply.theme.mode, same.apply.favoritePeople, same.skipped], ['dark', [1], []]);
  // 답에 아직 없던 키(읽는 사이에 처음 올림): 다시 올리지 않음. 올리지 못한 값이 있으면 올림
  assert.deepEqual(planSync({ server: {}, local: { favoritePeople: [1] }, known: { favoritePeople: 'a' } }).upload, {});
  assert.deepEqual(planSync({ server: {}, local: { favoritePeople: [1] }, dirty: { favoritePeople: 'a' }, known: { favoritePeople: 'a' } }).upload, { favoritePeople: [1] });
  assert.deepEqual(planSync({ server: { gameReferee: { value: { allow: false }, updatedAt: 'a' } }, known: { bot: 'a' } }).upload, {}, '봇 설정 옮겨 오기도 다시 하지 않음');
});

test('결과를 모르는 목록: 닿았든 아니든 지금 내 목록대로 되고, 내가 건드리지 않은 것은 다른 기기가 고친 대로', () => {
  const T0 = 1e12; // 보낸 답을 잃은 때. 읽은 것은 그 1분 뒤
  const G = (roomIds, name = 'A', id = 'g') => ({ id, name, roomIds });
  const sort = (list) => list.map((x) => (x.roomIds ? { ...x, roomIds: [...x.roomIds].sort() } : x)).sort((a, b) => (a.id ? a.id.localeCompare(b.id) : a - b));
  // [맞춘 목록(was), 보냈지만 모르는 것들, 지금 내 목록, 서버 목록, 결과]
  for (const [name, key, was, tries, mine, server, want] of [
    ['다른 기기가 더한 것은 내가 뺀 것이 아님', 'favoritePeople', [1], [[1, 2]], [1, 2], [1, 3], [1, 2, 3]],
    ['더해 보냈다가 도로 뺌: 닿았음', 'favoritePeople', [1], [[1, 2]], [1], [1, 2], [1]],
    ['더해 보냈다가 도로 뺌: 닿지 않음', 'favoritePeople', [1], [[1, 2]], [1], [1], [1]],
    ['빼 보냈다가 다시 더함: 닿았음', 'favoritePeople', [1, 2], [[1]], [1, 2], [1], [1, 2]],
    ['빼 보냈다가 다시 더함: 닿지 않음', 'favoritePeople', [1, 2], [[1]], [1, 2], [1, 2], [1, 2]],
    ['건드리지 않은 것을 다른 기기가 뺌', 'favoritePeople', [1, 2], [[1, 2, 3]], [1, 2, 3], [1], [1, 3]],
    ['두 번 보냄: 앞의 것만 닿음', 'favoritePeople', [1], [[1, 2], [1]], [1], [1, 2], [1]],
    ['그룹 안의 대화를 빼 보냈다가 다시 넣음', 'chatGroups', [G([5, 6])], [[G([5])]], [G([5, 6])], [G([5])], [G([5, 6])]],
    ['그룹 이름을 바꿔 보냈다가 도로 돌림', 'chatGroups', [G([5])], [[G([5], 'B')]], [G([5])], [G([5], 'B')], [G([5])]],
    ['새 그룹이 닿은 뒤 이름을 바꿈', 'chatGroups', [], [[G([5])]], [G([5], 'B')], [G([5, 7])], [G([5, 7], 'B')]],
    ['새 그룹이 닿은 뒤 지움', 'chatGroups', [], [[G([5])]], [], [G([5])], []],
    ['이름을 바꾸는 사이 다른 기기가 대화를 넣음', 'chatGroups', [G([5])], [[G([5], 'B')]], [G([5], 'B')], [G([5, 9])], [G([5, 9], 'B')]],
  ]) {
    const sent = tries.reduce((list, v) => rememberSent(key, list, v, T0, was), undefined);
    const plan = (asked) => planSync({ server: { [key]: { value: server, updatedAt: 'b' } }, local: { [key]: mine }, dirty: { [key]: 'a' }, was: { [key]: was }, sent: { [key]: sent }, clock: readClock(asked, undefined, asked + 100) });
    const done = plan(T0 + 60e3);
    assert.deepEqual(sort(done.upload[key]), sort(want), name);
    assert.deepEqual([done.was[key], done.sent[key]], [server, []], `${name}: 한참 뒤에 읽었으면 서버 목록이 답`);
    // 읽고 올리는 사이 다른 기기가 또 더해도 남아요(못 올린 뒤에는 늘 먼저 읽고 올림)
    const extra = key === 'favoritePeople' ? 77 : G([], 'Z', 'z');
    assert.deepEqual(sort(mergeLists(key, putBody(key, done.upload[key], { was: done.was[key], sent: done.sent[key] }).was, [...server, extra], done.upload[key])), sort([...want, extra]), `${name}: 올리는 사이 또 더함`);
    // 답을 잃자마자 읽었으면 아직 닿는 중일 수 있어 모르는 것을 이어 감: 이제 늦게 닿아도 같은 결과
    const soon = plan(T0 + 1000);
    const next = putBody(key, soon.upload[key], { was: soon.was[key], sent: soon.sent[key] }).was;
    assert.deepEqual(sort(mergeLists(key, next, server, soon.upload[key])), sort(want), `${name}: 바로 읽음`);
    assert.equal(soon.sent[key].length, 1, name);
  }
});

test('화면이 옛것일 때 고친 것은 그 차이만 지금 값에 얹음, 읽는 사이 실패했거나 너무 오래 걸린 답은 다시 읽음', () => {
  assert.deepEqual(editOf('favoritePeople', [1], [1, 9], [1, 2]), [1, 9, 2]);
  assert.deepEqual(editOf('favoritePeople', [1, 2], [1, 2, 9], [1]), [1, 9]);
  assert.deepEqual([editOf('favoritePeople', [1], undefined, [2]), editOf('theme', 'a', 'b', 'c')], [[2], 'c']);
  const failed = (by) => [undefined, [{ v: [1], by }]];
  assert.deepEqual([readAgain(1, 1000, failed(1500), 2000), readAgain(1, 1000, failed(900), 2000), readAgain(1, 1000, [], 2000)], [true, false, false]);
  assert.deepEqual([readAgain(1, 1000, [], 62e3), readAgain(3, 1000, failed(1500), 62e3)], [true, false], '세 번까지만');
});

test('서버에 저장되지 않은 것이 분명한 실패: 방 서버가 거절했거나 보내기 전에 인터넷이 없었음. 보낸 뒤 끊김·시간 넘김·앞단의 답은 모름', () => {
  const seen = (status, code, offline = false) => notStored({ status, code }, offline);
  assert.deepEqual([seen(400, 'bad_setting'), seen(429, 'rate_limited'), seen(503, 'busy'), seen(0, 'offline', true)], [true, true, true, true]);
  assert.deepEqual([seen(0, 'offline'), seen(0, 'timeout'), seen(500, 'server_error'), seen(502, ''), seen(503, 'server_busy'), seen(404, 'not_room_server'), notStored(undefined, false)], Array(7).fill(false));
});

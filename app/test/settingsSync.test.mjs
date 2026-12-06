// 서버 사용자 설정 맞추기: 키·값 검사, 서버가 기준, 처음 한 번 올리기(옮겨 오기), 올리지 못한 값 다시 올리기, 실시간 알림 받기, 서버·Mac·폰 사본이 같음
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { SETTING_KEYS, botOthersOf, cleanChatGroups, cleanFavoritePeople, cleanSetting } from '../core/settings.mjs';
import { acceptChange, dirtyMap, isDefaultSetting, mergeSetting, pairedSettings, planSync, sameSetting } from '../core/settingsSync.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('키는 favoritePeople · chatGroups · theme · gameReferee · bot · onboarding 뿐이고(labsWork 는 정식 기능이 되어 없어짐), 값은 같은 규칙으로 정리', () => {
  // theme: 2026-11 디자인 원칙(docs/design/principles.md 2장)의 밝기·강조색. Mac·폰이 함께 씁니다.
  // gameReferee: 옛 앱의 "다른 사람이 내 AI를 게임 심판으로 쓰기". 새 앱은 bot.others 를 쓰고 두 키를 함께 맞춰요(옛 앱 호환).
  // bot: 사람의 봇 설정. others 는 "다른 사람이 내 봇 부르기"의 기본값(docs/features.md "봇")
  assert.deepEqual(SETTING_KEYS, ['favoritePeople', 'chatGroups', 'theme', 'gameReferee', 'bot', 'onboarding']);
  // onboarding: 처음 설정 진행(계정 단위). 모르는 값은 "시작하지 않음", 시각은 ISO 모양만
  assert.deepEqual(cleanSetting('onboarding', { v: 9, profile: true, look: 'yes', done: true, at: '2026-12-06T01:02:03.000Z', extra: 1 }).value, { v: 1, profile: true, look: false, done: true, at: '2026-12-06T01:02:03.000Z' });
  assert.deepEqual(cleanSetting('onboarding', { at: '어제' }).value, { v: 1, profile: false, look: false, done: false, at: '' });
  assert.equal(cleanSetting('onboarding', 'done').ok, false);
  assert.equal(cleanSetting('onboarding', [true]).ok, false);
  assert.equal(isDefaultSetting('onboarding', { profile: false, look: false, done: false }), true);
  assert.equal(isDefaultSetting('onboarding', { done: true }), false);
  // 합치기: 어느 기기에서든 마친 단계는 마친 것으로
  assert.deepEqual(mergeSetting('onboarding', { profile: true, at: '2026-12-06T01:00:00.000Z' }, { look: true, done: true, at: '2026-12-06T02:00:00.000Z' }), { v: 1, profile: true, look: true, done: true, at: '2026-12-06T02:00:00.000Z' });
  assert.deepEqual(cleanSetting('bot', { others: 'off', extra: 1 }).value, { others: 'off', platform: '', chain: false });
  assert.deepEqual(cleanSetting('bot', { others: 'everyone' }).value, { others: 'members', platform: '', chain: false });
  assert.deepEqual(cleanSetting('bot', {}).value, { others: 'members', platform: '', chain: false });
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
  const app = read('src/App.jsx');
  assert.match(app, /api\('GET', '\/api\/me\/settings'\)/);
  assert.match(app, /api\('PUT', `\/api\/me\/settings\/\$\{key\}`/);
  assert.match(app, /msg\.type === 'settings\.changed'/);
  assert.match(app, /putSharedFrom\(patch, saved\)/); // savePrefs
  assert.match(app, /createKeyedWriter\(\{/); // 키마다 한 번에 하나씩 올림
  assert.match(app, /if \(ch && !sharedWriter\.current\.busy\(ch\.key\)\)/); // 올리는 중인 키의 돌아온 알림은 무시
  assert.match(app, /if \(owner !== userRef\.current\?\.id\) return;/); // 계정이 바뀌었으면 결과·실패 표시를 남기지 않음
  assert.match(app, /const putSharedFrom = useCallback\(\(patch, saved\) => \{ for \(const key of SETTING_KEYS\) if \(key in patch\) putShared/); // 별도 창에서 바꿔도 올림
  assert.ok(!/key in patch && !config\.windowRoomId/.test(app));
  assert.match(app, /putSharedFrom\(patch, next\)/); // 설정 창
  assert.match(app, /loadShared\(\); \/\/ 끊긴 사이/);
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

test('봇 설정: 기본값·합치기(한 값이라 기기 값이 이김)·옛 gameReferee 옮기기와 한 번 알림·두 키 함께 맞추기', () => {
  assert.equal(isDefaultSetting('bot', { others: 'members' }), true);
  assert.equal(isDefaultSetting('bot', undefined), true);
  assert.equal(isDefaultSetting('bot', { others: 'off' }), false);
  assert.deepEqual(mergeSetting('bot', { others: 'members' }, { others: 'off' }), { others: 'off', platform: '', chain: false });
  assert.deepEqual(mergeSetting('bot', 'bad', 'bad'), { others: 'members', platform: '', chain: false });
  // 옮기기: 서버에 bot 이 없는 옛 사용자는 gameReferee.allow 를 이어받아 적용하고 서버에도 한 번 올려요. 꺼져 있었으면 한 번 알려요.
  const off = planSync({ server: { gameReferee: { value: { allow: false, hourly: 300 }, updatedAt: 'a' } }, local: {} });
  assert.deepEqual(off.apply.bot, { others: 'off', platform: '', chain: false });
  assert.deepEqual(off.upload, { bot: { others: 'off', platform: '', chain: false } });
  assert.deepEqual(off.notices, ['botOthersOff']);
  const on = planSync({ server: { gameReferee: { value: { allow: true, hourly: 120 }, updatedAt: 'a' } }, local: {} });
  assert.deepEqual(on.upload, { bot: { others: 'members', platform: '', chain: false } });
  assert.deepEqual(on.notices, []);
  // 서버에 bot 이 이미 있으면 옮기지 않고 서버 값을 따라요
  const done = planSync({ server: { gameReferee: { value: { allow: false }, updatedAt: 'a' }, bot: { value: { others: 'members' }, updatedAt: 'b' } }, local: {} });
  assert.deepEqual(done.apply.bot, { others: 'members', platform: '', chain: false });
  assert.deepEqual(done.upload, {});
  // 이 기기에서 바꿔 두고 올리지 못한 봇 설정이 있으면 그 값이 이겨요(옛 값으로 덮지 않음)
  const mine = planSync({ server: { gameReferee: { value: { allow: false }, updatedAt: 'a' } }, local: { bot: { others: 'members' } }, dirty: { bot: '' } });
  assert.deepEqual(mine.upload, { bot: { others: 'members', platform: '', chain: false } });
  assert.deepEqual(mine.notices, []);
  // 두 키 함께 맞추기: 시간당 값은 그대로 두고 허용만, 이미 같으면 아무것도 하지 않아요
  assert.deepEqual(pairedSettings('bot', { others: 'off' }, { gameReferee: { allow: true, hourly: 300 } }), { gameReferee: { allow: false, hourly: 300 } });
  assert.deepEqual(pairedSettings('bot', { others: 'off' }, { gameReferee: { allow: false, hourly: 300 } }), {});
  assert.deepEqual(pairedSettings('bot', { others: 'members' }, {}), { gameReferee: { allow: true, hourly: 120 } });
  assert.deepEqual(pairedSettings('gameReferee', { allow: false }, { bot: { others: 'members' } }), { bot: { others: 'off', platform: '', chain: false } });
  assert.deepEqual(pairedSettings('gameReferee', { allow: true }, { bot: { others: 'members' } }), {});
  assert.deepEqual(pairedSettings('theme', { mode: 'dark' }, {}), {});
});

test('"다른 사람이 내 봇 부르기"의 실제 값: 대화 값 → bot.others → 옛 gameReferee.allow 차례(서버·Mac·폰이 같은 함수)', () => {
  assert.equal(botOthersOf('off', { others: 'members' }, { allow: true }), 'off');
  assert.equal(botOthersOf('members', { others: 'off' }, { allow: false }), 'members');
  assert.equal(botOthersOf(null, { others: 'off' }, { allow: true }), 'off');
  assert.equal(botOthersOf(null, null, { allow: false }), 'off', '봇 설정이 없는 옛 사용자');
  assert.equal(botOthersOf(null, null, null), 'members', '처음 값');
  assert.equal(botOthersOf('everyone', { others: 'bad' }, { allow: true }), 'members');
});

test('봇 기본 플랫폼(bot.platform, 2단계): 정리·기본값 판단·합치기에서 함께 다니고, 옛 gameReferee 를 바꿔도 지워지지 않아요', () => {
  assert.deepEqual(cleanSetting('bot', { others: 'off', platform: 'kiro' }).value, { others: 'off', platform: 'kiro', chain: false });
  assert.deepEqual(cleanSetting('bot', { platform: 'Bad Id' }).value, { others: 'members', platform: '', chain: false });
  assert.deepEqual(cleanSetting('bot', { platform: 'constructor' }).value.platform, '');
  assert.equal(isDefaultSetting('bot', { others: 'members', platform: 'claude' }), false, '플랫폼을 고르면 올릴 값');
  assert.deepEqual(pairedSettings('gameReferee', { allow: false }, { bot: { others: 'members', platform: 'kiro' } }), { bot: { others: 'off', platform: 'kiro', chain: false } });
  assert.deepEqual(mergeSetting('bot', { others: 'members', platform: 'kiro' }, { others: 'off', platform: 'kiro' }), { others: 'off', platform: 'kiro', chain: false });
});

// Mac: 이름·직함·이메일 공개 스위치와 임시 이름(설정 › 계정), 그리고 비공개인 사람이 섞인 목록·찾기·초대 화면.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadMac, mac } from './support/macScreen.mjs';
import { t as say } from '../core/i18n/index.mjs';
import { dupNameSet, nameHint } from '../src/lib/format.js';
import { mergeMe } from '../src/lib/meUpdate.js';
import { filterPeople } from '../src/lib/people.js';
import { inviteRows, inviteTo } from '../src/lib/inviteLinks.js';
import { botOwnerName, cardMail, cardName, cardTitle, ownName, ownTitle, profileBody, profileChanges, profileFields } from '../src/lib/profileEdit.js';

const mods = await loadMac({ Settings: 'src/dialogs/Settings.jsx', Onboarding: 'src/components/Onboarding.jsx', PeoplePicker: 'src/components/PeoplePicker.jsx', InviteLinkList: 'src/dialogs/InviteLinkForm.jsx#InviteLinkList', SpaceSettingsDialog: 'src/dialogs/SpaceDialogs.jsx#SpaceSettingsDialog' });
const noop = () => {};
const me = {
  id: 1, name: '졸린 수달', title: '', statusText: '', tone: 2, photoV: 0, email: 'me@example.com',
  realName: '나주인', realTitle: '백엔드', alias: '졸린 수달', open: true, companyAccount: false, features: { profilePrivacy: true, profileSwitch: true },
};
const shut = { ...me, open: false }, staff = { ...me, companyAccount: true, companyPlace: true };
const old = { id: 1, name: '나주인', title: '백엔드', statusText: '', tone: 2, photoV: 0, email: 'me@example.com', features: {} };
const empty = { items: [], users: [], devices: [], asks: [] };

// 서버처럼 답하는 설정 › 계정 화면. fail 이 있으면 저장이 실패해요.
async function account(t, first, { locale = 'ko', fail = null } = {}) {
  const sent = [];
  let user = first;
  const api = async (method, path, body) => {
    if (method !== 'PATCH' || path !== '/api/me') return empty;
    sent.push(body);
    if (fail) throw new Error(fail);
    const next = { ...user };
    if (body.newAlias) next.alias = '웃는 고래';
    if ('open' in body) next.open = body.open;
    if ('name' in body) next.realName = body.name;
    if ('title' in body) next.realTitle = body.title;
    next.name = next.open && !next.companyAccount ? next.realName : next.alias;
    next.title = next.open && !next.companyAccount ? next.realTitle : '';
    return { user: next };
  };
  const page = await mac(t, mods, { locale, room: { api } });
  const show = () => page.open(mods.Settings, { user, serverUrl: 'https://room.example.com', prefs: {}, rooms: [], org: null, initialTab: 'account', onClose: noop, onUser: (u) => { user = u; }, onPrefs: async (p) => p, onToast: noop, onLogout: noop, onOrgRefresh: noop });
  await show();
  const toggle = (label) => page.all('[role="switch"]').find((x) => x.getAttribute('aria-label') === label) || null;
  const on = (label) => String(page.propsOf(toggle(label))['aria-checked'] ?? page.propsOf(toggle(label)).checked) === 'true';
  return { page, sent, show, toggle, on, get user() { return user; }, val: (id) => page.propsOf(page.all(`#${id}`)[0]).value, flip: async (label) => { await page.press(label); await show(); } };
}

const SWITCH = '비공개 프로필';
test('설정 › 계정: 스위치는 하나예요. 켜면 이름 칸이 임시 이름이 되고 직함·사진이 비고, 끄면 적어 둔 이름이 그대로 돌아와요', async (t) => {
  const s = await account(t, { ...me, photoV: 3 });
  assert.equal(s.page.all('[role="switch"]').filter((x) => /공개/.test(x.getAttribute('aria-label'))).length, 1);
  assert.deepEqual([s.on(SWITCH), s.val('s-name'), s.val('s-title')], [false, '나주인', '백엔드']);
  const gone = () => ['.set-prof-pbtn', '.set-pic-edit', '.set-foot-bar'].map((x) => s.page.all(x).length);
  assert.deepEqual(gone(), [1, 1, 0], '공개면 사진을 바꿔요');
  assert.equal(s.page.button('다시 뽑기'), null);
  await s.flip(SWITCH);
  assert.deepEqual(s.sent, [{ open: false, shows: {} }]);
  assert.deepEqual([s.on(SWITCH), s.val('s-name'), s.val('s-title')], [true, '졸린 수달', '']);
  assert.ok(s.page.propsOf(s.page.all('#s-name')[0]).readOnly && s.page.propsOf(s.page.all('#s-title')[0]).disabled);
  assert.deepEqual(gone(), [0, 0, 0], '사진을 바꾸는 단추도, 저장할 것도 없어요');
  assert.match(s.page.all('.set-prof-id')[0].textContent, /^졸린 수달$/);
  assert.match(s.page.all('.set-profile')[0].textContent, /졸린 수달$/, '왼쪽 내 카드에도 이메일 없이 임시 이름');
  assert.doesNotMatch(s.page.text(), /나주인/);
  await s.flip(SWITCH);
  assert.deepEqual([s.sent[1], s.on(SWITCH), s.val('s-name'), s.val('s-title')], [{ open: true, shows: {} }, false, '나주인', '백엔드']);
});

test('설정 › 계정: 비공개인 동안 [다시 뽑기]는 임시 이름만 바꾸고, 상태 메시지는 그대로 고칠 수 있어요', async (t) => {
  const s = await account(t, shut);
  await s.page.type('#s-status', '집중');
  await s.page.press('다시 뽑기');
  await s.show();
  assert.deepEqual(s.sent, [{ newAlias: true }]);
  assert.equal(s.val('s-name'), '웃는 고래');
  await s.page.press('저장');
  assert.deepEqual(s.sent[1], { statusText: '집중', shows: {} });
});

test('설정 › 계정: 스위치 저장이 실패하면 되돌리고 까닭을 보여요', async (t) => {
  const s = await account(t, me, { fail: '저장하지 못했어요.' });
  await s.flip(SWITCH);
  assert.equal(s.on(SWITCH), false);
  assert.match(s.page.text(), /저장하지 못했어요/);
  assert.equal(s.val('s-name'), '나주인');
});

test('설정 › 계정: 고치던 이름이 있으면 비공개로 바꿀 때 함께 저장해 잃지 않아요. 이름이 비면 누를 수 없어요', async (t) => {
  const s = await account(t, me);
  await s.page.type('#s-name', '새 이름');
  await s.page.type('#s-status', '쓰는 중');
  await s.flip(SWITCH);
  assert.deepEqual(s.sent, [{ name: '새 이름', open: false, shows: {} }], '상태 메시지는 아직 저장 전');
  assert.equal(s.val('s-status'), '쓰는 중');
  await s.flip(SWITCH);
  assert.equal(s.val('s-name'), '새 이름');
  await s.page.type('#s-name', '');
  await assert.rejects(s.page.press(SWITCH), /흐린 단추/);
});

test('Mac 메인: 다시 이어졌거나 다른 기기에서 바꾼 내 이름을 화면 없이도 바로 써요', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const code = main.slice(main.indexOf('function adoptMe(user) {'), main.indexOf("conn.on('message', (raw) => {"));
  const orchestrator = { me: { ...old, extra: 1 }, set: 0, setUser(u) { this.me = u; this.set += 1; } };
  const conn = { api: async (...a) => (assert.deepEqual(a, ['GET', '/api/me']), { user: { ...me, name: '웃는 고래' } }) };
  const { adoptMe, readMe } = new Function('orchestrator', 'conn', 'mergeMe', `${code}\nreturn { adoptMe, readMe };`)(orchestrator, conn, mergeMe);
  adoptMe(me);
  assert.deepEqual([orchestrator.me.name, orchestrator.me.extra, orchestrator.set], ['졸린 수달', 1, 1]);
  adoptMe(me);
  adoptMe({ ...me, id: 2, name: '남' });
  adoptMe(undefined);
  assert.equal(orchestrator.set, 1, '같거나 다른 사람의 것이면 그대로');
  return readMe().then(() => assert.equal(orchestrator.me.name, '웃는 고래'));
});

test('설정 › 계정: 회사 계정은 공개로 두어도 회사 밖에서는 늘 임시 이름이라고 알려요. 비공개면 그 줄이 없어요', async (t) => {
  const s = await account(t, staff);
  assert.match(s.page.text(), /회사 밖에서는 늘 졸린 수달로 보여요/);
  assert.equal(s.val('s-name'), '나주인');
  await s.page.press('다시 뽑기');
  await s.show();
  assert.match(s.page.text(), /회사 밖에서는 늘 웃는 고래로 보여요/);
  await s.flip(SWITCH);
  assert.doesNotMatch(s.page.text(), /회사 밖에서는/);
  assert.equal(s.val('s-name'), '웃는 고래');
});

test('설정 › 계정(영어)', async (t) => {
  const s = await account(t, { ...staff, name: 'Sleepy Otter', alias: 'Sleepy Otter' }, { locale: 'en' });
  assert.ok(s.toggle('Private profile'));
  assert.match(s.page.text(), /Outside your company, you always appear as Sleepy Otter/);
  assert.ok(s.page.button('Pick another'));
});

test('내 자리에 보이는 이름: 공개면 적은 이름, 비공개면 임시 이름이고 직함·이메일은 비어요', () => {
  assert.deepEqual([cardName(me), cardTitle(me), cardMail(me)], ['나주인', '백엔드', 'me@example.com']);
  assert.deepEqual([cardName(shut), cardTitle(shut), cardMail(shut)], ['졸린 수달', '', '']);
  assert.deepEqual([cardName(old), cardTitle(old), cardMail(old)], ['나주인', '백엔드', 'me@example.com'], '옛 서버');
  assert.deepEqual([staff, { ...staff, open: false }, { ...me, name: '나주인' }, shut].map(botOwnerName), ['나주인', '졸린 수달', '나주인', '졸린 수달']);
  assert.deepEqual(profileChanges({ name: '다른 이름', title: '', statusText: '집중', tone: 2 }, shut), { statusText: '집중' }, '비공개인 동안에는 이름·직함을 보내지 않아요');
});

test('처음 설정: 스위치 하나, 비공개면 이름 칸이 임시 이름이고 사진 올리기가 없어요. 색을 골라도 올려 둔 사진은 지우지 않아요', async (t) => {
  const sent = [];
  const page = await mac(t, mods, { room: { api: async (method, path, body) => { if (method !== 'PATCH') return empty; sent.push(body); return { user: shut }; } } });
  const open = (user) => page.open(mods.Onboarding, { user, step: 'profile', rooms: [], spaces: [], prefs: {}, onUser: noop, onPrefs: async (p) => p, onProgress: noop, onFinish: noop, onToast: noop, onClose: noop });
  const names = () => page.all('input').map((x) => page.propsOf(x).value).filter((v) => ['나주인', '졸린 수달'].includes(v));
  await open({ ...staff, photoV: 2 });
  assert.deepEqual(names(), ['나주인']);
  assert.match(page.text(), /회사 밖에서는 늘 졸린 수달로 보여요/);
  assert.equal(page.all('.ob-swphoto').length, 1);
  await open({ ...shut, photoV: 2 });
  assert.deepEqual([names(), page.all('.ob-swphoto').length], [['졸린 수달'], 0]);
  await page.press('색 5');
  await page.press('계속⌘↵');
  assert.deepEqual(sent, [{ tone: 4, shows: {} }]);
});

test('옛 서버: 스위치와 임시 이름이 없고, 저장에 새 값을 보내지 않아요', async (t) => {
  const s = await account(t, old);
  assert.equal(s.toggle(SWITCH), null);
  assert.equal(s.page.all('.set-prof-private').length, 0);
  assert.equal(s.page.button('다시 뽑기'), null);
  assert.deepEqual(profileBody(old, { title: '팀장' }), { title: '팀장' });
  assert.deepEqual([ownName(old), ownTitle(old)], ['나주인', '백엔드']);
});

test('적은 값: 직함을 비워 두었으면 빈 값이고, 처음 설정도 적은 이름을 채워요', async (t) => {
  assert.equal(ownTitle({ ...me, realTitle: '' }), '');
  assert.deepEqual(profileFields(me), { name: '나주인', title: '백엔드', statusText: '', tone: 2 });
  const page = await mac(t, mods, { room: { api: async () => empty } });
  await page.open(mods.Onboarding, { user: me, step: 'profile', rooms: [], spaces: [], prefs: {}, onUser: noop, onPrefs: async (p) => p, onProgress: noop, onFinish: noop, onToast: noop, onClose: noop });
  const values = page.all('input').map((x) => page.propsOf(x).value);
  assert.ok(values.includes('나주인') && !values.includes('졸린 수달'), values.join(' / '));
});

test('사람 고르기: 비공개인 사람은 줄 아래 글이 없고, 주소 전체를 치면 이메일 없이 찾은 사람이 남아요', async (t) => {
  const hidden = { id: 7, name: '느긋한 판다', title: '', email: '' };
  const api = async (method, path) => {
    const q = new URL(path, 'http://x').searchParams.get('q');
    if (!q) return { users: [{ id: 2, name: '가람', title: '기획', email: 'garam@example.com' }, { id: 3, name: '배고픈 여우', title: '', email: '' }] };
    return { users: q === 'panda@example.com' ? [hidden] : [] };
  };
  const page = await mac(t, mods, { room: { api } });
  await page.open(mods.PeoplePicker, { user: me, online: new Set() });
  await page.settle();
  assert.match(page.text(), /배고픈 여우/);
  assert.equal(page.all('.member-sub').filter((x) => !x.textContent.trim()).length, 0, '빈 줄 없음');
  await page.type(page.all('input')[0], 'panda@example.com');
  await page.run(() => new Promise((r) => setTimeout(r, 320)));
  assert.match(page.text(), /느긋한 판다/);
  assert.doesNotMatch(page.text(), /가람|배고픈 여우/);
});

test('서버가 찾은 사람만 받은 정보와 상관없이 남아요', () => {
  const pool = [{ id: 1, name: '가', email: '' }, { id: 2, name: '나', email: 'b@example.com' }];
  assert.deepEqual(filterPeople(pool, 'a@example.com').map((u) => u.id), []);
  assert.deepEqual(filterPeople(pool, 'a@example.com', new Set([1])).map((u) => u.id), [1]);
});

test('같은 이름 가리기: 이메일이 비공개면 직함으로, 둘 다 비공개면 아무것도 붙이지 않아요', () => {
  const people = [{ name: '민수', email: 'minsu@example.com', title: '기획' }, { name: '민수', email: '', title: '개발' }, { name: '민수', email: '', title: '' }];
  assert.deepEqual(people.map((p) => nameHint(p, dupNameSet(people))), ['minsu', '개발', '']);
});

test('초대 링크: 받는 사람이 비공개면 "비공개 이메일"로 보이고, 링크마다 따로 멈춰요', async (t) => {
  const later = new Date(Date.now() + 3600e3).toISOString();
  const invites = [{ id: 1, email: '', role: '', status: 'active', expiresAt: later }, { id: 2, email: '', role: '', status: 'active', expiresAt: later }, { id: 3, email: 'a@example.com', role: '', status: 'active', expiresAt: later }, { id: 4, email: 'a@example.com', role: '', status: 'active', expiresAt: later }];
  assert.deepEqual(inviteRows(invites).map((r) => r.ids), [[1], [2], [3, 4]]);
  assert.equal(inviteTo(say, invites[2]), 'a@example.com');
  const page = await mac(t, mods);
  await page.open(mods.InviteLinkList, { invites: inviteRows(invites), onCopy: noop, onRevoke: noop });
  assert.equal(page.text().split('비공개 이메일').length - 1, 2);
});

test('워크스페이스 구성원: 비공개인 사람 줄에 빈 글이 없어요', async (t) => {
  const space = { id: 5, name: '팀', description: '', org: 'example.com', orgHome: true, canManage: true, canStages: false, supportsSettingsPatch: true, memberCount: 2, defaultStages: [] };
  const members = [{ userId: 1, id: 1, name: '졸린 수달', title: '', email: 'me@example.com', spaceAdmin: true }, { userId: 3, id: 3, name: '배고픈 여우', title: '', email: '' }];
  const page = await mac(t, mods, { room: { api: async (method, path) => (/\/members/.test(path) ? { members, rooms: [] } : { ...empty, rooms: [] }) } });
  await page.open(mods.SpaceSettingsDialog, { space, user: me, online: new Set(), onClose: noop, onToast: noop, onChanged: noop, onLeaving: noop, onLeaveFailed: noop, onLeft: noop });
  assert.match(page.text(), /배고픈 여우/);
  assert.equal(page.all('.member-sub').filter((x) => !x.textContent.trim()).length, 0);
});

test('저장할 것: 사진은 고르거나 지웠을 때만, 공개 여부는 새 서버에만 함께 보내요', () => {
  assert.deepEqual(profileBody(me, {}, ''), { photo: '', shows: {} });
  assert.deepEqual(profileBody(old, { name: '가' }, undefined), { name: '가' });
});

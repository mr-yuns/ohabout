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
import { openText, ownName, ownTitle, profileBody, profileFields } from '../src/lib/profileEdit.js';

const mods = await loadMac({ Settings: 'src/dialogs/Settings.jsx', Onboarding: 'src/components/Onboarding.jsx', PeoplePicker: 'src/components/PeoplePicker.jsx', InviteLinkList: 'src/dialogs/InviteLinkForm.jsx#InviteLinkList', SpaceSettingsDialog: 'src/dialogs/SpaceDialogs.jsx#SpaceSettingsDialog' });
const noop = () => {};
const me = {
  id: 1, name: '졸린 수달', title: '', statusText: '', tone: 2, photoV: 0, email: 'me@example.com',
  realName: '나주인', realTitle: '백엔드', alias: '졸린 수달', shows: { name: false, title: false, email: false }, features: { profilePrivacy: true },
};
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
    if (body.shows) next.shows = { ...user.shows, ...body.shows };
    if ('name' in body) next.realName = body.name;
    if ('title' in body) next.realTitle = body.title;
    next.name = next.shows.name ? next.realName : next.alias;
    next.title = next.shows.title ? next.realTitle : '';
    return { user: next };
  };
  const page = await mac(t, mods, { locale, room: { api } });
  const show = () => page.open(mods.Settings, { user, serverUrl: 'https://room.example.com', prefs: {}, rooms: [], org: null, initialTab: 'account', onClose: noop, onUser: (u) => { user = u; }, onPrefs: async (p) => p, onToast: noop, onLogout: noop, onOrgRefresh: noop });
  await show();
  const toggle = (label) => page.all('[role="switch"]').find((x) => x.getAttribute('aria-label') === label) || null;
  const on = (label) => String(page.propsOf(toggle(label))['aria-checked'] ?? page.propsOf(toggle(label)).checked) === 'true';
  return { page, sent, show, toggle, on, get user() { return user; }, val: (id) => page.propsOf(page.all(`#${id}`)[0]).value, flip: async (label) => { await page.press(label); await show(); } };
}

test('설정 › 계정: 칸에는 내가 적은 이름·직함, 스위치 셋은 꺼져 있고, 다른 사람에게 보이는 임시 이름을 알려요', async (t) => {
  const s = await account(t, me);
  assert.deepEqual([s.val('s-name'), s.val('s-title')], ['나주인', '백엔드']);
  for (const label of ['이름 공개', '직함 공개', '이메일 공개']) { assert.ok(s.toggle(label), label); assert.equal(s.on(label), false, label); }
  assert.match(s.page.text(), /다른 사람에게는 졸린 수달로 보여요/);
  assert.equal(s.page.propsOf(s.page.button('다시 뽑기')).children, '다시 뽑기', '[다시 뽑기]는 글자만');
  assert.equal(s.page.all('.set-foot-bar').length, 0, '적은 이름과 보이는 이름이 달라도 저장할 것이 없어요');
});

test('설정 › 계정: 스위치를 누르면 그 칸만 바로 저장하고, 이름을 공개하면 임시 이름 줄이 없어져요', async (t) => {
  const s = await account(t, me);
  await s.flip('이름 공개');
  assert.deepEqual(s.sent, [{ shows: { name: true } }]);
  assert.equal(s.on('이름 공개'), true);
  assert.equal(s.page.all('.set-alias').length, 0);
  assert.deepEqual(s.page.all('.set-advised').map((x) => x.textContent), ['비공개 권장'], '공개한 칸 아래에만');
  await s.flip('이메일 공개');
  await s.flip('직함 공개');
  await s.flip('이름 공개');
  assert.deepEqual(s.sent.slice(1), [{ shows: { email: true } }, { shows: { title: true } }, { shows: { name: false } }]);
  assert.deepEqual(s.user.shows, { name: false, title: true, email: true });
  assert.equal(s.page.all('.set-advised').length, 2);
  assert.match(s.page.text(), /다른 사람에게는 졸린 수달로 보여요/);
});

test('설정 › 계정: [다시 뽑기]는 임시 이름만 바꾸고, 쓰던 글은 그대로 둬요', async (t) => {
  const s = await account(t, me);
  await s.page.type('#s-title', '팀장');
  await s.page.press('다시 뽑기');
  await s.show();
  assert.deepEqual(s.sent, [{ newAlias: true }]);
  assert.match(s.page.text(), /다른 사람에게는 웃는 고래로 보여요/);
  assert.deepEqual([s.val('s-name'), s.val('s-title')], ['나주인', '팀장']);
  await s.page.press('저장');
  assert.deepEqual(s.sent[1], { title: '팀장', shows: {} }, 'shows 를 함께 보내야 서버가 적은 값으로 알아들어요');
});

test('설정 › 계정: 스위치 저장이 실패하면 되돌리고 까닭을 보여요', async (t) => {
  const s = await account(t, me, { fail: '저장하지 못했어요.' });
  await s.flip('이름 공개');
  assert.equal(s.on('이름 공개'), false);
  assert.match(s.page.text(), /저장하지 못했어요/);
  assert.match(s.page.text(), /졸린 수달/);
});

test('설정 › 계정: 고치던 이름을 공개하면 저장된 옛 이름이 아니라 칸에 보이는 이름이 공개돼요. 이름이 비면 누를 수 없어요', async (t) => {
  const s = await account(t, me);
  await s.page.type('#s-name', '새 이름');
  await s.page.type('#s-title', '팀장');
  await s.flip('이름 공개');
  assert.deepEqual(s.sent, [{ name: '새 이름', shows: { name: true } }], '직함은 아직 저장 전');
  assert.deepEqual([s.user.name, s.val('s-name'), s.val('s-title')], ['새 이름', '새 이름', '팀장']);
  await s.page.type('#s-name', '고치는 중');
  await s.flip('이름 공개');
  assert.deepEqual(s.sent[1], { shows: { name: false } }, '비공개로 할 때는 공개 여부만');
  assert.equal(s.val('s-name'), '고치는 중');
  await s.page.type('#s-name', '');
  await assert.rejects(s.page.press('이름 공개'), /흐린 단추/);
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

test('설정 › 계정(영어)', async (t) => {
  const s = await account(t, { ...me, name: 'Sleepy Otter', alias: 'Sleepy Otter' }, { locale: 'en' });
  for (const label of ['Public name', 'Public job title', 'Public email']) assert.ok(s.toggle(label), label);
  assert.match(s.page.text(), /Others see you as Sleepy Otter/);
  assert.ok(s.page.button('Pick another'));
});

const OUTSIDE = ['이름을 회사 밖에도 공개', '직함을 회사 밖에도 공개', '이메일을 회사 밖에도 공개'];
test('설정 › 계정: 회사 사람에게는 스위치가 "회사 밖에도 공개"이고, 임시 이름도 회사 밖의 이름이라고 알려요', async (t) => {
  const s = await account(t, { ...me, companyPlace: true });
  for (const label of OUTSIDE) { assert.ok(s.toggle(label), label); assert.equal(s.on(label), false, label); }
  assert.equal(s.toggle('이름 공개'), null);
  assert.equal(s.page.all('.set-openline').filter((x) => /회사 밖에도 공개/.test(x.textContent)).length, 3);
  assert.match(s.page.text(), /회사 밖에서는 졸린 수달로 보여요/);
  assert.doesNotMatch(s.page.text(), /다른 사람에게는/);
  await s.flip(OUTSIDE[0]);
  assert.deepEqual(s.sent, [{ shows: { name: true } }]);
  assert.equal(s.page.all('.set-alias').length, 0);
});

test('설정 › 계정: 회사 사람용 글(영어)', async (t) => {
  const s = await account(t, { ...me, companyPlace: true, name: 'Sleepy Otter', alias: 'Sleepy Otter' }, { locale: 'en' });
  for (const label of ['Public name outside your company', 'Public job title outside your company', 'Public email outside your company']) assert.ok(s.toggle(label), label);
  assert.match(s.page.text(), /Outside your company, you appear as Sleepy Otter/);
});

test('공개 스위치 글: 이 구분을 모르는 서버이거나 회사 사람이 아니면 지금 글 그대로', () => {
  assert.equal(openText(me).open, 'account.profile.open');
  assert.equal(openText({ ...me, companyPlace: false }).seenAs, 'account.profile.seenAs');
  assert.equal(openText({ ...me, companyPlace: true }).openTo.email, 'account.profile.outside.openTo.email');
});

test('처음 설정: 회사 사람이면 스위치 글도 회사 밖을 말해요', async (t) => {
  const page = await mac(t, mods, { room: { api: async () => empty } });
  const open = (user) => page.open(mods.Onboarding, { user, step: 'profile', rooms: [], spaces: [], prefs: {}, onUser: noop, onPrefs: async (p) => p, onProgress: noop, onFinish: noop, onToast: noop, onClose: noop });
  const labels = () => page.all('[role="switch"]').map((x) => x.getAttribute('aria-label'));
  await open({ ...me, companyPlace: true });
  assert.deepEqual(labels().filter((x) => OUTSIDE.includes(x)), OUTSIDE.slice(0, 2));
  assert.match(page.text(), /회사 밖에서는 졸린 수달로 보여요/);
  await open(me);
  assert.deepEqual(labels().filter((x) => /공개/.test(x)), ['이름 공개', '직함 공개']);
  assert.match(page.text(), /다른 사람에게는 졸린 수달로 보여요/);
});

test('옛 서버: 스위치와 임시 이름이 없고, 저장에 새 값을 보내지 않아요', async (t) => {
  const s = await account(t, old);
  for (const label of ['이름 공개', '직함 공개', '이메일 공개']) assert.equal(s.toggle(label), null, label);
  assert.equal(s.page.all('.set-alias').length, 0);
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

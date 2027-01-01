// 폰: 이름·직함·이메일 공개 스위치와 임시 이름(설정 › 내 프로필), 그리고 비공개인 사람이 섞인 목록·찾기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, phone, quietRoom } from './support/screen.mjs';

const { AccountPage, default: Settings } = await load('ui/Me.jsx');
const { default: Setup } = await load('ui/Setup.jsx');
const { PickList, lookupEmailPeople } = await load('ui/PeoplePick.jsx');
const { PAGES } = await load('ui/settingsFind.js');
const { askedNameOf } = await load('ui/workspaceDecision.js');
const noop = () => {};
const me = {
  id: 1, name: '졸린 수달', title: '', statusText: '', tone: 2, photoV: 0, email: 'me@example.com',
  realName: '나주인', realTitle: '백엔드', alias: '졸린 수달', open: true, companyAccount: false, features: { profilePrivacy: true, profileSwitch: true },
};
const shut = { ...me, open: false }, staff = { ...me, companyAccount: true, companyPlace: true };
const old = { id: 1, name: '나주인', title: '백엔드', statusText: '', tone: 2, photoV: 0, email: 'me@example.com', features: {} };
const SWITCH = '비공개 프로필';

async function account(t, first, { locale = 'ko', fail = null } = {}) {
  const page = await phone(t, locale);
  const sent = []; const told = [];
  let user = first;
  const room = quietRoom({ health: async () => ({}), api: async (method, path, body) => {
    if (method !== 'PATCH') return {};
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
  } });
  const show = () => page.open(AccountPage, { room, user, onUser: (u) => { user = u; }, toast: (text) => told.push(text), onBack: noop, onDelete: noop });
  await show();
  const row = (label) => page.all('.switch-row').find((r) => r.querySelector('.nav-title')?.textContent === label) || null;
  const box = (label) => row(label)?.querySelectorAll('input')[0] || null;
  const field = (label) => page.all('.field').find((x) => x.querySelector('.field-label')?.textContent === label).querySelectorAll('input')[0];
  const val = (auto) => page.propsOf(page.all('input').find((x) => page.propsOf(x).autoComplete === auto)).value;
  const flip = async (label, on) => { await page.on(box(label), 'onChange', { target: { checked: on } }); await show(); };
  return { page, sent, told, show, row, at: (label) => page.propsOf(field(label)), on: (label) => page.propsOf(box(label)).checked, disabled: (label) => !!page.propsOf(box(label)).disabled, val, flip, get user() { return user; } };
}

test('내 프로필: 스위치는 하나예요. 켜면 이름 칸이 임시 이름이 되고 직함이 비고, 끄면 적어 둔 이름이 그대로 돌아와요', async (t) => {
  const s = await account(t, { ...me, photoV: 3 });
  assert.equal(s.page.all('.switch-row').length, 1);
  assert.deepEqual([s.on(SWITCH), s.at('이름').value, s.at('직함').value], [false, '나주인', '백엔드']);
  assert.equal(s.page.button('다시 뽑기'), null);
  await s.flip(SWITCH, true);
  assert.deepEqual(s.sent, [{ open: false, shows: {} }]);
  assert.deepEqual([s.on(SWITCH), s.at('이름').value, s.at('직함').value, s.at('이름').readOnly, s.at('직함').readOnly], [true, '졸린 수달', '', true, true]);
  await s.page.press('아바타 색');
  assert.equal(s.page.button('사진 선택') || s.page.button('사진 바꾸기'), null, '비공개인 동안에는 색만');
  assert.doesNotMatch(s.page.text(), /나주인/);
  await s.flip(SWITCH, false);
  assert.deepEqual([s.sent[1], s.at('이름').value, s.at('직함').value], [{ open: true, shows: {} }, '나주인', '백엔드']);
});

test('내 프로필: [다시 뽑기]는 임시 이름만 바꿔요', async (t) => {
  const s = await account(t, shut);
  await s.page.press('다시 뽑기');
  await s.show();
  assert.deepEqual([s.sent, s.at('이름').value], [[{ newAlias: true }], '웃는 고래']);
});

test('내 프로필: 고치던 이름은 비공개로 바꿀 때 함께 저장해요. 이름이 비면 누를 수 없어요', async (t) => {
  const s = await account(t, me);
  const name = () => s.page.all('input').find((x) => s.page.propsOf(x).autoComplete === 'name');
  await s.page.type(name(), '새 이름');
  await s.flip(SWITCH, true);
  await s.flip(SWITCH, false);
  assert.deepEqual([s.sent[0], s.at('이름').value], [{ name: '새 이름', open: false, shows: {} }, '새 이름']);
  await s.page.type(name(), '');
  assert.equal(s.disabled(SWITCH), true);
});

test('내 프로필: 스위치 저장이 실패하면 되돌리고 알려요', async (t) => {
  const s = await account(t, me, { fail: '저장하지 못했어요.' });
  await s.flip(SWITCH, true);
  assert.deepEqual([s.on(SWITCH), s.told.length], [false, 1]);
});

test('내 프로필: 회사 계정은 공개로 두어도 회사 밖에서는 늘 임시 이름이라고 알려요', async (t) => {
  const s = await account(t, staff);
  assert.match(s.page.text(), /회사 밖에서는 늘 졸린 수달로 보여요/);
  assert.ok(s.page.button('다시 뽑기'));
});

test('내 프로필: 회사 계정(영어)', async (t) => {
  const en = await account(t, { ...staff, alias: 'Sleepy Otter' }, { locale: 'en' });
  assert.ok(en.row('Private profile'));
  assert.match(en.page.text(), /Outside your company, you always appear as Sleepy Otter/);
});

test('설정 목록의 내 카드: 비공개면 이메일 없이 임시 이름', async (t) => {
  const page = await phone(t);
  const show = (user) => page.open(Settings, { room: quietRoom({ health: async () => ({}), accounts: async () => [] }), user, toast: noop, onBack: noop, onGo: noop, push: {}, rooms: [], spaces: [], shared: {}, setShared: noop });
  await show(shut);
  const card = () => page.all('.profile-card')[0].textContent;
  assert.match(card(), /졸린 수달/);
  assert.doesNotMatch(card(), /나주인|me@example\.com/);
  await show(me);
  assert.match(card(), /나주인me@example\.com/);
});

test('처음 설정: 비공개면 이름 칸이 임시 이름이고 사진을 고르지 않아요', async (t) => {
  const page = await phone(t);
  const open = (user) => page.open(Setup, { room: quietRoom(), rooms: [], spaces: [], user, flow: 'full', step: 'profile', push: { permission: 'prompt' }, shared: { theme: { mode: 'system', accent: 'blue' } }, setShared: noop, onUser: noop, onProgress: noop, onFinish: noop });
  const values = () => page.all('input').map((x) => page.propsOf(x).value);
  await open(staff);
  assert.ok(values().includes('나주인') && page.all('.m-avbtn').length === 1);
  assert.match(page.text(), /회사 밖에서는 늘 졸린 수달로 보여요/);
  await open(shut);
  assert.ok(values().includes('졸린 수달') && !values().includes('나주인') && page.all('.m-avbtn').length === 0, values().join(' / '));
});

test('설정 찾기: 비공개 프로필 줄은 새 서버에서만 찾아져요', () => {
  const [, when] = PAGES.find((p) => p.go === 'settings.account').rows.find(([at]) => at === 'account.profile.private');
  assert.deepEqual([when({ user: me }), when({ user: old })], [true, false]);
});

test('옛 서버: 스위치와 임시 이름이 없고, 저장에 새 값을 보내지 않아요', async (t) => {
  const s = await account(t, old);
  assert.equal(s.row(SWITCH), null);
  assert.equal(s.page.button('다시 뽑기'), null);
  await s.page.type(s.page.all('input').find((x) => s.page.propsOf(x).autoComplete === 'organization-title'), '팀장');
  await s.page.press('저장');
  assert.deepEqual(s.sent, [{ title: '팀장' }]);
});

test('주소로 찾기: 비공개인 사람은 이메일 없이 와도 남고, 주소가 같은 사람이 있으면 그 사람만', async () => {
  const hidden = { id: 7, name: '느긋한 판다', title: '', email: '' };
  const shown = { id: 8, name: '가람', email: 'Panda@example.com' };
  const room = (users) => quietRoom({ api: async () => ({ users }) });
  const ids = async (users) => (await lookupEmailPeople(room(users), 1, 'panda@example.com')).map((u) => u.id);
  assert.deepEqual(await ids([hidden]), [7]);
  assert.deepEqual(await ids([hidden, shown]), [8]);
  assert.deepEqual(await ids([{ id: 9, name: '나래', email: 'other@example.com' }]), []);
  assert.deepEqual(await ids([{ id: 9, name: 'panda@example.com', email: '' }]), [], '이름에 그 주소를 적어 둔 다른 사람은 아님');
});

test('사람 고르기 목록: 비공개인 사람 줄에 빈 글이 없고, 서버가 찾은 사람은 주소로도 남아요', async (t) => {
  const page = await phone(t);
  const users = [{ id: 2, name: '가람', title: '기획', email: 'garam@example.com' }, { id: 7, name: '느긋한 판다', title: '', email: '' }];
  const show = (query, found) => page.open(PickList, { people: { users, found, online: new Set(), problem: '', load: noop }, query, onQuery: noop, favorites: [], user: me, mode: 'single', onPick: noop, onProfile: noop });
  await show('', new Set());
  assert.deepEqual(page.all('.person-sub').map((x) => x.textContent), ['기획 · garam@example.com', '자리 비움']);
  await show('panda@example.com', new Set([7]));
  assert.deepEqual(page.all('.person-name').map((x) => x.textContent), ['느긋한 판다']);
});

test('판정 창의 내 이름: 그 질문에 적힌 내 이름만 쓰고, 여럿에게 물은 질문의 첫 사람 이름을 나로 보지 않아요', () => {
  const targets = [{ userId: 2, name: '이동료' }, { userId: 1, name: '나주인' }];
  assert.equal(askedNameOf({ targetUserId: 2, targetName: '이동료', meta: { targets } }, me), '나주인');
  assert.equal(askedNameOf({ targetUserId: 1, targetName: '나주인', meta: {} }, me), '나주인');
  assert.equal(askedNameOf({ targetUserId: 2, targetName: '이동료', meta: {} }, me), '졸린 수달');
  assert.equal(askedNameOf(null, me), '졸린 수달');
});

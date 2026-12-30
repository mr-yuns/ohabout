// 폰: 이름·직함·이메일 공개 스위치와 임시 이름(설정 › 내 프로필), 그리고 비공개인 사람이 섞인 목록·찾기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, phone, quietRoom } from './support/screen.mjs';

const { AccountPage } = await load('ui/Me.jsx');
const { default: Setup } = await load('ui/Setup.jsx');
const { PickList, lookupEmailPeople } = await load('ui/PeoplePick.jsx');
const { PAGES } = await load('ui/settingsFind.js');
const { askedNameOf } = await load('ui/workspaceDecision.js');
const noop = () => {};
const me = {
  id: 1, name: '졸린 수달', title: '', statusText: '', tone: 2, photoV: 0, email: 'me@example.com',
  realName: '나주인', realTitle: '백엔드', alias: '졸린 수달', shows: { name: false, title: false, email: false }, features: { profilePrivacy: true },
};
const old = { id: 1, name: '나주인', title: '백엔드', statusText: '', tone: 2, photoV: 0, email: 'me@example.com', features: {} };
const LABELS = ['이름 공개', '직함 공개', '이메일 공개'];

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
    if (body.shows) next.shows = { ...user.shows, ...body.shows };
    if ('name' in body) next.realName = body.name;
    if ('title' in body) next.realTitle = body.title;
    next.name = next.shows.name ? next.realName : next.alias;
    next.title = next.shows.title ? next.realTitle : '';
    return { user: next };
  } });
  const show = () => page.open(AccountPage, { room, user, onUser: (u) => { user = u; }, toast: (text) => told.push(text), onBack: noop, onDelete: noop });
  await show();
  const row = (label) => page.all('.switch-row').find((r) => r.querySelector('.nav-title')?.textContent === label) || null;
  const box = (label) => row(label)?.querySelectorAll('input')[0] || null;
  const val = (auto) => page.propsOf(page.all('input').find((x) => page.propsOf(x).autoComplete === auto)).value;
  const flip = async (label, on) => { await page.on(box(label), 'onChange', { target: { checked: on } }); await show(); };
  return { page, sent, told, show, row, on: (label) => page.propsOf(box(label)).checked, disabled: (label) => !!page.propsOf(box(label)).disabled, val, flip, get user() { return user; } };
}

test('내 프로필: 칸에는 내가 적은 값, 스위치 셋은 꺼져 있고, 다른 사람에게 보이는 임시 이름과 [다시 뽑기]', async (t) => {
  const s = await account(t, me);
  assert.deepEqual([s.val('name'), s.val('organization-title')], ['나주인', '백엔드']);
  assert.deepEqual(LABELS.map(s.on), [false, false, false]);
  assert.match(s.page.text(), /다른 사람에게는 졸린 수달로 보여요/);
  assert.equal(s.page.propsOf(s.page.button('다시 뽑기')).children, '다시 뽑기', '글자만');
});

test('내 프로필: 스위치는 그 칸만 바로 저장하고, 이름을 공개하면 임시 이름이 없어져요', async (t) => {
  const s = await account(t, me);
  await s.flip('이름 공개', true);
  assert.deepEqual(s.sent, [{ shows: { name: true } }]);
  assert.equal(s.on('이름 공개'), true);
  assert.equal(s.page.button('다시 뽑기'), null);
  assert.doesNotMatch(s.page.text(), /졸린 수달/);
  await s.flip('이메일 공개', true);
  await s.flip('직함 공개', true);
  await s.flip('이름 공개', false);
  assert.deepEqual(s.user.shows, { name: false, title: true, email: true });
  assert.match(s.page.text(), /졸린 수달/);
  assert.match(s.page.text(), /비공개 권장/, '공개한 칸에는 권장 한 마디');
});

test('내 프로필: [다시 뽑기]는 쓰던 글을 그대로 두고, 저장에는 shows 를 함께 보내요', async (t) => {
  const s = await account(t, me);
  await s.page.type(s.page.all('input').find((x) => s.page.propsOf(x).autoComplete === 'organization-title'), '팀장');
  await s.page.press('다시 뽑기');
  await s.show();
  assert.match(s.page.text(), /다른 사람에게는 웃는 고래로 보여요/);
  assert.deepEqual([s.val('name'), s.val('organization-title')], ['나주인', '팀장']);
  await s.page.press('저장');
  assert.deepEqual(s.sent, [{ newAlias: true }, { title: '팀장', shows: {} }]);
});

test('내 프로필: 고치던 이름을 공개하면 저장된 옛 이름이 아니라 칸에 보이는 이름이 공개돼요. 이름이 비면 누를 수 없어요', async (t) => {
  const s = await account(t, me);
  const name = () => s.page.all('input').find((x) => s.page.propsOf(x).autoComplete === 'name');
  await s.page.type(name(), '새 이름');
  await s.flip('이름 공개', true);
  assert.deepEqual(s.sent, [{ name: '새 이름', shows: { name: true } }]);
  assert.deepEqual([s.user.name, s.val('name')], ['새 이름', '새 이름']);
  await s.page.type(name(), '');
  assert.equal(s.disabled('이름 공개'), true);
});

test('내 프로필: 스위치 저장이 실패하면 되돌리고 알려요', async (t) => {
  const s = await account(t, me, { fail: '저장하지 못했어요.' });
  await s.flip('이메일 공개', true);
  assert.equal(s.on('이메일 공개'), false);
  assert.equal(s.told.length, 1);
});

test('내 프로필(영어)', async (t) => {
  const s = await account(t, { ...me, name: 'Sleepy Otter', alias: 'Sleepy Otter' }, { locale: 'en' });
  for (const label of ['Public name', 'Public job title', 'Public email']) assert.ok(s.row(label), label);
  assert.match(s.page.text(), /Others see you as Sleepy Otter/);
  assert.ok(s.page.button('Pick another'));
});

const OUTSIDE = ['이름을 회사 밖에도 공개', '직함을 회사 밖에도 공개', '이메일을 회사 밖에도 공개'];
test('내 프로필: 회사 사람에게는 스위치가 "회사 밖에도 공개"이고, 임시 이름도 회사 밖의 이름이라고 알려요', async (t) => {
  const s = await account(t, { ...me, companyPlace: true });
  assert.deepEqual(OUTSIDE.map(s.on), [false, false, false]);
  for (const label of LABELS) assert.equal(s.row(label), null, label);
  assert.match(s.page.text(), /회사 밖에서는 졸린 수달로 보여요/);
  assert.doesNotMatch(s.page.text(), /다른 사람에게는/);
  await s.flip(OUTSIDE[0], true);
  assert.deepEqual(s.sent, [{ shows: { name: true } }]);
});

test('처음 설정: 회사 사람이면 스위치 글도 회사 밖을 말해요', async (t) => {
  const page = await phone(t);
  const open = (user) => page.open(Setup, { room: quietRoom(), rooms: [], spaces: [], user, flow: 'full', step: 'profile', push: { permission: 'prompt' }, shared: { theme: { mode: 'system', accent: 'blue' } }, setShared: noop, onUser: noop, onProgress: noop, onFinish: noop, toast: noop });
  await open({ ...me, companyPlace: true });
  const titles = page.all('.switch-row').map((x) => x.querySelector('.nav-title')?.textContent);
  assert.deepEqual(titles.filter((x) => /공개/.test(x)), OUTSIDE.slice(0, 2));
  assert.match(page.text(), /회사 밖에서는 졸린 수달로 보여요/);
});

test('설정 찾기: 회사 사람에게는 회사 밖 공개 줄만 찾아져요', () => {
  const rows = PAGES.find((p) => p.go === 'settings.account').rows.filter(([at]) => /^account\.profile\.(outside\.)?openTo\./.test(at));
  const seen = (user) => rows.filter(([, when]) => when({ user })).map(([at]) => at.includes('.outside.'));
  assert.deepEqual(seen(me), [false, false, false]);
  assert.deepEqual(seen({ ...me, companyPlace: true }), [true, true, true]);
  assert.deepEqual(seen({ ...old, companyPlace: true }), []);
});

test('옛 서버: 스위치와 임시 이름이 없고, 저장에 새 값을 보내지 않아요', async (t) => {
  const s = await account(t, old);
  for (const label of LABELS) assert.equal(s.row(label), null, label);
  assert.equal(s.page.button('다시 뽑기'), null);
  await s.page.type(s.page.all('input').find((x) => s.page.propsOf(x).autoComplete === 'organization-title'), '팀장');
  await s.page.press('저장');
  assert.deepEqual(s.sent, [{ title: '팀장' }]);
});

test('설정 찾기: 공개 줄은 새 서버에서만 찾아져요', () => {
  const rows = PAGES.find((p) => p.go === 'settings.account').rows.filter(([at]) => at.startsWith('account.profile.openTo.'));
  assert.equal(rows.length, 3);
  for (const [, when] of rows) assert.deepEqual([when({ user: me }), when({ user: old })], [true, false]);
});

test('처음 설정: 이름 칸에 임시 이름이 아니라 적은 이름이 있어요', async (t) => {
  const page = await phone(t);
  await page.open(Setup, { room: quietRoom(), rooms: [], spaces: [], user: me, flow: 'full', step: 'profile', push: { permission: 'prompt' }, shared: { theme: { mode: 'system', accent: 'blue' } }, setShared: noop, onUser: noop, onProgress: noop, onFinish: noop, toast: noop });
  const values = page.all('input').map((x) => page.propsOf(x).value);
  assert.ok(values.includes('나주인') && values.includes('백엔드') && !values.includes('졸린 수달'), values.join(' / '));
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

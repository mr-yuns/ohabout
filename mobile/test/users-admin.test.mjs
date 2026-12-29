// 폰 설정 › 사용자 관리(시안 37, D-30): 첫 화면의 차례, 사람 시트에서 할 수 있는 일, 가입 신청 처리, 늦게 온 답.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load, phone, quietRoom } from './support/screen.mjs';
import { fakeApi } from '../../app/test/support/fakeApi.mjs';

const { UsersAdminPage } = await load('ui/OrgAdmin.jsx');
const { actionsOf, joinNow, peopleOf, staffOf } = await load('ui/usersAdmin.js');

const person = (id, name, over = {}) => ({ id, name, email: `u${id}@example.com`, domain: 'example.com', title: '', status: 'active', createdAt: '2026-12-01T00:00:00Z', canResetPassword: false, orgHasMain: true, ...over });
const member = (id, name, over = {}) => ({ id, name, email: `u${id}@example.com`, title: '', role: null, canHide: true, canScope: true, ...over });
const orgOf = (role, members, over = {}) => ({ domain: 'example.com', isPublic: false, me: { orgAdmin: !!role, orgRole: role, canAppoint: role === 'main' }, settings: { autoApprove: false }, homeSpace: { id: 3, name: '회사' }, admins: members.filter((m) => m.role), members, ...over });
const appTable = (users, over = {}) => ({
  'GET /api/org': { isPublic: true }, 'GET /api/admin/users': { users }, 'GET /api/admin/settings': { settings: { signupApproval: true, allowedDomain: 'example.com' } },
  'GET /api/admin/audit?limit=100': { entries: [] }, ...over,
});
const APP = { id: 1, email: 'u1@example.com', isAdmin: true };
async function screen(t, table, { me = APP, locale } = {}) {
  const net = fakeApi(table);
  const said = [];
  const heard = {};
  const page = await phone(t, locale);
  await page.open(UsersAdminPage, { room: quietRoom({ api: net.api, on: (k, fn) => { heard[k] = fn; } }), me, toast: (text, tone, ms, action) => said.push({ text, tone, action }), onBack: () => said.push({ back: true }), onProfile: (p) => said.push({ profile: p.id }) });
  return { page, net, said, tell: () => page.run(() => heard.notify({ kind: 'pending' })), event: (type) => page.run(() => heard.event?.({ type })) };
}
// 줄의 글은 얼굴의 첫 글자부터 시작해요
const row = (page, name) => page.press(new RegExp(`^.${name}`));
const inSheet = (page, name) => page.run(() => page.propsOf(page.all('.sheet').at(-1).querySelectorAll('button').find((b) => b.textContent.includes(name))).onClick({}));
const defer = () => { let ok; const wait = new Promise((r) => { ok = r; }); return { wait, ok }; };

test('역할마다 사람 시트에 보이는 일: 할 수 없는 일은 없어요', () => {
  const members = [member(1, '나', { role: 'main', canScope: false }), member(2, '서브', { role: 'sub', canScope: false }), member(3, '일반'), member(4, '묶인 이', { companyOnly: true, hidden: true })];
  const users = [person(1, '나', { isAdmin: true, orgAdmin: true, orgRole: 'main' }), person(2, '서브', { orgAdmin: true, orgRole: 'sub' }), person(3, '일반'), person(4, '묶인 이', { hidden: true }), person(9, '공개 메일', { domain: 'gmail.com', canResetPassword: true }), person(10, '대표 없는 회사', { domain: 'new.co', orgHasMain: false })];
  const see = (list, org, app, me = { id: 1 }) => Object.fromEntries(peopleOf(list, org).map((u) => [u.id, actionsOf(u, { me, app, staff: org && staffOf(org) }).join(' ')]));
  assert.deepEqual(see(users, null, true), {
    1: 'copy hide', 2: 'profile copy hide adminOn orgOff disable', 3: 'profile copy hide adminOn disable', 4: 'profile copy show adminOn disable',
    9: 'profile copy hide adminOn reset disable', 10: 'profile copy hide adminOn orgOn disable',
  }, '앱 관리자');
  assert.deepEqual(see(null, orgOf('main', members), false), { 1: 'copy hide', 2: 'profile copy hide subOff', 3: 'profile copy hide scopeOn subOn', 4: 'profile copy show scopeOff subOn' }, '회사 대표 관리자');
  const forSub = members.map((m) => (m.role === 'main' ? { ...m, canHide: false } : m));
  assert.deepEqual(see(null, orgOf('sub', forSub), false, { id: 2 }), { 1: 'profile copy', 2: 'copy hide', 3: 'profile copy hide scopeOn', 4: 'profile copy show scopeOff' }, '서브 관리자');
  assert.equal(see(users, orgOf('main', members), true)[2], 'profile copy hide adminOn subOff disable', '앱 관리자이면서 대표: 서브 관리자 해제는 하나만');
  // 임시 비밀번호(D-28): 서버가 사람마다 준 값만 봐요. 역할로 짐작하지 않고, 값이 없는 옛 서버(위)에서는 줄이 없어요
  const can = members.map((m) => ({ ...m, canResetPassword: m.id === 3 }));
  assert.deepEqual(Object.values(see(null, orgOf('main', can), false)).map((x) => /reset/.test(x)), [false, false, true, false]);
  assert.equal(see(null, orgOf('main', can), false)[3], 'profile copy hide scopeOn subOn reset');
  assert.equal(see([person(3, '일반', { canResetPassword: true })], orgOf('main', members), true)[3], 'profile copy hide scopeOn adminOn subOn reset disable', '둘 다면 그 줄을 그린 목록의 값');
});

test('가입 방법 줄의 값은 앱과 회사의 방법이 같을 때만 말해요', () => {
  assert.equal(joinNow({ signupApproval: true }, null), 'ask');
  assert.equal(joinNow({ signupApproval: true }, { settings: { autoApprove: true } }), '');
  assert.equal(joinNow({ signupApproval: true, publicMailAuto: true }, null), '');
  assert.equal(joinNow(null, { settings: { autoApprove: true } }), 'open');
});

test('첫 화면: 찾기 → 가입 신청 → 들어가는 줄 → 사람. 신청이 없으면 그 묶음이 없고, 한 줄에는 역할 하나만', async (t) => {
  const users = [person(1, '나주인', { isAdmin: true, title: '대표' }), person(2, '이동료', { title: '백엔드 개발자' }), person(3, '정민수', { status: 'disabled' }), person(7, '원다솔', { status: 'pending', title: '기획' })];
  const { page, tell } = await screen(t, appTable(users));
  const order = ['가입 신청 1', '원다솔', '가입 방법승인 받기', '구성원 목록에서 숨긴 계정없음', '사용 중지1명', '바꾼 기록', '사람 2명', '나주인나u1@example.com', '이동료백엔드 개발자'].map((x) => page.text().indexOf(x));
  assert.ok(order.every((n, i) => n >= 0 && (i === 0 || n > order[i - 1])), `${order} ${page.text()}`);
  assert.doesNotMatch(page.text(), /대표|정민수|기획/, '나머지는 시트와 안쪽 화면에');
  await row(page, '원다솔');
  assert.match(page.text(), /기획 · .*신청/);
  users.pop();
  await tell();
  assert.doesNotMatch(page.all('.screen')[0].textContent, /가입 신청/);
});

test('찾기: 이름·이메일·직함으로 찾고, 기다리는 신청과 사용 중지한 사람도 나와요', async (t) => {
  const { page } = await screen(t, appTable([person(1, '나주인', { isAdmin: true }), person(2, '김하늘'), person(3, '박하늘', { status: 'disabled' }), person(4, '정하늘', { status: 'pending' }), person(5, '이동료')]));
  await page.type('input', '하늘');
  const text = page.all('.screen')[0].textContent;
  for (const x of ['김하늘', '박하늘사용 중지', '정하늘', '다시 사용', '찾은 사람 2명']) assert.ok(text.includes(x), x);
  assert.doesNotMatch(text, /이동료|바꾼 기록|가입 방법/);
  await page.type('input', 'U5@');
  assert.match(page.all('.screen')[0].textContent, /이동료/);
  await page.type('input', '없는말');
  assert.match(page.text(), /‘없는말’에 맞는 사람이 없어요/);
});

test('사람이 많아도 60명씩만 그리고, 끝이 가까워지면 이어 그려요', async (t) => {
  let see;
  const before = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class { constructor(fn) { see = () => fn([{ isIntersecting: true }]); } observe() {} disconnect() {} };
  t.after(() => { globalThis.IntersectionObserver = before; });
  const { page } = await screen(t, appTable(Array.from({ length: 316 }, (_, i) => person(i + 1, `사람${i + 1}`))));
  assert.match(page.text(), /사람 316명/);
  assert.equal(page.all('button.ua-row').length, 60);
  await page.run(() => see());
  assert.equal(page.all('button.ua-row').length, 120);
  await page.type('input', 'u3');
  assert.equal(page.all('button.ua-row').length, 28);
});

test('승인: 두 번 눌러도 한 번만 가고, 답이 오면 누른 줄만 바로 빠져요', async (t) => {
  const users = [person(1, '나주인', { isAdmin: true }), person(6, '표지훈', { status: 'pending' }), person(7, '서가온', { status: 'pending' })];
  const sent = defer();
  const again = defer();
  let reads = 0;
  const { page, net, said } = await screen(t, appTable(users, {
    'GET /api/admin/users': () => (++reads === 1 ? { users } : again.wait),
    'POST /api/admin/users/6': () => sent.wait,
  }));
  const ok = page.all('button').filter((b) => b.textContent === '승인')[0];
  await page.run(() => { page.propsOf(ok).onClick({}); page.propsOf(ok).onClick({}); });
  await row(page, '표지훈'); // 처리하는 동안 시트에서 또 승인
  await inSheet(page, '승인');
  assert.equal(net.count('POST /api/admin/users/6'), 1);
  await page.run(() => sent.ok({}));
  assert.equal(page.all('[data-user="6"]').length, 0, '목록을 다시 읽기 전에도 빠짐');
  assert.match(page.all('.screen')[0].textContent, /가입 신청 1서서가온/);
  assert.deepEqual(said, [], '줄이 빠지고 수가 줄어든 것이 바로 보여 알림은 없음(S2M-05)');
});

test('연결이 끊겨 승인하지 못하면 줄이 남고 알리며, 목록을 다시 읽어요', async (t) => {
  const { page, net, said } = await screen(t, appTable([person(1, '나주인', { isAdmin: true }), person(6, '표지훈', { status: 'pending' })], { 'POST /api/admin/users/6': () => { throw Object.assign(new Error('연결이 끊겼어요.'), { code: 'offline' }); } }));
  await page.press(/^승인$/);
  assert.deepEqual(said.map((x) => x.text), ['연결이 끊겼어요.']);
  assert.match(page.text(), /표지훈/);
  assert.equal(net.count('GET /api/admin/users'), 2);
  assert.equal(page.propsOf(page.button(/^승인$/)).disabled, false);
});

test('모두 승인: 다른 관리자가 먼저 처리한 신청은 건너뛰고 나머지를 승인해요', async (t) => {
  let users = [person(1, '나주인', { isAdmin: true }), person(6, '표지훈', { status: 'pending' }), person(7, '서가온', { status: 'pending' }), person(8, '원다솔', { status: 'pending', orgAdminCandidate: true, domain: 'new.co' })];
  const { page, net, said } = await screen(t, appTable(users, {
    'GET /api/admin/users': () => ({ users }),
    'POST /api/admin/users/6': () => { throw Object.assign(new Error('이미'), { code: 'not_pending' }); },
    'POST /api/admin/users/7': () => { users = users.filter((u) => u.id === 1 || u.id === 8); return {}; },
  }));
  await page.press(/^모두 승인$/);
  await inSheet(page, '모두 승인');
  assert.equal(net.count('POST /api/admin/users/7'), 1);
  assert.equal(net.count('POST /api/admin/users/8'), 0, '회사 관리자가 될 사람은 따로 물어요');
  assert.deepEqual(said, [], '줄이 빠진 것이 바로 보여 알림은 없음(S2M-05)');
});

// 화면을 듣는 사람: 결과를 알림 줄 없이 화면 읽기에만, 물음 시트가 닫힌 뒤 한 번. 그려질 때마다 적어 다시 읽히지 않는지도 봐요
test('승인·거절·모두 승인의 결과를 화면 읽기에 한 번 알려요. 보이는 알림은 없고, 실패는 알림 줄만', async (t) => {
  const make = async (t, n, table = {}) => {
    let users = [person(1, '나주인', { isAdmin: true }), person(6, '표지훈', { status: 'pending' }), person(7, '서가온', { status: 'pending' })].slice(0, n + 1);
    const done = (id) => () => { users = users.filter((u) => u.id !== id); return {}; };
    const f = await screen(t, appTable(users, { 'GET /api/admin/users': () => ({ users }), 'POST /api/admin/users/6': done(6), 'POST /api/admin/users/7': done(7), ...table }));
    return { ...f, heard: () => f.page.all('.sr-only[role="status"]').map((x) => x.textContent).join('') };
  };
  const first = (page, name) => page.run(() => { page.propsOf(page.all('button').filter((b) => b.textContent === name)[0]).onClick({}); });
  await t.test('승인, 이어서 거절', async (t) => {
    const { page, said, heard } = await make(t, 2);
    assert.equal(page.all('.sr-only[role="status"]').length, 1, '읽을 칸은 미리 있음');
    assert.equal(heard(), '');
    await first(page, '승인');
    assert.equal(heard(), '표지훈 님을 승인했어요.');
    await first(page, '거절');
    assert.equal(heard(), '', '물음이 열리면 비워 닫을 때 다시 읽지 않음');
    await inSheet(page, '거절');
    assert.equal(heard(), '서가온님의 신청을 거절했어요.');
    assert.deepEqual(said, []);
  });
  await t.test('물음이 떠 있는 동안은 기다림', async (t) => {
    const wait = defer();
    const { page, heard } = await make(t, 2, { 'POST /api/admin/users/6': () => wait.wait });
    await first(page, '승인');
    await page.run(() => { page.propsOf(page.all('button').filter((b) => b.textContent === '거절').at(-1)).onClick({}); });
    await page.run(() => wait.ok({}));
    assert.equal(heard(), '');
    await inSheet(page, '취소');
    assert.equal(heard(), '표지훈 님을 승인했어요.');
  });
  await t.test('보던 사람을 다른 관리자가 사용 중지해 시트가 저절로 닫힌 뒤에도 말함', async (t) => {
    let users = [person(1, '나주인', { isAdmin: true }), person(2, '이동료'), person(6, '표지훈', { status: 'pending' })];
    const f = await screen(t, appTable(users, { 'GET /api/admin/users': () => ({ users }), 'POST /api/admin/users/6': () => { users = users.filter((u) => u.id !== 6); return {}; } }));
    await f.page.press(/이동료/);
    users = users.map((u) => (u.id === 2 ? { ...u, status: 'disabled' } : u));
    await f.tell();
    await first(f.page, '승인');
    assert.equal(f.page.all('.sr-only[role="status"]').map((x) => x.textContent).join(''), '표지훈 님을 승인했어요.');
  });
  await t.test('모두 승인', async (t) => {
    const { page, said, heard } = await make(t, 2);
    await page.press(/^모두 승인$/);
    await inSheet(page, '모두 승인');
    assert.equal(heard(), '2명을 승인했어요.');
    assert.deepEqual(said, []);
  });
  await t.test('실패', async (t) => {
    const { page, said, heard } = await make(t, 1, { 'POST /api/admin/users/6': () => { throw new Error('연결이 끊겼어요.'); } });
    await first(page, '승인');
    assert.deepEqual([heard(), said.map((x) => x.text)], ['', ['연결이 끊겼어요.']]);
  });
});

test('자세히 보는 신청을 다른 관리자가 처리하면 시트를 닫고 알려요', async (t) => {
  let users = [person(1, '나주인', { isAdmin: true }), person(6, '표지훈', { status: 'pending' })];
  const { page, said, tell } = await screen(t, appTable(users, { 'GET /api/admin/users': () => ({ users }) }));
  await row(page, '표지훈');
  users = users.slice(0, 1);
  await tell();
  assert.deepEqual(said.map((x) => x.text), ['표지훈님의 신청은 다른 관리자가 이미 처리했어요.']);
});

test('늦게 온 답은 버려요: 나중에 부른 읽기의 목록이 남아요', async (t) => {
  const slow = defer();
  let n = 0;
  const { page, tell } = await screen(t, appTable([], { 'GET /api/admin/users': () => { n += 1; return n === 2 ? slow.wait : { users: [person(1, '나주인', { isAdmin: true }), person(2, n === 1 ? '처음' : '새 목록')] }; } }));
  await tell();
  await tell();
  assert.match(page.text(), /새 목록/);
  await page.run(() => slow.ok({ users: [person(2, '낡은 목록')] }));
  assert.match(page.text(), /새 목록/);
  assert.doesNotMatch(page.text(), /낡은 목록/);
});

test('그사이 앱 관리자에서 내려왔으면 볼 수 없다고 말하고, 회사 관리자이기도 하면 회사의 것만 보여요', async (t) => {
  for (const role of [null, 'sub']) await t.test(`회사 역할 ${role}`, async (t) => {
    let fired = false;
    const gone = () => { throw Object.assign(new Error('관리자만 할 수 있어요.'), { code: 'not_admin', status: 403 }); };
    const { page, said } = await screen(t, appTable([], {
      'GET /api/org': role ? orgOf(role, [member(1, '나주인', { role }), member(2, '이동료')]) : { isPublic: true }, 'GET /api/org/pending': { users: [] },
      'GET /api/admin/users': () => (fired ? gone() : { users: [person(1, '나주인', { isAdmin: true }), person(2, '이동료'), person(5, '다른 회사', { domain: 'other.co' })] }),
      'GET /api/admin/settings': () => (fired ? gone() : { settings: { signupApproval: true } }), 'POST /api/admin/users/5': () => { fired = true; return gone(); },
    }));
    await row(page, '다른 회사');
    await page.press(/^앱 관리자로 지정$/);
    await page.press(/^관리자로 지정$/);
    assert.equal(said[0].text, '관리자만 할 수 있어요.');
    const text = page.all('.screen')[0].textContent;
    assert.doesNotMatch(text, /다른 회사|바꾼 기록/);
    assert.match(text, role ? /이동료/ : /관리자만 할 수 있어요/);
  });
});

test('회사 대표 관리자: 자기 회사 사람이 보이고, 시트에서 서브 관리자로 지정하고 숨기고 되돌려요', async (t) => {
  const members = [member(1, '나주인', { role: 'main', canScope: false }), member(2, '이동료')];
  const { page, net, said } = await screen(t, { 'GET /api/org': orgOf('main', members), 'GET /api/org/pending': { users: [] } }, { me: { id: 1, email: 'u1@example.com', orgAdmin: true } });
  assert.match(page.text(), /관리자1명구성원 목록에서 숨긴 계정없음회사 워크스페이스만 쓰는 사람없음사람 2명/);
  assert.doesNotMatch(page.text(), /바꾼 기록|사용 중지/);
  assert.equal(net.calls.some(([k]) => k.includes('/api/admin/')), false);
  await row(page, '이동료');
  await page.press(/^서브 관리자로 지정$/);
  assert.match(page.text(), /이동료 님을 서브 관리자로 지정할까요\?/);
  await page.press(/^지정$/);
  assert.deepEqual(net.calls.find(([k]) => k === 'PATCH /api/org/admins/2')[1], { sub: true });
  await row(page, '이동료');
  await page.press(/^구성원 목록에서 숨기기$/);
  await page.press(/^숨기기$/);
  assert.deepEqual(net.calls.find(([k]) => k === 'PATCH /api/org/users/2/hidden')[1], { hidden: true });
  assert.equal(said.at(-1).tone, '');
  await page.run(() => said.at(-1).action.onClick());
  assert.deepEqual(net.calls.filter(([k]) => k === 'PATCH /api/org/users/2/hidden').at(-1)[1], { hidden: false });
});

test('사용 중지: 되돌리기는 내가 한 중지의 번호를 보내고, 이미 중지된 사람이면 되돌리기 없이 그렇게 알려요', async (t) => {
  const stop = async (t, answer) => {
    const f = await screen(t, appTable([person(1, '나주인', { isAdmin: true }), person(2, '이동료')], { 'POST /api/admin/users/2': answer }));
    await row(f.page, '이동료');
    await f.page.press(/^사용 중지$/);
    assert.match(f.page.all('button').find((x) => x.textContent === '중지').className, /danger-solid/);
    await f.page.press(/^중지$/);
    return { ...f, sent: () => f.net.calls.filter(([k]) => k === 'POST /api/admin/users/2').map(([, b]) => b) };
  };
  for (const [name, answer, back] of [['새 서버', { user: {}, changed: true, undo: 41 }, { status: 'active', undo: 41 }], ['옛 서버', { user: {} }, { status: 'active' }]]) await t.test(name, async (t) => {
    const { page, said, sent } = await stop(t, answer);
    assert.match(said.at(-1).text, /이동료님의 사용을 중지했어요/);
    assert.equal(said.at(-1).tone, '', '끝난 일이라 종이 아니라 체크');
    await page.run(() => said.at(-1).action.onClick());
    assert.deepEqual(sent(), [{ status: 'disabled' }, back]);
  });
  await t.test('이미 중지됨', async (t) => {
    const { said } = await stop(t, { user: {}, changed: false });
    assert.deepEqual(said, [{ text: '이동료 님은 이미 사용이 중지돼 있어요.', tone: 'note', action: undefined }]);
  });
});

test('서브 관리자 지정: 사람을 고르는 것만으로는 지정하지 않고 아래 [지정]으로 확정해요', async (t) => {
  const { page, net } = await screen(t, { 'GET /api/org': orgOf('main', [member(1, '나주인', { role: 'main' }), member(2, '이동료')]), 'GET /api/org/pending': { users: [] } }, { me: { id: 1, email: 'u1@example.com', orgAdmin: true } });
  await page.press(/^관리자1명$/);
  await page.press(/^서브 관리자로 지정$/);
  assert.equal(page.propsOf(page.button(/^지정$/)).disabled, true);
  await inSheet(page, '이동료');
  assert.equal(net.count('PATCH /api/org/admins/2'), 0);
  await page.press(/^지정$/);
  assert.deepEqual(net.calls.find(([k]) => k === 'PATCH /api/org/admins/2')[1], { sub: true });
});

test('안쪽 화면: 들어갔다 나와도 첫 화면이 그대로 있고, 바꾼 기록은 누르면 처리한 사람이 펼쳐져요', async (t) => {
  const { page } = await screen(t, appTable([person(1, '나주인', { isAdmin: true })], { 'GET /api/admin/audit?limit=100': { entries: [{ id: 3, at: '2026-12-01T00:00:00Z', text: '사용을 중지했어요.', actorEmail: 'a@example.com', targetEmail: 'b@example.com' }] } }));
  await page.press(/^바꾼 기록$/);
  assert.doesNotMatch(page.text(), /처리한 사람/);
  await page.press(/^사용을 중지했어요/);
  assert.match(page.text(), /처리한 사람 a@example\.com대상 b@example\.com/);
  assert.equal(page.all('.screen').length, 2, '첫 화면은 아래에 그대로');
});

test('대표 권한을 넘기면 할 일이 없는 화면에 남지 않고 설정으로 돌아가요', async (t) => {
  const { page, said } = await screen(t, { 'GET /api/org': orgOf('main', [member(1, '나주인', { role: 'main' }), member(2, '이동료')]), 'GET /api/org/pending': { users: [] } }, { me: { id: 1, email: 'u1@example.com', orgAdmin: true } });
  await page.press(/^관리자1명$/);
  await page.press(/^대표 권한 넘기기$/);
  await inSheet(page, '이동료');
  assert.match(page.text(), /나는 일반 구성원이 돼요\./);
  await inSheet(page, '대표 권한 넘기기');
  assert.ok(said.some((x) => x.back));
  assert.match(said.find((x) => x.text).text, /이동료/);
});

test('영어 화면', async (t) => {
  const { page } = await screen(t, appTable([person(1, 'Me', { isAdmin: true }), person(2, 'Ann', { status: 'pending' })]), { locale: 'en' });
  assert.match(page.text(), /Sign-up requests 1.*How people joinApproval needed.*Change history1 person/);
  assert.doesNotMatch(page.text(), /[가-힣]/);
});

const boss = { me: { id: 1, email: 'u1@example.com', orgAdmin: true } };
const orgTable = (members, over = {}) => ({ 'GET /api/org': orgOf('main', members), 'GET /api/org/pending': { users: [] }, ...over });
const typeInSheet = (page, text) => page.run(() => { const e = page.all('.sheet').at(-1).querySelector('input'); page.propsOf(e).onChange({ target: { value: text } }); });

test('사람 고르는 시트 넷: 많으면 찾기 칸이 있고, 얼굴·이름·이메일이 한 줄이고, 찾는 말로 가려진 사람은 고른 것으로 치지 않아요', async (t) => {
  const members = [member(1, '나주인', { role: 'main', canScope: false }), ...Array.from({ length: 90 }, (_, i) => member(i + 2, `동료${i + 2}`))];
  const { page, net } = await screen(t, orgTable(members), boss);
  const sheet = () => page.all('.sheet').at(-1);
  const ways = [[/^관리자1명$/, /^대표 권한 넘기기$/], [/^관리자1명$/, /^서브 관리자로 지정$/], [/^구성원 목록에서 숨긴 계정없음$/, /^숨길 계정 추가$/], [/^회사 워크스페이스만 쓰는 사람없음$/, /^회사 워크스페이스만 쓸 사람 선택$/]];
  for (const [inside, pick] of ways) {
    await page.press(inside);
    await page.press(pick);
    assert.equal(sheet().querySelectorAll('.ua-row').length, 60, String(pick));
    await typeInSheet(page, '동료77');
    assert.deepEqual(sheet().querySelectorAll('.ua-row').map((b) => b.textContent), ['동동료77u77@example.com']);
    await typeInSheet(page, '없는말');
    assert.match(sheet().textContent, /‘없는말’에 맞는 사람이 없어요/);
    await page.run(() => page.propsOf(page.all('.sheet').at(-1).querySelectorAll('button').find((b) => /닫기/.test(b.getAttribute('aria-label') || ''))).onClick({}));
    await page.run(() => page.propsOf(page.all('.bar-back').at(-1)).onClick({}));
  }
  // 고른 뒤 다른 사람을 찾으면 [지정]은 눌리지 않아요(화면에 없는 사람에게 권한이 가지 않게)
  await page.press(ways[1][0]);
  await page.press(ways[1][1]);
  await inSheet(page, '동료5');
  const act = () => page.propsOf(page.button(/^지정$/)).disabled;
  assert.equal(act(), false);
  await typeInSheet(page, '동료7');
  assert.equal(act(), true);
  await typeInSheet(page, '');
  await page.press(/^지정$/);
  assert.deepEqual(net.calls.filter(([k]) => k.startsWith('PATCH')).map(([k, b]) => [k, b.sub]), [['PATCH /api/org/admins/5', true]]);
});

test('사람이 여덟이 안 되면 고르는 시트에 찾기 칸이 없어요', async (t) => {
  const { page } = await screen(t, orgTable([member(1, '나주인', { role: 'main' }), member(2, '이동료')]), boss);
  await page.press(/^관리자1명$/);
  await page.press(/^대표 권한 넘기기$/);
  assert.equal(page.all('.sheet').at(-1).querySelectorAll('input').length, 0);
});

test('거절 글: 앱 관리자에게는 사용 중지 목록을, 회사 관리자에게는 앱 관리자만 되돌린다고 말해요', async (t) => {
  const wait = person(6, '표지훈', { status: 'pending' });
  for (const [who, table, opt, say] of [
    ['앱 관리자', appTable([person(1, '나주인', { isAdmin: true }), wait]), {}, /거절할까요\?사용 중지 목록에서 다시 받아들일 수 있어요\./],
    ['회사 관리자', orgTable([member(1, '나주인', { role: 'main' })], { 'GET /api/org/pending': { users: [wait] } }), boss, /거절할까요\?같은 이메일로 다시 신청할 수 없고, 앱 관리자만 다시 받아들일 수 있어요\./],
  ]) await t.test(who, async (t) => {
    const { page } = await screen(t, table, opt);
    await page.press(/^거절$/);
    assert.match(page.all('.sheet').at(-1).textContent, say);
  });
});

test('임시 비밀번호: 묻고, 한 번만 보내고, 결과는 [완료]로만 닫혀요', async (t) => {
  const members = [member(1, '나주인', { role: 'main' }), member(2, '이동료', { canResetPassword: true })];
  const sent = defer();
  const { page, net } = await screen(t, orgTable(members, { 'POST /api/admin/users/2/reset-password': () => sent.wait }), boss);
  await row(page, '이동료');
  await page.press(/^비밀번호 재설정$/);
  const ask = page.all('.sheet').at(-1);
  assert.match(ask.textContent, /이동료님의 비밀번호를 재설정할까요\?.*모든 기기에서 로그아웃/);
  const go = ask.querySelectorAll('button').find((b) => b.textContent === '비밀번호 재설정');
  assert.match(go.className, /danger-solid/);
  assert.equal(net.count('POST /api/admin/users/2/reset-password'), 0, '묻기 전에는 보내지 않음');
  await page.run(() => { page.propsOf(go).onClick({}); page.propsOf(go).onClick({}); });
  assert.deepEqual(net.calls.filter(([k]) => /reset-password/.test(k)), [['POST /api/admin/users/2/reset-password', {}]]);
  await page.run(() => sent.ok({ tempPassword: 'abcd-efgh-2345', expiresAt: '2026-12-25T00:00:00Z', codeBy: 'mail' }));
  const done = page.all('.sheet').at(-1);
  assert.match(done.textContent, /이동료님의 임시 비밀번호/);
  assert.match(done.textContent, /abcd-efgh-2345복사/);
  assert.match(done.textContent, /이메일 인증번호도 필요해요/);
  await page.press(/^완료$/);
  await row(page, '이동료');
  assert.doesNotMatch(page.all('.sheet').at(-1).textContent, /abcd-efgh/);
});

test('임시 비밀번호를 만들지 못하면 서버의 글을 그대로 알리고 목록을 다시 읽으며, 저절로 다시 보내지 않아요', async (t) => {
  for (const [code, text] of [['org_reset_denied', '이 계정의 비밀번호는 재설정할 수 없어요.'], ['too_fast', '비밀번호를 여러 번 재설정했어요. 1시간 뒤에 다시 시도해 주세요.'], ['offline', '연결이 끊겼어요.']]) await t.test(code, async (t) => {
    const { page, net, said } = await screen(t, orgTable([member(1, '나주인', { role: 'main' }), member(2, '이동료', { canResetPassword: true })], { 'POST /api/admin/users/2/reset-password': () => { throw Object.assign(new Error(text), { code, status: 403 }); } }), boss);
    const before = net.count('GET /api/org');
    await row(page, '이동료');
    await page.press(/^비밀번호 재설정$/);
    await inSheet(page, '비밀번호 재설정');
    assert.deepEqual(said.map((x) => x.text), [text]);
    assert.equal(net.count('POST /api/admin/users/2/reset-password'), 1);
    assert.equal(net.count('GET /api/org'), before + 1);
    assert.doesNotMatch(page.text(), /임시 비밀번호$/);
  });
});

test('사람 시트의 그림: 숨기기는 가린 눈, 사용 중지는 금지 표시(Mac 과 같게)', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  const phone = read('../src/ui/OrgAdmin.jsx');
  assert.match(phone, /hide: \['EyeOff', 'settings\.users\.hideFromList'/);
  assert.match(phone, /disable: \['Ban', 'settings\.users\.disableAct'/);
  const mac = read('../../app/src/dialogs/Settings.jsx');
  assert.match(mac, /<Icon\.EyeOff size=\{15\} \/>\}[^\n]*hideAsk\(u\)/);
  assert.match(mac, /<Icon\.Ban size=\{15\} \/>\}[^\n]*status: 'disabled'/);
  assert.match(read('../../app/src/dialogs/ProfileDialog.jsx'), /key: 'block', icon: <Icon\.Ban /);
});

test('화면을 열어 둔 사이 그 사람이 새 비밀번호를 정하면 "비밀번호 재설정 중"이 사라져요(다시 이어졌을 때도)', async (t) => {
  for (const type of ['users.changed', 'hello']) await t.test(type, async (t) => {
    let mustChange = true;
    const people = () => ({ users: [person(1, '나', { isAdmin: true }), person(3, '박지민', { domain: null, mustChange })] });
    const { page, event } = await screen(t, appTable([], { 'GET /api/admin/users': people }));
    assert.match(page.text(), /비밀번호 재설정 중/);
    mustChange = false;
    await event(type);
    assert.doesNotMatch(page.text(), /비밀번호 재설정 중/);
  });
});

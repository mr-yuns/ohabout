// 내 프로필 고치기: 바꾼 칸만 보내고, 다른 기기에서 바꾼 값은 손대지 않은 칸에만 들어와요(Mac · 처음 설정 · 폰이 함께 쓰는 규칙).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadMac, mac } from './support/macScreen.mjs';
import { profileChanges } from '../src/lib/profileEdit.js';

const mods = await loadMac({ Settings: 'src/dialogs/Settings.jsx', Onboarding: 'src/components/Onboarding.jsx' });
const noop = () => {};
const me = { id: 1, name: '나주인', title: '백엔드', statusText: '집중', tone: 2, photoV: 0, email: 'me@example.com', features: {} };

test('바뀐 칸만: 앞뒤 빈칸만 다르면 같은 값이고, 받지 않은 칸은 보내지 않아요', () => {
  assert.deepEqual(profileChanges({ name: '나주인 ', title: '백엔드', statusText: '집중', tone: 2 }, me), {});
  assert.deepEqual(profileChanges({ name: '나주인', title: ' 기획', statusText: '', tone: null }, me), { title: '기획', statusText: '', tone: null });
  assert.deepEqual(profileChanges({ name: '새 이름' }, me), { name: '새 이름' });
});

async function account(t, api) {
  const page = await mac(t, mods, { room: { api } });
  let user = me;
  const props = () => ({ user, serverUrl: 'https://room.example.com', prefs: {}, rooms: [], org: null, initialTab: 'account', onClose: noop, onUser: (u) => { user = u; }, onPrefs: async (p) => p, onToast: noop, onLogout: noop, onOrgRefresh: noop });
  const show = () => page.open(mods.Settings, props());
  await show();
  return { page, show, get user() { return user; }, set user(u) { user = u; }, val: (id) => page.propsOf(page.all(`#${id}`)[0]).value };
}

test('Mac 설정: 다른 기기에서 이름을 바꾸면 손대지 않은 칸만 새 값이 되고, 쓰던 직무는 그대로이며, 저장은 직무만 보내요', async (t) => {
  const sent = [];
  const s = await account(t, async (method, path, body) => {
    if (method === 'PATCH' && path === '/api/me') { sent.push(body); return { user: { ...s.user, ...body } }; }
    return { items: [], users: [], devices: [], asks: [] };
  });
  await s.page.type('#s-title', '팀장');
  s.user = { ...me, name: '새 이름', title: '기획', statusText: '휴가' }; // 폰에서 바꿈
  await s.show();
  assert.deepEqual([s.val('s-name'), s.val('s-title'), s.val('s-status')], ['새 이름', '팀장', '휴가']);
  await s.page.press('저장');
  assert.deepEqual(sent, [{ title: '팀장' }], '이름과 상태 메시지는 보내지 않아 폰에서 바꾼 값이 남아요');
  await s.show();
  assert.equal(s.val('s-title'), '팀장');
  assert.equal(s.page.all('.set-foot-bar').length, 0, '저장한 뒤에는 저장 줄이 없어요');
});

test('Mac 설정: 저장하는 사이 다시 고친 칸은 남고, 서버가 정리한 값은 들어와요', async (t) => {
  let done;
  const s = await account(t, (method, path) => (method === 'PATCH' && path === '/api/me' ? new Promise((r) => { done = r; }) : Promise.resolve({ items: [], users: [], devices: [], asks: [] })));
  await s.page.type('#s-name', '김  하늘');
  await s.page.type('#s-title', '팀장');
  await s.page.press('저장');
  await s.page.type('#s-title', '백엔드'); // 답이 오기 전에 처음 값으로 되돌려 적음
  await s.page.run(() => done({ user: { ...me, name: '김 하늘', title: '팀장' } }));
  await s.show();
  assert.deepEqual([s.val('s-name'), s.val('s-title')], ['김 하늘', '백엔드']);
  assert.equal(s.page.all('.set-foot-bar').length, 1, '되돌려 적은 직무는 아직 저장 전');
});

test('Mac 설정 › 사용자 관리: 열어 둔 사이 그 사람이 새 비밀번호를 정하면 "비밀번호 재설정 중"이 사라져요(다시 이어졌을 때도)', async (t) => {
  const admin = { ...me, isAdmin: true };
  for (const type of ['users.changed', 'hello']) await t.test(type, async (t) => {
    const heard = [];
    let mustChange = true;
    const people = () => [{ ...admin, status: 'active' }, { id: 3, name: '박지민', email: 'u3@example.com', status: 'active', mustChange }];
    const page = await mac(t, mods, { room: { onEvent: (fn) => { heard.push(fn); return () => {}; }, api: async (method, path) => ({ settings: {}, items: [], users: path === '/api/admin/users' ? people() : [] }) } });
    await page.open(mods.Settings, { user: admin, serverUrl: 'https://room.example.com', prefs: {}, rooms: [], org: null, initialTab: 'users', onClose: noop, onUser: noop, onPrefs: async (p) => p, onToast: noop, onLogout: noop, onOrgRefresh: noop });
    assert.match(page.text(), /비밀번호 재설정 중/);
    mustChange = false;
    await page.run(() => heard.forEach((fn) => fn({ type })));
    assert.doesNotMatch(page.text(), /비밀번호 재설정 중/);
  });
});

test('Mac 설정: 끝에 빈칸만 더 있는 칸도 새 값을 따라가고, 값이 그대로인 새로 고침은 치던 빈칸을 지우지 않아요', async (t) => {
  const s = await account(t, async () => ({ items: [], users: [], devices: [], asks: [] }));
  await s.page.type('#s-title', '백엔드 ');
  s.user = { ...me, statusText: '휴가' };
  await s.show();
  assert.deepEqual([s.val('s-title'), s.val('s-status')], ['백엔드 ', '휴가'], '직무는 그대로인 새로 고침');
  s.user = { ...me, title: '기획', statusText: '휴가' };
  await s.show();
  assert.equal(s.val('s-title'), '기획');
});

test('다른 기기에서 바뀐 값은 화면에 그리기 전에 맞춰요([저장] 줄이 잠깐도 뜨지 않게)', () => {
  const src = readFileSync(new URL('../src/lib/profileEdit.js', import.meta.url), 'utf8');
  assert.match(src, /useLayoutEffect\(/);
  assert.doesNotMatch(src, /\buseEffect\(/);
});

for (const [what, newer, sentWant] of [['이름·직무', { name: '폰에서 바꾼 이름', title: '기획' }, []], ['직무만, 이름은 여기서 적는 중', { title: '기획' }, [{ name: '새로 적은 이름' }]]]) {
  test(`Mac 처음 설정: 열어 둔 사이 폰에서 ${what} 바꾸면 따라가고, 여기서 바꾼 칸만 보내요`, async (t) => {
    const sent = [];
    const page = await mac(t, mods, { room: { api: async (method, path, body) => { if (method !== 'PATCH') return {}; sent.push(body); return { user: { ...me, ...newer, ...body } }; } } });
    const show = (user) => page.open(mods.Onboarding, { flow: 'full', step: 'profile', user, prefs: {}, resumed: false, onPrefs: noop, onUser: noop, onProgress: noop, onFinish: noop, onQuit: noop, onToast: noop });
    await show(me);
    if (sentWant.length) await page.type(page.all('input').find((x) => page.propsOf(x).value === me.name), sentWant[0].name);
    await show({ ...me, ...newer });
    const vals = page.all('input').map((x) => page.propsOf(x).value);
    assert.ok(vals.includes(newer.title) && vals.includes(sentWant[0]?.name || newer.name), vals.join(' / '));
    await page.press('계속⌘↵');
    assert.deepEqual(sent, sentWant);
  });
}

/** 처음 설정(Mac)을 프로필 단계에서 열어요. save(body) 는 저장을 받는 서버예요 */
async function setup(t, save) {
  const s = { user: me, quit: [], said: [] };
  const page = await mac(t, mods, { room: { api: async (method, path, body) => (method === 'PATCH' && path === '/api/me' ? { user: await save(body, s) } : { bot: { alias: body?.alias || '' } }) } });
  const show = () => page.open(mods.Onboarding, { flow: 'full', step: 'profile', user: s.user, prefs: {}, resumed: false, onPrefs: noop, onUser: (u) => { s.user = u; }, onProgress: noop, onFinish: noop, onQuit: (k) => s.quit.push(k), onToast: (text, _, kind) => s.said.push([text, kind]) });
  await show();
  return Object.assign(s, { page, show, step: () => page.all('.ob')[0].getAttribute('data-step'), done: async () => { await show(); for (let i = 0; i < 8 && s.step() !== 'done'; i += 1) await page.press('나중에 하기'); return page.all('.ob-sumln')[0].textContent; } });
}

test('Mac 처음 설정: 이름을 지우고 바뀐 것 없이 넘어가면 저장된 이름이 되채워지고, 완료 단계에도 그 이름이 나와요', async (t) => {
  const sent = [];
  const s = await setup(t, async (body) => { sent.push(body); return { ...me, ...body }; });
  await s.page.type('#obName', '');
  await s.page.press('계속⌘↵');
  assert.deepEqual([sent.length, s.step()], [0, 'look']);
  await s.page.press('이전');
  assert.equal(s.page.propsOf(s.page.all('#obName')[0]).value, '나주인');
  assert.match(await s.done(), /나주인 · 백엔드/);
});

test('Mac 처음 설정: 고치다 [나중에]로 넘어가면 완료 단계에는 저장된 이름이 나와요(저장하지 않은 글을 저장된 것처럼 보이지 않게)', async (t) => {
  for (const typed of ['', '적다 만 이름']) await t.test(typed || '비움', async (t) => {
    const s = await setup(t, async () => { throw new Error('저장하지 않아야 해요'); });
    await s.page.type('#obName', typed);
    await s.page.type('#obTitle', '적다 만 직무');
    assert.match(await s.done(), /나주인 · 백엔드/);
  });
});

test('Mac 처음 설정: 봇 별칭도 [계속]으로 저장한 것만 완료 단계에 나와요', async (t) => {
  for (const [go, want] of [['나중에 하기', /나주인님의 봇/], ['계속⌘↵', /새싹봇/]]) await t.test(go, async (t) => {
    const s = await setup(t, async () => { throw new Error('저장하지 않아야 해요'); });
    for (let i = 0; i < 8 && s.step() !== 'bot'; i += 1) await s.page.press('나중에 하기');
    await s.page.type('#obAlias', '새싹봇');
    await s.page.press(go);
    await s.done();
    const line = s.page.all('.ob-sumln').find((x) => /봇/.test(x.textContent)).textContent;
    assert.match(line, want);
    assert.equal(/새싹봇/.test(line), go !== '나중에 하기');
  });
});

test('Mac 처음 설정: 저장하는 사이 이어 쓴 글까지 저장하고 넘어가요', async (t) => {
  const sent = [];
  const answers = [];
  const s = await setup(t, (body, now) => { sent.push(body); return new Promise((r) => { answers.push(() => r({ ...now.user, ...body })); }); });
  await s.page.type('#obName', '나 주');
  await s.page.run(() => { s.page.propsOf(s.page.button('계속⌘↵')).onClick(); }); // 저장이 끝나기를 기다리지 않아요
  await s.page.type('#obName', '나 주인');
  await s.page.run(() => answers[0]());
  assert.equal(s.step(), 'profile', '이어 쓴 글을 저장하는 중');
  await s.page.run(() => answers[1]());
  assert.deepEqual(sent, [{ name: '나 주' }, { name: '나 주인' }]);
  assert.equal(s.step(), 'look');
  assert.match(await s.done(), /나 주인 · 백엔드/);
});

test('Mac 처음 설정: 저장하는 사이 더 쓰고 [나중에]·닫기로 떠나면 [계속]을 누른 순간의 것까지만 저장하고, 떠난 화면을 끌고 오지 않아요', async (t) => {
  for (const way of ['나중에 하기', '닫기']) await t.test(way, async (t) => {
    const sent = [];
    const answers = [];
    const s = await setup(t, (body, now) => { sent.push(body); return new Promise((r) => { answers.push(() => r({ ...now.user, ...body })); }); });
    await s.page.type('#obName', '나 주');
    await s.page.run(() => { s.page.propsOf(s.page.button('계속⌘↵')).onClick(); });
    await s.page.type('#obName', '나 주인 적다 만');
    if (way === '닫기') await s.page.on('.ob-x', 'onClick'); else { await s.page.press(way); await s.page.press(way); }
    const left = s.step();
    await s.page.run(() => answers[0]());
    assert.deepEqual([sent, s.step(), s.user.name], [[{ name: '나 주' }], left, '나 주']);
    assert.deepEqual(s.quit, way === '닫기' ? ['profile'] : []);
    if (way !== '닫기') assert.match(await s.done(), /나 주 · 백엔드/);
  });
});

test('Mac 처음 설정: 저장하는 사이 ⌘↵ 를 더 눌러도 한 번만 보내고 한 단계만 넘어가요', async (t) => {
  const sent = [];
  const answers = [];
  const s = await setup(t, (body, now) => { sent.push(body); return new Promise((r) => { answers.push(() => r({ ...now.user, ...body })); }); });
  const enter = () => s.page.on('.ob', 'onKeyDown', { key: 'Enter', metaKey: true, currentTarget: { contains: () => true } });
  await s.page.type('#obName', '나 주');
  await enter();
  await enter();
  assert.equal(s.page.propsOf(s.page.button('계속⌘↵')).disabled, true);
  await s.page.run(() => answers.forEach((give) => give()));
  assert.deepEqual([sent, s.step()], [[{ name: '나 주' }], 'look']);
});

test('Mac 처음 설정: 떠난 뒤에 저장이 실패하면 다른 단계의 오류 줄이 아니라 알림으로 알려요', async (t) => {
  let fail;
  const s = await setup(t, () => new Promise((_, no) => { fail = () => no(new Error('저장하지 못했어요.')); }));
  await s.page.type('#obName', '나 주');
  await s.page.run(() => { s.page.propsOf(s.page.button('계속⌘↵')).onClick(); });
  await s.page.press('나중에 하기');
  await s.page.run(() => fail());
  assert.deepEqual([s.step(), s.said, s.page.all('.ob-err').length], ['look', [['저장하지 못했어요.', 'error']], 0]);
});

/** 사용자 관리를 열고, 사람 목록(people)을 바꿔 가며 다른 관리자의 변경 알림을 보내요 */
async function peoplePage(t, api = async () => ({})) {
  const admin = { ...me, isAdmin: true, status: 'active' };
  const heard = [];
  const s = { said: [], people: [admin, { id: 3, name: '박지민', email: 'u3@example.com', status: 'active' }, { id: 4, name: '최유나', email: 'u4@example.com', status: 'active' }] };
  const page = await mac(t, mods, { room: { onEvent: (fn) => { heard.push(fn); return () => {}; }, api: async (method, path, body) => (method === 'GET' ? { settings: { allowedDomain: 'example.com', approval: true, requireApproval: true }, items: [], users: path === '/api/admin/users' ? s.people : [] } : api(method, path, body)) } });
  await page.open(mods.Settings, { user: admin, serverUrl: 'https://room.example.com', prefs: {}, rooms: [], org: null, initialTab: 'users', onClose: noop, onUser: noop, onPrefs: async (p) => p, onToast: (text, _, kind) => s.said.push([text, kind]), onLogout: noop, onOrgRefresh: noop });
  return Object.assign(s, { page, changed: (id, more) => { s.people = s.people.map((u) => (u.id === id ? { ...u, ...more } : u)); return page.run(() => heard.forEach((fn) => fn({ type: 'users.changed' }))); } });
}

test('사용자 관리: ⋯ 메뉴를 연 사이 다른 관리자가 그 사람을 중지하면 메뉴를 닫고, 다른 사람이 바뀌면 그대로 둬요', async (t) => {
  const s = await peoplePage(t);
  const more = s.page.all('button').find((b) => /박지민/.test(b.getAttribute('aria-label') || '') && b.getAttribute('aria-haspopup'));
  assert.ok(more, '⋯ 단추');
  await s.page.on(more, 'onClick');
  assert.equal(s.page.all('[role="menu"]').length, 1);
  await s.changed(4, { status: 'disabled' });
  assert.equal(s.page.all('[role="menu"]').length, 1);
  await s.changed(3, { status: 'disabled' });
  assert.equal(s.page.all('[role="menu"]').length, 0);
});

test('사용자 관리: 긴 목록 가운데나 맨 아래에서 한 일이 실패하면 알림으로 알려요(맨 위의 오류 줄은 그 자리에서 보이지 않아요)', async (t) => {
  const s = await peoplePage(t, async () => { throw new Error('저장하지 못했어요.'); });
  const more = s.page.all('button').find((b) => /박지민/.test(b.getAttribute('aria-label') || '') && b.getAttribute('aria-haspopup'));
  await s.page.on(more, 'onClick');
  await s.page.press('사용 중지');
  await s.page.press('중지⌘↵');
  assert.deepEqual(s.said, [['저장하지 못했어요.', 'error']]);
  const toggle = s.page.all('[role="switch"], input[type="checkbox"]').at(-1);
  await s.page.on(toggle, s.page.propsOf(toggle).onChange ? 'onChange' : 'onClick', { target: { checked: false } });
  const ask = s.page.all('.modal button').at(-1);
  if (ask) await s.page.on(ask, 'onClick');
  assert.deepEqual(s.said[1], ['저장하지 못했어요.', 'error']);
  assert.equal(s.page.all('.error-text').length, 0);
});

test('사용자 관리: 가입 신청을 처리하다 실패한 까닭은 다른 관리자의 변경 알림이 와도 남아요', async (t) => {
  const s = await peoplePage(t, async () => { throw new Error('저장하지 못했어요.'); });
  await s.changed(4, { status: 'pending' });
  await s.page.press('승인');
  assert.match(s.page.text(), /저장하지 못했어요\./);
  await s.changed(3, { hidden: true });
  assert.match(s.page.text(), /저장하지 못했어요\./);
});

test('사용자 관리: [모두 승인]이 일부만 되면 몇 명인지 알리고, 하나도 안 되면 "0명을 승인했고"라고 하지 않고 까닭만 보여요', async (t) => {
  for (const [name, down, said] of [['일부', [3], [['1명을 승인했고 1명은 승인하지 못했어요.', 'warning']]], ['모두', [3, 4], []]]) await t.test(name, async (t) => {
    const s = await peoplePage(t, async (_, path) => { if (down.some((id) => path.endsWith(`/${id}`))) throw new Error('저장하지 못했어요.'); return {}; });
    await s.changed(3, { status: 'pending' });
    await s.changed(4, { status: 'pending' });
    await s.page.press('모두 승인');
    await s.page.press('모두 승인⌘↵');
    assert.deepEqual(s.said, said);
    assert.equal(s.page.all('.error-text').map((x) => x.textContent).join(), '저장하지 못했어요.');
  });
});

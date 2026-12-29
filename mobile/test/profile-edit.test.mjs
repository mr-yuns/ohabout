// 폰 설정 › 계정: 바꾼 칸만 보내고, 다른 기기에서 바꾼 값은 손대지 않은 칸에만 들어와요(Mac 과 같은 규칙 app/src/lib/profileEdit.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, phone, quietRoom } from './support/screen.mjs';

const { AccountPage } = await load('ui/Me.jsx');
const { default: Setup } = await load('ui/Setup.jsx');
const me = { id: 1, name: '나주인', title: '백엔드', statusText: '집중', tone: 2, photoV: 0, email: 'me@example.com', features: {} };

test('폰에서 직무를 적는 사이 Mac 에서 이름을 바꾸면 이름 칸만 새 값이 되고, 저장은 직무만 보내요', async (t) => {
  const page = await phone(t);
  const sent = [];
  let user = me;
  const room = quietRoom({ health: async () => ({}), api: async (method, path, body) => { if (method !== 'PATCH') return {}; sent.push(body); return { user: { ...user, ...body } }; } });
  const show = () => page.open(AccountPage, { room, user, onUser: (u) => { user = u; }, toast() {}, onBack() {}, onDelete() {} });
  const vals = () => page.all('input').filter((x) => ['name', 'organization-title'].includes(page.propsOf(x).autoComplete)).map((x) => page.propsOf(x).value);
  await show();
  assert.deepEqual(vals(), ['나주인', '백엔드']);
  await page.type(page.all('input').find((x) => page.propsOf(x).autoComplete === 'organization-title'), '팀장');
  user = { ...me, name: '새 이름', title: '기획' };
  await show();
  assert.deepEqual(vals(), ['새 이름', '팀장']);
  await page.press('저장');
  assert.deepEqual(sent, [{ title: '팀장' }]);
});

for (const [what, newer, sentWant] of [['이름·직무', { name: 'Mac에서 바꾼 이름', title: '기획' }, []], ['직무만, 이름은 여기서 적는 중', { title: '기획' }, [{ name: '새로 적은 이름' }]]]) {
  test(`폰 처음 설정: 열어 둔 사이 Mac 에서 ${what} 바꾸면 따라가고, 여기서 바꾼 칸만 보내요`, async (t) => {
    const page = await phone(t);
    const sent = [];
    const room = quietRoom({ api: async (method, path, body) => { if (method !== 'PATCH') return {}; sent.push(body); return { user: { ...me, ...newer, ...body } }; } });
    const noop = () => {};
    const show = (user) => page.open(Setup, { room, rooms: [], spaces: [], user, flow: 'full', step: 'profile', push: { permission: 'prompt' }, shared: { theme: { mode: 'system', accent: 'blue' } }, setShared: noop, onUser: noop, onProgress: noop, onFinish: noop, toast: noop });
    await show(me);
    if (sentWant.length) await page.type(page.all('input').find((x) => page.propsOf(x).value === me.name), sentWant[0].name);
    await show({ ...me, ...newer });
    const vals = page.all('input').map((x) => page.propsOf(x).value);
    assert.ok(vals.includes(newer.title) && vals.includes(sentWant[0]?.name || newer.name), vals.join(' / '));
    await page.press('다음');
    assert.deepEqual(sent, sentWant);
  });
}

test('폰 처음 설정: 저장하는 사이 이어 쓴 글까지 저장하고 넘어가요. 그사이 비운 이름은 저장된 이름으로 되채워요', async (t) => {
  for (const [later, want] of [['나 주인', [{ name: '나 주' }, { name: '나 주인' }]], ['', [{ name: '나 주' }]]]) await t.test(later || '비움', async (t) => {
    const page = await phone(t);
    const noop = () => {};
    const sent = [];
    const answers = [];
    const moved = [];
    let user = me;
    const room = quietRoom({ api: (method, path, body) => (method !== 'PATCH' ? Promise.resolve({}) : new Promise((r) => { sent.push(body); answers.push(() => r({ user: { ...user, ...body } })); })) });
    const show = () => page.open(Setup, { room, rooms: [], spaces: [], user, flow: 'full', step: 'profile', push: { permission: 'prompt' }, shared: { theme: { mode: 'system', accent: 'blue' } }, setShared: noop, onUser: (u) => { user = u; }, onProgress: (p) => moved.push(p.step), onFinish: noop, toast: noop });
    await show();
    const box = () => page.all('input').find((x) => page.propsOf(x).autoComplete === 'name');
    await page.type(box(), '나 주');
    await page.run(() => { page.propsOf(page.button('다음')).onClick(); }); // 저장이 끝나기를 기다리지 않아요
    await page.type(box(), later);
    await page.run(() => answers[0]());
    if (want.length > 1) { assert.deepEqual(moved, []); await page.run(() => answers[1]()); }
    assert.deepEqual(sent, want);
    assert.deepEqual(moved, ['look']);
    await page.press('뒤로');
    assert.equal(page.propsOf(box()).value, later || '나 주');
  });
});

test('폰 처음 설정: 저장하는 사이 더 쓰고 [건너뛰기]로 떠나면 [다음]을 누른 순간의 것까지만 저장하고, 진행을 다시 적지 않아요', async (t) => {
  for (const ok of [true, false]) await t.test(ok ? '저장됨' : '실패', async (t) => {
    const page = await phone(t);
    const noop = () => {};
    const sent = []; const moved = []; const ended = []; const said = [];
    let answer;
    const room = quietRoom({ api: (method, path, body) => (method !== 'PATCH' ? Promise.resolve({}) : new Promise((r, no) => { sent.push(body); answer = () => (ok ? r({ user: { ...me, ...body } }) : no(new Error('저장하지 못했어요.'))); })) });
    await page.open(Setup, { room, rooms: [], spaces: [], user: me, flow: 'full', step: 'profile', push: { permission: 'prompt' }, shared: { theme: { mode: 'system', accent: 'blue' } }, setShared: noop, onUser: noop, onProgress: (p) => moved.push(p.step), onFinish: (skipped) => ended.push(skipped), toast: (text, kind) => said.push(kind) });
    const box = page.all('input').find((x) => page.propsOf(x).autoComplete === 'name');
    await page.type(box, '나 주');
    await page.run(() => { page.propsOf(page.button('다음')).onClick(); });
    await page.type(box, '나 주인 적다 만');
    await page.press('건너뛰기');
    await page.run(() => answer());
    assert.deepEqual([sent, moved, ended, said], [[{ name: '나 주' }], [], [true], ok ? [] : ['bad']]);
  });
});

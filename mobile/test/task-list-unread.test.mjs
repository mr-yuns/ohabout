// 에이전트 탭의 작업 목록: Mac 이 목록을 읽지 못한 것을 "작업이 없어요"로 보이지 않고, 다시 시도하면 Mac 도 새로 읽어요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, memoryPrefs, phone, quietRoom } from './support/screen.mjs';
import { INFO, join, mac } from './support/twoMacs.mjs';

const { default: HomeAi } = await load('ui/HomeAi.jsx');
const { RemoteAi } = await load('bridge/remote.js');
const both = { ...INFO, ais: [INFO.ais[0], { ...INFO.ais[0], id: 'codex', name: 'Codex' }] };
const task = (key, ai, name) => ({ key, ai, name, at: 1 });
const NONE = /작업이 없어요|작업 없음|No .*tasks/;
let epoch = 500;

async function open(t, tasks, { locale = 'ko', only = '' } = {}) {
  const s = await phone(t, locale), a = Object.assign(mac('a', { device: 'MacBook' }), { tasks, info: both }), p = join(RemoteAi, [a]);
  epoch += 1;
  const room = quietRoom({ remote: p.remote, epoch, user: { id: 7 }, rooms: [], aiDrafts: null, prefs: memoryPrefs(only ? { [only[0]]: only[1] } : {}) });
  const settle = async () => { for (let i = 0; i < 6; i += 1) await s.settle(); };
  await s.open(HomeAi, { room, active: true, onOpen() {}, toast() {} }); await settle();
  return { s, a, p, settle, fails: () => s.all('.load-fail').length, line: () => s.all('.fail-row-text').map((x) => x.textContent), names: () => s.all('.task-group li').map((x) => x.textContent).join('|'), lists: () => a.asked.filter(([op]) => op === 'solo.list').map(([, x]) => x.again === true) };
}

test('하나도 읽지 못했으면 실패와 다시 시도로 보이고, 누르면 Mac 이 새로 읽게 해요', async (t) => {
  let bad = true;
  const v = await open(t, () => { if (bad) throw Object.assign(new Error('목록을 읽지 못했어요.'), { code: 'failed' }); return { rows: [task('codex:1', 'codex', '배포 점검')] }; });
  assert.equal(v.fails(), 1);
  assert.doesNotMatch(v.s.text(), NONE);
  bad = false;
  await v.s.press(/다시 시도/); await v.settle();
  assert.deepEqual([v.fails(), v.lists()], [0, [false, true]]);
  assert.match(v.names(), /배포 점검/);
});

test('한 플랫폼만 읽지 못했으면 다른 작업은 보이고 그 위에 한 줄, 다 읽으면 사라져요(한국어·영어)', async (t) => {
  for (const [locale, said] of [['ko', 'Codex 작업 목록을 읽지 못했어요.'], ['en', "Couldn't read the Codex task list."]]) await t.test(locale, async (t2) => {
    let failed = ['codex'];
    const v = await open(t2, () => ({ rows: [task('claude:1', 'claude', '배포 점검')], ...(failed ? { failed } : {}) }), { locale });
    assert.deepEqual([v.line(), v.fails()], [[said], 0]);
    assert.match(v.names(), /배포 점검/);
    failed = null;
    await v.s.on('.fail-row', 'onClick'); await v.settle();
    assert.deepEqual([v.line(), v.lists()], [[], [false, true]]);
  });
});

test('고른 플랫폼을 읽지 못했으면 실패, 아직 읽는 중이면 뼈대, 읽었는데 없을 때만 없다고 해요', async (t) => {
  for (const [name, unread, look] of [['실패', { failed: ['codex'] }, [1, false, false]], ['읽는 중', { waiting: ['codex'] }, [0, true, false]], ['없음', {}, [0, false, true]]]) await t.test(name, async (t2) => {
    const v = await open(t2, () => ({ rows: [task('claude:1', 'claude', '배포 점검')], ...unread }), { only: ['taskPlatform', 'codex'] });
    assert.deepEqual([v.fails(), v.s.all('.sk-row').length > 0, NONE.test(v.s.text())], look, v.s.text());
  });
});

test('모두 읽지 못한 화면에서 저절로 다시 받는 동안에는 실패 화면 그대로이고, 읽히면 바로 바뀌어요', async (t) => {
  let bad = true, gate = null, give;
  const v = await open(t, async () => { await gate; if (bad) throw Object.assign(new Error('목록을 읽지 못했어요.'), { code: 'failed' }); return { rows: [task('codex:1', 'codex', '배포 점검')] }; });
  const look = () => [v.fails(), v.s.all('.sk-row').length > 0];
  assert.deepEqual(look(), [1, false]);
  for (const [end, after] of [[true, [1, false]], [false, [0, false]]]) {
    bad = end; gate = new Promise((ok) => { give = ok; });
    v.p.event(v.a, 'solo'); await v.settle(); // Mac 의 알림
    assert.deepEqual(look(), [1, false], '받는 동안');
    give(); await v.settle();
    assert.deepEqual(look(), after);
  }
  assert.match(v.names(), /배포 점검/);
});

test('저절로 받는 중에 다시 시도하면 그 요청이 Mac 에 따로 가요', async (t) => {
  let gate = null, give;
  const v = await open(t, async () => { await gate; return { rows: [task('claude:1', 'claude', '배포 점검')], failed: ['codex'] }; });
  gate = new Promise((ok) => { give = ok; });
  v.p.event(v.a, 'solo'); await v.settle();
  await v.s.on('.fail-row', 'onClick'); await v.settle();
  assert.deepEqual(v.lists(), [false, false, true]);
  give(); await v.settle();
});

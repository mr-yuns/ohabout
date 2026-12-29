// 두 Mac 이 같은 설정을 고칠 때: App.jsx 의 설정 맞추기 코드를 그대로 떼어 돌려 봐요(폰은 mobile/test/settings-two-devices.test.mjs, 규칙은 core/settingsSync.mjs 로 같음).
import { test as plain } from 'node:test';
import assert from 'node:assert/strict';
import { onFakeTime } from './support/fakeTime.mjs';
import { settle, world } from './support/sharedMacs.mjs';

const test = (name, run) => plain(name, (t) => onFakeTime(() => run(t))); // 늦게 닿는 요청·답의 차례가 바쁜 컴퓨터에서도 적은 그대로예요

const theme = (accent) => ({ mode: 'light', accent });
const looks = ({ s, A, B }) => [A.prefs.theme.accent, B.prefs.theme.accent, s.db.theme.value.accent];
const G = (id, n = 1) => ({ id, name: id, roomIds: Array.from({ length: n }, (_, i) => 100000 + i) });
const many = (p, k) => Array.from({ length: k }, (_, i) => G(`${p}${i}`, 480));
const ids = (list) => (list || []).map((g) => g.id).join(',');

test('Mac 한 값: 못 올린 옛 선택은 다른 기기의 더 새 선택을 덮지 않고, 처음 값으로 돌아온 것도 따라요', async () => {
  const w = world(); const { s, A, B } = w;
  await A.start(); await B.start();
  await A.set('theme', theme('blue'));
  A.noPut = true;
  await A.set('theme', theme('green'));
  assert.deepEqual(A.dirty(), ['theme']);
  await B.set('theme', theme('pink'));
  assert.deepEqual([looks(w), A.dirty()], [['pink', 'pink', 'pink'], []]);
  A.noPut = false;
  await A.back();
  assert.deepEqual([looks(w), s.puts], [['pink', 'pink', 'pink'], ['A:theme', 'B:theme']]);
  await B.set('theme', theme('green')); // A 가 마지막에 쓴 값과 같은 값
  assert.deepEqual(looks(w), ['green', 'green', 'green']);
});

for (const order of ['AB', 'BA']) {
  test(`Mac 한 값: 두 기기가 모두 끊긴 동안 골랐으면 나중에 고른 것이 이겨요(${order} 차례로 이어짐, 앱을 다시 켬)`, async () => {
    const w = world(); const { A, B } = w;
    await A.start(); await B.start();
    await A.set('theme', theme('blue'));
    A.down = true; B.down = true;
    await A.set('theme', theme('green'));
    await B.set('theme', theme('pink'));
    await A.start(); await B.start();
    for (const name of order) await w[name].back();
    await settle();
    assert.deepEqual([looks(w), A.dirty(), B.dirty(), A.told], [['pink', 'pink', 'pink'], [], [], []]);
  });
}

test('Mac 거절된 그룹: 설정마다 한 번만 알리고, 앱을 켤 때 조용히 한 번 다시 올려요', async () => {
  const { s, A, B } = world();
  await A.start(); await B.start();
  await A.set('chatGroups', [G('base')]);
  A.down = true;
  await A.set('chatGroups', [G('base'), G('a'), G('b')]);
  s.refuse = (key, v) => key === 'chatGroups' && v.length > 2;
  await A.back();
  await B.set('chatGroups', [G('base'), G('c')]); await settle();
  assert.deepEqual([ids(A.prefs.chatGroups), A.told.length], ['base,c,a,b', 1]);
  let before = s.puts.length;
  await A.back();
  assert.equal(s.puts.length, before);
  await A.start(); await A.back();
  assert.deepEqual([s.puts.length, A.told.length], [before + 1, 1]);
  s.refuse = null;
  await A.start();
  assert.deepEqual([ids(s.db.chatGroups.value), ids(B.prefs.chatGroups), A.told.length, A.dirty()], ['base,c,a,b', 'base,c,a,b', 1, []]);
});

test('Mac 합치면 64KB 를 넘는 그룹: 기기 값을 두고 올리지 않고 한 번 알리며, 줄이면 다시 합쳐져요', async () => {
  const { s, A, B } = world();
  await A.start(); await B.start();
  await A.set('chatGroups', [G('base')]);
  A.down = true;
  const mine = [G('base'), ...many('a', 11)]; const theirs = [G('base'), ...many('b', 11)];
  await A.set('chatGroups', mine);
  await B.set('chatGroups', theirs);
  const before = s.puts.length;
  await A.back(); await A.start(); await A.back();
  assert.deepEqual([ids(A.prefs.chatGroups), ids(s.db.chatGroups.value), s.puts.length, A.told], [ids(mine), ids(theirs), before, ['errors.setting_too_big']]);
  await A.set('chatGroups', mine.slice(0, 3)); await settle();
  const all = ids([...theirs, ...mine.slice(1, 3)]);
  assert.deepEqual([ids(A.prefs.chatGroups), ids(B.prefs.chatGroups), ids(s.db.chatGroups.value), A.told.length, A.dirty()], [all, all, all, 1, []]);
});

test('Mac 연달아 고름: 늦게 닿고 답을 잃은 내 첫 선택이 나중 선택을 이기지 않아요', async () => {
  const w = world(); const { A, B } = w;
  await A.start(); await B.start();
  await A.set('theme', theme('blue'));
  A.slowPut = 60; A.loseReply = true;
  const first = A.set('theme', theme('green'));
  await settle(20);
  await Promise.all([first, A.set('theme', theme('pink')), settle(100)]); // 첫 요청이 가는 동안 다시 고름
  assert.deepEqual([looks(w), A.dirty()], [['pink', 'green', 'green'], ['theme']]);
  A.slowPut = 0;
  await A.start(); // 앱을 껐다 켜도 무엇을 보냈는지 기억해요
  assert.deepEqual([looks(w), A.dirty()], [['pink', 'pink', 'pink'], []]);
});

for (const order of ['AB', 'BA']) {
  test(`Mac 두 기기가 같은 순간에 다시 붙어도 나중에 고른 것이 이겨요(${order} 차례로 닿음)`, async () => {
    const w = world(); const { A, B } = w;
    await A.start(); await B.start();
    await A.set('theme', theme('blue'));
    A.down = true; B.down = true;
    await A.set('theme', theme('green'));
    await B.set('theme', theme('pink'));
    A.slowGet = 20; B.slowGet = 20;
    w[order[0]].slowPut = 5; w[order[1]].slowPut = 25;
    await Promise.all([A.back(), B.back()]); await settle(80);
    assert.deepEqual([looks(w), A.dirty(), B.dirty()], [['pink', 'pink', 'pink'], [], []]);
  });
}

test('Mac 설정을 읽는 사이에 고르면 늦게 온 옛 답을 버려요: 화면이 돌아가지 않고, 이어 고친 즐겨찾기가 빠지지 않아요', async () => {
  const w = world(); const { s, A, B } = w;
  await A.start(); await B.start();
  await A.set('theme', theme('blue'));
  await A.set('favoritePeople', [1]);
  A.slowGet = 80;
  const reading = A.app.load();
  await settle(5);
  await A.set('theme', theme('pink'));
  await A.set('favoritePeople', [...A.prefs.favoritePeople, 2]);
  await reading; await settle();
  assert.deepEqual([looks(w), A.prefs.favoritePeople], [['pink', 'pink', 'pink'], [1, 2]]);
  await A.set('favoritePeople', [...A.prefs.favoritePeople, 3]);
  assert.deepEqual([s.db.favoritePeople.value, B.prefs.favoritePeople], [[1, 2, 3], [1, 2, 3]]);
});

const sorted = (list) => [...list].sort();
const favs = ({ s, A, B }) => [A.prefs.favoritePeople, B.prefs.favoritePeople, s.db.favoritePeople.value].map(sorted);
const all = (value) => [value, value, value];
async function pair(first = [1], o = {}) {
  const w = world(o);
  await w.A.start(); await w.B.start();
  await w.A.set('favoritePeople', first);
  return w;
}

test('Mac 서버를 옛 백업으로 되돌리면 다시 이어질 때 서버 값을 따르고, 못 올린 값은 다시 올라가요', async () => {
  const w = await pair(); const { s, A } = w;
  await A.set('theme', theme('blue'));
  const backup = structuredClone(s.db);
  await settle();
  await A.set('theme', theme('pink')); await A.set('favoritePeople', [1, 2]);
  s.db = structuredClone(backup);
  await A.back();
  assert.deepEqual([A.prefs.theme.accent, A.prefs.favoritePeople], ['blue', [1]]);
  await A.set('theme', theme('pink')); s.db = structuredClone(backup);
  A.down = true; await A.set('theme', theme('teal'));
  await A.back();
  assert.deepEqual([s.db.theme.value.accent, A.dirty()], ['teal', []]);
});

test('Mac 목록: 다시 이어져 읽는 사이에 하나 더해도, 끊긴 동안 다른 기기가 더한 것이 남아요', async () => {
  const w = await pair(); const { A, B } = w;
  A.down = true;
  await B.set('favoritePeople', [1, 2, 3]);
  A.down = false; A.slowGet = 40;
  const reading = A.app.load();
  await settle(5);
  await A.set('favoritePeople', [...A.prefs.favoritePeople, 9]);
  await reading; await settle(60);
  assert.deepEqual(favs(w), all([1, 2, 3, 9]));
});

test('Mac 목록: 저장의 답을 기다리는 사이 다른 기기가 더한 것을 보여 주고, 이어 고쳐도 남아요', async () => {
  const w = await pair(); const { A, B } = w;
  A.slowReply = 60;
  const mine = A.set('favoritePeople', [1, 2]);
  await settle(15);
  await B.set('favoritePeople', [...B.prefs.favoritePeople, 3]);
  await mine; await settle(80);
  assert.deepEqual(favs(w), all([1, 2, 3]));
  // 답을 기다리는 사이 내가 이어서 고쳐도
  const more = A.set('favoritePeople', [1, 2, 3, 4]);
  await settle(5);
  await B.set('favoritePeople', [...new Set([...B.prefs.favoritePeople, 5])]);
  await A.set('favoritePeople', [...A.prefs.favoritePeople.filter((n) => n !== 2), 6]);
  await more; await settle(200);
  assert.deepEqual(favs(w), all([1, 3, 4, 5, 6]));
});

test('Mac 목록: 끊긴 동안 한쪽이 뺀 것은 되살아나지 않고, 다른 쪽이 더한 것은 남아요', async () => {
  const w = await pair([1, 2, 3]); const { A, B } = w;
  A.down = true;
  await A.set('favoritePeople', [1, 3]); await A.set('favoritePeople', [1, 3, 8]); // A: 2 를 빼고 8 을 더함
  await B.set('favoritePeople', [1, 2, 9]); // B: 3 을 빼고 9 를 더함
  await A.start(); await A.back(); // 앱을 껐다 켜도 고치기 전 목록을 기억해요
  assert.deepEqual([favs(w), A.dirty()], [all([1, 8, 9]), []]);
});

test('Mac 목록: 답을 잃은 뒤 도로 뺀 별은 되살아나지 않아요', async () => {
  const w = await pair(); const { A } = w;
  A.loseReply = true;
  await A.set('favoritePeople', [1, 2]);
  A.down = true;
  await A.set('favoritePeople', [1]);
  await A.back();
  assert.deepEqual([favs(w), A.dirty()], [all([1]), []]);
});

test('Mac 목록: 합치느라 되풀이해 올리지 않아요(고침마다 한 번)', async () => {
  const w = await pair(); const { s, A, B } = w;
  s.puts.length = 0;
  A.slowPut = 10; B.slowPut = 10;
  await Promise.all([A.set('favoritePeople', [1, 2]), B.set('favoritePeople', [1, 3])]);
  await settle(150);
  assert.deepEqual([favs(w), sorted(s.puts)], [all([1, 2, 3]), ['A:favoritePeople', 'B:favoritePeople']]);
});

test('Mac 목록: 답만 잃으면 내 알림이 돌아와도 곧바로 또 올리지 않고, 다시 이어질 때 한 번으로 맞아요', async () => {
  const w = await pair(); const { s, A } = w;
  s.puts.length = 0;
  A.loseReply = true;
  await A.set('favoritePeople', [1, 2]); await settle(60);
  assert.deepEqual([s.puts.length, A.dirty()], [1, ['favoritePeople']], '다시 하기(5초 뒤)를 기다림');
  const at = s.db.favoritePeople.updatedAt;
  await A.back(); await A.back();
  assert.deepEqual([favs(w), s.puts.length, A.dirty(), s.db.favoritePeople.updatedAt], [all([1, 2]), 2, [], at], '이미 담긴 것이라 서버는 다시 쓰지 않음');
});

for (const [name, setup] of [['1.0.97 앱과 섞임', (w) => { w.B.old97 = true; }], ['예전 서버', (w) => { w.s.old = true; }]]) {
  test(`Mac 목록: ${name} — 차례로 고치면 그대로 맞고, 끊긴 동안 고친 것도 합쳐져요`, async () => {
    const w = await pair(); const { A, B } = w;
    setup(w);
    await B.set('favoritePeople', [1, 2]);
    await A.set('favoritePeople', [1, 2, 3]);
    await B.set('favoritePeople', [2, 3]);
    assert.deepEqual(favs(w), all([2, 3]));
    A.down = true;
    await A.set('favoritePeople', [2, 3, 4]);
    await B.set('favoritePeople', [2, 3, 5]);
    await A.back();
    assert.deepEqual([favs(w), A.dirty()], [all([2, 3, 4, 5]), []]);
  });
}

test('Mac 한 값: 고를 때 시계가 빨랐다가 고쳐지면 그 고른 때를 믿지 않아요', async () => {
  const w = world(); const { A, B } = w;
  await A.start(); await B.start();
  await A.set('theme', theme('blue'));
  A.down = true;
  const real = Date.now;
  Date.now = () => real() + 3600e3;
  try { await A.set('theme', theme('green')); } finally { Date.now = real; }
  await B.set('theme', theme('pink'));
  await A.back();
  assert.deepEqual(looks(w), ['pink', 'pink', 'pink']);
});

// ---- 느린 인터넷: 서버에 닿은 차례가 아니라 사람이 고른 차례로 정해요
for (const [name, ahead] of [['시계가 같음', 0], ['서버 시계가 1시간 빠름', 3600e3], ['서버 시계가 1시간 느림', -3600e3]]) {
  test(`Mac 한 값: 먼저 고른 것이 늦게 닿아도 다른 Mac 이 나중에 고른 것이 남아요(${name})`, async () => {
    const w = world(); const { s, A, B } = w; s.now = () => Date.now() + ahead;
    await A.start(); await B.start(); await A.set('theme', theme('blue')); await settle(1000);
    A.slowPut = 1000; void A.set('theme', theme('green')); await settle(300);
    await B.set('theme', theme('pink')); await settle(2000);
    assert.deepEqual([looks(w), A.dirty()], [all('pink'), []]);
    A.slowPut = 0; await A.set('theme', theme('teal'));
    assert.deepEqual(looks(w), all('teal'));
  });
}

test('Mac 한 값: 늦게 닿은 첫 선택에 이어 고른 것도, 그 사이 다른 Mac 이 나중에 고른 것이면 지고 먼저 고른 것이면 이겨요', async () => {
  for (const [mine, theirs, wins] of [[300, 500, 'pink'], [500, 300, 'teal']]) {
    const w = await pair(); const { A, B } = w; await A.set('theme', theme('blue')); await settle(1000);
    A.slowPut = 1000; void A.set('theme', theme('green')); await settle(10); A.slowPut = 0;
    void settle(mine).then(() => A.set('theme', theme('teal'))); void settle(theirs).then(() => B.set('theme', theme('pink')));
    await settle(3000);
    assert.deepEqual([looks(w), A.dirty()], [all(wins), []]);
  }
});

test('Mac 한 값: 서버 시계를 잰 뒤 이 Mac 의 시계가 바뀌면 재 둔 것을 믿지 않아요(지금 고른 것이 옛것이나 앞날의 것이 되지 않음)', async () => {
  for (const [ahead, first, reading] of [[-30e3, 'B'], [3600e3, 'A'], [-30e3, 'B', true]]) { // reading: 서버 값을 읽는 사이에 바뀜
    const w = await pair(); const { s, A, B } = w; const real = Date.now; s.now = () => real(); await A.set('theme', theme('blue'));
    B.down = true;
    if (first === 'B') { await B.set('theme', theme('pink')); await settle(5000); }
    if (reading) { A.slowGet = 100; void A.back(); await settle(50); }
    Date.now = () => real() + ahead;
    const [gets, puts] = [A.gets, s.puts.length];
    try { if (reading) await settle(200); await A.set('theme', theme('green')); } finally { Date.now = real; }
    assert.deepEqual([A.gets - gets, s.puts.slice(puts)], [0, ['A:theme']], '다시 읽지 않고 바로 한 번 올림');
    if (first === 'A') { await settle(5000); await B.set('theme', theme('pink')); }
    await settle(1000); await B.back();
    assert.deepEqual([looks(w), B.dirty()], [all(first === 'B' ? 'green' : 'pink'), []]);
  }
});

test('Mac 한 값: 처음 읽기가 느려 서버 시계를 크게 쟀어도 한 번 올리면 바로잡혀, 늦게 닿은 먼저 고른 것이 나중 것을 덮지 않아요', async () => {
  for (const from of ['주 창', '저장소가 가득 찬 별도 창']) { // 별도 창은 읽지 않아서, 올린 답으로만 재요
    const w = world({ popout: true, wire: false }); const { A, B } = w; A.late = 2000; void A.start(); await B.start(); await settle(3000); A.late = 0;
    if (from !== '주 창') A.full = true;
    const win = from === '주 창' ? A.main : A.pop;
    await A.set('theme', theme('blue'), win); await settle(1000);
    A.slowPut = 1500; void A.set('theme', theme('green'), win); await settle(500); await B.set('theme', theme('pink')); await settle(3000);
    assert.deepEqual([looks(w), A.dirty()], [all('pink'), []], from);
  }
});

test('Mac 한 값: 이어진 채 서버 시계가 앞으로 가면 다른 기기의 알림으로 알아채고 다시 재, 나중에 고른 것이 이겨요', async () => {
  for (const [jump, first] of [[1500, 'favoritePeople'], [600e3, 'favoritePeople'], [600e3, 'theme']]) { // 첫 알림: 고른 때가 없는 목록 · 고른 때가 있는 한 값
    const w = await pair(); const { s, A, B } = w; let off = 0; s.now = () => Date.now() + off;
    await A.back(); await B.back(); await A.set('theme', theme('blue')); await settle(1000);
    off = jump; await B.set('language', 'en'); await B.set(first, first === 'theme' ? theme('teal') : [1, 2]); await settle(500);
    A.deaf = true; await B.set('theme', theme('pink')); await settle(1000); // A 는 이것을 아직 보지 못함
    await A.set('theme', theme('green')); await settle(1000);
    assert.equal(s.db.theme.value.accent, 'green', `${jump} ${first}`);
  }
});

test('Mac 한 값: 서버 시계가 뒤로 간 뒤에 고른 것도, 나중에 고른 것이 이겨요', async () => {
  const w = await pair(); const { s, A, B } = w; await A.set('theme', theme('blue')); await settle(1000);
  const real = s.now; s.now = () => real() - 600e3; await A.back(); await B.back();
  A.down = true; await A.set('theme', theme('green')); await settle(2000); await B.set('theme', theme('pink')); await settle(2000); await A.back(); await settle(500);
  assert.deepEqual([looks(w), A.dirty()], [all('pink'), []], '먼저 고른 것이 늦게 올라옴');
  A.down = true; await B.set('theme', theme('red')); await settle(2000); await A.set('theme', theme('teal')); await settle(2000); await A.back(); await settle(500);
  assert.deepEqual([looks(w), A.dirty()], [all('teal'), []]);
});

test('Mac 한 값: 올린 것이 1분 넘게 지나 닿아도, 그 사이 다른 Mac 이 고른 것을 덮지 않아요', async () => {
  const w = await pair(); const { A, B } = w; await A.set('theme', theme('blue')); await settle(500);
  A.slowPut = 70e3; void A.set('theme', theme('green')); await settle(5000); await B.set('theme', theme('pink')); await settle(70e3);
  assert.deepEqual([looks(w), A.dirty()], [all('pink'), []]);
});

test('Mac 한 값: 늦게 온 알림이, 그 뒤에 고른 못 올린 내 선택을 지우지 않아요', async () => {
  const w = await pair(); const { s, A, B } = w; await A.set('theme', theme('blue'));
  A.deaf = true; await B.set('theme', theme('pink')); await settle(500);
  A.noPut = true; await A.set('theme', theme('green')); await settle(500); A.noPut = false; A.deaf = false;
  A.app.hear({ type: 'settings.changed', key: 'theme', value: s.db.theme.value, updatedAt: s.db.theme.updatedAt }); await settle(100); // 1초 늦게 옴
  assert.deepEqual([looks(w), A.dirty()], [all('green'), []]);
});

test('Mac 한 값: 고른 때를 서버 시계로 받지 않던 앞 서버와 1.0.97 앱이 섞여도 전과 같아요', async () => {
  for (const setup of [(w) => { w.s.agoOnly = true; }, (w) => { w.B.old97 = true; }]) {
    const w = await pair(); const { A, B } = w; setup(w);
    await A.set('theme', theme('blue')); await B.set('theme', theme('pink')); assert.deepEqual(looks(w), all('pink'));
    A.down = true; await A.set('theme', theme('green')); await settle(1000); await B.set('theme', theme('red')); await A.back();
    assert.deepEqual([looks(w), A.dirty()], [all('red'), []], '끊긴 동안 다른 기기가 나중에 고름');
    A.down = true; await B.set('theme', theme('pink')); await settle(1000); await A.set('theme', theme('teal')); await A.back();
    assert.deepEqual([looks(w), A.dirty()], [all('teal'), []], '끊긴 동안 내가 나중에 고름');
  }
});

// ---- 다른 기기가 더한 것을 내가 뺀 것으로 보지 않고, 다시 더한 것도 남아요
const group = (roomIds, name = 'g') => [{ id: 'g', name, roomIds }];
const rooms = ({ s, A, B }) => [A.prefs.chatGroups, B.prefs.chatGroups, s.db.chatGroups.value].map((x) => sorted(x[0].roomIds));

for (const [name, fail] of [['합친 뒤 올리다 또 실패', async ({ B }, again) => { B.noPut = true; await B.back(); await again(); B.noPut = false; await B.back(); }],
  ['읽고 올리는 사이', async ({ B }, again) => { B.slowPut = 60; const back = B.back(); await settle(10); await again(); await back; await settle(80); }]]) {
  test(`Mac 목록: ${name}에 다른 기기가 다시 더한 것이 남아요(즐겨찾기·그룹 안의 대화)`, async () => {
    const w = await pair([1, 2, 3, 4]); const { A, B } = w;
    B.down = true; await B.set('favoritePeople', [1, 2, 3]); // B 는 4 만 뺌
    await A.set('favoritePeople', [2, 3, 4]);
    await fail(w, () => A.set('favoritePeople', [2, 3, 4, 1])); await settle(30);
    assert.deepEqual([favs(w), B.dirty()], [all([1, 2, 3]), []]);
    B.slowPut = 0;
    await A.set('chatGroups', group([1, 2, 3, 4]));
    B.down = true; await B.set('chatGroups', group([1, 2, 3])); await A.set('chatGroups', group([2, 3, 4]));
    await fail(w, () => A.set('chatGroups', group([2, 3, 4, 1]))); await settle(30);
    assert.deepEqual([rooms(w), B.dirty()], [all([1, 2, 3]), []]);
  });
}

test('Mac 목록: 끊긴 채 더했다 도로 뺀 것(서버에 닿은 적 없음)은 다른 기기가 나중에 더하면 남아요', async () => {
  const w = await pair(); const { A, B } = w;
  A.down = true;
  await A.set('favoritePeople', [1, 2]); await A.set('favoritePeople', [1]);
  await B.set('favoritePeople', [1, 2]);
  await A.back();
  assert.deepEqual([favs(w), A.dirty()], [all([1, 2]), []]);
});

test('Mac 목록: 뺀 저장의 답을 잃은 뒤 다시 더하면 남아요(즐겨찾기·그룹 안의 대화와 이름)', async () => {
  const w = await pair([1, 2]); const { s, A } = w;
  A.loseReply = true;
  await A.set('favoritePeople', [1]);
  A.cut = true;
  await A.set('favoritePeople', [1, 2]);
  await A.back();
  assert.deepEqual([favs(w), A.dirty()], [all([1, 2]), []]);
  await A.set('chatGroups', group([5, 6], 'old'));
  A.loseReply = true;
  await A.set('chatGroups', group([5], 'new'));
  A.cut = true;
  await A.set('chatGroups', group([5, 6], 'old'));
  await A.back();
  assert.deepEqual([s.db.chatGroups.value, A.dirty()], [group([5, 6], 'old'), []]);
});

test('Mac 목록: 새 그룹의 답을 잃은 뒤 이름을 바꾸고 대화를 빼도 고친 대로 남고, 지우면 지워져요', async () => {
  for (const arrived of [true, false]) {
    const w = await pair(); const { s, A, B } = w;
    if (arrived) A.loseReply = true; else A.cut = true;
    await A.set('chatGroups', group([5, 6], 'old'));
    A.cut = true;
    await A.set('chatGroups', group([6], 'new'));
    await A.back();
    assert.deepEqual([s.db.chatGroups.value, B.prefs.chatGroups, A.dirty()], [group([6], 'new'), group([6], 'new'), []], `닿음 ${arrived}`);
    const w2 = await pair(); const { A: C, s: s2 } = w2;
    if (arrived) C.loseReply = true; else C.cut = true;
    await C.set('chatGroups', group([5]));
    C.cut = true; await C.set('chatGroups', []); await C.back();
    assert.deepEqual([s2.db.chatGroups?.value || [], C.dirty()], [[], []], `지움, 닿음 ${arrived}`);
  }
});

test('Mac 저장 가운데(답도 실패도 모른 채) 앱이 꺼져도 다시 켜면 고친 것이 남고, 답을 받으면 표시가 지워져요', async () => {
  const w = await pair(); const { s, A, B } = w;
  await A.set('theme', theme('blue'));
  assert.deepEqual(A.dirty(), []);
  A.slowPut = Infinity;
  void A.set('favoritePeople', [1, 2]); void A.set('theme', theme('green')); await settle(10);
  void A.set('favoritePeople', [1, 2, 3]); await settle(10); // 올리는 중에 이어 고친 것도
  assert.deepEqual(sorted(A.dirty()), ['favoritePeople', 'theme'], '답을 받기 전에 남김');
  A.slowPut = 0;
  await B.set('favoritePeople', [1, 9]);
  await A.start(); await settle();
  assert.deepEqual([favs(w), looks(w), A.dirty()], [all([1, 2, 3, 9]), ['green', 'green', 'green'], []]);
  // 처음 올리는 것이 거절되면 전처럼 저장된 값으로 되돌려요(표시를 미리 남겼다고 쌓인 것으로 보지 않음)
  s.refuse = () => true;
  await A.set('favoritePeople', [1]);
  assert.deepEqual([sorted(A.prefs.favoritePeople), A.told.length, A.dirty()], [[1, 2, 3, 9], 1, []]);
});

test('Mac 계정을 바꾼 직후 뺀 별: 앞 계정의 저장이 매달려 있어도 빠지고, 앞 저장이 실패해도 올라가요', async () => {
  for (const fail of [false, true]) {
    const w = await pair([1, 2]); const { s, A } = w;
    A.slowReply = fail ? 0 : 80; A.slowPut = fail ? 80 : 0;
    const old = A.set('favoritePeople', [1, 2, 3]); await settle(15);
    A.user(2);
    s.db.favoritePeople = { value: [1, 2], updatedAt: new Date(s.last += 1).toISOString() };
    A.prefs.favoritePeople = [1, 2]; A.slowReply = 0;
    if (fail) A.noPut = true;
    await A.set('favoritePeople', [1]); await settle(30);
    await old; await settle(30);
    A.noPut = false; A.slowPut = 0;
    if (fail) await A.back();
    await settle(60);
    assert.deepEqual(sorted(s.db.favoritePeople.value), [1], `앞 저장 실패 ${fail}`);
  }
});

test('Mac 거절된 저장 가운데 온 다른 기기의 변경도 다시 이어지기 전에 보여요', async () => {
  const w = await pair(); const { s, A, B } = w;
  A.down = true; await A.set('favoritePeople', [1, 5]); A.down = false;
  s.refuse = (key, v) => key === 'favoritePeople' && v.includes(5);
  A.slowPut = 60;
  const back = A.app.load(); await settle(15);
  await B.set('favoritePeople', [1, 3]);
  await back; await settle(200);
  assert.deepEqual([sorted(A.prefs.favoritePeople), A.told.length], [[1, 3, 5], 1]);
  const n = s.puts.length;
  await settle(200);
  assert.equal(s.puts.length, n, '거절된 것을 되풀이해 올리지 않음');
});

test('Mac 옛 화면에서 고쳐도(그 사이 다른 기기 것이 들어옴) 고친 것만 얹어요', async () => {
  const w = await pair([1, 2]); const { A, B } = w;
  A.render = 60; // 화면을 다시 그리기 전
  await B.set('favoritePeople', [1, 2, 3]);
  assert.deepEqual([A.prefs.favoritePeople, A.main.screen().favoritePeople], [[1, 2, 3], [1, 2]]);
  void A.set('favoritePeople', [1, 7]); // 2 를 빼고 7 을 더함
  void A.set('favoritePeople', [1, 2, 8]); // 이것도 옛 화면에서: 8 을 더함
  await settle(200);
  assert.deepEqual(favs(w), all([1, 3, 7, 8]));
});

test('Mac 한 값: 설정을 읽는 사이 오래 멈췄다 깨어나면 그 답을 버리고 다시 읽어, 나중에 고른 것이 남아요', async () => {
  const w = await pair(); const { A, B } = w;
  await A.set('theme', theme('blue'));
  const clock = Date; let slept = 0; // 잠든 동안에는 벽시계만 가고 걸어 둔 일은 멈춰 있어요
  globalThis.Date = class extends clock { constructor(...a) { super(...(a.length ? a : [clock.now() + slept])); } static now() { return clock.now() + slept; } };
  try {
    A.down = true; await B.set('theme', theme('pink')); // 다른 기기가 먼저 고르고
    slept = 30e3; await A.set('theme', theme('green')); // 30초 뒤 끊긴 채 고름
    A.down = false; A.slowGet = 40;
    const back = A.app.load(); await settle(15);
    A.slowGet = 0; slept = 3600e3; // 답을 기다리는 사이 한 시간 잠듦
    await back; await settle();
  } finally { globalThis.Date = clock; }
  assert.deepEqual([looks(w), A.dirty()], [['green', 'green', 'green'], []]);
});

// ---- 실제 앱의 차례: 메인은 저장의 답보다 먼저 prefs:changed 를 고친 창까지 모든 창에 보내요
test('Mac 별·그룹을 잇달아 고쳐도 내 고침의 메아리(prefs:changed)로 되돌아가지 않아요', async () => {
  const w = await pair(); const { s, A, B } = w;
  await A.set('favoritePeople', [1, 2]);
  assert.deepEqual(favs(w), all([1, 2]));
  await A.set('favoritePeople', [2]);
  assert.deepEqual(favs(w), all([2]));
  const [a, b, c] = ['첫째', '둘째', '셋째'].map((name, i) => ({ id: `n${i}`, name, roomIds: [] }));
  for (const list of [[a], [a, b], [a, b, c], [{ ...a, name: '바꿈' }, b, c], [b, c]]) {
    await A.set('chatGroups', list);
    assert.deepEqual([s.db.chatGroups.value, A.prefs.chatGroups, B.prefs.chatGroups, A.main.screen().chatGroups], [list, list, list, list]);
  }
  assert.deepEqual([A.dirty(), A.told], [[], []]);
});

test('Mac 인터넷이 끊겨 답을 잃은 뒤 도로 고친 것도 그대로 남아요(보낸 뒤 끊긴 것은 저장됐을 수 있음)', async (t) => {
  const net = (onLine) => Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine } });
  const old = Object.getOwnPropertyDescriptor(globalThis, 'navigator'); t.after(() => (old ? Object.defineProperty(globalThis, 'navigator', old) : delete globalThis.navigator));
  for (const [key, first, sent, want] of [['favoritePeople', [1, 2], [1], [1, 2]], ['favoritePeople', [1, 2], [1, 2, 3], [1, 2]], ['chatGroups', [], group([5]), group([5, 6], 'h')]]) {
    const w = await pair(); const { s, A } = w;
    net(true); await A.set(key, first);
    A.loseReply = () => { net(false); A.cut = true; };
    await A.set(key, sent);
    await A.set(key, want);
    net(true); await A.back();
    assert.deepEqual([s.db[key].value, A.prefs[key], A.dirty()], [want, want, []]);
  }
  // 보내기 전에 이미 끊겨 있었으면 저장되지 않은 것이 분명해요: 더했다 도로 뺀 것은 다른 기기가 나중에 더하면 남아요
  const w = await pair(); const { A, B } = w;
  A.cut = true; net(false); await A.set('favoritePeople', [1, 2]); await A.set('favoritePeople', [1]);
  net(true); await B.set('favoritePeople', [1, 2]); await A.back();
  assert.deepEqual(favs(w), all([1, 2]));
});

test('Mac 이어 고친 것을 적는 사이 앞 저장의 답이 와도 사본을 옛 값으로 덮지 않고, 바로 꺼져도 남아요', async () => {
  const w = world({ ipc: 10 }); const { A, B } = w;
  await A.start(); await B.start(); await A.set('favoritePeople', [1, 2]); await settle(60);
  A.slowReply = 40; void A.set('favoritePeople', [1, 2, 3]); await settle(50);
  void A.set('favoritePeople', [1, 2, 3, 4]); await settle(45);
  assert.deepEqual(sorted(A.prefs.favoritePeople), [1, 2, 3, 4]);
  A.slowReply = 0; await A.start(60); await settle(200);
  assert.deepEqual(favs(w), all([1, 2, 3, 4]));
});

async function windows(first = [1, 2]) {
  const w = world({ popout: true });
  await w.A.start(); await w.B.start(); await w.A.set('favoritePeople', first);
  return w;
}
const shown = (d) => d.wins.map((x) => sorted(x.screen().favoritePeople));

for (const [name, go] of [['저장이 가는 동안 주 창이 다시 읽음', async (A) => { A.slowPut = 30; void A.set('favoritePeople', [1, 2, 3], A.pop); await settle(8); await A.main.load(); }],
  ['저장이 닿고 답이 늦는 동안 주 창이 다시 읽음', async (A) => { A.slowReply = 40; void A.set('favoritePeople', [1, 2, 3], A.pop); await settle(12); await A.main.load(); }],
  ['못 올린 것을 주 창이 이어 올림', async (A) => { A.down = true; await A.set('favoritePeople', [1, 2, 3], A.pop); await A.back(); }]]) {
  test(`Mac 별도 창에서 고친 별: ${name}`, async () => {
    const w = await windows(); const { A } = w;
    await go(A); await settle(150);
    assert.deepEqual([favs(w), shown(A), A.dirty()], [all([1, 2, 3]), [[1, 2, 3], [1, 2, 3]], []]);
  });
}

for (const [name, one, two] of [['주 창→별도 창', 0, 1], ['별도 창→주 창', 1, 0]]) {
  test(`Mac 두 창이 잇달아 고치면(${name}) 별은 둘 다, 테마는 나중 것이 남아요. 바로 꺼져도 같아요`, async () => {
    for (const quit of [false, true]) {
      const w = await windows(); const { A } = w;
      await A.set('theme', theme('blue'));
      A.slowPut = A.slowReply = A.slowGet = A.late = 60;
      const star = (n, i) => void A.set('favoritePeople', [...A.wins[i].screen().favoritePeople, n], A.wins[i]);
      star(3, one); void A.set('theme', theme('green'), A.wins[one]); await settle(15);
      star(4, two); void A.set('theme', theme('pink'), A.wins[two]); await settle(quit ? 80 : 600);
      if (quit) { A.slowPut = A.slowReply = A.slowGet = A.late = 0; await A.start(60); await settle(100); }
      assert.deepEqual([favs(w), looks(w), A.dirty()], [all([1, 2, 3, 4]), ['pink', 'pink', 'pink'], []], `꺼짐 ${quit}`);
    }
  });
}

test('Mac 주 창을 닫으면 남은 별도 창이 이어받아 올리고 다른 기기 것도 받아요. 주 창을 다시 열면 돌려줘요', async () => {
  const w = await windows(); const { s, A, B } = w;
  A.slowPut = 30; void A.set('favoritePeople', [1, 2, 3]); await settle(10);
  A.main.close(); A.slowPut = 0; await settle(60); // 올리는 가운데 닫힘
  assert.deepEqual([A.pop.lead(), favs(w), A.dirty()], [true, all([1, 2, 3]), []]);
  await A.set('favoritePeople', [1, 3], A.pop); await B.set('favoritePeople', [1, 3, 9]);
  assert.deepEqual([favs(w), shown(A)], [all([1, 3, 9]), [[1, 3, 9]]]);
  await A.reopen(); await settle();
  const n = s.puts.length;
  await A.set('favoritePeople', [1, 9], A.pop); await A.set('favoritePeople', [1, 9, 4]);
  assert.deepEqual([A.main.lead(), A.pop.lead(), favs(w), s.puts.length - n], [true, false, all([1, 4, 9]), 2], '한 창만 올림');
});

test('Mac 예전 앱이 남긴 못 올림 표시(값 없이 바탕만)도 이어 올려요', async () => {
  const w = await pair(); const { s, A } = w;
  A.prefs.favoritePeople = [1, 5]; A.disk.set('sharedDirty:http://t:1:favoritePeople', JSON.stringify({ base: s.db.favoritePeople.updatedAt, at: 0, over: false, sent: [], was: [1] }));
  await A.start(); await settle();
  assert.deepEqual([favs(w), A.dirty()], [all([1, 5]), []]);
});

test('Mac 이 창의 저장소에 적지 못해도(가득 참) 고친 것은 올라가요', async () => {
  const w = await pair(); const { A } = w;
  A.full = true;
  await A.set('favoritePeople', [1, 2]); await A.set('favoritePeople', [2]);
  assert.deepEqual(favs(w), all([2]));
});

test('Mac 저장소가 가득 찬 채 올리지도 못하면(앱을 끄면 사라짐) 저장하지 못했다고 설정마다 한 번만 알리고, 이어지면 올라가요', async () => {
  const FAILED = 'nav.app.saveFailed';
  const w = await pair(); const { A } = w; await A.set('theme', theme('blue'));
  A.cut = true; await A.set('theme', theme('green')); await settle(60e3); assert.deepEqual(A.told, [], '저장소에 적었으면 알리지 않음');
  A.full = true; await A.set('theme', theme('pink')); await settle(60e3); assert.deepEqual(A.told, [FAILED], '앞서 못 올린 것이 있어 읽고 올리려던 때');
  await A.set('theme', theme('red')); await settle(400e3); assert.deepEqual(A.told, [FAILED], '되풀이하거나 더 고쳐도 다시 알리지 않음');
  await A.set('favoritePeople', [1, 2]); assert.deepEqual(A.told, [FAILED, FAILED]);
  await A.back(); await settle(500); assert.deepEqual([looks(w), favs(w), A.told.length], [all('red'), all([1, 2]), 2]);
  await A.set('theme', theme('teal')); await settle(500); assert.deepEqual([looks(w), A.told.length], [all('teal'), 2], '바로 올라가면 알리지 않음');
  A.cut = true; await A.set('theme', theme('blue')); assert.equal(A.told.length, 3, '맞은 뒤에 또 못 올리면 다시 알림');
});

test('Mac 저장하지 못했다는 알림은 고친 그 창에 떠요. 그 창이 닫혔거나 멈췄으면 주 창에', async () => {
  const FAILED = 'nav.app.saveFailed';
  for (const [name, gone, want] of [['열려 있음', () => {}, [[], [FAILED]]], ['닫힘', (d) => d.pop.close(), [[FAILED], []]], ['멈춤', (d) => d.pop.stop(), [[FAILED], []]]]) {
    const w = await pair([1], { popout: true }); const { A } = w; await A.set('theme', theme('blue')); A.full = true; A.noPut = true; A.slowPut = 100;
    await A.set('theme', theme('green'), A.pop); gone(A); await settle(3000); // 맡은 창이 건네받아 올리는 사이
    if (name === '멈춤') { A.pop.wake(); await settle(100); } // 늦게 깨어나도 또 알리지 않음
    assert.deepEqual([A.main.saw, A.pop.saw], want, name);
  }
  const { A } = await pair([1], { popout: true }); await A.set('theme', theme('blue')); A.full = A.cut = true; // 주 창에서 고친 것은 주 창에만
  await A.set('theme', theme('green')); await settle(3000); assert.deepEqual([A.main.saw, A.pop.saw], [[FAILED], []]);
  await A.set('favoritePeople', [1, 2], A.pop); await settle(3000); assert.deepEqual([A.main.saw, A.pop.saw], [[FAILED], [FAILED]]);
});

test('Mac 알림을 건넨 바로 뒤 맡은 창이 멈췄다 깨어나, 때가 지난 것이 와 있던 답보다 먼저 불려도 한 번만 알려요', async () => {
  const { A } = await pair([1], { popout: true }); await A.set('theme', theme('blue')); A.full = A.noPut = true; A.slowPut = 100;
  const later = globalThis.setTimeout; let late = null; // 멈춘 동안 때가 된, 답을 기다리는 시간(500ms·1초)
  globalThis.setTimeout = (f, ms, ...rest) => later(() => (late && (ms === 500 || ms === 1000) ? late.push(f) : f(...rest)), ms);
  try {
    A.pop.saw.push = (x) => { A.main.stop(); late = []; return Array.prototype.push.call(A.pop.saw, x); }; // 별도 창이 알리는 그때 주 창이 멈춤: 답은 깨어난 뒤에 봄
    await A.set('theme', theme('green'), A.pop); await settle(3000); assert.equal(late?.length, 1);
    const due = late; late = null; due.forEach((f) => f()); A.main.wake(); await settle(3000);
    assert.deepEqual([A.main.saw.length, A.pop.saw.length], [0, 1]);
  } finally { globalThis.setTimeout = later; }
});

test('Mac 별도 창에서 고친 것을 서버가 받지 않아도 그 창에 알려요', async () => {
  const w = await pair([1], { popout: true }); const { s, A } = w; s.refuse = (key) => key === 'favoritePeople';
  await A.set('favoritePeople', [1, 2], A.pop); await settle(3000);
  assert.deepEqual([A.main.saw, A.pop.saw, A.main.screen().favoritePeople, A.pop.screen().favoritePeople], [[], ['bad_setting'], [1], [1]]);
});

test('Mac 앱이 스스로 올리려다 못 올린 것은 알리지도 세지도 않아, 그 뒤 사람이 고치면 알려요', async () => {
  const w = world(); const { s, A } = w; A.prefs.favoritePeople = [1]; A.full = A.noPut = true; // 서버에 아직 없는 이 Mac 의 값
  await A.start(); await settle(60e3); assert.deepEqual([s.db.favoritePeople, A.told], [undefined, []]);
  await A.set('favoritePeople', [1, 2]); await settle(60e3); assert.deepEqual(A.told, ['nav.app.saveFailed']);
  A.noPut = false; await A.back(); assert.deepEqual([s.db.favoritePeople.value, A.told.length], [[1, 2], 1]);
});

test('Mac 사본을 저장하지 못하면(메인이 거절) 서버에도 올리지 않고 화면을 되돌려요', async () => {
  const w = await pair(); const { s, A } = w; const n = s.puts.length;
  A.broken = true; await A.set('favoritePeople', [1, 2]); A.broken = false; await settle(40);
  assert.deepEqual([A.main.screen().favoritePeople, s.puts.length - n, A.told, A.dirty()], [[1], 0, ['broken'], []]);
});

test('Mac 올리지 못하면 사람에게 알리지 않고 5초 뒤 스스로 다시 올려요', async () => {
  const w = await pair(); const { s, A } = w;
  A.noPut = true; await A.set('favoritePeople', [1, 2]); A.noPut = false;
  const before = structuredClone(s.db.favoritePeople.value);
  await settle(5200);
  assert.deepEqual([before, favs(w), A.told, A.dirty()], [[1], all([1, 2]), [], []]);
});

test('Mac 고침을 적다 꺼진 뒤 끊긴 채 켜도 고친 것이 화면과 사본에 보여요', async () => {
  const w = world({ ipc: 10 }); const { A } = w;
  await A.start(); await A.set('favoritePeople', [1, 2]); await settle(60);
  A.down = true; void A.set('favoritePeople', [1, 2, 3]); await settle(3); // 사본에 닿기 전
  for (const late of ['쪽지만 남음', '표시로 옮긴 뒤']) {
    A.prefs.favoritePeople = [1, 2]; await A.start(20); await settle(60);
    assert.deepEqual([sorted(A.main.screen().favoritePeople), sorted(A.prefs.favoritePeople)], [[1, 2, 3], [1, 2, 3]], late);
  }
});

test('Mac 앞 계정의 늦은 답은 지금 계정의 화면·사본에 섞이지 않아요', async () => {
  const w = await pair(); const { s, A } = w;
  A.slowReply = 60; void A.set('favoritePeople', [1, 2, 3]); await settle(15);
  A.main.restart(); A.user(2); A.prefs = { favoritePeople: [50] }; const n = s.puts.length; await settle(120);
  assert.deepEqual([A.prefs.favoritePeople, s.puts.length - n], [[50], 0]);
});

test('Mac 앞 계정에 온 알림은 바로 계정이 바뀌면 새 계정에 적히지 않아요', async () => {
  const w = await pair(); const { A } = w;
  A.main.hear({ type: 'settings.changed', key: 'favoritePeople', value: [1, 7], updatedAt: '2099-01-01T00:00:00.000Z' });
  A.main.restart(); A.user(2); A.prefs = { favoritePeople: [50] }; await settle(40);
  assert.deepEqual(A.prefs.favoritePeople, [50]);
});

test('Mac 올리는 사이 다시 이어져 읽은 다른 기기의 변경은(알림을 놓쳐도) 다 올린 뒤 보여요', async () => {
  const w = await pair(); const { A, B } = w;
  A.slowReply = 60; void A.set('favoritePeople', [1, 2]); await settle(15);
  A.deaf = true; await B.set('favoritePeople', [1, 2, 3]); await A.main.load(); A.deaf = false; await settle(120);
  assert.deepEqual([favs(w), A.dirty()], [all([1, 2, 3]), []]);
});

test('Mac 거절된 저장이 가는 사이 더 고쳤으면 그 값을 바로 올려 봐요', async () => {
  const w = await pair(); const { s, A } = w;
  s.refuse = (key, v) => key === 'favoritePeople' && v.includes(5);
  A.slowPut = 30; void A.set('favoritePeople', [1, 5]); await settle(10); void A.set('favoritePeople', [1, 6]); await settle(200);
  assert.deepEqual([favs(w), A.told, A.dirty()], [all([1, 6]), [], []]);
});

test('Mac 다른 기기가 봇 기본 플랫폼을 바꾸면(사용 안 함도) 이 Mac 의 기본 플랫폼이 따라가요', async () => {
  const w = await pair(); const { A, B } = w;
  for (const platform of ['codex', 'none']) {
    await B.set('bot', { others: 'members', platform });
    assert.deepEqual([A.prefs.bot.platform, A.prefs.defaultAi, A.main.screen().defaultAi], [platform, platform, platform]);
  }
});

test('Mac 주 창이 다시 열려 맡으면, 넘겨준 창은 늦은 답을 받아도 더 올리지 않아요(다른 기기가 뺀 별이 되살아나지 않음)', async () => {
  const w = world({ popout: true }); const { s, A, B } = w;
  await A.start(); await B.start(); await A.set('favoritePeople', [1]);
  A.main.close(); await settle();
  A.slowReply = 120; void A.set('favoritePeople', [1, 2], A.pop); await settle(15); A.slowReply = 0;
  await A.reopen(); await B.set('favoritePeople', [1, 2, 3]); // 새 주 창이 맞춘 뒤 다른 기기가 더함
  A.slowPut = 60; void A.main.savePrefs({ favoritePeople: [1, 2, 3, 4] }); await settle(15); A.slowPut = 0;
  await B.set('favoritePeople', [1, 2]); const n = s.puts.length; // 바로 뺌. 그 뒤 넘겨준 창의 답이 옴
  await settle(200);
  assert.deepEqual([all([1, 2, 4]), s.puts.length - n, A.dirty()], [favs(w), 1, []]);
});

test('Mac 맡은 창이 바뀐 뒤 온 읽은 답은 버려요', async () => {
  const w = world({ popout: true }); const { s, A } = w;
  await A.start(); await A.set('favoritePeople', [1]); A.main.close(); await settle();
  for (const [name, set] of [['서버', 'slowGet'], ['사본', 'slowPrefs']]) {
    A[set] = 60; void A.pop.load(); await settle(15); A[set] = 0;
    await A.reopen(); await settle(); await A.set('favoritePeople', [1, 2]); const n = s.puts.length; await settle(100);
    assert.deepEqual([A.prefs.favoritePeople, A.main.screen().favoritePeople, s.puts.length - n, A.dirty()], [[1, 2], [1, 2], 0, []], name);
    A.main.close(); await settle(); await A.set('favoritePeople', [1], A.pop); await settle();
  }
});

// 가득 차 적지 못한 별도 창의 고침: 보통은 맡은 창에 바로 건네고, 맡은 창이 답하지 않으면(멈춤) 그 창이 서버에 바로 올려요
const WAYS = [['맡은 창에 건넴', true], ['맡은 창이 답하지 않음', false]];
for (const [how, wire] of WAYS) {
  test(`Mac 저장소가 가득 차도 별도 창에서 고친 것이 바로 올라가고, 다른 기기 것과 합쳐져요(${how})`, async () => {
    const w = await pair([1], { popout: true, wire }); const { A, B } = w;
    A.full = true; A.deaf = true; await B.set('favoritePeople', [1, 9]); A.deaf = false;
    void A.set('favoritePeople', [1, 2], A.pop); await settle(3); void A.set('favoritePeople', [1, 2, 3], A.pop); void A.set('theme', theme('green'), A.pop); await settle(80);
    assert.deepEqual([favs(w), A.pop.screen().favoritePeople.length, looks(w), A.told], [all([1, 2, 3, 9]), 4, ['green', 'green', 'green'], []]);
    await A.start(); await settle(); // 바로 다시 켜도
    assert.deepEqual([favs(w), A.told], [all([1, 2, 3, 9]), []]);
    A.slowReply = 40; A.deaf = true; await B.set('favoritePeople', [1, 2, 3, 8, 9]); void A.set('favoritePeople', [1, 2, 3, 4, 9], A.pop); await settle(100); A.slowReply = 0; A.deaf = false;
    assert.deepEqual(favs(w), all([1, 2, 3, 4, 8, 9]), '답이 늦어도 사본에는 합친 값');
    A.slowPut = 40; void A.set('favoritePeople', [2, 3, 4, 8, 9], A.pop); await settle(5); A.slowPut = 0; void A.set('favoritePeople', [1, 2, 3, 4, 8, 9], A.pop); await settle(120);
    assert.deepEqual(favs(w), all([1, 2, 3, 4, 8, 9]), '껐다 바로 켠 별: 고친 차례대로');
  });
}

test('Mac 저장소가 가득 찬 별도 창에서 맡은 창이 답하지 않고 서버에도 못 올리면 저장 실패로 알리고 화면을 되돌려요', async () => {
  const w = await pair([1], { popout: true, wire: false }); const { s, A } = w; const n = s.puts.length;
  A.full = true; A.cut = true; await A.set('favoritePeople', [1, 2], A.pop); await settle(40);
  assert.deepEqual([A.pop.screen().favoritePeople, A.prefs.favoritePeople, s.puts.length - n, A.told], [[1], [1], 0, ['offline']]);
  A.cut = false; await A.set('favoritePeople', [1, 3], A.pop); await settle(40); // 다시 하면 돼요
  assert.deepEqual([favs(w), A.told], [all([1, 3]), ['offline']]);
});

for (const [how, wire] of WAYS) {
  test(`Mac 저장소가 가득 찬 별도 창에서 끈 별은 주 창이 앞서 켠 것이 늦게 닿아도 되살아나지 않아요(${how})`, async () => {
    const slow = await pair([1], { popout: true, wire }); const { A } = slow; // 주 창의 올림이 느림
    A.slowPut = 80; void A.set('favoritePeople', [1, 2]); await settle(20); A.slowPut = 0; A.full = true;
    void A.set('favoritePeople', [1], A.pop); await settle(300);
    assert.deepEqual([favs(slow), A.dirty(), A.told], [all([1]), [], []]);
    const cut = await pair([1], { popout: true, wire }); const { A: C } = cut; // 끊긴 채 켰고, 이어진 뒤 주 창이 아직 다시 올리지 않음
    C.cut = true; void C.set('favoritePeople', [1, 2]); await settle(30); C.cut = false; C.full = true;
    void C.set('favoritePeople', [1], C.pop); await settle(60); await C.app.load(); await settle(300);
    assert.deepEqual([favs(cut), C.dirty(), C.told], [all([1]), [], []]);
  });
}

test('Mac 저장소가 가득 찬 별도 창에서 맡은 창이 답하지 않고 앞 고침도 끝내 못 올리면 어긋나게 두지 않고 저장 실패로 알려요', async (t) => {
  const w = await pair([1], { popout: true, wire: false }); const { A } = w;
  A.cut = true; void A.set('favoritePeople', [1, 2]); await settle(30); A.cut = false; A.full = true;
  const real = Date.now; const from = real(); t.mock.method(Date, 'now', () => real() + (real() - from > 40 ? 6000 : 0)); // 기다리는 시간이 지남
  const n = w.s.puts.length; void A.set('favoritePeople', [1], A.pop); await settle(200);
  assert.deepEqual([w.s.puts.length - n, A.told, A.pop.screen().favoritePeople], [0, ['nav.app.saveFailed'], [1, 2]]);
});

for (const [how, wire] of WAYS) {
  test(`Mac 저장소가 가득 찬 별도 창에서 잇달아 고치고 바로 닫아도 뒤의 것까지 올라가요(${how})`, async () => {
    const w = await pair([1], { popout: true, wire }); const { A } = w;
    A.full = true; A.slowReply = 40;
    void A.set('favoritePeople', [1, 2], A.pop); await settle(10); void A.set('favoritePeople', [1, 2, 3], A.pop); await settle(10);
    A.pop.leave?.(); A.pop.close(); await settle(150);
    assert.deepEqual(favs(w), all([1, 2, 3]));
  });
}

for (const [how, wire] of WAYS) {
  test(`Mac 저장소가 가득 찬 별도 창에서 켰다 끄고 바로 닫아도, 켠 것이 늦게 닿아 되살아나지 않아요(${how})`, async () => {
    const w = await pair([1], { popout: true, wire }); const { A } = w;
    A.full = true; A.slowReply = 40;
    for (const v of [[1, 2], [1, 2, 3], [1, 2]]) { void A.set('favoritePeople', v, A.pop); await settle(8); }
    let n = 0; Object.defineProperty(A, 'slowPut', { get: () => (n++ < 1 ? 60 : 0) }); // 닫으며 처음 보내는 것이 늦게 닿음
    A.pop.leave(); A.pop.close(); await settle(200);
    assert.deepEqual(favs(w), all([1, 2]));
  });
}

test('Mac 저장소가 가득 찬 별도 창에서 맡은 창이 답하지 않을 때, 그 사이 다른 기기가 켠 것을 보고 끈 뒤 바로 닫아도 끈 채로 남아요', async () => {
  const { s, A, B } = world({ popout: true, wire: false });
  await A.start(); await B.start(); await A.set('favoritePeople', [1]); await settle(30);
  A.full = true; A.slowPut = 150; // 별도 창의 첫 고침이 가는 동안
  void A.set('favoritePeople', [1, 2], A.pop); await settle(10);
  void A.set('favoritePeople', [1, 2, 3], A.pop); await settle(10);
  await B.set('favoritePeople', [1, 9]); await settle(30);
  const seen = A.pop.screen().favoritePeople;
  assert.ok(seen.includes(9));
  void A.set('favoritePeople', seen.filter((x) => x !== 9), A.pop); await settle(10);
  A.pop.leave(); A.pop.close(); await settle(600);
  assert.deepEqual([...s.db.favoritePeople.value].sort(), [1, 2, 3]);
});

for (const [name, prep, told = []] of [['느림', async (A) => { A.slowPut = 80; void A.set('favoritePeople', [1, 2]); await settle(20); A.slowPut = 0; }],
  ['끊긴 채 켬', async (A) => { A.cut = true; void A.set('favoritePeople', [1, 2]); await settle(30); A.cut = false; }, ['nav.app.saveFailed']]]) { // 못 올린 그때 한 번 알림(warn)
  test(`Mac 저장소가 이미 가득 차 주 창이 켠 것을 적지 못했어도, 별도 창에서 바로 끈 별이 되살아나지 않아요(${name})`, async () => {
    const w = await pair([1], { popout: true }); const { A } = w; A.full = true; await prep(A);
    assert.deepEqual(A.pop.screen().favoritePeople, [1, 2]);
    void A.set('favoritePeople', [1], A.pop); await settle(60); await A.app.load(); await settle(300);
    assert.deepEqual([favs(w), A.main.screen().favoritePeople, A.dirty(), A.told], [all([1]), [1], [], told]);
  });
}

test('Mac 저장소가 가득 찬 별도 창 둘과 주 창이 뒤섞여 고쳐도 고친 차례대로 남아요', async () => {
  const w = await pair([1], { popout: true }); const { A } = w; const other = A.more(); await settle(); A.full = true;
  A.slowPut = 80; void A.set('favoritePeople', [1, 2], A.pop); await settle(10); A.slowPut = 0; // 켠 것이 가는 동안
  void A.set('favoritePeople', [1], other); await settle(10); void A.set('favoritePeople', [1, 3]); void A.set('favoritePeople', [1, 4], A.pop); await settle(300);
  assert.deepEqual([favs(w), A.told], [all([1, 3, 4]), []]);
});

test('Mac 저장소가 가득 찬 별도 창에서 끊긴 채 고쳐도 주 창에서 고친 것처럼 남아 있다가, 이어지면 올라가요', async () => {
  const w = await pair([1], { popout: true }); const { s, A, B } = w; await A.set('theme', theme('blue')); const n = s.puts.length;
  A.full = true; A.cut = true; await A.set('favoritePeople', [1, 2], A.pop); await A.set('theme', theme('green'), A.pop); await settle(60);
  assert.deepEqual([A.pop.screen().favoritePeople, A.main.screen().favoritePeople, A.prefs.theme.accent, s.puts.length - n, A.told], [[1, 2], [1, 2], 'green', 0, ['nav.app.saveFailed', 'nav.app.saveFailed']]);
  await B.set('favoritePeople', [1, 3]); await A.back(); await settle(60);
  assert.deepEqual([favs(w), looks(w), A.told.length], [all([1, 2, 3]), all('green'), 2]);
});

test('Mac 저장소가 가득 찬 별도 창에서 잇달아 고르면, 앞의 것이 늦게 닿아도 나중 것이 남아요', async () => {
  for (const [how, wire] of WAYS) {
    const w = await pair([1], { popout: true, wire }); const { A } = w; await A.set('theme', theme('blue')); await settle(1000);
    A.full = true; A.slowPut = 1000; void A.set('theme', theme('green'), A.pop); await settle(300); A.slowPut = 0; void A.set('theme', theme('red'), A.pop); await settle(3000);
    assert.deepEqual([looks(w), A.pop.screen().theme.accent, A.told], [all('red'), 'red', []], how);
  }
});

test('Mac 저장소가 가득 찬 별도 창에서 맡은 창에 건넨 고침은 창을 닫을 때 다시 올리지 않아요(그 뒤 다른 기기가 끈 별이 되살아나지 않음)', async () => {
  const w = await pair([1], { popout: true }); const { A, B } = w; A.full = true;
  await A.set('favoritePeople', [1, 2], A.pop); await settle(60); assert.deepEqual(favs(w), all([1, 2]));
  await B.set('favoritePeople', [1]); await settle(60); A.pop.leave(); A.pop.close(); await settle(100);
  assert.deepEqual(favs(w), all([1]));
});

test('Mac 저장소가 가득 찬 별도 창에서 고른 것이 다른 기기가 나중에 고른 것에 졌으면, 그 전에 이어 고른 것도 져요(맡은 창이 답하지 않음)', async () => {
  const w = await pair([1], { popout: true, wire: false }); const { A, B } = w; await A.set('theme', theme('blue')); await settle(300);
  A.full = true; A.slowPut = 400; void A.set('favoritePeople', [1, 2], A.pop); await settle(30); A.slowPut = 0; // 앞의 것이 가는 동안 줄을 섬
  void A.set('theme', theme('green'), A.pop); await settle(30); void A.set('theme', theme('red'), A.pop); await settle(100);
  await B.set('theme', theme('orange')); await settle(900);
  assert.deepEqual([looks(w), A.pop.screen().theme.accent, favs(w), A.told], [all('orange'), 'orange', all([1, 2]), []]);
});

test('Mac 멈췄던 주 창은 때가 지난 쪽지를 받지 않아요(별도 창이 이미 스스로 올림). 로그인한 계정이 다르거나 맡지 않은 창도 받지 않아요', async () => {
  const w = await pair([1], { popout: true }); const { s, A, B } = w; A.more(); await settle(); A.full = true;
  A.main.stop(); void A.set('favoritePeople', [1, 2], A.pop); await settle(1200);
  assert.deepEqual(favs(w).slice(1), all([1, 2]).slice(1));
  await B.set('favoritePeople', [1]); const n = s.puts.length; A.main.wake(); await settle(100);
  assert.deepEqual([favs(w), s.puts.length - n, A.told], [all([1]), 0, []]);
  A.main.user(2); void A.set('favoritePeople', [1, 5], A.pop); await settle(500);
  assert.deepEqual(s.db.favoritePeople.value, [1], '아직 기다림'); await settle(700);
  assert.deepEqual(s.db.favoritePeople.value, [1, 5]);
});

test('Mac 별도 창이 닫히며 남은 고침을 한 번에 보내도 하나씩 보낸 것과 같아요: 그 사이 다른 기기가 고쳐도', async () => {
  const g = (id, rooms, name = id) => ({ id, name, roomIds: rooms });
  const cases = [
    ['favoritePeople', [1, 2], [[1, 2, 3], [2, 3], [2, 3, 4]], [1, 2, 9]], ['favoritePeople', [1], [[1, 2], [1]], [1, 2]], ['favoritePeople', [1, 2], [[1], [1, 2]], [1]], ['favoritePeople', [1, 2], [[2], []], [2, 9]],
    ['chatGroups', [g('a', [1, 2])], [[g('a', [1, 2, 3])], [g('a', [2, 3], 'A')], [g('a', [2, 3], 'A'), g('b', [5])]], [g('a', [1, 2, 9]), g('c', [7])]],
    ['chatGroups', [g('a', [1])], [[g('a', [1]), g('b', [])], [g('a', [1]), g('b', [4])], [g('b', [4])]], [g('a', [1], 'Z')]],
    ['chatGroups', [g('a', [1, 2])], [[g('a', [1])], [g('a', [1, 2])]], [g('a', [1])]], ['theme', theme('blue'), [theme('green'), theme('red')], theme('orange')],
  ];
  for (const [key, first, edits, other] of cases) {
    const ends = [];
    for (const close of [false, true]) {
      const w = world({ popout: true, wire: false }); const { s, A, B } = w;
      await A.start(); await B.start(); await A.set(key, first); await settle();
      A.deaf = true; await B.set(key, other); await settle(); // A 는 아직 모름
      A.full = true; const n = s.puts.length;
      if (close) A.slowPrefs = 30; // 앞의 것도 떠나기 전에 닫힘
      const sent = edits.map((v) => A.pop.save({ [key]: v }).catch(() => {}));
      if (close) { A.pop.leave(); A.pop.close(); await settle(80); assert.ok(s.puts.length - n <= 2, `${key}: ${s.puts.length - n}번`); } else await Promise.all(sent);
      ends.push(s.db[key].value);
    }
    const flat = (v) => (Array.isArray(v) ? JSON.stringify(v.map((x) => (x.roomIds ? { ...x, roomIds: sorted(x.roomIds) } : x)).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1))) : JSON.stringify(v));
    assert.equal(flat(ends[1]), flat(ends[0]), `${key} ${JSON.stringify(edits)}`);
  }
});

for (const [name, back] of [['이어지면 스스로 올려요', true], ['못 올려도 두 번 알리지 않아요', false]]) {
  test(`Mac 저장소가 가득 찬 채 맡았던 별도 창은 주 창이 다시 열려도 못 올린 것을 잃지 않아요: ${name}`, async () => {
    const w = await pair([1], { popout: true }); const { A } = w;
    A.main.close(); await settle(); A.full = true; A.cut = true;
    await A.set('favoritePeople', [1, 2], A.pop); await A.reopen(); await settle();
    A.cut = !back; await A.app.load(); await settle(60);
    if (back) assert.deepEqual(favs(w), all([1, 2])); assert.deepEqual(A.told, ['nav.app.saveFailed'], '못 올린 그때 한 번만');
    if (!back) { A.cut = false; await A.set('favoritePeople', [1, 3], A.pop); await settle(60); assert.deepEqual([favs(w), A.told.length], [all([1, 3]), 1]); }
  });
}

test('Mac 저장소가 가득 찬 채 맡았던 별도 창이 올리는 사이 주 창이 다시 열리고 끝내 못 올리면, 저장하지 못했다고 한 번 알려요', async () => {
  const w = await pair([1], { popout: true }); const { A } = w;
  A.main.close(); await settle(); Object.assign(A, { full: true, slowPut: 60, noPut: true });
  void A.set('favoritePeople', [1, 2], A.pop); await settle(20); await A.reopen(); await settle(300);
  assert.deepEqual(A.told, ['nav.app.saveFailed']);
});

test('Mac 계정을 바꾸는 동안에는 올리지도 읽지도 않고, 바꾸지 못하면 이어서 맞춰요', async () => {
  const w = await pair([1], { popout: true }); const { s, A, B } = w;
  A.down = true; await A.set('favoritePeople', [1, 2]); A.down = false; // 못 올린 고침
  A.main.hold(); const n = s.puts.length; // 여기부터 메인은 새 계정일 수 있음
  const seen = [A.reads, A.gets]; await A.app.load(); assert.deepEqual([A.reads, A.gets], seen, '읽지도 않아요');
  void A.set('chatGroups', [G('g')]); void A.set('theme', theme('green'), A.pop); await B.set('favoritePeople', [1, 3]); await settle(60);
  assert.deepEqual([s.puts.slice(n), A.dirty().sort()], [['B:favoritePeople'], ['chatGroups', 'favoritePeople', 'theme']]);
  await A.main.release(); await settle(60);
  assert.deepEqual([favs(w), ids(s.db.chatGroups.value), s.db.theme.value.accent, A.dirty(), A.told], [all([1, 2, 3]), 'g', 'green', [], []]);
});

test('Mac 올리는 답을 기다리다 계정을 바꾸기 시작해도, 바꾸지 못하면 그 뒤 고침까지 올라가요', async () => {
  const w = await pair(); const { s, A } = w;
  A.slowReply = 40; void A.set('favoritePeople', [1, 2]); await settle(15); void A.set('favoritePeople', [1, 2, 3]); await settle(10); A.slowReply = 0;
  A.main.hold(); const n = s.puts.length; await settle(80);
  assert.equal(s.puts.length, n, '답을 받아도 이어 올리지 않아요');
  await A.main.release(); await settle(60);
  assert.deepEqual([favs(w), A.dirty()], [all([1, 2, 3]), []]);
  A.slowPrefs = 30; void A.main.load(); await settle(5); const { gets } = A; A.main.hold(); await settle(60);
  assert.equal(A.gets, gets, '사본을 읽는 사이 바꾸기 시작하면 서버에 묻지 않아요');
});

test('Mac 계정을 바꾸고 돌아오면 이어 올리고(저장소가 가득 차도), 로그아웃하면 이 창에 남은 것도 잊어요', async () => {
  for (const forget of [false, true]) {
    const w = await pair(); const { s, A } = w;
    A.full = true; A.cut = true; await A.set('favoritePeople', [1, 2]); A.cut = false;
    A.main.hold(); A.main.restart(forget); A.user(2); await settle(); A.main.restart(); A.user(1); A.prefs.favoritePeople = [1]; await A.main.load(); await settle(60);
    assert.deepEqual(s.db.favoritePeople.value, forget ? [1] : [1, 2]);
  }
});

for (const text of ['1', 'true', '"x"', 'null', '[]', '{oops']) {
  test(`Mac 못 올림 표시가 이상해도(${text}) 맞추기가 멈추지 않아요`, async () => {
    const w = await pair(); const { A } = w;
    A.disk.set('sharedDirty:http://t:1:favoritePeople', text); A.prefs.favoritePeople = [1, 9];
    await A.start(); await A.set('favoritePeople', [1, 9, 4]); await settle();
    assert.deepEqual([favs(w), A.dirty()], [all([1, 4, 9]), []]);
  });
}

test('Mac 맡은 별도 창이 멈춘 사이 주 창이 열려 이어받으면, 깨어난 창은 옛 쪽지를 다시 올리지 않아요', async () => {
  const w = await pair([1], { popout: true }); const { s, A, B } = w;
  const other = A.more(); A.main.close(); await settle();
  A.pop.stop(); await A.set('favoritePeople', [1, 2], other); // 맡은 창이 멈춰 쪽지만 쌓임
  await A.reopen(); await settle(); assert.deepEqual(favs(w), all([1, 2]));
  await B.set('favoritePeople', [1]); const n = s.puts.length;
  A.pop.wake(); await settle(60);
  assert.deepEqual([favs(w), s.puts.length - n, A.dirty()], [all([1]), 0, []]);
});

test('Mac 맡은 별도 창이 올린 답을 받기 전에 멈춘 사이 주 창이 이어받으면, 깨어난 창은 주 창이 못 올린 것을 건드리지 않아요', async () => {
  const w = await pair([1], { popout: true }); const { A } = w;
  A.more(); A.main.close(); await settle();
  A.slowReply = 15; const saving = A.set('favoritePeople', [1, 2], A.pop);
  await settle(8); A.pop.stop(); await saving; A.slowReply = 0; // 서버에는 담겼고 답은 밀려 있음
  await A.reopen(); await settle(); assert.deepEqual(favs(w), all([1, 2]));
  A.noPut = true; await A.set('favoritePeople', [1]); // 주 창에서 별을 껐는데 아직 못 올림
  A.pop.wake(); await settle(60);
  A.noPut = false; await A.back(); await settle(60);
  assert.deepEqual([favs(w), A.dirty()], [all([1]), []]);
});

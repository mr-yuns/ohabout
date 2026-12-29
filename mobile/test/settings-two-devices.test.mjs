// 두 기기가 같은 설정을 고칠 때: 값이 하나뿐인 설정은 사람이 마지막에 고른 것이 이기고, 목록은 합쳐지고, 받지 않은 설정은 한 번만 알려요.
// 실제 useSharedSettings 둘과, 실제 규칙(cleanSetting)·실제 서버와 같은 답 모양(server/src/server.js 의 /api/me/settings)을 쓰는 작은 서버.
import base from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { onFakeTime } from '../../app/test/support/fakeTime.mjs';
import { server } from './support/stage.mjs';
import { settle, world } from './support/sharedPhones.mjs';

base.after(() => server.close());
const test = (name, fn) => base(name, (t) => onFakeTime(() => fn(t))); // 흉내 시계: 몇 ms 뒤에 올 것들의 차례가 이 컴퓨터가 바쁜지와 상관없이 늘 같아요
const theme = (accent) => ({ mode: 'light', accent });
const looks = ({ s, A, B }) => [A.now.values.theme.accent, B.now.values.theme.accent, s.db.theme.value.accent];
const G = (id, n = 1) => ({ id, name: id, roomIds: Array.from({ length: n }, (_, i) => 100000 + i) });
const ids = (list) => (list || []).map((g) => g.id).join(',');
const many = (p, k) => Array.from({ length: k }, (_, i) => G(`${p}${i}`, 480));

test('한 값: 올리지 못한 옛 선택은 알림으로 온 더 새 선택을 덮지 않고, 못 올림 표시도 지워요', async (t) => {
  const w = await world(t); const { s, A, B } = w;
  await A.set('theme', theme('blue'));
  A.noPut = true;
  await A.set('theme', theme('green'));
  assert.deepEqual(Object.keys(A.dirty()), ['theme']);
  await B.set('theme', theme('pink')); // A 는 아직 저장이 안 되는 동안에도 바로 따라요
  assert.deepEqual(looks(w), ['pink', 'pink', 'pink']);
  assert.deepEqual(A.dirty(), {});
  A.noPut = false;
  await A.hello();
  assert.deepEqual(looks(w), ['pink', 'pink', 'pink'], '다시 이어져도 옛 선택을 올리지 않음');
  assert.deepEqual(s.puts, ['A:theme', 'B:theme']);
});

test('한 값: 다른 기기가 고른 값으로 바뀌었다가 처음 값으로 돌아와도 따라요', async (t) => {
  const w = await world(t); const { A, B } = w;
  await A.set('theme', theme('green'));
  await B.set('theme', theme('pink'));
  await B.set('theme', theme('green'));
  assert.deepEqual(looks(w), ['green', 'green', 'green']);
});

for (const [name, opts] of [['시계가 같음', {}], ['서버 시계가 10분 느림', { skew: -600e3 }], ['서버 시계가 10분 빠름', { skew: 600e3 }]]) {
  test(`한 값: 알림을 놓친 채 다시 이어져도 마지막에 고른 것이 이겨요(${name})`, async (t) => {
    const w = await world(t, opts); const { A, B } = w;
    await A.set('theme', theme('blue'));
    A.down = true;
    await A.set('theme', theme('green'));
    await B.set('theme', theme('pink')); // B 가 나중
    await A.back();
    assert.deepEqual(looks(w), ['pink', 'pink', 'pink']);
    assert.deepEqual([A.dirty(), A.told], [{}, []]);
    A.down = true;
    await B.set('theme', theme('red'));
    await A.set('theme', theme('teal')); // A 가 나중: 끊긴 동안 골랐어도 버리지 않아요
    await A.back();
    assert.deepEqual(looks(w), ['teal', 'teal', 'teal']);
  });
}

for (const [name, first, second] of [['먼저 고른 기기부터 이어짐', 'A', 'B'], ['나중에 고른 기기부터 이어짐', 'B', 'A']]) {
  test(`한 값: 두 기기가 모두 끊긴 동안 골랐어도 나중에 고른 것이 이겨요(${name})`, async (t) => {
    const w = await world(t); const { s, A, B, restart } = w;
    await A.set('theme', theme('blue'));
    A.down = true; B.down = true;
    await A.set('theme', theme('green'));
    await B.set('theme', theme('pink'));
    await restart(A); // 앱을 껐다 켜도 고른 때를 기억해요
    await s.devs[first].back();
    await s.devs[second].back();
    await settle(60);
    assert.deepEqual(looks(w), ['pink', 'pink', 'pink']);
    assert.deepEqual([A.dirty(), B.dirty()], [{}, {}]);
  });
}

// ---- 느린 인터넷: 서버에 닿은 차례가 아니라 사람이 고른 차례로 정해요(Mac 은 app/test/settingsTwoMacs.test.mjs)
const later = (d, ms, accent) => { d.slowPut = ms; return React.act(async () => { void d.now.set('theme', theme(accent)); }); };
for (const [name, opts] of [['시계가 같음', {}], ['서버 시계가 1시간 느림', { skew: -3600e3 }], ['서버 시계가 1시간 빠름', { skew: 3600e3 }]]) {
  test(`한 값: 먼저 고른 것이 늦게 닿아도 다른 폰이 나중에 고른 것이 남아요(${name})`, async (t) => {
    const w = await world(t, opts); const { A, B } = w;
    await A.set('theme', theme('blue')); await settle(30);
    await later(A, 400, 'green'); await settle(100);
    await B.set('theme', theme('pink')); await settle(500);
    assert.deepEqual([looks(w), A.dirty()], [['pink', 'pink', 'pink'], {}]);
    A.slowPut = 0; await A.set('theme', theme('teal'));
    assert.deepEqual(looks(w), ['teal', 'teal', 'teal']);
  });
}

test('한 값: 늦게 닿은 첫 선택에 이어 고른 것도, 그 사이 다른 폰이 나중에 고른 것을 덮지 않아요', async (t) => {
  const w = await world(t); const { A, B } = w;
  await A.set('theme', theme('blue')); await settle(30);
  await later(A, 500, 'green'); await settle(60); await later(A, 0, 'teal'); await settle(100);
  await B.set('theme', theme('pink')); await settle(600);
  assert.deepEqual([looks(w), A.dirty()], [['pink', 'pink', 'pink'], {}]);
});

test('한 값: 늦게 온 알림이, 그 뒤에 고른 못 올린 내 선택을 지우지 않아요', async (t) => {
  const w = await world(t); const { s, A, B } = w;
  await A.set('theme', theme('blue'));
  A.deaf = true; await B.set('theme', theme('pink')); await settle(150);
  A.noPut = true; await A.set('theme', theme('green')); await settle(150); A.noPut = false; A.deaf = false;
  const { sure, ...late } = s.db.theme;
  await React.act(async () => { for (const f of [...A.ears]) f({ type: 'settings.changed', key: 'theme', ...late }); }); await settle(100);
  assert.deepEqual([looks(w), A.dirty()], [['green', 'green', 'green'], {}]);
});

for (const [name, reading] of [['잰 뒤', false], ['재는 사이', true]]) {
  test(`한 값: 서버 시계를 재 뒀어도 이 폰의 시계가 바뀌면 믿지 않아요(${name}에 바뀜). 지금 고른 것이 옛것이 되지 않음`, async (t) => {
    const w = await world(t); const { s, A, B } = w; const real = Date.now; await A.set('theme', theme('blue'));
    B.down = true; await B.set('theme', theme('pink')); await settle(5000);
    if (reading) { A.slowGet = 100; for (const f of [...A.ears]) f({ type: 'hello' }); await settle(50); }
    Date.now = () => real() - 30e3; s.skew = 30e3; // 서버 시계는 그대로
    const puts = s.puts.length;
    try { await settle(200); await A.set('theme', theme('green')); await settle(100); } finally { Date.now = real; s.skew = 0; }
    assert.deepEqual(s.puts.slice(puts), ['A:theme'], '바로 한 번 올림');
    await settle(1000); await B.back();
    assert.deepEqual([looks(w), B.dirty()], [['green', 'green', 'green'], {}]);
  });
}

test('한 값: 처음 읽기가 느려 서버 시계를 크게 쟀어도 한 번 올리면 바로잡혀, 늦게 닿은 먼저 고른 것이 나중 것을 덮지 않아요', async (t) => {
  const w = await world(t); const { A, B, restart } = w; A.late = 2000; await restart(A); await settle(2500); A.late = 0;
  await A.set('theme', theme('blue')); await settle(1000);
  A.slowPut = 1500; await A.set('theme', theme('green')); await settle(500); await B.set('theme', theme('pink')); await settle(3000);
  assert.deepEqual([looks(w), A.dirty()], [['pink', 'pink', 'pink'], {}]);
});

test('저장소가 가득 찬 채 올리지도 못하면(앱을 끄면 사라짐) 저장하지 못했다고 설정마다 한 번만 알리고, 이어지면 올라가요', async (t) => {
  const FAILED = 'nav.app.saveFailed';
  const w = await world(t); const { s, A } = w; await A.set('theme', theme('blue'));
  A.cut = true; await A.set('theme', theme('green')); await settle(60e3); assert.deepEqual(A.told, [], '저장소에 적었으면 알리지 않음');
  A.full = true; await A.set('theme', theme('pink')); await settle(60e3); assert.deepEqual(A.told, [FAILED], '앞서 못 올린 것이 있어 읽고 올리려던 때');
  await A.set('theme', theme('red')); await settle(400e3); assert.deepEqual(A.told, [FAILED], '되풀이하거나 더 고쳐도 다시 알리지 않음');
  await A.set('favoritePeople', [1, 2]); await settle(60); assert.deepEqual(A.told, [FAILED, FAILED]);
  await A.back(); await settle(500); assert.deepEqual([looks(w), s.db.favoritePeople.value, A.told.length], [['red', 'red', 'red'], [1, 2], 2]);
  await A.set('theme', theme('teal')); await settle(500); assert.deepEqual([looks(w), A.told.length], [['teal', 'teal', 'teal'], 2], '바로 올라가면 알리지 않음');
  A.cut = true; await A.set('theme', theme('blue')); await settle(60); assert.equal(A.told.length, 3, '맞은 뒤에 또 못 올리면 다시 알림');
});

test('앱이 스스로 올리려다 못 올린 것은 알리지도 세지도 않아, 그 뒤 사람이 고치면 알려요', async (t) => {
  const w = await world(t); const { s, A, restart } = w; A.box.set('shared.1', JSON.stringify({ values: { favoritePeople: [1] } })); A.full = A.noPut = true; // 서버에 아직 없는 이 폰의 값
  await restart(A); await settle(60e3); assert.deepEqual([A.now.values.favoritePeople, s.db.favoritePeople, A.told], [[1], undefined, []]);
  await A.set('favoritePeople', [1, 2]); await settle(60e3); assert.deepEqual(A.told, ['nav.app.saveFailed']);
  A.noPut = false; await A.back(); await settle(500); assert.deepEqual([s.db.favoritePeople.value, A.told.length], [[1, 2], 1]);
});

test('한 값: 이어진 채 서버 시계가 앞으로 가면 다른 기기의 알림으로 알아채고 다시 재, 나중에 고른 것이 이겨요', async (t) => {
  const w = await world(t); const { s, A, B } = w;
  for (const [jump, first] of [[1500, 'favoritePeople'], [600e3, 'theme']]) { // 첫 알림: 고른 때가 없는 목록 · 고른 때가 있는 한 값
    await A.set('theme', theme('blue')); await settle(1000);
    s.skew += jump; await B.set('language', 'en'); await B.set(first, first === 'theme' ? theme('teal') : [1]); await settle(500);
    A.deaf = true; await B.set('theme', theme('pink')); await settle(1000); A.deaf = false; // A 는 이것을 아직 보지 못함
    await A.set('theme', theme('green')); await settle(1000);
    assert.deepEqual(looks(w), ['green', 'green', 'green'], `${jump} ${first}`);
  }
});

test('한 값: 고른 때를 서버 시계로 받지 않던 앞 서버에서도 전과 같이, 끊긴 동안 나중에 고른 것이 이겨요', async (t) => {
  const w = await world(t, { agoOnly: true }); const { A, B } = w;
  for (const [first, second, wins] of [[A, B, 'pink'], [B, A, 'green']]) {
    A.down = true;
    for (const d of [first, second]) { await d.set('theme', theme(d === A ? 'green' : 'pink')); await settle(60); }
    await A.back(); await settle(60);
    assert.deepEqual([looks(w), A.dirty()], [[wins, wins, wins], {}]);
  }
});

test('한 값: 예전 서버(고른 때를 모름)에서도 알림을 따르고, 끊긴 동안 나중에 고른 것은 지켜요', async (t) => {
  const w = await world(t, { old: true }); const { A, B } = w;
  await A.set('theme', theme('blue'));
  A.noPut = true;
  await A.set('theme', theme('green'));
  await B.set('theme', theme('pink'));
  assert.deepEqual(looks(w), ['pink', 'pink', 'pink']);
  A.down = true; A.noPut = false;
  await B.set('theme', theme('red'));
  await A.set('theme', theme('teal'));
  await A.back();
  assert.deepEqual(looks(w), ['teal', 'teal', 'teal']);
});

test('목록: 끊긴 동안 두 기기가 만든 그룹은 여전히 모두 남아요', async (t) => {
  const { s, A, B } = await world(t);
  await A.set('chatGroups', [G('base')]);
  A.down = true; B.down = true;
  await A.set('chatGroups', [G('base'), G('a')]);
  await B.set('chatGroups', [G('base'), G('b')]);
  await A.back(); await B.back(); await settle(60);
  assert.deepEqual([ids(A.now.values.chatGroups), ids(B.now.values.chatGroups), ids(s.db.chatGroups.value)], ['base,a,b', 'base,a,b', 'base,a,b']);
});

test('거절된 그룹: 다른 기기가 바꿀 때마다 또 알리지 않고, 앱을 켤 때 조용히 한 번 다시 올려요', async (t) => {
  const { s, A, B, restart } = await world(t);
  await A.set('chatGroups', [G('base')]);
  A.down = true;
  await A.set('chatGroups', [G('base'), G('a')]);
  await A.set('chatGroups', [G('base'), G('a'), G('b')]);
  s.refuse = (k, v) => k === 'chatGroups' && v.length > 2;
  await A.back();
  assert.equal(A.told.length, 1);
  await B.set('chatGroups', [G('base'), G('c')]); await settle(60);
  await B.set('chatGroups', [{ ...G('base'), name: 'new' }, G('c')]); await settle(60);
  assert.equal(A.told.length, 1, '다른 기기가 바꿔도 다시 알리지 않음');
  assert.equal(ids(A.now.values.chatGroups), 'base,c,a,b');
  let before = s.puts.length;
  await A.hello();
  assert.equal(s.puts.length, before, '다시 이어질 때는 같은 값을 올리지 않음');
  await restart(A);
  assert.equal(s.puts.length, before + 1, '앱을 켤 때 한 번');
  before = s.puts.length;
  await A.hello();
  assert.deepEqual([s.puts.length, A.told.length], [before, 1], '그 뒤로는 올리지도 알리지도 않음');
  s.refuse = null;
  await restart(A);
  assert.deepEqual([ids(s.db.chatGroups.value), ids(B.now.values.chatGroups), A.told.length], ['base,c,a,b', 'base,c,a,b', 1]);
  // 맞춰진 뒤에 새로 거절되면 새 일이라 알려요
  s.refuse = (k, v) => k === 'chatGroups' && v.length > 4;
  A.down = true; await A.set('chatGroups', [...A.now.values.chatGroups, G('d')]); await A.back();
  assert.equal(A.told.length, 2);
});

test('합치면 64KB 를 넘는 그룹: 기기 값을 두고 올리지 않고 한 번 알려요. 줄이면 다시 합쳐져요', async (t) => {
  const { s, A, B, restart } = await world(t);
  await A.set('chatGroups', [G('base')]);
  A.down = true;
  await A.set('chatGroups', [G('base'), ...many('a', 11)]);
  await B.set('chatGroups', [G('base'), ...many('b', 11)]);
  const before = s.puts.length;
  await A.back();
  const mine = ids([G('base'), ...many('a', 11)]);
  assert.deepEqual([ids(A.now.values.chatGroups), s.puts.length, A.told], [mine, before, ['errors.setting_too_big']]);
  await A.hello();
  await restart(A);
  assert.deepEqual([ids(A.now.values.chatGroups), s.puts.length, A.told.length], [mine, before, 1], '다시 켜도 그대로, 다시 알리지 않음');
  // 줄여도 다른 기기의 그룹을 지우지 않아요
  await A.set('chatGroups', [G('base'), ...many('a', 10)]); await settle(60);
  assert.equal(ids(s.db.chatGroups.value), ids([G('base'), ...many('b', 11)]));
  await A.set('chatGroups', [G('base'), ...many('a', 2)]); await settle(60);
  const all = ids([G('base'), ...many('b', 11), ...many('a', 2)]);
  assert.deepEqual([ids(A.now.values.chatGroups), ids(B.now.values.chatGroups), ids(s.db.chatGroups.value), A.told.length], [all, all, all, 1]);
});

test('합치면 50개를 넘는 그룹도 말없이 잘리지 않아요', async (t) => {
  const { s, A, B } = await world(t);
  await A.set('chatGroups', [G('base')]);
  A.down = true;
  const few = (p) => [G('base'), ...Array.from({ length: 30 }, (_, i) => G(`${p}${i}`))];
  await A.set('chatGroups', few('a'));
  await B.set('chatGroups', few('b'));
  await A.back();
  assert.deepEqual([ids(A.now.values.chatGroups), ids(s.db.chatGroups.value), A.told], [ids(few('a')), ids(few('b')), ['errors.setting_too_big']]);
});

test('연달아 고름: 늦게 닿고 답을 잃은 내 첫 선택이 나중 선택을 이기지 않아요(앱을 다시 켬)', async (t) => {
  const w = await world(t); const { A, restart } = w;
  await A.set('theme', theme('blue'));
  A.slowPut = 60; A.loseReply = true;
  await React.act(async () => { A.now.set('theme', theme('green')); });
  await settle(20);
  await React.act(async () => { A.now.set('theme', theme('pink')); });
  await settle(100);
  assert.deepEqual([looks(w), Object.keys(A.dirty())], [['pink', 'green', 'green'], ['theme']]);
  A.slowPut = 0;
  await restart(A);
  assert.deepEqual([looks(w), A.dirty()], [['pink', 'pink', 'pink'], {}]);
});

test('연달아 고름: 답을 잃은 첫 선택이 알림으로 뒤늦게 돌아와도 나중 선택을 지켜요', async (t) => {
  const w = await world(t); const { s, A } = w;
  await A.set('theme', theme('blue'));
  A.noPut = true;
  await A.set('theme', theme('green'));
  await A.set('theme', theme('pink'));
  A.noPut = false;
  s.db.theme = { value: theme('green'), updatedAt: new Date(Date.now()).toISOString() }; // 끊긴 줄 알았던 첫 요청이 이제 닿음
  for (const f of [...A.ears]) f({ type: 'settings.changed', key: 'theme', ...s.db.theme });
  await settle(80);
  assert.deepEqual([looks(w), A.dirty()], [['pink', 'pink', 'pink'], {}]);
});

for (const order of ['AB', 'BA']) {
  test(`두 기기가 같은 순간에 다시 붙어도 나중에 고른 것이 이겨요(${order} 차례로 닿음)`, async (t) => {
    const w = await world(t); const { A, B } = w;
    await A.set('theme', theme('blue'));
    A.down = true; B.down = true;
    await A.set('theme', theme('green'));
    await B.set('theme', theme('pink'));
    A.slowGet = 20; B.slowGet = 20;
    w[order[0]].slowPut = 5; w[order[1]].slowPut = 25;
    A.down = false; B.down = false;
    for (const f of [...A.ears, ...B.ears]) f({ type: 'hello' });
    await settle(140);
    assert.deepEqual([looks(w), A.dirty(), B.dirty()], [['pink', 'pink', 'pink'], {}, {}]);
  });
}

test('설정을 읽는 사이에 고르면 늦게 온 옛 답을 버려요: 화면이 돌아가지 않고, 이어 고친 즐겨찾기가 빠지지 않아요', async (t) => {
  const w = await world(t); const { s, A, B } = w;
  await A.set('theme', theme('blue'));
  await A.set('favoritePeople', [1]);
  A.slowGet = 100;
  for (const f of [...A.ears]) f({ type: 'hello' });
  await settle(5);
  await A.set('theme', theme('pink'));
  await A.set('favoritePeople', [...A.now.values.favoritePeople, 2]);
  await settle(120);
  assert.deepEqual([looks(w), A.now.values.favoritePeople], [['pink', 'pink', 'pink'], [1, 2]]);
  await A.set('favoritePeople', [...A.now.values.favoritePeople, 3]);
  assert.deepEqual([s.db.favoritePeople.value, B.now.values.favoritePeople], [[1, 2, 3], [1, 2, 3]]);
});

const sorted = (list) => [...list].sort();
const favs = ({ s, A, B }) => [A.now.values.favoritePeople, B.now.values.favoritePeople, s.db.favoritePeople.value].map(sorted);
const all = (value) => [value, value, value];

test('서버를 옛 백업으로 되돌리면 다시 이어질 때 서버 값을 따르고, 못 올린 값은 다시 올라가요', async (t) => {
  const w = await world(t); const { s, A } = w;
  await A.set('theme', theme('blue')); await A.set('favoritePeople', [1]);
  const backup = structuredClone(s.db);
  await A.set('theme', theme('pink')); await A.set('favoritePeople', [1, 2]);
  s.db = structuredClone(backup);
  await A.back();
  assert.deepEqual([A.now.values.theme.accent, A.now.values.favoritePeople], ['blue', [1]]);
  await A.set('theme', theme('pink')); s.db = structuredClone(backup);
  A.down = true; await A.set('theme', theme('teal'));
  await A.back();
  assert.deepEqual([s.db.theme.value.accent, A.dirty()], ['teal', {}]);
});

test('목록: 다시 이어져 읽는 사이에 하나 더해도, 끊긴 동안 다른 기기가 더한 것이 남아요', async (t) => {
  const w = await world(t); const { A, B } = w;
  await A.set('favoritePeople', [1]);
  A.down = true;
  await B.set('favoritePeople', [1, 2, 3]);
  A.down = false; A.slowGet = 40;
  for (const f of [...A.ears]) f({ type: 'hello' });
  await settle(5);
  await A.set('favoritePeople', [...A.now.values.favoritePeople, 9]);
  await settle(80);
  assert.deepEqual(favs(w), all([1, 2, 3, 9]));
});

test('목록: 저장의 답을 기다리는 사이 다른 기기가 더한 것을 보여 주고, 이어 고쳐도 남아요', async (t) => {
  const w = await world(t); const { s, A, B } = w;
  await A.set('favoritePeople', [1]);
  A.slowReply = 80;
  await A.set('favoritePeople', [1, 2]);
  await B.set('favoritePeople', [...B.now.values.favoritePeople, 3]);
  await settle(100);
  assert.deepEqual(favs(w), all([1, 2, 3]));
  await A.set('favoritePeople', [1, 2, 3, 4]);
  await B.set('favoritePeople', [...B.now.values.favoritePeople, 5]);
  await A.set('favoritePeople', [1, 3, 4, 6]); // 아직 5 를 모르는 채 2 를 빼고 6 을 더함
  await settle(250);
  assert.deepEqual([favs(w), s.puts.length], [all([1, 3, 4, 5, 6]), 6]);
});

test('목록: 끊긴 동안 한쪽이 뺀 것은 되살아나지 않고, 다른 쪽이 더한 것은 남아요(앱을 다시 켬)', async (t) => {
  const w = await world(t); const { s, A, B, restart } = w;
  await A.set('favoritePeople', [1, 2, 3]);
  await A.set('chatGroups', [G('a', 2), G('b'), G('c')]);
  A.down = true;
  await A.set('favoritePeople', [1, 3]); await A.set('favoritePeople', [1, 3, 8]);
  await A.set('chatGroups', [{ ...G('a', 2), roomIds: [100001, 7] }, G('c')]); // a 에서 방 하나를 빼고 7 을 더함, b 를 지움
  await B.set('favoritePeople', [1, 2, 9]);
  await B.set('chatGroups', [{ ...G('a', 2), name: 'new' }, { ...G('b'), roomIds: [5] }, G('d')]); // a 이름, b 에 방, c 를 지움, d 를 만듦
  await restart(A); await A.back();
  assert.deepEqual([favs(w), A.dirty()], [all([1, 8, 9]), {}]);
  const want = [{ id: 'a', name: 'new', roomIds: [100001, 7] }, G('d')];
  assert.deepEqual([A.now.values.chatGroups, B.now.values.chatGroups, s.db.chatGroups.value], [want, want, want]);
});

test('목록: 답을 잃은 뒤 도로 뺀 별은 되살아나지 않아요', async (t) => {
  const w = await world(t); const { A } = w;
  await A.set('favoritePeople', [1]);
  A.loseReply = true;
  await A.set('favoritePeople', [1, 2]);
  A.down = true;
  await A.set('favoritePeople', [1]);
  await A.back();
  assert.deepEqual([favs(w), A.dirty()], [all([1]), {}]);
});

test('목록: 답만 잃으면 내 알림이 돌아와도 곧바로 또 올리지 않고, 다시 이어질 때 한 번으로 맞아요', async (t) => {
  const { s, A, B } = await world(t);
  await A.set('favoritePeople', [1]);
  s.puts.length = 0;
  A.loseReply = true;
  await A.set('favoritePeople', [1, 2]); await settle(60);
  assert.deepEqual([s.puts.length, Object.keys(A.dirty())], [1, ['favoritePeople']], '다시 하기(5초 뒤)를 기다림');
  const at = s.db.favoritePeople.updatedAt;
  await A.hello(); await A.hello();
  assert.deepEqual([A.now.values.favoritePeople, B.now.values.favoritePeople, s.puts.length, A.dirty(), s.db.favoritePeople.updatedAt], [[1, 2], [1, 2], 2, {}, at], '이미 담긴 것이라 서버는 다시 쓰지 않음');
});

// ---- 다른 기기가 더한 것을 내가 뺀 것으로 보지 않고, 다시 더한 것도 남아요(Mac 은 app/test/settingsTwoMacs.test.mjs)
const group = (roomIds, name = 'g') => [{ id: 'g', name, roomIds }];

test('목록: 합친 뒤 올리다 또 실패하거나 올리는 사이에 다른 기기가 다시 더한 것이 남아요(즐겨찾기·그룹 안의 대화)', async (t) => {
  const w = await world(t); const { s, A, B } = w;
  await A.set('favoritePeople', [1, 2, 3, 4]); await A.set('chatGroups', group([1, 2, 3, 4]));
  B.down = true; await B.set('favoritePeople', [1, 2, 3]); await B.set('chatGroups', group([1, 2, 3])); // B 는 4 만 뺌
  await A.set('favoritePeople', [2, 3, 4]); await A.set('chatGroups', group([2, 3, 4]));
  B.noPut = true; await B.back();
  await A.set('favoritePeople', [2, 3, 4, 1]); await A.set('chatGroups', group([2, 3, 4, 1]));
  B.noPut = false; await B.back();
  assert.deepEqual([favs(w), s.db.chatGroups.value[0].roomIds.sort(), B.dirty()], [all([1, 2, 3]), [1, 2, 3], {}]);
});

test('목록: 저장된 뒤 인터넷이 끊겨 답을 잃어도 도로 고친 것이 남고, 보내기 전부터 끊겨 있었으면 저장되지 않은 것으로 봐요', async (t) => {
  const old = Object.getOwnPropertyDescriptor(globalThis.navigator, 'onLine'); let onLine = true;
  Object.defineProperty(globalThis.navigator, 'onLine', { configurable: true, get: () => onLine });
  t.after(() => { if (old) Object.defineProperty(globalThis.navigator, 'onLine', old); else delete globalThis.navigator.onLine; });
  const w = await world(t); const { s, A, B } = w;
  const lose = async (key, sent, want) => { A.loseReply = () => { onLine = false; A.cut = true; }; await A.set(key, sent); await A.set(key, want); onLine = true; await A.back(); };
  await A.set('favoritePeople', [1, 2]);
  await lose('favoritePeople', [1], [1, 2]);
  assert.deepEqual([favs(w), A.dirty()], [all([1, 2]), {}], '뺐다가 다시 더함');
  await lose('favoritePeople', [1, 2, 3], [1, 2]);
  assert.deepEqual([favs(w), A.dirty()], [all([1, 2]), {}], '더했다가 도로 뺌');
  await lose('chatGroups', group([5]), group([5, 6], 'h'));
  assert.deepEqual(s.db.chatGroups.value, group([5, 6], 'h'));
  onLine = false; A.cut = true; await A.set('favoritePeople', [1, 2, 3]); await A.set('favoritePeople', [1, 2]);
  await B.set('favoritePeople', [1, 2, 3]); onLine = true; await A.back();
  assert.deepEqual([favs(w), A.dirty()], [all([1, 2, 3]), {}], '닿은 적 없는 것은 다른 기기가 나중에 더하면 남음');
});

test('목록: 끊긴 채 더했다 도로 뺀 것은 다른 기기가 나중에 더하면 남고, 뺀 저장의 답을 잃은 뒤 다시 더하면 남아요', async (t) => {
  const w = await world(t); const { s, A, B } = w;
  await A.set('favoritePeople', [1]);
  A.down = true; await A.set('favoritePeople', [1, 2]); await A.set('favoritePeople', [1]);
  await B.set('favoritePeople', [1, 2]);
  await A.back();
  assert.deepEqual([favs(w), A.dirty()], [all([1, 2]), {}]);
  A.loseReply = true; await A.set('favoritePeople', [1]);
  A.cut = true; await A.set('favoritePeople', [1, 2]); await A.back();
  assert.deepEqual([favs(w), A.dirty()], [all([1, 2]), {}]);
  await A.set('chatGroups', group([5, 6], 'old'));
  A.loseReply = true; await A.set('chatGroups', group([5], 'new'));
  A.cut = true; await A.set('chatGroups', group([5, 6], 'old')); await A.back();
  assert.deepEqual([s.db.chatGroups.value, A.dirty()], [group([5, 6], 'old'), {}]);
});

test('저장 가운데(답도 실패도 모른 채) 앱이 꺼져도 다시 켜면 고친 것이 남아요', async (t) => {
  const w = await world(t); const { s, A, B } = w;
  await A.set('favoritePeople', [1]); await A.set('theme', theme('blue'));
  assert.deepEqual(A.dirty(), {});
  A.slowPut = Infinity;
  await A.set('favoritePeople', [1, 2]); await A.set('theme', theme('green')); await A.set('favoritePeople', [1, 2, 3]);
  assert.deepEqual(Object.keys(A.dirty()).sort(), ['favoritePeople', 'theme'], '답을 받기 전에 남김');
  A.slowPut = 0;
  await B.set('favoritePeople', [1, 9]);
  await w.restart(A);
  assert.deepEqual([favs(w), looks(w), A.dirty()], [all([1, 2, 3, 9]), ['green', 'green', 'green'], {}]);
  s.refuse = () => true; // 처음 올리는 것이 거절되면 전처럼 저장된 값으로 되돌려요
  await A.set('favoritePeople', [1]); await settle(60);
  assert.deepEqual([[...A.now.values.favoritePeople].sort(), A.told.length, A.dirty()], [[1, 2, 3, 9], 1, {}]);
});

test('거절된 저장 가운데 온 다른 기기의 변경도 보이고, 되풀이해 올리지 않아요', async (t) => {
  const { s, A, B } = await world(t);
  await A.set('favoritePeople', [1]);
  A.down = true; await A.set('favoritePeople', [1, 5]); A.down = false;
  s.refuse = (key, v) => key === 'favoritePeople' && v.includes(5);
  A.slowPut = 100;
  for (const f of [...A.ears]) f({ type: 'hello' });
  await settle(20); await B.set('favoritePeople', [1, 3]); await settle(300);
  assert.deepEqual([[...A.now.values.favoritePeople].sort(), A.told.length], [[1, 3, 5], 1]);
  const n = s.puts.length; await settle(200);
  assert.equal(s.puts.length, n);
});

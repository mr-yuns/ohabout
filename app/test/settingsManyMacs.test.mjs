// 세 기기가 마구 고칠 때: 끊김·다시 켬·답 잃음·별도 창을 섞어도 끝에 저마다 마지막으로 고른 대로 남고, 세 기기와 서버가 같아요.
// 기기마다 자기 몫만 켜고 꺼서(사람 번호·그룹 안의 대화·그룹 자체와 이름) 바라는 답이 하나예요. 시계를 흉내 내 몇 초 안에 끝나고, 씨앗이 같으면 결과도 같아요.
import { AsyncLocalStorage } from 'node:async_hooks';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onFakeTime } from './support/fakeTime.mjs';
import { settle, world } from './support/sharedMacs.mjs';

const RUNS = Number(process.env.FUZZ_RUNS) || 150; // 묶음마다. 더 오래 볼 때 FUZZ_RUNS=2000
const rng = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const here = new AsyncLocalStorage(); // 지금 도는 코드가 어느 기기 것인지: 기기마다 인터넷 상태가 달라요
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { get onLine() { return here.getStore()?.offline !== true; } } });
const NAMES = ['가', '나', '다'];
const shape = (prefs) => JSON.stringify([[...(prefs.favoritePeople || [])].sort((a, b) => a - b), (prefs.chatGroups || []).map((g) => [g.id, g.name, [...g.roomIds].sort((a, b) => a - b)]).sort((a, b) => (a[0] < b[0] ? -1 : 1))]);

async function run(seed, { down, restart, lose, wifi, popout, full }) {
  const r = rng(seed); const { s, mac, A, B } = world({ popout }); const devs = [A, B, mac('C')];
  for (const d of devs) d.as = (fn) => here.run(d, fn);
  for (const d of devs) await d.start();
  await A.set('favoritePeople', [1, 2, 3, 4, 5, 6]);
  await A.set('chatGroups', [{ id: 'all', name: '함께', roomIds: [1, 2, 3, 4, 5, 6] }]);
  await settle(20);
  if (full) for (const d of devs) d.full = true;
  // 바라는 답: 기기마다 자기 몫(번호 % 3)의 마지막 선택
  const people = new Set([1, 2, 3, 4, 5, 6]); const shared = new Set(people); const own = new Map();
  let edits = 2; const log = [];
  await Promise.all(devs.map((d, i) => d.as(async () => {
    const note = (text) => log.push(`${d.name}${text}`);
    for (let n = 0; n < 12; n += 1) {
      await settle(4 + r() * 12); // 화면을 다시 그린 뒤(2ms): 방금 지운 그룹을 옛 화면에서 고치면 바라는 답이 없어요
      d.slowPut = r() * 12; d.slowReply = r() * 12; d.slowGet = r() * 12; d.late = r() * 6;
      const x = r();
      if (down && x < 0.1) { if (r() < 0.5) { d.down = true; note('끊김'); } else { d.cut = true; note('안닿음'); } continue; }
      if (down && x < 0.26) { d.down = false; d.cut = false; d.offline = false; note('이음'); void d.app.load(); continue; }
      if (restart && x < 0.36) { note('다시켬'); void d.start(20); await settle(24); continue; } // 하던 저장의 답을 기다리지 않고 끔. 떠난 요청이 서버에 닿을 만큼은 지나서 켜짐
      if (lose && r() < 0.25) { d.loseReply = wifi ? () => { d.offline = true; d.cut = true; note('(인터넷 끊김)'); } : true; note('답잃음'); }
      const win = popout && r() < 0.4 ? d.pop : d.main; const see = win.screen(); // 사람은 그 창의 화면을 보고 고쳐요
      const id = 1 + i + 3 * Math.floor(r() * 4);
      const what = r(); const groups = see.chatGroups || []; edits += 1;
      if (what < 0.5) {
        const now = see.favoritePeople || []; const on = !now.includes(id);
        if (on) people.add(id); else people.delete(id);
        note(`${on ? '+' : '-'}${id}`);
        void d.set('favoritePeople', on ? [...now, id] : now.filter((y) => y !== id), win);
      } else if (what < 0.75) {
        const all = groups.find((g) => g.id === 'all'); const on = !all.roomIds.includes(id);
        if (on) shared.add(id); else shared.delete(id);
        note(`방${on ? '+' : '-'}${id}`);
        void d.set('chatGroups', groups.map((g) => (g === all ? { ...g, roomIds: on ? [...g.roomIds, id] : g.roomIds.filter((y) => y !== id) } : g)), win);
      } else {
        const mine = groups.find((g) => g.id.startsWith(`g${i}`)); const gid = mine?.id || `g${i}-${n}`; // 만들 때마다 새 번호(newGroupId 처럼)
        const name = NAMES[Math.floor(r() * 3)]; const act = r();
        if (!mine) { note(`그룹+${name}`); own.set(gid, { id: gid, name, roomIds: [id] }); void d.set('chatGroups', [...groups, own.get(gid)], win); } else if (act < 0.3) { note('그룹-'); own.delete(gid); void d.set('chatGroups', groups.filter((g) => g !== mine), win); } else {
          const next = act < 0.6 ? { ...mine, name } : { ...mine, roomIds: mine.roomIds.includes(id) ? mine.roomIds.filter((y) => y !== id) : [...mine.roomIds, id] };
          note(`그룹=${next.name}[${next.roomIds}]`); own.set(gid, next);
          void d.set('chatGroups', groups.map((g) => (g === mine ? next : g)), win);
        }
      }
    }
  })));
  await settle(80);
  for (const d of devs) Object.assign(d, { offline: false, loseReply: false, slowPut: 0, slowReply: 0, slowGet: 0, late: 0 });
  for (let k = 0; k < 3; k += 1) for (const d of devs) await d.as(d.back);
  await settle(40);
  const want = shape({ favoritePeople: [...people], chatGroups: [{ id: 'all', name: '함께', roomIds: [...shared] }, ...own.values()] });
  const got = [shape({ favoritePeople: s.db.favoritePeople.value, chatGroups: s.db.chatGroups.value }), ...devs.map((d) => shape(d.prefs)), ...devs.flatMap((d) => d.wins.map((w) => shape(w.screen())))];
  return { seed, want, got: [...new Set(got)], left: devs.flatMap((d) => d.dirty()), rate: s.puts.length / edits, log: log.join(' ') };
}

for (const [name, how] of [['답이 늦기만 함', {}], ['끊김·이어짐', { down: true }], ['끊김·저장 가운데 다시 켬', { down: true, restart: true }], ['끊김·답 잃음', { down: true, lose: true }], ['모두 섞음', { down: true, restart: true, lose: true }],
  ['저장된 뒤 인터넷이 끊겨 답 잃음', { down: true, lose: true, wifi: true }], ['별도 창', { popout: true }], ['별도 창·끊김·답 잃음', { popout: true, down: true, lose: true }], ['별도 창·저장소 가득', { popout: true, full: true }], ['별도 창·저장소 가득·끊김·답 잃음', { popout: true, full: true, down: true, lose: true }]]) {
  test(`세 Mac 마구 고치기: ${name}`, { timeout: 120e3 }, async (t) => {
    const out = await onFakeTime(() => Promise.all(Array.from({ length: RUNS }, (_, i) => run(i + 1, how))));
    const wrong = out.filter((x) => x.got.length !== 1 || x.got[0] !== x.want);
    const [split, left] = [out.filter((x) => x.got.length > 1).length, out.filter((x) => x.left.length).length];
    const most = Math.max(...out.map((x) => x.rate));
    t.diagnostic(`${RUNS}번, 틀림 ${wrong.length}, 서로 다름 ${split}, 못 올림이 남음 ${left}, 올린 횟수/고침 최대 ${most.toFixed(2)}`);
    const first = wrong.sort((a, b) => a.log.length - b.log.length)[0];
    assert.equal(wrong.length, 0, first && `씨앗 ${first.seed}\n바람 ${first.want}\n끝 ${first.got.join('\n   ')}\n${first.log}`);
    assert.deepEqual([split, left], [0, 0]);
    assert.ok(most <= 2, `고침마다 많아야 두 번(처음 한 번, 실패했으면 다시 이어질 때 한 번): ${most}`);
  });
}

// ---- 한 값(테마): 느린 인터넷으로 닿는 차례가 뒤섞이고 기기마다 시계가 달라도, 끝에는 사람이 마지막에 고른 것이 모두에 남아요
async function pick(seed, { down, lose, restart, popout, full, step = 1500, slow = 2000 }) {
  const r = rng(seed); const { s, mac, A, B } = world({ popout }); const devs = [A, B, mac('C')];
  s.now = () => here.exit(() => Date.now()); // 서버 시계는 어느 기기와도 달라요
  for (const d of devs) { d.as = (fn) => here.run(d, fn); d.clock = Math.round((r() - 0.5) * 7200e3); }
  for (const d of devs) await d.as(() => d.start());
  let n = 0; const next = () => { n += 1; return { mode: 'light', accent: 'custom', custom: `#${(0x100000 + n * 4099).toString(16)}` }; };
  let want = next(); await A.as(() => A.set('theme', want)); await settle(3000);
  const log = []; const from = Date.now(); const note = (d, text) => log.push(`${Date.now() - from}${d.name}${text}`);
  if (full) for (const d of devs) d.full = true;
  for (let k = 0; k < 14; k += 1) {
    await settle(30 + r() * step); const d = devs[Math.floor(r() * 3)];
    d.slowPut = r() * slow; d.slowReply = r() * 200; d.slowGet = r() * 200;
    const x = r();
    if (down && x < 0.12) { if (r() < 0.5) d.down = true; else d.cut = true; note(d, d.down ? '끊김' : '안닿음'); continue; }
    if (down && x < 0.3) { d.down = false; d.cut = false; note(d, '이음'); d.as(() => void d.app.load()); continue; }
    if (restart && x < 0.4) { note(d, '다시켬'); d.as(() => void d.start(20)); continue; }
    if (lose && r() < 0.25) { d.loseReply = true; note(d, '답잃음'); }
    const win = popout && r() < 0.5 ? d.pop : d.main;
    if (!d.wins.length) continue;
    want = next(); note(d, `${win === d.pop ? '별도' : ''}${want.custom}(${Math.round(d.slowPut)}ms)`); d.as(() => void d.set('theme', want, win));
  }
  await settle(slow + 4000);
  for (const d of devs) Object.assign(d, { loseReply: false, slowPut: 0, slowReply: 0, slowGet: 0 });
  for (let k = 0; k < 3; k += 1) for (const d of devs) await d.as(d.back);
  await settle(10e3); // 답을 잃어 이미 다시 가던 것까지
  const got = [...new Set([s.db.theme.value, ...devs.map((d) => d.prefs.theme), ...devs.flatMap((d) => d.wins.map((w) => w.screen().theme))].map((x) => x.custom))];
  return { seed, want: want.custom, got, left: devs.flatMap((d) => d.dirty()), log: log.join(' ') };
}

for (const [name, how] of [['늦게 닿음', {}], ['잇달아 고름', { step: 300 }], ['끊김·이어짐', { down: true }], ['끊김·다시 켬·답 잃음', { down: true, restart: true, lose: true }], ['별도 창·저장소 가득', { popout: true, full: true, step: 500 }]]) {
  test(`세 Mac 이 테마를 마구 고름: ${name}`, { timeout: 120e3 }, async (t) => {
    const out = await onFakeTime(async () => {
      const real = Date.now; Date.now = () => real() + (here.getStore()?.clock || 0);
      try { return await Promise.all(Array.from({ length: RUNS }, (_, i) => pick(i + 1, how))); } finally { Date.now = real; }
    });
    const wrong = out.filter((x) => x.got.length !== 1 || x.got[0] !== x.want).sort((a, b) => a.log.length - b.log.length);
    t.diagnostic(`${RUNS}번, 틀림 ${wrong.length}, 서로 다름 ${out.filter((x) => x.got.length > 1).length}`);
    assert.equal(wrong.length, 0, wrong[0] && `씨앗 ${wrong[0].seed}\n바람 ${wrong[0].want}\n끝 ${wrong[0].got}\n${wrong[0].log}`);
    assert.ok(!out.some((x) => x.left.length));
  });
}

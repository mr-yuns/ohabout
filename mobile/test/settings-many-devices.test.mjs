// 세 폰이 마구 고칠 때(Mac 은 app/test/settingsManyMacs.test.mjs 와 같은 시험): 실제 useSharedSettings 셋을 흉내 시계로 돌려요. 씨앗이 같으면 결과도 같아요.
// 기기마다 자기 몫의 번호만 켜고 끄니 바라는 답은 하나: 저마다 마지막으로 고른 대로.
import test from 'node:test';
import assert from 'node:assert/strict';
import { onFakeTime } from '../../app/test/support/fakeTime.mjs';
import { server } from './support/stage.mjs';
import { world } from './support/sharedPhones.mjs';

test.after(() => server.close());
const RUNS = Number(process.env.FUZZ_RUNS) || 25;
const rng = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const sorted = (list) => [...(list || [])].sort((a, b) => a - b).join();
const roomsOf = (groups) => sorted(groups?.find((g) => g.id === 'all')?.roomIds);

async function run(t, seed, { down, restart, lose }) {
  const r = rng(seed); const { s, A } = await world(t, { more: ['C'], wait });
  globalThis.IS_REACT_ACT_ENVIRONMENT = false; // 여러 폰이 겹쳐 움직이니 시험 도구(act)로 묶지 않고 앱처럼 그려요(치울 때 되돌림)
  const devs = Object.values(s.devs);
  const first = [1, 2, 3, 4, 5, 6];
  A.now.set('favoritePeople', first); A.now.set('chatGroups', [{ id: 'all', name: '함께', roomIds: first }]);
  await wait(60);
  const [people, rooms] = [new Set(first), new Set(first)]; const log = []; let edits = 2;
  await Promise.all(devs.map(async (d, i) => {
    const note = (text) => log.push(`${d.name}${text}`);
    for (let n = 0; n < 12; n += 1) {
      await wait(1 + r() * 14);
      d.slowPut = r() * 12; d.slowReply = r() * 12; d.slowGet = r() * 12; d.late = r() * 6;
      const x = r();
      if (down && x < 0.1) { if (r() < 0.5) { d.down = true; note('끊김'); } else { d.cut = true; note('안닿음'); } continue; }
      if (down && x < 0.26) { d.down = false; d.cut = false; note('이음'); for (const f of [...d.ears]) f({ type: 'hello' }); continue; }
      if (restart && x < 0.34) { note('다시켬'); d.runs += 1; d.plug(); await wait(20); d.again(); await wait(5); continue; }
      if (lose && r() < 0.25) { d.loseReply = true; note('답잃음'); }
      const id = 1 + i + 3 * Math.floor(r() * 4); const flip = (list) => (list.includes(id) ? list.filter((y) => y !== id) : [...list, id]);
      const [key, set] = r() < 0.6 ? ['favoritePeople', people] : ['chatGroups', rooms];
      const shown = d.now.values[key]; const now = key === 'chatGroups' ? shown.find((g) => g.id === 'all')?.roomIds : shown;
      if (!now) continue;
      if (now.includes(id)) set.delete(id); else set.add(id);
      edits += 1; note(`${key === 'chatGroups' ? '방' : ''}${now.includes(id) ? '-' : '+'}${id}`);
      d.now.set(key, key === 'chatGroups' ? shown.map((g) => (g.id === 'all' ? { ...g, roomIds: flip(now) } : g)) : flip(now));
    }
  }));
  await wait(100);
  for (const d of devs) Object.assign(d, { loseReply: false, slowPut: 0, slowReply: 0, slowGet: 0, late: 0 });
  for (let k = 0; k < 3; k += 1) for (const d of devs) await d.back();
  const want = `${sorted(people)} / ${sorted(rooms)}`;
  const got = [...new Set([`${sorted(s.db.favoritePeople.value)} / ${roomsOf(s.db.chatGroups.value)}`, ...devs.map((d) => `${sorted(d.now.values.favoritePeople)} / ${roomsOf(d.now.values.chatGroups)}`)])];
  return { seed, want, got, left: devs.some((d) => Object.keys(d.dirty()).length), rate: s.puts.length / edits, log: log.join(' ') };
}

test('세 폰 마구 고치기: 끊김·저장 가운데 다시 켬·답 잃음', { timeout: 240e3 }, async (t) => {
  for (const [name, how] of [['답이 늦기만 함', {}], ['끊김·이어짐', { down: true }], ['끊김·다시 켬', { down: true, restart: true }], ['끊김·답 잃음', { down: true, lose: true }], ['모두 섞음', { down: true, restart: true, lose: true }]]) {
    const out = [];
    for (let seed = 1; seed <= RUNS; seed += 1) {
      const ends = [];
      try {
        out.push(await onFakeTime(() => run({ after: (f) => ends.push(f) }, seed, how)));
      } finally { globalThis.IS_REACT_ACT_ENVIRONMENT = true; for (const f of ends) await f(); }
    }
    const wrong = out.filter((x) => x.got.length !== 1 || x.got[0] !== x.want).sort((a, b) => a.log.length - b.log.length);
    const most = Math.max(...out.map((x) => x.rate));
    t.diagnostic(`${name}: ${RUNS}번, 틀림 ${wrong.length}, 서로 다름 ${out.filter((x) => x.got.length > 1).length}, 올린 횟수/고침 최대 ${most.toFixed(2)}`);
    assert.equal(wrong.length, 0, wrong[0] && `${name} 씨앗 ${wrong[0].seed}\n바람 ${wrong[0].want}\n끝 ${wrong[0].got.join('\n   ')}\n${wrong[0].log}`);
    assert.ok(!out.some((x) => x.left) && most <= 2, `못 올림이 남았거나 너무 자주 올림: ${most}`);
  }
});

// ---- 한 값(테마): 느린 인터넷으로 닿는 차례가 뒤섞여도, 끝에는 사람이 마지막에 고른 것이 모두에 남아요(서버 시계는 폰과 한 시간까지 다름)
async function pick(t, seed, { down, restart, lose }) {
  const r = rng(seed); const { s, A } = await world(t, { more: ['C'], wait, skew: Math.round((r() - 0.5) * 7200e3) });
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;
  const devs = Object.values(s.devs); let n = 0; let want;
  const choose = (d) => { n += 1; want = `#${(0x100000 + n * 4099).toString(16)}`; d.now.set('theme', { mode: 'light', accent: 'custom', custom: want }); };
  choose(A); await wait(100); const log = [];
  for (let k = 0; k < 14; k += 1) {
    await wait(20 + r() * 120); const d = devs[Math.floor(r() * 3)]; const x = r();
    d.slowPut = r() * 200; d.slowReply = r() * 20; d.slowGet = r() * 20; d.late = r() * 6;
    if (down && x < 0.12) { if (r() < 0.5) d.down = true; else d.cut = true; log.push(`${d.name}끊김`); continue; }
    if (down && x < 0.3) { d.down = false; d.cut = false; log.push(`${d.name}이음`); for (const f of [...d.ears]) f({ type: 'hello' }); continue; }
    if (restart && x < 0.4) { log.push(`${d.name}다시켬`); d.runs += 1; d.plug(); await wait(20); d.again(); await wait(40); continue; }
    if (lose && r() < 0.25) { d.loseReply = true; log.push(`${d.name}답잃음`); }
    choose(d); log.push(`${d.name}${want}(${Math.round(d.slowPut)}ms)`);
  }
  await wait(500);
  for (const d of devs) Object.assign(d, { loseReply: false, slowPut: 0, slowReply: 0, slowGet: 0, late: 0 });
  for (let k = 0; k < 3; k += 1) for (const d of devs) await d.back();
  return { seed, want, got: [...new Set([s.db.theme.value.custom, ...devs.map((d) => d.now.values.theme.custom)])], left: devs.some((d) => Object.keys(d.dirty()).length), log: log.join(' ') };
}

test('세 폰이 테마를 마구 고름: 늦게 닿음·끊김·저장 가운데 다시 켬·답 잃음', { timeout: 240e3 }, async (t) => {
  for (const [name, how] of [['늦게 닿음', {}], ['끊김·이어짐', { down: true }], ['모두 섞음', { down: true, restart: true, lose: true }]]) {
    const out = [];
    for (let seed = 1; seed <= RUNS; seed += 1) {
      const ends = [];
      try { out.push(await onFakeTime(() => pick({ after: (f) => ends.push(f) }, seed, how))); } finally { globalThis.IS_REACT_ACT_ENVIRONMENT = true; for (const f of ends) await f(); }
    }
    const wrong = out.filter((x) => x.got.length !== 1 || x.got[0] !== x.want || x.left).sort((a, b) => a.log.length - b.log.length);
    t.diagnostic(`${name}: ${RUNS}번, 틀림 ${wrong.length}`);
    assert.equal(wrong.length, 0, wrong[0] && `${name} 씨앗 ${wrong[0].seed}\n바람 ${wrong[0].want}\n끝 ${wrong[0].got}\n${wrong[0].log}`);
  }
});

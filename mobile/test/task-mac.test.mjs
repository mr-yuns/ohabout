// 작업 화면은 그 작업을 만든 Mac 을 따라가요: 고른 Mac 이 저절로 바뀌어도 만든 Mac 하고만 이야기하고, 사람이 직접 고른 때만 그 Mac 을 봐요.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { RemoteAi } from '../src/bridge/remote.js';
import { ApprovalQueue, ScopeFeed } from '../src/ui/aiFeed.js';
import { AiDraft } from '../src/ui/aiDraft.js';
import { join, line, mac, sidOf } from './support/twoMacs.mjs';

const KEY = 'solo:claude:k1';
const solo = { kind: 'solo', key: KEY };
const room = { kind: 'room', roomId: 5 };
const turn = async () => { for (let i = 0; i < 12; i += 1) await new Promise((r) => { setImmediate(r); }); };
const home = () => mac('a', { device: 'MacBook', key: KEY, log: [line('a0', 'A의 말')] });

/** 작업(scope)을 연 화면의 기록. made: 연 자리가 아는, 만든 Mac */
async function view(macs, { scope = solo, made = '', picked = '', before = null, more } = {}) {
  const p = join(RemoteAi, macs, more); if (picked) p.remote.pickMac(sidOf(picked)); before?.(p);
  const heard = {}; const remote = made ? p.remote.forTask({ mac: sidOf(made) }) : p.remote;
  const feed = new ScopeFeed({ remote, scope, room: { on: (ev, fn) => { heard[ev] = fn; }, off() {} }, timers: { set() {}, clear() {} } });
  feed.start(); await turn();
  const look = async () => { await turn(); const s = feed.state; return [s.entries.map((e) => e.text), feed.remote.mac?.device || '꺼짐', s.stale, s.problem]; };
  return { ...p, feed, look, front: async () => { heard.foreground(); return look(); }, again: async () => { await feed.rewatch(); return look(); } };
}

test('만든 Mac 이 꺼져 고른 Mac 이 저절로 바뀌어도 다른 Mac 에 묻지 않고 Mac 이 꺼진 것과 같음. 켜지면 저절로 고른 Mac 이 그대로 다른 Mac 이어도 그 사이 쌓인 말까지 읽음', async () => {
  for (const made of ['', 'a']) for (const back of ['a', 'b']) {
    const [a, b] = [home(), mac('b')]; const v = await view([a, b], { made }); b.asked.length = 0;
    const off = [['A의 말'], '꺼짐', true, ''];
    v.power(a, false); assert.equal(v.remote.mac.sid, b.sid); assert.deepEqual(await v.look(), off);
    assert.deepEqual([await v.again(), await v.front(), await v.look()], [off, off, off], '20분마다 다시 지켜보기·앱을 다시 앞에: 옛 말이 최신처럼 보이지 않음');
    await assert.rejects(v.feed.send('이어서'), { code: 'offline' }); v.feed.drop(v.feed.state.entries.at(-1).id);
    a.on = true; a.log.push(line('a1', '쌓인 말')); v.status(back === 'a' ? [a, b] : [b, a]); assert.equal(v.remote.mac.sid, sidOf(back));
    const on = [['A의 말', '쌓인 말'], 'MacBook', false, '']; assert.deepEqual(await v.look(), on);
    v.event(b, 'entry', { scope: solo, entry: line('b9', 'B 의 말') }); v.event(a, 'entry', { scope: solo, entry: line('a2', '새 말') });
    assert.deepEqual((await v.look())[0], ['A의 말', '쌓인 말', '새 말'], '만든 Mac 의 소식만');
    for (let i = 0; i < 3; i += 1) { v.power(a, false); assert.equal((await v.look())[2], true); v.power(a, true); assert.equal((await v.look())[2], false); }
    assert.deepEqual([b.asked, v.feed.state.turns || 0], [[], 0]);
  }
});

test('이 작업의 요청은 모두 만든 Mac 으로(고른 Mac 이 저절로 다른 Mac 이 된 뒤에도)', async () => {
  const [a, b] = [home(), mac('b')]; const v = await view([a, b], { made: 'a' }); const r = v.feed.remote;
  v.status([b, a]); assert.equal(v.remote.mac.sid, b.sid); await turn(); v.ops(a); v.ops(b);
  for (const ask of [
    () => r.solo.list(), () => r.solo.history(KEY), () => r.solo.read(KEY), () => r.solo.pin(KEY, true), () => r.solo.rename(KEY, '새 이름'), () => r.solo.fork(KEY), () => r.solo.manage('delete', KEY),
    () => r.solo.send(KEY, '해 줘'), () => r.solo.stop(KEY), () => r.solo.watch(KEY), () => r.solo.unwatch(KEY), () => r.tasks.stop(solo, 't'), () => r.tasks.log(solo), () => r.turn.undo(solo, 'e'), () => r.wait.action(solo, 'now'),
    () => r.queue.steer(solo), () => r.queue.cancel(solo, 'q'), () => r.queue.dropFiles(['f']), () => r.review.list(solo, {}), () => r.review.diff(solo, {}), () => r.ai.image('r'), () => r.ai.sent({ key: KEY }),
    () => r.approvals.list(), () => r.approvals.respond(1, 'once', a.sid), () => r.info(), () => r.taskOptions(KEY), () => r.taskOptions(KEY, { mode: 'plan' }, { mac: a.sid }),
  ]) { await ask(); const ops = v.ops(a); assert.ok(ops.length, String(ask)); assert.deepEqual(v.ops(b), [], String(ask)); }
  assert.deepEqual((await r.solo.list()).map((x) => x.mac), [a.sid], '목록의 줄에는 그 작업이 있는 Mac');
});

test('화면을 연 뒤 다른 Mac 을 직접 고르면 바로 그 Mac 을 봄. 저절로 바뀐 뒤 그 Mac 을 골라도, 이미 고른 Mac 을 다시 눌러도 같음. 자동으로 되돌리면 만든 Mac', async () => {
  for (const how of ['켜진 채', '꺼진 뒤', '꺼져 없어진 뒤', '이미 고른 Mac']) {
    const [a, b] = [home(), mac('b')]; const v = await view([a, b], { made: 'a', picked: how === '이미 고른 Mac' ? 'b' : '' });
    assert.deepEqual(await v.look(), [['A의 말'], 'MacBook', false, ''], '열기 전에 고른 Mac 은 보지 않음');
    if (how.startsWith('꺼')) v.power(a, false); if (how === '꺼져 없어진 뒤') v.status([b]); await turn();
    v.remote.pickMac(b.sid); assert.deepEqual([v.feed.state.entries, v.feed.state.loading], [[], true], '바로 가리고 불러오는 모양');
    assert.deepEqual(await v.look(), [[], 'b', false, '작업을 찾지 못했어요.'], how);
    a.on = true; v.status([a, b]); v.remote.pickMac(null); assert.deepEqual(await v.look(), [['A의 말'], 'MacBook', false, '']);
  }
  // 알림이 다른 작업을 여느라 잠깐 바꾼 Mac 은 직접 고른 것이 아님
  const [a, b] = [home(), mac('b')]; const v = await view([a, b], { made: 'a' }); v.remote.pickMac(b.sid, { keep: false }); assert.equal(v.feed.remote.mac.sid, a.sid); v.remote.returnMac(); assert.equal((await v.look())[1], 'MacBook');
});

test('만든 Mac 을 모르면 고른 Mac 으로 시작하고, 거기서 읽히면 그 Mac 으로 정함. 이번에 본 적 없는 번호도 모르는 것', async () => {
  const [a, b] = [home(), mac('b')]; const v = await view([a, b], { made: 'f' });
  v.status([b, a]); assert.deepEqual(await v.look(), [['A의 말'], 'MacBook', false, '']);
  const w = await view([b, home()]); assert.deepEqual(await w.look(), [[], 'b', false, '작업을 찾지 못했어요.']);
  w.status([w.macs[1], b]); assert.deepEqual(await w.look(), [['A의 말'], 'MacBook', false, ''], '읽히기 전에는 고른 Mac 을 따라감');
});

test('만든 Mac 이 로그아웃해 없어지면 꺼진 것과 같고, 다시 로그인해 번호가 바뀌면 이어짐. 이름만 같은 다른 Mac 은 아님(채널 작업 공간도)', async () => {
  const again = (more = {}) => mac('c', { device: 'MacBook', id: 'dev-a', key: KEY, log: [line('a0', 'A의 말'), line('a1', '쌓인 말')], ...more });
  for (const other of ['MacBook', 'iMac']) {
    const [a, b] = [home(), mac('b', { device: other })]; const v = await view([a, b], { made: 'a' }); b.asked.length = 0;
    v.status([b]); assert.deepEqual([await v.look(), await v.front(), await v.again()], Array(3).fill([['A의 말'], '꺼짐', true, '']), other);
    v.status([b, again()]); assert.deepEqual(await v.look(), [['A의 말', '쌓인 말'], 'MacBook', false, '']); assert.deepEqual([b.asked.filter(([op]) => op !== 'info'), v.feed.state.turns || 0], [[], 0]); // info: 이름이 같으면 기기 번호만 물음
  }
  // 처음 나타난 같은 이름이 둘이면 기기 번호를 들을 때까지 알 수 없고, 하나여도 기기 번호가 다르면 다른 Mac
  const v = await view([home(), mac('b')], { made: 'a' }); v.status([v.macs[1], again(), mac('d', { device: 'MacBook' })]); assert.equal(v.feed.remote.mac, null); await turn(); assert.equal(v.feed.remote.mac.sid, sidOf('c'), '기기 번호로 가려짐');
  const w = await view([home(), mac('b')], { made: 'a' }); w.status([w.macs[1], again({ id: 'dev-new' })]); assert.deepEqual(await w.look(), [['A의 말'], '꺼짐', true, '']);
  const x = await view([home()], { scope: room }); x.status([again({ id: 'dev-new' })]); assert.deepEqual([await x.look(), x.feed.state.turns], [[['A의 말', '쌓인 말'], 'MacBook', false, ''], 1], '작업 공간은 앞 Mac 의 기록을 가리고 새로');
  // 채널 작업 공간: 고른 Mac 을 따라가되, 이름만 같은 다른 Mac 의 기록과 섞지 않음
  for (const same of [true, false]) {
    const [a, b] = [home(), mac('b', { device: 'MacBook', log: [line('b0', 'B의 말')] })]; const r = await view(same ? [a] : [a, b], { scope: room });
    r.status([same ? again() : b]); assert.deepEqual([await r.look(), r.feed.state.turns || 0], [[same ? ['A의 말', '쌓인 말'] : ['B의 말'], 'MacBook', false, ''], same ? 0 : 1]);
  }
});

test('이름이 같은 Mac 둘이 함께 로그아웃했다 돌아오면 기기 번호를 알게 된 때 바로 이어짐(목록이 한 번 더 오지 않아도, 고른 Mac 이 다른 Mac 이어도). 다른 기기면 그대로', async () => {
  const back = (id) => mac('c', { device: 'MacBook', id, key: KEY, log: [line('a0', 'A의 말'), line('a1', '쌓인 말')] });
  for (const others of [[], [mac('d')]]) for (const [id, want] of [['dev-a', [['A의 말', '쌓인 말'], 'MacBook', false, '']], ['dev-new', [['A의 말'], '꺼짐', true, '']]]) {
    const [a, b, c] = [home(), mac('b', { device: 'MacBook' }), back(id)]; const v = await view([a, b, ...others], { made: 'a' }); v.status([...others, a]); v.status(others); let told = 0; v.remote.on('macs', () => { told += 1; });
    v.status([...others, c]); assert.equal(v.feed.remote.mac, null, '이름만으로는 어느 쪽인지 모름'); assert.deepEqual(await v.look(), want, id); assert.equal(told, id === 'dev-a' ? 2 : 1);
    assert.deepEqual(c.asked.filter(([op]) => op === 'info').length, 1);
  }
});

test('옛 로그인이 꺼진 채 목록에 남아 있어도 기기 번호가 같은 켜진 Mac 으로 이어짐(작업·채널 작업 공간)', async () => {
  const again = (id = 'dev-a') => mac('c', { device: 'MacBook', id, key: KEY, log: [line('a0', 'A의 말'), line('a1', '쌓인 말')] });
  for (const others of [[], [mac('b')]]) {
    const [a, c] = [home(), again()]; const v = await view([a, ...others], { made: 'a' }); a.on = false; v.status([...others, c, a]); assert.equal(v.feed.remote.mac, null, '아직 같은 기기인지 모름');
    const on = [['A의 말', '쌓인 말'], 'MacBook', false, '']; assert.deepEqual(await v.look(), on); assert.deepEqual([v.feed.remote.mac.sid, v.feed.remote.aim, v.feed.state.turns || 0], [c.sid, 'MacBook', 0]);
    v.status([c, ...others]); assert.deepEqual(await v.look(), on, '옛 줄이 없어져도 그대로');
    v.status([c, a, ...others]); c.on = false; v.status(); assert.deepEqual((await v.look()).slice(1), ['꺼짐', true, '']); a.on = true; v.status(); assert.deepEqual([(await v.look())[2], v.feed.remote.mac.sid, v.feed.state.turns || 0], [false, a.sid, 0], '옛 번호가 다시 켜지면 그 번호로');
  }
  // 기기 번호가 다르거나 옛 번호가 켜져 있으면 그대로
  const [a, x] = [home(), again('dev-new')]; const w = await view([a], { made: 'a' }); a.on = false; w.status([x, a]); assert.deepEqual([(await w.look())[1], w.remote.sameMac(a.sid)], ['꺼짐', a.sid]);
  const [y, c] = [home(), again()]; const u = await view([c, y], { made: 'a' }); await u.remote.info(); assert.deepEqual([u.remote.sameMac(y.sid), u.remote.sameMac(c.sid)], [y.sid, c.sid]);
  const [d, e] = [home(), again()]; const r = await view([d], { scope: room }); d.on = false; r.status([e, d]); assert.deepEqual(await r.look(), [['A의 말', '쌓인 말'], 'MacBook', false, '']);
  // 이어진 뒤 이름을 바꿔도 그대로
  const [f, g] = [home(), again()]; const n = await view([f], { made: 'a' }); f.on = false; n.status([g, f]); await turn(); g.device = '새 이름'; n.status(); assert.deepEqual([n.feed.remote.mac?.sid, n.feed.remote.aim], [g.sid, '새 이름']);
});

test('직접 고른 Mac 이 옛 로그인으로 꺼진 채 남아 있어도 같은 기기의 새 번호로 이어 고르고 적어 둠. 다른 기기면 고른 채로', async () => {
  for (const together of [false, true]) for (const same of [true, false]) { // together: 함께 켜진 적이 있으면 다시 로그인한 것이 아니라 다른 Mac
    const [a, b, c] = [home(), mac('b'), mac('c', { device: 'MacBook', id: same ? 'dev-a' : 'dev-new' })]; const p = join(RemoteAi, [a, b]); await p.remote.info();
    if (together) { p.status([a, b, c]); await turn(); } let kept = null; p.remote.pickStore = { get: () => kept, set: (x) => { kept = x; } };
    p.remote.pickMac(a.sid); const { picks, macGen: gen } = p.remote; a.on = false; p.status([c, b, a]); await turn();
    assert.deepEqual([p.remote.picked, p.remote.mac?.sid, kept.sid, p.remote.macGen > gen], same && !together ? [c.sid, c.sid, c.sid, true] : [a.sid, undefined, a.sid, false], `${together} ${same}`); assert.equal(p.remote.picks, picks, '사람이 고른 것이 아님');
    const o = { a: a.asked.length, b: b.asked.length }; p.status(); p.status(); await turn(); assert.deepEqual([a.asked.length, b.asked.length, c.asked.length], [o.a, o.b, 1], '기기 번호는 한 번만 물음');
  }
});

test('기기 번호가 같은 다른 Mac(자료를 통째로 옮긴 것)이 함께 켜져 있던 적이 있으면 꺼져도 그 Mac 으로 보내지 않음: 보내기·멈추기·승인 답·승인 방식', async () => {
  for (const device of ['Mac mini', 'MacBook']) for (const known of [true, false]) {
    const [a, b] = [home(), mac('b', { device, id: 'dev-a', key: KEY, log: [line('b0', 'B의 말')] })]; const v = await view([a, b], { made: 'a' }); const own = v.feed.remote; if (known) await v.remote.forTask({ mac: b.sid }).info();
    v.power(a, false); await turn(); assert.deepEqual([await v.look(), own.aim], [[['A의 말'], '꺼짐', true, ''], 'MacBook'], `${device} ${known}`); b.asked.length = 0;
    for (const go of [() => own.solo.send(KEY, '해 줘'), () => own.solo.stop(KEY), () => own.approvals.respond({ id: 1 }, 'once'), () => own.taskOptions(KEY, { mode: 'plan' })]) await assert.rejects(go(), { code: 'offline' });
    v.status([b]); await turn(); assert.equal(own.mac, null, '목록에서 없어져도'); if (!known && device !== 'MacBook') continue; v.status([b, mac('c', { device: 'MacBook', id: 'dev-a', key: KEY })]); await turn(); assert.equal(own.mac, null, '그 기기 번호의 다른 번호로도'); assert.deepEqual(b.asked, []);
  }
  // 함께 켜져 있던 이름이 같은 Mac 이 기기 번호를 답하기 전에 꺼지고 새 번호로 켜짐
  for (const early of [false, true]) {
    const [a, b, c] = [home(), ...['b', 'c'].map((n) => mac(n, { device: 'MacBook', id: 'dev-a', key: KEY }))]; const p = join(RemoteAi, [a, b]); const own = p.remote.forTask({ mac: a.sid });
    if (early) p.power(b, false); await own.info(); await turn(); a.on = false; p.status([c, a]); await turn(); assert.equal(own.mac, null, `${early}`); assert.equal(b.asked.length, early ? 0 : 1);
  }
  // 이름만 같은 다른 기기였음을 새 번호로 알게 되면 막지 않음
  const [d, x, x2, d2] = [home(), ...[['b', 'dev-b'], ['e', 'dev-b'], ['f', 'dev-a']].map(([n, id]) => mac(n, { device: 'MacBook', id, key: KEY }))]; const q = join(RemoteAi, [d, x]); const mine = q.remote.forTask({ mac: d.sid });
  q.power(x, false); await mine.info(); q.status([d, x2]); await turn(); d.on = false; q.status([d2, x2, d]); await turn(); assert.equal(mine.mac?.sid, d2.sid);
  const [a, b] = [home(), mac('b', { device: 'Mac mini', id: 'dev-a', key: KEY })]; const v = await view([a], { made: 'a' }); a.on = false; v.status([b, a]); await v.remote.info(); await turn(); assert.equal(v.feed.remote.mac, null, '함께 켜진 적이 없어도 이름이 다르면 다른 Mac');
});

test('이어 본 뒤에 둘이 함께 켜지면 원래 Mac 의 기록과 고른 Mac 으로 돌아오고, 다시 꺼져도 잇지 않음', async () => {
  const [a, b] = [home(), mac('b', { device: 'MacBook', id: 'dev-a', key: KEY, log: [line('b0', 'B의 말')] })]; let kept = null; const v = await view([a], { made: 'a', more: { pickStore: { get: () => kept, set: (x) => { kept = x; } } } });
  v.remote.pickMac(a.sid); a.on = false; v.status([b, a]); await turn(); assert.deepEqual([v.feed.remote.mac.sid, v.remote.picked, kept.sid], [b.sid, b.sid, b.sid], '이름과 기기 번호만으로는 다시 로그인한 것과 같음');
  a.on = true; v.status(); assert.deepEqual(await v.look(), [['A의 말'], 'MacBook', false, '']); assert.deepEqual([v.feed.remote.mac.sid, v.remote.picked, kept.sid], [a.sid, a.sid, a.sid]);
  v.power(a, false); await turn(); assert.deepEqual([v.feed.remote.mac, v.remote.mac, v.remote.picked], [null, null, a.sid]); assert.equal((await v.look())[0].join(), 'A의 말');
  v.remote.pickMac(b.sid); assert.equal(v.feed.remote.mac.sid, b.sid); v.power(a, true); await turn(); assert.deepEqual([v.remote.picked, v.feed.remote.mac.sid], [b.sid, b.sid], '직접 고른 것은 그대로');
});

test('두 Mac 이 함께 쓰는 기기 번호는 적어 두어 앱을 껐다 켠 뒤에도 잇지 않고, 로그아웃하면 잊음', async () => {
  const pair = () => { const both = [home(), mac('b', { device: 'MacBook', id: 'dev-a', key: KEY })]; both[1].on = false; return both; };
  let kept = null; const more = { twinStore: { get: () => kept, set: (x) => { kept = x; } } };
  const swap = async (v, [a, b]) => { a.on = false; b.on = true; v.status([a, b]); await turn(); return v.feed.remote.mac?.sid; };
  let both = pair(); let v = await view(both, { made: 'a', more }); assert.equal(await swap(v, both), undefined, '이미 목록에 있던 것은 다른 Mac'); both = pair(); v = await view([both[0]], { made: 'a', more }); assert.equal(await swap(v, both), both[1].sid, '나중에 나타났고 함께 켜진 적이 없으면 다시 로그인한 것으로 봄'); assert.equal(kept, null);
  v.power(both[0], true); await turn(); assert.deepEqual(kept, ['dev-a']);
  both = pair(); v = await view(both, { made: 'a', more }); assert.equal(await swap(v, both), undefined, '껐다 켠 뒤');
  kept = null; v.remote.reset(); both = pair(); v.status([both[0]]); await v.remote.info(); const own = v.remote.forTask({ mac: both[0].sid }); await swap(v, both); assert.equal(own.mac?.sid, both[1].sid, '로그아웃 뒤');
  // 고른 Mac 을 옮긴 뒤 앱을 껐다 켰어도 원래 고른 것이 다시 켜지면 돌아감
  let pick = null; const picks = { pickStore: { get: () => pick, set: (x) => { pick = x; } } }; both = pair(); v = await view([both[0]], { more: picks }); v.remote.pickMac(both[0].sid); await swap(v, both); assert.equal(pick.sid, both[1].sid);
  pick = JSON.parse(JSON.stringify(pick)); v = await view([both[1]], { more: picks }); assert.equal(v.remote.picked, both[1].sid); both[0].on = false; v.status(both); await turn(); assert.equal(v.remote.mac?.sid, both[1].sid, '옛 줄이 꺼진 채 남아 있으면 옮긴 그대로'); both[0].on = true; v.status(both); assert.deepEqual([v.remote.picked, pick.sid], [both[0].sid, both[0].sid]);
});

test('인사 없이 끊긴 옛 연결이 켜진 것으로 남은 사이 다시 로그인한 것은 두 대로 적지 않음: 답이 없던 옛 번호가 꺼지면 이어지고, 그 뒤 로그아웃·로그인을 세 번 해도 이어짐', async () => {
  const at = (c) => mac(c, { device: 'MacBook', id: 'dev-a', key: KEY });
  for (const stay of [true, false]) for (const [ms, joined] of [[12e3, true], [1e3, false]]) for (const cut of [false, true]) { // cut: 폰의 연결도 그사이 끊겼다 붙음
    let [now, kept, pick] = [Date.now(), null, null]; const more = { now: () => now, twinStore: { get: () => kept, set: (x) => { kept = x; } }, pickStore: { get: () => pick, set: (x) => { pick = x; } } };
    const [a, c] = [home(), at('c')]; const v = await view([a], { made: 'a', more }); v.remote.pickMac(a.sid);
    a.dead = true; v.status([c, a]); await turn(); assert.equal(v.feed.remote.mac.sid, a.sid); now += ms; if (cut) { v.status(); await turn(); v.remote.disconnected(); }
    a.on = false; v.status(stay ? [c, a] : [c]); await turn(); const say = `${stay} ${ms} ${cut}`;
    assert.deepEqual([v.feed.remote.mac?.sid, kept], [joined ? c.sid : undefined, null], say); if (joined) assert.deepEqual([v.remote.picked, pick.sid], [c.sid, c.sid], say);
    for (const again of [false, true]) { // again: 앱을 껐다 켠 뒤마다
      let on = c; c.on = true; let w = v; if (!again && !joined) continue; if (!again) v.status([c]);
      for (const n of ['d', 'e', 'f']) {
        if (again) w = await view([on], { made: on.c, more }); w.remote.pickMac(on.sid); on.on = false; w.status([]); await turn(); on = at(n); w.status([on]); await turn();
        assert.deepEqual([w.feed.remote.mac?.sid, w.remote.picked, w.remote.mac?.sid, kept], [on.sid, on.sid, on.sid, null], `${say} ${again} ${n}`);
      }
    }
  }
});

test('이름과 기기 번호가 같은 다른 Mac 이 이미 목록에 있으면, 원래 Mac 이 잠들어 답 없이 꺼져도 그쪽으로 보내지 않음', async () => {
  for (const cut of [false, true]) {
    let now = Date.now(); const [a, b] = [home(), mac('b', { device: 'MacBook', id: 'dev-a', key: KEY })]; b.on = false;
    const v = await view([a, b], { made: 'a', more: { now: () => now } }); v.remote.pickMac(a.sid);
    a.dead = true; b.on = true; v.status(); await turn(); now += 12e3; if (cut) { v.status(); await turn(); v.remote.disconnected(); }
    a.on = false; v.status(); await turn();
    assert.deepEqual([v.feed.remote.mac?.sid, v.remote.picked], [undefined, a.sid], `${cut}`);
  }
});

test('겹친 동안 두 번호가 모두 답했을 때만 두 대로 적음', async () => {
  for (const [dead, want] of [[false, ['dev-a']], [true, null]]) for (const first of [true, false]) {
    let kept = null; const [a, b] = [home(), mac('b', { device: 'MacBook', id: 'dev-a', key: KEY })]; const v = await view(first ? [a] : [a, b], { made: 'a', more: { twinStore: { get: () => kept, set: (x) => { kept = x; } } } });
    if (!first) { if (dead) continue; } else { a.dead = dead; v.status([b, a]); } await turn(); assert.deepEqual(kept, want, `${dead} ${first}`); const n = a.asked.filter(([op]) => op === 'info').length; if (!dead) { v.status(); await turn(); assert.equal(a.asked.filter(([op]) => op === 'info').length, n, '답을 들었으면 더 묻지 않음'); }
  }
});

test('다시 로그인 → 이름 바꾸기 → 또 로그인해도 이어짐', async () => {
  for (const by of [false, true]) {
    const [a, c, d] = [home(), mac('c', { device: 'MacBook', id: 'dev-a', key: KEY }), mac('d', { device: '새 이름', id: 'dev-a', key: KEY })]; const v = await view([a], { made: 'a' }); if (by) v.remote.pickMac(a.sid);
    a.on = false; v.status([]); v.status([c]); await turn(); c.device = '새 이름'; v.status(); await turn(); c.on = false; v.status([]); v.status([d]); await turn(); assert.deepEqual([v.feed.remote.mac?.sid, v.remote.mac?.sid, v.feed.remote.aim], [d.sid, d.sid, '새 이름'], `${by}`);
  }
});

test('이름만 보고 옮긴 고른 Mac 이 다른 기기로 밝혀지면 그 Mac 을 고른 채로 두지 않음. 답이 없던 것은 그때 함께 켜져 있던 짝에만 침', async () => {
  // 고른 A 가 로그아웃한 사이, 옛 줄이 꺼진 채 남은 다른 B 가 새 번호로 켜짐
  const [a, b, b2] = [home(), ...['b', 'e'].map((n) => mac(n, { device: 'MacBook', id: 'dev-b', key: KEY }))]; const v = await view([a, b], { made: 'a' }); await turn(); v.remote.pickMac(a.sid);
  b.on = false; v.status(); a.on = false; v.status([b]); v.status([b2, b]); await turn(); assert.deepEqual([v.remote.picked, v.feed.remote.mac], [null, null]);
  // 기기 번호가 같은 두 대 중 B 가 답하기 전에 A 가 꺼졌고, 뒤에 B 만 인사 없이 끊겼다 다시 로그인함
  let now = Date.now(); const [c, d, d2, c2] = [home(), ...['b', 'e', 'f'].map((n) => mac(n, { device: 'MacBook', id: 'dev-a', key: KEY }))]; const p = join(RemoteAi, [c, d], { now: () => now }); const own = p.remote.forTask({ mac: c.sid });
  await own.info(); p.power(c, false); await turn(); d.dead = true; p.status([c, d2, d]); await turn(); now += 12e3; p.status(); await turn(); assert.equal(own.mac, null);
  d.on = false; p.status(); await turn(); assert.equal(own.mac, null); c2.on = true; p.status([c2, d2]); await turn(); assert.equal(own.mac, null);
});

test('새 번호가 기기 번호를 답하기 전에 끊겼다 바로 붙어도 다시 물어 이어짐', async () => {
  const [a, c] = [home(), mac('c', { device: 'MacBook', id: 'dev-a', key: KEY })]; const v = await view([a], { made: 'a' }); a.on = false; v.status([c, a]); v.power(c, false); await turn(); v.power(c, true); await turn();
  assert.equal(v.feed.remote.mac?.sid, c.sid); assert.equal(c.asked.filter(([op]) => op === 'info').length, 2);
});

test('작업 화면의 고른 Mac(띠·Mac 시트): 연 뒤 직접 고른 것, 아니면 이 작업의 Mac. 만든 Mac 을 모르면 지금 고른 것', async () => {
  const [a, b, c] = [home(), mac('b'), mac('c')]; const p = join(RemoteAi, [a, b, c]); p.remote.pickMac(b.sid); const own = p.remote.forTask({ mac: a.sid }); const unknown = p.remote.forTask({ mac: sidOf('f') });
  assert.deepEqual([own.picked, unknown.picked], [a.sid, b.sid]); a.on = false; b.on = false; p.status(); assert.deepEqual([own.picked, own.aim, unknown.picked], [a.sid, 'MacBook', b.sid]);
  p.status([b, c]); assert.deepEqual([own.picked, own.aim], [a.sid, 'MacBook'], '목록에서 없어져도'); p.status([a, b, c]);
  p.remote.pickMac(c.sid, { keep: false }); assert.equal(own.picked, a.sid, '알림이 잠깐 바꾼 것은 아님'); p.remote.returnMac();
  p.remote.pickMac(c.sid); assert.deepEqual([own.picked, own.mac.sid], [c.sid, c.sid]); p.remote.pickMac(null); assert.deepEqual([own.picked, unknown.picked], [a.sid, null]);
});

test('고른 Mac 이 없어졌을 때도 앞서 본 같은 이름의 Mac 을 그 Mac 으로 보지 않음', () => {
  for (const [again, want] of [[false, null], [true, sidOf('c')]]) {
    const [a, b] = [home(), mac('b', { device: 'MacBook' })]; b.on = false; const p = join(RemoteAi, [a, b]); p.remote.pickMac(a.sid); b.on = true; p.status(again ? [b, mac('c', { device: 'MacBook' })] : [b]); assert.equal(p.remote.picked, want);
  }
});

test('다른 Mac 을 고른 채로도 이 작업의 승인은 만든 Mac 의 것만: 듣고, 답하고, 전체 목록에는 섞지 않음', async () => {
  const [a, b] = [home(), mac('b')]; const v = await view([a, b], { made: 'a' }); v.status([b, a]); const ask = (id) => ({ approval: { id, ai: 'claude', kind: 'tool', scope: solo, canRespond: true } });
  const [all, own] = [v.remote, v.feed.remote].map((remote) => { const q = new ApprovalQueue({ remote }); q.start(); return q; }); await turn();
  v.event(a, 'approval', ask(3)); v.event(b, 'approval', ask(4)); const ids = (q) => q.state.list.map((x) => x.id); assert.deepEqual([ids(all), ids(own)], [[4], [3]]);
  v.ops(a); v.ops(b); await own.respond(own.state.list[0], 'once'); assert.deepEqual([v.ops(a), v.ops(b), ids(own)], [['approval.respond'], [], []]);
  v.event(a, 'approval', ask(5)); v.event(b, 'approval_closed', { id: 5 }); assert.deepEqual(ids(own), [5]); v.event(a, 'approval_closed', { id: 5 }); assert.deepEqual([ids(own), ids(all)], [[], [4]]);
  own.stop(); v.event(a, 'approval', ask(6)); assert.deepEqual(ids(own), []); all.stop();
});

test('보낸 뒤 만든 Mac 이 꺼졌다 켜져도 ↻ 는 만든 Mac 으로. 동의를 받는 사이 고른 Mac 만 바뀌면 그대로 감', async () => {
  const [a, b] = [home(), mac('b')]; const v = await view([a, b], { made: 'a' }); const own = new AiDraft('solo:k'); own.follow(v.feed); const c = { body: '이어서', typed: '이어서', list: [], img: null };
  const say = async () => { const tag = own.asking({ ...c, mac: v.feed.remote.mac?.sid }); try { await v.feed.send(c.body, null, tag); own.received(tag); return 'sent'; } catch { return own.bounced(tag, { failedCode: 'x' }); } };
  v.remote.authorizeAi = async () => { v.status([b, a]); await turn(); return true; };
  assert.equal(await say(), 'sent'); assert.deepEqual([a.log.at(-1).text, b.log], ['이어서', []]);
});

test('다른 Mac 을 골라 보내다 답을 놓치고 자동으로 되돌리면, 만든 Mac 을 직접 고른 것으로 보지 않아 바로 다시 보내게 열지 않음. 직접 고르면 엶', async () => {
  for (const hand of [false, true]) {
    const [a, b] = [home(), mac('b')]; const v = await view([a, b], { made: 'a' }); const own = new AiDraft('solo:k'); own.follow(v.feed); v.remote.pickMac(b.sid); await turn();
    const tag = own.asking({ body: '계속', typed: '계속', mac: b.sid }); assert.equal(own.bounced(tag, { failedCode: 'timeout' }), 'wait'); b.on = false; v.status(); v.remote.pickMac(hand ? a.sid : null); await v.feed.load(); await turn();
    assert.deepEqual([v.feed.remote.mac.sid, !!own.failed[0].back], [a.sid, !hand]);
  }
});

test('보낸 Mac 이 목록에서 없어져도 다른 Mac 의 같은 글을 간 것으로 보지 않음. 같은 기기가 다시 로그인했으면 알아봄(껐다 켠 뒤에도, 옛 로그인이 목록에 남아도)', async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 24) });
  try {
    for (const [relaunch, stay] of [[false, false], [false, true], [true, false]]) for (const same of [true, false]) { // stay: 옛 로그인이 꺼진 채 목록에 남음
      const [a, b] = [mac('a', { device: 'MacBook', numbered: false }), mac('b', { device: same ? 'iMac' : 'MacBook', numbered: false })];
      let v = await view([a, b], { scope: room }); let own = new AiDraft('room:5'); let kept = null; const store = { attach: (_s, x) => { store.read = x.read; return kept; }, touch() {} };
      own.keepIn(store, 'room:5'); own.follow(v.feed); await v.feed.load();
      const tag = own.asking({ body: '계속', typed: '계속', mac: a.sid }); own.set('text', '다음'); assert.equal(own.bounced(tag, { failedCode: 'timeout' }), 'wait');
      const c = mac('c', { device: 'MacBook', id: 'dev-a', numbered: false }); const to = same ? c : b; to.log.push({ ...line('x', '계속', 'me'), at: new Date(Date.now() + 1000).toISOString() });
      if (relaunch) { kept = JSON.parse(JSON.stringify(store.read())); v = await view([to], { scope: room }); own = new AiDraft('room:5'); own.keepIn(store, 'room:5'); own.follow(v.feed); await v.feed.load(); } else { a.on = false; v.status(stay ? [to, a] : [to]); }
      await turn(); assert.equal(own.failed.length, same ? 0 : 1, `${relaunch ? '껐다 켠 뒤 ' : ''}${stay ? '옛 줄이 남고 ' : ''}${same ? '같은 기기' : '다른 Mac'}`);
    }
  } finally { mock.timers.reset(); }
});

test('다른 탭에 둔 동안 다른 화면에서 고른 Mac 은 작업이 따라가지 않고, 이 화면에서 고른 것은 다녀와도 그대로', () => {
  const [a, b, c] = [home(), mac('b'), mac('c')]; const p = join(RemoteAi, [a, b, c]); const own = p.remote.forTask({ mac: a.sid });
  own.rest(true); p.remote.pickMac(b.sid); assert.equal(own.mac.sid, a.sid);
  own.rest(false); assert.deepEqual([own.mac.sid, own.picked, own.byHand], [a.sid, a.sid, false]);
  own.pickMac(c.sid); assert.deepEqual([own.mac.sid, own.byHand], [c.sid, true]);
  own.rest(true); p.remote.pickMac(b.sid); own.rest(false); assert.deepEqual([own.mac.sid, own.byHand], [c.sid, true]);
  own.pickMac(null); assert.equal(own.mac.sid, a.sid, '자동이면 다시 만든 Mac');
  own.pickMac(c.sid); own.rest(true); own.rest(false); assert.equal(own.mac.sid, c.sid);
  p.remote.onMessage({ type: 'mac_status', macs: p.remote.macs.filter((m) => m.sid !== c.sid) });
  assert.equal(own.mac?.sid, a.sid, '고른 Mac 이 로그아웃해 없어지면 만든 Mac 으로');
});

// 기록 읽기가 겹칠 때(위로 올려 옛 쪽을 받음, 다른 Mac 을 고름)도 대화의 차례와 주인이 그대로인지. 답이 오는 때를 손으로 정하는 흉내 낸 Mac 둘로 봐요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ScopeFeed } from '../src/ui/aiFeed.js';

const scope = { kind: 'room', roomId: 5 };
const turn = async () => { for (let i = 0; i < 6; i += 1) await new Promise((r) => { setImmediate(r); }); };
const rows = (w, from, to) => Array.from({ length: to - from }, (_, i) => ({ id: `${w}${from + i}`, type: (from + i) % 2 ? 'ai' : 'me', text: `${w}${from + i}`, at: new Date(Date.UTC(2026, 11, 24, 0, from + i)).toISOString() }));
const ids = (w, from, to) => rows(w, from, to).map((e) => e.id);

/** logs: Mac 마다의 기록(한 쪽 30줄). hold: 켜면 기록 답을 waiting 에 붙잡아 두고 go(이름) 로 하나씩 보냄. n: 읽은 차례 */
function two(logs, { on = true } = {}) {
  const subs = new Map(); const waiting = [];
  const remote = {
    mac: { sid: 'A' }, macGen: 1, hold: false,
    on: (ev, fn) => subs.set(ev, fn), off: (ev) => subs.delete(ev),
    room: {
      watch: async () => remote.watching ? new Promise((ok) => { waiting.push({ name: `${remote.mac.sid} 지금 모습`, ok: () => ok({ live: null, queued: 0, asked: ['번호'], recent: [{ id: 'r', type: 'me', text: 'r', at: new Date().toISOString() }] }) }); }) : ({ live: null, queued: 0, asked: [], ...(remote.recent ? { recent: remote.recent } : {}) }), unwatch: async () => {},
      log: (_id, cursor) => {
        const sid = remote.mac.sid; const all = logs[sid]; const end = cursor ?? all.length; const start = Math.max(0, end - 30);
        const page = { entries: all.slice(start, end), cursor: start || null };
        if (!remote.hold) return Promise.resolve(page);
        return new Promise((ok, no) => { waiting.push({ name: `${sid}${cursor == null ? '' : ' 옛 쪽'}`, ok: () => ok(page), no: () => no(Object.assign(new Error('안 됨'), { code: 'timeout' })) }); });
      },
    },
  };
  const feed = new ScopeFeed({ remote, scope, timers: { set() {}, clear() {} } });
  if (on) feed.start();
  return {
    feed, remote, waiting: () => waiting.map((x) => x.name),
    go: async (name, how = 'ok') => { const i = waiting.findIndex((x) => x.name === name); assert.ok(i >= 0, `${name} 을 기다리는 중: ${waiting.map((x) => x.name)}`); waiting.splice(i, 1)[0][how](); await turn(); },
    pick: async (sid) => { remote.mac = { sid }; remote.macGen += 1; subs.get('macs')?.(); await turn(); },
    tell: (entry, mac) => subs.get('entry')({ scope, entry, ...(mac ? { mac } : {}) }), news: (ev, data, mac) => subs.get(ev)({ scope, ...data, mac }),
    seen: () => feed.state.entries.map((e) => e.id),
  };
}

test('앱으로 돌아와 다시 읽는 사이 위로 올려 받은 옛 쪽은 위에 남음(어느 답이 먼저 오든, 그사이 새 줄이 오든)', async () => {
  for (const first of ['A', 'A 옛 쪽']) for (const fresh of [false, true]) {
    const logs = { A: rows('a', 0, 80) }; const p = two(logs); await turn();
    assert.deepEqual(p.seen(), ids('a', 50, 80));
    p.remote.hold = true; const run = p.feed.load(); const older = p.feed.loadOlder(); await turn();
    if (fresh) p.tell(rows('a', 80, 81)[0]);
    await p.go(first); await p.go(first === 'A' ? 'A 옛 쪽' : 'A'); await run;
    assert.equal(await older, true);
    assert.deepEqual([p.seen(), p.feed.state.cursor], [ids('a', 20, fresh ? 81 : 80), 20], `${first} 먼저, 새 줄 ${fresh}`);
    p.remote.hold = false; await p.feed.load(); assert.deepEqual(p.seen(), ids('a', 20, fresh ? 81 : 80), '다시 읽어도 그대로');
  }
});

test('옛 쪽을 받는 중에 앱으로 돌아와도 같음', async () => {
  const p = two({ A: rows('a', 0, 80) }); await turn();
  p.remote.hold = true; const older = p.feed.loadOlder(); await turn(); const run = p.feed.load(); await turn();
  await p.go('A 옛 쪽'); await p.go('A'); await Promise.all([older, run]);
  assert.deepEqual(p.seen(), ids('a', 20, 80));
});

test('읽는 사이 다른 Mac 을 고르면 앞 Mac 의 기록은 버리고, 앞 Mac 을 다시 고르면 그 대화가 제대로 나옴', async () => {
  for (const first of ['A', 'B']) {
    const p = two({ A: rows('a', 0, 40), B: rows('b', 0, 40) }, { on: false });
    p.remote.hold = true; p.feed.start(); await turn();
    await p.pick('B'); assert.deepEqual(p.waiting(), ['A', 'B']);
    await p.go(first); await p.go(first === 'A' ? 'B' : 'A');
    assert.deepEqual([p.seen(), p.feed.state.cursor, p.feed.state.problem, p.feed.state.loading], [ids('b', 10, 40), 10, '', false], `${first} 먼저`);
    assert.equal(p.feed.read.mac, 'B', '확인하는 일도 지금 Mac 의 읽기로');
    await p.pick('A'); await p.go('A');
    assert.deepEqual([p.seen(), p.feed.state.cursor], [ids('a', 10, 40), 10]);
    p.remote.hold = false; assert.equal(await p.feed.loadOlder(), true); assert.deepEqual(p.seen(), ids('a', 0, 40));
  }
});

test('앞 Mac 으로 되돌아온 뒤 처음 읽기와 새 읽기의 답이 뒤섞여 와도 차례가 맞음', async () => {
  for (const order of [['A', 'B', 'A'], ['B', 'A', 'A'], ['A', 'A', 'B']]) {
    const logs = { A: rows('a', 0, 40), B: rows('b', 0, 5) }; const p = two(logs, { on: false });
    p.remote.hold = true; p.feed.start(); await turn(); await p.pick('B');
    logs.A = rows('a', 0, 45); await p.pick('A'); assert.deepEqual(p.waiting(), ['A', 'B', 'A']);
    for (const name of order) await p.go(name);
    const list = p.seen(); assert.deepEqual([list.at(-1), list.some((x) => x[0] === 'b')], ['a44', false]);
    assert.deepEqual(list, ids('a', Number(list[0].slice(1)), 45), order.join());
  }
});

test('앞 Mac 의 읽기가 늦게 실패해도 지금 Mac 의 화면에 까닭을 보이지 않음', async () => {
  const p = two({ A: rows('a', 0, 5), B: rows('b', 0, 5) }, { on: false });
  p.remote.hold = true; p.feed.start(); await turn(); await p.pick('B'); await p.go('A', 'no');
  assert.deepEqual([p.feed.state.problem, p.feed.state.loading], ['', true], '아직 읽는 중');
  await p.go('B'); assert.deepEqual([p.seen(), p.feed.state.problem, p.feed.state.loading], [ids('b', 0, 5), '', false]);
});

test('옛 쪽을 청한 뒤 다른 Mac 을 고르면 그 쪽은 버리고, 새 Mac 을 읽기 전에는 앞 Mac 의 자리로 옛 쪽을 청하지 않음', async () => {
  for (const last of ['A 옛 쪽', 'B']) {
    const p = two({ A: rows('a', 0, 80), B: rows('b', 0, 80) }); await turn();
    p.remote.hold = true; const older = p.feed.loadOlder(); await p.pick('B');
    assert.equal(await p.feed.loadOlder(), false); assert.deepEqual(p.waiting(), ['A 옛 쪽', 'B']);
    for (const name of last === 'B' ? ['A 옛 쪽', 'B'] : ['B', 'A 옛 쪽']) await p.go(name);
    assert.equal(await older, false);
    assert.deepEqual([p.seen(), p.feed.state.cursor], [ids('b', 50, 80), 50], `${last} 나중`);
  }
});

test('고른 Mac 에 아직 대화가 없으면 앞 Mac 의 대화가 남지 않고, 못 보낸 내 말은 남음', async () => {
  const p = two({ A: rows('a', 0, 80), B: [] }); await turn();
  p.feed.state.entries = [...p.feed.state.entries, { id: 'local-1', type: 'me', text: '못 보냄', local: true, failed: '안 됨', at: new Date().toISOString() }];
  await p.pick('B'); assert.deepEqual([p.seen(), p.feed.state.cursor], [['local-1'], null]);
  await p.pick('A'); assert.deepEqual([p.seen(), p.feed.state.cursor], [[...ids('a', 50, 80), 'local-1'], 50], '돌아오면 위로 더 볼 자리도 A 의 것');
});

test('읽는 사이 온 줄은 받은 쪽에 없어도 끝에 남음(앞 덩어리의 약속)', async () => {
  const logs = { A: rows('a', 0, 6) }; const p = two(logs); await turn();
  p.remote.hold = true; const run = p.feed.load(); await turn(); p.tell({ id: 'x', type: 'ai', text: 'x', at: new Date().toISOString() }); await p.go('A'); await run;
  assert.deepEqual(p.seen(), [...ids('a', 0, 6), 'x']);
});

// ---------- 화면에는 늘 지금 보는 Mac 의 것만

const lineOf = (id, type = 'ai') => ({ id, type, text: id, at: new Date(Date.UTC(2026, 11, 24, 5)).toISOString() });
const local = (id, more) => ({ id, type: 'me', text: id, local: true, at: new Date(Date.UTC(2026, 11, 24, 6)).toISOString(), ...more });

test('앞 Mac 의 진행·활동·대기 수·추가 정보·오류·새 줄은 화면에 들어오지 않고, 새 줄은 입력칸 보관에만 알림', async () => {
  const p = two({ A: rows('a', 0, 4), B: rows('b', 0, 4) }); await turn(); await p.pick('B'); const heard = []; p.feed.heard = (mac, news) => heard.push([mac, news.log.map((e) => e.id)]);
  const send = (mac) => {
    p.news('stream', { items: [{ begin: true, streamId: 's' }, { streamId: 's', changes: [{ id: 1, kind: 'text', add: '글', from: 0 }] }] }, mac); p.news('activity', { activity: { label: '읽는 중' } }, mac);
    p.news('queue', { queued: 2 }, mac); p.news('extra', { extra: { tasks: [{ id: 't' }] } }, mac); p.news('error', { message: '안 됨' }, mac); p.tell(lineOf(`${mac}새`), mac);
    const s = p.feed.state; return [s.live.on, !!s.activity, s.queued, s.extra.tasks.length, p.seen().length];
  };
  assert.deepEqual([send('A'), p.feed.state.notice, heard], [[false, false, 0, 0, 4], '', [['A', ['A새']]]]);
  assert.deepEqual([send('B'), heard.length], [[true, true, 2, 1, 5], 1], '지금 Mac 의 것은 그대로');
  p.remote.mac = null; p.tell(lineOf('A또'), 'A'); p.tell(lineOf('B또'), 'B'); assert.deepEqual(p.seen().slice(-2), ['B새', 'B또'], '보던 Mac 이 꺼졌어도 다른 Mac 의 것은 안 들어옴');
});

test('다른 Mac 을 읽는 사이 그 Mac 의 새 줄이 왔어도, 앞 Mac 으로 돌아오면 그 줄이 남지 않음', async () => {
  const p = two({ A: rows('a', 0, 4), B: rows('b', 0, 4) }); await turn();
  p.remote.hold = true; await p.pick('B'); p.tell(lineOf('b4'), 'B'); await p.pick('A'); await p.go('B'); await p.go('A');
  assert.deepEqual(p.seen(), ids('a', 0, 4));
});

test('다른 Mac 을 고르면 앞 대화를 바로 가리고 처음 여는 것처럼 읽음. 읽지 못하면 까닭만, 돌아오면 앞 대화가 다시', async () => {
  const p = two({ A: rows('a', 0, 80), B: rows('b', 0, 4) }); await turn();
  p.news('stream', { items: [{ begin: true, streamId: 's' }] }, 'A'); p.news('queue', { queued: 2 }, 'A'); p.news('error', { message: 'A 의 오류' }, 'A');
  p.feed.set({ noTaskStop: true, entries: [...p.feed.state.entries, local('보냄', { sent: true }), local('보내는 중'), local('못 보냄', { failed: '안 됨' })] });
  p.remote.hold = true; await p.pick('B'); const s = p.feed.state;
  assert.deepEqual([p.seen(), s.loading, s.cursor, s.live.on, s.queued, s.notice, s.problem, s.noTaskStop], [['보내는 중', '못 보냄'], true, null, false, 0, '', '', false], '바로');
  await p.go('B', 'no'); assert.deepEqual([p.seen(), p.feed.state.loading, p.feed.state.problem], [['보내는 중', '못 보냄'], false, '안 됨']);
  await p.pick('A'); assert.deepEqual([p.seen(), p.feed.state.loading, p.feed.state.problem], [['보내는 중', '못 보냄'], true, '']);
  await p.go('A'); assert.deepEqual([p.seen(), p.feed.state.cursor, p.feed.state.loading], [[...ids('a', 50, 80), '보내는 중', '못 보냄'], 50, false]);
  p.remote.mac = null; p.remote.macGen += 1; p.feed.on.macs(); assert.equal(p.seen().length, 32, '꺼졌을 뿐이면 가리지 않음');
});

test('앞 Mac 의 늦은 답(지금 모습·기록)은 화면에 넣지 않되, 받은 번호와 줄은 입력칸 보관에 알림', async () => {
  for (const how of ['load', 'rewatch']) {
    const p = two({ A: rows('a', 0, 2), B: rows('b', 0, 2) }); await turn(); const heard = []; p.feed.heard = (mac, { asked, log }) => heard.push([mac, asked, log?.map((e) => e.id)]);
    p.remote.watching = true; p.remote.macGen += 1; void p.feed[how](); await turn(); p.remote.watching = false; await p.pick('B'); await p.go('A 지금 모습');
    assert.deepEqual([p.seen(), heard], [ids('b', 0, 2), [['A', ['번호'], ['r']]]], how);
  }
  const p = two({ A: rows('a', 0, 2), B: rows('b', 0, 2) }, { on: false }); const heard = []; p.feed.heard = (mac, { log }) => heard.push([mac, log.map((e) => e.id)]);
  p.remote.hold = true; p.feed.start(); await turn(); await p.pick('B'); await p.go('A'); assert.deepEqual(heard, [['A', ids('a', 0, 2)]]);
});

test('다른 Mac 을 보다가 그 Mac 이 꺼진 사이 앞 Mac 의 늦은 기록이 와도 화면에 들어가지 않음', async () => {
  const p = two({ A: rows('a', 0, 4), B: rows('b', 0, 4) }, { on: false }); p.remote.hold = true; p.feed.start(); await turn(); await p.pick('B'); await p.go('B');
  p.remote.mac = null; p.remote.macGen += 1; p.feed.on.macs(); await p.go('A'); assert.deepEqual(p.seen(), ids('b', 0, 4));
});

// ---------- 읽지 못한 뒤와 빈 대화

test('끊긴 사이 쌓인 줄을 읽지 못한 채 새 줄이 와도, 다음에 읽으면 차례가 맞음(여러 번 실패해도)', async () => {
  for (const fails of [1, 2]) for (const when of ['읽는 중', '실패 뒤']) {
    const logs = { A: rows('a', 0, 2) }; const p = two(logs); await turn(); logs.A = rows('a', 0, 5); p.remote.hold = true;
    for (let i = 0; i < fails; i += 1) {
      const run = p.feed.load(); await turn(); const add = () => { if (i) return; logs.A = rows('a', 0, 6); p.tell(rows('a', 5, 6)[0], 'A'); };
      if (when === '읽는 중') add(); await p.go('A', 'no'); await run; if (when === '실패 뒤') add();
    }
    p.remote.hold = false; await p.feed.load(); assert.deepEqual(p.seen(), ids('a', 0, 6), `${fails}번, ${when}`);
    p.tell(rows('a', 6, 7)[0], 'A'); logs.A = rows('a', 0, 7); await p.feed.load(); assert.deepEqual([p.seen(), p.feed.arriving.size], [ids('a', 0, 7), 0]);
  }
});

test('빈 대화를 연 뒤 끊긴 사이 한 쪽 넘게 쌓이면 위로 더 볼 수 있음', async () => {
  const logs = { A: [] }; const p = two(logs); await turn(); assert.equal(p.feed.state.cursor, null);
  logs.A = rows('a', 0, 35); await p.feed.load(); assert.deepEqual([p.seen(), p.feed.state.cursor], [ids('a', 5, 35), 5]);
  assert.equal(await p.feed.loadOlder(), true); assert.deepEqual(p.seen(), ids('a', 0, 35));
});

// ---------- 끼워 넣었지만 에이전트가 읽지 않아 줄로 돌아간 말(app/test/unreadSteer.test.mjs)

const steered = (n) => ({ ...rows('s', n, n + 1)[0], type: 'me', text: `끼운 말 ${n}`, steered: true, askId: `t${n}` });
test('줄로 돌아간 말의 "진행 중에 보냄" 줄은 보던 화면에서 바로 빠지고, 읽는 중이던 기록이 늦게 와도 되살아나지 않음', async () => {
  const logs = { A: [...rows('a', 0, 4), steered(4), steered(5)] }; const p = two(logs); await turn();
  assert.deepEqual(p.seen(), [...ids('a', 0, 4), 's4', 's5']);
  p.remote.hold = true; const run = p.feed.load(); await turn();
  p.tell({ ...steered(4), steered: false, gone: true }, 'A');
  assert.deepEqual(p.seen(), [...ids('a', 0, 4), 's5']);
  await p.go('A'); await run;
  assert.deepEqual(p.seen(), [...ids('a', 0, 4), 's5']);
});

test('폰이 끊긴 사이 줄로 돌아간 말은 다시 읽을 때 빠지고, 남은 말과 위로 불러온 옛 줄은 그대로', async () => {
  const old = { ...rows('a', 2, 3)[0], steered: true }; const all = rows('a', 0, 60); all[2] = old;
  const logs = { A: [...all, { ...steered(60) }, { ...steered(61) }] }; const p = two(logs); await turn();
  while (p.feed.state.cursor) await p.feed.loadOlder();
  assert.equal(p.seen().length, 62);
  logs.A = [...all, steered(61)]; await p.feed.load();
  assert.deepEqual(p.seen(), [...ids('a', 0, 60), 's61'], '옛 쪽의 끼운 말(a2)은 이번에 읽은 자리가 아니라 둠');
  // 그 말이 차례가 되어 다시 적히면 보통 말로 한 번만
  const again = { ...rows('n', 62, 63)[0], type: 'me', text: '끼운 말 60', askId: 't60' };
  p.tell(again, 'A'); logs.A = [...logs.A, again]; await p.feed.load();
  assert.deepEqual(p.seen(), [...ids('a', 0, 60), 's61', 'n62']);
});

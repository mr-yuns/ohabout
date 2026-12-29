// 북마크 함께 쓰기의 핵심(core/bookmarkSync.mjs)을 진짜 서버 규칙(server/src/bookmarks.js)과 함께: 두 기기가 어떤 차례로 눌러도 같아지고, 잃거나 되살아나지 않음
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createBookmarks, validBookmarks } from '../../server/src/bookmarks.js';
import { BOOKMARKS_PATH, BookmarkSync, bookmarkRows, readBookmarked, unsentBookmark } from '../core/bookmarkSync.mjs';
import { onFakeTime } from './support/fakeTime.mjs';

const tick = () => new Promise((r) => setImmediate(r));
const settle = async () => { for (let i = 0; i < 12; i++) await tick(); };
const DAY = 864e5;
const TABLE = 'CREATE TABLE bookmarks (user_id INTEGER, room_id INTEGER, message_id INTEGER, at INTEGER, off INTEGER, PRIMARY KEY (user_id, room_id, message_id))';

function world({ start = 1_800_000_000_000 } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(TABLE);
  const w = { now: start, devices: [], calls: [], old: false, fail: null };
  const marks = createBookmarks(db, () => w.now);
  w.db = db;
  w.backup = () => db.prepare('SELECT * FROM bookmarks').all();
  w.restore = (rows = []) => { db.exec('DELETE FROM bookmarks'); const put = db.prepare('INSERT INTO bookmarks VALUES (?, ?, ?, ?, ?)'); for (const r of rows) put.run(...Object.values(r)); };
  w.device = ({ user = 1, skew = 0, stored = {}, online = true, waits = [1] } = {}) => {
    const d = { stored, online, user, skew, changes: [], hold: null };
    d.scope = () => (d.user ? `srv#${d.user}` : '');
    d.sync = new BookmarkSync({
      read: (scope) => JSON.parse(d.stored[scope] || '[]'), write: (scope, rows) => { d.stored[scope] = JSON.stringify(rows); },
      scope: d.scope, online: () => d.online, now: () => w.now + d.skew, tick: () => w.now, waits, onChange: (refs) => d.changes.push(refs.map((r) => r.messageId)),
      api: async (method, path, body) => {
        assert.equal(path, BOOKMARKS_PATH);
        const who = d.user;
        w.calls.push([method, body]);
        if (!d.online) throw Object.assign(new Error('끊김'), { status: 0, code: 'offline' });
        if (w.old) throw Object.assign(new Error('없음'), { status: 404, code: 'not_found' });
        if (w.fail) throw w.fail;
        if (method === 'GET') { const out = { items: marks.list(who), ...(w.blind ? {} : { now: new Date(w.now).toISOString() }) }; await tick(); if (d.hold) await d.hold; return out; }
        assert.ok(validBookmarks(body.items), JSON.stringify(body.items[0]));
        const { items, changed } = marks.change(who, body.items);
        if (changed.length) for (const x of w.devices) if (x.online && x.user === who) setImmediate(() => { if (x.online && x.user === who) x.sync.heard(structuredClone(changed)); });
        await tick();
        if (d.hold) await d.hold;
        if (d.lose) { d.lose = false; throw Object.assign(new Error('답을 잃음'), { status: 0, code: 'offline' }); }
        return { items: structuredClone(items), ...(w.blind ? {} : { now: new Date(w.now).toISOString() }) };
      },
    });
    d.ids = () => d.sync.refs().map((r) => r.messageId);
    d.press = async (messageId, on = true, roomId = 7) => { w.now += 1000; d.sync.set(roomId, messageId, on); await settle(); };
    d.on = async () => { d.online = true; await d.sync.connected(); await settle(); };
    d.off = () => { d.online = false; };
    d.left = () => d.sync.rows().filter(unsentBookmark).length;
    w.devices.push(d);
    return d;
  };
  w.legacy = (...ids) => ({ 'srv#1': JSON.stringify(ids.map((messageId) => ({ roomId: 7, messageId, threadId: null }))) });
  return w;
}

test('한 기기에서 넣고 빼면 다른 기기에 바로 보이고, 늦게 켠 기기도 같아짐', async () => {
  const w = world(), mac = w.device(), phone = w.device();
  await mac.on(); await phone.on();
  await mac.press(3); await mac.press(5);
  assert.deepEqual([mac.ids(), phone.ids()], [[5, 3], [5, 3]]);
  await phone.press(3, false);
  assert.deepEqual([mac.ids(), phone.ids(), mac.changes.at(-1)], [[5], [5], [5]]);
  const late = w.device();
  await late.on();
  assert.deepEqual(late.ids(), [5]);
  assert.deepEqual([mac.left(), phone.left(), late.left()], [0, 0, 0]);
});

test('함께 쓰기 전부터 있던 것은 처음 맞출 때 합쳐지고(하나도 잃지 않음) 차례를 지킴', async () => {
  const w = world();
  const mac = w.device({ stored: w.legacy(9, 8, 7) }), phone = w.device({ stored: w.legacy(20, 8, 2) });
  await mac.on(); await phone.on();
  assert.deepEqual([...mac.ids()].sort((a, b) => a - b), [2, 7, 8, 9, 20]);
  assert.deepEqual(mac.ids(), phone.ids());
  const order = mac.ids();
  assert.ok(order.indexOf(9) < order.indexOf(8) && order.indexOf(8) < order.indexOf(7) && order.indexOf(20) < order.indexOf(2));
  await phone.press(30);
  assert.equal(mac.ids()[0], 30, '새로 넣은 것이 맨 앞');
});

test('함께 쓰기 전부터 있던 것이 수백 개여도 요청 몇 번으로 모두 합쳐짐', async () => {
  const w = world(), many = Array.from({ length: 730 }, (_, i) => 730 - i);
  const mac = w.device({ stored: w.legacy(...many) }), phone = w.device();
  await phone.on(); await mac.on();
  assert.deepEqual(mac.ids(), many);
  assert.deepEqual(phone.ids(), many);
  assert.equal(w.calls.length, 1 + 1 + 4);
  w.calls.length = 0;
  await mac.press(900);
  assert.equal(w.calls.length, 1);
  assert.equal(w.calls[0][1].items.length, 1, '하나를 누르면 하나만 올림');
});

test('다른 기기에서 뺀 것은 오래 꺼져 있던 기기·업데이트 전부터 갖고 있던 기기가 되살리지 않음', async () => {
  const w = world(), mac = w.device({ stored: w.legacy(3, 4) });
  await mac.on();
  const asleep = w.device();
  await asleep.on(); asleep.off();
  await mac.press(3, false);
  await asleep.on();
  assert.deepEqual(asleep.ids(), [4]);
  const updated = w.device({ stored: w.legacy(3, 4) }); // 1.0.97 이던 폰이 이제 업데이트됨
  await updated.on();
  assert.deepEqual([updated.ids(), mac.ids()], [[4], [4]]);
});

test('끊긴 동안 누른 것은 이어지면 맞춰지고, 나중에 누른 쪽이 이김', async () => {
  const w = world(), mac = w.device(), phone = w.device();
  await mac.on(); await phone.on();
  await mac.press(1); await mac.press(2);
  phone.off();
  await phone.press(1, false); // 끊긴 동안 뺌
  await phone.press(5); // 끊긴 동안 넣음
  await phone.press(2, false);
  assert.deepEqual(phone.ids(), [5], '이 기기에는 바로');
  await mac.press(2); // 폰이 뺀 뒤에 Mac 에서 다시 넣음
  await phone.on();
  assert.deepEqual([[...mac.ids()].sort(), [...phone.ids()].sort()], [[2, 5], [2, 5]]);
  assert.equal(phone.left(), 0);
});

test('기기 시계가 하루 틀려도 나중에 누른 쪽이 이김', async () => {
  for (const skew of [-864e5, 864e5]) {
    const w = world(), mac = w.device(), phone = w.device({ skew });
    await mac.on(); await phone.on();
    await phone.press(1);
    await mac.press(1, false);
    assert.deepEqual([mac.ids(), phone.ids()], [[], []], `${skew} 빼기`);
    await phone.press(1);
    assert.deepEqual([mac.ids(), phone.ids()], [[1], [1]], `${skew} 다시 넣기`);
    phone.off(); await phone.press(1, false); await mac.press(1, false); await mac.press(1);
    await phone.on();
    assert.deepEqual([mac.ids(), phone.ids()], [[1], [1]], `${skew} 끊긴 동안 먼저 뺀 것은 짐`);
  }
});

test('올리는 사이에 다시 누르면 마지막에 누른 것으로 끝남', async () => {
  const w = world(), mac = w.device(), phone = w.device();
  await mac.on(); await phone.on();
  let go;
  phone.hold = new Promise((r) => { go = r; });
  await phone.press(1);
  w.now += 5000; // 넣기의 답이 아주 늦음
  phone.sync.set(7, 1, false);
  assert.deepEqual(phone.ids(), []);
  go(); phone.hold = null;
  await settle();
  assert.deepEqual([mac.ids(), phone.ids(), phone.left()], [[], [], 0]);
  assert.equal(w.calls.at(-1)[1].items[0].base > 0, true, '앞의 답을 보고 눌렀다고 알림');
});

test('목록을 받는 사이에 다른 기기에서 넣거나 뺀 것을 놓치지 않음', async () => {
  const w = world(), mac = w.device(), phone = w.device();
  await mac.on(); await mac.press(1); await mac.press(2);
  let go;
  phone.hold = new Promise((r) => { go = r; });
  const joining = phone.sync.connected();
  await tick();
  await mac.press(1, false); await mac.press(3);
  go(); phone.hold = null;
  await joining; await settle();
  assert.deepEqual(phone.ids(), [3, 2]);
});

test('답을 잃어도 다시 연결되면 맞춰지고, 그사이 다른 기기에서 바꾼 것을 뒤집지 않음', async () => {
  const w = world(), mac = w.device(), phone = w.device();
  await mac.on(); await phone.on();
  phone.lose = true;
  w.now += 1000;
  phone.sync.set(7, 1, true);
  for (let i = 0; i < 4; i++) await tick();
  phone.off();
  await settle();
  assert.deepEqual(mac.ids(), [1], '서버에는 닿았음');
  await mac.press(1, false);
  w.now += 60e3;
  await phone.on();
  assert.deepEqual([mac.ids(), phone.ids(), phone.left()], [[], [], 0]);
});

test('계정을 바꾸면 섞이지 않고, 앞 계정의 늦은 답은 버림', async () => {
  const w = world(), mac = w.device();
  await mac.on();
  let go;
  mac.hold = new Promise((r) => { go = r; });
  w.now += 1000;
  mac.sync.set(7, 1, true);
  await tick();
  mac.user = 2;
  assert.deepEqual(mac.ids(), []);
  go(); mac.hold = null;
  await mac.on();
  await mac.press(8);
  assert.deepEqual([mac.ids(), JSON.parse(mac.stored['srv#1']).map((r) => r.messageId)], [[8], [1]]);
  mac.user = 0; // 로그아웃
  assert.deepEqual([mac.ids(), mac.sync.set(7, 5, true)], [[], []]);
  await mac.sync.connected();
  mac.user = 1;
  await mac.on();
  assert.deepEqual([mac.ids(), mac.left()], [[1], 0]);
});

test('앞 계정의 목록이 계정을 바꾼 뒤에 와도 화면에 알리지 않고, 되돌아온 계정에도 옛 목록을 얹지 않음', async () => {
  const w = world(), phone = w.device();
  await phone.on(); await phone.press(1);
  const mac = w.device();
  let go;
  mac.hold = new Promise((r) => { go = r; });
  void mac.sync.connected(); // 1번 계정: [1] 이 담긴 답이 늦게 옴
  await settle();
  mac.hold = null; mac.user = 2;
  await mac.on(); await mac.press(8);
  go(); await settle();
  assert.deepEqual([mac.ids(), mac.changes, mac.stored['srv#1']], [[8], [], undefined], '다른 계정의 화면에 앞 계정의 북마크를 알리지 않음');
  mac.user = 1;
  mac.hold = new Promise((r) => { go = r; });
  void mac.sync.connected();
  await settle();
  mac.hold = null; mac.user = 2; await mac.on();
  mac.user = 1; await phone.press(1, false); await phone.press(4);
  await mac.on();
  assert.deepEqual(mac.ids(), [4]);
  go(); await settle();
  assert.deepEqual([mac.ids(), mac.changes.flat().includes(1)], [[4], false], '그사이 뺀 것이 옛 답으로 돌아오지 않음');
});

test('서버의 자료를 배포 전 사본으로 되돌려도(표가 빔) 두 기기의 북마크와 차례가 그대로이고, 화면이 흔들리거나 못 올린 것으로 보이지 않음', async () => {
  const w = world(), mac = w.device({ stored: w.legacy(9, 8) }), phone = w.device();
  await mac.on(); await phone.on();
  await mac.press(3); await phone.press(5);
  const [before, rows] = [mac.ids(), mac.sync.rows()];
  assert.deepEqual([before, phone.ids()], [[5, 3, 9, 8], before]);
  w.restore();
  w.now += 1000;
  for (const d of [mac, phone]) { d.changes.length = 0; d.off(); }
  w.calls.length = 0;
  let go; mac.hold = new Promise((r) => { go = r; });
  mac.online = true; void mac.sync.connected(); await settle();
  assert.deepEqual([mac.ids(), mac.left()], [before, 0], '묻는 동안에도');
  go(); mac.hold = null; await settle();
  await phone.on();
  assert.deepEqual([mac.ids(), phone.ids(), mac.changes, phone.changes, mac.left(), phone.left(), mac.sync.onlyHere()], [before, before, [], [], 0, 0, false]);
  assert.deepEqual(mac.sync.rows(), rows, '때도 전과 같음');
  assert.deepEqual(w.calls.map(([m]) => m), ['GET', 'POST', 'GET'], '먼저 이어진 기기가 되살리고 다음 기기는 받기만 함');
  const late = w.device(); await late.on();
  assert.deepEqual(late.ids(), before);
});

test('하루 전 백업으로 되돌려도 그 뒤에 넣은 것과 뺐다 다시 넣은 것이 남고, 새로 누른 것이 맨 앞', async () => {
  const w = world(), mac = w.device(), phone = w.device();
  await mac.on(); await phone.on();
  await mac.press(1); await mac.press(2); await mac.press(4); await mac.press(4, false);
  const yesterday = w.backup();
  w.now += 864e5;
  await mac.press(3); await phone.press(4);
  phone.off(); await phone.press(2, false); await phone.press(6); // 끊긴 채 누른 것
  w.restore(yesterday);
  await mac.on(); await phone.on();
  assert.deepEqual([mac.ids(), phone.ids(), mac.left(), phone.left()], [[6, 4, 3, 1], [6, 4, 3, 1], 0, 0]);
  await phone.press(4, false);
  assert.deepEqual([mac.ids(), phone.ids()], [[6, 3, 1], [6, 3, 1]], '되살린 것도 그대로 뺄 수 있음');
});

test('1년 꺼져 있던 기기는 다른 기기에서 뺀 것을 되살리지 않음(서버의 뺀 표시로 앎)', async () => {
  const w = world(), mac = w.device(), asleep = w.device();
  await mac.on(); await asleep.on();
  await mac.press(3); await mac.press(4);
  asleep.off();
  await mac.press(3, false);
  w.now += 365 * 864e5;
  asleep.changes.length = 0;
  await asleep.on();
  assert.deepEqual([asleep.ids(), mac.ids(), asleep.changes], [[4], [4], [[4]]]);
});

test('되돌린 서버에서도 나간 채널의 북마크는 이 기기에서 숨긴 채이고 다른 기기에는 남음', async () => {
  const w = world(), mac = w.device(), phone = w.device();
  await mac.on(); await phone.on();
  await mac.press(1); await mac.press(2, true, 8);
  mac.sync.hide(7, 99);
  w.restore();
  await mac.on(); await phone.on();
  assert.deepEqual([mac.ids(), phone.ids(), mac.sync.rows().find((r) => r.messageId === 1).hid], [[2], [2, 1], true]);
});

test('되돌린 서버에 자리가 없으면 이 기기에 남기고(지우면 사라진다고 알림) 되풀이해 묻지 않음. 자리가 나면 올라감', async () => {
  const w = world(), mac = w.device(), phone = w.device();
  await mac.on(); await phone.on();
  await mac.press(9001);
  w.restore(Array.from({ length: 5000 }, (_, i) => ({ user_id: 1, room_id: 1, message_id: i + 1, at: i + 1, off: 0 })));
  w.calls.length = 0;
  await mac.on();
  assert.deepEqual([mac.ids()[0], mac.ids().length, mac.sync.onlyHere(), w.calls.length], [9001, 5001, true, 2]);
  await phone.on(); await phone.press(1, false, 1);
  await mac.on();
  assert.deepEqual([mac.ids()[0], mac.sync.onlyHere()], [9001, false]);
});

test('목록을 받는 사이 끊겼다 이어지면 한 번 더 받아, 그동안 바뀐 것을 놓치지 않음. 못 받으면 스스로 다시 받음', async () => {
  const w = world(), mac = w.device(), phone = w.device();
  await mac.on(); await phone.on();
  await mac.press(1);
  let go; phone.hold = new Promise((r) => { go = r; });
  void phone.sync.connected(); await settle(); // 지금 목록 [1] 을 받는 중
  phone.off();
  await mac.press(2); await mac.press(1, false); // 끊긴 사이라 알림도 못 받음
  phone.online = true; void phone.sync.connected();
  phone.hold = null; go(); await settle();
  assert.deepEqual(phone.ids(), [2]);
  phone.off(); await mac.press(3); // 알림은 못 받음
  w.fail = Object.assign(new Error('잠시 안 됨'), { status: 503 });
  phone.online = true; await phone.sync.connected();
  assert.deepEqual(phone.ids(), [2]);
  w.fail = null;
  for (let i = 0; i < 50 && !phone.ids().includes(3); i++) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual([phone.ids(), mac.ids()], [[3, 2], [3, 2]]);
});

test('목록을 받다 실패하는 사이 이미 다시 이어졌으면, 다시 할 때를 기다리지 않고 바로 받음', async () => {
  const w = world(), mac = w.device(), phone = w.device({ waits: [1e6] });
  await mac.on(); await phone.on();
  let cut; phone.hold = new Promise((_, no) => { cut = () => no(Object.assign(new Error('끊김'), { status: 0, code: 'offline' })); });
  void phone.sync.connected(); await settle();
  phone.off(); await mac.press(1);
  phone.online = true; void phone.sync.connected();
  phone.hold = null; cut(); await settle();
  assert.deepEqual(phone.ids(), [1]);
});

test('이 기기를 지우면 사라질 북마크가 있는지: 뺀 것·숨긴 것만 남았으면 없음, 옛 서버면 모두가 이 기기에만 있음', async () => {
  const w = world(), mac = w.device();
  await mac.on(); await mac.press(1); await mac.press(2);
  assert.equal(mac.sync.onlyHere(), false);
  mac.off(); await mac.press(1, false);
  assert.deepEqual([mac.left(), mac.sync.onlyHere()], [1, false], '올리지 못한 빼기는 잃을 북마크가 아님');
  await mac.press(5);
  assert.equal(mac.sync.onlyHere(), true);
  mac.sync.hide(7, 99);
  assert.equal(mac.sync.onlyHere(), false);
  await mac.press(5); await mac.on();
  assert.equal(mac.sync.onlyHere(), false);
  w.old = true; await mac.on();
  assert.equal(mac.sync.onlyHere(), true);
  mac.user = 0;
  assert.equal(mac.sync.onlyHere(), false);
});

test('함께 쓰기를 모르는 옛 서버에서는 이 기기 안에서만 쓰고, 서버가 바뀌면 그때 합쳐짐', async () => {
  const w = world(), mac = w.device({ stored: w.legacy(4) });
  w.old = true;
  await mac.on();
  await mac.press(5); await mac.press(6); await mac.press(4, false);
  assert.deepEqual(mac.ids(), [6, 5]);
  assert.equal(w.calls.length, 1, '되풀이해 묻지 않음');
  w.old = false;
  const phone = w.device();
  await phone.on(); await mac.on();
  assert.deepEqual([mac.ids(), phone.ids()], [[6, 5], [6, 5]]);
});

test('서버 오류면 잠시 뒤 스스로 다시 올림', async () => {
  const w = world(), mac = w.device(), phone = w.device();
  await mac.on(); await phone.on();
  w.fail = Object.assign(new Error('잠시 안 됨'), { status: 503, code: 'busy' });
  await mac.press(1);
  assert.deepEqual([mac.ids(), phone.ids()], [[1], []]);
  w.fail = null;
  for (let i = 0; i < 50 && !phone.ids().length; i++) await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(phone.ids(), [1]);
});

test('자리가 없어 서버가 받지 않은 것은 이 기기에 남고 되풀이해 보내지 않음', async () => {
  const w = world(), mac = w.device();
  const put = w.db.prepare('INSERT INTO bookmarks VALUES (1, 1, ?, ?, 0)');
  for (let i = 1; i <= 5000; i++) put.run(i, i);
  await mac.on();
  w.calls.length = 0;
  await mac.press(9001);
  assert.equal(mac.ids()[0], 9001);
  assert.equal(mac.ids().length, 5001);
  await mac.press(1, false, 1);
  assert.equal(w.calls.length, 2);
  await mac.on(); // 자리가 난 뒤 다음에 연결되면
  assert.equal(mac.left(), 0);
});

test('나간 채널의 북마크는 이 기기의 목록에서만 빠지고, 다른 기기에서 다시 넣으면 다시 보임', async () => {
  const w = world(), mac = w.device(), phone = w.device();
  await mac.on(); await phone.on();
  await mac.press(1); await mac.press(2); await mac.press(3, true, 8);
  assert.deepEqual(mac.sync.hide(7, 1).map((r) => r.messageId), [3, 2]);
  assert.equal(mac.sync.hide(7, 1), null);
  mac.sync.hide(7, 99);
  await mac.on(); // 다시 연결돼 전체를 받아도
  assert.deepEqual([mac.ids(), phone.ids()], [[3], [3, 2, 1]]);
  await phone.press(2, false); await phone.press(2);
  assert.deepEqual(mac.ids(), [2, 3]);
});

test('서버로 보내는 것은 번호와 때뿐이고, 답 없는 글은 저장하지 않음', async () => {
  const w = world(), mac = w.device({ stored: { 'srv#1': JSON.stringify([{ roomId: 7, messageId: 1, threadId: 4, body: '몰래' }, { roomId: 7 }, null, 'x', { roomId: -1, messageId: 2 }]) } });
  await mac.on();
  mac.sync.set(7, 2, true, 9);
  await settle();
  for (const [, body] of w.calls) for (const x of body?.items || []) assert.deepEqual(Object.keys(x).filter((k) => !['roomId', 'messageId', 'on', 'ago', 'chosenAt', 'base', 'seq'].includes(k)), []);
  assert.deepEqual(mac.sync.refs(), [{ roomId: 7, messageId: 2, threadId: 9 }, { roomId: 7, messageId: 1, threadId: 4 }]);
  assert.deepEqual(bookmarkRows('x'), []);
});

// ---- 느린 인터넷: 누른 것이 1~2초 뒤에 닿거나, 닿았는데 답을 잃음. 서버 규칙과 앱은 진짜이고 시계만 흉내예요
/** slow: 요청이 서버에 닿을 때까지, back: 답이 돌아올 때까지(ms) · lose: 닿고 나서 답을 한 번 잃음 · skew: 기기 시계 - 서버 시계 · blind: 시계를 알려 주지 않는 옛 서버 · mute: 읽은 답에만 시계를 싣고 올린 답에는 싣지 않는 서버 */
function slowWorld({ skews = [0, 0], blind = false, mute = false } = {}) {
  const db = new DatabaseSync(':memory:'); db.exec(TABLE);
  const marks = createBookmarks(db, () => w.time()), w = { devices: [], sent: [], db, off: 0, time: () => Date.now() + w.off };
  w.server = () => marks.list(1).map(([, id]) => id).sort((x, y) => x - y);
  w.devices = skews.map((skew) => {
    const d = { skew, disk: '[]', online: true, slow: 0, back: 0, lose: false, run: 0 };
    const off = () => Object.assign(new Error('끊김'), { status: 0, code: 'offline' });
    /** 앱을 켬(다시 켜면 앞 실행이 기다리던 답은 오지 않음) */
    d.open = () => {
      const mine = d.run += 1, alive = () => (mine === d.run ? undefined : new Promise(() => {}));
      d.sync = new BookmarkSync({ scope: () => 's#1', online: () => d.online, now: () => Date.now() + d.skew, read: () => JSON.parse(d.disk), write: (_, rows) => { if (mine === d.run) d.disk = JSON.stringify(rows); },
        api: async (method, path, body) => {
          if (!d.online) throw off();
          await wait(d.slow); await alive();
          if (!d.online) throw off();
          let out;
          if (method === 'GET') out = { items: marks.list(1), ...(blind ? {} : { now: new Date(w.time()).toISOString() }) };
          else {
            assert.ok(validBookmarks(body.items)); w.sent.push(...structuredClone(body.items));
            const { items, changed } = marks.change(1, structuredClone(body.items)); out = { items, ...(blind || mute ? {} : { now: new Date(w.time()).toISOString() }) };
            if (changed.length) for (const o of w.devices) { const run = o.run; setTimeout(() => { if (o.online && o.run === run) o.sync.heard(structuredClone(changed)); }, 20); }
          }
          const lost = d.lose; d.lose = false;
          await wait(d.back); await alive();
          if (lost || !d.online) throw off();
          return structuredClone(out);
        } });
      return d.sync.connected();
    };
    d.ids = () => d.sync.refs().map((r) => r.messageId).sort((x, y) => x - y);
    d.press = (id, on) => d.sync.set(7, id, on);
    d.cut = async (ms = 500) => { d.online = false; await wait(ms); d.online = true; void d.sync.connected(); };
    return d;
  });
  w.open = async () => { for (const d of w.devices) await d.open(); };
  w.all = () => [...w.devices.map((d) => d.ids()), w.server()];
  return w;
}
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

for (const [name, first] of [['넣고 바로 뺌: 되살아나지 않음', true], ['빼고 바로 다시 넣음: 사라지지 않음', false]]) for (const [how, again] of [['끊겼다 이어짐', (d) => d.cut()], ['앱을 껐다 켬', (d) => d.open()], ['끊긴 사이 기기 시계를 하루 앞으로', async (d) => { d.skew += DAY; await d.cut(); }], ['끊긴 사이 기기 시계를 하루 뒤로', async (d) => { d.skew -= DAY; await d.cut(); }]]) {
  test(`느린 인터넷에서 ${name} - 앞의 것이 늦게 닿고 답을 잃어도(${how})`, () => onFakeTime(async () => {
    for (const skews of [[0, 0], [DAY, -DAY], [-DAY, DAY]]) {
      const w = slowWorld({ skews }), [a] = w.devices; await w.open();
      if (!first) { a.press(9, true); await wait(3000); }
      a.slow = 1500; a.lose = true; a.back = 300;
      a.press(9, first); await wait(300); a.press(9, !first); await wait(1300);
      assert.deepEqual(w.server(), first ? [9] : [], '앞의 것이 서버에 닿음');
      a.slow = 0; a.back = 0; await again(a); await wait(10e3);
      assert.deepEqual([w.all(), a.sync.rows().some(unsentBookmark)], [first ? [[], [], []] : [[9], [9], [9]], false], `시계 ${skews}`);
    }
  }));
}

test('느린 인터넷에서 한 기기가 뺀 것이 늦게 닿아도, 그 뒤에 다른 기기에서 뺐다 다시 넣은 것이 남음(기기 시계가 하루씩 달라도)', () => onFakeTime(async () => {
  for (const skews of [[0, 0], [DAY, -DAY], [-DAY, DAY]]) {
    const w = slowWorld({ skews }), [a, b] = w.devices; await w.open(); a.press(9, true); await wait(1000); assert.deepEqual(b.ids(), [9]);
    a.slow = 1500; a.press(9, false); await wait(300); b.press(9, false); await wait(300); b.press(9, true); await wait(5000);
    assert.deepEqual(w.all(), [[9], [9], [9]], `시계 ${skews}`);
  }
}));

test('느린 인터넷에서 뺐다 다시 넣는 사이, 다른 기기가 나중에 뺀 것이 먼저 닿아도 나중에 뺀 대로임', () => onFakeTime(async () => {
  for (const skews of [[0, 0], [DAY, -DAY]]) {
    const w = slowWorld({ skews }), [a, b] = w.devices; await w.open(); a.press(9, true); await wait(1000);
    a.slow = 1500; a.press(9, false); await wait(300); a.press(9, true); await wait(300); b.press(9, false); await wait(6000);
    assert.deepEqual(w.all(), [[], [], []], `시계 ${skews}`);
  }
}));

test('처음 잰 시계가 늦은 답 탓에 어긋났어도, 넣고 바로 뺀 것이 답을 두 번 잃은 뒤에 되살아나지 않음', () => onFakeTime(async () => {
  const w = slowWorld(), [a] = w.devices; a.slow = 1000; await w.open(); // 서버 시계를 1초 뒤로 잼
  Object.assign(a, { slow: 900, back: 200, lose: true }); a.press(9, true); await wait(300); a.press(9, false); await wait(700); assert.deepEqual(w.server(), [9]);
  Object.assign(a, { slow: 0, back: 0, online: false }); await wait(10); a.online = true; // 이제 바르게 재니, 뺀 때가 앞서 적어 보낸 넣은 때보다 앞으로 보임
  let posts = 0; const api = a.sync.api; a.sync.api = async (...x) => { if (x[0] === 'POST' && posts++ === 0) a.lose = true; return api(...x); };
  void a.sync.connected(); await wait(8000);
  assert.deepEqual([posts > 1, w.all()], [true, [[], [], []]]);
}));

test('처음 읽기가 느려 서버 시계를 크게 쟀어도 한 번 올리면 바로잡혀, 늦게 닿은 먼저 뺀 것이 다른 기기에서 다시 넣은 것을 이기지 않음', () => onFakeTime(async () => {
  const w = slowWorld(), [a, b] = w.devices; a.slow = 2000; await w.open(); a.slow = 0;
  a.press(9, true); await wait(1000); assert.deepEqual(b.ids(), [9]);
  a.slow = 1500; a.press(9, false); await wait(300); b.press(9, false); await wait(300); b.press(9, true); await wait(5000);
  assert.deepEqual(w.all(), [[9], [9], [9]]);
}));

test('올린 답에 시각을 싣지 않는 서버에서는 읽을 때 잰 것을 이어 씀', () => onFakeTime(async () => {
  const w = slowWorld({ skews: [DAY, -DAY], mute: true }), [a, b] = w.devices; await w.open(); a.press(9, true); await wait(1000);
  a.slow = 1500; a.press(9, false); await wait(300); b.press(9, false); await wait(300); b.press(9, true); await wait(5000);
  assert.deepEqual([w.all(), w.sent.every((x) => Math.abs(Date.parse(x.chosenAt) - Date.now()) < 10e3)], [[[9], [9], [9]], true]);
}));

test('서버 시계가 뒤로 간 뒤에도 마지막에 누른 대로임(뺐다가 바로 다시 넣음, 답이 온 뒤 다시 넣음, 다른 기기에서 뺌)', () => onFakeTime(async () => {
  for (const gap of [200, 3000]) {
    const w = slowWorld(), [a, b] = w.devices; await w.open(); a.press(9, true); await wait(1000);
    w.off = -600e3; for (const d of w.devices) void d.sync.connected(); await wait(300);
    a.slow = a.back = 300; a.press(9, false); await wait(gap); a.press(9, true); await wait(3000); assert.deepEqual(w.all(), [[9], [9], [9]], `${gap}`);
    b.press(9, false); await wait(3000); assert.deepEqual(w.all(), [[], [], []], `${gap}`);
  }
}));

test('서버 시계가 조금 뒤로 간 뒤 뺀 것의 답을 잃고 바로 다시 넣어도, 앞서 뺀 것을 다른 기기의 것으로 보지 않음', () => onFakeTime(async () => {
  const w = slowWorld(), [a] = w.devices; await w.open(); a.press(9, true); await wait(300);
  w.off = -900; void a.sync.connected(); await wait(100); // 새 시계로는 지금이 아직 넣은 때보다 앞
  a.lose = true; a.press(9, false); await wait(50); a.press(9, true); await wait(8000);
  assert.deepEqual([w.all(), a.sync.rows().some(unsentBookmark)], [[[9], [9], [9]], false]);
}));

test('서버 시계가 조금 뒤로 간 직후 뺀 것을 다시 넣어도 남음(뺀 것을 알고 누른 것이라 때를 견주지 않음). 누른 뒤에 다른 기기가 또 뺀 것은 그대로 이김', () => onFakeTime(async () => {
  for (const back of [-300, -900, -1500]) for (const gap of [50, 200, 700, 1200]) for (const known of [true, false]) { // known: 뒤로 간 시계를 다시 재고 누름
    const w = slowWorld(), [a] = w.devices; await w.open(); a.press(9, true); await wait(100);
    w.off = back; if (known) { for (const d of w.devices) void d.sync.connected(); await wait(5); }
    a.press(9, false); await wait(gap); assert.deepEqual(w.all(), [[], [], []]);
    a.press(9, true); assert.deepEqual(a.ids(), [9], `바로 보임 ${back} ${gap}`); await wait(3000);
    assert.deepEqual([w.all(), a.sync.rows().some(unsentBookmark)], [[[9], [9], [9]], false], `${back} ${gap} ${known}`);
  }
  const w = slowWorld(), [a, b] = w.devices; await w.open(); a.press(9, true); await wait(500); a.press(9, false); await wait(500);
  const press = a.sync.press(7, 9); await wait(200); b.press(9, true); await wait(200); b.press(9, false); await wait(200); // 글을 확인하는 사이
  assert.deepEqual(a.sync.set(7, 9, true, null, press), []); await wait(3000); assert.deepEqual(w.all(), [[], [], []]);
}));

test('이어진 채 서버 시계가 앞으로 가면 다른 기기의 알림으로 알아채고 다시 재, 그 뒤에 다시 넣은 것이 남음', () => onFakeTime(async () => {
  for (const jump of [1500, 30e3, 600e3, DAY]) for (const skews of [[0, 0], [DAY, -DAY]]) {
    const w = slowWorld({ skews }), [a, b] = w.devices; await w.open(); a.press(9, true); await wait(1000);
    w.off = jump; b.press(8, true); await wait(500); b.press(9, false); await wait(1000); assert.deepEqual(a.ids(), [8]);
    a.press(9, true); await wait(1000); assert.deepEqual(w.all(), [[8, 9], [8, 9], [8, 9]], `${jump}`);
    const n = w.sent.length; a.press(7, true); await wait(1000);
    assert.ok(Math.abs(Date.parse(w.sent[n].chosenAt) - w.time()) < 5000, `다시 잼 ${jump}`);
  }
}));

test('글을 확인하는 사이, 누른 뒤에 뺀 것이 이미 맞춰졌으면 잠깐 보였다 사라지지 않고 올리지도 않음', () => onFakeTime(async () => {
  for (const who of [0, 1]) for (const skews of [[0, 0], [DAY, -DAY]]) { // 이 기기에서 뺌 · 다른 기기에서 뺌
    const w = slowWorld({ skews }), [a, b] = w.devices; await w.open();
    const press = a.sync.press(7, 9); await wait(500); b.press(9, true); await wait(500); w.devices[who].press(9, false); await wait(500);
    const n = w.sent.length; assert.deepEqual(a.sync.set(7, 9, true, null, press), [], `${who}`); await wait(3000);
    assert.deepEqual([w.all(), w.sent.length - n, a.sync.rows()], [[[], [], []], 0, []], `${who}`);
    b.press(9, true); await wait(500); b.press(9, false); await wait(10); a.press(9, true); await wait(3000); // 뺀 뒤에 누른 것은 들어감
    assert.deepEqual(w.all(), [[9], [9], [9]], `${who}`);
  }
}));

test('넣기는 글을 확인한 뒤에 적어도 누른 순간의 것: 확인하는 사이 다른 기기가 나중에 뺀 것도, 이 기기에서 또 누른 것도 덮지 않음', () => onFakeTime(async () => {
  for (const heard of [true, false]) { // 뺀 것이 확인하는 사이에 닿음 · 확인이 끝난 뒤에 닿음
    const w = slowWorld(), [a, b] = w.devices; await w.open(); b.press(9, true); await wait(500); b.online = false; a.press(9, false); await wait(500);
    const press = a.sync.press(7, 9); await wait(1000); b.press(9, false); b.online = heard; if (heard) void b.sync.connected(); await wait(1000);
    a.sync.set(7, 9, true, null, press); await wait(500); b.online = true; void b.sync.connected(); await wait(3000);
    assert.deepEqual(w.all(), [[], [], []], `${heard}`);
  }
  const w = slowWorld(), [a] = w.devices; await w.open(); a.press(9, true); await wait(500);
  const press = a.sync.press(7, 9); await wait(100); a.slow = 1000; a.press(9, false); await wait(100); a.sync.set(7, 9, true, null, press); await wait(3000);
  assert.deepEqual(w.all(), [[], [], []]);
}));

test('답을 잃은 뒤 다른 기기가 나중에 넣은 것은 내가 앞서 넣은 것으로 보지 않음', () => onFakeTime(async () => {
  const w = slowWorld(), [a, b] = w.devices; await w.open();
  a.lose = true; a.slow = 100; a.press(9, true); await wait(50); a.press(9, false); a.online = false; await wait(1000); // 넣은 것은 닿지 않음
  b.press(9, true); await wait(1000); a.slow = 0; a.online = true; void a.sync.connected(); await wait(5000);
  assert.deepEqual(w.all(), [[9], [9], [9]]);
}));

test('기기 시계를 바꾼 바로 뒤에 누르면 서버 시계를 새로 재고 올림', () => onFakeTime(async () => {
  for (const jump of [DAY, -DAY, 30e3, -30e3]) {
    const w = slowWorld(), [a, b] = w.devices; await w.open(); a.press(1, true); await wait(1000); const n = w.sent.length;
    a.skew += jump; a.slow = 1500; a.press(9, true); await wait(1600); b.press(8, true); await wait(5000);
    assert.deepEqual(w.all(), [[1, 8, 9], [1, 8, 9], [1, 8, 9]], `${jump}`);
    assert.ok(w.sent.slice(n).every((x) => Math.abs(Date.parse(x.chosenAt) - Date.now()) < 10e3), `서버 시계로 적음 ${jump}`);
  }
}));

test('목록을 받는 사이에 기기 시계가 바뀌면 다시 재고 올려, 뺐다가 지금 넣은 것이 옛것이 되지 않음', () => onFakeTime(async () => {
  for (const jump of [-5000, 5000]) {
    const w = slowWorld(), [a] = w.devices; await w.open(); a.press(9, true); await wait(500); a.press(9, false); await wait(1000);
    a.back = 100; void a.sync.connected(); await wait(50); a.skew += jump; await wait(100); const n = w.sent.length;
    a.press(9, true); await wait(3000);
    assert.deepEqual([w.all(), w.sent.slice(n).map((x) => Math.abs(Date.parse(x.chosenAt) - Date.now()) < 3500)], [[[9], [9], [9]], [true]], `${jump}`);
  }
}));

test('잠들었다 깨면(벽시계만 감) 목록을 한 번만 더 받아 다시 재고 바로 올림. 받는 사이에 잠들었어도 같음', () => onFakeTime(async () => {
  for (const reading of [false, true]) {
    const w = slowWorld(), [a] = w.devices; await w.open(); let slept = 0; a.sync.tick = () => performance.now() - slept;
    if (reading) { a.back = 5000; void a.sync.connected(); await wait(100); }
    slept = 4900; await wait(5000); a.back = 0;
    const asked = [], api = a.sync.api; a.sync.api = (...x) => { asked.push(x[0]); return api(...x); };
    a.press(9, true); await wait(100); assert.deepEqual([asked.splice(0), w.all()], [['GET', 'POST'], [[9], [9], [9]]], `${reading}`);
    a.press(8, true); await wait(15e3); assert.deepEqual([asked, w.all()], [['POST'], [[8, 9], [8, 9], [8, 9]]], `${reading}: 되풀이하지 않음`);
  }
}));

test('시계를 알려 주지 않는 옛 서버에는 전과 같은 모양으로 보내고, 끊기지 않으면 마지막에 누른 대로임', () => onFakeTime(async () => {
  const w = slowWorld({ skews: [DAY, -DAY], blind: true }), [a, b] = w.devices; await w.open();
  a.slow = 1500; a.press(9, true); await wait(300); a.press(9, false); await wait(8000); a.press(9, true); await wait(3000); b.press(9, false); await wait(3000);
  assert.deepEqual([w.all(), w.sent.some((x) => 'chosenAt' in x), a.sync.rows()], [[[], [], []], false, []]);
}));

test('느린 인터넷에서 답을 잃은 뒤 서버의 자료를 사본으로 되돌려도 마지막에 누른 대로임', () => onFakeTime(async () => {
  const w = slowWorld(), [a] = w.devices; await w.open(); for (const id of [1, 2]) { a.press(id, true); await wait(500); }
  const saved = w.db.prepare('SELECT * FROM bookmarks').all();
  a.lose = true; a.slow = 1500; a.press(9, true); await wait(300); a.press(9, false); a.press(1, false); await wait(1300); a.online = false; a.slow = 0;
  w.db.exec('DELETE FROM bookmarks'); const put = w.db.prepare('INSERT INTO bookmarks VALUES (?, ?, ?, ?, ?)'); for (const r of saved) put.run(...Object.values(r));
  a.online = true; for (const d of w.devices) void d.sync.connected(); await wait(5000);
  assert.deepEqual(w.all(), [[2], [2], [2]]);
}));

/** 세 기기가 느린 인터넷에서 마구 누름. own: 기기마다 제 글만(누른 차례가 분명함) */
async function mash(seed, { own, down, jump, gap = 500 }) {
  let n = seed; const rand = () => { n = (n + 0x6d2b79f5) | 0; let t = Math.imul(n ^ (n >>> 15), 1 | n); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const w = slowWorld({ skews: [0, 1, 2].map(() => Math.round((rand() - 0.5) * 2 * DAY)) }); await w.open(); await wait(100);
  const last = new Map(), log = [];
  for (let k = 0; k < 30; k += 1) {
    await wait(30 + rand() * gap); const i = Math.floor(rand() * 3), d = w.devices[i], x = rand(); d.slow = rand() * 2000; d.back = rand() * 200;
    if (down && x < 0.1) { d.online = false; log.push(`${i}끊김`); continue; }
    if (down && x < 0.3) { d.online = true; void d.sync.connected(); log.push(`${i}이음`); continue; }
    if (down && x < 0.4) { void d.open(); log.push(`${i}다시켬`); continue; }
    if (jump && x > 0.85 && !d.sync.rows().some(unsentBookmark)) { // 못 올린 것이 있을 때 시계를 바꾸면 언제 누른 것인지 알 길이 없어요
      d.skew += Math.round((rand() - 0.5) * 2 * DAY); log.push(`${i}시계`); }
    if (down && rand() < 0.25) d.lose = true;
    const id = own ? 1 + i + 3 * Math.floor(rand() * 3) : 1 + Math.floor(rand() * 6), on = !d.ids().includes(id);
    d.press(id, on); last.set(id, on); log.push(`${i}${on ? '+' : '-'}${id}(${Math.round(d.slow)}ms)`);
  }
  await wait(3000);
  for (const d of w.devices) Object.assign(d, { slow: 0, back: 0, lose: false, online: true });
  for (let k = 0; k < 2; k += 1) for (const d of w.devices) { void d.sync.connected(); await wait(300); }
  await wait(20e3); // 못 올린 것은 스스로 다시 올림
  const want = [...last].filter(([, on]) => on).map(([id]) => id).sort((x, y) => x - y);
  return { seed, want: JSON.stringify(want), got: [...new Set(w.all().map((x) => JSON.stringify(x)))], left: w.devices.some((d) => d.sync.rows().some(unsentBookmark)), log: log.join(' ') };
}
const RUNS = Number(process.env.FUZZ_RUNS) || 60; // 더 오래 볼 때 FUZZ_RUNS=300
for (const [name, how] of [['기기마다 제 글, 느리기만 함', { own: true }], ['기기마다 제 글, 끊김·답 잃음·다시 켬', { own: true, down: true }], ['기기마다 제 글, 끊김·답 잃음·다시 켬·시계 바꿈', { own: true, down: true, jump: true }], ['같은 글을 셋이, 느리기만 함', {}]]) {
  test(`세 기기가 느린 인터넷에서 북마크를 마구 누름: ${name}`, { timeout: 120e3 }, async () => {
    const out = await onFakeTime(() => Promise.all(Array.from({ length: RUNS }, (_, i) => mash(i + 1, how))));
    const wrong = out.filter((x) => x.got.length !== 1 || x.got[0] !== x.want || x.left).sort((x, y) => x.log.length - y.log.length);
    assert.equal(wrong.length, 0, wrong[0] && `${wrong.length}번 틀림, 씨앗 ${wrong[0].seed}\n바람 ${wrong[0].want}\n끝 ${wrong[0].got}\n${wrong[0].log}`);
  });
}

test('두 기기가 아무렇게나 끊기고 눌러도 마지막에는 같고, 줄마다 마지막에 누른 대로임', async () => {
  let seed = 20261227;
  const rand = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  for (let round = 0; round < 60; round++) {
    const w = world(), d = [w.device({ skew: rand(2) ? 3600e3 : 0 }), w.device({ skew: -rand(2) * 7200e3 }), w.device()];
    for (const x of d) await x.on();
    const last = new Map();
    for (let step = 0; step < 40; step++) {
      const x = d[rand(3)], what = rand(10);
      if (what === 0) x.off();
      else if (what === 1) await x.on();
      else if (what === 2) { x.lose = x.online; }
      else { const id = 1 + rand(6), on = rand(2) === 1; const shown = x.ids().includes(id); if (on === shown) continue; await x.press(id, on); last.set(id, on); }
    }
    for (const x of d) { x.lose = false; await x.on(); }
    for (const x of d) await x.on();
    const want = [...last].filter(([, on]) => on).map(([id]) => id).sort();
    for (const x of d) assert.deepEqual([[...x.ids()].sort(), x.left()], [want, 0], `${round}번째`);
  }
});

test('북마크한 메시지는 채널마다 50개씩 묶어 읽고, 못 읽은 묶음만 실패로 돌려줌', async () => {
  const refs = [...Array.from({ length: 120 }, (_, i) => ({ roomId: 1, messageId: i + 1 })), { roomId: 2, messageId: 500 }, { roomId: 3, messageId: 600 }];
  const asked = [];
  const read = await readBookmarked(async (method, path) => {
    asked.push(path);
    if (path.includes('/rooms/2/')) throw Object.assign(new Error('x'), { status: 500 });
    return { messages: path.split('ids=')[1].split(',').map(Number).filter((id) => id !== 7).map((id) => ({ id, body: `글 ${id}` })) };
  }, refs);
  assert.equal(asked.length, 5);
  assert.equal(read(refs[0]).message.body, '글 1');
  assert.deepEqual(read(refs[6]), {}, '지워졌거나 읽을 수 없는 글');
  assert.equal(read({ roomId: 2, messageId: 500 }).error.status, 500);
  assert.equal(read({ roomId: 3, messageId: 600 }).message.id, 600);
});

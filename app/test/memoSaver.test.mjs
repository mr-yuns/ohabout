// 메모장의 저절로 저장(src/lib/memoSaver.js)과 이 Mac 에 남기는 글(src/lib/memoDraft.js): 어느 길로 나가도 글이 남고, 다른 기기의 글을 조용히 덮지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AGAIN_MS, createMemoSaver, SAVE_MS, withHeld } from '../src/lib/memoSaver.js';
import { memoDraftBase, memoDraftBox } from '../src/lib/memoDraft.js';
import { later } from './support/heldTimers.mjs';

const BASE = memoDraftBase('https://a.example', 7);
/** localStorage 처럼 Object.keys 로 키를 볼 수 있는 보관 */
const disk = (init = {}) => {
  const kept = new Map(Object.entries(init));
  return new Proxy({ kept, getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: (k) => { kept.delete(k); } }, {
    ownKeys: () => [...kept.keys()], getOwnPropertyDescriptor: (_o, k) => (kept.has(k) ? { enumerable: true, configurable: true, value: kept.get(k) } : undefined),
  });
};
const err = (code) => Object.assign(new Error(code), { code });
const breathe = async () => { for (let i = 0; i < 8; i += 1) await Promise.resolve(); };
/** 서버 흉내: 메모마다 판이 있고, 옛 판 위에 고치면 stale. fail 에 넣은 오류는 한 번씩 써요 */
function world({ storage = disk(), rows = [], base = BASE } = {}) {
  const server = new Map(rows.map((m) => [m.id, m]));
  const w = {
    storage, server, calls: [], fail: [], wait: null, ok: true, told: [], clashes: [], removed: [], pulls: 0,
    list: () => [...server.values()].map((m) => ({ ...m })),
    other(id, text) { const m = server.get(id); server.set(id, { ...m, text, rev: m.rev + 1 }); }, // 다른 기기에서 고침
    async step(name, args, work) {
      w.calls.push([name, ...args]);
      if (w.wait) await w.wait;
      const e = w.fail.shift();
      if (e?.after) { work(); throw err(e.after); } // 서버는 받았는데 답이 오지 않음
      if (e) throw err(e);
      return work();
    },
    open() {
      w.saver = createMemoSaver({
        allowed: () => w.ok, box: memoDraftBox(storage, base),
        send: {
          list: async () => w.list(),
          add: (text, day, id, pinned = false) => w.step('add', [text, day, id], () => {
            if (server.has(id)) throw err('memo_exists');
            const m = { id, text, ...(day ? { day } : {}), rev: 1, pinned, createdAt: 'c', updatedAt: 'c' };
            server.set(id, m); return { ...m };
          }),
          edit: (m, text) => w.step('edit', [m.id, m.rev, text], () => {
            const now = server.get(m.id);
            if (!now) throw err('no_memo');
            if (now.rev !== m.rev) throw err('stale');
            const next = { ...now, text, rev: now.rev + 1 };
            server.set(m.id, next); return { ...next };
          }),
          remove: (id) => w.step('remove', [id], () => { if (!server.delete(id)) throw err('no_memo'); }),
        },
      });
      Object.assign(w.saver.on, { failed: (e, id) => w.told.push([e.code, id]), clash: (id, state) => w.clashes.push([id, state]), removed: (m, asked) => w.removed.push([m.id, asked]), stale: () => { w.pulls += 1; w.saver.sync(w.list()); } });
      w.saver.sync(w.list());
      return w.saver;
    },
  };
  w.open();
  return w;
}
const A = { id: 'A', text: '처음 글', day: '2026-12-30', rev: 1, pinned: false, createdAt: 'a', updatedAt: 'a' };
const drafts = (w) => [...w.storage.kept.keys()];

test('적는 글은 글쇠마다 이 Mac 에 먼저 남고, 손을 멈추면 저장하고, 서버가 받은 뒤에만 남긴 글을 지워요', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = world({ rows: [A] });
  w.saver.type(A, '고친');
  assert.equal(JSON.parse(w.storage.kept.get(`${BASE}A`)).text, '고친');
  t.mock.timers.tick(SAVE_MS - 1);
  w.saver.type(A, '고친 글');
  t.mock.timers.tick(SAVE_MS - 1);
  assert.equal(w.calls.length, 0, '적는 동안에는 보내지 않아요');
  w.wait = later();
  t.mock.timers.tick(1);
  await breathe();
  assert.deepEqual(w.calls, [['edit', 'A', 1, '고친 글']]);
  assert.equal(drafts(w).length, 1, '답을 받기 전에는 남겨 둬요');
  w.wait.go(); w.wait = null;
  await breathe();
  assert.equal(w.server.get('A').text, '고친 글');
  assert.deepEqual(drafts(w), []);
  assert.equal(w.saver.get('A'), null);
});

test('앱이 그대로 꺼짐(저장 전): 다시 켜면 남은 글을 이어서 보내요. 새 메모는 날짜와 번호도 그대로', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = world({ rows: [A] });
  w.saver.type(A, '끄기 전 글');
  w.saver.type({ id: 'N', day: '2026-12-31' }, '새 글');
  w.saver.stop(); // 앱이 꺼짐
  assert.equal(w.calls.length, 0);
  w.open();
  t.mock.timers.tick(0);
  await breathe();
  assert.deepEqual(w.calls.map((c) => c.join('|')).sort(), ['add|새 글|2026-12-31|N', 'edit|A|1|끄기 전 글']);
  assert.deepEqual(drafts(w), []);
});

test('보냈지만 답을 받지 못한 새 메모를 다시 보내도 메모는 하나예요', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = world();
  w.fail = [{ after: 'offline' }];
  w.saver.type({ id: 'N', day: '' }, '새 글');
  await w.saver.flush('N');
  assert.equal(w.saver.get('N').state, 'failed');
  w.saver.type({ id: 'N', day: '' }, '새 글 이어서');
  t.mock.timers.tick(SAVE_MS);
  await breathe();
  t.mock.timers.tick(SAVE_MS);
  await breathe();
  assert.deepEqual(w.list().map((m) => m.text), ['새 글 이어서']);
  assert.deepEqual(drafts(w), []);
});

test('오프라인·서버 오류: 글을 두고 정해진 간격으로 다시 보내요. 끊긴 것은 따로 알리지 않고, 서버 오류는 한 번만 알려요', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const [code, told] of [['offline', []], ['server_error', [['server_error', 'A']]]]) {
    const w = world({ rows: [A] });
    w.fail = [code, code];
    w.saver.type(A, '고친 글');
    await w.saver.flush('A');
    assert.equal(w.saver.get('A').state, 'failed');
    assert.equal(drafts(w).length, 1);
    t.mock.timers.tick(AGAIN_MS[0]);
    await breathe();
    assert.equal(w.calls.length, 2);
    t.mock.timers.tick(AGAIN_MS[1]);
    await breathe();
    assert.equal(w.server.get('A').text, '고친 글');
    assert.deepEqual(w.told, told, code);
    assert.deepEqual(drafts(w), []);
  }
});

test('다시 연결돼 목록을 받으면 기다리지 않고 바로 다시 보내요', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = world({ rows: [A] });
  w.fail = ['offline'];
  w.saver.type(A, '고친 글');
  await w.saver.flush('A');
  w.saver.sync(w.list());
  t.mock.timers.tick(0);
  await breathe();
  assert.equal(w.server.get('A').text, '고친 글');
});

test('너무 긴 글·메모 수 한도는 되풀이해 보내지 않고 글은 남아요. 줄이면 다시 저장해요', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = world({ rows: [A] });
  w.fail = ['too_long'];
  w.saver.type(A, '긴 글');
  await w.saver.flush('A');
  t.mock.timers.tick(AGAIN_MS.at(-1) * 2);
  await breathe();
  assert.equal(w.calls.length, 1);
  assert.equal(drafts(w).length, 1);
  w.saver.type(A, '줄인 글');
  t.mock.timers.tick(SAVE_MS);
  await breathe();
  assert.equal(w.server.get('A').text, '줄인 글');
});

test('보내는 동안 더 적은 글도 이어서 저장해요', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = world({ rows: [A] });
  w.wait = later();
  w.saver.type(A, '하나');
  const first = w.saver.flush('A');
  w.saver.type(A, '하나 둘');
  w.wait.go(); w.wait = null;
  await first;
  assert.equal(JSON.parse(w.storage.kept.get(`${BASE}A`)).text, '하나 둘');
  t.mock.timers.tick(SAVE_MS);
  await breathe();
  assert.deepEqual(w.calls.at(-1), ['edit', 'A', 2, '하나 둘']);
  assert.deepEqual(drafts(w), []);
});

test('겹침: 다른 기기에서 먼저 고쳤으면 덮지 않고 멈춰요. [내 글로] 는 그 위에, [다른 기기 글로] 는 내 글을 버려요', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const choice of ['mine', 'other']) {
    const w = world({ rows: [A] });
    w.saver.type(A, '내 글');
    w.other('A', '다른 기기 글');
    await w.saver.flush('A');
    assert.equal(w.saver.get('A').state, 'stale');
    assert.equal(w.server.get('A').text, '다른 기기 글');
    t.mock.timers.tick(AGAIN_MS.at(-1)); await breathe();
    w.saver.type(A, '내 글 더'); t.mock.timers.tick(SAVE_MS); await breathe();
    assert.equal(w.server.get('A').text, '다른 기기 글', '고르기 전에는 더 적어도 보내지 않아요');
    assert.equal(w.saver.row('A').text, '다른 기기 글', '고르기 화면에 보일 글');
    if (choice === 'mine') { await w.saver.mine('A', w.saver.row('A')); assert.equal(w.server.get('A').text, '내 글 더'); } else { w.saver.drop('A'); assert.equal(w.server.get('A').text, '다른 기기 글'); }
    assert.equal(w.saver.get('A'), null);
    assert.deepEqual(drafts(w), []);
  }
});

test('겹침은 목록을 받은 때에도 알아봐요. 고정만 바뀌었거나 이미 같은 글이면 겹침이 아니에요', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = world({ rows: [A] });
  w.saver.type(A, '내 글');
  w.server.set('A', { ...A, pinned: true });
  w.saver.sync(w.list());
  assert.equal(w.saver.get('A').state, '');
  w.other('A', '다른 기기 글');
  w.saver.sync(w.list());
  assert.equal(w.saver.get('A').state, 'stale');
  w.other('A', '내 글');
  w.saver.sync(w.list());
  assert.equal(w.saver.get('A'), null, '두 기기의 글이 같아짐');
  assert.equal(w.calls.length, 0);
});

test('다른 기기에서 지운 메모에 적던 글은 남아 있고(gone), 닫을 때에만 버려요', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = world({ rows: [A] });
  w.saver.type(A, '적던 글');
  w.server.delete('A');
  await w.saver.flush('A');
  assert.equal(w.saver.get('A').state, 'gone');
  assert.equal(drafts(w).length, 1);
  const [shown] = withHeld(w.list(), w.saver.entries(), w.saver.news());
  assert.deepEqual([shown.id, shown.text, shown.removed, shown.day], ['A', '적던 글', true, '2026-12-30'], '그날의 메모장에 그대로');
  w.saver.drop('A');
  assert.deepEqual(drafts(w), []);
});

test('다 지우고 칸을 떠나면 메모도 지워요. 떠나지 않고 앱이 꺼지거나 화면이 사라지면 저장된 글이 그대로예요', async () => {
  const w = world({ rows: [A] });
  w.saver.type(A, '');
  await w.saver.flush('A');
  assert.equal(w.server.get('A').text, '처음 글');
  assert.equal(w.calls.length, 0);
  w.saver.type(A, ' \n');
  await w.saver.leave('A');
  assert.equal(w.server.size, 0);
  assert.deepEqual(w.removed, [['A', false]], '되돌리기를 보일 수 있게 알려요');
  assert.equal(withHeld([A], w.saver.entries(), w.saver.news()).length, 0, '목록이 따라오기 전에도 보이지 않아요');
});

test('다 지운 사이 다른 기기에서 고친 메모는 지우지 않아요', async () => {
  const w = world({ rows: [A] });
  w.saver.type(A, '');
  w.other('A', '다른 기기 글');
  w.saver.sync(w.list());
  await w.saver.leave('A');
  assert.equal(w.server.get('A').text, '다른 기기 글');
  assert.ok(!w.calls.some(([name]) => name === 'remove'));
});

test('저장하는 중에 다 지우고 떠나면 저장이 끝난 뒤에 지워요. 확인 창의 [삭제]도 같아요', async () => {
  for (const how of ['leave', 'erase']) {
    const w = world();
    w.wait = later();
    const N = { id: 'N', day: '' };
    w.saver.type(N, '새 글');
    const add = w.saver.flush('N');
    if (how === 'leave') w.saver.type(N, '');
    w.saver[how]('N');
    w.wait.go(); w.wait = null;
    await add;
    assert.equal(w.server.size, 0, how);
    assert.deepEqual(w.calls.map((c) => c[0]), ['add', 'remove']);
    assert.deepEqual(drafts(w), []);
  }
});

test('지우지 못하면 알리고 메모는 그대로 보여요', async () => {
  const w = world({ rows: [A] });
  w.fail = ['offline'];
  await w.saver.erase('A');
  assert.deepEqual(w.told, [['offline', '']]);
  assert.equal(withHeld(w.list(), w.saver.entries(), w.saver.news())[0].text, '처음 글');
});

test('저장됐는데 답을 못 받은 뒤 원래 글로 되돌리면: 되돌린 글을 버리지 않고 이어서 저장해요. 앱을 껐다 켜도 같아요', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const again of [false, true]) {
    const w = world({ rows: [A] });
    w.fail = [{ after: 'offline' }, 'offline'];
    w.saver.type(A, '문단을 지운 글');
    await w.saver.flush('A');
    assert.equal(w.server.get('A').text, '문단을 지운 글');
    w.saver.type(A, A.text);
    await w.saver.flush('A');
    if (again) { w.saver.stop(); w.open(); } else w.saver.sync(w.list());
    for (let i = 0; i < 4; i += 1) { t.mock.timers.tick(AGAIN_MS[0]); await breathe(); }
    assert.equal(w.server.get('A').text, A.text);
    assert.deepEqual([w.saver.get('A'), drafts(w), w.clashes], [null, [], []]);
  }
});

test('여러 번 답을 못 받았어도 서버에 든 것이 내가 보낸 글이면 겹침으로 보지 않아요', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = world({ rows: [A] });
  const texts = Array.from({ length: 9 }, (_, i) => `글 ${i + 1}`);
  w.fail = [{ after: 'offline' }, ...Array(8).fill('offline')];
  for (const text of texts) { w.saver.type(A, text); await w.saver.flush('A'); }
  w.saver.sync(w.list());
  t.mock.timers.tick(0); await breathe();
  assert.equal(w.server.get('A').text, '글 9');
  assert.deepEqual(w.clashes, []);
});

test('지워진 줄 알았던 메모가 목록에 있으면 다시 이어서 저장해요', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = world({ rows: [A] });
  w.saver.type(A, '적던 글');
  w.saver.sync([]);
  assert.equal(w.saver.get('A').state, 'gone');
  w.saver.sync(w.list());
  assert.equal(w.saver.get('A').state, '');
  await w.saver.flush('A');
  assert.equal(w.server.get('A').text, '적던 글');
});

test('겹치거나 지워진 것은 처음 알았을 때 한 번 알려요. 화면이 없으면 목록을 기다리지 않고 바로', async () => {
  for (const [screen, change, state] of [[true, 'edit', 'stale'], [false, 'edit', 'stale'], [true, 'delete', 'gone'], [false, 'delete', 'gone']]) {
    const w = world({ rows: [A] });
    if (!screen) delete w.saver.on.stale;
    w.saver.type(A, '내 글');
    if (change === 'edit') w.other('A', '다른 기기 글'); else w.server.delete('A');
    await w.saver.flush('A');
    w.saver.sync(w.list());
    assert.deepEqual(w.clashes, [['A', state]], `${screen} ${change}`);
    assert.equal(drafts(w).length, 1);
  }
});

test('화면을 떠난 뒤 다시 보낸 새 메모가 이미 저장돼 있으면 겹쳤다고 알리지 않아요. 다시 열면 이어서 저장해요', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = world();
  const { stale } = w.saver.on;
  delete w.saver.on.stale;
  w.fail = [{ after: 'offline' }];
  w.saver.type({ id: 'N', day: '' }, '새 글');
  await w.saver.flush('N');
  t.mock.timers.tick(AGAIN_MS[0]); await breathe();
  assert.deepEqual(w.calls.map(([name]) => name), ['add', 'add']);
  assert.deepEqual(w.clashes, []);
  w.saver.on.stale = stale;
  w.saver.sync(w.list());
  assert.deepEqual([w.list().map((m) => m.text), w.saver.get('N'), drafts(w)], [['새 글'], null, []]);
});

test('답을 못 받은 새 메모를 다른 기기에서 지웠으면: 말없이 멈추지 않고 지워졌다고 알려요', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = world();
  const step = w.step;
  w.step = async (name, args) => { w.calls.push([name, ...args]); throw err('memo_exists'); };
  w.saver.type({ id: 'N', day: '' }, '새 글');
  await w.saver.flush('N');
  for (let i = 0; i < 5; i += 1) { t.mock.timers.tick(SAVE_MS); await breathe(); }
  assert.equal(w.calls.length, 3);
  assert.equal(w.saver.get('N').state, 'gone');
  assert.deepEqual(w.clashes, [['N', 'gone']]);
  assert.equal(drafts(w).length, 1);
  w.step = step;
});

test('저장하지 못한 글이 있는 메모를 지우지 못하면 그 글로 돌아와요. 저장이 실패해도 누른 [삭제]는 이어서 해요', async () => {
  const w = world({ rows: [A] });
  w.fail = ['offline', 'offline'];
  w.saver.type(A, '저장 못 한 글');
  await w.saver.flush('A');
  await w.saver.erase('A');
  assert.equal(w.saver.get('A').text, '저장 못 한 글');
  assert.equal(drafts(w).length, 1);
  assert.deepEqual(w.told, [['offline', '']]);
  w.saver.stop();
  const v = world({ rows: [A] });
  v.wait = later();
  v.fail = ['server_error'];
  v.saver.type(A, '고친 글');
  const saving = v.saver.flush('A');
  v.saver.erase('A');
  v.wait.go(); v.wait = null;
  await saving;
  assert.equal(v.server.size, 0);
  assert.deepEqual(drafts(v), []);
});

test('다 지우고 떠날 때 아직 받지 못한 다른 기기의 고침이 있으면 지우지 않아요', async () => {
  const w = world({ rows: [A] });
  w.saver.type(A, '');
  w.other('A', '다른 기기 글');
  await w.saver.leave('A');
  assert.equal(w.server.get('A').text, '다른 기기 글');
  assert.deepEqual([w.removed, w.saver.get('A')], [[], null]);
});

test('저장이 도는 중 다 지우고 떠났는데 다른 기기의 고침과 겹쳤으면 그 글을 지우지 않아요', async () => {
  const w = world({ rows: [A] });
  w.wait = later();
  w.saver.type(A, '내 글');
  const saving = w.saver.flush('A');
  w.saver.type(A, '');
  w.saver.leave('A');
  w.other('A', '다른 기기 글');
  w.wait.go(); w.wait = null;
  await saving;
  assert.equal(w.server.get('A').text, '다른 기기 글');
});

test('[되돌리기]는 고정과 날짜까지 새 메모로. 보내지 못해도 글이 남아 이어서 보내고, 다른 계정이 됐으면 보내지 않아요', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = world();
  w.fail = ['offline'];
  await w.saver.restore({ ...A, pinned: true });
  assert.equal(drafts(w).length, 1);
  w.saver.stop(); w.open();
  t.mock.timers.tick(0); await breathe();
  assert.deepEqual(w.list().map((m) => [m.text, m.day, m.pinned]), [[A.text, A.day, true]]);
  w.ok = false;
  await w.saver.restore(A);
  assert.equal(w.server.size, 1);
  assert.deepEqual(drafts(w), []);
});

test('계정을 바꾸는 중에는 보내지 않고 글은 앞 계정의 자리에 남아요. 그만두면 이어서 보내요', async () => {
  const w = world({ rows: [A] });
  w.saver.type(A, '적던 글');
  w.ok = false;
  await w.saver.flushAll();
  assert.equal(w.calls.length, 0);
  assert.deepEqual(drafts(w), [`${BASE}A`]);
  assert.deepEqual(memoDraftBox(w.storage, memoDraftBase('https://a.example', 8)).read(), [], '다른 계정에는 보이지 않아요');
  w.ok = true;
  await w.saver.flushPending();
  assert.equal(w.server.get('A').text, '적던 글');
});

test('보내는 사이 로그아웃해 남긴 글이 지워졌으면 다시 쓰지 않아요', async () => {
  const w = world({ rows: [A] });
  w.wait = later();
  w.saver.type(A, '하나');
  const first = w.saver.flush('A');
  w.saver.type(A, '하나 둘');
  w.ok = false;
  w.storage.kept.clear();
  w.wait.go();
  await first;
  assert.deepEqual(drafts(w), []);
});

test('날짜를 모르는 옛 앱이 고쳐 날이 빠진 메모에 적던 글은 알던 날을 지켜요', async () => {
  const w = world({ rows: [A] });
  w.saver.type(A, '적던 글');
  const { day, ...bare } = A;
  w.server.set('A', { ...bare, rev: 2, text: '옛 앱의 글' });
  w.saver.sync(w.list());
  assert.equal(w.saver.get('A').state, 'stale');
  w.wait = later();
  const saving = w.saver.mine('A', w.saver.row('A'));
  assert.equal(w.saver.get('A').base.day, day);
  w.wait.go();
  await saving;
});

test('withHeld: 얹을 것이 없으면 받은 목록 그대로, 막 저장한 글은 옛 목록 위에 얹고, 더 새 판이 오면 그 판을 보여요', () => {
  const list = [A];
  assert.equal(withHeld(list, []), list);
  const saved = { ...A, text: '저장한 글', rev: 2 };
  assert.equal(withHeld(list, [], new Map([['A', saved]]))[0].text, '저장한 글');
  assert.equal(withHeld([{ ...A, text: '더 새 글', rev: 3 }], [], new Map([['A', saved]]))[0].text, '더 새 글');
  assert.deepEqual(withHeld(list, [{ id: 'N', base: null, text: '새 글', day: '', at: 'z', state: '' }]).map((m) => [m.id, m.rev, m.day]), [['A', 1, '2026-12-30'], ['N', 0, '']]);
});

test('Mac 에 남긴 글: 예전 홈의 쓰기 칸 글은 날짜 없는 새 메모로 한 번만 옮기고, 읽을 수 없는 값은 건너뛰고, 보관이 막혀도 멈추지 않아요', () => {
  const storage = disk({ [`${BASE}new`]: '예전에 쓰던 글', [`${BASE}B`]: '{깨진 값', [`${BASE}A`]: JSON.stringify({ base: A, text: '고치던 글' }), 'draft:https://a.example:8:memo:new': '남의 글', other: 'x' });
  const first = memoDraftBox(storage, BASE).read();
  assert.deepEqual(first.map((x) => [x.text, x.day, !!x.base]).sort(), [['고치던 글', '', true], ['예전에 쓰던 글', '', false]]);
  const again = memoDraftBox(storage, BASE).read();
  assert.deepEqual(again.map((x) => x.id).sort(), first.map((x) => x.id).sort(), '번호도 그대로라 두 번 저장되지 않아요');
  assert.equal(storage.kept.has(`${BASE}new`), false);
  assert.equal(storage.kept.get('draft:https://a.example:8:memo:new'), '남의 글');
  const blocked = new Proxy({}, { get: () => () => { throw new Error('막힘'); }, ownKeys: () => { throw new Error('막힘'); } });
  const box = memoDraftBox(blocked, BASE);
  assert.deepEqual(box.read(), []);
  box.keep('A', { text: '글' });
  assert.equal(memoDraftBase('', 7), '');
  assert.deepEqual(memoDraftBox(storage, '').read(), []);
});

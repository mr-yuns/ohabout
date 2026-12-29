// 내가 나가거나 지운 워크스페이스의 표시(lib/leftSpaces.js): 별도 창에도 알리고, 끊긴 사이 되살아나면 뺌
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { leftSpaceNotes } from '../src/lib/leftSpaces.js';

/** 창 여럿: 한 창이 적은 것이 다른 창에만 storage 사건으로 와요(브라우저와 같음) */
function windows(n, who = () => 's|1') {
  const saved = new Map(), all = [];
  const storageOf = (i) => ({
    setItem: (key, v) => { saved.set(key, v); all.forEach((w, j) => { if (j !== i) w.hear({ key, newValue: v }); }); },
    removeItem: (key) => { saved.delete(key); all.forEach((w, j) => { if (j !== i) w.hear({ key, newValue: null }); }); },
  });
  for (let i = 0; i < n; i += 1) all.push(leftSpaceNotes(() => who(i), storageOf(i)));
  return { all, saved };
}

test('한 창에서 지우면 다른 창도 알고, 지우지 못했으면 함께 뺌. 기기에 남기는 것은 없음', () => {
  const { all: [main, popout], saved } = windows(2);
  main.set(3, true);
  assert.deepEqual([main.has(3), popout.has(3), popout.has(4)], [true, true, false]);
  main.set(3, false);
  assert.deepEqual([main.has(3), popout.has(3)], [false, false]);
  assert.equal(saved.size, 0);
});

test('다른 계정의 창에는 닿지 않고, 로그아웃하면 잊음', () => {
  const { all: [mine, other] } = windows(2, (i) => `s|${i}`);
  mine.set(3, true);
  assert.equal(other.has(3), false);
  mine.clear();
  assert.equal(mine.has(3), false);
});

test('끊긴 사이 되살아난 워크스페이스는 목록에서 보이면 표시를 뺌. 아직 지워지는 중에 온 목록으로는 빼지 않음', () => {
  const { all: [w] } = windows(1);
  w.set(3, true);
  w.seen([{ id: 1 }, { id: 3 }]);
  assert.equal(w.has(3), true, '지우는 중');
  w.seen([{ id: 1 }]);
  assert.equal(w.has(3), true, '지워짐');
  w.seen([{ id: 1 }, { id: 3 }]);
  assert.equal(w.has(3), false, '되살아남');
});

test('기기에 적지 못해도 이 창에서는 그대로', () => {
  const w = leftSpaceNotes(() => 's|1', { setItem() { throw new Error('가득 참'); }, removeItem() {} });
  w.set(3, true);
  assert.equal(w.has(3), true);
});

test('App 이 이어 쓰는 곳', () => {
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /leftSpaces\.current\.hear\(e\)/);
  assert.match(app, /leftSpaces\.current\.seen\(r\.spaces\);\n\s*setSpaces\(r\.spaces\);/);
});

// 목록 불러오기 흐름(lib/arrivals.js): 기다린 뒤 온 줄과 새로 생긴 줄만 차례로 떠오르고, 이미 있던 목록·다시 그려진 줄은 움직이지 않음.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noteArrivals, arrivalOf, ENTER_MAX } from '../src/lib/arrivals.js';

const fresh = () => ({ waited: false, seen: null, at: new Map() });

test('불러오기를 기다린 뒤 온 줄은 차례(0,1,2…)로 떠오르고, 차례는 ENTER_MAX 에서 멈춤', () => {
  const s = fresh();
  noteArrivals(s, null, false, 0);
  const keys = Array.from({ length: 14 }, (_, i) => `k${i}`);
  noteArrivals(s, keys, true, 1000);
  assert.deepEqual(arrivalOf(s, 'k0', 1000), { className: 'row-enter', style: { '--enter-i': 0 } });
  assert.equal(arrivalOf(s, 'k2', 1000).style['--enter-i'], 2);
  assert.equal(arrivalOf(s, 'k13', 1000).style['--enter-i'], ENTER_MAX);
  // 같은 목록으로 다시 그려도(주기적 새로 읽기) 다시 움직이지 않고, 시간이 지나면 표시가 사라짐(가상 목록이 다시 그려도 움직이지 않음)
  noteArrivals(s, keys, true, 1200);
  assert.equal(arrivalOf(s, 'k1', 5000), null);
});

test('기다린 적 없이 이미 있던 목록(화면에 다시 들어옴)은 움직이지 않고, 그 뒤 새로 생긴 줄만 떠오름', () => {
  const s = fresh();
  noteArrivals(s, ['a', 'b'], true, 0);
  assert.equal(arrivalOf(s, 'a', 0), null);
  noteArrivals(s, ['new', 'a', 'b'], true, 100);
  assert.deepEqual(arrivalOf(s, 'new', 100), { className: 'row-enter', style: { '--enter-i': 0 } });
  assert.equal(arrivalOf(s, 'b', 100), null);
});

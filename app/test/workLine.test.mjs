// 화면 밖 일꾼에게 그림을 한 번에 하나씩 맡기는 줄(src/lib/workLine.js, 두 앱 공용): 지금 보는 것 먼저, 지나간 것은 버리고, 멎은 한 장은 넘어감
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { NOT_NEEDED, workLine } from '../src/lib/workLine.js';

const settle = async () => { for (let i = 0; i < 20; i += 1) await null; };
function made(ms = 10e3) {
  const s = { began: [], ends: new Map(), stops: 0, live: 0, most: 0, said: [] };
  const line = workLine({ ms, stop: () => { s.stops += 1; s.live -= 1; }, start: (job) => {
    s.began.push(job); s.live += 1; s.most = Math.max(s.most, s.live);
    return new Promise((ok, no) => s.ends.set(job, (e) => { s.live -= 1; if (e) no(e); else ok(`${job} 됨`); }));
  } });
  s.add = (job, rank) => line(job, rank).then((x) => s.said.push(x), (e) => s.said.push(`${job} ${e.code || e.message}`));
  s.end = async (job, e) => { s.ends.get(job)(e); await settle(); };
  return s;
}

test('지금 보는 것 먼저, 그다음은 온 차례대로. 지나간 것은 시작하지 않고 버림. 늘 하나씩', async () => {
  const s = made();
  const rank = { a: 0, b: 1, c: 1, d: 1 };
  for (const x of ['a', 'b', 'c', 'd']) void s.add(x, () => rank[x]);
  await settle();
  assert.deepEqual(s.began, ['a']);
  rank.c = 0; rank.d = -1;
  await s.end('a');
  assert.deepEqual([s.began, s.said], [['a', 'c'], ['a 됨', `d ${NOT_NEEDED}`]]);
  void s.add('e', () => 1);
  await s.end('c');
  assert.deepEqual(s.began, ['a', 'c', 'b']);
  await s.end('b');
  await s.end('e');
  assert.deepEqual([s.began, s.most, s.said.filter((x) => x.endsWith('됨')).length], [['a', 'c', 'b', 'e'], 1, 4]);
});

test('못 한 것은 그것만 실패하고 다음으로. 답이 없으면 한도에서 끊고 그것만 실패, 늦은 답은 쓰지 않음', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const s = made(10e3);
    void s.add('나쁜 것'); await settle();
    void s.add('멎는 것', () => 0); void s.add('뒤', () => 1);
    await s.end('나쁜 것', new Error('못 풂'));
    assert.deepEqual([s.said, s.began.at(-1)], [['나쁜 것 못 풂'], '멎는 것']);
    mock.timers.tick(9999); await settle();
    assert.equal(s.stops, 0);
    mock.timers.tick(1); await settle();
    assert.deepEqual([s.stops, s.said.at(-1), s.began.at(-1)], [1, '멎는 것 stuck', '뒤']);
    s.ends.get('멎는 것')(); await settle();
    assert.equal(s.said.length, 2);
    mock.timers.tick(5000);
    await s.end('뒤');
    assert.deepEqual([s.said.at(-1), s.stops], ['뒤 됨', 1]);
    mock.timers.tick(20e3); await settle();
    assert.equal(s.stops, 1, '끝난 것의 시계는 남지 않음');
  } finally { mock.timers.reset(); }
});

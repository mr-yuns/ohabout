// 입력칸에 돌려놓은 쓰다 만 답(정함 197): 보이는 글과 디스크에 남겨도 되는 글을 나눠요
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReturned } from '../src/lib/returnedText.js';

test('돌려놓은 답은 적던 글 앞에 보이고, 디스크에 남길 글에서는 줄 단위로만 빠짐', () => {
  const r = createReturned();
  assert.deepEqual([r.shown('a', '적던 글'), r.rest('a', '적던 글')], ['적던 글', '적던 글'], '없으면 그대로');
  r.add('a', '1');
  assert.deepEqual([r.shown('a', '적던 글'), r.shown('a', ''), r.shown('a', '!ls')], ['1\n\n적던 글', '1', '!ls'], '셸 명령에는 섞지 않음');
  for (const [text, rest] of [['1', ''], ['1\n\n적던 글', '적던 글'], ['앞\n\n1\n\n뒤', '앞\n\n뒤'], ['보내려던 글\n1\n\n뒤', '보내려던 글\n뒤'], ['앞\n\n1', '앞'], ['결함 10개 중 1개', '결함 10개 중 1개'], ['11\n\n1\n\n1\n\n끝', '11\n\n1\n\n끝']]) assert.equal(r.rest('a', text), rest, JSON.stringify(text));
  r.add('a', '나중 답');
  assert.equal(r.shown('a', '적던 글'), '나중 답\n\n1\n\n적던 글');
  r.move('a', 'b');
  assert.deepEqual([r.has('a'), r.rest('b', r.shown('b', 'x')), r.drop('b'), r.has('b')], [false, 'x', '나중 답\n\n1', false]);
  r.add('b', '2'); r.clear();
  assert.equal(r.has('b'), false);
});

test('돌려놓은 답은 하나씩 따로 뺌: 그중 하나만 입력칸에 있어도, 짧은 답이 긴 답의 한 줄이어도 디스크에 남지 않음', () => {
  const r = createReturned();
  r.add('a', '첫 답'); r.add('a', '둘째 답');
  assert.equal(r.rest('a', '둘째 답\n\n지난 요청'), '지난 요청', '첫 답은 지난 요청을 부르느라 입력칸에 없음');
  assert.deepEqual([r.within('a', '둘째 답\n\n지난 요청'), r.shown('a', '지난 요청')], [['둘째 답'], '둘째 답\n\n첫 답\n\n지난 요청']);
  r.restore('a', ['보내려던 답']);
  assert.equal(r.rest('a', '보내려던 답\n둘째 답\n\n첫 답\n\n적던 글'), '적던 글');
  for (const list of [['1', '1\n2'], ['1\n2', '1']]) {
    const x = createReturned(); for (const said of list) x.add('b', said);
    assert.equal(x.rest('b', x.shown('b', '끝')), '끝', JSON.stringify(list));
  }
});

test('다른 창이 그 초안에 글을 적으면 이 창은 돌려놓은 답을 또 놓지 않음(이 창이 낸 알림·비운 것·다른 초안은 그대로)', () => {
  const r = createReturned();
  r.add('a', '답');
  for (const e of [{ isTrusted: false, key: 'a', newValue: '옮긴 글' }, { isTrusted: true, key: 'a', newValue: null }, { isTrusted: true, key: 'b', newValue: '글' }]) r.heard(e);
  assert.equal(r.shown('a', ''), '답');
  r.heard({ isTrusted: true, key: 'a', newValue: '답을 고침' });
  assert.equal(r.shown('a', '답을 고침'), '답을 고침');
});

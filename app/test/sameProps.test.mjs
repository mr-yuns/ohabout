// memo 비교(lib/sameProps.js): 모양이 같은 아이콘 요소·작은 객체는 같다고 보고, 함수는 정체로만 봐요(지난 처리 함수가 남지 않게).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { MAX_DEPTH, sameProps, sameValue } from '../src/lib/sameProps.js';

const h = React.createElement;
function Glyph() { return null; }
function Other() { return null; }

test('같은 모양의 아이콘 요소 children 은 같음, type·key·속성이 다르면 다름', () => {
  assert.ok(sameProps({ label: 'a', children: h(Glyph, { size: 16 }) }, { label: 'a', children: h(Glyph, { size: 16 }) }));
  assert.ok(!sameProps({ children: h(Glyph, { size: 16 }) }, { children: h(Glyph, { size: 18 }) }));
  assert.ok(!sameProps({ children: h(Glyph, { size: 16 }) }, { children: h(Other, { size: 16 }) }));
  assert.ok(!sameProps({ children: h(Glyph, { key: 'a' }) }, { children: h(Glyph, { key: 'b' }) }));
  assert.ok(!sameProps({ children: h(Glyph) }, { children: 'x' }));
  // 한 겹 안의 요소(아바타 묶음처럼 span 안의 부품)와 요소 배열도 모양으로 비교
  const wrap = (tone) => h('span', { className: 'avatar-wrap' }, h(Glyph, { id: 1 }), h('i', { className: tone }));
  assert.ok(sameProps({ children: wrap('presence') }, { children: wrap('presence') }));
  assert.ok(!sameProps({ children: wrap('presence') }, { children: wrap('presence off') }));
});

test('함수 속성은 정체로만 비교(지난 처리 함수가 남지 않게)', () => {
  const f = () => 1;
  assert.ok(sameProps({ onClick: f }, { onClick: f }));
  assert.ok(!sameProps({ onClick: () => 1 }, { onClick: () => 1 }));
  // 요소 안의 함수도 같음
  assert.ok(!sameProps({ children: h(Glyph, { onClick: () => 1 }) }, { children: h(Glyph, { onClick: () => 1 }) }));
  assert.ok(sameProps({ children: h(Glyph, { onClick: f }) }, { children: h(Glyph, { onClick: f }) }));
});

test('평범한 작은 객체는 값으로, Set·Map·클래스 객체는 정체로', () => {
  assert.ok(sameProps({ enter: { className: 'row-enter', style: { '--enter-i': 2 } } }, { enter: { className: 'row-enter', style: { '--enter-i': 2 } } }));
  assert.ok(!sameProps({ enter: { style: { '--enter-i': 2 } } }, { enter: { style: { '--enter-i': 3 } } }));
  assert.ok(sameProps({ ai: null }, { ai: null }));
  assert.ok(!sameProps({ ai: { state: 'busy' } }, { ai: null }));
  assert.ok(!sameProps({ online: new Set([1]) }, { online: new Set([1]) }), 'Set 은 안을 보지 않음');
  const s = new Set([1]);
  assert.ok(sameProps({ online: s }, { online: s }));
  assert.ok(!sameProps({ a: 1 }, { a: 1, b: undefined }), '키 수가 다르면 다름');
  assert.ok(!sameProps({ a: [1, 2] }, { a: [1, 2, 3] }));
  assert.ok(sameProps({ a: [1, 'x'] }, { a: [1, 'x'] }));
  assert.ok(sameProps({ n: NaN }, { n: NaN }));
});

test('ref 객체(키가 current 하나)는 정체로만: 다른 ref 를 받으면 다시 그림', () => {
  const a = React.createRef();
  const b = React.createRef();
  assert.ok(!sameProps({ inputRef: a }, { inputRef: b }), '안의 값이 같아도(null) 다른 ref');
  assert.ok(sameProps({ inputRef: a }, { inputRef: a }));
  assert.ok(!sameProps({ inputRef: { current: 1 } }, { inputRef: { current: 1 } }));
  // 요소의 ref 속성(React 19 props.ref)도 정체로
  assert.ok(!sameProps({ children: h('input', { ref: a }) }, { children: h('input', { ref: b }) }));
  // current 말고 다른 키도 있는 평범한 객체는 여전히 값으로
  assert.ok(sameProps({ v: { current: 1, other: 2 } }, { v: { current: 1, other: 2 } }));
});

test('너무 깊은 값은 정체로만(깊이 제한)', () => {
  let a = { v: 1 }; let b = { v: 1 };
  for (let i = 0; i < MAX_DEPTH + 1; i++) { a = { a }; b = { a: b }; }
  assert.ok(!sameValue(a, b));
  assert.ok(sameValue({ a: { v: 1 } }, { a: { v: 1 } }));
});

test('memo 의 비교 함수로 붙음', () => {
  const Leaf = React.memo(function Leaf() { return null; }, sameProps);
  assert.equal(Leaf.compare, sameProps);
});

test('keepShape: 내용이 같으면 지난 객체, 다르면 새 객체', async () => {
  const { keepShape } = await import('../src/lib/sameProps.js');
  const ref = { current: undefined };
  const a = keepShape(ref, { mine: [{ id: 1, checks: { plans: 1 } }], count: 1 });
  const b = keepShape(ref, { mine: [{ id: 1, checks: { plans: 1 } }], count: 1 });
  assert.equal(a, b);
  const c = keepShape(ref, { mine: [{ id: 1, checks: { plans: 2 } }], count: 1 });
  assert.notEqual(c, a);
  assert.equal(ref.current, c);
});

test('memoHandlers: on* 처리 함수는 늘 같은 대리 함수이고 부르면 마지막 함수를 부름(한 겹 안 요소·객체 포함)', async () => {
  const { proxyHandlers, isHandlerProp } = await import('../src/lib/memoHandlers.js');
  const cache = new Map();
  const calls = [];
  const latest = { current: null };
  const make = (tag) => ({
    label: 'x',
    onSelect: (id) => calls.push([tag, 'select', id]),
    onMissing: null,
    renderItem: () => tag, // 그림 함수는 대리하지 않음
    resize: h(Glyph, { width: 3, onReset: () => calls.push([tag, 'reset']) }),
    quick: { n: 1, onThreads: () => calls.push([tag, 'threads']) },
  });
  latest.current = make('a');
  const one = proxyHandlers(latest.current, cache, latest);
  latest.current = make('b');
  const two = proxyHandlers(latest.current, cache, latest);
  assert.equal(one.onSelect, two.onSelect, '같은 대리 함수');
  assert.equal(two.onMissing, null, '없는 처리 함수는 그대로 없음(단추 숨김 규칙 유지)');
  assert.notEqual(one.renderItem, two.renderItem, '그림 함수는 정체 그대로');
  assert.ok(sameProps({ resize: one.resize, quick: one.quick }, { resize: two.resize, quick: two.quick }), '요소·객체 안의 처리 함수도 같은 대리 함수');
  one.onSelect(7); one.resize.props.onReset(); one.quick.onThreads();
  assert.deepEqual(calls, [['b', 'select', 7], ['b', 'reset'], ['b', 'threads']], '옛 대리 함수도 마지막 함수를 부름');
  assert.ok(isHandlerProp('onClick', () => 1));
  assert.ok(!isHandlerProp('online', () => 1));
  assert.ok(!isHandlerProp('onClick', null));
});

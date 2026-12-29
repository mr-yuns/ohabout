// 채널의 파일을 작업 공간 입력칸에 붙일 때 무엇을 붙일지(src/lib/postedPlan.js)
import assert from 'node:assert/strict';
import test from 'node:test';
import { postedPlan, skippedNotice } from '../src/lib/postedPlan.js';

const ids = (list) => list.map((r) => r.fileId);
const f = (fileId, auto) => ({ fileId, ...(auto ? { auto } : {}) });
const has = (r) => r.fileId === 'had';

test('이미 붙인 파일을 또 고르면 알리지 않고 넘어가고, 함께 고른 나머지는 붙임', () => {
  assert.deepEqual(postedPlan([f('had')], { has, free: 5 }), { list: [], left: 0, over: false });
  assert.deepEqual(ids(postedPlan([f('had'), f('a')], { has, free: 1 }).list), ['a'], '이미 붙인 것은 자리도 차지하지 않음');
});

test('직접 고른 것은 자리가 모자라면 모두 붙이지 않고, 딸려 온 것은 남는 자리만큼(겹친 것은 한 번)', () => {
  assert.equal(postedPlan([f('a'), f('b')], { has, free: 1 }).over, true);
  const got = postedPlan([f('a'), f('a', true), f('b', true), f('b', true), f('c', true), f('had', true)], { has, free: 2 });
  assert.deepEqual([ids(got.list), got.left, got.over], [['a', 'b'], 1, false]);
  assert.deepEqual(ids(postedPlan([f('a'), f('b')], { has, free: 1, companion: true }).list), ['a']);
});

test('딸려 온 파일이 붙지 않으면 어느 파일이 왜 빠졌는지: 까닭마다 묶고, 까닭에 이름이 있으면 되풀이하지 않음', () => {
  const big = '파일 하나는 20MB까지 첨부할 수 있어요. 영상.mov 파일이 더 커요.';
  assert.equal(skippedNotice([{ name: '영상.mov', why: big }]), big);
  assert.equal(skippedNotice([{ name: 'a.pdf', why: '파일을 받지 못했어요.' }, { name: '영상.mov', why: big }, { name: 'b.pdf', why: '파일을 받지 못했어요.' }]), `a.pdf, b.pdf 파일을 첨부하지 못했어요. 파일을 받지 못했어요. ${big}`);
  assert.equal(skippedNotice([{ name: 'a.pdf', why: '지금 첨부할 수 없는 파일이에요.' }]), 'a.pdf 파일을 첨부하지 못했어요.', '까닭을 모르면 이름만');
  assert.equal(skippedNotice([{ why: '' }]), '지금 첨부할 수 없는 파일이에요.', '이름도 모름');
});

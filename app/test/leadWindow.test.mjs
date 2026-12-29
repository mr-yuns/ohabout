// 여러 창 가운데 한 창만 맡기(src/lib/leadWindow.js): 주 창이 먼저, 닫히면 별도 창 하나가 이어받음
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leadWindow } from '../src/lib/leadWindow.js';
import { fakeLocks } from './support/fakeLocks.mjs';

const beat = () => new Promise((r) => { setImmediate(r); });

test('주 창이 있으면 주 창만, 닫히면 남은 창 하나, 다시 열리면 주 창이 도로 맡아요', async () => {
  const locks = fakeLocks(); const got = [];
  const open = (name, main) => leadWindow({ main, locks: locks.of(name), onLead: () => got.push(name) });
  const a = open('a', false); await beat();
  assert.deepEqual([a(), got], [true, ['a']], '주 창 없이 열린 별도 창');
  const main = open('main', true); const b = open('b', false); await beat();
  assert.deepEqual([main(), a(), b()], [true, false, false]);
  locks.release('main'); await beat();
  assert.equal([a(), b()].filter(Boolean).length, 1);
  locks.release('b'); await beat();
  assert.equal(a(), true, '주 창에 빼앗겼던 창도 다시 줄을 섬');
  locks.release('a'); await beat();
  const c = open('c', false); await beat(); locks.release('c');
  assert.equal(c(), true);
});

test('Web Locks 가 없으면 주 창만 맡아요', () => {
  assert.equal(leadWindow({ main: true, locks: null })(), true);
  assert.equal(leadWindow({ main: false, locks: null })(), false);
});

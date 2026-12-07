import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BANNER_KINDS, visibleBanners, loadDismissed, dismissBanner, bannerKey, roomScope } from '../src/lib/banners.js';

const memory = () => { const d = {}; return { d, getItem: (k) => d[k] ?? null, setItem: (k, v) => { d[k] = v; } }; };

test('켜진 안내만 정해진 순서로 나오고, 접을 수 있는 것만 dismissible', () => {
  const l = visibleBanners({ 'ai-draft': true, folder: true, 'key-wait': true });
  assert.deepEqual(l.map((b) => b.kind), ['key-wait', 'folder', 'ai-draft']);
  assert.deepEqual(l.map((b) => b.dismissible), [false, true, false]);
  // "AI를 정해 주세요" 안내는 없어짐(기본 AI로 시작): 켜져 있다고 넘겨도 나오지 않음
  assert.deepEqual(visibleBanners({ 'ai-setup': true }), []);
  assert.equal(BANNER_KINDS['ai-setup'], undefined);
});

test('접은 권유 안내는 빠지고, 접을 수 없는 상태 줄은 접은 기록이 있어도 남음', () => {
  const l = visibleBanners({ folder: true, archived: true, 'key-wait': true }, ['folder', 'archived', 'key-wait']);
  assert.deepEqual(l.map((b) => b.kind), ['key-wait', 'archived']);
});

test('접은 기록은 방·종류마다 저장하고 접을 수 없는 종류는 저장하지 않음', () => {
  const s = memory();
  const a = roomScope('https://x', 1, 5);
  assert.equal(dismissBanner(a, 'folder', s), true);
  assert.equal(dismissBanner(a, 'key-wait', s), false);
  assert.deepEqual(loadDismissed(a, s), ['folder']);
  assert.deepEqual(loadDismissed(roomScope('https://x', 1, 6), s), []);
  assert.deepEqual(loadDismissed(roomScope('https://x', 2, 5), s), []);
  assert.deepEqual(Object.keys(s.d), [bannerKey(a, 'folder')]);
});

test('저장소를 쓸 수 없어도 오류 없이 접지 않은 것으로 봄', () => {
  const broken = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); } };
  assert.deepEqual(loadDismissed('s', broken), []);
  assert.equal(dismissBanner('s', 'folder', broken), false);
  assert.ok(BANNER_KINDS.folder.dismissible);
});

// 미리보기 칸이 맨 아래를 지킴(MSP-13): 칸 폭뿐 아니라 글 목록 안쪽이 늘어나도(새 메시지 줄, 늦게 그려진 그림·링크 카드) 마지막 글이 보이는 자리에 있음.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { keepBottom } from '../src/lib/threadAnchor.js';

const real = globalThis.ResizeObserver;
afterEach(() => { globalThis.ResizeObserver = real; });

test('안쪽 높이가 늘면 맨 아래로 따라가고, 위로 올려 읽는 중이면 그대로 둠', () => {
  const made = [];
  globalThis.ResizeObserver = class { constructor(run) { this.run = run; this.seen = []; this.on = true; made.push(this); } observe(x) { this.seen.push(x); } disconnect() { this.on = false; } };
  const inner = { className: 'thread-inner' };
  const el = { scrollTop: 1422, scrollHeight: 2078, querySelector: (s) => (s === '.thread-inner' ? inner : null) };
  let stuck = true;
  const stop = keepBottom(el, () => stuck);
  assert.deepEqual(made[0].seen, [el, inner], '칸과 안쪽 글 목록을 모두 지켜봄');
  el.scrollHeight = 2112; // 새 메시지 줄이 늦게 들어와 34 늘어남
  made[0].run();
  assert.equal(el.scrollTop, 2112);
  stuck = false;
  el.scrollTop = 900;
  el.scrollHeight = 2300;
  made[0].run();
  assert.equal(el.scrollTop, 900, '올려 읽던 자리는 움직이지 않음');
  stop();
  assert.equal(made[0].on, false);
});

test('ResizeObserver 가 없거나 글 목록이 없으면 아무것도 하지 않음', () => {
  globalThis.ResizeObserver = undefined;
  assert.equal(keepBottom({}, () => true), undefined);
  globalThis.ResizeObserver = class {};
  assert.equal(keepBottom(null, () => true), undefined);
});

test('미리보기 칸이 이 방법을 씀(실제 대화는 Room.jsx 의 제 지켜보기에서 같은 두 곳을 봄)', () => {
  const src = (p) => readFileSync(new URL(`../src/components/${p}`, import.meta.url), 'utf8');
  assert.match(src('ChatPreview.jsx'), /useLayoutEffect\(\(\) => keepBottom\(thread\.current, \(\) => stick\.current\), \[\]\);/);
  assert.match(src('Room.jsx'), /ro\.observe\(el\.querySelector\('\.thread-inner'\)\);\s*ro\.observe\(el\);/);
});

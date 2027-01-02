// 목록 줄 밀기의 판단 규칙(src/ui/rowSwipe.js): 밀기인지, 얼마나 따라가는지, 놓으면 열림·닫힘·가득 밀기인지, 한 번에 한 줄만 열림.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import {
  ROW_SWIPE as O, claimOpen, closeOpenRow, fullDistance, openRowId, releaseOpen, restOffset, rowFullArmed, rowIntent, rowOffset, rowRelease, rowVelocity, sideOf, tilesWidth,
} from '../src/ui/rowSwipe.js';

const W = 390; // 줄 폭
const two = { lead: 2, trail: 2 };

test('밀기인지: 조금 움직이면 아직 모름, 가로가 뚜렷하면 밀기(양쪽), 세로면 스크롤', () => {
  assert.equal(rowIntent(3, 2), 'wait');
  assert.equal(rowIntent(-20, 4), 'swipe');
  assert.equal(rowIntent(20, 4), 'swipe', '오른쪽 밀기도(왼쪽 끝 동작)');
  assert.equal(rowIntent(4, 20), 'none');
  assert.equal(rowIntent(9, 8), 'wait', '비스듬하면 조금 더 지켜봄');
  assert.equal(rowIntent(12, 11), 'none', '비스듬히 아래로 가면 스크롤');
});

test('따라가기: 칸이 없는 쪽은 조금만, 칸이 있는 쪽은 줄 폭까지(가득 밀기), 가득 밀기가 없으면 칸 폭 합 뒤로 무겁게', () => {
  assert.equal(sideOf(10), 'lead');
  assert.equal(sideOf(-10), 'trail');
  assert.equal(sideOf(0), null);
  // 칸이 없는 쪽
  const none = rowOffset(200, { lead: 0, trail: 2 }, W);
  assert.ok(none > 0 && none <= O.rubberMax, `칸이 없으면 ${O.rubberMax}px 안: ${none}`);
  // 칸이 있는 쪽: 손을 그대로 따라가고 줄 폭에서 멈춤
  assert.equal(rowOffset(-100, two, W), -100);
  assert.equal(rowOffset(-1000, two, W), -W);
  // 가득 밀기가 없는 쪽: 칸 폭 합까지는 그대로, 그 뒤로는 무겁게(넘어도 조금만)
  const tiles = tilesWidth(2);
  assert.equal(rowOffset(tiles, two, W, O, { lead: false }), tiles);
  const far = rowOffset(tiles + 200, two, W, O, { lead: false });
  assert.ok(far > tiles && far <= tiles + O.rubberMax, `${far}`);
});

test('놓기: 칸 폭의 일부를 넘기면 열린 채 멈춤, 덜 밀면 닫힘, 바깥으로 튕기면 열림, 안쪽으로 튕기면 닫힘', () => {
  const tiles = tilesWidth(2);
  assert.deepEqual(rowRelease(-tiles * 0.6, 0, two, W), { open: 'trail', fire: null });
  assert.deepEqual(rowRelease(tiles * 0.6, 0, two, W), { open: 'lead', fire: null });
  assert.deepEqual(rowRelease(-20, 0, two, W), { open: null, fire: null });
  assert.deepEqual(rowRelease(-30, -0.6, two, W), { open: 'trail', fire: null }, '왼쪽으로 빠르게 튕김');
  assert.deepEqual(rowRelease(-tiles * 0.8, 0.6, two, W), { open: null, fire: null }, '여는 쪽 반대로 튕겨 닫음');
  assert.deepEqual(rowRelease(-200, 0, { lead: 2, trail: 0 }, W), { open: null, fire: null }, '칸이 없는 쪽은 열리지 않음');
  // 열린 채 멈추는 자리
  assert.equal(restOffset('trail', two), -tiles);
  assert.equal(restOffset('lead', { lead: 1 }), O.tile);
  assert.equal(restOffset(null, two), 0);
});

test('가득 밀기: 줄 폭의 60% 또는 칸 폭 합 + 여유를 넘겨 놓으면 가장자리 칸의 동작, 넘기 전에 미리 알림(armed)', () => {
  const full = fullDistance(2, W);
  assert.equal(full, Math.max(tilesWidth(2) + O.fullExtra, W * O.fullAt));
  assert.equal(rowFullArmed(-(full - 1), two, W), false);
  assert.equal(rowFullArmed(-full, two, W), true);
  assert.deepEqual(rowRelease(-full - 5, 0, two, W), { open: null, fire: 'trail' });
  assert.deepEqual(rowRelease(full + 5, 0, two, W), { open: null, fire: 'lead' });
  // 칸이 많아 칸 폭 합이 줄 폭의 60% 를 넘으면 그 뒤 여유만큼 더 밀어야 함
  assert.equal(fullDistance(4, 300), 4 * O.tile + O.fullExtra);
  // 가득 밀기를 끈 쪽은 걸리지 않음
  assert.equal(rowFullArmed(-W, two, W, O, { trail: false }), false);
});

test('놓기 직전 빠르기는 마지막 80ms 표본으로', () => {
  assert.equal(rowVelocity([]), 0);
  assert.equal(rowVelocity([{ t: 0, x: 100 }, { t: 200, x: 0 }, { t: 240, x: -40 }]), -1);
});

test('한 번에 한 줄만 열림: 다른 줄이 열리면 앞의 줄을 닫음', () => {
  const closed = [];
  claimOpen('room:1', () => closed.push(1));
  assert.equal(openRowId(), 'room:1');
  claimOpen('room:1', () => closed.push('again'));
  assert.deepEqual(closed, [], '같은 줄은 닫지 않음');
  claimOpen('task:a', () => closed.push('a'));
  assert.deepEqual(closed, ['again']);
  assert.equal(openRowId(), 'task:a');
  closeOpenRow();
  assert.deepEqual(closed, ['again', 'a']);
  releaseOpen('task:a');
  assert.equal(openRowId(), null);
});

test('화면 쪽: 움직임 줄이기에서는 옮겨 가는 움직임 없음, 칸은 토큰 색만, 화면 읽기에는 칸을 숨기고 [동작 더 보기] 단추', () => {
  const css = readFileSync(new URL('../src/ui/rowActions.css', import.meta.url), 'utf8');
  assert.match(css, /html\[data-reduced-motion\]\) \.swipe-row > \.row-body/);
  assert.match(css, /touch-action: pan-y/);
  assert.match(css, /\.row-act\.accent \{ background: var\(--accent\); color: var\(--on-accent\); \}/);
  // 밀기에는 되돌릴 수 없는 동작이 없어요(B4). 빨간 칸은 지운 뒤 [되돌리기]가 뜨는 화면에서만 써요.
  assert.doesNotMatch(css, /\.row-act\.warn/);
  const ui = new URL('../src/ui/', import.meta.url);
  const red = readdirSync(ui).filter((f) => /\.jsx?$/.test(f)).map((f) => [f, readFileSync(new URL(f, ui), 'utf8')])
    .filter(([, src]) => /icon: '\w+', tone: 'danger', label: /.test(src));
  assert.deepEqual(red.map(([f]) => f), ['BotMemory.jsx', 'MyStyle.jsx']);
  for (const [f, src] of red) assert.match(src, /label: t\('[\w.]*undo'\), onClick:/, f);
  assert.match(css, /\.row-act\.neutral \{ background: var\(--chip\)/);
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ''), /#[0-9a-f]{3,8}\b|rgba?\(/i, '색 값을 직접 쓰지 않음');
  const row = readFileSync(new URL('../src/ui/SwipeRow.jsx', import.meta.url), 'utf8');
  assert.match(row, /className="row-acts lead" aria-hidden="true"/);
  assert.match(row, /className="row-acts trail" aria-hidden="true"/);
  assert.match(row, /className="sr-only" onClick=\{onMenu\}/);
  assert.match(row, /tabIndex=\{-1\}/);
  const js = readFileSync(new URL('../src/ui/rowSwipe.js', import.meta.url), 'utf8');
  assert.match(js, /haptic\('select'\)/, '가득 밀기 문턱을 넘으면 진동');
  assert.match(js, /addEventListener\('scroll', onScroll, true\)/, '굴리면 닫힘');
});

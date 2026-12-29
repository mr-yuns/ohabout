// 긴 글 목록을 나눠 그리기(PF-01·PF-02·PF-06): 첫 그림은 화면을 채울 만큼만, 나머지는 장면마다 조금씩
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildItems, fillNext, fillRange, firstFill, previewFloor, FILL_STEP, FIRST_ROWS } from '../src/lib/roomItems.js';
import { scrollPlan } from '../src/lib/roomCache.js';

const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
const msgs = (n, from = 1) => Array.from({ length: n }, (_, i) => ({ id: from + i, kind: 'chat', authorId: (i % 3) + 1, body: String(i), createdAt: new Date(Date.UTC(2026, 10, 15, 0, 0, i * 30)).toISOString() }));
const rows = FIRST_ROWS;
const shown = (items, fill) => { const [a, b] = fillRange(items, fill); return items.slice(a, b); };
const has = (list, id) => list.some((it) => it.m?.id === id);
// 끝까지 채우며 장면마다 새로 그린 항목 수를 모아요
const run = (items, fill, opt) => {
  const added = [];
  let [a, b] = fillRange(items, fill);
  while (fill) {
    fill = fillNext(items, fill, opt);
    const [x, y] = fill ? fillRange(items, fill) : [opt?.floor || 0, items.length];
    assert.ok(x <= a && y >= b, '그린 것을 다시 빼지 않음');
    added.push(a - x + (y - b));
    [a, b] = [x, y];
  }
  return { added, a, b };
};

test('첫 그림: 끝쪽 몇 줄만, 줄이 적으면 모두', () => {
  assert.ok(rows <= 30 && FILL_STEP <= 20, String(rows)); // 한 장면에 만드는 글 수: 예전에는 120~150개라 50~75ms 멈췄어요
  const items = buildItems(msgs(120)); // 방을 처음 열면 받는 양
  const fill = firstFill(items, { rows });
  assert.equal(shown(items, fill).length, rows);
  assert.ok(has(shown(items, fill), 120));
  assert.equal(firstFill(buildItems(msgs(rows)), { rows }), null);
  assert.equal(firstFill([], { rows }), null);
});

test('채우기: 장면마다 FILL_STEP 이하로 빠짐없이, 720건도 같게', () => {
  for (const n of [120, 480, 720]) {
    const items = buildItems(msgs(n));
    const fill = firstFill(items, { rows });
    const { added, a, b } = run(items, fill);
    assert.ok(added.every((x) => x > 0 && x <= FILL_STEP), added.join(','));
    assert.deepEqual([a, b], [0, items.length]);
  }
});

test('보던 자리: 위로 올려 읽던 방은 보던 글 둘레만 먼저, 아래를 먼저 채우고 위를 채움', () => {
  const items = buildItems(msgs(480));
  const view = { stick: false, anchorId: 200, anchorOff: 10, lastId: 480 };
  const fill = firstFill(items, { view, rows });
  const first = shown(items, fill);
  assert.ok(has(first, 200) && has(first, 195)); // 보던 글과 그 위 여유
  assert.ok(first.length <= rows + 20, String(first.length));
  const at = first.findIndex((it) => it.m?.id === 200);
  assert.ok(first.length - at >= rows - 1, '보던 글 아래로 화면을 채움');
  assert.equal(scrollPlan(view, { hasAnchor: has(first, 200) }), 'anchor');
  const next = fillNext(items, fill);
  assert.equal(fillRange(items, next)[0], fillRange(items, fill)[0]); // 아래부터
  const { added, a, b } = run(items, fill);
  assert.ok(added.every((x) => x > 0 && x <= FILL_STEP), added.join(','));
  assert.deepEqual([a, b], [0, items.length]);
});

test('새 메시지 줄·찾아간 글은 첫 그림에 꼭 들어가고, 맨 아래를 보던 방은 끝까지', () => {
  const line = buildItems(msgs(480), 300);
  assert.ok(shown(line, firstFill(line, { rows })).some((it) => it.type === 'new'));
  assert.ok(has(shown(line, firstFill(line, { rows })), 480)); // 처음 여는 방: 줄이 있어도 끝까지(줄이 없으면 맨 아래로 가므로)
  const items = buildItems(msgs(480));
  assert.ok(has(shown(items, firstFill(items, { rows, focusId: 5 })), 5));
  const stick = firstFill(items, { rows, view: { stick: true, anchorId: 465, lastId: 480 } });
  assert.ok(has(shown(items, stick), 480) && has(shown(items, stick), 465));
  assert.ok(shown(items, stick).length <= rows + 12, String(shown(items, stick).length)); // 보던 글 위 여유(12줄)까지만
  // 보던 글이 지워져 없으면 맨 아래로 가므로 끝까지
  assert.ok(has(shown(items, firstFill(items, { rows, view: { stick: false, anchorId: 9999 } })), 480));
});

test('채우는 사이 새 글이 오거나 앞쪽이 덜어 내져도 같은 글에서 이어져요', () => {
  const items = buildItems(msgs(480));
  const fill = firstFill(items, { rows });
  const more = buildItems(msgs(482));
  assert.ok(has(shown(more, fill), 482));
  assert.equal(shown(more, fill).length, rows + 2);
  const trimmed = buildItems(msgs(300, 181)); // 1~180 이 덜어 내짐
  assert.equal(shown(trimmed, fill)[0].m?.id ?? shown(trimmed, fill)[1].m.id, shown(items, fill)[0].m?.id ?? shown(items, fill)[1].m.id);
  assert.deepEqual(fillRange(items, { top: 9999, n: 0, last: null, m: 0 }), [0, 480 + items.length - 480]); // 기준 글이 없으면 모두
});

test('위로 불러온 옛 글(240건): 받은 그림에는 붙이지 않고 다음 장면부터 보던 맨 앞 글 바로 위에', () => {
  const items = buildItems(msgs(480));
  const older = { top: 241, n: 0 };
  assert.equal(shown(items, older)[0].m.id, 241);
  const { added, a } = run(items, older);
  assert.ok(added.every((x) => x > 0 && x <= FILL_STEP), added.join(','));
  assert.equal(a, 0);
});

test('아래로 이어 읽은 뒤쪽 글(120건): 받은 그림에는 붙이지 않고 다음 장면부터 보던 마지막 글 바로 아래에', () => {
  const items = buildItems(msgs(480, 121)); // 앞쪽 120건을 덜어 내고 뒤쪽 120건이 붙은 범위
  const fill = { top: 121, n: Infinity, last: 480, m: 0 };
  assert.equal(shown(items, fill).at(-1).m.id, 480);
  assert.equal(shown(items, fill)[0], items[0]); // 위쪽은 그대로 모두(날짜 줄까지)
  const { added, a, b } = run(items, fill);
  assert.ok(added.every((x) => x > 0 && x <= FILL_STEP), added.join(','));
  assert.deepEqual([a, b], [0, items.length]);
});

test('미리보기 칸: 끝쪽 120항목까지만 채워요(보던 글은 들어가게)', () => {
  const items = buildItems(msgs(480));
  const floor = previewFloor(items);
  assert.equal(items.length - floor, 120);
  const { a, b, added } = run(items, firstFill(items, { rows }), { floor });
  assert.deepEqual([a, b], [floor, items.length]);
  assert.ok(added.every((x) => x > 0 && x <= FILL_STEP), added.join(','));
  assert.ok(has(items.slice(previewFloor(items, { anchorId: 100 })), 80));
  assert.equal(previewFloor(buildItems(msgs(130))), 0);
});

test('화면: 실제 대화와 미리보기 칸이 같은 훅을 쓰고, 덜 붙인 끝은 맨 아래로 치지 않아요', () => {
  const room = read('components/Room.jsx'), preview = read('components/ChatPreview.jsx'), hook = read('lib/useItemFill.js');
  for (const src of [room, preview]) assert.match(src, /useItemFill\(items, thread, \(\) => firstFill\(items, \{ view: views\?\.view\(room\.id\)/);
  // 여는 자리는 settle 이 맞추고 다 붙일 때까지 지킴(test/itemFillScroll.test.mjs). 그동안은 보던 자리로 적지 않음(잘린 자리를 적으면 열 때마다 밀림)
  for (const src of [room, preview]) assert.match(src, /\n    settle\(plan === 'anchor' \? \{ anchorId: view\.anchorId, anchorOff: view\.anchorOff \|\| 0 \} : plan\);\n/);
  assert.match(room, /if \(!el \|\| !views \|\| held\(\)\) return;/);
  assert.match(room, /useLayoutEffect\(\(\) => \{ if \(!older\) remember\(\); \}, \[!older\]\);/);
  assert.match(preview, /messages\.length === 0 \|\| held\(\)\) return;/);
  assert.match(hook, /const filled = \(el, cut\) => \(cut \? el\.scrollHeight - el\.scrollTop : el\.scrollHeight\) >= el\.clientHeight \+ 200;/);
  // 채우는 동안 위쪽 이어 불러오기는 쉼. content-visibility 는 쓰지 않음(높이 어림이 스크롤을 흔듦)
  assert.match(room, /snap\.hasMore && !loadingOlder && !older && !prepend\.current && !topLocked\) \{/);
  assert.doesNotMatch(room, /content-visibility|contentVisibility/);
  assert.match(room, /if \(appended\.current && !toLatest\.current && !older && messages\.some\(\(m\) => m\.id === seenEnd\)\) setOlder\(\{ top: messages\[0\]\.id, n: Infinity, last: seenEnd, m: 0 \}\);/);
  // 아래쪽을 덜 붙인 동안: 맨 아래 지키기(읽음)·뒤쪽 이어 불러오기를 켜지 않음
  assert.match(room, /const v = on && !hasNewerRef\.current && !cutRef\.current;/);
  assert.match(room, /if \(snap\.hasNewer && !cutRef\.current && !loadingOlder/);
  assert.match(preview, /stick\.current = !cut && el\.scrollHeight/);
  // 아직 붙이지 않은 글로 가면 남은 글을 모두 그린 뒤 찾음
  assert.match(room, /latest\.current\.byId\?\.has\(id\) && fillAll\(\)/);
  // 아래쪽을 덜 그린 동안 [맨 아래로]·내가 보낸 글(예전 범위에서 보낸 글도)·최신 쪽을 받음: 지금 끝이 아니라 진짜 끝으로
  assert.match(room, /if \(cutRef\.current\) \{ setNewBelow\(false\); return void toEnd\(\); \}/);
  assert.match(room, /if \(cutRef\.current\) toEnd\(\);[^\n]*\n\s*else followNewMessage\(el, cid \?/);
  assert.match(room, /if \(cutRef\.current\) toEnd\(\);[^\n]*\n\s*else followNewMessage\(el, el\.querySelector/);
  assert.match(room, /if \(cutRef\.current\) return void toEnd\(\);\n\s*el\.querySelector\(`\[data-cid=/);
  // 채우는 동안에는 굴러가지 않고 바로 옮김: 붙일 때마다 자리를 맞추면 굴러가기가 멈춰요
  assert.match(room, /const smooth = !instant && !fillRef\.current &&/);
  assert.match(room, /behavior: fillRef\.current \|\| window\.matchMedia/);
});

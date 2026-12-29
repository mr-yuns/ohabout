// 이모지 판의 글쇠와 초점: 보이는 줄만 그려도 글쇠는 목록 전체에서 움직이고, 굴려도 초점을 잃지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadMac, mac } from './support/macScreen.mjs';

const mods = await loadMac({ EmojiPicker: 'src/components/EmojiPicker.jsx', Menu: 'src/ui.jsx#Menu' });

async function picker(t) {
  const v = await mac(t, mods);
  const make = v.doc.createElement;
  v.doc.createElement = (tag) => Object.assign(make(tag), { clientHeight: 360 }); // 판 높이(이만큼만 그려요)
  const anchor = v.doc.createElement('button');
  v.doc.body.appendChild(anchor);
  await v.open(() => v.h(mods.Menu, { anchor, onClose() {} }, v.h(mods.EmojiPicker, { menu: true, onPick() {} })), {}); // 앱처럼 메뉴 안에: 글쇠는 판이 먼저, 그다음 메뉴가 받아요
  for (let i = 0; i < 200 && !v.all('.emoji-list')[0].querySelectorAll('.emoji-btn').length; i++) await v.run(() => new Promise((r) => setTimeout(r, 10)));
  const at = () => v.doc.activeElement;
  return {
    ...v, at, cell: () => at()?.getAttribute('data-cell'), place: () => [Number(at().getAttribute('aria-posinset')), Number(at().getAttribute('aria-setsize'))],
    key: (key) => v.run(() => {
      const target = at();
      let stopped = false;
      for (let n = target; n && !stopped; n = n.parentNode) v.propsOf(n).onKeyDown?.({ key, target, currentTarget: n, nativeEvent: {}, preventDefault() {}, stopPropagation() { stopped = true; } });
    }),
    bottom: () => { const row = at().parentNode; return parseFloat(row.style.top) + 38 >= parseFloat(v.all('.emoji-list')[0].style.height); }, // 목록의 맨 끝 줄인지
    focus: (el) => v.run(() => { el.focus(); let n = el; while (n && !v.propsOf(n).onFocus) n = n.parentNode; if (n) v.propsOf(n).onFocus({ target: el, currentTarget: n }); }),
    roll: (top) => v.run(() => { const el = v.all('.emoji-scroll')[0]; el.scrollTop = top; v.propsOf(el).onScroll({ currentTarget: el }); }),
    search: () => v.all('.emoji-search')[0],
  };
}

test('글쇠로 고른 뒤 멀리 굴려도 초점이 그대로이고, 다음 ↓ 는 그 아래 줄로 이어져요', async (t) => {
  const v = await picker(t);
  const grid = v.all('.emoji-list')[0].querySelectorAll('.emoji-btn');
  await v.focus(grid[0]);
  const under = grid[8].getAttribute('aria-label');
  const name = v.at().getAttribute('aria-label');
  await v.roll(30000);
  assert.notEqual(v.at(), v.doc.body, '굴려도 초점이 사라지지 않아요');
  assert.equal(v.at().getAttribute('aria-label'), name);
  await v.key('ArrowDown');
  assert.equal(v.at().getAttribute('aria-label'), under);
});

test('검색칸의 ↑ 와 목록의 End 는 그려진 끝이 아니라 목록의 맨 끝으로, Home 은 맨 앞, 맨 위의 ↑ 는 검색칸으로', async (t) => {
  const v = await picker(t);
  v.search().focus();
  await v.key('ArrowUp');
  assert.ok(v.bottom(), '그려진 끝이 아니라 목록의 끝');
  let [n, total] = v.place();
  assert.ok(total > 1000, `전체 ${total}`);
  assert.equal(n, total);
  await v.key('Home');
  [n] = v.place();
  assert.equal(n, 1);
  await v.key('ArrowRight');
  assert.equal(v.place()[0], 2);
  await v.key('End');
  assert.ok(v.bottom());
  [n, total] = v.place();
  assert.equal(n, total);
  await v.key('Home');
  await v.key('ArrowUp');
  assert.equal(v.at(), v.search());
});

test('맨 끝에서 End 를 한 번 더 눌러도, 그다음 굴리기가 끝으로 되돌아가지 않아요', async (t) => {
  const v = await picker(t);
  v.search().focus();
  await v.key('ArrowUp');
  const last = v.at();
  const focus = last.focus;
  last.focus = function (...a) { if (v.at() !== last) focus.apply(this, a); }; // 브라우저처럼: 이미 초점이 있으면 focus 이벤트가 다시 오지 않아요
  for (let i = 0; i < 3; i++) await v.key('End');
  await v.roll(3000);
  assert.ok([last, v.doc.body].includes(v.at()), '맨 끝을 새로 그려 초점을 다시 옮기지 않아요');
});

test('찾은 것이 있을 때도 ↑ 는 찾은 것의 맨 끝으로', async (t) => {
  const v = await picker(t);
  await v.type('.emoji-search', 'face');
  await v.settle();
  v.search().focus();
  await v.key('ArrowUp');
  assert.ok(v.bottom());
  const [n, total] = v.place();
  assert.ok(total > 60);
  assert.equal(n, total);
});

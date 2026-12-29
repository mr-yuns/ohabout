// 그림 미리보기의 크기와 초점: 창에 맞췄을 때 정말 줄어드는 긴 그림만 폭에 맞춰 열고, 창 크기를 바꾸면 다시 보고, 단추가 사라져도 초점은 창 안에.
// 파일을 불러오는 동안의 창 너비는 확장자로 미리 정해요(다 받은 뒤 줄어들지 않게).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadMac, mac } from './support/macScreen.mjs';

const mods = await loadMac({ FilePreview: 'src/components/FilePreview.jsx' });
const FIT = '창에 맞춤';
const ZOOM = '확대';

/** 크기가 [w, h] 인 그림을 창 [너비, 높이]에서 열어요. 배치는 styles.css 와 같게 셈해요(창에 맞춤: 폭과 높이 - 110 안으로) */
async function picture(t, [w, h], [innerWidth, innerHeight]) {
  const v = await mac(t, mods);
  const resized = new Set();
  Object.assign(v.view, { innerWidth, innerHeight, addEventListener: (type, fn) => { if (type === 'resize') resized.add(fn); }, removeEventListener: (type, fn) => { if (type === 'resize') resized.delete(fn); } });
  globalThis.Image = class { decode() { return Promise.resolve(); } };
  t.after(() => { delete globalThis.Image; });
  const source = { key: 'x', preview: async () => ({ kind: 'image', src: 'data:image/png;base64,AA', size: 10 }) };
  await v.open(mods.FilePreview, { file: { id: 'a', name: 'a.png' }, source, onClose() {} });
  await v.settle();
  const img = v.all('.preview-image')[0];
  const has = (c) => img.className.split(' ').includes(c);
  const scale = () => (has('big') ? (has('long') ? Math.min(1, v.view.innerWidth / w) : 1) : Math.min(1, v.view.innerWidth / w, (v.view.innerHeight - 110) / h));
  for (const [k, get] of Object.entries({ naturalWidth: () => w, naturalHeight: () => h, clientWidth: () => Math.round(w * scale()), clientHeight: () => Math.round(h * scale()), parentNode: () => ({ offsetWidth: v.view.innerWidth }) })) Object.defineProperty(img, k, { get, configurable: true });
  await v.on(img, 'onLoad');
  return {
    ...v, img, has,
    zooms: () => [FIT, ZOOM].filter((name) => v.button(name)),
    resize: async (iw, ih) => { Object.assign(v.view, { innerWidth: iw, innerHeight: ih }); await v.run(() => { for (const fn of [...resized]) fn(); }); },
  };
}

test('다 들어가는 긴 그림에는 바꿀 것이 없고, 휴대폰 한 화면은 보통 그림처럼 창에 맞춰 열어요', async (t) => {
  const small = await picture(t, [260, 700], [1280, 900]); // 비율 2.7, 창에 다 들어감
  assert.deepEqual([small.zooms(), small.has('big'), small.has('long'), small.has('can-zoom')], [[], false, false, false]);
});
for (const size of [[1080, 2400], [1170, 2532]]) {
  test(`휴대폰 한 화면(${size.join('x')})은 창에 맞춰 열고 [확대]부터`, async (t) => {
    const v = await picture(t, size, [1280, 900]);
    assert.deepEqual([v.zooms(), v.has('big'), v.has('long')], [[ZOOM], false, false]);
    await v.press(ZOOM);
    assert.deepEqual([v.zooms(), v.has('big')], [[FIT], true]);
  });
}
test('아주 긴 그림은 폭에 맞춰 열고 [창에 맞춤]부터', async (t) => {
  const v = await picture(t, [1120, 3482], [1280, 900]);
  assert.deepEqual([v.zooms(), v.has('big'), v.has('long')], [[FIT], true, true]);
  await v.press(FIT);
  assert.deepEqual([v.zooms(), v.has('big')], [[ZOOM], false]);
});

test('창 크기를 바꾸면 다시 봐요: 다 들어가면 단추가 사라지고 초점은 [닫기]로, 줄이면 다시 생겨요', async (t) => {
  const v = await picture(t, [400, 1100], [1280, 900]);
  assert.deepEqual(v.zooms(), [FIT]);
  v.button(FIT).focus();
  await v.resize(1280, 1400);
  assert.deepEqual([v.zooms(), v.has('big')], [[], false]);
  assert.equal(v.doc.activeElement.getAttribute('aria-label'), '닫기');
  await v.resize(1280, 900);
  assert.deepEqual([v.zooms(), v.has('big')], [[FIT], true]);
});
test('키운 보통 그림도 창을 넓혀 다 들어가면 단추가 사라지고 초점은 [닫기]로', async (t) => {
  const v = await picture(t, [1600, 900], [1280, 900]);
  (await v.press(ZOOM)).focus();
  assert.deepEqual(v.zooms(), [FIT]);
  await v.resize(1800, 1200);
  assert.deepEqual([v.zooms(), v.has('big')], [[], false]);
  assert.equal(v.doc.activeElement.getAttribute('aria-label'), '닫기');
});

for (const [size, wide] of [[[1200, 691], 1280], [[1600, 641], 1700], [[2000, 700], 1990], [[700, 1901], 1280]]) {
  test(`확대한 채 창 높이가 그림(${size.join('x')})에 딱 맞아떨어지는 자리를 지나도 모양이 뒤집히며 맴돌지 않아요`, async (t) => {
    const v = await picture(t, size, [wide, size[1] + 100]);
    if (v.button(ZOOM)) await v.press(ZOOM);
    let turns = 0;
    let was = v.has('big');
    for (let high = size[1] + 100; high <= size[1] + 114; high++) {
      await v.resize(wide, high);
      if (v.has('big') !== was) { turns++; was = v.has('big'); }
    }
    assert.ok(turns <= 1, `${turns}번 뒤집힘`);
    assert.equal(v.has('big'), size[0] - wide > 1, '다 들어가면 창에 맞춘 모습');
  });
}
test('맞춘 크기가 반올림으로 1픽셀 다르게 재져도 확대가 맴돌지 않아요', async (t) => {
  const v = await picture(t, [1200, 691], [1280, 800]);
  const width = Object.getOwnPropertyDescriptor(v.img, 'clientWidth').get;
  Object.defineProperty(v.img, 'clientWidth', { configurable: true, get: () => width() - (v.has('big') ? 0 : 2) });
  for (let high = 798; high <= 804; high++) await v.resize(1280, high);
  assert.equal(v.zooms().length, 1);
  await v.press(v.zooms()[0]);
  for (let high = 804; high >= 798; high--) await v.resize(1280, high);
  assert.equal(v.zooms().length, 1);
});

// ── 불러오는 동안의 너비 ──
const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
/** styles.css 가 이 창에 주는 너비: 좁은 창(440px)인지 */
const narrow = (cls) => {
  const [, kinds, not] = css.match(/\.modal\.preview:is\(([^)]*(?:\([^)]*\)[^)]*)*)\)(:not\(\.wide\))? \{ width: 440px; \}/);
  const has = (c) => cls.split(' ').includes(c);
  return kinds.split(',').some((k) => has(k.trim().match(/^\.([\w-]+)/)[1]) && !(k.includes(':not(.wide)') && has('wide'))) && !(not && has('wide'));
};
for (const [name, view, wide] of [
  ['설계.zip', { kind: 'none' }, false], ['자료.hwp', { kind: 'none' }, false], ['이름만', { kind: 'none' }, false],
  ['a.md', { kind: 'text', text: '글' }, true], ['main.go', { kind: 'text', text: 'x' }, true], ['계약.pdf', { kind: 'pdf', pages: [], total: 0 }, true], ['깨진.pdf', { kind: 'none', note: '열 수 없어요.' }, true],
]) {
  test(`${name}: 불러오는 동안과 다 받은 뒤의 너비가 같아요`, async (t) => {
    const v = await mac(t, mods);
    let done;
    await v.open(mods.FilePreview, { file: { id: name, name }, source: { key: 'x', preview: () => new Promise((r) => { done = r; }) }, onClose() {} });
    const cls = () => v.all('.preview')[0].className;
    assert.match(cls(), /k-loading/);
    assert.equal(narrow(cls()), !wide);
    await v.run(() => done(view));
    assert.match(cls(), new RegExp(`k-${view.kind}`));
    assert.equal(narrow(cls()), !wide);
  });
}

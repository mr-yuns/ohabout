// 크기를 아는 답 글 그림의 자리(.md-image.sized): 두 앱의 스타일 규칙으로 칸을 셈해, 받기 전의 칸과 받은 뒤의 칸이 같은지 봐요(대화가 밀리지 않게).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const REM = 16;
/** 선택자 하나의 선언들 { 이름: 값 } (없으면 {}) */
function rule(css, selector) {
  const at = css.search(new RegExp(`(^|\\n)${selector.replace(/[.]/g, '\\.')} \\{`));
  if (at < 0) return {};
  const open = css.indexOf('{', at);
  return Object.fromEntries(css.slice(open + 1, css.indexOf('}', open)).split(';').map((x) => x.split(/:(.*)/s).map((v) => v?.trim())).filter(([k]) => k));
}
/** 길이 값 → px. 이 규칙들에 쓰인 min()·곱하기·나누기·px·rem·%·var() 만 */
const px = (value, { room, w, h }) => new Function('min', `return ${value.replace(/var\(--iw\)/g, w).replace(/var\(--ih\)/g, h).replace(/([\d.]+)rem/g, `($1*${REM})`).replace(/([\d.]+)px/g, '$1').replace(/([\d.]+)%/g, `($1/100*${room})`)}`)(Math.min);

/** 칸의 크기. own: 요소가 스스로 가진 크기(받은 그림), 없으면 받기 전 */
function box(css, classes, { room, w, h, own }) {
  const d = Object.assign({}, ...classes.map((c) => rule(css, c)));
  const at = { room, w, h };
  const ratio = d['aspect-ratio'] ? new Function(`return ${d['aspect-ratio'].replace(/var\(--iw\)/g, w).replace(/var\(--ih\)/g, h)}`)() : own ? w / h : 0;
  const maxW = px(d['max-width'], at);
  const maxH = px(d['max-height'], at);
  const auto = (v) => !v || v === 'auto';
  let width = auto(d.width) ? (own ? w : 0) : px(d.width, at);
  let height = auto(d.height) ? (ratio ? width / ratio : 0) : px(d.height, at);
  if (width > maxW) { width = maxW; if (auto(d.height) && ratio) height = width / ratio; }
  if (height > maxH) { height = maxH; if (auto(d.width) && ratio) width = height * ratio; }
  return { width, height, maxW, maxH };
}

const APPS = {
  Mac: { css: readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8'), waiting: ['.md-image', '.md-image-wait', '.md-image.sized'] },
  iPhone: { css: readFileSync(new URL('../../mobile/src/mobile.css', import.meta.url), 'utf8'), waiting: ['.md-image', '.md-image.sized'] }, // 폰에는 data 그림만 있어, 풀기 전의 그림이 기다리는 칸
};
for (const [name, { css, waiting }] of Object.entries(APPS)) {
  test(`${name}: 크기를 아는 그림은 받기 전과 뒤의 칸이 같고, 비율 그대로 가장 큰 칸 안에 듦`, () => {
    for (const [w, h] of [[1200, 600], [600, 1200], [300, 6000], [6000, 300], [40, 24], [420, 280]]) {
      for (const room of [240, 340, 900]) {
        const label = `${w}×${h}, 자리 ${room}`;
        const before = box(css, waiting, { room, w, h });
        const after = box(css, ['.md-image', '.md-image.sized'], { room, w, h, own: true });
        assert.ok(before.width > 0 && before.height > 0, label);
        assert.ok(Math.abs(before.width - after.width) < 0.01 && Math.abs(before.height - after.height) < 0.01, `${label}: ${JSON.stringify([before, after])}`);
        assert.ok(after.width <= after.maxW + 0.01 && after.height <= after.maxH + 0.01, label);
        assert.ok(after.width <= w + 0.01, `${label}: 작은 그림을 늘리지 않음`);
        assert.ok(Math.abs(after.width / after.height - w / h) / (w / h) < 0.01, `${label}: 찌그러지지 않음`);
      }
    }
  });
}

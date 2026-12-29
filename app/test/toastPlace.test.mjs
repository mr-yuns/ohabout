// 알림 줄(토스트)이 찾기 창의 입력칸과 결과를 덮지 않는 자리(lib/toastPlace.js, ui.jsx useToastPlace)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { toastTop, placeToast } from '../src/lib/toastPlace.js';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('찾기 창이 없거나 그 위에 자리가 있으면 CSS 의 자리 그대로, 없으면 찾기 창 바로 아래 8', () => {
  assert.equal(toastTop(40, 800, null), null, '찾기 창 없음');
  assert.equal(toastTop(40, 800, { top: 56, bottom: 512 }), null);
  assert.equal(toastTop(40, 800, { top: 8, bottom: 512 }), 520);
  assert.equal(toastTop(93, 560, { top: 8, bottom: 552 }), 459, '낮은 창에서는 앱 창 밖으로 나가지 않게');
});

test('맨 위에 뜬 것이 찾기 창일 때만 옮기고, 닫히거나 다른 창이 덮으면 원래 자리로', (t) => {
  const node = (cls, top, height, left, width) => ({ offsetTop: top, offsetHeight: height, offsetLeft: left, offsetWidth: width, matches: (sel) => sel === `.${cls}` });
  const palette = node('palette', 8, 504, 445, 640);
  const modal = node('modal', 80, 600, 360, 560);
  let open = [];
  const was = { document: globalThis.document, window: globalThis.window };
  globalThis.document = { querySelectorAll: (sel) => { assert.match(sel, /\.overlay:not\(\.ghost\)/, '사라지는 복제본은 빼고'); return open; } };
  globalThis.window = { innerHeight: 800 };
  t.after(() => { for (const k of ['document', 'window']) if (was[k] === undefined) delete globalThis[k]; else globalThis[k] = was[k]; });
  const style = {};
  const el = { offsetHeight: 40, style: { setProperty: (k, v) => { style[k] = v; }, removeProperty: (k) => { delete style[k]; } } };
  const at = (list) => { open = list; const box = placeToast(el); return [box, style['--toast-top'], el.style.left]; };
  assert.deepEqual(at([palette]), [palette, '520px', '765px'], '찾기 창 아래, 찾기 창의 가운데');
  assert.deepEqual(at([palette, modal]), [null, undefined, '']);
  assert.deepEqual(at([palette]), [palette, '520px', '765px']);
  assert.deepEqual(at([]), [null, undefined, '']);
  el.offsetHeight = 93;
  assert.deepEqual(at([modal]), [null, undefined, ''], '여러 줄이어도 대화상자의 첫 입력칸으로 내리지 않음');
});

test('알림 줄에 걸려 있고, 창이 열리고 닫히거나 크기가 바뀌면 다시 재요', () => {
  const app = read('src/App.jsx');
  assert.match(app, /useToastPlace\(toastBox\);/);
  assert.match(app, /<Leave kind="toast" key=\{toast\.slot \?\? toast\.id\} boxRef=\{toastBox\} /);
  const hook = read('src/ui.jsx').match(/export function useToastPlace\(ref\) \{[\s\S]*?\n\}/)[0];
  assert.match(hook, /openDialogs\.subs\.add\(soon\);/);
  assert.match(hook, /new ResizeObserver\(fit\)/);
  assert.match(hook, /window\.addEventListener\('resize', fit\);/);
  // 닫힌 뒤 잠깐 남는 복제본 때문에 맨 위로 튀었다가 내려오지 않게
  assert.match(read('src/shell.css'), /:root:has\(\.overlay:not\(\.ghost\)\) \{ --note-top: 8px; [^}]*--toast-top: calc\(8px \+ var\(--note-h\)\); \}/);
});

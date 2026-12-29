// 그림 크게 보기의 복사(⌘C·[복사])와 GIF 붙여넣기: 정지 그림과 GIF 원본을 함께 다룹니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readKoSource } from './koSource.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');

test('크게 보기: 글자를 고르지 않은 ⌘C(copy 이벤트)와 [복사] 단추가 그림을 복사하고, GIF 는 보이는 장면을 PNG 로 그려 원본과 함께 넘김', () => {
  const src = read('src/components/FilePreview.jsx');
  assert.match(src, /document\.addEventListener\('copy', onCopy\)/);
  assert.match(src, /if \(!holdsFocus\(root\.current\) \|\| String\(window\.getSelection\?\.\(\) \|\| ''\)\.trim\(\) \|\| e\.target\?\.closest\?\.\('input, textarea, \[contenteditable="true"\]'\)\) return;/);
  assert.match(src, /window\.room\.copyImage\(stillImage\(el, src\), \/\^data:image\\\/gif;\/\.test\(src\) \? src : ''\)/);
  // 줄인 그림이 보이는 동안(원본을 아직 못 받았거나 받지 못함)에는 원본을 받아 복사해요: 작은 그림을 원본인 것처럼 복사하지 않게
  assert.match(src, /if \(view\.small\) \{ src = await fullOf\(source, file\); el = await pictureOf\(src\); \}/);
  assert.match(src, /fullOf\(source, file, hold\)\.then\(\(src\) => \(\{ src \}\), \(\) => alive && thumbOf\(source, file\)\.then\(\(src\) => \(\{ src, small: true \}\)\)\)/);
  assert.match(src, /alive = false; leaveFull\(source, file, hold\);/); // 지나간 장은 줄이지 않게(lib/workLine.js)
  assert.match(src, /quick \? \{ kind: 'image', src: quick, small: true \} : null/);
  assert.match(src, /<IconButton label="이미지 복사" shortcut="⌘C" onClick=\{copyImage\}>/);
});

test('메인 프로세스: 정지 그림(PNG)과 GIF 원본을 한 번에 클립보드에 넣고, 붙여넣을 때 GIF 원본이 있으면 돌려줌', () => {
  const main = read('electron/main.mjs');
  assert.match(main, /const CLIPBOARD_GIF = 'electron application\/osclipboard;format="com\.compuserve\.gif"';/);
  assert.match(main, /await clipboard\.write\(\[new ClipboardItem\(parts\)\]\);/);
  assert.match(main, /handle\('clipboard:gif', async \(\) => \{\n  if \(!\(await clipboard\.has\(CLIPBOARD_GIF\)\)\) return null;/);
});

test('입력칸 붙여넣기: 정지 그림 한 장이 오면 클립보드의 GIF 원본을 먼저 찾아 붙임', () => {
  const src = read('src/components/Attach.jsx');
  assert.match(src, /const still = got\.length === 1 && \/\^image\\\/\(png\|tiff\)\$\/\.test\(got\[0\]\.type\);/);
  assert.match(src, /new File\(\[bytes\], `\$\{\(got\[0\]\.name \|\| 'image'\)\.replace\(\/\\\.\[\^\.\]\*\$\/, ''\)\}\.gif`, \{ type: 'image\/gif' \}\)/);
});

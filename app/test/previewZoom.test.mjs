// 이미지 미리보기의 원래 크기 전환(lib/previewZoom.js, components/FilePreview.jsx): 키보드로도 쓸 수 있고, 키울 것이 없는 작은 그림에는 보이지 않음
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { imageLong, imageShrunk, zoomLabel } from '../src/lib/previewZoom.js';

test('줄어든 그림에만 전환이 있음: 원래 크기가 보이는 크기보다 클 때만', () => {
  assert.equal(imageShrunk({ naturalWidth: 4096, naturalHeight: 2304, width: 1200, height: 675 }), true);
  assert.equal(imageShrunk({ naturalWidth: 800, naturalHeight: 3000, width: 213, height: 800 }), true); // 세로로 긴 그림
  assert.equal(imageShrunk({ naturalWidth: 320, naturalHeight: 200, width: 320, height: 200 }), false); // 이미 원래 크기
  assert.equal(imageShrunk({ naturalWidth: 321, naturalHeight: 200, width: 320, height: 200 }), false); // 반올림 차이
  assert.equal(imageShrunk({ naturalWidth: 0, naturalHeight: 0, width: 300, height: 200 }), false); // 아직 크기를 모름
  assert.equal(imageShrunk({ naturalWidth: 300, naturalHeight: 200, width: 0, height: 0 }), false);
  assert.equal(imageShrunk(), false);
  assert.deepEqual([zoomLabel(false), zoomLabel(true)], ['확대', '창에 맞춤']);
});

test('세로로 긴 화면 사진은 처음부터 폭에 맞춰 굴려 봄: 좁은 그림·보통 비율·아직 크기를 모르는 그림은 그대로', () => {
  const long = (naturalWidth, naturalHeight, height = 790) => imageLong({ naturalWidth, naturalHeight, height });
  assert.equal(long(1120, 3482), true);
  assert.equal(long(1200, 900), false);
  assert.equal(long(1170, 2532), false); // iPhone 화면 한 장
  assert.equal(long(1080, 2400), false); // Android 화면 한 장
  assert.equal(long(400, 1000), true); // 비율 2.5 부터
  assert.equal(long(400, 1000, 1000), false); // 창에 다 들어감
  assert.equal(long(100, 900), false); // 가느다란 그림을 크게 늘리지 않음
  assert.equal(imageLong(), false);
});

test('화면: 머리 줄의 단추로 전환(키보드), 키울 것이 없으면 단추도 확대 커서도 없고, 그림에는 title 을 두지 않음', () => {
  const src = readFileSync(new URL('../src/components/FilePreview.jsx', import.meta.url), 'utf8');
  assert.match(src, /\{kind === 'image' && canZoom && <IconButton label=\{zoomLabel\(big\)\} aria-pressed=\{big\} active=\{big\} onClick=\{toggleZoom\}>/);
  const img = src.match(/<img ref=\{img\}[^\n]+\/>/)[0];
  assert.ok(img.includes("className={`preview-image${canZoom ? ' can-zoom' : ''}${zoom ? ' big' : ''}${long ? ' long' : ''}`}") && img.includes('onClick={toggleZoom}'));
  assert.ok(!img.includes('title=')); // 말풍선은 앱의 Tip 을 쓰고, 여기서는 머리 줄 단추가 설명
  assert.match(src, /const canZoom = shrunk;/);
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.preview-image\.can-zoom \{ cursor: zoom-in; \}/);
  assert.ok(!/^\.preview-image \{[^}]*cursor/m.test(css)); // 키울 것이 없는 그림에는 확대 커서가 없음
});

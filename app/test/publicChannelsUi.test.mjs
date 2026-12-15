// 공개 범위는 만든 사람·관리자만 바꿔요(2026-12-13 소유자 결정, 서버 canEditContext 와 같은 사람).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('채널 설정(Mac): 만든 사람·관리자가 아니면 공개 범위 칸이 잠기고 까닭이 보이며, 바꾼 값을 보내지 않음', () => {
  const src = read('src/components/RoomSettingsPane.jsx'); // 채널 설정은 옆 칸 › 채널 정보 안의 한 화면(r3)
  assert.match(src, /hint=\{canContext \? undefined : t\('room\.dlg\.contextLocked'\)\}/);
  assert.match(src, /visibilityOptions\(t\)\.map\(\(o\) => \(canContext \|\| o\.value === visibility \? o : \{ \.\.\.o, disabled: true \}\)\)/);
  assert.match(src, /if \(canContext && visibilityChanged && !room\.dm\) patch\.visibility = visibility;/);
});

test('채널 정보(폰): 공개 범위는 보기만 하고 바꾸기는 채널 설정에서(canEditContext 가 없으면 잠기고 까닭을 덧붙임)', () => {
  const details = read('../mobile/src/ui/RoomDetails.jsx');
  assert.doesNotMatch(details, /canVisibility|visibility\.locked/, '정보 창에는 공개 스위치가 없어요(U-096)');
  assert.match(details, /room\.dlg\.visPublicMark/);
  const settings = read('../mobile/src/ui/RoomSettings.jsx');
  assert.match(settings, /canEditContext: !!out\.canEditContext/);
  assert.match(settings, /canContext \|\| o\.value === visibility \? o : \{ \.\.\.o, disabled: true \}/);
  assert.match(settings, /!canContext \? <span className="field-hint">\{t\('room\.dlg\.contextLocked'\)\}/);
});

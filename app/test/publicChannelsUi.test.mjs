// 공개 범위는 만든 사람·관리자만 바꿔요(2026-12-13 소유자 결정, 서버 canEditContext 와 같은 사람).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('채널 설정(Mac): 만든 사람·관리자가 아니면 공개 범위 칸이 잠기고 까닭이 보이며, 바꾼 값을 보내지 않음', () => {
  const src = read('src/components/RoomSettingsPane.jsx'); // 채널 설정은 옆 칸 › 채널 정보 안의 한 화면(r3)
  const page = src.slice(src.indexOf('function VisibilityPage('), src.indexOf('function StagesPage('));
  assert.match(page, /const can = !!snap\.canEditContext;/);
  assert.match(page, /<PickRows [^\n]*value=\{value\} disabled=\{!can\} options=\{visibilityOptions\(t\)\}/);
  assert.match(page, /\{!can && <p className="hint">\{t\('room\.dlg\.contextLocked'\)\}<\/p>\}/);
  // 잠긴 줄은 눌러도 아무것도 보내지 않음(지금 값은 읽을 수 있게 막지 않아 보임)
  assert.match(src, /disabled=\{disabled && value !== o\.value\}[^\n]*onClick=\{\(\) => value !== o\.value && !disabled && onPick\(o\.value\)\}/);
  // 비공개 → 공개는 누구나 들어오게 되니 한 번 물은 뒤에만 저장. 다이렉트 메시지에는 줄이 없음
  assert.match(page, /onPick=\{\(v\) => \(v === 'public' \? setAsk\(true\) : void put\(\{ visibility: v \}\)\)\}/);
  assert.equal((page.match(/visibility: 'public'/g) || []).length, 1);
  assert.match(page, /onConfirm=\{async \(\) => \{ setAsk\(false\); await put\(\{ visibility: 'public' \}\); \}\}/);
  assert.match(src, /!room\.dm && \{ id: 'visibility',/);
});

test('채널 정보(폰): 공개 범위는 보기만 하고 바꾸기는 채널 설정에서(canEditContext 가 없으면 잠기고 까닭을 덧붙임)', () => {
  const details = read('../mobile/src/ui/RoomDetails.jsx');
  assert.doesNotMatch(details, /canVisibility|visibility\.locked/, '정보 창에는 공개 스위치가 없어요(U-096)');
  assert.match(details, /room\.dlg\.visPublicMark/);
  const settings = read('../mobile/src/ui/RoomSettings.jsx');
  assert.match(settings, /canEditContext: !!out\.canEditContext/);
  const page = settings.slice(settings.indexOf('function VisibilityPage('), settings.indexOf('function StagesPage('));
  assert.match(page, /const can = !!snap\.canEditContext;/);
  assert.match(page, /<PickRows [^\n]*value=\{visibility\} disabled=\{!can\} onChange=\{\(v\) => \(v === 'public' \? setAskPublic\(true\) : void live\.put\('visibility', v\)\)\}/);
  assert.match(page, /\{!can \? <span className="field-hint">\{t\('room\.dlg\.contextLocked'\)\}<\/span> : null\}/);
  assert.match(settings, /disabled=\{disabled && value !== o\.value\}/);
  assert.match(settings, /if \(o\.value !== value && !disabled\) \{ haptic\('select'\); onChange\(o\.value\); \}/);
});

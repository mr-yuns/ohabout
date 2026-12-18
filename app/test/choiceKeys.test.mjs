// 에이전트가 묻는 선택 카드: ⌘Enter(⌃Enter)로 키보드에서 답 보내기(2026-12-18 소유자 결정)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/dialogs/ChoiceDialog.jsx', import.meta.url), 'utf8');

test('선택 카드: 카드 안 어디서든 ⌘Enter·⌃Enter 로 답 보내기(답이 다 찼고 보내는 중이 아닐 때만, 조합 중 제외)', () => {
  assert.match(src, /if \(e\.key !== 'Enter' \|\| !\(e\.metaKey \|\| e\.ctrlKey\) \|\| e\.altKey \|\| e\.shiftKey \|\| e\.nativeEvent\?\.isComposing\) return;/);
  assert.match(src, /if \(ready && !busy\) send\(\);/);
  assert.match(src, /const questions = <div onKeyDown=\{onKeyDown\}>/);
  // 단추와 키가 같은 보내기(send)를 써요
  assert.match(src, /disabled=\{!ready \|\| busy\} title=\{t\('chat\.choice\.sendTip'\)\} onClick=\{send\}/);
});

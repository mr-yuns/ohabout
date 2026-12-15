// Mac 틀 정리(2026-12 점검 3차: 막대·위 막대·알림·찾기·목록·에이전트·작업·작업 공간). 소스 확인 위주.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('의견 보내기 창: 아래 안내는 한 줄(누가 보는지 + 함께 보내는 정보)', () => {
  const dlg = read('src/dialogs/FeedbackDialog.jsx');
  assert.match(dlg, /<p><Icon\.Info size=\{14\} \/>\{\[t\('chat\.feedback\.adminSees'\), envNote\(env\)\]\.filter\(Boolean\)\.join\(' '\)\}<\/p>/);
  assert.doesNotMatch(dlg, /fb-indent/);
});

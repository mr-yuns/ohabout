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

test('막대: 서비스 봇 아이콘은 에이전트(로봇 얼굴)와 다른 모양(둥근 네모 안 번개)', () => {
  const icons = read('src/lib/icons.jsx');
  const svc = icons.slice(icons.indexOf('  ServiceBot:'), icons.indexOf('\n', icons.indexOf('  ServiceBot:')));
  const bot = icons.slice(icons.indexOf('  Bot:'), icons.indexOf('\n', icons.indexOf('  Bot:')));
  assert.match(svc, /<rect x="3\.5" y="3\.5" width="17" height="17" rx="5" \/>/);
  assert.doesNotMatch(svc, /h\.01/, '로봇 눈 없음');
  assert.match(bot, /h\.01/);
});

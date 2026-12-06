// 폰 승인 요청 목록 화면: 에이전트 탭 띠가 요청이 여럿이면 목록을 열고, 목록 화면에서는 위쪽 알림 줄을 숨겨요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8');

test('승인 목록 화면이 띠·경로·알림 줄에 이어져 있어요', () => {
  assert.match(read('routes.jsx'), /approvals: \(p, c\) => <ApprovalsScreen rooms=\{c\.rooms\} onBack=\{c\.back\} \/>/);
  assert.match(read('Tabs.jsx'), /onApprovals=\{\(\) => c\.go\('approvals'\)\}/);
  assert.match(read('HomeAi.jsx'), /if \(visibleApprovals\.length > 1 && onApprovals\) onApprovals\(\); else approvals\.open\(a\.id\)/);
  assert.match(read('MobileApp.jsx'), /stack\.at\(-1\)\?\.kind !== 'approvals'/);
});

test('승인 목록 카드: 도구·계획 요청은 카드에서 바로 답하고 나머지는 열어서 답해요', () => {
  const src = read('Approvals.jsx');
  assert.match(src, /const quick = a\.canRespond && \(a\.kind === 'tool' \|\| a\.kind === 'plan'\);/);
  assert.match(src, /\{plan \? '계속 계획' : '거절'\}/);
  assert.match(src, /\{plan \? '승인하고 진행' : '한 번 허용'\}/);
});

test('작업 줄 부제는 짧은 에이전트 이름', () => {
  assert.match(read('HomeAi.jsx'), /replace\(\/ \(Code\|CLI\)\$\/, ''\)/);
});

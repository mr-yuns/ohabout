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

test('승인 목록 카드: 바로 허용은 짧은 도구 요청만, 질문 조사·폴더 밖·긴 내용·계획·도구가 아닌 것은 내용 시트에서 확정', async () => {
  const { directAllow, approvalPreview } = await import('../src/ui/aiState.js');
  const ok = { canRespond: true, kind: 'tool', tool: 'Bash', detail: 'npm test', context: { kind: 'chat' } };
  assert.equal(directAllow(ok), true);
  assert.equal(directAllow({ ...ok, context: { kind: 'question' } }), false, '질문 조사에서 나온 요청');
  assert.equal(directAllow({ ...ok, outside: true }), false, '폴더 밖');
  assert.equal(directAllow({ ...ok, detail: Array.from({ length: 40 }, (_, i) => `l${i}`).join('\n') }), false, '긴 내용');
  assert.equal(directAllow({ ...ok, kind: 'plan' }), false, '계획');
  assert.equal(directAllow({ ...ok, tool: 'ExitPlanMode' }), false);
  assert.equal(directAllow({ ...ok, kind: 'botRun' }), false, '도구가 아닌 요청');
  assert.equal(directAllow({ ...ok, canRespond: false }), false);
  assert.equal(approvalPreview(ok), '$ npm test');
  assert.equal(approvalPreview({ kind: 'plan', detail: '\n# 알림 화면 개편\n1. 나누기' }), '알림 화면 개편');
  assert.equal(approvalPreview({ kind: 'tool', tool: 'Edit', summary: '‘a.js’ 파일에서 1줄을 넣어요 (1줄).' }), '‘a.js’ 파일에서 1줄을 넣어요.');
  const src = read('Approvals.jsx');
  assert.match(src, /const direct = directAllow\(a\);/);
  assert.match(src, /: <button type="button" className="btn primary" onClick=\{open\}>\{plan \? '승인하고 진행' : '한 번 허용'\}<\/button>\}/);
  assert.match(src, /기다리는 승인이 없어요/);
});

test('띠 문장은 공용 approvalStripText, 순서는 나눔 → 승인 띠 → 칩 줄', () => {
  const home = read('HomeAi.jsx');
  assert.match(home, /\{approvalStripText\(visibleApprovals\)\}/);
  assert.ok(home.indexOf('className="task-approvals"') < home.indexOf('className="task-filters"'));
  assert.ok(home.indexOf('<AgentSeg') < home.indexOf('className="task-approvals"'));
});

test('작업 줄 부제는 짧은 에이전트 이름', () => {
  assert.match(read('HomeAi.jsx'), /replace\(\/ \(Code\|CLI\)\$\/, ''\)/);
});

// 폰 승인 요청 목록 화면: 에이전트 탭의 띠를 누르면 목록이 열리고(2026-12-23 확정 28번), 목록 화면에서는 위쪽 알림 줄을 숨겨요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ko } from './support/dict.mjs';

const read = (f) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8');

test('승인 목록 화면이 띠·경로·알림 줄에 이어져 있어요', () => {
  assert.match(read('routes.jsx'), /approvals: \(p, c\) => <ApprovalsScreen rooms=\{c\.rooms\} onBack=\{c\.back\} \/>/);
  assert.match(read('ListRoot.jsx'), /onApprovals=\{\(\) => c\.go\('approvals', \{ tab: 'ai' \}\)\}/);
  assert.match(read('MobileApp.jsx'), /go\('approvals', \{ tab: 'ai' \}\)/, '띠에서 열어도 에이전트 탭이 골라진 채');
  assert.match(read('HomeAi.jsx'), /const openApprovals = \(\) => \{ if \(onApprovals\) onApprovals\(\); else approvals\.open\(approvals\.list\[0\]\.id\); \};/);
  // 승인 목록·알림 화면에는 띠가 없고(같은 목록이 이미 있음), 설정 안쪽 화면은 머리줄 오른쪽 작은 표시만
  // 띠는 승인과 이어지는 쌓인 화면에만(PR-02): 만들기·설정·알림·승인 목록 화면에는 없음
  // 에이전트 세션 안에서는 다른 작업의 요청만 띠로(그 세션의 요청은 입력칸 위 승인 카드, 2026-12-23 확정 5번)
  assert.match(read('MobileApp.jsx'), /const STRIP_KINDS = new Set\(\['room', 'thread', 'channelAi\.room', 'homeAi\.chat', 'svcBot\.chat'\]\);/);
  assert.match(read('MobileApp.jsx'), /STRIP_KINDS\.has\(topKind\)/);
});

test('승인 표시는 한 부품(PR-02): 방패 + 글 + 꺾쇠, 에이전트 탭은 같은 부품의 카드 모양, 글을 쓰는 중에도 보임(PA5-34: 이제 이 띠가 유일한 알림)', async () => {
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createServer } = await import('vite');
  const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { ApprovalStrip } = await server.ssrLoadModule('/src/ui/Approvals.jsx');
    const list = [{ id: 1, ai: 'claude', scope: { kind: 'solo', key: 'a' }, roomTitle: '에이전트 · 가' }, { id: 2, ai: 'claude', scope: { kind: 'solo', key: 'b' }, roomTitle: '에이전트 · 나' }];
    const html = renderToStaticMarkup(React.createElement(ApprovalStrip, { list, onOpen: () => {} }));
    assert.match(html, /class="ap-strip"/);
    assert.match(html, /class="ap-strip-text"/);
    assert.match(renderToStaticMarkup(React.createElement(ApprovalStrip, { list, inline: true, onOpen: () => {} })), /class="ap-strip inline"/);
  } finally { await server.close(); }
  const css = readFileSync(new URL('../src/mobile.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /\.kb \.ap-strip/);
  assert.doesNotMatch(css, /ap-pill/, '옛 모양(작은 알약)은 없음');
  assert.match(read('HomeAi.jsx'), /<ApprovalStrip inline list=\{approvals\.list\}/);
});

test('승인 목록 카드: 바로 허용은 도구 요청이 카드에 다 보일 때만, 계획·도구가 아닌 것은 내용 시트에서 확정', async () => {
  const { directAllow, approvalPreview } = await import('../src/ui/aiState.js');
  const ok = { canRespond: true, kind: 'tool', tool: 'Bash', detail: 'npm test', context: { kind: 'chat' } };
  assert.equal(directAllow(ok), true);
  // 경고(질문 조사·폴더 밖)는 카드에 글로 보이고, 긴 내용은 접힌 칸(hides)·잘린 칸(cut)이 막아요. 다 보이는데 [끝까지 보기]가 붙지 않게
  for (const more of [{ context: { kind: 'question' } }, { outside: true }, { detail: Array.from({ length: 40 }, (_, i) => `l${i}`).join('\n') }]) assert.equal(directAllow({ ...ok, ...more }), true);
  assert.equal(directAllow({ ...ok, parts: { blank: true } }), false, '무엇을 하는지 알려 주지 않은 요청');
  assert.equal(directAllow({ ...ok, kind: 'plan' }), false, '계획');
  assert.equal(directAllow({ ...ok, tool: 'ExitPlanMode' }), false);
  assert.equal(directAllow({ ...ok, kind: 'flowForeign' }), false, '도구가 아닌 요청');
  assert.equal(directAllow({ ...ok, canRespond: false }), false);
  assert.equal(approvalPreview(ok), '$ npm test');
  assert.equal(approvalPreview({ kind: 'plan', detail: '\n# 알림 화면 개편\n1. 나누기' }), '알림 화면 개편');
  assert.equal(approvalPreview({ kind: 'tool', tool: 'Edit', summary: '‘a.js’ 파일에서 1줄을 넣어요 (1줄).' }), '‘a.js’ 파일에서 1줄을 넣어요.');
  const src = read('Approvals.jsx');
  assert.match(src, /const direct = directAllow\(a\) && !hides && !cut;/, '가려진 줄·잘린 칸이 있어도 바로 허용하지 않음');
  assert.match(src, /: <button type="button" className="btn primary" onClick=\{\(\) => \{ haptic\('tap'\); onOpen\(a\.id\); \}\}>\{t\('ai\.permit\.review'\)\}<\/button>\}/, '그때 단추는 [이번만 승인]이 아니라 [끝까지 보기]');
  assert.match(src, /mobile\.approvals\.none/);
  assert.equal(ko('ai.parts.approveGo'), '진행하기');
  assert.equal(ko('chat.approval.allowOnce'), '이번만 승인'); // 용어집: 승인 창 단추는 [거절]/[승인](최종 검토 M4)
  assert.equal(ko('mobile.approvals.none'), '기다리는 승인이 없어요');
});

test('목록 위 승인 띠는 배지와 같은 목록 전체로, 순서는 나눔 → 승인 띠', () => {
  const home = read('HomeAi.jsx');
  assert.match(home, /<ApprovalStrip inline list=\{approvals\.list\}/, '거르기로 가려진 것도 배지와 같은 수로');
  assert.doesNotMatch(home, /task-filters/, '칩 줄 없음(B7: 거르기는 머리 아이콘)');
  assert.ok(home.indexOf('<AgentSeg') < home.indexOf('className="task-approvals"'));
});

test('작업 줄 부제는 짧은 에이전트 이름(Claude Code 는 줄이지 않음, PH-012)', () => {
  assert.match(read('HomeAi.jsx'), /replace\(\/ CLI\$\/, ''\)/);
  assert.doesNotMatch(read('HomeAi.jsx'), /Code\|CLI/, "'Claude Code' 를 'Claude' 로 줄이지 않음");
});

test('승인 요청 화면은 당겨서 새로고침(U-119): 카드 목록 맨 위에 당기기 표시, 다시 읽기는 Mac 의 대기 목록(strict)', async () => {
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { createServer } = await import('vite');
  const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try {
    const { ApprovalsScreen, ApprovalContext } = await server.ssrLoadModule('/src/ui/Approvals.jsx');
    const value = { list: [], open: () => {}, respond: async () => {}, reload: async () => {} };
    const html = renderToStaticMarkup(React.createElement(ApprovalContext.Provider, { value }, React.createElement(ApprovalsScreen, { rooms: [], onBack: () => {} })));
    assert.match(html, /<div class="scroll"><div class="pull"/);
  } finally { await server.close(); }
  assert.match(read('Approvals.jsx'), /reload: \(\) => queue\.refresh\(true\)/);
});

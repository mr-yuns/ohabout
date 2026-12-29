// 에이전트 작업 화면 후속: 입력칸 제안 줄·기본값 칩, 승인 카드(부제·두 체크), 진행 표시(할 일 막대·바뀐 파일 머리) 규칙을 지켜요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readKoSource } from './koSource.mjs';

const read = (f) => readKoSource(new URL(`../${f}`, import.meta.url), 'utf8');

test('승인 카드: 까닭 줄은 도구가 준 설명, [항상 승인 ⌄]에는 규칙이 있어도 이 요청만 줄이 함께(좁은 것 먼저)', async () => {
  assert.match(read('electron/approvalParts.mjs'), /에이전트 설명: \{said\}/);
  const { askShown } = await import('../electron/approvalParts.mjs');
  const { approvalScopes, approvalView } = await import('../src/lib/approvalView.js');
  const { claudeRuleChoice } = await import('../electron/ai/permissionRules.mjs');
  const rule = claudeRuleChoice([{ type: 'addRules', behavior: 'allow', destination: 'session', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }] }]);
  const req = { id: 1, roomId: 'solo:claude:k', ai: 'claude', tool: 'Bash', kind: 'tool', rule, ...askShown({ tool: 'Bash', input: { command: 'npm test', description: '시험만 돌려요' } }).shown };
  assert.equal(req.summary, '에이전트 설명: 시험만 돌려요', '칸을 모르는 옛 폰이 보이는 글');
  assert.equal(approvalView(req).why, '시험만 돌려요');
  assert.deepEqual(approvalScopes(req).items.map((x) => x.value), ['room', 'rule:session']);
  // 기억하면 안 되는 요청(보호 파일·흐름 작업)과 폴더 밖은 이 요청 줄도 없음
  assert.deepEqual(approvalScopes({ ...req, noRemember: true, rule: null }).items, []);
  assert.deepEqual(approvalScopes({ ...req, outside: true }).items, []);
});

test('진행 표시: 할 일은 막대가 있는 카드, 바뀐 파일은 펼침 표시가 앞에, 되돌리기 줄은 아이콘과 글 단추', () => {
  const parts = read('src/components/AiParts.jsx');
  assert.match(parts, /className="part-todo-bar"/);
  assert.match(parts, /<section className="part-files"/);
  assert.match(parts, /<Icon\.Bulb size=\{14\}/);
  const chat = read('src/components/AiChat.jsx');
  assert.match(chat, /<Icon\.Undo size=\{13\} \/>(?:\{')?고친 파일 \{n\}개/);
  // ACP 에이전트 설정은 입력칸 칩이 여는 칸에서(고를 것이 적으면 나눔 단추). "기본 설정" 줄 없이 고르지 않았으면 맨 위 값(2026-12-18)
  assert.match(read('src/components/AiOptionsPanel.jsx'), /<MiniSeg label=\{s\.name\} value=\{opts\.config\?\.\[s\.id\] \|\| s\.options\[0\]\?\.value \|\| ''\} onChange=\{\(v\) => setConfig\(s\.id, v\)\} options=\{s\.options\.map\(/);
});

test('에이전트 작업 화면 칸: 기록 열과 입력칸이 같은 700, 둘째 칸 슬롯의 목록은 슬롯 여백만큼 줄임', () => {
  assert.match(read('src/styles.css'), /\.solo-chat \{ --ai-column: 700px;/);
  assert.match(read('src/shell.css'), /\.solo-body \.solo-chat \.ai-composer-wrap \{ max-width: calc\(var\(--ai-column\) \+ 2 \* var\(--cmp-gutter\)\); \}/);
  assert.match(read('src/workspace-layout.css'), /\.solo-list \{ height: 100%; width: calc\(var\(--side-w\) - 10px\); \}/);
});

test('다시 묻지 않기 규칙 원문은 모든 제안이 허용 규칙이고 10개 이하일 때만, 그 밖은 우리말 설명', async () => {
  const { claudeRuleChoice } = await import('../electron/ai/permissionRules.mjs');
  const allow = { type: 'addRules', behavior: 'allow', destination: 'session', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }] };
  assert.equal(claudeRuleChoice([allow]).code, true);
  assert.equal(claudeRuleChoice([allow, { type: 'setMode', mode: 'acceptEdits', destination: 'session' }]).code, false, '승인 방식 바꾸기가 섞이면 원문을 쓰지 않음');
  const many = { ...allow, rules: Array.from({ length: 11 }, (_, i) => ({ toolName: 'Bash', ruleContent: `c${i}:*` })) };
  assert.equal(claudeRuleChoice([many]).code, false, '규칙이 10개를 넘으면 원문을 쓰지 않음');
});

test('에이전트 칩 띠: 좌우 넘기기·칩의 + 단추·오른쪽 클릭 메뉴·플랫폼 이름이 든 빈 상태', () => {
  const home = read('src/components/Home.jsx');
  assert.match(home, /aria-label="왼쪽으로"/);
  assert.match(home, /aria-label="오른쪽으로"/);
  assert.match(home, /className="solo-cp" role="button" aria-label="\{name\}로 새 작업"/);
  assert.match(home, /onContextMenu=\{\(e\) => \{ e\.preventDefault\(\); setChipMenu\(\{ id, at:/);
  for (const t of ['띠에서 빼기', '에이전트 연결 열기']) assert.ok(home.includes(t), t);
  // 칩 메뉴에는 새 작업·거르기가 없음(주 단추 ▾·칩 누르기와 같아서, U-043·U-044)
  for (const t of ['이 에이전트로 새 작업', '이 에이전트 작업만 보기']) assert.ok(!home.includes(t), t);
  assert.match(home, /\{name\}\{josa\} 나눈 작업이 없어요/);
});

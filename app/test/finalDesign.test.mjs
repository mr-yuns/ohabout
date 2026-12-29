// 출시 전 최종 디자인 검토(2026-11-29)에서 고친 Mac 쪽 동작: 승인 말·단추(B4), 알림 줄 배치(B1), 대화 머리 줄(B2),
// 진행 줄 글(G4), 대화 이름 줄임(G5), 기본 AI 칸(G7), 빈 창(G8), 이름·입력칸(G10), 문구(G12), 좁은 창의 대화 정보(G13).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { approvalBannerText, approvalQuestion, approvalRoomName, approvalSubject, runSummary } from '../src/lib/aiParts.js';
import { activityLine, agentLabel, doingText, progressText } from '../src/lib/format.js';
import { agentSubject } from '../src/lib/soloList.js';
import { clipName } from '../electron/soloScope.mjs';
import { cleanSessionName, autoSessionName } from '../electron/aiSession.mjs';
import { draftName } from '../electron/soloRunner.mjs';
import { claudeRow } from '../electron/soloSessions.mjs';
import { askShown } from '../electron/approvalParts.mjs';
import { readKoSource } from './koSource.mjs';

const src = (p) => readKoSource(new URL(`../src/${p}`, import.meta.url), 'utf8');
const SOLO = 'solo:claude:3f2b9c1e-0000-4000-8000-000000000001';

test('승인 제목은 두 앱 같은 질문(명령·저장·고치기·폴더 밖·MCP·그 밖·계획·되묻기·입력)', () => {
  // 무엇을 허락하는지가 제목에: 명령 / 어느 파일 / 어느 도구(2026-12-23 확정 시안 12)
  assert.equal(approvalQuestion({ tool: 'Bash' }), '이 명령을 실행할까요?');
  assert.equal(approvalQuestion({ kind: 'command', tool: '명령 실행' }), '이 명령을 실행할까요?');
  assert.equal(approvalQuestion({ act: 'command' }), '이 명령을 실행할까요?');
  assert.equal(approvalQuestion({ tool: 'Write' }), '파일로 저장할까요?');
  assert.equal(approvalQuestion({ tool: 'Write', ...askShown({ tool: 'Write', input: { file_path: '/a/b.md', content: 'x' } }).shown }), 'b.md로 저장할까요?');
  assert.equal(approvalQuestion({ tool: 'Write', detail: 'File: /a/b.md\n\nx' }), '파일로 저장할까요?', '칸 없이 글만 온 요청(옛 Mac)은 글에서 파일 이름을 골라내지 않고 전체를 보여요');
  assert.equal(approvalQuestion({ tool: 'Edit' }), '파일을 고칠까요?');
  assert.equal(approvalQuestion({ kind: 'file', tool: '파일 수정' }), '파일을 고칠까요?');
  assert.equal(approvalQuestion({ act: 'file' }), '파일을 고칠까요?');
  assert.equal(approvalQuestion({ tool: 'Read', outside: true }), '폴더 밖의 파일을 읽을까요?');
  assert.equal(approvalQuestion({ tool: 'mcp__x__y', server: 'x' }), 'X의 y 도구를 쓸까요?');
  assert.equal(approvalQuestion({ tool: 'WebFetch' }), 'WebFetch 도구를 쓸까요?');
  assert.equal(approvalQuestion({ kind: 'plan' }), '계획을 확인해 주세요');
  assert.equal(approvalQuestion({ choice: true, roomId: SOLO, ai: 'claude' }), 'Claude Code가 묻고 있어요');
  assert.equal(approvalQuestion({ form: true, roomId: 7, ai: 'claude' }), '내 에이전트가 입력을 기다려요');
});

test('승인 주어: 에이전트 대화는 실제 에이전트 이름(설정과 같은 이름), 대화방은 "내 AI가"', () => {
  assert.equal(agentLabel('claude'), 'Claude Code');
  assert.equal(approvalSubject({ roomId: SOLO, ai: 'claude' }), 'Claude Code가');
  assert.equal(approvalSubject({ roomId: 'solo:codex:abc', ai: 'codex' }), 'Codex가');
  assert.equal(approvalSubject({ roomId: 'solo:copilot:abc' }), 'GitHub Copilot이');
  assert.equal(approvalSubject({ roomId: 12, ai: 'claude' }), '내 에이전트가');
  assert.equal(agentSubject('claude'), 'Claude Code가');
});

test('알림 줄 글: "{에이전트}가 승인을 기다려요 · ‘제목’", 제목 앞 "에이전트 · "와 섞인 경로는 빼고, 보는 대화면 제목 없이', () => {
  const req = { id: 1, roomId: SOLO, ai: 'claude', roomTitle: '에이전트 · 파일 쓰기 시험이에요. /private/tmp/claude-501/-Users-me-work' };
  assert.equal(approvalRoomName(req), '파일 쓰기 시험이에요');
  assert.equal(approvalBannerText([req], 'solo:claude:other'), 'Claude Code가 승인을 기다려요 · ‘파일 쓰기 시험이에요’');
  assert.equal(approvalBannerText([req], SOLO), 'Claude Code가 승인을 기다려요');
  // 한 작업의 요청 여러 건은 작업 하나(U-008): 첫 건의 글
  assert.equal(approvalBannerText([{ ...req, choice: true }, req], 1), 'Claude Code가 묻고 있어요 · ‘파일 쓰기 시험이에요’');
  assert.equal(approvalBannerText([req, { ...req, id: 9 }], 1), 'Claude Code가 승인을 기다려요 · ‘파일 쓰기 시험이에요’', '한 작업이면 지금 글');
  assert.equal(approvalBannerText([req, { ...req, id: 9, roomId: 'solo:claude:b' }], 1), '다른 작업 2개가 승인·답을 기다려요 · ‘파일 쓰기 시험이에요’');
  assert.equal(approvalBannerText([{ ...req, roomTitle: '홈 · /Users/me/work' }], 1), 'Claude Code가 승인을 기다려요 · ‘/Users/me/work’', '경로뿐인 이름은 그대로');
  assert.equal(approvalBannerText([{ id: 2, roomId: 5, roomTitle: '결제', form: true }], 1), '내 에이전트가 입력을 기다려요 · ‘결제’');
});

test('승인 카드·창: 같은 카드 하나(ApprovalAsk), 질문형 제목, [거절]은 보통 단추로 왼쪽, 주 단추 [이번만 승인]은 오른쪽 끝', () => {
  const card = src('components/AiParts.jsx');
  const ask = src('components/ApprovalAsk.jsx');
  const dlg = src('dialogs/ApprovalDialog.jsx');
  // 도구 승인은 대화 안 카드와 가운데 창이 같은 부품. 그 밖(서비스 봇·자료 보내기)은 창이 직접 그리고 제목은 같은 함수
  assert.match(card, /<ApprovalAsk /);
  assert.match(dlg, /<ApprovalAsk key=\{req\.id\} dialog req=\{req\}/);
  assert.match(dlg, /const title = approvalQuestion\(req\);/);
  assert.match(ask, /<h2 id=\{titleId\}>\{v\.title\}<\/h2>/);
  // 단추 줄: [거절] … [항상 승인 ⌄] [이번만 승인]
  const foot = ask.slice(ask.indexOf('<div className="pm-foot">'));
  const deny = foot.indexOf(`<button type="button" className="btn" disabled={busy} onClick={() => answer('deny')}>거절</button>`);
  const grow = foot.indexOf('<span className="grow" />');
  const always = foot.indexOf('<AlwaysMenu ');
  const once = foot.indexOf("{once !== 'none' && <button type=\"button\" className=\"btn primary\"");
  assert.ok(deny > 0 && deny < grow && grow < always && always < once, '차례');
  assert.doesNotMatch(card + dlg + ask, /내 AI가 (명령을 실행|파일을 수정|도구를 쓰)려고 해요/);
  assert.doesNotMatch(card + ask, /danger" disabled=\{busy\} onClick=\{\(\) => answer\('deny'\)\}/, '거절은 붉은 단추가 아님');
  assert.match(src('permit.css'), /\.pm-foot \{ display: flex; align-items: center;/);
  // 칸이 가장 좁을 때(360) 영어 단추 셋은 한 줄에 들어가지 않아요: 잘리지 않고 이번만 승인이 다음 줄로
  assert.match(src('permit.css'), /@container \(max-width: 380px\) \{ \.pm-foot \{ flex-wrap: wrap; \} \.pm-foot > \.grow \{ flex-grow: 999; \} \.pm-foot > \.primary \{ flex-grow: 1;/);
  // 다른 카드(질문·입력)는 단추가 다음 줄로 내려가도 오른쪽 끝
  assert.match(src('styles.css'), /\.ai-approval-foot > \.grow \+ \.btn \{ margin-left: auto; \}/);
});

test('승인 띠(B1): 에이전트 화면에서는 본문 맨 위 흐름 속에 두어 내 말풍선을 가리지 않음', () => {
  const css = src('home.css');
  const home = src('components/Home.jsx');
  assert.doesNotMatch(css, /\.home\.solo > \.approval-strip \{ margin-top/);
  assert.match(css, /\.home-strips \{ flex: none; display: flex; flex-direction: column;/);
  assert.doesNotMatch(css, /\.home-strips \{ position: absolute/);
  assert.match(home, /<div className="home-strips">\{topStrip\}/);
  // 띠는 탭 줄 아래에: 위에 두면 목록을 접었을 때 [목록 펼치기](카드 왼쪽 위)가 띠와 첫 탭에 겹침(S2A-56)
  assert.match(home, /<SessionDesk strips=\{strips\}/);
  assert.match(src('shell.css'), /\.app\.side-hidden \.svc-main > \.shell-strips \{ padding-left: 42px; \}/, '서비스 봇 화면의 띠도 목록 단추 뒤에서 시작');
  assert.doesNotMatch(home.slice(home.indexOf('className="main home solo"')), /home-strips/);
  const desk = src('components/SessionDesk.jsx');
  const at = (x) => { const i = desk.indexOf(x); assert.ok(i > 0, x); return i; };
  assert.ok(at('<div className="session-desk-toolbar">') < at('    {strips}\n') && at('    {strips}\n') < at('<div className="desk-content"'));
});

test('대화 머리 줄(B2): 늘 한 줄, 제목·폴더 이름만 말줄임, 제목 칸이 단추 음수 여백만큼 좁아지지 않음', () => {
  const css = src('home.css');
  assert.match(css, /\.desk-view \.solo-head \{ min-width: 0; flex-wrap: nowrap; \}/);
  assert.match(css, /\.solo-title \{[^}]*margin-left: -4px;[^}]*white-space: nowrap; \}/);
  assert.match(css, /\.solo-title-text \{ min-width: 0; overflow: hidden; text-overflow: ellipsis; \}/);
  assert.doesNotMatch(css, /\.solo-title-btn \{[^}]*margin-left: -4px/);
  assert.match(src('components/Home.jsx'), /<span className="solo-title-text">\{name\}<\/span>/);
});

test('진행 줄(G4): 한 단계만 "~하는 중", 승인 기다리는 동안 도구 줄은 정지 시계', () => {
  assert.equal(doingText('생각하고 있어요'), '생각하는 중');
  assert.equal(doingText('파일을 만들고 있어요'), '파일을 만드는 중');
  assert.equal(doingText('다시 시도하고 있어요 · 2번째'), '다시 시도하는 중 · 2번째');
  assert.equal(doingText('다른 대화가 끝난 뒤 시작해요'), '다른 대화가 끝난 뒤 시작해요');
  assert.equal(activityLine({ label: '처리하는 중', progress: '승인 기다리는 중' }), '승인 기다리는 중');
  assert.equal(activityLine({ label: '질문을 조사하고 있어요' }), '질문을 조사하는 중');
  assert.equal(activityLine(null), '일하는 중');
  // 대화방 글("내 AI가 …")은 예전처럼 문장으로
  assert.equal(progressText('승인 기다리는 중'), '승인 기다리고 있어요');
  const parts = src('components/AiParts.jsx');
  assert.match(parts, /if \(status === 'running' && awaiting\) return <Icon\.Clock size=\{14\} className="part-dim" role="img" aria-hidden=\{false\} aria-label="승인 기다리는 중" \/>;/);
  assert.match(parts, /const awaiting = awaitingOuter \|\| \(parts \|\| \[\]\)\.some\(\(p\) => p\.kind === 'approval' && p\.state === 'pending'\);/);
});

test('거절한 일(G3)은 머리 글에서 세지 않고 꼬리에만', () => {
  const s = runSummary([{ id: 'w', kind: 'diff', file: 'ap-test.txt', status: 'denied' }, { id: 'a', kind: 'approval', state: 'deny', tool: 'Write' }]);
  assert.equal(s.text, '1개 거절함');
});

test('대화 이름(G5): 넘치면 띄어쓰기·경로 앞에서 끊고 "…", 넘치지 않으면 그대로, AI 가 지은 이름은 예전처럼', () => {
  assert.equal(clipName('짧은 이름', 40), '짧은 이름');
  assert.equal(clipName('src/cart.js 의 total 에 수량(qty)을 곱하게 고치고 nothing else', 40), 'src/cart.js 의 total 에 수량(qty)을 곱하게 고치고…');
  assert.equal(cleanSessionName('파일 쓰기 시험이에요. /private/tmp/claude-501/-Users-me-work-acme', 40), '파일 쓰기 시험이에요…');
  assert.equal([...cleanSessionName('가'.repeat(80))].length, 60);
  assert.ok(cleanSessionName('가'.repeat(80)).endsWith('…'));
  assert.equal(draftName('승인 화면 시험이에요. /private/tmp/claude-501/-Users-me-work-acme-workspace'), '승인 화면 시험이에요…');
  assert.ok(claudeRow({ sessionId: '3f2b9c1e-0000-4000-8000-000000000001', firstPrompt: '아주 긴 요청 '.repeat(20), lastModified: 1 }).name.endsWith('…'));
  assert.ok(!autoSessionName('아주 긴 제목'.repeat(10), '방').endsWith('…'));
});

test('설정(G7): 처음 확인 전에는 저장된 기본 AI 를 잠근 칸으로 보임("사용 안 함"으로 잠깐 바뀌지 않게)', () => {
  const s = src('dialogs/Settings.jsx');
  assert.match(s, /\(known \? known\[a\.id\]\?\.connected : a\.id === defaultChoice\)/);
  assert.match(s, /aria-label="기본 플랫폼" disabled=\{!known\}/);
});

test('이름·입력칸(G10)·문구(G12)', () => {
  assert.match(src('components/Home.jsx'), /idleText=\{startPage \? '\{name\}에게 맡길 일을 적어 주세요' : '\{name\}에게 물어보기'\}/);
  const all = ['components/ReportForm.jsx', 'components/ReportHistory.jsx', 'components/AgentImport.jsx', 'components/Home.jsx', 'lib/historyText.js', 'components/UserBlocks.jsx'].map(src).join('\n');
  assert.doesNotMatch(all, /중…|지난 대화 가져오기|지난 대화를 받는|신고가 없어요'|차단한 사용자가 없어요'/, '빈 자리의 한 줄은 마침표로 끝나요');
  assert.match(all, /'보내는 중' : '신고 보내기'/);
  assert.match(all, /busyText=(?:\{')?"?저장하는 중/);
});

test('옆 칸을 열면(G13 → D-21) 창을 넓혀 자리를 내고, 넓힐 수 없을 때만 목록을 접음. 닫을 때는 창도 목록도 건드리지 않음', () => {
  const app = src('App.jsx');
  // 예전에는 대화 칸이 480px 보다 좁아지면 목록을 접었어요. 이제는 lib/windowNeed.js fitWindow 하나가 정해요(셈은 test/windowNeed.test.mjs).
  assert.match(app, /if \(tab\) askRoom\('side'\);/);
  assert.match(app, /askRoom\('side'\);\n\s+setThread\(view\);/);
  assert.match(app, /if \(closing\) return openSide\(null\);/);
  assert.doesNotMatch(app, /listFoldNeeded|listKept|listFoldRef/);
  // 저절로 접힌 것은 사람이 접은 값(sideHidden)과 따로: 자리가 생기면 그대로 돌아옴
  assert.match(app, /const sideClosed = sideHidden \|\| sideTight;/);
  assert.match(app, /if \(tight !== nowTight\) setTight\(nowTight\);/);
});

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
import { readKoSource } from './koSource.mjs';

const src = (p) => readKoSource(new URL(`../src/${p}`, import.meta.url), 'utf8');
const SOLO = 'solo:claude:3f2b9c1e-0000-4000-8000-000000000001';

test('승인 제목은 두 앱 같은 질문(명령·쓰기·수정·폴더 밖·MCP·그 밖·계획·되묻기·입력)', () => {
  assert.equal(approvalQuestion({ tool: 'Bash' }), '명령을 실행해도 될까요?');
  assert.equal(approvalQuestion({ kind: 'command', tool: '명령 실행' }), '명령을 실행해도 될까요?');
  assert.equal(approvalQuestion({ act: 'command' }), '명령을 실행해도 될까요?');
  assert.equal(approvalQuestion({ tool: 'Write' }), '파일을 써도 될까요?');
  assert.equal(approvalQuestion({ tool: 'Edit' }), '파일을 수정해도 될까요?');
  assert.equal(approvalQuestion({ kind: 'file', tool: '파일 수정' }), '파일을 수정해도 될까요?');
  assert.equal(approvalQuestion({ act: 'file' }), '파일을 수정해도 될까요?');
  assert.equal(approvalQuestion({ tool: 'Read', outside: true }), '폴더 밖을 봐도 될까요?');
  assert.equal(approvalQuestion({ tool: 'mcp__x__y', server: 'x' }), 'MCP 도구를 써도 될까요?');
  assert.equal(approvalQuestion({ tool: 'WebFetch' }), '도구를 써도 될까요?');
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

test('승인 카드·창: 질문형 제목, [거절]은 보통 단추, 주 단추 [한 번 승인]은 오른쪽 끝(기억 선택을 고르면 "승인")', () => {
  const card = src('components/AiParts.jsx');
  const dlg = src('dialogs/ApprovalDialog.jsx');
  assert.match(dlg, /const title = approvalQuestion\(req\);/);
  assert.match(dlg, /export const allowLabel = \(req, \{ remember = false, rule = false \} = \{\}\) => \(\(req\.rule && rule\) \|\| \(remember && !req\.outside && !req\.noRemember\) \? '승인' : '이번만 승인'\);/);
  assert.match(card, /<button type="button" className="btn sm" disabled=\{busy\} onClick=\{\(\) => answer\('deny'\)\}>거절<\/button>\n\s*<button type="button" className="btn sm primary".*\{allowLabel\(req, \{ remember, rule \}\)\}<\/button>/);
  assert.doesNotMatch(card + dlg, /내 AI가 (명령을 실행|파일을 수정|도구를 쓰)려고 해요/);
  assert.doesNotMatch(card, /btn sm danger" disabled=\{busy\} onClick=\{\(\) => answer\('deny'\)\}/);
  // 단추가 다음 줄로 내려가도 오른쪽 끝
  assert.match(src('styles.css'), /\.ai-approval-foot > \.grow \+ \.btn \{ margin-left: auto; \}/);
});

test('승인 띠(B1): 에이전트 화면에서는 본문 맨 위 흐름 속에 두어 내 말풍선을 가리지 않음', () => {
  const css = src('home.css');
  const home = src('components/Home.jsx');
  assert.doesNotMatch(css, /\.home\.solo > \.approval-strip \{ margin-top/);
  assert.match(css, /\.home-strips \{ flex: none; display: flex; flex-direction: column;/);
  assert.doesNotMatch(css, /\.home-strips \{ position: absolute/);
  assert.match(home, /<div className="home-strips">\{topStrip\}/);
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
  assert.match(s, /\(check \? check\[a\.id\]\?\.connected : a\.id === defaultChoice\)/);
  assert.match(s, /aria-label="기본 플랫폼" disabled=\{!check\}/);
});

test('이름·입력칸(G10)·문구(G12)', () => {
  assert.match(src('components/Home.jsx'), /idleText=\{startPage \? '\{name\}에게 맡길 일을 적어 주세요' : '\{name\}에게 물어보기'\}/);
  const all = ['components/ReportForm.jsx', 'components/ReportHistory.jsx', 'components/AgentImport.jsx', 'components/Home.jsx', 'lib/historyText.js', 'components/UserBlocks.jsx'].map(src).join('\n');
  assert.doesNotMatch(all, /중…|지난 대화 가져오기|지난 대화를 받는|신고가 없어요\.|차단한 사용자가 없어요\./);
  assert.match(all, /'보내는 중' : '신고 보내기'/);
  assert.match(all, /'저장하는 중' : '처리 저장'/);
});

test('좁은 창의 대화 정보(G13): 열 때 대화 칸이 480px 보다 좁아지면 목록을 먼저 접고, 닫을 때는 목록을 건드리지 않음', () => {
  const app = src('App.jsx');
  // 접을지 정하는 셈을 lib/layout.js listFoldNeeded 하나로 모아(처음 그릴 때·창 크기 바뀔 때도 같은 규칙을 써서) 식 대신 함수 부르기를 봐요.
  // 2026-11 보조 패널 하나: 대화 정보 탭도 칸 하나의 너비(aiWidth)를 쓰고, 닫으면 칸 전체를 닫아요(openSide(null)).
  assert.match(app, /if \(!closing && !config\.windowRoomId && !sideHidden && listFoldNeeded\(\{ width: sideW, info: true, infoWidth: aiWidth \}\)\) toggleSidebar\(\);/);
  assert.match(app, /if \(closing\) return openSide\(null\);/);
});

test('좁은 창의 대화 정보(G13): 처음 그릴 때·되살린 칸·창 크기가 바뀔 때도 대화 칸이 모자라면 목록을 접고, 사람이 펼친 목록은 그대로 둠', () => {
  const app = src('App.jsx');
  // 그린 뒤 접어요(이른 return 앞의 효과가 그릴 때 정한 listFold 를 읽음). 창 너비·옆 칸 열림이 바뀌면 사람이 펼친 뜻을 풀어요.
  // 2026-11 보조 패널 하나: 칸은 늘 내 AI 칸 자리 하나라 그 규칙으로 접고, 탭만 바꿀 때는 사람이 펼친 목록을 그대로 둬요(열림만 키에 넣음).
  // 두 책상이 나란히 보이는 동안(한 작업 공간)은 자동 접기를 쓰지 않음
  assert.match(app, /const listFold = !config\.windowRoomId && !homeShown && !sideHidden && !openThreadNow && !paneRule && paneWFresh\s+&& listFoldNeeded\(\{ width: sideW, ai: layout\.aiMode === 'dock' \}\);/);
  assert.match(app, /listFoldRef\.current\.key = `\$\{winW\}:\$\{sideShown\}`;/);
  assert.match(app, /if \(f\.key !== f\.seen\) \{ f\.seen = f\.key; listKept\.current = false; \}\n    if \(f\.need && !listKept\.current\) setListShown\(false\);/);
  assert.match(app, /setSideHidden\(\(h\) => \{ listKept\.current = h;/); // 접힌 목록을 직접 펼치면 그 뜻을 따름
  // 효과는 boot 를 기다리는 이른 return 보다 앞에 있어야 해요(훅 순서).
  assert.ok(app.indexOf('const listFoldRef = useRef(') < app.indexOf("if (boot === 'loading') return"));
});

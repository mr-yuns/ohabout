// AI 승인 만료·멈춤, 도구 묶음 상태, 파일 미리보기 인코딩, 터미널 찾기 강조, 좁은 칸 라벨, 되감기·참고 자료
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chatPreToolUse, denyMessage, planReply, TIMEOUT_MESSAGE, PLAN_KEEP_MESSAGE } from '../electron/ai/claude.mjs';
import './support/flowHarness.mjs'; // electron 모듈을 대신하는 훅(Orchestrator 를 불러오기 전에)
import { finalParts } from '../electron/ai/feed.mjs';
import { textPreview } from '../electron/previewKind.mjs';
import { buildPreview } from '../electron/preview.mjs';
import { APPROVAL_STATE, approvalPlacement, approvalsAfter, groupLabel, groupStatus, planStateLabel, remainSoon } from '../src/lib/aiParts.js';

import { readKoSource } from './koSource.mjs';
const read = (p) => (p.endsWith('.jsx') ? readKoSource(new URL(`../${p}`, import.meta.url), 'utf8') : readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
const tool = (id, group, status = 'done') => ({ id, kind: 'tool', group, status, label: id });

test('1 승인에는 기한이 없음: 카드가 저절로 끝나지 않고, AI 에게 "시간 초과"를 알리는 것은 보호 훅의 기다림(약 24일)이 끝날 때뿐', async () => {
  assert.equal(denyMessage('timeout'), TIMEOUT_MESSAGE);
  assert.match(TIMEOUT_MESSAGE, /오랫동안 답하지 않았습니다\. 필요하면 다시 요청하세요/);
  assert.doesNotMatch(TIMEOUT_MESSAGE, /10분/);
  assert.match(denyMessage('user'), /허용하지 않았습니다/);
  assert.match(denyMessage('abort'), /허용하지 않았습니다/);
  // 계획 승인은 답이 없어 끝나는 일이 없어 [계속 계획]과 같은 글만
  assert.equal(planReply('deny', {}).result.message, PLAN_KEEP_MESSAGE);
  assert.equal(planReply('plan-default', { plan: 'x' }).result.behavior, 'allow');

  // 보호 훅: 훅의 기다림(GUARD_WAIT_MS)이 끝나면 시간 초과 글, 사람이 거절하면 거절 글
  const cwd = mkdtempSync(join(tmpdir(), 'r14c-'));
  const sig = new AbortController().signal;
  const call = { tool_name: 'Write', tool_input: { file_path: '.claude/settings.json' } };
  const slow = chatPreToolUse({ cwd, waitMs: 10, approve: () => new Promise(() => {}) });
  assert.equal((await slow(call, 'b', { signal: sig })).hookSpecificOutput.permissionDecisionReason, TIMEOUT_MESSAGE);
  const refused = chatPreToolUse({ cwd, approve: async () => false });
  assert.match((await refused(call, 'c', { signal: sig })).hookSpecificOutput.permissionDecisionReason, /허용하지 않았습니다/);

  // canUseTool 이 끝난 방식을 받아 거절 글을 고르고, 도구 결과의 거절·시간 초과 글은 "거절함"으로 셈(예전 판의 10분 글도)
  const src = read('electron/ai/claude.mjs');
  assert.match(src, /onSettled: \(how\) => \{ if \(settled\) settled\.how = how; \}/);
  assert.match(src, /const r = planReply\(answer, input, /);
  assert.match(src, /if \(await approve\(toolName, input, toolSignal, mcpServer\?\.name, !!verdict\.outside, 'claude', null, settled\)\) return \{ behavior: 'allow', updatedInput: input \};\n\s*return \{ behavior: 'deny', message: denyMessage\(settled\.how\) \};/);
  assert.match(src, /status: claudeResultStatus\(c\.is_error, body\)/);
  const { claudeResultStatus } = await import('../electron/ai/claude.mjs');
  assert.equal(claudeResultStatus(true, TIMEOUT_MESSAGE), 'denied');
  assert.equal(claudeResultStatus(true, '담당자가 10분 안에 답하지 않았습니다. 필요하면 다시 요청하세요.'), 'denied', '예전 기록');
  assert.equal(claudeResultStatus(true, '담당자가 10분 안에 계획에 답하지 않았습니다. 계획 모드를 그대로 두고 파일을 고치지 마세요. 필요하면 다시 승인을 요청하세요.'), 'denied', '예전 기록');
  // 메인: 기한·타이머가 없고, 끝난 방식은 onSettled 로만 알림
  const main = read('electron/main.mjs');
  assert.doesNotMatch(main, /APPROVAL_TIMEOUT_MS|approvalMs\(|expiresAt: Date\.now\(\)|waitMin:|finish\('deny', 'timeout'\)/);
  assert.match(main, /try \{ req\.onSettled\?\.\(how, \{ blocked: final !== fixed \}\); \} catch \{\}/);
});

test('1·2 승인 칸: 엔진에 끝난 방식을 넘기고, 중지는 stopped 로 바꿈(기한이 없어 timeout 은 만들지 않음, 옛 기록의 timeout 은 그대로 읽음)', async () => {
  const { Orchestrator } = await import('../electron/orchestrator.mjs');
  const run = async (how) => {
    const patched = [];
    const settledSeen = [];
    const self = {
      running: new Map(), progress() {},
      live: { change() {}, flush() {}, patch(_s, _st, id, p) { patched.push([id, p.state]); } },
      askApproval: async (req) => { req.onRequest?.({ id: 7, tool: 'Bash', summary: '' }); req.onSettled?.(how); return 'deny'; },
    };
    const ask = Orchestrator.prototype.approvalFor.call(self, 1, { streamId: 's1', title: '방', cwd: '/x', context: { kind: 'chat' } });
    const answer = await ask({ tool: 'Bash', onSettled: (w) => settledSeen.push(w) });
    return { answer, patched, settledSeen };
  };
  const stopped = await run('abort');
  assert.equal(stopped.answer, 'deny');
  assert.deepEqual(stopped.patched, [['a7', 'stopped']]);
  assert.deepEqual(stopped.settledSeen, ['abort']);
  assert.deepEqual((await run('user')).patched, [['a7', 'deny']]);
  // 옛 기록(10분 만료가 있던 판)의 timeout 은 화면 글이 그대로 있음
  assert.match(APPROVAL_STATE.timeout, /10분 동안 답이 없어/);
  assert.match(planStateLabel('timeout'), /10분 동안 답이 없어 계속 계획해요/);
});

test('2 중지·로그아웃으로 끝난 승인은 "멈춰서 답하지 않음"', () => {
  assert.equal(finalParts([{ id: 'ap', kind: 'approval', state: 'pending' }])[0].state, 'stopped');
  assert.equal(APPROVAL_STATE.stopped, '멈춰서 답하지 않음');
  assert.equal(planStateLabel('stopped'), '멈춰서 답하지 않음');
  assert.equal(planStateLabel('deny'), '계속 계획하기로 했어요');
  const main = read('electron/main.mjs');
  assert.match(main, /function denyAllApprovals\(\) \{\n\s*for \(const \{ finish \} of \[\.\.\.pendingApprovals\.values\(\)\]\) finish\('deny', 'abort'\);/);
  // 멈춘 승인은 붉은 방패가 아니라 흐린 안내 표시
  assert.match(read('src/components/AiParts.jsx'), /p\.state === 'stopped' \? <Icon\.Info size=\{14\} className="part-dim" \/>/);
});

test('3 끝난 승인 창·선택 질문·입력 요청: 끝난 까닭(abort·answered)을 실어 보내고, 화면에는 남은 시간이 없음', () => {
  const main = read('electron/main.mjs');
  assert.match(main, /const CANCEL_REASON = \{ abort: 'abort', user: 'answered' \};/);
  assert.match(main, /pending \? scoped : \{ id: item\.id, reason: CANCEL_REASON\[how\] \|\| 'answered', drop: contents !== keeper \}/);
  assert.match(main, /sendApproval\(item, false, how, ended\);/);
  const app = read('src/App.jsx');
  assert.match(app, /window\.room\.onApprovalCancel\(\(\{ id, drop \}\) => \{/);
  assert.doesNotMatch(app, /approvalTimeoutText/);
  // 남은 시간 표시는 없앰(승인 창·선택 질문·입력 요청·승인 칸·계획 카드). 폰은 옛 Mac 이 보낸 expiresAt 에만 남은 시간을 보여 remainSoon 은 남김
  for (const f of ['src/dialogs/ApprovalDialog.jsx', 'src/dialogs/ChoiceDialog.jsx', 'src/dialogs/FormDialog.jsx', 'src/components/AiParts.jsx']) {
    assert.doesNotMatch(read(f), /RemainLeft|10분 안에|30분 안에/, f);
  }
  const now = 1_000_000;
  assert.equal(remainSoon(now + 61e3, now), false);
  assert.equal(remainSoon(now + 60e3, now), true);
  assert.equal(remainSoon(0, now), false);
  const choice = read('src/dialogs/ChoiceDialog.jsx');
  assert.match(choice, /<div className="pm-head">[\s\S]*?<h2[^>]*>\{q\.question\}<\/h2>[\s\S]*?<DockPager \/>/);
});

test('4 가운데 창의 계획 승인은 계획 카드([더 다듬기]·[진행하기]·다음 방식)로', () => {
  const app = read('src/App.jsx');
  assert.match(app, /\{approval\?\.kind === 'plan' && !approval\.choice && !approval\.form && <PlanDialog key=\{approval\.id\} req=\{approval\} more=\{moreApprovals\}/);
  assert.match(app, /\{approval && !approval\.choice && !approval\.form && approval\.kind !== 'plan' && \(\n\s*<ApprovalDialog/);
  const parts = read('src/components/AiParts.jsx');
  assert.match(parts, /export function PlanDialog\(\{ req, more = 0, onToast = null, onRefine = null, onDismiss \}\) \{\n\s*const \{ t \} = useT\(\);\n\s*return \(\n\s*<Modal title="계획을 확인해 주세요"[^\n]*lockOutside onClose=\{onDismiss\}[^\n]*>\n\s*<PlanCard p=\{req\} req=\{req\} onToast=\{onToast\} onRefine=\{onRefine\} dialog \/>/);
  const bar = parts.slice(parts.indexOf('function PlanBar('), parts.indexOf('function PlanCard('));
  assert.match(bar, /refine \? 'ai\.parts\.planJustKeep' : 'ai\.parts\.keepPlanning'/);
  assert.match(bar, /onClick=\{\(\) => answer\(modes\[0\]\.value\)\}>진행하기<\/button>/);
  assert.match(bar, /<Menu [^\n]*label="승인한 뒤의 승인 방식"/);
  assert.match(bar, /\{modes\.map\(\(\{ value: v, label, description: desc \}\) => <button key=\{v\}[^\n]*answer\(v\)/, '다음 방식을 고르면 그 방식으로 진행');
});

test('5 도구 묶음: 멈춤·거절·실패를 따로 세고, 멈춘 묶음은 초록 체크가 아님', () => {
  const g = (...items) => ({ group: 'command', items });
  assert.equal(groupLabel(g(tool('a', 'command', 'stopped'), tool('b', 'command', 'stopped'))), '명령 2개 실행함 · 2개 멈춤');
  assert.equal(groupStatus(g(tool('a', 'command', 'stopped'), tool('b', 'command'))), 'stopped');
  assert.equal(groupLabel(g(tool('a', 'command', 'denied'), tool('b', 'command'))), '명령 2개 실행함 · 1개 거절함');
  assert.equal(groupStatus(g(tool('a', 'command', 'denied'), tool('b', 'command'))), 'denied');
  assert.equal(groupLabel(g(tool('a', 'command', 'error'), tool('b', 'command', 'denied'), tool('c', 'command', 'stopped'))), '명령 3개 실행함 · 1개 실패 · 1개 거절함 · 1개 멈춤');
  assert.equal(groupStatus(g(tool('a', 'command', 'error'), tool('c', 'command', 'stopped'))), 'stopped');
  assert.equal(groupStatus(g(tool('a', 'command', 'error'), tool('b', 'command'))), 'error');
  assert.equal(groupStatus(g(tool('a', 'command', 'running'), tool('b', 'command', 'stopped'))), 'running');
  assert.equal(groupLabel(g(tool('a', 'command'), tool('b', 'command'))), '명령 2개 실행함');
  assert.equal(groupStatus(g(tool('a', 'command'), tool('b', 'command'))), 'done');
  const parts = read('src/components/AiParts.jsx');
  assert.match(parts, /const status = groupStatus\(g\);/);
  assert.match(parts, /className="part-group" head=\{<>\n\s*<StatusMark status=\{status\} kind=\{g\.group\} \/>/);
  // 끝난 줄도 도는 줄도 흐린 종류 아이콘(설계 D: Claude·Codex 앱처럼 조용히, 도는 고리는 입력칸 위 상태 줄 하나에만)
  assert.match(parts, /return <Kind size=\{14\} className="part-dim part-kind" \{\.\.\.working\} \/>;/);
});

test('6 텍스트 미리보기: BOM(UTF-8·UTF-16LE·BE)을 먼저 보고, UTF-8 이 아니면 EUC-KR(CP949)로 읽음(읽은 방식은 알리지 않음)', async () => {
  const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('한글 abc', 'utf16le')]);
  assert.deepEqual(textPreview(le), { text: '한글 abc', truncated: false, binary: false, encoding: 'utf-16le' }); // 0 바이트가 많아도 글자
  const be = Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from('한글 abc', 'utf16le').swap16()]);
  assert.equal(textPreview(be).text, '한글 abc');
  assert.deepEqual(textPreview(Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from('a,b')])), { text: 'a,b', truncated: false, binary: false });
  // 0 바이트 검사는 BOM 뒤에서(UTF-8 BOM 뒤에 0 이 있으면 글자가 아님)
  assert.equal(textPreview(Buffer.from([0xef, 0xbb, 0xbf, 0x41, 0x00])).binary, true);
  assert.equal(textPreview(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00])).binary, true);
  // EUC-KR(CP949): "가나 A"
  const kr = textPreview(Buffer.from([0xb0, 0xa1, 0xb3, 0xaa, 0x20, 0x41]));
  assert.equal(kr.text, '가나 A');
  assert.equal(kr.encoding, 'euc-kr');
  assert.equal(kr.note, undefined);
  // 자른 자리의 반쪽 글자는 UTF-8 오류로 보지 않음(EUC-KR 로 잘못 넘어가지 않게)
  const cut = textPreview(Buffer.from('가'.repeat(1000)), 1000);
  assert.deepEqual([cut.text, cut.truncated, cut.encoding], ['가'.repeat(333), true, undefined]);
  const wideCut = textPreview(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('가나다', 'utf16le')]), 5);
  assert.deepEqual([wideCut.text, wideCut.truncated], ['가', true]);
  const view = await buildPreview({ name: 'old.txt', mime: '', bytes: Buffer.from([0xc7, 0xd1, 0xb1, 0xdb]) }, tmpdir());
  assert.equal(view.kind, 'text');
  assert.equal(view.text, '한글');
  assert.equal(view.note, '');
  assert.equal((await buildPreview({ name: 'a.txt', mime: '', bytes: Buffer.from('ok') }, tmpdir())).note, '');
});

test('7 터미널 찾기: 출력이 이어지는 동안에도 직전 결과를 그려 강조가 지워지지 않음', () => {
  const src = read('src/components/TerminalFind.jsx');
  assert.match(src, /paintVisible\(canvas\.current, term, matches, index\);/);
  assert.ok(!/dirty \? null : matches/.test(src), '다시 찾기 전까지 강조를 지우는 코드가 남아 있음');
});

test('8 좁은 칸: 라벨은 줄어들며 말줄임(전문은 title), 고칠 내용 머리글과 범례를 나눔', () => {
  const css = read('src/styles.css');
  assert.match(css, /\.part-label \{ flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;/);
  const parts = read('src/components/AiParts.jsx');
  assert.match(parts, /<span className="part-label" title=\{label\}>/);
  assert.match(parts, /<span className="part-label" title=\{label\}>\{label\}<\/span>/);
  const dlg = read('src/dialogs/ApprovalDialog.jsx');
  assert.match(dlg, /req\.diff \? '수정할 내용' : isFile/);
});

test('9 여기서부터 다시: 입력칸에 쓰던 글이 있으면 그 뒤에 이어 붙임', () => {
  const src = read('src/components/AiChat.jsx');
  assert.match(src, /setText\(\(cur\) => \(!whole && cur\.trim\(\) \? `\$\{cur\.trimEnd\(\)\}\\n\\n\$\{more\}` : more\)\);/);
  assert.match(src, /if \(back\) bringIn\.current\(back\);/);
  assert.ok(!src.includes("setText((cur) => (cur.trim() ? cur : r.text || ''));"), '쓰던 글이 있으면 되감은 말을 버리는 코드가 남아 있음');
});

test('10 홈 세션 참고 자료의 파일 칩은 "이 대화의 폴더" 안내', () => {
  const sources = read('src/components/Sources.jsx');
  assert.match(sources, /const fileTip = tip \|\| '[^']* 참고 폴더에서 열어 봐요\.';/);
  assert.match(sources, /title=\{`\$\{it\.text\}\\n\$\{fileTip\}`\}/);
  assert.match(read('src/components/AiChat.jsx'), /<Sources label="참고 자료" refs=\{e\.refs\} source=\{api\.folder\} dm=\{channel\?\.dm\} fileTip=\{channel \? undefined : '이 작업의 폴더에서 열어 봐요\.'\}/);
});

test('11 승인 창의 "뒤에 N건": 이어서 가운데에 뜰 것만 셈 · 도는 표시는 화면 읽기 프로그램이 읽음', () => {
  const a = { id: 1, roomId: 10 }, b = { id: 2, roomId: 10 }, other = { id: 3, roomId: 11 }, choice = { id: 4, roomId: 10, choice: true }, hint = { id: 5, roomId: 10, primaryOnly: true };
  const list = [a, b, other, choice, hint];
  assert.equal(approvalsAfter(list, { currentId: 10, aiShown: false }), 2); // b·choice (다른 방·주 창 안내는 빼고)
  assert.equal(approvalsAfter(list, { currentId: 10, aiShown: true }), 0); // 말풍선 안 칸으로 답하는 승인은 빼고 선택 질문 하나만 창으로
  assert.equal(approvalsAfter(list, { currentId: 10, aiShown: false, dismissed: new Set([2]) }), 1);
  assert.equal(approvalPlacement(list, { currentId: 10, aiShown: false }).modal, a);
  assert.match(read('src/App.jsx'), /const moreApprovals = approvalsAfter\(windowRequests, placeOpts\);/);
  // 실행 중 도구 줄은 멈춘 종류 아이콘이지만(2026-12-22) 화면 읽기는 그대로 "하는 중"
  assert.match(read('src/components/AiParts.jsx'), /status === 'running' \? \{ role: 'img', 'aria-hidden': false, 'aria-label': (t\('ai\.parts\.working'\)|'하는 중') \} : \{\}/);
});

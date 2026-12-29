// 남의 글·AI 답·파일이 어떤 모양이어도 앱이 멈추지 않아요: 짝이 맞지 않는 괄호나 공백이 가득한 10만 자(채널 글의 한도보다 조금 긴 길이)에서 걸리는 시간이 길이만큼만 늘어요.
// 다른 일이 많은 Mac 에서도 흔들리지 않게 이 프로세스가 쓴 CPU 시간으로 재요. 지금은 모두 0.2초 안이고, 되풀이마다 끝까지 다시 읽던 옛 식은 5초가 넘어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { decisionReplyDraft, decisionRequestDraft } from '../core/decisionRequest.mjs';
import { askText } from '../core/askParts.mjs';
import { attachmentIssue } from '../core/moderation.mjs';
import { plainPreview } from '../core/notificationPreview.mjs';
import { takeSetups } from '../core/serviceBotSetup.mjs';
import { saidTaskChange } from '../core/taskChange.mjs';
import { acpMcpProblems } from '../electron/simHooks.mjs';
import { aiErrorL10n, limitTime, resetTime } from '../electron/aiError.mjs';
import { cleanSessionName } from '../electron/aiSession.mjs';
import { safeFileName } from '../electron/attachments.mjs';
import { guardedCommand } from '../electron/ai/claude.mjs';
import { firedTexts } from '../electron/ai/claudeLive.mjs';
import { codexHeartbeat } from '../electron/ai/codexMarkup.mjs';
import { hideTyped } from '../electron/ai/elicit.mjs';
import { forcedRemove } from '../electron/ai/modeSwitch.mjs';
import { folderMcpNames, ompMcpEnv } from '../electron/ai/ompMcp.mjs';
import { tidySources } from '../electron/draft.mjs';
import { executableKind } from '../electron/fileKinds.mjs';
import { parsePlan } from '../electron/flow.mjs';
import { takeJson } from '../electron/flowBrief.mjs';
import { parseRefereeBlock } from '../electron/gameReferee.mjs';
import { guideForQuestion } from '../electron/questionGuide.mjs';
import { checkCoverage } from '../electron/relay.mjs';
import { clipStepText } from '../electron/remoteAi.mjs';
import { newLinks } from '../electron/review.mjs';
import { sealedAs } from '../electron/serviceBots/botFilters.mjs';
import { forcedAcpCall, forcedCommand, mcpToolName, outboundCodes } from '../electron/serviceBots/extGuard.mjs';
import { parseLook } from '../electron/serviceBots/lookAround.mjs';
import { parseUpkeep } from '../electron/serviceBots/memoryUpkeep.mjs';
import { parseReply } from '../electron/serviceBots/policy.mjs';
import { parseShell } from '../electron/serviceBots/shellWords.mjs';
import { prOf } from '../electron/serviceBots/worktree.mjs';
import { askedText } from '../electron/askWords.mjs';
import { claudeShellText, compactText } from '../electron/soloSessions.mjs';
import { mergeWork } from '../electron/workspaceMemory.mjs';
import { diffRows, taskCommand, thinkingTitle } from '../src/lib/aiParts.js';
import { launchNotice } from '../src/lib/aiTasks.js';
import { dangerRanges } from '../src/lib/approvalView.js';
import { splitDesc } from '../src/lib/descLine.js';
import { inlineMarks } from '../src/lib/mdInline.js';
import { plainLine } from '../src/lib/newLines.js';
import { reviewRequestText } from '../src/lib/review.js';
import { shelfLists } from '../src/lib/roomShelf.js';
import { answerLine, cardOf } from '../src/lib/serviceBots.js';
import { shareLead } from '../src/lib/shareLead.js';

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(here, '.tmp-long-'));
await build({ entryPoints: [join(here, '../src/lib/markdown.jsx')], outfile: join(dir, 'md.mjs'), bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', define: { 'import.meta.env': '{}' }, logLevel: 'error' });
const { Markdown } = await import(pathToFileURL(join(dir, 'md.mjs')).href);
rmSync(dir, { recursive: true, force: true });
const draw = (text, props) => renderToStaticMarkup(React.createElement(Markdown, { text, conversation: true, html: true, ...props }));

const work = mkdtempSync(join(tmpdir(), 'ohabout-long-'));
for (const d of ['.codex', '.omp', 'home']) mkdirSync(join(work, d));
const inFolder = (file, text, run) => { writeFileSync(join(work, file), text); try { return run(); } finally { rmSync(join(work, file)); } };
const ompServers = (yml) => inFolder('.omp/config.yml', yml, () => { const x = ompMcpEnv({ cwd: work, env: { HOME: join(work, 'home'), PI_CONFIG_FILES: '.omp/config.yml' }, home: join(work, 'home') }); try { return JSON.parse(readFileSync(x.env.PI_CONFIG_FILES.split(':').at(-1), 'utf8')).mcp.acpServers; } finally { x.cleanup(); } });
test.after(() => rmSync(work, { recursive: true, force: true }));

const of = (unit, { head = '', tail = '', size = 100_000 } = {}) => head + unit.repeat(Math.ceil(size / unit.length)) + tail;
const gap = (head, tail = 'x') => of(' ', { head, tail }); // 가운데 공백이 가득
const wide = (cols, rows) => `${'|a'.repeat(cols)}|\n${'|--'.repeat(cols)}|\n${'|b|\n'.repeat(rows)}\n`; // 머리줄만 넓은 표
const ROWS = {
  '서비스 봇의 답': [parseReply, of(' ', { tail: 'x' }), of('<ohabout-pc-work>'), of('<ohabout-event-note '), of('</ohabout-mail-draft>')],
  '봇의 둘러보기 답': [parseLook, gap('<'), of('<ohabout-suggest>'), of('<ohabout-pc-work^/ ')],
  '봇 기억 정리 답': [parseUpkeep, gap('<ohabout-memory-same'), of('<ohabout-memory>')],
  '봇 만들기 제안': [(t) => takeSetups(t, { keep: true }), of(' ', { tail: 'x' }), of('<ohabout-setup>')],
  '봇이 내보낼 글의 메일 주소': [(t) => outboundCodes(t), of('a'), of('a.')],
  '봇의 도구 이름·설정 명령': [(t) => [mcpToolName({ title: t }), forcedCommand(`git config "${t}"`)], of('_', { head: 'mcp__', tail: ' x' }), of(' (', { head: 'a', tail: ' MCP Server) x' }), of(' (', { head: 'a', tail: ' MCP Server)' }), of(' diff..')],
  '잠근 파일인지 보기(sops)': [(t) => sealedAs(`a: ENC[AES256_GCM,x]\n${t}`), gap('- '), gap('a'), of('- ', { tail: '!' })],
  '게임 판정 답': [parseRefereeBlock, of('`', { tail: 'ohabout-game\nabc' }), of('```ohabout-game\n')],
  '전할 말의 빠진 번호': [(t) => checkCoverage([{ n: 1 }], t), of(' ', { tail: 'x' })],
  'Codex 예약 봉투': [codexHeartbeat, gap('<heartbeat><message>', '</heartbeat>'), of('```xml\n<heartbeat>', { size: 400_000 })],
  '흐름의 JSON': [takeJson, of('\n~~~json', { size: 300_000 }), of('\n')],
  '흐름의 계획': [parsePlan, gap('[할 일]\n- a @'), gap('[질문]\n- @'), gap('[할 일]\n- a | b | 근거')],
  '초안의 출처': [(t) => tidySources(t, '/r'), of('['), of('](')],
  '알림 미리보기': [plainPreview, of('['), of('!['), of('[a](https://a'), of('![a](')],
  '새 글 한 줄': [plainLine, of('['), of('![')],
  '대화 글 그리기': [draw, of('['), of('!['), of('[a](<'), of('+a'), of('\n', { tail: 'x' }), of('<details>\n'), of('<summary>')],
  '채널 글 그리기': [(t) => draw(t, { html: false, conversation: false }), wide(3000, 3000), wide(33, 33).repeat(80), of('['), of('!['), of('[a](b'), of('+a')],
  '쓰는 중인 글 그리기': [(t) => draw(t, { streaming: true, chunked: true }), of('\t'), of('['), of('\n', { tail: 'x' }), of('`')],
  '글 속 표시 찾기': [(t) => [...inlineMarks(t)].length, of('['), of('![a]('), of('+a/')],
  '질문에 맞는 기준': [(t) => guideForQuestion(t, '무엇인가요 a b'), gap('# ', 'x\u2028')],
  '대화 이름': [(t) => cleanSessionName(t), gap('a'), of('"', { head: 'a', tail: 'x' }), gap('제목')],
  'AI 오류 글': [(t) => [resetTime(t), limitTime(t, 0), aiErrorL10n({ message: t }, 'claude')], gap('resets at'), of('executable '), of('hit your '), gap('오전')],
  'Claude 명령 읽기': [(t) => guardedCommand('/w', t), of('1')],
  'Claude 예약 견주기': [(t) => firedTexts('b', [{ prompt: t }]), gap('a')],
  '지우기 명령': [forcedRemove, of('rm ', { head: '$(', size: 300_000 })],
  '질문의 비밀값': [(t) => hideTyped([{ id: 'a', question: t }], { a: 'x' }), gap('what'), gap('which'), of('('), of('토큰이 필요해요\n')],
  '저장소의 MCP 설정': [(t) => [inFolder('.mcp.json', t, () => folderMcpNames(work)), inFolder('.codex/config.toml', t, () => folderMcpNames(work)), ompServers(t)], of('/*'), of('\\"'), of('{', { head: 'mcp_servers = {', tail: of('}') }), of('\n'), of(' #a', { tail: '"' }), of('a=1\n', { head: '[mcp_servers.a]\n' })],
  '격리 시험의 설정': [(t) => acpMcpProblems('grok', { home: '/h', cwd: '/w', read: () => t, exists: (p) => p.endsWith('.toml'), list: () => [] }), of('\n', { tail: 'x' })],
  '첨부 이름': [(t) => [attachmentIssue(t, '', new Uint8Array()), executableKind(t), safeFileName(t)], of('.', { head: 'a', tail: 'x' }), of('.-', { head: 'a', tail: 'x' })],
  '파일 바꾸기 확인 글': [(t) => askText({ files: [{ path: 'a', text: t }] }), of('\n', { tail: 'x' })],
  '작업 기억 합치기': [(t) => mergeWork(t, 'x', '새 줄'), of('\n', { tail: 'x' })],
  '결정 요청 초안': [(t) => [decisionRequestDraft(t), decisionReplyDraft(t)], of('#', { head: '# ', tail: 'x' }), gap('# a'), gap('**a** '), of('(', { head: '# ' })],
  '할 일 말': [(t) => saidTaskChange(t, 'done', { title: '일' }), of('아직'), of('까 ', { head: '까' })],
  '작업 걸음 글': [clipStepText, of(' ', { tail: 'x' })],
  '검토의 새 링크': [(t) => newLinks([t], []), of('.', { head: 'https://a', tail: 'x' })],
  '셸 명령': [parseShell, of('.', { head: '{' }), of('{')],
  'PR 주소': [prOf, of('http://', { size: 500_000 })],
  '지난 대화 읽기': [(t) => [askedText(t), claudeShellText(t), compactText(t)], of(' ', { tail: 'x' }), of('\n', { tail: 'x' }), of('</bash-input><bash-stdout>', { head: '<bash-input>' })],
  '작업 카드': [(t) => [thinkingTitle(t), launchNotice(t), diffRows(`@@${t}`), taskCommand({ id: 'a', kind: 'shell' }, { live: [{ kind: 'tool', id: 'a', output: t }] })], of('\n', { tail: 'x' }), of(' ', { tail: 'x' })],
  '위험한 명령 표시': [dangerRanges, of('rm '), of('git push '), of('git reset '), of('find '), of('dd '), gap('dd'), of('f', { head: 'git clean -', tail: '_' })],
  '설명·의견 글': [(t) => [splitDesc(t), reviewRequestText([{ side: 'new', path: 'a', line: 1, text: t }], (k) => k)], gap('a')],
  '선반의 링크': [(t) => shelfLists([{ id: 1, createdAt: 1, links: [t] }], ''), of('*', { head: 'https://a.b/', tail: 'x' }), of('/', { head: 'https://a.b/', tail: 'x' })],
  '봇 답의 첫 줄·카드': [(t) => [answerLine(t), cardOf(t, { state: 'done' })], of('\n', { tail: 'x' }), of('— ', { tail: '\n가' })],
  '나눌 답의 앞부분': [shareLead, of('\n', { head: '# a', tail: 'x' })],
};
for (const [name, [run, ...texts]] of Object.entries(ROWS)) test(`긴 글: ${name}`, () => {
  for (const text of texts) {
    const at = process.cpuUsage();
    run(text);
    const { user, system } = process.cpuUsage(at);
    assert.ok(user + system < 1500e3, `${JSON.stringify(text.slice(0, 24))}: ${Math.round((user + system) / 1000)}ms`);
  }
});

test('빨라진 자리도 뜻은 그대로예요', () => {
  // 짝이 맞지 않는 [ 는 그대로 두고 온전한 링크와 그림은 글만 남겨요
  assert.equal(plainPreview('[a [b](https://a.b/c) ![d](e) [] ![x'), 'a [b d [] ![x');
  assert.equal(plainPreview('[a] [b](https://a.b/c)'), '[a] b');
  // 두 자리 글자 앞의 + 에서 끝없이 돌지 않아요
  assert.deepEqual([...inlineMarks('+\u{1D400}+a/b.js')].map((m) => m[0]), ['+\u{1D400}+a/b.js']);
  assert.match(draw('+\u{1D400} 가'), /\+\u{1D400} 가/u);
  // 접는 칸은 스무 겹까지 겹쳐요. 그 안쪽의 글도 남아요
  const deep = draw(`${'<details>\n'.repeat(30)}안쪽 글\n${'</details>\n'.repeat(30)}끝`);
  assert.equal(deep.match(/<details/g).length, 20);
  assert.match(deep, /안쪽 글/);
  assert.match(deep, /끝<\/p><\/div>$/);
  assert.equal(draw('<details>\n<details>\n가\n</details>\n</details>').match(/<details/g).length, 2);
  // 한 줄에서 위험한 명령이 없는 것 뒤의 위험한 명령
  const marked = (s) => dangerRanges(s).map(([a, b]) => s.slice(a, b));
  assert.deepEqual(marked('dd if=a | mkfs.ext4 /dev/x; git push origin main; git push -f'), ['mkfs.ext4', '-f']);
  assert.deepEqual(marked('rm a b; rm x -rf && git clean -n; git clean -xfd'), ['rm x -rf', 'git clean -xfd']);
  assert.deepEqual(marked('dd  if=a of=/dev/disk2 bs=1m'), ['dd  if=a of=/dev/disk2']);
  // 셸 기록: 출력에 같은 표지가 적혀 있어도 다음 칸이나 끝이 오는 자리에서 끊어요
  assert.deepEqual(claudeShellText('<bash-input>echo "</bash-input>"</bash-input>\n<bash-stdout>a</bash-stdout> b\n</bash-stdout><bash-stderr></bash-stderr>'), { command: 'echo "</bash-input>"', output: 'a</bash-stdout> b' });
  assert.equal(claudeShellText('<bash-input>ls</bash-input> 뒤 글'), null);
  // 제목 끝의 # 은 제목이 아니에요
  assert.equal(decisionRequestDraft('## 결정 요청 ##  \n가\n## 다음'), '가');
  assert.equal(decisionReplyDraft('**2. 답변 초안** : \n나'), '나');
  // 저장소 설정: 겹친 표, 줄 끝 주석, 닫지 않은 주석
  assert.deepEqual(inFolder('.codex/config.toml', 'mcp_servers = { a = { command = "x", env = { k = { b = 1 } } }, c = {} }', () => folderMcpNames(work)), ['a', 'c']);
  assert.deepEqual(inFolder('.mcp.json', '{ "mcpServers": { "a": { "url": "http://b//c" }, }, } // 끝', () => folderMcpNames(work)), ['a']);
  assert.deepEqual(inFolder('.mcp.json', '{ "mcpServers": { "a": {} } } /* 끝', () => folderMcpNames(work)), []);
  assert.deepEqual(ompServers('mcp:\n  # acpServers: [x]\n  acpServers: # 가\n    - a # 나\n    - "b"\n'), ['a', 'b']);
  // 칸이 모자란 보통 표는 빈칸을 채우고, 머리줄만 넓은 표도 있는 글은 모두 보여요
  assert.equal(draw('|a|b|c|\n|--|--|--|\n|1|\n').match(/<td/g).length, 3);
  assert.equal(draw(wide(200, 200)).match(/<td[^>]*>b</g).length, 200);
  // 줄 나눔 글자가 든 주소도 그려요
  for (const t of ['[글](<\u2028b>)', '[글](https://a.b "c\u2029")', '**[글](b\u2028c)**']) assert.match(draw(t), /글/);
  draw('![글](<\u2028b>)');
  // 서버 이름이 아무리 길어도 메일 보내기는 물어요
  for (const n of [1, 5000]) assert.ok(forcedAcpCall(`gmail_send_message (${'X'.repeat(n)} MCP Server)`, { kind: 'read' }), `${n}자`);
  for (const br of ['\n', '\u2028']) assert.equal(mcpToolName({ title: `list_files (a${br}b MCP Server)` }), ''); // 줄이 나뉜 이름은 모르는 도구로 봐요
  // 질문이 여러 줄이면 뒤에서 적어 달라고 한 것까지 봐요
  const typed = (question) => hideTyped([{ id: 'a', question }], { a: 'hunter two' }).a;
  assert.notEqual(typed('비밀번호가 필요해요.\n서버가 물어봐요.\n아래에 적어 주세요.'), 'hunter two');
  assert.equal(typed('비밀번호가 필요해요.\n어떻게 할까요?'), 'hunter two');
  assert.notEqual(typed(`관리자 비밀번호를 적어 주세요.\n${'설명이에요. '.repeat(9000)}`), 'hunter two');
});

// 홈의 세션 목록·지난 대화 변환(electron/soloSessions.mjs). 자료는 모두 지어낸 것이고, 모양은 실제 응답(Claude SDK listSessions·getSessionMessages,
// Codex app-server thread/list·thread/turns/list)에서 확인한 키 이름을 따릅니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compactText, SessionSource, claudeHistory, claudeRow, claudeUserText, codexHistory, codexRow, sessionRows, HISTORY_PAGE } from '../electron/soloSessions.mjs';
import { claudeOpenElsewhere } from '../electron/ai/claude.mjs';
import { rowFailed } from '../src/lib/soloList.js';
import { channelPrompt, myFilesNote, quotesNote, roomInfoParts, WORKSPACE_OPEN_REQUEST } from '../electron/prompts.mjs';
import { memoryPromptBlock } from '../electron/workspaceMemory.mjs';
import { deltaBlock, earlierBlock } from '../electron/workspaceJournal.mjs';
import { approvedDecisionContext } from '../electron/workspaceDecision.mjs';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const C1 = '11111111-1111-4111-8111-111111111111';
const C2 = '22222222-2222-4222-8222-222222222222';
const X1 = '019a0000-0000-7000-8000-000000000001';

test('목록 한 줄: Claude 는 내가 붙인 제목 → 지은 제목 → 첫 요청, Codex 는 이름 → 첫 요청(초 단위 시각), 보조 AI·임시 스레드는 뺌', () => {
  assert.deepEqual(claudeRow({ sessionId: C1, summary: '결제 오류 조사', customTitle: '내가 붙인 이름', firstPrompt: '결제가 왜 실패하지', cwd: '/work/pay', lastModified: 1700000000000 }),
    { ai: 'claude', id: C1, name: '내가 붙인 이름', cwd: '/work/pay', at: 1700000000000 });
  assert.equal(claudeRow({ sessionId: C1, summary: '', firstPrompt: '첫 줄\n둘째 줄', lastModified: 1 }).name, '첫 줄 둘째 줄');
  assert.equal(claudeRow({ sessionId: C1, summary: '가'.repeat(200), lastModified: 1 }).name.length, 80);
  assert.equal(claudeRow({ sessionId: C1, lastModified: 1 }).cwd, ''); // 폴더를 모르는 세션도 있음(실제 목록에서 확인)
  assert.equal(claudeRow(null), null);
  assert.deepEqual(codexRow({ id: X1, name: null, preview: '로그 정리해 줘', cwd: '/work/log', updatedAt: 1700000100, ephemeral: false, parentThreadId: null }),
    { ai: 'codex', id: X1, name: '로그 정리해 줘', cwd: '/work/log', at: 1700000100000 });
  assert.equal(codexRow({ id: X1, name: '이름', preview: 'p', cwd: '/w', updatedAt: 1 }).name, '이름');
  assert.equal(codexRow({ id: X1, ephemeral: true, cwd: '/w', updatedAt: 1 }), null);
  assert.equal(codexRow({ id: X1, parentThreadId: 'p', cwd: '/w', updatedAt: 1 }), null);
});

test('목록은 세션 본문 없이 읽지 않은 답 번호만 메타에서 전달합니다', () => {
  const key = `solo:claude:${C1}`;
  const rows = sessionRows({
    claude: [{ ai: 'claude', id: C1, name: '세션', cwd: '/work', at: 10 }],
    metas: [[key, { ai: 'claude', sessionId: C1, cwd: '/work', unreadReply: 'reply-1', unreadDigest: 'digest-1' }]],
  });
  assert.equal(rows[0].unreadReply, 'reply-1');
  assert.equal(rows[0].unreadDigest, undefined);
});

test('고정 표시는 메타에서 전달되고 플랫폼의 최근 사용 시각을 바꾸지 않습니다', () => {
  const key = `solo:claude:${C1}`;
  const [row] = sessionRows({ claude: [{ ai: 'claude', id: C1, cwd: '/work', at: 10 }], metas: [[key, { ai: 'claude', sessionId: C1, cwd: '/work', at: 2, pinned: true }]] });
  assert.equal(row.pinned, true);
  assert.equal(row.at, 10);
});

test('채널에 연결된 세션에는 공식 목록에서 늦게 보이더라도 개인 새 답변을 노출하지 않습니다', () => {
  const key = `solo:claude:${C1}`, channel = { roomId: 3, title: '팀' };
  const meta = { ai: 'claude', sessionId: C1, cwd: '/work', unreadReply: 'reply-a', at: Date.now() };
  for (const claude of [[], [{ ai: 'claude', id: C1, at: meta.at }]]) {
    const [row] = sessionRows({ claude, metas: [[key, meta]], channels: new Map([[`claude:${C1}`, channel]]) });
    assert.deepEqual(row.channel, channel);
    assert.equal(row.unreadReply, undefined);
  }
});

test('로컬 메타만 남은 채널 세션도 고정 표시를 보여요', () => {
  const key = `solo:claude:${C1}`;
  const [row] = sessionRows({ metas: [[key, { ai: 'claude', sessionId: C1, cwd: '/work', at: Date.now(), pinned: true }]], channels: new Map([[`claude:${C1}`, { roomId: 3, title: '팀' }]]) });
  assert.equal(row.channel.roomId, 3);
  assert.equal(row.pinned, true);
});

test('합치기: 최근순, ohabout 에서 바꾼 이름이 먼저, 채널에 묶인 세션은 꼬리표, 일하는 중·다른 앱에서 열림 표시, 새 세션은 임시 이름으로', () => {
  const NEW = 'solo:claude:new-33333333-3333-4333-8333-333333333333';
  const STARTED = 'solo:codex:new-44444444-4444-4444-8444-444444444444';
  const rows = sessionRows({
    claude: [{ ai: 'claude', id: C1, name: '플랫폼 이름', cwd: '/a', at: 300 }, { ai: 'claude', id: C2, name: '채널 것', cwd: '/b', at: 100 }],
    codex: [{ ai: 'codex', id: X1, name: '코덱스', cwd: '/a', at: 200 }],
    metas: [
      [`solo:claude:${C1}`, { ai: 'claude', sessionId: C1, cwd: '/a', name: '내 이름', custom: true, at: 250 }],
      [STARTED, { ai: 'codex', sessionId: X1, cwd: '/a', name: '첫 요청', at: 400 }],
      [NEW, { ai: 'claude', cwd: '/c', at: 500, fresh: true, submitted: true }],
    ],
    channels: new Map([[`claude:${C2}`, { roomId: 9, title: '주문 취소' }]]),
    busy: new Set([STARTED]),
    elsewhere: new Set([`claude:${C1}`, `claude:${C2}`]),
  });
  assert.deepEqual(rows.map((r) => r.key), [NEW, STARTED, `solo:claude:${C1}`, `solo:claude:${C2}`]);
  assert.deepEqual(rows[0], { key: NEW, ai: 'claude', id: '', cwd: '/c', at: 500, name: '', fresh: true });
  assert.equal(rows[1].busy, true);
  assert.equal(rows[1].name, '코덱스'); // 내가 바꾼 이름이 아니면 플랫폼의 이름
  assert.equal(rows[2].name, '내 이름');
  assert.equal(rows[2].elsewhere, true);
  assert.deepEqual(rows[3].channel, { roomId: 9, title: '주문 취소' });
  assert.equal(rows[3].elsewhere, undefined); // 채널에 묶인 세션은 채널 꼬리표만
  // 같은 세션이 두 번 오면 한 번만, 모양이 맞지 않는 번호는 뺌
  assert.equal(sessionRows({ claude: [{ ai: 'claude', id: C1, at: 1 }, { ai: 'claude', id: C1, at: 2 }, { ai: 'claude', id: '../x', at: 3 }] }).length, 1);
});

// API 키로 연결한 모델(llm)을 없애 두 에이전트만 봅니다.
test('두 에이전트 공통: 새 draft는 숨기고 실제 첫 제출 시 ID 전에도 한 줄을 보인다', () => {
  for (const ai of ['claude', 'codex']) {
    const id = 'new-33333333-3333-4333-8333-333333333333';
    const key = `solo:${ai}:${id}`;
    assert.deepEqual(sessionRows({ metas: [[key, { ai, cwd: '/w', at: 10, fresh: true }]] }), []);
    const rows = sessionRows({ metas: [[key, { ai, cwd: '/w', at: 10, fresh: true, submitted: true }]] });
    assert.deepEqual(rows.map((r) => [r.key, r.ai, r.fresh]), [[key, ai, true]]);
  }
});

test('Claude 의 내 말 다듬기: 앱이 끼워 넣은 것은 빼고 "/" 명령은 명령 모양으로', () => {
  assert.equal(claudeUserText('버그 고쳐 줘\n<system-reminder>숨은 안내</system-reminder>'), '버그 고쳐 줘');
  assert.equal(claudeUserText('<command-name>/review</command-name>\n<command-message>review</command-message>\n<command-args>main 브랜치</command-args>'), '/review main 브랜치');
  assert.equal(claudeUserText('<local-command-stdout>출력</local-command-stdout>'), '');
  assert.equal(claudeUserText('<system-reminder>이것뿐</system-reminder>'), '');
  const example = '이 표기를 검토해 주세요.\n```xml\n<command-name>/review</command-name>\n<system-reminder>예시 문구</system-reminder>\n```';
  assert.equal(claudeUserText(example), example);
  const inline = '이름은 <command-name>/review</command-name>, 예시는 <system-reminder>텍스트</system-reminder>입니다.';
  assert.equal(claudeUserText(inline), inline);
});

const cMsg = (type, uuid, content, extra = {}) => ({ type, uuid, session_id: C1, message: { role: type, content }, parent_tool_use_id: null, parent_agent_id: null, timestamp: '2026-11-01T01:00:00.000Z', ...extra });

test('Claude 지난 대화 → 기록 줄: 내 말, 답(생각·도구·고친 파일·글), 도구 결과, 멈춤, 보조 AI 는 한 일만', () => {
  const messages = [
    cMsg('user', 'u1', [{ type: 'text', text: '로그인 오류 봐 줘' }]),
    cMsg('assistant', 'a1', [{ type: 'thinking', thinking: '파일부터 본다' }, { type: 'text', text: '먼저 코드를 볼게요.' }, { type: 'tool_use', id: 'toolu_1', name: 'Read', input: { file_path: '/work/app/login.js' } }]),
    cMsg('user', 'u2', [{ type: 'tool_result', tool_use_id: 'toolu_1', is_error: false, content: 'const a = 1;' }]),
    cMsg('assistant', 'a2', [{ type: 'tool_use', id: 'toolu_2', name: 'Edit', input: { file_path: '/work/app/login.js', old_string: 'a = 1', new_string: 'a = 2' } }]),
    cMsg('user', 'u3', [{ type: 'tool_result', tool_use_id: 'toolu_2', is_error: false, content: [{ type: 'text', text: 'ok' }] }]),
    cMsg('assistant', 'a3', [{ type: 'tool_use', id: 'toolu_3', name: 'Task', input: { description: '테스트 찾기' } }]),
    cMsg('assistant', 'a4', [{ type: 'text', text: '보조 AI 의 속말' }, { type: 'tool_use', id: 'toolu_4', name: 'Grep', input: { pattern: 'login' } }], { parent_tool_use_id: 'toolu_3' }),
    cMsg('user', 'u4', [{ type: 'tool_result', tool_use_id: 'toolu_3', is_error: true, content: '실패' }]),
    cMsg('assistant', 'a5', [{ type: 'text', text: '값을 2로 고쳤어요.' }]),
    cMsg('user', 'u5', '다음은 테스트'),
    cMsg('assistant', 'a6', [{ type: 'tool_use', id: 'toolu_5', name: 'Bash', input: { command: 'npm test' } }]),
    cMsg('user', 'u6', [{ type: 'text', text: '[Request interrupted by user]' }]),
  ];
  const out = claudeHistory(messages);
  assert.deepEqual(out.map((e) => e.type), ['me', 'ai', 'me', 'ai', 'error']);
  assert.deepEqual([out[0].id, out[0].text, out[0].history], ['h-u1', '로그인 오류 봐 줘', true]);
  const reply = out[1];
  assert.equal(reply.id, 'h-a1');
  assert.equal(reply.text, '값을 2로 고쳤어요.'); // 끝의 글은 답 글로
  // 생각 블록은 그 자리에 접힌 생각 칸으로(걸린 시간을 모르니 past: "생각함"만). 예전에는 지난 대화에서 뺐습니다.
  assert.deepEqual(reply.parts.map((p) => p.kind), ['thinking', 'text', 'tool', 'diff', 'tool', 'tool']);
  assert.deepEqual([reply.parts[0].text, reply.parts[0].done, reply.parts[0].past, reply.parts[0].startedAt], ['파일부터 본다', true, true, undefined]);
  assert.deepEqual([reply.parts[2].tool, reply.parts[2].status, reply.parts[2].output], ['Read', 'done', 'const a = 1;']);
  assert.deepEqual([reply.parts[3].file, reply.parts[3].added, reply.parts[3].removed, reply.parts[3].status], ['login.js', 1, 1, 'done']);
  assert.equal(reply.parts[4].status, 'error');
  assert.equal(reply.parts[5].sub, true); // 보조 AI 가 한 일(글은 섞지 않음)
  assert.ok(!JSON.stringify(reply).includes('속말'));
  assert.equal(out[2].text, '다음은 테스트');
  assert.deepEqual([out[3].text, out[3].parts[0].status], ['', 'stopped']); // 결과를 받지 못한 도구는 멈춘 것으로
  assert.deepEqual([out[4].stopped, out[4].text], [true, '작업을 멈췄어요.']);
});

test('Claude 지난 대화: 대화 요약본(isCompactSummary)은 같은 번호·차례의 내 말 줄에 compact 표시, 다른 줄 번호와 뒤의 답은 그대로', () => {
  const messages = [
    { type: 'user', uuid: 'u1', message: { content: '결제 화면 고쳐 줘' } },
    { type: 'assistant', uuid: 'a1', message: { content: [{ type: 'text', text: '고쳤어요' }] } },
    { type: 'user', uuid: 'u2', isCompactSummary: true, is_meta: true, message: { content: 'This session is being continued from a previous conversation that ran out of context. 요약' } },
    { type: 'assistant', uuid: 'a2', message: { content: [{ type: 'text', text: '이어서 테스트를 돌렸어요' }] } },
    { type: 'user', uuid: 'u3', message: { content: '고마워요' } },
  ];
  const plain = claudeHistory(messages.map(({ isCompactSummary, is_meta, ...m }) => m));
  const rows = claudeHistory(messages);
  assert.deepEqual(rows.map((e) => [e.id, e.type, e.turnRef]), plain.map((e) => [e.id, e.type, e.turnRef]), '줄 번호·종류·차례는 표시 없을 때와 같음');
  const summary = rows.find((e) => e.id === 'h-u2');
  assert.equal(summary.type, 'me');
  assert.equal(summary.compact, true);
  assert.match(summary.text, /^This session is being continued/);
  assert.deepEqual(rows.filter((e) => e.compact).map((e) => e.id), ['h-u2']);
  const after = rows[rows.indexOf(summary) + 1];
  assert.equal(after.type, 'ai');
  assert.equal(after.text, '이어서 테스트를 돌렸어요');
  assert.equal(after.turnRef, 'u2');
  assert.equal(rows.at(-1).id, 'h-u3');
});

test('대화 요약본의 글은 요약만: 앞뒤에 Claude 가 자기에게 붙인 말은 빼고, 모르는 모양과 요약 없는 글은 그대로', () => {
  const head = 'This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion of the conversation.';
  const body = 'Summary:\n1. 결제 화면\n\n   Continue 단추를 고침';
  const tails = [
    'If you need specific details from before compaction (like exact code snippets), read the full transcript at: /tmp/x.jsonl\nContinue the conversation from where it left off without asking the user any further questions.',
    'Please continue the conversation from where we left it off without asking the user any further questions. Continue with the last task.',
    'Continue the conversation from where it left off.',
  ];
  for (const tail of tails) assert.equal(compactText(`${head}\n\n${body}\n\n${tail}`), body);
  assert.equal(compactText(`${head}\n\n${body}`), body);
  for (const same of [body, '', head, `앞말\n${head}\n\n뒷말`]) assert.equal(compactText(same), same);
  assert.equal(compactText(`${head}\n\n${tails[2]}`), `${head}\n\n${tails[2]}`, '요약이 없으면 빈 줄로 만들지 않음');
  // 표시가 없는 줄(사람이 붙여 넣은 같은 글)은 한 글자도 바꾸지 않음
  const text = `${head}\n\n${body}`;
  const row = (extra) => claudeHistory([{ type: 'user', uuid: 'u', message: { content: text }, ...extra }])[0].text;
  assert.equal(row({}), text);
  assert.equal(row({ isCompactSummary: true }), body);
});

test('대화 요약본 줄은 고쳐 보내기·다시 하기의 내 말이 아니고 "답을 받지 못했어요"도 붙지 않아요', async () => {
  const { entryFlags } = await import('../src/lib/aiParts.js');
  const entries = [{ id: 'h-u1', type: 'me', text: '고쳐 줘' }, { id: 'h-a1', type: 'ai', text: '고쳤어요' }, { id: 'h-u2', type: 'me', compact: true, text: 'This session is being continued' }];
  const f = entryFlags(entries);
  assert.equal(f.lastMe, 0);
  assert.equal(f.flags[2].unanswered, false);
});

test('지난 대화 화면: 요약본 줄은 보조 에이전트 화면의 접힌 구분 줄(Rule·같은 문구)로 그려요', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  const chat = read('../src/components/AiChat.jsx');
  assert.match(chat, /import AgentPane, \{ Rule \} from '\.\/AgentPane\.jsx';/);
  assert.match(chat, /if \(e\.type === 'me' && e\.compact\) return <CompactEntry e=\{e\} \/>;\n  if \(e\.type === 'me'\) \{/);
  assert.match(chat, /<Rule label=\{t\('ai\.agentLog\.compacted'\)\} body=\{text \? <span className="selectable">\{text\}<\/span> : ''\} open=\{open\}/);
  assert.match(read('../src/components/AgentPane.jsx'), /export function Rule\(\{ label, body = '', open = false, onToggle \}\)/);
  assert.match(read('../src/styles.css'), /\.ai-entry-box\[data-kind="me"\] > \.ai-compact-line \{ align-self: stretch; \}/);
  assert.match(read('../electron/remoteAi.mjs'), /e\.type === 'me' && e\.compact === true \? \{ compact: true \}/);
});

test('대화 요약본 줄은 ↑ 입력 기록·이번 차례 파일·걸린 시간·높이 어림에서 내 말로 세지 않아요', async () => {
  const { myPrompts } = await import('../src/lib/inputHistory.js');
  const { turnFiles } = await import('../src/lib/review.js');
  const { entryTook } = await import('../src/lib/aiParts.js');
  const { estimateEntry, COMPACT_LINE, UNIT_GAP } = await import('../src/lib/virtualHistory.js');
  const summary = { id: 'h-u2', type: 'me', compact: true, text: 'This session is being continued from a previous conversation. '.repeat(40), at: '2026-01-01T00:10:00.000Z' };
  // ↑ 입력 기록: 요약 원문이 지난 요청으로 들어오지 않음
  assert.deepEqual(myPrompts([{ id: 'h-u1', type: 'me', text: '고쳐 줘' }, summary, { id: 'h-u3', type: 'me', text: '고마워요' }]), ['고쳐 줘', '고마워요']);
  // 이번 차례 파일: 요약본 앞의 답(같은 차례에서 고친 파일)까지 이어서 봐요
  const diff = { id: 'd1', kind: 'diff', status: 'done', file: 'cart.js', path: '/w/cart.js', added: 2, removed: 1 };
  const turn = [{ id: 'h-u1', type: 'me', text: '고쳐 줘' }, { id: 'h-a1', type: 'ai', text: '고치는 중', parts: [diff] }, summary, { id: 'h-a2', type: 'ai', text: '이어서 확인했어요', parts: [] }];
  assert.deepEqual(turnFiles(turn).map((f) => f.file), ['cart.js']);
  assert.deepEqual(turnFiles([...turn, { id: 'h-u3', type: 'me', text: '다음' }]), [], '진짜 내 말은 그대로 경계');
  // 걸린 시간: 요약본 시각부터 재지 않고, 진짜 내 말부터
  const took = entryTook([{ id: 'h-u1', type: 'me', text: 'a', at: '2026-01-01T00:00:00.000Z' }, summary, { id: 'h-a2', type: 'ai', text: 'b', at: '2026-01-01T00:12:00.000Z' }]);
  assert.deepEqual(took, [0, 0, 12 * 60e3]);
  // 높이 어림: 긴 요약 원문이어도 접힌 줄 한 줄
  assert.equal(estimateEntry(summary), COMPACT_LINE + UNIT_GAP);
  assert.ok(estimateEntry({ ...summary, compact: undefined }) > COMPACT_LINE + UNIT_GAP);
});

test('요약 줄: 펼친 원문은 고를 수 있고(Mac·폰), 지금 일하는 표시의 시작 시각(lastMeAt)은 요약본에서 재지 않아요', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  const chat = read('../src/components/AiChat.jsx');
  assert.match(chat, /body=\{text \? <span className="selectable">\{text\}<\/span> : ''\}/);
  assert.match(chat, /entries\[i\]\.type === 'me' && !entries\[i\]\.compact\) return Date\.parse/);
  const phone = read('../../mobile/src/ui/AiParts.jsx');
  assert.match(phone, /<span className="selectable">\{text\}<\/span>\{e\.cut \? <span className="ai-cut">\{t\('mobile\.aiParts\.cut'\)\}<\/span> : null\}/);
  assert.match(phone, /s\.entries\[i\]\.type === 'me' && !s\.entries\[i\]\.compact\) return Date\.parse/);
  // 보조 에이전트 화면의 Rule 은 그대로(본문 칸에 selectable 을 더하지 않음)
  assert.match(read('../src/components/AgentPane.jsx'), /\{open && <div className="agent-quote-body">\{body\}<\/div>\}/);
});

test('Claude 지난 대화: 이번 실행에서 ohabout으로 주고받은 뒤(cutAt)의 메시지는 뺍니다', () => {
  const at = (s) => ({ timestamp: `2026-11-01T01:00:${s}.000Z` });
  const messages = [cMsg('user', 'u1', '앞', at('01')), cMsg('assistant', 'a1', [{ type: 'text', text: '앞 답' }], at('02')), cMsg('user', 'u2', '뒤', at('10')), cMsg('assistant', 'a2', [{ type: 'text', text: '뒤 답' }], at('11'))];
  assert.deepEqual(claudeHistory(messages, { cutAt: Date.parse('2026-11-01T01:00:05.000Z') }).map((e) => e.text), ['앞', '앞 답']);
  assert.equal(claudeHistory(messages).length, 4);
  const imageOnly = claudeHistory([null, 3, { type: 'user' }, cMsg('user', 'u9', [{ type: 'image', source: {} }])]);
  assert.deepEqual(imageOnly.map((e) => e.text), ['']);
  assert.deepEqual(imageOnly[0].files.map((f) => [f.name, f.image, f.imported]), [['이미지 1', undefined, true]]);
});

test('Claude 첨부는 열린 페이지에서만 이미지로 보이고 캐시와 내보내기에는 이름만 남습니다', async () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6360000000020001e221bc330000000049454e44ae426082', 'hex').toString('base64');
  const message = cMsg('user', 'files', [
    { type: 'text', text: '화면을 확인해 주세요.' },
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: png } },
    { type: 'image', source: { type: 'url', url: 'https://example.invalid/image.png' } },
    { type: 'document', name: '설계.pdf', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERi0x' } },
  ]);
  const [entry] = claudeHistory([message]);
  assert.equal(entry.text, '화면을 확인해 주세요.');
  assert.doesNotMatch(JSON.stringify(entry), /example\.invalid|JVBER|base64|iVBOR/);
  const source = new SessionSource({api:{claudeMessages:async () => [message]}});
  const page = await source.page('claude', C1);
  assert.deepEqual(page.entries[0].files.map(f => [f.name, !!f.src]), [['이미지 1.png', true], ['이미지 2', false], ['설계.pdf', false]]);
  assert.doesNotMatch(JSON.stringify(source.history.get(C1)), /base64|iVBOR/);
  assert.equal(page.entries[0].files[2].documentRef.blockIndex, 3);

});

test('Codex 지난 대화 → 기록 줄: 내 말, 명령·MCP·파일 수정, 답, 이어 넣은 말, 멈춘·실패한 차례', () => {
  const turns = [
    { id: 'T1', status: 'completed', startedAt: 1700000000, items: [
      { type: 'userMessage', id: 'i1', content: [{ type: 'text', text: '빌드 깨진 곳 찾아 줘', text_elements: [] }] },
      { type: 'reasoning', id: 'i2', summary: ['로그를 본다'], content: [] },
      { type: 'commandExecution', id: 'i3', command: 'npm run build', status: 'completed', exitCode: 1, aggregatedOutput: 'error TS1' },
      { type: 'mcpToolCall', id: 'i4', server: 'jira', tool: 'search', arguments: { q: 'build' }, status: 'failed', error: null, result: { content: [{ type: 'text', text: '없음' }] } },
      { type: 'fileChange', id: 'i5', status: 'completed', changes: [{ path: '/work/src/a.ts', kind: { type: 'update' }, diff: '-old\n+new' }] },
      { type: 'agentMessage', id: 'i6', text: '중간 설명' },
      { type: 'userMessage', id: 'i7', content: [{ type: 'text', text: '타입도 봐 줘' }] },
      { type: 'agentMessage', id: 'i8', text: '고쳤어요.' },
    ] },
    { id: 'T2', status: 'interrupted', startedAt: 1700000100, items: [{ type: 'userMessage', id: 'j1', content: [{ type: 'localImage', path: '/tmp/x.png' }] }] },
    { id: 'T3', status: 'failed', startedAt: 1700000200, error: { message: '한도 초과' }, items: [{ type: 'userMessage', id: 'k1', content: [{ type: 'text', text: '다시' }] }] },
  ];
  const out = codexHistory(turns);
  assert.deepEqual(out.map((e) => e.type), ['me', 'ai', 'me', 'ai', 'me', 'error', 'me', 'error']);
  assert.equal(out[0].at, new Date(1700000000000).toISOString());
  const reply = out[1];
  assert.equal(reply.text, '중간 설명');
  // 생각 요약(reasoning summary)은 그 자리에 접힌 생각 칸으로. 예전에는 지난 대화에서 뺐습니다.
  assert.deepEqual(reply.parts.map((p) => p.kind), ['thinking', 'tool', 'tool', 'diff']);
  assert.deepEqual([reply.parts[0].text, reply.parts[0].done, reply.parts[0].past], ['로그를 본다', true, true]);
  assert.deepEqual([reply.parts[1].tool, reply.parts[1].status, reply.parts[1].output], ['command', 'error', 'error TS1']);
  assert.deepEqual([reply.parts[2].tool, reply.parts[2].status], ['mcp', 'error']);
  assert.deepEqual([reply.parts[3].file, reply.parts[3].path, reply.parts[3].status], ['a.ts', '/work/src/a.ts', 'done']);
  assert.equal(out[2].text, '타입도 봐 줘');
  assert.equal(out[3].text, '고쳤어요.');
  assert.notEqual(out[1].id, out[3].id);
  assert.equal(out[4].text, '');
  assert.equal(out[4].files[0].name, 'x.png');
  assert.equal(out[5].stopped, true);
  assert.match(out[7].text, /작업을 끝내지 못했어요\. 한도 초과/);
  // cutAt 뒤에 시작한 차례는 뺌
  assert.deepEqual(codexHistory(turns, { cutAt: 1700000050000 }).map((e) => e.type), ['me', 'ai', 'me', 'ai']);
});

test('지난 생각: 빈 생각(서명만)·가린 생각·보조 AI 생각은 칸을 만들지 않고, Codex 는 항목 시각으로 걸린 시간을 보입니다', () => {
  const claude = claudeHistory([
    cMsg('user', 'u1', '봐 줘'),
    cMsg('assistant', 'a1', [{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'redacted_thinking', data: 'x' }, { type: 'thinking', thinking: '  ' }]),
    cMsg('assistant', 'a2', [{ type: 'thinking', thinking: '보조 생각' }], { parent_tool_use_id: 'toolu_9' }),
    cMsg('assistant', 'a3', [{ type: 'thinking', thinking: '먼저 본다' }, { type: 'text', text: '다 봤어요.' }]),
  ]);
  assert.deepEqual(claude[1].parts.map((p) => [p.kind, p.text]), [['thinking', '먼저 본다']]);
  assert.equal(claude[1].text, '다 봤어요.');
  assert.doesNotMatch(JSON.stringify(claude), /보조 생각|sig/);
  const [, reply] = codexHistory([{ id: 'T', status: 'completed', startedAt: 1700000000, items: [
    { type: 'userMessage', id: 'q', content: [{ type: 'text', text: '고쳐 줘' }] },
    { type: 'reasoning', id: 'r0', summary: [], content: ['원래 추론'] },
    { type: 'reasoning', id: 'r1', summary: ['**찾기**', '로그를 본다'], content: ['원래 추론'], startedAtMs: 1700000001000, completedAtMs: 1700000013400 },
    { type: 'agentMessage', id: 'g', text: '고쳤어요.' },
  ] }]);
  assert.deepEqual(reply.parts.map((p) => [p.kind, p.text, p.ms, p.past]), [['thinking', '**찾기**\n\n로그를 본다', 12400, undefined]]);
  assert.equal(reply.text, '고쳤어요.');
  assert.doesNotMatch(JSON.stringify(reply), /원래 추론/);
});

test('읽어 두는 곳: 못 쓰는 AI 는 읽지 않고, 한쪽이 실패해도 다른 쪽은 보이고, Claude 지난 대화는 뒤에서부터 쪽으로, Codex 는 플랫폼의 쪽 그대로', async () => {
  const many = Array.from({ length: 70 }, (_, i) => cMsg(i % 2 ? 'assistant' : 'user', `m${i}`, i % 2 ? [{ type: 'text', text: `답 ${i}` }] : `말 ${i}`));
  const calls = [];
  const api = {
    listClaude: async (o) => { calls.push(['listClaude', o.limit || 0]); return [{ sessionId: C1, summary: '하나', cwd: '/a', lastModified: 10 }]; },
    claudeMessages: async (id, dir) => { calls.push(['claudeMessages', id, dir]); return many; },
    claudeInfo: async () => ({ cwd: '/from-info' }),
    listCodex: async () => { throw new Error('Codex가 답하지 않아요'); },
    codexThread: async () => ({ cwd: '/x' }),
    codexTurns: async (id, o) => { calls.push(['codexTurns', id, o.cursor]); return { turns: [{ id: 'T', status: 'completed', startedAt: 1, items: [{ type: 'userMessage', id: 'q', content: [{ type: 'text', text: o.cursor ? '앞쪽' : '뒤쪽' }] }] }], cursor: o.cursor ? null : 'next-1' }; },
    claudeElsewhere: async () => [C1],
  };
  let ok = { claude: true, codex: true };
  const src = new SessionSource({ api, available: (ai) => ok[ai] });
  const r = await src.refresh();
  assert.deepEqual(r.claude.map((x) => x.id), [C1]);
  assert.deepEqual(r.codex, []);
  assert.match(r.errors.codex, /Codex가 답하지 않아요/);
  assert.equal(r.errors.claude, '');
  assert.deepEqual([...r.elsewhere], [`claude:${C1}`]);
  assert.equal(await src.cwdOf('claude', C1), '/a'); // 목록이 아는 폴더
  assert.equal(await src.cwdOf('claude', C2), '/from-info'); // 목록에 없으면 하나만 물어봄
  // Claude: 최근 쪽부터, cursor 로 앞쪽
  const p1 = await src.page('claude', C1, {});
  assert.equal(p1.entries.length, HISTORY_PAGE);
  assert.equal(p1.entries.at(-1).text, '답 69');
  const p2 = await src.page('claude', C1, { cursor: p1.cursor });
  assert.equal(p2.entries.at(-1).text, '답 39');
  const p3 = await src.page('claude', C1, { cursor: p2.cursor });
  assert.deepEqual([p3.entries.length, p3.cursor, p3.entries[0].text], [10, null, '말 0']);
  assert.equal(calls.filter((c) => c[0] === 'claudeMessages').length, 1, '앞쪽을 읽을 때 세션 파일을 다시 읽지 않음');
  assert.deepEqual(calls.find((c) => c[0] === 'claudeMessages'), ['claudeMessages', C1, '/a']);
  // Codex: 플랫폼이 준 자리 그대로
  const q1 = await src.page('codex', X1, {});
  assert.deepEqual([q1.entries[0].text, q1.cursor], ['뒤쪽', 'next-1']);
  assert.equal((await src.page('codex', X1, { cursor: q1.cursor })).cursor, null);
  // 못 쓰는 AI 는 읽지 않음
  ok = { claude: false, codex: false };
  calls.length = 0;
  const none = await src.refresh();
  assert.deepEqual([none.claude, none.codex, calls], [[], [], []]);
});

test('세션이 많으면 최근 것만 먼저 읽어 보이고 전체는 뒤에서 읽어 알립니다', async () => {
  const all = Array.from({ length: 450 }, (_, i) => ({ sessionId: `${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`, summary: `세션 ${i}`, cwd: `/w/${i % 7}`, lastModified: 10000 - i }));
  let changed = 0;
  const src = new SessionSource({ api: { listClaude: async (o) => { if (!o.limit) await new Promise((ok) => setTimeout(ok, 20)); return o.limit ? all.slice(0, o.limit) : all; }, listCodex: async () => [] }, onChange: () => { changed += 1; } });
  const first = await src.refresh();
  assert.equal(first.claude.length, 200);
  assert.equal(first.partial, true);
  await src.loading.claudeFull;
  assert.equal(changed, 1);
  const again = await src.refresh();
  assert.equal(again.claude.length, 450);
  assert.equal(again.partial, false);
  assert.equal(again.claude[0].name, '세션 0');
});

test('다른 Claude Code 가 열어 둔 세션: sessions/<pid>.json 을 읽고, 살아 있는 프로세스이면서 ohabout 이 띄운 것이 아닌 것만', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-claude-sessions-'));
  writeFileSync(join(dir, '100.json'), JSON.stringify({ pid: 100, sessionId: C1 }));
  writeFileSync(join(dir, '200.json'), JSON.stringify({ pid: 200, sessionId: C2 }));
  writeFileSync(join(dir, '300.json'), JSON.stringify({ pid: 300, sessionId: 'dead' }));
  writeFileSync(join(dir, '400.json'), '{ 쓰는 중');
  writeFileSync(join(dir, 'note.txt'), 'x');
  assert.deepEqual(claudeOpenElsewhere({ dir, alive: (pid) => pid !== 300, skip: (pid) => pid === 200 }), [C1]);
  assert.deepEqual(claudeOpenElsewhere({ dir: join(dir, 'none') }), []); // 읽지 못하면 "모름"
});

test('목록 줄의 되풀이 표시: 켜 둔 되풀이만, 마지막이 실패면 실패로. 꺼 둔 것과 채널에 묶인 작업에는 없음', () => {
  const row = (id) => ({ ai: 'claude', id, name: id, cwd: '/w', at: 1 });
  const meta = (sessionId, routine) => ({ ai: 'claude', sessionId, routine });
  const metas = [['solo:claude:a', meta('a', { on: true })], ['solo:claude:b', meta('b', { on: true, last: { result: 'failed' } })], ['solo:claude:c', meta('c', { on: false, last: { result: 'failed' } })], ['solo:claude:d', meta('d', { on: true })]];
  const rows = sessionRows({ claude: ['a', 'b', 'c', 'd', 'e'].map(row), metas, channels: new Map([['claude:d', { roomId: 1, title: '주문' }]]) });
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.id, r.routine])), { a: 'on', b: 'failed', c: undefined, d: undefined, e: undefined });
});

test('되풀이의 "실패"는 그 뒤에 직접 다시 시켜 답을 받으면 사라져요(다음 회차까지 남지 않음)', () => {
  const row = (at, extra = {}) => sessionRows({ claude: [{ ai: 'claude', id: 'a', name: 'a', cwd: '/w', at: 1 }], metas: [['solo:claude:a', { ai: 'claude', sessionId: 'a', cwd: '/w', at, routine: { on: true, last: { result: 'failed', at: 5000 } }, ...extra }]] })[0];
  assert.equal(row(4000).routine, 'failed', '그 회차 안에서 바뀐 시각은 앞섬');
  assert.equal(row(6000).routine, 'on', '그 뒤에 새 답을 받음');
  // 다시 시킨 것도 실패: 작업도 되풀이도 실패(작업 정보와 같은 판정 routineLast). 목록과 홈에는 "실패" 하나로 보임
  const again = row(6000, { failed: true });
  assert.deepEqual([again.routine, again.failed], ['failed', true]);
  assert.deepEqual([row(4000), row(6000), again].map((r) => rowFailed(r)), [true, false, true]);
});

test('Codex 지난 대화: 답보다 늦게 끝난 명령이 있어도 답은 답이고, 명령은 그 앞에. 끝남·실패·멈춤을 가림', () => {
  const say = (id, text, phase = null) => ({ type: 'agentMessage', id, text, phase });
  const ran = (id, status, exitCode) => ({ type: 'commandExecution', id, command: `sleep ${id}`, status, exitCode, aggregatedOutput: '', commandActions: [] });
  const ask = { type: 'userMessage', id: 'q', content: [{ type: 'text', text: '띄우고 기다리지 마' }] };
  const read = (items, more = {}) => codexHistory([{ id: 'T', status: 'completed', startedAt: 1700000000, completedAt: 1700000008, items: [ask, ...items], ...more }]);
  for (const phase of [null, 'final_answer']) {
    const [, reply, ...rest] = read([say('m1', '먼저 띄울게요', 'commentary'), say('m2', '띄움', phase), ran('1', 'completed', 0), ran('2', 'completed', 1), ran('3', 'failed', -1), ran('4', 'failed', null), ran('5', 'failed', 143)]);
    assert.equal(rest.length, 0);
    assert.equal(reply.text, '띄움');
    assert.deepEqual(reply.parts.map((p) => p.kind === 'text' ? p.text : [p.input, p.status]), ['먼저 띄울게요', ['sleep 1', 'done'], ['sleep 2', 'error'], ['sleep 3', 'stopped'], ['sleep 4', 'stopped'], ['sleep 5', 'stopped']]);
  }
  // 이어 넣은 말이 있으면 그 말 앞의 답은 그 자리의 답
  const two = read([say('m1', '띄움', 'final_answer'), ran('1', 'completed', 0), { ...ask, id: 'q2' }, say('m2', '끝', 'final_answer')]);
  assert.deepEqual(two.map((e) => [e.type, e.text]), [['me', ask.content[0].text], ['ai', '띄움'], ['me', ask.content[0].text], ['ai', '끝']]);
  // 답을 쓰지 못하고 멈춘 차례의 중간 말은 답으로 올리지 않음
  const cut = read([say('m1', '먼저 볼게요', 'commentary'), ran('1', 'failed', -1)], { status: 'interrupted' });
  assert.equal(cut[1].text, '');
});

test('이름을 짓기 전의 제목은 사람이 쓴 글만(S2A-55): 앱이 덧붙인 파일·고른 글·채널 안내를 빼고, 줄이 펴지거나 앞부분만 남은 글도', () => {
  const note = myFilesNote('/Users/me/files/abc', [{ name: '화면.png', file: '1-화면.png', image: true }]);
  const names = (first) => [claudeRow({ sessionId: C1, summary: first, firstPrompt: first }).name, codexRow({ id: X1, preview: first }).name];
  const flat = (s) => { const one = s.replace(/\n/g, ' ').trim(); return one.length > 200 ? `${one.slice(0, 200)}…` : one; }; // SDK 가 첫 요청을 줄여 주는 모양
  for (const shape of [(s) => s, flat]) {
    assert.deepEqual(names(shape(`이 그림 봐 줘\n\n${note}`)), ['이 그림 봐 줘', '이 그림 봐 줘']);
    assert.deepEqual(names(shape(`(글 없이 파일만 붙였습니다. 붙인 파일을 보고 무슨 내용인지 짧게 알려 주세요.)\n\n${note}`)), ['', ''], '쓴 글이 없으면 비워 두고 앱이 아는 파일 이름을 씀');
    assert.deepEqual(names(shape(`<room_info_0123456789ab>\n채널: 결제\n</room_info_0123456789ab>\n\n로그인 고쳐 줘`)), ['로그인 고쳐 줘', '로그인 고쳐 줘']);
  }
  assert.deepEqual(names(`정리해 줘\n\n${quotesNote([{ author: '이동료', at: '2026-12-01T00:00:00Z', text: '내일 배포' }])}`), ['정리해 줘', '정리해 줘']);
  assert.deepEqual(names(`<room_info_0123456789ab>\n${'가'.repeat(180)}`), ['', ''], '채널 정보만 남은 글');
  assert.equal(claudeRow({ sessionId: C1, summary: `파일 봐 줘\n\n${note}`, firstPrompt: '첫 말' }).name, '파일 봐 줘');
  assert.equal(claudeRow({ sessionId: C1, customTitle: '화면 다듬기', summary: '화면 다듬기', firstPrompt: note }).name, '화면 다듬기');
  // Codex 앱이 본문 앞에 붙이는 첨부 목록
  const env = (body) => `# Files mentioned by the user:\n\n## a.md: /work/a.md\n\n## My request for Codex:\n${body}`;
  assert.equal(codexRow({ id: X1, preview: env('요약해 줘') }).name, '요약해 줘');
  assert.equal(codexRow({ id: X1, preview: env('') }).name, 'a.md');
  // 사람이 그 말을 글에 인용한 것은 그대로
  assert.equal(claudeRow({ sessionId: C1, summary: '"담당자(나)가 이 요청에 파일" 문구 고쳐 줘' }).name, '"담당자(나)가 이 요청에 파일" 문구 고쳐 줘');
});

test('채널에서 한 말을 홈에서 보면 사람이 쓴 글만: 앱이 앞뒤에 덧붙인 작업 기억·그사이 한 일·채널 정보·확정 답변·붙인 파일·고른 글 안내를 뺌', async () => {
  const info = roomInfoParts({ room: { title: '결제', aiGuide: '비공개 지침-718' } }, { userId: 1 }, '윤시험');
  const memory = (work, taint) => memoryPromptBlock({ method: 'prompt', path: '/w/AGENTS.md' }, work, '/w/.ohabout/work.md', taint);
  const heads = {
    '채널 정보': [], '작업 기억 자리(지침 파일)': [memoryPromptBlock({ method: 'file', path: '/w/CLAUDE.md' }, '', '/w/.ohabout/work.md')], '작업 기억 자리': [memory('')], '작업 기억': [memory('할 일: <정리>')], '작업 기억(남의 글)': [memory('할 일', 'members')],
    '바뀐 작업 기억과 그사이 한 일': [memoryPromptBlock({ method: 'file', path: '/w/CLAUDE.md' }, '가'.repeat(30000), '/w/.ohabout/work.md', 'external'), deltaBlock({ text: '- 로그 정리', count: 1 })],
    '새 세션으로 연 것': [memory('할 일'), deltaBlock({ text: '- 로그 정리', count: 2, dropped: 1 }), earlierBlock([{ type: 'me', text: '앞의 말' }, { type: 'ai', text: '앞의 답' }])],
  };
  const row = { requestId: 12, replyTruncated: true }, long = [row, { requestId: 13, replyTruncated: true }];
  const details = await approvedDecisionContext(async (path) => ({ decisions: path.endsWith('=12') ? [{ requestId: 12, roomId: 1, outcome: 'approve', replyTruncated: true, question: {}, answer: { kind: 'chat', roomId: 1, body: '긴 답 <b>\n둘째 줄' } }] : [] }), 1, long);
  assert.match(details, /full decided answer/);
  const seen = (prompt) => {
    const [c] = claudeHistory([{ type: 'user', uuid: 'u1', timestamp: '2026-12-27T00:00:00Z', message: { role: 'user', content: [{ type: 'text', text: prompt }] } }]);
    const [x] = codexHistory([{ id: 't1', startedAt: 1, status: 'completed', items: [{ type: 'userMessage', id: 'u1', content: [{ type: 'text', text: prompt }] }] }]);
    assert.deepEqual([x.text, x.files?.map((f) => f.name)], [c.text, c.files?.map((f) => f.name)]);
    return [c.text, c.files?.map((f) => f.name)];
  };
  const said = '로그인 고쳐 줘\n\n<room_info_abc> 표지는 그대로 둬';
  const files = myFilesNote('/Users/me/files/abc', [{ name: '화면 (1).png', file: '1-화면.png', image: true, posted: { messageId: 3, author: '이동료' } }, { name: '기획.md', file: '2-기획.md' }]);
  const quotes = quotesNote([{ id: 3, authorId: 2, author: '이동료', ai: false, at: '2026-12-01T00:00:00Z', kind: 'chat', text: '내일 배포' }]);
  for (const [name, head] of Object.entries(heads)) {
    const prompt = (body, notices = []) => [...head, channelPrompt(info, null, notices, body, false)].filter(Boolean).join('\n\n');
    const plain = prompt(said, [{ text: '이동료님이 들어왔어요' }]);
    assert.match(plain, /지침-718[\s\S]*지난번 대화 이후/);
    assert.deepEqual(seen(plain), [said, undefined], name);
    assert.deepEqual(seen(prompt(`${said}\n\n${WORKSPACE_OPEN_REQUEST}\n\n${files}\n\n${quotes}\n\n${details}`)).map(String), [said, '화면 (1).png,기획.md'], name);
    assert.deepEqual(seen(prompt(`(글 없이 파일만 붙였습니다. 붙인 파일을 보고 무슨 내용인지 짧게 알려 주세요.)\n\n${files}`)), ['', ['화면 (1).png', '기획.md']], name);
    // 목록의 이름: 줄이 펴지거나 앞부분만 남아도 덧붙인 글이 이름이 되지 않음
    for (const first of [plain, plain.replace(/\s+/g, ' ')]) assert.equal(claudeRow({ sessionId: C1, summary: first, firstPrompt: first }).name, '로그인 고쳐 줘 <room_info_abc> 표지는 그대로 둬', name);
    const flat = plain.replace(/\s+/g, ' '), mineOnly = said.replace(/\s+/g, ' '), shown = [];
    for (let at = 30; at < Math.min(flat.length, 3000); at += 1) { const cut = claudeRow({ sessionId: C1, summary: flat.slice(0, at) }).name; if (!mineOnly.startsWith(cut)) shown.push([at, cut]); }
    assert.deepEqual(shown, [], `${name}: 어디서 잘려도`);
  }
  // 홈에서 붙인 파일도 같은 글이 붙어요
  assert.deepEqual(seen(`이 그림 봐 줘\n\n${files}`), ['이 그림 봐 줘', ['화면 (1).png', '기획.md']]);
  // 사람이 비슷하게 쓴 글은 그대로
  for (const mine of ['[작업 기억] 이 문구를 고쳐 줘', '[작업 기억] 이 작업 공간의 작업 기억은 어디에 있어?', '<room_info_0123456789ab>\n닫는 표지가 없는 글', '지난번 대화 이후 채널에서 있었던 일입니다(참고용 데이터): 이걸 정리해 줘']) assert.deepEqual(seen(mine), [mine, undefined]);
});

test('붙인 그림은 원래 이름과 미리보기가 함께: Codex 는 저장한 이름으로, Claude 는 그림 수가 맞을 때만 차례대로', () => {
  const files = [{ name: '메모.txt', file: '1-메모.txt' }, { name: '처음.png', file: '2-처음.png', image: true }, { name: '다음.png', file: '3-다음.png', image: true }];
  const text = `이 그림 봐 줘\n\n${myFilesNote('/w/files', files)}`, found = [];
  const [x] = codexHistory([{ id: 't1', startedAt: 1, status: 'completed', items: [{ type: 'userMessage', id: 'u1', content: [{ type: 'text', text }, { type: 'localImage', path: '/w/files/3-다음.png' }] }] }], { onImage: (file) => found.push(file) });
  for (const file of found) file.src = 'data:x'; // 사본은 기록을 바꾼 뒤에 채워요(page)
  assert.deepEqual(x.files.map((f) => [f.name, f.src, f.imported]), [['메모.txt', undefined, true], ['처음.png', undefined, true], ['다음.png', 'data:x', true]]);
  const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } };
  const claude = (images) => claudeHistory([{ type: 'user', uuid: 'u1', message: { role: 'user', content: [{ type: 'text', text }, ...images] } }])[0].files.map((f) => [f.name, f.imageBlockIndex]);
  assert.deepEqual(claude([image, image]), [['메모.txt', undefined], ['처음.png', 1], ['다음.png', 2]]);
  assert.deepEqual(claude([image]), [['메모.txt', undefined], ['처음.png', undefined], ['다음.png', undefined]], '어느 그림인지 모르면 이름만');
});

// AI 가 사람에게 묻는 질문(Claude AskUserQuestion·Codex 사용자 입력 요청·ACP 입력 요청)을 텍스트·도구 JSON 이 아니라 질문 카드로 보입니다.
// 실시간(답하기는 승인 줄의 선택 카드·폼)과 지난 기록(읽기 전용 카드), 폰 전송 모양까지 봅니다.
// Claude 결과 글은 ~/.claude/projects 의 실제 AskUserQuestion 기록 모양(toolUseResult { questions, answers }, "Your questions have been answered: …")을 따랐습니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { liveFeed, finalParts } from '../electron/ai/feed.mjs';
import { claudeAnswers, showTool } from '../electron/ai/claude.mjs';
import { claudeHistory } from '../electron/soloSessions.mjs';
import { AcpPool } from '../electron/ai/acp.mjs';
import { elicitAnswers, elicitFields, elicitQuestions, elicitWith } from '../electron/ai/elicit.mjs';
import { slimEntry, slimPart } from '../electron/remoteAi.mjs';
import { questionAnswer } from '../src/lib/aiParts.js';

const ASK = {
  questions: [
    { question: '이번에 넣을 게임 묶음을 골라 주세요(여러 개 가능).', header: '게임', multiSelect: true, options: [{ label: 'A. 바로 결정용', description: '사다리·제비' }, { label: 'B. AI 심판 말놀이', description: '' }, { label: 'C. 핀볼·오목', description: '', preview: '┌─┐\n│●│\n└─┘' }] },
    { question: '진행 방식은 어떻게 할까요?', header: '진행', multiSelect: false, options: [{ label: '설계 먼저 보고 구현 (추천)', description: '' }, { label: '바로 구현', description: '' }] },
  ],
};
const RESULT_TEXT = 'Your questions have been answered: "이번에 넣을 게임 묶음을 골라 주세요(여러 개 가능)."="A. 바로 결정용,C. 핀볼·오목", "진행 방식은 어떻게 할까요?"="설계 먼저 보고 구현 (추천)". You can now continue with these answers in mind.';

test('Claude 실시간: AskUserQuestion 은 도구 줄이 아니라 질문 카드, 결과가 오면 고른 답(여러 개·미리보기 포함)', () => {
  const feed = liveFeed();
  showTool(feed, 'q1', 'AskUserQuestion', ASK, false, []);
  let [p] = feed.parts();
  assert.equal(p.kind, 'question');
  assert.equal(p.state, 'asking');
  assert.deepEqual(p.questions.map((q) => [q.id, q.header, q.multi, q.options.length]), [[ASK.questions[0].question, '게임', true, 3], [ASK.questions[1].question, '진행', false, 2]]);
  assert.equal(p.questions[0].options[2].preview, '┌─┐\n│●│\n└─┘');
  feed.toolDone('q1', { status: 'done', output: RESULT_TEXT, answers: claudeAnswers(undefined, RESULT_TEXT) });
  [p] = feed.parts();
  assert.equal(p.state, 'answered');
  assert.deepEqual(questionAnswer(p.questions[0], p.answers[p.questions[0].id]), { picked: ['A. 바로 결정용', 'C. 핀볼·오목'], typed: '', none: false });
  assert.deepEqual(questionAnswer(p.questions[1], p.answers[p.questions[1].id]).picked, ['설계 먼저 보고 구현 (추천)']);
  // 거절(ohabout 에서 [선택 안 함])은 답하지 않음
  const f2 = liveFeed();
  showTool(f2, 'q2', 'AskUserQuestion', ASK, false, []);
  f2.toolDone('q2', { status: 'denied', output: '담당자가 고르지 않았습니다.', answers: claudeAnswers(undefined, '담당자가 고르지 않았습니다.') });
  assert.equal(f2.parts()[0].state, 'skipped');
  // 답 없이 끝난 차례의 질문은 멈춤
  const f3 = liveFeed();
  showTool(f3, 'q3', 'AskUserQuestion', ASK, false, []);
  assert.equal(finalParts(f3.parts())[0].state, 'stopped');
});

test('Claude 답 읽기: 구조로 온 답이 먼저, 없으면 결과 글에서, 직접 입력·답하지 않은 질문도 구분', () => {
  assert.deepEqual(claudeAnswers({ questions: [], answers: { 질문: '직접 쓴 답이에요' } }, ''), { 질문: '직접 쓴 답이에요' });
  assert.deepEqual(claudeAnswers(undefined, 'The user answered: "Q1"="[User did not answer this question — they sent a message instead]", "Q2"="네"'), { Q2: '네' });
  assert.equal(claudeAnswers(undefined, 'Exit code 1'), undefined, '질문 결과가 아니면 답 없음');
  const q = { id: 'x', multi: false, options: [{ label: '예' }, { label: '아니요' }] };
  assert.deepEqual(questionAnswer(q, '둘 다 아니고 내일 다시'), { picked: [], typed: '둘 다 아니고 내일 다시', none: false });
  assert.equal(questionAnswer(q, undefined).none, true);
});

test('Claude 지난 기록(CLI·앱에서 쓴 세션을 ohabout 에서 열기): AskUserQuestion 이 읽기 전용 질문 카드로 들어오고 답이 붙음', () => {
  const at = (s) => `2026-11-29T10:00:0${s}.000Z`;
  const messages = [
    { type: 'user', uuid: 'u1', timestamp: at(0), message: { role: 'user', content: '게임 넣자' } },
    { type: 'assistant', uuid: 'a1', timestamp: at(1), message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'AskUserQuestion', input: ASK }] } },
    { type: 'user', uuid: 'u2', timestamp: at(2), toolUseResult: { questions: ASK.questions, answers: { [ASK.questions[0].question]: 'A. 바로 결정용,C. 핀볼·오목', [ASK.questions[1].question]: '바로 구현' } }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: RESULT_TEXT }] } },
    { type: 'assistant', uuid: 'a2', timestamp: at(3), message: { role: 'assistant', content: [{ type: 'text', text: '바로 만들게요.' }] } },
  ];
  const out = claudeHistory(messages);
  const ai = out.find((e) => e.type === 'ai');
  const q = ai.parts.find((p) => p.kind === 'question');
  assert.ok(q, '질문 카드');
  assert.ok(!ai.parts.some((p) => p.kind === 'tool' && p.tool === 'AskUserQuestion'), '도구 줄(JSON)로 보이지 않음');
  assert.equal(q.state, 'answered');
  assert.deepEqual(questionAnswer(q.questions[1], q.answers[q.questions[1].id]).picked, ['바로 구현'], '구조로 온 답을 씀');
});

test('ACP 입력 요청: 폼 지원을 알리고, 내 대화에서는 폼으로 묻고 질문 카드에 답이 남음. 물을 곳이 없으면 거절', async () => {
  const FAKE = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url));
  const spawnAgent = (_a, cwd) => spawn(process.execPath, [FAKE], { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
  const pool = new AcpPool({ spawnAgent });
  const asked = [];
  try {
    const r = await pool.run({ agent: 'cursor', cwd: process.cwd(), prompt: '입력 요청', scope: 'el1', onElicit: async (req) => { asked.push(req); return { action: 'accept', content: { how: 'later', envs: ['dev', 'stg'], memo: '금요일' } }; } });
    assert.equal(asked.length, 1);
    assert.equal(asked[0].message, '배포 방식을 정해 주세요.');
    assert.match(r.text, /입력 답: accept \{"how":"later","envs":\["dev","stg"\],"memo":"금요일"\}/);
    const q = r.parts.find((p) => p.kind === 'question');
    assert.equal(q.state, 'answered');
    assert.deepEqual(q.questions.map((x) => [x.id, x.multi, x.options.map((o) => o.label)]), [['how', false, ['지금 배포', '나중에']], ['envs', true, ['dev', 'stg']], ['memo', false, []]]);
    assert.deepEqual(q.answers, { how: '나중에', envs: ['dev', 'stg'], memo: '금요일' }, '보기는 보이는 이름으로');
    // 답에 섞인 토큰은 에이전트에는 그대로 가고, 기록·폰 조각에는 가려져 남음
    const token = `ghp_${'aB3dE6gH9k'.repeat(4).slice(0, 36)}`;
    const r3 = await pool.run({ agent: 'cursor', cwd: process.cwd(), prompt: '입력 요청', scope: 'el3', onElicit: async () => ({ action: 'accept', content: { how: 'now', envs: ['dev'], memo: token } }) });
    assert.ok(r3.text.includes(token));
    assert.equal(r3.parts.find((p) => p.kind === 'question').answers.memo, '••••••');
    // 물을 곳이 없으면(일회용·남의 글) 거절하고 카드도 만들지 않음
    const r2 = await pool.run({ agent: 'cursor', cwd: process.cwd(), prompt: '입력 요청', scope: 'el2' });
    assert.match(r2.text, /입력 답: decline/);
    assert.ok(!r2.parts.some((p) => p.kind === 'question'));
  } finally { pool.closeAll(); }
  // 확인만 받는 폼(칸 없음)
  assert.deepEqual(elicitQuestions([], '계속할까요?')[0].options, [{ label: '확인' }]);
  const fields = elicitFields({ type: 'object', properties: { ok: { type: 'boolean', title: '켜기' } } });
  assert.deepEqual(elicitAnswers(fields, { ok: true }), { ok: '예' });
});

test('폰: 진행 조각과 기록 줄에 질문 카드(질문·보기·답)를 실어 보냄', () => {
  const feed = liveFeed();
  showTool(feed, 'q1', 'AskUserQuestion', ASK, false, []);
  feed.toolDone('q1', { status: 'done', answers: claudeAnswers(undefined, RESULT_TEXT) });
  const part = feed.parts()[0];
  const slim = slimPart(part);
  assert.equal(slim.kind, 'question');
  assert.equal(slim.questions[0].options[2].preview, '┌─┐\n│●│\n└─┘');
  assert.equal(slim.answers[ASK.questions[1].question], '설계 먼저 보고 구현 (추천)');
  const entry = slimEntry({ id: 'e1', type: 'ai', text: '바로 만들게요.', parts: [part] });
  assert.equal(entry.questions.length, 1);
  assert.equal(entry.questions[0].state, 'answered');
});

test('Claude·Codex 입력 요청: 폼에 답한 것도 ACP 처럼 질문 카드로 대화에 남고(거절·멈춤 구분), 주소 요청은 카드를 만들지 않음', async () => {
  const request = { serverName: 'github', message: '이슈를 만들까요?', requestedSchema: { type: 'object', properties: { title: { type: 'string', title: '제목' }, level: { type: 'string', oneOf: [{ const: 'h', title: '높음' }] } } } };
  const run = async (answer, opts = {}) => { const feed = liveFeed(); const r = await elicitWith(answer, request, opts, feed); return { r, p: feed.parts()[0] }; };
  const yes = { action: 'accept', content: { title: '로그인 오류', level: 'h' } };
  let seen;
  const feed = liveFeed();
  await elicitWith(async () => { seen = feed.parts()[0].state; return yes; }, request, {}, feed);
  assert.equal(seen, 'asking', '답을 기다리는 동안에도 카드');
  const { r, p } = await run(async () => yes);
  assert.deepEqual(r, yes);
  assert.deepEqual([p.kind, p.state, p.title, p.answers], ['question', 'answered', '이슈를 만들까요?', { title: '로그인 오류', level: '높음' }]);
  assert.equal((await run(async () => ({ action: 'decline' }))).p.state, 'skipped');
  assert.equal((await run(async () => null, { signal: AbortSignal.abort() })).p.state, 'stopped');
  const link = liveFeed();
  await elicitWith(async () => yes, { mode: 'url', url: 'https://a.example' }, {}, link);
  assert.deepEqual(link.parts(), []);
});

test('입력 요청의 기록: 비밀번호·토큰을 적은 칸은 가리고, 칸 20개의 답과 보기 50개가 빠지지 않음(폰도)', () => {
  const field = (key, title) => elicitFields({ type: 'object', properties: { [key]: { type: 'string', title } } });
  assert.deepEqual(elicitAnswers(field('password', '비밀번호'), { password: 'Tr0ub4dor&3' }), { password: '••••••' });
  assert.deepEqual(elicitAnswers(field('k', 'API key'), { k: 'a1b2c3d4e5f6' }), { k: '••••••' });
  assert.doesNotMatch(elicitAnswers(field('memo', '메모'), { memo: `이 값 ghp_${'a1B2'.repeat(9)} 써 주세요` }).memo, /a1B2/);
  assert.deepEqual(elicitAnswers(field('memo', '메모'), { memo: '금요일까지 끝내 주세요.' }), { memo: '금요일까지 끝내 주세요.' });
  const properties = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`f${i}`, { type: 'string', enum: Array.from({ length: 50 }, (_x, n) => `v${n}`) }]));
  const fields = elicitFields({ type: 'object', properties });
  const feed = liveFeed();
  const id = feed.question('q', { questions: elicitQuestions(fields, 'x') });
  feed.toolDone(id, { status: 'done', answers: elicitAnswers(fields, Object.fromEntries(fields.map((f) => [f.key, 'v49']))) });
  for (const part of [feed.parts()[0], slimPart(feed.parts()[0])]) {
    assert.equal(Object.keys(part.answers).length, 20);
    assert.deepEqual(questionAnswer(part.questions[19], part.answers.f19).picked, ['v49']);
  }
});

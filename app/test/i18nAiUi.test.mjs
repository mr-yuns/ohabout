// Mac 화면(AI·작업 흐름·에이전트): 영어로 그리면 영어 글이 나오고 한글이 남지 않으며, 한국어로 그리면 그대로다.
// i18nSettingsUi.test.mjs 와 같은 방식(esbuild 로 묶어 renderToStaticMarkup). 사용자·봇이 쓴 글(할 일 제목, 이름)은 번역하지 않으므로 견본 자료는 영어로 둔다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-i18n-ai-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, [
  `export { I18nProvider } from ${JSON.stringify(src('lib/i18n.jsx'))};`,
  `export { FlowSwitch, FlowChecks, FlowStages } from ${JSON.stringify(src('components/FlowPanel.jsx'))};`,
  `export { default as FlowBar } from ${JSON.stringify(src('components/FlowBar.jsx'))};`,
  `export { RoutineRows } from ${JSON.stringify(src('dialogs/RoutineDialog.jsx'))};`,
  `export { default as AiTaskCard } from ${JSON.stringify(src('components/AiTaskCard.jsx'))};`,
  `export { default as ReportForm } from ${JSON.stringify(src('components/ReportForm.jsx'))};`,
  `export { approvalSubject, approvalRoomName } from ${JSON.stringify(src('lib/aiParts.js'))};`,
  `export { setLocale, t as coreT } from ${JSON.stringify(new URL('../core/i18n/index.mjs', import.meta.url).pathname)};`,
].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
const m = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');

// 모듈 단계의 t(core)도 같은 언어를 따르도록 core 언어를 함께 맞춘다.
const draw = (locale, Comp, props = {}) => {
  m.setLocale(locale);
  try { return renderToStaticMarkup(React.createElement(m.I18nProvider, { locale }, React.createElement(Comp, props))); } finally { m.setLocale('ko'); }
};
const noHangul = (html, what) => assert.deepEqual(html.match(/.{0,30}[가-힣]+.{0,20}/g), null, what);

const stages = [{ id: 's1', label: 'Plan', roles: ['Dev'] }, { id: 's2', label: 'Build', roles: ['Dev'] }];
const members = [
  { userId: 1, name: 'Mina', role: 'Dev', ai: 'claude' },
  { userId: 2, name: 'Joon', role: 'Dev', ai: 'claude' },
];
const room = { id: 7, kind: 'feature', flow: true, stage: 's1', stageSeq: 1, stages, title: 'Search' };
const tasks = [
  { id: 't1', stageId: 's1', title: 'Write the spec', note: 'Cover the API', ownerId: 1, ownerName: 'Mina', status: 'todo', stageSeq: 1, revision: 1, creatorId: 1 },
  { id: 't2', stageId: 's1', title: 'Skipped idea', ownerId: 1, ownerName: 'Mina', status: 'dropped', stageSeq: 1, revision: 1 },
  { id: 't3', stageId: 's1', title: 'Ask about limits', ownerId: 2, ownerName: 'Joon', status: 'waiting', stageSeq: 1, revision: 1, waitReason: 'Needs an answer' },
];
const snap = { room, members, tasks, me: members[0], passes: [] };
const user = { id: 1, name: 'Mina' };
const flow = {
  ready: true, wsReady: true, auto: false, running: null,
  plans: [{
    id: 'p1', stageId: 's1', stageLabel: 'Plan', at: '2026-12-07T01:00:00Z',
    items: [{ title: 'Draft the endpoints', note: 'REST only', certainty: 'doc', sourceQuote: 'From the guide', sourceAnswer: false }],
    questions: [{ to: 2, toName: 'Joon', text: 'Which API version?' }],
    notes: ['Left out: billing'], held: [],
  }],
  results: [
    { id: 'r1', stageId: 's1', outcome: 'done', title: 'Index the docs', share: 'Indexed 12 pages.', handoff: 'Use the new index.', questions: [] },
    { id: 'r2', stageId: 's1', outcome: 'blocked', title: 'Deploy', share: 'Missing key', questions: [{ to: 2, toName: 'Joon', text: 'Where is the key?' }] },
    { id: 'r3', stageId: 's0', outcome: 'done', title: 'Old stage result', share: 'Done earlier.', handoff: '', questions: [] },
  ],
  answers: [{ id: 'a9', title: 'Quota question', share: 'The quota is 5 a day.' }],
  assigned: [{ id: 'as1', stageId: 's1', title: 'Review the flow', note: '', fromName: 'Joon', revision: 1, at: '2026-12-07T01:00:00Z' }],
};
const common = { online: new Set([1]), onFlowState() {}, onFlowReload() {}, onOpenThread() {}, onToast() {} };

test('작업 흐름 스위치·확인할 것 카드(제안·분담 요청·결과·답): 영어에는 한글이 없고 한국어는 그대로', () => {
  const sw = { checked: true, onChange() {} };
  noHangul(draw('en', m.FlowSwitch, sw), 'switch en');
  assert.match(draw('en', m.FlowSwitch, sw), /Flow/);
  assert.match(draw('ko', m.FlowSwitch, sw), /작업 흐름/);
  const props = { snap, user, flow, ...common };
  const en = draw('en', m.FlowChecks, props);
  noHangul(en, 'checks en');
  for (const text of ['For you to check', 'To-do suggestion', 'Draft the endpoints', 'Which API version?', 'Split request', 'Review the flow', 'Decline', 'Approve', 'Index the docs', 'Check result', 'Results from earlier stages', 'Check reply']) assert.ok(en.includes(text), `en: ${text}`);
  const ko = draw('ko', m.FlowChecks, props);
  for (const text of ['내가 확인할 것', '할 일 제안', '분담 요청', '거절', '승인', '결과 확인', '이전 단계의 결과', '답 확인']) assert.ok(ko.includes(text), `ko: ${text}`);
});

test('진행 단계(할 일 줄·담당자·안 함 묶음): 영어에는 한글이 없고 한국어는 그대로', () => {
  // 내 AI 줄(FlowAuto)의 이름·도움말은 core/flowStart.mjs 가 한국어로 줌(core 는 이번 범위 밖) → AI 가 없는 구성원으로 그린다.
  const noAi = { ...snap, me: { ...members[0], ai: '' } };
  const props = { snap: noAi, user, flow, taskFocus: null, clock: Date.now(), onTasks() {}, onRoomPatch() {}, onJump() {}, ...common };
  const en = draw('en', m.FlowStages, props);
  noHangul(en, 'stages en');
  for (const text of ['Stages', 'Write the spec', 'Add to-do', 'Skipped 1', 'Waiting for reply', 'Mina', 'Joon']) assert.ok(en.includes(text), `en: ${text}`);
  const ko = draw('ko', m.FlowStages, props);
  for (const text of ['진행 단계', '할 일 추가', '안 함 1개', '답 기다림']) assert.ok(ko.includes(text), `ko: ${text}`);
});

test('작업 흐름 줄(FlowBar): 영어·한국어', () => {
  const props = { line: { n: '1', label: 'Plan', text: 'Mina is working', tone: 'idle', checks: 2, aria: 'Plan, Mina is working', countText: '1/3' }, open: false, onToggle() {}, onCta() {} };
  const en = draw('en', m.FlowBar, props);
  noHangul(en, 'bar en');
  assert.match(en, /2 to check|to check/i);
  assert.match(draw('ko', m.FlowBar, props), /확인할 것|[가-힣]/);
});

test('예약 작업(RoutineRows): 영어에는 한글이 없고, 한국어는 그대로', () => {
  const none = { routine: null, onSave() {}, onToast() {} };
  noHangul(draw('en', m.RoutineRows, none), 'routine none en');
  assert.match(draw('ko', m.RoutineRows, none), /[가-힣]/);
  const some = { routine: { repeat: 'weekdays', day: 1, time: '09:00', text: 'Check the build', on: true, next: '2026-12-08T00:00:00Z' }, onSave() {}, onToast() {} };
  const en = draw('en', m.RoutineRows, some);
  assert.match(en, /Check the build/);
  assert.match(en, /Weekdays|weekdays/);
});

test('AI 작업 카드(AiTaskCard): 영어에는 한글이 없다', () => {
  const e = { id: 'k1', status: 'running', title: 'Summarize the doc', text: 'Summarize the doc', at: '2026-12-07T01:00:00Z', result: { text: 'All set', files: [] }, origin: {}, dest: 'thread' };
  const en = draw('en', m.AiTaskCard, { e, roomId: 7, working: true, onJump() {}, onToast() {} });
  // 보낸 곳 이름(originLabel)은 electron/taskDest.mjs 가 한국어로 줌(electron 은 이번 범위 밖)
  noHangul(en.replace(/<b>[^<]*<\/b>(?=<span class="task-origin-text")/g, ''), 'task card en');
  assert.match(en, /Summarize the doc/);
});

test('신고 보내기 창(ReportForm): 영어에는 한글이 없고 한국어는 그대로', () => {
  const props = { target: { kind: 'message', id: 3, name: 'Joon', preview: 'hello' }, api: async () => ({}), onSent() {} };
  noHangul(draw('en', m.ReportForm, props), 'report en');
  assert.match(draw('ko', m.ReportForm, props), /신고/);
});

test('approvalSubject: 한국어·영어 주어와, 부르는 곳(선택·입력·승인·계획 창, 알림 배너)의 문장', () => {
  const cases = [
    ['서비스 봇', { svcBot: true }],
    ['봇 카드', { kind: 'botRead' }],
    ['작업 공간 카드', { kind: 'flowForeign' }],
    ['방의 작업 공간(방 번호)', { roomId: 7, ai: 'claude' }],
    ['홈 세션의 Claude', { roomId: 'solo:1', ai: 'claude' }],
    ['홈 세션의 이름이 영문으로 끝나는 에이전트', { roomId: 'solo:2', ai: 'gemini' }],
  ];
  const seen = {};
  for (const [name, req] of cases) {
    m.setLocale('ko'); const ko = m.approvalSubject(req);
    m.setLocale('en'); const en = m.approvalSubject(req);
    m.setLocale('ko');
    seen[name] = { ko, en };
    assert.ok(ko && en && !/[가-힣]/.test(en), `${name}: ${ko} / ${en}`);
  }
  assert.deepEqual(seen['서비스 봇'], { ko: '서비스 봇이', en: 'The service bot' });
  assert.deepEqual(seen['봇 카드'], { ko: '내 봇이', en: 'Your bot' });
  assert.deepEqual(seen['작업 공간 카드'], { ko: '작업 공간이', en: 'Your work area' });
  assert.deepEqual(seen['방의 작업 공간(방 번호)'], { ko: '작업 공간이', en: 'Your work area' });
  // 부르는 곳 문장: 같은 주어로 한·영 문장이 자연스럽게 이어진다.
  const sentence = (locale, key, params) => { m.setLocale(locale); try { return m.coreT(key, params); } finally { m.setLocale('ko'); } };
  for (const [name, { ko, en }] of Object.entries(seen)) {
    assert.equal(sentence('ko', 'chat.choice.title', { subject: ko }), `${ko} 물어보고 있어요`, name);
    assert.equal(sentence('en', 'chat.choice.title', { subject: en }), `${en} is asking you something`, name);
    assert.equal(sentence('en', 'chat.turn.aiWaitForm', { subject: en }), `${en} is waiting for your input`, name);
    assert.equal(sentence('ko', 'chat.turn.aiWaitApproval', { subject: ko }), `${ko} 승인을 기다려요`, name);
    assert.equal(sentence('en', 'chat.turn.aiWaitApproval', { subject: en }), `${en} is waiting for approval`, name);
    assert.match(sentence('en', 'ai.parts.planDesc', { room: 'Search', subject: en, more: 2 }), /^.+ made this plan in “Search”\. .*2 more are waiting after this\.$/, name);
    assert.match(sentence('ko', 'ai.parts.planDesc', { room: 'Search', subject: ko, more: 2 }), /^‘Search’에서 .+ 세운 계획이에요\. .* 뒤에 2건이 더 있어요\.$/, name);
  }
});

test('한국어 조사: 영문으로 끝나는 이름·승인 주어도 받침에 맞춘다', () => {
  m.setLocale('ko');
  try {
    // agent 주어는 사전의 h.josa 가 이/가를 고른다(영문 이름은 마지막 글자의 발음 규칙이 아니라 받침 없음으로 본다).
    for (const name of ['Claude', 'Codex', 'Gemini', 'GPT-5']) {
      const subject = m.coreT('ai.subject.agent', { name });
      assert.match(subject, new RegExp(`^${name}[이가]$`), subject);
    }
    assert.equal(m.coreT('ai.subject.agent', { name: '코덱스' }), '코덱스가');
    assert.equal(m.coreT('ai.subject.agent', { name: '클로드' }), '클로드가');
    assert.equal(m.coreT('ai.subject.agent', { name: '제미나이' }), '제미나이가');
    assert.equal(m.coreT('ai.subject.agent', { name: '봇들' }), '봇들이');
  } finally { m.setLocale('ko'); }
});

test('봇 기억 비어 있음: 한국어 문구가 core 상수와 같다', async () => {
  const { BOT_MEMORY_EMPTY } = await import('../core/botName.mjs');
  m.setLocale('ko');
  assert.equal(m.coreT('ai.memory.empty'), BOT_MEMORY_EMPTY);
  m.setLocale('en');
  assert.ok(!/[가-힣]/.test(m.coreT('ai.memory.empty')));
  m.setLocale('ko');
});

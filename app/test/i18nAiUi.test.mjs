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
  `export { PartList, ChangedFiles, TurnParts, PartsView } from ${JSON.stringify(src('components/AiParts.jsx'))};`,
  `export { AiChat, UndoButton } from ${JSON.stringify(src('components/AiChat.jsx'))};`,
  `export { notReadyText } from ${JSON.stringify(src('lib/flow.js'))};`,
  `export { readLine } from ${JSON.stringify(src('components/AiTaskCard.jsx'))};`,
  `export { deskTabName } from ${JSON.stringify(src('lib/sessionSwitcher.js'))};`,
  `export { josa } from ${JSON.stringify(src('lib/format.js'))};`,
  `export { usageLabel } from ${JSON.stringify(src('lib/aiUsage.js'))};`,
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
  for (const text of ['Progress stages', 'Write the spec', 'Add to-do', 'Skipped 1', 'Waiting for reply', 'Mina', 'Joon']) assert.ok(en.includes(text), `en: ${text}`);
  const ko = draw('ko', m.FlowStages, props);
  for (const text of ['진행 단계', '할 일 추가', '안 함 1개', '답 기다림']) assert.ok(ko.includes(text), `ko: ${text}`);
});

test('작업 흐름 줄(FlowBar): 영어·한국어', () => {
  const props = { line: { n: '1', label: 'Plan', text: 'Mina is working', tone: 'idle', checks: 2, aria: 'Plan, Mina is working', countText: '1/3' }, open: false, onToggle() {}, onCta() {} };
  const en = draw('en', m.FlowBar, props);
  noHangul(en, 'bar en');
    assert.match(draw('ko', m.FlowBar, props), /확인할 것 2/);
  assert.match(en, /To check 2/);
});

test('예약 작업(RoutineRows): 영어에는 한글이 없고, 한국어는 그대로', () => {
  const none = { routine: null, onSave() {}, onToast() {} };
  noHangul(draw('en', m.RoutineRows, none), 'routine none en');
  assert.ok(draw('ko', m.RoutineRows, none).includes('정한 시각마다 같은 요청을 이 작업의 에이전트에게 보내요.'));
  assert.ok(draw('en', m.RoutineRows, none).includes('Sends the same request to this task&#x27;s agent at the times you set.'));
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
  const ko = draw('ko', m.AiTaskCard, { e, roomId: 7, working: true, onJump() {}, onToast() {} });
  assert.ok(ko.includes('쓰고 있어요'), 'ko running chip');
  assert.ok(en.includes('Writing'), 'en running chip');
  assert.match(en, /Summarize the doc/);
});

test('신고 보내기 창(ReportForm): 영어에는 한글이 없고 한국어는 그대로', () => {
  const props = { target: { kind: 'message', id: 3, name: 'Joon', preview: 'hello' }, api: async () => ({}), onSent() {} };
  noHangul(draw('en', m.ReportForm, props), 'report en');
  const koR = draw('ko', m.ReportForm, props);
  assert.ok(koR.includes('신고 대상') && koR.includes('신고 이유') && koR.includes('신고 보내기'));
  assert.ok(draw('en', m.ReportForm, props).includes('Reporting'));
});

test('approvalSubject: 한국어·영어 주어와, 부르는 곳(선택·입력·승인·계획 창, 알림 배너)의 문장', () => {
  const cases = [
    ['서비스 봇', { svcBot: true }],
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
  assert.deepEqual(seen['작업 공간 카드'], { ko: '내 에이전트가', en: 'Your agent' });
  assert.deepEqual(seen['방의 작업 공간(방 번호)'], { ko: '내 에이전트가', en: 'Your agent' });
  // 부르는 곳 문장: 같은 주어로 한·영 문장이 자연스럽게 이어진다.
  const sentence = (locale, key, params) => { m.setLocale(locale); try { return m.coreT(key, params); } finally { m.setLocale('ko'); } };
  for (const [name, { ko, en }] of Object.entries(seen)) {
    assert.equal(sentence('ko', 'chat.choice.title', { subject: ko }), `${ko} 물어보고 있어요`, name);
    assert.equal(sentence('en', 'chat.choice.title', { subject: en }), `${en} is asking you something`, name);
    assert.equal(sentence('en', 'chat.turn.aiWaitForm', { subject: en }), `${en} needs your input`, name);
    assert.equal(sentence('ko', 'chat.turn.aiWaitApproval', { subject: ko }), `${ko} 승인을 기다려요`, name);
    assert.equal(sentence('en', 'chat.turn.aiWaitApproval', { subject: en }), `${en} needs approval`, name);
    assert.match(sentence('en', 'ai.parts.planDesc', { room: 'Search', subject: en, more: 2 }), /^.+ made this plan in "Search"\. .*2 more are waiting after this\.$/, name);
    assert.match(sentence('ko', 'ai.parts.planDesc', { room: 'Search', subject: ko, more: 2 }), /^‘Search’에서 .+ 세운 계획이에요\. .* 뒤에 2건이 더 있어요\.$/, name);
  }
});

test('한국어 조사: 영문으로 끝나는 이름·승인 주어도 받침에 맞춘다', async () => {
  m.setLocale('ko');
  try {
    // agent 주어는 사전의 h.josa 가 이/가를 고른다(영문 이름은 마지막 글자의 발음 규칙이 아니라 받침 없음으로 본다).
    // 영문 이름의 받침은 lib 의 subjectJosa(core/i18n/josa.mjs)가 정한 대로(원래 approvalSubject 와 같음)
    const { subjectJosa } = await import('../core/i18n/josa.mjs');
    for (const name of ['Claude', 'Codex', 'Gemini', 'GPT-5', 'Cline', 'Grok']) assert.equal(m.coreT('ai.subject.agent', { name }), name + subjectJosa(name), name);
    assert.equal(m.coreT('ai.subject.agent', { name: 'Cline' }), 'Cline가'); // 승인 주어는 원래부터 subjectJosa
    assert.equal(m.coreT('ai.subject.agent', { name: 'Grok' }), 'Grok이');
    // 작업 시작 알림은 원래 lib/format.js josa(roomTerms 기준)를 써서 Cline 은 '이'
    for (const [name, text] of [['Cline', 'Cline이 이 채널의 작업을 시작해요.'], ['Grok', 'Grok이 이 채널의 작업을 시작해요.'], ['Claude', 'Claude가 이 채널의 작업을 시작해요.'], ['코덱스', '코덱스가 이 채널의 작업을 시작해요.']]) {
      assert.equal(m.coreT('flow.startDialog.started', { name, ga: m.josa(name, '이', '가') }), text, name);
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

// ---- 메시지 조각(PartList)·승인 카드·고친 파일 카드·AI 대화 화면(AiChat): 영어/한국어 정확한 글 ----
const toolParts = [
  { id: 'th', kind: 'thinking', text: 'Plan the change', done: true, ms: 3000 },
  { id: 'r1', kind: 'tool', group: 'read', label: 'Read file', target: 'a.js', status: 'done' },
  { id: 'r2', kind: 'tool', group: 'read', label: 'Read file', target: 'b.js', status: 'done' },
  { id: 'c1', kind: 'tool', group: 'command', label: 'Run command', target: 'npm test', status: 'done' },
  { id: 'tx', kind: 'text', text: 'Here is the result.' },
  { id: 'e1', kind: 'tool', group: 'command', label: 'Run command', target: 'ls', status: 'running' },
  { id: 'e2', kind: 'tool', group: 'read', label: 'Read file', target: 'c.js', status: 'running' },
];
const apReq = { id: 9, kind: 'tool', tool: 'Bash', ai: 'claude', roomId: 'solo:claude:k1', roomTitle: 'Session', summary: 'touch a.txt', detail: 'touch a.txt', dm: null };
const approvalParts = [
  { id: 'ap1', kind: 'approval', approvalId: 9, state: 'pending', tool: 'Bash', summary: 'touch a.txt' },
  { id: 'ap2', kind: 'approval', approvalId: 10, state: 'once', tool: 'Bash', summary: 'ls' },
  { id: 'ap3', kind: 'approval', approvalId: 11, state: 'denied', tool: 'Edit', summary: 'a.js' },
];

test('조각 목록(PartList): 생각·묶음·접은 줄의 정확한 글(ko)과 영어', () => {
  const props = { parts: toolParts, sid: 's1', approvals: new Map(), onToast() {} };
  const ko = draw('ko', m.PartList, props);
  for (const text of ['생각함 · 3초', '파일 2개 읽음 · 명령 1개 실행함']) assert.ok(ko.includes(text), `ko: ${text}`);
  const en = draw('en', m.PartList, props);
  noHangul(en, 'parts en');
  assert.ok(!en.includes('생각함'));
  assert.match(en, /Thought for 3s|Thought · 3s|Thinking.*3/i);
  assert.match(en, /Read 2 files · Ran 1 command|2 files read · 1 command run/i);
});

test('승인 카드(대기·승인함·거절)와 승인 주어: 영어에는 한글이 없고 한국어는 그대로', () => {
  const props = { parts: approvalParts, sid: 's2', approvals: new Map([[9, apReq]]), onToast() {} };
  const en = draw('en', m.PartList, props);
  noHangul(en, 'approval en');
  const ko = draw('ko', m.PartList, props);
  assert.ok(ko.includes('승인'), 'ko approval');
  // 요청 없이 남은 대기(다른 창에서 처리 중): 안내 문장
  const orphan = draw('en', m.PartList, { parts: [approvalParts[0]], sid: 's3', approvals: new Map(), onToast() {} });
  noHangul(orphan, 'orphan approval en');
  assert.match(draw('ko', m.PartList, { parts: [approvalParts[0]], sid: 's3', approvals: new Map(), onToast() {} }), /승인/);
});

test('고친 파일 카드(ChangedFiles)·되돌리기 단추(UndoButton): 정확한 글', () => {
  const parts = [{ id: 'd1', kind: 'diff', file: '/w/a.js', added: 2, removed: 1, diff: '-x\n+y\n+z', status: 'done' }, { id: 'd2', kind: 'diff', file: '/w/b.js', added: 1, removed: 0, diff: '+q', status: 'done' }];
  const ko = draw('ko', m.ChangedFiles, { parts, changed: [], sid: 's4' });
  assert.ok(ko.includes('파일 2개 바뀜'), 'ko changed files');
  const en = draw('en', m.ChangedFiles, { parts, changed: [], sid: 's4' });
  noHangul(en, 'changed files en');
  assert.match(en, /2 files changed/);
  const e = { id: 'u1', type: 'ai', undo: { files: ['a', 'b'], skipped: ['c'] } };
  const api = { undo: async () => ({}) };
  const koU = draw('ko', m.UndoButton, { e, api, working: false, onToast() {} });
  assert.ok(koU.includes('고친 파일 2개 (보관하지 못해 되돌릴 수 없는 파일 1개 제외)'), 'ko undo');
  const enU = draw('en', m.UndoButton, { e, api, working: false, onToast() {} });
  noHangul(enU, 'undo en');
  assert.match(enU, /2 edited files \(1 file excluded because it was not kept and cannot be reverted\)/);
});

const chatApi = new Proxy({ folder: '/w', home: false, scope: { kind: 'solo', key: 'k1' } }, { get: (o, k) => (k in o ? o[k] : () => Promise.resolve(null)) });
const chatEntries = [
  { id: 'm1', type: 'me', text: 'Please fix the bug', at: '2026-12-07T01:00:00Z' },
  { id: 'a1', type: 'ai', text: 'Done, I fixed it.', at: '2026-12-07T01:01:00Z', usage: { used: 1200, window: 0, input: 800, output: 400 }, parts: toolParts.slice(0, 5), undo: { files: ['a.js', 'b.js'], skipped: ['c.js'] } },
];
const chatProps = { api: chatApi, scopeKey: 'k1', ai: 'claude', ready: true, working: false, activity: null, entries: chatEntries, live: { on: false, parts: [], queue: [] }, approvals: [], draftKey: 'k1', folder: '/w', loaded: true, onToast() {} };

test('끝난 차례(TurnParts): 간단히는 "작업함" 한 줄로 접고, 보통은 지금 모양, 자세히는 묶지 않음(생각 줄은 닫힌 채)', () => {
  const done = toolParts.slice(0, 5); // 생각·읽기 2개·명령·중간 글
  const view = (mode, locale = 'ko') => draw(locale, (p) => React.createElement(m.PartsView.Provider, { value: mode }, React.createElement(m.TurnParts, p)), { parts: done, sid: `tp-${mode}`, took: 192000, onToast() {} });
  const compact = view('compact');
  // 접은 줄 요약은 조각마다 span(좁으면 뒤 조각부터 빠짐, 설계 agent-activity P8): 조각 사이 꼬리표를 빼고 봄
  const joined = (h) => h.replaceAll('</span><span> · ', ' · ');
  for (const text of ['작업함 · 3분 12초', '파일 2개 읽음 · 명령 1개 실행함']) assert.ok(joined(compact).includes(text), `compact: ${text}`);
  assert.ok(!compact.includes('생각함') && !compact.includes('Here is the result.'), '접힌 안은 그리지 않음');
  assert.match(compact, /class="part-head" aria-expanded="false"/);
  assert.ok(view('compact', 'en').includes('Worked for 3m 12s'));
  const normal = view('normal');
  assert.ok(!normal.includes('작업함') && normal.includes('생각함 · 3초') && normal.includes('Here is the result.'));
  assert.ok(normal.includes('part-run'), '보통은 이어진 일을 지금처럼 한 줄로');
  const verbose = view('verbose');
  assert.ok(!verbose.includes('part-run') && !verbose.includes('part-group'), '자세히는 묶지 않음');
  assert.equal((verbose.match(/class="part part-tool/g) || []).length, 3, '도구마다 한 줄');
  assert.ok(!verbose.includes('Plan the change'), '생각 칸도 닫힌 채 시작(2026-12-16 소유자: 누르면 펼침)');
  assert.match(verbose, /class="part part-think"/);
});

test('AI 대화 화면(AiChat): 영어에는 한글이 없고 한국어는 정확한 원문', () => {
  const ko = draw('ko', m.AiChat, chatProps);
  // 보기 방식 기본(간단히): 끝난 차례의 일은 "작업함 · 1분 00초" 한 줄로 접힘(안의 글은 조각 목록 시험이 봄). 걸린 시간은 내 말 시각부터.
  for (const text of ['작업함 · 1분 00초', '파일 2개 읽음 · 명령 1개 실행함', '고친 파일 2개 (보관하지 못해 되돌릴 수 없는 파일 1개 제외)']) assert.ok(ko.replaceAll('</span><span> · ', ' · ').includes(text), `ko: ${text}`);
  assert.ok(!ko.includes('생각함 · 3초'), '접힌 일은 그리지 않음');
  const en = draw('en', m.AiChat, chatProps);
  assert.ok(en.includes('Worked for 1m 00s'), 'en fold');
  assert.ok(!en.includes('고친 파일') && !en.includes('생각함'));
  assert.ok(en.includes('2 edited files (1 file excluded because it was not kept and cannot be reverted)'), 'en undo');
  assert.ok(en.includes('Please fix the bug') && en.includes('Done, I fixed it.'));
  // 에이전트 이름·셸·명령 이름 등 main/core 가 한국어로 주는 부품(aiCommands, aiOptions)은 이번 범위 밖이라 그 글만 빼고 본다.
  const own = en.replace(/<[^>]*>/g, '\n').split('\n').map((x) => x.trim()).filter((x) => /[가-힣]/.test(x));
  assert.deepEqual(own, [], 'hangul left in AiChat en');
});

test('사용량 한 줄(usageLabel): 토큰 수는 언어별 자릿점·복수형', () => {
  const at = (locale, used) => { m.setLocale(locale); try { return m.usageLabel({ used, window: 0 }); } finally { m.setLocale('ko'); } };
  assert.equal(at('ko', 1200), '이 요청에서 1,200 토큰');
  assert.equal(at('en', 1200), '1,200 tokens this request');
  assert.equal(at('en', 1), '1 token this request');
});

test('main 이 한국어로 준 조각은 영어 문장에 끼우지 않는다(영어는 완결 문장, 한국어는 그대로)', () => {
  const at = (locale, fn) => { m.setLocale(locale); try { return fn(); } finally { m.setLocale('ko'); } };
  assert.equal(at('ko', () => m.notReadyText('Claude Code를 설치하지 않아서')), 'Claude Code를 설치하지 않아서 지금은 작업 공간에서 일할 수 없어요.');
  assert.equal(at('en', () => m.notReadyText('Claude Code를 설치하지 않아서')), "The work area can't work right now.");
  assert.equal(at('en', () => m.notReadyText('')), "The bot platform isn't available.");
  const e = { contextRange: { scope: 'many', range: { from: 'x', to: 'y' }, count: 0 } }; // 기간 문자열이 비어도 원래처럼 "선택한 기간  · "
  assert.equal(at('ko', () => m.readLine(e)), '선택한 기간  · 넘겨받은 메시지 없이 했어요');
  assert.equal(at('en', () => m.readLine(e)), 'Selected period · Done without any messages passed along');
  const shell = { id: 'x', kind: 'ended', label: '셸' };
  assert.equal(at('ko', () => m.deskTabName(shell, [shell], null)), '셸 · 종료됨');
  assert.equal(at('en', () => m.deskTabName(shell, [shell], null)), 'Shell · Ended');
  const term = { id: 'y', kind: 'terminal', label: '셸' };
  assert.equal(at('ko', () => m.deskTabName(term, [term], null)), '셸');
  assert.equal(at('en', () => m.deskTabName(term, [term], null)), 'Shell');
});

// 끝난 차례의 일 접기(Codex 앱의 "Worked for 3m 12s")와 보기 방식(간단히·보통·자세히), 걸린 시간(took)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { elapsedText, entryParts, entryTook, runSummary, turnFold } from '../src/lib/aiParts.js';
import { doneLabel } from '../src/lib/turnProgress.js';
import { AI_VIEW_KEY, readAiView, writeAiView } from '../src/lib/aiView.js';
import { AiLive } from '../electron/aiLive.mjs';
import { AgentChats } from '../electron/agentChats.mjs';
import { claudeHistory, codexHistory } from '../electron/soloSessions.mjs';
import { updateTranslator } from '../electron/ai/acp.mjs';
import { finalParts, liveFeed } from '../electron/ai/feed.mjs';
import { setLocale } from '../core/i18n/index.mjs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tool = (id, group, status = 'done', extra = {}) => ({ id, kind: 'tool', group, status, label: 'x', target: id, ...extra });
const ids = (list) => list.map((p) => p.id);

test('간단히: 답 글 앞의 일(생각·도구·중간 글·고친 파일·할 일·답한 승인·알림)을 한 줄로 접고, 답 글은 밖에', () => {
  const parts = [
    { id: 'th', kind: 'thinking', text: '먼저 본다', done: true },
    { id: 'tx', kind: 'text', text: '코드를 볼게요.' },
    tool('r1', 'read'), tool('r2', 'read'), tool('c1', 'command'),
    { id: 'ap', kind: 'approval', state: 'once', tool: 'Bash' },
    { id: 'd1', kind: 'diff', file: 'a.js', status: 'done', added: 2, removed: 1 },
    { id: 'td', kind: 'todo', items: [{ text: '고치기', status: 'done' }] },
    { id: 'no', kind: 'notice', text: '훅 실행함' },
  ];
  const { work, after } = turnFold(parts, { mode: 'compact' });
  assert.deepEqual(ids(work), ids(parts));
  assert.deepEqual(after, []);
  assert.equal(runSummary(work).label, '파일 2개 읽음 · 명령 1개 실행함 · 승인 1번 · 파일 1개 고침');
});

test('간단히: 기다리는 승인·질문·오류 알림은 접지 않고 접은 줄 아래에 원래 차례대로', () => {
  const parts = [
    tool('r1', 'read'),
    { id: 'q', kind: 'question', state: 'answered', questions: [] },
    tool('c1', 'command'),
    { id: 'ap', kind: 'approval', state: 'pending', tool: 'Bash' },
    { id: 'err', kind: 'notice', tone: 'error', text: '실패' },
    { id: 'no', kind: 'notice', text: '알림' },
  ];
  const { work, after } = turnFold(parts);
  assert.deepEqual(ids(work), ['r1', 'c1', 'no']);
  assert.deepEqual(ids(after), ['q', 'ap', 'err']);
});

test('접을 것이 없으면 접은 줄도 없고, 생각 칸 하나뿐이면 그대로(접은 줄 안에 접은 줄 하나가 되지 않게)', () => {
  assert.deepEqual(turnFold([]), { work: [], after: [] });
  const think = [{ id: 'th', kind: 'thinking', text: '생각', done: true }];
  assert.deepEqual(turnFold(think), { work: [], after: think });
  const legacy = [{ id: 'e:activity', kind: 'activity', text: '› 파일 읽기' }];
  assert.deepEqual(turnFold(legacy).work, []);
  const blank = [{ id: 't', kind: 'text', text: '  ' }];
  assert.deepEqual(turnFold(blank).work, []);
  const onlyPending = [{ id: 'ap', kind: 'approval', state: 'pending' }];
  assert.deepEqual(turnFold(onlyPending), { work: [], after: onlyPending });
  // 생각 + 도구 하나는 접음
  assert.deepEqual(ids(turnFold([...think, tool('r', 'read')]).work), ['th', 'r']);
});

test('답 글이 따로 없는 차례(멈춤·실패·흐름 작업): 끝에 이어진 본 글은 지금까지의 답으로 밖에 두고 일만 접음', () => {
  const parts = [tool('r1', 'read'), { id: 'mid', kind: 'text', text: '중간' }, tool('c1', 'command', 'stopped'), { id: 'end', kind: 'text', text: '여기까지 했어요' }];
  const { work, after } = turnFold(parts, { answer: false });
  assert.deepEqual(ids(work), ['r1', 'mid', 'c1']);
  assert.deepEqual(ids(after), ['end']);
  // 답 글이 있으면 남은 본 글은 중간 글이라 접음
  assert.deepEqual(ids(turnFold(parts, { answer: true }).work), ['r1', 'mid', 'c1', 'end']);
});

test('답 글이 따로 없을 때 끝 본 글 뒤에 알림·훅 줄이 붙어도 그 본 글을 접지 않음(알림·훅은 접은 일 안에)', () => {
  const parts = [tool('r1', 'read'), { id: 'end', kind: 'text', text: '여기까지 했어요' }, { id: 'no', kind: 'notice', text: '훅 실행함' }, tool('h1', 'hook')];
  const { work, after } = turnFold(parts, { answer: false });
  assert.deepEqual(ids(work), ['r1', 'no', 'h1']);
  assert.deepEqual(ids(after), ['end']);
  // 밖에 둘 오류 알림은 건너뛰고 찾되 그대로 밖
  const withError = [tool('r1', 'read'), { id: 'end', kind: 'text', text: '여기까지' }, { id: 'err', kind: 'notice', tone: 'error', text: '실패' }];
  const out = turnFold(withError, { answer: false });
  assert.deepEqual(ids(out.work), ['r1']);
  assert.deepEqual(ids(out.after), ['end', 'err']);
});

test('보통·자세히는 접지 않음(지금까지의 모양)', () => {
  const parts = [tool('r1', 'read'), tool('c1', 'command')];
  for (const mode of ['normal', 'verbose']) assert.deepEqual(turnFold(parts, { mode }), { work: [], after: parts });
});

test('ACP 차례(Kiro 로 받은 실제 갱신)도 Claude·Codex 와 같은 모양으로 접음', () => {
  const feed = liveFeed();
  const tr = updateTranslator(feed, { cwd: '/WORK' });
  tr({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: '파일을 먼저 본다' } });
  tr({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '먼저 읽어 볼게요.' } });
  for (const u of JSON.parse(readFileSync(new URL('./fixtures/acp-kiro-tools.json', import.meta.url), 'utf8'))) tr(u);
  tr({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '다 고쳤어요.' } });
  const e = { id: 'acp1', type: 'ai', text: '다 고쳤어요.', parts: finalParts(feed.parts(), '다 고쳤어요.'), took: 75_000 };
  const { work, after } = turnFold(entryParts(e));
  assert.deepEqual(work.map((p) => p.kind), ['thinking', 'text', 'tool', 'diff', 'tool']);
  assert.deepEqual(after, []);
  assert.equal(runSummary(work).label, '파일 1개 읽음 · 파일 1개 고침 · 명령 1개 실행함');
  assert.equal(doneLabel(e.took), '1분 15초 동안 작업함');
});

test('걸린 시간 글: 초·분·시간(초는 한 자리로, 접은 줄·판과 같음), 모르면 "작업 과정", 영어도 같은 규칙', () => {
  assert.equal(elapsedText(0), '0초');
  assert.equal(elapsedText(12_400), '12초');
  assert.equal(elapsedText(63_000), '1분 3초');
  assert.equal(elapsedText(3 * 3600e3 + 5 * 60e3), '3시간 5분');
  assert.equal(doneLabel(192_000), '3분 12초 동안 작업함');
  assert.equal(doneLabel(300), '1초 동안 작업함', '1초보다 짧아도 0초로 보이지 않게');
  assert.deepEqual([180e3, 184e3, 3600e3, 3720e3, 7200e3].map(doneLabel), ['3분 동안 작업함', '3분 4초 동안 작업함', '1시간 동안 작업함', '1시간 2분 동안 작업함', '2시간 동안 작업함'], '끝난 시간의 0초·0분은 말하지 않음');
  assert.equal(elapsedText(180e3), '3분 0초', '도는 시계는 자리가 흔들리지 않게 그대로');
  assert.equal(doneLabel(0), '작업 과정');
  setLocale('en');
  try {
    assert.equal(elapsedText(63_000), '1m 3s');
    assert.equal(doneLabel(192_000), 'Worked for 3m 12s');
    assert.equal(doneLabel(undefined), 'Work steps');
  } finally { setLocale('ko'); }
});

test('기록 줄의 걸린 시간: 남긴 took 먼저, 없으면 앞의 내 말 시각부터(6시간 안만)', () => {
  const entries = [
    { id: 'm1', type: 'me', at: '2026-12-08T01:00:00.000Z' },
    { id: 'a1', type: 'ai', at: '2026-12-08T01:03:12.000Z' },
    { id: 'm2', type: 'me', at: '2026-12-08T02:00:00.000Z' },
    { id: 'a2', type: 'ai', at: '2026-12-08T02:00:05.000Z', took: 4200 },
    { id: 's', type: 'session', at: '2026-12-08T03:00:00.000Z' },
    { id: 'm3', type: 'me', at: '2026-12-08T03:00:00.000Z' },
    { id: 'e3', type: 'error', at: '2026-12-08T10:00:00.000Z' },
    { id: 'a4', type: 'ai' },
  ];
  assert.deepEqual(entryTook(entries), [0, 192_000, 0, 4200, 0, 0, 0, 0]);
  assert.deepEqual(entryTook([]), []);
});

test('기록 줄의 걸린 시간: 내 말 뒤 첫 답만 시각으로 세고, 스스로 이어 온 답·요약과 1초 안의 줄은 세지 않음', () => {
  const at = (hms) => `2026-12-08T${hms}Z`;
  // 내 말 00:00 → 답 00:01(took 60초) → 자동 답 02:30: 자동 답에 2시간 30분이 붙지 않음
  const entries = [
    { id: 'm1', type: 'me', at: at('00:00:00.000') },
    { id: 'a1', type: 'ai', at: at('00:00:01.000'), took: 60_000 },
    { id: 'a2', type: 'ai', auto: true, at: at('02:30:00.000') },
  ];
  assert.deepEqual(entryTook(entries), [0, 60_000, 0]);
  // 시각만 있는 첫 답을 쓰고 나면 뒤 답은 0, 자동·요약 줄은 건너뛰고 첫 일반 답이 셈
  assert.deepEqual(entryTook([
    { id: 'm', type: 'me', at: at('00:00:00.000') },
    { id: 'x', type: 'ai', summary: true, at: at('00:00:30.000') },
    { id: 'a', type: 'ai', at: at('00:01:00.000') },
    { id: 'b', type: 'ai', at: at('00:05:00.000') },
  ]), [0, 0, 60_000, 0]);
  // 예전 ACP 기록: 내 말과 답이 0~2ms 간격 → 시간 없음(작업 과정)
  assert.deepEqual(entryTook([{ id: 'm', type: 'me', at: at('00:00:00.000') }, { id: 'a', type: 'ai', at: at('00:00:00.001') }]), [0, 0]);
  assert.equal(doneLabel(entryTook([{ type: 'me', at: at('00:00:00.000') }, { type: 'ai', at: at('00:00:00.001') }])[1]), '작업 과정');
});

test('보기 방식은 이 Mac 에 한 값: 없거나 모르는 값이면 간단히', () => {
  const box = new Map();
  const storage = { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, v) };
  assert.equal(readAiView(storage), 'compact');
  writeAiView(storage, 'verbose');
  assert.equal(box.get(AI_VIEW_KEY), 'verbose');
  assert.equal(readAiView(storage), 'verbose');
  writeAiView(storage, 'nope');
  assert.equal(readAiView(storage), 'verbose');
  box.set(AI_VIEW_KEY, 'weird');
  assert.equal(readAiView(storage), 'compact');
  assert.equal(readAiView({ getItem() { throw new Error('막힘'); } }), 'compact');
  assert.equal(readAiView(null), 'compact');
});

test('진행이 끝나기 전에 남기는 줄의 took: 그 진행의 시작부터 지금까지, 다른 진행·진행 없음이면 없음', () => {
  let now = 1000;
  const live = new AiLive({ now: () => now, timers: { set: () => 0, clear: () => {} } });
  assert.deepEqual(live.tookOf('r1'), {});
  live.begin('r1', 's1');
  now = 1000 + 192_000;
  assert.deepEqual(live.tookOf('r1', 's1'), { took: 192_000 });
  assert.deepEqual(live.tookOf('r1'), { took: 192_000 });
  assert.deepEqual(live.tookOf('r1', 'other'), {});
  live.end('r1');
  assert.deepEqual(live.tookOf('r1', 's1'), {});
});

test('ACP 대화 기록 파일에도 took 을 남김(내 말과 답을 함께 남겨 시각으로는 셀 수 없음)', () => {
  const chats = new AgentChats(mkdtempSync(join(tmpdir(), 'chats-')));
  chats.append('k', { type: 'me', text: '고쳐 줘' });
  chats.append('k', { type: 'ai', text: '고쳤어요', took: 4321.6 });
  chats.append('k', { type: 'ai', text: '또', took: 0 });
  const rows = chats.read('k');
  assert.equal(rows[1].took, 4322);
  assert.equal('took' in rows[2], false);
});

test('지난 대화의 took: Claude 는 내 말부터 그 차례 마지막 메시지까지, Codex 는 차례의 끝난 시각으로', () => {
  const m = (type, uuid, content, s, extra = {}) => ({ type, uuid, message: { role: type, content }, parent_tool_use_id: null, timestamp: `2026-11-01T01:${s}.000Z`, ...extra });
  const claude = claudeHistory([
    m('user', 'u1', '고쳐 줘', '00:00'),
    m('assistant', 'a1', [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/w/a.js' } }], '00:02'),
    m('user', 'u2', [{ type: 'tool_result', tool_use_id: 't1', content: 'x' }], '01:10'),
    m('assistant', 'a2', [{ type: 'text', text: '고쳤어요.' }], '03:12'),
    m('user', 'u3', '고마워', '05:00'),
    m('assistant', 'a3', [{ type: 'text', text: '네' }], '05:00'),
  ]);
  assert.deepEqual(claude.map((e) => [e.type, e.took || 0]), [['me', 0], ['ai', 192_000], ['me', 0], ['ai', 0]]);
  const codex = codexHistory([
    { id: 'T1', status: 'completed', startedAt: 1700000000, completedAt: 1700000075, items: [
      { type: 'userMessage', id: 'i1', content: [{ type: 'text', text: '봐 줘' }] },
      { type: 'agentMessage', id: 'i2', text: '중간' },
      { type: 'userMessage', id: 'i3', content: [{ type: 'text', text: '이것도' }] },
      { type: 'agentMessage', id: 'i4', text: '끝' },
    ] },
    { id: 'T2', status: 'completed', startedAt: 1700000100, items: [{ type: 'userMessage', id: 'j1', content: [{ type: 'text', text: '또' }] }, { type: 'agentMessage', id: 'j2', text: '네' }] },
  ]);
  assert.deepEqual(codex.filter((e) => e.type === 'ai').map((e) => [e.text, e.took || 0]), [['중간', 0], ['끝', 75_000], ['네', 0]]);
});

test('지난 Claude 대화: 사람이 쓰지 않은 알림(백그라운드 끝남)은 앞 차례를 닫아, 이어지는 자동 답이 앞 차례의 시간을 늘리지 않음', () => {
  const m = (type, uuid, content, s) => ({ type, uuid, message: { role: type, content }, parent_tool_use_id: null, timestamp: `2026-11-01T01:${s}.000Z` });
  const rows = claudeHistory([
    m('user', 'u1', '빌드해 줘', '00:00'),
    m('assistant', 'a1', [{ type: 'text', text: '빌드를 시작했어요.' }], '01:00'),
    m('user', 'u2', '<task-notification>빌드 끝남</task-notification>', '21:00'),
    m('assistant', 'a2', [{ type: 'text', text: '빌드가 끝났어요.' }], '21:30'),
  ]);
  assert.deepEqual(rows.map((e) => [e.type, e.took || 0]), [['me', 0], ['ai', 60_000], ['ai', 30_000]]);
});

test('종류별 개수(runCounts): 끝난 일을 종류마다 처음 나온 순서로 세고, 거절은 승인 줄과 도구 줄을 한 번만', async () => {
  const { runCounts } = await import('../src/lib/aiParts.js');
  const parts = [tool('r1', 'read'), tool('r2', 'read'), tool('c1', 'command', 'error'), { id: 'd1', kind: 'diff', file: 'a.js', status: 'done' }, { id: 'ap', kind: 'approval', state: 'deny' }];
  const counts = runCounts(parts);
  assert.deepEqual(counts.kinds, [['read', 2], ['command', 1], ['edit', 1]]);
  assert.deepEqual([counts.error, counts.denied, counts.stopped], [1, 1, 0]);
});

test('영어 요약: 한 번 찾은 것은 "Searched code"·"Searched the web"(1 time 을 붙이지 않음), 여러 번은 횟수(최종 검토 N4)', () => {
  setLocale('en');
  try {
    assert.equal(runSummary([tool('s1', 'search')]).label, 'Searched code');
    assert.equal(runSummary([tool('s1', 'search'), tool('s2', 'search')]).label, 'Searched code 2 times');
    assert.equal(runSummary([tool('w1', 'web')]).label, 'Searched the web');
  } finally { setLocale('ko'); }
});

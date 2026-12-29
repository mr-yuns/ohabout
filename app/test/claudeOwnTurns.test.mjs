// Claude 가 스스로 시작한 차례(끊긴 백그라운드 작업의 알림·되풀이)와 내 말의 답을 가리는지: 실시간·지난 기록·답 위의 한 줄. 실제 AI 를 부르지 않아요.
// 메시지 모양은 실제 기록(Claude Code 2.1.352)을 본떴어요: 이어 연 세션은 끊긴 작업의 알림마다 num_turns 0 인 빈 result 를 내 말보다 먼저 보내요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { claudeSessionMessages, claudeTitleOf, claudeTurn, steerInput } from '../electron/ai/claude.mjs';
import { slimEntry } from '../electron/remoteAi.mjs';
import { claudeHistory, claudeRow, codexHistory, codexRow } from '../electron/soloSessions.mjs';
import { guardPrompt, unguardPrompt } from '../electron/aiCommands.mjs';
import { autoNote } from '../src/lib/aiTasks.js';
import { joinAuto } from '../src/lib/turnProgress.js';
import { stepLabel, toolStep } from '../electron/ai/toolSteps.mjs';
import { startLoop, tick } from './support/loopHarness.mjs';

const live = (name, opts, fn) => test(name, async () => { const s = startLoop(opts); try { await fn(s); } finally { s.done(); } });
const notice = (extra) => ({ type: 'result', subtype: 'success', is_error: false, num_turns: 0, result: '', queued_turn_count: 0, origin: { kind: 'task-notification' }, ...extra });
const said = (text) => ({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
const answers = (logs, scope) => logs.filter(([s, e]) => s === scope && e.type === 'ai').map(([, e]) => [e.text, e.auto === true]);

live('이어 연 세션이 끊긴 작업의 알림을 먼저 처리해도, 내 말의 답은 내 말 아래에 하나로 남음(홈·채널)', { crons: [] }, async ({ made, talk, say, orch, logs, state }) => {
  const key = await talk();
  await orch.chat(1, '첫 말');
  state.hold = true;
  for (const [scope, q, again] of [[key, made[0], () => say(key, '지금 뭐 해?')], [1, made[1], () => orch.chat(1, '지금 뭐 해?')]]) {
    logs.length = 0;
    const asked = again();
    for (let i = 0; i < 100 && q.prompts < 2; i += 1) await tick();
    q.emit(notice());
    q.emit(notice());
    await tick(60);
    assert.deepEqual(answers(logs, scope), [], '알림의 빈 result 는 내 말의 답이 아님');
    q.emit(said('작업 공간'));
    q.emit({ type: 'result', subtype: 'success', result: '작업 공간', num_turns: 1, queued_turn_count: 0, user_message_uuids: [q.last] });
    await asked;
    await tick(60);
    assert.deepEqual(answers(logs, scope), [['작업 공간', false]]);
  }
});

live('답을 기다리는 사이 되풀이가 먼저 돌아도(그 result 에는 출처가 없음) 내 답을 끝까지 기다림', {}, async ({ made, talk, say, logs, state }) => {
  const key = await talk();
  state.hold = true;
  logs.length = 0;
  const asked = say(key, '지금 뭐 해?');
  for (let i = 0; i < 100 && made[0].prompts < 2; i += 1) await tick();
  assert.equal(await made[0].fire(), 'ran');
  await tick(60);
  assert.deepEqual(answers(logs, key), []);
  await made[0].hook('UserPromptSubmit', { prompt: '지금 뭐 해?', source: 'sdk' });
  made[0].emit(said('내 답'));
  await made[0].finish();
  await asked;
  assert.equal(answers(logs, key).length, 1);
  assert.match(answers(logs, key)[0][0], /답/);
});

live('할 일 없이 끝난 알림 차례는 줄을 남기지 않고, 되풀이의 답은 되풀이로, 멈춘 작업의 답은 멈춤으로 적힘', {}, async ({ made, talk, orch, logs }) => {
  const key = await talk();
  logs.length = 0;
  made[0].emit(notice());
  made[0].emit({ type: 'user', message: { role: 'user', content: [] } });
  made[0].emit(notice());
  await tick(80);
  assert.deepEqual(answers(logs, key), []);
  assert.equal(await made[0].fire(), 'ran');
  for (let i = 0; i < 200 && !logs.some(([s, e]) => s === key && e.type === 'ai'); i += 1) await tick();
  await tick(80);
  const row = logs.find(([s, e]) => s === key && e.type === 'ai')[1];
  assert.deepEqual([row.text, row.auto, row.autoBy, row.autoTask], ['확인했어요', true, 'repeat', undefined]);
  logs.length = 0;
  const task = { task_id: 't1', tool_use_id: 'tool-1', description: '다 담당' };
  made[0].emit({ type: 'system', subtype: 'task_started', ...task, task_type: 'local_agent', is_backgrounded: true });
  made[0].emit({ type: 'system', subtype: 'task_notification', ...task, status: 'stopped', summary: '다 담당' });
  made[0].emit(said('멈췄네요'));
  made[0].emit({ type: 'result', subtype: 'success', result: '멈췄네요', num_turns: 1, queued_turn_count: 0, origin: { kind: 'task-notification' } });
  for (let i = 0; i < 200 && !logs.some(([s, e]) => s === key && e.type === 'ai'); i += 1) await tick();
  await tick(80);
  const cut = logs.find(([s, e]) => s === key && e.type === 'ai')[1];
  assert.deepEqual([cut.autoTask, cut.autoState, cut.autoBy], ['다 담당', 'stopped', undefined]);
  assert.match(autoNote(cut, orch.claudeLive.board(key)), /^‘다 담당’ 멈춤/);
});

live('"가"가 끝나 답하는 사이 "나"를 멈추면, 그 답에 "나 멈춤"이 붙지 않음', { crons: [] }, async ({ made, talk, logs }) => {
  const key = await talk();
  logs.length = 0;
  const q = made[0];
  const start = (id, title) => ({ type: 'system', subtype: 'task_started', task_id: id, tool_use_id: `tool-${id}`, description: title, task_type: 'local_agent', is_backgrounded: true });
  const end = (id, title, status) => ({ type: 'system', subtype: 'task_notification', task_id: id, tool_use_id: `tool-${id}`, status, summary: title });
  q.emit(start('a', '가 담당'));
  q.emit(start('b', '나 담당'));
  q.emit(end('a', '가 담당', 'completed'));
  q.emit(said('가 담당의 결과예요'));
  await tick(40);
  q.emit(end('b', '나 담당', 'stopped'));
  q.emit(notice({ num_turns: 1, result: '가 담당의 결과예요' }));
  await tick(80);
  assert.deepEqual(logs.filter(([s, e]) => s === key && e.type === 'ai').map(([, e]) => [e.text, e.autoTask, e.autoState || '']), [['가 담당의 결과예요', '가 담당', '']]);
});

live('상관없는 일이 도는 사이 동의를 거둬 되풀이가 끊겨도, 그 까닭이 한 줄 남음', {}, async ({ orch, logs }) => {
  await orch.chat(1, '되풀이 켜 줘');
  assert.equal(orch.claudeLive.repeats(1), 1);
  logs.length = 0;
  let go;
  const job = orch.enqueue(1, 'x', () => new Promise((r) => { go = r; }), { private: true });
  await tick();
  orch.withdraw({ grants: [], off: [{ provider: 'claude', scope: 'workspace', roomId: 1, version: 1 }] });
  await tick();
  go();
  await job;
  await tick(60);
  assert.deepEqual([logs.filter(([k]) => k === 1).length, orch.claudeLive.repeats(1)], [1, 0]);
});

live('동의를 거두면 그 동의로 하던 대화의 다음 요청 제안도 사라짐(열어 둔 세션이 이미 닫혔어도). 다른 채널의 것은 그대로', { crons: [] }, async ({ orch, made }) => {
  await orch.chat(1, '띄워 줘');
  const suggest = (q) => q.emit({ type: 'prompt_suggestion', suggestion: '백그라운드 작업 끝났는지 확인해 줘' });
  const shown = (scope) => orch.live.snapshot(scope)?.extra?.suggestion || '';
  suggest(made[0]);
  orch.live.setExtra(2, { suggestion: '닫힌 세션의 제안' });
  orch.live.setExtra(3, { suggestion: '다른 채널의 제안' });
  await tick(40);
  assert.ok(shown(1));
  orch.withdraw({ grants: [], off: [1, 2].map((roomId) => ({ provider: 'claude', scope: 'workspace', roomId, version: 1 })) });
  await tick(40);
  assert.deepEqual([shown(1), shown(2), shown(3)], ['', '', '다른 채널의 제안']);
});

test('한 번 도는 실행: 알림이 시작한 차례의 result 로는 입력을 닫지 않음', () => {
  const input = steerInput('부탁', { uuid: () => 'u1' });
  assert.equal(input.onResult(notice()), false, '내 말의 것이 아님');
  assert.equal(input.closed, false);
  input.see(said('답'));
  input.onResult({ type: 'result', user_message_uuids: ['u1'], queued_turn_count: 0 });
  assert.equal(input.closed, true);
});

test('답 위의 한 줄: 되풀이는 울린 때, 멈춤·실패는 그 상태. 폰에도 같은 칸을 보냄', () => {
  const at = new Date(2026, 11, 26, 9, 32, 20).toISOString();
  assert.equal(autoNote({ auto: true, autoBy: 'repeat', at, took: 8000 }), '되풀이 · 오전 9:32');
  assert.equal(autoNote({ auto: true, autoBy: 'repeat' }), '되풀이');
  assert.equal(autoNote({ auto: true, autoTask: '점검', autoState: 'failed' }), '‘점검’ 실패');
  const row = slimEntry({ id: 'x', type: 'ai', auto: true, autoBy: 'repeat', text: '답' });
  assert.deepEqual([row.auto, row.autoBy], [true, 'repeat']);
  assert.equal(slimEntry({ id: 'x', type: 'ai', auto: true, autoTask: '점검', autoState: 'stopped', text: '답' }).autoState, 'stopped');
  assert.equal('autoState' in slimEntry({ id: 'x', type: 'ai', auto: true, autoState: '이상한 값', text: '답' }), false);
});

test('되풀이의 답은 앞의 중간 안내에 합치지 않음(백그라운드 작업이 끝나 이어 답한 것만 합침)', () => {
  const before = { id: 'a', type: 'ai', text: '끝나면 알려 드릴게요', parts: [{ id: 't', kind: 'tool', group: 'agent', status: 'done', task: { id: 'k', state: 'running' } }] };
  const after = { id: 'b', type: 'ai', auto: true, text: '끝났어요', parts: [] };
  assert.equal(joinAuto([before, after]).length, 1);
  assert.equal(joinAuto([before, { ...after, autoBy: 'repeat' }]).length, 2);
});

// ---------- 앱을 껐다 켠 뒤: 진짜 SDK 가 읽어 주는 기록

/** 본뜬 기록 파일을 두고 진짜 getSessionMessages 로 읽음 */
async function readBack(lines) {
  const config = mkdtempSync(join(tmpdir(), 'claude-config-'));
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'claude-work-')));
  const id = randomUUID();
  const dir = join(config, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  mkdirSync(dir, { recursive: true });
  let parentUuid = null;
  writeFileSync(join(dir, `${id}.jsonl`), lines.map((line) => {
    const row = { parentUuid, isSidechain: false, userType: 'external', cwd, sessionId: id, version: '2.1.352', uuid: randomUUID(), ...line };
    parentUuid = row.uuid;
    return JSON.stringify(row);
  }).join('\n') + '\n');
  const was = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = config;
  try { return await claudeSessionMessages(id, cwd); } finally { if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = was; }
}
const at = (min, sec = 0) => new Date(Date.UTC(2026, 11, 26, 0, min, sec)).toISOString();
const mine = (min, content, extra = {}) => ({ type: 'user', timestamp: at(min), message: { role: 'user', content }, ...extra });
const reply = (min, content, model = 'claude-haiku-5-5') => ({ type: 'assistant', timestamp: at(min, 8), message: { id: `m${min}`, role: 'assistant', model, content: typeof content === 'string' ? [{ type: 'text', text: content }] : content } });

test('껐다 켠 뒤에도 되풀이의 답은 저마다 따로 보이고, 앱이 붙인 줄과 Claude 의 안쪽 글은 보이지 않음', async () => {
  const loop = '/loop 5m 지금 시각을 한 줄로 알려 줘';
  const fired = (min) => mine(min, '지금 시각을 한 줄로 알려 줘', { isMeta: true, wakeupSource: 'schedule_wakeup', wakeupText: '지금 시각을 한 줄로 알려 줘' });
  const messages = await readBack([
    mine(24, guardPrompt(loop)), reply(24, '9:24'), fired(29), reply(29, '9:29'), fired(34), reply(34, '9:34'),
    reply(35, 'No response requested.', '<synthetic>'),
  ]);
  const rows = claudeHistory(messages);
  assert.deepEqual(rows.map((e) => [e.type, e.text, e.autoBy || '', e.took || 0]), [
    ['me', loop, '', 0], ['ai', '9:24', '', 8000], ['ai', '9:29', 'repeat', 8000], ['ai', '9:34', 'repeat', 8000],
  ]);
  assert.match(autoNote(rows[2]), /^되풀이 · /);
});

test('지난 기록: 내 차례가 도는 가운데 끼어든 작업 알림은 내 말의 답을 나누거나 까닭을 달지 않음', async () => {
  const tool = (id, name, input) => reply(1, [{ type: 'tool_use', id, name, input }]);
  const got = (id) => mine(1, [{ type: 'tool_result', tool_use_id: id, content: 'ok' }]);
  const note = '<task-notification>\n<task-id>a1</task-id>\n<tool-use-id>tool-1</tool-use-id>\n<status>completed</status>\n<summary>done</summary>\n</task-notification>';
  const messages = await readBack([
    mine(1, '서버를 켜고 화면을 고쳐 줘'),
    tool('tool-1', 'Bash', { command: 'sleep 9', description: '서버 켜기', run_in_background: true }), got('tool-1'),
    tool('tool-2', 'Read', { file_path: '/tmp/a.js' }), got('tool-2'),
    { type: 'attachment', timestamp: at(2), attachment: { type: 'queued_command', prompt: note, commandMode: 'task-notification', origin: { kind: 'task-notification' } } },
    reply(2, '화면을 고쳤어요.'),
  ]);
  const last = joinAuto(claudeHistory(messages)).at(-1);
  assert.deepEqual([last.type, last.auto === true, last.autoTask], ['ai', false, undefined]);
  assert.match(last.text, /화면을 고쳤어요/);
});

test('지난 기록: 백그라운드 작업이 끝나 온 답에도 그 이름과 멈춤을 적음', () => {
  const note = (status) => `<task-notification>\n<task-id>a1</task-id>\n<tool-use-id>tool-1</tool-use-id>\n<status>${status}</status>\n<summary>Agent "다 담당" was stopped</summary>\n</task-notification>`;
  const history = (status) => claudeHistory([
    { ...mine(1, '맡겨 줘'), uuid: 'u1' },
    { ...reply(1, [{ type: 'tool_use', id: 'tool-1', name: 'Agent', input: { description: '다 담당', prompt: '일' } }]), uuid: 'a1' },
    { ...mine(1, [{ type: 'tool_result', tool_use_id: 'tool-1', content: 'ok' }]), uuid: 'r1' },
    { ...reply(1, '맡겼어요'), uuid: 'a2' }, { ...mine(3, note(status)), uuid: 'n1' }, { ...reply(3, '확인했어요'), uuid: 'a3' },
  ]).at(-1);
  assert.deepEqual([history('killed').autoTask, history('killed').autoState], ['다 담당', 'stopped']);
  assert.deepEqual([history('completed').auto, history('completed').autoState], [true, undefined]);
});

test('지난 기록: 이어 돌린 보조 에이전트의 답에도 처음 맡긴 이름을 적음(알림에는 그 작업의 번호만 같음)', () => {
  const note = (id, tool, summary) => `<task-notification>\n<task-id>${id}</task-id>\n${tool ? `<tool-use-id>${tool}</tool-use-id>\n` : ''}<status>completed</status>\n<summary>${summary}</summary>\n<result>됐어요</result>\n</task-notification>`;
  const names = (rows) => claudeHistory(rows).filter((e) => e.type === 'ai' && e.auto).map((e) => e.autoTask);
  const ask = [
    { ...mine(1, '맡겨 줘'), uuid: 'u1' },
    { ...reply(1, [{ type: 'tool_use', id: 'tool-1', name: 'Agent', input: { description: '가 담당', prompt: '일' } }]), uuid: 'a1' },
    { ...mine(1, [{ type: 'tool_result', tool_use_id: 'tool-1', content: 'Async agent launched successfully.\nagentId: ab12cd (internal ID)' }]), uuid: 'r1' },
    { ...reply(1, '맡겼어요'), uuid: 'a2' },
  ];
  const again = [
    { ...mine(3, '이어서 시켜 줘'), uuid: 'u2' },
    { ...reply(3, [{ type: 'tool_use', id: 'tool-2', name: 'SendMessage', input: { to: 'ab12cd', summary: '더 봐 줘', message: '더' } }]), uuid: 'a4' },
    { ...mine(3, [{ type: 'tool_result', tool_use_id: 'tool-2', content: '{"success":true}' }]), uuid: 'r2' },
    { ...reply(3, '시켰어요'), uuid: 'a5' },
  ];
  const first = [{ ...mine(2, note('ab12cd', 'tool-1', 'Agent "가 담당" finished')), uuid: 'n1' }, { ...reply(2, '확인했어요'), uuid: 'a3' }];
  for (const tool of ['tool-2', '']) {
    const second = [{ ...mine(4, note('ab12cd', tool, 'Agent "더 봐 줘" finished')), uuid: 'n2' }, { ...reply(4, '또 확인했어요'), uuid: 'a6' }];
    assert.deepEqual(names([...ask, ...first, ...again, ...second]), ['가 담당', '가 담당']);
    assert.deepEqual(names([...ask, ...again, ...second]), ['가 담당'], '첫 알림이 없어도(앞에서 돌던 것) 띄운 결과의 번호로 앎');
  }
  // 요약하고 이어 가 앞부분이 기록에 없으면 알림에 적힌 이름으로
  const late = (summary) => names([{ ...mine(4, note('zz9', '', summary)), uuid: 'n3' }, { ...reply(4, '확인'), uuid: 'a7' }]);
  assert.deepEqual(late('Agent "나 &lt;담당&gt;" finished'), ['나 <담당>']);
  assert.deepEqual(late('Background command "Sleep 300" completed (exit code 0)'), ['Sleep 300']);
  assert.deepEqual(late('Agent "나 담당" failed: Tool "Bash" not allowed'), ['나 담당'], '실패한 까닭은 이름이 아님');
  assert.deepEqual(late('Agent "say "hi" now" was stopped'), ['say "hi" now'], '이름 안의 따옴표');
  assert.deepEqual(late('Agent "가 담당" paused by "limit" rule'), ['가 담당'], '모르는 상태 말');
  assert.deepEqual(late('작업이 끝났어요'), [undefined], '이름을 모르면 지어내지 않음');
});

test('앱이 AI 에게 덧붙인 줄은 작업 이름·Codex 기록에도 보이지 않고, 사람이 쓴 글은 그대로임', () => {
  const sent = guardPrompt('/loop 5m 알려 줘');
  assert.equal(unguardPrompt(sent), '/loop 5m 알려 줘');
  assert.equal(unguardPrompt('  들여 쓴 글'), '  들여 쓴 글');
  const flat = sent.replace(/\s+/g, ' ');
  assert.equal(claudeRow({ sessionId: 's', summary: flat, firstPrompt: flat }).name, '/loop 5m 알려 줘');
  assert.equal(claudeTitleOf({ summary: flat, firstPrompt: sent.replace('\n', ' ') }), '');
  assert.equal(codexRow({ id: 't', preview: sent }).name, '/loop 5m 알려 줘');
  const [row] = codexHistory([{ id: 't1', items: [{ id: 'i1', type: 'userMessage', content: [{ type: 'text', text: sent }] }] }]);
  assert.equal(row.text, '/loop 5m 알려 줘');
});

test('안쪽 도구의 이름 대신 하는 일을 보임(이름표가 없던 때의 기록도)', () => {
  assert.deepEqual(toolStep('ToolSearch', { query: 'select:CronCreate' }), ['도구 찾기', '', 'other']);
  assert.deepEqual(toolStep('CronCreate', { prompt: '배포 확인' }), ['되풀이 켜기', '배포 확인', 'other']);
  assert.equal(stepLabel({ label: 'CronDelete', tool: 'CronDelete' }), '되풀이 끄기');
  assert.equal(stepLabel({ label: 'Skill', tool: 'Skill' }), 'Skill');
});

test('보조 에이전트 칸의 한 줄: 영어로 온 도구 설명은 쓰지 않고(쓴 양만 받음), 진행 요약은 그대로 보임', () => {
  const turn = claudeTurn({ mode: 'chat' });
  turn.handle({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tool-1', name: 'Agent', input: { description: '가 담당', prompt: '기다리기', subagent_type: 'general-purpose' } }] } });
  const step = () => turn.feed.parts().find((p) => p.kind === 'tool');
  const progress = (extra) => turn.handle({ type: 'system', subtype: 'task_progress', task_id: 'a', tool_use_id: 'tool-1', description: 'Running Sleep 50 seconds', last_tool_name: 'Bash', usage: { total_tokens: 900, tool_uses: 1, duration_ms: 4000 }, ...extra });
  progress();
  assert.deepEqual([step().note, step().stats], [undefined, { tokens: 900, tools: 1, ms: 4000 }]);
  progress({ summary: '두 번째를 기다리는 중' });
  assert.equal(step().note, '두 번째를 기다리는 중');
});

test('껐다 켠 뒤: 보조 에이전트의 보고와 다른 세션·Claude 가 만든 줄은 내 말풍선이 아님. 보고는 "‘이름’ 끝남"의 답으로, 결과는 맡긴 줄에', async () => {
  const inner = 'Another Claude session sent a message:\n<agent-message from="a1b2">[Subagent hand-back] The text below is /Users/me/secret</agent-message>';
  const back = (min, tool) => mine(min, inner, { isMeta: true, origin: { kind: 'peer', from: 'a1b2', handback: true, handbackReportText: '점검 결과: 이상 없음', ...(tool ? { handbackToolUseId: tool } : {}), senderTaskId: 'a1b2' } });
  const ask = [
    mine(1, '문서를 점검시켜 줘'),
    reply(1, [{ type: 'tool_use', id: 'tool-1', name: 'Agent', input: { description: '문서 점검', prompt: '일', run_in_background: true } }]),
    mine(1, [{ type: 'tool_result', tool_use_id: 'tool-1', content: 'Async agent launched successfully.\nagentId: a1b2 (internal ID)' }]),
    reply(1, '맡겼어요'),
  ];
  const rows = claudeHistory(await readBack([...ask, back(3, 'tool-1'), reply(3, '이상 없대요'), back(5, ''), reply(5, '다시 봐도 없대요')]));
  assert.deepEqual(rows.map((e) => [e.type, e.text, e.autoTask]), [['me', '문서를 점검시켜 줘', undefined], ['ai', '맡겼어요', undefined], ['ai', '이상 없대요', '문서 점검'], ['ai', '다시 봐도 없대요', '문서 점검']]);
  assert.doesNotMatch(JSON.stringify(rows), /Another Claude|hand-back|secret/);
  assert.equal(autoNote(rows[2]), '‘문서 점검’ 끝남');
  assert.match(JSON.stringify(rows[1].parts), /점검 결과: 이상 없음/);
  // 사람이 쓰지 않은 다른 줄: 말풍선도, 틀린 까닭도 만들지 않음. 사람이 보낸 것(음성·이어 둔 메신저)은 그대로
  const from = (origin, extra = {}) => mine(6, '안쪽 글', { isMeta: true, origin, ...extra });
  for (const origin of [{ kind: 'peer', from: 'uds:/tmp/x' }, { kind: 'peer', from: 'a9', senderTaskId: 'a9' }, { kind: 'observer', from: 'o', senderTaskId: 'o1' }]) {
    const out = claudeHistory(await readBack([...ask, from(origin), reply(6, '봤어요')]));
    assert.deepEqual(out.map((e) => [e.type, e.text, e.auto]), [['me', '문서를 점검시켜 줘', undefined], ['ai', '맡겼어요', undefined], ['ai', '봤어요', undefined]], origin.kind);
  }
  for (const kind of ['auto-continuation', 'coordinator']) assert.equal(claudeHistory([{ type: 'user', uuid: 'x', origin: { kind }, message: { content: '안쪽 글' } }]).length, 0);
  assert.equal(claudeHistory([{ type: 'user', uuid: 'x', is_meta: true, message: { content: '안쪽 글' } }]).length, 0);
  for (const kind of ['channel', 'voice-call', 'slack-ping']) assert.equal(claudeHistory(await readBack([from({ kind, server: 's' })])).at(-1)?.type, 'me', kind);
});

live('로그아웃으로 멈춘 백그라운드 작업도 이름이 남아 다시 로그인하면 지난 대화에 멈춤으로 보임(되풀이는 빼고)', { crons: [] }, async ({ made, talk, orch, store }) => {
  const key = await talk({});
  made[0].emit({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'b1', task_type: 'local_bash', description: 'sleep 300' }] });
  for (let i = 0; i < 100 && !orch.claudeLive.board(key).some((x) => x.id === 'b1'); i += 1) await new Promise((r) => { setTimeout(r, 10); });
  orch.setUser(null);
  assert.deepEqual(store.get(key).stops?.map((x) => x.title), ['sleep 300']);
  assert.equal(made[0].closed, true);
});

// 작은 것 9: 닫히는 동안에도, 되감은 뒤에도 목록에 옛 상태가 남지 않게
live('되감기: 옛 세션을 닫는 즉시 백그라운드 수가 사라지고, 없앤 답의 새 답변 점도 플랫폼을 다시 읽기 전에 지움', { crons: [] }, async ({ made, talk, orch, store }) => {
  const key = await talk({});
  const log = orch.solo.logs.readLog(key), first = log.find((e) => e.type === 'me'), reply = log.find((e) => e.type === 'ai');
  assert.equal(store.get(key).unreadReply, reply.id);
  made[0].emit({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'b1', task_type: 'local_bash', description: 'sleep 300' }] });
  for (let i = 0; i < 100 && !orch.live.extra(key).tasks?.length; i += 1) await new Promise((r) => { setTimeout(r, 10); });
  orch.sessionApi.claudeMessages = async () => [{ uuid: reply.rewind.ref }];
  const seen = [];
  orch.on('soloList', (d) => seen.push([d?.cached === true, !!store.get(key).unreadReply]));
  const q = made[0], close = q.close; // Claude Code 는 닫으라고 한 뒤 2~3초에 걸쳐 끝나요
  let asked = false;
  q.close = () => { asked = true; };
  const going = orch.rewind(key, first.id);
  for (let i = 0; i < 100 && !asked; i += 1) await new Promise((r) => { setTimeout(r, 5); });
  assert.deepEqual([orch.live.extra(key).tasks || [], seen], [[], [[true, true]]], '끝나기를 기다리는 동안');
  close();
  await going;
  assert.deepEqual([store.get(key).unreadReply, store.get(key).unreadDigest], [undefined, undefined]);
  assert.ok(seen.some(([, unread]) => !unread) && seen.every(([cached]) => cached), '읽어 둔 목록으로 바로 다시 그리고, 플랫폼 목록을 기다리지 않음');
});

live('보조 에이전트를 멈추면 그 안의 명령이 아니라 맡긴 일의 이름이, [모두 멈추기]면 답마다 저마다의 이름이 적힘(S2A-92)', { crons: [] }, async ({ made, talk, logs }) => {
  const key = await talk();
  const q = made[0];
  const names = () => logs.filter(([s, e]) => s === key && e.type === 'ai').map(([, e]) => [e.autoTask, e.autoState]);
  const start = (id, title, extra) => q.emit({ type: 'system', subtype: 'task_started', task_id: id, tool_use_id: `tool-${id}`, description: title, task_type: 'local_agent', is_backgrounded: true, ...extra });
  const stopped = (id) => q.emit({ type: 'system', subtype: 'task_notification', task_id: id, status: 'stopped', summary: '' });
  const reply = async (text) => { const n = names().length; q.emit(said(text)); q.emit(notice({ num_turns: 1, result: text })); for (let i = 0; i < 200 && names().length === n; i += 1) await tick(); await tick(60); };
  // 안에서 돌린 명령: 부모 번호로 알려 주는 것과, 에이전트의 단계에만 보이는 것
  for (const [n, inner] of [[1, { parent_task_id: 'a1' }], [2, {}]]) {
    logs.length = 0;
    start(`a${n}`, `sleep 18${n} 백그라운드 실행`);
    q.emit({ type: 'assistant', parent_tool_use_id: `tool-a${n}`, message: { content: [{ type: 'tool_use', id: `tool-c${n}`, name: 'Bash', input: { command: `sleep 18${n}` } }] } });
    start(`c${n}`, `Sleep for 18${n} seconds`, { task_type: 'local_bash', ...inner });
    stopped(`a${n}`);
    await tick(10);
    stopped(`c${n}`);
    await tick(10);
    await reply('멈췄어요');
    assert.deepEqual(names(), [[`sleep 18${n} 백그라운드 실행`, 'stopped']]);
  }
  logs.length = 0;
  for (const id of ['x', 'y', 'z']) start(id, `${id} 담당`);
  for (const id of ['x', 'y', 'z']) { stopped(id); await tick(10); }
  await reply('하나 멈췄어요');
  await reply('또 멈췄어요');
  assert.deepEqual(names(), [['x 담당', 'stopped'], ['y 담당', 'stopped']]);
});

test('다른 차례가 받아 간 끝남은 뒤의 답에 이름을 붙이지 않고, 확실하지 않으면 이름을 비워 둠', async (t) => {
  const real = Date.now;
  let skew = 0;
  Date.now = () => real() + skew;
  t.after(() => { Date.now = real; });
  // later: 그 끝남에서 다음 일까지 지난 시간(ms)
  const scene = (name, fn) => t.test(name, async () => {
    const s = startLoop({ crons: [] });
    try {
      const { made, talk, say, orch, logs, state } = s;
      for (const room of [false, true]) {
        const scope = room ? 1 : await talk();
        if (room) await orch.chat(1, '첫 말');
        const q = made.at(-1);
        logs.length = 0;
        const later = async (ms) => { skew += ms; await tick(10); };
        const start = (id) => q.emit({ type: 'system', subtype: 'task_started', task_id: id, tool_use_id: `tool-${id}`, description: `${id} 담당`, task_type: 'local_agent', is_backgrounded: true });
        const end = async (id) => { q.emit({ type: 'system', subtype: 'task_notification', task_id: id, tool_use_id: `tool-${id}`, status: 'completed', summary: '' }); await tick(10); };
        const names = () => logs.filter(([x, e]) => x === scope && e.type === 'ai' && e.auto === true).map(([, e]) => e.autoTask);
        const reply = async (text) => { const n = names().length; q.emit(said(text)); q.emit(notice({ num_turns: 1, result: text })); for (let i = 0; i < 200 && names().length === n; i += 1) await tick(); await tick(60); };
        const mine = async (during) => { // 내 말의 차례가 도는 사이에 일어나는 일
          state.hold = true;
          const n = q.prompts, asked = room ? orch.chat(1, '어떻게 됐어?') : say(scope, '어떻게 됐어?');
          for (let i = 0; i < 100 && q.prompts === n; i += 1) await tick();
          await during?.();
          q.emit(said('봤어요'));
          await q.finish();
          await asked;
          state.hold = false;
        };
        for (const id of ['가', '나', '다']) start(id);
        assert.deepEqual(await fn({ q, end, later, reply, mine, names, empty: async () => { q.emit(notice()); await tick(10); } }), [], room ? '채널' : '홈');
      }
    } finally { s.done(); }
  });
  const wants = (names, list) => (JSON.stringify(names()) === JSON.stringify(list) ? [] : [names(), list]);
  for (const gap of [0, 1500]) await scene(`"가"가 할 말 없이 지나가고 ${gap}ms 뒤 "나"`, async (x) => { await x.end('가'); await x.empty(); await x.later(gap); await x.end('나'); await x.reply('나의 결과'); return wants(x.names, ['나 담당']); });
  await scene('"가"가 끝난 뒤에 보낸 내 말의 답이 함께 받아 가고 "나"', async (x) => { await x.end('가'); await x.mine(); await x.end('나'); await x.reply('나의 결과'); return wants(x.names, ['나 담당']); });
  await scene('내 말의 차례 중에 "가"가 끝나고 곧 "나": 어느 것인지 몰라 비움', async (x) => { await x.mine(() => x.end('가')); await x.end('나'); await x.reply('결과'); return wants(x.names, [undefined]); });
  await scene('내 말의 차례 중에 "가"가 끝나고 한참 뒤 "나"', async (x) => { await x.mine(() => x.end('가')); await x.later(8000); await x.end('나'); await x.reply('나의 결과'); return wants(x.names, ['나 담당']); });
  await scene('내 말의 차례 중에 끝난 "가"에 바로 이어 스스로 답함', async (x) => { await x.mine(() => x.end('가')); await x.reply('가의 결과'); await x.end('나'); await x.reply('나의 결과'); return wants(x.names, ['가 담당', '나 담당']); });
  await scene('이미 이름을 쓴 작업뿐이면 비움', async (x) => { await x.end('가'); await x.reply('가의 결과'); await x.later(8000); await x.reply('덧붙이면'); return wants(x.names, ['가 담당', undefined]); });
});

live('작업 공간을 끝내거나 새 세션으로 시작하면 앞 작업의 다음 요청 제안이 지워짐. 세션이 쉬다 먼저 닫혔어도 같음(S2A-93)', { crons: [], desk: true }, async ({ made, orch, openDesk }) => {
  const suggestion = () => orch.live.extra(1).suggestion;
  const leave = { '새 세션': () => orch.newSession(1, 'claude'), 끝내기: async () => assert.equal((await orch.closeWorkspace(1, { confirm: async () => true })).closed, true) };
  for (const idle of [false, true]) {
    for (const [name, go] of Object.entries(leave)) {
      if (!orch.workspaces.has(1)) await openDesk();
      await orch.chat(1, '정리해 줘');
      made.at(-1).emit({ type: 'prompt_suggestion', suggestion: 'narrow-test.txt 지워줘' });
      await tick(40);
      assert.equal(suggestion(), 'narrow-test.txt 지워줘', name);
      if (idle) { orch.claudeLive.close(1, 'idle'); await tick(40); assert.equal(suggestion(), 'narrow-test.txt 지워줘', '쉬다 닫힌 세션은 이어지므로 제안도 남음'); }
      await go();
      assert.equal(suggestion(), undefined, `${name}${idle ? '(쉬던 세션)' : ''}`);
    }
  }
});

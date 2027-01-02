// 보조 에이전트 상세(설계 agent-activity P4): Claude 보조 에이전트 기록 읽기(가짜 설정 폴더), 경로 거절, 큰 파일 끝만 읽기,
// 돌고 있는 에이전트, Codex 자식 대화(가짜 app-server), 오케스트레이터의 agentLog 와 폰으로 보내는 줄이기(task.log).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { projectDirName } from '../electron/sessionFiles.mjs';
import { agentFromEntries, claudeAgentDir, claudeAgentSpot, codexAgentEntries, codexAgentFromTurns, compactIds, pendingTools, readAgentLines, readClaudeAgent, resetAgentLogCache } from '../electron/ai/agentLog.mjs';
import { slimAgentLog } from '../electron/remoteAi.mjs';

const SID = '11111111-2222-4333-8444-555555555555';
const line = (o) => JSON.stringify(o);
const user = (uuid, content, extra = {}) => line({ type: 'user', uuid, timestamp: '2026-12-20T01:00:00.000Z', isSidechain: true, agentId: 'a1b2c3', message: { role: 'user', content }, ...extra });
const assistant = (uuid, content) => line({ type: 'assistant', uuid, timestamp: '2026-12-20T01:00:01.000Z', isSidechain: true, agentId: 'a1b2c3', message: { role: 'assistant', content } });

function fakeConfig({ agentLines, meta = { agentType: 'Explore', description: '폰 화면 점검', toolUseId: 'toolu_parent1', model: 'claude-x', finished: true } } = {}) {
  resetAgentLogCache();
  const home = mkdtempSync(join(tmpdir(), 'agent-log-'));
  const cwd = join(home, 'work', 'shop');
  mkdirSync(cwd, { recursive: true });
  const configDir = join(home, 'claude');
  const dir = join(configDir, 'projects', projectDirName(cwd));
  const sub = join(dir, SID, 'subagents');
  mkdirSync(sub, { recursive: true });
  writeFileSync(join(dir, `${SID}.jsonl`), '');
  const lines = agentLines || [
    line({ type: 'attachment', uuid: 'x0', attachment: { type: 'skill_listing' } }),
    user('u1', '화면 문구를 모두 찾아 정리해 줘'),
    line({ type: 'api-request-blob', uuid: 'x1', message: { content: [{ type: 'text', text: '보내지 않을 요청 원문' }] } }),
    assistant('a1', [{ type: 'thinking', thinking: '어디부터 볼까' }, { type: 'tool_use', id: 'toolu_r1', name: 'Read', input: { file_path: join(cwd, 'a.txt') } }]),
    user('u2', [{ type: 'tool_result', tool_use_id: 'toolu_r1', content: 'old' }]),
    assistant('a2', [{ type: 'tool_use', id: 'toolu_e1', name: 'Edit', input: { file_path: join(cwd, 'a.txt'), old_string: 'old', new_string: 'new' } }]),
    user('u3', [{ type: 'tool_result', tool_use_id: 'toolu_e1', content: 'ok' }], { toolUseResult: { filePath: join(cwd, 'a.txt'), structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-old', '+new'] }] } }),
    line({ type: 'data-flow-records', uuid: 'x2' }),
    assistant('a3', [{ type: 'text', text: '문구 3곳을 고쳤어요.' }]),
  ];
  writeFileSync(join(sub, 'agent-a1b2c3.jsonl'), `${lines.join('\n')}\n`);
  if (meta) writeFileSync(join(sub, 'agent-a1b2c3.meta.json'), JSON.stringify(meta));
  return { home, cwd, configDir, sub, done: () => rmSync(home, { recursive: true, force: true }) };
}

test('Claude 보조 에이전트 기록: 받은 지시·생각·도구·고친 파일·결과를 메인 대화와 같은 조각 모양으로, 요청 원문 같은 줄은 버림', () => {
  const f = fakeConfig();
  try {
    const r = readClaudeAgent({ configDir: f.configDir, cwd: f.cwd, sessionId: SID, agentId: 'a1b2c3' });
    assert.equal(r.prompt, '화면 문구를 모두 찾아 정리해 줘');
    assert.equal(r.result, '문구 3곳을 고쳤어요.');
    assert.deepEqual([r.agentType, r.title, r.model, r.finished], ['Explore', '폰 화면 점검', 'claude-x', true]);
    assert.deepEqual(r.items.map((p) => p.kind), ['thinking', 'tool', 'diff']);
    assert.equal(r.items[1].id, 'toolu_r1');
    assert.equal(r.items[1].status, 'done');
    assert.deepEqual([r.items[2].file, r.items[2].added, r.items[2].removed], ['a.txt', 1, 1]);
    assert.doesNotMatch(JSON.stringify(r), /보내지 않을 요청 원문/);
    assert.match(r.rev, /^\d+:\d+$/);
    // 도구 호출 번호로도 같은 에이전트를 찾고, 같은 판이면 다시 읽지 않아요
    assert.equal(claudeAgentSpot({ configDir: f.configDir, cwd: f.cwd, sessionId: SID, toolUseId: 'toolu_parent1' }).agentId, 'a1b2c3');
    assert.deepEqual(readClaudeAgent({ configDir: f.configDir, cwd: f.cwd, sessionId: SID, agentId: 'a1b2c3', rev: r.rev }), { same: true, rev: r.rev });
    // 폴더가 달라도(작업 사본에서 돈 차례) 같은 세션 번호를 찾아요
    assert.ok(claudeAgentDir({ configDir: f.configDir, cwd: '/somewhere/else', sessionId: SID }));
  } finally { f.done(); }
});

test('경로 거절: 세션 번호·에이전트 번호 모양, 링크로 된 기록 폴더·파일, 없는 파일은 읽지 않음', () => {
  const f = fakeConfig();
  try {
    assert.equal(claudeAgentDir({ configDir: f.configDir, cwd: f.cwd, sessionId: '../x' }), '');
    assert.equal(claudeAgentDir({ configDir: 'relative', cwd: f.cwd, sessionId: SID }), '');
    assert.equal(claudeAgentSpot({ configDir: f.configDir, cwd: f.cwd, sessionId: SID, agentId: '../../etc/passwd' }), null);
    assert.equal(claudeAgentSpot({ configDir: f.configDir, cwd: f.cwd, sessionId: SID, agentId: 'nope' }), null);
    // 에이전트 파일이 링크면 읽지 않아요
    const outside = join(f.home, 'outside.jsonl');
    writeFileSync(outside, user('u1', '밖의 글'));
    symlinkSync(outside, join(f.sub, 'agent-linked.jsonl'));
    assert.equal(claudeAgentSpot({ configDir: f.configDir, cwd: f.cwd, sessionId: SID, agentId: 'linked' }), null);
    // 기록 폴더(subagents)가 링크면 그 세션은 읽지 않아요
    const g = fakeConfig();
    try {
      const real = join(g.home, 'elsewhere');
      mkdirSync(real);
      rmSync(g.sub, { recursive: true });
      symlinkSync(real, g.sub);
      assert.equal(claudeAgentDir({ configDir: g.configDir, cwd: g.cwd, sessionId: SID }), '');
      assert.equal(readClaudeAgent({ configDir: g.configDir, cwd: g.cwd, sessionId: SID, agentId: 'a1b2c3' }), null);
    } finally { g.done(); }
  } finally { f.done(); }
});

test('큰 기록은 끝쪽만 읽고(cut) 받은 지시는 앞쪽에서 따로 찾음', () => {
  const filler = Array.from({ length: 400 }, (_, i) => assistant(`f${i}`, [{ type: 'tool_use', id: `toolu_f${i}`, name: 'Grep', input: { pattern: `찾기${i}`.padEnd(200, 'x') } }]));
  const f = fakeConfig({ agentLines: [user('u1', '처음 받은 지시'), ...filler, assistant('end', [{ type: 'text', text: '끝' }])] });
  try {
    const read = readAgentLines(join(f.sub, 'agent-a1b2c3.jsonl'), { tail: 8000, head: 4000 });
    assert.equal(read.cut, true);
    assert.equal(read.messages[0].message.content, '처음 받은 지시');
    assert.ok(read.messages.length < 60, '끝쪽만');
    const r = agentFromEntries([{ type: 'me', text: '처음' }, { type: 'ai', parts: Array.from({ length: 300 }, (_, i) => ({ id: `t${i}`, kind: 'tool', tool: 'Grep', status: 'done' })) }], { max: 240 });
    assert.equal(r.items.length, 240);
    assert.equal(r.more, true);
    assert.equal(r.items.at(-1).id, 't299', '새것부터 남김');
  } finally { f.done(); }
});

test('다시 읽기: 늘어난 줄만 붙이고, 쓰는 중인 줄은 다 써야 넣고, 파일이 줄거나 바뀌면 처음부터, 끝쪽만 남김', () => {
  const f = fakeConfig({ agentLines: [user('u1', '처음 지시'), assistant('a1', [{ type: 'text', text: '하나' }])] });
  try {
    const file = join(f.sub, 'agent-a1b2c3.jsonl');
    const one = readAgentLines(file, { tail: 4000, head: 2000 });
    assert.equal(one.messages.length, 2);
    appendFileSync(file, `${assistant('a2', [{ type: 'text', text: '둘' }])}\n${assistant('a3', [{ type: 'text', text: '셋' }]).slice(0, 30)}`);
    const two = readAgentLines(file, { tail: 4000, head: 2000 });
    assert.deepEqual(two.messages.map((m) => m.uuid), ['u1', 'a1', 'a2'], '쓰는 중인 줄은 아직 넣지 않음');
    appendFileSync(file, `${assistant('a3', [{ type: 'text', text: '셋' }]).slice(30)}\n`);
    assert.deepEqual(readAgentLines(file, { tail: 4000, head: 2000 }).messages.map((m) => m.uuid), ['u1', 'a1', 'a2', 'a3'], '다 쓰면 넣음');
    writeFileSync(file, `${user('u9', '새 지시')}\n`);
    assert.deepEqual(readAgentLines(file, { tail: 4000, head: 2000 }).messages.map((m) => m.uuid), ['u9'], '줄었으면 처음부터');
    // 늘어나다 끝쪽 크기를 넘으면 앞을 빼고(cut) 지시는 앞쪽에서
    for (let i = 0; i < 40; i++) appendFileSync(file, `${assistant(`b${i}`, [{ type: 'text', text: 'x'.repeat(200) }])}\n`);
    const big = readAgentLines(file, { tail: 4000, head: 2000 });
    assert.equal(big.cut, true);
    assert.equal(big.messages[0].uuid, 'u9');
    assert.equal(big.messages.at(-1).uuid, 'b39');
    assert.ok(big.messages.length < 30);
    // 링크는 열지 않음
    const link = join(f.sub, 'agent-zz.jsonl');
    symlinkSync(file, link);
    assert.equal(readAgentLines(link), null);
  } finally { f.done(); }
});

test('기록 폴더를 못 찾으면 잠깐 기억해 projects 전체를 매번 훑지 않음', () => {
  const f = fakeConfig();
  try {
    const OTHER = '99999999-2222-4333-8444-555555555555';
    assert.equal(claudeAgentDir({ configDir: f.configDir, cwd: f.cwd, sessionId: OTHER }), '');
    const dir = join(f.configDir, 'projects', projectDirName(f.cwd), OTHER, 'subagents');
    mkdirSync(dir, { recursive: true });
    assert.equal(claudeAgentDir({ configDir: f.configDir, cwd: f.cwd, sessionId: OTHER }), '', '몇 초 동안은 못 찾은 그대로');
    resetAgentLogCache();
    assert.ok(claudeAgentDir({ configDir: f.configDir, cwd: f.cwd, sessionId: OTHER }).endsWith(dir.replace(/^\/private/, '')), '기억이 끝나면 다시 찾음');
  } finally { f.done(); }
});

test('돌고 있는 에이전트: 결과가 오지 않은 도구는 도는 중, 마지막 글은 결과가 아니라 대화에 남음, 뒤에 받은 말은 알림 줄', () => {
  const lines = [user('u1', '지시'), assistant('a1', [{ type: 'text', text: '보는 중이에요' }, { type: 'tool_use', id: 'toolu_run', name: 'Bash', input: { command: 'npm test' } }])];
  const f = fakeConfig({ agentLines: lines, meta: { toolUseId: 'toolu_p', finished: false } });
  try {
    const msgs = readAgentLines(join(f.sub, 'agent-a1b2c3.jsonl')).messages;
    assert.deepEqual([...pendingTools(msgs)], ['toolu_run']);
    const r = readClaudeAgent({ configDir: f.configDir, cwd: f.cwd, sessionId: SID, agentId: 'a1b2c3', live: true });
    assert.equal(r.result, '');
    assert.equal(r.items.find((p) => p.id === 'toolu_run').status, 'running');
    assert.ok(r.items.some((p) => p.kind === 'text' && p.text.includes('보는 중')));
  } finally { f.done(); }
  const later = agentFromEntries([{ type: 'me', text: '지시' }, { type: 'ai', text: '중간 답', parts: [] }, { type: 'me', text: '이것도 봐 줘' }, { type: 'ai', text: '마지막 답', parts: [] }]);
  assert.equal(later.prompt, '지시');
  assert.equal(later.result, '마지막 답');
  assert.deepEqual(later.items.map((p) => p.kind), ['text', 'notice']);
  assert.match(later.items[1].text, /이것도 봐 줘/);
});

test('Codex: 보조 에이전트 줄에 자식 대화 번호가 실리고, 그 대화의 차례를 같은 모양으로 읽음(가짜 app-server)', () => {
  const home = mkdtempSync(join(tmpdir(), 'agent-log-codex-'));
  try {
    const bin = join(home, 'bin');
    const work = join(home, 'work');
    mkdirSync(bin, { recursive: true });
    mkdirSync(work);
    const fake = join(bin, 'codex');
    writeFileSync(fake, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(fileURLToPath(new URL('./support/fake-codex.cjs', import.meta.url)))} "$@"\n`);
    chmodSync(fake, 0o755);
    writeFileSync(join(work, 'a.txt'), 'old');
    const app = fileURLToPath(new URL('../electron/', import.meta.url));
    const script = `
      const { setLocation } = await import(${JSON.stringify(`${app}ai/locate.mjs`)});
      setLocation('codex', ${JSON.stringify(fake)});
      const codex = await import(${JSON.stringify(`${app}ai/codex.mjs`)});
      const { codexAgentFromTurns } = await import(${JSON.stringify(`${app}ai/agentLog.mjs`)});
      codex.setCodexTimeouts({ infoMs: 400 });
      const r = await codex.runCodex({ mode: 'chat', cwd: ${JSON.stringify(work)}, prompt: '보조 에이전트를 시작해 줘', aiOptions: {} });
      const agent = r.parts.find((p) => p.kind === 'tool' && p.group === 'agent');
      const page = await codex.codexThreadTurns(agent.thread, { limit: 15 });
      console.log(JSON.stringify({ thread: agent.thread, log: codexAgentFromTurns(page.turns, { cwd: ${JSON.stringify(work)} }) }));
      codex.stopCodex();
      process.exit(0);`;
    const run = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], { env: { ...process.env, HOME: home, FAKE_CWD: work, FAKE_CODEX_MODE: 'subagent-activity' }, encoding: 'utf8', timeout: 20000 });
    assert.equal(run.status, 0, run.stderr);
    const out = JSON.parse(run.stdout.trim().split('\n').at(-1));
    assert.match(out.thread, /-child$/);
    assert.equal(out.log.prompt, '화면 문구를 찾아 줘');
    assert.equal(out.log.result, '보조 답변');
    assert.equal(out.log.state, 'done');
    assert.deepEqual([out.log.startedAt, out.log.endedAt], [100000, 112000]);
    assert.deepEqual(out.log.items.map((p) => p.kind), ['thinking', 'tool', 'diff']);
    assert.equal(out.log.items[1].group, 'command');
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('Codex 자식 대화가 아직 도는 중이면 결과 없이 도는 중', () => {
  const r = codexAgentFromTurns([{ id: 't1', status: 'inProgress', startedAt: 5, items: [{ type: 'userMessage', id: 'u', content: [{ type: 'text', text: '지시' }] }, { type: 'agentMessage', id: 'm', text: '하는 중' }] }]);
  assert.equal(r.state, 'running');
  assert.equal(r.result, '');
  assert.equal(r.items.at(-1).text, '하는 중');
});

test('task.log 줄이기: 생각 글은 빼고 작은 diff 는 싣고, 명령만 입력·출력, 지시·결과 상한, 같은 판이면 { same }', () => {
  const long = 'x'.repeat(20000);
  const log = {
    id: 'a1', kind: 'agent', title: '점검', agentType: 'Explore', model: 'm', state: 'done', startedAt: 1, endedAt: 2, prompt: long, result: long, source: 'claude', rev: 'r1',
    items: [
      { id: 'e0:k1', kind: 'thinking', text: '비밀스러운 생각 원문', done: true, past: true },
      { id: 'toolu_1', kind: 'tool', tool: 'Bash', label: '명령 실행', target: 'npm test', group: 'command', input: 'npm test', output: 'ok', status: 'done' },
      { id: 'toolu_2', kind: 'tool', tool: 'Read', label: '읽기', target: 'a.txt', group: 'read', input: '/w/a.txt', output: '파일 원문', status: 'done' },
      { id: 'toolu_3', kind: 'diff', file: 'a.txt', path: '/w/a.txt', diff: '-old\n+new', added: 1, removed: 1, status: 'done' },
      { id: 'toolu_4', kind: 'diff', file: 'a.txt', path: '/w/a.txt', diff: '-a\n+b\n+c', added: 2, removed: 1, status: 'done' },
      { id: 'e0:t2', kind: 'text', text: '중간 글'.repeat(10) },
    ],
  };
  const s = slimAgentLog(log);
  assert.equal(s.prompt.length, 4000);
  assert.equal(s.promptCut, true);
  assert.equal(s.result.length, 8000);
  assert.doesNotMatch(JSON.stringify(s), /비밀스러운 생각 원문|파일 원문/);
  assert.equal(s.parts.find((p) => p.id === 'toolu_3').diff, '-old\n+new', '작은 diff 는 폰도 줄마다 보이게 바로(remoteAi stepIO)');
  assert.equal(s.parts.find((p) => p.id === 'toolu_1').output, 'ok');
  assert.equal(s.parts.find((p) => p.id === 'toolu_2').output, undefined);
  assert.deepEqual(s.files, [{ file: 'a.txt', added: 3, removed: 2 }]);
  assert.equal(s.parts.find((p) => p.kind === 'text').text, '중간 글'.repeat(10));
  assert.deepEqual([s.source, s.rev, s.agentType, s.model], ['claude', 'r1', 'Explore', 'm']);
  assert.deepEqual(slimAgentLog({ same: true, rev: 'r1' }), { same: true, rev: 'r1' });
  // 크기 상한: 오래된 조각부터 빼고 도는 조각은 남겨요
  const many = { ...log, prompt: '', result: '', items: Array.from({ length: 100 }, (_, i) => ({ id: `t${i}`, kind: 'tool', tool: 'Bash', label: 'x', target: 'y'.repeat(100), group: 'command', input: 'z'.repeat(400), output: 'w'.repeat(400), status: i === 0 ? 'running' : 'done' })) };
  const small = slimAgentLog(many, { budget: 20000 });
  assert.ok(Buffer.byteLength(JSON.stringify(small)) <= 20000);
  assert.ok(small.partsDropped > 0);
  assert.equal(small.parts[0].id, 't0', '도는 조각은 남김');
});

test('orchestrator.agentLog: 작업판 줄(상태·이름·결과 요약)과 기록을 합치고, 같은 판이면 { same }, 기록이 없으면 source none, Codex 는 자식 대화', async () => {
  const { FakeServer, fakeDisk } = await import('./support/flowHarness.mjs');
  const { SoloStore } = await import('../electron/soloStore.mjs');
  const { Orchestrator } = await import('../electron/orchestrator.mjs');
  const { soloKey } = await import('../electron/soloScope.mjs');
  const f = fakeConfig({ agentLines: [user('u1', '지시'), assistant('a1', [{ type: 'tool_use', id: 'toolu_r1', name: 'Read', input: { file_path: '/w/a.txt' } }]), user('u2', [{ type: 'tool_result', tool_use_id: 'toolu_r1', content: 'x' }])] });
  try {
    const me = { id: 1, name: '윤시험', email: 'me@test.local' };
    const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'claude' }], flow: false, title: '주문' });
    const disk = fakeDisk({});
    const store = new SoloStore(join(f.home, 'solo-meta'));
    store.setScope('http://test.local', me.id);
    const asked = [];
    const CODEX_PARENT = '019b0000-0000-7000-8000-00000000c0de';
    const parentTurns = [{ id: 'p1', status: 'completed', items: [{ type: 'collabAgentToolCall', id: 'c1', receiverThreadIds: ['T-child'] }] }];
    let allowed = true;
    let stamp = 100;
    let threadState = 'idle';
    const turns = [{ id: 't1', status: 'completed', startedAt: 1, completedAt: 2, items: [{ type: 'userMessage', id: 'u', content: [{ type: 'text', text: '코덱스 지시' }] }, { type: 'agentMessage', id: 'm', text: '코덱스 답' }] }];
    const orch = new Orchestrator({
      connection: server.connect(me), askApproval: async () => 'deny', deviceId: 'd1', liveDelay: 5, undoDir: join(f.home, 'undo'),
      deps: {
        store: disk.store, logs: disk.logs, runners: { claude: async () => ({ text: '' }) }, localAgentAllowed: (ai) => ai !== 'codex' || allowed,
        sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {}, claudeAgent: (o) => readClaudeAgent({ configDir: f.configDir, ...o }), codexTurns: async (id) => { asked.push(id); return id === 'T-child' || id === 'T-other' || id === 'T-old' ? { turns } : id === CODEX_PARENT ? { turns: parentTurns } : Promise.reject(new Error('없음')); },
          codexThread: async (id) => ({ id, updatedAt: stamp, status: { type: threadState }, ...(id === 'T-old' ? { parentThreadId: CODEX_PARENT } : id === 'T-other' ? { parentThreadId: 'T-someone' } : {}) }) },
        solo: { store, api: { listClaude: async () => [], listCodex: async () => [], claudeElsewhere: async () => [] }, home: f.home, confirm: async () => ({ ok: true }) },
      },
    });
    orch.on('error', () => {});
    orch.setUser(me);
    const key = soloKey('claude', SID);
    let board = [{ id: 'a1b2c3', kind: 'agent', title: '폰 점검', state: 'running', startedAt: 10, toolUseId: 'toolu_parent1', summary: '파일을 읽는 중' }];
    orch.claudeLive.board = () => board;
    const r = await orch.agentLog(key, { toolUseId: 'toolu_parent1' });
    assert.deepEqual([r.id, r.title, r.state, r.prompt, r.source, r.agentType], ['a1b2c3', '폰 점검', 'running', '지시', 'claude', 'Explore']);
    assert.deepEqual([r.result, r.note], ['', '파일을 읽는 중'], '도는 중에는 결과 없이 진행 요약');
    assert.deepEqual(await orch.agentLog(key, { taskId: 'a1b2c3', rev: r.rev }), { same: true, rev: r.rev });
    board = [{ ...board[0], state: 'done', endedAt: 20, result: '다 봤어요' }];
    const done = await orch.agentLog(key, { taskId: 'a1b2c3', rev: r.rev });
    assert.deepEqual([done.state, done.endedAt, done.result], ['done', 20, '다 봤어요'], '상태가 바뀌면 다시 보냄');
    const none = await orch.agentLog(key, { taskId: 'zz9' });
    assert.deepEqual([none.id, none.source], ['zz9', 'none']);
    // 읽을 기록이 없으면(ACP 등) 맡긴 글은 이 범위의 대화 조각에서
    const ask = { id: 'toolu_acp', kind: 'tool', group: 'agent', status: 'done', target: '합계 확인', input: '수량을 곱하는지 봐 주세요.', task: { id: 'task-9', state: 'done' } };
    orch.solo.logs.appendLog(key, { type: 'ai', text: '답', parts: [ask, { ...ask, id: 'toolu_out', task: undefined, output: '세 곳 모두 맞았어요.' },
      { ...ask, id: 'toolu_bg', task: undefined, output: 'Async agent launched successfully.\nagentId: a1' }, { ...ask, id: 'toolu_run', task: undefined, status: 'running', output: '아직' }] });
    assert.deepEqual([(await orch.agentLog(key, { toolUseId: 'toolu_acp' })).prompt, (await orch.agentLog(key, { taskId: 'task-9' })).prompt], ['수량을 곱하는지 봐 주세요.', '수량을 곱하는지 봐 주세요.']);
    assert.equal((await orch.agentLog(key, { toolUseId: 'toolu_zz' })).prompt, undefined);
    // 결과도 그 조각의 출력에서(폰은 조각의 출력을 받지 않아요). 띄웠다는 알림이나 도는 중의 출력은 결과가 아니에요
    const outOf = async (id) => (await orch.agentLog(key, { toolUseId: id })).result;
    assert.deepEqual([await outOf('toolu_out'), await outOf('toolu_bg'), await outOf('toolu_run')], ['세 곳 모두 맞았어요.', undefined, undefined]);
    // 앱을 다시 켠 뒤의 ACP 대화는 저장해 둔 대화에서
    const akey = soloKey('kiro', 'acp-session-1');
    orch.solo.chats = { read: () => [{ id: 'h-1', type: 'ai', at: new Date(1).toISOString(), text: '답', parts: [{ ...ask, id: 'toolu_old', output: '저장된 결과' }] }] };
    orch.solo.context = async () => ({ key: akey, ai: 'kiro', sessionId: 'acp-session-1', cwd: f.home });
    const old = await orch.agentLog(akey, { toolUseId: 'toolu_old' });
    assert.deepEqual([old.prompt, old.result, old.source], ['수량을 곱하는지 봐 주세요.', '저장된 결과', 'none']);
    // 도는 동안 열어 둔 화면이 가진 판 번호로 물어도, 끝나 결과가 생겼으면 다시 보냄
    const partsOf = orch.live.parts;
    let now = [{ ...ask, id: 'tc1', task: undefined, status: 'running' }];
    orch.live.parts = (s) => (s === akey ? now : partsOf.call(orch.live, s));
    const first = await orch.agentLog(akey, { toolUseId: 'tc1' });
    assert.deepEqual(await orch.agentLog(akey, { toolUseId: 'tc1', rev: first.rev }), { same: true, rev: first.rev }, '바뀐 것이 없으면 그대로');
    now = [{ ...now[0], status: 'done', output: '세 곳 모두 맞았어요.' }];
    assert.equal((await orch.agentLog(akey, { toolUseId: 'tc1', rev: first.rev })).result, '세 곳 모두 맞았어요.');
    orch.live.parts = partsOf;
    // 채널은 채널 기록에서
    orch.logs.appendLog(12, { type: 'ai', text: '답', parts: [{ ...ask, id: 'toolu_room', output: '채널 결과' }] });
    const inRoom = await orch.agentLog(12, { toolUseId: 'toolu_room' });
    assert.deepEqual([inRoom.prompt, inRoom.result], ['수량을 곱하는지 봐 주세요.', '채널 결과']);
    // Codex 자식 대화: 그 범위가 Codex 이고 그 대화가 연 자식일 때만 읽어요(보안).
    assert.equal((await orch.agentLog(key, { thread: 'T-child' })).source, 'none', 'Claude 범위로는 Codex 대화를 읽지 않음');
    assert.equal((await orch.agentLog(12, { thread: 'T-child' })).source, 'none', 'Codex 작업 공간이 아닌 채널로도 읽지 않음');
    assert.deepEqual(asked, [], '다른 플랫폼 키면 Codex 를 부르지도 않음');
    const ckey = soloKey('codex', CODEX_PARENT);
    const cx = await orch.agentLog(ckey, { thread: 'T-child' });
    assert.deepEqual([cx.source, cx.prompt, cx.result, cx.state], ['codex', '코덱스 지시', '코덱스 답', 'done']);
    assert.equal((await orch.agentLog(ckey, { thread: 'T-other' })).source, 'none', '그 범위 대화가 열지 않은 자식은 읽지 않음');
    assert.equal((await orch.agentLog(ckey, { thread: CODEX_PARENT })).source, 'none', '부모 대화 자체는 상세로 읽지 않음');
    assert.equal(asked.filter((x) => x === 'T-other').length, 0);
    asked.length = 0;
    await orch.agentLog(ckey, { thread: 'T-other' });
    assert.deepEqual(asked, [], '못 찾은 번호는 잠시 다시 묻지 않음');
    assert.equal((await orch.agentLog(ckey, { thread: 'T-child' })).source, 'codex', '찾은 자식은 기억');
    assert.equal((await orch.agentLog(ckey, { thread: 'T-old' })).source, 'codex', '최근 차례 밖이어도 부모가 이 범위 대화면 읽음');
    // 가벼운 확인(updatedAt·status)이 같고 화면이 그 판을 가졌으면 차례 전체를 다시 받지 않음
    asked.length = 0;
    const same = await orch.agentLog(ckey, { thread: 'T-child', rev: cx.rev });
    assert.deepEqual([same.same, asked], [true, []]);
    stamp = 101;
    await orch.agentLog(ckey, { thread: 'T-child', rev: cx.rev });
    assert.deepEqual(asked, ['T-child'], '바뀌면 다시 받음');
    turns[0].status = 'interrupted';
    delete turns[0].completedAt;
    threadState = 'active';
    const busy = await orch.agentLog(ckey, { thread: 'T-child', rev: cx.rev });
    assert.equal(busy.state, 'running');
    assert.equal(busy.items.some((x) => x.kind === 'notice'), false);
    threadState = 'idle';
    const stopped = await orch.agentLog(ckey, { thread: 'T-child', rev: busy.rev });
    assert.equal(stopped.state, 'stopped');
    assert.equal(stopped.items.at(-1).tone, 'info');
    orch.live.parts = () => [{ kind: 'tool', group: 'agent', thread: 'T-child', status: 'running' }];
    const resumed = await orch.agentLog(ckey, { thread: 'T-child', rev: stopped.rev });
    assert.equal(resumed.state, 'running');
    orch.live.parts = partsOf;
    // 부모 차례가 끝나 조각이 없고 대화 상태도 idle 로 와도, 작업판 줄이 도는 중이면 멈춤 알림 없이 도는 중
    const keep = board;
    board = [{ id: 'cx-1', kind: 'agent', title: '코덱스 점검', state: 'running', startedAt: 10, thread: 'T-child' }];
    const onBoard = await orch.agentLog(ckey, { thread: 'T-child' }); // 새로 연 화면
    assert.deepEqual([onBoard.state, onBoard.items.some((x) => x.kind === 'notice')], ['running', false]);
    board = keep;
    assert.equal((await orch.agentLog(ckey, { thread: 'T-child', rev: resumed.rev })).state, 'stopped');
    allowed = false;
    assert.equal((await orch.agentLog(ckey, { thread: 'T-child' })).source, 'none', 'Codex 연결을 끄면 읽지 않음');
    allowed = true;
    assert.equal((await orch.agentLog(ckey, { taskId: 'a1b2c3' })).source, 'none', 'Codex 범위로는 Claude 기록을 읽지 않음');
  } finally { f.done(); }
});

test('대화 요약 뒤 이어 감: Claude 는 isCompactSummary 줄을 구분 줄(compact)로, 글로는 알아보지 않음, 진짜 받은 말은 message', () => {
  const summary = 'This session is being continued from a previous conversation that ran out of context. The summary below covers…';
  const lines = [
    user('u1', '처음 지시'),
    assistant('a1', [{ type: 'text', text: '보는 중' }]),
    line({ type: 'system', subtype: 'compact_boundary', uuid: 'cb', compactMetadata: { trigger: 'auto' } }),
    user('u2', summary, { isCompactSummary: true, isVisibleInTranscriptOnly: true }),
    assistant('a2', [{ type: 'text', text: '이어서 할게요' }]),
    user('u3', summary.replace('The summary', 'Not a summary')), // 같은 글이라도 표시가 없으면 받은 말
    assistant('a3', [{ type: 'text', text: '끝났어요' }]),
  ];
  const f = fakeConfig({ agentLines: lines });
  try {
    const r = readClaudeAgent({ configDir: f.configDir, cwd: f.cwd, sessionId: SID, agentId: 'a1b2c3' });
    assert.equal(r.prompt, '처음 지시');
    const notes = r.items.filter((p) => p.kind === 'notice');
    assert.equal(notes.length, 2);
    assert.deepEqual([notes[0].compact, notes[0].message, notes[0].body], [true, undefined, summary]);
    assert.equal(notes[0].text, '기록을 요약하고 이어 감', '옛 폰이 그대로 그리는 글은 짧은 구분 글');
    assert.deepEqual([notes[1].compact, notes[1].message], [undefined, true]);
    assert.match(notes[1].body, /^This session is being continued/);
    assert.match(notes[1].text, /^받은 말: /, '옛 폰은 지금처럼');
    assert.equal(r.result, '끝났어요');
  } finally { f.done(); }
  assert.deepEqual([...compactIds([{ type: 'user', uuid: 'x', isCompactSummary: true }, { type: 'user', uuid: 'y' }, { type: 'assistant', uuid: 'z', isCompactSummary: true }])], ['h-x']);
  // 첫 줄이 요약문이어도 받은 지시로 쓰지 않음
  const first = agentFromEntries([{ type: 'me', text: '요약', compact: true }, { type: 'ai', text: '답', parts: [] }]);
  assert.equal(first.prompt, '');
  assert.equal(first.items[0].compact, true);
});

test('Codex: 차례 안의 요약 항목(contextCompaction) 자리에 구분 줄, 앞 조각은 끝난 차례로(멈춤 줄은 끝에만)', () => {
  const turns = [
    { id: 't1', status: 'completed', startedAt: 1, items: [{ type: 'userMessage', id: 'u', content: [{ type: 'text', text: '지시' }] }, { type: 'agentMessage', id: 'm1', text: '앞 답' }] },
    { id: 't2', status: 'interrupted', startedAt: 2, items: [{ type: 'agentMessage', id: 'm2', text: '요약 전' }, { type: 'contextCompaction', id: 'cc1' }, { type: 'agentMessage', id: 'm3', text: '요약 뒤' }] },
  ];
  const entries = codexAgentEntries(turns);
  assert.deepEqual(entries.map((e) => e.type), ['me', 'ai', 'ai', 'compact', 'ai', 'error']);
  assert.equal(entries.filter((e) => e.type === 'error').length, 1, '멈춤 줄은 마지막 조각에만');
  const r = codexAgentFromTurns(turns);
  assert.equal(r.prompt, '지시');
  const at = r.items.findIndex((p) => p.compact);
  assert.ok(at > 0);
  assert.equal(r.items[at].body, undefined, 'Codex 요약 항목에는 글이 없음');
  assert.equal(r.items[at - 1].text, '요약 전');
  assert.equal(r.state, 'stopped');
  assert.deepEqual(codexAgentEntries([turns[0]]), codexAgentEntries(turns.slice(0, 1)), '요약 항목이 없으면 그대로');
});

test('앞부분 생략 개수: 조각 수로 뺀 것(dropped)은 폰에도, 파일 끝만 읽어 뺀 것은 개수 없이', () => {
  const entries = [{ type: 'me', text: '지시' }, { type: 'ai', text: '', parts: Array.from({ length: 5 }, (_, i) => ({ id: `c${i}`, kind: 'tool', tool: 'Bash', group: 'command', status: 'done' })) }];
  const r = agentFromEntries(entries, { max: 3 });
  assert.deepEqual([r.more, r.dropped, r.items.length], [true, 2, 3]);
  const head = { id: 'a', source: 'claude', rev: 'r' };
  assert.equal(slimAgentLog({ ...head, ...r }).dropped, 2);
  assert.equal(slimAgentLog({ ...head, ...r, cut: true }).dropped, undefined, '끝쪽만 읽었으면 개수를 모름');
  assert.equal(slimAgentLog({ ...head, items: [] }).dropped, undefined);
  // 폰으로: 요약·받은 말 표시와 원문(상한)
  const s = slimAgentLog({ ...head, items: [{ id: 'n1', kind: 'notice', compact: true, text: '기록을 요약하고 이어 감', body: 's'.repeat(9000) }, { id: 'n2', kind: 'notice', message: true, text: '받은 말: x', body: 'm'.repeat(3000) }, { id: 'n3', kind: 'notice', tone: 'error', text: '실패', body: '안 보냄' }] });
  const [a, b, c] = s.parts;
  assert.deepEqual([a.compact, a.body.length, a.text], [true, 4000, '기록을 요약하고 이어 감']);
  assert.deepEqual([b.message, b.body.length], [true, 2000]);
  assert.deepEqual([c.compact, c.message, c.body], [undefined, undefined, undefined]);
});

test('받은 말 알림: 옛 폰용 text 는 120자로 줄이고 원문은 body 한 곳에만(두 번 보내지 않음)', () => {
  const long = '가'.repeat(500);
  const s = slimAgentLog({ id: 'a', source: 'claude', rev: 'r', items: [{ id: 'n1', kind: 'notice', message: true, text: `받은 말: ${long}`, body: long }, { id: 'n2', kind: 'notice', tone: 'error', text: '나'.repeat(500) }] });
  assert.equal(s.parts[0].text.length, 120);
  assert.equal(s.parts[0].body.length, 500, '새 폰은 body 원문');
  assert.equal(s.parts[1].text.length, 300, '그 밖의 알림은 그대로');
});

test('Codex: 차례 맨 앞이 요약 항목이면 빈 조각 없이 구분 줄부터, 한 차례에 요약이 두 번이면 구분 줄도 둘', () => {
  const first = codexAgentEntries([{ id: 't1', status: 'completed', startedAt: 1, items: [{ type: 'contextCompaction', id: 'c0' }, { type: 'agentMessage', id: 'm1', text: '요약 뒤' }] }]);
  assert.deepEqual(first.map((e) => e.type), ['compact', 'ai'], '앞에 빈 줄 없음');
  const twice = codexAgentEntries([{ id: 't2', status: 'completed', startedAt: 1, items: [{ type: 'agentMessage', id: 'm1', text: '가' }, { type: 'contextCompaction', id: 'c1' }, { type: 'agentMessage', id: 'm2', text: '나' }, { type: 'contextCompaction', id: 'c2' }, { type: 'agentMessage', id: 'm3', text: '다' }] }]);
  assert.deepEqual(twice.map((e) => e.type), ['ai', 'compact', 'ai', 'compact', 'ai']);
  assert.equal(new Set(twice.map((e) => e.id)).size, 5, '줄 번호는 모두 다름');
  const r = codexAgentFromTurns([{ id: 't2', status: 'completed', startedAt: 1, items: [{ type: 'contextCompaction', id: 'c1' }, { type: 'agentMessage', id: 'm2', text: '나' }, { type: 'contextCompaction', id: 'c2' }] }]);
  assert.equal(r.items.filter((p) => p.compact).length, 2);
});

test('앞부분 생략 개수: 바이트가 넘쳐 조각을 빼는 동안에도 개수가 그만큼 늘고, 끝쪽만 읽었으면 계속 모름', () => {
  const items = Array.from({ length: 10 }, (_, i) => ({ id: `t${i}`, kind: 'text', text: `${i}`.repeat(150) }));
  const base = { id: 'a', source: 'claude', rev: 'r', items, dropped: 5 };
  const full = slimAgentLog(base);
  assert.equal(full.parts.length, 10);
  assert.equal(full.dropped, 5, '넘치지 않으면 Mac 이 뺀 개수 그대로');
  const small = slimAgentLog(base, { budget: 900 });
  const gone = 10 - small.parts.length;
  assert.ok(gone > 0, '바이트 때문에 뺌');
  assert.equal(small.dropped, 5 + gone, '뺀 만큼 더해 보냄');
  assert.equal(small.partsDropped, gone);
  assert.equal(slimAgentLog({ ...base, cut: true }, { budget: 900 }).dropped, undefined, '끝쪽만 읽었으면 개수를 모름');
});

test('앞부분 생략 문구: 조각 수라 "단계"라 하지 않고 영어는 복수형, 할 일이 앞에 남아도 틀리지 않는 말', async () => {
  const { t, setLocale } = await import('../core/i18n/index.mjs');
  try {
    assert.equal(t('ai.agentLog.cutCount', { n: 7 }), '앞의 7개는 빼고 보여요');
    assert.equal(t('ai.agentLog.cut'), '앞의 것은 빼고 보여요');
    setLocale('en');
    assert.equal(t('ai.agentLog.cutCount', { n: 1 }), 'Left out 1 earlier item');
    assert.equal(t('ai.agentLog.cutCount', { n: 2 }), 'Left out 2 earlier items');
    assert.equal(t('ai.agentLog.cut'), 'Left out earlier items');
  } finally { setLocale('ko'); }
  // 마지막 할 일은 앞쪽이어도 남으니 "앞의 단계"로 말하면 틀려요: 뺀 것은 조각 수이고, 남은 할 일 조각이 앞에 있을 수 있어요
  const all = [{ id: 'todo', kind: 'todo', items: [] }, ...Array.from({ length: 130 }, (_, i) => ({ id: `t${i}`, kind: 'tool', tool: 'Read', label: 'x', status: 'done' }))];
  const s = slimAgentLog({ id: 'a', source: 'claude', rev: 'r', items: all });
  assert.equal(s.parts[0].kind, 'todo', '할 일은 앞에 남음');
  assert.equal(s.dropped, 130 + 1 - 120, '개수는 뺀 조각 수(단계가 아님)');
});

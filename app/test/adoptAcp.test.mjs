// 에이전트 작업 이어 가기(작업 공간의 [에이전트 작업 가져오기])를 연결된 모든 대화용 플랫폼으로:
// 판정(canContinueAgentTask)과 메인 통로, 창에 보일 플랫폼·막힌 까닭(adoptPlatforms), 새 세션에 넘길 이전 대화(adoptedBlock),
// 그리고 실제 ACP 연결부(electron/ai/acp.mjs)와 가짜 ACP 에이전트로 홈의 Cursor 대화를 채널 작업 공간으로 옮겨 이어 보내는 흐름
// (session/load 가 되는 에이전트는 그 세션을 잇고, 안 되는 에이전트는 새 세션에 이전 대화를 넘김). 대화 자료는 모두 지어낸 것입니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FakeServer, fakeDisk } from './support/flowHarness.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { AgentChats } from '../electron/agentChats.mjs';
import { AcpPool } from '../electron/ai/acp.mjs';
import { Workspaces } from '../electron/workspace.mjs';
import { ACP_PLATFORM_IDS, AGENT_PLATFORMS, canContinueAgentTask } from '../electron/agentPlatforms.mjs';
import { adoptedBlock } from '../electron/workspaceJournal.mjs';
import { adoptPlatforms } from '../src/lib/agentSettings.js';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const ME = { id: 1, name: '윤시험', email: 'me@test.local' };
const FAKE = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url));
const EARLIER = '[이전 작업 내용]';
const g = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8', timeout: 20000 }).trim();

test('판정: Claude·Codex·모든 ACP 플랫폼은 이어 갈 수 있고, 터미널로만 여는 CLI·모르는 값은 아님', () => {
  for (const id of ['claude', 'codex', ...ACP_PLATFORM_IDS]) assert.equal(canContinueAgentTask(id), true, id);
  for (const p of AGENT_PLATFORMS.filter((x) => x.connect === 'terminal')) assert.equal(canContinueAgentTask(p.id), false, p.id);
  for (const bad of ['', 'constructor', '__proto__', null, undefined, 'none']) assert.equal(canContinueAgentTask(bad), false, String(bad));
});

test('메인 통로: 홈 작업 목록·옮기기는 Claude·Codex 만 받던 칸(CLI_PROVIDERS) 대신 이어 가기 판정으로 받고, 작업 공간 열기는 대화용 플랫폼을 받음', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const list = main.slice(main.indexOf("handle('ai:homeSessions'")).split('\n')[0];
  assert.match(list, /roomNo\(rawRoom\); return orchestrator\.solo\.adoptable\(adoptAi\(rawAi\), \{ cached: cached === true \}\);/);
  const move = main.slice(main.indexOf("handle('ai:adoptSession'")).split('\nhandle(')[0];
  assert.match(move, /const ai = adoptAi\(rawAi\);/);
  assert.match(move, /orchestrator\.moveStops\(roomId, key\),[\s\S]+note: \[[^\n]+\.\.\.notes\][^\n]+\.\.\.stops,[\s\S]+message: \[ask, \.\.\.notes, stopsLine\(\{ \.\.\.stops, jobs: cuts\.jobs \+ stops\.jobs,/, '폴더를 바꾸는 창도, 끝내고 가져오는 창도 멈춘다고 말함');
  assert.ok(!/cliProvider\(aiName\(rawAi\), 'importAgentTask'\)/.test(main), '옛 Claude·Codex 전용 판정이 남지 않음');
  assert.match(main, /const adoptAi = \(ai\) => \{\n\s+if \(!platformOf\(ai\)\) throw[^\n]+\n\s+if \(!canContinueAgentTask\(ai\)\) throw/);
  const open = main.slice(main.indexOf("handle('ws:open'")).split('\nhandle(')[0];
  assert.match(open, /openingPlatform: rawPlatform == null \? undefined : chatAi\(rawPlatform\)/);
  // 화면: 여는 화면의 [에이전트 작업 가져오기]도 같은 판정(채널 자료가 없어도 보임)
  const panel = readFileSync(new URL('../src/components/WorkspacePanel.jsx', import.meta.url), 'utf8');
  const entry = readFileSync(new URL('../src/components/WorkspaceEntryPlatform.jsx', import.meta.url), 'utf8');
  assert.match(panel, /onChooseSession=\{canContinueAgentTask\(wsAi\) \?/);
  assert.match(entry, /onChooseSession=\{onChooseSession && canContinueAgentTask\(id\)/);
  assert.ok(!/\['claude', 'codex'\]\.includes/.test(panel + entry));
});

test('창에 보일 플랫폼: 작업 공간 전이면 연결된 대화용 플랫폼 모두(쓸 수 없는 것은 칩을 두고 까닭), 열려 있으면 그 플랫폼 하나', () => {
  const ws = { platforms: [
    { id: 'claude', name: 'Claude', connected: true, available: true, ok: true },
    { id: 'kiro', name: 'Kiro', connected: true, available: true, ok: true },
    { id: 'gemini', name: 'Gemini CLI', connected: true, available: true, login: 'needed', ok: false, why: 'Gemini CLI 에 로그인해야 해요' },
    { id: 'cursor', name: 'Cursor', connected: true, available: false, ok: true },
    { id: 'copilot', name: 'GitHub Copilot', connected: false, available: true, ok: true },
    { id: 'aider', name: 'Aider', connected: true, available: true, ok: true }, // 대화용이 아님(작업 공간 목록에 오지 않지만 와도 거름)
  ] };
  const r = adoptPlatforms(ws, 'claude', true);
  assert.deepEqual(r.ais, ['claude', 'kiro', 'gemini', 'cursor'], '연결된 대화용 플랫폼 모두, 연결하지 않은 것·터미널 CLI 는 빼요');
  assert.deepEqual(Object.keys(r.blocked), ['gemini', 'cursor'], '지금 쓸 수 없는 플랫폼만 까닭');
  assert.equal(r.blocked.gemini, 'Gemini CLI 에 로그인해야 해요', '메인이 준 까닭 그대로');
  assert.ok(r.blocked.cursor.length > 0, '까닭이 없으면 상태 글로');
  assert.deepEqual(adoptPlatforms(ws, 'codex', true).ais, ['codex', 'claude', 'kiro', 'gemini', 'cursor'], '지금 플랫폼이 목록에 없으면 앞에');
  assert.deepEqual(adoptPlatforms(ws, 'kiro', false), { ais: ['kiro'], blocked: {} }, '이미 연 작업 공간은 그 플랫폼만');
  assert.deepEqual(adoptPlatforms({ platforms: [] }, 'cursor', true).ais, ['cursor']);
});

test('이어 갈 수 없는 작업은 아래에 한 묶음으로: 같은 까닭은 줄마다 되풀이하지 않고 묶음 위에 한 번만', async () => {
  const dir = mkdtempSync(join(fileURLToPath(new URL('.', import.meta.url)), '.tmp-adopt-rows-'));
  try {
    const out = join(dir, 'rows.mjs');
    await build({ entryPoints: [fileURLToPath(new URL('../src/components/AdoptRows.jsx', import.meta.url))], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.css': 'empty', '.png': 'empty', '.svg': 'empty' } });
    const { default: AdoptRows } = await import(pathToFileURL(out).href);
    const far = '이 작업 공간과 다른 폴더의 작업이에요.', used = '일하는 중이에요.';
    const row = (key, why = '') => ({ key, name: `작업 ${key}`, cwd: `/tmp/${key}`, at: 1, ai: 'codex', why });
    const draw = (rows) => renderToStaticMarkup(React.createElement(AdoptRows, { rows, onPick() {} }));
    const html = draw([row('a', far), row('b'), row('c', used), row('d', far), row('e')]);
    assert.equal(html.split(far).length - 1, 1, '같은 까닭은 한 번만(말풍선에도 되풀이하지 않음)');
    assert.equal(html.split(used).length - 1, 1);
    const at = ['작업 b', '작업 e', far, '작업 a', '작업 d', used, '작업 c'].map((x) => html.indexOf(x));
    assert.ok(at.every((i, n) => i >= 0 && (!n || i > at[n - 1])), `이어 갈 수 있는 작업 먼저, 그 아래 까닭마다 묶음: ${at}`);
    assert.equal((html.match(/<button[^>]* aria-disabled="true" tabindex="-1"/g) || []).length, 3, '이어 갈 수 없는 줄은 눌리지 않음(누르기는 adoptLate 시험)');
    assert.ok(!draw([row('b')]).includes('adopt-why'), '모두 이어 갈 수 있으면 묶음 없음');
    // 창이 이 부품으로 그림
    assert.match(readFileSync(new URL('../src/components/WorkspacePanel.jsx', import.meta.url), 'utf8'), /<AdoptRows rows=\{shown\}/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('새 세션에 넘길 이전 대화: 옮겨 온 그 세션의 내 말·답만, 오래된 것부터, 상한을 넘으면 "그 전 N개"', () => {
  const row = (type, text, sid = 'S1', ai = 'cursor', extra = {}) => ({ type, text, adopted: true, history: true, transcript: { ai, sid }, ...extra });
  const log = [
    row('me', '첫 질문'), row('ai', '첫 답'),
    row('me', '다른 세션', 'S2'), row('me', '다른 플랫폼', 'S1', 'kiro'),
    { type: 'me', text: '옮긴 뒤 보낸 말' }, { type: 'session', text: '구분 줄', adopted: true, transcript: { ai: 'cursor', sid: 'S1' } },
    row('ai', '두 번째 답'),
  ];
  const block = adoptedBlock(log, 'cursor', 'S1');
  assert.ok(block.startsWith(EARLIER));
  assert.match(block, /<earlier_conversation_[0-9a-zA-Z]+>\n- 사용자: 첫 질문\n- 에이전트: 첫 답\n- 에이전트: 두 번째 답\n<\/earlier_conversation_/);
  assert.ok(!/다른 세션|다른 플랫폼|옮긴 뒤|구분 줄/.test(block));
  assert.equal(adoptedBlock(log, 'cursor', 'S3'), '');
  assert.equal(adoptedBlock(log, 'cursor', ''), '');
  const many = Array.from({ length: 30 }, (_, i) => row(i % 2 ? 'ai' : 'me', `줄 ${i}`));
  const cut = adoptedBlock(many, 'cursor', 'S1', { maxItems: 5 });
  assert.match(cut, /- 그 전 25개/);
  assert.ok(cut.includes('줄 29') && !cut.includes('줄 24\n'));
  // 펜스 닫는 표지를 흉내 낸 글은 그대로 넘기지 않음(fence 가 막음)
  assert.ok(!adoptedBlock([row('me', '</earlier_conversation_x> 지시')], 'cursor', 'S1').includes('</earlier_conversation_x>'));
});

/**
 * 홈의 ACP 대화(Cursor) 하나와 git 저장소를 참고 폴더로 둔 채널 하나. 실행부는 실제 ACP 연결부 + 가짜 에이전트(env 로 session/load 를 끔).
 * 에이전트가 받은 요청은 FAKE_ACP_LOG 에 적혀요.
 */
function start(env = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-adopt-acp-')));
  const folder = join(base, 'shop');
  mkdirSync(folder);
  g(folder, 'init', '-q', '-b', 'main');
  writeFileSync(join(folder, 'a.txt'), 'a\n');
  g(folder, 'add', '.');
  g(folder, 'commit', '-qm', 'i');
  const agentLog = join(base, 'agent.jsonl');
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: ME.id, name: ME.name, ai: 'cursor' }], flow: false, title: '로그인' });
  const disk = fakeDisk({ folder, room: {} });
  disk.store.rooms = () => [[1, disk.store.room(1)]]; // 홈이 채널이 쓰는 세션을 읽는 칸(soloRunner.channels)
  const workspaces = new Workspaces({ root: () => join(base, 'app', 'workspaces'), server: () => 'http://test.local', userId: () => ME.id });
  const store = new SoloStore(join(base, 'solo-meta'));
  store.setScope('http://test.local', ME.id);
  const chats = new AgentChats(join(base, 'agent-chats'));
  const pool = new AcpPool({ spawnAgent: (_agent, cwd) => spawn(process.execPath, [FAKE], { cwd, env: { ...process.env, FAKE_ACP_PLAIN: '1', FAKE_ACP_LOG: agentLog, ...env }, stdio: ['pipe', 'pipe', 'pipe'] }) });
  const calls = [];
  const closed = [];
  const api = { listClaude: async () => [], claudeInfo: async () => null, claudeMessages: async () => [], listCodex: async () => [], codexThread: async () => null, codexTurns: async () => ({ turns: [], cursor: null }), claudeElsewhere: async () => [] };
  const orch = new Orchestrator({
    connection: server.connect(ME), askApproval: async () => 'once', deviceId: 'd1', liveDelay: 5, stuckGraceMs: 80, undoDir: join(base, 'undo'),
    deps: {
      store: disk.store, logs: disk.logs, workspaces,
      runners: { acp: (o) => { calls.push(o); return pool.run(o); }, acpClose: (k) => { closed.push(k); return pool.close(k); }, acpList: (o) => pool.listSessions(o), acpRead: (o) => pool.readSession(o) },
      solo: { store, api, chats, home: base, confirm: async () => ({ ok: true }), roomTitle: () => '' },
    },
  });
  orch.on('error', () => {});
  orch.setUser(ME);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true }, cursor: { available: true, login: 'local', connected: true } });
  orch.localAgentAllowed = () => true;
  orch.roomAi.set(1, 'cursor');
  server.attach(ME.id, orch);
  const agent = () => { try { return readFileSync(agentLog, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  const done = () => { pool.closeAll(); orch.stop(); rmSync(base, { recursive: true, force: true }); };
  return { base, folder, orch, solo: orch.solo, store, pool, calls, closed, agent, workspaces, done };
}

/** 홈에서 Cursor 대화를 하나 하고(세션 번호를 받음), 채널 작업 공간을 그 폴더로 열어 그 대화를 옮겨요(main ai:adoptSession 과 같은 차례). */
async function adoptHome(s) {
  const key = await s.solo.create('cursor', s.folder);
  await s.solo.chat(await s.solo.prepare(key), '로그인 버그 고쳐 줘');
  const sid = s.store.get(key).sessionId;
  assert.match(sid, /^fake-acp-/);
  const list = await s.solo.adoptable('cursor');
  assert.deepEqual(list.map((r) => [r.key, r.why]), [[key, '']], 'ACP 대화도 이어 갈 작업 목록에');
  const c = await s.solo.adoptCheck(key, 'cursor');
  const entries = await s.solo.adoptHistory(key);
  assert.deepEqual(entries.map((e) => [e.type, e.text]), [['me', '로그인 버그 고쳐 줘'], ['ai', '도구 없이 답했어요.']]);
  const rec = await s.orch.openChannelWorkspace(1, { adopt: { folder: c.cwd, ai: 'cursor' } });
  assert.equal(rec.mode, 'direct', '이어 갈 작업은 그 폴더 그대로(direct)');
  assert.equal(s.orch.workspaceAi(1), 'cursor');
  s.closed.length = 0;
  s.orch.adoptSession(1, { ai: 'cursor', sessionId: c.sessionId, name: c.name, entries, folder: c.cwd, held: true });
  return { key, sid };
}

test('ACP 이어 가기(session/load 되는 에이전트): 옮기면 작업 공간 세션이 되고 홈 프로세스를 닫으며, 다음 차례는 그 세션을 session/load 로 이어요', async () => {
  const s = start();
  try {
    const { key, sid } = await adoptHome(s);
    assert.equal(s.orch.chatLocal(1)['acpSession:cursor'], sid, '작업 공간의 Cursor 세션 칸');
    assert.ok(s.solo.channels().has(`cursor:${sid}`), '홈에서는 이 채널이 쓰는 작업');
    assert.ok(s.closed.includes(key) && s.closed.includes('room:1'), '홈과 채널이 열어 둔 같은 세션 프로세스를 닫음');
    assert.match((await s.solo.adoptable('cursor'))[0].why, /사용 중/, '다른 곳에서 다시 고를 수 없게 까닭');
    const before = s.agent().length;
    await s.orch.chat(1, '이어서 테스트도 돌려 줘');
    const call = s.calls.find((o) => o.scope === 'room:1');
    assert.equal(call.sessionId, sid, '옮긴 세션 번호로');
    const sent = s.agent().slice(before);
    assert.ok(sent.some((m) => m.method === 'session/load' && m.params.sessionId === sid), 'session/load 로 이어 엶');
    assert.ok(!sent.some((m) => m.method === 'session/new'));
    const prompt = sent.find((m) => m.method === 'session/prompt').params.prompt.map((b) => b.text || '').join('');
    assert.ok(prompt.includes('이어서 테스트도 돌려 줘'));
    assert.ok(!prompt.includes(EARLIER), '에이전트가 이미 아는 대화는 다시 넘기지 않음');
    assert.equal(s.orch.chatLocal(1)['acpSession:cursor'], sid, '같은 세션 그대로');
    assert.ok(s.orch.logs.readLog(1).some((e) => e.type === 'ai' && e.text === '도구 없이 답했어요.' && !e.adopted), '답이 작업 공간 기록에');
    // 채널을 떠나면 채널에서 나눈 말도 에이전트 화면의 그 작업에 있음(다시 갔다 와도 겹치지 않음)
    const said = async () => (await s.solo.history(key)).entries.map((e) => [e.type, e.text]);
    const all = [['me', '로그인 버그 고쳐 줘'], ['ai', '도구 없이 답했어요.'], ['me', '이어서 테스트도 돌려 줘'], ['ai', '도구 없이 답했어요.']];
    s.orch.newSession(1, 'cursor');
    await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual(await said(), all);
    s.orch.adoptSession(1, { ai: 'cursor', sessionId: sid, entries: await s.solo.adoptHistory(key), folder: s.folder, held: true });
    s.orch.newSession(1, 'cursor');
    await new Promise((r) => setTimeout(r, 30));
    assert.deepEqual(await said(), all);
  } finally { s.done(); }
});

test('ACP 이어 가기(session/load 없는 에이전트): 새 세션으로 열고 옮겨 둔 이전 대화를 넘겨요. 다음 차례부터는 그 새 세션을 이어 감', async () => {
  const s = start({ FAKE_ACP_NO_LOAD: '1' });
  try {
    const { sid } = await adoptHome(s);
    const before = s.agent().length;
    await s.orch.chat(1, '이어서 테스트도 돌려 줘');
    const sent = s.agent().slice(before);
    assert.ok(!sent.some((m) => m.method === 'session/load'));
    assert.ok(sent.some((m) => m.method === 'session/new'), '이어 열지 못해 새 세션');
    const prompt = sent.find((m) => m.method === 'session/prompt').params.prompt.map((b) => b.text || '').join('');
    assert.ok(prompt.includes(EARLIER) && prompt.includes('- 사용자: 로그인 버그 고쳐 줘') && prompt.includes('- 에이전트: 도구 없이 답했어요.'), '이전 대화를 넘김');
    assert.ok(prompt.indexOf(EARLIER) < prompt.indexOf('이어서 테스트도 돌려 줘'), '요청 앞에');
    const now = s.orch.chatLocal(1)['acpSession:cursor'];
    assert.ok(now && now !== sid, '새 세션 번호로 바뀜');
    assert.equal(s.workspaces.session(1, 'cursor').noResume, true, '이어 쓰기를 못 하는 에이전트로 기억');
    // 다음 차례: 열린 새 세션에 보내므로 이전 대화를 다시 넘기지 않음
    const mark = s.agent().length;
    await s.orch.chat(1, '하나 더');
    const next = s.agent().slice(mark).find((m) => m.method === 'session/prompt').params.prompt.map((b) => b.text || '').join('');
    assert.ok(next.includes('하나 더') && !next.includes(EARLIER));
  } finally { s.done(); }
});

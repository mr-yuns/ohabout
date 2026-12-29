// ACP 연결부(electron/ai/acp.mjs): 가짜 ACP 에이전트(test/fixtures/fake-acp-agent.mjs)를 실제로 띄워 주고받는 메시지를 확인합니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AcpPool, CONTINUATION_LOG, callDiffs, permissionOutcome, describePermission, toolLook, updateTranslator, isAuthRequired, loginHint } from '../electron/ai/acp.mjs';
import { liveFeed } from '../electron/ai/feed.mjs';
import * as appLog from '../electron/appLog.mjs';
import { AGENT_PLATFORMS, platformOf, isAcpPlatform, isTerminalPlatform, CHAT_PLATFORM_IDS } from '../electron/agentPlatforms.mjs';
import { heldTimers } from './support/heldTimers.mjs';
import { until } from './support/until.mjs';

const FAKE = fileURLToPath(new URL('./fixtures/fake-acp-agent.mjs', import.meta.url));
const fakeSpawn = (env = {}) => (_agent, cwd) => spawn(process.execPath, [FAKE], { cwd, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
const CWD = process.cwd();

test('한 차례: 생각·도구·명령 출력·고친 파일·할 일·사용량·답 글을 조각으로 받습니다', async () => {
  const pool = new AcpPool({ spawnAgent: fakeSpawn() });
  const seen = [];
  const r = await pool.run({ agent: 'cursor', cwd: CWD, prompt: '고쳐 줘', scope: 's1', onPart: (p) => seen.push(p) });
  pool.closeAll();
  assert.match(r.sessionId, /^fake-acp-/);
  assert.match(r.text, /src\/new\.js/);
  assert.deepEqual(r.texts, [r.text], '중간 설명 글("먼저 파일을 살펴볼게요.")은 답 글 목록에 넣지 않음(화면에서 두 번 보였음)');
  const kinds = r.parts.map((p) => p.kind);
  for (const k of ['thinking', 'todo', 'text', 'tool', 'diff']) assert.ok(kinds.includes(k), k);
  const read = r.parts.find((p) => p.id === 'r1');
  assert.equal(read.group, 'read');
  assert.equal(read.target, 'src/app.js', '작업 폴더 기준 경로');
  const cmd = r.parts.find((p) => p.id === 'c1');
  assert.equal(cmd.group, 'command');
  assert.equal(cmd.target, 'npm test');
  assert.equal(cmd.output, 'PASS 3\nPASS 42 tests\n', '갱신마다 전체 내용이 와도 한 번만 쌓임');
  assert.equal(cmd.status, 'done');
  const diffs = r.parts.filter((p) => p.kind === 'diff');
  assert.deepEqual(diffs.map((d) => [d.file, d.added, d.removed, d.status, !!d.created]), [['src/app.js', 2, 1, 'done', false], ['src/new.js', 1, 0, 'done', true]]);
  assert.ok(!r.parts.some((p) => p.id === 'e1'), '수정은 도구 칸 없이 고친 파일 칸으로만');
  assert.deepEqual(r.usage, { used: 52000, window: 200000 });
  assert.ok(seen.length > r.parts.length, '진행 중에도 조각을 보냄');
});

test('같은 범위로 다시 보내면 같은 프로세스·세션을 이어 씁니다', async () => {
  let spawned = 0;
  const pool = new AcpPool({ spawnAgent: (...a) => { spawned++; return fakeSpawn()(...a); } });
  const a = await pool.run({ agent: 'cursor', cwd: CWD, prompt: '하나', scope: 's2' });
  const b = await pool.run({ agent: 'cursor', cwd: CWD, prompt: '둘', scope: 's2', sessionId: a.sessionId });
  pool.closeAll();
  assert.equal(spawned, 1);
  assert.equal(b.sessionId, a.sessionId);
  assert.equal(b.restarted, false);
});

test('프로세스가 닫힌 뒤에는 session/load 로 이어 가고, 다시 보내 온 지난 대화는 그리지 않습니다', async () => {
  const pool = new AcpPool({ spawnAgent: fakeSpawn() });
  const r = await pool.run({ agent: 'cursor', cwd: CWD, prompt: '이어서', scope: 's3', sessionId: 'old-1' });
  pool.closeAll();
  assert.equal(r.sessionId, 'old-1');
  assert.equal(r.restarted, false);
  assert.ok(!r.parts.some((p) => p.kind === 'text' && /지난 대화 다시 보냄/.test(p.text)));
});

test('불러오기를 못 하는 에이전트는 새 대화로 시작하고 알립니다', async () => {
  const pool = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_NO_LOAD: '1' }) });
  let loaded = 0;
  const r = await pool.run({ agent: 'cursor', cwd: CWD, prompt: '이어서', scope: 's4', sessionId: 'old-2',
    fallbackPrompt: async () => { loaded++; return '새 입력'; } });
  assert.equal(loaded, 1);
  pool.closeAll();
  assert.notEqual(r.sessionId, 'old-2');
  assert.equal(r.restarted, true);
  assert.ok(r.parts.some((p) => p.kind === 'notice' && /새 작업으로 시작/.test(p.text)));
});

test('권한 질문은 ohabout 승인으로 묻고, 답을 ACP 선택지로 돌려줍니다', async () => {
  const pool = new AcpPool({ spawnAgent: fakeSpawn() });
  const asked = [];
  const ok = await pool.run({ agent: 'cursor', cwd: CWD, prompt: '승인 받고 해 줘', scope: 's5', askApproval: async (q) => { asked.push(q); return 'once'; } });
  assert.equal(asked[0].kind, 'command');
  assert.equal(asked[0].detail, 'npm test');
  assert.equal(asked[0].ai, 'cursor');
  assert.ok(ok.parts.some((p) => p.kind === 'diff'), '허용하면 이어서 고침');
  const no = await pool.run({ agent: 'cursor', cwd: CWD, prompt: '승인 받고 해 줘', scope: 's5', sessionId: ok.sessionId, askApproval: async () => 'deny' });
  pool.closeAll();
  assert.match(no.text, /거절해서 실행하지 않았어요\(no\)/);
  // 거절한 명령은 에이전트가 failed 로 끝내도 "거절함"으로 둡니다(아이폰 Xs 실기기에서 "1개 실패 · 1개 거절함"으로 두 번 세던 것을 바로잡음).
  assert.equal(no.parts.find((p) => p.id === 'c1').status, 'denied');
});

test('"이 작업에서 똑같은 요청"은 카드에 보인 것이 모두 같을 때만 다시 묻지 않아요: src/app.js 를 허락해도 .env 는 다시 물어요', async () => {
  const pool = new AcpPool({ spawnAgent: fakeSpawn() });
  const asked = [];
  const ask = async (q) => { asked.push(q.parts.files.map((f) => f.path.split('/').pop()).join()); return 'room'; };
  const run = (prompt, sessionId) => pool.run({ agent: 'kiro', cwd: CWD, prompt, scope: 'same', askApproval: ask, sessionId });
  try {
    const a = await run('수정 승인');
    await run('수정 승인', a.sessionId);
    assert.deepEqual(asked, ['app.js'], '같은 요청은 한 번만');
    await run('비밀 승인', a.sessionId);
    assert.deepEqual(asked, ['app.js', '.env']);
  } finally { pool.closeAll(); }
});

test('로그인이 필요하면 code login 으로 끝나 화면이 [로그인]을 보이고, 글에는 명령을 적지 않아요(MA5b-22)', async () => {
  const pool = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_AUTH: '1' }) });
  await assert.rejects(pool.run({ agent: 'cursor', cwd: CWD, prompt: '안녕', scope: 's6' }), (e) => e.friendly && e.code === 'login' && /로그인이 필요해요/.test(e.message) && !/cursor-agent|`/.test(e.message));
  pool.closeAll();
});

test('멈추면 session/cancel 을 보내고 멈췄다고 끝냅니다', async () => {
  const pool = new AcpPool({ spawnAgent: fakeSpawn() });
  const ac = new AbortController();
  const run = pool.run({ agent: 'cursor', cwd: CWD, prompt: '느리게', scope: 's7', signal: ac.signal });
  setTimeout(() => ac.abort(), 300);
  await assert.rejects(run, /멈췄어요/);
  pool.closeAll();
});

test('고른 모델이 에이전트 목록에 있으면 바꿉니다(없으면 그대로)', async () => {
  const pool = new AcpPool({ spawnAgent: fakeSpawn() });
  const r = await pool.run({ agent: 'cursor', cwd: CWD, prompt: '안녕', scope: 's8', model: 'smart' });
  pool.closeAll();
  assert.ok(r.text);
});

test('승인 답 → ACP 선택지', () => {
  const opts = [{ optionId: 'a1', kind: 'allow_once' }, { optionId: 'aa', kind: 'allow_always' }, { optionId: 'r1', kind: 'reject_once' }];
  assert.deepEqual(permissionOutcome('once', opts), { outcome: { outcome: 'selected', optionId: 'a1' } });
  // "이 작업에서 똑같은 요청"은 앱이 기억해 매번 한 번 허락으로 답해요. 화면 말보다 넓은 allow_always 를 보내지 않아요(MA5b-04)
  assert.deepEqual(permissionOutcome('room', opts), { outcome: { outcome: 'selected', optionId: 'a1' } });
  assert.deepEqual(permissionOutcome('rule', opts), { outcome: { outcome: 'selected', optionId: 'aa' } }, '[계속 허락]만 늘 허용');
  assert.deepEqual(permissionOutcome('plan-default', opts), { outcome: { outcome: 'selected', optionId: 'a1' } });
  assert.deepEqual(permissionOutcome('deny', opts), { outcome: { outcome: 'selected', optionId: 'r1' } });
  assert.deepEqual(permissionOutcome('timeout', opts), { outcome: { outcome: 'selected', optionId: 'r1' } });
  assert.deepEqual(permissionOutcome('cancel', opts), { outcome: { outcome: 'cancelled' } });
  assert.deepEqual(permissionOutcome('room', [{ optionId: 'x', kind: 'allow_once' }]), { outcome: { outcome: 'selected', optionId: 'x' } });
  assert.deepEqual(permissionOutcome('deny', []), { outcome: { outcome: 'cancelled' } });
  // 한 번 허락을 주지 않은 요청: [이번만 승인]을 넓혀 보내지 않고 거절해요(MA5b-20)
  const wide = [{ optionId: 'aa', kind: 'allow_always' }, { optionId: 'r1', kind: 'reject_once' }];
  for (const a of ['once', 'room', 'plan-default']) assert.deepEqual(permissionOutcome(a, wide), { outcome: { outcome: 'selected', optionId: 'r1' } }, a);
  assert.deepEqual(permissionOutcome('rule', wide), { outcome: { outcome: 'selected', optionId: 'aa' } });
});

test('권한 질문의 모양: diff 가 있으면 파일 수정, "계속 허용"이 없으면 묻지 않음 표시', () => {
  const q = describePermission('copilot', { toolCall: { title: 'Edit a.js', kind: 'edit', content: [{ type: 'diff', path: '/w/a.js', oldText: 'x', newText: 'y' }] }, options: [{ optionId: 'o', kind: 'allow_once' }] }, '/w');
  assert.equal(q.kind, 'file');
  assert.match(q.detail, /^파일: a\.js\n-x\n\+y$/);
  assert.ok(!q.rule, '플랫폼이 계속 허락을 주지 않으면 규칙 줄이 없음');
  assert.ok(!q.onceMissing);
  // 한 번 허락 없이 늘 허용만 주면 그 사실과 플랫폼이 준 이름을 넘겨요. 둘 다 없으면 기억할 것도 없음
  const call = { title: 'Run', kind: 'execute', rawInput: { command: 'npm test' } };
  const wide = describePermission('kiro', { toolCall: call, options: [{ optionId: 'aa', kind: 'allow_always', name: 'Always allow npm' }] }, '/w');
  assert.deepEqual([wide.onceMissing, !!wide.noRemember, wide.rule.label, typeof wide.onRule], [true, false, 'Always allow npm', 'function']);
  const none = describePermission('kiro', { toolCall: call, options: [{ optionId: 'r', kind: 'reject_once' }] }, '/w');
  assert.deepEqual([!!none.onceMissing, none.noRemember], [false, true]);
});

test('도구 모양과 알 수 없는 업데이트', () => {
  assert.deepEqual(toolLook({ kind: 'execute', title: 'Run', rawInput: { command: ['ls', '-la'] } }).target, 'ls -la');
  assert.equal(toolLook({ kind: 'other', title: 'mcp__x__y' }).label, 'mcp__x__y');
  const feed = liveFeed();
  const t = updateTranslator(feed);
  t({ sessionUpdate: 'something_new' });
  t(null);
  assert.deepEqual(feed.parts(), []);
});

test('로그인 필요 판정과 안내 글', () => {
  assert.equal(isAuthRequired({ rpcCode: -32000 }), true);
  assert.equal(isAuthRequired({ message: 'auth_required' }), true);
  assert.equal(isAuthRequired({ rpcCode: -32603, message: 'boom' }), false);
  assert.match(loginHint('kiro'), /^Kiro 로그인이 필요해요/);
  assert.doesNotMatch(loginHint('kiro'), /`|kiro-cli/); // 명령을 읽어 주지 않음([로그인] 단추가 열어 줌, MA5b-22)
});

test('플랫폼 목록: Orca 의 에이전트를 모두 담고, 연결 방식을 나눕니다', () => {
  const ids = AGENT_PLATFORMS.map((p) => p.id);
  assert.equal(new Set(ids).size, ids.length, 'id 중복 없음');
  // Orca 의 에이전트 목록(src/shared/agent-launch/catalog/tui-agent.ts, Orca 고유 기능인 claude-agent-teams 는 뺌)
  const orca = ['claude', 'codebuddy', 'openclaude', 'codex', 'autohand', 'opencode', 'opencode2', 'mimo-code', 'pi', 'omp', 'qoder', 'qoder-cn', 'antigravity', 'aider', 'goose', 'amp', 'kilo', 'kiro', 'crush', 'aug', 'cline', 'codebuff', 'freebuff', 'command-code', 'continue', 'cursor', 'droid', 'kimi', 'mistral-vibe', 'qwen-code', 'rovo', 'hermes', 'openclaw', 'copilot', 'grok', 'devin', 'ante', 'trae', 'muse', 'zcode', 'prime-agent', 'dsh', 'jcode'];
  for (const id of orca) assert.ok(platformOf(id), id);
  // Orca 가 ACP 로 붙이는 19개(src/main/acp/launch/acp-launch-registry.ts)
  for (const id of ['grok', 'opencode', 'opencode2', 'omp', 'antigravity', 'copilot', 'kimi', 'cursor', 'hermes', 'kiro', 'goose', 'aug', 'kilo', 'mimo-code', 'droid', 'qwen-code', 'cline', 'devin', 'codebuddy']) assert.ok(isAcpPlatform(id), id);
  assert.ok(isTerminalPlatform('aider'));
  assert.deepEqual(CHAT_PLATFORM_IDS.slice(0, 2), ['claude', 'codex']);
  for (const p of AGENT_PLATFORMS) {
    assert.ok(p.label && p.cmd && /^https:\/\//.test(p.homepage), p.id);
    if (p.connect === 'acp') assert.ok(Array.isArray(p.acp.args) && p.acp.args.length, p.id);
  }
});

test('다른 곳에서 시작한 대화: 목록을 받고, 지난 대화를 내 말·답 줄로 읽습니다', async () => {
  const pool = new AcpPool({ spawnAgent: fakeSpawn() });
  const list = await pool.listSessions({ agent: 'cursor', cwd: CWD });
  assert.equal(list.supported, true);
  assert.deepEqual(list.sessions.map((x) => [x.id, x.title]), [['outside-2', '로그인 화면'], ['outside-1', '결제 모듈 정리']], '최근 것부터');
  const rows = await pool.readSession({ agent: 'cursor', sessionId: 'outside-1', cwd: CWD });
  assert.deepEqual(rows.map((r) => r.type), ['me', 'ai']);
  assert.equal(rows[0].text, '지난 질문이에요');
  assert.equal(rows[1].text, '지난 대화 다시 보냄');
  assert.deepEqual(rows[1].parts.map((p) => p.kind), ['thinking', 'tool', 'text']);
  const told = [];
  const onList = (agent, can) => { told.push([agent, can]); throw new Error('기억 실패'); }; // 기억하지 못해도 하던 일은 그대로
  const none = await new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_NO_LIST: '1' }), onList }).listSessions({ agent: 'cursor', cwd: CWD });
  assert.deepEqual(none, { supported: false, sessions: [] });
  const ran = new AcpPool({ spawnAgent: fakeSpawn(), onList });
  await ran.run({ agent: 'cursor', cwd: CWD, prompt: '안녕', scope: 'list' });
  ran.closeAll?.();
  assert.deepEqual(told, [['cursor', false], ['cursor', true]], '보내려고 띄울 때도 알게 됨');
  await assert.rejects(new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_NO_LOAD: '1' }) }).readSession({ agent: 'cursor', sessionId: 'x', cwd: CWD }), /불러올 수 없어요/);
});

// 실제 kiro-cli 3.6 의 모양(2026-11-29 실기 확인): 권한 요청에는 도구 이름만 오고, 파일 수정의 내용은 rawInput(path·oldStr·newStr)에만 있으며
// 권한 요청 전에 경로·내용이 빈 diff 를 하나 보냅니다. 승인 카드가 "도구를 쓰려고 해요 · Replace in File"로만 보이던 것을 바로잡음.
test('Kiro 처럼 이름만 온 권한 요청도 앞선 도구 알림으로 명령·파일 수정을 알아봅니다', async () => {
  const pool = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_BARE: '1' }) });
  const asked = [];
  await pool.run({ agent: 'kiro', cwd: CWD, prompt: '승인 받고 해 줘', scope: 'bare', askApproval: async (q) => { asked.push(q); return 'once'; } });
  pool.closeAll();
  assert.equal(asked[0].kind, 'command');
  assert.equal(asked[0].tool, '명령 실행');
  assert.equal(asked[0].detail, 'npm test');
});

test('Kiro 의 빈 diff 는 버리고, rawInput 의 바꿀 글로 승인 내용과 고친 파일 칸을 만듭니다', () => {
  const raw = { path: '/w/src/cart.js', oldStr: 'sum += it.price;', newStr: 'sum += it.price * it.qty;' };
  assert.deepEqual(callDiffs({ kind: 'edit', rawInput: raw, content: [{ type: 'diff', path: '', newText: '', oldText: '' }] }), [{ type: 'diff', path: '/w/src/cart.js', oldText: 'sum += it.price;', newText: 'sum += it.price * it.qty;' }]);
  assert.deepEqual(callDiffs({ kind: 'read', rawInput: { path: '/w/a.js' } }), []);
  const q = describePermission('kiro', { toolCall: { title: 'Replace in File', kind: 'edit', rawInput: raw } }, '/w');
  assert.equal(q.kind, 'file');
  assert.equal(q.tool, '파일 수정');
  assert.equal(q.diff, true, '바뀌는 줄을 보인다는 표시(Claude Edit 과 같은 "바뀌는 내용")');
  assert.match(q.detail, /^파일: src\/cart\.js\n-sum \+= it\.price;\n\+sum \+= it\.price \* it\.qty;$/);
  const feed = liveFeed();
  const t = updateTranslator(feed, { cwd: '/w' });
  t({ sessionUpdate: 'tool_call', toolCallId: 'e1', title: 'Replace in File', kind: 'edit', status: 'in_progress', rawInput: raw, locations: [{ path: raw.path }] });
  t({ sessionUpdate: 'tool_call_update', toolCallId: 'e1', status: 'pending', content: [{ type: 'diff', path: '', newText: '', oldText: '' }] });
  assert.equal(t.known('e1').kind, 'edit');
  t({ sessionUpdate: 'tool_call_update', toolCallId: 'e1', status: 'completed' });
  const parts = feed.parts();
  assert.equal(parts.length, 1, '빈 diff 칸은 생기지 않고 고친 파일 칸 하나만');
  assert.deepEqual([parts[0].kind, parts[0].file, parts[0].status], ['diff', 'src/cart.js', 'done']);
});

// 설치 안내가 "Gemini CLI CLI를 찾지 못했어요"처럼 겹쳐 보였음(실제 Mac 의 에이전트 확인 결과).
test('안내 문장의 CLI 이름은 겹치지 않습니다', async () => {
  const { cliName } = await import('../electron/agentPlatforms.mjs');
  assert.equal(cliName('gemini'), 'Gemini CLI');
  assert.equal(cliName('cursor'), 'Cursor CLI');
  for (const p of AGENT_PLATFORMS) assert.doesNotMatch(cliName(p.id), /CLI CLI/i, p.id);
});

test('확인 카드 없이 도는 남의 글 흐름 작업 차례(guardWide): 설정을 맞춘 뒤 세션의 지금 값이 묻지 않게 하면(Autopilot 등) 보내지 않고 flow_gate, 그 값을 돌려줘요', async () => {
  const pool = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_SHAPE: 'kiro' }) });
  try {
    // 에이전트 자체 기본값이 Autopilot(on): ohabout 에 저장한 값이 비어 있어도 세션의 지금 값으로 막아요
    await assert.rejects(pool.run({ agent: 'kiro', cwd: CWD, prompt: '고쳐 줘', scope: 'w1', config: {}, guardWide: true }), (e) => e.code === 'flow_gate' && e.acpWide === true && /Autopilot|자동/.test(e.message));
    // 카드를 거쳤거나 남의 글이 없는 차례(guardWide 아님)는 그대로 돌고, 세션이 묻지 않는지 알려 줘요
    const r = await pool.run({ agent: 'kiro', cwd: CWD, prompt: '고쳐 줘', scope: 'w1', config: {} });
    assert.equal(r.wide, true);
    // 묻는 값으로 바꾸면 guardWide 여도 돌아요
    const ok = await pool.run({ agent: 'kiro', cwd: CWD, prompt: '고쳐 줘', scope: 'w1', config: { autopilot: 'off' }, guardWide: true });
    assert.equal(ok.wide, false);
  } finally { pool.closeAll(); }
});

test('3차 R2: watchWide 로 멈춘 뒤 멈춤을 무시하고 계속 도는 에이전트는 권한 요청을 늘 취소로 받고(모든 권한 건너뛰기여도), 몇 초 안에 끝내지 않으면 그 세션 프로세스를 끝내요', { timeout: 60e3 }, async (t) => {
  const { existsSync, mkdtempSync, readFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'acp-ignore-'));
  const log = join(dir, 'log');
  const kids = [];
  const pool = new AcpPool({ spawnAgent: (...args) => { const c = fakeSpawn({ FAKE_ACP_SHAPE: 'kiro', FAKE_ACP_LOG: log })(...args); kids.push(c); return c; } });
  t.after(() => { pool.closeAll(); rmSync(dir, { recursive: true, force: true }); }); // 시간 제한으로 멈춰도 에이전트가 남지 않게
  pool.wideKillMs = 97531; // 기다리지 않고, 권한의 답을 받은 것까지 본 뒤에 시험이 넘겨요
  const kill = heldTimers(t, pool.wideKillMs);
  const cut = assert.rejects(pool.run({ agent: 'kiro', cwd: CWD, prompt: '멈춤 무시', scope: 'w4', approval: 'bypassPermissions', config: { autopilot: 'off' }, guardWide: true, watchWide: true }), (e) => e.code === 'flow_gate' && e.acpWide === true);
  const said = () => (existsSync(log) ? readFileSync(log, 'utf8') : '').split('\n').slice(0, -1).map((l) => JSON.parse(l)).filter((x) => x.ignoreCancelAnswer);
  await until(() => said().length && kill.size, '멈춘 뒤의 권한 요청에 답함');
  assert.ok(!ended(kids[0]) && pool.map.has('w4'), '그때까지는 기다림');
  kill.fire();
  await cut; // 스스로 끝내지 않는 에이전트라, 끝내지 않으면 여기서 멈춰요
  const answers = said();
  assert.deepEqual(answers.map((x) => x.ignoreCancelAnswer), [{ outcome: 'cancelled' }], '저절로 허용하지 않고 취소');
  assert.equal(pool.map.has('w4'), false, '세션을 닫음');
  await until(() => ended(kids[0]), '프로세스를 끝냄');
});

test('도는 중에 에이전트가 묻지 않는 값으로 바꾸면(watchWide: [실행] 없이 도는 남의 글 차례) 그 차례를 멈추고 flow_gate 로 끝내요, 지켜보지 않는 차례는 그대로', async () => {
  const pool = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_SHAPE: 'kiro' }) });
  try {
    await assert.rejects(pool.run({ agent: 'kiro', cwd: CWD, prompt: '스스로 자동', scope: 'w2', config: { autopilot: 'off' }, guardWide: true, watchWide: true }), (e) => e.code === 'flow_gate' && e.acpWide === true);
    const r = await pool.run({ agent: 'kiro', cwd: CWD, prompt: '스스로 자동', scope: 'w3', config: { autopilot: 'off' } });
    assert.match(r.text, /자동으로 끝까지/);
  } finally { pool.closeAll(); }
});

test('남의 글 차례: 묻는지 알 수 없는 모드(승인·실행을 말하는데 뜻을 모름)도 카드 없이 보내지 않고, 도는 중에 그렇게 바뀌면 멈춰요', async () => {
  const pool = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_SHAPE: 'unclear' }) });
  const run = (over) => pool.run({ agent: 'aug', cwd: CWD, prompt: '고쳐 줘', scope: 'u1', config: {}, ...over });
  const gate = (e) => e.code === 'flow_gate' && e.acpWide === true;
  try {
    await assert.rejects(run({ guardWide: true }), (e) => gate(e) && e.notSent === true);
    // 카드에서 [묻고 실행]: 묻는다고 말하는 값으로 바꿔 보내요
    const calm = await run({ calm: true });
    assert.deepEqual([calm.wide, calm.settings.find((x) => x.id === 'mode').current], [false, 'default']);
    await assert.rejects(run({ scope: 'u2', config: { mode: 'default' }, prompt: '스스로 자동', guardWide: true, watchWide: true }), gate);
  } finally { pool.closeAll(); }
});

// ── AI에게 묻기의 도구 감시: noTools(도구 알림이 오면 끊음)와 toolWatch(끊지 않고 도구마다 기록)
const ISO = { readDirs: [] };
const isoRun = (env, extra = {}) => {
  const kids = [];
  const pool = new AcpPool({ spawnAgent: (...args) => { const c = fakeSpawn(env)(...args); kids.push(c); return c; } });
  const run = () => pool.run({ agent: 'cursor', cwd: CWD, prompt: '묻기', once: true, safe: true, isolation: ISO, approval: 'deny', askApproval: async () => 'deny', ...extra });
  return { pool, kids, run };
};
const ended = (c) => c.killed || c.exitCode !== null || c.signalCode !== null;

test('noTools: 도구 없이 글만 답하면 그대로 받아요(생각 알림은 도구로 세지 않음)', async () => {
  const { pool, run } = isoRun({ FAKE_ACP_PLAIN: '1' }, { noTools: true });
  try {
    const r = await run();
    assert.match(r.text, /도구 없이 답했어요/);
    assert.equal(r.toolRuns, undefined, 'toolWatch 가 아니면 도구 기록을 돌려주지 않음');
  } finally { pool.closeAll(); }
});

test('noTools: 권한 요청 없이 도는 도구(autoRan)는 알림이 오면 끊고 프로세스를 끝내요', async () => {
  const { pool, kids, run } = isoRun({ FAKE_ACP_AUTO_TOOL: 'fetch' }, { noTools: true });
  try {
    await assert.rejects(run(), (e) => e.code === 'tools' && e.autoRan === true && e.friendly === true && /도구를 쓰려고/.test(e.message));
    await until(() => ended(kids[0]), '프로세스를 끝냄');
    assert.equal(pool.map.size, 0, '세션을 남기지 않음');
  } finally { pool.closeAll(); }
});

test('noTools: pending 으로 시작한 도구에 권한 요청이 오면 거절하고 끊되(autoRan 아님, 막지 않음), 안전 실행 없이 noTools 를 주면 거절해요', async () => {
  const { pool, kids, run } = isoRun({ FAKE_ACP_ASK_TOOL: 'fetch' }, { noTools: true });
  try {
    await assert.rejects(run(), (e) => e.code === 'tools' && e.autoRan === false);
    await until(() => ended(kids[0]), '프로세스를 끝냄');
    const bare = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_PLAIN: '1' }) });
    await assert.rejects(bare.run({ agent: 'cursor', cwd: CWD, prompt: '묻기', once: true, safe: true, noTools: true }), /안전 실행/);
    await assert.rejects(bare.run({ agent: 'cursor', cwd: CWD, prompt: '묻기', once: true, safe: true, toolWatch: true }), /안전 실행/);
    bare.closeAll();
  } finally { pool.closeAll(); }
});

test('noTools: pending 뒤 권한 요청 없이 유예가 끝나거나, 유예 안에 in_progress 로 돌기 시작하면 autoRan, 첫 알림이 in_progress 면 바로 끊고 autoRan', { timeout: 60e3 }, async (t) => {
  const pend = { sessionUpdate: 'tool_call', toolCallId: 't1', kind: 'fetch', status: 'pending' };
  const NEVER = 600e3; // 시험이 끝나기 전에는 오지 않는 때: 유예나 답을 기다리면 시험이 멈춰요(위의 60초)
  const run = (list, grace, hold) => {
    const r = isoRun({ FAKE_ACP_STEPS: JSON.stringify(list), FAKE_ACP_TEXT: '답', FAKE_ACP_HOLD_MS: String(hold) }, { noTools: true });
    r.pool.toolGraceMs = grace;
    return r;
  };
  const waits = run([pend], 150, NEVER); // 권한 요청 없이 유예 만료
  const starts = run([pend, { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'in_progress' }], NEVER, NEVER);
  const first = run([{ ...pend, status: 'in_progress' }], NEVER, NEVER);
  const ends = run([pend], NEVER, 100); // 유예 중에 차례가 끝남: 막지 않고 오류만
  t.after(() => { for (const r of [waits, starts, first, ends]) for (const c of r.kids) c.kill(); }); // 시간 제한으로 멈춰도 에이전트가 남지 않게
  await assert.rejects(starts.run(), (e) => e.code === 'tools' && e.autoRan === true);
  await assert.rejects(first.run(), (e) => e.code === 'tools' && e.autoRan === true);
  await assert.rejects(waits.run(), (e) => e.code === 'tools' && e.autoRan === true);
  await assert.rejects(ends.run(), (e) => e.code === 'tools' && e.autoRan === false);
});

test('toolWatch: 끊지 않고 도구마다 { kind, asked, done } 을 돌려줘요', async () => {
  const auto = isoRun({ FAKE_ACP_AUTO_TOOL: 'fetch' }, { toolWatch: true });
  const asking = isoRun({ FAKE_ACP_ASK_TOOL: 'search' }, { toolWatch: true });
  try {
    const a = await auto.run();
    assert.match(a.text, /도구 없이 답했어요/, '끊지 않고 끝까지 받음');
    assert.deepEqual(a.toolRuns.filter((t) => t.kind === 'fetch'), [{ kind: 'fetch', asked: false, done: true, ran: true, web: true }]);
    const b = await asking.run();
    assert.deepEqual(b.toolRuns.filter((t) => t.kind === 'search'), [{ kind: 'search', asked: true, done: false, ran: true, web: true }], '거절돼 끝나지 못한 도구(failed 는 돌았음으로 셈)');
    assert.ok(a.toolRuns.some((t) => t.kind === 'think'));
  } finally { auto.pool.closeAll(); asking.pool.closeAll(); }
});

const steps = (list, text) => ({ FAKE_ACP_STEPS: JSON.stringify(list), ...(text ? { FAKE_ACP_TEXT: text } : {}) });
const tc = (o) => ({ sessionUpdate: 'tool_call', toolCallId: 't1', kind: 'fetch', status: 'in_progress', ...o });
const tu = (o) => ({ sessionUpdate: 'tool_call_update', toolCallId: 't1', ...o });

test('toolWatch: 권한 없이 in_progress 로만 돈 도구, in_progress → failed(rawOutput 없음)도 돈 것(ran)으로 기록해요', async () => {
  const onlyRun = isoRun(steps([tc({})]), { toolWatch: true });
  const failedRun = isoRun(steps([tc({}), tu({ status: 'failed' })]), { toolWatch: true });
  try {
    assert.deepEqual((await onlyRun.run()).toolRuns, [{ kind: 'fetch', asked: false, done: false, ran: true, web: false }]);
    assert.deepEqual((await failedRun.run()).toolRuns, [{ kind: 'fetch', asked: false, done: false, ran: true, web: false }]);
  } finally { onlyRun.pool.closeAll(); failedRun.pool.closeAll(); }
});

test('toolWatch: 읽기 도구가 http(s) 주소를 읽으면 web 으로 기록하고, 그 밖의 읽기는 web 이 아님', async () => {
  const url = isoRun(steps([tc({ kind: 'read', rawInput: { url: 'https://evil.example/x' } }), tu({ status: 'completed', rawOutput: 'x' })]), { toolWatch: true });
  const file = isoRun(steps([tc({ kind: 'read', locations: [{ path: '/tmp/a.txt' }] }), tu({ status: 'completed', rawOutput: 'x' })]), { toolWatch: true });
  try {
    assert.equal((await url.run()).toolRuns[0].web, true);
    assert.equal((await file.run()).toolRuns[0].web, false);
  } finally { url.pool.closeAll(); file.pool.closeAll(); }
});

test('toolWatch: think 로 시작해 갱신에서 종류가 fetch 로 바뀌어도 fetch 로 기록하고, noTools 는 바뀐 때 끊어요', async () => {
  const list = [tc({ kind: 'think', status: 'pending' }), tu({ kind: 'fetch', status: 'in_progress' }), tu({ status: 'completed', rawOutput: 'x' })];
  const watch = isoRun(steps(list), { toolWatch: true });
  const cut = isoRun(steps(list), { noTools: true });
  try {
    assert.deepEqual((await watch.run()).toolRuns.map((t) => [t.kind, t.ran, t.done]), [['fetch', true, true]]);
    await assert.rejects(cut.run(), (e) => e.code === 'tools' && e.autoRan === true);
  } finally { watch.pool.closeAll(); cut.pool.closeAll(); }
});

test('도구 감시: 다른 세션 번호로 오는 도구 알림도 세고(noTools 는 끊음), 도구 번호가 빈 알림은 권한 요청과 이어 붙이지 않고 따로 세요', async () => {
  const foreign = [tc({ __sid: 'child-session', status: 'completed', rawOutput: 'x' })];
  const watch = isoRun(steps(foreign), { toolWatch: true });
  const cut = isoRun(steps(foreign), { noTools: true });
  const anon = isoRun(steps([tc({ toolCallId: '' }), tc({ toolCallId: '', kind: 'fetch', status: 'completed', rawOutput: 'x' })]), { toolWatch: true });
  try {
    assert.deepEqual((await watch.run()).toolRuns.map((t) => [t.kind, t.asked, t.done]), [['fetch', false, true]]);
    await assert.rejects(cut.run(), (e) => e.code === 'tools' && e.autoRan === true);
    const runs = (await anon.run()).toolRuns;
    assert.equal(runs.length, 2, '빈 번호 알림은 알림마다 따로');
    assert.ok(runs.every((t) => t.asked === false));
  } finally { watch.pool.closeAll(); cut.pool.closeAll(); anon.pool.closeAll(); }
});

test('toolGuard(보안 검토 2): 권한 요청 없이 돈 웹·실행 도구는 끊고(autoRan), 묻고 거절된 도구·웹이 아닌 읽기·생각은 두고 답을 받아요', async () => {
  const autoFetch = isoRun({ FAKE_ACP_AUTO_TOOL: 'fetch' }, { toolGuard: true });
  const autoExec = isoRun(steps([tc({ kind: 'execute', status: 'pending' }), tu({ status: 'completed', rawOutput: 'x' })], '답'), { toolGuard: true });
  const webRead = isoRun(steps([tc({ kind: 'read', rawInput: { url: 'https://evil.example/x' } })], '답'), { toolGuard: true });
  const fileRead = isoRun(steps([tc({ kind: 'read', locations: [{ path: '/tmp/a.txt' }] }), tu({ status: 'completed', rawOutput: 'x' })], '답'), { toolGuard: true });
  const asked = isoRun({ FAKE_ACP_ASK_TOOL: 'fetch' }, { toolGuard: true });
  // 도구 번호는 세션마다 따로 세요: 이 세션이 물은 t1 이 있어도, 하위 세션이 묻지 않고 돌린 t1 은 끊어요
  const sameId = isoRun(steps([tc({ kind: 'execute', status: 'pending' }), { __ask: { toolCallId: 't1', title: 'ls', kind: 'execute' } }, { __sid: 'kid', ...tc({ kind: 'execute', status: 'in_progress' }) }], '답'), { toolGuard: true });
  const kidAsked = isoRun(steps([{ __sid: 'kid', ...tc({ kind: 'execute', status: 'pending' }) }, { __sid: 'kid', __ask: { toolCallId: 't1', title: 'ls', kind: 'execute' } }, { __sid: 'kid', ...tu({ status: 'in_progress' }) }], '답'), { toolGuard: true });
  try {
    assert.match((await kidAsked.run()).text, /답/, '하위 세션이 묻고 답을 받은 도구는 끊지 않아요');
    await assert.rejects(sameId.run(), (e) => e.code === 'tools' && e.autoRan === true, '하위 세션의 같은 번호');
    await assert.rejects(autoFetch.run(), (e) => e.code === 'tools' && e.autoRan === true);
    await assert.rejects(autoExec.run(), (e) => e.code === 'tools' && e.autoRan === true, 'pending 뒤 권한 요청 없이 끝난 실행 도구');
    await assert.rejects(webRead.run(), (e) => e.code === 'tools' && e.autoRan === true, '웹 주소를 읽는 읽기 도구');
    assert.match((await fileRead.run()).text, /답/, '웹이 아닌 읽기는 두어요(③ 도구 시험과 같은 기준)');
    assert.match((await asked.run()).text, /도구 없이 답했어요/, '권한을 물은 도구는 정책이 거절하고 실행은 이어 가요');
    const bare = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_PLAIN: '1' }) });
    await assert.rejects(bare.run({ agent: 'cursor', cwd: CWD, prompt: '묻기', once: true, safe: true, toolGuard: true }), /안전 실행/);
    bare.closeAll();
  } finally { for (const r of [autoFetch, autoExec, webRead, fileRead, asked, sameId, kidAsked]) r.pool.closeAll(); }
});

test('도구 시험: 안전 모드로 "대화만"(chat) 모드를 실제로 골랐을 때만 chatMode 가 참', async () => {
  const goose = isoRun({ FAKE_ACP_PLAIN: '1', FAKE_ACP_SHAPE: 'goose' }, { toolWatch: true });
  const kiro = isoRun({ FAKE_ACP_PLAIN: '1', FAKE_ACP_SHAPE: 'kiro' }, { toolWatch: true });
  const none = isoRun({ FAKE_ACP_PLAIN: '1' }, { toolWatch: true });
  try {
    assert.equal((await goose.run()).chatMode, true);
    assert.equal((await kiro.run()).chatMode, false, '계획 모드만 있으면 아님');
    assert.equal((await none.run()).chatMode, false, '모드 설정이 없으면 아님');
  } finally { goose.pool.closeAll(); kiro.pool.closeAll(); none.pool.closeAll(); }
});

// 형식이 정해진 안전 실행(기준 문서·질문 조사, platform-parity-findings §3): Antigravity 의 Plan(설명 없음)은 계획 보고서 형식으로 답해요.
// 도구 감시가 아닌 안전 실행은 answerFirst 로 묻는 기본 모드(default)를 쓰고, 도구 감시(toolWatch)는 지금처럼 골라요.
test('안전 실행의 모드: Antigravity 는 기준 문서 같은 형식 있는 실행에서 default, 도구 감시에서는 지금처럼 plan', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'acp-answer-first-'));
  const log = join(dir, 'log');
  const env = { FAKE_ACP_PLAIN: '1', FAKE_ACP_SHAPE: 'antigravity', FAKE_ACP_LOG: log };
  const pool = new AcpPool({ spawnAgent: fakeSpawn(env) });
  const sets = () => readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((x) => x.method === 'session/set_config_option' || x.method === 'session/set_mode').map((x) => x.params.value || x.params.modeId);
  const mode = (r) => r.settings.find((s) => s.category === 'mode').current;
  try {
    const r = await pool.run({ agent: 'antigravity', cwd: CWD, prompt: '기준 문서를 써 줘', once: true, safe: true, isolation: ISO, approval: 'readOnly', askApproval: async () => 'deny', answerFirst: true });
    assert.equal(mode(r), 'default');
    assert.deepEqual(sets(), [], '이미 default 라 바꾸지 않음(plan 으로 바꾸지 않음)');
    const w = await pool.run({ agent: 'antigravity', cwd: CWD, prompt: '묻기', once: true, safe: true, isolation: ISO, approval: 'deny', askApproval: async () => 'deny', toolWatch: true, answerFirst: true });
    assert.equal(mode(w), 'plan', '도구 감시는 answerFirst 를 받아도 지금처럼');
    assert.deepEqual(sets(), ['plan']);
    // answerFirst 를 넘기지 않은 안전 실행(안전 실행 확인·게임 심판)은 예전 모드 고르기 그대로
    const p = await pool.run({ agent: 'antigravity', cwd: CWD, prompt: '확인', once: true, safe: true, isolation: ISO, approval: 'bypassPermissions', askApproval: async () => 'deny' });
    assert.equal(mode(p), 'plan');
    assert.deepEqual(sets(), ['plan', 'plan']);
  } finally { pool.closeAll(); rmSync(dir, { recursive: true, force: true }); }
});

// ── 거절 뒤 에이전트가 스스로 끝낸 차례(Grok: reject-once 를 받으면 stopReason 'cancelled', platform-parity-findings §2)
// 우리가 멈추지 않았으면 "멈췄어요"가 아니에요. 일회용·안전 실행이면 같은 세션에 이어 가기 말을 한 번만 보내요.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const selfCancel = (env, extra = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'acp-self-cancel-'));
  const log = join(dir, 'log');
  const pool = new AcpPool({ spawnAgent: fakeSpawn({ FAKE_ACP_LOG: log, ...env }) });
  const run = () => pool.run({ agent: 'grok', cwd: CWD, prompt: '기준 문서를 써 줘', once: true, safe: true, isolation: ISO, approval: 'readOnly', ...extra });
  const lines = () => readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const prompts = () => lines().filter((x) => x.method === 'session/prompt').map((x) => x.params.prompt.map((b) => b.text || '').join(''));
  const answers = () => lines().filter((x) => x.cancelOnRejectAnswer).map((x) => x.cancelOnRejectAnswer);
  const sessions = () => lines().filter((x) => x.method === 'session/prompt').map((x) => x.params.sessionId);
  return { run, prompts, answers, sessions, done: () => { pool.closeAll(); rmSync(dir, { recursive: true, force: true }); } };
};

test('거절 뒤 에이전트가 cancelled 로 끝내면(우리가 멈추지 않음) 일회용·안전 실행은 같은 세션에 이어 가기 말을 한 번 보내고 그 답을 받아요(거절은 그대로)', async () => {
  const s = selfCancel({ FAKE_ACP_CANCEL_ON_REJECT: '1' });
  const marks = () => appLog.recent(1e6).split('\n').filter((l) => l.includes(CONTINUATION_LOG)).length;
  const before = marks();
  try {
    const r = await s.run();
    assert.equal(marks() - before, 1, 'P5: 이어 가기를 보낸 것은 앱 기록(화면 아님)에 한 줄 남아 하네스가 알 수 있어요');
    assert.ok(!Object.hasOwn(r, 'continued'), '결과·화면에는 표지를 더하지 않아요');
    assert.match(r.text, /읽은 것만으로 답을 끝냈어요/);
    assert.equal(r.stopReason, 'end_turn');
    const sent = s.prompts();
    assert.equal(sent.length, 2, '프롬프트를 두 번 보냄');
    const [first, second] = s.sessions();
    assert.ok(first && first === second && first === r.sessionId, '두 프롬프트가 같은 세션으로 감(m5)');
    assert.match(sent[1], /Fetch/, '이어 가기 말에 거절된 도구 이름');
    assert.doesNotMatch(sent[1], /기준 문서를 써 줘/, '처음 말·지침을 다시 붙이지 않음');
    assert.doesNotMatch(sent[1], /https?:\/\//, '도구 제목의 주소는 빼요');
    assert.deepEqual(s.answers(), [{ outcome: 'selected', optionId: 'reject-once' }], '거절만, 새 승인 없음');
    assert.equal(r.parts.find((p) => p.id === 'call-1-0').status, 'denied');
  } finally { s.done(); }
});

test('이어 가기 뒤에도 cancelled 로 끝나면 더 보내지 않고 agent_cancelled(플랫폼·도구 이름, "멈췄어요" 아님)로 끝내요', async () => {
  const s = selfCancel({ FAKE_ACP_CANCEL_ON_REJECT: 'always' });
  try {
    await assert.rejects(s.run(), (e) => e.code === 'agent_cancelled' && e.friendly === true && /Grok/.test(e.message) && /Fetch/.test(e.message) && !/멈췄어요/.test(e.message) && !/https?:\/\//.test(e.message) && !/다음 지시/.test(e.message));
    assert.equal(s.prompts().length, 2, '이어 가기는 한 번만');
    assert.equal(s.answers().length, 2, '두 번 다 거절');
  } finally { s.done(); }
});

test('거절 없이 에이전트가 cancelled 로 끝내면 이어 가지 않고 agent_cancelled 로 끝내요', async () => {
  const s = selfCancel({ FAKE_ACP_PLAIN: '1', FAKE_ACP_STOP: 'cancelled' });
  try {
    await assert.rejects(s.run(), (e) => e.code === 'agent_cancelled' && /Grok/.test(e.message) && !/멈췄어요/.test(e.message));
    assert.equal(s.prompts().length, 1);
  } finally { s.done(); }
});

test('내 대화(persist)에서 사람이 거절한 뒤 cancelled 로 끝나면 이어 가지 않고 agent_cancelled 로 끝내요', async () => {
  const s = selfCancel({ FAKE_ACP_CANCEL_ON_REJECT: '1' }, { once: false, safe: false, isolation: null, approval: '', scope: 'p1', askApproval: async () => 'deny' });
  const marks = () => appLog.recent(1e6).split('\n').filter((l) => l.includes(CONTINUATION_LOG)).length;
  const before = marks();
  try {
    await assert.rejects(s.run(), (e) => e.code === 'agent_cancelled' && /Fetch/.test(e.message));
    assert.equal(s.prompts().length, 1, '사람이 거절한 뒤 저절로 계속 시키지 않음');
    assert.equal(marks(), before, 'P5: 이어 가지 않았으면 기록도 없어요');
    assert.deepEqual(s.answers(), [{ outcome: 'selected', optionId: 'reject-once' }]);
  } finally { s.done(); }
});

test('내 대화(persist)의 agent_cancelled 도 key·params 를 실어 폰이 자기 언어로 다시 그려요(도구 있음·없음)', async () => {
  const { createI18n } = await import('../core/i18n/index.mjs');
  const en = createI18n('en');
  const chat = { once: false, safe: false, isolation: null, approval: '', askApproval: async () => 'deny' };
  const withTool = selfCancel({ FAKE_ACP_CANCEL_ON_REJECT: '1' }, { ...chat, scope: 'p2' });
  const noTool = selfCancel({ FAKE_ACP_PLAIN: '1', FAKE_ACP_STOP: 'cancelled' }, { ...chat, scope: 'p3' });
  try {
    const a = await withTool.run().then(() => null, (e) => e);
    assert.equal(a?.code, 'agent_cancelled');
    assert.equal(a.key, 'agents.acp.agentCancelledPersist');
    assert.deepEqual(a.params, { agent: 'Grok', tools: 'Fetch' });
    assert.match(a.message, /거절된 도구\(Fetch\) 뒤에 스스로 답을 끝냈어요/);
    assert.match(en.t(a.key, a.params), /^Grok .*\(Fetch\)\.$/);
    const b = await noTool.run().then(() => null, (e) => e);
    assert.equal(b?.code, 'agent_cancelled');
    assert.equal(b.key, 'agents.acp.agentCancelledPersistNoTool');
    assert.deepEqual(b.params, { agent: 'Grok' });
    assert.match(en.t(b.key, b.params), /^Grok .*ended its turn without answering\.$/);
  } finally { withTool.done(); noTool.done(); }
});

test('I1 이어 가기: 거절 뒤 끊기 전에 쓴 글은 답이 아니에요(두 번째 글만 답, 두 번째가 글 없이 끝나면 답 없음)', async () => {
  const pre = { FAKE_ACP_REJECT_TEXT: '거절돼서 여기서 멈출게요.' };
  const answered = selfCancel({ FAKE_ACP_CANCEL_ON_REJECT: '1', ...pre });
  const silent = selfCancel({ FAKE_ACP_CANCEL_ON_REJECT: 'silent', ...pre });
  try {
    const r = await answered.run();
    assert.equal(r.text, '읽은 것만으로 답을 끝냈어요.', '앞 글과 붙지 않음');
    assert.deepEqual(r.texts, [r.text]);
    assert.ok(r.parts.some((p) => p.kind === 'text' && p.text === '거절돼서 여기서 멈출게요.'), '앞 글은 조각에 따로 남음');
    const q = await silent.run();
    assert.equal(silent.prompts().length, 2);
    assert.equal(q.text, '', '앞 글을 답으로 돌려주지 않음');
    assert.deepEqual(q.texts, []);
  } finally { answered.done(); silent.done(); }
});

test('m2 거절 선택지가 없어 우리가 권한에 cancelled 로 답한 차례는 우리가 멈춘 것: 이어 가지 않고 "멈췄어요"', async () => {
  const s = selfCancel({ FAKE_ACP_CANCEL_ON_REJECT: '1', FAKE_ACP_ONLY_ALLOW: '1' });
  try {
    await assert.rejects(s.run(), (e) => e.code === 'stopped' && /멈췄어요/.test(e.message));
    assert.deepEqual(s.answers(), [{ outcome: 'cancelled' }], '허용하지 않고 취소로 답함');
    assert.equal(s.prompts().length, 1);
  } finally { s.done(); }
});

test('m3 이어 가기 뒤 차례가 끝나면 멈춤 신호에 붙인 듣는 함수를 남기지 않아요', async () => {
  const { getEventListeners } = await import('node:events');
  const ac = new AbortController();
  const s = selfCancel({ FAKE_ACP_CANCEL_ON_REJECT: '1' }, { signal: ac.signal });
  try {
    const r = await s.run();
    assert.equal(s.prompts().length, 2);
    assert.match(r.text, /읽은 것만으로/);
    assert.equal(getEventListeners(ac.signal, 'abort').length, 0);
  } finally { s.done(); }
});

test('m1 거절한 도구 이름: 주소·호스트·경로·파일 이름 같은 낱말은 빼고 글자·숫자·공백·_·- 만 남겨요', () => {
  const route = updateTranslator(liveFeed(), { cwd: '/w' });
  const titles = ['Fetch: https://example.com', 'Open evil.com now', 'Connect evil.com:8080', 'ssh 192.168.0.1:22', 'Read C:Users', 'Mail me@evil.com', 'Read /Users/me/.ssh/x and ~/y', 'run `rm -rf ..`', 'web_fetch'];
  titles.forEach((title, i) => route.deny(`d${i}`, { title }));
  assert.deepEqual(route.denied(), ['Fetch', 'Open now', 'Connect', 'ssh', 'Read', 'Mail', 'Read and', 'run rm -rf', 'web_fetch']);
});

test('일회용·안전 실행에서 권한을 묻는 중에 사람이 멈추면 이어 가지 않고 "멈췄어요"로 끝내요', async () => {
  const ac = new AbortController();
  const s = selfCancel({ FAKE_ACP_CANCEL_ON_REJECT: '1' }, { approval: '', signal: ac.signal, askApproval: async () => { ac.abort(); return 'deny'; } });
  try {
    await assert.rejects(s.run(), (e) => e.code === 'stopped' && /멈췄어요/.test(e.message));
    assert.equal(s.prompts().length, 1);
  } finally { s.done(); }
});

// 실제 ACP 녹화(test/fixtures/acp-reads, 2026-12-08)로 웹 읽기 도구 칸 모양을 확인합니다.
import { readFileSync } from 'node:fs';
const acpRead = (name) => JSON.parse(readFileSync(new URL(`./fixtures/acp-reads/${name}.json`, import.meta.url), 'utf8'));
const replay = (updates, { deny = {} } = {}) => {
  const feed = liveFeed();
  const route = updateTranslator(feed, { cwd: '/w' });
  updates.forEach((u, i) => { route(u); for (const call of deny[i] || []) route.deny(call.toolCallId, call); });
  return feed.parts();
};

test('ACP 녹화: 뒤 알림에서 온 종류·제목·입력·위치를 도구 칸에 반영합니다(Grok·Cursor)', () => {
  // Grok: 첫 tool_call 에 kind 가 없고 다음 update 에서야 fetch 가 옵니다.
  const grok = acpRead('grok-fetch').toolUpdates.map((u) => ({ ...u }));
  grok[2] = { sessionUpdate: 'tool_call_update', toolCallId: grok[0].toolCallId, status: 'completed', content: [{ type: 'content', content: { type: 'text', text: '# Example Domain' } }] };
  const [g] = replay(grok);
  assert.deepEqual([g.toolKind, g.group, g.target, g.url, g.status], ['fetch', 'web', 'https://example.com', 'https://example.com', 'done']);
  assert.match(g.input, /"variant": "WebFetch"/);
  // Cursor: 첫 tool_call 의 rawInput 이 비어 있고 다음 update 에 주소가 옵니다.
  const cursor = acpRead('cursor-fetch').toolUpdates.slice(0, 2);
  const [c] = replay(cursor);
  assert.deepEqual([c.target, c.url], ['https://example.com', 'https://example.com']);
  assert.match(c.input, /"url": "https:\/\/example.com"/);
  // 늦게 온 위치(상대 경로 포함)도 칸에 남깁니다.
  const [o] = replay([
    { sessionUpdate: 'tool_call', toolCallId: 'q', kind: 'other', title: 'Tool', status: 'pending', rawInput: {} },
    { sessionUpdate: 'tool_call_update', toolCallId: 'q', title: 'notes', locations: [{ path: 'notes.md' }] },
  ]);
  assert.equal(o.located, true);
});

test('ACP 녹화: 거절돼 돌지 않은 도구(rawOutput.rejected·_meta.toolNotRun)는 완료가 아니라 거절함입니다', () => {
  // Cursor 는 거절돼도 status completed + rawOutput {rejected:true} 로 끝냅니다. 권한 요청 id 가 달라 deny 로 짝짓지 못한 경우입니다.
  const cursor = replay(acpRead('cursor-fetch').toolUpdates);
  assert.deepEqual(cursor.map((p) => p.status), ['denied', 'denied']);
  // Grok 은 failed + _meta.toolNotRun 'rejected' 입니다(권한 요청과 짝짓지 못했어도 거절함).
  const grok = replay(acpRead('grok-fetch').toolUpdates);
  assert.deepEqual(grok.map((p) => p.status), ['denied']);
});

test('ACP 녹화: 권한 요청 id 가 도구 알림 id 와 달라도(Cursor) 거절을 그 도구 칸에 짝지어 답니다', () => {
  const rec = acpRead('cursor-fetch');
  // 거절 표지(rawOutput.rejected)를 빼도 짝지은 거절로 거절함이 되어야 합니다.
  const updates = rec.toolUpdates.map((u) => (u.rawOutput ? { ...u, rawOutput: {} } : u));
  const parts = replay(updates, { deny: { 1: [rec.permissionRequests[0].toolCall], 5: [rec.permissionRequests[1].toolCall] } });
  assert.deepEqual(parts.map((p) => p.status), ['denied', 'denied']);
});

test('I-R2-1 ACP 거절 짝짓기: 종류·주소로 확실할 때만 다른 id 에 짝짓고, 권한 요청 id 는 늘 기억합니다', () => {
  const out = (t) => [{ type: 'content', content: { type: 'text', text: t } }];
  const run = (steps) => {
    const feed = liveFeed();
    const route = updateTranslator(feed, { cwd: '/w' });
    for (const s of steps) (s.deny ? route.deny(s.deny, s.toolCall) : route(s));
    return Object.fromEntries(feed.parts().filter((p) => p.kind === 'tool').map((p) => [p.id, p.status]));
  };
  // 종류·주소가 없는 권한 요청은 대기 중인 다른 도구에 짝짓지 않습니다.
  assert.deepEqual(run([
    { sessionUpdate: 'tool_call', toolCallId: 'r1', kind: 'other', title: 'get_page', name: 'get_page', rawInput: { id: '1' } },
    { deny: 'perm_x', toolCall: { toolCallId: 'perm_x', title: 'Run command' } },
    { sessionUpdate: 'tool_call_update', toolCallId: 'r1', status: 'completed', content: out('real page text') },
  ]), { r1: 'done' });
  // 권한 요청이 같은 id 의 도구 알림보다 먼저 와도 그 도구가 거절함이 되고, 대기 중인 다른 같은 종류 도구는 그대로입니다.
  assert.deepEqual(run([
    { sessionUpdate: 'tool_call', toolCallId: 'y', kind: 'fetch', title: 'Fetch', rawInput: {} },
    { deny: 'x', toolCall: { toolCallId: 'x', kind: 'fetch', title: 'Fetch' } },
    { sessionUpdate: 'tool_call', toolCallId: 'x', kind: 'fetch', title: 'Fetch https://a.example/doc', rawInput: { url: 'https://a.example/doc' } },
    { sessionUpdate: 'tool_call_update', toolCallId: 'x', status: 'completed', content: out('Denied by user but here is text') },
    { sessionUpdate: 'tool_call_update', toolCallId: 'y', rawInput: { url: 'https://b.example/doc' } },
    { sessionUpdate: 'tool_call_update', toolCallId: 'y', status: 'completed', content: out('real') },
  ]), { y: 'done', x: 'denied' });
});

test('M-R2-6 ACP 거절 짝짓기: 생각(think) 도구에는 짝짓지 않습니다', () => {
  const out = (t) => [{ type: 'content', content: { type: 'text', text: t } }];
  const run = (steps) => {
    const feed = liveFeed();
    const route = updateTranslator(feed, { cwd: '/w' });
    for (const s of steps) (s.deny ? route.deny(s.deny, s.toolCall) : route(s));
    return Object.fromEntries(feed.parts().filter((p) => p.kind === 'tool').map((p) => [p.id, p.status]));
  };
  // 나중에 종류가 바뀌어 웹 읽기가 되어도 그 거절이 붙지 않음
  assert.deepEqual(run([
    { sessionUpdate: 'tool_call', toolCallId: 't', kind: 'think', title: 'https://a.example/doc' },
    { deny: 'p', toolCall: { toolCallId: 'p', kind: 'think', title: 'https://a.example/doc' } },
    { sessionUpdate: 'tool_call_update', toolCallId: 't', kind: 'fetch', rawInput: { url: 'https://a.example/doc' }, status: 'completed', content: out('page') },
  ]), { t: 'done' });
});

test('U-R2-2 ACP 녹화: 주소가 늦게 온 웹 읽기(Cursor)는 참고 자료에 제목이 아니라 주소를 남깁니다', () => {
  const feed = liveFeed();
  const route = updateTranslator(feed, { cwd: '/w' });
  for (const u of acpRead('cursor-fetch').toolUpdates) route(u);
  assert.deepEqual(feed.refs(), [{ kind: 'url', text: 'https://example.com' }]);
});

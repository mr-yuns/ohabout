// Codex 방 세션 이어 가기를 실제 runCodex 로 돌려 봅니다(가짜 app-server test/support/fake-codex.cjs, 이 Mac 의 codex 는 띄우지 않음).
//   · 전체 접근으로 쓰던 세션을 '내 Codex 설정 따르기'로 되돌렸는데 내 설정에 값이 없으면, 옛 범위가 남은 세션을 이어 가지 않고 새 세션(까닭: access)
//   · 넘길 값이 분명하면 같은 세션을 이어 가되, 떠 있던 스레드는 내려놓고(unsubscribe) 다시 이어 가 새 범위를 받음
//   · 세션이 없을 때만 새로 시작(missing), 그 밖의 이어 가기 실패와 끝내 맞지 않는 범위는 오류
//   · 새 세션으로 시작은 sessionStartSource: clear, 그 칸을 받지 않는 판이면 빼고 다시
//   · 내 대화의 '자동'은 앱의 쓰기 프로필(보호 목록 읽기 전용)로 열림
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

function runScenario(body, { config = {} } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'codex-session-'));
  try {
    const bin = join(home, 'bin');
    const work = join(home, 'work');
    mkdirSync(bin, { recursive: true });
    mkdirSync(work);
    const fake = join(bin, 'codex');
    writeFileSync(fake, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(fileURLToPath(new URL('./support/fake-codex.cjs', import.meta.url)))} "$@"\n`);
    chmodSync(fake, 0o755);
    const modeFile = join(home, 'mode');
    writeFileSync(modeFile, '');
    const stateFile = join(home, 'state.json');
    const configFile = join(home, 'config.json');
    writeFileSync(configFile, JSON.stringify(config));
    const app = fileURLToPath(new URL('../electron/', import.meta.url));
    const script = `
      import { writeFileSync, readFileSync } from 'node:fs';
      const { setLocation } = await import(${JSON.stringify(`${app}ai/locate.mjs`)});
      setLocation('codex', ${JSON.stringify(fake)});
      const { runCodex, stopCodex, setCodexTimeouts } = await import(${JSON.stringify(`${app}ai/codex.mjs`)});
      setCodexTimeouts({ initMs: 3000, requestMs: 3000, infoMs: 2000, stuckMs: 1000 });
      const setConfig = (c) => writeFileSync(${JSON.stringify(configFile)}, JSON.stringify(c)); // 내 config.toml 을 고친 것처럼
      const mode = (m) => { writeFileSync(${JSON.stringify(modeFile)}, m); stopCodex(); }; // 가짜 app-server 는 뜰 때 모드를 읽으므로 다시 띄움
      const state = () => JSON.parse(readFileSync(${JSON.stringify(stateFile)}, 'utf8'));
      const run = async (o) => { try { const r = await runCodex({ mode: 'chat', cwd: ${JSON.stringify(work)}, prompt: 'x', system: '', askApproval: async () => 'deny', ...o }); return { threadId: r.threadId, newThread: r.newThread, restarted: r.restarted, access: r.access, opened: r.opened, narrowed: r.narrowed }; } catch (e) { return { error: e.message }; } };
      const out = {};
      ${body}
      stopCodex();
      console.log(JSON.stringify(out));
      process.exit(0);`;
    const r = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], { env: { ...process.env, HOME: home, FAKE_CWD: work, FAKE_CODEX_MODE_FILE: modeFile, FAKE_CODEX_STATE: stateFile, FAKE_CODEX_CONFIG_FILE: configFile }, encoding: 'utf8', timeout: 60000 });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout.trim().split('\n').at(-1));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

test('전체 접근 → 내 설정 따르기(내 설정에 값 없음): 옛 범위가 남은 세션을 이어 가지 않고 새 세션으로(까닭: 승인 방식)', () => {
  const out = runScenario(`
    out.full = await run({ aiOptions: { approval: 'full-access' } });
    out.back = await run({ aiOptions: {}, threadId: out.full.threadId, threadAccess: 'full-access' });
    stopCodex(); // 새로 띄운 app-server 에서도 같음(이어 가기는 롤아웃에 남은 값을 씀)
    out.fresh = await run({ aiOptions: {}, threadId: out.full.threadId, threadAccess: 'full-access' });
    out.same = await run({ aiOptions: {}, threadId: out.back.threadId, threadAccess: '' }); // 같은 방식으로 다시: 이어 감
  `);
  assert.deepEqual(out.full.opened, { sandbox: 'dangerFullAccess', approvalPolicy: 'never' });
  assert.deepEqual(out.full.access, { approval: 'full-access', sandbox: 'danger-full-access', approvalPolicy: 'never' }); // 방 상태에 둘 값: 고른 방식과 실제로 넘긴 값
  assert.notEqual(out.back.threadId, out.full.threadId);
  assert.deepEqual([out.back.restarted, out.back.access, out.back.opened], ['access', { approval: '', sandbox: '', approvalPolicy: '' }, { sandbox: 'readOnly', approvalPolicy: 'on-request' }]);
  assert.equal(out.fresh.restarted, 'access');
  assert.notEqual(out.fresh.opened.sandbox, 'dangerFullAccess');
  assert.deepEqual([out.same.threadId, out.same.restarted, out.same.newThread], [out.back.threadId, false, false]);
});

test('넘길 값이 분명하면 같은 세션을 이어 가고, 떠 있던 스레드는 내려놓은 뒤 새 범위를 받음(전체 접근 → 읽기 전용, 내 설정 따르기의 값)', () => {
  const out = runScenario(`
    out.full = await run({ aiOptions: { approval: 'full-access' } });
    out.ro = await run({ aiOptions: { approval: 'read-only' }, threadId: out.full.threadId, threadAccess: 'full-access' });
    out.follow = await run({ aiOptions: {}, threadId: out.full.threadId, threadAccess: 'read-only' });
  `, { config: { sandbox_mode: 'workspace-write', approval_policy: 'on-request' } });
  assert.deepEqual([out.ro.threadId, out.ro.restarted, out.ro.opened], [out.full.threadId, false, { sandbox: 'readOnly', approvalPolicy: 'on-request' }]);
  // 내 설정 따르기인데 내 설정에 값이 있으면 그 값을 넘겨 같은 세션에서 범위가 바뀜
  assert.deepEqual([out.follow.threadId, out.follow.restarted, out.follow.opened], [out.full.threadId, false, { sandbox: 'workspaceWrite', approvalPolicy: 'on-request' }]);
});

test('강제 승인을 지키는 서비스 봇 실행(botForced)은 네트워크가 열린 채 시작되면 일을 시키지 않고 codex_network 로 알려요(재검토 N2)', () => {
  const out = runScenario(`
    mode('net-open');
    try { await runCodex({ mode: 'chat', cwd: process.env.FAKE_CWD, prompt: 'x', system: '', askApproval: async () => 'deny', aiOptions: { approval: 'auto', reviewer: 'user' }, botRun: true, botForced: true, noRecord: true }); out.forced = 'ran'; } catch (e) { out.forced = e.code; out.msg = e.message; }
    out.plain = await run({ aiOptions: { approval: 'auto' }, noRecord: true });
    mode('');
    try { await runCodex({ mode: 'chat', cwd: process.env.FAKE_CWD, prompt: 'x', system: '', askApproval: async () => 'deny', aiOptions: { approval: 'auto', reviewer: 'user' }, botRun: true, botForced: true, noRecord: true }); out.closed = 'ran'; } catch (e) { out.closed = e.code || e.message; }
  `);
  assert.equal(out.forced, 'codex_network');
  assert.match(out.msg, /네트워크|network/);
  assert.equal(out.plain.error, undefined, '봇 실행이 아니면 그대로(내 대화의 네트워크는 내 설정)');
  assert.equal(out.closed, 'ran');
});

test('세션이 없을 때만 새로 시작(missing), 그 밖의 이어 가기 실패·끝내 맞지 않는 범위는 오류로(새 세션으로 갈라지지 않음)', () => {
  const out = runScenario(`
    out.loaded = 0;
    out.missing = await run({ aiOptions: {}, threadId: 'tgone', threadAccess: '', sessionFallbackPrompt: async () => { out.loaded++; return 'new input'; } });
    out.full = await run({ aiOptions: { approval: 'full-access' } });
    mode('resume-fail');
    out.fail = await run({ aiOptions: { approval: 'full-access' }, threadId: out.full.threadId, threadAccess: 'full-access' });
    mode('sticky');
    out.sticky = await run({ aiOptions: { approval: 'read-only' }, threadId: out.full.threadId, threadAccess: 'full-access' });
    out.count = Object.keys(state()).length;
  `);
  assert.equal(out.loaded, 1);
  assert.deepEqual([out.missing.restarted, out.missing.newThread], ['missing', true]);
  assert.match(out.fail.error, /database is locked/);
  assert.match(out.sticky.error, /Codex 작업을 이어 가지 못했어요/);
  assert.equal(out.count, 2); // 실패한 두 번은 새 스레드를 만들지 않음
});

test('새 세션으로 시작은 sessionStartSource: clear 로 시작하고, 그 칸을 받지 않는 판이면 빼고 다시 함. 내 대화의 자동은 Codex 의 작업 폴더 쓰기 샌드박스 그대로(앱 프로필 없음)', () => {
  const out = runScenario(`
    out.clear = await run({ aiOptions: {}, fresh: true });
    mode('no-clear');
    out.old = await run({ aiOptions: {}, fresh: true });
    mode('');
    out.auto = await run({ aiOptions: { approval: 'auto' } });
    out.state = state();
  `);
  assert.equal(out.state[out.clear.threadId].source, 'clear');
  assert.equal(out.old.error, undefined);
  assert.equal(out.state[out.old.threadId].source, null);
  assert.deepEqual(out.auto.opened, { sandbox: 'workspaceWrite', approvalPolicy: 'on-request' });
  assert.equal(out.state[out.auto.threadId].profile, null);
});

test('업데이트 전 판이 만든 세션(저장한 승인 방식 없음): 넘길 값이 있으면 이어 가고, 없으면 "업데이트로…" 까닭으로 새 세션', () => {
  const out = runScenario(`
    out.legacy = await run({ aiOptions: { approval: 'read-only' } }); // 0.5.41 의 내 대화처럼 읽기 전용 프로필로 만든 세션
    out.withValues = await run({ aiOptions: {}, threadId: out.legacy.threadId }); // threadAccess 없음 + 내 설정에 값 있음
    out.legacy2 = await run({ aiOptions: { approval: 'read-only' } });
    setConfig({});
    out.noValues = await run({ aiOptions: {}, threadId: out.legacy2.threadId }); // threadAccess 없음 + 내 설정에 값 없음
  `, { config: { sandbox_mode: 'workspace-write', approval_policy: 'on-request' } });
  assert.deepEqual([out.withValues.threadId, out.withValues.restarted, out.withValues.opened.sandbox], [out.legacy.threadId, false, 'workspaceWrite']);
  assert.deepEqual(out.withValues.access, { approval: '', sandbox: 'workspace-write', approvalPolicy: 'on-request' });
  assert.notEqual(out.noValues.threadId, out.legacy2.threadId);
  assert.equal(out.noValues.restarted, 'update');
});

test('승인 방식은 그대로(내 설정 따르기)인데 내 config.toml 만 고침: 같은 세션에서 새 범위, 값을 지웠으면 그 폴더에서 Codex 가 여는 값으로(넓은 것이 남지 않음)', () => {
  const out = runScenario(`
    out.first = await run({ aiOptions: {} });
    setConfig({ sandbox_mode: 'read-only', approval_policy: 'on-request' });
    out.changed = await run({ aiOptions: {}, threadId: out.first.threadId, threadAccess: out.first.access });
    setConfig({});
    out.cleared = await run({ aiOptions: {}, threadId: out.changed.threadId, threadAccess: out.changed.access });
    setConfig({ sandbox_mode: 'danger-full-access', approval_policy: 'never' });
    out.wide = await run({ aiOptions: {}, threadId: out.first.threadId, threadAccess: out.cleared.access });
    setConfig({});
    out.gone = await run({ aiOptions: {}, threadId: out.first.threadId, threadAccess: out.wide.access });
    out.again = await run({ aiOptions: {}, threadId: out.first.threadId, threadAccess: out.gone.access });
  `, { config: { sandbox_mode: 'danger-full-access', approval_policy: 'never' } });
  assert.deepEqual(out.first.opened, { sandbox: 'dangerFullAccess', approvalPolicy: 'never' });
  assert.deepEqual([out.changed.threadId, out.changed.restarted, out.changed.opened], [out.first.threadId, false, { sandbox: 'readOnly', approvalPolicy: 'on-request' }]);
  assert.deepEqual([out.cleared.threadId, out.cleared.restarted, out.cleared.narrowed], [out.first.threadId, false, false]);
  assert.deepEqual([out.wide.threadId, out.wide.opened], [out.first.threadId, { sandbox: 'dangerFullAccess', approvalPolicy: 'never' }]);
  for (const x of [out.gone, out.again]) assert.deepEqual([x.threadId, x.restarted, x.opened], [out.first.threadId, false, { sandbox: 'readOnly', approvalPolicy: 'on-request' }]);
  assert.deepEqual([out.gone.narrowed, out.again.narrowed], [true, false], '전체 접근에서 좁힌 때만 한 번 알림');
});

test('자리를 막 옮겨 온 작업(moved): 넘길 값이 없어도 새 작업으로 갈라지지 않고 이어 가며, 남은 범위가 받는 곳의 방식보다 넓으면 좁힘(믿는 폴더면 폴더 쓰기 그대로)', () => {
  const out = runScenario(`
    out.auto = await run({ aiOptions: { approval: 'auto' } });
    setConfig({ projects: { [process.env.FAKE_CWD]: { trust_level: 'trusted' } } });
    out.trusted = await run({ aiOptions: {}, threadId: out.auto.threadId, threadAccess: { moved: true } });
    setConfig({});
    out.channel = await run({ aiOptions: {}, threadId: out.auto.threadId, threadAccess: { moved: true } });
    out.next = await run({ aiOptions: {}, threadId: out.auto.threadId, threadAccess: out.channel.access });
    out.full = await run({ aiOptions: { approval: 'full-access' } });
    out.wide = await run({ aiOptions: {}, threadId: out.full.threadId, threadAccess: { moved: true } });
    setConfig({ sandbox_mode: 'workspace-write' }); // 넘길 값이 반쪽(승인 정책 없음)
    out.half = await run({ aiOptions: {}, threadId: out.auto.threadId, threadAccess: { moved: true } });
  `);
  assert.deepEqual([out.trusted.threadId, out.trusted.restarted, out.trusted.narrowed, out.trusted.opened.sandbox], [out.auto.threadId, false, false, 'workspaceWrite']);
  assert.deepEqual([out.channel.threadId, out.channel.restarted, out.channel.narrowed, out.channel.opened.sandbox], [out.auto.threadId, false, false, 'readOnly']);
  assert.deepEqual([out.next.threadId, out.next.restarted], [out.auto.threadId, false]);
  assert.deepEqual([out.wide.threadId, out.wide.narrowed, out.wide.opened], [out.full.threadId, true, { sandbox: 'readOnly', approvalPolicy: 'on-request' }]);
  assert.deepEqual([out.half.threadId, out.half.restarted], [out.auto.threadId, false]);
});

test('홈에서 다른 앱의 Codex 세션 이어 가기(foreign): 그 세션이 전체 접근·묻지 않음으로 남아 있고 ohabout 에서 전체 접근을 고르지 않았으면, 내려놓고 읽기 전용·매번 묻기로 좁혀 같은 세션을 이어 감', () => {
  const out = runScenario(`
    out.other = await run({ aiOptions: { approval: 'full-access' } }); // 다른 앱이 전체 접근으로 쓰던 스레드(흉내)
    stopCodex(); // 다른 앱이 쓰던 것이니 이 app-server 에는 떠 있지 않음
    out.home = await run({ aiOptions: {}, threadId: out.other.threadId, foreign: true }); // 내 설정 따르기 + 내 설정에 값 없음
    out.again = await run({ aiOptions: {}, threadId: out.other.threadId, threadAccess: out.home.access, foreign: true }); // 다음 번
    out.wideAgain = await run({ aiOptions: { approval: 'full-access' }, threadId: out.other.threadId, threadAccess: out.home.access, foreign: true }); // 홈에서 전체 접근을 고름(확인 창은 메인 프로세스)
    out.state = state();
  `);
  assert.deepEqual(out.other.opened, { sandbox: 'dangerFullAccess', approvalPolicy: 'never' });
  assert.equal(out.home.error, undefined, out.home.error);
  assert.deepEqual([out.home.threadId, out.home.narrowed, out.home.restarted], [out.other.threadId, true, false]); // 같은 세션을 이어 감
  assert.deepEqual(out.home.opened, { sandbox: 'readOnly', approvalPolicy: 'on-request' });
  assert.deepEqual([out.again.threadId, out.again.narrowed, out.again.opened.sandbox], [out.other.threadId, false, 'readOnly']);
  // 사용자가 고른 전체 접근은 좁히지 않음(넘길 값이 분명한 경로)
  assert.deepEqual([out.wideAgain.narrowed, out.wideAgain.opened], [false, { sandbox: 'dangerFullAccess', approvalPolicy: 'never' }]);
});

test('개인 Codex 세션을 새로 열고 이어도 자체 지침을 유지하고, 파일 안내는 첨부한 차례에만 보냅니다', () => {
  const out = runScenario(`
    process.env.FAKE_CODEX_AGENT = 'ohabout/0.165.0 (test)';
    const wire = process.env.FAKE_CODEX_STATE + '.wire';
    process.env.FAKE_CODEX_WIRE = wire;
    setConfig({ developer_instructions: '프로젝트 지침' });
    const first = await run({ foreign: true, prompt: '첫 질문' });
    await run({ foreign: true, threadId: first.threadId, system: '첨부 경계', readDirs: [process.cwd()], prompt: '두 번째 질문' });
    await run({ foreign: true, threadId: first.threadId, prompt: '세 번째 질문' });
    const rows = readFileSync(wire, 'utf8').trim().split('\\n').map(line => JSON.parse(line));
    out.options = rows.filter(x => ['thread/start', 'thread/resume'].includes(x.method)).map(x => Object.hasOwn(x.params, 'developerInstructions'));
    out.turns = rows.filter(x => x.method === 'turn/start').map(x => [x.params.input[0].text, x.params.additionalContext || null]);
    out.ids = rows.filter(x => x.method === 'turn/start').map(x => x.params.clientUserMessageId);
  `);
  assert.deepEqual(out.options, [false, false, false]);
  // 사람이 보낸 말마다 새 clientUserMessageId(Codex 가 그 말의 clientId 로 남김)
  assert.equal(out.ids.length, 3);
  for (const id of out.ids) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.equal(new Set(out.ids).size, 3, '차례마다 다른 값');
  assert.deepEqual(out.turns, [
    ['첫 질문', null], ['두 번째 질문', { 'ohabout.attachments': { kind: 'application', value: '첨부 경계' } }], ['세 번째 질문', null],
  ]);
});

test('첨부 맥락 필드가 없는 이전 Codex도 작업 폴더 지침과 첨부 안내를 함께 받습니다', () => {
  const out = runScenario(`
    const wire = process.env.FAKE_CODEX_STATE + '.wire';
    process.env.FAKE_CODEX_WIRE = wire;
    setConfig({ developer_instructions: '프로젝트 지침' });
    await run({ foreign: true, system: '첨부 경계', readDirs: [process.cwd()] });
    const rows = readFileSync(wire, 'utf8').trim().split('\\n').map(line => JSON.parse(line));
    const start = rows.find(x => x.method === 'thread/start').params;
    out.folder = rows.some(x => x.method === 'config/read' && x.params.cwd === start.cwd);
    out.instructions = start.developerInstructions;
  `);
  assert.equal(out.folder, true);
  assert.equal(out.instructions, '프로젝트 지침\n\n첨부 경계');
});

test('채널의 개인 Codex 대화는 작업 폴더 지침과 앱 규칙을 한 번씩 유지하며 후속 질문은 그대로 보낸다', () => {
  const out = runScenario(`
    const wire = process.env.FAKE_CODEX_STATE + '.wire';
    process.env.FAKE_CODEX_WIRE = wire;
    setConfig({ developer_instructions:'로컬 업무 규칙', sandbox_mode:'read-only', approval_policy:'on-request' });
    const first = await run({ channelChat:true, prompt:'첫 채널 질문', system:'채널 자료 경계' });
    setConfig({ developer_instructions:'변경된 로컬 기준', sandbox_mode:'read-only', approval_policy:'on-request' });
    await run({ channelChat:true, threadId:first.threadId, threadAccess:first.access, prompt:'후속 질문', system:'채널 자료 경계' });
    const rows = readFileSync(wire,'utf8').trim().split('\\n').map(line => JSON.parse(line));
    out.settings = rows.filter(x => ['thread/start','thread/resume'].includes(x.method)).map(x => x.params.developerInstructions);
    out.user = rows.filter(x => x.method === 'turn/start').map(x => x.params.input[0].text);
    out.scopedReads = rows.filter(x => x.method === 'config/read' && x.params.cwd).length;
  `);
  assert.deepEqual(out.settings, ['로컬 업무 규칙\n\n채널 자료 경계','변경된 로컬 기준\n\n채널 자료 경계']);
  assert.deepEqual(out.user, ['첫 채널 질문','후속 질문']);
  assert.equal(out.scopedReads, 2);
});

test('차례에 실어 바꾸는 값: 넓히는 것만, 내 설정의 쓰기 폴더·네트워크를 그대로. 좁히거나 지금 방식을 모르면 내려놓음', async () => {
  const { liveAccess, liveTune, sandboxPolicy } = await import('../electron/ai/codex.mjs');
  const open = (type, approvalPolicy, approvalsReviewer = 'user') => ({ sandbox: { type }, approvalPolicy, approvalsReviewer });
  const auto = { sandbox: 'workspace-write', approvalPolicy: 'on-request' }, full = { sandbox: 'danger-full-access', approvalPolicy: 'never' };
  const config = { sandbox_workspace_write: { writable_roots: ['/w'], network_access: true, exclude_slash_tmp: true } };
  assert.deepEqual(liveAccess(open('workspaceWrite', 'on-request'), full), { sandboxPolicy: { type: 'dangerFullAccess' }, approvalPolicy: 'never' });
  assert.deepEqual(liveAccess(open('readOnly', 'on-request'), auto, config), { sandboxPolicy: { type: 'workspaceWrite', writableRoots: ['/w'], networkAccess: true, excludeTmpdirEnvVar: false, excludeSlashTmp: true }, approvalPolicy: 'on-request' });
  assert.deepEqual(sandboxPolicy('workspace-write'), { type: 'workspaceWrite', networkAccess: false });
  assert.deepEqual(liveAccess(open('workspaceWrite', 'on-request'), { ...auto, approvalsReviewer: 'auto_review' }), { approvalPolicy: 'on-request', approvalsReviewer: 'auto_review' });
  for (const [now, want] of [[open('dangerFullAccess', 'never'), auto], [open('workspaceWrite', 'never'), auto], [open('dangerFullAccess', 'on-request'), { approvalPolicy: 'never' }],
    [open('workspaceWrite', 'on-request', 'auto_review'), { ...full, approvalsReviewer: 'user' }], [open('externalSandbox', 'on-request'), full], [open('workspaceWrite', { granular: {} }), full]]) assert.equal(liveAccess(now, want), null);
  assert.deepEqual(liveTune({ model: 'a', reasoningEffort: 'low', serviceTier: null }, { model: 'b', effort: 'high', serviceTier: 'fast' }), { model: 'b', effort: 'high', serviceTier: 'fast' });
  assert.deepEqual([liveTune({ model: 'a', reasoningEffort: 'low' }, { model: 'a', effort: '' }), liveTune({}, { model: 'b' })], [{}, {}], '같거나 고르지 않았거나 모르면 싣지 않음');
});

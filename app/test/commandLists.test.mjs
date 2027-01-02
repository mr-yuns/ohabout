// "/" 목록 읽기: 읽지 못하면 빈 목록으로 답하거나 적어 두지 않고 다음에 다시 읽음(Claude Code·Codex). 실제 AI 를 부르지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readKoSource } from './koSource.mjs';
import { claudeCommands, setClaudeDepsForTest } from '../electron/ai/claude.mjs';

test('Claude: 설치를 찾지 못하거나 목록을 읽지 못하면 던지고, 다음에 다시 읽음. 읽은 뒤에는 적어 둔 것을 씀', async () => {
  let bin = ''; let fail = true; let opened = 0;
  const query = () => { opened += 1; return { async *[Symbol.asyncIterator]() {}, supportedCommands: async () => { if (fail) throw new Error('끊김'); return [{ name: 'loop', description: '되풀이' }]; }, mcpServerStatus: async () => [] }; };
  const restore = setClaudeDepsForTest({ query, locate: async () => bin });
  try {
    const cwd = '/tmp/command-lists';
    await assert.rejects(claudeCommands(cwd));
    bin = '/fake/claude';
    await assert.rejects(claudeCommands(cwd));
    fail = false;
    assert.deepEqual((await claudeCommands(cwd)).map((i) => i.name), ['loop']);
    await claudeCommands(cwd);
    assert.equal(opened, 2);
  } finally { restore(); }
});

test('Codex: 스킬 목록을 읽지 못하면 던지고 다음에 다시 읽음. 스킬 목록이 없는 옛 판은 MCP 서버만 보임(가짜 app-server)', () => {
  const home = mkdtempSync(join(tmpdir(), 'command-lists-'));
  const fake = join(home, 'codex');
  writeFileSync(fake, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(fileURLToPath(new URL('./support/fake-codex.cjs', import.meta.url)))} "$@"\n`);
  chmodSync(fake, 0o755);
  const app = fileURLToPath(new URL('../electron/', import.meta.url));
  const script = `
    const { setLocation } = await import(${JSON.stringify(`${app}ai/locate.mjs`)});
    setLocation('codex', ${JSON.stringify(fake)});
    const codex = await import(${JSON.stringify(`${app}ai/codex.mjs`)});
    const read = () => codex.codexCommands(${JSON.stringify(home)}).then((l) => l.map((i) => i.name), () => '못 읽음');
    console.log(JSON.stringify([await read(), await read()]));
    codex.stopCodex();
    process.exit(0);`;
  const run = (mode) => {
    const r = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], { env: { ...process.env, HOME: home, FAKE_CWD: home, FAKE_CODEX_MODE: mode }, encoding: 'utf8', timeout: 20000 });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout.trim().split('\n').at(-1));
  };
  assert.deepEqual(run('lists-flaky'), ['못 읽음', ['pr', 'docs']]);
  assert.deepEqual(run('lists-old'), [['docs'], ['docs']]);
});

test('메인: 읽지 못했거나 폴더가 준비되지 않았으면 화면에 빈 목록이 아니라 null 로 알림(채널·홈 세션)', () => {
  const main = readKoSource(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const part = (a, b) => { const i = main.indexOf(a); const j = main.indexOf(b, i); assert.ok(i > 0 && j > i, a); return main.slice(i, j); };
  const fails = async () => { throw new Error('끊김'); };
  const tooled = (_ai, items) => items; // 앱의 도구를 더하는 자리(aiCommands.mjs, toolsRuns.test.mjs)
  const slash = (state, commands) => new Function('isAcpPlatform', 'fakeAi', 'store', 'orchestrator', 'codexCommands', 'claudeCommands', 'withToolItems', `${part('function slashItems(', "handle('ai:commands'")}\nreturn slashItems;`)(() => false, null, { room: () => ({ folder: '/w' }) }, { folderState: () => state }, commands, commands, tooled);
  const solo = (exists, commands) => new Function('isAcpPlatform', 'fakeAi', 'existsSync', 'codexCommands', 'claudeCommands', 'withToolItems', `${part('const soloSlash = ', '// "/" 목록: 그 폴더에서')}\nreturn soloSlash;`)(() => false, null, () => exists, commands, commands, tooled);
  return Promise.all([[fails, 'ok', null], [async () => [], 'ok', []], [async () => [], 'missing', null]].flatMap(([commands, state, want]) => ['claude', 'codex'].map(async (ai) => {
    assert.deepEqual(await slash(state, commands)(1, ai), want);
    assert.deepEqual(await solo(state === 'ok', commands)(ai, '/w'), want);
  }))).then(() => assert.match(part("handle('solo:commands'", '\n});'), /if \(!c\) return null;/));
});

test('메인: 확인받지 않은 폴더의 첫 "/이름"(check)은 폴더를 확인받은 뒤 가림. 목록에 있으면 명령, 없거나 못 읽으면 보통 글', async () => {
  const { slashCheck, slashRequest } = await import('../electron/ipcGuard.mjs');
  const { findRunnable } = await import('../electron/aiCommands.mjs');
  const main = readKoSource(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const start = main.indexOf("handle('solo:chat'"); const code = main.slice(start, main.indexOf('\n});', start) + 4);
  const run = async (text, opts, { confirmed = false, items = [{ kind: 'command', name: 'loop' }], refuse = false } = {}) => {
    const log = []; let call;
    const solo = {
      fileContext: async () => { if (!confirmed) throw Object.assign(new Error('x'), { code: 'unconfirmed' }); return {}; },
      prepare: async () => { log.push('폴더 확인'); if (refuse) throw Object.assign(new Error('x'), { code: 'cancelled' }); return { ai: 'claude', cwd: '/w' }; },
      chat: (_c, body, _attach, command) => log.push([body, command?.item.name || '보통 글']),
    };
    const env = { handle: (_n, fn) => { call = fn; }, needUser() {}, soloNo: (k) => k, cleanText: (x) => x, holdSession: () => () => {}, orchestrator: { solo }, slashCheck, slashRequest, findRunnable, soloSlash: async () => { log.push('목록'); return items; },
      localError: (m) => new Error(m), t: (k) => k, opRequest: () => '', reviewTargetInput: () => null, aiFileIds: () => [], soloFiles: { ready: async () => {} }, soloSlot: () => '', returnFiles() {}, isAcpPlatform: () => false };
    new Function(...Object.keys(env), code)(...Object.values(env));
    await call('k', text, [], opts).catch((e) => log.push(e.code || e.message));
    return log;
  };
  const check = { command: 'check', ai: 'claude' };
  assert.deepEqual(await run('/loop 5m', check), ['폴더 확인', '목록', ['/loop 5m', 'loop']]);
  assert.deepEqual(await run('/없음 5m', check), ['폴더 확인', '목록', ['/없음 5m', '보통 글']]);
  assert.deepEqual(await run('/loop 5m', check, { items: null }), ['폴더 확인', '목록', ['/loop 5m', '보통 글']]);
  assert.deepEqual(await run('/loop 5m', { ...check, ai: 'codex' }), ['폴더 확인', ['/loop 5m', '보통 글']]);
  assert.deepEqual(await run('/loop 5m', check, { refuse: true }), ['폴더 확인', 'cancelled'], '거절하면 목록도 읽지 않음');
  assert.deepEqual(await run('/loop 5m', check, { confirmed: true }), ['폴더 확인', ['/loop 5m', '보통 글']], '이미 확인받은 폴더는 화면이 가린 대로');
  for (const [text, opts] of [['/loop 5m', undefined], ['/etc/hosts 뭐야', check], ['그냥 글', check]]) assert.deepEqual(await run(text, opts), ['폴더 확인', [text, '보통 글']]);
  assert.equal(slashRequest('/loop 5m', check), null, '채널(ai:chat)은 check 를 명령으로 보지 않음');
});

// ---------- 글로만 온 "/이름": 폰(목록이 없음)과 ACP 에이전트(Mac 화면이 글 그대로 보냄)
const LISTS = {
  claude: [{ kind: 'command', name: 'loop', aliases: ['again'] }, { kind: 'command', name: 'mcp__x__y' }, { kind: 'server', name: 'figma' }],
  codex: [{ kind: 'skill', name: 'mybook:개인-위키', path: '/s/SKILL.md' }],
  gemini: [{ kind: 'command', name: 'compact' }],
};
test('글로 온 명령: 그 플랫폼의 실제 목록에 있는 이름만 명령, 나머지는 보통 글', async () => {
  const { typedCommand } = await import('../electron/aiCommands.mjs');
  const got = async (ai, body, o) => { const r = await typedCommand(ai, body, async () => LISTS[ai], o); return r.command ? `${r.command.ai}:${r.command.item.name}` : r.op ? `op:${r.op}` : ''; };
  for (const [ai, body, want] of [
    ['claude', '/loop 5m', 'claude:loop'], ['claude', '/again', 'claude:loop'], ['claude', '/mcp__x__y', 'claude:mcp__x__y'], ['claude', '/loop\n둘째 줄', ''],
    ['codex', '/mybook:개인-위키 찾아 줘', 'codex:mybook:개인-위키'], ['codex', '/compact', 'op:compact'], ['codex', '/init', 'op:init'], ['codex', '/review 보안만', 'op:review'], ['gemini', '/compact', 'gemini:compact'],
    // 목표는 정하는 글이 있을 때만(폰 목표 줄의 [이어 하기]·입력칸의 /goal 글, WP9). 빈 글·지우기는 Mac 입력칸처럼 보내지 않아요(폰은 turn.goal)
    ['codex', '/goal 배포까지', 'op:goal'], ['codex', '/goal', ''], ['codex', '/goal clear', ''], ['codex', '/goal 지우기', ''],
    // 앱 화면을 여는 명령, MCP 서버 줄, 없는 이름, 경로, 보통 글
    ['claude', '/model', ''], ['claude', '/compact', ''], ['codex', '/model', ''], ['claude', '/figma', ''], ['claude', '/없음', ''], ['claude', '/etc/hosts 뭐야', ''], ['claude', '그냥 /loop', ''], ['gemini', '/init', ''],
  ]) assert.equal(await got(ai, body), want, `${ai} ${body}`);
  assert.equal(await got('codex', '/compact', { files: true }), '', '파일을 붙인 앱 명령은 파일이 버려지지 않게 보통 글로');
  assert.equal(await got('claude', '/loop 5m', { files: true }), 'claude:loop');
});
test('글로 온 명령: 목록을 읽지 못하거나 너무 늦으면 보통 글로 보내고 기다리지 않아요', async () => {
  const { commandRequest, typedCommand } = await import('../electron/aiCommands.mjs');
  const none = { command: null, op: '' };
  assert.deepEqual(await typedCommand('claude', '/loop', async () => null), none);
  assert.deepEqual(await typedCommand('claude', '/loop', () => { throw new Error('x'); }), none);
  assert.deepEqual(await typedCommand('claude', '/loop', () => new Promise(() => {}), { ms: 5 }), none);
  for (const read of [async () => null, () => { throw new Error('x'); }, () => new Promise(() => {})]) for (const name of ['compact', 'review', 'init']) {
    const r = await typedCommand('claude', `/${name} 짧게`, read, { ms: 5 });
    assert.deepEqual([r.command?.ai, r.command?.item.name, commandRequest('claude', r.command?.item, '짧게').prompt], ['claude', name, `/${name} 짧게`], '늘 있는 명령은 목록 없이도');
  }
  assert.deepEqual(await typedCommand('claude', '/compact', async () => []), none, '읽은 목록에 없으면 보통 글');
  assert.deepEqual(await typedCommand('gemini', '/compact', async () => null), none, '다른 에이전트의 명령은 짐작하지 않음');
  let read = 0;
  await typedCommand('claude', '보통 글', async () => { read += 1; return []; });
  await typedCommand('codex', '/compact', async () => { read += 1; return []; });
  assert.equal(read, 0, '보통 글과 앱 명령은 목록을 읽지 않음');
});
test('메인: 폰의 홈·채널과 Mac 의 ACP 에이전트에서 친 "/이름"이 명령으로 실행부에 가요', async () => {
  const { typedCommand, findRunnable } = await import('../electron/aiCommands.mjs');
  const { slashCheck, slashRequest } = await import('../electron/ipcGuard.mjs');
  const main = readKoSource(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const cut = (from, to) => { const i = main.indexOf(from); assert.ok(i > 0, from); return main.slice(i, main.indexOf(to, i) + to.length); };
  const code = [cut('async function remoteSoloSend(', '\n}\n'), cut('const soloTyped = ', '\n'), cut('const roomTyped = ', '\n'), cut('async function phoneCommand(', '\n}\n'), cut('async function remoteRoomAsk(', '\n}\n'),
    cut("handle('ai:chat'", '\n});'), cut("handle('solo:chat'", '\n});'), 'return { remoteSoloSend, remoteRoomAsk, phoneCommand };'].join('\n');
  const at = (ai) => {
    const sent = []; const calls = {}; let live = true;
    const said = (body, command, op) => sent.push([body, command?.item.name || (op ? `op:${op}` : '보통 글')]);
    const orchestrator = {
      solo: { roomElsewhere: async () => {}, fileContext: async () => ({ ai, cwd: '/w' }), prepare: async () => ({ ai, cwd: '/w' }), chat: (_c, body, _a, command, op) => said(body, command, op) },
      workspaceAi: () => ai, notReadyWhy: () => null, confirmServers: async () => {}, chatAsked: async (_r, _ask, send, opts) => { sent.push(opts); send(() => {}); return true; },
      chat: (_r, body, _a, command, _q, op) => said(body, command, op),
    };
    const env = { handle: (n, fn) => { calls[n] = fn; }, needUser() {}, soloNo: (k) => k, roomNo: (k) => k, cleanText: (x) => x, holdSession: () => () => { if (!live) throw new Error('session_changed'); }, orchestrator, slashCheck, slashRequest, findRunnable, typedCommand,
      soloSlash: async () => LISTS[ai], slashItems: async () => LISTS[ai], isAcpPlatform: (x) => x === 'gemini', localError: (m) => new Error(m), t: (k) => k, opRequest: () => '', reviewTargetInput: () => null, quotesInput: () => [], aiFileIds: () => [],
      soloFiles: { ready: async () => {}, staged: new Map() }, aiFiles: { ready: async () => {}, staged: new Map() }, soloSlot: () => '', returnFiles() {}, phoneFilesReady: async () => {}, remoteImage: () => [], phoneRepeats: () => null, confirmStops: () => null,
      roomFiles: { roomAskReady() {}, roomAsk: (_r, body, _i, _f, _id, _stop, as) => said(body, as.command, as.op) } };
    return { ...new Function(...Object.keys(env), code)(...Object.values(env)), calls, sent, leave: () => { live = false; } };
  };
  for (const [ai, body, want] of [['claude', '/loop 5m', 'loop'], ['codex', '/compact', 'op:compact'], ['gemini', '/compact', 'compact'], ['claude', '/없음', '보통 글']]) {
    const a = at(ai); await a.remoteSoloSend('k', body, null); assert.deepEqual(a.sent, [[body, want]], `폰 홈 ${ai}`);
    const b = at(ai); await b.remoteRoomAsk(1, body, null); assert.deepEqual(b.sent, [{ command: want !== '보통 글' }, [body, want]], `폰 채널 ${ai}`);
    for (const scope of ['k', 1]) assert.equal(await at(ai).phoneCommand(scope, body), want !== '보통 글', `폰 지금 보내기 ${ai}`);
  }
  const home = at('gemini'); await home.calls['solo:chat']('k', '/compact 짧게', [], undefined); assert.deepEqual(home.sent, [['/compact 짧게', 'compact']], 'Mac 홈의 ACP');
  const room = at('gemini'); await room.calls['ai:chat'](1, '/compact', [], undefined); assert.deepEqual(room.sent, [{ command: true }, ['/compact', 'compact']], 'Mac 채널의 ACP');
  const plain = at('claude'); await plain.calls['solo:chat']('k', '/loop', [], undefined); assert.deepEqual(plain.sent, [['/loop', '보통 글']], 'Claude·Codex 는 화면이 가린 대로');
  const out = at('claude'); out.leave(); await assert.rejects(out.phoneCommand(1, '/loop'), /session_changed/);
});
test('폰 지금 보내기: 명령은 하는 일에 끼워 넣지 않고 그 일이 끝난 뒤에', async () => {
  const { remoteSteerDeps } = await import('../electron/remoteAi.mjs');
  const steered = []; const asked = [];
  const d = remoteSteerDeps({ orchestrator: { steer: async (k, b) => { steered.push([k, b]); return { ok: true }; }, solo: { steer: async (k, b) => { steered.push([k, b]); return { ok: true }; } } },
    roomNo: (v) => v, soloNo: (v) => v, needUser() {}, body: (x) => x, isCommand: async (k, b) => { asked.push(k); return b === '/loop'; } });
  assert.deepEqual(await d.steer('k', '/loop'), { ok: false, reason: 'command' });
  assert.deepEqual(await d.steer(1, '/loop'), { ok: false, reason: 'command' });
  assert.deepEqual(await d.steer('k', '/없음'), { ok: true });
  assert.deepEqual(await d.steer(1, '보통 글'), { ok: true });
  assert.deepEqual([steered, asked], [[['k', '/없음'], [1, '보통 글']], ['k', 1, 'k']]);
});

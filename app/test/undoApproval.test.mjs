// 승인을 기다리는 사이 사람이 같은 파일을 고친 때의 [되돌리기]: AI 가 고친 것만 되돌리고 사람이 고친 글은 남겨요.
// 거절한 고침은 쓰이지 않았으니 기다림을 풀고, 다음 고침을 처음처럼 되돌릴 수 있어요.
// 승인을 받는 길마다(Claude 의 승인 카드·보호 훅·열어 둔 세션·차례 사이, Codex 의 새 요청·옛 요청) 가짜 SDK 와 가짜 app-server 로 돌려요. 실제 AI 는 부르지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chatPreToolUse, liveIdleCtx, runClaude, setClaudeDepsForTest } from '../electron/ai/claude.mjs';
import { ClaudeLive } from '../electron/ai/claudeLive.mjs';
import { showCodexEvent } from '../electron/ai/codex.mjs';
import { liveFeed } from '../electron/ai/feed.mjs';
import { undoKeeper, undoRestore } from '../electron/undo.mjs';
import { changedFiles } from '../src/lib/aiParts.js';

function room(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'undo-approval-')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const dir = join(root, 'work'), keep = join(root, 'undo'), file = join(dir, 'a.txt');
  mkdirSync(dir);
  writeFileSync(file, '처음');
  return { root, dir, keep, file, text: () => readFileSync(file, 'utf8'), keeper: undoKeeper(keep, 's') };
}

test('승인할 때 다시 봄: 도구가 아직 쓰지 않았으면 그때 내용으로 보관하고, 이미 고친 파일이면 되돌리지 않음', (t) => {
  const run = (work) => { const x = room(t); work({ ...x, user: (s) => writeFileSync(x.file, s), ask: (edit) => x.keeper.keep(x.file, { completionExpected: true, edit }), ok: (edit) => x.keeper.keep(x.file, { completionExpected: true, edit, approved: true }), write: (s) => { writeFileSync(x.file, s); x.keeper.finished(x.file); } }); return { ...x, saved: x.keeper.save('s') }; };
  const first = run(({ ask, user, ok, write }) => { ask('1'); user('사람'); ok('1'); write('사람+AI'); });
  assert.equal(first.saved.unsure, undefined);
  undoRestore(first.keep, first.saved.id);
  assert.equal(first.text(), '사람');

  const calm = run(({ ask, ok, write }) => { ask('1'); ok('1'); write('AI'); ask('2'); ok('2'); write('AI 둘'); });
  assert.equal(calm.saved.unsure, undefined);
  undoRestore(calm.keep, calm.saved.id);
  assert.equal(calm.text(), '처음', '그사이 고친 것이 없으면 전과 같음');

  const made = run(({ file, ask, user, ok, write }) => { rmSync(file); ask('1'); user('사람이 만든 파일'); ok('1'); write('AI'); });
  undoRestore(made.keep, made.saved.id);
  assert.equal(made.text(), '사람이 만든 파일', '없던 파일을 사람이 먼저 만듦');

  for (const [what, work] of [
    ['도구가 앞서 고친 파일', ({ ask, user, ok, write }) => { ask('1'); ok('1'); write('AI'); ask('2'); user('AI+사람'); ok('2'); write('AI+사람+AI'); }],
    ['두 고침이 겹침', ({ ask, user, ok, write }) => { ask('1'); ask('2'); user('사람'); ok('2'); write('AI'); }],
    ['승인을 알리지 않고 같은 고침을 또 알림', ({ ask, user, write }) => { ask('1'); user('사람'); ask('1'); write('AI'); }],
  ]) {
    const x = run(work), now = x.text();
    assert.equal(x.saved.unsure, true, what);
    assert.throws(() => undoRestore(x.keep, x.saved.id), { code: 'undo_conflict' }, what);
    assert.equal(x.text(), now, what);
  }
});

const SIG = () => ({ signal: new AbortController().signal, toolUseID: 't1' });
/** Claude Code 가 하는 차례 그대로: PreToolUse 훅 → (묻기로 했으면) canUseTool → 쓰기 → PostToolUse */
async function edit({ preToolUse, canUseTool, postToolUse }, file, text) {
  const call = { tool_name: 'Edit', tool_input: { file_path: file } };
  const hook = await preToolUse({ hook_event_name: 'PreToolUse', ...call }, 't1', SIG());
  const said = hook.hookSpecificOutput?.permissionDecision || ((await canUseTool('Edit', call.tool_input, SIG())).behavior === 'allow' ? 'allow' : 'deny');
  if (said !== 'allow') return said;
  writeFileSync(file, text);
  await postToolUse({ hook_event_name: 'PostToolUse', ...call }, 't1', SIG());
  return said;
}
const hooksOf = (o) => ({ preToolUse: o.hooks.PreToolUse[0].hooks[0], canUseTool: o.canUseTool, postToolUse: o.hooks.PostToolUse[0].hooks[0] });
/** 가짜 SDK: 받은 요청마다 파일을 하나 고치고 끝냄 */
const sdk = (work) => ({ prompt, options }) => ({
  async *[Symbol.asyncIterator]() {
    const end = (uuid) => ({ type: 'result', subtype: 'success', result: '끝', user_message_uuids: uuid ? [uuid] : [], queued_turn_count: 0, session_id: 's1' });
    if (typeof prompt === 'string') { await work(options); yield end(''); return; }
    for await (const m of prompt) { await work(options); yield end(m.uuid); }
  },
  close() {}, interrupt: async () => {}, setPermissionMode: async () => {}, setModel: async () => {},
});
const ways = {
  '승인 카드(한 번 실행)': async (x, say) => runClaude({ ...say, cwd: x.dir }),
  '승인 카드(열어 둔 세션)': async (x, say) => { const live = new ClaudeLive({ idleMs: 0 }); try { return await runClaude({ ...say, cwd: x.dir, live, scope: 7 }); } finally { live.closeAll('test'); } },
  '보호 훅(흐름 작업)': async (x, say) => runClaude({ ...say, cwd: x.dir, work: true }),
};
for (const [what, go] of Object.entries(ways)) {
  for (const answer of ['once', 'deny']) {
    test(`Claude ${what}: 기다리는 사이 사람이 고치면 되돌려도 그 글이 남음 (${answer})`, async (t) => {
      const x = room(t), file = what.startsWith('보호') ? join(x.dir, '.claude', 'settings.json') : x.file;
      mkdirSync(join(x.dir, '.claude'));
      writeFileSync(file, '처음');
      let asked = 0, said = '';
      const restore = setClaudeDepsForTest({ query: sdk(async (o) => { said = await edit(hooksOf(o), file, '사람+AI'); }), locate: async () => '/fake/claude', userMode: () => '' });
      t.after(restore);
      await go(x, { mode: 'chat', prompt: 'x', system: '', onEdit: x.keeper.keep, onEditDone: x.keeper.finished, askApproval: async () => { asked += 1; writeFileSync(file, '사람'); return answer; } });
      assert.deepEqual([asked, said], [1, answer === 'once' ? 'allow' : 'deny']);
      const saved = x.keeper.save('s');
      if (answer === 'once') { assert.equal(saved.unsure, undefined); undoRestore(x.keep, saved.id); }
      assert.equal(readFileSync(file, 'utf8'), '사람');
    });
  }
}

test('차례 사이(백그라운드)에 고친 파일도 승인할 때 다시 봄', async (t) => {
  const { Orchestrator } = await import('../electron/orchestrator.mjs');
  const x = room(t);
  const orch = { undoDir: x.keep, bgEdits: new Map(), claudeLive: {}, undoOwner: () => null };
  const spec = { askApproval: async () => { writeFileSync(x.file, '사람'); return 'once'; }, onEdit: (p, o) => Orchestrator.prototype.bgEdit.call(orch, 1, p, o), onEditDone: (p) => Orchestrator.prototype.bgEdit.call(orch, 1, p, { finished: true }) };
  const ctx = liveIdleCtx({ scope: 1, pool: { idle: () => spec }, hold: (p) => p }, x.dir);
  assert.equal(await edit(ctx, x.file, '사람+AI'), 'allow');
  const { keeper, timer } = orch.bgEdits.get(1);
  clearTimeout(timer);
  const saved = keeper.save('s');
  assert.equal(saved.unsure, undefined);
  undoRestore(x.keep, saved.id);
  assert.equal(x.text(), '사람');
});

for (const [what, ask] of [['새 요청', { method: 'item/fileChange/requestApproval', params: { itemId: 'f1' } }],
  ['옛 요청', { method: 'applyPatchApproval', params: { callId: 'f1', fileChanges: { 'a.txt': { type: 'update', unified_diff: '@@\n-old\n+new', move_path: null } } } }]]) {
  test(`Codex ${what}: 승인을 기다리는 사이 사람이 고치면 되돌려도 그 글이 남음`, (t) => {
    const x = room(t), bin = join(x.root, '.local', 'bin'), fake = join(bin, 'codex');
    writeFileSync(x.file, 'old\n둘\n');
    mkdirSync(bin, { recursive: true });
    writeFileSync(fake, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(fileURLToPath(new URL('./support/fake-codex.cjs', import.meta.url)))} "$@"\n`);
    chmodSync(fake, 0o755);
    const app = fileURLToPath(new URL('../electron/', import.meta.url)), s = JSON.stringify;
    const script = `
      import { readFileSync, writeFileSync } from 'node:fs';
      const { setLocation } = await import(${s(`${app}ai/locate.mjs`)});
      setLocation('codex', ${s(fake)});
      const { runCodex } = await import(${s(`${app}ai/codex.mjs`)});
      const { undoKeeper, undoRestore } = await import(${s(`${app}undo.mjs`)});
      const keeper = undoKeeper(${s(x.keep)}), read = () => readFileSync(${s(x.file)}, 'utf8');
      await runCodex({ mode: 'chat', cwd: ${s(x.dir)}, prompt: 'x', system: '', askApproval: async () => { writeFileSync(${s(x.file)}, 'old\\n둘\\n사람\\n'); return 'once'; },
        onEdit: keeper.keep, onEditDone: keeper.finished, onPart() {} });
      const saved = keeper.save('c1'), after = read();
      undoRestore(${s(x.keep)}, saved.id);
      console.log(JSON.stringify({ after, unsure: !!saved.unsure, restored: read() }));
      process.exit(0);`;
    const run = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], { env: { ...process.env, HOME: x.root, FAKE_CWD: x.dir, FAKE_CODEX_MODE: 'edit-finish', FAKE_CODEX_ASKS: s([ask]) }, encoding: 'utf8', timeout: 20000 });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout.trim().split('\n').at(-1)), { after: 'new\n둘\n사람\n', unsure: false, restored: 'old\n둘\n사람\n' });
  });
}

test('거절한 고침: 기다림을 풀어 다음 고침을 되돌릴 수 있고, 거절된 고침만 있던 파일은 세지 않으며, 모르면 되돌리지 않음', (t) => {
  const run = (work) => {
    const x = room(t), keep = (edit, o) => x.keeper.keep(x.file, { edit, ...o });
    work({ ...x, user: (s) => writeFileSync(x.file, s), ask: (edit) => keep(edit, { completionExpected: true }), ok: (edit) => keep(edit, { completionExpected: true, approved: true }), no: (edit, dropped = 'denied') => keep(edit, { dropped }),
      write: (s, edit) => { writeFileSync(x.file, s); x.keeper.finished(x.file, edit); }, again: (edit) => x.keeper.finished(x.file, edit) });
    return { ...x, saved: x.keeper.save('s') };
  };
  for (const [what, back, work] of [
    ['거절 뒤 다시 고침', '처음', ({ ask, no, ok, write }) => { ask('1'); no('1'); ask('2'); ok('2'); write('AI', '2'); }],
    ['기다리는 사이 사람이 고치고 거절', '사람', ({ ask, user, no, ok, write }) => { ask('1'); user('사람'); no('1'); ask('2'); ok('2'); write('AI', '2'); }],
    ['거절한 뒤 사람이 고침(다음 고침은 묻지 않음)', '사람', ({ ask, user, no, write }) => { ask('1'); no('1'); user('사람'); ask('2'); write('AI', '2'); }],
    ['앞서 고친 파일의 둘째 고침만 거절', '처음', ({ ask, no, ok, write }) => { ask('1'); ok('1'); write('AI', '1'); ask('2'); no('2'); ask('3'); ok('3'); write('AI 셋', '3'); }],
    ['함께 기다리다 먼저 것만 거절', '사람', ({ ask, user, no, ok, write }) => { ask('1'); ask('2'); no('1'); user('사람'); ok('2'); write('AI', '2'); }],
    ['함께 기다리다 나중 것만 거절', '처음', ({ ask, no, ok, write }) => { ask('1'); ask('2'); no('2'); ok('1'); write('AI', '1'); }],
    ['함께 기다리다 쓴 뒤에 다른 것을 거절', '사람', ({ ask, user, no, ok, write }) => { ask('1'); ask('2'); user('사람'); ok('2'); write('AI', '2'); no('1'); }],
    ['거절했다고 알린 도구가 끝남도 알리지 않고 씀', '사람+몰래', ({ ask, user, no, ok, write }) => { ask('1'); no('1'); user('사람+몰래'); ask('2'); ok('2'); write('AI', '2'); }],
    ['함께 기다리다 먼저 쓴 뒤 나중 것이 실패', '처음', ({ ask, no, write }) => { ask('1'); ask('2'); write('AI', '1'); no('2', 'failed'); }],
    ['거절된 번호가 다시 쓰임', '사람', ({ ask, user, no, ok, write }) => { ask('1'); no('1'); ask('1'); user('사람'); ok('1'); write('AI', '1'); }],
    ['실패한 고침(내용이 그대로) 뒤 다시 고침', '처음', ({ ask, no, write }) => { ask('1'); no('1', 'failed'); ask('2'); write('AI', '2'); }],
  ]) {
    const x = run(work);
    assert.deepEqual([x.saved?.files, x.saved?.unsure], [['a.txt'], undefined], what);
    undoRestore(x.keep, x.saved.id);
    assert.equal(x.text(), back, what);
  }
  for (const [what, work] of [
    ['거절만', ({ ask, no }) => { ask('1'); no('1'); }],
    ['거절한 뒤 사람이 고침', ({ ask, no, user }) => { ask('1'); no('1'); user('사람'); }],
    ['기다리는 사이 사람이 고침', ({ ask, no, user }) => { ask('1'); user('사람'); no('1'); }],
    ['기다림이 끝난 고침을 늦게 승인', ({ ask, no, ok, user }) => { ask('1'); no('1'); ok('1'); user('사람'); }],
    ['너무 큰 파일', ({ ask, no, user }) => { user('가'.repeat(1024 * 1024)); ask('1'); no('1'); }],
  ]) assert.equal(run(work).saved, null, what);
  for (const [what, work] of [
    ['앞서 고친 파일을 사람이 또 고친 뒤 거절하고 다시 고침', ({ ask, user, no, ok, write }) => { ask('1'); ok('1'); write('AI', '1'); ask('2'); user('AI+사람'); no('2'); ask('3'); ok('3'); write('AI+사람+AI', '3'); }],
    ['거절했다고 알린 도구가 실제로 씀', ({ ask, user, no, write }) => { ask('1'); user('사람'); no('1'); write('사람+AI', '1'); }],
    ['거절했다고 알린 도구가 다음 고침 사이에 씀', ({ ask, user, no, write }) => { ask('1'); no('1'); user('사람'); ask('2'); write('사람+AI', '1'); write('AI', '2'); }],
    ['하나를 거절해도 남은 둘이 겹침', ({ ask, user, no, ok, write }) => { ask('1'); ask('2'); ask('3'); no('1'); user('사람'); ok('3'); write('AI', '3'); }],
    ['끝남이 늦는 사이 사람이 고치고 다음 고침이 실패함', ({ ask, user, no, again }) => { ask('1'); user('AI'); ask('2'); user('AI+사람'); again('1'); no('2', 'failed'); }],
    ['끝남이 두 번 오는 사이 사람이 고침', ({ ask, user, write, again }) => { ask('1'); write('AI', '1'); user('AI+사람'); again('1'); }],
    ['다시 쓰인 번호의 둘째 고침 전에 사람이 고침', ({ ask, user, ok, write }) => { ask('1'); ok('1'); write('AI', '1'); ask('1'); user('AI+사람'); ok('1'); write('AI+사람+AI', '1'); }],
    ['일부를 쓰고 실패함', ({ ask, user, no }) => { ask('1'); user('쓰다 만 것'); no('1', 'failed'); }],
  ]) {
    const x = run(work), now = x.text();
    assert.equal(x.saved.unsure, true, what);
    assert.throws(() => undoRestore(x.keep, x.saved.id), { code: 'undo_conflict' }, what);
    assert.equal(x.text(), now, what);
  }
});

/** 가짜 SDK: work 는 고침을 차례로 하며 Claude Code 가 보내는 메시지(도구 호출·결과)를 내놓음. after 는 차례가 끝난 뒤(백그라운드) */
const sdkSay = (work, after) => ({ prompt, options }) => ({
  async *[Symbol.asyncIterator]() {
    const end = (uuid) => ({ type: 'result', subtype: 'success', result: '끝', user_message_uuids: uuid ? [uuid] : [], queued_turn_count: 0, session_id: 's1' });
    if (typeof prompt === 'string') { yield* work(options); yield end(''); return; }
    for await (const m of prompt) { yield* work(options); yield end(m.uuid); if (after) yield* after(options); }
  },
  close() {}, interrupt: async () => {}, setPermissionMode: async () => {}, setModel: async () => {},
});
/** 고침 하나. rule: 묻지 않고 정해짐('deny' 규칙·승인 방식이 막음, 'allow' 자동 허용), 없으면 canUseTool 로 물음 */
async function* editSay(o, file, id, text, rule = '', parent = null) {
  const input = { file_path: file }, call = { tool_name: 'Edit', tool_input: input, tool_use_id: id }, h = hooksOf(o);
  yield { type: 'assistant', parent_tool_use_id: parent, session_id: 's1', message: { content: [{ type: 'tool_use', id, name: 'Edit', input }] } };
  const hook = await h.preToolUse({ hook_event_name: 'PreToolUse', ...call }, id, { signal: SIG().signal });
  const said = hook.hookSpecificOutput?.permissionDecision || rule || ((await h.canUseTool('Edit', input, { ...SIG(), toolUseID: id })).behavior === 'allow' ? 'allow' : 'deny');
  if (said === 'allow') { writeFileSync(file, text); await h.postToolUse({ hook_event_name: 'PostToolUse', ...call }, id, SIG()); }
  yield { type: 'user', parent_tool_use_id: parent, session_id: 's1', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: said !== 'allow', content: said === 'allow' ? '고침' : 'Permission to use Edit has been denied.' }] } };
}
for (const [what, go] of Object.entries(ways)) {
  const guard = what.startsWith('보호');
  const start = (t, work) => {
    const x = room(t), file = guard ? join(x.dir, '.claude', 'settings.json') : x.file;
    mkdirSync(join(x.dir, '.claude'));
    writeFileSync(file, '처음');
    t.after(setClaudeDepsForTest({ query: sdkSay((o) => work(o, file)), locate: async () => '/fake/claude', userMode: () => '' }));
    return { ...x, file, text: () => readFileSync(file, 'utf8') };
  };
  test(`Claude ${what}: 첫 고침을 거절하고 다시 고치면 되돌릴 수 있음`, async (t) => {
    const x = start(t, async function* (o, file) { yield* editSay(o, file, 't1', 'AI'); yield* editSay(o, file, 't2', '사람+AI'); });
    const said = ['deny', 'once'];
    await go(x, { mode: 'chat', prompt: 'x', system: '', onEdit: x.keeper.keep, onEditDone: x.keeper.finished, askApproval: async () => { if (said.length === 2) writeFileSync(x.file, '사람'); return said.shift(); } });
    assert.deepEqual([said.length, x.text()], [0, '사람+AI']);
    const saved = x.keeper.save('s');
    assert.equal(saved.unsure, undefined);
    undoRestore(x.keep, saved.id);
    assert.equal(x.text(), '사람');
  });
  for (const cut of [false, true]) test(`Claude ${what}: 거절한 고침만 있으면 사람이 그 파일을 고쳐도 되돌릴 파일로 세지 않음${cut ? '(도구 결과가 오기 전에 멈춤)' : ''}`, async (t) => {
    const x = start(t, async function* (o, file) { for await (const m of editSay(o, file, 't1', 'AI')) if (!cut || m.type !== 'user') yield m; });
    const parts = new Map();
    await go(x, { mode: 'chat', prompt: 'x', system: '', onEdit: x.keeper.keep, onEditDone: x.keeper.finished, onPart: (p) => parts.set(p.id, { ...parts.get(p.id), ...p }), askApproval: async () => 'deny' });
    writeFileSync(x.file, '사람');
    assert.deepEqual([x.keeper.waiting(), changedFiles(x.keeper.mark([...parts.values()])).files, x.keeper.save('s')], [false, [], null]);
  });
  if (guard) continue; // 보호 훅은 늘 물어서 규칙이 먼저 정하지 않아요
  test(`Claude ${what}: 묻지 않고 규칙이 막은 고침도 기다림을 풂`, async (t) => {
    const x = start(t, async function* (o, file) { yield* editSay(o, file, 't1', 'AI', 'deny'); writeFileSync(file, '사람'); yield* editSay(o, file, 't2', '사람+AI', 'allow'); });
    await go(x, { mode: 'chat', prompt: 'x', system: '', onEdit: x.keeper.keep, onEditDone: x.keeper.finished, askApproval: async () => { throw new Error('묻지 않아야 함'); } });
    const saved = x.keeper.save('s');
    assert.equal(saved.unsure, undefined);
    undoRestore(x.keep, saved.id);
    assert.equal(x.text(), '사람');
  });
}

for (const rule of ['', 'deny']) {
  test(`차례 사이(백그라운드): ${rule ? '규칙이 막은' : '카드에서 거절한'} 고침의 기다림을 풀고 다음 고침을 되돌림`, async (t) => {
    const { Orchestrator } = await import('../electron/orchestrator.mjs');
    const x = room(t), orch = { undoDir: x.keep, bgEdits: new Map(), undoOwner: () => null, claudeLive: {} }, said = ['deny', 'once'];
    let over;
    const done = new Promise((r) => { over = r; });
    t.after(setClaudeDepsForTest({ locate: async () => '/fake/claude', userMode: () => '', query: sdkSay(async function* () {}, async function* (o) {
      yield* editSay(o, x.file, 'b1', 'AI', rule, 'agent');
      const waits = orch.bgEdits.get(7).keeper.waiting();
      writeFileSync(x.file, '사람');
      yield* editSay(o, x.file, 'b2', '사람+AI', rule && 'allow', 'agent');
      over(waits);
    }) }));
    const live = new ClaudeLive({ idleMs: 0, idle: () => ({ askApproval: async () => said.shift(), onEdit: (p, o) => Orchestrator.prototype.bgEdit.call(orch, 7, p, o), onEditDone: (p, edit) => Orchestrator.prototype.bgEdit.call(orch, 7, p, { finished: true, edit }) }) });
    t.after(() => live.closeAll('test'));
    await runClaude({ mode: 'chat', prompt: 'x', system: '', cwd: x.dir, live, scope: 7, askApproval: async () => 'deny', onEdit: x.keeper.keep, onEditDone: x.keeper.finished });
    assert.equal(await done, false, '거절한 뒤에는 기다리지 않음');
    const { keeper, timer } = orch.bgEdits.get(7);
    clearTimeout(timer);
    const saved = keeper.save('s');
    assert.equal(saved.unsure, undefined);
    undoRestore(x.keep, saved.id);
    assert.equal(x.text(), '사람');
    assert.equal(x.keeper.save('s'), null);
  });
}

test('보호 훅의 기다림이 시간을 넘기거나 묻다가 실패해도 거절로 보고 기다림을 풂', async (t) => {
  for (const approve of [() => new Promise(() => {}), async () => { throw new Error('실패'); }]) {
    const x = room(t), file = join(x.dir, '.claude', 'settings.json');
    mkdirSync(join(x.dir, '.claude'));
    writeFileSync(file, '처음');
    const hook = chatPreToolUse({ cwd: x.dir, onEdit: x.keeper.keep, onEditDone: x.keeper.finished, approve, waitMs: 20 });
    const keep = setTimeout(() => {}, 5000);
    const r = await hook({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: file }, tool_use_id: 't1' }, 't1', SIG());
    clearTimeout(keep);
    assert.equal(r.hookSpecificOutput.permissionDecision, 'deny');
    writeFileSync(file, '사람');
    assert.deepEqual([x.keeper.waiting(), x.keeper.save('s')], [false, null]);
  }
});

for (const [what, ask] of [['새 요청', 'new'], ['옛 요청', 'old'], ['묻지 않고 막음', '']]) {
  test(`Codex ${what}: 첫 고침을 거절하고 다시 고치면 되돌릴 수 있고, 거절한 고침만 있으면 세지 않음`, (t) => {
    const go = (edits) => {
      const x = room(t), bin = join(x.root, '.local', 'bin'), fake = join(bin, 'codex');
      mkdirSync(bin, { recursive: true });
      writeFileSync(fake, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(fileURLToPath(new URL('./support/fake-codex.cjs', import.meta.url)))} "$@"\n`);
      chmodSync(fake, 0o755);
      const app = fileURLToPath(new URL('../electron/', import.meta.url)), s = JSON.stringify;
      const script = `
        import { readFileSync } from 'node:fs';
        const { setLocation } = await import(${s(`${app}ai/locate.mjs`)});
        setLocation('codex', ${s(fake)});
        const { runCodex } = await import(${s(`${app}ai/codex.mjs`)});
        const { undoKeeper, undoRestore } = await import(${s(`${app}undo.mjs`)});
        const keeper = undoKeeper(${s(x.keep)}), read = () => readFileSync(${s(x.file)}, 'utf8'), said = ${s(ask ? ['deny', 'once'] : ['once'])};
        await runCodex({ mode: 'chat', cwd: ${s(x.dir)}, prompt: 'x', system: '', askApproval: async () => said.shift(), onEdit: keeper.keep, onEditDone: keeper.finished, onPart() {} });
        const waits = keeper.waiting(), saved = keeper.save('c1'), after = read();
        if (saved) undoRestore(${s(x.keep)}, saved.id);
        console.log(JSON.stringify({ waits, after, files: saved?.files || [], unsure: !!saved?.unsure, restored: read() }));
        process.exit(0);`;
      const run = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], { env: { ...process.env, HOME: x.root, FAKE_CWD: x.dir, FAKE_CODEX_MODE: 'edit-seq', FAKE_CODEX_EDITS: s(edits) }, encoding: 'utf8', timeout: 20000 });
      assert.equal(run.status, 0, run.stderr);
      return JSON.parse(run.stdout.trim().split('\n').at(-1));
    };
    const first = { id: 'f1', text: 'AI', ask };
    assert.deepEqual(go([first, { id: 'f2', text: '사람+AI', ask: ask || 'new', before: '사람' }]), { waits: false, after: '사람+AI', files: ['a.txt'], unsure: false, restored: '사람' });
    assert.deepEqual(go([first]), { waits: false, after: '처음', files: [], unsure: false, restored: '처음' });
  });
}

/** 가짜 Codex 로 고침을 차례로 하고 되돌려 봄 */
function codexSeq(t, edits, first = '처음') {
  const x = room(t), bin = join(x.root, '.local', 'bin'), fake = join(bin, 'codex');
  mkdirSync(bin, { recursive: true });
  writeFileSync(fake, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(fileURLToPath(new URL('./support/fake-codex.cjs', import.meta.url)))} "$@"\n`);
  chmodSync(fake, 0o755);
  writeFileSync(x.file, first);
  const app = fileURLToPath(new URL('../electron/', import.meta.url)), s = JSON.stringify;
  const script = `
    import { readFileSync } from 'node:fs';
    const { setLocation } = await import(${s(`${app}ai/locate.mjs`)});
    setLocation('codex', ${s(fake)});
    const { runCodex } = await import(${s(`${app}ai/codex.mjs`)});
    const { undoKeeper, undoRestore } = await import(${s(`${app}undo.mjs`)});
    const keeper = undoKeeper(${s(x.keep)}), read = () => readFileSync(${s(x.file)}, 'utf8');
    await runCodex({ mode: 'chat', cwd: ${s(x.dir)}, prompt: 'x', system: '', askApproval: async () => { throw new Error('묻지 않아야 함'); }, onEdit: keeper.keep, onEditDone: keeper.finished, onPart() {} });
    const waits = keeper.waiting(), saved = keeper.save('c1'), after = read();
    if (saved) undoRestore(${s(x.keep)}, saved.id);
    console.log(JSON.stringify({ waits, after, files: saved?.files || [], unsure: !!saved?.unsure, restored: read() }));
    process.exit(0);`;
  const run = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], { env: { ...process.env, HOME: x.root, FAKE_CWD: x.dir, FAKE_CODEX_MODE: 'edit-seq', FAKE_CODEX_EDITS: s(edits) }, encoding: 'utf8', timeout: 20000 });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout.trim().split('\n').at(-1));
}

test('Codex 자동 검토: 검토하는 동안 사람이 고친 글은 되돌려도 남고, 검토가 막은 고침은 세지 않음', (t) => {
  // late: 허용 알림을 Codex 가 쓴 뒤에 읽어도 같음(Codex 는 앱의 답을 기다리지 않아요)
  for (const late of [false, true]) {
    const edit = { id: 'f1', ask: 'review', review: 'approved', late };
    assert.deepEqual(codexSeq(t, [{ ...edit, plain: 'AI\n둘\n셋\n', during: '처음\n둘\n사람\n', text: 'AI\n둘\n사람\n' }], '처음\n둘\n셋\n'), { waits: false, after: 'AI\n둘\n사람\n', files: ['a.txt'], unsure: false, restored: '처음\n둘\n사람\n' }, String(late));
    assert.deepEqual(codexSeq(t, [{ ...edit, text: 'AI' }]), { waits: false, after: 'AI', files: ['a.txt'], unsure: false, restored: '처음' }, String(late));
  }
  assert.deepEqual(codexSeq(t, [{ id: 'f1', text: 'AI', ask: 'review', review: 'denied', during: '사람' }]), { waits: false, after: '사람', files: [], unsure: false, restored: '사람' });
});

test('Codex 자동 검토의 결과마다: 허용이면 그때 내용을 다시 보관하고, 거절·시간 넘김·그만둠이면 기다림을 풀며, 고침의 검토가 아니면 지나침', (t) => {
  const run = (review, action = {}, target = 'f1') => {
    const x = room(t), fileChanges = new Map(), feed = liveFeed(), said = [];
    const ev = (method, params) => showCodexEvent(feed, method, { threadId: 't', turnId: 'u', ...params }, { cwd: x.dir, fileChanges, onEdit: (p, o) => { said.push(o); x.keeper.keep(p, o); }, onEditDone: x.keeper.finished });
    ev('item/started', { item: { type: 'fileChange', id: 'f1', changes: [{ path: x.file, kind: { type: 'update' }, diff: '' }] } });
    said.length = 0;
    ev('item/autoApprovalReview/started', { targetItemId: target, review: { status: 'inProgress' }, action: { type: 'applyPatch', cwd: x.dir, files: [x.file], ...action } });
    ev('item/autoApprovalReview/completed', { targetItemId: target, review: { status: review }, action: { type: 'applyPatch', cwd: x.dir, files: [x.file], ...action } });
    return said;
  };
  const again = { completionExpected: true, approved: true, change: { type: '' } }; // change: 고칠 내용을 알려 주지 않음
  assert.deepEqual(run('approved'), [{ ...again, edit: 'f1' }]);
  for (const no of ['denied', 'timedOut', 'aborted']) assert.deepEqual(run(no), [{ edit: 'f1', dropped: 'denied' }], no);
  assert.deepEqual(run('inProgress'), []);
  assert.deepEqual(run(undefined), []);
  assert.deepEqual(run('나중에 생긴 값'), [{ ...again, edit: 'f1' }], '모르는 결과면 사람이 고친 글을 지우지 않게 다시 봄');
  assert.deepEqual(run('approved', {}, 'f9'), [{ ...again, edit: 'f9' }], '시작 알림을 못 받았으면 검토가 알려 준 파일로');
  assert.deepEqual(run('approved', { type: 'command' }), []);
  assert.deepEqual(run('approved', {}, null), []);
});

/** 차례 사이 보관(bgEdit)만 쓰는 가짜 조정부. lines: 남긴 되돌리기 줄 */
async function bgRoom(t) {
  const { Orchestrator } = await import('../electron/orchestrator.mjs');
  const x = room(t), lines = [];
  const orch = { undoDir: x.keep, me: { id: 1 }, bgEdits: new Map(), undoOwner: () => null, claudeLive: {}, workBoard: () => [], roomUnavailable: () => false, logOf: () => ({ appendLog: (_, e) => e }), emit: (_kind, _scope, e) => lines.push(e.undo) };
  return { ...x, lines, orch, tell: (path, o) => Orchestrator.prototype.bgEdit.call(orch, 7, path, o) };
}

for (const [what, first, answer] of [['차례 사이에 물은 고침을 새 차례 중에 승인', 'idle', 'once'], ['차례 중에 물은 고침을 차례가 끝난 뒤 승인', 'turn', 'once'], ['차례 중에 물은 고침을 차례가 끝난 뒤 거절', 'turn', 'deny'], ['차례 중에 시작한 고침이 묻지 않고 차례가 끝난 뒤 씀', 'turn', ''], ['차례가 끝난 뒤 카드에 답하기 전에 세션이 닫힘', 'turn', 'close']]) {
  test(`${what}: 고침을 알린 곳에서 끝까지 보관해 되돌릴 수 있음`, async (t) => {
    const x = await bgRoom(t), keepers = [], input = { file_path: x.file }, call = { tool_name: 'Edit', tool_input: input, tool_use_id: 'b1', agent_id: 'agent' };
    const opts = () => ({ signal: new AbortController().signal, toolUseID: 'b1', agentID: 'agent' });
    let say, over, asked, held;
    const card = new Promise((r) => { say = r; }), done = new Promise((r) => { over = r; });
    const use = { type: 'assistant', parent_tool_use_id: 'agent', session_id: 's1', message: { content: [{ type: 'tool_use', id: 'b1', name: 'Edit', input }] } };
    const end = (uuid) => ({ type: 'result', subtype: 'success', result: '끝', user_message_uuids: [uuid], queued_turn_count: 0, session_id: 's1' });
    const query = ({ prompt, options: o }) => ({
      async *[Symbol.asyncIterator]() {
        const start = async () => { await o.hooks.PreToolUse[0].hooks[0]({ hook_event_name: 'PreToolUse', ...call }, 'b1', opts()); asked = answer ? o.canUseTool('Edit', input, opts()) : Promise.resolve({ behavior: 'allow' }); };
        const finish = async () => {
          const ok = (await asked).behavior === 'allow';
          if (ok) { writeFileSync(x.file, '사람+AI'); await o.hooks.PostToolUse[0].hooks[0]({ hook_event_name: 'PostToolUse', ...call }, 'b1', opts()); }
          return { type: 'user', parent_tool_use_id: 'agent', session_id: 's1', message: { content: [{ type: 'tool_result', tool_use_id: 'b1', is_error: !ok, content: ok ? '고침' : '거절' }] } };
        };
        let turns = 0;
        for await (const m of prompt) {
          turns += 1;
          if (first === 'turn') { yield use; await start(); if (answer) writeFileSync(x.file, '사람 먼저'); yield end(m.uuid); await new Promise((r) => setTimeout(r, 30)); if (answer) writeFileSync(x.file, '사람'); held = x.orch.bgEdits.get(7)?.keeper.waiting({ asking: true }); if (answer === 'close') { over(); return; } say(answer); yield await finish(); over(); continue; }
          if (turns === 1) { yield end(m.uuid); await new Promise((r) => setTimeout(r, 30)); yield use; await start(); over(); continue; }
          writeFileSync(x.file, '사람'); say(answer); yield await finish(); yield end(m.uuid);
        }
      },
      close() {}, interrupt: async () => {}, setPermissionMode: async () => {}, setModel: async () => {},
    });
    t.after(setClaudeDepsForTest({ query, locate: async () => '/fake/claude', userMode: () => '' }));
    const live = new ClaudeLive({ idleMs: 0, idle: () => ({ askApproval: () => card, onEdit: x.tell, onEditDone: (p, edit) => x.tell(p, { finished: true, edit }), roomAllowed: new Set() }) });
    t.after(() => live.closeAll('test'));
    const turn = async (sessionId) => { const k = undoKeeper(x.keep, 's'); await runClaude({ mode: 'chat', prompt: 'x', system: '', sessionId, cwd: x.dir, live, scope: 7, askApproval: () => card, onEdit: k.keep, onEditDone: k.finished }); keepers.push(k.save('s')); };
    await turn();
    await done;
    if (first === 'idle') await turn('s1'); // 같은 세션을 이어 씀
    await new Promise((r) => setTimeout(r, 20));
    const b = x.orch.bgEdits.get(7);
    clearTimeout(b.timer);
    assert.equal(b.keeper.waiting(), false);
    if (first === 'turn') assert.equal(held, !!answer, '카드가 떠 있는지도 넘김');
    assert.deepEqual(keepers.filter(Boolean), [], '차례의 답에는 쓰지 않은 파일이 달리지 않음');
    const saved = b.keeper.save('s');
    if (['deny', 'close'].includes(answer)) { assert.equal(saved, null); return; }
    assert.deepEqual([saved.files, saved.unsure], [['a.txt'], undefined]);
    undoRestore(x.keep, saved.id);
    assert.equal(x.text(), answer ? '사람' : '처음');
  });
}

test('차례 사이의 되돌리기 줄: 승인 카드가 떠 있을 때만 오래 기다리고, 끝남을 받지 못한 고침이 다른 줄을 늦추지 않으며, 오래 걸린 고침도 줄이 남음', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const S = 1000, M = 60 * S;
  const run = async (work) => {
    const x = await bgRoom(t), other = join(x.dir, 'b.txt');
    writeFileSync(other, '둘째');
    work({ ...x, other, after: (ms) => { for (let at = 0; at < ms; at += S) t.mock.timers.tick(S); }, ask: (edit, p = x.file) => x.tell(p, { completionExpected: true, edit }), card: (edit) => x.tell(x.file, { asking: true, edit }), ok: (edit) => x.tell(x.file, { completionExpected: true, edit, approved: true }), no: (edit, dropped = 'denied') => x.tell(x.file, { dropped, edit }),
      put: (text, p = x.file) => writeFileSync(p, text), done: (edit, p = x.file) => x.tell(p, { finished: true, edit }), count: (n, why) => assert.equal(x.lines.length, n, why) });
    return x;
  };
  const back = (x, at, text) => { const u = x.lines[at]; assert.equal(u.unsure, undefined); undoRestore(x.keep, u.id); assert.equal(x.text(), text); };

  back(await run(({ ask, card, ok, put, done, after, count }) => { ask('1'); card('1'); put('사람'); after(45 * M); count(0, '카드가 떠 있는 동안'); ok('1'); put('사람+AI'); done('1'); after(5 * S); count(1); }), 0, '사람');
  back(await run(({ ask, put, done, after, count }) => { ask('1'); after(90 * S); count(0, '오래 걸리는 고침'); put('AI'); done('1'); after(5 * S); count(1); }), 0, '처음');
  back(await run(({ ask, put, done, no, after, count }) => { ask('1'); ask('2'); put('AI'); done('1'); no('2', 'failed'); after(5 * S); count(1, '늦은 쪽이 실패'); }), 0, '처음');
  back(await run(({ ask, put, done, after, count, orch }) => { ask('1'); ask('2'); put('AI'); done('2'); after(M); count(1, '끝남을 못 받은 고침이 남음'); after(21 * M); count(1, '한 번만'); assert.equal(orch.bgEdits.size, 0); }), 0, '처음');
  const part = await run(({ ask, put, no, after, count, orch }) => { ask('1'); put('반쯤'); no('1', 'failed'); after(5 * S); count(1, '일부를 쓰고 실패'); assert.equal(orch.bgEdits.size, 0); });
  assert.equal(part.lines[0].unsure, true);
  assert.throws(() => undoRestore(part.keep, part.lines[0].id), { code: 'undo_conflict' });

  // 다른 파일은 먼저 줄로 남고, 오래 걸리는 고침은 끝난 뒤 제 줄로
  const two = await run(({ ask, card, ok, put, done, after, count, other }) => { ask('1'); ask('2', other); put('둘째+AI', other); done('2', other); after(M); count(1); card('1'); after(30 * M); count(1); ok('1'); put('AI'); done('1'); after(5 * S); count(2); });
  assert.deepEqual(two.lines.map((u) => [u.files, u.unsure]), [[['b.txt'], undefined], [['a.txt'], undefined]]);
  back(two, 1, '처음');
  // 같은 파일: 앞서 끝난 고침이 줄로 남은 뒤 오래 걸린 고침이 끝나도 둘 다 되돌아감
  const same = await run(({ ask, put, done, after, count }) => { ask('1'); put('AI'); done('1'); ask('2'); after(M); count(1); put('AI 둘'); done('2'); after(5 * S); count(2); });
  back(same, 1, 'AI');
  back(same, 0, '처음');
  // 묻지 않는 고침을 기다리는 사이 사람이 고쳐도 아직 쓰지 않은 파일을 서둘러 세지 않음
  await run(({ ask, put, no, after, count, orch }) => { ask('1'); put('사람'); after(2 * M); count(0); no('1'); after(5 * S); count(0); assert.equal(orch.bgEdits.size, 0); });
});

for (const [what, go] of Object.entries(ways)) {
  test(`Claude ${what}: 도구가 실패했다는 훅만 와도 기다림을 풂`, async (t) => {
    const x = room(t);
    t.after(setClaudeDepsForTest({ locate: async () => '/fake/claude', userMode: () => '', query: sdkSay(async function* (o) {
      const call = { tool_name: 'Edit', tool_input: { file_path: x.file }, tool_use_id: 't1' };
      await o.hooks.PreToolUse[0].hooks[0]({ hook_event_name: 'PreToolUse', ...call }, 't1', SIG());
      assert.equal(x.keeper.waiting(), true);
      await o.hooks.PostToolUseFailure[0].hooks[0]({ hook_event_name: 'PostToolUseFailure', ...call, error: '실패' }, 't1', SIG());
      assert.equal(x.keeper.waiting(), false);
    }) }));
    await go(x, { mode: 'chat', prompt: 'x', system: '', onEdit: x.keeper.keep, onEditDone: x.keeper.finished, askApproval: async () => 'once' });
    writeFileSync(x.file, '사람');
    assert.deepEqual([x.keeper.waiting(), x.keeper.save('s')], [false, null]);
  });
}

const B1 = () => ({ ...SIG(), toolUseID: 'b1' });
for (const [what, end] of [['카드에서 거절함', (o, input) => o.canUseTool('Edit', input, B1())], ['실패했다는 훅만 옴', (o, input, call) => o.hooks.PostToolUseFailure[0].hooks[0]({ hook_event_name: 'PostToolUseFailure', ...call, error: '실패' }, 'b1', B1())]]) {
  test(`열어 둔 세션에서 ${what}: 도구 결과가 안 와도 차례가 끝난 뒤 다시 기다리지 않음`, async (t) => {
    const x = await bgRoom(t), input = { file_path: x.file }, call = { tool_name: 'Edit', tool_input: input, tool_use_id: 'b1', agent_id: 'agent' };
    const { ClaudeLive } = await import('../electron/ai/claudeLive.mjs');
    const live = new ClaudeLive({ idleMs: 0, idle: () => ({ askApproval: async () => 'deny', onEdit: x.tell, onEditDone: (p, edit) => x.tell(p, { finished: true, edit }), roomAllowed: new Set() }) });
    t.after(() => live.closeAll('test'));
    t.after(setClaudeDepsForTest({ locate: async () => '/fake/claude', userMode: () => '', query: ({ prompt, options: o }) => ({
      async *[Symbol.asyncIterator]() {
        for await (const m of prompt) {
          await o.hooks.PreToolUse[0].hooks[0]({ hook_event_name: 'PreToolUse', ...call }, 'b1', B1());
          await end(o, input, call);
          yield { type: 'result', subtype: 'success', result: '끝', user_message_uuids: m.uuid ? [m.uuid] : [], queued_turn_count: 0, session_id: 's1' };
        }
      }, close() {}, interrupt: async () => {}, setPermissionMode: async () => {}, setModel: async () => {} }) }));
    await runClaude({ mode: 'chat', prompt: 'x', system: '', cwd: x.dir, live, scope: 7, askApproval: async () => 'deny', onEdit: x.keeper.keep, onEditDone: x.keeper.finished });
    assert.equal([...live.hosts.values()][0].edits.size, 0);
    assert.equal(x.orch.bgEdits.size, 0);
  });
}

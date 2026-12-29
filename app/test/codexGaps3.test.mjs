// 3차 묶음의 Codex 실험 API를 가짜 app-server(test/support/fake-codex.cjs)로 실제 runCodex·조회 함수에 돌립니다.
// 계획 모드(#9): plan 차례 → 계획 승인 카드 → 승인하면 보통 모드 차례 · 백그라운드 터미널(#4): 목록·멈추기·모두 멈추기 · 목표(#11)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('Codex의 subAgentActivity로 연결된 보조 에이전트의 진행과 답만 해당 카드에 표시한다', () => {
  const { out } = runScript(`
    const r = await codex.runCodex({ mode: 'chat', cwd: work, prompt: '보조 에이전트를 시작해 줘', aiOptions: {} });
    return { text: r.text, parts: r.parts };`, { FAKE_CODEX_MODE: 'subagent-activity' });
  assert.equal(out.text, '상위 답변');
  const agent = out.parts.find((part) => part.kind === 'tool' && part.group === 'agent');
  assert.ok(agent, '보조 에이전트 카드');
  assert.equal(agent.status, 'done');
  assert.equal(out.parts.filter((part) => part.group === 'agent').length, 1);
  assert.equal(out.parts.find((part) => part.id === 'wait-child')?.label, '보조 에이전트 기다림');
  assert.deepEqual(out.parts.filter((part) => part.parent === agent.id).map((part) => part.text), ['보조 진행', '보조 답변']);
  assert.doesNotMatch(JSON.stringify(out.parts), /다른 대화/);
});

function runScript(body, env = {}) {
  const home = mkdtempSync(join(tmpdir(), 'codex-g3-'));
  try {
    const bin = join(home, 'bin');
    const work = join(home, 'work');
    mkdirSync(bin, { recursive: true });
    mkdirSync(work);
    const fake = join(bin, 'codex');
    writeFileSync(fake, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(fileURLToPath(new URL('./support/fake-codex.cjs', import.meta.url)))} "$@"\n`);
    chmodSync(fake, 0o755);
    writeFileSync(join(work, 'a.txt'), 'old');
    const turns = join(home, 'turns.jsonl');
    const app = fileURLToPath(new URL('../electron/', import.meta.url));
    const script = `
      const { setLocation } = await import(${JSON.stringify(`${app}ai/locate.mjs`)});
      setLocation('codex', ${JSON.stringify(fake)});
      const codex = await import(${JSON.stringify(`${app}ai/codex.mjs`)});
      codex.setCodexTimeouts({ infoMs: 400 }); // 가짜 서버가 답하지 않는 조회(model/list 등)를 오래 기다리지 않게
      const work = ${JSON.stringify(work)};
      const out = await (async () => { ${body} })();
      console.log(JSON.stringify(out));
      codex.stopCodex();
      process.exit(0);`;
    const run = spawnSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], { env: { ...process.env, HOME: home, FAKE_CWD: work, FAKE_CODEX_TURNS: turns, ...env }, encoding: 'utf8', timeout: 20000 });
    assert.equal(run.status, 0, run.stderr);
    let sent = [];
    try { sent = readFileSync(turns, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch {}
    return { out: JSON.parse(run.stdout.trim().split('\n').at(-1)), sent };
  } finally {
    try { rmSync(home, { recursive: true, force: true }); } catch {}
  }
}

test('계획 모드(#9): plan 협업 모드로 보내고 계획 항목을 승인 카드로 묻고, 승인하면 보통 모드로 이어서 진행·승인 방식을 돌려줌', () => {
  const { out, sent } = runScript(`
    const asked = [];
    const progress = [];
    const r = await codex.runCodex({ onProgress: (p) => progress.push(p), mode: 'chat', cwd: work, prompt: '계획 세워 줘', system: '', model: 'gpt-x', aiOptions: { collab: 'plan', approval: 'read-only' }, askApproval: async (req) => { asked.push({ kind: req.kind, detail: req.detail, choices: req.planChoices().map((c) => c[0]) }); return 'plan-auto'; } });
    return { text: r.text, access: r.access, codexMode: r.codexMode, asked, progress };`);
  const plan = out.progress.findIndex((p) => /계획을 쓰고 있어요|Writing the plan/.test(p?.text ?? p));
  assert.ok(plan >= 0);
  assert.equal(out.progress[plan + 1]?.text ?? out.progress[plan + 1], '', '계획을 다 쓰면 진행 글을 지움(상태 줄의 "계획을 쓰는 중")');
  assert.deepEqual(sent.map((t) => t.collab?.mode || null), ['plan', 'default']);
  assert.equal(sent[0].collab.settings.model, 'gpt-x');
  // "자동"을 골랐으면 이어지는 진행 차례부터 자동 프리셋(작업 폴더 쓰기·필요할 때 묻기)
  assert.deepEqual([sent[1].approvalPolicy, sent[1].sandboxPolicy?.type], ['on-request', 'workspaceWrite']);
  assert.match(sent[1].text, /계획대로 진행/);
  assert.deepEqual(out.asked, [{ kind: 'plan', detail: '1. 고치기\n2. 시험 돌리기', choices: ['plan-read-only', 'plan-auto'] }]);
  assert.deepEqual(out.codexMode, { approval: 'auto', collab: '' });
  assert.match(out.text, /1\. 고치기[\s\S]*진짜 답/);
  assert.equal(out.access.collab, undefined); // 승인 뒤 보통 모드로 돌아감
});

test('계획 모드: [계속 계획]이면 계획을 답으로 두고 계획 모드에 머묾(다음 보통 차례에 default 를 다시 넘기게 access 에 적음)', () => {
  const { out, sent } = runScript(`
    const r = await codex.runCodex({ mode: 'chat', cwd: work, prompt: '계획', system: '', model: 'gpt-x', aiOptions: { collab: 'plan' }, askApproval: async () => 'deny' });
    const next = await codex.runCodex({ mode: 'chat', cwd: work, prompt: '그냥 물어볼게', system: '', model: 'gpt-x', threadId: r.threadId, threadAccess: r.access, aiOptions: {}, askApproval: async () => 'deny' });
    return { text: r.text, access: r.access, codexMode: r.codexMode || null, next: next.text };`);
  assert.equal(out.text, '1. 고치기\n2. 시험 돌리기');
  assert.equal(out.access.collab, 'plan');
  assert.equal(out.codexMode, null);
  assert.deepEqual(sent.map((t) => t.collab?.mode || null), ['plan', 'default']); // 계획 모드였던 스레드는 보통 차례에 default 를 넘김
});

test('계획 승인 카드가 떠 있는 동안 보낸 말(일하는 중에 보내기)은 계획에 고칠 점: 카드를 계속 계획으로 닫고 그 말로 계획 차례를 다시 돌려 새 계획을 다시 물음', () => {
  const { out, sent } = runScript(`
    const asked = [];
    const states = [];
    const sends = [];
    let handle = null;
    const r = await codex.runCodex({ mode: 'chat', cwd: work, prompt: '계획 세워 줘', system: '', model: 'gpt-x', aiOptions: { collab: 'plan' },
      onSteer: (h) => { handle = h; states.push(h ? (h.plan ? 'plan' : 'now') : 'off'); },
      askApproval: async (req) => {
        asked.push(req.kind);
        if (asked.length === 1) {
          // 카드가 떠 있음: 통로는 'plan'. 말을 보내면 카드가 닫히며(신호의 까닭 PLAN_FEEDBACK) 계속 계획으로 끝나요
          const closed = new Promise((res) => req.signal.addEventListener('abort', () => res(req.signal.reason), { once: true }));
          // 첫 말은 그 말로 계획 차례를 실제로 다시 돌릴 때 true 가 돼요(그래서 기다리지 않고 모아 둠)
          const first = handle.send('2번은 빼 주세요');
          sends.push(first, await handle.send('하나 더'), await closed);
          return 'deny'; // 메인은 닫힌 카드에 거절로 답해요(main.mjs waitForApproval)
        }
        return req.planChoices()[0][0];
      } });
    return { text: r.text, asked, states, sends: await Promise.all(sends), plain: codex.PLAN_FEEDBACK };`);
  assert.deepEqual(out.asked, ['plan', 'plan']); // 고친 계획을 다시 물음
  assert.deepEqual(sent.map((t) => [t.collab?.mode || null, t.text]), [['plan', '계획 세워 줘'], ['plan', '2번은 빼 주세요'], ['default', sent[2].text]]);
  assert.match(sent[2].text, /계획대로 진행/);
  assert.deepEqual(out.states, ['now', 'plan', 'now', 'plan', 'now', 'off']); // 카드가 떠 있는 동안만 'plan'
  assert.deepEqual(out.sends, [true, false, out.plain]); // 받은 말은 하나(다음 말은 끝난 뒤 보내기로), 카드를 닫은 까닭은 PLAN_FEEDBACK
  assert.equal(out.plain, 'plan-feedback');
  assert.match(out.text, /진짜 답/);
});

test('백그라운드 터미널(#4)·목표(#11)·계획 모드 알림: 실험 API 를 켠 app-server 에서 목록·멈추기·모두 멈추기, 목표 정하기·읽기·지우기', () => {
  const { out } = runScript(`
    const r = await codex.runCodex({ mode: 'chat', cwd: work, prompt: 'x', system: '', askApproval: async () => 'deny' });
    const list = await codex.codexTerminals(r.threadId);
    const stopped = await codex.codexTerminate(r.threadId, list[0].id);
    const after = await codex.codexTerminals(r.threadId);
    const cleaned = await codex.codexCleanTerminals(r.threadId);
    const empty = await codex.codexTerminals(r.threadId);
    const info = await codex.codexInfo();
    const goal = await codex.codexGoal(r.threadId, { action: 'set', objective: '시험을 모두 통과시키기' });
    const got = await codex.codexGoal(r.threadId, { action: 'get' });
    const cleared = await codex.codexGoal(r.threadId, { action: 'clear' });
    return { id: r.threadId, list, stopped, after: after.map((t) => t.id), cleaned, empty, planMode: info.planMode, goal, got, cleared };`, { FAKE_CODEX_TERMINALS: JSON.stringify([{ processId: '11', itemId: 'i1', command: 'npm run dev' }, { processId: '12', itemId: 'i2', command: 'tail -f log' }]) });
  assert.deepEqual(out.list.map((t) => [t.id, t.kind, t.title]), [[`${out.id}.11`, 'shell', 'npm run dev'], [`${out.id}.12`, 'shell', 'tail -f log']]);
  assert.equal(out.stopped, true);
  assert.deepEqual(out.after, [`${out.id}.12`]);
  assert.deepEqual([out.cleaned.ended.map((x) => x.title), out.cleaned.all], [['tail -f log'], true]);
  assert.deepEqual(out.empty, []);
  assert.equal(out.planMode, true);
  assert.deepEqual(out.goal, { objective: '시험을 모두 통과시키기', status: 'active' });
  assert.deepEqual(out.got, { objective: '시험을 모두 통과시키기', status: 'active' });
  assert.equal(out.cleared, null);
});

test('계획 모드 차례가 실패로 끝나 access 를 적지 못해도 다음 보통 차례에 default 를 넘김, 물을 곳이 없으면 url 입력 요청은 거절', () => {
  const { out, sent } = runScript(`
    const first = await codex.runCodex({ mode: 'chat', cwd: work, prompt: 'x', system: '', model: 'gpt-x', aiOptions: {}, askApproval: async () => 'deny' });
    let failed = '';
    try { await codex.runCodex({ mode: 'chat', cwd: work, prompt: '계획', system: '', model: 'gpt-x', threadId: first.threadId, threadAccess: first.access, aiOptions: { collab: 'plan' }, askApproval: async () => { throw new Error('창이 닫힘'); } }); } catch (e) { failed = e.message; }
    await codex.runCodex({ mode: 'chat', cwd: work, prompt: '보통', system: '', model: 'gpt-x', threadId: first.threadId, threadAccess: first.access, aiOptions: {}, askApproval: async () => 'deny' });
    return { failed };`);
  assert.match(out.failed, /창이 닫힘/);
  assert.deepEqual(sent.map((t) => t.collab?.mode || null), [null, 'plan', 'default']);
  const src = readFileSync(new URL('../electron/ai/codex.mjs', import.meta.url), 'utf8');
  assert.match(src, /if \(params\.mode && params\.mode !== 'form'\) \{\n        if \(!ports\.onElicit \|\| mode !== 'chat'\) return \{ action: 'decline' \};/);
});

test('계획에 고칠 점을 보낸 직후 멈추면 그 말은 받지 않은 것(false): 계획 차례를 다시 돌리지 않고, 화면은 그 말을 대기열로 보내 사라지지 않게 해요', () => {
  const { out, sent } = runScript(`
    const stop = new AbortController();
    let handle = null;
    let first = null;
    const r = await codex.runCodex({ mode: 'chat', cwd: work, prompt: '계획 세워 줘', system: '', model: 'gpt-x', aiOptions: { collab: 'plan' }, signal: stop.signal,
      onSteer: (h) => { handle = h; },
      askApproval: async (req) => {
        const closed = new Promise((res) => req.signal.addEventListener('abort', res, { once: true }));
        first = handle.send('2번은 빼 주세요');
        await closed;
        stop.abort(); // 카드가 닫힌 바로 뒤 사용자가 멈춤
        return 'deny';
      } }).catch((e) => ({ text: 'stopped:' + (e?.name || '') }));
    return { accepted: await first, text: r.text };`);
  assert.equal(out.accepted, false); // 받지 않았다고 답해요(오케스트레이터는 기록에 "진행 중에 보냄"을 쓰지 않음)
  assert.deepEqual(sent.map((t) => t.text), ['계획 세워 줘']); // 고칠 점으로 계획 차례를 다시 돌리지 않음
});

test('계획 카드가 답을 기다리는 동안 멈추거나 앱을 끄면 계획을 끝난 답으로 돌려주지 않고 다른 멈춤처럼 멈췄다고 함(까닭과 [다시 하기]가 남게)', () => {
  const { out, sent } = runScript(`
    const ends = [];
    for (const why of ['user', 'quit']) {
      const stop = new AbortController();
      ends.push(await codex.runCodex({ mode: 'chat', cwd: work, prompt: '계획 세워 줘', system: '', model: 'gpt-x', aiOptions: { collab: 'plan' }, signal: stop.signal,
        askApproval: async () => { stop.abort(why); return 'deny'; } }).then((r) => 'answer:' + r.text, (e) => e.code));
    }
    return { ends };`);
  assert.deepEqual(out.ends, ['aborted', 'aborted']);
  assert.equal(sent.length, 2);
});

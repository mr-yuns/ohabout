// 도는 중에 승인 방식을 바꾸면(S2A-12·28) 넓힌 것은 남은 요청에 바로 통하고, Codex 처럼 바로 좁힐 수 없으면 "다음 답부터"가 보이는지.
// 남의 글이 든 차례에는 넓힌 것이 통하지 않고 오래 남는 허락도 두지 않는지(S2A-30). 실제 runCodex·조정부를 가짜 app-server 에 이어 봐요. 실제 AI 는 돌지 않아요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';
import { startLoop } from './support/loopHarness.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { setLocation } from '../electron/ai/locate.mjs';
import { runCodex, stopCodex } from '../electron/ai/codex.mjs';
import { claudeSkips, codexAnswers, forcedRemove, narrowsLater } from '../electron/ai/modeSwitch.mjs';
import { asksShell } from '../electron/ai/claude.mjs';
import { slimExtra } from '../electron/remoteAi.mjs';
import { planChoicesOf } from '../electron/planChoices.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const me = { id: 1, name: '윤시험', email: 'me@test.local' };
const home = mkdtempSync(join(tmpdir(), 'ohabout-mode-'));
const fake = join(home, 'codex');
writeFileSync(fake, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(fileURLToPath(new URL('./support/fake-codex.cjs', import.meta.url)))} "$@"\n`);
chmodSync(fake, 0o755);
setLocation('codex', fake);
after(() => { stopCodex(); rmSync(home, { recursive: true, force: true }); });

const command = (line) => ({ method: 'item/commandExecution/requestApproval', params: { itemId: `c-${line}`, command: `/bin/zsh -lc '${line}'`, proposedExecpolicyAmendment: ['/bin/zsh', '-lc', line], availableDecisions: ['accept', 'decline'] } });
const patch = (path, more = {}) => ({ method: 'applyPatchApproval', params: { callId: `p-${path}`, fileChanges: { [path]: { type: 'add', content: '하나\n' } }, ...more } });

let seq = 0;
/** asks: 차례 도중에 올 요청들 · room: 채널로 돌림(link: 참고 링크) · late: 보조 에이전트가 뒤에서 도는 가짜 */
async function start(t, asks, { room = false, link = '', late = null, options = { approval: 'read-only' } } = {}) {
  stopCodex();
  const dir = join(home, `t${++seq}`), work = join(dir, 'work'), log = join(dir, 'log');
  mkdirSync(work, { recursive: true });
  writeFileSync(join(work, 'a.txt'), 'old');
  writeFileSync(log, '');
  const turnLog = join(dir, 'turns');
  writeFileSync(turnLog, '');
  Object.assign(process.env, { FAKE_CODEX_TURNS: turnLog, FAKE_CODEX_MODE: late ? 'late-child' : '', FAKE_CODEX_LATE: JSON.stringify(late || {}), FAKE_CODEX_ASKS: JSON.stringify(asks), FAKE_CODEX_LOG: log, FAKE_CWD: work });
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'codex' }], flow: false, title: '주문' });
  if (link) server.room.link = link;
  const disk = fakeDisk({ room: { folder: work } });
  const store = new SoloStore(join(dir, 'solo-meta'));
  store.setScope('http://test.local', me.id);
  const prefs = { aiOptions: { codex: options } };
  const cards = [];
  const orch = new Orchestrator({
    connection: server.connect(me), deviceId: 'd1', liveDelay: 5, stuckGraceMs: 80, undoDir: join(dir, 'undo'),
    askApproval: (req) => new Promise((done) => { cards.push({ req, answer: done }); req.signal?.addEventListener('abort', () => done('deny'), { once: true }); }),
    deps: {
      store: disk.store, logs: disk.logs, runners: { codex: runCodex }, codexApi: { terminals: async () => [] }, ownAccess: { codex: async () => ({}) },
      sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {} },
      solo: { store, api: { listClaude: async () => [], listCodex: async () => [], claudeElsewhere: async () => [] }, home: dir, confirm: async () => ({ ok: true }) },
    },
  });
  orch.on('error', () => {});
  orch.prefs = () => prefs;
  orch.setUser(me);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true } });
  t.after(() => { orch.stop(); stopCodex(); });
  const key = room ? 1 : await orch.solo.create('codex', work);
  const own = !!options.collab; // 계획 모드는 그 대화에서 고른 값으로만
  if (own && !room) store.put(key, { options });
  if (own && room) disk.store.setRoom(1, { aiOptions: { codex: options } });
  const said = (async () => (room ? orch.chat(1, '해 줘') : orch.solo.chat(await orch.solo.prepare(key), '해 줘')))();
  said.catch(() => {});
  if (!late) await until(() => cards.length === 1, 8000).catch(() => assert.fail('카드가 뜨지 않음'));
  const pick = async (next) => { if (room && own) disk.store.setRoom(1, { aiOptions: { codex: next } }); else if (room) prefs.aiOptions.codex = next; else store.put(key, { options: next }); await orch.applyOptions('codex'); };
  const answers = () => readFileSync(log, 'utf8').split('\n').map((l) => /^(?:answer|two-\d):(.*)/.exec(l)?.[1]).filter(Boolean).map((l) => JSON.parse(l).decision);
  const turns = () => readFileSync(turnLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).map((r) => [r.collab?.mode, r.approvalPolicy, r.sandboxPolicy?.type]);
  return { orch, key, work, cards, said, pick, answers, turns, saved: () => (room ? disk.store.room(key).aiOptions?.codex : store.get(key).options), later: () => orch.live.extra(key).modeLater };
}

test('Codex: 도는 중에 전체 접근으로 넓히면 떠 있던 카드는 그대로 두고, 남은 명령은 묻지 않고 승인함. 강제로 지우는 명령은 물음', async (t) => {
  const x = await start(t, [command('touch a'), command('touch b'), command('rm -rf build'), command('touch c')]);
  await x.pick({ approval: 'full-access' });
  assert.deepEqual([x.cards.length, x.answers()], [1, []], '떠 있던 카드는 풀리지 않음');
  assert.equal(x.later(), undefined, '넓힌 것은 바로 되므로 말하지 않음');
  x.cards[0].answer('deny');
  await until(() => x.cards.length === 2, 4000);
  assert.match(x.cards[1].req.detail, /rm -rf build/);
  assert.deepEqual(x.answers(), ['decline', 'accept']);
  x.cards[1].answer('deny');
  await x.said;
  assert.deepEqual([x.cards.length, x.answers()], [2, ['decline', 'accept', 'decline', 'accept']]);
});

test('Codex: 자동으로 넓히면 작업 폴더 안의 고침만 승인하고, 밖·.git·명령은 자동처럼 물음', async (t) => {
  const x = await start(t, [command('touch a'), patch('src/new.txt'), patch('/etc/other.txt'), patch('.git/hooks/pre-commit'), command('touch b')]);
  await x.pick({ approval: 'auto' });
  for (let i = 0; i < 4; i += 1) { await until(() => x.cards.length === i + 1, 4000); x.cards[i].answer('deny'); }
  await x.said;
  assert.deepEqual(x.answers(), ['decline', 'approved', 'denied', 'denied', 'decline']);
});

test('Codex: 넓혔다가 도로 좁히면 다시 물음. 계획만 세우기를 고른 동안에도 물음', async (t) => {
  const x = await start(t, [command('touch a'), command('touch b'), command('touch c')]);
  await x.pick({ approval: 'full-access' });
  await x.pick({ approval: 'read-only' });
  assert.equal(x.later(), undefined, '도는 차례와 같음');
  x.cards[0].answer('once');
  await until(() => x.cards.length === 2, 4000);
  await x.pick({ approval: 'full-access', collab: 'plan' });
  assert.equal(x.later(), true, '도는 차례는 계획 차례가 아님');
  x.cards[1].answer('once');
  await until(() => x.cards.length === 3, 4000);
  x.cards[2].answer('once');
  await x.said;
});

test('Codex: 도는 중에 좁히면 다음 답부터라고 알리고, 되돌리거나 답이 끝나면 지움(폰에도 감)', async (t) => {
  const x = await start(t, [command('touch a')], { options: { approval: 'auto' } });
  await x.pick({ approval: 'read-only' });
  assert.equal(x.later(), true);
  assert.equal(slimExtra(x.orch.live.extra(x.key)).modeLater, true);
  await x.pick({ approval: 'auto' });
  assert.equal(x.later(), undefined);
  await x.pick({ approval: 'read-only' });
  x.cards[0].answer('once');
  await x.said;
  assert.equal(x.later(), undefined, '다음 답은 새 방식으로 돎');
});

test('Codex: 답이 끝난 뒤에도 도는 보조 에이전트에도 넓힌 것이 바로 통함', async (t) => {
  const x = await start(t, [], { late: { ask: true, delay: 500 } });
  await x.said;
  await x.pick({ approval: 'auto' });
  await until(() => x.answers().length === 1, 4000);
  assert.deepEqual([x.answers(), x.cards.length, x.later()], [['accept'], 0, undefined]);
  await until(() => !x.orch.codexLate.busy(x.key), 4000);
  assert.equal(x.orch.codexRuns.size, 0);
});

test('Codex: 답이 끝난 뒤에 좁히면 넓게 돌던 보조 에이전트를 멈춤. 계획만 세우기는 멈추지 않음(Claude 와 같음). 다음 답부터라고 하지 않음', async (t) => {
  const x = await start(t, [], { late: { hold: true, delay: 5000 }, options: { approval: 'auto' } });
  await x.said;
  const state = () => x.orch.live.extra(x.key).tasks[0].state;
  await x.pick({ approval: 'auto', collab: 'plan' });
  assert.deepEqual([state(), x.later()], ['running', undefined]);
  await x.pick({ approval: 'read-only' });
  assert.deepEqual([state(), x.later()], ['stopped', undefined]);
});

const PLAN = { collab: 'plan', model: 'gpt-6' };
const first = (x) => planChoicesOf(x.cards[0].req)[0][0]; // 카드의 [진행하기]
test('Codex: 계획 카드가 뜬 동안 좁히고 "지금 승인 방식으로 시작"하면 좁힌 방식이 남고 그 방식으로 이어서 돎', async (t) => {
  const x = await start(t, [], { options: { approval: 'full-access', ...PLAN } });
  await x.pick({ approval: 'read-only', model: 'gpt-6', collab: '' });
  x.cards[0].answer(first(x));
  await x.said;
  assert.deepEqual([x.saved().approval, x.saved().collab], ['read-only', '']);
  assert.deepEqual(x.turns(), [['plan', 'never', undefined], ['default', 'on-request', 'readOnly']]);
});

test('Codex: 계획 카드가 뜬 동안 넓히거나 여러 번 바꿔도 누를 때 고른 방식으로 이어서 돎', async (t) => {
  const x = await start(t, [], { options: { approval: 'read-only', ...PLAN } });
  for (const approval of ['full-access', 'read-only', 'auto']) await x.pick({ approval, ...PLAN });
  x.cards[0].answer(first(x));
  await x.said;
  assert.deepEqual([x.saved().approval, x.saved().collab], ['auto', '']);
  assert.deepEqual(x.turns()[1], ['default', 'on-request', 'workspaceWrite']);
});

test('Codex: 계획 카드는 이어서 돌 방식을 이름으로 말하고, 카드가 떠 있는 동안 바꾸면 따라감', async (t) => {
  const x = await start(t, [], { options: { approval: 'read-only', ...PLAN } });
  const names = (y) => planChoicesOf(y.cards[0].req).map((c) => c[1]);
  assert.deepEqual(names(x), ['읽기 전용', '알아서 판단']);
  await x.pick({ approval: 'full-access', ...PLAN });
  assert.deepEqual(names(x), ['묻지 않기', '알아서 판단']);
  await x.pick({ approval: 'auto', ...PLAN });
  assert.deepEqual(names(x), ['알아서 판단'], '같은 것을 두 번 내놓지 않음');
  x.cards[0].answer('deny');
  await x.said;
  const y = await start(t, [], { room: true, link: 'https://example.com/spec', options: { approval: 'read-only', ...PLAN } });
  await y.pick({ approval: 'full-access', ...PLAN });
  assert.equal(names(y)[0], '읽기 전용', '이 차례를 넓히지 않으므로 실제로 돌 방식을 말함');
  y.cards[0].answer('deny');
  await y.said;
});

test('Codex: 계획 카드에서 방식을 바꾸지 않았으면 그대로, 카드에서 "자동"을 골랐으면 자동으로', async (t) => {
  const x = await start(t, [], { options: { approval: 'full-access', ...PLAN } });
  x.cards[0].answer(first(x));
  await x.said;
  assert.deepEqual([x.saved().approval, x.turns()[1]], ['full-access', ['default', 'never', undefined]]);
  const y = await start(t, [], { options: { approval: 'read-only', ...PLAN } });
  await y.pick({ approval: 'full-access', ...PLAN });
  y.cards[0].answer('plan-auto');
  await y.said;
  assert.deepEqual([y.saved().approval, y.turns()[1]], ['auto', ['default', 'on-request', 'workspaceWrite']]);
});

test('Codex: 전체 접근의 계획 카드가 뜬 동안 값이 없는 "내 Codex 설정 따르기"를 고르면 넓은 채로 이어 돌지 않음', async (t) => {
  const x = await start(t, [], { options: { approval: 'full-access', ...PLAN } });
  await x.pick({ approval: '', ...PLAN });
  x.cards[0].answer(first(x));
  await x.said;
  assert.deepEqual([x.saved().approval, x.turns()[1]], ['', ['default', 'on-request', 'readOnly']]);
});

test('Codex: 참고 링크가 든 차례의 계획 카드: 넓힌 것은 다음부터 쓰고 이 차례는 넓히지 않음. 좁힌 것은 바로', async (t) => {
  const x = await start(t, [], { room: true, link: 'https://example.com/spec', options: { approval: 'read-only', ...PLAN } });
  await x.pick({ approval: 'full-access', ...PLAN });
  x.cards[0].answer(first(x));
  await x.said;
  assert.deepEqual([x.saved().approval, x.turns()[1]], ['full-access', ['default', 'on-request', undefined]]);
  const y = await start(t, [], { room: true, link: 'https://example.com/spec', options: { approval: 'auto', ...PLAN } });
  await y.pick({ approval: 'read-only', ...PLAN });
  y.cards[0].answer(first(y));
  await y.said;
  assert.deepEqual([y.saved().approval, y.turns()[1]], ['read-only', ['default', 'on-request', 'readOnly']]);
});

test('Codex: 도는 중에 전체 접근에서 값이 없는 "내 Codex 설정 따르기"로 바꾸면 다음 답부터라고 알림', async (t) => {
  const x = await start(t, [], { late: { early: true, hold: true, delay: 3000 }, options: { approval: 'full-access' } });
  await until(() => x.orch.codexRuns?.has(x.key), 3000);
  await x.pick({ approval: '' });
  assert.equal(x.later(), true);
  await x.said;
});

test('Codex: 카드 두 장이 함께 떠 있을 때 넓혀도 둘 다 그대로 남고, 답한 대로만 함', async (t) => {
  const x = await start(t, [], { late: { two: true, hold: true, delay: 50 } });
  await x.said;
  await until(() => x.cards.length === 2, 4000);
  await x.pick({ approval: 'full-access' });
  assert.deepEqual([x.cards.length, x.answers()], [2, []]);
  x.cards[1].answer('deny');
  await until(() => x.answers().length === 1, 3000);
  x.cards[0].answer('once');
  await until(() => x.answers().length === 2, 3000);
  assert.deepEqual([x.answers().toSorted(), x.cards.length], [['accept', 'decline'], 2]);
});

test('참고 링크가 든 채널의 차례: 넓혀도 남은 요청은 물으며, 카드에 오래 남는 허락이 없음', async (t) => {
  const x = await start(t, [command('touch a'), command('touch b')], { room: true, link: 'https://example.com/spec' });
  assert.equal(x.cards[0].req.noRemember, true);
  await x.pick({ approval: 'full-access' });
  x.cards[0].answer('once');
  await until(() => x.cards.length === 2, 4000);
  assert.equal(x.cards[1].req.noRemember, true);
  await x.pick({ approval: 'read-only' });
  x.cards[1].answer('once');
  await x.said;
});

test('내 글만 있는 채널의 차례: 넓힌 것이 바로 통하고 오래 남는 허락도 고를 수 있음', async (t) => {
  const x = await start(t, [command('touch a'), command('touch b')], { room: true });
  assert.equal(x.cards[0].req.noRemember, false);
  await x.pick({ approval: 'full-access' });
  x.cards[0].answer('once');
  await x.said;
  assert.deepEqual([x.cards.length, x.answers()], [1, ['accept', 'accept']]);
});

const live = (name, opts, fn) => test(name, async () => { const s = startLoop(opts); try { await fn(s); } finally { s.done(); } });
const ask = (q, name, input, more = {}) => q.options.canUseTool(name, input, { signal: new AbortController().signal, toolUseID: 'u1', requestId: 'r1', ...more }).then((r) => r.behavior);

live('Claude: 표시 없이 연 세션이라 모든 권한 건너뛰기로 바꿔 주지 못하면, 남은 요청에 앱이 그 방식대로 답함', { refuse: (m) => m === 'bypassPermissions' }, async ({ made, state, orch, talk, pick }) => {
  const cards = [];
  orch.askApproval = async (req) => { cards.push(req.tool); return 'deny'; };
  state.hold = true;
  const key = await talk({ permission: 'default' }, { wait: false });
  const q = made[0];
  assert.equal(await ask(q, 'Bash', { command: 'touch a' }), 'deny');
  await pick(key, { permission: 'bypassPermissions' });
  assert.equal(await ask(q, 'Bash', { command: 'touch b' }), 'allow');
  assert.equal(await ask(q, 'Bash', { command: 'rm -rf build' }), 'allow', '까닭 없이 온 것은 그 방식에서 묻지 않는 것');
  assert.equal(await ask(q, 'Bash', { command: 'rm -rf ~/' }, { decisionReasonType: 'safetyCheck', decisionReason: 'Dangerous rm operation on home directory' }), 'deny', '위험한 삭제는 물음');
  assert.equal(await ask(q, 'Edit', { file_path: '.git/config' }), 'deny', '설정을 바꾸는 파일은 물음');
  assert.equal(await ask(q, 'Bash', { command: 'git push' }, { matchedAskRule: { source: 'userSettings', toolName: 'Bash' } }), 'deny', '내 묻기 규칙은 물음');
  assert.equal(q.closed, false, '도는 차례는 그대로');
  await pick(key, { permission: 'default' });
  assert.equal(await ask(q, 'Bash', { command: 'touch c' }), 'deny', '좁히면 다시 물음');
  assert.equal(cards.length, 5);
});

live('Claude: 참고 링크가 든 채널은 도는 중에 넓혀도 물으며, 카드에 오래 남는 허락이 없음', { prefs: { aiOptions: { claude: { permission: 'acceptEdits' } } }, refuse: (m) => m === 'bypassPermissions' }, async ({ made, state, orch, prefs, server }) => {
  const cards = [];
  orch.askApproval = async (req) => { cards.push(req); return 'deny'; };
  server.room.link = 'https://example.com/spec';
  state.hold = true;
  orch.chat(1, '해 줘').catch(() => {});
  await until(() => made[0]?.prompts, 4000);
  prefs.aiOptions.claude.permission = 'bypassPermissions';
  await orch.applyOptions('claude');
  assert.equal(await ask(made[0], 'Bash', { command: 'touch a' }), 'deny');
  assert.deepEqual([made[0].mode, cards.length, cards[0].noRemember], ['acceptEdits', 1, true]);
  await made[0].finish();
  await until(() => !orch.running.has(1), 4000);
  assert.equal(await ask(made[0], 'Bash', { command: 'touch b' }), 'deny');
  assert.equal(cards[1].noRemember, true, '답 뒤에 도는 보조 에이전트가 물어도');
});

test('견주기: 모르는 값은 전체 접근에서만 좁다고 봄', () => {
  const run = (sandbox, approvalPolicy, plan = false) => ({ access: { sandbox, approvalPolicy }, plan });
  assert.equal(narrowsLater(run('workspace-write', 'on-request'), run('read-only', 'on-request')), true);
  assert.equal(narrowsLater(run('workspace-write', 'never'), run('workspace-write', 'on-request')), true);
  assert.equal(narrowsLater(run('read-only', 'on-request'), run('danger-full-access', 'never')), false);
  assert.equal(narrowsLater(run('read-only', 'on-request'), run(undefined, undefined)), false);
  assert.equal(narrowsLater(run('workspace-write', 'on-request'), run(undefined, undefined)), false);
  assert.equal(narrowsLater(run('danger-full-access', 'on-request'), run(undefined, 'on-request')), true, '무엇으로 열리는지 모르면 전체 접근보다 좁은 것');
  assert.equal(narrowsLater(run(undefined, undefined), run('read-only', 'on-request')), false);
  assert.equal(narrowsLater(run('read-only', 'on-request', true), run('read-only', 'on-request', true)), false);
  const wide = { now: { sandbox: 'danger-full-access', approvalPolicy: 'never' }, turn: { sandbox: 'read-only', approvalPolicy: 'on-request' }, cwd: home };
  assert.equal(codexAnswers({ kind: 'command', detail: 'git push', argv: 'git push', reason: '`git push` requires approval by policy', parts: {} }, wide), false, '내 규칙이 묻게 한 명령');
  assert.equal(codexAnswers({ kind: 'other', tool: 'x', parts: {} }, wide), false, '무엇인지 모르는 요청');
  assert.equal(codexAnswers({ kind: 'other', request: 'mcpTool', parts: {} }, wide), true);
  assert.equal(codexAnswers({ kind: 'command', detail: '', parts: { blank: true } }, wide), false);
  const out = join(home, 'out'), root = join(home, 'root');
  mkdirSync(out, { recursive: true }); mkdirSync(root, { recursive: true });
  symlinkSync(out, join(root, 'link'));
  symlinkSync(join(out, 'none'), join(root, 'gone'));
  const auto = { now: { sandbox: 'workspace-write', approvalPolicy: 'on-request' }, turn: wide.turn, cwd: root };
  const file = (...paths) => codexAnswers({ kind: 'file', paths, parts: {} }, auto);
  assert.deepEqual([file('a/b.txt'), file('a.txt', '../x'), file('link/x'), file('gone'), file('.GIT/config'), file()], [true, false, false, false, false, false]);
  assert.equal(codexAnswers({ kind: 'file', request: 'widen', paths: ['a'], parts: {} }, auto), false, '더 넓은 권한을 함께 달라는 고침');
  assert.equal(claudeSkips('ExitPlanMode'), false);
});

// Codex 0.180.0 의 is_dangerous_command.rs 시험에서 가져온 것과 그 규칙(명령 자리의 rm 에 force 가 있을 때만)
test('강제로 지우는 명령: 명령 자리에 온 rm 만 봄. 따옴표 안의 글·; 와 && 너머는 따로', () => {
  const yes = ['rm -rf a', '/bin/rm -fr a', 'sudo rm -r -f a', 'env -i A=1 rm -rf a', 'A=1 B=2 rm -rf a', 'rm a --force', "zsh -lc 'cd x && rm -rf y'", '"rm" "-rf" a', '\\rm -f a', 'printf x | rm -rf /tmp/a',
    'if test -d a; then rm --force a; fi', 'rm -rf "$TARGET" >/dev/null', 'for t in a b; do rm -r -f "$t"; done', 'echo "$(rm -rf a)"', 'echo `rm -rf a`', "bash -c 'rm -rf a'", "trap 'rm -rf a' EXIT", 'a=$(cat b)\nrm -f c',
    'x() { rm -rf a; }', '2>/dev/null rm -rf a', 'rm a 2>&1 -f', '(cd a && rm -rf b)', 'case x in x) rm -rf a;; esac', "rm -rf 'a"];
  for (const line of yes) assert.equal(forcedRemove(line), true, line);
  const no = ['npm run format', 'rm a.txt', 'touch -f a', 'farm -rf', 'rm -- -f', 'rm a.txt; tail -f log', 'rm old.txt && grep -rf words.txt src', 'rm a | cut -f1', 'docker rm -f web', 'git rm --cached -rf dist', 'echo "rm -rf 는 쓰지 말 것" >> README.md',
    "git commit -m 'rm -rf 를 뺌; rm -f 도'", "trap 'echo rm -rf a' EXIT", 'ls # rm -rf a', "cat <<'EOF' > a.sh\nrm -rf build\nEOF", '# rm -rf a\nls', 'echo a > rm -f'];
  for (const line of no) assert.equal(forcedRemove(line), false, line);
  assert.deepEqual([['rm', '-rf', 'a'], ['/bin/zsh', '-lc', 'rm -rf a'], ['echo', 'rm -rf a'], ['docker', 'rm', '-f', 'a']].map(forcedRemove), [true, true, false, false], '낱말로 온 명령');
  const wide = { now: { sandbox: 'danger-full-access', approvalPolicy: 'never' }, turn: { sandbox: 'read-only', approvalPolicy: 'on-request' }, cwd: home };
  const free = (line) => codexAnswers({ kind: 'command', detail: `/bin/zsh -lc ${JSON.stringify(line)}\n설명: rm -rf 아님`, argv: `/bin/zsh -lc '${line}'`, reason: '', parts: {} }, wide);
  assert.deepEqual([free('docker rm -f web'), free('rm a.txt; tail -f log'), free('rm -rf a')], [true, true, false]);
});

// 확실히 나눌 수 있을 때만 믿음: 흔한 셸 모양에 싸여도 명령 자리의 강제 삭제는 카드로(마지막 확인 1)
const WRAPPED = [
  'read -r d <<< "$x"\nrm -rf build', 'grep a <<< word\nrm -rf build', 'cat <<< x; rm -rf build', 'cat 3<<<x\nrm -rf b',
  'cat <<\\EOF > a.txt\nhi\nEOF\nrm -rf build', 'cat <<E"O"F > a.txt\nhi\nEOF\nrm -rf build', "cat <<'A B'\nhi\nA B\nrm -rf b", 'cat <<-EOF\n\thi\n\tEOF\nrm -rf b', 'cat <<A <<B\na\nA\nb\nB\nrm -rf b',
  'cat <<EOF\n$(rm -rf build)\nEOF', 'cat <<EOF\n`rm -rf build`\nEOF', 'cat <<EOF\n${x:-$(rm -rf b)}\nEOF', 'cat <<EOF\nfoo\\\nEOF\nEOF\nrm -rf b', 'cat <<EOF\nhi\nrm -rf b', 'cat <<EOF "$(ls\n)"\nx\nEOF\nrm -rf b',
  'cat <<EOF && rm -rf build\nhi\nEOF', "cat <<'EOF' > a.txt\nhi\nEOF\nrm -rf build", 'x=$(cat <<EOF\nhi\nEOF\n); rm -rf b',
  '(( x = 1 << 2 ))\nrm -rf build', 'x=$((1 << 2))\nrm -rf b', 'echo $[1<<2]\nrm -rf b', 'let x=1<<2\nrm -rf b', 'for ((i=0; i<3; i++)); do rm -rf $i; done', '((rm -rf b))', '((rm -rf b) | cat)', 'echo $((rm -rf b) | cat)',
  'function clean { rm -rf build; }\nclean', 'function clean() { rm -rf build; }\nclean', 'function clean\n{\n  rm -rf b\n}', 'clean ()\n{ rm -rf b; }', 'coproc rm -rf b',
  'echo \\>& rm -rf build', 'echo ">"& rm -rf build', 'sleep 1 & rm -rf build', 'ls 2>&1 | rm -rf build', 'ls &>/dev/null; rm -rf b', '>| log rm -rf b', '>&2 rm -rf b', '<in >out rm -rf b', '&>log rm -rf b',
  'ls\nrm -rf build', 'rm \\\n  -rf build', 'r\\\nm -rf b', '( rm -rf build )', '{ rm -rf build; }', 'cat <(rm -rf build)', 'tee >(rm -rf b)', '/usr/bin/../../bin/rm -rf build', 'x="$(echo "$(rm -rf build)")"', "ls # don't\nrm -rf build", "echo $(ls # it's\n)\nrm -rf b; echo 'x'",
  'case $x in\n  a|b)\n    rm -rf build\n    ;;\nesac', 'case $x in (a) ls;; (b) rm -rf b;; esac', 'x=$(case a in a) echo 1;; esac); rm -rf b', 'x=$(case a in a) rm -rf b;; esac)', '(case a in a) rm -rf b;; esac)',
  'a=(1 2) rm -rf b', 'a[1]=2 rm -rf b', '{rm,-rf,b}', 'X=rm; $X -rf b', '$(which rm) -rf b', '"$X" -c "rm -rf b"', '=rm -rf b', 'noglob rm -rf *', 'time -p rm -rf b', 'repeat 3 rm -rf b', 'if [[ -d b ]] { rm -rf b }', 'if [[ -d b ]] rm -rf b', '{ ls } always { rm -rf b }', 'rm *(.) -rf', 'rm (a|b) -rf',
  "$'rm' -rf b", '$"rm" -rf b', '"r"m -rf b', 'echo "${x:-"a"}"; rm -rf b', 'echo ${x%%)*}; rm -rf b', 'echo "`echo \\`rm -rf b\\``"', 'x=${ rm -rf b; }', 'ls\r\nrm -rf b', 'echo a) ; rm -rf b', 'sudo env -i sh -c "rm -rf b"',
];
// 전체 접근에서 흔한 명령: 셸 모양이 복잡해도 카드로 바뀌지 않음
const PLAIN = [
  'npm test 2>&1 | tail -20', 'npm run build && npm test', 'git status --short && git diff --stat', "rg -n 'foo|bar' src | head -20", "sed -n '1,80p' a.txt", "awk '{print $1}' a | sort | uniq -c", 'find . -name "*.log" -exec ls -l {} \\;', "node -e 'for (const x of [1,2]) { console.log(x << 2) }'",
  "python3 - <<'PY'\nimport os\nprint(1 << 2, '$(x)')\nPY", 'cat <<EOF > a.md\n# $TITLE `date` it\'s\nEOF', 'read -r a <<< "$x"; echo "$a"', 'for f in *.js; do echo "${f%.js}" >> out; done', 'if [[ $x =~ ^(a|b)$ ]]; then echo 1; fi', 'function f { ls; }; f', 'x=$((1 << 2)); echo $x', 'case $1 in a) ls;; *) pwd;; esac', "git commit -m \"it's (done)\"",
  'cp -f a b && touch -f c', 'git push --force-with-lease', 'rm a.txt', 'rm -r build', "psql <<SQL\nselect '(';\nSQL", 'echo "unclosed',
  // rm 이라는 글이 있어도 명령 자리가 아님
  'docker rm -f web 2>/dev/null || true', 'for c in a b; do docker rm -f "$c"; done', 'git rm -rf --cached "$(cat list)" && git status', "cat <<'EOF' > clean.sh\n#!/bin/sh\nrm -rf build $(x)\nEOF\nchmod +x clean.sh", 'cat <<EOF >> README.md\nrun rm -rf build\nEOF', "rg -n 'rm -rf' . | head", 'x=$((1 << 2)); docker rm -f "$x"', 'if [[ -n "$c" ]]; then docker rm -f "$c"; fi', 'read -r c <<< "$x"; docker rm -f "$c"', "echo 'rm -rf x' | tee a.txt", 'docker ps -aq | xargs docker rm -f',
];
test('강제로 지우는 명령: 히어독·산술·함수·넘기기 뒤에 와도 물음. 전체 접근에서 흔한 명령은 묻지 않음', () => {
  assert.deepEqual(WRAPPED.filter((line) => !forcedRemove(line)), []);
  assert.deepEqual(PLAIN.filter((line) => forcedRemove(line)), []);
});

// Claude Code(함께 든 판)의 안전 확인이 요청에 싣는 까닭(decision_reason·_type·_code). 그 방식에서도 꼭 묻는 것(bypassImmune)과 묻지 않는 것
const CLAUDE_ASKS = [
  [{ decisionReasonType: 'safetyCheck', decisionReason: 'Dangerous rm operation on home directory', decisionReasonCode: 'wide_removal' }, 'rm -r ~/'],
  [{ decisionReasonType: 'subcommandResults', decisionReason: 'Dangerous rm operation on critical path' }, 'cd a && rm -r "$DIR"/'],
  [{ decisionReasonType: 'safetyCheck', decisionReason: 'Dangerous rmdir operation on critical path' }, 'rmdir ~/Documents'],
  [{ decisionReasonType: 'safetyCheck', decisionReason: 'Dangerous rm operation not ruled out \u2014 too many command substitutions to analyze (40)' }, 'rm *'],
  [{ decisionReasonType: 'safetyCheck', decisionReason: 'Dangerous find operation on critical path' }, 'find ~ -delete'],
  [{ decisionReasonType: 'safetyCheck', decisionReason: 'This shell -c script runs rm and could not be checked' }, 'bash -c "$X"'],
  [{ decisionReasonType: 'safetyCheck', decisionReason: 'A permission rule denies a command in this shell -c script' }, 'bash -c "$X"'],
  [{ decisionReasonType: 'safetyCheck', decisionReason: "zsh may read this line differently. Read the command, and don't go ahead if you can't tell what it does." }, 'x'],
  [{ decisionReasonType: 'safetyCheck' }, 'cat /etc/hosts'], // 작업 폴더 밖 읽기 막기·끝나지 않은 확인은 글 없이 옴
  [{ decisionReasonType: 'subcommandResults', decisionReasonCode: 'outside_reads_blocked' }, 'cat /etc/hosts && ls'],
  [{ decisionReasonType: 'safetyCheck', decisionReason: 'isolatePeerMachines is enabled \u2014 cross-machine message requires explicit approval' }, 'x'],
  [{ decisionReasonType: 'safetyCheck', decisionReason: 'This command writes to memory, and Claude does not save to memory on its own in this session.' }, 'x'],
  [{ decisionReasonType: 'rule' }, 'git push'], // 내 묻기 규칙은 글 없이 옴
  [{ decisionReasonType: 'hook', decisionReason: '확인이 필요해요' }, 'git push'],
  [{ matchedAskRule: { source: 'userSettings', toolName: 'Bash' } }, 'git push'],
  [{ decisionReasonType: 'safetyCheck', decisionReason: 'Dangerous rm operation on possibly-empty variable path: $X/a is a symbolic link; rm removes the link, not what it points to' }, 'rm -r "$X/a"'], // 경로 이름이 링크 까닭처럼 생김
  [{ requiresUserInteraction: true }, 'x'], [{ defaultToNo: true }, 'x'],
  [{ decisionReasonType: 'safetyCheck', decisionReason: 'This command uses the `&` background operator, which defers execution past approval-time safety checks. Approve only if you trust it.' }, 'rm -r ~/ &'], // 까닭은 하나만 와요
  [{ decisionReasonType: 'subcommandResults', asksShell: () => true }, 'cd a && git push'], // 묶은 명령 안의 묻기 규칙은 알려 주지 않아요
  // 종류를 싣지 않는 옛 판
  [{ decisionReason: 'Dangerous rm operation on critical path' }, 'rm -r ~/'], [{ decisionReason: 'Permission rule Bash(git push) requires confirmation' }, 'git push'], [{ decisionReason: 'This shell -c script runs rm and could not be checked' }, 'bash -c "$X"'],
];
const CLAUDE_FREE = [
  [{}, 'rm -rf node_modules'], [{}, 'docker rm -f web'], [{}, 'git rm --cached -rf dist'],
  [{ decisionReasonType: 'other', decisionReason: 'This command requires approval' }, 'npm test'],
  [{ decisionReasonType: 'subcommandResults', asksShell: () => false }, 'cd a && npm test'],
  [{ decisionReasonType: 'workingDir', decisionReason: 'Path is outside allowed working directories' }, 'ls /tmp'],
  [{ decisionReasonType: 'safetyCheck', decisionReason: 'This command uses the `&` background operator, which defers execution past approval-time safety checks. Approve only if you trust it.' }, 'npm run dev &'],
  [{ decisionReasonType: 'subcommandResults', decisionReason: 'build is a symbolic link; rm removes the link, not what it points to' }, 'cd a && rm build'],
];
test('Claude: 모든 권한 건너뛰기에서도 Claude Code 가 묻는 것은 카드로, 묻지 않는 것은 묻지 않고 승인', () => {
  for (const [opts, command] of CLAUDE_ASKS) assert.equal(claudeSkips('Bash', { command }, opts), false, `${command} ${JSON.stringify(opts)}`);
  for (const [opts, command] of CLAUDE_FREE) assert.equal(claudeSkips('Bash', { command }, opts), true, `${command} ${JSON.stringify(opts)}`);
});

test('내 Claude 설정에 명령을 묻는 규칙이 있는지: 내 설정과 이 폴더의 설정을 봄. 다른 도구의 규칙은 아님', () => {
  const dir = join(home, 'ask'), cwd = join(dir, 'work'), put = (base, file, permissions) => { mkdirSync(join(base, '.claude'), { recursive: true }); writeFileSync(join(base, '.claude', file), JSON.stringify({ permissions })); };
  put(dir, 'settings.json', { ask: ['Edit'], allow: ['Bash(ls:*)'] });
  const org = join(dir, 'org');
  const at = { managed: [org] };
  assert.equal(asksShell(cwd, dir, at), false);
  put(cwd, 'settings.local.json', { ask: ['Bash(git push:*)'] });
  assert.equal(asksShell(cwd, dir, at), true);
});

test('회사가 관리하는 Claude 설정의 묻기 규칙도 봄: 파일·조각 폴더·받아 둔 설정·기기 프로필. 읽지 못하는 파일이면 있다고 봄', () => {
  const dir = join(home, 'managed'), cwd = join(dir, 'work'), org = join(dir, 'org');
  mkdirSync(join(org, 'managed-settings.d'), { recursive: true });
  mkdirSync(join(dir, '.claude'), { recursive: true });
  const ask = { permissions: { ask: ['Bash(git push:*)'] } }, calm = { permissions: { ask: ['Edit'] } };
  const at = { managed: [org], profiles: [join(org, 'p.plist')], plist: (file) => JSON.parse(readFileSync(file, 'utf8')) };
  const asks = () => asksShell(cwd, dir, at);
  assert.equal(asks(), false, '없으면 없음');
  for (const file of [join(org, 'managed-settings.json'), join(org, 'managed-settings.d', '10-shell.json'), join(dir, '.claude', 'remote-settings.json'), join(org, 'p.plist')]) {
    writeFileSync(file, JSON.stringify(ask));
    assert.equal(asks(), true, file);
    writeFileSync(file, '{ 깨짐');
    assert.equal(asks(), true, `읽지 못함 ${file}`);
    writeFileSync(file, JSON.stringify(calm));
    assert.equal(asks(), false, file);
  }
});

// S2A-45: 다시 열면 뒤에서 도는 명령이 함께 끝나요. 도는 것이 있으면 닫지 않고 앱이 그 방식대로 대신 답하고, 쉴 때 다시 열어요.
live('Claude: 뒤에서 도는 명령이 있으면 "묻지 않기"로 넓히고 말을 보내도 닫지 않고, 다 끝난 뒤의 말에서 다시 엶', { refuse: (m) => m === 'bypassPermissions' }, async ({ made, orch, store, talk, pick, say, logs }) => {
  const key = await talk({ permission: 'auto' });
  const tasks = (list) => { made[0].emit({ type: 'system', subtype: 'background_tasks_changed', tasks: list }); return until(() => (orch.claudeLive.get(key)?.tasks.length || 0) === list.length, 4000); };
  await tasks([{ task_id: 'b1', task_type: 'local_bash', description: 'sleep 151' }]);
  await pick(key, { permission: 'bypassPermissions' });
  assert.equal(made[0].closed, false);
  await say(key, '3 더하기 6은?');
  assert.deepEqual([made.length, made[0].closed, made[0].prompts], [1, false, 2]);
  assert.equal(await ask(made[0], 'Bash', { command: 'touch a' }), 'allow', '앱이 고른 방식대로 대신 답함');
  const notes = () => logs.filter(([, e]) => e.type === 'ai').at(-1)[1].parts?.filter((p) => p.kind === 'notice') || [];
  assert.deepEqual(notes(), [], '멈춘 것도 미룬 것도 없으니 알림도 없음');
  await tasks([]);
  await say(key, '또');
  assert.deepEqual([made.length, made[0].closed, made[1].mode], [2, true, 'bypassPermissions']);
  assert.equal(store.get(key).options.permission, 'bypassPermissions');
});

live('Claude: 다른 설정이 함께 바뀌었으면 미룬다는 말만 하고, 좁히지 못하면 닫고 멈췄다는 말만 함', { refuse: (m) => m === 'bypassPermissions' }, async ({ made, state, orch, store, talk, say, logs }) => {
  const key = await talk({ permission: 'auto', effort: 'low' });
  made[0].emit({ type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'b1', task_type: 'local_bash', description: 'sleep 151' }] });
  await until(() => orch.claudeLive.get(key)?.tasks.length === 1, 4000);
  const notes = () => logs.filter(([, e]) => e.type === 'ai').at(-1)[1].parts.filter((p) => p.kind === 'notice').map((p) => p.text);
  store.put(key, { options: { permission: 'bypassPermissions', effort: 'high' } });
  await say(key, '하나');
  assert.deepEqual([made.length, notes()], [1, ['바뀐 설정은 백그라운드 작업이 끝난 뒤 적용돼요.']]);
  state.refuse = () => true;
  store.put(key, { options: { permission: 'plan', effort: 'high' } });
  await say(key, '둘');
  assert.deepEqual([made.length, made[0].closed, made[1].mode, notes()], [2, true, 'plan', ['설정을 바꿔서 백그라운드 작업 1개가 멈췄어요.']]);
});

// 작은 것 6: 카드는 "읽기 전용으로 시작해요"인데 입력칸은 "다음 답부터"라고 하지 않게(카드의 답부터 바로 그 방식)
test('Codex: 계획 카드가 답을 기다리는 동안 좁히면 "다음 답부터"라고 하지 않고, 카드와 같은 방식을 말함', async (t) => {
  const x = await start(t, [], { options: { approval: 'auto', ...PLAN } });
  assert.equal(x.cards[0].req.kind, 'plan');
  await x.pick({ approval: 'read-only', ...PLAN });
  assert.equal(x.cards[0].req.planChoices()[0][0], 'plan-read-only');
  assert.equal(x.later(), undefined);
  x.cards[0].answer('plan-read-only');
  await x.said;
  assert.equal(x.later(), undefined);
});

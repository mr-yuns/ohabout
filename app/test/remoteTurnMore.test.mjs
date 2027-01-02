// 홈 대화를 Mac 과 같게(WP9): 되감기·"!" 명령·명령 결과 빼기·Codex 목표·승인 되돌리기 요청, info 표시, 기록 줄·조각·범위 상태의 새 칸, 되감은 줄 지우기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as e2ee from '../core/e2ee.mjs';
import { openSigned, remoteAiScope, sealSigned } from '../core/remote.mjs';
import { RemoteAi, REMOTE_OPS, slimEntry, slimExtra, slimPart, slimTurnParts } from '../electron/remoteAi.mjs';

const pair = e2ee.generateKeyPair();
const ME = { userId: 3, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
const PHONE = 'a'.repeat(24);
const NEW_OPS = ['turn.rewind', 'turn.shell', 'turn.omitShell', 'turn.goal', 'approval.undo', 'approval.undos'];

// 폰 흉내: 요청을 잠가 보내고 받은 결과를 풂. deps 는 기록만 하는 가짜(실제는 main.mjs 의 remoteRewindCheck·soloShellRun·orchestrator.goal·approvalUndo)
function setup({ remoteApprovals = true, deps: more = {} } = {}) {
  const sent = [];
  const calls = [];
  const prefs = { remoteAi: true, remoteApprovals };
  const deps = {
    info: async () => ({ device: 'MacBook', ais: [], folders: [], defaultFolder: '' }),
    roomLog: async () => [], // 채널 범위의 참여 확인(#member)
    rewindCheck: async (scope, id) => { calls.push(['rewindCheck', scope, id]); return { can: id !== 'old', files: 2, legacy: id === 'legacy', stops: { jobs: 1, repeats: 0 } }; },
    rewind: async (scope, id, files) => { calls.push(['rewind', scope, id, files]); if (id === 'busy') throw Object.assign(new Error('그 뒤에 고친 파일이 있어요.'), { local: true, code: 'undo_conflict' }); return { text: '처음 말', files: files ? 2 : 0, failed: 0 }; },
    shell: async (scope, command) => { calls.push(['shell', scope, command]); },
    omitShell: async (scope, id) => { calls.push(['omitShell', scope, id]); return true; },
    goal: async (scope, action) => { calls.push(['goal', scope, action]); return action === 'clear' ? null : { objective: '테스트를 모두 통과시키기', status: 'paused', secret: 'x' }; },
    approvalUndo: async (token) => { calls.push(['approvalUndo', token]); return token === 'tok-1'; },
    approvalUndos: async () => ({ live: [{ token: 'tok-1', approvalId: 'a1' }, { token: '../bad' }], undone: ['tok-0', 7] }),
    ...more,
  };
  for (const [k, v] of Object.entries(deps)) if (v === undefined) delete deps[k];
  const r = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, prefs: () => prefs, deps, timers: { set: () => 0, clear: () => {} }, log: { info() {}, warn() {}, error() {} } });
  const open = (m) => openSigned(m.body, ME, { id: m.id, dir: 'm2p' }).value;
  const ask = async (op, args = {}) => {
    const { id, body } = sealSigned({ op, args }, ME, { dir: 'p2m' });
    await r.onMessage({ type: 'remote', id, fromSid: PHONE, body });
    return open(sent.find((x) => open(x).re === id));
  };
  const events = (ev) => sent.map(open).filter((x) => x.t === 'event' && x.ev === ev);
  return { r, ask, calls, prefs, deps, events };
}

test('새 요청은 원격 요청 목록에 있고, 에이전트에 새 일을 맡기지 않아 동의 범위를 따로 묻지 않아요(turn.undo 와 같음)', () => {
  for (const op of NEW_OPS) {
    assert.ok(REMOTE_OPS.includes(op), op);
    assert.equal(remoteAiScope(op, { key: 'claude:k1' }), null, op);
  }
});

test('info: 이 Mac 이 아는 일만 표시하고, "!" 명령은 폰에서도 승인 받기를 켰을 때만', async () => {
  const on = (await setup().ask('info')).value;
  assert.deepEqual([on.rewind, on.shell, on.goal, on.askUndo], [true, true, true, true]);
  const off = (await setup({ remoteApprovals: false }).ask('info')).value;
  assert.deepEqual([off.rewind, off.shell, off.goal, off.askUndo], [true, undefined, true, true]);
  const old = (await setup({ deps: { rewind: undefined, rewindCheck: undefined, shell: undefined, goal: undefined, approvalUndo: undefined } }).ask('info')).value;
  assert.deepEqual([old.rewind, old.shell, old.goal, old.askUndo], [undefined, undefined, undefined, undefined], '옛 Mac: 폰이 단추를 숨김');
});

test('turn.rewind: 확인은 수만, 실행은 Mac 과 같은 되감기로 글을 돌려주고, 충돌은 코드 그대로, 모양이 틀리면 실행부에 닿지 않음', async () => {
  const t = setup();
  assert.deepEqual((await t.ask('turn.rewind', { key: 'claude:k1', entryId: 'e1', check: true })).value, { can: true, files: 2, stops: { jobs: 1, repeats: 0 } });
  assert.deepEqual((await t.ask('turn.rewind', { roomId: 12, entryId: 'legacy', check: true })).value, { can: true, files: 2, legacy: true, stops: { jobs: 1, repeats: 0 } });
  assert.equal((await t.ask('turn.rewind', { key: 'claude:k1', entryId: 'old', check: true })).value.can, false);
  assert.deepEqual((await t.ask('turn.rewind', { key: 'claude:k1', entryId: 'e1', files: true })).value, { text: '처음 말', files: 2, failed: 0 });
  assert.deepEqual((await t.ask('turn.rewind', { roomId: 12, entryId: 'e2' })).value, { text: '처음 말', files: 0, failed: 0 });
  assert.deepEqual(t.calls.filter((c) => c[0] === 'rewind'), [['rewind', 'claude:k1', 'e1', true], ['rewind', 12, 'e2', false]]);
  const bad = (await t.ask('turn.rewind', { key: 'claude:k1', entryId: 'busy', files: true })).error;
  assert.deepEqual([bad.code, bad.message], ['undo_conflict', '그 뒤에 고친 파일이 있어요.']);
  const before = t.calls.length;
  for (const args of [{ key: 'claude:k1' }, { key: 'claude:k1', entryId: '../x' }, { key: 'claude:k1', entryId: 'e1', files: 'yes' }, { key: 'claude:k1', entryId: 'e1', check: 1 }, { key: 'claude:k1', roomId: 12, entryId: 'e1' }, { entryId: 'e1' }]) {
    assert.equal((await t.ask('turn.rewind', args)).ok, false, JSON.stringify(args));
  }
  assert.equal(t.calls.length, before);
  assert.equal((await setup({ deps: { rewind: undefined } }).ask('turn.rewind', { key: 'claude:k1', entryId: 'e1' })).error.code, 'bad_op');
});

test('turn.shell: 같은 4000자 한도, 폰에서도 승인 받기를 끈 Mac 은 approvals_off, 옛 Mac 은 bad_op', async () => {
  const t = setup();
  assert.deepEqual((await t.ask('turn.shell', { key: 'claude:k1', command: 'npm test' })).value, { ok: true });
  assert.deepEqual((await t.ask('turn.shell', { roomId: 12, command: 'ls' })).value, { ok: true });
  assert.deepEqual(t.calls, [['shell', 'claude:k1', 'npm test'], ['shell', 12, 'ls']]);
  for (const command of ['', '   ', 'x'.repeat(4001), 7, undefined]) assert.equal((await t.ask('turn.shell', { key: 'claude:k1', command })).error.code, 'bad_request');
  assert.equal(t.calls.length, 2);
  const off = setup({ remoteApprovals: false });
  const why = (await off.ask('turn.shell', { key: 'claude:k1', command: 'ls' })).error;
  assert.equal(why.code, 'approvals_off');
  assert.equal(why.key, 'main.remoteAi.shellMacOnly', '폰이 자기 언어로 그림');
  assert.deepEqual(off.calls, []);
  assert.equal((await setup({ deps: { shell: undefined } }).ask('turn.shell', { key: 'claude:k1', command: 'ls' })).error.code, 'bad_op');
});

test('turn.omitShell·turn.goal: Mac 과 같은 빼기·목표 읽기와 지우기, 목표 정하기는 글로만(action 은 get·clear 뿐)', async () => {
  const t = setup();
  assert.deepEqual((await t.ask('turn.omitShell', { key: 'claude:k1', entryId: 's1' })).value, { omitted: true });
  assert.equal((await t.ask('turn.omitShell', { key: 'claude:k1', entryId: 'a b' })).error.code, 'bad_request');
  assert.deepEqual((await t.ask('turn.goal', { key: 'codex:k1', action: 'get' })).value, { goal: { objective: '테스트를 모두 통과시키기', status: 'paused' } });
  assert.deepEqual((await t.ask('turn.goal', { key: 'codex:k1', action: 'clear' })).value, { goal: null });
  for (const action of ['set', undefined, 'GET']) assert.equal((await t.ask('turn.goal', { key: 'codex:k1', action })).error.code, 'bad_request');
  assert.deepEqual(t.calls, [['omitShell', 'claude:k1', 's1'], ['goal', 'codex:k1', 'get'], ['goal', 'codex:k1', 'clear']]);
  assert.equal((await setup({ deps: { goal: undefined } }).ask('turn.goal', { key: 'codex:k1', action: 'get' })).error.code, 'bad_op');
  assert.equal((await setup({ deps: { omitShell: undefined } }).ask('turn.omitShell', { key: 'claude:k1', entryId: 's1' })).error.code, 'bad_op');
});

test('approval.undo·undos: 번호 모양을 보고 Mac 의 같은 되돌리기로, 목록은 번호만(승인 번호·이상한 값은 빼요)', async () => {
  const t = setup();
  assert.deepEqual((await t.ask('approval.undo', { token: 'tok-1' })).value, { undone: true });
  assert.deepEqual((await t.ask('approval.undo', { token: 'tok-9' })).value, { undone: false });
  for (const token of ['', '../x', 'x'.repeat(65), 3]) assert.equal((await t.ask('approval.undo', { token })).error.code, 'bad_request');
  assert.deepEqual(t.calls, [['approvalUndo', 'tok-1'], ['approvalUndo', 'tok-9']]);
  assert.deepEqual((await t.ask('approval.undos')).value, { live: ['tok-1'], undone: ['tok-0'] });
  assert.equal((await setup({ deps: { approvalUndo: undefined } }).ask('approval.undo', { token: 'tok-1' })).error.code, 'bad_op');
});

test('범위 상태: 다음 요청 제안과 Codex 목표를 Mac 줄과 같은 길이로', () => {
  const x = slimExtra({ suggestion: `  ${'다'.repeat(600)} `, goal: { objective: '목표'.repeat(1500), status: 'blocked', secret: 1 } }, 5);
  assert.equal(x.suggestion.length, 500);
  assert.deepEqual([x.goal.objective.length, x.goal.status, 'secret' in x.goal, x.at], [2000, 'blocked', false, 5]);
  assert.deepEqual(slimExtra({ suggestion: '   ', goal: { objective: '' } }), {}, '빈 값은 싣지 않음');
});

test('기록 줄: 가져온 말·책상에서 보냄·넘겨받은 요청·채널 정보·명령 줄의 붙임 상태와 잘린 출력', () => {
  const me = slimEntry({ id: 'm', type: 'me', text: '이거 봐 줘', via: 'desk', handoff: { title: '배포 확인', requester: '박서준', state: 'accepted' }, quotes: [{ id: 5, authorId: 9, author: '박서준', at: '2027-01-02T01:00:00Z', text: '배포는 금요일', secret: 'x' }] });
  assert.deepEqual([me.quotes, me.desk, !!me.handoff], [1, true, true], '넘겨받은 요청 표시(폰은 수정해서 보내기·답을 받지 못했어요를 두지 않음)');
  assert.deepEqual(me.quoted, [{ id: 5, authorId: 9, author: '박서준', at: '2027-01-02T01:00:00Z', text: '배포는 금요일' }]);
  const long = slimEntry({ id: 'm2', type: 'me', text: '길게', quotes: [{ author: 'a', at: '', text: '가'.repeat(7000) }] });
  assert.deepEqual([long.quoted[0].text.length, long.quotedCut, long.more], [6000, true, true], '넘치면 [전체 보기]로');
  const ai = slimEntry({ id: 'a', type: 'ai', text: '답', roomContext: { mode: 'new', fields: ['room', 'tasks', 'secret'], notices: 3 } });
  assert.deepEqual(ai.roomContext, { fields: ['room', 'tasks'], notices: 3 });
  assert.equal(slimEntry({ id: 'a2', type: 'ai', text: '답', roomContext: { mode: 'reuse' } }).roomContext.mode, 'reuse');
  const sh = slimEntry({ id: 's', type: 'shell', command: 'npm test', output: 'x'.repeat(40000), exitCode: 0, stopped: true, attach: 'next' });
  assert.deepEqual([sh.output.length <= 30000, sh.cut, sh.stopped, sh.attach], [true, true, true, 'next']);
  assert.equal(slimEntry({ id: 's2', type: 'shell', command: 'ls', output: 'a', attach: 'weird' }).attach, undefined);
});

test('조각: 도구·고친 파일의 [열기] 자리(폴더 안 경로만), 답한 승인의 되돌리기 표', () => {
  const tool = slimPart({ id: 't', kind: 'tool', group: 'read', status: 'done', at: { path: 'src/a.js', root: 2 }, line: 12 });
  assert.deepEqual(tool.open, { path: 'src/a.js', root: 2, line: 12 });
  assert.equal(slimPart({ id: 't2', kind: 'tool', group: 'command', status: 'running', at: { path: 'x.js' } }).open, undefined, '도는 명령은 아직 열지 않음');
  assert.equal(slimPart({ id: 't3', kind: 'tool', group: 'read', status: 'done' }).open, undefined, '폴더 밖(경로 없음)은 없음');
  const room = slimPart({ id: 'p', kind: 'approval', approvalId: 'a1', state: 'rule', undo: 'tok-1', ruleLabel: 'npm test', rememberLabel: true, control: true });
  assert.deepEqual([room.undo, room.ruleLabel, room.rememberLabel, room.control], ['tok-1', 'npm test', true, true]);
  assert.equal(slimPart({ id: 'p2', kind: 'approval', approvalId: 'a2', state: 'room', undo: '../x' }).undo, undefined);
  assert.equal(slimPart({ id: 'p3', kind: 'approval', approvalId: 'a3', state: 'once', undo: 'tok-2' }).undo, undefined, '한 번 승인은 되돌릴 것이 없음');
  const turn = slimTurnParts({ id: 'e', type: 'ai', parts: [{ id: '1', kind: 'tool', group: 'read', status: 'done', at: { path: 'b.md' } }] }, {});
  assert.deepEqual(turn.parts[0].open, { path: 'b.md' });
});

test('되감은 줄: 보고 있는 폰에 그 줄을 지우라고만 알려요(글·조각은 보내지 않음)', () => {
  const t = setup();
  t.r.watch(PHONE, 'claude:k1');
  t.r.entry('claude:k1', { id: 'e7', type: 'ai', text: '비밀 답', rewound: true, parts: [{ id: '1', kind: 'text', text: '비밀' }] });
  const [ev] = t.events('entry');
  assert.deepEqual(ev.entry, { id: 'e7', type: 'ai', text: '', gone: true });
});

test('main.mjs: 폰의 새 요청이 Mac 화면과 같은 실행부로 이어져요', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /rewind: async \(scope, entryId, files, phone = null\) => \{\s+needUser\(\);/);
  assert.match(main, /editFiles: \(scope, entryId, phone\) => \{ needUser\(\);/);
  assert.match(main, /shell: \(scope, text\) => \{ needUser\(\); const command = cleanText\(text, 4000, 'commandToRun'\); return isSolo\(scope\) \? soloShellRun\(soloNo\(scope\), command\) : roomShellRun\(roomNo\(scope\), command\); \}/);
  assert.match(main, /omitShell: \(scope, id\) => \{ needUser\(\); if \(!orchestrator\.omitShellNote\(/);
  assert.match(main, /approvalUndo: \(token\) => \{ needUser\(\); return orchestrator\.approvalUndo\.undo\(/, '화면의 approval:undo 와 같은 함수');
});

test('approval.undos: 나간 방의 번호는 빼고, 폰이 보는 범위를 보내면 그 대화 것만(범위를 모르는 번호는 범위를 고른 폰에 보내지 않음)', async () => {
  const live = [{ token: 'h-1', scope: 'claude:k1' }, { token: 'r-5', scope: 5 }, { token: 'r-6', scope: 6 }, { token: 'old-1' }];
  const roomGone = (id) => id === 6;
  const t = setup({ deps: { approvalUndos: async () => ({ live, undone: ['u-1'] }), roomGone } });
  assert.deepEqual((await t.ask('approval.undos')).value, { live: ['h-1', 'r-5', 'old-1'], undone: ['u-1'] }, '범위 없음(옛 폰): 나간 방만 빠짐');
  assert.deepEqual((await t.ask('approval.undos', { key: 'claude:k1' })).value.live, ['h-1']);
  assert.deepEqual((await t.ask('approval.undos', { roomId: 5 })).value.live, ['r-5']);
  assert.deepEqual((await t.ask('approval.undos', { roomId: 6 })).value.live, [], '나간 방');
  assert.equal((await t.ask('approval.undos', { roomId: -1 })).error.code, 'bad_request');
  // 되돌리기도 나간 방의 번호는 거절
  assert.equal((await t.ask('approval.undo', { token: 'r-6' })).error.code, 'review_gone');
  assert.deepEqual((await t.ask('approval.undo', { token: 'r-5' })).value, { undone: false });
  assert.deepEqual(t.calls, [['approvalUndo', 'r-5']]);
});

test('수정해서 보내기·되감기로 다시 붙인 사본은 폰 파일 총량에 세요: 넘으면 같은 폰의 예전 사본부터 치우고, 그래도 넘으면 이번 것을 치운 뒤 too_big', async () => {
  const MB = 1024 * 1024;
  const dropped = [];
  let n = 0;
  const sizes = [150 * MB, 150 * MB, 250 * MB];
  const t = setup({ deps: {
    editFiles: async () => ({ files: [{ id: `f${++n}`, name: 'a.mov', size: sizes[n - 1] }], missing: 0 }),
    soloFileDrop: (id) => dropped.push(id),
  } });
  assert.deepEqual((await t.ask('turn.editFiles', { key: 'claude:k1', entryId: 'e1' })).value.files.map((f) => f.id), ['f1']);
  assert.deepEqual((await t.ask('turn.editFiles', { key: 'claude:k1', entryId: 'e1' })).value.files.map((f) => f.id), ['f2']);
  assert.deepEqual(dropped, ['f1'], '총량을 넘어 같은 폰의 예전 사본부터 치워요');
  const over = await t.ask('turn.editFiles', { key: 'claude:k1', entryId: 'e1' });
  assert.equal(over.error?.code, 'too_big');
  assert.deepEqual(dropped, ['f1', 'f2', 'f3'], '이번 것만으로 넘으면 그것도 치워요(Mac 디스크에 쌓이지 않게)');
});

test('되감기: 나간 방의 기록은 되감지 않아요(확인·실행 모두), 파일을 붙이지 못해도 되감은 글은 돌려줘요', async () => {
  const MB = 1024 * 1024;
  const t = setup({ deps: {
    roomLog: async () => [], roomGone: (id) => id === 6,
    editFiles: async () => ({ files: [], missing: 0 }),
    rewind: async (scope, id, files, phone) => ({ text: '처음 말', files: 0, failed: 0, ...(phone !== undefined ? { attach: [{ id: 'big', name: 'a.mov', size: 300 * MB }], missing: 0 } : {}) }),
    soloFileDrop: () => {}, roomFileDrop: () => {},
  } });
  for (const args of [{ roomId: 6, entryId: 'e1', check: true }, { roomId: 6, entryId: 'e1' }]) assert.equal((await t.ask('turn.rewind', args)).error?.code, 'review_gone', JSON.stringify(args));
  const r = (await t.ask('turn.rewind', { roomId: 5, entryId: 'e1', attach: true })).value;
  assert.deepEqual([r.text, r.attach, r.missing], ['처음 말', [], 1], '총량을 넘은 파일은 찾지 못한 것으로 세요');
});

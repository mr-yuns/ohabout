// 남은 되풀이(/loop·예약)를 멈추는 일이 말없이 지나가지 않는지, 하지 못한 일 때문에 되풀이만 잃지 않는지, 같은 것을 두 번 묻지 않는지. 실제 AI 를 부르지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { askedRepeats, workspaceCloseText } from '../electron/dialogText.mjs';
import { QueueKeep } from '../electron/queueKeep.mjs';
import { repeatsLeft } from '../electron/orchestrator.mjs';
import { remoteRoomFiles } from '../electron/remoteRoomFiles.mjs';
import { askAgainOf, claudeRuleUndo } from '../electron/ai/ruleUndo.mjs';
import { manageAsk } from '../src/lib/soloList.js';
import { repeatsOn } from '../src/lib/aiTasks.js';
import { LOOP, startLoop, tick } from './support/loopHarness.mjs';

const B = { id: 'b1', schedule: '*/7 * * * *', recurring: true, prompt: '로그를 살펴봐' };
const live = (name, opts, fn) => test(name, async () => { const s = startLoop(opts); try { await fn(s); } finally { s.done(); } });
const counted = (yes, seen = []) => Object.assign(async (n) => { seen.push(n); return yes; }, { seen });
const desk = { desk: true, crons: [LOOP, B] };
const opened = async (s) => { await s.openDesk(); await s.orch.chat(1, '반복해 줘'); assert.equal(s.orch.claudeLive.repeats(1), 2); return s.orch.claudeLive.get(1).sessionId; };

live('작업 공간 닫기: 있던 확인 창이 멈추는 되풀이 수를 함께 받고, 취소하면 그대로, 닫으면 그 세션을 다시 열어도 멈춘 채임', desk, async (s) => {
  const { orch, store, made } = s;
  const sid = await opened(s);
  const seen = [];
  await orch.closeWorkspace(1, { confirm: async (check) => { seen.push(check.stops); return false; } });
  assert.deepEqual([seen, orch.claudeLive.repeats(1), made[0].closed], [[{ jobs: 0, repeats: 2 }], 2, false]);
  assert.equal((await orch.closeWorkspace(1, { confirm: async () => true })).closed, true);
  assert.deepEqual([made[0].closed, store.stoppedRepeats(sid).map((c) => c.id)], [true, ['c1', 'b1']]);
});

test('작업 공간 닫기 창의 글: 끊기는 백그라운드 작업이나 되풀이가 있을 때만 한 줄이 더해짐', () => {
  const check = { mode: 'direct', folder: '/w/ref' };
  assert.match(workspaceCloseText({ ...check, stops: { jobs: 0, repeats: 2 } }).message, /남아요\.\n되풀이 2개가 멈춰요\.$/, '다시 켤 수 있는 되풀이에는 되돌릴 수 없다고 하지 않음');
  assert.match(workspaceCloseText({ mode: 'worktree', dirty: 1, files: ['a.txt'], stops: { jobs: 1, repeats: 2 } }).message, /a\.txt.*\n되돌릴 수 없어요\.\n백그라운드 작업 1개와 되풀이 2개가 멈춰요\.$/);
  assert.equal(workspaceCloseText({ ...check, stops: { jobs: 0, repeats: 0 } }).message, workspaceCloseText(check).message);
});

live('새 세션으로 시작: 화면이 말한 수 안이면 묻지 않고, 더 많으면 한 번 묻고, 취소하면 세션도 되풀이도 그대로', desk, async (s) => {
  const { orch, store, made } = s;
  const sid = await opened(s);
  const slot = () => orch.chatLocal(1).claudeSessionId;
  assert.equal(await orch.startNewSession(1, 'claude', counted(false)), false);
  assert.deepEqual([orch.claudeLive.repeats(1), slot()], [2, sid]);
  await assert.rejects(orch.startNewSession(1, 'claude'), { code: 'repeats_left' });
  const ask = counted(false);
  assert.equal(await orch.startNewSession(1, 'claude', askedRepeats(1, ask)), false);
  assert.equal(await orch.startNewSession(1, 'claude', askedRepeats(2, ask)), true);
  assert.deepEqual([ask.seen, made[0].closed, slot(), store.stoppedRepeats(sid).length], [[2], true, undefined, 2]);
  assert.equal(await orch.startNewSession(1, 'claude', ask), true);
  assert.deepEqual(ask.seen, [2], '남은 것이 없으면 묻지 않음');
});

live('새 세션으로 시작: 백그라운드 명령이 함께 돌아도 되풀이를 말없이 멈추지 않고, 묻는 사이 일을 시작했으면 되풀이는 그대로', desk, async (s) => {
  const { orch } = s;
  await opened(s);
  orch.claudeLive.get(1).setTasks([{ id: 't', kind: 'shell' }]);
  const ask = counted(false);
  await orch.startNewSession(1, 'claude', ask);
  assert.deepEqual(ask.seen, [2]);
  await assert.rejects(orch.startNewSession(1, 'claude', async () => { orch.running.set(1, { label: '일' }); return true; }));
  orch.running.delete(1);
  assert.equal(orch.claudeLive.repeats(1), 2);
});

live('참고 폴더 바꾸기: 열린 작업 공간은 제 폴더와 세션을 그대로 써서 되풀이도 계속 돎', desk, async (s) => {
  const { orch, disk, made } = s;
  const sid = await opened(s);
  disk.store.setRoom(1, { folder: '/w/other', claudeSessionId: 'old' });
  assert.equal(orch.folderChanged(1), true);
  assert.deepEqual([made[0].closed, orch.claudeLive.repeats(1), orch.chatLocal(1).claudeSessionId, disk.store.room(1).claudeSessionId], [false, 2, sid, undefined]);
});

live('되돌린 [항상 승인]: 세션이 열린 채로 "계속 승인" 기억을 비워도 그 규칙에 맞는 호출은 다시 물음(명령·브라우저의 사이트)', desk, async (s) => {
  const { orch, disk, made } = s;
  await opened(s);
  const click = ['mcp__claude-in-chrome__computer', { action: 'left_click', tabId: 1 }];
  const asks = () => { const again = askAgainOf(orch.roomAllowed.get(1) || new Set(), '/w'); return [again('Bash', { command: 'npm test' }, 'default'), again(...click, 'default'), again('Bash', { command: 'ls' }, 'default')]; };
  const memory = new Set(['Bash:{}']);
  orch.roomAllowed.set(1, memory);
  for (const rule of [{ toolName: 'Bash', ruleContent: 'npm test:*' }, { toolName: 'ClaudeInChromeDomain', ruleContent: 'a.com' }]) claudeRuleUndo({ memory, updates: [{ type: 'addRules', rules: [rule], behavior: 'allow', destination: 'session' }], cwd: '/w' })();
  assert.deepEqual(asks(), [true, 'cli', false]);
  disk.store.setRoom(1, { folder: '/w/other', claudeSessionId: 'old' });
  assert.equal(orch.folderChanged(1), true);
  assert.deepEqual([made[0].closed, memory.size, asks()], [false, 0, [true, 'cli', false]], '참고 폴더를 바꿈: 작업 공간의 세션은 그대로 열려 있어요');
  memory.add('Bash:{}');
  orch.newSession(1, 'codex');
  assert.deepEqual([made[0].closed, memory.size, asks()], [false, 0, [true, 'cli', false]], '같은 채널에서 Codex 만 새 작업으로: Claude 세션은 그대로 열려 있어요');
  orch.newSession(1, 'claude');
  assert.deepEqual([made[0].closed, orch.roomAllowed.has(1)], [true, false], 'Claude 세션을 닫으면 표시도 함께 버려요');
});

for (const [say, back] of [['/loop 는 멈췄으니 답만 해 줘', false], ['/loop 5m 다른 일을 해', false], [`/loop 5m ${LOOP.prompt}`, true], [`/loop ${LOOP.prompt} every 5m`, true]]) {
  live(`되풀이를 멈춘 차례에 "${say}"를 끼워 넣음 → 그 차례가 다시 정한 예약은 ${back ? '남음' : '멈춘 채임'}`, { crons: [LOOP, B] }, async ({ orch, state, talk, say: send, made }) => {
    const key = await talk();
    state.hold = true;
    send(key, '계속').catch(() => {});
    for (let i = 0; i < 100 && made[0].prompts < 2; i += 1) await tick();
    await orch.stopTask(key, 'c1');
    await orch.solo.steer(key, say);
    await tick();
    await made[0].hook('PreToolUse', { tool_name: 'CronCreate', tool_input: { cron: LOOP.schedule, prompt: LOOP.prompt, recurring: true } });
    state.crons = [{ ...LOOP, id: 'c2' }, B];
    await made[0].finish();
    await tick(40);
    assert.deepEqual(orch.claudeLive.board(key).filter((x) => x.kind === 'repeat').map((x) => x.id), back ? ['c2', 'b1'] : ['b1']);
  });
}

for (const [prompt, say, back] of [['/loop 배포를 확인해', '/loop 배포를 확인해', true], ['/loop 배포를 확인해', '/loop', false], ['<<autonomous-loop-dynamic>>', '/loop', true], ['<<autonomous-loop-dynamic>>', '/loop 배포를 확인해', false]]) {
  live(`스스로 간격을 정하는 되풀이(${prompt})를 멈춘 차례에 "${say}" → ${back ? '다시 켬' : '멈춘 채임'}`, { crons: [{ id: 'w1', schedule: '30 9 * * *', recurring: false, prompt }] }, async ({ orch, state, talk }) => {
    state.hold = true;
    const key = await talk(null, { wait: false });
    const host = orch.claudeLive.get(key);
    host.setCrons(state.crons);
    host.stopCron('w1');
    host.push({}, { steer: true, text: say });
    host.noteMade(prompt);
    host.setCrons([{ ...state.crons[0], id: 'w2' }]);
    assert.deepEqual(host.left.map((c) => c.id), back ? ['w2'] : []);
  });
}

live('여러 되풀이를 멈춘 차례에 하나만 /loop 로 다시 켜면 그것만 남음', { crons: [LOOP, B] }, async ({ orch, state, talk }) => {
  state.hold = true;
  const key = await talk(null, { wait: false });
  const host = orch.claudeLive.get(key);
  host.setCrons(state.crons);
  host.stopCron('c1');
  host.stopCron('b1');
  host.push({}, { steer: true, text: `/loop 5m ${LOOP.prompt}` });
  for (const c of state.crons) host.noteMade(c.prompt);
  host.setCrons([{ ...LOOP, id: 'c2' }, { ...B, id: 'b2' }]);
  assert.deepEqual(host.left.map((c) => c.id), ['c2']);
});

// 그사이 다른 플랫폼에서 한 일에 다른 사람의 글이 있음 → 내 말은 열어 둔 세션이 아니라 한 번 실행으로 돎
const others = (orch) => orch.workspaces.journal(1, { kind: 'turn', platform: 'codex', request: '맡긴 일', foreign: 'members', summary: '고쳤어요', files: [] });

live('채널 보내기: 보내지 못하면 되풀이는 그대로이고, 그 말이 실제로 돌 때만 멈춤(Mac·폰 같은 길)', { desk: true, crons: [LOOP] }, async ({ orch, openDesk }) => {
  await openDesk();
  await orch.chat(1, '반복해 줘');
  others(orch);
  const ready = orch.notReadyWhy.bind(orch);
  orch.notReadyWhy = () => ({ why: '준비 안 됨' });
  await assert.rejects(orch.chatAsked(1, counted(true), () => orch.chat(1, '이어서')));
  assert.equal(orch.claudeLive.repeats(1), 1);
  orch.notReadyWhy = ready;
  assert.equal(await orch.chatAsked(1, counted(false), () => assert.fail('취소하면 보내지 않음')), false);
  await assert.rejects(orch.chatAsked(1, null, () => assert.fail('물을 수 없으면 보내지 않음')), { code: 'repeats_left' });
  // 받아 준 뒤 서버에 닿지 못해 실패하면 하나도 잃지 않음
  const api = orch.conn.api;
  orch.conn.api = async () => { throw new Error('offline'); };
  assert.equal(await orch.chatAsked(1, counted(true), (stop) => { orch.chat(1, '이어서', null, null, [], '', null, '', null, '', stop); }), true);
  await tick(60);
  orch.conn.api = api;
  assert.equal(orch.claudeLive.repeats(1), 1);
  assert.equal(await orch.chatAsked(1, counted(true), (stop) => { orch.askFromPhone(1, '이어서', () => null, '', stop); }), true);
  for (let i = 0; i < 100 && orch.claudeLive.repeats(1); i += 1) await tick();
  assert.equal(orch.claudeLive.repeats(1), 0);
});

live('묻고 답하는 사이 되풀이가 늘었는데 다시 묻지도 글을 돌려놓지도 못하면, 말한 수보다 많이 멈추지 않고 까닭을 남김', { desk: true, crons: [LOOP] }, async ({ orch, logs, made, openDesk }) => {
  await openDesk();
  await orch.chat(1, '반복해 줘');
  others(orch);
  const ran = made.length;
  await orch.chatAsked(1, async (n, o) => !o?.again, (stop) => { orch.claudeLive.get(1).setCrons([LOOP, B]); orch.chat(1, '이어서', null, null, [], '', null, '', null, '', stop); });
  for (let i = 0; i < 100 && !/되풀이 2개가 남아 있어요/.test(JSON.stringify(logs)); i += 1) await tick();
  assert.match(JSON.stringify(logs), /되풀이 2개가 남아 있어요/);
  assert.deepEqual([orch.claudeLive.repeats(1), made.length], [2, ran]);
});

/** 앞의 일이 도는 동안 말을 줄에 세우고, 그사이 되풀이를 crons 로 바꾼 뒤 앞의 일을 끝냄 */
async function queued(s, ask, crons) {
  const { orch } = s;
  await s.openDesk();
  await orch.chat(1, '반복해 줘');
  others(orch);
  const dir = mkdtempSync(join(tmpdir(), 'repeats-keep-'));
  orch.queueKeep = new QueueKeep({ dir: () => dir, seal: (b) => b, open: (b) => b });
  orch.queueKeep.load();
  s.kept = 0;
  orch.on('queueKept', () => { s.kept += 1; });
  let free;
  const job = orch.enqueue(1, '앞 일', () => new Promise((r) => { free = r; }), { private: true, long: true });
  await tick();
  let mine;
  await orch.chatAsked(1, ask, (stop) => { mine = orch.chat(1, '이어서', null, null, [], '', null, '', null, '', stop); mine.catch(() => {}); });
  orch.claudeLive.get(1).setCrons(crons);
  s.logs.length = 0;
  free();
  await job;
  await mine.catch(() => {});
  s.said = s.logs.filter(([, e]) => ['me', 'failed'].includes(e.type)).map(([, e]) => e.type);
  s.back = orch.queueKeep.take().map((x) => x.text);
}

live('줄에서 기다리는 사이 되풀이가 늘었으면 새 수로 다시 묻고, 계속하면 그 말이 돎', { desk: true, crons: [LOOP] }, async (s) => {
  const ask = counted(true);
  await queued(s, ask, [LOOP, B]);
  assert.deepEqual([ask.seen, s.orch.claudeLive.repeats(1), s.said, s.back, s.kept], [[1, 2], 0, ['me'], [], 0]);
});

live('물을 때는 없던 되풀이가 줄에서 기다리는 사이 생겨도 다시 물음', { desk: true, crons: [] }, async (s) => {
  const ask = counted(true);
  await queued(s, ask, [LOOP]);
  assert.deepEqual([ask.seen, s.orch.claudeLive.repeats(1), s.said], [[1], 0, ['me']]);
});

live('다시 물었는데 하지 않거나 물을 창이 없으면, 실패로 적지 않고 쓰던 글을 입력칸으로 돌려놓음', { desk: true, crons: [LOOP] }, async (s) => {
  const more = [];
  await queued(s, async (n, o) => { more.push(!!o?.again); return !o?.again; }, [LOOP, B]);
  assert.deepEqual([more, s.orch.claudeLive.repeats(1), s.said, s.back, s.kept, s.orch.running.has(1)], [[false, true], 2, [], ['이어서'], 1, false]);
});

live('다시 묻는 사이 [중지]하면 창이 닫히고 글이 입력칸으로 돌아옴', { desk: true, crons: [LOOP] }, async (s) => {
  await queued(s, (n, o) => (o?.again ? new Promise((r) => { o.signal.addEventListener('abort', () => r(false)); setTimeout(() => s.orch.cancel(1), 20); }) : true), [LOOP, B]);
  assert.deepEqual([s.orch.claudeLive.repeats(1), s.said, s.back], [2, [], ['이어서']]);
});

live('폰이 보낸 말은 그 자리에서 물을 수 없어 까닭을 남기고(폰의 [다시 시도]가 새 수로 물음), 되풀이는 그대로', { desk: true, crons: [LOOP] }, async (s) => {
  await queued(s, async (n) => { if (n > 1) throw repeatsLeft(n); return true; }, [LOOP, B]);
  assert.deepEqual([s.orch.claudeLive.repeats(1), s.said, s.back], [2, ['me', 'failed'], []]);
});

test('Mac 의 채널 보내기: 붙인 파일이 사라졌으면 되풀이를 묻기 전에 알림', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const send = main.slice(main.indexOf("handle('ai:chat'")).split('\n});')[0];
  const gone = send.indexOf("t('chat.attachUi.postUnavailable')");
  assert.ok(gone > 0 && gone < send.indexOf('orchestrator.chatAsked('));
});

test('폰의 채널 보내기: 준비와 받아 둔 파일을 먼저 보고, 막히면 되풀이를 묻지도 멈추지도 않음', () => {
  const staged = new Map([['a', { roomId: 1 }]]);
  let ok = true;
  const files = remoteRoomFiles({ files: { staged }, ready: () => { if (!ok) throw Object.assign(new Error('x'), { code: 'no_workspace' }); }, ask: () => true, image: () => [] });
  files.roomAskReady(1, ['a']);
  assert.throws(() => files.roomAskReady(1, ['a', 'b']), { code: 'bad_request' });
  assert.throws(() => files.roomAskReady(2, ['a']), { code: 'bad_request' });
  ok = false;
  assert.throws(() => files.roomAskReady(1, ['a']), { code: 'no_workspace' });
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const phone = main.slice(main.indexOf('async function remoteRoomAsk(')).split('\n}\n')[0];
  assert.ok(phone.indexOf('roomAskReady(') > 0 && phone.indexOf('roomAskReady(') < phone.indexOf('chatAsked('));
});

live('범위로 보관: 메인이 센 수를 화면이 미리 받아, 불러오지 않은 줄의 되풀이까지 한 번에 말함', { crons: [LOOP, B] }, async ({ orch, talk }) => {
  const keys = [await talk(), await talk()];
  orch.solo.allRows = async () => keys.map((key) => ({ key, ai: 'claude', archived: false }));
  const n = await orch.solo.scopeRepeats('archive', {});
  assert.equal(n, 4);
  assert.match(manageAsk('archive', [{ key: keys[0], ai: 'claude' }], { stops: { repeats: n } }), /되풀이 4개가 멈춰요\./);
  const ask = counted(false);
  assert.equal((await orch.solo.manageScope('archive', {}, { confirmRepeats: askedRepeats(n, ask) })).ok, 2);
  assert.deepEqual(ask.seen, []);
});

live('넘겨받은 요청: 되풀이를 멈추면 그 줄의 까닭도 사라지고, 앱을 다시 켜 남은 것이 없을 때도 보이지 않음', {}, async ({ orch, disk, logs }) => {
  await orch.chat(1, '반복해 줘');
  const row = disk.logs.appendLog(1, { type: 'me', text: '요청', handoff: { title: '요청', state: 'queued' }, handoffEntry: {} });
  const shown = () => orch.shellAttachmentLog(1).find((x) => x.id === row.id).handoff.byRepeats;
  orch.markHandoffRow(1, row.id, 'gate', { byRepeats: true });
  assert.equal(shown(), true);
  logs.length = 0;
  await orch.stopTask(1, 'c1');
  assert.deepEqual(logs.filter(([, e]) => e.id === row.id).map(([, e]) => [e.handoff.state, !!e.handoff.byRepeats]), [['gate', false]]);
  disk.logs.updateLog(1, row.id, { handoff: { title: '요청', state: 'gate', byRepeats: true } });
  assert.equal(!!shown(), false);
});

test('화면이 아는 되풀이 수: 진행 상태의 작업판에서 되풀이만 셈', () => {
  assert.equal(repeatsOn({ extra: { tasks: [{ id: 'a', kind: 'repeat' }, { id: 'b', kind: 'shell' }, { id: 'c', kind: 'repeat' }] } }), 2);
  assert.deepEqual([repeatsOn(null), repeatsOn({ extra: {} })], [0, 0]);
});

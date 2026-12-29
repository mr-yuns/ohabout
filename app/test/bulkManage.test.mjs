// 홈 세션 일괄 보관·삭제의 동시 처리(soloRunner.manage): 처리 풀, 진행 집계, 중지, 대상 잠금과 풀기, 같은 세션 두 번 처리 막기,
// 끄기 확인(busyRooms·stopForQuit)과 화면의 진행 줄 글. 세션은 모두 지어낸 것이고 플랫폼 호출은 가짜입니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';
import { eachLimit } from '../electron/limits.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { soloKey } from '../electron/soloScope.mjs';
import { MANAGE_CONCURRENCY } from '../electron/soloRunner.mjs';
import { busyQuitText } from '../electron/dialogText.mjs';
import { manageStripText, mergeManage } from '../src/lib/manageJob.js';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const C = (n) => `${String(n).padStart(8, '0')}-1111-4000-8000-000000000000`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('처리 풀: 동시에 limit 개까지, 같은 항목을 두 번 꺼내지 않고, 멈추면 더 꺼내지 않고 시작한 것은 끝까지', async () => {
  let active = 0;
  let peak = 0;
  const seen = [];
  const n = await eachLimit(Array.from({ length: 50 }, (_, i) => i), 8, async (x) => {
    active += 1;
    peak = Math.max(peak, active);
    seen.push(x);
    await sleep(x % 3);
    active -= 1;
  });
  assert.equal(n, 50);
  assert.equal(peak, 8);
  assert.deepEqual([...seen].sort((a, b) => a - b), Array.from({ length: 50 }, (_, i) => i));
  // 멈춤: 멈춘 뒤에는 새로 꺼내지 않고, 이미 시작한 것은 끝난 뒤에 돌아옴
  let stop = false;
  const finished = [];
  const started = await eachLimit(Array.from({ length: 100 }, (_, i) => i), 4, async (x) => {
    if (x === 5) stop = true;
    await sleep(5);
    finished.push(x);
  }, { stop: () => stop });
  assert.ok(started >= 6 && started <= 9, `시작 ${started}`);
  assert.equal(finished.length, started, '시작한 것은 모두 끝난 뒤 돌아옴');
  // 항목이 없거나 limit 이 이상해도 돎
  assert.equal(await eachLimit([], 8, async () => {}), 0);
  assert.equal(await eachLimit([1, 2], 0, async () => {}), 2);
  // fn 이 던지면 더 꺼내지 않고 시작한 것이 끝난 뒤 던짐
  const ran = [];
  await assert.rejects(eachLimit([1, 2, 3, 4, 5, 6], 2, async (x) => { ran.push(x); await sleep(2); if (x === 2) throw new Error('깨짐'); }), /깨짐/);
  assert.ok(ran.length < 6);
});

async function startSolo({ claude = [], codex = [], room = {}, confirm = async () => ({ ok: true }) } = {}) {
  const me = { id: 1, name: '윤시험', email: 'me@test.local' };
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-bulk-')));
  const work = join(home, 'work', 'shop');
  mkdirSync(work, { recursive: true });
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'claude' }], flow: false, title: '주문 취소 개선' });
  const disk = fakeDisk({ room });
  disk.store.rooms = () => [[1, disk.store.room(1)]];
  const store = new SoloStore(join(home, 'solo-meta'));
  store.setScope('http://test.local', me.id);
  const calls = [];
  const gone = new Set();
  const gates = new Map(); // 세션 번호 → 열기 전까지 그 호출을 붙들어 둠
  const hold = async (id) => { if (gates.has(id)) await gates.get(id).promise; };
  const api = {
    listClaude: async () => claude.filter((id) => !gone.has(id)).map((id, i) => ({ sessionId: id, summary: `세션 ${id.slice(0, 8)}`, cwd: work, lastModified: i + 1 })),
    claudeInfo: async () => null, claudeMessages: async () => [], claudeElsewhere: async () => [],
    listCodex: async () => codex.filter((id) => !gone.has(id)).map((id) => ({ id, name: id, cwd: work, updatedAt: 1 })), listCodexArchived: async () => [],
    codexThread: async () => null, codexTurns: async () => ({ turns: [], cursor: null }),
    codexArchive: async (id) => { calls.push(['codexArchive', id]); await hold(id); }, codexUnarchive: async (id) => { calls.push(['codexUnarchive', id]); },
    codexDelete: async (id) => { calls.push(['codexDelete', id]); await hold(id); gone.add(id); },
    claudeDelete: async (id, cwd, opts) => { calls.push(['claudeDelete', id, !!opts?.batch]); await hold(id); gone.add(id); },
  };
  const orch = new Orchestrator({
    connection: server.connect(me), askApproval: async () => 'deny', deviceId: 'd1', liveDelay: 5, stuckGraceMs: 80, undoDir: join(home, 'undo'),
    deps: { codexOwn: async () => '', store: disk.store, logs: disk.logs, runners: { claude: async (a) => ({ text: '답', sessionId: a.sessionId, parts: [] }), codex: async () => ({ text: '' }) }, sessionApi: {}, solo: { store, api, home, confirm, roomTitle: () => '주문 취소 개선', dataDir: join(home, 'data') } },
  });
  orch.setUser(me);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true } });
  await orch.solo.list();
  store.markFolderOk(work);
  const gate = (id) => { let open; const promise = new Promise((r) => { open = r; }); gates.set(id, { promise, open }); return () => open(); };
  return { orch, solo: orch.solo, store, calls, gone, gate, work };
}

test('동시 처리: 대상은 시작할 때 모두 잠그고 하나를 끝내면 풂, 대상이 아닌 세션은 그동안에도 보냄, 채널 세션은 잠그지 않음', async () => {
  const ids = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(C);
  const other = C(99);
  const bound = C(50);
  const t = await startSolo({ claude: [...ids, other, bound], room: { claudeSessionId: bound } });
  const opens = ids.slice(0, 3).map((id) => t.gate(id));
  const progress = [];
  const job = t.solo.manage('delete', [...ids, bound].map((id) => soloKey('claude', id)), { concurrency: 3, onProgress: (p) => progress.push(p.done) });
  await until(() => t.calls.length === 3, '세 개가 동시에 시작');
  // 처리 전인 대상도 잠겨 있음(보내기 막힘). 대상이 아닌 세션과 채널에 묶인 세션은 잠기지 않음
  assert.ok(t.orch.managing.has(`claude:${ids[9]}`));
  await assert.rejects(t.solo.prepare(soloKey('claude', ids[9])), /보관하거나 삭제하는 중이에요/);
  assert.equal(t.orch.managing.has(`claude:${bound}`), false, '채널의 내 AI 를 막지 않음');
  const c = await t.solo.prepare(soloKey('claude', other));
  await t.solo.chat(c, '다른 세션은 그대로 씀');
  assert.ok(t.solo.log(soloKey('claude', other)).some((e) => e.type === 'ai'));
  // 진행 상태(화면·끄기 확인)
  assert.deepEqual(t.solo.jobState(), { action: 'delete', done: t.solo.job.done, total: 11, stopping: false });
  assert.equal(t.orch.busyRooms().find((b) => b.manage)?.manage.total, 11);
  for (const o of opens) o();
  const r = await job;
  assert.deepEqual([r.ok, r.skipped.channel, r.failed, r.done, r.stopped], [10, 1, 0, 11, false]);
  assert.equal(progress.length, 12, '시작(0)과 하나마다');
  assert.deepEqual([...progress].sort((a, b) => a - b), progress, '진행은 하나씩 늘어남');
  assert.equal(t.orch.managing.size, 0, '모두 풂');
  assert.equal(t.solo.job, null);
  assert.equal(t.solo.jobState(), null);
  assert.ok(t.calls.every((x) => x[0] !== 'claudeDelete' || x[2] === true), 'Claude 삭제는 함께 쓰는 batch 를 받음');
  assert.equal(new Set(t.calls.map((x) => x[1])).size, t.calls.length, '같은 세션을 두 번 지우지 않음');
});

test('중지: 시작한 것만 끝내고 더 꺼내지 않으며, 남은 대상의 잠금을 풀고 결과는 거기까지. 같은 세션을 가리키는 두 줄은 한 번만', async () => {
  const ids = Array.from({ length: 30 }, (_, i) => C(i + 1));
  const t = await startSolo({ codex: ids });
  const open = ids.slice(0, 4).map((id) => t.gate(id));
  const keys = ids.map((id) => soloKey('codex', id));
  const job = t.solo.manage('archive', [...keys, keys[0]], { concurrency: 4 }); // 같은 키는 하나로 합침
  await until(() => t.calls.length === 4, '네 개 시작');
  assert.equal(t.solo.stopJob(), true);
  assert.equal(t.solo.jobState().stopping, true);
  for (const o of open) o();
  const r = await job;
  assert.deepEqual([r.done, r.ok, r.stopped, r.total], [4, 4, true, 30]);
  assert.equal(t.calls.length, 4, '멈춘 뒤 새로 시작하지 않음');
  assert.equal(t.orch.managing.size, 0, '남은 대상의 잠금도 풂');
  await t.solo.prepare(soloKey('codex', ids[20])); // 남은 세션은 바로 다시 씀
  assert.equal(t.solo.stopJob(), false, '멈출 것이 없음');
  // ohabout 이 아는 이름(새로 만든 줄)과 플랫폼 목록 줄이 같은 세션을 가리켜도 한 번만 처리(플랫폼 줄은 "다른 줄로 열려 있음"으로 처리하지 않음)
  const fresh = await t.solo.create('codex', t.work);
  t.store.put(fresh, { sessionId: ids[29], fresh: undefined });
  const before = t.calls.length;
  const again = await t.solo.manage('archive', [fresh, soloKey('codex', ids[29])], { concurrency: 2 });
  assert.equal(t.calls.length - before, 1);
  assert.deepEqual([again.ok, again.failed], [1, 1]);
  // ohabout 이 아는 이름 둘이 같은 세션을 가리키면(동시에 처리해도) 한 번만 하고 나머지는 건너뜀
  const [k1, k2] = [await t.solo.create('codex', t.work), await t.solo.create('codex', t.work)];
  for (const k of [k1, k2]) t.store.put(k, { sessionId: ids[28], fresh: undefined });
  const before2 = t.calls.length;
  const twice = await t.solo.manage('archive', [k1, k2], { concurrency: 2 });
  assert.equal(t.calls.length - before2, 1);
  assert.deepEqual([twice.ok, twice.skipped.busy], [1, 1]);
  assert.equal(t.orch.managing.size, 0);
});

test('도는 동안: 두 번째 일괄 처리는 막고, 목록은 디스크를 다시 읽지 않고 처리한 것을 뺀 목록을 줌. 앱을 끄며 멈추면(stopForQuit) 기다렸다가 끝냄', async () => {
  const ids = Array.from({ length: 6 }, (_, i) => C(i + 1));
  const t = await startSolo({ claude: ids });
  const opens = ids.slice(0, 2).map((id) => t.gate(id));
  let reads = 0;
  const list = t.solo.source.api.listClaude;
  t.solo.source.api.listClaude = async (o) => { reads += 1; return list(o); };
  const job = t.solo.manage('delete', ids.map((id) => soloKey('claude', id)), { concurrency: 2 });
  await until(() => t.calls.length === 2, '시작');
  await assert.rejects(t.solo.manage('archive', [soloKey('claude', ids[5])]), /정리하는 중이에요/);
  const before = reads;
  assert.equal((await t.solo.list()).rows.length, 6);
  t.solo.source.forget('claude', ids[5]); // 처리한 것처럼(삭제가 하는 것)
  assert.equal((await t.solo.list()).rows.length, 5, '처리한 것은 목록에서 빠짐');
  assert.equal(reads, before, '도는 동안에는 다시 읽지 않음');
  // 끄기 확인: 일괄 처리도 "일하는 중"으로 보이고, 멈추고 끄면 시작한 것이 끝날 때까지 기다림
  const busy = t.orch.busyRooms();
  assert.equal(busy.length, 1);
  const text = busyQuitText(busy, 'quit');
  assert.equal(text.message, '작업을 삭제하는 중이에요. 앱을 끌까요?');
  assert.match(text.detail, /• 작업 삭제: \d\/6개/);
  // "끝나면 종료": 그때의 일괄 처리가 끝날 때까지 기다림
  let idle = false;
  const waiting = t.orch.whenIdle(busy, { poll: 5 }).then(() => { idle = true; });
  await sleep(20);
  assert.equal(idle, false);
  let quitDone = false;
  const quit = t.orch.stopForQuit(2000).then(() => { quitDone = true; });
  await sleep(20);
  assert.equal(quitDone, false, '시작한 삭제가 끝나기를 기다림');
  for (const o of opens) o();
  await quit;
  await waiting;
  const r = await job;
  assert.equal(r.stopped, true);
  assert.equal(t.orch.managing.size, 0);
  assert.deepEqual(t.orch.busyRooms(), []);
});

test('끄기 확인 글: 내 AI 일과 일괄 처리가 함께면 AI 일로 묻고 처리 줄을 덧붙임', () => {
  const both = busyQuitText([{ roomId: 1, title: '주문', running: '답 쓰는 중', edits: 0, queued: 0 }, { roomId: null, title: '', running: '', edits: 0, queued: 0, jobs: ['j'], manage: { action: 'archive', done: 1200, total: 5000 } }], 'update');
  assert.equal(both.message, '봇·에이전트가 1곳에서 일하는 중이에요. 업데이트할까요?');
  assert.match(both.detail, /• 주문: 답 쓰는 중\n• 작업 보관: 1,200\/5,000개/);
  assert.equal(both.waiting, '하던 일이 끝나면 업데이트해요.');
  const only = busyQuitText([{ roomId: null, title: '', running: '', edits: 0, queued: 0, jobs: ['j'], manage: { action: 'unarchive', done: 0, total: 3 } }], 'quit');
  assert.equal(only.message, '작업을 보관 해제하는 중이에요. 앱을 끌까요?');
  assert.equal(only.waiting, '작업 정리가 끝나면 앱을 꺼요.');
});

test('진행 줄 글과 진행 알림 합치기(화면)', () => {
  assert.equal(manageStripText({ action: 'delete', done: 1234, total: 5000 }), '작업 삭제하는 중 1,234/5,000');
  assert.equal(manageStripText({ action: 'archive', done: 3, total: 9, stopping: true }), '작업 보관 멈추는 중 3/9');
  assert.equal(manageStripText(null), '');
  assert.deepEqual(mergeManage(null, { action: 'delete', done: 1, total: 2, stopping: false }), { action: 'delete', done: 1, total: 2, stopping: false });
  assert.deepEqual(mergeManage({ action: 'delete', done: 1, total: 2 }, { done: 2 }), { action: 'delete', done: 2, total: 2 });
  assert.equal(mergeManage({ action: 'delete' }, { end: true }), null);
  assert.equal(MANAGE_CONCURRENCY, 8);
});

test('삭제됐거나 나간 채널에 남은 세션은 묶인 것으로 보지 않음: 방 목록을 받은 뒤에는 홈에서 보관·삭제할 수 있음', async () => {
  const bound = C(70);
  const t = await startSolo({ claude: [bound], room: { claudeSessionId: bound } });
  // 방 목록을 아직 받지 못했으면 묶인 것으로 봄(안전한 쪽)
  assert.ok(t.solo.channels().has(`claude:${bound}`));
  t.solo.setJoined([1]);
  assert.ok(t.solo.channels().has(`claude:${bound}`), '참여 중인 채널은 그대로 묶임');
  t.solo.setJoined([2, 3]);
  assert.equal(t.solo.channels().has(`claude:${bound}`), false, '목록에 없는 채널(삭제됨·나감)은 풀림');
  const r = await t.solo.manage('archive', [soloKey('claude', bound)]);
  assert.deepEqual([r.ok, r.skipped.channel], [1, 0]);
  // 로그아웃하면 다시 모름(묶인 것으로 봄)
  t.solo.stop();
  assert.ok(t.solo.channels().has(`claude:${bound}`));
});

test('채널 작업 공간에서 쓰는 작업의 고정과 보관: 고정은 다른 작업과 같고, 보관은 에이전트 목록에서만 치우고 채널은 그대로, 삭제는 건너뜀(2026-12-29 소유자 요청)', async () => {
  const [a, b, free] = [C(80), C(81), C(82)];
  const t = await startSolo({ claude: [a], codex: [b, free], room: { claudeSessionId: a, codexThreadId: b } });
  const keys = [soloKey('claude', a), soloKey('codex', b)];
  assert.ok(t.solo.channels().has(`claude:${a}`) && t.solo.channels().has(`codex:${b}`));
  const stopped = [];
  t.solo.stopWork = async (key) => { stopped.push(key); return true; };
  t.orch.inUse.set(`claude:${a}`, 1); // 채널이 지금 일하는 중
  const seen = async () => Object.fromEntries((await t.solo.list({ force: true })).rows.map((r) => [r.id, [!!r.archived, r.channel?.roomId]]));
  for (const key of keys) await t.solo.pin(key, true);
  assert.deepEqual((await t.solo.list({ force: true })).rows.filter((r) => r.pinned).map((r) => [r.key, r.channel.roomId]).sort(), keys.map((k) => [k, 1]).sort(), '고정한 것이 목록에 그대로');
  const put = await t.solo.manage('archive', keys);
  assert.deepEqual([put.ok, put.skipped.channel, put.failed, put.keys], [2, 0, 0, keys]);
  assert.deepEqual(await seen(), { [a]: [true, 1], [b]: [true, 1], [free]: [false, undefined] });
  assert.deepEqual([t.calls, stopped, t.orch.inUse.has(`claude:${a}`), t.orch.managing.size], [[], [], true, 0], 'Codex 보관으로 옮기지 않아 채널이 이어 갈 수 있고, 하던 일도 멈추지 않음');
  const back = await t.solo.manage('unarchive', keys);
  assert.equal(back.ok, 2);
  assert.deepEqual(await seen(), { [a]: [false, 1], [b]: [false, 1], [free]: [false, undefined] });
  assert.deepEqual(t.calls, []);
  // 범위로 보관해도 같음, 삭제는 전처럼 건너뜀
  assert.deepEqual([(await t.solo.manageScope('archive', {})).ok, t.calls], [3, [['codexArchive', free]]]);
  assert.deepEqual([(await t.solo.manage('delete', keys)).skipped.channel, t.calls.length], [2, 1]);
  // 채널에서 풀린 뒤 꺼내도 여기서만 치웠던 것은 Codex 에 부탁하지 않음
  t.solo.setJoined([2]);
  t.orch.inUse.clear();
  assert.equal((await t.solo.manage('unarchive', [keys[1]])).ok, 1);
  assert.deepEqual([(await seen())[b], t.calls.length], [[false, undefined], 1]);
});

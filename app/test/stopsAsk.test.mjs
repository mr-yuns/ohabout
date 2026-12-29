// 백그라운드 작업·되풀이가 끊기는 일(새 작업 시작·플랫폼 바꾸기·연결 끊기·끄기·작업 삭제)이 말없이 지나가지 않는지, 끊기는 것이 없으면 묻지 않는지.
// 실물 조정부에 가짜 Claude(loopHarness)와 지어낸 Codex 명령·ACP 뒷일을 붙여요. 실제 AI 를 부르지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { askedRepeats, busyQuitText, quitAskText, repeatsStopText } from '../electron/dialogText.mjs';
import { repeatsLeft } from '../electron/orchestrator.mjs';
import { clearedConsents } from '../electron/sendConsent.mjs';
import { setLocale } from '../core/i18n/index.mjs';
import { LOOP, startLoop } from './support/loopHarness.mjs';
import { loadMac, mac } from './support/macScreen.mjs';

const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
const mods = await loadMac({ ExitConfirm: 'src/components/ExitConfirm.jsx#ExitConfirm', useWorkspaceSwitch: 'src/components/WorkspacePlatform.jsx#useWorkspaceSwitch' });
const live = (name, fn, opts) => test(name, async () => { const s = startLoop({ desk: true, ...opts }); try { await fn(s); } finally { s.done(); } });
const asker = (yes) => { const seen = []; return Object.assign(async (n, opts) => { seen.push([opts?.jobs || 0, n]); return yes; }, { seen }); };
const command = (id, turn = 'old') => ({ id, kind: 'terminal', title: 'npm run dev', state: 'running', turn });
/** 1번 채널의 Codex 가 답을 마친 뒤에도 도는 명령 하나 */
const codexCommand = (orch, scope = 1) => {
  orch.termBoards.set(scope, [command('c1')]);
  orch.termRuns = new Map([['c1', { item: 'i1', turn: 'old' }]]);
};
const acpLeft = (orch, key, left, agent = 'cursor') => { const closed = []; orch.runners.acpOpen = () => (closed.includes(key) ? [] : [[key, agent, true, left]]); orch.runners.acpClose = (k) => closed.push(k); return closed; };

live('새 작업 시작: Claude 의 백그라운드 작업과 되풀이를 한 번에 묻고, 취소하면 그대로, 창이 말한 수 안이면 다시 묻지 않음', async ({ orch, openDesk, made }) => {
  await openDesk();
  await orch.chat(1, '반복해 줘');
  orch.claudeLive.get(1).setTasks([{ id: 't', kind: 'shell' }]);
  orch.claudeLive.get(1).board = [{ id: 't', kind: 'shell', state: 'running' }];
  const no = asker(false);
  assert.equal(await orch.startNewSession(1, 'claude', no), false);
  assert.deepEqual([no.seen, made[0].closed, orch.claudeLive.repeats(1)], [[[1, 1]], false, 1]);
  await assert.rejects(orch.startNewSession(1, 'claude'), (e) => e.code === 'repeats_left' && e.params.jobs === 1 && e.params.n === 1 && /백그라운드 작업 1개와 되풀이 1개가 남아 있어요/.test(e.message));
  // 되풀이만 말한 창이었으면 백그라운드 작업은 새로 물음
  assert.equal(await orch.startNewSession(1, 'claude', askedRepeats(1, no)), false);
  assert.equal(await orch.startNewSession(1, 'claude', askedRepeats({ jobs: 0, repeats: 1 }, no)), false);
  assert.equal(no.seen.length, 3);
  assert.equal(await orch.startNewSession(1, 'claude', askedRepeats({ jobs: 1, repeats: 1 }, no)), true);
  assert.deepEqual([no.seen.length, made[0].closed], [3, true]);
  assert.equal(await orch.startNewSession(1, 'claude', no), true, '끊기는 것이 없으면 묻지 않음');
  assert.equal(no.seen.length, 3);
}, { crons: [LOOP] });

live('보내는 자료를 모두 철회하기 전에 셈: 닫히는 범위에 남은 것은 어느 플랫폼의 것이든, 닫히지 않는 곳의 것은 세지 않음', async ({ orch, openDesk }) => {
  await openDesk();
  const cleared = async (rooms) => clearedConsents({}, rooms()); // 허용한 적이 없음
  assert.deepEqual(await orch.consentStops(cleared), { work: 0, jobs: 0, repeats: 0 });
  codexCommand(orch);
  assert.deepEqual(await orch.consentStops(cleared), { work: 0, jobs: 0, repeats: 0 }, '보내지 않는 명령 하나만 남은 채널은 철회가 닫지 않음');
  acpLeft(orch, 'room:1', { jobs: 2, repeats: 1 });
  orch.running.set(2, {}); // 보내는 중으로 적지 않은 일
  assert.deepEqual(await orch.consentStops(cleared), { work: 0, jobs: 3, repeats: 1 });
  orch.running.delete(2);
}, { crons: [] });

live('새 작업 시작: Codex 의 명령과 ACP 의 뒷일도 같은 물음, 다른 플랫폼의 것은 말하지 않음', async ({ orch, openDesk }) => {
  await openDesk();
  const no = asker(false);
  codexCommand(orch);
  assert.equal(await orch.startNewSession(1, 'codex', no), false);
  const closed = acpLeft(orch, 'room:1', { jobs: 2, repeats: 1 });
  assert.equal(await orch.startNewSession(1, 'cursor', no), false);
  assert.deepEqual([no.seen, closed], [[[1, 0], [2, 1]], []]);
  assert.equal(await orch.startNewSession(1, 'claude', no), true);
  assert.equal(no.seen.length, 2);
  const yes = asker(true);
  assert.equal(await orch.startNewSession(1, 'cursor', yes), true);
  assert.deepEqual([yes.seen, closed], [[[2, 1]], ['room:1']]);
}, { crons: [] });

live('플랫폼 바꾸기: 어느 플랫폼의 것이든 끊기는 백그라운드 작업을 먼저 묻고, 말할 줄 모르는 옛 폰에는 되풀이만 물음', async ({ orch, openDesk }) => {
  await openDesk();
  const no = asker(false);
  codexCommand(orch);
  acpLeft(orch, 'room:1', { jobs: 1, repeats: 0 });
  const r = await orch.wsSetPlatform(1, 'codex', { confirmRepeats: no });
  assert.deepEqual([r.cancelled, no.seen, orch.workspaceAi(1)], [true, [[2, 0]], 'claude']);
  await assert.rejects(orch.wsSetPlatform(1, 'codex'), { code: 'repeats_left', params: { n: 0, jobs: 2 } });
  assert.equal((await orch.wsSetPlatform(1, 'codex', { jobs: false })).changed, true);
}, { crons: [] });

live('끄기·로그아웃·계정 바꾸기 앞의 목록: Codex 의 명령이나 ACP 의 뒷일만 남아도 들어가고, 도는 차례의 것은 따로 세지 않음', async ({ orch, openDesk }) => {
  await openDesk();
  assert.deepEqual(orch.busyRooms(), []);
  codexCommand(orch);
  assert.deepEqual(orch.busyRooms().map((r) => [r.roomId, r.tasks, r.jobs, r.quiet]), [[1, 1, [], true]]);
  acpLeft(orch, 'solo:cursor:h1', { jobs: 1, repeats: 1 });
  assert.deepEqual(orch.busyRooms().map((r) => [r.roomId, r.tasks, r.repeats]), [[1, 1, 0], ['solo:cursor:h1', 1, 1]]);
  assert.match(quitAskText(orch.busyRooms()).detail, /백그라운드/);
  assert.equal(busyQuitText(orch.busyRooms(), 'update').detail.split('•').length, 3);
  orch.codexApi.turns = () => ['old'];
  acpLeft(orch, 'room:1', { jobs: 3, repeats: 0 });
  orch.running.set(1, { id: 'j', label: '일' });
  assert.deepEqual(orch.busyRooms().map((r) => [r.roomId, r.tasks, r.quiet]), [[1, 0, undefined]]);
  orch.running.delete(1);
}, { crons: [] });

live('에이전트 연결 끊기: 그 플랫폼의 일이 끊길 때만 묻고, 취소하면 아무것도 바꾸지 않음', async ({ orch, openDesk }) => {
  await openDesk();
  codexCommand(orch);
  acpLeft(orch, 'solo:cursor:h1', { jobs: 1, repeats: 2 });
  assert.deepEqual(await Promise.all(['codex', 'cursor', 'kiro', 'claude'].map((ai) => orch.platformStops(ai))), [{ jobs: 1, repeats: 0 }, { jobs: 1, repeats: 2 }, { jobs: 0, repeats: 0 }, { jobs: 0, repeats: 0 }]);
  const done = [], asked = [];
  let answer = false;
  const fake = { platformStops: (ai) => orch.platformStops(ai), epoch: 1, disconnectPlatform: (ai) => done.push(ai), solo: {}, emit() {}, defaultAgentChanged: async () => {}, platformWorks: (ai) => orch.platformWorks(ai) };
  const deps = { needUser() {}, LOCAL_AGENTS: ['claude', 'codex', 'cursor', 'kiro'], localError: (m) => new Error(m), t: (k) => k, orchestrator: fake, platformName: (id) => id, confirmStops: () => async (n, { jobs }) => { asked.push([jobs, n]); if (answer === 'switched') { fake.epoch += 1; return true; } return answer; },
    store: { scopedPrefs: () => ({ localAgents: ['codex'] }), setScopedPrefs: () => done.push('prefs') }, localAgentIds: (x) => x, svcRunner: { disconnect() {}, worksOn: () => false }, askRuns: new Map(), codexToolList: { forget() {} }, acpPool: { closeAgent() {} }, checkAi: async () => {}, send() {}, prefsNow: () => ({}) };
  let run;
  new Function('handle', ...Object.keys(deps), `${main.slice(main.indexOf('const askingNow'), main.indexOf('// 업데이트하기 전에'))}handle('ai:disconnectLocal'${main.split("handle('ai:disconnectLocal'")[1].split("\nhandle('ai:stop'")[0]}`)((_name, fn) => { run = fn; }, ...Object.values(deps));
  assert.equal(await run('codex'), false);
  answer = 'switched';
  assert.equal(await run('codex'), false, '묻는 사이 계정이 바뀌었으면 하지 않음');
  assert.deepEqual([asked, done], [[[1, 0], [1, 0]], []]);
  answer = true;
  assert.equal(await run('codex'), true);
  assert.equal(await run('kiro'), true);
  assert.deepEqual([asked.length, done], [3, ['prefs', 'codex', 'prefs', 'kiro']], '끊기는 것이 없으면 묻지 않음');
}, { crons: [] });

live('작업 삭제: ACP 의 뒷일이 남았으면 그것이 멈춘다고 말함', async ({ orch, store, allowed }) => {
  allowed.add('cursor');
  const key = await orch.solo.create('cursor', mkdtempSync(join(tmpdir(), 'stops-')));
  store.put(key, { sessionId: 'sess-1' });
  const asked = [];
  orch.solo.confirm = async ({ message }) => { asked.push(message); return { ok: false }; };
  assert.equal((await orch.solo.manage('delete', [key])).cancelled, true);
  acpLeft(orch, key, { jobs: 1, repeats: 0 });
  assert.equal((await orch.solo.manage('delete', [key])).cancelled, true);
  assert.doesNotMatch(asked[0], /멈/);
  assert.match(asked[1], /되돌릴 수 없어요\. 백그라운드 작업 1개가 멈춰요\.$/);
}, { crons: [] });

test('메인의 확인 창 글: 백그라운드 작업과 되풀이를 한 문장으로(ko·en), 폰이 물은 수보다 늘면 새 수로', async () => {
  assert.equal(repeatsStopText('start', { n: 2 }).message, '할 일을 시작할까요? 되풀이 2개가 멈춰요.');
  assert.equal(repeatsStopText('start', { jobs: 1 }).message, '할 일을 시작할까요? 백그라운드 작업 1개가 멈춰요.');
  assert.equal(repeatsStopText('start', { n: 2, jobs: 1 }).message, '할 일을 시작할까요? 백그라운드 작업 1개와 되풀이 2개가 멈춰요.');
  setLocale('en');
  try {
    assert.equal(repeatsStopText('start', { n: 1, jobs: 2 }).message, 'Start this to-do? 2 background tasks and 1 repeat will stop.');
    assert.equal(repeatsStopText('start', { n: 1 }).message, 'Start this to-do? 1 repeat will stop.');
  } finally { setLocale('ko'); }
  const phoneRepeats = new Function('repeatsLeft', `return ${main.match(/const phoneRepeats = (.+);/)[1]}`)(repeatsLeft);
  assert.equal(await phoneRepeats(0, 2)(0, { jobs: 2 }), true);
  await assert.rejects(phoneRepeats(0, 1)(0, { jobs: 2 }), { params: { n: 0, jobs: 2 } });
});

test('새 작업 시작 창: 그 플랫폼의 것만 세고, 말한 수를 시작할 때 함께 넘김', async (t) => {
  const asked = [], done = [];
  const v = await mac(t, mods, { room: { aiRoomStops: async (...a) => { asked.push(a); return { jobs: 1, repeats: 2 }; } } });
  await v.open(mods.ExitConfirm, { rooms: 7, ai: 'codex', title: 'Codex 새 작업을 시작할까요?', onClose() {}, onConfirm: async (stops) => { done.push(stops); } });
  await v.settle();
  assert.match(v.text(), /백그라운드 작업 1개와 되풀이 2개가 멈춰요\./);
  await v.run(() => new Promise((r) => { setTimeout(r, 450); }));
  await v.on(v.all('button').filter((b) => /시작/.test(b.textContent)).at(-1), 'onClick');
  assert.deepEqual([asked, done], [[[[7], 'codex']], [{ jobs: 1, repeats: 2 }]]);
  const panel = readFileSync(new URL('../src/components/WorkspacePanel.jsx', import.meta.url), 'utf8');
  assert.match(panel, /<ExitConfirm rooms=\{room\.id\} ai=\{wsAi\} title=\{t\('workspace\.panel\.askNew'/);
  assert.match(panel, /aiNewSession\(room\.id, wsAi, stops\)/);
});

for (const [what, stops] of [['끊기는 것을 다 센 뒤 말하고 그 수를 넘김', { jobs: 2, repeats: 0 }], ['끊기는 것이 없으면 말하지 않음', { jobs: 0, repeats: 0 }], ['셀 수 없어도 바꿀 수 있음', null]]) {
  test(`플랫폼 바꾸기 창: ${what}`, async (t) => {
    const sent = [];
    let give;
    const v = await mac(t, mods, { room: { aiTools: async () => ({}), wsTools: async () => ({}), aiRoomStops: () => new Promise((ok, no) => { give = () => (stops ? ok(stops) : no(new Error('x'))); }), wsSetPlatform: async (...a) => { sent.push(a); return {}; } } });
    const App = () => {
      const s = mods.useWorkspaceSwitch({ ws: { has: true, platform: 'claude', platforms: [{ id: 'claude', ok: true }, { id: 'codex', ok: true }] }, roomId: 1, onToast() {} });
      return v.h('div', null, v.h('button', { onClick: () => s.request('codex', true) }, '고르기'), s.dialog);
    };
    await v.open(App, {});
    await v.press('고르기');
    await v.settle();
    const go = () => v.all('button').find((b) => /Codex로 바꾸기/.test(b.textContent));
    assert.equal(v.propsOf(go()).disabled, true, '무엇이 멈추는지 말하기 전에는 바꾸지 않음');
    await v.run(give);
    await v.settle();
    assert.equal(/백그라운드 작업 2개가 멈춰요\./.test(v.text()), !!stops?.jobs);
    assert.equal(/멈춰요/.test(v.text()), !!stops?.jobs);
    await v.on(go(), 'onClick');
    assert.deepEqual(sent, [[1, 'codex', stops]]);
  });
}

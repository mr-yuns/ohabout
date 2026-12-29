// 끊기는 것을 말하는 확인 창의 마무리: 하려던 일이 제목과 단추에 드러나는지, 글이 바뀐 바로 뒤의 누름을 받지 않는지,
// 채널을 나눠 읽다 일부를 못 읽어도 적게 말하지 않는지, 끝난 Codex 명령을 멈췄다고 적지 않는지, 뒤에서 도는 일의 수가 자리마다 같은지. 실제 AI 를 부르지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as dialogs from '../electron/dialogText.mjs';
import { CodexCommands } from '../electron/ai/codexCommands.mjs';
import { slimRow } from '../electron/remoteAi.mjs';
import { setLocale } from '../core/i18n/index.mjs';
import * as exit from '../src/lib/roomExit.js';
import { statusView } from '../src/lib/aiTasks.js';
import { splitConfirmTitle } from '../src/lib/confirmText.js';
import { sessionStatus, stopsWork } from '../src/lib/soloList.js';
import { startLoop } from './support/loopHarness.mjs';
import { loadMac, mac } from './support/macScreen.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const main = read('../electron/main.mjs');
const mods = await loadMac({ ExitConfirm: 'src/components/ExitConfirm.jsx#ExitConfirm' });
const live = (name, fn) => test(name, async () => { const s = startLoop({ desk: true, crons: [] }); try { await fn(s); } finally { s.done(); } });
const command = (id) => ({ id, kind: 'terminal', title: `npm run ${id}`, state: 'running' });
const commands = (orch, scope, ...ids) => {
  orch.termBoards.set(scope, ids.map(command));
  orch.termRuns = new Map([...(orch.termRuns || []), ...ids.map((id) => [id, { item: `i-${id}`, turn: 'old', after: true }])]);
};
const acpLeft = (orch, key, left) => { orch.runners.acpOpen = () => [[key, 'cursor', true, left]]; orch.runners.acpClose = () => {}; };

test('멈춘다고 묻는 창마다 하려던 일이 제목이고, 단추는 그 일의 이름(ko·en)', () => {
  for (const [lang, stop, extra] of [['ko', /^백그라운드 작업 2개와 되풀이 1개가 멈춰요\.$/, /계속/], ['en', /^2 background tasks and 1 repeat will stop\.$/, /Continue\?|Stop and/]]) {
    setLocale(lang);
    try {
      for (const what of exit.STOP_ASKS) {
        const text = dialogs.repeatsStopText(what, { n: 1, jobs: 2, name: 'Codex', count: 3 }), { q, sub } = splitConfirmTitle(text.message);
        assert.match(q, /\?$/, `${lang} ${what}`);
        assert.match(sub, stop, `${lang} ${what}`);
        assert.ok(text.approve && !text.approve.includes('session.') && text.approve === text.buttons[0], what);
        if (!['materials', 'carry'].includes(what)) assert.doesNotMatch(`${q} ${text.approve}`, extra);
      }
    } finally { setLocale('ko'); }
  }
  assert.deepEqual(dialogs.repeatsStopText('disconnect', { n: 1, jobs: 2, name: 'Claude Code' }), { message: 'Claude Code 연결을 끊을까요? 백그라운드 작업 2개와 되풀이 1개가 멈춰요.', approve: '연결 끊기', danger: false, buttons: ['연결 끊기', '취소'] });
  assert.equal(dialogs.repeatsStopText('disconnect', { name: 'Codex', working: true }).message, 'Codex 연결을 끊을까요? 하던 일이 멈춰요.');
  assert.equal(dialogs.repeatsStopText('archive', { n: 2, count: 3 }).message, '작업 3개를 보관할까요? 되풀이 2개가 멈춰요.');
  assert.throws(() => dialogs.repeatsStopText('모르는 일', { n: 1 }));
});

test('묻는 자리가 모두 하려던 일을 대고, 폰은 되물을 수 있는 요청마다 하나씩 있음', async () => {
  const asks = [...main.matchAll(/(?:confirmStops|askSessionRepeats)\((?!what\)|sessionId, what)(.{0,110})/g)].map((m) => m[1]);
  const named = asks.flatMap((x) => (/offered/.test(x) ? [...x.matchAll(/[?:] '(\w+)'/g)] : [...x.matchAll(/'(\w+)'/g)].slice(0, 1)).map((m) => m[1]));
  assert.ok(asks.length >= 14 && named.length === asks.length + 1, asks.join(' | '));
  assert.deepEqual([...new Set(named)].sort(), [...exit.STOP_ASKS].sort(), '쓰는 것과 있는 것이 같음');
  assert.doesNotMatch(main, /[{,]\s*confirmRepeats\s*[},]/, '무엇을 하려던 것인지 없이 묻지 않음');
  const phone = read('../../mobile/src/bridge/remote.js'), map = phone.match(/STOPS_FOR = \{(.+)\};/)[1];
  const ops = [...map.matchAll(/'([\w.]+)': '(\w+)'/g)];
  assert.ok(ops.every(([, , what]) => exit.STOP_ASKS.includes(what)));
  for (const [, op] of phone.matchAll(/#(?:start|orAsk)\('([\w.]+)'/g)) assert.ok(ops.some(([, x]) => x === op), op);
});

live('에이전트 연결 끊기: 답하는 중이기만 해도 물으며 하던 일이 멈춘다고 말하고, 다른 플랫폼의 일이면 묻지 않음', async ({ orch, openDesk }) => {
  await openDesk();
  const asked = [], done = [], runs = new Map(), bots = new Set();
  const deps = { needUser() {}, LOCAL_AGENTS: ['claude', 'codex', 'cursor'], localError: (m) => new Error(m), t: (k) => k, orchestrator: { platformStops: (ai) => orch.platformStops(ai), platformWorks: (ai) => orch.platformWorks(ai), epoch: 1, disconnectPlatform: (ai) => done.push(ai), solo: {}, emit() {}, defaultAgentChanged: async () => {} },
    confirmStops: (what, more) => async (n, { jobs }) => { asked.push(dialogs.repeatsStopText(what, { ...more, n, jobs }).message); return true; }, platformName: (id) => ({ claude: 'Claude Code', codex: 'Codex', cursor: 'Cursor' })[id],
    store: { scopedPrefs: () => ({}), setScopedPrefs() {} }, localAgentIds: () => [], svcRunner: { disconnect() {}, worksOn: (id) => bots.has(id) }, askRuns: runs, codexToolList: { forget() {} }, acpPool: { closeAgent() {} }, checkAi: async () => {}, send() {}, prefsNow: () => ({}) };
  let run;
  new Function('handle', ...Object.keys(deps), `${main.slice(main.indexOf('const askingNow'), main.indexOf('// 업데이트하기 전에'))}handle('ai:disconnectLocal'${main.split("handle('ai:disconnectLocal'")[1].split("\nhandle('ai:stop'")[0]}`)((_name, fn) => { run = fn; }, ...Object.values(deps));
  orch.running.set('solo:codex:h1', { id: 'j', label: '일' });
  assert.equal(await run('claude'), true);
  assert.deepEqual(asked, []);
  assert.equal(await run('codex'), true);
  assert.deepEqual(asked.splice(0), ['Codex 연결을 끊을까요? 하던 일이 멈춰요.']);
  orch.running.clear();
  orch.running.set(1, { id: 'j', label: '일', ai: 'claude' }); // 채널에서 실제로 도는 플랫폼으로
  commands(orch, 1, 'dev');
  assert.deepEqual(['claude', 'codex'].map((ai) => orch.platformWorks(ai)), [true, false]);
  assert.equal(await run('codex'), true);
  assert.deepEqual(asked.splice(0), ['Codex 연결을 끊을까요? 백그라운드 작업 1개가 멈춰요.']);
  orch.running.clear();
  bots.add('cursor');
  assert.equal(await run('cursor'), true);
  bots.clear();
  runs.set('q', { agent: 'cursor', ac: new AbortController() });
  assert.equal(await run('cursor'), true);
  assert.equal(asked.length, 2, '서비스 봇의 일과 AI에게 묻기도');
  assert.deepEqual(done, ['claude', 'codex', 'codex', 'cursor', 'cursor']);
});

test('나가기 창: 창이 뜬 뒤에 끊기는 것이 붙으면 잠깐 단추도 ⌘↵ 도 받지 않고, 처음부터 센 창은 바로 받음', async (t) => {
  let give;
  const done = [];
  const v = await mac(t, mods, { room: { aiRoomStops: () => new Promise((r) => { give = r; }) } });
  await v.open(mods.ExitConfirm, { rooms: 7, title: '‘기획’에서 나갈까요?', onClose() {}, onConfirm: async () => { done.push(1); } });
  await v.run(() => new Promise((r) => { setTimeout(r, 650); })); // 늦게 셈: 처리 중 표시의 최소 시간은 이미 지남
  const button = () => v.all('button').find((b) => b.textContent.includes('나가기'));
  const card = () => v.all('div').find((b) => /confirm-card/.test(v.propsOf(b).className || ''));
  const keys = () => v.on(card(), 'onKeyDown', { metaKey: true, key: 'Enter', currentTarget: { contains: () => true }, preventDefault() {} });
  await v.run(() => give({ jobs: 1, repeats: 0 }));
  assert.match(v.text(), /백그라운드 작업 1개가 멈춰요\./);
  await v.on(button(), 'onClick');
  await keys();
  assert.deepEqual(done, [], '읽기 전의 누름');
  assert.equal(v.propsOf(card())['data-settling'], 'new', '흐리게');
  await v.run(() => new Promise((r) => { setTimeout(r, 450); }));
  assert.equal(v.propsOf(card())['data-settling'], undefined);
  await keys();
  assert.deepEqual(done, [1]);
});

test('나가기 창: 끊기는 것이 없으면 늦게 세어도, 있어도 처음부터 말했으면 막지 않음', async (t) => {
  const done = [];
  let answer = async () => ({ jobs: 2, repeats: 0 }), give;
  const v = await mac(t, mods, { room: { aiRoomStops: () => answer() } });
  const props = { title: '‘기획’에서 나갈까요?', onClose() {}, onConfirm: async () => { done.push(1); } };
  const keys = () => v.on(v.all('div').find((b) => /confirm-card/.test(v.propsOf(b).className || '')), 'onKeyDown', { metaKey: true, key: 'Enter', currentTarget: { contains: () => true }, preventDefault() {} });
  await v.open(mods.ExitConfirm, { rooms: 7, ...props });
  await v.settle();
  await keys();
  assert.equal(done.length, 1);
  answer = () => new Promise((r) => { give = r; });
  await v.open(mods.ExitConfirm, { rooms: 8, key: 'b', ...props });
  await v.run(() => new Promise((r) => { setTimeout(r, 650); }));
  await v.run(() => give({ jobs: 0, repeats: 0 }));
  await keys();
  assert.equal(done.length, 2);
});

live('워크스페이스 나가기: 못 읽은 묶음만 이 Mac 이 아는 대로 세고, 그래도 모르는 채널이 있으면 더 있을 수 있다고 말함', async ({ orch }) => {
  const rooms = Array.from({ length: 150 }, (_, i) => i + 1000);
  for (const id of rooms) orch.termBoards.set(id, [command('c')]);
  const wait = [];
  orch.conn = { api: async (_m, path) => { const ids = path.split('=')[1].split(',').map(Number); wait.push(ids.length); if (ids[0] >= 1100) throw new Error('x'); return { rooms: ids.map((id) => ({ id, spaceId: id % 2 ? 9 : 4 })) }; } };
  assert.deepEqual(await orch.spaceStops(9), { jobs: 50, repeats: 0, unsure: true });
  assert.deepEqual(wait, [100, 50]);
  const known = (id) => ({ id, spaceId: id < 1110 ? 9 : 4 });
  assert.deepEqual(await orch.spaceStops(9, known), { jobs: 60, repeats: 0 }, '읽은 100개는 서버의 답대로, 나머지는 아는 대로');
  assert.deepEqual(await orch.spaceStops(9, (id) => (id < 1149 ? known(id) : undefined)), { jobs: 60, repeats: 0, unsure: true });
  assert.equal(exit.stopsLine({ jobs: 50, repeats: 0, unsure: true }), '백그라운드 작업 50개가 멈춰요. 더 있을 수 있어요.');
  assert.equal(exit.stopsLine({ jobs: 0, repeats: 0, unsure: true }), '백그라운드 작업이나 되풀이가 멈출 수 있어요.');
  setLocale('en');
  try {
    assert.equal(exit.stopsLine({ jobs: 1, repeats: 0, unsure: true }), '1 background task will stop. There may be more.');
    assert.equal(exit.stopsLine({ jobs: 0, repeats: 0, unsure: true }), 'Background tasks or repeats may stop.');
  } finally { setLocale('ko'); }
});

live('작업 삭제(폰의 시트): ACP 의 뒷일이 남은 줄은 삭제할 때만 멈춤, 보관은 그대로 도니 묻지 않음', async ({ orch, allowed, store }) => {
  allowed.add('cursor');
  const key = await orch.solo.create('cursor', mkdtempSync(join(tmpdir(), 'stops-')));
  store.put(key, { sessionId: 'sess-1' });
  const row = () => orch.solo.rowsOf({ claude: [], codex: [], codexArchived: [], elsewhere: new Set() }).find((r) => r.key === key);
  assert.deepEqual(['archive', 'delete'].map((a) => stopsWork(slimRow(row()), a)), [false, false]);
  acpLeft(orch, key, { jobs: 1, repeats: 0 });
  assert.deepEqual(slimRow(row()).deleteStops, { jobs: 1, repeats: 0 }, '폰에 가는 줄에도');
  assert.deepEqual(['archive', 'delete'].map((a) => stopsWork(slimRow(row()), a)), [false, true]);
  acpLeft(orch, key, { jobs: 0, repeats: 2 });
  assert.equal(stopsWork(slimRow(row()), 'delete'), true, '되풀이만 남아도');
});

live('끝난 Codex 명령: 알림이 오면 바로 줄을 닫아, 그 뒤 5초 안에 로그아웃해도 멈췄다고 적지 않고 끝남도 한 번만', async ({ orch, openDesk }) => {
  await openDesk();
  commands(orch, 1, 'build', 'dev');
  const host = new CodexCommands(async () => ({ data: [] }));
  for (const id of ['i-build', 'i-dev']) host.note('item/started', { threadId: 't1', item: { id, type: 'commandExecution' } });
  host.note('item/completed', { threadId: 't1', item: { id: 'i-build', type: 'commandExecution' } });
  const state = () => orch.termBoards.get(1).map((x) => [x.id, x.state]);
  const notes = () => orch.logs.readLog(1).filter((e) => (e.auto && e.type === 'session') || e.stopped).map((e) => [e.type, e.text]);
  assert.deepEqual(state(), [['build', 'done'], ['dev', 'running']]);
  assert.equal(orch.leftNow(1).jobs, 1);
  const row = (id) => ({ id, title: `npm run ${id}`, item: `i-${id}`, turn: 'old' });
  orch.terminalBoard(1, [row('build'), row('dev')]); // 끝나기 전에 읽은 목록이 늦게 옴
  assert.deepEqual(Object.fromEntries(state()), { build: 'done', dev: 'running' });
  orch.terminalBoard(1, [row('dev')]);
  assert.equal(notes().filter(([type]) => type === 'session').length, 1, '끝났다는 줄은 한 번');
  orch.tellLeaving();
  assert.deepEqual(notes().filter(([type]) => type === 'error').map(([, text]) => /dev/.test(text) && !/build/.test(text)), [true]);
  for (const timer of orch.termTimers.values()) clearTimeout(timer);
});

live('앱이 끝낸 Codex 명령은 끝났다는 알림이 와도 끝남으로 적지 않음', async ({ orch, openDesk }) => {
  await openDesk();
  commands(orch, 1, 'dev');
  const host = new CodexCommands(async (method) => (/terminate/.test(method) ? { terminated: true } : { data: [] }));
  host.note('item/started', { threadId: 't2', item: { id: 'i-dev', type: 'commandExecution' } });
  await host.end('t2', { itemId: 'i-dev', processId: '7' });
  host.note('item/completed', { threadId: 't2', item: { id: 'i-dev', type: 'commandExecution' } });
  assert.equal(orch.termBoards.get(1)[0].state, 'running', '끝낸 쪽이 적음');
  assert.equal(orch.logs.readLog(1).filter((e) => e.auto).length, 0);
});

live('뒤에서 도는 일의 수: 입력칸 위 칩·목록 꼬리·확인 창·끄기 앞의 목록이 같음', async ({ orch, openDesk }) => {
  await openDesk();
  await orch.chat(1, '안녕');
  const host = orch.claudeLive.get(1);
  host.setTasks([{ id: 'a', kind: 'shell' }]);
  host.board = [{ id: 'a', kind: 'shell', state: 'running' }, { id: 'b', kind: 'agent', state: 'waiting' }, { id: 'c', kind: 'shell', state: 'done', endedAt: Date.now() }, { id: 'd', kind: 'shell', state: 'running', fg: true }];
  commands(orch, 1, 'dev');
  const chip = statusView([...orch.claudeLive.board(1), ...orch.codexRows(1)]).live.length;
  assert.deepEqual([chip, orch.solo.bgTasks(1), orch.stopsNow(1).jobs, orch.leftNow(1).jobs, orch.busyRooms()[0].tasks], [3, 3, 3, 3, 3]);
  // Codex 의 명령만 도는 작업도 목록이 말함(말을 걸 수 있는 채라 일하는 중은 아니고, 새 답변이 먼저)
  assert.equal(sessionStatus({ bg: 1 }).state, 'bg');
  assert.equal(sessionStatus({ bg: 1, unread: true }).state, 'done');
  const told = [];
  orch.on('soloList', () => told.push(orch.bgJobs('solo:codex:h1')));
  commands(orch, 'solo:codex:h1', 'dev2');
  orch.codexBoard('solo:codex:h1');
  orch.termBoards.set('solo:codex:h1', []);
  orch.codexBoard('solo:codex:h1');
  assert.deepEqual([told[0], told.at(-1)], [1, 0], '수가 바뀌면 목록을 다시 그림');
});

live('앱 끄기·로그아웃·업데이트 창: 되풀이를 백그라운드 작업의 수에 더하지 않고 따로 말함(ko·en)', async ({ orch, openDesk }) => {
  await openDesk();
  orch.leftScopes = () => [1];
  const left = (jobs, repeats) => { orch.leftNow = () => ({ jobs, repeats }); return orch.busyRooms(); };
  const both = left(2, 1);
  assert.deepEqual([both[0].tasks, both[0].repeats], [2, 1]);
  for (const text of [dialogs.quitAskText(both), dialogs.busyQuitText(both, 'quit'), dialogs.busyQuitText(both, 'update')]) assert.match(text.detail, /: 백그라운드 작업 2개 · 되풀이 1개/);
  // 되풀이만 남아도 끄면 멈추니 물어요
  const only = left(0, 1);
  assert.equal(only.length, 1);
  assert.match(dialogs.quitAskText(only).detail, /: 되풀이 1개$/);
  assert.doesNotMatch(dialogs.busyQuitText(only, 'quit').detail, /백그라운드 작업 \d/);
  setLocale('en');
  try {
    assert.match(dialogs.quitAskText(both).detail, /: 2 background tasks · 1 repeat$/);
    assert.match(dialogs.quitAskText(left(0, 3)).detail, /: 3 repeats$/);
  } finally { setLocale('ko'); }
});

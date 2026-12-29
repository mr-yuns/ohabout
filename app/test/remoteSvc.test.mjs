// 폰의 서비스 봇 화면이 Mac 에 부탁하는 일(electron/remoteSvc.mjs, 요청은 electron/remoteAi.mjs 의 svcBots.*).
//   · 폰에 싣는 값: 화면에 그리는 것만. 폴더·저장소·지시문·주소·허용 목록은 새지 않아요.
//   · 시키기: 같은 번호(askId)는 한 번만. 멈추기는 이 Mac 에서 도는 그 봇의 일만.
//   · 원격 요청: 동의(service)·번호 모양·스위치, 바뀜 알림은 그 화면을 연 폰에만 1초에 한 번.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as e2ee from '../core/e2ee.mjs';
import { REMOTE_BODY_MAX, REMOTE_PAGE_BYTES, openSigned, remoteAiScope, sealSigned } from '../core/remote.mjs';
import { RUN_TEXT_MAX } from '../core/serviceBotText.mjs';
import { SVC_PAGE, SVC_PAGE_BYTES, activeView, createRemoteSvc, fitRuns, runView, triggerView } from '../electron/remoteSvc.mjs';
import { REMOTE_OPS, RemoteAi } from '../electron/remoteAi.mjs';

const SECRET = 'SECRET-VALUE';
const bot = (id, o = {}) => ({
  id, name: `봇 ${id}`, handle: SECRET, photoV: 2, state: 'on', thisMac: true, hostDevice: SECRET, hostName: 'MacBook Pro', places: [{ roomId: 5, title: SECRET }],
  whoCanAsk: SECRET, askList: [SECRET], sealed: SECRET, settings: { platform: 'claude', purpose: '빌드를 지켜봐요', instructions: SECRET, folder: `/Users/me/${SECRET}`, repo: SECRET, mode: SECRET }, ...o,
});
const run = (id, o = {}) => ({ id, kind: 'chat', state: 'done', roomId: null, triggerId: null, error: '', platform: 'claude', createdAt: '2026-12-24T00:00:00Z', startedAt: '2026-12-24T00:00:01Z', endedAt: '2026-12-24T00:01:00Z', summary: { text: `답 ${id}`, ask: `부탁 ${id}` }, ...o });

function setup({ bots = [bot(1), bot(2)], runs = {}, triggers = {}, active = [], inbox = {}, ext = [] } = {}) {
  const calls = [];
  const s = { at: 1000, session: 'a', active, runs, fail: null, gate: null };
  const ipc = {
    list: async () => bots,
    get: async (id) => { const b = bots.find((x) => x.id === id); if (!b) throw Object.assign(new Error('서비스 봇을 찾을 수 없어요.'), { code: 'no_svc_bot', status: 404 }); return b; },
    runs: async (id, page) => { calls.push(['runs', id, page]); const list = s.runs[id] || []; if (s.gate) await s.gate; return list.filter((r) => !page.before || r.id < page.before).sort((a, b) => b.id - a.id).slice(0, page.limit); },
    triggers: async (id) => { calls.push(['triggers', id]); return triggers[id] || []; },
    inbox: async () => inbox.items || [],
    extAsks: async () => { if (ext instanceof Error) throw ext; return ext; },
    extAct: async (...a) => { calls.push(['extAct', ...a]); return { run: {} }; },
    retry: async (...a) => { calls.push(['retry', ...a]); },
    memoryOk: (...a) => { calls.push(['memoryOk', ...a]); return true; },
    active: () => s.active,
    ask: async (...a) => { calls.push(['ask', ...a]); if (s.fail) throw s.fail; return { request: {}, run: { id: 90 } }; },
    runNow: async (...a) => { calls.push(['runNow', ...a]); if (s.fail) throw s.fail; return { request: {}, run: { id: 91 } }; },
    cancel: (runId) => { calls.push(['cancel', runId]); return true; },
  };
  return { s, calls, of: (name) => calls.filter((c) => c[0] === name), svc: createRemoteSvc({ ipc, changed: (id) => calls.push(['changed', id]), session: () => s.session, now: () => s.at }) };
}

test('폰에 싣는 값: 목록·봇 화면 어디에도 폴더·저장소·지시문·주소·허용 목록이 없어요', async () => {
  const doing = { runId: 9, botId: 1, botName: SECRET, inboxId: SECRET, kind: 'chat', state: 'running', step: SECRET, stepCode: '@work', steps: [SECRET], mode: SECRET, platform: 'claude', startedAt: '2026-12-24T00:00:00Z', ask: '봐 줘' };
  const t = setup({
    active: [doing],
    runs: { 1: [run(9, { state: 'running', endedAt: null, summary: null, card: SECRET, askerId: SECRET, lease: SECRET }), run(8, { summary: { text: '끝', ask: '부탁', branch: 'ohabout/sb1-r8', folder: SECRET, files: [SECRET], look: { suggestions: [{ text: SECRET }, { text: SECRET }] }, setups: [{ value: SECRET }] } })] },
    triggers: { 1: [{ id: 3, kind: 'webhook', state: 'on', action: 'ai', url: SECRET, secret: SECRET, connId: SECRET, instructions: '실패하면 알려 줘', events: { channels: [SECRET], words: ['배포'] }, hook: { preset: 'github', lastAt: null, url: SECRET, filter: { events: ['push'], repos: [SECRET] } } }] },
  });
  const list = await t.svc.list();
  const open = await t.svc.open(1);
  assert.ok(!JSON.stringify([list, open, t.svc.active()]).includes(SECRET));
  assert.deepEqual(open.bot, { id: 1, name: '봇 1', photoV: 2, state: 'on', platform: 'claude', thisMac: true, host: 'MacBook Pro', hasHost: true, places: 1, purpose: '빌드를 지켜봐요', next: null });
  assert.deepEqual(open.active, [{ runId: 9, botId: 1, kind: 'chat', state: 'running', step: '@work', startedAt: '2026-12-24T00:00:00Z', ask: '봐 줘' }]);
  assert.deepEqual([open.runs[1].summary.look, open.runs[1].summary.setups], [{ n: 2 }, 1], '제안은 수만');
  assert.deepEqual([open.runs[1].summary.branch, 'files' in open.runs[1].summary, 'branch' in list.bots[0].last.summary], ['ohabout/sb1-r8', false, false], '앱이 지은 브랜치 이름과 바뀐 파일 수만, 봇 화면에만(S2B-19)');
  assert.deepEqual(open.triggers[0], { id: 3, kind: 'webhook', state: 'on', action: 'ai', origin: '', nextAt: null, targetRoom: null, events: { words: ['배포'] }, hook: { preset: 'github', lastAt: null, filter: { events: ['push'] } }, text: '실패하면 알려 줘' });
  assert.deepEqual([list.bots[0].live, list.bots[0].last.id], [[{ id: 9, state: 'running' }], 8]);
  assert.equal(list.bots[1].last, null);
});

test('실행에는 그 지시의 요청 번호(askId)를 실어 폰이 답을 받지 못한 글을 맞춰요. 번호를 주지 않는 옛 서버면 칸이 없어요', async () => {
  const t = setup({ runs: { 1: [run(9, { request: ASK_ID }), run(8)] } });
  assert.deepEqual((await t.svc.open(1)).runs.map((r) => r.askId), [ASK_ID, undefined]);
  assert.ok(!('askId' in runView(run(8))));
});

test('자동 실행의 보내기 허용: 이 봇이 물어야 하는 것만 폰에 싣고, 폰에서 보내지 않기로 하면 묻고 있던 것만 끄게 해요. 꺼진 까닭도 실어요', async () => {
  const grant = (roomId) => ({ provider: 'claude', scope: 'service', roomId, version: 1 });
  const no = [];
  const elsewhere = new Set(); // 다른 기기에서 이미 허용한 것
  const base = { list: async () => [], runs: async () => [], triggers: async () => [{ id: 3, kind: 'schedule', state: 'paused', pausedBy: 'consent' }], active: () => [], inbox: async () => [], extAsks: async () => [], get: async (id) => ({ id, name: '봇', settings: { platform: 'claude' } }) };
  const svc = createRemoteSvc({ ipc: base, autoConsent: { asks: () => [{ ...grant(null), auto: true, again: true, botIds: [1, 2] }, { ...grant(50), auto: true, botIds: [2] }], allowed: async (g) => elsewhere.has(`${g.provider}/${g.roomId}`), decline: async (g) => { no.push(g); } } });
  const open = await svc.open(1);
  assert.deepEqual(open.consent, [{ ...grant(null), auto: true }], '다른 봇의 번호는 싣지 않아요');
  assert.equal(open.triggers[0].pausedBy, 'consent');
  assert.deepEqual((await svc.open(2)).consent, [{ ...grant(null), auto: true }, { ...grant(50), auto: true }]);
  await svc.noSend(1, 'claude', 50);
  await svc.noSend(1, 'codex', null);
  await svc.noSend(9, 'claude', null);
  assert.deepEqual(no, [], '이 봇이 묻지 않은 것으로는 아무것도 끄지 않아요');
  elsewhere.add('claude/null');
  assert.deepEqual([await svc.noSend(1, 'claude', null), no], [{ ok: true, allowed: true }, []], '그사이 Mac 에서 허용했으면 끄지 않고, 폰이 알 수 있게 답해요');
  elsewhere.clear();
  assert.deepEqual([await svc.noSend(1, 'claude', null), no], [{ ok: true }, [{ ...grant(null), auto: true }]]);
  assert.deepEqual((await createRemoteSvc({ ipc: base }).open(1)).consent, []);
});

test('긴 값: 목록의 마지막 일은 짧게, 봇 화면은 실행 요약에 담긴 답 전체(S2B-27). 자동 실행의 지시문은 첫 200자만', () => {
  const long = run(1, { summary: { text: '가'.repeat(9000), ask: '나'.repeat(9000), cut: true } });
  assert.equal(runView(long, { brief: true }).summary.text.length, 300);
  assert.deepEqual([runView(long).summary.text.length, runView(long).summary.ask.length, runView(long).summary.cut], [9000, 4000, true]);
  assert.ok(!('cut' in runView(run(1)).summary) && !('cut' in runView(long, { brief: true }).summary));
  const most = run(1, { summary: { text: '가'.repeat(RUN_TEXT_MAX), ask: '나'.repeat(4000) } });
  assert.equal(runView(most).summary.text.length, RUN_TEXT_MAX);
  assert.ok(Buffer.byteLength(JSON.stringify(runView(most))) <= Math.min(REMOTE_PAGE_BYTES, SVC_PAGE_BYTES + 10000), '가장 긴 답 하나도 한 번에 들어요');
  assert.equal(triggerView({ id: 1, kind: 'schedule', state: 'on', instructions: '다'.repeat(900) }).text.length, 200);
  assert.equal(activeView({ runId: 1, botId: 1, stepCode: 'x'.repeat(900) }).step.length, 300);
});

test('한 쪽: 크기를 넘으면 거기서 끊고 more, before 로 남은 것을 빠짐없이 이어 받아요', async () => {
  const text = '가'.repeat(4000);
  const all = Array.from({ length: 47 }, (_, i) => run(i + 1, { summary: { text, ask: text } }));
  const t = setup({ runs: { 1: all } });
  const seen = [];
  let page = await t.svc.open(1);
  assert.ok(page.runs.length < SVC_PAGE, '글이 길면 한 쪽의 실행이 줄어요');
  assert.ok(page.more);
  assert.ok(Buffer.byteLength(JSON.stringify(page)) <= Math.min(REMOTE_PAGE_BYTES, SVC_PAGE_BYTES + 10000));
  for (let i = 0; i < 40; i += 1) {
    seen.push(...page.runs.map((r) => r.id));
    if (!page.more) break;
    page = await t.svc.open(1, seen.at(-1));
    assert.deepEqual(Object.keys(page).sort(), ['more', 'runs'], '이어 받기에는 실행만');
  }
  assert.deepEqual(seen, all.map((r) => r.id).reverse());
  const short = setup({ runs: { 1: Array.from({ length: SVC_PAGE + 3 }, (_, i) => run(i + 1)) } });
  const first = await short.svc.open(1);
  assert.deepEqual([first.runs.length, first.more], [SVC_PAGE, true]);
  assert.deepEqual((await short.svc.open(1, first.runs.at(-1).id)), { runs: [3, 2, 1].map((id) => runView(run(id))), more: false });
});

test('가장 긴 답 뒤에 새 일을 시켜도 두 실행이 한 쪽에 와요(이어지지 않으면 폰은 앞서 받은 실행을 버려요). 잠근 쪽도 원격 한 번에 들어요', async () => {
  const text = '가'.repeat(RUN_TEXT_MAX);
  const ask = '나'.repeat(4000);
  const triggers = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, kind: 'schedule', state: 'on', instructions: '다'.repeat(900) }));
  const t = setup({ runs: { 1: [run(9, { state: 'running', summary: { ask } }), run(8, { summary: { text, ask } }), run(7, { summary: { text, ask } })] }, triggers: { 1: triggers } });
  const page = await t.svc.open(1);
  assert.deepEqual([page.runs.map((r) => r.id), page.more], [[9, 8], true]);
  const { body } = sealSigned({ ok: true, result: page }, ME, { dir: 'm2p', from: 'mac-1', to: 'phone-1' });
  assert.ok(body.length <= REMOTE_BODY_MAX, `${body.length}`);
});

test('실행에 쓸 몫은 원격 한 번의 한도에서 다른 칸을 뺀 만큼: 자동 실행 60개, 기다리는 글, 확인할 것 60,000바이트가 함께 와도 잠근 쪽이 한도 안이에요', async () => {
  const wire = (page) => sealSigned({ t: 'result', re: 'x'.repeat(22), ok: true, data: page }, ME, { dir: 'm2p', from: 'mac-1', to: 'phone-1' }).body.length;
  const size = (v) => Buffer.byteLength(JSON.stringify(v));
  const text = (n) => '가'.repeat(n);
  const triggers = Array.from({ length: 60 }, (_, i) => ({ id: i + 1, kind: 'schedule', state: 'on', instructions: text(900) }));
  const waiting = [200, 199, 198, 197].map((id) => run(id, { state: 'waiting_mac', summary: null }));
  const long = Array.from({ length: 40 }, (_, i) => run(i + 1, { summary: { text: text(2400), ask: text(300) } }));
  const t = setup({ runs: { 1: [...waiting, ...long] }, triggers: { 1: triggers }, inbox: { items: waiting.map((r) => ({ runId: r.id, ask: text(4000) })) } });
  const page = await t.svc.open(1);
  assert.ok(wire(page) <= REMOTE_BODY_MAX, `${wire(page)}`);
  assert.deepEqual([page.triggers.length, page.more, page.runs.slice(0, 4).every((r) => r.ask.length === 4000)], [60, true, true]);
  // 줄어든 만큼은 이어 받기로 빠짐없이
  const seen = page.runs.map((r) => r.id);
  for (let at = page; at.more;) { at = await t.svc.open(1, seen.at(-1)); assert.ok(at.runs.length && wire(at) <= REMOTE_BODY_MAX); seen.push(...at.runs.map((r) => r.id)); }
  assert.deepEqual(seen, [...waiting, ...long].map((r) => r.id).sort((a, b) => b - a));
  // 다른 칸(확인할 것)이 더 와도: 넘치지 않고, 남는 자리를 버리지도 않아요
  const views = Array.from({ length: 20 }, (_, i) => runView(run(100 - i, { summary: { text: text(2400), ask: text(300) } })));
  for (const extra of [0, 20000, 60000, 120000, 170000]) {
    const rest = { bot: { id: 1 }, todo: { asks: [text(Math.floor(extra / 3))] } };
    const got = { ...rest, runs: fitRuns(views, rest), more: true };
    assert.ok(size(got) <= REMOTE_PAGE_BYTES + 100 && wire(got) <= REMOTE_BODY_MAX, `${extra}: ${wire(got)}`);
    assert.deepEqual(got.runs, views.slice(0, got.runs.length), `${extra}: 새것부터`);
    assert.ok(got.runs.length === 20 || size(got) + size(views[got.runs.length]) > Math.min(REMOTE_PAGE_BYTES, SVC_PAGE_BYTES + size(rest)), `${extra}: 들어갈 자리를 남기지 않음`);
  }
  assert.deepEqual([fitRuns([], {}), fitRuns(views)], [[], views.slice(0, fitRuns(views).length)]);
});

test('가장 새 실행 하나도 몫보다 크면 답 글을 들어가는 데까지 싣고 잘렸다고 알려요(글자를 반으로 가르지 않음)', () => {
  const wire = (page) => sealSigned({ ok: true, data: page }, ME, { dir: 'm2p', from: 'mac-1', to: 'phone-1' }).body.length;
  for (const letter of ['가', 'a', '😀', '\u001b', '\n']) {
    const view = runView(run(9, { summary: { text: letter.repeat(RUN_TEXT_MAX / letter.length), ask: '나'.repeat(4000) } }));
    const rest = { todo: ['나'.repeat(40000)] };
    const [got, more] = fitRuns([view, runView(run(8))], rest);
    assert.ok(wire({ ...rest, runs: [got] }) <= REMOTE_BODY_MAX, JSON.stringify(letter));
    assert.equal(got.summary.ask, view.summary.ask);
    if (got === view) continue;
    assert.deepEqual([got.summary.cut, more, got.id], [true, undefined, 9]);
    assert.ok(view.summary.text.startsWith(got.summary.text) && got.summary.text.length > 1000 && got.summary.text.isWellFormed(), JSON.stringify(letter));
  }
  const bare = runView(run(9, { summary: null }));
  assert.deepEqual(fitRuns([bare], { x: '가'.repeat(70000) }), [bare], '줄일 글이 없으면 그대로');
});

test('다른 기기에서 보낸 글: 답이 오기 전에는 기다리는 요청에서 읽어 보여요', async () => {
  const t = setup({ runs: { 1: [run(9, { state: 'waiting_mac', summary: null })] }, inbox: { items: [{ runId: 9, ask: '폰에서 보낸 글' }] } });
  assert.equal((await t.svc.open(1)).runs[0].ask, '폰에서 보낸 글');
});

test('시키기: 같은 번호는 한 번만 봇에 닿고 같은 답을 줘요. 실패하면 같은 번호로 다시 할 수 있어요', async () => {
  const t = setup();
  const both = await Promise.all([t.svc.ask(1, '고쳐 줘', 'id-1'), t.svc.ask(1, '고쳐 줘', 'id-1')]);
  assert.deepEqual([both, await t.svc.ask(1, '고쳐 줘', 'id-1')], [[{ runId: 90 }, { runId: 90 }], { runId: 90 }]);
  assert.deepEqual(t.of('ask'), [['ask', 1, { text: '고쳐 줘' }, 'id-1']], '서버 대기열의 번호도 같은 번호');
  await t.svc.runNow(1, 'id-2');
  await t.svc.runNow(1, 'id-2');
  assert.deepEqual(t.of('runNow'), [['runNow', 1, {}, 'id-2']]);
  t.s.fail = Object.assign(new Error('끊김'), { code: 'offline' });
  await assert.rejects(t.svc.ask(1, '다시', 'id-3'), { code: 'offline' });
  t.s.fail = null;
  assert.deepEqual(await t.svc.ask(1, '다시', 'id-3'), { runId: 90 });
  // Mac 을 다시 켠 뒤: 서버가 이미 받은 번호라고 거절하면 실패가 아니라 '받았음'
  t.s.fail = Object.assign(new Error('번호'), { code: 'bad_request_id' });
  assert.deepEqual(await t.svc.ask(1, '다시', 'id-4'), { runId: null, known: true });
});

test('계정·서버가 바뀌면 앞 계정의 답과 봇 자료를 쓰지 않아요', async () => {
  const t = setup();
  await t.svc.ask(1, '고쳐 줘', 'id-1');
  await t.svc.list();
  await t.svc.list();
  assert.equal(t.of('runs').length, 2, '1분 안에는 봇마다 한 번만 읽어요');
  t.s.session = 'b';
  await t.svc.list();
  assert.equal(t.of('runs').length, 4);
  await t.svc.ask(1, '고쳐 줘', 'id-1');
  assert.equal(t.of('ask').length, 2);
});

test('목록 자료: 바뀌었다는 알림이 오면 그 봇만, 1분이 지나면 다시 읽어요. 읽는 사이 바뀌면 그 답을 남기지 않아요', async () => {
  const t = setup({ runs: { 1: [run(1)], 2: [run(2)] } });
  await t.svc.list();
  t.svc.touch(1);
  await t.svc.list();
  assert.deepEqual(t.of('runs').map((c) => c[1]), [1, 2, 1]);
  t.s.at += 60e3;
  await t.svc.list();
  assert.equal(t.of('runs').length, 5);
  t.svc.touch(1);
  let go;
  t.s.gate = new Promise((done) => { go = done; });
  const slow = t.svc.list();
  await new Promise((r) => { setImmediate(r); });
  t.s.runs = { 1: [run(7)], 2: [run(2)] };
  t.svc.touch(1); // 앞의 읽기가 끝나기 전에 새 실행이 생김
  t.s.gate = null;
  go();
  assert.equal((await slow).bots[0].last.id, 1);
  assert.equal((await t.svc.list()).bots[0].last.id, 7);
});

test('실행을 읽지 못한 봇은 목록에 남기고 unread 로 알려요', async () => {
  const t = setup();
  t.s.gate = Promise.reject(new Error('끊김'));
  t.s.gate.catch(() => {});
  const { bots } = await t.svc.list();
  assert.deepEqual(bots.map((b) => [b.id, b.unread, b.last]), [[1, true, null], [2, true, null]]);
});

test('멈추기: 이 Mac 에서 도는 그 봇의 일만. 끝난 일·다른 Mac 의 일·다른 봇의 번호면 건드리지 않아요', () => {
  const t = setup({ active: [{ runId: 9, botId: 1 }] });
  assert.deepEqual(t.svc.cancel(1, 9), { stopped: true });
  assert.deepEqual([t.svc.cancel(1, 10), t.svc.cancel(2, 9)], [{ stopped: false }, { stopped: false }]);
  assert.deepEqual(t.of('cancel'), [['cancel', 9]]);
});

test('봇이 쓸 에이전트: 고른 것이 없으면 까닭을 말하고, 지운 봇은 찾을 수 없다고 해요', async () => {
  const t = setup({ bots: [bot(1), bot(2, { settings: null })] });
  assert.equal(await t.svc.provider(1), 'claude');
  await assert.rejects(t.svc.provider(2), { code: 'no_platform', remote: true });
  await assert.rejects(t.svc.open(3), { code: 'no_svc_bot' });
});

// ---------- 원격 요청(electron/remoteAi.mjs)

const pair = e2ee.generateKeyPair();
const ME = { userId: 3, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
const PHONE = 'a'.repeat(24);
const PHONE2 = 'b'.repeat(24);
const ASK_ID = e2ee.toBase64url(e2ee.randomBytes(16));
const SVC_OPS = ['svcBots.list', 'svcBots.open', 'svcBots.todo', 'svcBots.ask', 'svcBots.runNow', 'svcBots.cancel', 'svcBots.noSend', 'svcBots.extAct', 'svcBots.retry', 'svcBots.memoryOk'];

function remote({ grants = [{ provider: 'claude', scope: 'service', roomId: null, version: 1 }] } = {}) {
  const sent = [];
  const calls = [];
  const prefs = { remoteAi: true, remoteApprovals: true };
  const clock = { at: Date.now(), active: [], provider: 'claude' };
  const note = (name, value) => async (...a) => { calls.push([name, ...a]); return value; };
  const svc = {
    list: note('list', { bots: [] }), open: note('open', { runs: [] }), todo: note('todo', { todo: { asks: [], missed: [], memory: null } }), ask: note('ask', { runId: 1 }), runNow: note('runNow', { runId: 2 }), cancel: note('cancel', { stopped: true }), noSend: note('noSend', { ok: true }), extAct: note('extAct', {}), retry: note('retry', { ok: true }), memoryOk: note('memoryOk', { ok: true }), active: () => clock.active,
  };
  const deps = { svc, approvalItems: () => [], approvalItem: () => null, aiProvider: async (scope, target) => { calls.push(['provider', scope, target]); return clock.provider; }, aiConsents: async () => ({ grants }) };
  const timers = { list: [], set: (fn, ms) => { const x = { fn, ms }; timers.list.push(x); return x; }, clear: (x) => { timers.list = timers.list.filter((y) => y !== x); }, run() { const l = timers.list; timers.list = []; for (const x of l) x.fn(); } };
  const r = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, prefs: () => prefs, deps, timers, now: () => clock.at, log: { info() {}, warn() {}, error() {} } });
  const events = () => sent.map((m) => ({ to: m.toSid || null, ...openSigned(m.body, ME, { id: m.id, dir: 'm2p' }).value })).filter((x) => x.ev === 'svcBots').map(({ to, active, changed }) => ({ to, active, changed: !!changed }));
  const ask = async (op, args) => {
    const { id, body } = sealSigned({ op, args }, ME, { dir: 'p2m' });
    await r.onMessage({ type: 'remote', id, fromSid: PHONE, body });
    return openSigned(sent.at(-1).body, ME, { id: sent.at(-1).id, dir: 'm2p' }).value;
  };
  return { r, calls, prefs, clock, deps, timers, events, ask, did: (name) => calls.filter((c) => c[0] === name) };
}
const SEND = { botId: 4, text: '고쳐 줘', askId: ASK_ID, consentProvider: 'claude' };

test('요청 열: 보기(다 오지 않은 확인할 것 이어 받기도)·글 보내기·지금 하기·멈추기·자동 실행의 자료를 보내지 않기·확인할 것에 답하기(무시·이번만 승인·다시 보내기·바뀐 기억 괜찮아요)뿐이고, 만들기·설정·연결을 바꾸는 요청은 없어요', async () => {
  assert.deepEqual(REMOTE_OPS.filter((op) => op.startsWith('svcBots.')).sort(), [...SVC_OPS, 'svcBots.revertUpkeep', 'svcBots.runLog'].sort());
  const t = remote();
  await t.r.run('svcBots.list', {}, PHONE);
  await t.r.run('svcBots.open', { botId: 4 }, PHONE);
  await t.r.run('svcBots.open', { botId: 4, before: 30 }, PHONE);
  await t.r.run('svcBots.todo', { botId: 4, from: 0 }, PHONE);
  await t.r.run('svcBots.cancel', { botId: 4, runId: 8 }, PHONE);
  await t.r.run('svcBots.ask', SEND, PHONE);
  await t.r.run('svcBots.runNow', { botId: 4, askId: ASK_ID, consentProvider: 'claude' }, PHONE);
  await t.r.run('svcBots.noSend', { botId: 4, provider: 'claude', roomId: null }, PHONE);
  await t.r.run('svcBots.noSend', { botId: 4, provider: 'claude', roomId: 50 }, PHONE);
  assert.deepEqual(t.calls.filter((c) => c[0] !== 'provider'), [['list'], ['open', 4, null], ['open', 4, 30], ['todo', 4, 0], ['cancel', 4, 8], ['ask', 4, '고쳐 줘', ASK_ID], ['runNow', 4, ASK_ID], ['noSend', 4, 'claude', null], ['noSend', 4, 'claude', 50]]);
  delete t.deps.svc;
  for (const op of SVC_OPS) await assert.rejects(t.r.run(op, SEND, PHONE), { code: 'bad_op' }, op);
});

test('확인할 것에 답하기: 승인은 본 글의 표시가 있을 때만, [항상 승인]은 폰에 없고, 폰 승인을 끄면 무시와 다시 보내기만', async () => {
  const t = remote();
  const act = (args) => t.r.run('svcBots.extAct', { id: ASK_ID, ...args }, PHONE);
  await act({ action: 'ignore' });
  await act({ action: 'once', mark: 'm1' });
  await t.r.run('svcBots.retry', { ...SEND, id: ASK_ID }, PHONE);
  await t.r.run('svcBots.memoryOk', { botId: 4, mark: 'm2' }, PHONE);
  const done = [['extAct', ASK_ID, 'ignore', ''], ['extAct', ASK_ID, 'once', 'm1'], ['retry', 4, ASK_ID], ['memoryOk', 4, 'm2']];
  assert.deepEqual(t.calls.filter((c) => c[0] !== 'provider'), done);
  for (const args of [{ action: 'always', mark: 'm1' }, { action: 'once' }, { action: 'once', mark: '' }, {}, { action: 'ignore', id: '../x' }]) await assert.rejects(act(args), { code: 'bad_request' }, JSON.stringify(args));
  await assert.rejects(t.r.run('svcBots.memoryOk', { botId: 4 }, PHONE), { code: 'bad_request' }, '무엇이 바뀌었는지 보지 않고는 풀지 않아요');
  await assert.rejects(t.r.run('svcBots.memoryOk', { mark: 'm2' }, PHONE), { code: 'bad_request' });
  assert.equal((await t.r.run('svcBots.open', { botId: 4 }, PHONE)).todo, undefined);
  t.deps.svc.open = async () => ({ runs: [], todo: { asks: [], missed: [], memory: null } });
  assert.equal((await t.r.run('svcBots.open', { botId: 4 }, PHONE)).todo.answers, undefined);
  t.prefs.remoteApprovals = false;
  for (const op of ['svcBots.open', 'svcBots.todo']) assert.equal((await t.r.run(op, { botId: 4, from: 2 }, PHONE)).todo.answers, false, op);
  await assert.rejects(act({ action: 'once', mark: 'm1' }), { code: 'approvals_off' });
  await assert.rejects(t.r.run('svcBots.memoryOk', { botId: 4, mark: 'm2' }, PHONE), { code: 'approvals_off' });
  await act({ action: 'ignore' });
  assert.equal(t.did('extAct').length, 3);
});

test('번호·글 모양이 틀리면 봇에 닿지 않아요', async () => {
  const t = remote();
  for (const [op, args] of [
    ['svcBots.open', {}], ['svcBots.open', { botId: '4' }], ['svcBots.open', { botId: 4, before: -1 }], ['svcBots.todo', { botId: 4 }], ['svcBots.todo', { botId: 4, from: -1 }], ['svcBots.cancel', { botId: 4 }], ['svcBots.cancel', { botId: 0, runId: 8 }],
    ['svcBots.ask', { ...SEND, botId: 1.5 }], ['svcBots.ask', { ...SEND, askId: undefined }], ['svcBots.ask', { ...SEND, askId: '../x' }], ['svcBots.ask', { ...SEND, text: '  ' }], ['svcBots.runNow', { ...SEND, askId: '' }],
    ['svcBots.noSend', { botId: 4, provider: 'claude' }], ['svcBots.noSend', { provider: 'claude', roomId: null }],
  ]) await assert.rejects(t.r.run(op, args, PHONE), { code: 'bad_request' }, `${op} ${JSON.stringify(args)}`);
  assert.deepEqual(t.calls.filter((c) => c[0] !== 'provider'), []);
});

test('보내기 전 확인: 그 봇이 쓰는 에이전트로 묻고, 서비스 봇 동의가 없거나 그사이 에이전트가 바뀌면 보내지 않아요', async () => {
  assert.deepEqual([...SVC_OPS, 'svcBots.runLog'].map((op) => remoteAiScope(op, { botId: 4 })), [null, null, null, 'service', 'service', null, null, null, 'service', null, null]);
  const t = remote();
  assert.deepEqual(await t.r.run('consent.preflight', { op: 'svcBots.ask', botId: 4 }, PHONE), { provider: 'claude' });
  assert.deepEqual(t.did('provider'), [['provider', 'service', 4]]);
  for (const op of ['svcBots.ask', 'svcBots.runNow', 'svcBots.retry']) {
    await assert.rejects(t.r.run(op, { ...SEND, consentProvider: undefined }, PHONE), { code: 'consent_required' });
    for (const grants of [[], [{ provider: 'claude', scope: 'private', roomId: null, version: 1 }], [{ provider: 'codex', scope: 'service', roomId: null, version: 1 }]]) {
      await assert.rejects(remote({ grants }).r.run(op, SEND, PHONE), { code: 'consent_required' });
    }
    const moved = remote();
    moved.clock.provider = 'codex';
    await assert.rejects(moved.r.run(op, SEND, PHONE), { code: 'consent_changed' });
    assert.deepEqual([moved.did('ask'), moved.did('runNow'), moved.did('retry')], [[], [], []]);
  }
});

test('Mac 이 폰 쓰기를 꺼 두면 모두 거절하고 바뀜 알림도 보내지 않아요', async () => {
  const t = remote();
  await t.r.run('svcBots.list', {}, PHONE);
  t.prefs.remoteAi = false;
  for (const op of SVC_OPS) assert.equal((await t.ask(op, SEND)).error.code, 'remote_off', op);
  t.r.svcChanged({ data: true });
  assert.equal(t.timers.list.length, 0);
  // 껐다 켜면 화면을 다시 연 폰에만
  t.r.settingsChanged();
  t.prefs.remoteAi = true;
  t.r.svcChanged({ data: true });
  t.timers.run();
  assert.deepEqual(t.events(), []);
});

test('바뀜 알림: 화면을 연 폰에만, 1초 안의 여러 번은 한 번. 걸음만 바뀌면 changed 없이 도는 일만 보내요', async () => {
  const t = remote();
  t.r.svcChanged({ data: true });
  assert.equal(t.timers.list.length, 0, '보는 폰이 없으면 아무것도');
  await t.r.run('svcBots.list', {}, PHONE);
  t.clock.active = [{ runId: 9, state: 'running', step: '@a' }];
  t.r.svcChanged();
  t.clock.active = [{ runId: 9, state: 'running', step: '@b' }];
  t.r.svcChanged();
  assert.deepEqual(t.timers.list.map((x) => x.ms), [1000]);
  t.timers.run();
  assert.deepEqual(t.events(), [{ to: PHONE, active: t.clock.active, changed: true }], '새로 돌기 시작함');
  t.clock.active = [{ runId: 9, state: 'running', step: '@c' }];
  t.r.svcChanged();
  t.timers.run();
  assert.equal(t.events().at(-1).changed, false, '걸음만');
  t.clock.active = [{ runId: 9, state: 'needs_owner', step: '@c' }];
  t.r.svcChanged();
  t.timers.run();
  assert.equal(t.events().at(-1).changed, true, '승인을 기다리기 시작함');
  t.r.svcChanged({ data: true });
  t.timers.run();
  assert.equal(t.events().at(-1).changed, true, '서버가 바뀌었다고 함');
  await t.r.run('svcBots.open', { botId: 4 }, PHONE2);
  t.r.svcChanged({ data: true });
  t.timers.run();
  assert.deepEqual(t.events().slice(-2).map((e) => e.to).sort(), [PHONE, PHONE2]);
});

test('바뀜 알림: 30분 동안 보지 않은 폰과 로그아웃한 뒤에는 보내지 않아요', async () => {
  const t = remote();
  await t.r.run('svcBots.list', {}, PHONE);
  t.clock.at += 30 * 60e3 + 1;
  t.r.svcChanged({ data: true });
  assert.equal(t.timers.list.length, 0);
  await t.r.run('svcBots.list', {}, PHONE);
  t.r.svcChanged({ data: true });
  assert.equal(t.timers.list.length, 1);
  t.r.reset();
  assert.equal(t.timers.list.length, 0, '걸어 둔 알림도 거둬요');
  t.r.svcChanged({ data: true });
  t.timers.run();
  assert.deepEqual(t.events(), []);
});

test('확인할 것(S5P-22): 바깥에서 온 부탁·하지 못한 일·바뀐 기억을 그 봇의 것만 실어요. 다 실을 수 없는 글은 표시 없이 와서 폰에서 승인하지 못해요', async () => {
  const ask = (n, o = {}) => ({ id: `x${n}`, botId: 1, botName: SECRET, provider: 'github', providerLabel: 'GitHub', reason: 'unknown', state: 'pending', createdAt: '2026-12-24T00:00:00Z', extUser: { login: 'kim' }, ref: { label: 'o/r#1', url: 'https://github.com/o/r/issues/1' }, preview: '고쳐 줘', text: '고쳐 줘', context: [], files: [], moreFiles: 0, mark: `m${n}`, sealedPayload: SECRET, ...o });
  const review = { added: 1, removed: 0, lines: [{ t: '+', s: '- 금요일' }], mark: 'mm' };
  const t = setup({
    bots: [bot(1, { memoryReview: true, memoryChanged: review }), bot(2)],
    ext: [ask(1), ask(2, { text: '가'.repeat(30000) }), ask(3, { botId: 2 }), ask(4, { state: 'expired' })],
    inbox: { items: [{ id: 'i1', kind: 'mention', state: 'expired', roomId: 5, createdAt: '2026-12-24T00:00:00Z', messageId: 9, said: { who: '이도윤', text: '배포해 줘' } }, { id: 'i2', kind: 'chat', state: 'pending', ask: '안녕' }] },
  });
  const { todo } = await t.svc.open(1);
  assert.deepEqual(todo.asks.map((a) => [a.id, a.mark, a.cut, a.text?.length]), [['x1', 'm1', undefined, 4], ['x2', undefined, true, undefined], ['x4', 'm4', undefined, 4]]);
  assert.deepEqual(todo.missed, [{ id: 'i1', kind: 'mention', state: 'expired', roomId: 5, createdAt: '2026-12-24T00:00:00Z', said: { who: '이도윤', text: '배포해 줘' } }]);
  assert.deepEqual(todo.memory, review);
  assert.ok(!JSON.stringify(todo).includes(SECRET));
  assert.equal((await t.svc.open(2)).todo.memory, null);
  assert.deepEqual((await t.svc.list()).bots.map((b) => b.asks), [3, 1], '기다리는 부탁 + 바뀐 기억(끝난 부탁은 세지 않음)');
  assert.equal((await t.svc.open(1, 5)).todo, undefined, '더 오래된 쪽에는 싣지 않아요');
  const none = setup({ ext: Object.assign(new Error('not_found'), { status: 404 }) });
  assert.deepEqual((await none.svc.open(1)).todo, { asks: [], missed: [], memory: null }, '연결 기능이 없는 서버');
  await t.svc.retry(1, 'i1');
  await assert.rejects(t.svc.retry(1, 'other'), { code: 'bad_request' }, '그 봇의 것만 다시 보내요');
  await t.svc.memoryOk(1, 'mm');
  assert.deepEqual([t.of('retry'), t.of('memoryOk'), t.of('changed')], [[['retry', 'i1']], [['memoryOk', 1, 'mm']], [['changed', 1]]], 'Mac 화면도 다시 읽게');
});

test('확인할 것이 아주 많아도 봇이 열려요: 확인할 것을 먼저 담고 남은 자리만큼 실행을, 그래도 넘치면 나눠 받아요', async () => {
  const text = '가'.repeat(15000);
  const ext = Array.from({ length: 30 }, (_, n) => ({ id: `x${n}`, botId: 1, provider: 'github', providerLabel: 'GitHub', reason: 'unknown', state: 'pending', createdAt: '2026-12-24T00:00:00Z', extUser: { login: 'kim' }, preview: '고쳐 줘', text, context: [], files: [], moreFiles: 0, mark: `m${n}` }));
  const items = Array.from({ length: 60 }, (_, n) => ({ id: `i${n}`, kind: 'mention', state: 'expired', roomId: 5, createdAt: '2026-12-24T00:00:00Z', messageId: n, said: { who: '이도윤', text: '나'.repeat(300) } }));
  const memoryChanged = { added: 200, removed: 0, lines: Array.from({ length: 200 }, (_, n) => ({ t: '+', s: `- ${n} ${'다'.repeat(90)}` })), mark: 'mm' };
  const t = setup({ bots: [bot(1, { memoryReview: true, memoryChanged })], ext, inbox: { items }, runs: { 1: Array.from({ length: 40 }, (_, n) => run(n + 1, { summary: { text: '라'.repeat(4000) } })) } });
  const first = await t.svc.open(1);
  const size = (v) => Buffer.byteLength(JSON.stringify(v));
  assert.ok(size(first) <= REMOTE_PAGE_BYTES, `한 번에 보낼 수 있는 크기: ${size(first)}`);
  assert.ok(first.runs.length >= 1 && first.more, '지난 실행은 이어서 받아요');
  const got = { asks: [...first.todo.asks], missed: [...first.todo.missed], memory: first.todo.memory };
  for (let rest = first.todo.rest, n = 0; rest !== undefined; n += 1) {
    assert.ok(n < 60, '끝나요');
    const { todo } = await t.svc.todo(1, rest);
    assert.ok(size({ todo }) <= REMOTE_PAGE_BYTES);
    got.asks.push(...todo.asks); got.missed.push(...todo.missed); got.memory ||= todo.memory;
    rest = todo.rest;
  }
  assert.deepEqual([got.asks.map((a) => a.id), got.asks.every((a) => a.text === text), got.missed.map((m) => m.id), got.memory], [ext.map((a) => a.id), true, items.map((i) => i.id), memoryChanged], '하나도 빠지거나 잘리지 않아요');
});

test('바뀐 줄을 다 싣지 못한 기억은 폰에서 [괜찮아요]를 받지 않아요', async () => {
  const t = setup({ bots: [bot(1, { memoryReview: true, memoryChanged: { added: 900, removed: 0, lines: [{ t: '+', s: '- 앞' }], mark: 'mm', cut: true } })] });
  assert.equal((await t.svc.open(1)).todo.memory.cut, true);
  await assert.rejects(t.svc.memoryOk(1, 'mm'), { code: 'mac_only' });
  assert.deepEqual(t.of('memoryOk'), []);
  // 지금 읽지 못한 기억: 확인할 것이 있다는 말만 가고 표시는 없어요
  const unread = setup({ bots: [bot(1, { memoryReview: true, memoryChanged: { lines: [], added: 0, removed: 0, cut: true } })] });
  assert.deepEqual((await unread.svc.open(1)).todo.memory, { lines: [], added: 0, removed: 0, mark: '', cut: true });
  await assert.rejects(unread.svc.memoryOk(1, ''), { code: 'mac_only' });
});

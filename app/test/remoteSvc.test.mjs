// 폰의 서비스 봇 화면이 Mac 에 부탁하는 일(electron/remoteSvc.mjs, 요청은 electron/remoteAi.mjs 의 svcBots.*).
//   · 폰에 싣는 값: 화면에 그리는 것만. 폴더·저장소·지시문·주소·허용 목록은 새지 않아요.
//   · 시키기: 같은 번호(askId)는 한 번만. 멈추기는 이 Mac 에서 도는 그 봇의 일만.
//   · 원격 요청: 동의(service)·번호 모양·스위치, 바뀜 알림은 그 화면을 연 폰에만 1초에 한 번.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
    retryRun: async (...a) => { calls.push(['retryRun', ...a]); if (s.fail) throw s.fail; return { id: 92, state: 'waiting_mac' }; },
    cancel: (runId) => { calls.push(['cancel', runId]); return true; },
  };
  return { s, calls, of: (name) => calls.filter((c) => c[0] === name), svc: createRemoteSvc({ ipc, changed: (id) => calls.push(['changed', id]), session: () => s.session, now: () => s.at }) };
}

test('폰에 싣는 값: 목록·봇 화면 어디에도 폴더·저장소·지시문·주소·허용 목록이 없어요', async () => {
  const doing = { runId: 9, botId: 1, botName: SECRET, inboxId: SECRET, kind: 'chat', state: 'running', step: SECRET, stepCode: '@work', steps: [SECRET], mode: SECRET, platform: 'claude', startedAt: '2026-12-24T00:00:00Z', ask: '봐 줘' };
  const t = setup({
    active: [doing],
    runs: { 1: [run(9, { state: 'running', endedAt: null, summary: null, card: SECRET, askerId: SECRET, lease: SECRET }), run(8, { summary: { text: '끝', ask: '부탁', branch: 'ohabout/sb1-r8', folder: SECRET, files: [SECRET], look: { suggestions: [{ title: '테스트 늘리기', body: '실패한 곳부터', text: SECRET }, { title: '문서 고치기', text: SECRET }], checked: ['@repo'], raw: SECRET }, setups: [{ value: SECRET }] }, marks: { s0: 'asked', reverted: false, note: SECRET }, again: true })] },
    triggers: { 1: [{ id: 3, kind: 'webhook', state: 'on', action: 'ai', url: SECRET, secret: SECRET, connId: SECRET, instructions: '실패하면 알려 줘', events: { channels: [SECRET], words: ['배포'] }, hook: { preset: 'github', lastAt: null, url: SECRET, filter: { events: ['push'], repos: [SECRET] } } }] },
  });
  const list = await t.svc.list();
  const open = await t.svc.open(1);
  assert.ok(!JSON.stringify([list, open, t.svc.active()]).includes(SECRET));
  assert.deepEqual(open.bot, { id: 1, name: '봇 1', photoV: 2, state: 'on', platform: 'claude', thisMac: true, host: 'MacBook Pro', hasHost: true, places: 1, purpose: '빌드를 지켜봐요', next: null, model: '', effort: '', permission: 'ask', whoCanAsk: 'me', rooms: [5], replyConfirm: true, mention: true }, '설정 시트에 보이는 값만(모양이 틀린 영어 이름·부를 수 있는 사람은 싣지 않고 기본값)');
  assert.deepEqual(open.active, [{ runId: 9, botId: 1, kind: 'chat', state: 'running', step: '@work', startedAt: '2026-12-24T00:00:00Z', ask: '봐 줘' }]);
  assert.deepEqual([open.runs[1].summary.look, open.runs[1].summary.setups], [{ n: 2, suggestions: [{ title: '테스트 늘리기', body: '실패한 곳부터' }, { title: '문서 고치기', body: '' }], checked: ['@repo'] }, 1], '둘러보기 제안은 제목·설명과 살펴본 곳(Mac 봇 화면과 같이), 설정 제안은 수만');
  assert.deepEqual([open.runs[1].marks, open.runs[1].again], [{ s0: 'asked', reverted: false }, true], '제안에 답한 표시·되돌린 정리와 [다시 하기]를 둘 수 있는지');
  assert.equal(list.bots[0].last.summary.look.n, 2, '목록의 마지막 일은 제안 수만');
  assert.ok(!('marks' in list.bots[0].last));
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
const WP10_OPS = ['svcBots.suggest', 'svcBots.resendReply', 'svcBots.settings', 'svcBots.trigger', 'svcBots.memory']; // 봇 화면의 나머지(2027-01-02 "폰도 Mac 과 같게")
const SVC_OPS = ['svcBots.list', 'svcBots.open', 'svcBots.todo', 'svcBots.ask', 'svcBots.runNow', 'svcBots.retryRun', 'svcBots.cancel', 'svcBots.noSend', 'svcBots.extAct', 'svcBots.retry', 'svcBots.memoryOk'];

function remote({ grants = [{ provider: 'claude', scope: 'service', roomId: null, version: 1 }] } = {}) {
  const sent = [];
  const calls = [];
  const prefs = { remoteAi: true, remoteApprovals: true };
  const clock = { at: Date.now(), active: [], provider: 'claude' };
  const note = (name, value) => async (...a) => { calls.push([name, ...a]); return value; };
  const svc = {
    list: note('list', { bots: [] }), open: note('open', { runs: [] }), todo: note('todo', { todo: { asks: [], missed: [], memory: null } }), ask: note('ask', { runId: 1 }), runNow: note('runNow', { runId: 2 }), retryRun: note('retryRun', { runId: 3 }), cancel: note('cancel', { stopped: true }), noSend: note('noSend', { ok: true }), extAct: note('extAct', {}), retry: note('retry', { ok: true }), memoryOk: note('memoryOk', { ok: true }), active: () => clock.active,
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

test('요청 열: 보기(다 오지 않은 확인할 것 이어 받기도)·글 보내기·지금 하기·멈추기·자동 실행의 자료를 보내지 않기·확인할 것에 답하기(무시·이번만 승인·다시 보내기·바뀐 기억 괜찮아요)·설정 제안 카드 적용뿐이고, 만들기·설정·연결을 바꾸는 다른 요청은 없어요', async () => {
  assert.deepEqual(REMOTE_OPS.filter((op) => op.startsWith('svcBots.')).sort(), [...SVC_OPS, 'svcBots.revertUpkeep', 'svcBots.runLog', 'svcBots.runPart', 'svcBots.applySetup', ...WP10_OPS].sort());
  const t = remote();
  await t.r.run('svcBots.list', {}, PHONE);
  await t.r.run('svcBots.open', { botId: 4 }, PHONE);
  await t.r.run('svcBots.open', { botId: 4, before: 30 }, PHONE);
  await t.r.run('svcBots.todo', { botId: 4, from: 0 }, PHONE);
  await t.r.run('svcBots.cancel', { botId: 4, runId: 8 }, PHONE);
  await t.r.run('svcBots.ask', SEND, PHONE);
  await t.r.run('svcBots.runNow', { botId: 4, askId: ASK_ID, consentProvider: 'claude' }, PHONE);
  await t.r.run('svcBots.retryRun', { botId: 4, runId: 12, consentProvider: 'claude' }, PHONE);
  await t.r.run('svcBots.noSend', { botId: 4, provider: 'claude', roomId: null }, PHONE);
  await t.r.run('svcBots.noSend', { botId: 4, provider: 'claude', roomId: 50 }, PHONE);
  assert.deepEqual(t.calls.filter((c) => c[0] !== 'provider'), [['list'], ['open', 4, null], ['open', 4, 30], ['todo', 4, 0], ['cancel', 4, 8], ['ask', 4, '고쳐 줘', ASK_ID], ['runNow', 4, ASK_ID], ['retryRun', 4, 12], ['noSend', 4, 'claude', null], ['noSend', 4, 'claude', 50]]);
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
    ['svcBots.open', {}], ['svcBots.open', { botId: '4' }], ['svcBots.open', { botId: 4, before: -1 }], ['svcBots.todo', { botId: 4 }], ['svcBots.todo', { botId: 4, from: -1 }], ['svcBots.cancel', { botId: 4 }], ['svcBots.cancel', { botId: 0, runId: 8 }], ['svcBots.retryRun', { botId: 4, consentProvider: 'claude' }], ['svcBots.retryRun', { botId: 4, runId: -1, consentProvider: 'claude' }],
    ['svcBots.ask', { ...SEND, botId: 1.5 }], ['svcBots.ask', { ...SEND, askId: undefined }], ['svcBots.ask', { ...SEND, askId: '../x' }], ['svcBots.ask', { ...SEND, text: '  ' }], ['svcBots.runNow', { ...SEND, askId: '' }],
    ['svcBots.noSend', { botId: 4, provider: 'claude' }], ['svcBots.noSend', { provider: 'claude', roomId: null }],
  ]) await assert.rejects(t.r.run(op, args, PHONE), { code: 'bad_request' }, `${op} ${JSON.stringify(args)}`);
  assert.deepEqual(t.calls.filter((c) => c[0] !== 'provider'), []);
});

test('보내기 전 확인: 그 봇이 쓰는 에이전트로 묻고, 서비스 봇 동의가 없거나 그사이 에이전트가 바뀌면 보내지 않아요', async () => {
  assert.deepEqual([...SVC_OPS, 'svcBots.runLog'].map((op) => remoteAiScope(op, { botId: 4 })), [null, null, null, 'service', 'service', 'service', null, null, null, 'service', null, null]);
  const t = remote();
  assert.deepEqual(await t.r.run('consent.preflight', { op: 'svcBots.ask', botId: 4 }, PHONE), { provider: 'claude' });
  assert.deepEqual(t.did('provider'), [['provider', 'service', 4]]);
  for (const op of ['svcBots.ask', 'svcBots.runNow', 'svcBots.retry', 'svcBots.retryRun']) {
    await assert.rejects(t.r.run(op, { ...SEND, consentProvider: undefined }, PHONE), { code: 'consent_required' });
    for (const grants of [[], [{ provider: 'claude', scope: 'private', roomId: null, version: 1 }], [{ provider: 'codex', scope: 'service', roomId: null, version: 1 }]]) {
      await assert.rejects(remote({ grants }).r.run(op, SEND, PHONE), { code: 'consent_required' });
    }
    const moved = remote();
    moved.clock.provider = 'codex';
    await assert.rejects(moved.r.run(op, SEND, PHONE), { code: 'consent_changed' });
    assert.deepEqual([moved.did('ask'), moved.did('runNow'), moved.did('retry'), moved.did('retryRun')], [[], [], [], []]);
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
  assert.deepEqual((await t.svc.list()).bots.map((b) => b.ext), [2, 1], '폰 서비스 봇 탭 숫자(Mac 막대 배지와 같게)에는 기다리는 부탁만');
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

test('[다시 하기]: Mac 봇 대화와 같은 ipc.retryRun 으로 그 일을 다시 줄 세우고, 새 실행 번호를 주고 Mac 화면도 다시 읽게 해요', async () => {
  const t = setup();
  assert.deepEqual(await t.svc.retryRun(1, 8), { runId: 92 });
  assert.deepEqual([t.of('retryRun'), t.of('changed')], [[['retryRun', 1, 8]], [['changed', 1]]]);
  t.s.fail = Object.assign(new Error('없는 실행'), { code: 'not_found' });
  await assert.rejects(t.svc.retryRun(1, 9), { code: 'not_found' });
});

// ---------- 설정 제안 카드 적용(폰, svcBots.applySetup)

function setupApply({ settings = { platform: 'claude', permission: 'ask' }, setups, triggers = [], connectors = [], places = [], rooms = [5, 7], members = {}, extOn = true } = {}) {
  const calls = [];
  const b = { id: 1, name: '봇 1', ownerId: 3, rev: 4, places, whoCanAsk: 'me', askList: [], settings };
  const r = run(8, { summary: { text: '이렇게 바꿔 볼까요', setups } });
  const ipc = {
    list: async () => [b, { id: 2, name: '다른 봇', places: [{ roomId: 7 }] }],
    get: async () => b,
    runs: async (id, page) => { calls.push(['runs', id, page]); return [r]; },
    triggers: async () => triggers,
    saveSettings: async (...a) => { calls.push(['saveSettings', ...a]); return b; },
    saveTriggerText: async (...a) => { calls.push(['text', ...a]); return {}; },
    inbox: async () => [], extAsks: async () => [], active: () => [],
  };
  const api = async (method, path, body) => {
    calls.push(['api', method, path, body]);
    if (path.endsWith('/connectors')) return { connectors };
    if (method === 'GET' && path === '/api/rooms') return { rooms: rooms.map((id) => ({ id })) };
    const inRoom = /^\/api\/rooms\/(\d+)\?limit=1$/.exec(path);
    if (method === 'GET' && inRoom) return { members: members[inRoom[1]] || [] };
    if (method === 'POST' && path.endsWith('/triggers')) return { trigger: { id: 31, rev: 0 } };
    return {};
  };
  return { calls, of: (name) => calls.filter((c) => c[0] === name), svc: createRemoteSvc({ ipc, api, features: () => ({ svcBotConnectors: extOn }), changed: (id) => calls.push(['changed', id]) }) };
}
const DAILY = { type: 'schedule', title: '아침 정리', schedule: { every: 'day', time: '09:00', tz: 'Asia/Seoul' }, room: 7, instructions: '어제 바뀐 것을 정리해 줘' };

test('설정 제안: 봇 화면에는 제안마다 폰에서 적용할 수 있는지(open)·이미 그런지(same)·Mac 에서만인지(mac)를 실어요', async () => {
  const t = setupApply({
    setups: [{ type: 'mention' }, { type: 'permission', permission: 'ask' }, { type: 'webhook', preset: 'github', action: 'ai' }, DAILY, { type: 'rule', provider: 'github', groups: ['new'], repos: ['o/web'] }],
  });
  const open = await t.svc.open(1);
  assert.deepEqual(open.runs[0].summary.setups.map((x) => [x.i, x.s.type, x.st, x.join, x.swap]), [
    [0, 'mention', 'open', undefined, undefined], [1, 'permission', 'same', undefined, undefined], [2, 'webhook', 'mac', undefined, undefined], [3, 'schedule', 'open', true, '다른 봇'], [4, 'rule', 'mac', undefined, undefined],
  ], '웹훅(한 번만 보이는 주소)과 연결하지 않은 서비스의 규칙은 Mac 에서, 봇이 없는 채널에 올리면 넣는다고(내 다른 봇이 있으면 바꾼다고) 알려요');
  assert.equal(open.bot.permission, 'ask', '카드가 지금 값과 견줘 그려요');
});

test('설정 제안 적용: 설정과 승인 방식은 한 번에 저장하고, 나머지는 Mac 카드와 같은 요청으로 차례대로 켜요', async () => {
  const t = setupApply({ setups: [DAILY, { type: 'settings', platform: 'codex' }, { type: 'permission', permission: 'acceptEdits' }, { type: 'place', room: 7 }] });
  assert.deepEqual(await t.svc.applySetup(1, 8, [0, 1, 2, 3]), { applied: [0, 1, 2, 3], same: [] });
  assert.deepEqual(t.of('saveSettings'), [['saveSettings', 1, { platform: 'codex', permission: 'acceptEdits', model: '', effort: '' }, 4, {}]]);
  assert.deepEqual(t.of('api').filter((c) => c[1] !== 'GET').map((c) => [c[1], c[2]]), [['PUT', '/api/rooms/7/svc-bots/mine'], ['PUT', '/api/rooms/7/svc-bots/mine'], ['POST', '/api/svc-bots/1/triggers']], '채널에 넣은 다음에 그 채널에 올리는 일');
  assert.deepEqual(t.of('text'), [['text', 1, 31, '어제 바뀐 것을 정리해 줘', 0]]);
  assert.deepEqual(t.of('changed'), [['changed', 1]], 'Mac 화면도 다시 읽어 같은 카드가 끝난 줄로 바뀌어요');
});

test('설정 제안 적용: 넓히는 승인 방식은 폰에서 확인을 받은 것만, Mac 에서만 되는 제안이 섞이면 아무것도 바꾸지 않고, 이미 그런 것은 건너뛰어요', async () => {
  const widen = setupApply({ setups: [{ type: 'permission', permission: 'bypass' }] });
  await assert.rejects(widen.svc.applySetup(1, 8, [0]), { code: 'need_confirm' });
  assert.deepEqual(widen.of('saveSettings'), []);
  await assert.rejects(widen.svc.applySetup(1, 8, [0], true, { approvals: false }), { code: 'approvals_off' }, '폰 승인이 꺼진 Mac 은 확인이 있어도 넓히지 않아요');
  assert.deepEqual(widen.of('saveSettings'), []);
  assert.deepEqual(await widen.svc.applySetup(1, 8, [0], true), { applied: [0], same: [] });
  const mixed = setupApply({ setups: [{ type: 'mention' }, { type: 'webhook', preset: 'generic', action: 'raw' }] });
  await assert.rejects(mixed.svc.applySetup(1, 8, [0, 1]), { code: 'mac_only' });
  assert.deepEqual(mixed.of('api').filter((c) => c[1] !== 'GET'), []);
  const same = setupApply({ setups: [{ type: 'mention' }], triggers: [{ id: 2, kind: 'mention', state: 'on' }] });
  assert.deepEqual(await same.svc.applySetup(1, 8, [0]), { applied: [], same: [0] });
  assert.deepEqual(same.of('api').filter((c) => c[1] !== 'GET'), []);
  const linked = setupApply({ setups: [{ type: 'rule', provider: 'github', groups: ['new'], repos: ['o/web'] }], connectors: [{ provider: 'github', state: 'on' }] });
  assert.deepEqual(await linked.svc.applySetup(1, 8, [0]), { applied: [0], same: [] }, '연결한 서비스의 규칙은 폰에서도 켜요');
  await assert.rejects(setupApply({ setups: [{ type: 'mention' }] }).svc.applySetup(1, 8, [5]), { code: 'bad_request' }, '없는 제안 번호');
  await assert.rejects(setupApply({ setups: [] }).svc.applySetup(1, 8, [0]), { code: 'not_found' });
});

test('설정 제안: Mac 봇 대화와 같은 거름·같은 번호예요. 내 방이 아닌 곳·봇 둔 곳 밖의 사람·연결 기능이 꺼진 규칙은 빠지고, 빠진 것은 적용도 못 해요', async () => {
  const { setupCardsOf } = await import('../core/serviceBotSetup.mjs');
  const setups = [{ type: 'place', room: 99 }, { type: 'mention' }, { type: 'who', whoCanAsk: 'list', people: [8, 40] }, { type: 'rule', provider: 'github', groups: ['new'], repos: ['o/web'] }, { type: 'place', room: 5 }];
  const opts = { setups, places: [{ roomId: 7 }], members: { 7: [{ userId: 3 }, { userId: 8 }, { userId: 9, bot: true }] }, connectors: [{ provider: 'github', state: 'on' }], extOn: false };
  const open = await setupApply(opts).svc.open(1);
  const phone = open.runs[0].summary.setups.map((x) => [x.i, x.s]);
  assert.deepEqual(phone, setupCardsOf(setups, { rooms: [5, 7], people: [8], extOn: false }).map((x) => [x.index, x.setup]), 'Mac ServiceBotChat 의 known(내 방·봇 둔 곳의 사람·연결 기능)과 같아요');
  assert.deepEqual(phone, [[0, { type: 'mention' }], [1, { type: 'who', whoCanAsk: 'list', people: [8] }], [3, { type: 'place', room: 5 }]], '남의 방(99)은 번호에서도 빠지고, 봇 둔 곳 밖의 사람(40)·주인(3)·봇(9)은 빠져요');
  await assert.rejects(setupApply(opts).svc.applySetup(1, 8, [2]), { code: 'bad_request' }, '연결 기능이 꺼진 규칙');
  await assert.rejects(setupApply({ ...opts, setups: [{ type: 'who', whoCanAsk: 'list', people: [40] }] }).svc.applySetup(1, 8, [0]), { code: 'bad_request' }, '사람이 다 빠진 제안');
  const applied = setupApply(opts);
  assert.deepEqual(await applied.svc.applySetup(1, 8, [1, 3]), { applied: [1, 3], same: [] });
  const sent = applied.of('api').filter((c) => c[1] !== 'GET').map((c) => [c[1], c[2], c[3]]);
  assert.deepEqual(sent, [['PUT', '/api/rooms/5/svc-bots/mine', { botId: 1 }], ['PATCH', '/api/svc-bots/1', { whoCanAsk: 'list', askList: [8] }]], '봇 둔 곳 밖의 사람은 넣지 않아요');
});

test('설정 제안 적용(원격): 보내기 동의 없이(AI 로 보내지 않음) 번호 모양을 본 뒤 Mac 에 넘겨요', async () => {
  assert.equal(remoteAiScope('svcBots.applySetup', { botId: 4 }), null);
  const t = remote();
  t.deps.svc.applySetup = async (...a) => { t.calls.push(['applySetup', ...a]); return { applied: [0], same: [] }; };
  assert.deepEqual(await t.r.run('svcBots.applySetup', { botId: 4, runId: 8, picks: [0, 2], widen: true }, PHONE), { applied: [0], same: [] });
  assert.deepEqual(t.did('applySetup'), [['applySetup', 4, 8, [0, 2], true, { approvals: true }]]);
  for (const args of [{ botId: 4, runId: 8 }, { botId: 4, runId: 8, picks: [1, 1] }, { botId: 4, runId: 8, picks: [-1] }, { botId: 4, runId: 8, picks: ['0'] }, { botId: 4, runId: 8, picks: [0], widen: 'yes' }, { botId: 4, picks: [0] }]) {
    await assert.rejects(t.r.run('svcBots.applySetup', args, PHONE), { code: 'bad_request' }, JSON.stringify(args));
  }
  assert.equal(t.did('applySetup').length, 1);
});

test('[다시 하기]의 보내기 허용은 Mac(approveRetry)과 같게 실행마다: 그대로 올리는 자동 실행은 묻지 않고, 채널의 일은 그 채널 것으로, 자동 실행은 자동 실행까지 허용했어야 해요', async () => {
  const s = setup({
    runs: { 1: [run(5, { kind: 'chat', roomId: null }), run(6, { kind: 'mention', roomId: 7 }), run(7, { kind: 'schedule', roomId: 7, triggerId: 3 }), run(8, { kind: 'webhook', roomId: 7, triggerId: 4 })] },
    triggers: { 1: [{ id: 3, kind: 'schedule', action: 'ai' }, { id: 4, kind: 'webhook', action: 'raw' }] },
  });
  assert.deepEqual(await Promise.all([5, 6, 7, 8].map((id) => s.svc.retryGrant(1, id))), [{ roomId: null, auto: false }, { roomId: 7, auto: false }, { roomId: 7, auto: true }, null]);
  await assert.rejects(s.svc.retryGrant(1, 99), { code: 'not_found' });

  const grantsFor = (list, auto = true) => async () => ({ grants: list, auto });
  const plain = { provider: 'claude', scope: 'service', version: 1 };
  const t = remote({ grants: [] });
  t.deps.svc.retryGrant = async (botId, runId) => ({ 5: { roomId: null, auto: false }, 6: { roomId: 7, auto: false }, 7: { roomId: 7, auto: true }, 8: null })[runId];
  // 그대로 올리는 자동 실행: 동의 없이 Mac 에 넘기고, 먼저 묻는 폰에는 묻지 않아도 된다고(none)
  assert.deepEqual(await t.r.run('consent.preflight', { op: 'svcBots.retryRun', botId: 4, runId: 8 }, PHONE), { none: true });
  assert.deepEqual(await t.r.run('svcBots.retryRun', { botId: 4, runId: 8 }, PHONE), { runId: 3 });
  // 채널의 일: 그 채널 것(봇 화면 것만으로는 안 돼요)
  assert.deepEqual(await t.r.run('consent.preflight', { op: 'svcBots.retryRun', botId: 4, runId: 6 }, PHONE), { provider: 'claude', roomId: 7 });
  t.deps.aiConsents = grantsFor([{ ...plain, roomId: null }]);
  await assert.rejects(t.r.run('svcBots.retryRun', { botId: 4, runId: 6, consentProvider: 'claude' }, PHONE), { code: 'consent_required' });
  t.deps.aiConsents = grantsFor([{ ...plain, roomId: 7 }]);
  assert.deepEqual(await t.r.run('svcBots.retryRun', { botId: 4, runId: 6, consentProvider: 'claude' }, PHONE), { runId: 3 });
  // 자동 실행: 자동 실행 표시를 적는 서버면 그 표시가 있는 허용이어야 해요(옛 서버면 표시 없이)
  assert.deepEqual(await t.r.run('consent.preflight', { op: 'svcBots.retryRun', botId: 4, runId: 7 }, PHONE), { provider: 'claude', roomId: 7, auto: true });
  await assert.rejects(t.r.run('svcBots.retryRun', { botId: 4, runId: 7, consentProvider: 'claude' }, PHONE), { code: 'consent_required' });
  t.deps.aiConsents = grantsFor([{ ...plain, roomId: 7 }], false);
  assert.deepEqual(await t.r.run('svcBots.retryRun', { botId: 4, runId: 7, consentProvider: 'claude' }, PHONE), { runId: 3 });
  t.deps.aiConsents = grantsFor([{ ...plain, roomId: 7, auto: true }]);
  assert.deepEqual(await t.r.run('svcBots.retryRun', { botId: 4, runId: 7, consentProvider: 'claude' }, PHONE), { runId: 3 });
  // 봇 화면의 일: 봇 화면 것
  t.deps.aiConsents = grantsFor([{ ...plain, roomId: null }]);
  assert.deepEqual(await t.r.run('svcBots.retryRun', { botId: 4, runId: 5, consentProvider: 'claude' }, PHONE), { runId: 3 });
  assert.deepEqual(t.did('retryRun').map((c) => c[2]), [8, 6, 7, 7, 5]);
});

test('Mac 정보의 기능 표시: [다시 조사 요청](redraft)·서비스 봇 [다시 하기](svcRetry)를 아는 Mac 만 알려, 옛 Mac 이면 폰이 단추를 두지 않아요', async () => {
  const t = remote();
  t.deps.info = async () => ({ device: 'Mac' });
  t.deps.redraft = async () => {};
  const info = await t.r.run('info', {}, PHONE);
  assert.deepEqual([info.redraft, info.svcRetry], [true, true]);
  delete t.deps.redraft;
  delete t.deps.svc.retryRun;
  const old = await t.r.run('info', {}, PHONE);
  assert.deepEqual([old.redraft, old.svcRetry], [undefined, undefined]);
});

// ---------- 봇 화면의 나머지(WP10, 2027-01-02 "서비스 봇은 Mac 과 폰이 같게"): 원본에 보낸 답·올린 글·둘러보기 제안·설정·자동 실행·기억 보기

function setupEdit({ b = {}, runs = [], triggers = [], inbox = [], files = null, members = [{ userId: 3 }, { userId: 8 }, { userId: 9, bot: true }] } = {}) {
  const calls = [];
  const bot1 = { id: 1, name: '봇 1', ownerId: 3, rev: 4, state: 'on', thisMac: true, places: [{ roomId: 5 }], whoCanAsk: 'me', handle: 'bot-one', settings: { platform: 'claude', permission: 'ask', purpose: '빌드' }, ...b };
  const ipc = {
    list: async () => [bot1], get: async () => bot1,
    runs: async () => runs, triggers: async () => triggers, inbox: async () => inbox, extAsks: async () => [], active: () => [],
    ask: async (...a) => { calls.push(['ask', ...a]); return { run: { id: 90 } }; },
    saveSettings: async (...a) => { calls.push(['saveSettings', ...a]); return bot1; },
    resendReply: async (...a) => { calls.push(['resendReply', ...a]); return {}; },
    files: async (...a) => { calls.push(['files', ...a]); return files || { soul: '존댓말', memory: '금요일엔 배포하지 않아요', exists: true }; },
  };
  const api = async (method, path, body) => {
    calls.push(['api', method, path, body]);
    if (method === 'GET' && /^\/api\/rooms\/5\?limit=1$/.test(path)) return { members };
    if (method === 'POST' && path.endsWith('/triggers') && body?.kind === 'mention' && triggers.some((x) => x.kind === 'mention')) throw Object.assign(new Error('있음'), { code: 'svc_mention_exists' });
    return {};
  };
  return { calls, of: (name) => calls.filter((c) => c[0] === name), sent: () => calls.filter((c) => c[0] === 'api' && c[1] !== 'GET').map((c) => [c[1], c[2], c[3]]), svc: createRemoteSvc({ ipc, api, changed: (id) => calls.push(['changed', id]) }) };
}

test('실행에 싣는 것: 원본에 보낸 답의 상태·채널에 올린 글 번호·사용량(봇 화면에만), Mac 이 꺼져 기다리는 일은 언제까지', async () => {
  const done = run(8, { kind: 'webhook', roomId: 5, extReply: 'failed', cardMessageId: 70, usage: { ms: 1200, inputTokens: 10, outputTokens: 5, raw: SECRET }, summary: { text: '끝', resultMessageId: 77 } });
  const t = setup({ runs: { 1: [done, run(9, { state: 'waiting_mac', summary: null, extReply: 'weird' })] }, inbox: { items: [{ runId: 9, expiresAt: '2026-12-25T00:00:00Z' }] } });
  const { runs } = await t.svc.open(1);
  const [v8, v9] = [runs.find((r) => r.id === 8), runs.find((r) => r.id === 9)];
  assert.deepEqual([v8.extReply, v8.cardMessageId, v8.summary.resultMessageId, v8.usage], ['failed', 70, 77, { ms: 1200, inputTokens: 10, outputTokens: 5 }]);
  assert.deepEqual([v9.extReply, v9.until], [undefined, '2026-12-25T00:00:00Z'], '모르는 상태는 싣지 않아요');
  assert.ok(!JSON.stringify(runs).includes(SECRET));
  assert.equal(runView(done, { brief: true }).usage, undefined, '목록의 마지막 일에는 사용량이 없어요');
});

test('기억을 읽지 못한 봇: 확인할 것에 그 줄(바뀐 줄 없이)과 봇 값에 표시', async () => {
  const t = setup({ bots: [bot(1, { memoryLost: true })] });
  const open = await t.svc.open(1);
  assert.equal(open.bot.memoryLost, true);
  assert.deepEqual(open.todo.memory, { lines: [], added: 0, removed: 0, mark: '', lost: true, review: false });
});

test('결과 올릴 곳: 봇을 둔 채널만 받고, 보내기 허용은 그 채널 것으로 물어요(Mac TargetChip·approveService)', async () => {
  const t = setupEdit();
  assert.deepEqual(await t.svc.ask(1, '배포해 줘', 'id-1', 5), { runId: 90 });
  assert.deepEqual(t.of('ask'), [['ask', 1, { text: '배포해 줘', roomId: 5 }, 'id-1']]);
  await assert.rejects(t.svc.ask(1, '배포해 줘', 'id-2', 6), { code: 'bad_request' });
  assert.equal(t.of('ask').length, 1);
  assert.deepEqual(await t.svc.grantFor('svcBots.ask', { botId: 1, roomId: 5 }), { roomId: 5, auto: false });
  assert.equal(await t.svc.grantFor('svcBots.ask', { botId: 1 }), undefined, '봇 화면에만이면 봇 화면 것');
  await assert.rejects(t.svc.grantFor('svcBots.ask', { botId: 1, roomId: 6 }), { code: 'bad_request' });
});

test('확인할 것 [다시 보내기]의 보내기 허용은 그 요청마다(Mac approveRetry): 그대로 올리는 자동 실행은 묻지 않고, 채널·자동 실행은 그것으로', async () => {
  const t = setupEdit({ inbox: [{ id: 'i1', kind: 'mention', roomId: 5 }, { id: 'i2', kind: 'schedule', roomId: 5, triggerId: 3 }, { id: 'i3', kind: 'webhook', roomId: 5, triggerId: 4 }], triggers: [{ id: 3, kind: 'schedule', action: 'ai' }, { id: 4, kind: 'webhook', action: 'raw' }] });
  assert.deepEqual(await Promise.all(['i1', 'i2', 'i3'].map((id) => t.svc.grantFor('svcBots.retry', { botId: 1, id }))), [{ roomId: 5, auto: false }, { roomId: 5, auto: true }, null]);
  await assert.rejects(t.svc.grantFor('svcBots.retry', { botId: 1, id: 'nope' }), { code: 'bad_request' });
});

test('둘러보기 제안 [시키기]·[넘기기]: Mac 이 실행을 다시 읽어 같은 글로 시키고 표시를 달아요. 이미 답했으면 그 표시를, 오래됐거나 없는 제안은 받지 않아요', async () => {
  const look = (o = {}) => run(8, { kind: 'lookaround', endedAt: new Date().toISOString(), summary: { text: '', look: { n: 2, suggestions: [{ title: '테스트 늘리기', body: '실패한 곳부터' }, { title: '문서' }] } }, ...o });
  const t = setupEdit({ runs: [look()] });
  assert.deepEqual(await t.svc.suggest(1, 8, 0, 'asked', 'id-9'), { ok: true, runId: 90 });
  assert.equal(t.of('ask')[0][2].origin, 'look');
  assert.match(t.of('ask')[0][2].text, /테스트 늘리기\n실패한 곳부터$/);
  assert.deepEqual(t.sent(), [['POST', '/api/svc-bots/runs/8/marks', { key: 's0', value: 'asked' }]]);
  assert.deepEqual(await t.svc.suggest(1, 8, 1, 'dismissed', null), { ok: true });
  assert.equal(t.of('ask').length, 1, '넘기기는 시키지 않아요');
  assert.deepEqual(await setupEdit({ runs: [look({ marks: { s0: 'asked' } })] }).svc.suggest(1, 8, 0, 'asked', 'id-9'), { ok: true, mark: 'asked' });
  await assert.rejects(setupEdit({ runs: [look({ endedAt: '2020-01-01T00:00:00Z' })] }).svc.suggest(1, 8, 0, 'asked', 'id-9'), { code: 'not_found' });
  await assert.rejects(t.svc.suggest(1, 8, 5, 'asked', 'id-9'), { code: 'not_found' });
  await assert.rejects(setupEdit({ runs: [run(8)] }).svc.suggest(1, 8, 0, 'asked', 'id-9'), { code: 'not_found' }, '둘러보기가 아닌 실행');
});

test('원본에 [다시 보내기]: 보내지 못한 답만, 그 봇의 실행 Mac 에서만(Mac 봇 홈과 같은 ipc.resendReply)', async () => {
  const t = setupEdit({ runs: [run(8, { extReply: 'failed' }), run(9, { extReply: 'sent' })] });
  assert.deepEqual(await t.svc.resendReply(1, 8), { ok: true });
  assert.deepEqual([t.of('resendReply'), t.of('changed')], [[['resendReply', 1, 8]], [['changed', 1]]]);
  await assert.rejects(t.svc.resendReply(1, 9), { code: 'bad_request' });
  await assert.rejects(t.svc.resendReply(1, 99), { code: 'not_found' });
  await assert.rejects(setupEdit({ b: { thisMac: false }, runs: [run(8, { extReply: 'failed' })] }).svc.resendReply(1, 8), { code: 'not_host' });
});

test('봇 설정: 잠근 설정은 같은 저장(saveSettings)으로, 이름·영어 이름·부를 수 있는 사람은 서버 평문으로. 플랫폼을 바꾸면 모델·추론 강도는 고르지 않음으로', async () => {
  const t = setupEdit();
  const out = await t.svc.settings(1, { platform: 'codex', purpose: '  배포 도우미  ', name: ' 새 이름 ', handle: 'ci-guard' });
  assert.deepEqual(t.of('saveSettings'), [['saveSettings', 1, { platform: 'codex', permission: 'ask', purpose: '배포 도우미', model: '', effort: '' }, 4, {}]]);
  assert.deepEqual(t.sent(), [['PATCH', '/api/svc-bots/1', { name: '새 이름', handle: 'ci-guard' }]]);
  assert.equal(out.bot.id, 1);
  assert.deepEqual(t.of('changed'), [['changed', 1]]);
  const model = setupEdit();
  await model.svc.settings(1, { model: 'opus', effort: 'high' });
  assert.deepEqual(model.of('saveSettings')[0][2], { platform: 'claude', permission: 'ask', purpose: '빌드', model: 'opus', effort: 'high' }, '같은 플랫폼이면 고른 모델 그대로');
});

test('봇 설정: 넓히는 바꾸기(승인 방식 알아서·묻지 않기, 채널 구성원 모두)는 폰에서 확인한 것(widen)만, 선택한 사람은 봇 둔 곳의 사람만, 틀린 칸이 하나라도 있으면 아무것도 바꾸지 않아요', async () => {
  const t = setupEdit();
  await assert.rejects(t.svc.settings(1, { permission: 'auto' }), { code: 'need_confirm' });
  await assert.rejects(t.svc.settings(1, { whoCanAsk: 'room' }), { code: 'need_confirm' });
  assert.deepEqual([t.of('saveSettings'), t.sent()], [[], []]);
  await t.svc.settings(1, { permission: 'bypass' }, true);
  await t.svc.settings(1, { permission: 'acceptEdits' });
  await t.svc.settings(1, { whoCanAsk: 'room' }, true);
  await t.svc.settings(1, { whoCanAsk: 'list', askList: [8] });
  assert.deepEqual(t.of('saveSettings').map((c) => c[2].permission), ['bypass', 'acceptEdits']);
  assert.deepEqual(t.sent(), [['PATCH', '/api/svc-bots/1', { whoCanAsk: 'room' }], ['PATCH', '/api/svc-bots/1', { whoCanAsk: 'list', askList: [8] }]]);
  for (const patch of [{ askList: [9] }, { whoCanAsk: 'list', askList: [3] }, { whoCanAsk: 'list', askList: [40] }, { whoCanAsk: 'list' }, { name: '  ' }, { handle: 'A!' }, { handle: 'a--b' }, { platform: 'nope' }, { permission: 'all' }, { folder: '/x' }, { instructions: 'x' }, {}, null, [], { purpose: 'x'.repeat(301) }, { replyConfirm: 'yes' }, { name: '좋아', folder: '/x' }]) {
    await assert.rejects(setupEdit().svc.settings(1, patch, true), { code: 'bad_request' }, JSON.stringify(patch));
  }
  const locked = setupEdit({ b: { settingsUnsigned: true } });
  await assert.rejects(locked.svc.settings(1, { purpose: 'x' }), { code: 'mac_only' }, '이 Mac 이 확인하지 못한 설정 위에는 적지 않아요');
  await locked.svc.settings(1, { name: '이름만' });
  assert.deepEqual(locked.sent(), [['PATCH', '/api/svc-bots/1', { name: '이름만' }]], '평문 칸은 그대로');
});

test('봇 설정: "폰에서도 승인 받기"가 꺼진 Mac 은 넓히는 바꾸기(승인 방식·채널 구성원 모두·원본 답 확인 끄기)를 확인이 있어도 받지 않고, 좁히는 것·나머지 칸은 그대로 받아요', async () => {
  const t = setupEdit();
  const off = { approvals: false };
  for (const patch of [{ permission: 'auto' }, { permission: 'bypass' }, { whoCanAsk: 'room' }, { replyConfirm: false }, { model: 'opus', permission: 'bypass' }]) {
    await assert.rejects(t.svc.settings(1, patch, true, off), { code: 'approvals_off' }, JSON.stringify(patch));
  }
  assert.deepEqual([t.of('saveSettings'), t.sent()], [[], []], '하나도 저장하지 않아요');
  await assert.rejects(t.svc.settings(1, { replyConfirm: false }), { code: 'need_confirm' }, '승인이 켜졌어도 원본 답 확인 끄기는 폰 확인(widen)과 함께만');
  await t.svc.settings(1, { replyConfirm: false }, true);
  await t.svc.settings(1, { permission: 'acceptEdits', replyConfirm: true, model: 'opus' }, false, off);
  await t.svc.settings(1, { whoCanAsk: 'list', askList: [8] }, false, off);
  assert.deepEqual(t.of('saveSettings').map((c) => [c[2].replyConfirm, c[2].permission]), [[false, 'ask'], [true, 'acceptEdits']]);
  const src = readFileSync(new URL('../electron/remoteAi.mjs', import.meta.url), 'utf8');
  assert.match(src, /d\.svc\.settings\(botId, a\.patch, a\.widen === true, \{ approvals: !!this\.prefs\(\)\.remoteApprovals \}\)/, '원격 요청은 이 Mac 의 폰 승인 스위치를 실어 보내요');
  assert.match(src, /d\.svc\.applySetup\(svcNo\(a\.botId\), svcNo\(a\.runId\), a\.picks, a\.widen === true, \{ approvals: !!this\.prefs\(\)\.remoteApprovals \}\)/);
});

test('자동 실행 켜고 끄기: 번호로 고르면 그것을, 종류로 고르면 있으면 그것 없으면 Mac 처럼 만들어요(둘러보기·기억 정리는 기본 시각). 망가진 시각·멈춘 봇의 되풀이는 켜지 않아요', async () => {
  const t = setupEdit({ triggers: [{ id: 3, kind: 'schedule', state: 'paused' }, { id: 4, kind: 'schedule', state: 'paused', broken: true }, { id: 5, kind: 'mention', state: 'on' }] });
  await t.svc.trigger(1, { triggerId: 3, state: 'on' });
  await t.svc.trigger(1, { kind: 'mention', state: 'paused' });
  await t.svc.trigger(1, { kind: 'lookaround', state: 'on' });
  const sent = t.sent();
  assert.deepEqual(sent.slice(0, 2), [['PATCH', '/api/svc-bots/1/triggers/3', { state: 'on' }], ['PATCH', '/api/svc-bots/1/triggers/5', { state: 'paused' }]]);
  assert.deepEqual([sent[2][0], sent[2][1], sent[2][2].kind, sent[2][2].state, typeof sent[2][2].schedule], ['POST', '/api/svc-bots/1/triggers', 'lookaround', 'on', 'object']);
  await assert.rejects(t.svc.trigger(1, { triggerId: 4, state: 'on' }), { code: 'bad_request' });
  await t.svc.trigger(1, { triggerId: 4, state: 'paused' });
  await assert.rejects(t.svc.trigger(1, { triggerId: 99, state: 'on' }), { code: 'not_found' });
  const paused = setupEdit({ b: { state: 'paused' }, triggers: [{ id: 3, kind: 'schedule', state: 'paused' }] });
  await assert.rejects(paused.svc.trigger(1, { triggerId: 3, state: 'on' }), { code: 'bad_request' });
  await paused.svc.trigger(1, { kind: 'upkeep', state: 'on' });
  assert.equal(paused.sent()[0][2].kind, 'upkeep', '멈춘 봇에서도 둘러보기·기억 정리는 켜요(Mac 과 같음)');
  const fresh = setupEdit({ triggers: [{ id: 6, kind: 'schedule', state: 'paused', targetRoom: 5, action: 'ai' }, { id: 7, kind: 'webhook', state: 'paused', action: 'raw' }] });
  assert.deepEqual(await fresh.svc.grantFor('svcBots.trigger', { botId: 1, kind: 'upkeep', state: 'on' }), { roomId: null, auto: true }, '기억 정리도 AI 로 일해 봇 화면 것으로(Mac approveAuto → autoGrant 와 같음)');
  assert.deepEqual(await fresh.svc.grantFor('svcBots.trigger', { botId: 1, triggerId: 6, state: 'on' }), { roomId: 5, auto: true }, '결과를 올릴 채널 것으로');
  assert.equal(await fresh.svc.grantFor('svcBots.trigger', { botId: 1, triggerId: 7, state: 'on' }), null, '그대로 올리는 웹훅은 AI 를 쓰지 않아 묻지 않아요');
  assert.equal(await fresh.svc.grantFor('svcBots.trigger', { botId: 1, kind: 'lookaround', state: 'paused' }), undefined, '끄는 것은 묻지 않아요');
});

test('기억 보기: 실행 Mac 에서만, 읽기만(폴더를 만들지 않음), 긴 글은 앞부분과 원래 글자 수', async () => {
  const t = setupEdit({ files: { soul: '존댓말', memory: '가'.repeat(400000), exists: true, memoryReview: true } });
  const m = await t.svc.memory(1);
  assert.equal(m.soul.text, '존댓말');
  assert.equal(m.memory.cut, 400000);
  assert.ok(m.memory.text.length < 400000 && m.memory.text.length > 0);
  assert.deepEqual([m.exists, m.review, m.lost], [true, true, false]);
  assert.ok(Buffer.byteLength(JSON.stringify(m)) < REMOTE_PAGE_BYTES);
  assert.deepEqual(t.of('changed'), [], '읽기만 해요');
  await assert.rejects(setupEdit({ b: { thisMac: false } }).svc.memory(1), { code: 'not_host' });
});

test('원격 요청(WP10): 값 모양을 본 뒤 Mac 에 넘기고, 시키는 것·켜는 것만 보내기 동의를 보고, 모르는 옛 Mac 은 bad_op · info.svcEdit 로 알려요', async () => {
  assert.deepEqual([
    remoteAiScope('svcBots.suggest', { action: 'asked' }), remoteAiScope('svcBots.suggest', { action: 'dismissed' }), remoteAiScope('svcBots.trigger', { state: 'on' }), remoteAiScope('svcBots.trigger', { state: 'paused' }),
    remoteAiScope('svcBots.resendReply', {}), remoteAiScope('svcBots.settings', {}), remoteAiScope('svcBots.memory', {}),
  ], ['service', null, 'service', null, null, null, null]);
  const t = remote();
  const note = (name, value) => async (...a) => { t.calls.push([name, ...a]); return value; };
  Object.assign(t.deps.svc, { suggest: note('suggest', { ok: true }), resendReply: note('resendReply', { ok: true }), settings: note('settings', { bot: {} }), trigger: note('trigger', { ok: true }), memory: note('memory', { soul: { text: '' } }), grantFor: async () => undefined });
  await t.r.run('svcBots.suggest', { botId: 4, runId: 8, index: 1, action: 'dismissed' }, PHONE);
  await t.r.run('svcBots.suggest', { botId: 4, runId: 8, index: 0, action: 'asked', askId: ASK_ID, consentProvider: 'claude' }, PHONE);
  await t.r.run('svcBots.resendReply', { botId: 4, runId: 8 }, PHONE);
  await t.r.run('svcBots.settings', { botId: 4, patch: { name: '새 이름' } }, PHONE);
  await t.r.run('svcBots.settings', { botId: 4, patch: { permission: 'auto' }, widen: true }, PHONE);
  await t.r.run('svcBots.trigger', { botId: 4, triggerId: 3, state: 'paused' }, PHONE);
  await t.r.run('svcBots.trigger', { botId: 4, kind: 'lookaround', state: 'on', consentProvider: 'claude' }, PHONE);
  await t.r.run('svcBots.memory', { botId: 4 }, PHONE);
  assert.deepEqual(t.calls.filter((c) => c[0] !== 'provider'), [
    ['suggest', 4, 8, 1, 'dismissed', null], ['suggest', 4, 8, 0, 'asked', ASK_ID], ['resendReply', 4, 8], ['settings', 4, { name: '새 이름' }, false, { approvals: true }], ['settings', 4, { permission: 'auto' }, true, { approvals: true }],
    ['trigger', 4, { triggerId: 3, state: 'paused' }], ['trigger', 4, { kind: 'lookaround', state: 'on' }], ['memory', 4],
  ]);
  const n = t.calls.length;
  for (const [op, args] of [
    ['svcBots.suggest', { botId: 4, runId: 8, index: 10, action: 'dismissed' }], ['svcBots.suggest', { botId: 4, runId: 8, index: 0, action: 'done' }], ['svcBots.suggest', { botId: 4, runId: 8, index: 0, action: 'asked', consentProvider: 'claude' }], ['svcBots.suggest', { botId: 4, index: 0, action: 'dismissed' }],
    ['svcBots.resendReply', { botId: 4 }], ['svcBots.settings', { botId: 4, patch: { name: 'x' }, widen: 'yes' }], ['svcBots.memory', { botId: '4' }],
    ['svcBots.trigger', { botId: 4, state: 'paused' }], ['svcBots.trigger', { botId: 4, triggerId: 3, kind: 'mention', state: 'paused' }], ['svcBots.trigger', { botId: 4, kind: 'schedule', state: 'paused' }], ['svcBots.trigger', { botId: 4, triggerId: 3, state: 'off' }],
  ]) await assert.rejects(t.r.run(op, args, PHONE), { code: 'bad_request' }, `${op} ${JSON.stringify(args)}`);
  assert.equal(t.calls.filter((c) => c[0] !== 'provider').length, n - t.calls.slice(0, n).filter((c) => c[0] === 'provider').length, '틀린 요청은 봇에 닿지 않아요');
  await assert.rejects(t.r.run('svcBots.trigger', { botId: 4, kind: 'lookaround', state: 'on' }, PHONE), { code: 'consent_required' }, '켜는 것은 보내기 동의를 봐요');
  t.deps.info = async () => ({ device: 'Mac' });
  assert.equal((await t.r.run('info', {}, PHONE)).svcEdit, true);
  for (const fn of ['suggest', 'resendReply', 'settings', 'trigger', 'memory']) delete t.deps.svc[fn];
  assert.equal((await t.r.run('info', {}, PHONE)).svcEdit, undefined);
  for (const op of WP10_OPS) await assert.rejects(t.r.run(op, { botId: 4, runId: 8 }, PHONE), { code: 'bad_op' }, op);
});

test('켜는 자동 실행의 보내기 허용(Mac approveAuto): 먼저 묻는 폰에 그 채널·자동 실행 표시로, AI 를 쓰지 않으면 묻지 않아요', async () => {
  const t = remote({ grants: [] });
  t.deps.svc.trigger = async (...a) => { t.calls.push(['trigger', ...a]); return { ok: true }; };
  t.deps.svc.grantFor = async (op, a) => (op === 'svcBots.trigger' && a.state === 'on' ? (a.kind === 'upkeep' ? null : { roomId: 7, auto: true }) : undefined);
  assert.deepEqual(await t.r.run('consent.preflight', { op: 'svcBots.trigger', botId: 4, kind: 'upkeep', state: 'on' }, PHONE), { none: true });
  assert.deepEqual(await t.r.run('svcBots.trigger', { botId: 4, kind: 'upkeep', state: 'on' }, PHONE), { ok: true });
  assert.deepEqual(await t.r.run('consent.preflight', { op: 'svcBots.trigger', botId: 4, triggerId: 3, state: 'on' }, PHONE), { provider: 'claude', roomId: 7, auto: true });
  t.deps.aiConsents = async () => ({ grants: [{ provider: 'claude', scope: 'service', version: 1, roomId: 7, auto: true }], auto: true });
  assert.deepEqual(await t.r.run('svcBots.trigger', { botId: 4, triggerId: 3, state: 'on', consentProvider: 'claude' }, PHONE), { ok: true });
  assert.deepEqual(t.did('trigger').map((c) => c[2]), [{ kind: 'upkeep', state: 'on' }, { triggerId: 3, state: 'on' }]);
});

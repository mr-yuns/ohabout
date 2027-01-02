// 한 일의 나머지(turn.part·turn.entry, docs/remote-ai.md "나머지 받기"): Mac 이 줄여 보낸 단계를 폰이 펼칠 때 받아 Mac 처럼 보여요.
// 다리(bridge/remote.js pagedDoc)·피드(aiFeed.js)는 실제 Mac 코드(remoteAi.mjs)와 이어 보고, 화면(AiSteps.jsx)은 받는 함수만 흉내 내요.
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { e2ee } from '@core/index.mjs';
import { RemoteAi as PhoneRemote } from '../src/bridge/remote.js';
import { ScopeFeed } from '../src/ui/aiFeed.js';
import { soloScope } from '../src/ui/aiState.js';
import { RemoteAi as MacRemote } from '../../app/electron/remoteAi.mjs';
import { load, loadApp, phone } from './support/screen.mjs';

const pair = e2ee.generateKeyPair();
const ME = { userId: 4, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
const MAC = '1'.repeat(24);
const PHONE = 'a'.repeat(24);
const KEY = 'claude:k1';
const quiet = { info() {}, warn() {}, error() {} };

/** 폰과 Mac 을 바로 이어요(소켓만 흉내). log: 첫 쪽의 기록, past: 위로 올려 받는 다음 쪽(cursor 'c1') */
function wire(t, { log = [], past = [], live = null, outputs = {}, agentLog = null } = {}) {
  const asked = [];
  let phoneSide = null;
  const mac = new MacRemote({
    send: (x) => phoneSide.onMessage({ ...x, fromSid: MAC }), me: () => ME, prefs: () => ({ remoteAi: true, remoteApprovals: false }), device: () => 'mac-dev', requireSigned: false, log: quiet,
    deps: {
      aiProvider: () => 'claude',
      aiConsents: async () => ({ grants: [{ provider: 'claude', version: 1, scope: 'private', roomId: null }] }),
      info: async () => ({}), activity: () => null, liveSnapshot: async () => ({ live }),
      soloHistory: async (key, cursor) => { asked.push(cursor); return cursor === 'c1' ? { entries: past, cursor: null } : { entries: log, cursor: past.length ? 'c1' : null }; },
      soloRecent: async () => [], soloKnown: () => true,
      readOutput: (ref) => outputs[ref] || '',
      ...(agentLog ? { agentLog } : {}),
    },
  });
  phoneSide = new PhoneRemote({ me: () => ME, authorizeAi: () => true, timeoutMs: 10e3, send: (x) => { void mac.onMessage({ ...x, fromSid: PHONE }); return true; } });
  phoneSide.onMessage({ type: 'mac_status', macs: [{ sid: MAC, device: 'MacBook', online: true, lastSeen: new Date().toISOString() }] });
  const feed = new ScopeFeed({ remote: phoneSide, scope: soloScope(KEY) });
  feed.running = true;
  t.after(() => feed.stop());
  return { mac, remote: phoneSide, feed, asked };
}

test('다리·피드: 줄인 단계의 나머지와 잘리지 않은 출력을 쪽으로 나눠 받아 잇고, 위로 올려 받은 줄은 그 쪽(cursor)에서 찾아요', async (t) => {
  const read = { id: 'k1', kind: 'tool', tool: 'Read', group: 'read', label: '읽기', target: 'a.js', status: 'done', input: '{"file":"a.js"}', output: '앞부분', full: 'out-1' };
  const w = wire(t, {
    log: [{ id: 'e1', type: 'ai', text: '끝', parts: [read] }],
    past: [{ id: 'o1', type: 'ai', text: '예전 답', parts: [{ ...read, output: '예전 출력', full: undefined }] }],
    outputs: { 'out-1': `${'가'.repeat(150_000)}끝` },
  });
  await w.feed.load();
  const [row] = w.feed.state.entries.filter((e) => e.id === 'e1');
  assert.deepEqual([row.parts[0].more, 'output' in row.parts[0]], [true, false], '읽기 단계는 출력 없이 more 만');
  assert.deepEqual(await w.feed.partData({ entry: 'e1' }, 'p1'), { kind: 'tool', input: '{"file":"a.js"}', output: '앞부분', hasFull: true });
  const whole = await w.feed.partData({ entry: 'e1' }, 'p1', { full: true });
  assert.equal(whole.full, `${'가'.repeat(150_000)}끝`, '한 쪽에 들지 않는 출력도 이어 받음');
  await w.feed.loadOlder();
  assert.equal((await w.feed.partData({ entry: 'o1' }, 'p1')).output, '예전 출력');
  assert.equal(w.asked.at(-1), 'c1', '위로 올려 받은 줄은 그 쪽에서 찾음');
  await assert.rejects(w.feed.partData({ entry: 'e1' }, 'p9'), (e) => e.code === 'gone');
});

test('피드: 보조 에이전트 상세의 단계는 task 자리로 그 에이전트 기록에서 받아요', async (t) => {
  const seen = [];
  const w = wire(t, { agentLog: async (scope, ref) => { seen.push(ref); return { items: [{ id: 'toolu_01', kind: 'tool', tool: 'Read', group: 'read', status: 'done', input: '{"file":"b.js"}', output: 'B 내용' }] }; } });
  await w.feed.load();
  assert.deepEqual(await w.feed.partData({ task: { toolUseId: 'toolu_p', taskId: '' } }, 'toolu_01'), { kind: 'tool', input: '{"file":"b.js"}', output: 'B 내용' });
  assert.deepEqual(seen, [{ taskId: '', toolUseId: 'toolu_p', thread: '', rev: '' }], '빈 번호는 보내지 않음');
});

test('피드: [전체 보기]는 잘린 답 줄을 온 줄로 받아 그 자리에 바꿔 그려요', async (t) => {
  const { withWholes } = await load('ui/AiParts.jsx');
  const text = `${'나'.repeat(25_000)}끝`;
  const w = wire(t, { log: [{ id: 'e2', type: 'ai', text, parts: [{ id: 'x', kind: 'text', text: '먼저' }] }] });
  await w.feed.load();
  const cut = w.feed.state.entries.find((e) => e.id === 'e2');
  assert.deepEqual([cut.cut, cut.more, cut.text.length < text.length], [true, true, true]);
  assert.equal(await w.feed.loadEntry('e2'), true);
  const [shown] = withWholes(w.feed.state.entries, w.feed.state.wholes).filter((e) => e.id === 'e2');
  assert.deepEqual([shown.text, shown.cut, shown.more], [text, undefined, false]);
  // 뒤에 바뀌는 칸(되돌리기 등)은 지금 줄의 것으로, 줄인 칸이 바뀐 새 판이 오면 받은 줄은 버려요
  const swap = (fn) => w.feed.set({ entries: w.feed.state.entries.map((e) => (e.id === 'e2' ? fn(e) : e)) });
  swap((e) => ({ ...e, undo: { files: 1, done: true } }));
  const [later] = withWholes(w.feed.state.entries, w.feed.state.wholes).filter((e) => e.id === 'e2');
  assert.deepEqual([later.text, later.undo], [text, { files: 1, done: true }], '되돌리기는 새 값, 글은 받은 줄');
  swap((e) => ({ ...e, text: `${e.text}더` }));
  const [fresh] = withWholes(w.feed.state.entries, w.feed.state.wholes).filter((e) => e.id === 'e2');
  assert.deepEqual([fresh.more, fresh.cut, fresh.text.length < text.length], [true, true, true], '줄이 바뀌면 다시 [전체 보기]');
  await assert.rejects(w.feed.loadEntry('nope'), (e) => e.code === 'gone');
});

test('다리: 받는 사이 값이 바뀌면(rev) 처음부터 한 번 더, 또 바뀌면 busy. 옛 Mac 의 bad_op 은 그대로 던져요', async () => {
  const remote = new PhoneRemote({ me: () => ME, authorizeAi: () => true, send: () => true });
  remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC, device: 'MacBook', online: true, lastSeen: new Date().toISOString() }] });
  const doc = JSON.stringify({ part: { kind: 'thinking', text: '생각 글' } });
  const halves = [doc.slice(0, 10), doc.slice(10)];
  let round = 0;
  const seen = [];
  remote.request = async (op, args, mac) => {
    seen.push([op, args.page ?? 0, mac]);
    const page = args.page ?? 0;
    if (page === 0) round += 1;
    return { data: halves[page], page, pages: 2, rev: page === 1 && round === 1 ? 'old' : 'new' };
  };
  assert.deepEqual(await remote.turn.part({ kind: 'solo', key: KEY }, { stream: 's1' }, 'th'), { kind: 'thinking', text: '생각 글' });
  assert.deepEqual(seen.map((x) => x[1]), [0, 1, 0, 1], '바뀐 것을 보고 처음부터 다시');
  assert.ok(seen.every((x) => x[2] === MAC), '쪽은 모두 같은 Mac 에');
  remote.request = async (op, args) => ({ data: halves[args.page ?? 0], page: args.page ?? 0, pages: 2, rev: `r${Math.random()}` });
  await assert.rejects(remote.turn.entry({ kind: 'solo', key: KEY }, 'e1'), (e) => e.code === 'busy');
  remote.request = async () => { throw Object.assign(new Error('x'), { code: 'bad_op' }); };
  await assert.rejects(remote.turn.part({ kind: 'room', roomId: 3 }, { entry: 'e1', cursor: 'c' }, 'p1'), (e) => e.code === 'bad_op');
  const sent = [];
  remote.request = async (op, args) => { sent.push([op, args]); return { data: '{"entry":{"id":"e1"}}', page: 0, pages: 1, rev: 'r' }; };
  await remote.turn.entry({ kind: 'room', roomId: 3 }, 'e1', 'c9');
  await remote.turn.part({ kind: 'solo', key: KEY }, { entry: 'e1', cursor: 'c9' }, 'f2', { full: true });
  assert.deepEqual(sent, [['turn.entry', { roomId: 3, entry: 'e1', cursor: 'c9' }], ['turn.part', { key: KEY, entry: 'e1', cursor: 'c9', part: 'f2', full: true }]]);
});

test('다리: 쪽 하나가 잠깐 막히면(속도 제한·늦음·바쁨) 조금 기다렸다 그 쪽만 다시, 두 번까지', async () => {
  const remote = new PhoneRemote({ me: () => ME, authorizeAi: () => true, send: () => true });
  remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC, device: 'MacBook', online: true, lastSeen: new Date().toISOString() }] });
  const doc = JSON.stringify({ part: { kind: 'tool', output: '출력' } });
  const halves = [doc.slice(0, 8), doc.slice(8)];
  const seen = [];
  let fails = ['rate_limited', 'timeout'];
  remote.request = async (op, args) => {
    seen.push(args.page ?? 0);
    if ((args.page ?? 0) === 1 && fails.length) throw Object.assign(new Error('x'), { code: fails.shift() });
    return { data: halves[args.page ?? 0], page: args.page ?? 0, pages: 2, rev: 'r' };
  };
  assert.deepEqual(await remote.turn.part({ kind: 'solo', key: KEY }, { stream: 's1' }, 't1'), { kind: 'tool', output: '출력' });
  assert.deepEqual(seen, [0, 1, 1, 1], '막힌 쪽만 다시');
  fails = ['busy', 'busy', 'busy'];
  await assert.rejects(remote.turn.part({ kind: 'solo', key: KEY }, { stream: 's1' }, 't1'), (e) => e.code === 'busy');
  fails = ['bad_op'];
  seen.length = 0;
  await assert.rejects(remote.turn.part({ kind: 'solo', key: KEY }, { stream: 's1' }, 't1'), (e) => e.code === 'bad_op');
  assert.deepEqual(seen, [0, 1], '다른 실패는 다시 묻지 않음');
});

// ---------- 화면: 펼친 단계가 Mac 처럼

const { TurnParts } = await load('ui/AiSteps.jsx');
const { StepSrc, forgetSteps } = await load('ui/stepData.js');
const h = React.createElement;

async function steps(t, parts, part, locale = 'ko') {
  forgetSteps();
  const v = await phone(t, locale);
  const asked = [];
  const src = { key: 'solo:k|e:e1', part: async (id, o = {}) => { asked.push([id, o.full === true]); return part(id, o); }, whole: null };
  await v.open(() => h(StepSrc.Provider, { value: src }, h(TurnParts, { foldKey: 'e1', parts, mode: 'verbose' })));
  const open = async (i) => { await v.on(v.all('.ai-step-head')[i], 'onClick'); await v.settle(); };
  return { v, asked, open };
}

test('펼친 도구: 명령이 아닌 단계도 입력과 결과를 Mac 에서 받아 보이고, 주소는 눌러 열며 [전체 보기]는 잘리지 않은 출력', async (t) => {
  const parts = [{ id: 'p1', kind: 'tool', tool: 'WebFetch', group: 'web', label: '웹 읽기', target: 'a.dev', status: 'done', url: 'https://a.dev/doc', more: true }];
  const { v, asked, open } = await steps(t, parts, (id, o) => (o.full ? { kind: 'tool', full: '전체 출력 끝' } : { kind: 'tool', input: '{"url":"https://a.dev/doc"}', output: '본문 https://a.dev/next 참고', hasFull: true }));
  const opened = [];
  globalThis.window.room = { ...(globalThis.window.room || {}), openExternal: (u) => opened.push(u) };
  assert.deepEqual(asked, [], '펼치기 전에는 받지 않음');
  await open(0);
  assert.deepEqual(asked, [['p1', false]]);
  assert.match(v.text(), /\{"url":"https:\/\/a\.dev\/doc"\}[\s\S]*결과[\s\S]*본문 https:\/\/a\.dev\/next 참고/);
  assert.deepEqual(v.all('.ai-step-link').map((a) => a.textContent), ['https://a.dev/next']);
  await v.on(v.all('.ai-step-link')[0], 'onClick');
  await v.on(v.all('.ai-step-open')[0], 'onClick');
  assert.deepEqual(opened, ['https://a.dev/next', 'https://a.dev/doc'], '출력 속 주소와 웹 [열기]');
  await v.press('전체 보기');
  assert.deepEqual(asked.at(-1), ['p1', true]);
  assert.match(v.text(), /전체 출력 끝/);
});

test('펼친 생각·고친 파일: 생각 글은 받아서 마크다운으로, 작은 diff 는 받은 그대로 줄 번호와 +/− 로(Mac DiffText 와 같음)', async (t) => {
  const parts = [
    { id: 'p1', kind: 'thinking', done: true, title: '계획', more: true },
    { id: 'p2', kind: 'diff', file: 'a.js', added: 1, removed: 1, status: 'done', diff: '@@ -3,2 +3,2 @@\n-old\n+new\n same' },
  ];
  const { v, asked, open } = await steps(t, parts, () => ({ kind: 'thinking', text: '## 먼저\n파일을 봐요' }), 'en');
  await open(0);
  assert.match(v.text(), /먼저[\s\S]*파일을 봐요/);
  assert.deepEqual(v.all('.md-h').map((x) => [x.tagName, x.textContent]), [['H2', '먼저']], '생각 글의 제목도 Mac 처럼 h1~h6');
  await open(1);
  assert.deepEqual(asked, [['p1', false]], '받은 diff 는 다시 묻지 않음');
  assert.deepEqual(v.all('.step-diff-row').map((r) => r.className.replace('step-diff-row', '').trim() || 'ctx'), ['hunk', 'del', 'add', 'ctx']);
  const add = v.all('.step-diff-row').find((r) => /\badd\b/.test(r.className));
  assert.deepEqual([...add.childNodes].map((x) => x.textContent), ['', '3', '+', 'new'], '옛 줄 번호 없음 · 새 줄 3 · + · 글');
  assert.equal(v.all('.step-diff').length, 1);
});

test('실행 중인 명령: 받은 출력보다 지금 온 출력이 길면 지금 것을, 끝나면 다시 받아요(반쯤 받은 것을 남겨 두지 않음)', async (t) => {
  forgetSteps();
  const v = await phone(t);
  const asked = [];
  const src = { key: 'solo:k|s:s1', part: async (id) => { asked.push(id); return { kind: 'tool', input: 'npm test', output: asked.length === 1 ? 'one' : 'one\ntwo\nthree\nfinal' }; }, whole: null };
  let cur = { id: 't1', kind: 'tool', tool: 'Bash', group: 'command', label: '명령 실행', target: 'npm test', status: 'running', input: 'npm test', output: 'one\ntwo', more: true };
  const View = () => h(StepSrc.Provider, { value: src }, h(TurnParts, { foldKey: 's1', parts: [cur], mode: 'verbose' }));
  await v.open(View);
  if (!/two/.test(v.text())) { await v.on(v.all('.ai-step-head')[0], 'onClick'); await v.settle(); }
  assert.deepEqual(asked, ['t1']);
  assert.match(v.text(), /one[\s\S]*two/, '받은 것(one)보다 긴 지금 출력');
  cur = { ...cur, status: 'done', output: 'one\ntwo\nthree' };
  await v.open(View);
  await v.settle();
  assert.deepEqual(asked, ['t1', 't1'], '끝나면 다시 받음');
  assert.match(v.text(), /final/);
  cur = { ...cur };
  await v.open(View);
  await v.settle();
  assert.equal(asked.length, 2, '끝난 조각은 받아 둔 것을 씀');
});

test('스스로 이어 답한 차례: 앞 답 줄에서 이어 온 단계는 원래 줄에서 원래 번호로 받아요(번호가 겹쳐 바뀐 것도)', async (t) => {
  forgetSteps();
  const { carriedParts } = await loadApp('src/lib/turnProgress.js'); // 화면과 같은 모듈(옆에 둔 원래 자리를 같이 봄)
  const { TurnData } = await load('ui/stepData.js');
  const v = await phone(t);
  const asked = [];
  const data = { key: 'solo:k|mac', part: async (at, id) => { asked.push([at, id]); return { kind: 'tool', input: '{"pattern":"x"}', output: `OUT-${id}` }; }, entry: async () => {} };
  const before = { id: 'e1', type: 'ai', text: '잠깐 기다릴게요', parts: [{ id: 'p1', kind: 'tool', tool: 'Grep', group: 'search', label: '찾기', target: 'x', status: 'done', more: true }, { id: 'p2', kind: 'tool', tool: 'Glob', group: 'search', label: '찾기', target: 'y', status: 'done', more: true }] };
  const now = [{ id: 'p1', kind: 'tool', tool: 'Read', group: 'read', label: '읽기', target: 'a.js', status: 'done', more: true }];
  const parts = [...carriedParts(before, now), ...now];
  const src = { key: 'solo:k|mac|s:s2', part: async (id) => { asked.push(['stream', id]); return { kind: 'tool', output: 'LIVE' }; }, whole: null };
  await v.open(() => h(TurnData.Provider, { value: data }, h(StepSrc.Provider, { value: src }, h(TurnParts, { foldKey: 's2', parts, mode: 'verbose' }))));
  const heads = v.all('.ai-step-head');
  await v.on(heads[0], 'onClick'); await v.settle();
  await v.on(heads[1], 'onClick'); await v.settle();
  await v.on(heads[2], 'onClick'); await v.settle();
  assert.deepEqual(asked, [[{ entry: 'e1' }, 'p1'], [{ entry: 'e1' }, 'p2'], ['stream', 'p1']], '앞 줄의 p1(겹쳐 e1/p1 로 바뀜)·p2 는 e1 에서, 지금 차례의 p1 은 차례에서');
  assert.match(v.text(), /OUT-p1[\s\S]*OUT-p2[\s\S]*LIVE/);
});

test('받지 못하면: 옛 Mac·지워진 줄은 Mac 에서 보라는 한 줄, 그 밖의 실패는 다시 시도할 수 있는 줄', async (t) => {
  const parts = [{ id: 'p1', kind: 'tool', tool: 'Grep', group: 'search', label: '찾기', target: 'x', status: 'done', more: true }, { id: 'p2', kind: 'tool', tool: 'Bash', group: 'command', label: '명령 실행', target: 'ls', status: 'done', input: 'ls', output: 'a', more: true }];
  const { v, open } = await steps(t, parts, (id) => { throw Object.assign(new Error('x'), { code: id === 'p1' ? 'bad_op' : 'timeout' }); });
  await open(0);
  assert.match(v.text(), /전체는 Mac에서 볼 수 있어요\./);
  await open(1);
  assert.match(v.text(), /\$ ls[\s\S]*결과[\s\S]*a/, '받지 못해도 바로 온 명령과 출력은 그대로');
  assert.equal(v.all('.fail-row').length, 1);
});

test('보조 에이전트 줄의 통계와 4칸 그림 줄은 Mac 과 같아요', async (t) => {
  const parts = [{ id: 'p1', kind: 'tool', tool: 'Task', group: 'agent', label: '보조 에이전트', target: '점검', status: 'done', stats: { tools: 12, ms: 65_000 } }];
  const { v } = await steps(t, parts, () => ({}));
  assert.match(v.text(), /도구 12번 · 1분 5초/);
  const src = (await import('node:fs')).readFileSync(new URL('../src/ui/AiParts.jsx', import.meta.url), 'utf8');
  assert.match(src, /const LINE_CELLS = 4;/);
});

test('답 줄: 잘린 답의 [전체 보기]는 그 줄을 받고, 참고 자료는 칩으로, 실패의 자세한 글은 접은 [자세히]로(옛 Mac 은 지금처럼)', async (t) => {
  const { AiEntry } = await load('ui/AiParts.jsx');
  const { TurnData } = await load('ui/stepData.js');
  const v = await phone(t);
  const got = [];
  const data = { key: 'solo:k', part: async () => ({}), entry: async (id) => { got.push(id); } };
  const draw = (e) => v.open(() => h(TurnData.Provider, { value: data }, h(AiEntry, { e, ai: 'claude', me: null, last: false })));
  await draw({ id: 'e1', type: 'ai', text: '앞부분', cut: true, more: true, refs: [{ kind: 'url', text: 'https://a.dev/guide' }, { kind: 'file', text: 'src/a.js' }, { kind: 'search', text: '설정 방법' }] });
  await v.press('전체 보기');
  assert.deepEqual(got, ['e1']);
  assert.match(v.text(), /참고 자료/);
  assert.deepEqual(v.all('.ai-ref').map((x) => [x.tagName, x.textContent]), [['A', 'a.dev/guide'], ['SPAN', 'src/a.js'], ['SPAN', '설정 방법']]);
  await draw({ id: 'e2', type: 'ai', text: '앞부분', cut: true });
  assert.equal(v.button('전체 보기'), null, '옛 Mac(more 없음)은 버튼 없이');
  assert.match(v.text(), /전체는 Mac에서 볼 수 있어요\./);
  await draw({ id: 'e3', type: 'error', text: '실행하지 못했어요.', detail: 'Error: spawn ENOENT' });
  assert.equal(v.all('.ai-err-detail').length, 1);
  assert.match(v.text(), /자세히[\s\S]*spawn ENOENT/);
});

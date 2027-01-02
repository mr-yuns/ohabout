// 서비스 봇 실행이 한 일(agent-parity WP4b): 실행기가 차례마다 실행부의 조각을 실행 기록에 남기는 모양(electron/serviceBots/runParts.mjs)과
// 폰이 그것을 받는 원격 요청(svcBots.runLog 첫 쪽의 turn, svcBots.runPart).
//   · 답 글은 빼고(결과 글로 따로 남음), 도는 것은 닫고, 차례마다 번호 앞머리를 붙이고, 비밀값은 가려요.
//   · 주인이 시킨 주인 방식 실행(keep)만 그림·긴 출력 전체를 디스크 보관소로 옮기고, 아니면 그림은 메모리 참조 그대로·출력 전체 참조는 버려요.
//   · 기록에 쓸 때는 400개·finalParts 바이트 상한 안으로.
//   · 원격: 첫 쪽에 기록 줄과 같은 모양(p1…)의 turn, runPart 는 turn.part 와 같은 쪽 나누기로 한 일 하나(그 봇이 내 봇인지 먼저 확인), whole 은 f1… 전체.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as e2ee from '../core/e2ee.mjs';
import { openSigned, sealSigned } from '../core/remote.mjs';
import { configureAiStore, setAiStoreScope, aiStoreDir, keepImage, keepText, readText, imageBytes } from '../electron/ai/aiStore.mjs';
import { RUN_PARTS_MAX, RUN_PARTS_BUDGET, roundParts, runLogParts } from '../electron/serviceBots/runParts.mjs';
import { RemoteAi, REMOTE_OPS } from '../electron/remoteAi.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const TOKEN = `ghp_${'a1B2c3D4e5'.repeat(4)}`;
function fakeSafeStorage() {
  const mask = (buf) => Buffer.from(buf).map((b, i) => b ^ (0x5a + (i % 7)));
  return { isEncryptionAvailable: () => true, encryptString: (text) => mask(Buffer.from(text, 'utf8')), decryptString: (buf) => mask(buf).toString('utf8') };
}
const turnOf = () => [
  { id: 'k1', kind: 'thinking', text: '무엇을 볼지 생각해요', startedAt: 1, done: false },
  { id: 't1', kind: 'text', text: '시험을 돌려 볼게요' },
  { id: 'c1', kind: 'tool', tool: 'Bash', label: '명령', target: 'npm test', group: 'command', input: `GITHUB_TOKEN=${TOKEN} npm test`, output: '통과 12', status: 'done' },
  { id: 'a1', kind: 'tool', tool: 'Task', label: '보조 에이전트', target: '조사', group: 'agent', status: 'running' },
  { id: 'c2', kind: 'tool', tool: 'Read', label: '읽기', target: 'a.js', group: 'read', input: '{"path":"/r/a.js"}', output: '내용', status: 'done', parent: 'a1' },
  { id: 'd1', kind: 'diff', file: 'a.js', added: 1, removed: 1, diff: '@@ -1 +1 @@\n-a\n+b', status: 'done' },
  { id: 't2', kind: 'text', text: '모두 고쳤어요' },
];

test('roundParts: 답 글은 빼고, 도는 것은 닫고, 차례 앞머리를 붙이고(부모도), 비밀값은 가려요', () => {
  const out = roundParts(turnOf(), '모두 고쳤어요', { round: 2 });
  assert.deepEqual(out.map((p) => p.id), ['r2.k1', 'r2.t1', 'r2.c1', 'r2.a1', 'r2.c2', 'r2.d1'], '끝의 답 글(t2)은 결과 글로 따로 남아 빼요');
  assert.equal(out.find((p) => p.id === 'r2.c2').parent, 'r2.a1');
  assert.equal(out.find((p) => p.id === 'r2.a1').status, 'stopped', '끝난 차례에 도는 도구는 멈춘 것으로');
  assert.equal(out.find((p) => p.id === 'r2.k1').done, true);
  const cmd = out.find((p) => p.id === 'r2.c1');
  assert.ok(!cmd.input.includes(TOKEN) && cmd.input.includes('npm test'), `토큰은 가림: ${cmd.input}`);
  assert.deepEqual(roundParts([], 'x'), []);
  assert.deepEqual(roundParts(null, 'x'), []);
});

test('roundParts: keep 이 아니면 출력 전체 참조는 버리고 그림은 메모리 참조 그대로, keep 이면 둘 다 디스크 보관소로 옮겨요', async () => {
  configureAiStore(mkdtempSync(join(tmpdir(), 'svc-parts-')), { safeStorage: fakeSafeStorage() });
  await setAiStoreScope('http://room.example', 1);
  const pic = keepImage(PNG, { persist: false });
  const full = keepText('아주 긴 출력', { persist: false });
  assert.ok(pic && full);
  assert.equal(existsSync(join(aiStoreDir(), pic.ref)), false, '처음에는 메모리에만');
  const tool = { id: 'c1', kind: 'tool', tool: 'Bash', label: '명령', group: 'command', input: 'ls', output: '…', status: 'done', images: [pic], full };
  const loose = roundParts([tool], '', { round: 0, keep: false })[0];
  assert.equal(loose.full, undefined, '남의 글이 실리는 실행은 출력 전체를 디스크에 두지 않아요');
  assert.deepEqual(loose.images, [pic]);
  const box = { images: 0, fulls: 0 };
  const kept = roundParts([tool], '', { round: 1, keep: true, box })[0];
  assert.equal(kept.images.length, 1);
  assert.ok(existsSync(join(aiStoreDir(), kept.images[0].ref)), '그림은 디스크 보관소에');
  assert.equal(imageBytes(kept.images[0].ref).mime, 'image/png');
  assert.ok(existsSync(join(aiStoreDir(), kept.full)));
  assert.equal(readText(kept.full), '아주 긴 출력');
  assert.deepEqual(box, { images: 1, fulls: 1 });
  const gone = roundParts([{ ...tool, images: [{ ref: `${'0'.repeat(64)}.png`, mime: 'image/png' }], full: `${'0'.repeat(64)}.txt` }], '', { keep: true })[0];
  assert.equal(gone.images, undefined, '옮기지 못한 그림은 빼요');
  assert.equal(gone.full, undefined);
  await setAiStoreScope(null, null);
  configureAiStore('');
});

test('roundParts: 주소·이름표·할 일·질문·답의 글, 잘릴 긴 출력(자르기 전에), 보관하는 출력 전체도 가려요', async () => {
  configureAiStore(mkdtempSync(join(tmpdir(), 'svc-mask-')), { safeStorage: fakeSafeStorage() });
  await setAiStoreScope('http://room.example', 1);
  try {
    const long = `${'x'.repeat(5000)} ${TOKEN} ${'y'.repeat(5000)}`;
    const full = keepText(long, { persist: false });
    const parts = [
      { id: 'w1', kind: 'tool', tool: 'WebFetch', label: `열기 ${TOKEN}`, target: 'x', url: `https://a.test/?access_token=${TOKEN}`, group: 'web', output: long, full, status: 'done' },
      { id: 'todo', kind: 'todo', items: [{ text: `토큰 ${TOKEN} 바꾸기`, status: 'pending' }] },
      { id: 'q1', kind: 'question', title: `물음 ${TOKEN}`, questions: [{ question: `이 값 ${TOKEN}?`, options: [{ label: TOKEN }] }], answers: { a: TOKEN } },
    ];
    const out = roundParts(parts, '', { round: 0, keep: true, box: { images: 0, fulls: 0 } });
    const text = JSON.stringify(out);
    assert.ok(!text.includes(TOKEN), '조각 어디에도 토큰 원문이 없음');
    const w = out.find((p) => p.id === 'r0.w1');
    assert.ok(w.full, '출력 전체는 디스크로 옮겨요');
    assert.ok(!readText(w.full).includes(TOKEN), '보관한 출력 전체도 가린 것');
  } finally {
    await setAiStoreScope(null, null);
    configureAiStore('');
  }
});

test('runLogParts: 마지막 400개를 바이트 상한 안으로 줄여요', () => {
  const many = Array.from({ length: RUN_PARTS_MAX + 50 }, (_, i) => ({ id: `r0.c${i}`, kind: 'tool', tool: 'Bash', label: '명령', group: 'command', input: 'x'.repeat(500), output: 'y'.repeat(3000), status: 'done' }));
  const out = runLogParts(many);
  assert.equal(out.length, RUN_PARTS_MAX);
  assert.equal(out[0].id, 'r0.c50', '앞쪽을 빼요');
  assert.ok(JSON.stringify(out).length <= RUN_PARTS_BUDGET * 1.2, `${JSON.stringify(out).length}`);
  assert.deepEqual(runLogParts(undefined), []);
});

// ---------- 원격(폰)
const pair = e2ee.generateKeyPair();
const ME = { userId: 3, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
const PHONE = 'a'.repeat(24);
function remote({ logs = {}, host = true, owned = true } = {}) {
  const sent = [];
  const reads = [];
  const deps = {
    info: async () => ({ device: 'Mac' }),
    svcRunLog: async (botId, runId, o = {}) => {
      reads.push([botId, runId, !!o.owned]);
      if (o.owned && !owned) throw Object.assign(new Error('없는 봇'), { code: 'no_svc_bot', remote: true });
      return { host, log: logs[`${botId}:${runId}`] || null };
    },
    readOutput: (ref) => (ref === 'full-ref' ? '전체 출력 끝까지' : ''),
  };
  const r = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, prefs: () => ({ remoteAi: true, remoteApprovals: true }), deps, timers: { set: (fn) => ({ fn }), clear: () => {} }, log: { info() {}, warn() {}, error() {} } });
  const ask = async (op, args) => {
    const { id, body } = sealSigned({ op, args }, ME, { dir: 'p2m' });
    await r.onMessage({ type: 'remote', id, fromSid: PHONE, body });
    const m = sent.find((x) => openSigned(x.body, ME, { id: x.id, dir: 'm2p' }).value.re === id);
    return openSigned(m.body, ME, { id: m.id, dir: 'm2p' }).value;
  };
  // turn.part 와 같이 쪽을 차례로 받아 이어 붙여요(폰 pagedDoc)
  const doc = async (args) => {
    const first = await ask('svcBots.runPart', args);
    if (!first.ok) return first;
    let all = first.value.data;
    for (let page = 1; page < first.value.pages; page++) all += (await ask('svcBots.runPart', { ...args, page })).value.data;
    return { ok: true, value: JSON.parse(all) };
  };
  return { ask, doc, reads };
}
const storedLog = (parts) => ({ steps: ['@work'], text: '모두 고쳤어요', result: 'done', parts });
const recorded = () => roundParts(turnOf().map((p) => (p.id === 'c2' ? { ...p, full: 'full-ref', output: '앞…뒤' } : p)), '모두 고쳤어요', { round: 0, keep: false }).map((p) => (p.id === 'r0.c2' ? { ...p, full: 'full-ref' } : p));

test('svcBots.runLog 첫 쪽: 한 일을 기록 줄과 같은 모양(p1…)으로 싣고, 그 봇이 내 봇인지 먼저 확인해요. 조각이 없는 옛 기록은 turn 없음', async () => {
  const t = remote({ logs: { '7:12': storedLog(recorded()), '7:13': storedLog(undefined) } });
  const first = (await t.ask('svcBots.runLog', { botId: 7, runId: 12 })).value;
  const turn = first.log.turn;
  assert.ok(turn, 'turn 이 실려요');
  assert.deepEqual(turn.parts.map((p) => p.id), turn.parts.map((_, i) => `p${i + 1}`));
  assert.deepEqual(turn.parts.map((p) => p.kind), ['thinking', 'text', 'tool', 'tool', 'tool', 'diff']);
  const sub = turn.parts.find((p) => p.target === 'a.js' && p.kind === 'tool');
  assert.equal(sub.parent, turn.parts.find((p) => p.group === 'agent').id, '부모 번호도 폰 쪽 번호로');
  assert.equal(sub.more, true, '읽기 도구의 입력·출력은 펼칠 때 받아요');
  assert.equal(turn.parts.find((p) => p.kind === 'thinking').more, true);
  assert.equal(turn.parts.find((p) => p.kind === 'diff').diff, '@@ -1 +1 @@\n-a\n+b', '작은 diff 는 바로');
  assert.ok(!JSON.stringify(turn).includes(TOKEN));
  assert.deepEqual(t.reads, [[7, 12, true]], '첫 쪽은 내 봇인지 확인하며 읽어요');
  assert.equal((await t.ask('svcBots.runLog', { botId: 7, runId: 13 })).value.log.turn, undefined);
  assert.equal((await remote({ owned: false, logs: { '7:12': storedLog(recorded()) } }).ask('svcBots.runLog', { botId: 7, runId: 12 })).error.code, 'no_svc_bot', '남의 봇·지운 봇이면 주지 않아요');
});

test('svcBots.runPart: 한 일 하나의 나머지(입력·출력·전체 출력·생각·diff), whole 은 f1… 전체. 번호·값이 틀리면 bad_request, 없으면 gone·not_host', async () => {
  assert.ok(REMOTE_OPS.includes('svcBots.runPart'));
  const t = remote({ logs: { '7:12': storedLog(recorded()) } });
  const turn = (await t.ask('svcBots.runLog', { botId: 7, runId: 12 })).value.log.turn;
  const readId = turn.parts.find((p) => p.target === 'a.js' && p.kind === 'tool').id;
  const read = await t.doc({ botId: 7, runId: 12, part: readId });
  assert.equal(read.value.part.kind, 'tool');
  assert.equal(read.value.part.input, '{"path":"/r/a.js"}');
  assert.equal(read.value.part.hasFull, true);
  const whole = await t.doc({ botId: 7, runId: 12, part: readId, full: true });
  assert.equal(whole.value.part.full, '전체 출력 끝까지');
  const think = await t.doc({ botId: 7, runId: 12, part: turn.parts.find((p) => p.kind === 'thinking').id });
  assert.equal(think.value.part.text, '무엇을 볼지 생각해요');
  const all = await t.doc({ botId: 7, runId: 12, whole: true });
  assert.deepEqual(all.value.turn.parts.map((p) => p.id), turn.parts.map((_, i) => `f${i + 1}`));
  const fRead = all.value.turn.parts.find((p) => p.target === 'a.js' && p.kind === 'tool').id;
  assert.equal((await t.doc({ botId: 7, runId: 12, part: fRead })).value.part.input, '{"path":"/r/a.js"}', '[전체 보기]로 받은 번호로도 찾아요');
  assert.ok(t.reads.every(([, , owned]) => owned), '쪽마다 내 봇인지 확인하며 읽어요');
  for (const args of [{ botId: 7, runId: 12 }, { botId: 7, runId: 12, part: 'x1' }, { botId: 7, runId: 12, part: 'p0' }, { botId: 0, runId: 12, part: 'p1' }, { botId: 7, runId: 12, part: 'p1', full: 'yes' }, { botId: 7, runId: 12, whole: 1 }, { botId: 7, runId: 12, part: 'p1', page: 64 }]) {
    assert.equal((await t.ask('svcBots.runPart', args)).error.code, 'bad_request', JSON.stringify(args));
  }
  assert.equal((await t.ask('svcBots.runPart', { botId: 7, runId: 12, part: 'p99' })).error.code, 'gone');
  assert.equal((await remote({ host: true }).ask('svcBots.runPart', { botId: 7, runId: 12, part: 'p1' })).error.code, 'gone');
  assert.equal((await remote({ host: false }).ask('svcBots.runPart', { botId: 7, runId: 12, part: 'p1' })).error.code, 'not_host');
  assert.equal((await remote({ owned: false, logs: { '7:12': storedLog(recorded()) } }).ask('svcBots.runPart', { botId: 7, runId: 12, part: readId })).error.code, 'no_svc_bot');
  assert.equal((await t.ask('info', {})).value.svcRunParts, true, '폰이 펼친 단계의 나머지를 물을 수 있는 Mac 인지 알아요');
});

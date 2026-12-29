// 한도 뒤 이어 가기(설계 agent-visibility PR 3) — 조정부 통합: 내 말이 한도로 실패하면 기다림이 걸리고, 풀리면 이어 가기 말이 보통 요청과 같은 줄을 타며
// (승인은 평소처럼 묻고), 기록에는 사람 말풍선 대신 안내 줄이 남습니다. 사람이 그사이 말을 보내면 기다림이 끝납니다. 실제 AI 는 부르지 않습니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeServer, fakeDisk, sleep, until } from './support/flowHarness.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { LimitWaits, RESUME_PROMPT } from '../electron/limitWait.mjs';
import { ownError } from '../electron/ai/ownError.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const me = { id: 1, name: '윤시험', email: 'me@test.local' };

function start(runner, { approval = async () => 'deny' } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'ohabout-limit-'));
  const work = join(home, 'work', 'shop');
  mkdirSync(work, { recursive: true });
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'claude' }], flow: false, title: '주문' });
  const disk = fakeDisk({});
  const conn = server.connect(me);
  const store = new SoloStore(join(home, 'solo-meta'));
  store.setScope('http://test.local', me.id);
  const saved = { list: [] };
  let fireNow = null;
  const orch = new Orchestrator({
    connection: conn, askApproval: approval, deviceId: 'd1', liveDelay: 5, stuckGraceMs: 80, undoDir: join(home, 'undo'),
    deps: {
      store: disk.store, logs: disk.logs, runners: { claude: runner, codex: runner },
      limitStore: { load: () => saved.list, save: (l) => { saved.list = l; } },
      sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {} },
      solo: { store, api: { listClaude: async () => [], listCodex: async () => [], claudeElsewhere: async () => [] }, home, confirm: async () => ({ ok: true }) },
    },
  });
  const logs = [];
  const waits = [];
  orch.on('log', (key, e) => logs.push([key, e]));
  orch.on('wait', (key, v) => waits.push([key, v?.state || null]));
  orch.on('error', () => {});
  orch.setUser(me);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true } });
  return { orch, solo: orch.solo, logs, waits, saved, work };
}

const limitError = (resetAt) => Object.assign(ownError('Claude couldn’t finish.'), { providerMessage: "You've hit your limit · resets 3:40am (Asia/Seoul)", limit: { resetAt, kind: 'five_hour' } });

test('한도 실패 → 기다림(조용한 한도 줄·사람 말풍선 없음) → [지금 다시 시도]로 이어 가기 말이 같은 줄을 타고 승인을 물음 → 성공하면 끝', async () => {
  const calls = [];
  const approvals = [];
  let fail = true;
  const t = start(async (args) => {
    calls.push(args.prompt);
    if (fail) { fail = false; throw limitError(Date.now() + 3600e3); }
    approvals.push(await args.askApproval({ ai: 'claude', tool: 'Bash', input: { command: 'npm test' }, signal: args.signal }));
    args.onPart?.({ id: 'p1', kind: 'text', text: '이어서 했어요.' });
    return { text: '이어서 했어요.', sessionId: 'S1', parts: [], blocked: [] };
  }, { approval: async () => 'once' });
  const key = await t.solo.create('claude', t.work);
  await t.solo.chat(await t.solo.prepare(key), '테스트를 고쳐 줘');
  await until(() => t.orch.limitWait.view(key)?.state === 'scheduled');
  const err = t.logs.map(([, e]) => e).find((e) => e.type === 'error');
  assert.ok(err.limit && err.limit.resetAt > Date.now(), '오류 줄에 한도 표시(화면은 조용한 한 줄로)');
  assert.equal(t.orch.live.extra(key).wait.state, 'scheduled', '범위 상태(extra.wait)로 화면·폰에 감');
  assert.equal(t.saved.list[0].scope, key, '파일에 저장');
  assert.equal((await t.solo.list()).rows.find((r) => r.key === key).failed, undefined, '한도 기다림은 이어 갈 일이라 목록에 실패로 남기지 않음');
  assert.equal(t.saved.list[0].kind, 'five_hour');
  await t.orch.limitAction(key, 'now');
  await until(() => t.orch.limitWait.get(key) === null);
  assert.deepEqual(calls, ['테스트를 고쳐 줘', RESUME_PROMPT]);
  assert.equal(approvals.length, 1, '이어 가는 차례도 승인을 평소처럼 물음(자리를 비워도 승인 카드에서 멈춤)');
  const rows = t.logs.map(([, e]) => e).filter((e) => ['me', 'session', 'ai'].includes(e.type));
  assert.deepEqual(rows.map((e) => e.type), ['me', 'session', 'ai'], '이어 가기는 사람 말풍선이 아니라 안내 줄');
  assert.ok(rows[1].resume);
  assert.equal(rows[2].auto, 'resume');
  assert.equal(t.orch.live.extra(key).wait, undefined, '끝나면 카드를 지움');
});

test('기다리는 동안 사람이 말을 보내면 기다림을 끝내고 그 말을 보냄 · [지금 취소]는 안내 한 줄로', async () => {
  let fail = true;
  const calls = [];
  const t = start(async (args) => { calls.push(args.prompt); if (fail) { fail = false; throw limitError(Date.now() + 3600e3); } return { text: '네', sessionId: 'S1', parts: [], blocked: [] }; });
  const key = await t.solo.create('claude', t.work);
  await t.solo.chat(await t.solo.prepare(key), '하나');
  await until(() => t.orch.limitWait.view(key)?.state === 'scheduled');
  await t.solo.chat(await t.solo.prepare(key), '계속 진행해 주세요');
  await until(() => calls.length === 2);
  await sleep(20);
  assert.equal(t.orch.limitWait.get(key), null);
  assert.deepEqual(calls, ['하나', '계속 진행해 주세요']);
  fail = true;
  await t.solo.chat(await t.solo.prepare(key), '셋');
  await until(() => t.orch.limitWait.view(key)?.state === 'scheduled');
  assert.deepEqual(await t.orch.limitAction(key, 'cancel'), { ok: true });
  assert.equal(t.orch.limitWait.view(key).state, 'cancelled');
});

test('자동으로 이어 가기를 끄면(aiAutoResume false) 예약하지 않고 [그 시각에 이어서 하기]만', async () => {
  const t = start(async () => { throw limitError(Date.now() + 3600e3); });
  t.orch.prefs = () => ({ aiAutoResume: false });
  const key = await t.solo.create('claude', t.work);
  await t.solo.chat(await t.solo.prepare(key), '하나');
  await until(() => t.orch.limitWait.view(key)?.state === 'offer');
  assert.deepEqual(await t.orch.limitAction(key, 'accept'), { ok: true });
  assert.equal(t.orch.limitWait.view(key).state, 'scheduled');
});

test('LimitWaits 는 조정부 없이도 쓸 수 있음(시험용 deps.limitWait 바꿔 끼우기)', () => {
  const lw = new LimitWaits({ fire: async () => {} });
  lw.start();
  assert.equal(lw.hit('x', { platform: 'claude' }).state, 'unknown');
});

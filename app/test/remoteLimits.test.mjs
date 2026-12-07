// 폰에 알리는 사용 한도: 모양 정리·받아 둔 값 재사용(60초)·읽지 못했을 때 전 값 유지·연결한 플랫폼만.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRemoteLimits, slimLimit, LIMITS_TTL_MS } from '../electron/remoteLimits.mjs';

const claude = [{ label: '5시간', used: 42, resetsAt: '2026-12-07T06:20:00.000Z' }, { label: '주간', used: 18.4, resetsAt: null }];
const make = (over = {}) => {
  const calls = { claude: 0, codex: 0 };
  let t = 1000;
  const fetchers = {
    claude: async () => { calls.claude += 1; return { models: [{ id: 'secret-model' }], limits: claude, plan: 'max' }; },
    codex: async () => { calls.codex += 1; return { limits: [{ label: '5시간', used: 90, resetsAt: '2026-12-07T05:00:00Z' }] }; },
    ...over.fetchers,
  };
  const read = createRemoteLimits({ ids: () => over.ids || ['claude', 'codex'], fetchers, nameOf: (id) => ({ claude: 'Claude Code', codex: 'Codex' }[id]), now: () => t });
  return { read, calls, tick: (ms) => { t += ms; } };
};

test('한 줄 정리: 글·숫자·시각만 남기고 이상한 값은 버림', () => {
  assert.deepEqual(slimLimit({ label: '주간', used: 18.6, resetsAt: '2026-12-07T06:20:00Z', extra: 'x' }), { label: '주간', used: 19, resetsAt: '2026-12-07T06:20:00.000Z' });
  assert.deepEqual(slimLimit({ label: '5시간', used: 3, resetsAt: '아무 글' }), { label: '5시간', used: 3, resetsAt: null });
  assert.equal(slimLimit({ label: '5시간', used: '3' }), null);
  assert.equal(slimLimit({ label: '', used: 3 }), null);
  assert.equal(slimLimit(null), null);
  assert.equal(slimLimit({ label: '5시간', used: -4 }).used, 0);
});

test('플랫폼별 한도만 보냄(모델 목록·요금제 같은 다른 값은 없음)', async () => {
  const t = make();
  const out = await t.read();
  assert.deepEqual(out, { platforms: [
    { id: 'claude', name: 'Claude Code', limits: [{ label: '5시간', used: 42, resetsAt: '2026-12-07T06:20:00.000Z' }, { label: '주간', used: 18, resetsAt: null }] },
    { id: 'codex', name: 'Codex', limits: [{ label: '5시간', used: 90, resetsAt: '2026-12-07T05:00:00.000Z' }] },
  ] });
  assert.doesNotMatch(JSON.stringify(out), /secret-model|max/);
});

test('받아 둔 값: 60초 안에는 플랫폼을 다시 부르지 않고, 지나면 다시 읽음. 동시에 와도 한 번만', async () => {
  const t = make();
  await Promise.all([t.read(), t.read(), t.read()]);
  assert.deepEqual(t.calls, { claude: 1, codex: 1 });
  t.tick(LIMITS_TTL_MS - 1);
  await t.read();
  assert.deepEqual(t.calls, { claude: 1, codex: 1 });
  t.tick(2);
  await t.read();
  assert.deepEqual(t.calls, { claude: 2, codex: 2 });
});

test('읽지 못하면 전에 읽은 값을 유지하고, 한 번도 못 읽은 플랫폼은 뺌', async () => {
  let fail = false;
  const t = make({ fetchers: { claude: async () => { if (fail) throw new Error('timeout'); return { limits: claude }; }, codex: async () => ({ models: [], limits: [] }) } });
  assert.deepEqual((await t.read()).platforms.map((p) => p.id), ['claude']);
  fail = true;
  t.tick(LIMITS_TTL_MS + 1);
  const again = await t.read();
  assert.deepEqual(again.platforms.map((p) => [p.id, p.limits.length]), [['claude', 2]]);
});

test('연결하지 않은 플랫폼·한도를 모르는 에이전트(ACP)는 부르지도 않음', async () => {
  const t = make({ ids: ['codex', 'cursor', 'codex'] });
  const out = await t.read();
  assert.deepEqual(out.platforms.map((p) => p.id), ['codex']);
  assert.deepEqual(t.calls, { claude: 0, codex: 1 });
  assert.deepEqual(await make({ ids: [] }).read(), { platforms: [] });
});

test('읽었는데 한도가 없으면(Codex 가 한도를 주지 않음) 그 결과도 60초 동안 기억해 다시 부르지 않음', async () => {
  const t = make({ fetchers: { codex: async () => { t.calls.codex += 1; return { models: [{ id: 'm' }], limits: [] }; } } });
  assert.deepEqual((await t.read()).platforms.map((p) => p.id), ['claude']);
  await t.read();
  await t.read();
  assert.equal(t.calls.codex, 1);
  t.tick(LIMITS_TTL_MS + 1);
  await t.read();
  assert.equal(t.calls.codex, 2);
});

test('전에 읽은 한도가 있는데 이번에 빈 결과면 전 값을 보여 주고, 다시 부르는 건 60초 뒤', async () => {
  let empty = false;
  const t = make({ fetchers: { codex: async () => { t.calls.codex += 1; return { limits: empty ? [] : [{ label: '주간', used: 7 }] }; } } });
  await t.read();
  empty = true;
  t.tick(LIMITS_TTL_MS + 1);
  const shown = await t.read();
  assert.deepEqual(shown.platforms.find((p) => p.id === 'codex').limits, [{ label: '주간', used: 7, resetsAt: null }]);
  await t.read();
  assert.equal(t.calls.codex, 2);
});

test('아예 읽지 못하면(시간 초과 등) 기억하지 않고 다음 요청에 다시 시도', async () => {
  const t = make({ fetchers: { codex: async () => { t.calls.codex += 1; throw new Error('timeout'); } } });
  await t.read();
  await t.read();
  assert.equal(t.calls.codex, 2);
});

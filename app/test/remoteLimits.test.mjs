// 폰·Mac 대화 화면이 보는 사용 한도: 모양 정리·받아 둔 값 재사용(60초)·읽지 못했을 때 전 값 유지·연결한 플랫폼 모두(한도를 모르면 빈 목록)·느린 조회가 다른 플랫폼을 붙잡지 않음.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRemoteLimits, slimLimit, LIMITS_TTL_MS, LIMITS_STALE_MS, LIMITS_FORCE_MIN_MS } from '../electron/remoteLimits.mjs';

const claude = [{ label: '5시간', used: 42, resetsAt: '2026-12-07T06:20:00.000Z' }, { label: '주간', used: 18.4, resetsAt: null }];
const make = (over = {}) => {
  const calls = { claude: 0, codex: 0 };
  let t = 1000;
  const fetchers = {
    claude: async () => { calls.claude += 1; return { models: [{ id: 'secret-model' }], limits: claude, plan: 'max' }; },
    codex: async () => { calls.codex += 1; return { limits: [{ label: '5시간', used: 90, resetsAt: '2026-12-07T05:00:00Z' }] }; },
    ...over.fetchers,
  };
  const read = createRemoteLimits({ ids: () => over.ids || ['claude', 'codex'], fetchers, nameOf: (id) => ({ claude: 'Claude Code', codex: 'Codex', cursor: 'Cursor' }[id]), now: () => t, ...(over.wait ? { wait: over.wait } : {}) });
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
    { id: 'claude', name: 'Claude Code', limits: [{ label: '5시간', used: 42, resetsAt: '2026-12-07T06:20:00.000Z' }, { label: '주간', used: 18, resetsAt: null }], source: true, checking: false },
    { id: 'codex', name: 'Codex', limits: [{ label: '5시간', used: 90, resetsAt: '2026-12-07T05:00:00.000Z' }], source: true, checking: false },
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

test('읽지 못하면 전에 읽은 값을 유지하고, 한도가 없는 플랫폼도 빈 목록으로 보냄("볼 수 없어요")', async () => {
  let fail = false;
  const t = make({ fetchers: { claude: async () => { if (fail) throw new Error('timeout'); return { limits: claude }; }, codex: async () => ({ models: [], limits: [] }) } });
  assert.deepEqual((await t.read()).platforms.map((p) => [p.id, p.limits.length]), [['claude', 2], ['codex', 0]]);
  fail = true;
  t.tick(LIMITS_TTL_MS + 1);
  const again = await t.read();
  assert.deepEqual(again.platforms.map((p) => [p.id, p.limits.length]), [['claude', 2], ['codex', 0]]);
});

test('연결한 플랫폼만, 한 번씩: 한도를 읽을 곳이 없는 에이전트(조회 없음)는 부르지 않고 빈 목록으로 보냄', async () => {
  const t = make({ ids: ['codex', 'cursor', 'codex'] });
  const out = await t.read();
  assert.deepEqual(out.platforms.map((p) => p.id), ['codex', 'cursor']);
  assert.deepEqual(out.platforms[1], { id: 'cursor', name: 'Cursor', limits: [], source: false, checking: false }, '읽을 곳 없음 → "볼 수 없어요"');
  assert.deepEqual(t.calls, { claude: 0, codex: 1 });
  assert.deepEqual(await make({ ids: [] }).read(), { platforms: [] });
});

test('읽었는데 한도가 없으면(Codex 가 한도를 주지 않음) 그 결과도 60초 동안 기억해 다시 부르지 않음', async () => {
  const t = make({ fetchers: { codex: async () => { t.calls.codex += 1; return { models: [{ id: 'm' }], limits: [] }; } } });
  assert.deepEqual((await t.read()).platforms.map((p) => [p.id, p.limits.length]), [['claude', 2], ['codex', 0]]);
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

test('느린 조회 하나가 다른 플랫폼을 붙잡지 않음: 기다리는 시간을 넘으면 그 플랫폼은 전 값(없으면 빈 목록)으로 보내고, 조회는 끝까지 받아 다음 요청에 씀', async () => {
  let release;
  const slow = new Promise((resolve) => { release = resolve; });
  const t = make({ ids: ['claude', 'antigravity'], wait: 20, fetchers: { antigravity: async () => { t.calls.antigravity = (t.calls.antigravity || 0) + 1; await slow; return { limits: [{ label: '주간', used: 13 }] }; } } });
  const first = await t.read();
  assert.deepEqual(first.platforms.map((p) => [p.id, p.limits.length, p.checking]), [['claude', 2, false], ['antigravity', 0, true]], '아직 한 번도 못 읽음 → "확인 중"(볼 수 없어요가 아님)');
  release();
  await new Promise((r) => setTimeout(r, 5));
  const next = await t.read();
  assert.deepEqual(next.platforms.find((p) => p.id === 'antigravity').limits, [{ label: '주간', used: 13, resetsAt: null }]);
  assert.equal(t.calls.antigravity, 1, '받아 둔 값을 씀');
});

test('플랫폼 하나(Mac 대화 화면의 ai:limits): 받아 둔 값을 같이 쓰고, force 면 다시 읽고, 조회가 없으면 빈 목록', async () => {
  const t = make();
  assert.deepEqual((await t.read.of('codex')).map((l) => l.used), [90]);
  await t.read();
  await t.read.of('codex');
  assert.equal(t.calls.codex, 1);
  await t.read.of('codex', true);
  assert.equal(t.calls.codex, 2);
  assert.deepEqual(await t.read.of('kiro'), []);
});

test('상태: 조회가 끝났는데 한도가 없거나 실패하면 checking 이 아님("한도를 읽지 못했어요"), 읽을 곳이 있는 플랫폼은 source', async () => {
  const t = make({ fetchers: { claude: async () => { throw new Error('timeout'); }, codex: async () => ({ limits: [] }) } });
  const out = await t.read();
  assert.deepEqual(out.platforms.map((p) => [p.id, p.limits.length, p.source, p.checking]), [['claude', 0, true, false], ['codex', 0, true, false]]);
  assert.equal(t.read.has('codex'), true);
  assert.equal(t.read.has('kiro'), false);
});

test('reset: 받아 둔 값을 비우면 TTL 안이어도 다시 읽어요(언어가 바뀐 뒤 예전 구간 이름이 남지 않게)', async () => {
  let n = 0;
  const read = createRemoteLimits({ ids: () => ['claude'], now: () => 1000, fetchers: { claude: async () => { n += 1; return { limits: claude }; } } });
  await read(); await read();
  assert.equal(n, 1);
  read.reset();
  await read();
  assert.equal(n, 2);
});

test('구간 코드(win)는 걸러서 함께 보냄(폰이 자기 언어로 이름표를 만듦), 모르는 코드는 버림', () => {
  assert.deepEqual(slimLimit({ label: '5시간', used: 3, win: { key: 'fiveHour', extra: 1 } }), { label: '5시간', used: 3, resetsAt: null, win: { key: 'fiveHour' } });
  assert.deepEqual(slimLimit({ label: '3일', used: 3, win: { key: 'days', n: 3, head: 'Gemini' } }).win, { key: 'days', n: 3, head: 'Gemini' });
  assert.equal('win' in slimLimit({ label: 'x', used: 3, win: { key: 'nope' } }), false);
  assert.equal('win' in slimLimit({ label: 'x', used: 3, win: { key: 'days' } }), false, 'days 는 n 이 있어야 함');
});

test('다시 채워질 시각이 지난 한도는 옛 숫자로 보이지 않음: 받아 둔 값이 TTL 안이어도 다시 읽고, 못 읽으면 버림', async () => {
  let t = Date.parse('2026-12-07T00:00:00Z');
  let fail = false;
  let n = 0;
  const read = createRemoteLimits({ ids: () => ['claude'], now: () => t, nameOf: () => 'Claude', fetchers: { claude: async () => { n += 1; if (fail) return { limits: [] }; return { limits: [{ label: '5시간', used: 100, resetsAt: '2026-12-07T05:00:00Z' }] }; } } });
  assert.equal((await read()).platforms[0].limits[0].used, 100);
  t += 6 * 3600e3; // 5시간 한도가 이미 채워진 뒤
  fail = true;
  const after = await read();
  assert.equal(n, 2, 'TTL 안이 아니어도 지난 줄이 있으면 다시 읽음');
  assert.deepEqual(after.platforms[0].limits, []);
  assert.deepEqual([after.platforms[0].source, after.platforms[0].checking], [true, false], '"한도를 읽지 못했어요"');
});

test('다시 채워질 시각을 모르는 한도도 30분 넘게 새로 읽지 못하면 버림', async () => {
  let t = 1000;
  let ok = true;
  const read = createRemoteLimits({ ids: () => ['codex'], now: () => t, fetchers: { codex: async () => (ok ? { limits: [{ label: '주간', used: 40 }] } : null) } });
  assert.equal((await read()).platforms[0].limits.length, 1);
  ok = false;
  t += LIMITS_TTL_MS + 1;
  assert.equal((await read()).platforms[0].limits.length, 1, '조금 오래된 값은 계속 보여 줌');
  t += LIMITS_STALE_MS;
  assert.deepEqual((await read()).platforms[0].limits, []);
});

test('reset 은 도는 조회도 비움: 언어가 바뀌기 전에 시작한 조회의 결과는 저장하지 않음', async () => {
  let release;
  const gate = new Promise((r) => { release = r; });
  let n = 0;
  const read = createRemoteLimits({ ids: () => ['codex'], now: () => 1000, wait: 5, fetchers: { codex: async () => { n += 1; if (n === 1) { await gate; return { limits: [{ label: '옛 언어', used: 9 }] }; } return { limits: [{ label: 'New', used: 9 }] }; } } });
  const first = read(); // 옛 언어로 도는 조회
  await first; // wait 5ms 로 먼저 돌려보냄(조회는 계속 도는 중)
  read.reset();
  release();
  await new Promise((r) => setTimeout(r, 5));
  const next = await read();
  assert.equal(n, 2, '예전 결과를 저장하지 않아 새로 읽음');
  assert.equal(next.platforms[0].limits[0].label, 'New');
});

test('읽은 값이 이미 지난 시각이면 저장하지 않아 TTL 이 그대로 지켜짐(매 요청마다 다시 읽지 않음)', async () => {
  let n = 0;
  const read = createRemoteLimits({ ids: () => ['claude'], now: () => Date.parse('2026-12-08T00:00:00Z'), fetchers: { claude: async () => { n += 1; return { limits: [{ label: '5시간', used: 100, resetsAt: '2026-12-07T05:00:00Z' }, { label: '주간', used: 5, resetsAt: '2026-12-10T00:00:00Z' }] }; } } });
  const out = await read();
  assert.deepEqual(out.platforms[0].limits.map((l) => l.label), ['주간']);
  await read(); await read();
  assert.equal(n, 1);
});

test('[새로고침](force): 60초 안이어도 연결한 플랫폼 모두를 다시 읽고, 5초 안에 거듭 누르면 방금 읽은 값을 줘요', async () => {
  const t = make();
  await t.read();
  assert.deepEqual(t.calls, { claude: 1, codex: 1 });
  t.tick(1000);
  await t.read({ force: true });
  assert.deepEqual(t.calls, { claude: 1, codex: 1 }, '방금 읽은 값(5초 안)은 다시 부르지 않음');
  t.tick(LIMITS_FORCE_MIN_MS);
  const out = await t.read({ force: true });
  assert.deepEqual(t.calls, { claude: 2, codex: 2 });
  assert.equal(out.platforms.length, 2);
  await t.read();
  assert.deepEqual(t.calls, { claude: 2, codex: 2 }, '보통 읽기는 받아 둔 값');
});

test('[새로고침] 길: Mac IPC(ai:limitsAll force)·폰 원격(limits force)·폰 다리가 같은 force 를 넘기고, 폰은 당겨서 새로고침', async () => {
  const { readFileSync } = await import('node:fs');
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.match(read('electron/main.mjs'), /handle\('ai:limitsAll', \(force\) => remoteLimitsNow\(force === true\)\)/);
  assert.match(read('electron/main.mjs'), /remoteLimitsRead\(\{ force: force === true \}\)/);
  assert.match(read('electron/preload.cjs'), /aiLimitsAll: \(force\) => call\('ai:limitsAll', force === true\)/);
  assert.match(read('electron/remoteAi.mjs'), /case 'limits': return d\.limits \? await d\.limits\(a\?\.force === true\)/);
  assert.match(read('../mobile/src/bridge/remote.js'), /this\.request\('limits', force \? \{ force: true \} : \{\}\)/);
  // Mac 도 단추 대신 에이전트 목록 당기기·⌘R 이 한도를 함께 다시 읽어요(U-041)
  assert.match(read('src/components/AgentLimits.jsx'), /export function refreshAgentLimits\(\) \{\n\s*return load\(\(v\) => subs\.forEach\(\(fn\) => fn\(v\)\), true\);/);
  assert.match(read('src/components/Home.jsx'), /Promise\.all\(\[readCheck\(true\), load\(true, false, true, true\), refreshAgentLimits\(\)\]\)/);
  assert.doesNotMatch(read('src/components/AgentLimits.jsx'), /agent-limits-refresh/);
  // 폰은 단추 대신 에이전트 탭을 아래로 당겨요(작업 칸은 작업 목록과 함께 한도도 다시 읽기)
  assert.match(read('../mobile/src/ui/HomeAi.jsx'), /usePull\([^\n]*Promise\.all\(\[svc \? svcList\.load\(true\) : load\(\{ pull: true \}\), refreshLimits\(\)/);
});

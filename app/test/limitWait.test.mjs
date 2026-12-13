// 한도 뒤 자동 이어 가기(설계 agent-visibility 4.3): 가짜 시계로 상태 기계의 모든 화살표를 돌립니다. 실제 AI·Electron 은 부르지 않습니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LimitWaits, SKIPPED, UNKNOWN_MAX_MS, AUTO_MAX, CONFIRM_SLEEP_MS, FAR_MS, RECHECK_MS, RESET_SLACK_MS, STAGGER_MS, RESUME_PROMPT, waitView } from '../electron/limitWait.mjs';

const H = 3600e3;
function rig({ enabled = true, account = 'acc1', saved = [], precheck = async () => null, fire = null } = {}) {
  let now = Date.UTC(2026, 11, 12, 15, 25); // 서울 00:25
  const timers = [];
  const store = { list: saved };
  const fired = [];
  const shown = [];
  const notes = [];
  const opts = { enabled: () => enabled, account: () => account };
  const lw = new LimitWaits({
    now: () => now,
    setTimer: (fn, ms) => { const t = { fn, at: now + ms, on: true }; timers.push(t); return t; },
    clearTimer: (t) => { if (t) t.on = false; },
    load: () => store.list,
    save: (list) => { store.list = list; },
    enabled: () => opts.enabled(),
    account: () => opts.account(),
    fire: fire || (async (scope, w) => { fired.push([scope, w.n, now]); }),
    emit: (scope, view) => shown.push([scope, view?.state || null, view]),
    precheck,
    notify: (scope) => notes.push(scope),
  });
  const advance = async (ms) => {
    const end = now + ms;
    for (let guard = 0; guard < 500; guard++) {
      const due = timers.filter((t) => t.on && t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      now = Math.max(now, due.at);
      due.on = false;
      due.fn();
      await new Promise((r) => setImmediate(r));
      await new Promise((r) => setImmediate(r));
    }
    now = end;
    await new Promise((r) => setImmediate(r));
  };
  return { lw, store, fired, shown, notes, opts, advance, get now() { return now; }, set now(v) { now = v; } };
}
const flush = () => new Promise((r) => setImmediate(r));

test('예약 → 시각에 이어 감(알림 한 번) → 이어 간 차례가 잘 끝나면 기다림이 끝남', async () => {
  const r = rig();
  r.lw.start();
  const resetAt = r.now + 3 * H + 15 * 60e3;
  const v = r.lw.hit('solo:claude:a', { platform: 'claude', kind: 'five_hour', resetAt, sub: 3 });
  assert.equal(v.state, 'scheduled');
  assert.equal(v.sub, 3);
  assert.equal(r.store.list[0].scope, 'solo:claude:a', '파일에 저장');
  await r.advance(3 * H);
  assert.equal(r.fired.length, 0, '시각 전에는 이어 가지 않음(타이머는 1시간씩 끊어 다시 계산)');
  await r.advance(16 * 60e3 + RESET_SLACK_MS);
  assert.deepEqual(r.fired.map((x) => x[0]), ['solo:claude:a']);
  assert.deepEqual(r.notes, ['solo:claude:a']);
  assert.equal(r.lw.get('solo:claude:a'), null, '성공하면 지움');
  assert.equal(r.shown.at(-1)[1], null);
  assert.match(RESUME_PROMPT, /한도가 풀렸습니다/);
});

test('[지금 취소]: 그 창 동안 한 줄 안내만, 같은 창에서 또 걸려도 취소 그대로, 창이 지나면 안내도 지움', async () => {
  const r = rig();
  r.lw.start();
  const resetAt = r.now + H;
  r.lw.hit('k', { platform: 'claude', resetAt });
  assert.equal(r.lw.cancel('k'), true);
  assert.equal(r.lw.view('k').state, 'cancelled');
  r.lw.hit('k', { platform: 'claude', resetAt: resetAt + 10e3 });
  assert.equal(r.lw.view('k').state, 'cancelled', '같은 창(같은 시각)의 다시 걸림은 취소 그대로');
  await r.advance(H + RESET_SLACK_MS + 20e3);
  assert.equal(r.fired.length, 0);
  assert.equal(r.lw.get('k'), null);
});

test('[지금 다시 시도]: 바로 이어 가고 n 은 0 · 사람이 말을 보내면(supersede) 기다림 끝', async () => {
  const r = rig();
  r.lw.start();
  r.lw.hit('k', { platform: 'codex', resetAt: r.now + H });
  await r.lw.tryNow('k');
  assert.deepEqual(r.fired.map((x) => [x[0], x[1]]), [['k', 0]]);
  r.lw.hit('j', { platform: 'codex', resetAt: r.now + H });
  r.lw.supersede('j');
  assert.equal(r.lw.get('j'), null);
  await r.advance(2 * H);
  assert.equal(r.fired.length, 1);
});

test('세 번 이어 했는데 또 걸리면 repeat(멈춤), [다시 시도]는 다시 0부터', async () => {
  let hitAgain = null;
  const r = rig({ fire: async (scope) => { hitAgain?.(scope); } });
  r.lw.start();
  hitAgain = (scope) => r.lw.hit(scope, { platform: 'claude', resetAt: r.now + H });
  r.lw.hit('k', { platform: 'claude', resetAt: r.now + H });
  for (let i = 0; i < AUTO_MAX; i++) await r.advance(H + RESET_SLACK_MS + 1);
  assert.equal(r.lw.view('k').state, 'repeat');
  assert.equal(r.lw.view('k').n, AUTO_MAX);
  await r.advance(5 * H);
  assert.equal(r.lw.view('k').state, 'repeat', '저절로 다시 하지 않음');
  hitAgain = null;
  await r.lw.tryNow('k');
  assert.equal(r.lw.get('k'), null);
});

test('시각 모름: [다시 시도]만, 읽을 수 있는 한도 값(precheck)이 풀렸다고 하면 15분마다 확인해 이어 감', async () => {
  let allowed = false;
  const r = rig({ precheck: async (w) => (w.platform === 'codex' ? allowed : null) });
  r.lw.start();
  assert.equal(r.lw.hit('c', { platform: 'codex' }).state, 'unknown');
  assert.equal(r.lw.hit('a', { platform: 'acp-kiro' }).state, 'unknown');
  await r.advance(RECHECK_MS + 1);
  assert.equal(r.lw.view('c').state, 'unknown', '아직 막힘');
  allowed = true;
  await r.advance(RECHECK_MS + RESET_SLACK_MS + 1);
  await r.advance(RESET_SLACK_MS + 1);
  assert.ok(r.fired.some((x) => x[0] === 'c'), '풀리면 이어 감');
  assert.equal(r.lw.view('a').state, 'unknown', '읽을 곳이 없는 플랫폼은 그대로');
});

test('precheck 가 아직 막혔다고 하면 15분 뒤 다시(n 그대로)', async () => {
  let allowed = false;
  const r = rig({ precheck: async () => allowed });
  r.lw.start();
  r.lw.hit('c', { platform: 'codex', resetAt: r.now + 60e3 });
  await r.advance(60e3 + RESET_SLACK_MS + 1);
  assert.equal(r.fired.length, 0);
  assert.equal(r.lw.view('c').state, 'scheduled');
  allowed = true;
  await r.advance(RECHECK_MS + RESET_SLACK_MS + 1);
  assert.equal(r.fired.length, 1);
});

test('24시간 넘게 남으면 offer([그 시각에 이어서 하기]), 설정이 꺼지면 offer, 다시 켜면 예약', async () => {
  const r = rig();
  r.lw.start();
  assert.equal(r.lw.hit('w', { platform: 'claude', kind: 'seven_day', resetAt: r.now + FAR_MS + H }).state, 'offer');
  assert.equal(r.lw.accept('w'), true);
  assert.equal(r.lw.view('w').state, 'scheduled');
  r.opts.enabled = () => false;
  r.lw.settingsChanged();
  assert.equal(r.lw.view('w').state, 'scheduled', '사람이 직접 고른 예약은 설정과 상관없이 둠');
  assert.equal(r.lw.hit('k', { platform: 'claude', resetAt: r.now + H }).state, 'offer');
  r.opts.enabled = () => true;
  r.lw.settingsChanged();
  assert.equal(r.lw.view('k').state, 'scheduled');
});

test('잠자기: 10분 잠든 사이 시각이 지나면 바로 이어 가고, 40분 잠든 사이면 확인을 받음', async () => {
  const short = rig();
  short.lw.start();
  short.lw.hit('k', { platform: 'claude', resetAt: short.now + 5 * 60e3 });
  short.lw.suspend();
  short.now += 10 * 60e3;
  short.lw.resume();
  await short.advance(1000);
  assert.equal(short.fired.length, 1);
  const long = rig();
  long.lw.start();
  long.lw.hit('k', { platform: 'claude', resetAt: long.now + 5 * 60e3 });
  long.lw.suspend();
  long.now += CONFIRM_SLEEP_MS + 10 * 60e3;
  long.lw.resume();
  await long.advance(1000);
  assert.equal(long.fired.length, 0);
  assert.equal(long.lw.view('k').state, 'confirm');
  await long.lw.tryNow('k'); // [이어서 하기]
  assert.equal(long.fired.length, 1);
});

test('앱을 다시 켬: 시각 전이면 그대로 예약, 꺼진 사이 지났으면 확인, 이어 가던 중이면 확인, 지난 창의 취소는 버림', async () => {
  const r0 = rig();
  const now = r0.now;
  const saved = [
    { scope: 'future', platform: 'claude', account: 'acc1', kind: 'five_hour', resetAt: now + H, state: 'scheduled', n: 1, hitAt: now - H, usedAt: now - H },
    { scope: 'past', platform: 'claude', account: 'acc1', kind: 'five_hour', resetAt: now - H, state: 'scheduled', n: 0, hitAt: now - 3 * H, usedAt: now - 3 * H },
    { scope: 'mid', platform: 'codex', account: 'acc1', kind: 'usage', resetAt: now - H, state: 'running', n: 0, hitAt: now - 3 * H, usedAt: 1 },
    { scope: 'oldcancel', platform: 'codex', account: 'acc1', kind: 'usage', resetAt: now - H, state: 'cancelled', n: 0, hitAt: 1, usedAt: 1 },
    { scope: 'junk', state: 'weird' },
  ];
  const r = rig({ saved });
  r.lw.start();
  assert.equal(r.lw.view('future').state, 'scheduled');
  assert.equal(r.lw.view('future').n, 1);
  assert.equal(r.lw.view('past').state, 'confirm');
  assert.equal(r.lw.view('mid').state, 'confirm');
  assert.equal(r.lw.get('oldcancel'), null);
  assert.equal(r.lw.get('junk'), null);
  await r.advance(H + RESET_SLACK_MS + 1);
  assert.deepEqual(r.fired.map((x) => x[0]), ['future']);
});

test('계정이 바뀌면 다른 계정의 기다림은 잠들고(보이지도 돌지도 않음), 돌아오면 다시', async () => {
  const r = rig();
  r.lw.start();
  r.lw.hit('k', { platform: 'claude', resetAt: r.now + H });
  r.opts.account = () => 'acc2';
  r.lw.accountChanged();
  assert.equal(r.lw.view('k'), null);
  assert.equal(r.shown.at(-1)[1], null, '화면에서 지움');
  await r.advance(H + RESET_SLACK_MS + 1);
  assert.equal(r.fired.length, 0);
  r.opts.account = () => 'acc1';
  r.lw.accountChanged();
  assert.equal(r.lw.view('k').state, 'scheduled');
  await r.advance(1000);
  assert.equal(r.fired.length, 1, '돌아오면 지난 시각이라 바로 이어 감');
});

test('여러 세션이 같은 창에 걸림: 마지막에 쓴 범위부터 하나씩(첫 범위가 첫 답을 받으면 다음을 20초 뒤에), 첫 범위가 또 걸리면 나머지는 보내지 않음', async () => {
  const progress = [];
  let mode = 'ok';
  const r = rig({ fire: async (scope) => { progress.push(scope); if (mode === 'again' && scope === 'b') r.lw.hit('b', { platform: 'claude', kind: 'five_hour', resetAt: r.now + H }); } });
  r.lw.start();
  const resetAt = r.now + H;
  r.lw.hit('a', { platform: 'claude', kind: 'five_hour', resetAt });
  r.now += 1000;
  r.lw.hit('b', { platform: 'claude', kind: 'five_hour', resetAt });
  r.lw.hit('x', { platform: 'codex', kind: 'usage', resetAt });
  mode = 'again';
  await r.advance(H + RESET_SLACK_MS);
  assert.deepEqual(progress.sort(), ['b', 'x'], '창마다 하나씩(마지막에 쓴 b 먼저), 다른 창(codex)은 따로');
  assert.equal(r.lw.view('a').state, 'scheduled');
  assert.equal(r.lw.view('b').n, 1);
  assert.equal(r.lw.view('a').resetAt, r.lw.view('b').resetAt, '나머지는 새 시각으로 다시 기다림');
  mode = 'ok';
  await r.advance(H + RESET_SLACK_MS);
  assert.ok(progress.includes('b'));
  await r.advance(STAGGER_MS + RESET_SLACK_MS + 1);
  assert.ok(progress.includes('a'), '다음 범위도 이어 감');
  // 기다리는 범위의 카드: "다른 작업이 먼저 이어 가는 중이에요"
  const r2 = rig({ fire: () => new Promise(() => {}) });
  r2.lw.start();
  r2.lw.hit('p', { platform: 'claude', kind: 'five_hour', resetAt: r2.now + 60e3 });
  r2.lw.hit('q', { platform: 'claude', kind: 'five_hour', resetAt: r2.now + 60e3 });
  await r2.advance(60e3 + RESET_SLACK_MS + 1);
  const waiting = ['p', 'q'].map((s) => r2.lw.view(s)).find((v) => v.state === 'scheduled');
  assert.equal(waiting.waitingOn, true);
  r2.lw.progressed(['p', 'q'].find((s) => r2.lw.view(s).state === 'running'));
  await r2.advance(STAGGER_MS + RESET_SLACK_MS + 1);
  assert.deepEqual(['p', 'q'].map((s) => r2.lw.view(s).state), ['running', 'running']);
});

test('되감기·새 세션·범위 삭제(drop)와 화면 모양(waitView)', () => {
  const r = rig();
  r.lw.start();
  r.lw.hit('k', { platform: 'claude', resetAt: r.now + H, title: '세션' });
  r.lw.drop('k');
  assert.equal(r.lw.get('k'), null);
  assert.deepEqual(waitView({ state: 'scheduled', resetAt: 5, n: 1, kind: 'five_hour', platform: 'claude', sub: 2 }, { waitingOn: true }), { state: 'scheduled', resetAt: 5, n: 1, kind: 'five_hour', platform: 'claude', sub: 2, waitingOn: true });
});

test('이어 가는 중에는 [지금 다시 시도]·[지금 취소]를 받지 않음(두 번 발사 막기)', async () => {
  let release;
  const r = rig({ fire: async () => { await new Promise((ok) => { release = ok; }); } });
  r.lw.start();
  r.lw.hit('k', { platform: 'claude', kind: 'five_hour', resetAt: r.now + H });
  await r.advance(H + RESET_SLACK_MS);
  assert.equal(r.lw.get('k').state, 'running');
  assert.equal(await r.lw.tryNow('k'), false);
  assert.equal(r.lw.cancel('k'), false);
  assert.equal(r.lw.get('k').state, 'running');
  release();
  await flush(); await flush();
  assert.equal(r.lw.get('k'), null);
});

test('로그아웃 중에는 기다림이 보이지도 돌지도 않고, 시각이 지나도 지워지지 않음', async () => {
  const r = rig();
  r.lw.start();
  r.lw.hit('k', { platform: 'claude', kind: 'five_hour', resetAt: r.now + H });
  r.opts.account = () => '';
  r.lw.accountChanged();
  assert.equal(r.lw.get('k'), null);
  await r.advance(2 * H);
  assert.equal(r.fired.length, 0);
  assert.equal(r.store.list.length, 1, '저장된 기다림은 남음');
  r.opts.account = () => 'acc1';
  r.lw.accountChanged();
  assert.ok(r.lw.get('k'), '다시 로그인하면 보임');
});

test('발사했는데 이어 갈 수 없었으면(SKIPPED) 기다림을 확인 받기로 남김', async () => {
  const r = rig({ fire: async () => SKIPPED });
  r.lw.start();
  r.lw.hit('k', { platform: 'claude', kind: 'five_hour', resetAt: r.now + H });
  await r.advance(H + RESET_SLACK_MS);
  assert.equal(r.lw.get('k').state, 'confirm');
});

test('같은 범위의 다른 차례가 성공하면 예약된 기다림도 끝남(offer 는 남김)', () => {
  const r = rig();
  r.lw.start();
  r.lw.hit('k', { platform: 'claude', kind: 'five_hour', resetAt: r.now + H });
  r.lw.succeeded('k');
  assert.equal(r.lw.get('k'), null);
  r.lw.hit('far', { platform: 'claude', kind: 'seven_day', resetAt: r.now + 3 * 24 * H });
  assert.equal(r.lw.get('far').state, 'offer');
  r.lw.succeeded('far');
  assert.equal(r.lw.get('far').state, 'offer');
});

test('아직 막혔으면(precheck false) 보이는 풀림 시각은 그대로 두고 다시 볼 시각만 미룸', async () => {
  let open = false;
  const r = rig({ precheck: async () => open });
  r.lw.start();
  const resetAt = r.now + H;
  r.lw.hit('k', { platform: 'codex', kind: 'usage', resetAt });
  await r.advance(H + RESET_SLACK_MS);
  assert.equal(r.fired.length, 0);
  assert.equal(r.lw.view('k').resetAt, resetAt);
  open = true;
  await r.advance(RECHECK_MS + 1000);
  assert.equal(r.fired.length, 1);
});

test('풀릴 시각도 확인할 길도 없는 기다림은 시간이 지나면 접음', async () => {
  const r = rig({ precheck: async () => null });
  r.lw.start();
  r.lw.hit('k', { platform: 'claude' });
  assert.equal(r.lw.get('k').state, 'unknown');
  await r.advance(UNKNOWN_MAX_MS + RECHECK_MS);
  await flush();
  assert.equal(r.lw.get('k'), null);
});

test('잠자기 알림 뒤 깨어남 알림을 놓쳐도 타이머가 울리면 깨어난 것으로 처리', async () => {
  const r = rig();
  r.lw.start();
  r.lw.hit('k', { platform: 'claude', kind: 'five_hour', resetAt: r.now + 10 * 60e3 });
  r.lw.suspend();
  await r.advance(10 * 60e3 + RESET_SLACK_MS + 1000);
  assert.equal(r.lw.suspendedAt, 0);
  await r.advance(1000);
  assert.equal(r.fired.length, 1);
});

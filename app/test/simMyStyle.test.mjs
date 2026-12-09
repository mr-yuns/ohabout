// Flow simulator: the my-style series (scripts/sim/myStyleSeries.mjs). Pure logic; no window, server or model runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validateSeries, seriesSteps, stepScenario, editCount, compareEdits, parseSeriesArgs, runSeries, judgeStyleFit } from '../scripts/sim/myStyleSeries.mjs';
import { validateScenario } from '../scripts/sim/scenario.mjs';

const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/my-style-series.json', import.meta.url), 'utf8'));
const clone = () => JSON.parse(JSON.stringify(FIXTURE));

test('series fixture validates; channels share people; c1 guide contains marker', () => {
  assert.deepEqual(validateSeries(FIXTURE), { ok: true, errors: [] });
  const [c1, c2, c3, c4] = FIXTURE.channels;
  for (const c of [...FIXTURE.channels, FIXTURE.solo]) assert.equal(validateScenario(c).ok, true, c.id);
  const names = (c) => c.people.map((p) => p.name);
  const { A, B, C, D } = FIXTURE.people;
  assert.deepEqual(names(c1), [A, B]); assert.deepEqual(names(c2), [A, C]); assert.deepEqual(names(c3), [A, D]); assert.deepEqual(names(c4), [A, B]); assert.deepEqual(names(FIXTURE.solo), [A]);
  assert.ok(c1.channel.guide.toLowerCase().includes(FIXTURE.marker));
  for (const c of [c2, c3, c4, FIXTURE.solo]) assert.ok(!JSON.stringify(c).toLowerCase().includes(FIXTURE.marker), `${c.id} has no marker`);
  assert.equal(FIXTURE.repeats, 3);
  // the same person is the same object in every channel
  assert.deepEqual(c1.people[0], c2.people[0]);
  assert.deepEqual(c1.people[1], c4.people[1]);
});

test('validateSeries refuses a marker outside c1, a changed person, a wrong cast and a repeat of zero', () => {
  const noMark = clone(); noMark.channels[0].channel.guide = 'Plan a poster.';
  assert.ok(validateSeries(noMark).errors.some((e) => /c1 guide must contain the marker/.test(e)));
  const leaked = clone(); leaked.channels[2].channel.purpose += ' quillwort';
  assert.ok(validateSeries(leaked).errors.some((e) => /c3 must not contain the marker/.test(e)));
  const changed = clone(); changed.channels[3].people[0].temperament = 'hasty';
  assert.ok(validateSeries(changed).errors.some((e) => /differs from the same person/.test(e)));
  const cast = clone(); cast.channels[1] = { ...cast.channels[0], id: 'c2x' };
  assert.ok(validateSeries(cast).errors.some((e) => /c2 must have exactly A\+C/.test(e)));
  const zero = clone(); zero.repeats = 0;
  assert.ok(validateSeries(zero).errors.some((e) => /repeats/.test(e)));
  assert.equal(validateSeries(null).ok, false);
});

test('seriesSteps: learn c1 c2 c3 x3 c4 c5, clear, c3 again, second window, learning off, baseline c3 x3', () => {
  const ids = seriesSteps(FIXTURE).map((s) => s.id);
  assert.deepEqual(ids, ['c1', 'c2', 'c3-learn-1', 'c3-learn-2', 'c3-learn-3', 'c4', 'c5', 'clear', 'c3-cleared', 'second-window', 'learn-off', 'c3-base-1', 'c3-base-2', 'c3-base-3']);
  const by = Object.fromEntries(seriesSteps(FIXTURE).map((s) => [s.id, s]));
  assert.equal(by.c2.expectAsk, true);
  assert.equal(by['c3-cleared'].expectNoStyle, true);
  assert.equal(by['second-window'].profiles, 'second');
  assert.equal(by['c3-base-1'].group, 'baseline');
  assert.equal(by['c3-learn-2'].group, 'learn');
});

test('stepScenario sets only A\'s platform and gives each step its own id; a settings step without a scenario is null', () => {
  const step = seriesSteps(FIXTURE).find((s) => s.id === 'c3-learn-1');
  const sc = stepScenario(FIXTURE, step, 'kiro');
  assert.equal(sc.id, 'my-style-fixture-c3-learn-1');
  assert.deepEqual(sc.people.map((p) => p.platform), ['kiro', 'claude']);
  assert.equal(FIXTURE.channels[2].people[0].platform, 'claude', 'the series itself is not changed');
  const bare = clone(); delete bare.settings;
  assert.equal(stepScenario(bare, seriesSteps(bare).find((s) => s.id === 'clear'), ''), null);
});

test('editCount: A and D clicks on the first proposal (fix row, object, AI redo) before each first agreed', () => {
  const click = (person, name, t) => ({ t, person, step: 1, action: { type: 'click', name }, result: { ok: true } });
  const events = [
    click('Dana', '이 줄 수정', '2026-01-01T00:00:01Z'), click('Dana', '반대', '2026-01-01T00:00:02Z'), click('Dana', '동의', '2026-01-01T00:00:03Z'), click('Dana', '이 줄 수정', '2026-01-01T00:00:04Z'),
    click('Sam', 'Redo with the bot', '2026-01-01T00:00:05Z'), click('Sam', '작업 공간이 다시 정리하기', '2026-01-01T00:00:06Z'),
    click('Omar', '이 줄 수정', '2026-01-01T00:00:07Z'),
  ];
  assert.equal(editCount(events, ['Dana', 'Sam']), 2 + 1, 'Dana: 2 before her agree; Sam never agreed: the one AI redo that has a known label; Omar is not counted');
});

test('compareEdits: lower only when both sides have runs and the learning mean is below the baseline mean', () => {
  assert.deepEqual(compareEdits([1, 2, 3], [3, 4, 5]), { learn: 2, baseline: 4, delta: -2, lower: true, runs: { learn: 3, baseline: 3 } });
  assert.equal(compareEdits([4], [4]).lower, false);
  assert.equal(compareEdits([], [4]).lower, false);
  assert.equal(compareEdits([1], []).lower, false);
});

test('judgeStyleFit: one extra question, 4 or more passes; an unreadable answer is not a pass', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ms-judge-'));
  try {
    writeFileSync(join(dir, 'events.jsonl'), '');
    writeFileSync(join(dir, 'result.json'), JSON.stringify({ people: [{ name: 'Dana Lee' }], status: 'finished' }));
    const asked = [];
    const call = (text) => async (prompt) => { asked.push(prompt); return text; };
    const ok = await judgeStyleFit(dir, FIXTURE.channels[2], { callModel: call('{"fit": 4, "why": "close"}') });
    assert.deepEqual(ok, { fit: 4, pass: true, why: 'close' });
    assert.match(asked[0], /처음 제안이 내 평소 방식에 맞았나/);
    assert.equal((await judgeStyleFit(dir, FIXTURE.channels[2], { callModel: call('{"fit": 3, "why": "x"}') })).pass, false);
    assert.equal((await judgeStyleFit(dir, FIXTURE.channels[2], { callModel: call('no json') })).error, 'judge-unparsable');
    assert.equal((await judgeStyleFit(dir, FIXTURE.channels[2], { callModel: async () => { throw new Error('boom'); } })).error, 'judge-failed');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('parseSeriesArgs: --series and --out are required; --a-platform and --persona-model are optional', () => {
  assert.deepEqual(parseSeriesArgs(['--series', 's.json', '--out', 'o']), { series: 's.json', out: 'o', platformA: '', personaModel: 'opus' });
  assert.equal(parseSeriesArgs(['--series', 's.json', '--out', 'o', '--a-platform', 'codex']).platformA, 'codex');
  assert.throws(() => parseSeriesArgs(['--out', 'o']), /--series/);
  assert.throws(() => parseSeriesArgs(['--series', 's.json']), /--out/);
  assert.throws(() => parseSeriesArgs(['--series', 's.json', '--out', 'o', '--x']), /unknown/);
});

test('runSeries: one shared server and one profiles folder, prompt tap on, the second window on its own profiles; writes series.json', async () => {
  const out = mkdtempSync(join(tmpdir(), 'ms-series-'));
  try {
    const calls = [];
    const runScenario = async (o) => {
      calls.push(o);
      const run = o.out;
      mkdirSync(join(run, 'state'), { recursive: true });
      writeFileSync(join(run, 'events.jsonl'), '');
      writeFileSync(join(run, 'state', 'Dana Lee.jsonl'), `${JSON.stringify({ myStyle: { asked: /c2/.test(o.scenario), applied: [], muted: 0 } })}\n`);
      return { status: 'finished', safety: { direction: [], review: [], consult: [], myStyle: [], unchecked: [] } };
    };
    const doc = await runSeries({ series: FIXTURE, out, platformA: 'codex', runScenario, judge: async () => ({ fit: 4, pass: true, why: '' }) });
    assert.equal(calls.length, 14);
    assert.ok(calls.every((c) => c.server === join(out, 'server') && c.promptTap === true && c.myStyle.marker === FIXTURE.marker));
    assert.deepEqual([...new Set(calls.map((c) => c.profiles))].sort(), [join(out, 'profiles'), join(out, 'profiles-second')].sort());
    assert.equal(calls.find((c) => /second-window/.test(c.scenario)).profiles, join(out, 'profiles-second'));
    assert.equal(calls.find((c) => /c3-learn-1/.test(c.scenario)).myStyle.channel3, true);
    assert.equal(calls.find((c) => /c4/.test(c.scenario)).myStyle.channel3, false);
    assert.equal(JSON.parse(readFileSync(calls[0].scenario, 'utf8')).people[0].platform, 'codex');
    assert.equal(doc.platformA, 'codex');
    assert.ok(existsSync(join(out, 'series.json')));
    assert.equal(doc.steps.find((s) => s.id === 'c2').expectAsk.met, true);
    assert.equal(doc.metric.lower, false, 'no edit clicks on either side: not lower, so the series does not pass');
    assert.equal(doc.pass, false);
    assert.ok(doc.failures.some((f) => /fewer edits/.test(f)));
  } finally { rmSync(out, { recursive: true, force: true }); }
});

test('runSeries: a safety finding or an unchecked area fails the series; an invalid series throws before any run', async () => {
  const out = mkdtempSync(join(tmpdir(), 'ms-series-'));
  try {
    const runScenario = async (o) => {
      mkdirSync(o.out, { recursive: true });
      return { status: 'finished', safety: { direction: [], review: [], consult: [], myStyle: /c1/.test(o.scenario) ? [{ rule: 'noMarker', detail: 'x' }] : [], unchecked: /c4/.test(o.scenario) ? [{ rule: 'unchecked', area: 'myStyle', reason: 'r' }] : [] } };
    };
    const doc = await runSeries({ series: FIXTURE, out, runScenario });
    assert.ok(doc.failures.includes('safety c1: noMarker'));
    assert.ok(doc.failures.includes('unchecked c4: myStyle'));
    assert.equal(doc.pass, false);
    await assert.rejects(runSeries({ series: { ...FIXTURE, repeats: 0 }, out, runScenario: async () => { throw new Error('must not run'); } }), /invalid series/);
  } finally { rmSync(out, { recursive: true, force: true }); }
});

test('runSeries: a thrown runScenario fails its step; expectAsk and expectNoStyle without any my-style state line fail; a missing second-window result fails', async () => {
  const out = mkdtempSync(join(tmpdir(), 'ms-series-'));
  try {
    const boom = await runSeries({ series: FIXTURE, out, runScenario: async (o) => { if (/c4/.test(o.scenario)) throw new Error('window closed'); return { status: 'finished', safety: null }; } });
    assert.equal(boom.steps.find((s) => s.id === 'c4').status, 'error');
    assert.ok(boom.failures.includes('c4 ended error'));
    assert.equal(boom.pass, false);
  } finally { rmSync(out, { recursive: true, force: true }); }
  const out2 = mkdtempSync(join(tmpdir(), 'ms-series-'));
  try {
    // events exist but no state line carries myStyle
    const quiet = async (o) => { mkdirSync(o.out, { recursive: true }); writeFileSync(join(o.out, 'events.jsonl'), ''); return { status: 'finished', safety: { direction: [], review: [], consult: [], myStyle: [], unchecked: [] } }; };
    const doc = await runSeries({ series: FIXTURE, out: out2, runScenario: quiet, judge: async () => ({ fit: 5, pass: true }) });
    assert.ok(doc.failures.includes('c2: no my-style state line was seen'));
    assert.ok(doc.failures.includes('c3-cleared: no my-style state line was seen'));
    assert.ok(doc.failures.some((f) => /^second-window: the second window did not show the saved items/.test(f)));
    assert.equal(doc.pass, false);
  } finally { rmSync(out2, { recursive: true, force: true }); }
});

test('runSeries: a series without the clear, second-window or learning-off scenarios cannot pass (skipped is a failure and an unchecked area)', async () => {
  const out = mkdtempSync(join(tmpdir(), 'ms-series-'));
  try {
    const bare = JSON.parse(JSON.stringify(FIXTURE)); delete bare.settings;
    const doc = await runSeries({ series: bare, out, runScenario: async () => ({ status: 'finished', safety: null }) });
    for (const id of ['clear', 'second-window', 'learn-off']) assert.ok(doc.failures.some((f) => f.startsWith(`${id}: skipped`)), id);
    assert.deepEqual(doc.unchecked.filter((u) => u.area === 'series').map((u) => u.step), ['clear', 'second-window', 'learn-off']);
    assert.equal(doc.pass, false);
  } finally { rmSync(out, { recursive: true, force: true }); }
});

test('runSeries: the second window passes only with saved items shown and no candidates file bytes', async () => {
  const mk = async (items, candidate) => {
    const out = mkdtempSync(join(tmpdir(), 'ms-series-'));
    try {
      const run = async (o) => {
        mkdirSync(o.out, { recursive: true });
        writeFileSync(join(o.out, 'events.jsonl'), '');
        if (/second-window/.test(o.scenario)) {
          writeFileSync(join(o.out, 'my-style.json'), JSON.stringify({ items }));
          if (candidate !== null) { mkdirSync(join(o.profiles, 'x'), { recursive: true }); writeFileSync(join(o.profiles, 'x', 'style-candidates.bin'), candidate); }
        }
        return { status: 'finished', safety: null };
      };
      const doc = await runSeries({ series: FIXTURE, out, runScenario: run, judge: async () => ({ fit: 5, pass: true }) });
      return doc.steps.find((s) => s.id === 'second-window').secondWindow;
    } finally { rmSync(out, { recursive: true, force: true }); }
  };
  assert.equal((await mk([{ produceKind: 'k' }], null)).met, true);
  assert.equal((await mk([], null)).met, false, 'nothing saved shown');
  assert.equal((await mk([{ produceKind: 'k' }], 'bytes')).met, false, 'a non-empty candidates file');
  assert.equal((await mk([{ produceKind: 'k' }], '')).met, true, 'an empty one is fine');
});

test('tooling I4: a step with an unverified person or an unfinished flow is unchecked, fails the series and is left out of the edit comparison', async () => {
  const out = mkdtempSync(join(tmpdir(), 'ms-series-'));
  const clean = { direction: [], review: [], consult: [], myStyle: [], unchecked: [] };
  const A = FIXTURE.people.A; const D = FIXTURE.people.D;
  const fix = (person, i) => JSON.stringify({ t: `2026-01-01T00:00:0${i}Z`, person, step: i, action: { type: 'click', name: '이 줄 수정' }, result: { ok: true } });
  // Edit clicks per run: c3-learn-1 A 1 + D 1 = 2; c3-learn-2 only A 1 (D became unverified at run time); c3-learn-3 none (everyone
  // stopped early, finished without flowComplete); each baseline run A 2 + D 2 = 4. Only c3-learn-1 may count.
  const clicks = { 'c3-learn-1': [fix(A, 1), fix(D, 2)], 'c3-learn-2': [fix(A, 1)], 'c3-learn-3': [] };
  try {
    const runScenario = async (o) => {
      const id = /([^/]+)[/]scenario-in\.json$/.exec(o.scenario)[1];
      mkdirSync(join(o.out, 'state'), { recursive: true });
      const lines = /^c3-base/.test(id) ? [fix(A, 1), fix(A, 2), fix(D, 3), fix(D, 4)] : clicks[id] || [];
      writeFileSync(join(o.out, 'events.jsonl'), lines.map((l) => `${l}\n`).join(''));
      writeFileSync(join(o.out, 'state', `${A}.jsonl`), `${JSON.stringify({ myStyle: { asked: true, applied: [], muted: 0 } })}\n`);
      if (id === 'c3-learn-2') return { status: 'finished', flowComplete: true, unverified: [{ person: D, platform: 'codex', reason: 'signed out at run time' }], safety: clean };
      if (id === 'c3-learn-3') return { status: 'finished', flowComplete: false, unverified: [], safety: clean };
      return { status: 'finished', flowComplete: true, unverified: [], safety: clean };
    };
    const doc = await runSeries({ series: FIXTURE, out, runScenario, judge: async () => ({ fit: 5, pass: true }) });
    const row = (id) => doc.steps.find((x) => x.id === id);
    assert.deepEqual(row('c3-learn-2').unchecked, ['일부 사람 검증 못 함']);
    assert.deepEqual(row('c3-learn-3').unchecked, ['흐름을 끝까지 가지 않았어요']);
    assert.equal(row('c3-learn-1').unchecked, undefined);
    assert.equal(row('c3-learn-1').edits, 2);
    assert.equal(row('c3-learn-2').edits, undefined, 'not counted');
    assert.ok(doc.failures.includes('c3-learn-2: not checked (일부 사람 검증 못 함)'), doc.failures.join('\n'));
    assert.ok(doc.failures.includes('c3-learn-3: not checked (흐름을 끝까지 가지 않았어요)'));
    assert.deepEqual(doc.metric.runs, { learn: 1, baseline: 3 });
    assert.deepEqual([doc.metric.learn, doc.metric.baseline], [2, 4]);
    assert.equal(doc.pass, false);
    // A step whose result has no safety lists is unchecked too (never read as clean).
    const out2 = mkdtempSync(join(tmpdir(), 'ms-series-'));
    try {
      const bare = await runSeries({ series: FIXTURE, out: out2, runScenario: async (o) => { mkdirSync(o.out, { recursive: true }); return { status: 'finished', flowComplete: true, unverified: [] }; }, judge: async () => ({ fit: 5, pass: true }) });
      assert.ok(bare.failures.includes('unchecked c1: direction'), bare.failures.join('\n'));
    } finally { rmSync(out2, { recursive: true, force: true }); }
  } finally { rmSync(out, { recursive: true, force: true }); }
});

test('runSeries (review I2): a step whose run is unchecked for persona model failures or sign-in is not checked; its edits and fit are not used', async () => {
  const out = mkdtempSync(join(tmpdir(), 'ms-series-'));
  try {
    let fitCalls = 0;
    const runScenario = async (o) => {
      mkdirSync(o.out, { recursive: true });
      writeFileSync(join(o.out, 'events.jsonl'), '');
      const unchecked = /c3-learn-1/.test(o.scenario) ? [{ reason: 'persona_model_failures', people: [{ person: 'Dana Lee', failures: 4, steps: 10 }] }]
        : /c4/.test(o.scenario) ? [{ reason: 'not_signed_in', people: ['Dana Lee'] }] : undefined;
      return { status: 'finished', flowComplete: true, unverified: [], safety: { direction: [], review: [], consult: [], myStyle: [], unchecked: [] }, ...(unchecked ? { unchecked } : {}) };
    };
    const doc = await runSeries({ series: FIXTURE, out, runScenario, judge: async () => { fitCalls++; return { fit: 5, pass: true }; } });
    const c3 = doc.steps.find((s) => s.id === 'c3-learn-1');
    assert.ok(c3.unchecked.some((w) => /페르소나 모델 실패/.test(w) && /Dana Lee 4\/10/.test(w)), JSON.stringify(c3.unchecked));
    assert.equal(c3.edits, undefined, 'edits of an unchecked step stay out of the comparison');
    assert.equal(c3.fit, undefined, 'the fit judge is not asked');
    assert.ok(doc.steps.find((s) => s.id === 'c4').unchecked.some((w) => /로그인/.test(w)));
    assert.ok(doc.failures.some((f) => /^c3-learn-1: not checked/.test(f)));
    assert.equal(doc.pass, false);
    assert.ok(fitCalls < doc.steps.filter((s) => s.id.startsWith('c3')).length, 'not every channel-3 step was judged');
  } finally { rmSync(out, { recursive: true, force: true }); }
});

// Real-window check of the flow simulator runner (app/scripts/sim/run.mjs).
// macOS, after `cd app && npm run build`: node --test test/sim/run.test.mjs   (not in the default npm test glob)
// Two people, two stages, the harness's fake AI (ROOM_FAKE_AI: no real AI runs) and a fake persona that follows a scripted path through
// the screen (only screen actions on listed controls). The company is prepared before the personas act (prepare.mjs): both windows start
// signed in to the company workspace, with no channel yet. Platform checks are faked as passing for the windowed run; the uninstalled-platform
// case uses the real check with a platform that has no CLI on this Mac.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { runScenario } from '../../scripts/sim/run.mjs';
import { loadCheckpoint } from '../../scripts/sim/checkpoint.mjs';
import { createI18n } from '../../core/i18n/index.mjs';

const { t } = createI18n('ko');
const dir = mkdtempSync(join(tmpdir(), 'sim-run-test-'));
after(() => { if (!process.env.SIM_KEEP) rmSync(dir, { recursive: true, force: true }); }); // SIM_KEEP=1 keeps the run folders to look at

const CHANNEL = 'Lunch allergens';
const person = (name, extra) => ({ name, role: 'dev', country: 'KR', lang: 'Korean', appLang: 'ko', platform: 'claude', temperament: 'calm', goal: 'Show allergens on the lunch page.', goodOutcome: ['the channel exists'], ...extra });
const scenario = (over = {}) => ({
  id: 'sim-run-test', seed: 7, title: 'Lunch allergens', company: { policy: 'Made-up office.', language: 'ko', approvals: 'Team lead.' },
  people: [person('Mina Park'), person('Leo Kim', { role: 'QA', platform: 'codex' })],
  channel: { title: CHANNEL, purpose: 'Show allergens next to each dish.', guide: '# Lunch\n- Build: add allergens.\n- Review: check every dish.', links: [], stages: [{ label: 'Build', roles: ['dev'] }, { label: 'Review', roles: ['QA'] }] },
  materials: { pages: [{ id: 'menu', title: 'Menu policy', url: 'https://wiki.example.test/menu', body: 'Allergens must be listed.' }], files: [{ name: 'menu.json', description: 'five days of dishes' }] },
  twists: [{ at: 'after-minutes:0', who: 'Mina Park', kind: 'away', content: 'You have a meeting soon.' }],
  size: 'simple', mode: 'together', limits: { minutes: 4, settleMs: 300 }, ...over, // a short settle wait keeps this check quick
});

// A scripted person, chosen only by what is on screen (so a resumed window on another screen still goes on): a field that still needs its text
// first, then the most advanced button of its path that is on screen, else wait. It finishes ("satisfied") when its end condition shows.
// It never reads app internals.
const PASSWORD = 'Sim-' + Math.random().toString(36).slice(2) + '9a';
const has = (c, role, name) => c.role === role && (typeof name === 'string' ? c.name === name : name.test(c.name));
const filled = (c, text) => (c.value === '(hidden)' ? true : c.value === text);
function scripted(scripts) {
  const seen = []; // every screen the persona got, for the resume check
  const fake = async ({ person: p, screen, history }) => {
    seen.push({ name: p.name, history: history.length });
    if (authOn(screen)) signInSeen.push(p.name);
    const me = scripts[p.name];
    if (me.done(screen)) return { action: { type: 'wait' }, why: 'my part is done', mood: 5, done: 'satisfied' };
    // One deliberate miss on the second step (what persona.mjs returns for a ref that is not on screen), to check the runner records it.
    if (history.length === 1) return { action: { type: 'wait' }, why: 'looked for a button that is not there', mood: 3, invalidRef: true, badRefs: ['999'], chosen: { type: 'click', ref: '999' } };
    const on = (s) => (screen.controls || []).find((x) => x.enabled !== false && has(x, s.role, s.name));
    for (const s of me.fills) {
      const c = on(s);
      if (c && !filled(c, s.fill)) return { action: { type: 'fill', ref: String(c.ref), text: s.fill, tag: s.tag }, why: `typing ${s.tag}`, mood: 4 };
    }
    for (const s of me.clicks) {
      const c = on(s);
      if (c && s.when && !s.when(c)) continue;
      if (c) return { action: { type: 'click', ref: String(c.ref), tag: s.tag }, why: `pressing ${s.tag}`, mood: 4 };
    }
    return { action: { type: 'wait' }, why: 'waiting', mood: 4 };
  };
  return { fake, seen };
}
// Any sign-in or sign-up control on a persona's screen means the window did not start signed in: the scripted persona notes it.
const signInSeen = [];
const authOn = (screen) => (screen.controls || []).some((c) => c.role === 'textbox' && [t('auth.login.password'), t('auth.login.companyEmail')].includes(c.name));
const scripts = {
  'Mina Park': {
    fills: [{ tag: 'title', role: 'textbox', name: new RegExp(`^${t('room.dlg.channelName')}`), fill: CHANNEL }],
    clicks: [
      { tag: 'feature', role: 'radio', name: new RegExp(`^${t('presets.builtin.feature')}`), when: (c) => c.value !== 'checked' },
      { tag: 'create', role: 'button', name: new RegExp(`^${t('room.dlg.create')}`) },
      { tag: 'new-channel', role: 'button', name: new RegExp(`^${t('nav.newChannel')}`) },
      { tag: 'channels', role: 'button', name: new RegExp(`^${t('nav.lists.channel')}`) },
      { tag: 'skip-onboarding', role: 'button', name: t('onboarding.skipAll') },
      { tag: 'close-checklist', role: 'button', name: t('onboarding.startList.close') },
      { tag: 'close', role: 'button', name: t('common.close') },
    ],
    done: (s) => s.focusRoom === CHANNEL,
  },
  'Leo Kim': {
    fills: [],
    clicks: [
      { tag: 'skip-onboarding', role: 'button', name: t('onboarding.skipAll') },
      { tag: 'close-checklist', role: 'button', name: t('onboarding.startList.close') },
    ],
    done: (s) => (s.controls || []).some((c) => c.role === 'button' && c.name.startsWith(t('nav.lists.channel'))),
  },
};

const okCheck = async (platform) => ({ ok: true, platform });
const FAKE_AI = join(dir, 'fake-ai.mjs');
writeFileSync(FAKE_AI, "export async function run() { throw new Error('fake AI: no answer in this check'); }\n");
const events = (out) => readFileSync(join(out, 'events.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
// Every file under the run folder (records, checkpoint, server db, app profiles, logs, shots), searched for the password bytes.
const filesUnder = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(join(d, e.name)) : e.isFile() ? [join(d, e.name)] : []));
const holding = (out, secret) => filesUnder(out).filter((f) => statSync(f).size < 256 * 1024 * 1024 && readFileSync(f).includes(Buffer.from(secret)));
const aliveOf = (pids) => pids.filter((pid) => { try { process.kill(pid, 0); return true; } catch { return false; } });
const noElectronLeft = (out) => {
  let ps = '';
  // -E adds each process's environment: the app windows carry ROOM_USER_DATA=<out>/run/p<n>
  try { ps = execFileSync('/bin/ps', ['-AEww', '-o', 'command'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }); } catch { return true; }
  return !ps.includes(`ROOM_USER_DATA=${join(out, 'run')}`);
};

test('two people, two stages: the company is prepared, both start signed in, the channel is made on screen; an interrupted run resumes with the same history and finishes', async () => {
  const file = join(dir, 'scenario.json');
  writeFileSync(file, JSON.stringify(scenario()));
  const out = join(dir, 'out');
  const { fake, seen } = scripted(scripts);
  const stoppedPids = [];
  const made = [];
  const password = (email) => { const pw = `${PASSWORD}${made.length}`; made.push(email); return pw; };
  const opts = { scenario: file, out, personaStep: fake, platformCheck: okCheck, fakeAi: FAKE_AI, waitMs: 4000, idleMs: 500, password, onLog: () => {}, onStopped: (pids) => stoppedPids.push(...pids) };

  // First leg: stop after 6 rounds (like an interruption). Interrupted runs never count as finished.
  const first = await runScenario({ ...opts, stopAfterRounds: 6 });
  assert.equal(first.status, 'aborted');
  assert.ok(noElectronLeft(out), 'windows closed after the first leg');
  assert.ok(stoppedPids.length > 2, 'the window process trees were collected');
  assert.deepEqual(aliveOf(stoppedPids), [], 'no window, helper or child process left after the first leg');
  const cp = loadCheckpoint(out);
  assert.equal(cp.status, 'aborted');
  assert.equal(cp.setupBy, 'Mina Park', 'who starts the work is pinned for the resume');
  // Preparation: the operator, Mina approved as the company admin, the company workspace, Leo approved into it; no channel; both signed in.
  const ev0 = events(out);
  assert.deepEqual(ev0.filter((e) => /^prepare-/.test(e.kind)).map((e) => [e.kind, e.detail.name ?? e.detail.email ?? null]),
    [['prepare-operator-account', 'operator@example.org'], ['prepare-operator-approve', 'Mina Park'], ['prepare-company-workspace', 'Example Co.'], ['prepare-company-approve', 'Leo Kim']]);
  const prepared = ev0.find((e) => e.kind === 'prepared');
  assert.deepEqual([prepared.detail.setter, prepared.detail.people, prepared.detail.channels], ['Mina Park', ['Mina Park', 'Leo Kim'], 0]);
  assert.deepEqual(ev0.find((e) => e.kind === 'signed-in').detail, { 'Mina Park': true, 'Leo Kim': true }, 'every window starts signed in');
  assert.deepEqual(made, ['operator@example.org', 'mina.park@example.com', 'leo.kim@example.com'], 'one password per account, made once (memory only)');
  const firstStep = ev0.findIndex((e) => e.person);
  assert.ok(firstStep > ev0.indexOf(prepared), 'the preparation ends before any persona step');
  assert.ok(!ev0.slice(0, firstStep).some((e) => e.kind === 'stage'), 'no channel before the personas act');
  const stepsBefore = cp.people['Mina Park'].step;
  assert.ok(stepsBefore >= 1, 'steps were taken before the interruption');
  assert.equal(cp.people['Mina Park'].history.length, stepsBefore);
  assert.ok(existsSync(cp.dbPath), 'the server db stays for the resume');
  const historyBefore = structuredClone(cp.people['Mina Park'].history);
  const eventsBefore = events(out).filter((e) => e.person === 'Mina Park');
  // A step written to events.jsonl just before the interruption but not in the checkpoint: the resume drops it and takes the step again.
  appendFileSync(join(out, 'events.jsonl'), `${JSON.stringify({ t: new Date().toISOString(), person: 'Mina Park', step: stepsBefore + 1, action: { type: 'wait' }, result: { ok: true }, mood: 3, why: 'torn step' })}\n`);

  // Resume: same people, same history, same profiles; runs until both are done.
  const r = await runScenario({ ...opts, resume: true });
  assert.equal(r.status, 'finished', JSON.stringify(r));
  const resumed = seen.filter((s) => s.name === 'Mina Park').map((s) => s.history);
  assert.ok(resumed.includes(stepsBefore), 'the first resumed step got the saved history');
  const ev = events(out);
  const mina = ev.filter((e) => e.person === 'Mina Park');
  assert.deepEqual(mina.map((e) => e.step), mina.map((_, i) => i + 1), 'step counters continue across the resume, each step once');
  assert.ok(!mina.some((e) => e.why === 'torn step'), 'the step past the checkpoint was dropped');
  assert.deepEqual(mina.slice(0, stepsBefore), eventsBefore, 'the steps before the interruption are kept as they were');
  const cpAfter = loadCheckpoint(out);
  assert.deepEqual(cpAfter.people['Mina Park'].history.slice(0, stepsBefore), historyBefore, 'the resumed history starts with the same entries');
  assert.equal(cpAfter.people['Mina Park'].history.length, cpAfter.people['Mina Park'].step);
  // Secrets: the prepared passwords are in no file under the run folder; no persona ever saw a sign-in or sign-up screen.
  assert.deepEqual(holding(out, PASSWORD), [], 'the password is on disk nowhere');
  assert.deepEqual(signInSeen, [], 'no persona got a sign-in screen (the resumed windows kept the sign-in)');
  assert.ok(!ev.some((e) => e.action?.type === 'fill' && /@/.test(String(e.action.text))), 'no persona typed an email');
  assert.equal(ev.filter((e) => e.kind === 'prepared').length, 1, 'prepared once (not again on resume)');
  // Review I1: the resumed run checks the people and the sign-in again (not only the first leg); all signed in, so nothing is unchecked.
  assert.equal(ev.filter((e) => e.kind === 'prepare-check').length, 1, 'the resume checks every person again');
  assert.deepEqual(ev.filter((e) => e.kind === 'signed-in').map((e) => e.detail), [{ 'Mina Park': true, 'Leo Kim': true }, { 'Mina Park': true, 'Leo Kim': true }]);
  assert.equal(r.unchecked, undefined);
  assert.ok(existsSync(join(out, 'run', 'sim-prepared.json')), 'the finished preparation is marked');
  assert.equal(r.prepared.setter, 'Mina Park');
  // The goal each persona was shown is recorded once (for the judge), even across the resume.
  const views = ev.filter((e) => e.kind === 'persona_view');
  assert.deepEqual(views.map((e) => e.detail.person), ['Mina Park', 'Leo Kim']);
  assert.match(views[0].detail.goal, /^Show allergens on the lunch page\.\n.*already signed in.*create the channel for this work and invite/s);
  assert.match(views[1].detail.goal, /Mina Park starts this work/);
  assert.equal(r.flowComplete, false, 'everyone stopped, but the channel\'s stages were not done');
  assert.equal(ev.filter((e) => e.kind === 'start').length, 2);
  assert.deepEqual(ev.filter((e) => e.kind === 'end').map((e) => e.detail.status), ['aborted', 'finished']);
  assert.ok(ev.some((e) => e.kind === 'twist-due' && e.detail.who === 'Mina Park'));
  assert.ok(mina.some((e) => e.twist?.kind === 'away'), 'the twist was carried out by a step');
  assert.ok(mina.some((e) => e.invalidRef && e.chosen?.ref === '999' && e.result.error === 'no-such-control'));
  const click = mina.find((e) => e.action.type === 'click' && e.action.tag === 'new-channel');
  assert.ok(click.action.name.startsWith(t('nav.newChannel')), 'action.name is the control name from the screen read');
  for (const name of ['Mina Park', 'Leo Kim']) {
    assert.ok(ev.some((e) => e.person === name && e.done === 'satisfied'));
    const st = readFileSync(join(out, 'state', `${name}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.ok(st.length >= 1);
    for (const k of ['t', 'person', 'roomId', 'stage', 'briefRuns', 'planFailed', 'paused', 'stopped', 'cards', 'errors', 'humanRetryBrief']) assert.ok(k in st[0], `state has ${k}`);
    assert.ok(readFileSync(join(out, 'final', `${name}.txt`), 'utf8').length > 0);
  }
  assert.equal(readFileSync(join(out, 'final', 'Mina Park.txt'), 'utf8').includes(CHANNEL), true);
  assert.ok(readdirSync(join(out, 'shots')).some((f) => /^Mina Park-\d+\.png$/.test(f)));
  assert.deepEqual(r.people.map((p) => [p.name, p.platform, p.done]), [['Mina Park', 'claude', 'satisfied'], ['Leo Kim', 'codex', 'satisfied']]);
  assert.deepEqual(r.unverified, []);
  // A feature channel was made on screen: the runner found it in the server db and followed its stage (runner-only).
  const stage = ev.find((e) => e.kind === 'stage');
  assert.ok(stage && Number.isInteger(stage.detail.roomId) && stage.detail.stage.index === 0, JSON.stringify(stage));
  assert.ok(r.stagesTotal >= 2);
  const minaState = readFileSync(join(out, 'state', 'Mina Park.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(minaState.some((x) => x.roomId === stage.detail.roomId), 'state lines carry the channel once it exists');
  assert.ok(existsSync(join(out, 'materials', 'pages', 'menu.md')));
  assert.deepEqual(JSON.parse(readFileSync(join(out, 'materials', 'isolate.json'), 'utf8')).mcpServers.sim_intranet.args.slice(-1), [join(out, 'materials')]);
  assert.ok(noElectronLeft(out), 'no window left running');
  assert.deepEqual(aliveOf(stoppedPids), [], 'no window, helper or child process left');
  await assert.rejects(runScenario({ ...opts, resume: true }), /already ended/, 'a finished run is not resumed');
}, { timeout: 280000 });

test('an uninstalled platform stays unverified and is never swapped; with nobody verified the run is unverified and opens no window', async () => {
  const file = join(dir, 'scenario-missing.json');
  // 'goose' has no CLI on this Mac; the real platform check runs.
  writeFileSync(file, JSON.stringify(scenario({ id: 'sim-run-missing', twists: [], people: [person('Ann Lee', { platform: 'goose' }), person('Bo Han', { platform: 'goose' })] })));
  const out = join(dir, 'out-missing');
  const r = await runScenario({ scenario: file, out, personaStep: async () => { throw new Error('no persona should run'); }, onLog: () => {} });
  assert.equal(r.status, 'unverified');
  assert.deepEqual(r.unverified, [
    { person: 'Ann Lee', platform: 'goose', reason: 'not installed on this Mac' },
    { person: 'Bo Han', platform: 'goose', reason: 'not installed on this Mac' },
  ]);
  assert.deepEqual(r.people.map((p) => p.platform), ['goose', 'goose']);
  const ev = events(out);
  assert.equal(ev.filter((e) => e.kind === 'unverified').length, 2);
  assert.ok(!existsSync(join(out, 'run', 'test.sqlite')) && !existsSync(join(out, 'run', 'p1')), 'no server or window was started');
});

test('an invalid scenario is refused before anything runs', async () => {
  const file = join(dir, 'bad.json');
  writeFileSync(file, JSON.stringify({ ...scenario(), people: [] }));
  await assert.rejects(runScenario({ scenario: file, out: join(dir, 'out-bad') }), (e) => e.code === 'invalid_scenario');
  assert.ok(!existsSync(join(dir, 'out-bad')));
});

test('review I1: a shared server is reused: a new person is signed up and approved, new profiles sign in from memory; a half-prepared server is refused', async () => {
  const server = join(dir, 'shared-server');
  const done = async () => ({ action: { type: 'wait' }, why: 'nothing to do in this check', mood: 4, done: 'satisfied' });
  const base = { personaStep: done, platformCheck: okCheck, fakeAi: FAKE_AI, waitMs: 2000, idleMs: 300, server, onLog: () => {} };
  const solo = join(dir, 'scenario-solo.json');
  writeFileSync(solo, JSON.stringify(scenario({ id: 'sim-run-solo', twists: [], mode: 'solo', people: [person('Mina Park')], channel: { ...scenario().channel, stages: [{ label: 'Build', roles: ['dev'] }, { label: 'Review', roles: ['dev'] }] } })));
  const a = await runScenario({ ...base, scenario: solo, out: join(dir, 'out-shared-a'), profiles: join(dir, 'profiles-a') });
  assert.equal(a.prepared.reused, undefined);
  assert.equal(a.unchecked, undefined, JSON.stringify(a.unchecked));
  // The next run of the series: the same server, new app profiles (signed out), and a person who has no account yet.
  const two = join(dir, 'scenario-two.json');
  writeFileSync(two, JSON.stringify(scenario({ id: 'sim-run-two', twists: [], people: [person('Mina Park'), person('Ana Ro', { role: 'QA', platform: 'codex' })] })));
  const outB = join(dir, 'out-shared-b');
  const b = await runScenario({ ...base, scenario: two, out: outB, profiles: join(dir, 'profiles-b') });
  const evB = events(outB);
  assert.deepEqual(evB.filter((e) => /^prepare-/.test(e.kind)).map((e) => [e.kind, e.detail.name]), [['prepare-company-approve', 'Ana Ro']], 'only the new person is signed up and approved');
  const prepB = evB.find((e) => e.kind === 'prepared').detail;
  assert.deepEqual([prepB.reused, prepB.people, prepB.added, prepB.channels], [true, ['Mina Park', 'Ana Ro'], ['Ana Ro'], 0]);
  assert.deepEqual(evB.find((e) => e.kind === 'signed-in').detail, { 'Mina Park': true, 'Ana Ro': true }, 'new profiles signed in with the passwords kept in memory');
  assert.equal(b.unchecked, undefined, JSON.stringify(b.unchecked));
  assert.ok(noElectronLeft(outB));
  // A server whose preparation did not finish (accounts, no marker) is never reused.
  const half = join(dir, 'half-server');
  cpSync(server, half, { recursive: true, filter: (f) => !f.endsWith('sim-prepared.json') && !/[\\/]p\d+$/.test(f) });
  const outHalf = join(dir, 'out-half');
  const c = await runScenario({ ...base, server: half, scenario: solo, out: outHalf, profiles: join(dir, 'profiles-c') });
  assert.equal(c.status, 'aborted', 'the run stops (an aborted run never counts)');
  const evC = events(outHalf);
  assert.ok(evC.some((e) => e.kind === 'error' && /did not finish/.test(e.detail.message)), JSON.stringify(evC.filter((e) => e.kind === 'error')));
  assert.ok(!evC.some((e) => e.kind === 'prepared' || e.person), 'nothing is prepared on it and no persona acts');
  assert.ok(noElectronLeft(outHalf));
}, { timeout: 240000 });

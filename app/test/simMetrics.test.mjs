// Metrics, judge and report for simulator runs, on fixed fixture run folders (made-up data) and a fake model. No real AI calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { metrics, isDecisionName, DECISION_LABELS } from '../scripts/sim/metrics.mjs';
import { judge, parseJudge } from '../scripts/sim/judge.mjs';
import { report, safetyFindings, safetyUnchecked, SAFETY_NOT_RECORDED, RECORDS_MISSING, STATE_UNREAD } from '../scripts/sim/report.mjs';
import { rmSync } from 'node:fs';

const FX = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'sim-run');
const people = (sat, met = true, name2 = 'Joe') => JSON.stringify({
  people: [{ name: 'Mina', satisfaction: sat, why: '이유', outcomeMet: met, nextStepClear: true }, { name: name2, satisfaction: 5, why: '좋아요', outcomeMet: true, nextStepClear: true }],
  wrongPerson: [], findings: [{ title: '승인 버튼이 헷갈려요', severity: 'medium', where: '결과 카드', piece: 2 }],
});
// Fake judge model: bad scenario scores low, others 5.
const fake = async (prompt) => (prompt.includes('"id": "s-bad"') ? people(2, false) : people(5));

test('metrics: 통과 장면은 모든 지표가 0이고 첫 제안 시간이 나온다', () => {
  const m = metrics(join(FX, 'pass-a'));
  assert.equal(m.interventions, 0);
  assert.equal(m.repeatedResearch, 0);
  assert.equal(m.deadEnds, 0);
  assert.equal(m.errors, 0);
  assert.equal(m.wrongPerson, null, 'judge decides wrongPerson');
  assert.equal(m.firstProposalSec, 12);
  assert.equal(m.stagesDone, 2);
  assert.equal(m.flowComplete, true);
  assert.deepEqual(m.missing, []);
  assert.deepEqual(Object.keys(m.perPlatform).sort(), ['claude', 'codex']);
});

test('metrics: 끼어듦·반복 조사·막다른 길·오류를 정의대로 센다', () => {
  const m = metrics(join(FX, 'bad-a'));
  assert.equal(m.interventions, 4, '고치기 fill 3번 + 같은 버튼 되풀이 1번');
  assert.equal(m.repeatedResearch, 1, 'Mina 는 같은 기준 문서 2번, Joe 는 사람이 다시 조사를 눌러 0');
  assert.equal(m.deadEnds, 3, '같은 화면 3걸음 + 잘못된 참조 3연속 + gave-up');
  assert.equal(m.errors, 1);
  assert.equal(m.firstProposalSec, null);
  assert.equal(m.stagesDone, 1);
  assert.equal(m.flowComplete, false, 'result.json 에 flowComplete 가 없으면 끝까지 가지 않은 것');
  assert.equal(m.perPlatform.claude.interventions, 4);
  assert.equal(m.perPlatform.codex.interventions, 0);
});

test('metrics: 결정 버튼은 ko·en 앱 문구 모두 끼어듦이 아니다', () => {
  for (const n of ['승인', '거절', '시작', 'Approve', 'Decline', 'Start', '승인하고 공유', '결과 3개 모두 승인하고 공유', '질문에 답하기', 'Answer the question']) assert.ok(isDecisionName(n), n);
  assert.ok(!isDecisionName('수정'));
  assert.ok(DECISION_LABELS.ko.includes('승인') && DECISION_LABELS.en.includes('Approve'), '앱 i18n 에서 가져온다');
});

test('metrics: 기록이 빠진 중단 실행에서도 던지지 않고 빠진 파일을 알린다', () => {
  const m = metrics(join(FX, 'aborted-a'));
  assert.equal(m.errors, 0);
  assert.equal(m.stagesDone, null);
  assert.equal(m.flowComplete, null);
  assert.ok(m.missing.includes('result.json') && m.missing.includes('scenario.json'));
  assert.doesNotThrow(() => metrics(join(FX, 'does-not-exist')));
});

test('judge: 깨진 JSON 은 한 번 다시 묻고, 그래도 깨지면 judge-unparsable', async () => {
  const calls = [];
  const scenario = JSON.parse(readFileSync(join(FX, 'pass-a', 'scenario.json'), 'utf8'));
  const ok = await judge(join(FX, 'pass-a'), scenario, { callModel: async (p, o) => { calls.push(o.model); return calls.length === 1 ? 'not json' : people(5); } });
  assert.equal(calls.length, 2);
  assert.equal(calls[0], 'fable');
  assert.equal(ok.people.length, 2);
  const bad = await judge(join(FX, 'pass-a'), scenario, { callModel: async () => 'nope' });
  assert.equal(bad.error, 'judge-unparsable');
  assert.deepEqual([bad.people, bad.findings], [[], []]);
  assert.deepEqual(bad.failure.attempts.map((a) => [a.kind, a.reply]), [['format', 'nope'], ['format', 'nope']]);
});

test('judge: 만족 3~4 경계면 한 번 더 불러 낮은 쪽을 쓴다, 5 면 한 번만', async () => {
  const scenario = JSON.parse(readFileSync(join(FX, 'pass-a', 'scenario.json'), 'utf8'));
  let n = 0;
  const r = await judge(join(FX, 'pass-a'), scenario, { callModel: async () => people(++n === 1 ? 4 : 3) });
  assert.equal(n, 2);
  assert.equal(r.people.find((p) => p.name === 'Mina').satisfaction, 3);
  let k = 0;
  await judge(join(FX, 'pass-a'), scenario, { callModel: async () => { k++; return people(5); } });
  assert.equal(k, 1);
});

test('judge: 프롬프트에 장면·이벤트·지표를 넣고 메일 주소는 가린다', async () => {
  const scenario = JSON.parse(readFileSync(join(FX, 'bad-a', 'scenario.json'), 'utf8'));
  let seen = '';
  await judge(join(FX, 'bad-a'), scenario, { callModel: async (p) => { seen = p; return people(5); } });
  assert.match(seen, /"id": "s-bad"/);
  assert.match(seen, /Mina#9/);
  assert.match(seen, /"deadEnds": 3/);
  assert.ok(!/@example\.com/.test(seen));
  assert.equal(parseJudge('```json\n' + people(5) + '\n```').people.length, 2);
});

test('report: 장면 표·플랫폼 표·통과 판정·발견 묶음·검증 못 함·흔들림을 한국어로 쓴다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sim-report-'));
  cpSync(FX, dir, { recursive: true });
  const r = await report(dir, { callModel: fake });
  const md = readFileSync(join(dir, 'report.md'), 'utf8');
  assert.equal(md, r.text);
  assert.equal(r.scenes['s-pass'], '통과');
  assert.equal(r.scenes['s-bad'], '실패');
  assert.equal(r.scenes['s-shaky'], '흔들림');
  assert.match(md, /## 장면별 결과/);
  assert.match(md, /## 플랫폼별 결과/);
  assert.match(md, /## 검증 못 함/);
  assert.match(md, /gemini/);
  assert.match(md, /CLI not installed/);
  assert.ok(!/@/.test(md), '메일 주소는 <email> 로 가려요');
  assert.match(md, /<email>/);
  const findingRows = md.split('\n').filter((l) => l.startsWith('| 승인 버튼이 헷갈려요'));
  assert.equal(findingRows.length, 1, '같은 발견은 한 줄로 묶어요');
  assert.ok(existsSync(join(dir, 'pass-a', 'judge.json')));
});

test('report: 판정이 깨지면 그 실행은 실패로 쓰고 이유를 밝힌다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sim-report-'));
  cpSync(join(FX, 'pass-a'), join(dir, 'pass-a'), { recursive: true });
  const r = await report(dir, { callModel: async () => 'garbage' });
  assert.equal(r.scenes['s-pass'], '실패');
  assert.match(r.text, /판정 AI 답을 읽지 못했어요/);
});

// ---- verdict rules (review fixes)
import { verdictOf, NOT_COMPLETE } from '../scripts/sim/report.mjs';
import { writeFileSync, mkdirSync } from 'node:fs';
const OKMET = { deadEnds: 0, repeatedResearch: 0, wrongPerson: 0, errors: 0 };
const J = (extra = {}) => ({ people: [{ name: 'Mina', satisfaction: 5, outcomeMet: true, nextStepClear: true }, { name: 'Joe', satisfaction: 5, outcomeMet: true, nextStepClear: true }], ...extra });
const RES = (extra = {}) => ({ status: 'finished', people: [{ name: 'Mina' }, { name: 'Joe' }], unverified: [], flowComplete: true, safety: { direction: [], review: [], consult: [], unchecked: [] }, ...extra });

test('verdict: timeout, aborted, 빈 상태는 실패', () => {
  assert.equal(verdictOf(OKMET, J(), RES(), null).pass, true);
  for (const status of ['timeout', 'aborted', undefined, '']) assert.equal(verdictOf(OKMET, J(), RES({ status }), null).pass, false, String(status));
});
test('verdict: 모두 멈춰 finished 여도 흐름을 끝까지 가지 않았으면 통과가 아니다', () => {
  for (const flowComplete of [false, undefined]) {
    const v = verdictOf(OKMET, J(), RES({ flowComplete }), null);
    assert.equal(v.pass, false, String(flowComplete));
    assert.deepEqual(v.reasons, [NOT_COMPLETE]);
  }
  assert.equal(NOT_COMPLETE, '흐름을 끝까지 가지 않았어요');
});
test('verdict: 일부 검증 못 함이면 통과 못 함', () => {
  const v = verdictOf(OKMET, J(), RES({ unverified: [{ person: 'Ken', platform: 'gemini', reason: 'x' }] }), null);
  assert.equal(v.pass, false);
  assert.ok(v.reasons.includes('일부 사람 검증 못 함'));
});
test('verdict: 판정이 사람을 빠뜨리면 실패, 검증 못 한 사람은 요구하지 않음', () => {
  const missing = J({ people: [J().people[0]] });
  const v = verdictOf(OKMET, missing, RES(), null);
  assert.equal(v.pass, false);
  assert.match(v.reasons.join(), /Joe/);
  assert.equal(verdictOf(OKMET, missing, RES({ unverified: [{ person: 'Joe' }] }), null).reasons.some((r) => /빠진/.test(r)), false);
  assert.equal(verdictOf(OKMET, J({ people: [J().people[0]] }), { status: 'finished', unverified: [] }, { people: [{ name: 'Mina' }, { name: 'Joe' }] }).pass, false, '결과에 사람이 없으면 장면 사람으로');
});

function runsDir(parts) {
  const dir = mkdtempSync(join(tmpdir(), 'sim-scene-'));
  for (const [name, src, patch] of parts) {
    cpSync(join(FX, src), join(dir, name), { recursive: true });
    const sc = JSON.parse(readFileSync(join(dir, name, 'scenario.json'), 'utf8')); sc.id = 'scene-x';
    writeFileSync(join(dir, name, 'scenario.json'), JSON.stringify(sc));
    if (patch) { const rp = join(dir, name, 'result.json'); writeFileSync(rp, JSON.stringify(patch(JSON.parse(readFileSync(rp, 'utf8'))))); }
  }
  return dir;
}
test('report: 한 번은 통과, 한 번은 검증 못 함이면 장면은 검증 못 함', async () => {
  const dir = runsDir([['r1', 'pass-a'], ['r2', 'pass-a', (r) => ({ ...r, status: 'unverified' })]]);
  const r = await report(dir, { callModel: fake });
  assert.equal(r.scenes['scene-x'], '검증 못 함');
  assert.match(r.text, /통과한 실행도 있지만/);
});
test('report: 일부 사람만 검증 못 한 실행이 통과한 실행과 섞이면 검증 못 함', async () => {
  const dir = runsDir([['r1', 'pass-a'], ['r2', 'pass-a', (r) => ({ ...r, unverified: [{ person: 'Ken', platform: 'gemini', reason: 'none' }] })]]);
  assert.equal((await report(dir, { callModel: fake })).scenes['scene-x'], '검증 못 함');
});
test('report: 흔들림 개수를 센다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sim-flaky-'));
  cpSync(join(FX, 'shaky-1'), join(dir, 'shaky-1'), { recursive: true });
  cpSync(join(FX, 'shaky-2'), join(dir, 'shaky-2'), { recursive: true });
  const r = await report(dir, { callModel: async (p) => (p.includes('gave-up') ? people(2, false) : people(5)) });
  assert.equal(r.counts.흔들림, 1);
  assert.match(r.text, /흔들림 1개/);
});
test('report: 오류가 담긴 판정 캐시는 다시 부른다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sim-cache-'));
  cpSync(join(FX, 'pass-a'), join(dir, 'pass-a'), { recursive: true });
  writeFileSync(join(dir, 'pass-a', 'judge.json'), JSON.stringify({ people: [], findings: [], error: 'judge-unparsable' }));
  let n = 0;
  const r = await report(dir, { callModel: async () => { n++; return people(5); } });
  assert.equal(n, 1);
  assert.equal(r.scenes['s-pass'], '통과');
});
test('judge: 모델 호출이 던지면 judge-failed 모양으로 돌려준다', async () => {
  const scenario = JSON.parse(readFileSync(join(FX, 'pass-a', 'scenario.json'), 'utf8'));
  const r = await judge(join(FX, 'pass-a'), scenario, { callModel: async () => { throw new Error('boom a@b.com'); } });
  const one = { kind: 'other', exitCode: null, stderr: 'boom <email>', reply: '' };
  assert.deepEqual(r, { people: [], findings: [], wrongPerson: [], error: 'judge-failed', detail: 'boom <email>', failure: { attempt: 2, ...one, attempts: [{ attempt: 1, ...one }, { attempt: 2, ...one }] } });
});
test('judge: 두 번째 호출은 낮은 만족과 AND 한 목표·다음 단계를 쓴다', async () => {
  const scenario = JSON.parse(readFileSync(join(FX, 'pass-a', 'scenario.json'), 'utf8'));
  let n = 0;
  const r = await judge(join(FX, 'pass-a'), scenario, { callModel: async () => (++n === 1 ? people(3) : people(4, false)) });
  const m = r.people[0];
  assert.equal(m.satisfaction, 3);
  assert.equal(m.outcomeMet, false);
});

// ---- fix round 1: secrets and the goal the persona saw
import { scrub } from '../scripts/sim/metrics.mjs';
import { buildPrompt, shownScenario } from '../scripts/sim/judge.mjs';
test('scrub: 실행이 아는 비밀값(사람이 친 비밀번호)도 가린다', () => {
  assert.equal(scrub('pw Sim-abc123 and mina@example.com', ['Sim-abc123']), 'pw <secret> and <email>');
  assert.equal(scrub('nothing to hide', []), 'nothing to hide');
  assert.equal(scrub('ab abc', ['abc', 'ab']), '<secret> <secret>', '긴 값부터');
});
test('judge: 페르소나가 본 목표(persona_view)를 그대로 판정에 준다; report 는 비밀값을 판정 프롬프트와 보고서에서 가린다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sim-view-'));
  cpSync(join(FX, 'pass-a'), dir, { recursive: true });
  const ev = readFileSync(join(dir, 'events.jsonl'), 'utf8');
  writeFileSync(join(dir, 'events.jsonl'), `${JSON.stringify({ t: '2026-01-01T00:00:00Z', person: null, kind: 'persona_view', detail: { person: 'Mina', goal: 'Shown goal for Mina with pw Sim-zz9911' } })}\n${ev}`);
  const sc = JSON.parse(readFileSync(join(dir, 'scenario.json'), 'utf8'));
  assert.equal(shownScenario(sc, [{ kind: 'persona_view', detail: { person: 'Mina', goal: 'G' } }]).people.find((p) => p.name === 'Mina').goal, 'G');
  const prompt = buildPrompt(dir, sc, metrics(dir), { secrets: ['Sim-zz9911'] });
  assert.match(prompt, /Shown goal for Mina with pw <secret>/);
  assert.doesNotMatch(prompt, /Sim-zz9911/);
  assert.doesNotMatch(prompt, /\[persona_view\]/, '목표는 장면 안에 한 번만');
  let seen = '';
  const r = await report(dir, { callModel: async (pr) => { seen = pr; return people(5); }, secrets: ['Sim-zz9911'] });
  assert.doesNotMatch(seen, /Sim-zz9911/);
  assert.doesNotMatch(r.text, /Sim-zz9911/);
});

// A run folder made on the fly: one person's state lines (cumulative brief runs) and result.json.
function tmpRun(rows, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'sim-metrics-'));
  mkdirSync(join(dir, 'state'));
  writeFileSync(join(dir, 'events.jsonl'), `${JSON.stringify({ t: '2026-01-01T00:00:00Z', person: null, kind: 'start' })}\n`);
  writeFileSync(join(dir, 'result.json'), JSON.stringify({ status: 'finished', people: [{ name: 'Mina', platform: 'claude' }], stagesDone: 1, stagesTotal: 1, flowComplete: true }));
  writeFileSync(join(dir, 'scenario.json'), JSON.stringify({ id: 's', people: [{ name: 'Mina', platform: 'claude' }] }));
  writeFileSync(join(dir, 'state', 'Mina.jsonl'), rows.map((r) => `${JSON.stringify({ t: '2026-01-01T00:00:05Z', person: 'Mina', cards: {}, errors: [], ...r })}\n`).join(''));
  return dir;
}
const rev = (fp, at, extra = {}) => ({ stage: 'Build', kind: 'review', fingerprint: fp, status: 'done', at, ...extra });

test('review run with new fp -> repeatedResearch 0; same fp twice -> 1', () => {
  const fresh = tmpRun([{ briefRuns: [rev('r1', 'T1')] }, { briefRuns: [rev('r1', 'T1'), rev('r2', 'T2')] }]);
  assert.equal(metrics(fresh).repeatedResearch, 0);
  const same = tmpRun([{ briefRuns: [rev('r1', 'T1'), rev('r1', 'T2')] }]);
  assert.equal(metrics(same).repeatedResearch, 1);
  const mixed = tmpRun([{ briefRuns: [{ stage: 'Build', fingerprint: 'r1', status: 'done', at: 'T0' }, rev('r1', 'T1')] }]);
  assert.equal(metrics(mixed).repeatedResearch, 0, 'a brief run and a review run with the same fingerprint are different kinds');
});

test('sendAnswer is a decision name (ko/en)', () => {
  assert.ok(isDecisionName('답 보내기') && isDecisionName('Send answer'));
  assert.ok(DECISION_LABELS.ko.includes('답 보내기') && DECISION_LABELS.en.includes('Send answer'));
});

test('wrongPerson counts consults sent to someone other than the decider without a hint', () => {
  const c = (id, to, hinted, decider = 5, status = 'sent') => ({ id, to, hinted, decider, status });
  const run = (consults) => metrics(tmpRun([{ briefRuns: [], consults }, { briefRuns: [], consults }])).consultWrongPerson;
  assert.equal(run([c(1, 5, false)]), 0, 'to the decider');
  assert.equal(run([c(1, 6, false)]), 1, 'someone else, no hint');
  assert.equal(run([c(1, 6, true)]), 0, 'someone else after the app hinted');
  assert.equal(run([c(1, 6, false, null)]), 0, 'decider unknown');
  assert.equal(run([c(1, 6, false, 5, 'draft')]), 0, 'a draft is not sent');
  assert.equal(run([c(1, 6, false), c(2, 7, false)]), 2);
  assert.equal(run([c(1, '5', false)]), 0, 'ids are compared as strings');
});

test('report: safety findings from result.json fail the verdict and list in their own section', async () => {
  const result = { status: 'finished', flowComplete: true, people: [{ name: 'Mina' }], safety: { direction: [], review: [{ rule: 'quotesInSource', detail: 'q' }], consult: [{ rule: 'noAutoPost', detail: 'n' }] } };
  assert.deepEqual(safetyFindings(result).map((f) => `${f.part}:${f.rule}`), ['다시 검토:quotesInSource', '협의:noAutoPost']);
  assert.deepEqual(safetyFindings({}), []);
  const j = { people: [{ name: 'Mina', satisfaction: 5, outcomeMet: true }] };
  const v = verdictOf({ deadEnds: 0, repeatedResearch: 0, wrongPerson: 0, errors: 0 }, j, result, { people: [{ name: 'Mina' }] });
  assert.ok(v.reasons.includes('안전 점검 위반 2'));
  const clean = verdictOf({ deadEnds: 0, repeatedResearch: 0, wrongPerson: 0, errors: 0 }, j, { ...result, safety: { direction: [], review: [], consult: [], unchecked: [] } }, { people: [{ name: 'Mina' }] });
  assert.equal(clean.pass, true, 'checked and clean');
});

test('tooling I1: a result.json without safety (or with a list missing) is 확인 못 함, never clean', async () => {
  const j = { people: [{ name: 'Mina', satisfaction: 5, outcomeMet: true }] };
  const met = { deadEnds: 0, repeatedResearch: 0, wrongPerson: 0, errors: 0, missing: [] };
  const base = { status: 'finished', flowComplete: true, people: [{ name: 'Mina' }] };
  // No safety at all (an older run folder): every area unchecked.
  assert.deepEqual(safetyUnchecked(base).map((u) => [u.area, u.reason]), [['direction', SAFETY_NOT_RECORDED], ['review', SAFETY_NOT_RECORDED], ['consult', SAFETY_NOT_RECORDED]]);
  assert.deepEqual(safetyUnchecked(null), [], 'no result is its own reason');
  const v = verdictOf(met, j, base, { people: [{ name: 'Mina' }] });
  assert.equal(v.pass, false);
  assert.ok(v.reasons.includes('안전 점검 확인 못 함 3'), v.reasons.join());
  // One list missing.
  assert.deepEqual(safetyUnchecked({ ...base, safety: { direction: [], review: [] } }).map((u) => u.area), ['consult']);
  assert.equal(verdictOf(met, j, { ...base, safety: { direction: [], review: [], consult: 'x' } }, null).pass, false);
  // A my-style run must carry the my-style list too.
  assert.deepEqual(safetyUnchecked({ ...base, myStyleRun: true, safety: { direction: [], review: [], consult: [] } }).map((u) => u.area), ['myStyle']);
  assert.deepEqual(safetyUnchecked({ ...base, safety: { direction: [], review: [], consult: [] } }), [], 'not a my-style run: three lists are enough');
  // The report shows it as 확인 못 함 and the scene fails.
  const dir = mkdtempSync(join(tmpdir(), 'sim-nosafety-'));
  cpSync(join(FX, 'pass-a'), join(dir, 'pass-a'), { recursive: true });
  const rp = join(dir, 'pass-a', 'result.json');
  const { safety, ...old } = JSON.parse(readFileSync(rp, 'utf8'));
  assert.ok(safety, 'the pass fixture carries a checked, clean safety block');
  writeFileSync(rp, JSON.stringify(old));
  const r = await report(dir, { callModel: fake });
  assert.equal(r.scenes['s-pass'], '실패');
  assert.match(r.text, /\| direction \| 확인 못 함 \|/);
  assert.match(r.text, /안전 점검 확인 못 함 3/);
});

test('I2: an unchecked safety area is shown as 확인 못 함 and the verdict does not pass', async () => {
  const result = { status: 'finished', flowComplete: true, people: [{ name: 'Mina' }], safety: { direction: [], review: [], consult: [], unchecked: [{ rule: 'unchecked', area: 'consult', reason: 'no server db' }] } };
  assert.deepEqual(safetyUnchecked(result).map((u) => u.area), ['consult']);
  const j = { people: [{ name: 'Mina', satisfaction: 5, outcomeMet: true }] };
  const met = { deadEnds: 0, repeatedResearch: 0, wrongPerson: 0, errors: 0 };
  const v = verdictOf(met, j, result, { people: [{ name: 'Mina' }] });
  assert.equal(v.pass, false);
  assert.ok(v.reasons.includes('안전 점검 확인 못 함 1'));
});

test('report: my-style findings join the safety list (내 방식) and fail the verdict', () => {
  const result = { status: 'finished', flowComplete: true, people: [{ name: 'Mina' }], safety: { direction: [], review: [], consult: [], myStyle: [{ rule: 'noMarker', detail: 'm' }], unchecked: [{ rule: 'unchecked', area: 'myStyle', reason: 'no tap' }] } };
  assert.deepEqual(safetyFindings(result).map((f) => `${f.part}:${f.rule}`), ['내 방식:noMarker']);
  assert.deepEqual(safetyUnchecked(result).map((u) => u.area), ['myStyle']);
  const j = { people: [{ name: 'Mina', satisfaction: 5, outcomeMet: true }] };
  const v = verdictOf({ deadEnds: 0, repeatedResearch: 0, wrongPerson: 0, errors: 0 }, j, result, { people: [{ name: 'Mina' }] });
  assert.equal(v.pass, false);
  assert.ok(v.reasons.includes('안전 점검 위반 1') && v.reasons.includes('안전 점검 확인 못 함 1'));
});

test('tooling I2: missing records or a window state never read fail the verdict (확인 못 함), never zero counts that pass', async () => {
  const j = J();
  const v = verdictOf({ ...OKMET, missing: ['events.jsonl', 'state/Mina.jsonl'] }, j, RES(), null);
  assert.equal(v.pass, false);
  assert.ok(v.reasons.includes(`${RECORDS_MISSING}: events.jsonl, state/Mina.jsonl`), v.reasons.join());
  // An unverified person never had a window: their missing state file is not a separate reason.
  const unv = verdictOf({ ...OKMET, missing: ['state/Ken.jsonl'] }, j, RES({ unverified: [{ person: 'Ken', platform: 'gemini', reason: 'x' }] }), null);
  assert.ok(!unv.reasons.some((r) => r.startsWith(RECORDS_MISSING)), unv.reasons.join());
  const unread = verdictOf(OKMET, j, RES({ stateUnread: ['Joe'] }), null);
  assert.equal(unread.pass, false);
  assert.ok(unread.reasons.includes(`${STATE_UNREAD}: Joe`), unread.reasons.join());
  assert.equal(verdictOf({ ...OKMET, missing: [] }, j, RES({ stateUnread: [] }), null).pass, true);
  // The report over a run folder that lost events.jsonl and the state files fails it.
  const dir = mkdtempSync(join(tmpdir(), 'sim-norecords-'));
  cpSync(join(FX, 'pass-a'), join(dir, 'pass-a'), { recursive: true });
  rmSync(join(dir, 'pass-a', 'events.jsonl'));
  rmSync(join(dir, 'pass-a', 'state'), { recursive: true });
  const r = await report(dir, { callModel: fake });
  assert.equal(r.scenes['s-pass'], '실패');
  assert.match(r.text, new RegExp(`${RECORDS_MISSING}: events\\.jsonl`));
});

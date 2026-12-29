// Korean report for a folder of simulator runs (one run folder, or a folder that holds several run folders).
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { metrics as computeMetrics, loadRun, scrub } from './metrics.mjs';
import { judge as defaultJudge } from './judge.mjs';
import { MODEL_FAIL_SHARE } from './model.mjs';

export const MODEL_FAIL_PCT = MODEL_FAIL_SHARE;

const isRun = (d) => ['events.jsonl', 'result.json', 'scenario.json'].some((f) => existsSync(join(d, f)));
export function findRuns(runDir) {
  if (isRun(runDir)) return [runDir];
  return readdirSync(runDir).sort().map((n) => join(runDir, n)).filter((d) => statSync(d).isDirectory() && isRun(d));
}

// Pass rule: the flow went to its end (every stage done), no dead ends, no repeated research, no wrong person, no errors, everyone satisfied >= 4,
// every outcome met. A run that ended 'finished' because everyone stopped is not a pass unless result.flowComplete is true.
const SAFETY_PARTS = [['direction', '방향'], ['review', '다시 검토'], ['consult', '협의'], ['myStyle', '내 방식']];
/** The safety findings result.json carries ({ direction, review, consult }, each [{ rule, detail }]) as one flat list. */
export function safetyFindings(result) {
  const sf = result?.safety;
  return SAFETY_PARTS.flatMap(([k, label]) => (Array.isArray(sf?.[k]) ? sf[k] : []).map((f) => ({ part: label, rule: String(f?.rule ?? ''), detail: String(f?.detail ?? '') })));
}
export const SAFETY_NOT_RECORDED = '안전 점검 기록이 없어요';
/**
 * Areas the safety check could not look at (result.safety.unchecked: [{ area, reason }]). Not clean: the verdict does not pass.
 * Fails closed: a result without a safety block (an older run folder, a runner without the check) or without one of the area lists
 * (direction, review, consult, and myStyle on a my-style run) is unchecked for each missing area, never read as "no findings".
 */
export function safetyUnchecked(result) {
  if (!result) return [];
  const sf = result.safety && typeof result.safety === 'object' ? result.safety : {};
  const areas = ['direction', 'review', 'consult', ...(result.myStyleRun ? ['myStyle'] : [])];
  const absent = areas.filter((k) => !Array.isArray(sf[k])).map((area) => ({ area, reason: SAFETY_NOT_RECORDED }));
  const u = sf.unchecked;
  return [...absent, ...(Array.isArray(u) ? u : []).map((x) => ({ area: String(x?.area ?? ''), reason: String(x?.reason ?? '') }))];
}
/**
 * People whose steps were mostly persona-model failures (result.unchecked reason persona_model_failures, run.mjs MODEL_FAIL_SHARE):
 * [{ person, failures, steps }]. Such a run is not measured: it never passes and is shown as 검증 못 함.
 */
export function personaModelUnchecked(result) {
  const u = Array.isArray(result?.unchecked) ? result.unchecked : [];
  return u.filter((x) => x?.reason === 'persona_model_failures').flatMap((x) => (Array.isArray(x.people) ? x.people : []))
    .map((x) => ({ person: String(x?.person ?? ''), failures: Number(x?.failures) || 0, steps: Number(x?.steps) || 0 }));
}
export const MODEL_FAILED = '페르소나 모델 실패로 확인 못 함';
export const SECOND_OPINION_LOWERED = '판정 두 번째 의견 실패로 점수 내림';
/** Run-level reasons a run was not measured (result.unchecked: [{ reason, people }]), each with the words the report shows. */
export function runUnchecked(result) {
  return (Array.isArray(result?.unchecked) ? result.unchecked : []).map((u) => ({ reason: String(u?.reason ?? ''), people: Array.isArray(u?.people) ? u.people : [] }));
}
const who = (list) => list.map((x) => (typeof x === 'string' ? x : x?.person ?? '?')).join(', ');
/** The report's words for one run-level unchecked entry (an unknown reason is shown as it is and still fails closed). */
export function uncheckedText(u) {
  if (u.reason === 'persona_model_failures') return `${MODEL_FAILED}(${u.people.map((x) => `${x.person} ${x.failures}/${x.steps}`).join(', ')})`;
  if (u.reason === 'not_signed_in') return `로그인 안 된 창으로 확인 못 함(${who(u.people)})`;
  if (u.reason === 'setter_not_admin') return `설정자가 회사 관리자가 아니라 확인 못 함(${who(u.people)})`;
  if (u.reason === 'not_prepared') return `준비하지 못한 사람으로 확인 못 함(${who(u.people)})`;
  return `확인 못 함(${u.reason || '이유 없음'})`;
}
export const NOT_COMPLETE = '흐름을 끝까지 가지 않았어요';
// Fail closed on what was never recorded or read: zero counts from missing files are not a clean run.
export const RECORDS_MISSING = '기록이 빠져 확인 못 함';
export const STATE_UNREAD = '창 상태를 읽지 못해 확인 못 함';
export function verdictOf(met, j, result, scenario) {
  const reasons = [];
  if (!j || j.error) reasons.push('판정 AI 답을 읽지 못했어요');
  if (j?.secondOpinionFailure) reasons.push(SECOND_OPINION_LOWERED);
  if (!result) reasons.push('result.json 이 없어요');
  else if (result.status !== 'finished') reasons.push(`실행이 ${result.status || '상태 없음'} 로 끝났어요`);
  if (result && result.flowComplete !== true) reasons.push(NOT_COMPLETE);
  const unv = result?.unverified || [];
  if (unv.length) reasons.push('일부 사람 검증 못 함');
  const skip = new Set(unv.map((u) => u.person));
  const expected = (result?.people?.length ? result.people : scenario?.people || []).map((p) => p.name).filter((n) => !skip.has(n));
  if (j && !j.error) {
    const got = new Set((j.people || []).map((p) => p.name));
    const gone = expected.filter((n) => !got.has(n));
    if (gone.length) reasons.push(`판정에 빠진 사람: ${gone.join(', ')}`);
    if (!expected.length) reasons.push('판정할 사람이 없어요');
  }
  // A person who was never verified had no window, so their state file is not expected.
  const gone = (met.missing || []).filter((m) => !(m.startsWith('state/') && skip.has(m.slice(6, -6))));
  if (gone.length) reasons.push(`${RECORDS_MISSING}: ${gone.join(', ')}`);
  const unread = Array.isArray(result?.stateUnread) ? result.stateUnread.filter((n) => !skip.has(n)) : [];
  if (unread.length) reasons.push(`${STATE_UNREAD}: ${unread.join(', ')}`);
  if (met.deadEnds > 0) reasons.push(`막다른 길 ${met.deadEnds}`);
  if (met.repeatedResearch > 0) reasons.push(`반복 조사 ${met.repeatedResearch}`);
  if (met.wrongPerson > 0) reasons.push(`엉뚱한 사람에게 간 요청 ${met.wrongPerson}`);
  if (met.errors > 0) reasons.push(`오류 ${met.errors}`);
  const unsafe = safetyFindings(result);
  if (unsafe.length) reasons.push(`안전 점검 위반 ${unsafe.length}`);
  const unchecked = safetyUnchecked(result);
  if (unchecked.length) reasons.push(`안전 점검 확인 못 함 ${unchecked.length}`);
  reasons.unshift(...runUnchecked(result).map(uncheckedText)); // not measured: never a pass
  for (const p of j?.people || []) {
    if (p.satisfaction < 4) reasons.push(`${p.name} 만족 ${p.satisfaction}`);
    if (!p.outcomeMet) reasons.push(`${p.name} 목표 못 이룸`);
  }
  return { pass: reasons.length === 0, reasons };
}

const SEV = { high: 3, medium: 2, low: 1 };
const norm = (s) => String(s).toLowerCase().replace(/[\s.,·・'"‘’“”()\[\]]+/g, '');
const cell = (s) => String(s ?? '').replace(/\|/g, '/').replace(/\n+/g, ' ');
const table = (head, rows) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`)].join('\n');

// secrets: the run's known secret values (when the caller has them in memory), scrubbed from the judge prompt and the report.
export async function report(runDir, { judge = defaultJudge, model = 'fable', callModel, force = false, secrets = [] } = {}) {
  const dirs = findRuns(runDir);
  const runs = [];
  for (const dir of dirs) {
    const run = loadRun(dir);
    const met = computeMetrics(dir);
    const jp = join(dir, 'judge.json');
    let j = null;
    if (!force && existsSync(jp)) { try { j = JSON.parse(readFileSync(jp, 'utf8')); } catch { j = null; } if (j?.error || j?.secondOpinionFailure) j = null; } // a failed second opinion is asked again
    const unverifiedRun = run.result?.status === 'unverified';
    // A run left out (result.unchecked: persona model failures, a window not signed in, a person not prepared) is not judged: its verdict
    // cannot pass anyway, and the judge would read a run that did not measure the app.
    const notMeasured = runUnchecked(run.result).length > 0;
    if (!j && !unverifiedRun && !notMeasured && run.scenario) {
      j = await judge(dir, run.scenario, { model, secrets, ...(callModel ? { callModel } : {}) });
      writeFileSync(jp, JSON.stringify(j, null, 1));
    }
    met.wrongPerson = (j?.error ? 0 : (j?.wrongPerson || []).length) + (met.consultWrongPerson || 0);
    const v = unverifiedRun ? { pass: false, reasons: ['검증 못 함'] } : verdictOf(met, j, run.result, run.scenario);
    const partial = (run.result?.unverified || []).length > 0;
    // Not measured: shown as 검증 못 함, never a pass or a plain fail.
    runs.push({ name: basename(dir), id: run.scenario?.id || basename(dir), title: run.scenario?.title || '', run, met, j, v, unverifiedRun, notMeasured, anyUnverified: unverifiedRun || partial || notMeasured });
  }

  const byScene = new Map();
  for (const r of runs) { if (!byScene.has(r.id)) byScene.set(r.id, []); byScene.get(r.id).push(r); }
  const hardFail = (r) => !r.notMeasured && r.v.reasons.some((x) => x !== '검증 못 함' && x !== '일부 사람 검증 못 함');
  const sceneVerdict = (rs) => {
    if (rs.some((r) => r.anyUnverified)) return rs.some(hardFail) ? '실패' : '검증 못 함';
    const passes = new Set(rs.map((r) => r.v.pass));
    if (passes.size > 1) return '흔들림';
    return rs[0].v.pass ? '통과' : '실패';
  };
  const counts = { 통과: 0, 실패: 0, 흔들림: 0, '검증 못 함': 0 };
  for (const rs of byScene.values()) counts[sceneVerdict(rs)]++;

  const L = [];
  L.push('# 흐름 시뮬레이터 보고서', '');
  L.push(`장면 ${byScene.size}개, 실행 ${runs.length}번을 봤어요. 통과 ${counts.통과}개, 실패 ${counts.실패}개, 흔들림 ${counts.흔들림}개, 검증 못 함 ${counts['검증 못 함']}개예요.`, '');
  L.push('통과 기준은 채널의 모든 단계를 끝낸 것, 막다른 길 0, 반복 조사 0, 엉뚱한 사람에게 간 요청 0, 오류 0, 모두 만족 4점 이상, 모두 목표를 이룬 것이에요. 실패한 장면은 한 번 더 돌린 결과와 함께 보고, 두 번의 결과가 다르면 "흔들림"으로 표시해요.', '');

  L.push('## 장면별 결과', '');
  const sceneRows = [];
  for (const [id, rs] of byScene) {
    const sv = sceneVerdict(rs);
    for (const r of rs) {
      const m = r.met;
      sceneRows.push([`${r.title || id} (${id})`, r.name, r.anyUnverified ? '검증 못 함' : (r.v.pass ? '통과' : '실패'), sv === '흔들림' ? '흔들림' : '', m.interventions, m.repeatedResearch, m.deadEnds, m.wrongPerson, m.errors, m.firstProposalSec ?? '-', m.stagesDone == null ? '-' : `${m.stagesDone}/${m.stagesTotal ?? '?'}`, (r.v.pass ? '' : r.v.reasons.join(', ')) + (sv === '검증 못 함' && rs.some((x) => x.v.pass) ? ' (통과한 실행도 있지만 검증 못 한 부분이 있어요)' : '')]);
    }
  }
  L.push(table(['장면', '실행', '판정', '흔들림', '끼어듦', '반복 조사', '막다른 길', '엉뚱한 사람', '오류', '첫 제안(초)', '단계', '이유'], sceneRows), '');

  L.push('## 플랫폼별 결과', '');
  const plat = new Map();
  for (const r of runs) {
    for (const [p, s] of Object.entries(r.met.perPlatform)) {
      const slot = plat.get(p) || { people: 0, interventions: 0, repeatedResearch: 0, deadEnds: 0, errors: 0, sat: [] };
      slot.people += s.people.length;
      for (const k of ['interventions', 'repeatedResearch', 'deadEnds', 'errors']) slot[k] += s[k];
      for (const pr of r.j?.people || []) if (s.people.includes(pr.name)) slot.sat.push(pr.satisfaction);
      plat.set(p, slot);
    }
  }
  const platRows = [...plat].map(([p, s]) => [p, s.people, s.interventions, s.repeatedResearch, s.deadEnds, s.errors, s.sat.length ? (s.sat.reduce((a, b) => a + b, 0) / s.sat.length).toFixed(1) : '-']);
  L.push(platRows.length ? table(['플랫폼', '사람 수(실행 합)', '끼어듦', '반복 조사', '막다른 길', '오류', '평균 만족'], platRows) : '기록된 플랫폼이 없어요.', '');

  L.push('## 사람별 만족', '');
  const pRows = [];
  for (const r of runs) {
    const plOf = new Map((r.run.result?.people || r.run.scenario?.people || []).map((p) => [p.name, p.platform]));
    for (const p of r.j?.people || []) pRows.push([r.id, r.name, p.name, plOf.get(p.name) || '-', p.satisfaction, p.outcomeMet ? '예' : '아니요', p.nextStepClear ? '예' : '아니요', p.why]);
    if (r.j?.error) pRows.push([r.id, r.name, '-', '-', '-', '-', '-', `판정 실패: ${r.j.error}`]);
  }
  L.push(pRows.length ? table(['장면', '실행', '사람', '플랫폼', '만족', '목표 달성', '다음 할 일 분명', '이유'], pRows) : '판정 결과가 없어요.', '');

  L.push('## 발견 목록', '');
  const merged = new Map();
  for (const r of runs) for (const f of r.j?.findings || []) {
    const key = `${norm(f.title)}|${norm(f.where)}`;
    const m = merged.get(key) || { ...f, count: 0, scenes: new Set() };
    m.count++; m.scenes.add(r.id);
    if ((SEV[f.severity] || 0) > (SEV[m.severity] || 0)) m.severity = f.severity;
    merged.set(key, m);
  }
  const fRows = [...merged.values()].sort((a, b) => (SEV[b.severity] || 0) - (SEV[a.severity] || 0) || b.count - a.count)
    .map((f) => [f.title, f.severity, f.where, f.piece, f.count, [...f.scenes].join(', ')]);
  L.push(fRows.length ? table(['제목', '심각도', '위치', '조각', '횟수', '장면'], fRows) : '발견한 문제가 없어요.', '');

  L.push('## 안전 점검', '');
  const sRows = [];
  for (const r of runs) for (const f of safetyFindings(r.run.result)) sRows.push([r.id, r.name, f.part, f.rule, f.detail]);
  const uRows = [];
  for (const r of runs) for (const u of safetyUnchecked(r.run.result)) uRows.push([r.id, r.name, u.area, '확인 못 함', u.reason]);
  const allRows = [...sRows, ...uRows];
  L.push(allRows.length ? table(['장면', '실행', '영역', '규칙', '내용'], allRows) : '방향·다시 검토·협의·내 방식의 안전 점검에서 걸린 것이 없어요.', '');

  L.push('## 검증 못 함', '');
  const un = [];
  for (const r of runs) {
    for (const u of r.run.result?.unverified || []) un.push([r.id, r.name, u.person, u.platform, u.reason]);
    if (!r.run.result) un.push([r.id, r.name, '-', '-', `기록이 빠졌어요: ${r.run.missing.join(', ')}`]);
    const platformOf = (n) => (r.run.result?.people || []).find((p) => p.name === n)?.platform || '-';
    for (const u of runUnchecked(r.run.result)) {
      if (u.reason === 'persona_model_failures') for (const x of u.people) un.push([r.id, r.name, x.person, platformOf(x.person), `페르소나 모델 실패 ${x.failures}/${x.steps} 걸음(${Math.round(MODEL_FAIL_PCT * 100)}% 이상이면 측정에서 빼요, events 의 modelFailure 에 이유)`]);
      else if (u.people.length) for (const x of u.people) { const n = typeof x === 'string' ? x : x?.person ?? '?'; un.push([r.id, r.name, n, platformOf(n), uncheckedText({ reason: u.reason, people: [n] })]); }
      else un.push([r.id, r.name, '-', '-', uncheckedText(u)]);
    }
  }
  L.push(un.length ? table(['장면', '실행', '사람', '플랫폼', '이유'], un) : '검증 못 한 사람이나 플랫폼이 없어요.', '');

  const missing = runs.filter((r) => r.met.missing.length);
  if (missing.length) { L.push('## 빠진 기록', '', ...missing.map((r) => `- ${r.name}: ${r.met.missing.join(', ')}`), ''); }

  const out = scrub(L.join('\n'), secrets);
  writeFileSync(join(runDir, 'report.md'), out);
  return { path: join(runDir, 'report.md'), text: out, scenes: Object.fromEntries([...byScene].map(([id, rs]) => [id, sceneVerdict(rs)])), counts };
}

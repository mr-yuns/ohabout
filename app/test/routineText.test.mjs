// 되풀이 회차의 결과 판정 하나(routineLast)를 목록·홈·작업 정보가 같이 쓰는지와, 한 줄 글(routineText.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { routineCut, routineFailed, routineLast, routineOver, routineView, runResult } from '../electron/soloRoutine.mjs';
import { sessionRows } from '../electron/soloSessions.mjs';
import { boardAgents, doneRows } from '../src/lib/homeBoard.js';
import { listTail, rowFailed } from '../src/lib/soloList.js';
import { routineEnd, routineLine } from '../src/lib/routineText.js';
import { getLocale, loadLocale, setLocale } from '../core/i18n/index.mjs';

await loadLocale('en');
const withLocale = (lang, fn) => { const was = getLocale(); setLocale(lang); try { return fn(); } finally { setLocale(was); } };

const T = Date.now() - 60e3;
const routine = (last, extra = {}) => ({ repeat: 'daily', time: '09:00', text: 'x', on: true, last, ...extra });
/** 같은 저장 정보가 목록·홈·작업 정보에 어떻게 보이는지 */
const seen = (meta) => {
  const row = sessionRows({ claude: [{ ai: 'claude', id: 'a', name: 's', at: 1 }], metas: [['solo:claude:a', { ai: 'claude', sessionId: 'a', ...meta }]] })[0];
  return { list: listTail({ failed: rowFailed(row) })?.kind || '', home: boardAgents([row])[0].need, done: doneRows({ rows: [{ ...row, at: Date.now() }] }).length, info: routineEnd(routineView(meta))?.bad === true };
};
const BAD = { list: 'failed', home: 'failed', done: 0, info: true };
const FINE = { list: '', home: '', done: 1, info: false };

test('되풀이의 결과: 내가 멈춘 것은 멈춤, 한도에 걸린 것은 기다림, 앱을 끄느라 멈춘 것과 오류만 실패', () => {
  const me = { id: 'm' };
  assert.deepEqual(runResult(null, null)[0], 'skipped');
  assert.deepEqual(runResult(me, null), ['ok', '']);
  assert.deepEqual(runResult(me, { stopped: true, text: '멈췄어요' }), ['stopped', '']);
  assert.deepEqual(runResult(me, { stopped: false, limit: { resetAt: null }, text: '한도' }), ['waiting', '']);
  assert.deepEqual(runResult(me, { stopped: true, quit: true, text: '앱을 꺼서' })[0], 'failed');
  assert.deepEqual(runResult(me, { stopped: false, text: '연결이 끊겼어요.' }), ['failed', '연결이 끊겼어요.']);
});

test('목록·홈·작업 정보가 같은 판정: 실패·도는 중 앱이 꺼짐은 셋 다 실패, 멈춤·기다림·다시 시켜 끝남은 셋 다 아님', () => {
  assert.deepEqual(seen({ at: T, routine: routine({ slot: 1, at: T, result: 'failed', why: '연결 끊김' }) }), BAD);
  assert.deepEqual(seen({ at: T, routine: routine({ slot: 1, at: T, result: 'running' }) }), BAD, '도는 중 앱이 꺼짐');
  assert.deepEqual(seen({ at: T + 5, routine: routine({ slot: 1, at: T, result: 'running' }) }), BAD, '그 회차 안에서 바뀐 시각이 뒤여도');
  assert.deepEqual(seen({ at: T, routine: routine({ slot: 1, at: T, result: 'stopped' }) }), FINE);
  assert.deepEqual(seen({ at: T, routine: routine({ slot: 1, at: T, result: 'waiting' }) }), FINE);
  assert.deepEqual(seen({ at: T + 5, routine: routine({ slot: 1, at: T, result: 'failed' }) }), FINE, '그 뒤에 새 답을 받음');
  assert.deepEqual(seen({ at: T, routine: routineOver(routine({ slot: 1, at: T, result: 'failed' })) }), FINE, '그 뒤에 새 차례를 시작함(답 없이 멈춰도)');
  const again = routineOver(routine({ slot: 1, at: T, result: 'failed', why: '연결 끊김' }));
  assert.deepEqual(seen({ at: T + 5, failed: true, routine: again }), BAD, '다시 시킨 것도 실패');
  assert.deepEqual(routineLast({ at: T + 5, failed: true, routine: again }), { at: T + 5, result: 'failed', why: '' }, '때는 다시 시킨 것이 실패한 때, 앞의 까닭은 옮기지 않음');
  assert.equal(seen({ at: T + 5, failed: true, routine: routine({ slot: 1, at: T, result: 'ok' }) }).info, false, '되풀이는 잘 끝났고 다른 요청이 실패함');
});

test('앱을 다시 켜면 끊긴 회차를 실패로 굳혀, 그 뒤에 다시 시켜 끝난 것과 가려요', () => {
  const cut = routineCut(routine({ slot: 1, at: T, result: 'running' }), T + 5);
  assert.deepEqual([cut.last.result, cut.last.at, cut.last.slot], ['failed', T + 5, 1]);
  assert.equal(routineFailed({ at: T + 5, routine: cut }), true);
  assert.equal(routineFailed({ at: T + 9, routine: cut }), false, '그 뒤에 새 답');
  for (const result of ['ok', 'failed', 'stopped']) assert.equal(routineCut(routine({ at: T, result })), null);
  assert.equal(routineOver(routine({ at: T, result: 'running' })), null, '지금 도는 회차는 건드리지 않음');
  assert.equal(routineLast({ routine: routine({ at: T, result: 'running' }) }, true).result, 'running');
});

test('앱을 다시 켠 뒤에도 끝나지 못한 작업은 홈에서 "실패"이고, 다시 도는 중이면 아님', () => {
  assert.deepEqual(boardAgents([{ key: 'a', at: 1, failed: true }, { key: 'b', at: 2 }]).map((x) => [x.row.key, x.need]), [['a', 'failed'], ['b', '']]);
  assert.equal(boardAgents([{ key: 'a', at: 1, routine: 'failed', busy: true }])[0].need, '');
});

test('되풀이 줄: 때와 다음 실행을 한 줄로, 실패하면 언제 왜인지 글로(ko·en)', () => {
  const now = new Date(2026, 11, 23, 12).getTime();
  const next = new Date(2026, 11, 24, 9).getTime();
  const at = new Date(2026, 11, 23, 9).getTime();
  const r = { repeat: 'weekdays', time: '09:00', text: 'x', on: true, next, last: { at, result: 'failed', why: '폴더가 없어요.' } };
  const say = (lang) => withLocale(lang, () => [routineLine(r, now), routineEnd(r, now)]);
  assert.deepEqual(say('ko'), ['평일 오전 9:00 · 다음은 내일', { text: '오늘 오전 9:00 실패 · 폴더가 없어요.', bad: true }]);
  assert.equal(say('en')[0], 'Weekdays 9:00 AM · next: tomorrow');
  withLocale('ko', () => {
    assert.equal(routineLine({ ...r, on: false, next: null }, now), '평일 오전 9:00', '꺼 두면 때만');
    assert.deepEqual(routineEnd({ ...r, last: { at, result: 'stopped', why: '' } }, now), { text: '오늘 오전 9:00 멈춤', bad: false });
    assert.equal(routineEnd({ ...r, last: { ...r.last, over: true } }, now), null);
    assert.equal(routineEnd({ ...r, last: { at, result: 'ok' } }, now), null);
  });
});

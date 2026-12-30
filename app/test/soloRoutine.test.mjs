// 예약 작업(electron/soloRoutine.mjs): 매일·평일·매주 + 30분 단위 시각의 다음 실행 시각, 놓친 회차는 한 번만 따라잡기,
// 저장한 때 전의 회차는 돌지 않기, 설정 확인, 홈 세션 정보(soloStore)에 함께 저장되고 세션 삭제·내 자료 지우기에서 같이 지워지는지 봅니다.
// 기대값은 요구사항(평일 오전 9시마다, 앱이 꺼져 있던 동안의 회차는 다음에 켤 때 한 번만)에서 끌어냅니다. 시각은 이 Mac 의 시간대로 만듭니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { nextSlot, lastSlot, dueSlot, routineWake, cleanRoutine, routineTell, routineView, runResult, ROUTINE_TEXT_MAX } from '../electron/soloRoutine.mjs';
import { SoloStore, SOLO_SESSIONS_MAX } from '../electron/soloStore.mjs';

// 2026-11-23 은 월요일입니다.
const at = (d, h = 0, m = 0) => new Date(2026, 10, d, h, m).getTime();
const weekday9 = { repeat: 'weekdays', time: '09:00', text: '오늘 내가 답할 질문과 막힌 판정을 정리해 줘', on: true, since: at(1) };

test('평일 오전 9시: 금요일 오전 10시 다음은 월요일 오전 9시, 월요일 오전 8시 다음은 그날 오전 9시', () => {
  assert.equal(nextSlot(weekday9, at(27, 10)), at(30, 9)); // 11-27 금 → 11-30 월
  assert.equal(nextSlot(weekday9, at(23, 8)), at(23, 9));
  assert.equal(nextSlot(weekday9, at(23, 9)), at(24, 9)); // 정각이 지난 뒤가 아니라 그 시각이면 다음 회차
  assert.equal(nextSlot(weekday9, at(28, 12)), at(30, 9)); // 토요일
});

test('매일·매주: 매일 오후 6시 30분, 매주 수요일 오전 9시', () => {
  const daily = { repeat: 'daily', time: '18:30', on: true };
  assert.equal(nextSlot(daily, at(28, 19)), at(29, 18, 30));
  assert.equal(nextSlot(daily, at(28, 18)), at(28, 18, 30));
  const wed = { repeat: 'weekly', day: 3, time: '09:00', on: true };
  assert.equal(nextSlot(wed, at(23, 12)), at(25, 9));
  assert.equal(nextSlot(wed, at(25, 9)), new Date(2026, 11, 2, 9).getTime()); // 다음 주 수요일(12월 2일)
  assert.equal(lastSlot(wed, at(24, 12)), at(18, 9));
});

test('놓친 회차: 목요일 저녁에 끈 앱을 월요일 오전 8시에 켜면 금요일 회차 하나만 돌고, 그 뒤에는 월요일 오전 9시까지 돌지 않음', () => {
  const r = { ...weekday9, last: { slot: at(26, 9), result: 'ok' } }; // 목요일 회차까지 돎
  const now = at(30, 8);
  assert.equal(dueSlot(r, now), at(27, 9)); // 가장 최근의 놓친 회차 하나
  const after = { ...r, last: { slot: dueSlot(r, now), result: 'ok' } };
  assert.equal(dueSlot(after, now), null); // 여러 번 쌓아 돌리지 않음
  assert.equal(routineWake(after, now), at(30, 9));
  assert.equal(dueSlot(after, at(30, 9)), at(30, 9));
});

test('놓친 회차: 매일 예약을 사흘 꺼 두었다 켜도 한 번만 따라잡음', () => {
  const r = { repeat: 'daily', time: '09:00', text: 'x', on: true, since: at(1), last: { slot: at(20, 9), result: 'ok' } };
  assert.equal(dueSlot(r, at(23, 12)), at(23, 9));
  assert.equal(dueSlot({ ...r, last: { slot: at(23, 9) } }, at(23, 12)), null);
});

test('저장한 때 전의 회차는 돌지 않음: 오전 9시 10분에 평일 오전 9시 예약을 만들면 다음 날 오전 9시에 처음 돎', () => {
  const r = cleanRoutine({ repeat: 'weekdays', time: '09:00', text: '정리해 줘', on: true }, null, at(23, 9, 10));
  assert.equal(dueSlot(r, at(23, 9, 10)), null);
  assert.equal(routineWake(r, at(23, 9, 10)), at(24, 9));
  assert.equal(dueSlot(r, at(24, 9)), at(24, 9));
});

test('꺼 둔 예약은 돌지 않고 다음 실행 시각도 없음', () => {
  const off = { ...weekday9, on: false };
  assert.equal(dueSlot(off, at(30, 12)), null);
  assert.equal(routineWake(off, at(30, 12)), null);
  assert.equal(routineView({ routine: off }, at(30, 12)).next, null);
});

test('설정 확인: 반복·요일·시각(분 단위)·요청 글을 확인하고 그 밖의 칸은 버림', () => {
  const ok = cleanRoutine({ repeat: 'weekly', day: 1, time: '09:30', text: '  정리해 줘  ', on: true, extra: 'x', since: 0 }, null, 5);
  assert.deepEqual(ok, { repeat: 'weekly', day: 1, time: '09:30', text: '정리해 줘', on: true, since: 5 });
  assert.equal(cleanRoutine({ repeat: 'daily', day: 1, time: '09:00', text: 'x' }).day, undefined);
  assert.throws(() => cleanRoutine({ repeat: 'hourly', time: '09:00', text: 'x' }), /되풀이/);
  assert.throws(() => cleanRoutine({ repeat: 'weekly', time: '09:00', text: 'x' }), /요일/);
  assert.throws(() => cleanRoutine({ repeat: 'weekly', day: 7, time: '09:00', text: 'x' }), /요일/);
  assert.equal(cleanRoutine({ repeat: 'daily', time: '09:15', text: 'x' }).time, '09:15', '시각은 분까지 직접 적을 수 있음');
  assert.throws(() => cleanRoutine({ repeat: 'daily', time: '24:00', text: 'x' }), /시각/);
  // [직접 고르기]: 여러 요일. 겹친 요일은 하나로, 요일이 없거나 틀리면 막음
  assert.deepEqual(cleanRoutine({ repeat: 'days', days: [5, 1, 1, 3], time: '09:15', text: 'x', day: 2 }, null, 5), { repeat: 'days', days: [1, 3, 5], time: '09:15', text: 'x', on: true, since: 5 });
  for (const days of [undefined, [], [7], ['1']]) assert.throws(() => cleanRoutine({ repeat: 'days', days, time: '09:00', text: 'x' }), /요일/);
  assert.throws(() => cleanRoutine({ repeat: 'daily', time: '09:00', text: '   ' }), /요청/);
  assert.throws(() => cleanRoutine({ repeat: 'daily', time: '09:00', text: 'x'.repeat(ROUTINE_TEXT_MAX + 1) }), /자까지/);
  assert.throws(() => cleanRoutine(null), /맞지 않아요/);
  // 바꿔 저장해도 마지막 실행 결과는 남김(놓친 회차 판정도 이어 감)
  const kept = cleanRoutine({ repeat: 'daily', time: '09:00', text: 'x' }, { last: { slot: 1, at: 2, result: 'skipped', why: 'w' } }, 9);
  assert.deepEqual(kept.last, { slot: 1, at: 2, result: 'skipped', why: 'w' });
});

test('화면에 넘길 모양: 다음 실행 시각과 마지막 결과, 돌다가 앱이 꺼진 회차는 실패로', () => {
  const v = routineView({ routine: { ...weekday9, last: { slot: at(23, 9), at: at(23, 9, 1), result: 'skipped', why: '일하는 중이었어요.' } } }, at(23, 12));
  assert.equal(v.next, at(24, 9));
  assert.deepEqual(v.last, { at: at(23, 9, 1), result: 'skipped', why: '일하는 중이었어요.' });
  assert.equal(v.text, weekday9.text);
  const crashed = { routine: { ...weekday9, last: { slot: at(23, 9), at: at(23, 9), result: 'running' } } };
  assert.equal(routineView(crashed, at(23, 12)).last.result, 'failed');
  assert.equal(routineView(crashed, at(23, 12), true).last.result, 'running');
  assert.equal(routineView(null), null);
});

test('저장: 홈 세션 정보와 함께 서버·계정별로 두고, 세션 삭제·내 자료 지우기에서 같이 지워지며 오래된 세션 정리에서 빠지지 않음', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-routine-'));
  const a = new SoloStore(dir);
  a.setScope('https://one.example', 1);
  a.put('solo:claude:s1', { ai: 'claude', sessionId: 's1', cwd: '/tmp', at: 1, routine: weekday9 });
  assert.deepEqual(a.get('solo:claude:s1').routine, weekday9);
  // 다른 계정은 그 예약을 보지 못함(계정이 바뀐 뒤 옛 계정의 예약이 돌지 않음)
  const b = new SoloStore(dir);
  b.setScope('https://one.example', 2);
  assert.equal(b.get('solo:claude:s1'), null);
  // 로그아웃(범위를 닫음): 보이지 않음
  a.setScope(null, null);
  assert.deepEqual(a.all(), []);
  a.setScope('https://one.example', 1);
  assert.ok(a.get('solo:claude:s1').routine);
  // 세션이 많아 오래된 정보를 뺄 때도 예약이 있는 세션은 남김
  for (let i = 0; i < SOLO_SESSIONS_MAX + 5; i++) a.put(`solo:codex:c${i}`, { ai: 'codex', sessionId: `c${i}`, at: 100 + i });
  assert.ok(a.get('solo:claude:s1')?.routine);
  // 세션 삭제
  a.forget('claude', 's1');
  assert.equal(a.get('solo:claude:s1'), null);
  // 내 자료 지우기
  a.put('solo:claude:s2', { ai: 'claude', sessionId: 's2', routine: weekday9 });
  a.wipe();
  a.setScope('https://one.example', 1);
  assert.equal(a.get('solo:claude:s2'), null);
});

test('되풀이를 걸거나 지우고 그 결과가 정해지면 목록도 바로 바뀌어요(Mac 목록·폰 홈의 시계와 "실패")', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const part = (from, to) => { const i = main.indexOf(from); assert.ok(i > 0, from); return main.slice(i, main.indexOf(to, i)); };
  assert.match(part('  const mark = (result', '  routineRuns.add(key);'), /orchestrator\.emit\('soloList', \{ cached: true \}\)/, '회차 결과');
  assert.match(part("handle('solo:routine'", "handle('solo:pin'"), /orchestrator\.emit\('soloList', \{ cached: true \}\)/, '걸기·지우기');
});

test('알림: 되풀이 실패는 처음 한 번만, 잘 끝나거나 다시 시키거나 예약을 고치면 다음 실패를 다시 알려요. 건너뛰다 실패하면 한 번 더(MA5c-18)', () => {
  const m = (last, more = {}) => ({ routine: { ...weekday9, ...(last ? { last: { at: at(23, 9), ...last } } : {}), ...more } });
  const say = (meta, result) => routineTell(meta)(result);
  assert.deepEqual(say(m(null), 'failed'), { tell: true, told: 'failed' });
  assert.deepEqual(say(m({ result: 'failed', told: 'failed' }), 'failed'), { tell: false, told: 'failed' });
  assert.deepEqual(say(m({ result: 'failed', told: 'failed' }), 'skipped'), { tell: false, told: 'failed' });
  assert.deepEqual(say(m({ result: 'skipped', told: 'skipped' }), 'skipped'), { tell: false, told: 'skipped' });
  assert.deepEqual(say(m({ result: 'skipped', told: 'skipped' }), 'failed'), { tell: true, told: 'failed' });
  for (const ok of ['ok', 'stopped', 'waiting']) assert.deepEqual(say(m({ result: 'failed', told: 'failed' }), ok), { tell: false, told: '' }, ok);
  assert.equal(say(m({ result: 'failed', told: 'failed', over: true }), 'failed').tell, true, '그사이 다시 시킴');
  assert.equal(say(m({ result: 'failed', told: 'failed' }, { since: at(23, 10) }), 'failed').tell, true, '예약을 고침');
  assert.deepEqual(say(m({ result: 'failed', told: 'failed' }), 'running'), { tell: false, told: 'failed' }, '돌다 앱이 꺼져도 알린 것을 잊지 않음');
});

test('메인: 되풀이가 실패하거나 앱이 건너뛰면 Mac·폰에 알리고, 내가 취소한 것·계정이 바뀐 뒤에는 알리지 않아요(MA5c-18)', async () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const from = main.indexOf('async function runRoutine(');
  const body = main.slice(from, main.indexOf('\n}\n', from) + 2);
  async function go({ prepare = async () => ({}), busy = false, archived = false, log = [], during = () => {}, typed = { command: null, op: '' } }) {
    const told = [];
    const entries = [];
    const sent = [];
    const meta = { routine: { ...weekday9 } };
    const soloStore = { file: 'a', get: () => meta, put: (_k, p) => Object.assign(meta, p), settle() {} };
    const orchestrator = { me: { id: 1 }, emit() {}, solo: { busyKeys: () => new Set(busy ? ['k'] : []), info: async () => ({ archived }), prepare, log: () => entries, chat: async (...a) => { sent.push(a); entries.push(...log); during({ soloStore, orchestrator }); } } };
    const run = new Function('soloStore', 'orchestrator', 'routineRuns', 'routineTell', 'runResult', 'notifyRoutine', 'agentPush', 't', 'soloTyped', `${body}\nreturn runRoutine;`)(
      soloStore, orchestrator, new Set(), routineTell, runResult, (_k, result) => told.push(`mac:${result}`), { routine: (_k, result) => told.push(`phone:${result}`) }, (k) => k, async () => typed);
    await run('k', 1);
    const first = [...told];
    await run('k', 2);
    return { first, again: told.slice(first.length), last: meta.routine.last, sent };
  }
  const me = { id: 1, type: 'me' };
  const login = await go({ prepare: async () => { throw new Error('로그인이 필요해요'); } });
  assert.deepEqual([login.first, login.again, login.last.result], [['mac:failed', 'phone:failed'], [], 'failed'], '시작 전 실패(로그인 풀림)도, 두 번째는 조용히');
  assert.deepEqual((await go({ log: [me, { id: 2, type: 'error', userEntryId: 1, text: 'x' }] })).first, ['mac:failed', 'phone:failed']);
  assert.deepEqual((await go({ busy: true })).first, ['mac:skipped', 'phone:skipped']);
  assert.deepEqual((await go({ archived: true })).first, ['mac:skipped', 'phone:skipped']);
  assert.deepEqual((await go({ log: [me] })).first, [], '잘 끝남');
  assert.deepEqual((await go({ prepare: async () => { throw Object.assign(new Error('x'), { code: 'cancelled' }); } })).first, [], '내가 취소');
  assert.deepEqual((await go({ log: [] })).first, [], '보내기 전에 취소');
  assert.deepEqual((await go({ log: [me, { id: 2, type: 'error', userEntryId: 1, quit: true }] })).first, [], '앱을 끄느라 멈춤');
  assert.deepEqual((await go({ log: [me, { id: 2, type: 'error', userEntryId: 1, text: 'x' }], during: ({ soloStore }) => { soloStore.file = 'b'; } })).first, [], '도는 중에 계정이 바뀜');
  const command = { ai: 'claude', item: { kind: 'command', name: 'review' } };
  assert.deepEqual((await go({ log: [me], typed: { command, op: '' } })).sent[0].slice(1, 5), [weekday9.text, null, command, ''], '적어 둔 말이 "/이름"으로 시작하면 직접 보낼 때처럼 명령으로');
  // 알림: 앱이 앞이면 띄우지 않고 알림 설정을 따르며, 누르면 그 작업. 플랫폼이 쓴 실패 글은 싣지 않음
  const note = main.slice(main.indexOf('function notifyRoutine('), main.indexOf('\n}\n', main.indexOf('function notifyRoutine(')));
  assert.match(note, /BrowserWindow\.getFocusedWindow\(\) \|\| !allowedNow\(\(prefs\) => osNotifyAllowed\(prefs\)\)/);
  assert.match(note, /send\('ui:openSolo', \{ key \}\)/);
  assert.match(note, /body: failed \? t\('desktop\.notify\.routineFailedBody'\) : why/);
  assert.match(main, /if \(!\(entry\.type === 'error' && !entry\.limit && routineRuns\.has\(roomId\)\)\) agentPush\.done/, '폰에 같은 실패를 두 번 알리지 않음');
});

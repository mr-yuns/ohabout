// 채팅방·진행 단계 화면 안정화: 처리 안 된 거절, 방 전환 경쟁, 성공 뒤 풀리지 않는 처리 중 표시, 정리 안 된 타이머
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { quiet } from '../src/lib/quiet.js';
import { timerBag } from '../src/lib/timers.js';
import { pageGate } from '../src/lib/paging.js';
import { latestGate } from '../src/lib/latest.js';
import { advanceFailure, bulkApproveText } from '../src/lib/flow.js';
import { newStageKeys, stageKeysStale } from '../src/lib/stages.js';

const read = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');

test('quiet: 이미 알린 실패를 다시 던지는 동작을 단추에서 불러도 처리 안 된 거절이 남지 않음', async () => {
  const seen = [];
  const onReject = (e) => seen.push(e);
  process.on('unhandledRejection', onReject);
  try {
    quiet(Promise.reject(new Error('이미 알린 실패')));
    quiet(undefined); // 약속을 돌려주지 않는 동작도 그대로 받음
    quiet(Promise.resolve(1));
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(seen.length, 0);
  } finally {
    process.off('unhandledRejection', onReject);
  }
});

test('타이머 묶음: 끝난 타이머는 빠지고, clear 는 남은 것을 모두 지워 사라진 화면에서 돌지 않음', async () => {
  const bag = timerBag();
  const ran = [];
  bag.later(() => ran.push('a'), 1);
  const b = bag.later(() => ran.push('b'), 30);
  bag.later(() => ran.push('c'), 30);
  assert.equal(bag.size, 3);
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(ran, ['a']);
  assert.equal(bag.size, 2);
  bag.cancel(b);
  assert.equal(bag.size, 1);
  bag.clear();
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(ran, ['a']);
  assert.equal(bag.size, 0);
});

test('불러오기 표시는 방마다: 앞 방의 불러오기가 끝나지 않아도 옮긴 방의 불러오기는 막히지 않음', () => {
  const g = pageGate();
  assert.equal(g.begin(1), true);
  assert.equal(g.begin(1), false); // 같은 방은 겹치지 않게
  assert.equal(g.begin(2), true); // 다른 방은 따로
  g.end(1);
  assert.equal(g.busy(1), false);
  assert.equal(g.busy(2), true);
  assert.equal(g.begin(1), true);
});

test('흐름 상태 번호표: 알림으로 받은 상태가 반영된 뒤에는, 그보다 먼저 보낸 읽기의 늦은 응답이 덮지 않음', () => {
  const g = latestGate();
  const read1 = g.begin(7); // 읽기 요청을 보냄
  const event = g.begin(7); // 그 사이 알림이 옴(그때의 최신으로 침)
  assert.deepEqual(g.done(7, event, 'new'), { value: 'new' });
  assert.equal(g.done(7, read1, 'old'), null); // 늦게 온 옛 읽기는 버림
  const read2 = g.begin(7);
  assert.deepEqual(g.done(7, read2, 'newer'), { value: 'newer' }); // 그 뒤에 보낸 읽기는 반영
  const read3 = g.begin(8);
  assert.deepEqual(g.done(8, read3, 'other'), { value: 'other' }); // 다른 방은 따로 셈
});

test('모두 승인이 중간에 실패하면 어디까지 올렸는지와 까닭을 알림', () => {
  assert.equal(bulkApproveText(3, 1, '연결이 끊겼어요.'), '3개 중 1개 승인했어요.\n연결이 끊겼어요.');
  assert.equal(bulkApproveText(3, 0, '연결이 끊겼어요.'), '결과 3개를 승인하지 못했어요.\n연결이 끊겼어요.');
  assert.equal(bulkApproveText(2, 1), '2개 중 1개 승인했어요.');
});

test('넘기기 실패: 끝나지 않은 할 일이면 그 수로 다시 묻고, 이미 넘어갔으면 조용히, 그 밖에는 오류로 알림(진행 줄과 방 정보가 같이 씀)', () => {
  assert.deepEqual(advanceFailure({ code: 'open_tasks', detail: { open: 3 } }, { force: false, open: 0 }), { reask: 3 });
  assert.deepEqual(advanceFailure({ code: 'open_tasks' }, { force: false, open: 2 }), { reask: 2 });
  assert.deepEqual(advanceFailure({ code: 'open_tasks' }), { reask: 1 });
  // 이미 "그래도 넘기기"로 보낸 요청이 같은 까닭으로 막히면 다시 묻지 않고 알림
  assert.deepEqual(advanceFailure({ code: 'open_tasks', message: '끝나지 않은 할 일이 있어요.' }, { force: true, open: 3 }), { text: '끝나지 않은 할 일이 있어요.', tone: 'error' });
  assert.deepEqual(advanceFailure({ code: 'stage_changed', message: 'x' }), { text: '이미 다음 단계로 넘어갔어요.', tone: 'info' });
  assert.deepEqual(advanceFailure({ message: '권한이 없어요.' }), { text: '권한이 없어요.', tone: 'error' });
  const app = read('App.jsx');
  assert.match(app, /const fail = advanceFailure\(e, \{ force: a\.open > 0, open: a\.open \}\);\n\s*if \(fail\.reask && currentRef\.current === a\.roomId\) return setAdvanceCta\(\{ \.\.\.a, open: fail\.reask, nominee \}\);/);
  assert.match(read('components/FlowPanel.jsx'), /const fail = advanceFailure\(e, \{ force, open: info\.open \}\);\n\s*if \(fail\.reask\) return setAsk\(\{ \.\.\.info, open: fail\.reask, nominee \}\);/);
});

test('단계 편집기 줄 열쇠: 줄 수가 다르거나 밖에서 다른 내용이 들어오면 새로, 편집기가 고친 것을 그대로 돌려받으면 유지', () => {
  const a = [{ id: 's1', label: '기획' }, { label: '' }];
  const keys = newStageKeys(2);
  assert.equal(stageKeysStale(keys.length, a, a), false);
  assert.equal(stageKeysStale(keys.length, a.map((s) => ({ ...s })), a), false); // 같은 내용의 새 목록(위에서 다시 만든 것)
  assert.equal(stageKeysStale(keys.length, [{ id: 's1', label: '기획' }], a), true); // 줄 수가 다름
  assert.equal(stageKeysStale(keys.length, [{ id: 's9', label: '설계' }, { id: 's8', label: '개발' }], a), true); // 같은 줄 수의 다른 목록
  assert.equal(stageKeysStale(keys.length, [{ id: 's1' }, { label: '' }], [{ id: 's1', label: '' }, {}]), false); // 이름이 없는 단계도 예외 없이 견줌
  const editor = read('components/StageEditor.jsx');
  assert.doesNotMatch(editor, /s\.label\.trim\(\)/); // 이름 없는 단계에서 예외가 나지 않게
  assert.match(editor, /const stale = stageKeysStale\(keys\.current\.length, value, sent\.current\);\n\s*if \(stale\) keys\.current = newStageKeys\(value\.length\);/);
});

test('화면: 성공 뒤 처리 중 표시가 풀리고, 방 전환 뒤 늦은 응답이 지금 방을 건드리지 않음', () => {
  const flow = read('components/FlowPanel.jsx');
  // 카드: 성공하면 상태를 다시 읽고(onDone), 알림이 오지 않아도 finally 에서 단추를 풉니다. 거절돼도 다시 읽어 그사이 바뀐 상태가 카드에 보여요.
  assert.equal((flow.match(/await onDone\?\.\(\);\n\s*\} catch \(e\) \{\n\s*onToast\(e\.message, null, 'error'\);\n\s*await onDone\?\.\(\);[^\n]*\n\s*\} finally \{\n\s*setBusy\(false\);/g) || []).length, 3);
  assert.match(flow, /<ResultCard consult=\{consultFor\(r\)\} onOpenThread=\{onOpenThread\} recipients=\{recipients\} key=\{r\.id\} entry=\{r\} roomId=\{roomId\} onToast=\{onToast\} onDirty=\{markDirty\} onWorking=\{markWorking\} onDone=\{reload\} locked=\{bulkBusy\} \/>/);
  assert.match(flow, /onToast\(bulkApproveText\(bulk\.length, done, e\.message\), null, 'error'\);/);
  const msg = read('components/Message.jsx');
  assert.match(msg, /await ctx\.onDecide\(m, picked, note\.trim\(\), reviewedAnswer\?\.bodyRev\);\n\s*setSent\(true\);[\s\S]{0,120}\} finally \{\n\s*setBusy\(false\);/);
  assert.doesNotMatch(msg, /window\.room\?\.copyText\?\.\(/); // 반쪽 방어 코드 대신 공통 복사 함수
  assert.match(read('components/Composer.jsx'), /if \(!canSend \|\| sending\.current\) \{ if \(blocked\) setTriedSend\(true\); return; \}/);
  const app = read('App.jsx');
  assert.match(app, /if \(!same\(t\) \|\| t\.requestId !== seq\) return t;/);
  assert.match(app, /!paging\.current\.begin\(s\.room\.id\)\) return false;\n\s*setLoadingOlder\(s\.room\.id\);/);
  assert.match(app, /loadingOlder=\{loadingOlder === snap\.room\.id\}/);
  assert.match(app, /putFlow\(id, state\);/);
  // 타이머: 화면이 사라질 때 지워지는 묶음으로
  for (const f of ['components/Room.jsx', 'components/ThreadPanel.jsx', 'components/Composer.jsx']) assert.doesNotMatch(read(f).replace(/requestAnimationFrame\(\(\) => \{ t = setTimeout[^\n]*/g, ''), /[^.\w]setTimeout\(/, f);
});

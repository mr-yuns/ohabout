// 3차 묶음의 화면 쪽 순수 계산과 연결: 범위 상태(extra: 백그라운드 작업·다음 요청 제안·목표), 제안 칩, 세션 정보 칸의 작업 목록
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readKoSource as readFileSync } from './koSource.mjs';
import { AiLive } from '../electron/aiLive.mjs';
import { applyLive, emptyLive, fromSnapshot } from '../src/lib/aiParts.js';
import { tasksOf } from '../src/lib/sessionInfo.js';

test('범위 상태: 바뀐 칸만 보내고 빈 값은 지우며, 진행이 끝나도 남고 스냅샷에 실림', () => {
  const sent = [];
  const live = new AiLive({ emit: (roomId, p) => sent.push([roomId, p]), delay: 0 });
  live.setExtra(3, { suggestion: '시험도 돌려 줘' });
  live.setExtra(3, { suggestion: '시험도 돌려 줘' }); // 같으면 보내지 않음
  live.setExtra(3, { tasks: [{ id: 'b1', kind: 'shell', title: 'npm run dev', startedAt: 1 }] });
  assert.equal(sent.length, 2);
  live.begin(3, 's1');
  live.end(3);
  assert.deepEqual(live.snapshot(3).extra.suggestion, '시험도 돌려 줘');
  live.setExtra(3, { suggestion: '' });
  assert.deepEqual(Object.keys(live.snapshot(3).extra), ['tasks']);
  live.clear();
  assert.deepEqual(live.snapshot(3).extra, {});
  // 화면: extra 묶음은 늘 전체를 바꿔 끼우고, 진행이 끝나도 남음
  let st = emptyLive();
  st = applyLive(st, { extra: { suggestion: '다음' } }).state;
  st = applyLive(st, { streamId: 'a', seq: 1, begin: true }).state;
  st = applyLive(st, { streamId: 'a', seq: 2, end: true }).state;
  assert.equal(st.extra.suggestion, '다음');
  assert.deepEqual(fromSnapshot({ live: null, queue: [], extra: { goal: { objective: 'x' } } }).extra, { goal: { objective: 'x' } });
});

test('세션 정보 칸의 작업 목록: 실행부가 알려 준 목록이 있으면 도는 작업은 그것뿐(기록에 도는 중으로 남은 칸은 끝난 것으로)', () => {
  const entries = [{ type: 'ai', at: '', parts: [{ id: 't1', kind: 'tool', group: 'command', bg: true, status: 'done', target: 'npm run dev', task: { id: 'b1', state: 'running' }, startedAt: 1000 }, { id: 't2', kind: 'tool', group: 'command', bg: true, status: 'done', target: 'sleep 9', task: { id: 'b2', state: 'running' }, startedAt: 1000 }] }];
  const r = tasksOf(entries, { parts: [] }, 5000, [{ id: 'b1', kind: 'shell', title: 'npm run dev', startedAt: 2000 }]);
  assert.deepEqual(r.running.map((t) => [t.taskId, t.ms]), [['b1', 3000]]);
  assert.deepEqual(r.ended.map((t) => [t.taskId, t.state]), [['b2', 'completed']]);
  // 목록을 모르면(예전처럼) 기록의 상태를 그대로
  assert.equal(tasksOf(entries, { parts: [] }, 5000).running.length, 2);
});

test('다음 요청 제안(#18): 열어 둔 세션이 promptSuggestions 로 받고, 새 요청을 보내면 지우고, 화면은 빈 입력칸에서 칩·Tab 으로 채움', () => {
  const claude = readFileSync(new URL('../electron/ai/claude.mjs', import.meta.url), 'utf8');
  assert.match(claude, /perTaskStopAffordance: true, promptSuggestions: true/);
  const orch = readFileSync(new URL('../electron/orchestrator.mjs', import.meta.url), 'utf8');
  assert.match(orch, /onSuggestion: \(scope, text\) => this\.live\.setExtra\(scope, \{ suggestion:/);
  assert.match(orch, /if \(mode === 'chat'\) this\.live\.setExtra\(roomId, \{ suggestion: '' \}\)/);
  const solo = readFileSync(new URL('../electron/soloRunner.mjs', import.meta.url), 'utf8');
  assert.match(solo, /if \(!attach\) o\.live\.setExtra\(key, \{ suggestion: '' \}\)/);
  const chat = readFileSync(new URL('../src/components/AiChat.jsx', import.meta.url), 'utf8');
  assert.match(chat, /const suggestion = ready && !working && !text && !shellMode && !composer \? String\(live\.extra\?\.suggestion \|\| ''\) : '';/);
  // 제안은 입력칸 위의 제안 줄(✧ 제안 … Tab)로 보이고, Tab·→ 나 줄을 눌러 채움(입력칸 안내 글은 그대로)
  assert.match(chat, /if \(suggestion && \(e\.key === 'Tab' \|\| e\.key === 'ArrowRight'\) && !e\.shiftKey && !e\.altKey && !e\.metaKey && !e\.ctrlKey && !text && !e\.nativeEvent\.isComposing\)/);
  assert.match(chat, /placeholder=\{ready \? \(shellMode \? shellPlaceholder\(\) : working \? queueHint : \(idleText \?\? '[^']*'\)\) : \(offText \?\? '[^']*'\)\}/);
  assert.match(chat, /\{suggestion && <button type="button" className="ai-sugg" onClick=\{\(\) => \{ setText\(suggestion\); focusEnd\(suggestion\); \}\}/);
});

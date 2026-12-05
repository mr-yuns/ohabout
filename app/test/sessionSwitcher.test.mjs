import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deskTabName, sessionChoices, matchSessions, switchDestination } from '../src/lib/sessionSwitcher.js';

const tabs = [
  { kind: 'chat', id: 'solo:codex:A' },
  { kind: 'terminal', id: 't1', label: '셸', mode: 'shell', cwd: '/검토' },
  { kind: 'terminal', id: 't2', label: '셸', mode: 'shell', cwd: '/출시' },
  { kind: 'ended', id: 't3', label: 'Claude Code', mode: 'claude' },
];
const rows = [
  { key: 'solo:codex:A', ai: 'codex', name: '작업 기록', cwd: '/검토', pinned: true },
  { key: 'recent', ai: 'claude', name: '문서 검토', cwd: '/서비스' },
  { key: 'pinned', ai: 'claude', name: '배포 준비', cwd: '/서비스', pinned: true },
  { key: 'hidden', ai: 'codex', channel: { roomId: 7 }, name: '채널 전용' },
  { key: 'archived', ai: 'codex', archived: true },
];

test('열린 탭의 순서·같은 이름의 번호를 보존하고, 닫힌 고정·최근 세션을 한 번씩 찾는다', () => {
  const choices = sessionChoices(tabs, rows);
  assert.deepEqual(choices.map(c => c.id), [...tabs.map(t => t.id), 'pinned', 'recent']);
  assert.deepEqual(choices.slice(1, 4).map(c => c.title), ['셸', '셸 (2)', 'Claude Code · 종료됨']);
  assert.equal(choices[0].row, rows[0]);
  assert.deepEqual(matchSessions(choices, 'Claude ㅂㅍ').map(c => c.id), ['pinned']);
  assert.deepEqual(matchSessions(choices, 'ㅅㅂㅅ 검토').map(c => c.id), ['recent']);
  assert.deepEqual(matchSessions(choices, 'shell 출시').map(c => c.id), ['t2']);
  assert.deepEqual(matchSessions(choices, '없는 세션'), []);
});

// 예전에는 연결한 모델(solo:llm:…) 탭으로 시험했어요. 그 모델을 없애 Codex 탭으로 바꿨습니다.
test('목록에 아직 없는 빈 대화 탭도 사용자가 정한 이름을 탭 제목으로 쓴다', () => {
  assert.equal(deskTabName({ kind: 'chat', id: 'solo:codex:new-1', name: '빈 Codex QA' }, [], null), '빈 Codex QA');
  // 목록 줄이 없는 새 대화 탭은 대화 머리와 같은 "새 대화"(실제 시험에서 탭만 "Codex 대화"로 달랐음)
  assert.equal(deskTabName({ kind: 'chat', id: 'solo:codex:new-1' }, [], null), '새 작업');
});

test('열린 작업과 숨겨진 지난 대화가 수천 개여도 본문·서버 없이 마지막 이름까지 검색한다', () => {
  const many = Array.from({ length: 3000 }, (_, i) => ({ key: 'k' + i, ai: 'codex', name: '등록 대화 ' + i, text: '비공개 본문', cwd: '/QA' }));
  const choices = sessionChoices([], many);
  assert.equal(matchSessions(choices, '2999')[0].id, 'k2999');
  assert.equal(matchSessions(choices, '비공개 본문').length, 0);
});

test('세션 검색창에서 Enter는 현재 칸, ⌘Enter는 오른쪽, ⌘⇧Enter는 아래에 열고 조합 입력은 보존한다', () => {
  const enter = { key: 'Enter' };
  assert.equal(switchDestination(enter), 'current');
  assert.equal(switchDestination({ ...enter, metaKey: true }), 'right');
  assert.equal(switchDestination({ ...enter, metaKey: true, shiftKey: true }), 'bottom');
  for (const other of [{ key: 'a' }, { ...enter, shiftKey: true }, { ...enter, altKey: true }, { ...enter, ctrlKey: true }, { ...enter, isComposing: true }, { ...enter, keyCode: 229 }]) {
    assert.equal(switchDestination(other), null);
  }
});

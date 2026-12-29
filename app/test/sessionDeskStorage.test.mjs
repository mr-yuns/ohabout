import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  deskAccountPrefix,
  deskStorageKey,
  isDeskStorageKey,
  readDesk,
  savedDesk,
  writeDesk,
} from '../src/lib/sessionDeskStorage.js';
import { initialDesk } from '../src/lib/sessionDesk.js';
import { branch } from '../src/lib/sessionTree.js';
import { roomDraftKey, sessionKeys } from '../src/lib/draftKey.js';

const UUID = '123e4567-e89b-12d3-a456-426614174000';
const solo = 'solo:claude:session-1';

function storage(seed = {}) {
  const data = new Map(Object.entries(seed));
  return {
    data,
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key),
  };
}

test('계정·창별 키는 서버를 인코딩하고 다른 계정과 충돌하지 않는다', () => {
  const account = deskAccountPrefix('https://rooms.example/a', 7);
  assert.equal(account, 'sessionDesk:v1:https%3A%2F%2Frooms.example%2Fa:7:');
  assert.equal(deskStorageKey('https://rooms.example/a', 7, 'popout'), `${account}popout`);
  assert.notEqual(deskStorageKey('https://rooms.example/a', 7), deskStorageKey('https://rooms.example/a', 8));
  assert.equal(deskStorageKey('', 7), '');
  assert.equal(isDeskStorageKey(account), true);
  assert.equal(isDeskStorageKey('draft:https://rooms.example:7:1'), false);
});

test('저장 시 허용된 탭·배치만 남기고 입력·출력·경로 같은 민감 내용을 저장하지 않는다', () => {
  const raw = {
    tabs: [
      { id: solo, kind: 'chat', text: '평문 대화', output: '비밀 출력', cwd: '/private/project' },
      { id: UUID, kind: 'terminal', mode: 'shell', scope: 12, cwd: '/private/project', input: 'secret' },
      { id: `pick:${UUID}`, kind: 'new', scope: 'solo:codex:session-2', label: '임시' },
      { id: 'not-a-session', kind: 'terminal', mode: 'shell', output: 'drop me' },
      { id: UUID, kind: 'terminal', mode: 'codex', scope: 12 },
    ],
    panes: [solo, UUID, 'extra-pane'],
    activePane: 1,
    direction: 'rows',
    ratio: 0.9,
  };
  const saved = savedDesk(raw);
  assert.deepEqual(saved.tabs, [
    { id: solo, kind: 'chat' },
    { id: UUID, kind: 'ended', mode: 'shell', label: '터미널', scope: 12 },
    { id: `pick:${UUID}`, kind: 'new', scope: 'solo:codex:session-2' },
  ]);
  assert.deepEqual(saved.panes, [solo, UUID]);
  assert.equal(saved.activePane, 1);
  assert.equal(saved.direction, 'rows');
  assert.equal(saved.ratio, 0.77);
  const serialized = JSON.stringify(saved);
  for (const secret of ['평문 대화', '비밀 출력', '/private/project', 'secret']) assert.equal(serialized.includes(secret), false);
});

// API 키로 연결한 모델(ai 'llm')을 없앴습니다. 예전 판이 저장한 그 대화 탭(solo:llm:…)과 새 대화 탭(ai 'llm')은 복원하지 않습니다.
test('없앤 연결한 모델의 대화 탭과 새 대화 탭은 복원하지 않는다', () => {
  const restored = savedDesk({
    tabs: [
      { id: 'solo:llm:fresh', kind: 'chat', name: '빈 연결한 모델 QA', cwd: '/비공개' },
      { id: `pick:${UUID}`, kind: 'new', scope: null, ai: 'llm' },
      { id: solo, kind: 'chat' },
    ],
    panes: ['solo:llm:fresh', `pick:${UUID}`],
  });
  assert.deepEqual(restored.tabs, [{ id: solo, kind: 'chat' }]);
  assert.deepEqual(restored.panes, [solo, null]);
});

test('잘못된 탭·중복 칸·범위 밖 비율은 복원 전에 정리된다', () => {
  const saved = savedDesk({
    tabs: [
      { id: solo, kind: 'chat' },
      { id: UUID, kind: 'terminal', mode: 'resume' }, // resume에는 scope가 필요하다.
      { id: `pick:${UUID}`, kind: 'new', scope: 'bad-scope' },
    ],
    panes: [UUID, UUID, solo],
    activePane: 9,
    ratio: -10,
  });
  assert.deepEqual(saved.tabs, [{ id: solo, kind: 'chat' }, { id: `pick:${UUID}`, kind: 'new', scope: null }]);
  assert.deepEqual(saved.panes, [solo, null]);
  assert.equal(saved.activePane, 0);
  assert.equal(saved.ratio, 0.23);
});

test('종료된 CLI를 여러 번 복원해도 이어 열 대상은 처음 대화로 고정된다', () => {
  const tab = { id: UUID, kind: 'terminal', mode: 'resume', scope: 12, resumeKey: 'solo:codex:thread-8', cwd: '/private/project' };
  const saved = savedDesk({ tabs: [tab], panes: [UUID] });
  assert.deepEqual(saved.tabs, [{ id: UUID, kind: 'ended', mode: 'resume', scope: 12, resumeKey: tab.resumeKey, label: 'Codex' }]);
  assert.deepEqual(savedDesk(saved), saved);
  assert.deepEqual(savedDesk({ tabs: [{ ...tab, resumeKey: null }] }).tabs, []);
});

test('읽기 실패·잘린 JSON은 새 작업 공간으로 열고 쓰기 실패는 화면 사용을 막지 않는다', () => {
  const key = deskStorageKey('https://rooms.example', 7);
  const broken = storage({ [key]: '{not-json' });
  assert.deepEqual(readDesk(key, broken), initialDesk());
  const throwing = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); } };
  assert.deepEqual(readDesk(key, throwing), initialDesk());
  assert.doesNotThrow(() => writeDesk(key, { tabs: [{ id: solo, kind: 'chat' }], panes: [solo], ratio: 0.5 }, throwing));
});

test('빈 작업 공간은 저장 키를 삭제하고 복원 가능한 작업 공간은 정제된 JSON으로 쓴다', () => {
  const key = deskStorageKey('https://rooms.example', 7);
  const store = storage({ [key]: 'old' });
  writeDesk(key, initialDesk(), store);
  assert.equal(store.getItem(key), null);
  writeDesk(key, { tabs: [{ id: solo, kind: 'chat', text: 'do not persist' }], panes: [solo], direction: 'columns', ratio: 0.5 }, store);
  assert.deepEqual(JSON.parse(store.getItem(key)), { tabs: [{ id: solo, kind: 'chat' }], panes: [solo], activePane: 0, direction: 'columns', ratio: 0.5 });
});

test('로그아웃 정리 대상에는 초안·세션 배치·마지막 위치만 포함하고 화면 설정·임의 내용은 보존한다', () => {
  const draft = roomDraftKey('https://rooms.example', 7, 12);
  const keys = [draft, deskStorageKey('https://rooms.example', 7), 'lastSpace', 'lastRoom', 'lastRoom:team', 'spaceFold:team', 'infoOpen:12', 'sidebarHidden', 'listWidth', 'sideWidth', 'message:12:1', 'sessionDesk:v1:other:8:main'];
  assert.deepEqual(sessionKeys(keys), [...keys.slice(0, 7), 'sessionDesk:v1:other:8:main']);
});

test('3·4칸 중첩 배치는 트리를 보존하고 탭 밖 ID와 깊은 손상 입력은 제거한다', () => {
  const tabs = [solo, 'solo:codex:session-2', 'solo:claude:session-3', 'solo:codex:session-4'].map(id => ({ id, kind: 'chat' }));
  const layout = {
    direction: 'columns', ratio: 0.6,
    first: { direction: 'rows', ratio: 0.4, first: solo, second: 'solo:codex:session-2' },
    second: { direction: 'rows', ratio: 0.7, first: 'solo:claude:session-3', second: 'solo:codex:session-4' },
  };
  const saved = savedDesk({ tabs, layout, panes: [solo, 'solo:codex:session-2'], activePane: 3 });
  assert.deepEqual(saved.layout, layout);
  assert.deepEqual(saved.panes, [solo, 'solo:codex:session-2', 'solo:claude:session-3', 'solo:codex:session-4']);
  assert.equal(saved.activePane, 3);
  assert.equal(JSON.stringify(saved).includes('secret'), false);
  const malformed = savedDesk({ tabs, layout: { direction: 'columns', first: layout, second: { first: { bad: true }, second: { bad: true } } } });
  assert.equal(malformed.layout, undefined);
});

test('정상적인 17칸·깊이 9 트리와 빈 칸은 줄이지 않고, 중복 세션만 빈 칸으로 바꾼다', () => {
  const ids = Array.from({ length: 17 }, (_, i) => `solo:claude:deep-${i}`);
  const tabs = ids.map(id => ({ id, kind: 'chat' }));
  const deep = ids.reduceRight((second, id, index) => branch('columns', 0.5, id, second), null);
  const saved = savedDesk({ tabs, layout: deep, panes: [ids[0]], activePane: 16 });
  assert.equal(saved.layout !== undefined, true);
  assert.equal(saved.panes.length, 18);
  assert.equal(saved.activePane, 16);
  const duplicate = savedDesk({ tabs: [tabs[0]], layout: branch('rows', 0.5, ids[0], ids[0]) });
  assert.deepEqual(duplicate.panes, [ids[0], null]);
});

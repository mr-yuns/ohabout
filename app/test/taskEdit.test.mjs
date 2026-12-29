import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeTaskEdit } from '../src/lib/taskEdit.js';

test('서버만 바뀐 필드는 최신값을 적용하고 내 수정은 유지한다', () => {
  assert.deepEqual(mergeTaskEdit(
    { title: '원래', note: '기준' },
    { title: '원래', note: '내 메모' },
    { title: '서버 제목', note: '기준' },
  ), { title: '서버 제목', note: '내 메모', conflicts: {} });
});

test('같은 필드를 양쪽이 다르게 바꾸면 선택 전까지 충돌로 남긴다', () => {
  const result = mergeTaskEdit(
    { title: '원래', note: '기준' },
    { title: '내 제목', note: '내 메모' },
    { title: '서버 제목', note: '서버 메모' },
  );
  assert.deepEqual(result, {
    title: '내 제목', note: '내 메모',
    conflicts: {
      title: { mine: '내 제목', remote: '서버 제목' },
      note: { mine: '내 메모', remote: '서버 메모' },
    },
  });
});

test('양쪽이 같은 값으로 바꾸면 충돌을 만들지 않는다', () => {
  assert.deepEqual(mergeTaskEdit(
    { title: '원래', note: '기준' },
    { title: '같음', note: '기준' },
    { title: '같음', note: '서버 메모' },
  ), { title: '같음', note: '서버 메모', conflicts: {} });
});

test('다른 필드가 또 갱신되어도 아직 선택하지 않은 충돌은 남는다', () => {
  const latest = { title: '첫 저장', note: '메모' };
  const mine = { title: '내 제목', note: '메모' };
  const first = mergeTaskEdit({ title: '원본', note: '메모' }, mine, latest);
  const next = mergeTaskEdit(latest, mine, { ...latest, note: '새 기준' }, first.conflicts);
  assert.deepEqual(next.conflicts.title, { mine: '내 제목', remote: '첫 저장' });
  assert.equal(next.note, '새 기준');
});

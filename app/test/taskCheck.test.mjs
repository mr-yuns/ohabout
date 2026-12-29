// 할 일의 동그라미(lib/taskCheck.js, Mac·iPhone 이 함께 씀): 끝냈다가 다시 누르면 끝내기 전 상태로
import test from 'node:test';
import assert from 'node:assert/strict';
import { newerTasks, toggleCheck } from '../src/lib/taskCheck.js';

const refuse = (code) => Object.assign(new Error(code), { code });
/** 서버 흉내: 할 일 하나. gone: 기다리던 질문이 삭제됨 */
function server(task) {
  const s = { task: { id: 7, revision: 3, questionId: null, ...task }, sent: [], gone: false };
  s.send = async (patch) => {
    s.sent.push(patch);
    if (patch.expectedRevision !== s.task.revision) throw refuse('task_changed');
    if (patch.questionId && s.gone) throw refuse('bad_question');
    s.task = { ...s.task, status: patch.status, questionId: patch.status === 'waiting' ? patch.questionId ?? null : null, revision: s.task.revision + 1 };
    return [{ ...s.task }];
  };
  s.press = () => toggleCheck(1, s.task, s.send);
  return s;
}

test('답을 기다리던 할 일은 그 질문과 함께, 하는 중이던 할 일은 하는 중으로 돌아감', async () => {
  for (const [was, back] of [[{ status: 'waiting', questionId: 44 }, ['waiting', 44]], [{ status: 'doing' }, ['doing', null]], [{ status: 'todo' }, ['todo', null]]]) {
    const s = server(was);
    await s.press();
    assert.deepEqual([s.task.status, s.task.questionId], ['done', null]);
    await s.press();
    assert.deepEqual([s.task.status, s.task.questionId], back);
    assert.deepEqual(s.sent.map((x) => x.expectedRevision), [3, 4], '누를 때 보이던 할 일에만');
  }
});

test('그사이 바뀐 할 일은 덮어쓰지 않음. 끝낸 뒤 다른 일이 있었거나 질문이 삭제됐으면 "할 일"로', async () => {
  const s = server({ status: 'waiting', questionId: 44 });
  await s.press();
  const seen = { ...s.task };
  s.task.revision += 1; // 다른 창이 먼저 바꿈
  await assert.rejects(toggleCheck(1, seen, s.send), { code: 'task_changed' });
  await s.press();
  assert.equal(s.task.status, 'todo');
  const g = server({ id: 8, status: 'waiting', questionId: 45 });
  await g.press();
  g.gone = true;
  await g.press();
  assert.deepEqual([g.task.status, g.sent.length], ['todo', 3]);
});

test('잇달아 끝낸 두 할 일의 답이 뒤바뀌어 와도 둘 다 끝난 채로 남아요', () => {
  const at = (a, b) => [{ id: 1, status: a > 1 ? 'done' : 'todo', revision: a }, { id: 2, status: b > 1 ? 'done' : 'todo', revision: b }];
  const second = newerTasks(at(1, 1), at(2, 2)); // 뒤에 누른 것의 답이 먼저 옴
  assert.deepEqual(newerTasks(second, at(2, 1)), at(2, 2));
  assert.deepEqual(newerTasks(null, at(1, 1)), at(1, 1));
  assert.deepEqual(newerTasks(at(1, 1), [{ id: 3, status: 'todo', revision: 1 }]), [{ id: 3, status: 'todo', revision: 1 }], '없어진 할 일은 남기지 않음');
});

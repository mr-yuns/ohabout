// 할 일의 동그라미(Mac·iPhone 이 함께 씀): 한 번 눌러 끝내고, 다시 누르면 끝내기 전 상태로 돌아가요.
// 답을 기다리던 할 일은 그 질문과 함께 "답 기다림"으로 돌아가요. 누를 때 보이던 할 일에만 통해요(expectedRevision).
const before = new Map(); // `${roomId}:${taskId}` → { status, questionId, revision(끝낸 뒤의 번호) }

/** send(patch): 할 일 하나를 고치는 요청 → 새 할 일 목록 */
export async function toggleCheck(roomId, task, send) {
  const key = `${roomId}:${task.id}`;
  const seen = Number.isSafeInteger(task.revision) ? { expectedRevision: task.revision } : {};
  if (task.status !== 'done') {
    const tasks = await send({ status: 'done', ...seen });
    before.set(key, { status: task.status, questionId: task.questionId ?? null, revision: tasks?.find((x) => x.id === task.id)?.revision });
    return tasks;
  }
  const kept = before.get(key);
  const was = kept && kept.revision === task.revision ? kept : null; // 그 뒤에 다른 일이 있었으면 "할 일"로
  const back = (status, questionId) => send({ status, ...(questionId ? { questionId } : {}), ...seen });
  const tasks = await back(was?.status || 'todo', was?.status === 'waiting' && was.questionId).catch((e) => {
    if (e?.code !== 'bad_question') throw e; // 기다리던 질문이 삭제됨
    return back('todo');
  });
  before.delete(key);
  return tasks;
}

/** 받은 할 일 목록을 화면의 것에 얹기: 할 일마다 더 새 것을 남겨요. 잇달아 바꾼 것의 답이 뒤바뀌어 와도 방금 끝낸 할 일이 되살아나 보이지 않게. */
export function newerTasks(now, list) {
  const had = new Map((now || []).map((x) => [x.id, x]));
  return list.map((x) => (Number(had.get(x.id)?.revision) > Number(x.revision) ? had.get(x.id) : x));
}

// 하던 일이 멈추는 보관은 폰에서도 Mac 과 같은 셈으로 먼저 물어요(app/test/archiveAsk.test.mjs 의 짝).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, phone } from './support/screen.mjs';

const { useTaskActions } = await load('ui/RowActions.jsx');
const row = (over = {}) => ({ key: 'solo:codex:c1', ai: 'codex', name: '일 1', at: 1, ...over });

async function open(t) {
  const v = await phone(t);
  const sent = [];
  const remote = { solo: { manage: async (...a) => { sent.push(a); return { action: a[0], total: 1, done: 1, ok: 1, failed: 0, skipped: {}, undo: true }; } } };
  let acts;
  await v.open(function Probe() { acts = useTaskActions({ remote, toast() {}, reload() {} }); return acts.elements; }, {});
  t.after(() => v.run(() => new Promise((ok) => { setTimeout(ok, 400); }))); // 시트가 닫히며 움직이는 것까지
  return { ...v, sent, archive: (r) => v.run(() => acts.run(r, 'archive')), remove: (r) => v.run(() => acts.run(r, 'delete')) };
}

for (const [what, over, says] of [
  ['도는 Codex 명령', { commands: true, bgTasks: 2 }, /\. 백그라운드 작업 2개가 멈춰요\./], ['몇 개인지 모르는 Codex 명령', { commands: true }, /백그라운드 작업이나 되풀이가 멈출 수 있어요\./],
  ['뒤에서 도는 보조 에이전트', { bgTasks: 1 }, /\. 백그라운드 작업 1개가 멈춰요\./], ['답이 끝난 뒤의 백그라운드 작업', { ai: 'claude', busy: true, bgOnly: true, bgTasks: 1 }, /\. 백그라운드 작업 1개가 멈춰요\./],
  ['일하는 중', { ai: 'claude', busy: true }, /\. 하던 일이 멈춰요\./], ['일하는 중이고 백그라운드 작업도 있음', { ai: 'claude', busy: true, bgTasks: 2, repeats: 1 }, /\. 하던 일과 백그라운드 작업 2개, 되풀이 1개가 멈춰요\./],
  ['일하는 중이고 차례를 기다리는 말도 있음(입력칸으로 돌아가니 말하지 않음)', { ai: 'claude', busy: true, held: 1 }, /하던 일이 멈춰요\.(?!.*대기 중)/],
]) {
  test(`폰의 [보관]: ${what}이면 묻고, 답한 뒤에만 보내요`, async (t) => {
    const v = await open(t);
    await v.archive(row(over));
    assert.deepEqual(v.sent, []);
    assert.match(v.text().replace(/\n/g, ' '), says);
    await v.press('보관');
    assert.deepEqual(v.sent.map((a) => a.slice(0, 2)), [['archive', 'solo:codex:c1']]);
  });
}

test('폰의 [보관]: 멈출 일이 없으면 묻지 않고 바로 보내요', async (t) => {
  const v = await open(t);
  await v.archive(row());
  assert.equal(v.sent.length, 1);
});

test('폰의 [분기]: 처음 쓰는 폴더를 거절하면(빈 값) 알리지도 열지도 않아요', async (t) => {
  const v = await phone(t);
  let next = '';
  const said = [], opened = [], reloads = [];
  const remote = { solo: { fork: async () => next } };
  let acts;
  await v.open(function Probe() { acts = useTaskActions({ remote, toast: (text) => said.push(text), onOpen: (r) => opened.push(r.key), reload: () => reloads.push(1) }); return acts.elements; }, {});
  await v.run(() => acts.run(row(), 'fork'));
  assert.deepEqual([said, opened, reloads], [[], [], []]);
  next = 'codex:c2';
  await v.run(() => acts.run(row(), 'fork'));
  assert.deepEqual([said.length, opened, reloads.length], [1, ['codex:c2'], 1]);
});

test('폰의 [삭제]: 차례를 기다리는 말도 함께 없어지니 그 말이 있다고 하고, 그렇게 물었다고 Mac 에 알려요', async (t) => {
  const v = await open(t);
  await v.remove(row({ ai: 'claude', busy: true, held: 1 }));
  assert.match(v.text().replace(/\n/g, ' '), /하던 일이 멈춰요\. 대기 중인 요청이 있어요\./);
  await v.press('삭제');
  assert.deepEqual(v.sent.map((a) => [a[0], a[2], a[5]]), [['delete', true, true]]);
});

test('폰의 [삭제]: ACP 의 뒷일이 남았으면 그것이 멈춘다고 말하고(옛 Mac 이 수 없이 보내면 모른다고), 그대로 도는 보관은 묻지 않아요', async (t) => {
  const v = await open(t);
  const acp = row({ key: 'solo:cursor:c1', ai: 'cursor', deleteStops: { jobs: 1, repeats: 2 } });
  await v.archive(acp);
  assert.equal(v.sent.length, 1);
  await v.remove(acp);
  assert.match(v.text(), /백그라운드 작업 1개와 되풀이 2개가 멈춰요\./);
  assert.doesNotMatch(v.text(), /하던 일/);
  await v.remove({ ...acp, deleteStops: true });
  assert.match(v.text(), /백그라운드 작업이나 되풀이가 멈출 수 있어요\./);
});

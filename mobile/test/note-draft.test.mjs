// 폰 작업 공간의 [지시 더하기]: 쓰는 사이 같은 할 일의 상태가 바뀌어도 적던 글이 그대로(S2A-64, Mac 은 app/test/flowStartUi.test.mjs)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, phone } from './support/screen.mjs';
import { FLOW_START_TEXT } from '../../app/core/flowStart.mjs';

const { FlowStartBar } = await load('ui/WorkspaceScreen.jsx');
const { AiDraft } = await load('ui/aiDraft.js');
const running = (taskId) => ({ incoming: [], results: [], running: { kind: 'work', taskId }, runningTitle: '로그인' });
const result = (outcome) => ({ incoming: [], running: null, results: [{ id: 'r1', taskId: 10, title: '로그인', outcome }] });

test('차례가 끝나 상태가 바뀌어도 글과 칸이 그대로이고 그 상태의 길로 보내며, 보낼 수 없는 동안에도 지우지 않고, 채널에 다녀와도 남음', async (t) => {
  const m = await phone(t);
  const sent = [];
  const draft = new AiDraft();
  const remote = { ws: { flowNote: async (...a) => { sent.push(a); return { how: 'started', workspace: { has: true, flow: result('done') } }; } } };
  const show = (flow) => m.open(FlowStartBar, { remote, roomId: 7, ws: { has: true, flow }, toast() {}, draft });
  const value = () => m.all('textarea').map((el) => m.propsOf(el).value);
  await show(running(10));
  await m.press(FLOW_START_TEXT.noteButton);
  await m.type('textarea', '시험도 더해 줘');
  await show(result('done'));
  assert.deepEqual(value(), ['시험도 더해 줘']);
  await show(result('ask'));
  assert.deepEqual([value(), !!m.button(FLOW_START_TEXT.noteSend), !!m.button(FLOW_START_TEXT.checkButton)], [['시험도 더해 줘'], false, false], '옛 Mac(확인 카드 없음)에서는 [확인하기]도 없어요');
  await show(running(11));
  assert.deepEqual(value(), [], '다른 할 일');
  await m.draw(null);
  await show(result('done'));
  assert.deepEqual(value(), ['시험도 더해 줘']);
  await show({ incoming: [], results: [], running: null }); // 멈춰서 줄이 없어짐
  assert.deepEqual([value(), m.text().includes('「로그인」')], [['시험도 더해 줘'], true]);
  await m.press(FLOW_START_TEXT.noteSend);
  assert.deepEqual([sent, value()], [[[7, 10, '시험도 더해 줘']], []]);
  // 앞 판이 상태까지 붙여 남긴 글도 이어 받음
  draft.set('note', { of: '10:running', text: '남은 글' });
  await m.draw(null);
  await show(running(10));
  assert.deepEqual(value(), ['남은 글']);
});

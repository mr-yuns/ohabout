// 채널에서 내 역할 저장(lib/roleSave.js, Mac·폰 공용): 실패하면 저장된 역할로 돌아가고(MA4c-08), 비운 직접 입력은 저장하지 않고(PA4-03), 저장 중에 누른 것도 잃지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const React = (await import('react')).default;
const { mountMini } = await import('./support/miniDom.mjs');
const { useRoleSave } = await import('../src/lib/roleSave.js');

async function mount(t, send, extra = {}) {
  const { render } = await mountMini(t, React.act);
  let now = '백엔드';
  let hook;
  const Probe = ({ role }) => { hook = useRoleSave(role, send, extra); return null; };
  const draw = () => render(React.createElement(Probe, { role: now }));
  await draw();
  return { get it() { return hook; }, act: (fn) => React.act(async () => { await fn(); }), change: async (role) => { now = role; await draw(); } };
}

test('실패하면 고른 표시가 저장된 역할로 돌아가고, 직접 적던 글은 칸에 남아요', async (t) => {
  const failed = [];
  const ui = await mount(t, async () => { throw new Error('안 돼요'); }, { onFail: (e) => failed.push(e.message) });
  await ui.act(() => ui.it.pick('QA'));
  assert.equal(ui.it.role, '백엔드');
  await ui.act(() => ui.it.startTyping());
  await ui.act(() => ui.it.type('데이터 분석'));
  await ui.act(() => ui.it.leave());
  assert.deepEqual([ui.it.role, ui.it.typing, failed.length], ['백엔드', '데이터 분석', 2]);
});

test('[직접 입력]을 눌렀다 비운 채 떠나면 저장하지 않고 있던 역할 그대로', async (t) => {
  const sent = [];
  const ui = await mount(t, async (v) => { sent.push(v); });
  await ui.act(() => ui.it.startTyping());
  await ui.act(() => ui.it.type('   '));
  await ui.act(() => ui.it.leave());
  assert.deepEqual([sent, ui.it.role, ui.it.typing], [[], '백엔드', null]);
  await ui.act(() => ui.it.pick('')); // 일부러 비우는 것은 그대로 저장
  assert.deepEqual(sent, ['']);
});

test('저장하는 동안 누른 것은 끝난 뒤 이어서 저장하고, 마지막에 누른 역할이 남아요', async (t) => {
  const sent = [];
  let open;
  const ui = await mount(t, (v) => { sent.push(v); return sent.length === 1 ? new Promise((r) => { open = r; }) : Promise.resolve(); });
  let first;
  await ui.act(async () => { first = ui.it.pick('QA'); });
  await ui.act(() => { void ui.it.pick('기획'); }); // 답은 하고 있는 저장이 끝날 때 와요
  let last;
  await ui.act(async () => { last = ui.it.pick('디자인'); await null; });
  await ui.act(async () => { open(); await first; });
  assert.deepEqual([sent, ui.it.role, await last], [['QA', '디자인'], '디자인', true]);
});

test('다른 기기에서 바꾼 역할을 따라가요', async (t) => {
  const ui = await mount(t, async () => {});
  await ui.change('프론트');
  assert.equal(ui.it.role, '프론트');
});

test('보관된 채널에서는 저장하지 않아요', async (t) => {
  const sent = [];
  const locked = await mount(t, async (v) => { sent.push(v); }, { locked: true });
  await locked.act(() => locked.it.pick('QA'));
  assert.deepEqual([sent, locked.it.role], [[], '백엔드']);
});

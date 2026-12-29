// 내 메시지 삭제 확인: 그사이 바뀐 글이면 지우지 않고 바뀐 글을 보여 준 채 다시 물어요(Mac 은 app/test/deleteMessageDialog.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, phone } from './support/screen.mjs';

const { DeleteMessageSheet } = await load('ui/MobileMessageEdit.jsx');
const { submitOwnMessageChange } = await load('ui/messageEdit.js');
const BASE = { id: 9, roomId: 7, authorId: 1, kind: 'chat', body: '처음 글', bodyRev: 0, meta: {} };
const scope = { roomId: 7, userId: 1, canWrite: true };
const refused = () => { throw Object.assign(new Error('그사이 메시지가 바뀌었어요.'), { code: 'message_changed' }); };

const open = async (t, api) => {
  const did = { failed: [], closed: 0, calls: [] };
  const room = { epoch: 1, user: { id: 1 }, api: async (...a) => { did.calls.push(a); return api(...a); } };
  const page = await phone(t);
  await page.open(DeleteMessageSheet, { open: true, message: BASE, onDelete: async (message) => { await submitOwnMessageChange(room, { ...scope, mode: 'delete', message, text: '' }); did.closed += 1; }, onFail: (e) => did.failed.push(e.code), onClose: () => { did.closed += 1; } });
  await page.settle();
  return { did, page, press: async () => { await page.on(page.all('button').find((b) => b.textContent === '삭제'), 'onClick'); await page.settle(); } };
};

test('바뀐 글이면 시트를 닫지 않고 지금 글을 보여 주고, 다시 누르면 그 글 기준으로 지움', async (t) => {
  let now = { ...BASE, body: '**고친** 글', bodyRev: 1 };
  const { did, page, press } = await open(t, (method, _path, body) => {
    if (method === 'DELETE') { if (body.expectedBodyRev !== now.bodyRev) refused(); now = { ...now, body: '', deleted: true }; }
    return { message: now };
  });
  assert.match(page.text(), /삭제하면 되돌릴 수 없어요/);
  await press();
  assert.deepEqual([did.closed, did.failed, page.all('.composer-edit-now')[0].textContent], [0, [], '지금 메시지: 고친 글']);
  assert.match(page.text(), /그사이 메시지가 바뀌었어요\./);
  assert.doesNotMatch(page.text(), /저장하지 않았어요/);
  assert.deepEqual(did.calls.map(([m]) => m), ['GET']);
  await press();
  assert.equal(did.closed, 0, '바뀐 글을 읽기 전에 누른 것은 받지 않음');
  await page.run(() => new Promise((ok) => { setTimeout(ok, 450); }));
  await press();
  assert.deepEqual([did.closed, did.calls.at(-1)[0], did.calls.at(-1)[2]], [1, 'DELETE', { expectedBodyRev: 1 }]);
});

test('읽은 뒤 지우기 직전에 바뀌어도 지금 글을 보여 줌', async (t) => {
  let now = BASE;
  const race = await open(t, (method) => { if (method === 'DELETE') { now = { ...BASE, body: '막 고친 글', bodyRev: 1 }; refused(); } return { message: now }; });
  await race.press();
  assert.deepEqual([race.did.closed, race.did.failed, race.page.all('.composer-edit-now')[0].textContent], [0, [], '지금 메시지: 막 고친 글']);
});

test('그사이 다른 기기에서 지웠으면 닫기만 함', async (t) => {
  let left = BASE;
  const gone = await open(t, (method) => { if (method === 'DELETE') { left = { ...BASE, body: '', deleted: true }; refused(); } return { message: left }; });
  await gone.press();
  assert.deepEqual([gone.did.closed, gone.did.failed], [1, []]);
});

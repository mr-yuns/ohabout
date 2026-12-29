// 되돌리면 정말 되돌아가는지: 내 방식 카드의 [취소]는 창과 고치던 글을 버리고, 공유 글은 원래 글로 되돌리면 닫을 때 묻지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadMac, mac } from './support/macScreen.mjs';
import { t as tr } from '../core/i18n/index.mjs';

const mods = await loadMac({ Style: 'src/components/MyStyleAsk.jsx', Share: 'src/dialogs/SoloShareDialog.jsx', dropStyleDraft: 'src/lib/styleDrafts.js#dropStyleDraft' });
const ASK = tr('ui.discardAsk').split('\n')[0];
const item = (produceKind) => ({ when: { stageRole: '', position: 'first' }, produceKind, deciderRole: '디자인', doneKind: '' });
const flow = { myStyle: { ask: { id: 'a1', rows: [{ fp: 'f1', item: item('시안') }, { fp: 'f2', item: item('문서') }] } } };

async function card(t) {
  const v = await mac(t, mods);
  const show = (key) => v.open(mods.Style, { key, roomId: 7, flow });
  t.after(() => mods.dropStyleDraft('7:a1'));
  await show('one');
  const pencils = () => v.all('.my-style-row').map((row) => row.querySelectorAll('button').at(-1));
  return { ...v, again: () => show('two'), edit: (i) => v.on(pencils()[i], 'onClick'), fields: () => v.all('.my-style-form').map((f) => f.querySelectorAll('input').filter((x) => x.className === 'input')), boxes: () => v.all('.my-style-row').map((row) => v.propsOf(row.querySelector('input')).checked) };
}

test('[취소]한 뒤 다른 화면에 다녀와도 창과 버린 글이 되살아나지 않아요', async (t) => {
  const v = await card(t);
  await v.edit(0);
  await v.type(v.fields()[0][0], '버릴 글');
  await v.press('취소');
  assert.equal(v.all('.my-style-form').length, 0);
  await v.again();
  assert.equal(v.all('.my-style-form').length, 0, '창이 저절로 열리지 않아요');
  await v.edit(0);
  assert.equal(v.propsOf(v.fields()[0][0]).value, '');
});

test('고치던 중에 다녀오면 그대로 이어지고, 거기서 [취소]해도 빼 둔 줄은 남아요', async (t) => {
  const v = await card(t);
  await v.on(v.all('.my-style-row')[1].querySelector('input'), 'onChange', { target: { checked: false } });
  await v.edit(0);
  await v.type(v.fields()[0][0], '쓰던 글');
  await v.again();
  assert.equal(v.propsOf(v.fields()[0][0]).value, '쓰던 글');
  await v.press('취소');
  assert.deepEqual(v.boxes(), [true, false]);
});

test('빼 둔 줄의 연필을 누르면 그 줄이 다시 들어가 바로 고칠 수 있고, [취소]하면 도로 빠져요', async (t) => {
  const v = await card(t);
  await v.on(v.all('.my-style-row')[1].querySelector('input'), 'onChange', { target: { checked: false } });
  await v.edit(1);
  const first = v.fields()[1][0];
  assert.equal(!!v.propsOf(first).disabled, false);
  assert.equal(first.getAttribute('data-autofocus'), 'true');
  assert.equal(v.doc.activeElement, first);
  await v.press('취소');
  assert.deepEqual(v.boxes(), [true, false]);
});

async function share(t) {
  const v = await mac(t, mods);
  let closed = 0;
  const rooms = [{ id: 3, title: '운영', joined: true, member: true, workspaceId: 1, lastAt: 1, type: 'channel' }];
  const source = { scope: 's', original: '원래 답이에요', initial: '원래 답이에요', turnRef: 't', refs: [] };
  await v.open(mods.Share, { source, rooms, spaces: [{ id: 1, name: '회사' }], server: 'x', userId: 1, onClose: () => { closed += 1; }, onSent() {}, onViewSent() {} });
  return { ...v, closed: () => closed, area: () => v.all('textarea')[0], pickRoom: async () => { await v.on(v.all('.solo-share-rooms')[0].querySelector('button'), 'onClick'); await v.run(() => new Promise((r) => setTimeout(r, 20))); } }; // 보낸 적이 있는지 확인한 뒤에 상자가 떠요
}

test('공유할 곳을 고르기 전에 고친 글을 원래대로 되돌리면 Esc 가 묻지 않고 닫아요', async (t) => {
  const v = await share(t);
  await v.type(v.area(), '고친 답');
  await v.pickRoom();
  assert.equal(v.propsOf(v.area()).value, '고친 답');
  await v.type(v.area(), '원래 답이에요');
  await v.on(v.area(), 'onKeyDown', { key: 'Escape' });
  assert.ok(!v.text().includes(ASK), '묻지 않아요');
  assert.equal(v.closed(), 1);
});

test('공유 글이 고친 채면 Esc 로는 닫히지 않고 [취소]는 먼저 물어요', async (t) => {
  const v = await share(t);
  await v.type(v.area(), '고친 답');
  await v.pickRoom();
  await v.on(v.area(), 'onKeyDown', { key: 'Escape' });
  assert.ok(!v.text().includes(ASK));
  await v.press('취소');
  assert.ok(v.text().includes(ASK));
  assert.equal(v.closed(), 0);
});

// 보낸 글을 고치다가 다른 채널에 다녀와도 고치던 내용이 남아 있는지(S2P-08). 폰은 mobile/test/edit-drafts.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import React from 'react';
import { loadMac, mac } from './support/macScreen.mjs';

const mods = await loadMac({ Message: 'src/components/Message.jsx', activeEditId: 'src/lib/editSession.js#activeEditId', dropRoomEdits: 'src/lib/editDrafts.js#dropRoomEdits', keepEdit: 'src/lib/editDrafts.js#keepEdit', keptEdit: 'src/lib/editDrafts.js#keptEdit', takeEdit: 'src/lib/editDrafts.js#takeEdit', clearEdits: 'src/lib/editDrafts.js#clearEdits' });
const me = { id: 1, name: '나' };
const members = [{ userId: 1, name: '나' }, { userId: 2, name: '하나' }];
const mine = { id: 30, roomId: 7, bodyRev: 1, kind: 'chat', body: '처음 글', authorId: 1, authorName: '나', createdAt: new Date().toISOString(), reactions: [], meta: {} };

async function open(t, { onEdit = async () => {} } = {}) {
  mods.clearEdits();
  const s = await mac(t, mods);
  s.view.requestAnimationFrame ??= (fn) => setTimeout(fn, 0);
  const ctx = { user: me, roomId: 7, members, canPost: true, online: () => true, msgs: () => [], onEdit, onToast() {} };
  const show = async (m = mine, props = {}) => { await s.open(mods.Message, { key: `m${m.id}`, m, ctx, ...props }); await s.settle(); };
  const away = async () => { await s.open(() => null, {}); await s.settle(); };
  const text = () => { const box = s.all('textarea')[0]; return box ? s.propsOf(box).value : null; };
  const type = (value) => s.run(() => s.propsOf(s.all('textarea')[0]).onChange({ target: { value, selectionStart: value.length, selectionEnd: value.length } }));
  return { s, ctx, show, away, text, type };
}

test('고치던 글은 다른 채널에 다녀와도 고치던 그대로 열려 있음', async (t) => {
  const { show, away, text, type } = await open(t);
  await show(mine, { editNow: 1 });
  assert.equal(text(), '처음 글');
  await type('고치던 글');
  await away();
  assert.equal(mods.activeEditId(), null);
  await show();
  assert.equal(text(), '고치던 글');
  assert.equal(mods.activeEditId(), 30, '한 번에 하나만 고치는 규칙도 이어짐');
});

test('방금 보낸 글처럼 줄이 새로 바뀌어 끼워져도(임시 번호 → 글 번호) 고치던 그대로 열려 있음', async (t) => {
  const { show, text, type } = await open(t);
  await show(mine, { key: 'cid-1', editNow: 1 });
  await type('고치던 글');
  await show(mine, { key: 'm30' }); // 한 장면 안에서 헌 줄이 빠지고 새 줄이 들어옴
  assert.equal(text(), '고치던 글');
  assert.equal(mods.activeEditId(), 30);
});

test('같은 글을 채널과 스레드가 함께 그려도 고치기는 한 곳에만 열림', async (t) => {
  const { s, ctx, show, away, type } = await open(t);
  const both = (props) => [0, 1].slice(0, props.n).map((i) => React.createElement(mods.Message, { key: i, m: mine, ctx, editNow: i ? 0 : props.editNow }));
  const boxes = () => s.all('textarea').length;
  await show(mine, { editNow: 1 }); await type('고치던 글'); await away();
  await s.open(both, { n: 2 }); await s.settle();
  assert.equal(boxes(), 1, '함께 열림');
  await away();
  await s.open(both, { n: 1 }); await s.settle(); await s.open(both, { n: 2 }); await s.settle();
  assert.equal(boxes(), 1, '스레드를 나중에 엶');
  await s.open(both, { n: 1 }); await s.settle();
  assert.equal(mods.activeEditId(), 30, '스레드를 닫아도 채널의 고치기는 그대로');
});

test('바꾼 것이 없거나 취소·저장했으면 다시 열리지 않음', async (t) => {
  const saved = [];
  const { s, show, away, text, type } = await open(t, { onEdit: async (m, body) => { saved.push([m.id, body]); } });
  await show(mine, { editNow: 1 });
  await away(); await show();
  assert.equal(text(), null, '바꾼 것이 없음');
  await away(); await show(mine, { editNow: 2 });
  await type('버릴 글'); await s.press('취소');
  await away(); await show();
  assert.equal(text(), null, '취소');
  await away(); await show(mine, { editNow: 3 });
  await type('저장할 글'); await s.press('저장'); await s.settle();
  assert.deepEqual(saved, [[30, '저장할 글']]);
  await away(); await show();
  assert.equal(text(), null, '저장');
});

test('저장하는 동안 다녀오면 다시 열지 않고, 저장하지 못했으면 고치던 글이 남아 있음', async (t) => {
  let fail;
  const { s, show, away, text, type } = await open(t, { onEdit: () => new Promise((_, no) => { fail = no; }) });
  await show(mine, { editNow: 1 });
  await type('보내는 글'); await s.press('저장');
  await away(); await show();
  assert.equal(text(), null);
  await away();
  await s.run(() => fail(new Error('끊김')));
  await show();
  assert.equal(text(), '보내는 글');
});

test('지워진 글·볼 수만 있는 화면에서는 열지 않고, 채널을 나가거나 로그아웃하면 지움', async (t) => {
  const { show, away, text, type } = await open(t);
  const edit = async () => { await away(); await show(mine, { editNow: Math.random() }); await type('고치던 글'); await away(); };
  await edit();
  await show({ ...mine, deleted: true, body: '' });
  assert.equal(text(), null);
  await away(); await show();
  assert.equal(text(), null, '지워진 글은 잊음');
  await away(); await show(mine, { editNow: 9 }); await type('고치던 글');
  await show({ ...mine, deleted: true, body: '' });
  assert.equal(mods.activeEditId(), null, '고치는 사이에 지워지면 다른 글을 고칠 수 있음');
  await edit();
  await show(mine, { ctx: { user: me, roomId: 7, members, canPost: true, viewOnly: true } });
  assert.equal(text(), null, '미리보기');
  await edit(); mods.dropRoomEdits(8); await show();
  assert.equal(text(), '고치던 글', '다른 채널을 나감');
  await edit(); mods.dropRoomEdits(7); await show();
  assert.equal(text(), null, '채널을 나감');
  await edit(); mods.clearEdits(); await show();
  assert.equal(text(), null, '로그아웃');
});

test('저장하는 동안 다른 채널에서 빠져도 저장하지 못한 글은 돌아오고, 그 채널에서 빠졌거나 로그아웃했으면 돌아오지 않음', () => {
  for (const [between, back] of [[() => mods.dropRoomEdits(8), '길게 고친 글'], [() => mods.dropRoomEdits('7'), undefined], [() => mods.clearEdits(), undefined]]) {
    mods.clearEdits();
    mods.keepEdit(30, { roomId: 7, text: '길게 고친 글' });
    const putBack = mods.takeEdit(30);
    between();
    putBack();
    assert.equal(mods.keptEdit(30)?.text, back);
  }
});

test('고치던 사이 다른 기기에서 고친 글이면, [수정]을 다시 눌러도 고치던 때의 판으로 보내 서버가 막게 함', async (t) => {
  const sent = [];
  const { s, ctx, away, type } = await open(t, { onEdit: async (m, body) => { sent.push([m.id, m.bodyRev, body]); } });
  const other = { ...mine, id: 31, body: '다른 글' }, newer = { ...mine, body: '폰에서 고친 글', bodyRev: 2 };
  const List = ({ rows, edit }) => rows.map((m) => React.createElement(mods.Message, { key: m.id, m, ctx, editNow: edit[m.id] || 0 }));
  const draw = async (rows, edit = {}) => { await s.open(List, { rows, edit }); await s.settle(); };
  await draw([mine], { 30: 1 }); await type('고치던 글');
  await away();
  await draw([other], { 31: 1 }); await type('다른 글을 고침'); // 돌아왔을 때 앞의 글은 아직 불러온 쪽에 없음
  await draw([newer, other], { 31: 1 });
  await s.press('취소'); await s.settle();
  await draw([newer, other], { 30: 2, 31: 1 });
  assert.equal(s.propsOf(s.all('textarea')[0]).value, '고치던 글');
  await s.press('저장'); await s.settle();
  assert.deepEqual(sent, [[30, 1, '고치던 글']]);
  await draw([{ ...newer, body: '또 고친 글', bodyRev: 3 }], { 30: 3 });
  assert.equal(s.propsOf(s.all('textarea')[0]).value, '또 고친 글', '남은 것이 없으면 지금 글');
});

test('글 고치기 칸의 사람 목록: 포커스가 잠깐 나갔다 돌아오면 지금 글과 커서로 다시 정함', async (t) => {
  const { s, show } = await open(t);
  await show(mine, { editNow: 1 });
  const box = s.all('textarea')[0], opened = () => s.propsOf(s.all('textarea')[0])['aria-expanded'];
  box.setSelectionRange = (a, b) => { box.selectionStart = a; box.selectionEnd = b; };
  const focus = () => s.run(() => s.propsOf(box).onFocus({ target: box, currentTarget: box }));
  await focus();
  box.value = '@하 안녕'; box.setSelectionRange(2, 2);
  await s.run(() => s.propsOf(box).onChange({ target: box }));
  assert.equal(opened(), true);
  await s.on(box, 'onBlur'); await focus();
  assert.equal(opened(), true, '그대로면 남음');
  await s.on(box, 'onBlur'); box.setSelectionRange(5, 5); await focus();
  assert.equal(opened(), false, '커서가 이름 밖');
});

test('채널을 나갈 때와 로그아웃할 때 지우는 곳', () => {
  const src = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(src, /const forgetRoom = \(roomId\) => \{[\s\S]{0,900}?dropRoomEdits\(roomId\);/);
  assert.match(src, /const resetSession = useCallback\([\s\S]{0,1800}?clearEdits\(\);/);
});

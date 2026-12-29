// 폰 입력칸의 @ 목록: 목록이 뜬 채 보내면 비운 입력칸에 남지 않아요(Mac 은 app/test/mentionButton.test.mjs, S2P-06)
import test from 'node:test';
import assert from 'node:assert/strict';
import { load, phone, quietRoom } from './support/screen.mjs';

const noop = () => {};
const { default: Composer } = await load('ui/Composer.jsx');
const { roomDraft } = await load('ui/roomDraft.js');
let roomId = 9100;

for (const [where, thread] of [['채널', null], ['스레드', 3]]) {
  test(`사람 목록이 뜬 채, 한글을 조합하던 중에 [보내기]를 눌러도 목록이 닫히고 다시 뜨지 않아요(${where})`, async (t) => {
    const s = await phone(t), room = quietRoom({ epoch: 1, user: { id: 1 } }), draft = roomDraft(room, 1, roomId += 1), sent = [];
    const members = [{ userId: 1, name: '나' }, { userId: 2, name: '하나' }, { userId: 3, name: '두리' }];
    const onPost = () => { sent.push(draft.snapshot().text); draft.edit({ text: '' }); };
    await s.open(Composer, { room, roomId, thread, draft, members, me: { id: 1 }, onPost, onSend: noop, onOpenFile: noop, toast: noop });
    await s.settle();
    const box = s.all('textarea')[0], list = () => s.all('[role="listbox"]').map((x) => x.textContent).join();
    const type = async (value, native = {}) => { box.value = value; box.selectionStart = box.selectionEnd = value.length; await s.run(() => s.propsOf(box).onChange({ target: box, currentTarget: box, nativeEvent: native })); await s.settle(); };
    await type('안녕 @ㅎ', { isComposing: true });
    await type('안녕 @하', { isComposing: true });
    assert.match(list(), /하나/);
    await s.on('.composer-send', 'onClick'); await s.settle(); // 단추를 눌러도 포커스는 입력칸에 남아요
    assert.deepEqual(sent, ['안녕 @하']);
    assert.deepEqual([box.value, list()], ['', '']);
    box.selectionStart = box.selectionEnd = 0;
    await s.run(() => s.propsOf(box).onChange({ target: box, currentTarget: box, nativeEvent: {} })); // 끊긴 조합이 남긴 늦은 입력
    await s.on(box, 'onSelect'); await s.on(box, 'onBlur'); await s.on(box, 'onFocus'); await s.settle();
    assert.deepEqual([box.value, list()], ['', '']);
    await type('@두');
    assert.match(list(), /두리/);
  });
}

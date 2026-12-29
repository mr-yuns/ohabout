// 입력칸의 [멘션] 단추를 짧게 눌러도 사람 목록이 남아 있는지(S2P-06). 입력칸이 포커스를 잃을 때 목록을 닫는 규칙은 lib/timers.js useBlurClose.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadMac, mac } from './support/macScreen.mjs';

const mods = await loadMac({ Composer: 'src/components/Composer.jsx' });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const user = { id: 1, name: '나' };
const members = [{ userId: 1, name: '나' }, { userId: 2, name: '하나' }, { userId: 3, name: '두리' }];

async function open(t, props = {}) {
  const s = await mac(t, mods), sent = [];
  const had = globalThis.localStorage;
  globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  t.after(() => { globalThis.localStorage = had; });
  await s.open(mods.Composer, { roomId: 7, draftKey: null, user, members, connected: true, onSend: async (body) => { sent.push(body); return {}; }, onToast() {}, focusOnOpen: false, ...props });
  const input = s.all('textarea')[0];
  const { focus } = input;
  input.selectionStart = 0; input.selectionEnd = 0;
  input.setSelectionRange = (a, b) => { input.selectionStart = a; input.selectionEnd = b; };
  input.focus = () => { focus?.call(input); s.propsOf(input).onFocus?.({ target: input, currentTarget: input }); }; // 작은 문서의 focus 는 사건을 보내지 않아요
  const type = async (value, at = value.length, native = {}) => {
    input.value = value; input.selectionStart = input.selectionEnd = at;
    await s.run(() => s.propsOf(input).onChange({ target: input, currentTarget: input, nativeEvent: native }));
    await s.settle();
  };
  const key = async (more) => { await s.run(() => s.propsOf(input).onKeyDown({ key: 'Enter', nativeEvent: {}, preventDefault() {}, stopPropagation() {}, target: input, currentTarget: input, ...more })); await s.settle(); };
  return { s, input, sent, type, key, list: () => s.all('[role="listbox"]').map((x) => x.textContent).join() };
}

test('입력칸에 커서를 둔 채 [멘션]을 짧게 누르면 "@"와 함께 사람 목록이 뜨고, 그대로 남아 있음', async (t) => {
  const { s, list } = await open(t);
  await s.on('textarea', 'onBlur'); // 단추를 누르는 순간 입력칸이 포커스를 잃어요
  await s.press('멘션');
  await s.run(() => wait(20));
  assert.match(list(), /하나/);
  await s.run(() => wait(160)); // 먼저 걸어 둔 닫기(120ms)가 지나도
  assert.match(list(), /하나/);
});

test('다른 곳을 누르면 전처럼 목록이 닫힘', async (t) => {
  const { s, list } = await open(t);
  await s.press('멘션');
  await s.run(() => wait(20));
  assert.match(list(), /하나/);
  await s.on('textarea', 'onBlur');
  await s.run(() => wait(160));
  assert.equal(list(), '');
});

for (const [where, props] of [['채널', {}], ['스레드', { threadId: 3 }]]) {
  test(`사람 목록이 뜬 채 [보내기]를 누르면 비운 입력칸에 목록이 남지 않고, 그대로 누른 Enter 가 사람을 넣지 않음(${where})`, async (t) => {
    const { s, input, sent, type, key, list } = await open(t, props);
    await type('안녕 @하');
    assert.match(list(), /하나/);
    await s.on('textarea', 'onBlur');
    await s.press('보내기'); await s.settle();
    assert.equal(sent.length, 1);
    assert.equal(list(), '', '보낸 바로 뒤');
    await s.run(() => wait(200));
    assert.equal(list(), '');
    await key();
    assert.equal(input.value, '');
    assert.equal(sent.length, 1);
  });
}

test('한글을 조합하던 중에 [보내기]를 눌러도 같음: 조합을 끝내는 입력이 먼저 와서 목록이 다시 뜬 채 보냄', async (t) => {
  const { s, input, sent, type, key, list } = await open(t);
  await type('@ㅎ', 2, { isComposing: true });
  await type('@하', 2, { isComposing: true });
  assert.match(list(), /하나/);
  await key({ nativeEvent: { isComposing: true }, keyCode: 229 });
  assert.equal(sent.length, 0, '조합을 끝내는 Enter 는 보내기도 고르기도 아님');
  await type('@하나', 3, { isComposing: false }); // 단추를 누르는 순간 조합이 끝남(compositionend 와 함께 오는 입력)
  await s.on('textarea', 'onBlur');
  await s.press('보내기'); await s.settle();
  assert.deepEqual(sent.map((x) => x.mentions), [[2]]);
  await s.run(() => wait(200));
  assert.deepEqual([list(), input.value], ['', '']);
});

test('"/명령" 목록이 뜬 채 보내도 남지 않고, Esc 로 닫고 보낸 뒤 새로 친 "/" 에는 다시 뜸', async (t) => {
  const { s, sent, type, key, list } = await open(t);
  await type('/질');
  assert.notEqual(list(), '');
  await s.on('textarea', 'onBlur');
  await s.press('보내기'); await s.settle();
  await s.run(() => wait(200));
  assert.equal(list(), '');
  await type('/질'); await key({ key: 'Escape' });
  assert.equal(list(), '');
  await s.press('보내기'); await s.settle();
  assert.equal(sent.length, 2);
  await type('/질');
  assert.notEqual(list(), '');
});

test('보내지 못해 글이 돌아와도 목록은 닫혀 있고, 이어서 치면 다시 뜸', async (t) => {
  const { s, input, type, list } = await open(t, { onSend: async () => { throw new Error('끊김'); } });
  await type('안녕 @하');
  await s.on('textarea', 'onBlur');
  await s.press('보내기'); await s.settle(); await s.run(() => wait(200));
  assert.deepEqual([input.value, list()], ['안녕 @하', '']);
  await type('안녕 @하나');
  assert.match(list(), /하나/);
});

test('목록이 떠 있을 때 포커스가 잠깐 나갔다 돌아오면 지금 글과 커서로 다시 정하고, 이미 닫혔거나 Esc 로 닫은 목록은 열지 않음', async (t) => {
  const { s, input, type, key, list } = await open(t);
  await type('@하 안녕', 2);
  assert.match(list(), /하나/);
  await s.on('textarea', 'onBlur');
  input.setSelectionRange(5, 5); // 커서가 이름 밖으로
  await s.run(() => input.focus());
  assert.equal(list(), '', '커서가 이름 밖');
  await type('@하');
  await s.on('textarea', 'onBlur'); await s.run(() => input.focus()); await s.run(() => wait(160));
  assert.match(list(), /하나/, '그대로면 남음');
  await key({ key: 'Escape' });
  await s.on('textarea', 'onBlur'); await s.run(() => input.focus());
  assert.equal(list(), '', 'Esc 로 닫음');
  await type('@하');
  await s.on('textarea', 'onBlur'); await s.run(() => wait(200)); await s.run(() => input.focus()); await s.run(() => wait(160));
  assert.equal(list(), '', '다른 앱에 다녀옴');
});

test('글 고치기 칸과 에이전트 입력칸도 같은 규칙을 씀', () => {
  for (const f of ['Composer', 'Message', 'AiChat']) {
    const src = fs.readFileSync(new URL(`../src/components/${f}.jsx`, import.meta.url), 'utf8');
    assert.match(src, /useBlurClose\(/, f);
    assert.doesNotMatch(src, /onBlur=\{[^\n]*(?:setMention|picker\.close)/, f);
  }
});

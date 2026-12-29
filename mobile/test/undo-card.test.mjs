// 바뀐 파일 카드의 [되돌리기](폰): 한 번 누르면 되돌릴 수와 그대로 남는 줄을 말하고, 옛 Mac 이면 한 번 더 누르라고만 말해요. Mac 화면은 app/test/undoCount.test.mjs
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createServer } from 'vite';
import { mountMini } from '../../app/test/support/miniDom.mjs';

const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { ChangedCard, UndoContext } = await server.ssrLoadModule('/src/ui/Review.jsx');
const h = React.createElement;
const part = (file, path) => ({ id: path, kind: 'diff', file, path, added: 1, removed: 0, status: 'done' });
// a/index.js 는 도구가, b/index.js·lock.json 은 명령이 바꿈
const ROW = { id: 'a1', parts: [part('index.js', 'a/index.js')], changed: 3, changedNames: ['index.js', 'index.js', 'lock.json'], changedAt: [{ path: 'a/index.js' }, { path: 'b/index.js' }, null] };

async function open(t, undo, row = ROW) {
  const m = await mountMini(t, act);
  const ran = [];
  const draw = (u, busy = false) => m.render(h(UndoContext.Provider, { value: { busy, run: async (id) => { ran.push(id); } } }, h(ChangedCard, { e: { ...row, undo: u } })));
  await draw(undo);
  const tags = (tag) => m.container.querySelectorAll(tag);
  const button = () => tags('button').find((b) => String(b.className || b.getAttribute?.('class')).includes('link-btn'));
  // times: 0.4초(BUSY_MIN_MS) 안에 이어 누른 수. 처리가 끝날 때(그 시간이 지날 때)까지 기다려요
  const press = async (times = 1) => { const b = button(); await act(async () => { await Promise.all(Array.from({ length: times }, () => b[Object.keys(b).find((k) => k.startsWith('__reactProps'))].onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: b }))); }); };
  return { ran, draw, button, press, text: () => m.container.textContent, lines: () => tags('li').map((x) => x.textContent), status: () => tags('span').filter((x) => x.getAttribute('role') === 'status').map((x) => x.textContent).join('') };
}

test('한 번 누르면 "파일 1개 되돌리기"와, 같은 이름이라도 명령이 바꾼 쪽에만 "그대로 남음". 한 번 더 누르면 되돌리고, 뒤에도 남은 줄을 표시', async (t) => {
  const c = await open(t, { n: 1, kept: [1, 2] });
  assert.equal(c.button().textContent, '되돌리기');
  assert.ok(!c.lines().join().includes('그대로 남음'));
  await c.press(3);
  assert.deepEqual(c.ran, [], '글이 바뀌자마자 이어 누른 것은 받지 않음');
  assert.equal(c.button().textContent, '파일 1개 되돌리기');
  assert.deepEqual(c.lines().map((x) => x.includes('그대로 남음')), [false, true, true]);
  assert.equal(c.status(), '파일 1개 되돌리기. 그대로 남음: index.js, lock.json');
  await c.press();
  assert.deepEqual(c.ran, ['a1']);
  await c.draw({ n: 1, kept: [1, 2], done: true });
  assert.equal(c.button(), undefined);
  assert.deepEqual(c.lines().map((x) => x.includes('그대로 남음')), [false, true, true]);
});

test('옛 Mac(kept 없음)이면 수 대신 한 번 더 누르라고 말함', async (t) => {
  const c = await open(t, { n: 2, skipped: 1 });
  await c.press();
  assert.equal(c.button().textContent, '한 번 더 누르면 되돌려요');
  assert.ok(!c.lines().join().includes('그대로 남음'));
  await c.press();
  assert.deepEqual(c.ran, ['a1']);
});

test('지금은 충돌하는 기록(unsure)이면 첫 누름에 바로 까닭. 되돌리지 않고, 또 누르면 그때 해 봄', async (t) => {
  const c = await open(t, { n: 2, kept: [], unsure: true });
  await c.press();
  assert.equal(c.button().textContent, '되돌리기');
  assert.match(c.text(), /그 뒤에 다른 수정이 있어 파일을 되돌리지 않았어요\./);
  assert.deepEqual(c.ran, []);
  await c.press();
  assert.deepEqual(c.ran, ['a1']);
});

test('고치기 전 내용을 확인하지 못한 기록(unknown)이면 첫 누름부터 그 까닭. 다른 수정이 있었다고 하지 않음', async (t) => {
  const c = await open(t, { n: 1, kept: [], unsure: true, unknown: 'index.js' });
  await c.press();
  assert.match(c.text(), /‘index\.js’ 파일에서 에이전트가 편집한 부분만 가려낼 수 없어 되돌리지 않았어요\./);
  assert.ok(!c.text().includes('다른 수정이 있어'));
  assert.deepEqual(c.ran, []);
});

test('한 번 누른 채 다음 답이 시작되면 풀림', async (t) => {
  const undo = { n: 1, kept: [1, 2] };
  const c = await open(t, undo);
  await c.press();
  await c.draw(undo, true);
  await c.draw(undo);
  assert.equal(c.button().textContent, '되돌리기');
  assert.deepEqual(c.ran, []);
});

test('Mac 이 한 줄로 합친 파일(이름을 바꾼 뒤 또 고침)과 처음과 같아진 파일은 폰에서도 같음', async (t) => {
  const c = await open(t, { n: 1, kept: [] }, { id: 'a1', parts: [{ ...part('b.js', 'b.js'), row: 'c.js' }, part('c.js', 'c.js'), { ...part('t.js', 't.js'), same: true }], changed: 1, changedNames: ['c.js'], changedAt: [{ path: 'c.js' }] });
  assert.equal(c.lines().length, 1);
  assert.match(c.lines()[0], /^c\.js/);
});

test('남는 파일이 접힌 줄에 있으면 누를 때 펼침', async (t) => {
  const names = Array.from({ length: 12 }, (_, i) => `f${i}.js`);
  const c = await open(t, { n: 11, kept: [11] }, { id: 'a1', parts: [], changed: 12, changedNames: names });
  assert.equal(c.lines().length, 8);
  await c.press();
  assert.equal(c.lines().length, 12);
  assert.ok(c.lines()[11].includes('그대로 남음'));
});

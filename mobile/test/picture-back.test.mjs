// 받지 못한 채팅 사진(검토 6번): 끊긴 동안에는 ↻ 를 보이지 않고 눌러도 읽지 않으며, 다시 붙으면 보이는 사진만 스스로 한 번 받아요. 볼 수 없는 사진에는 다시 하기를 붙이지 않아요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createServer } from 'vite';
import { mountMini } from '../../app/test/support/miniDom.mjs';

const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { default: Message } = await server.ssrLoadModule('/src/ui/Message.jsx');
const { noteConn, resetFails } = await server.ssrLoadModule('/@fs' + new URL('../../app/src/lib/appNotice.js', import.meta.url).pathname);
const h = React.createElement;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]);

async function open(t, answer) {
  resetFails();
  const m = await mountMini(t, act);
  globalThis.requestAnimationFrame ||= () => 0;
  globalThis.cancelAnimationFrame ||= () => {};
  const spots = []; // 보일 때를 시험이 정해요
  const before = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class { constructor(fn) { this.fn = fn; this.on = true; spots.push(this); } observe() {} disconnect() { this.on = false; } };
  t.mock.method(Math, 'random', () => 0);
  t.after(() => { globalThis.IntersectionObserver = before; resetFails(); });
  const net = { answer, reads: 0 };
  const room = { userId: 1, on() {}, off() {}, downloadFile: async () => { net.reads += 1; return net.answer(); } };
  const m1 = { id: 5, kind: 'chat', authorId: 2, authorName: '김동료', body: '', createdAt: '2026-12-01T01:00:00Z', reactions: [], meta: { files: [{ id: `p${Math.random()}${t.name}`, name: '사진.png', mime: 'image/png', size: 16 }] } };
  await m.render(h('div', null, h(Message, { m: m1, room, roomId: 8, me: { id: 1 }, names: [], byId: new Map(), people: new Map(), onFile() { net.opened = true; } })));
  const seen = () => act(async () => { for (const s of [...spots]) if (s.on) s.fn([{ isIntersecting: true }]); await new Promise((r) => setTimeout(r, 40)); });
  const box = () => m.container.querySelector('.image-preview');
  const press = () => act(async () => { const el = box(); el[Object.keys(el).find((k) => k.startsWith('__reactProps'))].onClick({ stopPropagation() {}, preventDefault() {}, currentTarget: el }); await new Promise((r) => setTimeout(r, 20)); });
  return { net, seen, box, press, disc: () => m.container.querySelector('.picture-retry-disc'), close: () => m.render(null) };
}

test('끊긴 동안 ↻ 없음·눌러도 읽지 않음, 다시 붙으면 보일 때 스스로 한 번', async (t) => {
  const page = await open(t, () => { throw new Error('fetch failed'); });
  await page.seen();
  assert.equal(page.net.reads, 1);
  assert.ok(page.disc(), '받지 못하면 그림 자리에 ↻');
  await act(async () => { noteConn(false); });
  assert.ok(!page.disc());
  await page.press();
  assert.equal(page.net.reads, 1);
  assert.ok(!page.net.opened, '빈 보기 화면을 열지도 않음');
  page.net.answer = () => ({ bytes: PNG });
  await act(async () => { noteConn(true); });
  assert.equal(page.net.reads, 1, '보이지 않는 사진은 읽지 않음');
  await page.seen();
  await act(async () => { await new Promise((r) => setTimeout(r, 700)); });
  assert.equal(page.net.reads, 2);
  assert.ok(page.box().querySelector('img') && !page.disc());
  await page.close();
});

test('볼 수 없는(권한 없음·지워진) 사진: ↻ 를 붙이지 않고 다시 붙어도 읽지 않음', async (t) => {
  const page = await open(t, () => { throw Object.assign(new Error('Not found'), { status: 404, code: 'no_message' }); });
  await page.seen();
  assert.ok(!page.disc());
  await act(async () => { noteConn(false); });
  await act(async () => { noteConn(true); });
  await page.seen();
  assert.equal(page.net.reads, 1);
  await page.close();
});

// 폰도 화면에 두는 글 수에 한도를 둬요(Mac 과 같은 480개, S2P-22). 진짜 채널 화면을 그리고, 글마다 높이 100 으로 흉내 내요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './support/screen.mjs';
import { VIEW, openRoom as open, up } from './support/roomWorld.mjs';

const { cutWindow, WINDOW } = await load('ui/roomWindow.js');
const inOrder = (ids) => ids.every((id, i) => !i || id === ids[i - 1] + 1);

test('위로 끝까지 넘겨도 화면의 글은 480개까지, 보던 글은 그 자리', async (t) => {
  const p = await open(t);
  assert.equal(p.n(), 40);
  for (let i = 0; i < 60 && p.ids()[0] > 1; i += 1) {
    const before = p.ids()[0];
    p.hand(); p.el.scrollTop = 40;
    const was = p.at();
    await p.scroll(40);
    assert.ok(p.ids()[0] < before);
    assert.equal(p.at(), was, `${before} 앞을 붙임`);
    assert.ok(p.n() <= WINDOW, `${p.n()}`);
    assert.ok(inOrder(p.ids()));
  }
  assert.equal(p.ids()[0], 1);
  assert.equal(p.n(), WINDOW);
});

test('다시 내려오면 이어 받고, 위쪽은 멈춘 뒤에만 덜어 내요', async (t) => {
  const p = await open(t);
  await up(p, 1);
  await p.touch(1);
  for (let i = 0; i < 30; i += 1) await p.scroll(1e9);
  assert.equal(p.ids()[0], 1, '손가락으로 넘기는 동안 위쪽은 그대로');
  assert.ok(p.n() > WINDOW && p.n() <= WINDOW + 280, `덜어 내기 전에는 끝없이 쌓지 않음 ${p.n()}`);
  await p.rest(260);
  assert.equal(p.ids()[0], 1, '대고 있으면 멈춰 있어도 그대로');
  await p.scroll(p.el.scrollTop - 1000); // 끝에서 떨어진 곳
  const was = p.at();
  await p.touch(0);
  await p.rest(260);
  assert.equal(p.n(), WINDOW, '손을 떼고 멈추면');
  assert.equal(p.at(), was, '보던 글은 그 자리');
  for (let i = 0; i < 60 && p.ids().at(-1) < 1500; i += 1) { await p.scroll(1e9); if (p.n() > WINDOW + 200) await p.rest(260); }
  assert.equal(p.ids().at(-1), 1500);
  assert.ok(inOrder(p.ids()), '빠지거나 겹친 글 없음');
  assert.equal(p.s.all('.history-latest').length, 0);
  await p.scroll(1e9);
  await p.come(1501);
  assert.equal(p.ids().at(-1), 1501, '다시 새 글이 바로 붙음');
  assert.equal(p.el.scrollTop, p.el.scrollHeight - VIEW, '맨 아래를 따라감');
});

test('덜어 낸 동안 새 글이 오면 단추에 수가 뜨고, 누르면 최신 글의 맨 아래로', async (t) => {
  const p = await open(t);
  await up(p, 600);
  assert.ok(p.ids().at(-1) < 1500);
  assert.ok(p.bottomButton(), '맨 아래 단추가 그대로');
  const was = p.at();
  await p.come(1501); await p.come(1502);
  assert.equal(p.at(), was);
  assert.match(p.bottomButton().textContent, /2/);
  // 최신 쪽을 받는 사이에 온 글도 빠지지 않아요
  p.server.hold = true;
  await p.s.on('.to-bottom', 'onClick');
  await p.come(1503);
  p.server.hold = false; await p.letAll();
  assert.deepEqual(p.ids().slice(-3), [1501, 1502, 1503]);
  assert.equal(p.el.scrollTop, p.el.scrollHeight - VIEW);
  assert.ok(!p.bottomButton(), "단추가 사라짐");
});

test('맨 아래를 보며 오래 켜 두어도 쌓이지 않아요', async (t) => {
  const p = await open(t);
  await up(p, 1100);
  await p.scroll(1e9);
  const had = p.n();
  assert.ok(had >= 400 && p.ids().at(-1) === 1500);
  for (let id = 1501; id <= 1500 + WINDOW + 90 - had; id += 1) await p.come(id);
  assert.equal(p.n(), WINDOW + 90, '글이 올 때마다 덜어 내지는 않음');

  await p.rest(260);
  assert.ok(p.n() <= WINDOW + 80, `${p.n()}`);
  assert.equal(p.ids().at(-1), 1500 + WINDOW + 90 - had);
  assert.equal(p.el.scrollTop, p.el.scrollHeight - VIEW);
});

test('덜어 낼 자리: 보이는 글과 둘레는 늘 남기고, 먼 쪽을 덜어 내요', () => {
  const list = Array.from({ length: 700 }, (_, i) => ({ id: i + 1 }));
  assert.equal(cutWindow(list.slice(0, 480), { first: 1, last: 5 }), null);
  assert.deepEqual(cutWindow(list, { first: 1, last: 5 }), { from: 0, to: 480 });
  assert.deepEqual(cutWindow(list, { first: 690, last: 700 }), { from: 220, to: 700 });
  assert.equal(cutWindow(list, { first: 690, last: 700 }, { only: 'end' }), null);
  assert.deepEqual(cutWindow(list, { first: 5, last: 600 }), { from: 0, to: 640 }, '여럿이 한 줄로 접혀 한 화면에 많이 걸침');
  assert.equal(cutWindow(list, { first: 690, last: 0 }).to, 700, '보내는 중인 글이 끝에 보임');
});

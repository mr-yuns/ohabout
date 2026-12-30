// 쉴 때 한 줄 입력창(ui/composerRest.js useRest): 글 칸에 초점이 가면 펼치고, 밖으로 나가면 접고, 쓰던 것이 있으면 접지 않아요.
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { load, phone } from './support/screen.mjs';

const { useRest } = await load('ui/composerRest.js');

function Box({ full = false }) {
  const { card, rest } = useRest(full);
  return React.createElement('div', { ref: card, className: `composer-card${rest ? ' rest' : ''}` }, React.createElement('textarea'), React.createElement('button', { type: 'button' }, '붙이기'));
}

async function world(t) {
  const s = await phone(t);
  let sheet = null;
  const find = s.doc.querySelector;
  s.doc.querySelector = (sel) => (sel === '.sheet-back:not(.closing, .covered)' ? sheet : find(sel));
  await s.open(Box, {});
  const card = () => s.all('.composer-card')[0];
  const fire = (type, target) => s.run(() => { for (const fn of card().listeners[type] || []) fn({ target }); });
  const wait = (ms) => s.run(() => new Promise((r) => { setTimeout(r, ms); }));
  return {
    s, wait, fire,
    rest: () => card().getAttribute('class').includes('rest'),
    field: () => s.all('textarea')[0],
    focus: async (el) => { s.doc.activeElement = el; await fire('focusin', el); },
    leave: async () => { s.doc.activeElement = s.doc.body; await fire('focusout', s.all('textarea')[0]); },
    sheet: (v) => { sheet = v; },
  };
}

test('쉬면 한 줄, 글 칸에 초점이 가면 펼치고 밖으로 나가면 다시 한 줄', async (t) => {
  const v = await world(t);
  assert.equal(v.rest(), true);
  await v.focus(v.s.all('button')[0]);
  assert.equal(v.rest(), true, '단추의 초점으로는 펼치지 않아요');
  await v.focus(v.field());
  assert.equal(v.rest(), false);
  await v.leave(); await v.wait(10);
  assert.equal(v.rest(), true);
});

test('칸 안의 단추를 누르느라 초점이 잠깐 빠지면 바로 접지 않고, 고르는 시트가 열려 있는 동안에도 펼쳐 둬요', async (t) => {
  const v = await world(t);
  await v.focus(v.field());
  await v.fire('pointerdown', v.s.all('button')[0]);
  await v.leave(); await v.wait(50);
  assert.equal(v.rest(), false, '누른 직후');
  v.sheet({});
  await v.wait(600);
  assert.equal(v.rest(), false, '시트가 열려 있는 동안');
  v.sheet(null);
  await v.wait(350);
  assert.equal(v.rest(), true);
});

test('쓰던 글·붙인 파일·답장이 있으면(full) 초점이 없어도 접지 않아요', async (t) => {
  const v = await world(t);
  await v.s.open(Box, { full: true });
  assert.equal(v.rest(), false);
  await v.focus(v.field()); await v.leave(); await v.wait(10);
  assert.equal(v.rest(), false);
  await v.s.open(Box, { full: false });
  assert.equal(v.rest(), true);
});

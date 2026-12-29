// 시트를 닫는 동안(S5P-40): 부른 쪽이 닫으면서 내용을 비우거나 시트째 없애도 빈 띠가 아니라 보이던 모습 그대로 내려가요.
import test from 'node:test';
import assert from 'node:assert/strict';
import React, { useEffect, useState } from 'react';
import { load, loadApp, phone } from './support/screen.mjs';

const h = React.createElement;
const noop = () => {};
const LEAVE = 900; // 닫히는 시간(이 파일에서만 길게): 바쁜 기계에서도 닫히는 중간을 볼 수 있게
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** 화면 하나. 시트의 키는 그 안에 보이는 단추 수로 흉내 내요 */
async function stage(t) {
  const parts = await load('ui/parts.jsx');
  const s = await phone(t);
  globalThis.getComputedStyle = () => ({ getPropertyValue: (k) => (k.startsWith('--dur') ? `${LEAVE}ms` : k.startsWith('--ease') ? 'linear' : '') });
  const backs = (sel = '') => s.all(`.sheet-back${sel}`);
  const look = (back = backs().at(-1)) => {
    const panel = back.querySelector('.sheet');
    const buttons = panel.querySelectorAll('button').map((b) => b.textContent || b.getAttribute('aria-label'));
    return { title: panel.querySelector('.sheet-title')?.textContent, name: panel.getAttribute('aria-label'), shape: panel.className, buttons, text: panel.textContent, high: 60 + 44 * buttons.length };
  };
  return { s, parts, backs, look, over: async () => { for (let i = 0; i < 40 && backs().length; i += 1) await s.run(() => wait(100)); } }; // 다 내려가 지워질 때까지(넉넉히 4초)
}
/** 작은 문서에는 베끼기가 없어 여기서만 더해요. more: 베낀 요소에만 씌울 것 */
function copies(s, more = {}) {
  const { createElement } = s.doc;
  s.doc.createElement = (tag) => Object.assign(createElement(tag), {
    cloneNode() { const c = Object.assign(s.doc.createElement(tag), more); Object.assign(c.attrs, this.attrs); for (const x of this.childNodes) c.appendChild(x.nodeType === 1 ? x.cloneNode() : s.doc.createTextNode(x.textContent)); return c; },
    after(x) { this.parentNode.insertBefore(x, this.nextSibling); },
  });
  s.doc.createElementNS = (_ns, tag) => s.doc.createElement(tag);
}
const shut = (back) => back.className.includes('closing') && back.querySelector('.sheet').hasAttribute('inert');

test('여는 값이 곧 내용인 메뉴: 닫는 첫 장면의 제목·줄·아래 단추·키가 그대로이고, 누를 수 없고, 다 내려가면 지워져요', async (t) => {
  const { s, parts, backs, look, over } = await stage(t);
  const Page = ({ menu, n = 0 }) => h(parts.Sheet, { open: !!menu, onClose: noop, title: menu ? menu.title : '', full: !!menu?.big, titleEnd: menu ? h('i', null, '끝') : null },
    menu ? h(React.Fragment, null, menu.rows.map((x) => h(parts.SheetAction, { key: x, onClick: noop }, `${x}${n || ''}`)), h(parts.SheetFooter, null, h('button', { type: 'button' }, '저장'))) : null);
  await s.open(Page, { menu: { title: '배포 준비', rows: ['알림 끄기', '보관', '채널 나가기'], big: true } });
  const before = look();
  assert.deepEqual([before.title, before.buttons.length], ['배포 준비', 5]);
  await s.open(Page, { menu: null });
  assert.equal(backs().length, 1);
  assert.deepEqual(look(), before);
  assert.ok(shut(backs()[0]), '보이기만 하고 누르거나 읽히지 않음');
  await s.open(Page, { menu: null, n: 2 });
  assert.deepEqual(look(), before, '닫히는 동안 부른 쪽이 다시 그려도 그대로');
  await over();
  assert.equal(backs().length, 0);
});

test('닫히는 중에 다른 메뉴로 열면 앞 내용·적던 글·굴린 자리가 비치지 않고, 다 닫힌 뒤에는 남는 일이 없어요', async (t) => {
  const { s, parts, backs, look, over } = await stage(t);
  const living = new Set();
  const Body = ({ id }) => { const [first] = useState(id); useEffect(() => { living.add(first); return () => living.delete(first); }, [first]); return h('p', null, `처음 ${first} 지금 ${id}`); };
  const Page = ({ row }) => h(parts.Sheet, { open: !!row, onClose: noop, title: row || '' }, row ? h(Body, { id: row }) : null);
  await s.open(Page, { row: '가' });
  const items = backs()[0].querySelector('.sheet-items');
  await s.open(Page, { row: null });
  assert.match(look().text, /처음 가 지금 가/);
  await s.open(Page, { row: '나' });
  assert.match(look().text, /처음 나 지금 나/);
  assert.doesNotMatch(look().text, /가/);
  assert.notEqual(backs()[0].querySelector('.sheet-items'), items, '굴리던 칸도 새로');
  assert.deepEqual([backs().length, shut(backs()[0]), [...living]], [1, false, ['나']]);
  await s.open(Page, { row: null });
  await over();
  assert.deepEqual([backs().length, [...living]], [0, []]);
});

test('시트 안에서 연 시트는 바깥 시트와 함께 닫혀요(그대로 남긴 내용 때문에 혼자 열려 있지 않게)', async (t) => {
  const { s, parts, backs, over } = await stage(t);
  const Page = ({ on }) => h(parts.Sheet, { open: on, onClose: noop, title: '바깥' }, on ? h(parts.Sheet, { open: true, onClose: noop, title: '안' }, h('p', null, '글')) : null);
  await s.open(Page, { on: true });
  assert.equal(backs().length, 2);
  await s.open(Page, { on: false });
  assert.ok(backs().length === 2 && backs().every(shut), backs().map((b) => b.className).join(' | '));
  await over();
  assert.equal(backs().length, 0);
});

test('쓰던 글이 있어 묻는 줄에서 [닫기]: 묻는 줄째 내려가고, 접어 둔 칸이 다시 펼쳐지지 않아요', async (t) => {
  const { s, parts, backs, look } = await stage(t);
  let closes = 0;
  const Page = () => { const [on, setOn] = useState(true); return h(parts.Sheet, { open: on, dirty: true, onClose: () => { closes += 1; setOn(false); }, title: '신고' }, h('textarea', null)); };
  await s.open(Page, {});
  await s.run(() => s.propsOf(s.all('[data-close]')[0]).onClick());
  const before = look();
  assert.equal(s.all('.sheet-ask').length, 1);
  await s.run(() => s.propsOf(s.all('.sheet-ask')[0].querySelectorAll('button')[1]).onClick());
  assert.ok(shut(backs()[0]));
  assert.deepEqual(look(), before);
  assert.ok(s.propsOf(backs()[0].querySelector('.sheet-items')).hidden);
  // 닫히는 중에 이어 누른 손가락은 뒤 배경에 닿아요: 다시 닫거나 묻지 않음
  const back = backs()[0]; const at = { target: back, currentTarget: back };
  await s.run(() => { s.propsOf(back).onPointerDown(at); s.propsOf(back).onClick(at); });
  assert.deepEqual([closes, look()], [1, before]);
});

test('닫히는 시트의 글 칸에 초점(키보드)이 남지 않아요', async (t) => {
  const { s, parts } = await stage(t);
  const Page = ({ row }) => h(parts.Sheet, { open: !!row, onClose: noop, title: '이름 바꾸기' }, row ? h('input', { id: 'name', defaultValue: row }) : null);
  await s.open(Page, { row: '가' });
  const field = s.all('#name')[0];
  await s.run(() => field.focus());
  await s.open(Page, { row: null });
  assert.ok(field.isConnected);
  assert.notEqual(s.doc.activeElement, field);
});

test('부른 쪽이 열린 시트를 통째로 없애면 보이던 모습을 베껴 내려 보내고 지워요', async (t) => {
  const { s, parts, backs, look, over } = await stage(t);
  copies(s);
  const Page = ({ ask }) => h('div', null, ask ? h(parts.ConfirmSheet, { open: true, onClose: noop, onConfirm: noop, title: '작업을 멈출까요?' }) : null);
  await s.open(Page, { ask: true });
  const before = look();
  await s.open(Page, { ask: false });
  const [copy, ...more] = backs();
  assert.ok(copy && !more.length);
  assert.deepEqual([copy.className.includes('ghost'), copy.className.includes('closing'), copy.inert, copy.getAttribute('aria-hidden')], [true, true, true, 'true']);
  assert.deepEqual([copy.querySelector('.sheet').textContent, copy.querySelectorAll('button').length], [before.text, before.buttons.length]);
  assert.equal(s.all('[role="dialog"]').length, 0, '열린 창으로 세지 않음');
  await over();
  assert.equal(backs().length, 0);
});

test('베낀 것에 움직임을 거는 중 오류가 나도 화면에 남지 않아요', async (t) => {
  const { s, parts, backs } = await stage(t);
  let tried = 0;
  copies(s, { animate() { tried += 1; throw new Error('움직임을 걸지 못함'); } });
  const Page = ({ ask }) => h('p', null, '화면', ask ? h(parts.Sheet, { open: true, onClose: noop, title: '물음' }) : null);
  await s.open(Page, { ask: true });
  await s.open(Page, { ask: false });
  assert.deepEqual([tried, backs().length, s.text()], [1, 0, '화면']);
});

// ---------- 칸을 떠날 때 저장하는 시트: 내용이 닫히는 동안 남아 있어, 떠났다는 알림(onBlur)이 닫힌 뒤에 올 수 있어요

/** 고치는 대로 저장하는 단계 둘. 둘째 단계의 시트를 열고 역할을 직접 적는 데까지 */
async function typingRole(t) {
  const st = await stage(t);
  const { s } = st;
  const { StageRows } = await load('ui/StageRows.jsx');
  const { useStageSaver } = await loadApp('src/lib/stageEdit.js');
  const m = { sent: [], refuse: null, saver: null };
  const Page = () => {
    const [room, setRoom] = useState({ id: 7, stage: 'a', planRevision: 1, stages: [{ id: 'a', label: '기획' }, { id: 'b', label: '만들기' }] });
    const [saver, state] = useStageSaver(room, async ({ stages }) => {
      m.sent.push(stages.map((x) => [x.label, ...(x.roles || [])].join('·')));
      if (m.refuse) throw m.refuse;
      const next = { ...room, planRevision: room.planRevision + 1, stages };
      setRoom(next);
      return { room: next };
    });
    m.saver = saver;
    return h(StageRows, { saver, state, defaults: [], current: 'a' });
  };
  await s.open(Page, {});
  await s.on(s.all('.rs-stage-row')[1], 'onClick');
  await s.on('.role-chip.dashed', 'onClick');
  await s.type('.role-chip-input', '검토자');
  const field = s.all('.role-chip-input')[0];
  assert.equal(s.doc.activeElement, field);
  return Object.assign(m, st, { field, leave: () => s.propsOf(field).onBlur({ target: field }), close: () => s.on('[data-close]', 'onClick'), rows: () => s.all('.rs-stage-row').map((x) => x.textContent) });
}

test('단계 시트가 닫힌 뒤에 역할 칸을 떠나도 저장돼요(줄에만 보이고 서버에는 없는 역할이 없게)', async (t) => {
  const m = await typingRole(t);
  await m.close();
  assert.ok(shut(m.backs()[0]) && m.field.isConnected);
  await m.s.run(m.leave);
  assert.deepEqual([m.sent, m.saver.dirty], [[['기획', '만들기·검토자']], false]);
  assert.match(m.rows()[1], /검토자/);
  await m.over();
  assert.equal(m.sent.length, 1);
});

test('단계 시트를 닫으면 적던 역할과 고친 이름을 한 번에 저장하고, 내려가는 시트에도 그 역할이 보여요', async (t) => {
  const m = await typingRole(t);
  const { s, field } = m;
  field.blur = () => { s.doc.activeElement = s.doc.body; m.leave(); }; // 브라우저처럼: 떠나면 바로 알림이 와요
  await s.type('input', '구현');
  await m.close();
  assert.deepEqual([m.sent, m.saver.dirty], [[['기획', '구현·검토자']], false]);
  assert.ok(shut(m.backs()[0]));
  assert.match(m.look().text, /검토자/);
  await m.over();
  assert.equal(m.sent.length, 1);
});

test('닫힌 뒤에 온 역할을 저장하지 못하면: 연결이면 줄에 두고 다시 저장, 거절이면 줄도 되돌려요', async (t) => {
  const m = await typingRole(t);
  m.refuse = Object.assign(new Error('연결할 수 없어요.'), { code: 'offline' });
  await m.close();
  await m.s.run(m.leave);
  assert.deepEqual([m.sent.length, m.saver.dirty, m.saver.state.error?.retry], [1, true, true]);
  assert.match(m.rows()[1], /검토자/);
  assert.match(m.s.text(), /연결할 수 없어요/);
  m.refuse = Object.assign(new Error('고칠 수 없어요.'), { code: 'forbidden', status: 403 });
  await m.s.run(() => m.saver.again());
  assert.deepEqual([m.sent.length, m.saver.dirty], [2, false]);
  assert.doesNotMatch(m.rows()[1], /검토자/);
  assert.match(m.s.text(), /고칠 수 없어요/);
});

test('내 역할: 닫힌 뒤에 칸을 떠나도 한 번 저장하고, 늦게 끝난 저장이 그사이 다시 연 시트를 닫지 않아요', async (t) => {
  const { s, parts, backs } = await stage(t);
  const { default: MyRoleRow } = await load('ui/MyRole.jsx');
  const sent = []; let finish;
  const room = { api: (_method, _path, body) => { sent.push(body.role); return new Promise((ok) => { finish = ok; }); } };
  let show;
  const Page = () => { const [on, setOn] = useState(true); show = setOn; return h(parts.Sheet, { open: on, onClose: () => setOn(false), title: '내 역할' }, h(MyRoleRow, { room, roomId: 7, mine: { role: '' }, onDone: setOn, bare: true })); };
  await s.open(Page, {});
  await s.on('.role-chip.dashed', 'onClick');
  await s.type('.role-own-input', '검토자');
  const field = s.all('.role-own-input')[0];
  await s.on('[data-close]', 'onClick');
  await s.run(() => s.propsOf(field).onBlur({ target: field }));
  assert.deepEqual(sent, ['검토자']);
  await s.run(() => show(true));
  await s.run(() => finish({}));
  assert.deepEqual([sent, backs().length, shut(backs()[0])], [['검토자'], 1, false]);
});

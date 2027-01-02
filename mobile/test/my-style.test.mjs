// 설정 › 봇 › 내 방식(WP7): Mac MyStyleSettings 와 같은 값을 폰에서 보고 고쳐요. 값은 폰이 Mac 과 같은 저장소(core/myStyleStore.mjs)로 직접 읽어요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load, phone, quietRoom } from './support/screen.mjs';
import { ko } from './support/dict.mjs';

const { MyStylePage } = await load('ui/MyStyle.jsx');
const { BotPage } = await load('ui/Me.jsx');
const item = (id, o = {}) => ({ id, when: { stageRole: '', position: 'first' }, produceKind: '기획안', deciderRole: '기획자', doneKind: '', ...o });

function styleRoom(view) {
  const calls = [];
  let on = null;
  let state = view;
  const room = {
    ...quietRoom(), calls, on: (k, fn) => { if (k === 'myStyle') on = fn; }, off() {}, push: (x) => on?.(x),
    myStyle: async () => state,
    myStyleEdit: async (req) => {
      calls.push(req);
      if (req.op === 'edit' && req.fields.produceKind === '나쁜') return { ok: false, unsafe: [req.id] };
      if (req.op === 'remove') state = { ...state, items: state.items.filter((x) => x.id !== req.id) };
      if (req.op === 'restore') state = { ...state, items: [...state.items, item(req.id)] };
      if (req.op === 'learn') state = { ...state, learn: req.on };
      if (req.op === 'removeAll') state = { ...state, items: [], mutedCount: 0 };
      if (req.op === 'unmuteAll') state = { ...state, mutedCount: 0 };
      if (req.op === 'edit') state = { ...state, items: state.items.map((x) => (x.id === req.id ? { ...x, ...req.fields } : x)) };
      return state;
    },
  };
  return room;
}

test('설정 › 봇: 봇 기억 아래에 내 방식 줄이 있고(잠긴 값을 쓰는 서버일 때만), 누르면 내 방식 화면으로 가요', async (t) => {
  const page = await phone(t);
  let went = 0;
  const api = async (method, path) => (path === '/api/me/bot' ? { bot: { alias: '' } } : { days7: 0, days30: 0, people: [], rooms: [] });
  const user = { id: 1, name: '김하늘', features: { personalBot: true, sealed: true } };
  await page.open(BotPage, { room: quietRoom({ api }), user, toast() {}, onBack() {}, onMemory() {}, onMyStyle: () => { went += 1; }, onAlias() {} });
  await page.settle();
  assert.deepEqual(page.all('.section')[0].querySelectorAll('.nav-title').map((x) => x.textContent), ['별칭', '봇 기억', '내 방식']);
  await page.press(/^내 방식/);
  assert.equal(went, 1);
  await page.open(BotPage, { room: quietRoom({ api }), user: { ...user, features: { personalBot: true } }, toast() {}, onBack() {}, onMemory() {}, onMyStyle() {}, onAlias() {} });
  await page.settle();
  assert.doesNotMatch(page.text(), /내 방식/);
});

test('내 방식: 배우기 스위치·항목 줄(Mac 과 같은 글)·묻지 않기 수가 보이고, 줄을 눌러 고치면 같은 값을 보내요. 글 검사에 걸리면 시트에 알려요', async (t) => {
  const page = await phone(t);
  const room = styleRoom({ items: [item('a'), item('b', { when: { stageRole: '디자인', position: 'any' }, produceKind: '시안', deciderRole: '디자이너', doneKind: '확정' })], mutedCount: 2, learn: true });
  await page.open(MyStylePage, { room, toast() {}, onBack() {} });
  await page.settle();
  const text = page.text();
  assert.match(text, new RegExp(ko('settings.myStyle.learnToggle')));
  assert.match(text, new RegExp(ko('settings.myStyle.mutedCount', { n: 2 })));
  assert.equal(page.all('.bot-memory-row').length, 2);
  assert.doesNotMatch(text, /기본/, '기본 줄은 두지 않아요');
  // 스위치
  await page.on('input[role="switch"]', 'onChange', { target: { checked: false } });
  assert.deepEqual(room.calls.at(-1), { op: 'learn', on: false });
  // 고치기(작은 문서는 '.field input' 같은 겹친 고르기를 몰라 글자 수 한도로 칸을 찾아요)
  const boxes = () => page.all('input').filter((x) => page.propsOf(x)?.maxLength === 40);
  await page.on(page.all('.bot-memory-row')[1], 'onClick');
  assert.equal(boxes().length, 4);
  assert.equal(page.propsOf(boxes()[1]).value, '시안');
  await page.type(boxes()[1], '나쁜');
  await page.press(/^저장$/);
  assert.match(page.text(), new RegExp(ko('flow.myStyle.unsafe').slice(0, 10)));
  await page.type(boxes()[1], '새 시안');
  await page.press(/^저장$/);
  assert.deepEqual(room.calls.at(-1), { op: 'edit', id: 'b', fields: { when: { stageRole: '디자인', position: 'any' }, produceKind: '새 시안', deciderRole: '디자이너', doneKind: '확정' } });
  // 묻지 않기 풀기
  await page.press(ko('settings.myStyle.unmute'));
  assert.deepEqual(room.calls.at(-1), { op: 'unmuteAll' });
});

test('내 방식: 한 줄 삭제는 바로 하고 알림 줄의 [되돌리기]로 되살리며, 모두 삭제는 물어요', async (t) => {
  const page = await phone(t);
  const room = styleRoom({ items: [item('a'), item('b')], mutedCount: 0, learn: true });
  const toasts = [];
  await page.open(MyStylePage, { room, toast: (...a) => toasts.push(a), onBack() {} });
  await page.settle();
  await page.on(page.all('.bot-memory-row')[0], 'onClick');
  await page.on(page.all('.sheet-actions')[0].querySelectorAll('button')[0], 'onClick');
  assert.deepEqual(room.calls.at(-1), { op: 'remove', id: 'a' });
  assert.equal(toasts.at(-1)[0], ko('settings.myStyle.deleted'));
  await page.run(() => toasts.at(-1)[3].onClick());
  assert.deepEqual(room.calls.at(-1), { op: 'restore', id: 'a' });
  await page.press(ko('settings.myStyle.deleteAll'));
  assert.notDeepEqual(room.calls.at(-1), { op: 'removeAll' }, '묻기 전에는 지우지 않아요');
  assert.match(page.text(), new RegExp(ko('settings.myStyle.deleteAllConfirm').slice(0, 12)));
  const confirm = page.all('.sheet-actions').at(-1).querySelectorAll('button').find((b) => b.textContent === ko('settings.myStyle.deleteAll'));
  await page.on(confirm, 'onClick');
  assert.deepEqual(room.calls.at(-1), { op: 'removeAll' });
});

test('다른 기기에서 바뀌면(myStyle 사건) 다시 그리고, 폰 세션은 Mac 과 같은 저장소·검사를 써요', async (t) => {
  const page = await phone(t);
  const room = styleRoom({ items: [item('a')], mutedCount: 0, learn: true });
  await page.open(MyStylePage, { room, toast() {}, onBack() {} });
  await page.settle();
  await page.run(() => room.push({ items: [item('a'), item('c')], mutedCount: 0, learn: true }));
  assert.equal(page.all('.bot-memory-row').length, 2);
  const session = readFileSync(new URL('../src/bridge/session.js', import.meta.url), 'utf8');
  assert.match(session, /new MyStyleStore\(/);
  assert.match(session, /startsWith\('style:'\)\) this\.myStyleStore\.changed\(raw\)/, '다른 기기의 바뀜(sealed.changed style:*)은 내 방식으로');
  assert.match(session, /this\.myStyleStore\.reset\(\)/, '로그아웃하면 잊어요');
});

// Google 앱 만들기 창(SvcGoogleSetup.jsx): 닫았다 이어서 해도 고른 것이 남는지(MA6b-13).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundle, screen } from './botScreen.mjs';

const UI = await bundle({ GoogleSetup: ['components/SvcGoogleSetup.jsx', 'default'] });
const KEY = 'ohabout.googleWizard';
const memory = (init = {}) => { const m = new Map(Object.entries(init)); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } }; };
const box = (ui) => ui.all((n) => n.tagName === 'INPUT' && ui.props(n).type === 'checkbox')[0];
const checked = (ui) => ui.props(box(ui)).checked;
const open = async (ui) => { if (!box(ui)) await ui.press('자세히'); }; // 앱 게시를 안 했다는 칸은 접혀 있고, 켜 둔 것이 있으면 펼쳐져 있어요
const flip = async (ui, v) => { await ui.act(async () => ui.props(box(ui)).onChange({ target: { checked: v }, currentTarget: { checked: v } })); await ui.settle(); };
const start = async (t, { store = memory({ [KEY]: JSON.stringify({ step: 'consent' }) }), st = { hasClient: false, testing: false }, room = {}, props = {} } = {}) => {
  const ui = await screen(t, room);
  globalThis.localStorage = store; // 다음 screen 이 제 것으로 바꾸고, 끝나면 돌려놔요
  const g = { st, load: async () => {} };
  const show = () => ui.show(UI.GoogleSetup, { g, onClose() {}, onToast() {}, ...props });
  await show();
  return { ui, show, store, g };
};

test('외부·테스트라고 고른 것은 창을 닫았다 이어서 해도 남아요', async (t) => {
  const { ui, show } = await start(t);
  assert.equal(box(ui), undefined);
  await open(ui);
  assert.equal(checked(ui), false);
  await flip(ui, true);
  assert.equal(checked(ui), true);
  await ui.hide();
  await show();
  assert.equal(checked(ui), true, '다시 열어도 켜져 있어요');
  await flip(ui, false);
  await ui.hide();
  await show();
  await open(ui);
  assert.equal(checked(ui), false, '끈 것도 남아요');
});

test('이어서 마칠 때 닫기 전에 고른 것이 그대로 저장되고, 저장한 뒤에는 저장된 값이 기준이에요', async (t) => {
  const sent = [];
  const st = { hasClient: false, testing: false };
  const { ui, show, g, store } = await start(t, { st, room: { svcGoogleSetTesting: async (v) => { sent.push(v); g.st = { ...g.st, testing: v }; } } });
  await open(ui);
  await flip(ui, true);
  await ui.hide();
  g.st = { ...g.st, hasClient: true };
  await show();
  await ui.press('다음');
  await ui.press('완료');
  assert.deepEqual(sent, [true]);
  assert.equal('testing' in JSON.parse(store.getItem(KEY)), false, '저장한 뒤에는 이 Mac 에 따로 기억하지 않아요');
});

// ---------- 값을 직접 붙여 넣을 때(MA6b-26): 하나만 채우고 [완료]를 누르면 빈 칸 아래에 무엇이 없는지 말해요
const typeIn = async (ui, type, value) => { const el = ui.all((n) => n.tagName === 'INPUT' && (type === 'password' ? ui.props(n).type === 'password' : /^input mono/.test(ui.props(n).className) && ui.props(n).type !== 'password'))[0]; await ui.act(async () => ui.props(el).onChange({ target: { value }, currentTarget: { value } })); await ui.settle(); };
const errorsIn = (ui) => ui.all((n) => n.getAttribute?.('role') === 'alert').map((n) => n.textContent);
const paste = async (t, st = {}, props = {}) => {
  const saved = [];
  const s = await start(t, { props: { start: 'client', ...props }, st: { hasClient: false, testing: false, ...st }, room: { svcGoogleSaveClient: async (v) => { saved.push(v); } } });
  await s.ui.press('값을 직접 붙여 넣기');
  return { ...s, saved };
};
test('클라이언트 ID만 넣고 [완료]를 누르면 저장하지 않고 보안 비밀 칸 아래에 말하고, 채우면 저장돼요', async (t) => {
  const { ui, saved } = await paste(t);
  await typeIn(ui, 'text', '1-a.apps.googleusercontent.com');
  assert.deepEqual(errorsIn(ui), [], '누르기 전에는 말하지 않아요');
  await ui.press('완료');
  assert.deepEqual(saved, [], '반쪽만 저장하지 않아요');
  assert.deepEqual(errorsIn(ui), ['클라이언트 보안 비밀을 넣어 주세요.']);
  await typeIn(ui, 'password', 'GOCSPX-abc');
  assert.deepEqual(errorsIn(ui), [], '채우면 사라져요');
  await ui.press('완료');
  assert.deepEqual(saved, [{ clientId: '1-a.apps.googleusercontent.com', clientSecret: 'GOCSPX-abc', testing: false }]);
});
test('보안 비밀만 넣거나 둘 다 비우고 [완료]를 눌러도 빈 칸마다 말해요', async (t) => {
  const { ui, saved } = await paste(t);
  await ui.press('완료');
  assert.deepEqual(errorsIn(ui), ['클라이언트 ID를 넣어 주세요.', '클라이언트 보안 비밀을 넣어 주세요.']);
  await typeIn(ui, 'password', 'GOCSPX-abc');
  assert.deepEqual(errorsIn(ui), ['클라이언트 ID를 넣어 주세요.']);
  await ui.press('완료');
  assert.deepEqual(saved, []);
});
test('파일을 넣지 않고 [완료]를 누르면 무엇이 없는지 말하고, 칸을 펼치거나 파일을 넣으면 사라져요', async (t) => {
  let closed = 0;
  const sent = [];
  const { ui, show, g } = await start(t, { props: { start: 'client', onClose: () => { closed += 1; } }, st: { hasClient: false, testing: false }, room: { svcGoogleSetTesting: async (v) => { sent.push(v); } } });
  assert.deepEqual(errorsIn(ui), [], '누르기 전에는 말하지 않아요');
  await ui.press('완료');
  assert.deepEqual([errorsIn(ui), closed, sent], [['로그인 파일을 넣어 주세요.'], 0, []], '마치지 않고 까닭을 말해요');
  await ui.press('값을 직접 붙여 넣기');
  assert.deepEqual(errorsIn(ui), [], '펼친 빈 칸을 미리 나무라지 않아요');
  await ui.hide();
  await show();
  await ui.press('완료');
  g.st = { ...g.st, hasClient: true };
  await show();
  assert.deepEqual(errorsIn(ui), [], '파일이 들어가면 사라져요');
  await ui.press('완료');
  assert.equal(closed, 1);
});
test('이미 넣은 파일이 있으면 칸을 펼쳤다 비워 두고 마쳐도 돼요', async (t) => {
  let closed = 0;
  const { ui, saved } = await paste(t, { hasClient: true }, { onClose: () => { closed += 1; } });
  await ui.press('완료');
  assert.deepEqual([saved, errorsIn(ui), closed], [[], [], 1]);
});

test('회사가 함께 쓸 것은 회사 것으로 저장하고, 앱을 게시했는지만 바꿀 때는 파일을 다시 넣지 않아요', async (t) => {
  const saved = [];
  const puts = [];
  const s = await start(t, { props: { start: 'client', company: { set: false, testing: false, clientHint: '' } }, room: { svcGoogleSaveClient: async (v) => { saved.push(v); }, api: async (m, p, b) => { puts.push([m, p, b]); return {}; } } });
  await s.ui.press('완료');
  assert.deepEqual([errorsIn(s.ui), puts], [['로그인 파일을 넣어 주세요.'], []], '파일을 넣기 전에는 마칠 수 없어요');
  await s.ui.press('값을 직접 붙여 넣기');
  await typeIn(s.ui, 'text', '1-a.apps.googleusercontent.com');
  await typeIn(s.ui, 'password', 'GOCSPX-abc');
  await s.ui.press('완료');
  assert.deepEqual([saved, puts], [[{ clientId: '1-a.apps.googleusercontent.com', clientSecret: 'GOCSPX-abc', company: true, testing: false }], []]);
  await s.ui.hide();
  await s.ui.show(UI.GoogleSetup, { g: s.g, start: 'consent', company: { set: true, testing: true, clientHint: '1…' }, onClose() {}, onToast() {} });
  await flip(s.ui, false);
  await s.ui.press('다음');
  await s.ui.press('완료');
  assert.deepEqual(puts, [['PUT', '/api/svc-connect/google/company', { testing: false }]]);
});

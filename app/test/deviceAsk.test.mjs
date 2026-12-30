// 새 기기 로그인 요청을 묻는 창의 순서(core/deviceAsk.mjs, Mac 메인과 폰이 같이 씀. 소유자 결정 61번):
//   · 화면은 지금 상태를 그리기만 하고, 답은 그때 보인 창의 번호와 상태에 맞는 것만 한 번 받아요.
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { DeviceAsk } from '../core/deviceAsk.mjs';
import { QUIET_MS, isOccupied, openWhenQuiet } from '../src/lib/deviceAskWhen.js';

const fail = (code, message = code) => Object.assign(new Error(message), { code });
function make({ requests = [{ requestId: 'r1', device: '새 Mac', carry: 'all', expiresAt: 'x' }], approved = [], approve = async () => ({ approved: true }), reject = async () => ({ ok: true }) } = {}) {
  const w = { list: { requests, approved }, log: [], seen: [] };
  let n = 0;
  w.flow = new DeviceAsk({
    view: async () => w.list,
    approve: async (id, o) => { w.log.push(['approve', id, o.partial]); return approve(w); },
    reject: async (id, password) => { w.log.push(['reject', id, password]); return reject(w, password); },
    push: (ask, end) => { w.ask = ask; w.end = end || null; w.seen.push(ask ? `${ask.state}${ask.busy ? `:${ask.busy}` : ''}` : 'closed'); },
    newId: () => `w${++n}`,
    now: () => (w.at = (w.at || 0) + 1),
  });
  return w;
}

test('승인하면 보내는 동안 창이 그대로 있다가 닫히고, 두 번 눌러도 한 번만 승인해요', async () => {
  const w = make();
  assert.equal(await w.flow.show(), true);
  assert.deepEqual(w.ask, { id: 'w1', requestId: 'r1', device: '새 Mac', askedAt: 0, carry: 'all', state: 'ask', busy: '', said: '', warn: '', undo: false, auto: false, rest: 0 });
  const first = w.flow.answer('w1', 'approve');
  assert.equal(await w.flow.answer('w1', 'approve'), false);
  assert.equal(await w.flow.answer('w1', 'close'), false, '보내는 동안에는 닫히지 않아요');
  assert.equal(await first, true);
  assert.deepEqual([w.log, w.seen, w.end], [[['approve', 'r1', false]], ['ask', 'ask:approve', 'closed'], { done: 'approved', said: '' }]);
});

test('답은 떠 있는 그 창의 번호와 상태에 맞는 것만 받아요', async () => {
  const w = make();
  await w.flow.show();
  for (const [id, action] of [['w0', 'approve'], ['w1', 'anyway'], ['w1', 'toString'], ['', 'close']]) assert.equal(await w.flow.answer(id, action), false, `${id} ${action}`);
  assert.deepEqual(w.log, []);
  await w.flow.answer('w1', 'close');
  assert.equal(await w.flow.answer('w1', 'approve'), false, '닫은 뒤에는 받지 않아요');
  assert.equal(await w.flow.show(), true, '닫아도 요청은 남아 다시 열 수 있어요');
  assert.equal(w.ask.id, 'w2');
});

test('옮길 수 없는 채널이 있으면 몇 곳인지 알린 뒤 그래도 승인할 때만 이어 가요', async () => {
  let n = 0;
  const w = make({ approve: async () => { if (!n++) throw fail('recovery_carry_partial', '채널 2곳은 옮길 수 없어요.'); return { approved: true }; } });
  await w.flow.show();
  await w.flow.answer('w1', 'approve');
  assert.deepEqual([w.ask.state, w.ask.said], ['partial', '채널 2곳은 옮길 수 없어요.']);
  assert.equal(await w.flow.answer('w1', 'approve'), false);
  await w.flow.answer('w1', 'anyway');
  assert.deepEqual(w.log, [['approve', 'r1', false], ['approve', 'r1', true]]);
  assert.equal(w.ask, null);
});

test('묻는 말이 바뀐 때를 알려 줘서, 그 전에 누른 것을 그 물음의 답으로 받지 않게 해요', async () => {
  const w = make({ approve: async () => { throw fail('recovery_carry_partial', '채널 2곳'); } });
  await w.flow.show();
  assert.equal(w.flow.shownAt, 1);
  await w.flow.show();
  assert.equal(w.flow.shownAt, 1, '떠 있는 창을 다시 열어도 그대로');
  await w.flow.answer('w1', 'approve');
  assert.equal(w.flow.shownAt, 2, '그래도 승인할지는 새로 묻는 것');
});

test('고른 요청이 이미 끝났으면 다른 요청을 대신 열지 않아요', async () => {
  const w = make();
  assert.equal(await w.flow.show('gone'), false);
  assert.equal(w.ask, undefined);
});

test('승인하지 못하면 까닭을 같은 창에 보이고, 요청이 이미 끝났으면 창을 닫으며 알려요', async () => {
  let code = 'recovery_carry_unready';
  const w = make({ approve: async () => { throw fail(code, `까닭 ${code}`); } });
  await w.flow.show();
  await w.flow.answer('w1', 'approve');
  assert.deepEqual([w.ask.state, w.ask.busy, w.ask.warn], ['ask', '', '까닭 recovery_carry_unready']);
  code = 'recovery_device_expired';
  await w.flow.answer('w1', 'approve');
  assert.deepEqual([w.ask, w.end], [null, { done: 'gone', said: '까닭 recovery_device_expired' }]);
});

test('거절하면 이메일을 지키라는 안내로 바뀌고, 서버가 비밀번호를 달라고 하면 같은 창에서 물어요', async () => {
  const w = make({ reject: async (_w, password) => { if (!password) throw fail('password_required', '비밀번호가 있어야 해요.'); if (password !== 'right') throw fail('bad_password', '비밀번호가 맞지 않아요.'); } });
  await w.flow.show();
  await w.flow.answer('w1', 'reject');
  assert.deepEqual([w.ask.state, w.ask.said, w.ask.warn], ['password', '비밀번호가 있어야 해요.', '']);
  assert.equal(await w.flow.answer('w1', 'approve'), false);
  await w.flow.answer('w1', 'reject', 'wrong');
  assert.deepEqual([w.ask.state, w.ask.warn], ['password', '비밀번호가 맞지 않아요.']);
  await w.flow.answer('w1', 'reject', 'right');
  assert.deepEqual([w.ask.state, w.ask.undo, w.log.map((x) => x[2])], ['declined', false, ['', 'wrong', 'right']]);
  await w.flow.answer('w1', 'close');
  assert.equal(w.ask, null);
});

test('승인한 뒤 새 기기가 마치기 전이면 같은 창에서 승인을 취소할 수 있어요', async () => {
  const w = make({ requests: [], approved: [{ requestId: 'r1', device: '새 Mac', expiresAt: 'x' }] });
  await w.flow.show('r1');
  assert.deepEqual([w.ask.state, w.ask.undo], ['approved', true]);
  assert.equal(await w.flow.answer('w1', 'approve'), false);
  await w.flow.answer('w1', 'reject');
  assert.deepEqual([w.ask.state, w.ask.undo], ['declined', true]);
});

test('다른 기기에서 답했거나 시간이 지나면 묻던 창을 거두고, 안내를 읽는 중이면 그대로 둬요', async () => {
  const w = make();
  await w.flow.show();
  await w.flow.sync();
  assert.equal(w.ask.state, 'ask');
  w.list = { requests: [], approved: [] };
  await w.flow.sync();
  assert.equal(w.ask, null);
  assert.equal(await w.flow.show(), false, '물을 것이 없으면 열지 않아요');
  w.list = { requests: [{ requestId: 'r2', device: '', carry: 'none' }], approved: [] };
  await w.flow.show();
  await w.flow.answer(w.ask.id, 'reject');
  w.list = { requests: [], approved: [] };
  await w.flow.sync();
  assert.equal(w.ask.state, 'declined');
  w.flow.clear();
  assert.equal(w.ask, null, '로그아웃하면 거둬요');
});

test('글을 쓰는 중이거나 다른 창·메뉴가 열려 있으면 창으로 가로막지 않아요. 빈 칸에 커서만 있으면 열어요', () => {
  const doc = (active, open = null) => ({ activeElement: active, querySelectorAll: () => (open ? [open] : []) });
  const seen = (inert) => ({ closest: () => (inert ? {} : null) });
  const field = (tagName, value, more = {}) => ({ tagName, value, isContentEditable: false, ...more });
  assert.equal(isOccupied(doc(field('TEXTAREA', '회의'))), true);
  assert.equal(isOccupied(doc(field('TEXTAREA', '  '))), false);
  assert.equal(isOccupied(doc(field('INPUT', '검색', { type: 'search' }))), true);
  assert.equal(isOccupied(doc(field('INPUT', 'on', { type: 'checkbox' }))), false);
  assert.equal(isOccupied(doc({ tagName: 'DIV', isContentEditable: true, textContent: '글' })), true);
  assert.equal(isOccupied(doc({ tagName: 'BODY' })), false);
  assert.equal(isOccupied(doc({ tagName: 'BODY' }, seen(false))), true);
  assert.equal(isOccupied(doc({ tagName: 'BODY' }, seen(true))), false, '다른 화면에 가려진 채 남은 시트');
  // 설정처럼 화면을 채우는 쪽(.page)과 폰의 안쪽 화면(.screen)은 그 위에 창을 띄워도 쓰던 것이 그대로라 막지 않아요
  let asked = ''; isOccupied({ activeElement: null, querySelectorAll: (q) => { asked = q; return []; } });
  assert.doesNotMatch(asked, /role="dialog"/);
  assert.match(asked, /\.overlay, \.sheet/);
});

const doc = (active, open = null) => ({ activeElement: active, querySelectorAll: () => (open ? [open] : []) });
const at = (sel, more = {}) => ({ tagName: 'DIV', isContentEditable: false, closest: (q) => (q.split(', ').includes(sel) ? {} : null), ...more });

test('글쇠를 그대로 받는 곳(터미널·게임 판·안에 띄운 다른 화면)에 초점이 있으면 창을 띄우지 않아요', () => {
  for (const sel of ['.terminal-view', '.omok-focus', '.marble-win', '.game-card', 'iframe', 'webview', '[role="application"]']) assert.equal(isOccupied(doc(at(sel))), true, sel);
  assert.equal(isOccupied(doc(at('.terminal-view', { tagName: 'TEXTAREA', value: '' }))), true, '터미널의 글자 칸은 늘 비어 있어요');
  assert.equal(isOccupied(doc(at('.composer', { tagName: 'TEXTAREA', value: '' }))), false);
});

/** 창을 띄울 때를 고르는 것: typed 는 마지막으로 글쇠를 친 때(ms) */
function waiting({ active = { tagName: 'BODY' }, typed = -Infinity } = {}) {
  const w = { now: 10_000, typed, page: doc(active), log: [] };
  w.stop = openWhenQuiet(() => w.log.push('open'), () => w.log.push('held'), { doc: { get activeElement() { return w.page.activeElement; }, querySelectorAll: (q) => w.page.querySelectorAll(q) }, now: () => w.now, typed: () => w.typed });
  w.pass = (ms) => { w.now += ms; mock.timers.tick(ms); };
  return w;
}

test('빈 입력칸이라도 마지막 글쇠에서 3초가 지나야 창을 띄워요. 그사이 글이 생기면 띠로만 알려요', (t) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  assert.deepEqual(waiting().log, ['open'], '치지 않고 있으면 바로');
  const empty = () => at('.composer', { tagName: 'TEXTAREA', value: '' });
  const quiet = waiting({ active: empty(), typed: 9_500 });
  quiet.pass(QUIET_MS - 501);
  assert.deepEqual(quiet.log, []);
  quiet.pass(1);
  assert.deepEqual(quiet.log, ['open']);
  // 막 치기 시작함: 첫 글자(한글이면 조합 중인 글자)가 들어간 순간부터는 쓰는 중이에요
  const start = waiting({ active: empty(), typed: 9_900 });
  start.page = doc(at('.composer', { tagName: 'TEXTAREA', value: 'ㅎ' }));
  start.typed = 12_000;
  start.pass(QUIET_MS);
  assert.deepEqual(start.log, ['held']);
  // 지우고 다시 치는 중이면 조용해질 때까지 미뤄요
  const again = waiting({ active: empty(), typed: 9_900 });
  again.typed = 12_500; again.pass(2_900);
  assert.deepEqual(again.log, []);
  again.pass(2_600);
  assert.deepEqual(again.log, ['open']);
  const gone = waiting({ active: empty(), typed: 9_900 });
  gone.stop(); gone.pass(QUIET_MS);
  assert.deepEqual(gone.log, [], '요청이 끝나면 그만둬요');
});

test('저절로 연 물음은 표시를 달고, 이미 묻고 있으면 바꾸지 않아요. 사람이 누르면 바로 보여요', async () => {
  const w = make({ requests: [{ requestId: 'r1', device: '새 Mac', carry: 'all' }, { requestId: 'r2', device: '', carry: 'none' }] });
  assert.equal(await w.flow.show('r1', { auto: true }), true);
  assert.equal(w.ask.auto, true);
  assert.equal(await w.flow.show('r2', { auto: true }), true);
  assert.equal(w.ask.requestId, 'r1', '보고 있는 물음을 새 요청이 밀어내지 않아요');
  await w.flow.show('r1');
  assert.deepEqual([w.ask.id, w.ask.auto], ['w1', false]);
});

// 신고를 보는 자리에서 사용 중지(소유자 결정 D-34의 19)와 회사 관리자의 바꾼 기록(20). 폰 화면. Mac 은 app/test/reportTarget.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, phone, quietRoom } from './support/screen.mjs';
import { fakeApi } from '../../app/test/support/fakeApi.mjs';

const { ReportsList } = await load('ui/ReportsBlocks.jsx');
const { UsersAdminPage } = await load('ui/OrgAdmin.jsx');
const report = (over = {}) => ({ id: 7, kind: 'message', reason: 'spam', status: 'new', version: 1, createdAt: '2026-12-20T00:00:00Z', reporterId: 3, reporterName: '윤서아', targetUserId: 5, targetName: '송태오', targetDeleted: false, targetStatus: 'active', canSuspend: true, roomId: 4, messageId: 120, excerpt: '광고예요', note: '', resolutionNote: '', reviewerId: null, reviewerName: '', ...over });
const USER = 'POST /api/admin/users/5';
const SAVE = 'PATCH /api/admin/reports/7';
const STOP = 'POST /api/admin/reports/7/suspend';
const UNDO = 'POST /api/admin/reports/7/suspend/undo';
const FRESH = 'GET /api/admin/reports?before=8';
const ME = 1; // 화면을 보는 앱 관리자. 서버는 처리한 사람(reviewerId)을 신고에 적어 줘요
const lost = () => Object.assign(new Error('연결이 끊겼어요.'), { code: 'offline' });

// 서버 흉내: 신고 하나(items[0])를 들고 서버와 같은 규칙으로 답해요. set 은 다른 관리자가 처리한 것이에요(app/test/reportTarget.test.mjs 와 같은 것)
async function open(t, items, over = {}) {
  const server = { now: items[0], mark: 0 };
  const set = (x, reviewerId = 9) => { server.now = { ...server.now, reviewerId, ...x, version: server.now.version + 1 }; };
  const mine = (x) => set(x, ME);
  const net = fakeApi({
    'GET /api/admin/reports': () => ({ items: [server.now, ...items.slice(1)], next: null, overdue: 0 }),
    [FRESH]: () => ({ items: [server.now], next: null }),
    [USER]: (b) => { server.now = { ...server.now, targetStatus: b.status }; return { user: {} }; },
    [SAVE]: (b) => {
      if (b.version !== server.now.version) throw Object.assign(new Error('바뀜'), { code: 'report_version_changed', status: 409 });
      mine({ status: b.status, resolutionNote: b.resolutionNote });
      return { report: server.now, overdue: 0 };
    },
    [STOP]: (b) => {
      if (server.now.targetStatus === 'disabled' || b.version !== server.now.version) return { changed: false, report: server.now, overdue: 0 };
      mine({ status: 'resolved', resolutionNote: b.resolutionNote, targetStatus: 'disabled' });
      return { changed: true, report: server.now, overdue: 0, undo: (server.mark = 90) };
    },
    [UNDO]: (b) => {
      if (b.version !== server.now.version || b.undo !== server.mark) return { changed: false, report: server.now, overdue: 0 };
      mine({ status: b.status, targetStatus: 'active' });
      return { changed: true, report: server.now, overdue: 0 };
    }, ...over,
  });
  const said = [];
  const page = await phone(t);
  const pull = { current: null };
  await page.open(ReportsList, { api: net.api, me: ME, admin: true, pullRef: pull, toast: (text, tone, ms, action) => said.push({ text, tone, action }) });
  const reopen = () => page.press(/^스팸·사기메시지 · 송태오/);
  await reopen();
  return { net, page, said, server, set, mine, reopen, pull: Object.assign(() => page.run(() => pull.current()), { now: () => pull.current() }), sent: () => net.calls.filter(([k]) => [USER, SAVE, STOP, UNDO].includes(k)) };
}
const sheets = (page) => page.all('.sheet');
const agree = (page) => page.run(() => page.propsOf(sheets(page).at(-1).querySelectorAll('button').at(-1)).onClick({}));
const picked = (page) => page.all('.rep-review')[0].querySelectorAll('label').find((x) => page.propsOf(x.querySelector('input')).checked).textContent;

test('사용 중지: 같은 확인 시트를 거쳐 중지하고 신고를 처리 완료로 맞춘 뒤 시트를 닫으며, 되돌리면 둘 다 돌아온다', async (t) => {
  const { net, page, said, sent } = await open(t, [report(), report({ id: 6, status: 'reviewing' })]);
  await page.type('textarea', '되풀이해서 올림');
  await page.press(/^사용 중지$/);
  assert.match(sheets(page).at(-1).textContent, /송태오님의 사용을 중지할까요\?바로 로그아웃돼요/);
  assert.match(sheets(page).at(-1).querySelectorAll('button').at(-1).className, /danger-solid/, '바로 로그아웃시키는 일이라 붉은 단추');
  assert.equal(net.count(STOP), 0);
  await agree(page);
  assert.equal(said[0].tone, '', '끝난 일이라 종이 아니라 체크');
  assert.deepEqual(sent(), [[STOP, { version: 1, resolutionNote: '되풀이해서 올림' }]], '사람과 신고를 한 요청으로');
  assert.equal(page.all('.rep-review').length, 0, '시트가 닫힘');
  assert.deepEqual(page.all('.rep-state').map((x) => x.textContent), ['처리 완료', '검토 중'], '같은 사람의 다른 신고 상태는 그대로');
  assert.match(said[0].text, /송태오님의 사용을 중지했어요/);
  await page.run(() => said[0].action.onClick());
  assert.deepEqual(sent().slice(1), [[UNDO, { version: 2, status: 'new', undo: 90 }]]);
  assert.deepEqual(page.all('.rep-state').map((x) => x.textContent), ['접수', '검토 중']);
});

test('같은 사람의 다른 신고를 열어도 사용 중지로 보이고, 이미 중지된 사람은 다시 사용만 있다', async (t) => {
  const { page, sent } = await open(t, [report(), report({ id: 6, reason: 'harassment' })]);
  await page.press(/^사용 중지$/);
  await agree(page);
  await page.press(/^괴롭힘/);
  assert.match(sheets(page).at(-1).textContent, /신고 대상.?송태오사용 중지다시 사용/);
  const n = sent().length;
  await page.press(/^다시 사용$/);
  assert.deepEqual(sent().slice(n), [[USER, { status: 'active' }]], '신고는 건드리지 않음');
  assert.match(page.all('.rep-person')[0].textContent, /송태오사용 중지$/);
});

const memo = (page) => page.propsOf(page.all('textarea')[0]).value;
const close = (page) => page.run(() => page.propsOf(page.all('.sheet-actions')[0].querySelectorAll('button')[0]).onClick({}));

test('H1. 다시 연 신고에는 지금 저장된 상태와 메모가 채워져요', async (t) => {
  await t.test('중지한 뒤 다른 관리자가 바꿈', async (t) => {
    const f = await open(t, [report()]);
    await f.page.type('textarea', 'A의 메모');
    await f.page.press(/^사용 중지$/);
    await agree(f.page);
    f.set({ status: 'dismissed', resolutionNote: 'B가 살펴본 결과' });
    await f.pull();
    await f.reopen();
    assert.deepEqual([picked(f.page), memo(f.page)], ['조치 없이 종료', 'B가 살펴본 결과']);
    assert.equal(f.page.propsOf(f.page.all('.sheet-actions')[0].querySelectorAll('button')[1]).disabled, true);
  });
  await t.test('내가 다르게 저장', async (t) => {
    const f = await open(t, [report()]);
    await f.page.press(/^사용 중지$/);
    await agree(f.page);
    await f.reopen();
    await f.page.type('textarea', '두 번째 메모');
    await f.page.press(/^저장$/);
    await f.reopen();
    assert.deepEqual([picked(f.page), memo(f.page)], ['처리 완료', '두 번째 메모']);
  });
});

test('H1. 밀어 닫은 신고의 적던 메모는 남고 그사이 바뀌었으면 알리며, [취소]는 버려요', async (t) => {
  const f = await open(t, [report()]);
  await f.page.type('textarea', '적던 메모');
  await f.page.run(() => f.page.propsOf(f.page.all('.sheet-cancel')[0]).onClick({}));
  assert.equal(f.page.all('.rep-review').length, 0);
  f.set({ status: 'reviewing', resolutionNote: 'B의 메모' });
  await f.pull();
  await f.reopen();
  assert.deepEqual([picked(f.page), memo(f.page)], ['검토 중', '적던 메모']);
  assert.match(f.page.text(), /다른 관리자가 그사이 ‘검토 중’ 상태로 저장했어요\. 확인하고 다시 저장해 주세요\. 지금 저장된 메모: B의 메모/);
  await close(f.page);
  await f.reopen();
  assert.equal(memo(f.page), 'B의 메모');
  assert.doesNotMatch(f.page.text(), /그사이/);
});

test('N6. 저장하는 사이 닫았다 다시 열어도 저장 중으로 보여 고치거나 또 보내지 않고, 끝나면 다른 관리자가 저장했다고 하지 않아요', async (t) => {
  let done;
  const f = await open(t, [report()], { [SAVE]: (b) => new Promise((ok) => { done = () => { f.mine({ status: b.status, resolutionNote: b.resolutionNote }); ok({ report: f.server.now, overdue: 0 }); }; }) });
  const save = () => f.page.propsOf(sheets(f.page).at(-1).querySelectorAll('button').at(-1));
  await f.page.type('textarea', '내 메모');
  await f.page.run(() => { save().onClick({}); });
  await f.page.run(() => f.page.propsOf(f.page.all('.sheet-cancel')[0]).onClick({}));
  await f.reopen();
  assert.deepEqual([f.page.propsOf(f.page.all('.rep-review')[0]).disabled, save().disabled, memo(f.page)], [true, true, '내 메모']);
  await f.page.run(() => { save().onClick({}); });
  assert.equal(f.sent().length, 1);
  await f.page.run(() => done());
  await f.reopen();
  assert.equal(memo(f.page), '내 메모');
  assert.doesNotMatch(f.page.text(), /다른 관리자/);
  assert.equal(f.said.length, 1);
});

test('R2·R3. 다른 관리자가 바꾼 것이 아니면 다른 관리자가 저장했다고 하지 않고 한 번에 저장돼요', async (t) => {
  for (const [name, by, x, want] of [['판만 오름', null, {}, ['resolved', '']], ['앞서 내가 저장함', ME, { status: 'reviewing', resolutionNote: '앞서 저장한 메모' }, ['resolved', '앞서 저장한 메모']]]) await t.test(name, async (t) => {
    const f = await open(t, [report()]);
    f.set(x, by);
    await f.page.run(() => f.page.propsOf(f.page.all('.rep-review')[0].querySelectorAll('input')[2]).onChange({}));
    await f.page.press(/^저장$/);
    assert.deepEqual([f.server.now.status, f.server.now.resolutionNote], want);
    assert.deepEqual(f.said, [], '바뀐 상태는 줄에 보여 알림은 없음(S2M-05)');
    assert.match(f.page.all('.sr-only[role="status"]').map((x) => x.textContent).join(''), /^저장했어요 · /, '화면 읽기에는 알림');
  });
});

test('R4. 저장하는 사이 [취소]로 닫았는데 저장하지 못하면 메모가 남아요', async (t) => {
  let fail;
  const f = await open(t, [report()], { [SAVE]: () => new Promise((_, no) => { fail = () => no(Object.assign(new Error('잠시 뒤 다시 해 주세요.'), { status: 429 })); }) });
  await f.page.type('textarea', '잃으면 안 되는 메모');
  await f.page.run(() => { f.page.propsOf(sheets(f.page).at(-1).querySelectorAll('button').at(-1)).onClick({}); });
  await close(f.page);
  assert.equal(f.page.all('.rep-review').length, 0);
  await f.page.run(() => fail());
  assert.match(f.said[0].text, /잠시 뒤/);
  await f.reopen();
  assert.equal(memo(f.page), '잃으면 안 되는 메모');
  await close(f.page);
  await f.reopen();
  assert.equal(memo(f.page), '', '저장 중이 아니면 [취소]는 버림');
});

test('R5. 당겨 읽는 사이 저장하면 늦게 온 목록이 저장 전 값으로 되돌리지 않아요', async (t) => {
  let f = null;
  let gate = null;
  f = await open(t, [report()], { 'GET /api/admin/reports': async () => { const page = { items: [f?.server.now || report()], next: null, overdue: 0 }; await gate; return page; } });
  let go;
  gate = new Promise((ok) => { go = ok; });
  let pulled;
  await f.page.run(() => { pulled = f.pull.now(); });
  await f.page.type('textarea', '내 메모');
  await f.page.press(/^저장$/);
  await f.page.run(async () => { go(); await pulled; });
  await f.reopen();
  assert.equal(memo(f.page), '내 메모');
  assert.doesNotMatch(f.page.text(), /다른 관리자/);
});

test('M1. 이미 중지됐거나 그사이 신고가 바뀌었으면, 바꾸지 않았다고 말하고 지금 상태를 연 채 보여 줘요(되돌리기 없음)', async (t) => {
  await t.test('이미 중지됨', async (t) => {
    const f = await open(t, [report()]);
    f.set({ status: 'resolved', resolutionNote: 'B: 확인하고 중지함', targetStatus: 'disabled' });
    await f.page.press(/^사용 중지$/);
    await agree(f.page);
    assert.deepEqual(f.said.map((x) => [x.text, x.action]), [['송태오 님은 이미 사용이 중지돼 있어요.', undefined]]);
    assert.deepEqual([picked(f.page), memo(f.page)], ['처리 완료', 'B: 확인하고 중지함']);
    assert.match(f.page.all('.rep-person')[0].textContent, /다시 사용/);
  });
  await t.test('신고가 바뀜', async (t) => {
    const f = await open(t, [report()]);
    await f.page.type('textarea', '내 메모');
    f.set({ status: 'dismissed', resolutionNote: '문제없음' });
    await f.page.press(/^사용 중지$/);
    await agree(f.page);
    assert.deepEqual(f.said.map((x) => [x.text, x.action]), [['그사이 신고가 바뀌어 중지하지 않았어요.', undefined]]);
    assert.deepEqual([picked(f.page), memo(f.page)], ['조치 없이 종료', '내 메모']);
    assert.match(f.page.all('.rep-person')[0].textContent, /사용 중지$/);
  });
});

test('M1. 되돌리기 전에 다른 관리자가 다시 저장했으면 풀지 않아요', async (t) => {
  const f = await open(t, [report()]);
  await f.page.press(/^사용 중지$/);
  await agree(f.page);
  f.set({ resolutionNote: 'B: 확정' });
  await f.page.run(() => f.said[0].action.onClick());
  assert.equal(f.said.at(-1).text, '그사이 바뀐 것이 있어 되돌리지 않았어요.');
  assert.equal(f.server.now.targetStatus, 'disabled');
  await f.reopen();
  assert.deepEqual([picked(f.page), memo(f.page)], ['처리 완료', 'B: 확정']);
});

test('L4. 답만 끊기면 신고를 다시 읽어 바뀐 대로 보여 줘요', async (t) => {
  let f = null;
  f = await open(t, [report()], { [STOP]: (b) => { f.mine({ status: 'resolved', resolutionNote: b.resolutionNote, targetStatus: 'disabled' }); throw lost(); } });
  await f.page.press(/^사용 중지$/);
  await agree(f.page);
  assert.deepEqual(f.said.map((x) => [x.text, x.action]), [['송태오님의 사용을 중지했어요.', undefined]]);
  assert.deepEqual(f.page.all('.rep-state').map((x) => x.textContent), ['처리 완료']);
});

test('저장이 부딪히거나 실패하면 꺼진 단추에서 놓친 초점을 고른 상태에 둬요(시트 밖으로 빠지지 않게)', async (t) => {
  for (const over of [{}, { [SAVE]: () => { throw Object.assign(new Error('잠시 뒤 다시 해 주세요.'), { status: 429, code: 'too_fast' }); } }]) await t.test(Object.keys(over).join() || '부딪힘', async (t) => {
    const f = await open(t, [report()], over);
    f.set({ status: 'reviewing' });
    await f.page.type('textarea', '메모');
    document.activeElement = document.body; // 브라우저는 꺼진 단추의 초점을 문서로 보내요
    await f.page.press(/^저장$/);
    assert.ok(f.page.all('.rep-review')[0].contains(document.activeElement) && document.activeElement.tagName === 'INPUT', '처리 상태 칸에(시험의 문서는 :checked 를 몰라 칸까지만 봐요)');
  });
});

test('중지하지 못하면 신고도 그대로다', async (t) => {
  const two = await open(t, [report()], { [STOP]: () => { throw Object.assign(new Error('사용자를 찾지 못했어요.'), { status: 404, code: 'no_user' }); } });
  await two.page.press(/^사용 중지$/);
  await agree(two.page);
  assert.equal(two.net.count(SAVE), 0);
  assert.match(two.said[0].text, /사용자를 찾지 못했어요/);
  assert.equal(picked(two.page), '접수');
});

test('중지할 수 없는 사람(나·삭제된 계정)과 옛 서버에는 단추가 없다', async (t) => {
  for (const over of [{ canSuspend: false }, { canSuspend: undefined, targetStatus: undefined }]) await t.test(JSON.stringify(over), async (t) => {
    const { page } = await open(t, [report(over)]);
    assert.equal(page.all('.rep-person').length, 0);
    assert.doesNotMatch(page.text(), /사용 중지|다시 사용/);
  });
});

const entry = (id) => ({ id, at: '2026-12-20T00:00:00Z', action: 'org.approve', text: `기록 ${id}번`, actorEmail: 'boss@example.com', targetEmail: 'a@example.com' });
const orgOf = (role, over = {}) => ({ domain: 'example.com', isPublic: false, me: { orgAdmin: true, orgRole: role, canAppoint: role === 'main' }, settings: {}, homeSpace: null, admins: [], members: [], audit: true, ...over });
async function users(t, table, me) {
  const net = fakeApi({ 'GET /api/org/pending': { users: [] }, ...table });
  const page = await phone(t);
  await page.open(UsersAdminPage, { room: quietRoom({ api: net.api }), me, toast() {}, onBack() {}, onProfile() {} });
  return { net, page };
}

test('회사의 바꾼 기록: 대표와 서브 모두 있고, 끝이 보이면 이어 읽으며, 이어 읽지 못하면 끝 줄에서 다시', async (t) => {
  const before = globalThis.IntersectionObserver;
  let see = null;
  globalThis.IntersectionObserver = class { constructor(fn) { see = () => fn([{ isIntersecting: true }]); } observe() {} disconnect() {} };
  t.after(() => { globalThis.IntersectionObserver = before; });
  for (const role of ['main', 'sub']) await t.test(role, async (t) => {
    let ok = false;
    const { net, page } = await users(t, { 'GET /api/org': orgOf(role), 'GET /api/org/audit': { entries: [entry(9), entry(8)], next: 8 }, 'GET /api/org/audit?before=8': () => { if (!ok) throw new Error('끊김'); return { entries: [entry(7)], next: null }; } }, { id: 1, email: 'a@example.com', orgAdmin: true });
    assert.equal(net.count('GET /api/org/audit'), 0, '들어가기 전에는 읽지 않음');
    await page.press(/^바꾼 기록$/);
    assert.equal(page.all('.ua-audit').length, 2);
    await page.run(async () => { see(); see(); });
    assert.equal(net.count('GET /api/org/audit?before=8'), 1, '한 번만');
    assert.equal(page.all('.ua-audit').length, 2);
    ok = true;
    await page.press(/다시 시도/);
    assert.deepEqual(page.all('.ua-audit').map((x) => x.querySelector('span').textContent), ['기록 9번', '기록 8번', '기록 7번']);
    assert.equal(net.calls.some(([k]) => k.includes('/api/admin/')), false);
  });
});

test('앱 관리자이면서 회사 관리자면 앱 전체와 회사를 골라 본다', async (t) => {
  const { page } = await users(t, { 'GET /api/org': orgOf('main'), 'GET /api/admin/users': { users: [] }, 'GET /api/admin/settings': { settings: { signupApproval: true } }, 'GET /api/admin/audit?limit=100': { entries: [{ ...entry(3), text: '앱의 기록' }], next: null }, 'GET /api/org/audit': { entries: [{ ...entry(4), text: '회사의 기록' }], next: null } }, { id: 1, email: 'a@example.com', isAdmin: true, orgAdmin: true });
  await page.press(/^바꾼 기록$/);
  assert.match(page.text(), /앱의 기록/);
  await page.press(/^example\.com$/);
  assert.match(page.text(), /회사의 기록/);
  assert.doesNotMatch(page.text(), /앱의 기록/);
});

test('회사 기록을 주지 않는 옛 서버의 회사 관리자에게는 줄이 없다', async (t) => {
  const old = await users(t, { 'GET /api/org': orgOf('main', { audit: undefined }) }, { id: 1, email: 'a@example.com', orgAdmin: true });
  assert.doesNotMatch(old.page.text(), /바꾼 기록/);
});

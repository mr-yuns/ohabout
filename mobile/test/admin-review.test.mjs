// 사용자 관리·신고 관리의 독립 검토 지적(12-24)과 앱 관리자 본인에 대한 신고(D-36). 늦은 답, 겹친 일, 긴 목록.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, phone, quietRoom } from './support/screen.mjs';
import { fakeApi } from '../../app/test/support/fakeApi.mjs';

const { UsersAdminPage } = await load('ui/OrgAdmin.jsx');
const { ReportsList } = await load('ui/ReportsBlocks.jsx');
const person = (id, name, over = {}) => ({ id, name, email: `u${id}@example.com`, domain: 'example.com', title: '', status: 'active', createdAt: '2026-12-01T00:00:00Z', canResetPassword: false, orgHasMain: true, ...over });
const member = (id, name, over = {}) => ({ id, name, email: `u${id}@example.com`, title: '', role: null, canHide: true, canScope: true, ...over });
const orgOf = (role, members, over = {}) => ({ domain: 'example.com', isPublic: false, me: { orgAdmin: !!role, orgRole: role, canAppoint: role === 'main' }, settings: { autoApprove: false }, homeSpace: { id: 3, name: '회사' }, admins: members.filter((m) => m.role), members, ...over });
const appTable = (users, over = {}) => ({ 'GET /api/org': { isPublic: true }, 'GET /api/admin/users': () => ({ users: users() }), 'GET /api/admin/settings': { settings: { signupApproval: true, allowedDomain: 'example.com' } }, ...over });
const orgTable = (members, over = {}) => ({ 'GET /api/org': orgOf('main', members), 'GET /api/org/pending': { users: [] }, ...over });
const ADMIN = { id: 1, email: 'u1@example.com', isAdmin: true };
const BOSS = { id: 1, email: 'u1@example.com', orgAdmin: true };
const rest = (t) => t.after(() => new Promise((r) => setTimeout(r, 450))); // 단추의 처리 중 표시(최소 400ms)가 끝난 뒤 화면을 치우게
const defer = () => { let ok; let no; const wait = new Promise((r, j) => { ok = r; no = j; }); return { wait, ok, no }; };
const top = (page) => page.all('.sheet').at(-1);
const inTop = (page, name) => top(page).querySelectorAll('button').find((b) => b.textContent.includes(name) || (b.getAttribute('aria-label') || '').includes(name));
const tap = (page, el) => page.run(() => { page.propsOf(el).onClick({}); });
const row = (page, name) => page.press(new RegExp(`^.${name}`));
const inside = (page) => page.all('.screen').at(-1);
// 손가락으로 누른 것. 막혔으면 stopped
const finger = (el) => { const e = { detail: 1, clientX: 300, clientY: 200, target: el, currentTarget: { contains: () => true }, stopped: false, preventDefault() {}, stopPropagation() { e.stopped = true; } }; return e; };
async function admin(t, table, me = ADMIN) {
  rest(t);
  const net = fakeApi(table);
  const said = [];
  const heard = {};
  const page = await phone(t);
  const props = { room: quietRoom({ api: net.api, on: (k, fn) => { heard[k] = fn; } }), me, toast: (text, tone, ms, action) => said.push({ text, tone, action }), onBack: () => said.push({ back: true }), onProfile() {} };
  await page.open(UsersAdminPage, props);
  return { page, net, said, props, tell: () => page.run(() => heard.notify({ kind: 'pending' })) };
}

// ---------- 사용자 관리
test('숨긴 사람 화면: 앱 관리자도 이어 누름이 그 자리로 올라온 다음 사람에게 닿지 않아요', async (t) => {
  let list = [person(1, '나주인', { isAdmin: true }), person(2, '김하늘', { hidden: true }), person(3, '박하늘', { hidden: true })];
  const { page } = await admin(t, appTable(() => list, { 'POST /api/admin/users/2': () => { list = list.map((u) => (u.id === 2 ? { ...u, hidden: false } : u)); return {}; } }));
  await page.press(/^구성원 목록에서 숨긴 계정2명$/);
  const buttons = () => inside(page).querySelectorAll('button').filter((b) => b.textContent === '다시 보이기');
  await tap(page, buttons()[0]);
  assert.equal(buttons().length, 1);
  const e = finger(buttons()[0]);
  page.propsOf(inside(page).querySelectorAll('.section')[0]).onClickCapture(e);
  assert.equal(e.stopped, true);
});

test('임시 비밀번호: 답을 기다리는 동안에는 [취소]·바깥 누르기로 닫히지 않고, 못 만들면 닫고 알려요', async (t) => {
  const sent = defer();
  const members = [member(1, '나주인', { role: 'main' }), member(2, '이동료', { canResetPassword: true })];
  const { page, said } = await admin(t, orgTable(members, { 'POST /api/admin/users/2/reset-password': () => sent.wait }), BOSS);
  await row(page, '이동료');
  await page.press(/^비밀번호 재설정$/);
  assert.equal(page.propsOf(inTop(page, '취소')).disabled, false, '보내기 전에는 취소할 수 있음');
  assert.ok(inTop(page, '닫기'));
  await tap(page, inTop(page, '비밀번호 재설정'));
  assert.equal(page.propsOf(inTop(page, '취소')).disabled, true);
  assert.equal(inTop(page, '닫기'), undefined);
  await page.run(() => sent.no(Object.assign(new Error('연결이 끊겼어요.'), { code: 'offline' })));
  assert.deepEqual(said.map((x) => x.text), ['연결이 끊겼어요.']);
  assert.doesNotMatch(page.text(), /재설정할까요/);
});

test('다른 확인 시트(답을 볼 것이 없는 일)는 보내는 동안에도 닫을 수 있고, 늦은 답이 그사이 연 다른 확인을 닫지 않아요', async (t) => {
  const sent = defer();
  const { page, net } = await admin(t, appTable(() => [person(1, '나주인', { isAdmin: true }), person(2, '이동료'), person(3, '박서준')], { 'POST /api/admin/users/2': () => sent.wait, 'POST /api/admin/users/3': {} }));
  await row(page, '이동료');
  await page.press(/^사용 중지$/);
  await tap(page, top(page).querySelectorAll('button').at(-1));
  await tap(page, inTop(page, '취소'));
  await row(page, '박서준');
  await tap(page, inTop(page, '사용 중지'));
  const open = () => page.all('.sheet-back').filter((x) => !/closing/.test(x.className) && /박서준님의 사용을/.test(x.textContent)).length;
  assert.equal(open(), 1);
  assert.equal(page.propsOf(top(page).querySelectorAll('button').at(-1)).disabled, false, '앞의 처리 중이 새 단추에 남지 않음');
  await page.run(() => sent.ok({}));
  assert.equal(open(), 1);
  await tap(page, top(page).querySelectorAll('button').at(-1));
  assert.equal(net.count('POST /api/admin/users/3'), 1);
  assert.equal(open(), 0);
});

test('내가 승인한 신청을 열어 보고 있었으면 다른 관리자가 처리했다고 하지 않고 닫기만 해요', async (t) => {
  let list = [person(1, '나주인', { isAdmin: true }), person(6, '표지훈', { status: 'pending' })];
  const sent = defer();
  const { page, said } = await admin(t, appTable(() => list, { 'POST /api/admin/users/6': () => sent.wait }));
  await tap(page, page.button(/^승인$/));
  await row(page, '표지훈');
  list = [list[0], { ...list[1], status: 'active' }];
  await page.run(() => sent.ok({}));
  assert.deepEqual(said, [], '줄이 바로 빠져 알림은 없음(S2M-05)');
});

test('사람 시트를 보는 사이 할 수 있는 일이 바뀌면, 바뀐 직후의 누름은 받지 않아요', async (t) => {
  let list = [person(1, '나주인', { isAdmin: true }), person(2, '이동료')];
  const { page, tell } = await admin(t, appTable(() => list));
  await row(page, '이동료');
  const guard = () => { const e = finger(inTop(page, '앱 관리자')); page.propsOf(top(page).querySelectorAll('.sheet-group')[0].parentNode).onClickCapture(e); return e.stopped; };
  assert.equal(guard(), false, '막 연 시트는 막지 않음');
  list = [list[0], { ...list[1], isAdmin: true }];
  await tell();
  assert.ok(inTop(page, '앱 관리자 해제'));
  assert.equal(guard(), true);
});

test('회사 관리자에서 막 내려왔으면(서버의 not_org_admin) 회사 것만 빼고 보여요', async (t) => {
  const { page } = await admin(t, appTable(() => [person(1, '나주인', { isAdmin: true })], { 'GET /api/org': orgOf('sub', [member(1, '나주인', { role: 'sub' })]), 'GET /api/org/pending': () => { throw Object.assign(new Error('회사 관리자만 할 수 있어요.'), { code: 'not_org_admin', status: 403 }); } }));
  assert.match(page.text(), /사람 1명/);
  assert.doesNotMatch(page.text(), /회사 워크스페이스만 쓰는 사람/);
});

test('대표를 넘긴 답이 화면을 나간 뒤 오면 다른 화면을 닫지 않아요', async (t) => {
  const sent = defer();
  const { page, said, props } = await admin(t, orgTable([member(1, '나주인', { role: 'main' }), member(2, '이동료')], { 'PATCH /api/org/admins/main/2': () => sent.wait }), BOSS);
  await page.press(/^관리자1명$/);
  await page.press(/^대표 권한 넘기기$/);
  await tap(page, inTop(page, '이동료'));
  await tap(page, inTop(page, '대표 권한 넘기기'));
  await page.open(() => null, props);
  await page.run(() => sent.ok({}));
  assert.ok(!said.some((x) => x.back));
});

test('회사 워크스페이스만 쓰던 사람을 서브 관리자로 지정하거나 대표를 넘길 때 전체 워크스페이스에도 들어간다고 말해요', async (t) => {
  const members = [member(1, '나주인', { role: 'main' }), member(2, '이동료', { companyOnly: true }), member(3, '박서준')];
  const { page } = await admin(t, orgTable(members), BOSS);
  const says = /전체 워크스페이스에도 들어가요\./;
  await row(page, '이동료');
  await tap(page, inTop(page, '서브 관리자로 지정'));
  assert.match(top(page).textContent, says);
  await tap(page, inTop(page, '취소'));
  await row(page, '박서준');
  await tap(page, inTop(page, '서브 관리자로 지정'));
  assert.doesNotMatch(top(page).textContent, says);
  await tap(page, inTop(page, '취소'));
  await page.press(/^관리자1명$/);
  await page.press(/^서브 관리자로 지정$/);
  assert.doesNotMatch(top(page).textContent, says);
  await tap(page, inTop(page, '이동료'));
  assert.match(top(page).textContent, says);
  await tap(page, inTop(page, '박서준'));
  assert.doesNotMatch(top(page).textContent, says);
  await tap(page, inTop(page, '닫기'));
  await page.press(/^대표 권한 넘기기$/);
  await tap(page, inTop(page, '이동료'));
  assert.match(top(page).textContent, says);
});

test('안쪽 목록 셋: 많으면 60명씩 그리고 찾기 칸이 있으며, 적으면 찾기 칸이 없어요', async (t) => {
  const many = Array.from({ length: 3000 }, (_, i) => i + 2);
  for (const [name, link, table, me, find] of [
    ['회사 워크스페이스만', /^회사 워크스페이스만 쓰는 사람3,000명$/, orgTable([member(1, '나주인', { role: 'main', canScope: false }), ...many.map((i) => member(i, `동료${i}`, { companyOnly: true })), member(9001, '더할이')]), BOSS, '회사 워크스페이스만 쓸 사람 선택'],
    ['숨긴 계정', /^구성원 목록에서 숨긴 계정3,000명$/, appTable(() => [person(1, '나주인', { isAdmin: true }), ...many.map((i) => person(i, `동료${i}`, { hidden: true }))]), ADMIN, '숨길 사람 선택'],
    ['사용 중지', /^사용 중지3,000명$/, appTable(() => [person(1, '나주인', { isAdmin: true }), ...many.map((i) => person(i, `동료${i}`, { status: 'disabled' }))]), ADMIN, ''],
  ]) await t.test(name, async (t) => {
    const { page } = await admin(t, table, me);
    await page.press(link);
    const rows = () => inside(page).querySelectorAll('.ua-row').map((x) => x.textContent);
    assert.equal(rows().length, 60);
    if (find) assert.ok(inside(page).textContent.indexOf(find) < inside(page).textContent.indexOf('동료2'), '더하는 줄은 끝까지 내리지 않게 위에');
    const type = (value) => page.run(() => page.propsOf(inside(page).querySelector('input')).onChange({ target: { value } }));
    await type('동료2999');
    assert.equal(rows().length, 1);
    await type('없는말');
    assert.match(inside(page).textContent, /‘없는말’에 맞는 사람이 없어요/);
  });
  await t.test('적을 때', async (t) => {
    const { page } = await admin(t, appTable(() => [person(1, '나주인', { isAdmin: true }), person(2, '이동료', { status: 'disabled' })]));
    await page.press(/^사용 중지1명$/);
    assert.equal(inside(page).querySelectorAll('input').length, 0);
  });
});

test('사람 목록의 내 줄에는 "나"가 먼저, 시트에는 맡은 일까지 모두', async (t) => {
  const { page } = await admin(t, appTable(() => [person(1, '나주인', { isAdmin: true, title: '대표' }), person(2, '이동료', { isAdmin: true })]));
  assert.match(page.text(), /나주인나u1@.*이동료앱 관리자u2@/);
  await row(page, '나주인');
  assert.match(top(page).textContent, /나 · 앱 관리자 · 대표/);
});

// ---------- 신고 관리
const rep = (id, over = {}) => ({ id, kind: 'user', reason: id === 31 ? 'spam' : 'harassment', status: 'new', createdAt: '2026-12-20T00:00:00Z', targetName: `대상${id}`, targetDeleted: false, excerpt: '', reporterId: 5, reporterName: '신고이', targetUserId: 7, note: '', resolutionNote: '', reviewerId: null, reviewerName: '', version: 1, ...over });
const SAVE = 'PATCH /api/admin/reports/31';
const moved = () => Object.assign(new Error('바뀜'), { code: 'report_version_changed', status: 409 });
const field = (page) => page.propsOf(top(page).querySelectorAll('textarea')[0]);
const write = (page, value) => page.run(() => field(page).onChange({ target: { value } }));
const pick = (page, value) => page.run(() => page.propsOf(top(page).querySelectorAll('.switch-row').find((x) => x.textContent.includes(value)).querySelector('input')).onChange({}));
const saveBtn = (page) => top(page).querySelectorAll('button').at(-1);
async function reports(t, table, items = [rep(31), rep(28)]) {
  rest(t);
  const net = fakeApi({ 'GET /api/admin/reports': { items, next: null, overdue: 0 }, ...table });
  const said = [];
  const page = await phone(t);
  await page.open(ReportsList, { api: net.api, admin: true, toast: (text) => said.push(text) });
  return { page, net, said, sent: () => net.calls.filter(([k]) => k === SAVE).map(([, b]) => b) };
}

test('신고 저장을 기다리다 다른 신고를 열면, 늦은 답이 그 시트를 닫거나 바꾸지 않아요', async (t) => {
  for (const [name, answer, say] of [
    ['저장됨', (s) => s.ok({ report: rep(31, { status: 'resolved', version: 2 }), overdue: 0 }), ''],
    ['부딪힘', (s) => s.no(moved()), '다른 관리자가 그사이 ‘검토 중’ 상태로 저장했어요. 확인하고 다시 저장해 주세요.'],
    ['끊김', (s) => s.no(new Error('연결이 끊겼어요.')), '연결이 끊겼어요.'],
  ]) await t.test(name, async (t) => {
    const wait = defer();
    const { page, said, sent } = await reports(t, { [SAVE]: () => wait.wait, 'GET /api/admin/reports?before=32': { items: [rep(31, { status: 'reviewing', version: 2 })], next: null } });
    await page.press(/대상31/);
    await pick(page, '처리 완료');
    await tap(page, saveBtn(page));
    await tap(page, inTop(page, '취소'));
    await page.press(/대상28/);
    assert.equal(field(page).value, '');
    await write(page, '28번에 쓰던 메모');
    await page.run(() => answer(wait));
    assert.match(top(page).textContent, /대상28/);
    assert.equal(field(page).value, '28번에 쓰던 메모');
    assert.deepEqual(said, [say].filter(Boolean), '저장되지 않은 것은 말없이 넘기지 않고, 저장된 것은 줄의 상태로 보임');
    if (!say) assert.match(page.all('.rep-state')[0].textContent, /처리 완료/);
    assert.equal(sent().length, 1);
  });
});

test('부딪힌 뒤 다시 저장: 손대지 않은 메모 칸에는 다른 관리자의 메모가 들어오고, 고친 메모는 그대로예요', async (t) => {
  for (const [name, mine, kept, says] of [['손대지 않음', null, '글을 지웠어요.', false], ['고침', '내가 쓴 메모', '내가 쓴 메모', true]]) await t.test(name, async (t) => {
    let n = 0;
    const { page, sent } = await reports(t, {
      [SAVE]: () => { n += 1; if (n === 1) throw moved(); return { report: rep(31, { status: 'resolved', version: 3 }), overdue: 0 }; },
      'GET /api/admin/reports?before=32': { items: [rep(31, { status: 'reviewing', version: 2, resolutionNote: '글을 지웠어요.' })], next: null },
    });
    await page.press(/대상31/);
    await pick(page, '처리 완료');
    if (mine) await write(page, mine);
    await tap(page, saveBtn(page));
    assert.match(top(page).textContent, /다시 저장해 주세요\./);
    assert.equal(/지금 저장된 메모: 글을 지웠어요\./.test(top(page).textContent), says);
    assert.equal(field(page).value, kept);
    await tap(page, saveBtn(page));
    assert.deepEqual(sent().at(-1), { status: 'resolved', version: 2, resolutionNote: kept });
  });
});

test('다른 관리자가 같은 상태로 먼저 처리했으면 다시 저장하라고 하지 않고, 상태를 바꾸면 그때 말해요', async (t) => {
  const { page } = await reports(t, { [SAVE]: () => { throw moved(); }, 'GET /api/admin/reports?before=32': { items: [rep(31, { status: 'resolved', version: 2, resolutionNote: '글을 지웠어요.' })], next: null } });
  await page.press(/대상31/);
  await pick(page, '처리 완료');
  await tap(page, saveBtn(page));
  assert.match(top(page).textContent, /다른 관리자가 먼저 처리했어요\./);
  assert.doesNotMatch(top(page).textContent, /다시 저장해 주세요/);
  assert.equal(page.propsOf(saveBtn(page)).disabled, true);
  await pick(page, '검토 중');
  assert.match(top(page).textContent, /‘처리 완료’ 상태로 저장했어요\. 확인하고 다시 저장해 주세요\./);
  assert.equal(page.propsOf(saveBtn(page)).disabled, false);
});

test('사용 중지가 부딪혀도 손대지 않은 메모가 다른 관리자의 메모를 지우지 않아요', async (t) => {
  const now = rep(31, { status: 'reviewing', version: 2, resolutionNote: '글을 지웠어요.', canSuspend: true, targetStatus: 'active' });
  const { page } = await reports(t, { 'POST /api/admin/reports/31/suspend': { changed: false, report: now, overdue: 0 } }, [rep(31, { canSuspend: true, targetStatus: 'active' })]);
  await page.press(/대상31/);
  await page.press(/^사용 중지$/);
  await tap(page, saveBtn(page));
  assert.equal(field(page).value, '글을 지웠어요.');
});

test('나에 대한 신고(신고한 사람이 빠진 답)는 그 줄만 없고 처리할 수 있어요. 남에 대한 신고에는 그대로 있어요', async (t) => {
  const own = rep(31, { targetUserId: 1, targetName: '나주인', reporterId: '', reporterName: '', canSuspend: false, roomId: null, messageId: null, kind: 'message', excerpt: '발췌 글' });
  const { page, sent } = await reports(t, { [SAVE]: (b) => ({ report: { ...own, status: b.status, version: 2 }, overdue: 0 }) }, [own, rep(28)]);
  await page.press(/나주인/);
  assert.match(top(page).textContent, /나주인님의 메시지\(신고한 사람이 옮긴 글\)발췌 글/);
  assert.doesNotMatch(top(page).textContent, /신고한 사람(?!이 옮긴)|사용자 $|undefined|null|참고 번호/);
  await pick(page, '처리 완료');
  await tap(page, saveBtn(page));
  assert.deepEqual(sent(), [{ status: 'resolved', version: 1, resolutionNote: '' }]);
  await page.press(/대상28/);
  assert.match(top(page).textContent, /신고한 사람신고이/);
});

test('신고한 사람이 탈퇴한 신고(D-50)는 이름 자리에 삭제된 계정. 처리는 그대로 할 수 있어요', async (t) => {
  const left = rep(31, { reporterId: '', reporterName: '', reporterDeleted: true });
  const { page, sent } = await reports(t, { [SAVE]: (b) => ({ report: { ...left, status: b.status, version: 2 }, overdue: 0 }) }, [left]);
  await page.press(/대상31/);
  assert.match(top(page).textContent, /신고한 사람삭제된 계정/);
  await pick(page, '처리 완료');
  await tap(page, saveBtn(page));
  assert.deepEqual(sent(), [{ status: 'resolved', version: 1, resolutionNote: '' }]);
});

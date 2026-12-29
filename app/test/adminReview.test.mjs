// 신고 관리·관리자 화면의 독립 검토 지적(12-24)과 앱 관리자 본인에 대한 신고(D-36). Mac 화면. 폰은 mobile/test/admin-review.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeApi, loadMac, mac } from './support/macScreen.mjs';
import { userRowsKey } from '../src/lib/org.js';

const mods = await loadMac({ Settings: 'src/dialogs/Settings.jsx', ReportHistory: 'src/components/ReportHistory.jsx' });
const noop = () => {};
const rep = (over = {}) => ({ id: 7, kind: 'user', reason: 'spam', status: 'new', version: 1, createdAt: '2026-12-20T00:00:00Z', reporterId: 3, reporterName: '윤서아', targetUserId: 5, targetName: '송태오', targetDeleted: false, targetStatus: 'active', canSuspend: false, roomId: null, messageId: null, excerpt: '', note: '', resolutionNote: '', reviewerId: null, reviewerName: '', ...over });
const SAVE = 'PATCH /api/admin/reports/7';
const moved = () => Object.assign(new Error('바뀜'), { code: 'report_version_changed' });
async function open(t, items, over = {}) {
  const net = fakeApi({ 'GET /api/admin/reports': { items, next: null, overdue: 0 }, ...over });
  const said = [];
  const page = await mac(t, mods, { room: { api: net.api } });
  await page.open(mods.ReportHistory, { api: net.api, admin: true, onToast: (text) => said.push(text) });
  await page.on('.rep-toggle', 'onClick');
  return { net, page, said, sent: () => net.calls.filter(([k]) => k === SAVE).map(([, b]) => b) };
}
const pick = (page, name) => page.run(() => page.propsOf(page.all('[role="radio"]').find((x) => x.textContent === name)).onClick({}));
const save = (page) => page.run(() => { page.propsOf(page.all('form')[0]).onSubmit({ preventDefault() {} }); });
const memo = (page) => page.propsOf(page.all('textarea')[0]).value;

test('부딪힌 뒤 다시 저장: 손대지 않은 메모 칸에는 다른 관리자의 메모가 들어오고, 고친 메모는 그대로', async (t) => {
  for (const [name, mine, kept] of [['손대지 않음', null, '글을 지웠어요.'], ['고침', '내가 쓴 메모', '내가 쓴 메모']]) await t.test(name, async (t) => {
    let n = 0;
    const { page, sent } = await open(t, [rep()], {
      [SAVE]: () => { n += 1; if (n === 1) throw moved(); return { report: rep({ status: 'resolved', version: 3 }), overdue: 0 }; },
      'GET /api/admin/reports?before=8': { items: [rep({ status: 'reviewing', version: 2, resolutionNote: '글을 지웠어요.' })], next: null },
    });
    await pick(page, '처리 완료');
    if (mine) await page.type('textarea', mine);
    await save(page);
    assert.match(page.text(), /다시 저장해 주세요\./);
    assert.equal(memo(page), kept);
    await save(page);
    assert.deepEqual(sent().at(-1), { status: 'resolved', version: 2, resolutionNote: kept });
  });
});

test('다른 관리자가 같은 상태로 먼저 처리했으면 다시 저장하라고 하지 않음', async (t) => {
  const { page } = await open(t, [rep()], { [SAVE]: () => { throw moved(); }, 'GET /api/admin/reports?before=8': { items: [rep({ status: 'resolved', version: 2 })], next: null } });
  await pick(page, '처리 완료');
  await save(page);
  assert.match(page.text(), /다른 관리자가 먼저 처리했어요\./);
  assert.doesNotMatch(page.text(), /다시 저장해 주세요/);
});

test('저장을 기다리다 줄을 접었는데 저장되지 않았으면 알림 줄로 알림', async (t) => {
  let no;
  const { page, said } = await open(t, [rep()], { [SAVE]: () => new Promise((_, j) => { no = j; }), 'GET /api/admin/reports?before=8': { items: [rep({ status: 'reviewing', version: 2 })], next: null } });
  await pick(page, '처리 완료');
  await save(page);
  await page.on('.rep-toggle', 'onClick');
  await page.run(() => no(moved()));
  assert.deepEqual(said, ['다른 관리자가 그사이 ‘검토 중’ 상태로 저장했어요. 확인하고 다시 저장해 주세요.']);
});

test('나에 대한 신고(신고한 사람이 빠진 답)는 그 줄만 없음', async (t) => {
  for (const [over, want] of [[{ reporterId: '', reporterName: '' }, false], [{}, true], [{ reporterName: '' }, true]]) await t.test(JSON.stringify(over), async (t) => {
    const { page } = await open(t, [rep(over)]);
    assert.equal(page.all('dt').some((x) => x.textContent === '신고한 사람'), want);
    assert.doesNotMatch(page.text(), /undefined|null|\{id\}/);
  });
});

test('신고한 사람이 탈퇴한 신고(D-50)는 이름 자리에 삭제된 계정. 처리는 그대로 할 수 있음', async (t) => {
  const left = rep({ reporterId: '', reporterName: '', reporterDeleted: true });
  const { page, sent } = await open(t, [left], { [SAVE]: (b) => ({ report: { ...left, status: b.status, version: 2 }, overdue: 0 }) });
  const at = page.all('dt').findIndex((x) => x.textContent === '신고한 사람');
  assert.equal(page.all('dd')[at]?.textContent, '삭제된 계정');
  await pick(page, '처리 완료');
  await save(page);
  assert.equal(sent().at(-1).status, 'resolved');
});

test('회사 워크스페이스만 쓰던 사람을 서브 관리자로 고르거나 대표를 넘길 때 전체 워크스페이스에도 들어간다고 말함', async (t) => {
  const m = (id, name, over = {}) => ({ id, name, email: `u${id}@example.com`, title: '', role: null, ...over });
  const members = [m(1, '김하늘', { role: 'main' }), m(2, '이동료', { companyOnly: true }), m(3, '박서준')];
  const net = fakeApi({ 'GET /api/org/pending': { users: [] } });
  const page = await mac(t, mods, { room: { api: net.api } });
  await page.open(mods.Settings, { user: { id: 1, name: '김하늘', email: 'u1@example.com', features: {} }, serverUrl: 'https://room.example.com', prefs: {}, rooms: [], initialTab: 'users', onClose: noop, onUser: noop, onPrefs: async (p) => p, onToast: noop, onLogout: noop, onOrgRefresh: noop,
    org: { domain: 'example.com', isPublic: false, me: { orgAdmin: true, orgRole: 'main', canAppoint: true }, settings: { autoApprove: false }, admins: [members[0]], members } });
  const says = /전체 워크스페이스에도 들어가요\./;
  await page.press(/서브 관리자 추가/);
  const choose = (name) => page.run(() => page.propsOf(page.all('[role="radio"]').find((x) => x.textContent.includes(name))).onClick({}));
  await choose('박서준');
  assert.doesNotMatch(page.text(), says);
  await choose('이동료');
  assert.match(page.text(), says);
  await page.press(/^취소$/);
  await page.press(/^대표 인계$/);
  const hand = (i) => page.run(() => page.propsOf(page.all('button').filter((b) => b.textContent === '넘기기')[i]).onClick({}));
  await hand(1);
  assert.doesNotMatch(page.text(), says);
  await page.press(/^취소$/);
  await hand(0);
  assert.match(page.text(), says);
});

// 화면을 듣는 사람: 결과를 알림 줄 없이 화면 읽기에만, 확인 창이 닫힌 뒤 한 번(폰은 mobile/test/users-admin.test.mjs)
test('가입 승인·거절·모두 승인의 결과를 화면 읽기에 한 번 알림. 보이는 알림은 없고 실패는 오류 줄만', async (t) => {
  const u = (id, name, over = {}) => ({ id, name, email: `u${id}@example.com`, domain: 'example.com', title: '', status: 'active', createdAt: '2026-12-01T00:00:00Z', ...over });
  const make = async (t, table = {}) => {
    let users = [u(1, '김하늘', { isAdmin: true }), u(6, '표지훈', { status: 'pending' }), u(7, '서가온', { status: 'pending' })];
    const done = (id) => () => { users = users.filter((x) => x.id !== id); return {}; };
    const net = fakeApi({ 'GET /api/admin/users': () => ({ users }), 'GET /api/admin/settings': { settings: { signupApproval: true, allowedDomain: 'example.com' } }, 'POST /api/admin/users/6': done(6), 'POST /api/admin/users/7': done(7), ...table });
    const page = await mac(t, mods, { room: { api: net.api } });
    const said = [];
    await page.open(mods.Settings, { user: { id: 1, name: '김하늘', email: 'u1@example.com', isAdmin: true, features: {} }, serverUrl: 'https://room.example.com', prefs: {}, rooms: [], initialTab: 'users', onClose: noop, onUser: noop, onPrefs: async (p) => p, onToast: (x) => said.push(x), onLogout: noop, onOrgRefresh: noop });
    const click = (name, from = page.all('button')) => page.run(() => page.propsOf(from.find((b) => b.textContent.startsWith(name))).onClick({}));
    const yes = (name) => click(name, page.all('.modal-foot')[0].querySelectorAll('button'));
    return { page, said, click, yes, heard: () => page.all('.sr-only[role="status"]').map((x) => x.textContent).join('') };
  };
  await t.test('승인, 이어서 거절', async (t) => {
    const { said, click, yes, heard } = await make(t);
    assert.equal(heard(), '');
    await click('승인');
    assert.equal(heard(), '표지훈 님을 승인했어요.');
    await click('거절');
    assert.equal(heard(), '', '확인 창이 열리면 비움');
    await yes('거절');
    assert.equal(heard(), '서가온님의 신청을 거절했어요.');
    assert.deepEqual(said, []);
  });
  await t.test('모두 승인', async (t) => {
    const { said, click, yes, heard } = await make(t);
    await click('모두 승인');
    await yes('모두 승인');
    assert.equal(heard(), '2명을 승인했어요.');
    assert.deepEqual(said, []);
  });
  await t.test('실패', async (t) => {
    const { page, click, heard } = await make(t, { 'POST /api/admin/users/6': () => { throw new Error('연결이 끊겼어요.'); } });
    await click('승인');
    assert.equal(heard(), '');
    assert.match(page.text(), /연결이 끊겼어요\./);
  });
});

test('이어 누름 막기: 앱 관리자가 받은 사람도 숨김이 바뀌면 줄 이름표가 바뀜', () => {
  const key = (over) => userRowsKey([], [{ id: 2, status: 'active', ...over }], null);
  assert.notEqual(key({}), key({ hidden: true }));
  assert.notEqual(key({}), key({ selfHidden: true }));
});

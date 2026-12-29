// 폰 설정·관리 화면에서 찾은 문제(전체 점검 2026-12-22, PA7·DP). 화면을 그려 누르고 적으며 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { load, phone, quietRoom } from './support/screen.mjs';
import { i18nFor } from '../../app/core/i18n/index.mjs';
import { fakeApi } from '../../app/test/support/fakeApi.mjs';
import { dateText } from '../../app/src/lib/format.js';

// 화면은 첫 시험 앞에서 모두 읽어요(시험 사이에서 기다리면 앞 시험이 끝난 줄 알고 vite 가 먼저 닫혀요).
const reports = await load('ui/ReportsBlocks.jsx');
const admin = await load('ui/OrgAdmin.jsx');
const consent = await load('ui/AiConsentSettings.jsx');
const me = await load('ui/Me.jsx');
const report = (over = {}) => ({ id: 7, kind: 'message', reason: 'spam', status: 'new', version: 1, createdAt: '2026-12-20T00:00:00Z', reporterId: 3, reporterName: '윤서아', targetUserId: 5, targetName: '송태오', targetDeleted: false, roomId: 4, messageId: 120, excerpt: '광고예요', note: '', resolutionNote: '', reviewerId: null, reviewerName: '', ...over });

const choose = (page, name) => page.run(() => { const at = page.all('.rep-review')[0].querySelectorAll('label').find((x) => x.textContent === name); page.propsOf(at.querySelector('input')).onChange({}); });

test('PA7-37 신고 관리: 이름으로 보이고 저장하면 알리며, 먼저 바뀐 신고는 다시 읽어 적던 메모로 이어 저장한다', async (t) => {
  const said = [];
  let version = 2;
  const net = fakeApi({
    'GET /api/admin/reports': { items: [report()], next: null, overdue: 0 },
    'GET /api/admin/reports?before=8': () => ({ items: [report({ status: 'reviewing', version })], next: null, overdue: 0 }),
    'PATCH /api/admin/reports/7': (b) => { if (b.version !== version) throw Object.assign(new Error('바뀜'), { code: 'report_version_changed' }); version += 1; return { report: report({ status: b.status, version }), overdue: 0 }; },
  });
  const page = await phone(t);
  await page.open(reports.ReportsList, { api: net.api, admin: true, toast: (x) => said.push(x) });
  await page.press(/^스팸·사기메시지 · 송태오/);
  assert.match(page.text(), /신고한 사람윤서아/);
  assert.doesNotMatch(page.text(), /사용자 3|\(5\)/);
  await choose(page, '처리 완료');
  await page.type('textarea', '내 메모');
  await page.press(/^저장$/);
  assert.match(page.text(), /다른 관리자가 그사이 ‘검토 중’ 상태로 저장했어요/);
  await page.press(/^저장$/);
  assert.equal(net.calls.at(-1)[1].resolutionNote, '내 메모');
  assert.doesNotMatch(said.join(), /저장했어요/, '바뀐 상태는 줄에 보여요(S2M-05)');
  assert.match(page.text(), /처리 완료/);
});

test('PA7-36 내 신고: 누구를 신고했는지 보이고, 이어 읽기 실패는 목록 끝에서 알린다', async (t) => {
  let ok = false;
  let see;
  const before = globalThis.IntersectionObserver;
  globalThis.IntersectionObserver = class { constructor(fn) { see = () => fn([{ isIntersecting: true }]); } observe() {} disconnect() {} };
  t.after(() => { globalThis.IntersectionObserver = before; });
  const net = fakeApi({
    'GET /api/reports': { items: [report()], next: 7 },
    'GET /api/reports?before=7': () => { if (!ok) throw new Error('끊김'); return { items: [report({ id: 6, targetName: '한지민' })], next: null }; },
  });
  const page = await phone(t);
  await page.open(reports.ReportsList, { api: net.api });
  assert.match(page.text(), /스팸·사기메시지 · 송태오/);
  assert.doesNotMatch(page.text(), /회사 관리자가 정해요/);
  await page.run(async () => { see(); });
  const all = page.text();
  assert.ok(all.indexOf('불러오지 못했어요') > all.indexOf('송태오'), '목록 아래에 있어야 해요');
  ok = true;
  await page.press(/다시 시도/);
  assert.match(page.text(), /한지민/);
});

test('신고 줄은 까닭이 제목이고, 번호와 기록 삭제는 자세히에만. 내 신고에서는 처리한 사람을 말하지 않는다', async (t) => {
  const own = report({ id: 31, status: 'reviewing', expiresAt: '2027-03-01T03:00:00Z', reviewerId: 9, reviewerName: '김하늘' });
  const page = await phone(t);
  await page.open(reports.ReportsList, { api: fakeApi({ 'GET /api/reports': { items: [own], next: null } }).api });
  assert.doesNotMatch(page.text(), /31|기록 삭제|정리 예정|3월 1일/);
  await page.press(/^스팸·사기메시지 · 송태오/);
  const sheet = page.all('.sheet').at(-1).textContent;
  for (const x of ['스팸·사기', '송태오님의 메시지광고예요', '종류메시지 신고', '신고 번호#31', '신고한 때', `기록 삭제${dateText('2027-03-01T03:00:00Z')} 이후`]) assert.ok(sheet.includes(x), `${x}: ${sheet}`);
  assert.doesNotMatch(page.text(), /김하늘|윤서아|담당자/);
  assert.deepEqual(page.all('.rpt-track')[0].querySelectorAll('li').map((x) => [x.className, !!x.querySelector('svg'), x.getAttribute('aria-current')]), [['done', true, null], ['now', false, 'step'], ['', false, null]]);
});

test('신고 처리: 한 화면에서 두 번 눌러도 한 번만 보내고, 실패하면 적던 것을 그대로 두고 까닭을 말한다', async (t) => {
  let fail; const sent = new Promise((_, no) => { fail = no; });
  const net = fakeApi({ 'GET /api/admin/reports': { items: [report({ note: '여러 채널에 올렸어요' })], next: null, overdue: 0 }, 'PATCH /api/admin/reports/7': () => sent });
  const page = await phone(t);
  await page.open(reports.ReportsList, { api: net.api, admin: true });
  await page.press(/^스팸·사기메시지 · 송태오/);
  const text = page.all('.sheet').at(-1).textContent;
  assert.match(text, /송태오님의 메시지\(신고한 사람이 옮긴 글\)광고예요신고한 사람의 설명여러 채널에 올렸어요처리 상태/, '신고한 글이 먼저');
  assert.equal(page.all('.rep-more')[0].hasAttribute('open'), false, '번호와 사람은 접혀 있음');
  await choose(page, '검토 중');
  const save = page.propsOf(page.all('button').find((b) => b.textContent === '저장'));
  await page.run(() => { save.onClick({}); save.onClick({}); });
  assert.equal(net.count('PATCH /api/admin/reports/7'), 1);
  await page.run(() => fail(new Error('연결이 끊겼어요.')));
  assert.match(page.text(), /연결이 끊겼어요\./);
  assert.equal(page.all('.rep-review')[0].querySelectorAll('label').find((x) => page.propsOf(x.querySelector('input')).checked).textContent, '검토 중');
});

const roomOf = (net) => quietRoom({ api: net.api });

test('PA7-41 대표 넘기기: 확인 시트가 나는 일반 구성원이 되고 혼자 되돌릴 수 없다고 말한다', async (t) => {
  const org = { domain: 'example.com', isPublic: false, me: { orgAdmin: true, canAppoint: true, orgRole: 'main' }, settings: {}, admins: [{ id: 1, name: '김하늘', email: 'a@example.com', role: 'main' }], members: [{ id: 1, name: '김하늘', role: 'main' }, { id: 2, name: '박서준', email: 'b@example.com' }] };
  const net = fakeApi({ 'GET /api/org': org, 'GET /api/org/pending': { users: [] } });
  const page = await phone(t);
  await page.open(admin.UsersAdminPage, { room: roomOf(net), me: { id: 1, email: 'a@example.com', orgAdmin: true }, toast() {} });
  await page.press(/^관리자1명$/);
  await page.press(/^대표 권한 넘기기$/);
  await page.run(() => page.propsOf(page.all('.sheet').at(-1).querySelectorAll('.ua-row').find((b) => /박서준/.test(b.textContent))).onClick({}));
  assert.match(page.text(), /나는 일반 구성원이 돼요\./);
  assert.match(page.text(), /다시 넘겨야 되돌릴 수 있어요/);
});

test('PA7-39·40 사용자 관리: 이미 처리된 신청은 줄을 지우고 알리며, 회사 정보만 못 읽으면 그렇다고 말한다', async (t) => {
  const said = [];
  let done = false;
  let orgOk = false;
  const net = fakeApi({
    'GET /api/org': () => { if (!orgOk) throw new Error('끊김'); return { isPublic: true }; },
    'GET /api/admin/users': () => ({ users: [{ id: 1, name: '김하늘', email: 'a@example.com', domain: 'example.com', status: 'active' }, ...(done ? [] : [{ id: 9, name: '한지민', email: 'c@gmail.com', domain: 'gmail.com', status: 'pending' }])] }),
    'GET /api/admin/settings': { settings: { signupApproval: true, allowedDomain: 'example.com' } },
    'GET /api/admin/audit?limit=100': () => { throw new Error('끊김'); },
    'POST /api/admin/users/9': () => { done = true; throw Object.assign(new Error('이미'), { code: 'not_pending' }); },
  });
  const page = await phone(t);
  await page.open(admin.UsersAdminPage, { room: roomOf(net), me: { id: 1, email: 'a@example.com', isAdmin: true }, toast: (x) => said.push(x) });
  assert.match(page.text(), /회사 정보를 불러오지 못했어요/);
  assert.match(page.text(), /바꾼 기록/);
  await page.press(/^승인$/);
  assert.match(said.join(), /다른 관리자가 이미 처리했어요/);
  assert.doesNotMatch(page.text(), /한지민/);
  assert.equal(net.calls.find(([k]) => k === 'POST /api/admin/users/9')[1].from, 'pending');
  orgOk = true;
  await page.press(/다시 시도/);
  assert.doesNotMatch(page.text(), /회사 정보를 불러오지 못했어요/);
});

test('PA7-31 임시 비밀번호: 바깥을 누르거나 닫기 단추로는 닫히지 않는다', async (t) => {
  const net = fakeApi({
    'GET /api/org': { isPublic: true }, 'GET /api/admin/settings': { settings: { signupApproval: true, allowedDomain: '' } }, 'GET /api/admin/audit?limit=100': { entries: [] },
    'GET /api/admin/users': { users: [{ id: 9, name: '한지민', email: 'c@gmail.com', domain: 'gmail.com', status: 'active', canResetPassword: true }] },
    'POST /api/admin/users/9/reset-password': { tempPassword: 'abcd-1234', expiresAt: null },
  });
  const page = await phone(t);
  await page.open(admin.UsersAdminPage, { room: roomOf(net), me: { id: 1, email: 'a@example.com', isAdmin: true }, toast() {} });
  await page.press(/^한한지민/);
  await page.press(/^비밀번호 재설정/);
  await page.press(/^(비밀번호 )?재설정$/);
  assert.match(page.text(), /abcd-1234/);
  assert.equal(page.all('.sheet').at(-1).querySelectorAll('[data-close]').length, 0);
});

test('PA7-42 받은 의견: 새 것만은 서버에 물어 뒤쪽의 새 의견도 나오고, 지워진 의견은 목록에서 빠진다', async (t) => {
  const one = (id, status, title) => ({ id, status, title, kind: 'issue', body: '본문', files: [], createdAt: '2026-12-20T00:00:00Z', user: { name: '윤서아', email: 'b@example.com' } });
  const net = fakeApi({ 'GET /api/feedback': { items: [one(60, 'seen', '앞쪽')], next: 11 }, 'GET /api/feedback?status=new': { items: [one(3, 'new', '뒤쪽 새 의견')], next: null }, 'PATCH /api/feedback/3': () => { throw Object.assign(new Error('없음'), { code: 'no_feedback' }); } });
  const page = await phone(t);
  let opened = null;
  await page.open(admin.FeedbackAdminPage, { room: roomOf(net), toast() {}, onOpen: (x) => { opened = x; } });
  await page.press(/^새 것만$/);
  assert.match(page.text(), /뒤쪽 새 의견/);
  await page.press(/^뒤쪽 새 의견/);
  assert.equal(opened.id, 3);
});

test('에이전트에 보내는 자료: Mac 이 답하지 않아도 저장된 허용은 바로 보이고 끌 수 있다', async (t) => {
  const net = fakeApi({ 'GET /api/me/ai-consents': { grants: [{ provider: 'claude', scope: 'bot', roomId: 8, version: 1 }] } });
  const session = Object.assign(roomOf(net), { epoch: 1, user: { id: 1 }, remote: { info: () => new Promise(() => {}) } });
  const page = await phone(t);
  await page.open(consent.default, { session, user: { id: 1, email: 'a@example.com' }, rooms: [{ id: 8, title: '점심방', spaceId: 1, joined: true }], spaces: [{ id: 1, name: '가나다 팀' }], spaceId: 1, toast() {} });
  assert.match(page.text(), /불러오는 중/);
  await page.run(() => new Promise((r) => setTimeout(r, 1700)));
  assert.match(page.text(), /Claude Code/);
  assert.match(page.text(), /내 봇 요청과 요약/);
  assert.doesNotMatch(page.text(), /불러오는 중|연결을 확인하지 못해/);
});

test('PA7-22·23 에이전트에 보내는 자료: 바꾸지 못하면 화면을 두고 알리고, 고르기 시트는 지금 값을 눌러도 닫히며, 내부 번호가 없다', async (t) => {
  const said = [];
  const rows = [{ provider: 'claude', scope: 'context', roomId: 8, version: 1 }, { provider: 'claude', scope: 'context', roomId: 99, version: 1 }];
  const net = fakeApi({ 'GET /api/me/ai-consents': { grants: rows }, 'PUT /api/me/ai-consents': () => { throw new Error('끊김'); } });
  const session = Object.assign(roomOf(net), { epoch: 1, user: { id: 1 }, remote: { info: async () => ({ ais: [] }) } });
  const rooms = [{ id: 8, title: '점심방', spaceId: 1, joined: true }, { id: 9, title: '점심방', spaceId: 2, joined: true }, { id: 22, title: '박서준', dm: true, spaceId: 1, joined: true }];
  const page = await phone(t);
  await page.open(consent.default, { session, user: { id: 1, email: 'a@example.com' }, rooms, spaces: [{ id: 1, name: '가나다 팀' }, { id: 2, name: '제품팀' }], spaceId: 1, toast: (x) => said.push(x) });
  assert.doesNotMatch(page.text(), /#\d/);
  assert.match(page.text(), /나간 채널/);
  await page.press(/^채널 또는 다이렉트 메시지/);
  assert.match(page.text(), /# 점심방 · 가나다 팀/);
  assert.match(page.text(), /# 점심방 · 제품팀/);
  await page.press(/^철회/);
  assert.match(page.text(), /바꾸지 못했어요/);
  assert.deepEqual(said, [], '화면에 남는 말을 알림 줄로 한 번 더 하지 않음');
  assert.match(page.text(), /다른 사람이 부를 때/, '보던 화면이 그대로');
});

test('로그인한 기기: 이 기기는 마지막 사용 날짜가 아니라 지금 사용 중이다(Mac 과 같은 말)', async (t) => {
  const page = await phone(t);
  const devices = [{ id: 1, device: '내 iPhone', client: 'mobile', current: true, lastSeen: '2026-12-23T00:00:00Z' }, { id: 2, device: '내 Mac', client: 'mac', current: false, lastSeen: '2026-12-20T00:00:00Z' }];
  await page.open(me.DevicesPage, { room: roomOf(fakeApi({ 'GET /api/me/devices': { devices } })), toast() {}, onBack() {} });
  assert.match(page.text(), /내 iPhone이 기기폰 앱 · 지금 사용 중/);
  assert.match(page.text(), /내 MacMac 앱 · 마지막 사용/);
});

test('로그아웃된 기기: 같은 화면의 둘째 묶음에 남고(없으면 제목도 없음), 누르면 한 번 묻고 남은 글을 지우게 한다. 지우라고 했는지·없는지는 사실대로, 옛 서버면 없다', async (t) => {
  const page = await phone(t);
  const row = (id, device, state) => ({ id, device, client: 'mobile', state, createdAt: '2026-12-01T00:00:00Z', lastSeen: '2026-12-20T00:00:00Z' });
  const ended = [row('e1', '잃어버린 폰', 'kept'), row('e2', '집 폰', 'asked'), row('e3', '옛 폰', 'none')];
  const devices = [{ id: 'd1', device: '내 Mac', client: 'mac', current: true, lastSeen: '2026-12-23T00:00:00Z' }];
  const net = fakeApi({ 'GET /api/me/devices': () => ({ devices, ended }), 'DELETE /api/me/devices/e1': () => { ended[0] = row('e1', '잃어버린 폰', 'asked'); return { ok: true }; } });
  await page.open(me.DevicesPage, { room: roomOf(net), toast() {}, onBack() {} });
  const groups = () => page.all('.section').map((x) => [x.children.find((c) => c.tagName === 'H2')?.textContent || '', x.querySelector('.section-body').textContent]);
  const [[none, mine], [title, out], ...more] = groups();
  assert.deepEqual([none, title, more], ['', '로그아웃된 기기', []]);
  assert.match(mine, /^내 Mac이 기기Mac 앱 · 지금 사용 중$/);
  assert.match(out, /^잃어버린 폰마지막 사용 [^·]*집 폰앱을 열면 보내지 않은 글 삭제옛 폰보내지 않은 글 없음$/);
  assert.doesNotMatch(page.text(), /로그아웃됨/);
  assert.equal(page.all('button').filter((b) => /집 폰|옛 폰/.test(b.textContent)).map((b) => /옛 폰/.test(b.textContent)).join(), 'true', '이미 지우라고 한 줄만 눌리지 않음(남은 것이 없다는 말은 그 기기의 말이라 누를 수 있음)');
  await page.press(/^잃어버린 폰/);
  assert.match(page.text(), /잃어버린 폰에 남은 보내지 않은 글과 파일을 삭제할까요\?/);
  assert.doesNotMatch(page.text(), /이름 바꾸기/);
  await page.press(/^삭제$/);
  assert.match(groups()[1][1], /^잃어버린 폰앱을 열면 보내지 않은 글 삭제/);
  await page.open(me.DevicesPage, { room: roomOf(fakeApi({ 'GET /api/me/devices': { devices } })), toast() {}, onBack() {} });
  assert.deepEqual(groups().map(([x]) => x), ['']);
});

test('이름이 같은 기기가 둘이면 화면 읽기가 줄과 시트를 구별하게, 줄에 보이는 때를 이름에 이음. 보이는 글과 하나뿐인 기기는 그대로', async (t) => {
  const page = await phone(t);
  const row = (id, device, day, own) => ({ id, device, client: 'mobile', createdAt: `2026-12-0${day}T00:00:00Z`, lastSeen: `2026-12-1${day}T00:00:00Z`, ...own });
  const net = fakeApi({ 'GET /api/me/devices': { devices: [row('a', '폰', 1), row('b', '폰', 2), row('c', '혼자', 3)], ended: [row('e', '폰', 4, { state: 'kept' })] } });
  await page.open(me.DevicesPage, { room: roomOf(net), toast() {}, onBack() {} });
  const rows = () => page.all('.device-row'), lines = rows().map((x) => [...x.querySelectorAll('.note-sub')].map((s) => s.textContent).join(' · '));
  assert.deepEqual(rows().map((x) => x.getAttribute('aria-label')), [`폰 메뉴 · ${lines[0]}`, `폰 메뉴 · ${lines[1]}`, '혼자 메뉴', null], '로그아웃된 줄은 보이는 글을 그대로 읽어요');
  assert.match(lines[0], /마지막 사용 .* · 처음 로그인 /); assert.notEqual(lines[0], lines[1]);
  const sheet = () => { const box = page.all('.sheet').at(-1), title = box.querySelector('.sheet-title'); return [box.getAttribute('aria-label'), title.getAttribute('aria-label'), title.textContent]; };
  await page.on(rows()[1], 'onClick'); assert.deepEqual(sheet(), [`폰 ${lines[1]}`, `폰 ${lines[1]}`, '폰']);
  await page.press(/^그 기기에서 로그아웃$/); assert.deepEqual(sheet(), [`폰에서 로그아웃할까요? ${lines[1]}`, `폰에서 로그아웃할까요? ${lines[1]}`, '폰에서 로그아웃할까요?']); await page.press(/^취소$/);
  await page.on(rows()[3], 'onClick'); assert.equal(sheet()[0], `폰에 남은 보내지 않은 글과 파일을 삭제할까요? ${lines[3]}`); await page.press(/^취소$/);
  await page.on(rows()[2], 'onClick'); assert.deepEqual(sheet(), ['혼자', null, '혼자']);
});

test('받은 의견: 거르기를 바꾼 읽기가 실패하면 목록과 칩은 그대로 두고 한 번 알린다', async (t) => {
  const one = { id: 60, status: 'new', title: '앞쪽', kind: 'issue', body: '본문', files: [], createdAt: '2026-12-20T00:00:00Z', user: { name: '윤서아', email: 'b@example.com' } };
  const net = fakeApi({ 'GET /api/feedback': { items: [one], next: null }, 'GET /api/feedback?status=new': () => { throw new Error('연결이 끊겼어요.'); } });
  const said = [];
  const page = await phone(t);
  await page.open(admin.FeedbackAdminPage, { room: roomOf(net), toast: (x) => said.push(x), onOpen() {} });
  await page.press(/^새 것만$/);
  assert.match(page.text(), /앞쪽/);
  assert.deepEqual(said, ['연결이 끊겼어요.']);
  assert.match(page.all('.chat-chip.on')[0].textContent, /모든 상태/);
});

test('사용자 관리: 거절·관리자 지정·서브 관리자 회수의 확인이 실제대로 말하고, 바꾼 기록에 사실과 다른 줄이 없다', async (t) => {
  const net = fakeApi({
    'GET /api/org': { isPublic: true }, 'GET /api/admin/settings': { settings: { signupApproval: true, allowedDomain: '' } }, 'GET /api/admin/audit?limit=100': { entries: [{ id: 1, at: '2026-12-01T00:00:00Z', text: '기록 하나' }] },
    'GET /api/admin/users': { users: [{ id: 5, name: '박서준', email: 'p@acme.com', domain: 'acme.com', status: 'active', orgAdmin: true, orgRole: 'sub', orgHasMain: true }, { id: 6, name: '한지민', email: 'h@gmail.com', domain: 'gmail.com', status: 'pending' }] },
  });
  const page = await phone(t);
  await page.open(admin.UsersAdminPage, { room: roomOf(net), me: { id: 1, email: 'a@example.com', isAdmin: true }, toast() {} });
  await page.press(/^바꾼 기록$/);
  assert.match(page.text(), /기록 하나/);
  assert.doesNotMatch(page.text(), /나오지 않아요/);
  await page.press(/^거절$/);
  assert.match(page.text(), /거절할까요\?사용 중지 목록에서 다시 받아들일 수 있어요/);
  await page.press(/^취소$/);
  await page.press(/^박박서준/);
  await page.press(/^앱 관리자로 지정/);
  assert.match(page.text(), /모든 사용자와 서버 설정을 관리할 수 있게 돼요/);
  await page.press(/^취소$/);
  await page.press(/^박박서준/);
  await page.press(/^회사 관리자 회수/);
  assert.match(page.text(), /다시 지정하는 것은 회사 관리자만 할 수 있어요/);
});

test('회사 관리자 회수를 되돌리면, 바로 가입이 켜져 있던 때만 가입 방식이 바뀌었다고 알린다', async (t) => {
  for (const was of [true, false]) await t.test(`켜짐 ${was}`, async (t) => { // 화면을 하나씩 닫고 여는 것까지(한 시험에서 둘을 열면 뒷정리가 엉켜 타이머가 남아요)
    const lead = { id: 5, name: '박서준', email: 'p@acme.com', domain: 'acme.com', status: 'active', orgAdmin: true, orgRole: 'main', orgHasMain: true };
    const net = fakeApi({
      'GET /api/org': { isPublic: true }, 'GET /api/admin/settings': { settings: { signupApproval: true, allowedDomain: '' } }, 'GET /api/admin/audit?limit=100': { entries: [] }, 'GET /api/admin/users': { users: [lead] },
      'POST /api/admin/users/5': (b) => ({ user: lead, ...(b.orgAdmin === false && was ? { autoApproveOff: true } : {}) }),
    });
    const said = [];
    const page = await phone(t);
    await page.open(admin.UsersAdminPage, { room: roomOf(net), me: { id: 1, email: 'a@example.com', isAdmin: true }, toast: (text, _tone, _ms, action) => said.push({ text, action }) });
    await page.press(/^박박서준/);
    await page.press(/^회사 관리자 회수/);
    await page.press(/^회수$/);
    await page.run(() => said.at(-1).action.onClick());
    assert.equal(said.some((x) => /가입은 회사 관리자 승인으로 바뀌었어요/.test(x.text)), was);
  });
});

test('로그아웃: 이 폰에만 있는 쓰던 글이나 북마크가 있을 때만 사라진다고 한 문장으로 알린다', async (t) => {
  for (const [local, want] of [[{ drafts: true, bookmarks: true }, /이 폰에서 쓰던 글과 북마크는 삭제돼요/], [{ drafts: true }, /이 폰에서 쓰던 글은 삭제돼요/], [{ bookmarks: true }, /이 폰의 북마크는 삭제돼요/], [{}, null]]) await t.test(JSON.stringify(local), async (t) => { // 화면을 하나씩 닫고 여는 것까지(한 시험에서 둘을 열면 뒷정리가 엉켜 타이머가 남아요)
    const page = await phone(t);
    await page.open(me.default, { room: { ...roomOf(fakeApi({})), accounts: async () => [], onlyHere: () => ({ drafts: false, bookmarks: false, ...local }) }, push: null, user: { id: 1, name: '김하늘', email: 'a@example.com' }, org: null, onGo() {}, toast() {}, tab: true });
    await page.press(/^로그아웃$/);
    if (want) assert.match(page.text(), want); else assert.doesNotMatch(page.text(), /삭제돼요/);
  });
});

test('로그인 잠금 상자: 막혔다는 말만 바로 읽고, 1초마다 바뀌는 남은 시간은 알림 밖에 둔다(두 앱)', () => {
  for (const p of ['../src/ui/Auth.jsx', '../../app/src/components/Auth.jsx']) {
    const box = readFileSync(new URL(p, import.meta.url), 'utf8').match(/className="(?:m|au)-lockbox"[\s\S]*?role="timer"/)[0];
    assert.match(box, /<b role="alert">\{t\('auth\.login\.lockedTitle'\)\}<\/b>/, p);
    assert.equal(box.match(/role="alert"/g).length, 1, p);
  }
});

test('사진 맞추기: 폰의 이름에는 화살표 키 이야기가 없고, 바깥 글쇠판의 초점이 보인다', () => {
  const src = readFileSync(new URL('../src/ui/AccountPhoto.jsx', import.meta.url), 'utf8');
  const key = /className="crop-frame"[^>]*aria-label=\{t\('([^']+)'\)\}/.exec(src)[1];
  assert.doesNotMatch(i18nFor('ko').t(key), /화살표/);
  assert.doesNotMatch(i18nFor('en').t(key), /arrow/i);
  assert.match(readFileSync(new URL('../src/ui/settingsAccount.css', import.meta.url), 'utf8'), /\.crop-frame:focus-visible/);
});

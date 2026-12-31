// 설정·관리 화면에서 찾은 문제(전체 점검 2026-12-22, MA7·DM). 화면을 그려 누르고 적으며 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakeApi, loadMac, mac } from './support/macScreen.mjs';

const mods = await loadMac({ Settings: 'src/dialogs/Settings.jsx', MyStyle: 'src/components/MyStyleSettings.jsx', ReportHistory: 'src/components/ReportHistory.jsx' });
const noop = () => {};
const boss = { id: 1, name: '김하늘', email: 'boss@example.com', isAdmin: true, features: {} };
const open = (page, props) => page.open(mods.Settings, { user: boss, serverUrl: 'https://room.example.com', prefs: {}, org: null, rooms: [], onClose: noop, onUser: noop, onPrefs: async (p) => p, onToast: noop, onLogout: noop, ...props });

test('MA7-14 서버: 감사 기록을 읽지 못하면 "기록 없음"이 아니라 못 읽었다고 알리고, 서버 상태는 그대로 보인다', async (t) => {
  let ok = false;
  const net = fakeApi({ 'GET /api/admin/audit?limit=100': () => { if (!ok) throw new Error('서버에서 문제가 생겼어요.'); return { entries: [{ id: 1, at: '2026-12-01T00:00:00Z', text: '박서준 님을 앱 관리자로 정했어요.' }] }; } });
  const page = await mac(t, mods, { room: { api: net.api, serverAdminHealth: async () => ({ warnings: [], encrypted: true, lastBackup: '2026-12-20' }) } });
  await open(page, { initialTab: 'server' });
  assert.doesNotMatch(page.text(), /아직 남은 기록이 없어요/);
  assert.match(page.text(), /서버 상태/);
  assert.match(page.text(), /불러오지 못했어요/);
  ok = true;
  await page.press(/다시 시도/);
  assert.match(page.text(), /박서준 님을 앱 관리자로 정했어요/);
});

const agentsRoom = (over = {}) => ({
  checkAi: async () => ({ claude: { connected: true, available: true, login: 'ok' }, gemini: { connected: true, available: true, login: 'ok' } }),
  aiTools: async () => ({}), ...over,
});
const toasts = () => { const list = []; return { list, onToast: (text, _x, tone, action) => list.push({ text, tone, action }) }; };

test('MA7-04 에이전트: 연결을 끊으면 알리고, 알림에서 바로 되돌릴 수 있다', async (t) => {
  const calls = [];
  const page = await mac(t, mods, { room: agentsRoom({ disconnectLocalAgent: async (id) => { calls.push(['off', id]); }, connectLocalAgents: async (id) => { calls.push(['on', id]); return { connected: [id] }; } }) });
  const said = toasts();
  await open(page, { initialTab: 'ai', onToast: said.onToast });
  await page.press(/Gemini.* 메뉴/);
  await page.press(/^연결 끊기$/);
  assert.deepEqual(calls, [['off', 'gemini']]);
  assert.match(said.list[0].text, /Gemini.*연결을 끊었어요/);
  await page.run(() => said.list[0].action.run());
  assert.deepEqual(calls[1], ['on', 'gemini']);
});

test('에이전트: 끊기는 일이 있어 물었고 취소했으면 연결을 끊었다고 하지 않음', async (t) => {
  const page = await mac(t, mods, { room: agentsRoom({ disconnectLocalAgent: async () => false }) });
  const said = toasts();
  await open(page, { initialTab: 'ai', onToast: said.onToast });
  await page.press(/Gemini.* 메뉴/);
  await page.press(/^연결 끊기$/);
  assert.equal(said.list.length, 0);
});

test('MA7-04 에이전트: 연결 끊기가 실패하면 그 줄에 까닭이 보인다', async (t) => {
  let looks = 0;
  const page = await mac(t, mods, { room: agentsRoom({ checkAi: async () => { looks += 1; return agentsRoom().checkAi(); }, disconnectLocalAgent: async () => { looks = 0; throw new Error('지금은 바꿀 수 없어요.'); } }) });
  const said = toasts();
  await open(page, { initialTab: 'ai', onToast: said.onToast });
  await page.press(/Gemini.* 메뉴/);
  await page.press(/^연결 끊기$/);
  assert.match(page.text(), /지금은 바꿀 수 없어요/);
  assert.equal(said.list.length, 0);
  assert.equal(looks, 1, '실제로 끊겼을 수도 있어 다시 확인해요');
});

test('MA7-07 작업 공간 한도: 범위를 보여 주고, 벗어난 값은 말없이 되돌리지 않고 알린다', async (t) => {
  const saved = [];
  const page = await mac(t, mods, { room: {} });
  await open(page, { initialTab: 'rules', prefs: { limits: { perAskerPerHour: 10, totalPerHour: 30, concurrent: 2 } }, onPrefs: async (p) => { saved.push(p); return p; } });
  assert.match(page.text(), /1~4/);
  const box = page.all('input').find((x) => x.getAttribute('max') === '4');
  await page.type(box, '9');
  await page.on(box, 'onBlur');
  assert.match(page.text(), /1~4 사이로 입력해 주세요/);
  assert.equal(saved.length, 0);
  await page.type(box, '3');
  await page.on(box, 'onBlur');
  assert.doesNotMatch(page.text(), /사이로 적어 주세요/);
  assert.deepEqual(saved, [{ limits: { perAskerPerHour: 10, totalPerHour: 30, concurrent: 3 } }]);
});

test('메뉴를 바꾸면 새 화면은 맨 위부터 보인다', async (t) => {
  const page = await mac(t, mods, { room: { api: fakeApi({}).api } });
  await open(page, { initialTab: 'account' });
  const main = page.all('.set-main')[0];
  main.scrollTop = 480;
  await page.press(/^언어$/);
  assert.equal(main.scrollTop, 0);
});

test('서버: 감사 기록도 다른 묶음처럼 카드 안에 있다', async (t) => {
  const page = await mac(t, mods, { room: { api: fakeApi({ 'GET /api/admin/audit?limit=100': { entries: [{ id: 1, at: '2026-12-20T00:00:00Z', text: '윤서아님의 가입을 승인했어요.' }] } }).api, serverAdminHealth: async () => ({ warnings: [], encrypted: true }) } });
  await open(page, { initialTab: 'server', user: { ...boss, isAdmin: true } });
  assert.equal(page.all('.audit-list')[0].parentNode.className, 'set-rows');
});

test('MA7-16 비밀번호 바꾸기: 짧으면 칸 아래에 까닭이 있고, Enter 로 끝낸다', async (t) => {
  const net = fakeApi({ 'PATCH /api/me': () => ({ user: boss }) });
  const page = await mac(t, mods, { room: { api: net.api, serverInfo: async () => ({ passwordMin: 6 }) } });
  await open(page, { initialTab: 'account' });
  await page.press(/^비밀번호 바꾸기$/);
  assert.match(page.text(), /6자 이상/);
  await page.type('#s-cur', 'oldpass1');
  await page.type('#s-next', 'abc');
  // 칸마다 보기 단추(로그인 화면과 같음, PA7-26)
  const eyes = page.all('.au-eye');
  assert.equal(eyes.length, 3);
  await page.on(eyes[1], 'onClick');
  assert.deepEqual(['#s-cur', '#s-next'].map((q) => page.all(q)[0].type), ['password', 'text']);
  await page.type('#s-again', 'abc');
  assert.match(page.text(), /6자 이상/);
  await page.on('#s-pwform', 'onSubmit');
  assert.equal(net.count('PATCH /api/me'), 0);
  await page.type('#s-next', 'newpass1');
  await page.type('#s-again', 'newpass1');
  await page.on('#s-pwform', 'onSubmit');
  assert.equal(net.count('PATCH /api/me'), 1);
});

const company = { domain: 'example.com', isPublic: false, me: { orgAdmin: true, canAppoint: true }, admins: [{ id: 1, name: '김하늘', email: 'boss@example.com', role: 'main' }], members: [{ id: 1, name: '김하늘', email: 'boss@example.com', role: 'main' }, { id: 2, name: '박서준', email: 'park@example.com' }], settings: { homeSpaceId: 1 }, homeSpace: { id: 1, name: '가나다' }, homeSpaceId: 1 };

test('MA7-11 회사: 기본 워크스페이스를 바꾸면 아래 목록의 [기본] 표도 바로 따라간다', async (t) => {
  let home = 1;
  const spaces = () => ({ spaces: [{ id: 1, name: '가나다', home: home === 1, memberCount: 3, roomCount: 2 }, { id: 2, name: '디자인', home: home === 2, memberCount: 1, roomCount: 1 }] });
  const net = fakeApi({ 'GET /api/org/spaces': spaces, 'PUT /api/org/home': () => { home = 2; return { homeSpace: { id: 2, name: '디자인' } }; } });
  const page = await mac(t, mods, { room: { api: net.api } });
  await open(page, { initialTab: 'org', user: { ...boss, isAdmin: false, orgAdmin: true }, org: { ...company, homeChoices: [{ id: 2, name: '디자인' }] }, onOrgRefresh: async () => {} });
  const tagged = () => page.all('.member-name').filter((x) => /기본/.test(x.textContent)).map((x) => x.textContent);
  assert.match(tagged().join(), /가나다/);
  const before = net.count('GET /api/org/spaces');
  await page.press(/^바꾸기$/);
  await page.press(/^정하기$/);
  assert.ok(net.count('GET /api/org/spaces') > before);
  assert.match(tagged().join(), /디자인/);
});

test('MA7-12 대표 인계·MA7-13 회사 전용: 확인 글이 돌이킬 수 없는 것을 먼저 말한다', async (t) => {
  const page = await mac(t, mods, { room: { api: fakeApi({ 'GET /api/org/pending': { users: [] } }).api } });
  await open(page, { initialTab: 'users', user: { ...boss, isAdmin: false, orgAdmin: true }, org: company, onOrgRefresh: async () => {} });
  await page.press(/^대표 인계$/);
  await page.press(/^넘기기$/);
  assert.match(page.text(), /나는 일반 구성원이 돼요\./);
  assert.match(page.text(), /박서준 님이 다시 넘겨야 되돌릴 수 있어요/);
});

test('MA7-05 내 방식: 한 줄을 지우면 알리고, 알림에서 되돌린다', async (t) => {
  const item = { id: 'abcdef', when: { stageRole: '기획', position: 'any' }, produceKind: '시안', deciderRole: '디자인', doneKind: '' };
  const calls = [];
  const page = await mac(t, mods, { room: { myStyle: async () => ({ items: [item], mutedCount: 0, learn: true }), myStyleEdit: async (r) => { calls.push(r.op); return { items: r.op === 'restore' ? [item] : [], mutedCount: 0, learn: true }; } } });
  const said = toasts();
  await page.open(mods.MyStyle, { onToast: said.onToast });
  await page.press(/^삭제$/);
  assert.match(page.text(), /아직 저장한 내 방식이 없어요/);
  assert.match(said.list[0].text, /삭제했어요/);
  await page.run(() => said.list[0].action.run());
  assert.deepEqual(calls, ['remove', 'restore']);
  assert.match(page.text(), /시안/);
});

const pick = (page, name) => page.on(page.all('[role="radio"]').find((x) => x.textContent === name), 'onClick');
const report = (over = {}) => ({ id: 7, kind: 'message', reason: 'spam', status: 'new', version: 1, createdAt: '2026-12-20T00:00:00Z', reporterId: 3, reporterName: '윤서아', targetUserId: 5, targetName: '송태오', targetDeleted: false, roomId: 4, messageId: 120, bodyRev: 0, excerpt: '광고예요', note: '', resolutionNote: '', reviewerId: null, reviewerName: '', ...over });

test('MA7-15 신고 관리: 이름으로 보이고, 저장한 상태가 줄에 보이며, 거르던 중에도 줄이 말없이 사라지지 않는다', async (t) => {
  const said = toasts();
  const net = fakeApi({ 'GET /api/admin/reports': { items: [report()], next: null, overdue: 0 }, 'GET /api/admin/reports?status=new': { items: [report()], next: null, overdue: 0 }, 'PATCH /api/admin/reports/7': (b) => ({ report: report({ status: b.status, version: 2, reviewerId: 1, reviewerName: '김하늘' }), overdue: 0 }) });
  const page = await mac(t, mods, { room: { api: net.api } });
  await page.open(mods.ReportHistory, { api: net.api, admin: true, onToast: said.onToast });
  await page.press(/^접수$/);
  await page.on('.rep-toggle', 'onClick');
  assert.match(page.text(), /신고한 사람윤서아/);
  assert.doesNotMatch(page.text(), /사용자 3|\(5\)|버전/);
  await pick(page, '처리 완료');
  await page.on('form', 'onSubmit');
  assert.deepEqual([said.list, page.all('.rep-st')[0].textContent], [[], '처리 완료'], '줄에 바로 보여 알림은 없음(S2M-05)');
  assert.match(page.text(), /송태오/);
  assert.match(page.text(), /최근 담당자김하늘/);
});

test('PA7-37 신고 관리: 다른 관리자가 먼저 바꿨으면 지금 상태를 다시 읽어 알리고, 적던 메모로 이어서 저장한다', async (t) => {
  let version = 2;
  const net = fakeApi({
    'GET /api/admin/reports': { items: [report()], next: null, overdue: 0 },
    'GET /api/admin/reports?before=8': () => ({ items: [report({ status: 'reviewing', version, resolutionNote: '확인 중' })], next: null, overdue: 0 }),
    'PATCH /api/admin/reports/7': (b) => { if (b.version !== version) throw Object.assign(new Error('신고 상태가 바뀌었어요.'), { code: 'report_version_changed' }); version += 1; return { report: report({ status: b.status, version, resolutionNote: b.resolutionNote }), overdue: 0 }; },
  });
  const page = await mac(t, mods, { room: { api: net.api } });
  await page.open(mods.ReportHistory, { api: net.api, admin: true });
  await page.on('.rep-toggle', 'onClick');
  await pick(page, '조치 없이 종료');
  await page.type('textarea', '내 메모');
  await page.on('form', 'onSubmit');
  assert.match(page.text(), /다른 관리자가 그사이 ‘검토 중’ 상태로 저장했어요/);
  assert.match(page.text(), /지금 저장된 메모: 확인 중/);
  await page.on('form', 'onSubmit');
  assert.deepEqual(net.calls.at(-1), ['PATCH /api/admin/reports/7', { status: 'dismissed', version: 2, resolutionNote: '내 메모' }]);
  assert.doesNotMatch(page.text(), /다른 관리자가/);
});

test('MA7-02 내 신고: 줄은 까닭이 제목이고, 펼치면 진행·번호·기록 삭제가 보인다. 처리한 사람은 말하지 않는다', async (t) => {
  const own = report({ id: 31, status: 'resolved', expiresAt: '2027-02-08T00:00:00Z', reviewerId: 9, reviewerName: '김하늘' });
  const net = fakeApi({ 'GET /api/reports': { items: [own], next: null } });
  const page = await mac(t, mods, { locale: 'en', room: { api: net.api } });
  await page.open(mods.ReportHistory, { api: net.api });
  assert.match(page.text(), /^Spam or scamResolvedMessage · 송태오/);
  assert.doesNotMatch(page.text(), /31|Record removal/);
  await page.on('.rep-toggle', 'onClick');
  assert.match(page.text(), /Message from 송태오광고예요/);
  assert.match(page.text(), /Report number#31.*Record removalAfter Feb 8/);
  assert.doesNotMatch(page.text(), /김하늘|윤서아/);
  assert.equal(page.all('.rep-track')[0].querySelectorAll('li').filter((x) => x.className === 'now').length, 1);
});

test('신고 관리: 신고한 글이 먼저 보이고 번호·신고한 사람·담당자·기록 삭제는 접힌 자세한 정보에 있다', async (t) => {
  const net = fakeApi({ 'GET /api/admin/reports': { items: [report({ status: 'resolved', note: '여러 채널에 올렸어요', expiresAt: '2027-02-08T00:00:00Z', reviewerId: 1, reviewerName: '김하늘' })], next: null, overdue: 0 } });
  const page = await mac(t, mods, { room: { api: net.api } });
  await page.open(mods.ReportHistory, { api: net.api, admin: true });
  assert.doesNotMatch(page.text(), /기록 삭제|#7/);
  await page.on('.rep-toggle', 'onClick');
  assert.match(page.text(), /송태오님의 메시지\(신고한 사람이 옮긴 글\)프로필 보기광고예요신고한 사람의 설명여러 채널에 올렸어요처리 상태/);
  const more = page.all('.rep-more')[0];
  assert.equal(more.hasAttribute('open'), false);
  for (const x of ['신고 번호#7', '신고한 사람윤서아', '최근 담당자김하늘']) assert.ok(more.textContent.includes(x), `${x}: ${more.textContent}`);
  assert.match(more.textContent, /기록 삭제(2027년 )?2월 8일/); // 올해면 연도를 빼고 보여요
});

test('MA7-08 자료 보내기: 내부 번호 대신 이름으로 보이고, 바꾸지 못하면 읽기 실패와 다르게 말하며 같은 단추를 다시 누르면 된다', async (t) => {
  const grant = { provider: 'claude', scope: 'context', roomId: 99, version: 1 };
  let down = true;
  const net = fakeApi({ 'GET /api/me/ai-consents': () => ({ grants: down ? [grant] : [] }), 'PUT /api/me/ai-consents': () => { if (down) throw new Error('끊김'); return { grants: [] }; } });
  const page = await mac(t, mods, { room: agentsRoom({ api: net.api }) });
  await open(page, { initialTab: 'consent', rooms: [{ id: 8, title: '점심방', spaceId: 1, joined: true }, { id: 22, title: '박서준', dm: true, joined: true }] });
  assert.equal(page.text().match(/.{0,40}#\d.{0,20}/)?.[0], undefined);
  assert.match(page.text(), /나간 채널/);
  await page.press(/^철회 · /);
  assert.match(page.text(), /바꾸지 못했어요/);
  assert.match(page.text(), /나간 채널/, '하던 자리는 그대로');
  down = false;
  await page.run(() => new Promise((r) => setTimeout(r, 450))); // 도는 표시가 끝난 뒤
  await page.press(/^철회 · /);
  assert.doesNotMatch(page.text(), /나간 채널|바꾸지 못했어요/);
  assert.equal(net.calls.filter(([k]) => k === 'PUT /api/me/ai-consents').length, 2);
});

const botUser = { ...boss, features: { personalBot: true, sealed: true } };
const botApi = (over = {}) => fakeApi({ 'GET /api/me/bot': () => ({ bot: { alias: '', defaultName: '하늘봇' } }), 'GET /api/me/bot/usage': () => ({ days7: 2, days30: 5, people: [{ userId: 1, name: '김하늘', n7: 2, n30: 3 }, { userId: 2, name: '박서준', n7: 0, n30: 2 }], rooms: [{ roomId: 7, title: '주문', n7: 2, n30: 5 }] }), ...over });
const isolation = [
  { id: 'claude', name: 'Claude', state: 'ok', version: '2.1.0', at: '2026-12-20T00:00:00Z' },
  { id: 'codex', name: 'Codex', state: 'stale' },
  { id: 'gemini', name: 'Gemini', state: 'missing' },
  { id: 'kiro', name: 'Kiro', state: 'missing' },
];

test('DM-81 안전 실행: 설치하지 않은 것은 단추 없이 한 줄로 접고, 줄마다 상태와 메뉴만, [모두 확인] 결과는 표 위 한 줄', async (t) => {
  const said = toasts();
  const page = await mac(t, mods, { room: { api: botApi().api, isolationList: async () => ({ supported: true, rows: isolation }), isolationCheck: async (id) => ({ state: id === 'claude' ? 'ok' : 'failed', why: '로그인이 필요해요.' }), botMemoryRooms: async () => [], myStyle: async () => ({ items: [], learn: true }) } });
  await open(page, { user: botUser, initialTab: 'bot', onToast: said.onToast });
  assert.match(page.text(), /설치되지 않은 에이전트 2개/);
  assert.equal(page.all('.isolation-row').length, 2);
  assert.equal(page.all('.isolation-missing').length, 1);
  assert.equal(page.all('button').filter((b) => /^(Claude|Codex|Gemini|Kiro).* 메뉴$/.test(b.getAttribute('aria-label') || '')).length, 2, '설치된 줄마다 메뉴 하나, 설치하지 않은 줄에는 단추 없음');
  await page.press(/^모두 확인$/);
  assert.match(page.all('.isolation-said')[0].textContent, /2개 중 1개를 확인했어요/);
  assert.equal(said.list.length, 0, '알림을 함께 띄우지 않아요');
});

test('DM-82 봇 사용 기록: 고른 기간에 없는 사람은 0회 줄로 남기지 않고, 하나뿐이면 막대를 그리지 않아요', async (t) => {
  const page = await mac(t, mods, { room: { api: botApi().api, isolationList: async () => ({ supported: true, rows: [] }), botMemoryRooms: async () => [], myStyle: async () => ({ items: [], learn: true }) } });
  await open(page, { user: botUser, initialTab: 'bot' });
  const [people, rooms] = page.all('.set-bars');
  assert.equal(people.querySelectorAll('.set-bar').length, 2);
  assert.equal(rooms.querySelectorAll('.set-bar').length, 0);
  assert.doesNotMatch(page.text(), /최근 7일 2회 · 최근 30일/);
  await page.press(/^7일$/);
  assert.doesNotMatch(page.all('.set-bars')[0].textContent, /박서준|0회/);
});

test('PA7-09 봇: 저장하지 않은 별칭·봇 기억이 있으면 다른 메뉴로 가기 전에 묻고, 다른 줄의 [수정]이 적던 글을 덮지 않아요', async (t) => {
  const lines = [{ id: 'a', text: '배포는 금요일에 하지 않아요', by: 'bot', at: '2026-12-01T00:00:00Z' }, { id: 'b', text: '주문은 재고 확인 뒤', by: 'me', at: '2026-12-01T00:00:00Z' }];
  const page = await mac(t, mods, { room: { api: botApi().api, isolationList: async () => ({ supported: true, rows: [] }), myStyle: async () => ({ items: [], learn: true }), botMemoryRooms: async () => [{ roomId: 7, title: '주문', updatedAt: '2026-12-01T00:00:00Z' }], botMemory: async () => ({ lines }), botMemoryEdit: async (r) => ({ lines: lines.filter((l) => l.id !== r.id) }) } });
  await open(page, { user: botUser, initialTab: 'bot' });
  const alias = page.all('[aria-label="별칭"]')[0];
  for (let i = 0; i < 20 && page.propsOf(alias).disabled; i += 1) await page.settle(); // 읽는 동안은 칸이 흐려요
  await page.type(alias, '하늘');
  await page.press(/^화면$/);
  assert.match(page.text(), /저장하지 않고 나갈까요/);
  await page.press(/^취소$/);
  assert.equal(page.all('[aria-label="별칭"]')[0].value, '하늘');
  await page.type(alias, '');
  await page.press(/주문/);
  await page.press(/^수정$/);
  await page.type(page.all('.bot-memory-edit')[0].querySelector('input'), '배포는 화요일에 해요');
  assert.equal(page.all('button').filter((b) => page.propsOf(b).disabled && /먼저 저장하거나 취소/.test(b.getAttribute('aria-label') || '')).length, 1);
  await page.press(/^삭제$/);
  assert.equal(page.all('.bot-memory-edit')[0].querySelector('input').value, '배포는 화요일에 해요', '다른 줄을 지워도 적던 글은 그대로');
  await page.press(/^화면$/);
  assert.match(page.text(), /저장하지 않고 나갈까요/);
});

test('DM-84 새 기기 요청은 계정 맨 위에 있고, 기다리는 확인은 눌리지 않는 단추 대신 글자로 보인다', async (t) => {
  const page = await mac(t, mods, { room: { keyReplacementRequests: async () => ({ requests: [{ requestId: 'r1', device: 'MacBook', carry: 'all' }], approved: [] }), keyAsks: async () => [{ id: 'k1', title: '박서준 님에게 ‘주문’ 메시지를 보일까요?', detail: 'seojun@example.com', busy: true }] } });
  await open(page, { initialTab: 'account' });
  const text = page.text();
  assert.ok(text.indexOf('새 기기 로그인 요청') > 0 && text.indexOf('새 기기 로그인 요청') < text.indexOf('이메일'), '프로필보다 위');
});

test('DM-02 계정: 저장 줄은 바꾼 것이 있을 때만 나오고 저장하면 사라진다, 글자 수는 늘 보인다(D-42)', async (t) => {
  const net = fakeApi({ 'GET /api/me/devices': () => ({ devices: [] }), 'PATCH /api/me': ({ body } = {}) => ({ user: { ...boss, ...(body || {}), name: '김하늘빛' } }) });
  let user = { ...boss, statusText: '' };
  const page = await mac(t, mods, { room: { api: net.api } });
  const show = () => open(page, { user, initialTab: 'account', onUser: (u) => { user = u; } });
  await show();
  const bar = () => page.all('.set-foot-bar').length;
  assert.equal(bar(), 0);
  assert.match(page.text(), /0\/60/);
  assert.equal((page.text().match(/\/30/g) || []).length, 2, '이름·직함');
  await page.type('#s-status', '가'.repeat(52));
  assert.match(page.text(), /52\/60/);
  await page.press(/^되돌리기$/);
  assert.equal(bar(), 0);
  await page.type('#s-name', '김하늘빛');
  assert.equal(bar(), 1);
  await page.press(/^저장$/);
  await show();
  assert.equal(bar(), 0);
});

test('로그아웃된 기기: 로그인한 기기 아래에 따로 묶이고(없으면 제목도 없음) ⋯ 에서 남은 글을 지우게 한다. 수에는 넣지 않고, 이미 지우라고 한 줄에만 메뉴가 없다', async (t) => {
  const row = (id, device, state) => ({ id, device, client: 'mobile', state, createdAt: '2026-12-01T00:00:00Z', lastSeen: '2026-12-20T00:00:00Z' });
  const ended = [row('e1', '잃어버린 폰', 'kept'), row('e2', '집 폰', 'asked'), row('e3', '옛 폰', 'none')];
  const devices = [{ id: 'd1', device: '내 Mac', client: 'mac', current: true, lastSeen: '2026-12-23T00:00:00Z', createdAt: '2026-12-01T00:00:00Z' }];
  let old = false;
  const net = fakeApi({ 'GET /api/me/devices': () => (old ? { devices } : { devices, ended }), 'DELETE /api/me/devices/e1': () => { ended[0] = row('e1', '잃어버린 폰', 'asked'); return { ok: true }; } });
  const heard = new Set();
  const page = await mac(t, mods, { room: { api: net.api, onEvent: (fn) => { heard.add(fn); return () => heard.delete(fn); } } });
  await open(page, { initialTab: 'account' });
  /** 제목(h3) 바로 아래의 줄들 */
  const box = (title) => page.all('.set-rows').find((x) => { const all = x.parentNode.children, h = all[all.indexOf(x) - 1]; return h?.tagName === 'H3' && h.textContent === title; });
  const names = (el) => [...el.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'));
  assert.match(box('로그인한 기기1').textContent, /^내 Mac이 MacMac 앱 · 지금 사용 중$/);
  assert.deepEqual(names(box('로그인한 기기1')), ['내 Mac 메뉴']);
  assert.match(box('로그아웃된 기기').textContent, /^잃어버린 폰마지막 사용 [^·]*집 폰앱을 열면 보내지 않은 글 삭제옛 폰보내지 않은 글 없음$/);
  assert.doesNotMatch(page.text(), /로그아웃됨/);
  assert.deepEqual(names(box('로그아웃된 기기')), ['잃어버린 폰 메뉴', '옛 폰 메뉴'], '남은 것이 없다는 말은 그 기기의 말이라 다시 지우게 할 수 있음');
  await page.press(/^잃어버린 폰 메뉴$/);
  assert.doesNotMatch(page.text(), /이름 바꾸기|그 기기에서 로그아웃/);
  await page.press(/^보내지 않은 글 삭제$/);
  assert.match(page.text(), /잃어버린 폰에 남은 보내지 않은 글과 파일을 삭제할까요\?/);
  await page.press(/^삭제⌘↵$/);
  assert.match(box('로그아웃된 기기').textContent, /^잃어버린 폰앱을 열면 보내지 않은 글 삭제/);
  old = true; for (const fn of [...heard]) fn({ type: 'devices.changed' }); await page.settle();
  assert.deepEqual([!!box('로그인한 기기1'), /로그아웃된 기기/.test(page.text())], [true, false], '없으면 제목도 없음');
});

test('이름이 같은 기기가 둘이면 화면 읽기가 ⋯ 단추와 확인 창을 구별하게, 줄에 보이는 때를 이름에 이음. 보이는 글과 하나뿐인 기기는 그대로', async (t) => {
  const row = (id, device, day, own) => ({ id, device, client: 'mobile', createdAt: `2026-12-0${day}T00:00:00Z`, lastSeen: `2026-12-1${day}T00:00:00Z`, ...own });
  const net = fakeApi({ 'GET /api/me/devices': { devices: [row('a', '폰', 1), row('b', '폰', 2), row('c', '혼자', 3)], ended: [row('e', '폰', 4, { state: 'kept' })] } });
  const page = await mac(t, mods, { room: { api: net.api, onEvent: () => () => {} } });
  await open(page, { initialTab: 'account' });
  const lines = page.all('.set-dev').map((x) => x.querySelector('.set-row-desc').textContent), dots = () => page.all('.set-dev').map((x) => x.querySelector('button')), names = dots().map((b) => b.getAttribute('aria-label'));
  assert.deepEqual(names, [`폰 메뉴 · ${lines[0]}`, `폰 메뉴 · ${lines[1]}`, '혼자 메뉴', `폰 메뉴 · ${lines[3]}`]);
  assert.equal(new Set(names).size, 4); assert.match(lines[0], /마지막 사용 .* · 처음 로그인 /);
  const asking = async (i, item) => { await page.on(dots()[i], 'onClick'); await page.press(item); const box = page.all('[role="dialog"]').at(-1), out = [box.getAttribute('aria-label'), box.textContent]; await page.press(/^취소/); return out; };
  const [second, seen] = await asking(1, /^그 기기에서 로그아웃$/); assert.match(second, /^폰에서 로그아웃할까요\? /); assert.ok(second.endsWith(` ${lines[1]}`)); assert.doesNotMatch(seen, /처음 로그인/);
  assert.equal((await asking(3, /^보내지 않은 글 삭제$/))[0], `폰에 남은 보내지 않은 글과 파일을 삭제할까요? ${lines[3]}`);
  assert.doesNotMatch((await asking(2, /^그 기기에서 로그아웃$/))[0], /마지막 사용/);
});

test('DM-86 위험한 일 두 곳(계정 삭제, 이 Mac 에서 내 자료 삭제)은 같은 줄 모양: 이름과 설명, 오른쪽 끝 [삭제…]', async (t) => {
  const page = await mac(t, mods, { room: { serverInfo: async () => ({ accountDeletion: true }) } });
  await open(page, { user: { ...boss, features: { accountDeletion: true } }, initialTab: 'about' });
  const row = page.all('.set-danger-rows').find((x) => /이 Mac/.test(x.textContent));
  assert.match(row.textContent, /^이 Mac에서 내 자료 삭제.*삭제…$/);
  assert.match(row.querySelector('button').className, /danger-text/);
});

for (const [what, r, wiped] of [['다 지웠으면 삭제했다고 알림', { wiped: true }, true], ['남은 것이 있으면 화면은 비우되 삭제했다고 하지 않고 남았다고 알림', { wiped: false, left: '이 기기에 남은 자료를 다 삭제하지 못했어요.' }, false]]) {
  test(`이 Mac 에서 내 자료 삭제: ${what}`, async (t) => {
    const said = toasts(), page = await mac(t, mods, { room: { wipeLocalAsk: async () => ({ ok: true }), wipeLocal: async () => r } });
    let cleared = 0;
    await open(page, { initialTab: 'about', onToast: said.onToast, onWiped: () => { cleared += 1; } });
    await page.press(/^삭제…$/);
    assert.deepEqual([cleared, said.list.map((x) => x.text)], [1, wiped ? ['이 Mac의 내 자료를 삭제했어요.'] : []]);
    assert.deepEqual([/이 Mac의 내 자료를 삭제했어요/.test(page.text()), /다 삭제하지 못했어요/.test(page.text())], [wiped, !wiped]);
  });
}

test('D-24 에이전트 연결: 설치가 안 된 것과 로그인이 안 된 것을 다르게 말하고, 다음에 누를 단추를 그 자리에 둔다', async (t) => {
  const off = { connected: false, available: false, login: 'disconnected' };
  let gemini = 'missing';
  let looked = 0;
  const page = await mac(t, mods, { room: agentsRoom({
    checkAi: async () => ({ claude: { connected: true, available: true, login: 'ok' }, gemini: off }),
    connectLocalAgents: async () => ({ connected: gemini === 'local' ? ['gemini'] : [], missing: gemini === 'missing' ? ['gemini'] : [] }),
    detectLocalAgents: async () => { looked += 1; return { gemini: { connected: false, available: gemini !== 'missing', login: gemini } }; },
  }) });
  // 앱으로 돌아오는 순간(창의 focus)을 그대로 흉내 내요
  const focus = new Set();
  const { addEventListener, removeEventListener } = window;
  window.addEventListener = (type, fn, ...rest) => { if (type === 'focus') focus.add(fn); addEventListener?.call(window, type, fn, ...rest); };
  window.removeEventListener = (type, fn, ...rest) => { focus.delete(fn); removeEventListener?.call(window, type, fn, ...rest); };
  await open(page, { initialTab: 'ai' });
  const row = () => page.all('.agent-row').find((x) => /Gemini/.test(x.textContent));
  const press = (re) => page.on([...row().querySelectorAll('button')].find((b) => re.test(b.textContent)), 'onClick');
  if (!row()) await page.press(/^다른 에이전트 \d+개 보기$/);
  await press(/^연결$/);
  await page.settle();
  assert.match(row().textContent, /Gemini.*설치가 필요해요/);
  assert.match(row().textContent, /설치 방법/);
  // 설치하고 앱으로 돌아오면 조용히 다시 봐요
  gemini = 'needed';
  const back = () => page.run(() => { for (const f of [...focus]) f(); });
  await back();
  await page.settle();
  assert.equal(looked, 1);
  assert.match(row().textContent, /로그인이 필요해요/);
  // 로그인하고 돌아오면 안내가 사라지고 [연결]이 돌아와요(저절로 연결하지는 않아요)
  gemini = 'local';
  await back();
  await page.settle();
  assert.doesNotMatch(row().textContent, /필요해요/);
  assert.match(row().textContent, /연결/);
  await back();
  assert.equal(looked, 2, '찾은 뒤에는 돌아올 때마다 보지 않아요');
});

test('에이전트 줄의 상태는 손볼 것이 있을 때만 보이고, 쓸 수 있는 줄마다 "사용 가능"을 되풀이하지 않아요(폰과 같음)', async (t) => {
  const page = await mac(t, mods, { room: agentsRoom({ checkAi: async () => ({ claude: { connected: true, available: true, login: 'ok' }, codex: { connected: true, available: true, login: 'needed' } }) }) });
  await open(page, { initialTab: 'ai' });
  const pill = (name) => page.all('.agent-row').find((x) => name.test(x.querySelector('.agent-row-name').textContent)).querySelector('.status-pill')?.textContent || '';
  assert.deepEqual([pill(/^Claude/), pill(/^Codex/)], ['', '로그인 필요']);
});

test('D-24 안전 실행: 막힘을 풀면 바로 확인을 돌리고, 풀지 못했으면 돌리지 않는다', async (t) => {
  const calls = [];
  let down = true;
  const row = { id: 'grok', name: 'Grok', state: 'failed', why: '도구를 쓰려고 했어요.', liveBlocked: true };
  const page = await mac(t, mods, { room: { api: botApi().api, botMemoryRooms: async () => [], myStyle: async () => ({ items: [], learn: true }), isolationList: async () => ({ supported: true, rows: [row] }),
    isolationUnblock: async (id) => { calls.push(['unblock', id]); if (down) throw new Error('막힘을 풀지 못했어요.'); }, isolationCheck: async (id) => { calls.push(['check', id]); return { state: 'ok' }; } } });
  const said = toasts();
  await open(page, { user: botUser, initialTab: 'bot', onToast: said.onToast });
  const go = async () => { await page.press(/Grok.* 메뉴$/); await page.press(/^막힘 풀기$/); await page.press(/^막힘 풀기⌘↵$/); await page.settle(); };
  await go();
  assert.deepEqual(calls, [['unblock', 'grok']]);
  assert.match(said.list[0].text, /풀지 못했어요/);
  down = false;
  await go();
  assert.deepEqual(calls.slice(1), [['unblock', 'grok'], ['check', 'grok']]);
});

test('D-24 가입 설정: 이 서버에서 바꿀 수 없는 것은 흐린 스위치와 까닭 대신 값만 보이거나 줄을 두지 않는다', async (t) => {
  const net = fakeApi({ 'GET /api/admin/users': { users: [boss] }, 'GET /api/admin/settings': { settings: { signupApproval: true, publicMode: true, allowedDomain: 'example.com', publicMailAuto: false, publicMailAutoAvailable: false } }, 'GET /api/org/pending': { users: [] } });
  const page = await mac(t, mods, { room: { api: net.api } });
  await open(page, { initialTab: 'users', org: { ...company, settings: { autoApprove: false, autoApproveAvailable: false } }, onOrgRefresh: async () => {} });
  const signup = page.all('[data-section="signup"]')[0];
  assert.match(signup.textContent, /켜짐/);
  assert.equal(signup.querySelectorAll('[role="switch"]').length, 0);
  assert.equal(signup.querySelectorAll('[role="radio"]').length, 0);
  assert.doesNotMatch(signup.textContent, /공용 이메일/);
});

test('D-24 알림 키워드: 쉼표가 든 글을 붙여 넣으면 나눠 더한다(길이는 칸이 막아 따로 말하지 않는다)', async (t) => {
  const saved = [];
  const page = await mac(t, mods, { room: {} });
  await open(page, { initialTab: 'notify', prefs: { notifyKeywords: ['배포'] }, onPrefs: async (p) => { saved.push(p); return p; } });
  const box = page.all('.set-chipin')[0];
  assert.equal(page.propsOf(box).maxLength, 40);
  await page.on(box, 'onPaste', { clipboardData: { getData: () => '장애, 배포,릴리스' }, preventDefault() {} });
  assert.deepEqual(saved.at(-1), { notifyKeywords: '배포, 장애, 릴리스' });
});

test('계정 삭제: 권한을 넘기고 앱으로 돌아오면 누르지 않아도 다시 읽는다', async (t) => {
  let left = [{ kind: 'app_admin' }];
  const net = fakeApi({ 'GET /api/me/account-deletion': () => ({ handoffs: left }) });
  const page = await mac(t, mods, { room: { api: net.api, serverInfo: async () => ({ accountDeletion: true }) } });
  await open(page, { initialTab: 'account' });
  const back = [];
  window.addEventListener = (type, fn) => { if (type === 'focus') back.push(fn); };
  await page.press(/^삭제…/);
  assert.match(page.text(), /먼저 넘겨야 할 권한/);
  left = [];
  await page.run(() => back.forEach((fn) => fn()));
  assert.doesNotMatch(page.text(), /먼저 넘겨야 할 권한/);
});

test('봇 기억: 두 채널을 번갈아 고쳐도 앞에 적던 글이 남고, 나가기 전에 물을 글이 있다고 알린다', async (t) => {
  const line = (n) => ({ lines: [{ id: `l${n}`, text: `기억 ${n}` }] });
  const page = await mac(t, mods, { room: { api: fakeApi({}).api, botMemoryRooms: async () => [{ roomId: 1, title: '주문' }, { roomId: 2, title: '배포' }], botMemory: async (id) => line(id) } });
  await open(page, { initialTab: 'bot', user: { ...boss, features: { sealed: true } } });
  await page.press(/^봇 기억/);
  const row = (n) => page.all('.bot-memory-room')[n];
  const write = async (n, name, text) => {
    await page.press(name);
    await page.on([...row(n).querySelectorAll('button')].find((x) => /수정/.test(`${x.textContent}${x.getAttribute('aria-label') || ''}`)), 'onClick');
    await page.type(row(n).querySelectorAll('input')[0], text);
  };
  await write(0, /^주문/, '주문에 적던 글');
  await write(1, /^배포/, '배포에 적던 글');
  await page.press(/^주문/);
  assert.equal(page.propsOf(row(0).querySelectorAll('input')[0]).value, '주문에 적던 글');
  await page.press(/^배포/);
  assert.equal(page.propsOf(row(1).querySelectorAll('input')[0]).value, '배포에 적던 글');
  await page.press(/^계정$/);
  assert.match(page.text(), /저장하지 않고 나갈까요/);
});

test('사용자 관리: 확인 창이 하는 일을 실제대로 말하고, 감사 기록에 사실과 다른 줄이 없다', async (t) => {
  const net = fakeApi({ 'GET /api/admin/users': { users: [{ id: 5, name: '박서준', email: 'p@gmail.com', domain: 'gmail.com', status: 'active' }, { id: 6, name: '한지민', email: 'h@gmail.com', domain: 'gmail.com', status: 'pending' }] }, 'GET /api/admin/settings': { settings: { signupApproval: true, allowedDomain: '' } } });
  const page = await mac(t, mods, { room: { api: net.api } });
  await open(page, { initialTab: 'users' });
  await page.press(/박서준.*메뉴/);
  await page.press(/^앱 관리자로 지정$/);
  assert.match(page.text(), /모든 사용자와 서버 설정을 관리할 수 있게 돼요/);
  await page.press(/^취소$/);
  await page.press(/^거절$/);
  assert.match(page.text(), /거절할까요\?.*사용 중지 목록에서 다시 받아들일 수 있어요/);
});

test('회사 관리자 회수를 되돌리면, 바로 가입이 켜져 있던 때만 가입 방식이 바뀌었다고 알린다', async (t) => {
  for (const was of [true, false]) await t.test(`켜짐 ${was}`, async (t) => { // 화면을 하나씩 닫고 여는 것까지(한 시험에서 둘을 열면 뒷정리가 엉켜 타이머가 남아요)
    const lead = { id: 5, name: '박서준', email: 'p@acme.com', domain: 'acme.com', status: 'active', orgAdmin: true, orgRole: 'main', orgHasMain: true };
    const net = fakeApi({ 'GET /api/admin/users': { users: [lead] }, 'GET /api/admin/settings': { settings: { signupApproval: true, allowedDomain: '' } }, 'POST /api/admin/users/5': (b) => ({ user: lead, ...(b.orgAdmin === false && was ? { autoApproveOff: true } : {}) }) });
    const page = await mac(t, mods, { room: { api: net.api } });
    const said = toasts();
    await open(page, { initialTab: 'users', onToast: said.onToast });
    await page.press(/박서준.*메뉴/);
    await page.press(/^회사 관리자 회수$/);
    await page.press(/^회수/);
    await page.run(() => said.list.at(-1).action.run());
    assert.equal(said.list.some((x) => /가입은 회사 관리자 승인으로 바뀌었어요/.test(x.text)), was);
  });
});

test('사용자 관리의 사용 중지: 되돌리기는 내가 한 중지의 번호를 보내고, 이미 중지된 사람이면 되돌리기 없이 그렇게 알린다', async (t) => {
  const who = { id: 5, name: '박서준', email: 'p@gmail.com', domain: 'gmail.com', status: 'active' };
  const table = (answer) => ({ 'GET /api/admin/users': { users: [who] }, 'GET /api/admin/settings': { settings: { signupApproval: true, allowedDomain: '' } }, 'POST /api/admin/users/5': answer });
  const stop = async (t, answer) => {
    const net = fakeApi(table(answer));
    const page = await mac(t, mods, { room: { api: net.api } });
    const said = toasts();
    await open(page, { initialTab: 'users', onToast: said.onToast });
    await page.press(/박서준.*메뉴/);
    await page.press(/^사용 중지$/);
    assert.match(page.all('button').find((x) => /^중지/.test(x.textContent)).className, /danger-solid/);
    await page.press(/^중지/);
    return { page, said, sent: () => net.calls.filter(([k]) => k === 'POST /api/admin/users/5').map(([, b]) => b) };
  };
  for (const [name, answer, back] of [['새 서버', { user: who, changed: true, undo: 41 }, { status: 'active', undo: 41 }], ['옛 서버', { user: who }, { status: 'active' }]]) await t.test(name, async (t) => {
    const { page, said, sent } = await stop(t, answer);
    assert.match(said.list.at(-1).text, /박서준님의 사용을 중지했어요/);
    await page.run(() => said.list.at(-1).action.run());
    assert.deepEqual(sent(), [{ status: 'disabled' }, back]);
  });
  await t.test('이미 중지됨', async (t) => {
    const { said } = await stop(t, { user: { ...who, status: 'disabled' }, changed: false });
    assert.deepEqual(said.list, [{ text: '박서준 님은 이미 사용이 중지돼 있어요.', tone: 'note', action: undefined }]);
  });
});

test('받은 의견: 거르기를 바꾼 뒤 늦게 온 [더 보기] 답은 섞이지 않는다', async (t) => {
  const one = (id, status, title) => ({ id, status, title, kind: 'issue', body: '', files: [], createdAt: '2026-12-20T00:00:00Z', user: { name: '윤서아', email: 'b@example.com' } });
  let late;
  const net = fakeApi({ 'GET /api/feedback': { items: [one(60, 'seen', '앞쪽')], next: 50 }, 'GET /api/feedback?before=50': () => new Promise((r) => { late = () => r({ items: [one(40, 'new', '늦게 온 의견')], next: 30 }); }), 'GET /api/feedback?status=new': { items: [one(3, 'new', '새 의견')], next: null } });
  const page = await mac(t, mods, { room: { api: net.api } });
  await open(page, { initialTab: 'feedback' });
  await page.press(/^더 보기/);
  await page.press(/^새 것만$/);
  await page.run(() => late());
  assert.match(page.text(), /새 의견/);
  assert.doesNotMatch(page.text(), /늦게 온 의견|더 보기/);
});

test('받은 의견: 거르기를 바꾼 읽기가 실패하면 목록과 칩은 그대로 두고 한 번 알린다', async (t) => {
  const one = { id: 60, status: 'seen', title: '앞쪽', kind: 'issue', body: '본문', files: [], createdAt: '2026-12-20T00:00:00Z', user: { name: '윤서아', email: 'b@example.com' } };
  const net = fakeApi({ 'GET /api/feedback': { items: [one], next: null }, 'GET /api/feedback?status=new': () => { throw new Error('연결이 끊겼어요.'); } });
  const page = await mac(t, mods, { room: { api: net.api } });
  const said = toasts();
  await open(page, { initialTab: 'feedback', onToast: said.onToast });
  await page.press(/^새 것만$/);
  assert.match(page.text(), /앞쪽/);
  assert.deepEqual(said.list.map((x) => x.text), ['연결이 끊겼어요.']);
  assert.match(page.all('.chip').find((x) => x.getAttribute('aria-pressed') === 'true').textContent, /모든 상태/);
});

test('새 기기 요청: 계정 탭이 보이고 창이 앞에 있을 때만 되풀이해 묻고, 소식이 오거나 돌아오면 바로 묻는다', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let asked = 0;
  let front = true;
  const heard = [];
  const page = await mac(t, mods, { room: { keyReplacementRequests: async () => { asked += 1; return { requests: [] }; }, onEvent: (fn) => { heard.push(fn); return () => {}; } } });
  const doc = globalThis.document;
  doc.hasFocus = () => front;
  const later = async () => { const n = asked; await page.run(() => t.mock.timers.tick(6000)); return asked - n; };
  await open(page, { initialTab: 'account' });
  assert.equal(asked, 1, '열 때 한 번');
  assert.equal(await later(), 1);
  front = false;
  assert.equal(await later(), 0, '다른 앱을 쓰는 동안');
  front = true;
  await page.press(/^언어$/);
  assert.equal(await later(), 0, '다른 탭을 보는 동안');
  const n = asked;
  await page.run(() => { for (const fn of heard) fn({ type: 'key.replacement', state: 'pending' }); });
  assert.equal(asked - n, 1, '서버 소식은 어디에 있든 바로');
  await page.press(/^계정$/);
  assert.equal(asked - n, 2, '계정 탭으로 돌아오면 바로');
});

test('알림 낱말: 40자까지 그대로 저장한다(두 앱과 서버가 같은 길이)', async (t) => {
  const saved = [];
  const page = await mac(t, mods, { room: {} });
  await open(page, { initialTab: 'notify', onPrefs: async (p) => { saved.push(p); return p; } });
  const box = page.all('.set-chipin')[0];
  const long = '가'.repeat(30);
  assert.equal(Number(box.getAttribute('maxlength') || page.propsOf?.(box)?.maxLength), 40);
  await page.type(box, `${long},`);
  assert.deepEqual(saved, [{ notifyKeywords: long }]);
});

// Esc 로 설정을 닫음: 사라지는 칸에는 떠남(blur)이 오지 않아요. onClose 를 받은 앱이 하는 대로 화면을 내려요
async function escapes(t, props) {
  const page = await mac(t, mods, { room: {} });
  const keys = new Set();
  Object.assign(page.view, { addEventListener: (type, fn) => type === 'keydown' && keys.add(fn), removeEventListener: (type, fn) => type === 'keydown' && keys.delete(fn) });
  let shut = 0;
  await open(page, { ...props, onClose: () => { shut += 1; } });
  const escape = async () => { await page.run(() => { for (const fn of [...keys]) fn({ key: 'Escape', preventDefault() {}, stopPropagation() {} }); }); assert.equal(shut, 1, '묻지 않고 닫힘'); await page.draw(null); };
  return { ...page, escape, limit: (name) => page.all('.limit-input').map((x) => x.querySelector('input')).find((x) => x.getAttribute('aria-label') === name) };
}

for (const [text, want, why] of [['30', [30], '한 번 저장'], ['0', [], '벗어난 값이라 저장된 값 그대로'], ['5000', [], '벗어난 값이라 저장된 값 그대로'], ['', [], '비웠으면 저장된 값 그대로'], ['5', [], '바뀐 것이 없음']]) {
  test(`조사 한도: '${text}' 을 적다가 Esc 로 설정을 닫으면 [×]·바깥 누르기와 같다(${why})`, async (t) => {
    const { i18nFor } = await import('../core/i18n/index.mjs');
    const saved = [];
    const page = await escapes(t, { initialTab: 'rules', prefs: { limits: { perAskerPerHour: 5, totalPerHour: 20, concurrent: 1 } }, onPrefs: async (p) => { saved.push(p.limits); return p; } });
    await page.type(page.limit(i18nFor('ko').t('settings.rules.limitAsker')), text);
    await page.escape();
    assert.deepEqual(saved.map((l) => l.perAskerPerHour), want);
    assert.ok(saved.every((l) => l.totalPerHour === 20 && l.concurrent === 1), '다른 한도는 그대로');
  });
}

test('조사 한도: 칸을 떠나 저장하는 중(확인 창이 떠 있음)에 닫혀도 다시 묻지 않는다', async (t) => {
  const { i18nFor } = await import('../core/i18n/index.mjs');
  const { t: ko } = i18nFor('ko');
  const asked = []; let answer;
  const page = await escapes(t, { initialTab: 'rules', prefs: { limits: { perAskerPerHour: 5, totalPerHour: 20, concurrent: 1 } }, onPrefs: (p) => { asked.push(p.limits.perAskerPerHour); return new Promise((ok) => { answer = () => ok(p); }); } });
  const box = page.limit(ko('settings.rules.limitAsker'));
  await page.type(box, '30');
  await page.run(() => { page.propsOf(box).onBlur({ target: box, currentTarget: box }); });
  await page.escape();
  assert.deepEqual(asked, [30]);
  await page.run(() => answer());
});

for (const [text, want, why] of [['장애', ['배포, 장애'], '더함'], [' 배포 ', ['배포'], '이미 있는 말은 겹치지 않음'], ['  ', [], '빈칸이면 저장하지 않음']]) {
  test(`알림 키워드: '${text}' 을 적다가 Esc 로 설정을 닫음(${why})`, async (t) => {
    const saved = [];
    const page = await escapes(t, { initialTab: 'notify', prefs: { notifyKeywords: ['배포'] }, onPrefs: async (p) => { saved.push(p.notifyKeywords); return p; } });
    await page.type(page.all('.set-chipin')[0], text);
    await page.escape();
    assert.deepEqual(saved, want);
  });
}

test('관리자로 지정하는 확인 창은 단추에도 "확인"이 아니라 하는 일을 적는다(ko·en 모두 같은 일)', async () => {
  const { confirmAction } = await import('../src/lib/confirmText.js');
  const { createI18n, setLocale, getLocale } = await import('../core/i18n/index.mjs');
  const was = getLocale();
  try {
    for (const lang of ['ko', 'en']) {
      setLocale(lang);
      const { t } = createI18n(lang);
      for (const title of [t('settings.users.askAdmin', { name: 'A' }), t('settings.users.askAssign', { name: 'A', domain: 'a.example' })]) assert.equal(confirmAction(title).label, t('misc.confirm.makeAdmin'));
    }
  } finally { setLocale(was); }
});

const rested = (page) => page.run(() => new Promise((ok) => { setTimeout(ok, 700); })); // ↻ 가 도는 가장 짧은 시간이 지나야 다시 눌려요

test('MR-10 오픈소스 고지: 읽지 못하면 알리는 곳은 하나이고, [다시 시도]로 이어서 읽는다', async (t) => {
  assert.match((await import('node:fs')).readFileSync(new URL('../src/dialogs/Settings.jsx', import.meta.url), 'utf8'), /data\?\.failed && <LoadFail local /, '이 Mac 의 파일이라 서버와 끊겨 있어도 다시 읽어요');
  let asked = 0;
  const page = await mac(t, mods, { room: { openSourceList: async () => { asked += 1; if (asked < 3) throw new Error('오픈소스 고지 자료를 읽지 못했어요.'); return { items: [{ name: 'react', version: '19.0.0', license: 'MIT', open: true, text: '사용권' }] }; } } });
  await open(page, { initialTab: 'about' });
  await page.press(/^보기$/);
  const said = () => page.text().match(/불러오지 못했어요|읽지 못했어요/g) || [];
  assert.equal(said().length, 1);
  await page.press(/^다시 시도$/);
  assert.equal(asked, 2, '한 번 눌러 한 번 읽음');
  assert.equal(said().length, 1, '또 실패하면 그 자리에 그대로');
  await rested(page);
  await page.press(/^다시 시도$/);
  assert.equal(said().length, 0);
  assert.match(page.text(), /react/);
});

for (const thrown of [new Error('x'), new Error('')]) {
  test(`MR-11 내 방식: 읽지 못해도(${thrown.message ? '까닭 있음' : '까닭 없음'}) 제목은 그대로이고 그 아래에서 다시 읽는다. 다른 기기의 소식이 와도 실패가 걷힌다`, async (t) => {
    let ok = false;
    let heard = null;
    const api = { myStyle: async () => { if (!ok) throw thrown; return { items: [], mutedCount: 0, learn: true }; }, onMyStyle: (fn) => { heard = fn; return () => {}; } };
    const page = await mac(t, mods, { room: {} });
    await page.open(mods.MyStyle, { api, onToast: noop });
    const failed = () => {
      assert.deepEqual(page.all('*').filter((x) => x.tagName === 'H3').map((x) => x.textContent), ['내 방식']);
      assert.equal(page.all('details').length, 0, '접힌 안에 숨지 않음');
      assert.match(page.text(), /내 방식.*불러오지 못했어요/s);
    };
    failed();
    await page.press(/다시 시도/);
    failed();
    await rested(page);
    ok = true;
    await page.press(/다시 시도/);
    assert.doesNotMatch(page.text(), /불러오지 못했어요/);
    assert.equal(page.all('details').length, 1);
    ok = false;
    await page.open(mods.MyStyle, { api, onToast: noop, key: 'again' });
    failed();
    await page.run(() => heard({ items: [], mutedCount: 0, learn: true }));
    assert.doesNotMatch(page.text(), /불러오지 못했어요/);
  });
}

test('S2B-16 채널 기억(작업 공간의 좁은 칸): 글이 칸 폭을 다 쓰고, 언제 적었는지와 고치기·지우기는 글 아래 줄', async () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.bot-memory\.compact \.bot-memory-line \{ display: grid; grid-template-columns: minmax\(0, 1fr\) auto auto;/);
  assert.match(css, /\.bot-memory\.compact \.bot-memory-line > :is\(\.grow, form\) \{ grid-column: 1 \/ -1; \}/);
});

test('에이전트 연결: 연결하면 다시 확인하는 동안에도 [연결] 단추로 돌아가지 않는다', async (t) => {
  const off = { connected: false, available: false, login: 'disconnected' };
  for (const [name, how] of [['한 줄의 [연결]', 'row'], ['[모두 연결]', 'all']]) await t.test(name, async (t) => {
    let looks = 0;
    const page = await mac(t, mods, { room: agentsRoom({
      checkAi: () => { looks += 1; return looks === 1 ? Promise.resolve({ claude: { connected: true, available: true, login: 'ok' }, gemini: off }) : new Promise(() => {}); },
      connectLocalAgents: async () => ({ connected: ['gemini'], missing: [] }),
    }) });
    await open(page, { initialTab: 'ai' });
    const row = () => page.all('.agent-row').find((x) => /Gemini/.test(x.textContent));
    if (!row()) await page.press(/^다른 에이전트 \d+개 보기$/);
    assert.match(row().textContent, /연결 안 됨/);
    if (how === 'all') await page.press(/^모두 연결$/);
    else await page.on([...row().querySelectorAll('button')].find((b) => /^연결$/.test(b.textContent)), 'onClick');
    await page.settle();
    assert.equal(looks, 2, '뒤에서 다시 확인해요');
    assert.doesNotMatch(row().textContent, /연결/);
  });
});

test('[모두 연결]: 살피는 동안에도 끝난 에이전트부터 연결됨으로 보인다', async (t) => {
  const off = { connected: false, available: false, login: 'disconnected' };
  let tell, done, left = 0;
  const page = await mac(t, mods, { room: agentsRoom({
    checkAi: async () => ({ claude: { connected: true, available: true, login: 'ok' }, codex: off, gemini: off }),
    onAiReady: (fn) => { tell = fn; return () => { left += 1; }; },
    connectLocalAgents: () => new Promise((ok) => { done = ok; }),
  }) });
  await open(page, { initialTab: 'ai' });
  const row = (name) => page.all('.agent-row').find((x) => name.test(x.textContent));
  if (!row(/Gemini/)) await page.press(/^다른 에이전트 \d+개 보기$/);
  await page.press(/^모두 연결$/);
  await page.run(() => tell('gemini'));
  assert.doesNotMatch(row(/Gemini/).textContent, /연결 안 됨/);
  assert.match(row(/Codex/).textContent, /연결 안 됨/, '아직 살피는 것은 그대로');
  await page.run(() => done({ connected: ['gemini'], missing: [] }));
  await page.settle();
  assert.equal(left, 1, '끝나면 듣기를 그만둬요');
});

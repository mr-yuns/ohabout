// 로그인 뒤 첫 화면(ui/ListRoot.jsx): 아래 탭(c.tab)이 고른 목록 넷(채널 · DM · 에이전트 · 서비스 봇), 머리의 ☰ 와 잔여량, 큰 제목 옆 [+], 에이전트 목록 아래 한 줄 입력창, 새 작업 시트를 그려서 눌러 봐요.
// 왼쪽 목록은 side-menu.test.mjs, 탭 이동 규칙은 tab-stacks.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { load, loadApp, memoryPrefs, phone, quietRoom } from './support/screen.mjs';
import { join, mac } from './support/twoMacs.mjs';
import { ko } from './support/dict.mjs';
import { tabCounts } from '../src/ui/navLists.js';

const { default: ListRoot } = await load('ui/ListRoot.jsx');
const { LayerOver, LayerShown } = await load('ui/parts.jsx');
const { ApprovalContext } = await load('ui/Approvals.jsx');
const { TabBar, TABS, tabMark } = await load('ui/Tabs.jsx');
const { waitingTotal } = await load('ui/aiState.js');
const { RemoteAi } = await load('bridge/remote.js');
const { refreshVisibleJobs } = await loadApp('src/lib/usePullRefresh.js');

const channel = (id, title, over = {}) => ({ id, title, joined: true, unread: 0, mentions: 0, memberCount: 3, last: { body: `${title} 마지막 글`, createdAt: `2026-12-24T0${id}:00:00.000Z` }, ...over });
const direct = (id, title, over = {}) => channel(id, title, { dm: { userId: 100 + id, tone: 1 }, ...over });
const ROOMS = [channel(1, '개발'), channel(2, '디자인', { unread: 2 }), channel(3, '공지', { unread: 5, muted: true }), direct(4, '최유나', { unread: 1 }), direct(5, '박서준')];
const claude = (choices) => ({ id: 'claude', name: 'Claude', connected: true, ok: true, available: true, login: 'ok', choices });
const OPUS = [{ id: 'opus', name: 'Opus', efforts: [] }];

/** 첫 화면을 그려요. macs: 붙일 Mac 들(기본: 켜진 하나), more: c 에 더할 값, asks: 기다리는 요청 */
async function world(t, { rooms = ROOMS, macs = [Object.assign(mac('a', { device: 'MacBook', key: 'solo:claude:k1' }), { info: { defaultFolder: '/w', folders: ['/w/shop'], ais: [claude(OPUS)] } })], features = {}, more = {}, asks = [], commands = [], prefs = {}, on = {}, api = async () => ({ rooms: [], users: [], items: [] }) } = {}) {
  const s = await phone(t);
  const vars = {};
  const boxes = {}; // 클래스 → 자리(작은 문서에는 자리 계산이 없어요)
  const make = s.doc.createElement.bind(s.doc);
  s.doc.createElement = (tag, ...x) => {
    const el = make(tag, ...x);
    if (tag === 'canvas') el.getContext = () => ({ measureText: (v) => ({ width: v.length * 8 }) });
    if (tag === 'select') Object.defineProperty(el, 'options', { get: () => el.querySelectorAll('option') });
    const at = () => boxes[Object.keys(boxes).find((name) => String(el.getAttribute('class') || '').split(' ').includes(name))];
    el.getBoundingClientRect = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, ...at() });
    Object.defineProperty(el, 'parentElement', { get: () => el.parentNode });
    el.getClientRects = () => (el.closest('.tab-pane-hidden') ? [] : [{}]); // 숨긴 쪽은 자리가 없어요
    if (tag === 'ul') { Object.defineProperty(el, 'offsetParent', { get: () => el.closest('.slash-seat') }); el.style.setProperty = (k, v) => { vars[k] = v; }; }
    return el;
  };
  const p = join(RemoteAi, macs);
  const request = p.remote.request.bind(p.remote);
  p.remote.request = (op, ...x) => (op === 'ai.commands' ? Promise.resolve({ items: commands }) : request(op, ...x));
  const went = []; const said = [];
  const user = { id: 7, name: '나', features };
  const room = quietRoom({ remote: p.remote, epoch: Math.random(), user, rooms: [], aiDrafts: null, prefs: memoryPrefs({ 'homeStartDone:7': '0,1,2,3', ...prefs }), api, ...on });
  const c = {
    room, rooms, user, me: { id: 7 }, spaces: [], space: null, org: null, conn: { status: 'connected' }, shared: { chatGroups: [] }, groupSel: {}, setGroupSel() {},
    counts: tabCounts({ rooms, tasks: waitingTotal(asks) }), turn: { status: 'ready', list: { decisions: [], questions: [] } }, alertThreads: [], alertTasks: [], listState: { loading: false, problem: '' },
    tab: 'channel', reselect: 0, openSide: () => went.push(['openSide']), showTab: (id) => went.push(['showTab', id]), newTask: () => { went.push(['newTask']); c.tab = 'ai'; c.taskAsk = (c.taskAsk || 0) + 1; }, openAt: (...x) => went.push(['openAt', ...x]),
    go: (...x) => went.push(x), toast: (text) => said.push(text), openRoom: (...x) => went.push(['room', ...x]), pullAll: async () => {}, refreshAll: async () => {}, loadTurn: async () => {}, ...more,
  };
  // c.over: 이 목록을 덮은 화면의 종류(실제로는 Nav 가 층마다 줌)
  const Root = (props) => React.createElement(LayerOver.Provider, { value: props.c.over || '' }, React.createElement(LayerShown.Provider, { value: !props.c.over }, React.createElement(ApprovalContext.Provider, { value: { list: asks, open() {} } }, React.createElement(ListRoot, props))));
  const settle = async () => { for (let i = 0; i < 8; i += 1) await s.settle(); };
  const show = async (over = {}) => { Object.assign(c, over); await s.open(Root, { c: { ...c } }); await settle(); };
  await show();
  const label = (el) => el.getAttribute('aria-label') || el.textContent;
  const pane = () => s.all('.tab-pane').find((x) => !x.getAttribute('class').includes('tab-pane-hidden'));
  return {
    s, p, went, said, settle, show, vars, boxes, label, features,
    tab: (id) => show({ tab: id }),
    names: () => pane().querySelectorAll('.side-name').map((x) => x.textContent),
    heads: () => pane().getElementsByTagName('*').filter((x) => x.tagName === 'H2').map((x) => x.textContent),
    title: () => s.all('.side-title')[0].childNodes[0].textContent,
    plus: () => s.all('.side-title')[0].querySelectorAll('button').map(label),
    bar: () => s.all('.ask-bar').length,
    ask: async () => { await s.on('.ask-text', 'onClick'); await settle(); },
    sheets: () => s.all('.sheet-heading').map((x) => x.textContent),
  };
}

test('아래 탭: 채널 · DM · 에이전트 · 서비스 봇. 그림만 있고 이름은 화면 읽기에, 서비스 봇을 쓰지 않으면 셋', async (t) => {
  const s = await phone(t);
  const picked = [];
  const tabs = () => s.all('.tab');
  await s.open(TabBar, { tab: 'ai', counts: {}, onTab: (id) => picked.push(id) });
  assert.deepEqual(TABS.map((x) => x.id), ['channel', 'dm', 'ai', 'svc']);
  assert.deepEqual(tabs().map((x) => x.getAttribute('aria-label')), ['채널', '다이렉트 메시지', '에이전트', '서비스 봇']);
  assert.deepEqual(tabs().map((x) => x.getAttribute('aria-current')), [null, null, 'page', null]);
  assert.equal(s.all('.tabbar')[0].textContent, '', '글자는 두지 않아요(배지 숫자가 없을 때)');
  for (let i = 0; i < 4; i += 1) await s.on(s.all('.tab')[i], 'onClick');
  assert.deepEqual(picked, ['channel', 'dm', 'ai', 'svc']);
  await s.open(TabBar, { tab: 'ai', counts: {}, svc: false, onTab() {} });
  assert.equal(tabs().length, 3);
});

test('아래 탭이 고른 목록을 보여 주고, 본 목록은 살려 둬요. 옛 아래 띠·두 칸·알림·⋯·떠 있는 단추는 없어요', async (t) => {
  const v = await world(t, { features: { serviceBots: true } });
  assert.deepEqual([v.title(), v.names()], ['채널', ['공지', '디자인', '개발']], '채널만, 최근 것부터');
  await v.tab('dm');
  assert.deepEqual([v.title(), v.names()], ['다이렉트 메시지', ['박서준', '최유나']]);
  await v.tab('ai');
  assert.equal(v.title(), '에이전트');
  await v.tab('svc');
  assert.equal(v.title(), '서비스 봇');
  assert.equal(v.s.all('.tab-pane').length, 4);
  assert.equal(v.s.all('.tab-pane-hidden').length, 3);
  for (const gone of ['.side-dock', '.side-parts', '.side-new', '.head-more', '.tab']) assert.equal(v.s.all(gone).length, 0, gone);
  assert.ok(!v.s.all('.side-head')[0].querySelectorAll('button').some((x) => v.label(x).startsWith('알림')));
  await v.s.on(v.s.all('.side-open')[0].querySelector('button'), 'onClick');
  assert.deepEqual(v.went, [['openSide']]);
});

test('배지: 채널은 나를 부른 글이 빨간 숫자·새 글만 있으면 점(알림을 끈 방은 뺌), DM 은 안 읽은 글의 수, 에이전트·서비스 봇은 답을 기다리는 것의 수', async (t) => {
  const s = await phone(t);
  const names = async (counts) => { await s.open(TabBar, { tab: 'channel', counts, onTab() {} }); return s.all('.tab').map((x) => x.getAttribute('aria-label')); };
  const count = async (rooms) => (await names(tabCounts({ rooms }))).slice(0, 2);
  assert.deepEqual(await count([channel(1, '개발', { unread: 4, mentions: 2, muted: true })]), [ko('mobile.tabs.mentionCount', { name: '채널', n: 2 }), '다이렉트 메시지'], '알림을 끈 방이어도 나를 부른 글은 셈');
  assert.deepEqual(await count([direct(4, '최유나', { unread: 9 })]), ['채널', ko('mobile.tabs.unreadCount', { name: '다이렉트 메시지', n: 9 })]);
  assert.deepEqual(await count([channel(1, '개발', { unread: 4, muted: true })]), ['채널', '다이렉트 메시지'], '알림을 끈 방의 새 글뿐이면 없음');
  const waits = await names(tabCounts({ rooms: [], agentWaits: 2, botWaits: 1 }));
  assert.deepEqual(waits.slice(2), [ko('mobile.tabs.taskCount', { name: '에이전트', n: 2 }), ko('mobile.tabs.taskCount', { name: '서비스 봇', n: 1 })]);
  assert.deepEqual(s.all('.tab-badge').map((x) => x.textContent), ['2', '1']);
  assert.deepEqual([tabMark('ai', {}), tabMark('svc', {}), tabMark('dm', {})], [null, null, null]);
  // 서비스 봇이 일하는 중이면 Mac 막대처럼 점(확인할 것이 있으면 숫자가 앞서요)
  const working = await names(tabCounts({ rooms: [], botRunning: true }));
  assert.equal(working[3], ko('nav.rail.working', { label: '서비스 봇' }));
  assert.equal(s.all('.tab-dot').length, 1);
  assert.deepEqual(tabMark('svc', tabCounts({ rooms: [], botWaits: 2, botRunning: true })), { kind: 'count', what: 'tasks', n: 2 });
  await names({ mentions: 120 });
  assert.deepEqual(s.all('.tab-badge').map((x) => x.textContent), ['99+']);
});

test('☰ 의 점: 설정에서 볼 새 기기 로그인 요청이 있을 때만(글·작업은 아래 탭 숫자가 알려요)', async (t) => {
  const v = await world(t);
  const dot = () => v.s.all('.side-open')[0].querySelectorAll('.icon-dot').length;
  await v.show({ alertThreads: [{ unread: 1 }], counts: { activity: 3 } }); assert.equal(dot(), 0);
  await v.show({ counts: { devices: 1 } }); assert.equal(dot(), 1);
});

test('큰 제목 옆 [+]는 채널·DM 에만, 새 작업은 에이전트 목록 아래 한 줄 입력창에서, 서비스 봇에는 둘 다 없어요(Mac 에서 만들어요)', async (t) => {
  const v = await world(t, { features: { serviceBots: true } });
  assert.deepEqual([v.plus(), v.bar()], [['새 채널'], 0]);
  await v.s.press('새 채널');
  await v.tab('dm');
  assert.deepEqual(v.plus(), [ko('mobile.side.newDm')]);
  await v.s.press(ko('mobile.side.newDm'));
  assert.deepEqual(v.went, [['groupPick'], ['dmPick']]);
  await v.tab('ai');
  assert.deepEqual([v.plus(), v.bar(), v.sheets()], [[], 1, []]);
  assert.deepEqual(v.s.all('.ask-bar')[0].querySelectorAll('button').map(v.label), [ko('mobile.aiParts.attach'), ko('solo.newTask')]);
  await v.ask();
  assert.deepEqual(v.sheets(), ['새 작업']);
  await v.tab('svc');
  assert.deepEqual([v.plus(), v.bar()], [[], 1], '숨은 에이전트 목록의 것만 남아요');
  assert.equal(v.s.all('.ask-bar')[0].closest('.tab-pane').getAttribute('aria-hidden'), 'true');
});

test('[새 작업]: Mac 을 쓴 적이 없으면 입력창 대신 연결 안내로, 꺼져 있으면 까닭을 말하고, 서버와 끊겼으면 꺼졌다고 하지 않아요', async (t) => {
  await t.test('Mac 없음', async (t2) => {
    const v = await world(t2, { macs: [], rooms: [], prefs: { 'homeStartDone:7': '' } });
    await v.s.on('.home-start-row', 'onClick'); await v.settle();
    await v.tab('ai');
    assert.deepEqual([v.bar(), v.sheets()], [0, []]);
    assert.deepEqual(v.went, [['newTask'], ['settings.mac']]);
  });
  const off = () => [Object.assign(mac('b', { device: 'MacBook' }), { on: false })];
  await t.test('꺼짐', async (t2) => {
    const v = await world(t2, { macs: off() });
    await v.tab('ai'); await v.ask();
    assert.deepEqual([v.went, v.said, v.sheets()], [[], ['Mac 꺼짐'], []]);
  });
  await t.test('끊김', async (t2) => {
    const v = await world(t2, { macs: off(), more: { conn: { status: 'waiting', notice: '연결이 끊겼어요' } } });
    await v.tab('ai'); await v.ask();
    assert.deepEqual(v.said, [ko('mobile.mac.unknown')]);
  });
});

test('거르기 시트의 수: 안 읽음은 고른 워크스페이스의 그 쪽 방만, 고르면 그 방들만 남아요', async (t) => {
  const v = await world(t);
  await v.s.press('채널 거르기');
  const picks = () => v.s.all('input').filter((x) => v.s.propsOf(x).name === 'list-filter');
  assert.deepEqual(picks().map((x) => x.closest('label').textContent), ['전체', '안 읽음2'], '다이렉트 메시지의 안 읽음은 세지 않음');
  await v.s.on(picks()[1], 'onChange'); await v.settle();
  assert.deepEqual([v.names(), v.heads()], [['공지', '디자인'], ['안 읽음2']]);
});

test('거르기 시트의 그룹 수: 그 쪽·고른 워크스페이스의 방만 세요', async (t) => {
  const here = { id: 1, name: '전체 워크스페이스', isDefault: true }; const other = { id: 2, name: '팀' };
  const rooms = [channel(1, '개발', { unread: 3, spaceId: 1 }), channel(2, '팀 채널', { unread: 7, spaceId: 2 }), direct(4, '최유나', { unread: 1 })];
  const v = await world(t, { rooms, more: { space: other, spaces: [here, other], shared: { chatGroups: [{ id: 'g1', name: '섞인 그룹', roomIds: [1, 2, 4] }] } } });
  await v.s.press('채널 거르기');
  assert.ok(v.s.all('label').some((x) => x.textContent === '섞인 그룹7'), v.s.all('label').map((x) => x.textContent).join());
});

test('서비스 봇을 보는 중에 기능이 꺼지면 에이전트 목록을 보여요', async (t) => {
  const v = await world(t, { features: { serviceBots: true } });
  await v.tab('svc');
  assert.equal(v.title(), '서비스 봇');
  v.features.serviceBots = false;
  await v.show();
  assert.deepEqual([v.title(), v.names().length > 0], ['에이전트', true]);
});

test('다이렉트 메시지 줄: 상대가 접속 중이면 얼굴에 초록 점, 읽기 이름에도. 끊기면 점이 없어요', async (t) => {
  const space = { id: 1, name: '전체 워크스페이스', isDefault: true };
  // 첫 쪽(users)에 아직 없는 사람도 접속 중(onlineIds)이면 점이 있어요
  const api = async (_method, path) => (path.startsWith('/api/online') ? { members: true, paged: true, users: [{ id: 7, name: '나', online: true }], onlineIds: [7, 105], total: 40, next: 'c', hasMore: true } : { rooms: [], users: [], items: [] });
  const on = {};
  const v = await world(t, { rooms: [direct(4, '최유나'), direct(5, '박서준')], more: { space, spaces: [space] }, api, on: { on: (name, f) => { on[name] = f; }, off() {} } });
  await v.tab('dm');
  const rows = () => v.s.all('.side-row').filter((x) => !x.closest('.tab-pane-hidden')).map((x) => [x.querySelector('.side-name').textContent, x.querySelectorAll('.presence').length, /접속 중/.test(v.label(x))]);
  const until = async (n) => { for (let i = 0; i < 200 && rows().filter((r) => r[1]).length !== n; i += 1) await v.s.run(() => new Promise((r) => { setTimeout(r, 10); })); return rows(); };
  assert.deepEqual(await until(1), [['박서준', 1, true], ['최유나', 0, false]]);
  await v.s.run(() => on.event({ type: 'presence', userId: 104, online: true, name: '최유나', spaceIds: [1] }));
  assert.deepEqual(await until(2), [['박서준', 1, true], ['최유나', 1, true]]);
  await v.show({ conn: { status: 'reconnecting', notice: '끊김' } });
  assert.deepEqual(rows(), [['박서준', 0, false], ['최유나', 0, false]]);
});

test('접속자 수는 채널·다이렉트 메시지 목록의 머리에만. 끊기면 수 없이 이름만', async (t) => {
  const space = { id: 1, name: '전체 워크스페이스', isDefault: true };
  const users = [{ id: 7, name: '나', online: true }, { id: 101, name: '최유나', online: true }];
  const v = await world(t, { features: { serviceBots: true }, more: { space, spaces: [space] }, api: async (_method, path) => (path.startsWith('/api/online') ? { members: true, paged: true, users, onlineIds: [7, 101], total: 2, next: null, hasMore: false } : { rooms: [], users: [], items: [], bots: [] }) });
  const key = () => v.s.all('.online-key').map((x) => [v.label(x), x.querySelectorAll('b').map((b) => b.textContent).join('')]);
  for (let i = 0; i < 200 && !key()[0]?.[1]; i += 1) await v.s.run(() => new Promise((r) => { setTimeout(r, 10); }));
  const two = [[ko('nav.rail.online', { n: 2 }), '2']];
  assert.deepEqual(key(), two);
  await v.tab('dm'); assert.deepEqual(key(), two, '두 목록이 같은 수를 함께 써요');
  await v.tab('ai'); assert.deepEqual(key(), []);
  await v.tab('svc'); assert.deepEqual(key(), []);
  await v.show({ tab: 'channel', conn: { status: 'connecting', notice: '끊김' } });
  assert.deepEqual(key(), [[ko('nav.rail.onlineMenu'), '']]);
});

test('접속자 시트에서 프로필을 열었다가 돌아오면 시트가 그대로. 대화가 열리거나 워크스페이스를 바꾸면 닫혀요', async (t) => {
  const space = { id: 1, name: '전체 워크스페이스', isDefault: true };
  const users = [{ id: 7, name: '나', online: true }, { id: 101, name: '최유나', online: true }];
  const v = await world(t, { more: { space, spaces: [space] }, api: async (_method, path) => (path.startsWith('/api/online') ? { members: true, paged: true, users, onlineIds: [7, 101], total: 2, next: null, hasMore: false } : { rooms: [], users: [], items: [] }) });
  const people = () => v.s.all('.sheet-person').filter((x) => !x.closest('.sheet-back').getAttribute('class').includes('closing')).length;
  const open = async () => { await v.s.on('.online-key', 'onClick'); for (let i = 0; i < 200 && people() !== 2; i += 1) await v.s.run(() => new Promise((r) => { setTimeout(r, 10); })); return people(); };
  assert.equal(await open(), 2);
  await v.s.run(() => v.s.propsOf(v.s.all('.sheet-person')[1]).onClick()); await v.settle();
  assert.deepEqual([v.went.at(-1).slice(0, 2).map((x) => x.userId ?? x), people()], [['profile', 101], 2]);
  await v.show({ over: 'profile' }); assert.equal(people(), 2);
  await v.show({ over: '' }); assert.equal(people(), 2, '프로필에서 돌아옴');
  await v.show({ over: 'profile' }); await v.show({ over: 'room' }); assert.equal(people(), 0, '프로필에서 대화로 감');
  await v.show({ over: '' }); assert.equal(people(), 0);
  assert.equal(await open(), 2);
  await v.show({ space: { id: 2, name: '디자인' } }); assert.equal(people(), 0);
});

test('접속자 시트의 찾기: 아직 받지 않은 사람도 서버에서 찾고, 프로필에 다녀와도 그대로, 닫으면 비워요', async (t) => {
  const space = { id: 1, name: '전체 워크스페이스', isDefault: true };
  const all = [{ id: 7, name: '나', online: true }, { id: 101, name: '최유나', online: true }];
  const asked = []; let fail = false; const on = {};
  const v = await world(t, { more: { space, spaces: [space] }, on: { on: (name, f) => { on[name] = f; }, off() {} }, api: async (_method, path) => {
    const q = new URL(path, 'http://x').searchParams.get('q');
    if (q) { asked.push(q); if (fail) throw new Error('끊김'); return { members: true, users: q === '최' ? [all[1], { id: 140, name: '최은호', online: false }] : [] }; }
    return path.startsWith('/api/online') ? { members: true, paged: true, users: all, onlineIds: [7, 101, 140], total: 40, next: 'c', hasMore: true } : { rooms: [], users: [], items: [] };
  } });
  const sheet = () => v.s.all('.sheet-back').filter((x) => !x.getAttribute('class').includes('closing'))[0];
  const people = () => (sheet()?.querySelectorAll('.sheet-person') || []).map((x) => [x.querySelector('.sheet-person-name').textContent, x.querySelectorAll('.presence').length]);
  const input = () => sheet().querySelectorAll('input')[0];
  const until = async (ok) => { for (let i = 0; i < 200 && !ok(); i += 1) await v.s.run(() => new Promise((r) => { setTimeout(r, 10); })); };
  await v.s.on('.online-key', 'onClick'); await until(() => people().length === 2);
  await v.s.type(input(), '최');
  assert.deepEqual(people(), [['최유나', 1]], '답이 오기 전에는 받은 줄 가운데서');
  await until(() => people().length === 2);
  assert.deepEqual([people(), asked], [[['최유나', 1], ['최은호', 1]], ['최']], '점은 지금 접속 목록으로');
  await v.show({ over: 'profile' }); await v.show({ over: '' });
  assert.deepEqual([people().length, input().value], [2, '최']);
  await v.s.type(input(), '없는'); await until(() => sheet().querySelectorAll('.online-note').length);
  assert.equal(sheet().querySelectorAll('.online-note')[0].textContent, ko('nav.people.noMatch', { q: '없는' }));
  fail = true;
  await v.s.type(input(), '최은'); await until(() => sheet().querySelectorAll('.fail-row').length);
  assert.deepEqual([sheet().querySelectorAll('.fail-row').length, sheet().querySelectorAll('.online-note').length], [1, 0], '찾지 못한 것과 없는 것은 달라요');
  await v.s.on(sheet().querySelectorAll('[data-close]')[0], 'onClick'); await v.settle(); await until(() => !sheet());
  await v.s.on('.online-key', 'onClick'); await until(() => people().length === 2);
  assert.equal(input().value, '');
  // 같은 말을 다시 찾아도 지난 답이 먼저 나오지 않고, 구성원이 바뀌면 찾은 줄도 다시 물어요
  fail = false; asked.length = 0;
  await v.s.type(input(), '최'); await v.settle();
  assert.deepEqual(people(), [['최유나', 1]]);
  await until(() => people().length === 2);
  await v.s.run(() => on.event({ type: 'spaces.changed' })); await until(() => asked.length === 2);
  assert.deepEqual([asked, people().length], [['최', '최'], 2]);
  fail = true;
  await v.s.run(() => on.event({ type: 'spaces.changed' })); await until(() => sheet().querySelectorAll('.fail-row').length);
  assert.equal(people().length, 2, '다시 묻지 못해도 찾은 줄은 남아요');
});

test('처음 쓰는 사람의 시작 목록: [AI에게 맡기기]는 에이전트 탭으로 옮겨 새 작업 시트를 열어요', async (t) => {
  const v = await world(t, { rooms: [], prefs: { 'homeStartDone:7': '' } });
  assert.equal(v.s.all('.home-start-row').length, 4);
  await v.s.on('.home-start-row', 'onClick'); await v.settle();
  assert.deepEqual(v.went, [['newTask']]);
  await v.tab('ai');
  assert.deepEqual(v.sheets(), ['새 작업']);
});

test('시작 목록은 대화가 셋 이상이면 한 일이 없어도 보이지 않아요', async (t) => {
  const v = await world(t, { prefs: { 'homeStartDone:7': '' } });
  assert.equal(v.s.all('.home-start').length, 0);
});

test('새 작업 시트: "/" 목록은 글 칸 위에 여러 줄로 뜨고, 시트의 제목 줄 아래까지만 커져요', async (t) => {
  const commands = ['review', 'init'].map((op) => ({ group: 'command', kind: 'app', name: op, desc: `${op} 설명`, hint: '', aliases: [], op })).concat(['표-만들기', '글-다듬기'].map((name) => ({ group: 'skill', kind: 'skill', name, desc: '스킬', hint: '', aliases: [] })));
  const v = await world(t, { commands });
  await v.tab('ai'); await v.ask();
  Object.assign(v.boxes, { 'sheet-heading': { top: 60, bottom: 104 }, 'slash-seat': { top: 700, bottom: 700 }, bar: { top: 0, bottom: 300 } });
  const box = v.s.all('.task-compose')[0];
  box.value = '/'; box.selectionStart = 1; box.selectionEnd = 1;
  await v.s.run(() => v.s.propsOf(box).onChange({ target: box, currentTarget: box, nativeEvent: {} })); await v.settle();
  const list = v.s.all('.slash-picks')[0];
  assert.deepEqual(list.querySelectorAll('.pick-name').map((x) => x.textContent).sort(), ['글-다듬기', '표-만들기', '/init', '/review'].sort());
  const seat = list.closest('.slash-seat');
  const kids = [...seat.parentNode.childNodes];
  assert.ok(kids.indexOf(seat) < kids.findIndex((x) => String(x.getAttribute?.('class') || '').includes('composer-card')), '입력창 앞(위)');
  assert.equal(v.vars['--slash-room'], '582px', '자리의 위(700) - 제목 줄 아래(104) - 여백 14');
});

test('새 작업 시트의 모델: 고른 모델이 칩에 보이고, Mac 이 목록을 주지 못했으면 칩은 "모델"·시트는 까닭 한 줄', async (t) => {
  const open = (name, choices, want) => t.test(name, async (t2) => {
    const v = await world(t2, { macs: [Object.assign(mac('a', { device: 'MacBook' }), { info: { defaultFolder: '/w', folders: [], ais: [claude(choices)] } })] });
    await v.tab('ai'); await v.ask();
    const chip = v.s.all('.ai-chip-model')[0].textContent;
    await v.s.on(v.s.all('.ai-chip-model')[0].closest('button'), 'onClick'); await v.settle();
    assert.deepEqual([chip, v.s.all('.model-pane')[0].textContent], want);
  });
  await open('목록 있음', OPUS, ['Opus', 'Opus']);
  await open('목록 없음', [], [ko('ai.chat.model'), '모델 목록을 불러오지 못했어요.']);
});

test('지금 탭을 다시 누르면 맨 위로만 가고, 이미 맨 위면 보던 쪽의 거르기·그룹을 풀어요', async (t) => {
  const picked = [];
  const v = await world(t, { more: { setGroupSel: (kind, id) => picked.push([kind, id]) } });
  const unread = async () => { await v.s.press('채널 거르기'); await v.s.on(v.s.all('input').filter((x) => v.s.propsOf(x).name === 'list-filter')[1], 'onChange'); await v.settle(); };
  await unread();
  assert.deepEqual(v.names(), ['공지', '디자인']);
  picked.length = 0;
  const box = { scrollTop: 40, scrollTo(o) { box.scrollTop = o.top; } };
  v.s.all('.tab-body')[0].querySelector = (sel) => { assert.equal(sel, '.tab-pane:not(.tab-pane-hidden) .scroll', '보이는 쪽의 목록'); return box; };
  let n = 0;
  const again = () => v.show({ reselect: ++n });
  await again();
  assert.deepEqual([box.scrollTop, v.names(), picked], [0, ['공지', '디자인'], []], '내려와 있으면 맨 위로만');
  await again();
  assert.deepEqual([v.names(), picked], [['공지', '디자인', '개발'], [['channel', '전체']]]);
  // 다른 탭에 갔다 오는 것만으로는 풀리지 않고, 풀고 난 뒤에도 다시 눌러 또 풀 수 있어요
  await unread();
  await v.tab('ai'); await v.tab('channel');
  assert.deepEqual(v.names(), ['공지', '디자인']);
  await again();
  assert.deepEqual(v.names(), ['공지', '디자인', '개발']);
});

test('DM 목록을 당기면 방 목록과 함께 접속자 수도 다시 받아요', async (t) => {
  let pulls = 0; let online = [{ id: 101, name: '최유나', online: true }];
  const space = { id: 1, name: '전체 워크스페이스', isDefault: true };
  const v = await world(t, { more: { space, spaces: [space], pullAll: async () => { pulls += 1; } }, api: async (_method, path) => (path.startsWith('/api/online') ? { members: true, paged: true, users: online, onlineIds: online.map((u) => u.id), total: 3, next: null, hasMore: false } : { rooms: [] }) });
  await v.tab('dm');
  const count = () => Number(v.s.all('.online-key b')[0]?.textContent ?? 0);
  const seen = async (n) => { for (let k = 0; k < 200 && count() !== n; k += 1) await v.s.run(() => new Promise((r) => { setTimeout(r, 10); })); return count(); }; // 잠깐 모아 한 번에 받아요. 나는 늘 접속 중
  assert.equal(await seen(2), 2);
  online = [...online, { id: 102, name: '박서준', online: true }];
  await v.s.run(() => Promise.all(refreshVisibleJobs({ doc: null }))); await v.settle();
  assert.deepEqual([pulls, await seen(3)], [1, 3]);
});

test('에이전트 목록 위 기다림 띠: 서비스 봇의 확인만 있으면 없고(서비스 봇 탭의 숫자가 말해요), 목록에 줄이 없는 작업이 기다리면 나와요', async (t) => {
  const svc = { id: 's1', ai: 'claude', svcBot: { botId: 3, name: '빌드봇' } };
  const task = { id: 'r1', ai: 'claude', scope: { kind: 'solo', key: 'solo:claude:other' } }; // 줄이 있는 작업은 그 줄이 말해요
  for (const [name, asks, bands] of [['서비스 봇만', [svc], 0], ['작업도', [svc, task], 1]]) await t.test(name, async (t2) => {
    const v = await world(t2, { features: { serviceBots: true }, asks });
    await v.tab('ai');
    assert.equal(v.s.all('.task-approvals').length, bands);
  });
});

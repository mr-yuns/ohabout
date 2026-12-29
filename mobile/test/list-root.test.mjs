// 로그인 뒤 첫 화면(ui/ListRoot.jsx): 아래의 찾기와 탭 셋(채팅 · 에이전트 · 설정), 위의 두 칸(채널|DM, 에이전트|서비스 봇), 머리의 알림·⋯, 새로 만들기 단추, 새 작업 시트를 그려서 눌러 봐요.
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { load, loadApp, memoryPrefs, phone, quietRoom } from './support/screen.mjs';
import { join, mac } from './support/twoMacs.mjs';
import { ko } from './support/dict.mjs';
import { tabCounts } from '../src/ui/navLists.js';

const { default: ListRoot } = await load('ui/ListRoot.jsx');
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
    go: (...x) => went.push(x), toast: (text) => said.push(text), openRoom: (...x) => went.push(['room', ...x]), pullAll: async () => {}, refreshAll: async () => {}, loadTurn: async () => {}, ...more,
  };
  const Root = (props) => React.createElement(ApprovalContext.Provider, { value: { list: asks, open() {} } }, React.createElement(ListRoot, props));
  const settle = async () => { for (let i = 0; i < 8; i += 1) await s.settle(); };
  const show = async (over = {}) => { Object.assign(c, over); await s.open(Root, { c: { ...c } }); await settle(); };
  await show();
  const label = (el) => el.getAttribute('aria-label') || el.textContent;
  const pane = () => s.all('.tab-pane').find((x) => !x.getAttribute('class').includes('tab-pane-hidden'));
  return {
    s, p, went, said, settle, show, vars, boxes, label, features,
    tabs: () => s.all('.tab').map(label),
    parts: () => s.all('.side-part').map((x) => [x.textContent, x.getAttribute('aria-checked') === 'true']),
    tab: async (at) => { await s.on(s.all('.tab')[at], 'onClick'); await settle(); },
    part: async (at) => { await s.on(s.all('.side-part')[at], 'onClick'); await settle(); },
    names: () => pane().querySelectorAll('.side-name').map((x) => x.textContent),
    heads: () => pane().getElementsByTagName('*').filter((x) => x.tagName === 'H2').map((x) => x.textContent),
    title: () => s.all('.side-space')[0].textContent,
    make: async () => { await s.on('.side-new', 'onClick'); await settle(); },
    menu: async () => { await s.on('.head-more', 'onClick'); await settle(); },
    sheets: () => s.all('.sheet-heading').map((x) => x.textContent),
  };
}
const CHAT = 0; const AI = 1; const SETTINGS = 2;

test('아래 줄: 맨 앞에 찾기, 그다음 채팅·에이전트·설정. 그림만 있고 이름은 화면 읽기에', async (t) => {
  const v = await world(t);
  const dock = v.s.all('.side-dock')[0];
  assert.deepEqual(dock.querySelectorAll('button').map((x) => v.label(x).split(',')[0]), ['검색', '채팅', '에이전트', '설정']);
  assert.equal(dock.textContent, '', '글자는 두지 않아요(배지 숫자가 없을 때)');
  assert.deepEqual(TABS.map((x) => x.id), ['chat', 'ai', 'settings']);
  await v.s.on('.side-find', 'onClick');
  assert.deepEqual(v.went, [['search']]);
});

test('위의 두 칸으로 채널·DM 을 바꾸고, 다른 탭에 갔다 와도 보던 쪽 그대로', async (t) => {
  const v = await world(t, { features: { serviceBots: true } });
  assert.deepEqual(v.parts(), [['채널', true], ['DM', false]]);
  assert.deepEqual(v.names(), ['공지', '디자인', '개발'], '채널만, 최근 것부터');
  await v.part(1);
  assert.deepEqual(v.names(), ['박서준', '최유나'], '다이렉트 메시지만');
  await v.tab(AI);
  assert.deepEqual(v.parts(), [['에이전트', true], ['서비스 봇', false]]);
  await v.part(1);
  await v.tab(CHAT);
  assert.deepEqual(v.parts(), [['채널', false], ['DM', true]]);
  await v.tab(AI);
  assert.deepEqual(v.parts(), [['에이전트', false], ['서비스 봇', true]]);
  // 다른 화면에서 부르는 이름: 채널·DM 은 그 쪽으로, 홈은 채팅에서 보던 쪽으로
  await v.show({ tabReq: { tab: 'channels' } });
  assert.deepEqual(v.parts(), [['채널', true], ['DM', false]]);
  await v.show({ tabReq: { tab: 'dms' } });
  await v.show({ tabReq: { tab: 'ai' } });
  await v.show({ tabReq: { tab: 'home' } });
  assert.deepEqual(v.parts(), [['채널', false], ['DM', true]]);
});

test('서비스 봇을 쓰지 않는 사람은 에이전트 탭에 두 칸이 없고, 설정에는 두 칸·알림·⋯·새로 만들기가 없어요', async (t) => {
  const v = await world(t);
  await v.tab(AI);
  assert.deepEqual([v.parts(), v.title()], [[], '에이전트']);
  await v.tab(SETTINGS);
  assert.equal(v.title(), '설정');
  assert.deepEqual(['.side-parts', '.side-keys', '.side-new'].map((x) => v.s.all(x).length), [0, 0, 0]);
});

test('배지: 채팅은 나를 부른 글이 빨간 숫자·새 글만 있으면 점(알림을 끈 방은 뺌), 에이전트는 답을 기다리는 것의 수', async (t) => {
  const asks = [{ id: 'r1', ai: 'claude', scope: { kind: 'solo', key: 'solo:claude:k1' } }, { id: 'r2', ai: 'claude', scope: { kind: 'solo', key: 'solo:claude:k1' } }, { id: 'r3', ai: 'claude', svcBot: { botId: 3, name: '빌드봇' } }];
  const v = await world(t, { features: { serviceBots: true }, asks });
  assert.deepEqual(v.tabs(), [ko('mobile.tabs.newDot', { name: '채팅' }), ko('mobile.tabs.taskCount', { name: '에이전트', n: 2 }), '설정'], '한 작업의 요청 둘은 하나 + 서비스 봇의 확인 하나');
  assert.deepEqual([v.s.all('.tab-dot').length, v.s.all('.tab-badge').map((x) => x.textContent)], [1, ['2']]);
  // 두 칸 가운데 보지 않는 쪽에만 점: DM 에 새 글, 서비스 봇에 기다리는 확인
  assert.deepEqual(v.s.all('.side-part').map(v.label), ['채널', ko('mobile.tabs.newDot', { name: '다이렉트 메시지' })]);
  await v.tab(AI);
  assert.deepEqual(v.s.all('.side-part').map(v.label), ['에이전트', ko('mobile.tabs.taskCount', { name: '서비스 봇', n: 1 })]);
  assert.equal(v.s.all('.side-dot').length, 1);
  await v.tab(CHAT);
  const count = async (rooms) => { await v.show({ rooms, counts: tabCounts({ rooms }) }); return v.tabs()[0]; };
  assert.equal(await count([channel(1, '개발', { unread: 4, mentions: 2, muted: true }), direct(4, '최유나', { unread: 9 })]), ko('mobile.tabs.mentionCount', { name: '채팅', n: 2 }), '알림을 끈 방이어도 나를 부른 글은 셈');
  assert.equal(await count([direct(4, '최유나', { unread: 9 })]), ko('mobile.tabs.newDot', { name: '채팅' }), 'DM 의 새 글만 있어도 점');
  assert.equal(await count([channel(1, '개발', { unread: 4, muted: true })]), '채팅', '알림을 끈 방의 새 글뿐이면 없음');
  assert.deepEqual([tabMark('settings', { devices: 1 }), tabMark('ai', {}), tabMark('chat', {})], [{ kind: 'count', what: 'devices', n: 1 }, null, null]);
  await v.s.open(TabBar, { tab: 'chat', counts: { mentions: 120 }, onTab() {} });
  assert.deepEqual(v.s.all('.tab-badge').map((x) => x.textContent), ['99+']);
});

test('새로 만들기 단추는 보는 쪽의 것: 새 채널 · 새 메시지 · 새 작업, 서비스 봇에는 없음(Mac 에서 만들어요)', async (t) => {
  const v = await world(t, { features: { serviceBots: true } });
  const name = () => v.s.all('.side-new').map((x) => x.textContent);
  assert.deepEqual(name(), ['새 채널']);
  await v.make();
  await v.part(1);
  assert.deepEqual(name(), ['새 메시지']);
  await v.make();
  assert.deepEqual(v.went, [['groupPick'], ['dmPick']]);
  await v.tab(AI);
  assert.deepEqual(name(), ['새 작업']);
  assert.deepEqual(v.sheets(), []);
  await v.make();
  assert.deepEqual(v.sheets(), ['새 작업']);
  await v.part(1);
  assert.deepEqual(name(), []);
});

test('[새 작업]: Mac 을 쓴 적이 없으면 연결 안내로, 꺼져 있으면 까닭을 말하고, 서버와 끊겼으면 꺼졌다고 하지 않아요', async (t) => {
  await t.test('Mac 없음', async (t2) => {
    const v = await world(t2, { macs: [] });
    await v.tab(AI); await v.make();
    assert.deepEqual([v.went, v.said, v.sheets()], [[['settings.mac']], [], []]);
  });
  const off = () => [Object.assign(mac('b', { device: 'MacBook' }), { on: false })];
  await t.test('꺼짐', async (t2) => {
    const v = await world(t2, { macs: off() });
    await v.tab(AI); await v.make();
    assert.deepEqual([v.went, v.said, v.sheets()], [[], ['Mac 꺼짐'], []]);
  });
  await t.test('끊김', async (t2) => {
    const v = await world(t2, { macs: off(), more: { conn: { status: 'waiting', notice: '연결이 끊겼어요' } } });
    await v.tab(AI); await v.make();
    assert.deepEqual(v.said, [ko('mobile.mac.unknown')]);
  });
});

test('머리: 알림과 ⋯ 이 채팅·에이전트에 있고, ⋯ 에는 가끔 여는 목록이 그 수와 함께', async (t) => {
  const more = { turn: { status: 'ready', list: { decisions: [{ id: 1 }], questions: [{ id: 2 }, { id: 3 }] } }, alertThreads: [{ unread: 4 }, { unread: 0 }, { unread: 1 }] };
  const v = await world(t, { features: { memos: true }, more: { ...more, counts: { activity: 6 } } });
  const keys = () => v.s.all('.side-keys')[0].querySelectorAll('button').map(v.label);
  assert.deepEqual(keys().slice(-2), [ko('mobile.parts.withBadge', { label: '알림', n: 6 }), '더 보기']);
  await v.s.on(v.s.all('.side-keys')[0].querySelectorAll('button').at(-2), 'onClick');
  assert.deepEqual(v.went.splice(0), [['notifications']]);
  const rows = () => v.s.all('.sheet-item').map((x) => x.textContent);
  await v.menu();
  assert.deepEqual(rows(), [`${ko('home.board.cardAsk')}3`, `${ko('chat.threads.title')}2`, ko('chat.bookmarks.title'), ko('home.memo.title'), ko('home.board.cardDone'), ko('nav.browseChannels')], '질문은 판정도 셈, 스레드는 새 답글이 있는 것만');
  for (const [i, to] of ['questions', 'threads', 'bookmarks', 'memos', 'homeDone', 'browseChannels'].entries()) {
    if (i) await v.menu();
    await v.s.on(v.s.all('.sheet-item')[i], 'onClick'); await v.settle();
    assert.deepEqual(v.went.splice(0), [[to]]);
  }
  await v.tab(AI);
  assert.deepEqual(keys().slice(-2), [ko('mobile.parts.withBadge', { label: '알림', n: 6 }), '더 보기']);
});

test('머리 ⋯: 메모를 쓰지 않는 사람은 그 줄이 없고, 기다리는 것이 없으면 수도 없어요', async (t) => {
  const plain = await world(t);
  await plain.menu();
  assert.deepEqual(plain.s.all('.sheet-item').map((x) => x.textContent), [ko('home.board.cardAsk'), ko('chat.threads.title'), ko('chat.bookmarks.title'), ko('home.board.cardDone'), ko('nav.browseChannels')]);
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
  await v.tab(AI); await v.part(1);
  assert.deepEqual(v.parts().map((x) => x[1]), [false, true]);
  v.features.serviceBots = false;
  await v.show();
  assert.deepEqual([v.parts(), v.names().length > 0], [[], true]);
});

test('DM 목록 위: 접속한 사람이 나뿐이어도 구성원 시트로 갈 수 있어요', async (t) => {
  const space = { id: 1, name: '전체 워크스페이스', isDefault: true };
  const users = [{ id: 7, name: '나', online: true }, { id: 101, name: '최유나', online: false }];
  const v = await world(t, { more: { space, spaces: [space] }, api: async (_method, path) => (path.startsWith('/api/online') ? { members: true, paged: true, users, onlineIds: [7], total: 2, next: null, hasMore: false } : { rooms: [], users: [], items: [] }) });
  await v.part(1);
  for (let i = 0; i < 200 && !v.s.all('.side-face').length; i += 1) await v.s.run(() => new Promise((r) => { setTimeout(r, 10); }));
  assert.deepEqual([v.heads()[0], v.s.all('.side-face').map((x) => x.querySelector('small')?.textContent ?? x.textContent.slice(1)), v.s.all('.presence').length], ['구성원', ['최유나'], 0]);
  await v.s.press(/접속 중/); await v.settle();
  assert.equal(v.s.all('.sheet-person').length, 2);
});

test('처음 쓰는 사람의 시작 목록: [AI에게 맡기기]는 에이전트 쪽으로 옮겨 새 작업 시트를 열어요', async (t) => {
  const v = await world(t, { rooms: [], prefs: { 'homeStartDone:7': '' } });
  assert.equal(v.s.all('.home-start-row').length, 4);
  await v.s.on('.home-start-row', 'onClick'); await v.settle();
  assert.deepEqual([v.s.all('.side-new').map((x) => x.textContent), v.sheets()], [['새 작업'], ['새 작업']]);
});

test('시작 목록은 대화가 셋 이상이면 한 일이 없어도 보이지 않아요', async (t) => {
  const v = await world(t, { prefs: { 'homeStartDone:7': '' } });
  assert.equal(v.s.all('.home-start').length, 0);
});

test('새 작업 시트: "/" 목록은 글 칸 위에 여러 줄로 뜨고, 시트의 제목 줄 아래까지만 커져요', async (t) => {
  const commands = ['review', 'init'].map((op) => ({ group: 'command', kind: 'app', name: op, desc: `${op} 설명`, hint: '', aliases: [], op })).concat(['표-만들기', '글-다듬기'].map((name) => ({ group: 'skill', kind: 'skill', name, desc: '스킬', hint: '', aliases: [] })));
  const v = await world(t, { commands });
  await v.tab(AI); await v.make();
  Object.assign(v.boxes, { 'sheet-heading': { top: 60, bottom: 104 }, 'slash-seat': { top: 700, bottom: 700 }, bar: { top: 0, bottom: 300 } });
  const box = v.s.all('.task-compose')[0];
  box.value = '/'; box.selectionStart = 1; box.selectionEnd = 1;
  await v.s.run(() => v.s.propsOf(box).onChange({ target: box, currentTarget: box, nativeEvent: {} })); await v.settle();
  const list = v.s.all('.slash-picks')[0];
  assert.deepEqual(list.querySelectorAll('.pick-name').map((x) => x.textContent).sort(), ['/글-다듬기', '/표-만들기', '/init', '/review'].sort());
  const seat = list.closest('.slash-seat');
  const kids = [...seat.parentNode.childNodes];
  assert.ok(kids.indexOf(seat) < kids.findIndex((x) => String(x.getAttribute?.('class') || '').includes('composer-card')), '입력창 앞(위)');
  assert.equal(v.vars['--slash-room'], '582px', '자리의 위(700) - 제목 줄 아래(104) - 여백 14');
});

test('새 작업 시트의 모델: 고른 모델이 칩에 보이고, Mac 이 목록을 주지 못했으면 칩은 "모델"·시트는 까닭 한 줄', async (t) => {
  const open = (name, choices, want) => t.test(name, async (t2) => {
    const v = await world(t2, { macs: [Object.assign(mac('a', { device: 'MacBook' }), { info: { defaultFolder: '/w', folders: [], ais: [claude(choices)] } })] });
    await v.tab(AI); await v.make();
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
  await v.tab(CHAT);
  assert.deepEqual([box.scrollTop, v.names(), picked], [0, ['공지', '디자인'], []], '내려와 있으면 맨 위로만');
  await v.tab(CHAT);
  assert.deepEqual([v.names(), picked], [['공지', '디자인', '개발'], [['channel', '전체']]]);
  // 다른 탭에 갔다 오는 것만으로는 풀리지 않고, 풀고 난 뒤에도 다시 눌러 또 풀 수 있어요
  await unread();
  await v.tab(AI); await v.tab(CHAT);
  assert.deepEqual(v.names(), ['공지', '디자인']);
  await v.tab(CHAT);
  assert.deepEqual(v.names(), ['공지', '디자인', '개발']);
});

test('설정에서 다시 누르면 설정 찾기에 쓴 말을 지워요', async (t) => {
  const v = await world(t, { on: { accounts: async () => [], serverUrl: 'https://room.example.com' }, more: { push: { state: 'off' } } });
  await v.tab(SETTINGS);
  const field = () => v.s.all('.settings-search')[0]?.querySelector('input');
  for (let i = 0; i < 200 && !field(); i += 1) await v.s.run(() => new Promise((r) => { setTimeout(r, 10); })); // 눌러야 받는 화면
  await v.s.type(field(), '알림'); await v.settle();
  assert.equal(v.s.propsOf(field()).value, '알림');
  await v.tab(SETTINGS);
  assert.equal(v.s.propsOf(field()).value, '');
});

test('DM 목록을 당기면 방 목록과 함께 접속 중인 사람도 다시 받아요', async (t) => {
  let pulls = 0; let online = [{ id: 101, name: '최유나', online: true }];
  const space = { id: 1, name: '전체 워크스페이스', isDefault: true };
  const v = await world(t, { more: { space, spaces: [space], pullAll: async () => { pulls += 1; } }, api: async (_method, path) => (path.startsWith('/api/online') ? { members: true, paged: true, users: online, onlineIds: online.map((u) => u.id), total: 3, next: null, hasMore: false } : { rooms: [] }) });
  await v.part(1);
  const faces = () => v.s.all('.side-face').map((x) => x.textContent);
  const seen = async (n) => { for (let i = 0; i < 200 && faces().length !== n; i += 1) await v.s.run(() => new Promise((r) => { setTimeout(r, 10); })); return faces().length; }; // 잠깐 모아 한 번에 받아요
  assert.equal(await seen(1), 1);
  online = [...online, { id: 102, name: '박서준', online: true }];
  await v.s.run(() => Promise.all(refreshVisibleJobs({ doc: null }))); await v.settle();
  assert.deepEqual([pulls, await seen(2)], [1, 2]);
});

test('에이전트 목록 위 기다림 띠: 서비스 봇의 확인만 있으면 없고(그 칸의 점이 말해요), 목록에 줄이 없는 작업이 기다리면 나와요', async (t) => {
  const svc = { id: 's1', ai: 'claude', svcBot: { botId: 3, name: '빌드봇' } };
  const task = { id: 'r1', ai: 'claude', scope: { kind: 'solo', key: 'solo:claude:other' } }; // 줄이 있는 작업은 그 줄이 말해요
  for (const [name, asks, bands] of [['서비스 봇만', [svc], 0], ['작업도', [svc, task], 1]]) await t.test(name, async (t2) => {
    const v = await world(t2, { features: { serviceBots: true }, asks });
    await v.tab(AI);
    assert.equal(v.s.all('.task-approvals').length, bands);
    assert.equal(v.s.all('.side-dot').length, 1, '서비스 봇 칸의 점');
  });
});

// 알림 판의 모두 읽음: 읽음 표시할 줄 고르기, 실패 세기(스레드 throw·에이전트 false), 세션 바뀜(stale), 50개 초과 안내
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ASKS_SEEN_KEPT, READ_ALL_MAX, aiAskKey, askSeenKey, extAskKey, failedKey, failedNew, freshCount, newAsks, readAllAlerts, readAllNotice, readableCount, readAskSeen, settleSeen, turnIsNew, turnSeenKeys, withAskSeen, writeAskSeen } from '../src/lib/readAlerts.js';
import { turnKey, turnLists } from '../src/lib/myTurn.js';
import { sessionKeys, strayDrafts } from '../src/lib/draftKey.js';
import { bundle, screen } from './botScreen.mjs';

const threads = (n) => ({ items: Array.from({ length: n }, (_, i) => ({ roomId: 1, threadId: i + 1, lastId: i + 10 })) });
const agents = (n) => Array.from({ length: n }, (_, i) => ({ key: `a${i}`, unreadReply: `r${i}` }));

test('읽음으로 표시할 수 있는 줄: lastId 가 있는 스레드와 unreadReply 가 있는 에이전트 답만', () => {
  assert.equal(readableCount({ threads: { items: [{ lastId: 5 }, { lastId: 0 }] }, agents: [{ unreadReply: 'x' }, {}] }), 2);
  assert.equal(readableCount({}), 0);
});

test('새 점이 있는 줄 수: 서비스 봇 확인 + 기다리는 외부 요청 + 스레드 + 에이전트', () => {
  assert.equal(freshCount({ svcAsks: [{}], svcExtAsks: [{ state: 'pending' }, { state: 'done' }], threads: threads(2), agents: agents(3) }), 7);
  assert.equal(freshCount({}), 0);
});

test('서비스 봇 확인·외부 요청: 읽으면 점만 지우고 할 일은 남음. 모두 읽음은 점이 있는 것만 읽고, 새로 온 것에는 다시 점이 있음', async () => {
  const lists = { svcAsks: [{ id: 'a', createdAt: 'T1' }], svcExtAsks: [{ id: 'a', state: 'pending', expiresAt: 'E1' }, { id: 'b', state: 'pending', expiresAt: 'E1' }, { id: 'c', state: 'expired', expiresAt: 'E1' }] };
  assert.deepEqual(newAsks(lists).flat(), ['svc:a:T1', 'ext:a:E1', 'ext:b:E1'], '두 목록의 번호가 같아도 따로, 끝난 요청은 줄이 없으니 빼요');
  assert.equal(readableCount(lists), 3, '이 줄뿐이어도 모두 읽음을 누를 수 있음');
  let seen = withAskSeen([], 'ext:a:E1');
  assert.deepEqual(newAsks({ ...lists, askSeen: seen }).flat(), ['svc:a:T1', 'ext:b:E1']);
  assert.equal(freshCount({ ...lists, askSeen: seen, threads: threads(1) }), 3);
  const r = await readAllAlerts({ ...lists, askSeen: seen, threads: threads(120), agents: [], readAsk: async (key) => { seen = withAskSeen(seen, key); }, readThread: async () => {} });
  assert.deepEqual(r, { total: 122, done: 122, failed: 0, stale: false });
  assert.deepEqual([...seen].sort(), ['ext:a:E1', 'ext:b:E1', 'svc:a:T1']);
  assert.equal(readableCount({ ...lists, askSeen: seen }), 0);
  assert.equal(freshCount({ ...lists, askSeen: seen }), 0);
  assert.deepEqual(newAsks({ svcExtAsks: [...lists.svcExtAsks, { id: 'd', state: 'pending', expiresAt: 'E2' }], askSeen: seen }).flat(), ['ext:d:E2']);
  const merged = { ...lists.svcExtAsks[0], expiresAt: 'E2' };
  assert.deepEqual(newAsks({ svcExtAsks: [merged, lists.svcExtAsks[1]], askSeen: seen }).flat(), ['ext:a:E2'], '같은 사람이 또 부탁해 앞 요청에 합쳐지면(번호는 같고 끝나는 때만 늘어남) 그 줄만 다시 새 점');
  assert.deepEqual(newAsks({ svcExtAsks: [{ ...merged }], askSeen: withAskSeen(seen, extAskKey(merged)) }), [], '읽은 뒤 목록을 다시 받아도 점이 되살아나지 않음');
  assert.deepEqual(newAsks({ svcAsks: [{ id: 'a', createdAt: 'T2' }], askSeen: seen }).flat(), ['svc:a:T2'], '앱을 다시 켜 번호가 같아도 새로 온 확인에는 점이 있음');
  assert.equal(withAskSeen(seen, 'ext:a:E1'), seen, '이미 읽은 것이면 같은 목록(화면을 다시 그리지 않음)');
});

// 내 차례 줄도 읽음이 있음(2026-12-28 소유자: 모두 읽음을 눌러도 종 배지가 그대로였음)
const mineOf = (turn, checks, local) => turnLists(turn, checks, [{ id: 1, title: '배포', joined: true }, { id: 2, title: '결제', joined: true }], [], local);
const full = () => mineOf({
  decisions: [{ type: 'decision', roomId: 1, messageId: 10, createdAt: '2026-12-01T01:00:00Z', title: 'a' }],
  questions: [{ type: 'question', roomId: 1, messageId: 11, createdAt: '2026-12-01T02:00:00Z', title: 'b' }],
  stages: [{ type: 'stage', roomId: 2, stageId: 's1', updatedAt: '2026-12-01T03:00:00Z' }],
  games: [{ type: 'game', roomId: 1, messageId: 12, deadline: '2026-12-01T09:00:00Z' }],
}, { 1: { results: 2 } }, { approvals: [{ id: 'p1', roomId: 1, createdAt: '2026-12-01T04:00:00Z' }], reviews: { 2: 1 }, reminders: [{ fired: true, roomId: 1, messageId: 13, at: '2026-12-01T05:00:00Z', body: 'c' }] });

test('모두 읽음: 내 차례의 모든 줄이 배지에서 빠지고(0) 줄은 그대로 남으며, 읽을 것이 없으면 단추가 꺼짐', async () => {
  const turn = full();
  assert.deepEqual(turn.mine.map((x) => x.why || x.type), ['approval', 'game', 'decision', 'question', 'remind', 'review', 'flow', 'stage']);
  let seen = [];
  const all = () => ({ turn, threads: threads(0), agents: [], askSeen: seen });
  assert.equal(freshCount(all()), 8);
  assert.equal(readableCount(all()), 8, '내 차례뿐이어도 누를 수 있음');
  const r = await readAllAlerts({ ...all(), readAsk: async (keys) => { seen = withAskSeen(seen, keys); } });
  assert.deepEqual(r, { total: 8, done: 8, failed: 0, stale: false });
  assert.deepEqual([freshCount(all()), readableCount(all()), turn.mine.length], [0, 0, 8]);
  assert.equal(freshCount({ ...all(), turn: full() }), 0, '목록을 다시 받아도 되살아나지 않음');
});

test('새로 온 것이면 다시 안 읽음: 같은 채널의 새 요청·새 질문·고쳐진 질문의 판정·다시 울린 알림·다음 단계·게임의 다음 차례', () => {
  const seen = withAskSeen([], full().mine.flatMap(turnSeenKeys));
  const fresh = (turn) => turn.mine.filter((x) => turnIsNew(x, seen)).map((x) => x.why || x.type);
  const at = '2026-12-02T00:00:00Z';
  const local = (approvals) => mineOf({}, null, { approvals });
  const p1 = { id: 'p1', roomId: 1, createdAt: '2026-12-01T04:00:00Z' }, p2 = { id: 'p2', roomId: 1, createdAt: at };
  assert.deepEqual(fresh(local([p1, p2])), ['approval'], '한 줄로 묶인 요청도 새 것이 끼면 다시');
  assert.equal(aiAskKey(p1), turnSeenKeys(local([p1]).mine[0])[0]);
  const both = withAskSeen(seen, turnSeenKeys(local([p1, p2]).mine[0]));
  assert.equal(turnIsNew(local([p1]).mine[0], both), false, '둘 가운데 하나에 답해도 남은 것은 읽은 그대로');
  assert.deepEqual(fresh(mineOf({ questions: [{ type: 'question', roomId: 1, messageId: 11, createdAt: '2026-12-01T02:00:00Z' }, { type: 'question', roomId: 1, messageId: 20, createdAt: at }] })), ['question']);
  assert.deepEqual(fresh(mineOf({ decisions: [{ type: 'decision', roomId: 1, messageId: 10, createdAt: '2026-12-01T01:00:00Z', outdatedQuestion: true }] })), ['decision']);
  assert.deepEqual(fresh(mineOf({}, null, { reminders: [{ fired: true, roomId: 1, messageId: 13, at }] })), ['remind']);
  assert.deepEqual(fresh(mineOf({ stages: [{ type: 'stage', roomId: 2, stageId: 's1', updatedAt: at }] })), ['stage'], '같은 단계로 되돌아옴');
  assert.deepEqual(fresh(mineOf({ games: [{ type: 'game', roomId: 1, messageId: 12, deadline: at }] })), ['game']);
  assert.deepEqual(fresh(mineOf({}, { 1: { results: 3 } })), ['flow'], '확인할 결과가 늘어남');
  assert.deepEqual(fresh(mineOf({}, { 1: { results: 1 } })), [], '줄어든 것은 새것이 아님');
});

test('수로 세는 줄: 처리해서 줄거나 없어지면 읽은 기록도 낮아져, 다시 하나가 오면 안 읽음(게임의 다음 차례도)', () => {
  const two = mineOf({}, { 1: { results: 2 } }, { reviews: { 2: 1 } }).mine;
  let seen = withAskSeen(['ext:z:E1'], two.flatMap(turnSeenKeys));
  assert.equal(settleSeen(seen, two, two), seen, '그대로면 같은 목록');
  const one = mineOf({}, { 1: { results: 1 } }, { reviews: {} }).mine;
  seen = settleSeen(seen, two, one);
  assert.equal(one.some((x) => turnIsNew(x, seen)), false);
  assert.deepEqual(two.map((x) => turnIsNew(x, seen)), [true, true]);
  assert.ok(seen.includes('ext:z:E1'), '다른 기록은 그대로');
  const g = mineOf({ games: [{ type: 'game', roomId: 1, messageId: 12, deadline: null }] }).mine;
  const read = withAskSeen([], g.flatMap(turnSeenKeys));
  assert.equal(turnIsNew(g[0], read), false);
  assert.equal(turnIsNew(g[0], settleSeen(read, g, [])), true, '마감이 없는 게임도 상대가 둔 뒤 다시 내 차례면 안 읽음');
});

test('홈 카드에만 있던 소식도 종에: 입력을 기다리는 터미널·끝나지 못한 작업·알림을 끈 채널의 멘션·보기 요청', () => {
  const rooms = [{ id: 1, title: '조용한 채널', joined: true, muted: true, mentions: 2, last: { createdAt: 'T1' } }, { id: 2, title: '알림 켠 채널', joined: true, mentions: 3 }, { id: 3, title: '보관함', joined: true, archived: true, muted: true, mentions: 1 }];
  const run = { key: 'claude:s1', ai: 'claude', name: '배포 점검', at: Date.UTC(2026, 11, 30) };
  const mine = (over = {}) => turnLists(null, null, rooms, null, { terms: [{ key: 'term:1', title: '터미널' }], failed: [run], viewAsks: 2, ...over }).mine;
  assert.deepEqual(mine().map((x) => [x.type, x.n || 0]), [['term', 0], ['failed', 0], ['view', 2], ['mention', 2]], '알림 켠 채널의 멘션은 채널 배지가 알려요');
  assert.equal(new Set(mine().map(turnKey)).size, 4);
  assert.equal(freshCount({ turn: { mine: mine() } }), 4, '종의 숫자에도 들어가요');
  let seen = withAskSeen([], mine().flatMap(turnSeenKeys));
  assert.equal(freshCount({ turn: { mine: mine() }, askSeen: seen }), 0);
  // 끝나지 못한 작업: 한 번 보면 종에서 빠지고, 다시 시킨 차례가 또 실패하면 다시 와요
  assert.ok(seen.includes(failedKey(run)));
  assert.deepEqual(failedNew([run], []), [run]);
  assert.deepEqual(failedNew([run], seen), []);
  assert.equal(failedNew([{ ...run, at: run.at + 1000 }], seen).length, 1);
  assert.equal(failedNew([{ ...run, failedAt: run.at + 1000 }], seen).length, 1, '목록의 때가 그대로여도 끝나지 못한 때로 갈라요');
  // 터미널: 답해서 끝난 뒤 다시 기다리면 다시 안 읽음. 보기 요청은 늘면 다시 안 읽음
  seen = settleSeen(seen, mine(), mine({ terms: [] }));
  assert.deepEqual(mine().filter((x) => turnIsNew(x, seen)).map((x) => x.type), ['term']);
  assert.deepEqual(mine({ terms: [], viewAsks: 3 }).filter((x) => turnIsNew(x, seen)).map((x) => x.type), ['view']);
});

test('알림 목록: 읽은 내 차례 줄은 점만 없어지고, 누르면 읽음, 안 읽은 것만에서는 안 읽은 내 차례만', async (t) => {
  const { AlertsList } = await bundle({ AlertsList: ['components/AlertsList.jsx', 'default'] });
  const ui = await screen(t);
  const turn = mineOf({ questions: [11, 12].map((id) => ({ type: 'question', roomId: 1, messageId: id, createdAt: `2026-12-01T0${id - 10}:00:00Z`, title: `물음 ${id}`, authorName: '가' })) });
  const has = (name) => (n) => String(n.attrs.class || '').split(' ').includes(name);
  const rows = () => ui.all(has('alert-row'));
  const dots = () => rows().map((r) => ui.all(has('alert-dot'), r).length);
  let seen = []; const opened = [];
  const show = (props) => ui.show(AlertsList, { turn, threads: { items: [], error: '', retry() {}, hide() {} }, askSeen: seen, onSeeAsk: (k) => { seen = withAskSeen(seen, k); }, onTurn: (x) => opened.push(x.messageId), ...props });
  await show();
  assert.deepEqual(dots(), [1, 1]);
  await ui.press(rows()[0]); await show();
  assert.deepEqual([opened, dots()], [[11], [1, 0]], '안 읽은 줄이 위로');
  await show({ unreadOnly: true });
  assert.equal(rows().length, 1);
  seen = withAskSeen(seen, turn.mine.flatMap(turnSeenKeys));
  await show({ unreadOnly: true });
  assert.equal(rows().length, 0);
  assert.match(ui.text(), /안 읽은 것이 없어요/);
  await show();
  assert.deepEqual(dots(), [0, 0], '답할 때까지 줄은 남음');
});

test('읽은 표시는 계정마다 이 Mac 에 남아 앱을 다시 켜거나 계정을 바꿨다 와도 그대로고, 로그아웃하면 지워짐', () => {
  const disk = new Map(); const storage = { getItem: (k) => disk.get(k) ?? null, setItem: (k, v) => disk.set(k, v) };
  const mine = askSeenKey('https://s', 1); const other = askSeenKey('https://s', 2);
  writeAskSeen(mine, ['ext:a'], storage);
  assert.deepEqual(readAskSeen(mine, storage), ['ext:a']);
  assert.deepEqual(readAskSeen(other, storage), []);
  writeAskSeen(mine, Array.from({ length: ASKS_SEEN_KEPT + 5 }, (_, i) => `ext:${i}`), storage);
  assert.equal(readAskSeen(mine, storage).length, ASKS_SEEN_KEPT);
  assert.equal(readAskSeen(mine, storage).at(-1), `ext:${ASKS_SEEN_KEPT + 4}`, '오래된 것부터 지움');
  assert.deepEqual(sessionKeys([mine, other], { holdDrafts: true }), [], '계정 바꾸기·로그인 만료에는 남음');
  assert.deepEqual(sessionKeys([mine, other], { owner: { serverUrl: 'https://s', userId: 1 } }), [mine], '로그아웃한 계정의 것만');
  assert.deepEqual(strayDrafts([mine, other], [{ serverUrl: 'https://s', userId: 1 }], null), [other], '목록에서 뺀 계정의 것도');
  assert.equal(askSeenKey('https://s', undefined), '');
  writeAskSeen('', ['ext:a'], storage);
  assert.deepEqual(readAskSeen('', storage), []);
  for (const bad of ['{', '{"a":1}', '[1,null,"ext:a"]']) { disk.set(mine, bad); assert.deepEqual(readAskSeen(mine, storage), bad[0] === '[' ? ['ext:a'] : []); }
});

test('알림 목록: 읽은 서비스 봇 확인·외부 요청 줄은 점이 없고 줄은 남음. 누르면 읽음, 안 읽은 것만 보기에서는 빠짐', async (t) => {
  const { AlertsList } = await bundle({ AlertsList: ['components/AlertsList.jsx', 'default'] });
  const ui = await screen(t);
  const now = new Date().toISOString();
  const base = { turn: { mine: [] }, threads: { items: [], error: '', retry() {}, hide() {} }, agents: [],
    svcAsks: [{ id: 'q1', botId: 3, botName: 'CI 지킴이', createdAt: now }],
    svcExtAsks: [{ id: 'x1', botId: 3, botName: 'CI 지킴이', provider: 'github', providerLabel: 'GitHub', reason: 'unknown', extUser: { login: 'octocat' }, ref: { label: 'owner/api#42' }, state: 'pending', createdAt: now, expiresAt: 'E1' }] };
  const has = (name) => (n) => String(n.attrs.class || '').split(' ').includes(name);
  const rows = () => ui.all(has('alert-row'));
  const dots = () => rows().map((r) => ui.all(has('alert-dot'), r).length);
  const seen = []; const opened = [];
  const show = (props) => ui.show(AlertsList, { ...base, onSeeAsk: (k) => seen.push(k), onSvcAsk: (a) => opened.push(a.id), onSvcExt: (a) => opened.push(a.id), ...props });
  await show({ askSeen: [] });
  assert.deepEqual(dots(), [1, 1]);
  for (const r of rows()) await ui.press(r);
  assert.deepEqual(seen, [`svc:q1:${now}`, 'ext:x1:E1']);
  assert.deepEqual(opened, ['q1', 'x1'], '누르면 전처럼 그 봇으로 감');
  await show({ askSeen: ['ext:x1:E1'] });
  assert.deepEqual(dots(), [1, 0]);
  await show({ askSeen: seen });
  assert.deepEqual(dots(), [0, 0], '할 일 줄은 그대로 남음');
  await show({ askSeen: ['ext:x1:E1'], unreadOnly: true });
  assert.equal(rows().length, 1);
  await show({ askSeen: seen, unreadOnly: true });
  assert.equal(rows().length, 0);
  assert.match(ui.text(), /안 읽은 것이 없어요/);
});

test('모두 성공: 스레드는 서버 읽음, 에이전트는 true 를 돌려주면 성공', async () => {
  const seen = [];
  const r = await readAllAlerts({ threads: threads(2), agents: agents(1), readThread: async (t) => { seen.push(`t${t.threadId}`); }, readAgent: async (row) => { seen.push(row.key); return true; } });
  assert.deepEqual(r, { total: 3, done: 3, failed: 0, stale: false });
  assert.deepEqual(seen, ['t1', 't2', 'a0']);
  assert.equal(readAllNotice(r), null, '목록에서 빠지는 것이 보이니 따로 알리지 않음');
});

test('실패 세기: 스레드 요청이 throw 하거나 에이전트 읽음이 false 면 실패로 세고 나머지는 계속', async () => {
  const r = await readAllAlerts({ threads: threads(3), agents: agents(2),
    readThread: async (t) => { if (t.threadId === 2) throw new Error('x'); },
    readAgent: async (row) => row.key === 'a0' });
  assert.deepEqual(r, { total: 5, done: 3, failed: 2, stale: false });
  assert.deepEqual(readAllNotice(r), { text: '3개만 읽음으로 표시했어요. 2개는 표시하지 못했어요.', tone: 'error' });
  assert.deepEqual(readAllNotice({ done: 0, failed: 2, stale: false }), { text: '읽음으로 표시하지 못했어요.', tone: 'error' });
});

test('세대 확인: 요청 도중 계정·세션이 바뀌면 stale 이라 알리지 않음', async () => {
  let gen = 1;
  const r = await readAllAlerts({ threads: threads(1), agents: [], alive: () => gen === 1, readThread: async () => { gen = 2; } });
  assert.equal(r.stale, true);
  assert.equal(readAllNotice(r), null);
});

test('50개 초과: 50개씩 나눠 끝까지 저절로 표시하고, 다시 누르라고 하지 않음', async () => {
  let calls = 0; let running = 0; let most = 0;
  const work = async () => { calls++; most = Math.max(most, ++running); await new Promise((go) => setTimeout(go, 1)); running--; };
  const r = await readAllAlerts({ threads: threads(45), agents: agents(10), readThread: work, readAgent: async () => { await work(); return true; } });
  assert.equal(calls, 55);
  assert.ok(most <= READ_ALL_MAX, '한꺼번에 보내는 요청은 50개까지');
  assert.deepEqual(r, { total: 55, done: 55, failed: 0, stale: false });
  assert.equal(readAllNotice(r), null);
  // 연결이 끊겨 한 묶음이 모두 실패하면 남은 것을 더 두드리지 않고 멈춤
  let tried = 0;
  const off = await readAllAlerts({ threads: threads(120), agents: [], readThread: async () => { tried++; throw new Error('offline'); } });
  assert.equal(tried, READ_ALL_MAX);
  assert.deepEqual(off, { total: 120, done: 0, failed: 120, stale: false });
  // 확인·요청 줄은 이 Mac 의 기록이라 늘 되지만, 그 때문에 끊긴 연결로 다음 묶음을 보내지 않음
  tried = 0;
  const read = [];
  const both = await readAllAlerts({ svcAsks: Array.from({ length: 60 }, (_, i) => ({ id: i, createdAt: 'T' })), threads: threads(120), agents: [], readAsk: async (k) => { read.push(k); }, readThread: async () => { tried++; throw new Error('offline'); } });
  assert.deepEqual([tried, read.length], [READ_ALL_MAX, 60]);
  assert.deepEqual(both, { total: 180, done: 60, failed: 120, stale: false });
});

test('읽을 줄이 없으면 요청 없이 끝', async () => {
  let calls = 0;
  const r = await readAllAlerts({ threads: { items: [] }, agents: [], readThread: async () => { calls++; }, readAgent: async () => { calls++; return true; } });
  assert.equal(calls, 0);
  assert.equal(r.total, 0);
});

test('누른 뒤: 단추는 읽은 줄이 빠진 목록을 받은 다음에 풀리고, 목록을 받지 못해도 단추는 풀림', async () => {
  const src = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const i = src.indexOf('  const readAllAlertsNow = async () => {'); const j = src.indexOf('  // 당겨서 새로고침(U-013)', i);
  assert.ok(i > 0 && j > i);
  for (const broken of [false, true]) {
    const seen = []; const read = []; let listed;
    const alertThreads = { ...threads(1), refresh: () => new Promise((ok, no) => { listed = broken ? () => no(new Error('offline')) : ok; }) };
    const run = new Function('readingAllRef', 'setReadingAll', 'sessionGen', 'readAllAlerts', 'readAllNotice', 'alertThreads', 'alertsProps', 'api', 'window', 'notify', 'reloadAgentUnread', 'seeAsk', `${src.slice(i, j)}\nreturn readAllAlertsNow;`)(
      { current: false }, (v) => seen.push(v), { current: 1 }, readAllAlerts, readAllNotice, alertThreads, { threads: alertThreads, agents: agents(1), svcAsks: [], svcExtAsks: [{ id: 'x1', state: 'pending', expiresAt: 'E1' }], askSeen: [] }, async () => {}, { room: { soloReadReply: async () => true } }, (x) => seen.push(x), async () => { seen.push('agents'); }, (key) => read.push(key));
    const done = run();
    await new Promise((go) => setTimeout(go, 5));
    assert.deepEqual(seen, [true, 'agents'], '목록을 받는 동안은 아직 처리 중');
    assert.deepEqual(read.flat(), ['ext:x1:E1'], '내 차례의 외부 요청도 함께 읽음');
    listed(); await done;
    assert.deepEqual(seen, [true, 'agents', false]);
  }
});

test('읽은 기록 저장(App.jsx): 자료를 지우면 메모리에서도 비워 옛 것을 다시 저장하지 않고, 별도 창은 읽지도 쓰지도 않음', () => {
  const src = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const i = src.indexOf('  const askKeyNow = '), j = src.indexOf('\n', src.indexOf('  const seeAsk = ', i));
  const wiped = src.slice(src.indexOf('onWiped={() => {'), src.indexOf('roomCache.current.clear(); // 지운 보관소')).split('\n').filter((l) => l.includes('setAskRead('));
  assert.ok(i > 0 && j > i);
  assert.equal(wiped.length, 1);
  const app = (config, disk) => {
    let state;
    let writes = 0;
    const storage = { getItem: (k) => disk.get(k) ?? null, setItem: (k, v) => { writes += 1; disk.set(k, v); } };
    const setAskRead = (next) => { state = typeof next === 'function' ? next(state) : next; };
    const useState = (init) => { state ??= init(); return [state, setAskRead]; };
    const draw = () => new Function('config', 'user', 'useState', 'useEffect', 'askSeenKey', 'readAskSeen', 'writeAskSeen', 'withAskSeen', `${src.slice(i, j)}\nreturn { seeAsk, wipe() { ${wiped[0].trim()}\n} };`)(
      config, { id: 1 }, useState, (run) => run(), askSeenKey, (k) => readAskSeen(k, storage), (k, seen) => writeAskSeen(k, seen, storage), withAskSeen);
    return { draw, writes: () => writes };
  };
  const key = askSeenKey('https://s', 1), old = JSON.stringify(['ext:old:E1']);
  const disk = new Map([[key, old]]);
  const main = app({ serverUrl: 'https://s' }, disk);
  main.draw().seeAsk('ext:b:E1'); main.draw();
  assert.deepEqual(JSON.parse(disk.get(key)), ['ext:old:E1', 'ext:b:E1']);
  disk.clear(); // 이 Mac 에서 내 자료 삭제
  main.draw().wipe(); disk.clear(); main.draw();
  assert.equal(disk.size, 0);
  main.draw().seeAsk('ext:new:E1'); main.draw();
  assert.deepEqual(JSON.parse(disk.get(key)), ['ext:new:E1']);
  const mine = new Map([[key, old]]), popout = app({ serverUrl: 'https://s', windowRoomId: 3 }, mine);
  popout.draw().seeAsk('ext:x:E1'); popout.draw();
  assert.deepEqual([popout.writes(), mine.get(key)], [0, old]);
});

test('다른 기기에서 읽은 뒤 온 멘션은 수가 같거나 적어도 다시 안 읽음이에요', () => {
  const mine = (mentions, lastReadId) => turnLists(null, null, [{ id: 1, title: '조용한 채널', joined: true, muted: true, mentions, lastReadId }], null, {}).mine;
  const read = withAskSeen([], mine(2, 10).flatMap(turnSeenKeys));
  assert.equal(turnIsNew(mine(2, 10)[0], read), false);
  assert.equal(turnIsNew(mine(3, 10)[0], read), true, '더 온 것');
  for (const n of [1, 2]) {
    assert.equal(turnIsNew(mine(n, 30)[0], read), true, `앱을 새로 켬 ${n}`);
    assert.equal(turnIsNew(mine(n, 30)[0], settleSeen(read, mine(2, 10), mine(n, 30))), true, `켠 채로 바뀜 ${n}`);
  }
});

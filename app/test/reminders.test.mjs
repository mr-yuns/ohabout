import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Reminders } from '../electron/reminders.mjs';
import { KeptSave } from '../electron/keptSave.mjs';
import { inputValue, remindChoices, remindFromInput, reminderOf } from '../src/lib/reminders.js';
import { whenText } from '../src/lib/format.js';
import { localTurn, turnKey, turnLists } from '../src/lib/myTurn.js';
import { messageActions } from '../src/lib/msgActions.js';

const NOW = Date.parse('2026-11-23T05:00:00Z');
const setup = () => {
  const data = {};
  let scope = { serverUrl: 'https://one.example', userId: 1 };
  const store = { get: (k) => data[k], set: (k, v) => { data[k] = v; } };
  return { r: new Reminders({ store, session: () => scope }), data, setScope: (s) => { scope = s; } };
};
const iso = (ms) => new Date(ms).toISOString();

test('다시 알림은 계정·서버마다 글 번호와 시각만 저장하고, 같은 글에는 하나만 둠', () => {
  const s = setup();
  s.r.set(2, 3, null, iso(NOW + 3600e3), NOW);
  s.r.set(2, 3, null, iso(NOW + 7200e3), NOW); // 다시 걸면 바뀜
  assert.deepEqual(s.r.refs(), [{ roomId: 2, messageId: 3, threadId: null, at: iso(NOW + 7200e3), fired: false }]);
  assert.deepEqual(Object.keys(s.data.reminderRefs[JSON.stringify(['https://one.example', 1])][0]).sort(), ['at', 'fired', 'messageId', 'roomId', 'threadId']);
  s.setScope({ serverUrl: 'https://one.example', userId: 2 });
  assert.deepEqual(s.r.refs(), []);
  s.setScope({ serverUrl: 'https://one.example', userId: 1 });
  s.r.set(2, 3, null, null, NOW);
  assert.deepEqual(s.r.refs(), []);
});

test('지난 시각·1년 넘은 시각·잘못된 번호는 받지 않고, 로그인 전에는 쓸 수 없음', () => {
  const s = setup();
  assert.throws(() => s.r.set(2, 3, null, iso(NOW - 5 * 60e3), NOW), /시각/);
  assert.throws(() => s.r.set(2, 3, null, iso(NOW + 400 * 864e5), NOW), /시각/);
  assert.throws(() => s.r.set(2, 3, null, '내일', NOW), /시각/);
  assert.throws(() => s.r.set(0, 3, null, iso(NOW + 60e3), NOW));
  assert.throws(() => s.r.set(2, -1, null, iso(NOW + 60e3), NOW));
  s.r.set(2, 3, null, iso(NOW - 30e3), NOW); // 고르는 사이 지난 1분 안쪽은 받아서 바로 알림
  assert.equal(s.r.refs().length, 1);
  s.setScope(null);
  assert.throws(() => s.r.refs(), /로그인/);
});

test('시각이 된 것만 한 번 알리고, 다음 시각은 아직 알리지 않은 것 가운데 가장 이른 것', () => {
  const s = setup();
  s.r.set(2, 3, null, iso(NOW + 60e3), NOW);
  s.r.set(2, 4, 9, iso(NOW + 120e3), NOW);
  s.r.set(5, 6, null, iso(NOW + 3600e3), NOW);
  assert.equal(s.r.next(), NOW + 60e3);
  assert.deepEqual(s.r.fireDue(NOW + 130e3).map((r) => r.messageId), [3, 4]);
  assert.deepEqual(s.r.fireDue(NOW + 130e3), []); // 같은 것을 두 번 알리지 않음
  assert.equal(s.r.next(), NOW + 3600e3);
  assert.deepEqual(s.r.refs().filter((r) => r.fired).map((r) => r.messageId), [3, 4]); // 알린 것은 지우지 않고 남김(내 차례의 다시 볼 것)
});

test('디스크가 가득 차 적지 못해도 걸고 지운 대로 알리고, 누른 것마다 한 번만 말함. 때가 된 것을 알린 뒤 다음 것도 이어서 알림', async () => {
  const data = {}, lost = [], settle = () => new Promise((r) => { setTimeout(r, 5); });
  let full = false;
  const kept = new KeptSave({ onLost: () => lost.push('저장하지 못했어요.'), waits: [1e6] });
  const store = { get: (k) => data[k], set: (k, v, press) => { data[k] = v; return kept.keep('config', () => { if (full) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC', syscall: 'write' }); }, { press }); } }; // store.mjs 와 같음
  const r = new Reminders({ store, session: () => ({ serverUrl: 'https://one.example', userId: 1 }) });
  r.set(2, 3, null, iso(NOW + 60e3), NOW);
  full = true;
  assert.deepEqual(r.set(2, 4, null, iso(NOW + 120e3), NOW).map((x) => x.messageId), [3, 4]);
  assert.deepEqual(lost, [], '누른 화면의 말 다음에 알림');
  await settle();
  r.set(2, 4, null, null, NOW);
  r.set(2, 4, null, iso(NOW + 120e3), NOW);
  await settle();
  assert.deepEqual([r.refs().map((x) => x.messageId), lost], [[3, 4], ['저장하지 못했어요.']], '글마다 한 번');
  assert.deepEqual(r.fireDue(NOW + 61e3).map((x) => x.messageId), [3]);
  assert.deepEqual([r.fireDue(NOW + 61e3), r.next()], [[], NOW + 120e3], '같은 것을 두 번 알리지 않고 다음 때도 앎');
  assert.deepEqual(r.set(2, 3, null, null, NOW).map((x) => x.messageId), [4], '알린 것을 내 차례에서 열면 지워짐');
  await settle();
  assert.equal(lost.length, 1, '앱이 스스로 적는 것과 알린 것을 여는 일은 조용히');
  full = false;
  r.set(2, 5, null, iso(NOW + 180e3), NOW);
  full = true;
  assert.deepEqual(r.set(2, 4, null, null, NOW).map((x) => x.messageId), [5]);
  await settle();
  assert.equal(lost.length, 2, '한 번 적힌 뒤 다시 적지 못하면 그때 또 말함');
  assert.deepEqual(r.dropRoom(2), []);
  await settle();
  assert.equal(lost.length, 2);
});

test('방 정리(1:1 나가기)는 그 방의 기준 번호까지 건 알림만 지움', () => {
  const s = setup();
  s.r.set(2, 3, null, iso(NOW + 60e3), NOW);
  s.r.set(2, 8, null, iso(NOW + 60e3), NOW);
  s.r.set(5, 3, null, iso(NOW + 60e3), NOW);
  s.r.dropRoom(2, 5);
  assert.deepEqual(s.r.refs().map((r) => [r.roomId, r.messageId]), [[2, 8], [5, 3]]);
  assert.equal(s.r.dropRoom(9, 100), null);
  s.r.clear();
  assert.deepEqual(s.r.refs(), []);
});

test('고를 수 있는 시각: 20분·1시간·3시간 뒤, 내일 오전 9시, 다음 주 월요일 오전 9시', () => {
  const mon = new Date(2026, 10, 23, 14, 0); // 2026-11-23 은 월요일
  const c = Object.fromEntries(remindChoices(mon).map((x) => [x.value, x.at]));
  assert.equal(c['20m'].getTime() - mon.getTime(), 20 * 60e3);
  assert.equal(c['1h'].getTime() - mon.getTime(), 3600e3);
  assert.equal(c['3h'].getTime() - mon.getTime(), 3 * 3600e3);
  assert.deepEqual([c.tomorrow.getDate(), c.tomorrow.getHours(), c.tomorrow.getMinutes()], [24, 9, 0]);
  assert.deepEqual([c.monday.getDay(), c.monday.getDate(), c.monday.getHours()], [1, 30, 9]); // 월요일이면 오늘이 아니라 다음 주
  const sun = new Date(2026, 10, 29, 22, 0);
  const s = Object.fromEntries(remindChoices(sun).map((x) => [x.value, x.at]));
  assert.deepEqual([s.monday.getMonth(), s.monday.getDate()], [10, 30]); // 일요일이면 바로 다음 날
});

test('직접 고른 시각은 지금보다 뒤여야 하고, 없는 날짜는 받지 않음', () => {
  const now = new Date(2026, 10, 23, 14, 0);
  assert.equal(remindFromInput('2026-11-23T15:30', now), new Date(2026, 10, 23, 15, 30).toISOString());
  assert.equal(remindFromInput('2026-11-23T13:59', now), null);
  assert.equal(remindFromInput('2026-02-31T09:00', now), null);
  assert.equal(remindFromInput('', now), null);
  assert.equal(inputValue(now), '2026-11-23T14:00');
});

test('알릴 시각을 오늘·내일·날짜로 보여 줌', () => {
  const now = new Date(2026, 10, 23, 14, 0);
  assert.equal(whenText(new Date(2026, 10, 23, 15, 5), now), '오늘 오후 3:05');
  assert.equal(whenText(new Date(2026, 10, 24, 9, 0), now), '내일 오전 9:00');
  assert.equal(whenText(new Date(2026, 10, 30, 0, 30), now), '11월 30일 오전 12:30');
  assert.equal(whenText(new Date(2027, 0, 4, 9, 0), now), '2027년 1월 4일 오전 9:00');
  assert.equal(reminderOf([{ roomId: 2, messageId: 3 }], 2, { id: 3 }).messageId, 3);
  assert.equal(reminderOf([{ roomId: 2, messageId: 3 }], 5, { id: 3 }), null);
});

test('메시지 ⋯ 메뉴: 다시 알림은 북마크 다음, 걸려 있으면 취소', () => {
  const ids = (list) => list.map((a) => a.id);
  const full = messageActions({ canPost: true, bookmarks: true, reminders: true, canEdit: true, canCopy: false });
  assert.deepEqual(ids(full.more).slice(0, 5), ['pin', 'bookmark', 'remind', 'edit', 'delete']); // 호버 ⋯ 는 호버 줄 넷을 빼요
  const remind = (o) => messageActions({ canCopy: false, ...o }).more[0].label;
  assert.equal(remind({ reminders: true, reminded: true }), '다시 알림 취소');
  assert.equal(remind({ reminders: true }), '다시 알림');
  assert.ok(!ids(messageActions({ canPost: true }).more).includes('remind')); // 로그인 전처럼 연결이 없으면 보이지 않음
});

test('내 차례: 내 AI 대기는 채널마다 한 줄로 맨 위, 다시 알림은 시각이 된 것만, 확인할 답은 질문 뒤', () => {
  // 방 서버의 /api/rooms 처럼: 보관했거나 지웠거나 나간 채널(9)은 목록에 없습니다.
  const rooms = [{ id: 2, title: '주문', joined: true }, { id: 7, title: '배송', joined: true }];
  const local = {
    approvals: [
      { id: 'a1', roomId: 2, roomTitle: '주문', tool: 'Bash' },
      { id: 'a2', roomId: 2, roomTitle: '주문', choice: true },
      { id: 'a3', roomId: '홈 세션', roomTitle: '홈 · 정리' },
      { id: 'a4', roomId: 9, roomTitle: '보관함' },
    ],
    reviews: { 7: 2, 2: 0, 9: 1 },
    reminders: [
      { roomId: 2, messageId: 30, at: '2026-11-23T04:00:00Z', fired: true, body: '배포 일정 확인', roomTitle: '주문', authorName: '윤' },
      { roomId: 2, messageId: 31, at: '2026-11-30T00:00:00Z', fired: false },
      { roomId: 9, messageId: 40, at: '2026-11-23T04:00:00Z', fired: true, body: '지운 채널' },
    ],
  };
  const turn = { questions: [{ type: 'question', messageId: 10, createdAt: '2026-11-23T03:00:00Z', title: '질문' }] };
  const { mine, count } = turnLists(turn, null, rooms, null, local);
  assert.deepEqual(mine.map(turnKey), ['ai:approval:2', 'ai:approval:홈 세션', 'question10', 'remind30', 'ai:review:7']);
  assert.equal(mine[0].n, 2); // 같은 채널의 승인과 선택은 한 줄로 묶고 수를 붙임
  assert.equal(mine[0].request.id, 'a1'); // 누르면 먼저 온 요청부터 봄
  assert.equal(mine[3].title, '배포 일정 확인');
  assert.equal(count, 5);
  assert.deepEqual(localTurn(), { asks: [], stopped: [], reviews: [], reminders: [], mentions: [], views: [] });
  assert.equal(turnLists(turn, null, rooms).count, 1); // 이 Mac 의 할 일을 넘기지 않으면 예전과 같음
});

test('지웠거나 빠진 채널의 사본을 지울 때 그 채널에 건 다시 알림도 지움', async () => {
  const { dropRoomCopy } = await import('../electron/roomPurge.mjs');
  const s = setup();
  s.r.set(2, 3, null, iso(Date.now() + 60e3));
  s.r.set(5, 6, null, iso(Date.now() + 60e3));
  let told = 0;
  const noop = { clearRoom() {}, flush() {} };
  dropRoomCopy(2, { chats: noop, search: noop, bookmarks: { dropRoom: () => null }, reminders: s.r, onReminders: () => { told += 1; } });
  assert.deepEqual(s.r.refs().map((r) => r.roomId), [5]);
  assert.equal(told, 1); // 메인이 타이머를 다시 걸고 화면에 알리도록
  dropRoomCopy(8, { chats: noop, search: noop, bookmarks: { dropRoom: () => null }, reminders: s.r, onReminders: () => { told += 1; } });
  assert.equal(told, 1); // 지운 것이 없으면 알리지 않음
});

test('다시 알림은 ⋯ 메뉴 옆으로 펼치는 작은 메뉴: 시각은 바로 걸고, 직접 선택만 창(날짜와 시각 칸 하나)', () => {
  const msg = readFileSync(new URL('../src/components/Message.jsx', import.meta.url), 'utf8');
  const menu = msg.slice(msg.indexOf('function ActionMenu('), msg.indexOf('// 판정 기한 표시'));
  assert.match(menu, /<Menu anchor=\{sub\.anchor\} side="right" sub /);
  assert.match(menu, /onPick\('remind', c\.value\)/);
  assert.match(menu, /onPick\('remind', 'custom'\)/);
  assert.match(menu, /'aria-haspopup': 'menu'/);
  assert.match(menu, /e\.key === 'ArrowRight'/);
  assert.match(menu, /e\.key === 'ArrowLeft'/);
  assert.match(msg, /\{ \.\.\.a, choices: remindChoices\(\) \}/);
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /const remindFor = \(roomId\) => async \(m, existing, choice\) => \{/);
  assert.match(app, /if \(!existing && \(!choice \|\| choice === 'custom'\)\) return setOverlay\(\{ type: 'remind'/);
  const dlg = readFileSync(new URL('../src/dialogs/RemindDialog.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(dlg, /<Seg|remindChoices|desc=/);
  assert.match(dlg, /<WhenFields value=\{custom\}/); // 날짜 칸 + 시각 칸(내일 오전 9:00 을 채워 열어요, DM-55)
  // 옆 메뉴 안을 눌러도 바깥 메뉴가 닫히지 않아요
  const nav = readFileSync(new URL('../src/lib/menuNav.js', import.meta.url), 'utf8');
  assert.match(nav, /closest\?\.\('\.menu\[data-sub\]'\)/);
});

test('옆 메뉴(data-sub) 안의 mousedown 은 바깥 메뉴를 닫지 않고, 그 밖은 닫아요', async () => {
  const { listenForMenuDismissal } = await import('../src/lib/menuNav.js');
  const handlers = {};
  const root = { addEventListener: (type, fn) => { handlers[type] = fn; }, removeEventListener: () => {} };
  const el = (sub) => ({ closest: (q) => (q === '.menu[data-sub]' && sub ? {} : null) });
  const menu = { contains: () => false, matches: () => false };
  let closed = 0;
  listenForMenuDismissal(menu, null, () => { closed += 1; }, root);
  handlers.mousedown({ target: el(true) });
  assert.equal(closed, 0);
  handlers.mousedown({ target: el(false) });
  assert.equal(closed, 1);
});

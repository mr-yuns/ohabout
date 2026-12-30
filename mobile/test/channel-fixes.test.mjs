// 폰 채널 화면의 전체 QA 고침(2026-12-22 QA, PA3a·PA3b 번호).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { heldTimers } from '../../app/test/support/heldTimers.mjs';
import { mount, server } from './support/stage.mjs';
import { till } from './support/till.mjs';
import { ko, en } from './support/dict.mjs';
import { goneText, leavingRoom, roomsGone, withoutAdmin, withoutRooms } from '../src/ui/roomGone.js';

test.after(() => server.close());
const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
const noop = () => {};

test('PA3a-07 볼 수 없게 된 채널: 서버 알림마다 어느 채널이 왜 닫히는지', () => {
  const rooms = [{ id: 7, spaceId: 3 }, { id: 8, spaceId: 3 }, { id: 9, spaceId: 3, dm: { userId: 5 } }, { id: 10, spaceId: 4 }];
  assert.deepEqual(roomsGone({ type: 'rooms.changed', removed: 7 }, 1, rooms), { roomIds: [7], why: 'lost' });
  assert.deepEqual(roomsGone({ type: 'rooms.changed', removed: 7, deleted: true }, 1, rooms), { roomIds: [7], why: 'deleted' });
  assert.deepEqual(roomsGone({ type: 'event', event: 'member.changed', roomId: 7, data: { left: 1, removed: true } }, 1, rooms), { roomIds: [7], why: 'removed' });
  assert.deepEqual(roomsGone({ type: 'event', event: 'member.changed', roomId: 7, data: { left: 1 } }, 1, rooms), { roomIds: [7], why: 'left' });
  assert.deepEqual(roomsGone({ type: 'event', event: 'member.changed', roomId: 7, data: { left: 1, space: true } }, 1, rooms), { roomIds: [7], why: 'space' }, '스스로 나간 것이 아님');
  assert.equal(roomsGone({ type: 'event', event: 'member.changed', roomId: 7, data: { left: 2 } }, 1, rooms), null, '다른 사람이 나감');
  assert.deepEqual(roomsGone({ type: 'spaces.changed', removed: true, spaceId: 3 }, 1, rooms), { roomIds: [7, 8], why: 'space' }, '다이렉트 메시지는 남음');
  assert.equal(roomsGone({ type: 'rooms.changed' }, 1, rooms), null);
});

test('관리자에서 내려오면 열어 둔 관리 화면만 걷어요: 회사 관리자로 남은 사람의 사용자 관리와 그 위에서 연 채널은 그대로', () => {
  const at = (kind, params = {}) => ({ kind, params });
  const home = at('home'), users = at('settings.users'), face = at('profile', { userId: 5 }), room = at('room', { roomId: 7 });
  const list = at('settings.feedbackAdmin'), item = at('settings.feedbackAdmin.item'), reports = at('settings.moderation');
  assert.deepEqual(withoutAdmin([home, users, face], { isAdmin: false }), [home]);
  assert.deepEqual(withoutAdmin([home, list, item], { isAdmin: false, orgAdmin: true }), [home]);
  assert.deepEqual(withoutAdmin([home, reports, face, room], { isAdmin: false }), [home, room]);
  for (const [stack, user] of [[[home, users, face], { isAdmin: false, orgAdmin: true }], [[home, reports, face], { isAdmin: true }], [[home, at('settings.account')], { isAdmin: false }]]) assert.equal(withoutAdmin(stack, user), stack);
  const app = src('ui/MobileApp.jsx');
  assert.match(app, /setNav\(\(n\) => mapStacks\(n, \(s\) => withoutAdmin\(s, user\)\)\); \}, \[user\]\)/, '다른 탭에 둔 화면까지');
  assert.match(app, /m\?\.type === 'hello'\) setUser\(\(u\) => mergeMe\(u, m\.user\)\)/);
  assert.match(app, /m\?\.type === 'hello'\) loadOrg\(\);/, '끊긴 사이 회사 관리자에서 내려왔을 수 있음');
  assert.match(app, /m\?\.type === 'org_changed'\) \{ loadOrg\(\); room\.api\('GET', '\/api\/me'\)\.then\(\(r\) => setUser\(\(u\) => mergeMe\(u, r\?\.user\)\)/);
});

test('PA3a-07 그 채널과 위에 쌓인 화면만 걷고, 그 위에서 연 다른 채널은 남겨요', () => {
  const home = { name: 'home' };
  const stack = [home, { name: 'room', params: { roomId: 7 } }, { name: 'roomSettings', params: { roomId: 7 } }, { name: 'profile', params: { id: 2 } }];
  assert.deepEqual(withoutRooms(stack, [7]), [home]);
  assert.equal(withoutRooms(stack, [8]), stack, '열려 있지 않으면 그대로(다시 그리지 않음)');
  const other = { name: 'room', params: { roomId: 9 } };
  assert.deepEqual(withoutRooms([home, stack[1], stack[3], other], [7]), [home, other]);
});

test('PA3a-07 까닭 한 줄: 내보내짐은 앱이 따로 알리고, 이 폰에서 나가는 중이면 다시 말하지 않아요', async () => {
  const room = { id: 7, title: '배포 점검', visibility: 'private', dm: null };
  assert.equal(goneText({ roomIds: [7], why: 'removed' }, room, ko), '');
  assert.equal(goneText({ roomIds: [7], why: 'deleted' }, room, ko), ko('nav.app.roomDeleted'));
  assert.match(goneText({ roomIds: [7], why: 'left' }, room, ko), /나갔어요/);
  assert.match(goneText({ roomIds: [7], why: 'lost' }, room, en), /channel/i);
  let during = null;
  await leavingRoom(7, async () => { during = goneText({ roomIds: [7], why: 'left' }, room, ko); });
  assert.equal(during, '');
  assert.notEqual(goneText({ roomIds: [7], why: 'left' }, room, ko), '');
  await assert.rejects(leavingRoom(7, async () => { throw new Error('실패'); }));
  assert.notEqual(goneText({ roomIds: [7], why: 'lost' }, room, ko), '', '실패하면 다시 말함');
  // 나갔으면 그 방에 쓰던 글을 지우고(서버 알림을 기다리지 않음), 못 나갔으면 그대로 둬요
  const dropped = [];
  const drafts = { leaving: (id) => (left) => { if (left) dropped.push(id); } };
  await assert.rejects(leavingRoom(7, async () => { throw new Error('실패'); }, drafts));
  assert.deepEqual(dropped, []);
  assert.equal(await leavingRoom('7', async () => { assert.deepEqual(dropped, []); return 'ok'; }, drafts), 'ok');
  assert.deepEqual(dropped, [7]);
});

test('PA3a-04 본문의 @이름: 사람은 그 사람, 봇 표기는 봇의 주인, 같은 이름이 둘이면 누구인지 정하지 않아요', async () => {
  const { mentionPerson } = await server.ssrLoadModule('/src/ui/replyHead.js');
  const members = [{ userId: 1, name: '도윤' }, { userId: 2, name: '지민' }, { userId: 3, name: '하늘' }, { userId: 4, name: '하늘' }];
  assert.equal(mentionPerson('지민', members)?.userId, 2);
  assert.equal(mentionPerson('하늘', members), null);
  assert.equal(mentionPerson('없는 사람', members), null);
  const { botMentionNames } = await server.ssrLoadModule('/@fs' + new URL('../../app/core/botName.mjs', import.meta.url).pathname);
  const bot = botMentionNames(members[0])[0];
  assert.ok(bot, '봇 표기가 있음');
  assert.equal(mentionPerson(bot, members)?.userId, 1);
});

test('PA3a-09 답글 머리의 그림뿐인 글은 "그림"', async () => {
  const { replyHead } = await server.ssrLoadModule('/src/ui/replyHead.js');
  const t = src('ui/replyHead.js');
  assert.equal(typeof replyHead, 'function');
  assert.match(t, /\/!\\\[\/\.test\(raw\) \? tNow\('chat\.markdown\.image'\) : ''/);
});

test('PA3b-03 고른 그룹 칩이 줄 밖에 있으면 그 칩이 보이는 자리로만 줄을 밀어요', async () => {
  const { chipScroll } = await server.ssrLoadModule('/src/ui/ChatGroups.jsx');
  const box = (left, right) => ({ getBoundingClientRect: () => ({ left, right, width: right - left }) });
  const row = { ...box(0, 390), scrollLeft: 0, scrollWidth: 900, clientWidth: 390 };
  assert.equal(chipScroll(row, box(16, 80)), null, '보이면 그대로');
  assert.equal(chipScroll(row, box(600, 700)), 334, '오른쪽 밖: 오른쪽에 24 를 남김');
  assert.equal(chipScroll(row, box(860, 900)), 510, '끝을 넘지 않음');
  assert.equal(chipScroll({ ...row, scrollLeft: 300 }, box(-280, -200)), 0, '왼쪽 밖');
  assert.equal(chipScroll({ ...row, scrollLeft: 510 }, box(350, 390)), null, '이미 끝');
  assert.equal(chipScroll({ ...box(0, 0), scrollLeft: 0 }, box(0, 0)), null, '아직 그리지 않은 줄');
});

test('PA3b-04·06 그룹의 대화 고르기: 제목은 짧게 그룹 이름은 아래 줄, 저장하지 않고 뒤로 가면 한 번 물어요', () => {
  const groups = src('ui/ChatGroups.jsx');
  assert.match(groups, /sub=\{fields === 'rooms' \? group\?\.name : ''\}/);
  assert.ok(ko('nav.group.dm.pick').length <= 13, ko('nav.group.dm.pick'));
  assert.match(groups, /<LeaveAsk dirty=\{dirty\} \/>/);
  assert.match(groups, /leaveSaved\(\);/, '저장하고 돌아갈 때는 묻지 않음');
  assert.match(src('ui/PeoplePick.jsx'), /<LeaveAsk dirty=\{!!\(picked\.length \|\| title\.trim\(\) \|\| description\.trim\(\) \|\| link\.trim\(\)\)\} \/>/);
  // 뒤로 단추·아래 탭·왼쪽 가장자리 끌기가 모두 같은 물음을 거쳐요
  assert.match(src('ui/MobileApp.jsx'), /const back = useCallback\(\(\) => leaveThen\(/);
  assert.match(src('ui/MobileApp.jsx'), /const showTab = useCallback\(\(tab\) => leaveThen\(/);
  assert.match(src('ui/Nav.jsx'), /const go = goes && !asks;\n\s+if \(asks\) onBack\(\);/);
});

test('PA3b-05 그룹·즐겨찾기를 서버에 올리지 못하면 알림 없이 잠시 뒤 스스로 다시 올려요', async (t) => {
  const { useSharedSettings } = await server.ssrLoadModule('/src/ui/sharedSettings.js');
  const { RETRY_WAITS } = await server.ssrLoadModule('@core/settingsWriter.mjs');
  const retry = heldTimers(t, RETRY_WAITS[0]); // 5초를 기다리지 않고, 아직 한 번만 올린 것을 본 뒤에 시험이 넘겨요
  const box = new Map();
  const sent = [];
  let shared = null;
  let fail = true;
  let settings = {};
  const room = {
    api: async (method, path, body) => {
      if (method !== 'PUT') return { settings };
      sent.push([path, body.value]);
      if (fail) throw Object.assign(new Error('실패'), { status: 500 });
      settings = { chatGroups: { value: body.value, updatedAt: '2027-01-01T00:00:00.000Z' } };
      return settings.chatGroups;
    },
    on: noop, off: noop, prefs: { get: (k) => box.get(k), set: async (k, v) => { box.set(k, v); } },
  };
  await mount(t, function Probe() { shared = useSharedSettings({ room, enabled: true, userId: 1 }); return null; });
  const groups = [{ id: 'a', name: '우리 팀', roomIds: [7] }];
  await React.act(async () => { shared.set('chatGroups', groups); });
  await till(() => retry.size, '다시 올릴 때를 걸어 둠');
  assert.equal(sent.length, 1);
  assert.deepEqual(Object.keys(JSON.parse(box.get('shared.1')).dirty), ['chatGroups'], '기기에는 남아 있음');
  fail = false;
  await React.act(async () => { retry.fire(); });
  await till(() => !Object.keys(JSON.parse(box.get('shared.1')).dirty).length, '스스로 다시 올림');
  assert.equal(sent.length, 2);
  assert.equal(sent[1][1][0].name, '우리 팀');
  assert.deepEqual(JSON.parse(box.get('shared.1')).dirty, {});
  assert.equal(shared.values.chatGroups[0].name, '우리 팀');
});

test('서버가 받지 않는 설정은 다시 올리지 않고, 저장된 값으로 되돌린 뒤 한 번만 알려요', async (t) => {
  const { useSharedSettings } = await server.ssrLoadModule('/src/ui/sharedSettings.js');
  const box = new Map();
  const listeners = new Set();
  const sent = [];
  const told = [];
  let shared = null;
  const saved = { chatGroups: { value: [{ id: 'a', name: '우리 팀', roomIds: [7] }], updatedAt: '2027-01-01T00:00:00.000Z' } };
  const room = {
    api: async (method, path, body) => {
      if (method !== 'PUT') return { settings: saved };
      sent.push(body.value);
      throw Object.assign(new Error('설정이 너무 커요.'), { status: 400, code: 'bad_setting' });
    },
    on: (type, fn) => { if (type === 'event') listeners.add(fn); }, off: noop, prefs: { get: (k) => box.get(k), set: async (k, v) => { box.set(k, v); } },
  };
  await mount(t, function Probe() { shared = useSharedSettings({ room, enabled: true, userId: 1, onRefused: (e) => told.push(e.message) }); return null; });
  const settle = () => React.act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  await React.act(async () => { shared.set('chatGroups', [{ id: 'a', name: '새 이름', roomIds: [7] }]); await new Promise((r) => setTimeout(r, 20)); });
  assert.deepEqual([sent.length, told], [1, ['설정이 너무 커요.']]);
  assert.equal(shared.values.chatGroups[0].name, '우리 팀', '저장된 값으로');
  assert.deepEqual(JSON.parse(box.get('shared.1')).dirty, {});
  for (let i = 0; i < 2; i += 1) { for (const fn of listeners) fn({ type: 'hello' }); await settle(); }
  assert.deepEqual([sent.length, told.length], [1, 1], '다시 연결돼도 올리거나 알리지 않음');

  // 서버에 저장된 것이 없으면 되돌릴 값이 없어 기기 값을 두지만, 그래도 다시 올리지 않아요
  delete saved.chatGroups;
  await React.act(async () => { shared.set('chatGroups', [{ id: 'b', name: '다른 팀', roomIds: [8] }]); await new Promise((r) => setTimeout(r, 20)); });
  assert.deepEqual([sent.length, told.length], [2, 2]);
  for (const fn of listeners) fn({ type: 'hello' });
  await settle();
  assert.deepEqual([sent.length, told.length, shared.values.chatGroups[0].name], [2, 2, '다른 팀']);
});

test('끊긴 동안 쌓은 설정은 서버가 받지 않아도 이 폰에 남고, 다시 연결돼도 또 올리지 않으며, 앱을 켤 때만 조용히 한 번 다시 올려 봐요', async (t) => {
  const { useSharedSettings } = await server.ssrLoadModule('/src/ui/sharedSettings.js');
  const box = new Map();
  const listeners = new Set();
  let sent = 0;
  let told = 0;
  let down = true;
  let shared = null;
  const saved = { chatGroups: { value: [{ id: 'a', name: '우리 팀', roomIds: [7] }], updatedAt: '2027-01-01T00:00:00.000Z' } };
  const room = {
    api: async (method, path) => {
      if (down) throw Object.assign(new Error('끊김'), { code: 'offline' });
      if (method !== 'PUT') return { settings: saved };
      if (path.endsWith('chatGroups')) sent += 1;
      throw Object.assign(new Error('설정이 너무 커요.'), { status: 400, code: 'bad_setting' });
    },
    on: (type, fn) => { if (type === 'event') listeners.add(fn); }, off: noop, prefs: { get: (k) => box.get(k), set: async (k, v) => { box.set(k, v); } },
  };
  const wait = () => React.act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  const hear = async (m) => { for (const fn of [...listeners]) fn(m); await wait(); };
  const closing = []; // 앱을 끔: 다시 켜기 전에 앞의 화면을 내려요
  const quit = async () => { for (const fn of closing.splice(0)) await fn(); listeners.clear(); };
  t.after(quit);
  const launch = async () => { await quit(); await mount({ after: (fn) => closing.push(fn) }, function Probe() { shared = useSharedSettings({ room, enabled: true, userId: 1, onRefused: () => { told += 1; } }); return null; }); await wait(); };
  const names = () => shared.values.chatGroups.map((g) => g.name);
  down = false;
  await launch();
  down = true;
  for (const [id, name] of [['b', '하나'], ['c', '둘'], ['d', '셋']]) { await React.act(async () => { shared.set('chatGroups', [...shared.values.chatGroups, { id, name, roomIds: [8] }]); }); await wait(); }
  down = false;
  await hear({ type: 'hello' });
  assert.deepEqual([names(), sent, told], [['우리 팀', '하나', '둘', '셋'], 1, 1], '쌓은 것은 그대로, 알림은 한 번');
  await hear({ type: 'hello' });
  assert.deepEqual([names(), sent, told], [['우리 팀', '하나', '둘', '셋'], 1, 1], '다시 연결돼도 그대로');
  await launch();
  await hear({ type: 'hello' });
  assert.deepEqual([names(), sent, told], [['우리 팀', '하나', '둘', '셋'], 2, 1], '다시 켜면 알림 없이 한 번만 올려 봄');
  // 다른 기기가 바꾸면 덮이지 않고 합쳐져, 달라진 값으로 한 번 더 올려 봐요
  saved.chatGroups = { value: [{ id: 'a', name: '새 이름', roomIds: [7] }], updatedAt: '2027-01-02T00:00:00.000Z' };
  await hear({ type: 'settings.changed', key: 'chatGroups', ...saved.chatGroups });
  assert.deepEqual([names(), sent, told], [['새 이름', '하나', '둘', '셋'], 3, 1]);
});

test('PA3b-07 다이렉트 메시지 나가기는 내 화면의 메시지가 모두 삭제되는 일이라 빨간 단추(목록·정보 화면 모두)', () => {
  assert.match(src('ui/RowActions.jsx'), /danger=\{act\.danger \|\| ask\?\.type === 'leaveDm'\}/);
  assert.match(src('ui/RoomDetails.jsx'), /danger=\{exit === 'leaveDm'\}/);
});

test('PA3a-05 [나만 접기]를 누르면 줄이 사라지고, 정보 화면의 공지에서 다시 보이게 할 수 있어요', () => {
  const screen = src('ui/RoomScreen.jsx');
  assert.match(screen, /\{noticeChip\?\.unseen \? \(\n\s+<div className="room-chips">/);
  assert.match(screen, /if \(on\) toast\(t\('mobile\.room\.noticeHidden'\), 'info', \{ ms: 5000, action: \{ label: t\('mobile\.chats\.undoArchive'\), onClick: \(\) => foldNotice\(false\) \} \}\)/);
  assert.match(screen, /<SheetAction icon="EyeOff" onClick=\{\(\) => foldNotice\(\)\}>\{t\('chat\.room\.noticeFold'\)\}/);
  assert.match(screen, /onShow: noticeChip && !noticeChip\.unseen \? \(\) => foldNotice\(false\) : null/, '숨긴 동안만 공지 화면에 [공지 다시 보이기](눌러 보는 시험은 room-pins.test.mjs)');
  // 어디에 있는지 설명하는 대신 바로 되돌려요(D-24)
  assert.equal(ko('mobile.room.noticeHidden'), '공지를 접었어요.');
  assert.equal(ko('mobile.chats.undoArchive'), '되돌리기');
});

test('PA3a-06 고치는 동안 다른 기기에서 바뀌면 친 글을 둔 채 바뀐 글을 보여 주고 [그래도 저장]', async () => {
  const { default: Edit } = await server.ssrLoadModule('/src/ui/MobileMessageEdit.jsx');
  const message = { id: 11, roomId: 6, authorId: 7, kind: 'chat', body: '처음 글', bodyRev: 0, meta: {} };
  const draw = (live) => renderToStaticMarkup(React.createElement(Edit, { change: { message, mode: 'edit' }, canWrite: true, onApply: noop, onCancel: noop, live }));
  const same = draw(message);
  assert.ok(!same.includes(ko('mobile.edit.changedKeep')));
  assert.match(same, /aria-label="저장"/);
  const html = draw({ ...message, body: '**다른 기기**에서 고친 글', bodyRev: 1 });
  assert.ok(html.includes(ko('mobile.edit.changedKeep')));
  assert.match(html, /composer-edit-now">지금 메시지: 다른 기기에서 고친 글</);
  assert.ok(html.includes(ko('mobile.edit.saveAnyway')));
  assert.match(html, /<textarea[^>]*>처음 글<\/textarea>/, '친 글은 그대로');
  // 지워졌거나 열지 못하는 판으로는 바꾸지 않음
  assert.ok(!draw({ ...message, body: '', deleted: true, bodyRev: 2 }).includes(ko('mobile.edit.changedKeep')));
});

test('PA3a-06 고친 글이 있으면 ✕ 는 버릴지 먼저 물어요', () => {
  const edit = src('ui/MobileMessageEdit.jsx');
  assert.match(edit, /setLeaveAsk\(true\); else onCancel\(\);/);
  assert.match(edit, /onClick=\{leave\} aria-label=\{t\('mobile\.edit\.stop'\)\}/);
});

test('PA3a-09 연결이 끊겨 올리지 못한 파일은 붙인 채로 두고 보낼 때 올려요(다시 누를 일이 없음)', () => {
  const composer = src('ui/Composer.jsx');
  assert.match(composer, /if \(!failReason\(\{ code: e\?\.code, error: e\?\.message \}\)\) \{ change\(f\.key, \{ pending: false \}\); continue; \}/);
  assert.doesNotMatch(composer, /reattach|failed: true|uploadAgain/);
});

test('PA3b-10·11 투표 미리보기: 이미 올린 것이면 방에 다시 들어와도 올렸다고 보이고, 실패는 빨간 작은 글', async (t) => {
  const { default: ActivityPreview } = await server.ssrLoadModule('/src/ui/ActivityPreview.jsx');
  const calls = [];
  const proposal = { kind: 'poll', draft: { question: '점심', options: ['국밥', '파스타'], multi: false } };
  const props = { proposal, post: noop, sourceId: 31, revision: 2, roomId: 6, room: { api: async (...a) => { calls.push(a); return { messages: [{ id: 40 }] }; } } };
  assert.match(renderToStaticMarkup(React.createElement(ActivityPreview, props)), new RegExp(ko('misc.act.post')));
  // 그린 뒤 서버의 전송 기록을 한 번 물어요(Mac 과 같은 주소·같은 전송 번호)
  const seen = [];
  const Probe = () => { const out = ActivityPreview(props); seen.push(out?.props?.className); return null; };
  await mount(t, Probe);
  assert.deepEqual(calls, [['GET', '/api/rooms/6/messages/sent/activity-draft-31-2']]);
  assert.equal(seen.at(-1), 'activity-preview posted');
  assert.match(src('ui/ActivityPreview.jsx'), /className="inline-error" role="alert"/);
  assert.match(src('ui/room.css'), /\.activity-preview \.inline-error \{/);
});

test('PA3b-03: 방금 만든 그룹을 고르면 칩 이름이 보여요(받침은 칩 바탕 위, 글자 아래)', () => {
  const css = readFileSync(new URL('../src/ui/motion.css', import.meta.url), 'utf8');
  const z = (sel) => Number(css.split(`${sel} {`)[1].match(/z-index: (-?\d+)/)[1]);
  const thumb = z(':is(.chat-chips, .role-chips, .consent-tabs).slide-group > .slide-thumb');
  assert.ok(thumb > 0, '0 이면 받침 뒤에 더해진 칩(position: relative)이 받침을 덮어요');
  assert.ok(z(':is(.chat-chips, .role-chips, .consent-tabs).slide-group > :is(.chat-chip, .role-chip, .consent-tab) > *') > thumb);
});

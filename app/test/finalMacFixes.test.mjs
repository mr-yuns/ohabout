// PR #38 검수 뒤 고친 것: 창 안 ⌘↵, 채널 목록 그룹 칩 수, 빠른 줄, 로그아웃 확인, [늘 허용] 되돌리기, 워크스페이스 메뉴 계산, 봇 연결 대기.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isModEnter, modEnterHandler } from '../src/lib/submitKey.js';
import { waitingBotIds } from '../src/lib/botWait.js';
import { newSpaceParents, spaceActions, spaceMenuSub } from '../src/lib/spaceMenu.js';
import { runLogout, logoutAskText } from '../electron/logoutAsk.mjs';
import { extActNotice } from '../src/lib/serviceBots.js';
import { groupsForList, kindIndex } from '../src/lib/navLists.js';
import { groupUnread } from '../src/lib/chatGroups.js';
import { addConfirm } from '../src/lib/confirmQueue.js';
import { readKoSource } from './koSource.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readKoSource(path.join(root, f), 'utf8');

const key = (over = {}, target = null, current = null) => ({ metaKey: true, altKey: false, ctrlKey: false, shiftKey: false, key: 'Enter', nativeEvent: {}, preventDefault() { this.stopped = true; }, target, currentTarget: current, ...over });

test('1 ⌘↵ 는 이 창 안(DOM 자손)에서 난 것만 받고, 위에 뜬 다른 창(포털)·다른 조합은 받지 않음', () => {
  const inside = {}; const outside = {};
  const box = { contains: (n) => n === inside };
  let n = 0;
  const h = modEnterHandler(() => { n++; });
  h(key({}, inside, box));
  assert.equal(n, 1);
  h(key({}, outside, box)); // 확인 창 같은 포털에서 올라온 키
  assert.equal(n, 1);
  h(key({ metaKey: false }, inside, box));
  h(key({ shiftKey: true }, inside, box));
  h(key({ key: 'a' }, inside, box));
  h(key({ nativeEvent: { isComposing: true } }, inside, box));
  assert.equal(n, 1);
  assert.equal(isModEnter(key()), true);
  const src = read('src/dialogs/RoomDialogs.jsx');
  assert.match(src, /foot=\{\(cancel\) => \(\n\s+<div className="modal-keys" onKeyDown=\{onModEnter\}>/);
  assert.match(src, /<div className="modal-keys" onKeyDown=\{onModEnter\}>\n\s+\{\/\*[^]*?\*\/\}\n\s+<Field label=\{invite/);
  assert.doesNotMatch(src, /window\.addEventListener\('keydown', on\)/);
  assert.match(read('src/styles.css'), /\.modal-keys \{ display: contents; \}/);
});

test('2 채널 목록 그룹 칩은 groupsForList 로 그 종류만 세어 DM 안 읽음이 들지 않음', () => {
  const rooms = [{ id: 1, joined: true, unread: 2 }, { id: 2, joined: true, unread: 5, dm: { userId: 9 } }];
  const kindOf = kindIndex(rooms);
  const mixed = [{ id: 'g1', name: '섞임', roomIds: [1, 2] }];
  const [g] = groupsForList(mixed, 'channel', kindOf);
  assert.deepEqual(g.roomIds, [1]);
  assert.equal(groupUnread(rooms, g), 2);
  assert.match(read('src/components/Sidebar.jsx'), /const shownGroups = list === 'channel' \|\| list === 'dm' \? groupsForList\(chatGroups, groupKind, kindOf\) : \[\];/);
});

test('3 빠른 줄은 스레드·북마크(두 창 입구, U-038), 홈 질문 카드는 창 없이 가장 급한 질문으로', () => {
  const side = read('src/components/Sidebar.jsx');
  // 2026-12-15: 채널 줄과 다르게 패널 머리 아래 조용한 칩 두 개(아이콘 + 이름 + 새 답글 스레드 수)
  assert.match(side, /<Icon\.Reply size=\{14\} \/><span className="c-qchip-label">스레드<\/span>/);
  assert.match(side, /<Icon\.Bookmark size=\{14\} \/><span className="c-qchip-label">북마크<\/span>/);
  assert.doesNotMatch(side.slice(side.indexOf('function QuickRows('), side.indexOf('function SecLabel(')), /room-row|room-title/);
  assert.doesNotMatch(side, /'내 차례'/);
  const app = read('src/App.jsx');
  assert.match(app, /if \(key === 'ask'\) return item \? openTurnItem\(item\) : showList\('channel'\);/);
  // 오늘 끝난 작업 카드도 창 없이 HomeBoard 가 고른 가장 최근 작업을 엶(MF-01, 홈 에이전트 줄과 같은 길)
  assert.match(app, /if \(key === 'done'\) return item \? openBoardAgent\(item\) : showList\('agent'\);/);
  assert.match(app, /quick=\{\{ threadN: [^\n]*onThreads: \(\) => openCover\('threads'\), onBookmarks: \(\) => openCover\('bookmarks'\) \}\}/);
});

test('4 연결 끊김 offline 까닭 글이 되살아 있고 입력칸에는 끊김 안내가 없음', () => {
  // 2026-12-15: 까닭 글은 앱 맨 위 안내 띠 한 줄(lib/appNotice.js connText, Mac·폰 같은 글)
  assert.match(read('src/lib/appNotice.js'), /const line = \{ outdated: 'outdated', limited: 'limited', offline: 'offline', busy: 'unavailable', timeout: 'unavailable', unavailable: 'unavailable' \}\[conn\.reason\];/);
  assert.match(read('core/i18n/ko/nav.mjs'), /offline: '인터넷 연결을 확인해 주세요\.'/);
  assert.match(read('src/App.jsx'), /note: connText\(conn\)/);
  assert.doesNotMatch(read('src/components/Composer.jsx'), /연결되면 보낼 수 있어요/);
});

test('5·6 로그아웃: 늘 묻고, 취소하면 끝내지 않고, 키캡·닫기 X 는 keys 로, IPC 실패는 알림', async () => {
  const calls = [];
  const deny = await runLogout({ working: false, confirm: async (o) => { calls.push(o); return { ok: false }; }, end: async () => calls.push('end') });
  assert.equal(deny, false);
  assert.ok(!calls.includes('end'));
  assert.deepEqual({ approve: calls[0].approve, danger: calls[0].danger, keys: calls[0].keys }, { approve: '로그아웃', danger: false, keys: true });
  const ok = await runLogout({ working: true, confirm: async (o) => { calls.push(o.message); return { ok: true }; }, end: async () => calls.push('end') });
  assert.equal(ok, true);
  assert.ok(calls.includes('end'));
  assert.match(logoutAskText(true), /하던 일이 멈추고, 이 Mac에서 쓰던 글은 삭제돼요/);
  assert.match(logoutAskText(false), /쓰던 글은 삭제돼요/);
  const main = read('electron/main.mjs');
  assert.match(main, /work = await leavingWork\(\);\n  return runLogout\(\{ working: work\.n > 0, unsure: work\.unsure, held: work\.held, confirm: confirmBox, end: \(\) => endSession\(\), same: \(\) => orchestrator\.epoch === epoch \}\);/);
  assert.deepEqual(addConfirm([], { id: 'a', message: 'm', keys: true })[0].keys, true);
  assert.equal(addConfirm([], { id: 'a', message: 'm' })[0].keys, undefined);
  const ui = read('src/ui.jsx');
  assert.match(ui, /\{\.\.\.\(keyed \? SUBMIT_KEY : \{\}\)\}/);
  assert.match(ui, /className="icon-btn modal-x confirm-x"/);
  const app = read('src/App.jsx');
  assert.match(app, /try \{ done = await window\.room\.logout\(\); \} catch \(e\) \{ notify\(e\?\.message \|\| '로그아웃하지 못했어요\./);
  assert.match(app, /if \(done === false\) return;/);
});

test('7 [늘 허용]: title 과 되돌리기(허용 목록에서 방금 더한 항목만 뺌)', async () => {
  const removed = [];
  const undo = async (b, e) => removed.push([b, e]);
  const n = extActNotice({ ask: { botId: 7, reason: 'unknown' }, action: 'always', result: { allowed: { provider: 'fake', id: 'u1' } }, undo });
  assert.equal(n.action.label, '되돌리기');
  await n.action.run();
  assert.deepEqual(removed, [[7, { provider: 'fake', id: 'u1' }]]);
  assert.equal(extActNotice({ ask: { botId: 7 }, action: 'once', result: {}, undo }), null);
  assert.equal(extActNotice({ ask: { botId: 7 }, action: 'always', result: {}, undo }), null);
  assert.match(read('src/components/ServiceBotParts.jsx'), /title="외부 허용 목록에 더해요 · 다음부터 묻지 않고 실행해요"/);
  assert.match(read('electron/preload.cjs'), /svcBotExtUnallow: \(botId, entry\) => call\('svcBots:extUnallow', botId, entry\)/);
});

test('10·11 워크스페이스 메뉴: 둘째 줄과 동작 목록(설정 · 새 워크스페이스 · 나가기 · 삭제, U-026)', () => {
  assert.equal(spaceMenuSub({ memberCount: 5 }, { unread: 3 }), '5명 · 안 읽은 메시지 3');
  assert.equal(spaceMenuSub({ memberCount: 3 }, { waiting: 1 }), '3명 · 판정 1');
  assert.equal(spaceMenuSub({ memberCount: 2 }), '2명');
  assert.equal(spaceMenuSub({ memberCount: 2 }, { waiting: 2, unread: 120 }), '2명 · 판정 2 · 안 읽은 메시지 99+');
  const team = { id: 2, name: '가나다 팀', canManage: true, canDelete: true };
  const ids = (sp, user) => spaceActions(sp, user).map((a) => a.id);
  assert.deepEqual(ids(team, { orgAdmin: true }), ['settings', 'create', 'leave', 'delete']);
  assert.deepEqual(ids({ ...team, canManage: false, canDelete: false }, {}), ['settings', 'leave']); // 만들기는 서버가 누구나 만들 수 있다고 알리지 않으면 회사 관리자만(newSpaceDialog.test.mjs), 삭제는 지울 수 있을 때만
  assert.deepEqual(ids({ id: 1, isDefault: true, canManage: true }, { orgAdmin: true, isAdmin: true }), ['settings', 'create']); // 전체는 나가기·삭제 없음
  assert.deepEqual(ids({ id: 3, orgHome: true, org: 'acme.kr' }, { email: 'a@ACME.kr', isAdmin: true }), ['settings', 'delete']); // 내 회사 홈은 나갈 수 없음
  assert.equal(spaceActions(team, {}).find((a) => a.id === 'settings').manage, true);
  // 새 워크스페이스 창의 '어디 아래' 후보: 관리할 수 있는 것만(전체 제외)
  assert.deepEqual(newSpaceParents([{ id: 1, isDefault: true, canManage: true }, team, { id: 4, canManage: false }]).map((s) => s.id), [2]);
});

test('11 봇 연결 대기: 주인 앱이 꺼진 호출만, 보내는 중·답한 것·켜진 봇은 아님', () => {
  const members = [{ userId: 1, aiMentionStatus: 'offline' }, { userId: 2, aiMentionStatus: 'online' }, { userId: 3, disabled: true }];
  const m = (states, extra = {}) => ({ meta: { aiMentions: [1, 2, 3, 4], aiMentionStates: states }, ...extra });
  assert.deepEqual(waitingBotIds(m({ 1: 'pending', 2: 'pending', 3: 'working', 4: 'pending' }), members), [1, 3, 4]); // 4 는 구성원이 아님 → 연결 대기로 침
  assert.deepEqual(waitingBotIds(m({ 1: 'answered', 2: 'pending' }), members), []);
  assert.deepEqual(waitingBotIds(m({ 1: 'pending' }, { pending: 'sending' }), members), []);
  assert.deepEqual(waitingBotIds({ meta: {} }, members), []);
  assert.deepEqual(waitingBotIds(null, members), []);
});

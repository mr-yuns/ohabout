// 구성원이 많은 방의 멘션 명단(설계 H5·P7, lib/roomRoster.js · lib/useRoomMembers.js): Mac 과 폰이 함께 써요.
// - 끝까지 한 번에 한 쪽씩 받고(겹쳐 부르지 않음), 실패하면 받은 데까지 두고 다음 want 가 이어 받아요.
// - 받는 동안 들어온·고친·나간 사람(member.changed)이 쪽 결과에 덮이지 않고, 들어온 사람은 끝에 와요.
// - 보내기 직전 wait 는 최대 3초(여기서는 짧게), 계정이 바뀌면 close 로 버려요.
// - 화면: 스냅숏은 members=lite 로 받고(Mac App.jsx·폰 RoomScreen·RoomDetails), 입력칸 초점·@ 에서 명단을, 구성원 칸은 쪽으로 받아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRoomRoster, mergeById } from '../src/lib/roomRoster.js';
import { memberOrder, memberPagePath, resetRoster, roomAccessLost, roomMemberEvent, roomRoster, rosterReconnected } from '../src/lib/useRoomMembers.js';
import { createPager } from '../src/lib/pager.js';

const tick = async () => { for (let i = 0; i < 6; i += 1) await new Promise((r) => setImmediate(r)); };
function fakeServer() {
  const calls = [];
  const request = (path) => new Promise((resolve, reject) => calls.push({ path, resolve, reject }));
  return { calls, request, take: () => { assert.ok(calls.length, '요청 없음'); return calls.shift(); } };
}
const row = (id, extra = {}) => ({ userId: id, name: `사람${id}`, title: '', role: '', disabled: false, ai: 'none', aiMentionStatus: 'offline', botMention: true, ...extra });
const ids = (rows) => (rows || []).map((m) => m.userId);

test('mergeById: 순서는 명단, 같은 사람은 핵심 구성원 줄, 명단에 없는 핵심 구성원은 끝에, 명단이 없으면 핵심 구성원 그대로', () => {
  const core = [row(3, { aiStatus: 'online', full: true }), row(9, { full: true })];
  assert.equal(mergeById(core, null), core);
  assert.equal(mergeById(core, []), core);
  const merged = mergeById(core, [row(1), row(3), row(5)]);
  assert.deepEqual(ids(merged), [1, 3, 5, 9]);
  assert.equal(merged[1].full, true);
});

test('끝까지 한 번에 한 쪽씩: 받는 중 want 는 같은 Promise, 쪽마다 알림, 끝나면 다시 부르지 않음', async () => {
  const s = fakeServer();
  const roster = createRoomRoster({ request: s.request, limit: 2 });
  const seen = [];
  roster.subscribe((id) => seen.push(id));
  const a = roster.want(7);
  assert.equal(roster.want(7), a, '받는 중이면 같은 요청');
  assert.equal(s.calls.length, 1);
  let c = s.take();
  assert.equal(c.path, '/api/rooms/7/members?fields=mention&limit=2');
  c.resolve({ members: [row(1), row(2)], total: 5, next: 'n2', hasMore: true });
  await tick();
  assert.deepEqual(ids(roster.rows(7)), [1, 2]);
  assert.equal(roster.done(7), false);
  c = s.take();
  assert.equal(c.path, '/api/rooms/7/members?fields=mention&limit=2&cursor=n2');
  c.resolve({ members: [row(3), row(4)], next: 'n4', hasMore: true });
  await tick();
  s.take().resolve({ members: [row(5)], next: null, hasMore: false });
  await a;
  assert.deepEqual(ids(roster.rows(7)), [1, 2, 3, 4, 5]);
  assert.equal(roster.done(7), true);
  assert.deepEqual(seen, [7, 7, 7]);
  await roster.want(7);
  assert.equal(s.calls.length, 0, '끝까지 받았으면 다시 부르지 않음');
});

test('실패하면 받은 데까지 두고 다음 want 가 그 커서부터 이어 받음(스스로 다시 부르지 않음)', async () => {
  const s = fakeServer();
  const roster = createRoomRoster({ request: s.request, limit: 2 });
  const a = roster.want(1);
  s.take().resolve({ members: [row(1), row(2)], next: 'n2', hasMore: true });
  await tick();
  s.take().reject(new Error('down'));
  await assert.rejects(a);
  await tick();
  assert.equal(s.calls.length, 0);
  assert.deepEqual(ids(roster.rows(1)), [1, 2]);
  const b = roster.want(1);
  const c = s.take();
  assert.match(c.path, /cursor=n2$/);
  c.resolve({ members: [row(3)], next: null, hasMore: false });
  await b;
  assert.deepEqual(ids(roster.rows(1)), [1, 2, 3]);
});

test('받는 동안 member.changed: 고친 줄이 이기고, 들어온 사람은 끝에, 나간 사람은 뒤 쪽에서 와도 넣지 않음', async () => {
  const s = fakeServer();
  const roster = createRoomRoster({ request: s.request, limit: 2 });
  roster.member(1, row(99)); // 받기 전 사건은 버려요(받을 때 서버 값)
  assert.equal(roster.rows(1), null);
  const a = roster.want(1);
  s.take().resolve({ members: [row(1), row(2)], next: 'n2', hasMore: true });
  await tick();
  roster.member(1, row(2, { role: 'dev' })); // 받은 사람 고침
  roster.member(1, row(4, { title: '새 직함' })); // 아직 받지 않은 자리의 사람 고침
  roster.member(1, row(9)); // 새로 들어옴
  roster.member(1, { userId: 3 }, true); // 아직 받지 않은 사람이 나감
  s.take().resolve({ members: [row(3), row(4)], next: 'n4', hasMore: true });
  await tick();
  s.take().resolve({ members: [row(5)], next: null, hasMore: false });
  await a;
  assert.deepEqual(ids(roster.rows(1)), [1, 2, 4, 5, 9]);
  assert.equal(roster.rows(1)[1].role, 'dev');
  assert.equal(roster.rows(1)[2].title, '새 직함');
  roster.member(1, { userId: 1 }, true);
  roster.member(1, row(10));
  assert.deepEqual(ids(roster.rows(1)), [2, 4, 5, 9, 10]);
});

test('wait: 끝까지 받으면 true, 그 전에 시간이 다 되면 받은 만큼으로 false. close 뒤 늦은 답은 버림, 방은 max 개까지', async () => {
  const s = fakeServer();
  const roster = createRoomRoster({ request: s.request, limit: 2, max: 2 });
  const w = roster.wait(1, 20);
  await tick();
  s.take().resolve({ members: [row(1), row(2)], next: 'n2', hasMore: true });
  assert.equal(await w, false, '시간이 다 됨');
  assert.deepEqual(ids(roster.rows(1)), [1, 2]);
  const w2 = roster.wait(1, 1000);
  await tick();
  s.take().resolve({ members: [row(3)], next: null, hasMore: false });
  assert.equal(await w2, true);
  // 방 두 개를 더 받으면 가장 오래 쓰지 않은 방부터 버려요
  roster.want(2); s.take().resolve({ members: [row(1)], next: null, hasMore: false });
  await tick();
  roster.want(3); s.take().resolve({ members: [row(1)], next: null, hasMore: false });
  await tick();
  assert.equal(roster.rows(1), null);
  roster.want(4);
  const late = s.take();
  roster.close();
  late.resolve({ members: [row(1)], next: null, hasMore: false });
  await tick();
  assert.equal(roster.rows(4), null);
});

test('구성원 칸 쪽 경로는 200명씩, 화면은 members=lite 로 받고 입력칸 초점·@·보내기 직전에 명단을 씀(Mac·폰)', () => {
  assert.equal(memberPagePath(5), '/api/rooms/5/members?limit=200');
  assert.equal(memberPagePath(5, 'a b'), '/api/rooms/5/members?limit=200&cursor=a%20b');
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  const app = read('../src/App.jsx');
  assert.match(app, /dmSpaces=1&members=lite`\)/);
  assert.match(app, /roomMemberEvent\(roomId, data\.member \|\| \{ userId: who \}, !!data\.left\)/);
  assert.match(app, /resetRoster\(\)/);
  const composer = read('../src/components/Composer.jsx');
  assert.match(composer, /if \(mentionWait && text\.includes\('@'\)\)/);
  assert.match(composer, /onFocus=\{\(e\) => \{ pickLists\.focus\(\); [^\n]*onMentionNeed\?\.\(\); \}\}/);
  const mobile = read('../../mobile/src/ui/RoomScreen.jsx');
  assert.match(mobile, /limit=\$\{PAGE\}&members=lite/);
  assert.match(mobile, /onMentionNeed=\{roster\.want\}/);
  assert.match(read('../../mobile/src/ui/MobileApp.jsx'), /roomMemberEvent\(Number\(m\.roomId\)/);
  assert.match(read('../../mobile/src/ui/RoomDetails.jsx'), /limit=1&members=lite/);
  // 구성원 칸 다음 쪽의 실패는 목록 끝 한 줄(누르면 그 쪽만 다시)
  const info = read('../src/components/InfoPanel.jsx');
  assert.match(info, /<MoreRow as="li" className="member-more" loading=\{pages\.loading && pages\.started\} failed=\{pages\.failed\} error=\{pages\.error\} text=\{t\('room\.members\.moreFailed'\)\} onMore=\{pages\.more\} \/>/);
  assert.doesNotMatch(info.slice(info.indexOf('member-more')), /common\.retry/);
});

test('다 받음 → 다시 연결(stale) → 받은 줄은 그대로 보이다가 다음 want 에 처음부터 다시 받아 통째로 바꿈(그사이 들어온·나간 사람 반영)', async () => {
  const s = fakeServer();
  const roster = createRoomRoster({ request: s.request, limit: 2 });
  const a = roster.want(1);
  s.take().resolve({ members: [row(1), row(2)], next: 'n2', hasMore: true });
  await tick();
  s.take().resolve({ members: [row(3)], next: null, hasMore: false });
  await a;
  assert.equal(roster.done(1), true);
  roster.stale();
  assert.equal(roster.done(1), false, '다시 받아야 함');
  assert.equal(roster.full(1), true, '지난 명단은 끝까지 받은 것');
  assert.deepEqual(ids(roster.rows(1)), [1, 2, 3], '받기 전까지 지난 줄 그대로');
  await tick();
  assert.equal(s.calls.length, 0, '다시 연결만으로는 받지 않음(다음 want 에)');
  const b = roster.want(1);
  let c = s.take();
  assert.equal(c.path, '/api/rooms/1/members?fields=mention&limit=2', '처음부터');
  c.resolve({ members: [row(1), row(4)], next: 'm2', hasMore: true }); // 끊긴 사이 2·3 이 나가고 4 가 들어옴
  await tick();
  assert.deepEqual(ids(roster.rows(1)), [1, 2, 3], '다 받을 때까지는 지난 줄');
  roster.member(1, row(9)); // 받는 동안 들어온 사람: 보이는 줄에 바로, 새 명단에는 끝에
  assert.deepEqual(ids(roster.rows(1)), [1, 2, 3, 9]);
  c = s.take();
  c.resolve({ members: [row(5)], next: null, hasMore: false });
  await b;
  assert.deepEqual(ids(roster.rows(1)), [1, 4, 5, 9], '새로 받은 명단으로 바꿈');
  assert.equal(roster.done(1), true);
});

test('처음 받는 중에 다시 연결되면 받은 줄은 남기고 그 자리에서 처음부터 다시 받음', async () => {
  const s = fakeServer();
  const roster = createRoomRoster({ request: s.request, limit: 2 });
  const a = roster.want(1);
  s.take().resolve({ members: [row(1), row(2)], next: 'n2', hasMore: true });
  await tick();
  const late = s.take(); // 둘째 쪽을 받는 중
  roster.stale();
  assert.equal(roster.full(1), false);
  late.resolve({ members: [row(3)], next: null, hasMore: false }); // 다시 연결 전 요청의 답은 버림
  await tick();
  const c = s.take();
  assert.equal(c.path, '/api/rooms/1/members?fields=mention&limit=2', '처음부터 다시');
  assert.deepEqual(ids(roster.rows(1)), [1, 2]);
  c.resolve({ members: [row(1), row(3)], next: null, hasMore: false });
  await a;
  assert.deepEqual(ids(roster.rows(1)), [1, 3]);
});

test('내가 나가거나 내보내지면 그 방의 명단을 버림(다른 사람이 나가면 그 사람만 뺌), 다시 연결은 모든 방을 덜 받음으로', async () => {
  resetRoster();
  const s = fakeServer();
  const roster = roomRoster(s.request, 7);
  const a = roster.want(1);
  s.take().resolve({ members: [row(7), row(8)], next: null, hasMore: false });
  await a;
  roomMemberEvent(1, { userId: 8 }, true);
  assert.deepEqual(ids(roster.rows(1)), [7]);
  roomMemberEvent(1, { userId: 7 }, true);
  assert.equal(roster.rows(1), null, '내가 나감 → 명단 없음');
  const b = roster.want(2);
  s.take().resolve({ members: [row(7)], next: null, hasMore: false });
  await b;
  rosterReconnected();
  assert.equal(roster.done(2), false);
  resetRoster();
});

test('구성원 칸 쪽(들어온 시각 순): 다시 연결로 첫 쪽부터 다시 받아도 뒤쪽 줄은 남고, 쪽이 오면 그사이 나간 사람을 뺌', async () => {
  const at = (i) => `2026-01-01T00:00:0${i}.000Z`;
  const m = (id, i) => ({ userId: id, name: `사람${id}`, joinedAt: at(i) });
  const pages = { null: { items: [m(1, 1), m(2, 2)], next: 'p2', hasMore: true }, p2: { items: [m(3, 3), m(4, 4)], next: null, hasMore: false } };
  let answer = (c) => Promise.resolve(pages[c]);
  const pager = createPager({ fetchPage: (c) => answer(String(c)), idOf: (x) => x.userId, cmp: memberOrder });
  await pager.more();
  await pager.more();
  assert.deepEqual(ids(pager.items), [1, 2, 3, 4]);
  // 끊긴 사이 2 가 나가고 5 가 들어옴(같은 시각이면 번호순)
  pages.null = { items: [m(1, 1), m(3, 3)], next: 'q2', hasMore: true };
  pages.q2 = { items: [m(4, 4), m(5, 4)], next: null, hasMore: false };
  await pager.reset();
  assert.deepEqual(ids(pager.items), [1, 3, 4], '첫 쪽 구간(…3)은 새 값, 그 뒤 줄은 남김');
  await pager.more();
  assert.deepEqual(ids(pager.items), [1, 3, 4, 5]);
  // 사건으로 막 들어온 사람(들어온 시각 모름)은 끝에
  pager.upsert({ userId: 6, name: '사람6' });
  assert.deepEqual(ids(pager.items), [1, 3, 4, 5, 6]);
});

test('보내기를 누른 뒤 멘션 명단을 기다리는 동안 보내기 단추가 \'보내는 중\'(Mac·폰), 폰은 이 글의 값만 견줌, 다시 연결에 명단을 다시 받음', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  const composer = read('../src/components/Composer.jsx');
  assert.match(composer, /setNamesWait\(true\);\n\s*try \{ members = await mentionWait\(\); \} finally \{ checkingConsent\.current = false; setNamesWait\(false\); \}/);
  assert.match(composer, /const waitingSend = namesWait \|\| !!heldNow;[\s\S]*\{waitingSend \? <i className="spin sm"/);
  const screen = read('../../mobile/src/ui/RoomScreen.jsx');
  assert.match(screen, /setNamesWait\(true\);\n\s*try \{ await Promise\.all\(\[mentionWait\(before\.text\), svcUnread && placedNow\(room, roomId\)[^\n]*\]\); \} finally \{ checkingConsent\.current = false; setNamesWait\(false\); \}/);
  assert.match(screen, /!sameDraft\(before, draft\.snapshot\(\)\)\) return null;\n\s*\}/);
  assert.match(screen, /waiting=\{namesWait\}/);
  assert.doesNotMatch(screen, /before !== draft\.snapshot\(\)/);
  assert.match(read('../../mobile/src/ui/Composer.jsx'), /const held = waiting \|\| !!later;[\s\S]*\{busy \|\| held \? <Spinner small \/>/);
  assert.match(read('../src/App.jsx'), /rosterReconnected\(\); \/\//);
  assert.match(read('../../mobile/src/ui/MobileApp.jsx'), /if \(m\?\.type === 'hello'\) rosterReconnected\(\);/);
});

test('Mac 에서 내가 나가거나 내보내지거나 방이 없어지면(revokeRoomAccess) 그 방의 명단을 실제로 버림(폰은 member.changed 에서 같은 결과)', async () => {
  resetRoster();
  const s = fakeServer();
  const roster = roomRoster(s.request, 7);
  const a = roster.want(3);
  s.take().resolve({ members: [row(7), row(8)], next: null, hasMore: false });
  await a;
  const b = roster.want(4);
  s.take().resolve({ members: [row(7)], next: null, hasMore: false });
  await b;
  roomAccessLost(3);
  assert.equal(roster.rows(3), null, '나간 방의 명단은 없음');
  assert.deepEqual(ids(roster.rows(4)), [7], '다른 방은 그대로');
  resetRoster();
  // App.jsx: 그 길(내가 나감 분기, 나가기 단추, 방 없어짐)이 모두 지나는 revokeRoomAccess 가 맨 앞에서 roomAccessLost 를 불러요.
  // 내가 나감 분기는 roomMemberEvent 앞에서 return 하므로, 그 분기가 revokeRoomAccess 를 부르는지도 봐요.
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const revoke = app.slice(app.indexOf('const revokeRoomAccess = useCallback('), app.indexOf('const revokeRoomAccess = useCallback(') + 400);
  assert.match(revoke, /^const revokeRoomAccess = useCallback\(\(id, \{ removed = false, keep = false \} = \{\}\) => \{\n\s*if \(keep\) pauseRoom\(id\); else \{ clearRoomDrafts\(id\); forgetRoom\(id\); \}\n\s*roomAccessLost\(id\);/);
  const selfLeft = app.slice(app.indexOf('if (data.left === user.id) {'), app.indexOf('if (data.left === user.id) {') + 200);
  assert.match(selfLeft, /^if \(data\.left === user\.id\) \{\n\s*revokeRoomAccess\(roomId,/);
  assert.equal(app.split('if (data.left === user.id) {').length, 2, '내가 나감 분기는 하나');
});

test('보내기 기다림: 폰 단추는 누를 수 없어도 ready 모양(파란 원 안에서 돎), Mac 은 글·첨부·답장·고른 봇·매크로가 그대로일 때만 보냄', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  const phone = read('../../mobile/src/ui/Composer.jsx');
  assert.match(phone, /className=\{`composer-send\$\{canSend \|\| held \? ' ready' : ''\}\$\{queues && !held \? ' queued' : ''\}`\} disabled=\{!canSend \|\| held\}/);
  const mac = read('../src/components/Composer.jsx');
  assert.match(mac, /textRef\.current !== text \|\| liveDraft\.current\.files !== files \|\| liveDraft\.current\.reply\?\.id !== reply\?\.id \|\|\n\s*pickedAi\.current !== ai \|\| pickedMacro\.current !== macroBefore\) return;/);
  assert.match(mac, /liveDraft\.current = \{ files, reply \};/);
});

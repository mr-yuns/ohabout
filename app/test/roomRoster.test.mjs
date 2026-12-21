// 구성원이 많은 방의 멘션 명단(설계 H5·P7, lib/roomRoster.js · lib/useRoomMembers.js): Mac 과 폰이 함께 써요.
// - 끝까지 한 번에 한 쪽씩 받고(겹쳐 부르지 않음), 실패하면 받은 데까지 두고 다음 want 가 이어 받아요.
// - 받는 동안 들어온·고친·나간 사람(member.changed)이 쪽 결과에 덮이지 않고, 들어온 사람은 끝에 와요.
// - 보내기 직전 wait 는 최대 3초(여기서는 짧게), 계정이 바뀌면 close 로 버려요.
// - 화면: 스냅숏은 members=lite 로 받고(Mac App.jsx·폰 RoomScreen·RoomDetails), 입력칸 초점·@ 에서 명단을, 구성원 칸은 쪽으로 받아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRoomRoster, mergeById } from '../src/lib/roomRoster.js';
import { memberPagePath } from '../src/lib/useRoomMembers.js';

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
  assert.match(composer, /onFocus=\{onMentionNeed \|\| undefined\}/);
  const mobile = read('../../mobile/src/ui/RoomScreen.jsx');
  assert.match(mobile, /limit=\$\{PAGE\}&members=lite/);
  assert.match(mobile, /onMentionNeed=\{roster\.want\}/);
  assert.match(read('../../mobile/src/ui/MobileApp.jsx'), /roomMemberEvent\(Number\(m\.roomId\)/);
  assert.match(read('../../mobile/src/ui/RoomDetails.jsx'), /limit=1&members=lite/);
  // 구성원 칸 실패는 글자 [다시 시도] 단추 없이 중립 한 줄 + 안내 띠
  const info = read('../src/components/InfoPanel.jsx');
  assert.match(info, /useScreenFail\(pages\?\.failed \? t\('room\.members\.moreFailed'\)/);
  assert.doesNotMatch(info.slice(info.indexOf('member-more')), /common\.retry/);
});

// 현재 접속자(lib/onlineCount.js): Mac 막대 접속자 목록과 폰 홈 접속자 시트가 함께 쓰는 규칙.
// - 목록은 지금 워크스페이스 구성원 모두(나 → 접속 중 → 접속 안 함, 묶음 안 이름순), 접속 중인 사람만 초록 점.
// - 숨긴 계정은 서버(/api/online?members=1)가 빼서 목록·접속 수·전체 수 어디에도 없음(본인 숨김은 자기 화면에서 자기가 보이고 세짐).
// - 막대 배지·폰 홈 줄 = 목록 머리의 접속 수.
// 예전 결함: Mac 막대 숫자를 memberIds ∩ presence=1 − hiddenIds 로 세서 일반 구성원 화면에서 숨긴 계정까지 셌음(막대 5명, 목록 4명).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createRoomServer } from '../../server/src/server.js';
import { appClient, openSocket, PROTO_HEADER } from '../../server/test/support/client.js';
import { createOnlineFeed, onlineCounts, onlineKey, onlinePath, onlineRows, presenceTouches, readOnline, spacesEventTouches } from '../src/lib/onlineCount.js';

// 소켓은 서버 시험과 같은 ws(서버 폴더에만 있음)
const WebSocket = createRequire(new URL('../../server/package.json', import.meta.url))('ws');
const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const tick = () => new Promise((r) => setImmediate(r));

test('주소와 열쇠: 전체 워크스페이스는 all=1, 팀 워크스페이스는 spaceId, 늘 members=1', () => {
  assert.equal(onlinePath({ id: 1, isDefault: true }), '/api/online?all=1&members=1');
  assert.equal(onlinePath({ id: 7 }), '/api/online?spaceId=7&members=1');
  assert.equal(onlinePath(null), '/api/online?members=1');
  assert.equal(onlineKey({ id: 1, isDefault: true }), 'all');
  assert.equal(onlineKey({ id: 7 }), 's:7');
  assert.equal(onlineKey(null), '');
});

test('서버 응답 읽기: members=1 을 아는 서버는 online 그대로, 옛 서버(접속 중인 사람만)는 모두 접속 중', () => {
  assert.deepEqual(readOnline({ members: true, users: [{ id: 1, online: true }, { id: 2, online: false }] }), { people: [{ id: 1, online: true }, { id: 2, online: false }], legacy: false });
  assert.deepEqual(readOnline({ users: [{ id: 1 }], total: 9 }), { people: [{ id: 1, online: true }], legacy: true });
  assert.deepEqual(readOnline(null), { people: [], legacy: true });
});

test('줄 순서: 나 → 접속 중(이름순) → 접속 안 함(이름순), 나는 늘 접속 중이고 빠져 있으면 넣음', () => {
  const people = [
    { id: 5, name: '하나', online: false }, { id: 2, name: '가온', online: true }, { id: 3, name: '다온', online: false },
    { id: 4, name: '나래', online: true }, { id: 1, name: '나', online: false },
  ];
  const rows = onlineRows(people, { id: 1, name: '나' });
  assert.deepEqual(rows.map((u) => u.id), [1, 2, 4, 3, 5]);
  assert.equal(rows[0].online, true, '서버가 나를 접속 안 함으로 줘도(자리 비움) 연결돼 있으면 접속 중');
  assert.deepEqual(onlineCounts(rows), { online: 3, total: 5 });
  // 서버 목록에 내가 없으면(옛 서버 all=1) 맨 위에 넣음
  const added = onlineRows([{ id: 2, name: '가온', online: true }], { id: 9, name: '새 사람', title: '디자이너', tone: 3, photoV: 2 });
  assert.deepEqual(added.map((u) => u.id), [9, 2]);
  assert.equal(added[0].tone, 3);
  // 끊긴 동안(me 없음)은 서버 값 그대로, 받기 전은 null
  assert.deepEqual(onlineRows(people).map((u) => u.id), [2, 4, 1, 3, 5]);
  assert.equal(onlineRows(null, { id: 1 }), null);
  assert.deepEqual(onlineCounts(null), { online: 0, total: 0 });
});

test('사건이 이 워크스페이스와 상관있는지: 전체는 모두, 팀은 구성원이거나 아직 모르는 사람만', () => {
  const spaces = [{ id: 1, isDefault: true, memberIds: [1, 2, 3, 4] }, { id: 7, memberIds: [1, 2] }];
  assert.equal(presenceTouches(spaces[0], spaces, 3), true);
  assert.equal(presenceTouches(null, spaces, 3), true);
  assert.equal(presenceTouches(spaces[1], spaces, 2), true);
  assert.equal(presenceTouches(spaces[1], spaces, 3), false, '다른 워크스페이스에만 있는 사람');
  assert.equal(presenceTouches(spaces[1], spaces, 99), true, '방금 들어온 사람');
});

// 받기 흉내: 부를 때마다 기다리는 약속을 돌려주고, 시험이 풀어 줌
function fakeApi() {
  const calls = [];
  const api = (method, path) => new Promise((resolve, reject) => calls.push({ method, path, resolve, reject }));
  return { api, calls };
}

test('받기: 워크스페이스를 고르면 받고, 목록 안 사람의 접속 사건은 다시 받지 않고 점만 고침', async () => {
  const { api, calls } = fakeApi();
  const seen = [];
  const feed = createOnlineFeed({ api, onChange: (d) => seen.push(d), wait: 5 });
  const spaces = [{ id: 1, isDefault: true, memberIds: [1, 2, 3, 4] }, { id: 7, memberIds: [1, 2, 4] }];
  feed.set({ space: spaces[0], spaces, ready: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].path, '/api/online?all=1&members=1&limit=30', '쪽(30명)으로 물음: 쪽을 모르는 서버는 limit 을 무시하고 예전 목록을 줌');
  calls[0].resolve({ members: true, users: [{ id: 1, name: '나', online: true }, { id: 2, name: '가온', online: false }] });
  await tick(); await tick();
  assert.deepEqual(seen.at(-1).people.map((u) => [u.id, u.online]), [[1, true], [2, false]]);
  // 목록 안 사람이 접속: 바로 고치고 다시 받지 않음
  feed.presence(2, true);
  assert.equal(seen.at(-1).people.find((u) => u.id === 2).online, true);
  // 목록에 없지만 아는 구성원(숨긴 계정): 무시 — 숫자에 들지 않고 다시 받지도 않음
  const before = seen.length;
  feed.presence(3, true);
  await wait(20);
  assert.equal(seen.length, before);
  assert.equal(calls.length, 1);
  // 모르는 사람이 접속(방금 들어온 구성원): 잠깐 모아 한 번만 다시 받음
  feed.presence(50, true);
  feed.presence(51, true);
  await wait(20);
  assert.equal(calls.length, 2);
  calls[1].resolve({ members: true, users: [{ id: 1, name: '나', online: true }, { id: 2, name: '가온', online: true }, { id: 50, name: '새 사람', online: true }] });
  await tick(); await tick();
  assert.equal(seen.at(-1).people.length, 3);
  feed.stop();
});

test('받기: 받는 동안 온 사건은 받은 목록 위에 다시 얹고, 워크스페이스를 바꾸면 늦게 온 옛 목록은 버림', async () => {
  const { api, calls } = fakeApi();
  const seen = [];
  const feed = createOnlineFeed({ api, onChange: (d) => seen.push(d), wait: 5 });
  const spaces = [{ id: 1, isDefault: true, memberIds: [1, 2] }, { id: 7, memberIds: [1, 2] }];
  feed.set({ space: spaces[0], spaces, ready: true });
  feed.presence(2, false); // 받는 중에 2 가 나감
  calls[0].resolve({ members: true, users: [{ id: 1, name: '나', online: true }, { id: 2, name: '가온', online: true }] });
  await tick(); await tick();
  assert.equal(seen.at(-1).people.find((u) => u.id === 2).online, false, '늦게 온 목록이 방금 나간 사람을 접속 중으로 덮지 않음');
  // 팀 워크스페이스로 바꾸고, 그사이 전체 목록 응답이 늦게 와도 버림
  feed.refresh();
  await wait(20);
  assert.equal(calls.length, 2);
  feed.set({ space: spaces[1], spaces, ready: true }); // 받는 중이라 끝난 뒤 한 번 더
  calls[1].resolve({ members: true, users: [{ id: 1, name: '옛 목록', online: true }] });
  await tick(); await tick();
  assert.notEqual(seen.at(-1).people[0]?.name, '옛 목록');
  assert.equal(calls.length, 3);
  assert.equal(calls[2].path, '/api/online?spaceId=7&members=1&limit=30');
  calls[2].resolve({ members: true, users: [{ id: 1, name: '나', online: true }] });
  await tick(); await tick();
  assert.equal(seen.at(-1).key, 's:7');
  feed.stop();
});

test('받기: 실패하면 지난 목록을 그대로 두고, 준비되지 않은 동안(끊김·홈이 뒤에 있음)은 기억해 뒀다가 받음', async () => {
  const { api, calls } = fakeApi();
  const seen = [];
  const feed = createOnlineFeed({ api, onChange: (d) => seen.push(d), wait: 5 });
  const space = { id: 1, isDefault: true, memberIds: [1] };
  feed.set({ space, spaces: [space], ready: false });
  assert.equal(calls.length, 0, '준비 전에는 받지 않음');
  feed.set({ space, spaces: [space], ready: true });
  calls[0].resolve({ members: true, users: [{ id: 1, name: '나', online: true }] });
  await tick(); await tick();
  feed.refresh();
  await wait(20);
  calls[1].reject(new Error('offline'));
  await tick(); await tick();
  assert.equal(seen.length, 1, '실패는 목록을 지우지 않음');
  feed.set({ space, spaces: [space], ready: false });
  feed.refresh(); // 끊긴 동안 다시 연결 알림
  await wait(20);
  assert.equal(calls.length, 2);
  feed.set({ space, spaces: [space], ready: true });
  assert.equal(calls.length, 3, '준비되면 받음');
  // 다시 준비돼도 바뀐 것이 없으면 받지 않음(홈 탭을 오갈 때마다 받지 않게)
  calls[2].resolve({ members: true, users: [{ id: 1, name: '나', online: true }] });
  await tick(); await tick();
  feed.set({ space, spaces: [space], ready: false });
  feed.set({ space, spaces: [space], ready: true });
  assert.equal(calls.length, 3);
  feed.stop();
});

test('받기: 옛 서버(members=1 모름)면 상관있는 접속 사건마다 잠깐 모아 다시 받음', async () => {
  const { api, calls } = fakeApi();
  const feed = createOnlineFeed({ api, wait: 5 });
  const space = { id: 1, isDefault: true, memberIds: [1, 2] };
  feed.set({ space, spaces: [space], ready: true });
  calls[0].resolve({ users: [{ id: 1, name: '나' }], total: 2 });
  await tick(); await tick();
  feed.presence(2, true);
  await wait(20);
  assert.equal(calls.length, 2);
  feed.stop();
});

test('받기: 다시 받기 한도를 다 쓴 뒤 다시 연결·새로 고침이 오면 실패 횟수를 처음부터 셈', async () => {
  // 예전: 한도를 다 쓴 뒤 refresh 로 한 번 받고, 그것도 실패하면 더는 다시 받지 않았어요(2차 검토 낮음 지적).
  const { api, calls } = fakeApi();
  const feed = createOnlineFeed({ api, wait: 5, retry: [10] });
  const spaces = [{ id: 1, isDefault: true, memberIds: [1] }];
  feed.set({ space: spaces[0], spaces, ready: true });
  calls[0].reject(new Error('500'));
  await wait(20);
  assert.equal(calls.length, 2);
  calls[1].reject(new Error('500'));
  await wait(30);
  assert.equal(calls.length, 2, '한도를 다 쓰면 멈춤');
  feed.refresh();
  await wait(20);
  assert.equal(calls.length, 3);
  calls[2].reject(new Error('500'));
  await wait(20);
  assert.equal(calls.length, 4, '새 시도 뒤 실패는 다시 첫 간격으로 다시 받음');
  feed.stop();
});

test('받기: 실패하면 점점 긴 간격으로 다시 받고(횟수 한도), 성공하거나 워크스페이스를 바꾸면 처음 간격부터', async () => {
  // 예전: 실패하면 표시만 남고 다시 받지 않아 Mac 막대가 '불러오는 중'에 멈췄어요(검토 지적 1, 재현 feedfail.mjs).
  const { api, calls } = fakeApi();
  const seen = [];
  const feed = createOnlineFeed({ api, onChange: (d) => seen.push(d), wait: 5, retry: [10, 30, 60] });
  const spaces = [{ id: 1, isDefault: true, memberIds: [1] }, { id: 7, memberIds: [1] }];
  feed.set({ space: spaces[0], spaces, ready: true });
  calls[0].reject(new Error('500'));
  await wait(5);
  assert.equal(calls.length, 1, '바로 다시 받지 않음');
  await wait(15);
  assert.equal(calls.length, 2, '첫 간격(10ms) 뒤 다시');
  calls[1].reject(new Error('500'));
  await wait(15);
  assert.equal(calls.length, 2, '둘째 간격은 더 김(30ms)');
  await wait(30);
  assert.equal(calls.length, 3);
  calls[2].reject(new Error('500'));
  await wait(80);
  assert.equal(calls.length, 4);
  calls[3].reject(new Error('500'));
  await wait(120);
  assert.equal(calls.length, 4, '간격을 다 쓰면 멈춤');
  // 다른 일(다시 연결)이 오면 다시 받고, 성공하면 다음 실패는 첫 간격부터
  feed.refresh();
  await wait(20);
  assert.equal(calls.length, 5);
  calls[4].resolve({ members: true, users: [{ id: 1, name: '나', online: true }] });
  await tick(); await tick();
  assert.equal(seen.length, 1);
  feed.refresh();
  await wait(20);
  calls[5].reject(new Error('500'));
  await wait(20);
  assert.equal(calls.length, 7, '성공 뒤 실패는 첫 간격(10ms)부터');
  // 워크스페이스를 바꾸면 걸린 다시 받기를 버리고 바로 새 워크스페이스를 받음
  calls[6].reject(new Error('500'));
  await tick();
  feed.set({ space: spaces[1], spaces, ready: true });
  assert.equal(calls.length, 8);
  assert.equal(calls[7].path, '/api/online?spaceId=7&members=1&limit=30');
  calls[7].reject(new Error('500'));
  await wait(20);
  assert.equal(calls.length, 9, '새 워크스페이스도 첫 간격부터');
  // 긴 다시 받기 간격을 기다리는 중에 다시 연결되면 짧게(wait) 받음
  feed.stop();
  const slow = fakeApi();
  const f2 = createOnlineFeed({ api: slow.api, wait: 5, retry: [10000] });
  f2.set({ space: spaces[0], spaces, ready: true });
  slow.calls[0].reject(new Error('500'));
  await tick(); await tick();
  f2.refresh();
  await wait(20);
  assert.equal(slow.calls.length, 2);
  f2.stop();
});

test('받기: 사건 여러 개를 0.5초(wait) 안에 모아 한 번만 받고, 공간 바뀜 알림은 지금 보는 범위일 때만', async () => {
  const { api, calls } = fakeApi();
  const feed = createOnlineFeed({ api, wait: 30 });
  const spaces = [{ id: 1, isDefault: true, memberIds: [1, 2] }, { id: 7, memberIds: [1, 2] }, { id: 8, memberIds: [1] }];
  feed.set({ space: spaces[1], spaces, ready: true });
  calls[0].resolve({ members: true, users: [{ id: 1, name: '나', online: true }] });
  await tick(); await tick();
  feed.refresh(); feed.spacesChanged(7); feed.refresh(); feed.spacesChanged(undefined);
  await wait(10);
  assert.equal(calls.length, 1, '모으는 동안은 받지 않음');
  await wait(40);
  assert.equal(calls.length, 2, '모아 한 번만');
  calls[1].resolve({ members: true, users: [{ id: 1, name: '나', online: true }] });
  await tick(); await tick();
  feed.spacesChanged(8); // 다른 팀 워크스페이스
  await wait(50);
  assert.equal(calls.length, 2, '지금 보지 않는 워크스페이스의 알림은 받지 않음');
  // 전체 워크스페이스: 내 워크스페이스 가운데 하나면 받고, 모르는 워크스페이스(다른 회사 관리 알림 등)는 받지 않음
  feed.set({ space: spaces[0], spaces, ready: true });
  calls[2].resolve({ members: true, users: [{ id: 1, name: '나', online: true }] });
  await tick(); await tick();
  feed.spacesChanged(99);
  await wait(50);
  assert.equal(calls.length, 3);
  feed.spacesChanged(8);
  await wait(50);
  assert.equal(calls.length, 4);
  calls[3].resolve({ members: true, users: [{ id: 1, name: '나', online: true }] });
  await tick(); await tick();
  // 새 워크스페이스에 들어가 내 워크스페이스 목록이 바뀌면(전체 보기) 다시 받음. 같은 목록이면 받지 않음
  feed.set({ space: spaces[0], spaces: [...spaces], ready: true });
  assert.equal(calls.length, 4);
  feed.set({ space: spaces[0], spaces: [...spaces, { id: 9, memberIds: [1] }], ready: true });
  assert.equal(calls.length, 5);
  feed.stop();
  assert.equal(spacesEventTouches(spaces[1], spaces, 7), true);
  assert.equal(spacesEventTouches(spaces[1], spaces, 8), false);
  assert.equal(spacesEventTouches(spaces[0], spaces, 8), true);
  assert.equal(spacesEventTouches(spaces[0], spaces, 99), false);
  assert.equal(spacesEventTouches(spaces[0], spaces, undefined), true, '옛 서버(spaceId 없음)는 늘');
});

test('받기: 옛 서버면 받은 목록에 legacy 표시(머리는 예전 접속 중 N명)', async () => {
  const { api, calls } = fakeApi();
  const seen = [];
  const feed = createOnlineFeed({ api, onChange: (d) => seen.push(d), wait: 5 });
  const space = { id: 1, isDefault: true, memberIds: [1, 2] };
  feed.set({ space, spaces: [space], ready: true });
  calls[0].resolve({ users: [{ id: 1, name: '나' }, { id: 2, name: '둘' }], total: 3 });
  await tick(); await tick();
  assert.equal(seen.at(-1).legacy, true);
  feed.refresh();
  await wait(20);
  calls[1].resolve({ members: true, users: [{ id: 1, name: '나', online: true }] });
  await tick(); await tick();
  assert.equal(seen.at(-1).legacy, false);
  feed.stop();
  const rail = src('src/components/Rail.jsx');
  assert.match(rail, /legacy \? t\('nav\.rail\.onlineHead', \{ n: count \?\? 0 \}\) : t\('nav\.rail\.onlineHeadAll'/);
  assert.match(src('../mobile/src/ui/OnlinePeople.jsx'), /feed\.legacy \? t\('nav\.rail\.onlineHead', \{ n: feed\.online \}\) : t\('nav\.rail\.onlineHeadAll'/);
  assert.match(src('src/App.jsx'), /onlineLegacy=\{spaceOnline\.legacy\}/);
});

test('Mac·폰이 같은 함수: Mac 막대 숫자·목록과 폰 접속자 수·시트·다이렉트 메시지 줄의 점이 useSpaceOnline 하나', () => {
  const app = src('src/App.jsx');
  assert.match(app, /import \{ useSpaceOnline \} from '\.\/lib\/onlineCount\.js';/);
  // 받기 전·바꾸는 중·끊김: 숫자 없음(배지 없음, 화면 읽기는 '현재 접속자')
  assert.match(app, /const onlineCount = connected \? spaceOnline\.online : null;/);
  assert.match(app, /if \(msg\.type === 'spaces\.changed'\) onlineFeed\.current\?\.spacesChanged\(msg\.spaceId\);/);
  assert.match(app, /onlinePeople=\{connected && spaceOnline\.fresh \? spaceOnline\.rows : null\}/);
  assert.match(app, /onlineFeed\.current\?\.presence\(msg\.userId, msg\.online, msg\)/);
  assert.doesNotMatch(app, /hiddenIds \|\| \[\]\)\.includes\(id\)/, '숨김을 앱이 hiddenIds 로 거르지 않음(일반 구성원에게는 늘 비어 있음)');
  const rail = src('src/components/Rail.jsx');
  // 숫자는 훅이 정한 값을 받아 씀(쪽으로 받는 서버는 받은 줄이 일부라 줄로 세지 않음): 머리의 접속 수 = 막대 배지 = count, 전체 수 = total
  assert.doesNotMatch(rail, /onlineCounts/);
  assert.match(app, /onlineCount=\{onlineCount\} onlineTotal=\{spaceOnline\.total\}/);
  assert.doesNotMatch(rail, /\/api\/online/, '목록을 따로 받지 않음(App 의 목록 하나)');
  assert.match(rail, /nav\.rail\.onlineHeadAll/);
  assert.match(rail, /u\.online \? <i className="presence" \/> : null/);
  assert.match(rail, /label=\{count == null \? t\('nav\.rail\.onlineMenu'\) : t\('nav\.rail\.online', \{ n: count \}\)\} counted badge=\{count \?\? 0\}/);
  assert.match(rail, /'room\.presence\.offline'/, 'Mac 창은 기존 오프라인 그대로');
  // 머리는 한 줄(긴 워크스페이스 이름은 말줄임): 두 줄이 되면 아래 44px 굴림 높이와 겹쳐요
  assert.match(rail, /className="menu-label rpop-head online-menu-head"/);
  assert.match(src('src/styles.css'), /\.online-menu-head \{ white-space: nowrap; min-width: 0; \}\n\.online-menu-head > span \{ min-width: 0; overflow: hidden; text-overflow: ellipsis; \}/);
  assert.match(src('src/styles.css'), /\.online-list \{ max-height: min\(calc\(60vh - 44px - var\(--h-sm\) - 8px\), 420px\); overflow-y: auto; \}/, 'Mac 창은 머리와 찾기 칸을 두고 목록만 굴림(창 60vh 안에서 겹친 스크롤 없음)');
  const phone = src('../mobile/src/ui/OnlinePeople.jsx');
  assert.match(phone, /import \{ useOnlineFind, useSpaceOnline \} from '@app\/lib\/onlineCount\.js';/);
  assert.match(phone, /nav\.rail\.onlineHeadAll/);
  assert.match(phone, /u\.online \? <span className="presence"/);
  // 폰 안에서는 프로필과 같은 '접속 안 함', 머리 단추의 화면 읽기 이름에는 접속 수까지(끊기면 이름만)
  assert.match(phone, /u\.title \|\| t\(u\.online \? 'room\.presence\.online' : 'mobile\.profile\.offline'\)/);
  assert.doesNotMatch(phone, /room\.presence\.offline/);
  assert.match(phone, /className="icon-btn online-key" aria-haspopup="dialog" aria-expanded=\{open\} aria-label=\{n == null \? t\('nav\.rail\.onlineMenu'\) : t\('nav\.rail\.online', \{ n \}\)\} onClick=/);
  assert.match(phone, /else if \(m\?\.type === 'spaces\.changed'\) spacesChanged\(m\.spaceId\);/);
  // 당겨서 새로 고치면 접속자 목록도: 눌러 보는 시험은 mobile/test/list-root
  const root = src('../mobile/src/ui/ListRoot.jsx');
  assert.match(root, /<OnlineProvider c=\{c\} part=\{people \? part : ''\} active=\{active && people\} pullRef=\{peoplePull\}>/);
  assert.match(phone, /<OnlineIds\.Provider value=\{ids\}>\{children\}<\/OnlineIds\.Provider>/);
  assert.match(src('../mobile/src/ui/Rooms.jsx'), /const online = !!useContext\(OnlineIds\)\?\.has\(props\.r\.dm\?\.userId\);/);
});

test('역할마다 목록·접속 수·전체 수·배지가 같음: 일반 구성원·회사 관리자·앱 관리자·관리자가 숨긴 본인·스스로 숨은 본인·다른 회사 관리자', async (t) => {
  const server = createRoomServer({ allowedDomain: 'example.invalid,partner.invalid', rateLimit: false, backupDir: '' });
  t.after(() => server.close());
  await new Promise((resolve) => server.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.server.address().port}`;
  const raw = async (method, path, body, token) => {
    const response = await fetch(base + path, { method, headers: { ...PROTO_HEADER, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, ...await response.json() };
  };
  const app = appClient(raw, { approve: 'grant' });
  const signup = async (email, name) => (await app('POST', '/api/signup', { email, name, password: 'fixture-password' })).user;
  const login = async (email) => (await app('POST', '/api/login', { email, password: 'fixture-password' })).token;
  const U = {};
  const T = {};
  U.root = await signup('root@example.invalid', '앱 관리자');
  T.root = await login(U.root.email);
  U.boss = await signup('boss@example.invalid', '대표');
  await app('POST', `/api/admin/users/${U.boss.id}`, { status: 'active' }, T.root);
  T.boss = await login(U.boss.email);
  for (const [k, name] of [['staff', '직원'], ['ops', '운영'], ['selfer', '조용한 사람'], ['plain', '일반']]) {
    U[k] = await signup(`${k}@example.invalid`, name);
    assert.equal((await raw('PATCH', `/api/org/users/${U[k].id}`, { status: 'active' }, T.boss)).status, 200);
    T[k] = await login(`${k}@example.invalid`);
  }
  U.partner = await signup('boss@partner.invalid', '다른 회사 대표');
  await app('POST', `/api/admin/users/${U.partner.id}`, { status: 'active' }, T.root);
  T.partner = await login(U.partner.email);
  // 팀 워크스페이스: 대표가 만들고 직원·운영·일반을 넣음
  const team = (await app('POST', '/api/spaces', { name: '운영팀' }, T.boss)).space;
  for (const k of ['staff', 'ops', 'plain']) assert.equal((await app('POST', `/api/spaces/${team.id}/members`, { userId: U[k].id }, T.boss)).status, 200);
  // 숨김: 운영은 회사 관리자가 숨기고, 조용한 사람은 스스로 숨음
  assert.equal((await raw('PATCH', `/api/org/users/${U.ops.id}/hidden`, { hidden: true }, T.boss)).status, 200);
  assert.equal((await raw('PUT', '/api/me/directory-hidden', { hidden: true }, T.selfer)).status, 200);
  // 접속: 대표·직원·운영·조용한 사람(일반·앱 관리자·다른 회사 대표는 앱을 켜지 않음)
  const socks = [];
  for (const k of ['boss', 'staff', 'ops', 'selfer']) socks.push(await openSocket(WebSocket, base, T[k]));
  t.after(() => socks.forEach((s) => s.close()));
  await wait(50);

  // 앱이 하는 계산 그대로: 받은 목록 → 줄(나 맨 위, 나는 접속 중) → 접속 수(막대 배지·폰 홈 줄) · 전체 수(목록 머리)
  const view = async (k, space) => {
    const r = await raw('GET', onlinePath(space), undefined, T[k]);
    assert.equal(r.status, 200, JSON.stringify(r));
    const rows = onlineRows(readOnline(r).people, U[k]);
    const counts = onlineCounts(rows);
    const badge = onlineCounts(onlineRows(readOnline(r).people, U[k])).online; // Mac App.jsx onlineCount·폰 OnlineKey 숫자와 같은 길
    // 쪽으로 받는 길(P5): 서버가 센 수 + 내가 그 수에 없으면 1(나는 연결돼 있으면 늘 접속 중, useSpaceOnline)이 예전 줄로 센 수와 같아요
    const p = await raw('GET', `${onlinePath(space)}&limit=30`, undefined, T[k]);
    assert.equal(p.paged, true);
    assert.equal(p.online + (p.onlineIds.includes(U[k].id) ? 0 : 1), counts.online, `${k}: 쪽 모드 접속 수`);
    assert.equal(p.total, counts.total, `${k}: 쪽 모드 전체 수`);
    return { names: rows.map((u) => u.name), onNames: rows.filter((u) => u.online).map((u) => u.name), ...counts, badge, raw: r };
  };
  const all = { id: 1, isDefault: true };
  const others = ['앱 관리자', '대표', '직원', '일반', '다른 회사 대표'];
  const expect = {
    staff: { me: '직원', names: ['직원', '대표', '다른 회사 대표', '앱 관리자', '일반'], online: ['직원', '대표'] },
    boss: { me: '대표', names: ['대표', '직원', '다른 회사 대표', '앱 관리자', '일반'], online: ['대표', '직원'] },
    root: { me: '앱 관리자', names: ['앱 관리자', '대표', '직원', '다른 회사 대표', '일반'], online: ['앱 관리자', '대표', '직원'] },
    partner: { me: '다른 회사 대표', names: ['다른 회사 대표', '대표', '직원', '앱 관리자', '일반'], online: ['다른 회사 대표', '대표', '직원'] },
    ops: { me: '운영', names: ['운영', '대표', '직원', '다른 회사 대표', '앱 관리자', '일반'], online: ['운영', '대표', '직원'] },
    selfer: { me: '조용한 사람', names: ['조용한 사람', '대표', '직원', '다른 회사 대표', '앱 관리자', '일반'], online: ['조용한 사람', '대표', '직원'] },
  };
  for (const [k, want] of Object.entries(expect)) {
    const v = await view(k, all);
    assert.deepEqual(v.names, want.names, `${k}: 목록(나 → 접속 중 → 접속 안 함, 이름순)`);
    assert.deepEqual(v.onNames, want.online, `${k}: 초록 점`);
    assert.equal(v.online, want.online.length, `${k}: 목록 머리 접속 수`);
    assert.equal(v.badge, v.online, `${k}: 배지 = 목록 머리 접속 수`);
    assert.equal(v.total, want.names.length, `${k}: 전체 수`);
    assert.ok(!v.names.includes('운영') || k === 'ops', `${k}: 관리자가 숨긴 계정은 본인 말고는 목록에 없음`);
    assert.ok(!v.names.includes('조용한 사람') || k === 'selfer', `${k}: 스스로 숨은 계정은 본인 말고는 목록에 없음`);
    assert.ok(!JSON.stringify(v.raw).includes('"hidden"') && !JSON.stringify(v.raw).includes('selfHidden'), `${k}: 숨김 표시를 싣지 않음`);
    assert.ok(others.every((n) => v.names.includes(n)));
  }
  // 팀 워크스페이스: 구성원(대표·직원·운영·일반) 가운데 숨긴 운영은 빠짐
  const staffTeam = await view('staff', team);
  assert.deepEqual(staffTeam.names, ['직원', '대표', '일반']);
  assert.equal(staffTeam.badge, 2);
  assert.equal(staffTeam.total, 3);
  const opsTeam = await view('ops', team);
  assert.deepEqual(opsTeam.names, ['운영', '대표', '직원', '일반']);
  assert.equal(opsTeam.badge, 3);
  // 방 구성원 초록 점(presence=1)은 그대로: 숨긴 계정도 번호로 들어 있음
  const dots = (await raw('GET', '/api/online?presence=1&all=1', undefined, T.staff)).users.map((u) => u.id);
  assert.ok(dots.includes(U.ops.id) && dots.includes(U.selfer.id));
  // 예전 결함 재현: memberIds ∩ 접속 표시 − hiddenIds(일반 구성원에게는 빈 목록)로 세면 숨긴 두 사람까지 셈
  const staffSpaces = (await raw('GET', '/api/spaces', undefined, T.staff)).spaces;
  const old = new Set(dots.filter((id) => staffSpaces.some((s) => (s.memberIds || []).includes(id) && !(s.hiddenIds || []).includes(id))));
  assert.equal(old.size, 4, '예전 식은 대표·직원·운영·조용한 사람');
  assert.equal((await view('staff', all)).badge, 2, '이제는 목록과 같은 2');

  // 실시간: 직원 화면의 받기에 숨긴 사람의 접속 사건이 와도 숫자가 그대로, 목록 안 사람(일반)이 오면 하나 늘어남
  const seen = [];
  const feed = createOnlineFeed({ api: (m, p) => raw(m, p, undefined, T.staff), onChange: (d) => seen.push(d), wait: 5 });
  feed.set({ space: staffSpaces.find((s) => s.isDefault), spaces: staffSpaces, ready: true });
  await wait(50);
  const badgeNow = () => onlineCounts(onlineRows(seen.at(-1).people, U.staff)).online;
  assert.equal(badgeNow(), 2);
  feed.presence(U.ops.id, true);
  feed.presence(U.selfer.id, true);
  assert.equal(badgeNow(), 2, '숨긴 계정의 접속 사건은 세지 않음');
  const plainSock = await openSocket(WebSocket, base, T.plain);
  socks.push(plainSock);
  feed.presence(U.plain.id, true);
  assert.equal(badgeNow(), 3);
  feed.stop();
});

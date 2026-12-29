// 얼굴(프로필 사진·색): 받은 사람 목록은 모두 기억해 어디서나 같은 얼굴이고, 지난 목록·지운 계정의 옛 사진은 되살아나지 않아요(2026-12-27). 폰은 mobile/test/phone-recheck-5.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadMac, mac } from './support/macScreen.mjs';

const mods = await loadMac({
  Avatar: 'src/ui.jsx#Avatar', PeoplePicker: 'src/components/PeoplePicker.jsx', UserSearch: 'src/dialogs/RoomDialogs.jsx#UserSearch', SpaceSettingsDialog: 'src/dialogs/SpaceDialogs.jsx#SpaceSettingsDialog',
  useMemberPages: 'src/lib/useRoomMembers.js#useMemberPages', useSpaceOnline: 'src/lib/onlineCount.js#useSpaceOnline',
  rememberProfiles: 'src/lib/profiles.js#rememberProfiles', forgetProfiles: 'src/lib/profiles.js#forgetProfiles', clearProfiles: 'src/lib/profiles.js#clearProfiles',
});
const root = path.resolve(import.meta.dirname, '../..');
const JPG = 'data:image/jpeg;base64,/9j/4AAQ';
const noop = () => {};
const yuna = (over = {}) => ({ id: 31, userId: 31, name: '최유나', email: 'yuna@example.com', title: '디자이너', tone: 3, photoV: 1, role: 'member', ...over });

async function world(t, api = () => ({})) {
  mods.clearProfiles();
  t.after(() => mods.clearProfiles());
  const photos = [];
  const get = async (_, p) => { if (/\/photo$/.test(p)) { photos.push(p); return { photo: JPG }; } return api(p); };
  const s = await mac(t, mods, { room: { api: get } });
  const settle = async () => { await s.settle(); await s.settle(); };
  const open = async (Component, props = {}) => { await s.open(Component, props); await settle(); };
  const face = (n = 0) => { const a = s.all('.avatar')[n]; return a && { photo: a.querySelectorAll('img').length > 0, tone: Number(/tone-(\d)/.exec(a.getAttribute('class'))?.[1]) }; };
  return { ...s, get, open, settle, photos, face, hear: async (fn) => { await s.run(fn); await settle(); } };
}

test('지난 목록은 새 얼굴을 덮지 않아요: 같은 줄이 다시 오거나, 이미 지난 번호의 사진이 와도 그대로', async (t) => {
  const s = await world(t);
  const dm = { userId: 31, name: '최유나', tone: 2, photoV: 0 }; // 방 목록이 쥐고 있는 상대(목록이 다른 까닭으로 바뀔 때마다 다시 들어와요)
  mods.rememberProfiles([dm]);
  await s.open(mods.Avatar, { id: 31, name: '최유나' });
  assert.deepEqual(s.face(), { photo: false, tone: 2 });
  await s.hear(() => mods.rememberProfiles([yuna({ tone: 5, photoV: 1 })], true)); // 올림
  await s.hear(() => mods.rememberProfiles([dm]));
  assert.deepEqual(s.face(), { photo: true, tone: 5 }, '올린 사진이 글자로 되돌아가지 않아요');
  await s.hear(() => mods.rememberProfiles([yuna({ tone: 5, photoV: 0 })], true)); // 지움
  await s.hear(() => mods.rememberProfiles([yuna({ tone: 1, photoV: 1 })])); // 지우기 전에 보낸 답이 늦게 옴
  assert.deepEqual(s.face(), { photo: false, tone: 5 }, '지운 사진이 되살아나지 않아요');
  await s.hear(() => mods.rememberProfiles([yuna({ tone: 5, photoV: 3 })])); // 다시 올림
  assert.equal(s.face().photo, true);
  await s.hear(() => mods.rememberProfiles([yuna({ tone: 5, photoV: 2 })]));
  assert.ok(!s.photos.some((p, i) => i > 1), '지난 번호의 사진을 다시 받지 않아요');
});

test('계정을 지운 사람: 방 목록에 남은 옛 상대 정보가 다시 와도 사진·색이 되살아나지 않고, 계정을 바꾸면 잊어요', async (t) => {
  const s = await world(t);
  mods.rememberProfiles([yuna()]);
  await s.open(mods.Avatar, { id: 31, name: '알 수 없음' });
  assert.equal(s.face().photo, true);
  await s.hear(() => mods.forgetProfiles([31]));
  for (const row of [yuna(), yuna({ photoV: 9 }), yuna({ photoV: 0, tone: 4 })]) await s.hear(() => mods.rememberProfiles([row]));
  assert.deepEqual(s.face(), { photo: false, tone: 31 % 6 });
  // 다른 서버·계정의 같은 번호는 다른 사람이에요
  await s.hear(() => { mods.clearProfiles(); mods.rememberProfiles([yuna()]); });
  assert.equal(s.face().photo, true);
});

test('Mac 의 사람 목록: 사진이 있는 사람은 함께 있는 채널이 없어도 사진으로 보여요', async (t) => {
  const user = { id: 1, name: '나' };
  const space = { id: 7, name: '디자인', isAdmin: true, memberIds: [1, 31], defaultStages: [] };
  const reply = (p) => (/orphan-rooms/.test(p) ? { rooms: [] } : /\/members/.test(p) ? { members: [yuna()], space, hasMore: false } : p.startsWith('/api/online') ? { members: true, paged: true, users: [yuna({ online: true })], onlineIds: [31], total: 1, hasMore: false } : { users: [yuna()], members: [] });
  const Pages = () => { mods.useMemberPages(7, true, (p) => globalThis.window.room.api('GET', p)); return ids(); };
  const Online = () => { mods.useSpaceOnline({ api: globalThis.window.room.api, space, spaces: SPACES, ready: true, me: null, account: 1 }); return ids(); };
  const SPACES = [space];
  let make;
  const ids = () => make(mods.Avatar, { id: 31, name: '최유나' });
  for (const [name, Component, props] of [
    ['사람 고르기', mods.PeoplePicker, { user, spaceId: 7, onOpen: noop, onPick: noop, onToggle: noop }],
    ['사람 찾기', mods.UserSearch, { spaceId: 7, onPick: noop }],
    ['워크스페이스 구성원', mods.SpaceSettingsDialog, { space, user, online: new Set(), onClose: noop, onToast: noop }],
    ['큰 채널의 구성원 칸', Pages, {}], ['접속 중인 사람', Online, {}],
  ]) await t.test(name, async (t) => {
    const s = await world(t, reply);
    make = s.h;
    await s.open(Component, props);
    await new Promise((r) => setTimeout(r, 260)); // 찾기는 적기를 멈춘 뒤에 물어요
    await s.settle();
    const faces = s.all('.avatar').filter((a) => a.textContent === '최' || a.querySelectorAll('img').length);
    assert.ok(faces.length, s.text());
    assert.ok(faces.every((a) => a.querySelectorAll('img').length), '글자 얼굴');
  });
});

// 새로 생기는 사람 목록도 빠지지 않게: 사람 목록을 주는 주소를 부르는 자리는 모두 keepPeople 을 거쳐요
const PEOPLE = /api\(\s*'GET',\s*(?:source[ (]|[`'](?:\/api\/(?:users\?|admin\/users|org['`]|online(?!\?[^'`]*presence=1))|\/api\/spaces\/\$\{[^}]+\}\/(?:members|candidates)|\/api\/rooms\/\$\{[^}]+\}(?:\/members|\?limit=1[&`]|[`'])))|request\(`\/api\/rooms\/\$\{roomId\}\/members|latest\.current\(memberPagePath/g;
// 얼굴을 그리지 않는 읽기(수만 세거나 번호만 봄). 자리: 까닭
const NO_FACE = [
  ['app/src/dialogs/Settings.jsx', "api('GET', '/api/admin/users').then((r) => { setCompanies("], // 회사별 사람 수
  ['mobile/src/ui/Me.jsx', "api('GET', '/api/admin/users').then((r) => setSignups("], // 승인을 기다리는 사람 수
  ['mobile/src/ui/Me.jsx', "api('GET', '/api/org'), appAdmin"], // 내 회사: 이름·설정·사람 수
  ['mobile/src/ui/Me.jsx', "api('GET', '/api/admin/users') : null"], // 회사별 사람 수
  ['app/src/components/SvcConnect.jsx', "api('GET', '/api/org')"], // 부탁할 회사 관리자의 번호
  ['app/src/lib/roomRoster.js', 'request(`/api/rooms/'], // useRoomMembers.js 가 keepPeople 을 끼워 넘김
  ['app/src/dialogs/RoomDialogs.jsx', "api('GET', `/api/rooms/${snap.room.id}/members?ids="], // 이미 들어온 사람의 번호
  ['mobile/src/ui/RoomInvite.jsx', "api('GET', `/api/rooms/${roomId}/members?ids="], // 이미 들어온 사람의 번호
  ['mobile/src/ui/PeoplePick.jsx', "api('GET', `/api/online${spaceId"], // 접속 중인 사람의 번호
  ['mobile/src/ui/RoomScreen.jsx', "api('GET', `/api/rooms/${roomId}?limit=1&members=lite`);"], // 화면이 members 를 모두 기억함
  ['mobile/src/ui/roomDraft.js', "api('GET', `/api/rooms/${about.roomId}?limit=1`)"], // 봇을 부를 권한
  ['mobile/src/ui/workspaceDecision.js', "api('GET', `/api/rooms/${roomId}`)"], // 받을 사람이 아직 있는지
];
test('사람 목록을 받는 자리는 모두 얼굴을 기억해요(Mac·폰)', () => {
  const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(path.join(dir, d.name)) : /\.jsx?$/.test(d.name) ? [path.join(dir, d.name)] : []));
  let seen = 0;
  const bad = [];
  for (const file of [...files(path.join(root, 'app/src')), ...files(path.join(root, 'mobile/src'))]) {
    const code = fs.readFileSync(file, 'utf8').replace(/^\s*(\/\/|\*).*$/gm, '');
    for (const m of code.matchAll(PEOPLE)) {
      seen += 1;
      const rel = path.relative(root, file);
      const near = code.slice(Math.max(0, m.index - 60), m.index + 260);
      if (/^api\('GET', `\/api\/rooms\/\$\{[^}]+\}[`?]/.test(m[0]) && !/[.{] ?members\b/.test(near)) continue; // 채널 답에서 방 정보만 읽음
      if (!/keepPeople/.test(near) && !NO_FACE.some(([f, text]) => f === rel && code.startsWith(text, m.index))) bad.push(`${rel}: ${code.slice(m.index, m.index + 90).split('\n')[0]}`);
    }
  }
  assert.ok(seen >= 20, `본 자리 ${seen}`);
  assert.deepEqual(bad, [], '\n받은 답을 keepPeople(lib/profiles.js)에 넣어 주세요');
  // Mac 이 방을 여는 두 자리(주소에 읽을 쪽이 붙어 위에서 못 봄): 밀려나 버릴 답은 적지 않게, 쓰기로 한 뒤에 적어요
  const app = fs.readFileSync(path.join(root, 'app/src/App.jsx'), 'utf8');
  assert.match(app, /const showRoom = useCallback\(\(id, \{ s, [^)]*\) => \{\n\s*keepPeople\(s\);/);
  assert.match(app, /currentRef\.current === id\) return;\n\s*keepPeople\(s\);/); // 분할한 화면의 다른 칸
});

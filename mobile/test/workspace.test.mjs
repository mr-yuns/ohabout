// 폰의 워크스페이스 선택: 대화 탭 필터(그룹·DM 규칙), 기억·되돌리기, 전환기 표시, 사람 고르기에 넘기는 워크스페이스 번호
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ko } from './support/dict.mjs';

const here = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const noop = () => {};
const withServer = async (fn) => {
  const server = await createServer({ root: here, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
  try { await fn(server); } finally { await server.close(); }
};

const home = { id: 1, name: '회사', isDefault: true, memberIds: [1, 2, 3] };
const teamA = { id: 2, name: '가온', memberIds: [1, 2] };
const teamB = { id: 3, name: '나래', memberIds: [1, 3] };
const spaces = [teamB, home, teamA];
const rooms = [
  { id: 10, title: '전체-공지', joined: true, spaceId: 1, unread: 1 },
  { id: 11, title: '가온-개발', joined: true, spaceId: 2, unread: 4 },
  { id: 12, title: '나래-기획', joined: true, spaceId: 3, unread: 2 },
  { id: 13, title: '다은', joined: true, dm: { userId: 2 }, unread: 5 },
  { id: 14, title: '라온', joined: true, dm: { userId: 3 }, unread: 0 },
  { id: 15, title: '가온-조용', joined: true, spaceId: 2, unread: 9, muted: true },
];
const prefsStore = () => { const m = new Map(); return { get: (k) => m.get(k) ?? null, set: (k, v) => { if (v) m.set(k, v); else m.delete(k); }, m }; };

test('필터: 전체 워크스페이스는 모두, 팀 워크스페이스는 그 공간의 그룹 대화와 상대가 구성원인 DM 만', async () => {
  await withServer(async (server) => {
    const { roomsInSpace } = await server.ssrLoadModule('/src/ui/workspace.js');
    const ids = (sp) => roomsInSpace(rooms, sp).map((r) => r.id);
    assert.deepEqual(ids(home), [10, 11, 12, 13, 14, 15]);
    assert.deepEqual(ids(null), [10, 11, 12, 13, 14, 15], '선택 전(목록을 못 받음)에는 거르지 않음');
    assert.deepEqual(ids(teamA), [11, 13, 15], '가온: 그룹 11·15, DM 은 상대(2)가 구성원인 13 만');
    assert.deepEqual(ids(teamB), [12, 14], '나래: 그룹 12, DM 은 상대(3)가 구성원인 14 만');
  });
});

test('워크스페이스별 안 읽은 수: 그 공간에 보이는 가입한 방의 합, 알림 끈 방은 뺌', async () => {
  await withServer(async (server) => {
    const { spaceUnread } = await server.ssrLoadModule('/src/ui/workspace.js');
    assert.equal(spaceUnread(rooms, teamA), 4 + 5);
    assert.equal(spaceUnread(rooms, teamB), 2);
    assert.equal(spaceUnread(rooms, home), 1 + 4 + 2 + 5);
    assert.equal(spaceUnread([{ id: 1, joined: true, archived: true, spaceId: 2, unread: 3 }], teamA), 0, '보관한 방은 세지 않음');
  });
});

test('기억·되돌리기: 계정마다 따로 기억하고, 없어진 워크스페이스·잘못된 값은 전체 워크스페이스로', async () => {
  await withServer(async (server) => {
    const { readSpaceSel, writeSpaceSel, resolveSpace } = await server.ssrLoadModule('/src/ui/workspace.js');
    const prefs = prefsStore();
    assert.equal(readSpaceSel(prefs, 7), null);
    writeSpaceSel(prefs, 7, 2);
    assert.equal(readSpaceSel(prefs, 7), 2);
    assert.equal(readSpaceSel(prefs, 8), null, '다른 계정에는 영향 없음');
    assert.ok(prefs.m.has('spaceSel:7'));
    prefs.set('spaceSel:9', 'abc');
    assert.equal(readSpaceSel(prefs, 9), null, '잘못된 값');
    assert.equal(resolveSpace(spaces, 2).id, 2);
    assert.equal(resolveSpace(spaces, 99).id, 1, '나갔거나 지워진 워크스페이스는 전체 워크스페이스로');
    assert.equal(resolveSpace(spaces, null).id, 1);
    assert.equal(resolveSpace([], 2), null, '목록을 받기 전에는 정하지 않음');
    writeSpaceSel(prefs, 7, null);
    assert.equal(readSpaceSel(prefs, 7), null, '전체 워크스페이스로 돌아가면 기억을 지움');
    writeSpaceSel(prefs, null, 2);
  });
});

test('시트 순서와 이름: 전체 워크스페이스가 먼저, 나머지는 이름순', async () => {
  await withServer(async (server) => {
    const { orderSpaces, spaceLabel, showSwitcher, pickerSpaceId } = await server.ssrLoadModule('/src/ui/workspace.js');
    assert.deepEqual(orderSpaces(spaces).map((s) => s.id), [1, 2, 3]);
    assert.equal(spaceLabel(home), '전체 워크스페이스');
    assert.equal(spaceLabel(teamA), '가온');
    assert.equal(showSwitcher([home]), false);
    assert.equal(showSwitcher(spaces), true);
    assert.equal(pickerSpaceId(teamA, spaces), 2, '고른 워크스페이스');
    assert.equal(pickerSpaceId(home, spaces), 1, '전체 워크스페이스는 기본 공간');
    assert.equal(pickerSpaceId(null, spaces), 1);
    assert.equal(pickerSpaceId(null, []), null);
  });
});

test('시트 트리: 부모가 응답에 없거나 순환이어도 자식을 숨기지 않음', async () => {
  await withServer(async (server) => {
    const { orderSpaces } = await server.ssrLoadModule('/src/ui/workspace.js');
    const ordered = orderSpaces([
      { id: 1, name: '전체', isDefault: true },
      { id: 4, name: '프로젝트', parentId: 999 },
      { id: 5, name: '하위', parentId: 4 },
      { id: 6, name: '순환 A', parentId: 7 },
      { id: 7, name: '순환 B', parentId: 6 },
      { id: 5, name: '중복 하위', parentId: 4 },
    ]);
    assert.deepEqual(ordered.map((space) => space.id), [1, 4, 5, 6, 7]);
    assert.deepEqual(ordered.map((space) => space.treeDepth), [0, 0, 1, 0, 1]);
  });
});

const base = (over = {}) => ({
  room: { on: noop, off: noop, api: async () => ({}), view: noop }, user: { id: 1, name: '나' }, org: null, spaces, rooms,
  listState: { loading: false, problem: '' }, shared: { favoritePeople: [], chatGroups: [] }, groupSel: { channel: '전체', dm: '전체' }, setGroupSel: noop, setSpace: noop,
  conn: { status: 'connected' }, toast: noop, go: noop, back: noop, openRoom: noop, refreshAll: async () => {}, ...over,
});

test('채널 탭·DM 탭: 워크스페이스가 둘 이상이면 전환기, 하나면 없음 · 고른 워크스페이스의 그 종류 방만 · 칩 개수도 그 안에서', async () => {
  await withServer(async (server) => {
    const { default: Chats } = await server.ssrLoadModule('/src/ui/Chats.jsx');
    const draw = (c, kind = 'channel') => renderToStaticMarkup(React.createElement(Chats, { c, kind, rooms: c.rooms, loading: false, problem: '', problemCode: '', conn: c.conn, onOpen: noop, onRefresh: noop }));
    const all = draw(base({ space: home }));
    assert.match(all, /워크스페이스 바꾸기/, '워크스페이스가 여럿이면 채널·DM 탭에도 홈과 같은 전환기(U-111)');
    assert.match(all, /전체-공지/);
    assert.match(all, /나래-기획/);
    const a = draw(base({ space: teamA }));
    assert.match(a, /가온-개발/);
    assert.doesNotMatch(a, /전체-공지|나래-기획|라온|다은/, '채널 탭에는 다이렉트 메시지가 없음');
    // '안 읽음' 칩 개수는 고른 워크스페이스·그 탭의 종류 안에서만 셉니다(가온-개발·가온-조용)
    assert.match(a, /<span class="chat-chip-name">안 읽음<\/span><span class="chat-chip-count">2<\/span>/, '안 읽음 개수는 걸러진 목록');
    const aDm = draw(base({ space: teamA }), 'dm');
    assert.match(aDm, /다은/, '상대가 구성원인 DM');
    assert.doesNotMatch(aDm, /가온-개발|라온/);
    assert.match(aDm, /<span class="chat-chip-name">안 읽음<\/span><span class="chat-chip-count">1<\/span>/);
    const one = draw(base({ spaces: [home], space: home }));
    assert.match(one, /전체-공지/);
    assert.doesNotMatch(one, /워크스페이스 바꾸기/, '워크스페이스가 하나면 전환기 없음');
    const none = draw(base({ space: { id: 9, name: '빈 공간', memberIds: [] }, spaces: [home, { id: 9, name: '빈 공간', memberIds: [] }] }));
    assert.match(none, /이 워크스페이스에는 아직 채널이 없어요/);
    assert.match(none, /새 채널<\/button>/);
    const noneDm = draw(base({ space: { id: 9, name: '빈 공간', memberIds: [] }, spaces: [home, { id: 9, name: '빈 공간', memberIds: [] }] }), 'dm');
    assert.match(noneDm, /이 워크스페이스에는 아직 다이렉트 메시지가 없어요/);
    assert.match(noneDm, /새 다이렉트 메시지<\/button>/);
  });
});

test('전환기 시트: 전체 워크스페이스가 먼저, 지금 것에 체크, 워크스페이스별 안 읽은 수', async () => {
  await withServer(async (server) => {
    const { SpaceSwitch } = await server.ssrLoadModule('/src/ui/Workspace.jsx');
    // 시트는 열어야 그려지므로 열린 상태를 흉내 내지 않고, 닫힌 단추의 이름만 확인합니다(시트 내용은 아래 소스 확인).
    const html = renderToStaticMarkup(React.createElement(SpaceSwitch, { spaces, space: teamA, rooms, onSelect: noop }));
    assert.match(html, /가온/);
    assert.match(html, /aria-expanded="false"/);
    const src = read('src/ui/Workspace.jsx');
    assert.match(src, /orderSpaces\(spaces\)\.map/);
    assert.match(src, /spaceUnread\(rooms, s\)/);
    assert.match(src, /aria-checked=\{on\}/);
  });
});

test('회사 관리자는 공간 하나여도 전환기에 들어가 새 공간을 만들고, 직원·앱 관리자는 만들기 권한이 없음', () => {
  const workspace = read('src/ui/Workspace.jsx');
  const home = read('src/ui/Home.jsx');
  assert.match(home, /const canCreate = !!c\.org\?\.me\?\.orgAdmin;\n\s+if \(!\(showSwitcher\(c\.spaces\) \|\| canCreate\) \|\| !c\.space\) return null;/);
  assert.match(home, /canCreate=\{canCreate\}/);
  assert.match(workspace, /canCreate = false/);
  assert.match(workspace, /parentOptions = \(spaces \|\| \[\]\)\.filter\(\(item\) => !item\.isDefault && item\.canManage\)/);
  assert.match(workspace, /project: !!parent && project/);
  assert.match(workspace, /nav\.space\.create/);
  assert.equal(ko('nav.space.create'), '새 워크스페이스');
  assert.match(ko('mobile.workspace.members'), /초기 구성원/);
  assert.match(workspace, /mobile\.workspace\.members/);
  assert.match(workspace, /\/api\/spaces\/\$\{created\.id\}\/members/);
});

test('사람 고르기: DM 은 고른 워크스페이스 번호(전체면 기본 공간), 그룹 만들기의 처음 워크스페이스도 같음', () => {
  const src = read('src/ui/PeoplePick.jsx');
  assert.match(src, /usePeople\(room, pickerSpaceId\(c\.space, c\.spaces\), query\)/);
  assert.match(src, /useState\(pickerSpaceId\(c\.space, spaces\)\)/);
  const app = read('src/ui/MobileApp.jsx');
  assert.match(app, /groupSel, setGroupSel, recent, space, setSpace/);
  assert.match(app, /readSpaceSel\(room\.prefs, user\?\.id\)/);
});

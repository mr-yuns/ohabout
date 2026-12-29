// 채널 정보의 파일·링크: 이 Mac 에 받아 둔 메시지에서 모으기(electron/roomShelf.mjs), 화면 목록 나누기·거르기(src/lib/roomShelf.js),
// 아직 풀지 않은 메시지의 첨부를 목록에서 열기(content.fileHints).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import * as e2ee from '../electron/e2ee.mjs';
import { KeyVault } from '../electron/keys.mjs';
import { Content } from '../electron/content.mjs';
import { ChatStore } from '../electron/chatStore.mjs';
import { shelf } from '../electron/roomShelf.mjs';
import { SearchIndex } from '../electron/searchIndex.mjs';
import { linkLabel, shelfLists, shelfLost } from '../src/lib/roomShelf.js';
import { hearGone, NOTHING } from '../src/lib/shotPages.js';
import { roomActions } from '../src/lib/roomActions.js';

const entry = (id, extra = {}) => ({ id, threadId: 0, authorName: '윤시험', authorIsAi: false, createdAt: `2026-11-17T0${id % 10}:00:00Z`, ...extra });

test('모으기: 첨부와 본문·제목의 링크가 든 메시지만 새 것부터, 보관소에 없는 메시지는 건너뜀', () => {
  const content = {
    1: { text: '기획서 올립니다', files: [{ id: 'f1', name: '기획서.pdf', mime: 'application/pdf', size: 2048, key: 'k' }] },
    2: { text: '링크 없는 메시지' },
    3: { title: '판정 요청 https://jira.test/browse/EK-1', text: '확인 부탁 https://a.test/x, https://a.test/x' },
    4: { text: '화면 https://b.test/y', files: [{ id: 'f2', name: '화면.png', mime: 'image/png', size: 10 }] },
  };
  const { rows, owners } = shelf([entry(4), entry(1), entry(2), entry(3), entry(5)], (id) => content[id] || null);
  assert.deepEqual(rows.map((r) => r.id), [4, 3, 1]);
  assert.deepEqual(rows[0].files, [{ id: 'f2', name: '화면.png', mime: 'image/png', size: 10, image: true }]);
  // 문장부호를 떼고 같은 주소를 하나로 묶는 것은 화면 목록(shelfLists)이 합니다. 여기서는 글자 그대로의 후보만 넘깁니다.
  assert.deepEqual(rows[1].links, ['https://jira.test/browse/EK-1', 'https://a.test/x,', 'https://a.test/x']);
  assert.equal(rows[2].files[0].key, undefined, '파일 열쇠는 화면으로 넘기지 않음');
  assert.deepEqual([...owners], [['f1', 1], ['f2', 4]]);
});

test('모으기: 뒤의 메시지가 앞 메시지의 파일 번호를 또 적으면 처음 붙은 것만 쓰고, 상한을 넘으면 새 것부터 자름', () => {
  const content = { 1: { files: [{ id: 'f1', name: '원본.txt' }] }, 2: { files: [{ id: 'f1', name: '가짜.txt' }, { id: '../x', name: '이상한 번호' }] } };
  const { rows, owners } = shelf([entry(1), entry(2)], (id) => content[id]);
  assert.deepEqual(rows.map((r) => r.id), [1]);
  assert.equal(owners.get('f1'), 1);
  const many = Array.from({ length: 5 }, (_, i) => entry(i + 1));
  assert.deepEqual(shelf(many, () => ({ text: 'https://c.test' }), 3).rows.map((r) => r.id), [5, 4, 3]);
});

test('모으기: 서버가 그 글에 붙었다고 알려 준 첨부(색인의 files)만 보이고, 남의 파일 번호를 다른 이름으로 적어 넣은 것은 빠짐', async () => {
  const fakeSafe = { isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'keychain', encryptString: (t) => Buffer.from(t), decryptString: (b) => b.toString() };
  const index = new SearchIndex({ dir: mkdtempSync(join(tmpdir(), 'ohabout-shelf-idx-')), safeStorage: fakeSafe });
  await index.open('http://a', 1);
  index.setRooms([{ id: 7, spaceId: 1, title: '발송 이력' }]);
  const row = (id, files) => ({ id, roomId: 7, kind: 'chat', authorId: 2, authorName: '김개발', createdAt: '2026-11-17T00:00:00Z', body: `메시지 ${id}`, meta: files ? { files } : {} });
  // 9번 글: 서버가 붙었다고 한 f9 만 열쇠를 받음(#rememberFiles). 원래 f1 이 붙은 1번 글은 색인에서 잘려 없음.
  index.put([row(9, [{ id: 'f9', name: '진짜.txt' }])]);
  assert.deepEqual(index.entries(7).map((e) => e.files), [['f9']]);
  const stored = { 9: { text: '메시지 9', files: [{ id: 'f9', name: '진짜.txt' }, { id: 'f1', name: '급여명세서.pdf' }] } };
  const { rows, owners } = shelf(index.entries(7), (id) => stored[id]);
  assert.deepEqual(rows[0].files.map((f) => f.name), ['진짜.txt']);
  assert.deepEqual([...owners.keys()], ['f9']);
  // 예전 색인 항목(files 없음)은 보관소의 첨부를 그대로 씀(그 글을 다시 열면 files 가 채워짐)
  assert.deepEqual(shelf([entry(9)], (id) => stored[id]).rows[0].files.map((f) => f.name), ['진짜.txt', '급여명세서.pdf']);
  index.put([row(9, [{ id: 'f9', name: '진짜.txt' }])]); // 같은 글이면 다시 적지 않음
  assert.equal(index.entries(7).length, 1);
  assert.deepEqual(index.entries(8), []); // 참여하지 않은 채널
});

test('화면 목록: 링크는 문장부호·조사를 떼고 같은 주소는 가장 최근 하나, Jira·GitLab 주소는 종류 이름으로', () => {
  const rows = [
    { id: 9, threadId: 5, authorName: '김개발', createdAt: '2026-11-17T09:00:00Z', files: [{ id: 'f9', name: '로그.txt', size: 5 }], links: ['https://jira.test/browse/EK-12를', 'https://a.test/x,'] },
    { id: 3, threadId: null, authorName: '윤시험', createdAt: '2026-11-16T09:00:00Z', files: [], links: ['https://a.test/x', 'https://git.test/g/p/-/merge_requests/7'] },
  ];
  const { files, links } = shelfLists(rows);
  assert.deepEqual(files.map((f) => [f.name, f.msg.id, f.msg.threadId]), [['로그.txt', 9, 5]]);
  assert.deepEqual(links.map((l) => [l.url, l.label, l.msg.id]), [
    ['https://jira.test/browse/EK-12', 'Jira 티켓 EK-12', 9],
    ['https://a.test/x', 'a.test/x', 9],
    ['https://git.test/g/p/-/merge_requests/7', 'GitLab MR !7', 3],
  ]);
  // 검색: 파일 이름·주소·종류 이름·보낸 사람(대소문자 구분 없음)
  assert.deepEqual(shelfLists(rows, 'ek-12').links.map((l) => l.url), ['https://jira.test/browse/EK-12']);
  assert.deepEqual(shelfLists(rows, '윤시험').links.map((l) => l.msg.id), [3]);
  assert.deepEqual(shelfLists(rows, '로그').files.length, 1);
  assert.equal(shelfLists([{ ...rows[0], authorIsAi: true }], '김개발님의 봇').files[0].msg.authorName, '김개발님의 봇');
  assert.equal(shelfLists([{ ...rows[0], authorIsAi: true }], '김개발').files.length, 1, '사람 이름으로도 찾음');
  assert.equal(linkLabel('https://wiki.test/%ED%95%9C%EA%B8%80/'), 'wiki.test/한글');
  // 본문의 `코드`·**굵게**·~~취소선~~ 안에 쓴 주소는 끝의 표시 글자를 뗌
  const marked = shelfLists([{ id: 1, authorName: 'a', files: [], links: ['https://a.test/x`', 'https://b.test/y**', 'https://c.test/z~~.'] }]).links.map((l) => l.url);
  assert.deepEqual(marked, ['https://a.test/x', 'https://b.test/y', 'https://c.test/z']);
});

test('목록에서 열기: 이번 실행에서 풀지 않은 메시지의 첨부도 그 메시지를 서버에서 다시 받아 열쇠를 얻고 엶', async () => {
  const fakeSafe = { isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'keychain', encryptString: (t) => Buffer.from(t), decryptString: (b) => b.toString() };
  const store = new ChatStore({ dir: mkdtempSync(join(tmpdir(), 'ohabout-shelf-')), safeStorage: fakeSafe, flushMs: 5 });
  await store.open('http://room.test', 1);
  const pair = e2ee.generateKeyPair();
  const vault = new KeyVault({ api: async () => { throw new Error('서버 없음'); } });
  vault.open({ userId: 1, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() });
  vault.roomKeys.set(7, new Map([[1, e2ee.newKey()]]));
  vault.rooms.set(7, { version: 1, stale: false, spaceId: 1, visibility: 'private', joined: true });
  const server = new Map();
  let row = null;
  const asked = [];
  const content = new Content({
    vault, store,
    api: async (method, path) => { asked.push(`${method} ${path}`); return path === '/api/rooms/7/messages/9' ? { message: row } : { members: [] }; },
    upload: async (path, bytes) => { server.set('f1', Buffer.from(bytes)); return { file: { id: 'f1' } }; },
    download: async () => ({ bytes: server.get('f1'), messageId: null }),
  });
  await content.uploadFile(7, Buffer.from('회의록 본문'), { name: '회의록.txt', mime: 'text/plain' });
  const sent = await content.seal('POST', '/api/rooms/7/messages', { body: '회의록입니다', files: ['f1'] });
  row = { id: 9, roomId: 7, kind: 'chat', authorId: 1, keyVersion: 1, body: sent.body, meta: { files: [{ id: 'f1', size: 0 }] } };
  content.openMessage(row);
  await content.keeping;
  content.forget(); // 앱을 다시 켬: 파일 열쇠가 메모리에 없음
  await assert.rejects(content.downloadFile(7, 'f1'), (e) => e.code === 'key_waiting');
  const { owners } = shelf([entry(9)], (id) => store.get(7, id));
  // 다른 채널(8)에서 모은 힌트는 이 채널(7)의 첨부를 열 때 쓰지 않고, 이 채널의 힌트를 덮지도 않음
  content.fileHints(8, owners);
  await assert.rejects(content.downloadFile(7, 'f1'), (e) => e.code === 'key_waiting');
  assert.ok(!asked.includes('GET /api/rooms/7/messages/9'));
  content.fileHints(7, owners);
  content.fileHints(8, new Map([['f1', 3]]));
  assert.equal((await content.downloadFile(7, 'f1')).bytes.toString(), '회의록 본문');
  assert.ok(asked.includes('GET /api/rooms/7/messages/9'));
});

test('연결: 채널 정보에 파일·링크 구역(채널 메뉴에는 없음), 메인의 room:shelf 통로', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  assert.match(read('../src/components/InfoPanel.jsx'), /<ShelfSection room=\{room\}/);
  assert.ok(!roomActions({ id: 4, joined: true, memberCount: 2 }, { id: 1 }, { surface: 'header' }).some((x) => x.id === 'files'));
  assert.match(read('../electron/main.mjs'), /handle\('room:shelf', \(rawRoom\) => \{\s*const roomId = roomNo\(rawRoom\);\s*const \{ rows, more, owners \} = shelf\(search\.entries\(roomId\)/);
  assert.match(read('../electron/preload.cjs'), /roomShelf: \(roomId\) => call\('room:shelf', roomId\)/);
});

test('크게 보던 사진: 상한 밖으로 밀려난 것은 지워진 것이 아니고, 지움·차단 소식을 들으면 치움', () => {
  const pic = (id) => ({ files: [{ id: `p${id}`, name: `${id}.png`, mime: 'image/png' }] });
  const ids = (n) => Array.from({ length: n }, (_, i) => entry(i + 1, { authorId: 2 }));
  const seen = { m: shelfLists(shelf(ids(3), pic, 3).rows).files.at(-1).msg, f: { id: 'p1' } };
  assert.equal(seen.m.id, 1);
  const full = shelf(ids(3), pic, 3);
  assert.equal(full.more, false);
  assert.equal(shelfLost(seen, full, NOTHING), false);
  const pushed = shelf(ids(4), pic, 3);
  assert.equal(pushed.more, true);
  assert.equal(shelfLost(seen, pushed, NOTHING), false, '밀려남');
  assert.equal(shelfLost(seen, null, NOTHING), false, '아직 모으지 않음');
  assert.equal(shelfLost(seen, shelf(ids(3).slice(1), pic, 3), NOTHING), true, '넘치지 않는데 없으면 지워진 것');
  assert.equal(shelfLost(seen, shelf(ids(5).filter((e) => e.id !== 3), (id) => pic(id), 3), NOTHING), false);
  assert.equal(shelfLost({ m: { id: 4 }, f: { id: 'p4' } }, shelf(ids(6).filter((e) => e.id !== 4), pic, 3), NOTHING), true, '남은 줄 사이에서 빠짐');
  const at = { roomId: 7, userId: 1, dm: false };
  const event = (id, roomId = 7) => ({ type: 'event', roomId, event: 'message.updated', data: { id, deleted: true } });
  assert.equal(shelfLost(seen, pushed, hearGone(NOTHING, event(1), at)), true);
  assert.equal(shelfLost(seen, pushed, hearGone(NOTHING, event(1, 8), at)), false);
  const blocked = hearGone(NOTHING, { type: 'blocks.changed', userId: 1, blockedUserIds: [2] }, at);
  assert.equal(shelfLost(seen, pushed, blocked), true);
  assert.equal(shelfLost(seen, pushed, hearGone(blocked, { type: 'blocks.changed', userId: 1, blockedUserIds: [] }, at)), false);
  assert.equal(shelfLost(seen, pushed, hearGone(NOTHING, { type: 'account.cache.removed', authors: [2] }, at)), true);
});

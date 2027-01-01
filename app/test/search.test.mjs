// 종단간 암호화 3단계: 이 Mac 에서 글 찾기(searchIndex.mjs)와 지난 글 채우기(searchFill.mjs)의 시험.
// 앞쪽은 색인만 따로(서버 없이), 뒤쪽은 실제 방 서버(메모리 DB)에 앱의 내용 계층을 붙여 봅니다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { createRoomServer } from '../../server/src/server.js';
import * as e2ee from '../electron/e2ee.mjs';
import * as account from '../electron/account.mjs';
import { KeyVault } from '../electron/keys.mjs';
import { Content } from '../electron/content.mjs';
import { ROOM_PROTO } from '../electron/connection.mjs';
import { STORED } from '../core/content.mjs';
import { sharedText } from '../core/l10n.mjs';
import { hidePeople } from '../core/people.mjs';
import { SearchIndex, rootLine, searchText } from '../electron/searchIndex.mjs';
import { SearchFill } from '../electron/searchFill.mjs';
import { findQueryMatch, matchesQuery, queryMatcher } from '../electron/choseong.mjs';
import { heldTimers } from './support/heldTimers.mjs';
import { until } from './support/until.mjs';

const N = { N: e2ee.KDF_MIN_N, minN: e2ee.KDF_MIN_N };
const tmp = () => mkdtempSync(join(tmpdir(), 'ohabout-search-'));
// Electron safeStorage 를 흉내 냅니다(키체인 열쇠 대신 고정 열쇠로 XOR. 잠근 값에 원문이 그대로 남지 않는 것만 같습니다).
function fakeSafeStorage({ available = true } = {}) {
  const mask = (buf) => Buffer.from(buf).map((b, i) => b ^ (0x5a + (i % 7)));
  return { isEncryptionAvailable: () => available, encryptString: (text) => mask(Buffer.from(text, 'utf8')), decryptString: (buf) => mask(buf).toString('utf8') };
}
// 폴더 안의 모든 파일 내용
function diskBytes(dir) {
  const out = [];
  const walk = (path) => {
    for (const name of existsSync(path) ? readdirSync(path) : []) {
      const full = join(path, name);
      if (statSync(full).isDirectory()) walk(full);
      else out.push(readFileSync(full));
    }
  };
  walk(dir);
  return Buffer.concat(out);
}
const filesIn = (dir) => {
  const out = [];
  const walk = (path) => { for (const name of existsSync(path) ? readdirSync(path) : []) { const full = join(path, name); if (statSync(full).isDirectory()) walk(full); else out.push(full); } };
  walk(dir);
  return out;
};
const msg = (id, body, more = {}) => ({ id, roomId: 1, kind: 'chat', threadId: null, authorName: '가온', authorIsAi: false, createdAt: `2026-11-12T00:00:${String(id % 60).padStart(2, '0')}.000Z`, body, meta: {}, ...more });
const bodies = (hits) => hits.map((h) => h.id);

test('초성 검색: 한글 초성과 영문·숫자를 이어서 찾음', () => {
  assert.equal(matchesQuery('구축 계획', 'ㄱㅊ'), true);
  assert.equal(matchesQuery('구축 API v2', 'ㄱㅊ api'), true);
  assert.equal(matchesQuery('기초 계획', 'ㄱㅊ'), true);
  assert.equal(matchesQuery('구축 계획', 'ㄱㅂ'), false);
  assert.deepEqual(findQueryMatch('구축 API v2', 'ㄱㅊ api'), { start: 0, end: 6 });
  assert.deepEqual(findQueryMatch('주문 방', '주'), { start: 0, end: 1 });
  assert.deepEqual(findQueryMatch('ㄱㅊ 테스트', 'ㄱㅊ'), { start: 0, end: 2 });
});

// ---------- 색인만

test('작성자 삭제 뒤 검색 색인을 다시 열어도 그 사람의 검색 내용만 사라진다', async (t) => {
  const dir = tmp();
  const index = new SearchIndex({ dir, safeStorage: fakeSafeStorage() });
  t.after(() => { index.close(); rmSync(dir, { recursive: true, force: true }); });
  await index.open('http://a', 7);
  index.setRooms([{ id: 1, spaceId: 10, title: '같이 쓰던 방' }]);
  index.put([msg(1, '지울표제 '.repeat(240), { authorId: 2 }), msg(2, '유지할표제', { authorId: 3 })]);
  index.flush();
  const log = filesIn(dir).find((path) => path.endsWith('index.log'));
  const before = statSync(log).size;
  assert.deepEqual(bodies(index.search('지울표제')), [1]);
  await index.removeAuthors([2]);
  assert.ok(statSync(log).size < before);
  await index.open('http://a', 7);
  assert.deepEqual(bodies(index.search('지울표제')), []);
  assert.deepEqual(bodies(index.search('유지할표제')), [2]);
});

test('색인: 1:1 대화 나가기는 그 방의 시작점까지의 글과 스레드 자리만 지움', async () => {
  const index = new SearchIndex({ dir: tmp(), safeStorage: fakeSafeStorage() });
  await index.open('http://a', 7);
  index.setRooms([{ id: 1, spaceId: 10, title: '나래' }, { id: 2, spaceId: 10, title: '다른 방' }]);
  index.put([msg(1, '이전 대화 사과'), msg(2, '이전 댓글 사과', { threadId: 1 }), msg(3, '다른 방 사과', { roomId: 2 }), msg(5, '나간 뒤 사과')]);
  index.setThreadSeen(1, 1, 2);
  index.clearRoom(1, 4);
  assert.deepEqual(bodies(index.search('사과')), [5, 3]);
  assert.equal(index.threadSeen(1, 1), 0);
  assert.ok(index.rooms.has(1)); // 방은 목록에 그대로(나간 뒤의 글을 계속 받음)
});

test('색인은 글 속의 사람을 번호로 적고, 이름이 바뀌면 지난 글도 새 이름으로 찾아지고 보여요(다시 열어도)', async (t) => {
  const dir = tmp();
  const index = new SearchIndex({ dir, safeStorage: fakeSafeStorage() });
  t.after(() => { index.close(); rmSync(dir, { recursive: true, force: true }); });
  await index.open('http://a', 7);
  index.setRooms([{ id: 1, spaceId: 10, title: '기획 방' }, { id: 2, spaceId: 10, title: '다른 방' }]);
  const said = (id, names, o = {}) => msg(id, `@${names[2]} 회의록 봐 주세요`, { authorId: 3, authorName: names[3], names, [STORED]: { text: '@\uE0002\uE001 회의록 봐 주세요' }, ...o });
  index.put([said(1, { 2: '가온', 3: '나래' }), said(2, { 2: '가온', 3: '나래' }, { roomId: 2 }), msg(3, '제가 볼게요', { authorId: 2, authorName: '가온', threadId: 1 })]);
  const see = (q) => index.search(q).map((m) => [m.id, m.authorName, m.body, m.rootText]);
  assert.deepEqual(see('@가온'), [[2, '나래', '@가온 회의록 봐 주세요', undefined], [1, '나래', '@가온 회의록 봐 주세요', undefined]]);
  assert.deepEqual(index.people(), [{ roomId: 1, ids: [2, 3] }, { roomId: 2, ids: [2, 3] }]);
  const check = (why) => {
    assert.deepEqual(see('@가온'), [[2, '나래', '@가온 회의록 봐 주세요', undefined]], `${why}: 바뀐 채널에서는 옛 이름으로 찾아지지 않아요`);
    assert.deepEqual(see('고라니'), [[1, '나래', '@소풍 가는 고라니 회의록 봐 주세요', undefined]], why);
    assert.deepEqual(see('제가 볼게요'), [[3, '소풍 가는 고라니', '제가 볼게요', '@소풍 가는 고라니 회의록 봐 주세요']], why);
  };
  index.setNames(1, { 2: '소풍 가는 고라니' });
  check('바로');
  index.setNames(9, { 2: '없는 방' }); // 내가 없는 방은 적지 않음
  index.flush();
  await index.open('http://a', 7);
  check('다시 열기');
  await index.removeAuthors([99]); // 지금 상태만 담아 다시 쓴 기록에도
  await index.open('http://a', 7);
  check('다시 쓴 뒤');
  const before = index.chars;
  index.setNames(1, { 2: '가온' });
  index.put([said(1, { 2: '가온', 3: '나래' })]);
  assert.equal(see('@가온').length, 2, '공개로 돌리면 함께 돌아와요');
  assert.equal(before - index.chars, '소풍 가는 고라니'.length - '가온'.length, '글자 수도 맞아요');
});

test('색인의 이름: 안내 글의 번역 재료도 남고, 이름을 물을 사람은 200명씩 나누고, 계정을 지운 사람의 이름은 남의 글에서도 지워요', async (t) => {
  const dir = tmp();
  const index = new SearchIndex({ dir, safeStorage: fakeSafeStorage() });
  t.after(() => { index.close(); rmSync(dir, { recursive: true, force: true }); });
  await index.open('http://a', 7);
  index.setRooms([{ id: 1, spaceId: 10, title: '기획 방' }]);
  const note = sharedText('notes.question.stopped', { name: '가온' });
  const sealed = hidePeople(note, [{ userId: 2, name: '가온' }]);
  index.put([msg(1, note.text, { authorId: 3, l10n: note.l10n, names: { 2: '가온' }, [STORED]: sealed })]);
  assert.deepEqual(index.entries(1)[0].l10n, note.l10n, '처음 넣을 때부터');
  await index.removeAuthors([2]);
  assert.ok(index.entries(1)[0].text.includes('삭제된 계정') && !index.entries(1)[0].text.includes('가온'));
  await index.open('http://a', 7);
  assert.ok(index.entries(1)[0].text.includes('삭제된 계정'), '다시 열어도');
  index.setNames(1, Object.fromEntries(Array.from({ length: 450 }, (_, i) => [i + 1, `사람${i + 1}`])));
  const asked = index.people();
  assert.deepEqual(asked.map((r) => [r.roomId, r.ids.length]), [[1, 200], [1, 200], [1, 50]]);
  assert.equal(new Set(asked.flatMap((r) => r.ids)).size, 450);
});

test('차단한 작성자는 이전 검색·첨부와 다른 사람이 쓴 답글의 원문 미리보기에서 빠진다', async (t) => {
  const dir = tmp();
  const index = new SearchIndex({ dir, safeStorage: fakeSafeStorage() });
  t.after(() => { index.close(); rmSync(dir, { recursive: true, force: true }); });
  await index.open('http://a', 7);
  index.setRooms([{ id: 1, spaceId: 10, title: '같이 쓰는 방' }]);
  index.put([msg(1, '검색어를 담은 차단 글', { authorId: 2 }),
    msg(2, '검색어를 담은 동료 답글', { authorId: 3, threadId: 1 })]);
  assert.deepEqual(bodies(index.search('검색어')), [2, 1]);
  index.setBlockedAuthors([2]);
  index.put([msg(1, '', { authorId: 2, concealed: true })]);
  const hits = await index.find('검색어');
  assert.deepEqual(bodies(hits), [2]);
  assert.equal(hits[0].rootText, undefined);
  assert.deepEqual(index.entries(1).map((m) => m.id), [2]);
  index.setBlockedAuthors([]);
  assert.deepEqual(bodies(index.search('검색어')), [2, 1]);
  await index.open('http://a', 8);
  assert.deepEqual(index.search('검색어'), []);
});

test('색인: 풀린 글만 들어가고, 고친 글·지운 글이 반영되며, 지금 공간의 내가 참여한 방에서만 찾음', async () => {
  const index = new SearchIndex({ dir: tmp(), safeStorage: fakeSafeStorage() });
  await index.open('http://a', 7);
  index.setRooms([{ id: 1, spaceId: 10, title: '기획 방' }, { id: 2, spaceId: 20, title: '다른 공간 방' }]);
  index.put([
    msg(1, '분기 목표는 삼백억입니다'),
    msg(2, '', { locked: 'waiting' }), // 열쇠를 기다리는 글
    msg(3, '', { locked: 'failed' }), // 열 수 없는 글
    msg(4, '', { deleted: true }),
    msg(5, 'AI 지침을 바꿨어요 삼백억', { kind: 'system' }), // 서버가 만든 안내 글
    msg(6, '댓글에 적은 삼백억 이야기', { threadId: 1, authorIsAi: true }),
    msg(7, '다른 공간의 삼백억', { roomId: 2 }),
    msg(8, '참여하지 않은 방의 삼백억', { roomId: 99 }),
    msg(9, '본문', { kind: 'ai_draft', meta: { title: '삼백억 달성 계획', files: [{ id: 'f1', name: '삼백억-근거.csv' }] } }),
  ]);
  assert.equal(index.count, 4);
  assert.deepEqual(bodies(index.search('삼백억', 10)), [9, 6, 1]); // 새 글부터, 지금 공간만
  assert.deepEqual(bodies(index.search('삼백억', 20)), [7]);
  assert.deepEqual(bodies(index.search('삼백억')), [9, 7, 6, 1]); // 공간을 주지 않으면 참여한 방 모두
  const [draft, reply, first] = index.search('삼백억', 10);
  assert.deepEqual(first, { id: 1, roomId: 1, threadId: null, authorName: '가온', authorIsAi: false, roomTitle: '기획 방', body: '분기 목표는 삼백억입니다', createdAt: msg(1).createdAt });
  assert.equal(reply.threadId, 1); // 스레드 댓글은 원글 번호가 함께 옴
  assert.equal(reply.authorIsAi, true);
  assert.equal(reply.rootText, '분기 목표는 삼백억입니다'); // #63 댓글 결과에는 이 Mac 색인에 있는 원글의 첫 줄이 함께 옴
  assert.ok(!('rootText' in first)); // 본문 글에는 없음
  assert.ok(draft.body.includes('삼백억 달성 계획') && index.search('근거.csv', 10).length === 1); // 제목과 첨부 파일 이름도 찾음
  assert.ok(index.search('삼', 10).length > 0, '한 글자부터');
  assert.deepEqual(index.search('ㅅ', 10), []); // 치는 중인 낱자 하나로는 찾지 않음
  assert.deepEqual(bodies(index.search('ABC', 10)), []);
  index.put([msg(10, 'Release Note 0.5')]);
  assert.deepEqual(bodies(index.search('release note', 10)), [10]); // 대소문자를 가리지 않음
  // 열쇠를 기다리는 글이 있던 방은 다시 받을 방으로 표시됨
  assert.equal(index.cursor(1).retry, true);
  assert.equal(index.cursor(2).retry, false);
  // 고친 글: 새 내용으로만 찾아짐
  index.put([msg(1, '분기 목표를 사백억으로 올렸습니다')]);
  assert.deepEqual(bodies(index.search('삼백억입니다', 10)), []);
  assert.deepEqual(bodies(index.search('사백억', 10)), [1]);
  // 지운 글, 고친 뒤 풀 수 없게 된 글: 사라짐
  index.put([msg(6, '', { threadId: 1, deleted: true }), msg(9, '', { kind: 'ai_draft', locked: 'waiting' })]);
  assert.deepEqual(bodies(index.search('삼백억', 10)), []);
  // 긴 글은 찾은 말 앞뒤만 돌려줌
  index.put([msg(11, `${'가'.repeat(5000)} 바늘 ${'나'.repeat(5000)}`)]);
  const cut = index.search('바늘', 10)[0].body;
  assert.ok(cut.includes('바늘') && cut.length < 400);
  // 방에서 빠짐(방 목록에서 사라짐): 그 방의 글과 받은 자리가 사라짐
  index.setCursor(1, { head: 11, tail: 1 });
  index.setRooms([{ id: 2, spaceId: 20, title: '다른 공간 방' }]);
  assert.deepEqual(index.search('사백억'), []);
  assert.equal(index.byRoom.has(1), false);
  assert.equal(index.cursor(1).head, 0);
  assert.deepEqual(bodies(index.search('삼백억')), [7]);
  index.put([msg(12, '빠진 방에 뒤늦게 온 사백억')]); // 빠진 방의 글은 받지 않음
  assert.deepEqual(index.search('사백억'), []);
  index.close();
  assert.deepEqual(index.search('삼백억'), []); // 닫으면(로그아웃) 메모리에 남지 않음
});

test('스레드 범위 검색은 지정한 채널의 원문과 답글만 찾고 다른 채널의 같은 번호는 섞지 않음', async () => {
  const index = new SearchIndex({ dir: tmp(), safeStorage: fakeSafeStorage() });
  await index.open('http://scope', 7);
  index.setRooms([{ id: 1, spaceId: 10, title: '첫 채널' }, { id: 2, spaceId: 10, title: '둘째 채널' }]);
  index.put([
    msg(20, '공통 원문', { roomId: 1 }),
    msg(21, '공통 답글', { roomId: 1, threadId: 20 }),
    msg(22, '공통 다른 스레드 답글', { roomId: 1, threadId: 99 }),
    msg(20, '둘째 채널 원문', { roomId: 2 }),
    msg(23, '공통 답글 둘째 채널', { roomId: 2, threadId: 20 }),
  ]);
  assert.deepEqual(bodies(index.search('공통', null, 40, { roomId: 1, rootId: 20 })), [21, 20]);
  assert.deepEqual(bodies(await index.find('공통', null, 40, { roomId: 1, rootId: 20 })), [21, 20]);
  assert.deepEqual(bodies(index.search('공통', null, 40, { roomId: 2, rootId: 20 })), [23]);
  assert.deepEqual(bodies(index.search('공통', null, 40, { roomId: 1 })), [], '잘못된 스레드 범위를 채널 전체로 넓히지 않음');
  // 채널에서 찾기(⌘F): room: true 로 분명히 준 범위만 그 채널 전체(원문·모든 스레드 답글)에서 찾고 다른 채널은 섞지 않음
  assert.deepEqual(bodies(index.search('공통', null, 40, { roomId: 1, room: true })).sort(), [20, 21, 22]);
  assert.deepEqual(bodies(await index.find('공통', null, 40, { roomId: 2, room: true })), [23]);
  index.close();
});

test('색인 보관: 디스크에는 잠긴 채로만 남고(평문 문장 없음), 다시 열면 그대로 찾으며, 계정·서버별로 따로 둠', async () => {
  const dir = tmp();
  const safeStorage = fakeSafeStorage();
  const SECRET = ['인수 협상은 다음 주 화요일', '위약금은 잔여 기간의 절반', '비밀 방 이름', '윤가온'];
  let index = new SearchIndex({ dir, safeStorage, flushMs: 5 });
  await index.open('http://a', 7);
  assert.equal(index.persistent, true);
  index.setRooms([{ id: 1, spaceId: 10, title: SECRET[2] }]);
  index.put([msg(1, SECRET[0], { authorName: SECRET[3] }), msg(2, SECRET[1], { threadId: 1 }), msg(3, '곧 지울 글 하나')]);
  index.put([msg(3, '', { deleted: true })]);
  index.setCursor(1, { head: 3, tail: 1, done: true, walkedAt: 123 });
  index.setThreadSeen(1, 1, 2);
  await new Promise((r) => setTimeout(r, 30)); // 모아 두었다가 쓰는 시간이 지남
  const files = filesIn(dir);
  assert.deepEqual(files.map((f) => f.split('/').pop()).sort(), ['index.log', 'key.bin']);
  for (const f of files) assert.equal(statSync(f).mode & 0o777, 0o600);
  const disk = diskBytes(dir);
  assert.ok(disk.length > 200);
  for (const text of [...SECRET, '곧 지울 글']) {
    assert.ok(!disk.includes(Buffer.from(text, 'utf8')) && !disk.includes(Buffer.from(text, 'utf16le')), `색인 파일에 평문이 남음: ${text}`);
    assert.ok(!disk.includes(Buffer.from(JSON.stringify(text).slice(1, -1))) && !disk.includes(Buffer.from(Buffer.from(text).toString('base64'))), `색인 파일에 평문이 남음: ${text}`);
  }
  // 색인 열쇠도 그대로 남지 않음
  assert.ok(!disk.includes(index.key) && !disk.includes(Buffer.from(index.key.toString('base64url'))));
  index.close();

  // 앱을 다시 엶: 기록을 읽어 그대로 찾고, 받은 자리도 그대로
  index = new SearchIndex({ dir, safeStorage });
  await index.open('http://a', 7);
  assert.deepEqual(bodies(index.search('위약금', 10)), [2]);
  assert.equal(index.search('협상', 10)[0].roomTitle, SECRET[2]);
  assert.deepEqual(index.search('곧 지울'), []);
  assert.deepEqual(index.cursor(1), { head: 3, tail: 1, done: true, walkedAt: 123, retry: false });
  assert.equal(index.threadSeen(1, 1), 2);

  // 다른 계정으로 로그인: 다른 폴더를 쓰고, 앞 계정의 글이 보이지 않음. 같은 번호의 방이 있어도 섞이지 않음
  await index.open('http://a', 8);
  index.setRooms([{ id: 1, spaceId: 10, title: '8번의 방' }]);
  assert.deepEqual(index.search('위약금'), []);
  index.put([msg(5, '8번 계정만 아는 이야기')]);
  // 같은 계정 번호라도 서버가 다르면 따로
  await index.open('http://b', 7);
  assert.deepEqual(index.search('위약금'), []);
  assert.deepEqual(index.search('8번 계정'), []);
  // 원래 계정으로 돌아오면 그 계정의 글만
  await index.open('http://a', 7);
  assert.deepEqual(bodies(index.search('위약금')), [2]);
  assert.deepEqual(index.search('8번 계정'), []);
  assert.equal(filesIn(dir).filter((f) => f.endsWith('index.log')).length, 3);

  // 다른 계정의 기록 파일을 가져다 놓아도(같은 Mac 의 다른 계정 폴더에서 복사) 풀리지 않아 버림
  const mine = index.scope.dir;
  index.close();
  const other = filesIn(dir).find((f) => f.endsWith('index.log') && !f.startsWith(mine));
  writeFileSync(join(mine, 'index.log'), readFileSync(other));
  await index.open('http://a', 7);
  assert.deepEqual(index.search('8번 계정'), []);
  assert.equal(index.count, 0);
  // 기록이 중간에 깨지면 풀리는 데까지만 쓰고, 색인 열쇠 파일이 깨지면 예전 기록을 버리고 새로 시작
  index.setRooms([{ id: 1, spaceId: 10, title: '방' }]);
  index.put([msg(1, '첫 묶음의 글')]);
  index.flush();
  index.put([msg(2, '둘째 묶음의 글')]);
  index.close();
  const log = readFileSync(join(mine, 'index.log'));
  log[log.length - 3] ^= 0xff; // 마지막 묶음을 망가뜨림
  writeFileSync(join(mine, 'index.log'), log);
  await index.open('http://a', 7);
  assert.deepEqual(bodies(index.search('묶음의')), [1]);
  index.close();
  writeFileSync(join(mine, 'key.bin'), Buffer.from('깨진 값'));
  await index.open('http://a', 7);
  assert.equal(index.count, 0);
  assert.equal(index.persistent, true);

  // 로그아웃(wipe): 그 계정의 색인을 디스크에서도 지움. 로그인이 없을 때는 남은 것을 모두 지움
  index.close({ wipe: true });
  assert.equal(existsSync(mine), false);
  assert.ok(filesIn(dir).length > 0);
  index.wipeAll();
  assert.equal(existsSync(dir), false);
});

test('색인 보관: 키체인을 쓸 수 없으면 디스크에 남기지 않고 메모리에서만 찾음', async () => {
  const dir = tmp();
  // 전에 저장해 둔 것이 있어도 읽을 수 없으므로 지움
  const saved = new SearchIndex({ dir, safeStorage: fakeSafeStorage() });
  await saved.open('http://a', 7);
  saved.setRooms([{ id: 1, spaceId: 10, title: '방' }]);
  saved.put([msg(1, '저장해 둔 글')]);
  saved.close();
  assert.equal(filesIn(dir).length, 2);
  for (const safeStorage of [fakeSafeStorage({ available: false }), null, { isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'basic_text' }]) {
    const index = new SearchIndex({ dir, safeStorage, flushMs: 1 });
    await index.open('http://a', 7);
    assert.equal(index.persistent, false);
    index.setRooms([{ id: 1, spaceId: 10, title: '방' }]);
    index.put([msg(2, '이번 실행에서 받은 글')]);
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(bodies(index.search('받은 글')), [2]);
    assert.deepEqual(index.search('저장해 둔'), []);
    assert.deepEqual(filesIn(dir), []);
    index.close();
  }
});

test('색인 한도와 속도: 넘으면 오래된 글부터 버리고, 글 5만 건에서도 열기와 찾기가 빠름', async (ctx) => {
  const small = new SearchIndex({ dir: tmp(), safeStorage: fakeSafeStorage(), maxMessages: 100 });
  await small.open('http://a', 7);
  small.setRooms([{ id: 1, spaceId: 10, title: '방' }]);
  small.put(Array.from({ length: 101 }, (_, i) => msg(i + 1, `글 번호 ${i + 1} 끝`)));
  assert.equal(small.count, 90); // 한도를 넘으면 90%까지 줄임
  assert.equal(small.floor, 12);
  assert.deepEqual(small.search('번호 11 끝'), []);
  assert.equal(small.search('번호 12 끝').length, 1);
  small.put([msg(5, '버린 자리보다 오래된 글')]); // 다시 받아도 두지 않음
  assert.deepEqual(small.search('오래된 글'), []);
  small.close();

  const dir = tmp();
  const safeStorage = fakeSafeStorage();
  let big = new SearchIndex({ dir, safeStorage });
  await big.open('http://a', 7);
  big.setRooms([{ id: 1, spaceId: 10, title: '방' }]);
  const sentence = '회의에서 정한 대로 다음 배포 전에 결제 화면의 오류 문구를 다시 확인하고 담당자에게 알려 주세요. ';
  for (let at = 0; at < 50000; at += 1000) big.put(Array.from({ length: 1000 }, (_, i) => msg(at + i + 1, `${sentence}${at + i + 1}번째 ${sentence}`)));
  big.put([msg(50001, '건초 더미 속 바늘 하나')]);
  big.close();
  big = new SearchIndex({ dir, safeStorage });
  let t = Date.now();
  await big.open('http://a', 7);
  const openMs = Date.now() - t;
  assert.equal(big.count, 50001);
  t = Date.now();
  assert.deepEqual(bodies(big.search('속 바늘')), [50001]);
  assert.equal(big.search('결제 화면').length, 40); // 새 글부터 40건
  const searchMs = (Date.now() - t) / 2;
  assert.ok(openMs < 5000, `5만 건을 여는 데 ${openMs}ms`);
  assert.ok(searchMs < 500, `5만 건에서 찾는 데 ${searchMs}ms`);
  // console.log 로 쓰면 시험 실행기의 메시지와 한 덩어리로 읽힐 때 Node 22 실행기가 한글 글을 메시지로 잘못 읽어 파일 전체를 실패로 둡니다(부하에서 간헐). 실행기 통로(diagnostic)로 남깁니다.
  ctx.diagnostic(`색인 5만 건(약 ${(statSync(join(big.scope.dir, 'index.log')).size / 1e6).toFixed(1)}MB): 열기 ${openMs}ms, 찾기 ${searchMs}ms`);
  big.close();
});

test('찾기 대상 글자: 판정은 메모와 제목, 그 밖의 글은 본문에 제목·첨부 이름을 더함', () => {
  assert.equal(searchText({ kind: 'decision', body: 'approved', meta: { note: '조건부 승인', title: '해지 조건' } }), '해지 조건\n조건부 승인');
  assert.equal(searchText({ kind: 'decision_request', body: '해지 조건', meta: { title: '해지 조건' } }), '해지 조건');
  assert.equal(searchText({ kind: 'chat', body: '보고서.pdf', meta: { files: [{ name: '보고서.pdf' }] } }), '보고서.pdf');
  assert.equal(searchText({ kind: 'chat', body: '한글', meta: {} }), '한글'); // 풀어 쓴 한글도 같은 글자로 맞춤
});

// ---------- 지난 글 채우기(가짜 방 서버)

// 방 서버의 메시지 창 API 를 흉내 냅니다. 받은 글은 내용 계층이 하듯 색인에 넣습니다.
function fakeServer(index, rooms) {
  const log = [];
  const PAGE = 120;
  const state = { rooms, fail: null };
  const view = (m, all) => {
    const replies = all.filter((x) => x.threadId === m.id);
    return { ...m, thread: replies.length ? { count: replies.length, lastId: replies[replies.length - 1].id } : null };
  };
  const request = async (method, path) => {
    log.push(path);
    if (state.fail?.(path, log)) throw Object.assign(new Error('끊김'), { status: 0 });
    if (path === '/api/rooms') return { rooms: state.rooms.filter((r) => !r.archived).map(({ messages, ...r }) => ({ ...r, last: messages.length ? { createdAt: messages[messages.length - 1].createdAt } : null })) };
    if (path === '/api/rooms?archived=1') return { rooms: state.rooms.filter((r) => r.archived).map(({ messages, ...r }) => ({ ...r, last: null })) };
    let m;
    if ((m = /^\/api\/rooms\/(\d+)\?before=(\d+)$/.exec(path))) {
      const room = state.rooms.find((r) => r.id === Number(m[1]));
      if (!room || !room.joined) throw Object.assign(new Error('없음'), { status: 404 });
      const older = room.messages.filter((x) => !x.threadId && x.id < Number(m[2]));
      const out = { messages: older.slice(-PAGE).map((x) => view(x, room.messages)), hasMore: older.length > PAGE, hasNewer: false };
      index.put(out.messages);
      return out;
    }
    if ((m = /^\/api\/rooms\/(\d+)\/threads\/(\d+)$/.exec(path))) {
      const room = state.rooms.find((r) => r.id === Number(m[1]));
      const out = { root: room.messages.find((x) => x.id === Number(m[2])), replies: room.messages.filter((x) => x.threadId === Number(m[2])) };
      index.put([out.root, ...out.replies]);
      return out;
    }
    throw new Error(`모르는 요청: ${path}`);
  };
  return { request, log, state };
}
const roomOf = (id, n, more = {}) => ({
  id, spaceId: 10, title: `방 ${id}`, joined: true, archived: false, ...more,
  messages: Array.from({ length: n }, (_, i) => ({ ...msg(id * 1000 + i + 1, `방${id}의 ${i + 1}번째 글`), roomId: id })),
});

test('지난 글 채우기: 최근 방의 새 쪽부터 받고, 방마다 한 쪽씩 처음 글까지 받으며, 스레드 댓글도 받음', async () => {
  const index = new SearchIndex({ dir: tmp(), safeStorage: fakeSafeStorage() });
  await index.open('http://a', 7);
  const quiet = roomOf(1, 300);
  const busy = roomOf(2, 130);
  busy.messages.push({ ...msg(2900, '오래된 원글에 달린 댓글 하나'), roomId: 2, threadId: 2005 }, { ...msg(2901, '', { locked: 'failed' }), roomId: 2, threadId: 2005 });
  busy.messages.forEach((m) => { m.createdAt = `2026-11-13T00:00:00.${String(m.id % 1000).padStart(3, '0')}Z`; }); // 더 최근에 글이 온 방
  const kept = roomOf(3, 5, { archived: true });
  const notMine = roomOf(4, 5, { joined: false });
  const { request, log } = fakeServer(index, [quiet, busy, kept, notMine]);
  const fill = new SearchFill({ index, request, gapMs: 0 });
  await fill.start();
  assert.equal(fill.busy, false);
  // 방 목록(보관 포함) → 따라잡기(최근 방부터 가장 새 쪽) → 깊이 채우기(방마다 한 쪽씩 돌아가며)
  assert.deepEqual(log, [
    '/api/rooms', '/api/rooms?archived=1',
    `/api/rooms/2?before=${Number.MAX_SAFE_INTEGER}`, `/api/rooms/1?before=${Number.MAX_SAFE_INTEGER}`, `/api/rooms/3?before=${Number.MAX_SAFE_INTEGER}`,
    '/api/rooms/2?before=2011', '/api/rooms/2/threads/2005', '/api/rooms/1?before=1181',
    '/api/rooms/1?before=1061',
  ]);
  assert.equal(index.count, 300 + 130 + 1 + 5);
  for (const id of [1, 2, 3]) assert.deepEqual(bodies(index.search(`방${id}의 1번째 글`, 10)), [id * 1000 + 1]); // 처음 글까지
  assert.deepEqual(index.search('댓글 하나', 10).map((h) => [h.id, h.threadId]), [[2900, 2005]]);
  assert.deepEqual(index.search('방4의'), []); // 참여하지 않은 방은 받지 않음
  for (const id of [1, 2, 3]) assert.equal(index.cursor(id).done, true);
  assert.deepEqual([index.cursor(1).head, index.cursor(1).tail], [1300, 1001]);

  // 다시 연결됨: 방마다 가장 새 쪽만 다시 봄(그사이 온 글·고친 글·지운 글을 맞춤). 새 댓글이 없는 스레드는 다시 받지 않음
  quiet.messages.push({ ...msg(1301, '꺼져 있던 동안 온 새 글'), roomId: 1 });
  quiet.messages.find((m) => m.id === 1300).body = '꺼져 있던 동안 고친 글';
  Object.assign(quiet.messages.find((m) => m.id === 1299), { body: '', deleted: true });
  log.length = 0;
  await fill.start('connected');
  assert.deepEqual(log.slice(2).sort(), [`/api/rooms/1?before=${Number.MAX_SAFE_INTEGER}`, `/api/rooms/2?before=${Number.MAX_SAFE_INTEGER}`, `/api/rooms/3?before=${Number.MAX_SAFE_INTEGER}`]);
  assert.deepEqual(bodies(index.search('동안 온 새 글')), [1301]);
  assert.deepEqual(bodies(index.search('동안 고친 글')), [1300]);
  assert.deepEqual(index.search('1300번째 글'), []);
  assert.deepEqual(index.search('1299번째 글'), []);
  assert.equal(index.cursor(1).head, 1301);
  // 방 목록이 바뀜: 빠진 방의 글을 지우고, 이미 따라잡은 방은 다시 받지 않음
  quiet.joined = false;
  log.length = 0;
  await fill.start('rooms');
  assert.deepEqual(log, ['/api/rooms', '/api/rooms?archived=1']);
  assert.deepEqual(index.search('방1의'), []);
  assert.equal(index.search('방2의').length, 40);
});

// 서버가 여러 스레드의 댓글을 한 번에 주면(repliesBatch) 한 쪽의 스레드들을 한 요청으로 받아요. 스레드마다 받을 때와 색인 결과가 같아야 해요.
function withRepliesBatch(server, index, page = 500) {
  return async (method, path) => {
    const m = /^\/api\/rooms\/(\d+)\/replies\?roots=([\d,]+)&after=(\d+)&limit=(\d+)$/.exec(path);
    if (!m) return server.request(method, path);
    server.log.push(path);
    const room = server.state.rooms.find((r) => r.id === Number(m[1]));
    const roots = m[2].split(',').map(Number).filter((id) => room.messages.some((x) => x.id === id && !x.threadId));
    const all = room.messages.filter((x) => roots.includes(x.threadId) && x.id > Number(m[3])).sort((a, b) => a.id - b.id);
    const replies = all.slice(0, Math.min(page, Number(m[4])));
    index.put(replies);
    return { roots, replies, hasNewer: all.length > replies.length };
  };
}

test('지난 글 채우기: 여러 스레드를 한 번에 받아도 스레드마다 받은 것과 색인이 같고 요청이 줄어듦', async () => {
  const build = () => {
    const room = roomOf(1, 300);
    // 쪽마다 댓글 달린 원글 여럿(그중 하나는 못 푼 댓글, 하나는 댓글이 많아 여러 쪽)
    for (const [root, n] of [[1005, 3], [1010, 2], [1150, 4], [1200, 1], [1290, 7], [1299, 2]]) {
      for (let i = 0; i < n; i++) room.messages.push({ ...msg(5000 + root * 10 + i, `원글 ${root}의 댓글 ${i}`), roomId: 1, threadId: root });
    }
    room.messages.push({ ...msg(99999, '', { locked: 'failed' }), roomId: 1, threadId: 1150 });
    return room;
  };
  const run = async (batch, page = 4) => {
    const index = new SearchIndex({ dir: tmp(), safeStorage: fakeSafeStorage() });
    await index.open('http://a', 7);
    const server = fakeServer(index, [build()]);
    const request = batch ? withRepliesBatch(server, index, page) : server.request;
    const fill = new SearchFill({ index, request, gapMs: 0, batchReplies: () => batch });
    await fill.start();
    const out = {
      ids: index.entries(1).map((m) => m.id).sort((a, b) => a - b),
      seen: [1005, 1010, 1150, 1200, 1290, 1299].map((id) => index.threadSeen(1, id)),
      requests: [...server.log],
    };
    // 다시 연결: 지운 댓글과 새 댓글을 맞춤
    const room = server.state.rooms[0];
    room.messages = room.messages.filter((x) => x.id !== 5000 + 1290 * 10 + 6); // 마지막 댓글을 지우면 그 스레드의 마지막 번호가 바뀌어 다시 받음
    room.messages.push({ ...msg(5000 + 1299 * 10 + 5, '나중에 단 댓글'), roomId: 1, threadId: 1299 });
    server.log.length = 0;
    await fill.start('connected');
    out.after = index.entries(1).map((m) => m.id).sort((a, b) => a - b);
    out.afterSeen = [1290, 1299].map((id) => index.threadSeen(1, id));
    out.again = [...server.log];
    fill.stop();
    index.close();
    return out;
  };
  const one = await run(false);
  const many = await run(true);
  assert.deepEqual(many.ids, one.ids);
  assert.deepEqual(many.seen, one.seen);
  assert.equal(one.seen[2], 0, '못 푼 댓글이 있는 스레드는 다 받은 것으로 적지 않음');
  assert.deepEqual(many.after, one.after);
  assert.deepEqual(many.afterSeen, one.afterSeen);
  assert.ok(!many.after.includes(5000 + 1290 * 10 + 6) && many.after.includes(5000 + 1299 * 10 + 5));
  // 스레드마다: 스레드 6개 → 6요청. 한 번에: 쪽마다 한 요청(4개씩 나눠 받음)
  assert.equal(one.requests.filter((p) => p.includes('/threads/')).length, 6);
  assert.equal(many.requests.filter((p) => p.includes('/threads/')).length, 0);
  // 4개씩 나눠 받아도(쪽 넘기기) 같은 결과. 실제 크기(500개)로는 쪽마다 한 요청
  assert.ok(many.requests.some((p) => /after=[1-9]/.test(p)), '쪽 넘기기가 있어야 함');
  const whole = await run(true, 500);
  assert.deepEqual([whole.ids, whole.seen, whole.after, whole.afterSeen], [one.ids, one.seen, one.after, one.afterSeen]);
  assert.equal(whole.requests.filter((p) => p.includes('/replies?')).length, 3, whole.requests.join('\n'));
  assert.ok(whole.requests.length < one.requests.length);
});

test('지난 글 채우기: (다시) 연결된 뒤 첫 요청 전에 정한 만큼 흩뜨려 쉼', async (t) => {
  const index = new SearchIndex({ dir: tmp(), safeStorage: fakeSafeStorage() });
  await index.open('http://a', 7);
  const server = fakeServer(index, [roomOf(1, 3)]);
  const fill = new SearchFill({ index, request: server.request, gapMs: 0, startJitterMs: 200, random: () => 0.5 });
  const rests = heldTimers(t, 100);
  const first = fill.start('connected');
  await new Promise((r) => { setTimeout(r, 20); });
  assert.deepEqual([rests.size, server.log.length], [1, 0], '정한 만큼 쉬는 동안에는 묻지 않음');
  rests.fire();
  await first;
  const asked = server.log.length;
  assert.ok(asked > 0);
  let over = false; // 연결이 아닌 이유로 다시 돌 때는 쉬지 않음
  void fill.start('rooms').then(() => { over = true; });
  await until(() => over || rests.size, '다시 돎');
  assert.ok(rests.size === 0 && server.log.length > asked);
  fill.stop();
  index.close();
});

test('지난 글 채우기: 여러 스레드를 한 번에 받는 서버에는 요청 사이를 batchGapMs 만큼 쉼(아니면 gapMs)', async () => {
  const timed = async (batch) => {
    const index = new SearchIndex({ dir: tmp(), safeStorage: fakeSafeStorage() });
    await index.open('http://a', 7);
    const server = fakeServer(index, [roomOf(1, 3)]);
    let n = 0;
    const request = (m, p) => { n += 1; return server.request(m, p); };
    const fill = new SearchFill({ index, request, gapMs: 0, batchGapMs: 30, batchReplies: () => batch });
    const t0 = Date.now();
    await fill.start('rooms');
    const ms = Date.now() - t0;
    fill.stop();
    index.close();
    return { ms, n };
  };
  const plain = await timed(false);
  const batched = await timed(true);
  assert.ok(batched.ms >= 30 * batched.n * 0.9, JSON.stringify(batched));
  assert.ok(plain.ms < 30 * plain.n * 0.5, JSON.stringify(plain));
});

test('백업 복원 뒤 검색: 없어진 원글·답글을 지우고 재조회 중 도착한 글은 유지', async () => {
  const index = new SearchIndex({ dir: tmp(), safeStorage: fakeSafeStorage() });
  await index.open('http://a', 7);
  const room = roomOf(1, 3);
  const lostRoot = { ...msg(1010, '복구 전 마지막 합성 원글'), meta: { files: [{ id: 'lost-attachment' }] } };
  room.messages.push(lostRoot,
    msg(1019, '복구본에도 들어 있는 합성 답글', { threadId: 1001 }),
    msg(1020, '복구본에 없는 끝 답글', { threadId: 1001 }),
    msg(1021, '복구본에서 비어 버린 스레드의 답글', { threadId: 1002 }),
    msg(1022, '사라진 원글에 달린 답글', { threadId: 1010 }));
  const server = fakeServer(index, [room]);
  let restored = false;
  let malformed = false;
  const fill = new SearchFill({
    index, gapMs: 0,
    async request(method, path) {
      if (malformed && path.startsWith('/api/rooms/1?before=')) return { healthy: true };
      const response = await server.request(method, path);
      if (restored && path === `/api/rooms/1?before=${Number.MAX_SAFE_INTEGER}`) {
        index.put([msg(1001023, '재조회 중 도착한 합성 새 글')]);
      }
      return response;
    },
  });
  try {
    await fill.start();
    assert.deepEqual(index.entries(1).map(m => m.id).sort((a, b) => a - b), [1001, 1002, 1003, 1010, 1019, 1020, 1021, 1022]);
    assert.deepEqual(index.entries(1).find(m => m.id === 1010).files, ['lost-attachment']);

    // 스레드를 한 번도 읽지 않았어도 실시간으로 받은 답글이 색인에 들어갈 수 있습니다.
    index.put([msg(1024, '실시간으로만 받았던 답글', { threadId: 1003 })]);
    assert.equal(index.threadSeen(1, 1003), 0);
    room.messages = room.messages.filter(m => [1001, 1002, 1003, 1019].includes(m.id));
    malformed = true;
    await fill.start('connected');
    assert.deepEqual(bodies(index.search('복구 전 마지막', 10)), [1010]);
    malformed = false;
    restored = true;
    await fill.start('connected');
    assert.deepEqual(index.entries(1).map(m => m.id).sort((a, b) => a - b), [1001, 1002, 1003, 1019, 1001023]);
    assert.deepEqual(bodies(index.search('재조회 중 도착한', 10)), [1001023]);
    assert.equal(index.threadSeen(1, 1001), 1019);
    assert.equal(index.threadSeen(1, 1002), 0);
  } finally {
    fill.stop();
    index.close();
  }
});

test('긴 스레드를 나눠 색인해도 앞 페이지가 남고 500번째 이후 답글도 검색된다', async () => {
  const index = new SearchIndex({ dir: tmp(), safeStorage: fakeSafeStorage() });
  await index.open('http://a', 7);
  const room = roomOf(1, 1);
  const rootId = room.messages[0].id;
  const replies = Array.from({ length: 1001 }, (_, i) => ({ ...msg(2000 + i, `릴리즈 검토 ${i}번째 답글`), threadId: rootId }));
  room.messages.push(...replies);
  const server = fakeServer(index, [room]);
  // 구버전 사용자가 실제 앞쪽 500건만 받은 상태에서 업그레이드한 경우도 복구합니다.
  index.setRooms([{id:1,spaceId:10,title:'채널'}]);
  index.put(replies.slice(0,500));
  index.setCursor(1,{head:rootId,tail:rootId,done:true,walkedAt:Date.now()});
  index.setThreadSeen(1,rootId,replies.at(-1).id);
  const pages = [];
  const fill = new SearchFill({ index, gapMs: 0, async request(method, path) {
    if (!path.includes('/threads/')) return server.request(method,path);
    const after = Number(new URL(path, 'http://local').searchParams.get('after') || 0);
    const remaining = replies.filter(m => m.id > after);
    const slice = remaining.slice(0,500);
    pages.push(slice.length);
    index.put(slice);
    return { replies: slice, root: { thread: { lastId: replies.at(-1).id } }, hasNewer: remaining.length > slice.length };
  } });
  try {
    await fill.start();
    assert.deepEqual(pages, [500,500,1]);
    for (const n of [0,499,500,1000]) assert.ok(index.search(`검토 ${n}번째`).some(m => m.id === 2000 + n));
    assert.equal(index.threadSeen(1,rootId),3000);
  } finally { fill.stop(); index.close(); }
});

test('열린 스레드 우선 받기: 두 창이 같은 요청을 공유하고 마지막 답글까지 받은 후 로컬 검색', async () => {
  const index = new SearchIndex({dir:tmp(),safeStorage:fakeSafeStorage()});
  await index.open('http://a',7);
  const root = {...msg(100,'배포 원본'),thread:{count:502,lastId:602}};
  const replies = Array.from({length:502},(_,i)=>({...msg(101+i,i===501?'희귀한 배포 답글':'다른 답글'),threadId:100}));
  const calls = [];
  const fill = new SearchFill({ index, gapMs:0, async request(method,path) {
    calls.push(path);
    if (path.includes('?limit=1')) return {room:{id:1,title:'채널',spaceId:10},me:{userId:7}};
    const after = Number(new URL(path,'http://local').searchParams.get('after')||0);
    const rows = replies.filter(r=>r.id>after).slice(0,500);
    index.put([root,...rows]);
    return {root,replies:rows,hasNewer:rows.at(-1)?.id!==602};
  } });
  try {
    const a = fill.prepareThread(1,100);
    const b = fill.prepareThread(1,100);
    assert.equal(a,b);
    assert.deepEqual(await a,{partial:false});
    assert.equal(calls.length,3);
    const before = calls.length;
    assert.deepEqual(bodies(await index.find('ㅎㄱ',null,40,{roomId:1,rootId:100})),[602]);
    assert.equal(calls.length,before);
    assert.equal(index.threadSeen(1,100),602);
    // 오프라인 중 마지막 답글 뒤에 새 글은 없고 그 답글의 본문만 고쳐진 경우.
    index.setCursor(1,{threadPages:true});
    replies.at(-1).body = '최종 출시 일정';
    await fill.prepareThread(1,100);
    assert.deepEqual(bodies(index.search('최종 출시',null,40,{roomId:1,rootId:100})),[602]);
    assert.deepEqual(index.search('희귀한'),[]);
  } finally {fill.stop();index.close();}
});

test('스레드 색인 요청: 구형 서버의 누락은 표시하고 취소된 요청은 새 계정에 진행 위치를 쓰지 않는다', async () => {
  const index = new SearchIndex({dir:tmp(),safeStorage:fakeSafeStorage()});
  await index.open('http://a',7);index.setRooms([{id:1,title:'채널'}]);
  let release;
  const fill = new SearchFill({index,request:async()=>({root:{id:10,thread:{lastId:603}},replies:[msg(20,'일부 답글',{threadId:10})]})});
  try {
    assert.deepEqual(await fill.prepareThread(1,10),{partial:true});
    assert.equal(index.threadSeen(1,10),0);
    const pending = new Promise(r=>{release=r});
    fill.request=()=>pending;
    const first=fill.prepareThread(1,10);
    await new Promise(r=>setImmediate(r));
    fill.stop();
    release({root:{id:10},replies:[msg(30,'이전 계정',{threadId:10})]});
    await assert.rejects(first,{code:'session_changed'});
    assert.equal(index.threadSeen(1,10),0);
  } finally {fill.stop();index.close();}
});

test('지난 글 채우기: 받다가 끊겨도 어디까지 받았는지 기억해, 앱을 다시 열면 이어서 받음', async () => {
  const dir = tmp();
  const safeStorage = fakeSafeStorage();
  let index = new SearchIndex({ dir, safeStorage });
  await index.open('http://a', 7);
  const room = roomOf(1, 700);
  let server = fakeServer(index, [room]);
  server.state.fail = (path, log) => log.length > 5; // 방 목록 둘 + 세 쪽을 받은 뒤 끊김
  let fill = new SearchFill({ index, request: server.request, gapMs: 0, retryMs: 1e9 });
  await fill.start();
  fill.stop();
  assert.equal(index.count, 360);
  assert.deepEqual(index.cursor(1), { head: 1700, tail: 1341, done: false, walkedAt: 0, retry: false, threadPages: true });
  assert.deepEqual(index.search('1번째 글').map((h) => h.id).filter((id) => id === 1001), []); // 아직 못 받은 오래된 글
  index.close(); // 앱을 끔

  // 꺼져 있던 동안 새 글이 옴
  room.messages.push({ ...msg(1701, '앱이 꺼진 사이 온 글'), roomId: 1 });
  index = new SearchIndex({ dir, safeStorage });
  await index.open('http://a', 7);
  assert.equal(index.count, 360); // 받아 둔 글은 그대로
  server = fakeServer(index, [room]);
  fill = new SearchFill({ index, request: server.request, gapMs: 0 });
  await fill.start();
  // 가장 새 쪽으로 따라잡은 뒤, 받아 둔 곳(1341)의 앞쪽부터 이어서 받음(이미 받은 쪽은 다시 받지 않음)
  assert.deepEqual(server.log, ['/api/rooms', '/api/rooms?archived=1', `/api/rooms/1?before=${Number.MAX_SAFE_INTEGER}`, '/api/rooms/1?before=1341', '/api/rooms/1?before=1221', '/api/rooms/1?before=1101']);
  assert.equal(index.count, 701);
  assert.deepEqual(bodies(index.search('꺼진 사이')), [1701]);
  assert.deepEqual(bodies(index.search('방1의 1번째 글')), [1001]);
  assert.equal(index.cursor(1).done, true);

  // 오래 꺼져 있어 새 글이 한 쪽보다 많이 쌓였으면, 받아 둔 곳과 이어질 때까지 받음
  index.close();
  for (let i = 0; i < 300; i += 1) room.messages.push({ ...msg(1702 + i, `한참 뒤에 쌓인 글 ${i}`), roomId: 1 });
  index = new SearchIndex({ dir, safeStorage });
  await index.open('http://a', 7);
  server = fakeServer(index, [room]);
  fill = new SearchFill({ index, request: server.request, gapMs: 0 });
  await fill.start();
  assert.deepEqual(server.log.slice(2), [`/api/rooms/1?before=${Number.MAX_SAFE_INTEGER}`, '/api/rooms/1?before=1882', '/api/rooms/1?before=1762']);
  assert.equal(index.count, 1001);
  // 다 받은 방도 7일이 지나면 처음부터 다시 훑음(꺼져 있던 동안 오래된 글이 지워진 것을 맞춤)
  Object.assign(room.messages.find((m) => m.id === 1002), { body: '', deleted: true });
  index.close();
  index = new SearchIndex({ dir, safeStorage });
  await index.open('http://a', 7);
  server = fakeServer(index, [room]);
  fill = new SearchFill({ index, request: server.request, gapMs: 0, now: () => Date.now() + 8 * 24 * 3600e3 });
  assert.equal(index.search('방1의 2번째 글').length, 1);
  await fill.start();
  assert.equal(server.log.length, 2 + 9);
  assert.deepEqual(index.search('방1의 2번째 글'), []);
  index.close();
});

test('지난 글을 한 번도 끝까지 받지 않은 동안에는 받는 중으로 봄: 시작하기 전·끊김·실패 뒤에도(S2P-12). 다 받은 적이 있으면 아님', async () => {
  const dir = tmp(), safeStorage = fakeSafeStorage();
  let index = new SearchIndex({ dir, safeStorage });
  await index.open('http://a', 7);
  let server = fakeServer(index, [roomOf(1, 200), roomOf(2, 5)]);
  let fill = new SearchFill({ index, request: server.request, gapMs: 0, retryMs: 1e9 });
  assert.deepEqual([fill.busy, fill.filling], [false, true], '연결되고 몇 초 뒤에 시작하기 전');
  server.state.fail = (path, log) => log.length > 3;
  await fill.start();
  assert.deepEqual([fill.busy, fill.filling], [false, true], '받다가 끊겨 다시 해 보기를 기다리는 동안');
  server.state.fail = null;
  await fill.start();
  assert.equal(fill.filling, false);
  fill.stop();
  index.close();

  index = new SearchIndex({ dir, safeStorage });
  await index.open('http://a', 7);
  fill = new SearchFill({ index, request: server.request, gapMs: 0 });
  assert.equal(fill.filling, false, '지난번에 다 받아 둔 Mac 은 끊긴 채 켜도 받는 중이라고 하지 않음');
  index.close();

  index = new SearchIndex({ dir: tmp(), safeStorage });
  await index.open('http://a', 7);
  server = fakeServer(index, [roomOf(1, 5), roomOf(2, 5)]);
  fill = new SearchFill({ index, request: server.request, gapMs: 0, roomReady: (id) => id === 2 });
  await fill.start();
  assert.equal(fill.filling, false, '열쇠를 기다리는 방 때문에 끝없이 받는 중이 되지 않음');
  index.close();
});

test('한 채널이 늘 같은 오류를 내도: 나머지 채널은 다 받고, 거듭되면 받는 중이라고 하지 않으며, 다음 바퀴에서 다시 받음', async () => {
  const index = new SearchIndex({ dir: tmp(), safeStorage: fakeSafeStorage() });
  await index.open('http://a', 7);
  const server = fakeServer(index, [roomOf(1, 5), roomOf(2, 200), roomOf(3, 5)]);
  let broken = true;
  const request = (method, path) => (broken && /^\/api\/rooms\/3\b/.test(path) ? Promise.reject(Object.assign(new Error('x'), { status: 500, code: 'internal' })) : server.request(method, path));
  const fill = new SearchFill({ index, request, gapMs: 0, retryMs: 1e9 });
  await fill.start();
  assert.equal(index.count, 205, '실패한 채널 때문에 다른 채널을 거르지 않음');
  assert.equal(fill.filling, true, '한 번 실패는 다시 해 보기를 기다림');
  await fill.start('retry');
  assert.equal(fill.filling, false, '같은 오류가 이어짐');
  const again = fill.start('retry');
  assert.deepEqual([fill.busy, fill.filling], [true, false], '뒤에서 다시 해 보는 동안에도');
  await again;
  broken = false;
  await fill.start('rooms');
  assert.equal(index.count, 210, '다음 바퀴에서 다시 받음');
  assert.equal(fill.filling, false);
  fill.stop();
  assert.equal(fill.filling, false, '모두 받아 둠');
  index.close();
});

test('서버가 잠시 받지 않는 것(끊김·503·429)은 채널의 문제가 아니라, 거듭돼도 받는 중으로 봄', async () => {
  for (const status of [0, 429, 503]) {
    const index = new SearchIndex({ dir: tmp(), safeStorage: fakeSafeStorage() });
    await index.open('http://a', 7);
    const server = fakeServer(index, [roomOf(1, 5), roomOf(2, 5)]);
    server.state.fail = null;
    const request = (method, path) => (/^\/api\/rooms\/\d/.test(path) ? Promise.reject(Object.assign(new Error('x'), { status })) : server.request(method, path));
    const fill = new SearchFill({ index, request, gapMs: 0, retryMs: 1e9 });
    for (let i = 0; i < 3; i += 1) await fill.start('retry');
    assert.equal(fill.filling, true, String(status));
    fill.stop(); index.close();
  }
});

test('지난 글 채우기: 열쇠가 없는 방은 건너뛰었다가 열쇠가 오면 받고, 못 푼 글이 있던 방은 열쇠가 온 뒤 다시 받음', async () => {
  const index = new SearchIndex({ dir: tmp(), safeStorage: fakeSafeStorage() });
  await index.open('http://a', 7);
  const waiting = roomOf(1, 10);
  const partly = roomOf(2, 200);
  const old = partly.messages[20]; // 지난 번호의 열쇠를 아직 못 받아 풀지 못한 글
  const plain = { ...old };
  Object.assign(old, { body: '', locked: 'waiting' });
  const { request, log } = fakeServer(index, [waiting, partly]);
  const ready = new Set([2]);
  const fill = new SearchFill({ index, request, gapMs: 0, roomReady: (id) => ready.has(id) });
  await fill.start();
  assert.ok(!log.some((p) => p.startsWith('/api/rooms/1?')));
  assert.deepEqual(index.search('방1의'), []);
  assert.equal(index.count, 199);
  assert.equal(index.cursor(2).retry, true);
  // 열쇠와 상관없는 일(방 목록 바뀜)로는 다시 받지 않음
  log.length = 0;
  await fill.start('rooms');
  assert.equal(log.length, 2);
  // 열쇠가 옴: 건너뛴 방을 받고, 못 푼 글이 있던 방을 처음부터 다시 받아 풀린 글을 넣음
  ready.add(1);
  Object.assign(old, plain);
  delete old.locked;
  log.length = 0;
  await fill.start('keys');
  assert.deepEqual(log.slice(2), [`/api/rooms/1?before=${Number.MAX_SAFE_INTEGER}`, `/api/rooms/2?before=${Number.MAX_SAFE_INTEGER}`, '/api/rooms/2?before=2081']);
  assert.equal(index.search('방1의').length, 10);
  assert.deepEqual(bodies(index.search('방2의 21번째 글')), [2021]);
  assert.equal(index.cursor(2).retry, false);
  // 로그아웃: 멈추면 돌던 채우기가 더 받지 않음
  const slow = new SearchFill({ index, request, gapMs: 20 });
  log.length = 0;
  const run = slow.start();
  slow.stop();
  await run;
  assert.equal(log.length, 0);
});

// ---------- 실제 방 서버에 붙여서

let srv, base;
const P = {};
const T = {};
before(async () => {
  srv = createRoomServer({ rateLimit: false });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
});
after(async () => {
  for (const p of Object.values(P)) { p.fill?.stop(); p.index?.close(); p.vault?.lock(); }
  await srv.close();
});

// 앱 하나(이 Mac): 방 서버 연결 + 열쇠 보관소 + 내용 계층 + 찾기 색인 + 지난 글 채우기. dir 이 그 Mac 의 앱 데이터 폴더입니다.
function mac(dir = tmp()) {
  const c = { token: '', dir, requests: [] };
  c.api = async (method, path, body) => {
    c.requests.push(`${method} ${path}`);
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-Room-Proto': ROOM_PROTO, ...(c.token ? { Authorization: `Bearer ${c.token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await res.json();
    if (!res.ok) throw Object.assign(new Error(json.error?.message || '오류'), { status: res.status, code: json.error?.code });
    return json;
  };
  c.vault = new KeyVault({ api: c.api, delayMs: 0, jitterMs: 0 });
  c.vault.on('problem', () => {});
  c.index = new SearchIndex({ dir: join(dir, 'search'), safeStorage: fakeSafeStorage(), flushMs: 5 });
  c.content = new Content({ vault: c.vault, api: c.api, resyncGapMs: 0, onMessages: (list) => c.index.put(list) });
  c.fill = new SearchFill({ index: c.index, request: (method, path) => c.content.request(method, path), roomReady: (id) => c.vault.roomState(id) === 'ready', gapMs: 0 });
  c.req = (method, path, body) => c.content.request(method, path, body);
  return c;
}
async function login(c, email, password) {
  c.token = '';
  const r = await account.login(c.api, { email, password }, N);
  c.token = r.token;
  c.user = r.user;
  c.vault.open({ userId: r.user.id, publicKey: r.publicKey, privateKey: r.privateKey, signPublicKey: r.signPublicKey, signKey: r.signKey });
  await c.vault.sync();
  await c.index.open(base, r.user.id);
  return c;
}
async function signup(key, name) {
  const c = mac();
  const email = key === 'root' ? 'root@gmail.com' : `${key}@example.com`;
  const r = await account.signup(c.api, { email, name, title: '', password: `${key}-password-123` }, N);
  if (key === 'a') await P.root.req('POST', `/api/admin/users/${r.user.id}`, { status: 'active', orgAdmin: true });
  else if (key !== 'root') await P.a.api('PATCH', `/api/org/users/${r.user.id}`, { status: 'active' });
  P[key] = await login(c, email, `${key}-password-123`);
  return P[key];
}
// 방 서버가 보내는 실시간 이벤트를 받은 것처럼: 서버가 주는 잠긴 글 그대로를 이벤트로 감싸 내용 계층에 넘깁니다.
async function event(c, name, roomId, messageId) {
  const { message } = await c.api('GET', `/api/rooms/${roomId}/messages/${messageId}`);
  return c.content.openEvent({ type: 'event', roomId, event: name, data: message });
}
const SECRET = { old: '작년 계약서의 위약금 조항', reply: '스레드에만 적은 협상 일정', live: '방금 실시간으로 온 견적 금액', edited: '고쳐 쓴 견적은 칠천만 원', team: '팀 공간에서만 나눈 채용 계획', solo: '나래 없는 방의 인사 평가' };

test('실제 서버: 새 Mac 에서 로그인하면 지난 글(오래된 쪽·스레드 댓글 포함)을 뒤에서 받아 찾고, 색인 파일에 평문이 없음', async () => {
  await signup('root', '앱 관리자');
  const a = await signup('a', '가온');
  const b = await signup('b', '나래');
  await signup('c', '다솜');
  T.home = (await a.api('GET', '/api/spaces')).spaces.find((s) => s.isDefault).id;
  T.room = (await a.req('POST', '/api/rooms', { title: '계약 방', visibility: 'private', role: '기획', ai: 'none', invite: [{ userId: b.user.id }] })).room.id;
  await b.vault.sync();
  T.old = (await a.req('POST', `/api/rooms/${T.room}/messages`, { body: SECRET.old })).messages[0];
  T.reply = (await b.req('POST', `/api/rooms/${T.room}/messages`, { body: SECRET.reply, threadId: T.old.id })).messages[0];
  for (let i = 0; i < 125; i += 1) await a.req('POST', `/api/rooms/${T.room}/messages`, { body: `채우는 글 ${i}` });
  // a 만 있는 방(b 는 볼 수 없음), 팀 공간의 방
  T.aOnly = (await a.req('POST', '/api/rooms', { title: '가온만의 방', visibility: 'private', role: '기획', ai: 'none' })).room.id;
  await a.req('POST', `/api/rooms/${T.aOnly}/messages`, { body: SECRET.solo });
  T.team = (await a.req('POST', '/api/spaces', { name: '채용 팀' })).space.id;
  await a.req('POST', `/api/spaces/${T.team}/members`, { userId: b.user.id });
  await b.vault.sync();
  T.teamRoom = (await a.req('POST', '/api/rooms', { title: '채용 방', spaceId: T.team, role: '기획', ai: 'none', invite: [{ userId: b.user.id }] })).room.id;
  await b.vault.sync();
  await b.req('POST', `/api/rooms/${T.teamRoom}/join`, { role: '개발', ai: 'none' });
  await a.req('POST', `/api/rooms/${T.teamRoom}/messages`, { body: SECRET.team });

  // b 가 새 Mac 에서 로그인: 아직 아무것도 받지 않았으니 찾아지지 않음 → 뒤에서 받은 뒤에는 찾아짐
  const mac2 = await login(mac(), 'b@example.com', 'b-password-123');
  P.b2 = mac2;
  assert.deepEqual(mac2.index.search(SECRET.old, T.home), []);
  mac2.requests.length = 0;
  await mac2.fill.start();
  // 방 서버에는 화면이 쓰는 메시지 창 API 만 씀
  for (const r of mac2.requests) assert.match(r, /^GET \/api\/(rooms(\?archived=1)?|rooms\/\d+\?before=\d+|rooms\/\d+\/threads\/\d+|rooms\/\d+\/keys\/members|keys)$/);
  const [hit] = mac2.index.search('위약금 조항', T.home);
  assert.deepEqual({ ...hit, createdAt: '', authorId: hit.authorId > 0 }, { id: T.old.id, roomId: T.room, threadId: null, authorName: '가온', authorIsAi: false, authorId: true, roomTitle: '계약 방', body: SECRET.old, createdAt: '' }); // 글쓴이 번호도 함께(폰 찾기 결과 얼굴 색)
  assert.deepEqual(mac2.index.search('협상 일정', T.home).map((h) => [h.id, h.threadId, h.authorName]), [[T.reply.id, T.old.id, '나래']]);
  assert.equal(mac2.index.search('채우는 글', T.home).length, 40);
  // 지금 공간 안에서만, 내가 볼 수 있는 방의 글만
  assert.deepEqual(mac2.index.search('채용 계획', T.home), []);
  assert.equal(mac2.index.search('채용 계획', T.team).length, 1);
  assert.deepEqual(mac2.index.search('인사 평가'), []);
  // 디스크의 색인 파일에 평문이 없음
  mac2.index.flush();
  const disk = diskBytes(mac2.dir);
  assert.ok(disk.length > 5000);
  for (const text of [SECRET.old, SECRET.reply, SECRET.team, '채우는 글', '계약 방', '가온']) assert.ok(!disk.includes(Buffer.from(text)), `색인 파일에 평문이 남음: ${text}`);
});

test('실제 서버: 실시간으로 온 글·고친 글·지운 글이 반영되고, 앱을 다시 열어도 찾으며, 꺼져 있던 동안 온 글도 채움', async () => {
  const { a, b2 } = P;
  const sent = (await a.req('POST', `/api/rooms/${T.room}/messages`, { body: SECRET.live })).messages[0];
  const opened = await event(b2, 'message.created', T.room, sent.id);
  assert.equal(opened.data.body, SECRET.live);
  assert.deepEqual(bodies(b2.index.search('견적 금액', T.home)), [sent.id]);
  await a.req('PATCH', `/api/rooms/${T.room}/messages/${sent.id}`, { body: SECRET.edited });
  await event(b2, 'message.updated', T.room, sent.id);
  assert.deepEqual(b2.index.search('견적 금액', T.home), []);
  assert.deepEqual(bodies(b2.index.search('칠천만 원', T.home)), [sent.id]);
  await a.req('DELETE', `/api/rooms/${T.room}/messages/${sent.id}`);
  await event(b2, 'message.updated', T.room, sent.id);
  assert.deepEqual(b2.index.search('칠천만 원', T.home), []);

  // 앱을 끔 → 그사이 글이 오고, 오래된 글 하나가 지워짐 → 같은 Mac 에서 다시 엶
  b2.fill.stop();
  b2.index.close();
  b2.vault.lock();
  const late = (await a.req('POST', `/api/rooms/${T.room}/messages`, { body: '앱이 꺼진 사이에 온 발주 일정' })).messages[0];
  const again = await login(mac(b2.dir), 'b@example.com', 'b-password-123');
  P.b2 = again;
  assert.equal(again.index.search('위약금 조항', T.home).length, 1); // 받아 둔 글은 서버에 묻지 않고 바로 찾음
  assert.deepEqual(again.index.search('발주 일정', T.home), []);
  again.requests.length = 0;
  await again.fill.start();
  assert.deepEqual(bodies(again.index.search('발주 일정', T.home)), [late.id]);
  // 이미 처음 글까지 받아 둔 방은 가장 새 쪽만 다시 봄(방마다 요청 하나)
  assert.equal(again.requests.filter((r) => r.includes(`/api/rooms/${T.room}?before=`)).length, 1);
});

test('실제 서버: 방에서 빠지면 그 방의 글이 찾기에서 사라지고, 다른 계정으로 로그인하면 섞이지 않음', async () => {
  const { a, b2, c } = P;
  assert.equal(b2.index.search('위약금 조항', T.home).length, 1);
  // b 가 방에서 나감 → 방 목록이 바뀌었다는 알림을 받은 것처럼 색인을 맞춤
  await b2.req('POST', `/api/rooms/${T.room}/leave`, {});
  await b2.fill.start('rooms');
  assert.deepEqual(b2.index.search('위약금 조항', T.home), []);
  assert.deepEqual(b2.index.search('채우는 글'), []);
  assert.equal(b2.index.byRoom.has(T.room), false);
  // 공간에서 빠짐 → 그 공간 방의 글도 사라짐
  assert.equal(b2.index.search('채용 계획', T.team).length, 1);
  await a.req('DELETE', `/api/spaces/${T.team}/members/${b2.user.id}`);
  await b2.fill.start('rooms');
  assert.deepEqual(b2.index.search('채용 계획'), []);
  b2.index.flush();

  // 같은 Mac 에서 로그아웃하지 않은 채 다른 계정(c)으로 로그인한 것처럼: 다른 계정의 글이 보이지 않음
  await a.req('POST', `/api/rooms/${T.room}/members`, { userId: b2.user.id, role: '개발', ai: 'none' });
  await b2.vault.sync();
  await b2.fill.start('rooms');
  // 다시 초대받으면(이전 대화 보이기, 기본 켬) 방 서버가 이전 글도 다시 주므로 찾기에 돌아옴
  assert.equal(b2.index.search('위약금 조항', T.home).length, 1);
  await a.req('POST', `/api/rooms/${T.room}/messages`, { body: '다시 들어온 뒤에 정리한 위약금 조항' });
  await b2.fill.start('connected');
  assert.equal(b2.index.search('위약금 조항', T.home).length, 2);
  b2.fill.stop();
  b2.index.close();
  b2.vault.lock();
  const other = await login(mac(b2.dir), 'c@example.com', 'c-password-123');
  P.c2 = other;
  await other.fill.start();
  assert.deepEqual(other.index.search('위약금 조항'), []);
  assert.deepEqual(other.index.search('채우는 글'), []);
  assert.equal(other.index.count, 0);
  // 로그아웃하면 그 계정의 색인을 지움(main.mjs 의 forgetKeys 가 하는 일)
  const dirOfC = other.index.scope.dir;
  other.fill.stop();
  other.index.close({ wipe: true });
  assert.equal(existsSync(dirOfC), false);
  void c;
});

test('메인 프로세스: 찾기는 이 Mac 의 색인에서만 하고, 로그인이 끝나면 색인을 지우며, 색인 내용을 화면으로 통째로 보내는 통로가 없음', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const main = readFileSync(join(here, '../electron/main.mjs'), 'utf8');
  const preload = readFileSync(join(here, '../electron/preload.cjs'), 'utf8');
  // 내용 계층이 푼 글만 색인에 들어가고, 지난 글 채우기도 같은 내용 계층을 거쳐 받음
  assert.match(main, /onMessages: \(messages\) => search\.put\(messages\)/);
  assert.match(main, /new SearchFill\(\{\n  index: search, request: \(method, path\) => content\.request\(method, path\)/);
  assert.equal((main.match(/search\.put\(/g) || []).length, 1);
  // 색인은 키체인(safeStorage)으로 잠가 앱 데이터 폴더의 search 에 둠
  assert.match(main, /new SearchIndex\(\{ dir: join\(app\.getPath\('userData'\), 'search'\), safeStorage \}\)/);
  // 찾기 통로는 색인에서 찾은 결과(찾은 말 앞뒤)만 돌려주고, 방 서버에 글 찾기를 보내지 않음
  assert.match(main, /handle\('search:messages', \(e, query, spaceId, rawScope, rawFilter, rawLimit\) => \{/);
  assert.match(main, /roomId: roomNo\(rawScope.roomId\), rootId: idNo\(rawScope.rootId,/);
  assert.match(main, /searchFill\.prepareThread\(roomNo\(roomId\), idNo\(rootId,/);
  assert.ok(!main.includes('/api/search'));
  // 로그아웃·만료·서버 바꾸기(forgetKeys)와 이어 갈 로그인이 없을 때 색인을 지움. 앱을 끌 때는 남은 변경을 잠가서 씀
  assert.match(main, /function forgetKeys\(\) \{\n  vault\.lock\(\);\n  content\.forget\(\);\n  keyStore\.clear\(\);\n  searchFill\.stop\(\);\n  search\.close\(\{ wipe: true \}\);\n  chats\.close\(\);[^\n]*\n\}/);
  assert.ok((main.match(/search\.wipeAll\(\)/g) || []).length >= 2);
  assert.match(main, /if \(mine\) forgetAccount\(mine\);\n  search\.wipeExcept\(accountList\(\)\);/, '닿지 못한 화면의 로그아웃도 줄을 뺀 뒤 그 계정의 색인을 지움');
  assert.match(main, /function finishQuit\(\) \{[\s\S]*?\n  searchFill\.stop\(\);\n  search\.close\(\);/);
  assert.match(main, /app\.on\('before-quit', \(event\) => \{[\s\S]*?\n  finishQuit\(\);\n\}\);/);
  // 화면에 여는 통로는 찾기·상태·열쇠 대기 안내뿐
  // 열쇠에 관한 통로: 누구를 기다리는지(이름), 열쇠 확인 요청의 목록(제목)과 확인 창 열기.
  // 열쇠 자체를 넘기거나 확인 요청에 직접 답하는(keys:answer 등) 통로는 없습니다. 답은 확인 모달의 답(ui:confirmAnswer)으로만 받고,
  // 그 통로는 주 창의 우리 화면이 보낸 것·번호가 맞는 것만 한 번 받습니다(test/confirmGate.test.mjs). 질문에는 이름·방 이름만 실립니다.
  assert.match(preload, /confirmAnswer: \(reply\) => call\('ui:confirmAnswer', reply\)/);
  assert.match(main, /handle\('ui:confirmAnswer', \(e, payload\) => \{[^]*?confirmGate\.answer\(e\.sender, payload\)/);
  // keys:held·keys:resync: 열쇠 맞추기를 멈춘 중인지(참·거짓)와 다시 맞추기(맨 위 띠의 [다시 시도]). 열쇠나 서버 답을 넘기지 않아요.
  assert.match(main, /handle\('keys:held', \(\) => !!vault\.syncHeld\);\nhandle\('keys:resync', \(\) => \(vault\.me \? vault\.sync\(\) : null\)\);/);
  // 새 기기 복구 통로는 별도의 서명된 복구 요청만 처리합니다.
  assert.deepEqual((preload.match(/call\('(search|keys):[a-zA-Z]+'/g) || []).sort(), [
    "call('keys:askOpen'", "call('keys:asks'", "call('keys:held'", "call('keys:replacementAnswer'",
    "call('keys:replacementRequests'", "call('keys:replacementShow'", "call('keys:resync'", "call('keys:waiting'",
    "call('search:messages'", "call('search:rooms'", "call('search:status'", "call('search:thread'",
  ]);
  // search:rooms(⌘K, 설계 H4c): 이름이 맞는 방 번호만(최대 100개) 돌려주고 색인 내용은 보내지 않음
  assert.match(main, /handle\('search:rooms', \(query\) => \{[^]*?filter\(\(\[, r\]\) => matchesQuery\(r\.title, q\)\);\n  return bestFirst\(hits, q, [^\n]*\.slice\(0, 100\)\.map\(\(\[id\]\) => id\);/);
  assert.ok(!/keys:(denied|undeny)/.test(main + preload), '열쇠 관리 화면이 없어 거절한 요청 목록·되돌리기 통로도 두지 않음');
  assert.ok(!/handle\('keys:(answer|grant|approve|deny)/.test(main) && !/vault\.answer\([^)]*\)[^\n]*handle\(/.test(main));
});

test('찾기 결과: 같은 제목으로 걸린 판정 요청과 그 판정은 한 줄(판정)만 보여 주고, 다시 열어도 그대로임', async () => {
  const dir = tmp();
  const safeStorage = fakeSafeStorage();
  let index = new SearchIndex({ dir, safeStorage, flushMs: 5 });
  await index.open('http://a', 7);
  index.setRooms([{ id: 1, spaceId: 10, title: '주문 취소 개선' }, { id: 2, spaceId: 10, title: '다른 방' }]);
  const base = { roomId: 1, authorName: '나래', authorIsAi: false, createdAt: '2026-11-12T03:00:00.000Z' };
  index.put([
    { ...base, id: 10, kind: 'decision_request', body: '환불 범위를 정해 주세요', meta: { title: '부분 환불 허용 범위' } },
    { ...base, id: 11, kind: 'decision', parentId: 10, body: '', meta: { title: '부분 환불 허용 범위', note: '10% 까지' } },
    { ...base, id: 12, kind: 'decision_request', body: '아직 판정 전', meta: { title: '부분 환불 허용 범위 2차' } },
    { ...base, id: 13, kind: 'chat', body: '부분 환불 허용 범위 이야기를 이어서 해요', meta: {} },
    // 다른 방의 같은 번호 글은 묶지 않습니다.
    { ...base, roomId: 2, id: 20, kind: 'chat', body: '부분 환불 허용 범위는 다른 방에서도 이야기해요', meta: {} },
  ]);
  const ids = () => index.search('부분 환불 허용', 10).map((m) => m.id);
  // 고치기 전: [20, 13, 12, 11, 10] 으로, 판정 요청(10)과 판정(11)이 같은 제목으로 두 번 나왔음
  assert.deepEqual(ids(), [20, 13, 12, 11]);
  // 판정만 걸리지 않는 말로 찾으면 판정 요청은 그대로 나옴
  assert.deepEqual(index.search('환불 범위를 정해', 10).map((m) => m.id), [10]);
  await new Promise((r) => setTimeout(r, 30));
  index.close();
  index = new SearchIndex({ dir, safeStorage });
  await index.open('http://a', 7);
  assert.deepEqual(ids(), [20, 13, 12, 11]);
  index.close({ wipe: true });
});

// ---------- #17 글이 많을 때의 찾기

test('#17 찾기 함수(queryMatcher): 소문자로 바꿔 둔 글에서 findQueryMatch 와 같은 자리를 찾음', () => {
  const cases = [['구축 API v2', 'ㄱㅊ api'], ['주문 방', '주'], ['ㄱㅊ 테스트', 'ㄱㅊ'], ['기초 계획', 'ㄱㅊ'], ['구축 계획', 'ㄱㅂ'], ['Release Note (v1.2)', 'note (v1.'], ['a+b=c? [x]', '+b=c? ['], ['가나다 Release', 'ㄷ rel'], ['값은 3.5', '3.5']];
  for (const [text, q] of cases) assert.deepEqual(queryMatcher(q)(text.toLowerCase()), findQueryMatch(text, q), `${text} / ${q}`);
  assert.equal(queryMatcher('3.5')('345'), null); // 찾을 말의 기호는 글자 그대로 맞춥니다
  assert.equal(queryMatcher('  ')('아무 글'), null);
});

test('#17 색인: 대소문자가 섞인 글을 소문자 사본으로 찾고, 조각은 원문 그대로이며, 다시 열어도 같음', async () => {
  const dir = tmp();
  const open = async () => { const index = new SearchIndex({ dir, safeStorage: fakeSafeStorage() }); await index.open('http://a', 7); return index; };
  let index = await open();
  index.setRooms([{ id: 1, spaceId: 10, title: '기획 방' }]);
  index.put([msg(1, 'Release NOTE 초안'), msg(2, '구축 API 계획'), msg(3, 'İstanbul 출장 Release')]); // 3: 소문자로 바꾸면 길이가 달라지는 글자
  const check = async () => {
    assert.deepEqual(bodies(index.search('release', 10)), [3, 1]);
    assert.equal(index.search('release note', 10)[0].body, 'Release NOTE 초안');
    assert.deepEqual(bodies(index.search('ㄱㅊ api', 10)), [2]);
    assert.deepEqual(await index.find('release', 10), index.search('release', 10));
    assert.deepEqual(await index.find('ㄱㅊ API', 10), index.search('ㄱㅊ API', 10));
  };
  await check();
  index.close();
  index = await open(); // 디스크 기록의 형식은 그대로이고, 소문자 사본은 읽을 때 다시 만듭니다.
  assert.equal(index.count, 3);
  await check();
  index.close();
});

test('#17 찾기(find): 훑는 사이 다른 일에 차례를 넘기고, 새 찾기가 오거나 닫히면 앞의 찾기는 빈 목록으로 끝남', async () => {
  const index = new SearchIndex({ dir: tmp(), safeStorage: fakeSafeStorage({ available: false }), sliceMs: 0 });
  await index.open('http://a', 7);
  index.setRooms([{ id: 1, spaceId: 10, title: '기획 방' }]);
  index.put(Array.from({ length: 3000 }, (_, i) => msg(i + 1, i % 1000 === 0 ? `바늘 ${i}` : `짚더미 ${i}`)));
  let others = 0;
  let beating = true;
  const beat = () => { others += 1; if (beating) setImmediate(beat); };
  setImmediate(beat);
  const found = await index.find('바늘', 10);
  beating = false;
  assert.deepEqual(bodies(found), [2001, 1001, 1]);
  assert.ok(others > 0, '찾는 동안 다른 일이 돌지 못했어요');
  const [first, second] = await Promise.all([index.find('바늘', 10), index.find('짚더미 2999', 10)]);
  assert.deepEqual(first, []); // 뒤에 온 찾기가 앞의 것을 그만두게 합니다.
  assert.deepEqual(bodies(second), [3000]);
  const [primary, popout] = await Promise.all([
    index.find('바늘',10,40,null,() => true),
    index.find('짚더미 2999',10,40,null,() => true),
  ]);
  assert.deepEqual(bodies(primary),[2001,1001,1]);
  assert.deepEqual(bodies(popout),[3000]);
  const closing = index.find('바늘', 10);
  index.close();
  assert.deepEqual(await closing, []);
});

test('#63 원글 미리보기: 첫 줄만, 길면 줄임, 비면 빈 문자열', () => {
  assert.equal(rootLine('\n  첫 줄  \n둘째 줄'), '첫 줄');
  assert.equal(rootLine('가'.repeat(80)), `${'가'.repeat(59)}…`);
  assert.equal(rootLine(''), '');
  assert.equal(rootLine(undefined), '');
});

test('색인: 찾는 글은 한국어 그대로, 번역 칸·작은 게임 정보는 옆에 두어 결과에 돌려줌(기록 다시 읽기·다시 쓰기 뒤에도)', async (t) => {
  const dir = tmp();
  const index = new SearchIndex({ dir, safeStorage: fakeSafeStorage() });
  t.after(() => { index.close(); rmSync(dir, { recursive: true, force: true }); });
  await index.open('http://a', 7);
  index.setRooms([{ id: 1, spaceId: 10, title: '방' }]);
  const l10n = { key: 'games.omok.note.undoOther', params: { name: 'Dana' } };
  const game = { type: 'dice', title: 'lunch', topic: null, labels: ['a'], rolls: [1, 2, 3], players: [{ id: 1 }] };
  index.put([
    msg(1, 'Dana님이 방금 둔 수를 무르자고 해요', { l10n }),
    msg(2, '🎲 주사위: lunch', { meta: { game } }),
    msg(3, '그냥 글', { l10n: { key: 'common.ok' } }), // 허용 영역 밖은 버림
    msg(4, '질문 글', { kind: 'question', meta: { game } }), // 게임 정보는 채팅 글만
    msg(5, '나중에 지울 글 '.repeat(200), { authorId: 9 }),
  ]);
  const check = () => {
    const [note] = index.search('무르자고', 10);
    assert.deepEqual(note.l10n, l10n);
    assert.equal(note.body.includes('무르자고'), true);
    const [dice] = index.search('주사위', 10);
    assert.deepEqual(dice.game, { type: 'dice', title: 'lunch', labels: ['a'] });
    assert.equal(index.search('Dice', 10).length, 0); // 번역 글로는 찾지 않음
    for (const q of ['그냥', '질문']) {
      const [hit] = index.search(q, 10);
      assert.ok(!('l10n' in hit) && !('game' in hit), q);
    }
  };
  check();
  index.flush();
  await index.open('http://a', 7); // 기록 다시 읽기
  check();
  await index.removeAuthors([9]); // 지금 상태만 담아 다시 쓰기
  await index.open('http://a', 7);
  check();
  assert.deepEqual(index.search('나중에 지울', 10), []);
  // 같은 글이 다시 들어오면 번역 칸이 바뀐 것도 반영
  index.put([msg(1, 'Dana님이 방금 둔 수를 무르자고 해요')]);
  assert.ok(!('l10n' in index.search('무르자고', 10)[0]));
});

// 삭제된 방의 이 Mac 자료 정리(electron/roomPurge.mjs): 그 방의 자료만 지우고 다른 방은 그대로 두는지, 별도 창을 닫을 때를 봅니다.
// 실제 저장소들(store·대화 보관소·북마크·내 AI 기록·내 AI 첨부)을 임시 폴더에 두고 씁니다. 조정부의 방 단위 멈춤은 test/roomDrop.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { purgeRoom, dropRoomCopy, sweepLeftCopies, markLeft, LEFT_KEEP_MS, popoutToClose } from '../electron/roomPurge.mjs';
import { ChatStore } from '../electron/chatStore.mjs';
import { Bookmarks } from '../electron/bookmarks.mjs';
import { AiFiles } from '../electron/aiFiles.mjs';
import { configure, setScope, appendLog, readLog, dropLog } from '../electron/privateLog.mjs';

// store.mjs 는 Electron 의 app 을 씁니다. 시험에서는 임시 폴더를 돌려주는 것으로 바꿔 끼웁니다.
const userData = mkdtempSync(join(tmpdir(), 'ohabout-purge-'));
registerHooks({
  resolve: (specifier, context, next) => (specifier === 'electron' ? { url: 'ohabout-test:electron', shortCircuit: true } : next(specifier, context)),
  load: (url, context, next) => (url === 'ohabout-test:electron' ? { format: 'module', source: `export const app = { getPath: () => ${JSON.stringify(userData)}, isPackaged: false };`, shortCircuit: true } : next(url, context)),
});
const { store } = await import('../electron/store.mjs');

const SERVER = 'http://room.test';
const fakeSafe = () => ({
  isEncryptionAvailable: () => true,
  getSelectedStorageBackend: () => 'keychain',
  encryptString: (t) => Buffer.from([...Buffer.from(t, 'utf8')].reverse()),
  decryptString: (b) => Buffer.from([...b].reverse()).toString('utf8'),
});
const saved = () => JSON.parse(readFileSync(join(userData, 'config.json'), 'utf8'));

test('store.dropRoom: 그 방의 상태만 통째로 지우고 다른 방·다른 계정의 것은 그대로', () => {
  store.setScope('a');
  store.setRoom(7, { folder: '/work/seven', claudeSessionId: 's7', autoAnswer: true, aiChosen: true, flow: { live: true } });
  store.setRoom(8, { folder: '/work/eight', codexThreadId: 't8' });
  store.setScope('b');
  store.setRoom(7, { folder: '/other/seven' });
  store.setScope('a');
  assert.equal(store.dropRoom(7), true);
  assert.deepEqual(store.room(7), {});
  assert.deepEqual(store.room(8), { folder: '/work/eight', codexThreadId: 't8' });
  assert.deepEqual(saved().rooms, { a: { 8: { folder: '/work/eight', codexThreadId: 't8' } }, b: { 7: { folder: '/other/seven' } } }); // 디스크에도
  assert.equal(store.dropRoom(7), false); // 이미 없음
  assert.equal(store.dropRoom('__proto__'), false);
  store.setScope('');
  assert.equal(store.dropRoom(8), false); // 로그아웃 상태에서는 지우지 않음
  store.setScope('a');
  assert.deepEqual(store.room(8), { folder: '/work/eight', codexThreadId: 't8' });
});

test('store.onlyAccount: 이 Mac 에 자료를 남긴 계정이 지금 계정 하나일 때만 참', () => {
  const kept = ['rooms', 'prefsByScope', 'handled'].map((key) => [key, store.get(key)]);
  for (const [key] of kept) store.set(key, {});
  store.setScope('one');
  assert.equal(store.onlyAccount(), false, '처음 로그인: 아직 칸이 없음');
  store.setScopedPrefs({ defaultAi: 'codex' });
  assert.equal(store.onlyAccount(), true);
  store.setScope('two');
  assert.equal(store.onlyAccount(), false);
  store.setScope('');
  assert.equal(store.onlyAccount(), false, '로그아웃');
  store.set('handled', { two: ['x'] });
  store.setScope('one');
  assert.equal(store.onlyAccount(), false, '처리한 질문만 남긴 계정도 셈');
  for (const [key, value] of kept) store.set(key, value || {});
});

test('삭제된 방 정리: 대화·북마크·내 AI 기록과 첨부·방별 상태를 지우고 승인 대기를 닫음. 다른 방의 자료는 그대로', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-purge-data-'));
  store.setScope('purge');
  const chats = new ChatStore({ dir: join(dir, 'chats'), safeStorage: fakeSafe(), flushMs: 5 });
  await chats.open(SERVER, 1);
  for (const room of [7, 8]) for (const id of [1, 2]) chats.put(room, room * 10 + id, { by: 1, mid: `m${room}${id}`, rev: 0, text: `방 ${room}의 글 ${id}` });
  store.set('bookmarkRefs', { [JSON.stringify([SERVER, 1])]: [{ roomId: 7, messageId: 71 }, { roomId: 8, messageId: 81 }] });
  const bookmarks = new Bookmarks({ store, request: async () => ({}), session: () => ({ serverUrl: SERVER, userId: 1 }) });
  configure({ dir: join(dir, 'logs'), safeStorage: fakeSafe() });
  await setScope(SERVER, 1);
  appendLog(7, { type: 'me', text: '지울 방에서 물어본 것' });
  appendLog(8, { type: 'me', text: '남길 방에서 물어본 것' });
  const aiFiles = new AiFiles(join(dir, 'ai-files'));
  aiFiles.setScope(SERVER, 1);
  for (const room of [7, 8]) aiFiles.commit(room, [aiFiles.stage(room, { name: 'a.txt', bytes: Buffer.from('내용') }).id]);
  const fileDirs = [7, 8].map((room) => aiFiles.roomDir(room));
  assert.deepEqual(fileDirs.map((d) => existsSync(d)), [true, true]);
  store.setRoom(7, { folder: '/work/seven', claudeSessionId: 's7', autoAnswer: true, aiChosen: true, flow: { live: true, stopped: true } });
  store.setRoom(8, { folder: '/work/eight', autoAnswer: false });

  // 승인 대기: 지울 방의 승인·선택 창은 닫고(거절·답 없음), 다른 방의 것은 그대로
  const answers = [];
  const approvals = new Map([
    [1, { item: { id: 1, roomId: 7 }, finish: (...a) => answers.push([1, ...a]) }],
    [2, { item: { id: 2, roomId: 7, choice: true }, finish: (...a) => answers.push([2, ...a]) }],
    [3, { item: { id: 3, roomId: 8 }, finish: (...a) => answers.push([3, ...a]) }],
  ]);
  const searchCalls = [];
  const search = { clearRoom: (...a) => searchCalls.push(a) };
  const dropped = [];
  let release;
  const orchestrator = { dropRoom: (roomId) => { dropped.push(roomId); return new Promise((r) => { release = r; }); } };
  const changed = [];
  const done = purgeRoom(7, { orchestrator, approvals, chats, search, bookmarks, logs: { dropLog }, aiFiles, store, onBookmarks: (refs) => changed.push(refs) });

  // 첫 정리는 바로 끝남
  assert.deepEqual(dropped, [7]);
  assert.deepEqual(answers, [[1, 'deny', 'abort'], [2, null, 'abort']]);
  assert.deepEqual([chats.get(7, 71), chats.get(7, 72)], [null, null]);
  assert.deepEqual([chats.get(8, 81)?.text, chats.get(8, 82)?.text], ['방 8의 글 1', '방 8의 글 2']);
  assert.deepEqual(searchCalls, [[7, Number.MAX_SAFE_INTEGER]]);
  assert.deepEqual(bookmarks.refs().map((r) => [r.roomId, r.messageId]), [[8, 81]]);
  assert.equal(changed.length, 1);
  assert.deepEqual([readLog(7), readLog(8).map((x) => x.text)], [[], ['남길 방에서 물어본 것']]);
  const logDir = readdirSync(join(dir, 'logs'), { recursive: true }).map(String).filter((n) => /room-\d+\.bin$/.test(n)).map((n) => n.split('/').pop());
  assert.deepEqual(logDir, ['room-8.bin']); // 지운 방의 기록은 빈 파일도 남지 않음
  assert.deepEqual(fileDirs.map((d) => existsSync(d)), [false, true]);
  assert.deepEqual([store.room(7), store.room(8)], [{}, { folder: '/work/eight', autoAnswer: false }]);

  // 멈추는 작업이 끝나기 전에 남긴 것(세션 번호·기록 줄)은 그 방의 줄이 끝난 뒤 한 번 더 지움
  store.setRoom(7, { claudeSessionId: 'late' });
  appendLog(7, { type: 'error', text: '늦게 남은 줄' });
  release();
  await done;
  assert.deepEqual([store.room(7), readLog(7)], [{}, []]);
  assert.deepEqual(store.room(8), { folder: '/work/eight', autoAnswer: false });
  assert.equal(readLog(8).length, 1);
  chats.flush();
  await setScope(null, null);
});

test('삭제된 방 정리: 그사이 계정이 바뀌었으면 두 번째 정리는 하지 않고, 방 번호가 아니면 아무것도 하지 않음', async () => {
  store.setScope('first');
  store.setRoom(5, { folder: '/a' });
  const calls = [];
  let release;
  let same = true;
  const deps = {
    orchestrator: { dropRoom: () => new Promise((r) => { release = r; }) }, approvals: new Map(),
    chats: { clearRoom: () => calls.push('chats'), flush() {} }, search: { clearRoom() {} }, bookmarks: { dropRoom: () => null },
    logs: { dropLog: () => calls.push('logs') }, aiFiles: { clearRoom() {} }, store, sameScope: () => same,
  };
  const done = purgeRoom(5, deps);
  assert.deepEqual(calls, ['chats', 'logs']);
  // 다른 계정으로 바뀜: 같은 번호의 방(다른 서버일 수 있음)을 지우지 않습니다.
  store.setScope('second');
  store.setRoom(5, { folder: '/b' });
  same = false;
  release();
  await done;
  assert.deepEqual(calls, ['chats', 'logs']);
  assert.deepEqual(store.room(5), { folder: '/b' });
  for (const bad of [0, -1, 1.5, '7', null, Number.MAX_VALUE]) await purgeRoom(bad, { ...deps, orchestrator: { dropRoom: () => assert.fail('부르면 안 됨') } });
});

test('내가 직접 나간 방 정리: 그 방의 대화 사본(글·첨부·찾기 색인·북마크)만 바로 지우고, 내 AI 기록·방별 설정과 다른 방의 자료는 그대로', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-left-data-'));
  store.setScope('left');
  const chats = new ChatStore({ dir: join(dir, 'chats'), safeStorage: fakeSafe(), flushMs: 5 });
  await chats.open(SERVER, 1);
  for (const room of [7, 8, 9]) chats.put(room, room * 10, { by: 1, mid: `m${room}`, rev: 0, text: `방 ${room}의 글`, files: [{ id: `f${room}`, key: 'k' }] });
  for (const room of [7, 8, 9]) chats.writeFile(`f${room}`, Buffer.from(`방 ${room}의 잠긴 첨부`));
  store.set('bookmarkRefs', { [JSON.stringify([SERVER, 1])]: [{ roomId: 7, messageId: 70 }, { roomId: 8, messageId: 80 }] });
  const bookmarks = new Bookmarks({ store, request: async () => ({}), session: () => ({ serverUrl: SERVER, userId: 1 }) });
  store.setRoom(7, { folder: '/work/seven', claudeSessionId: 's7' });
  const searchCalls = [];
  const changed = [];
  const deps = { chats, search: { clearRoom: (...a) => searchCalls.push(a) }, bookmarks, onBookmarks: (refs) => changed.push(refs) };
  // 내가 7번 방에서 나감
  dropRoomCopy(7, deps);
  assert.deepEqual([chats.get(7, 70), chats.hasFile('f7')], [null, false]);
  assert.deepEqual([chats.get(8, 80).text, chats.hasFile('f8')], ['방 8의 글', true]);
  assert.deepEqual(searchCalls, [[7, Number.MAX_SAFE_INTEGER]]);
  assert.deepEqual(changed.at(-1).map((r) => r.roomId), [8]);
  assert.deepEqual(store.room(7), { folder: '/work/seven', claudeSessionId: 's7' }); // 폴더·세션 같은 방별 설정은 남김(다시 초대받으면 이어 씀)
  dropRoomCopy('7', deps); // 방 번호가 아니면 아무것도 하지 않음
  dropRoomCopy(0, deps);
  // 디스크에도 남지 않음: 같은 폴더로 다시 열어 봄
  chats.close();
  const again = new ChatStore({ dir: join(dir, 'chats'), safeStorage: fakeSafe() });
  await again.open(SERVER, 1);
  assert.deepEqual([again.get(7, 70), again.get(9, 90).text, again.get(8, 80).text], [null, '방 9의 글', '방 8의 글']);
  again.close();
});

test('빠진 방의 사본: 방 서버가 없는 방이라고 분명히 답했을 때만 표시하고, 7일 뒤에 지우며, 그 사이 다시 구성원이 되면 그대로 둠', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-sweep-data-'));
  store.setScope('sweep');
  const chats = new ChatStore({ dir: join(dir, 'chats'), safeStorage: fakeSafe(), flushMs: 5 });
  await chats.open(SERVER, 1);
  for (const room of [7, 8, 9, 10]) chats.put(room, room * 10, { by: 1, mid: `m${room}`, rev: 0, text: `방 ${room}의 옛 글(서버에는 본문 없음)` });
  const bookmarks = { dropRoom: () => null };
  const searchCalls = [];
  const DAY = 24 * 3600e3;
  const T0 = Date.UTC(2026, 10, 17);
  const marks = {};
  const answers = new Map(); // 방 번호 → 방 서버의 답
  const asked = [];
  const sweep = (joined, now) => sweepLeftCopies(joined, { chats, search: { clearRoom: (...a) => searchCalls.push(a) }, bookmarks, marks, now, check: async (id) => { asked.push(id); const a = answers.get(id); if (a === 'throw') throw new Error('연결 끊김'); return a || 'unknown'; } });
  const kept = () => [7, 8, 9, 10].filter((id) => chats.get(id, id * 10));

  // (a) 목록에는 없지만(목록 두 개를 받는 사이 보관이 풀림) 따로 물으면 구성원: 아무것도 하지 않음
  answers.set(7, 'member');
  // (b) 요청 실패·그 밖의 답: 아무것도 하지 않음
  answers.set(8, 'throw');
  answers.set(9, 'unknown');
  let out = await sweep([10], T0);
  assert.deepEqual([out.dropped, out.marked, out.changed, kept(), { ...marks }], [[], [], false, [7, 8, 9, 10], {}]);
  assert.deepEqual(asked.sort(), [7, 8, 9]); // 목록에 있는 방은 묻지 않음
  // 방 서버가 9번 방이 없다고(404 no_room) 분명히 답함: 바로 지우지 않고 표시만
  answers.set(9, 'gone');
  out = await sweep([10], T0);
  assert.deepEqual([out.dropped, out.marked, kept(), { ...marks }], [[], [9], [7, 8, 9, 10], { 9: T0 }]);
  // 7일 전에는 지우지 않고, 처음 표시한 때도 그대로
  out = await sweep([10], T0 + LEFT_KEEP_MS - 1);
  assert.deepEqual([out.dropped, out.changed, kept(), marks[9]], [[], false, [7, 8, 9, 10], T0]);
  // 그 사이 다시 구성원이 됨(목록에 다시 나타남): 표시를 풀고 사본은 그대로
  out = await sweep([9, 10], T0 + 3 * DAY);
  assert.deepEqual([out.unmarked, kept(), { ...marks }], [[9], [7, 8, 9, 10], {}]);
  // 다시 빠짐: 새로 표시한 때부터 7일을 다시 셈
  out = await sweep([10], T0 + 4 * DAY);
  assert.deepEqual(marks[9], T0 + 4 * DAY);
  out = await sweep([10], T0 + 8 * DAY);
  assert.deepEqual([out.dropped, kept()], [[], [7, 8, 9, 10]]);
  // 시계가 되돌아가 표시가 앞날이 됨: 지우지 않고 지금으로 다시 적음
  out = await sweep([10], T0 + 1 * DAY);
  assert.deepEqual([out.dropped, marks[9], kept()], [[], T0 + 1 * DAY, [7, 8, 9, 10]]);
  // 7일이 지났어도 그때 방 서버의 답이 '없는 방'이 아니면(요청 실패) 지우지 않음
  answers.set(9, 'throw');
  out = await sweep([10], T0 + 9 * DAY);
  assert.deepEqual([out.dropped, kept()], [[], [7, 8, 9, 10]]);
  // 7일이 지났고 지금도 없는 방: 그 방의 사본만 지우고 표시를 거둠. 다른 방은 그대로
  answers.set(9, 'gone');
  out = await sweep([10], T0 + 9 * DAY);
  assert.deepEqual([out.dropped, kept(), { ...marks }, searchCalls], [[9], [7, 8, 10], {}, [[9, Number.MAX_SAFE_INTEGER]]]);
  // 방 서버가 "빠졌다"고 알린 방(다른 기기에서 나감, 공간에서 빠짐)도 표시만: markLeft
  assert.equal(markLeft(marks, 8, T0), true);
  assert.equal(markLeft(marks, 8, T0 + DAY), false); // 처음 표시한 때를 그대로
  assert.equal(markLeft(marks, 0, T0), false);
  assert.deepEqual([kept(), marks[8]], [[7, 8, 10], T0]);
  // 목록이나 물어볼 함수가 없으면 아무것도 하지 않음
  assert.deepEqual((await sweepLeftCopies(null, { chats, marks, check: async () => 'gone' })).dropped, []);
  assert.deepEqual((await sweepLeftCopies([10], { chats, marks })).dropped, []);
  chats.close();
});

test('별도 창을 닫을 때: 그 방이 삭제됐거나 내가 그 방에서 나갔을 때만', () => {
  assert.equal(popoutToClose({ type: 'rooms.changed', removed: 7, deleted: true, mine: true }, 1), 7);
  assert.equal(popoutToClose({ type: 'rooms.changed', removed: 7, deleted: true }, 1), 7); // 같은 계정의 다른 기기·다른 사람이 지움
  assert.equal(popoutToClose({ type: 'event', roomId: 7, event: 'member.changed', data: { left: 1, memberCount: 2 } }, 1), 7); // 내가 나감(공간에서 빠진 것 포함)
  // 닫지 않는 것: 보관·비공개로 바뀜(구성원이면 계속 봄), 남이 나감, 구성원 정보만 바뀜, 로그인 전
  assert.equal(popoutToClose({ type: 'rooms.changed', removed: 7, archived: true }, 1), null);
  assert.equal(popoutToClose({ type: 'rooms.changed', removed: 7 }, 1), null);
  assert.equal(popoutToClose({ type: 'event', roomId: 7, event: 'member.changed', data: { left: 2 } }, 1), null);
  assert.equal(popoutToClose({ type: 'event', roomId: 7, event: 'member.changed', data: { member: { userId: 1 } } }, 1), null);
  assert.equal(popoutToClose({ type: 'event', roomId: 7, event: 'member.changed', data: { left: undefined } }, undefined), null);
  assert.equal(popoutToClose(null, 1), null);
  // 메인 프로세스: 방 서버의 알림마다 이 규칙으로 창을 닫고, 삭제는 전용 정리를 부름
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /if \(raw\.type === 'rooms\.changed' && raw\.deleted && raw\.mine\) purgeLocalRoom\(raw\.removed\);/);
  assert.match(main, /const gone = popoutToClose\(raw, orchestrator\.me\?\.id\);\n\s*if \(gone\) closeRoomWindow\(gone\);/);
  assert.match(main, /await content\.request\('DELETE', `\/api\/rooms\/\$\{roomId\}`\);\n\s*purgeLocalRoom\(roomId\);\n\s*closeRoomWindow\(roomId\);/);
  // 1:1 대화 나가기는 지금처럼 대화·색인·북마크만(구성원 그대로라 폴더·세션은 남김)
  assert.match(main, /if \(raw\.type === 'room\.cleared'\) clearLocalRoom\(raw\.roomId, raw\.fromId\);/);
});

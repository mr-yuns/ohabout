// 스레드 모아 보기: 내가 원글을 썼거나, 답글을 달았거나, 답글에서 나를 멘션한 스레드를 모읍니다(electron/threads.mjs). 알림 목록은 방 서버의 새 답글 스레드에서 이 Mac 이 숨긴 것만 걸러요(src/lib/useAlertSources.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Threads, relatedThreads } from '../electron/threads.mjs';
import { KeptSave } from '../electron/keptSave.mjs';

const ME = 1;
const SCOPE = JSON.stringify(['https://one.example', ME]);
const setup = () => {
  const data = {};
  let scope = { serverUrl: 'https://one.example', userId: ME };
  const store = { get: (k) => data[k], set: (k, v) => { data[k] = v; } };
  const t = new Threads({ store, session: () => scope });
  return { t, data, setScope: (s) => { scope = s; } };
};

test('관련된 스레드: 원글을 썼거나 답글을 달았거나 답글에서 나를 멘션한 스레드만', () => {
  const found = relatedThreads([
    { roomId: 2, id: 11, threadId: 10, authorId: ME, meta: {} }, // 내가 단 답글
    { roomId: 2, id: 21, threadId: 20, authorId: 2, meta: { mentions: [ME] } }, // 답글에서 나를 멘션
    { roomId: 2, id: 31, threadId: 30, authorId: 2, meta: {}, followers: [ME, 3] }, // 내가 원글 작성자·앞서 답글 단 사람(서버가 알린 followers)
    { roomId: 2, id: 41, threadId: 40, authorId: 2, meta: { mentions: [3] }, followers: [3] }, // 나와 상관없는 답글
    { roomId: 2, id: 51, threadId: 50, authorId: ME, meta: {}, deleted: true }, // 지운 글은 보지 않음
    { roomId: 2, id: 60, authorId: ME, thread: { count: 2, participants: [2] } }, // 내 원글에 답글이 달림
    { roomId: 2, id: 70, authorId: 2, thread: { count: 1, participants: [ME] } }, // 남의 원글에 내가 답글을 담
    { roomId: 2, id: 80, authorId: ME, thread: null }, // 답글 없는 내 원글은 아직 스레드가 아님
    { roomId: 2, id: 90, authorId: 2, thread: { count: 3, participants: [3] } },
    { roomId: 5, id: 101, threadId: 100, authorId: ME, meta: {} }, // 다른 채널의 스레드는 그 채널 번호로
  ], ME);
  assert.deepEqual(found, [
    { roomId: 2, threadId: 10, strong: true }, { roomId: 2, threadId: 20, strong: true }, { roomId: 2, threadId: 30, strong: false },
    { roomId: 2, threadId: 60, strong: false }, { roomId: 2, threadId: 70, strong: false }, { roomId: 5, threadId: 100, strong: true },
  ]);
});

test('서버·계정별로 방·스레드 번호만 저장하고 본문은 저장하지 않음', () => {
  const s = setup();
  assert.equal(s.t.note([{ roomId: 2, threadId: 10, strong: true }]), true);
  assert.equal(s.t.note([{ roomId: 2, threadId: 10, strong: false }]), false); // 이미 있으면 다시 쓰지 않음
  assert.deepEqual(s.data.threadRefs[SCOPE], [{ roomId: 2, threadId: 10 }]);
  s.setScope({ serverUrl: 'https://one.example', userId: 2 });
  assert.deepEqual(s.t.refs(), []);
  s.setScope(null);
  assert.equal(s.t.note([{ roomId: 2, threadId: 11, strong: true }]), false); // 로그인 전에는 적지 않음
  assert.throws(() => s.t.unfollow(2, 10), /로그인/);
});

test('숨기기(팔로우 끊기): 숨긴 목록에 들고, 남의 답글로는 풀리지 않으며, 내가 새로 답하거나 멘션되면 풀림', () => {
  const s = setup();
  s.t.note([{ roomId: 2, threadId: 10, strong: false }]);
  s.t.unfollow(2, 10);
  assert.deepEqual(s.t.hidden(), [{ roomId: 2, threadId: 10 }]);
  s.t.note([{ roomId: 2, threadId: 10, strong: false }], { live: true }); // 남이 단 새 답글
  s.t.note([{ roomId: 2, threadId: 10, strong: true }]); // 예전에 내가 단 답글을 다시 읽음(새 일이 아님)
  assert.deepEqual(s.t.hidden(), [{ roomId: 2, threadId: 10 }]);
  assert.equal(s.t.note([{ roomId: 2, threadId: 10, strong: true }], { live: true }), true); // 방금 내가 답글을 달거나 멘션됨
  assert.deepEqual(s.t.hidden(), []);
  s.setScope(null);
  assert.deepEqual(s.t.hidden(), [], '로그인 전에는 빈 목록');
  assert.throws(() => s.t.unfollow(2, 0));
});

test('방 정리·1:1 대화 나가기·내 자료 지우기 때 그 기록도 지움', async () => {
  const { dropRoomCopy } = await import('../electron/roomPurge.mjs');
  const s = setup();
  s.t.note([{ roomId: 2, threadId: 10, strong: true }, { roomId: 2, threadId: 20, strong: true }]);
  s.t.unfollow(2, 30); // 끊은 표시도 함께 지움
  s.t.note([{ roomId: 5, threadId: 50, strong: true }]);
  assert.deepEqual(s.t.dropRoom(2, 15).map((r) => `${r.roomId}:${r.threadId}`).sort(), ['2:20', '2:30', '5:50']); // 1:1 대화 나가기: 그 번호까지의 원글
  assert.equal(s.t.dropRoom(9, 100), null);
  let told = 0;
  const noop = { clearRoom() {}, flush() {} };
  dropRoomCopy(2, { chats: noop, search: noop, bookmarks: { dropRoom: () => null }, threads: s.t, onThreads: () => { told += 1; } });
  assert.deepEqual(s.t.refs(), [{ roomId: 5, threadId: 50 }]);
  assert.equal(told, 1);
  s.t.clear();
  assert.deepEqual(s.t.refs(), []);
  assert.deepEqual(s.data.threadRefs, {});
});

test('메인 프로세스가 내 자료 지우기와 채널 비우기에 스레드 기록 정리를 붙임', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const wipe = main.slice(main.indexOf("handle('local:wipe'"), main.indexOf("handle('api'"));
  assert.match(wipe, /threads\.clear\(\)/);
  const clearRoom = main.slice(main.indexOf('function clearLocalRoom'), main.indexOf("handle('room:clear'"));
  assert.match(clearRoom, /threads\.dropRoom\(roomId, upTo\)/);
  assert.match(main, /roomCopyDeps = \(\) => \(\{[^\n]*threads, onThreads/);
});

test('상한으로 자를 때 최근 활동을 남기고, 끊은 표시는 따로 남아 끊은 스레드가 돌아오지 않음', () => {
  const s = setup();
  const has = (id) => s.t.refs().find((r) => r.roomId === 1 && r.threadId === id);
  s.t.note([{ roomId: 1, threadId: 10000, strong: false }], { live: true }); // 방금 답글이 달린 스레드
  s.t.note([{ roomId: 1, threadId: 9999, strong: false }]);
  s.t.unfollow(1, 9999);
  for (let id = 5000; id > 4500; id -= 1) s.t.note([{ roomId: 2, threadId: id, strong: false }]); // 지난 글 채우기가 옛 스레드 500개를 적음
  assert.ok(has(10000), '최근 스레드가 밀려남');
  assert.equal(has(9999)?.off, true);
  s.t.note([{ roomId: 1, threadId: 9999, strong: true }]); // 그 채널을 다시 읽음
  assert.equal(has(9999)?.off, true);
  assert.equal(s.t.refs().filter((r) => !r.off).length, 500);
});

test('디스크가 가득 차 적지 못해도 목록에서 뺀 스레드는 빠져 있고, 그것만 한 번 말함', async () => {
  const data = {}, lost = [], settle = () => new Promise((r) => { setTimeout(r, 5); });
  const kept = new KeptSave({ onLost: () => lost.push('저장하지 못했어요.'), waits: [1e6] });
  const store = { get: (k) => data[k], set: (k, v, press) => { data[k] = v; return kept.keep('config', () => { throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC', syscall: 'write' }); }, { press }); } }; // store.mjs 와 같음
  const th = new Threads({ store, session: () => ({ serverUrl: 'https://one.example', userId: ME }) });
  assert.equal(th.note([{ roomId: 2, threadId: 10, strong: true }]), true, '새로 낀 스레드는 화면에 알리게 바뀜으로 답함');
  th.unfollow(2, 10);
  th.unfollow(2, 10);
  await settle();
  assert.deepEqual([th.hidden(), lost], [[{ roomId: 2, threadId: 10 }], ['저장하지 못했어요.']]);
  assert.deepEqual(th.dropRoom(2), []);
  await settle();
  assert.equal(lost.length, 1);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /new Bookmarks\(\{[^;]*?onLost: \(e\) => sayLost\(e\)/);
  assert.match(main, /\nkept\.onLost = sayLost;/);
  assert.match(main, /function sayLost\(e\) \{\n[^\n]*\n  send\('ai:notice', \{ roomId: null, text: t\('core\.sealed\.stale'\), tone: 'error' \}\);/);
});

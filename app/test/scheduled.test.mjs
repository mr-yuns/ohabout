// 예약 전송(electron/scheduled.mjs, src/lib/scheduled.js): 일반 메시지만 받고, 서버·계정별로 잠가 두며, 같은 예약을 두 번 꺼내지 않고,
// 보내다 꺼진 것은 같은 clientId 로 다시 보내는지 봅니다. 시험은 임시 폴더와 가짜 safeStorage 를 씁니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runInNewContext } from 'node:vm';
import { Scheduled, cleanPayload, checkAt, dueItems, nextWake, afterFailure, restoreOnLoad, sentLate, itemView, MAX_TRIES, RETRY_MS, LATE_MS } from '../electron/scheduled.mjs';
import { dropRoomCopy } from '../electron/roomPurge.mjs';
import { scheduleChoices, scheduleBlock, roomScheduled, scheduledLine, lateLine } from '../src/lib/scheduled.js';

const NOW = Date.parse('2026-11-23T05:00:00Z');
const iso = (ms) => new Date(ms).toISOString();
const SERVER = 'https://one.example';
const fakeSafe = () => ({
  isEncryptionAvailable: () => true,
  getSelectedStorageBackend: () => 'keychain',
  encryptString: (t) => Buffer.from([...Buffer.from(t, 'utf8')].reverse()),
  decryptString: (b) => Buffer.from([...b].reverse()).toString('utf8'),
});
const chat = (body = '내일 회의는 10시예요 @민지', extra = {}) => ({ kind: 'chat', body, mentions: [7], files: [], meta: {}, ...extra });
const fresh = async (userId = 1) => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-scheduled-'));
  const s = new Scheduled({ dir, safeStorage: fakeSafe() });
  assert.equal(await s.open(SERVER, userId), true);
  return { s, dir };
};
const filesUnder = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((d) => d.isFile()).map((d) => join(d.parentPath ?? d.path, d.name));

test('시각 고르기: 20분 뒤·내일 오전 9시·다음 주 월요일 오전 9시(다시 알림과 같은 계산)', () => {
  const now = new Date(2026, 10, 23, 14, 0); // 월요일 오후 2시
  const c = scheduleChoices(now);
  assert.deepEqual(c.map((x) => x.label), ['20분 뒤', '내일 오전 9시', '다음 주 월요일 오전 9시']);
  assert.equal(c[0].at.getTime(), now.getTime() + 20 * 60e3);
  assert.deepEqual([c[1].at.getDate(), c[1].at.getHours()], [24, 9]);
  assert.deepEqual([c[2].at.getDay(), c[2].at.getDate(), c[2].at.getHours()], [1, 30, 9]); // 오늘이 월요일이어도 다음 주
});

test('질문·첨부·답장을 쓰는 중이면 예약하지 않고 까닭을 알림. 일반 메시지는 막지 않음', () => {
  assert.match(scheduleBlock({ asking: true }), /질문/);
  assert.match(scheduleBlock({ files: 1 }), /첨부/);
  assert.match(scheduleBlock({ reply: true }), /답장/);
  assert.equal(scheduleBlock({}), '');
});

test('보낼 내용: 일반 메시지의 칸(멘션·전체 멘션·AI 멘션)만 남기고, 질문·첨부·스레드 답글·답장은 받지 않음', () => {
  const out = cleanPayload({ ...chat(' @민지 확인 부탁해요 '), mentions: [7, 7, -1, 'x'], meta: { mentionAll: true, aiMentions: [9], secret: 'x' }, targetUserId: 3, clientId: 'cabcdefgh' }, 20000);
  assert.deepEqual(out, { kind: 'chat', body: '@민지 확인 부탁해요', mentions: [7], files: [], meta: { mentionAll: true, aiMentions: [9] } });
  // 글을 쓸 때의 이름: 본문에 나오는 것만(보내기 전에 그 사람이 이름을 바꿔도 누구인지 알아봐요)
  assert.deepEqual(cleanPayload(chat('@민지 봐요', { names: { 7: '민지', 8: '안나와요', x: '민지', 9: 3 } }), 20000).names, { 7: '민지' });
  assert.throws(() => cleanPayload(chat('질문', { kind: 'question' }), 20000), /일반 메시지/);
  assert.throws(() => cleanPayload(chat('첨부', { files: ['f1'] }), 20000), /첨부/);
  assert.throws(() => cleanPayload(chat('스레드', { threadId: 4 }), 20000), /스레드/);
  assert.throws(() => cleanPayload(chat('답장', { meta: { replyTo: 4 } }), 20000), /답장/);
  assert.throws(() => cleanPayload(chat('   '), 20000), /비어/);
  assert.throws(() => cleanPayload(chat('가'.repeat(11)), 10), /길어요/);
});

test('지난 시각·1년 넘은 시각은 받지 않음(고르는 사이 지난 1분은 받음)', () => {
  assert.throws(() => checkAt(iso(NOW - 5 * 60e3), NOW), /시각/);
  assert.throws(() => checkAt(iso(NOW + 400 * 864e5), NOW), /시각/);
  assert.throws(() => checkAt('내일', NOW), /시각/);
  assert.equal(checkAt(iso(NOW - 30e3), NOW), iso(NOW - 30e3));
});

test('본문은 잠가 두고(파일에 평문 없음), 서버·계정마다 따로 열림', async () => {
  const { s, dir } = await fresh(1);
  s.add(2, cleanPayload(chat(), 20000), iso(NOW + 3600e3), NOW);
  for (const f of filesUnder(dir)) assert.doesNotMatch(readFileSync(f).toString('utf8'), /회의는 10시/, f);
  const again = new Scheduled({ dir, safeStorage: fakeSafe() });
  assert.equal(await again.open(SERVER, 1), true);
  assert.deepEqual(again.items().map((x) => x.payload.body), ['내일 회의는 10시예요 @민지']);
  assert.equal(await again.open(SERVER, 2), true); // 다른 계정
  assert.deepEqual(again.items(), []);
  assert.equal(await again.open('https://two.example', 1), true); // 다른 서버의 같은 번호
  assert.deepEqual(again.items(), []);
  again.close();
  assert.equal(again.scopeId, null);
  assert.throws(() => again.add(2, cleanPayload(chat(), 20000), iso(NOW + 60e3), NOW), /로그인/);
});

test('다른 계정 폴더의 파일을 끼워 넣으면 열지 않고 덮어쓰지도 않음', async () => {
  const { s, dir } = await fresh(1);
  s.add(2, cleanPayload(chat(), 20000), iso(NOW + 3600e3), NOW);
  const other = new Scheduled({ dir, safeStorage: fakeSafe() });
  await other.open(SERVER, 2);
  other.add(2, cleanPayload(chat('다른 사람'), 20000), iso(NOW + 3600e3), NOW);
  const mine = join(Scheduled.scopeDir(dir, SERVER, 1), 'scheduled.bin');
  const theirs = readFileSync(join(Scheduled.scopeDir(dir, SERVER, 2), 'scheduled.bin'));
  writeFileSync(mine, theirs);
  const again = new Scheduled({ dir, safeStorage: fakeSafe() });
  assert.equal(await again.open(SERVER, 1), false);
  assert.deepEqual(readFileSync(mine), theirs);
});

test('시각이 된 것만 한 번 꺼내고(보내는 중으로 적음), 다음 시각은 기다리는 것 가운데 가장 이른 것', async () => {
  const { s } = await fresh();
  const a = s.add(2, cleanPayload(chat('하나'), 20000), iso(NOW + 60e3), NOW);
  s.add(2, cleanPayload(chat('둘'), 20000), iso(NOW + 3600e3), NOW);
  assert.equal(nextWake(s.items()), NOW + 60e3);
  assert.equal(s.claimNext(NOW + 120e3).id, a.id);
  assert.equal(s.claimNext(NOW + 120e3), null); // 여러 번 깨어나도(타이머·연결·지금 보내기) 같은 것을 두 번 꺼내지 않음
  assert.equal(s.get(a.id).state, 'sending');
  assert.equal(nextWake(s.items()), NOW + 3600e3);
});

test('보내는 중에 앱이 꺼지면 다음에 켤 때 같은 식별자(clientId)로 다시 보냄', async () => {
  const { s, dir } = await fresh();
  const a = s.add(2, cleanPayload(chat(), 20000), iso(NOW + 60e3), NOW);
  s.claimNext(NOW + 120e3);
  const again = new Scheduled({ dir, safeStorage: fakeSafe() });
  await again.open(SERVER, 1);
  assert.deepEqual(again.items().map((x) => [x.id, x.state]), [[a.id, 'waiting']]);
  assert.deepEqual(dueItems(again.items(), NOW + 120e3).map((x) => x.id), [a.id]);
  assert.match(a.id, /^[A-Za-z0-9_-]{8,64}$/); // 방 서버가 받는 clientId 모양
  assert.deepEqual(restoreOnLoad([{ bad: true }]), []);
});

test('실패: 끊김은 셈하지 않고 기다림, 서버가 바쁘면 1분 뒤 다시, 여러 번 닿지 않거나 거절되면 보내지 못함', () => {
  const item = { id: 'sabcdefgh', roomId: 2, at: iso(NOW), state: 'sending', tries: 0, payload: chat() };
  assert.deepEqual(afterFailure(item, { code: 'offline', status: 0 }, NOW, false), { ...item, state: 'waiting', tryAfter: 0 });
  const busy = afterFailure(item, { status: 503, message: '바빠요' }, NOW, true);
  assert.deepEqual([busy.state, busy.tries, busy.tryAfter], ['waiting', 1, NOW + RETRY_MS]);
  assert.deepEqual(dueItems([busy], NOW + 1000), []); // 기다리는 동안은 꺼내지 않음
  assert.equal(nextWake([busy]), NOW + RETRY_MS);
  const last = afterFailure({ ...item, tries: MAX_TRIES - 1 }, { status: 503 }, NOW, true);
  assert.equal(last.state, 'failed');
  const denied = afterFailure(item, { status: 403, message: '이 채널에 메시지를 보낼 수 없어요.' }, NOW, true);
  assert.deepEqual([denied.state, denied.error], ['failed', '이 채널에 메시지를 보낼 수 없어요.']);
});

test('정한 시각보다 5분 넘게 늦게 보냈으면 늦게 보낸 것', () => {
  assert.equal(sentLate({ at: iso(NOW) }, NOW + LATE_MS + 1), true);
  assert.equal(sentLate({ at: iso(NOW) }, NOW + 30e3), false);
});

test('채널 정리·내 자료 지우기: 그 채널의 예약만 지우거나 모두 지움', async () => {
  const { s, dir } = await fresh();
  s.add(2, cleanPayload(chat('둘'), 20000), iso(NOW + 60e3), NOW);
  s.add(5, cleanPayload(chat('다섯'), 20000), iso(NOW + 60e3), NOW);
  assert.equal(s.dropRoom(2), true);
  assert.equal(s.dropRoom(2), false);
  assert.deepEqual(s.items().map((x) => x.roomId), [5]);
  s.wipe();
  assert.deepEqual(s.items(), []);
  const again = new Scheduled({ dir, safeStorage: fakeSafe() });
  await again.open(SERVER, 1);
  assert.deepEqual(again.items(), []);
});

test('방 정리·채널 나가기(dropRoomCopy)는 그 채널의 예약도 지우고 화면에 알림', async () => {
  const { s } = await fresh();
  s.add(2, cleanPayload(chat('둘'), 20000), iso(NOW + 60e3), NOW);
  s.add(5, cleanPayload(chat('다섯'), 20000), iso(NOW + 60e3), NOW);
  const noop = { clearRoom: () => {}, flush: () => {} };
  let told = 0;
  dropRoomCopy(2, { chats: noop, search: noop, bookmarks: { dropRoom: () => null }, scheduled: s, onScheduled: () => { told += 1; } });
  assert.deepEqual([s.items().map((x) => x.roomId), told], [[5], 1]);
});

test('계정이 바뀐 뒤에는 옛 계정의 예약을 고치지 않음', async () => {
  const { s } = await fresh(1);
  const a = s.add(2, cleanPayload(chat(), 20000), iso(NOW + 60e3), NOW);
  const old = s.scopeId;
  await s.open(SERVER, 2);
  assert.equal(s.update(a.id, () => null, old), false);
  assert.equal(s.claimNext(NOW + 120e3), null); // 새 계정에는 옛 계정의 예약이 없음
});

test('화면: 이 채널의 예약만 이른 차례로, 입력칸 위 줄과 늦게 보낸 알림 줄의 글', () => {
  const items = [
    { id: 'b', roomId: 2, at: iso(NOW + 7200e3), text: '둘', state: 'waiting' },
    { id: 'a', roomId: 2, at: iso(NOW + 60e3), text: '하나', state: 'failed' },
    { id: 'c', roomId: 3, at: iso(NOW), text: '셋', state: 'waiting' },
  ];
  assert.deepEqual(roomScheduled(items, 2).map((x) => x.id), ['a', 'b']);
  assert.equal(scheduledLine(roomScheduled(items, 2)), '예약한 메시지 2개 · 보내지 못함 1개');
  assert.equal(scheduledLine([]), '');
  assert.equal(lateLine([]), '');
  assert.equal(lateLine([{ roomTitle: '개발' }, { roomTitle: '개발' }]), '예약한 메시지 2개를 정한 시각보다 늦게 보냈어요 (개발).');
  assert.deepEqual(Object.keys(itemView({ id: 'a', roomId: 2, at: iso(NOW), state: 'waiting', payload: chat() })).sort(), ['at', 'error', 'id', 'roomId', 'state', 'text']);
});

// 앞의 예약을 보내는 사이 "내 자료 지우기"·"1:1 대화 나가기"를 하면, 지운 예약은 나가지 않아야 합니다.
// 메인의 보내기 흐름(fireScheduled)과 같은 순서로 꺼내고 보냅니다: 하나 꺼냄 → 보냄(느린 네트워크) → 그사이 지움 → 다음 것을 꺼냄.
for (const [name, interrupt] of [['내 자료 지우기', (s) => s.wipe()], ['1:1 대화 나가기', (s) => s.dropRoom(2)]]) {
  test(`보내는 사이 ${name}를 하면 아직 꺼내지 않은 예약은 나가지 않음`, async () => {
    const { s } = await fresh();
    s.add(2, cleanPayload(chat('첫째'), 20000), iso(NOW + 60e3), NOW);
    const second = s.add(2, cleanPayload(chat('둘째'), 20000), iso(NOW + 61e3), NOW);
    const sent = [];
    const first = s.claimNext(NOW + 120e3);
    assert.equal(s.get(second.id).state, 'waiting'); // 아직 꺼내지 않은 것은 "보내는 중이라 취소할 수 없어요"에 걸리지 않음
    sent.push(first.payload.body);
    interrupt(s);
    s.update(first.id, () => null);
    for (let item; (item = s.claimNext(NOW + 120e3));) sent.push(item.payload.body);
    assert.deepEqual(sent, ['첫째']);
  });
}

test('메인은 예약을 한 번에 하나씩 꺼내 보내고, 기다림으로 돌아가면 그 흐름을 멈춤', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const fire = main.slice(main.indexOf('function fireScheduled'), main.indexOf('async function sendScheduled'));
  assert.match(fire, /for \(;;\) \{[\s\S]*const item = scheduled\.claimNext\(\);\n\s*if \(!item\) break;[\s\S]*await sendScheduled\(item, scopeId\);[\s\S]*state === 'waiting'\) break;/);
  assert.doesNotMatch(main, /claimDue/);
});

test('연결 직후 보낼 예약이 없어도 이후 예약을 보내며 겹친 실행은 한 번만 보냄', async () => {
  const { s: scheduled } = await fresh();
  const sent = [];
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const source = main.slice(main.indexOf('function fireScheduled'), main.indexOf('async function sendScheduled'));
  const fire = runInNewContext(`${source}\nfireScheduled`, {
    scheduled, scheduledRun: null, conn: { connected: true }, vault: { unlocked: true },
    send() {}, onScheduled() {}, scheduledView: () => scheduled.items().map(itemView),
    appLog: { warn: (_area, message, error) => assert.fail(`${message} ${error}`) },
    sendScheduled: async (item, scopeId) => {
      sent.push(item.id);
      scheduled.update(item.id, () => null, scopeId);
    },
  });

  await fire();
  const item = scheduled.add(2, cleanPayload(chat(), 20000), iso(Date.now()));
  const run = fire();
  assert.equal(fire(), run);
  await run;
  assert.deepEqual(sent, [item.id]);
  assert.deepEqual(scheduled.items(), []);
});

test('예약하지 못하면 예약 창을 닫지 않고 까닭을 그 창에 보임', () => {
  const composer = readFileSync(new URL('../src/components/Composer.jsx', import.meta.url), 'utf8');
  const save = composer.slice(composer.indexOf('async function saveSchedule'), composer.indexOf('const scheduledAct'));
  assert.match(save, /if \(!\(await send\(false, at\)\)\) throw new Error\(/);
  assert.ok(save.indexOf('throw') < save.indexOf('setScheduleOpen(false)'));
  const send = composer.slice(composer.indexOf('async function send('), composer.indexOf('const aiMentions = aiResolved.ids'));
  assert.match(send, /const stop = \(why\) => \{ if \(scheduleAt\) throw new Error\(why\); setMentionError\(why\); \};/);
  assert.match(send, /if \(scheduleAt && \(!canSend \|\| sending\.current\)\) stop\(/);
  assert.match(readFileSync(new URL('../src/dialogs/ScheduleDialog.jsx', import.meta.url), 'utf8'), /catch \(e\) \{\n\s*setError\(e\?\.message/);
});

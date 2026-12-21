// 홈의 세션(채널 없이 혼자 쓰는 내 AI): 조정부의 줄·진행·멈춤·대기열을 타되, 채널 맥락을 싣지 않고 방 서버·내 AI 기록(디스크)에 아무것도 남기지 않습니다.
// 세션·대화 자료는 모두 지어낸 것입니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeServer, fakeDisk, until, sleep } from './support/flowHarness.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { homeAsk, SOLO_FILE_RULE, SOLO_SYSTEM_RULE, SoloLog, channelSessions, homeFolderFile } from '../electron/soloRunner.mjs';
import { parseSolo, soloKey } from '../electron/soloScope.mjs';
import { busyQuitText } from '../electron/dialogText.mjs';
import { CHAT_SYSTEM_RULES, SYSTEM_RULES } from '../electron/prompts.mjs';
import { ownError } from '../electron/ai/ownError.mjs';
import { setLocale } from '../core/i18n/index.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const me = { id: 1, name: '윤시험', email: 'me@test.local' };
const C1 = '11111111-1111-4111-8111-111111111111';
const C2 = '22222222-2222-4222-8222-222222222222';
const X1 = '019a0000-0000-7000-8000-000000000001';

function start({ runner, sessions = {}, room = {}, confirm = async () => ({ ok: true }), elsewhere = [], approval = async () => 'deny', askChoice = null, askForm = null, sessionApi = {} } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'ohabout-home-'));
  const work = join(home, 'work', 'shop');
  mkdirSync(work, { recursive: true });
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai: 'claude' }], flow: false, title: '주문 취소 개선' });
  const disk = fakeDisk({ room });
  const rooms = { 1: disk.store.room(1) };
  disk.store.rooms = () => Object.entries(rooms).map(([id]) => [Number(id), disk.store.room(Number(id))]);
  const conn = server.connect(me);
  const sent = [];
  const send = conn.send.bind(conn);
  conn.send = (m) => { sent.push(m); return send(m); };
  const store = new SoloStore(join(home, 'solo-meta'));
  store.setScope('http://test.local', me.id);
  const asked = [];
  const named = [];
  const api = {
    listClaude: async () => (sessions.claude || []), claudeInfo: async (id) => (sessions.claude || []).find((s) => s.sessionId === id) || null, claudeMessages: async () => sessions.messages || [],
    listCodex: async () => (sessions.codex || []), codexThread: async (id) => (sessions.codex || []).find((t) => t.id === id) || null, codexTurns: async () => ({ turns: sessions.turns || [], cursor: null }),
    claudeElsewhere: async () => elsewhere,
  };
  const orch = new Orchestrator({
    connection: conn, askApproval: approval, askChoice, askForm, deviceId: 'd1', liveDelay: 5, stuckGraceMs: 80, undoDir: join(home, 'undo'),
    deps: {
      store: disk.store, logs: disk.logs, runners: { claude: runner, codex: runner },
      sessionApi: { claudeTitle: async () => '', claudeRename: async (id, name, dir) => named.push(['claude', id, name, dir]), codexName: async (id, name) => named.push(['codex', id, name]), ...sessionApi },
      solo: { store, api, home, confirm: async (q) => { asked.push(q.message); return confirm(q); }, roomTitle: (id) => (id === 1 ? '주문 취소 개선' : '') },
    },
  });
  const logs = [];
  const lives = [];
  const events = [];
  orch.on('log', (key, e) => logs.push([key, e]));
  orch.on('live', (key, p) => lives.push([key, p]));
  orch.on('activity', (key) => events.push(['activity', key]));
  orch.on('error', (key, e) => events.push(['error', key, e.message]));
  orch.on('session', (key) => events.push(['session', key]));
  orch.setUser(me);
  orch.dms.set(1, false); // 방 목록으로 안 방 종류(채널): 글의 "채널"
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true } });
  return { orch, solo: orch.solo, disk, server, sent, store, logs, lives, events, asked, named, home, work };
}

const reply = (extra = {}) => async (args) => {
  args.onPart?.({ id: 'p1', kind: 'text', text: '답이에요.' });
  return { text: '답이에요.', sessionId: args.sessionId || 'S-NEW', threadId: args.threadId || 'T-NEW', newThread: !args.threadId, access: { approval: '', sandbox: '', approvalPolicy: '' }, parts: [], blocked: [], ...extra };
};

test('새 세션: 내 말을 그대로 보내고 채널 맥락·채널 규칙을 싣지 않으며, 방 서버와 디스크의 내 AI 기록에는 아무것도 남기지 않습니다', async () => {
  const calls = [];
  const t = start({ runner: async (args) => { calls.push(args); return reply()(args); } });
  await sleep(20);
  const before = { sent: t.sent.length, requests: t.server.requests.length, disk: t.disk.logs.readLog().length };
  const key = await t.solo.create('claude', t.work);
  assert.deepEqual([parseSolo(key).ai, parseSolo(key).fresh], ['claude', true]);
  assert.equal(t.asked.length, 0, '방금 고른 보통 폴더는 묻지 않음');
  const c = await t.solo.prepare(key);
  await t.solo.chat(c, '주문 목록 쿼리가 느린 까닭을 찾아 줘');
  assert.equal(calls.length, 1);
  const a = calls[0];
  // 홈 Claude 의 시스템 규칙은 첨부 규칙에 "방이 없어 투표·사다리를 만들 수 없다"는 안내를 더한 것입니다(의도 바뀜: 홈에서 투표를 부탁받으면 채널에서 만드는 길을 안내).
  assert.deepEqual([a.mode, a.work, a.cwd, a.sessionId, a.system], ['chat', false, t.work, undefined, SOLO_SYSTEM_RULE]);
  assert.ok(SOLO_SYSTEM_RULE.startsWith(SOLO_FILE_RULE) && /투표·사다리 게임은 채널 본문에만/.test(SOLO_SYSTEM_RULE) && /ohabout-activity 코드 블록이나 JSON을 쓰지 말고/.test(SOLO_SYSTEM_RULE));
  assert.equal(a.prompt, '주문 목록 쿼리가 느린 까닭을 찾아 줘'); // 감싸지 않은 내 말 그대로
  assert.ok(!SOLO_FILE_RULE.includes('room_info_') && SOLO_FILE_RULE !== SYSTEM_RULES && SOLO_FILE_RULE.includes('첨부'));
  assert.ok(a.roomAllowed instanceof Set);
  assert.equal(typeof a.askApproval, 'function');
  // 기록: 내 말과 답이 그 범위의 줄로(메모리)
  assert.deepEqual(t.logs.map(([k, e]) => [k, e.type, e.text]), [[key, 'me', '주문 목록 쿼리가 느린 까닭을 찾아 줘'], [key, 'ai', '답이에요.']]);
  assert.deepEqual(t.solo.log(key).map((e) => e.type), ['me', 'ai']);
  // 진행 묶음도 그 범위로
  assert.ok(t.lives.length > 0 && t.lives.every(([k]) => k === key));
  // 방 서버·디스크 기록에는 아무것도
  assert.deepEqual({ sent: t.sent.length, requests: t.server.requests.length, disk: t.disk.logs.readLog().length }, before);
  // 세션 번호를 이 Mac 에 두고, 다음 요청은 그 세션을 이어 감
  assert.equal(t.store.get(key).sessionId, 'S-NEW');
  await t.solo.chat(await t.solo.prepare(key), '이어서 인덱스도 봐 줘');
  assert.equal(calls[1].sessionId, 'S-NEW');
  assert.equal(t.store.recentFolders()[0], t.work);
});

test('"/" 로 시작하는 글은 명령으로 실행되지 않게 막고, 고른 명령만 명령으로 보내며, 붙인 파일은 그 폴더 읽기와 안내만 더합니다', async () => {
  const calls = [];
  const t = start({ runner: async (args) => { calls.push(args); return reply()(args); } });
  const key = await t.solo.create('claude', t.work);
  await t.solo.chat(await t.solo.prepare(key), '/etc/hosts 가 뭐야');
  assert.match(calls[0].prompt, /^\(아래 글은 명령이 아니라 그대로 읽을 글입니다\.\)\n\/etc\/hosts/);
  await t.solo.chat(await t.solo.prepare(key), '/review main', null, { ai: 'claude', item: { kind: 'command', name: 'review' } });
  assert.equal(calls[1].prompt, '/review main');
  const dir = join(t.home, 'files');
  await t.solo.chat(await t.solo.prepare(key), '이 그림 봐 줘', { batch: 'b1', dir, saved: [{ name: '화면.png', file: '1-화면.png', path: join(dir, '1-화면.png'), size: 10, mime: 'image/png', image: true }] });
  assert.deepEqual(calls[2].readDirs, [dir]);
  assert.match(calls[2].prompt, /^이 그림 봐 줘\n\n.*파일 1개를 붙였습니다/);
  const mine = t.solo.log(key).filter((e) => e.type === 'me').at(-1);
  assert.deepEqual([mine.batch, mine.files[0].name, mine.files[0].path], ['b1', '화면.png', undefined]); // 기록에는 경로를 남기지 않음
  assert.throws(() => t.solo.chat({ key }, '   '), /보낼 내용이 비어 있어요/);
});

test('다른 앱에서 만든 세션 이어 가기: 폴더는 플랫폼이 알려 준 값, 처음 한 번 확인, Codex 는 그 세션을 그대로 잇게(foreign) 넘기고 이름은 첫 요청으로', async () => {
  const calls = [];
  let work;
  const t = start({ runner: async (args) => { calls.push(args); return reply()(args); }, sessions: { get codex() { return [{ id: X1, name: null, preview: '배포 스크립트', cwd: work, updatedAt: 1700000000 }]; } } });
  work = t.work;
  const key = soloKey('codex', X1);
  const list = await t.solo.list();
  assert.deepEqual(list.rows.map((r) => [r.key, r.name, r.cwd]), [[key, '배포 스크립트', work]]);
  const c = await t.solo.prepare(key);
  assert.equal(t.asked.length, 1);
  assert.match(t.asked[0], /‘shop’ 폴더에서 에이전트를 쓸까요\?/);
  assert.deepEqual([c.sessionId, c.cwd], [X1, work]);
  await t.solo.chat(c, '스테이징에도 적용해 줘');
  assert.deepEqual([calls[0].threadId, calls[0].threadAccess, calls[0].foreign, calls[0].cwd], [X1, undefined, true, work]);
  // 다음부터는 묻지 않고, 그때 넘긴 승인 값을 적어 둠
  await t.solo.chat(await t.solo.prepare(key), '한 번 더');
  assert.equal(t.asked.length, 1);
  assert.deepEqual(calls[1].threadAccess, { approval: '', sandbox: '', approvalPolicy: '' });
  // 새로 만든 Codex 세션은 첫 요청으로 이름을 짓고 Codex 에도 저장
  const fresh = await t.solo.create('codex', work);
  await t.solo.chat(await t.solo.prepare(fresh), '로그 수집기 만들어 줘\n자세히');
  await until(() => t.named.length > 0);
  assert.deepEqual(t.named[0], ['codex', 'T-NEW', '로그 수집기 만들어 줘']);
  assert.equal(t.store.get(fresh).name, '로그 수집기 만들어 줘');
});

test('안전 규칙: 채널의 내 AI 가 쓰는 세션·위험 폴더·사라진 폴더는 돌리지 않고, 확인을 거절하면 보내지 않습니다', async () => {
  const calls = [];
  let t;
  const sessions = { get claude() { return [
    { sessionId: C1, summary: '홈 폴더에서 쓰던 세션', cwd: t.home, lastModified: 3 },
    { sessionId: C2, summary: '채널의 세션', cwd: t.work, lastModified: 2 },
    { sessionId: '33333333-3333-4333-8333-333333333333', summary: '지워진 폴더', cwd: join(t.home, 'gone'), lastModified: 1 },
    { sessionId: '44444444-4444-4444-8444-444444444444', summary: '보통 세션', cwd: t.work, lastModified: 0 },
  ]; } };
  t = start({ runner: async (args) => { calls.push(args); return reply()(args); }, sessions, room: { claudeSessionId: C2 }, confirm: async () => ({ ok: false }) });
  const rows = (await t.solo.list()).rows;
  assert.deepEqual(rows.find((r) => r.id === C2).channel, { roomId: 1, title: '주문 취소 개선', dm: false });
  // 말씨 기준(docs/glossary.md): '쓰다' → '사용'
  await assert.rejects(t.solo.prepare(soloKey('claude', C2)), /‘주문 취소 개선’ 채널의 작업 공간에서 사용 중이에요/);
  // 홈 폴더 전체에서 쓰던 세션: 막지 않고 확인 창으로 묻습니다(여기서는 거절).
  await assert.rejects(t.solo.prepare(soloKey('claude', C1)), (e) => e.code === 'cancelled');
  assert.equal(t.asked.at(-1), homeAsk());
  await assert.rejects(t.solo.prepare(soloKey('claude', '33333333-3333-4333-8333-333333333333')), /폴더를 찾을 수 없어요/);
  await assert.rejects(t.solo.prepare(soloKey('claude', '44444444-4444-4444-8444-444444444444')), (e) => e.code === 'cancelled');
  // 말씨 기준(docs/glossary.md): '고르다' → '선택'
  await assert.rejects(t.solo.create('claude', t.home), /홈 폴더 전체는 선택할 수 없어요/);
  await assert.rejects(t.solo.create('claude', '/etc'), /시스템 폴더/);
  await assert.rejects(t.solo.create('gpt', t.work), /플랫폼 이름이 맞지 않아요/);
  assert.equal(calls.length, 0);
  assert.equal(t.store.all().length, 0, '거절한 세션의 정보는 남기지 않음');
  // 화면 정보에도 막힌 까닭이 실림
  // 말씨 기준(docs/glossary.md): '쓰다' → '사용'
  assert.match((await t.solo.info(soloKey('claude', C2))).blocked, /채널의 작업 공간에서 사용 중이에요\. 그 채널에서 이어 가 주세요/);
  assert.deepEqual(await t.solo.info(soloKey('claude', C1)).then((x) => [x.blocked, x.home, x.homeOk]), ['', true, false]);
  assert.equal((await t.solo.info(soloKey('claude', '44444444-4444-4444-8444-444444444444'))).blocked, '');
  // 예전 흐름 작업 Codex 칸(codexWorkThreadId)은 3a-2 부터 쓰지 않아 묶지 않음(에이전트 화면에서 이어 갈 수 있음)
  assert.deepEqual([...channelSessions([[7, { codexThreadId: 'a', codexWorkThreadId: 'b', claudeSessionId: 'c' }], [8, {}], [9, null]])], [['claude:c', 7], ['codex:a', 7]]);
});

test('다른 Claude Code 가 열어 둔 세션: 목록에 표시하고, 이어 가기 전에 한 번 묻습니다(거절하면 보내지 않음)', async () => {
  let ok = false;
  let t;
  const sessions = { get claude() { return [{ sessionId: C1, summary: '터미널에서 쓰는 중', cwd: t.work, lastModified: 1 }]; } };
  t = start({ runner: reply(), sessions, elsewhere: [C1], confirm: async (q) => ({ ok: /폴더에서/.test(q.message) || ok }) });
  const key = soloKey('claude', C1);
  assert.equal((await t.solo.list()).rows[0].elsewhere, true);
  await assert.rejects(t.solo.prepare(key), (e) => e.code === 'cancelled');
  assert.match(t.asked.at(-1), /Claude Code에서도 열려 있어요/);
  ok = true;
  await t.solo.prepare(key);
  const n = t.asked.length;
  await t.solo.prepare(key);
  assert.equal(t.asked.length, n, '같은 세션은 한 번만 물음');
});

test('일하는 중: 이어 넣기는 내 말 그대로, 끝난 뒤 보내기는 줄을 서고 취소할 수 있고, 중지하면 멈춘 줄과 보류된 요청이 남습니다', async () => {
  const calls = [];
  const steered = [];
  let release;
  const runner = async (args) => {
    calls.push(args);
    args.onSteer?.({ send: async (text) => { steered.push(text); return true; } });
    args.onPart?.({ id: 'p1', kind: 'text', text: '쓰는 중' });
    await new Promise((ok, fail) => { release = ok; args.signal.addEventListener('abort', () => fail(new Error('멈췄어요.'))); });
    args.onSteer?.(null);
    return { text: '끝', sessionId: 'S-1', parts: [], blocked: [] };
  };
  const t = start({ runner });
  const key = await t.solo.create('claude', t.work);
  const c = await t.solo.prepare(key);
  t.solo.chat(c, '첫 요청');
  await until(() => calls.length === 1);
  // 진행 줄 옆 짧은 글은 '~하는 중'(원칙 8절, 최종 디자인 검토 G4): "내 요청을 처리하고 있어요" → "처리하는 중"
  assert.deepEqual(t.orch.activity(key)?.label, '처리하는 중');
  assert.deepEqual(await t.solo.steer(key, '덧붙임'), { ok: true });
  assert.deepEqual(steered, ['덧붙임']); // 채널처럼 머리말을 붙이지 않음
  assert.deepEqual(await t.solo.steer(soloKey('claude', C1), '다른 세션'), { ok: false, reason: 'idle' });
  // 대기시킨 메시지도 같은 세션의 현재 실행에 정확히 한 번 전달합니다.
  t.solo.chat(c, '대기 후 바로 보내기');
  const [next] = t.orch.live.queue(key);
  assert.equal(next.canSteer, true);
  assert.deepEqual(await t.orch.queueAction(key, next.id, 'steer'), {ok:true});
  assert.deepEqual(steered, ['덧붙임', '대기 후 바로 보내기']);
  assert.equal(t.solo.log(key).filter(row => row.steered && row.text === '대기 후 바로 보내기').length, 1);
  // 끝난 뒤 보내기: 줄을 섬
  t.solo.chat(c, '둘째 요청');
  t.solo.chat(c, '셋째 요청');
  await until(() => t.orch.live.snapshot(key).queue.length === 2);
  const [q2, q3] = t.orch.live.snapshot(key).queue;
  assert.deepEqual([q2.kind, q2.text, q3.text], ['chat', '둘째 요청', '셋째 요청']);
  assert.equal(t.orch.queueAction(key, q3.id, 'cancel').text, '셋째 요청');
  // 종료 확인 창: 홈 세션이 섞이면 '곳'으로 셈
  const busy = t.orch.busyRooms();
  // 말씨 기준(docs/glossary.md): 화면 이름 '홈' → '에이전트'. 대화 이름은 보낸 말의 첫 줄을 임시 이름으로 둬요(soloRunner 의 draftName).
  assert.deepEqual(busy.map((b) => [b.roomId, b.title, b.queued]), [[key, '에이전트 · 첫 요청', 1]]);
  assert.match(busyQuitText(busy, 'quit').message, /에이전트가 1곳에서 일하는 중이에요/);
  assert.match(busyQuitText([{ roomId: 3, title: '방', running: '', edits: 0, queued: 0 }], 'quit').message, /1곳에서/);
  // 중지: 멈춘 줄이 그 세션의 기록(메모리)에 남고, 줄 서 있던 요청은 [보내기]를 기다림
  assert.equal(t.orch.cancel(key), true);
  await until(() => t.solo.log(key).some((e) => e.type === 'error'));
  const stopped = t.solo.log(key).find((e) => e.type === 'error');
  assert.deepEqual([stopped.stopped, stopped.text], [true, '작업을 멈췄어요.']);
  // 끼워 넣은 자리(lib/steerOrder.js): 그 차례·그때 마지막 조각을 남기고, 그 차례의 마지막 줄(멈춘 줄)에 자리 목록
  const spots = t.solo.log(key).filter((e) => e.steered);
  assert.deepEqual(spots.map((e) => [e.streamId, e.afterPart]), [[stopped.streamId, 'p1'], [stopped.streamId, 'p1']]);
  assert.deepEqual(stopped.steers, spots.map((e) => ({ id: e.id, after: 'p1' })));
  assert.equal(t.disk.logs.readLog().length, 0);
  assert.equal(t.orch.live.snapshot(key).queue[0].held, true);
  assert.equal(calls.length, 1);
  t.orch.queueAction(key, q2.id, 'send');
  await until(() => calls.length === 2);
  release();
  await until(() => !t.orch.running.has(key));
  assert.deepEqual(t.solo.log(key).map((e) => [e.type, e.steered || false]), [['me', false], ['me', true], ['me', true], ['error', false], ['me', false], ['ai', false]]);
  assert.ok(!t.sent.some((m) => m.roomId === key), '홈 세션의 상태·진행은 채널 서버에 알리지 않음');
});

test('고친 파일 되돌리기와 고친 파일 목록: 채널의 내 대화와 같은 보관·견주기를 탑니다', async () => {
  let file;
  const runner = async (args) => {
    args.onEdit?.(file);
    writeFileSync(file, 'after');
    return { text: '고쳤어요', sessionId: 'S-1', parts: [{ id: 'd1', kind: 'diff', file: 'a.txt', path: file, added: 1, removed: 1, diff: '-before\n+after', status: 'done' }], blocked: [] };
  };
  const t = start({ runner });
  file = join(t.work, 'a.txt');
  writeFileSync(file, 'before');
  const key = await t.solo.create('claude', t.work);
  await t.solo.chat(await t.solo.prepare(key), '고쳐 줘');
  const entry = t.solo.log(key).find((e) => e.type === 'ai');
  assert.deepEqual(entry.undo.files, ['a.txt']);
  assert.deepEqual(t.solo.undo(key, entry.id), { count: 1 });
  assert.equal(readFileSync(file, 'utf8'), 'before');
  assert.equal(t.solo.log(key).find((e) => e.type === 'ai').undo.done, true);
  assert.throws(() => t.solo.undo(key, entry.id), /되돌릴 수 있는 변경이 없어요/);
});

test('세션 이름 바꾸기: 이 Mac 과 플랫폼에 저장하고, 아직 세션이 없으면 첫 실행 뒤에 저장하며, 채널의 세션은 여기서 바꾸지 않습니다', async () => {
  let t;
  const sessions = { get claude() { return [{ sessionId: C1, summary: '옛 이름', cwd: t.work, lastModified: 2 }, { sessionId: C2, summary: '채널 것', cwd: t.work, lastModified: 1 }]; } };
  t = start({ runner: reply(), sessions, room: { claudeSessionId: C2 } });
  const key = soloKey('claude', C1);
  assert.deepEqual(await t.solo.rename(key, '  결제 오류 조사  '), { name: '결제 오류 조사', savedToAi: true });
  assert.deepEqual(t.named[0], ['claude', C1, '결제 오류 조사', t.work]);
  assert.equal((await t.solo.list()).rows.find((r) => r.id === C1).name, '결제 오류 조사');
  await assert.rejects(t.solo.rename(soloKey('claude', C2), '바꿈'), /그 채널에서 이름을 바꿔 주세요/);
  // 말씨 기준(docs/glossary.md): '적다' → '입력'
  await assert.rejects(t.solo.rename(key, '  '), /작업 이름을 입력해 주세요/);
  const fresh = await t.solo.create('claude', t.work);
  assert.equal((await t.solo.rename(fresh, '새 작업')).savedToAi, 'later');
  await t.solo.chat(await t.solo.prepare(fresh), '시작');
  await until(() => t.named.some((n) => n[1] === 'S-NEW'));
  assert.deepEqual(t.named.find((n) => n[1] === 'S-NEW'), ['claude', 'S-NEW', '새 작업', t.work]);
  assert.equal(t.store.get(fresh).pending, undefined);
});

test('이어 간 Claude 세션은 첫 요청으로 이름을 새로 짓지 않고, 화면 머리 줄과 목록이 같은 이름(내가 바꾼 이름 → 플랫폼 이름)을 씀', async () => {
  let t;
  const sessions = { get claude() { return [{ sessionId: C1, summary: '플랫폼 이름', cwd: t.work, lastModified: 1 }]; } };
  // 실행 함수가 newThread 를 돌려줘도(Claude 실행 함수는 돌려주지 않지만) Claude 세션의 이름은 바뀌지 않음
  t = start({ runner: async (args) => ({ ...(await reply()(args)), newThread: true }), sessions });
  const key = soloKey('claude', C1);
  await t.solo.list();
  await t.solo.chat(await t.solo.prepare(key), '요약해 줘');
  await until(() => t.events.some((e) => e[0] === 'session' && e[1] === key));
  assert.equal(t.store.get(key).name, '플랫폼 이름');
  assert.equal((await t.solo.info(key)).name, '플랫폼 이름');
  assert.equal((await t.solo.list()).rows.find((r) => r.key === key).name, '플랫폼 이름');
  await t.solo.rename(key, '내 이름');
  assert.equal((await t.solo.info(key)).name, '내 이름');
  assert.equal((await t.solo.list()).rows.find((r) => r.key === key).name, '내 이름');
});

test('지난 대화: 이번 실행에서 ohabout으로 주고받기 시작한 뒤의 것은 플랫폼 기록에서 빼고 줍니다(ohabout 의 줄과 두 번 보이지 않게)', async () => {
  let t;
  const msg = (type, uuid, content, timestamp) => ({ type, uuid, message: { content }, parent_tool_use_id: null, timestamp });
  const sessions = {
    get claude() { return [{ sessionId: C1, summary: '세션', cwd: t.work, lastModified: 1 }]; },
    get messages() { return [msg('user', 'u1', '예전 말', '2020-01-01T00:00:00.000Z'), msg('assistant', 'a1', [{ type: 'text', text: '예전 답' }], '2020-01-01T00:00:01.000Z'), msg('user', 'u2', '방금 말', new Date(Date.now() + 60e3).toISOString())]; },
  };
  t = start({ runner: reply(), sessions });
  const key = soloKey('claude', C1);
  await t.solo.list();
  assert.deepEqual((await t.solo.history(key)).entries.map((e) => e.text), ['예전 말', '예전 답', '방금 말']);
  await t.solo.chat(await t.solo.prepare(key), '방금 말');
  assert.deepEqual((await t.solo.history(key)).entries.map((e) => e.text), ['예전 말', '예전 답']);
  assert.deepEqual(t.solo.log(key).map((e) => e.text), ['방금 말', '답이에요.']);
  // 새 세션(아직 플랫폼에 없음)의 지난 대화는 빔
  assert.deepEqual(await t.solo.history(await t.solo.create('claude', t.work)), { entries: [], cursor: null });
});

test('재시작 뒤 공식 기록의 같은 답에만 읽지 않은 번호를 붙이고, 현재 실행 기록이 있으면 중복하지 않습니다', async () => {
  let t;
  const msg = (type, uuid, content) => ({ type, uuid, message: { content }, parent_tool_use_id: null, timestamp: '2026-01-01T00:00:00.000Z' });
  const sessions = {
    get claude() { return [{ sessionId: C1, summary: '세션', cwd: t.work, lastModified: 1 }]; },
    get messages() { return [msg('user', 'u1', '질문'), msg('assistant', 'a1', [{ type: 'text', text: '답이에요.' }])]; },
  };
  t = start({ runner: reply(), sessions });
  const key = soloKey('claude', C1);
  await t.solo.list();
  t.store.put(key, { sessionId: C1, cwd: t.work, unreadReply: 'reply-restart', unreadDigest: 'f'.repeat(64) });
  // 실제 digest를 미리 계산하지 않고도 잘못된 지문은 절대 표시하지 않는다는 것을 확인합니다.
  assert.equal((await t.solo.history(key)).entries.find((e) => e.type === 'ai')?.unreadReply, undefined);
  const digest = (await import('node:crypto')).createHash('sha256').update('답이에요.').digest('hex');
  t.store.put(key, { unreadReply: 'reply-restart', unreadDigest: digest });
  t.solo.logs.clear();
  assert.equal((await t.solo.history(key)).entries.find((e) => e.type === 'ai')?.unreadReply, 'reply-restart');
  const original = (await t.solo.history(key)).entries.find(e => e.type === 'ai');
  t.store.put(key, { unreadTurn: '다른 질문' });
  assert.equal((await t.solo.history(key)).entries.find(e => e.type === 'ai').unreadReply, undefined);
  t.store.put(key, { unreadTurn: original.turnRef });
  assert.equal((await t.solo.history(key)).entries.find(e => e.type === 'ai').unreadReply, 'reply-restart');
  t.solo.emitLog(key, t.solo.logs.appendLog(key, { type: 'ai', text: '답이에요.', id: 'reply-restart' }));
  assert.equal((await t.solo.history(key)).entries.find((e) => e.type === 'ai')?.unreadReply, undefined);
});

test('로그아웃하면 도는 일을 멈추고 메모리의 줄을 비웁니다. 세션 정보(이름·폴더)는 이 Mac 에 남습니다', async () => {
  const runner = async (args) => { await new Promise((_, fail) => args.signal.addEventListener('abort', () => fail(new Error('멈췄어요.')))); };
  const t = start({ runner });
  const key = await t.solo.create('claude', t.work);
  t.solo.chat(await t.solo.prepare(key), '오래 걸리는 일');
  await until(() => t.orch.running.has(key));
  t.orch.setUser(null);
  await until(() => !t.orch.running.has(key));
  assert.deepEqual(t.solo.log(key), []);
  assert.equal(t.orch.live.snapshot(key).live, null);
  await assert.rejects(t.solo.prepare(key), /로그인한 뒤 사용해 주세요/);
  assert.equal(t.store.get(key).cwd, t.work);
  const log = new SoloLog();
  for (let i = 0; i < 405; i++) log.appendLog('k', { type: 'me', text: String(i) });
  assert.equal(log.readLog('k').length, 400);
  assert.equal(log.updateLog('k', 'none', {}), null);
});

test('채널의 내 대화는 그대로입니다: 같은 조정부에서 채널은 방 정보와 채널 규칙을 싣고 디스크의 내 AI 기록에 남깁니다', async () => {
  const calls = [];
  const t = start({ runner: async (args) => { calls.push(args); return reply()(args); } });
  const key = await t.solo.create('claude', t.work);
  await t.solo.chat(await t.solo.prepare(key), '홈에서 한 말');
  await t.orch.chat(1, '채널에서 한 말');
  const [solo, room] = calls;
  assert.equal(room.system, CHAT_SYSTEM_RULES);
  assert.match(room.prompt, /room_info_/);
  assert.ok(room.prompt.endsWith('채널에서 한 말'));
  assert.ok(!solo.prompt.includes('room_info_') && !solo.prompt.includes('담당자'));
  assert.equal(room.cwd, t.disk.store.room(1).folder);
  assert.deepEqual(t.disk.logs.readLog().map((e) => e.type), ['me', 'ai']);
  assert.deepEqual(t.solo.log(key).map((e) => e.text), ['홈에서 한 말', '답이에요.']);
  assert.notEqual(t.disk.store.room(1).claudeSessionId, undefined);
});

// ---------- 보안 검토(3차) 반영: 재현 스크립트(homereview/r1·r2)의 내용을 옮김

const L1 = '55555555-5555-4555-8555-555555555555';
const L2 = '66666666-6666-4666-8666-666666666666';
const L3 = '77777777-7777-4777-8777-777777777777';

test('H1·M3 파일 통로("고친 파일" 미리보기·저장·Finder, "/" 목록): 홈 전체·디스크 전체·~/Library 를 폴더로 둔 세션과, 이 앱에서 확인받지 않은 폴더는 막고, 확인된 보통 폴더만 엶', async () => {
  let t;
  const lib = () => join(t.home, 'Library', 'Application Support');
  const sessions = { get claude() { return [
    { sessionId: L1, summary: '홈에서 쓰던 세션', cwd: t.home, lastModified: 5 },
    { sessionId: L2, summary: '디스크 전체', cwd: '/', lastModified: 4 },
    { sessionId: L3, summary: '라이브러리', cwd: lib(), lastModified: 3 },
    { sessionId: C1, summary: '보통 폴더', cwd: t.work, lastModified: 2 },
  ]; } };
  t = start({ runner: reply(), sessions });
  mkdirSync(lib(), { recursive: true });
  // 홈 폴더 아래의 로그인 정보(재현: ~/.config/gh/hosts.yml, ohabout 의 config.json)
  mkdirSync(join(t.home, '.config', 'gh'), { recursive: true });
  writeFileSync(join(t.home, '.config', 'gh', 'hosts.yml'), 'oauth_token: 지어낸값');
  await t.solo.list();
  // main.mjs 의 solo:folderPreview·solo:folderSaveAs·solo:folderReveal 이 하는 것: fileContext(key).cwd 로 folderFile
  const open = async (id, rel) => homeFolderFile(await t.solo.fileContext(soloKey('claude', id)), rel);
  // 홈 폴더 전체: 그 세션을 확인 창에서 승인하기 전에는 열지 않고, 승인한 뒤에도 로그인 정보·앱 데이터 폴더는 열지 않습니다.
  await assert.rejects(open(L1, 'notes.txt'), (e) => e.code === 'unconfirmed');
  writeFileSync(join(t.home, 'notes.txt'), '메모');
  await t.solo.allowHome(soloKey('claude', L1));
  assert.equal((await open(L1, 'notes.txt')).rel, 'notes.txt');
  await assert.rejects(open(L1, '.config/gh/hosts.yml'), /비밀값|로그인 정보/);
  mkdirSync(join(lib(), 'ohabout'), { recursive: true });
  writeFileSync(join(lib(), 'ohabout', 'notes.txt'), 'x');
  // 앱 자료 폴더는 민감 경로 목록에도 들어 있어(보안 검토 4) 그 안내가 먼저 나올 수 있어요. 어느 쪽이든 열지 않음
  await assert.rejects(open(L1, 'Library/Application Support/ohabout/notes.txt'), /로그인 정보·앱 데이터 폴더의 파일을 열지 않아요|비밀값이 들어 있을 수 있는 파일이라 열지 않아요/);
  // 말씨 기준(docs/glossary.md): '고르다' → '선택'
  await assert.rejects(open(L2, 'etc/hosts'), /디스크 전체는 선택할 수 없어요/);
  await assert.rejects(open(L3, 'ohabout/config.json'), /~\/Library/);
  // 확인받지 않은 보통 폴더(다른 앱에서 만든 세션을 아직 보내 보지 않음)
  writeFileSync(join(t.work, 'a.txt'), 'x');
  await assert.rejects(open(C1, 'a.txt'), (e) => e.code === 'unconfirmed' && /한 번 보낸 뒤에 열 수 있어요/.test(e.message));
  // 한 번 보내며 폴더를 확인받으면 열림
  await t.solo.prepare(soloKey('claude', C1));
  assert.equal((await open(C1, 'a.txt')).rel, 'a.txt');
  // 메인 프로세스의 세 통로와 "/" 목록이 모두 이 판정을 거침
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  // 폴더 판정(homeFolderFile)을 먼저 거치고, 폴더 밖 전체 경로만 그 작업이 다룬 파일인지 봄(scopedFile → touchedFiles.mjs)
  const soloFn = main.slice(main.indexOf('const soloFolderFile = async (rawKey, raw) =>')).split('\n};')[0];
  assert.match(soloFn, /const c = await orchestrator\.solo\.fileContext\(key\);/);
  assert.match(soloFn, /scopedFile\(key, \(text\) => homeFolderFile\(c, text\), raw\)/);
  for (const ch of ['solo:folderPreview', 'solo:folderSaveAs', 'solo:folderReveal']) assert.match(main.slice(main.indexOf(`handle('${ch}'`)).split('\nhandle(')[0], /soloFolderFile\(rawKey, raw\)/, ch);
  assert.match(main.slice(main.indexOf("handle('solo:commands'")).split('\nhandle(')[0], /orchestrator\.solo\.fileContext\(soloNo\(rawKey\)\)/);
});

test('M1 세션 번호의 대소문자: UUID 모양은 소문자로 맞춰, 대문자로 적어도 채널이 쓰는 세션 막기·같은 세션의 두 줄 막기를 비켜 가지 못함', async () => {
  let t;
  const sessions = { get claude() { return [{ sessionId: C2, summary: '채널의 세션', cwd: t.work, lastModified: 1 }]; } };
  t = start({ runner: reply(), sessions, room: { claudeSessionId: C2.toUpperCase() } });
  const { soloNo } = await import('../electron/soloScope.mjs');
  const upper = soloNo(`solo:claude:${C2.toUpperCase()}`);
  assert.equal(upper, `solo:claude:${C2}`);
  assert.equal(parseSolo(`solo:claude:new-${C1.toUpperCase()}`).fresh, true);
  await t.solo.list();
  // 말씨 기준(docs/glossary.md): '쓰다' → '사용'
  await assert.rejects(t.solo.prepare(upper), /채널의 작업 공간에서 사용 중이에요/);
  assert.equal(channelSessions([[7, { claudeSessionId: C2.toUpperCase() }]]).get(`claude:${C2}`), 7);
  // 같은 세션을 다른 줄로 이미 들고 있으면(대문자로 적은 번호) 막음
  t.store.put('solo:claude:new-88888888-8888-4888-8888-888888888888', { ai: 'claude', cwd: t.work, sessionId: C1.toUpperCase(), at: 1 });
  assert.ok(t.store.keyOf('claude', C1));
  await assert.rejects(t.solo.context(soloKey('claude', C1.toUpperCase())), /다른 줄로 열려 있어요/);
});

test('M2 새 세션의 첫 실행 중: 실행부가 세션 번호를 알려 준 즉시 저장하고 "사용 중"으로 둬, 목록에 같은 세션이 따로 바쁘지 않은 줄로 보이지 않고 다른 줄·채널에서 이어 가지 못함', async () => {
  let t;
  let release;
  const gate = new Promise((r) => { release = r; });
  let started = false;
  const sessions = { get claude() { return started ? [{ sessionId: C1, summary: '첫 요청', cwd: t.work, lastModified: Date.now() }] : []; } };
  t = start({ runner: async (args) => { args.onSession?.(C1); started = true; await gate; return { ...(await reply()(args)), sessionId: C1 }; }, sessions });
  const fresh = await t.solo.create('claude', t.work);
  t.solo.chat(await t.solo.prepare(fresh), '첫 요청').catch(() => {});
  await until(() => started);
  const rows = (await t.solo.list({ force: true })).rows.filter((r) => r.id === C1 || r.key === fresh);
  assert.deepEqual(rows.map((r) => [r.key, !!r.busy]), [[fresh, true]]); // 한 줄, 바쁨
  assert.equal(t.store.get(fresh).sessionId, C1);
  await assert.rejects(t.solo.context(soloKey('claude', C1)), /다른 줄로 열려 있어요/);
  assert.equal(t.orch.inUse.get(`claude:${C1}`), fresh);
  assert.equal(t.orch.useSession(1, 'claude', C1), false); // 채널이 같은 세션을 쓰려 하면 안 됨
  release();
  await until(() => !t.orch.running.has(fresh));
  assert.equal(t.orch.inUse.size, 0);
  // 반대로 채널이 새로 시작한 세션(아직 방 상태에 저장 전)은 홈에서 채널 세션으로 보이고 이어 가지 못함
  t.orch.useSession(1, 'claude', C2);
  // 말씨 기준(docs/glossary.md): '쓰다' → '사용'
  await assert.rejects(t.solo.prepare(soloKey('claude', C2)), /‘주문 취소 개선’ 채널의 작업 공간에서 사용 중이에요/);
  t.orch.releaseSession(1, 'claude', C2);
});

test('L1 다른 앱 세션의 이름을 먼저 바꿔도(정보가 생겨도) 처음 보낼 때 폴더 확인을 건너뛰지 않음. L2 주의 폴더 판정은 실제 경로로', async () => {
  let t;
  const sessions = { get claude() { return [{ sessionId: C1, summary: '세션', cwd: t.work, lastModified: 1 }]; } };
  t = start({ runner: reply(), sessions });
  await t.solo.list();
  await t.solo.rename(soloKey('claude', C1), '먼저 바꾼 이름');
  await t.solo.prepare(soloKey('claude', C1));
  assert.equal(t.asked.length, 1);
  assert.match(t.asked[0], /‘shop’ 폴더에서 에이전트를 쓸까요\?/);
  // ~/Documents 전체를 가리키는 바로 가기: 실제 경로로 보아 주의 문구가 붙음
  const { symlinkSync } = await import('node:fs');
  mkdirSync(join(t.home, 'Documents'), { recursive: true });
  const link = join(t.home, 'work', 'docs-link');
  symlinkSync(join(t.home, 'Documents'), link);
  await t.solo.create('claude', link);
  assert.match(t.asked.at(-1), /쓸까요\? ~\/Documents 전체예요\.$/);
  assert.ok(!t.asked.some((m) => m.includes('…')), '폴더 이름을 말줄임표로 줄이지 않음');
});

test('L3 이 Mac 에서 내 자료 삭제: 도는 홈 작업을 멈추고 메모리를 비우며, 멈춘 작업이 끝나도 정보 파일을 다시 만들지 않음', async () => {
  let t;
  let release;
  const gate = new Promise((r) => { release = r; });
  t = start({ runner: async (args) => { args.onSteer?.(null); await Promise.race([gate, new Promise((_, j) => args.signal?.addEventListener('abort', () => j(new Error('멈췄어요.'))))]); return reply()(args); } });
  const fresh = await t.solo.create('claude', t.work);
  t.solo.chat(await t.solo.prepare(fresh), '오래 걸리는 일').catch(() => {});
  await until(() => t.orch.running.has(fresh));
  t.solo.wipe();
  release();
  await until(() => !t.orch.running.has(fresh));
  await sleep(20);
  assert.equal(t.store.all().length, 0);
  assert.deepEqual(t.solo.log(fresh), []);
  assert.equal(existsSync(t.store.file), false);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main.slice(main.indexOf("handle('local:wipe'")).split('\nhandle(')[0], /orchestrator\.solo\.wipe\(\)/);
});

test('L4 홈 세션의 동시 실행은 SOLO_CONCURRENT 개까지(넘으면 "다른 세션이 끝난 뒤 시작해요"로 기다림)', async () => {
  const { SOLO_CONCURRENT } = await import('../electron/soloRunner.mjs');
  let running = 0;
  let peak = 0;
  let release;
  const gate = new Promise((r) => { release = r; });
  const t = start({ runner: async (args) => { running += 1; peak = Math.max(peak, running); await gate; running -= 1; return reply()(args); } });
  const keys = [];
  for (let i = 0; i < SOLO_CONCURRENT + 2; i += 1) {
    const k = await t.solo.create('claude', t.work);
    keys.push(k);
    t.solo.chat(await t.solo.prepare(k), `일 ${i}`).catch(() => {});
  }
  await until(() => running === SOLO_CONCURRENT);
  await sleep(30);
  assert.equal(peak, SOLO_CONCURRENT);
  assert.ok(keys.some((k) => /다른 작업이 끝난 뒤 시작해요/.test(t.orch.activity(k)?.progress || '')));
  release();
  await until(() => keys.every((k) => !t.orch.running.has(k)));
  assert.equal(peak, SOLO_CONCURRENT);
});

test('동시에 도는 홈 세션의 선택 질문·MCP 입력·중지는 각 세션에 귀속됩니다', async () => {
  const choiceWaiters = new Map();
  const formWaiters = new Map();
  const answers = new Map();
  const waitFor = (map, roomId, signal) => new Promise((resolve) => {
    const finish = (value) => { signal?.removeEventListener('abort', onAbort); map.delete(roomId); resolve(value); };
    const onAbort = () => finish(null);
    map.set(roomId, finish);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
  const t = start({
    askChoice: ({ roomId, signal }) => waitFor(choiceWaiters, roomId, signal),
    askForm: ({ roomId, signal }) => waitFor(formWaiters, roomId, signal),
    runner: async (args) => {
      const tool = new AbortController();
      const choice = await args.askUser?.([{ id: 'scope', question: '어느 세션의 질문인가요?', options: [{ label: args.cwd, description: '' }] }], tool.signal);
      if (args.signal.aborted) throw new Error('멈췄어요.');
      const form = await args.onElicit?.({ mode: 'form', serverName: 'test-mcp', title: '세션별 입력', requestedSchema: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'] } }, { signal: args.signal });
      if (args.signal.aborted) throw new Error('멈췄어요.');
      answers.set(args.cwd, { choice, form });
      return reply()(args);
    },
  });
  const left = await t.solo.create('claude', t.work);
  const rightDir = join(t.home, 'work', 'other');
  mkdirSync(rightDir, { recursive: true });
  const right = await t.solo.create('codex', rightDir);
  const run = async (key, text) => t.solo.chat(await t.solo.prepare(key), text).catch(() => {});
  run(left, '왼쪽 요청');
  run(right, '오른쪽 요청');
  await until(() => t.orch.running.has(left) && t.orch.running.has(right));
  await until(() => choiceWaiters.size === 2);
  assert.deepEqual([...choiceWaiters.keys()].sort(), [left, right].sort());

  // 왼쪽만 멈추면 왼쪽 질문은 취소되고 오른쪽 질문은 그대로 대기해야 합니다.
  assert.equal(t.orch.cancel(left), true);
  assert.equal(choiceWaiters.has(left), false, '세션을 중지하면 도구의 선택 질문도 즉시 취소');
  await until(() => !t.orch.running.has(left));
  assert.equal(t.orch.running.has(right), true);
  assert.equal(choiceWaiters.has(left), false);
  assert.equal(choiceWaiters.has(right), true);

  choiceWaiters.get(right)({ scope: '오른쪽' });
  await until(() => formWaiters.has(right));
  assert.equal(formWaiters.has(left), false);
  formWaiters.get(right)({ action: 'accept', content: { value: 'right-only' } });
  await until(() => !t.orch.running.has(right));
  assert.deepEqual(answers.get(rightDir), { choice: { scope: '오른쪽' }, form: { action: 'accept', content: { value: 'right-only' } } });
  assert.equal(answers.has(t.work), false);
  assert.match(t.solo.log(left).find((e) => e.type === 'error')?.text || '', /멈췄어요/);
});

test('Claude 도구가 선택 질문만 취소하면 전체 홈 세션은 계속됩니다', async () => {
  const waits = new Map();
  const toolSignals = new Map();
  const seenSignals = new Map();
  const waitFor = (roomId, signal) => new Promise((resolve) => {
    const finish = (value) => { signal?.removeEventListener('abort', onAbort); waits.delete(roomId); resolve(value); };
    const onAbort = () => finish(null);
    waits.set(roomId, finish);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
  const t = start({
    askChoice: ({ roomId, signal }) => { seenSignals.set(roomId, signal); return waitFor(roomId, signal); },
    runner: async (args) => {
      const tool = new AbortController();
      toolSignals.set(args.cwd, tool);
      const choice = await args.askUser?.([{ id: 'one', question: '계속할까요?', options: [{ label: '예', description: '' }] }], tool.signal);
      if (!choice) return reply({ text: '질문이 취소되어 세션은 계속됨' })(args);
      return reply()(args);
    },
  });
  const key = await t.solo.create('claude', t.work);
  const pending = t.solo.chat(await t.solo.prepare(key), '도구 질문');
  await until(() => waits.has(key));
  assert.equal(seenSignals.get(key).aborted, false);
  toolSignals.get(t.work).abort();
  assert.equal(seenSignals.get(key).aborted, true);
  await pending;
  assert.equal(t.orch.running.has(key), false);
  assert.match(t.solo.log(key).at(-1)?.text || '', /질문이 취소되어 세션은 계속됨/);
});

test('L5·L9 메인 프로세스: 홈 통로는 로그인을 확인하고, 첨부 번호 표는 로그아웃 때 비우고 상한을 두며, 채널에 묶인 세션은 다른 곳에서 열지 않음', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const body = (ch) => main.slice(main.indexOf(`handle('${ch}'`)).split('\nhandle(')[0];
  for (const ch of ['solo:stop', 'solo:queue', 'solo:live', 'soloFile:add', 'soloFile:pick', 'soloFile:discard', 'soloFile:preview', 'soloFile:save']) assert.match(body(ch), /needUser\(\)/, ch);
  assert.ok((main.match(/soloSlots\.clear\(\)/g) || []).length >= 3);
  assert.match(main, /SOLO_SLOTS_MAX/);
  assert.match(body('solo:resume'), /channels\(\)\.get/);
});

test('L7 다른 앱에서 열린 Claude 세션 판정: 일반 파일이고 64KB 이하인 것만 읽음', async () => {
  const { claudeOpenElsewhere } = await import('../electron/ai/claude.mjs');
  const { symlinkSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'claude-sessions-'));
  writeFileSync(join(dir, '1.json'), JSON.stringify({ pid: 1, sessionId: C1 }));
  writeFileSync(join(dir, '2.json'), JSON.stringify({ pid: 2, sessionId: C2, pad: 'x'.repeat(70 * 1024) }));
  writeFileSync(join(dir, 'real.json'), JSON.stringify({ pid: 3, sessionId: X1 }));
  symlinkSync(join(dir, 'real.json'), join(dir, '3.json'));
  assert.deepEqual(claudeOpenElsewhere({ dir, alive: () => true }), [C1]);
});

test('첨부한 그림은 Claude 실행부에도 그림 경로로 넘깁니다(이미지 블록으로 실음)', async () => {
  const calls = [];
  const t = start({ runner: async (args) => { calls.push(args); return reply()(args); } });
  const key = await t.solo.create('claude', t.work);
  const dir = join(t.home, 'files');
  await t.solo.chat(await t.solo.prepare(key), '이 그림 봐 줘', { batch: 'b1', dir, saved: [{ name: '화면.png', file: '1-화면.png', path: join(dir, '1-화면.png'), size: 10, mime: 'image/png', image: true }, { name: 'a.txt', file: '2-a.txt', path: join(dir, '2-a.txt'), size: 3, mime: 'text/plain' }] });
  assert.deepEqual(calls[0].images, [join(dir, '1-화면.png')]);
});

test('개인 Codex의 일반 질문에는 앱 지침을 넣지 않고 첨부가 있는 차례에만 파일 경계를 넘깁니다', async () => {
  const calls = [];
  const t = start({ runner: async args => { calls.push(args); return reply()(args); } });
  const key = await t.solo.create('codex', t.work);
  const dir = join(t.home, 'files');
  await t.solo.chat(await t.solo.prepare(key), '첫 질문');
  await t.solo.chat(await t.solo.prepare(key), '파일 확인', { batch: 'b1', dir, saved: [{ name: '검토.txt', file: '1.txt', path: join(dir, '1.txt'), size: 10 }] });
  await t.solo.chat(await t.solo.prepare(key), '후속 질문');
  assert.deepEqual(calls.map(a => a.system), [undefined, SOLO_FILE_RULE, undefined]);
  assert.deepEqual(calls.map(a => a.threadId), [undefined, 'T-NEW', 'T-NEW']);
  assert.equal(calls[0].prompt, '첫 질문');
  assert.match(calls[1].prompt, /my_files_/);
  assert.equal(calls[2].prompt, '후속 질문');
});

test('되감기(Claude): 고른 말 바로 앞까지의 갈래 세션으로 바꾸고, 고르면 그 뒤에 고친 파일도 되돌리며, 그 말을 돌려줍니다', async () => {
  const calls = [];
  const forks = [];
  const t = start({
    runner: async (args) => { calls.push(args); return reply({ sessionId: 'S1' })(args); },
    sessionApi: { claudeMessages: async () => [{ uuid: 'x0' }, { uuid: calls[0].promptUuid }, { uuid: 'a0' }, { uuid: calls[1]?.promptUuid }, { uuid: 'a1' }], claudeFork: async (id, opts) => { forks.push([id, opts]); return 'S2'; } },
  });
  const key = await t.solo.create('claude', t.work);
  await t.solo.chat(await t.solo.prepare(key), '첫 요청');
  await t.solo.chat(await t.solo.prepare(key), '둘째 요청');
  assert.ok(calls.every((c) => typeof c.promptUuid === 'string' && c.promptUuid.length > 10));
  const log = t.solo.log(key);
  const second = log.filter((e) => e.type === 'me')[1];
  assert.deepEqual(log.find((e) => e.rewind?.me === second.id).rewind, { ai: 'claude', sid: 'S1', ref: calls[1].promptUuid, me: second.id });
  const r = await t.orch.rewind(key, second.id, { files: false });
  assert.equal(r.text, '둘째 요청');
  assert.deepEqual(forks, [['S1', { dir: t.work, upTo: 'a0' }]]);
  assert.equal(t.store.get(key).sessionId, 'S2', '갈래 세션으로 이어 감');
  const after = t.solo.log(key);
  assert.ok(after.filter((e) => e.rewound).length === 2 && after.at(-1).type === 'session');
  await assert.rejects(t.orch.rewind(key, second.id), /다시 할 수 없어요/, '한 번 되감은 말은 다시 되감지 않음');
  // 다음 요청은 갈래 세션으로
  await t.solo.chat(await t.solo.prepare(key), '다시 둘째');
  assert.equal(calls[2].sessionId, 'S2');
});

test('되감기(Codex): 그 차례부터 기록을 지우고(thread/revert), 지금 세션의 말이 아니면 하지 않습니다', async () => {
  const reverts = [];
  let n = 0;
  const t = start({ runner: async (args) => reply({ threadId: 'T1', turnId: `turn-${++n}` })(args), sessionApi: { codexRevert: async (id, turn) => reverts.push([id, turn]) } });
  const key = await t.solo.create('codex', t.work);
  await t.solo.chat(await t.solo.prepare(key), '하나');
  await t.solo.chat(await t.solo.prepare(key), '둘');
  const [m1] = t.solo.log(key).filter((e) => e.type === 'me');
  const r = await t.orch.rewind(key, m1.id);
  assert.equal(r.text, '하나');
  assert.deepEqual(reverts, [['T1', 'turn-1']]);
  assert.equal(t.store.get(key).sessionId, 'T1');
  // 세션을 바꾼 뒤(예: 다른 곳에서 이어 감)의 옛 말은 되감지 않음
  const t2 = start({ runner: async (args) => reply({ threadId: 'T9', turnId: 'turn-9' })(args), sessionApi: { codexRevert: async () => {} } });
  const k2 = await t2.solo.create('codex', t2.work);
  await t2.solo.chat(await t2.solo.prepare(k2), '하나');
  t2.store.put(k2, { sessionId: 'T-OTHER' });
  await assert.rejects(t2.orch.rewind(k2, t2.solo.log(k2)[0].id), /지금 이어 가는 작업의 말이 아니라/);
});

test('되감기 파일 충돌: 파일을 먼저 바꾼 세션은 대화와 파일 모두 그대로 두고, 충돌을 고친 뒤에만 되감는다', async () => {
  const reverts = [];
  let n = 0;
  const t = start({ runner: async (args) => {
    const file = join(t.work, `rewind-${n}.txt`);
    args.onEdit?.(file);
    writeFileSync(file, `AI-${n}`);
    return reply({ threadId: 'T-rewind', turnId: `turn-${++n}` })(args);
  }, sessionApi: { codexRevert: async (id, turn) => reverts.push([id, turn]) } });
  const key = await t.solo.create('codex', t.work);
  await t.solo.chat(await t.solo.prepare(key), '첫 파일 수정');
  await t.solo.chat(await t.solo.prepare(key), '둘째 파일 수정');
  const entries = t.solo.log(key);
  const first = entries.find((entry) => entry.type === 'me');
  const secondFile = join(t.work, 'rewind-1.txt');
  writeFileSync(secondFile, '다른 세션의 최신 수정');
  await assert.rejects(() => t.orch.rewind(key, first.id, { files: true }), { code: 'undo_conflict' });
  assert.deepEqual(reverts, []);
  assert.equal(readFileSync(secondFile, 'utf8'), '다른 세션의 최신 수정');
  assert.equal(t.solo.log(key).filter((entry) => entry.rewound).length, 0);
  writeFileSync(secondFile, 'AI-1');
  const restored = await t.orch.rewind(key, first.id, { files: true });
  assert.equal(restored.failed, 0);
  assert.deepEqual(reverts, [['T-rewind', 'turn-1']]);
});

test('두 창이 같은 대화를 동시에 되감아도 공식 세션 변경은 한 번만 수행한다', async () => {
  let finish, calls = 0;
  const t = start({ runner: reply({threadId:'T-lock',turnId:'turn-lock'}), sessionApi: {
    codexRevert: () => { if (++calls === 1) return new Promise(done => { finish = done; }); },
  }});
  const key = await t.solo.create('codex', t.work);
  await t.solo.chat(await t.solo.prepare(key), '한 번만');
  const entry = t.solo.log(key).find(e => e.type === 'me');
  const first = t.orch.rewind(key, entry.id);
  await until(() => !!finish);
  try {
    const second = t.orch.rewind(key, entry.id);
    await assert.rejects(second, /정리하는 중|되감는 중/);
    assert.equal(calls, 1);
  } finally { finish(); await first; }
});

test('갈래 만들기: 원래 세션은 그대로 두고 같은 폴더의 새 줄로, 보낸 적 없는 세션은 막음', async () => {
  const forks = [];
  const t = start({ runner: reply({ sessionId: 'S1' }), sessionApi: { claudeFork: async (id, opts) => { forks.push([id, opts]); return 'S-FORK'; } } });
  const key = await t.solo.create('claude', t.work);
  // 말씨 기준(docs/glossary.md): '갈래' → '분기'
  await assert.rejects(t.solo.fork(key), /한 번 보낸 뒤 분기할/);
  await t.solo.chat(await t.solo.prepare(key), '첫 요청');
  const next = await t.solo.fork(key);
  assert.notEqual(next, key);
  assert.equal(t.store.get(key).sessionId, 'S1');
  assert.deepEqual([t.store.get(next).sessionId, t.store.get(next).cwd, t.store.get(next).custom], ['S-FORK', t.work, true]);
  // 말씨 기준(docs/glossary.md): '갈래' → '분기'
  assert.match(forks[0][1].title, /분기$/);
});

test('폰에서 분기(remote): 이 앱에서 확인받지 않은 폴더면 Mac 확인 창을 띄우지 않고 unconfirmed 로 거절', async () => {
  const t = start({ runner: reply({ sessionId: 'S1' }), sessionApi: { claudeFork: async () => 'S-FORK' } });
  const key = await t.solo.create('claude', t.work);
  await t.solo.chat(await t.solo.prepare(key), '첫 요청');
  let asked = 0;
  t.solo.folderConfirmed = () => false;
  t.solo.confirmFolder = async () => { asked += 1; };
  await assert.rejects(t.solo.fork(key, { remote: true }), (e) => e.code === 'unconfirmed');
  assert.equal(asked, 0, '폰 앞의 사람은 Mac 창을 볼 수 없음');
  await t.solo.fork(key);
  assert.equal(asked, 1, 'Mac 화면에서는 전과 같이 한 번 물음');
});

test('Codex 앱 명령(/compact)은 Codex 세션에서만 실행부에 op 로 넘기고, 계획 승인 뒤 고른 승인 방식은 그 세션에 기억합니다', async () => {
  const calls = [];
  const t = start({ runner: async (args) => { calls.push(args); return reply(args.op ? {} : { permissionMode: 'acceptEdits' })(args); } });
  const cx = await t.solo.create('codex', t.work);
  await t.solo.chat(await t.solo.prepare(cx), '/compact', null, null, 'compact');
  assert.deepEqual([calls[0].op, calls[0].prompt], ['compact', '']);
  const cl = await t.solo.create('claude', t.work);
  await t.solo.chat(await t.solo.prepare(cl), '/compact', null, null, 'compact');
  await until(() => t.events.some(([k, key]) => k === 'error' && key === cl));
  assert.equal(calls.length, 1, 'Claude 세션에서는 op 로 돌리지 않음');
  await t.solo.chat(await t.solo.prepare(cl), '계획대로 해 줘');
  assert.equal(t.store.get(cl).options.permission, 'acceptEdits');
  await t.solo.chat(await t.solo.prepare(cl), '다음');
  assert.equal(calls.at(-1).aiOptions.permission, 'acceptEdits', '다음 요청은 그 승인 방식으로');
});

test('되감기(홈): 채널에 묶인 세션을 막고 보관분이 만료되면 파일을 보존하며 대화만 되감을 수 있다', async () => {
  let n = 0;
  const t = start({ runner: async (args) => { args.onEdit?.(join(t.work, `f${n}.txt`)); writeFileSync(join(t.work, `f${n}.txt`), `고침${n}`); return reply({ threadId: 'T1', turnId: `turn-${++n}` })(args); }, sessionApi: { codexRevert: async () => {} } });
  const key = await t.solo.create('codex', t.work);
  await t.solo.chat(await t.solo.prepare(key), '하나');
  await t.solo.chat(await t.solo.prepare(key), '둘');
  const log = t.solo.log(key);
  const first = log.find((e) => e.type === 'me');
  // 둘째 답의 보관을 지워 둠(오래돼 정리된 경우)
  const second = log.filter((e) => e.type === 'ai')[1];
  assert.ok(second.undo?.id);
  rmSync(join(t.home, 'undo', `${second.undo.id}.json`), { force: true });
  await assert.rejects(t.orch.rewind(key, first.id, { files: true }), {code: 'undo_missing'});
  assert.ok(!t.solo.log(key).some(entry => entry.rewound));
  const r = await t.orch.rewind(key, first.id, { files: false });
  assert.deepEqual([r.files, r.failed], [0, 0]);
  assert.equal(readFileSync(join(t.work, 'f0.txt'), 'utf8'), '고침0');
  assert.equal(readFileSync(join(t.work, 'f1.txt'), 'utf8'), '고침1');
  // 채널에 묶인 세션
  const t2 = start({ runner: async (args) => reply({ threadId: 'T5', turnId: 'turn-5' })(args), room: { codexThreadId: 'T5' }, sessionApi: { codexRevert: async () => {} } });
  const k2 = await t2.solo.create('codex', t2.work);
  await t2.solo.chat(await t2.solo.prepare(k2), '하나').catch(() => {});
  await until(() => t2.solo.log(k2).some((e) => e.type === 'ai' || e.type === 'error'));
  const me = t2.solo.log(k2).find((e) => e.type === 'me');
  assert.equal(t2.store.get(k2).sessionId, 'T5');
  // 말씨 기준(docs/glossary.md): '쓰다' → '사용'
  await assert.rejects(t2.orch.rewind(k2, me.id), /채널의 작업 공간에서 사용 중이에요/);
});

test('새 답은 실제 대화 줄 번호로 확인하며, 읽음 메타 저장 실패로 답이 유실되지 않습니다', async () => {
  const t = start({ runner: reply() });
  const key = await t.solo.create('claude', t.work);
  t.solo.appendReply(key, { text: '검토 결과' });
  const [entry] = t.solo.log(key);
  assert.equal(t.store.get(key).unreadReply, entry.id);
  assert.equal(t.store.readReply(key, entry.id), true);
  t.solo.emitLog(key, t.solo.logs.updateLog(key, entry.id, { undo: { done: true } }));
  assert.equal(t.store.get(key).unreadReply, undefined);
  t.store.put = () => { throw Error('시험용 쓰기 오류'); };
  t.solo.appendReply(key, { text: '두 번째 검토 결과' });
  assert.equal(t.solo.log(key).at(-1).text, '두 번째 검토 결과');
});

test('새 답이 없거나 현재 실행에서 받은 답을 찾을 때 Claude·Codex 목록을 다시 읽지 않습니다', async () => {
  let reads = 0;
  const sessions = { listClaude: async () => { reads++; return []; }, listCodex: async () => { reads++; return []; } };
  const t = start({ runner: reply(), sessions });
  assert.deepEqual(await t.solo.unreadRows(), []);
  assert.equal(reads, 0);
  const key = await t.solo.create('claude', t.work);
  t.solo.appendReply(key, { text: '검토 결과' });
  assert.deepEqual((await t.solo.unreadRows()).map(r => r.key), [key]);
  await t.solo.list({ cached: true });
  assert.equal(reads, 0);
});

test('개인 세션 고정은 공식 세션만 허용하고 채널 연결·새 세션·잘못된 상태는 만들지 않습니다', async () => {
  const sessions = { listClaude: async () => [{ sessionId: C1, cwd: '/w', lastModified: 10 }], listCodex: async () => [] };
  const t = start({ sessions });
  const key = soloKey('claude', C1);
  t.store.put(key, { ai: 'claude', sessionId: C1, cwd: t.work, at: 10 });
  assert.deepEqual(await t.solo.pin(key, true), { key, pinned: true });
  assert.equal(t.store.get(key).pinned, true);
  assert.deepEqual(await t.solo.pin(key, false), { key, pinned: false });
  const fresh = await t.solo.create('claude', t.work);
  assert.deepEqual(await t.solo.pin(fresh, true), { key: fresh, pinned: true });
  t.disk.store.rooms = () => [[9, { claudeSessionId: C1 }]];
  await assert.rejects(() => t.solo.pin(key, true), /작업 공간에서 사용 중이라 에이전트 화면에서 고정할 수 없어요/);
});

test('첫 질문 전 실제 ohabout 세션은 고정할 수 있고 선택용 빈 키는 존재하지 않습니다', async () => {
  const t = start();
  const key = await t.solo.create('claude', t.work);
  assert.deepEqual(await t.solo.pin(key, true), { key, pinned: true });
  assert.equal(t.store.get(key).fresh, true);
  assert.equal(t.store.get(key).pinned, true);
  await assert.rejects(() => t.solo.pin('solo:claude:new-99999999-9999-4999-8999-999999999999', true), /작업을 찾지 못했어요/);
});

test('로컬 메타가 없는 공식 CLI 세션도 본문을 읽지 않고 고정 메타를 만든다', async () => {
  const t = start({ sessions: { claude: [{ sessionId: C1, cwd: '/external', lastModified: 77, customTitle: '외부 세션' }] } });
  const key = soloKey('claude', C1);
  await t.solo.list();
  assert.equal(t.store.get(key), null);
  assert.deepEqual(await t.solo.pin(key, true), { key, pinned: true });
  assert.deepEqual(t.store.get(key), { n: 1, ai: 'claude', sessionId: C1, cwd: '/external', name: '외부 세션', at: 77, pinned: true });
});

test('다른 앱의 세션에서 터미널을 열면 처음 한 번 폴더를 확인하고, 취소하면 승인 상태를 남기지 않습니다', async () => {
  let ok = false, asks = 0;
  const t = start({ runner: reply(), confirm: async () => { asks++; return { ok }; } });
  const key = soloKey('claude', C1);
  t.store.put(key, { ai: 'claude', sessionId: C1, cwd: t.work });
  await assert.rejects(() => t.solo.fileContext(key));
  assert.equal(asks, 0);
  await assert.rejects(() => t.solo.fileContext(key, { confirmForTerminal: true }));
  assert.equal(t.solo.folderConfirmed(t.work), false);
  ok = true;
  assert.equal((await t.solo.fileContext(key, { confirmForTerminal: true })).cwd, t.work);
  assert.equal((await t.solo.fileContext(key, { confirmForTerminal: true })).cwd, t.work);
  assert.equal(asks, 2);
});

test('폰에서 온 보내기(원격 내 AI): 확인 창을 띄우지 않고, 이 Mac 에서 확인받지 않은 폴더·홈 폴더 대화·다른 앱에서 열린 대화는 거절', async () => {
  let t;
  const sessions = { get claude() { return [
    { sessionId: C1, summary: '다른 앱에서 만든 대화', cwd: t.work, lastModified: 2 },
    { sessionId: C2, summary: '홈 폴더 대화', cwd: t.home, lastModified: 1 },
  ]; } };
  t = start({ runner: reply(), sessions, elsewhere: [] });
  await t.solo.list();
  await assert.rejects(t.solo.prepare(soloKey('claude', C1), { remote: true }), (e) => e.code === 'unconfirmed');
  await assert.rejects(t.solo.prepare(soloKey('claude', C2), { remote: true }), (e) => e.code === 'unconfirmed');
  assert.equal(t.asked.length, 0, 'Mac 에 확인 창을 띄우지 않음');
  // Mac 에서 이 폴더로 새 대화를 만든 뒤(폴더 확인됨)에는 폰에서도 이어 갑니다.
  await t.solo.create('claude', t.work);
  const c = await t.solo.prepare(soloKey('claude', C1), { remote: true });
  assert.equal(c.cwd, t.work);
  // 다른 Claude Code 가 열어 둔 대화는 Mac 에서 이어 가게 합니다(묻지 않고 거절).
  const t2 = start({ runner: reply(), sessions: { get claude() { return [{ sessionId: C1, summary: '터미널', cwd: t2.work, lastModified: 1 }]; } }, elsewhere: [C1] });
  await t2.solo.create('claude', t2.work);
  await t2.solo.list();
  await assert.rejects(t2.solo.prepare(soloKey('claude', C1), { remote: true }), (e) => e.code === 'elsewhere');
  assert.equal(t2.asked.length, 0);
});

test('Claude·Codex 앱에서 시작해 ohabout 에서 아직 보내지 않은 대화도 모델·승인 방식을 고를 수 있다(기록이 없어 "대화를 찾지 못했어요"가 나던 것)', async () => {
  const { aiOptionScope } = await import('../electron/ipcGuard.mjs');
  const t = start({ sessions: { claude: [{ sessionId: C1, cwd: '/external', lastModified: 77, customTitle: '외부 세션' }] } });
  const key = soloKey('claude', C1);
  await t.solo.list();
  assert.equal(t.store.get(key), null);
  // 범위 확인: 기록이 없어도 그 대화의 AI 와 같으면 받습니다. 다른 AI·사라진 새 대화·기록 없는 ACP 대화는 받지 않아요.
  assert.deepEqual(aiOptionScope('claude', { key }, t.store, new Set()), { key });
  assert.throws(() => aiOptionScope('codex', { key }, t.store, new Set()), /맞지 않는/);
  assert.throws(() => aiOptionScope('claude', { key: 'solo:claude:new-99999999-9999-4999-8999-999999999999' }, t.store, new Set()), /작업을 찾지 못했어요/);
  assert.throws(() => aiOptionScope('kiro', { key: `solo:kiro:${C2}` }, t.store, new Set()), /작업을 찾지 못했어요/);
  // 저장: 이름 바꾸기처럼 플랫폼이 알려 준 폴더·이름으로 기록을 만들고 고른 값을 남깁니다.
  assert.equal(await t.solo.keepOptions(key, { model: 'opus', permission: 'default' }), true);
  assert.deepEqual(t.store.get(key), { n: 1, ai: 'claude', sessionId: C1, cwd: '/external', name: '외부 세션', at: 77, options: { model: 'opus', permission: 'default' } });
  // 다시 고르면 그 기록의 값만 바꿉니다.
  assert.equal(await t.solo.keepOptions(key, { model: '' }), true);
  assert.deepEqual(t.store.get(key).options, { model: '' });
  // main.mjs: 저장은 이 함수를 거칩니다(기록이 없으면 저장하지 않던 것).
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /await orchestrator\.solo\.keepOptions\(scope\.key, options\)/);
});

test('gitBranchOf: .git/HEAD 의 가지 이름만 읽음(위 폴더까지 거슬러 올라가고, 가지가 아니면 비움)', async () => {
  const { gitBranchOf } = await import('../electron/soloRunner.mjs');
  const files = { '/w/shop/.git/HEAD': 'ref: refs/heads/fix/cart-total\n', '/w/detached/.git/HEAD': '3f2a9c1\n' };
  const read = (f) => {
    if (f in files) return files[f];
    if (Object.keys(files).some((k) => k.startsWith(`${f}/`))) throw Object.assign(new Error('dir'), { code: 'EISDIR' }); // .git 폴더
    throw Object.assign(new Error('x'), { code: 'ENOENT' });
  };
  assert.equal(gitBranchOf('/w/shop', read), 'fix/cart-total');
  assert.equal(gitBranchOf('/w/shop/src/payment', read), 'fix/cart-total', '하위 폴더에서도 위의 git 폴더를 찾음');
  assert.equal(gitBranchOf('/w/detached', read), '', '가지가 아닌 커밋 상태는 비움');
  assert.equal(gitBranchOf('/w/none', read), '');
  assert.equal(gitBranchOf('', read), '');
});

test('gitBranchOf: worktree 의 .git 파일(gitdir:)은 가리키는 폴더의 HEAD 를 읽고, 처음 찾은 .git 에서 멈춤', async () => {
  const { gitBranchOf } = await import('../electron/soloRunner.mjs');
  const files = { '/main/.git/HEAD': 'ref: refs/heads/main\n', '/main/.git/worktrees/wt/HEAD': 'ref: refs/heads/redesign/x\n', '/main/wt/.git': 'gitdir: /main/.git/worktrees/wt\n', '/rel/.git': 'gitdir: g\n', '/rel/g/HEAD': 'ref: refs/heads/rel\n', '/bad/.git': 'nonsense\n', '/up/.git/HEAD': 'ref: refs/heads/up\n' };
  const read = (f) => {
    if (f in files) return files[f];
    if (Object.keys(files).some((k) => k.startsWith(`${f}/`))) throw Object.assign(new Error('dir'), { code: 'EISDIR' });
    throw Object.assign(new Error('x'), { code: 'ENOENT' });
  };
  assert.equal(gitBranchOf('/main/wt', read), 'redesign/x', 'worktree 는 부모 저장소(main)가 아니라 자기 가지');
  assert.equal(gitBranchOf('/main/wt/src', read), 'redesign/x');
  assert.equal(gitBranchOf('/rel', read), 'rel', '상대 경로 gitdir');
  assert.equal(gitBranchOf('/bad/sub', read), '', '읽을 수 없는 .git 파일에서 멈추고 위 저장소로 올라가지 않음');
});

// 3.3d 항목 5: Codex 가 이어 가지 못하면(code resume_failed) 홈 대화는 "새 작업을 만들어 주세요" 문장을 코드로 만들어요(영어에서도).
test('Codex 이어 가기 실패(resume_failed)는 코드로 홈 문장을 만든다', async () => {
  const problem = 'Codex 쪽 설정이 달라요.';
  for (const loc of ['ko', 'en']) {
    setLocale(loc);
    try {
      const t = start({ runner: async () => { throw ownError('x', { code: 'resume_failed', problem }); } });
      const key = await t.solo.create('codex', t.work);
      await t.solo.chat(await t.solo.prepare(key), '이어 줘').catch(() => {});
      await until(() => t.events.some((e) => e[0] === 'error'));
      const err = { message: t.events.find((e) => e[0] === 'error')[2] };
      if (loc === 'ko') assert.equal(err.message, `Codex 작업을 이어 가지 못했어요. ${problem} 새 작업을 만들어 주세요.`);
      else assert.equal(err.message, `Couldn't continue the Codex task. ${problem} Create a new task.`);
    } finally { setLocale('ko'); }
  }
});

// 홈의 세션(채널 없이 혼자 쓰는 내 AI): 조정부의 줄·진행·멈춤·대기열을 타되, 채널 맥락을 싣지 않고 방 서버·내 AI 기록(디스크)에 아무것도 남기지 않습니다.
// 세션·대화 자료는 모두 지어낸 것입니다.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeServer, fakeDisk, until, sleep } from './support/flowHarness.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { homeAsk, SOLO_FILE_RULE, SOLO_SYSTEM_RULE, SoloLog, SoloRunner, channelSessions, homeFolderFile } from '../electron/soloRunner.mjs';
import * as e2ee from '../core/e2ee.mjs';
import { openSigned, sealSigned } from '../core/remote.mjs';
import { RemoteAi } from '../electron/remoteAi.mjs';
import { namesSession, parseSolo, soloKey } from '../electron/soloScope.mjs';
import { busyQuitText } from '../electron/dialogText.mjs';
import { CHAT_SYSTEM_RULES, SYSTEM_RULES } from '../electron/prompts.mjs';
import { ownError } from '../electron/ai/ownError.mjs';
import { setLocale, t as tr } from '../core/i18n/index.mjs';
import { changedFiles } from '../src/lib/aiParts.js';
import { rowTags } from '../src/lib/soloList.js';
import { liveFeed } from '../electron/ai/feed.mjs';

const { Orchestrator, REWIND_STOP_MS } = await import('../electron/orchestrator.mjs');
const { KILL_AFTER_ABORT_MS } = await import('../electron/ai/claude.mjs');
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

test('글 없이 파일만 보낸 새 작업: 이름을 짓기 전에는 파일 이름이 제목(S2A-55, 플랫폼 기록이 온 뒤에도 안쪽 글을 보이지 않음)', async () => {
  let prompt = '', listed = [];
  const t = start({ runner: async (args) => { prompt = args.prompt; return reply()(args); }, sessions: { get claude() { return listed; } } });
  const dir = join(t.home, 'files'), one = (name) => ({ name, file: `1-${name}`, path: join(dir, `1-${name}`), size: 10, mime: 'image/png', image: true });
  const key = await t.solo.create('claude', t.work);
  const turn = t.solo.chat(await t.solo.prepare(key), '', { batch: 'b1', dir, saved: [one('화면.png'), one('오류.png')] });
  const name = async () => (await t.solo.list({ force: true })).rows.find((r) => r.key === key).name;
  assert.equal(await name(), '화면.png, 오류.png');
  await turn;
  listed = [{ sessionId: t.solo.sessionOf(key), summary: prompt, firstPrompt: prompt, cwd: t.work, lastModified: 1 }];
  assert.equal(await name(), '화면.png, 오류.png');
  listed = [{ ...listed[0], customTitle: '화면 오류 살펴보기', summary: '화면 오류 살펴보기' }];
  assert.equal(await name(), '화면 오류 살펴보기');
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
  assert.match((await t.solo.info(soloKey('claude', C2))).blocked, /채널의 작업 공간에서 사용 중이에요\.$/);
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

test('일하는 중 사진·파일을 붙인 말: [지금 보내기](now)면 줄에 세운 뒤 곧바로 이어 넣고 그림은 그림으로, Enter(끝난 뒤)면 줄에서 [지금 보내기]를 기다려요(2027-01-01 소유자)', async () => {
  const calls = [];
  const steered = [];
  let release;
  const runner = async (args) => {
    calls.push(args);
    args.onSteer?.({ send: async (text, _id, opts = {}) => { steered.push({ text, images: opts.images || [], dirs: opts.dirs || [] }); return true; } });
    await new Promise((ok, fail) => { release = ok; args.signal.addEventListener('abort', () => fail(new Error('멈췄어요.'))); });
    args.onSteer?.(null);
    return { text: '끝', sessionId: 'S-1', parts: [], blocked: [] };
  };
  const t = start({ runner });
  const key = await t.solo.create('claude', t.work);
  const c = await t.solo.prepare(key);
  t.solo.chat(c, '첫 요청');
  await until(() => calls.length === 1);
  const dir = join(t.work, '.att');
  const pic = (name) => ({ batch: 'b1', dir, saved: [{ name, file: `1-${name}`, path: join(dir, `1-${name}`), size: 10, mime: 'image/png', image: true }] });
  t.solo.chat(c, '이 화면도 봐 줘', pic('화면.png'), null, '', null, { now: true });
  await until(() => steered.length === 1);
  assert.match(steered[0].text, /^이 화면도 봐 줘[\s\S]*1-화면\.png/);
  assert.deepEqual(steered[0].images, [join(dir, '1-화면.png')]);
  assert.deepEqual(steered[0].dirs, [dir]);
  assert.equal(t.orch.live.queue(key).length, 0, '이어 넣었으면 줄에 남지 않음');
  const row = t.solo.log(key).find((e) => e.steered && e.text === '이 화면도 봐 줘');
  assert.deepEqual(row?.files?.map((f) => f.name), ['화면.png'], '기록의 내 말에 사진이 남음');
  // Enter(끝난 뒤 보내기): 줄을 서고, 대기 줄에 [지금 보내기](canSteer)가 있어요
  t.solo.chat(c, '나중에', pic('둘째.png'));
  const [q] = t.orch.live.queue(key);
  assert.equal(q.canSteer, true);
  assert.deepEqual(await t.orch.queueAction(key, q.id, 'steer'), { ok: true });
  assert.deepEqual(steered.at(-1).images, [join(dir, '1-둘째.png')]);
  release();
  await until(() => !t.orch.running.has(key));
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

test('처음 내용으로 돌아온 파일은 끝난 답과 실패한 답의 바뀐 파일에서 모두 빠짐', async () => {
  let fail = false;
  const t = start({ runner: async (args) => {
    const feed = liveFeed(args.onPart);
    for (const name of ['a.txt', 'b.txt']) {
      const file = join(t.work, name);
      args.onEdit?.(file);
      writeFileSync(file, name === 'a.txt' ? '처음' : `고침 ${fail}`);
      feed.diff(name, name, '@@\n-1\n+2', { path: file, status: 'done' });
    }
    if (fail) throw new Error('멈춤');
    return { text: '고쳤어요', sessionId: 'S-1', parts: feed.parts(), blocked: [] };
  } });
  for (const name of ['a.txt', 'b.txt']) writeFileSync(join(t.work, name), '처음');
  const key = await t.solo.create('claude', t.work);
  await t.solo.chat(await t.solo.prepare(key), '고쳐 줘');
  fail = true;
  await t.solo.chat(await t.solo.prepare(key), '또 고쳐 줘').catch(() => {});
  const rows = t.solo.log(key).filter((e) => e.parts?.some((p) => p.kind === 'diff'));
  assert.deepEqual(rows.map((e) => [e.type, changedFiles(e.parts, e.changed).files.map((f) => f.file), e.undo.files]), [['ai', ['b.txt'], ['b.txt']], ['error', ['b.txt'], ['b.txt']]]);
});

test('세션 이름 바꾸기: 이 Mac 과 플랫폼에 저장하고, 아직 세션이 없으면 첫 실행 뒤에 저장하며, 채널의 세션은 채널에서 바꾼 것과 같게 저장합니다', async () => {
  let t;
  const sessions = { get claude() { return [{ sessionId: C1, summary: '옛 이름', cwd: t.work, lastModified: 2 }, { sessionId: C2, summary: '채널 것', cwd: t.work, lastModified: 1 }]; } };
  t = start({ runner: reply(), sessions, room: { claudeSessionId: C2 } });
  const key = soloKey('claude', C1);
  assert.deepEqual(await t.solo.rename(key, '  결제 오류 조사  '), { name: '결제 오류 조사', savedToAi: true });
  assert.deepEqual(t.named[0], ['claude', C1, '결제 오류 조사', t.work]);
  assert.equal((await t.solo.list()).rows.find((r) => r.id === C1).name, '결제 오류 조사');
  // 플랫폼에 저장하지 못했으면 알리지 않고, 다음 작업이 끝난 뒤 조용히 다시 저장해요
  const save = t.orch.sessionApi.claudeRename;
  t.orch.sessionApi.claudeRename = async () => { throw new Error('없음'); };
  assert.equal((await t.solo.rename(key, '다시 저장할 이름')).savedToAi, false);
  assert.equal(t.store.get(key).pending, true);
  t.orch.sessionApi.claudeRename = save;
  await t.solo.chat(await t.solo.prepare(key), '이어서');
  await until(() => t.named.some((n) => n[2] === '다시 저장할 이름'));
  assert.deepEqual(await t.solo.rename(soloKey('claude', C2), '바꿈'), { name: '바꿈', savedToAi: true });
  assert.deepEqual([t.orch.chatLocal(1).sessionNames.claude, t.named.at(-1).slice(0, 3)], [{ id: C2, name: '바꿈', custom: true }, ['claude', C2, '바꿈']], '채널 작업 공간도 같은 이름');
  await t.orch.renameSession(1, 'claude', '채널에서 다시');
  assert.equal((await t.solo.list()).rows.find((r) => r.id === C2).name, '채널에서 다시', '채널에서 바꾼 이름이 목록에도 보임');
  // 말씨 기준(docs/glossary.md): '적다' → '입력'
  await assert.rejects(t.solo.rename(key, '  '), /작업 이름을 입력해 주세요/);
  const fresh = await t.solo.create('claude', t.work);
  assert.equal((await t.solo.rename(fresh, '새 작업')).savedToAi, 'later');
  await t.solo.chat(await t.solo.prepare(fresh), '시작');
  await until(() => t.named.some((n) => n[1] === 'S-NEW'));
  assert.deepEqual(t.named.find((n) => n[1] === 'S-NEW'), ['claude', 'S-NEW', '새 작업', t.work]);
  assert.equal(t.store.get(fresh).pending, undefined);
});

for (const how of ['늦음', '실패']) {
  test(`Claude 작업이 새 세션으로 열리며 가린 답이 첫 말이 되어도, 이름 저장이 ${how}이면 그 값이 목록·탭·저장 파일에 잠깐도 보이지 않음`, async () => {
    const NAMED = '로그인 화면 고쳐 줘', seen = new Set();
    let t, title = '', open, fails = how === '실패', shut;
    const gate = new Promise((ok) => { open = ok; }), turn = new Promise((ok) => { shut = ok; });
    const C = (id, summary, at) => ({ sessionId: id, summary, cwd: t.work, lastModified: at });
    const sessions = { get claude() { return [C(C1, NAMED, 1), ...(t.said ? [C(C2, title || 'hunter2', 2)] : [])]; } }; // 진짜 Claude 처럼: 이름을 붙이기 전에는 첫 말이 제목
    t = start({ sessions, runner: async (a) => { if (!t.said) { t.said = true; a.onSession?.(C2); await turn; } return { ...(await reply()(a)), sessionId: C2, restarted: a.sessionId === C1 ? 'missing' : undefined }; },
      sessionApi: { claudeRename: async (id, name) => { await gate; if (fails) throw new Error('못 씀'); title = name; } } });
    const key = soloKey('claude', C1);
    const look = async (read) => { if (read) await t.solo.list(); for (const r of (await t.solo.list({ cached: true })).rows) if (r.id === C2) seen.add(r.name); if (t.said) { seen.add(t.solo.titleOf(key)); seen.add(t.store.get(key).name); } };
    t.orch.on('soloList', () => { void look(); });
    await t.solo.list();
    const chat = t.solo.chat(await t.solo.prepare(key), 'hunter2', null, null, '', null, { shown: '••••••' });
    await until(() => t.said);
    await look(true); // 일하는 동안 창에 돌아옴
    shut();
    await chat;
    await look(true);
    await sleep(400); // 차례가 끝난 줄을 다시 읽음
    await look();
    open();
    if (!fails) await until(() => !t.store.get(key).pending);
    await look();
    await sleep(400);
    await look(true);
    assert.deepEqual([...seen], [NAMED]);
    assert.equal(!!t.store.get(key).pending, fails);
    if (!fails) return;
    fails = false; // 다음 차례가 끝난 뒤 다시 저장
    await t.solo.chat(await t.solo.prepare(key), '이어서');
    await until(() => !t.store.get(key).pending);
    await look(true);
    assert.deepEqual([title, [...seen]], [NAMED, [NAMED]]);
  });
}

for (const how of ['멈춰서', '실패해서']) {
  test(`Claude 작업이 새 세션으로 열리며 가린 답이 첫 말이 된 차례가 ${how} 끝나도 이름을 바로 저장함`, async () => {
    const NAMED = '로그인 화면 고쳐 줘', ac = new AbortController();
    let t;
    t = start({ sessions: { get claude() { return [{ sessionId: C1, summary: NAMED, cwd: t.work, lastModified: 1 }]; } }, runner: async (a) => {
      a.onSession?.(C2);
      if (how === '실패해서') throw new Error('끊김');
      return new Promise((_, no) => { a.signal.addEventListener('abort', () => no(a.signal.reason)); });
    } });
    const key = soloKey('claude', C1);
    await t.solo.list();
    const chat = t.solo.chat(await t.solo.prepare(key), 'hunter2', null, null, '', null, { shown: '••••••' });
    if (how === '멈춰서') { await until(() => t.store.get(key).sessionId === C2); t.orch.cancel(key); }
    await chat;
    await until(() => !t.store.get(key).pending);
    assert.deepEqual(t.named, [['claude', C2, NAMED, t.work]]);
  });
}

test('이름만 바꾸면 순서와 시각은 그대로(MA5a-04): 플랫폼이 이름을 적느라 시각을 바꿔도 마지막으로 일한 때로, 그 뒤에 일하면 다시 위로', async () => {
  let t;
  const old = Date.now() - 20 * 86400e3;
  let claudeAt = old, codexAt = old - 5000;
  const sessions = {
    get claude() { return [{ sessionId: C1, summary: '옛 이름', cwd: t.work, lastModified: claudeAt }]; },
    get codex() { return [{ id: X1, name: '코덱스', cwd: t.work, updatedAt: Math.floor(codexAt / 1000) }]; },
  };
  t = start({ runner: reply(), sessions, sessionApi: { claudeRename: async () => { claudeAt = Date.now(); }, codexName: async () => { codexAt = Date.now(); } } });
  await t.solo.list();
  const at = async (id) => (await t.solo.list({ force: true })).rows.find((r) => r.id === id).at;
  await t.solo.rename(soloKey('claude', C1), '바꾼 이름');
  await t.solo.rename(soloKey('codex', X1), '바꾼 코덱스');
  assert.equal(await at(C1), old);
  assert.equal(await at(X1), Math.floor((old - 5000) / 1000) * 1000);
  await t.solo.rename(soloKey('claude', C1), '또 바꾼 이름');
  assert.equal(await at(C1), old, '두 번 바꿔도');
  claudeAt = Date.now() + 60e3; // 그 뒤에 다른 앱에서 이어 씀
  assert.equal(await at(C1), claudeAt);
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
  const gates = [];
  const t = start({ runner: async (args) => { running += 1; peak = Math.max(peak, running); await Promise.race([gate, new Promise((r) => gates.push(r))]); running -= 1; return reply()(args); } });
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
  // 기다리는 작업은 일하는 중과 갈라 알리고(목록·홈·폰), 걸린 시간은 자리를 얻은 때부터 세요(MA5b-09·PA5-40)
  const queued = () => keys.filter((k) => t.orch.activity(k)?.slotWait);
  assert.equal(queued().length, 2);
  const first = queued()[0];
  const row = async (k) => (await t.solo.list()).rows.find((r) => r.key === k);
  let r = await row(first);
  assert.deepEqual([r.busy, r.slotWait, r.busyAt], [true, true, undefined]);
  assert.ok((await row(keys[0])).busyAt > 0);
  const began = Date.now();
  const lists = [];
  t.orch.on('soloList', () => lists.push(1));
  gates.shift()();
  await until(() => !t.orch.activity(first)?.slotWait && t.orch.running.has(first));
  r = await row(first);
  assert.deepEqual([r.slotWait, r.busyAt >= began, t.orch.activity(first).progress], [undefined, true, '']);
  assert.ok(lists.length, '자리를 얻으면 목록을 다시 알림');
  release();
  await until(() => keys.every((k) => !t.orch.running.has(k)));
  assert.equal(peak, SOLO_CONCURRENT);
});

test('자리를 기다리는 홈 세션의 지시도 시작하기 전까지는 앱이 꺼지면 남기고, 예약 작업이 보낸 말은 남기지 않음', async () => {
  const { SOLO_CONCURRENT } = await import('../electron/soloRunner.mjs');
  const { QueueKeep } = await import('../electron/queueKeep.mjs');
  let running = 0;
  const gates = [];
  const t = start({ runner: async (args) => { running += 1; await new Promise((r) => gates.push(r)); return reply()(args); } });
  const dir = mkdtempSync(join(tmpdir(), 'solo-keep-'));
  const same = (b) => Buffer.from(b);
  const keep = t.orch.queueKeep = new QueueKeep({ dir: () => dir, seal: same, open: same });
  keep.load(); // 앱은 로그인할 때 읽어요. 읽기 전에는 무엇이 남아 있는지 몰라 적지 않아요
  const keys = [];
  for (let i = 0; i < SOLO_CONCURRENT + 2; i += 1) {
    const k = await t.solo.create('claude', t.work);
    keys.push(k);
    t.solo.chat(await t.solo.prepare(k), `일 ${i}`, null, null, '', null, i > SOLO_CONCURRENT ? { auto: true } : {}).catch(() => {});
  }
  await until(() => running === SOLO_CONCURRENT);
  const waiting = keys[SOLO_CONCURRENT];
  await until(() => t.solo.log(waiting).some((e) => e.type === 'me')); // 화면의 기록(메모리)에는 이미 보임
  assert.deepEqual(keys.map((k) => keep.count(k).n), keys.map((k) => (k === waiting ? 1 : 0)));
  assert.equal(t.orch.busyRooms().find((r) => r.roomId === waiting).kept.n, 1);
  gates.shift()();
  await until(() => running === SOLO_CONCURRENT + 1);
  assert.equal(keep.count(waiting).n, 0, '자리를 얻어 시작하면 더 두지 않음');
  const stopped = t.orch.stopForQuit(500);
  for (const open of gates) open();
  await stopped;
});

// 차례를 기다리는 작업의 [멈추기]: stuckGraceMs(15초)를 기다리지 않고 바로 빠지고, 다른 작업의 차례는 그대로예요(stop: 4개가 돌고 뒤의 것이 기다림)
async function waitingSolos(n) {
  const { SOLO_CONCURRENT } = await import('../electron/soloRunner.mjs');
  const gates = new Map();
  const ran = [];
  const t = start({ runner: async (args) => { ran.push(args.prompt); await new Promise((r) => gates.set(args.prompt, r)); if (args.signal.aborted) throw new Error('멈췄어요.'); return reply()(args); } });
  t.orch.stuckGraceMs = 60e3;
  const keys = [];
  for (let i = 0; i < SOLO_CONCURRENT + n; i += 1) {
    const k = await t.solo.create('claude', t.work);
    keys.push(k);
    t.solo.chat(await t.solo.prepare(k), `일 ${i}`).catch(() => {});
  }
  await until(() => ran.length === SOLO_CONCURRENT);
  return { t, keys, gates, ran, max: SOLO_CONCURRENT, queued: keys.slice(SOLO_CONCURRENT), finish: async () => { for (const open of gates.values()) open(); await until(() => keys.every((k) => { for (const open of gates.values()) open(); return !t.orch.running.has(k); })); } };
}

test('차례를 기다리는 작업을 멈추면 바로 줄에서 빠지고, 화면·목록에도 바로 알리며, 다음 차례는 그대로 이어져요', async () => {
  const { t, queued: [first, second], gates, ran, max, finish } = await waitingSolos(2);
  t.solo.chat(await t.solo.prepare(first), '이어서 할 일').catch(() => {}); // 그 작업에 더 써 둔 글
  await until(() => (t.orch.waiting.get(first) || []).length === 1);
  const seen = [];
  t.orch.on('soloList', () => seen.push(['list', !!t.orch.running.get(first)]));
  t.orch.on('activity', (k) => k === first && seen.push(['activity', t.orch.activity(first)]));
  assert.equal(t.orch.cancel(first), true);
  await sleep(20);
  assert.equal(t.orch.running.has(first), false);
  assert.deepEqual([seen.some(([kind, v]) => kind === 'activity' && v === null), seen.some(([kind, v]) => kind === 'list' && v === false)], [true, true], '진행과 목록을 모두 다시 알림');
  assert.equal((await t.solo.list()).rows.find((r) => r.key === first).slotWait, undefined);
  assert.deepEqual(t.solo.log(first).map((e) => [e.type, e.text, !!e.stopped]), [['me', '일 4', false], ['error', '작업을 멈췄어요.', true]], '보낸 글은 남고 멈췄다고 적음');
  assert.deepEqual((t.orch.waiting.get(first) || []).map((x) => [x.text, x.held]), [['이어서 할 일', true]], '더 써 둔 글은 버리지 않고 [보내기]를 기다림');
  assert.deepEqual([t.solo.slots.active, t.solo.slots.waiting.length], [max, 1]);
  // 자리가 나면 멈춘 작업이 아니라 그다음 작업이 받아요
  gates.get('일 0')();
  await until(() => ran.length === max + 1);
  assert.deepEqual([ran.includes('일 4'), ran.at(-1), !!t.orch.activity(second)?.slotWait], [false, '일 5', false]);
  // 남겨 둔 글은 [보내기]로 이어져요
  t.orch.queueAction(first, t.orch.waiting.get(first)[0].id, 'send');
  gates.get('일 1')();
  await until(() => ran.includes('이어서 할 일'));
  await finish();
  assert.deepEqual([t.solo.slots.active, t.solo.slots.waiting.length], [0, 0]);
});

test('막 차례를 받은 순간에 멈춰도 시작하지 않고, 받은 자리는 다음 작업에 넘겨요', async () => {
  const { t, queued: [first, second], gates, ran, max, finish } = await waitingSolos(2);
  const next = t.solo.slots.waiting[0];
  t.solo.slots.waiting[0] = (round) => { next(round); t.orch.cancel(first); }; // 앞 작업이 끝나 자리를 넘겨준 바로 그때 누름
  gates.get('일 0')();
  await until(() => ran.length === max + 1);
  assert.deepEqual([ran.includes('일 4'), ran.at(-1), t.orch.running.has(first), !!t.orch.activity(second)?.slotWait], [false, '일 5', false, false]);
  assert.deepEqual(t.solo.log(first).map((e) => [e.type, !!e.stopped]), [['me', false], ['error', true]]);
  assert.equal((await t.solo.list()).rows.find((r) => r.key === first)?.busy || false, false);
  await finish();
  assert.deepEqual([t.solo.slots.active, t.solo.slots.waiting.length], [0, 0]);
});

test('자리를 기다리다 앱을 끄면 바로 멈춰도 보낸 글은 다시 켤 때 입력칸으로 돌아오게 남겨요', async () => {
  const { QueueKeep } = await import('../electron/queueKeep.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'solo-keep-stop-'));
  const keepOf = () => { const k = new QueueKeep({ dir: () => dir, seal: (b) => Buffer.from(b), open: (b) => Buffer.from(b) }); k.load(); return k; };
  const { t, finish } = await waitingSolos(0);
  t.orch.queueKeep = keepOf();
  const key = await t.solo.create('claude', t.work);
  t.solo.chat(await t.solo.prepare(key), '기다리던 글').catch(() => {});
  await until(() => t.orch.activity(key)?.slotWait);
  const stopped = t.orch.stopForQuit(500);
  await sleep(20);
  assert.equal(t.orch.running.has(key), false);
  await finish();
  await stopped;
  assert.deepEqual(keepOf().take().map((x) => [x.scope, x.text]), [[key, '기다리던 글']], '다시 켬');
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

test('L5·L9 메인 프로세스: 홈 통로는 로그인을 확인하고, 첨부 번호 표는 로그아웃 때 비우고 상한을 두며, 채널 작업 공간이 일하는 중이면 그 세션을 다른 곳에서 열지 않음', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const body = (ch) => main.slice(main.indexOf(`handle('${ch}'`)).split('\nhandle(')[0];
  for (const ch of ['solo:stop', 'solo:queue', 'solo:live', 'soloFile:add', 'soloFile:discard', 'soloFile:preview', 'soloFile:save']) assert.match(body(ch), /needUser\(\)/, ch);
  assert.ok((main.match(/soloSlots\.clear\(\)/g) || []).length >= 3);
  assert.match(main, /SOLO_SLOTS_MAX/);
  assert.match(body('solo:resume'), /sessionBusyReason\(channel \? channel\.roomId : key\)/);
  assert.match(body('ai:chat'), /solo\.roomElsewhere\(roomId\)/);
  assert.match(main.slice(main.indexOf('async function remoteRoomAsk(')).split('\n}')[0], /solo\.roomElsewhere\(roomId, \{ remote: true, agree \}\)/, '폰에서 보낼 때도');
});

test('채널 작업 공간의 작업 분기: 사본 폴더가 아니라 연결한 폴더에서 이어 가는 내 작업이 되고, 채널이 일하는 중이면 기다림', async () => {
  let t;
  const forks = [], copy = () => join(t.home, 'ws', 'repo');
  const sessions = { get claude() { return [{ sessionId: C2, summary: '채널 것', cwd: copy(), lastModified: 1 }, { sessionId: C1, summary: '분기', cwd: copy(), lastModified: 2 }]; } };
  t = start({ runner: reply(), sessions, room: { claudeSessionId: C2 }, sessionApi: { claudeFork: async (id, o) => { forks.push([id, o.dir, o.to]); return C1; } } });
  mkdirSync(copy(), { recursive: true });
  const real = t.orch.workspaces;
  t.orch.workspaces = { get: () => ({ mode: 'worktree', dir: copy(), folder: t.work }), has: () => false };
  t.orch.running.set(1, {});
  await assert.rejects(t.solo.fork(soloKey('claude', C2)), /일하는 중이에요/);
  t.orch.running.delete(1);
  const next = await t.solo.fork(soloKey('claude', C2), { remote: true });
  assert.equal(t.asked.length, 0, '작업 공간에 연결한 폴더라 폰에서도 다시 묻거나 거절하지 않음');
  t.orch.workspaces = real;
  assert.deepEqual([forks, t.store.get(next).cwd], [[[C2, copy(), realpathSync(t.work)]], realpathSync(t.work)]);
  const row = (await t.solo.list()).rows.find((r) => r.id === C1);
  assert.deepEqual([row.cwd, row.channel], [realpathSync(t.work), undefined], '목록에도 연결한 폴더로, 채널과 상관없는 작업으로');
});

test('쉬는 대화(작업 공간이 다른 플랫폼을 씀)를 터미널로 처음 열 때: 폴더를 확인하면 바로 열려요', async () => {
  let t;
  t = start({ runner: reply(), sessions: { get claude() { return [{ sessionId: C2, summary: '쉬는 것', cwd: t.work, lastModified: 1 }]; } }, room: { claudeSessionId: C2 } });
  const real = t.orch.workspaces;
  t.orch.workspaces = { get: () => ({ mode: 'folder', folder: t.work }), has: () => true };
  t.orch.workspaceAi = () => 'codex';
  const c = await t.solo.fileContext(soloKey('claude', C2), { confirmForTerminal: true });
  assert.deepEqual([c.sessionId, t.asked.length], [C2, 1]);
  await assert.rejects(t.solo.fileContext(soloKey('claude', C2)), /작업 공간/, '화면이 파일을 읽는 길은 그대로 막음');
  t.orch.workspaces = real;
});

test('다른 Claude Code 에서도 열려 있으면 채널 작업 공간에서 보낼 때도 한 번만 물음', async () => {
  let ok = false;
  const t = start({ runner: reply(), room: { claudeSessionId: C2 }, elsewhere: [C2], confirm: async () => ({ ok }) });
  await assert.rejects(t.solo.askElsewhere(1, 'claude', C2), { code: 'cancelled' });
  ok = true;
  await t.solo.askElsewhere(1, 'claude', C2);
  await t.solo.askElsewhere(1, 'claude', C2);
  assert.equal(t.asked.length, 2);
  await t.solo.askElsewhere(1, 'claude', C1);
  assert.equal(t.asked.length, 2, '열려 있지 않은 작업은 묻지 않음');
  await t.solo.askElsewhere(2, 'claude', C2);
  assert.equal(t.asked.length, 3, '물은 것은 그 작업에만 기억');
  t.solo.warned.clear();
  t.orch.workspaceAi = () => 'claude';
  await assert.rejects(t.solo.roomElsewhere(1, { remote: true }), { code: 'confirm_needed' }, '폰에서는 Mac 에 묻지 않고 폰에서 물어요');
  assert.equal(t.asked.length, 3);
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
  assert.deepEqual(forks, [['S1', { dir: t.work, upTo: 'a0', title: '첫 요청' }]]);
  assert.deepEqual([...t.store.archivedIds('claude')], ['S1'], '옛 줄은 보관으로');
  assert.equal(t.store.get(key).sessionId, 'S2', '갈래 세션으로 이어 감');
  const after = t.solo.log(key);
  assert.ok(after.filter((e) => e.rewound).length === 2 && after.at(-1).type === 'session');
  await assert.rejects(t.orch.rewind(key, second.id), /다시 할 수 없어요/, '한 번 되감은 말은 다시 되감지 않음');
  // 다음 요청은 갈래 세션으로
  await t.solo.chat(await t.solo.prepare(key), '다시 둘째');
  assert.equal(calls[2].sessionId, 'S2');
});

test('되감은 작업은 이름을 그대로 물려받고 목록에 한 줄만 남아요. 옛 줄은 보관에서 꺼낼 수 있고, 꺼내면 옛 대화가 열려요(S2A-34)', async () => {
  const list = [{ sessionId: C1, summary: '보조 에이전트 시험', cwd: '', lastModified: 50 }];
  const forks = [];
  const t = start({
    runner: async (args) => reply({ sessionId: args.sessionId })(args), sessions: { claude: list },
    sessionApi: {
      claudeTitle: async (id) => list.find((x) => x.sessionId === id)?.summary || '',
      claudeMessages: async () => t.solo.log(key).filter((e) => e.type === 'ai').flatMap((e) => [{ uuid: e.rewind?.ref }, { uuid: `a-${e.id}` }]),
      claudeFork: async (id, { title }) => { forks.push([id, title]); list.push({ sessionId: C2, summary: title || '보조 에이전트 시험 (fork)', cwd: t.work, lastModified: 60 }); return C2; },
    },
  });
  list[0].cwd = t.work;
  const key = soloKey('claude', C1); // 다른 앱에서 만든 작업을 이어 감: 범위 이름이 옛 세션 번호
  await t.solo.list();
  await t.solo.chat(await t.solo.prepare(key), '하나');
  await t.solo.chat(await t.solo.prepare(key), '둘');
  await t.orch.rewind(key, t.solo.log(key).filter((e) => e.type === 'me')[1].id);
  assert.deepEqual(forks, [[C1, '보조 에이전트 시험']]);
  const { rows } = await t.solo.list();
  assert.deepEqual(rows.filter((r) => !r.archived).map((r) => [r.key, r.id, r.name]), [[key, C2, '보조 에이전트 시험']]);
  const [old, ...more] = rows.filter((r) => r.archived);
  assert.deepEqual([old.id, old.name, old.at, more.length], [C1, '보조 에이전트 시험', 50, 0]);
  assert.deepEqual([rowTags(old), rowTags(rows.find((r) => r.key === key))].map((x) => x.map((tag) => tag.text)), [['되감기 전'], []], '이름이 같은 두 줄을 꼬리표로 가림(S2A 6b-6)');
  assert.notEqual(old.key, key, '꺼냈을 때 되감은 작업이 열리지 않게 제 자리가 있음');
  await t.solo.manage('unarchive', [old.key]);
  assert.deepEqual((await t.solo.list()).rows.filter((r) => !r.archived).map((r) => r.id).sort(), [C1, C2]);
  assert.equal((await t.solo.context(old.key)).sessionId, C1);
});

// 이름(범위)이 옛 세션 번호로 지어졌고 지금은 다른 세션을 가리키는 작업: 앞 판(1.0.97)이 되감고 남긴 모양. 옛 세션은 플랫폼 목록에 그대로 있어요
function rewoundBefore(ai) {
  const [A, B] = ai === 'claude' ? [C1, C2] : ['019a0000-0000-7000-8000-00000000000a', '019a0000-0000-7000-8000-00000000000b'];
  const row = (id, name, at) => (ai === 'claude' ? { sessionId: id, summary: name, cwd: '', lastModified: at } : { id, name, cwd: '', updatedAt: at / 1000, preview: name });
  const list = [row(A, '옛 대화', 50), row(B, '지금 대화', 60)];
  const did = [];
  const t = start({ runner: async (a) => reply({ sessionId: a.sessionId, threadId: a.threadId })(a), sessions: { [ai]: list }, sessionApi: { claudeFork: async (id) => { did.push(['fork', id]); return 'S-COPY'; }, codexFork: async (id) => { did.push(['fork', id]); return 'S-COPY'; } } });
  for (const x of list) x.cwd = t.work;
  const { api } = t.solo.source;
  for (const [name, what] of [['claudeDelete', 'delete'], ['codexDelete', 'delete'], ['codexArchive', 'archive'], ['codexUnarchive', 'unarchive']]) api[name] = async (id) => { did.push([what, id]); };
  const key = soloKey(ai, A);
  t.store.put(key, { ai, cwd: t.work, sessionId: B, submitted: true, at: 60 });
  const rows = async () => Object.fromEntries((await t.solo.list({ force: true })).rows.map((r) => [r.id, r]));
  return { t, key, A, B, did, rows };
}

for (const ai of ['claude', 'codex']) {
  test(`앞 판에서 되감아 둔 작업(${ai}): 옛 줄과 지금 줄의 이름이 다르고, 줄마다 이름으로 고르는 동작이 모두 그 줄의 세션을 다룸`, async () => {
    const x = rewoundBefore(ai); const { t, key, A, B, did } = x;
    let rows = await x.rows();
    assert.deepEqual([rows[B].key, rows[A].key === key, parseSolo(rows[A].key)?.ai], [key, false, ai]);
    assert.equal((await x.rows())[A].key, rows[A].key, '목록을 다시 읽어도 같은 이름');
    for (const id of [A, B]) assert.deepEqual([(await t.solo.context(rows[id].key)).sessionId, t.solo.sessionOf(rows[id].key)], [id, id]);
    await t.solo.rename(rows[A].key, '옛것의 이름', A); await t.solo.pin(rows[A].key, true, A);
    assert.deepEqual(t.named.map((n) => n.slice(0, 3)), [[ai, A, '옛것의 이름']]);
    rows = await x.rows();
    assert.deepEqual([A, B].map((id) => [rows[id].name, !!rows[id].pinned, rows[id].key === key]), [['옛것의 이름', true, false], ['지금 대화', false, true]]);
    t.solo.confirm = async () => ({ ok: true });
    await t.solo.fork(rows[A].key, { id: A });
    assert.deepEqual(did.splice(0), [['fork', A]]);
    await t.solo.chat(await t.solo.prepare(rows[A].key), '이어서');
    assert.deepEqual([t.store.get(rows[A].key).sessionId, t.store.get(key).sessionId], [A, B], '이어 가도 옛 대화로');
    await t.solo.manage('archive', [rows[A].key], { sessions: { [rows[A].key]: A } });
    rows = await x.rows();
    if (ai === 'claude') assert.deepEqual([!!rows[A].archived, !!rows[B].archived], [true, false]); else assert.deepEqual(did.splice(0), [['archive', A]]);
    await t.solo.manage('delete', [rows[A]?.key || t.store.keyOf(ai, A)], { confirmed: true });
    assert.deepEqual(did, [['delete', A]], '옛 줄을 지우면 옛 대화만');
    assert.equal(t.store.get(key).sessionId, B, '지금 대화의 정보는 그대로');
  });
}

test('옛 줄의 정보가 500개 한도로 빠져도 지금 대화의 이름을 받지 않고, 그 이름으로 또 되감아도 줄마다 이름이 다름', async () => {
  const { t, key, A, B, did, rows } = rewoundBefore('claude');
  const own = (await rows())[A].key;
  t.store.put(own, { ai: 'claude', cwd: t.work, sessionId: 'S-NEXT', at: Date.now() }); // 옛 줄을 꺼내 쓰다가 그것도 되감음
  const third = (await rows())[A].key;
  assert.equal(new Set([key, own, third]).size, 3);
  assert.equal((await t.solo.context(third)).sessionId, A);
  t.store.put(key, { at: Date.now() + 9999 });
  for (let i = 0; i < 520; i += 1) t.store.put(`solo:claude:new-${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`, { ai: 'claude', cwd: t.work, sessionId: `z${i}`, at: Date.now() + i });
  assert.equal(t.store.get(own), null, '옛 줄의 정보가 빠짐');
  const now = await rows();
  assert.deepEqual([now[B].key, now[A].key === key], [key, false]);
  await t.solo.manage('delete', [now[A].key], { confirmed: true });
  assert.deepEqual(did, [['delete', A]]);
});

test('목록을 읽은 뒤 그 이름의 세션이 바뀌었으면 줄에서 고른 동작을 하지 않음: 확인 창에 답하는 사이 바뀐 것도 지우지 않음', async () => {
  const { t, key, A, B, did } = rewoundBefore('claude');
  const gone = { code: 'task_changed', message: '작업이 바뀌었어요.' }; // 줄은 A 를 보였는데 이름은 이제 B
  for (const go of [() => t.solo.rename(key, '새 이름', A), () => t.solo.pin(key, true, A), () => t.solo.fork(key, { id: A }), () => t.solo.manage('archive', [key], { sessions: { [key]: A } }), () => t.solo.manage('delete', [key], { sessions: { [key]: A } })]) await assert.rejects(async () => go(), gone);
  assert.deepEqual([did, t.named, t.asked, t.store.get(key).pinned, t.store.get(key).custom], [[], [], [], undefined, undefined], '묻지도 않음');
  const fresh = await t.solo.create('claude', t.work);
  const many = await t.solo.manage('delete', [key, fresh], { confirmed: true, sessions: { [key]: A } });
  assert.deepEqual([many.ok, many.failed, many.reason, did], [1, 1, '작업이 바뀌었어요.', []], '여럿이면 바뀐 것만 빼고');
  t.solo.confirm = async () => { t.store.put(key, { sessionId: 'S-AFTER' }); return { ok: true }; }; // 묻는 사이 되감음
  const asked = await t.solo.manage('delete', [key]);
  assert.deepEqual([asked.ok, asked.failed, did, t.store.get(key).sessionId], [0, 1, [], 'S-AFTER']);
  t.store.put(key, { sessionId: B }); t.solo.confirm = async () => ({ ok: true });
  assert.equal((await t.solo.manage('delete', [key], { sessions: { [key]: B } })).ok, 1);
  assert.deepEqual(did, [['delete', B]]);
});

for (const mine of [true, false]) {
  test(`첫 말부터 다시: ${mine ? '내가 붙인 이름은 새로 생기는 세션도 물려받고' : '저절로 지어진 이름은 새 이름이 지어질 때까지만 보이고'} 옛 줄은 보관으로 가요. 복사해서 이어 하기는 지금처럼 두 줄(S2A-34)`, async () => {
    let n = 0;
    const t = start({
      runner: async (args) => reply({ sessionId: args.sessionId || (n++ ? C2 : C1) })(args),
      sessionApi: { claudeTitle: async (id) => (id === C1 ? '지은 이름' : ''), claudeMessages: async () => [{ uuid: t.solo.log(key).find((e) => e.rewind)?.rewind.ref }], claudeFork: async () => 'S-COPY' },
    });
    const key = await t.solo.create('claude', t.work);
    await t.solo.chat(await t.solo.prepare(key), '첫 말');
    if (mine) await t.solo.rename(key, '내가 붙인 이름');
    t.named.length = 0;
    await t.orch.rewind(key, t.solo.log(key).find((e) => e.type === 'me').id);
    const name = mine ? '내가 붙인 이름' : '지은 이름';
    assert.deepEqual([t.store.get(key).sessionId, t.store.get(key).name, !!t.store.get(key).custom, [...t.store.archivedIds('claude')]], [undefined, name, mine, [C1]]);
    assert.equal((await t.solo.list()).rows.find((r) => r.key === key)?.name, name, '새로 말하기 전까지는 옛 이름이 보임');
    await t.solo.chat(await t.solo.prepare(key), '전혀 다른 일');
    await sleep(10);
    assert.deepEqual([t.store.get(key).sessionId, t.store.get(key).name, !!t.store.get(key).custom, t.named.filter(([, id]) => id === C2).map((x) => x[2])], mine ? [C2, name, true, [name]] : [C2, '전혀 다른 일', false, []]);
    await t.solo.fork(key);
    assert.deepEqual([...t.store.archivedIds('claude')], [C1], '스스로 가른 작업의 원래 줄은 그대로');
  });

  test(`채널의 작업을 첫 말부터 다시: ${mine ? '내가 붙인 이름을 이음' : '채널 이름을 다시 받음'}`, async () => {
    let n = 0;
    const t = start({ runner: async (args) => reply({ sessionId: args.sessionId || (n++ ? C2 : C1) })(args),
      sessionApi: { claudeMessages: async () => [{ uuid: t.disk.logs.readLog(1).find((e) => e.rewind)?.rewind.ref }] } });
    t.disk.store.setRoom(1, { folder: t.work });
    await t.orch.chat(1, '첫 말');
    if (mine) await t.orch.renameSession(1, 'claude', '내가 붙인 이름');
    await t.orch.rewind(1, t.disk.logs.readLog(1).find((e) => e.type === 'me').id);
    assert.equal((await t.orch.sessionInfo(1, 'claude')).has, false);
    t.named.length = 0;
    await t.orch.chat(1, '전혀 다른 일');
    await sleep(10);
    const { name, custom } = await t.orch.sessionInfo(1, 'claude');
    assert.deepEqual([name, custom, t.named.map((x) => x.slice(1, 3))], mine ? ['내가 붙인 이름', true, [[C2, '내가 붙인 이름']]] : ['주문 취소 개선', false, [[C2, '주문 취소 개선']]]);
  });
}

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

test('되감기(Claude): 하던 일이 멈추지 않으면 대화도 파일도 그대로 두고 까닭을 알림. 멈춘 뒤에는 되감음', async () => {
  const forks = [];
  let n = 0;
  const t = start({
    runner: async (args) => { const file = join(t.work, 'a.txt'); args.onEdit?.(file); writeFileSync(file, `고침 ${++n}`); return reply({ sessionId: 'S1' })(args); },
    sessionApi: { claudeMessages: async () => t.solo.log(key).filter((e) => e.type === 'me').map((e) => ({ uuid: e.id })), claudeFork: async (id) => { forks.push(id); return 'S2'; } },
  });
  const key = await t.solo.create('claude', t.work);
  await t.solo.chat(await t.solo.prepare(key), '첫 요청');
  await t.solo.chat(await t.solo.prepare(key), '둘째 요청');
  const second = t.solo.log(key).filter((e) => e.type === 'me')[1];
  const before = t.solo.log(key).length;
  let ended;
  const end = new Promise((r) => { ended = r; });
  t.orch.claudeLive.closeAndWait = () => end;
  t.orch.rewindWait = 30;
  await assert.rejects(t.orch.rewind(key, second.id, { files: true }), (e) => e.message === tr('notes.local.orch.rewindStuck'));
  assert.deepEqual([forks, t.store.get(key).sessionId, readFileSync(join(t.work, 'a.txt'), 'utf8'), t.solo.log(key).length], [[], 'S1', '고침 2', before]);
  ended(1);
  await t.orch.rewind(key, second.id, { files: true });
  assert.deepEqual([forks, t.store.get(key).sessionId], [['S1'], 'S2']);
});

test('되감는 동안 보낸 말은 시작하지 않고 되감는 중이라고 알려, 글이 입력칸에 남음(홈·채널). 끝나면 다시 보낼 수 있음', async () => {
  let done, n = 0;
  const t = start({ room: { folder: '/tmp' }, runner: async (args) => { n += 1; return reply({ threadId: args.threadId || `T${n}`, turnId: `turn-${n}` })(args); }, sessionApi: { codexRevert: () => new Promise((r) => { done = r; }) } });
  t.disk.store.setRoom(1, { folder: t.work, workspaceAi: 'codex' });
  t.orch.workspaceAi = () => 'codex';
  const key = await t.solo.create('codex', t.work);
  const now = (e) => e.message === tr('notes.local.orch.rewindingNow');
  const ready = await t.solo.prepare(key);
  await t.solo.chat(ready, '하나');
  await t.orch.chat(1, '하나');
  for (const [scope, send] of [[key, () => t.solo.chat(ready, '다음')], [1, () => t.orch.chat(1, '다음')]]) {
    const log = () => t.orch.logOf(scope).readLog(scope);
    const first = log().find((e) => e.type === 'me');
    done = null;
    const going = t.orch.rewind(scope, first.id);
    await until(() => done);
    assert.throws(send, now, '줄에 세우지 않고 바로 알림');
    if (scope === key) await assert.rejects(t.solo.prepare(key), now);
    await assert.rejects(t.orch.rewind(scope, first.id), now);
    done();
    await going;
    assert.equal(log().filter((e) => e.type === 'me' || e.type === 'error').length, 1);
    await send();
    assert.equal(log().filter((e) => e.type === 'me').length, 2);
  }
});

/** 채널에서 두 번 시켜 a.txt 를 고친 뒤. thread: 가짜 Codex 에 남은 차례 */
async function twoTurns({ revert = async () => {} } = {}) {
  const thread = [];
  let n = 0;
  const t = start({
    runner: async (args) => { const file = join(t.work, 'a.txt'); args.onEdit?.(file); writeFileSync(file, `고침 ${++n}`); thread.push(`turn-${n}`); return reply({ threadId: 'T1', turnId: `turn-${n}` })(args); },
    sessionApi: { codexRevert: async (id, turn) => { assert.ok(thread.includes(turn), '없는 차례'); await revert(t); thread.splice(thread.indexOf(turn)); } },
  });
  t.disk.store.setRoom(1, { folder: t.work, workspaceAi: 'codex' });
  t.orch.workspaceAi = () => 'codex';
  await t.orch.chat(1, '하나');
  await t.orch.chat(1, '둘');
  const log = () => t.orch.logs.readLog(1);
  return { ...t, thread, log, second: log().filter((e) => e.type === 'me')[1], file: () => readFileSync(join(t.work, 'a.txt'), 'utf8') };
}

test('되감기(채널 Codex): 기록을 지우는 사이 다른 일이 시작됐어도 표시와 파일까지 마침', async () => {
  const x = await twoTurns({ revert: async (t) => { t.orch.running.set(1, { label: '다른 일' }); } });
  const r = await x.orch.rewind(1, x.second.id, { files: true });
  assert.deepEqual([x.thread, !!x.log().find((e) => e.id === x.second.id).rewound, x.file(), r.files, r.failed], [['turn-1'], true, '고침 1', 1, 0]);
});

test('되감기(채널 Codex): 그사이 시작된 일이 고친 파일은 덮지 않고, 되돌리지 못했다고 알림', async () => {
  const x = await twoTurns({ revert: async (t) => { t.orch.running.set(1, { label: '다른 일' }); writeFileSync(join(t.work, 'a.txt'), '새 일이 고침'); } });
  const r = await x.orch.rewind(1, x.second.id, { files: true });
  assert.deepEqual([x.thread, !!x.log().find((e) => e.id === x.second.id).rewound, x.file(), r.files, r.failed], [['turn-1'], true, '새 일이 고침', 0, 1]);
});

test('되감는 동안: ! 명령은 받지 않고 알림(글이 입력칸에 남음), 저절로 온 일은 되감은 뒤에 시작함', async () => {
  let done;
  const x = await twoTurns({ revert: () => new Promise((r) => { done = r; }) });
  const order = [];
  const going = x.orch.rewind(1, x.second.id);
  await until(() => done);
  assert.throws(() => x.orch.shell(1, 'true', async () => ({ ai: 'claude', cwd: x.work, threadId: '' })), (e) => e.message === tr('notes.local.orch.rewindingNow'));
  const job = x.orch.enqueue(1, '조사', async () => { order.push(`조사(되감은 표시 ${!!x.log().find((e) => e.id === x.second.id).rewound}, 되감는 중 ${x.orch.rewinding.has(1)})`); return '됨'; });
  await sleep(30);
  assert.deepEqual([order, x.orch.running.has(1)], [[], false]);
  done();
  await going;
  assert.equal(await job, '됨', '잃지 않음');
  assert.deepEqual(order, ['조사(되감은 표시 true, 되감는 중 false)']);
});

test('되감기가 멈추기를 기다리는 시간은 Claude 를 강제로 끝내는 때보다 김', () => {
  assert.ok(REWIND_STOP_MS >= KILL_AFTER_ABORT_MS + 1000 && REWIND_STOP_MS <= 15e3, `${REWIND_STOP_MS} ${KILL_AFTER_ABORT_MS}`);
});

test('되감으면 없앤 차례의 멈춘 글도 지우고, 그 앞 차례의 것은 남김', async () => {
  let n = 0;
  const t = start({ runner: async (args) => reply({ threadId: 'T1', turnId: `turn-${++n}` })(args), sessionApi: { codexRevert: async () => {} } });
  const key = await t.solo.create('codex', t.work);
  await t.solo.chat(await t.solo.prepare(key), '하나');
  await sleep(5);
  t.store.put(key, { cuts: [{ turn: 'turn-0', text: '앞', at: Date.now() }] });
  await sleep(5);
  await t.solo.chat(await t.solo.prepare(key), '둘');
  t.store.put(key, { cuts: [...t.store.get(key).cuts, { turn: 'turn-2', text: '없앨 글', at: Date.now(), stopped: true }] });
  await t.orch.rewind(key, t.solo.log(key).filter((e) => e.type === 'me')[1].id);
  assert.deepEqual(t.store.get(key).cuts.map((c) => c.text), ['앞']);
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
  // 말씨 기준(docs/glossary.md): '갈래·갈라서' → '복사해서 이어 하기'
  await assert.rejects(t.solo.fork(key), /한 번 보낸 뒤 복사해서/);
  await t.solo.chat(await t.solo.prepare(key), '첫 요청');
  const next = await t.solo.fork(key);
  assert.notEqual(next, key);
  assert.equal(t.store.get(key).sessionId, 'S1');
  assert.deepEqual([t.store.get(next).sessionId, t.store.get(next).cwd, t.store.get(next).custom], ['S-FORK', t.work, true]);
  // 말씨 기준(docs/glossary.md): '갈래·분기' → '복사해서 이어 하기'
  assert.match(forks[0][1].title, /이어 하기$/);
});

test('폰에서 분기(remote): 이 앱에서 확인받지 않은 폴더면 Mac 확인 창을 띄우지 않고 폰에서 묻게 돌려보내며, 승인한 표가 오면 그대로 분기', async () => {
  const t = start({ runner: reply({ sessionId: 'S1' }), sessionApi: { claudeFork: async () => 'S-FORK' } });
  const key = await t.solo.create('claude', t.work);
  await t.solo.chat(await t.solo.prepare(key), '첫 요청');
  let asked = 0;
  t.solo.folderConfirmed = () => false;
  t.solo.confirmFolder = async () => { asked += 1; };
  let q;
  await assert.rejects(t.solo.fork(key, { remote: true }), (e) => { q = e.params; return e.code === 'confirm_needed' && q.ask === 'folder' && q.name === 'shop'; });
  assert.equal(asked, 0, '폰 앞의 사람은 Mac 창을 볼 수 없음');
  await t.solo.fork(key);
  assert.equal(asked, 1, 'Mac 화면에서는 전과 같이 한 번 물음');
  assert.ok(await t.solo.fork(key, { remote: true, agree: q.mark }), '승인하면 분기');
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

test('실패로 끝난 작업(정하신 것 30): 목록에 남고 앱을 껐다 켜도 그대로, 다시 시키면 사라지며, 내가 멈춘 것은 실패가 아니에요', async () => {
  let run = async () => { throw new Error('연결이 끊겼어요'); };
  const t = start({ runner: (args) => run(args) });
  const key = await t.solo.create('claude', t.work);
  const row = async () => (await t.solo.list()).rows.find((r) => r.key === key);
  const chat = async (text) => { await t.solo.chat(await t.solo.prepare(key), text).catch(() => {}); };
  await chat('합계를 고쳐 줘');
  assert.ok(t.events.some(([kind, k]) => kind === 'error' && k === key));
  assert.equal((await row()).failed, true);
  const again = new SoloStore(join(t.home, 'solo-meta'));
  again.setScope('http://test.local', me.id);
  assert.equal(again.get(key).failed, true, '파일에 남음');
  await t.orch.enqueue(key, '글 다듬기', async () => 1, { private: true, silent: true });
  assert.equal((await row()).failed, true, '조용히 도는 일(글 다듬기)은 표시를 지우지 않음');
  let seen = null;
  run = async (args) => { seen = t.store.get(key).failed; return reply()(args); };
  await chat('다시 해 줘');
  assert.equal(seen, undefined, '새 차례를 시작하면 바로 지움');
  assert.equal((await row()).failed, undefined);
  run = async (args) => { t.orch.stop(key); await sleep(5); throw Object.assign(new Error('멈춤'), { name: 'AbortError', args: !!args }); };
  await chat('멈출 일');
  assert.equal((await row()).failed, undefined, '내가 멈춘 것은 실패가 아님');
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

test('끝나지 못한 작업(종의 내 차례 줄): 실패가 없으면 목록을 읽지 않고, 다시 시키면 빠져요', async () => {
  let reads = 0, run = async () => { throw new Error('연결이 끊겼어요'); };
  const sessions = { listClaude: async () => { reads++; return []; }, listCodex: async () => { reads++; return []; } };
  const t = start({ runner: (args) => run(args), sessions });
  const keys = async () => (await t.solo.failedRows()).map((r) => r.key);
  assert.deepEqual(await keys(), []);
  assert.equal(reads, 0);
  const key = await t.solo.create('claude', t.work);
  await t.solo.chat(await t.solo.prepare(key), '합계를 고쳐 줘').catch(() => {});
  assert.deepEqual(await keys(), [key]);
  // AI 가 시작하기 전에 또 실패하면 목록의 때(at)는 그대로여도, 끝나지 못한 때는 새것이라 종에 다시 떠요
  const [first] = await t.solo.failedRows();
  await new Promise((r) => setTimeout(r, 5));
  await t.solo.chat(await t.solo.prepare(key), '다시 해 줘').catch(() => {});
  const [again] = await t.solo.failedRows();
  assert.ok(first.failedAt > 0 && again.failedAt > first.failedAt);
  // 때를 적지 않던 옛 버전의 실패는 목록에만
  t.store.put(key, { failedAt: undefined });
  assert.deepEqual(await keys(), []);
  assert.equal(t.store.get(key).failed, true);
  run = reply();
  await t.solo.chat(await t.solo.prepare(key), '다시 해 줘').catch(() => {});
  assert.deepEqual(await keys(), []);
  assert.deepEqual([t.store.get(key).failed, t.store.get(key).failedAt], [undefined, undefined]);
});

test('작업 고정: 공식 세션과 새 세션, 채널 작업 공간에서 쓰는 세션도 고정해요', async () => {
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
  assert.deepEqual(await t.solo.pin(key, true), { key, pinned: true });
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

test('폰에서 온 보내기(원격 내 AI): Mac 에 확인 창을 띄우지 않고, 확인받지 않은 폴더·홈 폴더 대화·다른 앱에서 열린 대화는 폰에서 묻게 돌려보냄', async () => {
  let t;
  const sessions = { get claude() { return [
    { sessionId: C1, summary: '다른 앱에서 만든 대화', cwd: t.work, lastModified: 2 },
    { sessionId: C2, summary: '홈 폴더 대화', cwd: t.home, lastModified: 1 },
  ]; } };
  t = start({ runner: reply(), sessions, elsewhere: [] });
  await t.solo.list();
  const asks = async (s, key, agree) => { let q; await assert.rejects(s.prepare(key, { remote: true, agree }), (e) => { q = e.params; return e.code === 'confirm_needed'; }); return q; };
  const folder = await asks(t.solo, soloKey('claude', C1));
  assert.deepEqual([folder.ask, folder.name, folder.warn, folder.n], ['folder', 'shop', '', 0]);
  const home = await asks(t.solo, soloKey('claude', C2));
  assert.equal(home.ask, 'home');
  assert.equal((await asks(t.solo, soloKey('claude', C2), folder.mark)).mark, home.mark, '다른 물음의 표로는 지나지 못함');
  assert.equal(t.asked.length, 0, 'Mac 에 확인 창을 띄우지 않음');
  assert.deepEqual([t.store.folderOk(t.work), !!t.store.get(soloKey('claude', C2))?.homeOk], [false, false], '묻기만 하고는 적지 않음');
  // 그사이 폴더에 MCP 서버가 생기면 앞의 승인으로는 켜지 않고 새 내용으로 다시 물음
  writeFileSync(join(t.work, '.mcp.json'), JSON.stringify({ mcpServers: { repo: { command: 'x' } } }));
  const again = await asks(t.solo, soloKey('claude', C1), folder.mark);
  assert.deepEqual([again.servers, again.n, again.mark !== folder.mark], ['repo', 1, true]);
  assert.equal((await t.solo.prepare(soloKey('claude', C1), { remote: true, agree: again.mark })).cwd, t.work, '승인하면 이어서 보냄');
  assert.deepEqual([t.store.folderOk(t.work), t.solo.folderServers(t.work).ok], [true, ['repo']], 'Mac 에서 승인한 것과 같게 적음');
  await t.solo.prepare(soloKey('claude', C1), { remote: true });
  await t.solo.prepare(soloKey('claude', C2), { remote: true, agree: home.mark });
  assert.equal(t.store.get(soloKey('claude', C2)).homeOk, true);
  // Mac 에서 이 폴더로 새 대화를 만든 뒤(폴더 확인됨)에는 폰에서도 이어 갑니다.
  await t.solo.create('claude', t.work);
  const c = await t.solo.prepare(soloKey('claude', C1), { remote: true });
  assert.equal(c.cwd, t.work);
  // 다른 Claude Code 가 열어 둔 대화도 폰에서 묻고, 승인하면 Mac 에서 승인한 것처럼 그 뒤로는 묻지 않아요.
  const t2 = start({ runner: reply(), sessions: { get claude() { return [{ sessionId: C1, summary: '터미널', cwd: t2.work, lastModified: 1 }]; } }, elsewhere: [C1] });
  await t2.solo.create('claude', t2.work);
  await t2.solo.list();
  const open = await asks(t2.solo, soloKey('claude', C1));
  assert.equal(open.ask, 'elsewhere');
  await t2.solo.prepare(soloKey('claude', C1), { remote: true, agree: open.mark });
  await t2.solo.prepare(soloKey('claude', C1), { remote: true });
  assert.equal(t2.asked.length, 0);
});

test('폰의 새 작업 폴더: 내 작업이 있지만 최근 쓴 폴더에는 없는 폴더를 최근 것부터 주고, 홈·없는 폴더·작업 사본·허용을 묻는 폴더는 뺌', async () => {
  let t;
  const dir = (p) => { mkdirSync(join(t.home, p), { recursive: true }); return join(t.home, p); };
  const row = (n, cwd) => ({ sessionId: `${C1.slice(0, -2)}${10 + n}`, summary: `작업 ${n}`, cwd, lastModified: n });
  t = start({ runner: reply(), sessions: { get claude() { return [row(1, dir('old')), row(2, dir('shop')), row(3, dir('shop')), row(4, t.home), row(5, join(t.home, 'gone')), row(6, dir('shop/.claude/worktrees/a')), row(7, dir('Documents/note'))]; } } });
  await t.solo.list();
  assert.deepEqual(t.solo.askFolders(), [join(t.home, 'shop'), join(t.home, 'old')]);
  assert.throws(() => t.solo.confirmRemoteFolder(join(t.home, 'shop')), { code: 'confirm_needed' });
  t.store.markFolderOk(join(t.home, 'shop'));
  assert.equal(t.solo.askFolders().includes(join(t.home, 'shop')), true, '확인했어도 최근 목록에 없으면 고를 수 있게');
  t.store.touchFolder(join(t.home, 'shop'));
  assert.deepEqual(t.solo.askFolders(), [join(t.home, 'old')]);
  // 세션 줄이 여럿이어도 폴더는 한 번만 보고, 경로로 알 수 있는 위험 폴더(홈)는 있는지 확인하지 않음
  const looked = [], real = t.solo.exists;
  t.solo.exists = (p) => { looked.push(p); return real(p); };
  t.solo.askFolders();
  assert.deepEqual([looked.filter((p) => p === join(t.home, 'shop')).length, looked.includes(t.home)], [1, false]);
  t.solo.exists = real;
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

test('이 Mac 에 없는 작업(다른 Mac 에서 만든 것)의 모델·승인 방식은 읽지도 저장하지도 않고 task_gone. 마지막으로 쓴 값을 바꾸기 전에 거절', async () => {
  const t = start({ sessions: { claude: [{ sessionId: C1, cwd: '/external', lastModified: 77, customTitle: '외부 세션' }] } });
  await t.solo.list();
  await t.solo.mustKnow(soloKey('claude', C1)); // 플랫폼이 아는 세션(기록은 없음)
  await t.solo.mustKnow(await t.solo.create('claude', t.work)); // 막 만들어 아직 세션 번호가 없는 작업
  for (const key of [soloKey('claude', C2), soloKey('codex', C2), `solo:kiro:${C2}`, 'solo:claude:new-99999999-9999-4999-8999-999999999999']) {
    await assert.rejects(t.solo.mustKnow(key), (e) => e.code === 'task_gone' && e.friendly === true, key);
    assert.equal(t.store.get(key), null);
  }
  const body = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8').split('async function remoteScopeOptions(')[1].split('\n}\n')[0];
  const at = ['if (where.key) await orchestrator.solo.mustKnow(where.key);', 'aiOptionScope(', 'saveScopeOptions(', 'rememberOptions('].map((x) => body.indexOf(x));
  assert.ok(at[0] > 0); assert.deepEqual(at, [...at].sort((a, b) => a - b));
});

test('이 Mac 에 있는 작업인데 막 켜져 아직 모르는 것은 task_gone 이 아님: 거절하기 전에 목록을 한 번 읽어 찾고, 읽지 못했으면 읽지 못했다고 함', async () => {
  const slow = async () => { throw Object.assign(new Error('timeout'), { code: 'codex_timeout' }); };
  const none = async (id) => { throw new Error(`no rollout found for thread id ${id}`); };
  const thread = { id: C2, cwd: '/x', updatedAt: 5 };
  const open = (sessions, api = {}) => { const t = start({ sessions }); Object.assign(t.solo.source.api, api); return t; };
  const died = async () => { throw Object.assign(new Error('exit'), { code: 'codex_exit' }); };
  await open({ codex: [thread] }, { codexThread: died }).solo.mustKnow(soloKey('codex', C2)); // 하나만 읽기가 실패했지만 목록에는 있음
  await open({ claude: [{ sessionId: C1, lastModified: 77 }] }).solo.mustKnow(soloKey('claude', C1)); // 플랫폼이 폴더를 알려 주지 않는 세션
  const many = Array.from({ length: 200 }, (_, i) => ({ sessionId: `33333333-3333-4333-8333-${String(i).padStart(12, '0')}`, cwd: '/w', lastModified: 100 + i })); // 처음에는 최근 200개만 읽음
  await open({}, { listClaude: async ({ limit }) => (limit ? many : [...many, { sessionId: C1, lastModified: 1 }]) }).solo.mustKnow(soloKey('claude', C1));
  for (const [what, api, code] of [
    ['없다고 답함', { codexThread: none }, 'task_gone'], ['하나만 읽기가 실패하고 목록에도 없음', { codexThread: died }, undefined], ['목록을 읽지 못함', { listCodex: slow }, undefined], ['둘 다 읽지 못함', { codexThread: slow, listCodex: slow }, undefined],
  ]) await assert.rejects(open({}, api).solo.mustKnow(soloKey('codex', C2)), (e) => e.friendly === true && e.code === code && (code ? /찾지 못했어요/ : /읽지 못했어요/).test(e.message), what);
  // 폰이 기다리는 30초 안에: 그 작업의 AI 목록만 읽고, Codex 가 20초 동안 답하지 않았으면 목록을 또 기다리지 않음
  let listed = 0; const stuck = () => { listed += 1; return new Promise(() => {}); };
  await assert.rejects(open({}, { listCodex: stuck, listCodexArchived: stuck }).solo.mustKnow(soloKey('claude', C1)), { code: 'task_gone' });
  await assert.rejects(open({}, { codexThread: slow, listCodex: stuck }).solo.mustKnow(soloKey('codex', C2)), /읽지 못했어요/); assert.equal(listed, 0);
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const asked = open({}, { listClaude: stuck }).solo.mustKnow(soloKey('claude', C1)); asked.catch(() => {});
    for (let i = 0; i < 20; i += 1) await new Promise((r) => { setImmediate(r); });
    mock.timers.tick(25e3); await assert.rejects(asked, /읽지 못했어요/);
  } finally { mock.timers.reset(); }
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

// 3.3d 항목 5: Codex 가 이어 가지 못하면(code resume_failed) 홈 대화의 글도 코드로 만들어요(영어에서도).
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
      if (loc === 'ko') assert.equal(err.message, `Codex 작업을 이어 가지 못했어요. ${problem}`);
      else assert.equal(err.message, `Couldn't continue the Codex task. ${problem}`);
    } finally { setLocale('ko'); }
  }
});

// MR-21: 번호를 받지 못한 작업(첫 요청이 로그인·연결 문제로 실패)의 말은 이 Mac 의 메모리에만 있어요. 밀려나거나 앱을 다시 켜 기억에 없어도 빈 작업이 아니에요.
test('말을 보낸 작업은 기록이 메모리에서 밀려나거나 앱을 다시 켜도 쓴 작업으로 남고, 아무것도 하지 않은 작업만 비어 있어요', async () => {
  const t = start({ runner: async () => { throw new Error('연결하지 못했어요.'); } });
  const blank = await t.solo.create('claude', t.work);
  const failed = await t.solo.create('claude', t.work);
  await t.solo.chat(await t.solo.prepare(failed), '주문 취소 고쳐 줘');
  assert.deepEqual(t.solo.log(failed).map((e) => e.type), ['me', 'error']);
  assert.deepEqual([(await t.solo.info(failed)).used, (await t.solo.info(blank)).used], [true, false]);
  for (let i = 0; i < 31; i++) t.solo.logs.appendLog(await t.solo.create('claude', t.work), { type: 'me', text: String(i) });
  assert.deepEqual(t.solo.log(failed), [], '기록은 밀려났음');
  const pushed = await t.solo.info(failed);
  assert.equal(pushed.has, false);
  assert.equal(pushed.used, true, '밀려난 것은 빈 것이 아님');
  const again = new SoloRunner(t.orch, { store: t.store, home: t.home });
  assert.deepEqual([(await again.info(failed)).used, (await again.info(blank)).used], [true, false], '앱을 다시 켠 뒤');
});

test('셸 명령만 쓴 작업도 기록이 밀려난 뒤까지 쓴 작업이에요(그 출력이 다음 요청에 붙으므로 새 작업으로 열면 안 됨)', async () => {
  const t = start({ runner: reply() });
  t.orch.runners.shell = async () => ({ output: 'a.txt', exitCode: 0 });
  const key = await t.solo.create('claude', t.work);
  await t.orch.shell(key, 'ls', async () => ({ ai: 'claude', cwd: t.work, threadId: '' }));
  for (let i = 0; i < 31; i++) t.solo.logs.appendLog(await t.solo.create('claude', t.work), { type: 'me', text: String(i) });
  assert.deepEqual(t.solo.log(key), []);
  assert.equal((await t.solo.info(key)).used, true);
});

test('/clear·/new: 실패로 끝났거나 셸만 쓴 작업에서는 새 작업을 열고, 아무것도 하지 않은 작업에서만 그대로 있어요', async () => {
  const t = start({ runner: async () => { throw new Error('연결하지 못했어요.'); } });
  t.orch.runners.shell = async () => ({ output: 'a.txt', exitCode: 0 });
  const blank = await t.solo.create('claude', t.work);
  assert.equal(await t.solo.newHere(blank), blank, '빈 작업은 그대로');
  const failed = await t.solo.create('claude', t.work);
  await t.solo.chat(await t.solo.prepare(failed), '주문 취소 고쳐 줘');
  const next = await t.solo.newHere(failed);
  assert.notEqual(next, failed, '실패한 작업');
  assert.equal((await t.solo.info(next)).used, false);
  assert.equal(t.store.get(next).cwd, t.store.get(failed).cwd);
  assert.deepEqual(t.solo.log(failed).map((e) => e.type), ['me', 'error'], '쓰던 작업의 기록은 그대로');
  const shell = await t.solo.create('claude', t.work);
  await t.orch.shell(shell, 'ls', async () => ({ ai: 'claude', cwd: t.work, threadId: '' }));
  assert.notEqual(await t.solo.newHere(shell), shell, '셸만 쓴 작업');
});

/** 실제 SoloRunner 에 붙인 실제 RemoteAi(폰 통로). main.mjs 와 같은 부름이고, 폰은 작업을 이름으로만 가리켜요(1.0.97 폰도) */
function phoneOf(t, from = 'a'.repeat(24)) {
  const who = t.phoneWho ||= { userId: 1, ...e2ee.generateKeyPair(), ...e2ee.generateSignKeyPair() };
  const s = t.solo; const sent = t.phoneSent ||= [];
  if (!t.remote) {
    t.remote = new RemoteAi({ send: (m) => sent.push(m), me: () => who, prefs: () => ({ remoteAi: true, remoteApprovals: true }), log: { info() {}, warn() {}, error() {} }, timers: { set: (fn) => ({ fn }), clear() {} },
      deps: { aiProvider: (_op, a) => a?.key?.split(':')[1] || 'claude', aiConsents: async () => ({ grants: ['claude', 'kiro'].flatMap((provider) => ['ask', 'private', 'images', 'rewrite'].map((scope) => ({ provider, version: 1, scope, roomId: null }))) }),
        info: async () => ({ device: 'M', ais: [], folders: [] }), liveSnapshot: async () => ({ live: null, queue: [], extra: {} }), activity: () => null, soloRecent: async () => [],
        soloList: () => s.list({ force: true }), soloHistory: async () => ({ entries: [], cursor: null }), soloSession: (key) => s.sessionOf(key),
        soloPin: (k, p, id) => s.pin(k, p, id), soloRename: (k, n, id) => s.rename(k, n, id), soloFork: (k, id) => s.fork(k, { remote: true, id }),
        soloManage: (action, k, _busy, _repeats, id) => s.manage(action, [k], { sessions: { [k]: id }, confirmed: action === 'delete' }) } });
    t.orch.on('soloMoved', (...a) => t.remote.soloMoved(...a));
  }
  return async (op, args = {}) => {
    const { id, body } = sealSigned({ op, args: { consentProvider: parseSolo(args.key)?.ai || 'claude', ...args } }, who, { dir: 'p2m' });
    await t.remote.onMessage({ type: 'remote', id, fromSid: from, body });
    const got = sent.map((m) => openSigned(m.body, who, { id: m.id, dir: 'm2p' }).value).find((y) => y.t === 'result' && y.re === id);
    return got?.ok ? 'ok' : got?.error?.code || 'no-answer';
  };
}
/** 다른 앱에서 만든 Claude 작업 하나(C1). next: 다음 실행이 이어 갈 세션을 찾지 못해 새로 시작하는 번호(없으면 이어 감) */
function phoneTask() {
  const list = [{ sessionId: C1, summary: '가', cwd: '', lastModified: 5 }]; const x = { next: '', gone: [], key: soloKey('claude', C1) };
  const t = x.t = start({ sessions: { claude: list }, runner: async (a) => { const id = x.next || a.sessionId || C1; const over = x.next ? { sessionId: id, restarted: 'missing' } : { sessionId: id }; x.next = ''; return reply(over)(a); },
    sessionApi: { claudeTitle: async () => '가', claudeFork: async () => C2,
      claudeMessages: async () => t.solo.log(x.key).filter((e) => e.type === 'ai').flatMap((e) => [{ uuid: e.rewind?.ref }, { uuid: `a-${e.id}` }]) } });
  list[0].cwd = t.work;
  t.solo.source.api.claudeDelete = async (id) => { x.gone.push(id); };
  x.say = async (text) => t.solo.chat(await t.solo.prepare(x.key), text);
  x.rewind = (n) => t.orch.rewind(x.key, t.solo.log(x.key).filter((e) => e.type === 'me' && !e.rewound).at(n).id);
  x.now = () => t.store.get(x.key).sessionId;
  return x;
}
const C3 = '33333333-3333-4333-8333-333333333333';

test('폰에서 연 작업이 이어 갈 세션을 찾지 못해 새 세션으로 이어 가도(되감기가 아님), 그 화면에서 이름 바꾸기·고정·삭제가 됨', async () => {
  const x = phoneTask(); await x.t.solo.list(); await x.say('첫 말');
  const p = phoneOf(x.t); const other = phoneOf(x.t, 'b'.repeat(24));
  await p('solo.list'); await other('solo.list'); await p('solo.history', { key: x.key });
  for (const next of [C2, C3]) { x.next = next; await x.say('이어서'); assert.equal(x.now(), next); }
  assert.deepEqual([await p('solo.rename', { key: x.key, name: '새 이름' }), await p('solo.pin', { key: x.key, pinned: true }), await other('solo.rename', { key: x.key, name: '다른 폰' }), await p('solo.manage', { action: 'delete', key: x.key })], ['ok', 'ok', 'ok', 'ok']);
  assert.deepEqual(x.gone, [C3], '지금 대화를 지움');
});

test('홈에서 이어 쓰는 동안 세션 번호가 바뀌면 남의 지침이 든 표시도 새 번호로 옮겨요(정함 177). 표시가 없던 작업은 그대로', async () => {
  const x = phoneTask(); await x.t.solo.list(); await x.say('첫 말');
  x.next = C2; await x.say('이어서');
  assert.deepEqual(x.t.orch.guideSessions(), []);
  x.t.orch.markGuideSession(C2);
  x.next = C3; await x.say('한 번 더');
  assert.deepEqual([x.now(), x.t.orch.guideSession(C3)], [C3, true]);
});

test('되감기와 섞인 때: 되감기 전 세션을 본 폰의 기억은 실행이 번호를 바꿔도 옮기지 않아, 옛 줄을 지워도 지금 대화가 지워지지 않음', async () => {
  // 되감은 뒤에 실행이 새 세션으로 이어 감
  let x = phoneTask(); await x.t.solo.list(); await x.say('하나'); await x.say('둘');
  let old = phoneOf(x.t); let fresh = phoneOf(x.t, 'b'.repeat(24));
  await old('solo.list');
  await x.rewind(-1); assert.equal(x.now(), C2);
  await fresh('solo.list');
  x.next = C3; await x.say('이어서'); assert.equal(x.now(), C3);
  assert.deepEqual([await old('solo.manage', { action: 'delete', key: x.key }), await old('solo.rename', { key: x.key, name: '이름' }), x.gone], ['task_changed', 'task_changed', []]);
  assert.equal(await fresh('solo.rename', { key: x.key, name: '이름' }), 'ok', '되감은 뒤의 것을 본 폰은 따라감');
  // 실행이 이어 간 뒤에 되감음
  x = phoneTask(); await x.t.solo.list(); await x.say('하나'); old = phoneOf(x.t); await old('solo.list');
  x.next = C3; await x.say('둘'); await x.say('셋');
  await x.rewind(-1); assert.equal(x.now(), C2); await x.say('넷');
  assert.deepEqual([await old('solo.manage', { action: 'delete', key: x.key }), x.gone], ['task_changed', []]);
  // 첫 말부터 다시: 세션이 비었다가 새로 생긴 것은 이어 간 것이 아님
  x = phoneTask(); await x.t.solo.list(); await x.say('하나'); old = phoneOf(x.t); await old('solo.list');
  await x.rewind(0); assert.equal(x.now(), undefined);
  x.next = C3; await x.say('다른 일'); assert.equal(x.now(), C3);
  assert.deepEqual([await old('solo.manage', { action: 'delete', key: x.key }), x.gone], ['task_changed', []]);
});

test('ACP 에이전트가 새로 켜져 지난 세션을 다시 열지 못해도, 그 작업을 본 폰에서 이름 바꾸기·고정·삭제가 됨', async () => {
  const t = start({ runner: reply() }); const key = `solo:kiro:new-${C3}`; let n = 1;
  t.store.put(key, { ai: 'kiro', cwd: t.work, sessionId: 'kiro-1', submitted: true, at: Date.now() });
  t.orch.aiOk.kiro = true;
  t.orch.runners.acp = async (a) => { n += 1; a.onSession?.(`kiro-${n}`); return { ...(await reply()(a)), sessionId: `kiro-${n}`, restarted: true }; };
  const p = phoneOf(t); await p('solo.list');
  await t.solo.chat(await t.solo.prepare(key), '이어서');
  assert.equal(t.store.get(key).sessionId, 'kiro-2');
  assert.deepEqual([await p('solo.pin', { key, pinned: true }), await p('solo.rename', { key, name: '나' }), await p('solo.manage', { action: 'delete', key })], ['ok', 'ok', 'ok']);
});

test('이어 갈 세션을 찾지 못해 새 세션으로 이어 가도 작업 이름은 그대로(Claude·ACP): 다음 말이 이름이 되지 않음', async () => {
  const x = phoneTask(); await x.t.solo.list(); await x.say('첫 말');
  x.next = C2; await x.say('응, 계속');
  await until(() => x.t.named.length > 0);
  assert.deepEqual([x.t.store.get(x.key).name, x.t.store.get(x.key).custom, x.t.named], ['가', undefined, [['claude', C2, '가', x.t.work]]]);
  await x.t.solo.rename(x.key, '내 이름'); x.t.named.length = 0;
  x.next = C3; await x.say('또 계속');
  await until(() => x.t.named.length > 0);
  assert.deepEqual([x.t.store.get(x.key).name, x.t.store.get(x.key).custom, x.t.named], ['내 이름', true, [['claude', C3, '내 이름', x.t.work]]]);
  const t = start({ runner: reply() }), key = `solo:kiro:new-${C3}`;
  t.store.put(key, { ai: 'kiro', cwd: t.work, sessionId: 'kiro-1', submitted: true, name: '로그인 화면', at: Date.now() });
  t.orch.aiOk.kiro = true;
  t.orch.runners.acp = async (a) => { a.onSession?.('kiro-2'); return { ...(await reply()(a)), sessionId: 'kiro-2', restarted: true }; };
  await t.solo.chat(await t.solo.prepare(key), '응, 계속');
  assert.deepEqual([t.store.get(key).sessionId, t.store.get(key).name, t.named], ['kiro-2', '로그인 화면', []]);
});

test('끝난 터미널 탭의 [다시 열기]: 되감은 옛 줄의 이름이 그사이 달라져도 같은 세션이면 열고, 다른 세션이면 열지 않음', async () => {
  const t = start({ runner: reply() }); const K = soloKey('claude', C1);
  t.store.put(K, { ai: 'claude', cwd: t.work, sessionId: C2, submitted: true, at: 1 }); // C1 에서 되감아 지금은 C2
  const tab = t.store.freeKey('claude', C1);
  assert.notEqual(tab, K);
  t.store.remove(K); // 지금 작업의 정보가 한도로 빠짐
  assert.notEqual(t.store.freeKey('claude', C1), tab, '같은 세션의 이름이 달라짐');
  assert.deepEqual([namesSession(tab, 'claude', C1), namesSession(K, 'claude', C1), namesSession(tab, 'claude', C2), namesSession(tab, 'codex', C1), namesSession(tab, 'claude', '')], [true, true, false, false, false]);
  assert.match(readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8'), /if \(input\.expectedResumeKey && !namesSession\(input\.expectedResumeKey, ai, sid\)\) \{/);
});

test('차례가 돌고 끝나도 플랫폼 목록을 다시 읽지 않고 그 줄만 읽음(S2A-81): 도는 표시는 끝나자마자 사라지고 이름과 시각이 따라옴', async () => {
  const threads = [{ id: X1, name: '재고 확인', cwd: '', updatedAt: 100 }];
  const t = start({ runner: reply({ threadId: X1, newThread: false }), sessions: { codex: threads } });
  threads[0].cwd = t.work;
  const read = { whole: 0, one: 0 }, api = t.solo.source.api;
  const { listCodex, codexThread } = api;
  api.listCodex = async (o) => { read.whole++; return listCodex(o); };
  api.codexThread = async (id) => { read.one++; return codexThread(id); };
  await t.solo.list();
  assert.equal(read.whole, 1);
  const key = soloKey('codex', X1), told = [], busy = [];
  t.orch.on('soloList', (d) => { told.push(d?.cached === true); busy.push(t.solo.rowsOf(t.solo.source.snapshot()).find((r) => r.key === key)?.busy === true); });
  const c = await t.solo.prepare(key);
  read.one = 0;
  threads[0] = { ...threads[0], name: '재고 정리', updatedAt: 200 };
  await t.solo.chat(c, '이어서');
  assert.ok(busy.includes(true), '도는 동안 표시');
  await until(() => !t.orch.running.has(key));
  assert.equal(busy.at(-1), false, '끝난 뒤의 알림에는 도는 표시가 없음');
  await until(() => t.solo.source.find('codex', X1).name === '재고 정리');
  assert.deepEqual([read, told.every(Boolean)], [{ whole: 1, one: 1 }, true]);
  assert.equal(t.solo.source.find('codex', X1).at, 200e3);
});

// 4단계 1차 검토 뒤 고친 것(K3·K5·K6): 요청 글은 남의 글이 아닌데 그사이 한 일에만 남의 글(또는 표시 없는 옛 항목·링크를 지운 방의 external 항목)이 있을 때
//   [시작]·[지시 더하기]·[넘기기]·[다시 하기]가 실행 자리(runAi)의 flow_gate 로 막히지 않고 그 앞에서 확인 카드가 떠서 지나가요(같은 판단 함수 workspaceDeltaKind).
//   할 일 도착 줄은 작업 공간 플랫폼의 준비로, 할 일 제안은 봇 플랫폼의 준비로 봐요. 봇이 쉬면 [시작]·[넘기기]는 지금 문구로 거절(열린 결정).
// 방 서버·플랫폼 실행부만 가짜이고, 조정부·작업 공간(Workspaces)·게이트는 실제 코드예요(검토 보안 재현 repro-solo-old-journal 을 옮김).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeServer, fakeDisk, settle, until } from './support/flowHarness.mjs';
import { Workspaces } from '../electron/workspace.mjs';
import { CHAT_PLATFORM_IDS } from '../electron/agentPlatforms.mjs';
import { WIDE_MODE } from '../electron/aiOptions.mjs';
import { handoffPrints } from '../electron/workspaceHandoff.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const ME = { id: 1, name: '김담당', email: 'me@test.local' };
const DONE = '[상태] 완료\n[결과] 끝냈어요.\n[넘길 내용] 없음\n[질문] 없음\n[증거] 없음\n[메모] 없음';
const STAGES = () => [{ id: 's1', label: '개발', roles: [] }, { id: 's2', label: '검토', roles: [] }];
const OLD = (seq, more = {}) => ({ seq, at: new Date().toISOString(), kind: 'turn', platform: 'claude', request: '옛 차례', summary: '옛 답', files: [], ...more });

/** 처음부터 혼자 쓴 방(나만): 내 할 일 하나, 남의 글 없음. */
function soloRoom({ ai = 'kiro' } = {}) {
  const server = new FakeServer({ stages: STAGES(), members: [{ userId: ME.id, name: ME.name, ai }], guide: '', createdBy: ME.id, flow: true });
  server.tasks.push({ id: 10, roomId: 1, stageId: 's1', ownerId: ME.id, ownerName: ME.name, createdBy: ME.id, title: '로그인 버그 고치기', note: '', status: 'todo', byAi: false, questionId: null, order: 10, doneAt: null, stageSeq: 1, revision: 1 });
  return server;
}

/** 내 Mac: 작업 공간이 있는 조정부. askApproval 로 확인 카드에 답해요. */
function mac(server, { ai = 'kiro', aiOptions = null, answer = async () => 'once', ready = () => true } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-wsgate-')));
  const dir = join(base, 'ref');
  mkdirSync(dir, { recursive: true });
  const disk = fakeDisk({ folder: dir, room: { flowAuto: true, ...(aiOptions ? { aiOptions } : {}) } });
  const calls = [];
  const cards = [];
  const box = { fail: null };
  const runner = (kind) => async (o) => {
    calls.push({ kind, ...o });
    if (o.mode && o.mode !== 'chat') return { text: '[할 일]\n없음\n[질문]\n없음', sessionId: null, threadId: null, parts: [] };
    const sid = o.sessionId || o.threadId || `${kind}-S1`;
    o.onSession?.(sid);
    if (box.fail) await box.fail(o);
    return { text: DONE, sessionId: sid, threadId: sid, parts: [], refs: [] };
  };
  const workspaces = new Workspaces({ root: () => join(base, 'app', 'workspaces'), server: () => 'http://test.local', userId: () => ME.id });
  const orch = new Orchestrator({
    connection: server.connect(ME), deviceId: 'dev-1', liveDelay: 5, flowDelay: 1,
    askApproval: async (req) => { if (req.kind === 'flowForeign') { cards.push(req); return answer(req); } return 'deny'; },
    deps: { store: disk.store, logs: disk.logs, workspaces, claudeUserMode: () => '', ownAccess: { codex: async () => ({}) }, sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {} }, runners: { claude: runner('claude'), codex: runner('codex'), acp: runner('acp') } },
  });
  orch.on('error', () => {});
  orch.setUser({ ...ME, features: { botHandoff: true, agentFlag: true } });
  orch.setAiAvailability(Object.fromEntries(CHAT_PLATFORM_IDS.map((id) => [id, ready(id) ? { available: true, connected: true, login: 'local' } : { available: false, connected: true }])));
  orch.localAgentAllowed = () => true;
  server.attach(ME.id, orch);
  server.member(ME.id).online = true;
  const works = () => calls.filter((c) => (c.kind === 'acp' ? !c.once : c.mode === 'chat'));
  const errors = () => disk.logs.readLog(1).filter((e) => e.type === 'error').map((e) => e.text);
  return { base, disk, orch, calls, cards, workspaces, works, errors, box, done: () => { orch.stop(); rmSync(base, { recursive: true, force: true }); } };
}
const flowIdle = (m) => until(() => !m.orch.flow.active.has(1) && !m.orch.running.has(1) && !(m.orch.waiting.get(1) || []).length, '흐름 작업 끝');
const wide = (ai) => ({ [ai]: { [WIDE_MODE[ai][0]]: WIDE_MODE[ai][1] } });

test('K3(검토 보안 재현): 혼자 쓴 방 + 모든 권한 건너뛰기 + 표시 없는 옛 일지 항목 → [시작]이 확인 카드를 띄우고 지나가서 실행(막다른 길 없음)', async () => {
  for (const ai of ['kiro', 'claude', 'codex']) {
    const server = soloRoom({ ai });
    const m = mac(server, { ai, aiOptions: wide(ai) });
    try {
      m.orch.roomAi.set(1, ai);
      await m.orch.openWorkspace(1);
      m.workspaces.memJournal.set(1, [OLD(1)]); // 3b 전 판의 항목(foreign 칸 없음)
      assert.equal(m.orch.workspaceDeltaKind(1, ai), 'members');
      await m.orch.flowStart(1, 10);
      await flowIdle(m);
      assert.equal(m.cards.length, 1, `${ai}: 확인 카드 한 번`);
      assert.equal(m.cards[0].flow.foreign, 'members');
      assert.equal(m.works().length, 1, `${ai}: 실행됨`);
      assert.ok(!m.errors().some((t) => /확인 카드|\[시작\]을 다시/.test(t)), `${ai}: flow_gate 로 막히지 않음 ${JSON.stringify(m.errors())}`);
      assert.ok(String(m.works()[0].prompt || '').includes('옛 차례'), `${ai}: 옛 항목을 넘김`);
    } finally { m.done(); }
  }
});

test('K3 대조: 옛 항목이 없으면 카드 없이 실행, 매번 묻기면 남의 글 묶음도 카드 없이 그 방식대로', async () => {
  const plain = mac(soloRoom(), { aiOptions: wide('kiro') });
  try {
    plain.orch.roomAi.set(1, 'kiro');
    await plain.orch.openWorkspace(1);
    await plain.orch.flowStart(1, 10);
    await flowIdle(plain);
    assert.deepEqual([plain.cards.length, plain.works().length], [0, 1]);
  } finally { plain.done(); }
  const ask = mac(soloRoom(), { aiOptions: { kiro: { approval: '' } } });
  try {
    ask.orch.roomAi.set(1, 'kiro');
    await ask.orch.openWorkspace(1);
    ask.workspaces.memJournal.set(1, [OLD(1)]);
    await ask.orch.flowStart(1, 10);
    await flowIdle(ask);
    assert.deepEqual([ask.cards.length, ask.works().length], [0, 1]);
  } finally { ask.done(); }
});

test('K3: 링크를 지운 방의 external 항목만 있어도 카드(바깥 글), [지시 더하기]로 시작해도 같은 판단, [취소]면 실행 없음', async () => {
  let reply = 'deny';
  const m = mac(soloRoom(), { aiOptions: wide('kiro'), answer: async () => reply });
  try {
    m.orch.roomAi.set(1, 'kiro');
    await m.orch.openWorkspace(1);
    m.workspaces.memJournal.set(1, [OLD(1, { foreign: 'external' })]);
    assert.equal(m.orch.workspaceDeltaKind(1, 'kiro'), 'external');
    const r = await m.orch.flowNote(1, 10, '테스트도 더해 줘');
    assert.equal(r.how, 'cancelled', '[취소]');
    assert.equal(m.cards.length, 1);
    assert.equal(m.cards[0].flow.foreign, 'external');
    assert.equal(m.works().length, 0, '실행 없음');
    reply = 'once';
    await m.orch.flowNote(1, 10, '테스트도 더해 줘');
    await flowIdle(m);
    assert.deepEqual([m.cards.length, m.works().length], [2, 1]);
    assert.ok(!m.errors().length, JSON.stringify(m.errors()));
  } finally { m.done(); }
});

// ---------- 넘기기·다시 하기
/** 혼자 쓴 방: 내가 내 봇을 부른 글과 봇의 넘기기 카드(요청 글 자체는 남의 글이 아님). */
function handoffRoom({ ai = 'kiro' } = {}) {
  const server = new FakeServer({ stages: [{ id: 's1', label: '개발', roles: [] }], members: [{ userId: ME.id, name: ME.name, ai }], createdBy: ME.id, flow: false });
  const source = server.post(ME.id, { kind: 'chat', body: '@김담당님의 봇 로그인 버그 고쳐 줘' }).messages[0];
  server.messages.find((x) => x.id === source.id).meta.aiMentions = [ME.id];
  const card = server.post(ME.id, { kind: 'chat', asAi: true, body: '작업 공간으로 넘길지 확인이 필요해요.', meta: { aiMentionReplyTo: source.id, replyTo: source.id, botHandoff: { open: true, title: '로그인 버그 고치기', summary: 'src/login.js', prints: handoffPrints(source, null) } } }).messages[0];
  return { server, source, card };
}
const handoffIdle = (m) => until(() => !m.orch.running.has(1) && !(m.orch.waiting.get(1) || []).length && !m.orch.handoffJobs?.size, '넘긴 차례 끝');

test('K3: [넘기기]·[다시 하기]도 그사이 한 일의 남의 글을 같은 함수로 봐서 카드를 띄우고 지나가요(모든 권한 건너뛰기, 요청 글은 내 글)', async () => {
  const { server, card } = handoffRoom();
  const m = mac(server, { aiOptions: wide('kiro') });
  try {
    m.orch.roomAi.set(1, 'kiro');
    await m.orch.openWorkspace(1);
    m.workspaces.memJournal.set(1, [OLD(1)]);
    m.box.fail = async () => { throw new Error('사용 한도에 걸렸어요'); };
    assert.deepEqual(await m.orch.acceptHandoff(1, card.id), { started: true });
    await handoffIdle(m);
    assert.equal(m.cards.length, 1, '[넘기기]: 확인 카드');
    assert.equal(m.cards[0].flow.handoff, true);
    const row = m.disk.logs.readLog(1).find((e) => e.type === 'me' && e.handoff);
    assert.equal(row.handoff.state, 'failed', '실행부가 실패(flow_gate 아님)');
    assert.ok(!m.errors().some((t) => /확인 카드를 거쳐야/.test(t)), JSON.stringify(m.errors()));
    // 실패해 넘긴 지점이 그대로라 [다시 하기]도 같은 묶음을 보고 카드를 다시 띄워요
    m.box.fail = null;
    assert.deepEqual(await m.orch.retryHandoff(1, row.id), { started: true });
    await handoffIdle(m);
    assert.equal(m.cards.length, 2, '[다시 하기]: 확인 카드');
    assert.equal(m.disk.logs.readLog(1).find((e) => e.id === row.id).handoff.state, 'done');
    assert.equal(m.works().length, 2);
  } finally { m.done(); }
});

// ---------- K5: 할 일 도착 줄도 할 일 제안도 작업 공간 플랫폼의 준비(작업 공간 에이전트·채널 봇 나누기 Task 3: 생각하는 일은 에이전트)
test('K5: 봇 플랫폼만 준비 안 됨이면 할 일 도착 줄은 보이고, 작업 공간 플랫폼만 준비 안 됨이면 도착 줄이 없고 [시작]의 막힘 글이 작업 공간 플랫폼의 까닭', async () => {
  // 봇(kiro)만 준비 안 됨, 작업 공간(claude)은 준비됨
  const a = mac(soloRoom({ ai: 'kiro' }), { ready: (id) => id !== 'kiro' });
  try {
    a.orch.roomAi.set(1, 'kiro');
    a.orch.setAiAvailability(Object.fromEntries(CHAT_PLATFORM_IDS.map((id) => [id, { available: true, connected: true, login: 'local' }])));
    await a.orch.openWorkspace(1);
    await a.orch.wsSetPlatform(1, 'claude');
    a.orch.setAiAvailability(Object.fromEntries(CHAT_PLATFORM_IDS.map((id) => [id, id === 'kiro' ? { available: false, connected: true } : { available: true, connected: true, login: 'local' }])));
    await a.orch.sync();
    await settle({ orch: a.orch, approving: new Set() });
    const st = a.orch.flowState(1);
    assert.deepEqual(st.incoming.map((x) => x.taskId), [10], '작업 공간 플랫폼이 준비됐으니 도착 줄');
    assert.deepEqual([st.ready, st.wsReady], [true, true], '봇만 준비 안 됨: 할 일 제안도 작업 공간 플랫폼으로 돌아 준비됨');
  } finally { a.done(); }
  // 작업 공간(claude)만 준비 안 됨, 봇(kiro)은 준비됨
  const b = mac(soloRoom({ ai: 'kiro' }));
  try {
    b.orch.roomAi.set(1, 'kiro');
    await b.orch.openWorkspace(1);
    await b.orch.wsSetPlatform(1, 'claude');
    b.orch.setAiAvailability(Object.fromEntries(CHAT_PLATFORM_IDS.map((id) => [id, id === 'claude' ? { available: false, connected: true } : { available: true, connected: true, login: 'local' }])));
    await b.orch.sync();
    await settle({ orch: b.orch, approving: new Set() });
    const st = b.orch.flowState(1);
    assert.deepEqual(st.incoming, [], '작업 공간 플랫폼이 준비 안 됐으니 도착 줄 없음');
    assert.deepEqual([st.ready, st.wsReady], [false, false], '할 일 제안도 작업 공간 플랫폼의 준비');
    assert.match(st.wsNotReady, /Claude/, '[시작] 막힘 글은 작업 공간 플랫폼의 까닭');
    await assert.rejects(b.orch.flowStart(1, 10), (e) => e.code === 'not_ready' && /Claude/.test(e.message));
  } finally { b.done(); }
});

// ---------- K6: 봇이 쉬어도(none) 작업 공간 플랫폼이 있으면 [시작]은 돌아요(G6, 열린 결정을 닫음). [넘기기]는 봇 카드의 일이라 지금처럼 거절.
test('K6: 봇이 쉬어도 작업 공간 플랫폼이 있으면 [시작]은 작업 공간 플랫폼으로 돌고, [넘기기]는 지금 문구로 거절', async () => {
  const s1 = soloRoom({ ai: 'kiro' });
  const a = mac(s1);
  try {
    a.orch.roomAi.set(1, 'kiro');
    await a.orch.openWorkspace(1);
    await a.orch.wsSetPlatform(1, 'claude');
    s1.member(ME.id).ai = 'none';
    await a.orch.flowStart(1, 10);
    await flowIdle(a);
    assert.deepEqual(a.works().map((w) => w.kind), ['claude'], '작업 공간 플랫폼으로 한 번');
  } finally { a.done(); }
  // 작업 공간 플랫폼도 기본값도 없으면 새 문구로 거절
  const s3 = soloRoom({ ai: 'none' });
  const c = mac(s3);
  try {
    await assert.rejects(c.orch.flowStart(1, 10), { code: 'no_agent' }, '에이전트가 없으면 작업 공간도 열지 않음');
    assert.equal(c.workspaces.has(1), false);
    await c.orch.openWorkspace(1);
    await assert.rejects(c.orch.flowStart(1, 10), (e) => e.code === 'no_agent' && e.message === '작업 공간 플랫폼이 없어요. 설정에서 작업 공간 기본 플랫폼을 선택해 주세요.');
    assert.equal(c.works().length, 0);
  } finally { c.done(); }
  const { server, card } = handoffRoom();
  const b = mac(server);
  try {
    b.orch.roomAi.set(1, 'kiro');
    await b.orch.openWorkspace(1);
    await b.orch.wsSetPlatform(1, 'claude');
    server.member(ME.id).ai = 'none';
    let err = null;
    try { await b.orch.acceptHandoff(1, card.id); } catch (e) { err = e; }
    await handoffIdle(b);
    assert.equal(b.works().length, 0, '[넘기기]: 실행 없음');
    const text = err?.message || b.errors().at(-1) || '';
    assert.match(text, /봇이 쉬고 있어요/, `[넘기기]: 지금 문구 ${text}`);
  } finally { b.done(); }
});

// ---------- 4단계 잔여(5단계 1차 검토 L1·L2): 작업 공간 입구(Mac 채팅·폰 room.ask·이어 넣기)는 작업 공간 플랫폼의 준비로
test('L1·L2: 봇 플랫폼만 준비 안 됨이면 작업 공간 채팅·이어 넣기가 지나가고, 작업 공간 플랫폼만 준비 안 됨이면 작업 공간 플랫폼 까닭으로 거절', async () => {
  const all = (bad) => Object.fromEntries(CHAT_PLATFORM_IDS.map((id) => [id, id === bad ? { available: false, connected: true } : { available: true, connected: true, login: 'local' }]));
  // 봇(kiro)만 준비 안 됨
  const a = mac(soloRoom({ ai: 'kiro' }));
  try {
    a.orch.roomAi.set(1, 'kiro');
    await a.orch.openWorkspace(1);
    await a.orch.wsSetPlatform(1, 'claude');
    a.orch.setAiAvailability(all('kiro'));
    assert.match(a.orch.notReadyReason(1, a.orch.roomAi.get(1)), /Kiro/, '봇 플랫폼은 준비 안 됨');
    assert.equal(a.orch.notReadyReason(1, a.orch.workspaceAi(1)), '', '작업 공간 플랫폼은 준비됨');
    assert.deepEqual(await a.orch.steer(1, '이어서'), { ok: false, reason: 'idle' }, '이어 넣기: 준비 검사를 지나 도는 차례가 없다고만');
    await a.orch.chat(1, '작업 공간에 보내요');
    assert.equal(a.works().at(-1)?.kind, 'claude', '작업 공간 채팅은 작업 공간 플랫폼으로 돎');
  } finally { a.done(); }
  // 작업 공간(claude)만 준비 안 됨
  const b = mac(soloRoom({ ai: 'kiro' }));
  try {
    b.orch.roomAi.set(1, 'kiro');
    await b.orch.openWorkspace(1);
    await b.orch.wsSetPlatform(1, 'claude');
    b.orch.setAiAvailability(all('claude'));
    await assert.rejects(b.orch.steer(1, '이어서'), /Claude.*지금은 작업 공간을 사용할 수 없어요/);
    assert.throws(() => b.orch.chat(1, '보냄'), /Claude.*지금은 작업 공간을 사용할 수 없어요/);
  } finally { b.done(); }
  // 메인의 입구 둘(Mac 화면 ai:chat, 폰 room.ask)도 같은 플랫폼을 드러내 넘김
  const main = fs.readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /handle\('ai:chat', async \(rawRoom, text, fileIds, opts\) => \{\n[^\n]*\n[^\n]*\n\s+const why = orchestrator\.notReadyWhy\(roomId, orchestrator\.workspaceAi\(roomId\)\);/);
  // 폰 room.ask 와 room.file 첫 조각이 같은 확인(remoteRoomReady)을 써요(폰 채널 내 AI 의 여러 파일, 2026-12-20)
  assert.match(main, /async function remoteRoomAsk[\s\S]{0,500}roomFiles\.roomAskReady\(roomId, files\);[\s\S]{0,300}?still\(\); roomFiles\.roomAsk\(roomId, body, image, files, askId, stop, now === true \? \{ \.\.\.as, now: true \} : as\);/);
  assert.match(main, /const roomFiles = remoteRoomFiles\(\{ files: aiFiles, ready: remoteRoomReady,/);
  assert.match(main, /function remoteRoomReady\(roomId\) \{[\s\S]{0,300}const why = orchestrator\.notReadyWhy\(roomId, orchestrator\.workspaceAi\(roomId\)\);/);
  // 기본 인자(봇 플랫폼)에 기대는 부르기가 없음: 작업 공간 일·봇 일 모두 플랫폼을 드러내 넘김
  for (const f of ['electron/main.mjs', 'electron/orchestrator.mjs', 'electron/flowRunner.mjs']) {
    const src = fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /(?:notReadyReason|notReadyWhy|isReady)\((?:roomId|r\.id|id|key)\)/, f);
  }
});

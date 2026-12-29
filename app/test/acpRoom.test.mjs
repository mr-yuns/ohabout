// 채널의 내 AI 로 ACP 에이전트(Kiro 등)를 쓸 때: orchestrator.runAi 가 실행부(runners.acp)에 넘기는 값.
// 내 대화·작업 흐름은 방마다 세션 하나를 이어 쓰고, 질문 조사·할 일 제안·요약·맡긴 일은 일회용이며, 승인 방식은 일의 종류마다 정해집니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeServer, fakeDisk } from './support/flowHarness.mjs';

const { Orchestrator, systemVersion } = await import('../electron/orchestrator.mjs');
const { CHAT_SYSTEM_RULES } = await import('../electron/prompts.mjs');
const me = { id: 1, name: '윤시험', email: 'me@test.local' };

function startOrch({ ai = 'kiro', acp, room = {}, aiOptions, prefs = { aiAutoAnswer: true } } = {}) {
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai }], flow: false, title: '주문 취소 개선' });
  const disk = fakeDisk({ room, prefs });
  const closed = [];
  const never = async () => { throw new Error('Claude·Codex 실행부를 부르면 안 돼요'); };
  const orch = new Orchestrator({ connection: server.connect(me), askApproval: async () => 'deny', deviceId: 'd1', liveDelay: 5,
    deps: { store: disk.store, logs: disk.logs, runners: { claude: never, codex: never, acp, acpClose: (k) => closed.push(k) }, sessionApi: {} } });
  orch.setUser(me);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true }, kiro: { available: true, connected: true } });
  // 조사(question)는 안전 실행 확인의 도구 시험을 통과한 ACP 에이전트만 써요(보안 검토 2). 이 파일의 다른 시험은 통과한 것으로 둬요.
  orch.askReadyTest = async () => ({ ready: 'ok', reason: '', assist: false });
  if (aiOptions) disk.store.setRoom(1, { aiOptions: { [ai]: aiOptions } });
  return { orch, disk, closed };
}

test('보안 검토 2: ACP 조사는 도구 시험을 통과한 에이전트만, 격리 실행은 도구 감시(toolGuard), 묻지 않고 도구를 쓰면 그 에이전트를 막아요', async () => {
  const seen = [];
  let fail = null;
  const acp = async (args) => { seen.push(args); if (fail) throw fail; return { text: '답', texts: ['답'], sessionId: 'ONCE', parts: [], refs: [], usage: null, restarted: false, systemSent: true }; };
  const { orch } = startOrch({ acp });
  const marked = [];
  orch.isolation = { markTools: (id, v) => marked.push([id, v]) };
  for (const [ready, re] of [['check', /먼저 확인해 주세요/], ['blocked', /조사에 쓰지 않아요/]]) {
    orch.askReadyTest = async () => ({ ready, reason: '', assist: false });
    await assert.rejects(orch.runAi(1, '조사', { mode: 'question', questionId: 3 }), (e) => e.code === 'isolation' && re.test(e.message));
  }
  assert.equal(seen.length, 0, '실행부를 부르지 않음');
  // 요약은 폴더를 열지 않아 도구 시험을 요구하지 않고 도구 감시만 해요
  await orch.runAi(1, '요약해 줘', { mode: 'summary' });
  assert.deepEqual([seen.at(-1).toolGuard, seen.at(-1).isolation.readDirs], [true, []]);
  orch.askReadyTest = async () => ({ ready: 'ok', reason: '', assist: false });
  await orch.runAi(1, '조사', { mode: 'question', questionId: 3 });
  assert.equal(seen.at(-1).toolGuard, true);
  await orch.runAi(1, '내 대화', { mode: 'chat' });
  assert.equal(seen.at(-1).toolGuard, undefined, '내 대화는 고른 승인 방식 그대로');
  fail = Object.assign(new Error('도구'), { code: 'tools', autoRan: true, friendly: true });
  await assert.rejects(orch.runAi(1, '조사', { mode: 'question', questionId: 4 }), /도구/); // runAi 는 오류 글만 넘겨요
  assert.deepEqual(marked, [['kiro', false]]);
  fail = Object.assign(new Error('도구'), { code: 'tools', autoRan: false, friendly: true });
  await assert.rejects(orch.runAi(1, '요약해 줘', { mode: 'summary' }), /도구/);
  assert.deepEqual(marked, [['kiro', false]], '묻고 거절당한 도구는 막지 않음');
});

test('채널의 ACP 내 AI: 내 대화와 흐름 작업은 같은 방 세션을 이어 쓰고(3a-2), 질문 조사·요약은 일회용, 일마다 승인 방식이 정해짐', async () => {
  const seen = [];
  const acp = async (args) => { seen.push(args); return { text: '답', texts: ['답'], sessionId: args.once ? 'ONCE' : args.sessionId || 'K1', parts: [], refs: [], usage: null, restarted: false, systemSent: true }; };
  const { orch, disk } = startOrch({ acp, aiOptions: { model: 'claude-haiku-4.5', approval: 'acceptEdits', config: { mode: 'spec' } } });
  const a = await orch.runAi(1, '첫 요청', { mode: 'chat' });
  await orch.runAi(1, '할 일', { mode: 'chat', work: true });
  await orch.runAi(1, '조사', { mode: 'question', questionId: 3 });
  await orch.runAi(1, '요약해 줘', { mode: 'summary' });
  await orch.runAi(1, '두 번째', { mode: 'chat' });
  assert.deepEqual(seen.map((s) => [s.agent, s.once, s.sessionId, s.approval, s.scope]), [
    ['kiro', false, '', 'acceptEdits', 'room:1'],
    ['kiro', false, 'K1', 'acceptEdits', 'room:1'],
    ['kiro', true, '', 'readOnly', 'room:1'],
    ['kiro', true, '', 'deny', 'room:1'],
    ['kiro', false, 'K1', 'acceptEdits', 'room:1'],
  ]);
  assert.equal(disk.store.room(1)['acpSession:kiro'], 'K1');
  // 이 채널에서 고른 모델·에이전트 설정을 넘기고, 지침은 첫 말 앞에 붙일 수 있게 따로 넘김(질문 조사·요약은 전역값)
  assert.equal(seen[0].model, 'claude-haiku-4.5');
  assert.deepEqual(seen[0].config, { mode: 'spec' });
  assert.ok(seen[0].system.length > 50);
  assert.ok(seen[3].cwd.length && seen[3].cwd !== seen[0].cwd, '요약은 빈 폴더에서');
  assert.equal(a.text, '답');
  assert.equal(a.rewind, undefined, 'ACP 는 되감기 자리를 남기지 않음');
  // 남의 글을 다루는 실행: 고른 모드(spec)를 넘기지 않고 safe(읽기 전용·계획 모드)로
  assert.deepEqual([seen[2].config, seen[2].safe, seen[3].config, seen[3].safe], [{}, true, {}, true]);
  // 흐름 작업(work)은 내 대화와 같은 세션에서 고른 모드·승인 방식 그대로(남의 글은 펜스, 모든 권한 건너뛰기면 [시작]의 확인 카드)
  assert.deepEqual([seen[0].safe, seen[0].config, seen[1].safe, seen[1].config, seen[1].calm], [false, { mode: 'spec' }, false, { mode: 'spec' }, undefined]);
  // 지침: 새 세션의 첫 차례에 보냈다고 기록하고, 같은 세션을 이어 쓰면 다시 붙이지 않음
  assert.deepEqual([seen[0].systemSent, seen[4].systemSent], [false, true]);
});

test('채널의 ACP 내 AI(2b·3a-2): 도구 없는 실행·읽기만 하는 실행은 안전 실행으로, 흐름 작업은 내 세션으로, 격리하지 않는 남의 글 실행은 하지 않음', async () => {
  const seen = [];
  const acp = async (args) => { seen.push(args); return { text: '답', sessionId: args.sessionId || 'K1', parts: [], refs: [] }; };
  const { orch } = startOrch({ acp });
  // 요약·봇(summary): 빈 작업 폴더, 모두 거절, 격리(읽기 폴더 없음)
  await orch.runAi(1, '요약해 줘', { mode: 'summary' });
  await orch.runAi(1, '봇 호출', { mode: 'summary', noRecord: true });
  // 질문 조사·할 일 제안(question): 참고 폴더를 읽기 전용으로 연 안전 실행, 읽기만 허용
  await orch.runAi(1, '조사해 줘', { mode: 'question', questionId: 3 });
  assert.equal(seen.length, 3);
  for (const a of seen) assert.ok(a.isolation && a.once === true && a.safe === true, JSON.stringify(a.isolation));
  assert.deepEqual([seen[0].approval, seen[0].isolation.readDirs], ['deny', []]);
  assert.equal(seen[2].approval, 'readOnly');
  assert.ok(seen[2].isolation.readDirs.includes(seen[2].cwd), '참고 폴더를 읽기 전용으로 열어요');
  // 격리하지 않는 남의 글 실행(기록 없는 대화)은 스위치 없이 늘 거절해요(예전처럼 켜서 풀 수 없음)
  await assert.rejects(orch.runAi(1, '흐름', { mode: 'chat', noRecord: true }), (e) => e.code === 'isolation');
  assert.equal(seen.length, 3);
  // 흐름 작업은 내 대화 세션에서(일회용·safe 가 아님)
  await orch.runAi(1, '흐름', { mode: 'chat', work: true });
  await orch.runAi(1, '내 대화', { mode: 'chat' });
  assert.equal(seen.length, 5);
  assert.deepEqual([seen[3].once, seen[3].safe, seen[3].isolation], [false, false, undefined]);
  assert.equal(seen[4].sessionId, seen[3].sessionId === '' ? 'K1' : seen[3].sessionId, '같은 세션을 이어 씀');
  assert.equal(seen[4].isolation, undefined, '내 대화는 격리하지 않아요');
});

test('격리를 준비하지 못하면(isolation) 실행하지 않고, 까닭 코드가 봇 호출 실패 까닭으로 남아요', async () => {
  const acp = async () => { throw Object.assign(new Error('이 Mac에서 안전 실행을 할 수 없어요(sandbox-exec 없음).'), { friendly: true, code: 'isolation' }); };
  const { orch } = startOrch({ acp });
  await assert.rejects(orch.runAi(1, '봇 호출', { mode: 'summary', noRecord: true }), (e) => e.code === 'isolation' && /안전 실행/.test(e.message));
});

test('채널의 ACP 내 AI: 옮겨 온 세션은 지침을 붙이고, 사람이 허용한 모드 바꾸기는 채널의 고른 값에 남김', async () => {
  const seen = [];
  const acp = async (args) => { seen.push(args); return { text: '답', sessionId: args.sessionId || 'K2', parts: [], refs: [], systemSent: true, ...(seen.length === 1 ? { modes: { mode: 'vibe' } } : {}) }; };
  const { orch, disk } = startOrch({ acp, room: { 'acpSession:kiro': 'MOVED' }, aiOptions: { config: { mode: 'plan', autopilot: 'off' } } });
  await orch.runAi(1, '이어서', { mode: 'chat' });
  assert.equal(seen[0].sessionId, 'MOVED');
  assert.equal(seen[0].systemSent, false, '홈에서 옮겨 온 세션은 지침을 아직 받지 않음');
  assert.equal(disk.store.room(1)['acpSystem:kiro'], `MOVED#${systemVersion(CHAT_SYSTEM_RULES)}`, '보낸 세션과 지침 판');
  assert.deepEqual(disk.store.room(1).aiOptions.kiro.config, { mode: 'vibe', autopilot: 'off' });
  await orch.runAi(1, '또', { mode: 'chat' });
  assert.deepEqual([seen[1].systemSent, seen[1].config], [true, { mode: 'vibe', autopilot: 'off' }]);
});

test('R4: 지침이 바뀌면(지침 판이 다르거나 옛 칸이 세션 번호만이면) 이미 열린 ACP 세션에도 다음 차례에 한 번 다시 붙여요', async () => {
  const seen = [];
  const acp = async (args) => { seen.push(args); return { text: '답', sessionId: args.sessionId || 'K2', parts: [], refs: [], systemSent: true }; };
  const { orch, disk } = startOrch({ acp, room: { 'acpSession:kiro': 'S1', 'acpSystem:kiro': 'S1' } }); // 업데이트 전 칸(세션 번호만)
  await orch.runAi(1, '하나', { mode: 'chat' });
  assert.equal(seen[0].systemSent, false, '옛 칸이라 새 지침을 다시 붙임');
  await orch.runAi(1, '둘', { mode: 'chat' });
  assert.equal(seen[1].systemSent, true, '같은 판이면 다시 붙이지 않음');
  disk.store.setRoom(1, { 'acpSystem:kiro': 'S1#000000000000' }); // 다른 판
  await orch.runAi(1, '셋', { mode: 'chat' });
  assert.equal(seen[2].systemSent, false);
});

test('채널의 ACP 내 AI: 새 세션으로 시작하면 세션 칸을 비우고 열어 둔 프로세스를 닫음', async () => {
  const acp = async (args) => ({ text: '답', sessionId: args.sessionId || 'K9', parts: [], refs: [] });
  const { orch, disk, closed } = startOrch({ acp });
  await orch.runAi(1, '첫 요청', { mode: 'chat' });
  assert.equal(disk.store.room(1)['acpSession:kiro'], 'K9');
  orch.newSession(1, 'kiro');
  assert.equal(disk.store.room(1)['acpSession:kiro'], undefined);
  assert.deepEqual(closed, ['room:1']);
  assert.equal(orch.notReadyReason(1, 'kiro', { requireFolder: false }), '');
});

test('남의 글 판정은 한 곳(acpForeign): 내 대화·흐름 작업(작업 공간 세션, 3a-2)만 아님(옛 맡긴 일 task 는 남의 글로)', async () => {
  const { acpForeign } = await import('../electron/orchestrator.mjs');
  assert.equal(acpForeign({ mode: 'chat' }), false);
  assert.equal(acpForeign({ mode: 'task' }), true, '없앤 실행 방식은 닫힌 쪽');
  assert.equal(acpForeign({ mode: 'chat', work: true }), false, '흐름 작업은 내 작업 공간 세션에서 내 승인 방식으로');
  for (const o of [{ mode: 'chat', noRecord: true }, { mode: 'question' }, { mode: 'summary' }, { mode: 'brief' }, {}]) assert.equal(acpForeign(o), true, JSON.stringify(o));
});

test('runAi 는 아는 실행 방식(chat·question·summary)만 돌리고, 없앤 맡긴 일(task)·모르는 값은 실행하지 않아요(3b 검토 G4, 닫힌 쪽)', async () => {
  const seen = [];
  const acp = async (args) => { seen.push(args); return { text: '답', sessionId: 'T1', parts: [], refs: [] }; };
  const { orch } = startOrch({ acp, aiOptions: { approval: 'bypassPermissions', config: { mode: 'yolo' } } });
  for (const mode of ['task', 'question-own', 'brief', '', undefined]) {
    await assert.rejects(orch.runAi(1, '맡긴 일', { mode }), (e) => e.code === 'bad_mode', String(mode));
  }
  assert.equal(seen.length, 0, '실행부에 닿지 않음');
  const { RUN_MODES } = await import('../electron/orchestrator.mjs');
  assert.deepEqual([...RUN_MODES], ['chat', 'question', 'summary']);
});

test('남의 글이 실린 흐름 작업(3a-2): 모든 권한 건너뛰기면 확인 카드를 거치지 않은 차례는 실행하지 않고, [묻지 않고 실행]·[묻고 실행]은 같은 세션에서 돌아요', async () => {
  const seen = [];
  const acp = async (args) => { seen.push(args); return { text: '답', sessionId: args.once ? 'ONCE' : args.sessionId || 'K1', parts: [], refs: [], systemSent: true }; };
  const { orch, disk } = startOrch({ acp, aiOptions: { approval: 'bypassPermissions', config: { mode: 'vibe', autopilot: 'yolo' } } });
  const foreign = '할 일\n<flow_input_ab12cd>다른 사람의 답</flow_input_ab12cd>';
  await orch.runAi(1, '내 대화', { mode: 'chat' });
  // 카드를 거치지 않은 남의 글 차례: 실행하지 않음(지켜 두는 길)
  await assert.rejects(orch.runAi(1, foreign, { mode: 'chat', work: true }), (e) => e.code === 'flow_gate');
  assert.equal(seen.length, 1);
  // 남의 글 펜스가 없어도 다른 사람이 있었던 방(또는 확인할 수 없는 방)의 흐름 차례는 남의 글 차례(3a-2 2차, 닫힌 쪽)
  await assert.rejects(orch.runAi(1, '내 할 일', { mode: 'chat', work: true }), (e) => e.code === 'flow_gate');
  assert.equal(seen.length, 1);
  // [실행]: 같은 세션에서 모든 권한 건너뛰기 그대로
  await orch.runAi(1, foreign, { mode: 'chat', work: true, gated: true });
  // [묻고 실행]: 같은 세션, 이 차례만 매번 묻기(''), 묻지 않게 하는 설정은 빼고 calm
  await orch.runAi(1, foreign, { mode: 'chat', work: true, gated: true, askTurn: true });
  await orch.runAi(1, '다시 내 대화', { mode: 'chat' });
  assert.deepEqual(seen.map((s) => [s.approval, s.once, s.sessionId, s.safe, !!s.calm]), [
    ['bypassPermissions', false, '', false, false],
    ['bypassPermissions', false, 'K1', false, false],
    ['', false, 'K1', false, true],
    ['bypassPermissions', false, 'K1', false, false],
  ]);
  assert.deepEqual(seen[2].config, { mode: 'vibe' }, '묻지 않게 하는 값(yolo)은 이 차례에 넘기지 않음');
  assert.deepEqual(seen[3].config, { mode: 'vibe', autopilot: 'yolo' }, '다음 차례는 원래 방식');
  assert.deepEqual(disk.store.room(1).aiOptions.kiro.approval, 'bypassPermissions', '저장한 값은 바꾸지 않음');
});

// 2b 검토 1: 질문 조사·할 일 제안·기준 문서 조사(question)의 답도 방에 올라가요. 봇 답과 같은 내보내기 검사를 거쳐요(모든 플랫폼).
test('검토 1: 조사(question) 답은 비밀값 모양을 가려 돌려주고(secretKinds), 가리지 못하면 쓰지 않고 실패로 닫아요', async () => {
  const OAT = 'sk-ant-oat01-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdEfGhIjKlMnOp';
  const answers = [`키는 ${OAT} 예요`, `키:\n${OAT.match(/.{1,8}/g).join('\n')}`, '평범한 답이에요', `요약 ${OAT}`];
  const acp = async () => ({ text: answers.shift(), sessionId: 'ONCE', parts: [], refs: [] });
  const { orch } = startOrch({ acp });
  const masked = await orch.runAi(1, '조사해 줘', { mode: 'question', questionId: 3 });
  assert.ok(!masked.text.includes('sk-ant-oat01-AbCd') && /\[가림/.test(masked.text), masked.text);
  assert.ok(masked.secretKinds.length > 0);
  await assert.rejects(orch.runAi(1, '조사해 줘', { mode: 'question', questionId: 3 }), (e) => e.code === 'secret_withheld' && /다 가리지 못해 올리지 않았어요/.test(e.message));
  const plain = await orch.runAi(1, '조사해 줘', { mode: 'question', questionId: 3 });
  assert.deepEqual([plain.text, plain.secretKinds], ['평범한 답이에요', undefined]);
  // 요약(summary)은 여기서 가리지 않아요(봇 답·요약·주간 정리·다듬기는 각자 결과를 쓰는 곳에서 검사)
  assert.equal((await orch.runAi(1, '요약해 줘', { mode: 'summary' })).text, `요약 ${OAT}`);
});

// answerFirst(답만 하는 모드 먼저, acpOptions.mjs safeModeConfig)는 답 형식이 정해진 일회용 실행(기준 문서·할 일 제안·질문 조사·요약)에만 켜요.
// 안전 실행 확인(isolationProbe)은 격리를 시험하는 일이라, 게임 심판은 답 형식과 상관없는 일이라 예전 모드 고르기를 그대로 써요.
test('answerFirst 는 질문 조사·요약 실행에만 켜고, 안전 실행 확인·게임 심판·내 대화에는 켜지 않아요', async () => {
  const { readFileSync } = await import('node:fs');
  const seen = [];
  const acp = async (args) => { seen.push(args); return { text: '답', texts: ['답'], sessionId: 'S', parts: [], refs: [], usage: null, restarted: false, systemSent: true }; };
  const { orch } = startOrch({ acp });
  await orch.runAi(1, '조사', { mode: 'question', questionId: 3 });
  await orch.runAi(1, '요약해 줘', { mode: 'summary' });
  await orch.runAi(1, '안녕', { mode: 'chat' });
  await orch.isolationProbe('kiro', '확인');
  assert.deepEqual(seen.map((s) => [s.approval, !!s.answerFirst]), [['readOnly', true], ['deny', true], ['', false], ['bypassPermissions', false]]);
  // 게임 심판의 ACP 실행(orchestrator.mjs runRefereeJob 의 run)은 answerFirst 를 넘기지 않아요
  const src = readFileSync(new URL('../electron/orchestrator.mjs', import.meta.url), 'utf8');
  const referee = src.split('\n').find((l) => l.includes('this.runners.acp({ agent: kind, cwd: this.emptyDir, prompt: guardPrompt(prompt), system, once: true, safe: true'));
  assert.ok(referee, '심판 실행 줄');
  assert.doesNotMatch(referee, /answerFirst/);
  assert.equal(src.split('\n').filter((l) => /answerFirst:/.test(l)).length, 1, 'orchestrator 에서 answerFirst 를 넘기는 곳은 한 곳(runAi 의 ACP 실행)');
});

test('채널의 ACP 명령: 지침보다 앞에 와야 해 그 차례엔 지침을 붙이지 않고, 다음 말에 붙여요', async () => {
  const seen = [];
  const acp = async (args) => { seen.push(args); return { text: '답', texts: ['답'], sessionId: args.sessionId || 'K1', parts: [], refs: [], usage: null, restarted: false, systemSent: !!args.system || !!args.systemSent }; };
  const { orch } = startOrch({ acp });
  await orch.runAi(1, '/compact', { mode: 'chat', command: { ai: 'kiro', prompt: '/compact', skills: [] } });
  assert.deepEqual([seen[0].prompt, seen[0].system], ['/compact', '']);
  await orch.runAi(1, '이어서', { mode: 'chat' });
  assert.deepEqual([seen[1].system, seen[1].systemSent], [CHAT_SYSTEM_RULES, false]);
});

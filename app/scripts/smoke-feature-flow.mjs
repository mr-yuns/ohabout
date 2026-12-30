// 기능 개발 채널 한 바퀴를 실제 AI 로 끝까지 돌려 봅니다(작업 흐름 켬).
// 채널을 만들고 링크·AI 지침을 넣은 뒤, 각 담당자의 내 AI 가 기준 문서·할 일 제안·작업·결과·단계 넘기기까지 스스로 하고,
// 사람(이 시험)은 할 일 제안 승인·결과 승인·단계 넘기기 승인(그리고 내 Mac 권한 승인)만 합니다. 그 밖의 개입이 생기면 기록합니다.
//   node app/scripts/smoke-feature-flow.mjs <구현 담당 AI> <검토 담당 AI> [구현 모델] [검토 모델]
//   예) node app/scripts/smoke-feature-flow.mjs claude codex claude-haiku-5-5 gpt-5.6-luna
// AI 는 claude·codex 가운데서 고릅니다. 실제 로그인과 사용 한도가 필요합니다. 결과는 표준 출력과 OHABOUT_FLOW_LOG(지정 시) 파일에 남습니다.
// 주의: 두 담당자의 승인 방식을 '자동'으로 두고 권한 요청도 모두 승인합니다. 실제 AI 가 임시 저장소에서 명령을 실행하므로 사람이 직접 돌리는 시험으로만 씁니다.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fakeDisk } from '../test/support/flowHarness.mjs';
import { Connection } from '../electron/connection.mjs';
import { signup } from '../electron/account.mjs';
import { stopCodex } from '../electron/ai/codex.mjs';
import { prefsWithAiOptions } from '../electron/aiOptions.mjs';
import { readPlanDocument } from '../electron/linkPreview.mjs';
import { appClient, fileTransport, PROTO } from '../../server/test/support/client.js';
import { createRoomServer } from '../../server/src/server.js';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const [buildAi = 'claude', reviewAi = 'claude', buildModel = '', reviewModel = ''] = process.argv.slice(2);
for (const ai of [buildAi, reviewAi]) assert.ok(['claude', 'codex'].includes(ai), 'AI는 claude 또는 codex 로 지정해 주세요.');
const LIMIT_MS = Number(process.env.OHABOUT_FLOW_LIMIT_MS) || 30 * 60_000;
const logFile = process.env.OHABOUT_FLOW_LOG || '';
const started = Date.now();
const stamp = () => `${String(Math.round((Date.now() - started) / 1000)).padStart(4)}s`;
function say(who, text) {
  const line = `${stamp()} [${who}] ${text}`;
  console.log(line);
  if (logFile) appendFileSync(logFile, line + '\n');
}

const root = mkdtempSync(join(tmpdir(), 'ohabout-feature-flow-'));
const server = createRoomServer({ allowedDomain: 'example.com', privateProfiles: false, filesDir: join(root, 'files') });
const apps = [];
const sockets = [];
const cutoff = AbortSignal.timeout(LIMIT_MS);
// 사람이 한 개입(허용된 것: 제안·결과·넘기기·권한 승인 / 그 밖의 것은 extra 로 따로 셈)
const human = { plan: 0, result: 0, advance: 0, permission: 0, join: 0, extra: [] };
const calls = []; // AI 실행 기록 { who, mode, work, chars }

try {
  await new Promise((resolve, reject) => {
    server.server.once('error', reject);
    server.server.listen(0, '127.0.0.1', resolve);
  });
  const origin = 'http://127.0.0.1:' + server.server.address().port;
  const call = appClient(async (method, path, body, token) => {
    const headers = { 'Content-Type': 'application/json', 'X-Room-Proto': PROTO };
    if (token) headers.Authorization = 'Bearer ' + token;
    const response = await fetch(origin + path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: cutoff });
    return { status: response.status, ...await response.json() };
  }, { files: fileTransport(() => origin) });
  async function request(method, path, body, token) {
    const result = await call(method, path, body, token);
    if (result.error) throw Object.assign(new Error(result.error.message), { code: result.error.code });
    return result;
  }

  // 공용 저장소: 두 담당자가 같은 Mac 에서 같은 저장소를 참고 폴더로 씁니다(실제로는 각자 받은 같은 저장소).
  const repo = join(root, 'repo');
  mkdirSync(join(repo, 'test'), { recursive: true });
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'calc', version: '1.0.0', type: 'module', scripts: { test: 'node --test' } }, null, 2));
  writeFileSync(join(repo, 'calc.js'), 'export function add(a, b) {\n  return a + b;\n}\n');
  writeFileSync(join(repo, 'test', 'calc.test.js'), "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from '../calc.js';\n\ntest('add', () => assert.equal(add(2, 3), 5));\n");
  for (const args of [['init', '-q'], ['add', '.'], ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'init']]) execFileSync('git', args, { cwd: repo });

  const password = randomUUID() + 'a1';
  const accounts = [
    { key: '구현', name: '김백엔드', email: 'dev@example.com', role: '백엔드', ai: buildAi, model: buildModel },
    { key: '검토', name: '이검토', email: 'qa@example.com', role: 'QA', ai: reviewAi, model: reviewModel },
  ];
  for (const { name, email } of accounts) await signup(request, { name, email, password });
  const login = ({ email }) => request('POST', '/api/login', { email, password });
  const owner = await login(accounts[0]);
  const { users } = await request('GET', '/api/admin/users', null, owner.token);
  const peerId = users.find((u) => u.email === accounts[1].email).id;
  await request('POST', '/api/admin/users/' + peerId, { status: 'active' }, owner.token);
  const peer = await login(accounts[1]);

  const guide = [
    '# 계산 모듈에 나눗셈 추가',
    '## 요구사항',
    '- calc.js 에 divide(a, b) 를 추가합니다. 0 으로 나누면 "0으로 나눌 수 없습니다" 오류(Error)를 던집니다.',
    '- test/calc.test.js 에 divide 의 정상·0으로 나누기 시험을 더하고 npm test 가 통과해야 합니다.',
    '## 단계',
    '- 구현(백엔드): 위 요구사항을 구현하고 시험을 통과시킵니다.',
    '- 검토(QA): 구현 결과를 읽고 요구사항을 모두 지켰는지 확인해 문제를 정리합니다. 파일은 고치지 않습니다.',
  ].join('\n');
  const link = 'https://github.com/github/markup/blob/master/README.md';
  const { room } = await request('POST', '/api/rooms', {
    kind: 'feature', title: '계산 모듈 나눗셈', ai: buildAi, role: accounts[0].role, flow: true,
    stages: [{ label: '구현', roles: ['백엔드'] }, { label: '검토', roles: ['QA'] }],
    invite: [{ userId: peerId, role: accounts[1].role }],
  }, owner.token);
  const path = '/api/rooms/' + room.id;
  await request('PATCH', path, { aiGuide: guide, link }, owner.token);
  await request('POST', path + '/join', { ai: reviewAi, role: accounts[1].role }, peer.token);
  say('시험', `채널 #${room.id} 를 만들었어요. 단계: 구현(백엔드·${buildAi}) → 검토(QA·${reviewAi})`);

  async function client(session, account) {
    const disk = fakeDisk({ folder: repo });
    const options = account.ai === 'claude' ? { permission: 'auto' } : { approval: 'auto' };
    if (account.model) disk.store.set('prefs', prefsWithAiOptions(disk.store.get('prefs'), account.ai, { model: account.model }));
    // 사람이 채널을 열고 내 AI 와 참고 폴더를 고른 상태. 작업 흐름 참여 여부는 앱이 묻게 둡니다(만든 사람은 묻지 않고 참여).
    disk.store.setRoom(room.id, { folder: repo, reviewBeforeShare: false, autoAnswer: true, aiOptions: { [account.ai]: options } });
    const api = (method, p, body) => request(method, p, body, session.token);
    const socket = new Connection();
    sockets.push(socket);
    socket.configure({ serverUrl: origin, token: session.token });
    const ready = once(socket, 'status', { signal: AbortSignal.timeout(15_000) });
    await socket.connect();
    assert.equal((await ready)[0], 'connected');
    socket.send({ type: 'view', roomId: room.id });
    const who = account.key;
    const orch = new Orchestrator({
      connection: {
        get connected() { return socket.connected; },
        api,
        send: (payload) => socket.send(payload),
        download: (p) => call.content(session.token).downloadFile(room.id, p.split('/').at(-1)),
      },
      askApproval: async (req) => {
        human.permission += 1;
        say(who, `권한 승인 요청: ${req.tool}${req.context?.kind ? ` (${req.context.kind})` : ''} → 승인`);
        return 'once';
      },
      askConfirm: async ({ message }) => {
        const text = String(message?.title || message?.text || message || '').replace(/\s+/g, ' ').slice(0, 160);
        if (/참여/.test(text)) human.join += 1; else human.advance += 1;
        say(who, `확인 창: ${text} → 예`);
        return { ok: true };
      },
      askChoice: async ({ questions }) => {
        human.extra.push(`${who}: 선택지 질문 ${questions?.length || 0}개`);
        say(who, `선택지 질문(허용 범위 밖): ${JSON.stringify(questions).slice(0, 200)}`);
        return null;
      },
      deviceId: randomUUID(), attachRoot: join(root, who + '-첨부'), flowDelay: 200, flowPlanTurnMs: 20_000,
      deps: { ...disk, readDocument: (url, o) => readPlanDocument(url, o) },
    });
    for (const ai of ['claude', 'codex']) {
      const run = orch.runners[ai];
      orch.runners[ai] = async (args) => {
        const prompt = String(args.prompt ?? '');
        calls.push({ who, mode: args.mode, work: !!args.work, chars: prompt.length });
        say(who, `AI 실행: ${args.mode}${args.work ? '·작업' : ''}${args.mine ? '·기준 문서' : ''} (프롬프트 ${prompt.length.toLocaleString('ko-KR')}자)`);
        const r = await run({ ...args, noRecord: true });
        // 조사·제안 답을 그대로 남겨, 제안이 왜 걸러졌는지 볼 수 있게 합니다(OHABOUT_FLOW_LOG 옆 .answers 파일).
        if (logFile && args.mode !== 'chat') appendFileSync(logFile + '.answers', `\n===== ${stamp()} [${who}] ${args.mode}\n----- 프롬프트 끝 1500자\n${prompt.slice(-1500)}\n----- 답\n${String(r?.text || '')}\n`);
        return r;
      };
    }
    apps.push(orch);
    orch.setUser(session.user);
    orch.on('error', (_, e) => say(who, `오류: ${e?.message || e}`));
    orch.on('notice', (_, text) => say(who, `알림: ${text}`));
    // 내 AI 기록에 남는 줄(할 일 제안·작업·결과·오류)을 그대로 보입니다.
    orch.on('log', (_, e) => {
      if (!e || ['me'].includes(e.type)) return;
      const text = String(e.text || e.reason || e.share || '').replace(/\s+/g, ' ').slice(0, 220);
      say(who, `기록(${e.type}${e.status ? `·${e.status}` : ''}${e.outcome ? `·${e.outcome}` : ''}): ${text}`);
    });
    socket.on('message', (raw) => {
      if (raw.type !== 'event' || raw.roomId !== room.id) return;
      let msg;
      try { msg = call.content(session.token).openEvent(raw); } catch { return; }
      if (msg?.data?.locked) return;
      orch.onEvent(room.id, msg.event, msg.data).catch((e) => say(who, `이벤트 처리 실패(${msg.event}): ${e.message}`));
    });
    return { who, orch, api, account };
  }
  const sides = [await client(owner, accounts[0]), await client(peer, accounts[1])];
  await Promise.all(apps.map((o) => o.sync?.().catch(() => {})));

  // 사람 흉내: 화면에 뜬 제안·결과를 확인하고 승인합니다. 그 밖의 것은 하지 않습니다.
  const seenEntries = new Set();
  let lastStage = '';
  let finished = false;
  while (!finished) {
    cutoff.throwIfAborted();
    for (const side of sides) {
      const { orch, who } = side;
      orch.flow.schedule(room.id);
      const state = orch.flowState(room.id);
      const brief = JSON.stringify({ auto: state.auto, autoSet: state.autoSet, running: state.running?.kind || '', plans: (state.plans || []).length, results: (state.results || []).length, planFailed: state.planFailed, paused: !!state.paused, stopped: state.stopped, notReady: state.notReady || '' });
      if (side.last !== brief) { side.last = brief; say(who, `상태 ${brief}`); }
      for (const p of state.plans || []) {
        if (seenEntries.has(p.id)) continue;
        seenEntries.add(p.id);
        const items = (p.items || p.tasks || []).map((t) => t.title).filter(Boolean);
        say(who, `할 일 제안 ${items.length}건: ${items.join(' / ') || '(없음)'}${p.questions?.length ? ` · 질문 ${p.questions.length}건` : ''} → 승인`);
        human.plan += 1;
        await orch.flow.resolvePlan(room.id, p.id, 'approve').catch((e) => say(who, `제안 승인 실패: ${e.message}`));
      }
      for (const r of state.results || []) {
        if (seenEntries.has(r.id)) continue;
        seenEntries.add(r.id);
        say(who, `결과 확인(${r.outcome}): ${String(r.share || r.reason || '').replace(/\s+/g, ' ').slice(0, 300)} → 승인`);
        human.result += 1;
        await orch.resolveResult(room.id, r.id, r.outcome === 'blocked' ? 'share' : 'share').catch((e) => say(who, `결과 승인 실패: ${e.message}`));
      }
      for (const t of state.assigned || []) {
        if (seenEntries.has('a' + t.id)) continue;
        seenEntries.add('a' + t.id);
        human.extra.push(`${who}: 분담 요청 승인 「${t.title}」`);
        say(who, `분담 요청: ${t.title} → 승인`);
        await orch.flow.resolveAssigned(room.id, t.id, 'approve').catch((e) => say(who, `분담 승인 실패: ${e.message}`));
      }
    }
    const snap = await sides[0].api('GET', path);
    const stageLabel = (snap.room.stages || []).find((s) => s.id === snap.room.stage)?.label || '';
    if (stageLabel !== lastStage) {
      say('시험', `지금 단계: ${stageLabel}`);
      lastStage = stageLabel;
    }
    const last = snap.room.stages.at(-1);
    const lastTasks = (snap.tasks || []).filter((t) => t.stageId === last.id);
    const flowIdle = sides.every((s) => !s.orch.flowState(room.id).running && !(s.orch.flowState(room.id).plans || []).length && !(s.orch.flowState(room.id).results || []).length);
    if (snap.room.stage === last.id && lastTasks.length && lastTasks.every((t) => t.status === 'done' || t.status === 'dropped') && flowIdle) finished = true;
    // 마지막 단계에서 아무 할 일 없이 모두 응답했으면(할 일 없음) 더 기다리지 않고 실패로 끝냅니다(검토 단계를 건너뛴 것).
    else if (snap.room.stage === last.id && !lastTasks.length && flowIdle && (snap.passes || []).filter((p) => p.stageId === last.id).length >= 1) {
      throw new Error(`마지막 단계 ‘${last.label}’가 할 일 없이 끝났어요(검토를 건너뜀).`);
    } else await delay(3000);
  }

  const snap = await sides[0].api('GET', path);
  say('시험', `끝: 할 일 ${snap.tasks.length}개 — ${snap.tasks.map((t) => `「${t.title}」(${t.status})`).join(', ')}`);
  let tests = '';
  try { tests = execFileSync('npm', ['test', '--silent'], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { tests = String(e.stdout || '') + String(e.stderr || ''); }
  say('시험', `저장소 시험: ${/# fail 0/.test(tests) ? '통과' : '실패'} · divide ${/export function divide/.test(readFileSync(join(repo, 'calc.js'), 'utf8')) ? '있음' : '없음'}`);
  const byMode = {};
  for (const c of calls) {
    const k = `${c.who}:${c.mode}${c.work ? '·작업' : ''}`;
    byMode[k] = byMode[k] || { n: 0, chars: 0 };
    byMode[k].n += 1;
    byMode[k].chars += c.chars;
  }
  say('시험', `AI 실행: ${Object.entries(byMode).map(([k, v]) => `${k} ${v.n}회/${v.chars.toLocaleString('ko-KR')}자`).join(', ')}`);
  say('시험', `사람 개입: 제안 승인 ${human.plan} · 결과 승인 ${human.result} · 넘기기 ${human.advance} · 참여 ${human.join} · 권한 ${human.permission} · 그 밖 ${human.extra.length}${human.extra.length ? ` (${human.extra.join('; ')})` : ''}`);
  assert.ok(/# fail 0/.test(tests), '구현 뒤 저장소 시험이 통과해야 합니다.');
  assert.equal(human.extra.length, 0, '승인·검토 말고 사람의 개입이 없어야 합니다.');
  console.log(`통과 · ${buildModel || buildAi} → ${reviewModel || reviewAi} · ${Math.round((Date.now() - started) / 1000)}초`);
} finally {
  for (const socket of sockets) socket.disconnect();
  for (const orch of apps) orch.stop();
  stopCodex();
  await server.close();
  if (!process.env.OHABOUT_FLOW_KEEP) rmSync(root, { recursive: true, force: true });
  else console.log('남긴 폴더:', root);
}

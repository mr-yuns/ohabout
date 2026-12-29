// 4단계: 작업 공간 플랫폼 전환(docs/ACP.md "작업 공간 플랫폼 전환").
//   전환(orchestrator.wsSetPlatform): 진입 파일 합치기·지우기·다시 만들기(모든 CHAT_PLATFORM_IDS 쌍), 원래 체크아웃 깨끗, 일지 switch, 구분 줄, 같은 플랫폼이면 아무 일 없음,
//   바쁜 중·준비 안 됨·다른 Mac 거절, 실패하면 되돌림 · 그사이 한 일: 이어 쓰기는 다른 플랫폼 일만, 새 세션은 전부, 이어 쓰기 실패·session/load 없는 ACP 는 새 세션 묶음,
//   실패·카드 [취소]면 넘긴 지점을 올리지 않아 다음에 다시 넘김, [새 대화로 시작]은 넘긴 지점을 일지 끝으로 · 봇 플랫폼 변경(member.changed)과 무관 ·
//   남의 글 항목이 든 묶음은 흐름 작업과 같은 확인 카드 · 작업 공간 정보(고르기 목록·까닭). 폰 요청(ws.platform)은 remoteAi.test.mjs.
// 방 서버·플랫폼 실행부만 가짜이고, 조정부·작업 공간(Workspaces)·작업 기억(WorkspaceMemory)·git 은 실제예요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeServer, fakeDisk, until } from './support/flowHarness.mjs';
import { Workspaces } from '../electron/workspace.mjs';
import { entryOf } from '../electron/workspaceMemory.mjs';
import { ACP_PLATFORM_IDS, CHAT_PLATFORM_IDS, platformName, shortAiName } from '../electron/agentPlatforms.mjs';
import { WIDE_MODE } from '../electron/aiOptions.mjs';
import { SWITCH_TEXT, switchLine } from '../core/workspaceSwitch.mjs';
import * as appLog from '../electron/appLog.mjs';
import { QueueKeep } from '../electron/queueKeep.mjs';
import { remoteSteerDeps } from '../electron/remoteAi.mjs';
import { withRemoteConsent } from '../electron/remoteConsent.mjs';
import { readKoSource } from './koSource.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const ME = { id: 1, name: '윤시험', email: 'me@test.local' };
const PEER = { id: 2, name: '박동료', email: 'peer@test.local' };
const g = (cwd, ...args) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd, encoding: 'utf8', timeout: 20000 }).trim();
const BLOCK = '[그사이 한 일]';

/**
 * 내 Mac 하나: git 저장소를 참고 폴더로 둔 방(worktree 작업 공간). 실행부는 가짜로, 받은 글·세션을 적고 작업 폴더에 파일 하나를 고쳐요.
 * h.restart(ai): 이어 쓰기가 실패해 새 세션으로 열었다고 답함(실행부가 fallback 글을 씀) · h.fail(ai): 실패 · h.hold: 끝나지 않게 붙잡음
 */
function harness({ ai = 'kiro', aiOptions = {}, answer = async () => 'deny', peers = false } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'ohabout-switch-')));
  const folder = join(base, 'ref');
  mkdirSync(folder);
  g(folder, 'init', '-q', '-b', 'main');
  writeFileSync(join(folder, 'a.txt'), 'a\n');
  g(folder, 'add', '.');
  g(folder, 'commit', '-qm', 'i');
  const members = [{ userId: ME.id, name: ME.name, ai }, ...(peers ? [{ userId: PEER.id, name: PEER.name, ai: 'kiro' }] : [])];
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members, flow: false, title: '로그인' });
  const disk = fakeDisk({ folder, room: { aiOptions } });
  const workspaces = new Workspaces({ root: () => join(base, 'app', 'workspaces'), server: () => 'http://test.local', userId: () => ME.id });
  const h = { base, folder, server, disk, workspaces, calls: [], cards: [], restart: () => false, fail: () => false, hold: null, n: 0 };
  const runner = (kind) => async (o) => {
    const p = kind === 'acp' ? o.agent : kind;
    const sid0 = kind === 'codex' ? o.threadId || '' : o.sessionId || '';
    const restart = !!sid0 && h.restart(p);
    // 실행부가 실제로 에이전트에 보낸 글: 이어 쓰기면 prompt, 이어 쓰지 못해 새로 열면 fallback 글
    const fallback = kind === 'acp' ? o.fallbackPrompt : o.sessionFallbackPrompt;
    const used = restart ? (typeof fallback === 'function' ? await fallback() : fallback) : o.prompt;
    const call = { kind, p, sid0, used, prompt: o.prompt, restart, work: o.work, approval: o.approval, aiOptions: o.aiOptions, once: o.once };
    if (kind === 'acp' && o.once) return { text: '일회용', sessionId: 'ONCE', parts: [], refs: [] };
    h.calls.push(call);
    if (h.hold) await h.hold;
    if (h.fail(p)) throw Object.assign(new Error('실행부가 실패했어요.'), { code: 'run_failed' });
    h.n += 1;
    const sid = sid0 && !restart ? sid0 : `${p}-S${h.n}`;
    o.onSession?.(sid);
    const file = `${p}-${h.n}.txt`;
    writeFileSync(join(o.cwd, file), `${p}\n`);
    return { text: `${p} 답 ${h.n}\n\n${file} 를 만들었어요.`, sessionId: sid, threadId: sid, parts: [{ kind: 'diff', path: file }], refs: [], restarted: restart ? (kind === 'claude' ? 'missing' : true) : false };
  };
  const orch = new Orchestrator({
    connection: server.connect(ME), deviceId: 'dev-1', liveDelay: 5, flowDelay: 1,
    askApproval: async (req) => { if (req.kind === 'flowForeign') { h.cards.push(req); return answer(req); } return 'deny'; },
    deps: { codexOwn: async () => '', store: disk.store, logs: disk.logs, workspaces, claudeUserMode: () => '', ownAccess: { codex: async () => ({}) }, sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {} }, runners: { claude: runner('claude'), codex: runner('codex'), acp: runner('acp') } },
  });
  orch.on('error', () => {});
  orch.setUser(ME);
  orch.setAiAvailability(Object.fromEntries(CHAT_PLATFORM_IDS.map((id) => [id, { available: true, connected: true, login: 'local' }])));
  orch.localAgentAllowed = () => true;
  orch.roomAi.set(1, ai);
  server.attach(ME.id, orch);
  Object.assign(h, {
    orch,
    log: () => disk.logs.readLog(1),
    journal: () => workspaces.readJournal(1),
    last: () => h.calls.at(-1),
    chat: (text) => orch.chat(1, text),
    done: () => { orch.stop(); rmSync(base, { recursive: true, force: true }); },
  });
  return h;
}

/** 그 플랫폼의 진입 파일 경로(작업 공간 기록 기준, 없으면 '') */
const entryPath = (h, p) => h.workspaces.get(1).memory?.entries?.[p]?.path || '';
const exclude = (h) => { try { return readFileSync(join(h.folder, '.git', 'info', 'exclude'), 'utf8'); } catch { return ''; } };

test('전환: 같은 작업 폴더에서 A → B → A. 구분 줄 "그사이 한 일 N개", B 는 A 의 변경을 받고, A 로 돌아가면 A 세션을 이어 쓰며 B 일만 넘겨요', async () => {
  const h = harness({ ai: 'kiro' });
  try {
    await h.orch.openWorkspace(1);
    const cwd = h.workspaces.get(1).cwd;
    await h.chat('로그인 화면 고쳐 줘');
    const k1 = h.last();
    assert.equal(k1.p, 'kiro');
    assert.ok(!k1.used.includes(BLOCK), '처음 차례: 넘길 것 없음');
    assert.equal(h.workspaces.session(1, 'kiro').lastSeq, h.journal().at(-1).seq, '성공한 차례가 넘긴 지점을 자기 차례 번호까지 올림');

    const r = await h.orch.wsSetPlatform(1, 'claude');
    assert.deepEqual([r.changed, r.from, r.to, r.count], [true, 'kiro', 'claude', 1]);
    assert.equal(h.workspaces.get(1).platform, 'claude');
    assert.equal(h.orch.workspaceAi(1), 'claude');
    assert.equal(h.orch.roomAi.get(1), 'kiro', '봇 플랫폼은 그대로');
    const sw = h.journal().at(-1);
    assert.deepEqual([sw.kind, sw.from, sw.to, sw.count], ['switch', 'kiro', 'claude', 1]);
    const line = h.log().at(-1);
    assert.deepEqual([line.type, line.text, line.wsSwitch], ['session', `${shortAiName('claude')}로 바꿨어요 · 그사이 한 일 1개를 넘겨요`, { from: 'kiro', to: 'claude', count: 1 }]);
    assert.equal(line.text, switchLine({ name: shortAiName('claude'), count: 1 }));
    assert.equal(h.workspaces.get(1).cwd, cwd, '작업 폴더 그대로');

    await h.chat('지금 상태 이어서 정리해 줘');
    const c1 = h.last();
    assert.equal(c1.p, 'claude');
    assert.equal(c1.sid0, '', 'Claude 는 처음이라 새 세션');
    assert.ok(c1.used.includes(BLOCK) && c1.used.includes('로그인 화면 고쳐 줘') && c1.used.includes('kiro-1.txt'), 'Kiro 가 한 일(요청·바뀐 파일)을 받음');
    assert.ok(c1.used.indexOf(BLOCK) < c1.used.indexOf('지금 상태 이어서 정리해 줘'), '요청 앞에');
    await h.chat('하나 더');
    assert.ok(!h.last().used.includes(BLOCK), '본 것은 다시 넘기지 않음');
    assert.equal(h.last().sid0, 'claude-S2', 'Claude 세션 이어 씀');

    const back = await h.orch.wsSetPlatform(1, 'kiro');
    assert.equal(back.count, 2, 'Kiro 세션은 이어 쓰니 Claude 가 한 두 차례만');
    await h.chat('마무리해 줘');
    const k2 = h.last();
    assert.equal(k2.sid0, 'kiro-S1', 'Kiro 세션 이어 씀');
    assert.ok(k2.used.includes('지금 상태 이어서 정리해 줘') && k2.used.includes('하나 더'), 'Claude 일은 넘김');
    assert.ok(!k2.used.includes('로그인 화면 고쳐 줘'), 'Kiro 자기 일은 넘기지 않음');
    assert.ok(k2.used.includes(`${platformName('claude')}`), '플랫폼 이름');
  } finally { h.done(); }
});

test('모든 CHAT_PLATFORM_IDS 쌍: 앞 플랫폼의 진입 파일은 원본에 합친 뒤 지우고(exclude 묶음 포함) 새 플랫폼 것을 만들며, 원래 체크아웃은 깨끗해요', async () => {
  const h = harness({ ai: 'kiro' });
  try {
    await h.orch.openWorkspace(1);
    const ws0 = h.workspaces.get(1);
    // Kiro 진입 파일을 에이전트가 고친 것처럼: 바꾸면 원본(WORK.md)에 합쳐져야 해요
    await h.chat('준비');
    const kiroEntry = entryPath(h, 'kiro');
    assert.ok(kiroEntry && existsSync(kiroEntry));
    writeFileSync(kiroEntry, `${readFileSync(kiroEntry, 'utf8')}\n- Kiro 가 남긴 결정: 토큰은 10분\n`);
    let now = 'kiro';
    for (const a of CHAT_PLATFORM_IDS) for (const b of CHAT_PLATFORM_IDS) {
      if (a === b) continue;
      if (now !== a) { await h.orch.wsSetPlatform(1, a); now = a; }
      const before = entryPath(h, a);
      const r = await h.orch.wsSetPlatform(1, b);
      now = b;
      assert.equal(r.changed, true, `${a} → ${b}`);
      const ws = h.workspaces.get(1);
      assert.equal(ws.platform, b);
      assert.deepEqual(Object.keys(ws.memory.entries), [b], `${a} → ${b}: 진입 기록은 새 플랫폼 하나`);
      const after = entryPath(h, b);
      const e = entryOf(b);
      if (e.method === 'prompt') assert.equal(after, '', `${b}: 프롬프트 방법`);
      else assert.ok(existsSync(after), `${a} → ${b}: 새 진입 파일 ${e.name}`);
      if (before && before !== after) assert.ok(!existsSync(before), `${a} → ${b}: 앞 진입 파일을 지움`);
      const ex = exclude(h);
      const hidden = ws.memory.hidden || [];
      if (entryOf(b).method === 'exclude') assert.ok(hidden.length && ex.includes(hidden[0]), `${b}: exclude 묶음`);
      else assert.ok(!ex.includes('# ohabout workspace'), `${a} → ${b}: 앞 플랫폼의 exclude 묶음을 치움`);
      assert.equal(g(h.folder, 'status', '--porcelain'), '', `${a} → ${b}: 원래 체크아웃 깨끗`);
    }
    assert.match(readFileSync(join(ws0.home, 'WORK.md'), 'utf8'), /토큰은 10분/, 'Kiro 진입 파일에서 고친 것은 원본에 합쳐짐');
    assert.equal(h.journal().filter((x) => x.kind === 'switch').length > CHAT_PLATFORM_IDS.length * (CHAT_PLATFORM_IDS.length - 1), true);
  } finally { h.done(); }
});

test('같은 플랫폼이면 아무 일 없음 · 모르는 플랫폼·작업 공간 없음·준비 안 됨·다른 Mac 은 거절(작업 공간 그대로)', async () => {
  const h = harness({ ai: 'kiro' });
  try {
    await assert.rejects(h.orch.wsSetPlatform(1, 'claude'), (e) => e.code === 'no_workspace');
    await h.orch.openWorkspace(1);
    await h.chat('하나');
    const n = h.journal().length;
    const logs = h.log().length;
    const same = await h.orch.wsSetPlatform(1, 'kiro');
    assert.deepEqual([same.changed, same.count], [false, 0]);
    assert.equal(h.journal().length, n, '일지 그대로');
    assert.equal(h.log().length, logs, '구분 줄 없음');
    await assert.rejects(h.orch.wsSetPlatform(1, 'llm'), (e) => e.code === 'bad_platform');
    await assert.rejects(h.orch.wsSetPlatform(1, '__proto__'), (e) => e.code === 'bad_platform');
    // 준비 안 됨: 이 Mac 에서 실행할 수 없는 플랫폼은 고를 수 없음(봇 플랫폼 고르기와 같은 까닭)
    h.orch.setAiAvailability({ ...Object.fromEntries(CHAT_PLATFORM_IDS.map((id) => [id, { available: true, connected: true, login: 'local' }])), codex: { available: true, connected: true, login: 'needed' } });
    await assert.rejects(h.orch.wsSetPlatform(1, 'codex'), (e) => e.code === 'not_ready' && /Codex/.test(e.message));
    const codex = h.orch.workspacePlatforms(1).find((p) => p.id === 'codex');
    assert.deepEqual([codex.ok, !!codex.why, codex.login], [false, true, 'needed']);
    assert.ok(h.orch.workspacePlatforms(1).find((p) => p.id === 'claude').ok);
    // 연결하지 않은 플랫폼은 목록에 없음(지금 플랫폼은 늘 보임)
    h.orch.setAiAvailability({ kiro: { available: false, connected: true }, claude: { available: true, connected: true, login: 'ok' } });
    assert.deepEqual(h.orch.workspacePlatforms(1).map((p) => p.id), ['claude', 'kiro']);
    h.orch.setAiAvailability(Object.fromEntries(CHAT_PLATFORM_IDS.map((id) => [id, { available: true, connected: true, login: 'local' }])));
    h.workspaces.save(1, { elsewhere: 'MacBook' }, 'test');
    await assert.rejects(h.orch.wsSetPlatform(1, 'claude'), (e) => e.code === 'ws_elsewhere');
    h.workspaces.save(1, { elsewhere: undefined }, 'test');
    assert.equal(h.workspaces.get(1).platform, 'kiro', '거절은 아무것도 바꾸지 않음');
    assert.equal(h.journal().length, n);
  } finally { h.done(); }
});

test('바쁜 중 거절: 차례가 돌거나 줄 섰을 때·확인 카드·[시작] 카드가 떠 있을 때는 ws_busy("작업이 끝난 뒤에 바꿀 수 있어요."), 끝나면 바꿀 수 있음', async () => {
  const h = harness({ ai: 'kiro' });
  try {
    await h.orch.openWorkspace(1);
    let release;
    h.hold = new Promise((r) => { release = r; });
    const turn = h.chat('오래 걸리는 일');
    await until(() => h.calls.length === 1, '차례가 돎');
    assert.equal(h.orch.switchBusyReason(1), SWITCH_TEXT.busy);
    assert.equal(h.orch.workspaceInfo(1).switchBusy, SWITCH_TEXT.busy, 'Mac·폰 고르기에 까닭 한 줄');
    await assert.rejects(h.orch.wsSetPlatform(1, 'claude'), (e) => e.code === 'ws_busy' && e.message === SWITCH_TEXT.busy);
    h.hold = null;
    release();
    await turn;
    // 흐름 작업 확인 카드·넘기기 카드가 떠 있는 동안
    h.orch.flow.cards.set(1, { taskId: 3, title: '카드' });
    await assert.rejects(h.orch.wsSetPlatform(1, 'claude'), (e) => e.code === 'ws_busy');
    h.orch.flow.cards.delete(1);
    const releaseLock = h.workspaces.hold(1);
    await assert.rejects(h.orch.wsSetPlatform(1, 'claude'), (e) => e.code === 'ws_busy', '작업 공간을 열거나 닫는 중');
    releaseLock();
    assert.equal(h.orch.switchBusyReason(1), '');
    assert.equal((await h.orch.wsSetPlatform(1, 'claude')).changed, true);
    assert.equal(h.workspaces.isBusy(1), false, '바꾼 뒤 잠금이 풀림');
  } finally { h.done(); }
});

test('실패하면 되돌림: 진입 파일을 만들지 못하면 앞 플랫폼 진입 파일·레코드 그대로(switch_failed), 일지·구분 줄 없음', async () => {
  const h = harness({ ai: 'kiro' });
  try {
    await h.orch.openWorkspace(1);
    await h.chat('하나');
    const kiroEntry = entryPath(h, 'kiro');
    const real = h.orch.workspaceMemory.prepare.bind(h.orch.workspaceMemory);
    h.orch.workspaceMemory.prepare = async (ws, ai, o) => {
      if (ai === 'codex') { await real(ws, ai, o); throw new Error('디스크가 가득 찼어요'); } // 앞 것을 지운 뒤 실패
      return real(ws, ai, o);
    };
    const n = h.journal().length;
    await assert.rejects(h.orch.wsSetPlatform(1, 'codex'), (e) => e.code === 'switch_failed' && e.message === SWITCH_TEXT.failed);
    const ws = h.workspaces.get(1);
    assert.equal(ws.platform, 'kiro', '레코드는 앞 플랫폼');
    assert.deepEqual(Object.keys(ws.memory.entries), ['kiro']);
    assert.ok(existsSync(kiroEntry), '앞 플랫폼 진입 파일을 다시 만듦');
    assert.equal(h.journal().length, n, '일지 없음');
    assert.ok(!h.log().some((e) => e.wsSwitch), '구분 줄 없음');
    assert.equal(h.workspaces.isBusy(1), false);
    assert.equal(h.orch.switchBusyReason(1), '');
    h.orch.workspaceMemory.prepare = real;
    assert.equal((await h.orch.wsSetPlatform(1, 'codex')).changed, true, '다시 하면 됨');
  } finally { h.done(); }
});

test('넘긴 지점: 실패한 차례는 올리지 않아 다음 차례에 다시 넘기고, 이어 쓰기가 실패해 새로 열면 새 세션 묶음(자기 옛 일 포함)으로 다시 지어요', async () => {
  for (const [from, to] of [['kiro', 'claude'], ['claude', 'codex'], ['codex', 'gemini'], ['gemini', 'kiro']]) {
    const h = harness({ ai: from });
    try {
      await h.orch.openWorkspace(1);
      await h.chat(`${from} 첫 일`);
      await h.orch.wsSetPlatform(1, to);
      await h.chat(`${to} 첫 일`); // to 세션 생김
      await h.orch.wsSetPlatform(1, from);
      await h.chat(`${from} 둘째 일`);
      await h.orch.wsSetPlatform(1, to);
      // 실패: 넘긴 지점을 올리지 않음
      h.fail = (p) => p === to;
      const seq0 = h.workspaces.session(1, to).lastSeq;
      await h.chat('실패할 일');
      assert.equal(h.log().at(-1).type, 'error', '실패는 작업 공간 기록에 오류 줄');
      assert.ok(h.last().used.includes(`${from} 둘째 일`), `${from} → ${to}: 넘김`);
      assert.equal(h.workspaces.session(1, to).lastSeq, seq0, `${to}: 실패하면 넘긴 지점 그대로`);
      h.fail = () => false;
      await h.chat('다시');
      assert.ok(h.last().used.includes(`${from} 둘째 일`), `${to}: 다음 차례에 다시 넘김`);
      assert.ok(!h.last().used.includes(`${from} 첫 일`), `${to}: 이어 쓰는 세션은 이미 본 것은 빼요`);
      assert.ok(!h.last().used.includes(`${to} 첫 일`), `${to}: 자기 일은 빼요`);
      // 이어 쓰기 실패(세션이 사라짐): 실행부가 fallback 글로 새로 열면 그 글에는 새 세션 묶음(자기 옛 일·이미 본 일 포함)
      await h.orch.wsSetPlatform(1, from);
      await h.chat(`${from} 셋째 일`);
      await h.orch.wsSetPlatform(1, to);
      h.workspaces.journal(1, { kind: 'turn', platform: to, request: `${to} 명령`, foreign: '', summary: '', files: [] }); // 넘긴 지점을 올리지 않은 자기 차례(명령)
      h.restart = (p) => p === to;
      await h.chat('세션이 사라진 뒤');
      const { used, prompt } = h.last();
      assert.equal(h.last().restart, true);
      assert.ok(prompt.includes(`${from} 셋째 일`) && !prompt.includes(`${to} 명령`), `${to}: 이어 쓰기 글은 다른 플랫폼 일만`);
      assert.ok(used.includes(`${from} 셋째 일`) && used.includes(`${to} 명령`), `${to}: 새로 열 때의 글은 새 세션 묶음(자기 일 포함)`);
      assert.ok(!used.includes(`${from} 첫 일`), `${to}: 이미 넘긴 것은 다시 넘기지 않음`);
      h.restart = () => false;
      await h.chat('새 세션에서 이어');
      assert.ok(!h.last().used.includes(BLOCK), `${to}: 새 세션이 본 뒤에는 넘길 것 없음`);
    } finally { h.done(); }
  }
});

test('session/load 없는 ACP: 이어 쓰지 못하는 것을 기억해 구분 줄의 수를 새 세션 기준으로 세고, 새로 열 때는 새 세션 묶음(자기 플랫폼의 넘기지 않은 일 포함)을 보내요', async () => {
  for (const acp of ['kiro', 'antigravity', 'grok']) {
    const h = harness({ ai: acp });
    try {
      await h.orch.openWorkspace(1);
      await h.chat('A 일');
      // 이 에이전트는 이어 쓰지 못함(실행부: session/load·resume 없음 → session/new, restarted)
      h.restart = (p) => p === acp;
      await h.chat('B 일');
      assert.equal(h.workspaces.session(1, acp).noResume, true, `${acp}: 이어 쓰지 못하는 것을 기억`);
      // 묶음을 붙이지 않는 차례(명령 등)는 넘긴 지점을 올리지 않아요: 그 차례는 세션과 함께 사라질 수 있어 새 세션이면 넘겨야 해요
      h.workspaces.journal(1, { kind: 'turn', platform: acp, request: 'C 명령', foreign: '', summary: '명령 결과', files: [] });
      await h.orch.wsSetPlatform(1, 'codex');
      await h.chat('Codex 일');
      const r = await h.orch.wsSetPlatform(1, acp);
      assert.equal(r.count, 2, `${acp}: 새 세션 기준(자기 플랫폼의 넘기지 않은 일 포함)`);
      await h.chat('돌아와서');
      const used = h.last().used;
      assert.equal(h.last().restart, true);
      assert.ok(used.includes('Codex 일') && used.includes('C 명령'), `${acp}: 새 세션 묶음 전체`);
      assert.ok(!used.includes('A 일') && !used.includes('B 일'), `${acp}: 이미 넘긴 것은 작업 기억·저장소로(다시 넘기지 않음)`);
      // 이어 쓸 수 있게 되면(다른 Mac·새 버전) 표시를 지우고 다시 다른 플랫폼 일만 셈
      h.restart = () => false;
      await h.chat('이어 씀');
      assert.equal(h.workspaces.session(1, acp).noResume, undefined);
      h.workspaces.journal(1, { kind: 'turn', platform: acp, request: 'D 명령', foreign: '', summary: '', files: [] });
      await h.orch.wsSetPlatform(1, 'codex');
      await h.chat('Codex 둘째');
      assert.equal((await h.orch.wsSetPlatform(1, acp)).count, 1, `${acp}: 이어 쓰는 세션은 다른 플랫폼 일만`);
    } finally { h.done(); }
  }
});

test('[새 대화로 시작]은 넘긴 지점을 일지 끝으로(깨끗하게 시작), 비었거나 모르는 ws.platform 은 봇 플랫폼으로 읽고 처음 쓸 때 채움', async () => {
  const h = harness({ ai: 'kiro' });
  try {
    await h.orch.openWorkspace(1);
    await h.chat('A 일');
    await h.orch.wsSetPlatform(1, 'codex');
    await h.chat('Codex 일');
    await h.orch.wsSetPlatform(1, 'kiro');
    h.orch.newSession(1, 'kiro');
    assert.equal(h.workspaces.session(1, 'kiro').lastSeq, h.journal().at(-1).seq);
    await h.chat('새로');
    assert.ok(!h.last().used.includes(BLOCK), '새 대화는 넘기지 않음(작업 기억은 그대로)');
    // 옛 레코드: platform 이 비었거나 모르는 값
    for (const bad of ['', 'llm', 'Mystery']) {
      h.workspaces.save(1, { platform: bad }, 'test');
      assert.equal(h.orch.workspaceAi(1), 'kiro', `${JSON.stringify(bad)}: 봇 플랫폼으로 읽음`);
      assert.equal(h.orch.workspaceInfo(1).platform, 'kiro');
    }
    await h.chat('채움');
    assert.equal(h.workspaces.get(1).platform, 'kiro', '처음 쓰는 차례가 채움');
  } finally { h.done(); }
});

test('봇 플랫폼과 무관: 봇의 방 플랫폼이 바뀌어도(member.changed) 작업 공간 플랫폼·차례는 그대로, 작업 공간이 없는 방은 봇 방 플랫폼으로 처음 엶', async () => {
  const h = harness({ ai: 'kiro' });
  try {
    assert.equal(h.orch.workspaceAi(1), 'kiro', '작업 공간 없음: 봇 플랫폼');
    await h.orch.openWorkspace(1);
    await h.chat('처음');
    assert.equal(h.workspaces.get(1).platform, 'kiro', '처음 열 때 봇 방 플랫폼을 따름');
    await h.orch.wsSetPlatform(1, 'claude');
    await h.orch.onEvent(1, 'member.changed', { member: { userId: ME.id, name: ME.name, ai: 'codex' } });
    await until(() => h.orch.roomAi.get(1) === 'codex', '봇 플랫폼 바뀜');
    assert.equal(h.workspaces.get(1).platform, 'claude', '작업 공간 플랫폼 그대로');
    await h.chat('작업 공간 차례');
    assert.equal(h.last().p, 'claude', '작업 공간 차례는 작업 공간 플랫폼');
    assert.ok(!h.journal().some((x) => x.kind === 'switch' && x.to === 'codex'), '봇 변경은 전환이 아님');
    // 봇 기본/방 플랫폼이 쉬어도(none) 작업 공간 플랫폼은 남음
    await h.orch.onEvent(1, 'member.changed', { member: { userId: ME.id, name: ME.name, ai: 'kiro' } });
    await until(() => h.orch.roomAi.get(1) === 'kiro', '봇 플랫폼 다시 바뀜');
    assert.equal(h.orch.workspaceAi(1), 'claude');
  } finally { h.done(); }
});

test('남의 글 항목이 든 묶음: 모든 권한 건너뛰기면 흐름 작업과 같은 확인 카드(모든 CHAT_PLATFORM_IDS). [취소]면 실행·넘긴 지점 그대로, [실행]은 Claude 를 한 번 실행으로', async () => {
  for (const to of CHAT_PLATFORM_IDS) {
    const [key, wide] = WIDE_MODE[to];
    let reply = 'deny';
    const from = to === 'kiro' ? 'codex' : 'kiro';
    const h = harness({ ai: from, aiOptions: { [to]: { [key]: wide } }, answer: async () => reply });
    try {
      await h.orch.openWorkspace(1);
      await h.chat('내 일');
      // 다른 사람의 글이 든 차례(흐름 작업 등)가 일지에 있음
      h.workspaces.journal(1, { kind: 'turn', platform: from, request: '「동료가 맡긴 일」', title: '「동료가 맡긴 일」', foreign: 'members', summary: '고쳤어요', files: ['x.js'] });
      await h.orch.wsSetPlatform(1, to);
      const seq0 = h.workspaces.session(1, to).lastSeq || 0;
      const calls0 = h.calls.length;
      await h.chat('이어서 해 줘');
      assert.ok(h.log().at(-1).type === 'error' && h.log().at(-1).text.includes(SWITCH_TEXT.cardCancelled), `${to}: [취소]면 실행하지 않았다고 알림`);
      assert.equal(h.cards.length, 1, `${to}: 카드 한 번`);
      assert.deepEqual([h.cards[0].flow.title, h.cards[0].flow.platform, h.cards[0].flow.foreign], [SWITCH_TEXT.cardTitle, to, 'members']);
      assert.equal(h.calls.length, calls0, `${to}: 실행하지 않음`);
      assert.equal(h.workspaces.session(1, to).lastSeq || 0, seq0, `${to}: 넘긴 지점 그대로`);
      reply = 'once';
      await h.chat('이어서 해 줘');
      assert.equal(h.cards.length, 2, `${to}: 다시 물음`);
      const c = h.last();
      assert.ok(c.used.includes('동료가 맡긴 일'), `${to}: 넘김`);
      if (c.kind === 'claude') assert.equal(c.work, true, 'Claude: 흐름 작업처럼 한 번 실행(보호 목록 훅)');
      await h.chat('그다음');
      assert.equal(h.cards.length, 2, `${to}: 본 뒤에는 묻지 않음`);
    } finally { h.done(); }
  }
});

test('매번 묻기면 남의 글 묶음도 카드 없이 그 방식대로 · 남의 글이 없는 묶음은 카드 없음', async () => {
  const h = harness({ ai: 'kiro', aiOptions: { claude: { permission: '' } } });
  try {
    await h.orch.openWorkspace(1);
    await h.chat('내 일');
    h.workspaces.journal(1, { kind: 'turn', platform: 'kiro', request: '남의 일', foreign: 'external', summary: '', files: [] });
    await h.orch.wsSetPlatform(1, 'claude');
    await h.chat('이어서');
    assert.equal(h.cards.length, 0);
    assert.ok(h.last().used.includes('남의 일'));
  } finally { h.done(); }
});

test('작업 공간 정보·화면: workspaceInfo 에 플랫폼 목록과 바꿀 수 없는 까닭, 전환하면 Mac 화면·폰이 다시 읽게 알림', async () => {
  const h = harness({ ai: 'kiro' });
  try {
    await h.orch.openWorkspace(1);
    const events = [];
    for (const ev of ['workspace', 'session', 'local', 'log']) h.orch.on(ev, (roomId) => events.push([ev, roomId]));
    const info = h.orch.workspaceInfo(1);
    assert.equal(info.platform, 'kiro');
    assert.deepEqual(info.platforms.map((p) => p.id), CHAT_PLATFORM_IDS, '연결한 대화용 플랫폼 모두(이름으로 가르지 않음)');
    assert.ok(info.platforms.every((p) => p.ok && p.name));
    assert.equal(info.switchBusy, '');
    await h.orch.wsSetPlatform(1, 'gemini');
    for (const ev of ['workspace', 'session', 'local', 'log']) assert.ok(events.some(([e, id]) => e === ev && id === 1), ev);
    assert.equal(h.orch.workspaceInfo(1).platform, 'gemini');
    assert.ok(ACP_PLATFORM_IDS.includes('gemini'));
  } finally { h.done(); }
});

// ---------- 멈춘 뒤 보류된 말만 남은 때(정함 171): 일하는 중이 아니라 막지 않고, [보내기]를 누르면 바뀐 플랫폼으로 가요
/** 도는 일 뒤에 줄 선 말들(say: 보내는 함수들)을 남긴 채 멈춰 모두 보류로 */
async function heldWork(h, ...say) {
  let cut;
  h.hold = new Promise((_, no) => { cut = () => no(Object.assign(new Error('aborted'), { name: 'AbortError' })); });
  const turn = h.orch.chat(1, '오래 걸리는 일').catch(() => {});
  await until(() => h.calls.length === 1, '차례가 돎');
  for (const one of say) one().catch(() => {});
  await until(() => h.orch.live.queue(1).length === say.length, '줄에 섬');
  h.orch.cancel(1);
  cut();
  await turn;
  h.hold = null;
  assert.equal(h.orch.live.queue(1).every((x) => x.held), true);
  return h.orch.live.queue(1).map((x) => x.id);
}
const phoneSays = (provider, seen = []) => ({ provider, roomId: 1, verify: async () => { seen.push(provider); } });

for (const by of ['Mac', '폰']) {
  test(`보류된 말만 있으면 플랫폼을 바꿀 수 있고, ${by}에서 [보내기]를 누르면 바뀐 플랫폼으로 붙인 파일과 함께 한 번 감`, async () => {
    const h = harness({ ai: 'claude' });
    try {
      await h.orch.openWorkspace(1);
      const seen = [];
      const attach = { dir: h.base, batch: 'b1', saved: [{ name: '화면.png', file: '화면.png', size: 3, mime: 'image/png', image: true, path: join(h.base, '화면.png') }] };
      const [first, second] = await heldWork(h,
        () => withRemoteConsent(phoneSays('claude', seen), () => h.orch.chat(1, '폰에서 보낸 말', attach)), // 처음 동의는 앞 플랫폼에 묶여 있어요
        () => h.chat('Mac 에서 보낸 말'));
      const info = h.orch.workspaceInfo(1);
      assert.deepEqual([info.switchBusy, info.busy, h.orch.switchBusyReason(1)], ['', '', '']);
      assert.equal((await h.orch.wsSetPlatform(1, 'codex')).changed, true);
      assert.deepEqual(h.orch.live.queue(1).map((x) => [x.text, x.held]), [['폰에서 보낸 말', true], ['Mac 에서 보낸 말', true]], '보류된 줄은 그대로');
      const phone = remoteSteerDeps({ orchestrator: h.orch, roomNo: (v) => v, soloNo: (v) => v, needUser() {}, body: (x) => x });
      const send = (id) => (by === 'Mac' ? h.orch.queueAction(1, id, 'send') : withRemoteConsent(phoneSays('codex', seen), () => phone.queueSend(1, id)));
      await send(first);
      await until(() => h.calls.length === 2, '보낸 말이 감');
      await until(() => !h.orch.running.has(1));
      assert.deepEqual([h.calls[1].p, h.calls[1].used.includes('폰에서 보낸 말'), h.calls[1].used.includes('화면.png')], ['codex', true, true]);
      assert.deepEqual(seen.includes('codex'), by === '폰', '폰에서 누르면 지금 플랫폼의 동의를 봄');
      assert.equal(h.log().some((e) => e.type === 'error' && !e.stopped), false);
      // 일하는 중에 [보내기]를 누른 말은 바뀐 플랫폼에 [지금 보내기]도 할 수 있어요
      let release;
      h.hold = new Promise((r) => { release = r; });
      const turn = h.chat('새 일');
      await until(() => h.calls.length === 3);
      await send(second);
      assert.deepEqual(h.orch.live.queue(1).map((x) => [x.held, x.steerAi]), [[false, 'codex']]);
      assert.equal(h.orch.switchBusyReason(1), SWITCH_TEXT.busy, '차례를 기다리는 말이 있으면 막음');
      h.hold = null; release(); await turn;
      await until(() => h.calls.length === 4 && !h.orch.running.has(1));
      assert.deepEqual([h.calls[3].p, h.calls[3].used.includes('Mac 에서 보낸 말'), h.orch.live.queue(1)], ['codex', true, []]);
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(h.calls.length, 4, '한 번씩만');
    } finally { h.done(); }
  });
}

test('보류된 말만 있으면 새로 시작하기도 되고 그 말은 새 작업으로 감. 가린 답은 플랫폼을 바꾼 뒤 [보내기]를 눌러도 보내지 않음', async () => {
  const h = harness({ ai: 'codex' });
  try {
    await h.orch.openWorkspace(1);
    await h.chat('첫 일');
    const n = h.calls.length;
    h.calls.length = 0;
    const [id, masked] = await heldWork(h, () => h.chat('보류된 말'), () => h.orch.chat(1, '토큰은? 비밀값', null, null, [], '', null, '', null, '', null, '토큰은? 가림', { questions: [], again() {} }));
    assert.equal(n, 1);
    assert.equal(h.orch.sessionBusyReason(1), '');
    assert.equal(await h.orch.startNewSession(1, 'codex'), true);
    h.orch.queueAction(1, id, 'send');
    await until(() => h.calls.length === 2 && !h.orch.running.has(1));
    assert.deepEqual([h.calls[1].sid0, h.calls[1].used.includes('보류된 말')], ['', true]);
    await h.orch.wsSetPlatform(1, 'claude');
    h.orch.queueAction(1, masked, 'send');
    await until(() => h.orch.live.queue(1).length === 0 && !h.orch.running.has(1));
    assert.equal(h.calls.some((c) => c.used.includes('비밀값')), false);
    assert.doesNotMatch(JSON.stringify(h.log()), /비밀값/);
  } finally { h.done(); }
});

test('보류된 말만 있으면 작업 공간을 닫을 수 있고, 그 말은 입력칸으로 돌아감(저절로 가지 않음)', async () => {
  const h = harness({ ai: 'claude' });
  try {
    const keep = h.orch.queueKeep = new QueueKeep({ dir: () => h.base, seal: (b) => b, open: (b) => b });
    keep.load();
    let told = 0;
    h.orch.on('queueKept', () => { told += 1; });
    await h.orch.openWorkspace(1);
    await heldWork(h, () => h.chat('보류된 말'), () => h.chat('또 보류된 말'));
    assert.equal((await h.orch.closeWorkspace(1, { confirm: async () => false })).closed, false);
    assert.deepEqual([h.orch.live.queue(1).length, keep.take()], [2, []], '닫지 않으면 줄에 그대로');
    assert.equal((await h.orch.closeWorkspace(1, { confirm: async () => true })).closed, true);
    assert.deepEqual([h.orch.live.queue(1), keep.take().map((x) => [x.scope, x.text]), told], [[], [[1, '보류된 말'], [1, '또 보류된 말']], 1]);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(h.calls.length, 1);
  } finally { h.done(); }
});

test('기다리던 말이 동의를 거둬 보류로 바뀌면, 바쁘다고 본 화면·폰에 풀렸다고 알림', async () => {
  const h = harness({ ai: 'claude' });
  try {
    await h.orch.openWorkspace(1);
    let release;
    h.hold = new Promise((r) => { release = r; });
    const turn = h.chat('오래 걸리는 일');
    await until(() => h.calls.length === 1);
    h.chat('기다리는 말').catch(() => {});
    await until(() => h.orch.live.queue(1).length === 1);
    h.orch.consentOff = async () => { shown = h.orch.workspaceInfo(1).switchBusy; return [{ scope: 'workspace' }]; };
    let shown = '', now = null;
    h.orch.on('workspace', () => { now = h.orch.workspaceInfo(1).switchBusy; });
    h.hold = null; release(); await turn;
    await until(() => h.orch.live.queue(1)[0]?.held);
    assert.deepEqual([shown, now], [SWITCH_TEXT.busy, '']);
  } finally { h.done(); }
});

// ---------- 4단계 1차 검토 뒤 고친 것(K1·K2·K6·K7)

test('K1(검토 U1): 4단계 전 레코드(lastSeq 없음·남의 글 표시 없는 옛 항목)·같은 플랫폼·모든 권한 건너뛰기면 넘길 것이 없어 카드 없이 실행, Claude 는 열어 둔 세션 그대로', async () => {
  for (const ai of ['kiro', 'claude', 'codex']) {
    const [key, wide] = WIDE_MODE[ai];
    const h = harness({ ai, aiOptions: { [ai]: { [key]: wide } }, answer: async () => 'once' });
    try {
      await h.orch.openWorkspace(1);
      await h.chat('첫 일');
      // 4단계 전처럼: 세션 칸에 lastSeq 가 없고 일지 항목에 foreign 칸이 없음
      h.workspaces.setSession(1, ai, { lastSeq: undefined });
      h.workspaces.memJournal.set(1, h.workspaces.readJournal(1).map(({ foreign, ...rest }) => rest));
      assert.equal(h.workspaces.session(1, ai).lastSeq, undefined);
      assert.ok(h.workspaces.session(1, ai).id, `${ai}: 세션은 있음`);
      assert.equal(h.orch.workspaceDeltaKind(1, ai), '', `${ai}: 그 플랫폼의 마지막 차례까지 본 것으로 읽어 넘길 것 없음`);
      const calls = h.calls.length;
      await h.chat('둘째 일');
      assert.equal(h.cards.length, 0, `${ai}: 확인 카드 0번`);
      assert.equal(h.calls.length, calls + 1, `${ai}: 실행됨`);
      assert.ok(!h.last().used.includes(BLOCK), `${ai}: 넘길 것 없음`);
      if (ai === 'claude') assert.notEqual(h.last().work, true, 'Claude: 한 번 실행이 아니라 열어 둔 세션 그대로');
      assert.equal(h.log().at(-1).type, 'ai');
    } finally { h.done(); }
  }
});

test('K1: 4단계 전 세션에 다른 플랫폼의 옛 항목이 그 뒤에 있으면 그것은 넘기고(표시가 없으니 남의 글로 봐 카드), 구분 줄의 수도 같은 넘긴 지점으로 셈', async () => {
  const h = harness({ ai: 'kiro', aiOptions: { kiro: { approval: 'bypassPermissions' } }, answer: async () => 'once' });
  try {
    await h.orch.openWorkspace(1);
    await h.chat('Kiro 일');
    h.workspaces.setSession(1, 'kiro', { lastSeq: undefined });
    h.workspaces.memJournal.set(1, [...h.workspaces.readJournal(1).map(({ foreign, ...rest }) => rest), { seq: 99, at: new Date().toISOString(), kind: 'turn', platform: 'codex', request: '옛 Codex 일', summary: '옛 답', files: [] }]);
    assert.equal(h.orch.workspaceDelta(1, 'kiro').lastSeq, h.journal().find((e) => e.kind === 'turn' && e.platform === 'kiro').seq);
    assert.equal(h.orch.workspaceDeltaKind(1, 'kiro'), 'members', '표시 없는 옛 항목은 남의 글(닫힌 쪽)');
    await h.chat('이어서');
    assert.equal(h.cards.length, 1, '진짜로 넘길 옛 항목이 있을 때만 카드');
    assert.ok(h.last().used.includes('옛 Codex 일') && !h.last().used.includes('Kiro 일'));
    // 구분 줄: 4단계 전 Codex 세션(lastSeq 없음)도 같은 함수로 셈
    h.workspaces.setSession(1, 'codex', { id: 'codex-old' });
    const r = await h.orch.wsSetPlatform(1, 'codex');
    assert.equal(r.count, h.journal().filter((e) => e.kind === 'turn' && e.platform === 'kiro' && e.seq > 99).length, 'Codex 의 마지막 차례(99) 뒤의 Kiro 일만');
  } finally { h.done(); }
});

test('K2(검토 U2): 일지가 비거나 새로 시작돼 넘긴 지점이 일지 끝보다 크면 다른 일지의 값이라 0 으로 봐서 넘길 일이 사라지지 않아요', async () => {
  const h = harness({ ai: 'kiro' });
  try {
    await h.orch.openWorkspace(1);
    for (const t of ['a', 'b', 'c']) await h.chat(t);
    await h.orch.wsSetPlatform(1, 'codex');
    await h.chat('codex 1');
    await h.orch.wsSetPlatform(1, 'kiro');
    await h.chat('kiro back');
    const big = h.workspaces.session(1, 'kiro').lastSeq;
    assert.ok(big >= 6);
    h.workspaces.memJournal.set(1, []); // 일지를 잃음(열쇠 문제 등): 번호가 처음부터
    await h.orch.wsSetPlatform(1, 'codex');
    await h.chat('codex after reset');
    const r = await h.orch.wsSetPlatform(1, 'kiro');
    assert.equal(r.count, 1, '구분 줄: 새 일지의 Codex 일 하나');
    await h.chat('kiro again');
    assert.ok(h.last().used.includes('codex after reset'), 'Kiro 에 넘김');
    assert.ok(h.workspaces.session(1, 'kiro').lastSeq <= h.journal().at(-1).seq, '성공하면 새 일지의 번호로 다시 맞춤');
  } finally { h.done(); }
});

test('K6: 봇이 쉬어도(none) 작업 공간 플랫폼이 있으면 내 채팅은 작업 공간 플랫폼으로 돌아요(G6, 열린 결정을 닫음)', async () => {
  const h = harness({ ai: 'kiro' });
  try {
    // 새 에이전트 규칙을 아는 서버(/api/me features.agentFlag). 옛 서버는 봇이 꺼지면 예전처럼 에이전트도 쉬어요(아래 시험).
    h.orch.setUser({ ...ME, features: { agentFlag: true } });
    await h.orch.openWorkspace(1);
    await h.orch.wsSetPlatform(1, 'claude');
    h.server.member(ME.id).ai = 'none';
    h.orch.roomAi.delete(1);
    const calls = h.calls.length;
    await h.chat('봇이 쉬는데 보냄');
    assert.equal(h.calls.length, calls + 1, '실행함');
    assert.equal(h.calls.at(-1).p, 'claude', '작업 공간 플랫폼');
    assert.equal(h.log().at(-1).type, 'ai');
    assert.equal(h.workspaces.get(1).platform, 'claude', '작업 공간 플랫폼은 그대로');
  } finally { h.done(); }
});

test('K6 옛 서버: 봇이 쉬면(none) 작업 공간 플랫폼이 있어도 예전처럼 채팅이 돌지 않아요(옛 서버는 봇 없는 참여를 몰라요)', async () => {
  const h = harness({ ai: 'kiro' });
  try {
    await h.orch.openWorkspace(1);
    await h.orch.wsSetPlatform(1, 'claude');
    h.server.member(ME.id).ai = 'none';
    h.orch.roomAi.delete(1);
    const calls = h.calls.length;
    await h.chat('봇이 쉬는데 보냄').catch(() => {});
    assert.equal(h.calls.length, calls, '실행하지 않음');
  } finally { h.done(); }
});

test('K7: 되돌리기에서 앞 플랫폼 진입 파일 다시 만들기도 실패하면 경고 기록을 남기고, 레코드는 앞 플랫폼 그대로', async () => {
  const h = harness({ ai: 'kiro' });
  try {
    await h.orch.openWorkspace(1);
    await h.chat('하나');
    h.orch.workspaceMemory.prepare = async () => { throw new Error('디스크가 가득 찼어요'); };
    await assert.rejects(h.orch.wsSetPlatform(1, 'codex'), (e) => e.code === 'switch_failed');
    assert.equal(h.workspaces.get(1).platform, 'kiro');
    assert.match(appLog.recent(8000), /작업 공간 플랫폼을 되돌리며 앞 플랫폼의 진입 파일을 다시 만들지 못했어요 \(대화 1 · kiro\)/);
  } finally { h.done(); }
});

test('K4: 작업 공간 세션을 쓰는 메인 길(터미널에서 이어 열기·셸 명령·곁 질문)은 작업 공간 플랫폼으로, 봇이 쉬면 그대로 거절', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /if \(mode === 'resume'\) \{\n\s+ai = orchestrator\.workspaceAi\(rid, snap\.me\.ai\);/);
  assert.match(main, /const why = orchestrator\.notReadyWhy\(roomId, orchestrator\.workspaceAi\(roomId\)\);\n\s+if \(why\) throw localError\(t\('main\.app\.workAreaCantUsed', why\)\);/);
  assert.equal((main.match(/const ai = orchestrator\.workspaceAi\(roomId, bot\);/g) || []).length, 2, '셸 명령·곁 질문');
  assert.equal((main.match(/if \(!bot \|\| bot === 'none'\) throw localError\(t\('main\.app\.botRestingHere', \{ where: thisRoom\(snap\?\.room, '에서는', t\), kind: roomKind\(snap\?\.room\) \}\)\);/g) || []).length, 2);
});

test('K9: 칩·구분 줄·고르기 줄·확인 카드에 보이는 이름은 고르기 줄(봇 플랫폼 고르기)의 이름 하나', async () => {
  const { aiLabelOf } = await import('../src/lib/format.js');
  const h = harness({ ai: 'kiro' });
  try {
    await h.orch.openWorkspace(1);
    for (const p of h.orch.workspacePlatforms(1)) assert.equal(p.name, aiLabelOf(p.id), `${p.id}: 목록 이름`);
    const r = await h.orch.wsSetPlatform(1, 'claude');
    assert.equal(h.log().at(-1).text, switchLine({ name: aiLabelOf('claude'), count: r.count }));
    assert.match(h.log().at(-1).text, /^Claude Code로 바꿨어요/);
    for (const id of CHAT_PLATFORM_IDS) assert.equal(shortAiName(id), aiLabelOf(id), `${id}: 메인의 이름과 화면 고르기 줄의 이름이 같음`);
  } finally { h.done(); }
  const src = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  // Mac: 작업 공간 입력칸의 플랫폼 칩(AiMeter)과 고르기 줄(PlatformRows)이 같은 이름(aiLabelOf, ACP 는 platformName 이 같은 값)
  assert.match(src('src/components/AiChat.jsx'), /const agentName = acp \? platformName\(ai\) : aiLabelOf\(ai\);/);
  assert.match(src('src/components/PlatformRows.jsx'), /id: k, label: aiLabelOf\(k\),/);
  for (const id of ACP_PLATFORM_IDS) assert.equal(platformName(id), aiLabelOf(id), id);
  assert.match(src('../mobile/src/ui/WorkspaceScreen.jsx'), /const platformName = \(id\) => shortAiName\(id\)/);
  assert.match(src('../mobile/src/ui/Approvals.jsx'), /aiLabelOf\(a\.flow\?\.platform \|\| a\.ai\)/, '폰 확인 카드');
  assert.match(src('src/dialogs/ApprovalDialog.jsx'), /aiLabelOf\(req\.flow\?\.platform \|\| req\.ai\)/, 'Mac 확인 카드');
});

test('K8: 채팅방 봇 플랫폼은 채널 입력칸의 "내 봇 · 이름" 칩에서, 작업 공간은 작업 공간 입력칸의 칩에서(둘이 한 칸에 섞이지 않게)', () => {
  const panel = readKoSource(new URL('../src/components/WorkspacePanel.jsx', import.meta.url), 'utf8');
  const chip = readKoSource(new URL('../src/components/BotChip.jsx', import.meta.url), 'utf8');
  const room = readFileSync(new URL('../src/components/Room.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(panel, /<BotChip|봇 · \{name\}/, '작업 공간 패널에 봇 칩 없음');
  // 작업 공간 머리줄에는 폴더 칩만, 플랫폼은 입력칸 칩의 왼쪽 칸(wsSetPlatform)
  assert.match(panel, /<WorkspaceHead ws=\{ws\} dm=\{!!room\.dm\}/);
  assert.doesNotMatch(panel, /PlatformChip|pick=\{/);
  assert.match(panel, /platform=\{workspacePlatform\(\{/);
  assert.match(chip, /label: usesAi \? '내 봇 · \{name\}' : '봇 사용 안 함',/);
  // 채널 머리글에는 내 봇 칩이 없고(2026-12-15), 입력칸 아래 줄에 놓여요
  assert.doesNotMatch(room, /renderBotChip\(fit|bot-head-chip/);
  assert.match(room, /botChip=\{renderBotChip \? renderBotChip\(\) : null\}/);
  assert.match(readFileSync(new URL('../src/components/Composer.jsx', import.meta.url), 'utf8'), /\{!threadMode && botChip\}/);
});

test('N1(재검토 U3): 일지가 비워진 뒤 옛 lastSeq 보다 길게 쌓여도 새 일지의 앞쪽 일을 빼먹지 않음(일지 번호표가 달라 옛 넘긴 지점을 0 으로 봄)', async () => {
  const h = harness({ ai: 'kiro' });
  try {
    await h.orch.openWorkspace(1);
    for (const t of ['a', 'b']) await h.chat(t);
    const old = h.workspaces.session(1, 'kiro');
    assert.ok(old.lastSeq >= 2 && old.lastJid, '넘긴 지점과 그 일지의 번호표');
    h.workspaces.memJournal.set(1, []); // 일지를 잃음
    await h.orch.wsSetPlatform(1, 'codex');
    for (let i = 0; i < 4; i += 1) await h.chat(`codex ${i}`);
    const now = h.journal();
    assert.ok(now.at(-1).seq > old.lastSeq, '새 일지가 옛 넘긴 지점보다 길어짐');
    assert.ok(now.every((e) => e.jid === now[0].jid) && now[0].jid !== old.lastJid, '새 일지는 새 번호표 하나');
    const r = await h.orch.wsSetPlatform(1, 'kiro');
    assert.equal(r.count, 4, '구분 줄: Codex 일 넷');
    await h.chat('kiro again');
    const used = h.last().used;
    assert.deepEqual([0, 1, 2, 3].map((i) => used.includes(`codex ${i}`)), [true, true, true, true], '앞쪽 일도 모두 넘김');
    assert.equal(h.workspaces.session(1, 'kiro').lastJid, now[0].jid, '성공하면 새 번호표로 다시 맞춤');
  } finally { h.done(); }
});

test('P1: 차례가 도는 사이에 일지가 새로 시작되면 넘긴 지점을 올리지 않고, 다음 차례에 새 일지의 일을 모두 넘김', async () => {
  const h = harness({ ai: 'kiro' });
  try {
    await h.orch.openWorkspace(1);
    await h.chat('a');
    const before = { ...h.workspaces.session(1, 'kiro') };
    let release;
    h.hold = new Promise((r) => { release = r; });
    const turn = h.chat('도는 중');
    await until(() => h.calls.length === 2, '차례가 돎');
    h.workspaces.memJournal.set(1, []); // 일지를 잃고 새로 시작
    h.workspaces.journal(1, { kind: 'turn', platform: 'codex', request: '새 일지의 Codex 일', summary: '했어요', files: [] });
    h.hold = null;
    release();
    await turn;
    const after = h.workspaces.session(1, 'kiro');
    assert.deepEqual([after.lastSeq, after.lastJid], [before.lastSeq, before.lastJid], '넘긴 지점 그대로');
    assert.notEqual(h.journal()[0].jid, before.lastJid, '새 일지는 새 번호표');
    await h.chat('다음');
    assert.ok(h.last().used.includes('새 일지의 Codex 일'), '새 일지의 일을 넘김');
    assert.equal(h.workspaces.session(1, 'kiro').lastJid, h.journal()[0].jid, '성공하면 새 일지 번호표로');
  } finally { h.done(); }
});

for (const ai of ['claude', 'codex', 'kiro']) test(`${ai}: 긴 판정은 재개 실패 시 현재 권한으로 다시 읽고 같은 세션의 흐름 작업 뒤에는 반복하지 않는다`, async () => {
  const h = harness({ ai });
  try {
    const row = { requestId: 11, roomId: 1, title: '검토', outcome: 'approve', replyTruncated: true };
    h.server.decisions.push(row);
    let reads = 0;
    const api = h.orch.conn.api.bind(h.orch.conn);
    h.orch.conn.api = async (method, path, ...rest) => {
      if (path !== '/api/rooms/1/decisions/export?requestId=11') return api(method, path, ...rest);
      reads++;
      return { decisions: [{ ...row, question: { id: 2 }, answer: { roomId: 1, kind: 'chat', body: '원문-' + reads } }] };
    };
    await h.orch.openWorkspace(1);
    await h.chat('첫 질문');
    assert.match(h.last().used, /원문-1/);
    if (ai === 'claude') {
      await h.orch.runAi(1, '흐름 작업', { mode: 'chat', work: true, gated: true });
      assert.doesNotMatch(h.last().used, /원문-/);
    }
    await h.chat('이어서');
    assert.equal(reads, 1);
    assert.doesNotMatch(h.last().used, /원문-/);
    h.restart = () => true;
    await h.chat('복구');
    assert.match(h.last().used, /원문-2/);
    assert.doesNotMatch(h.last().used, /원문-1/);
    h.restart = () => false;
    await h.chat('복구 뒤');
    assert.equal(reads, 2);
    assert.doesNotMatch(h.last().used, /원문-/);
    if (ai === 'claude') {
      const run = h.orch.runners.claude;
      h.orch.runners.claude = async args => ({ ...await run(args), sessionId: 'unexpected-session' });
      await h.chat('세션 번호 변경');
      assert.equal(reads, 2);
      await h.chat('새 번호로 이어서');
      assert.match(h.last().used, /원문-3/);
    }
  } finally { h.done(); }
});

test('작업 기억 [파일 보기]: 도는 차례가 진입 파일에만 적은 줄이 있으면 그 파일을 보여 주고, 앱이 원본에 합쳐도 본 것은 본 것으로 남아요', async () => {
  for (const [ai, other] of [['kiro', 'claude'], ['claude', 'codex'], ['codex', 'kiro']]) {
    const h = harness({ ai });
    const info = () => h.orch.workspaceInfo(1), work = () => h.orch.memoryFile(1);
    const press = () => h.orch.confirmMemory(1, info().memoryMark).memoryTaint;
    const turn = async (during) => {
      let free; h.hold = new Promise((r) => { free = r; });
      const n = h.calls.length, run = h.chat('적기');
      try { await until(() => h.calls.length > n); during(); } finally { h.hold = null; free(); }
      await run;
    };
    try {
      await h.orch.openWorkspace(1);
      await h.chat('첫 일');
      const entry = entryPath(h, ai);
      assert.ok(entry, ai);
      let shown = '';
      await turn(() => { appendFileSync(entry, '\n- 본 줄\n'); h.orch.taintMemory(1); shown = h.orch.openMemory(1); });
      assert.deepEqual([shown, readFileSync(work(), 'utf8').includes('본 줄'), info().memoryTaint], [entry, true, 'members'], ai);
      assert.equal(press(), undefined, `${ai}: 합쳐졌을 뿐이면 본 것`);
      await turn(() => { appendFileSync(entry, '\n- 둘째\n'); h.orch.taintMemory(1); h.orch.openMemory(1); appendFileSync(entry, '\n- 못 본 줄\n'); });
      assert.deepEqual([press(), info().memoryAgain], ['members', true], `${ai}: 연 뒤에 적은 줄`);
      assert.equal(h.orch.openMemory(1), work(), `${ai}: 합쳐진 뒤에는 원본`);
      // 다음 차례가 진입 파일을 다시 만들거나 플랫폼을 바꿔도, 글이 그대로면 본 것이에요
      await h.chat('다음 일');
      await h.orch.wsSetPlatform(1, other);
      await h.chat('바꾼 뒤');
      assert.deepEqual([info().memoryAgain, press()], [undefined, undefined], `${ai} → ${other}`);
    } finally { h.done(); }
  }
});

test('작업 기억 [파일 보기]: 연 파일에 기억이 다 들어 있지 않으면 [확인]으로 지워지지 않고, 합쳐진 뒤 원본을 보면 지워져요', async () => {
  for (const ai of ['kiro', 'claude', 'codex']) for (const long of [false, true]) { // 원본과 진입 파일에 따로 적음 · 기억이 길어 진입 파일에는 앞부분만 있음
    const h = harness({ ai }), at = `${ai} ${long ? '긴 기억' : '둘 다 바뀜'}`;
    const work = () => h.orch.memoryFile(1), press = () => h.orch.confirmMemory(1, h.orch.workspaceInfo(1).memoryMark).memoryTaint;
    try {
      await h.orch.openWorkspace(1);
      if (long) writeFileSync(work(), `# 기억\n${'- 보통 줄이에요\n'.repeat(5000)}- 원본에만 있는 줄\n`);
      await h.chat('첫 일');
      const entry = entryPath(h, ai);
      let shown = '', text = '', pressed = '', again = [];
      let free; h.hold = new Promise((r) => { free = r; });
      const n = h.calls.length, run = h.chat('적기');
      try {
        await until(() => h.calls.length > n);
        if (!long) appendFileSync(work(), '\n- 원본에만 있는 줄\n');
        appendFileSync(entry, '\n- 진입 파일 줄\n');
        h.orch.taintMemory(1); shown = h.orch.openMemory(1); text = readFileSync(shown, 'utf8'); pressed = press();
        again.push(h.orch.workspaceInfo(1).memoryAgain); // 바뀐 것이 없으니 바뀌었다고 하지 않아요
        h.orch.openMemory(1); appendFileSync(entry, '\n- 또 적은 줄\n'); press();
        again.push(h.orch.workspaceInfo(1).memoryAgain); h.orch.openMemory(1);
      } finally { h.hold = null; free(); }
      await run;
      assert.deepEqual([shown, text.includes('원본에만 있는 줄'), pressed, h.orch.workspaceInfo(1).memoryTaint], [entry, false, 'members', 'members'], at);
      press(); again.push(h.orch.workspaceInfo(1).memoryAgain); // 앱이 원본에 합치기만 함
      assert.deepEqual([h.orch.workspaceInfo(1).memoryTaint, again], ['members', [undefined, true, undefined]], at);
      assert.equal(h.orch.openMemory(1), work(), at);
      for (const line of ['원본에만 있는 줄', '진입 파일 줄']) assert.ok(readFileSync(work(), 'utf8').includes(line), `${at}: ${line}`);
      assert.equal(press(), undefined, at);
    } finally { h.done(); }
  }
});

test('작업 기억 [파일 보기]: 다음 차례 앞이나 플랫폼을 바꿀 때 git 을 기다리는 사이 또 적힌 줄은 본 것이 되지 않아요', async () => {
  for (const [ai, other] of [['kiro', ''], ['claude', ''], ['claude', 'codex'], ['codex', 'kiro']]) {
    const h = harness({ ai }), at = `${ai} ${other ? `→ ${other}` : '다음 차례'}`;
    try {
      await h.orch.openWorkspace(1);
      await h.chat('첫 일');
      const entry = entryPath(h, ai), memory = h.orch.workspaceMemory, decide = memory.decide.bind(memory);
      appendFileSync(entry, '\n- 본 줄\n'); h.orch.taintMemory(1);
      assert.equal(h.orch.openMemory(1), entry, at);
      let once = true;
      memory.decide = async (...x) => { const r = await decide(...x); if (once) { once = false; appendFileSync(entry, '\n- 못 본 줄\n'); } return r; };
      if (other) await h.orch.wsSetPlatform(1, other); else await h.chat('다음 일');
      const w = h.orch.confirmMemory(1, h.orch.workspaceInfo(1).memoryMark);
      assert.deepEqual([once, readFileSync(h.orch.memoryFile(1), 'utf8').includes('못 본 줄'), w.memoryTaint, w.memoryAgain], [false, true, 'members', true], at);
    } finally { h.done(); }
  }
});

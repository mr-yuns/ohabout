#!/usr/bin/env node
// 가짜 codex app-server: fileChange 하나를 알리고 파일을 고친 뒤 최종 답 "진짜 답" 으로 끝냅니다.
// 멈춤·실패를 흉내 내는 방식(FAKE_CODEX_MODE, 또는 띄울 때마다 FAKE_CODEX_MODE_FILE 의 내용을 읽음):
//   silent-init  initialize 에 답하지 않음 · silent-start thread/start 에 답하지 않음
//   slow-turn    턴이 1.5초 뒤에 끝남(앞 작업이 도는 동안 줄 서 있는 작업을 멈춰 보기)
//   late-start   첫 시작 응답은 FAKE_CODEX_START_RELEASE가 생길 때, 다음 턴의 완료는 후속 입력을 받을 때
//   edit-seq     FAKE_CODEX_EDITS([{ id, text, ask?: 'new'·'old', before? }])의 고침을 하나씩: 알리고 → (ask 면) 묻고 → 허락하면 a.txt 를 text 로, 아니면 declined. ask 가 없으면 묻지 않고 거절. before: 알리기 전에 사람이 고친 내용. ask 'review'(자동 검토)면 묻지 않고 검토 알림을 보내고 결과(review)대로 해요. during: 검토하는 동안 사람이 고친 내용(그때 plain: 사람이 고치지 않았다면 됐을 글, 알림의 diff 는 이것으로). late: 검토 알림을 쓴 뒤에 보냄(앱이 늦게 읽은 것과 같은 차례)
//   exit         띄우자마자 끝남(곧바로 쓰면 EPIPE) · fail-start thread/start 에서 stderr 에 까닭을 쓰고 끝남(종료 코드 3)
//   no-clear     thread/start 가 sessionStartSource 칸을 받지 않음(옛 판 흉내)
//   resume-fail  thread/resume 이 세션 없음이 아닌 다른 까닭으로 실패 · sticky 내려놓아도 이어 가기가 새 값을 받지 않음
//   lists-flaky  명령 목록(skills/list)을 처음 한 번만 읽지 못함 · lists-old 그 방법을 모르는 옛 판
//   late-child   보조 에이전트를 띄우고 상위 차례는 바로 끝남("띄움"). 자식은 그 뒤에 b.txt 를 써요. FAKE_CODEX_LATE({ ask: 묻고 씀, early: 상위 차례가 끝나기 전에 물음, hold: 멈출 때까지 끝나지 않음,
//                delay: 쓰기까지 ms, nested: 자식이 맡긴 자식이 물음, end: 상위 차례의 끝 상태, silent: 끝났다는 소식 없이 쉼, again: 다음 차례가 그 자식에게 일을 더 맡김, poke: 다음 차례가 이미 끝난 자식에게 새 알림 방식으로 일을 더 맡김,
//                deep: 자식은 바로 끝나고 자식이 맡긴 자식이 이어서 씀, stray: 부모를 모르는 대화가 물음,
//                shell: 자식이 백그라운드 명령을 띄움(차례를 멈춰도 목록에 남아 돌다가 shellMs 뒤 shell.txt 를 씀), shell2: 같은 것을 하나 더(78 'sleep 30'), shellBy: 'main'(본 대화가)·'deep'(맡긴 자식이) 띄움, dieMs: 띄우고 이만큼 뒤 app-server 가 갑자기 죽음, stubborn: 끝내라는 말에 이만큼 끝내지 못함 })
//                delay·early(상위 차례의 끝)·shellMs·dieMs·slowStart 에 숫자 대신 글을 주면, 그만큼 뒤가 아니라 시험이 그 이름의 신호를 보낸 때 해요(FAKE_CODEX_LOG 옆의 <이름> 파일). 느린 컴퓨터에서도 차례가 바뀌지 않아요
//   (FAKE_CODEX_TURN_MS: 보통 차례가 끝나기까지 ms, 없으면 200)
//   (FAKE_CODEX_FAIL_FILE: 요청마다 보는 JSON { 방법: 'error'(오류로 답함) · 'once'(한 번만, 숫자면 그 번만) · 'layer'(cwd 를 준 것만) · 'goal-<상태>'(그 앞에 다른 앱이 목표를 바꿈) · 'silent'(답하지 않음) · 'bare'(cwd 없는 것만 오류) })
//   net-open     thread/start 가 네트워크를 연 샌드박스로 엶(관리 설정 등으로 넘긴 값과 다르게 열린 것 흉내)
// 스레드와 이어 가기(실제 app-server 에서 잰 것을 흉내 냄):
//   - 시작할 때 정한 샌드박스·승인 방식을 스레드에 남깁니다(FAKE_CODEX_STATE 파일에 두면 새로 띄운 app-server 도 앎).
//   - 이어 가기(thread/resume): 없는 스레드는 "no rollout found for thread id …". 이 프로세스에 떠 있는 스레드는 넘긴 새 값을 무시하고
//     남은 값을 돌려주며, 떠 있지 않으면(새로 띄웠거나 thread/unsubscribe 뒤) 넘긴 값을 적용합니다. 넘긴 값이 없으면 남은 값 그대로.
//   - 내 설정 읽기(config/read)는 FAKE_CODEX_CONFIG(JSON)를 돌려줍니다. 남은 값이 없고 넘긴 것도 없으면 그 설정, 그것도 없으면 읽기 전용·on-request.
//   - 0.179·0.180 소스에서 확인한 것: 샌드박스를 넘기면 망·쓰기 폴더는 설정(sandbox_workspace_write)대로 다시 정하고, 자동 검토자와 더한 폴더
//     (--add-dir, 스레드의 roots → runtimeWorkspaceRoots)는 따로 넘기기 전까지 남아요. 새 작업은 폴더 신뢰(projects)로 열고(믿음·믿지 않음 모두 쓰기,
//     적지 않았으면 읽기 전용. 설정의 managed_network 는 회사가 관리하는 설정이 늘 여는 네트워크 흉내), config/read 에 cwd 를 주면 믿는 폴더(또는 그 저장소의 맨 위를 믿음)의 .codex/config.toml(이름 = "값" 줄)을 저장소 맨 위부터 작업 폴더까지 겹친 설정이에요.
//   - 진행 중인 목표(ext/goal continue_if_idle): 이어 열기의 답 바로 뒤, 차례가 끝난 뒤, 목표를 진행 중으로 바꾼 뒤에 쉬고 있으면 Codex 가 스스로 차례를 시작해요(상태 파일의 스레드에 goal 을 둔 시험만).
//     그 차례를 끊으면 0.180.0 은 곧 다음 차례를 시작하고, 0.130.0 은 목표를 멈춰요(FAKE_CODEX_GOAL: { ms 한 차례의 길이 · more 이루기 전에 더 도는 차례의 수 · old 0.130.0 처럼 ·
//     hold 읽기 전용이 아닌 차례는 끊을 때까지 끝나지 않음(이름을 주면 첫 차례만 그 신호에 끝남) · shell 첫 차례가 그 신호에 백그라운드 명령을 띄움 · miss 끊으라는 말이 닿기 바로 전에 그 차례가 스스로 끝남(앞에서부터 하나씩: gone 쉬는 중이라는 오류 · early 그 오류가 끝났다는 소식보다 먼저 · next 다음 차례가 이미 돈다는 오류 · done 받고 나서 끝까지 함) ·
//     race 범위 바꾸기가 닿기 바로 전에 다음 차례가 앞의 범위로 시작했고 그 소식은 답보다 늦음(그사이 앞 차례를 끊으라면: next 다른 차례가 돈다는 오류 · gone 쉬는 중이라는 오류 · done 받았다고 함) ·
//     deaf 내려놓은 스레드의 시작·끝 소식은 다시 이어 열 때까지 오지 않음(deaf 신호가 있을 때 한 번. end 내려놓은 뒤에 도는 차례가 끝남 · next 내려놓기 바로 전에 끝나고, 내려놓은 동안 다음 차례가 앞의 범위로 시작해 over 신호에 끝남) · status 쉴 때의 상태 }).
//     thread/settings/update(0.150.0 부터): 도는 차례는 그대로, 다음 차례부터 그 범위로.
const fs = require('fs'); const path = require('path'); const { codexDiff, turnDiffs } = require('./codexDiff.cjs');
let mode = process.env.FAKE_CODEX_MODE || '';
try { if (process.env.FAKE_CODEX_MODE_FILE) mode = fs.readFileSync(process.env.FAKE_CODEX_MODE_FILE, 'utf8').trim(); } catch {}
if (mode === 'exit') process.exit(0);
const rl = require('readline').createInterface({ input: process.stdin });
rl.on('close', () => process.exit(0));
const out = (o) => {
  if (!o.method || !deaf.has(o.params?.threadId)) process.stdout.write(JSON.stringify(o) + '\n');
  if (o.method === 'turn/completed') { turning.delete(o.params.threadId); setImmediate(goalNext, o.params.threadId); }
};
let cwd = process.env.FAKE_CWD;
const stateFile = process.env.FAKE_CODEX_STATE || '';
let config = {};
try { config = JSON.parse(process.env.FAKE_CODEX_CONFIG || '{}'); } catch {}
const load = () => { try { return stateFile ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : mem; } catch { return {}; } };
let mem = {};
let lists = 0;
const save = (st) => { mem = st; if (stateFile) { fs.writeFileSync(`${stateFile}.${process.pid}`, JSON.stringify(st)); fs.renameSync(`${stateFile}.${process.pid}`, stateFile); } }; // 시험이 쓰다 만 것을 읽지 않게 한 번에 바꿔요
const loaded = new Set();
let terminals = (() => { try { return JSON.parse(process.env.FAKE_CODEX_TERMINALS || '[]'); } catch { return []; } })();
let goal = null;
const turning = new Set(); // 차례가 도는 스레드
const goalless = new Set(); // 목표 기능을 끄고 연 스레드(config 의 features.goals: false)
const GOAL = JSON.parse(process.env.FAKE_CODEX_GOAL || '{}');
const goalTurn = new Map(); // 스레드 → 목표가 스스로 시작해 도는 차례
const goalScope = new Map(); // 목표의 차례 → 시작할 때의 샌드박스
const deaf = new Set(); // 내려놓아 소식을 보내지 않는 스레드(다시 이어 열 때까지, GOAL.deaf)
const goalPast = new Set(); // 목표의 차례가 끝났는데 끝났다는 알림은 아직 안 나간 스레드(miss early)
const interrupted = new Set();
const failed = new Map(); // FAKE_CODEX_FAIL_FILE 의 once·숫자로 실패한 요청 → 실패한 번
const LATE = JSON.parse(process.env.FAKE_CODEX_LATE || '{}');
const kids = new Map(); // late-child: 도는 자식 대화 → 끝내는 함수
let turnSeq = 0;
let completeAfterSteer = null;
let controlDone = null;
const at = (when, fn) => {
  if (typeof when === 'number') return setTimeout(fn, when);
  const t = setInterval(() => { if (!fs.existsSync(`${process.env.FAKE_CODEX_LOG}.${when}`)) return; clearInterval(t); fn(); }, 5);
  return t;
};
const log = (value) => { try { if (process.env.FAKE_CODEX_LOG) fs.appendFileSync(process.env.FAKE_CODEX_LOG, `${value}\n`); } catch {} };
const TYPE = { 'read-only': 'readOnly', 'workspace-write': 'workspaceWrite', 'danger-full-access': 'dangerFullAccess' };

// 그 샌드박스를 지금 설정대로 연 모습
function opens(sandbox) {
  const own = (sandbox === 'workspace-write' && config.sandbox_workspace_write) || {};
  return { type: TYPE[sandbox], writableRoots: own.writable_roots || [], networkAccess: own.network_access === true || config.managed_network === true, excludeTmpdirEnvVar: own.exclude_tmpdir_env_var === true, excludeSlashTmp: own.exclude_slash_tmp === true };
}
const linkOf = (dir) => { try { return /^gitdir: (.+)/.exec(fs.readFileSync(path.join(dir, '.git'), 'utf8'))?.[1]; } catch { return ''; } }; // 작업 트리의 .git 파일
/** 작업 폴더부터 저장소 맨 위(.git/HEAD 나 .git 파일이 있는 폴더)까지. 저장소가 아니면 작업 폴더만 */
function upTo() {
  for (let dir = cwd, all = []; ; dir = path.dirname(dir)) {
    all.push(dir);
    if (fs.existsSync(path.join(dir, '.git', 'HEAD')) || linkOf(dir)) return all;
    if (path.dirname(dir) === dir) return [cwd];
  }
}
/** 신뢰는 작업 폴더와 저장소 맨 위에서만 찾아요. 작업 트리면 본 저장소의 맨 위(git-utils/src/trust.rs) */
const mainOf = (top) => (linkOf(top) ? path.resolve(linkOf(top), '..', '..', '..') : top);
const trustOf = () => [cwd, mainOf(upTo().at(-1))].map((d) => config.projects?.[d]?.trust_level).find(Boolean);
/** 믿는 폴더의 설정까지 겹친 것 */
function folderConfig() {
  const lines = [];
  if (trustOf() === 'trusted') for (const dir of upTo().reverse()) try { lines.push(...fs.readFileSync(path.join(dir, '.codex', 'config.toml'), 'utf8').split('\n')); } catch {} // 가까운 폴더의 것이 이김
  return { ...config, ...Object.fromEntries(lines.map((l) => /^(\w+) = "(.*)"$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]])) };
}
/** 넘긴 것이 없을 때 새 작업이 열리는 방식 */
function fresh() {
  const c = folderConfig(), trust = trustOf();
  return c.sandbox_mode || !trust ? { sandbox: c.sandbox_mode === 'workspace-write' ? opens(c.sandbox_mode) : { type: TYPE[c.sandbox_mode] || 'readOnly', networkAccess: false }, profile: null } : { sandbox: opens('workspace-write'), profile: null };
}
// 넘긴 값으로 정한 샌드박스(넘긴 것이 없으면 null)
function asked(p = {}) {
  const c = p.config || {};
  if (p.sandbox) return { sandbox: opens(p.sandbox), profile: null };
  if (c.default_permissions === 'ohabout') {
    const write = c.permissions?.ohabout?.filesystem?.[':project_roots']?.['.'] === 'write';
    return { sandbox: write ? { type: 'workspaceWrite', writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: true, excludeSlashTmp: true } : { type: 'readOnly', networkAccess: false }, profile: { id: 'ohabout', extends: null } };
  }
  return null;
}
/** 목표가 있는 스레드(상태의 goal: { objective, status, updatedAt })가 떠 있고 쉬면 그때 남은 범위로 스스로 차례를 시작해요. 그 범위를 goalTurns 에 적고, 한 차례로 목표를 이뤄요 */
function goalNext(tid) {
  const st = load(), t = st[tid];
  if (t?.goal?.status !== 'active' || !loaded.has(tid) || turning.has(tid) || goalless.has(tid) || GOAL.idle) return; // GOAL.idle: 진행 중이어도 차례를 시작하지 않음
  turning.add(tid);
  st[tid] = { ...t, goalTurns: [...(t.goalTurns || []), [t.sandbox.type, t.approvalPolicy, t.sandbox.networkAccess === true]] };
  save(st);
  const turn = { id: `g${++turnSeq}` };
  goalTurn.set(tid, turn.id);
  goalScope.set(turn.id, t.sandbox.type);
  out({ method: 'turn/started', params: { threadId: tid, turn } });
  const end = !GOAL.hold || t.sandbox.type === 'readOnly' ? GOAL.ms || 30 : !t.goalTurns?.length && GOAL.hold !== true && GOAL.hold;
  if (end) at(end, () => goalOver(tid, turn.id));
  if (GOAL.shell && !t.goalTurns?.length) at(GOAL.shell, () => { terminals.push({ threadId: tid, itemId: 'gc1', processId: '91', command: 'sleep 90' }); log('shell:gc1'); out({ method: 'item/started', params: { threadId: tid, turnId: turn.id, item: { type: 'commandExecution', id: 'gc1', command: 'sleep 90' } } }); });
}
/** 목표의 차례가 스스로 끝남 */
function goalOver(tid, id) {
  if (goalTurn.get(tid) !== id) return; // 끊김
  if (GOAL.say) out({ method: 'item/completed', params: { threadId: tid, turnId: id, item: { type: 'agentMessage', id: `m-${id}`, text: `${GOAL.say} ${id}` } } });
  if (GOAL.fail) { // 한도 등으로 목표의 차례가 실패하면 목표도 스스로 막힘
    out({ method: 'thread/goal/updated', params: { threadId: tid, turnId: id, goal: setGoal(tid, { status: 'blocked' }) } });
    goalTurn.delete(tid);
    return void out({ method: 'turn/completed', params: { threadId: tid, turn: { id, status: 'failed', error: { message: '한도', codexErrorInfo: 'usageLimitExceeded' } } } });
  }
  if (GOAL.more > 0) GOAL.more -= 1; else out({ method: 'thread/goal/updated', params: { threadId: tid, turnId: id, goal: setGoal(tid, { status: 'complete' }) } });
  goalTurn.delete(tid);
  log(`over:${id}`);
  out({ method: 'turn/completed', params: { threadId: tid, turn: { id, status: 'completed' } } });
}
function setGoal(tid, v) {
  const st = load(), now = st[tid].goal;
  st[tid] = { ...st[tid], goal: { ...now, ...v, updatedAt: Math.max((now.updatedAt || 0) + 1, Math.floor(Date.now() / 1000)) } }; // 초
  save(st);
  return st[tid].goal;
}
const reply = (id, t, tid) => out({ id, result: { thread: { id: tid }, sandbox: t.sandbox, approvalPolicy: t.approvalPolicy, approvalsReviewer: t.approvalsReviewer || 'user', activePermissionProfile: t.profile, ...(t.roots ? { runtimeWorkspaceRoots: t.roots } : {}), ...(t.collab ? { collaborationMode: t.collab } : {}) } });

// 차례 도중에 보낼 승인·입력 요청(FAKE_CODEX_ASKS: [{ method, params }]). 하나씩 묻고, 받은 답을 FAKE_CODEX_LOG 에 "answer:<JSON>" 으로 적음
const asks = (() => { try { return JSON.parse(process.env.FAKE_CODEX_ASKS || '[]'); } catch { return []; } })();
const answers = new Map(); // 요청 번호 → 답을 받으면 할 일
function askAll(tid, done, at = 0) {
  if (at >= asks.length) return done();
  const id = `ask-${at}`;
  answers.set(id, (result) => { log(`answer:${JSON.stringify(result)}`); askAll(tid, done, at + 1); });
  out({ id, method: asks[at].method, params: { threadId: tid, conversationId: tid, ...asks[at].params } });
}

rl.on('line', (l) => {
  const m = JSON.parse(l);
  if (!m.method && answers.has(m.id)) { const next = answers.get(m.id); answers.delete(m.id); return void next(m.result ?? { error: m.error }); }
  if (m.id === 9001 && !m.method) return void controlDone?.(m.result || m.error);
  if (process.env.FAKE_CODEX_WIRE && ['config/read', 'thread/start', 'thread/resume', 'turn/start', 'turn/interrupt', 'thread/settings/update', 'thread/read'].includes(m.method)) {
    fs.appendFileSync(process.env.FAKE_CODEX_WIRE, JSON.stringify({ method: m.method, params: m.params }) + '\n');
  }
  if (process.env.FAKE_CODEX_FAIL_FILE && m.method) {
    let how = '';
    try { how = JSON.parse(fs.readFileSync(process.env.FAKE_CODEX_FAIL_FILE, 'utf8'))[m.method]; } catch {}
    if (/^layer/.test(how) && m.params?.cwd) how = how.slice(6) || 'error'; // cwd 를 준 설정 읽기만: layer(늘) · layer-once · layer-silent
    if (how === 'silent') return;
    if ((how === 'once' || how > 0) && (failed.get(m.method) || 0) < (how > 0 ? how : 1)) { failed.set(m.method, (failed.get(m.method) || 0) + 1); how = 'error'; }
    if (/^goal-/.test(how)) setGoal(m.params.threadId, { status: how.slice(5) }); // 그 요청 바로 앞에 다른 앱이 목표를 바꿈
    if (how === 'late') { const goal = setGoal(m.params.threadId, { status: m.params.status }); return void setTimeout(() => out({ id: m.id, result: { goal } }), 300); } // 하고 나서 늦게 답함
    if (how === 'mute') { setGoal(m.params.threadId, { status: m.params.status }); return void goalNext(m.params.threadId); } // thread/goal/set: 하고 나서 답하지 않음
    if (how === 'error' || (how === 'bare' && !m.params?.cwd)) return void out({ id: m.id, error: { code: -32603, message: `failed: ${m.method}` } });
  }
  if (m.method === 'initialize' && mode !== 'silent-init') out({ id: m.id, result: { userAgent: process.env.FAKE_CODEX_AGENT || '' } });
  // 내 설정 읽기(내 AI 대화). FAKE_CODEX_CONFIG_FILE 이 있으면 읽을 때마다 그 파일을 봄(시험 도중 config.toml 을 고친 것처럼)
  if (m.method === 'config/read' && mode !== 'silent-init') {
    try { if (process.env.FAKE_CODEX_CONFIG_FILE) config = JSON.parse(fs.readFileSync(process.env.FAKE_CODEX_CONFIG_FILE, 'utf8')); } catch {}
    out({ id: m.id, result: { config: m.params?.cwd ? folderConfig() : config, origins: {} } });
  }
  if (m.method === 'thread/start' && mode === 'silent-start') return;
  if (m.method === 'thread/start' && mode === 'fail-start') {
    process.stderr.write('error: config.toml 을 읽지 못함 token=ghp_abcdefghijklmnopqrstuvwxyz0123456789\n');
    process.exit(3);
  }
  if (m.method === 'thread/start' && mode === 'no-clear' && m.params.sessionStartSource) return void out({ id: m.id, error: { code: -32602, message: 'Invalid params: unknown field `sessionStartSource`' } });
  if (m.method === 'thread/start') {
    const st = load();
    const tid = `${process.env.FAKE_CODEX_TID || 't'}${Object.keys(st).length + 1}`; // FAKE_CODEX_TID: 다시 띄운 뒤의 새 스레드가 앞의 번호와 겹치지 않게
    const a = asked(m.params) || fresh();
    if (mode === 'net-open') a.sandbox = { ...a.sandbox, networkAccess: true };
    st[tid] = { ...a, approvalPolicy: m.params.approvalPolicy || folderConfig().approval_policy || (trustOf() === 'untrusted' ? 'untrusted' : 'on-request'), approvalsReviewer: m.params.approvalsReviewer || config.approvals_reviewer, source: m.params.sessionStartSource || null };
    save(st);
    loaded.add(tid);
    if (LATE.slowStart && tid !== 't1') at(LATE.slowStart, () => reply(m.id, st[tid], tid)); else reply(m.id, st[tid], tid);
  }
  if (m.method === 'thread/resume') {
    deaf.delete(m.params.threadId);
    const st = load();
    const tid = m.params.threadId;
    if (mode === 'resume-fail') return void out({ id: m.id, error: { code: -32603, message: 'failed to load rollout: database is locked' } });
    if (!st[tid]) return void out({ id: m.id, error: { code: -32600, message: `no rollout found for thread id ${tid}` } });
    if (!loaded.has(tid) && mode !== 'sticky') {
      const a = asked(m.params) || (st[tid].sandbox?.type === 'externalSandbox' ? fresh() : null); // 다른 앱이 정한 바깥 샌드박스는 이어 열 때 되살리지 않아요(core/src/config/mod.rs can_reuse_saved_profile)
      st[tid] = { ...st[tid], ...(a || {}), ...(m.params.approvalPolicy ? { approvalPolicy: m.params.approvalPolicy } : {}), ...(m.params.approvalsReviewer ? { approvalsReviewer: m.params.approvalsReviewer } : {}), ...(m.params.runtimeWorkspaceRoots ? { roots: m.params.runtimeWorkspaceRoots } : {}) };
      save(st);
      loaded.add(tid);
      goalless[m.params.config?.features?.goals === false ? 'add' : 'delete'](tid);
    }
    reply(m.id, st[tid], tid);
    goalNext(tid);
  }
  // 보관·보관 해제·삭제와 목록(실제 app-server 0.165 의 응답 모양: 보관·삭제는 {}, 보관 해제는 { thread }, 없는 스레드는 "no rollout found …")
  if (m.method === 'thread/list') {
    const st = load();
    const want = m.params.archived === true;
    const data = Object.entries(st).filter(([, v]) => !!v.archived === want).map(([id]) => ({ id, name: `스레드 ${id}`, preview: '', cwd, updatedAt: 1, ephemeral: false, parentThreadId: null }));
    return void out({ id: m.id, result: { data, nextCursor: null } });
  }
  if (['thread/archive', 'thread/unarchive', 'thread/delete'].includes(m.method)) {
    const st = load();
    const tid = m.params.threadId;
    const kind = m.method.split('/')[1];
    if (!st[tid] || (kind === 'unarchive' && !st[tid].archived) || (kind === 'archive' && st[tid].archived)) return void out({ id: m.id, error: { code: -32600, message: `no ${kind === 'unarchive' ? 'archived ' : ''}rollout found for thread id ${tid}` } });
    if (kind === 'delete') delete st[tid];
    else st[tid].archived = kind === 'archive';
    save(st);
    return void out({ id: m.id, result: kind === 'unarchive' ? { thread: { id: tid } } : {} });
  }
  // 보조 에이전트 상세(설계 agent-activity P4): subagent-activity 모드의 자식 대화(<부모>-child)를 차례로 읽어요(최신 차례부터, desc).
  if (m.method === 'thread/turns/list' && /-child$/.test(m.params.threadId || '')) {
    const turn = { id: 'sub-turn', status: 'completed', startedAt: 100, completedAt: 112, items: [
      { type: 'userMessage', id: 'sub-u', content: [{ type: 'text', text: '화면 문구를 찾아 줘' }] },
      { type: 'reasoning', id: 'sub-r', summary: ['문구 파일부터 봐요'] },
      { type: 'commandExecution', id: 'sub-c', command: 'rg 문구', status: 'completed', exitCode: 0, aggregatedOutput: 'a.txt:1:문구' },
      { type: 'fileChange', id: 'sub-f', status: 'completed', changes: [{ path: 'a.txt', kind: { type: 'update' }, diff: '@@ -1 +1 @@\n-old\n+new' }] },
      { type: 'agentMessage', id: 'sub-a', text: '보조 답변' },
    ] };
    return void out({ id: m.id, result: { data: [turn], nextCursor: null } });
  }
  if (m.method === 'thread/read' && mode === 'late-child') {
    const id = String(m.params.threadId);
    return void out({ id: m.id, result: { thread: { id, parentThreadId: LATE.parents?.[id] ?? (/-child/.test(id) ? id.replace(/-child$/, '') : null), status: { type: LATE.gone ? 'notLoaded' : kids.has(id) ? 'active' : 'idle' } } } });
  }
  // 목표가 있는 스레드의 상태(app-server 의 ThreadStatus). GOAL.status: 쉴 때 idle 대신 이 상태(systemError: 앞 차례가 오류로 끝나 쉬는 중)
  if (m.method === 'thread/read' && load()[m.params.threadId]?.goal) {
    const id = m.params.threadId;
    return void out({ id: m.id, result: { thread: { id, parentThreadId: null, status: { type: !loaded.has(id) ? 'notLoaded' : turning.has(id) ? 'active' : GOAL.status || 'idle' } } } });
  }
  // 내려놓으면 그 대화가 띄운 명령도 함께 끝남(0.180.0 에서 본 것, S2A-48). 보조 에이전트가 어떻게 되는지는 재지 않아 그대로 둠
  if (m.method === 'thread/unsubscribe') {
    const tid = m.params.threadId, of = (id) => (id || 't1') === tid;
    log(`unsubscribe:${tid}`);
    if (GOAL.deaf && goalTurn.has(tid) && fs.existsSync(`${process.env.FAKE_CODEX_LOG}.deaf`)) {
      const next = GOAL.deaf === 'next';
      GOAL.deaf = '';
      if (!next) deaf.add(tid);
      goalOver(tid, goalTurn.get(tid));
      deaf.add(tid);
      if (next) return void setTimeout(() => { at('over', () => goalOver(tid, goalTurn.get(tid))); out({ id: m.id, result: {} }); }, 20); // 다음 차례가 이미 돌아 내려가지 않음
    }
    for (const t of terminals.filter((x) => of(x.threadId))) t.stop?.();
    terminals = terminals.filter((x) => !of(x.threadId));
    if (!load()[tid]?.goal || !turning.has(tid) || goalPast.has(tid)) loaded.delete(tid); // 차례가 도는 동안은 내려가지 않아요
    out({ id: m.id, result: {} });
  }
  if (m.method === 'thread/name/set') out({ id: m.id, result: {} });
  // 3차 묶음의 실험 API(실제 app-server 0.165 를 빈 CODEX_HOME 에서 잰 응답 모양): 계획 모드 목록·백그라운드 터미널·목표
  if (mode.startsWith('lists') && m.method === 'mcpServerStatus/list') return void out({ id: m.id, result: { data: [{ name: 'docs', runtimeStatus: 'connected' }] } });
  if (mode.startsWith('lists') && m.method === 'skills/list') {
    if (mode === 'lists-old') return void out({ id: m.id, error: { code: -32601, message: 'Method not found' } });
    lists += 1;
    return void out(lists === 1 ? { id: m.id, error: { code: -32000, message: 'busy' } } : { id: m.id, result: { data: [{ skills: [{ name: 'pr', path: '/s/pr', enabled: true }] }] } });
  }
  if (m.method === 'collaborationMode/list') return void out({ id: m.id, result: { data: [{ name: 'Plan', mode: 'plan', model: null, reasoning_effort: 'medium' }, { name: 'Default', mode: 'default', model: null, reasoning_effort: null }] } });
  if (m.method === 'thread/loaded/list') return void out({ id: m.id, result: { data: [...new Set([...loaded, ...terminals.map((t) => t.threadId).filter(Boolean)])], nextCursor: null } });
  // 스레드마다 따로(0.180.0): 어느 스레드인지 적지 않은 것은 본 대화의 것
  const mine = (t) => (t.threadId ? t.threadId === m.params.threadId : !/-child$/.test(m.params.threadId));
  // list: 명령 목록을 못 읽는 Codex. unknown 그런 기능이 없음 · error 실패 · silent 답이 없음
  if (m.method === 'thread/backgroundTerminals/list' && LATE.list) return void (LATE.list === 'silent' || out({ id: m.id, error: LATE.list === 'unknown' ? { code: -32600, message: 'Invalid request: unknown variant `thread/backgroundTerminals/list`' } : { code: -32603, message: 'internal error' } }));
  if (m.method === 'thread/backgroundTerminals/list') return void out({ id: m.id, result: { data: terminals.filter(mine).map(({ threadId: _t, stop: _s, ...t }) => ({ ...t, cwd })), nextCursor: null } });
  if (m.method === 'thread/backgroundTerminals/terminate') {
    log(`terminate:${m.params.threadId}:${m.params.processId}`);
    const hit = terminals.find((t) => t.processId === m.params.processId && mine(t));
    if (!hit || (LATE.stubborn > 0 && LATE.stubborn--)) return void out({ id: m.id, result: { terminated: false } });
    terminals = terminals.filter((t) => t !== hit);
    hit.stop?.();
    return void out({ id: m.id, result: { terminated: true } });
  }
  if (m.method === 'thread/backgroundTerminals/clean') { terminals = terminals.filter((t) => !mine(t)); return void out({ id: m.id, result: {} }); }
  if (['thread/goal/get', 'thread/goal/set'].includes(m.method) && load()[m.params.threadId]?.goal) {
    const { threadId, objective, status } = m.params, set = m.method === 'thread/goal/set';
    const now = set ? setGoal(threadId, { ...(objective ? { objective } : {}), ...(status ? { status } : {}) }) : load()[threadId].goal;
    out({ id: m.id, result: { goal: now } });
    if (set) out({ method: 'thread/goal/updated', params: { threadId, turnId: null, goal: now } });
    return void goalNext(threadId);
  }
  // 대화 줄이기는 시작했다는 답이 차례보다 먼저 와요(그 사이 목표를 켜면 목표의 차례가 먼저 돎). 검토는 답에 차례가 있어요
  if (['thread/compact/start', 'review/start'].includes(m.method)) {
    const { threadId } = m.params, compact = m.method === 'thread/compact/start', turn = { id: `s${++turnSeq}` }, item = compact ? { type: 'contextCompaction', id: 'cp' } : { type: 'exitedReviewMode', id: 'rv', review: '검토 결과' };
    if (!compact) turning.add(threadId);
    out({ id: m.id, result: compact ? {} : { turn, reviewThreadId: threadId } });
    return void setTimeout(() => {
      // 도는 목표의 차례는 끊고 시작함(spawn_task). GOAL.compact 'fail': 줄이지 못하고 끝남
      const g = goalTurn.get(threadId);
      if (g) { goalTurn.delete(threadId); out({ method: 'turn/completed', params: { threadId, turn: { id: g, status: 'interrupted' } } }); }
      turning.add(threadId);
      if (compact && GOAL.compact === 'fail') { out({ method: 'turn/started', params: { threadId, turn } }); return void setTimeout(() => out({ method: 'turn/completed', params: { threadId, turn: { ...turn, status: 'failed', error: { message: '줄이지 못함' } } } }), 60); }
      log(`${m.method}:${load()[threadId].goalTurns?.length || 0}`);
      out({ method: 'turn/started', params: { threadId, turn } });
      setTimeout(() => { out({ method: 'item/completed', params: { threadId, turnId: turn.id, item } }); out({ method: 'turn/completed', params: { threadId, turn: { ...turn, status: 'completed' } } }); }, 60);
    }, compact ? 60 : 0);
  }
  if (m.method === 'thread/shellCommand') {
    const { threadId, command } = m.params, item = { type: 'commandExecution', id: `sh${m.id}`, source: 'userShell', command };
    if (!loaded.has(threadId)) return void out({ id: m.id, error: { code: -32600, message: `thread not found: ${threadId}` } });
    out({ id: m.id, result: {} });
    out({ method: 'item/started', params: { threadId, turnId: 'sh', item } });
    return void setTimeout(() => out({ method: 'item/completed', params: { threadId, turnId: 'sh', item: { ...item, status: 'completed', exitCode: 0, aggregatedOutput: '셸 결과' } } }), 100);
  }
  if (m.method === 'thread/goal/set') { goal = { threadId: m.params.threadId, objective: m.params.objective ?? goal?.objective, status: m.params.status || 'active', tokenBudget: null, tokensUsed: 0, timeUsedSeconds: 0, createdAt: 1, updatedAt: 1 }; out({ id: m.id, result: { goal } }); return void out({ method: 'thread/goal/updated', params: { threadId: m.params.threadId, turnId: null, goal } }); }
  if (m.method === 'thread/goal/get') return void out({ id: m.id, result: { goal } });
  if (m.method === 'thread/goal/clear') { goal = null; out({ id: m.id, result: { cleared: true } }); return void out({ method: 'thread/goal/cleared', params: { threadId: m.params.threadId } }); }
  // 계획 모드 차례(collaborationMode.mode = plan): 계획 항목(plan)을 알리고 끝냄. 받은 협업 모드는 FAKE_CODEX_TURNS 파일에 차례대로 적음
  if (m.method === 'turn/start') turning.add(m.params.threadId || 't1');
  if (m.method === 'turn/start' && process.env.FAKE_CODEX_TURNS) fs.appendFileSync(process.env.FAKE_CODEX_TURNS, `${JSON.stringify({ collab: m.params.collaborationMode || null, text: m.params.input?.[0]?.text || '', approvalPolicy: m.params.approvalPolicy || null, sandboxPolicy: m.params.sandboxPolicy || null })}\n`);
  // async-ask  0.180.0 의 request_user_input_async: 답을 기다리지 않는 질문이 답 글 모양(delivery: 'async', questions)으로 오고 차례는 이어서 돎.
  //            FAKE_CODEX_ASYNC({ questions, wait: 차례가 끝나기까지 ms, end: 끝 상태, error: 그 까닭(TurnError), stay: 끼워 넣은 말을 받아도 끝내지 않음 }). 받은 말은 기록에 "said:<글>", 끼워 넣은 말은 "steer:<글>". steer: 끼워 넣은 말을 'hold' 읽지 않고 쥠 · 'read' 읽고 계속 일함 · 'late' 읽지만 받았다는 답이 오지 않음(없으면 읽었다는 소식 없이 차례를 끝냄)
  //            plan: 첫 차례가 계획도 냄. Codex 가 스스로 남기는 대화(내 말의 번호 clientId 포함)는 FAKE_CODEX_THREAD 파일에 한 줄씩 { turn, item }
  const keep = (turn, item) => { if (process.env.FAKE_CODEX_THREAD) fs.appendFileSync(process.env.FAKE_CODEX_THREAD, `${JSON.stringify({ turn, item })}\n`); };
  const said = (turn) => keep(turn, { type: 'userMessage', id: `um${m.id}`, clientId: m.params.clientUserMessageId ?? null, content: m.params.input });
  if (mode === 'async-ask' && m.method === 'turn/steer') { log(`steer:${m.params.input[0].text}`);
    const { steer } = JSON.parse(process.env.FAKE_CODEX_ASYNC || '{}');
    if (steer !== 'hold') said(m.params.expectedTurnId); // 읽지 않은 말은 Codex 의 대화에도 남지 않아요
    if (steer !== 'late') out({ id: m.id, result: { turnId: m.params.expectedTurnId } }); // late: 넣고도 답이 오지 않음
    if (steer === 'hold') return; // 도는 도구가 끝나기를 기다림. 차례를 멈추면 읽지 않은 채 버려져요
    if (steer) for (const method of ['item/started', 'item/completed']) out({ method, params: { threadId: m.params.threadId, turnId: m.params.expectedTurnId, item: { type: 'userMessage', id: 'steered', clientId: m.params.clientUserMessageId, content: [{ type: 'text', text: m.params.input[0].text }] } } });
    return steer === 'late' || steer === 'read' ? undefined : void completeAfterSteer?.();
  }
  if (mode === 'async-ask' && m.method === 'turn/start') {
    const c = JSON.parse(process.env.FAKE_CODEX_ASYNC || '{}'), tid = m.params.threadId, id = `u${++turnSeq}`;
    const say = (method, data) => out({ method, params: { threadId: tid, turnId: id, ...data } });
    log(`said:${m.params.input[0].text}`);
    said(id);
    out({ id: m.id, result: { turn: { id } } });
    say('turn/started', { turn: { id } });
    if (c.steer) say('item/completed', { item: { type: 'userMessage', id: `me-${id}`, clientId: m.params.clientUserMessageId, content: m.params.input } }); // 읽은 말의 번호를 알려 주는 판
    let over = false;
    const end = (text) => { if (over) return; over = true; completeAfterSteer = null; const it = { type: 'agentMessage', id: `m-${id}`, text, phase: 'final_answer', delivery: null, questions: null }; keep(id, it); say('item/started', { item: it }); say('item/completed', { item: it }); say('turn/completed', { turn: { id, status: c.end || 'completed', ...(c.error ? { error: c.error } : {}) } }); };
    if (turnSeq > 1) return end('받았어요');
    (c.asks || [c.questions]).forEach((questions, i) => { const it = { type: 'agentMessage', id: `ask-${i}`, text: c.text || (questions || []).map((q) => [q.title, ...(q.options || []).map((o) => `- ${o}`)].join('\n')).join('\n\n'), phase: 'final_answer', delivery: 'async', questions }; keep(id, it); say('item/started', { item: it }); say('item/completed', { item: it }); });
    if (c.plan) say('item/completed', { item: { type: 'plan', id: `pl-${id}`, text: '1. 고치기' } });
    completeAfterSteer = c.stay ? null : () => end('받았어요');
    return void setTimeout(() => end('파일 이름 선택을 기다리고 있습니다.'), c.wait ?? 100);
  }
  if (m.method === 'turn/steer') {
    log('steer:' + m.params.expectedTurnId);
    out({ id: m.id, result: { turnId: m.params.expectedTurnId } });
    if (m.params.expectedTurnId === 'u2' && completeAfterSteer) {
      const complete = completeAfterSteer;
      completeAfterSteer = null;
      complete();
    }
    return;
  }
  if (m.method === 'turn/interrupt' && kids.has(m.params.threadId)) {
    log(`interrupt:${m.params.threadId}:${m.params.turnId}`);
    out({ id: m.id, result: {} });
    if (LATE.deaf > 0) { LATE.deaf -= 1; return; } // 멈추라는 말에 이만큼 답하지 않음
    if (LATE.askOnStop) { out({ method: 'item/started', params: { threadId: m.params.threadId, item: { type: 'commandExecution', id: 'cs', command: 'ls' } } }); answers.set('stop-ask', (r) => log(`stop-answer:${JSON.stringify(r)}`)); out({ id: 'stop-ask', method: 'item/commandExecution/requestApproval', params: { threadId: m.params.threadId, turnId: 'sub-turn', itemId: 'cs', command: 'ls' } }); const t = m.params.threadId; return void setTimeout(() => kids.get(t)?.('interrupted'), 50); }
    return void kids.get(m.params.threadId)('interrupted');
  }
  if (m.method === 'thread/settings/update' && GOAL.old) return void out({ id: m.id, error: { code: -32600, message: 'Invalid request: unknown variant `thread/settings/update`' } });
  if (m.method === 'thread/settings/update') {
    const st = load(), { threadId, sandboxPolicy, approvalPolicy, approvalsReviewer } = m.params;
    if (GOAL.race && goalTurn.has(threadId)) {
      const was = { id: goalTurn.get(threadId), status: 'completed', lag: GOAL.race }, turn = { id: `g${++turnSeq}` };
      GOAL.race = false; GOAL.was = was;
      goalTurn.set(threadId, turn.id);
      goalScope.set(turn.id, goalScope.get(was.id));
      st[threadId].goalTurns.push(st[threadId].goalTurns.at(-1));
      setTimeout(() => { out({ method: 'turn/completed', params: { threadId, turn: was } }); turning.add(threadId); out({ method: 'turn/started', params: { threadId, turn } }); }, 50);
    }
    st[threadId] = { ...st[threadId], ...(sandboxPolicy ? { sandbox: sandboxPolicy, profile: null } : {}), ...(approvalPolicy ? { approvalPolicy } : {}), ...(approvalsReviewer ? { approvalsReviewer } : {}) };
    save(st);
    return void out({ id: m.id, result: {} });
  }
  if (m.method === 'turn/interrupt' && /^g\d/.test(m.params.turnId)) {
    const { threadId, turnId } = m.params, on = goalTurn.get(threadId) === turnId, miss = on && GOAL.miss?.shift();
    if (!on || miss) { // 이미 끝난 차례(app-server turn_interrupt_inner)
      if (GOAL.was?.id === turnId && GOAL.was.lag !== 'next') return void out({ id: m.id, ...(GOAL.was.lag === 'done' ? { result: {} } : { error: { code: -32600, message: 'no active turn to interrupt' } }) });
      if (miss === 'done') out({ id: m.id, result: {} });
      if (miss === 'early') { goalTurn.delete(threadId); goalPast.add(threadId); setTimeout(() => goalPast.delete(threadId) && out({ method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'completed' } } }), 50); } else goalOver(threadId, turnId);
      const no = () => out({ id: m.id, error: { code: -32600, message: goalTurn.has(threadId) ? `expected active turn id ${turnId} but found ${goalTurn.get(threadId)}` : 'no active turn to interrupt' } });
      return void (miss === 'done' || (miss === 'next' ? setImmediate(no) : no()));
    }
    goalTurn.delete(threadId);
    const goal = GOAL.old && load()[threadId].goal.status === 'active' && setGoal(threadId, { status: 'paused' }); // 이미 멈춘 목표는 그대로(pause_active_thread_goal)
    out({ id: m.id, result: {} });
    out({ method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'interrupted' } } });
    return void (goal && out({ method: 'thread/goal/updated', params: { threadId, turnId: null, goal } }));
  }
  if (m.method === 'turn/interrupt') {
    interrupted.add(m.params.turnId);
    log(`interrupt:${m.params.turnId}`);
    setTimeout(() => {
      log(`completed-interrupt:${m.params.turnId}`);
      out({ method: 'turn/completed', params: { threadId: m.params.threadId, turn: { id: m.params.turnId, status: 'interrupted' } } });
    }, 50);
    out({ id: m.id, result: {} });
    return;
  }
  // 목표의 차례가 도는 중에 온 말. before: 말이 닿기 바로 전에 그 차례가 끝남 · after: 답을 보낸 뒤, 말을 받기 전에 끝남(답은 11초 뒤) · in: 그 차례에 들어감(0.180.0 은 그 차례의 번호로 답함. 번호로만 알 수 있게 내 말 항목은 보내지 않음) · in-old: 들어가지만 다른 번호로 답함(0.130.0) · in-quiet: 그러면서 내 말 항목도 알리지 않음 · next-in: 그 차례가 끝나고 목표의 다음 차례가 먼저 시작해 거기에 들어감(다른 번호로 답함)
  if (m.method === 'turn/start' && GOAL.join && goalTurn.has(m.params.threadId)) {
    log(`joined:${goalScope.get(goalTurn.get(m.params.threadId))}`);
    const tid = m.params.threadId, g = goalTurn.get(tid), id = `u${++turnSeq}`, say = (method, data) => out({ method, params: { threadId: tid, ...data } });
    const own = GOAL.join === 'next-in' ? `g${++turnSeq}` : GOAL.join.startsWith('in') ? g : id;
    if (GOAL.join === 'before' || GOAL.join === 'next-in') goalOver(tid, g);
    out({ id: m.id, result: { turn: { id: GOAL.join === 'in' ? g : id } } });
    if (GOAL.join === 'after') goalOver(tid, g);
    goalTurn.delete(tid);
    turning.add(tid);
    return void setTimeout(() => {
      if (own !== g) say('turn/started', { turn: { id: own } });
      if (['in-old', 'next-in'].includes(GOAL.join)) say('item/started', { turnId: own, item: { type: 'userMessage', id: 'um', content: [] } });
      setTimeout(() => {
        say('item/completed', { turnId: own, item: { type: 'agentMessage', id: 'm1', text: '진짜 답' } });
        say('turn/completed', { turn: { id: own, status: 'completed' } });
      }, GOAL.join === 'after' ? 11e3 : 0);
    }, 30);
  }
  if (m.method === 'turn/start' && m.params.collaborationMode?.mode === 'plan') {
    const tid = m.params.threadId || 't1';
    out({ id: m.id, result: { turn: { id: 'p1' } } });
    out({ method: 'turn/started', params: { threadId: tid, turn: { id: 'p1' } } });
    out({ method: 'item/plan/delta', params: { threadId: tid, turnId: 'p1', itemId: 'pl1', delta: '1. 고치기' } });
    out({ method: 'item/completed', params: { threadId: tid, item: { type: 'plan', id: 'pl1', text: '1. 고치기\n2. 시험 돌리기' } } });
    return void setTimeout(() => out({ method: 'turn/completed', params: { threadId: tid, turn: { id: 'p1', status: 'completed' } } }), 50);
  }
  if (m.method === 'turn/start') {
    const tid = m.params.threadId || 't1';
    // 차례에 실은 샌드박스·승인 방식은 그 뒤 차례에도 남음(TurnStartParams)
    const all = load(), p = m.params;
    if (all[tid] && (p.sandboxPolicy || p.approvalPolicy || p.approvalsReviewer || p.collaborationMode)) {
      all[tid] = { ...all[tid], ...(p.collaborationMode ? { collab: p.collaborationMode } : {}), ...(p.sandboxPolicy ? { sandbox: p.sandboxPolicy, profile: null, ...(all[tid].roots ? { roots: [cwd, ...(p.sandboxPolicy.writableRoots || [])] } : {}) } : {}), ...(p.approvalPolicy ? { approvalPolicy: p.approvalPolicy } : {}), ...(p.approvalsReviewer ? { approvalsReviewer: p.approvalsReviewer } : {}) };
      save(all);
    }
    const currentTurn = `u${++turnSeq}`;
    if (mode === 'subagent-activity') {
      const child = `${tid}-child`;
      const notify = (method, threadId, data) => out({ method, params: { threadId, ...data } });
      const activity = (method, id, kind) => notify(method, tid, { item: { type: 'subAgentActivity', id, kind, agentThreadId: child, agentPath: '/reader' } });
      out({ id: m.id, result: { turn: { id: currentTurn } } });
      notify('turn/started', tid, { turn: { id: currentTurn } });
      activity('item/started', 'sub-start', 'started');
      activity('item/completed', 'sub-start', 'started');
      notify('item/started', undefined, { item: { type: 'subAgentActivity', id: 'orphan-start', kind: 'started', agentThreadId: 'unrelated-thread', agentPath: '/unrelated' } });
      const wait = { type: 'collabAgentToolCall', id: 'wait-child', tool: 'wait', status: 'inProgress', receiverThreadIds: [] };
      notify('item/started', tid, { item: wait });
      notify('item/agentMessage/delta', 'unrelated-thread', { delta: '다른 대화' });
      notify('item/started', child, { item: { type: 'agentMessage', id: 'child-1' } });
      notify('item/agentMessage/delta', child, { delta: '보조 진행' });
      notify('item/started', child, { item: { type: 'agentMessage', id: 'child-2' } });
      notify('item/agentMessage/delta', child, { delta: '보조 답변' });
      notify('turn/completed', child, { turn: { id: 'sub-turn', status: 'completed' } });
      activity('item/started', 'sub-end', 'completed');
      activity('item/completed', 'sub-end', 'completed');
      notify('item/completed', tid, { item: { ...wait, status: 'completed' } });
      notify('item/completed', tid, { item: { type: 'agentMessage', id: 'answer', text: '상위 답변' } });
      return notify('turn/completed', tid, { turn: { id: currentTurn, status: 'completed' } });
    }
    if (mode === 'late-child' && LATE.cousin && currentTurn === 'u2') {
      const say = (method, threadId, data) => out({ method, params: { threadId, ...data } });
      const kid = `${tid}-child`, kid2 = `${tid}-2-child`, file = path.join(cwd, 'b.txt');
      out({ id: m.id, result: { turn: { id: currentTurn } } });
      say('turn/started', tid, { turn: { id: currentTurn } });
      const spawned = { type: 'subAgentActivity', id: 'sub2', kind: 'started', agentThreadId: kid2, agentPath: '/root/second' };
      say('item/started', tid, { item: spawned }); say('item/completed', tid, { item: spawned });
      say('turn/started', kid2, { turn: { id: 'kid2-turn' } });
      kids.set(kid2, (status) => { kids.delete(kid2); say('turn/completed', kid2, { turn: { id: 'kid2-turn', status } }); });
      const call = { type: 'collabAgentToolCall', id: 'cousin-call', tool: 'sendInput', prompt: '대신 써 줘', receiverThreadIds: [kid], agentsStates: {} };
      say('item/started', kid2, { item: { ...call, status: 'inProgress' } }); say('item/completed', kid2, { item: { ...call, status: 'completed' } });
      let over = false;
      kids.set(kid, (status) => { over = true; kids.delete(kid); say('turn/completed', kid, { turn: { id: 'again-turn', status } }); });
      say('turn/started', kid, { turn: { id: 'again-turn' } });
      setTimeout(() => { if (over) return; fs.writeFileSync(file, '넓은 채로 씀'); log('cousin-wrote'); kids.get(kid)?.('completed'); }, 500);
      say('item/completed', tid, { item: { type: 'agentMessage', id: 'm2', text: '둘째' } });
      return void setTimeout(() => say('turn/completed', tid, { turn: { id: currentTurn, status: 'completed' } }), LATE.cousin === 'in' ? 900 : 20);
    }
    if (mode === 'late-child' && LATE.cua3 && ['u2', 'u3'].includes(currentTurn)) {
      const say = (method, threadId, data) => out({ method, params: { threadId, ...data } }), kid = `${tid}-child`, turn = `again-${currentTurn}`;
      out({ id: m.id, result: { turn: { id: currentTurn } } });
      say('turn/started', tid, { turn: { id: currentTurn } });
      const poke = { type: 'subAgentActivity', id: `more-${currentTurn}`, kind: 'interacted', agentThreadId: kid, agentPath: '/root/writer' };
      say('item/started', tid, { item: poke }); say('item/completed', tid, { item: poke });
      kids.set(kid, (status) => { kids.delete(kid); say('turn/completed', kid, { turn: { id: turn, status } }); });
      say('turn/started', kid, { turn: { id: turn } });
      if (currentTurn === 'u3') {
        say('item/started', kid, { item: { type: 'mcpToolCall', id: 'call-3', server: 'cua_repl', tool: 'js', status: 'inProgress', arguments: {} } });
        say('item/autoApprovalReview/completed', kid, { turnId: turn, reviewId: 'r3', targetItemId: 'call-3', review: { status: 'approved', riskLevel: 'low' }, action: { type: 'mcpToolCall', server: 'cua_repl', toolName: 'js' } });
        answers.set('cua', (r) => { log(`cua:${JSON.stringify(r)}`); kids.get(kid)?.('completed'); });
        setTimeout(() => out({ id: 'cua', method: 'mcpServer/elicitation/request', params: { threadId: kid, turnId: turn, serverName: 'cua_repl', mode: 'form', message: 'Allow Computer Use to use "Calculator"?', requestedSchema: { type: 'object', properties: {} }, _meta: { codex_approval_kind: 'mcp_tool_call', connector_id: 'computer-use', tool_name: 'click', tool_params: { app: 'com.apple.calculator' }, tool_params_display: [{ name: 'app', value: 'Calculator', display_name: 'App' }], riskLevel: 'low', callId: 'call-3', persist: ['session', 'always'] } } }), 100);
      }
      say('item/completed', tid, { item: { type: 'agentMessage', id: `m-${currentTurn}`, text: '더 시킴' } });
      return void setTimeout(() => say('turn/completed', tid, { turn: { id: currentTurn, status: 'completed' } }), 60);
    }
    if (mode === 'late-child' && LATE.lost && currentTurn === 'u1') setTimeout(() => { answers.set('lost', (r) => log(`lost:${JSON.stringify(r)}`)); out({ id: 'lost', method: 'item/commandExecution/requestApproval', params: { threadId: 'lost-kid', turnId: 'x', itemId: 'lx', command: 'echo lost', proposedExecpolicyAmendment: ['echo', 'lost'] } }); }, 400);
    if (mode === 'late-child' && currentTurn === 'u1') {
      const c = JSON.parse(process.env.FAKE_CODEX_LATE || '{}');
      const child = `${tid}-child`, who = c.nested || c.deep ? `${child}-child` : c.stray ? 'stray' : child, turnOf = c.deep ? 'deep-turn' : 'sub-turn', file = path.join(cwd, 'b.txt');
      const say = (method, threadId, data) => out({ method, params: { threadId, ...(method === 'item/started' ? { startedAtMs: Date.now() } : {}), ...data } }); // 실제 Codex 처럼 보낸 시각을 실어요(되돌리기가 이미 쓴 파일인지 가려요)
      const item = { type: 'fileChange', id: 'late-edit', changes: [{ path: file, kind: { type: 'add' }, diff: '하나\n' }] };
      out({ id: m.id, result: { turn: { id: currentTurn } } });
      say('turn/started', tid, { turn: { id: currentTurn } });
      const spawned = { type: 'subAgentActivity', id: 'sub-start', kind: 'started', agentThreadId: child, agentPath: '/root/writer' };
      say('item/started', tid, { item: spawned });
      say('item/completed', tid, { item: spawned });
      say('turn/started', child, { turn: { id: 'sub-turn' } });
      if (c.deep) {
        kids.set(child, () => {});
        const call = { type: 'collabAgentToolCall', id: 'deep-call', tool: 'spawnAgent', prompt: '나눠 맡김', receiverThreadIds: [who], agentsStates: {} };
        say('turn/started', who, { turn: { id: turnOf } });
        say('item/started', child, { item: { ...call, receiverThreadIds: [], status: 'inProgress' } });
        say('item/completed', child, { item: { ...call, status: 'completed' } });
        setTimeout(() => { kids.delete(child); say('turn/completed', child, { turn: { id: 'sub-turn', status: 'completed' } }); }, 60);
      }
      let over = false;
      const end = (status, text = '') => {
        if (over) return;
        over = true;
        kids.delete(c.deep ? who : child);
        if (c.deep) return say('turn/completed', who, { turn: { id: turnOf, status } });
        if (text) { say('item/started', child, { item: { type: 'agentMessage', id: 'sub-say' } }); say('item/completed', child, { item: { type: 'agentMessage', id: 'sub-say', text } }); }
        if (!c.silent) say('turn/completed', child, { turn: { id: 'sub-turn', status } });
      };
      kids.set(c.deep ? who : child, end);
      if (c.shell) {
        const by = c.shellBy === 'main' ? tid : c.shellBy === 'deep' ? who : child;
        const command = 'sleep 20; echo 하나 > shell.txt', it = { type: 'commandExecution', id: `sh-${by}`, command, source: 'unifiedExecStartup', status: 'inProgress', processId: '77' };
        const over = (exitCode) => say('item/completed', by, { item: { ...it, status: exitCode ? 'failed' : 'completed', exitCode, aggregatedOutput: '' } });
        const timer = at(c.shellMs || 1200, () => { terminals = terminals.filter((t) => t !== row); fs.writeFileSync(path.join(cwd, 'shell.txt'), '하나\n'); over(0); });
        const row = { threadId: by, itemId: it.id, processId: '77', command, stop: () => { clearTimeout(timer); over(137); } };
        terminals.push(row);
        if (c.shell2) terminals.push({ ...row, itemId: `${it.id}-2`, processId: '78', command: 'sleep 30', stop: () => {} });
        say('item/started', by, { item: it });
        if (c.dieMs) at(c.dieMs, () => process.exit(1));
      }
      const write = () => {
        if (over) return;
        if (c.cua) {
          const it = { type: 'mcpToolCall', id: 'call-1', server: 'cua_repl', tool: 'js', status: 'inProgress', arguments: {} };
          say('item/started', child, { item: it });
          say('item/autoApprovalReview/completed', child, { turnId: 'sub-turn', reviewId: 'r', targetItemId: 'call-1', review: { status: 'approved', riskLevel: 'low' }, action: { type: 'mcpToolCall', server: 'cua_repl', toolName: 'js' } });
          answers.set('cua', (r) => { log(`cua:${JSON.stringify(r)}`); end('completed', '끝'); });
          return void out({ id: 'cua', method: 'mcpServer/elicitation/request', params: { threadId: child, turnId: 'sub-turn', serverName: 'cua_repl', mode: 'form', message: 'Allow Computer Use to use "Calculator"?', requestedSchema: { type: 'object', properties: {} }, _meta: { codex_approval_kind: 'mcp_tool_call', connector_id: 'computer-use', tool_name: 'click', tool_params: { app: 'com.apple.calculator' }, tool_params_display: [{ name: 'app', value: 'Calculator', display_name: 'App' }], riskLevel: 'low', callId: 'call-1', persist: ['session', 'always'] } } });
        }
        if (c.two) {
          for (const n of [1, 2]) { say('item/started', child, { item: { type: 'commandExecution', id: `c${n}`, command: `echo ${n}` } }); answers.set(`two-${n}`, (r) => log(`two-${n}:${JSON.stringify(r)}`)); out({ id: `two-${n}`, method: 'item/commandExecution/requestApproval', params: { threadId: child, turnId: 'sub-turn', itemId: `c${n}`, command: `echo ${n}` } }); }
          return;
        }
        if (c.cmd) { say('item/started', child, { item: { type: 'commandExecution', id: 'c1', command: 'echo 1' } }); answers.set('cmd', (r) => { log(`cmd:${JSON.stringify(r)}`); end('completed', '끝'); }); return void out({ id: 'cmd', method: 'item/commandExecution/requestApproval', params: { threadId: child, turnId: 'sub-turn', itemId: 'c1', command: 'echo 1', proposedExecpolicyAmendment: ['echo', '1'] } }); }
        say('item/started', who, { item: { ...item, status: 'inProgress' } });
        const done = (r) => {
          if (c.ask) log(`answer:${JSON.stringify(r)}`);
          if (over) return;
          const ok = !c.ask || r?.decision === 'accept';
          if (ok) fs.writeFileSync(file, '하나\n');
          say('item/completed', who, { item: { ...item, status: ok ? 'completed' : 'declined' } });
          if (!c.hold) end('completed', ok ? 'b.txt 에 썼어요.' : '쓰지 못했어요.');
        };
        if (!c.ask) return void setTimeout(done, 50);
        answers.set('late-ask', done);
        out({ id: 'late-ask', method: 'item/fileChange/requestApproval', params: { threadId: who, turnId: turnOf, itemId: item.id } });
        for (let n = 1; n < (c.strays || 0); n += 1) { answers.set(`stray-${n}`, () => log('answer:stray')); out({ id: `stray-${n}`, method: 'item/fileChange/requestApproval', params: { threadId: who, turnId: turnOf, itemId: `${item.id}-${n}` } }); }
      };
      const finish = () => {
        say('item/completed', tid, { item: { type: 'agentMessage', id: 'm1', text: '띄움' } });
        say('turn/completed', tid, { turn: { id: currentTurn, status: c.end || 'completed' } });
      };
      if (c.early) { write(); return void at(c.early === true ? 150 : c.early, finish); }
      at(c.delay ?? 300, write);
      return void setTimeout(finish, 20);
    }
    if (mode === 'late-child' && currentTurn === 'u2' && /"again"/.test(process.env.FAKE_CODEX_LATE || '')) {
      const say = (method, data) => out({ method, params: { threadId: tid, ...data } });
      const call = { type: 'collabAgentToolCall', id: 'more', tool: 'sendInput', prompt: '하나 더', receiverThreadIds: [LATE.receiver || `${tid}-child`], agentsStates: {} };
      out({ id: m.id, result: { turn: { id: currentTurn } } });
      say('turn/started', { turn: { id: currentTurn } });
      say('item/started', { item: { ...call, status: 'inProgress' } });
      say('item/completed', { item: { ...call, status: 'completed' } });
      say('item/completed', { item: { type: 'agentMessage', id: 'm2', text: '더 시킴' } });
      return void say('turn/completed', { turn: { id: currentTurn, status: 'completed' } });
    }
    if (mode === 'late-child' && currentTurn === 'u2' && LATE.slow2) {
      const say = (method, data) => out({ method, params: { threadId: tid, ...data } });
      out({ id: m.id, result: { turn: { id: currentTurn } } });
      say('turn/started', { turn: { id: currentTurn } });
      return void setTimeout(() => { say('item/completed', { item: { type: 'agentMessage', id: 'm2', text: '둘째 답' } }); say('turn/completed', { turn: { id: currentTurn, status: 'completed' } }); }, 1200);
    }
    if (mode === 'late-child' && currentTurn === 'u2' && LATE.wait2) {
      const say = (method, data) => out({ method, params: { threadId: tid, ...data } });
      const call = { type: 'collabAgentToolCall', id: 'w', tool: 'wait', prompt: null, receiverThreadIds: [`${tid}-child`], agentsStates: {} };
      out({ id: m.id, result: { turn: { id: currentTurn } } });
      say('turn/started', { turn: { id: currentTurn } });
      say('item/started', { item: { ...call, status: 'inProgress' } });
      log('wait2');
      const t = setInterval(() => { if (kids.has(`${tid}-child`)) return; clearInterval(t);
        say('item/completed', { item: { ...call, status: 'completed', agentsStates: { [`${tid}-child`]: { status: 'completed', message: 'b.txt 에 썼어요.' } } } });
        say('item/completed', { item: { type: 'agentMessage', id: 'm2', text: '보조 에이전트가 b.txt 에 썼어요.' } });
        say('turn/completed', { turn: { id: currentTurn, status: 'completed' } }); }, 20);
      return;
    }
    if (mode === 'late-child' && currentTurn === 'u2' && /"poke"/.test(process.env.FAKE_CODEX_LATE || '')) {
      const child = `${tid}-child`, say = (method, threadId, data) => out({ method, params: { threadId, ...data } });
      const poke = { type: 'subAgentActivity', id: 'sub-more', kind: 'interacted', agentThreadId: child, agentPath: '/root/writer' };
      out({ id: m.id, result: { turn: { id: currentTurn } } });
      say('turn/started', tid, { turn: { id: currentTurn } });
      say('item/started', tid, { item: poke });
      say('item/completed', tid, { item: poke });
      say('turn/started', child, { turn: { id: 'sub-turn-2' } });
      kids.set(child, (status) => { kids.delete(child); say('turn/completed', child, { turn: { id: 'sub-turn-2', status } }); });
      if (LATE.pokeAsk) setTimeout(() => out({ id: 'poke-ask', method: 'item/commandExecution/requestApproval', params: { threadId: child, turnId: 'sub-turn-2', itemId: 'c9', command: 'echo 9', proposedExecpolicyAmendment: ['echo', '9'] } }), 100);
      say('item/completed', tid, { item: { type: 'agentMessage', id: 'm2', text: '더 시킴' } });
      return void say('turn/completed', tid, { turn: { id: currentTurn, status: 'completed' } });
    }
    // 컴퓨터 사용: cua_repl 의 js 를 부르는 동안 자동 검토 알림과 앱별 물음을 보내고, 받은 답을 파일에 적음(FAKE_CODEX_CONTROL: { ask, file, reviews, later, calls })
    if (mode === 'computer-use') {
      const c = JSON.parse(process.env.FAKE_CODEX_CONTROL);
      const say = (method, data) => out({ method, params: { threadId: tid, turnId: currentTurn, ...data } });
      const review = (r) => say(`item/autoApprovalReview/${r.status === 'inProgress' ? 'started' : 'completed'}`, { reviewId: `r-${r.id}`, targetItemId: r.id, review: { status: r.status, riskLevel: 'low' }, action: { type: 'mcpToolCall', server: r.server, toolName: r.tool, connectorId: null, connectorName: null, toolTitle: null } });
      const calls = (c.calls || ['call-1']).map((id) => ({ type: 'mcpToolCall', id, server: 'cua_repl', tool: 'js', status: 'inProgress', arguments: {} }));
      out({ id: m.id, result: { turn: { id: currentTurn } } });
      say('turn/started', { turn: { id: currentTurn } });
      for (const item of calls) say('item/started', { item });
      (c.reviews || []).forEach(review);
      controlDone = (answer) => {
        fs.appendFileSync(c.file, `${JSON.stringify(answer)}\n`);
        for (const item of calls) say('item/completed', { item: { ...item, status: 'completed', ...c.done } }); // done: 끝난 모양(실패한 호출 흉내)
        say('item/completed', { item: { type: 'agentMessage', id: 'm1', text: '끝' } });
        say('turn/completed', { turn: { id: currentTurn, status: 'completed' } });
      };
      out({ id: 9001, method: 'mcpServer/elicitation/request', params: { ...c.ask, threadId: tid, turnId: currentTurn } });
      return void setTimeout(() => (c.later || []).forEach(review), 300);
    }
    const st = load();
    if (st[tid] && m.params.approvalPolicy) { st[tid].approvalPolicy = m.params.approvalPolicy; save(st); } // 턴의 값은 다음 턴에도 남음
    // 고침을 시작했다는 알림. 진짜 Codex 처럼 그 고침의 승인 요청보다 먼저 보내요
    let told = false;
    // a.txt 의 old 줄을 new 로 고침. 진짜 Codex 처럼 줄 번호가 있는 diff 를 알리고, 쓰는 순간의 글에서 그 줄만 바꿔요(old 줄이 없는 시험은 통째로 new)
    const target = path.join(cwd, 'a.txt'), renew = () => { const s = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : ''; return [s, /^old$/m.test(s) ? s.replace(/^old$/m, 'new') : 'new']; };
    const started = () => { told = true; out({ method: 'item/started', params: { threadId: tid, turnId: currentTurn, item: { type: 'fileChange', id: 'f1', changes: [{ path: 'a.txt', kind: { type: 'update' }, diff: codexDiff(...renew()) }] } } }); };
    const sendStart = () => {
      log('start');
      out({ id: m.id, result: { turn: { id: currentTurn } } });
      out({ method: 'turn/started', params: { threadId: tid, turn: { id: currentTurn } } });
      const complete = () => {
        if (interrupted.has(currentTurn)) return;
        fs.writeFileSync(target, renew()[1]);
        if (mode === 'edit-finish') out({ method: 'item/completed', params: { threadId: tid, turnId: currentTurn, item: { type: 'fileChange', id: 'f1', status: 'completed' } } });
        out({ method: 'item/completed', params: { threadId: tid, item: { type: 'agentMessage', id: 'm1', text: '진짜 답' } } });
        out({ method: 'turn/completed', params: { threadId: tid, turn: { id: currentTurn, status: 'completed' } } });
      };
      if (mode === 'edit-seq') {
        const edits = JSON.parse(process.env.FAKE_CODEX_EDITS), file = path.join(cwd, 'a.txt'), turn = turnDiffs(cwd);
        const next = (at) => {
          const e = edits[at];
          if (!e) { out({ method: 'item/completed', params: { threadId: tid, item: { type: 'agentMessage', id: 'm1', text: '진짜 답' } } }); return void out({ method: 'turn/completed', params: { threadId: tid, turn: { id: currentTurn, status: 'completed' } } }); }
          if (e.before) fs.writeFileSync(file, e.before);
          const item = { type: 'fileChange', id: e.id, changes: [{ path: file, kind: { type: 'update', move_path: null }, diff: codexDiff(fs.readFileSync(file, 'utf8'), e.plain || e.text) }] };
          out({ method: 'item/started', params: { threadId: tid, turnId: currentTurn, item: { ...item, status: 'inProgress' } } });
          let was;
          const write = () => { was = fs.readFileSync(file, 'utf8'); fs.writeFileSync(file, e.text); };
          const end = (r) => {
            const ok = ['accept', 'approved'].includes(r?.decision);
            if (ok && !e.late) write();
            out({ method: 'item/completed', params: { threadId: tid, turnId: currentTurn, item: { ...item, status: ok ? 'completed' : 'declined' }, completedAtMs: Date.now() } });
            const diff = ok ? turn.end([{ path: file, before: was, after: e.text }]) : null; // 실제 Codex 처럼 고침이 끝난 바로 뒤에 차례 전체의 diff
            if (diff !== null) out({ method: 'turn/diff/updated', params: { threadId: tid, turnId: currentTurn, diff } });
            setTimeout(() => next(at + 1), 20);
          };
          if (e.ask === 'review') {
            const say = (status) => out({ method: `item/autoApprovalReview/${status === 'inProgress' ? 'started' : 'completed'}`, params: { threadId: tid, turnId: currentTurn, reviewId: `r-${e.id}`, targetItemId: e.id, review: { status, riskLevel: null, userAuthorization: null, rationale: null }, action: { type: 'applyPatch', cwd, files: [file] } } });
            say('inProgress');
            return void setTimeout(() => { if (e.during) fs.writeFileSync(file, e.during); if (e.late) write(); say(e.review); setTimeout(() => end({ decision: e.review === 'approved' ? 'accept' : 'decline' }), 20); }, 20);
          }
          if (!e.ask) return void setTimeout(end, 20);
          answers.set(`edit-${e.id}`, end);
          out({ id: `edit-${e.id}`, ...(e.ask === 'new' ? { method: 'item/fileChange/requestApproval', params: { threadId: tid, itemId: e.id } } : { method: 'applyPatchApproval', params: { conversationId: tid, callId: e.id, fileChanges: { [file]: { type: 'update', unified_diff: '', move_path: null } } } }) });
        };
        told = true; // 고침은 위에서 저마다 알렸음(실제 Codex 처럼 하나에 한 번)
        next(0);
      } else if (mode === 'late-start' && currentTurn === 'u2') completeAfterSteer = complete;
      else if (asks.length) { started(); askAll(tid, complete); }
      else setTimeout(complete, mode === 'slow-turn' ? 1500 : Number(process.env.FAKE_CODEX_TURN_MS ?? 200));
    };
    const releaseStart = mode === 'late-start' && currentTurn === 'u1' && process.env.FAKE_CODEX_START_RELEASE;
    if (releaseStart) {
      const sendWhenReleased = () => {
        if (fs.existsSync(releaseStart)) sendStart();
        else setTimeout(sendWhenReleased, 10).unref();
      };
      sendWhenReleased();
    } else sendStart();
    if (!told) started();
  }
});

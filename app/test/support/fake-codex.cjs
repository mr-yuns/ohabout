#!/usr/bin/env node
// 가짜 codex app-server: fileChange 하나를 알리고 파일을 고친 뒤 최종 답 "진짜 답" 으로 끝냅니다.
// 멈춤·실패를 흉내 내는 방식(FAKE_CODEX_MODE, 또는 띄울 때마다 FAKE_CODEX_MODE_FILE 의 내용을 읽음):
//   silent-init  initialize 에 답하지 않음 · silent-start thread/start 에 답하지 않음
//   slow-turn    턴이 1.5초 뒤에 끝남(앞 작업이 도는 동안 줄 서 있는 작업을 멈춰 보기)
//   late-start   첫 시작 응답은 FAKE_CODEX_START_RELEASE가 생길 때, 다음 턴의 완료는 후속 입력을 받을 때
//   exit         띄우자마자 끝남(곧바로 쓰면 EPIPE) · fail-start thread/start 에서 stderr 에 까닭을 쓰고 끝남(종료 코드 3)
//   no-clear     thread/start 가 sessionStartSource 칸을 받지 않음(옛 판 흉내)
//   resume-fail  thread/resume 이 세션 없음이 아닌 다른 까닭으로 실패 · sticky 내려놓아도 이어 가기가 새 값을 받지 않음
//   net-open     thread/start 가 네트워크를 연 샌드박스로 엶(관리 설정 등으로 넘긴 값과 다르게 열린 것 흉내)
// 스레드와 이어 가기(실제 app-server 에서 잰 것을 흉내 냄):
//   - 시작할 때 정한 샌드박스·승인 방식을 스레드에 남깁니다(FAKE_CODEX_STATE 파일에 두면 새로 띄운 app-server 도 앎).
//   - 이어 가기(thread/resume): 없는 스레드는 "no rollout found for thread id …". 이 프로세스에 떠 있는 스레드는 넘긴 새 값을 무시하고
//     남은 값을 돌려주며, 떠 있지 않으면(새로 띄웠거나 thread/unsubscribe 뒤) 넘긴 값을 적용합니다. 넘긴 값이 없으면 남은 값 그대로.
//   - 내 설정 읽기(config/read)는 FAKE_CODEX_CONFIG(JSON)를 돌려줍니다. 남은 값이 없고 넘긴 것도 없으면 그 설정, 그것도 없으면 읽기 전용·on-request.
const fs = require('fs'); const path = require('path');
let mode = process.env.FAKE_CODEX_MODE || '';
try { if (process.env.FAKE_CODEX_MODE_FILE) mode = fs.readFileSync(process.env.FAKE_CODEX_MODE_FILE, 'utf8').trim(); } catch {}
if (mode === 'exit') process.exit(0);
const rl = require('readline').createInterface({ input: process.stdin });
rl.on('close', () => process.exit(0));
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
let cwd = process.env.FAKE_CWD;
const stateFile = process.env.FAKE_CODEX_STATE || '';
let config = {};
try { config = JSON.parse(process.env.FAKE_CODEX_CONFIG || '{}'); } catch {}
const load = () => { try { return stateFile ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : mem; } catch { return {}; } };
let mem = {};
const save = (st) => { mem = st; if (stateFile) fs.writeFileSync(stateFile, JSON.stringify(st)); };
const loaded = new Set();
let terminals = (() => { try { return JSON.parse(process.env.FAKE_CODEX_TERMINALS || '[]'); } catch { return []; } })();
let goal = null;
const interrupted = new Set();
let turnSeq = 0;
let completeAfterSteer = null;
const log = (value) => { try { if (process.env.FAKE_CODEX_LOG) fs.appendFileSync(process.env.FAKE_CODEX_LOG, `${value}\n`); } catch {} };
const TYPE = { 'read-only': 'readOnly', 'workspace-write': 'workspaceWrite', 'danger-full-access': 'dangerFullAccess' };

// 넘긴 값으로 정한 샌드박스(넘긴 것이 없으면 null)
function asked(p = {}) {
  const c = p.config || {};
  if (p.sandbox) return { sandbox: { type: TYPE[p.sandbox], writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false }, profile: null };
  if (c.default_permissions === 'ohabout') {
    const write = c.permissions?.ohabout?.filesystem?.[':project_roots']?.['.'] === 'write';
    return { sandbox: write ? { type: 'workspaceWrite', writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: true, excludeSlashTmp: true } : { type: 'readOnly', networkAccess: false }, profile: { id: 'ohabout', extends: null } };
  }
  return null;
}
const reply = (id, t, tid) => out({ id, result: { thread: { id: tid }, sandbox: t.sandbox, approvalPolicy: t.approvalPolicy, approvalsReviewer: t.approvalsReviewer || 'user', activePermissionProfile: t.profile } });

rl.on('line', (l) => {
  const m = JSON.parse(l);
  if (process.env.FAKE_CODEX_WIRE && ['config/read', 'thread/start', 'thread/resume', 'turn/start'].includes(m.method)) {
    fs.appendFileSync(process.env.FAKE_CODEX_WIRE, JSON.stringify({ method: m.method, params: m.params }) + '\n');
  }
  if (m.method === 'initialize' && mode !== 'silent-init') out({ id: m.id, result: { userAgent: process.env.FAKE_CODEX_AGENT || '' } });
  // 내 설정 읽기(내 AI 대화). FAKE_CODEX_CONFIG_FILE 이 있으면 읽을 때마다 그 파일을 봄(시험 도중 config.toml 을 고친 것처럼)
  if (m.method === 'config/read' && mode !== 'silent-init') {
    try { if (process.env.FAKE_CODEX_CONFIG_FILE) config = JSON.parse(fs.readFileSync(process.env.FAKE_CODEX_CONFIG_FILE, 'utf8')); } catch {}
    out({ id: m.id, result: { config, origins: {} } });
  }
  if (m.method === 'thread/start' && mode === 'silent-start') return;
  if (m.method === 'thread/start' && mode === 'fail-start') {
    process.stderr.write('error: config.toml 을 읽지 못함 token=ghp_abcdefghijklmnopqrstuvwxyz0123456789\n');
    process.exit(3);
  }
  if (m.method === 'thread/start' && mode === 'no-clear' && m.params.sessionStartSource) return void out({ id: m.id, error: { code: -32602, message: 'Invalid params: unknown field `sessionStartSource`' } });
  if (m.method === 'thread/start') {
    const st = load();
    const tid = `t${Object.keys(st).length + 1}`;
    const a = asked(m.params) || { sandbox: { type: TYPE[config.sandbox_mode] || 'readOnly', networkAccess: false }, profile: null };
    if (mode === 'net-open') a.sandbox = { ...a.sandbox, networkAccess: true };
    st[tid] = { ...a, approvalPolicy: m.params.approvalPolicy || config.approval_policy || 'on-request', approvalsReviewer: m.params.approvalsReviewer, source: m.params.sessionStartSource || null };
    save(st);
    loaded.add(tid);
    reply(m.id, st[tid], tid);
  }
  if (m.method === 'thread/resume') {
    const st = load();
    const tid = m.params.threadId;
    if (mode === 'resume-fail') return void out({ id: m.id, error: { code: -32603, message: 'failed to load rollout: database is locked' } });
    if (!st[tid]) return void out({ id: m.id, error: { code: -32600, message: `no rollout found for thread id ${tid}` } });
    if (!loaded.has(tid) && mode !== 'sticky') {
      const a = asked(m.params);
      st[tid] = { ...st[tid], ...(a || {}), ...(m.params.approvalPolicy ? { approvalPolicy: m.params.approvalPolicy } : {}), ...(m.params.approvalsReviewer ? { approvalsReviewer: m.params.approvalsReviewer } : {}) };
      save(st);
      loaded.add(tid);
    }
    reply(m.id, st[tid], tid);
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
  if (m.method === 'thread/unsubscribe') { loaded.delete(m.params.threadId); out({ id: m.id, result: {} }); }
  if (m.method === 'thread/name/set') out({ id: m.id, result: {} });
  // 3차 묶음의 실험 API(실제 app-server 0.165 를 빈 CODEX_HOME 에서 잰 응답 모양): 계획 모드 목록·백그라운드 터미널·목표
  if (m.method === 'collaborationMode/list') return void out({ id: m.id, result: { data: [{ name: 'Plan', mode: 'plan', model: null, reasoning_effort: 'medium' }, { name: 'Default', mode: 'default', model: null, reasoning_effort: null }] } });
  if (m.method === 'thread/loaded/list') return void out({ id: m.id, result: { data: [...loaded], nextCursor: null } });
  if (m.method === 'thread/backgroundTerminals/list') return void out({ id: m.id, result: { data: terminals.map((t) => ({ ...t, cwd })), nextCursor: null } });
  if (m.method === 'thread/backgroundTerminals/terminate') { const before = terminals.length; terminals = terminals.filter((t) => t.processId !== m.params.processId); return void out({ id: m.id, result: { terminated: terminals.length < before } }); }
  if (m.method === 'thread/backgroundTerminals/clean') { terminals = []; return void out({ id: m.id, result: {} }); }
  if (m.method === 'thread/goal/set') { goal = { threadId: m.params.threadId, objective: m.params.objective, status: m.params.status || 'active', tokenBudget: null, tokensUsed: 0, timeUsedSeconds: 0, createdAt: 1, updatedAt: 1 }; out({ id: m.id, result: { goal } }); return void out({ method: 'thread/goal/updated', params: { threadId: m.params.threadId, turnId: null, goal } }); }
  if (m.method === 'thread/goal/get') return void out({ id: m.id, result: { goal } });
  if (m.method === 'thread/goal/clear') { goal = null; out({ id: m.id, result: { cleared: true } }); return void out({ method: 'thread/goal/cleared', params: { threadId: m.params.threadId } }); }
  // 계획 모드 차례(collaborationMode.mode = plan): 계획 항목(plan)을 알리고 끝냄. 받은 협업 모드는 FAKE_CODEX_TURNS 파일에 차례대로 적음
  if (m.method === 'turn/start' && process.env.FAKE_CODEX_TURNS) fs.appendFileSync(process.env.FAKE_CODEX_TURNS, `${JSON.stringify({ collab: m.params.collaborationMode || null, text: m.params.input?.[0]?.text || '', approvalPolicy: m.params.approvalPolicy || null, sandboxPolicy: m.params.sandboxPolicy || null })}\n`);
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
    const st = load();
    if (st[tid] && m.params.approvalPolicy) { st[tid].approvalPolicy = m.params.approvalPolicy; save(st); } // 턴의 값은 다음 턴에도 남음
    const sendStart = () => {
      log('start');
      out({ id: m.id, result: { turn: { id: currentTurn } } });
      out({ method: 'turn/started', params: { threadId: tid, turn: { id: currentTurn } } });
      const complete = () => {
        if (interrupted.has(currentTurn)) return;
        fs.writeFileSync(path.join(cwd, 'a.txt'), 'new');
        if (mode === 'edit-finish') out({ method: 'item/completed', params: { threadId: tid, item: { type: 'fileChange', id: 'f1', status: 'completed' } } });
        out({ method: 'item/completed', params: { threadId: tid, item: { type: 'agentMessage', id: 'm1', text: '진짜 답' } } });
        out({ method: 'turn/completed', params: { threadId: tid, turn: { id: currentTurn, status: 'completed' } } });
      };
      if (mode === 'late-start' && currentTurn === 'u2') completeAfterSteer = complete;
      else setTimeout(complete, mode === 'slow-turn' ? 1500 : 200);
    };
    const releaseStart = mode === 'late-start' && currentTurn === 'u1' && process.env.FAKE_CODEX_START_RELEASE;
    if (releaseStart) {
      const sendWhenReleased = () => {
        if (fs.existsSync(releaseStart)) sendStart();
        else setTimeout(sendWhenReleased, 10).unref();
      };
      sendWhenReleased();
    } else sendStart();
    out({ method: 'item/started', params: { threadId: tid, item: { type: 'fileChange', id: 'f1', changes: [{ path: 'a.txt', kind: { type: 'update' }, diff: '@@\n-old\n+new' }] } } });
  }
});

// /loop 로 예약이 남은 Claude 세션의 시험 틀: 가짜 SDK(예약 목록·울림·승인 방식 바꾸기)와 조정부·홈 대화. 실제 AI 를 부르지 않아요.
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentChats } from '../../electron/agentChats.mjs';
import { runClaude, setClaudeDepsForTest } from '../../electron/ai/claude.mjs';
import { Orchestrator } from '../../electron/orchestrator.mjs';
import { SoloStore } from '../../electron/soloStore.mjs';
import { Workspaces } from '../../electron/workspace.mjs';
import { FakeServer, fakeDisk } from './flowHarness.mjs';

export const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
export const LOOP = { id: 'c1', schedule: '*/5 * * * *', recurring: true, prompt: '배포를 확인해' };

/** 가짜 Claude Code 하나하나가 made 에 쌓여요. crons: 지금 남은 예약, hold: 내 말에 답하지 않고 차례를 도는 채로 둠, refuse(mode): 승인 방식 바꾸기를 거절 */
export function fakeLoop({ crons = [LOOP], refuse = () => false } = {}) {
  const made = [];
  const state = { crons, hold: false, refuse };
  const query = ({ prompt, options }) => {
    const sid = options.resume || `0000000${made.length + 1}-0000-4000-8000-000000000000`;
    const out = [];
    let wake = null;
    const emit = (m) => { out.push({ session_id: sid, ...m }); wake?.(); };
    const hook = async (name, input) => (await options.hooks[name]?.[0]?.hooks[0]({ hook_event_name: name, ...input }, undefined, {})) || {};
    const result = (extra) => emit({ type: 'result', subtype: 'success', result: '답', queued_turn_count: 0, user_message_uuids: [], ...extra });
    const q = {
      options, sid, closed: false, mode: options.permissionMode, model: options.model, effort: options.effort, asked: [], prompts: 0, stopped: [],
      async *[Symbol.asyncIterator]() { for (;;) { if (out.length) { yield out.shift(); continue; } if (q.closed) return; await new Promise((r) => { wake = r; }); wake = null; } },
      interrupt: async () => { result({ subtype: 'error_during_execution' }); },
      setModel: async (m) => { q.model = m; },
      setPermissionMode: async (m) => { q.asked.push(m); if (state.refuse(m)) throw new Error('refused'); q.mode = m; },
      applyFlagSettings: async (s) => { if (s.effortLevel) q.effort = s.effortLevel; },
      stopTask: async (id) => { q.stopped.push(id); throw new Error(`No task found with ID: ${id}`); },
      close: () => { q.closed = true; wake?.(); },
      finish: async () => { await hook('Stop', { session_crons: state.crons }); result({ user_message_uuids: [q.last] }); },
      hook,
      emit,
      /** 예약이 울림 → 'closed' | 'blocked' | 'ran'(차례가 시작됨). half: 끝나지 않은 채로 둠, cron: 여럿이면 시각이 겹쳐 한 말로 이어 옴, source: 훅에 실리는 값(2.1.352 는 싣지 않음), blocked: 막혔을 때 뒤따라 오는 메시지 */
      fire: async ({ half = false, cron = state.crons[0], source = undefined, blocked = [] } = {}) => {
        if (q.closed) return 'closed';
        const r = await hook('UserPromptSubmit', { prompt: [cron].flat().map((c) => c.prompt).join('\n'), ...(source ? { source } : {}) });
        q.told = r.hookSpecificOutput?.additionalContext || '';
        if (q.closed) return 'closed';
        if (r.decision === 'block') { for (const m of blocked) emit(m); return 'blocked'; }
        emit({ type: 'assistant', message: { content: [{ type: 'text', text: '확인했어요' }] } });
        if (half) return 'ran';
        await hook('Stop', { session_crons: state.crons });
        result({ result: '확인했어요' });
        return 'ran';
      },
    };
    (async () => { for await (const m of prompt) { q.last = m.uuid; q.prompts += 1; q.blocked = (await hook('UserPromptSubmit', { prompt: [m.message?.content ?? ''].flat().map((b) => b.text ?? b).join('\n') })).decision === 'block'; if (!state.hold) await q.finish(); } q.close(); })();
    made.push(q);
    return q;
  };
  return { query, made, state };
}

/** desk: 1번 방에 작업 공간을 열 수 있게 함(openDesk 가 Claude 로 엶) */
export function startLoop({ room = {}, prefs = {}, live = {}, desk = false, ...fake } = {}) {
  const sdk = fakeLoop(fake);
  const restore = setClaudeDepsForTest({ query: sdk.query, locate: async () => '/fake/claude', userMode: () => '', chrome: () => false, summariesUnset: () => false });
  const home = mkdtempSync(join(tmpdir(), 'loop-'));
  const me = { id: 1, name: '윤시험', email: 'me@test.local' };
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: 1, name: me.name, ai: 'claude' }], flow: false, title: '시험' });
  const ref = join(home, 'ref');
  mkdirSync(ref);
  const disk = fakeDisk(desk ? { room, folder: ref } : { room });
  const workspaces = desk ? new Workspaces({ root: () => join(home, 'workspaces'), server: () => 'http://test.local', userId: () => 1 }) : undefined;
  const store = new SoloStore(join(home, 'solo-meta'));
  store.setScope('http://test.local', 1);
  const allowed = new Set(['claude', 'codex']);
  const allow = (ai) => allowed.has(ai);
  const api = { listClaude: async () => [], claudeInfo: async () => null, claudeMessages: async () => [], listCodex: async () => [], codexThread: async () => null, codexTurns: async () => ({ turns: [], cursor: null }), claudeElsewhere: async () => [] };
  const cleaned = [];
  const orch = new Orchestrator({ connection: server.connect(me), askApproval: async () => 'deny', deviceId: 'd1', liveDelay: 5, stuckGraceMs: 80, undoDir: join(home, 'undo'),
    deps: { codexOwn: async () => '', store: disk.store, logs: disk.logs, ...(workspaces ? { workspaces } : {}), sessionApi: { claudeTitle: async () => '' }, localAgentAllowed: allow, runners: { claude: (o) => runClaude(o), codex: async () => ({ text: '답' }) }, codexApi: { clean: async (tid) => { cleaned.push(tid); return { ended: [], all: true }; } },
      solo: { store, api, chats: new AgentChats(join(home, 'chats')), home, localAgentAllowed: allow, confirm: async () => ({ ok: true }), roomTitle: () => '' } } });
  Object.assign(orch.claudeLive, { idleMs: 0, ...live });
  const logs = [];
  orch.on('error', (scope, e) => logs.push([scope, { type: 'failed', error: String(e?.message || e) }]));
  orch.on('log', (scope, e) => logs.push([scope, e]));
  orch.prefs = () => prefs;
  orch.setUser(me);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true } });
  const say = async (key, text) => orch.solo.chat(await orch.solo.prepare(key), text);
  let n = 0;
  /** 홈 대화를 하나 만들고 말을 보냄. wait: 답까지 기다림 */
  const talk = async (options, { wait = true, hold = sdk.state.hold } = {}) => {
    sdk.state.hold = hold;
    const dir = join(home, `w${++n}`);
    mkdirSync(dir);
    const key = await orch.solo.create('claude', dir);
    if (options) store.put(key, { options });
    const count = sdk.made.length;
    const said = say(key, '반복해 줘');
    if (wait) await said;
    else { said.catch(() => {}); for (let i = 0; i < 100 && !sdk.made[count]?.prompts; i += 1) await tick(); }
    return key;
  };
  const pick = async (key, options) => { store.put(key, { options }); await orch.applyOptions('claude', null, key); }; // 이 대화에서 고름(main.mjs applyPicked)
  const openDesk = () => workspaces.open(1, { folder: ref, platform: 'claude', title: '시험' });
  return { ...sdk, openDesk, orch, server, store, logs, prefs, disk, allowed, cleaned, say, talk, pick, done: () => { orch.stop(); orch.claudeLive.closeAll(); restore(); } };
}

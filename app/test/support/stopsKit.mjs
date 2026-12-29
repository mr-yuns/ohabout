// 멈추는 것을 세고 묻는 시험들이 함께 쓰는 틀: main.mjs 의 끄기·업데이트 조각과, 실제 조정부 + 실제 CodexCommands + 가짜 app-server. 실제 AI 를 부르지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CodexCommands } from '../../electron/ai/codexCommands.mjs';
import * as dialogs from '../../electron/dialogText.mjs';
import { aiBusy, comesBack, quitPlan } from '../../electron/quitPlan.mjs';
import { startLoop } from './loopHarness.mjs';

export const main = readFileSync(new URL('../../electron/main.mjs', import.meta.url), 'utf8');
export const cut = (from, to) => { const i = main.indexOf(from), j = main.indexOf(to, i + 1); assert.ok(i >= 0 && j > i, `${from} … ${to}`); return main.slice(i, j); };
export const tick = (ms = 5) => new Promise((r) => { setTimeout(r, ms); });
export const gate = () => { let open; const p = new Promise((r) => { open = r; }); return { p, open }; };
export const soon = (p, ms = 500) => Promise.race([p, tick(ms).then(() => '아직 묻는 중')]); // 창을 더 띄우고 멈춰 있으면 시험이 매달리지 않고 떨어지게
export const rng = (s) => () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
export const WORK = [{ roomId: 1, title: '결제', running: '', edits: 0, queued: 0, tasks: 2, repeats: 0, jobs: [] }];

/** busy: 하던 일 · left: 사라질 것 · app: 덮어쓸 앱 동작 · closing: 닫으라고 한 대화상자가 실제로 닫힐 때까지 */
export function quitKit(wait, busy = WORK, { left = {}, app = {}, visible = () => true, closing = () => Promise.resolve() } = {}) {
  const log = [], handlers = {}, shown = [], boxes = [];
  const env = {
    app: { on: (n, f) => { handlers[n] = f; }, quit: () => { const e = { no: false, preventDefault() { this.no = true; } }; handlers['before-quit'](e); if (!e.no) log.push('꺼짐'); }, exit: () => log.push('바로 꺼짐'), ...app },
    orchestrator: { busyNow: () => wait().then(() => busy), stopForQuit: async () => {}, whenIdle: () => new Promise(() => {}) },
    dialog: { showMessageBox: (...a) => new Promise((r) => { const o = a.at(-1); shown.push({ message: o.message, sheet: a.length > 1, open: true, answer: (n) => { me.open = false; r({ response: n }); } }); const me = shown.at(-1); o.signal?.addEventListener('abort', () => { void closing().then(() => me.answer(o.cancelId)); }); }) },
    win: { isDestroyed: () => false, isVisible: visible, isMinimized: () => false },
    appLog: { warn() {}, info() {} }, devEnv: () => '', leftovers: () => left, hasLeftovers: dialogs.hasLeftovers, usageUpload: { flush: async () => {} }, keepsDone: async () => {}, keepPurge: { logoutAll: async () => {} },
    reopen: { cancel: () => log.push('다시 열기 취소'), relaunch() {} }, armQuitDeadline() {}, finishQuit() {}, confirmBox: (o) => new Promise((r) => { const me = { message: o.message, open: true, answer: (ok) => { me.open = false; r({ ok }); } }; boxes.push(me); o.signal?.addEventListener('abort', () => me.answer(false)); }), setQuitWait() {}, killAll() {}, aiBusy, comesBack, quitPlan, quitAskText: dialogs.quitAskText, busyQuitText: dialogs.busyQuitText, leftoverQuitText: dialogs.leftoverQuitText,
  };
  const code = `let quitReady = false, quitChecking = false, quitDecided = false, quitNow = null, busyAsk = null;
${/^let updateAsk = \w+;/m.exec(main)?.[0] || ''}
${cut('const closingWindows = new Set();', 'const saveScreen =')}
${cut('async function askBusy(', 'const reopen = createReopen')}
${cut('async function confirmQuit()', '// 끄기로 정한 뒤의 마지막 보장')}
${cut('function quitAgain()', '// 메인 프로세스가 다른 길로 끝날 때')}
${cut('const SIGNAL_EXIT_MS', 'const QUIT_SIGNALS')}
return { askBusy, onQuitSignal, closingWindows };`;
  return { ...new Function(...Object.keys(env), code)(...Object.values(env)), quit: env.app.quit, win: env.win, log, shown, boxes };
}

export const live = (name, fn) => test(name, async () => {
  const s = startLoop({ desk: true, crons: [] }), alive = setInterval(() => {}, 200); // 기다림의 시계는 앱을 붙들지 않아 시험이 대신 붙듦
  try { await s.openDesk(); await fn(s); } finally { clearInterval(alive); for (const x of s.orch.termTimers.values()) clearTimeout(x); s.done(); }
});
export const states = (orch, scope = 1) => Object.fromEntries((orch.termBoards.get(scope) || []).map((x) => [x.id, x.state]));
export const said = (orch, scope = 1) => orch.logs.readLog(scope).filter((e) => e.auto && e.type === 'session').map((e) => e.autoTask);
export const folder = () => mkdtempSync(join(tmpdir(), 'race-'));
/** run: 지금 도는 명령. read(스레드): 목록 답을 늦추거나 던지게. narrow: 이것을 고른 방식보다 넓게 띄웠다고 봄 */
export function codex(orch) {
  const run = new Map(), x = { read: async () => {}, wide: new Set() }; let no = 0;
  const host = new CodexCommands(async (method, p) => {
    if (/list$/.test(method)) { const data = [...run].filter(([, c]) => c.tid === p.threadId).map(([id, c]) => ({ processId: c.pid, itemId: id, command: `run ${id}` })); await x.read(p.threadId); return { data }; }
    const hit = [...run].find(([, c]) => c.pid === p.processId);
    return { terminated: hit ? run.delete(hit[0]) : false };
  });
  const row = (tid, r) => ({ id: `${tid}.${r.processId}`, title: r.command, item: r.itemId, turn: host.threads.get(tid)?.get(r.itemId)?.turn });
  Object.assign(orch.codexApi, {
    running: () => [...host.threads.keys()], owners: (tid) => host.owners(tid), turns: () => [...host.turning.values()], give: (tid, by) => host.give(tid, by), unfinished: (tid, mine) => host.unfinished(tid, mine),
    terminals: async (tid, mine = () => true) => { try { return (await host.list(tid)).filter((r) => mine(host.owner(tid, r.itemId))).map((r) => row(tid, r)); } catch { return null; } },
    clean: async (tid, mine) => { const ended = [], all = await host.endAll(tid, { always: true, ended, mine }); return { ended: ended.map((r) => ({ ...row(tid, r), scope: r.scope, turn: r.turn })), all }; },
    wouldStop: async (tid, pick) => (await host.wider(host.idle((id) => id === tid), pick, { strict: true })).length,
    terminate: async (tid, id) => { const r = (await host.list(tid)).find((y) => `${tid}.${y.processId}` === id); return r ? host.end(tid, r) : false; },
  });
  return Object.assign(x, { host, run,
    start: (tid, id, scope = 1, from = {}) => { const pid = String(no += 1); host.note('item/started', { threadId: tid, item: { id, type: 'commandExecution' } }); host.from(tid, id, { access: {}, ...from, scope: orch.codexBy(scope) }); run.set(id, { tid, pid }); return `${tid}.${pid}`; },
    end: (tid, id, tell = true) => { run.delete(id); if (tell) host.note('item/completed', { threadId: tid, item: { id, type: 'commandExecution' } }); } });
}

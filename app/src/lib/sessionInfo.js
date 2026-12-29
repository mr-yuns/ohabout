// 세션 정보 칸(Claude·Codex 앱의 세션 정보 칸처럼)의 구획별 자료를 만드는 순수 함수. 플랫폼이 이미 준 것과 ohabout 이 이미 가진 것만 씁니다.
//   컨텍스트: 답마다 실행부가 준 usage(used·window) · 커넥터: "/" 목록의 MCP 서버(실행부가 알려 준 상태)
//   결과물: 기록·진행의 고친 파일(diff 조각)과 답 끝에 견준 바뀐 파일(changed) · 변경 사항·환경: 메인이 그 폴더에서 읽은 git 정보
//   백그라운드 작업: 보조 AI 칸(group 'agent')과 백그라운드 명령(bg), 실행부가 알려 준 작업 상태(task)
// 시험: test/sessionInfo.test.mjs
import { addFileLines, entryParts, shownFileLines } from './aiParts.js';
import { isAcpPlatform } from '../../electron/agentPlatforms.mjs';
import { usageLine, usagePercent, usageTone } from './aiUsage.js';
import { taskTail } from './aiTasks.js';
import { t } from '../../core/i18n/index.mjs';
import { stepLabel } from '../../electron/ai/toolSteps.mjs';

// routine: 예약 작업(홈의 내 대화에만 보임)
export const INFO_SECTIONS = ['env', 'context', 'connectors', 'outputs', 'changes', 'tasks', 'routine'];
export const LIST_FIRST = 5; // 구획 목록에 처음 보이는 수(나머지는 더 보기)

/** 플랫폼별로 알려 주는 구획(알려 주지 않는 구획은 "이 AI는 알려 주지 않아요." 한 줄). */
// ACP 에이전트(Cursor·Copilot 등)는 MCP 서버 목록을 알려 주지 않아(ACP 표준에 그 요청이 없음) 커넥터 구획에 "지원하지 않아요" 한 줄만 둡니다.
export function sectionSupport(ai) {
  return { env: true, context: true, connectors: !isAcpPlatform(ai), outputs: true, changes: true, tasks: ai === 'claude' ? 'full' : 'agents' };
}

/** 컨텍스트: 가장 최근 답의 usage(일하는 중이면 진행의 마지막 값 없이 최근 답). 모르면 null. */
export function contextOf(entries) {
  const last = [...(entries || [])].reverse().find((e) => e?.type === 'ai' && e.usage);
  if (!last?.usage?.window) return null;
  const u = last.usage;
  return { pct: usagePercent(u), used: Number(u.used) || 0, window: Number(u.window) || 0, line: usageLine(u), tone: usageTone(u) };
}

/** 커넥터: "/" 목록의 MCP 서버 항목 → [{ name, status, desc, bad }] (연결 안 된 것을 앞에) */
export function connectorsOf(items) {
  const bad = (s) => s === 'failed' || s === 'needs-auth';
  return (items || []).filter((i) => i?.kind === 'server').map((i) => ({ name: i.name, status: i.status || '', desc: i.desc || '', bad: bad(i.status) }))
    .sort((a, b) => Number(b.bad) - Number(a.bad));
}

const all = (entries, live) => [...(entries || []).flatMap((e) => [...entryParts(e).map((p) => ({ p, at: e.at })), ...(e.changed || []).map((p) => ({ p, at: e.at }))]), ...((live?.parts) || []).map((p) => ({ p, at: '' }))];
const baseName = (f) => String(f || '').split('/').filter(Boolean).pop() || String(f || '');

/**
 * 결과물: AI 가 만들거나 고친 파일(최근 것부터, 같은 파일은 한 번). path 가 있으면 미리보기로 엽니다.
 * → [{ file(이름), dir(그 파일이 있는 폴더 이름), path, created, added, removed }]
 */
export function outputsOf(entries, live) {
  const seen = new Map();
  for (const { p } of all(entries, live)) {
    if (p?.kind !== 'diff' || p.sub || p.hidden) continue;
    const key = p.path || p.file;
    if (!key) continue;
    const prev = seen.get(key);
    seen.delete(key);
    seen.set(key, { file: baseName(p.file || p.path), dir: baseName(String(p.path || '').split('/').slice(0, -1).join('/')), path: p.path || '', ...addFileLines(prev, p) });
  }
  return [...seen.values()].map(shownFileLines).reverse();
}

/**
 * 백그라운드 작업: 보조 AI(Task·Agent, Codex 의 협업 에이전트)와 백그라운드 명령. now 로 경과 시간을 셉니다.
 * level: 실행부가 알려 준 지금 도는 작업 전체(배열이면 그것이 기준, #4).
 *   Claude 는 열어 둔 세션의 background_tasks_changed, Codex 는 thread/backgroundTerminals/list 입니다.
 *   이 목록이 있으면 도는 작업은 이 목록뿐이고, 기록의 칸에서 "도는 중"으로 남은 것은 끝난 것으로 봅니다(답이 끝난 뒤 온 끝남 알림은 기록에 남지 않음).
 * → { running: [...], ended: [...] } 한 건: { id, kind: 'agent'|'shell'|'monitor'|'workflow'|'other', title, note, state, ms, taskId }
 */
export function tasksOf(entries, live, now = Date.now(), level = null) {
  const map = new Map();
  const known = Array.isArray(level);
  // level: 작업판(extra.tasks, electron/ai/taskBoard.mjs) — 상태가 있는 칸(끝난 것 포함). 상태 칸이 없으면(옛 모양) 도는 작업으로 봅니다.
  const board = known ? level.filter((t) => t && t.id) : [];
  const onBoard = new Set(board.map((t) => t.id));
  const alive = new Set(board.filter((t) => !t.state || ['running', 'waiting', 'paused'].includes(t.state)).map((t) => t.id));
  for (const { p } of all(entries, live)) {
    if (p?.kind !== 'tool' || !(p.group === 'agent' || p.bg)) continue;
    let state = p.task?.state || (p.status === 'running' ? 'running' : p.status === 'error' ? 'failed' : p.status === 'stopped' ? 'stopped' : 'completed');
    if (known && p.task?.id && onBoard.has(p.task.id)) continue; // 아래 작업판 줄로 보임
    // 백그라운드 명령은 도구 결과("백그라운드에서 돌아요")가 오면 도구 칸이 끝나므로, 작업 상태를 모르면 돌던 것으로 보지 않습니다.
    let running = state === 'running' && !(p.bg && !p.task && p.status !== 'running');
    if (known && running && p.task?.id && !alive.has(p.task.id)) { running = false; state = 'completed'; }
    const end = p.task?.endedAt || 0;
    const ms = p.stats?.ms || (p.startedAt ? Math.max(0, (end || (running ? now : p.startedAt)) - p.startedAt) : 0);
    map.set(p.id, { id: p.id, kind: p.group === 'agent' ? 'agent' : 'shell', title: p.target || stepLabel(p), note: p.note || '', state: running ? 'running' : state === 'running' ? 'completed' : state, ms, taskId: p.task?.id || '' });
  }
  const list = [...map.values()];
  const SHOWN_STATE = { done: 'completed', limit: 'failed' };
  const levelRows = board.map((t) => {
    const running = alive.has(t.id);
    const ms = t.startedAt ? Math.max(0, ((running ? 0 : t.endedAt) || now) - t.startedAt) : 0;
    return { id: `task:${t.id}`, kind: t.kind || 'shell', title: t.title || '', note: t.kind === 'repeat' ? taskTail(t) : t.summary || t.note || '', state: running ? 'running' : SHOWN_STATE[t.state] || t.state, ms, taskId: t.id };
  });
  return { running: [...levelRows.filter((t) => t.state === 'running'), ...list.filter((t) => t.state === 'running')], ended: [...levelRows.filter((t) => t.state !== 'running'), ...list.filter((t) => t.state !== 'running').reverse()] };
}

/**
 * 변경 사항·환경: 메인이 준 폴더별 git 정보([{ name, path, git: { branch, files, added, removed, more } | null }]) → 화면 줄
 * repo 가 아닌 폴더는 변경 사항에서 빼고 환경에는 이름만.
 */
export function changesOf(folders) {
  return (folders || []).filter((f) => f?.git).map((f) => ({ name: f.name, branch: f.git.branch || '', added: f.git.added || 0, removed: f.git.removed || 0, files: f.git.files || [], more: f.git.more || 0 }));
}
/** "~/work/shop": 홈 폴더는 ~ 로 */
export const shortPath = (p) => String(p || '').replace(/^\/Users\/[^/]+/, '~');
/**
 * 바뀐 파일 한 목록: 이 대화가 고친 파일(결과물)과 git 이 아는 바뀐 파일을 합쳐요(같은 파일은 한 번, 줄 수는 git 것).
 * → { list: [{ key(전체 경로), file, dir, added, removed, created, open(미리보기로 열 경로) }], added, removed, more, git }
 */
export function filesOf(outputs, folders) {
  const map = new Map();
  let more = 0;
  const rest = { added: 0, removed: 0 }; // 목록에 담지 못한 파일의 줄 수(개수 more 와 같은 기준)
  for (const o of outputs || []) map.set(o.path || o.file, { key: o.path || o.file, file: o.file, dir: o.dir, added: o.added, removed: o.removed, created: o.created, open: o.path });
  const git = (folders || []).filter((f) => f?.git);
  for (const f of git) {
    more += f.git.more || 0;
    for (const k of ['added', 'removed']) rest[k] += Math.max(0, (f.git[k] || 0) - (f.git.files || []).reduce((n, x) => n + (x[k] || 0), 0));
    for (const x of f.git.files || []) {
      const key = `${String(f.path || '').replace(/\/$/, '')}/${x.path}`;
      const parts = String(x.path).split('/');
      map.set(key, { ...(map.get(key) || { key, file: parts.pop() || x.path, dir: parts.join('/'), open: '' }), added: x.added || 0, removed: x.removed || 0, created: !!x.untracked || !!map.get(key)?.created });
    }
  }
  const list = [...map.values()];
  return { list, added: list.reduce((n, f) => n + (f.added || 0), rest.added), removed: list.reduce((n, f) => n + (f.removed || 0), rest.removed), more, git: git.length > 0 };
}
export function envOf(folders) {
  return (folders || []).map((f) => ({ name: f.name, path: f.path, branch: f.git?.branch || '', repo: !!f.git }));
}
/**
 * 작업 정보의 폴더 줄: 읽은 폴더들. 다른 앱에서 만들고 여기서 아직 보내지 않은 작업은 폴더를 읽지 않으니(확인받기 전) 아는 주소 하나를 같은 모양으로.
 * null: 읽는 중
 */
export function folderLines(folders, cwd = '') {
  if (folders === null) return null;
  const list = envOf(folders);
  return list.length || !cwd ? list : [{ name: baseName(cwd), path: cwd, branch: '', repo: false }];
}
/** 바뀐 파일 묶음을 보일지: 폴더를 아직 확인하지 않은 작업(다른 앱에서 만들고 여기서 보내지 않음)은 바뀐 것을 몰라 묶음째 두지 않아요 */
export const showsFiles = (folders, list) => folders === null || folders.length > 0 || list.length > 0;
/** 머리 줄에 보일 브랜치: 작업 정보 칸이 읽은 폴더들(gitInfo) 가운데 작업 폴더의 것, 없으면 첫 git 폴더의 것. git 이 아니면 ''. */
export function gitBranchOf(folders, cwd = '') {
  const list = envOf(folders).filter((f) => f.repo);
  return (list.find((f) => cwd && f.path === cwd) || list[0])?.branch || '';
}

/** 경과 시간 글: "12초" · "3분 4초" · "1시간 2분" */
export function elapsed(ms) {
  const s = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  if (s < 60) return t('ai.duration.sec', { s });
  const m = Math.floor(s / 60);
  if (m < 60) return t('ai.duration.min', { m, s: s % 60 });
  return t('ai.duration.hour', { h: Math.floor(m / 60), m: m % 60 });
}

/** 칸 열림·구획 접힘을 이 Mac 에 기억하는 키와 읽기·쓰기 */
export const INFO_OPEN_KEY = 'ohabout:sessionInfoOpen';
export const INFO_FOLD_KEY = 'ohabout:sessionInfoFold';
export function readInfoOpen(storage) { try { return storage?.getItem(INFO_OPEN_KEY) === '1'; } catch { return false; } }
export function writeInfoOpen(storage, open) { try { storage?.setItem(INFO_OPEN_KEY, open ? '1' : '0'); } catch { /* 이번 실행에서만 */ } }
export function readFolds(storage) {
  try { const v = JSON.parse(storage?.getItem(INFO_FOLD_KEY) || '[]'); return new Set(Array.isArray(v) ? v.filter((x) => INFO_SECTIONS.includes(x)) : []); } catch { return new Set(); }
}
export function writeFolds(storage, set) { try { storage?.setItem(INFO_FOLD_KEY, JSON.stringify([...set])); } catch { /* 이번 실행에서만 */ } }

/** 홈 본문에서 세션 정보 칸을 나란히 둘지(dock) 겹쳐 띄울지(overlay): 대화가 최소 너비(SOLO_MIN)를 지킬 수 있으면 나란히. */
export const INFO_PANE_W = 300;
export const CHAT_MIN_HOME = 420; // 채널 옆 칸(작업 공간) 안의 세션 정보 칸이 덮을지(WorkspacePanel)
// 에이전트 작업 칸의 대화 본문 최소 너비(채팅 본문 CHAT_MIN 과 같음). 칸(.desk-view)에는 따로 여백·테두리가 없어 칸 너비가 곧 본문 + 정보 칸이에요.
export const SOLO_MIN = 360;
// 같은 자리에 열리는 칸들의 가장 좁은 너비: 작업 정보 300, 변경 사항(ReviewPane, 끌어 넓힘)·보조 에이전트(AgentPane)·파일(FilePane) 360. 자리가 있으면 더 넓어요(review.css·filePane.css)
const SIDE_PANE_W = { info: INFO_PANE_W, review: 360, agent: 360, file: 360 };
const sideW = (side) => (side ? SIDE_PANE_W[side] || INFO_PANE_W : 0);
export function infoPaneMode(bodyWidth, listWidth = 0, side = 'info') {
  return Math.max(0, Number(bodyWidth) || 0) - (Number(listWidth) || 0) - (sideW(side) || INFO_PANE_W) >= SOLO_MIN ? 'dock' : 'overlay';
}
/**
 * 에이전트 작업 칸 하나의 최소 너비: 대화 본문 최소 + 열어 둔 옆 칸(side: 'info' 작업 정보 · 'review' 변경 사항 · 'agent' 보조 에이전트 · 'file' 파일). 분할 나눔선과 두 책상 사이 경계가 칸을 이보다 좁히지 않아
 * 열린 작업 정보 칸은 늘 대화 옆에 나란히 놓여요(겹쳐 뜨는 것은 창이 모자라 칸이 이 너비를 지키지 못할 때만).
 */
export const soloPaneMin = (side = false) => SOLO_MIN + sideW(side);

import { AGENT_PLATFORMS, isAcpPlatform, isChatPlatform } from '../../electron/agentPlatforms.mjs';
import { sortModels } from '../../electron/aiOptions.mjs';
import { aiCheckLabel } from './format.js';
import { t } from '../../core/i18n/index.mjs';

// 예전에 홈에서 마지막으로 고른 플랫폼을 두던 자리(계정마다 'home:lastAi:<서버·사용자>'). 새 작업은 이제 목록 칩 줄의 차례로 열어서(quickStartPlan)
// 더 쓰지 않지만, 예전 판이 남긴 값을 로그아웃 때 지우도록 이름만 남겨 둡니다(draftKey.js 의 로그아웃 정리).
const LAST_AI_KEY = 'home:lastAi';
export const isLastAiStorageKey = (key) => key === LAST_AI_KEY || key.startsWith(`${LAST_AI_KEY}:`);

/**
 * 새 작업 시작 화면의 플랫폼 고르기에 보일 에이전트(설정 › 에이전트 연결에서 연결한 것만). 대화로 쓰는 것(chat: Claude·Codex·ACP)과
 * 터미널로 여는 것(terminal)으로 나누고, 묶음마다 지금 쓸 수 있는 것을 위로 올립니다(같은 상태끼리는 정해 둔 순서).
 * check: window.room.checkAi() 결과(아직 모르면 null → 빈 목록)
 * → { chat: [{ id, label, maker, connect, ok, note }], terminal: [...] }  note: 쓸 수 없으면 그 까닭(예: '설치 필요')
 */
export function newSessionChoices(check) {
  const out = { chat: [], terminal: [] };
  if (!check) return out;
  for (const p of AGENT_PLATFORMS) {
    const info = check[p.id];
    if (!info?.connected) continue;
    const s = aiCheckLabel(info, p.label);
    (p.connect === 'terminal' ? out.terminal : out.chat).push({ id: p.id, label: p.label, maker: p.maker, connect: p.connect, ok: !!s.ok, note: s.ok ? '' : s.text });
  }
  const usableFirst = (a, b) => Number(b.ok) - Number(a.ok);
  out.chat.sort(usableFirst);
  out.terminal.sort(usableFirst);
  return out;
}

export function homeStartFolder(room, { chooseFolder = false, selectedFolder = '' } = {}) {
  if (selectedFolder) return selectedFolder;
  return chooseFolder ? room.pickFolder() : room.defaultWorkFolder();
}

/** 새 대화에서 고를 모델 목록(대화 화면의 모델 단추와 같은 목록): 'default' 줄은 빼고, 계열끼리 모아 새 버전을 위로. */
export function newSessionModels(list = []) {
  return sortModels(list.map(row => typeof row === 'string'
    ? { id: row, name: row } : { id: row.id || row.value, name: row.name || row.displayName || row.id || row.value }).filter(row => row.id && row.id !== 'default'));
}
/** 따로 고르지 않았을 때의 시작 모델: 이 플랫폼에서 마지막으로 고른 모델(ai:info 의 model)이 이 Mac 의 목록에 있으면 그것, 아니면 ''(맨 위 모델로 보이고 그 모델로 실행, topAiOptions). */
export function newSessionModel(info, models = newSessionModels(info?.models || [])) {
  return info?.model && models.some(row => row.id === info.model) ? info.model : '';
}

/**
 * 새 대화 만들기: [새 작업]의 바로 시작(quickStartPlan), 빈 대화의 폴더 바꾸기가 함께 씁니다.
 * folder: '' 는 기본 작업 폴더, 그 밖에는 고르기 창에서 고른 폴더·최근 폴더. ACP 에이전트는 모델 목록이 없어 모델을 넘기지 않습니다(그 CLI 의 설정을 그대로 씀).
 */
export function createSoloSession(room, ai, folder = '', model = '') {
  return isAcpPlatform(ai) ? room.soloNew(ai, folder) : room.soloNew(ai, folder, model);
}

/**
 * 바로 시작할 폴더(창 없이 시작하므로 폴더 때문에 창을 띄우지 않음). startPlatform·startTerminal 이 받는 인자 모양.
 * ① 설정의 기본 작업 폴더(메인의 defaultWorkFolder 가 지금 쓸 수 있다고 돌려준 값) → {}  ('' 로 만들면 메인이 기본 폴더를 씀)
 * ② 없으면 최근 작업 폴더(solo:list 의 folders: 지금 있는 것만) 첫째 → { selectedFolder }
 * ③ 그것도 없으면 폴더 선택 창을 바로 엶(창의 '다른 폴더 선택'과 같음, 취소하면 아무 일도 없음) → { chooseFolder: true }
 */
export function quickStartFolder(defaultFolder = '', recent = []) {
  if (defaultFolder) return {};
  const first = (recent || []).find((f) => typeof f === 'string' && f);
  return first ? { selectedFolder: first } : { chooseFolder: true };
}

/**
 * [새 작업](목록 위 주 단추·⌄·⌘⇧N·⌘K·홈 대시보드)이 오른쪽 칸에 바로 여는 새 작업의 플랫폼(새 작업 창은 없음, 2026-12-15 소유자 결정).
 * filter: 목록 거르기('' = 전체), check: window.room.checkAi() 결과, order: 왼쪽 목록 칩 줄의 플랫폼 차례(lib/homeAi.js stripOrder).
 * - 거르기로 고른 플랫폼을 쓸 수 있으면 그 플랫폼 → { start, ai, native, pick: false }
 * - '전체'면 칩 줄의 첫 플랫폼(쓸 수 있는 것)으로 열고 시작 화면의 플랫폼 고르기를 펼침 → pick: true
 * - 고른 플랫폼을 쓸 수 없으면(연결 안 됨·로그인·설치 필요) 까닭(note)을 알리고 '전체'처럼 엶
 * - 쓸 수 있는 대화 에이전트가 없으면 터미널로 여는 에이전트, 그것도 없으면 { start: '', note }(부른 쪽이 알리고 에이전트 연결을 엶)
 * start: 'chat' 대화 화면 · 'terminal' 그 CLI 를 터미널 탭으로. native: Claude·Codex(모델을 고름).
 * 폴더는 메인에 물어야 해서(기본 폴더가 지워졌을 수 있음) 부른 쪽이 시작 직전에 quickStartFolder 로 정합니다.
 */
export function quickStartPlan(check, filter = '', order = []) {
  if (!check) return { start: '', note: t('solo.ui.checkingAgents') };
  const { chat, terminal } = newSessionChoices(check);
  const rows = [...chat, ...terminal];
  const plan = (row, pick, note = '') => ({ start: row.connect === 'terminal' ? 'terminal' : 'chat', ai: row.id, native: row.connect === 'native', pick, note });
  let note = '';
  if (filter) {
    const row = rows.find((r) => r.id === filter);
    if (row?.ok) return plan(row, false);
    const label = AGENT_PLATFORMS.find((p) => p.id === filter)?.label || filter;
    note = row ? `${label}: ${row.note}` : t('home.ai.notConnected', { label });
  }
  const usable = chat.filter((r) => r.ok);
  const first = (order || []).map((id) => usable.find((r) => r.id === id)).find(Boolean) || usable[0];
  if (first) return plan(first, true, note);
  const term = terminal.find((r) => r.ok);
  if (term) return plan(term, false, note);
  const blocked = rows[0];
  return { start: '', note: note || (blocked ? `${blocked.label}: ${blocked.note}` : t('solo.ui.noAgents')) };
}

/** [새 작업] 단추에 보일 도착 에이전트: 거르기로 고른 플랫폼을 바로 쓸 수 있으면 그 플랫폼, 아니면 ''(단추 글은 '에이전트 선택'). 눌렀을 때 동작과 같은 계산(quickStartPlan)을 씁니다. */
export function newTaskTarget(check, filter = '') {
  const plan = quickStartPlan(check, filter);
  return filter && plan.start && !plan.pick && plan.ai === filter ? filter : '';
}

/**
 * 왼쪽 목록 칩 줄의 플랫폼 차례(SessionList 의 칩 줄과 같은 계산): 연결해 쓸 수 있는 대화 에이전트를 정해 둔 순서로, 띠에서 뺀 칩(hidden)은 빼고.
 * '전체'에서 [새 작업]을 누르면 이 차례의 첫 플랫폼으로 열어요(quickStartPlan 의 order).
 */
export const STRIP_HIDDEN_KEY = 'home:stripHidden';
export function readStripHidden(storage = globalThis.localStorage) {
  try { return new Set(JSON.parse(storage?.getItem(STRIP_HIDDEN_KEY) || '[]')); } catch { return new Set(); }
}
export function stripOrder(chips = [], hidden = new Set()) {
  return chips.filter((c) => !c.off && !hidden.has(c.id)).map((c) => c.id);
}

// 홈 세션 목록의 탭: '' 전체 · 대화로 쓰는 플랫폼 id(claude·codex·cursor 등). 처음에는 Claude 입니다.
export const HOME_TAB_KEY = 'home:tab';
export function readHomeTab(storage = globalThis.localStorage) {
    try { const v = storage?.getItem(HOME_TAB_KEY); return isChatPlatform(v) ? v : 'claude'; } catch { return 'claude'; } // '전체' 탭은 없어져 기억이 없거나 예전 '전체'면 Claude
}
export function writeHomeTab(tab, storage = globalThis.localStorage) {
  try { storage?.setItem(HOME_TAB_KEY, isChatPlatform(tab) ? tab : 'all'); } catch {}
}

// 에이전트 목록의 너비: 대화 화면의 대화 목록(.sidebar)과 같은 값 하나(--side-w, lib/layout.js 의 sideWidth)를 씁니다.
// 예전에는 이 목록만 따로 끌어 바꾼 너비를 기억했어요(LIST_W_KEY). 이제 쓰지 않으므로 남은 값은 지웁니다.
export const LIST_W_KEY = 'home:listWidth';
export function forgetListWidth(storage = globalThis.localStorage) {
  try { storage?.removeItem(LIST_W_KEY); } catch {}
}


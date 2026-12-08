import { AGENT_PLATFORMS, CHAT_PLATFORM_IDS, isAcpPlatform, isChatPlatform } from '../../electron/agentPlatforms.mjs';
import { sortModels } from '../../electron/aiOptions.mjs';
import { aiCheckLabel } from './format.js';
import { t } from '../../core/i18n/index.mjs';

// 홈의 세션 목록에서 고른 탭(전체·대화로 쓰는 플랫폼 하나)과 새 세션의 처음 플랫폼. 이 Mac 의 이 창에만 둡니다(기본 AI 설정과 따로).
// 홈에서 마지막으로 고른 플랫폼(새 세션의 기본값). 기본 AI 설정과 따로, 이 Mac 의 이 창에만 둡니다.
// 계정마다 따로 두고(scope = 서버·사용자), 로그아웃 때 지웁니다(draftKey.js 의 로그아웃 정리).
export const LAST_AI_KEY = 'home:lastAi';
const lastAiKey = (scope = '') => (scope ? `${LAST_AI_KEY}:${scope}` : LAST_AI_KEY);
export const isLastAiStorageKey = (key) => key === LAST_AI_KEY || key.startsWith(`${LAST_AI_KEY}:`);
export function readLastAi(storage = globalThis.localStorage, scope = '') {
    try { const v = storage?.getItem(lastAiKey(scope)); return isChatPlatform(v) ? v : ''; } catch { return ''; }
}
export function writeLastAi(ai, storage = globalThis.localStorage, scope = '') {
    try { if (isChatPlatform(ai)) storage?.setItem(lastAiKey(scope), ai); } catch {}
}

/** 새 세션의 처음 플랫폼: 기본 AI, 없거나 못 쓰면 홈에서 마지막으로 고른 것, 그것도 못 쓰면 쓸 수 있는 것(플랫폼 목록 순). 쓸 수 있는 것이 없으면 ''. usable(k) → 쓸 수 있는지 */
export function newSessionAi({ last = '', defaultAi = '', usable = () => true }) {
  for (const k of [defaultAi, last]) if (isChatPlatform(k) && usable(k)) return k;
  return CHAT_PLATFORM_IDS.find((k) => usable(k)) || '';
}

/**
 * 새 대화 창에 보일 에이전트(설정 › 에이전트 연결에서 연결한 것만). 대화로 쓰는 것(chat: Claude·Codex·ACP)과
 * 터미널로 여는 것(terminal)으로 나누고, 묶음마다 지금 쓸 수 있는 것을 위로 올립니다(같은 상태끼리는 정해 둔 순서).
 * check: window.room.checkAi() 결과(아직 모르면 null → 빈 목록), query: 찾기칸 글(이름·만든 곳·명령에서 찾음)
 * → { chat: [{ id, label, maker, connect, ok, note }], terminal: [...] }  note: 쓸 수 없으면 그 까닭(예: '설치 필요')
 */
export function newSessionChoices(check, query = '') {
  const out = { chat: [], terminal: [] };
  if (!check) return out;
  const words = String(query || '').normalize('NFC').toLowerCase().split(/\s+/).filter(Boolean);
  for (const p of AGENT_PLATFORMS) {
    const info = check[p.id];
    if (!info?.connected) continue;
    const hay = [p.label, p.maker, p.id, p.cmd].join(' ').toLowerCase();
    if (!words.every((w) => hay.includes(w))) continue;
    const s = aiCheckLabel(info, p.label);
    (p.connect === 'terminal' ? out.terminal : out.chat).push({ id: p.id, label: p.label, maker: p.maker, connect: p.connect, ok: !!s.ok, note: s.ok ? '' : s.text });
  }
  const usableFirst = (a, b) => Number(b.ok) - Number(a.ok);
  out.chat.sort(usableFirst);
  out.terminal.sort(usableFirst);
  return out;
}

/** 새 대화 창을 열 때 처음 고른 에이전트: 기본 AI·마지막으로 고른 것 가운데 쓸 수 있는 것, 없으면 쓸 수 있는 대화 에이전트의 첫째, 그다음 터미널 에이전트의 첫째. */
export function newSessionPick(choices, { preferred = [] } = {}) {
  const ok = [...(choices?.chat || []), ...(choices?.terminal || [])].filter((r) => r.ok);
  for (const id of preferred) if (id && ok.some((r) => r.id === id)) return id;
  return ok[0]?.id || '';
}

export function homeStartFolder(room, { chooseFolder = false, selectedFolder = '' } = {}) {
  if (selectedFolder) return selectedFolder;
  return chooseFolder ? room.pickFolder() : room.defaultWorkFolder();
}

/** 새 대화에서 고를 모델 목록(대화 화면의 모델 단추와 같은 목록): 'default'는 '기본 모델'과 같아 빼고, 계열끼리 모아 새 버전을 위로. */
export function newSessionModels(list = []) {
  return sortModels(list.map(row => typeof row === 'string'
    ? { id: row, name: row } : { id: row.id || row.value, name: row.name || row.displayName || row.id || row.value }).filter(row => row.id && row.id !== 'default'));
}
/** 따로 고르지 않았을 때의 시작 모델: 설정 › 에이전트 연결의 기본 모델(ai:info 의 model)이 이 Mac 의 목록에 있으면 그것, 아니면 ''(기본 모델). */
export function newSessionModel(info, models = newSessionModels(info?.models || [])) {
  return info?.model && models.some(row => row.id === info.model) ? info.model : '';
}

/**
 * 새 대화 만들기: 새 대화 창의 [대화 시작], 거르기로 고른 플랫폼의 바로 시작, 빈 대화의 폴더 바꾸기가 함께 씁니다.
 * folder: '' 는 기본 작업 폴더, 그 밖에는 고르기 창에서 고른 폴더·최근 폴더. ACP 에이전트는 모델 목록이 없어 모델을 넘기지 않습니다(그 CLI 의 설정을 그대로 씀).
 */
export function createSoloSession(room, ai, folder = '', model = '') {
  return isAcpPlatform(ai) ? room.soloNew(ai, folder) : room.soloNew(ai, folder, model);
}

/**
 * 바로 시작할 폴더(창 없이 시작하므로 폴더 때문에 창을 띄우지 않음). 새 대화 창의 [대화 시작]과 같은 인자 모양(startPlatform·startTerminal 이 받음).
 * ① 설정의 기본 작업 폴더(메인의 defaultWorkFolder 가 지금 쓸 수 있다고 돌려준 값) → {}  ('' 로 만들면 메인이 기본 폴더를 씀)
 * ② 없으면 새 대화 창의 최근 폴더(solo:list 의 folders: 지금 있는 것만) 첫째 → { selectedFolder }
 * ③ 그것도 없으면 폴더 선택 창을 바로 엶(창의 '다른 폴더 선택'과 같음, 취소하면 아무 일도 없음) → { chooseFolder: true }
 */
export function quickStartFolder(defaultFolder = '', recent = []) {
  if (defaultFolder) return {};
  const first = (recent || []).find((f) => typeof f === 'string' && f);
  return first ? { selectedFolder: first } : { chooseFolder: true };
}

/**
 * 에이전트 목록에서 '새 대화'를 눌렀을 때 창 없이 바로 시작할지.
 * filter: 목록 거르기('' = 전체 에이전트), check: window.room.checkAi() 결과, last: 마지막에 쓴 에이전트(거르기가 전체일 때만 씀).
 * → { dialog: true, note } 새 대화 창을 띄움(note 가 있으면 까닭을 알림) | { start: 'chat'|'terminal', ai } 바로 시작
 * 폴더는 메인에 물어야 해서(기본 폴더가 지워졌을 수 있음) 부른 쪽이 시작 직전에 quickStartFolder 로 정합니다.
 */
export function quickStartPlan(check, filter = '', last = '') {
  // 거르기가 '전체'면 마지막에 쓴 에이전트로 바로 시작합니다(그 에이전트를 지금 쓸 수 있을 때만. 아니면 고르는 창).
  if (!filter && last && check) {
    // '전체'에서는 대화 에이전트만 바로 시작합니다(터미널 에이전트는 어떤 폴더에서 열지 정하는 창을 거침).
    const { chat } = newSessionChoices(check);
    if (chat.some((r) => r.id === last && r.ok)) return quickStartPlan(check, last);
  }
  if (!filter) return { dialog: true, note: '' };
  const platform = AGENT_PLATFORMS.find((p) => p.id === filter);
  const label = platform?.label || filter;
  if (!check) return { dialog: true, note: '' }; // 연결을 확인하는 중: 창이 "확인하고 있어요"를 보이고, 오면 고른 것을 정함
  const { chat, terminal } = newSessionChoices(check);
  const row = [...chat, ...terminal].find((r) => r.id === filter);
  if (!row) return { dialog: true, note: t('home.ai.notConnected', { label }) };
  if (!row.ok) return { dialog: true, note: `${label}: ${row.note}` };
  return { start: row.connect === 'terminal' ? 'terminal' : 'chat', ai: filter, native: row.connect === 'native' };
}

/** [새 작업] 단추에 보일 도착 에이전트: quickStartPlan 이 바로 시작한다고 한 에이전트, 창을 띄울 거면 ''(단추 글은 '에이전트 선택'). 단추 글과 눌렀을 때 동작이 늘 같게 같은 계산을 씁니다. */
export function newTaskTarget(check, filter = '', last = '') {
  const plan = quickStartPlan(check, filter, last);
  return plan.start ? plan.ai : '';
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


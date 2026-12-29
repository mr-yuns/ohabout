// 이 Mac의 계정·창별 배치만 저장합니다. 터미널 프로세스, 출력, 입력, 폴더 경로는 저장하지 않습니다.
import { parseSolo } from '../../electron/soloScope.mjs';
import { isChatPlatform, isTerminalPlatform, platformName } from '../../electron/agentPlatforms.mjs';
import { initialDesk } from './sessionDesk.js';
import { t } from '../../core/i18n/index.mjs';
import { branch, isBranch, splitRatio } from './sessionTree.js';

const PREFIX = 'sessionDesk:v1:';
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const modes = ['shell', 'claude', 'codex', 'resume', 'agent']; // agent: 터미널로 여는 에이전트(Aider·Amp 등, 탭의 agent 에 플랫폼 id)
const scopeOf = value => ((Number.isSafeInteger(value) && value > 0) || parseSolo(value)) ? value : null;

export const deskAccountPrefix = (server, userId) => server && userId ? `${PREFIX}${encodeURIComponent(server)}:${userId}:` : '';
export function deskStorageKey(server, userId, windowRoomId) {
  const account = deskAccountPrefix(server, userId);
  return account ? account + (windowRoomId || 'main') : '';
}
export const isDeskStorageKey = key => key.startsWith(PREFIX);

// 디스크에서 읽은 트리가 손상됐으면 이미 검증한 1~2칸 배치로 복구합니다.
function savedLayout(input, ids) {
  const seen = new Set();
  const branches = new WeakSet();
  const panes = [];
  let malformed = false;
  function visit(node, depth) {
    if (malformed) return null;
    if (depth > 256 || panes.length >= 4096 || (node !== null && typeof node === 'object' && !isBranch(node))) {
      malformed = true;
      return null;
    }
    if (isBranch(node)) {
      if (branches.has(node)) { malformed = true; return null; }
      branches.add(node);
      return branch(node.direction, node.ratio, visit(node.first, depth + 1), visit(node.second, depth + 1));
    }
    const id = ids.has(node) && !seen.has(node) ? node : null;
    if (id) seen.add(id);
    panes.push(id);
    return id;
  }
  const layout = visit(input, 0);
  return malformed ? null : { layout, panes };
}

export function savedTab(tab) {
  if (typeof tab?.id !== 'string') return null;
  // 없앤 에이전트(예전 판의 'llm' 등)의 대화·새 대화 탭은 버립니다(대화 키는 parseSolo 가 대화로 쓰는 플랫폼만 받음).
  if (tab.kind === 'chat' && parseSolo(tab.id)) return { id: tab.id, kind: 'chat' };
  if (tab.kind === 'new' && tab.id.startsWith('pick:') && uuid.test(tab.id.slice(5))) {
    if (tab.ai !== undefined && !isChatPlatform(tab.ai)) return null;
    return { id: tab.id, kind: 'new', scope: scopeOf(tab.scope), ...(tab.ai ? { ai: tab.ai } : {}) };
  }
  if ((tab.kind === 'terminal' || tab.kind === 'ended') && uuid.test(tab.id) && modes.includes(tab.mode)) {
    const scope = scopeOf(tab.scope);
    if (tab.mode === 'resume') {
      const session = parseSolo(tab.resumeKey);
      if (!scope || !session || session.fresh) return null;
      return { id: tab.id, kind: 'ended', mode: 'resume', label: session.ai === 'codex' ? 'Codex' : 'Claude Code', scope, resumeKey: tab.resumeKey };
    }
    // 에이전트 터미널: 어느 에이전트였는지만 남기고(폴더는 저장하지 않음), 다시 켜면 끝난 탭으로 보여 [새 … 열기]로 다시 엽니다(그때 폴더를 고름).
    if (tab.mode === 'agent') {
      if (!isTerminalPlatform(tab.agent)) return null;
      return { id: tab.id, kind: 'ended', mode: 'agent', agent: tab.agent, label: platformName(tab.agent), scope };
    }
    const label = { shell: t('session.tab.terminal'), claude: 'Claude Code', codex: 'Codex' }[tab.mode];
    return { id: tab.id, kind: 'ended', mode: tab.mode, label, scope };
  }
  return null;
}

export function savedDesk(desk) {
  const tabs = [];
  const ids = new Set();
  for (const item of Array.isArray(desk?.tabs) ? desk.tabs : []) {
    const tab = savedTab(item);
    if (tab && !ids.has(tab.id)) { tabs.push(tab); ids.add(tab.id); }
  }
  const panes = Array.isArray(desk?.panes) && desk.panes.length ? desk.panes.map(id => ids.has(id) ? id : null).slice(0, 2) : [null];
  if (panes[0] && panes[0] === panes[1]) panes[1] = null;
  if (tabs.length && panes.every(id => !id)) panes[0] = tabs[0].id;
  const result = { tabs, panes, activePane: panes.length === 2 && desk?.activePane === 1 ? 1 : 0,
    direction: desk?.direction === 'rows' ? 'rows' : 'columns', ratio: splitRatio(desk?.ratio) };
  if (isBranch(desk?.layout)) {
    const saved = savedLayout(desk.layout, ids);
    if (saved) {
      result.panes = saved.panes;
      if (saved.panes.length > 2) result.layout = saved.layout;
      result.activePane = Math.min(Math.max(Number.isSafeInteger(desk.activePane) ? desk.activePane : 0, 0), saved.panes.length - 1);
      result.direction = saved.layout.direction;
      result.ratio = saved.layout.ratio;
    }
  }
  return result;
}

export function readDesk(key, storage) {
  try {
    if (key) {
      const raw = (storage || window.localStorage).getItem(key);
      if (raw) return savedDesk(JSON.parse(raw));
    }
  } catch { /* 이용할 수 없는 저장소나 잘린 데이터는 새 작업 공간으로 엽니다. */ }
  return initialDesk();
}
export function writeDesk(key, desk, storage) {
  if (!key) return;
  try {
    const target = storage || window.localStorage;
    if (!desk.tabs.length && desk.panes.length === 1) target.removeItem(key);
    else target.setItem(key, JSON.stringify(savedDesk(desk)));
  } catch { /* 공간이 부족해도 열려 있는 세션은 사용할 수 있습니다. */ }
}

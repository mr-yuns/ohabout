// 홈 세션 목록의 거르기와 "범위"(순수 함수). 화면(src/lib/soloList.js)과 메인 프로세스(soloRunner.mjs)가 같은 함수를 씁니다.
// 범위: 화면이 세션 키 목록 대신 넘기는 것 { tab, query, archived, folder, except }.
//   tab: ''(전체)·'claude'·'codex'·ACP 플랫폼 id · query: 검색어(목록 검색칸과 같은 규칙) · archived: true(보관된 것만)·false(보관하지 않은 것만)·null(모두)
//   folder: 폴더 묶음 하나(그 묶음의 작업 폴더, 없으면 전체) · except: 범위에서 뺄 세션 키(전체 선택 뒤 몇 개만 뺀 것)
// 메인 프로세스는 이 범위를 받아 그때의 목록으로 세션을 직접 다시 계산합니다(화면이 보낸 키를 믿지 않고, 개수 상한 없이 끝까지). 시험: test/soloRange.test.mjs
import { CHAT_PLATFORM_IDS, isChatPlatform } from './agentPlatforms.mjs';

// 탭: 전체와 대화로 쓰는 플랫폼(Claude·Codex·ACP, agentPlatforms.mjs)
export const SCOPE_TABS = ['', ...CHAT_PLATFORM_IDS];
export const SCOPE_EXCEPT_MAX = 2000; // 범위에서 뺄 세션 키 수의 상한(IPC 크기 보호)

const norm = (s) => String(s ?? '').normalize('NFC').toLowerCase();
const AGENT = { test: (v) => isChatPlatform(v) };

/** 폴더를 견줄 때의 한 모양: macOS 의 /tmp·/var·/etc 는 /private 아래의 다른 이름이라 플랫폼마다 다르게 적어요. */
export const plainFolder = (cwd) => String(cwd || '').replace(/^\/private(?=\/(?:tmp|var|etc)(?:\/|$))/, '');

export const historyAgent = (row) => row.ai;

/** 이름·폴더로 검색하고 플랫폼으로 거릅니다. 낱말을 띄어 쓰면 모두 들어 있는 것만 남깁니다. archived: 보관된 세션만(아니면 보관하지 않은 것만, null 이면 모두). */
export function filterSessions(rows, { query = '', ai = '', agent = '', archived = null } = {}) {
  const words = norm(query).split(/\s+/).filter(Boolean);
  return (rows || []).filter((r) => {
    if (ai && r.ai !== ai) return false;
    if (agent && historyAgent(r) !== agent) return false;
    if (archived !== null && !!r.archived !== archived) return false;
    if (!words.length) return true;
    const hay = `${norm(r.name)}\n${norm(r.cwd)}\n${norm(r.channel?.title)}`;
    return words.every((w) => hay.includes(w));
  });
}

/** 범위를 한 모양으로(메인 프로세스가 화면이 보낸 값을 받을 때). 맞지 않으면 null. */
export function cleanScope(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const tab = typeof raw.tab === 'string' && SCOPE_TABS.includes(raw.tab) ? raw.tab : null;
  if (tab === null) return null;
  const agent = raw.agent ?? '';
  if (typeof agent !== 'string' || (agent && !AGENT.test(agent))) return null;
  const query = typeof raw.query === 'string' ? raw.query.slice(0, 200) : '';
  const archived = raw.archived === true || raw.archived === false ? raw.archived : null;
  if (raw.folder !== undefined && raw.folder !== null && (typeof raw.folder !== 'string' || raw.folder.length > 4096)) return null;
  const folder = typeof raw.folder === 'string' ? raw.folder : null;
  if (raw.except !== undefined && (!Array.isArray(raw.except) || raw.except.length > SCOPE_EXCEPT_MAX || raw.except.some((k) => typeof k !== 'string'))) return null;
  if (raw.skipPinned !== undefined && typeof raw.skipPinned !== 'boolean') return null;
  return { tab, query, archived, folder, ...(agent ? { agent } : {}), ...(raw.skipPinned ? { skipPinned: true } : {}), except: raw.except ? [...raw.except] : [] };
}

/** 범위에 드는 세션 줄(목록 순서 그대로). folder 를 주면 그 작업 폴더의 묶음만(폴더를 모르는 묶음은 ''). */
export function scopeRows(rows, { tab = '', agent = '', query = '', archived = null, folder = null, except = [], skipPinned = false } = {}) {
  const skip = new Set(except || []), group = folder === null ? null : plainFolder(folder);
  return filterSessions(rows, { query, ai: tab, agent, archived }).filter((r) => (!skipPinned || !r.pinned) && (group === null || plainFolder(r.cwd) === group) && !skip.has(r.key));
}

/** 그 동작이 다루는 줄: 보관은 보관하지 않은 것, 보관 해제는 보관된 것, 삭제는 모두. */
export function actionRows(rows, action) {
  if (action === 'archive') return (rows || []).filter((r) => !r.archived);
  if (action === 'unarchive') return (rows || []).filter((r) => r.archived);
  return [...(rows || [])];
}

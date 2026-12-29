import { t as tNow } from '../../core/i18n/index.mjs';
// 터미널로 연 에이전트의 상태(OSC 7501): 메인(electron/programStatus.mjs, main.mjs 의 setTerminalStatus)이 터미널 출력에서 읽어 보낸 것을
// 터미널 탭·홈 목록 줄·레일 배지에 대화와 같은 네 가지(내 차례 · 일하는 중 · 실패 · 끝남)로 그리기 위한 순수 함수(시험: test/terminalStatus.test.mjs).
// 상태를 보내지 않는 CLI(셸·Aider 등)는 항목이 없어 아무 표시도 없습니다.
// 한 탭의 항목: { status: { state, kind?, msg?, title?, app?, at }, phase: 'working'|'waiting'|'done'|'failed', agent, seen }
//   seen: 끝남(done)을 본 뒤인지. 대화의 '새 답변'처럼 그 탭(또는 그 세션의 대화 탭)을 보면 끝남 표시를 지웁니다.

const PHASES = ['working', 'waiting', 'done', 'failed'];
const WAIT = { permission: 'misc.term.permission', question: 'misc.term.question', auth: 'misc.term.auth' };

/** 메인이 보낸 상태 하나를 반영합니다. status·phase 가 없으면(셸 프롬프트로 돌아옴·종료) 지웁니다. 바뀐 것이 없으면 같은 객체. */
export function applyTerminalStatus(map, payload) {
  const { id, status, phase, agent } = payload || {};
  if (typeof id !== 'string' || !id) return map;
  if (!status || !PHASES.includes(phase)) {
    if (!map[id]) return map;
    const next = { ...map };
    delete next[id];
    return next;
  }
  return { ...map, [id]: { status, phase, agent: typeof agent === 'string' ? agent : '', seen: false } };
}

/** 보고 있는 탭들(ids)의 끝남 표시를 지웁니다. 지울 것이 없으면 같은 객체. */
export function seeTerminals(map, ids) {
  const hit = [...new Set(ids || [])].filter((id) => map[id]?.phase === 'done' && !map[id].seen);
  if (!hit.length) return map;
  const next = { ...map };
  for (const id of hit) next[id] = { ...next[id], seen: true };
  return next;
}

/** 이 창에 없는 터미널 탭(닫았거나 다른 터미널로 바뀜)의 항목을 버립니다. 버릴 것이 없으면 같은 객체. */
export function pruneTerminals(map, tabIds) {
  const keep = new Set(tabIds || []);
  const gone = Object.keys(map).filter((id) => !keep.has(id));
  if (!gone.length) return map;
  const next = { ...map };
  for (const id of gone) delete next[id];
  return next;
}

/**
 * 한 탭의 항목 → 세션 상태 표시(lib/soloList.js 의 sessionStatus 와 같은 모양 { state: 'turn'|'busy'|'failed'|'done'|'', tip }).
 * tip 은 말풍선 한 줄: 무엇을 기다리는지·무엇을 하는지와 CLI 가 보낸 글(msg, 없으면 title).
 */
export function terminalTabStatus(entry) {
  if (!entry) return { state: '', tip: '' };
  const line = String(entry.status?.msg || entry.status?.title || '').split('\n')[0].trim();
  const tip = (head) => [head, line].filter(Boolean).join(' · ');
  if (entry.phase === 'waiting') return { state: 'turn', tip: tip(tNow(WAIT[entry.status?.kind] || 'misc.term.turn')) };
  if (entry.phase === 'working') return { state: 'busy', tip: tip(tNow('misc.term.busy')) };
  if (entry.phase === 'failed') return { state: 'failed', tip: tip(tNow('misc.term.failed')) };
  if (entry.phase === 'done' && !entry.seen) return { state: 'done', tip: tip(tNow('misc.term.done')) };
  return { state: '', tip: '' };
}

const RANK = { turn: 4, busy: 3, queued: 3, failed: 2, done: 1, '': 0 };
/** 두 상태 표시 가운데 위의 것(내 차례 > 일하는 중 > 실패 > 끝남). 같으면 앞의 것. */
export const pickStatus = (a, b) => ((RANK[b?.state] || 0) > (RANK[a?.state] || 0) ? b : a);

/** 이어 열기 터미널(⌘⇧J, 탭의 resumeKey = 홈 세션 키)의 항목 → Map(세션 키 → 항목). 같은 세션의 터미널이 둘이면 위의 상태. */
export function resumeTerminalStatus(tabs, map) {
  const out = new Map();
  for (const t of tabs || []) {
    if (t?.kind !== 'terminal' || typeof t.resumeKey !== 'string' || !map[t.id]) continue;
    const cur = out.get(t.resumeKey);
    if (!cur || RANK[terminalTabStatus(map[t.id]).state] > RANK[terminalTabStatus(cur).state]) out.set(t.resumeKey, map[t.id]);
  }
  return out;
}

/** 레일의 에이전트 배지에 더할 수: 이 창에 열린 터미널 가운데 내 차례인 것(이미 세는 세션 키의 이어 열기 터미널은 뺌). */
export function waitingTerminals(tabs, map, counted = new Set()) {
  return (tabs || []).filter((t) => t?.kind === 'terminal' && map[t.id]?.phase === 'waiting' && !(t.resumeKey && counted.has(t.resumeKey))).length;
}

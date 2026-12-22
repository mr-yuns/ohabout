// ⌘K 찾기 창의 '에이전트 작업'·'서비스 봇' 묶음(2026-12-21 소유자: 목록 위 찾기 칸을 없애고 찾기는 ⌘K 하나로).
// 채널·다이렉트 메시지 묶음과 같은 규칙: 찾는 말이 있으면 묶음마다 PAL_GROUP_MAX 줄까지, 넘치면 'n개 더', 입력 전에는 몇 줄만.
// 화면과 떼어 시험해요(test/unifiedRefreshBar.test.mjs).
import { filterSessions } from './soloList.js';
import { matchesQuery } from '../../electron/choseong.mjs';

export const PAL_GROUP_MAX = 8; // 묶음마다 보이는 줄 수(채널·다이렉트 메시지와 같음)
export const PAL_AGENT_IDLE = 3; // 입력 전 '에이전트 작업' 줄 수(다이렉트 메시지와 같음)
export const PAL_AGENT_SCOPED = 8; // 범위 칩('에이전트 작업')을 단 채로 열었을 때 입력 전 줄 수

/**
 * '에이전트 작업' 묶음. rows: 이 Mac 의 작업 목록(최근 것이 앞), contentHits: 대화 내용으로 맞은 작업(Map 키 → { entryId, snippet }).
 * 이름·폴더·채널 이름으로 맞은 작업(filterSessions, 한 글자부터)을 먼저, 대화 내용으로만 맞은 작업(두 글자부터)을 그 뒤에 두고,
 * 두 묶음 안은 목록 차례(최근 것이 앞) 그대로 돌려줘요.
 * 입력 전에는 보관하지 않은 최근 작업 idle 개만.
 * @returns {{ hits: Array<{ row: object, hit: object|null }>, extra: number }}
 */
export function agentGroup(rows = [], { query = '', contentHits = null, max = PAL_GROUP_MAX, idle = PAL_AGENT_IDLE } = {}) {
  const q = String(query || '').trim();
  if (!q) return { hits: rows.filter((r) => !r.archived).slice(0, idle).map((row) => ({ row, hit: null })), extra: 0 };
  const named = new Set(filterSessions(rows, { query: q }).map((r) => r.key));
  const pick = (r) => ({ row: r, hit: contentHits?.get(r.key) || null });
  const all = [...rows.filter((r) => named.has(r.key)).map(pick), ...rows.filter((r) => !named.has(r.key) && contentHits?.has(r.key)).map(pick)];
  return { hits: all.slice(0, max), extra: Math.max(0, all.length - max) };
}

/** '서비스 봇' 묶음: 찾는 말이 있을 때만, 이름·@핸들로(초성도) 찾아요. */
export function botGroup(bots = [], { query = '', max = PAL_GROUP_MAX } = {}) {
  const q = String(query || '').trim();
  if (!q || !Array.isArray(bots)) return { hits: [], extra: 0 };
  const all = bots.filter((b) => matchesQuery(String(b.name || ''), q) || matchesQuery(String(b.handle || ''), q.replace(/^@/, '')));
  return { hits: all.slice(0, max), extra: Math.max(0, all.length - max) };
}

/** 작업 기록(내용) 찾기를 돌릴지: 두 글자 이상이고, '에이전트 작업' 범위이거나 이름으로 맞는 작업이 있을 때만(채널·메시지만 찾는 입력마다 기록 색인을 깨우지 않게) */
export const contentSearchOn = ({ inAgents = false, query = '', nameHits = 0 } = {}) => String(query || '').trim().length >= 2 && (!!inAgents || nameHits > 0);

// 줄 종류 → 묶음('작업 기록에서 찾기' 줄은 에이전트 작업 묶음의 끝)
const groupOf = (type) => (type === 'history' ? 'agent' : type);

/**
 * 고른 줄 번호. pick: { key, type, index }(고를 때 적어 둔 열쇠·종류·번호) 또는 null(맨 위).
 * 열쇠로 찾아요(늦게 온 결과가 위에 끼어도 고른 줄이 그대로). 그 줄이 빠졌으면 같은 묶음의 첫 줄, 묶음도 없으면 전 번호에 가장 가까운 줄
 * (맨 위 'AI에게 묻기'로 튀어 ↵ 가 엉뚱한 일을 하지 않게).
 */
export function pickAt(items = [], pick = null) {
  if (!pick || !items.length) return 0;
  const i = items.findIndex((it) => it.key === pick.key);
  if (i >= 0) return i;
  const g = groupOf(pick.type);
  const same = items.findIndex((it) => groupOf(it.type) === g);
  if (same >= 0) return same;
  return Math.max(0, Math.min(items.length - 1, Number(pick.index) || 0));
}

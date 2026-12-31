// ⌘K 찾기 창의 '에이전트 작업'·'서비스 봇' 묶음(2026-12-21 소유자: 목록 위 찾기 칸을 없애고 찾기는 ⌘K 하나로).
// 채널·다이렉트 메시지 묶음과 같은 규칙: 찾는 말이 있으면 묶음마다 PAL_GROUP_MAX 줄까지, 넘치면 끝에 [n개 더 보기], 입력 전에는 몇 줄만.
// 화면과 떼어 시험해요(test/unifiedRefreshBar.test.mjs).
import { filterSessions, sessionName } from './soloList.js';
import { filterItems } from './tools.js';
import { bestFirst, contentQuery, matchesQuery, nameNeedle, nameRank } from '../../electron/choseong.mjs';

export const PAL_GROUP_MAX = 8; // 묶음마다 보이는 줄 수(채널·다이렉트 메시지와 같음)
export const PAL_AGENT_IDLE = 3; // 입력 전 '에이전트 작업' 줄 수(다이렉트 메시지와 같음)
export const PAL_AGENT_SCOPED = 8; // 범위 칩('에이전트 작업')을 단 채로 열었을 때 입력 전 줄 수

/**
 * '에이전트 작업' 묶음. rows: 이 Mac 의 작업 목록(최근 것이 앞), contentHits: 대화 내용으로 맞은 작업(Map 키 → { entryId, snippet }).
 * 이름·폴더·채널 이름으로 맞은 작업(filterSessions, 한 글자부터)을 먼저, 대화 내용으로만 맞은 작업을 그 뒤에 두고,
 * 이름이 똑같거나 앞부분이 맞는 것부터, 그 안에서는 목록 차례(최근 것이 앞) 그대로 돌려줘요.
 * 입력 전에는 보관하지 않은 최근 작업 idle 개만.
 * @returns {{ hits: Array<{ row: object, hit: object|null }>, extra: number }}
 */
export function agentGroup(rows = [], { query = '', contentHits = null, max = PAL_GROUP_MAX, idle = PAL_AGENT_IDLE } = {}) {
  const q = String(query || '').trim();
  if (!q) return { hits: rows.filter((r) => !r.archived).slice(0, idle).map((row) => ({ row, hit: null })), extra: 0 };
  const named = new Set(filterSessions(rows, { query: q }).map((r) => r.key));
  const pick = (r) => ({ row: r, hit: contentHits?.get(r.key) || null });
  const all = [...bestFirst(rows.filter((r) => named.has(r.key)), q, sessionName).map(pick), ...rows.filter((r) => !named.has(r.key) && contentHits?.has(r.key)).map(pick)];
  return { hits: all.slice(0, max), extra: Math.max(0, all.length - max) };
}

/** '서비스 봇' 묶음: 찾는 말이 있을 때만, 이름·@핸들로(초성도) 찾아요. */
export function botGroup(bots = [], { query = '', max = PAL_GROUP_MAX } = {}) {
  const { text, only } = nameNeedle(query);
  if ((!text && !only) || only === 'channel' || !Array.isArray(bots)) return { hits: [], extra: 0 };
  const all = bestFirst(text ? bots.filter((b) => matchesQuery(String(b.name || ''), text) || matchesQuery(String(b.handle || ''), text)) : bots, text, (b) => b.name);
  return { hits: all.slice(0, max), extra: Math.max(0, all.length - max) };
}

/** '도구' 묶음: 찾는 말이 있을 때만. 내 도구를 먼저, 그다음 받아 둔 목록에서 이름이 맞는 것(설명만 맞는 것은 도구 화면에서) */
export function toolGroup({ catalog = null, mine = null } = {}, { query = '', max = PAL_GROUP_MAX } = {}) {
  const { text, only } = nameNeedle(query);
  if (!text || only) return { hits: [], extra: 0 };
  const own = filterItems(mine?.tools || [], { q: text }, () => '').map((x) => ({ ...x, own: true }));
  const rest = filterItems(catalog?.items || [], { q: text }, () => '').filter((x) => !own.some((o) => o.key === x.key));
  const all = [...own, ...rest];
  return { hits: all.slice(0, max), extra: Math.max(0, all.length - max) };
}

/**
 * 맨 위 묶음 고르기(DM-53): 이름을 치고 ↵ 를 누르는 사람은 그곳으로 가려는 것이라, 이름의 앞부분이 맞는 채널·사람·작업이 있으면 그 줄을 맨 위로 올리고 AI 줄은 그 아래에 둬요.
 * 물음표로 끝나거나 낱말이 셋 이상이면 묻는 말로 보고 AI 줄이 먼저예요(이름과 똑같이 친 것은 그대로 그곳이 먼저).
 * groups: [{ id, hits, nameOf(hit) }] 화면 차례. 돌려주는 것: { lead: 맨 위로 올릴 묶음 id('' = AI 줄 먼저), groups: 앞부분이 맞는 줄을 묶음 안에서도 앞으로 옮긴 것 }
 */
export function leadGroup(groups = [], query = '') {
  const q = nameNeedle(query).text;
  if (!q) return { lead: '', groups };
  const asks = /[?？]$/.test(q) || q.split(/\s+/).length > 2;
  const sorted = groups.map((g) => ({ ...g, hits: bestFirst(g.hits, q, g.nameOf) }));
  return { lead: sorted.find((g) => g.hits.length && nameRank(g.nameOf(g.hits[0]), q) < (asks ? 1 : 2))?.id || '', groups: sorted };
}

/** 작업 기록(내용) 찾기를 돌릴지: '에이전트 작업' 범위면 찾는 말이 있을 때 늘, 전체에서는 두 글자 이상이고 이름으로 맞는 작업이 있을 때만(채널·메시지만 찾는 입력마다 기록 색인을 깨우지 않게) */
export function contentSearchOn({ inAgents = false, query = '', nameHits = 0 } = {}) {
  const q = contentQuery(query);
  return !!q && (!!inAgents || (q.length > 1 && nameHits > 0));
}

// 줄 종류 → 묶음('작업 기록에서 찾기' 줄은 에이전트 작업 묶음의 끝)
const groupOf = (type) => (type === 'history' ? 'agent' : type);

/**
 * 고른 줄 번호. pick: { key, type, index }(고를 때 적어 둔 열쇠·종류·번호) 또는 null(맨 위).
 * 열쇠로 찾아요(늦게 온 결과가 위에 끼어도 고른 줄이 그대로). 그 줄이 빠졌으면 같은 묶음의 첫 줄, 묶음도 없으면 전 번호에 가장 가까운 줄
 * (맨 위 'AI에게 묻기'로 튀어 ↵ 가 엉뚱한 일을 하지 않게).
 * [n개 더 보기]는 누르면 그 줄이 사라지고 같은 번호에 펼친 첫 줄이 와요. 다른 묶음의 [n개 더 보기]를 찾아가지 않게 번호로만 골라요.
 */
export function pickAt(items = [], pick = null) {
  if (!pick || !items.length) return 0;
  const i = items.findIndex((it) => it.key === pick.key);
  if (i >= 0) return i;
  const g = groupOf(pick.type);
  const same = g === 'more' ? -1 : items.findIndex((it) => groupOf(it.type) === g);
  if (same >= 0) return same;
  return Math.max(0, Math.min(items.length - 1, Number(pick.index) || 0));
}

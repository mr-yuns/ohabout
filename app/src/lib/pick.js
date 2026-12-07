// 방의 글 고르기(고르기 모드): 글을 골라 내 AI 에게 묻거나 사람에게 질문할 때 쓰는 순수 함수들입니다.
// 상태는 { ids: 고른 글 번호(글 순서), anchor: Shift+클릭의 기준 글 번호 } 입니다.
import { QUOTE_CHARS, QUOTE_KINDS, QUOTE_MAX, quoteOf } from '../../electron/quotes.mjs';
import { isGone } from './locked.js';
import { num } from './format.js';
import { t } from '../../core/i18n/index.mjs';

/** 고를 수 있는 글: 본문을 풀 수 있는 일반 글·질문·AI 답·AI 글. 안내 줄·지운 글·풀지 못한 글·이 Mac 에 없는 글·보내는 중인 글은 못 고릅니다. */
export function pickable(m) {
  return !!m && Number.isSafeInteger(m.id) && !m.pending && !m.deleted && !m.locked && !isGone(m)
    && Number.isSafeInteger(m.authorId) && typeof m.createdAt === 'string' && Number.isFinite(Date.parse(m.createdAt))
    && QUOTE_KINDS.includes(m.kind) && typeof m.body === 'string' && !!m.body.trim();
}

/**
 * 고른 글 가운데 지금 고를 수 없게 된 글(지워짐·풀 수 없음·목록에서 사라짐)을 뺍니다. 뺀 것이 없으면 같은 상태를 그대로 돌려줍니다.
 * 뺐으면 notice 에 몇 개를 뺐는지 적습니다.
 */
export function prunePick(state, byId) {
  if (!state?.ids?.length) return state;
  const ids = state.ids.filter((id) => pickable(byId.get(id)));
  if (ids.length === state.ids.length) return state;
  return { ...state, ids, notice: t('room.pick.pruned', { n: state.ids.length - ids.length }) };
}

const sizeOf = (m) => quoteOf(m).text.length;

// 글 번호 목록에서 글을 찾아 글자 수 합을 셉니다(못 찾는 글은 0).
function total(ids, byId) {
  let n = 0;
  for (const id of ids) { const m = byId.get(id); if (m) n += sizeOf(m); }
  return n;
}

const limitCount = () => t('room.pick.limitCount', { max: QUOTE_MAX });
const limitChars = () => t('room.pick.limitChars', { max: num(QUOTE_CHARS) });

/** 고르기 모드를 시작합니다(그 글 하나를 고른 채). 고를 수 없는 글이면 null. */
export function startPick(m) {
  if (!pickable(m)) return null;
  if (sizeOf(m) > QUOTE_CHARS) return { ids: [], anchor: m.id, notice: limitChars() };
  return { ids: [m.id], anchor: m.id, notice: '' };
}

/**
 * 한 글을 더하거나 뺍니다. list: 화면의 글 순서(번호 오름차순), byId: 번호 → 글.
 * 돌려주는 값: 새 상태(넘치면 상태는 그대로이고 notice 에 까닭)
 */
export function togglePick(state, m, list, byId) {
  const ids = state?.ids || [];
  if (!pickable(m)) return { ...state, notice: '' };
  if (ids.includes(m.id)) return { ids: ids.filter((x) => x !== m.id), anchor: m.id, notice: '' };
  if (ids.length >= QUOTE_MAX) return { ...state, notice: limitCount() };
  if (total(ids, byId) + sizeOf(m) > QUOTE_CHARS) return { ...state, notice: limitChars() };
  return { ids: ordered([...ids, m.id], list), anchor: m.id, notice: '' };
}

/** Shift+클릭: 기준 글부터 이 글까지 사이의 고를 수 있는 글을 모두 더합니다. 상한에 닿으면 거기까지만 더하고 알립니다. */
export function rangePick(state, m, list, byId) {
  const ids = state?.ids || [];
  const from = list.findIndex((x) => x.id === state?.anchor);
  const to = list.findIndex((x) => x.id === m?.id);
  if (from < 0 || to < 0) return togglePick(state, m, list, byId);
  const [a, b] = from <= to ? [from, to] : [to, from];
  const next = new Set(ids);
  let size = total(ids, byId);
  let notice = '';
  // 기준 글 쪽에서부터 차례로 더합니다(상한에 닿으면 기준에 가까운 글이 남음).
  const span = list.slice(a, b + 1);
  if (from > to) span.reverse();
  for (const x of span) {
    if (!pickable(x) || next.has(x.id)) continue;
    if (next.size >= QUOTE_MAX) { notice = limitCount(); break; }
    if (size + sizeOf(x) > QUOTE_CHARS) { notice = limitChars(); break; }
    next.add(x.id);
    size += sizeOf(x);
  }
  return { ids: ordered([...next], list), anchor: m.id, notice };
}

// 화면의 글 순서대로 정렬합니다(목록에 없는 번호는 번호 순으로 뒤에).
function ordered(ids, list) {
  const at = new Map(list.map((x, i) => [x.id, i]));
  return [...ids].sort((x, y) => (at.get(x) ?? 1e9 + x) - (at.get(y) ?? 1e9 + y));
}

/** 고른 글을 넘길 모양(quotes.mjs)으로 바꿉니다. 그 사이 지워지거나 풀 수 없게 된 글은 뺍니다. */
export function pickedQuotes(ids, byId) {
  return (ids || []).map((id) => byId.get(id)).filter(pickable).map(quoteOf);
}

/**
 * 고른 글 가운데, 지금 방 구성원 누군가가 들어오기 전에 쓰인 글이 있으면 그 사람들의 이름을 돌려줍니다.
 * 방에 올리는 질문은 구성원 모두가 보므로, 그 사람이 원래 받지 못한 글이 질문과 함께 전해집니다(올리기 전에 알림).
 * 서버가 들어온 시점(fromId)을 알려 주지 않으면(옛 서버, 1:1 대화) 빈 목록입니다.
 */
export function earlyReaders(quotes, members, meId) {
  const names = [];
  for (const m of members || []) {
    if (m.userId === meId || m.disabled || !Number.isSafeInteger(m.fromId) || m.fromId <= 0) continue;
    if ((quotes || []).some((q) => q.id <= m.fromId)) names.push(m.name);
  }
  return names;
}

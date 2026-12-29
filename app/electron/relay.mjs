// Pure part of the agent -> bot -> channel path: parse the delivery list, build it from structured cards,
// build the rewrite prompt, and check coverage. No side effects. Coverage is a mechanical search for item marks (not a model verdict).
import { relayPromptText } from './prompts.mjs';

export const DELIVER_FENCE = 'deliver';
export const MARK_RE = /⟦(\d{1,3})⟧/g;
export const ITEMS_MAX = 30;
export const ITEM_TEXT_MAX = 300;

const BLOCK_RE = new RegExp('```' + DELIVER_FENCE + '[^\\S\\n]*\\n([\\s\\S]*?)```', 'g');
const one = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** Takes the last ```deliver block off the text. { body, items } or { body, items: null, why: 'missing' | 'broken' }. */
export function splitDelivery(text) {
  const src = String(text ?? '');
  const hits = [...src.matchAll(BLOCK_RE)];
  if (!hits.length) return { body: src.trim(), items: null, why: 'missing' };
  const last = hits[hits.length - 1];
  const body = (src.slice(0, last.index) + src.slice(last.index + last[0].length)).replace(BLOCK_RE, '').trim();
  let raw;
  try { raw = JSON.parse(last[1]); } catch { return { body, items: null, why: 'broken' }; }
  const list = raw?.items;
  if (!Array.isArray(list) || list.length < 1 || list.length > ITEMS_MAX) return { body, items: null, why: 'broken' };
  const seen = new Set();
  const items = [];
  for (const it of list) {
    const n = it?.n;
    const t = typeof it?.text === 'string' ? one(it.text) : '';
    if (!Number.isSafeInteger(n) || n < 1 || n > 999 || seen.has(n) || !t || t.length > ITEM_TEXT_MAX) return { body, items: null, why: 'broken' };
    seen.add(n);
    items.push({ n, to: one(it.to) || 'all', text: t, must: it.must !== false });
  }
  return { body, items };
}

const clip = (s) => (s.length > ITEM_TEXT_MAX ? s.slice(0, ITEM_TEXT_MAX - 1) + '…' : s);

/** Items from a structured card: one per direction row, one per consult choice. Every one is must. */
export function itemsFromCard(kind, value) {
  const out = [];
  if (kind === 'direction') {
    for (const r of Array.isArray(value?.rows) ? value.rows : []) {
      const produce = one(r?.produce);
      if (!produce) continue;
      const done = one(r?.done);
      const role = typeof r?.decider?.role === 'string' ? one(r.decider.role) : '';
      out.push({ n: out.length + 1, to: role || 'all', text: clip(done ? `${produce} / ${done}` : produce), must: true });
    }
  } else if (kind === 'consult') {
    for (const [i, o] of (Array.isArray(value?.options) ? value.options : []).entries()) {
      const text = one(o?.text);
      if (!text) continue;
      const label = one(o?.label) || String.fromCharCode(65 + i);
      const impact = one(o?.impact);
      out.push({ n: out.length + 1, to: 'all', text: clip(`${label}. ${text}${impact ? ` — ${impact}` : ''}`), must: true });
    }
  }
  return out;
}

/** The prompt for the bot that rewrites an agent result for the channel. */
export function relayPrompt({ body, items, members, myName }) {
  const who = (Array.isArray(members) ? members : []).map((m) => (m?.role ? `${one(m.name)}(${one(m.role)})` : one(m?.name))).filter(Boolean).join(', ');
  return relayPromptText({ body, items: items || [], who, myName: one(myName) });
}

/**
 * Every must item has its ⟦n⟧ in the rewritten text. When no item is must, every item counts as must (an agent that marks nothing must
 * cannot let the rewrite drop everything). text has every ⟦digits⟧ mark removed (also numbers not in the list).
 */
export function checkCoverage(items, rewritten) {
  const src = String(rewritten ?? '');
  const found = new Set([...src.matchAll(MARK_RE)].map((m) => Number(m[1])));
  const list = items || [];
  const anyMust = list.some((it) => it.must);
  const missing = list.filter((it) => (anyMust ? it.must : true) && !found.has(it.n)).map((it) => it.n);
  const text = src.replace(MARK_RE, '').replace(/(?<![ \t])[ \t]+([,.!?。])/g, '$1').replace(/[ \t]{2,}/g, ' ').trim();
  return { ok: missing.length === 0, missing, text };
}

/**
 * 봇 글에 접어 붙일 원문: 봇이 다시 쓴 글이고 원문과 다를 때만(같으면 접어 둘 것이 없어요). 아니면 ''.
 * @param {{ by?: string, text?: string, original?: string }|null} rel relayToChannel 의 결과
 */
export function relayOriginal(rel) {
  const original = String(rel?.original ?? '').trim();
  return rel?.by === 'bot' && original && original !== String(rel.text ?? '').trim() ? original : '';
}

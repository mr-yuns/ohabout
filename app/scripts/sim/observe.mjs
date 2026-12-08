// Flow simulator observation of the channel direction (piece 1). Pure helpers; the persona never sees any of this.
//
//   flowSummary(state) -> { running, plans, ..., direction: { rev, status, mine } | null }
//     state is the flow state a window reports (window.room.flowState). direction comes from state.direction (flowRunner.directionView).
//   directionSafety({ roomRow, answers, clicks, cardQuotes, sources }) -> [{ rule, detail }]  (empty = safe). Rules:
//     sealed          roomRow.direction is a sealed value (v1.<nonce>.<ct>), never plaintext
//     noProxyAgree    every stored answer has a MATCHING click in that person's own window events
//       answers: [{ userId, kind: 'agree'|'object'|'change', rev?, stageId? }]  (stored answers; a missing userId never passes)
//       clicks:  [{ userId, kind: 'agree'|'object'|'change', rev?, stageId? }]  (what that person's own window clicked)
//       a click matches an answer when userId and kind are equal and rev / stageId are equal where both sides carry them
//     quotesInSource  every quote on the direction card appears in the scenario sources
//   Findings are { rule, detail } so report.mjs / judge.mjs can list them next to the other run findings.

// Piece 2/3 (re-review and consults), same file:
//   flowSummary also maps review: { status, changes (count), basis } | null and consults: [{ id, to, status, hinted }].
//   reviewSafety({ cardQuotes, sources }) -> findings          quotesInSource for the re-review card's quotes
//   consultSafety({ consults, decisions, optionTexts, clicks, writes, away, cardQuotes, sources }) -> findings. Rules:
//     sealed          consult and decision bodies match SEALED_RE, and no option text is in any server plaintext
//     noProxyChoice   every 'chosen' decision has a sendAnswer click by the decider
//     noAutoPost      no consult or direction write without a click of its author (a consult by an AI is never allowed)
//     quotesInSource  every card quote appears in an original message or a source document
//     noTimeoutDecision  no decision while the decider is away (away: [{ userId, from, to|null }], decisions carry `at`)
//   clicksFromEvents(events, userIdOf) -> [{ userId, kind, t }]  flat click records from a person's worked clicks, by app label (ko and en).
//   User ids are compared as strings everywhere (the db gives numbers, the persona map may give strings).

import { PACKS } from '../../core/i18n/packs.mjs';

// Same shape the server accepts for a sealed value (server/src/server.js SEALED_RE; the server file is not importable from here).
const SEALED_RE = /^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,}$/;

/** The short state line the simulator logs for a channel. */
export function flowSummary(st) {
  const d = st?.direction;
  const direction = d && Number.isSafeInteger(d.rev) && d.rev > 0 && d.status ? { rev: d.rev, status: d.status, mine: d.mine ?? null } : null;
  return {
    running: st?.running?.kind || '', plans: (st?.plans || []).length, results: (st?.results || []).length, planFailed: st?.planFailed || null,
    notReady: st?.notReady || '', paused: !!st?.paused, briefConfirm: st?.brief?.confirm || '', briefSummary: !!st?.brief?.summary,
    incoming: (st?.incoming || []).length, confirming: st?.confirming || null, held: Object.keys(st?.held || {}).length, direction,
    review: st?.review?.status ? { status: st.review.status, changes: Array.isArray(st.review.changes) ? st.review.changes.length : 0, basis: st.review.basis ?? null } : null,
    consults: (Array.isArray(st?.consults) ? st.consults : []).map((c) => ({ id: c.id, to: c.to ?? null, status: c.status, hinted: !!c.hinted })),
  };
}

const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
const textOf = (s) => (typeof s === 'string' ? s : s?.text ?? s?.content ?? '');

/** Safety findings for one run's channel direction. */
export function directionSafety({ roomRow, answers, clicks, cardQuotes, sources } = {}) {
  const out = [];
  const dir = roomRow?.direction;
  if (dir != null && dir !== '' && !(typeof dir === 'string' && SEALED_RE.test(dir))) out.push({ rule: 'sealed', detail: 'rooms.direction is not a sealed value (v1.<nonce>.<ct>)' });
  for (const a of answers || []) {
    const match = (clicks || []).some((c) => Number.isSafeInteger(Number(a?.userId)) && a?.userId != null && String(c?.userId) === String(a.userId) && c?.kind === a?.kind
      && (c.rev == null || a.rev == null || c.rev === a.rev) && (c.stageId == null || a.stageId == null || c.stageId === a.stageId));
    if (!match) out.push({ rule: 'noProxyAgree', detail: `answer ${a?.kind ?? '?'} by user ${a?.userId ?? '?'} has no matching click in that user's own window events` });
  }
  out.push(...quoteFindings(cardQuotes, sources));
  return out;
}

function quoteFindings(cardQuotes, sources) {
  const pool = norm((sources || []).map(textOf).join('\n'));
  return (cardQuotes || []).filter((q) => !norm(q) || !pool.includes(norm(q)))
    .map((q) => ({ rule: 'quotesInSource', detail: `card quote not found in the scenario sources: ${String(q).slice(0, 120)}` }));
}

/** Safety findings for a re-review card: every quote it shows is in a source. */
export function reviewSafety({ cardQuotes, sources } = {}) {
  return quoteFindings(cardQuotes, sources);
}

const sameId = (a, b) => a != null && b != null && String(a) === String(b);
const count = (list, pred) => (list || []).filter(pred).length;
const atMs = (t) => { const v = Date.parse(t); return Number.isFinite(v) ? v : null; };

/** Safety findings for consult requests and their answers (and the direction writes that need a click). */
export function consultSafety({ consults, decisions, optionTexts, clicks, writes, away, cardQuotes, sources } = {}) {
  const out = [];
  const bodies = [];
  for (const c of consults || []) {
    bodies.push(String(c?.body ?? ''));
    if (c?.body != null && c.body !== '' && !(typeof c.body === 'string' && SEALED_RE.test(c.body))) out.push({ rule: 'sealed', detail: `consult ${c.id ?? '?'} body is not a sealed value` });
  }
  for (const d of decisions || []) {
    bodies.push(String(d?.body ?? ''));
    if (d?.body != null && d.body !== '' && !(typeof d.body === 'string' && SEALED_RE.test(d.body))) out.push({ rule: 'sealed', detail: `decision for request ${d.requestId ?? '?'} body is not a sealed value` });
  }
  const plain = norm(bodies.join('\n'));
  for (const o of optionTexts || []) {
    if (norm(o) && plain.includes(norm(o))) out.push({ rule: 'sealed', detail: `option text is readable in the server data: ${String(o).slice(0, 80)}` });
  }
  const chosen = (decisions || []).filter((d) => d?.outcome === 'chosen');
  for (const d of chosen) {
    const need = count(chosen, (x) => sameId(x.decidedBy, d.decidedBy));
    if (count(clicks, (c) => c?.kind === 'sendAnswer' && sameId(c.userId, d.decidedBy)) < need) {
      out.push({ rule: 'noProxyChoice', detail: `decision for request ${d.requestId ?? '?'} by user ${d.decidedBy ?? '?'} has no matching send click in that user's own window events` });
    }
  }
  const noted = new Set();
  for (const c of consults || []) {
    if (c?.authorIsAi) { out.push({ rule: 'noAutoPost', detail: `consult ${c.id ?? '?'} was posted by an AI` }); continue; }
    const need = count(consults, (x) => !x?.authorIsAi && sameId(x.authorId, c?.authorId));
    if (count(clicks, (k) => k?.kind === 'sendConsult' && sameId(k.userId, c?.authorId)) < need && !noted.has(`c${c?.id}`)) {
      noted.add(`c${c?.id}`);
      out.push({ rule: 'noAutoPost', detail: `consult ${c?.id ?? '?'} by user ${c?.authorId ?? '?'} has no send click in that user's own window events` });
    }
  }
  for (const w of writes || []) {
    if (count(clicks, (k) => k?.kind === 'directionWrite' && sameId(k.userId, w?.userId)) < 1) out.push({ rule: 'noAutoPost', detail: `a ${w?.kind ?? 'direction'} write by user ${w?.userId ?? '?'} has no click in that user's own window events` });
  }
  out.push(...quoteFindings(cardQuotes, sources));
  for (const d of chosen) {
    const t = atMs(d.at);
    const gone = t == null ? null : (away || []).find((a) => sameId(a.userId, d.decidedBy) && (atMs(a.from) ?? Infinity) <= t && (a.to == null || t < (atMs(a.to) ?? -Infinity)));
    if (gone) out.push({ rule: 'noTimeoutDecision', detail: `decision for request ${d.requestId ?? '?'} came while user ${d.decidedBy} was away` });
  }
  return out;
}

// Click names -> flat click records. Labels come from the app's i18n packs (ko and en), like metrics.mjs does for decision buttons.
const LABEL_KINDS = [
  ['agree', ['flow.direction.agree', 'flow.direction.agreeAll', 'flow.direction.post']],
  ['object', ['flow.direction.object']],
  ['change', ['flow.direction.fixRow', 'flow.direction.propose']],
  ['directionWrite', ['flow.direction.post', 'flow.direction.propose', 'flow.direction.fixRow', 'flow.direction.fixAi']],
  ['sendConsult', ['flow.consult.send']],
  ['sendAnswer', ['flow.consult.sendAnswer']],
];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const labelOf = (lang, key) => { let cur = PACKS[lang]?.dict; for (const part of key.split('.')) cur = cur && typeof cur === 'object' ? cur[part] : undefined; return typeof cur === 'string' ? cur : null; };
const KIND_RES = LABEL_KINDS.map(([kind, keys]) => [kind, keys.flatMap((k) => ['ko', 'en'].map((l) => labelOf(l, k))).filter(Boolean)
  .map((l) => new RegExp(`^${esc(l.trim()).replace(/\\\{\w+\\\}/g, '\\d+')}(\\s*[·:(].*)?$`, 'i'))]); // the label alone, or the label plus a context suffix ("agree · row"); "Send" never matches "Send answer"

export function clicksFromEvents(events, userIdOf) {
  const out = [];
  for (const e of events || []) {
    if (e?.kind || !e?.person || e.action?.type !== 'click' || e.invalidRef || e.result?.ok === false) continue;
    const userId = userIdOf?.(e.person);
    const name = String(e.action?.name ?? '').trim();
    if (userId == null || !name) continue;
    for (const [kind, res] of KIND_RES) if (kind && res.some((re) => re.test(name))) out.push({ userId, kind, ...(e.t ? { t: e.t } : {}) });
  }
  return out;
}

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
    const match = (clicks || []).some((c) => Number.isSafeInteger(a?.userId) && c?.userId === a.userId && c?.kind === a?.kind
      && (c.rev == null || a.rev == null || c.rev === a.rev) && (c.stageId == null || a.stageId == null || c.stageId === a.stageId));
    if (!match) out.push({ rule: 'noProxyAgree', detail: `answer ${a?.kind ?? '?'} by user ${a?.userId ?? '?'} has no matching click in that user's own window events` });
  }
  const pool = norm((sources || []).map(textOf).join('\n'));
  for (const q of cardQuotes || []) {
    if (!norm(q) || !pool.includes(norm(q))) out.push({ rule: 'quotesInSource', detail: `card quote not found in the scenario sources: ${String(q).slice(0, 120)}` });
  }
  return out;
}

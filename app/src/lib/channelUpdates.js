import { pickable } from './pick.js';
import { ASK_QUOTE_CHARS, quoteCheck, quoteIssue, quoteOf } from '../../core/quotes.mjs';

// Use message identity, never the Mac clock. Opening a panel or sending a
// follow-up without quotes must not acknowledge someone else's new message.
// What I posted myself (including what my own workspace shared) is not news to
// me, so it is never counted as new. My later edit of a quoted message still is.
export function contextRows(roomId, messages, entries, meId = null) {
  const last = entries.findLast(e => e.type === 'me' && e.quotes?.length)?.quotes || [];
  const known = new Map(last.map(q => [q.id, q]));
  const through = Math.max(0, ...known.keys());
  const rows = [];
  for (const m of messages) {
    if (!m || m.roomId !== roomId || m.blockedByViewer || m.concealed || m.threadId) continue;
    const files = Array.isArray(m.meta?.files) ? m.meta.files.filter(f => f?.id && f.name) : [];
    const fileOnly = files.length && (m.body === files[0].name || m.l10n?.key === 'notes.files.count');
    const quote = !fileOnly && pickable(m) ? quoteOf(m) : null;
    if (!quote && !(files.length && pickable({ ...m, body: files[0].name }))) continue;
    const edited = quote && known.has(m.id) && quoteCheck(known.get(m.id), m).state === 'diff';
    const mine = meId != null && m.authorId === meId;
    const later = !!through && m.id > through;
    const change = edited ? 'edited' : quote && later && !mine ? 'new' : '';
    // since: the workspace has not been given this yet. What I wrote in the channel myself counts
    // (my replies are decisions the workspace must know); what my own workspace posted does not.
    // A post that is only files counts too: it has no text to quote, so its files are what gets picked.
    rows.push({ id: m.id, quote, files, author: m.authorName, at: m.createdAt, change, since: edited || (later && !(mine && m.authorIsAi)) });
  }
  return rows.sort((a, b) => b.id - a.id);
}

export function contextFiles(rows) {
  const seen = new Set();
  return rows.flatMap(row => row.files.map(f => {
    const older = seen.has(f.name);
    seen.add(f.name);
    return { messageId: row.id, fileId: f.id, name: f.name, at: row.at, author: row.author, older };
  }));
}

// Picks everything marked since on top of the current picks. Shorter messages go in first, so
// when the size limit is reached it is the longest ones that are left out (and counted) while
// people's replies and decisions, which are short, all make it in.
export function pickSince(rows, draft, picks) {
  const chosen = [...picks];
  let skipped = 0;
  const wanted = rows.filter(row => row.quote && row.since).sort((a, b) => a.quote.text.length - b.quote.text.length);
  for (const row of wanted) {
    if (chosen.some(q => q.id === row.id) || draft.some(q => q.id === row.id && q.text === row.quote.text)) continue;
    const next = selectedContext(rows, draft, [...chosen, row.quote]);
    if (next.stale || next.issue) skipped += 1;
    else chosen.push(row.quote);
  }
  return { picks: chosen, skipped };
}

// File-only posts since the last quote: "pick all" brings their files along (they have nothing to quote).
export const sinceFiles = (rows) => rows.filter(row => !row.quote && row.since).flatMap(row => row.files.map(f => ({ messageId: row.id, fileId: f.id })));

// What "pick all since" would still add: quotable rows that are neither picked nor already in the
// draft, and the files of file-only posts not taken yet (attached or already chosen).
export function sinceWaiting(rows, draft, picks, taken) {
  const files = sinceFiles(rows).filter(f => !taken.has(f.fileId));
  const quotes = rows.filter(row => row.quote && row.since && !picks.some(q => q.id === row.id) && !draft.some(q => q.id === row.id && q.text === row.quote.text));
  return { files, count: quotes.length + new Set(files.map(f => f.messageId)).size };
}

export function selectedContext(rows, draft, picks) {
  const merged = new Map(draft.map(q => [q.id, q]));
  for (const q of picks) {
    const now = rows.find(r => r.id === q.id)?.quote;
    if (!now || now.text !== q.text || now.authorId !== q.authorId || now.at !== q.at) return { stale: true };
    merged.set(now.id, now);
  }
  const quotes = [...merged.values()].sort((a, b) => a.id - b.id);
  return { quotes, issue: quoteIssue(quotes, ASK_QUOTE_CHARS) };
}

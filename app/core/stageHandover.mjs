// Stage hand-over: what the channel already shared before the person who continues a stage arrived.
// Pure module (no files, network or node modules) shared by the Mac and phone screens and the Mac prompt builder.

/**
 * A result handed to the channel: an answer shared from a workspace ("Share to channel"), or a finished
 * to-do's result its owner posted under their own name because the bot did not rewrite it (the server
 * alone sets completedTaskId, the same rule the message list uses to draw it as a finished to-do).
 */
export const isSharedResult = (m) => m?.meta?.shared === true
  && ((m.kind === 'ai_note' && !!m.authorIsAi) || (m.kind === 'chat' && !m.authorIsAi && Number.isSafeInteger(m.meta.completedTaskId)));

/**
 * The stage visit that ended right before the current one, bounded by the "stage moved" notices
 * among the loaded messages: { after, before, at, stageId, label } (message numbers, exclusive; at: when this stage was entered).
 * Message numbers mark the bounds, never a clock. Null when the newest notice is not the move
 * into the current stage (first stage, notice not loaded, or the stage list was edited since).
 */
export function priorVisit(room, messages) {
  const moves = (messages || []).filter((m) => m && Number.isSafeInteger(m.id) && m.roomId === room?.id
    && m.kind === 'system' && !m.deleted && m.meta?.event === 'stage' && m.meta.to?.id).sort((a, b) => a.id - b.id);
  const entry = moves.at(-1);
  if (!entry || !room?.stage || entry.meta.to.id !== room.stage || !entry.meta.from?.id) return null;
  return { after: moves.at(-2)?.id || 0, before: entry.id, at: entry.createdAt, stageId: entry.meta.from.id, label: String(entry.meta.from.label || '') };
}

/**
 * Where a top-level message sits for the hand-over: 'now' (this stage visit), 'prior' (the visit before it)
 * or '' (neither). With a visit the bounds are message numbers, so turning the flow off and on again
 * (which only resets the stage's waiting clock) moves nothing. Without one (first stage, or the notice
 * is not loaded) only the stage's start time can tell, and a room that has none tells nothing.
 * The screens and the prompt share this rule so they never list different messages.
 */
export function handoverSpan(room, visit) {
  const since = Date.parse(room?.stageAt);
  return (m) => {
    if (!Number.isSafeInteger(m?.id)) return '';
    if (visit) return m.id > visit.before ? 'now' : m.id > visit.after && m.id < visit.before ? 'prior' : '';
    return Number.isFinite(since) && Date.parse(m.createdAt) >= since ? 'now' : '';
  };
}

/** First line worth showing as a title: markdown markers dropped, one line, cut to max characters. */
export function firstLine(text, max = 120) {
  const line = String(text ?? '').split('\n').map((s) => s.replace(/^[\s#>*\-`]+/, '').replace(/[*`]+/g, '').replace(/\s+/g, ' ').trim()).find(Boolean) || '';
  const chars = [...line];
  return chars.length > max ? chars.slice(0, max - 1).join('') + '…' : line;
}

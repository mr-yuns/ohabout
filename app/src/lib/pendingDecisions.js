// This runs while the channel information panel is open. Older servers return
// 404; null lets the panel fall back to the questions in its loaded messages.
export function readPendingDecisions(room, roomId, receive) {
  let generation = 0;
  let timer;
  async function load(revision) {
    try {
      const { questions, hasMore } = await room.api('GET', `/api/rooms/${roomId}/pending-decision-questions`);
      if (revision !== generation) return;
      receive(Array.isArray(questions) ? {
        questions: questions.filter(q => !q.locked && !q.concealed && !q.deleted && q.body && q.awaitingUserIds?.length)
          .map(q => ({ id: q.id, title: q.body, awaitingUserIds: q.awaitingUserIds })),
        hasMore: hasMore === true,
      } : { questions: null });
    } catch (error) {
      if (revision === generation) receive({ questions: error?.status === 403 || ['not_member', 'no_room'].includes(error?.code) ? [] : null });
    }
  }
  void load(++generation);
  const off = room.onEvent?.(message => {
    const privacy = message.type === 'blocks.changed' || message.type === 'account.cache.removed' ||
      (message.type === 'room.cleared' && message.roomId === roomId);
    const related = message.type === 'event' && message.roomId === roomId &&
      (['member.changed', 'decision.created'].includes(message.event) ||
       (['message.created', 'message.updated'].includes(message.event) &&
        (['question', 'ai_draft', 'decision_request', 'decision'].includes(message.data?.kind) || message.data?.deleted || message.data?.threadId || message.data?.meta?.replyTo)));
    if (!privacy && !related) return;
    if (privacy || message.event === 'member.changed') receive({ questions: [] });
    clearTimeout(timer);
    const revision = ++generation;
    timer = setTimeout(() => load(revision), 60);
  });
  return () => { generation++; clearTimeout(timer); off?.(); };
}

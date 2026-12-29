// 보내기 허용(GET·PUT /api/me/ai-consents)의 가짜 서버: server/src/aiConsent.mjs 처럼 저장하고 답해요. 규칙 자체의 시험은 server/test/aiConsent.test.js
// rooms: { 워크스페이스 번호: [채널 번호] } · together: 봇 부르기와 내 글을 함께 저장하는 서버인지
export function consentStore({ grants = [], revoked = [], rooms = {}, together = true } = {}) {
  const state = { grants, revoked, together };
  const puts = [];
  const same = (a, b) => a.provider === b.provider && a.scope === b.scope && a.roomId === b.roomId && a.spaceId === b.spaceId;
  const covered = (g) => (g.spaceId === undefined ? g : { ...g, roomIds: rooms[g.spaceId] || [] });
  const api = async (method, path, body) => {
    if (path !== '/api/me/ai-consents') throw new Error('모르는 요청: ' + path);
    if (method === 'PUT') {
      puts.push(body);
      const changes = body.changes || [body];
      // 내 글은 봇 부르기하고만 함께 받고, 그때는 일부러 끈 대화를 켜지 않아요
      const calling = changes.some((g) => g.scope === 'bot');
      if (changes.some((g) => g.scope === 'context') && !changes.every((g) => ['bot', 'context'].includes(g.scope))) throw Object.assign(new Error('bad_request'), { status: 400 });
      if (!state.together && changes.some((g) => g.scope === 'context' && (g.spaceId !== undefined || changes.length > 1))) throw Object.assign(new Error('bad_request'), { status: 400 });
      for (const { allowed, ...g } of changes) {
        if (calling && allowed && g.scope === 'context' && state.revoked.some((x) => same(x, g))) continue;
        state.grants = [...state.grants.filter((x) => !same(x, g)), ...(allowed ? [g] : [])];
        state.revoked = [...state.revoked.filter((x) => !same(x, g)), ...(!allowed && ['context', 'workspace', 'service'].includes(g.scope) ? [g] : [])];
      }
    }
    return { grants: state.grants.map(covered), revoked: state.revoked.map((g) => ({ ...covered(g), ...(g.roomIds ? { roomIds: g.roomIds } : {}) })), tells: true, ...(state.together ? { together: true } : {}) };
  };
  return { state, puts, api };
}

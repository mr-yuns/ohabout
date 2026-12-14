// Private user_settings namespace, outside the settings sync allowlist.
// A room grant belongs to the member's current stay, including across server rollbacks.
const PREFIX = 'ai-consent:';
const MAX_GRANTS = 256;
const PERSONAL = new Set(['ask', 'private', 'images', 'rewrite', 'service']);
const ROOM = new Map([
  ['context', 'authors'], ['bot', 'callers'], ['service', 'serviceCallers'], ['workspace', 'workspaceCallers'],
]);
const key = (roomId) => PREFIX + (roomId ?? 0);
const roomOk = (id) => Number.isSafeInteger(id) && id > 0;

export function createAiConsent({ db, q, now, HttpError, auth, visibleRoom, hit, aiOk, aiValue, pendingAccountDeletions }) {
  const providerOk = (v) => aiOk(v) && aiValue(v) !== 'none';
  const valid = (g) => g?.version === 1 && providerOk(g.provider)
    && (g.roomId === null ? PERSONAL.has(g.scope) : ROOM.has(g.scope) && roomOk(g.roomId));
  const invalid = () => new HttpError(400, 'bad_request', 'errors.bad_request');
  const clear = db.prepare('DELETE FROM user_settings WHERE user_id = ? AND key GLOB ?');
  const forget = db.prepare('DELETE FROM user_settings WHERE user_id = ? AND key = ?');
  const membership = `SELECT m.user_id, m.room_id, m.joined_at, sm.joined_at AS space_joined
    FROM members m JOIN rooms r ON r.id = m.room_id
    JOIN spaces s ON s.id = r.space_id AND s.deleted_at IS NULL
    JOIN space_members sm ON sm.space_id = s.id AND sm.user_id = m.user_id
    JOIN users u ON u.id = m.user_id AND u.status = 'active'`;
  const member = db.prepare(membership + ' WHERE m.room_id = ? AND m.user_id = ?');
  const participants = db.prepare(`SELECT m.*, us.value FROM (${membership}) m
    JOIN user_settings us ON us.user_id = m.user_id AND us.key = ?
    WHERE m.room_id = ? ORDER BY m.user_id`);
  const mine = db.prepare('SELECT key, value FROM user_settings WHERE user_id = ? AND key GLOB ?');

  function read(value, m) {
    let saved;
    try { saved = JSON.parse(value); } catch { return []; }
    if (!Array.isArray(saved?.grants) || saved.grants.length > MAX_GRANTS) return [];
    if (m && (saved.joined !== m.joined_at || saved.spaceJoined !== m.space_joined)) return [];
    return saved.grants.filter((g) => valid(g) && g.roomId === (m?.room_id ?? null))
      .map(({ provider, scope, roomId, version }) => ({ provider, scope, roomId, version }));
  }

  function list(userId) {
    const grants = [];
    for (const row of mine.all(userId, PREFIX + '*')) {
      const roomId = Number(row.key.slice(PREFIX.length));
      const m = roomOk(roomId) && member.get(roomId, userId);
      if (row.key === key(null) || m) grants.push(...read(row.value, m));
    }
    return { grants };
  }

  function put(req, b) {
    const { id } = auth(req);
    if (b?.clear === true && Object.keys(b).length === 1) {
      clear.run(id, PREFIX + '*');
      return { grants: [] };
    }
    if (!valid(b) || typeof b.allowed !== 'boolean' || Object.keys(b).length !== 5) throw invalid();
    const { provider, scope, roomId, version } = b;
    if (roomId !== null) visibleRoom(roomId, id);
    const m = roomId !== null && member.get(roomId, id);
    if (roomId !== null && !m) throw new HttpError(404, 'no_room', 'errors.no_room');
    const remaining = list(id).grants.filter((g) => g.roomId !== roomId || g.provider !== provider || g.scope !== scope);
    if (b.allowed) {
      hit(`ai-consent:${id}`, 60, 'errors.too_fast_7');
      if (remaining.length >= MAX_GRANTS) {
        throw new HttpError(409, 'too_many', 'errors.too_many');
      }
      remaining.push({ provider, scope, roomId, version });
    }
    const grants = remaining.filter((g) => g.roomId === roomId);
    if (grants.length) {
      const saved = m ? { joined: m.joined_at, spaceJoined: m.space_joined, grants } : { grants };
      q.putUserSetting.run(id, key(roomId), JSON.stringify(saved), now());
    } else forget.run(id, key(roomId));
    return { grants: remaining };
  }

  function room(req, b, [id], url) {
    const user = auth(req);
    const roomId = Number(id);
    const providers = url.searchParams.getAll('provider');
    if (!roomOk(roomId) || providers.length !== 1 || !providerOk(providers[0])) throw invalid();
    visibleRoom(roomId, user.id);
    const result = { authors: [], callers: [], serviceCallers: [], workspaceCallers: [] };
    for (const m of participants.all(key(roomId), roomId)) {
      if (pendingAccountDeletions.has(m.user_id)) continue;
      for (const g of read(m.value, m)) {
        if (g.provider === providers[0]) result[ROOM.get(g.scope)].push(m.user_id);
      }
    }
    return result;
  }

  return {
    forget: (roomId, userId) => forget.run(userId, key(roomId)),
    routes: (R, T) => [
      R('GET', '/api/me/ai-consents', (req) => list(auth(req).id)),
      R('PUT', '/api/me/ai-consents', T(put)),
      R('GET', '/api/rooms/(\\d+)/ai-consents', room),
    ],
  };
}

// Private user_settings namespace, outside the settings sync allowlist.
// Room and space grants belong to the member's current stay, including across server rollbacks.
const PREFIX = 'ai-consent:';
const SPACE_PREFIX = PREFIX + 'space:';
const MAX_GRANTS = 256;
// The server ships separately. aiConsent.test.js checks this list against CHAT_PLATFORM_IDS.
export const CONSENT_PROVIDERS = Object.freeze([
  'claude', 'codex', 'cursor', 'copilot', 'gemini', 'antigravity', 'grok', 'opencode', 'opencode2', 'qwen-code', 'kimi',
  'droid', 'kiro', 'goose', 'aug', 'cline', 'kilo', 'hermes', 'devin', 'codebuddy', 'mimo-code', 'omp',
]);
const PERSONAL = new Set(['ask', 'private', 'images', 'files', 'rewrite', 'service']); // files: 폰 새 작업에 첨부한 파일(그림 밖, PH-018 후속)
const SPACE = new Set(['bot', 'service', 'workspace', 'game']);
const MAX_CHANGES = CONSENT_PROVIDERS.length * SPACE.size;
const ROOM = new Map([
  ['context', 'authors'], ['bot', 'callers'], ['service', 'serviceCallers'], ['workspace', 'workspaceCallers'], ['game', 'gameAuthors'],
]);
// A channel row can contain all known combinations plus previously issued provider IDs.
const MAX_ROOM_GRANTS = MAX_GRANTS + CONSENT_PROVIDERS.length * ROOM.size;
const key = (roomId) => PREFIX + (roomId ?? 0);
const spaceKey = (spaceId) => SPACE_PREFIX + spaceId;
const grantKey = (g) => g.spaceId === undefined ? key(g.roomId) : spaceKey(g.spaceId);
const idOk = (id) => Number.isSafeInteger(id) && id > 0;

export function createAiConsent({ db, q, now, HttpError, auth, visibleRoom, hit, aiOk, aiValue, pendingAccountDeletions, onGameConsent }) {
  const providerOk = (v) => aiOk(v) && aiValue(v) !== 'none';
  const valid = (g) => g?.version === 1 && providerOk(g.provider)
    && (g.spaceId !== undefined ? g.roomId === undefined && SPACE.has(g.scope) && idOk(g.spaceId)
      : g.roomId === null ? PERSONAL.has(g.scope) : ROOM.has(g.scope) && idOk(g.roomId));
  const invalid = () => new HttpError(400, 'bad_request', 'errors.bad_request');
  const clear = db.prepare('DELETE FROM user_settings WHERE user_id = ? AND key GLOB ?');
  const forget = db.prepare('DELETE FROM user_settings WHERE user_id = ? AND key = ?');
  const membership = `SELECT m.user_id, m.room_id, m.joined_at, sm.joined_at AS space_joined, r.space_id, r.kind
    FROM members m JOIN rooms r ON r.id = m.room_id
    JOIN spaces s ON s.id = r.space_id AND s.deleted_at IS NULL
    JOIN space_members sm ON sm.space_id = s.id AND sm.user_id = m.user_id
    JOIN users u ON u.id = m.user_id AND u.status = 'active'`;
  const member = db.prepare(membership + ' WHERE m.room_id = ? AND m.user_id = ?');
  const channels = db.prepare(membership + " WHERE m.user_id = ? AND r.space_id = ? AND r.kind != 'dm' ORDER BY m.room_id");
  const consentRows = `SELECT m.*, us.value, ss.value AS space_value FROM (${membership}) m
    LEFT JOIN user_settings us ON us.user_id = m.user_id AND us.key = ? || m.room_id
    LEFT JOIN user_settings ss ON m.kind != 'dm' AND ss.user_id = m.user_id AND ss.key = ? || m.space_id
    WHERE m.room_id = ? AND (us.value IS NOT NULL OR ss.value IS NOT NULL)`;
  const participants = db.prepare(consentRows + ' ORDER BY m.user_id');
  const participant = db.prepare(consentRows + ' AND m.user_id = ?');
  const mine = db.prepare('SELECT key, value FROM user_settings WHERE user_id = ? AND key GLOB ?');

  function read(value, m, spaceId = undefined) {
    if (!value) return [];
    let saved;
    try { saved = JSON.parse(value); } catch { return []; }
    if (!Array.isArray(saved?.grants) || saved.grants.length > (m ? MAX_ROOM_GRANTS : MAX_GRANTS)) return [];
    if (spaceId !== undefined) {
      if (saved.spaceJoined !== m.space_joined) return [];
    } else if (m && (saved.joined !== m.joined_at || saved.spaceJoined !== m.space_joined)) return [];
    const target = spaceId === undefined ? { roomId: m?.room_id ?? null } : { spaceId };
    return saved.grants.filter((g) => valid(g) && grantKey(g) === grantKey(target))
      .map(({ provider, scope, version }) => ({ provider, scope, ...target, version }));
  }

  function effective(m) {
    if (!m || pendingAccountDeletions.has(m.user_id)) return [];
    return [...read(m.value, m), ...read(m.space_value, m, m.space_id)];
  }

  function list(userId) {
    const grants = [];
    for (const row of mine.all(userId, PREFIX + '*')) {
      if (row.key.startsWith(SPACE_PREFIX)) {
        const spaceId = Number(row.key.slice(SPACE_PREFIX.length));
        const sm = idOk(spaceId) && row.key === spaceKey(spaceId) && q.spaceMember.get(spaceId, userId);
        if (!sm) continue;
        const roomIds = channels.all(userId, spaceId).map((m) => m.room_id);
        for (const g of read(row.value, { space_joined: sm.joined_at }, spaceId)) grants.push({ ...g, roomIds });
      } else {
        const roomId = Number(row.key.slice(PREFIX.length));
        const m = idOk(roomId) && row.key === key(roomId) && member.get(roomId, userId);
        if (row.key === key(null) || m) grants.push(...read(row.value, m));
      }
    }
    return { grants };
  }

  // Notify a game only when its effective grant changes. The two scopes may overlap.
  function gameRooms(grants, provider) {
    const rooms = new Set();
    for (const g of grants) {
      if (g.scope !== 'game' || g.provider !== provider) continue;
      for (const id of g.roomIds ?? [g.roomId]) rooms.add(id);
    }
    return rooms;
  }

  function changesOf(body) {
    const batch = body?.changes !== undefined;
    if (batch && (Object.keys(body).length !== 1 || !Array.isArray(body.changes)
      || !body.changes.length || body.changes.length > MAX_CHANGES)) throw invalid();
    const changes = batch ? body.changes : [body];
    const seen = new Set();
    for (const change of changes) {
      if (!valid(change) || typeof change.allowed !== 'boolean' || Object.keys(change).length !== 5) throw invalid();
      if (!batch) continue;
      const pair = change.provider + ':' + change.scope;
      if (!CONSENT_PROVIDERS.includes(change.provider) || seen.has(pair) || change.roomId === null
        || grantKey(change) !== grantKey(changes[0])
        || (change.scope === 'context') !== (changes[0].scope === 'context')) throw invalid();
      seen.add(pair);
    }
    return changes;
  }

  // T(put) wraps all changed settings and game updates in one database transaction.
  function applyChanges(id, changes, current) {
    const { roomId, spaceId } = changes[0];
    let rooms = [];
    if (spaceId !== undefined) {
      if (!q.spaceMember.get(spaceId, id)) throw new HttpError(404, 'no_space', 'errors.no_space');
      rooms = channels.all(id, spaceId);
    } else if (roomId !== null) {
      visibleRoom(roomId, id);
      if (!member.get(roomId, id)) throw new HttpError(404, 'no_room', 'errors.no_room');
    }

    const rows = new Map();
    for (const { roomIds, ...g } of current) {
      const k = grantKey(g);
      if (!rows.has(k)) rows.set(k, []);
      rows.get(k).push(g);
    }
    const touched = new Set();
    function setGrant(target, provider, scope, allowed) {
      const k = grantKey(target);
      const row = rows.get(k) || [];
      const kept = row.filter((g) => g.provider !== provider || g.scope !== scope);
      const wasAllowed = kept.length < row.length;
      if (wasAllowed === allowed) return false;
      if (allowed) kept.push({ ...target, provider, scope, version: 1 });
      rows.set(k, kept);
      touched.add(k);
      return true;
    }

    let granting = false;
    for (const { provider, scope, allowed } of changes) {
      if (spaceId !== undefined) {
        // A space choice replaces all channel choices for this exact provider and purpose.
        for (const m of rooms) setGrant({ roomId: m.room_id }, provider, scope, false);
        if (setGrant({ spaceId }, provider, scope, allowed) && allowed) granting = true;
        continue;
      }
      const covering = current.find((g) => g.provider === provider && g.scope === scope && g.roomIds?.includes(roomId));
      if (covering) {
        setGrant({ roomId }, provider, scope, false);
        if (!allowed) {
          setGrant({ spaceId: covering.spaceId }, provider, scope, false);
          for (const rid of covering.roomIds) if (rid !== roomId) setGrant({ roomId: rid }, provider, scope, true);
        }
      } else if (setGrant({ roomId }, provider, scope, allowed) && allowed) granting = true;
    }

    // Splitting a space only narrows access. Even at the limit, keep the other rooms
    // and permit revocation. New grants still have to fit the normal storage budget.
    if (granting) {
      hit(`ai-consent:${id}`, 60, 'errors.too_fast_7');
      let count = 0;
      // Count a room or space's supported platform choices as a single settings row.
      // Personal and legacy provider grants are still counted individually.
      for (const [k, grants] of rows) {
        if (k === key(null)) count += grants.length;
        else {
          const legacy = grants.filter((g) => !CONSENT_PROVIDERS.includes(g.provider)).length;
          count += legacy + (legacy < grants.length ? 1 : 0);
        }
      }
      if (count > MAX_GRANTS) throw new HttpError(409, 'too_many', 'errors.too_many');
    }
    for (const k of touched) {
      const grants = rows.get(k);
      if (!grants.length) {
        forget.run(id, k);
        continue;
      }
      const first = grants[0];
      const saved = { grants };
      if (first.spaceId !== undefined) {
        saved.spaceJoined = q.spaceMember.get(first.spaceId, id).joined_at;
      } else if (first.roomId !== null) {
        const m = member.get(first.roomId, id);
        saved.joined = m.joined_at;
        saved.spaceJoined = m.space_joined;
      }
      q.putUserSetting.run(id, k, JSON.stringify(saved), now());
    }
  }

  function put(req, b) {
    const { id } = auth(req);
    if (b?.clear === true && Object.keys(b).length === 1) {
      const games = list(id).grants.filter((g) => g.scope === 'game');
      clear.run(id, PREFIX + '*');
      for (const provider of new Set(games.map((g) => g.provider))) {
        for (const roomId of gameRooms(games, provider)) onGameConsent(id, roomId, provider, false);
      }
      return { grants: [] };
    }
    const changes = changesOf(b);
    const current = list(id).grants;
    applyChanges(id, changes, current);
    const result = list(id);
    for (const { provider, scope } of changes) {
      if (scope !== 'game') continue;
      const before = gameRooms(current, provider);
      const after = gameRooms(result.grants, provider);
      for (const rid of before) if (!after.has(rid)) onGameConsent(id, rid, provider, false);
      for (const rid of after) if (!before.has(rid)) onGameConsent(id, rid, provider, true);
    }
    return result;
  }

  function room(req, b, [id], url) {
    const user = auth(req);
    const roomId = Number(id);
    const providers = url.searchParams.getAll('provider');
    if (!idOk(roomId) || providers.length !== 1 || !providerOk(providers[0])) throw invalid();
    visibleRoom(roomId, user.id);
    const result = { authors: [], callers: [], serviceCallers: [], workspaceCallers: [], gameAuthors: [] };
    for (const m of participants.all(PREFIX, SPACE_PREFIX, roomId)) {
      const scopes = new Set(effective(m).filter((g) => g.provider === providers[0]).map((g) => g.scope));
      for (const scope of scopes) result[ROOM.get(scope)].push(m.user_id);
    }
    return result;
  }

  return {
    gameAllowed(roomId, provider, userId) {
      return effective(participant.get(PREFIX, SPACE_PREFIX, roomId, userId))
        .some((g) => g.scope === 'game' && g.provider === provider);
    },
    forget: (roomId, userId) => forget.run(userId, key(roomId)),
    forgetSpace: (spaceId, userId) => forget.run(userId, spaceKey(spaceId)),
    routes: (R, T) => [
      R('GET', '/api/me/ai-consents', (req) => list(auth(req).id)),
      R('PUT', '/api/me/ai-consents', T(put)),
      R('GET', '/api/rooms/(\\d+)/ai-consents', room),
    ],
  };
}

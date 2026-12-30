// Private user_settings namespace, outside the settings sync allowlist.
// Room and space grants belong to the member's current stay, including across server rollbacks.
const PREFIX = 'ai-consent:';
const SPACE_PREFIX = PREFIX + 'space:';
// A `service` grant carries auto: true when the member was asked about a service bot's own schedules and webhooks too. Grants saved before that
// question existed do not, and the app asks once more before it runs those. A change without the mark never removes it.
// When each provider's `ask` grant was last withdrawn: { provider: time }. Outside PREFIX so that revoking everything keeps it.
// A Mac may ask on its own first-ask notice without any grant here, so a missing grant alone does not mean it was withdrawn.
const ASK_REVOKED = 'ai-ask-revoked';
// The same for work a Mac starts without any grant here (a service bot's own schedule included): rows of { provider, scope, version, roomId | spaceId, at }.
// A space row covers every channel of that space the member has not allowed again, and with dms (withdrawn with everything else) its direct messages too.
// Withdrawing the last `service` grant of a provider also adds a personal row (roomId null, all: true) for bot runs outside any channel.
// Leaving a channel or its deletion keeps that row and never adds one. Allowing that provider's service bot anywhere removes it.
// `context` (my posts) is recorded too: calling a bot asks for `bot` and `context` together, so the apps must know who turned `context` off on purpose.
// `bot` (the channel bot) is recorded so that a Mac can tell a member who turned their bot off from one who never chose: a colleague may call the latter's bot.
const WORK_REVOKED = 'ai-work-revoked';
const POSTS = 'context';
const WORK = new Set(['private', 'images', 'files', 'rewrite', 'workspace', 'service', 'bot', POSTS]);
// Withdrawn for every channel at once: rows of { provider, scope, version, at }. Withdrawing the personal `service` grant (the bot home) adds one for that provider,
// and withdrawing everything adds one for each provider and both kinds of bot. A channel the member still allows, or allows again, is not covered.
// Kept apart from the personal row above, which also appears when the last channel was withdrawn on its own and must not reach other channels.
const EVERYWHERE_REVOKED = 'ai-everywhere-revoked';
const BOTS = ['bot', 'service'];
// Work areas start sending without a question, so the apps show them as on until withdrawn.
// Turning one off is therefore recorded even when it was never allowed here. The other purposes ask first.
const OPEN = 'workspace';
const MAX_GRANTS = 256;
// The server ships separately. aiConsent.test.js checks this list against CHAT_PLATFORM_IDS.
export const CONSENT_PROVIDERS = Object.freeze([
  'claude', 'codex', 'cursor', 'copilot', 'gemini', 'antigravity', 'grok', 'opencode', 'opencode2', 'qwen-code', 'kimi',
  'droid', 'kiro', 'goose', 'aug', 'cline', 'kilo', 'hermes', 'devin', 'codebuddy', 'mimo-code', 'omp',
]);
const PERSONAL = new Set(['ask', 'private', 'images', 'files', 'rewrite', 'service']); // files: 폰 새 작업에 첨부한 파일(그림 밖, PH-018 후속)
const SPACE = new Set(['bot', 'service', 'workspace', 'game', POSTS]);
const WITH_POSTS = new Set(['bot', POSTS]); // the only purposes one decision may cover together with my posts
const MAX_CHANGES = CONSENT_PROVIDERS.length * SPACE.size;
const ROOM = new Map([
  [POSTS, 'authors'], ['bot', 'callers'], ['service', 'serviceCallers'], ['workspace', 'workspaceCallers'], ['game', 'gameAuthors'],
]);
// A channel row can contain all known combinations plus previously issued provider IDs.
const MAX_ROOM_GRANTS = MAX_GRANTS + CONSENT_PROVIDERS.length * ROOM.size;
const key = (roomId) => PREFIX + (roomId ?? 0);
const spaceKey = (spaceId) => SPACE_PREFIX + spaceId;
const grantKey = (g) => g.spaceId === undefined ? key(g.roomId) : spaceKey(g.spaceId);
const idOk = (id) => Number.isSafeInteger(id) && id > 0;

export function createAiConsent({ db, q, now, HttpError, auth, visibleRoom, hit, aiOk, aiValue, pendingAccountDeletions, onGameConsent, sendTo }) {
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
  const dms = db.prepare(membership + " WHERE m.user_id = ? AND r.space_id = ? AND r.kind = 'dm' ORDER BY m.room_id");
  const consentRows = `SELECT m.*, us.value, ss.value AS space_value FROM (${membership}) m
    LEFT JOIN user_settings us ON us.user_id = m.user_id AND us.key = ? || m.room_id
    LEFT JOIN user_settings ss ON m.kind != 'dm' AND ss.user_id = m.user_id AND ss.key = ? || m.space_id
    WHERE m.room_id = ? AND (us.value IS NOT NULL OR ss.value IS NOT NULL)`;
  const allDms = db.prepare(membership + " WHERE m.user_id = ? AND r.kind = 'dm' ORDER BY m.room_id");
  const mySpaces = db.prepare('SELECT sm.space_id FROM space_members sm JOIN spaces s ON s.id = sm.space_id AND s.deleted_at IS NULL WHERE sm.user_id = ?');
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
      .map(({ provider, scope, version, auto }) => ({ provider, scope, ...target, version, ...(scope === 'service' && auto === true ? { auto } : {}) }));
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

  // Tells only the member's own devices to read their grants again. No contents. An app that does not know the type ignores it.
  const tell = (userId) => sendTo(userId, { type: 'consents.changed' });
  // Joining a channel can put it under a space row of this member (allowed or withdrawn), so their devices read again.
  function joined(roomId, userId) {
    const m = member.get(roomId, userId);
    if (m && (q.userSetting.get(userId, spaceKey(m.space_id)) || workRevoked(userId).some((g) => g.spaceId === m.space_id || g.roomId === roomId))) tell(userId);
  }

  function askRevoked(userId) {
    try { return JSON.parse(q.userSetting.get(userId, ASK_REVOKED)?.value || '{}'); } catch { return {}; }
  }
  // Record a withdrawn ask grant, and forget it once the member allows that provider again.
  function markAsk(userId, before, after) {
    const asks = (grants) => new Set(grants.filter((g) => g.scope === 'ask').map((g) => g.provider));
    const had = asks(before), has = asks(after);
    const revoked = askRevoked(userId);
    const next = Object.fromEntries(Object.entries(revoked).filter(([provider]) => !has.has(provider)));
    for (const provider of had) if (!has.has(provider)) next[provider] = now();
    if (JSON.stringify(next) === JSON.stringify(revoked)) return;
    if (Object.keys(next).length) q.putUserSetting.run(userId, ASK_REVOKED, JSON.stringify(next), now());
    else forget.run(userId, ASK_REVOKED);
  }
  const rowsIn = (userId, name) => { try { const rows = JSON.parse(q.userSetting.get(userId, name)?.value || '[]'); return Array.isArray(rows) ? rows : []; } catch { return []; } };
  const workRevoked = (userId) => rowsIn(userId, WORK_REVOKED);
  // Record bots withdrawn everywhere, and forget them once allowed everywhere again. True when the record changed.
  function markEverywhere(userId, off, on) {
    const old = rowsIn(userId, EVERYWHERE_REVOKED);
    const same = (a, b) => a.provider === b.provider && a.scope === b.scope;
    const next = old.filter((r) => !on.some((g) => same(r, g)));
    for (const { provider, scope } of off) if (!next.some((r) => same(r, { provider, scope }))) next.push({ provider, scope, version: 1, at: now() });
    if (JSON.stringify(next) === JSON.stringify(old)) return false;
    if (next.length) q.putUserSetting.run(userId, EVERYWHERE_REVOKED, JSON.stringify(next), now());
    else forget.run(userId, EVERYWHERE_REVOKED);
    return true;
  }
  const isHome = (g) => g.scope === 'service' && g.roomId === null;
  // A live personal grant always wins: a server without this record may have saved it. Before this record, only a personal row
  // without `all` is known to come from the bot home itself.
  function everywhereRows(userId, grants) {
    const rows = rowsIn(userId, EVERYWHERE_REVOKED);
    const older = workRevoked(userId).filter((g) => isHome(g) && !g.all && !rows.some((r) => r.scope === 'service' && r.provider === g.provider));
    return [...rows, ...older.map(({ provider, scope, version, at }) => ({ provider, scope, version, at }))]
      .filter((r) => r.scope !== 'service' || !grants.some((g) => isHome(g) && g.provider === r.provider));
  }
  const useKey = (g, roomId = g.spaceId === undefined ? g.roomId : 'space' + g.spaceId) => [g.provider, g.scope, roomId].join(':');
  const roomKeys = (grants) => new Set(grants.flatMap((g) => (g.roomIds || [g.roomId]).map((id) => useKey(g, id))));
  // Record withdrawn work grants, and forget them once allowed again. True when the record changed.
  function markWork(userId, before, after, changes) {
    const old = workRevoked(userId);
    const rows = new Map(old.map((g) => [useKey(g), g]));
    const off = (g) => { if (!rows.has(useKey(g))) rows.set(useKey(g), { ...g, at: now() }); };
    const had = new Map();
    for (const g of before) {
      if (WORK.has(g.scope)) for (const roomId of g.roomIds || [g.roomId]) had.set(useKey(g, roomId), { provider: g.provider, scope: g.scope, version: g.version, roomId });
    }
    for (const g of changes) {
      if (g.allowed || !WORK.has(g.scope)) continue;
      if (g.spaceId === undefined) {
        if (g.scope === OPEN || g.scope === POSTS) had.set(useKey(g), { provider: g.provider, scope: g.scope, version: g.version, roomId: g.roomId });
        continue;
      }
      const keys = channels.all(userId, g.spaceId).map((m) => useKey(g, m.room_id));
      if (g.scope !== OPEN && !before.some((x) => useKey(x) === useKey(g)) && !keys.some((k) => had.has(k))) continue;
      off({ provider: g.provider, scope: g.scope, version: g.version, spaceId: g.spaceId });
      if (g.dms) rows.set(useKey(g), { ...rows.get(useKey(g)), dms: true });
      for (const k of keys) { had.delete(k); rows.delete(k); }
    }
    const allowed = roomKeys(after);
    for (const g of after) {
      if (!WORK.has(g.scope)) continue;
      // Allowing a whole space again covers its channels. Direct messages withdrawn with everything else stay off until allowed there.
      if (rows.get(useKey(g))?.dms) {
        for (const { room_id: roomId } of dms.all(userId, g.spaceId)) if (!allowed.has(useKey(g, roomId))) had.set(useKey(g, roomId), { provider: g.provider, scope: g.scope, version: g.version, roomId });
      }
      for (const k of [useKey(g), ...(g.roomIds || []).map((id) => useKey(g, id))]) { had.delete(k); rows.delete(k); }
    }
    for (const g of had.values()) off(g);
    const services = (grants) => new Set(grants.filter((g) => g.scope === 'service').map((g) => g.provider));
    const left = services(after);
    for (const [k, g] of rows) if (g.all && left.has(g.provider)) rows.delete(k);
    for (const provider of services(before)) {
      const g = { provider, scope: 'service', version: 1, roomId: null };
      // A personal grant withdrawn earlier on its own keeps its row: only allowing that one again removes it.
      if (!left.has(provider) && !old.some((x) => useKey(x) === useKey(g))) rows.set(useKey(g), { ...g, at: now(), all: true });
    }
    const next = [...rows.values()];
    if (JSON.stringify(next) === JSON.stringify(old)) return false;
    if (next.length) q.putUserSetting.run(userId, WORK_REVOKED, JSON.stringify(next), now());
    else forget.run(userId, WORK_REVOKED);
    return true;
  }
  // Only places the member is still in. A space row lists its channels, as a space grant does.
  function workRows(userId, grants) {
    const allowed = roomKeys(grants);
    return workRevoked(userId).flatMap(({ all, dms: withDms, ...g }) => {
      if (g.spaceId !== undefined) return q.spaceMember.get(g.spaceId, userId) ? [{ ...g, roomIds: [...channels.all(userId, g.spaceId), ...(withDms ? dms.all(userId, g.spaceId) : [])].map((m) => m.room_id).filter((id) => !allowed.has(useKey(g, id))) }] : [];
      return (g.roomId === null || member.get(g.roomId, userId)) && !allowed.has(useKey(g)) ? [g] : [];
    });
  }
  // Channels where the member turned off my posts for this provider. A question about calling a bot covers both purposes but never turns this back on.
  // split: true when any choice of that kind was made in the workspace being allowed, also about a channel the member has left. A workspace grant would undo it on their return.
  function postsOff(userId, provider, current, spaceId) {
    const mine = (g) => g.scope === POSTS && g.provider === provider;
    const off = new Set(workRows(userId, current).filter(mine).flatMap((g) => g.roomIds || [g.roomId]));
    return { off, split: spaceId !== undefined && workRevoked(userId).some((g) => mine(g) && (g.spaceId ?? q.room.get(g.roomId)?.space_id) === spaceId) };
  }
  function own(userId) {
    const { grants } = list(userId);
    const revoked = [...Object.entries(askRevoked(userId)).map(([provider, at]) => ({ provider, scope: 'ask', at })), ...workRows(userId, grants)];
    // tells: this server sends consents.changed, so a connected app need not ask again before every send.
    // auto: this server keeps the mark on service grants. Without it an app cannot tell the two apart and treats every service grant as both.
    // together: one decision may allow `bot` and `context` at once, for a channel or a whole workspace.
    // allowAll: this server takes { allow: [providers] }.
    // everywhere: bots withdrawn for every channel the member does not allow. Always present: without it (an older server) `bot` is never in `revoked` either.
    return { grants, ...(revoked.length ? { revoked } : {}), everywhere: everywhereRows(userId, grants), tells: true, auto: true, together: true, allowAll: true };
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
      const marked = change?.auto !== undefined;
      if (!valid(change) || typeof change.allowed !== 'boolean' || Object.keys(change).length !== (marked ? 6 : 5)
        || (marked && !(change.auto === true && change.allowed && change.scope === 'service'))) throw invalid();
      if (!batch) continue;
      const pair = change.provider + ':' + change.scope;
      if (!CONSENT_PROVIDERS.includes(change.provider) || seen.has(pair) || change.roomId === null
        || grantKey(change) !== grantKey(changes[0])
        || (changes.some((c) => c?.scope === POSTS) && !WITH_POSTS.has(change.scope))) throw invalid();
      seen.add(pair);
    }
    return changes;
  }

  function rowsOf(current) {
    const rows = new Map();
    for (const { roomIds, ...g } of current) {
      const k = grantKey(g);
      if (!rows.has(k)) rows.set(k, []);
      rows.get(k).push(g);
    }
    return rows;
  }
  // New grants have to fit the normal storage budget.
  const pace = (id) => hit(`ai-consent:${id}`, 60, 'errors.too_fast_7');
  function checkBudget(id, rows) {
    const direct = new Set(allDms.all(id).map((m) => key(m.room_id)));
    let count = 0;
    // Count a room or space's supported platform choices as a single settings row. A direct message's row is free:
    // allowing everything writes one for each, and there can be no more of them than the member's conversations.
    // Personal and legacy provider grants are still counted individually.
    for (const [k, grants] of rows) {
      if (k === key(null)) count += grants.length;
      else {
        const legacy = grants.filter((g) => !CONSENT_PROVIDERS.includes(g.provider)).length;
        count += legacy + (legacy < grants.length && !direct.has(k) ? 1 : 0);
      }
    }
    if (count > MAX_GRANTS) throw new HttpError(409, 'too_many', 'errors.too_many');
  }

  // T(put) wraps all changed settings and game updates in one database transaction.
  // all: the rows shared by every target of allowing everything. It also turns on my posts where they were off, and the caller checks the budget once.
  function applyChanges(id, changes, current, all = null) {
    const { roomId, spaceId } = changes[0];
    let rooms = [];
    if (spaceId !== undefined) {
      if (!q.spaceMember.get(spaceId, id)) throw new HttpError(404, 'no_space', 'errors.no_space');
      rooms = channels.all(id, spaceId);
    } else if (roomId !== null) {
      visibleRoom(roomId, id);
      if (!member.get(roomId, id)) throw new HttpError(404, 'no_room', 'errors.no_room');
    }

    const rows = all || rowsOf(current);
    const covers = all && roomId !== null ? [] : current; // a workspace grant never covers a direct message
    const touched = new Set();
    const saved = (target, provider, scope) => rows.get(grantKey(target))?.find((g) => g.provider === provider && g.scope === scope);
    function setGrant(target, provider, scope, allowed, auto = false) {
      const k = grantKey(target);
      const was = saved(target, provider, scope);
      if (allowed ? was && (was.auto || !auto) : !was) return false;
      const kept = (rows.get(k) || []).filter((g) => g !== was);
      if (allowed) kept.push({ ...target, provider, scope, version: 1, ...(auto ? { auto } : {}) });
      rows.set(k, kept);
      touched.add(k);
      return true;
    }

    let granting = false;
    const calling = !all && changes.some((g) => g.scope === 'bot');
    for (const { provider, scope, allowed, auto } of changes) {
      const { off, split } = calling && scope === POSTS && allowed ? postsOff(id, provider, current, spaceId) : { off: new Set() };
      if (off.has(roomId)) continue;
      if (split) {
        for (const m of rooms) if (!off.has(m.room_id) && setGrant({ roomId: m.room_id }, provider, scope, true)) granting = true;
        continue;
      }
      if (spaceId !== undefined) {
        // A space choice replaces all channel choices for this exact provider and purpose, except an automation mark that the space would not carry.
        const marked = !allowed || auto || saved({ spaceId }, provider, scope)?.auto;
        for (const m of rooms) if (marked || !saved({ roomId: m.room_id }, provider, scope)?.auto) setGrant({ roomId: m.room_id }, provider, scope, false);
        if (setGrant({ spaceId }, provider, scope, allowed, auto) && allowed) granting = true;
        continue;
      }
      const covering = covers.find((g) => g.provider === provider && g.scope === scope && g.roomIds?.includes(roomId));
      if (covering) {
        const own = saved({ roomId }, provider, scope);
        if (allowed && !covering.auto && (auto || own?.auto)) {
          if (setGrant({ roomId }, provider, scope, true, true)) granting = true;
          continue;
        }
        setGrant({ roomId }, provider, scope, false);
        if (!allowed) {
          setGrant({ spaceId: covering.spaceId }, provider, scope, false);
          for (const rid of covering.roomIds) if (rid !== roomId) setGrant({ roomId: rid }, provider, scope, true, covering.auto);
        }
      } else if (setGrant({ roomId }, provider, scope, allowed, auto) && allowed) granting = true;
    }

    // Splitting a space only narrows access. Even at the limit, keep the other rooms
    // and permit revocation. New grants still have to fit the normal storage budget.
    if (granting && !all) {
      pace(id);
      checkBudget(id, rows);
    }
    for (const k of touched) {
      const grants = rows.get(k);
      if (!grants.length) {
        forget.run(id, k);
        continue;
      }
      const first = grants[0];
      const row = { grants };
      if (first.spaceId !== undefined) {
        row.spaceJoined = q.spaceMember.get(first.spaceId, id).joined_at;
      } else if (first.roomId !== null) {
        const m = member.get(first.roomId, id);
        row.joined = m.joined_at;
        row.spaceJoined = m.space_joined;
      }
      q.putUserSetting.run(id, k, JSON.stringify(row), now());
    }
  }

  // Everything these providers may be asked about: my own requests, every workspace and every direct message.
  // The targets never share a settings row, so each one can be read from the same `current`.
  function allowAll(id, body, current) {
    const { allow } = body;
    if (Object.keys(body).length !== 1 || !Array.isArray(allow) || !allow.length || new Set(allow).size !== allow.length
      || !allow.every((provider) => CONSENT_PROVIDERS.includes(provider))) throw invalid();
    pace(id);
    const rows = rowsOf(current);
    const targets = [
      [{ roomId: null }, PERSONAL],
      ...mySpaces.all(id).map((s) => [{ spaceId: s.space_id }, SPACE]),
      ...allDms.all(id).map((m) => [{ roomId: m.room_id }, SPACE]),
    ];
    const done = targets.map(([target, scopes]) => {
      const changes = allow.flatMap((provider) => [...scopes].map((scope) => ({ ...target, provider, scope, version: 1, allowed: true, ...(scope === 'service' ? { auto: true } : {}) })));
      applyChanges(id, changes, current, rows);
      return changes;
    });
    checkBudget(id, rows);
    return done.flat();
  }

  function put(req, b) {
    const { id } = auth(req);
    if (b?.clear === true && Object.keys(b).length === 1) {
      const { grants } = list(id);
      const games = grants.filter((g) => g.scope === 'game');
      clear.run(id, PREFIX + '*');
      markAsk(id, grants, []);
      // The next question about a bot names my posts again, so turning everything off is not recorded as a choice about them. An earlier one is kept.
      const work = grants.filter((g) => g.scope !== POSTS);
      // Everything off includes the work areas of every workspace and direct message, whether they were ever allowed or not.
      const open = mySpaces.all(id).flatMap((s) => CONSENT_PROVIDERS.map((provider) => ({ provider, scope: OPEN, version: 1, spaceId: s.space_id, dms: true })));
      const everywhere = markEverywhere(id, CONSENT_PROVIDERS.flatMap((provider) => BOTS.map((scope) => ({ provider, scope }))), []);
      if (markWork(id, work, [], [...work, ...open]) || everywhere || grants.length) tell(id);
      for (const provider of new Set(games.map((g) => g.provider))) {
        for (const roomId of gameRooms(games, provider)) onGameConsent(id, roomId, provider, false);
      }
      return own(id);
    }
    const current = list(id).grants;
    const changes = b?.allow === undefined ? changesOf(b) : allowAll(id, b, current);
    if (b?.allow === undefined) applyChanges(id, changes, current);
    const result = list(id);
    markAsk(id, current, result.grants);
    const home = changes.filter((g) => isHome(g) && !g.allowed && current.some((x) => isHome(x) && x.provider === g.provider));
    const again = b?.allow === undefined ? changes.filter((g) => isHome(g) && g.allowed) : b.allow.flatMap((provider) => BOTS.map((scope) => ({ provider, scope })));
    const everywhere = markEverywhere(id, home, again);
    if (markWork(id, current, result.grants, changes) || everywhere || JSON.stringify(result.grants) !== JSON.stringify(current)) tell(id);
    for (const provider of new Set(changes.filter((g) => g.scope === 'game').map((g) => g.provider))) {
      const before = gameRooms(current, provider);
      const after = gameRooms(result.grants, provider);
      for (const rid of before) if (!after.has(rid)) onGameConsent(id, rid, provider, false);
      for (const rid of after) if (!before.has(rid)) onGameConsent(id, rid, provider, true);
    }
    return own(id);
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
    joined,
    forget: (roomId, userId) => { if (forget.run(userId, key(roomId)).changes) tell(userId); },
    forgetSpace: (spaceId, userId) => { if (forget.run(userId, spaceKey(spaceId)).changes) tell(userId); },
    routes: (R, T) => [
      R('GET', '/api/me/ai-consents', (req) => own(auth(req).id)),
      R('PUT', '/api/me/ai-consents', T(put)),
      R('GET', '/api/rooms/(\\d+)/ai-consents', room),
    ],
  };
}

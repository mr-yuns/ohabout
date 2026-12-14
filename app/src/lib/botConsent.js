import { hasGrant, spaceScope } from '../../core/aiGrant.mjs';
export { exactGrant, hasGrant } from '../../core/aiGrant.mjs';
import { isChatPlatform, platformOf } from '../../electron/agentPlatforms.mjs';

export const CONSENT_PATH = '/api/me/ai-consents';

export function providerName(id) {
  const platform = platformOf(id);
  return platform ? [platform.label, platform.maker].filter(Boolean).join(' · ') : id;
}

export function spaceEligible(grant, room) {
  return !!room && !room.dm && !room.archived && room.id === grant?.roomId && Number.isSafeInteger(room.id) && room.id > 0
    && Number.isSafeInteger(room.spaceId) && room.spaceId > 0 && spaceScope(grant.scope);
}

function unknownProvider() {
  return Object.assign(new Error('unknown_ai_provider'), { code: 'unknown_ai_provider' });
}

export function botGrant(provider, scope, roomId) {
  if (typeof provider !== 'string' || !isChatPlatform(provider)
    || !['bot', 'service', 'context', 'game'].includes(scope)
    || (!(Number.isSafeInteger(roomId) && roomId > 0) && !(scope === 'service' && roomId === null))) throw unknownProvider();
  return { provider, scope, roomId, version: 1 };
}

export function gameGrant(provider, roomId) {
  if (typeof provider !== 'string' || !isChatPlatform(provider) || !Number.isSafeInteger(roomId) || roomId <= 0) return null;
  return { provider, scope: 'game', roomId, version: 1 };
}

// Existing games pin the referee platform. Only creation and referee replacement use current membership.
export function gameConsentFor(game, path, body, members = []) {
  if (!['create', 'join', 'start', 'move', 'referee', 'resume'].includes(path)) return null;
  if (path === 'move' && ['vote', 'skip', 'night'].includes(body?.kind)) return null;
  if (!game?.referee && path !== 'referee') return null;
  const target = path === 'create' ? game.referee : path === 'referee' ? body?.userId : null;
  const provider = path === 'create' || path === 'referee'
    ? members?.find((m) => m.userId === target && !m.disabled)?.ai
    : game.referee.ai;
  const grant = gameGrant(provider, game.roomId);
  if (!grant) throw unknownProvider();
  return grant;
}

export async function ownedServiceGrant(id, roomId, userId, getBot) {
  if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(userId) || userId <= 0 || !getBot) throw unknownProvider();
  const bot = await getBot(id);
  if (bot?.id !== id || bot.ownerId !== userId || bot.settingsUnsigned) throw unknownProvider();
  return botGrant(bot.settings?.platform, 'service', roomId);
}

// Resolve after macro expansion. Never infer another owner's private service settings from past runs.
export async function botGrants({ roomId, meta, members = [], svcBots = [], userId, getBot }) {
  const grants = [];
  const add = (grant) => { if (!hasGrant(grants, grant)) grants.push(grant); };
  for (const id of meta?.aiMentions || []) {
    add(botGrant(members.find((m) => m.userId === id && !m.disabled)?.ai, 'bot', roomId));
  }
  for (const id of meta?.svcMentions || []) {
    const placed = svcBots.find((b) => b.id === id);
    if (!placed || placed.ownerId !== userId) throw unknownProvider();
    add(await ownedServiceGrant(id, roomId, userId, getBot));
  }
  return grants;
}

export async function readGrants(api, change) {
  if (change?.spaceId !== undefined) {
    const { spaceId, provider, scope, version, allowed } = change;
    change = { spaceId, provider, scope, version, allowed };
  }
  const result = change ? await api('PUT', CONSENT_PATH, change) : await api('GET', CONSENT_PATH);
  if (!Array.isArray(result?.grants)) throw new Error('invalid_ai_consents');
  return result.grants;
}

// Wait for every decision before saving any. Recheck the complete server response before sending.
export async function requireGrants(api, grants, confirm, current) {
  if (!grants.length) return true;
  if (!current()) return false;
  let saved = await readGrants(api);
  const missing = grants.filter((g) => !hasGrant(saved, g));
  const decisions = [];
  for (const grant of missing) {
    if (!current()) return false;
    const choice = await confirm(grant);
    if (choice === true) decisions.push(grant);
    else if (Number.isSafeInteger(choice?.spaceId) && choice.spaceId > 0 && spaceScope(grant.scope)
      && Number.isSafeInteger(grant.roomId) && grant.roomId > 0) {
      const { provider, scope, version } = grant;
      decisions.push({ spaceId: choice.spaceId, provider, scope, version });
    } else return false;
  }
  for (const grant of decisions) {
    if (!current()) return false;
    saved = await readGrants(api, { ...grant, allowed: true });
  }
  if (!grants.every((g) => hasGrant(saved, g))) throw new Error('missing_ai_consent');
  return current();
}

export function separateGrants(grants, rooms, spaces) {
  const spaceIds = spaces && new Set(spaces.filter((s) => s.joined !== false && !s.deleted).map((s) => s.id));
  const channelIds = new Set(rooms.filter((r) => r.joined !== false && !r.archived && !r.dm
    && (!spaceIds || spaceIds.has(r.spaceId))).map((r) => r.id));
  return grants.filter((g) => g.spaceId ? !!spaceIds && !spaceIds.has(g.spaceId)
    : !(spaceScope(g.scope) && channelIds.has(g.roomId)));
}

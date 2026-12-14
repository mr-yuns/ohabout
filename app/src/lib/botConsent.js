import { isChatPlatform, platformOf } from '../../electron/agentPlatforms.mjs';

export const CONSENT_PATH = '/api/me/ai-consents';

export function providerName(id) {
  const platform = platformOf(id);
  return platform ? [platform.label, platform.maker].filter(Boolean).join(' · ') : id;
}

export function hasGrant(grants, grant) {
  return grant?.version === 1 && Array.isArray(grants) && grants.some((g) =>
    g?.version === 1 && g.provider === grant.provider && g.scope === grant.scope && g.roomId === grant.roomId);
}

function unknownProvider() {
  return Object.assign(new Error('unknown_ai_provider'), { code: 'unknown_ai_provider' });
}

export function botGrant(provider, scope, roomId) {
  if (typeof provider !== 'string' || !isChatPlatform(provider)
    || !['bot', 'service', 'context'].includes(scope)
    || (!(Number.isSafeInteger(roomId) && roomId > 0) && !(scope === 'service' && roomId === null))) throw unknownProvider();
  return { provider, scope, roomId, version: 1 };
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
  for (const grant of missing) {
    if (!current() || !await confirm(grant)) return false;
  }
  for (const grant of missing) {
    if (!current()) return false;
    saved = await readGrants(api, { ...grant, allowed: true });
  }
  if (!grants.every((g) => hasGrant(saved, g))) throw new Error('missing_ai_consent');
  return current();
}

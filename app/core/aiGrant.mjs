const positive = (id) => Number.isSafeInteger(id) && id > 0;
export const spaceScope = (scope) => ['workspace', 'game', 'bot', 'service', 'context'].includes(scope);

// grant.auto: a service bot's own schedules and webhooks. A service grant saved before the app asked about those does not carry the mark (정함 149).
function samePurpose(g, grant) {
  return grant?.version === 1 && g?.version === 1 && g.provider === grant.provider && g.scope === grant.scope && (grant.auto !== true || g.auto === true);
}
/** The same grant without the automation mark: what every service grant covered before, and what a withdrawal always covers. */
export const plainGrant = ({ auto: _auto, ...grant }) => grant;

export function exactGrant(grants, grant) {
  return Array.isArray(grants) && grants.some((g) => samePurpose(g, grant)
    && (grant.spaceId !== undefined
      ? positive(grant.spaceId) && spaceScope(grant.scope) && grant.roomId === undefined && g.roomId === undefined && g.spaceId === grant.spaceId
      : g.spaceId === undefined && (grant.roomId === null || positive(grant.roomId)) && g.roomId === grant.roomId));
}

// The server derives roomIds from current membership, excluding direct messages.
export function hasGrant(grants, grant) {
  return exactGrant(grants, grant) || (positive(grant?.roomId) && grant.spaceId === undefined && spaceScope(grant.scope)
    && Array.isArray(grants) && grants.some((g) => samePurpose(g, grant) && positive(g.spaceId) && g.roomId === undefined
      && Array.isArray(g.roomIds) && g.roomIds.includes(grant.roomId)));
}

/**
 * Whether the owner turned this bot off in that channel, so it does not work there whoever calls it. off: the owner's withdrawn rows (electron/sendConsent.mjs).
 * A row with everywhere (the bot home or everything withdrawn) covers every channel except those the owner still allows (except). No row means the owner never chose.
 */
export const botOff = (off, grant) => hasGrant(off, grant) || (positive(grant?.roomId) && Array.isArray(off)
  && off.some((g) => g?.everywhere === true && samePurpose(g, grant) && !(g.except || []).includes(grant.roomId)));

const positive = (id) => Number.isSafeInteger(id) && id > 0;
export const spaceScope = (scope) => ['workspace', 'game', 'bot', 'service'].includes(scope);

function samePurpose(g, grant) {
  return grant?.version === 1 && g?.version === 1 && g.provider === grant.provider && g.scope === grant.scope;
}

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

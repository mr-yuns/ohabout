import { PUBLIC_SITE_ORIGIN } from './brand.mjs';
import { koT } from './i18n/index.mjs';

export const INVITE_URL_SCHEME = 'ohabout';
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function inviteToken(value) {
  return typeof value === 'string' && TOKEN.test(value) ? value : null;
}

export function makeInviteLink(token) {
  if (!inviteToken(token)) throw Object.assign(new Error(koT('core.invite.makeFailed')), { key: 'core.invite.makeFailed' });
  return `${PUBLIC_SITE_ORIGIN}/invite#${token}`;
}

export function inviteTokenFromUrl(raw) {
  if (typeof raw !== 'string' || raw.length > 256) return null;
  try {
    const url = new URL(raw);
    if (url.username || url.password || url.search) return null;
    if (url.origin === PUBLIC_SITE_ORIGIN && url.pathname === '/invite') return inviteToken(url.hash.slice(1));
    if (url.protocol === `${INVITE_URL_SCHEME}:` && url.host === 'invite' && !url.hash) return inviteToken(url.pathname.slice(1));
  } catch {}
  return null;
}

export function pendingInvite(saved, now = Date.now()) {
  const at = saved?.at;
  if (!Number.isSafeInteger(at) || at > now || now - at >= WEEK_MS) return null;
  return inviteToken(saved.token);
}

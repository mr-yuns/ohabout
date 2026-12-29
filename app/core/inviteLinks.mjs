import { PUBLIC_SITE_ORIGIN } from './brand.mjs';
import { koT } from './i18n/index.mjs';

export const INVITE_URL_SCHEME = 'ohabout';
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function inviteToken(value) {
  return typeof value === 'string' && TOKEN.test(value) ? value : null;
}

const nameOf = (host) => host.replace(/^www\./, '');
const OFFICIAL_NAME = nameOf(new URL(PUBLIC_SITE_ORIGIN).host);

// 링크의 앞부분: 지금 연결된 서버의 주소. 공식 서버(www 없이 적었거나 http 로 적은 것도)이거나 주소를 모르면 공식 주소예요
function inviteBase(server) {
  try {
    const url = new URL(server);
    if (['https:', 'http:'].includes(url.protocol) && nameOf(url.host) !== OFFICIAL_NAME) return `${url.origin}${url.pathname.replace(/\/+$/, '')}/invite#`;
  } catch {}
  return `${PUBLIC_SITE_ORIGIN}/invite#`;
}

/** 초대 링크. server: 지금 연결된 서버의 주소(받는 사람이 그 서버의 초대 페이지를 열어요) */
export function makeInviteLink(token, server = '') {
  if (!inviteToken(token)) throw Object.assign(new Error(koT('core.invite.makeFailed')), { key: 'core.invite.makeFailed' });
  return inviteBase(server) + token;
}

/** 초대 링크의 비밀값. 공식 주소·앱을 여는 주소(ohabout://)·지금 연결된 서버(server)의 주소만 읽고, 서버의 주소는 앱이 만드는 글자 그대로일 때만이에요 */
export function inviteTokenFromUrl(raw, server = '') {
  if (typeof raw !== 'string') return null;
  const base = inviteBase(server);
  if (raw.startsWith(base)) return inviteToken(raw.slice(base.length)); // 앱이 만든 링크는 서버 주소가 길어도 읽어요
  if (raw.length > 256) return null;
  try {
    const url = new URL(raw);
    if (url.username || url.password || url.search) return null;
    if (url.origin === PUBLIC_SITE_ORIGIN && url.pathname === '/invite') return inviteToken(url.hash.slice(1));
    if (url.protocol === `${INVITE_URL_SCHEME}:` && url.host === 'invite' && !url.hash) return inviteToken(url.pathname.slice(1));
  } catch {}
  return null;
}

/** 받아 둔 초대({ token, at, server })의 비밀값. 기한이 지났으면 null. server(지금 연결된 서버)를 주면 다른 서버에 연결했을 때 받은 것도 null 이에요(서버를 적지 않은 예전 것은 그대로) */
export function pendingInvite(saved, now = Date.now(), server) {
  const at = saved?.at;
  if (!Number.isSafeInteger(at) || at > now || now - at >= WEEK_MS) return null;
  if (server !== undefined && typeof saved.server === 'string' && inviteBase(saved.server) !== inviteBase(server)) return null;
  return inviteToken(saved.token);
}

/**
 * 참여하지 못한 까닭. ended 끝난 링크(새 링크가 있어야 함) · account 다른 이메일의 링크 · unknown 까닭을 알려 주지 않는 옛 서버(둘 중 하나)
 * · refused 이 계정은 들어갈 수 없음(다시 해도 같아서 서버의 말을 그대로 보임) · retry 끊김, 초대와 상관없는 403 등 다시 하면 될 수 있는 것
 */
export function inviteProblem(error) {
  if (error?.code === 'invalid_invite') return ['ended', 'account'].includes(error.detail?.reason) ? error.detail.reason : 'unknown';
  return error?.code === 'org_only_space' ? 'refused' : 'retry';
}

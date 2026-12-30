// 초대 링크 목록과 복사(Mac 초대 창·폰 초대 화면이 함께 써요).
// 서버는 링크를 만들 때만 주소를 줘요. 만든 주소는 앱이 켜져 있는 동안 여기에 두고, 여기 없는 링크(다른 기기에서 만든 것, 앱을 다시 켠 뒤)를
// 복사하면 같은 사람에게 새로 만들어 복사해요. 먼저 보낸 링크도 그대로 쓸 수 있어서, 언제 어디서든 [복사]가 돼요.
import { makeInviteLink } from '../../core/inviteLinks.mjs';
import { roleText } from './stages.js';

const urls = new Map(); // '<서버와 계정> <채널 경로>/<초대 번호>' → 주소. 서버가 다르면 채널과 초대 번호가 겹칠 수 있어 누구의 것인지 함께 적어요
let session = 0;
const keyOf = (owner, path, id) => `${owner} ${path}/${id}`;
/** 기억해 둔 주소의 주인(화면이 넘기는 owner) */
export const inviteOwner = (serverUrl, userId) => `${serverUrl || ''}#${userId || ''}`;
/** 로그아웃·계정 바꾸기: 만든 주소를 이 기기의 메모리에 남기지 않아요(그때 만들고 있던 것도 넣지 않음) */
export function clearInviteUrls() { session += 1; urls.clear(); }

/** 그 링크의 받는 사람으로 보일 글: 다른 사람이 만든 링크는 받는 사람이 이메일을 비공개로 두었으면 주소가 비어 와요 */
export const inviteTo = (t, invite) => invite?.email || t('chat.invite.privateEmail');

export const inviteStatusAt = (invite, now = Date.now()) => (invite.status === 'active' && Date.parse(invite.expiresAt) <= now ? 'expired' : invite.status);

/** 쓸 수 있는 링크는 받는 사람과 역할마다 한 줄(가장 새 것). ids: 그 줄의 링크 번호 모두([사용 중지]가 함께 멈춰요) */
export function inviteRows(invites, now = Date.now()) {
  const rows = [];
  const active = new Map();
  // 참여하면 서버가 그 사람의 다른 링크도 같은 때에 끝내요. 아무도 누르지 않은 '사용 중지됨' 줄이 보이지 않게 '참여 완료' 한 줄로 봐요
  const joinedAt = new Set((invites || []).filter((i) => i.acceptedAt).map((i) => `${i.email}\n${i.acceptedAt}`));
  const shown = new Set();
  for (const invite of invites || []) {
    const joined = `${invite.email}\n${invite.revokedAt || invite.acceptedAt}`;
    if (joinedAt.has(joined)) { if (invite.revokedAt || shown.has(joined)) continue; shown.add(joined); }
    if (inviteStatusAt(invite, now) !== 'active') { rows.push({ ...invite, ids: [invite.id] }); continue; }
    const key = invite.email ? `${String(invite.email).toLowerCase()}\n${invite.role || ''}` : `#${invite.id}`; // 주소를 모르면 같은 사람인지 알 수 없어 따로 두어요([사용 중지]가 남의 링크까지 멈추지 않게)
    const same = active.get(key);
    if (same) { same.ids.push(invite.id); continue; }
    const row = { ...invite, ids: [invite.id] };
    active.set(key, row);
    rows.push(row);
  }
  return rows;
}

/** 링크를 만들어 { invite, url } */
export async function makeInvite(api, path, { email, role = '' }, owner = '') {
  const mine = session;
  const { invite, token } = await api('POST', path, { email, role: roleText(role) });
  const url = makeInviteLink(token, owner.slice(0, owner.lastIndexOf('#')));
  if (mine === session) urls.set(keyOf(owner, path, invite.id), url);
  return { invite, url };
}

/** 그 줄에 [복사]를 둘지: 주소가 이 앱에 있거나, 내가 그 사람에게 새로 만들 수 있을 때(canReissue 를 주지 않는 예전 서버는 전처럼) */
export const canCopyInvite = (path, row, owner = '') => row.canReissue !== false || row.ids.some((id) => urls.has(keyOf(owner, path, id)));

/** 그 줄에서 복사할 주소. 이 앱에 없으면 새로 만들어요({ url, invite: 새로 만든 링크 | null }) */
export async function inviteUrl(api, path, row, owner = '') {
  const id = row.ids.find((x) => urls.has(keyOf(owner, path, x)));
  if (id !== undefined) return { url: urls.get(keyOf(owner, path, id)), invite: null };
  return makeInvite(api, path, row, owner);
}

/** 공유 창으로 보낼 말 한 줄(링크는 그 아래 줄에) */
export const inviteLine = (t, { name, title }) => t('chat.invite.shareText', { name, title });

/**
 * 그 줄의 링크를 모두 사용 중지해요 → { update(보이던 목록): 새 목록, joined: 그사이 참여함 }.
 * 사용 중지됐는지는 그 답의 상태로 봐요. 답을 받지 못했거나 이미 없는 링크일 때만 목록을 다시 읽어 확인하고, 아직 쓸 수 있을 때만 오류를 던져요.
 */
export async function revokeInvites(api, path, row, { owner = '', now = Date.now } = {}) {
  let failed = null;
  const ended = new Map();
  for (const id of row.ids) {
    try {
      const { invite } = await api('DELETE', `${path}/${id}`);
      if (invite && inviteStatusAt(invite, now()) !== 'active') ended.set(id, invite);
    } catch (e) { failed = e; }
  }
  if (ended.size === row.ids.length) {
    for (const id of row.ids) urls.delete(keyOf(owner, path, id));
    return { update: (list) => (list || []).map((i) => ended.get(i.id) || i), joined: [...ended.values()].some((i) => i.status === 'accepted') };
  }
  let list;
  try { ({ invites: list } = await api('GET', path)); } catch (e) { throw failed || e; }
  const mine = (list || []).filter((i) => row.ids.includes(i.id));
  if (mine.some((i) => inviteStatusAt(i, now()) === 'active')) throw failed || new Error('invite still active');
  for (const id of row.ids) urls.delete(keyOf(owner, path, id));
  return { update: () => list, joined: mine.some((i) => i.status === 'accepted') };
}

/** 이 채널에서 초대 링크를 쓸 수 없다는 답 */
export const invitesOff = (e) => [403, 404, 405, 501].includes(e?.status)
  || ['forbidden', 'not_found', 'no_room', 'not_member', 'no_invite', 'archived', 'dm_room'].includes(e?.code);

/** 링크를 만들지 못한 까닭(사전 키) */
export const makeFailKey = (e) => (e?.code === 'too_many_invite_links' ? 'chat.invite.tooMany'
  : e?.code === 'not_space_admin' ? 'chat.invite.adminOnly'
    : e?.code === 'bad_email' ? 'chat.invite.badEmail'
      : invitesOff(e) ? 'chat.invite.cantMake' : 'chat.invite.makeFail');
/** 그 까닭의 글(한도를 넘었으면 몇 개까지인지도) */
export const makeFailText = (t, e) => t(makeFailKey(e), { n: e?.params?.activeInviteLinkLimit || 50 });

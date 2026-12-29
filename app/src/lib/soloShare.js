import { queryMatcher } from '../../electron/choseong.mjs';
import { spaceTag } from './spaceGroups.js';
import { roomDraftKey } from './draftKey.js';
import { keepPeople } from './profiles.js';
import { MAX_QUESTION_TARGETS, MSG_LIMIT } from './format.js';
import { askableMembers } from '../../core/botName.mjs';
import { t } from '../../core/i18n/index.mjs';

export function shareDestinations(rooms, spaces, query = '') {
  const items = rooms.filter(r => r.joined && !r.archived && (!r.dm || r.dm.userId)).map(r => {
    const name = r.dm?.name || r.title;
    const audience = r.dm ? t('room.share.dm') : [spaceTag(r, spaces), r.visibility === 'private' ? t('room.share.private') : t('room.share.public'), Number.isInteger(r.memberCount) && t('room.share.members', { n: r.memberCount })].filter(Boolean).join(' · ');
    return { id: r.id, name, audience, dm: !!r.dm, label: `${name} · ${audience}` };
  });
  const labels = new Set(), duplicates = new Set();
  for (const item of items) {
    if (labels.has(item.label)) duplicates.add(item.label);
    labels.add(item.label);
  }
  const words = query.trim().split(/\s+/).filter(Boolean).map(queryMatcher);
  return items.map(item => duplicates.has(item.label) ? { ...item, label: `${item.label} (#${item.id})`, audience: `${item.audience} (#${item.id})` } : item)
    .filter(item => words.every(match => match(item.label.normalize('NFC').toLowerCase())));
}

export async function replyFingerprint(scope, text, turnRef) {
  const bytes = new TextEncoder().encode(JSON.stringify([scope, turnRef ? ['turn', turnRef] : ['text', text.trim().replace(/\r\n/g, '\n')]]));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
}

export function shareReceiptKey(server, user, room, fingerprint) {
  return roomDraftKey(server, user, room) + ':personal-share:' + fingerprint;
}

function postReviewed(roomId, text, clientId, fields, api) {
  const body = text.trim();
  if (!Number.isSafeInteger(roomId) || roomId <= 0 || !clientId || !body || body.length > MSG_LIMIT) throw new Error(t('room.share.badTarget'));
  return api('POST', `/api/rooms/${roomId}/messages`, { ...fields, body, clientId });
}

export async function sendReviewedReply(roomId, text, { clientId }, api = window.room.api) {
  return postReviewed(roomId, text, clientId, { kind: 'chat' }, api);
}

export async function loadShareMembers(roomId, userId, api = window.room.api) {
  const { members } = keepPeople(await api('GET', `/api/rooms/${roomId}?limit=1`));
  return askableMembers(members, { meId: userId, activeOnly: true })
    .map(({ userId, name, role }) => ({ userId, name, role }));
}

export async function sendReviewedQuestion(roomId, text, { clientId, questionTo, targetUserIds, needsDecision }, api = window.room.api) {
  const ids = targetUserIds ?? [questionTo];
  if (!Array.isArray(ids) || !ids.length || ids.length > MAX_QUESTION_TARGETS || new Set(ids).size !== ids.length ||
      !ids.every(id => Number.isSafeInteger(id) && id > 0)) throw new Error(t('room.share.badOwner'));
  const to = ids.length === 1 ? { targetUserId: ids[0] } : { targetUserIds: ids };
  return postReviewed(roomId, text, clientId, { kind: 'question', ...to, meta: { needsDecision: needsDecision === true } }, api);
}

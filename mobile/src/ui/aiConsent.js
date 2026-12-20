import { t } from '@core/i18n/index.mjs';
import { gameConsentFor, requireGrants, spaceEligible } from '../../../app/src/lib/botConsent.js';
import { isChatPlatform } from '../../../app/electron/agentPlatforms.mjs';

const personal = ['ask', 'private', 'rewrite', 'images', 'files', 'service'];
const channel = ['workspace', 'context', 'bot', 'service', 'game'];

export function installConsent(room, userId, show, onFailure, getRoom = () => null) {
  const epoch = room.epoch;
  let pending, busy = false;
  const current = () => room.requestAiConsent === request && !!userId && room.user?.id === userId && room.epoch === epoch;
  const confirm = (grant, continueGame) => new Promise((resolve) => {
    pending = (ok) => {
      pending = null;
      if (!current()) return resolve(false);
      if (ok === null && continueGame) return resolve(null);
      if (!ok) return resolve(false);
      if (ok === true) return resolve(true);
      const target = getRoom(grant.roomId);
      resolve(spaceEligible(grant, target) && ok.spaceId === target.spaceId ? { spaceId: target.spaceId } : false);
    };
    const channel = getRoom(grant.roomId);
    const defaultSpaceId = spaceEligible(grant, channel) ? channel.spaceId : null;
    show({ grant, answer: pending, continueGame, defaultSpaceId });
  });
  async function request(items, { continueGame = false } = {}) {
    if (busy || !current() || !Array.isArray(items) || !items.length) return false;
    const grants = items.map((g) => ({ ...g, version: g?.version ?? 1 }));
    if (!grants.every(({ scope, roomId, version, provider }) => version === 1 && isChatPlatform(provider)
      && (roomId === null ? personal.includes(scope) : Number.isSafeInteger(roomId) && roomId > 0 && channel.includes(scope)))) return false;
    busy = true;
    try {
      let closed = false;
      const allowed = await requireGrants(room.api.bind(room), grants, async (grant) => {
        const choice = await confirm(grant, continueGame);
        closed = choice === null;
        return choice;
      }, current);
      return closed ? null : allowed;
    } catch {
      if (current()) onFailure();
      return false;
    } finally {
      busy = false;
      if (current()) show(null);
    }
  }
  room.requestAiConsent = request;
  return () => {
    if (room.requestAiConsent === request) delete room.requestAiConsent;
    pending?.(false);
  };
}

// Consent only governs the external referee. The server still accepts moves and manual play.
export async function requestGameConsent(room, game, path, body, members, toast) {
  const epoch = room.epoch;
  const userId = room.user?.id;
  let granted = false;
  try {
    const grant = gameConsentFor(game, path, body, members);
    if (!grant) return true;
    granted = await room.requestAiConsent?.([grant], { continueGame: path !== 'resume' });
  } catch { /* An unknown provider or unavailable consent service cannot authorize a referee. */ }
  if (epoch !== room.epoch || userId !== room.user?.id) throw new Error(t('mobile.aiConsent.changed'));
  if (granted === null) throw new Error(t('common.cancel'));
  if (granted !== true) toast?.(t('composer.consent.gameHeld'), 'info');
  return granted === true;
}

export async function postActivity(room, roomId, payload, members, toast) {
  const ready = !payload.game?.referee || await requestGameConsent(room, { roomId, referee: payload.game.referee }, 'create', null, members, toast);
  await room.api('POST', `/api/rooms/${roomId}/messages`, payload);
  return ready;
}

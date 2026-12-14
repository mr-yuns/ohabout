import { requireGrants } from '../../../app/src/lib/botConsent.js';
import { isChatPlatform } from '../../../app/electron/agentPlatforms.mjs';

const personal = ['ask', 'private', 'rewrite', 'images', 'service'];
const channel = ['workspace', 'context', 'bot', 'service'];

export function installConsent(room, userId, show, onFailure) {
  const epoch = room.epoch;
  let pending, busy = false;
  const current = () => room.requestAiConsent === request && !!userId && room.user?.id === userId && room.epoch === epoch;
  const confirm = (grant) => new Promise((resolve) => {
    pending = (ok) => { pending = null; resolve(ok === true && current()); };
    show({ grant, answer: pending });
  });
  async function request(items) {
    if (busy || !current() || !Array.isArray(items) || !items.length) return false;
    const grants = items.map((g) => ({ ...g, version: g?.version ?? 1 }));
    if (!grants.every(({ scope, roomId, version, provider }) => version === 1 && isChatPlatform(provider)
      && (roomId === null ? personal.includes(scope) : Number.isSafeInteger(roomId) && roomId > 0 && channel.includes(scope)))) return false;
    busy = true;
    try {
      return await requireGrants(room.api.bind(room), grants, confirm, current);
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

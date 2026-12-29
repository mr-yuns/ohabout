import { t } from '@core/i18n/index.mjs';
import { gameConsentFor, requireGrants, spaceEligible } from '../../../app/src/lib/botConsent.js';
import { isChatPlatform } from '../../../app/electron/agentPlatforms.mjs';

const personal = ['ask', 'private', 'rewrite', 'images', 'files', 'service'];
const channel = ['workspace', 'context', 'bot', 'service', 'game'];

export function installConsent(room, userId, show, onFailure, getRoom = () => null) {
  const epoch = room.epoch;
  let pending, busy = false;
  const current = () => room.requestAiConsent === request && !!userId && room.user?.id === userId && room.epoch === epoch;
  // 화면의 답을 확인해 넘겨요(답의 뜻은 lib/botConsent.js requireGrants). 고른 워크스페이스는 그 채널의 것이어야 해요
  const answered = (grant, ok) => {
    if (ok === true || ok === 'request' || ok === 'without') return ok;
    if (ok?.files === false) { const choice = answered(grant, ok.choice); return choice && { choice, files: false }; }
    const target = ok && getRoom(grant.roomId);
    return target && spaceEligible(grant, target) && ok.spaceId === target.spaceId ? { spaceId: target.spaceId } : false;
  };
  const confirm = (grant, more, continueGame) => new Promise((resolve) => {
    pending = (ok) => {
      pending = null;
      if (!current()) return resolve(false);
      if (ok === null && continueGame) return resolve(null);
      resolve(answered(grant, ok));
    };
    show({ grant, ...more, answer: pending, continueGame });
  });
  // true 허락 · false 내가 [취소](확인하지 못한 때도 까닭을 알린 뒤 false) · undefined 물어볼 수 없는 요청(부른 쪽이 오류로 알려요) · null 게임 그만하기
  // onFail: 끊겨서 저장했는지 모를 때 알림 줄 대신 받아 그 화면이 실제 값을 읽고 말해요(설정 › 에이전트에 보내는 자료)
  // sudden: 누른 것 없이 저절로 뜨는 물음(하던 손가락이 답이 되지 않게 뜬 뒤 잠깐은 누름을 받지 않아요)
  // signal: 묻는 까닭이 없어지면(다른 기기에서 정함·AI 나 채널을 바꿈) 부른 쪽이 떠 있는 물음을 거둬요. 답하지 않고 닫은 것과 같이 null
  // post: 글을 보내는 중이면 'send', 고치는 중이면 'save'(허용하지 않은 봇만 빼고 보냄 → { without }) · files: 그 글에 첨부한 파일
  // quiet: 이미 허용한 것인지 보기만 함(묻는 창도 알림도 띄우지 않아, 다른 확인과 겹쳐도 서로 막지 않아요). 확인하지 못했으면 undefined
  async function request(items, { continueGame = false, onFail = null, sudden = false, signal = null, quiet = false, post = null, files = [] } = {}) {
    if ((busy && !quiet) || !current() || !Array.isArray(items) || !items.length) return undefined;
    const grants = items.map((g) => (g?.version === undefined ? { ...g, version: 1 } : g)); // 그대로 둬야 묻는 창이 부르는 봇을 알아요(botConsent.js calledRows)
    if (!grants.every(({ scope, roomId, version, provider }) => version === 1 && isChatPlatform(provider)
      && (roomId === null ? personal.includes(scope) : Number.isSafeInteger(roomId) && roomId > 0 && channel.includes(scope)))) return undefined;
    const api = room.api.bind(room);
    if (quiet) return requireGrants(api, grants, null, current).then((ok) => (current() ? ok : undefined), () => undefined);
    busy = true;
    const drop = () => pending?.(null);
    signal?.addEventListener('abort', drop);
    try {
      let closed = false;
      const allowed = await requireGrants(api, grants, async (grant, more) => {
        const choice = signal?.aborted ? null : await confirm(grant, { ...more, post, attached: files, sudden }, continueGame);
        closed = choice === null;
        return choice;
      }, current);
      return closed ? null : allowed;
    } catch (e) {
      if (onFail) onFail(e);
      else if (current()) onFailure();
      return false;
    } finally {
      signal?.removeEventListener('abort', drop);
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
  if (granted === null) throw Object.assign(new Error(t('common.cancel')), { unsent: true }); // 아직 보내지 않았어요
  if (granted !== true) toast?.(t('composer.consent.gameHeld'), 'info');
  return granted === true;
}

export async function postActivity(room, roomId, payload, members, toast) {
  const ready = !payload.game?.referee || await requestGameConsent(room, { roomId, referee: payload.game.referee }, 'create', null, members, toast);
  await room.api('POST', `/api/rooms/${roomId}/messages`, payload);
  return ready;
}

// 에이전트에 자료를 보낼지 묻는 창(Mac BotConsent.jsx · 폰 AiConsentPrompt.jsx)의 글: 줄글 대신 "보내는 것 / 보내지 않는 것 / 사용하는 곳"으로 나눠 한눈에 읽게 해요(DM-113).
import { botReadable } from '../../core/botFile.mjs';

const SCOPES = new Set(['game', 'bot', 'service', 'serviceDm', 'workspace', 'context', 'private', 'ask', 'images', 'files', 'rewrite']);
const TITLE = { private: 'workspace' }; // 채널이 없는 개인 작업도 제목은 같은 말

/**
 * 이 범위의 물음(serviceDm: 채널이 없는 서비스 봇 개인 요청): { title, rows: [{ id, label, text }], next }. 어느 용도든 같은 모양이에요(S5P-45). 모르는 범위는 null
 * 봇을 부를 때(bot, lib/botConsent.js requireGrants) posts: 'with' 이 대화에서 내가 쓴 글도 함께 물음 · 'only' 내 글을 물음(부르기는 이미 허용함). place: 그 글을 쓴 곳('channel' · 'dm' · 'space' 모든 채널)
 * again: 서비스 봇에게 직접 시키는 일은 이미 허용했고 자동 실행만 물음(정함 149)
 * 함께 묻는 첨부한 파일은 따로 끌 수 있어, 두 화면이 이 줄들 아래에 스위치로 그려요(consentFiles). 이미 허용해 함께 나가는 파일(files, 이름)은 뺄 길이 없어 같은 자리에 스위치 없는 줄로 적어요
 */
export function consentFacts(t, scope, { provider, room = '', posts = null, files = '', place = 'channel', again = false }) {
  if (!SCOPES.has(scope)) return null;
  const row = (id, text) => ({ id, label: t(`composer.consent.facts.${id}`), text });
  const ask = (again && { service: 'auto', serviceDm: 'autoDm' }[scope]) || (scope !== 'bot' || !posts ? scope : posts === 'only' ? 'posts' : 'botPosts');
  const posted = ask === 'posts' || ask === 'context'; // 내 글만 묻는 두 창: 봇을 부를 때(posts)와 설정에서 켤 때(context)
  return {
    title: t(`composer.consent.facts.title.${TITLE[ask] || ask}`, { provider }),
    rows: [
      row('sends', t(`composer.consent.facts.what.${posted ? 'posts' : ask}`, { place: t(`composer.consent.facts.place.${place}`) })),
      ...(scope === 'game' ? [row('keeps', t('composer.consent.facts.gameKeeps'))] : []),
      row('use', t(`composer.consent.facts.where.${posted ? 'botPosts' : ask}`, { room })),
      ...(files ? [row('files', files)] : []),
    ],
    next: t('composer.consent.facts.next'),
  };
}

/** 함께 묻거나 함께 나가는 첨부한 파일의 이름: 봇이 읽을 수 있는 것만 보내요 */
export function consentFiles(t, files) {
  const [first, ...more] = (files || []).filter(botReadable);
  return !first ? '' : more.length ? t('composer.consent.facts.filesMore', { name: first.name, n: more.length }) : first.name;
}

/**
 * 묻는 창의 두 단추(Mac·폰 같이): { no, yes, refuse: 왼쪽 단추의 답(requireGrants) }. 글을 보내는 중이면 무엇을 거절해도 글은 가고, 거절한 것만 빠져요(정함 154). 창을 그냥 닫으면 보내지 않고 글이 입력칸에 남아요.
 * posts: 부르기를 이미 허용한 사람에게 내 글을 물음('only') → 왼쪽은 내 글만 빼고 보내기: 그 대화의 내 글은 끈 것으로 적고, 다시 묻지 않아요
 * call: 봇을 부르며 첨부한 파일만 물음 → 파일만 빼고 부름 · files: 파일도 함께 나감 · post: 보내는 글('send')이나 고친 글('save')에서 물음 → 그 봇만 빼요
 */
export function consentAnswers(t, { posts = null, files = false, call = false, post = null }) {
  const say = (id) => t(`composer.consent.facts.${id}`);
  const send = t('composer.consent.send');
  if (call) return { no: say('withoutFiles'), yes: send, refuse: { choice: true, files: false } };
  if (posts === 'only') return { no: say(files ? 'withoutPosts' : 'requestOnly'), yes: say('together'), refuse: 'request' };
  if (post) return { no: say(post === 'save' ? 'saveWithoutBot' : 'withoutBot'), yes: send, refuse: 'without' };
  return { no: t('composer.consent.dontSend'), yes: send, refuse: false };
}

/** 물음이 가리키는 곳: 고른 범위가 워크스페이스 전체면 space */
export const consentPlace = (room, all) => (all ? 'space' : room?.dm ? 'dm' : 'channel');

// 방 메시지의 번역 칸(l10n): 앱이 누군가를 대신해 쓰는 글(봇 진행·결과 카드, AI·흐름 메모, 웹훅 카드)을 보는 사람 언어로 그려요.
// 잠긴 본문(content.mjs 의 msg.<글 종류>)에 text 옆으로 l10n: { key, params } 를 함께 잠가요. 평문 meta 로는 절대 보내지 않아요.
// - text 는 늘 한국어로 둬요(기기를 떠나는 글: AI 방 맥락·찾기·옛 앱). 옛 앱은 l10n 을 모르니 text 를 그대로 보여요.
// - 보여 줄 때만 보는 사람의 t 로 그려요(renderL10n). 번역한 글은 저장하지도 보내지도 않아요.
// - 받는 앱이 모르는 키(새 앱이 보낸 키, 나중에 지운 키)면 text 를 보여요.
// - params 는 날것의 값(시각은 타임스탬프, 수는 숫자)만. 받는 기기가 자기 언어로 형식을 맞춰요.
// 이 파일의 사본이 server/test/support/ 에 있어요(content.mjs·notificationPreview.mjs 가 부름). 고치면 사본도 같게 맞춰요.
//
// 쓰는 법(3.3 봇·AI·흐름 메모, 4.3 웹훅 카드가 이렇게 부를 예정):
//   const { text, l10n } = withL10n(koT('flow.note.done', { title }), 'flow.note.done', { title });
//   await api('POST', `/api/rooms/${roomId}/messages`, { kind: 'ai_note', asAi: true, body: text, l10n }); // content.mjs 가 l10n 을 본문과 함께 잠가요
//   // 웹훅 카드: const { text, l10n } = withL10n(koT(`hooks.github.${ev}`, params), `hooks.github.${ev}`, params);
import { has } from './i18n/index.mjs';
import { gameLine } from './games/index.mjs';

export const L10N_KEY_MAX = 80;
export const L10N_PARAMS_MAX = 4096; // params 를 JSON 으로 적은 크기(바이트)
const KEY_RE = /^[a-z][\w.]*$/;
const PARAM_RE = /^[A-Za-z_]\w{0,39}$/;
const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);

const isPlain = (v) => !!v && typeof v === 'object' && !Array.isArray(v) && [Object.prototype, null].includes(Object.getPrototypeOf(v));
const okValue = (v) => typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));
const bytes = (s) => new TextEncoder().encode(s).length;

/** 보낼 글과 번역 칸을 함께 만들어요. text 는 부르는 쪽이 한국어로 만든 글(koT)이에요. → { text, l10n: { key, params } } */
export function withL10n(text, key, params = {}) {
  return { text, l10n: { key, params } };
}

/**
 * 믿을 수 있는 번역 칸만 남겨요(다른 기기가 잠근 값이라 모양을 다시 봐요). → { key, params } 또는 null
 * key: 80자 이하, 소문자로 시작하는 점 이름(/^[a-z][\w.]*$/).
 * params: 평범한 객체(물려받은 모양·함수 없음), 이름은 낱말 글자, 값은 글자·유한한 수·참거짓만(겹친 객체·배열은 아직 부르는 곳이 없어 받지 않음),
 * JSON 으로 4KB 이하. 하나라도 어긋나면 칸 전체를 버려요(자리표시자가 빈 채로 그려지지 않게).
 */
export function cleanL10n(v) {
  if (!isPlain(v)) return null;
  const { key } = v;
  if (typeof key !== 'string' || key.length > L10N_KEY_MAX || !KEY_RE.test(key)) return null;
  const raw = v.params ?? {};
  if (!isPlain(raw)) return null;
  const params = {};
  for (const name of Object.keys(raw)) {
    const value = raw[name];
    if (!PARAM_RE.test(name) || RESERVED.has(name) || !okValue(value)) return null;
    params[name] = value;
  }
  if (bytes(JSON.stringify(params)) > L10N_PARAMS_MAX) return null;
  return { key, params };
}

/**
 * 보여 줄 글: 번역 칸의 키가 보는 사람 사전의 찾는 순서(그 언어 → fallback → en → ko)에 있으면 t(key, params), 아니면 content.text.
 * content: { text, l10n? }. t 는 보는 사람의 번역기(useT 의 t, core 의 t). 키가 있는지는 t.has 로(없으면 core 의 has) 봐요.
 */
export function renderL10n(content, t) {
  const text = typeof content?.text === 'string' ? content.text : '';
  const l10n = cleanL10n(content?.l10n);
  if (!l10n || typeof t !== 'function') return text;
  if (!(typeof t.has === 'function' ? t.has(l10n.key) : has(l10n.key))) return text;
  try {
    const out = t(l10n.key, l10n.params);
    return typeof out === 'string' ? out : text;
  } catch {
    return text;
  }
}

/** 방 목록 마지막 글 미리보기의 글자 수(content.mjs #preview 와 화면이 같은 수로 자름) */
export const LAST_PREVIEW_MAX = 90;

/**
 * 푼 메시지(openMessage 의 모양: body, l10n?, meta.game?)를 보는 사람 언어의 글로. 화면·목록·알림 미리보기가 이 함수를 지나요.
 * - 대화방 게임 글: 잠긴 본문의 게임(meta.game)으로 gameLine 을 보는 사람 언어로 다시 만들어요(저장된 body 는 늘 한국어 gameLine).
 * - 번역 칸이 있는 글: renderL10n. 그 밖(사람 글, 지운 글, 열 수 없는 글, 서버 안내 글)은 body 그대로예요.
 * max: 바뀐 글만 한 줄로 그 글자 수까지 잘라요(이미 잘라 둔 미리보기 body 와 같은 모양으로. ko 에서는 결과가 지금과 같음).
 */
export function messageText(m, t, max = 0) {
  const body = typeof m?.body === 'string' ? m.body : '';
  if (!m || m.kind === 'system' || m.deleted || m.locked || m.concealed) return body;
  const game = m.kind === 'chat' && m.meta?.game && typeof m.meta.game.type === 'string' ? m.meta.game : null;
  const shown = game ? gameLine(game, t) : renderL10n({ text: body, l10n: m.l10n }, t);
  if (shown === body || !max) return shown;
  return shown.replace(/\s+/g, ' ').trim().slice(0, max);
}

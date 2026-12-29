// 방 메시지의 번역 칸(l10n): 앱이 누군가를 대신해 쓰는 글(봇 진행·결과 카드, AI·흐름 메모, 웹훅 카드)을 보는 사람 언어로 그려요.
// 잠긴 본문(content.mjs 의 msg.<글 종류>)에 text 옆으로 l10n: { key, params, lang } 을 함께 잠가요. 평문 meta 로는 절대 보내지 않아요.
// - text 는 쓴 사람의 언어(그 글을 만든 기기·앱의 언어, lang)로 둬요. lang 이 없는 옛 자료는 'ko' 예요.
// - 보여 줄 때만 보는 사람의 t 로 그려요(renderL10n). 번역한 글은 저장하지도 보내지도 않아요.
// - 받는 앱이 모르는 키(새 앱이 보낸 키, 나중에 지운 키)나 모르는 lang 이면 풀 때 칸을 버리고 text 를 보여요.
// - params 는 날것의 값(시각은 타임스탬프, 수는 숫자)만. 받는 기기가 자기 언어로 형식을 맞춰요.
// 이 파일의 사본이 server/test/support/ 에 있어요(content.mjs·notificationPreview.mjs 가 부름). 고치면 사본도 같게 맞춰요.
//
// - 받는 앱은 풀 때 text 와 맞는지 봐요(l10nMatches): lang 의 사전으로 그린 글이 text 와 다르면 칸을 버려요.
//   그래서 보이는 글과 찾기·AI·복사·신고가 읽는 text 가 서로 다른 말이 될 수 없어요.
//   사전 글을 고치면 옛 앱이 보낸 글이 맞지 않게 되므로, 고친 조각을 L10N_LEGACY 에 적어 옛 글도 받아요(옛 앱이 새 글을 받는 쪽은 고칠 수 없어 text 로 보여요).
//   이 영역(L10N_KEY_PREFIXES)의 글은 어느 언어 팩에서도 기기 시간대·ICU 에 기대지 않아야 하고, 모든 팩이 같은 글자 params 를 보여야 해요(app/test/l10nWriterLang.test.mjs).
// - 키는 L10N_KEY_PREFIXES 의 영역만 받아요(다른 기기가 앱의 아무 문구나 함수를 부르지 못하게).
//
// API(8.3, 자세한 것은 .superpowers/sdd/PLAN/task-8.3a-api.md):
//   sharedText(key, params)          → { text, l10n: { key, params, lang } }  이 기기의 지금 언어(쓴 사람의 언어)로. Mac 메인·폰·화면에서.
//   sharedTextIn(lang, key, params)  → 같은 모양, 언어를 직접(서버: requestLocale(req)). 등록되지 않은 lang 은 'ko'.
//   l10nMatches(l10n, text)          lang(없으면 'ko')의 사전으로 다시 그린 글(또는 L10N_LEGACY 의 옛 글) === text 이고, 다른 팩만 보이는 글자 params 가 없는지. 모르는 lang·키면 false.
//   l10nLang(l10n)                   칸의 언어(없으면 'ko').
// 쓰는 법:
//   const { text, l10n } = sharedText('notes.flow.done', { title });
//   await api('POST', `/api/rooms/${roomId}/messages`, { kind: 'ai_note', asAi: true, body: text, l10n }); // content.mjs 가 l10n 을 본문과 함께 잠가요
//   // 앱이 고치는 카드(서비스 봇 진행 카드 등): 메인 프로세스가 고칠 때 새로 만든 l10n 을 함께 넘겨요(content.mjs #sealEdit).
//   //   await content.request('PATCH', `/api/rooms/${roomId}/messages/${id}`, { body: text, l10n, svcDevice, svcLease });
//   //   화면(렌더러)이 보낸 고치기에서는 l10n 을 떼요(ipcGuard withoutEditL10n). 사람이 고친 글은 칸이 없어요.
//   // 저장한 글을 코드가 다시 알아볼 때는 text 를 견주지 말고 l10n.key·params(또는 따로 둔 id)를 봐요(글은 쓴 사람마다 언어가 달라요).
import { createI18n, has, i18nFor, sharedText, sharedTextIn, LOCALES } from './i18n/index.mjs';
import { gameLine } from './games/index.mjs';

/**
 * 번역 칸으로 받을 수 있는 키의 영역(앞부분). 메시지 글 틀만 두고, 3.3(봇·AI·흐름 메모)·4.3(웹훅 카드)이 자기 영역을 여기에 더해요.
 * 이 영역의 사전 함수는 수 값으로 되풀이하거나 크기를 정하지 않아야 해요(app/test/l10n.test.mjs 가 확인).
 */
export const L10N_KEY_PREFIXES = Object.freeze(['games.', 'notes.', 'hooks.']);
export const L10N_KEY_MAX = 80;
// params 를 JSON 으로 적은 크기(바이트). 봇 결과 카드·할 일 완료 글은 본문 전체를 params 에 싣으므로, 본문 상한(content.mjs COMPLETION_BODY_MAX
// 20,456자, 서비스 봇 CARD_TEXT_MAX 12,000자)을 UTF-8(한글 3바이트)로 적은 크기를 덮어요. 잠근 글 전체의 상한(SEALED_MAX)은 content.mjs 가 따로 지켜요.
export const L10N_PARAMS_MAX = 64 * 1024;
// params 칸 수의 상한(가장 많이 싣는 서비스 봇 끝 카드도 40개 안쪽). 받는 기기가 칸마다 하는 검사(hidesParam)를 작게 묶어요.
export const L10N_PARAMS_COUNT = 64;
const KEY_RE = /^[a-z][\w.]*$/;
// 언어 태그(BCP 47 꼴, 35자 이하). 모양만 봐요: 등록되지 않은 언어는 l10nMatches 가 false 로 거절해요.
const LANG_RE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/;
const PARAM_RE = /^[A-Za-z_]\w{0,39}$/;
const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);

const isPlain = (v) => !!v && typeof v === 'object' && !Array.isArray(v) && [Object.prototype, null].includes(Object.getPrototypeOf(v));
const okValue = (v) => typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));
const bytes = (s) => new TextEncoder().encode(s).length;

export { sharedText, sharedTextIn };

// hangul-ok-start: 옛 앱이 보낸 글(기기를 떠난 데이터)을 알아보는 조각이라 화면 문구가 아니에요
/**
 * 사전 글이 바뀌기 전의 앱이 보낸 번역 칸도 맞는 것으로 보는 대응표: 언어 → 키 → [[지금 글 조각, 옛 글 조각], …].
 * 받는 쪽은 지금 사전으로 그린 글에서 조각의 마지막 자리 하나를 옛 조각으로 바꾼 글이 text 와 같을 때만 받아요(l10nMatches).
 * 조각은 사전이 직접 쓴 글(params 가 아닌 곳)이고, 정해 둔 옛 글로만 바꾸므로 다른 말을 실은 칸은 여전히 버려요.
 * 번역 칸으로 실제 보내는 키만 적어요(sharedText·sharedTextIn 을 지나는 키). 사전 글을 또 바꾸면 그 옛 조각을 더해요(app/test/l10n.test.mjs).
 * - 2026-12 문구 정리(전수 검사 P2): '님' 띄어쓰기(소유는 붙여 씀), 플랫폼 이름 'Claude' → 'Claude Code'
 *   (notes.svc.tail.acpSafe 는 runText·card.done 에 들어가요)
 * - 2026-12 봇 진행 카드: 개발 용어(worktree·gmail_send)를 뺐어요
 */
const ACP_KO = ['Claude Code·Codex 로 바꿔 주세요.', 'Claude·Codex 로 바꿔 주세요.'];
const ACP_EN = ['Claude Code or Codex.', 'Claude or Codex.'];
// 2026-12 문구 줄이기(서비스 봇): 실패 카드(notes.svc.card.failed)에 들어가는 까닭 글(bots.fail.*)을 한 문장으로 줄였어요. [지금 글, 옛 글]
const FAIL_KO = [
  ['봇 설정을 읽지 못했어요.', '봇 설정을 이 Mac에서 읽지 못했어요.'],
  ['일할 AI를 정하지 않았어요.', '봇이 사용할 플랫폼을 정하지 않았어요.'],
  ['이 Mac에서 사용할 수 없는 AI예요.', '이 Mac에서 봇의 플랫폼을 사용할 수 없어요.'],
  ['이 AI로 보내는 데 동의해야 해요.', '이 AI로 보내는 데 동의했는지 확인할 수 없어요. 전송 설정을 확인하고 다시 시도해 주세요.'],
  ['부른 메시지를 읽을 수 없어요.', '부른 메시지를 읽을 수 없어요(삭제됐거나 볼 수 없음).'],
  ['요청을 읽지 못했어요.', '요청 내용을 풀지 못했어요.'],
  ['결과를 보낼 곳에서 내 봇이 꺼져 있어요.', '결과를 보낼 곳에서 내 봇이 꺼져 있어요. 내 봇을 켜거나 트리거의 결과를 ‘봇 화면에만’으로 바꿔 주세요.'],
  ['Codex로 실행하지 못했어요.', 'Codex 강제 승인 규칙을 실행 폴더에 둘 수 없어 실행하지 않았어요.'],
  ['저장소의 Codex 설정을 허용하지 않아 실행하지 않았어요.', '저장소에 Codex 설정(.codex)이 있어 주인이 허용하지 않아 실행하지 않았어요.'],
  ['Codex 설정에서 네트워크가 켜져 있어 실행하지 않았어요.', 'Codex가 네트워크를 쓸 수 있게 작업을 열어 실행하지 않았어요. 밖으로 보내는 일을 실행 전에 확인할 수 없어요. 내 Codex 설정(관리 설정 포함)의 샌드박스 네트워크를 확인해 주세요.'],
  ['이 Mac의 Codex 로그인을 사용할 수 없어요.', '봇 전용 Codex 홈을 준비하지 못해 실행하지 않았어요(Codex 로그인이 파일이 아닌 키체인에 있으면 쓸 수 없어요).'],
  ['다른 사람이 부른 요청은 Claude Code나 Codex로만 할 수 있어요.', '남의 글로 시작한 실행은 ACP 에이전트로 이 Mac에서 일하지 않아요. Claude Code·Codex 로 바꿔 주세요.'],
  ['다른 사람이 부른 요청은 Claude Code나 Codex로만 할 수 있어요.', '남의 글로 시작한 실행은 ACP 에이전트로 이 Mac에서 일하지 않아요. Claude·Codex 로 바꿔 주세요.'],
  ['설정 › 봇에서 안전 실행을 먼저 확인해 주세요.', '이 에이전트는 안전 실행 확인이 필요해요. 설정 › 봇 › 안전 실행 상태를 봐 주세요.'],
  ['사용할 수 없는 도구를 쓰려고 해서 멈췄어요.', '에이전트가 이 실행에서 쓸 수 없는 도구를 쓰려 해서 멈췄어요.'],
  ['Mac이 꺼져 있어 이번에는 하지 못했어요.', '주인 Mac이 꺼져 있어 이 회차는 넘기고 다음 회차로 했어요.'],
  ['Mac이 꺼져 있어 하지 못했어요.', '주인 Mac이 꺼져 있어 24시간 안에 실행하지 못했어요.'],
  ['Mac이 응답하지 않아 멈췄어요.', '실행 Mac이 응답하지 않아 세 번 다시 해 보고 멈췄어요.'],
];
const FAIL_EN = [
  ["Couldn't read the bot's settings.", "Couldn't read the bot's settings on this Mac."],
  ['No AI is set for this bot.', 'No platform is set for the bot.'],
  ["This AI isn't available on this Mac.", "The bot's platform isn't available on this Mac."],
  ['You need to agree to send to this AI.', 'Could not confirm permission to send to this AI. Check your sharing settings and try again.'],
  ["The message that called the bot isn't available.", "Couldn't read the message that called the bot (it may have been deleted or you can't see it)."],
  ['Your bot is off where the result goes.', "Your bot is off where the result goes. Turn on your bot, or change the trigger's result to \"Bot screen only\"."],
  ["Couldn't run it with Codex.", "Not run: couldn't put Codex's forced-approval rule in the run folder."],
  ["Not run because this repository's Codex settings aren't allowed.", "Not run: the repository has Codex settings (.codex) that the owner hasn't allowed."],
  ['Not run because network access is on in your Codex settings.', "Not run: Codex opened the task with network access, so anything sent out couldn't be checked before it ran. Check the sandbox network setting in your Codex settings (including managed settings)."],
  ["The Codex sign-in on this Mac can't be used.", "Not run: couldn't set up the bot's own Codex home (it can't be used if the Codex sign-in is in the keychain instead of a file)."],
  ['Requests from other people can only run with Claude Code or Codex.', "Runs started by someone else's message don't work on this Mac with an ACP agent. Switch to Claude Code or Codex."],
  ['Requests from other people can only run with Claude Code or Codex.', "Runs started by someone else's message don't work on this Mac with an ACP agent. Switch to Claude or Codex."],
  ['Check safe run in Settings › Bot first.', 'This agent needs a safe run check. See Settings › Bot › Safe run status.'],
  ["Stopped because it tried to use a tool that isn't allowed.", "The agent tried to use a tool this run can't use, so it was stopped."],
  ['Your Mac was off, so this one was skipped.', "The owner's Mac was off, so this round was skipped and the next one is used."],
  ["Your Mac was off, so it didn't run.", "The owner's Mac was off, so the run didn't happen within 24 hours."],
  ["Stopped because the Mac didn't respond.", "The Mac that runs it didn't respond. Tried three more times, then stopped."],
];
export const L10N_LEGACY = Object.freeze({
  ko: Object.freeze({
    'notes.question.limit': [['님의 질문을 잠시 조사하지 않아요.', ' 님의 질문을 잠시 조사하지 않아요.']],
    'notes.svc.runText': [ACP_KO],
    'notes.svc.card.done': [ACP_KO],
    'notes.svc.card.failed': FAIL_KO,
    'notes.svc.card.running': [['작업 폴더를 만드는 중', '작업 폴더(worktree)를 만드는 중']],
    'notes.svc.card.needsOwner': [['이메일 보내기', '이메일 보내기(gmail_send)']],
  }),
  en: Object.freeze({
    'notes.svc.runText': [ACP_EN],
    'notes.svc.card.done': [ACP_EN],
    'notes.svc.card.failed': FAIL_EN,
    'notes.svc.card.running': [['Creating a working folder', 'Creating a working folder (worktree)']],
    'notes.svc.card.needsOwner': [['Send email', 'Send email (gmail_send)']],
  }),
});
// hangul-ok-end

// 지금 글(now)에서 대응표의 조각을 하나씩 옛 조각으로 바꾼 글들(조각이 없으면 그 짝은 건너뜀).
function legacyTexts(lang, key, now) {
  const pairs = Object.hasOwn(L10N_LEGACY, lang) && Object.hasOwn(L10N_LEGACY[lang], key) ? L10N_LEGACY[lang][key] : [];
  const out = [];
  for (const [cur, old] of pairs) {
    const at = now.lastIndexOf(cur);
    if (at >= 0) out.push(`${now.slice(0, at)}${old}${now.slice(at + cur.length)}`);
  }
  return out;
}

/**
 * 천 단위 쉼표를 쓰기 전의 앱이 보낸 글인지(정함 128): 옛 앱은 세는 수를 "1234개"로, 지금 앱은 "1,234개"로 적어요.
 * 사전이 쓴 세는 수에서만 봐줘요(수마다 쉼표를 모두 쓴 모양이거나 하나도 없는 모양). 이름·주소·글에 든 쉼표가 다르면 다른 글이에요.
 * 그래서 쉼표 자리에 이 기기만 아는 표를 넣어 한 번 더 그려요(같은 글이 아니고 수가 든 때만).
 */
function sameBeforeCommas(l10n, text) {
  const mark = freshMark();
  if (text.includes(mark)) return false;
  const lang = l10nLang(l10n);
  const marked = createI18n(lang, undefined, undefined, (s) => mark + s + mark).t(l10n.key, l10n.params);
  if (typeof marked !== 'string' || !marked.includes(mark)) return false;
  const NUMBER = new RegExp(`(\\d{1,3}(?:${mark}[^\\d]+?${mark}\\d{3})+)`);
  return [marked, ...legacyTexts(lang, l10n.key, marked)].some((now) => {
    let at = 0;
    for (const [i, part] of now.split(NUMBER).entries()) {
      const digits = part.split(mark); // 수: [숫자, 쉼표, 숫자, …]
      const form = (i % 2 ? [digits.join(''), digits.filter((_, k) => k % 2 === 0).join('')] : [part]).find((s) => text.startsWith(s, at));
      if (form === undefined) return false;
      at += form.length;
    }
    return at === text.length;
  });
}

/** 번역 칸의 언어: lang 이 없으면(옛 자료) 'ko'. */
export const l10nLang = (l10n) => (typeof l10n?.lang === 'string' && l10n.lang ? l10n.lang : 'ko');

/**
 * 믿을 수 있는 번역 칸만 남겨요(다른 기기가 잠근 값이라 모양을 다시 봐요). → { key, params, lang? } 또는 null
 * lang: 없으면 그대로 없음(읽을 때 'ko'), 있으면 언어 태그 꼴(LANG_RE)이어야 해요.
 * key: 80자 이하, 소문자로 시작하는 점 이름(/^[a-z][\w.]*$/), L10N_KEY_PREFIXES 의 영역 안.
 * params: 평범한 객체(물려받은 모양·함수 없음), 이름은 낱말 글자, 값은 글자·유한한 수·참거짓만(겹친 객체·배열은 아직 부르는 곳이 없어 받지 않음),
 * JSON 으로 64KB 이하. 하나라도 어긋나면 칸 전체를 버려요(자리표시자가 빈 채로 그려지지 않게).
 */
export function cleanL10n(v) {
  if (!isPlain(v)) return null;
  const { key } = v;
  if (typeof key !== 'string' || key.length > L10N_KEY_MAX || !KEY_RE.test(key) || !L10N_KEY_PREFIXES.some((p) => key.startsWith(p))) return null;
  const raw = v.params ?? {};
  if (!isPlain(raw)) return null;
  const names = Object.keys(raw);
  if (names.length > L10N_PARAMS_COUNT) return null;
  const params = {};
  for (const name of names) {
    const value = raw[name];
    if (!PARAM_RE.test(name) || RESERVED.has(name) || !okValue(value)) return null;
    params[name] = value;
  }
  if (bytes(JSON.stringify(params)) > L10N_PARAMS_MAX) return null;
  if (v.lang === undefined) return { key, params };
  if (typeof v.lang !== 'string' || v.lang.length > 35 || !LANG_RE.test(v.lang)) return null;
  return { key, params, lang: v.lang };
}

/**
 * 번역 칸이 잠긴 글(text)과 맞는지: 칸의 언어(lang, 없으면 'ko')의 사전으로 그린 글(또는 그 키의 옛 글, L10N_LEGACY)이 text 와 같아야 해요. 다르면 보낸 쪽이 text 와 다른 말을
 * 번역 칸에 실은 것이라 버려요(content.mjs openMessage). 이 기기에 그 언어 팩이 없거나 그 키가 없으면(새 앱이 보낸 것) 맞는지 볼 수 없으니 역시 버려요.
 * 보는 사람은 자기 팩으로 다시 그리므로, text 에 없는 글자 값을 다른 팩이 보이게 되는 칸도 버려요(hidesParam).
 */
export function l10nMatches(l10n, text) {
  const tr = l10n ? i18nFor(l10nLang(l10n)) : null;
  if (!tr || !tr.has(l10n.key) || typeof text !== 'string') return false;
  if (l10n.params && Object.keys(l10n.params).length > L10N_PARAMS_COUNT) return false;
  try {
    const now = tr.t(l10n.key, l10n.params);
    if (typeof now !== 'string' || (![now, ...legacyTexts(l10nLang(l10n), l10n.key, now)].includes(text) && !sameBeforeCommas(l10n, text))) return false;
    return !hidesParam(l10n.key, l10n.params || {}, text, tr);
  } catch {
    return false;
  }
}

// 그 팩이 읽는 params 이름을 적어 가며 한 번 그려요(고른 갈래에서 실제로 읽는 칸만).
function readNames(tr, key, params, into) {
  const note = (name) => { if (typeof name === 'string') into.add(name); };
  const tracked = new Proxy({ ...params }, {
    get: (t, name, r) => { note(name); return Reflect.get(t, name, r); },
    has: (t, name) => { note(name); return Reflect.has(t, name); },
    getOwnPropertyDescriptor: (t, name) => { note(name); return Reflect.getOwnPropertyDescriptor(t, name); },
  });
  try { tr.t(key, tracked); } catch { /* 던지는 팩은 아무것도 보이지 않아요 */ }
}
// 보낸 쪽이 미리 알 수 없는 표시용 낱말(소문자·숫자만: 사전이 대소문자를 바꿔도 찾게). 이 기기에서 부를 때마다 새로 만들어요.
function freshMark() {
  const bytes = new Uint8Array(10);
  if (typeof globalThis.crypto?.getRandomValues === 'function') globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return `zq${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}qz`;
}
const shows = (tr, key, params, mark) => {
  try {
    const out = tr.t(key, params);
    return typeof out === 'string' && out.toLowerCase().includes(mark);
  } catch {
    return false;
  }
};
/**
 * text(쓴 언어의 글)에 없는 글자 값을 어떤 팩이 보이게 되는지. 그러면 text 는 멀쩡해 보여도 그 언어로 보는 사람에게 text 에 없는 말이 보여요
 * (예: lang 'en' 에 ko 만 보이는 까닭 칸, 수 칸에 넣은 글자).
 * 1) 팩마다 한 번씩 그리며 읽는 params 이름을 모아요(읽지 않는 칸은 어느 팩에도 보이지 않음. 칸 수는 cleanL10n 이 L10N_PARAMS_COUNT 로 묶음).
 * 2) 읽는 글자 값이 text 에 그대로 있으면 괜찮아요(찾기·AI·신고가 읽는 글에도 있으니까).
 * 3) 없으면 고르기용 값(kind·lk·reply 처럼 글에 나오지 않는 값)인지 봐요: 그 값만 이 기기에서 새로 만든 표시용 낱말로 바꿔 그려,
 *    쓴 언어의 팩은 보이지 않는데 다른 팩이 보이면 거절해요. 낱말은 보낸 쪽이 알 수 없어 다른 칸에 심어 둘 수 없어요.
 * 진짜 글이 걸리지 않게 모든 팩이 같은 글자 params 를 보여야 해요(app/test/l10nWriterLang.test.mjs).
 */
function hidesParam(key, params, text, writer) {
  const packs = LOCALES.map(i18nFor).filter((o) => o && o.has(key));
  const read = new Set();
  for (const o of packs) readNames(o, key, params, read);
  const suspects = [...read].filter((n) => Object.hasOwn(params, n) && typeof params[n] === 'string' && params[n] && !text.includes(params[n]));
  if (!suspects.length) return false;
  const mark = freshMark();
  const lowered = text.toLowerCase();
  if (lowered.includes(mark) || Object.values(params).some((v) => typeof v === 'string' && v.toLowerCase().includes(mark))) return true;
  const probe = { ...params };
  for (const name of suspects) {
    const real = probe[name];
    probe[name] = mark;
    const hidden = !shows(writer, key, probe, mark) && packs.some((o) => o !== writer && shows(o, key, probe, mark));
    probe[name] = real;
    if (hidden) return true;
  }
  return false;
}

/** 화면에서만 다른 말로 보이는 키. 저장되는 본문은 옛 앱이 카드로 읽는 글(lib/serviceBots.js cardOf)이라 그대로 두고, 까닭 앞의 겹치는 말만 빼요 */
const SHOWN = { 'notes.svc.card.failed': 'notes.svc.cardFailed' };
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
    const out = t(SHOWN[l10n.key] || l10n.key, l10n.params);
    return typeof out === 'string' ? out : text;
  } catch {
    return text;
  }
}

/** 방 목록 마지막 글 미리보기의 글자 수(content.mjs #preview·화면의 실시간 갱신 roomItems liveLast 가 같은 수로 자름) */
export const LAST_PREVIEW_MAX = 90;

/**
 * 줄인 사본(방 목록 마지막 글·북마크·답장 막대)에 함께 실을 "보는 사람 언어로 다시 그릴 재료": 번역 칸과 대화방 게임(meta.game).
 * 푼 메시지(openMessage)에서 나온 값만 받아요. → { l10n?, meta?: { game } } (없으면 빈 객체). body 는 부르는 쪽이 저장된 글 그대로 둬요.
 */
export function previewFields(m) {
  const l10n = cleanL10n(m?.l10n);
  const game = m?.kind === 'chat' && m.meta?.game && typeof m.meta.game.type === 'string' ? m.meta.game : null;
  const roomBot = m?.kind === 'system' && m.meta?.event === 'room_bot' ? roomBotPreview(m.meta.roomBot) : null;
  return { ...(l10n ? { l10n } : {}), ...(game ? { meta: { game } } : roomBot ? { meta: { event: 'room_bot', roomBot } } : {}) };
}
// 채널 봇 글(kind 'system', meta.event 'room_bot')의 미리보기 재료: 푼 문구는 미리보기 길이로 자르고, 사람은 앞의 몇 명만 실어요(core/systemText.mjs roomBotParts 가 그림).
const ROOM_BOT_PREVIEW_PEOPLE = 5;
function roomBotPreview(rb) {
  if (!rb || typeof rb !== 'object' || Array.isArray(rb)) return null;
  const people = (Array.isArray(rb.people) ? rb.people : []).slice(0, ROOM_BOT_PREVIEW_PEOPLE).map((p) => ({ id: p?.id, name: typeof p?.name === 'string' ? p.name.slice(0, 80) : '' }));
  return {
    event: rb.event, people, botName: typeof rb.botName === 'string' ? rb.botName.slice(0, 40) : '',
    text: typeof rb.text === 'string' ? rb.text.replace(/\s+/g, ' ').trim().slice(0, LAST_PREVIEW_MAX) : '', ...(rb.locked ? { locked: rb.locked } : {}),
  };
}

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

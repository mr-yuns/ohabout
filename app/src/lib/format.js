// 화면 곳곳에서 같이 쓰는 이름표와 날짜·문장 다듬기
import { splitUrlTail } from './externalLink.js';
import { AGENT_PLATFORMS, CHAT_PLATFORM_IDS, isChatPlatform, platformName } from '../../electron/agentPlatforms.mjs';
import { josa as roomJosa, latinFinal } from '../../core/roomTerms.mjs';
import { getLocale, t } from '../../core/i18n/index.mjs';
import { shownJobLabel } from '../../core/jobLabel.mjs';

export const ROLE_PRESETS = ['기획', '디자인', '퍼블리싱', '프론트', '백엔드', 'QA', '기타']; // hangul-ok: built-in role names stored as data; shown through roleLabel

// 채널의 내 AI(claude·codex·none)와 홈 세션의 에이전트 플랫폼(electron/agentPlatforms.mjs, 예: cursor → 'Cursor')의 이름표.
// 모든 화면에서 플랫폼 목록과 같은 이름이에요(claude → 'Claude Code', 2026-12-20 소유자 결정 PH-012). 모델 이름(Claude Opus 등)은 여기서 다루지 않아요.
// 프로토타입이 없는 표예요: 'constructor' 같은 id 로 찾아도 함수 글이 나오지 않게(이름표는 aiLabelOf 로 찾음).
export const AI_LABEL = Object.assign(Object.create(null), {
  ...Object.fromEntries(AGENT_PLATFORMS.map((p) => [p.id, p.label])),
  claude: 'Claude Code', codex: 'Codex',
});
// 읽을 때 번역해요(언어를 바꾸면 바로 따라가도록 getter).
Object.defineProperty(AI_LABEL, 'none', { enumerable: true, get: () => t('chat.fmt.botRest') });
/** AI id 의 이름표(표에 있는 것만, Object.hasOwn). 모르는 id 는 ''. */
export const aiLabelOf = (ai) => (typeof ai === 'string' && Object.hasOwn(AI_LABEL, ai) ? AI_LABEL[ai] : '');
export const AI_STATUS = { get online() { return t('chat.fmt.aiOnline'); }, get busy() { return t('chat.fmt.aiBusy'); }, get offline() { return t('chat.fmt.aiOffline'); } };
export const providerDisplayName = (ai) => aiLabelOf(ai) || platformName(ai);
/** 에이전트 대화에서 부르는 에이전트 이름: 설정 › 에이전트 연결과 같은 이름(claude → 'Claude Code'). 모르면 ''. */
export const agentLabel = (ai) => AGENT_PLATFORMS.find((p) => p.id === ai)?.label || aiLabelOf(ai);
/**
 * 채널의 내 AI 로 고를 수 있는 에이전트(정해 둔 플랫폼 순서): 대화로 쓰는 플랫폼(Claude·Codex·ACP) 가운데 이 Mac 에서 연결한 것(설정 › 에이전트 연결).
 * 모든 플랫폼이 같은 규칙이에요. 확인 결과가 아직 없으면(check 없음) 빈 목록이에요.
 */
export const aiChoices = (check) => CHAT_PLATFORM_IDS.filter((id) => check?.[id]?.connected === true);
// ohabout 의 업무 제안·진행·결과 흐름을 쓰는 에이전트(Claude·Codex 와 ACP 에이전트: 실행은 orchestrator.runAi 가 나눔)
export const supportsAgentWork = (ai) => isChatPlatform(ai);
export const MAX_QUESTION_TARGETS = 10;
export const MSG_LIMIT = 20000; // 메시지 한 건의 글자 수 한도(서버와 같은 값)
// 로케일은 부를 때마다 읽어요(언어를 바꾸면 곧바로 따라가게).
// 한국어(ko)는 예전 손코드 날짜·시각 글을 그대로 쓰고, 다른 언어는 모두 그 언어 팩의 코드로 Intl 을 써요(언어 팩 설계 8절).
// 화면 코드는 특정 언어를 묻지 않고 아래 두 함수만 써요.
/** 날짜·시각을 손으로 만든 한국어 글로 쓰는지(ko 만). locale 을 주면 그 언어로 봐요. */
export const handFormatted = (locale = getLocale()) => locale === 'ko';
/** Intl 에 줄 언어 코드: ko 는 예전 그대로 'ko-KR', 다른 언어는 팩 코드(en, pt-BR …). */
export const intlLocale = (locale = getLocale()) => (handFormatted(locale) ? 'ko-KR' : locale);
export const num = (n) => Number(n || 0).toLocaleString(intlLocale());

// 이름 정렬 비교: 현재 로케일의 Intl.Collator(로케일·옵션별로 하나씩만 만듭니다). opts 는 { numeric, sensitivity } 같은 Intl.Collator 옵션.
const collators = new Map();
export function compareNames(a, b, opts) {
  const key = `${getLocale()}|${opts ? JSON.stringify(opts) : ''}`;
  let c = collators.get(key);
  if (!c) { c = new Intl.Collator(getLocale(), opts); collators.set(key, c); }
  return c.compare(a, b);
}

// 같은 이름을 쓰는 사람이 둘 이상이면 메일 앞부분으로 구분해 보여 줍니다(이름만으로는 누구인지 알 수 없으므로).
// people: 이름(name)이 든 목록. 같은 사람이 두 번 들어 있어도 되게 번호(userId 또는 id)로 한 번만 셉니다.
export function dupNameSet(people) {
  const ids = new Map();
  for (const p of people || []) {
    if (!p?.name) continue;
    const set = ids.get(p.name) || new Set();
    set.add(p.userId ?? p.id ?? p.email ?? set.size);
    ids.set(p.name, set);
  }
  return new Set([...ids].filter(([, set]) => set.size > 1).map(([name]) => name));
}
export const mailId = (email) => String(email || '').split('@')[0];
// 이름이 겹칠 때만 메일 앞부분을 돌려줍니다. 겹치지 않으면 빈 글자.
export const nameHint = (person, dups) => (person?.name && dups?.has(person.name) ? mailId(person.email) : '');
export const FILE_MAX = 20 * 1024 * 1024; // 첨부 파일 하나의 크기 한도(서버와 같은 값)
export const FILES_PER_MESSAGE = 5;
export const fileSize = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : n >= 1024 ? `${Math.round(n / 1024)}KB` : `${n}B`);

// 메시지에 달 수 있는 반응(서버와 같은 목록)
export const REACTIONS = ['👍', '✅', '👀', '🙏', '❤️', '😄', '🎉', '🤔'];

// 글에 든 http(s) 주소를 앞에서부터 두 개까지 찾습니다(코드 안의 주소는 빼고). 링크 미리보기에 씁니다.
// 끝의 문장부호·조사·짝 없는 ')' 는 본문 링크와 같은 규칙(externalLink.js splitUrlTail)으로 뗍니다("…/ABC-123를" → "…/ABC-123").
// max: 찾을 개수(판정 반영 확인은 주소를 모두 봅니다. lib/reflectCheck.js).
export function linksOf(text, max = 2) {
  const plain = String(text || '').replace(/```[\s\S]*?(```|$)/g, ' ').replace(/`[^`\n]*`/g, ' ');
  const out = [];
  for (const m of plain.matchAll(/https?:\/\/[^\s<>\]"']+/g)) {
    const { url } = splitUrlTail(m[0]);
    if (!/^https?:\/\/[^/?#]/.test(url)) continue;
    if (!out.includes(url)) out.push(url);
    if (out.length >= max) break;
  }
  return out;
}

export const DECISION_KIND = { get tech() { return t('chat.fmt.kindTech'); }, get review() { return t('chat.fmt.kindReview'); } };
const outcomeSet = (kind) => ({ get approve() { return t(`chat.fmt.${kind}.approve`); }, get conditional() { return t(`chat.fmt.${kind}.conditional`); }, get reject() { return t(`chat.fmt.${kind}.reject`); } });
const OUTCOME = { tech: outcomeSet('tech'), review: outcomeSet('review') };
// 협의 요청에서 안을 고른 판정(chosen): 고른 안이 A·B·C 면 "B안으로 정함", "둘 다 아님"(other)이면 "다른 안으로 정함", 그 밖(없음·모르는 값)은 "하나로 정함"입니다.
// 저장된 choice 를 그대로 이름표에 넣지 않아요(날 값이 칩·정보 패널·내보내기에 보이지 않게).
const chosenLabel = (label) => (label === 'other' ? t('chat.fmt.chosenOther') : typeof label === 'string' && /^[ABC]$/.test(label) ? t('chat.fmt.chosen', { label }) : t('chat.fmt.chosenPlain'));
export const outcomeLabel = (kind, outcome, label = '') => (outcome === 'chosen' ? chosenLabel(label) : (OUTCOME[kind] || OUTCOME.tech)[outcome] || outcome);
export const OUTCOME_TONE = { approve: 'ok', conditional: 'warn', reject: 'danger', chosen: 'ok' };

// 받침에 따라 조사를 고릅니다. josa('가능', '으로', '로') → '으로'
// 받침 판단(한글·영문·숫자)은 core/roomTerms.mjs 의 josa 한 곳에서 해요(폰·메인과 같은 규칙). 영문 받침 짐작은 그 파일의 latinFinal.
export { latinFinal };
// 받침을 짐작할 수 없는 끝 글자(기호 등)는 예전처럼 받침 있는 쪽을 골라요(core 는 '을(를)'처럼 둘을 적음).
export const josa = (word, withFinal, without) => { const j = roomJosa(word, `${withFinal}/${without}`); return j.includes('(') ? withFinal : j; };
/** 이 Mac 에서 그 플랫폼을 쓸 수 없을 때의 안내(이름 뒤 조사는 받침대로). 이름이 없으면 "봇 플랫폼". */
export const cantUseText = (name, kind) => t(kind === 'ws' ? 'chat.fmt.cantUseWs' : 'chat.fmt.cantUseBot', { name: name || t('chat.fmt.botPlatform') });

// 주격 조사 '이'·'가'(원본은 core/i18n/josa.mjs 에 있고 server/src/i18n 은 똑같은 사본이에요. 폰은 @core 별칭으로 원본을 써요).
export { subjectJosa } from '../../core/i18n/josa.mjs';

const pad = (n) => String(n).padStart(2, '0');
export const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

// ko 가 아닌 언어의 날짜·시각은 그 팩 코드의 Intl 로 만들어요. 최신 ICU 가 AM/PM 앞에 넣는 좁은 공백(U+202F)은 보통 공백으로 바꿔요.
const intlFormats = new Map();
function intlFormat(opts, d) {
  if (Number.isNaN(d.getTime())) return ''; // 잘못된 날짜는 던지지 않고 빈 글자
  const key = `${getLocale()}|${JSON.stringify(opts)}`;
  let f = intlFormats.get(key);
  if (!f) { f = new Intl.DateTimeFormat(getLocale(), opts); intlFormats.set(key, f); }
  return f.format(d).replace(/\u202f/g, ' ');
}
const I_CLOCK = { hour: 'numeric', minute: '2-digit' };
const I_MONTH_DAY = { month: 'short', day: 'numeric' };
const I_MONTH_DAY_YEAR = { month: 'short', day: 'numeric', year: 'numeric' };
const I_LONG_DAY = { weekday: 'long', month: 'long', day: 'numeric' };
const I_LONG_DAY_YEAR = { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' };
// 날짜와 시각을 한 번에(어순·쉼표는 그 언어의 Intl 이 정함: en "Nov 9, 2025, 3:20 PM")
const I_MONTH_DAY_CLOCK = { ...I_MONTH_DAY, ...I_CLOCK };
const I_MONTH_DAY_YEAR_CLOCK = { ...I_MONTH_DAY_YEAR, ...I_CLOCK };
const sameYear = (d) => d.getFullYear() === new Date().getFullYear();
// 한국어 '11월 21일'·'2025년 11월 9일' 조각(시각 문구는 time 사전에서 읽어요).
const koMonthDay = (d) => t('time.monthDay', { m: d.getMonth() + 1, d: d.getDate() });
const koYear = (d) => `${t('time.year', { y: d.getFullYear() })} `;

// 지운 메시지 자리의 문구: 누가 지웠든 같은 한 줄. 시각이 있으면 붙입니다.
export function deletedLine(when) {
  return `${t('time.deleted')}${when ? ` · ${when}` : ''}`;
}

export function clock(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (!handFormatted()) return intlFormat(I_CLOCK, d);
  const h = d.getHours();
  return `${h < 12 ? t('time.am') : t('time.pm')} ${h % 12 || 12}:${pad(d.getMinutes())}`;
}

/** 숫자로만 쓴 날짜와 시각(대화 내보내기 머리 등). ko: "2026. 12. 7. 오후 10:05"(손으로), 그 밖: 그 언어의 Intl. */
export function numericDateTime(iso) {
  const d = new Date(iso || '');
  if (Number.isNaN(d.getTime())) return '';
  if (!handFormatted()) return intlFormat({ year: 'numeric', month: 'numeric', day: 'numeric', ...I_CLOCK }, d);
  return `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}. ${clock(d.toISOString())}`;
}

function dayDiff(iso) {
  const d = new Date(iso);
  const n = new Date();
  return Math.round((new Date(n.getFullYear(), n.getMonth(), n.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
}

export function dayLabel(iso) {
  const d = new Date(iso);
  const diff = dayDiff(iso);
  if (diff === 0) return t('common.today');
  if (diff === 1) return t('common.yesterday');
  if (!handFormatted()) return intlFormat(sameYear(d) ? I_LONG_DAY : I_LONG_DAY_YEAR, d);
  return `${sameYear(d) ? '' : koYear(d)}${koMonthDay(d)} ${t(`time.weekday.${d.getDay()}`)}`;
}

// 목록에 쓰는 짧은 시각
export function shortWhen(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const diff = dayDiff(iso);
  if (diff === 0) return clock(iso);
  if (diff === 1) return t('common.yesterday');
  return handFormatted() ? koMonthDay(d) : intlFormat(I_MONTH_DAY, d);
}

// 날짜와 시각을 함께: "오늘 오후 3:20", "어제 오전 9:05", "11월 9일 오후 3:20" (영어: "Today 3:20 PM", "Nov 9, 3:20 PM")
export function whenText(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const diff = dayDiff(iso);
  if (diff === 0) return `${t('common.today')} ${clock(iso)}`;
  if (diff === 1) return `${t('common.yesterday')} ${clock(iso)}`;
  if (diff === -1) return `${t('common.tomorrow')} ${clock(iso)}`;
  if (!handFormatted()) return intlFormat(sameYear(d) ? I_MONTH_DAY_CLOCK : I_MONTH_DAY_YEAR_CLOCK, d);
  return `${sameYear(d) ? '' : koYear(d)}${koMonthDay(d)} ${clock(iso)}`;
}

// 정해진 날짜(릴리스 날짜·말풍선의 정확한 시각): "11월 21일", 올해가 아니면 "2025년 11월 9일".
// time 이면 시각을 붙이고(초 없음, clock 모양), full 이면 늘 연도와 요일까지: "2026년 11월 21일 토요일 오후 3:20".
// 영어는 "Nov 21" · "Nov 9, 2025" · "Saturday, November 21, 2026 3:20 PM".
// 'YYYY-MM-DD' 는 그 날짜 그대로(현지 자정) 읽습니다.
export function dateText(value, { time = false, full = false } = {}) {
  if (!value) return '';
  const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
  const d = ymd ? new Date(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3])) : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  if (!handFormatted()) {
    const day = intlFormat(full ? I_LONG_DAY_YEAR : sameYear(d) ? I_MONTH_DAY : I_MONTH_DAY_YEAR, d);
    return `${day}${time ? ` ${clock(d)}` : ''}`;
  }
  const year = full || !sameYear(d) ? koYear(d) : '';
  const week = full ? ` ${t(`time.weekday.${d.getDay()}`)}` : '';
  return `${year}${koMonthDay(d)}${week}${time ? ` ${clock(d)}` : ''}`;
}

export const initial = (name) => Array.from(String(name || '?').trim())[0] || '?';

/**
 * 얼굴 묶음처럼 여러 사람의 아바타를 나란히 놓을 때 쓸 글자: 첫 글자가 겹치는 사람은 구분되는 글자를 씁니다
 * (점검: '회사 관리자'·'회사 서브 관리자'·'회사 직원'이 모두 '회'로 보였음). 이름이 여러 낱말이면 서로 다른 낱말의 첫 글자를 고르고, 아니면 둘째 글자.
 * @returns {Map<string, string>} 이름 → 글자
 */
export function distinctInitials(names) {
  const list = [...new Set((names || []).map((n) => String(n || '').trim()).filter(Boolean))];
  const count = new Map();
  for (const n of list) count.set(initial(n), (count.get(initial(n)) || 0) + 1);
  const out = new Map();
  for (const n of list) {
    if (count.get(initial(n)) < 2) { out.set(n, initial(n)); continue; }
    const words = n.split(/\s+/);
    // 같은 첫 글자를 쓰는 다른 사람의 이름에 없는 낱말의 첫 글자(예: '회사 서브 관리자' → '서'). 없으면 둘째 낱말, 그것도 없으면 둘째 글자.
    const others = list.filter((x) => x !== n && initial(x) === initial(n));
    const inOthers = (w) => others.some((x) => x.split(/\s+/).includes(w));
    const word = words.slice(1).find((w) => w && !inOthers(w)) || words.slice(1).find(Boolean);
    out.set(n, word ? initial(word) : Array.from(n)[1] || initial(n));
  }
  return out;
}

// 사람마다 아바타 색을 고정합니다(여섯 가지 차분한 색 가운데 하나).
export const toneOf = (id) => `tone-${(Number(id) || 0) % 6}`;

// "질문을 조사하는 중" → "질문을 조사하고 있어요"
export function progressText(label) {
  const text = shownJobLabel(String(label || '').trim()); // 다른 구성원의 앱이 알린 한국어 원본 이름표는 보는 사람의 언어로
  if (!text) return t('chat.fmt.working');
  if (/는 중$/.test(text)) return text.replace(/는 중$/, '고 있어요'); // hangul-ok: phase 3.3 (rewrites Korean engine progress text)
  if (/ 중$/.test(text)) return text.replace(/ 중$/, '하고 있어요'); // hangul-ok: phase 3.3 (rewrites Korean engine progress text)
  return text;
}

/**
 * 진행 줄 옆 짧은 글: 원칙 8절 '~하는 중'. "생각하고 있어요" → "생각하는 중", "파일을 만들고 있어요" → "파일을 만드는 중".
 * 이미 짧은 글("처리하는 중")이나 다른 문장("다른 대화가 끝난 뒤 시작해요")은 그대로 둬요.
 */
export function doingText(text) {
  return String(text || '').trim().replace(/([가-힣])고 있어요/g, (_, ch) => { // hangul-ok: phase 3.3 (rewrites Korean engine progress text)
    const code = ch.charCodeAt(0) - 0xac00;
    // ㄹ 받침 줄기는 ㄹ 이 빠져요(만들 → 만드는, 열 → 여는).
    const stem = code % 28 === 8 ? String.fromCharCode(ch.charCodeAt(0) - 8) : ch;
    return `${stem}는 중`; // hangul-ok: phase 3.3 (rewrites Korean engine progress text)
  });
}
/** 에이전트 대화의 '지금 하는 일' 한 줄: 엔진이 알린 단계가 있으면 그것만, 없으면 요청의 이름("처리하는 중"). 둘을 이어 붙이지 않아요. */
export function activityLine(activity) {
  return doingText(activity?.progress || activity?.label) || t('chat.fmt.working2');
}
/**
 * 에이전트 대화의 조종 줄(입력칸 위 상태 줄) 글. 답의 첫 조각이 오기 전(empty → first)에는 이 줄이 그 대화의 유일한 '하는 중' 표시이고,
 * 엔진이 알린 단계가 없으면 "준비하는 중"이라고 써요(요청 이름 "처리하는 중"과 빈 칸의 "준비하는 중"이 두 줄로 겹쳐 보이던 것을 하나로).
 * 조각이 생긴 뒤의 "지금 하는 일"은 lib/aiDoing.js 가 조각으로 정해요(이 글은 질문 조사처럼 종류가 있는 일에만). → { text, first }
 */
export function liveLine(activity, empty = false) {
  if (empty) return { text: activity?.progress ? activityLine(activity) : t('chat.fmt.preparing'), first: true };
  return { text: activityLine(activity), first: false };
}

// 이 Mac 에서 AI 를 쓸 수 있는지와, 못 쓸 때 무엇을 하면 되는지(text 는 칩에 들어가는 짧은 명사형, help 는 해요체 문장: docs/glossary.md '짧은 상태 표시')
/** 내 AI 창 머리글에서 이 방의 AI 를 바꿀 수 없는 까닭. 바꿀 수 있으면 ''(일하는 중·승인 대기·줄 선 요청이 다른 AI 로 넘어가지 않게). */
export function aiSwitchBlock({ working = false, pendingApproval = false, queued = 0 } = {}) {
  if (pendingApproval) return t('chat.fmt.switchApproval');
  if (working) return t('chat.fmt.switchWorking');
  if (queued > 0) return t('chat.fmt.switchQueued');
  return '';
}

/**
 * 이 방의 내 AI 기록(useAiLog 의 live)·일하는 중(activity)·승인 요청으로 aiSwitchBlock 을 계산해요.
 * 작업 공간 패널(새 세션·작업 공간 플랫폼)과 채널 입력칸의 내 봇 칩(BotChip.jsx)이 같은 까닭을 보여요.
 */
/**
 * 채널 입력칸의 내 봇 칩(BotChip.jsx)에서 봇 플랫폼을 바꿀 수 없는 까닭. 채널 봇과 작업 공간 에이전트는 따로라(2026-12-16 소유자),
 * 작업 공간이 일하거나 승인을 기다려도 막지 않고, 채널 봇이 이 채널에서 답하는 중일 때만 막아요. 작업 공간은 시작할 때 정한 제 플랫폼으로 계속 돌아요.
 */
export function botSwitchBlockOf({ activity = null } = {}) {
  return activity && !activity.workspace ? t('chat.fmt.switchBotWorking') : '';
}

export function aiSwitchBlockOf({ activity = null, live = null, approvals = [] } = {}) {
  const working = !!activity;
  const queued = (live?.queue || []).filter((q) => ['chat', 'summary'].includes(q.kind) && (q.held || working));
  const pendingApproval = (approvals || []).length > 0 || (live?.parts || []).some((p) => p.kind === 'approval' && p.state === 'pending');
  return aiSwitchBlock({ working, pendingApproval, queued: queued.length });
}

export function aiCheckLabel(info, name = t('chat.fmt.platform')) {
  if (!info) return { text: t('chat.fmt.checking'), tone: 'idle', ok: true, pending: true };
  if (info.connected === false) return { text: t('chat.fmt.notConnected'), tone: 'idle', ok: false, help: t('chat.fmt.connectHelp') };
  if (!info.available) return { text: t('chat.fmt.setupNeeded'), tone: 'idle', ok: false, help: t('chat.fmt.notFound', { name }) };
  // login: 이 Mac 의 ${name} 에 로그인하게 [로그인] 단추를 보입니다(터미널에서 로그인 명령을 엶). 끝나고 앱으로 돌아오면 저절로 다시 확인합니다.
  if (info.login === 'needed') return { text: t('chat.fmt.signInNeeded'), tone: 'warn', ok: false, login: true, help: t('chat.fmt.signInHelp', { name }) };
  if (info.login === 'unknown') return { text: t('chat.fmt.signInUnknown'), tone: 'warn', ok: true, login: true, help: t('chat.fmt.signInUnknownHelp') };
  return { text: t('chat.fmt.available'), tone: 'ok', ok: true };
}

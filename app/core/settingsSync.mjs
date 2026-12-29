// 사용자별 서버 설정(core/settings.mjs 의 키)을 기기와 맞추는 순수 규칙. Mac·폰이 같이 씁니다. 시험: test/settingsSync.test.mjs
// 서버가 기준이고 기기의 값은 오프라인 때 쓰는 사본입니다.
//   · 시작·다시 연결할 때: 서버 값을 기기에 적용합니다. 서버에 값이 없는데 기기에 기본값이 아닌 값이 있으면 한 번 올립니다(옮겨 오기).
//   · 올리기 전에 '올리지 못함'(dirty)을 남기고 답을 받으면 지웁니다(답을 기다리다 앱이 꺼져도 남게).
//   · 서버에 올리지 못한 값(dirty)은 다시 올립니다. 그 값이 바탕으로 한 서버 updatedAt 보다 서버가 새로워졌으면 합쳐서(mergeSetting) 올립니다.
//     값이 하나뿐인 설정(SINGLE)은 합칠 수 없어, 사람이 나중에 고른 것이 이깁니다(고른 때 picked 와 서버의 chosenAt 을 견줌).
//     목록(LIST_KEYS)은 고치기 직전에 보던 목록(was)과 견줘 더한 것·뺀 것만 얹습니다(core/settings.mjs mergeLists). 올릴 때 was 를 함께 보내 서버도 같은 규칙으로
//     합치므로, 서버가 그 사이 바뀌었어도 거절하고 다시 올리는 왕복이 없습니다. 한 번 못 올린 뒤에는 바로 올리지 않고, 먼저 읽어 합친 다음 올립니다(결과를 모르는 보냄이 쌓이지 않게). 1.0.97 은 was 를 보내지 않아, 예전 서버는 was 를 몰라 전처럼 덮습니다.
//     합친 값이 한도를 넘으면 기기 값을 두고 올리지 않습니다(over: 부르는 쪽이 한 번 알림).
//   · 실시간 알림(settings.changed)은 updatedAt 이 지금 아는 것보다 늦을 때만 받습니다. 올리지 못한 변경이 있으면 takeChange 가 따를지 합칠지 정합니다.
// 고른 때: updatedAt 은 서버에 닿은 때라, 끊긴 기기가 나중에 올린 값은 언제 고른 것인지 알 수 없습니다. 그래서 다시 올릴 때 고른 지 얼마나 됐는지(chosenAgo, ms)를
// 함께 보내고, 서버는 자기 시계로 chosenAt 을 적어 돌려줍니다. 기기마다 시계가 달라도 되게 늘 "얼마 전"으로 바꿔 견줍니다. 예전 서버는 chosenAt 이 없어 updatedAt 으로 봅니다.
// 느린 인터넷: "얼마 전"은 보내기 앞에 재서 가는 데 걸린 시간이 빠집니다. 그래서 서버 시계를 재 둔 기기(learnClock)는 고른 때를 서버 시계로도 적어(chosenAt) 보냅니다.
//   서버 시계를 아직 모르거나 잰 뒤에 기기 시계가 바뀌었으면 보내지 않습니다(전과 같이 닿은 때에서 거꾸로 셈). 예전 서버는 chosenAt 을 보지 않습니다. 서버가 읽는 규칙은 settings.mjs readPick·pickedLater.
import { LIST_KEYS, SETTING_KEYS, botFromReferee, cleanSetting, isAhead, mergeLists, refereeFromBot } from './settings.mjs';
import { isLocale } from './i18n/locale.mjs';
import { koT } from './i18n/index.mjs';

/** 기본값(아무것도 정하지 않은 상태)인지: 올릴 가치가 있는 값이 아님 */
// 테마는 { mode: 'system', accent: 'blue' }(core/settings.mjs 의 DEFAULT_THEME)가 기본값입니다. 그 밖의 키는 빈 목록.
// 게임 심판 허용(gameReferee)은 { allow: true, hourly: 120 }(켜짐), 봇 설정(bot)은 { others: 'members' }(다른 사람이 내 봇 부르기 켜짐)가 기본값입니다.
// 언어(language)는 'auto' 가 기본값이에요(등록된 언어 팩 코드만 정한 값으로 봄).
export const isDefaultSetting = (key, value) => (key === 'theme'
  ? !value || typeof value !== 'object' || ((value.mode ?? 'system') === 'system' && (value.accent ?? 'blue') === 'blue')
  : key === 'gameReferee' ? !value || typeof value !== 'object' || (value.allow !== false && (value.hourly ?? 120) === 120)
  : key === 'bot' ? !value || typeof value !== 'object' || ((value.others ?? 'members') === 'members' && !value.platform)
  : key === 'language' ? !isLocale(value)
  : key === 'onboarding' ? !value || typeof value !== 'object' || (!value.profile && !value.look && !value.done)
  : !Array.isArray(value) || value.length === 0);

/**
 * 한 키를 바꿀 때 함께 맞출 키: 봇 설정(bot.others)과 옛 게임 심판 설정(gameReferee.allow)은 같은 뜻이에요.
 * 새 앱이 bot 을 바꾸면 옛 앱·옛 폰이 읽는 gameReferee.allow 도, gameReferee 를 바꾸면 bot.others 도 맞춰요(서버도 같은 규칙으로 맞춤).
 * current: 지금 기기의 값들. 맞출 것이 없으면 빈 객체.
 */
export function pairedSettings(key, value, current = {}) {
  if (key === 'bot') {
    const referee = refereeFromBot(value, current.gameReferee);
    return current.gameReferee && current.gameReferee.allow === referee.allow ? {} : { gameReferee: referee };
  }
  if (key === 'gameReferee') {
    const others = botFromReferee(value).others;
    const bot = cleanSetting('bot', current.bot && typeof current.bot === 'object' ? current.bot : {}).value;
    return current.bot && bot.others === others ? {} : { bot: { ...bot, others } };
  }
  return {};
}

/** 올리지 못한 값(dirty) 표기를 { 키: 그 값이 바탕으로 한 서버 updatedAt(모르면 '') } 로 맞춥니다(옛 표기: 키 목록). */
export function dirtyMap(dirty) {
  const out = {};
  if (Array.isArray(dirty) || dirty instanceof Set) { for (const key of dirty) if (SETTING_KEYS.includes(key)) out[key] = ''; return out; }
  for (const [key, base] of Object.entries(dirty || {})) if (SETTING_KEYS.includes(key)) out[key] = typeof base === 'string' ? base : '';
  return out;
}

/**
 * 서버에 새 값이 생긴 뒤에 올리려는 기기 값을 합칩니다(덮어써서 다른 기기의 변경을 지우지 않게).
 *   favoritePeople  was(고치기 직전에 보던 목록)와 견줘 더한 것·뺀 것만 서버 목록에 얹음(core/settings.mjs mergeLists). was 를 모르면 합집합. 서버 순서 먼저
 *   chatGroups      같은 규칙으로 그룹 번호별로, 그룹 안의 대화도. 한도를 넘으면 null
 *   theme           합칠 수 없는 한 값이라 기기 값이 이깁니다(서버 것이 더 나중에 고른 것이면 여기 오기 전에 planSync·takeChange 가 서버 것을 따름)
 *   gameReferee     theme 과 같아요(한 값)
 *   bot             theme 과 같아요(한 값)
 *   language        theme 과 같아요(한 값)
 *   onboarding      단계마다 한 번 마치면 되돌리지 않으므로 어느 쪽이든 마친 것은 마친 것으로(합집합), 시각은 더 늦은 쪽
 */
const SINGLE = ['theme', 'gameReferee', 'bot', 'language'];
const TOO_BIG = Object.freeze({ message: koT('errors.setting_too_big'), key: 'errors.setting_too_big' });
export function mergeSetting(key, server, local, was = []) {
  const a = cleanSetting(key, server);
  const b = cleanSetting(key, local);
  if (!a.ok) return b.ok ? b.value : SINGLE.includes(key) || key === 'onboarding' ? cleanSetting(key, {}).value : [];
  if (!b.ok) return a.value;
  if (SINGLE.includes(key)) return b.value;
  if (key === 'onboarding') return { ...a.value, profile: a.value.profile || b.value.profile, look: a.value.look || b.value.look, done: a.value.done || b.value.done, at: a.value.at > b.value.at ? a.value.at : b.value.at };
  return mergeLists(key, was, a.value, b.value);
}

/** 서버에 물어본 시계: 요청이 가고 오는 데 걸린 때를 모르니 보낸 때와 받은 때의 가운데로 봐요. got: 받은 때 */
export const readClock = (asked, serverNow, got = Date.now()) => ({ now: (asked + got) / 2, asked, got, serverNow });
/**
 * 읽은 답을 버리고 다시 읽을지(세 번까지): 읽는 사이에 저장이 실패했으면 서버에는 닿았는데 이 답에는 없을 수 있고,
 * 너무 오래 걸렸으면(앱이 멈췄다 깨어남) 가운데가 크게 밀려 언제 고른 것인지 견줄 수 없어요. sent: 못 올린 키마다의 sent
 */
export const readAgain = (tries, asked, sent, got = Date.now()) => tries < 3 && (got - asked > 60e3 || sent.some((list) => list?.some?.((x) => x?.by >= asked)));
/** 읽기를 시작한 뒤에 바뀐 키만(before: 그때 알던 updatedAt). 그 앞부터 알던 것까지 넘기면, 서버를 옛 백업으로 되돌린 뒤 서버 값을 영영 받지 않아요. */
export const changedSince = (before, meta) => Object.fromEntries(Object.entries(meta || {}).filter(([key, at]) => before?.[key] !== at));

/**
 * 서버 시계와 이 기기 시계의 차이를 재 둬요(서버 값을 읽을 때마다). old: 지금까지 재 둔 것(없으면 null) · 둘째: readClock 이 준 것 · tick·began: 받은 때와 물은 때를 시계를 맞춰도 바뀌지 않는 시계로
 * @returns {{ skew: number, wall: number, tick: number }|null} skew: 서버 시계 - 이 기기 시계(ms) · wall·tick: 물은 때(답을 기다리는 사이에 기기 시계가 바뀌어도 clockSteady 가 알게) · null: 시각을 알려 주지 않는 예전 서버
 * 서버는 물음이 닿은 뒤에 시각을 적으니 "적힌 시각 - 물은 때"는 참값보다 작지 않아요. 그 가운데 가장 작은 것(가장 빨리 닿은 물음)을 써요: 내가 고른 때를 참보다 앞당겨 지게 하는 일이 없어요.
 */
export function learnClock(old, { asked, got, serverNow }, tick = performance.now(), began = tick - (got - asked)) {
  const there = Date.parse(serverNow);
  if (Number.isNaN(there)) return null; // 예전 서버
  const kept = clockSteady(old, got, tick) && old.skew >= there - got; // 적힌 시각은 받은 때보다 앞이니 참값은 이것보다 작을 수도 없어요. 더 작으면 그 사이 서버 시계가 바뀐 것
  return { skew: kept ? Math.min(old.skew, there - asked) : there - asked, wall: asked, tick: began };
}
/** 올린 답에 실린 서버 시각으로도 다시 재요(처음 읽기가 느렸어도 한 번만 빨리 닿으면 바로잡힘). 올린 답에는 시각을 싣지 않는 서버면 재 둔 것 그대로 */
export const relearn = (old, asked, began, serverNow, got = Date.now(), tick = performance.now()) => (serverNow ? learnClock(old, readClock(asked, serverNow, got), tick, began) : old);
/** 재 둔 것을 지금 믿어도 되는지: 잰 뒤에 기기 시계를 바꿨거나 잠들었으면(두 시계가 다르게 흐름) 새로 잴 때까지 믿지 않아요. 가만히 둬도 하루 몇 초까지는 다르게 흘러(Mac 에서 하루 0.9초) 그만큼은 봐줘요 */
export const clockSteady = (clock, now = Date.now(), tick = performance.now()) => !!clock && Math.abs((now - clock.wall) - (tick - clock.tick)) < 500 + (tick - clock.tick) / 2e4;
/**
 * 다른 기기의 알림에 적힌 때(at, 서버 시계 ms)를 보고 재 둔 것을 돌려줘요. 재 둔 서버 시계보다 앞날이면(isAhead) 그 사이 서버 시계가 앞으로 간 것이라 버려요(null. 다음 답에 다시 잼):
 * 그 기기만 새 시계를 알면, 내가 이어 누른 것이 옛 시계로 적혀 먼저 누른 것이 돼요. 재 둔 것은 참값보다 작지 않고 기기 시계는 0.5초까지만 봐줘서(clockSteady), 서버 시계가 그대로면 1초를 넘지 않아요.
 */
export const heardClock = (clock, at, now = Date.now(), tick = performance.now()) => (clockSteady(clock, now, tick) && isAhead(at, now + clock.skew) ? null : clock);

/** 고른 때(at, 이 기기 시계 ms)를 서버 시계로 적어 보낼 것. 서버 시계를 모르거나, 잰 뒤에 기기 시계가 바뀌었거나, 고른 때가 지금보다 뒤면 비어 있어요 */
export const chosenAt = (at, clock, now = Date.now(), tick = performance.now()) => (at <= now && clockSteady(clock, now, tick) ? { chosenAt: new Date(at + clock.skew).toISOString() } : {});

/** 서버 값을 사람이 고른 때(이 기기 시계, ms). now: 물어본 때(이 기기 시계), serverNow: 그때 서버 시계(예전 서버는 없음) */
function pickedThere(entry, { now = Date.now(), serverNow } = {}) {
  const at = Date.parse(entry?.chosenAt || entry?.updatedAt);
  const there = Date.parse(serverNow);
  if (Number.isNaN(at)) return 0;
  return Number.isNaN(there) ? at : now - Math.max(0, there - at);
}

/**
 * 보냈지만 결과를 모르는 값의 목록: 실패할 때마다 더해 '올리지 못함' 표시와 함께 기기에 남겨요. [{ v: 보낸 값, by: 실패한 것을 안 때(ms) }]
 * 목록(즐겨찾기·그룹)은 하나로 모아요: 모두 서버에 담겼다면 있을 목록. was(서버와 마지막으로 맞춘 목록)와 다른 항목이 '결과를 모르는 것'이에요(listBefore).
 * 답만 잃었을 뿐 서버에는 닿았을 수 있어요. 늦게 닿은 만큼 고른 때도 늦게 적히니, 이것을 모르면 내 옛 선택을 다른 기기의 새 선택으로 봐요.
 */
export function rememberSent(key, sent, value, now = Date.now(), was = []) {
  if (LIST_KEYS.includes(key)) return [{ v: pick(key, was, sent, value, (at, tried) => tried), by: now }];
  if (!SINGLE.includes(key)) return [];
  return [...(Array.isArray(sent) ? sent : []).filter((x) => x && !sameSetting(x.v, value)), { v: value, by: now }].slice(-SENT_MAX);
}
const SENT_MAX = 8;
const LATE_MS = 10e3; // 실패한 뒤에도 이만큼은 늦게 닿을 수 있다고 봐요
/** 서버 값이 결과를 모르는 채 보낸 내 값인지. 같은 값이라도 그 뒤에 저장된 것은 다른 기기가 고른 것이에요(밝게·어둡게처럼 값이 몇 없는 설정). */
function sentByMe(sent, value, entry, clock) {
  const stored = pickedThere({ updatedAt: entry.updatedAt }, clock);
  return Array.isArray(sent) && sent.some((x) => sameSetting(x?.v, value) && stored <= x.by + LATE_MS);
}

// ---- 못 올린 목록에서 내가 한 일 가리기. 기기에는 둘만 남겨요: was(서버와 마지막으로 맞춘 목록) · sent[0].v(결과를 모르는 채 보낸 것까지 서버에 담겼다면 있을 목록).
// 목록을 항목(사람 · 그룹 · 그룹 이름 · 그룹 안의 대화)으로 풀어, 둘이 다른 항목만 '서버에 어느 쪽으로 있는지 모름'으로 봐요. 나머지 항목은 내가 건드리지 않은 것이라 다른 기기가 고친 대로 둬요.
const flat = (key, list) => new Map((Array.isArray(list) ? list : []).flatMap((x) => (key === 'favoritePeople' ? [[`p ${x}`, x]] : [[`g ${x.id}`, x.id], [`n ${x.id}`, x.name], ...x.roomIds.map((id) => [`r ${x.id} ${id}`, id])])));
function lift(key, items, names) {
  const of = (kind) => [...items].filter(([at]) => at.startsWith(kind));
  if (key === 'favoritePeople') return of('p ').map(([, id]) => id);
  return of('g ').map(([, id]) => ({ id, name: items.get(`n ${id}`) || names.get(`n ${id}`), roomIds: of(`r ${id} `).map(([, room]) => room) }));
}
/** 모르는 항목의 두 쪽 가운데 x 가 아닌 쪽. 이름은 여러 번 바꿔 보냈을 수 있어, x 와 다르기만 하면 돼요(견줄 때만 쓰고 저장하지 않음) */
const other = (at, a, b, x) => (at.startsWith('n ') ? [a, b, '1', '2'].find((name) => name && name !== x) : a !== x ? a : b);
/** 항목마다: 결과를 아는 것은 rest 대로, 모르는 것은 unsure(항목, 보낸 쪽, 그 앞의 쪽)가 정한 대로 */
function pick(key, was, sent, rest, unsure) {
  const [before, kept] = [flat(key, was), flat(key, rest)];
  const tried = Array.isArray(sent?.[0]?.v) ? flat(key, sent[0].v) : before;
  const out = new Map();
  for (const at of new Set([...kept.keys(), ...tried.keys(), ...before.keys()])) {
    const value = before.get(at) === tried.get(at) ? kept.get(at) : unsure(at, tried.get(at), before.get(at));
    if (value !== undefined) out.set(at, value);
  }
  return lift(key, out, new Map([...before, ...tried, ...kept]));
}
/**
 * 올릴 때(합칠 때) 함께 줄 '고치기 직전에 보던 것'. 모르는 항목은 지금 내 목록(mine)과 반대로 둬요: 닿았든 아니든 지금 고른 대로 되게.
 * there: 서버 목록(아는 데까지). 내가 만든 그룹이 이미 서버에 있으면 새로 만드는 것이 아니라 고치는 것으로 봐요.
 */
function listBefore(key, { was, sent, mine, there }) {
  const [now, has] = [flat(key, mine), flat(key, there)];
  return pick(key, was, sent, was, (at, a, b) => (at.startsWith('g ') && now.has(at) && has.has(at) ? now.get(at) : other(at, a, b, now.get(at))));
}

/** 서버에 올릴 내용(Mac·폰 공용). was·sent: 목록에서 서버가 더한 것·뺀 것만 얹게(listBefore, was 를 모르면 더하기만) · at: 사람이 고른 때(이 기기 시계, 모르면 0). 값이 하나뿐인 설정만 언제 고른 것인지를 함께 보내요 · clock: 재 둔 서버 시계(learnClock). */
export function putBody(key, value, { base = '', at = 0, was, sent, clock = null } = {}, now = Date.now(), tick = performance.now()) {
  const picked = !SINGLE.includes(key) || !(at > 0) ? {} : { chosenAgo: Math.max(0, Math.round(now - at)), ...chosenAt(at, clock, now, tick) };
  return { value, ...(base ? { baseUpdatedAt: base } : {}), ...picked, ...(LIST_KEYS.includes(key) ? { was: listBefore(key, { was, sent, mine: value, there: was }) } : {}) };
}

/** 고침 하나를 지금 값에 얹어요: 화면이 보이던 것(seen)과 고친 것(value)의 차이만. 다시 그리기 전에 다른 기기 것이 들어왔거나 잇달아 고쳐도 서로 지우지 않아요. */
export function editOf(key, seen, now, value) {
  if (!LIST_KEYS.includes(key) || !Array.isArray(now) || sameSetting(seen, now)) return value;
  return mergeLists(key, seen, now, value) || value;
}

/**
 * @param {{ server?: Record<string, { value: any, updatedAt: string, chosenAt?: string }>, local?: Record<string, any>, dirty?: Record<string, string>|Iterable<string>,
 *           picked?: Record<string, number>, sent?: Record<string, { v: any, by: number }[]>, was?: Record<string, any[]>, known?: Record<string, string>, clock?: { now?: number, asked?: number, got?: number, serverNow?: string } }} o
 *   picked: 올리지 못한 값을 사람이 고른 때(이 기기 시계 ms). 모르면(옛 표시) 기기 값이 이깁니다.
 *     지금보다 뒤면(고를 때 기기 시계가 빨랐음) 믿지 않고, 그 사이 서버가 바뀌었으면 서버 값을 따릅니다 · clock: readClock
 *   sent: 결과를 모르는 채 보낸 값(rememberSent) · was: 못 올린 목록을 고치기 직전에 보던 것 · known: 읽는 사이에 알게 된 서버 updatedAt(changedSince). 이보다 오래된 답은 버립니다
 * @returns {{ apply: Record<string, any>, upload: Record<string, any>, meta: Record<string, string>, settled: string[], over: Record<string, { message: string, key: string }>, skipped: string[], was: Record<string, any[]>, sent: Record<string, { v: any[], by: number }[]> }}
 *   apply: 기기에 적용할 값 · upload: 서버에 올릴 값 · meta: 알고 있는 서버 updatedAt
 *   settled: 서버 값을 따르기로 해 '올리지 못함' 표시를 지울 키 · over: 한도를 넘어 기기에만 둘 키(표시는 그대로, 한 번 알림)
 *   skipped: 답이 오래돼 이번에 보지 않은 키(표시도 그대로) · was·sent: 올릴 목록의 새 바탕과, 그 바탕에서 아직 결과를 모르는 것(이제부터의 was·sent)
 */
export function planSync({ server = {}, local = {}, dirty = {}, picked = {}, sent = {}, was = {}, known = {}, clock = {} } = {}) {
  const wasDirty = dirtyMap(dirty);
  const apply = {};
  const upload = {};
  const meta = {};
  const settled = [];
  const over = {};
  const skipped = [];
  const base = {};
  const tried = {};
  const got = clock.got ?? clock.now ?? Date.now();
  for (const key of SETTING_KEYS) {
    // 한 키를 맞추다 문제가 나도 다른 키는 계속 맞춥니다(그 키는 이번에 건너뛰고 다음 연결 때 다시 봄).
    try { planKey(key); } catch { /* 다음에 다시 */ }
  }
  // 옮겨 오기: 서버에 봇 설정이 아직 없는 옛 사용자는 게임 심판 허용(gameReferee.allow)을 이어받아요(서버도 같은 차례로 읽음).
  // 기기에서 바꾼 봇 설정이 있으면(dirty·기본값이 아님) 그 값이 위에서 이미 올라가요.
  if (!server.bot && !known.bot && !('bot' in upload) && server.gameReferee) {
    const checked = cleanSetting('gameReferee', server.gameReferee.value);
    if (checked.ok) {
      const bot = cleanSetting('bot', botFromReferee(checked.value)).value;
      apply.bot = bot;
      upload.bot = bot;
    }
  }
  return { apply, upload, meta, settled, over, skipped, was: base, sent: tried };
  function planKey(key) {
    const remote = server[key];
    // 읽는 사이에 내가 올렸거나 알림을 받아 더 새것을 앎(답에 없는 것도, 올리지 못한 값이 없으면)
    if (known[key] && (remote ? remote.updatedAt < known[key] : !(key in wasDirty))) { skipped.push(key); return; }
    if (remote) meta[key] = remote.updatedAt;
    const mine = cleanSetting(key, local[key]);
    if (key in wasDirty && mine.key === TOO_BIG.key) over[key] = TOO_BIG; // 기기 값만으로도 넘침: 서버 값으로 덮으면 끊긴 동안 만든 것이 사라져요
    else if (key in wasDirty && mine.ok) {
      const theirs = remote && remote.updatedAt !== wasDirty[key] ? cleanSetting(key, remote.value) : null; // 그 사이 서버가 바뀜
      if (!theirs) upload[key] = mine.value; // 서버가 그대로면 내 값
      else if (SINGLE.includes(key) && theirs.ok && picked[key] > 0 && (picked[key] > got || pickedThere(remote, clock) > picked[key])
        && (sameSetting(theirs.value, mine.value) || !sentByMe(sent[key], theirs.value, remote, clock))) { apply[key] = theirs.value; settled.push(key); } // 다른 기기에서 나중에 고름
      else {
        const merged = mergeSetting(key, remote.value, mine.value, listBefore(key, { was: was[key], sent: sent[key], mine: mine.value, there: remote.value }));
        if (merged === null) over[key] = TOO_BIG;
        else { upload[key] = merged; apply[key] = merged; }
      }
    } else if (remote) {
      const checked = cleanSetting(key, remote.value);
      if (checked.ok) apply[key] = checked.value;
    } else if (mine.ok && !isDefaultSetting(key, mine.value)) upload[key] = mine.value; // 처음 한 번: 기기에 있던 값을 서버로
    if (!(key in upload) || !LIST_KEYS.includes(key)) return;
    // 합쳐서 적용했거나 바탕을 모르면 서버 목록이 새 바탕. 서버가 그대로라 내 값만 올리면 적어 둔 바탕 그대로
    base[key] = (!(key in apply) && was[key]) || (remote && cleanSetting(key, remote.value).value) || [];
    // 보낸 지 얼마 안 됐으면 읽은 바로 뒤에 닿을 수도 있어, 모르는 것은 모르는 채로 이어 가요. 그 뒤에 읽은 것이면 서버 목록이 답이에요.
    const last = sent[key]?.[0];
    const there = flat(key, base[key]);
    tried[key] = was[key] && last?.v && (clock.asked ?? got) <= last.by + LATE_MS ? [{ v: pick(key, was[key], sent[key], base[key], (at, a, b) => (at.startsWith('g ') && there.has(at) ? there.get(at) : other(at, a, b, there.get(at)))), by: last.by }] : [];
  }
}

/** 실시간 알림을 받아도 되는지(모르는 키·잘못된 값·이미 아는 것보다 오래된 것은 버림). 받으면 정리한 값을 돌려줍니다. */
export function acceptChange(meta, msg) {
  if (!msg || msg.type !== 'settings.changed' || !SETTING_KEYS.includes(msg.key) || typeof msg.updatedAt !== 'string') return null;
  if (meta?.[msg.key] && msg.updatedAt <= meta[msg.key]) return null;
  const checked = cleanSetting(msg.key, msg.value);
  return checked.ok ? { key: msg.key, value: checked.value, updatedAt: msg.updatedAt } : null;
}

/**
 * 실시간 알림을 어떻게 받을지. null 이면 버리고, 아니면 { key, value, updatedAt, merge }.
 *   merge 가 false: 그 값을 적용하고, 올리지 못함 표시가 있었으면 지워요(값이 하나뿐인 설정을 다른 기기에서 나중에 고름).
 *   merge 가 true: 이 기기에만 있는 변경이 있어 덮지 않고, 서버 값을 다시 읽어 맞춰요(planSync).
 * waiting: 이 키에 올리지 못한 변경이 있는지 · at: 그것을 고른 때(모르면 0: 방금 온 알림이 더 새것) · sent: 결과를 모르는 채 보낸 값(뒤늦게 닿은 내 옛 선택이면 합쳐요) · clock: 재 둔 서버 시계(learnClock)
 */
export function takeChange(meta, msg, { waiting = false, at = 0, sent = [], clock = null, now = Date.now(), tick = performance.now() } = {}) {
  const ch = acceptChange(meta, msg);
  if (!ch) return null;
  // 지금 서버 시계: 재 둔 것이 있으면 그것으로(느린 인터넷에서 늦게 온 알림을 방금 고른 것으로 보지 않게), 없으면 저장되자마자 온 것으로 봐요
  const there = Date.parse(ch.updatedAt);
  const heard = { now, serverNow: new Date(clockSteady(clock, now, tick) ? Math.max(there, now + clock.skew) : there).toISOString() };
  const newer = SINGLE.includes(ch.key) && pickedThere(msg, heard) > (at > now ? 0 : at || 0) && !sentByMe(sent, ch.value, msg, heard);
  return { ...ch, merge: waiting && !newer };
}

/** 두 값이 같은지(배열·그룹 목록 모양 그대로 견줌). 합친 값이 잘리지 않았는지 볼 때 씁니다. */
export const sameSetting = (a, b) => JSON.stringify(a) === JSON.stringify(b);

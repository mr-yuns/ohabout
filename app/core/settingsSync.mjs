// 사용자별 서버 설정(core/settings.mjs 의 키)을 기기와 맞추는 순수 규칙. Mac·폰이 같이 씁니다. 시험: test/settingsSync.test.mjs
// 서버가 기준이고 기기의 값은 오프라인 때 쓰는 사본입니다.
//   · 시작·다시 연결할 때: 서버 값을 기기에 적용합니다. 서버에 값이 없는데 기기에 기본값이 아닌 값이 있으면 한 번 올립니다(옮겨 오기).
//   · 서버에 올리지 못한 값(dirty)은 다시 올립니다. 그 값이 바탕으로 한 서버 updatedAt 보다 서버가 새로워졌으면 합쳐서(mergeSetting) 올립니다.
//   · 실시간 알림(settings.changed)은 updatedAt 이 지금 아는 것보다 늦을 때만 받습니다(마지막에 쓴 것이 이김).
import { SETTING_KEYS, botFromReferee, cleanSetting, refereeFromBot } from './settings.mjs';
import { isLocale } from './i18n/locale.mjs';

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
 *   favoritePeople  합집합(서버 순서 먼저, 기기에서만 더한 사람은 뒤에)
 *   chatGroups      그룹 번호별로: 서버에만 있으면 서버 것, 기기에만 있으면 기기 것(뒤에), 둘 다 있으면 이름은 서버 것·대화는 합집합
 *   theme           합칠 수 없는 한 값이라 이 기기에서 마지막으로 고른 값(올리지 못했던 값)이 이깁니다
 *   gameReferee     theme 과 같아요(한 값)
 *   bot             theme 과 같아요(한 값)
 *   language        theme 과 같아요(한 값)
 *   onboarding      단계마다 한 번 마치면 되돌리지 않으므로 어느 쪽이든 마친 것은 마친 것으로(합집합), 시각은 더 늦은 쪽
 */
const SINGLE = ['theme', 'gameReferee', 'bot', 'language'];
export function mergeSetting(key, server, local) {
  const a = cleanSetting(key, server);
  const b = cleanSetting(key, local);
  if (!a.ok) return b.ok ? b.value : SINGLE.includes(key) || key === 'onboarding' ? cleanSetting(key, {}).value : [];
  if (!b.ok) return a.value;
  if (SINGLE.includes(key)) return b.value;
  if (key === 'onboarding') return { ...a.value, profile: a.value.profile || b.value.profile, look: a.value.look || b.value.look, done: a.value.done || b.value.done, at: a.value.at > b.value.at ? a.value.at : b.value.at };
  if (key === 'favoritePeople') return cleanSetting(key, [...a.value, ...b.value]).value;
  const mine = new Map(b.value.map((g) => [g.id, g]));
  const merged = a.value.map((g) => { const m = mine.get(g.id); return m ? { ...g, roomIds: [...new Set([...g.roomIds, ...m.roomIds])] } : g; });
  const known = new Set(a.value.map((g) => g.id));
  return cleanSetting(key, [...merged, ...b.value.filter((g) => !known.has(g.id))]).value;
}

/**
 * @param {{ server?: Record<string, { value: any, updatedAt: string }>, local?: Record<string, any>, dirty?: Record<string, string>|Iterable<string> }} o
 * @returns {{ apply: Record<string, any>, upload: Record<string, any>, meta: Record<string, string>, notices: string[] }}
 *   apply: 기기에 적용할 값 · upload: 서버에 올릴 값 · meta: 알고 있는 서버 updatedAt
 *   notices: 한 번 알려 줄 것. 'botOthersOff' = 옛 게임 심판 허용을 꺼 두어 "다른 사람이 내 봇 부르기"도 꺼진 채로 옮겨 옴
 */
export function planSync({ server = {}, local = {}, dirty = {} } = {}) {
  const wasDirty = dirtyMap(dirty);
  const apply = {};
  const upload = {};
  const meta = {};
  const notices = [];
  for (const key of SETTING_KEYS) {
    // 한 키를 맞추다 문제가 나도 다른 키는 계속 맞춥니다(그 키는 이번에 건너뛰고 다음 연결 때 다시 봄).
    try { planKey(key); } catch { /* 다음에 다시 */ }
  }
  // 옮겨 오기: 서버에 봇 설정이 아직 없는 옛 사용자는 게임 심판 허용(gameReferee.allow)을 이어받아요(서버도 같은 차례로 읽음).
  // 기기에서 바꾼 봇 설정이 있으면(dirty·기본값이 아님) 그 값이 위에서 이미 올라가요.
  if (!server.bot && !('bot' in upload) && server.gameReferee) {
    const checked = cleanSetting('gameReferee', server.gameReferee.value);
    if (checked.ok) {
      const bot = cleanSetting('bot', botFromReferee(checked.value)).value;
      apply.bot = bot;
      upload.bot = bot;
      if (bot.others === 'off') notices.push('botOthersOff');
    }
  }
  return { apply, upload, meta, notices };
  function planKey(key) {
    const remote = server[key];
    if (remote) meta[key] = remote.updatedAt;
    const mine = cleanSetting(key, local[key]);
    if (key in wasDirty && mine.ok) {
      if (!remote || remote.updatedAt === wasDirty[key]) upload[key] = mine.value; // 서버가 그대로면 내 값
      else { const merged = mergeSetting(key, remote.value, mine.value); upload[key] = merged; apply[key] = merged; } // 그 사이 서버가 바뀌었으면 합쳐서
    } else if (remote) {
      const checked = cleanSetting(key, remote.value);
      if (checked.ok) apply[key] = checked.value;
    } else if (mine.ok && !isDefaultSetting(key, mine.value)) upload[key] = mine.value; // 처음 한 번: 기기에 있던 값을 서버로
  }
}

/** 실시간 알림을 받아도 되는지(모르는 키·잘못된 값·이미 아는 것보다 오래된 것은 버림). 받으면 정리한 값을 돌려줍니다. */
export function acceptChange(meta, msg) {
  if (!msg || msg.type !== 'settings.changed' || !SETTING_KEYS.includes(msg.key) || typeof msg.updatedAt !== 'string') return null;
  if (meta?.[msg.key] && msg.updatedAt <= meta[msg.key]) return null;
  const checked = cleanSetting(msg.key, msg.value);
  return checked.ok ? { key: msg.key, value: checked.value, updatedAt: msg.updatedAt } : null;
}

/** 두 값이 같은지(배열·그룹 목록 모양 그대로 견줌). 돌아온 알림이 내가 방금 쓴 값인지 알아볼 때 씁니다. */
export const sameSetting = (a, b) => JSON.stringify(a) === JSON.stringify(b);

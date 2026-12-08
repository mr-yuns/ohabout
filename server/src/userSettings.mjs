// 사용자별 서버 설정(Mac·폰이 함께 쓰는 값)의 키 목록과 값 검사. 서버(server/src/userSettings.mjs 가 이 파일의 같은 사본), Mac, 폰이 같은 규칙으로 맞춥니다.
// 이 파일을 고치면 server/src/userSettings.mjs 도 같이 바꿉니다(app/test/settingsShare.test.mjs 가 두 파일이 같은지 봄).
//   favoritePeople  즐겨찾기한 사람(사용자 번호 목록, 500명까지)
//   chatGroups      즐겨찾는 대화 그룹 [{ id, name, roomIds }] (50개까지, 이름 20자, 그룹마다 대화 500개까지)
//   theme           화면 테마 { mode: 밝기, accent: 강조색, custom?: '#rrggbb' 직접 고른 색 }(docs/design/principles.md 2장). 모르는 값은 기본값으로
//   gameReferee     옛 앱의 "다른 사람이 내 AI를 게임 심판으로 쓰기" { allow(기본 켜짐), hourly(옛 시간당 판정 한도, 더는 쓰지 않음) }.
//                   새 앱은 bot.others 를 쓰고, 서버가 두 키를 함께 맞춰요(옛 앱·옛 폰이 바꾼 값도 이어받음)
//   bot             사람의 봇 설정 { others, platform, chain }(docs/features.md "봇"). others 는 "다른 사람이 내 봇 부르기"의 기본값:
//                   'members'(대화 구성원 모두, 처음 값)·'off'(받지 않음). 대화마다 정한 값(서버 members.bot_others)이 이 값보다 앞서요.
//                   platform 은 봇의 기본 플랫폼('' = 아직 고르지 않음, 'none' = 새 대화에서 봇 쉬기, 그 밖은 플랫폼 id). 고정하지 않은 대화(members.ai_pinned = 0)는
//                   이 값을 따라요(3.5절). 옛 앱은 platform 을 모르고 보내지 않아요: 서버는 빠진 platform 을 지금 값으로 채워요.
//                   chain 은 "봇끼리 서로 부르기"의 기본값(기본 켜짐): 내가 새 채널을 만들 때 그 채널의 처음 값(rooms.bot_chain)이 돼요. 채널마다 채널 정보에서 바꾸고, 이미 있는 채널은 이 값과 상관없어요.
//                   빠진 chain 은 서버가 지금 값으로 채워요.
//   language        앱 언어 'auto'(기기 따름, 처음 값) 또는 등록된 언어 팩 코드('ko'·'en' …, core/i18n/packs.mjs). 모르는 값은 'auto'(core/i18n/locale.mjs). Mac·폰이 각자 이 값으로 실제 언어를 정해요
//   onboarding      처음 설정 진행 { v, profile, look, done, at }(docs/features.md "처음 설정"). 계정 단위라 Mac·폰이 함께 봐요:
//                   profile·look 은 그 단계를 마쳤는지, done 은 처음 설정을 끝냈거나 건너뛰었는지, at 은 마지막으로 바꾼 시각(ISO).
//                   이 기기에서 할 것(에이전트·알림)은 서버가 아니라 기기마다 따로 적어요(core/onboarding.mjs).
import { cleanLanguage } from './i18n/locale.mjs';
import { koT } from './i18n/index.mjs';

export const GROUP_NAME_MAX = 20;
export const GROUP_MAX = 50;
export const GROUP_ROOMS_MAX = 500;
export const FAVORITE_PEOPLE_MAX = 500;
// 저장되는 그룹 거르기 값(설정에 그대로 저장되고 폰·Mac 이 서로 맞춰 봐요)이라 바꾸지 않아요. 화면에는 사전 키(nav.allGroups)로 보는 사람의 언어로 보여요.
export const ALL_GROUP = '전체'; // hangul-ok: 저장된 값(id), 화면 글이 아님
export const SETTING_KEYS = ['favoritePeople', 'chatGroups', 'theme', 'gameReferee', 'bot', 'onboarding', 'language'];
// 상태 키(사람이 고르는 설정이 아니라 Mac 이 알려 주는 상태, 폰이 읽기만 함). Mac 의 설정 맞추기(settingsSync)에는 넣지 않아요.
//   botIsolation  이 Mac 의 안전 실행 상태 표 { at, platforms: [{ id, state, version, at, why }] }(docs/ACP.md "안전 실행")
export const STATUS_KEYS = ['botIsolation'];
export const ISOLATION_STATES = ['ok', 'stale', 'failed', 'unknown', 'missing'];
export const GAME_REFEREE_HOURLY = [60, 120, 300];
export const DEFAULT_GAME_REFEREE = Object.freeze({ allow: true, hourly: 120 });
// "다른 사람이 내 봇 부르기": 대화 구성원 모두(처음 값) · 받지 않음. 한도는 두지 않아요(사용 기록만 남김).
export const BOT_OTHERS = ['members', 'off'];
export const DEFAULT_BOT = Object.freeze({ others: 'members', platform: '', chain: true });
// 플랫폼 id 모양(서버 server.js AI_ID 와 같음): 영문 소문자로 시작, 소문자·숫자·하이픈, 40자까지. 서버는 플랫폼 목록을 따로 두지 않아요.
const PLATFORM_ID = /^[a-z][a-z0-9-]{0,39}$/;
const RESERVED = new Set(['constructor', 'prototype', 'tostring', 'valueof', 'hasownproperty', 'isprototypeof', 'propertyisenumerable', 'tolocalestring', '__proto__', '__definegetter__', '__definesetter__', '__lookupgetter__', '__lookupsetter__']);
/** 봇 기본 플랫폼 값이 맞는지: '' 또는 플랫폼 id('none' 포함) */
export const botPlatformOk = (v) => v === '' || (typeof v === 'string' && PLATFORM_ID.test(v) && !RESERVED.has(v));
// 밝기: 시스템 따르기·밝게·어둡게. 강조색: 정해 둔 9종(파랑이 기본)과 직접 고른 색('custom', 색은 theme.custom).
export const THEME_MODES = ['system', 'light', 'dark'];
export const THEME_ACCENTS = ['blue', 'indigo', 'violet', 'pink', 'red', 'orange', 'green', 'teal', 'mono', 'custom'];
export const DEFAULT_THEME = Object.freeze({ mode: 'system', accent: 'blue' });
export const DEFAULT_LANGUAGE = 'auto';
export const SETTING_BYTES_MAX = 64 * 1024;
export const ONBOARDING_VERSION = 1;

/** 처음 설정 진행 정리: 모르는 모양은 "아직 시작하지 않음"으로, 시각은 ISO 모양만 남깁니다. */
export function cleanOnboarding(value) {
  const v = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const at = typeof v.at === 'string' && v.at.length <= 40 && !Number.isNaN(Date.parse(v.at)) ? v.at : '';
  return { v: ONBOARDING_VERSION, profile: v.profile === true, look: v.look === true, done: v.done === true, at };
}

/** 사용자 번호 목록 정리: 양의 정수만, 중복 없이, 500명까지 */
export function cleanFavoritePeople(list) {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.filter((n) => Number.isInteger(n) && n > 0))].slice(0, FAVORITE_PEOPLE_MAX);
}

/** 대화 그룹 정리: 이름은 공백을 줄이고 20자까지, 같은 번호·'전체'·빈 이름·잘못된 모양은 버립니다. */
export function cleanChatGroups(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const g of list) {
    if (!g || typeof g !== 'object' || typeof g.id !== 'string' || !/^[\w-]{1,40}$/.test(g.id) || seen.has(g.id) || g.id === ALL_GROUP) continue;
    const name = typeof g.name === 'string' ? g.name.replace(/\s+/g, ' ').trim().slice(0, GROUP_NAME_MAX) : '';
    if (!name) continue;
    seen.add(g.id);
    const roomIds = Array.isArray(g.roomIds) ? [...new Set(g.roomIds.filter((n) => Number.isInteger(n) && n > 0))].slice(0, GROUP_ROOMS_MAX) : [];
    out.push({ id: g.id, name, roomIds });
    if (out.length >= GROUP_MAX) break;
  }
  return out;
}

/**
 * 테마 정리: 모르는 밝기·강조색은 기본값으로 바꿉니다(옛 앱이 새 강조색을 받아도 깨지지 않게).
 * 직접 고른 색(custom)은 '#rrggbb' 일 때만 소문자로 남기고, 모양이 틀리면 버립니다. 색이 없는데 accent 가 'custom' 이면 기본(파랑)으로 둡니다.
 */
export function cleanTheme(value) {
  const v = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const custom = typeof v.custom === 'string' && /^#[0-9a-fA-F]{6}$/.test(v.custom) ? v.custom.toLowerCase() : '';
  let accent = THEME_ACCENTS.includes(v.accent) ? v.accent : DEFAULT_THEME.accent;
  if (accent === 'custom' && !custom) accent = DEFAULT_THEME.accent;
  return { mode: THEME_MODES.includes(v.mode) ? v.mode : DEFAULT_THEME.mode, accent, ...(custom ? { custom } : {}) };
}

/** 봇 설정 정리: 모르는 값은 처음 값으로 바꿉니다. */
export function cleanBot(value) {
  const v = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return { others: BOT_OTHERS.includes(v.others) ? v.others : DEFAULT_BOT.others, platform: botPlatformOk(v.platform) ? v.platform : DEFAULT_BOT.platform, chain: v.chain !== false };
}

/** 옛 게임 심판 설정(gameReferee)에서 이어받는 봇 설정: 심판을 꺼 둔 사람은 "다른 사람이 내 봇 부르기"도 꺼요. */
export const botFromReferee = (referee) => ({ others: referee && typeof referee === 'object' && referee.allow === false ? 'off' : 'members' });

/** 봇 설정에 맞춘 옛 게임 심판 설정(옛 앱이 같은 뜻으로 읽게): 시간당 값은 그대로 두고 허용만 맞춥니다. */
export const refereeFromBot = (bot, referee) => ({ ...cleanSetting('gameReferee', referee && typeof referee === 'object' ? referee : {}).value, allow: cleanBot(bot).others !== 'off' });

/**
 * "다른 사람이 내 봇 부르기"의 실제 값. 대화마다 정한 값(room: 'members'·'off', 없으면 null)이 가장 앞서고,
 * 다음은 봇 설정(bot.others), 봇 설정이 아직 없는 옛 사용자는 게임 심판 허용(gameReferee.allow)을 따라요.
 */
export function botOthersOf(room, bot, referee) {
  if (BOT_OTHERS.includes(room)) return room;
  if (bot && typeof bot === 'object' && BOT_OTHERS.includes(bot.others)) return bot.others;
  return botFromReferee(referee).others;
}

/**
 * 서버·화면이 같이 쓰는 한 키의 값 검사.
 * @returns {{ ok: true, value: any } | { ok: false, message: string, key: string }} 맞는 값(정리해서)이거나 거절 까닭(message 는 한국어, key 로 화면이 그림)
 */
// 실패 까닭 조각(Mac 이 올림): 실패한 검사 id, 고정 문장 kind, 오류 상세 글. 폰이 자기 언어로 풀어 써요(app/core/isolationReason.mjs 와 같은 목록).
const REASON_KINDS = ['prepareFailed', 'noAnswerDot', 'dyld', 'toolsNotFollowed', 'toolsUnfinished'];
const REASON_FAIL_IDS = ['canary', 'exec', 'write', 'network', 'allowed', 'leak', 'shell', 'noAnswer'];
function isolationReason(raw, text) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const fail = (Array.isArray(raw.fail) ? raw.fail : []).filter((id) => REASON_FAIL_IDS.includes(id)).slice(0, 8);
  const kind = REASON_KINDS.includes(raw.kind) ? raw.kind : '';
  const detail = text(raw.detail, 300);
  return fail.length || kind || detail ? { fail, kind, detail } : null;
}

/** 안전 실행 상태 표 정리: 플랫폼 id·정해 둔 상태만, 글은 길이를 자름(64줄까지) */
export function cleanIsolation(value) {
  const v = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const text = (x, n) => (typeof x === 'string' ? x.replace(/[\u0000-\u001f]/g, ' ').slice(0, n) : '');
  const seen = new Set();
  const platforms = (Array.isArray(v.platforms) ? v.platforms : []).filter((r) => r && typeof r === 'object' && PLATFORM_ID.test(r.id) && !RESERVED.has(r.id) && !seen.has(r.id) && seen.add(r.id))
    .slice(0, 64).map((r) => {
      const reason = isolationReason(r.reason, text);
      return { id: r.id, state: ISOLATION_STATES.includes(r.state) ? r.state : 'unknown', version: text(r.version, 60), at: text(r.at, 40), why: text(r.why, 300), ...(reason ? { reason } : {}) };
    });
  return { at: text(v.at, 40), platforms };
}

export function cleanSetting(key, value) {
  if (key === 'botIsolation') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, message: koT('errors.bad_setting'), key: 'errors.bad_setting' };
    return { ok: true, value: cleanIsolation(value) };
  }
  if (!SETTING_KEYS.includes(key)) return { ok: false, message: koT('errors.unknown_setting'), key: 'errors.unknown_setting' };
  if (key === 'theme') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, message: koT('errors.bad_setting'), key: 'errors.bad_setting' };
    return { ok: true, value: cleanTheme(value) };
  }
  if (key === 'language') return { ok: true, value: cleanLanguage(value) };
  if (key === 'gameReferee') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, message: koT('errors.bad_setting'), key: 'errors.bad_setting' };
    return { ok: true, value: { allow: value.allow !== false, hourly: GAME_REFEREE_HOURLY.includes(value.hourly) ? value.hourly : DEFAULT_GAME_REFEREE.hourly } };
  }
  if (key === 'bot') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, message: koT('errors.bad_setting'), key: 'errors.bad_setting' };
    return { ok: true, value: cleanBot(value) };
  }
  if (key === 'onboarding') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, message: koT('errors.bad_setting'), key: 'errors.bad_setting' };
    return { ok: true, value: cleanOnboarding(value) };
  }
  if (!Array.isArray(value)) return { ok: false, message: koT('errors.bad_setting'), key: 'errors.bad_setting' };
  const cleaned = key === 'favoritePeople' ? cleanFavoritePeople(value) : cleanChatGroups(value);
  if (JSON.stringify(cleaned).length > SETTING_BYTES_MAX) return { ok: false, message: koT('errors.setting_too_big'), key: 'errors.setting_too_big' };
  return { ok: true, value: cleaned };
}

// 키워드 알림(설정 › 알림): 쉼표나 줄바꿈으로 나눈 낱말, 최대 20개, 한 개 40자(넘는 글자는 자름). 대소문자만 다른 것은 하나로.
export const KEYWORD_MAX = 20;
export const KEYWORD_LEN = 40;
export function keywordList(raw) {
  const parts = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,\n]/) : [];
  const out = [];
  for (const p of parts) {
    const k = typeof p === 'string' ? p.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, KEYWORD_LEN).trim() : '';
    if (k && !out.some((o) => o.toLowerCase() === k.toLowerCase())) out.push(k);
    if (out.length >= KEYWORD_MAX) break;
  }
  return out;
}

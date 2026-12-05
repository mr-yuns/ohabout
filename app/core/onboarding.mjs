// 처음 설정이 필요한가: Mac·폰이 함께 쓰는 판단 규칙(순수 함수). 시험: test/onboarding.test.mjs
//
// 계정 단위 진행은 서버 사용자 설정 onboarding({ v, profile, look, done, at }, core/settings.mjs)에,
// 이 기기에서 할 것(Mac: 에이전트·알림, 폰: 알림)은 기기마다 따로 적어요(Mac setupMac, 폰 setupPhone).
// 그래서 새 Mac·새 폰에서는 프로필·화면은 건너뛰고 그 기기에서 할 것만 물어요.
//
//   'full'    새 계정: 처음 설정 전체(Mac 은 환영부터 준비 끝까지, 폰은 알림 안내 뒤 프로필·화면·알림)
//   'device'  계정은 끝낸 계정이 새 기기에서: Mac 은 에이전트·알림만, 폰은 알림 안내만
//   'resume'  중간에 그만둔 것을 이어 하기(flow 가 이어 할 흐름)
//   null      띄우지 않음
//
// 배포 직후 기존 사용자에게 처음 설정이 잘못 뜨지 않게: 서버에 onboarding 이 아직 없는 계정이라도 이미 쓴 흔적
// (방이 하나라도 있음, 또는 테마·프로필 사진·직함이 저장됨)이 있으면 계정과 이 기기를 조용히 끝낸 것으로 적어요(saveAccount·saveDevice).
import { ONBOARDING_VERSION, cleanOnboarding } from './settings.mjs';

/** 기능 표지: false 로 바꾸면 처음 설정이 어디서도 뜨지 않아요(되돌리기용 한 줄). */
export const ONBOARDING_ENABLED = true;

export const MAC_FLOWS = Object.freeze({
  full: ['welcome', 'profile', 'look', 'agents', 'bot', 'notify', 'done'],
  device: ['agents', 'notify', 'done'],
});
export const PHONE_FLOWS = Object.freeze({
  full: ['push', 'profile', 'look', 'notify'],
  device: ['push'],
});

const stamp = (now) => (now instanceof Date ? now : new Date()).toISOString();

/** 이 Mac 기록(setupMac) 정리: { v, flow, step, quit, agents, notify, done, list: { done: [0~3], closed, folded } } */
export function cleanSetupMac(value) {
  const v = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const flow = v.flow === 'device' ? 'device' : 'full';
  const step = MAC_FLOWS[flow].includes(v.step) ? v.step : '';
  const list = v.list && typeof v.list === 'object' ? v.list : {};
  return {
    v: ONBOARDING_VERSION, flow, step, quit: v.quit === true,
    agents: v.agents === true, notify: v.notify === true, done: v.done === true,
    list: { done: [...new Set((Array.isArray(list.done) ? list.done : []).filter((n) => Number.isInteger(n) && n >= 0 && n < 4))].sort(), closed: list.closed === true, folded: list.folded === true },
  };
}

/** 이 폰 기록(setupPhone) 정리: { v, flow, step, quit, push, done } */
export function cleanSetupPhone(value) {
  const v = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const flow = v.flow === 'device' ? 'device' : 'full';
  const step = PHONE_FLOWS[flow].includes(v.step) ? v.step : '';
  return { v: ONBOARDING_VERSION, flow, step, quit: v.quit === true, push: v.push === true, done: v.done === true };
}

/**
 * 이 계정이 이미 쓰인 흔적이 있는지(키가 없는 기존 계정을 알아보는 기준).
 * @param {{ rooms?: number, theme?: { mode?: string, accent?: string }, photo?: boolean, title?: string }} o
 */
export function accountUsed({ rooms = 0, theme = null, photo = false, title = '' } = {}) {
  const themed = !!theme && typeof theme === 'object' && ((theme.mode ?? 'system') !== 'system' || (theme.accent ?? 'blue') !== 'blue');
  return rooms > 0 || themed || photo === true || (typeof title === 'string' && title.trim() !== '');
}

/**
 * @param {object} o
 * @param {'mac'|'phone'} o.where 어디서 묻는지
 * @param {object|null|undefined} o.account 서버 설정 onboarding(아직 없으면 null·undefined)
 * @param {object|null|undefined} o.device 이 기기 기록(setupMac·setupPhone, 없으면 null)
 * @param {boolean} [o.loaded] 서버 설정을 이번 로그인에 받았는지(받기 전에는 판단하지 않음)
 * @param {boolean} [o.used] 계정이 이미 쓰인 흔적(accountUsed)
 * @param {string|false} [o.busy] 지금 띄우면 안 되는 까닭(별도 창·초대 수락·승인 창·승인 대기 …). 있으면 뒤로 미룸
 * @param {'prompt'|'granted'|'denied'|'unsupported'|string} [o.permission] 폰: 알림 권한 상태. 이미 정해졌으면(묻지 않아도 되면) 폰 알림 안내는 필요 없어요.
 * @param {Date} [o.now]
 * @returns {{ kind: 'full'|'device'|'resume'|null, flow: 'full'|'device'|null, saveAccount: object|null, saveDevice: object|null }}
 */
export function decideSetup({ where = 'mac', account = null, device = null, loaded = true, used = false, busy = false, permission = '', now = null } = {}) {
  const none = { kind: null, flow: null, saveAccount: null, saveDevice: null };
  if (!ONBOARDING_ENABLED || !loaded) return none;
  const phone = where === 'phone';
  const clean = phone ? cleanSetupPhone : cleanSetupMac;
  const dev = device && typeof device === 'object' ? clean(device) : null;
  const known = account && typeof account === 'object' && !Array.isArray(account);
  let acc = known ? cleanOnboarding(account) : null;
  let saveAccount = null;
  let saveDevice = null;
  if (!known && used) {
    // 키가 없는 기존 계정: 계정을 조용히 끝낸 것으로 적어 둡니다. 이 Mac 도 이미 쓰던 곳이라 함께 끝낸 것으로 적고 아무것도 띄우지 않아요.
    // 폰은 알림 권한을 아직 묻지 않았을 때(폰을 새로 깐 경우)만 알림 안내를 물어요.
    saveAccount = { ...cleanOnboarding({ profile: true, look: true, done: true }), at: stamp(now) };
    acc = cleanOnboarding(saveAccount);
    if (!phone) return { ...none, saveAccount, saveDevice: dev?.done ? null : { ...cleanSetupMac({ done: true, list: { closed: true } }) } };
  }
  if (!acc) acc = cleanOnboarding({});
  const flow = acc.done ? 'device' : 'full';
  if (dev?.done) return none;
  // 폰: 알림 권한이 이미 정해졌으면(허용·거절·지원 안 함) 이 폰에서 묻을 것이 없어요. 계정이 끝났으면 조용히 끝낸 것으로 적어요.
  if (phone && acc.done && permission && permission !== 'prompt') return { ...none, saveAccount, saveDevice: { ...cleanSetupPhone({ done: true, push: permission === 'granted' }), done: true } };
  // 폰: 알림 권한을 아직 모르면(로그인 직후 확인 전) 기다려요.
  if (phone && !permission) return { ...none, saveAccount };
  if (busy) return { ...none, saveAccount };
  // 중간에 그만둔 것은 이어 하기(그 흐름 그대로). 계정이 그 사이 끝났으면(다른 기기에서) 이 기기 할 것만 이어요.
  if (dev?.quit) return { kind: 'resume', flow: acc.done && dev.flow === 'full' ? 'device' : dev.flow, saveAccount, saveDevice: null };
  return { kind: flow, flow, saveAccount, saveDevice };
}

/** 이어 하기 카드에 보일 진행: { total, done, next } — total 은 환영·준비 끝을 뺀 단계 수, done 은 마친 단계 수, next 는 다음 단계 이름 */
export function resumeProgress(flow, step, steps = MAC_FLOWS) {
  const list = steps[flow] || steps.full;
  const pills = list.filter((k) => k !== 'welcome' && k !== 'done');
  const at = Math.max(0, pills.indexOf(step));
  return { total: pills.length, done: at, next: pills[at] || '' };
}

/** 단계를 마치거나 그만둘 때 이 기기 기록에 적을 값(Mac) */
export function macAfter(record, patch) { return { ...cleanSetupMac({ ...record, ...patch }) }; }
/** 계정 기록에 적을 값 */
export function accountAfter(record, patch, now = null) { return { ...cleanOnboarding({ ...(record || {}), ...patch }), at: stamp(now) }; }

import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';
// 예약 작업: 홈의 내 대화(홈 세션) 하나에 하나, 정한 반복·시각마다 같은 요청을 그 대화의 내 AI 에게 보냅니다(Claude 앱의 예약 작업과 같은 생각).
// 설정은 홈 세션 정보(soloStore.mjs 의 routine 칸)에 두어, 계정·서버마다 따로 두고 세션 삭제·"이 Mac에 남은 내 자료 지우기"에서 함께 지워집니다.
// 여기에는 순수 함수만 둡니다(시각 계산·설정 확인·화면에 넘길 모양). 실행은 메인(main.mjs runRoutine)이 홈 세션의 보내기 길로 합니다.
// Electron 을 쓰지 않습니다(시험: test/soloRoutine.test.mjs).

export const ROUTINE_TEXT_MAX = 4000;
export const REPEATS = ['daily', 'weekdays', 'weekly'];
const TIME = /^([01]\d|2[0-3]):(00|30)$/; // 30분 단위
const DAY_OK = { daily: () => true, weekdays: (d) => d >= 1 && d <= 5, weekly: (d, r) => d === r.day };
const SEARCH_DAYS = 8; // 매주도 8일 안에 한 번은 있습니다.

// 그 날(날짜만 씀)의 정한 시각(밀리초). 이 Mac 의 시간대를 따릅니다.
function slotOf(year, month, date, time) {
  const [h, m] = time.split(':').map(Number);
  return new Date(year, month, date, h, m, 0, 0).getTime();
}

function slots(r, from, step) {
  const base = new Date(from);
  const out = [];
  for (let i = 0; i <= SEARCH_DAYS; i++) {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i * step);
    if (DAY_OK[r.repeat]?.(d.getDay(), r)) out.push(slotOf(d.getFullYear(), d.getMonth(), d.getDate(), r.time));
  }
  return out;
}

/** after 보다 뒤의 첫 실행 시각(밀리초). 맞지 않는 설정이면 null. */
export function nextSlot(r, after) {
  return slots(r, after, 1).find((t) => t > after) ?? null;
}

/** now 이하의 가장 최근 실행 시각(밀리초). 없으면 null. */
export function lastSlot(r, now) {
  return slots(r, now, -1).find((t) => t <= now) ?? null;
}

/**
 * 지금 돌 차례인 회차(밀리초) 또는 null. 켜 둔(since) 뒤로, 마지막으로 돈 회차(last.slot) 뒤로 지난 회차가 있으면
 * 가장 최근 회차 하나만 돌려줍니다. 앱이 꺼져 있거나 잠자기로 여러 회차를 놓쳐도 한 번만 따라잡습니다.
 */
export function dueSlot(r, now) {
  if (!r?.on) return null;
  const s = lastSlot(r, now);
  return s != null && s > Math.max(r.since || 0, r.last?.slot || 0) ? s : null;
}

/** 다음에 깨어날 시각(밀리초): 돌 차례가 지났으면 그 회차, 아니면 다음 회차. 꺼 두었으면 null. */
export function routineWake(r, now) {
  if (!r?.on) return null;
  return dueSlot(r, now) ?? nextSlot(r, now);
}

/**
 * 화면이 넘긴 설정을 확인해 다시 만듭니다(그 밖의 칸은 버림). 맞지 않으면 오류.
 * since: 저장한 때. 그 전의 회차는 따라잡지 않습니다(9시 10분에 9시 예약을 만들어도 바로 돌지 않음, 꺼 둔 동안의 회차도 돌지 않음).
 * 마지막 실행 결과(last)는 이어 둡니다.
 */
export function cleanRoutine(raw, prev = null, now = Date.now()) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw localError(t('main.soloRoutine.scheduledRunSettingsArent'));
  if (!REPEATS.includes(raw.repeat)) throw localError(t('main.soloRoutine.chooseHowOftenRepeat'));
  if (raw.repeat === 'weekly' && !(Number.isInteger(raw.day) && raw.day >= 0 && raw.day <= 6)) throw localError(t('main.soloRoutine.chooseDaysWeek'));
  if (typeof raw.time !== 'string' || !TIME.test(raw.time)) throw localError(t('main.soloRoutine.chooseTime30Minute'));
  const text = typeof raw.text === 'string' ? raw.text.trim() : '';
  if (!text) throw localError(t('main.soloRoutine.enterRequestSendAgent'));
  if (text.length > ROUTINE_TEXT_MAX) throw localError(t('main.soloRoutine.requestCharacters', { max: ROUTINE_TEXT_MAX.toLocaleString('ko-KR') }));
  return {
    repeat: raw.repeat, ...(raw.repeat === 'weekly' ? { day: raw.day } : {}), time: raw.time, text, on: raw.on !== false, since: now,
    ...(prev?.last ? { last: prev.last } : {}),
  };
}

/**
 * 화면에 넘길 모양. next: 다음 실행 시각(꺼 두었으면 null). last: 마지막 실행 { at, result: 'ok'|'skipped'|'failed'|'running', why }.
 * running: 지금 이 대화의 예약 작업이 도는 중인지. 돌다가 앱이 꺼진 회차('running' 으로 남음)는 실패로 보입니다.
 */
export function routineView(r, now = Date.now(), running = false) {
  if (!r) return null;
  const last = r.last
    ? (r.last.result === 'running' && !running ? { at: r.last.at, result: 'failed', why: t('main.soloRoutine.appClosedAccountChanged') } : { at: r.last.at, result: r.last.result, why: r.last.why || '' })
    : null;
  return { repeat: r.repeat, ...(r.repeat === 'weekly' ? { day: r.day } : {}), time: r.time, text: r.text, on: !!r.on, next: r.on ? nextSlot(r, now) : null, last };
}

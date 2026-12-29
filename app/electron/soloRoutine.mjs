import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';
// 예약 작업: 홈의 내 대화(홈 세션) 하나에 하나, 정한 반복·시각마다 같은 요청을 그 대화의 내 AI 에게 보냅니다(Claude 앱의 예약 작업과 같은 생각).
// 설정은 홈 세션 정보(soloStore.mjs 의 routine 칸)에 두어, 계정·서버마다 따로 두고 세션 삭제·"이 Mac에 남은 내 자료 지우기"에서 함께 지워집니다.
// 여기에는 순수 함수만 둡니다(시각 계산·설정 확인·화면에 넘길 모양). 실행은 메인(main.mjs runRoutine)이 홈 세션의 보내기 길로 합니다.
// Electron 을 쓰지 않습니다(시험: test/soloRoutine.test.mjs).

export const ROUTINE_TEXT_MAX = 4000;
export const REPEATS = ['daily', 'weekdays', 'weekly', 'days'];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY_OK = { daily: () => true, weekdays: (d) => d >= 1 && d <= 5, weekly: (d, r) => d === r.day, days: (d, r) => (r.days || []).includes(d) };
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
  if (raw.repeat === 'days' && !(Array.isArray(raw.days) && raw.days.length && raw.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6))) throw localError(t('main.soloRoutine.chooseDaysWeek'));
  if (raw.repeat === 'weekly' && !(Number.isInteger(raw.day) && raw.day >= 0 && raw.day <= 6)) throw localError(t('main.soloRoutine.chooseDaysWeek'));
  if (typeof raw.time !== 'string' || !TIME.test(raw.time)) throw localError(t('main.soloRoutine.chooseTime'));
  const text = typeof raw.text === 'string' ? raw.text.trim() : '';
  if (!text) throw localError(t('main.soloRoutine.enterRequestSendAgent'));
  if (text.length > ROUTINE_TEXT_MAX) throw localError(t('main.soloRoutine.requestCharacters', { max: ROUTINE_TEXT_MAX.toLocaleString('ko-KR') }));
  return {
    repeat: raw.repeat, ...(raw.repeat === 'weekly' ? { day: raw.day } : raw.repeat === 'days' ? { days: [...new Set(raw.days)].sort() } : {}), time: raw.time, text, on: raw.on !== false, since: now,
    ...(prev?.last ? { last: prev.last } : {}),
  };
}

/**
 * 이번 회차의 결과(보낸 요청에 붙은 기록 줄로 가림): 내가 멈춘 것은 '멈춤', 한도에 걸린 것은 '기다림', 앱을 끄느라 멈춘 것과 그 밖의 오류는 '실패'.
 * mine: 이번 요청의 줄(없으면 보내기 전에 취소됨) · error: 그 요청에 붙은 오류 줄 → [결과, 까닭]
 */
export function runResult(mine, error) {
  if (!mine) return ['skipped', t('main.app.canceledBeforeRequestSent')];
  if (!error) return ['ok', ''];
  if (error.quit) return ['failed', t('main.soloRoutine.appClosedAccountChanged')];
  return error.stopped ? ['stopped', ''] : error.limit ? ['waiting', ''] : ['failed', error.text || ''];
}

/**
 * 지난 회차의 결과 하나. 작업 목록·홈·작업 정보·폰이 모두 이 판정을 씁니다(자리마다 다르게 보이지 않게).
 * m: 저장한 세션 정보 · running: 지금 그 되풀이가 도는 중인지. 돌다가 앱이 꺼진 회차('running' 으로 남음)는 실패입니다.
 * over: 그 뒤에 이 작업에서 새 차례가 시작됨(직접 다시 시킴·한도가 풀려 이어 감). 지난 회차의 실패를 더 알리지 않습니다.
 */
export function routineLast(m, running = false) {
  const last = m?.routine?.last;
  if (!last) return null;
  const cut = last.result === 'running' && !running;
  const over = !cut && last.result !== 'running' && (last.over === true || m.at > last.at); // m.at: over 를 적지 않던 때의 기록
  // 잘 끝나지 못한 회차 뒤에 다시 시킨 것도 실패: 목록·홈이 "실패"이니 작업 정보도 그때의 실패로(앞 회차의 까닭은 옮기지 않아요)
  if (over && m.failed && last.result !== 'ok') return { at: Math.max(m.at || 0, last.at || 0), result: 'failed', why: '' };
  return { at: last.at, result: cut ? 'failed' : last.result, why: cut ? t('main.soloRoutine.appClosedAccountChanged') : last.why || '', ...(over ? { over: true } : {}) };
}

/**
 * 이번 회차의 결과를 알릴지. 같은 예약이 되풀이 실패해도 첫 회차만 알리고, 잘 끝나거나 다시 시키거나 예약을 고치면 다음 실패를 다시 알려요. 건너뛰다 실패하면 한 번 더 알려요.
 * m: 회차를 시작하기 전의 세션 정보 → (result) => { tell, told }. told 는 last 에 적어 둘 '마지막으로 알린 결과'
 */
export function routineTell(m) {
  const last = m?.routine?.last;
  const was = !last || routineLast(m)?.over || m.routine.since > last.at ? '' : last.told || '';
  return (result) => {
    if (result === 'running') return { tell: false, told: was };
    if (result !== 'failed' && result !== 'skipped') return { tell: false, told: '' };
    const tell = result === 'failed' ? was !== 'failed' : !was;
    return { tell, told: tell ? result : was };
  };
}

/** 지난 회차가 실패로 끝나 아직 다시 시키지 않았는지(목록·홈의 '실패') */
export const routineFailed = (m, running = false) => { const last = routineLast(m, running); return last?.result === 'failed' && !last.over; };

/** 새 차례가 시작됨: 끝난 회차에 표시만 남긴 되풀이(고칠 것이 없으면 null) */
export const routineOver = (r) => (r?.last && r.last.result !== 'running' && r.last.result !== 'ok' && !r.last.over ? { ...r, last: { ...r.last, over: true } } : null);

/** 앱을 다시 켬: 돌다가 끊긴 회차를 실패로 굳힌 되풀이(고칠 것이 없으면 null). 이래야 그 뒤에 다시 시켜 끝난 것과 가려집니다. at: 그 작업을 마지막으로 쓴 때 */
export const routineCut = (r, at = 0) => (r?.last?.result === 'running' ? { ...r, last: { ...r.last, at: Math.max(r.last.at || 0, at || 0), result: 'failed', why: t('main.soloRoutine.appClosedAccountChanged') } } : null);

/**
 * 화면에 넘길 모양. next: 다음 실행 시각(꺼 두었으면 null). last: 지난 회차(routineLast).
 * m: 저장한 세션 정보 · running: 지금 이 대화의 예약 작업이 도는 중인지.
 */
export function routineView(m, now = Date.now(), running = false) {
  const r = m?.routine;
  if (!r) return null;
  const last = routineLast(m, running);
  return { repeat: r.repeat, ...(r.repeat === 'weekly' ? { day: r.day } : r.repeat === 'days' ? { days: r.days } : {}), time: r.time, text: r.text, on: !!r.on, next: r.on ? nextSlot(r, now) : null, last };
}

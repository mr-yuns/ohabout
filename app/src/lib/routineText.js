// 되풀이(예약 작업) 한 줄의 글. Mac 작업 정보(dialogs/RoutineDialog.jsx RoutineRow)와 폰 작업 정보(mobile/src/ui/AiParts.jsx)가 같이 써요.
// 결과 판정은 메인의 routineLast 하나(electron/soloRoutine.mjs)이고, 여기서는 그 결과를 글로만 옮겨요. 시험: test/routineText.test.mjs
import { whenText } from './format.js';
import { clockOf, dayOf, daysText } from './when.js';
import { t } from '../../core/i18n/index.mjs';

/** "평일 오전 9:00", "매주 월요일 오전 9:00", "매주 월·수·금 오전 9:00" */
export const routineLabel = (r) => `${r.repeat === 'daily' ? t('session.routine.daily') : r.repeat === 'weekdays' ? t('session.routine.weekdays') : r.repeat === 'days' ? t('session.routine.daysOn', { days: daysText(r.days) }) : t('session.routine.weeklyOn', { day: t(`time.weekday.${r.day}`) })} ${clockOf(r.time)}`;

/** 언제 도는지와 다음 실행을 한 줄로: "평일 오전 9:00 · 다음은 내일"(시각은 앞에 있으니 날만). 꺼 두었으면 언제만 */
export const routineLine = (r, now) => (r.on && r.next ? t('session.routine.line', { when: routineLabel(r), day: dayOf(r.next, now) }) : routineLabel(r));

const ENDS = ['failed', 'skipped', 'stopped', 'waiting'];
/** 지난 회차가 잘 끝나지 않았으면 { text, bad }(까닭까지 글로), 아니면 null. 그 뒤에 다시 시킨 작업(over)은 알리지 않아요 */
export function routineEnd(r, now) {
  const last = r?.last;
  if (!last || last.over || !ENDS.includes(last.result)) return null;
  const head = t(`session.routine.${last.result}At`, { when: whenText(last.at, now) });
  return { text: last.why ? `${head} · ${last.why}` : head, bad: last.result === 'failed' };
}

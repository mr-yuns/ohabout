import { t as tNow } from '../../core/i18n/index.mjs';
// 다시 알림: 고르는 시각과 보여 주는 말(화면이 씁니다). 저장과 알림은 메인(electron/reminders.mjs)이 합니다.

const pad = (n) => String(n).padStart(2, '0');
const at9 = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 9, 0, 0);

/** 고를 수 있는 시각. value 는 화면 안에서만 쓰는 이름입니다. */
export function remindChoices(now = new Date()) {
  const tomorrow = at9(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  const toMonday = ((8 - now.getDay()) % 7) || 7; // 오늘이 월요일이어도 다음 주 월요일
  const monday = at9(new Date(now.getFullYear(), now.getMonth(), now.getDate() + toMonday));
  return [
    { value: '20m', get label() { return tNow('misc.remind.in20m'); }, at: new Date(now.getTime() + 20 * 60e3) },
    { value: '1h', get label() { return tNow('misc.remind.in1h'); }, at: new Date(now.getTime() + 3600e3) },
    { value: '3h', get label() { return tNow('misc.remind.in3h'); }, at: new Date(now.getTime() + 3 * 3600e3) },
    { value: 'tomorrow', get label() { return tNow('misc.remind.tomorrow'); }, at: tomorrow },
    { value: 'monday', get label() { return tNow('misc.remind.monday'); }, at: monday },
  ];
}

/** <input type="datetime-local"> 의 값(이 Mac 의 시간대) → ISO 시각. 잘못됐거나 지난 시각이면 null. */
export function remindFromInput(value, now = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(String(value || ''));
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  if (Number.isNaN(d.getTime()) || d.getMonth() !== Number(m[2]) - 1 || d.getTime() <= now.getTime()) return null;
  return d.toISOString();
}

/** datetime-local 입력칸의 최솟값·기본값으로 쓰는 값 */
export const inputValue = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** "오늘 오후 3:00", "내일 오전 9:00", "11월 30일 오전 9:00" */
export function remindWhen(at, now = new Date()) {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(d) - day(now)) / 864e5);
  return tNow('misc.remind.when', {
    day: diff === 0 ? 'today' : diff === 1 ? 'tomorrow' : 'date', year: d.getFullYear() === now.getFullYear() ? 0 : d.getFullYear(),
    month: d.getMonth() + 1, date: d.getDate(), hour: d.getHours(), minute: pad(d.getMinutes()), at: d.getTime(),
  });
}

/** 이 글에 건 다시 알림(없으면 null). 글 하나에는 하나만 걸리므로 방·글 번호로 찾습니다. */
export function reminderOf(refs, roomId, message) {
  return (refs || []).find((r) => r.roomId === roomId && r.messageId === message?.id) || null;
}

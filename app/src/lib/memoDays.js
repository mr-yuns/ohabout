// 달력과 메모장(components/DayBook.jsx, Mac 홈·폰 내 메모가 함께 씀)의 날짜 셈: 날짜를 정한 메모(day)는 달력의 그날에, 정하지 않은 메모는 목록에만 있어요.
// 날은 'YYYY-MM-DD' 글자라 다른 시간대로 옮겨도 그날 그대로예요. 시험: test/memoDays.test.mjs
import { getLocale, t } from '../../core/i18n/index.mjs';
import { handFormatted, intlLocale } from './format.js';

const two = (n) => String(n).padStart(2, '0');
export const dayKey = (d = new Date()) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
export const dayDate = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (key, n) => { const d = dayDate(key); d.setDate(d.getDate() + n); return dayKey(d); };
/** 달을 옮겨요. 그 달에 없는 날이면 마지막 날로(1월 31일 → 2월 28일) */
export const addMonths = (key, n) => { const d = dayDate(key); const last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0); return dayKey(new Date(last.getFullYear(), last.getMonth(), Math.min(d.getDate(), last.getDate()))); };
/** 연도와 월 고르기의 칸들: 달 1~12, 또는 그 해가 든 열두 해 */
export const calPick = ({ of, year }) => Array.from({ length: 12 }, (_, i) => (of === 'month' ? i + 1 : year - (year % 12) + i));
const YEARS = [1000, 9999]; // 메모의 날은 네 자리 연도(core/memos.mjs)
/** 고르기를 한 쪽 넘김: 달을 고를 때는 한 해, 해를 고를 때는 열두 해 */
export const calPage = (pages, n) => ({ ...pages, year: Math.min(YEARS[1], Math.max(YEARS[0], pages.year + n * (pages.of === 'month' ? 1 : 12))) });
export const sameMonth = (a, b) => a.slice(0, 7) === b.slice(0, 7);

/** 글쇠가 옮겨 갈 날(달력에서 쓰지 않는 글쇠면 ''): 화살표는 하루·한 주, Home·End 는 그 주의 처음과 끝, PageUp·PageDown 은 한 달 */
export function dayByKey(key, day) {
  const week = dayDate(day).getDay();
  switch (key) {
    case 'ArrowLeft': return addDays(day, -1);
    case 'ArrowRight': return addDays(day, 1);
    case 'ArrowUp': return addDays(day, -7);
    case 'ArrowDown': return addDays(day, 7);
    case 'Home': return addDays(day, -week);
    case 'End': return addDays(day, 6 - week);
    case 'PageUp': return addMonths(day, -1);
    case 'PageDown': return addMonths(day, 1);
    default: return '';
  }
}

/** 그 달의 여섯 주(일요일부터): [[{ key, d, out }]]. 달마다 높이가 달라지지 않게 늘 여섯 줄이에요 */
export function monthWeeks(key) {
  const first = dayDate(`${key.slice(0, 7)}-01`);
  const from = addDays(dayKey(first), -first.getDay());
  return Array.from({ length: 6 }, (_, w) => Array.from({ length: 7 }, (_, i) => { const k = addDays(from, w * 7 + i); return { key: k, d: Number(k.slice(8)), out: !sameMonth(k, key) }; }));
}

const text = (a, b) => (a < b ? -1 : a > b ? 1 : 0); // 때와 날은 모양이 같은 글자라 그대로 견줘요(메모 1,000개도 가볍게)
/** 날 → 그날의 메모들. 먼저 쓴 것부터: 메모장은 위에서 아래로 이어 써요 */
export function memosByDay(list) {
  const days = new Map();
  for (const m of list || []) if (m.day) { const rows = days.get(m.day); if (rows) rows.push(m); else days.set(m.day, [m]); }
  for (const rows of days.values()) rows.sort((a, b) => text(String(a.createdAt), String(b.createdAt)) || text(String(a.id), String(b.id)));
  return days;
}
/** 메모 목록의 차례: 고정한 것 먼저, 새것부터(날짜가 없으면 만든 날로) */
export const memoList = (list) => (list || [])
  .map((m) => ({ m, at: m.day || dayKey(new Date(m.createdAt)), made: String(m.createdAt) }))
  .sort((a, b) => Number(!!b.m.pinned) - Number(!!a.m.pinned) || text(b.at, a.at) || text(b.made, a.made))
  .map((x) => x.m);

const HEAD = 400; // 제목과 이어지는 글로 보이는 만큼만 봐요(만 자짜리 메모도 가볍게)
/** 메모의 [첫 줄, 이어지는 글] */
export const memoLines = (body) => { const [head = '', ...rest] = String(body || '').trimStart().slice(0, HEAD).split('\n').map((s) => s.trim()).filter(Boolean); return [head, rest.join(' ')]; };

const formats = new Map();
// 시간대를 옮겨도 날이 밀리지 않게 날은 늘 UTC 로 만들어 UTC 로 그려요
const utc = (key) => new Date(`${key}T00:00:00Z`);
const format = (options, locale = intlLocale()) => { const k = `${locale} ${JSON.stringify(options)}`; if (!formats.has(k)) formats.set(k, new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' })); return formats.get(k); };
export const monthName = (key, month = 'long') => format({ month }).format(utc(key));
export const weekNames = () => Array.from({ length: 7 }, (_, i) => format({ weekday: getLocale() === 'ko' ? 'narrow' : 'short' }).format(utc(`2023-01-0${1 + i}`)));
/** "12월 30일 수요일"(올해가 아니면 해도) */
export function dayTitle(key, now = new Date()) {
  const d = dayDate(key);
  const other = d.getFullYear() !== now.getFullYear();
  if (handFormatted()) return `${other ? `${t('time.year', { y: d.getFullYear() })} ` : ''}${t('time.monthDay', { m: d.getMonth() + 1, d: d.getDate() })} ${t(`time.weekday.${d.getDay()}`)}`;
  return format({ weekday: 'long', month: 'long', day: 'numeric', ...(other ? { year: 'numeric' } : {}) }).format(utc(key));
}
/** 목록 줄의 짧은 날짜 */
export function dayShort(key, today = dayKey()) {
  if (key === today) return t('home.cal.today');
  if (key === addDays(today, -1)) return t('common.yesterday');
  if (key === addDays(today, 1)) return t('common.tomorrow');
  return format({ month: 'short', day: 'numeric', ...(key.slice(0, 4) !== today.slice(0, 4) ? { year: 'numeric' } : {}) }).format(utc(key));
}

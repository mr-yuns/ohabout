// 날짜와 시각을 따로 고르는 칸(components/WhenFields.jsx)의 계산. 값은 'YYYY-MM-DDTHH:mm'(이 Mac 의 시간대, lib/reminders.js remindFromInput 이 읽음).
// 브라우저의 datetime-local 은 다섯 군데를 채워야 하고 앱 언어가 아니라 기기 언어로 나와요(DM-55, MA3a-21).
import { clock, intlLocale } from './format.js';
import { inputValue } from './reminders.js';
import { timeOptions } from './timeOptions.js';
import { t } from '../../core/i18n/index.mjs';

export const DAYS_SHOWN = 7;
const dayAt = (now, n) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n);
const dayValue = (d) => inputValue(d).slice(0, 10);

/** 처음 값: 내일 오전 9:00 */
export const tomorrowNine = (now = new Date()) => `${dayValue(dayAt(now, 1))}T09:00`;

/** 날짜 이름: '12월 24일 (목)', 올해가 아니면 '2027년 1월 20일 (수)' */
export function dayLabel(day, now = new Date()) {
  const [y, m, d] = String(day || '').split('-').map(Number);
  if (!y || !m || !d) return '';
  return new Intl.DateTimeFormat(intlLocale(), { ...(y === now.getFullYear() ? {} : { year: 'numeric' }), month: 'short', day: 'numeric', weekday: 'short' }).format(new Date(y, m - 1, d));
}

/** 오늘부터 한 주: [{ value: 'YYYY-MM-DD', label: '내일 · 12월 24일 (목)' }]. 오늘 남은 시각이 없으면 오늘은 빼요. 그 뒤는 [다른 날짜]의 달력에서 골라요. */
export function dayChoices(now = new Date()) {
  return Array.from({ length: DAYS_SHOWN }, (_, n) => {
    const d = dayAt(now, n);
    const near = n === 0 ? t('misc.when.today') : n === 1 ? t('misc.when.tomorrow') : '';
    return { value: dayValue(d), label: [near, dayLabel(dayValue(d), now)].filter(Boolean).join(' · ') };
  }).filter((x) => timeChoices(x.value, '', now).length);
}

/** 달력 한 달(일요일부터 6줄): month 는 'YYYY-MM'. off = 지난 날(오늘 남은 시각이 없으면 오늘도), out = 앞뒤 달의 날 */
export function monthGrid(month, now = new Date()) {
  const [y, m] = month.split('-').map(Number);
  const start = new Date(y, m - 1, 1 - new Date(y, m - 1, 1).getDay());
  const least = dayChoices(now)[0].value;
  const name = new Intl.DateTimeFormat(intlLocale(), { weekday: 'narrow' });
  const cells = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i), value = dayValue(d);
    return { value, n: d.getDate(), off: value < least, out: d.getMonth() !== m - 1 };
  });
  return {
    title: new Intl.DateTimeFormat(intlLocale(), { year: 'numeric', month: 'long' }).format(new Date(y, m - 1, 1)),
    week: Array.from({ length: 7 }, (_, i) => name.format(new Date(2026, 1, 1 + i))), // 2026-02-01 은 일요일
    cells: cells.slice(35).every((c) => c.out) ? cells.slice(0, 35) : cells,
    back: month > least.slice(0, 7),
  };
}
/** 'YYYY-MM' 에서 n 달 뒤(앞) */
export const monthPlus = (month, n) => { const [y, m] = month.split('-').map(Number); return dayValue(new Date(y, m - 1 + n, 1)).slice(0, 7); };
/** 'YYYY-MM-DD' 에서 n 날 뒤(앞) */
export const dayPlus = (day, n) => { const [y, m, d] = day.split('-').map(Number); return dayValue(new Date(y, m - 1, d + n)); };

/** 그날 고를 수 있는 시각(30분 단위, 오늘이면 지금보다 뒤만): [{ value: '09:00', label: '오전 9:00' }] */
export function timeChoices(day, value, now = new Date()) {
  const from = inputValue(now);
  return (value ? timeOptions(value) : timeOptions('09:00')).filter((x) => `${day}T${x}` > from)
    .map((x) => { const [h, m] = x.split(':').map(Number); return { value: x, label: clock(new Date(2000, 0, 1, h, m)) }; });
}

/** 날짜를 바꾸면 시각은 그대로. 그날 이미 지난 시각이면 그날 남은 첫 시각으로 */
export function withDay(value, day, now = new Date()) {
  const time = String(value || '').slice(11) || '09:00';
  const list = timeChoices(day, time, now);
  return `${day}T${list.some((x) => x.value === time) || !list.length ? time : list[0].value}`;
}

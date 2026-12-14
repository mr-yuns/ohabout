// 서비스 봇 예약 트리거의 시각 계산(서비스 봇 설계안 4절 "예약", 9절 PR 2): 쉬운 반복(매시간·매일·평일·매주)·cron(5칸)·RRULE(아래 범위) + IANA 시간대.
// 방 서버(server/src/serviceBotSchedule.mjs, 글자 하나까지 같은 사본)가 다음 실행 시각(next_at)을 정하고, Mac·폰 화면이 같은 함수로 "다음 실행"을 보여요.
// 순수 함수만 두고(가져오는 것은 한국어 오류 글을 만드는 i18n 코어 koT 뿐), 시간대는 Intl.DateTimeFormat 으로 계산해요(Node·Electron·폰 웹 화면에서 같음. app/test/serviceBotSchedule.test.mjs 가 견줘요).
//
// 저장 모양(cleanSchedule 이 만듦): { cron: '분 시 일 월 요일', tz } 또는 { rrule: 'FREQ=…', tz, start: 'YYYY-MM-DDTHH:MM' }(start 는 그 시간대의 첫 시각)
// 받는 모양: { every: 'hour', minute } · { every: 'day'|'weekdays', time: 'HH:MM' } · { every: 'week', day: 0~6(일~토), time } · { cron, tz } · { rrule, tz, start? }
//   cron: 숫자·이름(JAN~DEC, SUN~SAT)·*·범위·목록·/간격, @hourly·@daily·@weekly·@monthly·@yearly. 일과 요일을 둘 다 정하면 둘 중 하나만 맞아도 돌아요(보통 cron 과 같음).
//   RRULE: FREQ(HOURLY·DAILY·WEEKLY·MONTHLY·YEARLY)·INTERVAL·BYMONTH·BYMONTHDAY(음수는 끝에서)·BYDAY(MONTHLY·YEARLY 는 1MO·-1FR 처럼 순번)·BYHOUR·BYMINUTE·COUNT·UNTIL·WKST=MO.
//          빠진 BY 값은 start 의 값을 따라요(RFC 5545). 앞에 "DTSTART;TZID=<시간대>:YYYYMMDDTHHMMSS" 줄을 붙여도 돼요.
// 여름시간: 건너뛴 시각(예: 02:30)은 한 시간 뒤(03:30)에, 두 번 오는 시각(예: 01:30)은 처음 한 번만 돌아요.
// 너무 잦은 예약은 받지 않아요: 이어지는 두 실행 사이가 SCHEDULE_MIN_GAP_MS(5분)보다 짧으면 거절해요.

import { koT } from './i18n/index.mjs';

export const SCHEDULE_MIN_GAP_MS = 5 * 60e3;
export const SCHEDULE_TEXT_MAX = 300;
const DAY_MS = 86400e3;
const SEARCH_DAYS = 366 * 8 + 2; // 2월 29일처럼 드문 날도 찾게(8년)
const COUNT_MAX = 1000;

// 검증 오류: message 는 늘 한국어 그대로(옛 호출·로그·서버 복사본이 읽음)이고, key·params 를 함께 실어 화면·서버가 보는 사람의 언어로 풀어요(사전 errors.sched_*).
export class ScheduleError extends Error {
  constructor(code, key, params) {
    super(koT(key, params));
    this.code = code;
    this.key = key;
    if (params) this.params = params;
  }
}
const bad = (key, params) => new ScheduleError('bad_schedule', key, params);

// ---------- 시간대

const formats = new Map();
function format(tz) {
  let f = formats.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    formats.set(tz, f);
  }
  return f;
}
/** 쓸 수 있는 IANA 시간대 이름인지(예: Asia/Seoul, UTC). */
export function isTimeZone(tz) {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
  try {
    format(tz);
    return true;
  } catch {
    return false;
  }
}
/** 그 순간(ms)의 그 시간대 달력 값 { y, mo(1~12), d, h, mi, s } */
export function localParts(ms, tz) {
  const out = {};
  for (const p of format(tz).formatToParts(new Date(ms))) if (p.type !== 'literal') out[p.type] = Number(p.value);
  return { y: out.year, mo: out.month, d: out.day, h: out.hour === 24 ? 0 : out.hour, mi: out.minute, s: out.second };
}
const offsetAt = (ms, tz) => {
  const p = localParts(ms, tz);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
};
/** 그 시간대의 달력 시각 → 순간(ms). 없는 시각은 한 시간 뒤로, 두 번 오는 시각은 앞의 것으로. */
export function toInstant(y, mo, d, h, mi, tz) {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const before = offsetAt(guess - DAY_MS, tz);
  const after = offsetAt(guess + DAY_MS, tz);
  const found = [...new Set([before, after, offsetAt(guess, tz)])].map((o) => guess - o).filter((t) => {
    const p = localParts(t, tz);
    return p.y === y && p.mo === mo && p.d === d && p.h === h && p.mi === mi;
  });
  return found.length ? Math.min(...found) : guess - before;
}

// ---------- 달력 도우미(날은 1970-01-01 부터 센 번호)

const dayNumber = (y, mo, d) => Math.floor(Date.UTC(y, mo - 1, d) / DAY_MS);
const dayParts = (n) => { const t = new Date(n * DAY_MS); return { y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate(), wd: t.getUTCDay() }; };
const monthLength = (y, mo) => new Date(Date.UTC(y, mo, 0)).getUTCDate();
const mod = (a, n) => ((a % n) + n) % n;

// ---------- cron

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const MACROS = { '@hourly': '0 * * * *', '@daily': '0 0 * * *', '@midnight': '0 0 * * *', '@weekly': '0 0 * * 0', '@monthly': '0 0 1 * *', '@yearly': '0 0 1 1 *', '@annually': '0 0 1 1 *' };
const CRON_FIELDS = [
  { id: 'minute', min: 0, max: 59 }, { id: 'hour', min: 0, max: 23 }, { id: 'dom', min: 1, max: 31 },
  { id: 'month', min: 1, max: 12, names: MONTHS, base: 1 }, { id: 'dow', min: 0, max: 7, names: DAYS, base: 0 },
];
function cronValue(text, f) {
  const up = text.toUpperCase();
  const at = f.names ? f.names.indexOf(up) : -1;
  if (at >= 0) return at + f.base;
  if (!/^\d{1,2}$/.test(text)) throw bad('errors.sched_cron_field', { field: f.id, text });
  const n = Number(text);
  if (n < f.min || n > f.max) throw bad('errors.sched_cron_range', { field: f.id, min: f.min, max: f.max, text });
  return n;
}
function cronField(text, f) {
  const set = new Set();
  for (const part of text.split(',')) {
    const m = /^(\*|[A-Za-z0-9]+(?:-[A-Za-z0-9]+)?)(?:\/(\d{1,2}))?$/.exec(part);
    if (!m) throw bad('errors.sched_cron_field', { field: f.id, text: part });
    const step = m[2] === undefined ? 1 : Number(m[2]);
    if (step < 1) throw bad('errors.sched_cron_step', { field: f.id });
    let lo = f.min;
    let hi = f.max;
    if (m[1] !== '*') {
      const [a, b] = m[1].split('-');
      lo = cronValue(a, f);
      hi = b === undefined ? (m[2] === undefined ? lo : f.max) : cronValue(b, f);
      if (hi < lo) throw bad('errors.sched_cron_reversed', { field: f.id, text: part });
    }
    for (let v = lo; v <= hi; v += step) set.add(f.id === 'dow' && v === 7 ? 0 : v);
  }
  return { values: [...set].sort((a, b) => a - b), any: text.startsWith('*') };
}
/** cron 글 → 규칙. 틀리면 ScheduleError. */
export function parseCron(text) {
  const src = String(text ?? '').trim();
  const expanded = MACROS[src.toLowerCase()] || src;
  const parts = expanded.split(/\s+/);
  if (parts.length !== 5) throw bad('errors.sched_cron_five');
  const [minute, hour, dom, month, dow] = parts.map((p, i) => cronField(p, CRON_FIELDS[i]));
  const set = (x) => new Set(x.values);
  const doms = set(dom);
  const dows = set(dow);
  const months = set(month);
  return {
    minutes: minute.values,
    hoursOf: () => hour.values,
    dayOk: (n) => {
      const p = dayParts(n);
      if (!months.has(p.mo)) return false;
      const domOk = doms.has(p.d);
      const dowOk = dows.has(p.wd);
      if (!dom.any && !dow.any) return domOk || dowOk;
      return (dom.any || domOk) && (dow.any || dowOk);
    },
  };
}

// ---------- RRULE

const RR_DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const FREQS = ['HOURLY', 'DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'];
// 쉼표 목록의 정수. negative 면 0 을 빼고 -hi~-lo 도 받아요(BYMONTHDAY 의 끝에서 세기).
const nums = (v, lo, hi, what, negative = false) => v.split(',').map((x) => {
  if (!/^[+-]?\d{1,4}$/.test(x)) throw bad('errors.sched_rr_value', { what, x });
  const n = Number(x);
  const ok = negative ? n !== 0 && Math.abs(n) >= lo && Math.abs(n) <= hi : n >= lo && n <= hi;
  if (!ok) throw bad('errors.sched_rr_value', { what, x });
  return n;
});
const sorted = (list) => [...new Set(list)].sort((a, b) => a - b);
function parseUntil(v, tz) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z?))?$/.exec(v);
  if (!m) throw bad('errors.sched_rr_until');
  const [y, mo, d, h = 23, mi = 59] = m.slice(1, 6).map((x) => (x === undefined ? undefined : Number(x)));
  return m[7] === 'Z' ? Date.UTC(y, mo - 1, d, h, mi, Number(m[6])) : toInstant(y, mo, d, h, mi, tz);
}
/** RRULE 글(앞의 DTSTART 줄은 따로 읽음) → 규칙 + start({ y, mo, d, h, mi }). 틀리면 ScheduleError. */
export function parseRrule(text, tz, start) {
  const fields = {};
  for (const pair of String(text ?? '').replace(/^RRULE:/i, '').split(';').filter(Boolean)) {
    const [k, v, extra] = pair.split('=');
    if (!k || v === undefined || extra !== undefined || !v) throw bad('errors.sched_rr_pair', { pair });
    const key = k.toUpperCase();
    if (fields[key] !== undefined) throw bad('errors.sched_rr_dup', { key });
    fields[key] = v.toUpperCase();
  }
  const known = ['FREQ', 'INTERVAL', 'BYMONTH', 'BYMONTHDAY', 'BYDAY', 'BYHOUR', 'BYMINUTE', 'COUNT', 'UNTIL', 'WKST'];
  const unknown = Object.keys(fields).find((k) => !known.includes(k));
  if (unknown) throw bad('errors.sched_rr_unknown', { key: unknown });
  const freq = fields.FREQ;
  if (!FREQS.includes(freq)) throw bad('errors.sched_rr_freq');
  if (fields.WKST !== undefined && fields.WKST !== 'MO') throw bad('errors.sched_rr_wkst');
  if (fields.COUNT !== undefined && fields.UNTIL !== undefined) throw bad('errors.sched_rr_count_until');
  const interval = fields.INTERVAL === undefined ? 1 : nums(fields.INTERVAL, 1, 999, 'INTERVAL')[0];
  const count = fields.COUNT === undefined ? null : nums(fields.COUNT, 1, COUNT_MAX, 'COUNT')[0];
  const months = fields.BYMONTH === undefined ? null : new Set(nums(fields.BYMONTH, 1, 12, 'BYMONTH'));
  const monthDays = fields.BYMONTHDAY === undefined ? null : nums(fields.BYMONTHDAY, 1, 31, 'BYMONTHDAY', true);
  const byDay = fields.BYDAY === undefined ? null : fields.BYDAY.split(',').map((x) => {
    const m = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(x);
    if (!m) throw bad('errors.sched_rr_value', { what: 'BYDAY', x });
    const n = m[1] === undefined ? 0 : Number(m[1]);
    if (n !== 0 && !['MONTHLY', 'YEARLY'].includes(freq)) throw bad('errors.sched_rr_ordinal_freq');
    if (n !== 0 && freq === 'YEARLY' && !months) throw bad('errors.sched_rr_ordinal_month');
    if (Math.abs(n) > 5) throw bad('errors.sched_rr_ordinal_range', { x });
    return { wd: RR_DAYS.indexOf(m[2]), n };
  });
  const hours = fields.BYHOUR === undefined ? null : sorted(nums(fields.BYHOUR, 0, 23, 'BYHOUR'));
  const minutes = fields.BYMINUTE === undefined ? [start.mi] : sorted(nums(fields.BYMINUTE, 0, 59, 'BYMINUTE'));
  const startDay = dayNumber(start.y, start.mo, start.d);
  const startMonth = start.y * 12 + start.mo - 1;
  const startWeek = Math.floor((startDay + 3) / 7); // 월요일에 시작하는 주 번호(1970-01-01 은 목요일)
  const startWd = dayParts(startDay).wd;
  // 빠진 BY 값은 start 를 따라요
  const days = byDay || (freq === 'WEEKLY' ? [{ wd: startWd, n: 0 }] : null);
  const mdays = monthDays || ((freq === 'MONTHLY' || freq === 'YEARLY') && !byDay ? [start.d] : null);
  const mset = months || (freq === 'YEARLY' && !monthDays && !byDay ? new Set([start.mo]) : null);
  const hourList = hours || (freq === 'HOURLY' ? Array.from({ length: 24 }, (_, i) => i) : [start.h]);
  return {
    freq, interval, count,
    minutes,
    until: fields.UNTIL === undefined ? null : parseUntil(fields.UNTIL, tz),
    hoursOf: (n) => (freq === 'HOURLY' ? hourList.filter((h) => mod(n * 24 + h - (startDay * 24 + start.h), interval) === 0) : hourList),
    dayOk: (n) => {
      const p = dayParts(n);
      if (mset && !mset.has(p.mo)) return false;
      if (freq === 'DAILY' && mod(n - startDay, interval) !== 0) return false;
      if (freq === 'WEEKLY' && mod(Math.floor((n + 3) / 7) - startWeek, interval) !== 0) return false;
      if (freq === 'MONTHLY' && mod(p.y * 12 + p.mo - 1 - startMonth, interval) !== 0) return false;
      if (freq === 'YEARLY' && mod(p.y - start.y, interval) !== 0) return false;
      const len = monthLength(p.y, p.mo);
      if (mdays && !mdays.some((v) => (v > 0 ? v === p.d : len + 1 + v === p.d))) return false;
      if (days && !days.some((x) => x.wd === p.wd && (x.n === 0 || x.n === Math.ceil(p.d / 7) || x.n === -Math.ceil((len - p.d + 1) / 7)))) return false;
      return true;
    },
  };
}

// ---------- 규칙을 만들고 시각 찾기

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const START_RE = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)$/;
const startOf = (text) => {
  const m = START_RE.exec(text);
  if (!m) throw bad('errors.sched_start_format');
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > monthLength(y, mo)) throw bad('errors.sched_start_date');
  return { y, mo, d, h, mi };
};
const pad = (n) => String(n).padStart(2, '0');
const startText = (p) => `${p.y}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}`;

const compiled = new Map();
function ruleOf(s) {
  const key = JSON.stringify(s);
  let r = compiled.get(key);
  if (!r) {
    if (s.cron) r = parseCron(s.cron);
    else {
      const start = startOf(s.start);
      r = parseRrule(s.rrule, s.tz, start);
      r.notBefore = toInstant(start.y, start.mo, start.d, start.h, start.mi, s.tz);
    }
    if (compiled.size >= 500) compiled.delete(compiled.keys().next().value); // 가장 오래된 것 하나만 밀어내요(다 비우면 COUNT 회차를 모두 다시 세요)
    compiled.set(key, r);
  }
  return r;
}

// 그 시간대 달력으로 기준 시각에서 몇 분 떨어진 칸인지(여름시간 폭보다 넉넉한 WINDOW 밖의 칸은 시각을 계산하지 않고 건너뛰어요)
const WINDOW_MIN = 120;
// after 보다 뒤의 첫 시각(COUNT 는 보지 않음)
function nextRaw(s, r, after) {
  const from = Math.max(after, (r.notBefore ?? -Infinity) - 1);
  const lp = localParts(from, s.tz);
  const base = dayNumber(lp.y, lp.mo, lp.d);
  const baseMin = lp.h * 60 + lp.mi;
  for (let n = base - 1; n <= base + SEARCH_DAYS; n += 1) {
    if (!r.dayOk(n)) continue;
    const p = dayParts(n);
    for (const h of r.hoursOf(n)) {
      for (const mi of r.minutes) {
        if ((n - base) * 1440 + h * 60 + mi - baseMin < -WINDOW_MIN) continue;
        const t = toInstant(p.y, p.mo, p.d, h, mi, s.tz);
        if (t > from) return r.until != null && t > r.until ? null : t;
      }
    }
  }
  return null;
}
// COUNT 가 있으면 start 부터 세어 n 번째까지만. 회차 목록은 규칙마다 한 번만 만들어 두고 다시 써요
// (부를 때마다 처음부터 세면 저장 확인의 600번 되풀이가 COUNT 만큼 곱해져 서버가 수십 초씩 멈춰요).
function countedRuns(s, r) {
  if (r.runs) return r.runs;
  const out = [];
  let t = (r.notBefore ?? 0) - 1;
  while (out.length < r.count) {
    t = nextRaw(s, r, t);
    if (t == null) break;
    out.push(t);
  }
  r.runs = out;
  return out;
}
// 오름차순 목록에서 t 보다 큰 첫 자리
const firstAfter = (list, t) => {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid] > t) hi = mid; else lo = mid + 1;
  }
  return lo;
};

/** after(ms) 보다 뒤의 첫 실행 시각(ms). 더 돌 회차가 없으면 null. */
export function nextRun(s, after) {
  const r = ruleOf(s);
  if (!r.count) return nextRaw(s, r, after);
  const all = countedRuns(s, r);
  return all[firstAfter(all, after)] ?? null;
}

/** t(ms) 이하의 가장 최근 실행 시각(ms). 없으면 null. 놓친 예약을 한 번만 따라잡을 때 써요. */
export function lastRun(s, t) {
  const r = ruleOf(s);
  if (r.count) {
    const all = countedRuns(s, r);
    const i = firstAfter(all, t);
    return i ? all[i - 1] : null;
  }
  const lp = localParts(t, s.tz);
  const base = dayNumber(lp.y, lp.mo, lp.d);
  const baseMin = lp.h * 60 + lp.mi;
  for (let n = base + 1; n >= base - SEARCH_DAYS; n -= 1) {
    if (!r.dayOk(n)) continue;
    const p = dayParts(n);
    const hours = r.hoursOf(n);
    for (let i = hours.length - 1; i >= 0; i -= 1) {
      for (let j = r.minutes.length - 1; j >= 0; j -= 1) {
        if ((n - base) * 1440 + hours[i] * 60 + r.minutes[j] - baseMin > WINDOW_MIN) continue;
        const at = toInstant(p.y, p.mo, p.d, hours[i], r.minutes[j], s.tz);
        if (at <= t && (r.until == null || at <= r.until)) return r.notBefore != null && at < r.notBefore ? null : at;
      }
    }
  }
  return null;
}

/**
 * 화면·API 가 넘긴 예약을 확인해 저장 모양으로 만들어요. 틀리면 ScheduleError(code 'bad_schedule' | 'schedule_too_often' | 'schedule_never').
 * now: 지금(ms). RRULE 에 시작 시각이 없으면 지금의 그 시간대 시각(분 단위)을 시작으로 써요.
 */
export function cleanSchedule(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw bad('errors.sched_config');
  const tz = raw.tz;
  if (!isTimeZone(tz)) throw bad('errors.sched_timezone');
  const time = (v) => {
    const m = typeof v === 'string' ? TIME_RE.exec(v) : null;
    if (!m) throw bad('errors.sched_time_format');
    return [Number(m[1]), Number(m[2])];
  };
  let out;
  if (raw.every !== undefined) {
    if (raw.every === 'hour') {
      if (!Number.isInteger(raw.minute) || raw.minute < 0 || raw.minute > 59) throw bad('errors.sched_minute_range');
      out = { cron: `${raw.minute} * * * *`, tz };
    } else if (raw.every === 'day' || raw.every === 'weekdays') {
      const [h, mi] = time(raw.time);
      out = { cron: `${mi} ${h} * * ${raw.every === 'day' ? '*' : '1-5'}`, tz };
    } else if (raw.every === 'week') {
      if (!Number.isInteger(raw.day) || raw.day < 0 || raw.day > 6) throw bad('errors.sched_pick_day');
      const [h, mi] = time(raw.time);
      out = { cron: `${mi} ${h} * * ${raw.day}`, tz };
    } else throw bad('errors.sched_pick_repeat');
  } else if (raw.cron !== undefined) {
    if (typeof raw.cron !== 'string' || raw.cron.length > SCHEDULE_TEXT_MAX) throw bad('errors.sched_cron_check');
    parseCron(raw.cron);
    out = { cron: raw.cron.trim().replace(/\s+/g, ' '), tz };
  } else if (raw.rrule !== undefined) {
    if (typeof raw.rrule !== 'string' || raw.rrule.length > SCHEDULE_TEXT_MAX) throw bad('errors.sched_rr_check');
    let rule = raw.rrule.trim();
    let start = raw.start;
    const lines = rule.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length > 2) throw bad('errors.sched_rr_lines');
    if (lines.length === 2 || /^DTSTART/i.test(lines[0])) {
      const m = /^DTSTART(?:;TZID=([^:]+))?:(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/i.exec(lines[0]);
      if (!m || lines.length !== 2) throw bad('errors.sched_rr_dtstart');
      if (m[1] && m[1] !== tz) throw bad('errors.sched_rr_tz');
      start = `${m[2]}-${m[3]}-${m[4]}T${m[5]}:${m[6]}`;
      rule = lines[1];
    }
    rule = rule.replace(/^RRULE:/i, '');
    if (start === undefined) start = startText(localParts(now, tz));
    if (typeof start !== 'string') throw bad('errors.sched_start_format');
    parseRrule(rule, tz, startOf(start));
    out = { rrule: rule.toUpperCase(), tz, start };
  } else throw bad('errors.sched_pick_one');
  // 다음 회차가 있어야 하고, 이어지는 회차 사이가 5분 이상이어야 해요(앞으로 이틀 안의 회차를 봄).
  let t = nextRun(out, now);
  if (t == null) throw new ScheduleError('schedule_never', 'errors.sched_never');
  for (let i = 0; i < 600; i += 1) {
    const next = nextRun(out, t);
    if (next == null || next - now > 2 * DAY_MS) break;
    if (next - t < SCHEDULE_MIN_GAP_MS) throw new ScheduleError('schedule_too_often', 'errors.sched_too_often');
    t = next;
  }
  return out;
}

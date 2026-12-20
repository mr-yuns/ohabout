// 폰 알림의 '알림 받는 시간'(PH-027): Mac 설정 › 알림의 알림 받는 시간(app/electron/notifyRules.mjs notifyHoursOf·inNotifyHours)과 같은 값·같은 판정이에요.
// mode 'off'(항상 받음)·'weekdays'(월~금)·'daily'(매일), start·end 는 'HH:MM'. 시각과 요일은 사용자가 고른 시간대(tz)로 봐요.
// 옛 폰은 '방해 금지 시간'(quiet: 알리지 않는 구간 { from, to })을 읽고 써요. 매일 받는 구간과 서로 바꿀 수 있어 그 둘로 옮겨 읽고 돌려줘요.
// 옛 폰이 나타낼 수 없는 것(가능한 만큼 가깝게): 평일만 → 같은 시각의 매일 구간으로 보여요(주말 하루 종일 쉬는 것은 안 보임),
// 평일만·하루 종일(시작 = 끝) → 방해 금지 시간 없음으로 보여요, 방해 금지(dnd) → 하루 종일 막는 구간(DND_QUIET)으로 보여요.

export const HOURS_MODES = ['off', 'weekdays', 'daily'];
export const HOURS_DEFAULT = Object.freeze({ mode: 'off', start: '09:00', end: '18:00' });
const minuteOf = (t) => {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(typeof t === 'string' ? t : '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** 알림 받는 시간 값인지(PATCH 검사): 아는 모드와 'HH:MM' 두 개. 시작 = 끝이면 하루 종일이에요(Mac 과 같음). */
export function validHours(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v) && HOURS_MODES.includes(v.mode) && minuteOf(v.start) != null && minuteOf(v.end) != null;
}

/** 저장된 값을 맞춰요: 모르는 모드·틀린 시각은 기본값으로. */
export function hoursOf(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    mode: HOURS_MODES.includes(r.mode) ? r.mode : HOURS_DEFAULT.mode,
    start: minuteOf(r.start) == null ? HOURS_DEFAULT.start : r.start,
    end: minuteOf(r.end) == null ? HOURS_DEFAULT.end : r.end,
  };
}

/** 방해 금지가 켜져 있을 때 옛 폰에 보여 주는 방해 금지 시간: 하루 종일 막는 구간(옛 폰은 from = to 를 받지 않아 1분 모자람). */
export const DND_QUIET = Object.freeze({ from: '00:00', to: '23:59' });

/**
 * 옛 폰의 방해 금지 시간(알리지 않는 구간) → 알림 받는 시간(그 밖의 구간). null 이면 항상 받음.
 * prev(지금 알림 받는 시간)가 있으면 옛 폰이 모르는 것은 지켜요: 평일만이면 평일만 그대로 시각만 바꾸고, 끌 때는 시각을 남겨 둬요.
 */
export function hoursFromQuiet(quiet, prev = null) {
  const cur = prev ? hoursOf(prev) : null;
  if (!quiet) return cur ? { ...cur, mode: 'off' } : { ...HOURS_DEFAULT };
  return { mode: cur && cur.mode !== 'off' ? cur.mode : 'daily', start: quiet.to, end: quiet.from };
}

/**
 * 알림 받는 시간 → 옛 폰이 읽는 방해 금지 시간. 방해 금지(dnd)가 켜져 있으면 하루 종일 막는 구간이에요.
 * 매일·평일만이고 하루 종일이 아니면 그 밖의 구간(평일만은 옛 폰이 요일을 나타낼 수 없어 매일처럼 보여요), 그 밖에는 null.
 */
export const quietOf = (hours, { dnd = false } = {}) => (dnd ? { ...DND_QUIET }
  : hours.mode !== 'off' && hours.start !== hours.end ? { from: hours.end, to: hours.start } : null);

/** 옛 폰이 읽어 간 방해 금지용 구간을 그대로 다시 보낸 것인지(그대로 두어야 알림 받는 시간이 바뀌지 않아요) */
export const isDndQuiet = (quiet) => !!quiet && quiet.from === DND_QUIET.from && quiet.to === DND_QUIET.to;

/** tz 시간대의 요일(0 일요일 … 6 토요일)과 하루 안의 분. 시간대를 모르면 null. */
function localTime(tz, at) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at);
    const get = (type) => parts.find((p) => p.type === type)?.value;
    const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
    const minute = Number(get('hour')) * 60 + Number(get('minute'));
    return day < 0 || !Number.isFinite(minute) ? null : { day, minute };
  } catch { return null; }
}

/**
 * 지금(at)이 알림 받는 시간 안인지(Mac inNotifyHours 와 같은 규칙). 항상이면 늘 안이에요.
 * - 구간은 [시작, 끝)이고, 시작 = 끝이면 하루 종일(평일만이면 평일 하루 종일)이에요.
 * - 자정을 넘는 구간(예: 22:00~07:00)은 시작한 날의 구간이에요. 평일만이면 금요일 22:00~토요일 07:00 은 안, 일요일 22:00~월요일 07:00 은 밖.
 * - 시간대를 읽지 못하면 막지 않아요(예전 방해 금지 시간과 같음).
 */
export function inHours(hours, tz, at = Date.now()) {
  const h = hoursOf(hours);
  if (h.mode === 'off') return true;
  const now = localTime(tz, at);
  if (!now) return true;
  const start = minuteOf(h.start), end = minuteOf(h.end);
  const open = (d) => h.mode === 'daily' || (d >= 1 && d <= 5);
  if (start === end) return open(now.day);
  if (start < end) return now.minute >= start && now.minute < end && open(now.day);
  if (now.minute >= start) return open(now.day);
  return now.minute < end && open((now.day + 6) % 7);
}

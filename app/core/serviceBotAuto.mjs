// 서비스 봇의 스스로 하는 일 두 가지(서비스 봇 설계안 9절 PR 13, Orca Bots "Look around"·"Memory upkeep"):
//   둘러보기(lookaround)  읽기 전용으로 봇의 연결·저장소를 살펴 제안만 남겨요(기본: 평일 8~20시 4시간마다, 주인 시간대).
//   기억 정리(upkeep)     새 실행이 있던 날 밤 도구 없이 MEMORY.md 를 정돈해요(기본: 매일 03:00, 주인 시간대). SOUL.md 는 건드리지 않아요.
// 둘 다 서버의 예약 트리거 틀(svc_bot_triggers, kind 'lookaround'·'upkeep', 봇마다 하나씩)을 써요. 이 파일은 화면 폼 ↔ 예약 값, 화면 글만 다뤄요.
// 자동 실행 모두(예약·웹훅·연결 규칙 포함)가 AI 로 보내는 것의 허용도 여기서 정해요(autoGrant).
// 순수 함수만(Mac 화면·폰 화면·시험이 함께 써요). 시각 계산은 serviceBotSchedule.mjs 그대로예요(서버가 같은 사본으로 next_at 을 정함).
import { koT } from './i18n/index.mjs';

export const AUTO_KINDS = ['lookaround', 'upkeep'];
export const isAutoKind = (kind) => AUTO_KINDS.includes(kind);

/**
 * 이 자동 실행이 AI 로 보내는 자료의 허용(core/aiGrant.mjs 의 모양). 봇에게 직접 시킬 때와 같은 단위예요: 결과를 올리는 채널이 있으면 그 채널의 것, 없으면 개인 것.
 * auto: 예전 창에서 직접 시키는 일만 허용한 것과 가려요(정함 149).
 * 그대로 올리는 것(AI 를 쓰지 않음)·멘션(부른 사람이 그때 답함)·플랫폼을 고르지 않은 봇이면 null
 */
export function autoGrant(bot, { kind, action, targetRoom = null } = {}) {
  const provider = bot?.settings?.platform;
  if (!provider || kind === 'mention' || action === 'raw') return null;
  return { provider, scope: 'service', roomId: (bot.places || []).some((p) => p.roomId === targetRoom) ? targetRoom : null, version: 1, auto: true };
}
/** 채널의 봇 목록 한 줄(GET /api/rooms/:id/svc-bots)이 지금 부를 수 없게 멈춰 있는지: 봇을 멈췄거나 @부르기 자동 실행만 멈춤(서버 svcBots.js resting 과 같은 규칙) */
export const restingBot = (bot) => bot?.state === 'paused' || !!bot?.triggers?.some((x) => x.kind === 'mention' && x.state === 'paused');
// 화면 글은 사전(bots.auto·bots.hour·bots.upkeep)에 있고, 아래 글 함수는 마지막 자리에 보는 사람의 t 를 받아요(주지 않으면 한국어).
export const autoLabel = (kind, t = koT) => t(`bots.auto.label.${kind}`);
export const AUTO_LABEL = {};
for (const id of AUTO_KINDS) Object.defineProperty(AUTO_LABEL, id, { enumerable: true, get: () => autoLabel(id) });

export const LOOK_EVERY = [2, 3, 4, 6];
export const LOOK_DEFAULT = { every: 4, from: 8, to: 20, days: 'weekdays' };
export const UPKEEP_DEFAULT = { time: '03:00' };
export const UPKEEP_TIMES = ['00:00', '01:00', '02:00', '03:00', '04:00', '05:00', '06:00', '22:00', '23:00'];

const pad = (n) => String(n).padStart(2, '0');
const int = (v, lo, hi, d) => (Number.isInteger(v) && v >= lo && v <= hi ? v : d);

/**
 * 둘러보기 폼 → 서버 예약 값. { every: 2·3·4·6 시간, from·to: 0~23 시(to 포함), days: 'weekdays'|'daily' }
 * cron 하나로: "0 8-20/4 * * 1-5" = 8·12·16·20시(평일). from 부터 every 시간마다 to 를 넘지 않는 시각이에요.
 */
export function lookAroundSchedule(form = {}, tz) {
  const every = LOOK_EVERY.includes(form.every) ? form.every : LOOK_DEFAULT.every;
  const from = int(form.from, 0, 23, LOOK_DEFAULT.from);
  const to = Math.max(from, int(form.to, 0, 23, LOOK_DEFAULT.to));
  const days = form.days === 'daily' ? '*' : '1-5';
  const hours = from === to ? String(from) : `${from}-${to}/${every}`;
  return { cron: `0 ${hours} * * ${days}`, tz };
}

/** 서버에 저장된 둘러보기 예약 → 폼(모르는 모양이면 기본값 + custom) */
export function lookAroundForm(schedule) {
  const m = /^0 (\d{1,2})(?:-(\d{1,2})\/(\d{1,2}))? \* \* (1-5|\*)$/.exec(String(schedule?.cron || ''));
  if (!m) return { ...LOOK_DEFAULT, custom: !!schedule?.cron || !!schedule?.rrule };
  const from = Number(m[1]);
  return { every: m[3] ? Number(m[3]) : LOOK_DEFAULT.every, from, to: m[2] ? Number(m[2]) : from, days: m[4] === '*' ? 'daily' : 'weekdays', custom: false };
}

/** 기억 정리 폼 → 서버 예약 값(매일 그 시각) */
export function upkeepSchedule(form = {}, tz) {
  const time = /^([01]\d|2[0-3]):([0-5]\d)$/.test(form.time || '') ? form.time : UPKEEP_DEFAULT.time;
  return { every: 'day', time, tz };
}

/** 저장된 기억 정리 예약 → 폼 */
export function upkeepForm(schedule) {
  const m = /^(\d{1,2}) (\d{1,2}) \* \* \*$/.exec(String(schedule?.cron || ''));
  if (!m) return { ...UPKEEP_DEFAULT, custom: !!schedule?.cron || !!schedule?.rrule };
  return { time: `${pad(Number(m[2]))}:${pad(Number(m[1]))}`, custom: false };
}

/** 시각 글: ko "오전 3:00", en "3:00 AM" */
export function hourText(h, mi = 0, t = koT) {
  return t(h < 12 ? 'bots.hour.am' : 'bots.hour.pm', { h: h % 12 === 0 ? 12 : h % 12, mm: pad(mi) });
}

/** 화면 한 줄: "평일 8~20시 · 4시간마다" · "매일 오전 3:00" */
export function autoScheduleText(kind, schedule, t = koT) {
  if (kind === 'lookaround') {
    const f = lookAroundForm(schedule);
    if (f.custom) return t('bots.auto.custom');
    return t('bots.auto.look', { days: t(`bots.auto.days.${f.days === 'daily' ? 'daily' : 'weekdays'}`), from: f.from, to: f.to, every: f.every });
  }
  const f = upkeepForm(schedule);
  if (f.custom) return t('bots.auto.custom');
  const [h, mi] = f.time.split(':').map(Number);
  return t('bots.auto.upkeep', { time: hourText(h, mi, t) });
}

/** 봇의 트리거 목록에서 스스로 하는 일 트리거 하나(없으면 null) */
export const autoTrigger = (triggers = [], kind) => (triggers || []).find((t) => t.kind === kind) || null;
/** 트리거 탭·홈의 트리거 목록에서 빼고 보일 것 */
export const plainTriggers = (triggers = []) => (triggers || []).filter((t) => !isAutoKind(t.kind));

// ---------- 실행 결과(잠근 요약의 look·upkeep 칸)

export const SUGGEST_MAX = 5;
// 둘러보기에서 본 곳(look.checked) 한 칸 → 보는 사람의 t 로. 봇의 코드 저장소는 코드 '@repo'(실행기 lookAround.mjs)이고, 옛 요약은 한국어 낱말이에요.
export const lookCheckedText = (x, t) => (x === '@repo' || x === koT('bots.svcAuto.checkedRepo') ? t('bots.svcAuto.checkedRepo') : x);

/**
 * 둘러보기 결과의 제안 가운데 아직 주인이 답하지 않은 것: 실행 목록(최근 것부터)에서 끝난 둘러보기 실행의 제안 + 실행 표시(marks).
 * → [{ runId, index, title, body, at }]  (maxAgeMs 보다 오래된 실행은 빼요)
 */
export function openSuggestions(runs = [], { now = Date.now(), maxAgeMs = 7 * 86400e3, max = 10 } = {}) {
  const out = [];
  for (const r of runs || []) {
    if (r.kind !== 'lookaround' || r.state !== 'done') continue;
    const at = Date.parse(r.endedAt || r.createdAt || '') || 0;
    if (now - at > maxAgeMs) continue;
    const list = Array.isArray(r.summary?.look?.suggestions) ? r.summary.look.suggestions : [];
    list.forEach((s, index) => {
      if (out.length >= max || !s?.title) return;
      if (r.marks?.[`s${index}`]) return;
      out.push({ runId: r.id, index, title: String(s.title), body: String(s.body || ''), at: r.endedAt || r.createdAt });
    });
  }
  return out;
}

/**
 * 둘러보기 제안 [시키기]로 봇 대화에 보낼 요청(Mac 의 svcBotAsk·폰의 svcAsk 가 같은 값을 보내요).
 * 봇 홈 탭·막대의 홈(Mac)·폰 홈이 모두 이 값을 써서, 보내는 모양을 바꿀 때 여기 한 곳만 고치면 돼요.
 * origin 'look': 제안은 남의 글(PR·이슈·메일 제목)을 읽은 모델이 쓴 것이라 실행기가 남이 시작한 실행처럼 다루고
 * 제안 글을 바깥 글 펜스로 넣어요(보안 리뷰 M4). 이 칸을 빼지 마세요.
 */
export function suggestionAsk(s) {
  return { text: `${SUGGESTION_ASK_PREFIX}${s.title}\n${s.body}`.trim(), origin: 'look' };
}

const SUGGESTION_ASK_PREFIX = '둘러보기에서 남긴 제안대로 해 주세요.\n\n제안: '; // hangul-ok: 봇에게 가는 요청 글(AI 프롬프트, 기기를 떠나므로 한국어 유지, isSuggestionAsk 가 옛 기록도 이 글로 알아봄)

/** 출처 필드가 생기기 전에 만들었던 요청과 대화 기록도 둘러보기 자료로 다뤄요. */
export function isSuggestionAsk({ text, origin } = {}) {
  return origin === 'look' || (typeof text === 'string' && text.startsWith(SUGGESTION_ASK_PREFIX));
}

/** 기억 정리 결과 한 줄: "겹친 줄 4개를 합쳤어요 · +2 −6" */
export function upkeepLine(r, t = koT) {
  const u = r?.summary?.upkeep;
  if (!u) return r?.state === 'failed' ? t('bots.upkeep.failed') : '';
  if (u.skipped) return t(u.skipped === 'empty' ? 'bots.upkeep.empty' : u.skipped === 'kept' ? 'bots.upkeep.kept' : 'bots.upkeep.nothing');
  const counts = [u.added ? `+${u.added}` : '', u.removed ? `−${u.removed}` : ''].filter(Boolean).join(' ');
  return [String(u.summary || t('bots.upkeep.done')), counts].filter(Boolean).join(' · ');
}

/** 이 기억 정리 실행을 되돌릴 수 있는지(가장 최근에 바꾼 정리 하나만, 이미 되돌리지 않음) */
export function upkeepRevertible(r, runs = []) {
  if (r?.kind !== 'upkeep' || r.state !== 'done' || !r.summary?.upkeep?.changed || r.marks?.reverted) return false;
  const latest = (runs || []).find((x) => x.kind === 'upkeep' && x.state === 'done' && x.summary?.upkeep?.changed);
  return !!latest && latest.id === r.id;
}

// AI 실행부(Claude·Codex)가 낸 오류를 사용자가 할 일을 알 수 있는 쉬운 말로 바꿉니다(순수 함수. 시험: test/aiError.test.mjs).
// 글은 이 Mac 의 언어(사전 agents.aiError.*)로 써요. 이 글은 이 Mac 의 화면·기록·알림에만 보여요.
// 흔한 경우(실행 못 함, 사용 한도, 로그인 안 됨, 네트워크)는 영어 원문을 보여 주지 않고, 모르는 오류만 원문을 뒤에 붙입니다.
import { shortAiName } from './agentPlatforms.mjs';
import { t } from '../core/i18n/index.mjs';

// "resets 12:20pm", "resets at 3pm", "try again at 14:05", "resets 3:40am (Asia/Seoul)", "resets Dec 16, 9am (Asia/Seoul)" 같은 말에서 한도가 풀리는 시각을 읽습니다.
// → { hour, minute, ap, zone?, month?, day? }(hour 는 적힌 그대로, ap 는 'am'·'pm'·''(24시간 표기), zone 은 괄호 안 IANA 시간대) 또는 null
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
export function resetTime(raw) {
  const m = /(?:resets?|try again)\s*(?:(?:at|in|on)\s*)?(?:([A-Za-z]{3})[a-z]{0,20}\.?\s+(\d{1,2}),?\s*(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?![\d:])(?:\s*\(([A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){0,2}|UTC)\))?/i.exec(String(raw || ''));
  if (!m || (!m[4] && !m[5])) return null;
  const hour = Number(m[3]);
  const minute = m[4] || '00';
  if (hour > 23 || Number(minute) > 59) return null;
  const month = m[1] ? MONTHS.indexOf(m[1].toLowerCase()) : -1;
  return { hour, minute, ap: m[5] ? m[5].toLowerCase() : '', ...(m[6] && validZone(m[6]) ? { zone: m[6] } : {}), ...(month >= 0 && Number(m[2]) >= 1 && Number(m[2]) <= 31 ? { month, day: Number(m[2]) } : {}) };
}
const validZone = (z) => { try { new Intl.DateTimeFormat('en-US', { timeZone: z }); return true; } catch { return false; } };

// 그 시간대의 벽시계 시각(년·월·일·시·분) → 실제 시각(ms). 시간대를 모르면 이 Mac 의 시간대.
function zonedMs(zone, y, mo, d, h, mi) {
  if (!zone) return new Date(y, mo, d, h, mi, 0, 0).getTime();
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  const wall = (ms) => { const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)])); return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second); };
  const target = Date.UTC(y, mo, d, h, mi, 0);
  let ms = target - (wall(target) - target);
  ms += target - wall(ms); // 서머타임 경계에서 한 번 더 맞춤
  return ms;
}
// 그 시간대에서 지금의 년·월·일
function zonedToday(zone, now) {
  if (!zone) { const d = new Date(now); return [d.getFullYear(), d.getMonth(), d.getDate()]; }
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date(now)).map((x) => [x.type, Number(x.value)]));
  return [p.year, p.month - 1, p.day];
}

/** 읽은 시각(resetTime)이 다음에 오는 때(ms). 날짜가 없으면 오늘, 지났으면 다음 날. 날짜가 있으면 그날(지났으면 내년). 괄호의 시간대를 따릅니다. */
export function nextAt({ hour, minute, ap, zone = '', month, day }, now = Date.now()) {
  const h = ap ? (hour % 12) + (ap === 'pm' ? 12 : 0) : hour % 24;
  const [y, mo, d] = zonedToday(zone, now);
  if (Number.isInteger(month) && day) {
    let at = zonedMs(zone, y, month, day, h, Number(minute));
    if (at <= now - 36e5) at = zonedMs(zone, y + 1, month, day, h, Number(minute));
    return at;
  }
  let at = zonedMs(zone, y, mo, d, h, Number(minute));
  if (at <= now) at = zonedMs(zone, y, mo, d + 1, h, Number(minute));
  return at;
}

// Codex app-server 의 차례 실패 이유(TurnError.codexErrorInfo, codex-rs app-server-protocol v2 shared.rs CodexErrorInfo, 0.174 확인):
// 단위 값은 "usageLimitExceeded" 같은 글, 자료가 있는 값은 { httpConnectionFailed: { httpStatusCode } } 같은 객체예요.
const CODEX_LIMIT_INFO = new Set(['usageLimitExceeded', 'rateLimitExceeded', 'apiKeySpendLimitExceeded', 'projectSpendLimitExceeded', 'organizationSpendLimitExceeded', 'gatewaySpendLimitExceeded', 'sessionBudgetExceeded']);
export function codexInfoKind(info) {
  if (typeof info === 'string') return info;
  if (info && typeof info === 'object') return Object.keys(info)[0] || '';
  return '';
}
/** 한도 종류(limitWait.mjs 의 창 묶기): five_hour·weekly·spend·rate·unknown */
export function codexLimitKind(info) {
  const k = codexInfoKind(info);
  if (!CODEX_LIMIT_INFO.has(k)) return '';
  return k === 'usageLimitExceeded' ? 'usage' : k === 'rateLimitExceeded' ? 'rate' : 'spend';
}

/**
 * @param {Error|string} e AI 실행부가 낸 오류. friendly 표시가 있으면 이미 우리말 안내이므로 그대로 씁니다.
 * @param {string} ai 그 방에서 쓰는 AI(대화로 쓰는 플랫폼 id 모두)
 */
export function friendlyAiError(e, ai) {
  return aiErrorL10n(e, ai).text;
}

// 한 줄에 "executable … not found" 가 있는지(줄마다 처음 executable 뒤만 봐요)
const noExecutable = (raw) => raw.toLowerCase().split(/[\n\r\u2028\u2029]/).some((line) => { const at = line.indexOf('executable'); return at >= 0 && line.includes('not found', at + 10); });

/**
 * friendlyAiError 와 같은 글과 그 사전 재료: { text, key?, params?, login? }. login: 로그인이 풀려 난 오류(화면이 그 자리에 [로그인]을 둠).
 * key·params 는 폰처럼 다른 언어의 기기가 다시 그릴 때 써요(remoteAi.mjs 가 ipcErrorKey 로 실어 보냄). 앱이 쓴 글·원문이면 text 만.
 */
export function aiErrorL10n(e, ai) {
  const name = shortAiName(ai) || 'AI';
  const say = (key, params) => ({ text: t(key, params), key, params });
  const message = typeof e === 'string' ? e : String(e?.message ?? '');
  if (e?.friendly) return { text: message, ...(typeof e.key === 'string' ? { key: e.key, params: e.params } : {}), ...(e.login || e.code === 'login' ? { login: true } : {}) };
  // stderr에는 다른 세션의 경고도 남습니다. 이 차례에서 받은 공급자 오류만 분류합니다.
  // code 가 ai_limit 로 덮이기 전의 원래 code 는 kind 에 남아, 같은 오류를 다시 분류해도 같은 답이 나옵니다.
  // 공급자가 준 원문(providerMessage)이 있으면 앱 문장이 아니라 그 원문으로 분류합니다(Codex 차례 실패, Claude 끝내지 못함).
  const provider = (e?.code === 'codex_turn' || e?.kind === 'codex_turn' || e?.own) && e.providerMessage ? String(e.providerMessage) : '';
  // 앱이 직접 쓴 오류(설치 안내용 missing 과 공급자 원문을 담은 것 제외)는 글에 어떤 낱말이 있든 그대로 보여 줍니다.
  if (e?.own && !provider && e.code !== 'missing' && message.trim()) return { text: message.replace(/\s+/g, ' ').trim().slice(0, 300) };
  const raw = provider || message;
  if (/model_not_found|unsupported_model|\bmodel\b[^\n]{0,160}\b(?:not supported|unsupported|not available|not found|does not exist)\b/i.test(raw)) {
    return say('agents.aiError.model', { name });
  }
  if (e?.code === 'missing' || /failed to launch|ENOENT|spawn|command not found|설치되어 있지/i.test(raw) || noExecutable(raw)) return say('agents.aiError.launch', { name }); // hangul-ok: 옛 실행부가 낸 한국어 오류도 알아보는 정규식(데이터)
  // 한도: 실행부가 알아본 한도(e.limit: Claude rate_limit_event·assistant.error, Codex codexErrorInfo) 또는 공급자 글.
  const codexLimit = codexLimitKind(e?.codexErrorInfo);
  if ((e?.limit && typeof e.limit === 'object') || codexLimit || /rate.?limit|usage limit|session limit|spend limit|hit your [a-z0-9' -]{0,200}limit|limit reached|quota|too many requests|\b429\b/i.test(raw)) {
    const when = resetTime(raw);
    // 풀리는 때: 실행부가 준 시각(가장 믿음) → 글의 시각(괄호의 시간대를 따름). 지난 시각은 버립니다.
    const given = Number(e?.limit?.resetAt) > Date.now() ? Number(e.limit.resetAt) : 0;
    const at = given || (when ? nextAt(when) : 0);
    const text = at ? say('agents.aiError.limitAt', { name, ...(given || when.zone || when.month !== undefined ? clockOf(at) : { hour: when.hour, minute: when.minute, ap: when.ap }) }) : say('agents.aiError.limit', { name });
    // 받는 쪽이 글이 아니라 코드로 알아보게: code 'ai_limit', 풀리는 때(epoch ms)는 아는 경우만 resetAt, 한도 종류는 limitKind.
    if (e && typeof e === 'object' && e.code !== 'stopped') {
      if (e.code !== 'ai_limit') e.kind = e.code;
      e.code = 'ai_limit';
      if (at) e.resetAt = at;
      const kind = String(e.limit?.kind || codexLimit || '');
      if (kind) e.limitKind = kind.slice(0, 40);
    }
    return text;
  }
  if (/log ?in|unauthor|authenticat|credential|\b401\b|OAuth|api key/i.test(raw)) return { ...say('agents.aiError.login', { name, app: ai === 'claude' ? 'Claude' : name }), login: true }; // 로그인하는 데스크톱 앱 이름: Claude Code 는 'Claude 앱'
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|network|fetch failed|socket hang up|connection (error|refused|reset)|timed? ?out|overloaded|\b(502|503|529)\b/i.test(raw)) {
    return say('agents.aiError.network', { name });
  }
  // 모르는 오류: 이미 우리말로 쓴 안내(앱이 쓴 글)면 그대로 두고, 그 밖의 원문이면 안내 뒤에 한 줄로 붙입니다.
  // (부르는 쪽이 앞에 "작업을 끝내지 못했어요."를 붙이므로 여기서는 까닭만 적습니다.)
  const detail = message.replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!detail) return say('agents.aiError.unfinished', { name });
  return e?.own || /[가-힣]/.test(detail) ? { text: detail } : say('agents.aiError.relay', { name, detail }); // hangul-ok: 한국어로 쓴 안내인지 알아보는 정규식(데이터)
}

// 그 시각을 이 Mac 의 시계로 다시 읽은 { hour, minute, ap } (사전 글 agents.aiError.limitAt 이 그리는 모양: 오전·오후 12시간 표기)
function clockOf(ms) {
  const d = new Date(ms);
  return { hour: d.getHours(), minute: String(d.getMinutes()).padStart(2, '0'), ap: d.getHours() < 12 ? 'am' : 'pm' };
}

/** 옛 한국어 한도 안내 글("… 오후 2:40 이후에 다시 할 수 있어요")에서 풀리는 때를 읽습니다: { limitWhen: '14:40', limitUntil: ms }. 모르면 {}. */
// hangul-ok-start: 코드(ai_limit·resetAt)가 생기기 전의 한국어 안내 글을 읽는 정규식(데이터)
export function limitTime(message, now = Date.now()) {
  const m = /(?:(오전|오후)\s*)?(\d{1,2}):(\d{2})\s*이후/.exec(String(message || ''));
  if (!m) return {};
  let hour = Number(m[2]) % 24;
  if (m[1] === '오후' && hour < 12) hour += 12;
  if (m[1] === '오전' && hour === 12) hour = 0;
  const at = new Date(now);
  at.setHours(hour, Number(m[3]), 0, 0);
  if (at.getTime() <= now) at.setDate(at.getDate() + 1);
  return { limitWhen: `${String(hour).padStart(2, '0')}:${m[3]}`, limitUntil: at.getTime() + 60e3 };
}
// hangul-ok-end

/** 사람이 멈췄거나(user) 앱을 끄거나 업데이트하면서 멈춘(quit) 일인지: 실패로 세지 않고 "멈춤"으로 다룹니다. */
export const stoppedBy = (signal) => ['user', 'quit', 'off'].includes(signal?.reason); // off: 채널의 진행 단계를 꺼서 멈춤(flowRunner.stagesOff)

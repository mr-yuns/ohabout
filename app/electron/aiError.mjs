// AI 실행부(Claude·Codex)가 낸 오류를 사용자가 할 일을 알 수 있는 쉬운 말로 바꿉니다(순수 함수. 시험: test/aiError.test.mjs).
// 글은 이 Mac 의 언어(사전 agents.aiError.*)로 써요. 이 글은 이 Mac 의 화면·기록·알림에만 보여요.
// 흔한 경우(실행 못 함, 사용 한도, 로그인 안 됨, 네트워크)는 영어 원문을 보여 주지 않고, 모르는 오류만 원문을 뒤에 붙입니다.
import { shortAiName } from './agentPlatforms.mjs';
import { t } from '../core/i18n/index.mjs';

// "resets 12:20pm", "resets at 3pm", "try again at 14:05" 같은 말에서 한도가 풀리는 시각을 읽습니다.
// → { hour, minute, ap }(hour 는 적힌 그대로, ap 는 'am'·'pm'·''(24시간 표기)) 또는 null
function resetTime(raw) {
  const m = /(?:resets?|try again)\s*(?:at|in)?\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?![\d:])/i.exec(raw);
  if (!m || (!m[2] && !m[3])) return null;
  const hour = Number(m[1]);
  const minute = m[2] || '00';
  if (hour > 23 || Number(minute) > 59) return null;
  return { hour, minute, ap: m[3] ? m[3].toLowerCase() : '' };
}

// 그 시각이 다음에 오는 때(ms). 지났으면 다음 날.
function nextAt({ hour, minute, ap }, now = Date.now()) {
  const h = ap ? (hour % 12) + (ap === 'pm' ? 12 : 0) : hour % 24;
  const at = new Date(now);
  at.setHours(h, Number(minute), 0, 0);
  if (at.getTime() <= now) at.setDate(at.getDate() + 1);
  return at.getTime();
}

/**
 * @param {Error|string} e AI 실행부가 낸 오류. friendly 표시가 있으면 이미 우리말 안내이므로 그대로 씁니다.
 * @param {string} ai 그 방에서 쓰는 AI(대화로 쓰는 플랫폼 id 모두)
 */
export function friendlyAiError(e, ai) {
  return aiErrorL10n(e, ai).text;
}

/**
 * friendlyAiError 와 같은 글과 그 사전 재료: { text, key?, params? }.
 * key·params 는 폰처럼 다른 언어의 기기가 다시 그릴 때 써요(remoteAi.mjs 가 ipcErrorKey 로 실어 보냄). 앱이 쓴 글·원문이면 text 만.
 */
export function aiErrorL10n(e, ai) {
  const name = shortAiName(ai) || 'AI';
  const say = (key, params) => ({ text: t(key, params), key, params });
  const message = typeof e === 'string' ? e : String(e?.message ?? '');
  if (e?.friendly) return { text: message, ...(typeof e.key === 'string' ? { key: e.key, params: e.params } : {}) };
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
  if (e?.code === 'missing' || /failed to launch|ENOENT|spawn|command not found|executable.*not found|설치되어 있지/i.test(raw)) return say('agents.aiError.launch', { name }); // hangul-ok: 옛 실행부가 낸 한국어 오류도 알아보는 정규식(데이터)
  if (/rate.?limit|usage limit|session limit|hit your [a-z0-9 -]*limit|limit reached|quota|too many requests|\b429\b/i.test(raw)) {
    const when = resetTime(raw);
    const text = when ? say('agents.aiError.limitAt', { name, ...when }) : say('agents.aiError.limit', { name });
    // 받는 쪽이 글이 아니라 코드로 알아보게: code 'ai_limit', 풀리는 때(epoch ms)는 아는 경우만 resetAt.
    if (e && typeof e === 'object' && e.code !== 'stopped') {
      if (e.code !== 'ai_limit') e.kind = e.code;
      e.code = 'ai_limit';
      if (when) e.resetAt = nextAt(when);
    }
    return text;
  }
  if (/log ?in|unauthor|authenticat|credential|\b401\b|OAuth|api key/i.test(raw)) return say('agents.aiError.login', { name });
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|network|fetch failed|socket hang up|connection (error|refused|reset)|timed? ?out|overloaded|\b(502|503|529)\b/i.test(raw)) {
    return say('agents.aiError.network', { name });
  }
  // 모르는 오류: 이미 우리말로 쓴 안내(앱이 쓴 글)면 그대로 두고, 그 밖의 원문이면 안내 뒤에 한 줄로 붙입니다.
  // (부르는 쪽이 앞에 "작업을 끝내지 못했어요."를 붙이므로 여기서는 까닭만 적습니다.)
  const detail = message.replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!detail) return say('agents.aiError.unfinished', { name });
  return e?.own || /[가-힣]/.test(detail) ? { text: detail } : say('agents.aiError.relay', { name, detail }); // hangul-ok: 한국어로 쓴 안내인지 알아보는 정규식(데이터)
}

/** 옛 한국어 한도 안내 글("… 오후 2:40 이후에 다시 할 수 있어요")에서 풀리는 때를 읽습니다: { limitWhen: '14:40', limitUntil: ms }. 모르면 {}. */
// hangul-ok-start: 코드(ai_limit·resetAt)가 생기기 전의 한국어 안내 글을 읽는 정규식(데이터)
export function limitTime(message, now = Date.now()) {
  const m = /(오전|오후)?\s*(\d{1,2}):(\d{2})\s*이후/.exec(String(message || ''));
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
export const stoppedBy = (signal) => signal?.reason === 'user' || signal?.reason === 'quit';

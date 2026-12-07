// AI 실행부(Claude·Codex)가 낸 오류를 사용자가 할 일을 알 수 있는 우리말로 바꿉니다(순수 함수. 시험: test/aiError.test.mjs).
// 흔한 경우(실행 못 함, 사용 한도, 로그인 안 됨, 네트워크)는 영어 원문을 보여 주지 않고, 모르는 오류만 원문을 뒤에 붙입니다.
import { shortAiName } from './agentPlatforms.mjs';

// "resets 12:20pm", "resets at 3pm", "try again at 14:05" 같은 말에서 한도가 풀리는 시각을 읽습니다. 없으면 빈 글자.
function resetTime(raw) {
  const m = /(?:resets?|try again)\s*(?:at|in)?\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?(?![\d:])/i.exec(raw);
  if (!m || (!m[2] && !m[3])) return '';
  const hour = Number(m[1]);
  const minute = m[2] || '00';
  if (hour > 23 || Number(minute) > 59) return '';
  if (!m[3]) return `${hour}:${minute}`;
  return `${m[3].toLowerCase() === 'am' ? '오전' : '오후'} ${hour % 12 || 12}:${minute}`;
}

/**
 * @param {Error|string} e AI 실행부가 낸 오류. friendly 표시가 있으면 이미 우리말 안내이므로 그대로 씁니다.
 * @param {string} ai 그 방에서 쓰는 AI(대화로 쓰는 플랫폼 id 모두)
 */
export function friendlyAiError(e, ai) {
  const name = shortAiName(ai) || 'AI';
  const message = typeof e === 'string' ? e : String(e?.message ?? '');
  if (e?.friendly) return message;
  // stderr에는 다른 세션의 경고도 남습니다. 이 차례에서 받은 공급자 오류만 분류합니다.
  // code 가 ai_limit 로 덮이기 전의 원래 code 는 kind 에 남아, 같은 오류를 다시 분류해도 같은 답이 나옵니다.
  // 공급자가 준 원문(providerMessage)이 있으면 앱 문장이 아니라 그 원문으로 분류합니다(Codex 차례 실패, Claude 끝내지 못함).
  const provider = (e?.code === 'codex_turn' || e?.kind === 'codex_turn' || e?.own) && e.providerMessage ? String(e.providerMessage) : '';
  // 앱이 직접 쓴 오류(설치 안내용 missing 과 공급자 원문을 담은 것 제외)는 글에 어떤 낱말이 있든 그대로 보여 줍니다.
  if (e?.own && !provider && e.code !== 'missing' && message.trim()) return message.replace(/\s+/g, ' ').trim().slice(0, 300);
  const raw = provider || message;
  if (/model_not_found|unsupported_model|\bmodel\b[^\n]{0,160}\b(?:not supported|unsupported|not available|not found|does not exist)\b/i.test(raw)) {
    return `${name}에서 이 모델을 사용할 수 없어요. 모델 메뉴에서 다시 선택해 주세요.`;
  }
  if (e?.code === 'missing' || /failed to launch|ENOENT|spawn|command not found|executable.*not found|설치되어 있지/i.test(raw)) return `${name}를 실행하지 못했어요. 설치를 확인해 주세요.`;
  if (/rate.?limit|usage limit|session limit|hit your [a-z0-9 -]*limit|limit reached|quota|too many requests|\b429\b/i.test(raw)) {
    const when = resetTime(raw);
    const text = `${name} 사용 한도에 걸렸어요. ${when ? `${when} 이후에 다시 할 수 있어요.` : '한도가 풀린 뒤 다시 시도해 주세요.'}`;
    // 받는 쪽이 글이 아니라 코드로 알아보게: code 'ai_limit', 풀리는 때(epoch ms)는 아는 경우만 resetAt.
    if (e && typeof e === 'object' && e.code !== 'stopped') {
      if (e.code !== 'ai_limit') e.kind = e.code;
      e.code = 'ai_limit';
      const until = limitTime(text).limitUntil;
      if (until) e.resetAt = until - 60e3;
    }
    return text;
  }
  if (/log ?in|unauthor|authenticat|credential|\b401\b|OAuth|api key/i.test(raw)) return `${name} 로그인이 필요해요. ${name} 앱이나 터미널에서 로그인한 뒤 다시 시도해 주세요.`;
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|network|fetch failed|socket hang up|connection (error|refused|reset)|timed? ?out|overloaded|\b(502|503|529)\b/i.test(raw)) {
    return `${name}에 연결하지 못했어요. 인터넷 연결을 확인하고 잠시 뒤에 다시 시도해 주세요.`;
  }
  // 모르는 오류: 이미 우리말로 쓴 안내면 그대로 두고, 영어 원문이면 우리말 안내 뒤에 한 줄로 붙입니다.
  // (부르는 쪽이 앞에 "작업을 끝내지 못했어요."를 붙이므로 여기서는 까닭만 적습니다.)
  const detail = message.replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!detail) return `${name} 작업을 끝내지 못했어요.`;
  return e?.own || /[가-힣]/.test(detail) ? detail : `${name}가 알려 준 오류를 그대로 옮겨요: ${detail}`;
}

/** 한도 안내 글("… 오후 2:40 이후에 다시 할 수 있어요")에서 풀리는 때를 읽습니다: { limitWhen: '14:40', limitUntil: ms }. 모르면 {}. */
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

/** 사람이 멈췄거나(user) 앱을 끄거나 업데이트하면서 멈춘(quit) 일인지: 실패로 세지 않고 "멈춤"으로 다룹니다. */
export const stoppedBy = (signal) => signal?.reason === 'user' || signal?.reason === 'quit';

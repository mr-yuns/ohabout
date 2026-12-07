import { fence, oneLineName } from './prompts.mjs';
import { activityBlocks, withoutActivity } from '../core/activityRequest.mjs';
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';

export const REWRITE_STYLES = Object.freeze({
  short: '짧게', // hangul-ok: AI-facing prompt / instruction
  polite: '정중하게', // hangul-ok: AI-facing prompt / instruction
  question: '질문 형태로', // hangul-ok: AI-facing prompt / instruction
});

const MAX_TEXT = 20_000;
const MENTION = /@[\p{L}\p{N}_-]+/gu;

export function rewritePrompt(text, style) {
  const body = validateRewriteInput(text, style);
  const instruction = REWRITE_STYLES[style];
  return [
    '담당자가 보낼 메시지를 다듬어 주세요.', // hangul-ok: AI-facing prompt / instruction
    `목표: ${instruction}.`, // hangul-ok: AI-facing prompt / instruction
    '결과에는 다듬은 메시지 본문만 출력하세요. 설명, 따옴표, 머리말, 목록 표시는 넣지 마세요.', // hangul-ok: AI-facing prompt / instruction
    '원문의 사실·수치·이름·링크·@멘션을 바꾸거나 빠뜨리지 마세요. 새로운 사실을 만들지 마세요.', // hangul-ok: AI-facing prompt / instruction
    fence(`원문:\n${body}`, 'room_message'), // hangul-ok: AI-facing prompt / instruction
  ].join('\n\n');
}

export function validateRewriteInput(text, style) {
  if (typeof text !== 'string' || !text.trim()) throw localError(t('main.rewrite.theresNothingPolish'));
  if (text.length > MAX_TEXT) throw localError(t('main.rewrite.textPolishTooLong'));
  if (!Object.hasOwn(REWRITE_STYLES, style)) throw localError(t('main.rewrite.polishingStyleIsntValid'));
  return text.trim();
}

export function validateRewriteResult(original, result) {
  const source = validateRewriteInput(original, 'short');
  if (typeof result !== 'string' || !result.trim()) throw localError(t('main.rewrite.couldntPolishMessageTry'));
  // 다듬은 글에 AI가 투표·사다리 블록(```ohabout-activity)을 붙였으면 뺍니다(입력칸에 JSON 이 들어가 그대로 보내지지 않게).
  // 원문에 블록이 있었으면 사람이 쓴 것이라 그대로 둡니다.
  const output = (activityBlocks(source).length ? result : withoutActivity(result)).trim();
  if (!output) throw localError(t('main.rewrite.couldntPolishMessageTry'));
  if (output.length > MAX_TEXT) throw localError(t('main.rewrite.polishedMessageTooLong'));
  const sourceMentions = source.match(MENTION) || [];
  const missing = sourceMentions.find((mention) => !output.includes(mention));
  if (missing) throw localError(t('main.rewrite.mentionOriginalMissingPolished', { oneLineName: oneLineName(missing, 80) }));
  return output;
}


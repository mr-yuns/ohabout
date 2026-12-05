import { fence, oneLineName } from './prompts.mjs';
import { activityBlocks, withoutActivity } from '../core/activityRequest.mjs';

export const REWRITE_STYLES = Object.freeze({
  short: '짧게',
  polite: '정중하게',
  question: '질문 형태로',
});

const MAX_TEXT = 20_000;
const MENTION = /@[\p{L}\p{N}_-]+/gu;

export function rewritePrompt(text, style) {
  const body = validateRewriteInput(text, style);
  const instruction = REWRITE_STYLES[style];
  return [
    '담당자가 보낼 메시지를 다듬어 주세요.',
    `목표: ${instruction}.`,
    '결과에는 다듬은 메시지 본문만 출력하세요. 설명, 따옴표, 머리말, 목록 표시는 넣지 마세요.',
    '원문의 사실·수치·이름·링크·@멘션을 바꾸거나 빠뜨리지 마세요. 새로운 사실을 만들지 마세요.',
    fence(`원문:\n${body}`, 'room_message'),
  ].join('\n\n');
}

export function validateRewriteInput(text, style) {
  if (typeof text !== 'string' || !text.trim()) throw new Error('다듬을 내용이 비어 있어요.');
  if (text.length > MAX_TEXT) throw new Error('다듬을 내용이 너무 길어요.');
  if (!Object.hasOwn(REWRITE_STYLES, style)) throw new Error('문장 다듬기 방식이 맞지 않아요.');
  return text.trim();
}

export function validateRewriteResult(original, result) {
  const source = validateRewriteInput(original, 'short');
  if (typeof result !== 'string' || !result.trim()) throw new Error('문장을 다듬지 못했어요. 다시 시도해 주세요.');
  // 다듬은 글에 AI가 투표·사다리 블록(```ohabout-activity)을 붙였으면 뺍니다(입력칸에 JSON 이 들어가 그대로 보내지지 않게).
  // 원문에 블록이 있었으면 사람이 쓴 것이라 그대로 둡니다.
  const output = (activityBlocks(source).length ? result : withoutActivity(result)).trim();
  if (!output) throw new Error('문장을 다듬지 못했어요. 다시 시도해 주세요.');
  if (output.length > MAX_TEXT) throw new Error('다듬은 문장이 너무 길어요.');
  const sourceMentions = source.match(MENTION) || [];
  const missing = sourceMentions.find((mention) => !output.includes(mention));
  if (missing) throw new Error(`원문의 ${oneLineName(missing, 80)} 멘션이 다듬은 문장에서 빠졌어요.`);
  return output;
}


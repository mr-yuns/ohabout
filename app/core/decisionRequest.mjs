import { replaceSpans } from './blockTags.mjs';
import { i18nFor, LOCALES, packsVersion } from './i18n/index.mjs';

// The section headings in every shipped language. Built on first use, and again after a language pack arrives
// (screens load dictionaries on demand, so a pack can come in after this file is read).
const headingSets = new Map();
let headingAt = -1;
const headings = (key) => {
  if (headingAt !== packsVersion()) { headingSets.clear(); headingAt = packsVersion(); }
  if (!headingSets.has(key)) headingSets.set(key, [...new Set(LOCALES.map((locale) => i18nFor(locale).t(`chat.shareBox.${key}`).toLowerCase()))]);
  return headingSets.get(key);
};

// Whether a reviewed answer can still be posted as the reply to this question: it must be an open decision question for me, readable, and unchanged since the review.
// The Mac share box, the phone sheet and the sender all ask the same thing.
export function answerableQuestion(question, { roomId, meId, review }) {
  const mine = question?.targetUserId === meId || (question?.meta?.targets || []).some((target) => target.userId === meId);
  return !!question && question.roomId === roomId && question.id === review?.questionId && !!question.body?.trim() && question.kind === 'question'
    && !!question.meta?.needsDecision && !question.meta.consult && !question.meta.closed && !question.meta.closedByServer
    && !question.deleted && !question.locked && !question.concealed && !question.blockedByViewer && mine
    && Number.isSafeInteger(review?.questionRev) && (question.bodyRev ?? 0) === review.questionRev;
}

// Only waiting for its key: the text, the person it asks and the decision mark are not readable yet, so read again instead of calling it changed.
export const waitingQuestion = (question, { roomId, meId, review }) => question?.locked === 'waiting'
  && answerableQuestion({ ...question, locked: false, body: '-', targetUserId: meId, meta: { ...question.meta, needsDecision: true } }, { roomId, meId, review });

const HEADING = /^ {0,3}(#{1,6})\s(.+)$/;
const headingText = (s) => s.trim().replace(/(?<!#)#+$/, '').trimEnd() || s.trim().slice(0, 1); // the closing #s are not part of the title
const BOLD_LINE = /^ {0,3}(\*\*|__)(.+?)\1\s*(?:[::]\s*)?$/; // a line that is only bold text, used as a heading
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** Every section of the answer: { title, bold, text }, up to the next heading of the same or a higher level. Headings inside code are not headings. bold: also take lines that are only bold text (they rank below every real heading and never end a section). */
function sectionsOf(answer, { bold = false } = {}) {
  const lines = String(answer ?? '').split(/\r?\n/);
  const heads = [];
  let code = null;
  for (let i = 0; i < lines.length; i++) {
    const fence = FENCE.exec(lines[i])?.[1];
    if (fence) {
      if (!code) code = fence;
      else if (fence[0] === code[0] && fence.length >= code.length) code = null;
      continue;
    }
    if (code) continue;
    const title = HEADING.exec(lines[i]);
    const strong = !title && bold ? BOLD_LINE.exec(lines[i]) : null;
    if (title || strong) heads.push({ line: i, level: title ? title[1].length : 7, title: (title ? headingText(title[2]) : strong[2]).toLowerCase() });
  }
  return heads.map((h, n) => ({
    title: h.title, bold: h.level === 7,
    text: lines.slice(h.line + 1, heads.slice(n + 1).find((next) => next.level < 7 && next.level <= h.level)?.line).join('\n').trim(),
  }));
}

// The workspace may suggest a question for another person at the end of its answer.
// Share only that section by default. Without one, the sender writes a question.
export const decisionRequestDraft = (answer) => sectionsOf(answer).find(({ title }) => headings('requestHeading').includes(title))?.text || '';

const bare = (title) => replaceSpans(title.replace(/[*_`]/g, ''), /(?:(?<!\s)\s+)?[((]/g, /[))]\s*/g, () => ' ').replace(/(?<![\s::])[\s::]+$/, '').trim();
/** Remove the quote marks or the code fence when it wraps the whole text. Anything outside the wrapper, or a block in a real language, stays as written. */
function unwrap(text) {
  const lines = text.split('\n');
  if (lines.every((line) => !line.trim() || /^ {0,3}>/.test(line))) return lines.map((line) => line.replace(/^ {0,3}> ?/, '')).join('\n').trim();
  const [, fence, lang] = /^(`{3,}|~{3,})\s*(\S*)\s*$/.exec(lines[0]) || [];
  const closes = (line) => line.trim().startsWith(fence) && !line.trim().replaceAll(fence[0], '');
  if (!fence || !/^(|md|markdown|text|txt)$/i.test(lang) || lines.findIndex((line, i) => i > 0 && closes(line)) !== lines.length - 1) return text;
  return lines.slice(1, -1).join('\n').trim();
}
/**
 * The part of a review the agent wrote to be sent as the reply. The rest is analysis for the person who asked for the review, so it is never filled in. '' when there is no draft.
 * The heading itself first, then one that ends with it ("Draft reply" in "For Alex: draft reply"), never one that goes on ("Reasons for ..." after it); a real heading before a bold line; the last of several.
 * The section is never cut at a quote, code, a rule (---) or a bold line: the person sees extra words before sending, but not a condition that is missing.
 */
export function decisionReplyDraft(answer) {
  const names = headings('replyHeading');
  const found = sectionsOf(answer, { bold: true }).filter(({ text }) => text).map((s) => ({ ...s, title: bare(s.title) }));
  const exact = found.filter(({ title }) => names.includes(title));
  const list = exact.length ? exact : found.filter(({ title }) => names.some((h) => title.endsWith(h)));
  return unwrap((list.findLast(({ bold }) => !bold) || list.at(-1))?.text || '');
}

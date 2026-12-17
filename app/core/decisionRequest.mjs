import { i18nFor, LOCALES, packsVersion } from './i18n/index.mjs';

// The request heading in every shipped language. Built on first use, and again after a language pack arrives
// (screens load dictionaries on demand, so a pack can come in after this file is read).
let headingSet = null;
let headingAt = -1;
const headings = () => {
  if (!headingSet || headingAt !== packsVersion()) {
    headingSet = new Set(LOCALES.map((locale) => i18nFor(locale).t('chat.shareBox.requestHeading').toLowerCase()));
    headingAt = packsVersion();
  }
  return headingSet;
};

// The workspace may suggest a question for another person at the end of its answer.
// Share only that section by default. Without one, the sender writes a question.
export function decisionRequestDraft(answer) {
  const lines = String(answer ?? '').split(/\r?\n/);
  let from = -1, level = 0, code = null;
  for (let i = 0; i < lines.length; i++) {
    const fence = /^ {0,3}(`{3,}|~{3,})/.exec(lines[i])?.[1];
    if (fence) {
      if (!code) code = fence;
      else if (fence[0] === code[0] && fence.length >= code.length) code = null;
      continue;
    }
    if (code) continue;
    const title = /^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/.exec(lines[i]);
    if (!title) continue;
    if (from >= 0 && title[1].length <= level) return lines.slice(from,i).join('\n').trim();
    if (headings().has(title[2].toLowerCase())) { from = i + 1; level = title[1].length; }
  }
  return from < 0 ? '' : lines.slice(from).join('\n').trim();
}

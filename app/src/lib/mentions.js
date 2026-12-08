// 전체 언급(@ALL): 이 방의 모든 사람을 부릅니다(시험: test/mentionAll.test.mjs).
// 본문은 잠겨 있어 서버가 읽을 수 없으므로, 보내는 쪽이 meta.mentionAll 로 알리고 읽는 쪽이 mentionAll || mentions.includes(나) 로 판단합니다.
import { t } from '../../core/i18n/index.mjs';

// 목록에 맨 위로 보여 주는 항목. 1:1 대화에서는 보이지 않습니다.
export const MENTION_ALL = { all: true, userId: 'all', name: 'ALL', get role() { return t('chat.mention.allRole'); } };
const ALIASES = ['all', '전체', '모두']; // hangul-ok: phase 3.3 (parses Korean @-aliases)

/** `@` 뒤에 친 글자(query)로 걸러지는지: all·ALL·전체·모두 의 앞부분이면 맞습니다. */
export function matchesMentionAll(query) {
  const key = String(query || '').toLowerCase();
  return ALIASES.some((a) => a.startsWith(key));
}

// 앞은 낱말의 일부가 아니고(메일 주소의 a@all.com 같은 것 제외), 뒤는 낱말이 이어지지 않는 @ALL·@전체·@모두 (영문은 대소문자 무시).
// 한글 조사는 한두 개까지 붙여 써도("@전체에게", "@모두가", "@전체에게는") 전체 언급으로 봅니다. 조사가 아닌 글자("@전체회의", "@ALLY")는 낱말이 이어진 것이라 아닙니다.
const JOSA = '(?:에게서?|한테서?|께서?|이랑|에서|으로|부터|까지|보다|처럼|이|가|은|는|을|를|도|만|의|와|과|랑|로|에|들)'; // hangul-ok: phase 3.3 (parses Korean message bodies)
export const MENTION_ALL_SOURCE = `(?<![\\p{L}\\p{N}_@])@(?:[Aa][Ll][Ll]|전체|모두)(?:(?![\\p{L}\\p{N}_])|(?=${JOSA}{1,2}(?![\\p{L}\\p{N}_])))`; // hangul-ok: phase 3.3 (parses Korean message bodies)

// 작성 중인 글과 보낸 글 모두 같은 이름을 같은 길이로 강조합니다.
export function mentionSource(names = [], includeAll = true) {
  const escaped = [...new Set(names.filter(Boolean))].sort((a, b) => b.length - a.length)
    .map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const people = escaped.length ? `(?<![\\p{L}\\p{N}_@])@(?:${escaped.join('|')})` : '';
  return [people, includeAll && MENTION_ALL_SOURCE].filter(Boolean).join('|');
}

// 입력창은 Markdown 원문을 그대로 보여 줍니다. 코드와 URL 안의 @는 색칠하지 않습니다.
export function draftMentionRanges(text, source) {
  if (!source || !text.includes('@')) return [];
  const literal = /^[ \t]*`{3}[^\n]*[\s\S]*?(?:^[ \t]*`{3,}[^\n]*|(?![\s\S]))|`[^`\n]+`|https?:\/\/[^\s]+/mu;
  const token = new RegExp(literal.source + '|(' + source + ')', 'gmu');
  const ranges = [];
  for (const match of text.matchAll(token)) {
    if (match[1]) ranges.push([match.index, match.index + match[0].length]);
  }
  return ranges;
}

/** 본문에 전체 언급이 있는지. */
export function hasMentionAll(text) {
  return new RegExp(MENTION_ALL_SOURCE, 'u').test(String(text || ''));
}

/** 이 글이 나를 부른 글인지(내가 쓴 글은 아님): 내 이름으로 부름 또는 전체 언급. */
export function mentionsMe(meta, userId, authorId) {
  if (authorId !== undefined && authorId === userId) return false;
  return (meta?.mentions || []).includes(userId) || meta?.mentionAll === true;
}

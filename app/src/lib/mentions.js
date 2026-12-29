// 전체 언급(@ALL): 이 방의 모든 사람을 부릅니다(시험: test/mentionAll.test.mjs).
// 본문은 잠겨 있어 서버가 읽을 수 없으므로, 보내는 쪽이 meta.mentionAll 로 알리고 읽는 쪽이 mentionAll || mentions.includes(나) 로 판단합니다.
import { t } from '../../core/i18n/index.mjs';
import { botMentionNames } from '../../core/botName.mjs';
import { mentionPieces } from './mdInline.js';

// 목록에 맨 위로 보여 주는 항목. 1:1 대화에서는 보이지 않습니다.
export const MENTION_ALL = { all: true, userId: 'all', name: 'ALL', get role() { return t('chat.mention.allRole'); } };
const ALIASES = ['all', 'everyone', '전체', '모두']; // hangul-ok: phase 3.3 (parses Korean @-aliases)

/** `@` 뒤에 친 글자(query)로 걸러지는지: all·ALL·everyone(영어 목록에 보이는 이름)·전체·모두 의 앞부분이면 맞습니다. */
export function matchesMentionAll(query) {
  const key = String(query || '').toLowerCase();
  return ALIASES.some((a) => a.startsWith(key));
}

/** 전체 언급 낱말을 끝까지 쳤는지("@all"·"@전체"): 이름이 그 낱말로 시작하는 사람이 있어도 모두가 먼저예요. */
export const isMentionAll = (query) => ALIASES.includes(String(query || '').toLowerCase());

// 앞은 낱말의 일부가 아니고(메일 주소의 a@all.com 같은 것 제외), 뒤는 낱말이 이어지지 않는 @ALL·@Everyone·@전체·@모두 (영문은 대소문자 무시).
// 한글 조사는 한두 개까지 붙여 써도("@전체에게", "@모두가", "@전체에게는") 전체 언급으로 봅니다. 조사가 아닌 글자("@전체회의", "@ALLY")는 낱말이 이어진 것이라 아닙니다.
const JOSA = '(?:에게서?|한테서?|께서?|이랑|에서|으로|부터|까지|보다|처럼|이|가|은|는|을|를|도|만|의|와|과|랑|로|에|들)'; // hangul-ok: phase 3.3 (parses Korean message bodies)
export const MENTION_ALL_SOURCE = `(?<![\\p{L}\\p{N}_@])@(?:[Aa][Ll][Ll]|[Ee][Vv][Ee][Rr][Yy][Oo][Nn][Ee]|전체|모두)(?:(?![\\p{L}\\p{N}_])|(?=${JOSA}{1,2}(?![\\p{L}\\p{N}_])))`; // hangul-ok: phase 3.3 (parses Korean message bodies)

// 이름이 전체 언급 낱말로 시작하는 구성원("everyone", "Everyone Kim"): 그 이름이 전체 언급보다 먼저예요. 그 밖의 짧은 이름("Eve")은 "@Everyone" 을 가로채지 않아요.
// 목록에서 고를 때 넣는 "@ALL" 은 같은 이름의 구성원이 있어도 언제나 전체 언급입니다.
const overAll = (name) => name !== MENTION_ALL.name && ALIASES.some((a) => name.toLowerCase().startsWith(a));

/** 찾은 표기(@…)가 모두를 부르는 말인지. names 에 같은 이름이 있으면 그 사람·봇이에요. */
export const everyoneLabel = (label, names = []) => hasMentionAll(label) && (label.slice(1) === MENTION_ALL.name || !names?.includes(label.slice(1)));

/** 전체 언급 낱말로 시작하는 이름들: 사람(쓸 수 없게 된 사람도, 옛 글에 이름이 남음)·봇 호출 표기·서비스 봇. "@Everyone Kim" 을 모두로 읽지 않게 해요. */
export const everyoneNames = (members = [], svcBots = []) => [...members.flatMap((m) => [m.name, ...botMentionNames(m)]), ...svcBots.map((b) => b.name)].filter((n) => n && overAll(n));

/** 보낸 글의 전체 언급에 색을 칠할지: 모두를 부른 글과, 스레드에서 채널에도 보낸 사본(부르기는 답글이 했고 사본에는 표시가 없음). 1:1 은 빼요. */
export const showsMentionAll = (meta, dm = false) => !dm && (meta?.mentionAll === true || meta?.fromThread != null);

/** 이 글이 모두를 부르는지(보낼 때 meta.mentionAll). 말풍선에서 색이 칠해지는 자리만 세요(코드·주소 안은 아님). 두 앱이 같이 써요. */
export function callsEveryone(text, members = [], svcBots = []) {
  const body = String(text || '');
  const names = everyoneNames(members, svcBots);
  return draftMentionRanges(body, mentionSource(names)).some(([a, b]) => everyoneLabel(body.slice(a, b), names));
}

// 작성 중인 글과 보낸 글 모두 같은 이름을 같은 길이로 강조합니다.
export function mentionSource(names = [], includeAll = true) {
  const sorted = [...new Set(names.filter(Boolean))].sort((a, b) => b.length - a.length);
  const people = (list) => list.length && `(?<![\\p{L}\\p{N}_@])@(?:${list.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`;
  const short = people(sorted.filter((name) => !overAll(name)));
  // 모두를 부르지 않은 글의 "@Everyone" 도 "@Eve" 까지만 칠하지 않게, 짧은 이름은 그 자리를 비켜요
  return [people(sorted.filter(overAll)), includeAll ? MENTION_ALL_SOURCE : '', short && (includeAll ? short : `(?!${MENTION_ALL_SOURCE})${short}`)].filter(Boolean).join('|');
}

// 입력창은 Markdown 원문을 그대로 보여 줍니다. 코드·주소·링크 안의 @는 말풍선처럼 색칠하지 않습니다(lib/mdInline.js).
export function draftMentionRanges(text, source) {
  if (!source || !text.includes('@')) return [];
  const token = new RegExp(source, 'gu');
  return mentionPieces(text).flatMap(([from, to]) => [...text.slice(from, to).matchAll(token)].map((m) => [from + m.index, from + m.index + m[0].length]));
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

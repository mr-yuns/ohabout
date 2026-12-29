// 사람·봇·@ALL 멘션 자동완성의 계산(새 글 입력칸 Composer 와 글 고치기 입력칸 EditBox 가 같이 씀).
// 화면 없이 계산만 하므로 node 시험에서 바로 부릅니다(시험: test/mentionPick.test.mjs).
import { aiMentionCandidates, aiMentionPicks, bodyWithoutAiMentions, botMentionLabels, resolveAiMentions } from '../../electron/aiMentionText.mjs';
import { botMentionNames } from '../../core/botName.mjs';
import { MENTION_ALL, callsEveryone, everyoneNames, isMentionAll, matchesMentionAll } from './mentions.js';
import { t } from '../../core/i18n/index.mjs';

/** 커서 앞의 "@검색어"를 찾습니다. 빈칸이 든 검색어는 봇 이름("○○님의 봇"·빈칸이 든 별칭)을 치는 중일 때만 이어 봅니다. */
export function mentionAt(text, caret, members) {
  const before = text.slice(0, caret);
  const m = before.match(/(^|\s)@([^@\n]{0,80})$/);
  if (m && /\s/.test(m[2]) && !members.some(member => [member.name, ...botMentionNames(member)].some((name) => name.toLowerCase().startsWith(m[2].toLowerCase())))) return null;
  return m ? { start: caret - m[2].length - 1, query: m[2] } : null;
}

// 본문에서 부른 사람을 정합니다. 자동완성에서 고른 사람이 먼저이고, 직접 친 이름은 긴 이름부터 맞춥니다.
export function resolveMentions(body, picked, members) {
  body = bodyWithoutAiMentions(body, members);
  const ids = new Set();
  let rest = body;
  for (const p of picked) {
    if (!rest.includes(`@${p.name}`)) continue;
    ids.add(p.userId);
  }
  for (const name of new Set(picked.map((p) => p.name))) rest = rest.split(`@${name}`).join(' ');
  const names = [...new Set(members.map((m) => m.name))].sort((a, b) => b.length - a.length);
  for (const name of names) {
    if (!rest.includes(`@${name}`)) continue;
    for (const m of members) if (m.name === name) ids.add(m.userId);
    rest = rest.split(`@${name}`).join(' ');
  }
  return [...ids];
}

/**
 * @ 목록의 후보: 맨 위 @ALL(all 일 때), 사람(나 빼고, 이름·역할·직함으로 찾음), 부를 수 있는 봇(ai 일 때), 서비스 봇(svc) 순서입니다.
 * 친 글자로 이름이 시작하는 사람·봇이 있으면 그 줄들이 @ALL 보다 먼저예요("@eve" 뒤 Enter 가 모두를 부르지 않게). "@all" 처럼 끝까지 쳤으면 @ALL 이 먼저예요.
 * others: 나를 뺀 구성원, members: 나를 포함한 구성원(내 봇도 부를 수 있음).
 */
export function mentionCandidates({ query, members, others, all = false, ai = false, svc = [] }) {
  const key = String(query || '').toLowerCase();
  const list = [
    ...others.filter((m) => !m.disabled && `${m.name} ${m.role} ${m.title}`.toLowerCase().includes(key)).slice(0, 50),
    ...(ai ? aiMentionCandidates(members, query).slice(0, 50) : []),
    ...svc,
  ];
  if (!all || !matchesMentionAll(query)) return list;
  if (isMentionAll(query)) return [MENTION_ALL, ...list];
  const starts = (m) => !!key && [m.name, ...(m.aiMention ? botMentionNames(m) : [])].some((name) => name.toLowerCase().startsWith(key));
  return [...list.filter(starts), MENTION_ALL, ...list.filter((m) => !starts(m))];
}

/** 입력칸에서 색칠할 이름: 사람 이름과 봇 호출 표기(별칭·"○○님의 봇"·옛 "○○님의 AI"), 전체 언급과 헷갈리는 이름(everyoneNames). */
export const mentionNamesOf = (members, svcBots = []) => [...members.filter((m) => !m.disabled).map((m) => m.name), ...botMentionLabels(members), ...everyoneNames(members, svcBots)];

/** 스레드에서 쓴 글인지(채널에도 보낸 사본도). 스레드에서는 서비스 봇을 부르지 않아요 */
export const fromThread = (m) => !!m?.threadId || m?.meta?.fromThread != null;

/** 말풍선에서 칠할 이름: names 에 이 방에 둔 서비스 봇을 더해요(입력칸과 같음). 스레드에서 쓴 글이면 봇 이름은 칠하지 않고, 모두 부르기와 헷갈리는 이름만 통째로 봐요. 두 앱이 같이 써요. */
export const shownNames = (names, svcBots = [], thread = false) => (svcBots.length ? [...names, ...(thread ? everyoneNames([], svcBots) : svcBots.map((b) => b.name))] : names);

/** 글 고치기를 열 때: 그 글에서 이미 부른 사람·AI 를 자동완성에서 고른 것처럼 둡니다(동명이인 가운데 그 사람을 그대로 부르게). */
export function editMentionPicks(message, members) {
  const meta = message?.meta || {};
  const ids = Array.isArray(meta.mentions) ? meta.mentions : [];
  const picked = members.filter((m) => ids.includes(m.userId)).map((m) => ({ userId: m.userId, name: m.name }));
  const aiIds = Array.isArray(meta.aiMentions) ? meta.aiMentions : [];
  const pickedAi = aiIds.length ? aiMentionPicks(String(message?.body || ''), members, aiIds) : [];
  return { picked, pickedAi };
}

/** 봇을 부를 수 있는 글: 사람이 쓴 일반 채팅 글만(질문·봇이 쓴 글은 새 글과 같이 봇을 부르지 않음). */
export const aiCallable = (message) => message?.kind === 'chat' && !message.authorIsAi;

/**
 * 고친 글에서 부를 사람·AI·전체 언급을 정합니다(새 글 보내기와 같은 규칙).
 * 일반 채팅 글이면 aiMentions 를 늘 돌려줘(빈 목록이면 호출을 지움) 서버가 새 판에 맞게 다시 걸고,
 * 그 밖의 글은 aiMentions 를 싣지 않습니다. 부를 수 없는 AI 가 있으면 error 만 돌려줍니다.
 * svcBots: 이 방에 둔 서비스 봇(그 이름을 모두 부르기로 읽지 않게). text 는 입력칸의 글 그대로입니다(고른 AI 의 자리 pickedAi 가 이 글 기준). online: 방 서버에 붙어 있는지(끊겼으면 AI 를 부르지 않음).
 */
export function editMentions({ text, message, members, userId, dm = false, online = true, picked = [], pickedAi = [], svcBots = [] }) {
  const others = members.filter((m) => m.userId !== userId);
  const mentionAll = !dm && others.some((m) => !m.disabled) && callsEveryone(text, members, svcBots);
  if (!aiCallable(message)) {
    return { mentions: resolveMentions(text, picked, others), mentionAll };
  }
  const ai = resolveAiMentions(text, members, pickedAi, { dm });
  if (!online && ai.ids.length) return { error: t('chat.mention.offline') };
  if (ai.error) return { error: ai.error };
  return {
    mentions: resolveMentions(ai.question, picked, others),
    mentionAll,
    aiMentions: [...new Set(ai.ids)],
  };
}

/**
 * 글 고치기 요청(PATCH /api/rooms/:id/messages/:mid)의 본문. picks 는 editMentions 의 결과입니다.
 * picks 가 없으면(예전 호출) 지금처럼 본문의 @ALL 만 보고, 부른 사람·AI 는 싣지 않습니다(서버가 사람은 그대로 두고 AI 호출은 지움).
 */
export function editRequest(message, body, picks = null, dm = false) {
  return {
    body, expectedBodyRev: message.bodyRev,
    mentionAll: (picks ? !!picks.mentionAll : callsEveryone(body)) && !dm,
    ...(Array.isArray(picks?.mentions) ? { mentions: picks.mentions } : {}),
    ...(Array.isArray(picks?.aiMentions) ? { aiMentions: picks.aiMentions } : {}),
    ...(picks?.aiFiles === false ? { aiFiles: false } : {}),
  };
}

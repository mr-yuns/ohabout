// 사람 멘션과 따로, 대화의 특정 구성원의 봇을 부르는 표기입니다(docs/features.md "봇").
// 새 표기는 "@별칭"이나 "@○○님의 봇"이고, 옛 앱의 "@○○님의 AI"도 알아봐요(이름 규칙은 core/botName.mjs). 멘션은 글자가 아니라 사람 번호로 이어요(meta.aiMentions).
import { botMentionNames, botMentionToken, botNameOf, defaultBotName, withJosa } from '../core/botName.mjs';
import { roomKind, thisRoom } from '../core/roomTerms.mjs';
import { t } from '../core/i18n/index.mjs';

/** 이 사람의 봇 이름(별칭, 없으면 "○○님의 봇") */
export const aiMentionLabel = member => botNameOf(member);

export const aiMentionStatus = (member) => {
  const value = member?.aiMentionStatus;
  return value === 'online' || value === 'busy' ? value : 'offline';
};

const mentionLabel = (status) => t(`main.aiMentionText.status.${status}`);
/** 봇 호출 상태 글. meId 를 주면 "다른 사람이 내 봇 부르기"를 꺼 둔 남의 봇은 '호출 받지 않음'이에요. */
export const aiMentionStatusLabel = (member, meId = null) => (othersOff(member, meId) ? t('main.aiMentionText.status.off') : mentionLabel(aiMentionStatus(member)));
// 남이 부를 수 없는 봇: 주인이 이 대화에서 "다른 사람이 내 봇 부르기"를 꺼 둠(서버 구성원 줄 botOthersOff). 내 봇은 늘 부를 수 있어요.
const othersOff = (member, meId) => !!member?.botOthersOff && meId !== null && member.userId !== meId;
const configured = member => !member.disabled && member.ai && member.ai !== 'none';
const connected = member => configured(member) && aiMentionStatus(member) !== 'offline';

/** @ 목록의 봇 후보: 부를 수 있는 봇(남이 부르기를 꺼 둔 남의 봇은 빼요). 이름·별칭으로 찾고, 넣을 표기는 mentionName 이에요. */
export function aiMentionCandidates(members, query = '', meId = null) {
  const needle = query.toLowerCase();
  return members.filter(member => connected(member) && !othersOff(member, meId)
      && [botNameOf(member), defaultBotName(member.name), member.name].some((name) => name.toLowerCase().includes(needle)))
    .map(member => ({ ...member, aiMention: true, mentionName: botMentionToken(member) }));
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * 글 속 봇 호출 표기를 찾아요. picks(@ 목록에서 고른 자리)가 있으면 그 자리를 먼저 맞춰요:
 * 고른 자리의 글이 고른 봇의 표기(별칭·기본 이름·옛 표기) 그대로면, 그 자리는 고른 사람의 봇이에요(다른 표기 규칙이 같은 자리를 다른 사람으로 읽지 않게).
 */
function mentionTokens(text, members, picks = null) {
  const masked = text.replace(/```[\s\S]*?(?:```|$)|`[^`\n]*(?:`|(?=\n)|$)|https?:\/\/[^\s]+/g, part => ' '.repeat(part.length));
  const found = [];
  for (const pick of picks || []) {
    const { start, end } = pick;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start + 1 || masked[start] !== '@') continue;
    if (found.some((t) => t.start < end && start < t.end)) continue;
    // 고른 자리의 글이 고른 사람의 봇 표기(별칭·기본 이름·옛 표기) 가운데 하나여야 해요(아니면 그 선택은 쓰지 않음)
    const label = masked.slice(start + 1, end);
    const owners = members.filter((m) => m.userId === pick.userId && botMentionNames(m).includes(label));
    if (!owners.length) continue;
    found.push({ start, end, label, name: label, picked: true, members: owners });
  }
  // 1) "@○○님의 봇"·옛 "@○○님의 AI": 이름에 공백이 있을 수 있어요. 구성원의 실제 이름과 견주고, 탈퇴한 대상도 오류로 안내해요.
  const pattern = /(?<![\p{L}\p{N}_@])@([^@\n`]{1,80}?)님의 (?:봇|AI)(?![\p{L}\p{N}_])/gu; // hangul-ok: Korean-only josa argument of a dictionary sentence
  for (const match of masked.matchAll(pattern)) {
    const name = match[1];
    if (found.some((t) => t.start < match.index + match[0].length && match.index < t.end)) continue; // 고른 자리와 겹치면 고른 것이 앞서요
    found.push({ start: match.index, end: match.index + match[0].length, label: match[0].slice(1), name,
      members: members.filter(member => member.name === name) });
  }
  // 2) "@별칭": 지금 구성원의 별칭만 알아봐요(긴 것부터). 같은 이름의 사람이 있으면 목록에서 봇을 고른 것만 봇 호출로 봐요(ambiguous).
  const aliases = [...new Set(members.filter((m) => typeof m.botAlias === 'string' && m.botAlias.trim()).map((m) => m.botAlias.trim()))]
    .sort((a, b) => b.length - a.length);
  if (aliases.length) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}_@])@(${aliases.map(escapeRe).join('|')})(?![\\p{L}\\p{N}_])`, 'gu');
    for (const match of masked.matchAll(re)) {
      const start = match.index, end = start + match[0].length;
      if (found.some((t) => t.start < end && start < t.end)) continue;
      const alias = match[1];
      found.push({ start, end, label: alias, name: alias, alias: true,
        ambiguous: members.some((m) => m.name === alias), members: members.filter((m) => m.botAlias?.trim() === alias) });
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

// 수정된 구간과 겹친 선택은 버립니다. 같은 이름을 다시 입력해도 예전 선택을 가져오지 않습니다.
export function moveAiPicks(before, after, picks, edit = null) {
  if (!picks.length || (before === after && (!edit || edit.start === edit.end))) return picks;
  let left = 0;
  while (left < before.length && left < after.length && before[left] === after[left]) left++;
  if (edit) left = Math.min(left, edit.start);
  let right = before.length, tail = after.length;
  const end = edit ? Math.max(left, edit.end) : left;
  while (right > end && tail > left && before[right - 1] === after[tail - 1]) { right--; tail--; }
  const delta = after.length - before.length;
  return picks.flatMap(pick => pick.end <= left ? [pick] : pick.start >= right
    ? [{ ...pick, start: pick.start + delta, end: pick.end + delta }] : []);
}

// 고른 자리(pick)와 글 속 표기를 자리로 묶어요(글을 고치면 moveAiPicks 가 자리를 옮기고, 겹친 선택은 버려요).
// 고른 사람이 그 표기의 사람이 아니게 됐으면(나갔거나 이름이 바뀜) 아래에서 "부를 수 없어요"로 알려요(같은 이름의 다른 사람을 대신 부르지 않게).
const pickOf = (picks, token) => picks.find(p => p.start === token.start && p.end === token.end);

// 이미 부른 봇(ids)을 글 속 호출 표기 자리와 묶습니다. 글을 고칠 때 동명이인 가운데 앞서 고른 사람을 그대로 쓰게 합니다.
export function aiMentionPicks(text, members, ids = []) {
  return mentionTokens(text, members).flatMap(({ start, end, name, members: owners }) => {
    const owner = owners.find(member => ids.includes(member.userId));
    return owner ? [{ userId: owner.userId, name, start, end }] : [];
  });
}

/**
 * 글에서 봇 호출 표기를 빈칸으로 지웁니다(남은 글이 사람 멘션·질문이 돼요).
 * ownerId 를 주면(봇 주인의 앱이 받은 호출을 읽을 때) 그 사람의 봇을 부른 표기가 없으면 '' 를 돌려줘요.
 * picks 는 부르는 앱이 목록에서 고른 봇 자리예요: 같은 이름의 사람이 있는 별칭은 고른 것만 지워요(나머지는 사람 멘션으로 남김).
 */
export function bodyWithoutAiMentions(text, members, ownerId = null, picks = null) {
  const tokens = mentionTokens(text, members, picks).filter((t) => ownerId !== null || !t.ambiguous || (picks && pickOf(picks, t)));
  if (ownerId !== null && !tokens.some(token => token.members.some(member => member.userId === ownerId))) return '';
  return tokens.reduceRight((rest, { start, end }) =>
    rest.slice(0, start) + ' '.repeat(end - start) + rest.slice(end), text);
}

/**
 * 보낼 글에서 부를 봇을 정합니다. 목록에서 고른 자리(picks)가 먼저이고, 직접 친 표기는 그 이름의 사람이 한 명일 때만이에요.
 * meId: 나(남이 부르기를 꺼 둔 남의 봇을 거절하는 데 씀). 문제가 있으면 error 에 사람에게 보여 줄 까닭을 담고 ids 는 비워요.
 * dm: 보낼 방의 종류(room.dm, 까닭 글의 "이 채널"/"이 다이렉트 메시지", 모르면 "이곳", core/roomTerms.mjs)
 */
export function resolveAiMentions(text, members, picks = [], { meId = null, dm = null } = {}) {
  const ids = new Set();
  const tokens = mentionTokens(text, members, picks);
  let question = '', cursor = 0, error = '';
  for (const token of tokens) {
    const { start, end, label } = token;
    const pick = pickOf(picks, token);
    // 같은 이름의 사람이 있는 별칭을 목록에서 고르지 않고 쳤으면 사람 멘션으로 봐요(봇을 부르지 않음).
    if (token.ambiguous && !pick) continue;
    const available = token.members.filter(connected);
    const owner = pick ? available.find(m => m.userId === pick.userId) : token.members.length === 1 ? available[0] : null;
    if (owner && othersOff(owner, meId)) {
      error = t('main.aiMentionText.ownerOff', { name: owner.name, where: thisRoom(dm, '에서는'), kind: roomKind(dm) }); // hangul-ok: Korean-only josa argument of a dictionary sentence
      break;
    }
    if (!owner) {
      const set = token.members.filter(member => (!pick || member.userId === pick.userId) && configured(member));
      error = !pick && available.length && token.members.length > 1
        ? t('main.aiMentionText.severalBots', { label })
        : set.length ? t('main.aiMentionText.botResting', { name: botNameOf(set[0]), who: withJosa(botNameOf(set[0]), '이가'), where: thisRoom(dm, '에서'), kind: roomKind(dm) }) // hangul-ok: Korean-only josa argument of a dictionary sentence
          : t('main.aiMentionText.cantCall', { label });
      break;
    }
    ids.add(owner.userId);
    question += text.slice(cursor, start);
    cursor = end;
  }
  question = (question + text.slice(cursor)).trim();
  if (!error && ids.size && !question) error = t('main.aiMentionText.addMessage');
  return { ids: error ? [] : [...ids], question, error };
}

/** 본문 색칠에 쓸 봇 호출 표기 모두(별칭·기본 이름·옛 표기). 사람 이름과 함께 mentionSource 에 넘겨요. */
export const botMentionLabels = (members) => (members || []).filter((m) => !m.disabled && m.ai && m.ai !== 'none').flatMap(botMentionNames);

/**
 * 봇이 쓴 답에서 다른 구성원의 봇을 부른 표기를 찾아 그 주인 번호를 돌려줘요(봇끼리 부르기).
 * 사람이 쓰는 resolveAiMentions 와 달리 오류를 내지 않고 부를 수 있는 봇만 골라요(자기 봇·쉬는 봇·남이 부르기를 끈 봇·이름이 여럿인 표기는 뺌).
 * 서버가 같은 규칙으로 한 번 더 걸러요(대화 설정 "봇끼리 서로 부르기"·이어 부르기 상한).
 */
export function botCallsIn(text, members, selfId) {
  const ids = new Set();
  for (const token of mentionTokens(String(text || ''), members || [])) {
    if (token.ambiguous) continue;
    const owners = token.members.filter(connected);
    if (owners.length !== 1) continue;
    const owner = owners[0];
    if (owner.userId === selfId || othersOff(owner, selfId)) continue;
    ids.add(owner.userId);
  }
  return [...ids].slice(0, 10);
}

/**
 * 답장할 때 입력칸 앞에 넣을 @ 대상(2026-12-13 소유자 요청: 답변에 다시 답할 때 답한 사람·봇을 바로 부르기).
 * message: 답장하는 글(authorId·authorIsAi·kind), members: 방 구성원, meId: 나.
 * 사람 글이면 그 사람(나 자신·나간 사람은 빼요), 봇 글이면 그 사람의 봇(내 봇 포함, 남이 부르기를 꺼 둔 남의 봇과 봇을 끈 사람은 빼요).
 * 돌려주는 값: { bot, userId, name, token }(token 은 @ 뒤에 넣을 표기) 또는 null.
 */
export function replyMentionOf(message, members, meId = null) {
  if (!message || message.kind === 'system' || message.svcBot || message.svcName || message.authorSvc) return null;
  const member = (members || []).find((m) => m.userId === message.authorId);
  if (!member || member.disabled || member.left) return null;
  if (message.authorIsAi) {
    if (!configured(member) || othersOff(member, meId)) return null;
    return { bot: true, userId: member.userId, name: member.name, token: botMentionToken(member) };
  }
  if (meId !== null && member.userId === meId) return null;
  return { bot: false, userId: member.userId, name: member.name, token: member.name };
}

/**
 * replyMentionOf 의 대상을 입력칸 앞에 넣은 새 글. cur: 지금 글, picks: 고른 봇 자리(moveAiPicks 와 같은 모양).
 * 이미 글 속에 같은 @표기가 있으면 그대로 둬요(null). 봇이면 고른 봇 자리를 더해요(사람은 글 속 이름으로 찾아요).
 */
/** 자동으로 넣은 @표기를 사람이 손대지 않았는지: 입력칸이 그 @표기 하나뿐인가. */
export function replyMentionUntouched(cur, auto) {
  return !!auto?.token && String(cur || '').trim() === `@${auto.token}`;
}

/**
 * 답장 대상의 @표기를 입력칸 앞에 넣어요. prev 는 바로 전에 자동으로 넣은 대상이에요:
 * 입력칸이 그 @표기 하나뿐이면(손대지 않음) 쌓지 않고 새 대상으로 바꿔요.
 */
export function replyMentionInsert(cur, picks, target, prev = null) {
  if (!target?.token) return null;
  const swap = replyMentionUntouched(cur, prev);
  const text = swap ? '' : String(cur || '');
  const base = swap ? [] : (picks || []);
  const head = `@${target.token} `;
  if (text.includes(`@${target.token}`)) return null;
  const moved = base.map((p) => ({ ...p, start: p.start + head.length, end: p.end + head.length }));
  return {
    text: head + text,
    caret: head.length + text.length,
    picks: target.bot ? [...moved, { userId: target.userId, name: target.name, start: 0, end: target.token.length + 1 }] : moved,
  };
}

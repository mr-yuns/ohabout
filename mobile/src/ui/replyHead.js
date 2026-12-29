// 글쓴이 이름과 답장 머리(카카오톡처럼 말풍선 안 맨 위에 "○○에게 답장"·원문 한 줄)에 쓰는 말,
// 그리고 지금 받아 둔 글 범위 밖의 답장 원문을 한 번만 받아 두는 곳.
// 봇 글은 데스크톱과 같게 봇 이름(별칭, 없으면 "○○님의 봇")으로 씁니다(이름 규칙은 core/botName.mjs).
import { t as tNow } from '@core/i18n/index.mjs';
import { sourceEditedAfter } from '@app/lib/msgEdit.js';
import { mentionTarget } from '@app/lib/members.js';
import { activityPlainText } from '@core/activityRequest.mjs';
import { messageText } from '@core/l10n.mjs';
import { plainPreview } from '@core/notificationPreview.mjs';
import { authorLabelOf, botMentionNames, legacyBotAuthor } from '@core/botName.mjs';

/**
 * 글쓴이 표시 이름(봇 글이면 봇 이름). 글쓴이·대화 목록 미리보기·고른 메시지가 모두 이 말을 씁니다(Mac 과 같음).
 * person: 글쓴이의 구성원 줄(별칭을 보려고). 없으면 기본 이름 "○○님의 봇".
 */
export const authorOf = (m, person = null, t) => authorLabelOf(m, person, t);

/**
 * 본문에서 칠할 멘션 이름들: 구성원 이름과 그 사람의 봇을 부르는 표기(별칭·"○○님의 봇"·옛 "○○님의 AI").
 * 긴 이름이 먼저 맞으므로 "@○○님의 봇" 은 통째로 봇 멘션 하나로 칠해지고(파랑), 사람 이름만 부른 것이 나면 내 멘션(.me, 노랑)으로 칠해집니다.
 * Mac 은 이 글이 부른 봇(meta.aiMentions)만 더하지만, 폰은 모든 구성원의 봇 표기를 더해 봇이 쓴 글의 "@○○님의 봇" 도 나를 부른 것처럼 보이지 않게 합니다.
 * @param {Array<{ name: string, botAlias?: string }>} members 구성원 줄
 */
export function mentionNames(members) {
  const list = (members || []).filter((m) => m?.name);
  return [...new Set([...list.map((m) => m.name), ...list.flatMap(botMentionNames)])];
}
/** 없앤 옛 서비스 봇(예전 토큰 봇)이 쓴 옛 글인지(서버의 authorBot). Mac 과 같은 규칙(core/botName.mjs) */
export { legacyBotAuthor };

/** 본문의 @이름을 눌렀을 때의 구성원(Mac Message.jsx mentionProfile 과 같은 규칙): 봇 표기면 그 봇의 주인, 사람 이름이면 그 사람. 같은 이름이 둘이면 null(누구인지 모름). */
export function mentionPerson(name, members) {
  const owners = (members || []).filter((m) => botMentionNames(m).includes(name));
  return owners.length === 1 ? owners[0] : mentionTarget(name, members);
}

/**
 * 답장 머리의 두 줄과 누를 수 있는지: 굵은 "○○에게 답장" 과 원문 한 줄.
 * 원문을 아직 받지 못했으면(아주 지난 글이거나 받는 중·실패) "답장 · 답장한 원문 보기" 로 두고 누르면 원문으로 갑니다.
 * 지운 원문과 이 기기에 없는 원문(gone)은 누를 수 없습니다.
 * @param {object | null} target 원문(없으면 null)
 * @param {string} [locked] 원문이 잠겨 있으면 그 자리에 보일 말
 * @param {object} [reply] 이 답장 글. 답장을 쓴 뒤에 원문이 고쳐졌으면 edited 를 붙입니다(이름 옆 "원문이 수정됨", Mac 과 같게).
 * @param {object} [person] 원문 글쓴이의 구성원 줄(봇 글이면 별칭을 보려고)
 * @param {Function} [t] 보는 사람의 번역기(화면의 useT). 원문 한 줄을 그 언어로 그려요(번역 칸·게임 줄). 없으면 지금 언어
 * @returns {{ who: string, text: string, open: boolean, edited?: true }}
 */
export function replyHead(target, locked = '', reply = null, person = null, t = tNow) {
  if (!target) return { who: tNow('composer.unsentReply'), text: tNow('chat.msg.viewOriginal'), open: true };
  if (target.concealed) return { who: tNow('composer.unsentReply'), text: tNow('chat.msg.blocked'), open: true };
  if (target.locked === 'gone' && !target.deleted) return { who: tNow('composer.unsentReply'), text: tNow('time.deleted'), open: false };
  if (target.deleted) return { who: tNow('chat.msg.replyTo', { name: authorOf(target, person, tNow) }), text: tNow('time.deleted'), open: false };
  // 원문 한 줄: 투표·사다리 블록은 JSON 대신 "[투표 제안]"으로(core/activityRequest.mjs)
  // **굵게**·`코드` 같은 서식 기호는 빼고 글자만(채널 목록 미리보기와 같은 정리)
  const raw = locked ? '' : messageText(target, t);
  const text = locked || plainPreview(activityPlainText(raw, t)).replace(/\s+/g, ' ').trim().slice(0, 120) || (/!\[/.test(raw) ? tNow('chat.markdown.image') : ''); // 설명 없는 그림뿐인 글은 '그림'
  return { who: tNow('chat.msg.replyTo', { name: authorOf(target, person, tNow) }), text, open: true, ...(sourceEditedAfter(target, reply) ? { edited: true } : {}) };
}

/**
 * 이 글에 답장(인용)할 수 있는지: 방 본문의 글이고 지우거나 잠기지 않은 글(시스템 줄 제외).
 * 길게 눌러 여는 메뉴의 "답장(인용)"과 왼쪽으로 밀어 답장하기가 같이 씁니다. 스레드 화면에서는 답장하지 않습니다(부르는 쪽이 봄).
 */
export const replyable = (m) => !!m && !m.concealed && !m.threadId && !m.deleted && !m.locked && m.kind !== 'system';

// 로그인(방 연결)마다 따로 둡니다: 방 연결 → `${방}:${글}` → { promise, value }
const sources = new WeakMap();
const cacheOf = (room) => {
  let entry = sources.get(room);
  if (!entry || entry.epoch !== room.epoch || entry.blocks !== room.blockedUserIds) {
    entry = { epoch: room.epoch, blocks: room.blockedUserIds, cache: new Map() };
    sources.set(room, entry);
  }
  return entry.cache;
};

/** 이미 받아 둔 답장 원문(아직 없으면 undefined). 다시 그릴 때 깜빡이지 않게 씁니다. */
export const peekReplySource = (room, roomId, id) => cacheOf(room).get(`${roomId}:${id}`)?.value;

/**
 * 답장 원문 하나를 받습니다(방마다 글 하나에 한 번, 실패하면 다음에 다시 받음).
 * room.api 가 받은 글을 방 열쇠로 풀어 돌려줍니다.
 */
export function fetchReplySource(room, roomId, id) {
  const cache = cacheOf(room);
  const key = `${roomId}:${id}`;
  const hit = cache.get(key);
  if (hit) return hit.promise;
  const entry = {};
  entry.promise = Promise.resolve()
    .then(() => room.api('GET', `/api/rooms/${roomId}/messages/${id}`))
    .then((out) => (entry.value = out?.message || null));
  entry.promise.catch(() => { if (cache.get(key) === entry) cache.delete(key); });
  cache.set(key, entry);
  return entry.promise;
}

// 방 화면과 스레드 창에 그릴 줄을 만듭니다(순수 함수. 시험: test/roomItems.test.mjs).
//   · 내용이 어디에도 없는 글(locked 가 'gone')은 그리지 않습니다. 방 서버가 대화를 보관하기 전에 내용이 지워졌고
//     이 Mac 에 받아 둔 것도 없는 옛 글은 다른 메신저처럼 화면에 없는 것으로 둡니다(빈 줄도, 안내 문구도 없음).
//   · 남은 글 사이에 날짜 줄과 "여기부터 새 메시지" 줄을 끼워 넣습니다. 그 날의 글이 모두 없는 글이면 날짜 줄도 넣지 않고,
//     읽지 않은 첫 글이 없는 글이면 "여기부터 새 메시지" 줄은 그 뒤의 처음 보이는 글 앞에 둡니다(보이는 글이 없으면 넣지 않음).
//   · 같은 사람이 이어 쓴 글 묶기는 보이는 글끼리 봅니다. 풀지 못해 한 줄로 그리는 글(열쇠를 기다리는 중, 열 수 없는 글)과는 묶지 않습니다.
import { sameDay } from './format.js';
import { t } from '../../core/i18n/index.mjs';
import { stageLabelOf } from './stages.js';
import { systemLine } from '../../core/systemText.mjs';
import { isGone } from './locked.js';
import { plainPreview } from '../../electron/plainText.mjs';
import { authorLabelOf, svcNameField } from '../../core/botName.mjs';
import { messageText, previewFields, LAST_PREVIEW_MAX } from '../../core/l10n.mjs';
import { activityPlainText } from '../../core/activityRequest.mjs';

const PLAIN = ['chat', 'ai_note'];
export const replyTargetId = (m) => Number.isSafeInteger(m?.meta?.aiMentionReplyTo)
  ? m.meta.aiMentionReplyTo
  : m?.meta?.replyTo;
export const isChannelReply = m => m?.kind === 'chat' && !m.threadId && Number.isSafeInteger(replyTargetId(m)) && replyTargetId(m) > 0
  && (!m.authorIsAi || Number.isSafeInteger(m.meta?.aiMentionReplyTo))
  && !m.meta.direct && !m.meta.shared && !m.meta.outdatedQuestion && !m.locked && !m.deleted;
// 줄의 key: 내가 보낸 글은 보내는 중일 때 붙인 임시 식별자(cid)를 진짜 글이 된 뒤에도 그대로 써서, 같은 자리에서 깜빡이지 않고 바뀝니다(lib/outbox.js).
const rowKey = (m) => (m.cid ? `c:${m.cid}` : m.id);

/** 화면에 그리는 글만 남깁니다(이 Mac 에 없는 글을 뺌). */
export const shownMessages = (messages) => (messages || []).filter((m) => m && !isGone(m));

// 한 날짜·읽음 구간 안에서 이미 등장한 원문에만 붙입니다. 전송 대기 줄도 같은 cid로 한 번만 그립니다.
// nestReplies 가 false 면 답장도 원문 아래로 모으지 않고 받은 순서(시간순) 그대로 둡니다(카카오톡처럼 답장은 말풍선 안 머리로만 표시).
function appendMessages(items, messages, nestReplies = true) {
  const parents = new Map();
  const roots = [];
  for (const m of messages) {
    const parent = nestReplies && isChannelReply(m) ? parents.get(replyTargetId(m)) : null;
    const node = { m, depth: parent ? parent.depth + 1 : 0, children: [] };
    (parent ? parent.children : roots).push(node);
    if (Number.isSafeInteger(m.id) && !m.deleted && !m.locked && !m.threadId
        && ['chat', 'question', 'ai_draft', 'ai_note'].includes(m.kind)) parents.set(m.id, node);
  }
  let prev = null;
  const stack = roots.reverse();
  while (stack.length) {
    const { m, depth, children } = stack.pop();
    const grouped = !children.length && !!prev && PLAIN.includes(prev.kind) && PLAIN.includes(m.kind) && !prev.deleted && !m.deleted && !prev.locked && !m.locked
      && prev.authorId === m.authorId && prev.authorIsAi === m.authorIsAi && !m.meta?.replyTo && !m.meta?.shared
      // 서비스 봇 글은 같은 봇끼리만, 진행 카드는 늘 머리 줄을 따로(주인의 봇 글·다른 서비스 봇 글과 섞이지 않게)
      && (prev.meta?.svcBot?.id ?? null) === (m.meta?.svcBot?.id ?? null) && !m.meta?.svcBot?.run
      && new Date(m.createdAt) - new Date(prev.createdAt) < 5 * 60e3;
    items.push({ type: 'msg', key: rowKey(m), m, grouped, ...(depth ? { replyDepth: depth } : {}) });
    prev = isChannelReply(m) ? null : m;
    if (children.length > 1) children.sort((a, b) => new Date(a.m.createdAt) - new Date(b.m.createdAt) || (a.m.id ?? Infinity) - (b.m.id ?? Infinity));
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
}

/** 방 본문 표시 순서. 서버 순서의 원본은 읽음·페이지 요청에 그대로 사용합니다. */
export function buildItems(messages, marker = null, { nestReplies = true } = {}) {
  const shown = shownMessages(messages);
  const from = marker == null ? null : shown.find(m => m.id >= marker)?.id ?? null;
  const items = [];
  let segment = [];
  let last = null;
  for (const m of shown) {
    const day = !last || !sameDay(last.createdAt, m.createdAt);
    const unread = from !== null && m.id === from;
    if (day || unread) {
      appendMessages(items, segment, nestReplies);
      segment = [];
      if (day) items.push({ type: 'day', key: `day-${rowKey(m)}`, at: m.createdAt });
      if (unread) items.push({ type: 'new', key: 'new' });
    }
    last = m;
    // 원래 순서에서 바로 앞 판정 카드에 이미 나온 결과는 한 번만 보입니다.
    if (m.kind === 'decision' && segment.length && segment.at(-1).id === m.parentId) continue;
    segment.push(m);
  }
  appendMessages(items, segment, nestReplies);
  markStamps(items);
  return items;
}

// 같은 분(分)의 시각: 시간대 차이는 분 단위라 epoch 분으로 견줘도 화면에 보이는 "오전 11:05"와 같습니다.
const minuteOf = (at) => Math.floor(new Date(at).getTime() / 60e3);
/**
 * 묶음 안에서 같은 분에 이어 보낸 글은 맨 아래 글에만 시각을 늘 보입니다(stamp: true). 이슈 #7
 * 바로 다음 줄이 이 글에 이어진 글(grouped)이고 보낸 분이 같으면 시각은 그 아래 글로 넘깁니다.
 */
function markStamps(items) {
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.type !== 'msg') continue;
    const next = items[i + 1];
    it.stamp = !(next?.type === 'msg' && next.grouped && minuteOf(next.m.createdAt) === minuteOf(it.m.createdAt));
  }
}

/**
 * 스레드 창의 댓글 줄. 이 Mac 에 없는 댓글은 빼고, 앞 글(처음에는 원글)과 날짜가 달라지는 곳에 날짜 줄을 넣습니다.
 * 원글이 이 Mac 에 없는 글이면 원글은 그리지 않으므로, 첫 댓글 앞에는 날짜 줄을 넣지 않습니다.
 */
export function buildReplyItems(root, replies) {
  const items = [];
  let prev = root && !isGone(root) ? root : null;
  for (const m of shownMessages(replies)) {
    if (prev && !sameDay(prev.createdAt, m.createdAt)) items.push({ type: 'day', key: `d${rowKey(m)}`, at: m.createdAt });
    items.push({ type: 'msg', key: rowKey(m), m, grouped: false });
    prev = m;
  }
  return items;
}

/** 답장 인용·질문에 대한 답의 인용 대상: 이 Mac 에 없는 글이면 인용을 생략합니다(undefined). */
export const quotable = (target) => (target && !isGone(target) ? target : undefined);

/**
 * 실시간으로 온 새 글(내용 계층이 푼 글)로 방 목록의 마지막 글(r.last)을 만들어요(App.jsx 의 server:event 처리).
 * 받아 온 목록의 모양(content.mjs #preview)과 같이 body 는 한국어로 LAST_PREVIEW_MAX 자까지, 보는 사람 언어로 다시 그릴 재료(previewFields)를 함께 실어요.
 */
export function liveLast(data) {
  return { id: data.id, ...(Number.isSafeInteger(data.bodyRev) ? { bodyRev: data.bodyRev } : {}), authorId: data.authorId, authorName: data.authorName, authorIsAi: data.authorIsAi, ...svcNameField(data), ...(data.authorBotAlias ? { authorBotAlias: data.authorBotAlias } : {}), kind: data.kind,
    body: activityPlainText(String(data.body), t).replace(/\s+/g, ' ').slice(0, LAST_PREVIEW_MAX), createdAt: data.createdAt, ...(data.locked ? { locked: data.locked } : {}), ...previewFields(data) };
}

/**
 * (화면에서는 부르지 않음: Mac 목록 줄은 homeBoard.roomPreview 를 써요. 시험들이 이 규칙을 보려고 남겨 둠)
 * 방 목록의 마지막 글 미리보기에 쓸 글(Markdown 기호는 걷어 냄). 이 Mac 에 없는 글이면 비워 둡니다(빈 글자). 마지막 글이 아예 없으면 null.
 * 본문은 보는 사람 언어로(번역 칸·게임 줄, core/l10n.mjs messageText).
 */
export function lastPreview(last) {
  if (!last) return null;
  if (last.kind === 'system' && !isGone(last)) return systemLine(last, t, { name: last.authorName, stageLabel: (label) => stageLabelOf({ label }, t) }); // 안내 줄은 채팅 안과 같은 글
  return isGone(last) ? '' : `${authorLabelOf(last, { botAlias: last.authorBotAlias }, t)}: ${last.locked ? '' : plainPreview(messageText(last, t, LAST_PREVIEW_MAX))}`;
}

/**
 * 방을 끝까지 봤을 때(맨 아래, 창이 앞에 있음) 방 서버에 알릴 읽음 위치.
 * 이 Mac 에 없는 글은 화면에 그리지 않으므로, 그런 글에 걸린 안 읽음은 사람이 눌러서 지울 수 없습니다. 그래서 보이는 글을 끝까지 봤으면
 * 보이지 않는 글까지 읽은 것으로 칩니다.
 *   lastId   방 본문의 읽음 위치(이 Mac 에 없는 글이어도 받은 쪽의 마지막 글 번호까지)
 *   threads  원글이 이 Mac 에 없어 열 수 없는 스레드 가운데 안 읽은 댓글이 있는 것: 그 스레드의 마지막 댓글까지 읽음으로 알림
 *   all      보이는 글이 하나도 없고 더 불러올 것도 없는데 방 목록에 안 읽은 수가 남아 있음: 방 전체를 읽음으로 알림
 * @param {object} snap 방 내용 { me, messages, hasMore, hasNewer }
 * @param {number} unread 방 목록에 보이는 이 방의 안 읽은 수
 * @returns {{ lastId: number, threads: Array<{ rootId: number, lastId: number }>, all: boolean } | null} 알릴 것이 없으면 null
 */
export function readTarget(snap, unread = 0) {
  if (!snap?.me) return null;
  const messages = snap.messages || [];
  const lastId = messages[messages.length - 1]?.id || 0;
  const threads = messages.filter((m) => isGone(m) && m.thread?.unread > 0 && m.thread.lastId > 0).map((m) => ({ rootId: m.id, lastId: m.thread.lastId }));
  const all = !snap.hasMore && !snap.hasNewer && unread > 0 && shownMessages(messages).length === 0;
  return lastId || threads.length || all ? { lastId, threads, all } : null;
}

/** 빈 방 안내에 쓸 것: 방에 글이 있었지만 이 Mac 에서 볼 수 없는지(들어오기 전의 글, 이 Mac 에 받아 두지 않은 글). */
export function hiddenHistory(snap, roomRow = null) {
  const messages = snap?.messages || [];
  if (shownMessages(messages).length > 0) return false;
  // 받은 줄 가운데 이 Mac 에 없는 글이 있거나, 방 목록이 아는 마지막 글(또는 그 시각)이 있는데 받은 줄이 없으면(들어오기 전의 글) 볼 수 없는 지난 대화가 있는 방입니다.
  // 내 읽음 위치가 이미 있는데 받은 줄이 없는 것도 같습니다(방에 들어올 때 그때까지의 마지막 글 번호가 읽음 위치로 적힘).
  return messages.some(isGone) || !!roomRow?.last || (snap?.me?.lastReadId || 0) > 0;
}

/** 보이는 글이 하나도 없는 방의 안내 문구(제목 한 줄): 들어가지 않은 방은 "들어가면 보인다", 그 밖에는 빈 대화. */
export function emptyRoomText({ me }) {
  if (!me) return { title: t('room.empty.join') };
  return { title: t('room.empty.none') };
}

// 새 글이 왔을 때 그 방을 목록 위로 올릴지: 서버가 남기는 안내 줄(system: 들어옴·나감, AI 지침 바뀜)로는 올리지 않습니다.
export const bumpsRoom = (kind) => kind !== 'system';

/**
 * 긴 방을 열 때 첫 그림에 그릴 줄의 시작 위치(그 뒤의 줄만 먼저 그리고, 다음 프레임에 나머지를 위에 붙입니다).
 * 기억해 둔 방에 글이 많으면(오래 켜 두면 720건까지) 모든 줄을 한 번에 만드느라 방을 바꾼 첫 그림이 늦어집니다.
 * 보던 글(anchorId)·"여기부터 새 메시지" 줄·찾아간 글(focusId)이 첫 그림에 들어가게 그보다 pad 줄 앞에서 시작합니다. 줄이 적으면 0(모두).
 * @param {object[]} items buildItems 의 결과
 * @returns {number} 처음 그릴 줄의 번호
 */
export function firstWindow(items, { anchorId = null, focusId = null, limit = 150, pad = 20 } = {}) {
  const list = items || [];
  if (list.length <= limit + pad) return 0;
  let start = list.length - limit;
  list.forEach((it, i) => {
    if (it.type === 'new' || (it.type === 'msg' && it.m?.id != null && (it.m.id === anchorId || it.m.id === focusId))) start = Math.min(start, i - pad);
  });
  return Math.max(0, start);
}

// 위로 불러온 옛 글을 나눠 그리기(components/Room.jsx): 한 번에 240건을 그리면 한 프레임이 60ms 넘게 멈춰서,
// 불러오기 전 맨 앞 글(older.top) 바로 위부터 older.n 항목만 그리고 프레임마다 OLDER_STEP 씩 늘려요. 다 그리면 null.
// 받은 그림은 n: 0(위에 붙이지 않음)으로 시작해요: 그 프레임에는 받은 글 반영(상한이면 최신 쪽 덜어 내기)만 해요.
export const OLDER_STEP = 40;
export function olderFrom(items, older) {
  if (!older) return 0;
  const at = items.findIndex((it) => it.type === 'msg' && it.m.id === older.top);
  return at > 0 ? Math.max(0, at - older.n) : 0;
}
export const olderNext = (older, from) => (older && from - OLDER_STEP > 0 ? { ...older, n: older.n + OLDER_STEP } : null);

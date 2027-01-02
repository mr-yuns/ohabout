// 방 화면과 스레드 창에 그릴 줄을 만듭니다(순수 함수. 시험: test/roomItems.test.mjs).
//   · 내용이 어디에도 없는 글(locked 가 'gone')은 그리지 않습니다. 방 서버가 대화를 보관하기 전에 내용이 지워졌고
//     이 Mac 에 받아 둔 것도 없는 옛 글은 다른 메신저처럼 화면에 없는 것으로 둡니다(빈 줄도, 안내 문구도 없음).
//   · 남은 글 사이에 날짜 줄과 "여기부터 새 메시지" 줄을 끼워 넣습니다. 그 날의 글이 모두 없는 글이면 날짜 줄도 넣지 않고,
//     읽지 않은 첫 글이 없는 글이면 "여기부터 새 메시지" 줄은 그 뒤의 처음 보이는 글 앞에 둡니다(보이는 글이 없으면 넣지 않음).
//   · 같은 사람이 이어 쓴 글 묶기는 보이는 글끼리 봅니다. 풀지 못해 한 줄로 그리는 글(열쇠를 기다리는 중, 열 수 없는 글)과는 묶지 않습니다.
//   · 아직 열리지 않은 글이 이어지면 글마다 같은 안내를 되풀이하지 않고 한 줄({ type: 'locked' })로 모읍니다(lockRuns).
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
/** 바로 앞 줄이 이 판정의 요청 카드라 결과가 이미 그 카드에 보이는 판정 글인지(Mac·폰 모두 그 판정 글은 한 번만 보여요). */
export const repeatsRequest = (prev, m) => m?.kind === 'decision' && !!prev && prev.id === m.parentId;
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

/**
 * 이어진 열리지 않은 글을 한 줄로 모읍니다: 그대로 그릴 글은 { m, unread }, 모은 줄은 { type: 'locked', key, state, ids, unread }.
 *   · 기다리는 글('waiting')은 하나여도 모읍니다. 그 사이의 들어옴·나감 줄과 지운 글도 열릴 때까지 함께 접습니다.
 *   · 열 수 없는 글('failed')은 둘 이상 이어지고 답글이 없을 때만 모읍니다(답글로 가는 줄을 잃지 않게).
 * from: "여기부터 새 메시지"가 붙을 글 번호. unread 인 줄 위에 그 줄을 그려요. 기다리는 글의 묶음 가운데면 나누지 않고(같은 안내가 두 줄로 갈라져요)
 *   묶음 다음에 읽을 수 있는 첫 글로 옮겨요. 열 수 없는 글의 묶음은 거기서 나눠요.
 */
export function lockRuns(messages, from = null) {
  const out = [];
  let run = null, between = [], passed = false; // passed: 새 메시지가 묶음 가운데서 시작해 아직 그 줄을 못 그렸어요
  const isNew = (m) => { const at = passed || (from !== null && m.id === from); passed = false; return at; };
  const close = () => {
    if (run && (run.state === 'waiting' || run.list.length > 1)) out.push({ type: 'locked', key: `locked-${run.list[0].id}`, state: run.state, ids: run.list.map((m) => m.id), unread: run.unread });
    else if (run) out.push({ m: run.list[0], unread: run.unread });
    for (const m of between) out.push({ m, unread: isNew(m) });
    run = null; between = [];
  };
  for (const m of messages) {
    const state = m.deleted || m.concealed || !Number.isSafeInteger(m.id) ? '' : m.locked === 'waiting' || (m.locked === 'failed' && !m.thread?.count) ? m.locked : '';
    const unread = from !== null && m.id === from;
    if (run && state === run.state && (!unread || state === 'waiting')) { passed ||= unread || (from !== null && between.some((x) => x.id === from)); run.list.push(m); between = []; continue; }
    if (run?.state === 'waiting' && !state && (m.deleted || m.kind === 'system')) { between.push(m); continue; }
    close();
    if (state) run = { state, list: [m], unread: isNew(m) }; else out.push({ m, unread: isNew(m) });
  }
  close();
  return out;
}
/** 화면의 첫 줄이 열리지 않은 글의 묶음인지: 옛 글을 불러와도 줄이 늘지 않아, 저절로 이어 불러오면 끝없이 불러옵니다. */
export const startsLocked = (messages) => { const first = (messages || []).find((m) => m && !isGone(m)); return !!first && !first.deleted && ['waiting', 'failed'].includes(first.locked); };

/** 방 본문 표시 순서. 서버 순서의 원본은 읽음·페이지 요청에 그대로 사용합니다. */
export function buildItems(messages, marker = null, { nestReplies = true } = {}) {
  const shown = shownMessages(messages);
  const from = marker == null ? null : shown.find(m => m.id >= marker)?.id ?? null;
  const items = [];
  let segment = [];
  let last = null;
  for (const row of lockRuns(shown, from)) {
    if (row.ids) {
      appendMessages(items, segment, nestReplies);
      segment = [];
      if (row.unread) items.push({ type: 'new', key: 'new' });
      items.push(row);
      continue;
    }
    const { m, unread } = row;
    const day = !last || !sameDay(last.createdAt, m.createdAt);
    if (day || unread) {
      appendMessages(items, segment, nestReplies);
      segment = [];
      if (day) items.push({ type: 'day', key: `day-${rowKey(m)}`, at: m.createdAt });
      if (unread) items.push({ type: 'new', key: 'new' });
    }
    last = m;
    // 원래 순서에서 바로 앞 판정 카드에 이미 나온 결과는 한 번만 보입니다.
    if (repeatsRequest(segment.at(-1), m)) continue;
    segment.push(m);
  }
  appendMessages(items, segment, nestReplies);
  markStamps(items);
  return items;
}

// 같은 분(分)의 시각: 시간대 차이는 분 단위라 epoch 분으로 견줘도 화면에 보이는 "오전 11:05"와 같습니다.
const minuteOf = (at) => Math.floor(new Date(at).getTime() / 60e3);
/**
 * 묶음 안에서 같은 분에 이어 보낸 글은 맨 아래 글에만 시각을 늘 보입니다(stamp: true).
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
  for (const row of lockRuns(shownMessages(replies))) {
    if (row.ids) { items.push(row); continue; }
    const { m } = row;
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
 * (화면에서는 부르지 않음. 시험들이 이 규칙을 보려고 남겨 둠)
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
  // 들어오기 전에 사람이 쓴 글이 있었는지는 서버가 알려 줍니다(hiddenBefore). 그 값이 없는 옛 서버에서는 내 읽음 위치가 이미 있는데 받은 줄이 없는 것으로 봅니다
  // (방에 들어올 때 그때까지의 마지막 글 번호가 읽음 위치로 적힘. 안내 줄만 있던 방도 그렇게 보임).
  return messages.some(isGone) || !!roomRow?.last || (snap?.me?.hiddenBefore ?? (snap?.me?.lastReadId || 0) > 0);
}

/** 보이는 글이 하나도 없는 방의 안내 문구(제목 한 줄): 들어가지 않은 방은 "들어가면 보인다", 그 밖에는 빈 대화. */
export function emptyRoomText({ me }) {
  if (!me) return { title: t('room.empty.join') };
  return { title: t('room.empty.none') };
}

// 새 글이 왔을 때 그 방을 목록 위로 올릴지: 서버가 남기는 안내 줄(system: 들어옴·나감, AI 지침 바뀜)로는 올리지 않습니다.
export const bumpsRoom = (kind) => kind !== 'system';

/**
 * 글 목록을 나눠 그리는 상태(fill). 글 120개를 한 번에 만들면 방을 바꾼 첫 장면이 50~75ms 멈춰서(PF-01·PF-02),
 * FIRST_ROWS 줄만 먼저 그리고(화면을 덜 채우면 그리기 전에 바로 더 붙임) 나머지는 장면마다 FILL_STEP 씩 붙여요(lib/useItemFill.js). null 이면 모두 그림.
 *   top·n: 이 번호의 글과 그 위로 n 항목부터
 *   last·m: 이 번호의 글과 그 아래로 m 항목까지(last 가 없으면 끝까지)
 *   first: 방을 연 첫 그림부터 채우는 중인지(위로 이전 글을 불러온 것이 아니라)
 * 위로 불러온 옛 글(240건)도 같은 상태로 붙여요: 불러오기 전 맨 앞 글이 top 이고, 받은 그림은 n: 0(위에 붙이지 않음)으로 시작해요.
 * 그 프레임에는 받은 글 반영(상한이면 최신 쪽 덜어 내기)만 해요(PERF-w6-mac).
 */
export const FIRST_ROWS = 24;
export const FILL_STEP = 20;
const PAD = 12; // 보던 글보다 이만큼 앞에서 시작(살짝 올려도 빈 곳이 보이지 않게)

/**
 * 방을 연 첫 그림의 범위. 보던 글(view.anchorId)·"여기부터 새 메시지" 줄·찾아간 글(focusId)은 스크롤 자리를 정하는 데 쓰여 꼭 들어가요(lib/roomCache.js scrollPlan).
 * 맨 아래를 보던 방·처음 여는 방은 끝까지, 위로 올려 읽던 방은 보던 글 아래로 rows 줄만 그려요.
 * @param {object[]} items buildItems 의 결과
 * @param {boolean} [end] 끝쪽 rows 줄만(방을 연 뒤 채우는 중에 맨 아래로 갈 때): 새 메시지 줄·보던 글을 보지 않아요
 * @returns {object|null} fill 상태(줄이 적으면 null)
 */
export function firstFill(items, { view = null, focusId = null, rows = FIRST_ROWS, end = false } = {}) {
  const list = items || [];
  if (list.length <= rows + PAD) return null;
  const marks = [];
  if (!end) list.forEach((it, i) => { if (it.type === 'new' || holds(it, view?.anchorId) || holds(it, focusId)) marks.push(i); });
  const toEnd = !marks.length || !view || view.stick || view.anchorId == null || at(list, view.anchorId) < 0;
  const from = Math.max(0, Math.min(marks.length ? marks[0] - PAD : Infinity, toEnd ? list.length - rows : Infinity));
  const to = toEnd ? list.length : Math.min(list.length, marks.at(-1) + rows);
  if (from === 0 && to === list.length) return null;
  // 상태는 자리(번호)가 아니라 글 번호로 적어요: 채우는 사이 새 글이 오거나 앞쪽이 덜어 내져도 같은 글에서 이어지게
  const known = (it) => idOf(it) != null;
  const t0 = list.findIndex((it, i) => i >= from && known(it));
  if (t0 < 0) return null;
  let last = null, m = 0;
  if (to < list.length) { const l0 = list.findLastIndex((it, i) => i < to && known(it)); last = idOf(list[l0]); m = to - 1 - l0; }
  return { top: idOf(list[t0]), n: t0 - from, last, m, first: true };
}

/** 미리보기 칸(components/ChatPreview.jsx)이 위로 그리는 끝: 끝쪽 120항목과 보던 글까지. 줄이 적으면 0(모두). */
export function previewFloor(items, { anchorId = null, limit = 120, pad = 20 } = {}) {
  if (items.length <= limit + pad) return 0;
  const marks = [items.findIndex((it) => it.type === 'new'), at(items, anchorId)].filter((i) => i >= 0).map((i) => i - pad);
  return Math.max(0, Math.min(items.length - limit, ...marks));
}

// 열리지 않은 글을 묶은 줄(locked)은 그 안의 글 번호 가운데 하나면 그 줄이에요. 줄을 대표하는 번호는 맨 아래 글: 위로 더 불러와 묶음이 자라도 남아요.
const idOf = (it) => (it.type === 'locked' ? it.ids.at(-1) : it.type === 'msg' ? it.m?.id : null);
const holds = (it, id) => id != null && (it.type === 'locked' ? it.ids.includes(id) : it.type === 'msg' && it.m?.id === id);
const at = (items, id) => (id == null ? -1 : items.findIndex((it) => holds(it, id)));
/** 지금 그릴 범위 [from, to). 기준 글이 사라졌으면 그쪽은 모두 그려요. */
export function fillRange(items, fill) {
  if (!fill) return [0, items.length];
  const top = at(items, fill.top);
  const last = fill.last == null ? -1 : at(items, fill.last);
  return [top > 0 ? Math.max(0, top - fill.n) : 0, last >= 0 ? Math.min(items.length, last + 1 + fill.m) : items.length];
}
/** 다음 장면의 상태: 아래쪽을 먼저 채우고(내려 읽을 때 끝이 갑자기 늘지 않게) 위쪽을 채워요. 다 그리면 null. floor: 위로 여기까지만(미리보기 칸) */
export function fillNext(items, fill, { step = FILL_STEP, floor = 0 } = {}) {
  if (!fill) return null;
  const [from, to] = fillRange(items, fill);
  if (to < items.length) {
    if (to + step < items.length) return { ...fill, m: fill.m + step };
    return from > floor ? { ...fill, last: null, m: 0 } : null;
  }
  return from - step > floor ? { ...fill, n: fill.n + step } : null;
}

// 왼쪽 [스레드](Mac)·홈 [스레드](폰)의 자료: 내가 낀 스레드(내가 시작했거나 답했거나 불린 것) 모두를 마지막 답글이 최근인 차례로 이어 받아요.
// 방 서버 GET /api/my-threads. 이 주소가 없는 옛 서버(404)면 새 답글이 있는 스레드만 한 번에 받아요(lib/unreadThreads.js).
// 화면과 떼어 둔 순수 계산이에요. 화면은 useMyThreads.js, 시험은 test/myThreads.test.mjs
import { authorLabelOf } from '../../core/botName.mjs';
import { loadUnreadThreads, threadPreview, threadsEvent } from './unreadThreads.js';

export const THREADS_PAGE = 30;
export const THREADS_PAGE_MAX = 100; // 서버가 한 번에 주는 가장 많은 줄
const RELOAD_MAX = 1000; // 처음부터 다시 받을 때 이만큼까지(그보다 지난 줄은 끝이 보이면 다시 이어 받아요)
const EMPTY_PAGES = 5; // 서버는 한 번에 쓰는 시간이 정해져 있어 빈 쪽이나 짧은 쪽을 줄 수 있어요(next 가 있으면 더 있음). 빈 쪽이면 한 번에 이만큼까지 이어 물어요
const RELOAD_PAGES = 20; // 한 번 새로 읽을 때 이어 받는 쪽 수
const always = () => true;

export const threadKey = (x) => `${x.roomId}:${x.threadId}`;
const isOld = (e) => e?.status === 404 || e?.code === 'not_found';

/** 한 쪽 → { items, next(이어 받을 자리 또는 null), all: false 면 옛 서버라 새 답글이 있는 것만 }. live(): 아직 필요한지(버릴 답이면 이어 묻지 않아요) */
export async function loadThreadPage(api, { before = null, limit = THREADS_PAGE, old = false, live = always } = {}) {
  if (!old) {
    try {
      const items = [];
      let next = before;
      for (let i = 0; i < EMPTY_PAGES && !items.length && (i === 0 || (next && live())); i++) {
        const page = await api('GET', `/api/my-threads?limit=${limit}${next ? `&before=${next}` : ''}`);
        items.push(...(page.threads || []));
        next = page.next || null;
      }
      return { items: items.map((x) => ({ ...x, root: x.root?.deleted ? null : x.root || null, gone: !!x.root?.deleted, count: x.root?.thread?.count || 0 })), next, all: true };
    } catch (e) { if (!isOld(e)) throw e; }
  }
  return { items: await loadUnreadThreads(api), next: null, all: false };
}

/** 줄의 글: 원글 한 줄. 지운 글·차단한 사람의 글은 그렇다고만 알려요 */
export const threadTitle = (x, t) => (x.gone ? t('chat.msg.deleted') : x.root?.concealed ? t('chat.msg.blocked') : threadPreview(x, t) || t('chat.turn.noContent'));
/** 원글을 쓴 사람(봇 글이면 봇 이름). 지운 글·차단한 사람의 글은 누구의 글인지 말하지 않아요 */
export const threadWho = (x, t) => (x.gone || !x.root?.authorName || x.root.concealed ? '' : authorLabelOf(x.root, { botAlias: x.root.authorBotAlias }, t));
/** 아랫줄의 앞부분: "원글을 쓴 사람 · 채널". 상대가 쓴 DM 은 둘이 같은 말이라 한 번만 */
export const threadFrom = (x, place, t) => [...new Set([threadWho(x, t), place])].filter(Boolean).join(' · ');
/** 답글 수: 새 답글이 있으면 그 수, 없으면 모두 몇 개인지 */
export const threadReplies = (x, t) => (x.unread ? t('chat.threads.newReplies', { n: x.unread > 99 ? '99+' : x.unread }) : x.count ? t('chat.msg.repliesN', { n: x.count }) : '');

/** 새로 읽을 때 첫 쪽의 크기: 보이던 만큼 다시 읽어요(서버 상한까지) */
export const refreshLimit = (n) => Math.min(THREADS_PAGE_MAX, Math.max(THREADS_PAGE, n));

// 첫 쪽을 받고, need(지금까지 받은 것) 인 동안 이어 받아요
async function readFrom(api, { limit, old, live }, need) {
  let page = await loadThreadPage(api, { limit, old, live });
  for (let n = 1; n < RELOAD_PAGES && page.next && live() && need(page); n++) page = addThreads(page, await loadThreadPage(api, { before: page.next, limit: THREADS_PAGE_MAX, live }));
  return page;
}

/** 첫 쪽부터 다시 받아요: 받아 둔 줄을 이어 붙이지 않고, 보이던 만큼(count, 받는 사이 달라지면 함수로) 쪽을 이어 받아 통째로 바꿔요(아래를 보던 자리가 짧아지지 않게). */
export function reloadThreads(api, { count = 0, old = false, live = always } = {}) {
  const want = () => Math.min(typeof count === 'function' ? count() : count, RELOAD_MAX);
  return readFrom(api, { limit: refreshLimit(want()), old, live }, (page) => page.items.length < want());
}

/** 첫 쪽만 새로 읽어요(joinThreads 로 받아 둔 줄 cur 에 이음). 서버가 시간이 다 되어 짧게 끊었으면 받아 둔 줄에 닿을 때까지 이어 받아요(닿지 않으면 보이던 줄이 모두 사라져요). */
export function firstThreads(api, { cur = null, old = false, live = always } = {}) {
  const items = cur?.items || [];
  const limit = refreshLimit(items.length);
  const top = Math.max(0, ...items.map((x) => x.lastId));
  return readFrom(api, { limit, old, live }, (page) => page.items.length < limit && top > 0 && top < page.next);
}

/** 알림 때문에 새로 읽은 뒤 다음에 읽을 때까지(ms, 읽기 시작한 때부터). 많이 물었으면 그만큼 더 쉬어요: 1분에 200번쯤까지(서버는 사람마다 600번까지 받아요) */
export const restAfter = (asks) => Math.max(1500, asks * 300);

/**
 * 서버 알림이 이 목록에 하는 일: null(상관없음) 또는 { again: 받아 둔 줄을 이어 붙이지 말고 처음부터, gone: 바로 뺄 줄(줄 → 참·거짓), back: 다시 이어짐 }.
 * 나감·내보냄·차단·지움·워크스페이스에서 빠짐은 받아 둔 지난 줄까지 바꿔요. 새 답글과 읽음은 첫 쪽만 다시 읽으면 돼요. meId: 나
 */
export function threadsChange(m, meId = null) {
  const event = m?.type === 'event' ? m.event : m?.type;
  const inRoom = (id) => (x) => x.roomId === Number(id);
  if (event === 'hello') return { again: true, back: true }; // 끊긴 사이의 알림은 받지 못했어요
  if (event === 'blocks.changed') {
    const off = new Set(m.blockedUserIds || (m.blocked ? [m.targetId] : []));
    return { again: true, gone: (x) => !x.root?.concealed && off.has(x.root?.authorId) };
  }
  if (event === 'room.cleared' || event === 'room.accessLost' || event === 'room.deleted') return { again: true, gone: inRoom(m.roomId) };
  if (event === 'rooms.changed') return m.removed ? { again: true, gone: inRoom(m.removed) } : m.room ? {} : { again: true };
  if (event === 'spaces.changed') return m.removed ? { again: true } : null;
  if (event === 'member.changed') return meId && m.data?.left === meId ? { again: true, gone: inRoom(m.roomId) } : {};
  if (event === 'message.updated') return m.data?.deleted && (m.data.threadId || m.data.thread) ? { again: true } : null; // 답글이나 답글이 달린 원글을 지움
  return threadsEvent(m) ? {} : null;
}

/** 새로 읽은 첫 쪽(page)에 이미 받아 둔 더 지난 줄(cur)을 이어요. 그사이 너무 많이 바뀌어 이어지는지 알 수 없으면 첫 쪽부터 다시 시작해요. */
export function joinThreads(cur, page) {
  if (!page.next || !cur?.items?.length || cur.all !== page.all || Math.max(...cur.items.map((x) => x.lastId)) < page.next) return page;
  const got = new Set(page.items.map(threadKey));
  const rest = cur.items.filter((x) => x.lastId < page.next && !got.has(threadKey(x)));
  return { ...page, items: [...page.items, ...rest], next: cur.next !== null && cur.next > page.next ? page.next : cur.next };
}

/** 이어 받은 쪽을 뒤에 붙여요(그사이 자리가 바뀐 스레드가 두 번 나오지 않게) */
export function addThreads(cur, page) {
  const got = new Set(cur.items.map(threadKey));
  return { ...cur, items: [...cur.items, ...page.items.filter((x) => !got.has(threadKey(x)))], next: page.next };
}

/**
 * 아래로 굴려 보는 동안(held)에는 보이던 차례를 지켜요: 새 답글이 와도 그 줄이 제자리에서 굵어질 뿐, 보던 줄이 밀리지 않아요. 맨 위로 돌아오면 지금 차례가 돼요.
 * was: 앞서 그린 { keys, floor(그 가운데 가장 지난 lastId) }. 이어 받은 더 지난 줄은 끝에 붙여요.
 */
export function holdOrder(was, items, held) {
  if (!held || !was?.keys.length) return items;
  const by = new Map(items.map((x) => [threadKey(x), x]));
  const keep = new Set(was.keys);
  return [...was.keys.map((k) => by.get(k)).filter(Boolean), ...items.filter((x) => !keep.has(threadKey(x)) && x.lastId < was.floor)];
}
/** 그린 줄을 다음 holdOrder 에 넘길 모양으로. 차례를 지키는 동안 floor 는 낮아지기만 해요 */
export const orderOf = (rows, was = null, held = false) => {
  const floor = Math.min(...rows.map((x) => x.lastId));
  return { keys: rows.map(threadKey), floor: held && was ? Math.min(was.floor, floor) : floor };
};

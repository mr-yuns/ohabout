// 크게 본 채 넘기는 사진·동영상의 글(두 앱 공용: Mac ShotWindow.jsx, 폰 ChatShots.jsx). 옛 글·뒤쪽 글을 이 보기 창만의 묶음에 받아 둬요.
// 대화의 글 목록은 읽기만 해요: 거기에 옛 글을 이어 붙이면 읽던 자리와 연 사진이 밀려나고, 닫아도 돌아오지 못해요(2026-12-24 검토 H1).
//   · 묶음은 번호로 이어진 한 구간이에요(lo~hi). 대화의 구간과 겹치면 하나로 잇고, 겹친 곳은 대화의 글을 따라요(고침·지움·차단).
//   · 대화에 없는 글은 실시간 알림을 직접 듣고, 끊겼다 이어졌거나 열쇠가 오면 보던 사진의 둘레를 다시 받아요.
//   · 보던 글이 목록에 없는 것만으로는 지워졌다고 하지 않아요. 지움·차단 소식을 들었거나, 한 번 있던 글이 새로 받은 글에서 빠졌을 때만이에요.
//     스레드 창의 결정 카드처럼 번호는 구간 안이어도 처음부터 목록에 없는 글이 있고, 대화가 다시 받기 전에는 구간에 빈틈이 있을 수 있어요.
import { useEffect, useMemo, useRef, useState } from 'react';
import { hideBlockedAuthor, hideDeletedAuthor } from '../../core/content.mjs';
import { mergeMessage } from './roomCache.js';
import { renamePerson } from '../../core/people.mjs';
import { onReadsStale } from './roomReads.js';
import { shotsOf } from './shots.js';
import { useStableCallback } from './useStableCallback.js';

const LIMIT = 100;
/** 사진이 있거나, 열리면 있을 수 있는 글만 들고 있어요 */
const holds = (m) => !!(m.meta?.files?.length || m.meta?.threadFiles || m.locked);
const idsOf = (list) => list.map((m) => m.id).filter(Number.isSafeInteger);

/** 이어진 글들 → 구간 { list, lo, hi, prev, next }(prev·next: 그쪽에 글이 더 있음). 글이 없으면 null */
export function rangeOf(messages, { prev, next }) {
  const ids = idsOf(messages);
  return ids.length ? { list: messages.filter(holds), lo: Math.min(...ids), hi: Math.max(...ids), prev: !!prev, next: !!next } : null;
}

/** 내 구간에 대화의 구간을 겹쳐요. 떨어져 있으면 그쪽에 더 있다는 것만 적어요(사이가 빈 채로 잇지 않음). 끝이 같으면 한쪽이라도 받아 보고 없다고 안 것을 따라요 */
export function joinRange(own, base) {
  if (!base) return own;
  if (!own) return base;
  if (base.lo > own.hi) return own.next ? own : { ...own, next: true };
  if (base.hi < own.lo) return own.prev ? own : { ...own, prev: true };
  return {
    list: [...own.list.filter((m) => m.id < base.lo), ...base.list, ...own.list.filter((m) => m.id > base.hi)],
    lo: Math.min(own.lo, base.lo), hi: Math.max(own.hi, base.hi),
    prev: own.lo === base.lo ? own.prev && base.prev : own.lo < base.lo ? own.prev : base.prev,
    next: own.hi === base.hi ? own.next && base.next : own.hi > base.hi ? own.next : base.next,
  };
}

/** floor 번까지의 글을 치워요(다른 기기에서 1:1 대화를 나감: 그 앞은 이제 볼 수 없음). 남는 글이 없으면 그 뒤에서 이어 받을 빈 구간 */
export const cutRange = (r, floor) => (!r || r.lo > floor ? r : { ...r, list: r.list.filter((m) => m.id > floor), lo: floor + 1, hi: Math.max(r.hi, floor), prev: false });

/** 연 사진(m)의 구간: 대화에 있으면 대화의 것, 없으면(스레드 맨 위의 원글 등) 그 글 하나에서 시작해요 */
export function startRange(m, base, head) {
  if (base && m.id >= base.lo && m.id <= base.hi) return base;
  return joinRange({ list: [m], lo: m.id, hi: m.id, prev: m.id !== head?.id, next: true }, base);
}

/** from 의 앞(-1)·뒤(1) 한 쪽을 이어요. 받는 사이 구간이 바뀌었으면 버려요. head: 맨 앞의 글(스레드 원글. 답글 쪽에는 들어 있지 않음) */
export function addPage(own, dir, from, { messages, hasMore, hasNewer }, head = null) {
  if ((dir < 0 ? own.lo : own.hi) !== from) return own;
  const ids = idsOf(messages);
  if (dir > 0) return { ...own, list: [...own.list, ...messages.filter(holds)], hi: Math.max(own.hi, ...ids), next: !!hasNewer && ids.length > 0 };
  const prev = !!hasMore && ids.length > 0;
  const first = !prev && head && head.id < own.lo ? [head] : [];
  return { ...own, list: [...first, ...messages.filter(holds), ...own.list], lo: Math.min(own.lo, ...ids, ...first.map((m) => m.id)), prev };
}

const newer = (m, data) => (m.deleted && !data.deleted) || (!data.deleted && data.bodyRev < m.bodyRev) ? m : mergeMessage(m, data);
/** 실시간 알림을 반영해요 → 새 구간(바뀐 것이 없으면 그대로) */
export function hearRange(own, msg, { roomId, userId, threadId = null, dm = false, tail = 0 }) {
  const swap = (fn) => { const list = own.list.map(fn); return list.some((m, i) => m !== own.list[i]) ? { ...own, list } : own; };
  if (msg?.type === 'account.cache.removed') { const gone = new Set(msg.authors); return swap((m) => hideDeletedAuthor(m, gone)); }
  if (msg?.type === 'blocks.changed') {
    if (dm || msg.userId !== userId) return own; // 다이렉트 메시지는 차단해도 지난 글이 그대로 보여요
    const blocked = new Set(msg.blockedUserIds || []);
    return swap((m) => hideBlockedAuthor(m, blocked));
  }
  if (msg?.type !== 'event' || Number(msg.roomId) !== roomId) return own;
  if (msg.event === 'message.updated') return swap((m) => (m.id === msg.data?.id ? newer(m, msg.data) : m));
  if (msg.event === 'member.changed') return swap((m) => renamePerson(m, msg.data?.member ?? msg.data?.renamed));
  // 대화는 지난 글을 보고 있는데 나는 끝까지 받음: 새 글은 넘기다 끝에 가까워지면 받아요
  const mine = msg.event === 'message.created' && (threadId ? msg.data?.threadId === threadId : !msg.data?.threadId);
  return mine && !own.next && own.hi >= tail && msg.data.id > own.hi ? { ...own, next: true } : own;
}

/** 볼 수 없게 된 것 { ids: 지워졌거나 새로 받은 글에서 빠진 글, blocked: 들은 차단 목록(모르면 null), authors: 지워진 계정 } */
export const NOTHING = { ids: new Set(), blocked: null, authors: new Set() };
const plus = (gone, ids) => (ids.some((id) => !gone.ids.has(id)) ? { ...gone, ids: new Set([...gone.ids, ...ids]) } : gone);
/** 들은 소식을 적어요(바뀐 것이 없으면 그대로) */
export function hearGone(gone, msg, { roomId, userId, dm }) {
  if (msg?.type === 'account.cache.removed') return { ...gone, authors: new Set([...gone.authors, ...msg.authors]) };
  if (msg?.type === 'blocks.changed') return dm || msg.userId !== userId ? gone : { ...gone, blocked: new Set(msg.blockedUserIds || []) };
  return msg?.type === 'event' && Number(msg.roomId) === roomId && msg.event === 'message.updated' && msg.data?.deleted ? plus(gone, [msg.data.id]) : gone;
}
/** 있던 글(had: 번호들) 가운데 새로 받은 글(messages)의 구간 안인데 거기 남아 있지(stays) 않은 것 */
function missing(had, messages, stays) {
  const ids = idsOf(messages);
  const [lo, hi] = [Math.min(...ids), Math.max(...ids)];
  const left = new Set(idsOf(messages.filter(stays)));
  return had.filter((id) => id >= lo && id <= hi && !left.has(id));
}

const listen = (room, fn) => { if (room.onEvent) return room.onEvent(fn); room.on('event', fn); return () => room.off('event', fn); };

/**
 * start: 연 것 { m } · messages·more: 대화가 지금 갖고 있는 글과 그 앞뒤에 더 있는지 { prev, next } · head: 스레드 원글(messages 에 없을 때)
 * room: 방 서버 연결(Mac window.room · 폰 room) · threadId: 스레드면 원글 번호 · seen: 지금 보는 글 번호를 적는 ref(다시 받을 때의 가운데)
 * → { messages, lost(줄): 그 글이 지워졌거나 볼 수 없게 됨(목록에 없을 뿐이거나 아직 열쇠가 오지 않은 것은 아님), ends: 그쪽 한 쪽을 받는 함수 { prev, next }(더 없으면 null, 받았으면 true 를 돌려줌) }
 */
export function useShotPages({ start, messages, more, head = null, room, roomId, threadId = null, userId = null, dm = false, seen }) {
  const { prev, next } = more;
  const floor = useRef(0); // 이 번호까지는 볼 수 없게 됨
  const draw = () => { const base = cutRange(rangeOf(messages, { prev, next }), floor.current); return base?.hi > floor.current ? base : null; };
  const [mine, setMine] = useState(() => { const base = draw(); return { messages, prev, next, base, own: startRange(start.m, base, head), gone: NOTHING }; });
  let now = mine;
  if (mine.messages !== messages || mine.prev !== prev || mine.next !== next) {
    const base = draw();
    now = { messages, prev, next, base, own: joinRange(mine.own, base), gone: mine.messages === messages ? mine.gone : plus(mine.gone, missing(idsOf(mine.messages), messages, (m) => !m.deleted)) };
    setMine(now);
  }
  const last = useRef(now);
  last.current = now;
  const turn = useRef(0); // 가리거나 다시 받기 전에 보낸 요청의 답은 쓰지 않아요
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const change = (fn) => setMine((cur) => { const own = fn(cur.own); return own === cur.own ? cur : { ...cur, own: joinRange(own, cur.messages === cur.old ? null : cur.base) }; });

  const read = async (query) => {
    const mineTurn = turn.current;
    const out = await room.api('GET', `/api/rooms/${roomId}${threadId ? `/threads/${threadId}` : ''}?${query}&limit=${LIMIT}`);
    return alive.current && mineTurn === turn.current ? { ...out, messages: (threadId ? out.replies : out.messages) || [] } : null;
  };
  const page = useStableCallback(async (dir) => {
    const from = dir < 0 ? last.current.own.lo : last.current.own.hi;
    const out = await read(`${dir < 0 ? 'before' : 'after'}=${from}`);
    if (!out) return false;
    change((own) => addPage(own, dir, from, out, head));
    return true;
  });

  // 보던 것의 둘레를 다시 받아요. 받지 못하면 보이던 것을 두고 다음 연결을 기다려요. 대화가 새로 받기 전의 글(old)은 그사이 지워졌을 수 있어 다시 겹치지 않아요
  const stray = !!threadId && start.m.id !== threadId && start.m.threadId !== threadId; // 스레드 창에 함께 그린 채널의 글(결정 카드)
  const reread = useStableCallback(async () => {
    turn.current += 1;
    const old = last.current.messages;
    const id = seen.current;
    if (stray) { // 이 스레드의 글이 아니어서 둘레와 함께 오지 않아요. 그 글만 아직 있는지 물어요
      const one = start.m.id;
      const left = await room.api('GET', `/api/rooms/${roomId}/messages/${one}`).then(({ message }) => !message || message.deleted, (e) => e?.code === 'no_message');
      if (left && alive.current) setMine((cur) => ({ ...cur, gone: plus(cur.gone, [one]) }));
      if (id === one) return;
    }
    const out = await read(id === threadId ? 'after=0' : `around=${id}`).catch(() => null);
    const fresh = out && rangeOf(id === threadId && head ? [head, ...out.messages] : out.messages, { prev: out.hasMore, next: out.hasNewer });
    // 보던 글과 그 앞이 하나도 오지 않음: 끊긴 사이 1:1 대화를 나갔어요
    if (out && id !== threadId && !out.hasMore && !(fresh?.lo <= id)) floor.current = Math.max(floor.current, fresh ? fresh.lo - 1 : last.current.own.hi);
    if (!out) return;
    setMine((cur) => {
      const had = [...idsOf(cur.own.list), id].filter((x) => !stray || x !== start.m.id);
      const back = new Set(fresh ? idsOf(fresh.list) : []); // 새로 받은 글에 있으면 빠졌던 것이 아니에요
      const gone = { ...cur.gone, ids: new Set([...[...cur.gone.ids].filter((x) => !back.has(x)), ...missing(had, out.messages, holds)]) };
      return { ...cur, old, gone, own: !fresh ? cutRange(cur.own, floor.current) : cur.messages === old ? fresh : joinRange(fresh, cur.base) };
    });
  });
  const hear = useStableCallback((msg) => {
    if (msg?.type === 'room.cleared' && Number(msg.roomId) === roomId) {
      turn.current += 1;
      floor.current = Math.max(floor.current, Number(msg.fromId) || 0);
      setMine((cur) => { const base = cutRange(cur.base, floor.current); return { ...cur, base: base?.hi > floor.current ? base : null, own: cutRange(cur.own, floor.current) }; });
      return;
    }
    if (msg?.type === 'blocks.changed' || msg?.type === 'account.cache.removed') turn.current += 1;
    const { own } = last.current;
    setMine((cur) => { const gone = hearGone(cur.gone, msg, { roomId, userId, dm }); return gone === cur.gone ? cur : { ...cur, gone }; });
    change((cur) => hearRange(cur, msg, { roomId, userId, threadId, dm, tail: last.current.base?.hi || 0 }));
    if (msg?.type === 'blocks.changed' && !dm && msg.userId === userId && own.list.some((m) => m.blockedByViewer && !msg.blockedUserIds?.includes(m.authorId))) void reread(); // 차단을 풂: 가려 둔 내용이 없어요
  });
  useEffect(() => listen(room, hear), [room, hear]);
  useEffect(() => onReadsStale((why) => { if (why !== 'keys' || last.current.own.list.some((m) => m.locked && m.locked !== 'gone')) void reread(); }), [reread]);

  const { own, gone } = now;
  const lost = ({ key, m }) => {
    const mask = hideDeletedAuthor(hideBlockedAuthor(m, gone.blocked || NOTHING.ids), gone.authors);
    if (m.id <= floor.current || gone.ids.has(m.id) || mask.concealed || mask.deleted) return true;
    const row = [own.list, messages].map((list) => list.find((x) => x.id === m.id)).find(Boolean);
    if (row?.locked || (row?.blockedByViewer && gone.blocked)) return false; // 열쇠를 기다리거나, 차단을 풀었는데 대화가 아직 새로 받지 못함
    return !!(row || m.meta?.threadFiles) && !shotsOf([row || m], { room, isShot: () => true }).some((x) => x.key === key);
  };
  // 결정 카드는 답글을 받는 구간에는 들지 않지만, 옆으로 넘겼다가 돌아올 수 있게 제자리에 끼워요
  const { m } = start;
  const pinned = stray && !lost(start) && (m.id >= own.lo || !own.prev) && (m.id <= own.hi || !own.next) && !own.list.some((x) => x.id === m.id);
  const list = useMemo(() => (pinned ? [...own.list, m].sort((a, b) => a.id - b.id) : own.list), [own.list, pinned, m]);
  return { messages: list, lost, ends: { prev: own.prev ? () => page(-1) : null, next: own.next ? () => page(1) : null } };
}

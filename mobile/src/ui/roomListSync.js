// 폰 방 목록이 서버 사건을 받았을 때 할 일을 정해요(순수 함수. 시험: test/room-list-events.test.mjs).
//   soon: 서버에서 목록을 다시 받아야 하는지, apply: 사건 내용으로 바로 고칠 새 글(방 번호·글·그 스레드를 보는 중인지)
// 새 글(message.created)은 다시 받지 않고 바로 고쳐요(Mac 과 같은 @app/lib/roomListEvents.js).
// 목록에 없는 방이면 한 번 다시 받고, 계속 없는 방(보관한 방 등)은 목록이 바뀔 만한 사건이 올 때까지 글마다 다시 받지 않아요(missed).
import { updateNeedsList } from '@app/lib/roomListEvents.js';
import { applyMessageCreated } from '@app/lib/roomListEvents.js';
import { noteSkipped, readKey, readSentOf } from './roomRead.js';

const LIST_EVENTS = ['rooms.changed', 'spaces.changed', 'room.prefs', 'hello', 'blocks.changed'];
const ROOM_EVENTS = ['member.changed', 'room.changed', 'decision.created'];

/**
 * @param {object} m 서버 사건
 * @param {{ rooms: object[], view: ({roomId:number,threadId:number,atEnd:boolean}|null), backgrounded: boolean, missed: Set<number> }} ctx
 */
export function listAction(m, { rooms, view, backgrounded, missed }) {
  const out = { soon: false, apply: null };
  if (LIST_EVENTS.includes(m?.type)) { missed.clear(); out.soon = true; }
  if (m?.type === 'read') {
    // 내가 방금 이 폰에서 보낸 읽음은 다시 받지 않아요(목록은 보낼 때 그 자리에서 고침). 다른 기기·모두 읽음은 다시 받고, 스레드는 방에 안 읽음이 남았을 때만요.
    const key = readKey(m.roomId, m.threadId);
    const own = !m.all && readSentOf(key) >= (m.lastId || 0);
    if (own) noteSkipped(key);
    if (!own || (m.threadId && rooms.find((r) => r.id === Number(m.roomId))?.unread > 0)) out.soon = true;
  }
  if (m?.type !== 'event') return out;
  if (ROOM_EVENTS.includes(m.event)) { missed.clear(); out.soon = true; }
  const rid = Number(m.roomId || m.data?.roomId);
  if (m.event === 'message.created') {
    if (!rooms.some((r) => r.id === rid)) {
      if (!missed.has(rid)) { missed.add(rid); out.soon = true; }
    } else {
      const watching = !!view && view.atEnd && !backgrounded && view.roomId === rid && view.threadId === Number(m.data?.threadId);
      out.apply = { rid, data: m.data, watching };
    }
  }
  // 글이 고쳐지거나 지워지면 수·미리보기를 다시 받아요(Mac 과 같은 규칙: 안 읽은 글이 있는 방, 또는 미리보기가 바로 그 글인 방).
  if (m.event === 'message.updated' && updateNeedsList(rooms.find((r) => r.id === rid), m.data)) out.soon = true;
  return out;
}

// 사건 기록(journal): 목록을 받는 동안 온 새 글·읽음. 응답 위에 순서대로 다시 적용해서 응답이 방금 반영한 것을 덮지 않게 해요(다시 받기를 이어 가지 않고).
//   { type: 'created', rid, data, watching } | { type: 'read', roomId, lastId }
// 응답이 이미 그 글을 담았는지는 마지막 글 번호로 알 수 있는 종류(방 본문의 chat·question·ai_draft·ai_note·decision)만 가려내요.
// 안 읽음에는 세지만 마지막 글로는 알 수 없는 것(스레드 댓글·판정 요청 등)은 다시 적용하지 않고 한 번 더 받게 해요(refetch).
const MARKED = ['chat', 'question', 'ai_draft', 'ai_note', 'decision'];
export function replayEvents(list, journal, userId) {
  let out = list;
  let refetch = false;
  for (const e of journal) {
    if (e.type === 'read') {
      // 읽은 자리(lastId)보다 뒤의 글이 응답에 이미 들어 있으면(읽음 뒤에 온 새 글) 0 으로 지우면 그 글까지 지워져서, 지우지 않고 한 번 더 받아요.
      const row = out.find((r) => r.id === Number(e.roomId));
      if (!row || !(row.unread || row.mentions)) continue;
      if (row.last?.id != null && e.lastId != null && row.last.id > e.lastId) { refetch = true; continue; }
      out = out.map((r) => (r === row ? { ...r, unread: 0, mentions: 0 } : r));
      continue;
    }
    const row = out.find((r) => r.id === e.rid);
    if (!row) continue;
    const kind = e.data?.kind;
    if (e.data?.threadId || (kind !== 'system' && !MARKED.includes(kind))) { refetch = true; continue; }
    if (MARKED.includes(kind) && row.last?.id != null && e.data?.id != null && row.last.id >= e.data.id) continue; // 응답이 이미 담고 있음
    out = applyMessageCreated(out, e.rid, e.data, userId, { watching: e.watching });
  }
  return { list: out, refetch };
}

/**
 * 목록 받기 한 번. 받는 동안 온 사건은 journal() 에서 이 받기가 시작된 뒤의 것만 응답 위에 다시 적용해요.
 * 다시 적용으로 처리할 수 없는 사건이 섞였을 때만 again() 으로 한 번 더 받게 해요. 받지 못하면(던짐) 아무것도 쓰지 않고 그대로 던져요.
 */
export async function loadListGuarded({ read = direct, fetchAll, journal, shown, commit, again, userId }) {
  const mark = journal().length;
  // read: 겹친 받기는 마지막에 시작한 것의 응답만 써요(@app/lib/latest.js latestListRead, Mac 과 같음). 늦게 끝난 옛 응답이 새 응답을 덮지 않아요.
  return read(fetchAll, (data) => {
    const { list, refetch } = replayEvents(shown(data), journal().slice(mark), userId);
    commit(data, list);
    if (refetch) again();
    return data;
  }, () => true);
}
const direct = (fetchList, apply) => Promise.resolve().then(fetchList).then(apply);

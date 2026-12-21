// 폰 방 목록이 서버 사건을 받았을 때 할 일을 정해요(순수 함수. 시험: test/room-list-events.test.mjs).
//   soon: 서버에서 목록을 다시 받아야 하는지, apply: 사건 내용으로 바로 고칠 새 글(방 번호·글·그 스레드를 보는 중인지)
// 새 글(message.created)은 다시 받지 않고 바로 고쳐요(Mac 과 같은 @app/lib/roomListEvents.js).
// 목록에 없는 방이면 한 번 다시 받고, 계속 없는 방(보관한 방 등)은 목록이 바뀔 만한 사건이 올 때까지 글마다 다시 받지 않아요(missed).
import { updateNeedsList } from '@app/lib/roomListEvents.js';
import { readKey, readSentOf } from './roomRead.js';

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
    const own = !m.all && readSentOf(readKey(m.roomId, m.threadId)) >= (m.lastId || 0);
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

/**
 * 목록 받기 한 번: 받는 동안 사건으로 목록을 직접 고쳤으면(edits 가 바뀜) 그 응답이 방금 반영한 것을 덮었을 수 있어 응답을 쓴 뒤 again() 으로 한 번 더 받게 해요.
 * 받지 못하면(던짐) 아무것도 쓰지 않고 그대로 던져요.
 */
export async function loadListGuarded({ fetchAll, edits, commit, again }) {
  const before = edits();
  const data = await fetchAll();
  commit(data);
  if (edits() !== before) again();
  return data;
}

// 폰 방 목록이 서버 사건을 받았을 때 할 일을 정해요(순수 함수. 시험: test/room-list-events.test.mjs).
//   soon: 서버에서 목록을 다시 받아야 하는지(rid: 그 사건이 가리킨 방, 없으면 목록 전체에 걸친 사건),
//   full: 첫 쪽 끝부터 다시 받을지(다시 연결이거나 오래된 방이 목록에 새로 들어올 수 있는 사건: room 없는 rooms.changed·spaces.changed·blocks.changed·hello),
//   apply: 사건 내용으로 바로 고칠 새 글(방 번호·글·그 스레드를 보는 중인지), lookup: ids= 로 물을 방(쪽으로 받는 목록, 설계 H4c)
// 새 글(message.created)은 다시 받지 않고 바로 고쳐요(Mac 과 같은 @app/lib/roomListEvents.js).
// 목록에 없는 방이면 한 번 다시 받고(쪽으로 받는 중이면 아직 받지 않은 오래된 방일 수 있어 그 방만 ids= 로 물어요),
// 계속 없는 방(보관한 방 등)은 목록이 바뀔 만한 사건이 올 때까지 글마다 다시 받지 않아요(missed).
// 받는 동안 온 고침은 roomFeed(@app/lib/roomFeed.js)가 받은 결과 위에 다시 얹어요(예전 사건 기록 다시 적용을 대신함).
import { updateNeedsList } from '@app/lib/roomListEvents.js';
import { noteSkipped, readKey, readSentOf } from './roomRead.js';

const LIST_EVENTS = ['rooms.changed', 'spaces.changed', 'room.prefs', 'hello', 'blocks.changed'];
// 오래된 방이 목록에 새로 들어올 수 있는 목록 사건(첫 쪽 끝부터 다시): 다시 연결·공간 바뀜(되살리기)·차단 풂(그 사람과의 대화). rooms.changed 는 room·removed 가 없을 때(보관 바꿈·다시 열기 등)
const FULL_EVENTS = ['hello', 'spaces.changed', 'blocks.changed'];
const ROOM_EVENTS = ['member.changed', 'room.changed', 'decision.created'];

/**
 * @param {object} m 서버 사건
 * @param {{ rooms: object[], view: ({roomId:number,threadId:number,atEnd:boolean}|null), backgrounded: boolean, missed: Set<number>, partial?: boolean, paged?: boolean }} ctx
 *   paged: 쪽으로 받는 목록(끝까지 받았어도 참). 목록에 없는 방에 들어감·보관 풂은 그 방을 ids= 로 물어요.
 */
export function listAction(m, { rooms, view, backgrounded, missed, partial = false, paged = partial }) {
  const out = { soon: false, full: false, rid: null, apply: null, lookup: null };
  if (LIST_EVENTS.includes(m?.type)) {
    missed.clear();
    out.soon = true;
    // 한 방만 가리키는 목록 사건(다른 기기의 즐겨찾기·알림 끄기, 바뀐 방 한 줄·지운 방)은 뒤쪽 줄 가운데 그 방만 다시 물어요(Mac 과 같은 범위)
    const one = m.type === 'room.prefs' ? m.roomId : m.type === 'rooms.changed' ? m.room?.id ?? m.removed : null;
    out.rid = Number(one) || null;
    out.full = FULL_EVENTS.includes(m.type) || (m.type === 'rooms.changed' && !out.rid);
    // 보관을 푼 방·모르는 방 한 줄(rooms.changed room): 목록에 없으면 ids= 로 받아 정렬 자리에 끼워요(전에 빠진 방이면 다시 받기의 touch 로는 묻지 않아요)
    if (paged && m.type === 'rooms.changed' && m.room && !m.room.archived && out.rid && !rooms.some((r) => r.id === out.rid)) out.lookup = out.rid;
  }
  if (m?.type === 'read') {
    // 내가 방금 이 폰에서 보낸 읽음은 다시 받지 않아요(목록은 보낼 때 그 자리에서 고침). 다른 기기·모두 읽음은 다시 받고, 스레드는 방에 안 읽음이 남았을 때만요.
    const key = readKey(m.roomId, m.threadId);
    const own = !m.all && readSentOf(key) >= (m.lastId || 0);
    if (own) noteSkipped(key);
    if (!own || (m.threadId && rooms.find((r) => r.id === Number(m.roomId))?.unread > 0)) { out.soon = true; out.rid = m.all ? null : Number(m.roomId) || null; }
  }
  if (m?.type !== 'event') return out;
  const rid = Number(m.roomId || m.data?.roomId);
  if (ROOM_EVENTS.includes(m.event)) {
    missed.clear();
    out.soon = true;
    out.rid = rid || null;
    // 쪽으로 받는 중에 받지 않은 방이 바뀜(들어감·보관 풂 등): 첫 쪽에 없을 수 있어 그 방 줄을 물어 끼워요
    if (paged && rid && !rooms.some((r) => r.id === rid)) out.lookup = rid;
  }
  if (m.event === 'message.created') {
    if (!rooms.some((r) => r.id === rid)) {
      if (!missed.has(rid)) {
        missed.add(rid);
        if (partial) out.lookup = rid;
        else out.soon = true;
      }
    } else {
      const watching = !!view && view.atEnd && !backgrounded && view.roomId === rid && view.threadId === Number(m.data?.threadId);
      out.apply = { rid, data: m.data, watching };
    }
  }
  // 글이 고쳐지거나 지워지면 수·미리보기를 다시 받아요(Mac 과 같은 규칙: 안 읽은 글이 있는 방, 또는 미리보기가 바로 그 글인 방).
  if (m.event === 'message.updated' && updateNeedsList(rooms.find((r) => r.id === rid), m.data)) { out.soon = true; out.rid = rid || null; }
  return out;
}

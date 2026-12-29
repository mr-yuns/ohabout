// 방이 있던 워크스페이스를 기억해, 워크스페이스와 함께 사라진 방(거기서 빠졌거나 지워짐)인지 가려요. 방·워크스페이스 번호뿐이라 계정마다 비밀이 아닌 설정에 둬요.
// 나간 까닭을 알려 주는 서버(GET /api/me/left-rooms)면 그 답을 쓰고, 이 기억은 그것을 모르는 옛 서버에서만 봐요(session.js #sweepDrafts).
// 다시 들어오거나 되살릴 수 있어서 그 방에 쓰던 글과 보내지 못한 글은 두고, 스스로 나갔거나 내보내졌거나 지워진 방의 것만 지워요.
// 다시 들어와도 채널에는 따로 초대받아야 해서, 한 번 함께 사라진 방은 돌아올 때까지 그대로 기억해요.
import { DRAFT_KEEP_MS } from './draftStore.js';

/** read(): 적어 둔 글(없으면 '') · write(글) */
export function createRoomPlaces({ read, write, now = Date.now }) {
  // 방 번호 → 워크스페이스 번호. 함께 사라진 방은 -그때(밀리초)
  const load = () => { try { return JSON.parse(read() || '{}') || {}; } catch { return {}; } };
  const save = (was, next) => { const text = JSON.stringify(next); if (text !== JSON.stringify(was)) write(text); };
  return {
    /** 워크스페이스에서 빠지며 이 방에서도 빠짐(서버 알림) */
    left(roomId) { const was = load(); if (!(was[roomId] < 0)) save(was, { ...was, [roomId]: -now() }); },
    /** 새로 받은 목록(열쇠 보관소의 rooms·spaces). 쓰던 글이 남는 기한이 지난 것은 잊어요 */
    seen(rooms, spaces) {
      const was = load();
      const next = {};
      for (const [id, place] of Object.entries(was)) {
        if (rooms.has(Number(id))) continue;
        if (place < 0 ? -place > now() - DRAFT_KEEP_MS : !spaces.has(place)) next[id] = place < 0 ? place : -now();
      }
      for (const [id, { spaceId }] of rooms) if (spaceId > 0) next[id] = spaceId;
      save(was, next);
    },
    /** 워크스페이스와 함께 사라진 방의 번호들 */
    away: () => { const was = load(); return new Set(Object.keys(was).filter((id) => was[id] < 0).map(Number)); },
  };
}

// 북마크 함께 쓰기: 한 사람의 모든 기기가 같은 북마크를 봐요. 서버에는 메시지 번호와 누른 때만 있어요(글 내용·미리보기·채널 이름은 받지 않음).
// 북마크 하나가 한 줄이에요. 뺀 것도 "뺐음"(off)으로 남겨, 오래 꺼져 있던 기기가 되살리지 못하게 해요(기간으로 지우지 않고, 최근 5,000개까지).
//   · 나중에 누른 것이 이겨요. 기기 시계는 서로 달라 "누른 지 얼마나 됐는지"(ago)를 받아 서버 시계로 바꿔 견줘요. 앱이 재 둔 서버 시계로 적은 때(chosenAt)가 있으면 가는 데 걸린 시간도 빼요(userSettings.mjs readPick).
//   · 지금 상태를 보고 누른 것(base 가 지금 줄의 때와 같음)은 늘 이겨요: 느린 연결에서 넣기가 늦게 닿아도, 그 답을 보고 뺀 것이 지지 않게.
//   · 기기에는 있는데 서버 목록에 없는 것(seq)은 줄이 아예 없거나 그보다 먼저 뺀 것일 때만 더해요. seq 가 그대로 때(at)가 돼요.
//     함께 쓰기 전부터 있던 것은 그 기기에서의 차례(1, 2, …. 클수록 새것이고 새로 누른 것보다 뒤), 서버의 자료를 사본으로 되돌려 잃은 것은 전에 이 서버가 준 때예요.
// 그 글이 있는지, 읽을 수 있는지는 답하지 않아요. 읽는 길은 여전히 채널의 권한을 거쳐요.

import { isAhead, readPick } from './userSettings.mjs';

export const BOOKMARKS_PER_REQUEST = 500;
export const BOOKMARKS_MAX = 5000; // 한 사람이 둘 수 있는 북마크 수. 뺀 표시도 이만큼까지만(오래된 것부터 지움)

const id = (v) => Number.isSafeInteger(v) && v > 0;
const span = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
/** 앱이 보낸 바꿀 것의 모양이 맞는지 */
export const validBookmarks = (items) => Array.isArray(items) && items.length <= BOOKMARKS_PER_REQUEST
  && items.every((x) => id(x?.roomId) && id(x.messageId) && typeof x.on === 'boolean' && (x.seq === undefined ? span(x.ago) : x.on && id(x.seq)));

export function createBookmarks(db, clock) {
  const q = {
    list: db.prepare('SELECT room_id, message_id, at FROM bookmarks WHERE user_id = ? AND off = 0 ORDER BY at DESC, message_id DESC'),
    get: db.prepare('SELECT at, off FROM bookmarks WHERE user_id = ? AND room_id = ? AND message_id = ?'),
    put: db.prepare(`INSERT INTO bookmarks (user_id, room_id, message_id, at, off) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id, room_id, message_id) DO UPDATE SET at = excluded.at, off = excluded.off`),
    count: db.prepare('SELECT COUNT(*) AS n FROM bookmarks WHERE user_id = ? AND off = ?'),
    trim: db.prepare(`DELETE FROM bookmarks WHERE user_id = ?1 AND off = 1 AND (room_id, message_id) IN (
      SELECT room_id, message_id FROM bookmarks WHERE user_id = ?1 AND off = 1 ORDER BY at DESC, message_id DESC LIMIT -1 OFFSET ${BOOKMARKS_MAX})`),
  };
  return {
    list: (userId) => q.list.all(userId).map((r) => [r.room_id, r.message_id, r.at]),
    /**
     * 바꾸기(asked 는 validBookmarks 를 지난 것. 부르는 쪽이 한 트랜잭션으로 감쌈).
     * @returns {{ items: object[], changed: object[] }} items: 보낸 줄마다 서버의 지금 상태(자리가 없어 넣지 못한 줄은 빠짐), changed: 이번에 바뀐 것
     */
    change(userId, asked) {
      const items = [], changed = [], now = clock();
      let free = null, dropped = false;
      for (const x of asked) {
        const row = q.get.get(userId, x.roomId, x.messageId);
        const out = (at, on, fresh) => { const item = { roomId: x.roomId, messageId: x.messageId, on, at }; items.push(item); if (fresh) changed.push(item); };
        const pressed = x.seq === undefined ? Math.max(1, Math.floor(now - Math.min(x.ago, now) - (readPick({ chosenAgo: x.ago, chosenAt: x.chosenAt }, now).trip || 0))) : Math.min(x.seq, now);
        // 있던 때가 지금보다 앞날이면 그 뒤에 서버 시계가 뒤로 간 것이라 견주지 않고, 지금 누른 것을 받아요
        if (row && (x.seq === undefined ? !isAhead(row.at, now) && pressed <= row.at && x.base !== row.at : !row.off || pressed <= row.at)) { out(row.at, !row.off, false); continue; }
        if (x.on && (!row || row.off)) {
          free ??= BOOKMARKS_MAX - q.count.get(userId, 0).n;
          if (free <= 0) continue;
          free -= 1;
        } else if (!x.on && row && !row.off && free !== null) free += 1;
        const at = Math.max(pressed, row ? row.at + 1 : 1);
        q.put.run(userId, x.roomId, x.messageId, at, x.on ? 0 : 1);
        dropped ||= !x.on;
        out(at, x.on, true);
      }
      if (dropped && q.count.get(userId, 1).n > BOOKMARKS_MAX) q.trim.run(userId);
      return { items, changed };
    },
  };
}

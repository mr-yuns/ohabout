// 북마크(Mac 의 app/electron/bookmarks.mjs 와 같은 규칙): 서버·계정별로 글 번호만 이 폰에 저장하고, 본문은 목록을 열 때 서버에서 받아 풀어 읽어요.
// 저장소는 비밀이 아닌 설정 보관소(prefs, 문자열 하나)예요. 글 번호만 있어서 본문은 이 폰에 남지 않아요.
import { t as tNow } from '@core/i18n/index.mjs';
import { previewFields } from '@core/l10n.mjs';

const MAX = 500;
const ok = (n) => Number.isSafeInteger(n) && n > 0;

export function createBookmarks({ prefs, api, scope }) {
  const key = () => {
    const s = scope();
    if (!s) throw new Error(tNow('mobile.bridge.needLogin'));
    return `bookmarks:${s}`;
  };
  const refs = () => {
    if (!scope()) return []; // 로그인 전(로그아웃 중)에는 화면이 부르는 읽기가 예외 없이 빈 목록
    const saved = prefs.get(key());
    let list;
    try { list = JSON.parse(saved || '[]'); } catch { list = []; }
    return Array.isArray(list) ? list.filter((r) => ok(r?.roomId) && ok(r?.messageId)).map((r) => ({ roomId: r.roomId, messageId: r.messageId, threadId: ok(r.threadId) ? r.threadId : null })) : [];
  };
  const write = (list) => { prefs.set(key(), JSON.stringify(list.slice(0, MAX))); return list; };
  const has = (roomId, messageId) => refs().some((r) => r.roomId === roomId && r.messageId === messageId);

  return {
    refs,
    has,
    /** 북마크 넣기·빼기. 넣을 때는 그 글이 지금 읽을 수 있는지 서버에 물어요(지워졌거나 잠긴 글은 안 됨). */
    async set(roomId, messageId, on) {
      if (!ok(roomId) || !ok(messageId)) throw new Error(tNow('mobile.bridge.badMessageId'));
      let threadId = null;
      if (on) {
        const { message } = await api('GET', `/api/rooms/${roomId}/messages/${messageId}`);
        if (!message || message.deleted || message.locked) throw new Error(tNow('mobile.bridge.cantBookmark'));
        threadId = message.threadId || null;
      }
      const next = refs().filter((r) => r.roomId !== roomId || r.messageId !== messageId);
      if (on) next.unshift({ roomId, messageId, threadId });
      return write(next);
    },
    /** 목록: 글마다 방 이름·본문·쓴 사람을 채워요. 방에서 나갔거나 글을 못 읽으면 unavailable. */
    async list() {
      const list = refs();
      if (!list.length) return [];
      const [active, archived] = await Promise.all([api('GET', '/api/rooms'), api('GET', '/api/rooms?archived=1')]);
      const rooms = [...(active.rooms || []), ...(archived.rooms || [])];
      const joined = new Map(rooms.filter((r) => r.joined).map((r) => [r.id, r]));
      const one = async (ref) => {
        const room = joined.get(ref.roomId);
        if (!room) return { ...ref, roomTitle: rooms.find((r) => r.id === ref.roomId)?.title || '', dm: !!rooms.find((r) => r.id === ref.roomId)?.dm, unavailable: true };
        try {
          const { message } = await api('GET', `/api/rooms/${ref.roomId}/messages/${ref.messageId}`);
          if (!message || message.deleted || message.locked) return { ...ref, roomTitle: room.title, dm: !!room.dm, unavailable: true };
          return { ...ref, threadId: message.threadId || ref.threadId, roomTitle: room.title, dm: !!room.dm, kind: message.kind, ...previewFields(message), body: message.body || message.meta?.title || (message.meta?.ladder ? tNow('mobile.activity.ladderGame') : message.meta?.poll ? tNow('room.activity.poll') : message.meta?.game ? tNow('chat.turn.kind.game') : tNow('mobile.bridge.attached')), authorName: message.authorName || '', svcName: message.svcName || '', createdAt: message.createdAt || '' };
        } catch {
          return { ...ref, roomTitle: room.title, dm: !!room.dm, unavailable: true };
        }
      };
      // 최대 500개를 한꺼번에 묻지 않고 5개씩 나눠 받아요.
      const out = new Array(list.length);
      let next = 0;
      await Promise.all(Array.from({ length: Math.min(5, list.length) }, async () => {
        while (next < list.length) { const i = next++; out[i] = await one(list[i]); }
      }));
      return out;
    },
    /** 글이 지워졌을 때 등으로 목록에서만 빼기 */
    drop(roomId, messageId) { return write(refs().filter((r) => r.roomId !== roomId || r.messageId !== messageId)); },
    clear() { prefs.set(key(), '[]'); },
  };
}

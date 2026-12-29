// 북마크(Mac 의 app/electron/bookmarks.mjs 와 같은 규칙): 서버·계정별로 글 번호만 이 폰에 저장하고, 본문은 목록을 열 때 서버에서 받아 풀어 읽어요.
// 저장소는 비밀이 아닌 설정 보관소(prefs, 문자열 하나)예요. 글 번호만 있어서 본문은 이 폰에 남지 않아요.
// 내 다른 기기와 같게 맞추는 일은 core/bookmarkSync.mjs 가 해요(서버에도 번호와 때만 있음).
import { t as tNow } from '@core/i18n/index.mjs';
import { previewFields } from '@core/l10n.mjs';
import { goneError } from '@core/connection.mjs';
import { botFields } from '@core/botName.mjs';
import { BookmarkSync, readBookmarked } from '@core/bookmarkSync.mjs';

const ok = (n) => Number.isSafeInteger(n) && n > 0;

/** online: 서버에 이어져 있는지. onChange: 이 폰이나 다른 기기에서 바뀜(열려 있는 목록이 맞춤) · onLost: 누른 것을 올리지도 적지도 못함 */
export function createBookmarks({ prefs, api, scope, online = () => true, onChange = () => {}, onLost, waits }) {
  const keyOf = (s) => `bookmarks:${s}`;
  // 저장소가 가득 차 적지 못한 목록(계정 자리 → { had: 그때 저장소에 있던 글, text }): 적힐 때까지 이번 실행 동안 이것을 봐요.
  // 저장소의 글이 그 뒤에 바뀌었으면(잠가 둔 것을 합쳐 돌려놓음, session.js #backPrefs) 저장소가 나중 것이에요
  const spare = new Map();
  const textOf = (s) => {
    const had = prefs.get(keyOf(s)) || '', mine = spare.get(s);
    if (mine?.had === had) return mine.text;
    spare.delete(s);
    return had;
  };
  const saved = (s) => { try { return JSON.parse(textOf(s) || '[]'); } catch { return []; } };
  const sync = new BookmarkSync({
    read: saved,
    // 저장하지 못해도 던지지 않아서(platform.js) 읽어 보고 알아요
    write: (s, rows) => {
      const text = JSON.stringify(rows);
      prefs.set(keyOf(s), text);
      const had = prefs.get(keyOf(s)) || '';
      if (had === text) spare.delete(s); else spare.set(s, { had, text });
      return had === text;
    },
    api, scope, online, onChange, onLost, waits,
  });
  // 화면이 글마다 물어서(has) 저장된 글이 그대로면 앞에서 읽은 것을 써요
  let seen = { refs: [], marks: new Set() };
  const shown = () => {
    const s = scope(), text = s ? textOf(s) : null; // 로그인 전(로그아웃 중)에는 화면이 부르는 읽기가 예외 없이 빈 목록
    if (seen.s !== s || seen.text !== text) { const refs = sync.refs(); seen = { s, text, refs, marks: new Set(refs.map((r) => `${r.roomId}:${r.messageId}`)) }; }
    return seen;
  };

  return {
    refs: () => shown().refs,
    has: (roomId, messageId) => shown().marks.has(`${roomId}:${messageId}`),
    /** 이 폰에만 있어 로그아웃하면 사라질 북마크가 있는지 */
    onlyHere: () => sync.onlyHere(),
    /** 그 계정의 적어 둔 줄 그대로(적지 못해 메모리에만 있는 것까지) · 지운 계정의 메모리에 남은 것을 버림(session.js) */
    saved,
    forget: (s) => { spare.delete(s); },
    connected: () => sync.connected(),
    heard: (items) => sync.heard(items),
    /** 북마크 넣기·빼기. 넣을 때는 그 글이 지금 읽을 수 있는지 서버에 물어요(지워졌거나 잠긴 글은 안 됨). 끊겨 있으면 화면에 있는 글이라 그대로 넣고(threadId: 그 글의 스레드), 이어지면 맞춰요. */
    async set(roomId, messageId, on, threadId = null) {
      const s = scope();
      if (!s) throw new Error(tNow('mobile.bridge.needLogin'));
      if (!ok(roomId) || !ok(messageId)) throw new Error(tNow('mobile.bridge.processFailed'));
      const press = sync.press(roomId, messageId);
      let thread = ok(threadId) ? threadId : null;
      if (on && online()) {
        try {
          const { message } = await api('GET', `/api/rooms/${roomId}/messages/${messageId}`);
          if (!message || message.deleted || message.locked) throw new Error(tNow('mobile.bridge.cantBookmark'));
          thread = message.threadId || null;
        } catch (e) { if (e?.code !== 'offline') throw e; }
        if (scope() !== s) return shown().refs; // 그사이 계정을 바꿈
      }
      sync.set(roomId, messageId, !!on, thread, press);
      onChange();
      return shown().refs;
    },
    /** 목록: 글마다 방 이름·본문·쓴 사람을 채워요. 방에서 나갔거나 글이 지워졌으면 unavailable, 서버 오류·끊김으로 못 받았으면 failed(다시 받을 수 있음). */
    async list() {
      const list = shown().refs;
      if (!list.length) return [];
      const [active, archived] = await Promise.all([api('GET', '/api/rooms'), api('GET', '/api/rooms?archived=1')]);
      const rooms = new Map([...(active.rooms || []), ...(archived.rooms || [])].map((r) => [r.id, r]));
      const joined = (ref) => !!rooms.get(ref.roomId)?.joined;
      const read = await readBookmarked(api, list.filter(joined));
      return list.map((ref) => {
        const room = rooms.get(ref.roomId), row = { ...ref, roomTitle: room?.title || '', dm: !!room?.dm };
        if (!joined(ref)) return { ...row, unavailable: true };
        const { message, error } = read(ref);
        if (error) return { ...row, ...(goneError(error) ? { unavailable: true } : { failed: true }) };
        if (!message || message.deleted || message.locked) return { ...row, unavailable: true };
        return { ...row, threadId: message.threadId || ref.threadId, kind: message.kind, ...previewFields(message), body: message.body || message.meta?.title || (message.meta?.ladder ? tNow('mobile.activity.ladderGame') : message.meta?.poll ? tNow('room.activity.poll') : message.meta?.game ? tNow('chat.turn.kind.game') : tNow('mobile.bridge.attached')), authorName: message.authorName || '', ...botFields(message), createdAt: message.createdAt || '' };
      });
    },
  };
}

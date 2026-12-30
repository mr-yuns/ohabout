// 메모장에 적는 글을 서버가 받을 때까지 이 Mac 에 남겨요(lib/memoSaver.js 의 box): 다른 곳에 갔다 와도, 앱을 껐다 켜도 이어 써요.
// 키가 계정의 쓰던 글(draft:<서버>:<계정>:)로 시작해 로그아웃하거나 계정을 뺄 때 함께 지워져요(lib/draftKey.js sessionKeys·dropDraftsOf).
import { newMemoId } from '../../core/memos.mjs';

export const memoDraftBase = (serverUrl, userId) => (serverUrl && userId ? `draft:${serverUrl}:${userId}:memo:` : '');
const NEW = 'new'; // 예전 홈의 쓰기 칸에 쓰던 글(글 그대로). 새 메모는 new:<번호>

/** 남긴 글 하나를 읽을 수 있는 모양으로(아니면 null). 폰의 보관(mobile/src/ui/memoDraft.js)도 같은 모양이에요 */
export function keptMemo(id, v) {
  if (!v || typeof v.text !== 'string' || !v.text.trim()) return null;
  const base = v.base?.id ? v.base : null;
  if (base && String(base.id) !== String(id)) return null;
  return { id: base ? base.id : id, base, text: v.text, day: typeof v.day === 'string' ? v.day : '', at: typeof v.at === 'string' && v.at ? v.at : new Date().toISOString(), sent: [v.sent].flat().filter((x) => typeof x === 'string' && x), pinned: v.pinned === true };
}
/** 예전 앱의 쓰기 칸에 있던 글: 날짜를 정하지 않은 새 메모로 */
export const oldNewMemo = (text) => keptMemo(newMemoId(), { text });

/** base: memoDraftBase. 비었거나 저장이 막혀 있으면 이번 화면에서만 기억해요 */
export function memoDraftBox(storage, base) {
  const keyOf = (id, v) => `${base}${v.base ? '' : `${NEW}:`}${id}`;
  const keep = (id, v) => {
    if (!base) return;
    try {
      if (v) storage.setItem(keyOf(id, v), JSON.stringify(v));
      if (!v || v.base) storage.removeItem(`${base}${NEW}:${id}`); // 새 메모가 저장돼 고치는 글로 바뀜
      if (!v) storage.removeItem(`${base}${id}`);
    } catch { /* 저장이 막혀 있으면 이번 화면에서만 */ }
  };
  return {
    keep,
    read() {
      const out = [];
      if (!base) return out;
      try {
        for (const k of Object.keys(storage)) {
          if (!k.startsWith(base)) continue;
          const name = k.slice(base.length);
          if (name === NEW) {
            const old = oldNewMemo(storage.getItem(k) || '');
            if (old) { out.push(old); keep(old.id, old); }
            storage.removeItem(k);
            continue;
          }
          try {
            const fresh = name.startsWith(`${NEW}:`);
            const row = keptMemo(fresh ? name.slice(NEW.length + 1) : name, JSON.parse(storage.getItem(k)));
            if (row && !!row.base === !fresh) out.push(row);
          } catch { /* 읽을 수 없는 것은 없는 것으로 */ }
        }
      } catch { /* 위와 같음 */ }
      return out;
    },
  };
}

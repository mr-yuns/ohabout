// 메모장에 적는 글을 서버가 받을 때까지 이 폰에 남겨요(@app/lib/memoSaver.js 의 box): 다른 화면에 갔다 와도, 앱을 껐다 켜도 이어 써요.
// 방 입력칸처럼 이 폰의 잠긴 보관(room.drafts, bridge/draftStore.js)의 한 자리에 모아 두어 로그아웃하면 함께 지워지고, 계정을 바꾸면 그 계정으로 돌아왔을 때 이어져요.
import { keptMemo, oldNewMemo } from '@app/lib/memoDraft.js';

const SCOPE = 'memo:new';

export function memoDraftBox(room) {
  const store = room.drafts || null;
  const rows = new Map(); // 메모 번호 → 남길 값
  const value = () => (rows.size ? { memos: Object.fromEntries(rows) } : null);
  const was = store?.attach(SCOPE, { read: value, clear: () => rows.clear() });
  const old = was?.text ? oldNewMemo(String(was.text)) : null; // 예전 앱의 쓰기 칸에 쓰던 글
  const found = [...Object.entries(was?.memos || {}).map(([id, v]) => keptMemo(id, v)), old].filter(Boolean);
  for (const x of found) rows.set(String(x.id), x);
  if (old) store.touch(SCOPE, false); // 새 모양으로 다시 남겨요
  return {
    read: () => found,
    keep(id, v) {
      if (v) rows.set(String(id), v); else if (!rows.delete(String(id))) return;
      store?.touch(SCOPE, !rows.size);
    },
  };
}

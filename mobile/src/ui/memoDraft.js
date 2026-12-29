// 내 메모의 쓰기 칸에 쓰던 글: 다른 화면에 갔다 와도, 앱을 껐다 켜도 남아요. 방 입력칸처럼 이 폰의 잠긴 보관(room.drafts, bridge/draftStore.js)에 두어
// 로그아웃하면 함께 지워지고, 계정을 바꾸면 그 계정으로 돌아왔을 때 다시 보여요.
const SCOPE = 'memo:new';
const kept = new WeakMap(); // room → { epoch, store, text }

export function memoDraft(room) {
  const store = room.drafts || null;
  let own = kept.get(room);
  if (!own || own.epoch !== room.epoch || own.store !== store) {
    const next = { epoch: room.epoch, store, text: '' };
    next.text = String(store?.attach(SCOPE, { read: () => (next.text ? { text: next.text } : null), clear: () => { next.text = ''; } })?.text || '');
    kept.set(room, next);
    own = next;
  }
  const set = (text) => { own.text = text; store?.touch(SCOPE, !text); };
  return { text: own.text, set, /** 저장한 글을 지워요. 그사이 이어 쓴 글이면 그대로 둬요 */ saved: (text) => { if (own.text === text) set(''); return own.text; } };
}

// 홈의 내 메모에 쓰던 글(새 메모, 고치던 메모)을 이 Mac 에 남겨요: 다른 곳에 갔다 와도, 앱을 껐다 켜도 이어 써요.
// 키가 계정의 쓰던 글(draft:<서버>:<계정>:)로 시작해 로그아웃하거나 계정을 뺄 때 함께 지워져요(lib/draftKey.js sessionKeys·dropDraftsOf).
export const memoDraftBase = (serverUrl, userId) => (serverUrl && userId ? `draft:${serverUrl}:${userId}:memo:` : '');
const NEW = 'new';

/** 남은 글: { text: 새 메모, edits: Map(메모 번호 → { base: 고치기 시작한 메모, text }) } */
export function readMemoDrafts(storage, base) {
  const edits = new Map();
  let text = '';
  if (!base) return { text, edits };
  try {
    text = storage.getItem(base + NEW) || '';
    for (const k of Object.keys(storage)) {
      if (!k.startsWith(base) || k === base + NEW) continue;
      try {
        const kept = JSON.parse(storage.getItem(k));
        if (kept?.base?.id && String(kept.base.id) === k.slice(base.length) && typeof kept.text === 'string') edits.set(kept.base.id, kept);
      } catch { /* 읽을 수 없는 것은 없는 것으로 */ }
    }
  } catch { /* 저장이 막혀 있으면 이번 화면에서만 */ }
  return { text, edits };
}

const put = (storage, key, value) => { try { if (value) storage.setItem(key, value); else storage.removeItem(key); } catch { /* 저장이 막혀 있으면 이번 화면에서만 */ } };
export const keepNewMemo = (storage, base, text) => { if (base) put(storage, base + NEW, text); };
/** 고치던 글. memo 가 없거나 원래 글과 같으면 지워요 */
export const keepMemoEdit = (storage, base, id, memo, text) => { if (base) put(storage, `${base}${id}`, memo && text !== memo.text ? JSON.stringify({ base: memo, text }) : ''); };
/** 저장한 새 메모를 지워요. 그사이 이어 쓴 글이면 그대로 둬요(화면을 떠난 뒤 저장이 끝나도 같은 글이 되살아나지 않게) */
export function dropSavedMemo(storage, base, saved) {
  try { if (base && storage.getItem(base + NEW) === saved) storage.removeItem(base + NEW); } catch { /* 위와 같음 */ }
}

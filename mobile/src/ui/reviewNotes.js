// 변경 사항에 단 의견과 쓰다 만 의견(@app/lib/review.js)을 이 폰에 남겨요: 시트를 닫거나 앱을 껐다 켜도 그 작업에 그대로 있어요.
// 쓰던 글과 같은 잠긴 보관(room.drafts, bridge/draftStore.js)에 두어 계정마다 따로이고, 로그아웃하거나 작업을 지우면 함께 사라져요.
import { clearReviewNotes, keepReview, setReviewComments, reviewDrafts, closeReviewDraft, reviewLineKey } from '@app/lib/review.js';

export const reviewScope = (scopeKey) => `${scopeKey}/review`; // 'room:<방>/…' 이면 나간 채널의 글과 함께 지워짐(draftStore.js roomOf)
const NOWHERE = { getItem: () => null, setItem() {}, removeItem() {} };
const storages = new WeakMap(); // DraftStore → keepReview 가 쓰는 저장소 모양

function storageOf(store, scopeKey) {
  let all = storages.get(store);
  if (!all) storages.set(store, all = new Map());
  if (!all.has(scopeKey)) {
    const at = reviewScope(scopeKey);
    let notes = null;
    notes = store.attach(at, {
      read: () => (notes ? { notes } : null),
      clear: () => {
        notes = null;
        setReviewComments(scopeKey, []);
        for (const d of reviewDrafts(scopeKey)) closeReviewDraft(scopeKey, reviewLineKey(d));
      },
    })?.notes || null;
    all.set(scopeKey, {
      getItem: () => notes,
      setItem: (_name, value) => { notes = value; store.touch(at, false); },
      removeItem: () => { notes = null; store.touch(at, true); },
    });
  }
  return all.get(scopeKey);
}

/** 이 계정의 의견을 쓰게 해요(시트를 그리기 전에). 로그인이 바뀌었으면 메모리에 있던 것은 버리고 이 계정의 것을 읽어요. */
export function keepReviewNotes(room, userId, scopeKey) {
  const mine = !!room.drafts && room.user?.id === userId; // 계정을 바꾸는 사이에 그려진 앞 계정의 화면은 새 계정의 보관에 닿지 않게
  keepReview(scopeKey, `${room.epoch ?? 0}:${userId || 0}:${mine ? 1 : 0}:${scopeKey}`, mine ? storageOf(room.drafts, scopeKey) : NOWHERE);
}

export const forgetReviewNotes = clearReviewNotes;

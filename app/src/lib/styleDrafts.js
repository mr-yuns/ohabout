// "다음에도 이렇게 할까요?" 카드(MyStyleAsk.jsx)에서 고르고 고치던 것을 물음마다 이 창의 메모리에 둬요: 다른 탭이나 채널에 다녀와도 남아요.
// 디스크에는 쓰지 않고, 답하면 지우고, 로그아웃·계정 바꾸기로 모두 비워요(AiChat.jsx clearAiDrafts).
const drafts = new Map(); // `${roomId}:${askId}` → { checked, editing, edits }

export const styleDraft = (key) => drafts.get(key) || null;
export const keepStyleDraft = (key, draft) => { drafts.set(key, draft); };
export const dropStyleDraft = (key) => { drafts.delete(key); };
export const clearStyleDrafts = () => { drafts.clear(); };

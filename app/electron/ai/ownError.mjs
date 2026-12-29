// 어댑터(ai/*.mjs)가 직접 쓴 오류(own: true). friendlyAiError 는 공급자의 원문 오류와 구별해 그대로 보여 줘요(언어와 상관없이).
export const ownError = (message, extra = {}) => Object.assign(new Error(message), { own: true, ...extra });

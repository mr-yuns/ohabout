// 이 앱이 직접 만든 오류(t 로 쓴 안내 글)에 다는 표시. 화면은 이 표시가 있는 글만 그대로 보여 주고,
// 라이브러리·시스템이 낸 오류 글은 일반 안내로 바꿔요(언어와 무관). 한국어 출력은 그대로입니다.
export const localError = (message, props = {}) => Object.assign(new Error(message), { local: true }, props);

/** 화면에 그대로 보여 줘도 되는 오류인가: 우리가 만든 것만 true(라이브러리·시스템 오류는 false). */
export const isLocalError = (e) => e?.local === true;

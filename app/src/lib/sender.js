// 지금 화면이 보여 주는 계정({ serverUrl, userId }, 로그인 화면이면 null). App.jsx 가 그릴 때마다 적고, main.jsx 가 메인에 보내는 요청에 실어요.
// 계정을 바꾸는 동안 메인은 화면보다 먼저 새 계정이 돼요: 그 틈에 넘어간 앞 계정의 글을 메인이 알아보고 돌려보내요(main.mjs mustBeSender).
let now = null;
export const setSender = (who) => { now = who; };
export const senderNow = () => now;

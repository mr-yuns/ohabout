// 보내기 동의를 거둔 일을 다시 보낼 때 묻는 길: window.room(main.jsx)이 부르고, 묻는 창은 앱 화면(App.jsx useBotConsent 의 동의 창)이 맡아요.
let ask = null;
export function onSendConsent(fn) { ask = fn; return () => { if (ask === fn) ask = null; }; }
/** → 모두 허용했는지. 묻는 화면이 없으면(로그인 전 등) 허용하지 않은 것 */
export const allowSend = (grants) => Promise.resolve(ask ? ask(grants) : false);

// 글과 파일은 보내기를 누른 그 로그인으로만 나가요. 보내기까지 기다리는 사이(파일 읽기·올리기, 위치 묻기, 명단, 동의) 로그아웃하거나 계정을 바꿨으면 멈춰요.
// 서버 요청 하나하나는 부른 때의 로그인에 묶여 있어요(session.js api, core/content.mjs: 그사이 바뀌면 오류). 그 앞이나 사이에 다른 기다림이 있으면 다음 요청이 새 로그인을 집으므로, 누른 때 한 번만 붙들고 요청마다 앞에서 봐요.

/** 지금 로그인을 붙들어요. 돌려주는 함수를 서버로 보내기 바로 앞에서 부르면, 그사이 바뀌었을 때 'cancelled' 로 멈춰요(멈춘 글은 앞 계정의 "보내지 못한 글"로 남음). */
export function sameLogin(room) {
  const { epoch } = room;
  return () => { if (room.epoch !== epoch) throw Object.assign(new Error(''), { code: 'cancelled' }); };
}
/** 로그인이 바뀌어 멈춘 것인지: 새 계정의 화면에 앞 계정의 일을 알리지 않아요 */
export const leftLogin = (e) => e?.code === 'cancelled' && !e.place;

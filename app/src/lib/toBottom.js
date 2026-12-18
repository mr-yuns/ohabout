// 대화 목록의 '맨 아래로' 단추를 보일지(2026-12-18 소유자 결정: 조금만 올려도 보여요).
// 예전에는 Mac 에이전트 화면에 새 내용이 생겼을 때만, 폰 에이전트 화면에는 단추가 없었어요. Mac·폰 에이전트 대화가 같은 기준을 써요.
export const TO_BOTTOM_PX = 200;

/** 맨 아래에서 TO_BOTTOM_PX 넘게 올라와 있으면 true. */
export const awayFromBottom = (el) => !!el && el.scrollHeight - el.scrollTop - el.clientHeight > TO_BOTTOM_PX;

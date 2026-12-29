// 대화 목록의 '맨 아래로' 단추를 보일지(2026-12-18 소유자 결정: 조금만 올려도 보여요).
// 예전에는 Mac 에이전트 화면에 새 내용이 생겼을 때만, 폰 에이전트 화면에는 단추가 없었어요. Mac·폰 에이전트 대화가 같은 기준을 써요.
export const TO_BOTTOM_PX = 200;

/** 맨 아래에서 TO_BOTTOM_PX 넘게 올라와 있으면 true. */
export const awayFromBottom = (el) => !!el && el.scrollHeight - el.scrollTop - el.clientHeight > TO_BOTTOM_PX;

// 굴리지 않아도 끝이 다 보이는지(목록 칸이 커지거나 글이 줄어서). 목록 아래 여백(8px 이상)보다 작아야 마지막 글이 잘려 보일 때는 아니에요.
export const END_PX = 8;
export const endInView = (el) => !!el && el.clientHeight > 0 && el.scrollHeight - el.scrollTop - el.clientHeight <= END_PX;

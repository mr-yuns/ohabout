import { t as tNow } from '../../core/i18n/index.mjs';
// "새 구성원에게 이전 대화 보이기"(방 설정)와 지난 대화 받기에 쓰는 화면 글(순수 함수. 시험: test/history.test.mjs).

// 초대 창의 한 줄 안내: 이 방에 초대받는 사람이 이전 대화를 보는지. 이 값을 모르는 예전 서버와 1:1 대화에는 붙이지 않습니다.
export const inviteHistoryNote = (room) => (!room || room.dm || !('historyVisible' in room) ? '' : room.historyVisible ? tNow('misc.history.visible') : tNow('misc.history.hidden'));

// 방 나가기 확인 창: 질문 한 줄 + 흐린 보조 한 줄. 나가면 이 Mac 의 그 방 대화 사본을 지우는데, 방 서버가 대화를 보관하기 전에 받은 글은
// 이 Mac 에만 있어 다시 초대받아도 돌아오지 않습니다.
export const leaveRoomAsk = (title, closesRequests = false) => tNow(closesRequests ? 'misc.leave.roomRequests' : 'misc.leave.room', { title });

// 새 Mac 에서 처음 로그인했을 때처럼 지난 대화를 뒤에서 받는 동안 찾기 창에 보이는 한 줄
export const historyFilling = () => tNow('misc.history.filling');

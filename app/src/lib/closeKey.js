import { chatCloseTarget } from './chatDesk.js';
import { deskCloseTarget } from './sessionDesk.js';

/**
 * ⌘W 가 할 일(대화 화면·에이전트 화면·별도 창이 함께 씀).
 * overlay: 앱 위에 떠 있는 것이 있음(App 의 overlay). 그 창이 잠깐 그려지지 않을 때도 있어서
 *   (작업 공간에 맡기기 창의 '메시지 고르기' 중 등) 화면에 보이는 대화상자만으로 따지지 않습니다.
 * chat: 대화 화면이 보이면 그 탭·분할 상태(lib/chatDesk.js), desk: 에이전트 화면이 보이면 그 탭·분할 상태(lib/sessionDesk.js).
 *   둘 다 없으면(별도 창의 대화·탭이 없는 다른 화면) 닫을 탭이 없는 것으로 봅니다.
 * work: 한 작업 공간에서 두 책상(채팅·에이전트 대화)이 함께 보이는 중(lib/workspace.js). 이때 포커스 책상에 닫을 것이 없으면 창을 닫지 않고 그 책상을 접어요.
 * → 'tab' 현재 탭 닫기 | 'pane' 빈 칸 닫기 | 'collapse' 포커스 책상 접기 | 'window' 창 닫기 | 'blocked' 아무것도 하지 않음(키만 삼킴)
 */
export function closeKeyAction({ overlay = false, chat = null, desk = null, work = false } = {}) {
  if (overlay) return 'blocked';
  let target = 'window';
  if (desk) target = deskCloseTarget(desk);
  else if (chat) {
    target = chatCloseTarget(chat);
    if (target === 'none') return 'blocked';
  }
  return target === 'window' && work ? 'collapse' : target;
}

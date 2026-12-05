// 앱 왼쪽 사이드바 숨기기(순수 함수). 숨김 상태는 이 Mac 에 기억하고(localStorage), 숨겨 둔 동안 놓치면 안 되는 신호가 있으면
// 펼치기 단추에 점을 찍습니다. 시험: test/sidebarPref.test.mjs
import { badgeCount } from '../../electron/notifyRules.mjs';

export const SIDEBAR_HIDDEN_KEY = 'ohabout:sidebarHidden';
export const SIDEBAR_SHORTCUT = '⌘\\';

/** 기억해 둔 숨김 상태('1' 이면 숨김). 읽지 못하면 보임. */
export function readSidebarHidden(storage) {
  try { return storage?.getItem(SIDEBAR_HIDDEN_KEY) === '1'; } catch { return false; }
}

export function writeSidebarHidden(storage, hidden) {
  try { storage?.setItem(SIDEBAR_HIDDEN_KEY, hidden ? '1' : '0'); } catch { /* 저장하지 못해도 이번 실행에서는 그대로 */ }
}

/**
 * 사이드바를 숨긴 동안 펼치기 단추에 보일 신호(없으면 ''): 승인 대기 > 업데이트 실패 > 내 차례 > 메시지 보기 요청 > 가입 승인 대기
 * > 안 읽은 메시지·판정 요청(알림을 끈 채널은 빼고 셈, Dock 배지와 같은 규칙) > 업데이트 중 > 새 버전 > 새 릴리스 노트.
 * 사이드바 아래쪽에만 보이는 줄(업데이트·가입 승인 대기·메시지 보기 요청)과 계정 메뉴의 릴리스 노트 점도 여기서 알립니다.
 * Dock 배지를 꺼 두었거나 방해 금지여도 화면 안의 점은 보입니다.
 * 말풍선에 쓸 짧은 글을 돌려줍니다.
 * @param {{ update?: { version?: string }|null, updateStage?: string, pendingUsers?: number, keyAsks?: number, whatsNew?: boolean }} more
 *   updateStage: 업데이트 진행 줄의 단계(prepare·download·verify·install·restart·failed). pendingUsers 는 관리자에게만 넘깁니다.
 */
export function sidebarAttention({ rooms = [], turnCount = 0, approvals = 0, update = null, updateStage = '', pendingUsers = 0, keyAsks = 0, whatsNew = false } = {}) {
  if (approvals > 0) return '승인을 기다리는 요청이 있어요.';
  if (updateStage === 'failed') return '업데이트하지 못했어요.';
  if (turnCount > 0) return '내 차례가 있어요.';
  if (keyAsks > 0) return '메시지 보기 요청이 있어요.';
  if (pendingUsers > 0) return '가입 승인을 기다리는 사람이 있어요.';
  if (badgeCount(rooms) > 0) return '안 읽은 메시지가 있어요.';
  if (updateStage) return '업데이트하고 있어요.';
  if (update?.version) return '새 버전이 있어요.';
  if (whatsNew) return '새 릴리스 노트가 있어요.';
  return '';
}

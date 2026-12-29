// 대화(탭)마다 오른쪽 칸(내 AI·대화 정보)을 열어 두었는지 기억합니다(시험: test/roomPanes.test.mjs).
// 예전에는 앱 전체에 하나뿐이라 탭을 바꿔도 같은 칸이 그대로 열려 있었어요. 이제 탭마다 따로 열고 닫고,
// 처음 여는 대화는 두 칸 모두 닫힌 채로 시작합니다. 이 Mac 에만 서버·계정별로 둡니다(최근 300개 대화까지).
// 2026-11 사용자 결정: 내 AI·대화 정보는 오른쪽 칸 하나의 두 탭이에요. 저장 모양 { ai, info } 는 그대로 두고
// '칸이 열려 있고 그 탭을 고름'으로 읽어, 둘 중 하나만 참이에요(예전 값처럼 둘 다 참이면 기본 탭인 내 AI).

export const ROOM_PANES_MAX = 300;
const CLOSED = Object.freeze({ ai: false, info: false });

/** 저장한 글(JSON)을 [방 번호, { ai, info }] 순서 목록으로 읽습니다. 망가진 값은 빈 목록. */
export function parseRoomPanes(text) {
  try {
    const v = JSON.parse(text || '[]');
    if (!Array.isArray(v)) return [];
    return v.filter((row) => Array.isArray(row) && Number.isInteger(row[0]) && row[1] && typeof row[1] === 'object')
      .map(([id, p]) => [id, sideOpen(sideTab(p))]).slice(-ROOM_PANES_MAX);
  } catch { return []; }
}

/** 그 대화의 칸 상태(처음이면 둘 다 닫힘). */
export function panesFor(list, roomId) {
  const hit = list.find(([id]) => id === roomId);
  return hit ? hit[1] : CLOSED;
}

/** 칸 상태에서 고른 탭: 'ai' | 'info' | null(닫힘). 둘 다 참이면(예전 저장값) 기본 탭인 내 AI. */
export function sideTab(p) {
  return p?.ai ? 'ai' : p?.info ? 'info' : null;
}

/** 그 탭을 고른 칸 상태(null 이면 칸 닫힘). */
export function sideOpen(tab) {
  return { ai: tab === 'ai', info: tab === 'info' };
}

/** 단추로 칸을 처음 열 때의 탭: 내 AI(사용자 결정). 내 AI 를 쓸 수 없는 대화(구성원이 아님)는 대화 정보. */
export const defaultSideTab = (member) => (member ? 'ai' : 'info');

/** 분할한 대화 화면에서 포커스가 없는 칸(미리보기)에 보일 탭: 기억한 상태 그대로, 내 AI 는 내가 구성원인 대화에서만(포커스 칸과 같은 규칙. 아니면 대화 정보 탭). */
export function previewPanes(list, roomId, member) {
  const tab = sideTab(panesFor(list, roomId));
  return sideOpen(tab === 'ai' && !member ? 'info' : tab);
}

/** 그 대화의 칸 상태를 바꾼 새 목록(가장 최근 것을 뒤로, 상한을 넘으면 오래된 것부터 버림). */
export function setPanes(list, roomId, panes) {
  const next = list.filter(([id]) => id !== roomId);
  next.push([roomId, sideOpen(sideTab(panes))]);
  return next.slice(-ROOM_PANES_MAX);
}

/**
 * 대화를 포커스할 때 되살릴 칸 상태(2026-12-18 소유자 결정: 채널을 열면 채팅방이 먼저 보여요).
 * asked: 방을 열면서 함께 고른 탭(알림·승인·내 AI 열기, null 이면 닫음) → 그대로.
 * wasShown: 분할한 다른 칸에 이미 보이던 대화(칸을 눌러 포커스만 옮김) → 기억한 그대로.
 * 그 밖(목록·탭·찾기로 새로 연 대화) → 작업 공간(내 AI) 탭은 닫고, 대화 정보 탭은 기억한 그대로.
 */
export function enterPanes(p, { asked, wasShown = false } = {}) {
  if (asked !== undefined) return sideOpen(asked);
  if (wasShown) return p;
  return p?.ai ? CLOSED : p;
}

export const roomPanesKey = (serverUrl, userId) => `roomPanes:${serverUrl || ''}|${userId ?? ''}`;

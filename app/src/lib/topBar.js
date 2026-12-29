// 위 막대(창 맨 위 투명 틀) 안 세 칸의 자리: 워크스페이스 칸 + 입력창 칸 + 종 칸. 순수 계산이라 화면 없이 시험해요(test/topBar.test.mjs).
// 워크스페이스 칸 너비 = 목록 칸 너비 - 28(기본 236 - 28 = 208). 목록이 없거나 접힌 화면도 같은 너비라서 화면을 옮겨도 칸이 움직이지 않아요.
// 입력창 칸 자리는 워크스페이스 칸 오른쪽 8px 부터 종 칸 왼쪽 − 8px 까지이고, 칸(검색 알약)은 그 자리 가운데에 최대 640 너비로 놓여요(TopBar.jsx 가 --tb-cmd-w·--tb-cmd-x 로 넘김).
// 종 칸(정사각형 46)은 창 오른쪽 여백(8px)까지라 종 칸 오른쪽 끝 = 본문 카드 오른쪽 끝이에요. 입력창 자리가 240 보다 좁아지면 워크스페이스 칸을 줄여 지켜요.
export const TB_LEFT = 96; // 신호등 오른쪽(신호등 0~92)부터
export const TB_GAP = 8;
export const TB_RIGHT = 8;
export const TB_CMD_MIN = 240;
export const TB_CMD_MAX = 640; // 검색 알약 최대 너비
export const TB_USAGE = 96; // 사용 한도 알약의 자리('100%'까지 들어가는 너비)
export const TB_WS_MIN = 120;
export const TB_BELL = 46; // 종 칸(알림 단추): 입력창 칸과 같은 높이의 정사각형
export const TB_WS_TRIM = 28; // 목록 칸 너비에서 빼는 값(목록 줄 끝 8 + 막대 칸과 위 막대의 어긋남 20)

/**
 * sideW: 목록 칸 너비(끌어 바꾼 값이 있으면 그 값), winW: 창 너비.
 * 종 바로 왼쪽 사용 한도 알약의 자리(TB_USAGE + 간격 8)는 알약이 아직 없어도 비워 둬요. 알약은 켠 뒤 늦게 나타나는데, 그때 검색 알약이 옆으로 밀리면 화면이 흔들려 보여요(DM-48).
 * → { wsLeft, wsWidth, slotLeft, cmdLeft, cmdWidth, bellLeft, bellWidth } (창 왼쪽 기준 px, cmdLeft·cmdWidth 는 검색 알약)
 */
export function topBarCols(sideW, winW) {
  const usage = TB_USAGE + TB_GAP;
  const room = winW - TB_RIGHT - TB_LEFT - TB_GAP - usage;
  const wsWidth = Math.round(Math.max(TB_WS_MIN, Math.min(sideW - TB_WS_TRIM, room - TB_CMD_MIN - TB_GAP - TB_BELL)));
  const slotLeft = TB_LEFT + wsWidth + TB_GAP;
  const bellLeft = winW - TB_RIGHT - TB_BELL;
  const slot = bellLeft - TB_GAP - slotLeft; // 워크스페이스 칸과 종 사이
  const cmdWidth = Math.min(TB_CMD_MAX, slot - usage);
  const cmdLeft = Math.min(slotLeft + Math.round((slot - cmdWidth) / 2), slotLeft + slot - usage - cmdWidth); // 가운데, 사용 한도 자리와 겹치면 그만큼 왼쪽
  return { wsLeft: TB_LEFT, wsWidth, slotLeft, cmdLeft, cmdWidth, bellLeft, bellWidth: TB_BELL };
}

export const PALETTE_TOP = 8; // 위 막대 칸과 같은 위쪽 자리

/** 찾기 창 자리: 입력창 칸(검색 알약)의 왼쪽·위에서 펼치고 너비는 알약 너비 그대로(전체 화면처럼 큰 창에서도 알약과 같은 폭). cmdLeft·cmdWidth 는 topBarCols 의 값. → { left, top, width } (창 왼쪽·위 기준 px) */
export function paletteBox(cmdLeft, cmdWidth) {
  return { left: cmdLeft, top: PALETTE_TOP, width: cmdWidth };
}

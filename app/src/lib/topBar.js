// 위 막대(창 맨 위 투명 틀) 안 세 칸의 자리: 워크스페이스 칸 + 입력창 칸 + 종 칸. 순수 계산이라 화면 없이 시험해요(test/topBar.test.mjs).
// 워크스페이스 칸 너비 = 목록 칸 너비 - 28(기본 236 - 28 = 208). 목록이 없거나 접힌 화면도 같은 너비라서 화면을 옮겨도 칸이 움직이지 않아요.
// 입력창 칸은 그 오른쪽 8px 부터 종 칸 왼쪽 − 8px 까지, 종 칸(정사각형 46)은 창 오른쪽 여백(8px)까지라 종 칸 오른쪽 끝 = 본문 카드 오른쪽 끝이에요. 입력창이 240 보다 좁아지면 워크스페이스 칸을 줄여 지켜요.
export const TB_LEFT = 96; // 신호등 오른쪽(신호등 0~92)부터
export const TB_GAP = 8;
export const TB_RIGHT = 8;
export const TB_CMD_MIN = 240;
export const TB_WS_MIN = 120;
export const TB_BELL = 46; // 종 칸(알림 단추): 입력창 칸과 같은 높이의 정사각형
export const TB_WS_TRIM = 28; // 목록 칸 너비에서 빼는 값(목록 줄 끝 8 + 막대 칸과 위 막대의 어긋남 20)

/** sideW: 목록 칸 너비(끌어 바꾼 값이 있으면 그 값), winW: 창 너비. → { wsLeft, wsWidth, cmdLeft, cmdWidth, bellLeft, bellWidth } (창 왼쪽 기준 px) */
export function topBarCols(sideW, winW) {
  const room = winW - TB_RIGHT - TB_LEFT - TB_GAP;
  const wsWidth = Math.round(Math.max(TB_WS_MIN, Math.min(sideW - TB_WS_TRIM, room - TB_CMD_MIN - TB_GAP - TB_BELL)));
  const cmdLeft = TB_LEFT + wsWidth + TB_GAP;
  const bellLeft = winW - TB_RIGHT - TB_BELL;
  return { wsLeft: TB_LEFT, wsWidth, cmdLeft, cmdWidth: bellLeft - TB_GAP - cmdLeft, bellLeft, bellWidth: TB_BELL };
}

export const PALETTE_MAX = 900; // ⌘K 찾기 창 최대 너비
export const PALETTE_TOP = 8; // 위 막대 칸과 같은 위쪽 자리

/** 찾기 창 자리: 입력창 칸의 왼쪽·위에서 펼치고 너비는 칸 너비(최대 900). cmdLeft·cmdWidth 는 topBarCols 의 값. → { left, top, width } (창 왼쪽·위 기준 px) */
export function paletteBox(cmdLeft, cmdWidth) {
  return { left: cmdLeft, top: PALETTE_TOP, width: Math.min(PALETTE_MAX, cmdWidth) };
}

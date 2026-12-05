// 위 막대(창 맨 위 투명 틀) 안 두 칸의 자리: 워크스페이스 칸 + 입력창 칸. 순수 계산이라 화면 없이 시험해요(test/topBar.test.mjs).
// 워크스페이스 칸 너비 = 목록 칸 너비 - 28(기본 236 - 28 = 208). 목록이 없거나 접힌 화면도 같은 너비라서 화면을 옮겨도 칸이 움직이지 않아요.
// 입력창 칸은 그 오른쪽 8px 부터 창 오른쪽 여백(8px)까지, 본문 카드의 왼쪽 끝~오른쪽 끝과 같아요. 입력창이 240 보다 좁아지면 워크스페이스 칸을 줄여 지켜요.
export const TB_LEFT = 96; // 신호등 오른쪽(신호등 0~92)부터
export const TB_GAP = 8;
export const TB_RIGHT = 8;
export const TB_CMD_MIN = 240;
export const TB_WS_MIN = 120;
export const TB_WS_TRIM = 28; // 목록 칸 너비에서 빼는 값(목록 줄 끝 8 + 막대 칸과 위 막대의 어긋남 20)

/** sideW: 목록 칸 너비(끌어 바꾼 값이 있으면 그 값), winW: 창 너비. → { wsLeft, wsWidth, cmdLeft, cmdWidth } (창 왼쪽 기준 px) */
export function topBarCols(sideW, winW) {
  const room = winW - TB_RIGHT - TB_LEFT - TB_GAP;
  const wsWidth = Math.round(Math.max(TB_WS_MIN, Math.min(sideW - TB_WS_TRIM, room - TB_CMD_MIN)));
  const cmdLeft = TB_LEFT + wsWidth + TB_GAP;
  return { wsLeft: TB_LEFT, wsWidth, cmdLeft, cmdWidth: winW - TB_RIGHT - cmdLeft };
}

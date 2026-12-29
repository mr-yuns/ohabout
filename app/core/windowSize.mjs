// 창 크기 규칙(D-21, docs/design/principles.md '창 크기'): 화면이 깨지지 않는 가장 작은 크기를 정하고 그보다 작아지지 않게 해요.
// 앱 본체(electron/windowFit.mjs, 창을 만들고 최소 크기를 거는 쪽)와 화면(src/lib/layout.js·windowNeed.js, 연 칸에 필요한 크기를 셈하는 쪽)이 이 값을 함께 써서 어긋나지 않아요.

export const RAIL_W = 76; // 맨 왼쪽 떠 있는 막대 칸(별도 창에는 없음, shell.css --rail-col 과 같은 값). 목록을 접어도 같은 너비로 남아요.
export const TOP_H = 62; // 위 막대 자리(별도 창에는 없음, shell.css --top-h 와 같은 값)
export const SIDEBAR_W = 236; // 왼쪽 목록의 처음 너비(경계를 두 번 누르면 이 너비로 돌아감)
export const CHAT_MIN = 360; // 대화 본문 최소
export const PANE_GAPS = 10; // 채팅 칸이 못 쓰는 너비: 오른쪽 여백 8 + 카드 좌우 테두리(1 × 2)
export const PANE_LINE = 1; // 칸 사이 선

/** 목록을 연 채 대화 두 칸이 나란히 들어가는 너비: 막대 76 + 목록 236 + 칸 370 × 2 + 선 1 = 1053 */
export const TWO_PANES_W = RAIL_W + SIDEBAR_W + 2 * (CHAT_MIN + PANE_GAPS) + PANE_LINE;
/** 채팅 책상과 에이전트 책상을 좌우로 함께 보는 데 드는 너비 */
export const WORK_PAIR_MIN = 760;
/** 주 창과 따로 연 대화 창의 기본 최소 크기. 목록을 연 채 대화 두 칸(1053)도, 채널 옆에 에이전트를 놓은 것(76 + 236 + 760 = 1072)도 들어가요.
    칸을 더 열면 화면이 알려 준 만큼 커져요(src/lib/windowNeed.js → electron/windowFit.mjs). */
export const WINDOW_MIN = { width: Math.ceil(Math.max(TWO_PANES_W, RAIL_W + SIDEBAR_W + WORK_PAIR_MIN) / 10) * 10, height: 640 };
export const POPOUT_MIN = { width: 720, height: 640 };
/** 처음 여는 크기 */
export const WINDOW_FIRST = { width: 1360, height: 860 };
export const POPOUT_FIRST = { width: 1000, height: 760 };

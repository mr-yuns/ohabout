// 방 화면의 가로 배치 계산(화면 없이 시험할 수 있는 순수 함수)
// 배치: [사이드바] [채팅] [스레드] [내 AI] [방 정보]. 내 AI 는 채팅 왼쪽으로 옮길 수 있고, 방 정보는 늘 맨 오른쪽입니다.
// 채팅·내 AI 가 최소 너비를 지킬 수 없으면 방 정보가, 그래도 안 되면 내 AI 가 오른쪽에서 겹쳐 뜹니다(overlay).
// 스레드: 채팅 옆에 칸을 낼 수 있으면(채팅 최소 + 스레드 최소) 칸으로 놓이고 내 AI·방 정보와 함께 보입니다. 내 AI 까지 칸을 낼 수 없으면
// 내 AI 는 스레드 위에 겹쳐 뜹니다. 그보다 좁으면 스레드도 내 AI·대화 정보 칸과 같은 규칙으로 놓습니다: 채팅 위에 겹쳐 뜨지 않고,
// 채팅을 최소 너비까지 줄인 뒤 남는 자리에 칸으로 놓습니다(그동안 내 AI·방 정보는 숨김).
// 여러 칸이 열려 자리가 모자라면 화면이 panesToClose 로 가장 오래 전에 연 칸을 닫습니다(겹쳐 떠 입력칸을 가리지 않게).

// 두 번째 칸(대화 목록·에이전트 목록)의 너비: 오른쪽 경계를 끌어 바꾸고, 두 화면이 같은 값 하나를 씁니다(이 Mac 에 기억).
export const SIDE_MIN = 220;
export const SIDE_MAX = 420;
export const SIDEBAR_W = 236; // 처음 너비(두 번 누르면 이 너비로 돌아감)
export const SIDE_W_KEY = 'sideWidth';
export const RAIL_W = 76; // 맨 왼쪽 떠 있는 막대 칸(별도 창에는 없음, shell.css --rail-col 과 같은 값). 사이드바를 숨겨도 같은 너비로 남습니다.
export const TOP_H = 62; // 위 막대 자리(별도 창에는 없음, shell.css --top-h 와 같은 값)
export const CHAT_MIN = 360;
// 내 AI 와 대화 정보를 함께 열 때 대화 칸이 지킬 너비. 모자라면 두 칸을 '내 AI | 대화 정보' 전환 탭 하나로 합칩니다
// (점검: 1360px 창에서 세 칸을 열면 주인공인 대화 칸이 360px 로 가장 좁았음).
export const CHAT_WITH_PANES = 480;
// 일반 대화에서 보조 패널을 나란히 둘 때도 채팅 본문과 작성칸이 남아야 합니다.
// 창이 좁아지면 패널을 먼저 줄이고, 이 값 아래에서만 채팅이 더 좁아집니다.
export const CHAT_COMPACT_MIN = 240;
export const PANEL_COMPACT_MIN = 180;
export const AI_MIN = 320;
export const INFO_MIN = 260; // 방 정보 너비는 이 범위에서 끌어 바꿉니다.
export const INFO_MAX = 372;
export const INFO_DEFAULT = 320;
export const AI_DEFAULT = 320;
export const KEY_STEP = 24;
export const THREAD_MIN = 320;
export const THREAD_DEFAULT = 320; // 내 AI 와 함께 놓일 때 스레드 너비(자리가 모자라면 THREAD_MIN 까지 줄어듦)
const OVERLAY_GAP = 32; // 겹쳐 뜰 때 왼쪽에 남기는 여백(창 밖으로 넘치지 않게)
// 칸 너비에서 본문과 옆 칸이 못 쓰는 너비: 칸 오른쪽 여백(shell.css 의 --gap-card 8) + 카드 좌우 테두리(1 × 2). 본문과 옆 칸은 한 카드라 사이 틈이 없고,
// 사이 세로 선(1)은 옆 칸 너비 안이에요. 별도 창은 창 양쪽 여백 8 + 테두리 1 씩(18). 배치 계산에는 이 값을 뺀 카드 안 너비(paneArea)를 넘겨요.
export const PANE_GAPS = 10;
export const AGENT_NARROW = 640; // 에이전트 화면 본문(목록 칸 포함, 창 − 왼쪽 막대)이 이보다 좁으면 목록을 접어 두고 겹쳐 열어요
export const NARROW_CARD = 700; // 본문 카드(칸 안 너비)가 이 값 이하면 옆 칸(스레드·방 정보)이 카드 전체를 덮고 머리에 ‘‹ 채널 이름’ 뒤로 단추가 생겨요(chatFidelity.css)
export const POPOUT_GAPS = 18;
// 칸 기준(squeeze false: 채팅 책상을 칸으로 나눔·두 책상이 나란히 놓임)의 옆 칸(작업 공간·채널 정보) 최소 너비. 본문(CHAT_MIN)과 옆 칸을 이보다 눌러 그리지 않아요.
// 예전에는 좁은 칸에서 본문 240·옆 칸 180 까지 함께 줄였는데, 단추가 카드 밖으로 넘치고 말풍선이 한 낱말씩 줄바꿈됐어요.
// 이제는 칸 최소 너비(chatPaneMin)에 열린 옆 칸을 더해 칸을 그보다 좁히지 않아요(lib/sessionGeometry.js minWidths).
export const PANE_SIDE_MIN = INFO_MIN;

/**
 * 채팅 칸 하나의 최소 너비(칸 테두리 포함): 본문 최소 + 지금 연 옆 칸의 최소 + 칸 여백·테두리.
 * side: 작업 공간·채널 정보(보조 패널), thread: 스레드. 둘 다 열려 있으면 닫을 칸 계산(panesToClose)과 같게 보조 패널을 AI_MIN 으로 셉니다.
 * 분할 나눔선·⌘⌥[ 와 두 책상 사이 경계가 칸을 이보다 좁히지 않아요. 창이 모자라면 옆 칸 없이 본문 최소(chatPaneMin())까지만 물러나요.
 */
export function chatPaneMin({ side = false, thread = false } = {}) {
  return CHAT_MIN + (thread ? THREAD_MIN : 0) + (side ? (thread ? AI_MIN : PANE_SIDE_MIN) : 0) + PANE_GAPS;
}

const num = (v) => (Number.isFinite(v) ? v : 0);

/** 스레드를 내 AI·방 정보와 나란히 놓을 수 있는 너비인지(채팅 최소 + 스레드 최소). 아니면 예전처럼 한 번에 하나만 엽니다. */
export function sideBySide(width, sidebar = SIDEBAR_W) {
  return Math.max(0, num(width) - num(sidebar)) >= CHAT_MIN + THREAD_MIN;
}

/**
 * @param {{ width: number, sidebar?: number, ai?: boolean, info?: boolean, thread?: boolean, aiWidth?: number, infoWidth?: number }} p
 *   width: 창 안쪽 너비, sidebar: 사이드바 너비(별도 창은 0), ai/info: 각 창이 열려 있는지, aiWidth/infoWidth: 기억해 둔 내 AI·방 정보 너비
 * @returns {{ avail: number, aiMode: null|'dock'|'overlay', threadMode: null|'dock'|'overlay', infoMode: null|'dock'|'overlay', aiWidth: number, threadWidth: number, infoWidth: number, chatWidth: number, aiMin: number, aiMax: number, overlay: number, threadAlone: boolean, threadSnug: boolean }}
 *   aiWidth/threadWidth/infoWidth: 지금 그려야 할 너비(px), chatWidth: 채팅이 쓰는 너비, aiMin/aiMax: 끌어서 바꿀 수 있는 범위, overlay: 겹쳐 뜬 창 가운데 가장 넓은 너비
 *   threadAlone: 스레드가 내 AI 없이 놓임 — 예전처럼 내 AI 너비(aiWidth)를 쓰고 경계를 끌어 바꿉니다. 내 AI 와 함께면 스레드는 THREAD_DEFAULT 로 고정.
 *   스레드가 좁게 나란히 놓이거나(threadSnug) 겹쳐 뜨는 좁은 창이면 내 AI·방 정보는 그리지 않습니다(aiMode·infoMode 가 null).
 *   threadSnug: 좁은 창이라 내 AI 칸이 혼자 놓일 때와 같은 규칙으로 놓임(채팅을 먼저 줄이고 남는 자리를 씀). 경계를 끌어 바꾸는 것도 같습니다.
 */
// squeeze: 좁으면 본문(CHAT_COMPACT_MIN)과 옆 칸(PANEL_COMPACT_MIN)을 함께 줄여 나란히 둘지(한 책상만 보일 때의 예전 규칙).
//   false(칸 기준: 채팅 책상을 칸으로 나눔·두 책상이 나란히 놓임): 본문 CHAT_MIN + 옆 칸 PANE_SIDE_MIN 이 들어가면 나란히 놓고, 둘 다 그보다 눌리지 않아요.
//   들어가지 않으면(창이 모자라 칸이 최소 너비를 지키지 못할 때만) 옆 칸을 본문 위에 겹쳐 띄우고,
//   겹쳐 띄울 자리(옆 칸 최소)도 없으면 그리지 않아요(옆 칸이 제 너비보다 눌려 그려지지 않게). 스레드도 같아요.
// overWidth: 겹쳐 띄울 때 쓸 수 있는 너비(나란히 놓인 채팅 책상 전체). 책상을 칸으로 나눠 칸이 좁아도 책상 기준으로 겹쳐 띄워요(눌렀는데 안 보이는 일이 없게).
export function computeLayout({ width, sidebar = SIDEBAR_W, ai = false, info = false, thread = false, aiWidth = AI_DEFAULT, infoWidth = INFO_DEFAULT, squeeze = true, overWidth = 0 }) {
  const infoW = clampInfoWidth(infoWidth);
  const avail = Math.max(0, num(width) - num(sidebar));
  // 한 책상만 보일 때(squeeze)만 본문·옆 칸을 함께 줄여요. 칸 기준은 줄이지 않고 옆 칸 최소를 PANE_SIDE_MIN 으로 봐요.
  const sq = !!squeeze;
  const aiFloor = sq ? AI_MIN : PANE_SIDE_MIN;
  const want = Math.max(AI_MIN, num(aiWidth) || AI_DEFAULT);
  const room = Math.max(0, avail - OVERLAY_GAP);
  const roomOver = Math.max(room, num(overWidth) - OVERLAY_GAP); // 겹쳐 띄울 자리(칸보다 책상이 넓으면 책상 기준)
  const threadRoomy = thread && avail >= CHAT_MIN + THREAD_MIN;
  const threadSnug = thread && !threadRoomy;
  const threadDock = thread && (sq || threadRoomy); // 스레드는 겹쳐 뜨지 않습니다(내 AI·대화 정보 칸과 같게). 줄이지 않는 칸(sq false)에서 자리가 모자라면 겹쳐 떠요.
  const compactPanels = !thread && sq;
  // 스레드를 좁게 나란히 놓거나 겹쳐 띄우는 좁기면 그동안 내 AI·방 정보는 숨깁니다(스레드가 그 자리를 씀).
  const aiOn = ai && (!thread || threadRoomy);
  const infoOn = info && (!thread || threadRoomy);
  const tMin = threadRoomy ? THREAD_MIN : 0;
  // 줄이지 않는 칸(sq false)은 본문이 CHAT_MIN 아래로 줄지 않을 때만 나란히(width 는 카드 안 너비라 칸 여백은 이미 빠져 있음)
  const aiDock = aiOn && (compactPanels || avail >= CHAT_MIN + aiFloor + tMin);
  // 내 AI 가 겹쳐 뜨는 좁기라면 방 정보도 자리를 차지하지 않고 함께 겹쳐 뜹니다.
  const infoDock = infoOn && (!aiOn || aiDock) && (compactPanels || avail >= CHAT_MIN + infoW + (aiDock ? aiFloor : 0) + tMin);
  const infoUsed = infoDock ? infoW : 0;
  // 줄이지 않는 칸(sq false)에서 옆 칸이 겹쳐 뜨면 스레드는 혼자 놓인 것과 같아요: 잠깐 연 옆 칸이 떠도 스레드 너비·자리가 그대로(여섯 번째 검토)
  const threadAlone = thread && (!aiOn || (!sq && !aiDock));
  let threadPx = 0;
  if (thread && !threadDock) threadPx = Math.min(want, roomOver);
  // 좁은 창: 내 AI 칸이 혼자 놓일 때(아래 compactAi)와 같은 계산 — 채팅은 CHAT_MIN(아주 좁으면 CHAT_COMPACT_MIN)을 남기고 나머지를 스레드가 씀.
  // 960px 창·사이드바 264px 이면 채팅 360 | 스레드 288.
  else if (threadSnug) threadPx = Math.min(want, Math.max(0, avail - (avail < CHAT_MIN + PANEL_COMPACT_MIN ? CHAT_COMPACT_MIN : CHAT_MIN)));
  else if (threadAlone) threadPx = Math.min(want, Math.max(THREAD_MIN, avail - CHAT_MIN - infoUsed));
  else if (thread) threadPx = Math.max(THREAD_MIN, Math.min(THREAD_DEFAULT, avail - CHAT_MIN - infoUsed - (aiDock ? aiFloor : 0)));
  const compactPanelCount = (aiOn ? 1 : 0) + (infoOn ? 1 : 0);
  const chatFloor = compactPanels && avail < CHAT_MIN + compactPanelCount * PANEL_COMPACT_MIN ? CHAT_COMPACT_MIN : CHAT_MIN;
  const dockRoom = Math.max(0, avail - (compactPanels ? chatFloor : CHAT_MIN) - (threadDock ? threadPx : 0));
  const compactPanelFloor = compactPanelCount ? Math.min(PANEL_COMPACT_MIN, dockRoom / compactPanelCount) : PANEL_COMPACT_MIN;
  const compactInfo = compactPanels && infoOn ? Math.min(infoW, Math.max(compactPanelFloor, dockRoom - (aiOn ? compactPanelFloor : 0))) : infoW;
  const compactAi = compactPanels && aiOn ? Math.min(want, Math.max(compactPanelFloor, dockRoom - (infoOn ? compactInfo : 0))) : want;
  const aiMax = threadAlone ? Math.max(AI_MIN, avail - CHAT_MIN - infoUsed) : Math.max(compactPanels ? compactPanelFloor : aiFloor, avail - (compactPanels ? chatFloor : CHAT_MIN) - (infoDock ? compactInfo : infoUsed) - (threadDock ? threadPx : 0));
  const aiPx = aiDock ? Math.min(compactAi, aiMax) : Math.min(want, roomOver);
  const infoPx = infoDock ? compactInfo : Math.min(infoW, roomOver);
  // 줄이지 않는 칸에서 겹쳐 띄울 자리도 모자라면(옆 칸 최소보다 좁음) 그리지 않아요(null).
  const fitsOver = (min) => sq || roomOver >= min;
  const aiMode = !aiOn ? null : aiDock ? 'dock' : fitsOver(AI_MIN) ? 'overlay' : null;
  const threadMode = !thread ? null : threadDock ? 'dock' : fitsOver(THREAD_MIN) ? 'overlay' : null;
  const infoMode = !infoOn ? null : infoDock ? 'dock' : fitsOver(INFO_MIN) ? 'overlay' : null;
  const aiRounded = Math.max(0, Math.round(aiPx));
  const threadRounded = Math.max(0, Math.round(threadPx));
  const infoRounded = Math.max(0, Math.round(infoPx));
  const chatWidth = Math.max(0, avail - (aiMode === 'dock' ? aiRounded : 0) - (threadMode === 'dock' ? threadRounded : 0) - (infoMode === 'dock' ? infoRounded : 0));
  const overlay = Math.max(aiMode === 'overlay' ? aiPx : 0, threadMode === 'overlay' ? threadPx : 0, infoMode === 'overlay' ? infoPx : 0);
  return { avail, aiMode, threadMode, infoMode, aiWidth: aiRounded, threadWidth: threadRounded, infoWidth: infoRounded, chatWidth, aiMin: aiFloor, aiMax: Math.round(aiMax), overlay: Math.round(overlay), threadAlone, threadSnug };
}

/**
 * 대화 화면의 칸(탭·분할) 하나 안에서 본문과 옆 칸(스레드·내 AI·대화 정보)이 쓸 수 있는 너비: 그 칸의 너비에서 칸 여백·카드 테두리(frame)를 뺀 카드 안 너비입니다(사이드바는 칸 밖이라 빼지 않음).
 * 칸 너비를 아직 재지 못했으면(처음 그림) 창 너비에서 사이드바를 뺀 너비를 씁니다(한 칸일 때와 같은 값이라 첫 그림이 튀지 않게).
 * frame: 대화 화면의 칸은 PANE_GAPS, 별도 창은 POPOUT_GAPS(기본 0: 뺄 것 없음).
 * computeLayout·panesToClose·clampAiWidth 에 { width: paneArea(...), sidebar: 0 } 으로 넘깁니다.
 */
export function paneArea(paneWidth, width, sidebar = SIDEBAR_W, frame = 0) {
  return Math.max(0, (num(paneWidth) > 0 ? Math.round(paneWidth) : num(width) - num(sidebar)) - num(frame));
}

/**
 * 열린 칸(스레드·내 AI·방 정보)을 모두 나란히 놓을 수 없으면 닫을 칸들: 가장 오래 전에 연 칸부터 닫습니다(겹쳐 떠서 입력칸을 가리지 않게).
 * 같은 때에 열렸으면(앱을 켤 때 되살린 칸) 방 정보 → 스레드 → 내 AI 순으로 닫습니다. 칸이 하나만 남으면 더 닫지 않습니다(좁은 창은 예전처럼 겹쳐 뜸).
 * @param {{ width: number, sidebar?: number, open: { thread?: boolean, ai?: boolean, info?: boolean }, openedAt?: object, infoWidth?: number }} p
 * @returns {Array<'thread'|'ai'|'info'>}
 */
// gaps: 너비 밖에 더 빼야 할 여백(기본 0). 화면은 카드 안 너비(paneArea)를 넘기므로 따로 더하지 않아요.
export function panesToClose({ width, sidebar = SIDEBAR_W, open = {}, openedAt = {}, infoWidth = INFO_DEFAULT, gaps = 0 }) {
  const need = { thread: THREAD_MIN, ai: AI_MIN, info: clampInfoWidth(infoWidth) };
  const tie = { info: 0, thread: 1, ai: 2 };
  const avail = Math.max(0, num(width) - num(sidebar));
  const list = ['thread', 'ai', 'info'].filter((k) => open[k]).sort((a, b) => num(openedAt[a]) - num(openedAt[b]) || tie[a] - tie[b]);
  const out = [];
  while (list.length > 1 && CHAT_MIN + list.reduce((n, k) => n + need[k], 0) + num(gaps) > avail) out.push(list.shift());
  return out;
}

/**
 * 왼쪽 목록을 접어야 하는지: 옆 칸이 열린 채 대화 칸이 모자라는지(최종 디자인 검토 G13).
 * 대화 정보는 대화 칸이 CHAT_WITH_PANES(480px)보다, 내 AI 는 CHAT_MIN(360px)보다 좁아질 너비면 접어요(칸을 열 때와 같은 규칙).
 * @param {{ width: number, ai?: boolean, info?: boolean, infoWidth?: number }} p width: 목록이 보이는 지금 옆 칸까지 쓸 수 있는 너비(sideW)
 */
export function listFoldNeeded({ width, ai = false, info = false, infoWidth = INFO_DEFAULT }) {
  const w = num(width);
  return (info && w < CHAT_WITH_PANES + clampInfoWidth(infoWidth)) || (ai && w < CHAT_MIN + AI_MIN);
}

/** 방 정보 너비를 줄일 수 있는 범위(260~372px) 안으로 맞춥니다. */
export function clampInfoWidth(w) {
  return Math.round(Math.max(INFO_MIN, Math.min(INFO_MAX, num(w) || INFO_DEFAULT)));
}

/** 저장해 둔 값에서 방 정보 너비의 처음 값을 읽습니다. 없거나 범위 밖이면 기본값. */
export function readInfoWidth(saved) {
  const n = Number(saved);
  return saved && Number.isFinite(n) && n >= INFO_MIN && n <= INFO_MAX ? Math.round(n) : INFO_DEFAULT;
}

/** 두 번째 칸 너비를 끌어 바꿀 수 있는 범위(220~420px) 안으로 맞춥니다. 숫자가 아니면 처음 너비. */
export function clampSideWidth(w) {
  return Math.round(Math.max(SIDE_MIN, Math.min(SIDE_MAX, num(w) || SIDEBAR_W)));
}

/** 저장해 둔 값에서 두 번째 칸 너비의 처음 값을 읽습니다. 없거나 숫자가 아니면 처음 너비, 범위 밖이면 범위 안으로. */
export function readSideWidth(saved) {
  const n = Number(saved);
  return saved && Number.isFinite(n) ? clampSideWidth(n) : SIDEBAR_W;
}

/** 끌어서·화살표로 바꾼 내 AI 너비를 지킬 범위 안으로 맞춥니다. */
export function clampAiWidth(w, layoutInput) {
  const { aiMin, aiMax } = computeLayout({ ...layoutInput, ai: true });
  return Math.round(Math.max(aiMin, Math.min(aiMax, num(w) || AI_DEFAULT)));
}

/**
 * 경계를 끌 때의 새 내 AI 너비. 내 AI 가 오른쪽에 있으면 경계를 왼쪽으로 끌수록 넓어지고, 왼쪽에 있으면 오른쪽으로 끌수록 넓어집니다.
 * @param {number} startW 끌기 시작할 때의 너비
 * @param {number} dx 끌기 시작한 곳에서 마우스가 오른쪽으로 움직인 거리
 */
export function dragAiWidth(startW, dx, side) {
  return startW + (side === 'left' ? dx : -dx);
}

/** 키보드: 경계에서 왼쪽 화살표는 경계를 왼쪽으로 옮깁니다(내 AI 가 오른쪽이면 넓어지고, 왼쪽이면 좁아져요). null 이면 이 키는 쓰지 않습니다. */
export function keyAiDelta(key, side) {
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return null;
  const right = key === 'ArrowRight' ? 1 : -1; // 경계가 움직이는 방향
  return dragAiWidth(0, right * KEY_STEP, side);
}

/** 저장해 둔 값에서 내 AI 너비의 처음 값을 읽습니다. 새 값이 없으면 예전 옆 창 너비(panelWidth)를 이어받습니다. */
export function readAiWidth(saved, legacy) {
  for (const raw of [saved, legacy]) {
    const n = Number(raw);
    if (raw && Number.isFinite(n) && n >= AI_MIN && n <= 4000) return Math.round(n);
  }
  return AI_DEFAULT;
}

/** 창 열림 상태의 처음 값: '1'/'0' 이 저장돼 있으면 그대로, 없으면 예전의 한 칸 저장값(panel = 'ai' | 'info')을 이어받습니다. */
export function readOpen(saved, legacyPanel, name) {
  if (saved === '1') return true;
  if (saved === '0') return false;
  return legacyPanel === name;
}

export const readSide = (saved) => (saved === 'left' ? 'left' : 'right');

/**
 * 방 머리글(제목·단계 칩·참여자·도구)이 좁을 때 무엇을 줄일지(화면 없이 시험할 수 있는 순수 함수).
 * 제목이 "…"만 남지 않도록 제목 말고 덜 급한 것부터 줄입니다. 너비를 모르면(null) 모두 보입니다.
 *   spaceTag: 공간 이름 꼬리표, stageLabel: 단계 칩의 이름 글자(좁으면 번호만), people: 참여자 얼굴 묶음(방 정보 단추로 볼 수 있음),
 *   extraIcons: 북마크·별도 창 아이콘(좁으면 ⋯ 메뉴 안으로)
 */
export function headerFit(width) {
  // 아주 좁으면(두 책상을 나란히 놓고 채팅 쪽을 좁힘·분할 칸) 대화에서 찾기와 이름 바꾸기 ✎ 도 '더 보기' 메뉴로 접어요(제목·도구가 겹치지 않게).
  // botName: 내 봇 칩의 글자. 'full' 은 "내 봇 · Claude", 'short' 는 플랫폼 이름만("Claude"·"쉬는 중"), 'icon' 은 아이콘과 ▾만.
  //   플랫폼 이름은 늘 읽혀야 해서(2026-12-09 소유자: 1100px 창에서 이름이 안 보임) 단계 이름·얼굴 묶음·공간 꼬리표·북마크·별도 창 아이콘을 먼저 접고,
  //   아이콘만 남기는 것은 분할 칸처럼 가장 좁은 머리글(340 아래)뿐이에요. 칩의 aria-label 은 늘 "내 봇 · 이름" 전체예요.
  // chipText: 진행·공지 칩의 짧은 글('3/5'·'공지')은 단계 이름보다 오래 남겨요(MX-012: 960 창에서 칩이 아이콘만 남아 뜻을 알 수 없었음).
  if (!Number.isFinite(width)) return { spaceTag: true, stageLabel: true, chipText: true, people: true, extraIcons: true, search: true, rename: true, botName: 'full' };
  // people: 얼굴 묶음(약 110px)과 단계 이름은 700 아래에서 접어요. 분할 칸(머리글 약 520~560)에서 얼굴이 남아 제목이 한 글자만 보였고(2026-12-09),
  //   내 봇 칩이 플랫폼 이름을 남기게 되면서(같은 날) 이름이 짧아지는 700 아래에서는 둘을 먼저 접어 제목 자리를 지켜요.
  return { spaceTag: width >= 560, stageLabel: width >= 700, chipText: width >= 420, people: width >= 700, extraIcons: width >= 480, search: width >= 330, rename: width >= 300, botName: width >= 700 ? 'full' : width >= 340 ? 'short' : 'icon' };
}

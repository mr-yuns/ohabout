// 방 화면의 가로 배치 계산(화면 없이 시험할 수 있는 순수 함수)
// 배치: [사이드바] [채팅] [스레드] [내 AI] [방 정보]. 내 AI 는 채팅 왼쪽으로 옮길 수 있고, 방 정보는 늘 맨 오른쪽입니다.
// 채팅·내 AI 가 최소 너비를 지킬 수 없으면 방 정보가, 그래도 안 되면 내 AI 가 오른쪽에서 겹쳐 뜹니다(overlay).
// 스레드: 채팅 옆에 칸을 낼 수 있으면(채팅 최소 + 스레드 최소) 칸으로 놓이고 내 AI·방 정보와 함께 보입니다. 내 AI 까지 칸을 낼 수 없으면
// 내 AI 는 스레드 위에 겹쳐 뜹니다. 그보다 좁으면 스레드도 내 AI·대화 정보 칸과 같은 규칙으로 놓습니다: 채팅 위에 겹쳐 뜨지 않고,
// 채팅을 최소 너비까지 줄인 뒤 남는 자리에 칸으로 놓습니다(그동안 내 AI·방 정보는 숨김).
// 여러 칸이 열려 자리가 모자라면 화면이 panesToClose 로 가장 오래 전에 연 칸을 닫습니다(겹쳐 떠 입력칸을 가리지 않게).

import { CHAT_MIN, PANE_GAPS, RAIL_W, SIDEBAR_W, TOP_H } from '../../core/windowSize.mjs';

// 앱 본체가 창의 최소 크기를 정할 때도 쓰는 값은 core/windowSize.mjs 한 곳에 있어요(막대·목록 처음 너비·본문 최소·칸 여백).
export { CHAT_MIN, PANE_GAPS, RAIL_W, SIDEBAR_W, TOP_H };
// 두 번째 칸(대화 목록·에이전트 목록)의 너비: 오른쪽 경계를 끌어 바꾸고, 두 화면이 같은 값 하나를 씁니다(이 Mac 에 기억).
export const SIDE_MIN = 220;
export const SIDE_MAX = 420;
export const SIDE_W_KEY = 'sideWidth';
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
// 값 PANE_GAPS 는 core/windowSize.mjs.
export const NARROW_CARD = 700; // 한 칸일 때 본문 카드(칸 안 너비)가 이 값 이하면 옆 칸(스레드·방 정보)이 카드 전체를 덮고 머리에 ‘‹ 채널 이름’ 뒤로 단추가 생겨요(chatFidelity.css)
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

/**
 * 좁은 칸(카드 안 너비 inner)에서 옆 칸이 본문을 덮는 방식(ChatDesk 의 data-narrow, chatFidelity.css). undefined 면 덮지 않아요.
 * 'all': 한 칸(byPane false)이면 NARROW_CARD 이하에서 늘 덮음.
 * 'float': 칸 기준(byPane: 채팅 책상을 나눔·두 책상을 함께 봄)이면 배치 계산(computeLayout squeeze false)이 나란히 놓을 자리가 없다고 해 겹쳐 뜬 옆 칸만 덮음.
 *   칸 최소 너비(chatPaneMin)가 본문 + 옆 칸이 나란히 들어가게 잡혀 있어, 나란히 놓인 옆 칸까지 덮으면 나누기만 해도 보던 대화가 통째로 가려졌어요.
 */
export const coverMode = (inner, byPane) => (inner > NARROW_CARD ? undefined : byPane ? 'float' : 'all');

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
 * 방 머리글(제목·진행 칩·도구)이 좁을 때 무엇을 줄일지(화면 없이 시험할 수 있는 순수 함수).
 * 제목이 "…"만 남지 않도록 제목 말고 덜 급한 것부터 줄입니다. 너비를 모르면(null) 모두 보입니다.
 *   spaceTag: 공간 이름 꼬리표, stageLabel: 진행 칩의 단계 이름(좁으면 번호만), count: 진행 칩의 할 일 수('할 일 3/5', 아주 좁으면 '3/5'만)
 */
export function headerFit(width) {
  // 아주 좁으면(두 책상을 나란히 놓고 채팅 쪽을 좁힘·분할 칸) 대화에서 찾기와 이름 바꾸기 ✎ 도 '더 보기' 메뉴로 접어요(제목·도구가 겹치지 않게).
  // 내 봇 칩은 머리글에 없어요(채널 입력칸의 칩, BotChip.jsx).
  if (!Number.isFinite(width)) return { spaceTag: true, stageLabel: true, count: true, search: true, rename: true };
  return { spaceTag: width >= 560, stageLabel: width >= 700, count: width >= 420, search: width >= 330, rename: width >= 300 };
}

/** 제목 줄이 그래도 넘칠 때 더 줄이는 걸음 수: 단계 이름 → 할 일 수 → 이름 바꾸기 ✎(더 보기 메뉴로) → 대화에서 찾기(더 보기 메뉴로) → 칩의 ∨ → 상태 표시(별·자물쇠·🔕, "보관됨"은 그림만) → 칩의 점 → 숨긴 공지 칩(더 보기 메뉴로) */
export const HEAD_STEPS = 8;

/**
 * 머리글 폭이 바뀌었을 때(ResizeObserver) 다시 맞출 때를 정합니다. 목록 여닫기·경계 끌기처럼 폭이 계속 움직이는 동안 1px 마다 머리글을 다시 그리면
 * 그때마다 배치를 새로 계산해 끊겨요(PF-03). 모양이 달라질 때만 다시 그립니다.
 *   'now'  줄일 것이 달라졌거나(headerFit) 지금 제목 줄이 넘쳐 더 줄여야 할 때
 *   'later' 넓어져 줄인 것을 다시 펼칠 수 있을지도 모를 때: 폭이 멈춘 뒤 한 번만
 *   ''     그대로여도 될 때
 * @param {{ shown: number|null, width: number, level: number, over: boolean }} p shown: 지금 모양을 정한 폭, level: 더 줄인 단계(0~HEAD_STEPS), over: 지금 넘치는지
 */
export function headerRefit({ shown, width, level, over }) {
  if (width === shown) return '';
  const a = headerFit(shown), b = headerFit(width);
  if (!Number.isFinite(shown) || Object.keys(b).some((k) => a[k] !== b[k]) || (over && level < HEAD_STEPS)) return 'now';
  return level > 0 && width > shown ? 'later' : '';
}

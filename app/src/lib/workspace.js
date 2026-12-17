// 한 작업 공간: 사람들과의 채팅(ChatDesk)과 에이전트 대화(SessionDesk)를 오른쪽 작업 공간 하나에 함께 놓습니다.
// 주 창의 화면을 세 축으로 나눠요.
// - 포커스 축(App 의 mainView): 'chat' = 채팅 책상, 'work' = 에이전트 책상. 단축키·실제 대화는 포커스 책상이 받아요.
// - 목록 축(list): 둘째 칸에 보이는 목록('home' | 'channel' | 'dm' | 'agent' | 'svcbot'). 알림은 목록이 아니라 위 막대 종 단추의 판(AlertsBell)이에요. 'svcbot'(서비스 봇)은 오른쪽도 서비스 봇 화면이 차지해요. 막대 단추로만 바뀌고 책상 종류(show·first)와는 따로예요.
// - 보임 축(show·first·dir·ratio): 작업 공간에 보이는 책상('chat' | 'agent' | 'both')과 나란히 놓을 때의 자리·방향·비율.
// 파생값(무엇이 보이는지)은 workView 한 곳에서만 계산합니다. 별도 창은 이 기능을 쓰지 않아요(포커스 책상만).

import { t as tNow } from '../../core/i18n/index.mjs';

export const RATIO_MIN = 0.25;
export const RATIO_MAX = 0.75;
const KINDS = ['chat', 'agent'];
/** 둘째 칸 목록(막대 단추와 같은 차례): 홈 · 채널 · 다이렉트 메시지 · 에이전트 · 서비스 봇. 예전에 저장한 'alerts'(알림 목록 화면)는 기본값으로 돌아가요(workspaceStorage). */
export const LISTS = ['home', 'channel', 'dm', 'agent', 'svcbot'];
export const coversDesks = (list) => list === 'home' || list === 'svcbot';
/** 홈·서비스 봇 화면이 작업 책상을 가렸는지. 별도 창(popout)은 목록 축이 없어(list 는 늘 'home') 가리는 화면이 없어요. */
export const desksCovered = ({ popout = false, list }) => !popout && coversDesks(list);
/**
 * 지금 '보고 있는 방'(App 의 currentId). 홈·서비스 봇 화면이 책상을 가린 동안에는 보고 있는 방이 없어요:
 * 그 방도 읽음으로 치지 않고, 알림·토스트·OS 알림이 다른 방처럼 떠요. 목록으로 돌아오면 마지막 채팅 탭이 다시 보고 있는 방이 돼요.
 * 별도 창(popout)은 목록 축을 쓰지 않아 늘 제 방이에요.
 */
export const viewedRoom = ({ popout = false, popoutRoom = null, list, mainView, chatRoom = null }) => {
  if (popout) return popoutRoom;
  if (coversDesks(list)) return null;
  return mainView === 'chat' ? chatRoom : null;
};
const other = (kind) => (kind === 'chat' ? 'agent' : 'chat');
const clampRatio = (r) => (Number.isFinite(r) ? Math.min(RATIO_MAX, Math.max(RATIO_MIN, r)) : 0.5);

export const initialWork = () => ({ list: 'home', show: 'chat', first: 'chat', dir: 'columns', ratio: 0.5 });

/**
 * 둘째 칸 목록(구역)에 맞는 포커스(mainView): 에이전트 → 'work', 채널·다이렉트 메시지 → 'chat', 홈·서비스 봇(책상을 가림) → null.
 * 보이는 책상이 비어 있을 때 구역과 다른 종류의 빈 화면이 뜨지 않게 써요(App, MX-001).
 */
export const deskForList = (list) => (list === 'agent' ? 'work' : list === 'channel' || list === 'dm' ? 'chat' : null);

/**
 * 막대에서 구역을 바꿨을 때 옮길 포커스(MX-001, 2026-12-17 소유자 결정 '한 구역 한 책상'): 그 구역의 책상 종류, 옮길 것이 없으면 null.
 * 탭이 있는 책상도 다른 구역으로 따라오지 않아요. 탭은 책상마다 그대로 남아 그 구역으로 돌아오면 다시 보여요.
 * 채널·다이렉트 메시지 구역은 같은 채팅 책상이에요. 두 책상을 나란히 둔 배치(both)와 별도 창은 사람이 고른 그대로 둬요.
 */
export const sectionFocus = ({ list, mainView, both = false, popout = false }) => {
  if (popout || both) return null;
  const want = deskForList(list);
  return want && want !== mainView ? want : null;
};

/** 포커스(mainView)를 책상 종류로: 'work' → 'agent', 그 밖 → 'chat' */
export const focusKind = (focus) => (focus === 'work' ? 'agent' : 'chat');

/**
 * 지금 보이는 책상(파생값).
 * 불변식: 포커스 종류는 늘 보여요. 둘 다 보이는 중(both)에 한쪽 탭이 0개면 다른 쪽 하나로 접혀요(App 이 그 뒤 포커스도 옮기고 저장값을 접음).
 * @returns {{ show: 'chat'|'agent'|'both', chat: boolean, agent: boolean, first: 'chat'|'agent', dir: 'columns'|'rows', ratio: number }}
 */
// narrow: 창이 좁거나(좌우, WORK_PAIR_MIN) 낮아(상하, WORK_PAIR_MIN_H) 저장된 방향으로 두 책상을 놓을 수 없음. 저장값은 그대로 두고 포커스 책상만 보여요.
export const WORK_PAIR_MIN = 760; // 두 책상 최소(DESK_MIN 368 × 2 = 736) + 여유. 이보다 좁으면 포커스 책상만 보여요
/**
 * 상하 배치에서 책상 하나의 최소 높이: 탭 줄 40 + 머리 줄 52 + 입력칸 114(채팅, 가장 큼) + 카드 위아래 틈 16 = 222 에
 * 본문 178(글 서너 줄·말풍선 세 개쯤)을 더한 값. 시안에서 330 쯤이면 본문이 입력칸에 가려 거의 안 보였어요.
 */
export const DESK_MIN_H = 400;
export const WORK_PAIR_MIN_H = 800; // 두 책상 최소 높이 합(400 × 2, 사이 틈은 위 책상의 아래 틈을 함께 씀) — 이보다 낮은 창은 상하로 둘 수 없어요

/**
 * 그 방향으로 두 책상을 놓을 수 있는지. width: 작업 공간 너비(막대·목록 뺀 것), height: 창 높이
 * need: 좌우로 놓을 때 두 책상의 본문 최소 너비 합(pairNeed: 칸마다 본문 최소, 옆 칸 없이). 이보다 좁으면 예전처럼 포커스 책상만 보여요.
 */
export const canPair = (dir, width, height, need = 0) => (dir === 'rows' ? height >= WORK_PAIR_MIN_H && width >= DESK_MIN : width >= Math.max(WORK_PAIR_MIN, need));
export function workView({ work = initialWork(), focus = 'chat', chatTabs = 0, agentTabs = 0, popout = false, narrow = false } = {}) {
  const kind = focusKind(focus);
  const first = KINDS.includes(work.first) ? work.first : 'chat';
  const dir = work.dir === 'rows' ? 'rows' : 'columns';
  const ratio = clampRatio(work.ratio);
  let show = popout || (narrow && work.show === 'both') ? kind : work.show;
  if (show === 'both') {
    if (!chatTabs && !agentTabs) show = kind;
    else if (!chatTabs) show = 'agent';
    else if (!agentTabs) show = 'chat';
  } else if (show !== kind) show = kind;
  return { show, chat: show !== 'agent', agent: show !== 'chat', first, dir, ratio };
}

/**
 * 보임·목록 축의 상태 바꾸기.
 * 'focus'{kind}: 그 종류가 숨어 있으면 그 종류로 바꿔 보기 | 'place'{kind, side}: 그 종류를 side 쪽에 나란히 |
 * 'switch'{kind}: 그 종류만 보기(다른 책상은 숨음, 탭은 그대로) | 'swap': 자리 바꾸기 | 'orient': 좌우↔상하 |
 * 'resize'{ratio}: 앞 책상의 비율 | 'collapse'{kind}: 둘 다 보이는 중에 그 책상을 접기 | 'list'{list}: 둘째 칸 목록(LISTS) | 'reset'
 */
export function workReduce(work, action) {
  const cur = work || initialWork();
  switch (action?.type) {
    case 'focus':
      if (!KINDS.includes(action.kind) || cur.show === 'both' || cur.show === action.kind) return cur;
      return { ...cur, show: action.kind };
    case 'place': {
      if (!KINDS.includes(action.kind)) return cur;
      const dir = action.side === 'top' || action.side === 'bottom' ? 'rows' : 'columns';
      const leading = action.side === 'left' || action.side === 'top';
      const first = leading ? action.kind : other(action.kind);
      if (cur.show === 'both' && cur.first === first && cur.dir === dir) return cur;
      return { ...cur, show: 'both', first, dir };
    }
    case 'switch':
      if (!KINDS.includes(action.kind) || cur.show === action.kind) return cur;
      return { ...cur, show: action.kind };
    case 'swap':
      // 자리만 바꾸고 각 책상은 자기 너비를 지켜요(ratio 는 앞 책상 비율이라 함께 뒤집음).
      return cur.show === 'both' ? { ...cur, first: other(cur.first), ratio: 1 - clampRatio(cur.ratio) } : cur;
    case 'orient':
      return cur.show === 'both' ? { ...cur, dir: cur.dir === 'rows' ? 'columns' : 'rows' } : cur;
    case 'resize': {
      const ratio = clampRatio(action.ratio);
      return ratio === cur.ratio ? cur : { ...cur, ratio };
    }
    case 'collapse':
      if (!KINDS.includes(action.kind) || cur.show !== 'both') return cur;
      return { ...cur, show: other(action.kind) };
    case 'list':
      if (!LISTS.includes(action.list) || cur.list === action.list) return cur;
      return { ...cur, list: action.list };
    case 'reset':
      return initialWork();
    default:
      return cur;
  }
}

/**
 * 끌기를 누가 맡는지: 끄는 종류의 책상이 보이면 그 책상(그 안에서 분할·탭으로 열기), 숨어 있으면 작업 공간(WorkDrop: 나란히 놓기·바꿔 보기).
 * @returns {'chat'|'agent'|'work'}
 */
export function dragOwner({ kind, chatShown = false, agentShown = false } = {}) {
  if (kind === 'chat') return chatShown ? 'chat' : 'work';
  if (kind === 'agent') return agentShown ? 'agent' : 'work';
  return 'work';
}

/**
 * 작업 공간 위 놓을 자리 다섯 곳: 왼쪽·오른쪽 1/3 이면 그쪽에 나란히(좌우), 가운데 기둥은 세로로 위 30% = 위에 나란히, 아래 30% = 아래에 나란히(상하),
 * 가운데 40% = 바꿔 보기(가장 넓음). allow: 그 방향으로 둘 수 없으면(좌우는 너비, 상하는 높이가 모자람) 그 자리는 없어요
 * (좌우를 못 두면 너비 전체가 가운데 기둥, 상하를 못 두면 기둥 전체가 바꿔 보기). 상하는 창이 800 넘게 높을 때만 되므로 위·아래 띠는 늘 240px 넘게 넓어요.
 * @returns {'left'|'right'|'top'|'bottom'|'center'|null}
 */
// edges: { left, right } 책상 안 본문을 기준으로 한 가장자리 폭(components/WorkDrop.jsx): 본문을 셋으로 나눠 바깥쪽 1/3 과 그 바깥(옆 칸)이 가장자리,
// 가운데 1/3 이 바꿔 보기예요. 옆 칸(작업 공간·대화 정보)이 열려 있어도 본문 오른쪽 1/3 에 놓으면 나란히가 돼요.
// 한쪽은 120px 보다 좁아지지 않고 60% 를 넘지 않아요. 주지 않으면 너비의 30%(최대 280px).
export const DROP_BAND = 0.3; // 가운데 기둥의 위·아래 띠(높이의 30%씩), 가운데 40% 는 바꿔 보기
export function workDropZone(width, height, x, y, edges = null, allow = null) {
  if (![width, height, x, y].every(Number.isFinite) || x < 0 || y < 0 || x >= width || y >= height) return null;
  if (allow?.columns !== false) {
    const base = Math.min(280, width * 0.3);
    const side = (v) => (Number.isFinite(v) ? Math.min(width * 0.6, Math.max(120, v)) : base);
    if (x < side(edges?.left)) return 'left';
    if (width - x <= side(edges?.right)) return 'right';
  }
  if (allow?.rows !== false) {
    if (y < height * DROP_BAND) return 'top';
    if (height - y <= height * DROP_BAND) return 'bottom';
  }
  return 'center';
}

/**
 * 화면에 쓰는 앞 책상 비율: 두 책상 모두 최소 너비보다 좁아지지 않게 줄여요. 저장값(ratio)은 그대로 두고 그릴 때만 맞춰요(창을 넓히면 저장한 비율로 돌아감).
 * width: 두 책상이 함께 쓰는 너비, min: 앞 책상 최소, minB: 뒤 책상 최소(주지 않으면 min 과 같음).
 * 책상 최소는 그 책상 칸들의 최소(본문 + 열어 둔 옆 칸, pairMins)이고 DESK_MIN(카드 360 + 카드 사이 8)보다 작지 않아요.
 * 둘이 함께 들어가지 않으면(부른 쪽이 pairMins 로 고르므로 드묾) 두 최소의 비로 나눠요.
 */
export const DESK_MIN = 368;
// 에이전트 책상 카드의 여백·테두리(카드 오른쪽 틈 8 + 테두리 1 × 2). 채팅 책상은 칸마다 이 여백을 가져(lib/layout.js PANE_GAPS) 따로 더하지 않아요.
export const AGENT_DESK_FRAME = 10;
// 상하 배치는 size 에 두 책상이 함께 쓰는 높이, min 에 DESK_MIN_H 를 줘요(방향을 바꿔도 비율은 하나, 그릴 때 최소 크기 아래로 내려가지 않게).
export function workRatio(ratio, width, min = DESK_MIN, minB = min) {
  const r = clampRatio(ratio);
  if (!Number.isFinite(width) || width <= 0) return r;
  const a = Math.max(0, Number(min) || 0), b = Math.max(0, Number(minB) || 0);
  if (a + b > width) return a + b > 0 ? a / (a + b) : 0.5;
  const lo = a / width, hi = 1 - b / width;
  return Math.min(hi, Math.max(lo, r));
}

/**
 * 좌우로 나란히 놓인 두 책상의 최소 너비 [앞, 뒤]. a·b: 각 책상이 알려 준 { full: 칸마다 열어 둔 옆 칸까지 지킬 너비,
 * kept: 그 책상의 포커스 칸만 옆 칸까지 지킬 너비, base: 본문만 지킬 너비 } (lib/sessionGeometry.js deskGeometry 의 fullWidth·keptWidth·baseWidth).
 * 들어가는 첫 단계를 골라요(F: 포커스 책상 focus 'a' | 'b', O: 다른 책상): F full·O full → F full·O kept → 둘 다 kept → F full·O base → F kept·O base → 둘 다 base.
 * 책상 안 칸들도 받은 너비에 맞춰 같은 차례(full → kept → base)로 물러나요. 어느 것도 DESK_MIN 보다 작지 않아요. 아직 알려 주지 않았으면 DESK_MIN.
 */
const PAIR_STEPS = [['full', 'full'], ['full', 'kept'], ['kept', 'kept'], ['full', 'base'], ['kept', 'base'], ['base', 'base']];
export function pairMins(width, a, b, focus = 'a') {
  const at = (m, step) => Math.max(DESK_MIN, Number(m?.[step] ?? m?.base) || 0);
  const [f, o] = focus === 'b' ? [b, a] : [a, b];
  let pick = PAIR_STEPS[PAIR_STEPS.length - 1];
  for (const step of PAIR_STEPS) if (at(f, step[0]) + at(o, step[1]) <= width) { pick = step; break; }
  const mins = [at(f, pick[0]), at(o, pick[1])];
  return focus === 'b' ? mins.reverse() : mins;
}
/** 두 책상을 좌우로 놓는 데 드는 너비(본문만, canPair 의 need). 이보다 좁으면 포커스 책상만 보여요. */
export const pairNeed = (a, b) => pairMins(0, a, b).reduce((n, w) => n + w, 0);

/**
 * 채팅 칸의 옆 칸(작업 공간·채팅 정보·스레드)을 "칸 기준"으로 놓을지: 두 책상이 함께 보이거나, 채팅 책상이 칸 둘 이상으로 나뉘어 칸이 좁아질 수 있을 때.
 * 칸 기준이면 본문(360)과 옆 칸(260, lib/layout.js PANE_SIDE_MIN)이 제 최소 너비보다 눌리지 않아요: 칸 최소 너비(chatPaneMin)에 열어 둔 옆 칸을 더해
 * 나눔선·두 책상 사이 경계가 칸을 그보다 좁히지 않으므로 옆 칸은 늘 나란히 놓여요.
 * 창이 모자라 칸이 그 너비를 지키지 못할 때만 기억한 열림을 쓰지 않고, 단추를 눌렀을 때 책상 너비 기준으로 잠깐 겹쳐 띄워요(sidePeek).
 * 칸을 나누지 않은 한 책상과 별도 창은 예전처럼 본문과 옆 칸을 함께 줄여요(lib/layout.js squeeze).
 */
export const paneSideRule = ({ both = false, chatPanes = 1, popout = false } = {}) => !popout && (both || chatPanes > 1);

/**
 * 잰 칸 너비가 지금 칸 수와 맞는지: 한 칸이면 칸 너비가 책상 너비와 같아야 해요. 분할을 닫은 첫 그리기처럼 지난 칸 너비가 남아 있으면 false
 * (그 값으로 목록 자동 접기를 판단하지 않게). 아직 재지 않았으면(0) 막지 않아요.
 */
export const paneWidthFresh = ({ panes = 1, paneW = 0, deskW = 0 } = {}) => panes > 1 || !paneW || !deskW || Math.abs(paneW - deskW) < 2;

/**
 * 닫을 칸 계산(lib/layout.js panesToClose)에 넣을 열린 칸: 잠깐 연 옆 칸(sidePeek)은 겹쳐 떠 자리를 차지하지 않으니 빼요.
 * 그래서 스레드가 나란히 놓인 칸에서 옆 칸을 잠깐 열어도 스레드는 그대로이고 옆 칸이 그 위에 겹쳐 떠요(여섯 번째 검토 2).
 */
export const panesForClosing = ({ thread = false, side = false, peek = false } = {}) => ({ thread: !!thread, ai: !!side && !peek });

/**
 * 창 전체 알림 띠(topStrip·연결 띠)를 그릴 곳 하나: 실제 채팅(Room)이 보이면 'room', 아니면 보이는 에이전트 책상 'desk', 둘 다 아니면 'chat'.
 * roomOpen: 열린 채팅(snap)이 지금 채팅이고 에이전트 화면(homeShown)이 아님. 별도 창은 채팅만 보면 'room'.
 */
// deskShown: 에이전트 책상이 실제로 보이는지. 실제 채팅도 에이전트 책상도 보이지 않으면(채팅만 보는데 열린 채팅이 없거나 불러오는 중) 'chat'(그 빈·뼈대 화면 안).
export const stripPlace = ({ roomOpen = false, popout = false, chatFocus = false, chatShown = false, deskShown = true } = {}) => {
  if (roomOpen && (popout || (chatFocus && chatShown))) return 'room';
  return deskShown ? 'desk' : 'chat';
};

/** 숨은 책상 표시: 한 책상만 보이는 중에 다른 책상에 탭이 있으면 { kind, count }. counts: { chat, agent } 탭 수 */
export function hiddenDesk(view, counts = {}) {
  if (!view || view.show === 'both') return null;
  const kind = other(view.show);
  const count = Number(counts[kind]) || 0;
  return count > 0 ? { kind, count } : null;
}

/** 숨은 책상 표시의 말풍선: 숨은 방을 종류별로 "숨은 채널 2개 · 다이렉트 메시지 1개". 방 줄을 모르거나 에이전트 작업이면 "숨은 … 탭 n개" */
export function hiddenSummary(hidden) {
  const t = tNow;
  const rooms = (hidden?.rooms || []).filter(Boolean);
  if (hidden?.kind !== 'chat' || !rooms.length) return t(hidden?.kind === 'chat' ? 'misc.work.hiddenTabsChat' : 'misc.work.hiddenTabsAgent', { n: hidden?.count || 0 });
  const dm = rooms.filter((r) => r.dm).length;
  return t('misc.work.hiddenRooms', { list: [rooms.length - dm && t('misc.work.chCount', { n: rooms.length - dm }), dm && t('misc.work.dmCount', { n: dm })].filter(Boolean).join(' · ') });
}

/**
 * 잠깐 연 옆 칸(sidePeek, 나란히 놓인 좁은 채팅 칸)을 그대로 둘지. 다른 방·다른 책상으로 가거나, 책상이 넓어져 나란히 놓을 자리가 생기거나,
 * 한 책상만 보이게 되거나, 그 칸에서 스레드를 열면(다른 일을 하면) 닫아요. 기억값은 건드리지 않아요.
 */
export function sidePeekKept(peek, prev, now) {
  if (!peek) return false;
  // 바뀌는 순간만 봐요: 칸을 옮긴 직후 첫 그리기에서는 방·너비·포커스가 아직 바뀌기 전 값이라(칸 너비는 그린 뒤에 잼),
  // "지금 값"으로 판단하면 방금 연 옆 칸이 그려지기도 전에 닫혔어요(세 번째 검토 M-1).
  const changed = (key) => !!prev && prev[key] !== now[key];
  if (changed('roomId') && now.roomId !== peek.roomId) return false; // 다른 방으로
  if (changed('focusChat') && !now.focusChat) return false; // 에이전트 책상으로
  if (changed('narrow') && !now.narrow) return false; // 넓어져 나란히 놓을 자리가 생김
  if (changed('both') && !now.both) return false; // 한 책상만 보이게 됨
  // 좁지 않은 것이 확정됨: 같은 옆 칸이 이미 한 번 그려졌고, 그 방이 직전·지금 모두 지금 방이며, 직전·지금 모두 좁지 않음
  // (방이 바뀐 첫 그리기는 칸 너비를 아직 재지 않은 값이라 한 번 더 그린 뒤에 봐요). 숨은 채 남았다가 창을 줄이면 갑자기 뜨지 않게(네 번째 검토 2).
  if (prev && prev.peek === peek && prev.roomId === peek.roomId && now.roomId === peek.roomId && !prev.narrow && !now.narrow) return false;
  if (changed('thread') && now.thread === peek.roomId) return false; // 그 방에서 스레드를 엶(thread: 열린 스레드의 방 id)
  return true;
}

/**
 * 새 작업 시작(Home 의 startPlatform)이 기다린 뒤(폴더 고르기·세션 만들기)에도 그 자리에 탭을 열지.
 * - 시작할 때 에이전트 책상이 숨어 있었으면: 아직 숨어 있으면 이어 가고, 그 사이 사용자가 책상을 띄웠으면 시작할 때의 칸·탭 그대로일 때만
 *   (다른 칸·탭으로 옮겼으면 엉뚱한 칸에 열지 않음, 세번째 검토 M-2).
 * - 보이던 책상이면: 지금도 보이고 같은 칸·같은 탭일 때만.
 * 열지 않게 되면 부른 쪽이 만든 세션을 목록에 다시 읽고 알림으로 알려요.
 */
export function startStillCurrent({ sameRequest = true, quick = false, wasHidden = false, visible = false, samePane = false } = {}) {
  if (!sameRequest) return false;
  if (quick) return true;
  return wasHidden ? !visible || samePane : visible && samePane;
}

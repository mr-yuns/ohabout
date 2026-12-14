// 서비스 봇 화면의 탭·분할 배치(순수 로직. 시험: test/svcDesk.test.mjs).
// 대화 화면의 배치(chatDesk.js)와 같은 분할 트리·칸 계산을 쓰고, 다른 점만 더합니다.
// - 봇 하나가 탭 하나(같은 봇은 한 칸에만 열림), 칸은 최대 3개(넘게 나누려 하면 그 칸의 탭으로 엽니다).
// - 배치는 이 Mac 의 계정마다 따로 저장합니다(봇 번호와 칸 배치만, 서버로 가지 않음).
import { chatDesk, chatDropZone, chatGeometry, chatLeaves, chatPaneOf, chatRooms, initialChatDesk } from './chatDesk.js';
import { readChatDesk, savedChatDesk, writeChatDesk } from './chatDeskStorage.js';

export const SVC_MAX_PANES = 3;
export const initialSvcDesk = initialChatDesk;
export const svcLeaves = chatLeaves;
export const svcGeometry = chatGeometry;
export const svcPaneOf = chatPaneOf;
export const svcBots = chatRooms;
export const svcActiveBot = (state) => state.panes[state.focus]?.active ?? null;

const edge = (zone) => zone === 'left' || zone === 'right' || zone === 'top' || zone === 'bottom';

// 칸이 이미 3개면 가장자리에 놓아도 놓은 칸의 탭으로 엽니다(놓을 자리 표시·실제 놓기가 같은 규칙).
export function svcDropZone(state, pane, zone) {
  const zoned = chatDropZone(state, pane, zone);
  return edge(zoned) && chatLeaves(state).length >= SVC_MAX_PANES ? 'center' : zoned;
}

function svcStep(state, action) {
  if (action.type === 'drop' && action.target) {
    const zone = svcDropZone(state, action.target.pane, action.target.zone);
    if (zone !== action.target.zone) return chatDesk(state, { ...action, target: { ...action.target, zone } });
    // 한 칸에 탭이 하나뿐인 봇을 자기 가장자리에 놓는 것은 칸 수가 늘지 않으므로 그대로 둡니다.
    return keepMax(state, chatDesk(state, action), action);
  }
  if (action.type === 'split') {
    return chatLeaves(state).length >= SVC_MAX_PANES ? state : keepMax(state, chatDesk(state, action), action);
  }
  return chatDesk(state, action);
}

// 미리보기 탭(U-060, 대화 화면 U-039 와 같은 규칙): 목록에서 그냥 누른 봇은 칸의 미리보기 탭(pane.preview, 기울임 제목)으로 열리고,
// 다음에 그냥 누른 봇이 그 탭 자리를 바꿔 써요. 두 번 누르기·⌘클릭·가운데 클릭·글 보내기·끌어 놓기는 고정 탭('pin', 'open' 의 pin)으로 만들어요.
// 다른 길(알림·막대 등)로 연 봇은 지금처럼 고정 탭이에요. 미리보기 표시는 저장하지 않아요(되살린 탭은 고정).
function withPreview(state, pid, preview) {
  const pane = pid ? state.panes[pid] : null;
  if (!pane) return state;
  const live = preview != null && pane.tabs.includes(preview) ? preview : null;
  if ((pane.preview ?? null) === live) return state;
  const { preview: _drop, ...rest } = pane;
  return { ...state, panes: { ...state.panes, [pid]: live == null ? rest : { ...rest, preview: live } } };
}
const pinRoom = (state, room) => {
  const at = chatPaneOf(state, room);
  return at && state.panes[at].preview === room ? withPreview(state, at, null) : state;
};

// 다른 연산 뒤에도 칸에 남은 미리보기 탭 표시는 그대로 둬요.
function carry(before, after) {
  let next = after;
  if (after !== before) for (const [pid, pane] of Object.entries(before.panes)) if (pane.preview != null && next.panes[pid] && next.panes[pid].preview == null) next = withPreview(next, pid, pane.preview);
  return next;
}
const step = (state, action) => carry(state, svcStep(state, action));

export function svcDesk(state, action) {
  if (action.type === 'pin') return pinRoom(state, action.room);
  if (action.type === 'drop') return pinRoom(step(state, action), action.room);
  if (action.type !== 'open') return step(state, action);
  const { room } = action;
  const plain = { type: 'open', room, ...(action.pane != null ? { pane: action.pane } : {}) };
  if (!action.preview || action.pin || chatPaneOf(state, room)) {
    const next = step(state, plain);
    return action.pin ? pinRoom(next, room) : next;
  }
  if (!Number.isSafeInteger(room) || room <= 0) return state;
  const pid = state.panes[action.pane] ? action.pane : state.focus;
  const pane = state.panes[pid];
  if (pane?.preview != null && pane.tabs.includes(pane.preview)) {
    const tabs = pane.tabs.map((id) => (id === pane.preview ? room : id));
    return { ...state, panes: { ...state.panes, [pid]: { ...pane, tabs, active: room, preview: room } }, focus: pid };
  }
  const next = step(state, plain);
  return withPreview(next, chatPaneOf(next, room), room);
}

function keepMax(before, after) {
  return chatLeaves(after).length > SVC_MAX_PANES ? before : after;
}

// 놓을 때의 배치에서 그 봇이 놓일 칸의 사각형(바뀌는 것이 없으면 null). 끌어 놓기 미리보기가 씁니다.
export function svcDropPreview(state, bot, target, width, height) {
  const next = svcDesk(state, { type: 'drop', room: bot, target });
  if (next === state) return null;
  const leaves = chatLeaves(next);
  const geometry = chatGeometry(next, width, height);
  return geometry.panes[leaves.indexOf(chatPaneOf(next, bot))] ?? null;
}

const PREFIX = 'svcDesk:v1:';
export const svcDeskStorageKey = (server, userId) => (server && userId ? `${PREFIX}${encodeURIComponent(server)}:${userId}` : '');
export const isSvcDeskStorageKey = (key) => key.startsWith(PREFIX);
// 칸이 3개를 넘는 값(손상·옛 값)은 처음 배치로 돌아갑니다.
export const savedSvcDesk = (input) => {
  const saved = savedChatDesk(input);
  return chatLeaves(saved).length > SVC_MAX_PANES ? initialSvcDesk() : saved;
};
export const readSvcDesk = (key, storage) => {
  const desk = readChatDesk(key, storage);
  return chatLeaves(desk).length > SVC_MAX_PANES ? initialSvcDesk() : desk;
};
export const writeSvcDesk = writeChatDesk;

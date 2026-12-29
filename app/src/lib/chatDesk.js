// 대화 화면의 탭·분할 배치(순수 로직. 시험: test/chatDesk.test.mjs).
// 작업 화면의 세션 데스크(sessionDesk.js)와 같은 분할 트리(sessionTree.js)와 칸 계산(sessionGeometry.js)을 씁니다.
// 다른 점: 칸마다 자기 탭 줄이 있습니다. 트리의 잎은 칸 이름('p1' 같은 문자열)이고, 칸은 { tabs: 대화 번호들, active: 보이는 대화 } 입니다.
// 한 대화는 한 칸에만 열립니다(다른 칸에서 다시 열면 그 칸으로 옮겨 갑니다).
// 미리보기 탭(U-039): 목록에서 그냥 누른 대화는 칸의 미리보기 탭(pane.preview, 기울임 제목)으로 열리고, 다음에 그냥 누른 대화가 그 자리를 바꿔 씁니다.
// 두 번 누르기·⌘클릭·가운데 클릭·글 보내기·끌어 놓기는 고정 탭('pin', 'open' 의 pin)으로 만듭니다. 다른 길(알림·찾기 등)로 연 대화는 지금처럼 고정 탭이에요.
import { branch, isBranch, replaceTreeAt, splitRatio, treeAt, treeLeaves, treePaths } from './sessionTree.js';
import { deskFits, deskGeometry, dropRect, PANE_LOW, PANE_LOW_MIN } from './sessionGeometry.js';

export const initialChatDesk = () => ({ layout: 'p1', panes: { p1: { tabs: [], active: null } }, focus: 'p1', seq: 1 });
export const validRoomId = id => Number.isSafeInteger(id) && id > 0;
export const chatLeaves = state => treeLeaves(state.layout);
// 칸 사각형·나눔선은 작업 화면과 같은 계산을 씁니다(잎 이름만 다름).
export const chatGeometry = (state, width, height, options) => deskGeometry({ layout: state.layout, panes: chatLeaves(state) }, width, height, { ...options, low: PANE_LOW, lowMin: PANE_LOW_MIN });
/**
 * 칸마다 최소 너비(chatGeometry 의 옵션): 그리는 쪽·끌어 놓기·단축키가 같은 함수를 써서, 가리킨 칸과 놓이는 칸이 어긋나지 않아요.
 * minOf(state, pid): 그 칸의 최소(본문 + 열어 둔 옆 칸), base: 본문만의 최소. 놓은 뒤의 배치(state)도 같은 규칙으로 계산해요.
 */
export const chatMinsOf = (state, minOf, base) => {
  const leaves = chatLeaves(state);
  return { minWidths: leaves.map(pid => minOf(state, pid)), baseWidths: leaves.map(() => base), prefer: leaves.indexOf(state.focus) };
};
export const chatPaneOf = (state, room) => Object.keys(state.panes).find(pid => state.panes[pid].tabs.includes(room)) ?? null;
// 지금 대화(포커스 칸에 보이는 대화). 없으면 null(빈 칸·탭을 고르지 않은 칸)
export const chatActiveRoom = state => state.panes[state.focus]?.active ?? null;
export const chatRooms = state => chatLeaves(state).flatMap(pid => state.panes[pid]?.tabs || []);
export const chatTabCount = state => chatRooms(state).length;

// 보이던 탭을 닫으면 오른쪽 탭, 없으면 왼쪽 탭을 보입니다(작업 화면과 같게).
function withoutTab(pane, room) {
  const at = pane.tabs.indexOf(room);
  if (at < 0) return pane;
  const tabs = pane.tabs.filter(id => id !== room);
  return keepPreview({ tabs, active: pane.active !== room ? pane.active : tabs[at] ?? tabs[at - 1] ?? null }, pane.preview);
}

// 미리보기 탭 표시는 그 탭이 칸에 남아 있을 때만 둡니다.
function keepPreview(pane, preview) {
  return preview != null && pane.tabs.includes(preview) ? { ...pane, preview } : pane;
}
const pinned = pane => (pane.preview == null ? pane : { tabs: pane.tabs, active: pane.active });
export const chatPreviewRoom = (state, pid = state.focus) => state.panes[pid]?.preview ?? null;

function setPane(state, pid, pane) {
  return { ...state, panes: { ...state.panes, [pid]: pane } };
}

// 칸 하나를 트리에서 빼고 형제가 그 자리를 차지합니다. 포커스는 형제 쪽의 맞닿은 칸으로 옮깁니다(작업 화면의 closePane 과 같은 칸).
function dropPane(state, pid) {
  const leaves = chatLeaves(state);
  const index = leaves.indexOf(pid);
  const path = treePaths(state.layout)[index];
  if (index < 0 || !path) return state;
  const parent = path.slice(0, -1);
  const sibling = treeAt(state.layout, parent + (path.endsWith('0') ? '1' : '0'));
  const layout = replaceTreeAt(state.layout, parent, sibling);
  const panes = { ...state.panes };
  delete panes[pid];
  const near = treeLeaves(sibling);
  const focus = state.focus === pid ? (path.endsWith('1') ? near.at(-1) : near[0]) : state.focus;
  return { ...state, layout, panes, focus };
}

// 칸에서 탭을 빼고, 탭이 남지 않은 칸은 없앱니다(하나뿐인 칸은 빈 칸으로 남김).
function detach(state, pid, room) {
  const pane = withoutTab(state.panes[pid], room);
  if (!pane.tabs.length && chatLeaves(state).length > 1) return dropPane(state, pid);
  return setPane(state, pid, pane);
}

function placeTab(pane, room, index) {
  const tabs = pane.tabs.filter(id => id !== room);
  const at = Number.isInteger(index) ? Math.max(0, Math.min(index, tabs.length)) : tabs.length;
  tabs.splice(at, 0, room);
  return keepPreview({ tabs, active: room }, pane.preview === room ? null : pane.preview);
}

const sameTabs = (a, b) => a.length === b.length && a.every((id, i) => id === b[i]);
const nextPaneId = state => ({ seq: state.seq + 1, pid: `p${state.seq + 1}` });

// 자리 바꾸기: 그 칸에 보이던 대화(room)와 다른 칸(to)에 보이던 대화를 서로의 탭 자리로 바꿉니다(작업 화면의 가운데 놓기와 같게). 나눈 모양·뒤에 있던 탭은 그대로예요.
// 상대가 빈 칸이면 빈 칸이 원래 자리로 갑니다. 옮긴 대화는 고정 탭이 되고 포커스는 그 대화를 따라갑니다.
function swapRooms(state, from, to) {
  const a = state.panes[from];
  const b = state.panes[to];
  if (!a || !b || from === to || a.active == null) return state;
  const mine = a.active;
  const theirs = b.active;
  const put = (pane, out, into) => pane.tabs.map(id => (id === out ? into : id));
  const left = theirs == null ? withoutTab(a, mine) : keepPreview({ tabs: put(a, mine, theirs), active: theirs }, a.preview);
  const right = keepPreview({ tabs: theirs == null ? [...b.tabs, mine] : put(b, theirs, mine), active: mine }, b.preview);
  return { ...state, panes: { ...state.panes, [from]: left, [to]: right }, focus: to };
}

function dropRoom(state, { room, target }) {
  if (!validRoomId(room) || !target) return state;
  const paths = treePaths(state.layout);
  const tpid = chatLeaves(state)[target.pane];
  if (!tpid || !state.panes[tpid]) return state;
  const from = chatPaneOf(state, room);
  const { zone } = target;
  // 'swap' 은 본문 가운데에 놓아 자리를 바꿈, 'join' 은 그 칸의 탭으로 넣음(chatDropZone 이 고름). 바꿀 짝이 없으면 탭으로 넣어요.
  if (zone === 'swap' && from && from !== tpid && state.panes[from].active === room) return swapRooms(state, from, tpid);
  if (zone === 'center' || zone === 'join' || zone === 'swap') {
    if (from === tpid) {
      const pane = state.panes[tpid];
      const placed = placeTab(pane, room, target.index ?? pane.tabs.indexOf(room));
      if (sameTabs(placed.tabs, pane.tabs) && pane.active === room && state.focus === tpid) return state;
      return { ...setPane(state, tpid, placed), focus: tpid };
    }
    const next = from ? detach(state, from, room) : state;
    return { ...setPane(next, tpid, placeTab(next.panes[tpid], room, target.index)), focus: tpid };
  }
  if (!['left', 'right', 'top', 'bottom'].includes(zone)) return state;
  const direction = zone === 'left' || zone === 'right' ? 'columns' : 'rows';
  const first = zone === 'left' || zone === 'top';
  const path = paths[target.pane];
  if (from === tpid && state.panes[tpid].tabs.length === 1) {
    // 이 칸의 하나뿐인 탭을 자기 가장자리에 놓으면 바로 이웃 칸(잎)과 자리·방향을 바꿉니다(작업 화면과 같게).
    if (!path) return state;
    const parent = path.slice(0, -1);
    const sibling = treeAt(state.layout, parent + (path.endsWith('0') ? '1' : '0'));
    if (isBranch(sibling)) return state;
    const node = treeAt(state.layout, parent);
    const pair = branch(direction, node.ratio, first ? tpid : sibling, first ? sibling : tpid);
    if (pair.direction === node.direction && pair.first === node.first) return state.focus === tpid ? state : { ...state, focus: tpid };
    return { ...state, layout: replaceTreeAt(state.layout, parent, pair), focus: tpid };
  }
  const { seq, pid } = nextPaneId(state);
  let next = { ...state, seq };
  if (from) next = detach(next, from, room);
  const at = treePaths(next.layout)[chatLeaves(next).indexOf(tpid)];
  if (at === undefined) return state;
  const layout = replaceTreeAt(next.layout, at, branch(direction, 0.5, first ? pid : tpid, first ? tpid : pid));
  return { ...next, layout, panes: { ...next.panes, [pid]: { tabs: [room], active: room } }, focus: pid };
}

export function chatDesk(state, action) {
  const pid = state.panes[action.pane] ? action.pane : state.focus;
  switch (action.type) {
    case 'open': {
      // 이미 열린 대화면 그 칸·탭으로 옮겨 가고, 아니면 포커스 칸(또는 고른 칸)의 끝에 탭을 더합니다.
      // preview: 목록에서 그냥 누름 → 그 칸의 미리보기 탭 자리를 바꿔 씁니다(없으면 끝에 미리보기 탭). pin: ⌘클릭·가운데 클릭 → 고정 탭.
      const { room } = action;
      if (!validRoomId(room)) return state;
      const at = chatPaneOf(state, room);
      if (at) {
        const pane = state.panes[at];
        const fixed = action.pin && pane.preview === room;
        if (sameSelection(state, at, room) && !fixed) return state;
        return { ...setPane(state, at, { ...(fixed ? pinned(pane) : pane), active: room }), focus: at };
      }
      const pane = state.panes[pid];
      if (action.preview && !action.pin) {
        const slot = pane.preview != null ? pane.tabs.indexOf(pane.preview) : -1;
        if (slot >= 0) {
          const tabs = pane.tabs.map(id => (id === pane.preview ? room : id));
          return { ...setPane(state, pid, { tabs, active: room, preview: room }), focus: pid };
        }
        return { ...setPane(state, pid, { ...placeTab(pane, room), preview: room }), focus: pid };
      }
      return { ...setPane(state, pid, placeTab(pane, room)), focus: pid };
    }
    // 미리보기 탭을 고정 탭으로(탭 두 번 누르기·목록 두 번 누르기·글 보내기)
    case 'pin': {
      const at = chatPaneOf(state, action.room);
      if (!at || state.panes[at].preview !== action.room) return state;
      return setPane(state, at, pinned(state.panes[at]));
    }
    case 'select': {
      const pane = state.panes[pid];
      if (!pane?.tabs.includes(action.room) || sameSelection(state, pid, action.room)) return state;
      return { ...setPane(state, pid, { ...pane, active: action.room }), focus: pid };
    }
    case 'focus': return pid === state.focus ? state : { ...state, focus: pid };
    // 탭은 그대로 두고 칸에 보이는 대화만 비웁니다(워크스페이스를 바꿔 그 대화가 목록에 없을 때 등).
    case 'deselect': return state.panes[pid].active == null ? state : setPane(state, pid, { ...state.panes[pid], active: null });
    // 워크스페이스를 바꿈: 지금 칸의 대화가 새 워크스페이스 것이 아니면(clear) 칸을 비우고, 그 워크스페이스에서 마지막으로 보던 대화(back)의 탭이 있는 칸이 비어 있으면 다시 보입니다.
    case 'space': {
      const next = action.clear ? chatDesk(state, { type: 'deselect' }) : state;
      const at = action.back == null ? null : chatPaneOf(next, action.back);
      return at && next.panes[at].active == null ? setPane(next, at, { ...next.panes[at], active: action.back }) : next;
    }
    case 'close': {
      const at = chatPaneOf(state, action.room);
      return at ? detach(state, at, action.room) : state;
    }
    // 볼 수 없게 된 대화(나감·삭제·보관·접근 잃음)를 모든 칸에서 닫습니다. keep 이 거짓인 대화를 한꺼번에 닫을 때도 씁니다.
    case 'prune': {
      let next = state;
      for (const room of chatRooms(state)) if (!action.keep(room)) next = chatDesk(next, { type: 'close', room });
      return next;
    }
    case 'reorder': {
      const pane = state.panes[pid];
      if (!pane.tabs.includes(action.room)) return state;
      const placed = placeTab(pane, action.room, action.to);
      return sameTabs(placed.tabs, pane.tabs) ? state : setPane(state, pid, { ...placed, active: pane.active });
    }
    case 'drop': {
      // 끌어 놓은 대화는 고정 탭이에요.
      const next = dropRoom(state, action);
      const at = next === state ? null : chatPaneOf(next, action.room);
      return at && next.panes[at].preview === action.room ? setPane(next, at, pinned(next.panes[at])) : next;
    }
    // 지금 칸에 보이는 대화를 다른 칸(pane)과 자리 바꾸기(⌘⌥⇧ 방향키·분할 메뉴). from 을 주면 그 칸에서.
    case 'swap': return state.panes[action.pane] ? swapRooms(state, state.panes[action.from] ? action.from : state.focus, action.pane) : state;
    case 'split': {
      // 작업 화면과 같게: 지금 칸은 보이던 대화를 그대로 두고, 새 칸에는 뒤에 있는 탭(가장 뒤의 것)을 옮겨 보입니다. 없으면 빈 칸입니다.
      // 이 칸에 뒤 탭이 없으면 가까운 칸의 것을 가져와요: ⌘D 를 이어 누르면 새 칸(탭 하나)이 다시 나뉘는데, 앞 칸에 남은 탭이 있어도 셋째부터 빈 칸이 됐어요(MSP-08).
      if (action.direction !== 'rows' && action.direction !== 'columns') return state;
      const leaves = chatLeaves(state);
      const at = leaves.indexOf(pid);
      const behind = id => [...state.panes[id].tabs].reverse().find(room => room !== state.panes[id].active) ?? null;
      const from = leaves.map((id, i) => ({ id, far: Math.abs(i - at) })).sort((a, b) => a.far - b.far).find(({ id }) => behind(id) != null)?.id ?? null;
      const moved = from ? behind(from) : null;
      const { seq, pid: npid } = nextPaneId(state);
      const layout = replaceTreeAt(state.layout, treePaths(state.layout)[at], branch(action.direction, 0.5, pid, npid));
      const panes = { ...state.panes, [npid]: { tabs: moved ? [moved] : [], active: moved } };
      if (moved) panes[from] = withoutTab(state.panes[from], moved);
      return { ...state, seq, layout, panes, focus: npid };
    }
    // 분할 해제: 포커스 칸만 남기고, 다른 칸의 탭은 그 칸 뒤에 이어 붙입니다(닫히는 대화가 없게).
    case 'unsplit': {
      if (!isBranch(state.layout)) return state;
      const keep = state.panes[pid];
      const tabs = [...keep.tabs];
      for (const other of chatLeaves(state)) if (other !== pid) tabs.push(...state.panes[other].tabs.filter(id => !tabs.includes(id)));
      // 빈 칸(⌘D 바로 뒤)에서 풀면 보던 대화를 보입니다: 이 칸을 닫을 때 포커스가 갈 맞닿은 칸의 대화, 없으면 첫 탭.
      const near = keep.active == null ? state.panes[dropPane({ ...state, focus: pid }, pid).focus]?.active : null;
      return { ...state, layout: pid, panes: { [pid]: keepPreview({ tabs, active: keep.active ?? near ?? tabs[0] ?? null }, keep.preview) }, focus: pid };
    }
    // 칸 닫기: 그 칸의 탭은 포커스를 받는 이웃 칸으로 옮깁니다. 하나뿐인 칸은 닫지 않습니다.
    case 'closePane': {
      if (!isBranch(state.layout)) return state;
      const tabs = state.panes[pid].tabs;
      const wasFocus = state.focus;
      let next = dropPane({ ...state, focus: pid }, pid);
      const heir = next.focus;
      if (tabs.length) {
        const pane = next.panes[heir];
        next = setPane(next, heir, keepPreview({ tabs: [...pane.tabs, ...tabs.filter(id => !pane.tabs.includes(id))], active: pane.active ?? tabs[0] }, pane.preview));
      }
      return pid === wasFocus ? next : { ...next, focus: wasFocus };
    }
    case 'orient':
    case 'resize': {
      const focusPath = treePaths(state.layout)[chatLeaves(state).indexOf(pid)];
      const path = action.path ?? focusPath.slice(0, -1);
      const node = treeAt(state.layout, path);
      if (!isBranch(node)) return state;
      if (action.type === 'orient' && action.direction !== 'rows' && action.direction !== 'columns') return state;
      const change = action.type === 'resize' ? { ratio: splitRatio(action.ratio) } : { direction: action.direction };
      if (node.ratio === change.ratio || node.direction === change.direction) return state;
      return { ...state, layout: replaceTreeAt(state.layout, path, { ...node, ...change }) };
    }
    case 'reset': return initialChatDesk();
    default: return state;
  }
}

function sameSelection(state, pid, room) {
  return state.focus === pid && state.panes[pid].active === room;
}

// 목록에 없는 탭(missing) 가운데 보관한 방인지 아직 물어야 하는 것. archived: 펼친 보관함(없으면 null), known: 이 로그인에서 받아 둔 보관 목록 { ids, asked(물어본 방) }.
// 한 번 받은 보관 목록만 믿으면 그 뒤에 보관한 방의 탭이 말없이 닫혀요. 물었는데도 보관한 방이 아니면 볼 수 없는 방이라 닫습니다.
export function archiveAsk(missing, archived, known) {
  const shelf = new Set((archived || []).map(r => r.id));
  return missing.filter(id => !shelf.has(id) && !known?.ids?.has(id) && !known?.asked?.has(id));
}

// ⌘W 가 닫을 것: 보이는 탭 → 빈 칸(분할 중) → 없음(대화 화면에 탭이 하나도 없으면 창 닫기는 작업 화면 규칙을 따름)
export function chatCloseTarget(state) {
  const pane = state.panes[state.focus];
  if (pane?.active != null) return 'tab';
  if (isBranch(state.layout) && !pane?.tabs.length) return 'pane';
  return chatTabCount(state) ? 'none' : 'window';
}

// 닫은 탭 다시 열기(⌘⇧T): 닫은 칸이 남아 있으면 그 칸의 원래 자리에, 없으면 포커스 칸에 엽니다.
export function captureClosedChat(state, room) {
  const pid = chatPaneOf(state, room);
  if (!pid) return null;
  return { room, pane: pid, index: state.panes[pid].tabs.indexOf(room) };
}
export function restoreClosedChat(state, record) {
  if (!record || !validRoomId(record.room)) return state;
  if (chatPaneOf(state, record.room)) return chatDesk(state, { type: 'open', room: record.room });
  const pane = state.panes[record.pane];
  if (!pane) return chatDesk(state, { type: 'open', room: record.room });
  return { ...setPane(state, record.pane, placeTab(pane, record.room, record.index)), focus: record.pane };
}

// 이 동작(나누기·가장자리에 놓기)을 한 뒤에도 모든 칸이 책상 안에 들어가는지. 좁은 칸(deskCompact)은 좌우 나눔도 위아래로 그려 그 높이로 봐요.
/** 이 동작으로 칸 수가 늘어나는지: 늘 때만 목록을 접어 자리를 내요(옮기기만 하는데 목록이 접히지 않게, App splitChat). */
export const chatActionGrows = (state, action) => chatLeaves(chatDesk(state, action)).length > chatLeaves(state).length;
// 놓은 뒤의 칸 배치와 칸마다의 탭이 그대로인지(초점·미리보기 탭 고정만 바뀜): 놓아도 아무 일 없는 자리라 미리 보기를 띄우지 않아요.
const sameLook = (a, b) => {
  const look = s => JSON.stringify([s.layout, chatLeaves(s).map(id => [s.panes[id].tabs, s.panes[id].active])]);
  return a === b || look(a) === look(b);
};
export function chatActionFits(state, action, width, height, minsOf) {
  const next = chatDesk(state, action);
  return deskFits(chatGeometry(next, width, height, minsOf(next)), width, height);
}

// 끌어 놓을 자리: 탭이 하나도 없는 칸(열린 대화가 없는 빈 화면·나눈 뒤 비어 있는 칸)은 가장자리에 놓아도 그 칸에 엽니다.
// 빈 칸을 남긴 채 다시 나누지 않게, 미리보기·안내 글("이 칸에 놓기")·실제 놓기가 모두 이 자리를 씁니다.
// 가운데는 끄는 대화(room)에 따라 달라요: 다른 칸에 보이던 대화면 'swap'(서로 자리 바꾸기), 뒤에 있던 탭·목록에서 끌어 온 대화면 'join'(그 칸의 탭으로 넣기).
export function chatDropZone(state, pane, zone, room = null) {
  const pid = chatLeaves(state)[pane];
  const target = pid && state.panes[pid];
  if (!zone || !target) return zone;
  if (!target.tabs.length) return 'center';
  if (zone !== 'center' || room == null) return zone;
  const from = chatPaneOf(state, Number(room));
  if (from === pid) return zone;
  return from && target.active != null && state.panes[from].active === Number(room) ? 'swap' : 'join';
}

// 작업 화면의 끌어 놓기 미리보기와 같게, 실제로 놓을 때의 배치에서 그 대화가 놓일 칸의 사각형을 돌려줍니다(바뀌는 것이 없으면 null).
// minsOf(state): 칸마다 최소 너비(chatMinsOf). 놓은 뒤의 배치로 다시 물어요.
// 칸이 하나 늘어 책상에 다 들어가지 않으면 tight: true(끌기가 그 칸의 가운데로 바꿈).
// most: 책상이 가질 수 있는 가장 큰 크기. 창을 넓히거나 목록을 접으면 들어가는 자리는 지금 책상 안에 비율대로 보여요(lib/sessionGeometry.js dropRect).
export function chatDropPreview(state, room, target, width, height, minsOf = null, most = null) {
  const next = chatDesk(state, { type: 'drop', room, target });
  if (sameLook(next, state)) return null;
  const leaves = chatLeaves(next);
  const at = leaves.indexOf(chatPaneOf(next, room));
  const see = (w, h) => chatGeometry(next, w, h, minsOf?.(next));
  if (leaves.length <= chatLeaves(state).length) return see(width, height).panes[at] || null;
  return dropRect(see, at, width, height, most);
}

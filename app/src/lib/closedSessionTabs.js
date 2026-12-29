import { sessionDesk } from './sessionDesk.js';
import { deskTree } from './sessionTree.js';
import { savedTab } from './sessionDeskStorage.js';

function signature(s) {
  return JSON.stringify([s.tabs.map(tab => tab.id), s.activePane, deskTree(s)]);
}

/** 화면에 보이는 모습(칸 배치·칸마다 보이는 탭·초점). 같으면 그사이 사람이 다른 것을 열거나 옮겨 가지 않은 것이에요 */
const look = s => JSON.stringify([s.activePane, deskTree(s)]);

/** 보관해서 한꺼번에 닫는 탭들: 되돌리면 그 자리에 다시 열 수 있게 적어 둬요. → { desk: 닫은 뒤, put: { records, look } | null(열려 있던 것이 없음) } */
export function putAwayTabs(state, ids) {
  const records = [];
  let desk = state;
  for (const id of ids) {
    const record = captureClosedTab(desk, id);
    if (record) records.push({ ...record, focus: desk.activePane });
    desk = sessionDesk(desk, { type: 'close', id });
  }
  return { desk, put: records.length ? { records, look: look(desk) } : null };
}

/**
 * 보관을 되돌림: 닫힌 탭을 제자리에 다시 열어요. 보던 탭이었으면 다시 보이고, 그사이 사람이 다른 것을 열거나 옮겨 갔으면 탭만 돌려놓고 보던 것은 그대로 둬요.
 * ids: 실제로 되돌린 작업(일하는 중이라 건너뛴 것은 열지 않음)
 */
export function bringBackTabs(state, { records, look: left }, ids) {
  const still = look(state) === left;
  let desk = state;
  let viewed = null;
  for (const record of [...records].reverse()) {
    const { tab, index, pane, before, after, focus } = record;
    if (!ids.includes(tab.id)) continue;
    if (still && pane >= 0 && pane === focus) viewed = tab.id;
    if (desk.tabs.some(t => t.id === tab.id)) continue;
    if (still && pane >= 0 && signature(desk) === after) {
      desk = { ...restoreClosedTab(desk, record), activePane: focus };
      continue;
    }
    const tabs = desk.tabs.slice();
    tabs.splice(index, 0, tab);
    desk = { ...desk, tabs, ...(desk.panes.length === 1 && !desk.panes[0] ? { panes: [tab.id] } : {}) }; // 아무것도 보이지 않던 책상이면 빈 화면으로 두지 않아요
  }
  return viewed && desk.panes[desk.activePane] !== viewed && desk.tabs.some(t => t.id === viewed) ? sessionDesk(desk, { type: 'select', id: viewed }) : desk;
}

export function captureClosedTab(state, id) {
  const index = state.tabs.findIndex(tab => tab.id === id);
  if (index < 0 || state.tabs[index].kind === 'new') return null;
  const tab = savedTab(state.tabs[index]);
  if (!tab) return null;
  const { panes, direction, ratio, layout } = state;
  return { tab, index, pane: panes.indexOf(id), before: { panes, direction, ratio, layout },
    after: signature(sessionDesk(state, { type: 'close', id })) };
}

export function restoreClosedTab(state, record) {
  const { tab, index, pane, before, after } = record;
  if (state.tabs.some(t => t.id === tab.id)) return sessionDesk(state, { type: 'select', id: tab.id });
  if (pane >= 0 && signature(state) === after) {
    const tabs = state.tabs.slice();
    tabs.splice(index, 0, tab);
    const { layout, ...position } = before;
    return { tabs, ...position, ...(layout ? { layout } : {}), activePane: pane };
  }
  const opened = sessionDesk(state, { type: 'open', tab, replaceBlank: null });
  return sessionDesk(opened, { type: 'reorder', id: tab.id, to: index });
}

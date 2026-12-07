import { sessionDesk } from './sessionDesk.js';
import { deskTree } from './sessionTree.js';
import { savedTab } from './sessionDeskStorage.js';

function signature(s) {
  return JSON.stringify([s.tabs.map(tab => tab.id), s.activePane, deskTree(s)]);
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

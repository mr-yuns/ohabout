import { aiLabelOf } from './format.js';
import { queryMatcher } from '../../electron/choseong.mjs';
import { sessionName } from './soloList.js';

export function deskTabName(tab, tabs, row) {
  if (tab.kind === 'new') return tab.ai ? `${aiLabelOf(tab.ai)} 새 작업` : '새 탭';
  if (tab.kind === 'ended') return `${tab.label} · 종료됨`;
  // 목록 줄이 아직 없는 새 대화는 대화 머리와 같은 이름 "새 대화"(예전에는 탭만 "Codex 대화"였음)
  if (tab.kind === 'chat') return row ? sessionName(row) : String(tab.name || '').trim() || '새 작업';
  const n = tabs.filter(t => t.kind === 'terminal' && t.label === tab.label).findIndex(t => t.id === tab.id) + 1;
  return n > 1 ? `${tab.label} (${n})` : tab.label;
}

export function sessionChoices(tabs, rows) {
  const byKey = new Map(rows.map(row => [row.key, row]));
  const openIds = new Set(tabs.map(tab => tab.id));
  const choices = [];
  function add(row, tab, index) {
    const id = tab?.id || row.key;
    const title = tab ? deskTabName(tab, tabs, row) : sessionName(row);
    const terminal = tab?.kind === 'terminal' || tab?.kind === 'ended';
    const engine = terminal ? tab.label : tab?.kind === 'new' ? (aiLabelOf(tab.ai) || '') : aiLabelOf(row?.ai || id.split(':')[1]); // 모르는 플랫폼을 Claude 로 대신하지 않음
    const type = terminal ? '터미널' : engine ? '작업' : '';
    const cwd = tab?.cwd || row?.cwd || '';
    const search = [title, cwd, engine, type, tab?.mode].join(' ').normalize('NFC').toLowerCase();
    choices.push({ id, title, cwd, engine, type, terminal, tab, row, index, search });
  }
  tabs.forEach((tab, i) => {
    const row = byKey.get(tab.id);
    if (!row?.channel) add(row, tab, i);
  });
  const history = rows.filter(row => !openIds.has(row.key) && !row.archived && !row.channel);
  for (const row of history.filter(row => row.pinned)) add(row, null, -1);
  for (const row of history.filter(row => !row.pinned)) add(row, null, -1);
  return choices;
}

export function matchSessions(choices, query) {
  const terms = query.trim().split(/\s+/).filter(Boolean).map(queryMatcher);
  return terms.length ? choices.filter(choice => terms.every(match => match(choice.search))) : choices;
}

export function switchDestination(e) {
  if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey) return null;
  if (e.metaKey) return e.shiftKey ? 'bottom' : 'right';
  return e.shiftKey ? null : 'current';
}

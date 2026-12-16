import { aiLabelOf } from './format.js';
import { queryMatcher } from '../../electron/choseong.mjs';
import { sessionName } from './soloList.js';
import { t } from '../../core/i18n/index.mjs';

const SHELL_LABEL = '셸'; // hangul-ok: label the main process stores on shell tabs (electron/terminal.mjs); shown through the dictionary
const shownLabel = (label) => (label === SHELL_LABEL ? t('session.tab.shell') : label);

export function deskTabName(tab, tabs, row) {
  if (tab.kind === 'new') return tab.ai ? t('session.tab.newTask', { name: aiLabelOf(tab.ai) }) : t('session.tab.newTab');
  if (tab.kind === 'ended') return t('session.tab.ended', { label: shownLabel(tab.label) });
  // 목록 줄이 아직 없는 새 대화는 대화 머리와 같은 이름 "새 대화"(예전에는 탭만 "Codex 대화"였음)
  if (tab.kind === 'chat') return row ? sessionName(row) : String(tab.name || '').trim() || t('solo.newTask');
  const n = tabs.filter(x => x.kind === 'terminal' && x.label === tab.label).findIndex(x => x.id === tab.id) + 1;
  return n > 1 ? `${shownLabel(tab.label)} (${n})` : shownLabel(tab.label);
}

export function sessionChoices(tabs, rows) {
  const byKey = new Map(rows.map(row => [row.key, row]));
  const openIds = new Set(tabs.map(tab => tab.id));
  const choices = [];
  function add(row, tab, index) {
    const id = tab?.id || row.key;
    const title = tab ? deskTabName(tab, tabs, row) : sessionName(row);
    const terminal = tab?.kind === 'terminal' || tab?.kind === 'ended';
    const ai = terminal ? '' : tab?.kind === 'new' ? tab.ai || '' : row?.ai || id.split(':')[1] || '';
    const engine = terminal ? tab.label : aiLabelOf(ai); // 모르는 플랫폼을 Claude 로 대신하지 않음
    const type = terminal ? t('session.tab.terminal') : engine ? t('session.tab.task') : '';
    const cwd = tab?.cwd || row?.cwd || '';
    const search = [title, cwd, engine, type, tab?.mode].join(' ').normalize('NFC').toLowerCase();
    choices.push({ id, title, cwd, ai: engine && !terminal ? ai : '', engine, type, terminal, tab, row, index, search });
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

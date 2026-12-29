import { aiLabelOf } from './format.js';
import { queryMatcher } from '../../electron/choseong.mjs';
import { folderName, sessionName } from './soloList.js';
import { t } from '../../core/i18n/index.mjs';

const SHELL_LABEL = '셸'; // hangul-ok: label the main process stores on shell tabs (electron/terminal.mjs); shown through the dictionary
export const isShell = (tab) => tab.mode === 'shell' || tab.label === SHELL_LABEL;
export const shownLabel = (tab) => (isShell(tab) ? t('session.tab.terminal') : tab.label);
// 그냥 연 터미널은 어느 폴더의 터미널인지로 불러요(폴더를 모르는 끝난 탭만 "터미널")
const termLabel = (tab) => (isShell(tab) && folderName(tab.cwd).name) || shownLabel(tab);

/** 끝난 터미널을 다시 여는 단추 글: 그냥 연 터미널은 "새 터미널 열기", 이어 여는 작업은 "…에서 이어 열기" */
export const reopenLabel = (tab) => (tab.mode === 'resume' ? t('session.term.resume', { label: shownLabel(tab) }) : isShell(tab) ? t('session.keys.desk.shell') : t('session.term.reopen', { label: shownLabel(tab) }));

const inTerminal = (x) => x.kind === 'terminal' || x.kind === 'ended';
export function deskTabName(tab, tabs, row) {
  if (tab.kind === 'new') return tab.ai ? t('session.tab.newTask', { name: aiLabelOf(tab.ai) }) : t('session.tab.newTab');
  // 목록 줄이 아직 없는 새 대화는 대화 머리와 같은 이름 "새 대화"(예전에는 탭만 "Codex 대화"였음)
  if (tab.kind === 'chat') return row ? sessionName(row) : String(tab.name || '').trim() || t('solo.newTask');
  // 번호는 끝난 탭까지 함께 세요: 이름이 같은 터미널끼리 'api (2)'·'api (3)'처럼 서로 구분돼요
  const n = tabs.filter(x => inTerminal(x) && termLabel(x) === termLabel(tab)).findIndex(x => x.id === tab.id) + 1;
  const label = n > 1 ? `${termLabel(tab)} (${n})` : termLabel(tab);
  return tab.kind === 'ended' ? t('session.tab.ended', { label }) : label;
}

/**
 * 작업 머리 줄의 제목. 에이전트가 답한 뒤에 지은 제목은 목록 줄(row)에만 와요: 내가 바꾼 이름(info.custom)이 아니면 탭·왼쪽 목록과 같은 줄의 이름을 먼저.
 * 줄이 아직 없으면 열 때 읽은 이름(info)
 */
export const taskTitle = (row, info) => (info?.custom && info.name) || String(row?.name || '').trim() || info?.name || (row ? sessionName(row) : '') || t('solo.newTask');

export function sessionChoices(tabs, rows) {
  const byKey = new Map(rows.map(row => [row.key, row]));
  const openIds = new Set(tabs.map(tab => tab.id));
  const choices = [];
  function add(row, tab, index) {
    const id = tab?.id || row.key;
    const title = tab ? deskTabName(tab, tabs, row) : sessionName(row);
    const terminal = !!tab && inTerminal(tab);
    const ai = terminal ? '' : tab?.kind === 'new' ? tab.ai || '' : row?.ai || id.split(':')[1] || '';
    const engine = terminal ? shownLabel(tab) : aiLabelOf(ai); // 모르는 플랫폼을 Claude 로 대신하지 않음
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

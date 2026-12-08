// 채널 정보·내 AI 창에 보이는 기준 문서의 짧은 모양(순수 함수): 자료 읽기 상태 줄, 채널 이해 요약, 짧은 제안 카드.
// 값은 메인 프로세스(electron/flowRunner.mjs)가 흐름 상태(flow.brief)와 제안 기록(cards·sources·waits)에 담아 줍니다.

import { t } from '../../core/i18n/index.mjs';
import { tTable } from './tTable.js';

export const SOURCE_LABEL = tTable('flow.brief.sourceLabel', ['read', 'partial', 'unread']);
export const SOURCE_TONE = { read: 'ok', partial: 'warn', unread: 'danger' };
export const SOURCE_KIND = tTable('flow.brief.sourceKind', ['guide', 'link', 'folder']);
export const FIX_LABEL = tTable('flow.brief.fix', ['connector', 'folder', 'open']);
export const CERTAINTY_LABEL = tTable('flow.brief.certainty', ['doc', 'guess', 'missing']);
export const CERTAINTY_TONE = { doc: 'ok', guess: 'warn', missing: 'danger' };
export const CERTAINTY_HELP = tTable('flow.brief.certaintyHelp', ['doc', 'guess', 'missing']);

/** "AI가 읽은 자료 2/4" 줄과, 다 읽지 못한 자료가 있는지. */
export function sourceLine(sources) {
  const list = sources || [];
  const read = list.filter((s) => s.status === 'read').length;
  const partial = list.filter((s) => s.status === 'partial').length;
  return { text: t(partial ? 'flow.brief.readLinePartial' : 'flow.brief.readLine', { read, total: list.length, partial }), gaps: read < list.length };
}

/** 번호(S1…)로 자료를 찾습니다(없으면 null). */
export const sourceOf = (sources, id) => (sources || []).find((s) => s.id === id) || null;

/** 자료 칩에 보일 짧은 이름. */
export const sourceName = (source) => {
  if (!source) return t('flow.brief.unknownSource');
  if (source.kind === 'folder') return t('flow.brief.folderName', { title: source.title });
  if (source.kind === 'guide') return t('main.flowBrief.guideTitle');
  if (source.kind === 'link' && source.locked) return t('main.flowBrief.linkTitle');
  return source.title;
};

/** 채널 이해 요약의 묶음: [제목, 줄 목록] (빈 묶음은 뺌). */
export function summaryGroups(summary) {
  if (!summary) return [];
  return [[t('flow.brief.scope'), summary.scope], [t('flow.brief.decided'), summary.decided], [t('flow.brief.open'), summary.open]].filter(([, rows]) => rows?.length);
}

/** 기준 문서 본문에서 [못 읽은 것] 구획을 뺍니다(자료 읽기 상태로 따로 보임). */
export function briefBody(text) {
  return String(text || '').replace(/(?:^|\n\n)\[못 읽은 것\]\n[\s\S]*?(?=\n\n\[[^\]\n]+\]\n|$)/, '').trim(); // hangul-ok: phase 3.3 (parses the Korean brief text from the main process)
}

const key = (t) => String(t || '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();

/**
 * 기다리는 것(보류) 줄: [보류]의 "무엇 | 누구·무엇을 기다림"을 나누고, 카드 정보(waits)에 같은 제목이 있으면 누구·무엇을 그것으로 씁니다.
 * @returns {{ title: string, who: string, what: string }[]}
 */
export function waitRows(entry) {
  const waits = entry?.waits || [];
  return (entry?.held || []).map((line) => {
    const bar = line.indexOf('|');
    const title = (bar < 0 ? line : line.slice(0, bar)).trim();
    const rest = bar < 0 ? '' : line.slice(bar + 1).trim();
    const w = waits.find((x) => key(x.title) === key(title));
    return { title, who: w?.who || '', what: w?.what || rest };
  });
}

/** 짧은 카드로 보일 제안인지(새 형식). 예전 제안은 제목·메모 칸으로 보입니다. */
export const cardPlan = (entry) => entry?.cards === true;

/** 카드의 까닭 한 줄: 카드 정보가 없으면 메모의 첫 줄(완료 기준 줄은 뺌). */
export function cardWhy(item) {
  if (item.why) return item.why;
  return String(item.note || '').split('\n').find((l) => l.trim() && !l.startsWith('완료 기준:'))?.trim() || ''; // hangul-ok: phase 3.3 (parses the Korean note text from the main process)
}

/** 카드의 완료 기준 한 줄: 카드 정보가 없으면 메모의 "완료 기준: …". */
export function cardDone(item) {
  if (item.done) return item.done;
  return String(item.note || '').split('완료 기준:').at(1)?.split('\n')[0].trim() || ''; // hangul-ok: phase 3.3 (parses the Korean note text from the main process)
}

// ⌘K 검색 창의 거르기 칩(Slack 의 from:·before:/after:·has: 에 해당). 문법을 적지 않고 칩으로 고릅니다.
// 거르기는 메인 프로세스가 이 Mac 의 검색 색인에서 합니다(electron/searchIndex.mjs 의 searchFilter·filterMatch). 여기서는 칩 목록과 보낼 값만 만듭니다.
// filters: { person: { id, name } | null, period: '' | 'today' | 'week' | 'month', kind: '' | 'question' | 'decision' | 'file' | 'ai' }

import { t } from '../../core/i18n/index.mjs';

const DAY = 24 * 60 * 60 * 1000;

// label 은 읽을 때 번역해요(언어를 바꾸면 바로 따라가도록 getter).
export const SEARCH_PERIODS = [
  { id: 'today', get label() { return t('chat.search.today'); } },
  { id: 'week', get label() { return t('chat.search.week'); } },
  { id: 'month', get label() { return t('chat.search.month'); } },
];

export const SEARCH_KINDS = [
  { id: 'question', get label() { return t('chat.search.question'); } },
  { id: 'decision', get label() { return t('chat.search.decision'); } }, // '판정'만으로는 무엇을 거르는지 알기 어려웠음
  { id: 'file', get label() { return t('chat.search.file'); } },
  { id: 'ai', get label() { return t('chat.search.ai'); } },
];

/** 기간 칩이 뜻하는 시작 시각(ms). 오늘은 이 Mac 시간대의 자정, 최근 7일·30일은 지금에서 그만큼 앞. 고르지 않았으면 0. */
export function periodStart(period, now = new Date()) {
  const t = now.getTime();
  if (period === 'today') return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (period === 'week') return t - 7 * DAY;
  if (period === 'month') return t - 30 * DAY;
  return 0;
}

/** 칩을 하나라도 골랐는지. */
export function hasFilter({ person, period, kind } = {}) {
  return !!(person?.id || period || kind);
}

/** 메인 프로세스(search:messages)로 보낼 거르기 값. 고른 칩이 없으면 undefined. 글쓴이 이름은 글쓴이 번호가 없는 옛 색인 항목을 맞추는 데 씁니다. */
export function filterPayload(filters = {}, now = new Date()) {
  if (!hasFilter(filters)) return undefined;
  const { person, period, kind } = filters;
  return {
    ...(person?.id ? { authorId: person.id, authorName: person.name || '' } : {}),
    ...(period ? { since: periodStart(period, now) } : {}),
    ...(kind ? { kind } : {}),
  };
}

/** 고른 칩을 한 줄로: '이도윤 · 최근 7일 · 질문'. 결과가 없을 때의 안내에 씁니다. */
export function filterLabel({ person, period, kind } = {}) {
  return [
    person?.name,
    SEARCH_PERIODS.find((p) => p.id === period)?.label,
    SEARCH_KINDS.find((k) => k.id === kind)?.label,
  ].filter(Boolean).join(' · ');
}

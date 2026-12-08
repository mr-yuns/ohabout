// 참고 링크 입력칸의 카드(칩) 로직(순수 함수, 시험: test/linkChips.test.mjs). 화면(components/RoomLink.jsx 의 LinkInput)은 여기서 만든 값을 그리기만 합니다.
// 위로 주고받는 값은 지금처럼 "한 줄에 주소 하나"인 글자입니다(cleanLinks 가 받는 모양). 카드는 입력칸 안에서만 씁니다.
// 주소 하나의 검사 규칙은 cleanLink 를 그대로 씁니다(http·https 만, 아이디·비밀번호 든 주소 거절, 길이 상한).
import { t } from '../../core/i18n/index.mjs';
import { num } from './format.js';
import { LINKS_MAX, LINKS_TEXT_MAX, cleanLink } from '../../electron/roomLink.mjs';

// 언어를 바꾸면 바로 따라가도록 읽을 때 번역해요.
export const linksFull = () => t('chat.link.full', { max: LINKS_MAX });
const textFull = () => t('chat.link.textFull', { max: num(LINKS_TEXT_MAX) });

/** 입력 중에 이 키를 누르면 쓰던 주소를 카드로 만듭니다(띄어쓰기·Enter·쉼표). */
export const isChipKey = (key) => key === ' ' || key === 'Enter' || key === ',';

/**
 * 친 글자·붙여 넣은 글자를 주소 후보로 나눕니다. 공백·줄바꿈으로 나누고, 쉼표는 구분자로 쓰였을 때만 나눕니다
 * (쉼표 뒤가 공백·끝·새 주소일 때. 주소 안의 쉼표는 그대로 둠).
 */
export function splitLinks(text) {
  return String(text ?? '').split(/\s+|,(?=\s|$|https?:\/\/)/i).map((t) => t.replace(/^,+|,+$/g, '').trim()).filter(Boolean);
}

/**
 * 글자를 카드에 더합니다. 올바른 주소는 카드로(같은 주소는 조용히 합침), 틀린 것은 카드로 만들지 않고 글자로 남깁니다.
 * @returns {{ chips: string[], rest: string, problem: string }} rest: 입력칸에 남길 글자, problem: 칸 아래에 보일 글(없으면 '')
 */
export function addLinks(chips, text, max = LINKS_MAX) {
  const next = [...(chips || [])];
  const bad = [];
  let problem = '';
  for (const token of splitLinks(text)) {
    const { value, problem: why } = cleanLink(token, t);
    if (why) { bad.push(token); problem = problem || why; continue; }
    if (!value || next.includes(value)) continue;
    if (next.length >= max) { problem = problem || linksFull(); continue; } // 상한을 넘는 주소는 넣지 않고 알림
    if ([...next, value].join('\n').length > LINKS_TEXT_MAX) { bad.push(token); problem = problem || textFull(); continue; }
    next.push(value);
  }
  return { chips: next, rest: bad.join(' '), problem };
}

/** 저장된 값(한 줄에 주소 하나)을 카드와 남은 글자로 나눕니다. 예전 값에 틀린 줄이 있으면 글자로 남깁니다. */
export function chipsOf(value, max = LINKS_MAX) {
  const { chips, rest } = addLinks([], String(value ?? '').split(/\r?\n/).join(' '), max);
  return { chips, draft: rest };
}

/** 카드와 쓰던 글자를 위로 올릴 값으로 합칩니다(쓰던 글자는 마지막 줄. 저장할 때 cleanLinks 가 함께 검사). */
export const chipsValue = (chips, draft = '') => [...(chips || []), String(draft || '').trim()].filter(Boolean).join('\n');

/** 빈 입력칸에서 Backspace: 마지막 카드를 글자로 되돌립니다. */
export function popChip(chips) {
  const list = chips || [];
  if (!list.length) return { chips: [], draft: '' };
  return { chips: list.slice(0, -1), draft: list[list.length - 1] };
}

/**
 * 카드를 눌러 다시 고치기: 그 카드를 글자로 풀고, 쓰던 글자가 올바른 주소면 먼저 카드로 만듭니다.
 * 쓰던 글자가 틀린 주소면(잃지 않게) 아무것도 바꾸지 않고 그 까닭을 알립니다.
 */
export function editChip(chips, index, draft = '') {
  const list = chips || [];
  if (index < 0 || index >= list.length) return { chips: list, draft, problem: '' };
  const kept = list.filter((_, i) => i !== index);
  const cur = String(draft || '').trim();
  if (!cur) return { chips: kept, draft: list[index], problem: '' };
  const added = addLinks(kept, cur, LINKS_MAX);
  if (added.rest || added.problem) return { chips: list, draft, problem: added.problem };
  return { chips: added.chips, draft: list[index], problem: '' };
}

/** 입력칸 아래에 보일 글: 쓰던 글자가 틀렸으면 그 까닭(주소 기준), 카드가 다 찼으면 안내. */
export function draftProblem(draft) {
  const tokens = splitLinks(draft);
  for (const token of tokens) { const { problem } = cleanLink(token, t); if (problem) return problem; }
  return '';
}

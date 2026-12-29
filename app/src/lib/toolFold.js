// 입력칸 도구 줄은 칸이 좁아도 늘 한 줄이에요: 자리가 모자라면 덜 쓰는 것부터 + 메뉴로 넣고, 보내기는 늘 오른쪽 끝에 둬요(Slack·Claude 앱과 같은 방식).
// 줄이는 차례: 봇 칩의 추론 강도·모델 글(chipFit.js fitChips) → 가는 세로선 → 예약 전송 → 문장 다듬기 → 사람에게 질문
//   → 칩의 "내 봇 ·"(플랫폼 이름만) → 플랫폼 이름(아이콘만, 이름은 말풍선·읽기 프로그램) → 멘션 → 이모지. 이름은 "내 봇 · …"처럼 자르지 않아요.
//   → 스레드의 "채널에도 보내기"(먼저 글이 "…"로 줄고, 그래도 모자라면 + 메뉴의 체크 항목으로). 켜 둔 동안에는 + 메뉴에 숨기지 않고 입력칸 안 한 줄로 보여요(Composer.jsx).
// 에이전트 입력칸은 칩 글만 줄여도 가장 좁은 칸에 다 들어가서 넣을 단추가 없어요.
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { textMeasure } from './chipFit.js'; // 글 폭 재기는 봇 칩과 한 함수로

export { textMeasure };

export const FOLD_ORDER = ['sep', 'schedule', 'polish', 'ask', 'mine', 'name', 'mention', 'emoji', 'also'];
const CHIP_STEP = { mine: 'short', name: 'icon' }; // 단추가 아니라 봇 칩을 줄이는 차례
const SEP_W = 11; // .tool-sep: 선 1 + 좌우 여백 5 씩
const ALSO_TEXT = 86; // "채널에도 보내기"를 "…"로 줄일 때 남기는 글 폭(무엇을 켜는지 읽히는 만큼: "Also send to…"). 이보다 짧은 글(한국어)은 자르지 않아요

/**
 * 한 줄에 들어가지 않는 단추들. 폭만 보고 정하므로 넓히든 좁히든 같은 폭이면 답이 같아요(경계에서 깜빡이지 않음).
 * room: 줄의 안쪽 폭, gap: 단추 사이 틈, tools: { 이름: 폭 } 넣을 수 있는 것, rest: 늘 보이는 것들의 폭(+·보내기·글자 수, 빈 자리는 0),
 * least: { 이름: 폭 } 넣기 전에 글을 "…"로 줄여 버틸 수 있는 폭(tools 에는 원래 폭),
 * chip: 봇 칩의 폭 { full: 이름까지, short: 플랫폼 이름만(없으면 0), icon: 아이콘만 }(칩이 없으면 null)
 * → + 메뉴로 들어갈 이름들과 칩을 줄이는 차례('mine'·'name')를 FOLD_ORDER 차례로
 */
export function foldTools({ room, gap = 0, tools = {}, least = {}, rest = [], chip = null }) {
  const order = FOLD_ORDER.filter((id) => (CHIP_STEP[id] ? chip?.[CHIP_STEP[id]] > 0 : tools[id] > 0));
  const out = [];
  const need = () => {
    const chipW = chip && (out.includes('name') ? chip.icon : out.includes('mine') ? chip.short : chip.full);
    const w = [...rest, ...(chip ? [chipW] : []), ...order.filter((id) => !CHIP_STEP[id] && !out.includes(id)).map((id) => tools[id])];
    return w.reduce((n, x) => n + x, 0) + gap * Math.max(0, w.length - 1);
  };
  for (const id of order) {
    if (need() - Math.max(0, tools[id] - (least[id] ?? tools[id]) || 0) <= room) break;
    out.push(id);
  }
  return out;
}

let sizing = false; // 크기 알림이 이 줄들을 다시 그리는 중(그 장면의 배치는 이미 끝남)
// 도구 줄과 그 안 단추들의 폭·들고 남을 지켜봐요. 재고 나서 바뀌는 쪽(skip)은 뺍니다.
export function watchRow(row, again, skip) {
  if (typeof ResizeObserver === 'undefined' || typeof MutationObserver === 'undefined') return () => {};
  // 끝난 것은 마이크로태스크로 적어요: 아래 kids 의 알림이 그보다 먼저 와서, 다시 그리며 들고 난 단추를 가려내요.
  const sizes = new ResizeObserver(() => { sizing = true; try { again(); } finally { queueMicrotask(() => { sizing = false; }); } });
  const watched = new Set();
  const sync = () => {
    const now = new Set([row, ...[...row.children].filter((c) => !c.matches(skip))]);
    for (const c of watched) if (!now.has(c)) { sizes.unobserve(c); watched.delete(c); }
    for (const c of now) if (!watched.has(c)) { sizes.observe(c); watched.add(c); }
  };
  sync();
  // 단추가 들고 나면 줄을 다시 지켜봐요: 이 장면의 배치가 끝난 뒤, 그리기 전에 크기 알림이 한 번 와요. 여기서 바로 재면 배치를 한 번 더 하게 돼요.
  // 크기 알림 안에서 들고 난 것은 바로 재요: 같은 장면에는 알림이 다시 오지 않아 한 장면 늦어져요.
  const kids = new MutationObserver(() => {
    sync();
    if (sizing) again();
    else { sizes.unobserve(row); sizes.observe(row); }
  });
  kids.observe(row, { childList: true });
  return () => { sizes.disconnect(); kids.disconnect(); };
}

const px = (v) => parseFloat(v) || 0;
// 그 요소의 글이 잘리지 않을 때의 폭(지금 줄어 있거나 감춰져 있어도 글꼴로 재요)
const textWidth = (el, s = getComputedStyle(el)) => textMeasure(`${s.fontWeight} ${s.fontSize} ${s.fontFamily}`)?.(el.textContent) ?? 0;
// 늘 보이는 것 하나의 폭. 글자 수(.composer-note)는 자리가 끝내 모자라면 줄어들 수 있어 원래 폭으로 세요.
function restWidth(el) {
  if (el.matches('.grow')) return 0;
  if (!el.matches('.composer-note')) return el.getBoundingClientRect().width;
  const s = getComputedStyle(el);
  return Math.ceil(textWidth(el, s) + px(s.paddingLeft) + px(s.paddingRight));
}
// "채널에도 보내기"의 폭 { full: 글까지 모두, least: 글을 줄여서 }. + 메뉴로 넣어 감춰져 있어도(display: none) 정한 크기와 글꼴로 재요.
function alsoWidths(row) {
  const el = row.querySelector('.c-also');
  if (!el) return null;
  const s = getComputedStyle(el), text = Math.ceil(textWidth(el, s));
  const box = px(getComputedStyle(el.querySelector('input')).width) + px(s.columnGap) + px(s.paddingLeft) + px(s.paddingRight);
  return { full: box + text, least: box + Math.min(text, ALSO_TEXT) };
}
// 봇 칩의 세 가지 폭. 모델·추론 강도 글은 남는 자리에만 나오므로 세지 않고, 이름은 지금 감춰져 있어도 글꼴로 원래 폭을 재요.
function chipWidths(row) {
  const chip = row.querySelector('.ai-chip');
  if (!chip) return null;
  const cs = getComputedStyle(chip);
  const gap = px(cs.columnGap);
  const kids = [...chip.children].filter((c) => !c.matches('.ai-chip-name, .ai-chip-model'));
  const icon = kids.reduce((n, c) => n + c.getBoundingClientRect().width, 0) + gap * Math.max(0, kids.length - 1)
    + px(cs.paddingLeft) + px(cs.paddingRight) + px(cs.borderLeftWidth) + px(cs.borderRightWidth);
  const named = (el) => (el ? Math.ceil(icon + gap + textWidth(el)) : 0);
  const full = named(chip.querySelector('.ai-chip-name:not(.short)'));
  return full ? { full, short: named(chip.querySelector('.ai-chip-name.short')), icon: Math.ceil(icon) } : { full: Math.ceil(icon), short: 0, icon: 0 };
}
/** 봇 칩을 줄인 차례에 맞는 줄 클래스(styles.css .composer-row.chip-short·chip-icon) */
export const chipClass = (folded) => (folded.has('name') ? ' chip-icon' : folded.has('mine') ? ' chip-short' : '');
/** + 메뉴에 넣은 단추가 있는지(세로선·칩 줄임은 빼고) */
export const hasFolded = (folded) => [...folded].some((id) => id !== 'sep' && !CHIP_STEP[id]);

const MOVABLE = '.tool-fold, .tool-sep, .c-also, .ai-chip-tip, .grow'; // 넣고 빼는 것과 남는 폭을 나누는 것
/**
 * 도구 줄(rowRef, .composer-row)에서 + 메뉴로 들어갈 단추 이름들(Set). ids: 이 줄에 있는 넣을 수 있는 단추(FOLD_ORDER 의 이름, 단추에는 tool-fold 클래스).
 * lang: 화면 언어. 바뀌면 글 폭이 달라져 다시 재요(칸 폭은 그대로라 지켜보기만으로는 모름).
 * 줄 폭이 바뀐 그 장면을 그리기 전에 맞춰서, 칸을 끌어 좁혀도 단추가 넘치거나 아랫줄로 떨어지는 장면이 없어요.
 */
export function useToolFold(rowRef, ids, lang = '') {
  const [folded, setFolded] = useState('');
  const now = useRef('');
  const key = ids.join(',');
  // put: 새 값을 넣는 방법. flushSync 는 바뀐 것이 없어도 미뤄 둔 효과와 나눠 그리던 글까지 모두 그리므로, 접을 것이 바뀔 때만 불러요(PF-02).
  const measure = useCallback((put = (set) => set()) => {
    const row = rowRef.current;
    if (!row || typeof getComputedStyle !== 'function') return;
    const cs = getComputedStyle(row);
    const room = Math.floor(px(cs.width));
    const rest = [...row.children].filter((c) => c.matches('.grow') || (!c.matches(MOVABLE) && c.getClientRects().length));
    if (!room || !rest.length) return; // 감춰진 칸: 다시 보일 때 재요
    const unit = rest[0].getBoundingClientRect().width; // + 단추: 도구 단추는 모두 같은 크기
    const also = alsoWidths(row);
    const wide = { sep: SEP_W, also: also?.full || 0 };
    const next = foldTools({
      room, gap: px(cs.columnGap), chip: chipWidths(row), least: also ? { also: also.least } : {},
      tools: Object.fromEntries(key.split(',').filter(Boolean).map((id) => [id, wide[id] ?? unit])),
      rest: rest.map(restWidth),
    }).join(',');
    if (next === now.current) return;
    now.current = next;
    put(() => setFolded(next));
  }, [rowRef, key]);
  useLayoutEffect(() => {
    measure();
    return rowRef.current ? watchRow(rowRef.current, () => measure(flushSync), MOVABLE) : undefined;
  }, [measure, rowRef, lang]);
  return useMemo(() => new Set(folded.split(',').filter(Boolean)), [folded]);
}

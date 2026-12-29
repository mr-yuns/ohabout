// 채널 화면에 두는 글 수의 한도(Mac 과 같은 480개, @app/lib/roomCache.js WINDOW). 넘으면 보고 있는 쪽의 반대편을 덜어 내고, 다시 가면 불러와요.
// iPhone 은 손가락이나 관성으로 넘기는 중에 위쪽을 바꾸면 멈추거나 튀어요. 그래서 아래쪽만 바로 덜어 내고, 위쪽은 멈춘 뒤에 덜어 내요(RoomScreen settle).
import { WINDOW, WINDOW_SLACK } from '@app/lib/roomCache.js';
import { topRow } from './topRow.js';
import { shiftBy } from './followGrowth.js';

export { WINDOW };
export const LOAD_MAX = WINDOW + WINDOW_SLACK; // 위쪽을 덜어 내기 전에 아래로 더 불러오는 끝
export const SPARE = 80; // 멈췄을 때 이만큼 넘친 것은 둬요(글이 하나 올 때마다 덜어 내지 않게)
const NEAR = 40; // 보이는 글에서 이만큼은 늘 남겨요

const idOf = (row) => Number(row?.id?.slice(2)) || 0;
/** 화면의 y 에 걸친 글. root(스레드의 원글 번호)는 늘 맨 위 제자리라 읽던 자리의 기준이 되지 못해요: 그 아래 첫 답글로 봐요 */
export function rowAt(el, y, root = 0) {
  const row = topRow(el, y);
  return root && row?.id === `m-${root}` ? el.querySelectorAll('article.msg')[1] || null : row;
}
/** 지금 보이는 첫 글과 끝 글의 번호(보내는 중인 글은 번호가 없어 0) */
export function seenRows(el, root = 0) {
  const { top, bottom } = el.getBoundingClientRect();
  return { first: idOf(rowAt(el, top + 1, root)), last: idOf(rowAt(el, bottom - 1, root)) };
}

/**
 * 한도를 넘은 글을 덜어 낼 자리 { from, to }(남길 구간), 덜어 낼 것이 없으면 null. 보이는 글과 그 둘레는 늘 남겨요
 * (열리지 않은 글처럼 여럿이 한 줄로 보이면 480개가 한 화면보다 적을 수 있어요). only: 'end' 면 아래쪽만.
 */
export function cutWindow(list, { first, last }, { only = '', max = WINDOW } = {}) {
  const over = list.length - max;
  if (over <= 0) return null;
  const from = list.findIndex((m) => m.id >= first);
  const till = last ? list.findIndex((m) => m.id >= last) : -1;
  const above = only === 'end' ? 0 : Math.max(0, (from < 0 ? list.length : from) - NEAR);
  const below = till < 0 ? 0 : Math.max(0, list.length - 1 - till - NEAR);
  if (!above && !below) return null;
  return below >= above ? { from: 0, to: list.length - Math.min(over, below) } : { from: Math.min(over, above), to: list.length };
}

// 글의 아래 끝이 목록 안에서 있는 높이. 넘긴 자리와 상관없어, 바꾸는 사이에 더 넘겨도 맞아요. 앞에 글이 붙으면 첫 글의 이름 줄이 사라질 수 있어 위 끝이 아니라 아래 끝을 봐요
const placeIn = (el, row) => row.getBoundingClientRect().bottom - el.getBoundingClientRect().top + el.scrollTop;
/**
 * 스스로 자리를 지키는 브라우저(overflow-anchor)는 판에 따라 앱이 자리를 재는 순간 먼저 옮기기도 해요(parts.jsx useHoldPlace 와 같은 까닭). 앱이 또 옮기면 두 번이라,
 * 자리를 적은 때부터 맞출 때까지만 꺼 둬요(mobile.css). 늘 끄지는 않아요: 읽는 중에 위의 사진이나 답이 길어지는 것은 그런 브라우저가 지켜요
 */
const still = (el) => el.setAttribute?.('data-still', '');
/** 적어 둔 자리를 다 썼거나 쓰지 않게 됨 */
export const unstill = (el) => el?.removeAttribute?.('data-still');
/** 위쪽을 바꾸기 전에: 보이는 글들과 그 자리(맨 위 글이 사라지면 그다음 글로 맞춰요). 원글(root)만 보이면 원글이 기준이에요 */
export function markPlace(el, root = 0) {
  const { top, bottom } = el.getBoundingClientRect();
  const seen = (row) => row && row.getBoundingClientRect().top < bottom;
  let row = rowAt(el, top + 1, root);
  if (root && !seen(row)) row = topRow(el, top + 1);
  const rows = [];
  if (row) {
    const all = [...el.querySelectorAll('article.msg')];
    for (let i = all.indexOf(row); rows.length < 8 && seen(all[i]); i += 1) if (all[i].id) rows.push([all[i].id, placeIn(el, all[i])]);
  }
  still(el);
  return { rows, height: el.scrollHeight, top: el.scrollTop };
}
/** 글마다 번호가 없는 목록(에이전트·서비스 봇 대화)에 옛 줄을 붙이기 전에: 늘어난 높이로 맞춰요 */
export const markHeight = (el) => { still(el); return { rows: [], height: el.scrollHeight, top: el.scrollTop }; };
/** 바꾼 뒤에: 보던 글이 화면의 같은 자리에 오게 */
export function keepPlace(el, { rows, height, top }) {
  let by = rows.length ? 0 : el.scrollHeight - height; // 보내는 중인 글만 보임, 번호 없는 목록: 끝에서 잰 자리 그대로
  for (const [id, at] of rows) {
    const row = el.querySelector(`[id="${id}"]`);
    if (row) { by = placeIn(el, row) - at; break; }
  }
  if (by) shiftBy(el, by, by < 0 ? top : undefined); // 위쪽을 덜어 내는 것은 멈춘 때라 적어 둔 자리에서
  unstill(el);
}

// 긴 글 목록을 나눠 그리기: 처음에는 화면을 채울 만큼만 그리고(lib/roomItems.js firstFill), 나머지는 장면마다 조금씩 붙여요.
// 붙일 때마다 화면 위쪽 글이 같은 높이에 오게 스크롤을 맞춰요. 실제 대화(Room)와 미리보기 칸(ChatPreview)이 같이 써요.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { fillNext, fillRange, firstFill } from './roomItems.js';
import { placeAt, viewportAnchor } from './threadAnchor.js';

/** 화면을 다 채웠는지(살짝 올려도 빈 곳이 보이지 않게 200px 여유). 아래쪽을 덜 붙였으면 지금 자리 아래로, 아니면 목록 전체로 봐요. */
const filled = (el, cut) => (cut ? el.scrollHeight - el.scrollTop : el.scrollHeight) >= el.clientHeight + 200;

/**
 * @param {object[]} items 그릴 항목 전부
 * @param {{ current: HTMLElement|null }} scroller 스크롤하는 글 목록
 * @param {() => object|null} first 첫 상태(firstFill)
 * @param {number} floor 위로 여기까지만 그림(미리보기 칸). 0 이면 모두
 * @returns {{ fill: object|null, setFill: Function, from: number, to: number, settle: Function, held: Function, toEnd: Function }}
 *   fill: 채우는 중인 상태(다 그렸으면 null).
 *   settle(goal): 방을 열 때 갈 자리(placeAt)로 맞춰요(그리기 전에 한 번). 첫 그림이 화면을 덜 채우면 바로 더 붙여요.
 *     덜 그린 끝에서 스크롤이 잘리면 그 자리에 닿지 못하므로, 다 붙일 때까지 붙일 때마다 같은 자리로 다시 맞춰요. 그사이 사람이 스크롤하면 놓아요.
 *   held(): 그 자리로 맞추는 중인지. 이동안의 스크롤 자리는 아직 정해진 것이 아니라 보던 자리로 적지 않아요.
 *   toEnd(): 채우는 중에 맨 아래로 가야 할 때(맨 아래로 단추, 내가 보낸 글). 끝쪽부터 다시 그려 바로 맨 아래로 가요.
 */
export function useItemFill(items, scroller, first, floor = 0) {
  const [fill, setFill] = useState(first);
  const goal = useRef(null); // 붙이는 동안 지킬 자리: 방을 열 때 갈 자리(settle)나, 그 뒤 사람이 옮긴 자리의 화면 위쪽 글
  const aimed = useRef(false); // goal 이 방을 열 때 갈 자리인지
  const placed = useRef(0); // goal 로 맞춘 직후의 scrollTop(그 뒤 달라졌으면 다른 곳으로 옮긴 것)
  const opening = useRef(false); // 첫 그림이 화면을 아직 다 채우지 못함
  const now = useRef(null);
  now.current = { items, floor, fill };
  const place = () => {
    const el = scroller.current;
    if (el && placeAt(el, goal.current)) placed.current = el.scrollTop;
    else goal.current = null;
  };
  const still = () => goal.current != null && scroller.current?.scrollTop === placed.current;
  const held = () => aimed.current && still();
  // 다음 묶음을 붙여요. 그사이 자리를 옮겼으면 지금 화면 위쪽 글을 지킬 자리로 삼아요.
  // 안 옮겼으면 적어 둔 자리를 그대로 써요: 장면마다 다시 재면 화면 배율에 맞춰 떨어지는 만큼(1px 안쪽)이 쌓여 밀려요.
  const more = () => {
    const el = scroller.current, was = now.current.fill;
    if (el && !still()) { goal.current = viewportAnchor(el); placed.current = el.scrollTop; aimed.current = false; }
    setFill((cur) => (cur !== was ? cur : fillNext(now.current.items, cur, { floor: now.current.floor })));
  };
  // 자리를 맞춘 뒤(그리기 전): 화면을 덜 채웠으면 이어서 붙이고, 다 붙였으면 자리 지키기를 끝내요
  const next = () => {
    const el = scroller.current, f = now.current.fill;
    if (!f) goal.current = null;
    if (!opening.current) return;
    if (!el?.clientHeight || !f || filled(el, fillRange(now.current.items, f)[1] < now.current.items.length)) opening.current = false;
    else more(); // 레이아웃 효과 안이라 그리기 전에 이어서 그려져요
  };
  const settle = (to) => {
    goal.current = to;
    aimed.current = opening.current = true;
    place();
    next();
  };
  const toEnd = () => {
    goal.current = 'bottom';
    aimed.current = opening.current = true;
    setFill(firstFill(now.current.items, { end: true }));
  };
  useEffect(() => {
    if (!fill) return undefined;
    const raf = requestAnimationFrame(more);
    return () => cancelAnimationFrame(raf);
  }, [fill]); // eslint-disable-line react-hooks/exhaustive-deps
  const mounted = useRef(false);
  useLayoutEffect(() => {
    if (!mounted.current) { mounted.current = true; return; } // 처음 그린 것: 스크롤 자리를 정하는 쪽이 settle 을 불러요
    place();
    next();
  }, [fill]); // eslint-disable-line react-hooks/exhaustive-deps
  const [from, to] = fill ? fillRange(items, fill) : [floor, items.length];
  return { fill, setFill, from: Math.max(from, floor), to, settle, held, toEnd };
}

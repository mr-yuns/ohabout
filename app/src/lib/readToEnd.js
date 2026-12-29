import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { usePressGate } from './pressGuard.js';
import { scrollBehavior } from './scrollBehavior.js';

// 승인할 내용을 끝까지 봤는지(Mac 승인 칸·가운데 창·봇 확인 창이 함께 씀). 가려진 내용이 있으면 승인 단추 자리에 [끝까지 보기]가 오고,
// 모두 펼친 채 끝까지 닿아야 승인이 켜져요. 폰은 시트가 굴러가는 칸이 달라 따로 재요(mobile/src/ui/Approvals.jsx).

const LINE_PX = 20;
const OPENED = '.pm-code.open, .pm-fields.open, .part-plain.open'; // 펼친 칸(AskBody 의 접기 상자·값 줄, 봇 확인 카드의 접기 머리)
const ROOM_PX = 8;

/** 이미 내려 둔 채 위쪽 칸이 펼쳐지면 그 줄들은 지나친 적이 없는데 끝에 닿은 것이 돼요: 새로 펼친 첫 칸의 머리로 되돌려요(어느 칸인지 모르면 맨 위로). 더 위에 있으면 그대로 */
function backToOpened(el, before, now) {
  const first = [...now].find((x) => !before.has(x));
  const head = first?.closest('.pm-file') || first;
  const top = head ? Math.max(0, el.scrollTop + head.getBoundingClientRect().top - el.getBoundingClientRect().top - ROOM_PX) : 0;
  if (top < el.scrollTop) el.scrollTop = top;
}

/** 화면에 그려지는 내용. 같은 번호로 다시 온 요청의 글이 달라졌는지 견줘요 */
export const toldOf = (a) => (a ? JSON.stringify([a.tool, a.target, a.detail, a.parts, a.diff, a.files, a.summary, a.why, a.agentReason, a.reason, a.server, a.cwd, a.context, a.outside, a.truncated]) : '');

/** 글이 놓인 모양: 칸의 폭과, 내용의 처음(from)에서 끝(to)까지의 높이. 처음이 카드의 머리 줄이면 그 아래부터예요: 머리 줄의 안내가 사라져 낮아진 것은 글이 다시 접힌 것이 아니에요 */
export const layoutOf = (box, from, to) => ({ wide: box.clientWidth, tall: to.getBoundingClientRect().top - from.getBoundingClientRect()[from.matches?.('.ai-approval-head') ? 'bottom' : 'top'] });
/** 폭·글자 크기가 바뀌어 글이 다시 접혔는지. 창이나 키보드로 높이만 바뀐 것은 아니에요. 접고 편 뒤(tall 이 비어 있음)에는 폭만 견줘요 */
export const reflowed = (was, now) => !!was && (was.tall === null ? was.wide !== now.wide : Math.abs(was.tall - now.tall) > 1);

/** 끝까지 봤는지(순수 함수). folded: 지금 접힌 칸이 있음, cut: 칸이 줄어 글이 잘림, below: 아래에 남은 줄 수, reached: 모두 펼친 채 직접 끝까지 내린 적이 있음 */
export const readSeen = ({ folded, cut, below, reached }) => !cut && (reached || (!folded && below === 0));

/**
 * → { view(AskView 값), box·end(굴러가는 칸과 내용 끝에 붙일 ref), below, unread, review, openToEnd, page }
 *  · review: 주 단추가 [끝까지 보기]인지. 펼친 뒤 다시 접으면 또 [끝까지 보기]예요(한 번 펼친 것만으로 본 것으로 치지 않음).
 *  · open: 이미 [끝까지 보기]를 눌러 연 창(봇 확인 줄). 처음부터 모두 펼쳐요. 아래에 남은 내용이 있으면 끝까지 내려야 승인이 켜지는 것은 같아요
 *  · req: 그리는 요청. 폭·글자 크기가 바뀌어 글이 다시 접히면 끝까지 내리지 않은 카드는 맨 위부터(지나친 줄이 생기지 않게), 같은 번호의 글이 바뀌면 본 것도 다시 세요
 *  · hidden: AskBody 밖에서 접어 둔 내용이 있는지(봇 확인 카드의 접기 머리)
 *  · 막 뜬 카드·막 펼친 카드에서 이어 누른 것은 감싼 PressGuard(pressGuard.js)가 버려요.
 */
export function useReview({ req = null, skip = false, hidden = false, open = false } = {}) {
  const box = useRef(null);
  const end = useRef(null);
  const reached = useRef(false);
  const gate = usePressGate();
  const [state, setState] = useState({ seen: false, below: 0 });
  const [folds, setFolds] = useState(0);
  const [openAll, setOpenAll] = useState(open ? 1 : 0);
  const view = useMemo(() => ({ openAll, onHide: (d) => setFolds((n) => n + d) }), [openAll]);
  const folded = folds > 0 || hidden;
  const shut = folds + (hidden ? 1 : 0);
  const was = useRef({ shut: 0, opened: new Set() });
  const layout = useRef(null);
  const told = useMemo(() => toldOf(req), [req]);
  const read = useRef(told);
  useLayoutEffect(() => {
    if (read.current === told) return;
    read.current = told;
    reached.current = false;
    layout.current = null;
    if (box.current) box.current.scrollTop = 0;
    gate?.hold(); // 앞의 글을 보고 누르던 것
  }, [told]);
  useLayoutEffect(() => { // 아래의 재는 일보다 먼저
    const el = box.current;
    if (!el) return;
    const now = new Set(el.querySelectorAll(OPENED));
    const before = was.current;
    const less = shut < before.shut;
    was.current = { shut, opened: less ? now : new Set([...before.opened].filter((x) => now.has(x))) };
    if (layout.current) layout.current.tall = null; // 접고 펴서 달라진 높이는 다시 접힌 것이 아니에요
    if (less && !reached.current) backToOpened(el, before.opened, now);
  }, [shut]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !end.current) return undefined;
    const measure = (e) => {
      const now = end.current && layoutOf(el, el.children[0], end.current);
      if (now && !reached.current && el.scrollTop > 0 && reflowed(layout.current, now)) el.scrollTop = 0;
      layout.current = now;
      // 단추 줄이 굴러가는 칸 안에 붙어 있으면(.ai-approval-foot) 그 줄이 덮는 만큼은 못 본 것이에요
      const foot = el.querySelector(':scope > .ai-approval-foot');
      const left = end.current ? end.current.getBoundingClientRect().top - (foot || el).getBoundingClientRect()[foot ? 'top' : 'bottom'] : 0;
      const below = left > 4 ? Math.max(1, Math.ceil(left / LINE_PX)) : 0;
      const cut = [...el.querySelectorAll('.pm-box, .pm-code.open, .pm-fields.open dd, .code-block, .approval-target, .ai-plan-body')].some((x) => x.scrollHeight > x.clientHeight + 4);
      if (cut) reached.current = false;
      else if (e?.type === 'scroll' && !folded && !below) reached.current = true;
      const seen = readSeen({ folded, cut, below, reached: reached.current });
      setState((cur) => (cur.seen === seen && cur.below === below ? cur : { seen, below }));
    };
    measure();
    el.addEventListener('scroll', measure, { passive: true });
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    ro?.observe(el);
    for (const c of el.children) ro?.observe(c);
    return () => { el.removeEventListener('scroll', measure); ro?.disconnect(); };
  }, [folded, told]);
  const page = useCallback(() => box.current?.scrollBy({ top: Math.max(80, box.current.clientHeight - 40), behavior: scrollBehavior() }), []);
  const unread = !skip && !state.seen;
  const openToEnd = () => {
    gate?.hold(); // 같은 자리의 단추가 [이번만 승인]으로 바뀌어요
    setOpenAll((n) => n + 1);
    box.current?.focus({ preventScroll: true });
    if (!folded) page();
  };
  return { view, box, end, below: state.below, unread, review: unread && (folded || !openAll), openToEnd, page };
}

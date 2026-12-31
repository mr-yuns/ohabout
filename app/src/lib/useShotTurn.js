// 크게 본 채 앞뒤 사진·동영상으로 넘기기(두 앱 공용): 지금 것과 앞뒤, 끝이 가까우면 아직 받지 않은 글을 이어 부르기.
// 그리는 일은 폰 ShotViewer.jsx, Mac FilePreview.jsx 가 해요. 글을 받아 두는 곳은 shotPages.js 예요.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { around, aroundPic } from './shots.js';
import { useStableCallback } from './useStableCallback.js';

const NEAR = 2; // 끝까지 이만큼 남으면 미리 한 쪽을 불러요
export const NO_ENDS = { prev: null, next: null }; // 더 받을 것이 없는 목록
const PAGES_MAX = 5; // 끝에서 더 넘기려 할 때(go·more) 사진이 나올 때까지 이어 불러 볼 쪽 수

/**
 * start·list 의 줄: { key, m, f }(shots.js shotsOf) 또는 글이 없는 그림 { key, f }(agentPics.js, 붙여 둔 첨부). ends: 그쪽 글을 한 쪽 더 받는 함수 { prev, next }(더 없으면 null, 받았으면 true 를 돌려줌).
 * newest: 새것부터 늘어놓은 목록(모아보기) · whole: 목록이 전부인지(아직 모으는 중이면 false) · seen: 지금 보는 글 번호를 적어 둘 ref
 * 한 번에 한쪽, 한 쪽(page)만 받아요. 열거나 넘긴 것만으로는 한 쪽까지, 끝에서 더 넘기려 하면 사진이 나올 때까지 다섯 쪽까지예요.
 * lost(줄): 목록에 없는 그 줄의 글이 지워졌거나 볼 수 없게 됐는지(밀려난 것이면 false). 그러면 바로 넘기던 쪽 옆 장으로, 옆 장이 없으면 onEmpty() · onFail(오류): 끝에서 사람이 넘기려 했는데 받지 못함
 * → { now, prev, next, can: { prev, next }: 그쪽으로 넘길 수 있거나 더 있을 수 있음, seeking: 찾는 중인 쪽(1|-1|0), nth: '3 / 12'(전체 수를 모르면 ''), go(1|-1), more(1|-1), swept: 볼 수 없게 된 것을 치우고 옮긴 횟수 }
 */
export function useShotTurn({ start, list, ends, newest = false, whole = true, seen = null, lost = null, onEmpty = null, onFail = null }) {
  const [item, setItem] = useState(start);
  const [round, setRound] = useState(0);
  const [seeking, setSeeking] = useState(0);
  const [swept, setSwept] = useState(0);
  const was = useRef(null);
  const { at, prev, next } = item.m ? around(list, item.key, newest) : aroundPic(list, item, was.current);
  if (at >= 0) was.current = { prev, next };
  if (seen) seen.current = item.m.id;
  const busy = useRef(false);
  const auto = useRef(''); // 미리 한 쪽을 부른 장
  const heading = useRef(-1); // 넘기던 쪽(처음에는 앞쪽)
  const want = useRef(null); // 끝에서 더 넘기려 함 { dir, left: 더 불러 볼 쪽 수, go: 나오면 넘기기 }
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const endOf = (dir) => (dir < 0 ? ends.prev : ends.next);

  const load = async (dir) => {
    busy.current = true;
    let failed = null;
    const ok = await Promise.resolve(endOf(dir)()).catch((e) => { failed = e; return false; });
    busy.current = false;
    if (!alive.current) return;
    if (!ok && want.current) { want.current.left = 0; if (failed) onFail?.(failed); } // 미리 받던 것이면 조용히
    setRound((n) => n + 1);
  };
  const rest = () => { want.current = null; setSeeking(0); };
  const show = (to) => { rest(); setItem(to); };
  const seek = (dir, onward) => {
    if (!endOf(dir)) return;
    want.current = { dir, left: PAGES_MAX, go: onward };
    auto.current = item.key;
    setSeeking(dir);
    setRound((n) => n + 1);
  };
  const more = useStableCallback((dir) => { heading.current = dir; if (want.current?.dir !== dir) seek(dir, false); });
  const go = useStableCallback((dir) => {
    heading.current = dir;
    const to = dir < 0 ? prev : next;
    if (to) show(to); else if (want.current?.dir !== dir || !want.current.go) seek(dir, true);
  });

  // 차단하거나 지운 글의 것은 보이던 것도 남기지 않아요(그리기 전에 옮겨 한 번도 더 비치지 않게)
  const out = at < 0 && !!lost?.(item);
  useLayoutEffect(() => {
    if (!out) return;
    const to = heading.current < 0 ? prev || next : next || prev;
    if (!to) { onEmpty?.(); return; }
    setSwept((n) => n + 1);
    show(to);
  }, [out, item.key]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (busy.current) return; // 받고 나면 다시 와요
    const w = want.current;
    if (w) {
      const to = w.dir < 0 ? prev : next;
      if (to) { if (w.go) show(to); else rest(); return; }
      if (endOf(w.dir) && w.left > 0) { w.left -= 1; void load(w.dir); return; }
      rest();
    }
    if (auto.current === item.key) return;
    const short = (dir) => (dir < 0 ? (at < 0 ? !prev : at < NEAR) : (at < 0 ? !next : at >= list.length - NEAR));
    const dir = [heading.current, -heading.current].find((d) => short(d) && endOf(d));
    if (!dir) return;
    auto.current = item.key;
    void load(dir);
  }, [item.key, list, round, !!ends.prev, !!ends.next]); // eslint-disable-line react-hooks/exhaustive-deps

  const nth = whole && !ends.prev && !ends.next && at >= 0 && list.length > 1 ? `${at + 1} / ${list.length}` : '';
  return { now: list[at]?.key === item.key ? list[at] : item, prev, next, can: { prev: !!(prev || ends.prev), next: !!(next || ends.next) }, seeking, nth, go, more, swept };
}

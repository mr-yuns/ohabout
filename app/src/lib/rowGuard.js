// 처리하면 줄이 사라지거나 단추가 바뀌는 목록에서 "이어서 누름"이 다음 줄에 닿지 않게 해요(시험: test/rowGuard.test.mjs, 폰도 같은 파일을 써요).
// 단추 하나의 처리 중 표시(busy.js)는 같은 단추의 되풀이만 막아요. 줄이 사라지면 다음 사람의 단추가 바로 그 자리로 올라와, 두 번째 누름이 그 사람을 승인했어요(PA7-38).
// 서버 답이 늦으면 누른 때부터 센 시간으로는 막지 못하니, 목록이 실제로 바뀌어 그려진 때부터 잠깐 누름을 받지 않아요.
// - 막는 것은 손가락·마우스로 누른 것만이에요. 자판·화면 읽기 프로그램으로 누른 것(detail 0)은 자리가 아니라 초점을 따라가서 그대로 받아요.
// - 같은 자리를 이어서 누르는 동안은 그때부터 1초씩 더 막아요(답이 늦은 채 0.7초마다 세 번 눌러도 다음 줄에 닿지 않게). 목록이 바뀐 때부터 2초까지만이라, 차례로 승인하는 사람이 계속 막히지 않아요. 다른 자리를 누른 것은 늘리지 않아요.
// - 목록 안에서 띄운 확인 창은 화면에서는 목록 밖이라 막지 않아요.
import { useLayoutEffect, useRef } from 'react';

export const ROW_GUARD_MS = 700; // 목록이 바뀐 뒤 누름을 받지 않는 시간
export const ROW_GUARD_AGAIN_MS = 1000; // 막는 동안 같은 자리를 또 눌렀을 때 그때부터 막는 시간
export const ROW_GUARD_MAX_MS = 2000; // 이어서 눌러도 목록이 마지막으로 바뀐 때부터 이만큼까지만 막음
const SAME_PX = 8; // 이만큼 안이면 같은 자리를 이어서 누른 것

/** 목록 하나의 막기 상태(화면과 떼어 시험) */
export function rowGuard({ now = () => performance.now() } = {}) {
  let changedAt = -Infinity; // 목록이 마지막으로 바뀐 때
  let until = -Infinity;
  let last = null; // 바로 앞에 누른 자리
  return {
    changed() { changedAt = now(); until = changedAt + ROW_GUARD_MS; },
    /** 막았으면 true */
    click(e) {
      if (!e.detail || !e.currentTarget.contains(e.target)) return false;
      const same = !!last && Math.abs(last.x - e.clientX) <= SAME_PX && Math.abs(last.y - e.clientY) <= SAME_PX;
      last = { x: e.clientX, y: e.clientY };
      if (now() >= until) return false;
      if (same) until = Math.min(now() + ROW_GUARD_AGAIN_MS, changedAt + ROW_GUARD_MAX_MS);
      e.preventDefault();
      e.stopPropagation();
      return true;
    },
  };
}

/**
 * rows: 줄의 차례와 줄 단추를 바꾸는 값을 이은 글(예: "3:pending 7:active"). 아직 못 읽었으면 null(처음 나타난 목록은 막지 않아요).
 * 돌려주는 값을 목록을 감싼 요소에 펼쳐요: <ul {...useRowGuard(items && items.map((x) => x.id).join(' '))}>
 */
export function useRowGuard(rows) {
  const guard = useRef(null);
  if (!guard.current) {
    const g = rowGuard();
    guard.current = { changed: g.changed, props: { onClickCapture: g.click } };
  }
  const last = useRef(rows);
  useLayoutEffect(() => {
    const before = last.current;
    last.current = rows;
    if (before != null && rows != null && before !== rows) guard.current.changed();
  }, [rows]);
  return guard.current.props;
}

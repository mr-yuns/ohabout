// 연결 상태 띠를 언제·어떤 단계로 보일지 정해요(Mac·폰 공용 규칙, 시험: test/connNotice.test.mjs).
// 앱을 바꿨다 돌아오거나 네트워크가 잠깐 끊겨 곧바로 다시 붙는 것은 보이지 않고, 앞에 나와 있는 동안 GRACE_MS 넘게 붙지 못했을 때만
// 회색 띠 "다시 연결하는 중"을 보여요. 그 뒤로도 LONG_MS 더 붙지 못하면 long 이 되어 주황 띠(까닭 + [지금 다시 연결])로 바뀌어요.
// 한 번 보인 띠는 MIN_SHOW_MS 동안 남겨 깜빡이지 않게 하고, 앱이 뒤로 가면 바로 내려요(돌아오면 처음부터 다시 세요).
// 폰의 mobile/src/ui/connNotice.js 와 같은 값·같은 동작이에요(폰도 이 파일을 @app/lib/connNotice.js 로 가져다 쓸 수 있게 브라우저 전용 API 를 쓰지 않아요).
import { useEffect, useRef, useState } from 'react';

export const GRACE_MS = 4500;
export const MIN_SHOW_MS = 1200;
// 띠를 보인 뒤에도 이만큼 더 붙지 못하면 끊긴 것을 분명히 알립니다.
export const LONG_MS = 15000;

const troubled = (status) => status === 'waiting' || status === 'connecting';

/**
 * 연결 알림의 상태 기계(시간은 넘겨받아 시험에서 바꿀 수 있음).
 * @param {{ onChange: (s: { shown: boolean, long: boolean }) => void, grace?: number, minShow?: number, long?: number,
 *   now?: () => number, setTimer?: typeof setTimeout, clearTimer?: typeof clearTimeout }} o
 */
export function connNotice({ onChange, grace = GRACE_MS, minShow = MIN_SHOW_MS, long = LONG_MS, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout }) {
  let status = 'idle';
  let foreground = true;
  let since = 0; // 붙지 못한 상태가 (앞에 나온 뒤로) 시작된 때
  let shownAt = 0;
  let out = { shown: false, long: false };
  let timer = null;
  const emit = (next) => {
    if (next.shown === out.shown && next.long === out.long) return;
    out = next;
    onChange(out);
  };
  const stop = () => { if (timer) clearTimer(timer); timer = null; };
  const later = (ms) => { stop(); timer = setTimer(() => { timer = null; step(); }, Math.max(0, ms)); };
  function step() {
    const t = now();
    if (!foreground) { stop(); emit({ shown: false, long: false }); return; }
    if (troubled(status)) {
      const waited = t - since;
      if (waited < grace) { later(grace - waited); return; }
      if (!out.shown) shownAt = t;
      const isLong = waited >= grace + long;
      emit({ shown: true, long: isLong });
      if (!isLong) later(grace + long - waited);
      else stop();
      return;
    }
    if (out.shown) {
      const left = minShow - (t - shownAt);
      if (left > 0) { later(left); return; }
    }
    stop();
    emit({ shown: false, long: false });
  }
  return {
    get state() { return out; },
    /** 연결 상태가 바뀜(idle · connecting · connected · waiting). */
    status(next) {
      const was = troubled(status);
      status = next;
      if (troubled(next) && !was) since = now();
      step();
    },
    /** 앱이 앞에 나옴(true)·뒤로 감(false). 앞에 나오면 기다리는 시간을 처음부터 다시 셉니다. */
    foreground(on) {
      if (on === foreground) return;
      foreground = on;
      if (on) since = now();
      step();
    },
    dispose: stop,
  };
}

/** 화면용: 연결 상태와 앱이 앞에 있는지로 띠를 보일지 돌려줍니다. */
export function useConnNotice(status, foreground) {
  const [state, setState] = useState({ shown: false, long: false });
  const machine = useRef(null);
  if (!machine.current) machine.current = connNotice({ onChange: setState });
  useEffect(() => () => machine.current.dispose(), []);
  useEffect(() => { machine.current.foreground(foreground); }, [foreground]);
  useEffect(() => { machine.current.status(status); }, [status]);
  return state;
}

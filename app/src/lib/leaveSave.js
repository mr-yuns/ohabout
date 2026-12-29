import { useEffect, useLayoutEffect, useRef } from 'react';

const typing = new Set(); // 지금 떠 있는 것들: 메뉴 안의 글(useLeaveTyped) …
const saving = new Set(); // … 그다음 저장(useLeaveSave)

function useLeaving(all, useMounted, save) {
  const last = useRef(save);
  const asked = useRef(null);
  const left = useRef(false);
  last.current = save;
  useMounted(() => {
    left.current = false;
    const ask = async () => { asked.current = last.current; return last.current(true); };
    all.add(ask);
    // 끄기 전에 보낸 뒤 다시 그려지지 않은 채 사라지면 그 값 그대로라 또 보내지 않아요
    return () => { all.delete(ask); left.current = true; if (asked.current !== last.current) last.current(); };
  }, []);
  return left;
}

/**
 * 칸을 떠날 때(onBlur) 저장하는 입력칸이 글을 적던 채로 사라질 때(Esc·단축키·알림으로 창이 닫히거나 다른 화면으로 감)도 떠난 것과 같이 저장해요.
 * 화면에서 사라지는 칸에는 onBlur 가 오지 않아, [×]·바깥 누르기로 닫을 때만 저장되고 Esc 로 닫으면 적던 글이 말없이 사라졌어요.
 * save: 저장할 것이 있을 때만 저장하고 그 약속을 돌려주는 함수(이미 저장했으면 아무 일도 하지 않아야 해요). Esc 가 "취소"인 칸은 그 칸이 먼저 적던 것을 버려요.
 *   앱을 끄거나 창을 닫기 전에도 불러요(saveAllLeft). 그때는 true 를 넘겨요: 곧 꺼지니 사람에게 물어야 하는 값은 보내지 않아요.
 *   저장하지 못했으면 false 를 돌려줘요(던져도 같음): 창 닫기가 그 창을 닫지 않고 까닭을 보여요.
 * → left: 화면이 사라졌는지({ current }). 그 뒤에 실패하면 칸에 보일 수 없으니 알림으로 말해요(worthTelling 이 그렇다고 할 때만).
 */
export const useLeaveSave = (save) => useLeaving(saving, useEffect, save);

/** 메뉴 안에 적던 글처럼, 저장하기 전에 칸에서 읽어 넣어야 하는 것. 칸의 글(조합 중인 글자까지)을 읽을 수 있게 칸이 떨어지기 전에 불러요. */
export const useLeaveTyped = (put) => useLeaving(typing, useLayoutEffect, put);

/** 앱을 끄거나 창을 닫기 전에: 떠 있는 칸에 적던 것을 모두 보내고 끝날 때까지 기다려요. 실패해도 끝나요(까닭은 그 칸에 보여요). 칸은 그대로 남아 있어요. → 저장하지 못한 칸 수 */
export async function saveAllLeft() {
  await Promise.allSettled([...typing].map((ask) => ask()));
  const done = await Promise.allSettled([...saving].map((ask) => ask()));
  return done.filter((x) => x.status === 'rejected' || x.value === false).length;
}

/** 저장하지 못한 것을 말할지. 내보내졌거나 없어져서(403·404) 화면이 사라진 것이면 그 알림이 이미 나와 있어, 저장하지 못했다는 말로 덮지 않아요. */
export const worthTelling = (left, e) => !(left.current && [403, 404].includes(e?.status));

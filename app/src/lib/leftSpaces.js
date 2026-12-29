// 내가 나가거나 지운 워크스페이스. 보던 채널이 닫히거나 옮겨져도 "구성원이 아니어서"처럼 까닭을 알리지 않아요.
// 별도 창도 알게 localStorage 의 사건으로만 알리고(적은 것은 바로 지움), 되살아났거나 다시 들어온 워크스페이스는 빼요.
const KEY = 'leftSpace:';

/** who(): 이 창의 서버와 계정. 다른 계정의 창에는 닿지 않게 견줘요. */
export function leftSpaceNotes(who, storage = globalThis.localStorage) {
  const left = new Map(); // 워크스페이스 번호 → 목록에서 빠진 것을 봤는지
  const put = (id, on) => { if (on) left.set(id, false); else left.delete(id); };
  return {
    has: (id) => left.has(id),
    set(id, on) {
      put(id, on);
      try { storage.setItem(KEY + who(), JSON.stringify({ id, on })); storage.removeItem(KEY + who()); } catch { /* 적지 못하면 이 창에서만 */ }
    },
    /** 다른 창이 알린 것(storage 사건) */
    hear(e) {
      if (e.key !== KEY + who() || !e.newValue) return;
      try { const { id, on } = JSON.parse(e.newValue); put(id, on); } catch { /* 읽을 수 없는 값 */ }
    },
    /** 새로 받은 목록: 빠졌던 워크스페이스가 다시 있으면(끊긴 사이 되살아남) 표시를 빼요 */
    seen(spaces) {
      for (const [id, gone] of left) {
        const here = spaces.some((s) => s.id === id);
        if (!here) left.set(id, true); else if (gone) left.delete(id);
      }
    },
    clear: () => left.clear(),
  };
}

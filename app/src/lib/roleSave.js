// 채널에서 내 역할 저장(Mac 채널 정보의 내 역할 줄 · 폰 내 역할 시트가 같이 써요). 고르면 바로, 직접 적은 것은 칸을 떠나거나 Enter 를 누를 때 저장해요.
// - 저장하는 동안 다른 역할을 누르면 끝난 뒤 이어서 저장해요(마지막에 누른 것이 남아요). 누르기를 막아 두면 빠르게 고친 것이 사라져요.
// - 실패하면 저장된 역할로 돌아가요. 고른 표시만 남아 있으면 저장된 줄 알아요(QA MA4c-08).
// - 직접 입력을 비운 채 떠나면 저장하지 않아요. 눌러 보기만 했는데 있던 역할이 지워지지 않게(QA PA4-03).
import { useEffect, useRef, useState } from 'react';

export function useRoleSave(now, send, { onFail = () => {}, onSaved = () => {}, locked = false } = {}) {
  const [role, setRole] = useState(now || ''); // 보일 역할(누른 즉시 바뀜)
  const [typing, setTyping] = useState(null); // 직접 적는 글(적는 중이 아니면 null)
  const [busy, setBusy] = useState(false);
  const saved = useRef(now || '');
  const want = useRef(now || '');
  const running = useRef(null); // 하고 있는 저장
  const fns = useRef({});
  fns.current = { send, onFail, onSaved };
  // 다른 기기에서 역할이 바뀌면 따라가요(저장하는 중이면 그 저장이 이겨요).
  useEffect(() => { if (running.current) return; saved.current = now || ''; want.current = now || ''; setRole(now || ''); }, [now]);
  const save = async (value) => {
    const next = String(value ?? '').trim();
    if (locked) return false;
    want.current = next;
    setRole(next);
    if (running.current) return running.current; // 지금 저장이 끝나면 이어서 저장해요
    if (next === saved.current) { setTyping(null); return true; }
    setBusy(true);
    running.current = sendAll().finally(() => { running.current = null; setBusy(false); });
    return running.current;
  };
  const sendAll = async () => {
    try {
      while (want.current !== saved.current) {
        const going = want.current;
        await fns.current.send(going);
        saved.current = going;
      }
      setTyping(null);
      fns.current.onSaved();
      return true;
    } catch (e) {
      want.current = saved.current;
      setRole(saved.current); // 직접 적던 글은 칸에 그대로 남아 다시 저장할 수 있어요
      fns.current.onFail(e);
      return false;
    }
  };
  return {
    role, typing, busy,
    pick: (value) => { setTyping(null); return save(value); },
    startTyping: () => setTyping(''),
    type: setTyping,
    stopTyping: () => setTyping(null),
    /** 칸을 떠남: 적은 것이 있으면 저장(하고 있는 저장이 있으면 그것까지), 없으면 있던 역할 그대로 */
    leave: () => { if (typing === null) return undefined; if (!typing.trim()) { setTyping(null); return undefined; } return save(typing); },
  };
}

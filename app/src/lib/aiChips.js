// 입력칸 칩(모델·추론 강도·승인 방식)이 지금 보이는 값을 작업 정보 칸도 봐요. 정보 칸에서 누르면 그 칩의 메뉴를 열어요(고르는 곳은 하나).
// AiMeter(AiChat.jsx)가 shareChips 로 알리고 useChipMenu 로 부름을 받아요. key 는 그 작업(scope.key).
import { useEffect, useState } from 'react';

const now = new Map(); // key → { model, effort, mode, danger }
const bus = new EventTarget();
const send = (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail }));

export function shareChips(key, value) {
  if (!key) return;
  if (JSON.stringify(now.get(key) || null) === JSON.stringify(value || null)) return;
  if (value) now.set(key, value); else now.delete(key);
  send('chips', key);
}
export function useSharedChips(key) {
  const [v, setV] = useState(() => now.get(key) || null);
  useEffect(() => {
    setV(now.get(key) || null);
    const on = (e) => { if (e.detail === key) setV(now.get(key) || null); };
    bus.addEventListener('chips', on);
    return () => bus.removeEventListener('chips', on);
  }, [key]);
  return v;
}
/** what: 'model' | 'mode' */
export const openChipMenu = (key, what) => send('open', { key, what });
export function useChipMenu(key, open) {
  useEffect(() => {
    const on = (e) => { if (key && e.detail.key === key) open(e.detail.what); };
    bus.addEventListener('open', on);
    return () => bus.removeEventListener('open', on);
  }); // open 은 늘 지금 그린 것의 함수
}

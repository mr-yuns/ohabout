import React, { useEffect, useRef, useState } from 'react';

// 직접 고른 색이 없을 때 고르기를 여는 색. 기본색(DEFAULT_CUSTOM_ACCENT #8a5a2b)과 눈으로는 같지만 한 끗 달라서, 기본색을 고른 것과 고르지 않고 닫은 것이 갈려요.
const UNPICKED = '#8a5a2c';

/**
 * [직접 선택] 견본에 투명하게 겹치는 색 칸(Mac·폰 함께). 한 번 누르면 운영체제의 색 고르기가 바로 열려요.
 * value: 전에 직접 고른 색, picked: 그런 색이 있는지. 있으면 누를 때 그 색을 바로 쓰고(onPick), 없으면 고를 때까지 앱 색이 그대로예요.
 * onPreview: 끄는 동안(input 이벤트가 계속 옴) · onPick: 확정 · onCancel: 고르지 않고 닫음(미리보기를 거둬요).
 * 확정은 네이티브 change 이벤트예요(React 의 onChange 는 끄는 내내 불림). 끌던 색은 여기서 기억해요: 부르는 쪽이 value 를 그대로 두면 React 가 칸의 값을 되돌려 확정 때 옛 색이 읽혔어요.
 */
export function ColorWell({ value, picked, onPreview, onPick, onCancel, onTap, ...rest }) {
  const ref = useRef(null);
  const last = useRef('');
  const [drag, setDrag] = useState('');
  const move = (hex) => { last.current = hex; setDrag(hex); };
  const none = (hex) => !picked && hex === UNPICKED;
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const done = () => { const hex = last.current || el.value.toLowerCase(); move(''); if (none(hex)) onCancel(); else onPick(hex); };
    el.addEventListener('change', done);
    return () => el.removeEventListener('change', done);
  });
  return <input {...rest} ref={ref} className="color-well" type="color" value={drag || (picked ? value : UNPICKED)}
    onChange={(e) => { const hex = e.target.value.toLowerCase(); move(hex); if (none(hex)) onCancel(); else onPreview(hex); }}
    onClick={(e) => { onTap?.(e); move(''); if (picked) onPick(value); }} />;
}

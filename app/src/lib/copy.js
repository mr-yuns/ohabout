import { useEffect, useRef, useState } from 'react';
import { t as tNow } from '../../core/i18n/index.mjs';

// 복사: 이 앱 화면(file://)에서는 navigator.clipboard 가 막혀 있어서 메인 프로세스의 clipboard.writeText 를 씁니다. 성공하면 true.
export async function copyText(text) {
  try {
    return (await window.room.copyText(String(text ?? ''))) === true;
  } catch {
    return false;
  }
}

// 복사 단추용: state 는 null | 'ok' | 'fail'(잠시 뒤 null 로 돌아옴), run(text) 은 복사하고 성공 여부를 돌려줍니다.
export function useCopy(ms = 1500) {
  const [state, setState] = useState(null);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const run = async (text) => {
    const ok = await copyText(text);
    setState(ok ? 'ok' : 'fail');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState(null), ms);
    return ok;
  };
  return [state, run];
}

export const copyLabel = (state, idle = tNow('misc.copy.idle')) => (state === 'ok' ? tNow('misc.copy.ok') : state === 'fail' ? tNow('misc.copy.fail') : idle);

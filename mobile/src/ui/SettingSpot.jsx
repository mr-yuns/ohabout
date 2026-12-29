// 설정 검색에서 고른 줄이 보이는 자리까지 가서 잠깐 옅게 밝혀요. 화면(routes.jsx)이 { at: 줄 이름의 사전 이름 } 으로 열릴 때만 붙어요.
// 줄은 서버에서 읽은 뒤에 나타날 수 있어 나타날 때까지 기다리고, 그사이 손으로 굴리거나 누르면 그만둬요(보던 자리를 빼앗지 않게).
import React, { useEffect, useRef } from 'react';
import { useT } from '@app/lib/i18n.jsx';

const WAIT_MS = 8000; // 줄이 나타나기를 기다리는 동안
const KEEP_MS = 1500; // 찾은 뒤에도 위쪽 줄이 늦게 채워져 밀리면 다시 맞추는 동안
const GLOW_MS = 2400; // 밝혀 두는 동안(settingsm.css 의 [data-found] 와 같은 길이)
const NAMES = '.nav-title, .section-title, .field-label, button[aria-label]';

/** 이름이 똑같은 줄(없으면 null) → { row: 밝힐 줄이나 묶음, name: 이름이 적힌 곳(여기에 맞춰 굴려요) } */
export function spotOf(scroll, name) {
  const hit = [...scroll.querySelectorAll(NAMES)].find((el) => (el.matches('button') ? el.getAttribute('aria-label') : el.textContent).trim() === name);
  if (!hit) return null;
  return { row: hit.closest(hit.matches('.section-title') ? '.section' : '.nav-row, .switch-row, .field') || hit, name: hit };
}

export default function SettingSpot({ at }) {
  const { t } = useT();
  const mark = useRef(null);
  const name = t(at);
  useEffect(() => {
    const scroll = mark.current?.parentNode?.querySelector('.scroll');
    if (!scroll) return undefined;
    let found = null;
    let watch = null;
    let timer = 0;
    let glow = 0;
    const dim = () => { clearTimeout(glow); found?.row.removeAttribute('data-found'); };
    const stop = () => { watch?.disconnect(); clearTimeout(timer); for (const type of ['touchstart', 'wheel', 'keydown']) scroll.removeEventListener(type, stop); };
    const look = () => {
      const next = spotOf(scroll, name);
      if (!next) return;
      next.name.scrollIntoView({ block: 'center', behavior: 'instant' }); // 화면이 들어오는 동안이라 굴리지 않고 그 자리에서 열려요
      if (next.row === found?.row) return;
      if (!found) { clearTimeout(timer); timer = setTimeout(stop, KEEP_MS); }
      dim();
      found = next;
      found.row.setAttribute('data-found', '');
      glow = setTimeout(dim, GLOW_MS);
    };
    for (const type of ['touchstart', 'wheel', 'keydown']) scroll.addEventListener(type, stop, { passive: true });
    watch = new MutationObserver(look);
    watch.observe(scroll, { childList: true, subtree: true });
    timer = setTimeout(stop, WAIT_MS);
    look();
    return () => { stop(); dim(); };
  }, [at]); // eslint-disable-line react-hooks/exhaustive-deps
  return <span ref={mark} hidden />;
}

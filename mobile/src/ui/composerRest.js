// 입력창은 쉴 때 한 줄(붙이기 · 글 · 보내기)이고, 쓰기 시작하면 도구 줄까지 펼쳐져요(2026-12-30 확정). 모양은 sidePanel.css .composer-card.rest.
import { useEffect, useRef, useState } from 'react';
import { isTextField } from './focusZoom.js';

const TOUCHED = 400; // 칸 안의 단추를 누르느라 초점이 잠깐 빠진 것으로 보는 시간(ms)
const SHEET = '.sheet-back:not(.closing, .covered)';

/** full: 쓰던 글·붙인 파일·답장처럼 접으면 안 되는 것이 있음. → { card: 테두리 칸 ref, rest: 한 줄로 그릴지 } */
export function useRest(full) {
  const card = useRef(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const el = card.current;
    if (!el) return undefined;
    let timer = 0, touched = -TOUCHED;
    const settle = () => {
      if (el.contains(document.activeElement) && isTextField(document.activeElement)) return;
      if (document.querySelector(SHEET)) { timer = setTimeout(settle, 250); return; } // 모델·승인 방식을 고르는 동안
      setOpen(false);
    };
    const onIn = (e) => { if (!isTextField(e.target)) return; clearTimeout(timer); setOpen(true); };
    const onOut = () => { clearTimeout(timer); timer = setTimeout(settle, performance.now() - touched < TOUCHED ? TOUCHED : 0); }; // 밖을 눌렀으면 키보드와 함께 바로 접혀요
    const onDown = () => { touched = performance.now(); };
    if (el.contains(document.activeElement)) onIn({ target: document.activeElement });
    el.addEventListener('focusin', onIn);
    el.addEventListener('focusout', onOut);
    el.addEventListener('pointerdown', onDown, true);
    return () => {
      clearTimeout(timer);
      el.removeEventListener('focusin', onIn);
      el.removeEventListener('focusout', onOut);
      el.removeEventListener('pointerdown', onDown, true);
    };
  }, []);
  return { card, rest: !open && !full };
}

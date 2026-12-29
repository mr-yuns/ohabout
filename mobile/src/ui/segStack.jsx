// 폰의 고르는 묶음(SlideGroup). 나눔 단추(.seg, variant 'seat')는 글이 옆으로 들어가지 않으면(큰 글씨·긴 이름) 세로로 쌓아요(iOS 설정처럼).
// 들어가는 동안은 원래 모양 그대로예요. 글씨 크기로 가르지 않고 실제로 재는 까닭: 언어와 이름마다 넘치는 때가 달라요.
import React, { useLayoutEffect, useRef } from 'react';
import { SlideGroup as Group } from '@app/ui/slide.jsx';

const cells = (box) => [...box.children].filter((el) => el.matches('button'));

/** 옆으로 두었을 때 글이 칸을 넘치면 data-stack 을 붙여요. 재는 동안 높이를 붙들어 화면의 스크롤 자리가 움직이지 않아요 */
export function fitSeg(box) {
  if (!box?.clientWidth) return; // 숨은 화면: 돌아오면 ResizeObserver 가 다시 불러요
  const kept = box.style.minHeight;
  box.style.minHeight = `${box.offsetHeight}px`;
  box.removeAttribute('data-stack');
  const over = cells(box).flatMap((b) => [b, ...b.children]).some((el) => el.scrollWidth > el.clientWidth);
  if (over) box.setAttribute('data-stack', '');
  box.style.minHeight = kept;
}

function Seg(props) {
  const box = useRef(null);
  const watch = useRef(null);
  useLayoutEffect(() => {
    const fit = () => fitSeg(box.current);
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null;
    watch.current = ro;
    document.fonts?.addEventListener?.('loadingdone', fit);
    return () => { ro?.disconnect(); document.fonts?.removeEventListener?.('loadingdone', fit); };
  }, []);
  // 글(언어·개수)이 바뀔 때마다 다시 재요. 글씨 크기가 바뀌면 글의 높이가 달라져 ResizeObserver 가 알려요
  useLayoutEffect(() => {
    fitSeg(box.current);
    if (box.current) for (const el of [box.current, ...cells(box.current).flatMap((b) => [...b.children])]) watch.current?.observe(el);
  });
  return <Group {...props} ref={box} />;
}

export const SlideGroup = (props) => (props.variant === 'seat' ? <Seg {...props} /> : <Group {...props} />);

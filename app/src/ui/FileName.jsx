// 긴 파일 이름은 가운데를 줄여요("회의록 최종 정리…검토용.md"): 끝이 잘리면 무슨 형식인지, 몇 번째 판인지 알 수 없어요(2026-12-22 QA DP-43·DM-68).
// Mac·폰이 함께 써요. 모양(.mid-name)은 app/src/styles.css 와 mobile/src/mobile.css 에 같은 줄로 있어요(시험: test/macPolishChat.test.mjs).
import React, { useLayoutEffect, useRef, useState } from 'react';

const KEEP = 4; // 확장자 앞에 남길 글자 수
/** → [줄어들 앞부분, 늘 보일 끝부분]. 확장자가 없거나 아주 길면 끝 여섯 글자를 남겨요. */
export function splitName(name) {
  const letters = Array.from(String(name || ''));
  const dot = letters.lastIndexOf('.');
  const tail = dot > 0 && letters.length - dot <= 8 ? letters.length - dot + KEEP : 6;
  if (letters.length <= tail + KEEP) return [letters.join(''), ''];
  return [letters.slice(0, -tail).join(''), letters.slice(-tail).join('')];
}
/** 칸(room px)에 들어가는 만큼 앞부분을 남기고 줄임표와 끝부분을 바로 붙여요. wide(글) → px */
export function fitName(name, room, wide) {
  const [head, tail] = splitName(name);
  if (!tail || wide(head + tail) <= room) return head + tail;
  const letters = Array.from(head);
  const cut = (n) => `${letters.slice(0, n).join('').trimEnd()}…${tail}`;
  let least = 1;
  let most = letters.length - 1;
  while (least < most) {
    const mid = (least + most + 1) >> 1;
    if (wide(cut(mid)) <= room) least = mid; else most = mid - 1;
  }
  return cut(least);
}

let canvas = null;
/** 이름이 칸에 다 들어가면 '', 넘치면 줄인 이름. 넘치는지는 그려진 폭으로 봐요(칸이 이름에 딱 맞게 줄어 있을 때 재는 오차로 짧은 이름이 줄지 않게). */
function fitted(el, name) {
  const [head, tail] = el.children;
  if (!el.clientWidth || head.scrollWidth <= head.clientWidth) return '';
  const pen = (canvas ||= document.createElement('canvas').getContext('2d'));
  pen.font = getComputedStyle(el).font;
  const real = (head.scrollWidth + tail.offsetWidth) / (pen.measureText(name).width || 1); // 자간처럼 캔버스가 모르는 만큼
  return fitName(name, el.clientWidth, (text) => pen.measureText(text).width * real);
}

/** 두 줄까지 보이는 칸(입력칸의 첨부 타일): 두 줄에 들어가는 만큼. 줄 끝에서 글자 하나가 다음 줄로 넘어가는 만큼은 빼 둬요. */
function fittedLines(el, name, lines) {
  if (!el.clientWidth) return '';
  const pen = (canvas ||= document.createElement('canvas').getContext('2d'));
  const look = getComputedStyle(el);
  pen.font = look.font;
  const cut = fitName(name, el.clientWidth * lines - parseFloat(look.fontSize) * lines, (text) => pen.measureText(text).width);
  return cut === name ? '' : cut;
}

/** 여러 줄 칸에서는 확장자가 줄바꿈으로 갈라지지 않게 한 덩어리로(".m / d") */
function whole(name) {
  const dot = name.lastIndexOf('.');
  if (dot < 1 || name.length - dot > 8) return name;
  return <>{name.slice(0, dot)}<span style={{ whiteSpace: 'nowrap' }}>{name.slice(dot)}</span></>;
}

// 이름을 두 조각으로 나눠 그려도 화면 낭독은 온 이름을 한 번에 읽게 해요. role="text" 가 없으면 아이폰 VoiceOver 가 "회의록 최종" / "용.md" 로 두 번 멈춰요.
const asOne = (name) => ({ role: 'text', 'aria-label': name });

/** lines: 이 칸에 보일 줄 수(기본 한 줄) */
export default function FileName({ name, className = '', lines = 1 }) {
  const [head, tail] = splitName(name);
  const box = useRef(null);
  const [fit, setFit] = useState('');
  // CSS 말줄임은 글자 하나가 안 들어가면 그만큼 빈틈을 남겨요. 긴 이름만 폭을 재서 딱 붙여요(재기 전·못 잴 때는 CSS 말줄임).
  // 원래 이름은 투명하게 남아 칸의 폭을 정해요.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !tail || typeof ResizeObserver === 'undefined') { setFit(''); return undefined; }
    const read = () => setFit(lines > 1 ? fittedLines(el, name, lines) : fitted(el, name));
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, [name, tail, lines]);
  if (lines > 1) {
    const drawn = whole(fit || String(name || ''));
    return <span ref={box} className={className} {...(drawn === name ? {} : asOne(name))}>{drawn}</span>;
  }
  return (
    <span ref={box} className={`mid-name ${className}`.trim()} data-fit={fit ? '' : undefined} {...(tail ? asOne(name) : {})}>
      <span>{head}</span>{tail ? <span>{tail}</span> : null}
      {fit ? <span className="mid-fit" aria-hidden="true">{fit}</span> : null}
    </span>
  );
}

// 입력칸 맨 앞의 스킬·명령·MCP 를 칩처럼 보이는 층(2026-12-18 소유자 요청: Claude·Codex 앱처럼 쓴 것이 한눈에).
// 입력칸 글은 그대로 두고(보내는 값·초안·기록·실행 취소 그대로), 같은 글을 같은 글꼴로 입력칸 뒤에 그려 그 자리만 강조해요.
// 칩이 있는 동안 입력칸 글자는 투명(커서는 보임)하고 이 층의 글이 보여요. 글꼴·줄 간격·줄바꿈 규칙은 입력칸의 계산된 값을 그대로 옮겨 자리가 어긋나지 않게 해요.
import React, { useLayoutEffect, useRef } from 'react';

const COPY = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing', 'wordSpacing', 'tabSize', 'textIndent', 'textTransform',
  'whiteSpace', 'wordBreak', 'overflowWrap', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'];

/** token: composerToken 의 결과(없으면 그리지 않음) · text: 입력칸 글 · input: 입력칸 ref */
export default function ComposerToken({ token, text, input }) {
  const layer = useRef(null);
  useLayoutEffect(() => {
    const el = input.current;
    const box = layer.current;
    if (!el || !box) return undefined;
    const cs = getComputedStyle(el);
    for (const k of COPY) box.style[k] = cs[k];
    box.style.width = `${el.clientWidth}px`; // 입력칸에 스크롤 막대가 생겨도 같은 폭에서 줄을 바꿔요
    box.scrollTop = el.scrollTop;
    const sync = () => { box.scrollTop = el.scrollTop; };
    el.addEventListener('scroll', sync);
    return () => el.removeEventListener('scroll', sync);
  });
  if (!token) return null;
  return (
    <div ref={layer} className="composer-token-layer" aria-hidden="true">
      <span className={`composer-token ${token.kind}`}>{text.slice(0, token.end)}</span>{text.slice(token.end)}{'​'}
    </div>
  );
}

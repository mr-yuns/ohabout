// 입력칸에 쓴 스킬·명령·MCP 를 한눈에 보이게 하는 층(2026-12-18 소유자 요청: Claude·Codex 앱처럼. 2026-12-28: Codex 처럼 그림과 파란 이름으로).
// 입력칸 글은 그대로 두고(보내는 값·초안·기록 그대로), 같은 글을 같은 글꼴로 입력칸 뒤에 그려 그 자리만 강조해요. 그림 자리는 lib/slashMark.js.
// 이름이 있는 동안 입력칸 글자는 투명(커서는 보임)하고 이 층의 글이 보여요. 글꼴·줄 간격·줄바꿈 규칙은 입력칸의 계산된 값을 그대로 옮겨 자리가 어긋나지 않게 해요.
// Mac(에이전트 대화·서비스 봇·되풀이 창)과 폰(작업·작업 공간·새 작업·서비스 봇)이 함께 써요. 감싸는 칸은 .token-field(composerToken.css).
import React, { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { composerTokens } from '../lib/composerToken.js';
import { saysSlash, useKnownSlash, wantSlash } from '../lib/slashKnown.js';
import { MARK, loadMarkFont, markBefore, markedAt, plainMarks, showMarks } from '../lib/slashMark.js';
import { toolStore, useLogos } from '../lib/tools.js';
import './composerToken.css';

const COPY = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'lineHeight', 'letterSpacing', 'wordSpacing', 'tabSize', 'textIndent', 'textTransform',
  'whiteSpace', 'wordBreak', 'overflowWrap', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'];
const PICTURE = { skill: Icon.Skill, mcp: Icon.Plug };

/** 이름 앞의 그림: 도구 화면에서 더한 도구면 그 로고, 로고가 없거나 아직이면 종류의 그림 */
function TokenPicture({ kind, tool }) {
  const src = useLogos(toolStore(), tool ? [tool] : [])[tool];
  const Picture = PICTURE[kind];
  return src ? <img src={src} alt="" draggable="false" /> : <Picture sw={1.8} />;
}
/** 그림과 이름. 그림 자리는 MARK 한 글자의 폭이라 입력칸과 줄이 똑같이 나뉘어요 */
export function SlashName({ kind, name, tool = '' }) {
  return <span className={`composer-token ${kind}`}>{PICTURE[kind] && <span className="token-pic">{MARK}<TokenPicture kind={kind} tool={tool} /></span>}{name}</span>;
}

/** 말풍선이 있는 대화의 플랫폼 */
export const SaidAi = createContext('');

/** 내가 보낸 글: 입력칸에서 본 그림과 색 그대로. 복사하면 "/이름"이고, 이름을 아직 모르면 글자 그대로 보여요 */
export function SaidText({ text, ai: given = '' }) {
  const here = useContext(SaidAi), ai = given || here;
  const items = useKnownSlash(ai);
  const tokens = useMemo(() => composerTokens(text, items), [text, items]);
  const unknown = !!ai && !tokens.length && saysSlash(text);
  useEffect(() => (unknown ? wantSlash(ai) : undefined), [unknown, ai]);
  if (!tokens.length) return text;
  return <span className="said-text">{/* 대화 안 찾기가 이 안을 이어진 글로 봐요(lib/chatFind.js) */}
    {tokens.map((x, i) => {
      const pictured = !!PICTURE[x.kind];
      return (
        <React.Fragment key={x.start}>
          {text.slice(i ? tokens[i - 1].end : 0, x.start)}
          <span className={`composer-token said ${x.kind}`}>{pictured && <span className="said-pic">/<TokenPicture kind={x.kind} tool={x.tool} /></span>}{text.slice(pictured ? x.start + 1 : x.start, x.end)}</span>
        </React.Fragment>
      );
    })}
    {text.slice(tokens.at(-1).end)}
  </span>;
}

/** tokens: composerTokens 의 결과(비면 그리지 않음) · text: 입력칸에 지금 보이는 값(useMarks 의 value, 그림 자리가 든 채로) · input: 입력칸 ref */
export default function ComposerToken({ tokens, text, input }) {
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
  if (!tokens.length) return null;
  return (
    <div ref={layer} className="composer-token-layer" aria-hidden="true">
      {tokens.map((x, i) => {
        const drawn = text[x.start] === MARK;
        return (
          <React.Fragment key={x.start}>
            {text.slice(i ? tokens[i - 1].end : 0, x.start)}
            <SlashName kind={drawn ? x.kind : 'command'} tool={x.tool} name={text.slice(drawn ? x.start + 1 : x.start, x.end)} />
          </React.Fragment>
        );
      })}
      {text.slice(tokens.at(-1).end)}{'\u200b'}
    </div>
  );
}

/** 쓰는 중인 칸의 "/"와 그림 자리를 want 대로 바꿔요. 사람이 친 것처럼 한 글자씩 바꿔 되돌리기(⌘Z)가 끊기지 않고, 커서·고른 자리·굴린 자리는 그대로예요 */
function rewrite(el, want) {
  const { selectionStart, selectionEnd, selectionDirection, scrollTop } = el;
  const quiet = (e) => e.stopImmediatePropagation(); // 글은 그대로라 쓴 것으로 알리지 않아요. React 가 듣는 곳보다 앞(창)에서 멈춰야 칸의 값을 옛것으로 되돌리지 않아요
  window.addEventListener('beforeinput', quiet, true);
  window.addEventListener('input', quiet, true);
  try {
    for (let i = 0; i < want.length; i++) {
      if (el.value[i] === want[i]) continue;
      el.setSelectionRange(i, i + 1);
      if (!document.execCommand('insertText', false, want[i])) break;
    }
  } finally {
    window.removeEventListener('beforeinput', quiet, true);
    window.removeEventListener('input', quiet, true);
  }
  if (el.value !== want) el.value = want;
  el.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
  el.scrollTop = scrollTop;
}

/**
 * 그 입력칸에 그림 자리를 달아요 → { value: 입력칸에 줄 값(뒤 층에도), props: 입력칸에 줄 것, erase(e): 이름 바로 뒤의 지우기면 참(이름을 한 덩어리로 지움) }.
 * 쓰는 중에는 칸의 값을 그대로 돌려주고(React 가 값을 새로 넣으면 커서가 끝으로 튀어요), 그린 뒤에 rewrite 로 바꿔요.
 * onChange 등에서 입력칸의 값을 읽을 때는 plainMarks(el.value) 로 읽어요.
 */
export function useMarks({ text, tokens, input, setText }) {
  loadMarkFont();
  const composing = useRef(false); // 한글을 조합하는 동안에는 칸의 값을 바꾸지 않아요(조합이 끊겨요)
  const undone = useRef(false); // 막 되돌린 자리는 다시 글을 칠 때까지 그대로(바꾸면 그 앞으로 되돌릴 수 없어요)
  const last = useRef(null); // 되돌리기 바로 앞의 커서
  const left = useRef(null); // 칸을 떠나 있는 동안 값이 바뀌면 돌아올 커서
  const used = useRef(false); // 이 칸에 들어온 적이 있는지
  const [, settle] = useState(0);
  const el = input.current;
  const writing = !!el && el === document.activeElement && plainMarks(el.value) === text;
  const want = showMarks(text, tokens);
  const away = el && el !== document.activeElement && { start: el.selectionStart, end: el.selectionEnd, value: el.value };
  useLayoutEffect(() => {
    const at = input.current;
    if (!at) return undefined;
    if (at === document.activeElement) used.current = true;
    // 떠나 있는 칸의 값을 React 가 새로 넣으면 커서가 끝으로 가요. 여기서 돌려놓으면 폰(WebKit)이 그 칸으로 들어가 버려서, 다시 들어올 때 돌려놓아요
    const same = (x) => !!x && plainMarks(x.value) === plainMarks(at.value);
    if (used.current && same(away) && away.value !== at.value && !same(left.current)) left.current = away;
    const before = (e) => { if (/^history/.test(e.inputType || '')) last.current = { start: at.selectionStart, end: at.selectionEnd }; };
    const back = () => {
      used.current = true;
      if (same(left.current)) at.setSelectionRange(left.current.start, left.current.end);
      left.current = null;
    };
    at.addEventListener('beforeinput', before);
    at.addEventListener('focus', back);
    return () => { at.removeEventListener('beforeinput', before); at.removeEventListener('focus', back); };
  });
  useLayoutEffect(() => {
    const at = input.current;
    if (!at || at !== document.activeElement || composing.current || undone.current || plainMarks(at.value) !== text) return;
    const next = markedAt(want, tokens, at.value, at.selectionEnd);
    if (next === at.value) return;
    rewrite(at, next);
    settle((n) => n + 1);
  });
  const copy = (e, cut) => {
    const from = e.currentTarget, picked = from.value.slice(from.selectionStart, from.selectionEnd);
    if (!picked.includes(MARK)) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', plainMarks(picked));
    if (cut) document.execCommand('delete'); // 되돌리기가 남게 직접 지운 것처럼
  };
  return {
    value: writing ? el.value : want,
    props: {
      onCopy: (e) => copy(e, false),
      onCut: (e) => copy(e, true),
      onDragStart: (e) => { // 끌어다 놓은 곳에도 "/이름"으로
        const from = e.currentTarget, picked = from.value.slice(from.selectionStart, from.selectionEnd);
        if (picked.includes(MARK)) e.dataTransfer.setData('text/plain', plainMarks(picked));
      },
      onInput: (e) => {
        const was = undone.current;
        undone.current = /^history/.test(e.nativeEvent.inputType || '');
        // 그림 자리만 되돌아가 글이 그대로면, 고른 자리도 그대로(그 "/"가 골라진 채 남으면 이어 친 글이 거기에 들어가요)
        if (undone.current && last.current && plainMarks(e.currentTarget.value) === text) e.currentTarget.setSelectionRange(last.current.start, last.current.end);
        if (was || undone.current) settle((n) => n + 1);
      },
      onCompositionStart: () => { composing.current = true; },
      onCompositionEnd: () => { composing.current = false; settle((n) => n + 1); },
    },
    erase(e) {
      const at = e.currentTarget;
      if (e.key !== 'Backspace' || e.nativeEvent.isComposing || e.metaKey || e.altKey || e.ctrlKey || at.selectionStart !== at.selectionEnd) return false;
      const x = markBefore(at.value, tokens, at.selectionStart);
      if (!x) return false;
      e.preventDefault();
      at.setSelectionRange(x.start, x.end);
      if (!document.execCommand('delete')) setText(text.slice(0, x.start) + text.slice(x.end));
      return true;
    },
  };
}

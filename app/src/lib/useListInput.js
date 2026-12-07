// 여러 줄 입력칸의 목록 자동 서식(이슈 #2) 연결. 규칙은 listInput.js(순수 함수), 여기서는 입력칸에 넣는 일만 합니다.
// - beforeinput 에서 스페이스·줄 바꿈·Backspace 를 막고 고친 내용을 넣습니다. 부모의 onKeyDown 이 막은 키(Enter 보내기, 목록 고르기 등)는
//   beforeinput 이 오지 않으므로 저절로 빠지고, 줄을 바꾸는 키가 무엇이든(Enter·Shift+Enter·폰 키보드) 같은 규칙을 씁니다.
// - 한글 조합 확정·폰 키보드처럼 막을 수 없던 입력은 input·compositionend 뒤에 고칩니다.
// - 고침은 execCommand('insertText') 로 넣어 ⌘Z 되돌리기 기록에 남깁니다(안 되면 직접 바꾸고 input 이벤트를 보냄).
// 한 줄 입력칸(검색·이름·설정)에는 쓰지 않습니다.
import { useCallback, useRef } from 'react';
import { listAfterInput, listBeforeInput } from './listInput.js';

/** 고침 { start, end, text } 를 입력칸에 넣습니다. */
export function applyListEdit(el, { start, end, text }) {
  el.setSelectionRange(start, end);
  const done = text ? document.execCommand('insertText', false, text) : start === end || document.execCommand('delete');
  if (done) return;
  el.setRangeText(text, start, end, 'end');
  el.dispatchEvent(new Event('input', { bubbles: true })); // 제어 입력칸(React onChange)이 바뀐 값을 알게
}

/** textarea 에 붙일 ref 콜백을 돌려줍니다. enabled 가 false 면(셸 모드 등) 아무것도 바꾸지 않습니다. */
export function useListInput(enabled = true) {
  const on = useRef(enabled);
  on.current = enabled;
  const detach = useRef(null);
  return useCallback((el) => {
    detach.current?.();
    detach.current = null;
    if (!el) return;
    let applying = false; // 우리가 넣는 고침이 만든 input 이벤트는 다시 보지 않습니다.
    const run = (edits) => {
      applying = true;
      try { for (const edit of edits) applyListEdit(el, edit); } finally { applying = false; }
    };
    const before = (e) => {
      if (!on.current || applying || e.isComposing || !e.cancelable) return;
      const edits = listBeforeInput(el.value, el.selectionStart, el.selectionEnd, e.inputType, e.data);
      if (!edits) return;
      e.preventDefault();
      run(edits);
    };
    const after = (e) => {
      if (!on.current || applying || e.isComposing) return;
      const edit = listAfterInput(el.value, el.selectionStart, el.selectionEnd, e.type === 'compositionend' ? 'compositionend' : e.inputType);
      if (edit) run([edit]);
    };
    el.addEventListener('beforeinput', before);
    el.addEventListener('input', after);
    el.addEventListener('compositionend', after);
    detach.current = () => {
      el.removeEventListener('beforeinput', before);
      el.removeEventListener('input', after);
      el.removeEventListener('compositionend', after);
    };
  }, []);
}

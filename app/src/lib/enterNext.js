// 폼 안에서 Return(Enter): 마지막 칸이 아니면 제출하지 않고 다음 칸으로 가요(폰 키보드의 '다음' 단추와 같은 동작).
// 마지막 칸에서만 폼을 제출해요. 폰·Mac 로그인 전 화면의 폼이 onKeyDown 으로 써요.
const NOT_TEXT = new Set(['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'file', 'color', 'image', 'hidden']);

/** Return 으로 다음 칸에 갈 수 있는 글 입력칸인지(여러 줄 칸은 Return 이 줄바꿈이라 빼요) */
export function isLineField(el) {
  if (!el || el.nodeType !== 1 || el.tagName !== 'INPUT') return false;
  return !el.disabled && !el.readOnly && !NOT_TEXT.has(String(el.type || 'text').toLowerCase());
}

/** 폼에서 Return 으로 오가는 칸들(보이는 것만, 화면 순서대로) */
export function lineFields(form) {
  return [...(form?.elements || [])].filter((el) => isLineField(el) && el.getClientRects().length > 0);
}

/**
 * <form onKeyDown={enterToNext}>: 마지막 칸이 아니면 다음 칸으로 포커스를 옮기고 제출을 막아요.
 * 한글 조합 중의 Return(조합 확정)은 건드리지 않아요. 옮겼으면 true.
 */
export function enterToNext(event) {
  if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return false;
  if (event.isComposing || event.nativeEvent?.isComposing || event.keyCode === 229) return false;
  const el = event.target;
  if (!isLineField(el)) return false;
  const fields = lineFields(el.form || el.closest?.('form'));
  const i = fields.indexOf(el);
  if (i < 0 || i === fields.length - 1) return false;
  event.preventDefault();
  fields[i + 1].focus();
  return true;
}

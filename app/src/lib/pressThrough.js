// 분할 화면에서 초점 없는 칸(미리보기, ChatPreview)의 단추를 한 번에 누르기(MSP-12).
// 누르는 순간 그 칸이 실제 대화로 바뀌며 눌린 단추가 사라져 click 이 나지 않아요. 손을 뗀 뒤 같은 자리에 온 같은 이름의 실제 단추를 한 번 눌러 줘요.
// 머리 줄·진행 줄·공지 줄과 입력칸 도구 줄(여는 단추)만이에요. 바로 일을 하는 [보내기]·[다듬기](data-acts)는 칸을 고르려다 누를 수 있어 빼요. 글 안의 단추(승인·링크)는 칸을 고르려다 누를 수 있어 예전대로 실제 대화가 된 뒤에 눌러요.
const PREVIEW = '.chat-preview .room-header button, .chat-preview .preview-strips button, .chat-preview .composer-row button:not(.send, [data-acts])';
const LIVE = '.room-header button, .flow-bar button, .notice-bar button, .composer-row button:not(.send, [data-acts])';
const TRIES = 30; // 실제 대화가 그려질 때까지 기다리는 화면 수(ChatDesk caretInto 와 같음)

const nameOf = (el) => (el.getAttribute('aria-label') || el.textContent || '').trim();
const holds = (el, x, y) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
};
const buttonAt = (pane, selector, x, y) => [...pane.querySelectorAll(selector)].find((el) => holds(el, x, y)) || null;

/**
 * 미리보기 칸을 누른 자리(e: pointerdown)에 단추가 있으면, 손을 뗀 뒤 실제 단추를 눌러 줘요. 단추가 아니면 false.
 * livePane(): 그 칸이 실제 대화가 되었으면 그 칸의 요소, 아직이면 null.
 */
export function pressThrough(e, livePane, { win = window, frame = requestAnimationFrame } = {}) {
  if (e.button !== 0 || e.isPrimary === false || e.ctrlKey || e.metaKey) return false;
  // 진행 줄·공지 줄·입력칸은 inert 라 눌린 대상이 되지 않아요: 누른 자리로 찾아요.
  const pressed = buttonAt(e.currentTarget, PREVIEW, e.clientX, e.clientY);
  if (!pressed || pressed.disabled) return false;
  const name = nameOf(pressed);
  const box = pressed.getBoundingClientRect(); // 칸이 바뀌면 사라지니 지금 재요
  const off = () => { win.removeEventListener('pointerup', up); win.removeEventListener('pointercancel', off); };
  function up(u) {
    if (u.pointerId !== e.pointerId) return;
    off();
    // 단추 밖에서 떼면 누르지 않은 것(보통 단추와 같게)
    if (u.clientX < box.left || u.clientX > box.right || u.clientY < box.top || u.clientY > box.bottom) return;
    if (pressed.isConnected) return; // 단추가 그대로면 브라우저가 click 을 내요: 두 번 누르지 않아요
    let tries = 0;
    const step = () => {
      const pane = livePane();
      const real = pane && buttonAt(pane, LIVE, e.clientX, e.clientY);
      if (real && !real.closest('.chat-preview') && nameOf(real) === name) { if (!real.disabled) real.click(); return; }
      if (++tries < TRIES) frame(step);
    };
    frame(step);
  }
  win.addEventListener('pointerup', up);
  win.addEventListener('pointercancel', off);
  return true;
}

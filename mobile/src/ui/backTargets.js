// Android 뒤로 가기가 누를 [취소]: 안 보이는 곳(inert·가려진 탭·aria-hidden)에 있는 찾기 화면의 [취소]는 거릅니다.
const HIDDEN = '[inert], [aria-hidden="true"], .tab-pane-hidden';
export const visibleSearchCancel = (root) => [...root.querySelectorAll('.search-screen .ms-cancel')].filter((el) => !el.closest(HIDDEN)).at(-1) || null;

// 열린 시트·대화·사진 보기를 닫아요: 그 안의 [data-close] 단추를 누르고, 없으면 Escape 를 보내 그 창이 스스로 닫게 해요.
export const closeModal = (modal) => {
  const btn = modal.querySelector('[data-close]');
  if (btn) { btn.click(); return 'button'; }
  modal.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  return 'escape';
};

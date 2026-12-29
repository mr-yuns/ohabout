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

/** 시트·사진 보기처럼 화면을 덮은 창이 열려 있는지(뒤에 가려진 화면의 것은 빼고) */
export const modalOpen = (root) => [...root.querySelectorAll('[role="dialog"][aria-modal="true"]')].some((el) => !el.closest('[inert]'));

/** 폰에 붙인 키보드의 Esc 가 한 화면 뒤로 갈 때인지: 쌓인 화면이 있고, 열린 시트·찾기 덮개·쓰던 글 칸(한글 조합 포함)이 없을 때만. */
export function escGoesBack(e, depth, root) {
  if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || depth < 2) return false;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '') || e.target?.isContentEditable) return false;
  return !modalOpen(root) && !visibleSearchCancel(root);
}

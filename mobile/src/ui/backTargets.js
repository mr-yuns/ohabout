// Android 뒤로 가기가 누를 [취소]: 안 보이는 곳(inert·가려진 탭·aria-hidden)에 있는 찾기 화면의 [취소]는 거릅니다.
const HIDDEN = '[inert], [aria-hidden="true"], .tab-pane-hidden';
export const visibleSearchCancel = (root) => [...root.querySelectorAll('.search-screen .ms-cancel')].filter((el) => !el.closest(HIDDEN)).at(-1) || null;

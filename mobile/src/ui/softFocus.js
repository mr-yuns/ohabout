// 화면이 스스로 초점을 옮길 때(시트를 닫고 연 단추로, 왼쪽 목록을 열고 첫 줄로): 화면 읽기의 자리는 옮기되, 손가락으로 쓰는 동안은 파란 초점 테두리를 그리지 않아요.
// 폰에 붙인 키보드로 다니는 중이면(Tab·화살표·Esc) 어디에 있는지 보이게 그려요. 글 칸은 늘 원래대로.
import { isTextField } from './focusZoom.js';

const NAV = /^(Tab|Escape|Arrow(Up|Down|Left|Right)|Home|End|Page(Up|Down))$/;
let byKeys = false;
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('keydown', (e) => { if (e.isTrusted && NAV.test(e.key)) byKeys = true; }, true);
  window.addEventListener('pointerdown', () => { byKeys = false; }, true);
}
export const focusOptions = (el, keys = byKeys) => ({ preventScroll: true, ...(keys || isTextField(el) ? {} : { focusVisible: false }) });
export const softFocus = (el) => el?.focus?.(focusOptions(el));

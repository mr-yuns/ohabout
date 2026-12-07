// 숨긴 제목 줄(titleBarStyle: 'hiddenInset')의 끌기 영역을 더블클릭했을 때: macOS 의 "제목 막대를 이중 클릭하면" 설정을 따릅니다.
// Electron 은 웹 화면의 끌기 영역(app-region: drag) 더블클릭을 창 확대로 바꿔 주지 않아, 화면이 알려 오면 여기서 처리합니다(VS Code 와 같은 방식).
// AppleActionOnDoubleClick: 'Maximize'(확대/축소, 기본) · 'Minimize'(최소화) · 'None'(아무것도 안 함). 시험: test/titleBar.test.mjs

/** 설정 값 → 할 일('maximize'|'minimize'|'none'). 값이 없거나 모르는 값이면 macOS 기본처럼 확대/축소. */
export function titleDoubleClickAction(pref) {
  const v = String(pref || '').trim().toLowerCase();
  if (v === 'minimize') return 'minimize';
  if (v === 'none') return 'none';
  return 'maximize';
}

/** 창에 할 일을 적용합니다(win: BrowserWindow 비슷한 것). 돌려주는 값: 한 일 */
export function applyTitleDoubleClick(win, pref) {
  if (!win || win.isDestroyed?.()) return 'none';
  const action = titleDoubleClickAction(pref);
  if (action === 'minimize') win.minimize();
  else if (action === 'maximize') {
    if (win.isFullScreen?.()) return 'none'; // 전체 화면에서는 건드리지 않음
    if (win.isMaximized()) win.unmaximize(); else win.maximize();
  }
  return action;
}

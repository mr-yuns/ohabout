// 입력칸·고른 글의 오른쪽 클릭 메뉴(순수 함수). 화면이 제 메뉴를 띄우는 자리(목록 줄·메시지)는 contextmenu 를 막아 이 메뉴가 나오지 않아요.
// 글은 위쪽 편집 메뉴와 같은 사전(desktop.menu.*), 동작은 macOS 가 하는 role 이라 붙여넣기도 ⌘V 와 같은 길로 가요. 시험: test/homeStart.test.mjs
/** params: Electron 'context-menu' 의 값. 띄울 것이 없으면 null. */
export function editMenuTemplate({ t, params = {} }) {
  const can = params.editFlags || {};
  const picked = !!String(params.selectionText || '').trim();
  if (params.isEditable) {
    return [
      { role: 'undo', label: t('desktop.menu.undo'), enabled: !!can.canUndo },
      { role: 'redo', label: t('desktop.menu.redo'), enabled: !!can.canRedo },
      { type: 'separator' },
      { role: 'cut', label: t('desktop.menu.cut'), enabled: !!can.canCut },
      { role: 'copy', label: t('desktop.menu.copy'), enabled: !!can.canCopy },
      { role: 'paste', label: t('desktop.menu.paste'), enabled: !!can.canPaste },
      { type: 'separator' },
      { role: 'selectAll', label: t('desktop.menu.selectAll') },
    ];
  }
  return picked ? [{ role: 'copy', label: t('desktop.menu.copy') }] : null;
}

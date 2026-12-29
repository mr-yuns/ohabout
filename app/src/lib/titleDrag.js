// 창 머리 더블클릭: 누른 곳이 창 끌기 영역(app-region: drag)이면 메인에 알려 macOS 설정대로 확대/축소·최소화합니다(electron/titleBar.mjs).
// 단추·입력칸처럼 끌기에서 뺀 곳(no-drag)은 그대로 둡니다. 시험: test/titleBar.test.mjs

const regionOf = (style) => String(style.getPropertyValue('app-region') || style.getPropertyValue('-webkit-app-region') || '').trim();

/** 그 요소가 끌기 영역 안인지: 가장 가까운 조상의 app-region 이 drag 면 true, no-drag 면 false. */
export function inDragRegion(el, getStyle = (node) => getComputedStyle(node)) {
  for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
    const region = regionOf(getStyle(node));
    if (region === 'drag') return true;
    if (region === 'no-drag') return false;
  }
  return false;
}

/** 문서에 한 번 붙입니다. 돌려주는 함수로 뗄 수 있습니다. */
export function installTitleDoubleClick(doc = document, room = window.room) {
  if (!room?.titleDoubleClick) return () => {};
  const onDouble = (e) => {
    if (e.button !== 0 || !inDragRegion(e.target)) return;
    e.preventDefault();
    room.titleDoubleClick().catch?.(() => {});
  };
  doc.addEventListener('dblclick', onDouble, true);
  return () => doc.removeEventListener('dblclick', onDouble, true);
}

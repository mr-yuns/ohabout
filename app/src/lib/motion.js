// 사라지는 움직임: React 가 지우기 직전의 모습을 복제해 그 자리에 잠깐 두고, 움직임(motion.css 의 .ghost.*)이 끝나면 지웁니다.
// 대화상자·메뉴·말풍선·알림처럼 화면 위에 떠 있는(position: fixed) 것에만 씁니다. 복제본은 누를 수 없고 읽기 프로그램에도 숨깁니다.
// 부르는 곳은 useLayoutEffect 의 정리 함수입니다(그때는 아직 화면에 붙어 있어 크기·스크롤·입력값을 그대로 옮길 수 있음).

const reduced = () => {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
};

/** 사라지는 움직임의 길이(ms). motion.css 의 --dur-leave 와 같게 둡니다. */
export const LEAVE_MS = 190;

/**
 * node 를 복제해 body 에 두고 kind 의 사라지는 움직임을 재생합니다.
 * kind: 'overlay' | 'menu' | 'tip' | 'toast' | 'float'
 */
export function leave(node, kind, ms = LEAVE_MS) {
  // 지우는 중(커밋 도중)에 부르므로, 여기서 난 오류가 화면을 내리지 않게 모두 삼킵니다.
  try { ghostOf(node, kind, ms); } catch {}
}

function ghostOf(node, kind, ms) {
  if (typeof document === 'undefined' || !node?.isConnected || document.hidden || reduced()) return;
  if (kind === 'float' && !node.classList.contains('float')) return; // 붙어 있는 칸은 배치가 바로 바뀌므로 남기지 않습니다
  const rect = node.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const ghost = node.cloneNode(true);
  const from = [node, ...node.querySelectorAll('*')];
  const to = [ghost, ...ghost.querySelectorAll('*')];
  const scrolls = [];
  from.forEach((el, i) => {
    const g = to[i];
    if (!g) return;
    if (el.scrollTop || el.scrollLeft) scrolls.push([g, el.scrollTop, el.scrollLeft]);
    if ((el.tagName === 'INPUT' && el.type !== 'file') || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
      g.value = el.value;
      if ('checked' in el) g.checked = el.checked;
    }
    // 안에 문서·영상을 불러오는 요소는 복제하면 다시 불러오므로, 같은 크기의 빈 칸으로 바꿉니다.
    if (/^(IFRAME|WEBVIEW|VIDEO|AUDIO|OBJECT|EMBED)$/.test(el.tagName)) {
      const r = el.getBoundingClientRect();
      const blank = document.createElement('div');
      blank.className = el.className;
      Object.assign(blank.style, { width: `${r.width}px`, height: `${r.height}px` });
      g.replaceWith(blank);
      return;
    }
    if (el.tagName === 'CANVAS') { try { g.getContext('2d')?.drawImage(el, 0, 0); } catch {} }
    // 복제본은 "열린 창·메뉴"로 읽히면 안 됩니다(포커스·단축키가 [aria-modal]·[role=menu] 로 열린 창을 찾음).
    for (const a of ['id', 'data-autofocus', 'role', 'aria-modal', 'aria-owns']) g.removeAttribute?.(a);
  });
  // 창 위에 겹쳐 뜬 창(닫을까요? 확인 등)은 함께 닫히면 제 복제본을 따로 남깁니다. 아래 창의 복제본에서 빼야 같은 카드·배경이 두 겹으로 남지 않습니다.
  if (kind === 'overlay') stripNested(ghost);
  // 떠 있는 칸(.pane.float)처럼 자리를 배치에 기대는 것은 지금 자리에 고정해 둡니다.
  if (kind === 'float') Object.assign(ghost.style, { position: 'fixed', left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`, right: 'auto', bottom: 'auto', margin: '0' });
  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;
  ghost.classList.add('ghost', `ghost-${kind}`);
  document.body.appendChild(ghost);
  for (const [g, top, left] of scrolls) { g.scrollTop = top; g.scrollLeft = left; }
  // 움직임이 끝나면 바로 지우고, 끝 신호가 오지 않아도(창이 가려져 타이머가 느려져도) 시간이 지나면 지웁니다.
  const done = () => ghost.remove();
  ghost.addEventListener('animationend', (e) => { if (e.target === ghost) done(); });
  setTimeout(done, ms + 60);
}

/** 창 복제본 안에 든 다른 창(.overlay)을 뺍니다. 안쪽 창은 닫힐 때 제 복제본을 따로 남깁니다. */
export function stripNested(ghost) {
  for (const inner of ghost.querySelectorAll?.('.overlay') || []) inner.remove();
  return ghost;
}

/** 찾기·알림에서 옮겨 온 메시지를 강조하는 시간(styles.css 의 --found-ms 와 같은 값). */
export const FOUND_MS = 3200;

// 사라지는 움직임: React 가 지우기 직전의 모습을 복제해 그 자리에 잠깐 두고, 움직임(motion.css 의 .ghost.*)이 끝나면 지웁니다.
// 대화상자·메뉴·말풍선·알림처럼 화면 위에 떠 있는 것에만 씁니다. 입력칸 위 목록처럼 옆 요소에 붙어 뜨는(position: absolute) 것은 지금 자리에 고정해 둡니다. 복제본은 누를 수 없고 읽기 프로그램에도 숨깁니다.
// 부르는 곳은 useLayoutEffect 의 정리 함수입니다(그때는 아직 화면에 붙어 있어 크기·스크롤·입력값을 그대로 옮길 수 있음).

const reduced = () => {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
};

/** 사라지는 움직임의 길이(ms). motion.css 의 --dur-leave 와 같게 둡니다. */
export const LEAVE_MS = 190;

/**
 * node 를 복제해 body 에 두고 kind 의 사라지는 움직임을 재생합니다.
 * kind: 'overlay' | 'menu' | 'tip' | 'toast' | 'float' | 'side'(대화 오른쪽에 겹쳐 뜬 칸) | 'list'(본문 위에 겹쳐 연 목록) | 'drop'(스크롤되는 칸 안에 펼친 목록)
 */
export function leave(node, kind, ms = LEAVE_MS) {
  // 지우는 중(커밋 도중)에 부르므로, 여기서 난 오류가 화면을 내리지 않게 모두 삼킵니다.
  try { ghostOf(node, kind, ms); } catch {}
}

// 안에 문서·영상을 불러오는 요소
const FRAMES = /^(IFRAME|WEBVIEW|VIDEO|AUDIO|OBJECT|EMBED)$/;

/** 화면에서 빠지면 읽을 수 없는 것(스크롤한 자리, 불러오는 요소의 크기)을 적어 둡니다. */
function lookAt(node) {
  const seen = new Map();
  for (const el of [node, ...node.querySelectorAll('*')]) {
    const [top, left] = [el.scrollTop, el.scrollLeft];
    const box = FRAMES.test(el.tagName) ? el.getBoundingClientRect() : null;
    if (top || left || box) seen.set(el, { top, left, box });
  }
  return seen;
}

let copies = 0;
// 그림(SVG) 안에서 번호로 다른 요소를 쓰는 속성
const REFS = ['fill', 'stroke', 'filter', 'mask', 'clip-path', 'href', 'style'];

/** 지금 모습 그대로의 복제본(입력값·그린 판까지). 누를 수 없고 읽기 프로그램에도 숨깁니다. 붙인 뒤 settle() 을 부르면 스크롤도 옮깁니다. seen: 화면에서 빠진 뒤에 복제할 때 미리 적어 둔 것(lookAt). */
export function copyNode(node, seen = lookAt(node)) {
  const ghost = node.cloneNode(true);
  const from = [node, ...node.querySelectorAll('*')];
  const to = [ghost, ...ghost.querySelectorAll('*')];
  const scrolls = [];
  const ids = new Map(); // 그림 속 번호 → 복제본의 번호
  from.forEach((el, i) => {
    const g = to[i];
    if (!g) return;
    const was = seen.get(el);
    if (was?.top || was?.left) scrolls.push([g, was.top, was.left]);
    if ((el.tagName === 'INPUT' && el.type !== 'file') || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
      g.value = el.value;
      if ('checked' in el) g.checked = el.checked;
    }
    // 안에 문서·영상을 불러오는 요소는 복제하면 다시 불러오므로, 같은 크기의 빈 칸으로 바꿉니다.
    if (FRAMES.test(el.tagName)) {
      const r = was?.box || { width: 0, height: 0 };
      const blank = document.createElement('div');
      blank.className = el.className;
      Object.assign(blank.style, { width: `${r.width}px`, height: `${r.height}px` });
      g.replaceWith(blank);
      return;
    }
    if (el.tagName === 'CANVAS') { try { g.getContext('2d')?.drawImage(el, 0, 0); } catch {} }
    const id = el.getAttribute?.('id');
    if (id && el.parentNode?.closest?.('svg')) ids.set(id, `${id}-g${copies + 1}`);
    // 복제본은 "열린 창·메뉴"로 읽히면 안 됩니다(포커스·단축키가 [aria-modal]·[role=menu] 로 열린 창을 찾음).
    for (const a of ['id', 'data-autofocus', 'role', 'aria-modal', 'aria-owns']) g.removeAttribute?.(a);
    if (ids.has(id)) g.setAttribute('id', ids.get(id));
  });
  // 그림 속 색(그러데이션)·가리개는 번호로 이어집니다. 원본이 사라지거나 숨으면 그림이 먼저 없어지므로 복제본의 번호로 잇습니다.
  if (ids.size) {
    copies++;
    for (const g of to) for (const a of REFS) {
      const v = g.getAttribute?.(a);
      if (v?.includes('#')) g.setAttribute(a, v.replace(/#([^\s"')]+)/g, (whole, id) => (ids.has(id) ? `#${ids.get(id)}` : whole)));
    }
  }
  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;
  return { ghost, settle: () => { for (const [g, top, left] of scrolls) { g.scrollTop = top; g.scrollLeft = left; } } };
}

/** 대화 오른쪽에 겹쳐 뜨는 칸들(작업 정보·보조 에이전트·파일·바뀐 파일) */
const SIDES = '.sinfo-overlay:not(.ghost), .review-overlay:not(.ghost), .review-sheet:not(.ghost)';

/** 겹쳐 뜬 칸이 처음 열릴 때만 들어오는 움직임을 겁니다(motion.css 의 [data-enter]). 창을 좁혀 나란히 놓였던 칸이 겹쳐질 때는 움직이지 않습니다. */
export function enterSide(node) {
  if (!node?.matches?.(SIDES) || reduced()) return;
  node.dataset.enter = '';
  // 열자마자 자리가 나서 나란히 놓이면 움직임의 끝 신호가 오지 않으므로 시간으로 지웁니다(--dur-slow 보다 넉넉히).
  setTimeout(() => { delete node.dataset.enter; }, 600);
}

// 안에 든 요소가 이보다 많으면 복제하지 않고 바로 닫습니다(펼친 파일 수십 개, 채널 수백 개: 복제가 화면을 붙잡음).
const MANY = 1500;

function ghostOf(node, kind, ms) {
  if (typeof document === 'undefined' || !node?.isConnected || document.hidden || reduced()) return;
  if (kind === 'float' && !node.classList.contains('float')) return; // 붙어 있는 칸은 배치가 바로 바뀌므로 남기지 않습니다
  if (kind === 'side' || kind === 'list' || kind === 'drop') { stay(node, kind, ms); return; }
  const rect = node.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const { ghost, settle } = copyNode(node);
  // 창 위에 겹쳐 뜬 창(닫을까요? 확인 등)은 함께 닫히면 제 복제본을 따로 남깁니다. 아래 창의 복제본에서 빼야 같은 카드·배경이 두 겹으로 남지 않습니다.
  if (kind === 'overlay') stripNested(ghost);
  // 떠 있는 칸(.pane.float)이나 옆 요소에 붙어 뜬 목록·단추처럼 자리를 배치에 기대는 것은 지금 자리에 고정해 둡니다.
  const hung = kind !== 'float' && getComputedStyle(node).position === 'absolute';
  if (kind === 'float' || hung) Object.assign(ghost.style, { position: 'fixed', left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`, right: 'auto', bottom: 'auto', margin: '0' });
  if (hung) Object.assign(ghost.style, { transform: 'none', maxWidth: 'none', maxHeight: 'none' }); // rect 는 가운데 맞춤(translateX)까지 옮긴 자리이고, % 상한은 body 에서 달라져요
  ghost.classList.add('ghost', `ghost-${kind}`);
  const show = () => { document.body.appendChild(ghost); settle(); fade(ghost, ms); };
  // 붙어 있던 자리까지 함께 사라지면(채널·화면을 바꿈) 새 화면 위에 남기지 않아요. 화면에서 빠진 뒤, 그려지기 전에 봅니다.
  const at = node.parentNode;
  if (hung) queueMicrotask(() => { if (at?.isConnected) show(); });
  else show();
}

/** 둘레의 모양 규칙(자리·머리 높이)에 기대거나 둘레에 잘려 보이는 것은 있던 자리에 복제본을 둡니다. 둘레까지 사라지면 함께 사라집니다. */
function stay(node, kind, ms) {
  if (kind === 'side' && !node.matches(SIDES)) return; // 나란히 놓인 칸
  const at = node.parentNode;
  const many = !!node.getElementsByTagName('*')[MANY]; // 다 세지 않고 그 번째가 있는지만 봅니다
  const box = many ? null : node.getBoundingClientRect();
  const seen = box?.width && box.height ? lookAt(node) : null;
  const put = () => {
    if (!seen) return;
    const { ghost, settle } = copyNode(node, seen);
    ghost.classList.add('ghost', `ghost-${kind}`);
    at.appendChild(ghost);
    settle();
    fade(ghost, ms);
  };
  if (kind === 'list') { put(); return; }
  // 같은 자리에 다른 칸이 들어왔으면 내용만 바뀐 것이라 복제하지 않고, 새 칸의 들어오는 움직임도 뺍니다. 화면에서 빠진 뒤, 그려지기 전에 봅니다.
  queueMicrotask(() => {
    if (!at?.isConnected) return;
    const next = kind === 'side' && [...at.children].find((n) => n.matches(SIDES));
    if (next) delete next.dataset.enter; else try { put(); } catch {} // 여기서 난 오류는 leave 가 삼키지 못해요
  });
}

function fade(ghost, ms) {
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

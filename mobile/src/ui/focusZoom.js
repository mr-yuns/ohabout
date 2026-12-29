// iOS 입력칸 확대 막기: WebKit 은 글자가 16px 보다 작은 입력칸에 포커스가 가면 화면을 확대하고, 포커스가 빠져도 확대를 그대로 둬요
// (홈 메모 칸을 누른 뒤 홈이 살짝 커진 채 남던 문제). 글씨 크기 '작게'(text-size-adjust 90%)에서는 16px 칸도 작아져 더 잘 생겨요.
// 평소 두 손가락 확대(PDF·표·코드)는 열어 두고, 글 입력칸에 손가락이 닿는 순간(포커스보다 먼저)만 확대 한도를 1로 묶었다가
// 포커스가 글 입력칸 밖으로 나가면 되돌려요. 이미지 보기(ImageViewer.jsx)가 바꾼 viewport 는 건드리지 않아요.
export const FOCUS_LOCK = 'maximum-scale=1';

const NOT_TEXT = new Set(['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'file', 'color', 'image', 'hidden']);

/** 글을 입력하는 칸인지(눌렀을 때 iOS 가 확대할 수 있는 칸) */
export function isTextField(el) {
  if (!el || el.nodeType !== 1) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return !el.disabled;
  if (tag === 'INPUT') return !el.disabled && !NOT_TEXT.has(String(el.type || 'text').toLowerCase());
  return el.isContentEditable === true;
}

/** 눌린 요소에서 가장 가까운 글 입력칸(라벨을 눌러도 그 칸) */
export function textFieldOf(target) {
  for (let el = target; el && el.nodeType === 1; el = el.parentElement) {
    if (isTextField(el)) return el;
    if (el.tagName === 'LABEL' && el.control) return isTextField(el.control) ? el.control : null;
  }
  return null;
}

// 입력칸을 감싼 테두리 칸의 빈 곳: 칸 자신, 글 칸의 둘레, 도구 줄의 빈 자리. 단추·파일·띠 위는 아니에요
const blankOf = (e) => (e.target === e.currentTarget || e.target.matches?.('.composer-text, .composer-tools, .composer-tools > .grow') ? e.currentTarget.querySelector('textarea') : null);
/** 테두리 칸(.composer-card)에 펼쳐요: 보이는 칸 어디를 눌러도 글쓰기를 시작해요. 이미 쓰는 중이면 키보드가 내려갔다 올라오지 않게 초점을 그대로 둬요 */
export const writeArea = {
  onMouseDown: (e) => { if (blankOf(e)) e.preventDefault(); },
  onClick: (e) => { blankOf(e)?.focus(); },
};

/** viewport 내용에 확대 한도를 더한 값(이미 묶여 있으면 null) */
export function lockedContent(content) {
  if (content == null || /maximum-scale\s*=\s*1(?![\d.])|user-scalable\s*=\s*no/.test(content)) return null;
  return `${content}, ${FOCUS_LOCK}`;
}

/**
 * 문서에 붙여 둡니다. iOS 에서만 부르세요(다른 플랫폼은 확대하지 않아요).
 * @param {Document} doc
 * @returns {() => void} 떼기
 */
export function guardFocusZoom(doc = document) {
  const meta = doc.querySelector('meta[name="viewport"]');
  if (!meta) return () => {};
  let locked = false; // 내가 확대 한도를 붙여 둔 동안
  let watch = 0; // 잠긴 동안만 도는 점검 타이머
  // 포커스가 글 입력칸에 없거나(칸이 DOM 에서 빠져 focusout 이 안 온 경우 포함) 떨어져 나갔으면 풉니다.
  const check = () => { const a = doc.activeElement; if (!isTextField(a) || a.isConnected === false) unlock(); };
  const lock = () => {
    if (locked) return;
    const next = lockedContent(meta.getAttribute('content'));
    if (!next) return;
    locked = true;
    meta.setAttribute('content', next);
    watch = setInterval(check, 1000);
  };
  // 내가 붙인 조각만 문자열로 뺍니다(그 사이 다른 곳이 붙인 조각은 그대로 둬요). 내 조각은 늘 다른 곳 조각보다 앞에 붙어 있어요.
  const unlock = () => {
    if (!locked) return;
    locked = false;
    clearInterval(watch);
    const now = meta.getAttribute('content');
    if (now != null) meta.setAttribute('content', now.replace(/, maximum-scale=1(?![\d.])/, ''));
  };
  // 칸 위를 스쳐 넘기기만 하고 포커스가 가지 않았으면 곧 되돌려요(두 손가락 확대가 묶인 채 남지 않게).
  const onTouch = (e) => {
    if (!textFieldOf(e.target)) return;
    lock();
    setTimeout(() => { if (!isTextField(doc.activeElement)) unlock(); }, 800);
  };
  const onFocusIn = (e) => { if (isTextField(e.target)) lock(); }; // 키보드 다음 칸 이동·코드로 준 포커스
  const onFocusOut = (e) => { if (!isTextField(e.relatedTarget)) unlock(); };
  doc.addEventListener('touchstart', onTouch, { capture: true, passive: true });
  doc.addEventListener('focusin', onFocusIn, true);
  doc.addEventListener('focusout', onFocusOut, true);
  doc.addEventListener('visibilitychange', check);
  return () => {
    doc.removeEventListener('visibilitychange', check);
    doc.removeEventListener('touchstart', onTouch, { capture: true });
    doc.removeEventListener('focusin', onFocusIn, true);
    doc.removeEventListener('focusout', onFocusOut, true);
    unlock();
  };
}

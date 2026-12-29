// 창 바깥(배경)을 눌렀을 때 창을 닫을지. 입력하는 창(lockOutside)은 쓰던 글이 사라지지 않게 닫지 않습니다.
export function outsideCloses(e, lockOutside = false) {
  return e.target === e.currentTarget && !lockOutside;
}

// Esc 한 번에 닫을 하나: 메뉴·팝오버(level 1)가 열려 있으면 그것부터, 같은 층에서는 가장 나중에 열린 것.
export const escTop = (stack) => stack.reduce((top, e) => (!top || e.level >= top.level ? e : top), null);

/**
 * 창을 닫으려 할 때(바깥 누르기·Esc) 할 일. 앱 안의 창은 되도록 바깥을 누르면 닫히고, 쓰던 내용이 있으면 먼저 묻습니다.
 * - strict: 꼭 답해야 하는 창(AI 입력 요청·계획 승인·임시 비밀번호·처리 중인 확인 창). 닫지 않고 살짝 흔들어 알립니다('nudge').
 * - closable: 지금 닫을 수 있는지. onClose 가 없는 창(저장하는 중이라 닫기를 뗀 창)은 아무 일 없이 지나가지 않고 흔들어 알립니다.
 * - dirty: 쓰던 내용이 있음(창이 알린 값, 또는 입력칸·고르기 칸이 처음과 달라짐) → '닫을까요?' 확인('ask').
 * 그 밖에는 바로 닫습니다('close').
 */
export function closeIntent({ strict = false, dirty = false, closable = true } = {}) {
  if (strict || !closable) return 'nudge';
  return dirty ? 'ask' : 'close';
}

/** 창 아래쪽 오류 글의 ref: 새로 뜨면 잘리지 않게 그 자리로 굴려요(긴 창의 오류가 단추 줄 밑에 반만 걸리지 않게, MA2-06) */
export const showError = (el) => el?.scrollIntoView?.({ block: 'nearest' });

// 지켜보는 칸: 입력칸, 라디오·스위치·체크 묶음(aria-checked), 앱 고르기 칸(Select 의 data-value).
export const WATCHED = 'input, textarea, select, [role="radio"], [role="switch"], [role="checkbox"], [data-value]';
// 글을 쓰는 칸(겹쳐 뜬 칸처럼 바로 저장되는 스위치가 섞인 곳은 이것만 봅니다).
const TEXT_TYPES = new Set(['', 'text', 'email', 'url', 'tel', 'number', 'password', 'date', 'time', 'datetime-local', 'month', 'week']);
const isTextField = (el) => el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && TEXT_TYPES.has(String(el.type || '').toLowerCase()));

/**
 * 바뀌어도 "쓴 내용"이 아닌 칸인지. 닫아도 잃는 것이 없으므로 닫을 때 묻지 않습니다.
 * - 검색·거르기 칸: type=search·role=searchbox, 검색칸 묶음(.menu-search·.search-field·[role=search]) 안, 이름·안내 글에 '검색'이 든 칸
 * - data-scratch 를 붙인 칸이나 그 안(보기만 바꾸는 Seg 등)
 */
export function scratchField(el) {
  const type = String(el.type || '').toLowerCase();
  if (type === 'search' || el.getAttribute?.('role') === 'searchbox') return true;
  if (el.closest?.('[data-scratch], .menu-search, .search-field, [role="search"]')) return true;
  const name = `${el.getAttribute?.('aria-label') || ''} ${el.getAttribute?.('placeholder') || ''}`;
  return /검색|\bsearch\b/i.test(name); // hangul-ok: phase 3 (matches Korean field names)
}

/** 칸의 지금 값(비교용 글). 지켜보지 않는 칸이면 undefined. */
export function controlValue(el) {
  if (!el?.tagName) return undefined;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) {
    const type = String(el.type || '').toLowerCase();
    if (['file', 'hidden', 'button', 'submit', 'reset', 'image'].includes(type)) return undefined;
    return type === 'checkbox' || type === 'radio' ? String(!!el.checked) : String(el.value ?? '');
  }
  const role = el.getAttribute?.('role');
  if (role === 'radio' || role === 'switch' || role === 'checkbox') return String(el.getAttribute('aria-checked'));
  const v = el.getAttribute?.('data-value');
  return v === null || v === undefined ? undefined : String(v);
}

/**
 * 창 안 칸이 처음 값과 달라졌는지 지켜봅니다.
 * 칸의 "처음 값"은 사람이 그 칸을 건드리기 직전의 값입니다: 포커스가 처음 올 때(note), 그리고 사람이 누르거나 키를 칠 때마다
 * (그 입력이 값을 바꾸기 전, capture 단계) 아직 적지 않은 칸을 모두 적어 둡니다(noteAll). 그래서 입력칸 없이 상태로만 고르는 칸
 * (라디오·스위치·Select)도 잡고, 사람이 손대기 전에 프로그램이 채운 값(미리 고른 값·불러온 초안)은 고친 것으로 보지 않습니다.
 * 지금 화면에 붙어 있는 칸만 비교합니다(지운 칸·다른 단계로 넘어간 칸은 빼고). 검색칸·data-scratch 칸은 보지 않습니다(scratchField).
 * textOnly: 글 쓰는 칸만 봅니다(바로 저장되는 스위치가 섞인 겹쳐 뜬 칸).
 */
export function fieldWatch({ textOnly = false } = {}) {
  const start = new Map();
  const watch = {
    note(el) {
      if (!el || start.has(el)) return;
      if (textOnly && !isTextField(el)) return;
      const v = controlValue(el);
      if (v === undefined || scratchField(el)) return;
      start.set(el, v);
    },
    noteAll(root) {
      if (!root?.querySelectorAll) return;
      for (const el of root.querySelectorAll(WATCHED)) watch.note(el);
    },
    changed() {
      for (const [el, v] of start) if (el.isConnected && controlValue(el) !== v) return true;
      return false;
    },
  };
  return watch;
}

/**
 * el 이 맨 위에 열린 창(대화상자·전체 화면 페이지·찾기 창, aria-modal) 뒤에 가려져 있는지.
 * 창이 열려 있는 동안 그 뒤의 말풍선(Tip)이 창 위로 뜨거나, 뒤의 목록 끌기 표시가 창 위에 남지 않게 씁니다.
 * 창은 body 에 연 차례대로 붙으므로 마지막 것이 맨 위입니다. 메뉴 안(창에서 연 Select 목록 등)은 창 위에 떠 있어 가려지지 않아요.
 */
export function behindDialog(el, doc = typeof document === 'undefined' ? null : document) {
  if (!el || !doc) return false;
  if (el.closest?.('.menu, [role="menu"]')) return false;
  const open = doc.querySelectorAll('[aria-modal="true"]');
  const top = open[open.length - 1];
  return !!top && !top.contains(el);
}

import { findQueryMatch } from '../../electron/choseong.mjs';

// 메뉴 항목 사이를 키보드로 옮길 때 다음에 갈 자리. 끝에서 넘기면 반대쪽 끝으로 돌아갑니다.
// count: 항목 수, current: 지금 포커스 자리(없으면 -1), key: ArrowDown | ArrowUp | Home | End
export function nextMenuIndex(count, current, key) {
  if (!count) return -1;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key === 'ArrowDown') return current < 0 ? 0 : (current + 1) % count;
  if (key === 'ArrowUp') return current < 0 ? count - 1 : (current - 1 + count) % count;
  return current;
}

// 메뉴를 닫는 데 쓴 mousedown. 바깥 한 번 누르기는 맨 위 하나만 닫습니다: 창·겹쳐 뜬 칸 안에서 연 메뉴가 떠 있을 때
// 배경을 누르면 메뉴만 닫고, 그 아래 창(Modal)·칸(.pane-scrim 등)은 같은 누르기로 닫지 않습니다(menuDismissedBy 로 확인).
const dismissing = new WeakSet();
/** 이 mousedown 이 떠 있던 메뉴를 닫았는지(창·칸의 바깥 누르기 처리에서 봅니다). */
export const menuDismissedBy = (event) => !!event && typeof event === 'object' && dismissing.has(event);

// 메뉴가 열려 있는 동안에만 연결합니다. 가상 좌표를 기준으로 여는 우클릭 메뉴에는 트리거가 없습니다.
// keep: 눌러도 메뉴를 닫지 않을 바깥 자리의 선택자(예: 접속자 목록의 실패를 알리는 앱 맨 위 안내 띠 '.app-notice' 의 ↻).
export function listenForMenuDismissal(menu, anchor, close, root = window, keep = '') {
  const trigger = anchor?.matches?.('button, [role="button"]') ? anchor : null;
  const outside = event => {
    if (menu.contains(event.target) || anchor?.contains?.(event.target)) return;
    if (keep && event.target?.closest?.(keep)) return;
    // 이 메뉴의 항목에서 옆으로 펼친 작은 메뉴(data-sub, ui.jsx Menu sub) 안을 누른 것은 바깥이 아니에요.
    const sub = event.target?.closest?.('.menu[data-sub]');
    if (sub && !menu.matches?.('[data-sub]')) return;
    dismissing.add(event); close();
  };
  const toggleOff = event => {
    if (event.button !== 0 || event.target.closest?.('button, [role="button"]') !== trigger) return;
    // click을 열기 핸들러보다 먼저 처리해 닫힌 메뉴가 같은 입력으로 다시 열리지 않게 합니다.
    event.preventDefault();
    event.stopPropagation();
    close();
  };
  const capture = { capture: true };
  root.addEventListener('mousedown', outside, capture);
  trigger?.addEventListener('click', toggleOff, capture);
  return () => {
    root.removeEventListener('mousedown', outside, capture);
    trigger?.removeEventListener('click', toggleOff, capture);
  };
}

// 메뉴에서 글자 하나를 치면 그 글자로 시작하는 다음 항목으로 갑니다(지금 자리 다음부터 한 바퀴 찾음).
// 한글은 초성으로도 맞춥니다(ㄱ → 가·결재…, electron/choseong.mjs 와 같은 규칙). 영문은 대소문자를 가리지 않습니다.
// labels: 항목 이름들, current: 지금 자리(없으면 -1), ch: 친 글자(e.key). 글자 하나가 아니거나 맞는 항목이 없으면 -1.
export function typeaheadIndex(labels, current, ch) {
  const want = String(ch || '');
  if ([...want].length !== 1 || !want.trim()) return -1;
  const n = labels.length;
  for (let step = 1; step <= n; step += 1) {
    const i = (current + step + n) % n;
    const first = [...String(labels[i] || '').normalize('NFC').trim()][0];
    if (first && findQueryMatch(first, want)) return i;
  }
  return -1;
}

// 라디오 묶음(role="radiogroup")에서 방향키로 옮길 칸. ←↑ 이전, →↓ 다음(끝에서는 반대쪽 끝으로), Home·End 처음·끝. 꺼진 칸은 건너뜁니다.
// disabled: 칸마다 꺼졌는지, current: 지금 칸. 다루지 않는 키이거나 갈 칸이 없으면 -1.
export function nextRadioIndex(disabled, current, key) {
  const n = disabled.length;
  const on = (i) => !disabled[i];
  if (key === 'Home') return disabled.findIndex((d) => !d);
  if (key === 'End') return disabled.findLastIndex((d) => !d);
  const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[key];
  if (!step || !n) return -1;
  for (let k = 1; k <= n; k += 1) {
    const i = (((current + step * k) % n) + n) % n;
    if (on(i)) return i;
  }
  return -1;
}

// 라디오 묶음에서 Tab 으로 설 칸 하나: 고른 칸, 고른 칸이 없거나 꺼졌으면 처음 켜진 칸(나머지 칸은 tabIndex -1).
export function radioTabStop(checked, disabled = []) {
  const i = checked.findIndex((c, k) => c && !disabled[k]);
  return i >= 0 ? i : checked.findIndex((_, k) => !disabled[k]);
}

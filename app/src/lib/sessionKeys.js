// code는 한글 입력기나 키보드 배열에 따라 달라지는 key 대신 물리 키를 식별합니다.
export function sessionKey(e) {
  if (e.isComposing || e.keyCode === 229) return null;
  const { code, metaKey: cmd, shiftKey: shift, altKey: alt, ctrlKey: ctrl } = e;
  if (ctrl && !cmd && !alt && code === 'Tab') return shift ? 'previous' : 'next';
  if (!cmd || ctrl) return null;
  if (!alt && !shift) {
    if (/^Digit[1-9]$/.test(code)) return 'tab' + code.slice(-1);
    return { KeyP:'switch', KeyT:'new', KeyW:'close', KeyD:'columns' }[code] || null;
  }
  if (shift && !alt) return { BracketLeft:'previous', BracketRight:'next', KeyD:'rows', KeyT:'reopen', Enter:'zoom' }[code] || null;
  if (alt && shift) return {
    ArrowLeft:'swap-left', ArrowRight:'swap-right', ArrowUp:'swap-up', ArrowDown:'swap-down',
    BracketLeft:'move-prev', BracketRight:'move-next',
  }[code] || (code === 'Slash' ? 'help' : null);
  if (alt && !shift) return {
    ArrowLeft:'left', ArrowRight:'right', ArrowUp:'up', ArrowDown:'down',
    BracketLeft:'shrink', BracketRight:'grow', Digit0:'equalize', Enter:'unsplit', KeyT:'shell', KeyY:'next-request', KeyU:'next-unread',
  }[code] || null;
  return null;
}

// 대화 보기의 탭·분할(components/ChatDesk.jsx)도 같은 키를 씁니다. ⌘1~9 는 포커스 칸의 n번째 탭이에요.
export const CHAT_TAB_SHORTCUTS = [
  ['⌘W', '현재 작업 탭 닫기 · 탭이 없으면 창 닫기'], ['⌘⇧T', '닫은 작업 탭 다시 열기'], ['⌘1 … ⌘9', '번호로 탭 선택'], ['⌃Tab / ⌃⇧Tab', '다음 탭 / 이전 탭'], ['⌘⇧[ / ⌘⇧]', '이전 탭 / 다음 탭'],
  ['⌘D / ⌘⇧D', '작업 칸 좌우 분할 / 상하 분할'], ['⌘⌥← → ↑ ↓', '옆 칸으로 이동'], ['⌘⌥⇧← → ↑ ↓', '현재 탭을 옆 칸으로 옮기기'],
  ['⌘⌥⇧[ / ]', '현재 탭을 한 자리 옮기기'], ['⌘⌥[ / ⌘⌥]', '현재 칸 줄이기 / 늘리기'], ['⌘⌥0', '현재 분할을 같은 크기로'],
  ['⌘⇧Enter', '현재 칸 확대 / 원래 분할로'], ['⌘⌥Enter', '분할 해제'],
];

export const SESSION_SHORTCUTS = [
  ['⌘F', '현재 작업 또는 터미널에서 찾기'], ['⌘↑ / ⌘↓', '셸 출력의 처음 / 끝'], ['⌘G / ⌘⇧G', '터미널 찾기 다음 / 이전 결과'],
  ['⌘P', '작업으로 이동'], ['⌘⇧J', '터미널로 보기 / 대화형으로 보기'], ['⌘T', '새 탭'], ['⌘⇧T', '닫은 탭 다시 열기'], ['⌘W', '현재 탭 닫기 · 탭이 없으면 창 닫기'], ['⌘1 … ⌘9', '번호로 탭 선택'],
  ['⌃Tab / ⌃⇧Tab', '다음 탭 / 이전 탭'], ['⌘⇧[ / ⌘⇧]', '이전 탭 / 다음 탭'],
  ['⌘D / ⌘⇧D', '현재 칸 좌우 분할 / 상하 분할'], ['⌘⌥← → ↑ ↓', '인접한 칸에 입력'],
  ['⌘⌥⇧← → ↑ ↓', '현재 탭을 인접한 칸과 바꾸기'],
  ['⌘⌥⇧[ / ]', '현재 탭을 한 자리 옮기기'],
  ['⌘⌥[ / ⌘⌥]', '현재 칸 줄이기 / 늘리기'], ['⌘⌥0', '현재 분할을 같은 크기로'],
  ['⌘⇧Enter', '현재 칸 확대 / 원래 분할로 돌아가기'], ['⌘⌥Enter', '분할 해제(현재 칸만 남기기)'], ['⌘⌥T', '셸 탭 열기'], ['⌘⌥Y', '답을 기다리는 다음 요청'], ['⌘⌥U', '다음 새 답변'], ['⌘⌥⇧/', '작업 단축키 보기'],
];

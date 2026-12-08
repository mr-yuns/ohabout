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
    BracketLeft:'shrink', BracketRight:'grow', Digit0:'equalize', Enter:'unsplit', KeyT:'shell', KeyY:'next-request', KeyU:'next-unread', KeyB:'review',
  }[code] || null;
  return null;
}

import { t } from '../../core/i18n/index.mjs';

// 단축키 줄의 설명은 읽을 때 번역해요(언어를 바꾸면 바로 따라감): [키, 설명] 모양은 그대로예요.
const rows = (prefix, list) => list.map(([keys, name]) => {
  const row = [keys, ''];
  Object.defineProperty(row, 1, { enumerable: true, get: () => t(`${prefix}.${name}`) });
  return row;
});

// 대화 보기의 탭·분할(components/ChatDesk.jsx)도 같은 키를 씁니다. ⌘1~9 는 포커스 칸의 n번째 탭이에요.
export const CHAT_TAB_SHORTCUTS = rows('session.keys.chat', [
  ['⌘W', 'close'], ['⌘⇧T', 'reopen'], ['⌘1 … ⌘9', 'number'], ['⌃Tab / ⌃⇧Tab', 'nextPrev'], ['⌘⇧[ / ⌘⇧]', 'prevNext'],
  ['⌘D / ⌘⇧D', 'split'], ['⌘⌥← → ↑ ↓', 'focus'], ['⌘⌥⇧← → ↑ ↓', 'moveAside'],
  ['⌘⌥⇧[ / ]', 'moveOne'], ['⌘⌥[ / ⌘⌥]', 'resize'], ['⌘⌥0', 'equalize'],
  ['⌘⇧Enter', 'zoom'], ['⌘⌥Enter', 'unsplit'],
]);

export const SESSION_SHORTCUTS = rows('session.keys.desk', [
  ['⌘F', 'find'], ['⌘↑ / ⌘↓', 'shellEnds'], ['⌘G / ⌘⇧G', 'termFind'],
  ['⌘P', 'goTo'], ['⌘⇧J', 'view'], ['⌘T', 'newTab'], ['⌘⇧T', 'reopen'], ['⌘W', 'close'], ['⌘1 … ⌘9', 'number'],
  ['⌃Tab / ⌃⇧Tab', 'nextPrev'], ['⌘⇧[ / ⌘⇧]', 'prevNext'],
  ['⌘D / ⌘⇧D', 'split'], ['⌘⌥← → ↑ ↓', 'focus'],
  ['⌘⌥⇧← → ↑ ↓', 'swap'],
  ['⌘⌥⇧[ / ]', 'moveOne'],
  ['⌘⌥[ / ⌘⌥]', 'resize'], ['⌘⌥0', 'equalize'],
  ['⌘⇧Enter', 'zoom'], ['⌘⌥Enter', 'unsplit'], ['⌘⌥T', 'shell'], ['⌘⌥Y', 'nextRequest'], ['⌘⌥U', 'nextReply'], ['⌘⌥B', 'review'], ['⌘⌥⇧/', 'help'],
]);

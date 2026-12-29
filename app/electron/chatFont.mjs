// 대화의 기본 본문은 14px입니다. 한 번 누를 때 1px씩 바꿉니다.
export const DEFAULT_CHAT_FONT = 14;
const MIN_FONT = 10;
const MAX_FONT = 28;

export function chatFontSize(value) {
  const size = Number(value);
  return Number.isInteger(size) && size >= MIN_FONT && size <= MAX_FONT ? size : DEFAULT_CHAT_FONT;
}

export function chatFontPercent(size) {
  return Math.round(size * 100 / DEFAULT_CHAT_FONT);
}

export function nextChatFont(value, command) {
  const size = chatFontSize(value);
  if (command === 'chatFontUp') return Math.min(MAX_FONT, size + 1);
  if (command === 'chatFontDown') return Math.max(MIN_FONT, size - 1);
  if (command === 'chatFontReset') return DEFAULT_CHAT_FONT;
  return size;
}

// Electron 메뉴 accelerator가 잡지 않는 ⌘= 및 숫자패드 키도 같은 동작에 연결합니다.
export function chatFontShortcut(input, platform) {
  if (input.type !== 'keyDown' || input.alt || input.isComposing) return null;
  if (platform === 'darwin' ? !input.meta || input.control : !input.control || input.meta) return null;
  if (input.key === '+' || input.key === '=' || input.code === 'NumpadAdd') return 'chatFontUp';
  if (input.shift) return null;
  if (input.key === '-' || input.code === 'NumpadSubtract') return 'chatFontDown';
  if (input.key === '0') return 'chatFontReset';
  return null;
}

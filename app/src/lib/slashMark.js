// 입력칸에 쓴 스킬·MCP 를 "그림 + 이름"으로 보이게 하는 자리(순수 함수, components/ComposerToken.jsx).
// 입력칸(textarea)은 그림을 담을 수 없어서, 보이는 값에서만 이름 앞의 "/"를 폭이 넓은 빈 글자 하나(MARK)로 바꾸고 뒤 층이 그 자리에 그림을 그려요.
// 글자 수가 같아 글의 자리가 그대로 맞고, 입력칸에서 읽은 값은 늘 plainMarks 로 되돌려요. 보내는 글·초안·기록에는 "/이름"만 있어요.
import { nameDone } from './agentSlash.js';

export const MARK = '\ue0f1';
export const MARK_FAMILY = 'OhAbout Mark';
// 글자 하나뿐인 글꼴(폭 1.25em, 그림 없음). 만드는 법: scripts/mark-font.mjs
export const MARK_FONT = 'AAEAAAAKAIAAAwAgT1MvMjITTvMAAACsAAAAYGNtYXAADOEkAAABDAAAACxnbHlmAAAAAAAAATgAAAAEaGVhZF8WQOUAAAE8AAAANmhoZWEDIgQdAAABdAAAACRobXR4CcQAAAAAAZgAAAAIbG9jYQAAAAAAAAGgAAAABm1heHAAAwACAAABqAAAACBuYW1lDW8kwwAAAcgAAADQcG9zdAADAAAAAAKYAAAAIAAEBOIBkAAFAAACigJYAAAASwKKAlgAAAFeADIBLAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAABPSEFCAEDg8eDxAyD/OAAAAyAAyAAAAAEAAAAAAfQCvAAAACAAAQAAAAEAAwABAAAADAAEACAAAAAEAAQAAQAA4PH//wAA4PH//x8QAAEAAAAAAAAAAAABAAAAAQAATnVoh18PPPUAAwPoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAACAAAAAAAAAAEAAAMg/zgAAATiAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAACBOIAAATiAAAAAAAAAAAAAAABAAAAAgAAAAAAAAAAAAIAAAAAAAAAAAAAAAAAAAAAAAAABgBOAAMAAQQJAAEAGAAAAAMAAQQJAAIADgAYAAMAAQQJAAMAGAAmAAMAAQQJAAQAGAA+AAMAAQQJAAUAFgBWAAMAAQQJAAYAFgBsAE8AaABBAGIAbwB1AHQAIABNAGEAcgBrAFIAZQBnAHUAbABhAHIATwBoAEEAYgBvAHUAdAAgAE0AYQByAGsATwBoAEEAYgBvAHUAdAAgAE0AYQByAGsAVgBlAHIAcwBpAG8AbgAgADEALgAwAE8AaABBAGIAbwB1AHQATQBhAHIAawADAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

/** 입력칸에서 읽은 값 → 우리 글 */
export const plainMarks = (value) => String(value ?? '').replaceAll(MARK, '/');

/** 이름 앞에 그림을 둘 것(명령은 "/이름" 그대로) */
export const pictured = (text, tokens) => tokens.filter((x) => x.kind !== 'command' && text[x.start] === '/' && nameDone(text, x.end));

/** 우리 글 → 입력칸에 보일 값 */
export function showMarks(text, tokens) {
  let out = '', at = 0;
  for (const x of pictured(text, tokens)) { out += text.slice(at, x.start) + MARK; at = x.start + 1; }
  return at ? out + text.slice(at) : text;
}

/** 쓰는 중인 칸에 보일 값: want(showMarks) 그대로인데, 지금 치고 있는 이름(커서가 그 끝)은 다 친 뒤에 바꿔요. value: 칸의 지금 값 */
export function markedAt(want, tokens, value, caret) {
  const x = tokens.find((k) => k.end === caret);
  return x && value[x.start] === '/' && want[x.start] === MARK ? `${want.slice(0, x.start)}/${want.slice(x.start + 1)}` : want;
}

/** 커서 바로 앞이 그림과 함께 보이는 이름이면 그 이름(한 덩어리로 지울 것), 아니면 null. value: 칸의 지금 값 */
export const markBefore = (value, tokens, caret) => tokens.find((x) => x.end === caret && value[x.start] === MARK) || null;

/** 그 글꼴을 이 창에 한 번 실어요(파일이 아니라 바이트라 콘텐츠 보안 정책과 상관없어요) */
let loaded = false;
export function loadMarkFont(doc = globalThis.document) {
  const Face = globalThis.FontFace;
  if (loaded || !doc?.fonts?.add || typeof Face !== 'function') return;
  loaded = true;
  doc.fonts.add(new Face(MARK_FAMILY, Uint8Array.from(atob(MARK_FONT), (c) => c.charCodeAt(0)).buffer, { unicodeRange: 'U+E0F1' }));
}

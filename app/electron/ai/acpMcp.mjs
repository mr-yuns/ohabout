// ACP 묻기의 ohabout 도구 가르기(DESIGN §4.5): 에이전트가 알린 도구 호출·권한 요청이 ohabout MCP 도구인지 보고, 허용할 답을 골라요.
// 이름만 보고 믿지 않아요. 부르는 쪽(acp.mjs 의 turn)이 끝난 호출을 세션 장부(ledger.claim)와 맞춰, 서버에 닿지 않은 흉내 이름이면 끊어요.
// Electron 을 쓰지 않는 순수 모듈이에요(시험: test/acpMcp.test.mjs).

/** ohabout 도구로 볼 수 있는 ACP 도구 종류(kind). 명령 실행·파일 수정·웹 읽기 등은 이름이 같아도 ohabout 도구가 아니에요. */
export const OHABOUT_KINDS = new Set(['', 'other', 'read', 'search']);

/**
 * 도구 호출(알림·권한 요청의 toolCall, 앞선 알림과 합친 것)이 ohabout 도구면 그 이름, 아니면 ''.
 * title·name 에 도구 이름이 낱말로 들어 있어야 해요(앞은 처음·낱말 아닌 글자·"ohabout__", 뒤는 낱말 글자가 아님).
 */
export function ohaboutToolOf(call, names) {
  if (!OHABOUT_KINDS.has(call?.kind ?? '')) return '';
  const re = new RegExp(`(?:^|[^A-Za-z0-9_]|ohabout__)(${names.join('|')})(?![A-Za-z0-9_])`);
  for (const field of [call?.title, call?.name]) {
    const m = typeof field === 'string' ? re.exec(field) : null;
    if (m?.[1]) return m[1];
  }
  return '';
}

/** 권한 요청의 보기에서 허용 답: 첫 allow_once, 없으면 첫 allow_always, 없으면 '' */
export function allowOption(options) {
  const list = Array.isArray(options) ? options : [];
  const pick = (kind) => list.find((o) => o?.kind === kind)?.optionId;
  return String(pick('allow_once') ?? pick('allow_always') ?? '');
}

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

const SERVER_WORD = /(?:^|[^A-Za-z0-9])ohabout(?![A-Za-z0-9])/i; // mcp__ohabout__x · ohabout/x · x (ohabout MCP Server)
const WEB = /https?:\/\//i;

/**
 * 한 차례의 도구 호출을 번호마다 모아 ohabout 도구인지 가려요. 받은 kind 는 모두 기억해서, 한 번이라도 ohabout 종류가 아니었으면 끝까지 아니에요
 * (나중 알림·권한 요청의 kind 로 덮어쓰지 못해요). title·name 은 마지막 것을 써요(갱신 알림에는 빠져 와요). rawInput 은 보지 않아요.
 *  · note(id, u): 도구 알림 → 끊지 않고 끝날 때 장부와 맞출 ohabout 도구 이름(아니면 ''). 웹 주소·위치가 든 호출은 아니에요.
 *  · permit(id, toolCall): 권한 요청 → 묻지 않고 허용할 ohabout 도구 이름. 서버 이름(ohabout)과 도구 이름이 같은 칸에 함께 들어 있고,
 *    title·name 에 웹 주소가 없고, 위치(locations)가 한 번도 없었을 때만이에요. 아니면 ''.
 *  · refuse(id): 허용하지 않은 호출. 뒤따르는 알림도 ohabout 도구로 보지 않아요.
 */
export function ohaboutCalls(names) {
  const calls = new Map();
  const take = (id, u) => {
    const c = calls.get(id) || { kinds: [], title: undefined, name: undefined, located: false, refused: false };
    if (u?.kind !== undefined && u?.kind !== null) c.kinds.push(String(u.kind));
    for (const f of ['title', 'name']) if (typeof u?.[f] === 'string') c[f] = u[f];
    if (Array.isArray(u?.locations) ? u.locations.length : u?.locations) c.located = true;
    if (id) calls.set(id, c);
    return c;
  };
  const fieldsOf = (c) => [c.title, c.name].filter((f) => typeof f === 'string');
  const eligible = (c) => !c.refused && !c.located && c.kinds.every((k) => OHABOUT_KINDS.has(k)) && !fieldsOf(c).some((f) => WEB.test(f));
  return {
    note(id, u) {
      const c = take(id, u);
      return eligible(c) ? ohaboutToolOf({ title: c.title, name: c.name }, names) : '';
    },
    permit(id, call) {
      const c = take(id, call);
      if (!eligible(c)) return '';
      for (const f of fieldsOf(c)) {
        const name = SERVER_WORD.test(f) ? ohaboutToolOf({ title: f }, names) : '';
        if (name) return name;
      }
      return '';
    },
    refuse(id) { take(id, null).refused = true; },
  };
}

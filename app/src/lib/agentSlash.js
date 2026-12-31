// 에이전트에게 글을 쓰는 입력칸(Mac·폰)의 "/" 목록: 커서 앞의 "/이름"을 알아보고, 고른 것을 글에 넣는 순수 함수.
// 글 맨 앞이면 모든 명령을, 글 중간(빈칸·줄바꿈 뒤)이면 거기서도 되는 것만 보여요: 스킬, MCP 서버, 쓰던 글을 건드리지 않고 바로 하는 앱 명령.
// 어느 AI 든 "/" 하나로 불러요(D-76). Codex 가 알아듣는 모양으로는 보낼 때 앱이 바꿔요. 채널 명령(/질문·게임)은 slash.js 예요. // hangul-ok: comment
const NAME_MAX = 200;
const SPACE = /\s/;
// 쓰던 글을 그대로 두고 바로 할 수 있는 앱 명령(aiCommands.mjs APP_COMMANDS 의 act)
const MID_ACTS = new Set(['model', 'mode', 'effort', 'fast', 'plan', 'status', 'memory', 'mcp', 'tasks']);

/**
 * 커서 바로 앞에서 "/이름"을 치는 중인지 봐요.
 * 경로("/usr/bin")처럼 "/"가 또 나오면 명령이 아니에요.
 * @returns {{ query: string, start: number, end: number, lead: boolean } | null} lead: 글 맨 앞이면 참
 */
export function agentSlashAt(text, caret) {
  const src = String(text || '');
  const end = Math.max(0, Math.min(caret ?? src.length, src.length));
  let start = end;
  while (start > 0 && end - start <= NAME_MAX && !SPACE.test(src[start - 1])) start -= 1;
  if (start === end || end - start > NAME_MAX || src[start] !== '/') return null;
  const query = src.slice(start + 1, end);
  if (query.includes('/')) return null;
  return { query, start, end, lead: start === 0 };
}

/** 글 어디서나 이름으로 부를 수 있는 것: 도구 화면에서 더한 도구, 스킬, MCP 서버 */
const callable = (i) => i.group === 'skill' || i.group === 'tool' || i.kind === 'server';

/** 그 자리에서 되는 것만: 글 중간이면 도구·스킬·MCP 서버, 그다음 바로 하는 앱 명령(글을 쓰다 부르는 것은 거의 스킬이에요) */
export function slashItemsAt(items, at) {
  if (!at) return [];
  const list = items || [];
  if (at.lead) return list;
  return [...list.filter(callable), ...list.filter((i) => i.kind === 'app' && MID_ACTS.has(i.act))];
}

/**
 * 치던 "/이름" 자리를 고른 것으로 바꿔요. put 이 비면(앱 명령) 그 글자만 지워요.
 * 뒤에 이어지는 이름 글자(커서가 이름 가운데 있을 때)도 함께 바꾸고, 빈칸은 겹치지 않게 해요.
 * @returns {{ text: string, caret: number }}
 */
export function replaceSlash(text, at, put = '') {
  const src = String(text || '');
  let to = at.end;
  while (to < src.length && !SPACE.test(src[to])) to += 1;
  const head = src.slice(0, at.start);
  const tail = src.slice(to).replace(/^[ \t]+/, '');
  const word = put.trimEnd();
  const mid = word ? `${word} ` : '';
  return { text: head + mid + tail, caret: head.length + mid.length };
}

const ASCII = /[\x21-\x7e]$/;
// 이름 뒤에 더 붙은 것을 떼어 봐요: 문장 부호, 영문 이름 뒤의 조사("/review로")
const trims = (word) => [word, word.replace(/[.,!?:;)]+$/, ''), /^[\x21-\x7e]*/.exec(word)[0].replace(/[.,!?:;)]+$/, '')];
/**
 * 글에 "/이름"으로 적힌 스킬과 MCP 서버의 자리(앞에서부터). 맨 앞이거나 빈칸 뒤에 있는 것만 보고, 경로("/usr/bin")는 아니에요.
 * @returns {Array<{ start: number, end: number, item: object }>}
 */
export function slashNamesIn(text, items) {
  const names = new Map(), spaced = [];
  for (const i of items || []) {
    if (!i?.name || !callable(i)) continue;
    if (SPACE.test(i.name)) spaced.push(i); // 빈칸이 든 서버 이름
    else if (!names.has(i.name)) names.set(i.name, i);
  }
  const out = [], src = String(text || '');
  if (!names.size && !spaced.length) return out;
  for (const m of src.matchAll(/(?<!\S)\/\S+/g)) {
    if (m.index < (out.at(-1)?.end ?? 0)) continue;
    const long = spaced.find((i) => src.startsWith(i.name, m.index + 1) && !/[A-Za-z0-9_]/.test(src[m.index + 1 + i.name.length] || ''));
    const word = m[0].slice(1);
    const name = long ? '' : word.length > NAME_MAX + 20 ? '' : trims(word).find((w) => names.has(w));
    const item = long || (name && names.get(name));
    if (item) out.push({ start: m.index, end: m.index + 1 + item.name.length, item });
  }
  return out;
}

/** 이름 끝이 한글이면 아직 조합 중일 수 있어요(그림으로 바꾸면 치던 글자가 끊겨요) */
export const nameDone = (text, end) => ASCII.test(text[end - 1]) || end < text.length;

/** 글에 적힌 스킬들(보낼 때 Codex 에 스킬로 함께 넘김). 같은 이름은 한 번만 */
export const skillsIn = (text, items) => [...new Map(slashNamesIn(text, items).filter((x) => x.item.group === 'skill').map((x) => [x.item.name, x.item])).values()];

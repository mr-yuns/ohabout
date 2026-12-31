// 에이전트에게 쓰는 입력칸의 "/" 목록에서 고르기(순수 함수, components/AgentSlash.jsx·AiChat.jsx). 자리 찾기와 바꾸기는 agentSlash.js 예요.
import { filterSlashItems, mcpFillText } from '../../electron/aiCommands.mjs';
import { replaceSlash, slashItemsAt } from './agentSlash.js';

const ROWS_MAX = 300; // 스킬을 많이 둔 사람도 목록에서 끝까지 볼 수 있게(폰과 같음)

const GROUPS = ['tool', 'ohabout', 'skill', 'command', 'mcp']; // 목록의 묶음 차례(Mac·폰)
const low = (s) => String(s || '').toLowerCase().normalize('NFKD');
/** 친 글자로 거른 줄들을 묶음 차례로. 이름이 똑같은 것이 든 묶음, 그 글자로 시작하는 것이 든 묶음이 먼저예요("/review"를 치면 code-review 스킬보다 명령이 앞) */
export function slashSorted(items, query, limit = ROWS_MAX) {
  // 도구에서 온 줄은 사람이 읽는 이름(Figma)으로도 찾아요
  const rows = items.map((i) => (i.tool || i.title ? { ...i, aliases: [...(i.aliases || []), i.title, i.tool?.title].filter(Boolean), from: i } : i));
  const found = filterSlashItems(rows, query, Infinity);
  const q = low(query), best = new Map();
  for (const i of found) {
    const names = [i.name, ...(i.aliases || [])].map(low);
    const score = !q ? 0 : names.includes(q) ? 0 : names.some((n) => n.split(/[:_]+/).some((part) => part.startsWith(q)) || n.startsWith(q)) ? 1 : 2;
    best.set(i.group, Math.min(best.get(i.group) ?? 2, score));
  }
  const at = (g) => { const n = GROUPS.indexOf(g); return n < 0 ? GROUPS.length : n; };
  return found.map((i, n) => [i, n]).sort(([a, x], [b, y]) => best.get(a.group) - best.get(b.group) || at(a.group) - at(b.group) || x - y).slice(0, limit).map(([i]) => i.from || i);
}
/** 줄에 보일 이름: 도구는 사람이 읽는 이름, 스킬은 앞의 꾸러미 이름을 뺀 이름, 명령은 "/이름" */
export const slashTitle = (i) => (i.group === 'tool' ? i.tool?.title || i.name : i.kind === 'server' ? i.title || i.name : i.group === 'skill' ? i.title || (i.tool ? i.name.replace(/^[^:]+:/, '') : i.name) : `/${i.name}`);

/** 그 자리에서 친 글자에 맞는 것들 */
export const slashShown = (items, at) => (at ? slashSorted(slashItemsAt(items, at), at.query) : []);

/**
 * 목록을 열지. 아직 읽는 중(loading)이면 "확인하는 중"만이라도 보이는데, 글 중간에서는 경로를 치는 것일 수 있어 막 친 때("/"만)만 그래요.
 */
export const slashOpens = (at, shown, loading) => !!at && (shown.length > 0 || (loading && (at.lead || !at.query)));

/** 명령·스킬·MCP 를 골랐을 때의 글과 커서: 치던 자리만 바뀌어요. items: 그 자리의 목록 */
export function pickSlash(text, at, item, items = []) {
  const word = item.kind === 'server' ? mcpFillText(item.name, { lead: at.start === 0, items }) : `/${item.name}`;
  return replaceSlash(text, at, word);
}

const VALUES = { effort: /^(low|medium|high|xhigh|max)$/i, fast: /^(on|off)$/i };
/**
 * 앱 명령을 골랐을 때: 뒤에 쓴 글이 그 명령의 값이면 함께 쓰고(args), 아니면 입력칸에 그대로 남겨요(text).
 * 글 중간에서 고르면 늘 치던 글자만 지워요.
 * @returns {{ args: string, text: string, caret: number }}
 */
export function pickApp(text, at, item) {
  const left = replaceSlash(text, at);
  const args = left.text.trim();
  const takes = at.lead && (!!item.op || item.act === 'side' || !!VALUES[item.act]?.test(args));
  return takes ? { args, text: '', caret: 0 } : { args: '', ...left };
}

/**
 * Esc 로 닫은 "/" 자리(없으면 -1)를 고친 글에서 다시 찾아요: 앞의 글을 고쳐 밀렸으면 따라가고, 그 글자를 지웠으면 잊어요.
 */
export function keepSlashOff(off, before, after) {
  if (off < 0) return -1;
  if (after[off] === '/' && after.slice(0, off) === before.slice(0, off)) return off;
  const moved = off + after.length - before.length;
  return moved >= 0 && after[moved] === '/' && after.slice(moved) === before.slice(off) ? moved : -1;
}

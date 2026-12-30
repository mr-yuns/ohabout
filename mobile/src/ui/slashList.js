// 폰 에이전트 입력칸의 "/" 목록에서 쓰는 순수 함수(SlashPicks.jsx). "/"를 알아보고 글을 바꾸는 것은 Mac 과 같은 @app/lib/agentSlash.js.
import { filterSlashItems, mcpFillText } from '../../../app/electron/aiCommands.mjs';
import { replaceSlash, slashItemsAt } from '@app/lib/agentSlash.js';

/** 이 자리에서 되는 것만: 앱 명령은 폰에 그 화면이 있거나(acts 의 이름) 바로 보낼 수 있는 것(ops)만 남겨요. 플랫폼의 명령·스킬·MCP 는 모두 */
export const phoneItems = (items, { acts = {}, ops = [] } = {}) => (items || []).filter((i) => i.kind !== 'app' || (i.act ? typeof acts[i.act] === 'function' : ops.includes(i.op)));

const ROWS_MAX = 300; // 스킬이 많아도 뒤의 MCP 서버까지 굴려서 볼 수 있게
/** 지금 친 "/글자"에 맞는 줄 */
export const slashRows = (items, at, can) => (at && items ? filterSlashItems(slashItemsAt(phoneItems(items, can), at), at.query, ROWS_MAX) : []);

export const slashLabel = (i) => (i.kind === 'server' ? i.name : `/${i.name}`);

/**
 * 고른 줄이 할 일 → { text, caret, act?, send? }: 치던 글자를 바꾼 글과 커서, 바로 할 앱 명령(act)이나 바로 보낼 말(send).
 * 이어 쓸 것이 있는 명령·스킬은 "/이름 "을, MCP 서버는 그 서버를 쓰라는 말을 채워요. sends: 바로 보낼 수 있는 입력칸인지(새 작업 시트는 채우기만) · items: 그 자리의 목록
 */
export function slashPick(text, at, item, { sends = false, items = [] } = {}) {
  if (item.kind === 'server') return replaceSlash(text, at, mcpFillText(item.name, { lead: at.start === 0, items }));
  if (item.kind === 'app' && item.act) return { ...replaceSlash(text, at), act: item.act };
  if (item.kind === 'app' && sends && !item.hint) return { ...replaceSlash(text, at), send: `/${item.name}` };
  return replaceSlash(text, at, `/${item.name}`);
}

/** @파일 후보 한 줄: 이름(폴더면 끝에 /)과 들어 있는 폴더 */
export function fileRow({ path, dir }) {
  const p = String(path || '').replace(/\/+$/, ''), cut = p.lastIndexOf('/');
  return { name: `${p.slice(cut + 1)}${dir ? '/' : ''}`, at: cut > 0 ? p.slice(0, cut) : '' };
}

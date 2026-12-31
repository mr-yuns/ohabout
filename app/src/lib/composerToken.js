// 입력칸에 쓴 스킬·명령·MCP 를 알아보는 순수 함수(2026-12-18 소유자 요청: 다른 앱처럼 쓴 것이 보이게).
// 글은 그대로 두고(보내는 값·초안·기록 그대로), 입력칸 뒤 층(ComposerToken)이 그 자리만 그림과 색으로 그려요.
import { findRunnable } from '../../electron/aiCommands.mjs';
import { slashNamesIn } from './agentSlash.js';

/**
 * 글 맨 앞의 명령(뒤에 띄어쓰기나 끝): 플랫폼의 명령, 또는 이어 칠 글을 받는 앱 명령(kind 'app').
 * @returns {{ start: number, end: number, kind: 'command' } | null}
 */
function leadCommand(text, items) {
  const m = /^\/([^\s/]+)(?=\s|$)/.exec(text);
  const hit = m && (findRunnable(items, m[1]) || items.find((i) => i.kind === 'app' && i.name === m[1]));
  if (!hit || ((hit.kind === 'skill' || hit.group === 'skill' || hit.tool) && hit.name === m[1])) return null; // 스킬은 아래에서 그림과 함께
  return { start: 0, end: m[0].length, kind: 'command' };
}

/**
 * 글 맨 앞의 명령과, 글 어디든 적힌 스킬·MCP 서버를 모두 찾습니다(앞에서부터, 겹치지 않게).
 * @returns {Array<{ start: number, end: number, kind: 'skill'|'command'|'mcp', tool?: string }>} tool: 도구 화면에서 더한 도구면 그 key(로고를 그려요)
 */
export function composerTokens(text, items) {
  const s = String(text || '');
  if (!s.includes('/') || !Array.isArray(items) || !items.length) return [];
  const lead = leadCommand(s, items);
  const rest = slashNamesIn(s, items).filter((x) => !lead || x.start > 0).map(({ start, end, item }) => ({ start, end, kind: item.kind === 'server' ? 'mcp' : 'skill', ...(item.tool?.key ? { tool: item.tool.key } : {}) }));
  return lead ? [lead, ...rest] : rest;
}

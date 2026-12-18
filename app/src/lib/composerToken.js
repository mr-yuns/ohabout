// 입력칸 맨 앞의 스킬·명령·MCP 를 알아보는 순수 함수(2026-12-18 소유자 요청: 다른 앱처럼 쓴 것이 보이게).
// 글은 그대로 두고(보내는 값·초안·기록 그대로), 입력칸 뒤 층(ComposerToken)이 그 자리만 칩처럼 칠해요.
import { findRunnable, mcpFillText } from '../../electron/aiCommands.mjs';

/**
 * 입력칸 글의 맨 앞에서 고를 수 있는 목록에 있는 것을 찾습니다.
 * - "/이름"(뒤에 띄어쓰기나 끝): 스킬·명령(findRunnable), 또는 이어 칠 글을 받는 앱 명령(kind 'app')
 * - MCP 서버를 고르면 채우는 글(mcpFillText): 그 서버 이름 자리
 * @returns {{ end: number, kind: 'skill'|'command'|'mcp' } | null} end: 칠할 글자 수(0 부터)
 */
export function composerToken(text, items) {
  const s = String(text || '');
  if (!s || !Array.isArray(items) || !items.length) return null;
  const m = /^\/([^\s/]+)(?=\s|$)/.exec(s);
  if (m) {
    const hit = findRunnable(items, m[1]) || items.find((i) => i.kind === 'app' && i.name === m[1]);
    return hit ? { end: m[0].length, kind: hit.kind === 'skill' ? 'skill' : 'command' } : null;
  }
  const server = items.find((i) => i.kind === 'server' && i.name && s.startsWith(mcpFillText(i.name)));
  return server ? { end: server.name.length, kind: 'mcp' } : null;
}

// 세션 정보 칸의 커넥터(#8)·컨텍스트(#12) 자료를 화면 줄로 바꾸는 순수 함수.
// - Claude: Query.mcpServerStatus() 의 McpServerStatus(name, status: connected·failed·needs-auth·pending·disabled, scope, source)
//           Query.getContextUsage() 의 categories(id·name·tokens·kind: used·free·buffer·deferred), totalTokens, rawMaxTokens, percentage
// - Codex: mcpServerStatus/list 의 McpServerStatus(name, runtimeStatus, authStatus, toolsError, pluginId)와 config/read 의 mcp_servers(enabled)
// 시험: test/sessionControl.test.mjs
import { mcpStatusLabel } from './aiCommands.mjs';
import { t } from '../core/i18n/index.mjs';

// Codex config.toml 의 키 경로(mcp_servers.<이름>.enabled)에 그대로 넣을 수 있는 이름만 켜고 끕니다.
export const CODEX_MCP_NAME = /^[A-Za-z0-9_-]{1,100}$/;
const label = (status) => (status === 'disabled' ? t('main.sessionControl.off') : mcpStatusLabel(status));
const order = (rows) => rows.sort((a, b) => Number(b.login || b.bad) - Number(a.login || a.bad) || Number(a.status === 'disabled') - Number(b.status === 'disabled'));

/** Claude MCP 서버 상태 → [{ name, status, desc, enabled, canToggle, login, bad }] (로그인 필요·연결 안 됨을 앞에, 꺼진 것을 뒤에) */
export function claudeMcpRows(statuses) {
  const rows = (Array.isArray(statuses) ? statuses : []).filter((s) => s && typeof s.name === 'string' && s.name).map((s) => ({
    name: s.name.slice(0, 120), status: s.status || '', desc: label(s.status), enabled: s.status !== 'disabled',
    // SDK 호스트가 넣은 서버(source: sdk)는 ohabout 이 넣지 않으므로 켜고 끌 것이 없습니다.
    canToggle: s.source !== 'sdk', login: s.status === 'needs-auth', bad: s.status === 'failed',
  }));
  return order(rows);
}

/** Codex MCP 서버 상태 + 내 Codex 설정의 mcp_servers → 같은 모양. 설정에서 끈 서버(enabled = false)도 "꺼짐"으로 보입니다. */
export function codexMcpRows(statuses, config = {}) {
  const conf = config?.mcp_servers && typeof config.mcp_servers === 'object' ? config.mcp_servers : {};
  const seen = new Set();
  const rows = [];
  for (const m of Array.isArray(statuses) ? statuses : []) {
    if (!m || typeof m.name !== 'string' || !m.name || seen.has(m.name)) continue;
    seen.add(m.name);
    const off = conf[m.name]?.enabled === false;
    const status = off ? 'disabled' : m.runtimeStatus || (m.toolsError ? 'failed' : m.authStatus === 'notLoggedIn' ? 'needs-auth' : Object.keys(m.tools || {}).length ? 'connected' : 'unknown');
    rows.push({ name: m.name.slice(0, 120), status, desc: label(status), enabled: !off, canToggle: !m.pluginId && Object.hasOwn(conf, m.name) && CODEX_MCP_NAME.test(m.name), login: status === 'needs-auth' || (!off && m.authStatus === 'notLoggedIn'), bad: ['failed', 'cancelled'].includes(status) });
  }
  for (const [name, v] of Object.entries(conf)) {
    if (seen.has(name) || v?.enabled !== false) continue;
    rows.push({ name: name.slice(0, 120), status: 'disabled', desc: label('disabled'), enabled: false, canToggle: CODEX_MCP_NAME.test(name), login: false, bad: false });
  }
  return order(rows);
}

// 컨텍스트 분류 이름(SDK 의 id 기준. 모르는 id 는 Claude 가 준 이름 그대로)
const CONTEXT_IDS = ['system_prompt', 'system_tools', 'mcp_tools', 'mcp_instructions', 'custom_agents', 'memory_files', 'skills', 'messages', 'autocompact_buffer', 'compact_buffer', 'free_space'];
export const CONTEXT_LABEL = Object.defineProperties({}, Object.fromEntries(CONTEXT_IDS.map((id) => [id, { enumerable: true, get: () => t(`main.sessionControl.context.${id}`) }])));

/**
 * getContextUsage 의 답 → { total, max, pct, rows: [{ id, label, tokens, pct, kind }] } (모르면 null).
 * 창 밖에 있는 도구 설명(deferred)은 쓰는 양에 들지 않아 빼고, 0 토큰인 줄도 뺍니다. pct 는 창 크기에 견준 비율(소수 한 자리).
 */
export function contextBreakdown(resp) {
  if (!resp || typeof resp !== 'object' || !Array.isArray(resp.categories)) return null;
  const max = Number(resp.rawMaxTokens) || Number(resp.maxTokens) || 0;
  if (max <= 0) return null;
  const rows = resp.categories
    .filter((c) => c && c.kind !== 'deferred' && !c.isDeferred && Number(c.tokens) > 0)
    .map((c) => ({ id: typeof c.id === 'string' ? c.id : '', label: CONTEXT_LABEL[c.id] || String(c.name || '').slice(0, 40), tokens: Number(c.tokens), pct: Math.round((Number(c.tokens) / max) * 1000) / 10, kind: c.kind || 'used' }));
  const total = Number(resp.totalTokens) || rows.filter((r) => r.kind === 'used').reduce((n, r) => n + r.tokens, 0);
  return { total, max, pct: Number.isFinite(Number(resp.percentage)) ? Math.round(Number(resp.percentage)) : Math.round((total / max) * 100), rows };
}

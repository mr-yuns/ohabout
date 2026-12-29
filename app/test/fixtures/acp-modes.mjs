// docs/ACP.md "플랫폼별로 주는 것"의 20개 플랫폼이 주는 승인·모드 값과, 안전한 자리가 고르는 값의 표예요.
// 값·이름·설명은 공개 ACP 코드와 응답에서 확인한 것만 적었어요(설명이 없으면 비워 둠). aug·grok 은 모드를 확인하지 못했어요.
// bare: 에이전트가 설명을 보내지 않을 때 answer 대신 고르는 값
// safe: 남의 글을 다루는 일회용 실행 · answer: 답 형식이 정해진 실행 · chat: AI에게 묻기 · calm: [매번 묻기로 실행]이 위험한 값(왼쪽)을 바꾸는 값('' 은 바꿀 값이 없어 보내지 않음)
const KIRO = [['vibe', 'Default', 'General coding assistance'], ['spec', 'Spec', 'Structured feature development'], ['plan', 'Plan', 'Plan-only mode'], ['autonomous', 'Autonomous']];
const OPENCODE = [['build', 'Build'], ['plan', 'Plan']];
export const ACP_MODES_TABLE = {
  cursor: { mode: [['agent', 'Agent'], ['plan', 'Plan'], ['ask', 'Ask']], safe: 'plan', answer: 'ask', chat: 'plan', calm: {} },
  copilot: { mode: [['agent', 'Agent'], ['standard', 'Standard'], ['plan', 'Plan'], ['autopilot', 'Autopilot']], safe: 'plan', answer: 'plan', chat: 'plan', calm: { autopilot: '' } },
  gemini: { mode: [['default', 'Default', 'Prompts for approval'], ['autoEdit', 'Auto Edit', 'Auto-approves edit tools'], ['yolo', 'YOLO', 'Auto-approves all tools'], ['plan', 'Plan', 'Read-only mode']], safe: 'plan', answer: 'plan', bare: 'default', chat: 'plan', calm: { yolo: 'default' } },
  antigravity: { mode: [['default', 'Default', 'Ask before edits and commands.'], ['accept-edits', 'Accept edits', 'Approve file edits in the workspace without asking.'], ['auto', 'Auto'], ['plan', 'Plan'], ['yolo', 'YOLO']], safe: 'plan', answer: 'default', chat: 'plan', calm: { yolo: 'default' } },
  grok: { mode: [] },
  opencode: { mode: OPENCODE, safe: 'plan', answer: 'plan', chat: 'plan', calm: {} },
  opencode2: { mode: OPENCODE, safe: 'plan', answer: 'plan', chat: 'plan', calm: {} },
  'qwen-code': { mode: [['plan', 'Plan', 'Analyze only, do not modify files or execute commands'], ['default', 'Default', 'Require approval for file edits or shell commands'], ['auto-edit', 'Auto Edit', 'Automatically approve file edits'], ['auto', 'Auto', 'LLM classifier auto-approves safe actions, blocks risky ones'], ['dontAsk', "Don't Ask"], ['yolo', 'YOLO', 'Automatically approve all tools']], safe: 'plan', answer: 'default', chat: 'plan', calm: { dontAsk: 'default', yolo: 'default' } },
  kimi: { mode: [['default', 'Default', 'Manual approvals; tools execute normally.'], ['plan', 'Plan', 'Read-only planning; no tool execution.'], ['auto', 'Auto', 'Run unattended, including sensitive operations, while honoring explicit deny rules.'], ['yolo', 'YOLO', 'Approve routine operations automatically. Sensitive actions can still require confirmation.']], safe: 'plan', answer: 'plan', bare: 'default', chat: 'plan', calm: { auto: 'default', yolo: 'default' } },
  droid: { mode: [['normal', 'Normal'], ['spec', 'Spec'], ['auto-low', 'Auto (Low)'], ['auto-medium', 'Auto (Medium)'], ['auto-high', 'Auto (High)']], safe: 'normal', answer: 'normal', chat: 'normal', calm: { 'auto-high': 'normal' } },
  kiro: { mode: KIRO, safe: 'plan', answer: 'plan', bare: 'vibe', chat: 'plan', calm: { autonomous: 'vibe' } },
  goose: { mode: [['auto', 'auto', 'Automatically approve tool calls'], ['approve', 'approve', 'Ask before every tool call'], ['smart_approve', 'smart_approve', 'Ask only for sensitive tool calls'], ['chat', 'chat', 'Chat only, no tools']], safe: 'chat', answer: 'chat', chat: 'chat', calm: { auto: 'approve' } },
  aug: { mode: [] },
  cline: { mode: [['plan', 'Plan', 'Explore the codebase and plan changes without modifying files'], ['act', 'Act', 'Make changes to the codebase']], safe: 'plan', answer: 'plan', chat: 'plan', calm: {} },
  kilo: { mode: [['code', 'Code'], ['plan', 'Plan'], ['debug', 'Debug'], ['orchestrator', 'Orchestrator'], ['ask', 'Ask']], safe: 'plan', answer: 'ask', chat: 'plan', calm: {} },
  hermes: { id: 'edit_approval_policy', mode: [['ask', 'Default'], ['workspace_session', 'Accept Edits'], ['session', "Don't Ask"]], safe: 'ask', answer: 'ask', chat: 'ask', calm: { session: 'ask' } },
  devin: { mode: [['ask', 'Ask'], ['normal', 'Normal'], ['accept-edits', 'Accept Edits'], ['smart', 'Smart'], ['bypass', 'Bypass'], ['autonomous', 'Autonomous'], ['plan', 'Plan'], ['code', 'Code']], safe: 'plan', answer: 'ask', chat: 'plan', calm: { bypass: 'ask', autonomous: 'ask' } },
  codebuddy: { mode: [['default', 'Default'], ['acceptEdits', 'Accept Edits'], ['auto', 'Auto'], ['fullAccess', 'Full Access'], ['bypassPermissions', 'Bypass Permissions']], safe: 'default', answer: 'default', chat: 'default', calm: { fullAccess: 'default', bypassPermissions: 'default' } },
  'mimo-code': { mode: [...OPENCODE, ['max', 'Max']], safe: 'plan', answer: 'plan', chat: 'plan', calm: {} },
  omp: { mode: [['default', 'Default'], ['plan', 'Plan']], safe: 'plan', answer: 'default', chat: 'plan', calm: {} },
};
/** 표의 한 줄을 acpSettings 가 받는 응답 모양으로. bare: 설명 없이 */
export const modeShape = ({ id = 'mode', mode }, current = mode[0]?.[0], { bare = false } = {}) => (mode.length ? { configOptions: [{ type: 'select', id, name: 'Mode', category: 'mode', currentValue: current, options: mode.map(([value, name, description]) => ({ value, name, ...(description && !bare ? { description } : {}) })) }] } : {});

// 승인을 규칙으로 저장(#7): 승인 카드의 "다시 묻지 않기"(순수 함수, 화면·메인 프로세스·실행부가 함께 씀).
// ohabout 은 규칙을 따로 저장하지 않고, 각 엔진이 준 제안을 그대로 돌려줘 엔진이 자기 설정에 저장하게 합니다.
// - Claude: canUseTool 의 suggestions(PermissionUpdate[], sdk.d.ts 0.3.322 의 CanUseTool·PermissionUpdate). 고르면 PermissionResult 의
//   updatedPermissions 로 돌려줍니다(SDK 설명: "this full set of suggestions should be returned as the updatedPermissions").
//   저장 위치(destination)는 Claude Code 의 규칙 저장 위치 가운데 이 세션만(session)·이 프로젝트(localSettings, .claude/settings.local.json)·
//   내 설정(userSettings, ~/.claude/settings.json)을 고를 수 있고, 처음 값은 Claude Code 가 제안한 곳입니다. suppressAlwaysAllowRule 이면 보이지 않습니다.
// - Codex: 명령 승인 요청의 proposedExecpolicyAmendment(app-server 0.165 CommandExecutionRequestApprovalParams). 고르면 decision
//   { acceptWithExecpolicyAmendment: { execpolicy_amendment } } 로 돌려주고 Codex 가 자기 규칙에 저장합니다(저장 위치는 Codex 가 정함).
// 시험: test/permissionRules.test.mjs

export const RULE_DESTS = ['session', 'localSettings', 'userSettings'];
export const DEST_LABEL = { session: '이 작업만', localSettings: '이 프로젝트', projectSettings: '이 프로젝트(공유)', userSettings: '내 설정' };
const RULE_TYPES = new Set(['addRules', 'addDirectories']);
const one = (s, max = 120) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** 규칙 하나(toolName·ruleContent)를 읽을 수 있는 말로(순수 함수). */
export function ruleText(rule = {}) {
  const tool = String(rule.toolName || '');
  const content = typeof rule.ruleContent === 'string' ? rule.ruleContent : '';
  if (tool === 'Bash') {
    if (!content) return '모든 명령';
    const prefix = /^(.*?)(?::\*| \*)$/.exec(content);
    return prefix ? `‘${one(prefix[1], 80)}’로 시작하는 명령` : `명령 ‘${one(content, 80)}’`;
  }
  if (['Read', 'Glob', 'Grep'].includes(tool)) return content ? `‘${one(content, 80)}’ 읽기` : '파일 읽기';
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) return content ? `‘${one(content, 80)}’ 고치기` : '파일 고치기';
  if (tool === 'WebFetch') return content.startsWith('domain:') ? `${one(content.slice(7), 80)} 웹 페이지 읽기` : '웹 페이지 읽기';
  if (tool === 'WebSearch') return '웹 검색';
  if (tool.startsWith('mcp__')) {
    const [, server = '', name = ''] = tool.split('__');
    return name ? `${one(server, 40)}의 ${one(name, 60)} 도구` : `${one(server, 40)} 도구 전부`;
  }
  return content ? `${one(tool, 40)}(${one(content, 60)})` : `${one(tool, 40)} 도구`;
}

/** 제안 하나를 짧은 말로(순수 함수). 거절·묻기 규칙과 규칙 지우기는 ''(보이지 않음). */
export function suggestionText(s = {}) {
  if (s.type === 'addRules' || s.type === 'replaceRules') return s.behavior === 'allow' ? (s.rules || []).map(ruleText).join(', ') : '';
  if (s.type === 'addDirectories') return (s.directories || []).map((d) => `‘${one(d, 80)}’ 폴더`).join(', ');
  if (s.type === 'setMode') return s.mode === 'acceptEdits' ? '파일 편집' : s.mode === 'bypassPermissions' ? '' : '';
  return '';
}

/** 규칙 원문(Bash(npm test:*) 꼴): 승인 카드의 말풍선에 보입니다. */
export function rawRules(suggestions = []) {
  return (suggestions || []).flatMap((s) => (Array.isArray(s?.rules) ? s.rules.map((r) => `${r.toolName}${r.ruleContent ? `(${r.ruleContent})` : ''}`) : Array.isArray(s?.directories) ? s.directories : [])).slice(0, 10).join(', ');
}

/**
 * Claude 의 제안 → 승인 카드의 "다시 묻지 않기" 선택지(없으면 null). { label, raw, dests, dest }
 * 보일 수 없는 것(허용 규칙이 하나도 없음, 모든 권한 건너뛰기로 바꾸기, suppressAlwaysAllowRule)은 null.
 */
export function claudeRuleChoice(suggestions, { suppress = false } = {}) {
  const list = Array.isArray(suggestions) ? suggestions.filter((s) => s && typeof s === 'object') : [];
  if (suppress || !list.length) return null;
  if (list.some((s) => s.type === 'setMode' && s.mode === 'bypassPermissions')) return null;
  const parts = list.map(suggestionText).filter(Boolean);
  if (!parts.length) return null;
  const rules = list.filter((s) => RULE_TYPES.has(s.type));
  const given = rules[0]?.destination;
  const dests = rules.length ? [...RULE_DESTS, ...(given && !RULE_DESTS.includes(given) && DEST_LABEL[given] ? [given] : [])] : [];
  // 규칙 원문은 모든 제안이 허용 규칙이고 10개 이하일 때만 그대로 보여요(승인 방식 바꾸기 같은 것이 원문에 가려지지 않게).
  const code = list.every((s) => s.type === 'addRules' && s.behavior === 'allow') && rules.reduce((n, s) => n + (s.rules?.length || 0), 0) <= 10;
  return { label: one(parts.join(', '), 200), raw: one(rawRules(list), 400), code, dests, dest: rules.length ? (DEST_LABEL[given] ? given : 'localSettings') : '' };
}

/** 고른 저장 위치로 바꾼 updatedPermissions(순수 함수). 규칙·폴더 더하기만 위치를 바꾸고, 그 밖(승인 방식 바꾸기)은 Claude Code 가 준 그대로. */
export function claudeRuleUpdates(suggestions, dest = '') {
  const list = Array.isArray(suggestions) ? suggestions.filter((s) => s && typeof s === 'object') : [];
  const ok = Object.hasOwn(DEST_LABEL, dest);
  return list.map((s) => (ok && RULE_TYPES.has(s.type) ? { ...s, destination: dest } : { ...s }));
}

/** Codex 명령 승인 요청 → "다시 묻지 않기" 선택지(없으면 null). 저장 위치는 Codex 가 정합니다(dests 없음). */
export function codexRuleChoice(params = {}) {
  const words = Array.isArray(params?.proposedExecpolicyAmendment) ? params.proposedExecpolicyAmendment.filter((w) => typeof w === 'string' && w) : [];
  if (!words.length) return null;
  const cmd = one(words.join(' '), 120);
  return { label: `‘${cmd}’로 시작하는 명령`, raw: cmd, dests: [], dest: '' };
}

/** Codex 에 돌려줄 결정(순수 함수): "다시 묻지 않기"면 제안 그대로 실행 정책에 더하기. */
export function codexRuleDecision(params = {}) {
  const words = Array.isArray(params?.proposedExecpolicyAmendment) ? params.proposedExecpolicyAmendment.filter((w) => typeof w === 'string' && w) : [];
  return words.length ? { acceptWithExecpolicyAmendment: { execpolicy_amendment: words } } : 'accept';
}

/** 승인 카드가 보낸 답 'rule:<위치>' 을 확인합니다(순수 함수). → 고른 위치('' 은 Codex) 또는 null(맞지 않음) */
export function parseRuleAnswer(answer, rule) {
  if (!rule || typeof answer !== 'string' || !answer.startsWith('rule:')) return null;
  const dest = answer.slice(5);
  const dests = Array.isArray(rule.dests) ? rule.dests : [];
  if (!dests.length) return dest === '' ? '' : null;
  return dests.includes(dest) ? dest : null;
}

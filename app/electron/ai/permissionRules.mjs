// 승인을 규칙으로 저장(#7): 승인 카드의 "다시 묻지 않기"(순수 함수, 화면·메인 프로세스·실행부가 함께 씀).
// ohabout 은 규칙을 따로 저장하지 않고, 각 엔진이 준 제안을 그대로 돌려줘 엔진이 자기 설정에 저장하게 합니다.
// - Claude: canUseTool 의 suggestions(PermissionUpdate[], sdk.d.ts 0.3.322 의 CanUseTool·PermissionUpdate). 고르면 PermissionResult 의
//   updatedPermissions 로 돌려줍니다(SDK 설명: "this full set of suggestions should be returned as the updatedPermissions").
//   저장 위치(destination)는 Claude Code 의 규칙 저장 위치 가운데 이 세션만(session)·이 프로젝트(localSettings, .claude/settings.local.json)·
//   내 설정(userSettings, ~/.claude/settings.json)을 고를 수 있고, 처음 값은 Claude Code 가 제안한 곳입니다. suppressAlwaysAllowRule 이면 보이지 않습니다.
// - Codex: 명령 승인 요청의 proposedExecpolicyAmendment(app-server 0.165 CommandExecutionRequestApprovalParams). 고르면 decision
//   { acceptWithExecpolicyAmendment: { execpolicy_amendment } } 로 돌려주고 Codex 가 자기 규칙에 저장합니다(저장 위치는 Codex 가 정함).
// 시험: test/permissionRules.test.mjs

import { t } from '../../core/i18n/index.mjs';
import { hasUnseen, innerScript, shellJoin } from '../../core/askParts.mjs';
import { SITE_RULE, siteHost, siteOfRules } from '../../core/browserUse.mjs';

export const RULE_DESTS = ['session', 'localSettings', 'userSettings'];
// 읽을 때(use time) 지금 언어로 찾아요(승인 카드가 Object.hasOwn·[]로 읽음).
export const DEST_LABEL = {
  get session() { return t('agents.rule.dest.session'); },
  get localSettings() { return t('agents.rule.dest.localSettings'); },
  get projectSettings() { return t('agents.rule.dest.projectSettings'); },
  get userSettings() { return t('agents.rule.dest.userSettings'); },
};
const RULE_TYPES = new Set(['addRules', 'addDirectories']);
// 규칙의 범위는 자르지 않아요: 뒤가 잘리면 넓은 규칙인지 모르고 허락하게 돼요. 다 적지 못하면 그 선택을 두지 않아요(ruleShown).
const one = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const RULE_MAX = 300;
/** 이 규칙의 범위를 카드에 빠짐없이 적을 수 있는지: 비었거나 300자를 넘거나 보이지 않는 글자가 있으면 고르게 하지 않아요 */
export const ruleShown = (rule) => { const label = String(rule?.label ?? ''); return !!label.trim() && label.length <= RULE_MAX && !hasUnseen(label); };

/** 규칙 하나(toolName·ruleContent)를 읽을 수 있는 말로(순수 함수). */
export function ruleText(rule = {}) {
  const tool = String(rule.toolName || '');
  const content = typeof rule.ruleContent === 'string' ? rule.ruleContent : '';
  if (tool === 'Bash') {
    if (!content) return t('agents.rule.allCommands');
    const prefix = /^(.*?)(?::\*| \*)$/.exec(content);
    return prefix ? t('agents.rule.commandStartsWith', { cmd: one(prefix[1]) }) : t('agents.rule.command', { cmd: one(content) });
  }
  if (['Read', 'Glob', 'Grep'].includes(tool)) return content ? t('agents.rule.read', { path: one(content) }) : t('agents.rule.readFiles');
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) return content ? t('agents.rule.edit', { path: one(content) }) : t('agents.rule.editFiles');
  if (content && (tool.startsWith('mcp__') || tool === 'WebSearch' || (tool === 'WebFetch' && !content.startsWith('domain:')))) return `${one(tool)}(${one(content)})`; // 말로 옮기면 조건이 빠지는 규칙은 원문대로
  if (tool === 'WebFetch') return content ? t('agents.rule.webDomain', { domain: one(content.slice(7)) }) : t('agents.rule.webPages');
  if (tool === 'WebSearch') return t('agents.rule.webSearch');
  if (tool === SITE_RULE) { const site = siteHost(content); return site ? t('agents.rule.site', { site }) : ''; } // 사이트로 읽히지 않으면 범위를 말할 수 없어 고르게 하지 않아요
  if (tool.startsWith('mcp__')) {
    const [, server = '', ...rest] = tool.split('__');
    const name = rest.join('__');
    return name ? t('agents.rule.mcpTool', { server: one(server), name: one(name) }) : t('agents.rule.mcpAll', { server: one(server) });
  }
  return content ? `${one(tool)}(${one(content)})` : t('agents.rule.toolNamed', { tool: one(tool) });
}

/** 제안 하나를 짧은 말로(순수 함수). 말로 옮기지 못하는 것(거절·묻기 규칙, 규칙 지우기, 모르는 모양)은 ''. */
export function suggestionText(s = {}) {
  if (s.type === 'addRules') return s.behavior === 'allow' && (s.rules || []).every((r) => r && typeof r.toolName === 'string' && r.toolName && ruleText(r)) ? (s.rules || []).map(ruleText).join(', ') : '';
  if (s.type === 'addDirectories') return (s.directories || []).map((d) => t('agents.rule.folder', { path: one(d) })).join(', ');
  if (s.type === 'setMode') return s.mode === 'acceptEdits' ? t('agents.rule.fileEdits') : '';
  return '';
}

/** 규칙 원문(Bash(npm test:*) 꼴): 승인 카드의 말풍선에 보입니다. */
export function rawRules(suggestions = []) {
  return (suggestions || []).flatMap((s) => (Array.isArray(s?.rules) ? s.rules.map((r) => `${r.toolName}${r.ruleContent ? `(${r.ruleContent})` : ''}`) : Array.isArray(s?.directories) ? s.directories : [])).slice(0, 10).join(', ');
}

/**
 * Claude 의 제안 → 승인 카드의 "다시 묻지 않기" 선택지(없으면 null). { label, raw, dests, dest }
 * 고르면 제안을 모두 돌려주므로, 하나라도 말로 옮기지 못하거나 범위를 다 적지 못하면 null(보이지 않은 것까지 허락하지 않게). suppressAlwaysAllowRule 도 null.
 */
export function claudeRuleChoice(suggestions, { suppress = false } = {}) {
  const list = Array.isArray(suggestions) ? suggestions.filter((s) => s && typeof s === 'object') : [];
  if (suppress || !list.length) return null;
  const parts = list.map(suggestionText);
  if (parts.some((x) => !x) || list.length !== suggestions.length || hasUnseen(list)) return null;
  const label = one(parts.join(', '));
  if (!ruleShown({ label })) return null;
  const rules = list.filter((s) => RULE_TYPES.has(s.type));
  const given = rules[0]?.destination;
  // 사이트 규칙은 Claude Code 가 이 세션에만 두는 것이라(터미널도 "for this session"만) 저장할 곳을 고르게 하지 않아요
  const dests = siteOfRules(list) ? ['session'] : rules.length ? [...RULE_DESTS, ...(given && !RULE_DESTS.includes(given) && DEST_LABEL[given] ? [given] : [])] : [];
  // 규칙 원문은 모든 제안이 허용 규칙이고 10개 이하일 때만 그대로 보여요(승인 방식 바꾸기 같은 것이 원문에 가려지지 않게).
  const raw = one(rawRules(list));
  const code = raw.length <= 400 && list.every((s) => s.type === 'addRules' && s.behavior === 'allow') && rules.reduce((n, s) => n + (s.rules?.length || 0), 0) <= 10;
  return { label, raw: raw.slice(0, 400), code, dests, dest: dests.length === 1 ? dests[0] : rules.length ? (DEST_LABEL[given] ? given : 'localSettings') : '' };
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
  if (words.length !== params.proposedExecpolicyAmendment.length) return null;
  const cmd = shellJoin(words); // 낱말 안의 빈칸도 보이게 따옴표로
  // [셸, -lc, 명령] 세 낱말은 그 명령 하나만 허락해요: 셸 껍데기를 떼고 "명령 하나"로. 낱말이 더 적거나 많으면 넓은 허락이라 있는 그대로 보여요
  const script = innerScript(words);
  const label = script ? t('agents.rule.command', { cmd: script }) : t('agents.rule.commandStartsWith', { cmd });
  return ruleShown({ label }) ? { label, raw: cmd, dests: [], dest: '' } : null;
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

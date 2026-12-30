// 도구가 막혔을 때 앱과 AI 플랫폼이 AI 에게 돌려주는 고정 글과, 화면에 보일 결과(순수 함수, 정함 166 뒤 셋째 판). 시험: test/denyText.test.mjs
// - AI 에게 가는 글은 여기 한 곳에만 적어요(claude.mjs 가 가져다 씀). 여기 있으면 화면에서는 저절로 가려져요.
// - 줄이 이미 "거절함"(사람이 거절함)·"막힘"(앱·설정·훅이 막음, 정함 189)이라고 말해요. 그래서 결과·거절한 까닭·실패한 까닭·찾기·폰으로 보내는 요약은 모두 shownOutput 을 거쳐요.
// - 기록은 그대로 두고 그릴 때 가려서, 이미 남은 기록에도 돼요.
import { BRAND_NAME } from '../../core/brand.mjs';

export const DENY_MESSAGE = '담당자가 허용하지 않았습니다. 다른 방법으로 이어 가거나, 필요한 것을 담당자에게 알려 주세요.'; // hangul-ok: AI-facing text the model reads
// 보호 훅이 Claude Code 의 훅 시간 상한(약 24일, claude.mjs GUARD_HOOK) 안에 답을 받지 못해 끝냈을 때(담당자가 거절한 것이 아님).
// 승인 카드 자체에는 기한이 없어 canUseTool 로 묻는 것은 이 글로 끝나지 않아요.
export const TIMEOUT_MESSAGE = '담당자가 오랫동안 답하지 않았습니다. 필요하면 다시 요청하세요.'; // hangul-ok: AI-facing text the model reads
// 카드 대신 입력칸에 고칠 점을 써서 보냄: 그 말은 하는 일에 끼워 넣은 내 말로 먼저 가 있어요(orchestrator.mjs planClose)
export const PLAN_EDIT_MESSAGE = '담당자가 계획에 고칠 점을 보냈습니다. 계획 모드를 그대로 두고 파일을 고치지 마세요. 이어지는 담당자의 말대로 계획을 고쳐 다시 승인을 받으세요.'; // hangul-ok: AI-facing text the model reads
export const PLAN_KEEP_MESSAGE = '담당자가 계획을 더 다듬기를 원합니다. 계획 모드를 그대로 두고 파일을 고치지 마세요. 담당자의 다음 말을 기다리세요.'; // hangul-ok: AI-facing text the model reads
// 예전 판(승인 카드가 10분 뒤 끝나던 때)의 글. 뒤에 "필요하면 다시 요청하세요." 같은 말이 이어져요. 지난 기록을 읽을 때만 써요.
const OLD_TIMEOUT_MESSAGES = ['담당자가 10분 안에 계획에 답하지 않았습니다.', '담당자가 10분 안에 답하지 않았습니다.']; // hangul-ok: AI-facing text the model reads
/** 앱의 규칙이 막은 호출(claude.mjs judgeTool)에 돌려주는 까닭 */
export const RULE_MESSAGES = {
  ask: `이 묻기에서는 ${BRAND_NAME} 도구만 써요.`, // hangul-ok: AI-facing text the model reads
  summary: '요약에서는 도구를 쓰지 않습니다. 받은 글만 보고 답하세요.', // hangul-ok: AI-facing text the model reads
  webInside: '이 Mac이나 사내에서만 열리는 주소는 다른 사람이 부른 실행에서 읽지 않습니다. 공개된 페이지에서 찾아보세요.', // hangul-ok: AI-facing text the model reads
  web: '이 실행에서는 웹 찾기와 웹 페이지 읽기, 따로 받은 도구만 쓸 수 있습니다. 그것으로 알 수 있는 것만 답하세요.', // hangul-ok: AI-facing text the model reads
  secret: '비밀값이 들어 있을 수 있는 파일(.env, 키·인증서, 자격 증명 등)은 질문 조사에서 읽을 수 없습니다. 이 파일 없이 답하고, 필요하면 담당자가 직접 확인해야 한다고 메모에 적으세요.', // hangul-ok: AI-facing text the model reads
  outside: '질문 조사에서는 작업 폴더와 질문의 첨부 폴더 밖을 읽을 수 없습니다. 폴더 안에서 찾은 것으로 답하세요.', // hangul-ok: AI-facing text the model reads
  document: '기준 문서 조사에서는 파일을 고치지 않습니다. 읽어서 알 수 있는 것으로 정리하세요.', // hangul-ok: AI-facing text the model reads
  readOnly: '질문 조사에서는 파일 읽기·찾기만 할 수 있습니다. 명령 실행, 파일 수정, 웹·외부 도구는 쓸 수 없습니다. 읽어서 알 수 있는 것으로 답하세요.', // hangul-ok: AI-facing text the model reads
};
/** 되풀이가 남은 작업이 max 개라 새 되풀이를 막음(claude.mjs PreToolUse). 개수가 들어가 위 표와 따로 둬요 */
export const loopLimitMessage = (max) => `되풀이가 남은 작업이 이미 ${max}개라 새로 만들 수 없습니다. 다른 작업의 되풀이를 멈춘 뒤 다시 요청하라고 담당자에게 알려 주세요.`; // hangul-ok: AI-facing text the model reads

// ── 막힌 호출의 결과 글을 읽기
// 고정 글은 결과의 맨 앞에 있을 때만 봐요. 가운데에 있는 같은 글은 그 글이 든 파일을 읽거나 시험을 돌린 진짜 출력이에요.
// by: 무엇이 막았는지(정함 189). 사람이 거절했거나 오래 답하지 않은 것은 '' 예요.
//   app 앱의 보호 규칙 · settings Claude Code 설정(거절 규칙·폴더·허용하지 않음) · review 에이전트의 자동 검토 · hook 훅 · plugin 플러그인
const BLOCKERS = new Set(['app', 'settings', 'review', 'hook', 'plugin']);
const RULES = Object.values(RULE_MESSAGES);
const PEOPLE = [DENY_MESSAGE, TIMEOUT_MESSAGE, PLAN_EDIT_MESSAGE, PLAN_KEEP_MESSAGE];

// Claude Code 설정의 거절 규칙: "Permission to use Bash with command <명령> has been denied." 명령에는 줄바꿈도, 같은 말도 들어갈 수 있어
// 줄로 나누기 전에 앞말과 맨 뒤의 끝말만 봐요(되짚는 정규식을 쓰지 않음). → 끝말 뒤에 남는 글(까닭), 아니면 null
const RULE_HEAD = /^Permission to (?:use|read|edit) /;
const RULE_END = ' has been denied';
function afterRule(s) {
  if (!RULE_HEAD.test(s)) return null;
  for (let at = s.lastIndexOf(RULE_END); at > 0; at = s.lastIndexOf(RULE_END, at - 1)) {
    const rest = s.slice(at + RULE_END.length);
    if (rest && !/^[.:\n]|^ because /.test(rest)) continue;
    const nl = rest.indexOf('\n');
    return nl < 0 ? '' : rest.slice(nl + 1);
  }
  return null;
}

// 플랫폼들의 고정 글(문구는 Claude Code 2.1.x 실행 파일과 실제로 받은 ACP·Codex 결과에서 확인). 맨 앞에서 그만큼만 떼요:
// 사람이 적은 까닭("… the user said:" 다음 줄), 자동 검토의 까닭("Reason: …"), 훅·플러그인이 한 말은 고정 글이 아니라 남아요.
// kind: 'deny' 는 Claude 가 거절로 알린 것, 'stop' 은 멈춤, 'other' 는 다른 플랫폼의 글(가리기만 함)
const PLUGIN = /^Permission to use \S+ denied by plugin [^:\n]*:?\s*/;
const FIXED = [
  { re: /^The user doesn't want to proceed with this tool use[^\n]*/, kind: 'deny', by: '' },
  { re: new RegExp(`^${loopLimitMessage('\\d+')}`), kind: 'deny', by: 'app' },
  { re: /^Permission for this tool use was denied: it requires interactive approval[^\n]*/, kind: 'deny', by: 'settings' }, // 물을 곳이 없어 막음(사람이 거절한 것이 아님)
  { re: /^Permission for this tool use was denied[^\n]*/, kind: 'deny', by: '' },
  { re: /^Permission for this (?:action|command) (?:was|has been) denied(?: by [^.:\n]*)?[.:]?\s*(?:Reason:\s*)?/, kind: 'deny', by: 'review' },
  { re: PLUGIN, kind: 'deny', by: 'plugin' },
  { re: /^File is in a directory that is denied by your permission settings\.?/, kind: 'deny', by: 'settings' },
  { re: /^Claude requested permissions? to [^\n]*/, kind: 'deny', by: 'settings' },
  { re: /^(?:PreToolUse|PermissionRequest)(?::\S+)? hook (?:error|blocked|denied):?\s*(?:\[[^\]]*\]:\s*)?/, kind: 'deny', by: 'hook' },
  { re: /^Hook (?:PreToolUse|PermissionRequest)\S* (?:denied|blocked)(?: this tool)?[.:]?\s*/, kind: 'deny', by: 'hook' },
  { re: /^The user doesn't want to take this action right now[^\n]*/, kind: 'stop', by: '' },
  { re: /^\[Request interrupted by user[^\]\n]*\](?=\s|$)/, kind: 'stop', by: '' },
  { re: /^[Uu]ser (?:rejected|cancelled) MCP tool call\.?(?=\s|$)/, kind: 'other', by: '' }, // Codex
  { re: /^The user rejected this tool call\.?(?=\s|$)/, kind: 'other', by: '' }, // Kiro
  { re: /^User rejected(?: the execution for tool `[^`\n]*`)?\.?(?=\n|$)/, kind: 'other', by: '' }, // Cursor · Grok
];
const AFTER_REASON = /\.? (?:If you have other tasks that don't depend on this action|Auto mode judged this without the repository's git status)[^\n]*/; // 자동 검토의 까닭 뒤에 이어지는 AI 에게 하는 말
// 까닭 다음 줄에 이어지는 AI 에게 하는 말
const AFTER_LINE = /^(?:Note: The user's next message may contain a correction or preference\.|IMPORTANT: You \*may\* attempt to accomplish this action)/;

function fixedAt(s) {
  if (PEOPLE.some((m) => s.startsWith(m))) return { kind: 'deny', by: '', rest: s.slice(PEOPLE.find((m) => s.startsWith(m)).length) };
  if (OLD_TIMEOUT_MESSAGES.some((m) => s.startsWith(m))) return { kind: 'deny', by: '', rest: s.includes('\n') ? s.slice(s.indexOf('\n')) : '' };
  const rule = RULES.find((m) => s.startsWith(m));
  if (rule) return { kind: 'deny', by: 'app', rest: s.slice(rule.length) };
  const after = PLUGIN.test(s) ? null : afterRule(s); // 플러그인이 적은 까닭에 같은 끝말이 있을 수 있음
  if (after !== null) return { kind: 'deny', by: 'settings', rest: after };
  for (const { re, kind, by } of FIXED) { const m = re.exec(s); if (m) return { kind, by, rest: s.slice(m[0].length) }; }
  return null;
}
/** 막힌 호출의 결과 글 → { kind, by, rest: 고정 글을 뗀 나머지 }, 고정 글로 시작하지 않으면 null */
function readFixed(body) {
  let s = String(body ?? '').trim().replace(/^<tool_use_error>/, '').replace(/<\/tool_use_error>$/, '').trim();
  let hit = null;
  for (let m = fixedAt(s); m; m = s ? fixedAt(s) : null) {
    // 우리 보호 훅이 사람에게 물은 답은 훅의 글 안에 들어 있어요: 그때는 안의 글이 누가 막았는지 말해요
    hit = { kind: hit?.kind || m.kind, by: hit && hit.by !== 'hook' ? hit.by : m.by };
    s = m.rest.trim();
  }
  if (!hit) return null;
  const rest = s.split('\n').filter((line) => !AFTER_LINE.test(line)).join('\n').replace(AFTER_REASON, '').trim();
  return { ...hit, rest };
}

/** 실패로 온 Claude 도구 결과가 하지 않은 일인지(앱이 돌려준 글이거나 Claude Code 가 막음). 사람이 거절했는지는 blockerIn 이 가려요 */
export const isDenial = (body) => readFixed(body)?.kind === 'deny';
/** 그 결과 글이 말하는, 사람이 아니면서 막은 것(BLOCKERS). 사람이 거절했거나 막힌 글이 아니면 '' */
export const blockerIn = (body) => readFixed(body)?.by || '';
/** 받은 값이 아는 막은 것인지 */
export const isBlocker = (by) => BLOCKERS.has(by);

// 정말로 돌고 실패한 도구인지: 종료 코드가 있으면 그 글은 도구의 출력이에요
const ran = (p) => p.status === 'error' && Number.isInteger(p.exit);
/**
 * 사람이 거절하지 않았는데 막힌 일이면 무엇이 막았는지(BLOCKERS), 아니면 ''. p: 도구·고친 파일 조각
 * 실행부가 적어 둔 표시(blocked)를 먼저 보고, 표시가 없는 예전 기록은 결과 글에서 읽어요. 예전 기록에는 실패로 남은 것도 있어요.
 */
export function blockedBy(p) {
  if ((p?.kind !== 'tool' && p?.kind !== 'diff') || !['denied', 'error'].includes(p.status) || ran(p)) return '';
  if (p.asked?.some((a) => a?.state === 'deny')) return ''; // 사람이 거절함
  if (p.group === 'hook') return p.status === 'denied' ? 'hook' : ''; // 훅의 줄: 막았으면 거절함으로, 훅이 고장 났으면 실패로 와요
  if (BLOCKERS.has(p.blocked)) return p.blocked;
  return typeof p.output === 'string' ? blockerIn(p.output) : '';
}
/** 화면에 보일 상태: 사람이 거절하지 않은 것은 '거절함'이 아니라 '막힘'(blocked). 그 밖은 조각의 상태 그대로 */
export const shownStatus = (p) => (blockedBy(p) ? 'blocked' : p?.status);

const ENDED_BADLY = new Set(['denied', 'stopped', 'error']);
/**
 * 화면에 보일 결과 글(Mac·폰·찾기·폰으로 보내는 요약이 함께 씀). p: 도구·고친 파일 조각(electron/ai/feed.mjs)
 * 결과의 맨 앞에 있는 AI 에게 하는 고정 글만 빼고, 도구가 정말로 돌려준 글은 한 줄도 지우지 않아요. 잘 끝난 도구와 종료 코드가 있는 실패는 건드리지 않아요.
 * 멈춘 도구는 그때까지의 출력 뒤에 붙은 마지막 한 줄("[Request interrupted by user…]")만 빼요.
 */
export function shownOutput(p) {
  const text = typeof p?.output === 'string' ? p.output : '';
  if (!text.trim() || !ENDED_BADLY.has(p.status) || ran(p)) return text;
  const fixed = readFixed(text);
  if (fixed) return fixed.rest;
  if (p.status !== 'stopped') return text;
  const all = text.trimEnd(), at = all.lastIndexOf('\n');
  return /^\[Request interrupted by user[^\]\n]*\]$/.test(all.slice(at + 1).trim()) ? all.slice(0, Math.max(0, at)).trimEnd() : text;
}

// 도는 중에 바꾼 승인 방식(S2A-12·28). 플랫폼이 도는 차례의 방식을 바로 바꿔 주지 못할 때, 넓힌 것은 앱이 남은 승인 요청에 새 방식대로 답하고
// (사람이 방금 고른 것), 그 방식에서도 원래 묻는 것은 그대로 물어요. 판단이 서지 않으면 물어요. 남의 글이 든 차례에는 부른 쪽이 쓰지 않아요.
import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { ASSIGN, LEADS, shellCommands } from './shellWords.mjs';

const SANDBOX = { 'read-only': 0, 'workspace-write': 1, 'danger-full-access': 2 };
const POLICY = { untrusted: 0, 'on-request': 1, never: 2 };

const below = (scale, pick, run) => (scale[pick] ?? 1) < scale[run];

/**
 * 고른 방식이 도는 Codex 차례보다 좁은지(순수 함수): Codex 는 도는 차례를 좁히지 못해 다음 답부터 적용돼요(0.180.0 thread/settings/update).
 * run: { access: 실제로 열린 { sandbox, approvalPolicy }, plan: 계획만 세우는 차례 }, pick: 지금 고른 것(같은 모양, codex.mjs pickedRun).
 * 고른 것의 값을 모르면(설정에서 풀지 못함) 도는 것이 전체 접근일 때만 좁다고 봐요.
 */
export const narrowsLater = (run, pick) => (!!pick.plan && !run.plan)
  || below(SANDBOX, pick.access.sandbox, run.access.sandbox) || below(POLICY, pick.access.approvalPolicy, run.access.approvalPolicy);

/** 두 방식의 칸마다 좁은 쪽(b 의 값을 모르면 a) */
export const narrowerAccess = (a, b) => ({
  sandbox: SANDBOX[b.sandbox] < SANDBOX[a.sandbox] ? b.sandbox : a.sandbox,
  approvalPolicy: POLICY[b.approvalPolicy] < POLICY[a.approvalPolicy] ? b.approvalPolicy : a.approvalPolicy,
});

const name = (word) => String(word || '').split('/').pop();
/** 낱말로 나눈 명령 하나가 강제로 지우는지. depth: 다른 명령 안에 든 깊이 */
function removes(words, depth) {
  if (depth > 8) return true;
  let i = 0;
  while (LEADS.has(words[i]) || ASSIGN.test(words[i] || '')) i += 1;
  const [cmd, ...args] = words.slice(i);
  const inner = (from) => removes(args.slice(from), depth + 1);
  const script = (text) => removesIn(text, depth + 1);
  switch (name(cmd)) {
    case 'rm': return args.slice(0, args.includes('--') ? args.indexOf('--') : args.length).some((x) => x === '--force' || /^-[^-]*f/.test(x));
    case 'sudo': return inner(0);
    case 'env': return inner(Math.max(0, args.findIndex((x) => !/^(?:-i|--ignore-environment|--)$/.test(x) && !ASSIGN.test(x))));
    case 'trap': return script(args[args[0] === '--' ? 1 : 0]);
    case 'sh': case 'bash': case 'zsh': { const at = args.findIndex((x) => /^-[a-z]*c$/.test(x)); return at >= 0 && script(args[at + 1]); }
    default: return false;
  }
}
/** 나눌 수 없는 글은 헷갈리는 것이라 rm 과 -f 가 함께 있으면 들었다고 봐요(따옴표·역슬래시로 끊어 쓴 것도) */
const removesIn = (text, depth) => shellCommands(text)?.some((words) => removes(words, depth)) ?? /-(?:-force|\w*f)/.test(String(text).replace(/['"\\]/g, '').split(/\brm\b([\s\S]*)/, 2)[1] || '');

/**
 * 되돌릴 수 없게 지우는 명령(rm -f 계열)이 명령 자리에 들었는지(순수 함수). Codex 가 전체 접근에서도 하지 않는 것(is_dangerous_command.rs)과 같은 범위예요.
 * command: 셸 글 또는 낱말 배열
 */
export const forcedRemove = (command) => (Array.isArray(command) ? removes(command.map(String), 0) : removesIn(command ?? '', 0));

/** 실제 자리(기호 링크를 따라감). 끊긴 링크처럼 어디에 쓰일지 모르면 '' */
function realSpot(path) {
  try { return realpathSync(path); } catch {}
  try { lstatSync(path); return ''; } catch {}
  const up = dirname(path);
  const at = up === path ? '' : realSpot(up);
  return at && join(at, basename(path));
}
const KEPT = new Set(['.git', '.codex', '.agents']); // workspace-write 에서도 Codex 가 쓰기를 막고 묻는 곳
/** 자동(작업 폴더에 쓰기)이 묻지 않고 고치는 파일인지 */
function inFolder(path, cwd) {
  const at = realSpot(resolve(cwd, String(path)));
  const root = realSpot(cwd);
  const rel = at && root ? relative(root, at) : '';
  return !!rel && !isAbsolute(rel) && rel.split('/')[0] !== '..' && !rel.split('/').some((x) => KEPT.has(x.toLowerCase()));
}

const wide = (a) => a.sandbox === 'danger-full-access' && a.approvalPolicy === 'never';
/**
 * 넓힌 뒤에 온 Codex 의 승인 요청을 새 방식대로 승인할지(순수 함수). d: describeApproval 의 결과, now: 지금 고른 방식, turn: 도는 차례가 실제로 열린 방식.
 * - 전체 접근: Codex 가 그 방식에서 스스로 하는 것(명령·고침·권한·접속·MCP 도구). 강제로 지우는 명령과 내 규칙(prompt)이 묻게 한 명령은 그 방식에서도
 *   하지 않으므로(exec_policy.rs) 물어요. MCP 서버가 직접 묻는 확인과 컴퓨터 사용도 물어요.
 * - 자동: 작업 폴더 안의 고침만. 명령은 샌드박스 밖에서 돌겠다는 요청이라 자동에서도 물어요.
 */
export function codexAnswers(d, { now, turn, cwd }) {
  if (!d || d.parts?.blank) return false;
  if (wide(now) && !wide(turn)) {
    if (d.kind === 'command') return !forcedRemove(d.argv?.length ? d.argv : d.detail) && !/` requires (?:human )?approval\b/.test(String(d.reason || ''));
    return d.kind === 'file' || ['permissions', 'network', 'mcpTool'].includes(d.request);
  }
  return now.sandbox === 'workspace-write' && now.approvalPolicy === 'on-request' && turn.sandbox === 'read-only'
    && d.kind === 'file' && !d.request && d.paths?.length > 0 && d.paths.every((p) => inFolder(p, cwd));
}

const NOT_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode', 'EnterPlanMode']);
// 종류를 싣지 않는 옛 Claude Code 의 안전 확인 글(함께 든 판의 바이너리에서 모음, 시험 CLAUDE_ASKS)
const SAFETY = /^Dangerous \w+ operation|could not be (?:fully )?checked|shell -c script|don't go ahead if you can't tell|requires explicit approval|safety checks did not run|OutsideWorkingDirectories/;
const DANGER = /^Dangerous /; // 지울 경로의 이름이 아래 까닭처럼 생겨도 이것이 먼저
// 안전 확인이지만 모든 권한 건너뛰기에서는 Claude Code 가 묻지 않는 것(bypassImmune 이 아님)
const LINK_ONLY = /is a symbolic link; rm removes the link, not what it points to$/;
const CALM = /^This command uses the `&` background operator|^Path contains suspicious Windows-specific patterns/;
/**
 * "모든 권한 건너뛰기"로 넓혔는데 그 표시 없이 연 Claude 세션이라 Claude Code 가 바꿔 주지 못할 때(claudeLive.mjs Host.skips), 온 요청을 승인할지(순수 함수).
 * 그 방식에서도 Claude Code 가 묻는 것(내 묻기 규칙·훅·위험한 삭제 같은 안전 확인)은 까닭을 보고 카드로 넘겨요. 명령 글만 보고 막지는 않아요.
 * 설정을 바꾸는 파일은 부른 쪽이 guardedWrite 로 봐요. opts: SDK canUseTool 의 정보(decisionReasonType·decisionReasonCode 는 SDK 가 형에 적지 않고 넘김)
 * asksShell(): 내 설정에 명령을 묻는 규칙이 있는지. 여러 명령을 묶은 것(subcommandResults)은 그 안의 규칙이 묻게 했는지를 알려 주지 않아요
 */
export function claudeSkips(tool, input = {}, opts = {}) {
  const why = String(opts.decisionReason || ''), type = opts.decisionReasonType || '';
  if (NOT_TOOLS.has(tool) || opts.matchedAskRule || opts.defaultToNo || opts.requiresUserInteraction || opts.decisionReasonCode) return false;
  if (type === 'rule' || type === 'hook' || /\brule\b|\bhook\b/i.test(why)) return false;
  if (type === 'subcommandResults' && !why) return !opts.asksShell?.();
  if (type !== 'safetyCheck' && type !== 'subcommandResults' && (type || !SAFETY.test(why))) return true;
  if (DANGER.test(why)) return false;
  // 까닭은 하나만 오므로, 지우는 명령이 함께 있으면 묻지 않는 까닭이어도 물어요
  return LINK_ONLY.test(why) || (CALM.test(why) && !/\b(?:rm|rmdir|unlink|shred|delete)\b/.test(String(input?.command || '')));
}

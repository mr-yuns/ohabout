// Codex 서비스 봇 실행의 바깥 쓰기 강제 승인 틈 막기(서비스 봇 설계안 6.4·결정 19, 9절 PR 9에서 보강).
//
// 틈: Codex 는 사용자 execpolicy 규칙(~/.codex/rules/*.rules)의 decision="allow" 에 맞는 명령을 승인 방식(approvalPolicy)과 상관없이
//     묻지 않고 실행해요(모든 조각이 allow 면 샌드박스 밖에서도). 그래서 "전체 접근 → 자동 + 주인 검토"로 낮춰도(execute.mjs forcedAccess)
//     사용자가 `git push` 를 allow 해 두었으면 `git push --force` 가 승인 없이 나가요(codex-rs core/src/exec_policy.rs, rust-v0.172.0).
// 막는 법: 규칙은 여러 층(시스템·사용자·프로젝트)을 모두 합치고 맞은 규칙 가운데 가장 엄한 결정을 따라요(execpolicy/src/policy.rs:
//     matched_rules…decision().max(), Allow < Prompt < Forbidden). 그래서 실행 폴더(cwd)의 프로젝트 규칙 `.codex/rules/ohabout-guard.rules` 에
//     decision="prompt" 규칙을 두면 사용자 allow 를 이겨 늘 승인 요청(item/commandExecution/requestApproval)으로 와요. 승인은 실행기가
//     자동 검토 대신 주인에게 물어요(reviewer 'user'). app-server 는 쓸 수 있는 cwd 로 thread/start 하면 그 폴더를 믿는 프로젝트로 보고
//     프로젝트 규칙을 읽어요. 에이전트는 workspace-write 에서 .codex 를 고칠 수 없어요(보호 경로).
// 규칙은 낱말 앞부분(prefix)만 맞춰서 "어디든 --force 가 있으면" 을 나타낼 수 없어, 서비스 봇 실행에서는 아래 명령을 통째로 물어요
//     (git push 전부·git merge·gh pr merge/review/close·gh issue close·gh api·gh release delete·gh repo delete·glab mr merge/approve/close·glab issue close·glab api
//      ·jira issue delete/move/transition·acli jira workitem delete/transition·slack chat send/delete, curl·wget·http·xh·cp·mv·rm).
// 봇 홈(botCodexHome.mjs)에는 내 ~/.codex/rules 를 싣지 않아요(보안 리뷰 H3). 이 규칙은 실행 폴더 저장소에 원래 있던 allow 를 이기려는 것이에요.
// 저장소 안 폴더면 .git/info/exclude 에 .codex/rules/ohabout-guard.rules 를 더해 커밋에 섞이지 않게 해요. 시험: test/svcCodexGuard.test.mjs
// 보안 리뷰 H3 남은 것: 저장소가 스스로 둔 .codex/rules(우리 가드 밖의 allow 는 샌드박스·승인을 건너뜀)·.codex/config.toml(샌드박스·MCP 서버를 바꿈)은
// 프롬프트 글로 막을 수 없어, 그런 파일이 실행 폴더~저장소 맨 위에 있으면 실행하기 전에 주인에게 물어요(projectCodexFiles, execute.mjs).
import { execFile } from 'node:child_process';
import { appendFile, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { t as tr, createI18n } from '../../core/i18n/index.mjs';

export const GUARD_FILE = join('.codex', 'rules', 'ohabout-guard.rules');
const MARK = '# ohabout 서비스 봇 강제 승인 규칙(앱이 만들고 고쳐요. 지우면 다음 실행에서 다시 만들어요)'; // hangul-ok: 규칙 파일의 표지 주석(파일이 우리 것인지 알아보는 값이라 언어와 상관없이 같아야 해요)
// [낱말 앞부분, 까닭 id(main.codexGuard.why.*: 승인 창에 보일 때 말로 바꿔요)]
export const GUARD_PREFIXES = [
  [['git', 'push'], 'push'],
  [['git', 'merge'], 'merge'],
  [['gh', 'pr', 'merge'], 'prMerge'],
  [['gh', 'pr', 'review'], 'prReview'],
  [['gh', 'pr', 'close'], 'prClose'],
  [['gh', 'issue', 'close'], 'issueClose'],
  [['gh', 'api'], 'githubApi'],
  [['gh', 'release', 'delete'], 'releaseDelete'],
  [['gh', 'repo', 'delete'], 'repoDelete'],
  [['glab', 'mr', 'merge'], 'mrMerge'],
  [['glab', 'mr', 'approve'], 'mrApprove'],
  [['glab', 'mr', 'close'], 'mrClose'],
  [['glab', 'issue', 'close'], 'issueClose'],
  [['glab', 'api'], 'gitlabApi'],
  // Jira 이슈 지우기·상태 바꾸기(PR 10): jira-cli·Atlassian CLI. curl 은 아래에서 통째로 물어요
  [['jira', 'issue', 'delete'], 'jiraDelete'],
  [['jira', 'issue', 'move'], 'jiraTransition'],
  [['jira', 'issue', 'transition'], 'jiraTransition'],
  [['acli', 'jira', 'workitem', 'delete'], 'jiraDelete'],
  [['acli', 'jira', 'workitem', 'transition'], 'jiraTransition'],
  [['slack', 'chat', 'send'], 'slackPost'],
  [['slack', 'chat', 'delete'], 'slackDelete'],
  // Gmail·Calendar(PR 12): CLI 로 메일 보내기·일정 지우기. curl 은 아래에서 통째로 물어요
  [['gcalcli', 'delete'], 'calendarDelete'],
  [['gam', 'sendemail'], 'mailSend'],
  [['gog', 'gmail', 'send'], 'mailSend'],
  [['gog', 'calendar', 'delete'], 'calendarDelete'],
  // 네트워크·파일 옮기기·지우기(보안 리뷰 H3): 프로젝트(저장소)의 .codex/rules 에 allow 가 있어도 샌드박스 밖에서 묻지 않고 돌지 않게 통째로 물어요.
  // (봇 홈에는 내 규칙을 싣지 않지만, 실행 폴더 저장소의 규칙은 Codex 가 자동 신뢰로 읽어요.)
  [['curl'], 'curl'],
  [['wget'], 'wget'],
  [['http'], 'httpie'],
  [['https'], 'httpie'],
  [['xh'], 'xh'],
  [['cp'], 'cp'],
  [['mv'], 'mv'],
  [['rm'], 'rm'],
];

/** 규칙 파일 글(Starlark prefix_rule) */
export function guardRules(locale) {
  const tr2 = locale ? createI18n(locale).t : tr;
  const q = (s) => JSON.stringify(s);
  return [MARK, ...GUARD_PREFIXES.map(([p, why]) => `prefix_rule(pattern=[${p.map(q).join(', ')}], decision="prompt", justification=${q(tr2('main.codexGuard.justification', { why: tr2(`main.codexGuard.why.${why}`) }))})`), ''].join('\n');
}

const run = (cmd, args, cwd) => new Promise((res) => execFile(cmd, args, { cwd, timeout: 5000 }, (err, out) => res(err ? '' : String(out).trim())));

/**
 * 실행 폴더에 강제 승인 규칙을 둬요(없거나 옛 글이면 다시 씀). 남이 만든 같은 이름 파일(표지 없음)은 건드리지 않고 false.
 * → true(규칙이 있음) | false
 */
export async function ensureCodexGuard(cwd, { git = run } = {}) {
  if (!cwd || !isAbsolute(cwd)) return false;
  const file = join(cwd, GUARD_FILE);
  const want = guardRules();
  let cur = null;
  try { cur = await readFile(file, 'utf8'); } catch {}
  if (cur !== null && !cur.startsWith(MARK)) return false;
  if (cur !== want) {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, want, 'utf8');
  }
  // 저장소 안이면 커밋에 섞이지 않게(worktree 도 공통 info/exclude)
  const ex = await git('git', ['rev-parse', '--git-path', 'info/exclude'], cwd);
  if (ex) {
    const path = isAbsolute(ex) ? ex : resolve(cwd, ex);
    const prefix = await git('git', ['rev-parse', '--show-prefix'], cwd);
    const line = `/${prefix}${GUARD_FILE.split('\\').join('/')}`;
    let text = '';
    try { text = await readFile(path, 'utf8'); } catch {}
    if (!text.split('\n').includes(line)) {
      await mkdir(dirname(path), { recursive: true });
      await appendFile(path, `${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`, 'utf8');
    }
  }
  return true;
}

const exists = async (p) => { try { await stat(p); return true; } catch { return false; } };

/**
 * Codex 가 실행 폴더에서 읽는 저장소 쪽 설정: 실행 폴더에서 저장소 맨 위(.git 이 있는 폴더)까지 올라가며 .codex/config.toml 과
 * .codex/rules/*.rules(우리가 둔 가드 규칙은 빼고)를 찾아요. 저장소 밖이면 실행 폴더만 봐요. → 찾은 경로 목록
 */
export async function projectCodexFiles(cwd, { maxUp = 30 } = {}) {
  if (!cwd || !isAbsolute(cwd)) return [];
  const out = [];
  const guard = resolve(cwd, GUARD_FILE);
  let dir = resolve(cwd);
  const inRepo = await (async () => { for (let d = dir, i = 0; i < maxUp; i++) { if (await exists(join(d, '.git'))) return true; const up = dirname(d); if (up === d) return false; d = up; } return false; })();
  for (let i = 0; i < maxUp; i++) {
    const cfg = join(dir, '.codex', 'config.toml');
    if (await exists(cfg)) out.push(cfg);
    let names = [];
    try { names = await readdir(join(dir, '.codex', 'rules')); } catch {}
    for (const n of names.sort()) {
      if (!n.endsWith('.rules')) continue;
      const f = join(dir, '.codex', 'rules', n);
      if (f === guard) {
        let text = '';
        try { text = await readFile(f, 'utf8'); } catch {}
        if (text === guardRules() || text === guardRules('ko') || text === guardRules('en')) continue; // 우리가 둔 그대로인 가드(언어를 바꾼 뒤에 쓴 것이어도)
      }
      out.push(f);
    }
    if (!inRepo || (await exists(join(dir, '.git')))) break;
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return out;
}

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
export const GUARD_MARK = '# ohabout 서비스 봇 강제 승인 규칙(앱이 만들고 고쳐요. 지우면 다음 실행에서 다시 만들어요)'; // hangul-ok: 규칙 파일의 표지 주석(파일이 우리 것인지 알아보는 값이라 언어와 상관없이 같아야 해요)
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
// 위 규칙을 피해 가는 꼴(2026-12-21 보안 검토 H1): `/usr/bin/git push -f`(절대 경로), `git --no-pager push`·`git -C . push`(앞에 전역 옵션),
// `env git push --force`(감싸는 명령). 규칙은 낱말 앞부분만 맞추므로 꼴마다 줄을 더해요. 맞으면 승인 요청으로 와서
// 실행기의 판정(extGuard.forcedCommand: 전역 옵션·경로·감싸는 명령을 벗겨 봄)이 바깥 쓰기인지 가려요.
//   - 절대 경로 꼴(PATH_PREFIXES): 위 명령과 똑같은 일이라 늘 둬요(읽기 명령을 더 묻지 않아요).
//   - 넓힌 꼴(WIDE_PREFIXES): '나 대신 판단'·'모든 권한'(policy.lenientAccess)으로 도는 실행에만 둬요(ensureCodexGuard wide, 재검토 N1).
//     그 실행은 실행부가 분명한 바깥 쓰기가 아닌 승인 요청을 바로 허용해요(execute.lenientCodexAsk). 그래서 주인에게 묻는 일이 늘지 않아요.
//     다른 승인 방식에 두면 `git -C . status` 같은 읽기 명령까지 주인에게 물어요.
//     · 인자 없는 git 전역 옵션(--no-pager·-P 등)과 감싸는 명령(env·command·exec·nohup·xargs 등)은 바로 뒤에 위 명령이 올 때만 맞춰요.
//     · 인자를 받는 git 전역 옵션(-C <폴더>·-c <설정> 등)은 그 인자가 아무 낱말이나 될 수 있어 옵션까지만 맞춰요
//       (규칙에 '아무 낱말'이 없어요: codex 0.177 execpolicy check 로 확인). 넓힌 꼴은 lenient 실행에만 두므로 읽기 명령이면 실행부가 바로 허용해요.
//     · sudo·doas 는 권한을 바꿔서 그것만으로 맞춰요.
// 막지 못하는 꼴(한 낱말에 붙은 `--git-dir=x`, `env FOO=1 git …`·`timeout 30 git …` 처럼 가운데 낱말이 바뀌는 것)은 규칙으로 적을 수 없어요.
// 그런 명령도 봇 실행은 '자동'(네트워크 없음) 샌드박스라 밖으로 나가려면 승인 요청으로 오고, 저장소 쪽 allow 규칙은 실행 전에 주인에게 물어요(projectCodexFiles).
// host_executable() 은 옛 Codex 가 규칙 파일을 읽지 못할 수 있어 쓰지 않고 절대 경로를 낱말로 적어요(codex 0.177 execpolicy check 로 확인).
const BIN_DIRS = { git: ['/usr/bin', '/opt/homebrew/bin', '/usr/local/bin'], gh: ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'], glab: ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'],
  curl: ['/usr/bin', '/opt/homebrew/bin', '/usr/local/bin'], wget: ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'], cp: ['/bin'], mv: ['/bin'], rm: ['/bin'] };
const GIT_FLAGS = ['--no-pager', '-P', '--paginate', '-p', '--bare', '--no-replace-objects', '--literal-pathspecs', '--glob-pathspecs', '--noglob-pathspecs', '--icase-pathspecs', '--no-optional-locks'];
const GIT_ARG_OPTIONS = ['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env'];
const WRAP_ALWAYS = ['sudo', 'doas'];
const WRAP_BEFORE = ['env', 'command', 'exec', 'nohup', 'xargs', 'time', 'caffeinate', 'builtin', 'noglob', 'nocorrect'];

function prefixList(groups) {
  const out = [];
  const seen = new Set();
  for (const [p, why] of groups) { const k = p.join('\0'); if (!seen.has(k)) { seen.add(k); out.push([p, why]); } }
  return out;
}
/** 절대 경로 꼴(늘 둠) */
export const PATH_PREFIXES = prefixList(GUARD_PREFIXES.flatMap(([[head, ...rest], why]) => (BIN_DIRS[head] || []).map((dir) => [[`${dir}/${head}`, ...rest], why])));
/** 넓힌 꼴까지 모두(lenient 실행에만) */
export const WIDE_PREFIXES = prefixList([
  ...GUARD_PREFIXES, ...PATH_PREFIXES,
  ...GIT_FLAGS.flatMap((opt) => GUARD_PREFIXES.filter(([[h]]) => h === 'git').map(([[, ...rest]]) => [['git', opt, ...rest], 'gitOptions'])),
  ...GIT_ARG_OPTIONS.map((opt) => [['git', opt], 'gitOptions']),
  ...WRAP_ALWAYS.map((w) => [[w], 'wrapped']),
  ...WRAP_BEFORE.flatMap((w) => GUARD_PREFIXES.map(([p]) => [[w, ...p], 'wrapped'])),
]);
/** 실행에 둘 규칙 목록. wide: lenient 실행(넓힌 꼴까지) */
export const guardPrefixes = ({ wide = false } = {}) => (wide ? WIDE_PREFIXES : prefixList([...GUARD_PREFIXES, ...PATH_PREFIXES]));

/** 규칙 파일 글(Starlark prefix_rule). wide: lenient 실행에 두는 넓힌 꼴까지 */
export function guardRules(locale, { wide = false } = {}) {
  const tr2 = locale ? createI18n(locale).t : tr;
  const q = (s) => JSON.stringify(s);
  return [GUARD_MARK, ...guardPrefixes({ wide }).map(([p, why]) => `prefix_rule(pattern=[${p.map(q).join(', ')}], decision="prompt", justification=${q(tr2('main.codexGuard.justification', { why: tr2(`main.codexGuard.why.${why}`) }))})`), ''].join('\n');
}

const run = (cmd, args, cwd) => new Promise((res) => execFile(cmd, args, { cwd, timeout: 5000 }, (err, out) => res(err ? '' : String(out).trim())));

/**
 * 실행 폴더에 강제 승인 규칙을 둬요(없거나 옛 글이면 다시 씀). 남이 만든 같은 이름 파일(표지 없음)은 건드리지 않고 false.
 * → true(규칙이 있음) | false
 */
export async function ensureCodexGuard(cwd, { git = run, wide = false } = {}) {
  if (!cwd || !isAbsolute(cwd)) return false;
  const file = join(cwd, GUARD_FILE);
  const want = guardRules(undefined, { wide });
  let cur = null;
  try { cur = await readFile(file, 'utf8'); } catch {}
  if (cur !== null && !cur.startsWith(GUARD_MARK)) return false;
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
        if ([false, true].some((wide) => [undefined, 'ko', 'en'].some((loc) => text === guardRules(loc, { wide })))) continue; // 우리가 둔 그대로인 가드(언어를 바꾼 뒤·넓힌 꼴이어도)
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

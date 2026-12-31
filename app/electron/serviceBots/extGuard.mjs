// 서비스 봇 실행의 바깥 쓰기 강제 승인과 원본으로 나가는 글 검사(서비스 봇 설계안 6.3·6.4, 결정 19, 9절 PR 8).
//   forcedApproval(도구, 입력): 권한 방식(모든 권한·나 대신 판단 포함)과 상관없이 주인 승인을 받아야 하는 도구 호출인지.
//     판정할 수 없는 명령은 '매번 묻기'·'편집 자동 수락'에서만 강제로 물어요(unsureToo). '나 대신 판단'·'모든 권한'이면 그 방식이 정해요(2026-12-21).
//   forcedRequest(승인 요청): 플랫폼마다 다른 승인 요청 모양(Codex 명령·MCP 도구, ACP 제목)을 맞춰 forcedApproval 로 봐요.
//     · 명령 모양: git merge · git push --force/-f/--force-with-lease/+refspec/--delete/:branch/--mirror · gh pr merge·review --approve/--request-changes·close
//       · gh issue close · gh api -X DELETE 또는 …/merge · gh release delete · gh repo delete · glab mr merge·approve·close · glab issue close · glab api -X DELETE
//       · Jira 이슈 지우기·상태 바꾸기(전환): jira issue delete·move·transition(jira-cli), acli jira workitem delete·transition·archive,
//         curl·wget·http 로 Jira REST …/issue/<키> DELETE 또는 …/issue/<키>/transitions, GitLab REST …/merge_requests/<n>/merge·approve (PR 10)
//     · ohabout 연결 도구(공급자 PR 이 붙임): gmail_send · calendar_delete · calendar_invite · slack_post · jira_transition · issue_close
//       · 다른 MCP 서버의 Jira 전환·지우기 도구(transitionJiraIssue·deleteJiraIssue·jira_delete_issue 등)와 GitLab MR 병합 도구(merge_merge_request 등)
//     · Slack 쓰기·지우기(원본 답은 서버가 쓰므로, 에이전트가 직접 쓰는 것은 모두 다른 채널·DM 글이에요. PR 11): curl 등으로 slack.com/api/chat.postMessage·
//       chat.update·chat.delete·chat.scheduleMessage·chat.postEphemeral·chat.meMessage·files.upload·files.delete, slack-cli(slack chat send 등),
//       MCP 도구 slack_send_message·slack_post_message·slack_delete_message·slack_update_message·slack_schedule_message·conversations_add_message 꼴,
//       서버 이름에 slack 이 든 MCP 서버의 post·send·update·delete·reply·schedule 도구(mcp__slack__post_message 등, 재검토 N7)
//     · Gmail·Calendar 바깥 쓰기(PR 12, 결정 19·20): 메일 보내기·지우기·휴지통, 일정 지우기·거절·참석자에게 초대 보내기.
//       ohabout 도구 gmail_send·gmail_delete·gmail_trash·calendar_delete·calendar_decline·calendar_invite, 다른 MCP 서버의 Google 도구
//       (send_gmail_message·send_email·delete_event·respond_to_event 꼴, 서버 이름에 gmail·google·calendar 가 든 것의 보내기·답장·지우기·거절),
//       curl 등으로 Gmail API …/messages/send·…/drafts/send·…/messages/<id>(DELETE)·/trash·batchDelete, Calendar API …/events/<id> DELETE·거절(declined) 고치기,
//       gcalcli delete·gam sendemail·gog gmail send 꼴. 초안 만들기(drafts.create)·읽기는 그대로예요(메일은 초안이 기본)
//   outboundProblem(글, 막을 것): 공개 저장소·외부 사람이 있는 채널로 나가는 답에 봇 폴더 경로·이 Mac 경로(~/·/Users·/private/var·/Volumes)·
//     Mac 이름·사용자 이름·메일 주소·내부 호스트·IP 가 들었는지. 원본 답·Gmail 초안·Calendar 메모·PR 본문 모두 이 검사를 거쳐요(보안 리뷰 M3).
//   명령은 셸 문법으로 나눠 단순 명령마다 봐요(shellWords.mjs, 보안 리뷰 H2). 다 알 수 없는 모양(치환·eval·하위 셸·인터프리터 -c/-e·스크립트 실행·
//   변수 명령·| sh·PATH 같은 환경 변수·git 별칭이 될 수 있는 하위 명령)은 '판정할 수 없는 명령'으로 강제 승인해요(기본 거부, '매번 묻기'·'편집 자동 수락'만).
//   git push 는 force·지우기·--prune·-o·--tags 와 기본·보호 브랜치(main·master 등)·현재 브랜치(HEAD)·대상 없는 꼴, gh·glab 의 api 쓰기(graphql 포함)·
//   CI 실행·비밀값·별칭·확장, curl 등의 GitHub·GitLab REST 쓰기, GitHub MCP 의 PR 병합·저장소 바로 쓰기도 물어요.
//   셸 예약어(if·then·do·while·!)와 zsh 앞 명령(noglob·nocorrect·=cmd·- cmd·repeat N)은 벗겨서 뒤의 명령을 보고, git push 긴 옵션은 줄임(--delet)도 풀어요.
//   이름으로 정한 스크립트를 돌리는 도구(make·npm run·npx·yarn 스크립트 등)와, 모르는 프로그램 뒤에 gh·git·curl·셸 같은 이름이 나오는 꼴(arch -arm64 gh …)은 판정 불가로 봐요.
//   curl·wget·http 는 붙여 쓴 옵션(-sXPUT)까지 읽고 주소를 URL 로 풀어 호스트를 비교하며, 접속할 곳을 바꾸는 옵션(--connect-to·--resolve·Host 헤더·IP 주소)으로 쓰면 물어요.
// 시험: test/svcConnect.test.mjs·test/svcShellGuard.test.mjs(리뷰어 탐침 표)
// 실행부에서 걸러지는 곳: Claude 는 PreToolUse 훅(ai/claude.mjs chatPreToolUse force, 모든 권한 방식에서도 돎),
// Codex 는 "전체 접근"을 "자동"으로 낮추고 승인을 늘 주인이 하게(자동 검토 끔) 해서 네트워크·저장소 밖 쓰기가 승인으로 오게, ACP 는 "모든 권한"을 "편집 자동 수락"으로 낮춰
// 명령이 늘 승인으로 오게 해요(execute.mjs). 승인으로 온 호출은 실행기가 이 함수로 다시 보고 까닭을 붙여 주인에게 물어요(runner.mjs).

import { argvWords, parseShell } from './shellWords.mjs';
import { COLOR_KEY, harmlessConfig, readCloneArgs, readConfigArgs } from './gitConfigKeys.mjs';
import { t as tr } from '../../core/i18n/index.mjs';
import { fileSay, hasUnseen, shellJoin } from '../../core/askParts.mjs';
import { claudeAsk } from '../ai/claudeAsk.mjs';

// 라벨은 쓸 때 말(t)로 바뀌어야 해서 값이 아니라 읽을 때 찾는 접근자로 둬요(모듈이 열릴 때 t 를 부르지 않음).
const FORCED_TOOL_IDS = ['gmail_send', 'calendar_delete', 'calendar_invite', 'slack_post', 'jira_transition', 'issue_close', 'gmail_delete', 'gmail_trash', 'gmail_send_draft', 'calendar_decline'];
export const FORCED_TOOLS = Object.defineProperties({}, Object.fromEntries(FORCED_TOOL_IDS.map((id) => [id, { enumerable: true, get: () => tr(`main.extGuard.tool.${id}`) }])));
// 이름에 이 꼴이 든 MCP 도구는 Jira 이슈 전환·지우기, GitLab MR 병합이에요(Atlassian·GitLab MCP 서버마다 이름이 달라 꼴로 봐요)
const FORCED_TOOL_RE = [
  [/(?:transition|delete|remove)[_-]?jira[_-]?(?:issue|workitem)|jira[_-]?(?:issue[_-]?)?(?:delete|transition|remove)/i, 'jiraTransition'],
  [/(?:merge|accept)[_-]?merge[_-]?request|merge[_-]?mr\b|gitlab[_-]?merge/i, 'gitlabMerge'],
  [/merge[_-]?pull[_-]?request|pull[_-]?request[_-]?merge|(?:^|[_-])merge[_-]?pr(?:$|[_-])|enable[_-]?auto[_-]?merge/i, 'githubMerge'],
  // PR 리뷰 쓰기(승인·변경 요청·제출): 읽기(get·list·search)는 빼요
  [/^(?!get|list|search|read)(?:.*pull[_-]?request[_-]?review|.*submit[_-]?pending|approve[_-]?(?:pull[_-]?request|pr|merge[_-]?request|mr)\b)/i, 'review'],
  [/slack[_-]?(?:send|post|delete|update|schedule|reply)[_-]?(?:message|reply|thread|to[_-]?thread)?|(?:send|post|delete|update|schedule)[_-]?slack[_-]?message|conversations[_-]?add[_-]?message|chat[_-]?(?:post|delete|update)[_-]?message/i, 'slack'],
  // 이름 앞에 메일이 오는 꼴(acmework_mail_send·mail_reply·mail_forward)도 보내기예요. 답장 준비(mail_prepare_reply)·서명 고치기는 빼요
  [/(?:send|forward|reply)[_-]?(?:gmail|e?mail)(?:[_-]?(?:message|draft))?|gmail[_-]?(?:send|forward|delete|trash|batch[_-]?delete|batch[_-]?modify)|(?:delete|trash)[_-]?(?:gmail|e?mail)(?:[_-]?(?:message|thread))?s?\b|send[_-]?draft|(?:^|[_-])e?mail[_-]?(?:send|forward|reply)(?:$|[_-])/i, 'mail'],
  [/(?:delete|remove|cancel|decline)[_-]?(?:calendar[_-]?)?event|calendar[_-]?(?:delete|decline|cancel)|respond[_-]?to[_-]?(?:calendar[_-]?)?event|rsvp/i, 'calendar'],
];
const forcedReason = () => tr('main.extGuard.forcedReason');
// 맨 도구 이름 꼴(띄어쓰기 없는 낱말): acmework_mail_send · send-email · gmail.send
const BARE_TOOL = /^[A-Za-z][A-Za-z0-9_.-]{2,119}$/;
// 실행기(runner.mjs)가 문자열처럼 이어 붙여 써서 toString 으로 읽을 때 찾는 값으로 둬요.
export const FORCED_REASON = { toString: forcedReason };

// ---------- 명령 판정(H2): 셸 문법으로 나눈 뒤(shellWords.parseShell) 단순 명령마다 봐요.
// 다 알 수 없는 모양은 강제 승인으로 돌려요(기본 거부): 명령 치환·eval·source·하위 셸·묶음·함수, 인터프리터 -c/-e·스크립트 실행,
// 셸에 표준 입력으로 넣기(| sh), 변수·글롭으로 정해지는 명령 이름, 명령을 바꾸는 환경 변수(PATH·GIT_SSH_COMMAND 등), git 별칭이 될 수 있는 하위 명령.
// 셸 -c 의 글(Codex·ACP 의 ['/bin/zsh','-lc','…'] 포함)은 다시 나눠서 봐요(모든 명령이 셸을 거치므로 셸 자체는 막지 않음).
const MAX_DEPTH = 6;
const unsurePrefix = () => tr('main.extGuard.unsurePrefix');
const unsureReason = () => tr('main.extGuard.unsureReason');
export { unsurePrefix, unsureReason, forcedReason };
const unsure = (why) => ({ unsure: tr('main.extGuard.unsureLabel', { prefix: unsurePrefix(), why }) });
const SYSTEM_DIRS = new Set(['/bin', '/usr/bin', '/usr/local/bin', '/opt/homebrew/bin', '/sbin', '/usr/sbin', '/opt/local/bin']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'pdksh', 'fish', 'csh', 'tcsh', 'ash', 'yash', 'busybox']);
const INTERPRETERS = /^(?:python[0-9.]*|pypy[0-9.]*|node|nodejs|deno|bun|ruby|irb|perl[0-9.]*|php[0-9.]*|lua(?:jit|[0-9.]*)?|osascript|pwsh|powershell|tclsh[0-9.]*|wish|rscript|julia|groovy|swift|jshell|scala|kotlin|elixir|erl|escript|guile|racket|sbcl|runghc|runhaskell|ts-node|tsx|jxa)$/i;
const AWKS = new Set(['awk', 'gawk', 'nawk', 'mawk']);
// 다른 명령을 대신 실행하는 도구(셸·스케줄러·원격): 무엇을 실행할지 글만으로 다 알 수 없어요
const RUNNERS = new Set(['watch', 'script', 'su', 'ssh', 'parallel', 'at', 'batch', 'crontab', 'launchctl', 'tmux', 'screen', 'flock', 'expect', 'nsenter', 'chroot', 'runuser', 'pkexec']);
const EVALS = new Set(['eval', 'source', '.', 'alias', 'hash', 'trap', 'fc', 'enable', 'function', 'coproc', 'select']);
// 명령이 무엇을 실행하는지 바꾸는 환경 변수
// 셸 예약어: 뒤의 낱말이 명령이에요(if gh …; then gh …; do gh …). for·case 머리는 낱말이 자료예요.
const KEYWORDS = new Set(['if', 'then', 'elif', 'else', 'while', 'until', 'do', '!']);
const KEYWORD_ENDS = new Set(['fi', 'done', 'esac']);
// zsh 앞 명령: noglob·nocorrect·'-'(argv0 에 - 붙이기)는 뒤의 명령을 그대로 실행해요. repeat N 은 N 번 실행.
const PRECOMMANDS = new Set(['noglob', 'nocorrect', '-']);
// 이름이 정한 스크립트(Makefile·package.json scripts·패키지 실행 파일)를 실행하는 도구: 글만으로 무엇을 할지 알 수 없어요(bash ./m.sh 와 같음)
const SCRIPT_TOOLS = new Set(['make', 'gmake', 'bmake', 'just', 'task', 'rake', 'npx', 'pnpx', 'bunx', 'uvx']);
const SCRIPT_SUBS = {
  npm: ['run', 'run-script', 'rum', 'urn', 'exec', 'x', 'test', 't', 'tst', 'start', 'stop', 'restart', 'explore'],
  yarn: null, pnpm: null, // null: 알려진 하위 명령이 아니면 스크립트 이름으로 실행해요(yarn build)
  uv: ['run', 'tool'], pipx: ['run'], poetry: ['run'], pdm: ['run'], hatch: ['run'], cargo: ['run'], go: ['run', 'generate'],
};
const PM_BUILTINS = new Set(['add', 'install', 'i', 'remove', 'rm', 'uninstall', 'info', 'list', 'ls', 'why', 'outdated', 'audit', 'view', 'help', 'init', 'cache', 'store', 'licenses', 'upgrade', 'up', 'update', 'link', 'unlink', 'pack', 'import', 'prune', 'config', 'set', 'version', '--version', '-v']);
// 뒤 낱말이 그대로 명령이 되는지 모르는 프로그램(arch·rlwrap·direnv exec·op run·hyperfine 등) 뒤에 이 이름이 나오면 판정 불가로 봐요
const RISKY_WORDS = new Set(['git', 'gh', 'glab', 'curl', 'wget', 'http', 'https', 'xh', 'xhs', 'jira', 'acli', 'gam', 'gog', 'gws', 'slack', 'gcalcli', 'sudo', 'doas', 'eval', 'xargs', 'ssh', 'sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'csh', 'tcsh']);
// 인자가 자료일 뿐 명령으로 실행되지 않는 프로그램(이름 검사를 건너뛰어요): 글 찍기·찾기·파일 다루기
const PASSIVE = new Set(['echo', 'printf', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'jq', 'yq', 'cat', 'bat', 'less', 'more', 'head', 'tail', 'wc', 'ls', 'eza', 'exa', 'tree', 'mkdir', 'rmdir', 'touch', 'cd', 'pushd', 'popd', 'test', '[', '[[', 'type', 'which', 'whereis', 'man', 'tldr', 'help', 'true', 'false', ':', 'basename', 'dirname', 'realpath', 'readlink', 'stat', 'file', 'du', 'df', 'pwd', 'date', 'sleep', 'diff', 'cmp', 'comm', 'cut', 'tr', 'uniq', 'column', 'nl', 'cp', 'mv', 'rm', 'ln', 'chmod', 'chown', 'wait', 'exit', 'return', 'shift', 'read', 'unset', 'set', 'pbcopy', 'pbpaste']);
const riskyToken = (tok) => {
  const name = tok.slice(tok.lastIndexOf('/') + 1).replace(/^=/, '');
  return !!name && (RISKY_WORDS.has(name) || INTERPRETERS.test(name));
};
const RISKY_ENV = /^(?:PATH|BASH_ENV|ENV|ZDOTDIR|SHELLOPTS|BASHOPTS|PS4|PROMPT_COMMAND|IFS|CDPATH|HOME|XDG_CONFIG_HOME|LD_\w+|DYLD_\w+|EDITOR|VISUAL|PAGER|BROWSER|SSH_ASKPASS|SUDO_ASKPASS|NODE_OPTIONS|NODE_PATH|PYTHON\w*|PERL5\w*|PERLLIB|RUBY\w*|GH_PAGER|GH_BROWSER|GLAB_PAGER|GIT_(?:SSH|SSH_COMMAND|PROXY_COMMAND|EXEC_PATH|CONFIG\w*|ASKPASS|EDITOR|SEQUENCE_EDITOR|PAGER|EXTERNAL_DIFF|DIR|COMMON_DIR|TEMPLATE_DIR))$/;
const gitVar = (names) => names.find((n) => /^GIT_\w+$/.test(n) && RISKY_ENV.test(n));
const ASSIGN = /^([A-Za-z_][A-Za-z0-9_]*)\+?=/;

// 감싸는 명령: 옵션을 건너뛰고 뒤의 명령을 봐요. val: 값을 받는 옵션, stop: 셸을 여는 옵션(판정 불가), noexec: 실행하지 않는 옵션, pos: 명령 앞의 위치 인자 수
const WRAP = {
  sudo: { val: ['-u', '-g', '-h', '-C', '-D', '-p', '-r', '-t', '-T', '-U', '--user', '--group', '--host', '--prompt', '--chdir', '--role', '--type', '--close-from', '--other-user', '--command-timeout'], stop: ['-s', '-i', '--shell', '--login', '-e', '--edit'], noexec: ['-l', '--list', '-v', '--validate', '-V', '--version', '-k', '-K'] },
  doas: { val: ['-u', '-C'], stop: ['-s'] },
  env: { val: ['-u', '--unset', '-C', '--chdir', '-P'], split: ['-S', '--split-string'], assign: true },
  command: { noexec: ['-v', '-V'] },
  builtin: {}, nohup: {}, setsid: {}, unbuffer: {}, chronic: {}, nocache: {},
  exec: { val: ['-a'] },
  time: {}, gtime: {},
  nice: { val: ['-n', '--adjustment'] },
  timeout: { val: ['-s', '--signal', '-k', '--kill-after'], pos: 1 },
  gtimeout: { val: ['-s', '--signal', '-k', '--kill-after'], pos: 1 },
  ionice: { val: ['-c', '-n', '-p', '-t', '--class', '--classdata', '--pid'] },
  caffeinate: { val: ['-t', '-w'] },
  stdbuf: { val: ['-i', '-o', '-e', '--input', '--output', '--error'] },
  taskset: { pos: 1 }, chrt: { pos: 1 },
  xargs: { val: ['-I', '-n', '-P', '-L', '-l', '-s', '-d', '-E', '-e', '-a', '-R', '-S', '--max-args', '--max-procs', '--delimiter', '--arg-file', '--replace', '--max-lines', '--max-chars', '--eof'] },
};

const GIT_SUBS = new Set(('add am annotate apply archive bisect blame branch bugreport bundle cat-file check-attr check-ignore check-mailmap check-ref-format checkout checkout-index cherry cherry-pick citool clean clone column commit commit-graph commit-tree config count-objects credential describe diagnose diff diff-files diff-index diff-tree difftool fast-export fast-import fetch fetch-pack filter-branch fmt-merge-msg for-each-ref for-each-repo format-patch fsck gc get-tar-commit-id grep gui hash-object help init instaweb interpret-trailers lfs log ls-files ls-remote ls-tree mailinfo mailsplit maintenance merge merge-base merge-file merge-index merge-tree mktag mktree mv name-rev notes pack-objects pack-refs patch-id prune pull push range-diff read-tree rebase reflog remote repack replace request-pull rerere reset restore rev-list rev-parse revert rm send-email shortlog show show-branch show-index show-ref sparse-checkout stash status stripspace submodule switch symbolic-ref tag unpack-file unpack-objects update-index update-ref update-server-info var verify-commit verify-pack verify-tag version whatchanged worktree').split(' '));
// 하위 명령 앞에 와도 되는, 값을 따로 받지 않는 옵션
const GIT_FLAG = /^(?:-[pPvh]|--(?:paginate|no-pager|no-replace-objects|no-lazy-fetch|no-optional-locks|no-advice|(?:literal|glob|noglob|icase)-pathspecs|bare|version|help|html-path|man-path|info-path|exec-path|(?:git-dir|work-tree|namespace|attr-source|list-cmds)=[\s\S]*))$/;
// git -c 로 줘도 되는 설정(명령을 실행하거나 원격·별칭을 바꾸지 않는 것)
const SAFE_GIT_KEY = /^(?:user\.(?:name|email)|advice\.[a-z0-9]+|core\.(?:quotepath|autocrlf|safecrlf|longpaths|abbrev|commentchar|commentstring)|init\.defaultbranch|commit\.gpgsign|tag\.gpgsign|log\.[a-z]+|format\.pretty|pull\.(?:rebase|ff)|merge\.(?:ff|conflictstyle)|push\.(?:default|autosetupremote)|i18n\.[a-z]+|diff\.(?:algorithm|renames|mnemonicprefix|noprefix)|gc\.auto|maintenance\.auto|status\.[a-z]+|column\.ui|pager\.\w+=false)$/i;
const safeGitKey = (k) => COLOR_KEY.test(k) || SAFE_GIT_KEY.test(k);
// 명령 실행·원격·별칭을 바꾸는 설정 키(분명한 것). 여기 없는 키도 해가 없다고 아는 것(gitConfigKeys.harmlessConfig)이 아니면 판정 불가로 봐요(configWhat)
const RISKY_GIT_KEY = /(?:^|\s)(?:alias\.|core\.(?:sshcommand|hookspath|fsmonitor|pager|editor|askpass|gitproxy|attributesfile|excludesfile|worktree|alternaterefscommand)|hook\.|lfs\.|trailer\.|extensions\.|init\.templatedir|credential\.|url\.|remote\.|branch\.[^.\s]+\.(?:remote|pushremote|merge)|filter\.|diff\.external|protocol\.|http\.|include\.|includeif\.|sequence\.editor|gpg\.|uploadpack\.|receive\.|pager\.|instaweb\.|web\.browser|browser\.|man\.|difftool\.|mergetool\.|submodule\.|safe\.directory)/i;
// diff.<이름>.textconv·merge.<이름>.driver: 줄마다 처음 것 뒤만 봐요(긴 낱말에서 diff. 마다 줄 끝까지 다시 읽지 않게)
const DRIVER_KEY = [[/(?:^|\s)diff\.(.+)/gi, /.\.(?:textconv|command)/i], [/(?:^|\s)merge\.(.+)/gi, /.\.driver/i]];
const riskyGitKey = (a) => RISKY_GIT_KEY.test(a) || DRIVER_KEY.some(([key, end]) => [...a.matchAll(key)].some((m) => end.test(m[1])));
const PROTECTED_BRANCH = /^(?:main|master|trunk|develop|development|dev|prod|production|release|releases|stable|staging|gh-pages|default)$|^(?:release|releases|hotfix|prod)\//i;

const PUSH_LONG = ['--all', '--branches', '--mirror', '--tags', '--follow-tags', '--no-follow-tags', '--atomic', '--no-atomic', '--dry-run', '--porcelain', '--delete', '--prune', '--no-verify', '--verify', '--force', '--no-force', '--force-with-lease', '--no-force-with-lease', '--force-if-includes', '--no-force-if-includes', '--repo', '--set-upstream', '--thin', '--no-thin', '--quiet', '--verbose', '--progress', '--no-progress', '--recurse-submodules', '--no-recurse-submodules', '--push-option', '--no-push-option', '--signed', '--no-signed', '--receive-pack', '--exec', '--ipv4', '--ipv6'];
const PUSH_LONG_VAL = new Set(['--repo', '--push-option', '--receive-pack', '--exec', '--recurse-submodules']);
// glab 하위 명령 별칭(cobra Aliases): mr accept = merge, del = delete, unapprove = revoke
const GLAB_ALIASES = { accept: 'merge', del: 'delete', unapprove: 'revoke' };
const GH_NOUNS = new Set('auth browse codespace gist issue org pr project release repo cache run workflow alias api attestation completion config extension gpg-key label ruleset search secret ssh-key status variable copilot preview agent-task help version accessibility'.split(' '));
const GLAB_NOUNS = new Set('alias api auth changelog check-update ci cluster completion config deploy-key duo help incident issue iteration job label milestone mr release repo schedule securefile snippet ssh-key stack token user variable version gpg-key opentofu attestation'.split(' '));

const has = (args, ...flags) => args.some((a) => flags.some((f) => a === f || a.startsWith(`${f}=`)));
const method = (args) => {
  for (let i = 0; i < args.length; i++) {
    if (['-X', '--method', '--request'].includes(args[i])) return String(args[i + 1] || '').toUpperCase();
    const m = /^(?:-X|--method=|--request=)(.+)$/.exec(args[i]);
    if (m) return m[1].toUpperCase();
  }
  return '';
};
const isFlag = (t) => t.startsWith('-') && t !== '-';

/**
 * 셸 글 하나 → { what } | { unsure } | {}
 * see: 만나는 git 하위 명령마다 부르는 함수(commitRequest). 있으면 판정이 정해져도 멈추지 않고 뒤의 명령까지 모두 봐요. 판정에는 영향이 없어요
 */
function judgeText(text, depth, see = null) {
  if (depth > MAX_DEPTH) return unsure(tr('main.extGuard.shellNestedTooDeeply'));
  const p = parseShell(text);
  let doubt = p.problems.length ? unsure(p.problems[0]) : null;
  for (const c of p.commands) {
    const r = judgeCommand(c, depth, see);
    if (see) continue;
    if (r.what) return r;
    if (r.unsure && !doubt) doubt = r;
  }
  return doubt || {};
}

/** 명령 치환 안의 글이 글만 내는 읽기 명령인지(git commit -m "$(cat <<'EOF' … EOF)" 같은 꼴) */
const PURE = new Set(['cat', 'printf', 'echo', 'date', 'pwd', 'basename', 'dirname', 'head', 'tail', 'wc', 'tr', 'sort', 'uniq', 'cut', 'whoami', 'uname', 'jq', 'true', 'false']);
const PURE_GIT = new Set(['rev-parse', 'describe', 'symbolic-ref', 'log', 'rev-list', 'merge-base', 'status', 'show', 'branch', 'diff']);
function pureSub(inner, depth) {
  if (depth > MAX_DEPTH) return false;
  const p = parseShell(inner);
  if (p.problems.length) return false;
  return p.commands.every((c) => {
    const w = c.words.filter((x) => !ASSIGN.test(x.text));
    if (!w.length || !w.every((x) => !x.glob) || !fixedWord(w[0])) return false;
    const name = w[0].text;
    if (name === 'git') { const sub = w.find((x, i) => i > 0 && !isFlag(x.text)); if (!sub || !PURE_GIT.has(sub.text) || w.some((x) => /^--?(?:c|exec-path)/.test(x.text) || x.text === '-c')) return false; }
    else if (!PURE.has(name)) return false;
    if (c.heredocs.some((h) => h.subs?.length)) return false;
    return w.every((x) => x.subs.every((s) => pureSub(s, depth + 1)));
  });
}
// [ … ] 시험 명령의 '[' 는 글롭 글자지만 혼자 쓰면 그냥 명령 이름이에요
const fixedWord = (w) => !!w && !w.dynamic && (!w.glob || /^(?:\[\[?|\]\]?)$/.test(w.text));

/** 단순 명령 하나(낱말들) */
function judgeCommand(c, depth, see = null) {
  // 치환 안의 명령: 글만 내는 읽기가 아니면 판정 불가
  const subs = [...c.words.flatMap((w) => w.subs), ...c.redirects.flatMap((r) => r.target.subs), ...c.heredocs.flatMap((h) => h.subs || [])];
  let doubt = subs.some((s) => !pureSub(s, depth + 1)) ? unsure(tr('main.extGuard.commandSubstitution')) : null;
  if (see) for (const s of subs) judgeText(s, depth + 1, see);
  const r = judgeWords(c.words, { see, docs: c.heredocs.map((h) => h.body), piped: c.piped, stdin: c.heredocs.length > 0 || c.redirects.some((x) => ['<', '<<<', '<>', '<&'].includes(x.op)) }, depth);
  if (r.what) return r;
  return doubt || r;
}

/** 배열 낱말(Codex·ACP argv 포함) */
function judgeWords(words, ctx, depth) {
  let w = words;
  // 앞의 VAR=값
  while (w.length && ASSIGN.test(w[0].text) && !w[0].text.startsWith('=')) {
    const name = ASSIGN.exec(w[0].text)[1];
    if (RISKY_ENV.test(name) && !ctx.see) return unsure(tr('main.extGuard.environmentVariableChangesCommands', { name }));
    w = w.slice(1);
  }
  if (!w.length) return {};
  // 감싸는 명령·예약어·zsh 앞 명령 벗기기
  for (let loop = 0; loop < 16 && w.length; loop++) {
    if (!fixedWord(w[0])) return unsure(tr('main.extGuard.commandSetVariablesGlobs'));
    const head = w[0].text;
    if (KEYWORDS.has(head) || PRECOMMANDS.has(head) || (ctx.see && head === '{')) { w = w.slice(1); continue; }
    if (KEYWORD_ENDS.has(head) && w.length === 1) return {};
    if (head === 'for' && gitVar([w[1]?.text || ''])) return unsure(tr('main.extGuard.environmentVariableChangesCommands', { name: w[1].text }));
    if (head === 'for') return {}; // for x in 낱말…: 낱말은 자료(치환은 judgeCommand 가 따로 봐요)
    if (head === 'repeat') { w = w.slice(2); continue; }
    if (head.length > 1 && head.startsWith('=')) { w = [{ ...w[0], text: head.slice(1) }, ...w.slice(1)]; continue; } // zsh =cmd(명령 경로로 펼침)
    const spec = Object.hasOwn(WRAP, head) ? WRAP[head] : null;
    if (!spec) break;
    let k = 1;
    while (k < w.length) {
      const t = w[k].text;
      if (!fixedWord(w[k])) return unsure(tr('main.extGuard.optionSetVariable'));
      if (t === '--') { k++; break; }
      if (spec.assign && ASSIGN.test(t)) {
        const name = ASSIGN.exec(t)[1];
        if (RISKY_ENV.test(name) && !ctx.see) return unsure(tr('main.extGuard.environmentVariableChangesCommands', { name }));
        k++;
        continue;
      }
      if (!isFlag(t)) break;
      if (spec.noexec?.includes(t)) return {};
      if (spec.stop?.includes(t)) return unsure(tr('main.extGuard.opensShell', { head, flag: t }));
      const split = spec.split?.find((o) => t === o || t.startsWith(`${o}=`) || (o.length === 2 && t.startsWith(o)));
      if (split) {
        const str = t === split ? w[k + 1]?.text : t.slice(split.length).replace(/^=/, '');
        if (str === undefined || (t === split && !fixedWord(w[k + 1]))) return unsure('env -S');
        const inner = parseShell(str);
        if (inner.problems.length || inner.commands.length !== 1) return unsure('env -S');
        return judgeWords([...inner.commands[0].words, ...w.slice(t === split ? k + 2 : k + 1)], ctx, depth + 1);
      }
      k += spec.val?.includes(t) ? 2 : 1;
    }
    k += spec.pos || 0;
    w = w.slice(k);
    if (head === 'xargs') ctx = { ...ctx, xargs: true };
  }
  if (!w.length) return {};
  if (!fixedWord(w[0])) return unsure(tr('main.extGuard.commandSetVariablesGlobs'));
  let prog = w[0].text;
  if (prog === '{' || prog === '}') return unsure(tr('main.extGuard.subshellGrouping'));
  if (prog.includes('/')) {
    const dir = prog.slice(0, prog.lastIndexOf('/')) || '/';
    if (!ctx.see && (!prog.startsWith('/') || !SYSTEM_DIRS.has(dir))) return unsure(tr('main.extGuard.runningScript'));
    prog = prog.slice(prog.lastIndexOf('/') + 1);
  }
  const rest = w.slice(1);
  const texts = rest.map((x) => x.text);
  if (ctx.see && prog === 'eval') judgeText(texts.join(' '), depth + 1, ctx.see);
  if (EVALS.has(prog)) return unsure(prog);
  // xargs 는 표준 입력의 글을 인자로 붙여요: 바깥 쓰기를 할 수 있는 도구·셸·인터프리터면 무엇을 할지 알 수 없어요
  // 다만 붙이기 전 명령만으로도 분명한 바깥 쓰기(xargs git push -f 등)면 그것으로 판정해요(재검토: 감싸는 명령 뒤 명령도 봄).
  if (ctx.xargs && (SHELLS.has(prog) || INTERPRETERS.test(prog) || ['git', 'gh', 'glab', 'curl', 'wget', 'http', 'https', 'xh', 'xhs', 'jira', 'acli', 'gcalcli', 'gam', 'gog', 'gws', 'slack', 'env', 'sudo'].includes(prog))) {
    const plain = SHELLS.has(prog) || INTERPRETERS.test(prog) ? null : judgeWords(w, { ...ctx, xargs: false }, depth + 1);
    return plain?.what ? plain : unsure(tr('main.extGuard.runningViaXargs', { prog }));
  }
  if (['export', 'readonly', 'declare', 'typeset', 'local'].includes(prog)) {
    const bad = texts.map((t) => ASSIGN.exec(t)?.[1]).find((n) => n && RISKY_ENV.test(n)) || gitVar(texts);
    if (bad) return unsure(tr('main.extGuard.environmentVariableChangesCommands', { name: bad }));
    // 이름까지 셸이 정하면(export $x, export {A,B}=1) 무엇이 바뀌는지 몰라요
    const open = rest.find((x) => !fixedWord(x) && !ASSIGN.test(x.text));
    return open ? unsure(tr('main.extGuard.environmentVariableChangesCommands', { name: open.text.slice(0, 40) })) : {};
  }
  // 대입 말고 변수에 값을 넣는 명령(printf -v·read 등)
  if (['read', 'getopts', 'mapfile', 'readarray'].includes(prog) || (prog === 'printf' && texts.some((t) => /^-v/.test(t)))) {
    const bad = gitVar(texts.map((t) => t.replace(/^-v/, '')));
    if (bad) return unsure(tr('main.extGuard.environmentVariableChangesCommands', { name: bad }));
  }
  if (SHELLS.has(prog)) return judgeShell(prog, rest, ctx, depth);
  if (INTERPRETERS.test(prog)) {
    if (texts.length && texts.every((t) => ['--version', '-v', '-V', '--help', '-h'].includes(t))) return {};
    return unsure(tr('main.extGuard.runningInterpreter', { prog }));
  }
  if (AWKS.has(prog)) return texts.some((t) => /\bsystem\s*\(|\|\s*(?:["'$]|getline)|\|&|>\s*["']\/dev/.test(t)) || rest.some((x) => !fixedWord(x) && !isFlag(x.text)) ? unsure(tr('main.extGuard.runningCommandInside', { prog })) : {};
  if (RUNNERS.has(prog) && !ctx.see) return unsure(tr('main.extGuard.runningAnotherCommand', { prog }));
  if (prog === 'find' || prog === 'gfind' || prog === 'fd') return judgeFind(rest, ctx, depth);
  if (prog === 'git') return gitWhat(rest, ctx.see);
  if (prog === 'gh' || prog === 'glab') return cliWhat(prog, rest);
  if (['curl', 'wget', 'http', 'https', 'xh', 'xhs'].includes(prog)) return httpWhat(prog, rest);
  if (rest.some((x) => !fixedWord(x)) && ['jira', 'acli', 'gcalcli', 'gam', 'gog', 'gws', 'slack'].includes(prog)) return unsure(tr('main.extGuard.argumentsSetShell', { prog }));
  if (['jira', 'acli', 'gcalcli', 'gam', 'gog', 'gws', 'slack'].includes(prog)) {
    const what = toolWhat(prog, texts);
    return what ? { what } : {};
  }
  if (SCRIPT_TOOLS.has(prog)) return unsure(tr('main.extGuard.runningScript2', { prog }));
  if (Object.hasOwn(SCRIPT_SUBS, prog)) {
    const sub = texts.find((t) => !isFlag(t));
    const list = SCRIPT_SUBS[prog];
    if (sub && (list ? list.includes(sub) : !PM_BUILTINS.has(sub))) return unsure(tr('main.extGuard.runsScript', { prog, sub }));
  }
  if (PASSIVE.has(prog)) return {};
  if (ctx.see) { // 다른 프로그램이나 case·함수 안에 이어진 git(xcrun git commit)
    const at = rest.findIndex((x) => !x.dynamic && /^(?:.*\/)?git$/.test(x.text));
    return at < 0 ? {} : judgeWords(rest.slice(at), ctx, depth + 1);
  }
  // 모르는 프로그램 뒤에 바깥 쓰기 도구·셸·인터프리터 이름이 있으면 그 프로그램이 대신 실행할 수 있어요(arch -arm64 gh …, rlwrap gh …, sed '1e gh …')
  for (const x of rest) {
    if (x.dynamic) continue;
    const tok = x.text.split(/[^\w./+~=-]+/).find((t) => t && riskyToken(t.split('=').pop()));
    if (tok) return unsure(tr('main.extGuard.after', { prog, pop: tok.split('=').pop() }));
  }
  return {};
}

function judgeShell(prog, rest, ctx, depth) {
  let c = false;
  let s = false;
  let k = 0;
  let info = rest.length > 0;
  for (; k < rest.length; k++) {
    if (!fixedWord(rest[k])) return unsure(tr('main.extGuard.shellOptionSetVariable'));
    const t = rest[k].text;
    if (t === '--' || t === '-') { k++; break; }
    if (t.startsWith('--')) { if (!['--version', '--help'].includes(t)) info = false; if (['--rcfile', '--init-file', '--command'].includes(t)) { if (t === '--command') { c = true; k++; break; } k++; } continue; }
    if (/^[-+][A-Za-z]+$/.test(t)) {
      info = false;
      if (t[0] === '-' && t.includes('c')) c = true;
      if (t[0] === '-' && t.includes('s')) s = true;
      if (/[oO]$/.test(t)) k++;
      continue;
    }
    break;
  }
  if (info && k >= rest.length) return {};
  const args = rest.slice(k);
  if (c) {
    if (!args.length || !fixedWord(args[0])) return unsure(tr('main.extGuard.textCSetShell', { prog }));
    return judgeText(args[0].text, depth + 1, ctx.see);
  }
  if (args.length && !s) return unsure(tr('main.extGuard.runningScript2', { prog }));
  if (ctx.see) for (const doc of ctx.docs || []) judgeText(doc, depth + 1, ctx.see); // bash <<EOF
  return unsure(tr('main.extGuard.feedingCommandViaStandard', { prog }));
}

function judgeFind(rest, ctx, depth) {
  for (let i = 0; i < rest.length; i++) {
    if (!['-exec', '-execdir', '-ok', '-okdir', '-x', '--exec', '-X', '--exec-batch'].includes(rest[i].text)) continue;
    const sub = [];
    for (i++; i < rest.length && ![';', '+', '\;'].includes(rest[i].text); i++) sub.push(rest[i]);
    const r = judgeWords(sub, { see: ctx.see }, depth + 1);
    if ((r.what || r.unsure) && !ctx.see) return r;
  }
  return {};
}

function gitWhat(rest, see = null) {
  let k = 0;
  for (; k < rest.length && isFlag(rest[k].text); k++) {
    if (!fixedWord(rest[k]) && !see) return unsure(tr('main.extGuard.gitOptionSetVariable'));
    const t = rest[k].text;
    if (t === '-c' || /^-c./.test(t)) {
      const kv = t === '-c' ? rest[++k] : { text: t.slice(2), dynamic: false, glob: false };
      if (!see && (!fixedWord(kv) || !safeGitKey(kv.text.split('=')[0]) && !safeGitKey(kv.text))) return { what: tr('main.extGuard.gitCSettingAlias') };
      continue;
    }
    if (['-C', '--git-dir', '--work-tree', '--namespace', '--attr-source'].includes(t)) {
      const v = rest[++k];
      if (v && !fixedWord(v) && !v.quoted && !see) return unsure(tr('main.extGuard.gitOptionSetVariable')); // 따옴표 없는 변수는 여러 낱말이 될 수 있어요
      continue;
    }
    // 값을 받는지 모르는 옵션을 지나치면 그 값을 하위 명령으로 잘못 읽어요(--shallow-file status push -f). 아는 것만 지나가요
    if (!GIT_FLAG.test(t) && !see) return unsure(tr('main.extGuard.gitExecPathConfig'));
  }
  const subW = rest[k];
  if (!subW) return {};
  if (!fixedWord(subW)) return unsure(tr('main.extGuard.gitSubcommandSetVariable'));
  const sub = subW.text;
  if (!GIT_SUBS.has(sub)) return unsure(tr('main.extGuard.gitSubcommandMayAlias', { sub }));
  const argW = rest.slice(k + 1);
  const args = argW.map((x) => x.text);
  see?.(sub, args);
  if (sub === 'merge') return has(args, '--abort', '--quit') ? {} : { what: tr('main.extGuard.gitMerge') };
  if (sub === 'push') {
    if (argW.some((x) => !fixedWord(x))) return unsure(tr('main.extGuard.gitPushTargetSet'));
    // git 은 긴 옵션을 겹치지 않는 앞부분만 써도 받아요(--delet = --delete, --force-w = --force-with-lease, --push-opt= = --push-option).
    // 앞부분이 맞는 옵션을 모두 모아, 그중 하나라도 위험하면 위험한 것으로 봐요. 붙여 쓴 짧은 옵션(-uf·-do x)도 낱자로 나눠요.
    const flags = new Set();
    const pos = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '--') { pos.push(...args.slice(i + 1)); break; }
      if (a.startsWith('--')) {
        const name = a.split('=')[0];
        const hits = PUSH_LONG.includes(name) ? [name] : PUSH_LONG.filter((o) => o.startsWith(name));
        for (const h of hits.length ? hits : [name]) flags.add(h);
        if (!a.includes('=') && hits.length === 1 && PUSH_LONG_VAL.has(hits[0])) i++;
        continue;
      }
      if (/^-[^-]/.test(a)) {
        for (let j = 1; j < a.length; j++) {
          flags.add(`-${a[j]}`);
          if (a[j] === 'o') { if (j === a.length - 1) i++; break; }
        }
        continue;
      }
      pos.push(a);
    }
    const on = (...f) => f.some((x) => flags.has(x));
    if (on('--force', '-f', '--force-with-lease', '--force-if-includes', '--mirror')) return { what: tr('main.extGuard.gitPushForceForced') };
    if (pos.some((a) => /^\+/.test(a))) return { what: tr('main.extGuard.gitPushBranchForced') };
    if (on('--delete', '-d') || pos.some((a) => /^:[^/]/.test(a))) return { what: tr('main.extGuard.gitPushDeleteDeleting') };
    if (on('--prune')) return { what: tr('main.extGuard.gitPushPruneDeleting') };
    if (on('-o', '--push-option')) return { what: tr('main.extGuard.gitPushORemote') };
    if (on('--all', '--branches', '--tags', '--follow-tags')) return { what: tr('main.extGuard.gitPushAllTags') };
    if (on('--receive-pack', '--exec', '--repo')) return unsure(tr('main.extGuard.commandReceivingSideGit'));
    if (pos.length < 2) return unsure(tr('main.extGuard.gitPushTargetBranch'));
    for (const spec of pos.slice(1)) {
      // 받는 쪽 이름은 refs/heads/main·heads/main·main 이 모두 같은 브랜치예요
      const dst = (spec.includes(':') ? spec.slice(spec.indexOf(':') + 1) : spec).replace(/^refs\/heads\//, '').replace(/^heads\//, '');
      if (dst === 'HEAD' || dst === '@' || dst === '') return unsure(tr('main.extGuard.gitPushCurrentBranch'));
      if (dst.startsWith('refs/') || dst.startsWith('tags/')) return { what: tr('main.extGuard.gitPushTagRef') };
      if (PROTECTED_BRANCH.test(dst)) return { what: tr('main.extGuard.gitPushPushingDirectly', { dst }) };
      if (/[~^]|@\{/.test(dst)) return unsure(tr('main.extGuard.gitPushTargetName'));
    }
    return {};
  }
  if (sub === 'config') return configWhat(argW);
  // clone -c 는 새 저장소의 설정에 남아요(앞 옵션 -c 와 같은 기준). --template 은 설정·훅 파일을, -u 는 돌릴 명령을 정해요
  if (sub === 'clone') {
    const c = readCloneArgs(args);
    if (c.set.some(({ at, text }) => !fixedWord(argW[at]) || !safeGitKey(text.split('=')[0]))) return { what: tr('main.extGuard.gitCSettingAlias') };
    if (c.other || argW.some((x) => !fixedWord(x))) return unsure('git clone'); // 셸이 정하는 낱말은 -c 가 될 수 있어요
  }
  if (sub === 'init' && args.some((a) => /^--te/.test(a))) return unsure('git init --template');
  if (sub === 'remote' && ['add', 'set-url', 'rename', 'set-head', 'set-branches'].includes(args.find((a) => !isFlag(a)))) return { what: tr('main.extGuard.changingGitRemotePush') };
  if (sub === 'submodule' && args.includes('foreach')) return unsure('git submodule foreach');
  if (sub === 'bisect' && args.includes('run')) return unsure('git bisect run');
  if (sub === 'rebase' && (has(args, '--exec', '-x') || args.some((a) => /^-x./.test(a)))) return unsure('git rebase --exec');
  if (['filter-branch', 'instaweb', 'credential'].includes(sub)) return unsure(`git ${sub}`);
  if (sub === 'difftool' && (has(args, '--extcmd', '-x') || args.some((a) => /^-x./.test(a)))) return unsure('git difftool --extcmd');
  if (sub === 'send-email') return { what: tr('main.extGuard.gitSendEmailSending') };
  return {};
}

/**
 * git config: 아는 꼴만 해가 없다고 봐요. 나머지는 모두 물어요.
 *   읽기: 아는 읽기 옵션(--get·--list 등)이나 get·list, 또는 키 하나만. 온전히 쓴 아는 옵션만 함께 올 수 있어요.
 *   해 없는 쓰기: [--global|--local|--worktree] [set] <해가 없다고 아는 키> <값 하나>. 셸이 정하는 낱말이 없어야 해요.
 *   그 밖: 명령·원격·별칭 키, 모르거나 줄여 쓴 옵션, 편집·구획 이름 바꾸기는 분명한 것(what), 모르는 키·셸이 정하는 낱말은 판정 불가(unsure).
 * 해가 없는 키는 실행기가 끝낼 때 비교하지 않는 키와 같아요(gitConfigKeys.mjs): 여기서 묻지 않은 일이 끝에서 막히지 않게.
 */
function configWhat(argW) {
  const args = argW.map((x) => x.text);
  const c = readConfigArgs(args);
  const risky = { what: tr('main.extGuard.gitConfigChangingAliases') };
  // 셸이 정하는 낱말은 빈칸으로 나뉘어 옵션이 될 수 있어요. 읽기로 정해진 뒤의 것만 괜찮아요(git 은 동작 둘을 함께 받지 않아요)
  const loose = argW.findIndex((x) => !fixedWord(x));
  if (c.unknown) return risky;
  if (c.read && !c.write && (loose < 0 || loose > c.readAt)) return {};
  if (!c.write && c.pos.length < 2 && loose < 0) return {}; // 키 하나만: 값 읽기
  const [key, value] = c.pos.map((i) => argW[i]);
  if (loose < 0 && c.plain && c.pos.length === 2 && (!c.write || c.verb === 'set') && !value.text.startsWith('-') && harmlessConfig(key.text, value.text)) return {};
  // 키 자리를 잘못 짚어도 놓치지 않게 낱말마다 봐요. 해가 없다고 아는 키(branch.x.merge refs/…)도 꼴이 맞지 않으면 모르는 것으로
  if (args.some(riskyGitKey)) return risky;
  return unsure('git config');
}

// gh·glab: 앞 옵션(-R 저장소 등)을 건너뛴 이름(noun)·동작(verb)
function cliWhat(prog, rest) {
  const pos = [];
  for (let k = 0; k < rest.length && pos.length < 2; k++) {
    const t = rest[k].text;
    if (isFlag(t)) {
      if (!fixedWord(rest[k])) return unsure(tr('main.extGuard.optionSetVariable2', { prog }));
      if (['-R', '--repo', '--hostname'].includes(t)) k++;
      continue;
    }
    if (!fixedWord(rest[k])) return unsure(tr('main.extGuard.commandSetVariable', { prog }));
    pos.push(t);
  }
  const [noun = '', rawVerb = ''] = pos;
  const verb = prog === 'glab' ? GLAB_ALIASES[rawVerb] || rawVerb : rawVerb;
  const args = rest.map((x) => x.text);
  if (!noun) return {};
  const known = prog === 'gh' ? GH_NOUNS : GLAB_NOUNS;
  if (!known.has(noun)) return unsure(tr('main.extGuard.commandMayAliasExtension', { prog, noun }));
  const pr = prog === 'gh' ? 'pr' : 'mr';
  if (noun === pr) {
    if (verb === 'merge') return { what: tr('main.extGuard.merge', { prog, pr }) };
    if (verb === 'review' && has(args, '--approve', '-a', '--request-changes', '-r')) return { what: tr('main.extGuard.reviewApproveRequestChanges', { prog, pr }) };
    if (['approve', 'close', 'delete', 'revoke'].includes(verb)) return { what: `${prog} ${pr} ${verb}` };
    if (verb === 'update' && has(args, '--auto-merge', '--merge-when-pipeline-succeeds')) return { what: tr('main.extGuard.updateAutoMerge', { prog, pr }) };
  }
  if (noun === 'issue' && ['close', 'delete', 'transfer'].includes(verb)) return { what: tr(`main.extGuard.issue.${verb}`, { prog }) };
  if (noun === 'release' && ['create', 'delete', 'edit', 'upload', 'delete-asset'].includes(verb)) return { what: tr('main.extGuard.releaseChangingRelease', { prog, verb }) };
  if (noun === 'repo' && ['delete', 'archive', 'rename', 'edit', 'sync', 'transfer', 'unarchive'].includes(verb)) return { what: tr('main.extGuard.repoChangingRepository', { prog, verb }) };
  if (['workflow', 'ci', 'schedule'].includes(noun) && ['run', 'enable', 'disable', 'trigger', 'retry', 'create'].includes(verb)) return { what: tr('main.extGuard.runningCi', { prog, noun, verb }) };
  if (['secret', 'variable', 'securefile', 'deploy-key', 'ssh-key', 'gpg-key', 'token'].includes(noun) && ['set', 'delete', 'remove', 'update', 'add', 'create', 'revoke', 'rotate'].includes(verb)) return { what: tr('main.extGuard.changingSecretsSignInfo', { prog, noun, verb }) };
  if (noun === 'alias' && verb !== 'list') return unsure(`${prog} alias`);
  if (noun === 'extension' && !['list', 'search', 'browse'].includes(verb)) return unsure(`${prog} extension`);
  if (noun === 'config' && verb === 'set') return { what: tr('main.extGuard.configSetCommandEditor', { prog }) };
  if (noun === 'auth' && (verb === 'token' || has(args, '--show-token', '-t'))) return { what: tr('main.extGuard.authRevealingSignToken', { prog, verb }) };
  if (noun === 'api') {
    if (rest.some((x) => !fixedWord(x))) return unsure(tr('main.extGuard.argumentsApiSetShell', { prog }));
    const m = method(args);
    const fields = has(args, '-f', '-F', '--field', '--raw-field', '--input') || args.some((a) => /^-[fF]./.test(a));
    if (args.includes('graphql')) return { what: `${prog} api graphql` };
    const verbOf = m || (fields ? 'POST' : 'GET');
    if (verbOf !== 'GET' && verbOf !== 'HEAD') return { what: `${prog} api ${verbOf}` };
  }
  return {};
}

// 값을 받는 옵션. curl 짧은 옵션은 붙여 쓸 수 있어요(-sXPUT, -sX PUT, -sd @f): 낱자로 읽다가 값 받는 글자에서 나머지(없으면 다음 낱말)가 값.
const HTTP_OPTS = {
  curl: {
    short: new Set('AbcCdDeEFHKmoPQrtTuUwxXyYz'.split('')),
    long: new Set(['--header', '--data', '--data-raw', '--data-binary', '--data-urlencode', '--data-ascii', '--json', '--form', '--form-string', '--output', '--user', '--user-agent', '--referer', '--cookie', '--cookie-jar', '--request', '--upload-file', '--write-out', '--max-time', '--connect-timeout', '--proxy', '--range', '--retry', '--cacert', '--cert', '--key', '--proxy-user', '--resolve', '--connect-to', '--dump-header', '--url', '--config', '--variable', '--oauth2-bearer', '--aws-sigv4', '--request-target', '--unix-socket', '--abstract-unix-socket', '--interface', '--dns-servers', '--doh-url', '--continue-at', '--quote', '--time-cond', '--local-port', '--max-filesize', '--output-dir', '--proxy-header', '--retry-delay', '--retry-max-time', '--limit-rate', '--speed-limit', '--speed-time', '--expect100-timeout', '--happy-eyeballs-timeout-ms', '--keepalive-time', '--max-redirs', '--netrc-file', '--trace', '--trace-ascii', '--stderr', '--engine', '--ciphers', '--pinnedpubkey', '--capath', '--crlfile', '--key-type', '--cert-type', '--pass', '--socks5', '--socks5-hostname', '--preproxy', '--login-options', '--sasl-authzid', '--mail-from', '--mail-rcpt', '--mail-auth', '--hostpubmd5', '--hostpubsha256', '--etag-save', '--etag-compare', '--ip-tos', '--vlan-priority']),
  },
  wget: {
    short: new Set('OoaeiPUtTwQlARDIXBF'.split('')),
    long: new Set(['--output-document', '--output-file', '--append-output', '--execute', '--input-file', '--directory-prefix', '--user-agent', '--tries', '--timeout', '--wait', '--quota', '--level', '--accept', '--reject', '--domains', '--include-directories', '--exclude-directories', '--base', '--header', '--method', '--body-data', '--body-file', '--post-data', '--post-file', '--user', '--password', '--http-user', '--http-password', '--referer', '--load-cookies', '--save-cookies', '--ca-certificate', '--certificate', '--private-key', '--bind-address', '--limit-rate']),
  },
  http: { short: new Set(['a', 'A', 'o', 'v']), long: new Set(['--auth', '--auth-type', '--output', '--session', '--session-read-only', '--cert', '--cert-key', '--proxy', '--verify', '--timeout', '--max-redirects', '--ssl', '--ciphers', '--default-scheme', '--raw', '--boundary', '--format-options', '--style', '--print', '--history-print', '--unix-socket']) },
};
const HTTP_PROGS = ['http', 'https', 'xh', 'xhs'];

/** curl·wget·http(xh) 인자 읽기 → { method, data, urls: Word[], headers: string[], reroute, unsure } */
function readHttp(prog, rest) {
  const o = HTTP_OPTS[HTTP_PROGS.includes(prog) ? 'http' : prog];
  const r = { method: '', data: false, get: false, upload: false, head: false, urls: [], headers: [], reroute: false, unsure: '' };
  const take = (opt, valW) => {
    const v = valW?.text ?? '';
    if (['-X', '--request', '--method'].includes(opt)) { if (!fixedWord(valW)) r.unsure = tr('main.extGuard.methodSetShell', { prog }); r.method = v.toUpperCase(); }
    else if (['-d', '--data', '--data-raw', '--data-binary', '--data-urlencode', '--data-ascii', '--json', '-F', '--form', '--form-string', '--post-data', '--post-file', '--body-data', '--body-file'].includes(opt)) r.data = true;
    else if (opt === '-T' || opt === '--upload-file') r.upload = true;
    else if (opt === '-H' || opt === '--header') r.headers.push(v);
    else if (['--connect-to', '--resolve', '--unix-socket', '--abstract-unix-socket', '--request-target', '--proxy', '-x', '--preproxy', '--doh-url', '--dns-servers'].includes(opt) && !(prog === 'wget' && opt === '-x')) r.reroute = true;
    else if (opt === '--url') r.urls.push(valW);
    else if (prog === 'curl' && ['-K', '--config'].includes(opt)) r.unsure = tr('main.extGuard.configFile', { prog });
    else if (prog === 'wget' && ['-i', '--input-file', '-e', '--execute'].includes(opt)) r.unsure = tr('main.extGuard.configFile', { prog });
  };
  let rawUrls = false;
  for (let k = 0; k < rest.length; k++) {
    const w = rest[k];
    const t = w.text;
    if (rawUrls || !isFlag(t)) {
      if (HTTP_PROGS.includes(prog)) {
        if (!r.urls.length && /^[A-Z]+$/.test(t) && !r.method) { r.method = t; continue; }
        if (r.urls.length) {
          // 요청 항목: 이름:=값·이름=값(자료), 이름:값(헤더)
          if (/^[\w.-]+(?::=|=|@)/.test(t)) r.data = true;
          else if (/^[\w-]+:(?!\/\/)/.test(t)) r.headers.push(t);
          continue;
        }
      }
      r.urls.push(w);
      continue;
    }
    if (t === '--') { rawUrls = true; continue; }
    if (/^--expand-|^--variable$/.test(t.split('=')[0]) && prog === 'curl') r.unsure ||= tr('main.extGuard.variableExpansion', { prog });
    if (t.startsWith('--')) {
      const eq = t.indexOf('=');
      const name = eq > 0 ? t.slice(0, eq) : t;
      if (name === '--get') r.get = true;
      if (name === '--head') r.head = true;
      if (o.long.has(name) || name === '--url') {
        const valW = eq > 0 ? { ...w, text: t.slice(eq + 1) } : rest[++k];
        take(name, valW);
      }
      continue;
    }
    for (let j = 1; j < t.length; j++) {
      const ch = t[j];
      if (o.short.has(ch)) {
        const inline = t.slice(j + 1);
        const valW = inline ? { ...w, text: inline } : rest[++k];
        take(`-${ch}`, valW);
        break;
      }
      if (prog === 'curl' && ch === 'G') r.get = true;
      if (prog === 'curl' && ch === 'I') r.head = true;
    }
  }
  r.method ||= r.head ? 'HEAD' : r.upload ? 'PUT' : r.data && !r.get ? 'POST' : 'GET';
  return r;
}

/** 주소 글 → { host, path(겹친 / 를 하나로), url(사용자 정보를 뺀 정규 꼴), ip } | null */
function normUrl(text) {
  const raw = String(text || '').replace(/^["']+|["']+$/g, '');
  if (!raw || /^[-@]/.test(raw)) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (!/^https?:$/.test(u.protocol)) return null;
    const host = u.hostname.toLowerCase().replace(/\.$/, '');
    const path = u.pathname.replace(/\/{2,}/g, '/');
    return { host, path, url: `${u.protocol}//${host}${u.port ? `:${u.port}` : ''}${path}${u.search}`, ip: /^\d+\.\d+\.\d+\.\d+$|^\[/.test(host) };
  } catch {
    return null;
  }
}

function httpWhat(prog, rest) {
  const r = readHttp(prog, rest);
  if (r.unsure) return unsure(r.unsure);
  const looks = (x) => /^(?:https?:\/\/|\/rest\/|\/api\/v4\/|\/api\/v3\/|[\w.-]+\.(?:com|net|io|org|dev)\b|localhost|\$|`)/.test(x?.text || '') || x?.dynamic;
  if (r.urls.some((x) => x && x.dynamic && looks(x))) return unsure(tr('main.extGuard.addressSetShell', { prog }));
  const urls = r.urls.map((x) => normUrl(x?.text)).filter(Boolean);
  const write = r.method !== 'GET' && r.method !== 'HEAD';
  const hostHeader = r.headers.some((h) => /^\s*host\s*:/i.test(h));
  // 접속할 곳을 바꾸는 옵션(--connect-to·--resolve·프록시)·Host 헤더·IP 주소로 쓰기를 보내면 실제 대상을 알 수 없어요
  if (write && (r.reroute || hostHeader || urls.some((u) => u.ip))) return unsure(tr('main.extGuard.changesWhereActuallyConnects', { prog }));
  const what = httpToolWhat(r.method, urls.map((u) => u.url), rest.map((x) => x.text));
  if (what) return { what };
  if (write) {
    if (urls.some((u) => /^(?:api|uploads)\.github\.com$/.test(u.host) || /^\/api\/(?:v3\/|graphql\b)/.test(u.path) || (/(?:^|\.)github(?:usercontent)?\.com$|github/.test(u.host) && /^\/graphql\b/.test(u.path)))) return { what: tr('main.extGuard.githubRestGraphqlWrite') };
    if (urls.some((u) => /\/api\/v4\//.test(u.path))) return { what: tr('main.extGuard.gitlabRestWrite') };
  }
  return {};
}

/** curl 등 HTTP 쓰기 판정(Jira·GitLab MR·Slack·Gmail·Calendar REST). m: 메서드, urls: 정규 꼴 주소, w: 모든 낱말 글 */
function httpToolWhat(m, urls, w) {
  const post = m === 'POST';
  if (urls.some((u) => /\/rest\/api\/(?:2|3|latest)\/issue\/[^/?\s]+\/?(?:\?|$)/.test(u)) && m === 'DELETE') return tr('main.extGuard.jiraRestIssueDelete');
  if (urls.some((u) => /\/rest\/api\/(?:2|3|latest)\/issue\/[^/?\s]+\/transitions\b/.test(u)) && (post || m === 'PUT')) return tr('main.extGuard.jiraRestIssueStatus');
  if (urls.some((u) => /\/api\/v4\/projects\/[^?\s]+\/merge_requests\/\d+\/(?:merge|approve)\b/.test(u)) && ['PUT', 'POST'].includes(m)) return tr('main.extGuard.gitlabRestMrMerge');
  const slackWrite = urls.find((u) => /^https?:\/\/(?:[\w-]+\.)?slack\.com\/api\/(?:chat\.(?:postMessage|update|delete|scheduleMessage|deleteScheduledMessage|postEphemeral|meMessage)|files\.(?:upload|delete|uploadV2|completeUploadExternal)|reactions\.add)\b/.test(u));
  if (slackWrite) return /chat\.delete|files\.delete|deleteScheduled/.test(slackWrite) ? tr('main.extGuard.slackApiMessageDelete') : tr('main.extGuard.slackApiMessagePost');
  const gUrl = urls.find((u) => /^https?:\/\/(?:gmail|www)\.googleapis\.com\/(?:gmail\/v1|calendar\/v3)\//.test(u) || /^https?:\/\/(?:www\.)?googleapis\.com\/(?:gmail|calendar)\//.test(u));
  if (gUrl) {
    if (/\/messages\/send\b|\/drafts\/send\b/.test(gUrl)) return tr('main.extGuard.gmailApiSendMail');
    if (/\/messages\/[^/?\s]+\/trash\b|\/threads\/[^/?\s]+\/trash\b|\/messages\/batchDelete\b/.test(gUrl) || (m === 'DELETE' && /\/(?:messages|threads)\/[^/?\s]+/.test(gUrl))) return tr('main.extGuard.gmailApiDeleteMail');
    if (m === 'DELETE' && /\/calendars\/[^/?\s]+\/events\/[^/?\s]+/.test(gUrl)) return tr('main.extGuard.calendarApiDeleteEvent');
    if (['PATCH', 'PUT', 'POST'].includes(m) && /\/events\/[^/?\s]+/.test(gUrl) && w.some((x) => /declined|sendUpdates=all|sendNotifications=true/.test(x))) return tr('main.extGuard.calendarApiDeclineEvent');
    if (/\/events\/[^/?\s]+\/move\b/.test(gUrl) && m === 'POST') return tr('main.extGuard.calendarApiMoveEvent');
  }
  return '';
}

/** 옛 판정(Jira·Slack·Gmail·Calendar·GitLab MR REST·CLI). args 는 프로그램 뒤 낱말 글 */
function toolWhat(prog, args) {
  const w = [prog, ...args];
  if (prog === 'jira') {
    const a = args.filter((x) => !x.startsWith('-'));
    if (['issue', 'issues'].includes(a[0]) && ['delete', 'remove', 'rm'].includes(a[1])) return tr('main.extGuard.jiraIssueDeleteDeleting');
    if (['issue', 'issues'].includes(a[0]) && ['move', 'transition', 'mv'].includes(a[1])) return tr('main.extGuard.jiraIssueMoveChanging');
    return '';
  }
  if (prog === 'acli') {
    const a = args.filter((x) => !x.startsWith('-'));
    if (a[0] === 'jira' && ['workitem', 'issue'].includes(a[1]) && ['delete', 'transition', 'archive'].includes(a[2])) return `acli jira ${a[1]} ${a[2]}`;
    return '';
  }
  if (prog === 'gcalcli') {
    const a = args.filter((x) => !x.startsWith('-'));
    return ['delete', 'remove'].includes(a[0]) ? tr('main.extGuard.gcalcliDeleteDeletingEvent') : '';
  }
  if (prog === 'gam') {
    const t = args.join(' ').toLowerCase();
    return /\bsendemail\b|\bdelete\s+(?:messages|events?|calendar)\b|\btrash\s+messages\b|\bupdate\s+events?\b.*\bdeclined\b/.test(t) ? tr('main.extGuard.gamSendingDeletingMail') : '';
  }
  if (prog === 'gog' || prog === 'gws') {
    const a = args.filter((x) => !x.startsWith('-')).map((x) => x.replace(/^\+/, ''));
    if (['gmail', 'mail'].includes(a[0]) && ['send', 'reply', 'forward', 'delete', 'trash'].some((v) => a.slice(1, 4).includes(v))) return tr('main.extGuard.gmailSendingDeletingMail', { prog, a: a.slice(1).find((v) => ['send', 'reply', 'forward', 'delete', 'trash'].includes(v)) });
    if (['calendar', 'cal'].includes(a[0]) && ['delete', 'decline', 'respond', 'rsvp'].some((v) => a.slice(1, 4).includes(v))) return tr('main.extGuard.calendarDeletingDecliningEvents', { prog });
    return '';
  }
  if (prog === 'slack') {
    const a = args.filter((x) => !x.startsWith('-'));
    return ['chat', 'message', 'msg'].includes(a[0]) && ['send', 'post', 'delete', 'update'].includes(a[1]) ? tr(a[1] === 'delete' ? 'main.extGuard.slackDelete' : 'main.extGuard.slackWrite', { a0: a[0], a1: a[1] }) : '';
  }
  return '';
}

/**
 * 명령 한 줄(셸 글, 또는 Codex·ACP 의 argv 배열)에서 강제 승인할 것 → 까닭 이름 또는 ''.
 * 다 알 수 없는 모양은 '판정할 수 없는 명령(…)'(UNSURE_PREFIX)로 돌려 강제 승인해요.
 */
export function forcedCommand(command, { unsureToo = true } = {}) {
  let r;
  if (Array.isArray(command)) {
    if (!command.length) return '';
    if (command.some((a) => typeof a !== 'string')) return unsure(tr('main.extGuard.nonTextArg')).unsure;
    r = judgeWords(argvWords(command), {}, 0);
  } else {
    const text = String(command || '');
    if (!text.trim()) return '';
    r = judgeText(text, 0);
  }
  return r.what || (unsureToo ? r.unsure : '') || '';
}

/**
 * 도구 호출 하나가 강제 승인 대상인지. → { what, reason, unsure? } | null
 * toolName: Claude 도구 이름(Bash·mcp__ohabout__gmail_send 등) / Codex·ACP 승인 요청의 도구 이름, input: 그 입력(command·cmd·argv·title)
 * unsureToo: 판정할 수 없는 명령도 강제 승인할지. 서비스 봇의 승인 방식이 '나 대신 판단'·'모든 권한'(policy.lenientAccess)이면 false 로 불러
 *   분명한 바깥 쓰기만 늘 묻고, 판정할 수 없는 명령은 그 승인 방식(Claude 자동 모드의 판단 등)에 맡겨요(2026-12-21 소유자 결정).
 */
export function forcedApproval(toolName, input, { unsureToo: unsureAll = true } = {}) {
  const name = String(toolName || '');
  const bare = name.replace(/^mcp__[^_]+(?:_[^_]+)*?__/, '').toLowerCase();
  const toolWhat = FORCED_TOOLS[bare] || Object.entries(FORCED_TOOLS).find(([k]) => bare.endsWith(`__${k}`) || bare.endsWith(`.${k}`))?.[1];
  if (toolWhat) return { what: toolWhat, reason: forcedReason() };
  // 이름 꼴은 MCP 도구 이름(mcp__서버__도구)과 맨 도구 이름(ACP·Codex 가 서버 없이 주는 acmework_mail_send 등)에 봐요(보안 검토 H3).
  // 띄어쓰기가 든 제목(사람이 읽는 글)은 꼴로 보지 않아요(아래 명령 판정으로 봄).
  const byShape = /^mcp__/.test(name) || BARE_TOOL.test(name) ? FORCED_TOOL_RE.find(([re]) => re.test(bare))?.[1] : '';
  const byShapeWhat = byShape ? tr(`main.extGuard.shape.${byShape}`) : '';
  if (byShape) return { what: byShapeWhat, reason: forcedReason() };
  const server = /^mcp__(.+)__/.exec(name)?.[1] || ''; // 서버 이름에도 '__'가 들 수 있어 마지막 '__' 앞을 모두 봐요
  if (/gmail|google|calendar|workspace/i.test(server) && /(?:^|[_-])(?:send|forward|reply|delete|trash|remove|decline|cancel|respond)(?:[_-]|$)/i.test(bare)) {
    return { what: /calendar|event/i.test(`${server} ${bare}`) ? tr('main.extGuard.deletingDecliningEvents') : tr('main.extGuard.sendingDeletingMail'), reason: forcedReason() };
  }
  // Slack MCP 서버의 글 쓰기·고치기·지우기(post_message·send_message·update_message·delete_message·reply_to_thread 등, 재검토 N7: 메시지 보내기는 늘 물어요)
  if (/slack/i.test(server) && /(?:^|[_-])(?:post|send|update|delete|reply|schedule)(?:[_-]|$)/i.test(bare)) {
    return { what: tr('main.extGuard.shape.slack'), reason: forcedReason() };
  }
  // GitHub·GitLab MCP 의 저장소 바로 쓰기(파일 만들기·고치기·지우기, 브랜치 지우기): 기본 브랜치에 바로 push 하는 것과 같아요
  if (/github|gitlab/i.test(server) && /create[_-]?or[_-]?update[_-]?file|push[_-]?files|delete[_-]?file|delete[_-]?branch|update[_-]?ref|create[_-]?or[_-]?update[_-]?ref/i.test(bare)) {
    return { what: tr('main.extGuard.writingDirectlyGithubGitlab'), reason: forcedReason() };
  }
  const i = input && typeof input === 'object' ? input : {};
  const command = i.command ?? i.cmd ?? i.argv ?? (typeof input === 'string' ? input : '') ?? '';
  // 제목(ACP title)은 사람이 읽는 글일 수 있어 분명한 바깥 쓰기만 봐요. 실제 명령(command·argv·rawInput.command)은 판정 불가도 물어요.
  const candidates = [[command, unsureAll], [i.rawInput?.command, unsureAll], [i.title, false]].filter(([x]) => x !== undefined && x !== null && x !== '');
  // 분명한 바깥 쓰기를 먼저 찾아요(앞 칸이 판정 불가여도 뒤 칸의 바깥 쓰기를 놓치지 않게)
  let doubt = null;
  for (const [c, unsureToo] of candidates) {
    const what = forcedCommand(c, { unsureToo });
    if (!what) continue;
    if (!what.startsWith(unsurePrefix())) return { what, reason: forcedReason() };
    doubt ||= { what, reason: unsureReason(), unsure: true };
  }
  return doubt;
}

/**
 * 실행부가 보낸 승인 요청 하나(runner.mjs askApproval 의 req)가 강제 승인 대상인지. 플랫폼마다 요청 모양이 달라 도구 이름·입력을 맞춰 봐요.
 *   Claude: { tool, input } 그대로 · Codex 명령: { kind:'command', argv(원래 명령), detail } · Codex MCP 도구: { server, tool:'<서버> · <도구>' }
 *   ACP: { kind, argv?, detail, tool(제목) }
 */
export function forcedRequest(req, opts = {}) {
  const r = req && typeof req === 'object' ? req : {};
  const tool = String(r.tool || '');
  const server = typeof r.server === 'string' ? r.server : '';
  if (server && tool.startsWith(`${server} · `) && !/^mcp__/.test(tool)) {
    const name = tool.slice(server.length + 3);
    return forcedApproval(`mcp__${server.replace(/[^A-Za-z0-9_-]/g, '_')}__${name}`, r.input ?? {}, opts);
  }
  if (r.kind === 'command' && r.input === undefined) {
    const command = r.argv ?? r.detail;
    return command === undefined || command === null || command === '' ? null : forcedApproval('Bash', { command }, opts);
  }
  return forcedApproval(tool, r.input ?? r, opts);
}

const COMMAND_FIELDS = new Set(['command', 'cmd', 'commands', 'argv', 'script']);
// 커밋하지 않고 무엇을 커밋할지만 보는 git commit(--short·--porcelain·--long 은 --dry-run 을 뜻해요)과 도움말
const NO_COMMIT = ['--dry-run', '--short', '--porcelain', '--long', '--help', '-h'];
const COMMIT_VALUES = ['-m', '--message', '-F', '--file', '-C', '--reuse-message', '-c', '--reedit-message', '-t', '--template', '--author', '--date', '--fixup', '--squash', '--trailer']; // 뒤의 낱말이 값인 것: 메시지가 '--dry-run' 이어도 커밋이에요
/**
 * 승인 요청 하나가 git commit 을 하는지(runner.mjs: 주인이 커밋을 거절했으면 앱도 커밋하지 않아요). 요청 모양은 forcedRequest 와 같게, 명령은 위의 판정과 같은 해석으로 봐요:
 * git -C x commit · a && git commit · sh -c '…' · 변수나 -c 설정이 앞에 온 것까지. git 별칭과 스크립트 안의 커밋은 알 수 없어요
 */
export function commitRequest(req) {
  const r = isObj(req) ? req : {};
  if (['network', 'stdin', 'permissions'].includes(r.request) || /^mcp__/.test(mcpToolName(r))) return false; // 접속·글자 넣기·권한을 묻는 것은 커밋을 묻는 것이 아니에요
  const i = isObj(r.input) ? r.input : isObj(r.rawInput) ? r.rawInput : {};
  // ACP 는 받은 값을 칸(parts.fields)으로만 줘요(ai/acp.mjs describePermission). 목록은 JSON 글이에요
  const told = (r.kind === 'command' || r.kind === 'other' ? r.parts?.fields || [] : []).filter(([k]) => COMMAND_FIELDS.has(k)).flatMap(([, v]) => {
    let list; try { list = JSON.parse(v); } catch { return [v]; }
    return Array.isArray(list) ? [list, ...list] : [v];
  });
  let found = false;
  const see = (sub, args) => {
    const end = args.indexOf('--');
    found ||= sub === 'commit' && !(end < 0 ? args : args.slice(0, end)).some((a, n, all) => NO_COMMIT.includes(a) && !COMMIT_VALUES.includes(all[n - 1]));
  };
  for (const c of [i.command, i.cmd, ...(Array.isArray(i.commands) ? i.commands : []), ...(r.kind === 'command' ? [r.argv ?? r.parts?.command ?? r.detail, ...titleCommands(r.parts?.command ?? r.tool)] : []), ...told]) {
    if (Array.isArray(c)) { if (c.length && c.every((a) => typeof a === 'string')) judgeWords(argvWords(c), { see }, 0); }
    else if (typeof c === 'string' && c.trim()) judgeText(c, 0, see);
  }
  return found;
}

/** 확인 카드에 보일 까닭 한 줄. 무엇을 바꿀지 모르는 명령은 명령 자체가 카드에 있어 까닭만 적어요 */
export const whyOf = (f) => (f.unsure ? f.reason : `${f.what} · ${f.reason}`);

const safeServer = (s) => String(s).replace(/[^A-Za-z0-9_-]/g, '_');
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * 승인 요청·도구 호출에서 MCP 도구 이름을 뽑아요. → 'mcp__<서버>__<도구>' · 서버를 모르면 맨 도구 이름 · 못 뽑으면 ''
 *   Claude: 'mcp__서버__도구' · Codex: { server, tool:'<서버> · <도구>' } · ACP 제목: '<도구> (<서버> MCP Server)', 'mcp__…', 맨 이름(acmework_mail_send)
 *   ACP rawInput 의 서버·도구 칸(server·serverName·mcpServer + tool·toolName·tool_name)도 봐요.
 *   제목이 '도구(입력)'이거나 입력뿐이고 이름은 _meta 에 적는 것: Gemini _meta['gemini-cli'].mcp { server_name, tool_name } · Qwen _meta.toolName 'mcp__…'
 *   Cline 제목: '<서버>__<도구>: {입력}'
 */
export const mcpToolName = (req) => mcpToolNames(req)[0] || '';
/** 그 요청의 칸마다 적힌 MCP 도구 이름 모두(믿을 만한 칸부터). 칸끼리 다르면 하나라도 걸릴 때 물어요(forcedAcpCall) */
export function mcpToolNames(req) {
  const r = isObj(req) ? req : {};
  const raw = isObj(r.rawInput) ? r.rawInput : {};
  const tool = String(r.tool ?? r.title ?? '').trim();
  const server = typeof r.server === 'string' ? r.server : '';
  const out = [];
  const add = (of, name) => out.push(`mcp__${safeServer(of)}__${name}`);
  const meta = isObj(r._meta) ? r._meta : {};
  const own = isObj(meta['gemini-cli']) && isObj(meta['gemini-cli'].mcp) ? meta['gemini-cli'].mcp : {};
  if (typeof own.server_name === 'string' && own.server_name && typeof own.tool_name === 'string' && BARE_TOOL.test(own.tool_name)) add(own.server_name, own.tool_name);
  if (typeof meta.toolName === 'string' && meta.toolName.startsWith('mcp__') && BARE_TOOL.test(meta.toolName)) out.push(meta.toolName);
  const cline = /^([A-Za-z0-9_.-]{1,80}?)__([A-Za-z][A-Za-z0-9_.-]{2,119})(?:: \{|$)/.exec(tool);
  if (/^mcp__\S+?__\S/.test(tool) && !/\s/.test(tool)) out.push(tool);
  else if (cline && cline[1] !== 'mcp') add(cline[1], cline[2]);
  if (server && tool.startsWith(`${server} · `) && tool.length > server.length + 3) add(server, tool.slice(server.length + 3));
  const at = / MCP Server\)$/i.test(tool.slice(-12)) ? tool.indexOf(' (') : -1; // '<도구> (<서버> MCP Server)'
  const name = tool.slice(0, Math.max(at, 0)).trim(), of = tool.slice(at + 2, -12);
  if (of && !/[\n\r\u2028\u2029]/.test(tool) && BARE_TOOL.test(name)) add(of.trim(), name);
  const rawTool = [raw.toolName, raw.tool_name, raw.tool].find((x) => typeof x === 'string' && BARE_TOOL.test(x));
  const rawServer = [raw.serverName, raw.server_name, raw.server, raw.mcpServer].find((x) => typeof x === 'string' && x);
  if (rawTool) { if (rawServer) add(rawServer, rawTool); else out.push(rawTool); }
  if (!out.length && BARE_TOOL.test(tool)) out.push(tool);
  return [...new Set(out)];
}

/**
 * 확인 카드에 먼저 보일 '무엇을 하려는지'(보안 검토 L2): 앱이 요청 칸에서 그대로 꺼낸 명령·고칠 파일·MCP 도구 이름과 입력.
 * 에이전트가 적은 까닭(reason)은 넣지 않아요(카드에 따로 표시). → 글('' 이면 보일 것 없음)
 */
export function askTarget(req) {
  const r = isObj(req) ? req : {};
  const i = isObj(r.input) ? r.input : {};
  const text = (v) => (typeof v === 'string' ? v : '');
  // MCP 도구가 먼저예요: 입력에 command·path 칸이 있어도 그것만 보이지 않고 도구 이름과 입력 전체를 보여요(ssh run, create_or_update_file)
  const tool = mcpToolName(r);
  if (/^mcp__/.test(tool)) return [tool, Object.keys(i).length ? JSON.stringify(i) : text(r.detail)].filter(Boolean).join('\n');
  if (text(i.command).trim()) return i.command;
  if (r.kind === 'command') {
    if (text(r.detail).trim()) return r.detail;
    if (Array.isArray(r.argv)) return shellJoin(r.argv);
  }
  const paths = [i.file_path, i.notebook_path, i.path, ...(Array.isArray(r.paths) ? r.paths : [])].filter((p) => typeof p === 'string' && p);
  if (paths.length) return [...new Set(paths)].join('\n');
  return text(r.detail);
}

/** 요청과 함께 온 에이전트의 설명(명령 설명·까닭). 확인 카드의 "에이전트가 적은 까닭"에 보여요 */
export const askSaid = (req) => String(req?.parts?.why || (req?.tool === 'Bash' && typeof req.input?.description === 'string' ? req.input.description : '') || '');

/**
 * 확인 줄의 대상(askTarget)만으로는 다 보이지 않는 요청인지: 받은 값 가운데 대상에 그대로 나오지 않는 것이 하나라도 있으면 true.
 * 그러면 줄에서 바로 승인하지 않고 확인 창에서 끝까지 본 뒤 승인해요. 에이전트가 적은 설명(parts.why)은 줄에 따로 보여 세지 않아요.
 */
export function askPartial(req) {
  const r = isObj(req) ? req : {};
  const target = String(askTarget(r) || '');
  if ([target, r.input, r.parts, r.detail].some(hasUnseen)) return true;
  const detail = typeof r.detail === 'string' ? r.detail : '';
  const lines = new Set(target.split('\n'));
  if (detail && detail.trim() !== target.trim() && !target.includes(detail.trim())) return true;
  const mcp = /^mcp__/.test(mcpToolName(r));
  const p = isObj(r.parts) ? r.parts : detail ? null : claudeAsk(String(r.tool || ''), r.input).parts;
  if (!p) return r.kind === 'command' && !!r.cwd; // 칸 없이 폴더만 온 명령: 봇의 폴더인지 알 수 없어요
  if (p.blank || p.unsure || p.host || p.run) return true;
  if ((p.files || []).some((f) => f.diff || f.text || f.to || f.all || f.change === 'delete' || fileSay(f) || !lines.has(f.path))) return true; // 비우는 요청·바뀔 내용을 모르는 파일도 창에서
  if (mcp) return false; // 대상이 도구 이름 + 입력(또는 받은 글) 전체예요
  return [p.lead, p.note].some((x) => x && !target.includes(x)) || (p.fields || []).some(([, v]) => !lines.has(String(v)));
}

// 제목에 든 명령: 백틱으로 감싼 것(`git push`), 'Run …'·'Running …'·'Execute …' 꼴
function titleCommands(title) {
  const t = String(title || '');
  const out = [...t.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  const run = /^(?:run|running|execute|executing|exec|shell)\b[:\s]+(.+)$/i.exec(t.trim());
  if (run) out.push(run[1].replace(/^`|`$/g, ''));
  return out.filter((x) => x.trim());
}

// 알려 준 것이 없어도 판정할 근거가 필요 없는 종류: 읽기·찾기·고치기(경로는 acpAutoAnswer 가 봄)·생각
const ACP_PLAIN_KINDS = new Set(['read', 'search', 'edit', 'think']);

/**
 * ACP 도구 호출(권한 요청의 제목과 toolCall) 하나가 강제 승인 대상인지(보안 검토 H3). → { what, reason, unsure? } | null
 * 명령 칸이 rawInput.command 가 아닌 에이전트(cmd·commands[]·제목에만 적음)와 MCP 도구 이름을 제목으로만 주는 에이전트도 봐요.
 * 실행할 명령이나 도구 이름을 알 수 없고 종류가 읽기·찾기·고치기·생각이 아니면(execute 인데 명령이 없음 등) 물어요.
 * 명령 글은 있는데 판정할 수 없으면 승인 방식에 맡겨요(judge 를 unsureToo:false 로 넘기면 null).
 * judge: 도구 이름·입력 판정(기본 forcedApproval, 실행부는 '묻기'로 정한 내 MCP 도구도 보는 판정을 넘겨요)
 */
export function forcedAcpCall(title, call, { judge = forcedApproval } = {}) {
  const c = isObj(call) ? call : {};
  const raw = isObj(c.rawInput) ? c.rawInput : {};
  const head = String(title ?? c.title ?? '');
  const names = mcpToolNames({ ...c, tool: head || c.title });
  let doubt = null;
  const take = (f) => {
    if (!f) return null;
    if (!f.unsure) return f;
    doubt ||= f;
    return null;
  };
  for (const tool of names) { const f = take(judge(tool, {})); if (f) return f; }
  const commands = [raw.command, raw.cmd, ...(Array.isArray(raw.commands) ? raw.commands : [])].filter((x) => (Array.isArray(x) ? x.length : typeof x === 'string' && x.trim()));
  for (const command of [...commands, ...titleCommands(head)]) {
    const f = take(judge('Bash', { command }));
    if (f) return f;
  }
  const base = take(judge(head, c));
  if (base) return base;
  if (doubt) return doubt;
  const kind = String(c.kind || '');
  const located = Array.isArray(c.locations) && c.locations.some((l) => typeof l?.path === 'string' && l.path);
  const hasCommand = commands.length > 0 || titleCommands(head).length > 0;
  // 실행(execute)은 명령 글이 있어야 근거예요(제목이 'Bash' 같은 도구 이름뿐이면 무엇을 실행할지 몰라요)
  // 지우기·옮기기는 경로가 있어야 근거예요(경로는 acpAutoAnswer 가 봄)
  const basis = kind === 'execute' ? hasCommand : kind === 'delete' || kind === 'move' ? located || hasCommand : names.length > 0 || hasCommand;
  if (!basis && !ACP_PLAIN_KINDS.has(kind) && kind !== 'switch_mode') return { what: tr('main.extGuard.noBasis', { kind: kind || 'other' }), reason: tr('main.extGuard.noBasisReason') };
  return null;
}

/**
 * 원본(공개 저장소·외부 Slack 채널)으로 나가는 답 검사. 걸리면 올리지 않고 주인 확인을 받아요(6.4).
 * @param {string} text @param {{ paths?: string[], macName?: string, userName?: string, allowEmails?: string[] }} o
 * → 걸린 것들의 한국어 이름 목록(비면 통과)
 */
// 이 Mac 의 경로 모양: 홈(~/·/Users/·/home/·$HOME·${HOME}), 임시·시스템 폴더(/private/var·/var/folders·/private/tmp), 바깥 디스크(/Volumes/) (보안 리뷰 M3)
const MAC_PATH_RE = /(?:^|[\s(`'"=:,[{<])(?:~\/|\/Users\/[^/\s]+|\/home\/[^/\s]+|\/private\/(?:var|tmp|etc)\b|\/var\/folders\/|\/Volumes\/[^/\s]+)|\$(?:HOME\b|\{HOME\})|%USERPROFILE%/;
// 내부 호스트·IP: 사설·루프백·링크 로컬·CGNAT IPv4, IPv6 ULA·링크 로컬·::1, .local·.internal·.lan·.corp·.intranet·.home.arpa·.svc·.cluster·localhost
const PRIVATE_IP_RE = /(?<![\d.])(?:10\.\d{1,3}|127\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01])|169\.254|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.\d{1,3}\.\d{1,3}(?![\d.])|(?<![\w:])(?:f[cd][0-9a-f]{2}|fe80):[0-9a-f:]*[0-9a-f]|\[::1\]/i;
const INTERNAL_HOST_RE = /(?<![\w.-])(?:localhost|[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.(?:local|internal|lan|corp|intranet|intra|home\.arpa|localdomain|svc|cluster))(?![\w-])(?::\d+)?/i;
// 숫자로 줄여 쓴 IP(정수 2130706433·16진 0x7f000001·0x7f.0.0.1·8진 0177.0.0.1): 풀어서 사설·루프백이면 내부 주소(보안 리뷰 M3 남은 것).
// 흔한 글(10.5초·v1.2.3)을 잘못 잡지 않게 16진·앞이 0인 8진 조각·16777216 이상 정수만 봐요.
const NUMERIC_HOST_RE = /(?<![\w.])(?:0x[0-9a-f]+|\d+)(?:\.(?:0x[0-9a-f]+|\d+)){0,3}(?![\w.])/gi;
function numericPrivate(t) {
  for (const m of String(t).matchAll(NUMERIC_HOST_RE)) {
    const c = m[0];
    const parts = c.split('.');
    const odd = /0x/i.test(c) || parts.some((p) => /^0\d/.test(p)) || (parts.length === 1 && Number(c) >= 16777216);
    if (!odd) continue;
    let host = '';
    try { host = new URL(`http://${c}/`).hostname; } catch { continue; }
    if (PRIVATE_IP_RE.test(host)) return true;
  }
  return false;
}

// 걸린 것의 코드 → 사전 글(main.extGuard.problem.*). 화면·로그에는 코드를 지금 언어의 글로 바꿔 보여요.
const PROBLEM_CODES = ['botPath', 'macPath', 'internalHost', 'macName', 'email'];
/** 걸린 것의 이름표(코드 → 지금 언어의 글). 모르는 코드는 그대로. */
export const outboundLabel = (code, trans = tr) => (PROBLEM_CODES.includes(code) ? trans(`main.extGuard.problem.${code}`) : String(code));

/** 걸린 것들의 코드(botPath·macPath·internalHost·macName·email). 비면 통과. */
export function outboundCodes(text, { paths = [], macName = '', userName = '', allowEmails = [] } = {}) {
  const t = String(text || '');
  const out = [];
  if (paths.filter((p) => typeof p === 'string' && p.length > 3).some((p) => t.includes(p))) out.push('botPath');
  if (MAC_PATH_RE.test(t) || (userName && new RegExp(`(^|[^A-Za-z0-9_.-])${userName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^A-Za-z0-9_.-]|$)`).test(t) && userName.length >= 3)) out.push('macPath');
  if (PRIVATE_IP_RE.test(t) || INTERNAL_HOST_RE.test(t) || numericPrivate(t)) out.push('internalHost');
  if (macName && macName.length >= 3 && t.toLowerCase().includes(macName.toLowerCase())) out.push('macName');
  const allow = new Set(allowEmails.map((e) => String(e).toLowerCase()));
  // 메일 주소가 아닌 낱말도 함께 읽고 넘어가요: 긴 낱말의 글자마다 다시 찾지 않게
  if ((t.match(/[A-Za-z0-9._%+-]+(?:@[A-Za-z0-9.-]+\.[A-Za-z]{2,})?/g) || []).some((e) => e.includes('@') && !allow.has(e.toLowerCase()) && !/@users\.noreply\.github\.com$/i.test(e))) out.push('email');
  return out;
}

/** outboundCodes 를 지금 언어의 이름표 목록으로(비면 통과). */
export const outboundProblem = (text, opts = {}, trans = tr) => outboundCodes(text, opts).map((c) => outboundLabel(c, trans));

// 앱이 부르는 git 이 하위 저장소(하위 모듈)로 들어가지 않게, 명령마다 필요한 인자를 한곳에서 붙여요.
// 들어가면 그 안의 .git(봇·에이전트가 쓸 수 있음)이 가리키는 설정으로 git 이 하나 더 떠서 그 설정의 필터가 앱 권한으로 돌아요.
// `-c diff.ignoreSubmodules=all` 로는 모자라요: 작업 폴더의 .gitmodules 에 `ignore = none`(또는 untracked)이 있으면 그것이 이겨요. 인자는 늘 이겨요.
// 앱에서 git 을 띄우는 두 자리(taskWorktree.mjs git, gitSandbox.mjs sandboxedGit)가 모두 이 함수를 지나요. 표에 없는 하위 명령은 부르지 않고 던져요:
// 새 명령을 쓰려면 하위 저장소로 들어가는지 먼저 보고 표에 적어요.
//
// 표(git 2.54 소스와 재현으로 확인). 붙이는 인자 말고는 들어가지 않는 까닭:
//   status            하위 저장소마다 `git status --porcelain=2` 를 띄움 → --ignore-submodules=all
//   diff·diff-files·log·show  작업 폴더와 비교하거나 하위 모듈의 차이를 펼칠 때 띄움 → --ignore-submodules=all (커밋끼리 가리킴만 볼 때는 dirty 를 직접 줘도 됨)
//   commit            담을 것이 없으면 안에서 status 를 돌림(--ignore-submodules 를 받지 않음) → --allow-empty 로 그 길을 없앰.
//                     그래서 부르는 쪽이 담긴 것이 있는지 먼저 봐요(serviceBots/worktree.mjs)
//   push              push.recurseSubmodules 가 켜져 있으면 안에서 push 를 띄움 → --recurse-submodules=no
//   add               추적 중인 하위 저장소마다 status 를 띄움. 막는 인자가 없어요 → Seatbelt 안에서 부르거나(gitReview) 그 경로를 빼고 불러요(worktree.mjs nestedRepos)
//   rm                --force 가 없으면 하위 저장소의 상태를 봄 → --force 가 없으면 던짐
//   worktree remove   --force 가 없으면 status --ignore-submodules=none 을 띄움 → --force 가 없으면 던짐
//   worktree add      안에서 `git reset --hard --no-recurse-submodules` 를 띄움 · restore·reset·apply 는 submodule.recurse=false 면 들어가지 않음
//   update-index      색인만 고침(가리킴은 그 저장소의 참조 파일만 읽음) · ls-tree 개체만 읽음
//   check-attr        .gitattributes 와 색인만 읽음
//   checkout-index    색인의 파일을 빈 자리에 꺼냄. submodule.recurse=false 면 하위 저장소의 자리는 빈 폴더만 만듦(부르는 쪽 gitReview 는 보통 파일의 이름만 넘김)
//   receive-pack      이 Mac 의 폴더로 올릴 때 받는 쪽(worktree.mjs localReceiver). 하위 저장소를 보지 않음
//   ls-remote·upload-pack  원격의 참조 목록만 읽음(upload-pack 은 이 Mac 의 폴더가 원격일 때 답하는 쪽)
//   나머지            작업 폴더의 상태를 보지 않음(설정·참조·개체·목록만 읽거나 씀)
// gh·glab 이 안에서 부르는 git: 올리는 가지를 --head·--source-branch 로 주면 `git status` 를 부르지 않아요(gh 2.108.0·glab 1.141.0 소스).
// 시험: test/svcGitGuard.test.mjs
import { uncheckedError } from './workspaceGit.mjs';

const IGNORE = '--ignore-submodules=all';
const NONE = [];
/** 하위 명령 → 바로 뒤에 붙일 인자 */
export const GIT_COMMANDS = {
  status: [IGNORE], diff: [IGNORE], 'diff-files': [IGNORE], log: [IGNORE], show: [IGNORE], commit: ['--allow-empty'], push: ['--recurse-submodules=no'],
  add: NONE, 'update-index': NONE, 'checkout-index': NONE, 'ls-tree': NONE, 'receive-pack': NONE, 'upload-pack': NONE, 'ls-remote': NONE, rm: NONE, worktree: NONE, restore: NONE, reset: NONE, apply: NONE,
  config: NONE, 'rev-parse': NONE, 'rev-list': NONE, 'ls-files': NONE, 'cat-file': NONE, 'for-each-ref': NONE, 'show-ref': NONE, 'symbolic-ref': NONE,
  'merge-base': NONE, 'check-attr': NONE, 'hash-object': NONE, 'update-ref': NONE, branch: NONE, remote: NONE,
};
const WORKTREE_VERBS = new Set(['add', 'remove', 'prune', 'list', 'repair']);
const TAKES_VALUE = new Set(['-c', '-C', '--git-dir', '--work-tree', '--namespace']);

/** git 인자에서 하위 명령의 자리(앞의 -c·-C·--git-dir 등을 건너뜀). 없거나, 값을 받는지 모르는 앞 옵션이 있으면(다음 낱말을 잘못 읽지 않게) -1 */
export function subcommandAt(args) {
  for (let i = 0; i < args.length; i++) {
    if (!String(args[i]).startsWith('-')) return i;
    if (TAKES_VALUE.has(args[i])) i++;
    else if (!/^--(?:git-dir|work-tree|namespace)=/.test(args[i])) return -1;
  }
  return -1;
}

const refuse = (why) => { throw Object.assign(uncheckedError(), { detail: `git ${why}` }); };

/** 하위 저장소로 들어가지 않게 고친 git 인자. 두 번 지나도 같아요. 표에 없는 명령이나 들어가게 하는 인자면 git_unchecked 로 던져요. */
export function guardArgs(args) {
  const at = subcommandAt(args);
  const sub = args[at];
  if (at < 0 || !Object.hasOwn(GIT_COMMANDS, sub)) refuse(sub || '(no subcommand)');
  const end = args.indexOf('--', at);
  const opts = args.slice(at + 1, end < 0 ? args.length : end);
  if (sub !== 'commit') for (const o of opts) { // commit 의 -m 뒤는 봇이 정한 글이라 옵션으로 읽지 않아요
    if (/^--ignore-submodules/.test(o) && !/=(?:all|dirty)$/.test(o)) refuse(`${sub} ${o}`);
    if (/^--(?:submodule|recurse-submodules)/.test(o) && o !== '--recurse-submodules=no') refuse(`${sub} ${o}`);
  }
  const force = opts.some((o) => o === '--force' || o === '-f');
  if (sub === 'worktree' && !WORKTREE_VERBS.has(opts[0])) refuse(`worktree ${opts[0]}`);
  if (!force && (sub === 'rm' || (sub === 'worktree' && opts[0] === 'remove'))) refuse(`${sub} without --force`);
  const [add] = GIT_COMMANDS[sub]; // 하위 명령 바로 뒤에. 부르는 쪽이 준 dirty 는 그 뒤에 남아 이겨요
  return !add || args[at + 1] === add ? args : [...args.slice(0, at + 1), add, ...args.slice(at + 1)];
}

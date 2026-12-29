// 에이전트가 손댈 수 있는 폴더에서 부르는 git 을 macOS Seatbelt(sandbox-exec) 안에서 돌려요(변경 사항 창·작업 공간·세션 정보·폴더 견줌).
// 저장소 설정(hook.<이름>.command·filter.<이름>.clean·core.fsmonitor 등)은 명령을 실행시킬 수 있어요. 보호 환경(workspaceGit.mjs guardEnv)은
// 부르기 전에 읽은 설정 목록으로 끄지만, git 이 도는 사이 에이전트가 새 이름의 훅·필터를 더하면 막지 못해요(설정 훅을 한꺼번에 끄는 git 설정은 없음).
// 그래서 git 이 실행할 수 있는 프로그램을 git 자신(실제 git 파일과 그 exec-path 아래 하위 명령)으로만 묶어요:
//   (version 1)(allow default)(deny process-exec)(allow process-exec (literal <실제 git>) (subpath <git --exec-path>))
// 훅·필터·외부 diff 는 sh 를 띄우려다 "Operation not permitted" 로 실패하고, git 은 하던 일을 그대로 마쳐요(훅 실패는 무시, 필터 실패는 내용 그대로).
// /usr/bin/git 은 Xcode·명령행 도구의 git 을 다시 실행하는 껍데기라, 그 대상(xcrun -f git)을 직접 불러요.
// macOS 인데 sandbox-exec 를 쓸 수 없거나 git 을 찾지 못하면 git 을 부르지 않고 git_unchecked 로 던져요(닫힌 쪽으로). macOS 가 아니면(시험) 그냥 git.
// 시험: test/gitReviewHardening.test.mjs
import { execFileSync } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { SANDBOX_EXEC, isolationSupported, sbString } from './ai/isolation.mjs';
import { guardArgs } from './gitArgs.mjs';
import { uncheckedError } from './workspaceGit.mjs';

/**
 * 실제로 실행할 git 과 그 exec-path(둘 다 실제 경로). PATH 의 첫 git 을 쓰고, 그것이 /usr/bin/git 껍데기면 xcrun 이 가리키는 git.
 * run: execFileSync(시험에서 바꿔 끼움)
 */
export function resolveGit({ env = process.env, platform = process.platform, run = execFileSync } = {}) {
  let found = '';
  for (const d of String(env.PATH || '').split(delimiter)) {
    if (!d) continue;
    try { if (statSync(join(d, 'git')).isFile()) { found = join(d, 'git'); break; } } catch {}
  }
  let git = realpathSync(found || '/usr/bin/git');
  if (platform === 'darwin' && git === '/usr/bin/git') git = realpathSync(String(run('/usr/bin/xcrun', ['-f', 'git'], { encoding: 'utf8', timeout: 15000 })).trim());
  const execPath = realpathSync(String(run(git, ['--exec-path'], { encoding: 'utf8', timeout: 15000 })).trim());
  return { git, execPath };
}

/** git 과 그 하위 명령만 실행할 수 있는 Seatbelt 프로파일(순수 함수). script: 함께 허락할 앱의 스크립트 하나(#! 뒤도 git 이어야 돌아요. lfsFiles.mjs settle) */
export function gitSandboxProfile({ git, execPath, script = '' }) {
  return `(version 1)(allow default)(deny process-exec)(allow process-exec (literal ${sbString(git)}) (subpath ${sbString(execPath)})${script ? ` (literal ${sbString(script)})` : ''})`;
}

let resolved = null;
function realGit(supported, resolve) {
  if (!supported()) throw uncheckedError();
  if (!resolved) {
    try { resolved = resolve(); } catch { throw uncheckedError(); }
  }
  return resolved;
}
/** 실제로 띄울 git 의 경로. macOS 가 아니면 ''. 쓸 수 없으면 git_unchecked. */
export const gitPath = () => (process.platform === 'darwin' ? realGit(isolationSupported, resolveGit).git : '');

/**
 * git 인자 → 실제로 띄울 { file, args }. 하위 저장소로 들어가지 않는 인자를 붙이고(gitArgs.mjs), macOS 면 sandbox-exec 로 감싸요. 쓸 수 없으면 git_unchecked.
 * platform·supported·resolve: 시험에서 바꿔 끼움.
 */
export function sandboxedGit(args, { platform = process.platform, supported = isolationSupported, resolve = resolveGit, script = '' } = {}) {
  args = guardArgs(args);
  if (platform !== 'darwin') return { file: 'git', args };
  const real = realGit(supported, resolve);
  return { file: SANDBOX_EXEC, args: ['-p', gitSandboxProfile({ ...real, script }), real.git, ...args] };
}

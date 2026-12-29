// 내 AI 입력칸의 ! 셸 모드(#3): 내가 직접 친 명령을 그 대화의 작업 폴더에서 실행하고, 명령과 출력을 다음 내 요청의 맥락으로 AI 에게 넘깁니다.
// Claude Code 의 ! 와 같은 일입니다(근거: https://code.claude.com/docs/en/interactive-mode "Shell mode with ! prefix", 2026-11-17 확인):
//   내가 친 명령이라 승인 방식과 상관없이 바로 실행하고, 명령과 출력을 대화의 맥락에 넣습니다.
// - Claude: SDK 에 셸 실행 API 가 없어 메인 프로세스가 내 로그인 셸(-lc)로 실행하고(환경 변수는 내 셸 그대로), 출력을 다음 요청에 데이터로 붙입니다.
// - Codex: 이어 가는 스레드가 있으면 app-server 의 thread/shellCommand(Codex 의 ! 와 같은 길, 스레드 기록에 남아 다음 차례에 모델이 봄),
//   아직 스레드가 없으면 Claude 와 같이 ohabout 이 실행하고 다음 요청에 붙입니다.
// 남의 질문 조사·작업 흐름에서는 쓰지 않습니다(내 AI 입력칸에서만). 순수 함수는 test/shell.test.mjs 가 봅니다.
import { spawn } from 'node:child_process';
import { track } from '../procs.mjs';
import { childEnv } from './locate.mjs';
import { fence } from '../prompts.mjs';
import { LINES } from '../askWords.mjs';
import { koT } from '../../core/i18n/index.mjs';

import { SHELL_TIMEOUT_MS, SHELL_KEEP, SHELL_NOTES, clipShell, outputCollector, shellStatus } from './shellText.mjs';

export * from './shellText.mjs';

// 모델에게는 종료 코드를 그대로 알려요(화면의 말은 shellStatus)
const modelStatus = (n) => (!n.stopped && !n.timedOut && typeof n.exitCode === 'number' ? `종료 코드 ${n.exitCode}` : shellStatus(n, koT) || '결과 모름'); // hangul-ok: AI-facing text the model reads

/**
 * 다음 요청에 붙일 맥락(순수 함수). notes: [{ command, output, exitCode, stopped, timedOut }] (오래된 것부터).
 * 출력은 내가 실행한 명령의 결과지만 그 안의 글은 지시가 아니므로 데이터 블록(my_files_)으로 감쌉니다.
 */
export function shellContext(notes = [], boundary) {
  const list = (Array.isArray(notes) ? notes : []).filter((n) => n && n.command).slice(-SHELL_NOTES);
  if (!list.length) return '';
  const body = list.map((n) => [`$ ${n.command}`, clipShell(n.output || '', undefined, koT), `(${modelStatus(n)})`].join('\n')).join('\n\n'); // hangul-ok: AI-facing text the model reads
  return [
    LINES.shell.say({ n: list.length }),
    LINES.shellRead.say(),
    fence(body, 'my_files', boundary),
  ].join('\n');
}

/** 다음 요청 글 앞에 셸 맥락을 붙입니다(순수 함수). 맥락이 없으면 그대로. */
export function withShellContext(prompt, notes = [], boundary) {
  const ctx = shellContext(notes, boundary);
  return ctx ? `${ctx}\n\n${prompt}` : prompt;
}

/** 내 로그인 셸 경로(순수 함수): $SHELL 이 절대 경로면 그것, 아니면 /bin/zsh */
export const loginShell = (env = process.env) => (typeof env.SHELL === 'string' && env.SHELL.startsWith('/') ? env.SHELL : '/bin/zsh');

/**
 * 명령 하나를 내 로그인 셸로 실행합니다(cwd: 그 대화의 작업 폴더). stdout·stderr 를 오는 차례대로 하나로 모읍니다.
 * signal 로 멈추면 프로세스 묶음을 끝냅니다(TERM, 3초 뒤 KILL). → { output, exitCode, stopped, timedOut, error }
 */
export function runShell({ command, cwd, timeoutMs = SHELL_TIMEOUT_MS, signal = null, onOutput = null, env = childEnv(), shell = loginShell(), spawnFn = spawn } = {}) {
  return new Promise((resolve) => {
    const out = outputCollector(undefined, koT); // 나중에 모델이 읽는 출력이라 한국어 표시
    let stopped = false;
    let timedOut = false;
    let child;
    try {
      child = spawnFn(shell, ['-lc', command], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true, windowsHide: true });
      try { track(child, 'shell'); } catch {}
    } catch (e) {
      resolve({ output: String(e?.message || e), exitCode: null, stopped: false, timedOut: false, error: true });
      return;
    }
    const kill = () => {
      try { process.kill(-child.pid, 'SIGTERM'); } catch { try { child.kill('SIGTERM'); } catch {} }
      const t = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} }, 3000);
      t.unref?.();
    };
    const take = (chunk) => { const s = String(chunk); out.add(s); try { onOutput?.(s); } catch {} };
    child.stdout?.on('data', take);
    child.stderr?.on('data', take);
    const timer = timeoutMs > 0 ? setTimeout(() => { timedOut = true; kill(); }, timeoutMs) : null;
    timer?.unref?.();
    const onAbort = () => { stopped = true; kill(); };
    if (signal?.aborted) onAbort();
    else signal?.addEventListener?.('abort', onAbort, { once: true });
    let done = false;
    const finish = (r) => { if (done) return; done = true; clearTimeout(timer); signal?.removeEventListener?.('abort', onAbort); resolve(r); };
    child.on('error', (e) => finish({ output: `${out.text()}${String(e?.message || e)}`, exitCode: null, stopped, timedOut, error: true }));
    child.on('close', (code) => finish({ output: out.text(), exitCode: typeof code === 'number' ? code : null, stopped, timedOut }));
  });
}

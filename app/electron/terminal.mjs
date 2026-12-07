import { createRequire } from 'node:module';
import { basename, dirname, isAbsolute } from 'node:path';
import { statSync } from 'node:fs';
import { userInfo } from 'node:os';
import { childEnv } from './ai/locate.mjs';
import { validSessionId } from './resume.mjs';
import { cliName, platformOf } from './agentPlatforms.mjs';
import { t } from '../core/i18n/index.mjs';

const require = createRequire(import.meta.url);

// 셸 탭에 저장하는 이름표: 화면(app/src/lib/sessionSwitcher.js)이 이 글로 알아보고 지금 언어로 바꿔 보여요.
export const SHELL_LABEL = '셸'; // hangul-ok: stable shell-tab label matched by the renderer (sessionSwitcher)
export function terminalLaunch(cwd, mode, ai, sessionId, bin) {
  if (!cwd || !isAbsolute(cwd) || !statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(t('main.terminal.couldntFindWorkFolder'));
  }
  if (mode === 'shell') return { cwd, file: userInfo().shell || '/bin/zsh', args: ['-l'], label: SHELL_LABEL };
  if (mode === 'agent') return agentLaunch(cwd, ai, bin);
  if (!['claude', 'codex'].includes(ai) || !bin || !isAbsolute(bin)) throw new Error(t('main.terminal.couldntFindOfficialCli'));
  if (mode === 'resume' && !validSessionId(sessionId)) throw new Error(t('main.terminal.theresNoTaskContinue'));
  if (mode !== 'resume' && mode !== ai) throw new Error(t('main.terminal.terminalLaunchModeIsnt'));
  return { cwd, file: bin, args: mode === 'resume' ? [ai === 'claude' ? '--resume' : 'resume', sessionId] : [], label: ai === 'claude' ? 'Claude Code' : 'Codex' };
}

/**
 * 터미널로 여는 에이전트(agentPlatforms.mjs 의 플랫폼, 예: aider·amp): 그 폴더에서 CLI 를 그대로 띄웁니다(Orca 처럼).
 * 로그인 셸(-il)을 거쳐 띄워 nvm 등 사용자 셸 설정의 PATH 를 받고, 실행 파일과 인자는 셸 글로 섞지 않고 "$0" "$@" 로 넘깁니다.
 */
export function agentLaunch(cwd, ai, bin, shell = userInfo().shell || '/bin/zsh') {
  const p = platformOf(ai);
  if (!p || p.connect === 'native') throw new Error(t('main.terminal.agentCantOpenedTerminal'));
  if (!bin || !isAbsolute(bin)) throw new Error(t('main.terminal.couldntFindInstallThen', { cliName: cliName(p.id) }));
  const extra = p.launch ? p.launch.split(/\s+/).slice(1) : [];
  return { cwd, file: shell, args: ['-ilc', 'exec "$0" "$@"', bin, ...extra], label: p.label, pathFirst: dirname(bin) };
}

export function terminalSize(size) {
  if (!Number.isSafeInteger(size?.cols) || !Number.isSafeInteger(size?.rows) || size.cols < 1 || size.rows < 1) throw new Error(t('main.terminal.couldntCheckTerminalSize'));
  return { cols: Math.min(size.cols, 1000), rows: Math.min(size.rows, 500) };
}

export function createTerminal({ cwd, file, args, pathFirst = '' }, size, onData, onExit) {
  // 터미널을 열 때만 네이티브 모듈을 불러옵니다.
  const pty = require('node-pty');
  let child;
  try {
    child = pty.spawn(file, args, {
    name: 'xterm-256color', ...terminalSize(size), cwd,
    env: (() => { const env = { ...childEnv(), TERM: 'xterm-256color', COLORTERM: 'truecolor' }; if (pathFirst) env.PATH = `${pathFirst}:${env.PATH || ''}`; return env; })(),
    });
  } catch (e) {
    // 터미널 프로그램(node-pty)이 낸 영문 원문은 화면에 그대로 보이지 않게 표시해 둬요.
    if (e && typeof e === 'object') e.foreign = true;
    throw e;
  }
  child.onData(onData);
  child.onExit(onExit);
  return child;
}

/**
 * 끄거나 창을 닫으면 끊기는 일이 도는 터미널인지(끄기·업데이트·창 닫기 전 확인에서 셈).
 * 셸이 프롬프트에서 기다리기만 하면 세지 않고(macOS 터미널처럼), 그 안에서 명령이 돌면 셉니다. Claude Code·Codex 는 최근 출력이 있을 때만 셉니다.
 * 앞에서 도는 프로세스 이름을 읽지 못하면 도는 것으로 봅니다.
 */
export function terminalBusy({ child, exited, launch, lastOutputAt = 0 } = {}, now = Date.now()) {
  if (!child || exited) return false;
  // Claude Code·Codex 는 열려 있기만 하면 늘 셀 수 없습니다(⌘Q·macOS 재시작을 매번 막음). 최근 10초 안에 출력이 있었을 때(답을 쓰는 중)만 셉니다.
  if (launch?.label !== SHELL_LABEL) return now - lastOutputAt < 10_000;
  try {
    const front = basename(String(child.process || '')).replace(/^-/, '');
    return !front || front !== basename(String(launch.file || ''));
  } catch {
    return true;
  }
}

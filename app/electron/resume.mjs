// 내 AI 비공개 대화 세션을 터미널(Claude Code·Codex CLI)에서 이어 여는 명령을 만듭니다(순수 함수).
// 세션 번호와 폴더 경로는 셸에 그대로 넘어가므로, 형식을 확인하고 작은따옴표로 감쌉니다.

import { BRAND_NAME } from '../core/brand.mjs';
import { isAcpPlatform, platformCommands, platformOf } from './agentPlatforms.mjs';
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';

// 프로토타입이 없는 표: 'constructor' 같은 id 로 찾아도 Object 의 함수가 나오지 않게
const AI_CLI = Object.assign(Object.create(null), { claude: { name: 'Claude Code', bin: 'claude' }, codex: { name: 'Codex', bin: 'codex' } });

// 셸에서 한 낱말로만 읽히게 작은따옴표로 감쌉니다. 안에 든 작은따옴표는 '\'' 로 바꿉니다.
export function shQuote(value) {
  return `'${String(value ?? '').replace(/'/g, `'\\''`)}'`;
}

// 세션 번호는 글자·숫자·"-"·"_" 만 받습니다(Claude·Codex 모두 UUID 모양). 옵션처럼 보이게 "-" 로 시작할 수 없습니다.
export function validSessionId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id);
}

// 폴더는 절대 경로이고, 줄바꿈 같은 제어 문자가 없어야 합니다.
export function validFolder(cwd) {
  return typeof cwd === 'string' && cwd.startsWith('/') && !/[\u0000-\u001f\u007f]/.test(cwd);
}

/**
 * 터미널에 붙여 넣을 명령: 작업 폴더로 가서 그 세션을 이어 엽니다.
 * - Claude: cd '<폴더>' && claude --resume '<세션>'
 * - Codex:  cd '<폴더>' && codex resume '<스레드>'
 * bin 을 주면(이 Mac 에서 찾은 실행 파일 경로) 이름 대신 그 경로를 씁니다.
 */
export function resumeCommand({ ai, sessionId, cwd, bin = '' }) {
  const cli = AI_CLI[ai];
  if (!cli) throw localError(t('main.resume.isntAgentContinued'));
  if (!validSessionId(sessionId)) throw localError(t('main.app.taskNumberIsntValid'));
  if (!validFolder(cwd)) throw localError(t('main.resume.workFolderPathIsnt'));
  const prog = bin ? shQuote(bin) : cli.bin;
  const tail = ai === 'codex' ? `resume ${shQuote(sessionId)}` : `--resume ${shQuote(sessionId)}`;
  return `cd ${shQuote(cwd)} && ${prog} ${tail}`;
}

/**
 * Claude 앱(데스크톱)에서 이 세션을 이어 여는 인자: claude --desktop --resume <세션>(Claude Code 2.1.285 이상).
 * 셸을 거치지 않고 실행 파일에 인자로 바로 넘기며, 작업 폴더에서 실행합니다(세션은 폴더마다 저장됨).
 * Claude 앱의 세션 목록은 앱이 따로 두는 것이라, ohabout 이 SDK 로 만든 세션은 이렇게 열어야 보입니다.
 */
export function desktopArgs(sessionId) {
  if (!validSessionId(sessionId)) throw localError(t('main.app.taskNumberIsntValid'));
  return ['--desktop', '--resume', sessionId];
}

// Claude Code 2.1.308 실측: --desktop 은 출력을 다른 프로그램이 받아 가면(터미널이 아니면) "can't run non-interactively"로 거절합니다.
// 그래서 macOS 의 script 로 가상 터미널을 붙여 실행합니다(입력은 /dev/null, 출력은 버림 파일). 셸을 거치지 않고 인자로만 넘깁니다.
export const PTY_BIN = '/usr/bin/script';
export function desktopPtyArgs(bin, sessionId) {
  if (typeof bin !== 'string' || !bin.startsWith('/')) throw localError(t('main.resume.couldntFindClaudeCode'));
  return ['-q', '/dev/null', bin, ...desktopArgs(sessionId)];
}

/**
 * --desktop 실행 결과 글 → { ok, busyElsewhere, reason } (순수 함수). 성공하면 "Opening session <번호> in Claude Desktop"을 씁니다.
 * 이 명령은 실패해도 0 으로 끝나는 경우가 있어(실측) 끝난 값이 아니라 글로 판정합니다.
 */
export function desktopResult(output) {
  const text = String(output || '').replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '').replace(/\^D/g, '').replace(/\r/g, '').trim();
  if (/Opening session .* in Claude Desktop/i.test(text)) return { ok: true, busyElsewhere: false, reason: '' };
  const busyElsewhere = /is open in another terminal/i.test(text);
  const last = text.split('\n').map((l) => l.trim()).filter(Boolean).pop() || '';
  return { ok: false, busyElsewhere, reason: last.slice(0, 300) };
}

/**
 * MCP 서버 로그인을 터미널에서 할 명령(ohabout 은 로그인 화면을 띄우지 않고 각 도구에 맡김).
 * - Claude: cd '<폴더>' && claude '/mcp' (Claude Code 의 /mcp 화면에서 그 서버를 골라 로그인)
 * - Codex:  cd '<폴더>' && codex mcp login '<서버>'
 */
export function mcpLoginCommand({ ai, cwd, name = '', bin = '' }) {
  const cli = AI_CLI[ai];
  if (!cli) throw localError(t('main.resume.isntAgentContinued'));
  if (!validFolder(cwd)) throw localError(t('main.resume.workFolderPathIsnt'));
  const prog = bin ? shQuote(bin) : cli.bin;
  if (ai === 'claude') return `cd ${shQuote(cwd)} && ${prog} ${shQuote('/mcp')}`;
  if (!/^[A-Za-z0-9_.-]{1,100}$/.test(name) || name.startsWith('-')) throw localError(t('main.resume.mcpServerNameIsnt'));
  return `cd ${shQuote(cwd)} && ${prog} mcp login ${shQuote(name)}`;
}

/** Claude·Codex 자체에 로그인하는 명령(설정 › AI 등의 [로그인]이 터미널에서 엽니다). */
export function aiLoginCommand({ ai, bin = '' }) {
  const cli = AI_CLI[ai];
  if (cli) {
    const prog = bin ? shQuote(bin) : cli.bin;
    return ai === 'claude' ? `${prog} auth login` : `${prog} login`;
  }
  // ACP 에이전트: 플랫폼 목록의 로그인 명령(agentPlatforms.mjs 의 login, 예: 'kiro-cli login'). 찾은 실행 파일이 있으면 그 경로로 실행해요.
  const p = isAcpPlatform(ai) ? platformOf(ai) : null;
  if (!p?.login) throw localError(t('main.resume.isntAgentSign'));
  const [head, ...rest] = p.login.split(' ');
  const prog = bin && platformCommands(ai).includes(head) ? shQuote(bin) : head;
  return [prog, ...rest].join(' ');
}

// 터미널 앱이 실행할 파일(.command)의 내용
export function resumeScript(command, note = '에이전트 작업을 터미널에서 이어 열어요.') { // hangul-ok: comment written into a script file
  return ['#!/bin/zsh', `# ${BRAND_NAME}이 만든 파일이에요. ${note}`, command, ''].join('\n'); // hangul-ok: comment written into a script file
}


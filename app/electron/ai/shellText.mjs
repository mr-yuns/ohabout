// ! 셸 모드(#3)의 순수 함수(화면과 메인 프로세스가 함께 씀, Node 모듈을 불러오지 않음). 실행은 shell.mjs.
import { t } from '../../core/i18n/index.mjs';

export const SHELL_TIMEOUT_MS = 10 * 60e3; // 한 명령의 시간 제한(Claude Code 의 명령 도구 상한과 같은 10분)
export const SHELL_KEEP = 30000; // 맥락에 넘기는 출력의 상한(앞뒤만 남김)
export const SHELL_NOTES = 5; // 다음 요청에 붙일 명령 수(오래된 것부터 버림)
export const SHELL_COMMAND_MAX = 4000;

/** 입력 글이 셸 명령인지(순수 함수): 맨 앞이 ! 이고 그 뒤에 명령이 있으면 { command }. 아니면 null. */
export function shellCommandOf(text) {
  const s = String(text ?? '');
  if (!s.startsWith('!')) return null;
  const command = s.slice(1).trim();
  return command ? { command: command.slice(0, SHELL_COMMAND_MAX) } : null;
}

/** 출력의 앞뒤만 남깁니다(가운데를 덜면 몇 글자를 뺐는지 적음). */
export function clipShell(text, keep = SHELL_KEEP, tr = t) {
  const s = String(text ?? '');
  if (s.length <= keep) return s;
  const half = Math.floor(keep / 2);
  return `${s.slice(0, half)}\n${tr('agents.feed.charsOmitted', { n: s.length - half * 2 })}\n${s.slice(-half)}`;
}

/** 출력 조각을 앞뒤만 들고 모읍니다(긴 출력이 메모리를 끝없이 쓰지 않게). */
export function outputCollector(keep = SHELL_KEEP, tr = t) {
  const half = Math.floor(keep / 2);
  let head = '';
  let tail = '';
  let cut = 0;
  return {
    add(chunk) {
      let d = String(chunk ?? '');
      if (head.length < half) { const room = half - head.length; head += d.slice(0, room); d = d.slice(room); }
      if (d) { const t = tail + d; cut += Math.max(0, t.length - half); tail = t.slice(-half); }
    },
    text() { return cut ? `${head}\n${tr('agents.feed.charsOmitted', { n: cut })}\n${tail}` : head + tail; },
  };
}

/** 끝난 결과의 한 줄 상태(순수 함수): 종료 코드·멈춤·시간 초과 */
export function shellStatus(r = {}, tr = t) {
  if (r.stopped) return tr('agents.shell.stopped');
  if (r.timedOut) return tr('agents.shell.timedOut');
  if (typeof r.exitCode === 'number') return r.exitCode === 0 ? tr('agents.shell.exit0') : tr('agents.shell.exit', { code: r.exitCode });
  return r.error ? tr('agents.shell.failed') : '';
}


// 앱 기록(로그): 문제가 생겼을 때 원인을 찾을 수 있게, 메인 프로세스와 화면의 오류·상태 변화를 이 Mac 의 파일에 남깁니다.
//   <앱 데이터 폴더>/logs/main.log (0600). 2MB 를 넘으면 main.log.1, main.log.2 로 밀고 가장 오래된 것은 지웁니다(파일 3개까지).
//   한 줄: 시각 수준 [문맥] 짧은 말 (오류 이름·코드·메시지·호출 위치 몇 줄)
// 남기지 않는 것: 대화·내 AI 기록의 내용, 열쇠·토큰·비밀번호, 파일 내용. 부르는 쪽은 짧은 문맥과 오류만 넘기고,
// 여기서도 쓰기 직전에 비밀값처럼 보이는 것을 가립니다(secrets.mjs 의 maskSecrets). 한 줄의 길이도 자릅니다.
// Electron 을 쓰지 않는 순수 모듈입니다(폴더는 메인 프로세스가 configure 로 넘김). 그 전에 온 줄은 메모리에 모았다가 씁니다.
import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { maskSecrets } from './secrets.mjs';

const LINE_MAX = 2000; // 한 줄(오류의 호출 위치 포함)의 길이 상한
const EARLY_MAX = 200; // 폴더를 알기 전에 모아 두는 줄 수
let dir = '';
let maxBytes = 2 * 1024 * 1024;
let keep = 3;
let early = [];
let clock = () => new Date();

export const logFile = () => (dir ? join(dir, 'main.log') : '');

/** 기록을 둘 폴더를 정합니다(앱 데이터 폴더의 logs). 그 전에 모인 줄을 씁니다. */
export function configure({ dir: d, maxBytes: max, keep: k, now } = {}) {
  dir = d || '';
  if (max) maxBytes = max;
  if (k) keep = Math.max(1, k);
  if (now) clock = now;
  const waiting = early;
  early = [];
  for (const line of waiting) write(line);
}

// 시각은 이 Mac 의 시간대로 적습니다(사용자가 "몇 시쯤"이라고 말한 것과 맞춰 보기 쉽게).
function stamp(d) {
  const off = -d.getTimezoneOffset();
  const pad = (n, w = 2) => String(Math.abs(n)).padStart(w, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}${off >= 0 ? '+' : '-'}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`;
}

/** 오류를 한 줄 설명으로: 이름·코드·메시지와 호출 위치 몇 줄(앱 코드의 경로만). */
export function describeError(e) {
  if (e === undefined || e === null) return '';
  if (typeof e !== 'object') return String(e);
  const head = `${e.name || 'Error'}${e.code ? `(${e.code})` : ''}: ${e.message ?? ''}${e.logDetail ? ` [${String(e.logDetail).slice(0, 300)}]` : ''}`;
  const frames = String(e.stack || '').split('\n').slice(1).map((l) => l.trim()).filter((l) => l.startsWith('at ')).slice(0, 4);
  return [head, ...frames].join(' | ');
}

function rotate(file) {
  try {
    if (!existsSync(file) || statSync(file).size < maxBytes) return;
    for (let i = keep - 1; i >= 1; i -= 1) {
      const from = i === 1 ? file : `${file}.${i - 1}`;
      if (existsSync(from)) renameSync(from, `${file}.${i}`);
    }
    rmSync(`${file}.${keep}`, { force: true });
  } catch { /* 밀지 못하면 그대로 이어 씁니다 */ }
}

function write(line) {
  if (!dir) {
    early.push(line);
    if (early.length > EARLY_MAX) early.shift();
    return;
  }
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = logFile();
    rotate(file);
    appendFileSync(file, `${line}\n`, { mode: 0o600 });
    chmodSync(file, 0o600);
  } catch { /* 기록을 못 남겨도 앱은 이어 갑니다 */ }
}

/** 기록 한 줄로 만듭니다(시험에서도 씀). 비밀값을 가리고, 줄바꿈은 " ⏎ " 로 바꿔 한 줄에 둡니다. */
export function formatLine(level, context, message, err, at = clock()) {
  const body = [String(message ?? ''), err === undefined ? '' : describeError(err)].filter(Boolean).join(' — ');
  const masked = maskSecrets(body.slice(0, LINE_MAX * 2)).replace(/\r?\n/g, ' ⏎ ').slice(0, LINE_MAX);
  const ctx = String(context || 'app').replace(/[^\w.:-]/g, '').slice(0, 40) || 'app';
  return `${stamp(at)} ${String(level).toUpperCase().padEnd(5)} [${ctx}] ${masked}`;
}

function log(level, context, message, err) {
  try { write(formatLine(level, context, message, err)); } catch {}
}
export const info = (context, message, err) => log('info', context, message, err);
export const warn = (context, message, err) => log('warn', context, message, err);
export const error = (context, message, err) => log('error', context, message, err);

/** 최근 기록(가린 뒤의 것) 끝에서 maxChars 글자까지. 개선 요청에 붙일 때 씁니다. 지난 파일까지 이어 읽습니다. */
export function recent(maxChars = 4000) {
  if (!dir) return early.join('\n').slice(-maxChars);
  const file = logFile();
  let out = '';
  for (let i = 0; i < keep && out.length < maxChars; i += 1) {
    try { out = readFileSync(i ? `${file}.${i}` : file, 'utf8') + out; } catch { break; }
  }
  // 줄 가운데에서 자르지 않습니다.
  if (out.length <= maxChars) return out.trimEnd();
  const cut = out.slice(-maxChars);
  return cut.slice(cut.indexOf('\n') + 1).trimEnd();
}

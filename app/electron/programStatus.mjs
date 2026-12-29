// 터미널로 연 에이전트의 상태(OSC 7501, Program Status Protocol): CLI 가 자기 상태를 터미널 출력에 직접 적어 보내는 규약입니다.
// Claude Code(2.1.295~)·Codex·Grok·Kimi·pi·omp 가 보냅니다(Orca 의 src/shared/program-status 와 같은 형식, Orca 가 실제 CLI 로 확인).
//   질문:  ESC ] 7501 ; ? (BEL|ST)          → 터미널이 아래 답을 입력으로 돌려주면, Claude Code 처럼 답을 기다리는 CLI 도 보내기 시작합니다.
//   보고:  ESC ] 7501 ; state=working:kind=permission:msg=<base64>:title=<base64>:app=claude:id=… (BEL|ST)
//   상태:  idle · working · done · blocked(kind: permission·question·auth) · error · clear
// 사용자의 Claude·Codex 설정 파일에 훅을 깔지 않고 터미널 출력만 읽습니다. 셸 프롬프트가 돌아오거나(OSC 133;A) 화면을 초기화하면(ESC c) 상태를 지웁니다.
// Electron 을 쓰지 않습니다(시험: test/programStatus.test.mjs).

export const OSC_PREFIX = '\x1b]7501;';
const STATES = ['idle', 'working', 'done', 'blocked', 'error'];
const KINDS = ['permission', 'question', 'auth'];
/** 질문에 돌려줄 답(이 터미널이 아는 상태·까닭) */
export const QUERY_REPLY = `${OSC_PREFIX}?:states=${STATES.join(',')}:kinds=${KINDS.join(',')}\x1b\\`;
const PROMPT_START = '\x1b]133;A';
const FULL_RESET = '\x1bc';
const MAX_BODY = 4087;
const MAX_MSG = 2048;
const MAX_TITLE = 192;

function decode(b64, max) {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) return null;
  let text;
  try { text = Buffer.from(b64, 'base64').toString('utf8'); } catch { return null; }
  if (!text || text.length > max || /[\u0000-\u001f\u007f-\u009f]/.test(text) || text.includes('�')) return null;
  return text;
}

/** 본문 한 개를 풉니다(순수 함수): { type: 'query' } · { type: 'report', report: { id, state, kind?, msg?, title?, app?, progress? } } · null */
export function parseBody(body) {
  if (typeof body !== 'string' || Buffer.byteLength(body) > MAX_BODY) return null;
  if (body.trim() === '?') return { type: 'query' };
  const pairs = new Map();
  for (const pair of body.split(':')) {
    const eq = pair.indexOf('=');
    if (eq <= 0) continue;
    const key = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    if (!/^[a-z]{1,16}$/.test(key) || !/^[A-Za-z0-9_.,+/=-]*$/.test(value)) continue;
    pairs.set(key, value);
  }
  const state = pairs.get('state');
  if (state !== 'clear' && !STATES.includes(state)) return null;
  const report = { id: pairs.get('id') || null, state };
  const kind = pairs.get('kind');
  if (state === 'blocked' && KINDS.includes(kind)) report.kind = kind;
  const progress = /^0*(\d{1,3})$/.exec(pairs.get('progress') || '')?.[1];
  if ((state === 'working' || state === 'blocked') && progress !== undefined) report.progress = Math.min(100, Number(progress));
  for (const [key, max] of [['msg', MAX_MSG], ['title', MAX_TITLE]]) {
    if (!pairs.has(key)) continue;
    const text = decode(pairs.get(key), max);
    if (text === null) return null;
    report[key] = text;
  }
  const app = pairs.get('app');
  if (app && /^[A-Za-z0-9_.+-]{1,32}$/.test(app)) report.app = app;
  return { type: 'report', report };
}

/**
 * 터미널 출력 조각을 차례로 넣으면 그 안의 신호를 돌려주는 읽개를 만듭니다(조각 경계에 걸친 신호는 다음 조각과 이어 읽음).
 * → (data) => [{ type: 'query' } | { type: 'report', report } | { type: 'prompt-start' } | { type: 'full-reset' }]
 */
export function createScanner() {
  let pending = '';
  return (chunk) => {
    const data = pending + String(chunk ?? '');
    pending = '';
    if (!data.includes('\x1b')) return [];
    const out = [];
    let at = 0;
    while (at < data.length) {
      const esc = data.indexOf('\x1b', at);
      if (esc < 0) break;
      const rest = data.length - esc;
      if (data.startsWith(FULL_RESET, esc)) { out.push({ type: 'full-reset' }); at = esc + FULL_RESET.length; continue; }
      if (data.startsWith(PROMPT_START, esc)) {
        const end = terminator(data, esc + PROMPT_START.length, 512);
        if (end) { out.push({ type: 'prompt-start' }); at = end.next; continue; }
        if (rest < 600) { pending = data.slice(esc); break; }
        at = esc + 1; continue;
      }
      if (data.startsWith(OSC_PREFIX, esc)) {
        const start = esc + OSC_PREFIX.length;
        const end = terminator(data, start, MAX_BODY + 1);
        if (!end) {
          if (data.length - start <= MAX_BODY) { pending = data.slice(esc); break; }
          at = start; continue;
        }
        const msg = end.aborted ? null : parseBody(data.slice(start, end.index));
        if (msg) out.push(msg);
        at = end.next;
        continue;
      }
      // 조각 끝에 걸린 앞부분(ESC ] 75…)은 다음 조각과 이어 봅니다.
      const tail = data.slice(esc);
      if (rest < OSC_PREFIX.length && [OSC_PREFIX, PROMPT_START, FULL_RESET].some((m) => m.startsWith(tail))) { pending = tail; break; }
      at = esc + 1;
    }
    return out;
  };
}

function terminator(data, from, limit) {
  const end = Math.min(data.length, from + limit);
  for (let i = from; i < end; i++) {
    const c = data.charCodeAt(i);
    if (c === 0x07) return { index: i, next: i + 1 };
    if (c === 0x18 || c === 0x1a) return { index: i, next: i + 1, aborted: true };
    if (c === 0x1b) {
      if (i + 1 >= data.length) return null; // ESC 다음 글자를 아직 못 받음
      return data.charCodeAt(i + 1) === 0x5c ? { index: i, next: i + 2 } : { index: i, next: i, aborted: true };
    }
  }
  return null;
}

/**
 * 신호를 받아 이 터미널의 상태를 정합니다(맨 위 프로그램의 것만, 보조 에이전트 id 'a/b' 는 뺌).
 * → 바뀌었으면 새 상태({ state, kind?, msg?, title?, app?, at }) 또는 null(지움), 바뀌지 않았으면 undefined
 */
export function nextStatus(current, event, now = Date.now()) {
  if (event.type === 'prompt-start' || event.type === 'full-reset') return current ? null : undefined;
  if (event.type !== 'report') return undefined;
  const r = event.report;
  if (r.id && r.id.includes('/')) return undefined;
  if (r.state === 'clear' || r.state === 'idle') return current ? null : undefined;
  const next = { state: r.state, ...(r.kind ? { kind: r.kind } : {}), ...(r.msg ? { msg: r.msg } : {}), ...(r.title ? { title: r.title } : {}), ...(r.app ? { app: r.app } : {}), at: now };
  if (current && current.state === next.state && current.kind === next.kind && current.msg === next.msg && current.title === next.title) return undefined;
  return next;
}

/** 상태 → 화면·알림에 쓰는 네 가지(일하는 중 · 내 차례 · 끝남 · 실패) */
export const statusPhase = (s) => (!s ? '' : s.state === 'working' ? 'working' : s.state === 'blocked' ? 'waiting' : s.state === 'done' ? 'done' : s.state === 'error' ? 'failed' : '');

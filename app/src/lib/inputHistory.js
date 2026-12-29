// 내 AI 입력 기록(#1): ↑·↓ 로 그 대화의 지난 내 요청을 불러오고, ⌃R 로 찾습니다(Claude Code·Codex 의 입력 기록처럼).
// 자료는 화면이 이미 가진 기록 줄(채널: 이 Mac 의 내 AI 기록, 홈: 그 세션의 지난 대화와 이번 실행의 줄)의 내 말입니다. 서버로 보내지 않습니다.
// 시험: test/inputHistory.test.mjs

/** 기록 줄 → 지난 내 요청 글(오래된 것부터, 바로 앞과 같은 글은 한 번). */
export function myPrompts(entries, limit = 500) {
  const out = [];
  for (const e of entries || []) {
    if (e?.type !== 'me' || e.compact) continue; // 대화 요약본(compact)은 내가 쓴 요청이 아님
    const t = String(e.text || '').trim();
    if (!t || out[out.length - 1] === t) continue;
    out.push(t);
  }
  return out.slice(-limit);
}

/** 커서가 첫 줄에 있는지(↑ 로 기록을 부를 수 있는지). 비어 있으면 참. */
export function onFirstLine(value, caret) {
  return !String(value || '').slice(0, Math.max(0, caret ?? 0)).includes('\n');
}
/** 커서가 마지막 줄에 있는지(↓ 로 새 쪽 기록으로 갈 수 있는지). */
export function onLastLine(value, caret) {
  const v = String(value || '');
  return !v.slice(Math.min(v.length, caret ?? v.length)).includes('\n');
}

// 화면 줄을 잴 때 입력칸에서 옮겨 올 모양(글꼴·간격·안쪽 여백). 줄이 넘치는 자리가 입력칸과 같아야 합니다.
const MIRROR = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariant', 'fontStretch', 'fontFeatureSettings', 'fontKerning',
  'letterSpacing', 'wordSpacing', 'lineHeight', 'textTransform', 'textIndent', 'tabSize', 'direction',
  'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'];

/** 입력칸(textarea) 글자 자리 pos 가 놓인 화면 줄의 위쪽(px). 줄 바꿈 없이 칸 너비를 넘겨 접힌 줄도 따로 셉니다(입력칸과 같은 모양의 숨은 칸에 글을 놓고 잼). */
export function caretTop(el, pos) {
  const doc = el.ownerDocument;
  const cs = doc.defaultView.getComputedStyle(el);
  const box = doc.createElement('div');
  for (const p of MIRROR) box.style[p] = cs[p];
  Object.assign(box.style, { position: 'absolute', visibility: 'hidden', left: '-9999px', top: '0', boxSizing: 'border-box', border: '0',
    width: `${el.clientWidth}px`, whiteSpace: 'pre-wrap', overflowWrap: 'break-word', wordBreak: cs.wordBreak });
  const value = el.value;
  box.textContent = value.slice(0, pos);
  const mark = doc.createElement('span');
  mark.textContent = value.slice(pos) || '\u200b'; // 뒤 글까지 넣어야 낱말이 넘어가는 자리가 같고, 끝자리는 폭 없는 글자로 잽니다
  box.appendChild(mark);
  doc.body.appendChild(box);
  const top = mark.offsetTop;
  box.remove();
  return top;
}

/**
 * ↑·↓ 가 입력 기록을 부를 방향: 꾸밈 키(⇧⌥⌘⌃)·한글 조합 중·열린 목록(@·/·찾기)이면 null(입력칸의 원래 커서 이동).
 * e: { key, shiftKey, altKey, metaKey, ctrlKey, isComposing, keyCode }
 */
export function historyDir(e, { menuOpen = false } = {}) {
  if (!e || menuOpen || e.isComposing || e.keyCode === 229 || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return null;
  return e.key === 'ArrowUp' ? 'older' : e.key === 'ArrowDown' ? 'newer' : null;
}

/**
 * 커서가 기록을 부를 끝 줄에 있는지: older 는 맨 위 화면 줄, newer 는 맨 아래 화면 줄. 글을 고른 중이면 false.
 * 줄 바꿈("\n")이 없어도 칸 너비를 넘겨 접힌 줄이 있으면 그 줄 안에서는 커서만 옮깁니다(measure: caretTop, 시험에서는 바꿔 넣음).
 */
export function caretAtEdge(el, dir, measure = caretTop) {
  const { value, selectionStart: start, selectionEnd: end } = el;
  if (start !== end) return false;
  if (dir === 'older' ? !onFirstLine(value, start) : !onLastLine(value, start)) return false;
  if (!value) return true;
  const top = measure(el, start);
  return dir === 'older' ? top <= measure(el, 0) : top >= measure(el, value.length);
}

/**
 * ↑(older)·↓(newer) 한 번. nav: { at: 부른 기록의 자리(-1 이면 부르지 않음), draft: 부르기 전에 쓰던 글 }
 * → { nav, text } (움직일 수 없으면 null: 가장 오래된 것에서 ↑, 부르지 않은 채 ↓)
 * 가장 새 것에서 ↓ 하면 쓰던 글로 돌아갑니다.
 */
export function historyMove(nav, dir, prompts, current = '') {
  const list = prompts || [];
  const at = nav?.at ?? -1;
  if (dir === 'older') {
    if (!list.length) return null;
    if (at < 0) return { nav: { at: list.length - 1, draft: current }, text: list[list.length - 1] };
    if (at === 0) return null;
    return { nav: { at: at - 1, draft: nav.draft }, text: list[at - 1] };
  }
  if (at < 0) return null;
  if (at >= list.length - 1) return { nav: { at: -1, draft: '' }, text: nav.draft || '' };
  return { nav: { at: at + 1, draft: nav.draft }, text: list[at + 1] };
}

const fold = (s) => String(s || '').toLowerCase().normalize('NFKC');

/** ⌃R 검색: 찾을 말이 든 지난 요청(새 것부터, 같은 글은 한 번). 찾을 말이 비면 최근 것부터. */
export function searchPrompts(prompts, query, limit = 30) {
  const q = fold(query).trim();
  const seen = new Set();
  const out = [];
  for (let i = (prompts || []).length - 1; i >= 0 && out.length < limit; i -= 1) {
    const t = prompts[i];
    if (seen.has(t) || (q && !fold(t).includes(q))) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

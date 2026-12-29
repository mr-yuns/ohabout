// 대화 안 찾기(#5a, ⌘F): 내 AI 창·홈 대화의 지금 보이는 기록에서 찾을 말을 찾습니다(Codex 앱의 ⌘F, 브라우저의 페이지 찾기처럼).
// 접힌 칸(생각·도구·고친 파일)도 찾고, 찾는 말이 든 칸은 찾는 동안 펼쳐 보입니다(partMatches). 강조와 이동은 화면이 글자 노드에서 합니다(findRanges).
// 순수 함수는 test/chatFind.test.mjs 가 봅니다.
import { t } from '../../core/i18n/index.mjs';
import { stepLabel, stepTarget } from '../../electron/ai/toolSteps.mjs';
import { shownOutput } from '../../electron/ai/denyText.mjs';
import { joinAsks } from './askRows.js';
import { askedText } from './aiParts.js';

const fold = (s) => String(s ?? '').toLowerCase();

/** 글 안에서 찾을 말이 나오는 자리들(대소문자 무시, 겹치지 않게). → [시작 위치] */
export function textMatches(text, query) {
  const q = fold(query);
  if (!q) return [];
  const t = fold(text);
  const out = [];
  for (let i = t.indexOf(q); i >= 0; i = t.indexOf(q, i + q.length)) out.push(i);
  return out;
}

/** 조각 하나(생각·도구·고친 파일·할 일·글·알림)가 찾을 말을 품는지. 묶음 칸(group)은 안의 도구 중 하나라도. */
export function partMatches(p, query) {
  if (!p || !String(query || '').trim()) return false;
  const has = (v) => textMatches(v, query).length > 0;
  if ((p.asked || []).some((a) => has(askedText(a)))) return true; // 펼치면 보이는 승인 글
  if (p.kind === 'group') return (p.items || []).some((x) => partMatches(x, query));
  if (p.kind === 'thinking' || p.kind === 'text' || p.kind === 'notice' || p.kind === 'activity') return has(p.text);
  if (p.kind === 'tool') return has(stepLabel(p)) || has(stepTarget(p)) || has(p.input) || has(shownOutput(p)) || has(p.note);
  if (p.kind === 'diff') return has(p.file) || has(p.diff);
  if (p.kind === 'todo') return (p.items || []).some((x) => has(x.text));
  return false;
}

/** 기록 줄들에서 찾을 말이 든 줄 수(접힌 칸 포함). 화면의 개수는 실제로 강조한 자리 수를 씁니다. */
export function entryMatches(entries, query) {
  if (!String(query || '').trim()) return 0;
  let n = 0;
  for (const e of entries || []) {
    const parts = Array.isArray(e?.parts) ? joinAsks(e.parts) : [];
    if (textMatches(e?.shownText ?? e?.text, query).length || textMatches(e?.command, query).length || textMatches(e?.output, query).length || parts.some((p) => partMatches(p, query))) n += 1;
  }
  return n;
}

/** 다음·이전 자리(끝에서 처음으로 돌아감). n 이 0 이면 -1 */
export function stepIndex(cur, n, dir = 1) {
  if (!n) return -1;
  if (cur < 0) return dir > 0 ? 0 : n - 1;
  return (cur + dir + n) % n;
}

/**
 * root 안의 글자 노드에서 찾을 말의 범위들(Range)을 만듭니다(화면용). 내 말풍선처럼 이름 때문에 나뉜 글(.said-text)은 이어서 찾아요. skip(el): 건너뛸 요소(찾기 줄 등).
 * doc 은 시험에서 바꿔 끼울 자리입니다.
 */
export function findRanges(root, query, { skip = () => false, doc = typeof document !== 'undefined' ? document : null, limit = 2000 } = {}) {
  if (!root || !doc || !String(query || '').trim()) return [];
  const out = [];
  const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */, {
    acceptNode: (node) => {
      for (let el = node.parentElement; el && el !== root; el = el.parentElement) if (skip(el)) return 2; // FILTER_REJECT
      return 1; // FILTER_ACCEPT
    },
  });
  const len = String(query).length;
  let run = []; // 이어서 찾을 글자 노드들
  let whole = null; // 그 노드들이 든 한 덩어리
  const flush = () => {
    const spot = (at, end) => { let i = 0; while (i < run.length - 1 && (end ? at > run[i].nodeValue.length : at >= run[i].nodeValue.length)) at -= run[i++].nodeValue.length; return [run[i], at]; };
    for (const at of run.length ? textMatches(run.map((n) => n.nodeValue).join(''), query) : []) {
      if (out.length >= limit) break;
      const r = doc.createRange();
      r.setStart(...spot(at, false));
      r.setEnd(...spot(at + len, true));
      out.push(r);
    }
    run = [];
  };
  for (let node = walker.nextNode(); node && out.length < limit; node = walker.nextNode()) {
    const box = node.parentElement?.closest?.('.said-text') || null;
    if (!box || box !== whole) flush();
    whole = box;
    run.push(node);
  }
  flush();
  return out;
}

/** 찾기 줄의 개수 글: "3/12", 없으면 "0개" */
export const findCount = (cur, n) => (n ? `${cur + 1}/${n}` : t('chat.find.none'));

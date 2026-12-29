// 다시 검토의 순수 모델: 지문, 고른 글 출처, 인용 검사, 변경 합치기. 파일·네트워크·Electron 을 쓰지 않습니다.
// 고른 글은 앱이 서버에서 다시 받아 온 원문(originals)만 믿고, 화면 사본은 믿지 않습니다.
import { createHash } from 'node:crypto';
import { QUOTE_KINDS, quoteCheck, quoteOf } from '../core/quotes.mjs';

export const REVIEW_LINKS_MAX = 5;
export const SECTION_KEYS = ['requirements', 'decided', 'current', 'gaps', 'external', 'unread'];
// SECTION_KEYS 와 1:1 인 브리프 구역 표지(flow.mjs BRIEF_SECTIONS 와 같은 순서)
// flow.mjs:31 BRIEF_SECTIONS 와 같은 순서여야 합니다(test/flowReview.test.mjs 가 원본 글에서 읽어 견줌).
export const SECTION_LABELS = ['요구사항', '정한 것', '현재 상태', '빈칸', '외부 대기', '못 읽은 것']; // hangul-ok: AI 답 형식의 표지
// 질문·제안으로 끝나는 말: ?, 전각 ？, 까요, 나요 뒤에 공백·이모지·ㅎㅎ/ㅋㅋ·닫는 괄호가 붙어도 인정
const TENTATIVE = /(?:[?？]|까요|나요)[\s\p{Extended_Pictographic}\uFE0F\u200D)\]）」ㅎㅋ~!.]*$/u; // hangul-ok: 질문·제안으로 끝나는 말
const M_QUOTE_MIN = 6; // quoteGrounds 의 말줄임 조각 최소 글자 수(flow.mjs inOrder)와 같게 맞춤
const certaintyOf = (v) => (v === 'firm' ? 'firm' : 'guess');

const list = (v) => (v instanceof Map ? [...v.values()] : Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v) : []);
const usable = (m) => !!m && !m.deleted && !m.locked && typeof m.body === 'string' && Number.isSafeInteger(m.id);
const byId = (v) => (v instanceof Map ? v : new Map(list(v).filter((m) => m && Number.isSafeInteger(m.id)).map((m) => [m.id, m])));
const rev = (m) => (Number.isSafeInteger(m.bodyRev) ? m.bodyRev : 0);

/** 서버 원문에서 고른 글의 {id, rev}. 지운 글·잠긴 글·없는 글은 뺍니다. 번호순. */
export function pickKeys(originals, { kinds = QUOTE_KINDS } = {}) {
  return list(originals).filter((m) => usable(m) && kinds.includes(m.kind)).map((m) => ({ id: m.id, rev: rev(m) })).sort((a, b) => a.id - b.id);
}

/** 같은 입력이면 같은 지문. 고른 글 순서는 상관없습니다. */
export function reviewFingerprint({ mark, basisId, picks, links, files, decisionId = null }) {
  const m = mark || {};
  const canon = {
    mark: { hash: m.hash ?? null, key: m.key ?? null, source: m.source ?? null, revision: m.revision ?? null },
    basisId: basisId ?? null,
    picks: (picks || []).map((p) => ({ id: p.id, rev: p.rev ?? p.bodyRev ?? 0 })).sort((a, b) => a.id - b.id || a.rev - b.rev),
    links: [...new Set(links || [])].sort(),
    files: [...new Set(files || [])].map(String).sort(),
    decisionId: decisionId ?? null,
  };
  return createHash('sha256').update(JSON.stringify(canon)).digest('hex');
}

/** 고른 글이 모두 이 기준 사슬의 앞선 검토에 이미 들어 있는지. chain: 기준이 현재 브리프로 이어지는 검토 항목들. */
export function alreadyIn(picks, chain, { decisionId = null, links = [], files = [] } = {}) {
  if (!picks?.length || decisionId != null || links?.length || files?.length) return false;
  const seen = new Set();
  for (const e of chain || []) for (const p of e?.picks || []) seen.add(`${p.id}:${p.rev ?? p.bodyRev ?? 0}`);
  return picks.every((p) => seen.has(`${p.id}:${p.rev ?? p.bodyRev ?? 0}`));
}

/** 고른 글을 원문 기준 출처 M1.. 로 만듭니다. 본문은 원문에서, state 는 quoteCheck 결과. 지운·잠긴·없는 글과 허용 밖 종류는 뺍니다. */
export function chatSources(picks, originals, { kinds = QUOTE_KINDS } = {}) {
  const orig = byId(originals);
  const out = [];
  const seen = new Set();
  for (const q of picks || []) {
    if (seen.has(q?.id)) continue;
    seen.add(q?.id);
    const o = orig.get(q?.id);
    if (!usable(o) || !kinds.includes(o.kind)) continue;
    const real = quoteOf(o);
    out.push({ ref: `M${out.length + 1}`, id: o.id, rev: rev(o), author: real.author, at: real.at, text: real.text, state: quoteCheck(q, o).state, tentative: o.kind === 'question' || o.kind === 'ai_draft' || TENTATIVE.test(real.text.trim()) });
  }
  return out;
}

/** 글 속 새 링크: http(s) 만, 채널 링크 제외, 중복 제거, 최대 REVIEW_LINKS_MAX. */
export function newLinks(texts, roomLinks) {
  const known = new Set((roomLinks || []).map((l) => String(l?.url ?? l)));
  const out = [];
  for (const text of texts || []) {
    for (const m of String(text ?? '').match(/https?:\/\/[^\s<>"'`)\]}]+/gi) || []) {
      const url = m.replace(/(?<![.,;:!?])[.,;:!?]+$/, '');
      try { if (!/^https?:$/.test(new URL(url).protocol)) continue; } catch { continue; }
      if (known.has(url) || out.includes(url)) continue;
      out.push(url);
      if (out.length >= REVIEW_LINKS_MAX) return out;
    }
  }
  return out;
}

/**
 * AI 가 적은 변경의 인용을 검사합니다. M# 은 원문과 같은(state ok) 고른 글에 실제로 들어 있을 때만, 그 밖의 출처(S# 등)는
 * 주입한 quoteGrounds 가 찾을 때만 남깁니다(없으면 모두 버림). 읽지 못한 링크를 믿어 주는 대체(reportedLink)는 없습니다.
 * 인용이 남지 않았거나 질문·제안 글만 근거인 변경은 certainty 'guess'.
 */
export function checkReviewQuotes(changes, { chat = [], room, sourceTexts = [], quoteGrounds } = {}) {
  const refs = new Map(chat.map((c) => [c.ref, c]));
  return (changes || []).map((change) => {
    const { reportedLink, ...rest } = change;
    const quotes = [];
    let firm = false;
    for (const q of change.quotes || []) {
      if (!q || typeof q.text !== 'string' || !q.text.trim()) continue;
      if (/^M\d+$/.test(q.src)) {
        const c = refs.get(q.src);
        if (!c || c.state !== 'ok' || !c.text.includes(q.text) || q.text.trim().length < M_QUOTE_MIN) continue;
        quotes.push({ src: q.src, text: q.text });
        if (!c.tentative) firm = true;
      } else {
        if (typeof quoteGrounds !== 'function' || !quoteGrounds(q.text, room, sourceTexts)) continue;
        quotes.push({ src: q.src, text: q.text });
        firm = true;
      }
    }
    return { ...rest, quotes, certainty: firm ? certaintyOf(rest.certainty) : 'guess' };
  });
}

function sectionLines(text) {
  const by = new Map();
  let cur = null;
  for (const raw of String(text ?? '').split('\n')) {
    const h = raw.trim().match(/^\[(.+)\]$/);
    if (h && SECTION_LABELS.includes(h[1])) { cur = SECTION_KEYS[SECTION_LABELS.indexOf(h[1])]; by.set(cur, []); continue; }
    const line = raw.trim();
    if (cur && line && line !== '없음') by.get(cur).push(line); // hangul-ok: 빈 구역 표지
  }
  return by;
}

/** 두 브리프 글의 구역별 줄을 비교합니다. 고친 줄은 change, 새 줄은 add, 없어진 줄은 remove. */
export function diffSections(prevText, nextText) {
  const a = sectionLines(prevText);
  const b = sectionLines(nextText);
  const out = [];
  for (const section of SECTION_KEYS) {
    const pa = a.get(section) || [];
    const pb = b.get(section) || [];
    const gone = pa.filter((l) => !pb.includes(l));
    const added = pb.filter((l) => !pa.includes(l));
    const n = Math.max(gone.length, added.length);
    for (let i = 0; i < n; i++) {
      const before = gone[i] ?? '';
      const after = added[i] ?? '';
      out.push({ section, op: before && after ? 'change' : after ? 'add' : 'remove', before, after });
    }
  }
  return out;
}

/** 앱이 글에서 직접 찾은 차이(app)를 기준으로 합칩니다. app 에 같은 구역·종류가 없는 AI 변경은 버리고, AI 가 놓친 차이는 인용 없는 guess 로 더합니다. */
export function mergeChanges(ai, app) {
  const left = [...(app || [])];
  const out = [];
  for (const c of ai || []) {
    const i = left.findIndex((x) => x.section === c.section && x.op === c.op && matches(c, x));
    if (i < 0) continue;
    const [hit] = left.splice(i, 1);
    out.push({ ...c, before: hit.before, after: hit.after, certainty: certaintyOf(c.certainty) });
  }
  for (const x of left) out.push({ section: x.section, op: x.op, before: x.before, after: x.after, quotes: [], certainty: 'guess' });
  return out;
}

// AI 변경의 글이 앱이 찾은 차이 줄과 이어지는지(글이 없으면 구역·종류만 봄)
const squash = (v) => String(v ?? '').replace(/^[-*•]\s*/, '').replace(/\s+/g, ' ').trim();
function matches(c, x) {
  const t = squash(c.text);
  if (!t) return true;
  return [x.after, x.before].some((l) => { const n = squash(l); return n && (n.includes(t) || t.includes(n)); });
}

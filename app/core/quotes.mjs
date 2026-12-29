// 고른 글(인용): 방의 대화에서 고른 글 몇 개를 내 AI 에게 묻거나 사람에게 질문할 때 함께 넘기는 모양입니다.
// 화면·메인 프로세스·내용 잠그기 계층이 함께 쓰는 순수 모듈입니다(파일·네트워크·node 모듈을 쓰지 않음).
// 이 파일의 사본이 server/test/support/ 에 있습니다(content.mjs 가 씀). 고치면 사본도 같게 맞춥니다.
//
// 고른 글 하나: { id, authorId, author, ai, at, kind, text }
//   id       원래 글의 번호(원래 글로 가는 데 씀)
//   authorId 글쓴이 번호, author 글쓴이 이름(한 줄), ai 글쓴이의 AI 가 쓴 글인지
//   svcName  서비스 봇 글이면 봇 이름(meta.svcBot.name, ai 일 때만. 없으면 칸이 없음)
//   at       원래 글을 쓴 시각(ISO), kind 글 종류(chat·question·ai_draft·ai_note)
//   text     본문(AI 답이면 맨 앞에 「제목」 한 줄)
// 사람에게 하는 질문에서는 질문 글의 잠긴 덩어리 안(quotes)에 들어갑니다. 서버는 내용을 모릅니다(docs/e2ee-design.md).

import { koT, t as tNow } from './i18n/index.mjs';

export const QUOTE_MAX = 50; // 한 번에 고를 수 있는 글 수
export const QUOTE_CHARS = 12000; // 고른 글 본문의 글자 수 합 상한(사람에게 보내는 질문: 본문과 함께 잠가 서버의 글 크기 상한 안에 들어야 함)
export const ASK_QUOTE_CHARS = 60000; // 내 작업 공간에 붙이는 글의 글자 수 합 상한(서버에 올리지 않고 이 Mac 의 요청문에만 들어감)
export const QUOTE_KINDS = ['chat', 'question', 'ai_draft', 'ai_note'];
const NAME_MAX = 80;

const oneLine = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const isId = (v) => Number.isSafeInteger(v) && v > 0;
const isTime = (v) => typeof v === 'string' && v.length <= 40 && Number.isFinite(Date.parse(v));

/** 화면이 가진 방의 글 하나를 고른 글 모양으로 바꿉니다(글 종류·본문은 고를 수 있는 글인지 먼저 확인한 뒤에 부름). */
export function quoteOf(m) {
  const title = m?.kind === 'ai_draft' ? oneLine(m.meta?.title, 80) : '';
  const body = String(m?.body ?? '').trim();
  const svcName = m?.authorIsAi ? oneLine(m.meta?.svcBot?.name, NAME_MAX) : '';
  return { id: m.id, authorId: m.authorId, author: oneLine(m.authorName, NAME_MAX), ai: !!m.authorIsAi, ...(svcName ? { svcName } : {}), at: String(m.createdAt || ''), kind: m.kind, text: title ? `「${title}」\n${body}` : body };
}

/** 고른 글 목록이 받아들일 수 있는 모양인지 봅니다. 문제가 있으면 { key, params }(core.quotes.*), 없으면 null. chars: 글자 수 합 상한. */
export function quoteIssue(list, chars = QUOTE_CHARS) {
  const shape = { key: 'core.quotes.shape' };
  if (!Array.isArray(list)) return shape;
  if (list.length > QUOTE_MAX) return { key: 'core.quotes.tooMany', params: { max: QUOTE_MAX } };
  const seen = new Set();
  let size = 0;
  for (const q of list) {
    if (!q || typeof q !== 'object' || !isId(q.id) || !isId(q.authorId) || typeof q.text !== 'string' || !q.text.trim() || !QUOTE_KINDS.includes(q.kind) || !isTime(q.at)) return shape;
    if (seen.has(q.id)) return { key: 'core.quotes.duplicate' };
    seen.add(q.id);
    size += q.text.length;
  }
  if (size > chars) return { key: 'core.quotes.tooLong', params: { max: chars } };
  return null;
}

/** 사람에게 보여 줄 까닭(t 로 그림, 기본은 한국어), 문제가 없으면 빈 글자. */
export function quoteProblem(list, t = koT, chars = QUOTE_CHARS) {
  const issue = quoteIssue(list, chars);
  return issue ? t(issue.key, issue.params) : '';
}

/**
 * 고른 글을 알려진 칸만 남겨 다시 만듭니다(받은 쪽에서 쓰는 값). 모양이 맞지 않는 줄은 빼고, 수·글자 수 상한을 넘는 뒤쪽은 버립니다.
 * 글 번호 순으로 정렬합니다(대화에 나온 차례).
 */
export function cleanQuotes(list, chars = QUOTE_CHARS) {
  if (!Array.isArray(list)) return [];
  const out = [];
  const seen = new Set();
  let size = 0;
  for (const q of list.slice(0, QUOTE_MAX * 2)) {
    if (!q || typeof q !== 'object' || !isId(q.id) || !isId(q.authorId) || typeof q.text !== 'string' || !QUOTE_KINDS.includes(q.kind) || seen.has(q.id)) continue;
    const text = q.text.trim();
    if (!text || size + text.length > chars || out.length >= QUOTE_MAX) continue;
    seen.add(q.id);
    size += text.length;
    const svcName = q.ai === true ? oneLine(q.svcName, NAME_MAX) : '';
    out.push({ id: q.id, authorId: q.authorId, author: oneLine(q.author, NAME_MAX) || '구성원', ai: q.ai === true, ...(svcName ? { svcName } : {}), at: isTime(q.at) ? q.at : '', kind: q.kind, text }); // hangul-ok: 이름이 빈 인용에 채우는 저장 값(질문에 실려 나감, 화면은 core.quotes 가 아니라 desktop.quote.member 로 그림)
  }
  return out.sort((a, b) => a.id - b.id);
}

/**
 * 옛 앱(0.5.44 까지)을 위한 꼬리: 인용이 붙은 질문의 본문 끝에 붙여 잠급니다. 옛 앱은 잠긴 덩어리의 text 만 읽으므로
 * 고른 글이 있다는 것을 이 꼬리로 알고, 새 앱은 풀 때 quotes 가 있으면 이 꼬리를 떼어 보여 줍니다.
 */
export const quoteTail = (n) => `\n\n(고른 글 ${n}개는 새 앱에서 보여요)`; // hangul-ok: 질문 글 끝에 붙어 나가는 글(wire)
/**
 * 본문의 꼬리를 뗍니다(꼬리가 정확히 같을 때만). 옛 앱이 꼬리 뒤에 글을 더해 고쳤을 수 있어, 끝이 아니어도 마지막으로 나온 꼬리 하나를 뗍니다.
 */
export function withoutTail(text, n) {
  const t = String(text ?? '');
  if (!(n > 0)) return t;
  const tail = quoteTail(n);
  const i = t.lastIndexOf(tail);
  return i < 0 ? t : t.slice(0, i) + t.slice(i + tail.length);
}

/**
 * 고른 글이 이 Mac 의 원래 글과 같은지 봅니다. 고른 글의 글쓴이·시각·본문은 질문한 사람이 적어 보낸 값이라 그대로 믿지 않습니다.
 * orig: 이 Mac 에서 찾은 원래 글(화면이 가진 글, 또는 내용 계층이 푼 글). 없거나 지웠거나 풀지 못했으면 확인할 수 없습니다.
 * 돌려주는 값: { state: 'ok'(번호·글쓴이 번호·작성 시각·AI 여부·종류·본문이 같음) | 'diff'(다름) | 'unknown'(확인할 수 없음), author?, ai?, at? }
 *   diff 일 때 author·ai·at는 원문의 메타데이터입니다. 표시 이름은 바뀔 수 있으므로 동일성 판정에는 작성자 번호를 씁니다.
 */
export function quoteCheck(q, orig) {
  if (!q || !orig || orig.deleted || orig.locked || typeof orig.body !== 'string' || !Number.isSafeInteger(orig.authorId)) return { state: 'unknown' };
  const real = quoteOf(orig);
  const same = q.id === real.id && q.authorId === real.authorId && !!q.ai === real.ai && (q.svcName || '') === (real.svcName || '') && q.kind === real.kind && isTime(q.at) && Date.parse(q.at) === Date.parse(real.at) && q.text === real.text;
  if (same) return { state: 'ok' };
  return { state: 'diff', author: real.author || '구성원', ai: real.ai, ...(real.svcName ? { svcName: real.svcName } : {}), ...(real.at ? { at: real.at } : {}) }; // hangul-ok: 이름이 빈 인용에 채우는 저장 값(질문에 실려 나감, 화면은 core.quotes 가 아니라 desktop.quote.member 로 그림)
}

/** 시각을 이 Mac 의 시간대로 "2026-11-16 14:03" 처럼 적습니다(읽지 못하면 빈 글자). */
export function stampOf(iso) {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * 글쓴이 표시: "가온 님", "가온님의 봇", 서비스 봇 글이면 봇 이름("CI 지킴이"). 글은 지금 언어로 만들어요.
 * people: 그 방의 구성원 줄(배열이나 번호로 찾는 Map). 주면 사람의 봇도 대화와 같은 별칭으로 보여요
 * 질문·AI 요청처럼 이 기기 밖으로 나가는 글은 한국어로 고정해 부르세요: quoteWho(q, createI18n('ko').t)
 */
export const quoteWho = (q, t = tNow, people = null) => (q.ai && (q.svcName || aliasIn(people, q.authorId))) || t(q.ai ? 'desktop.quote.bot' : 'desktop.quote.person', { name: q.author || t('desktop.quote.member') });
const aliasIn = (people, id) => oneLine((people instanceof Map ? people.get(id) : people?.find((x) => x.userId === id))?.botAlias, NAME_MAX);

/** 복사용 글: 글마다 "글쓴이 · 시각" 줄 다음에 본문. */
export function quotesText(quotes, people = null) {
  return (quotes || []).map((q) => `${quoteWho(q, tNow, people)} · ${stampOf(q.at)}\n${q.text}`).join('\n\n');
}

// 직접 답을 대기열에 넣을 때와 판정 요청을 암호화할 때 같은 원문 미리보기를 씁니다.
export function questionBasisPreview(value) {
  if (typeof value !== 'string') return '';
  const chars = [...value];
  return chars.length > 500 ? chars.slice(0, 499).join('') + '…' : value;
}

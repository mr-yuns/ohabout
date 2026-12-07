// 봇 호출 한 번의 차례 고리(docs/features.md "봇"). 모든 플랫폼(CHAT_PLATFORM_IDS)이 같은 고리를 돌아요.
//   1. 처음 창(방 기억 + 최근 대화, 특정 과거를 짚으면 검색 결과까지)을 넣어 실행해요.
//   2. 답이 <ohabout-more/> 면 그 앞 40개를 더 넣어 다시 실행해요. 최대 3번이고, 4번째 요청은 무시해요(횟수는 코드가 셈, 프롬프트만 믿지 않음).
//   3. <ohabout-search q=… from=… to=…/> 면 방 검색 결과를 넣어 다시 실행해요. 최대 2번이에요.
//   4. 남은 횟수가 없는데도 블록만 내면 한 번 더 "지금 아는 것으로 답하세요"를 붙여 실행해요(그래도 빈 답이면 실패).
//   4b. <ohabout-read-files paths=… why=…/> 면 ohabout 이 읽은 파일(주인이 부른 호출은 참고 폴더 안 바로, 남이 부른 호출은 주인 승인 카드를 거친 것)을 넣어 다시 실행해요.
//       최대 2번(READ_ROUNDS_MAX)이고, 읽기를 거절당했으면 그 사실을 답 끝에 붙여요(notes).
//   5. 답에 섞인 블록은 빼고 올려요. <ohabout-remember src=…>…</ohabout-remember> 는 주인 모드에서만, 근거가 이번 호출에 넣은 방 글일 때만 받아요.
//   6. <ohabout-handoff title=…>요약</ohabout-handoff>(3b, 3.3): 업무라 작업 공간으로 넘길지 묻는 제안이에요. 주인·안전 모드 모두 제안만 하고(결정은 주인 카드),
//      넣은 글·요청에 든 넘기기 블록을 옮겨 쓴 것은 버려요(남의 글이 카드를 꾸미지 못하게). 제목·요약은 카드 모양(content.mjs cleanHandoff*)으로 줄여요.
// 세션: 봇은 플랫폼 세션에 기억을 쌓지 않아요. 같은 세션을 이어 쓸 수 있는 실행부(continues)면 다음 차례에 더한 자료만 보내고,
//       이어 쓸 수 없으면(지금의 일회용 실행) 처음부터 키운 프롬프트를 새로 보내요. 어느 쪽이든 봇이 보는 자료와 블록 처리는 같아요.
// 순수 모듈입니다(실행·맥락은 넘겨받음). 시험: test/botTurn.test.mjs
import { fence } from './prompts.mjs';
import { MORE_MAX, SEARCH_MAX, blockRange } from './botContext.mjs';
import { cleanMemoryText, MEMORY_SRC_MAX } from '../core/botMemoryMerge.mjs';
import { READ_ROUNDS_MAX, splitPaths } from './botFiles.mjs';
import { cleanHandoffSummary, cleanHandoffTitle } from '../core/content.mjs';
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';

export const ROUNDS_MAX = 1 + MORE_MAX + SEARCH_MAX + READ_ROUNDS_MAX + 1; // 처음 + 더 읽기 + 검색 + 파일 읽기 + 마지막 답 재촉

const attr = (tag, name) => {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s/>]+))`, 'i').exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : '';
};

/**
 * 봇의 답에서 블록을 찾아 빼요. 모르는 ohabout- 블록(2b 단계의 read-files·handoff 등)도 글에서는 빼요.
 * @returns {{ more: boolean, searches: Array<{q:string, from:string, to:string}>, reads: Array<{paths:string[], why:string}>, remembers: Array<{src:number[], text:string}>, handoffs: Array<{title:string, summary:string}>, text: string }}
 */
// 코드(``` 또는 ~~~ 로 감싼 덩어리, `한 줄 코드`) 안의 ohabout- 표지는 블록이 아니라 글이에요(예: 블록 쓰는 법을 설명하는 답).
// 찾기 전에 코드를 자리표로 바꿔 두고, 블록을 뺀 뒤 되돌려요.
const CODE_RE = /(^|\n)([ \t]*)(```|~~~)[^\n]*\n[\s\S]*?(?:\n[ \t]*\3[^\n]*(?=\n|$)|$)|`[^`\n]+`/g;
function maskCode(text) {
  const kept = [];
  const masked = text.replace(CODE_RE, (m) => { kept.push(m); return `\u0000${kept.length - 1}\u0000`; });
  return { masked, restore: (t) => t.replace(/\u0000(\d+)\u0000/g, (_, i) => kept[Number(i)] ?? '') };
}
const REMEMBER_RE = /[ \t]*<\s*ohabout-remember\b([^>]*)>([\s\S]*?)<\s*\/\s*ohabout-remember\s*>/gi;
// 넘기기 블록: 여는 표지·요약·닫는 표지, 또는 요약 없는 닫힌 표지(<ohabout-handoff title="…"/>)
const HANDOFF_RE = /[ \t]*<\s*ohabout-handoff\b([^>]*?)(?:\/\s*>|>([\s\S]*?)<\s*\/\s*ohabout-handoff\s*>)/gi;
const sameText = (t) => cleanMemoryText(t).toLowerCase().replace(/\s+/g, ' ');

/** 글에 든 넘기기 블록의 제목·요약(코드 안 포함, 비교용으로 줄인 글). 남의 글에서 옮겨 온 넘기기 블록을 알아보는 데 써요. */
export function handoffTextsIn(raw) {
  const out = [];
  for (const m of String(raw ?? '').matchAll(HANDOFF_RE)) {
    for (const t of [attr(`<x ${m[1]}>`, 'title'), m[2] || '']) { const x = sameText(t); if (x) out.push(x); }
  }
  return out;
}

/** 글에 든 기억 블록의 글(코드 안 포함). 남의 글에서 옮겨 온 기억 블록을 알아보는 데 써요. */
export function rememberTextsIn(raw) {
  const out = [];
  for (const m of String(raw ?? '').matchAll(REMEMBER_RE)) { const t = sameText(m[2]); if (t) out.push(t); }
  return out;
}

export function parseBotReply(raw) {
  const { masked, restore } = maskCode(String(raw ?? ''));
  let text = masked;
  const remembers = [];
  // 기억 블록(여는 표지·글·닫는 표지)
  text = text.replace(REMEMBER_RE, (_, attrs, body) => {
    const src = String(attr(`<x ${attrs}>`, 'src')).split(/[\s,]+/).map((x) => Number(String(x).replace(/^#/, ''))).filter((n) => Number.isSafeInteger(n) && n > 0);
    const line = cleanMemoryText(restore(body));
    if (line) remembers.push({ src: [...new Set(src)].slice(0, MEMORY_SRC_MAX), text: line });
    return '';
  });
  // 넘기기 블록(첫 하나만 씀, 나머지도 글에서는 빼요)
  const handoffs = [];
  text = text.replace(HANDOFF_RE, (_, attrs, body) => {
    const title = cleanHandoffTitle(restore(attr(`<x ${attrs}>`, 'title')));
    if (title) handoffs.push({ title, summary: cleanHandoffSummary(restore(body || '')) });
    return '';
  });
  let more = false;
  const searches = [];
  const reads = [];
  text = text.replace(/[ \t]*<\s*ohabout-([a-z-]+)\b([^>]*?)\/?\s*>/gi, (tag, name) => {
    const n = name.toLowerCase();
    if (n === 'more') more = true;
    else if (n === 'search') searches.push({ q: attr(tag, 'q').trim().slice(0, 80), from: attr(tag, 'from'), to: attr(tag, 'to') });
    else if (n === 'read-files') { const paths = splitPaths(attr(tag, 'paths')); if (paths.length) reads.push({ paths, why: attr(tag, 'why').replace(/\s+/g, ' ').trim().slice(0, 300) }); }
    return '';
  });
  // 짝이 맞지 않는 닫는 표지·남은 여는 표지(블록을 지키지 않은 답)
  text = text.replace(/[ \t]*<\s*\/\s*ohabout-[a-z-]+\s*>/gi, '').replace(/[ \t]*<\s*ohabout-[a-z-]+\b[^>]*$/gi, '');
  text = restore(text).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return { more, searches, reads, remembers, handoffs, text };
}

/** 남은 횟수 안내(매 차례 끝에 붙임) */
export function statusNote({ more, search, final = false }) {
  if (final) return '더 읽기와 검색을 더 쓸 수 없어요. 블록을 내지 말고 지금 있는 자료로 답하세요. 찾지 못한 것은 어느 범위를 봤는데 없었는지 밝히세요.'; // hangul-ok: AI-facing context
  const m = Math.max(0, MORE_MAX - more);
  const s = Math.max(0, SEARCH_MAX - search);
  return `남은 횟수: 더 읽기 ${m}번 · 채널 검색 ${s}번.${m ? '' : ' 더 읽기는 다 썼어요.'}${!m && s ? ' 더 필요하면 검색 블록을 쓰세요.' : ''}`; // hangul-ok: AI-facing context
}

/**
 * 봇 차례 고리.
 * @param {object} o
 * @param {(a:{prompt:string, resume:string|null}) => Promise<{text:string, sessionId?:string}>} o.run 실행부(플랫폼 하나)
 * @param {boolean} [o.continues] 같은 세션을 이어 쓸 수 있는 실행부인지(이어 쓰면 더한 자료만 보냄)
 * @param {import('./botContext.mjs').BotContext} o.ctx 맥락
 * @param {string} o.head 규칙·방 정보·방 기억(요청 글 앞부분)
 * @param {string} o.question 부른 사람의 요청(본문, 데이터로 감쌈)
 * @param {string} [o.questionHead] 요청 블록 앞의 이름표
 * @param {'owner'|'safe'} o.mode
 * @param {{ label:string, from:number|null, to:number|null, terms:string[] }|null} [o.past] 특정 과거(pastRef): 첫 차례 전에 검색
 * @param {(event:string, detail?:object) => void} [o.log]
 * @param {(req:{paths:string[], why:string}) => Promise<{text:string, note?:string}>} [o.readFiles] 파일 읽기(주인 승인 카드 포함). 없으면 "읽을 수 없어요"
 * @param {AbortSignal} [o.signal]
 */
export async function botTurn({ run, continues = false, ctx, head, question, questionHead = '부른 사람의 요청(답할 것):', mode = 'owner', past = null, log = () => {}, readFiles = null, signal }) { // hangul-ok: AI-facing context
  const sections = [];
  const first = await ctx.first();
  if (first) sections.push(first);
  let more = 0, search = 0, reads = 0, rounds = 0, final = false;
  const notes = []; // 답 끝에 붙일 사실(주인이 파일 읽기를 허용하지 않음 등) — 봇이 빠뜨려도 부른 사람이 알게
  let moreIgnored = 0;
  let idle = 0; // 아무것도 하지 못한 차례(상한을 넘은 블록만 냄): 검색이 남았으면 한 번은 그대로 이어 줌
  if (past) {
    const r = await ctx.search({ terms: past.terms, from: past.from, to: past.to, label: past.label });
    search++;
    log('search', { first: true, hits: r.hits });
    if (r.text) sections.push(r.text);
  }
  const ask = `${questionHead}\n${fence(question)}`;
  const compose = () => [head, ...sections, statusNote({ more, search, final }), ask].filter(Boolean).join('\n\n');
  let session = null;
  let sent = 0; // 이어 쓰는 세션에 이미 보낸 자료 수
  while (rounds < ROUNDS_MAX) {
    if (signal?.aborted) throw Object.assign(localError(t('main.botTurn.botCallStopped')), { code: 'aborted' });
    rounds++;
    let prompt;
    if (continues && session) {
      const added = sections.slice(sent);
      prompt = [added.length ? `더한 자료:\n\n${added.join('\n\n')}` : '', statusNote({ more, search, final }), '같은 요청에 이어서 답하세요.'].filter(Boolean).join('\n\n'); // hangul-ok: AI-facing context
    } else prompt = compose();
    sent = sections.length;
    const r = await run({ prompt, resume: continues ? session : null });
    session = continues ? (r?.sessionId || session) : null;
    const p = parseBotReply(r?.text);
    if (!final && p.more) {
      if (more < MORE_MAX) {
        more++;
        const sec = await ctx.more();
        log('more', { n: more, found: !!sec });
        sections.push(sec || '더 앞의 대화가 없어요(이 채널의 처음까지 읽었어요).'); // hangul-ok: AI-facing context
        continue;
      }
      moreIgnored++; // 4번째부터는 무시(답 글이 있으면 그대로 답으로)
      log('moreIgnored', { n: moreIgnored });
    }
    // 파일 읽기: 앞말이 섞여도(예: "파일을 볼게요") 읽기 요청을 먼저 처리해요. 횟수는 코드가 셈.
    if (!final && p.reads.length && reads < READ_ROUNDS_MAX) {
      reads++;
      const want = p.reads[0];
      const res = readFiles ? await readFiles(want) : { text: '이 호출에서는 파일을 읽을 수 없어요.' }; // hangul-ok: AI-facing context
      if (signal?.aborted) throw Object.assign(localError(t('main.botTurn.botCallStopped')), { code: 'aborted' });
      log('readFiles', { n: reads, files: want.paths.length });
      if (res?.note && !notes.includes(res.note)) notes.push(res.note);
      sections.push(res?.text || '파일을 읽지 못했어요.'); // hangul-ok: AI-facing context
      continue;
    }
    if (!final && p.searches.length && !p.text) {
      if (search < SEARCH_MAX) {
        const want = p.searches[0];
        const { from, to } = blockRange(want.from, want.to);
        search++;
        const res = await ctx.search({ q: want.q, from, to });
        log('search', { n: search, hits: res.hits });
        sections.push(res.text);
        continue;
      }
    }
    if (!p.text) {
      // 상한을 넘은 더 읽기(4번째)만 냈고 검색이 남았으면 한 번 더 기회를 줘요("더 읽기는 다 썼어요 · 검색을 쓰세요").
      if (!final && search < SEARCH_MAX && idle < 1) { idle++; continue; }
      if (!final) { final = true; continue; }
      throw Object.assign(localError(t('main.botTurn.botSentEmptyAnswer')), { friendly: true, code: 'empty' });
    }
    // 기억: 주인 모드에서만, 근거가 이번 호출에 넣은 방 글인 줄만(근거가 없거나 넣지 않은 번호가 섞이면 그 줄을 버림).
    // 넣은 글·요청에 든 기억 블록을 그대로 옮겨 온 줄도 버려요(남의 글이 기억을 심지 못하게, 주인 모드도 같음).
    const planted = new Set([question, ...[...ctx.included.values()].map((m) => m?.body)].flatMap(rememberTextsIn));
    const copied = (t) => { const x = sameText(t); return [...planted].some((y) => y === x || (x.length >= 6 && y.includes(x)) || (y.length >= 6 && x.includes(y))); };
    const remembers = mode === 'owner' ? p.remembers.filter((x) => x.src.length > 0 && x.src.every((n) => ctx.included.has(n)) && !copied(x.text))
      .map((x) => ({ ...x, vis: Math.min(...x.src.map((n) => Number(ctx.included.get(n)?.threadId) || n)) })) : [];
    if (p.remembers.length !== remembers.length) log('rememberDropped', { n: p.remembers.length - remembers.length, mode });
    // 넘기기 제안(3b): 첫 블록 하나. 넣은 글·요청에 든 넘기기 블록과 제목·요약이 겹치면(옮겨 씀) 버려요. 주인·안전 모드 모두 제안만이에요.
    const plantedHandoff = new Set([question, ...[...ctx.included.values()].map((m) => m?.body)].flatMap(handoffTextsIn));
    const handoffCopied = (h) => [h.title, h.summary].map(sameText).filter(Boolean).some((x) => [...plantedHandoff].some((y) => y === x || (x.length >= 6 && y.includes(x)) || (y.length >= 6 && x.includes(y))));
    const handoff = p.handoffs.find((h) => !handoffCopied(h)) || null;
    if (p.handoffs.length && !handoff) log('handoffDropped', { n: p.handoffs.length, mode });
    const text = notes.length ? `${p.text}\n\n${notes.map((n) => `(${n})`).join('\n')}` : p.text;
    return { text, remembers, handoff, more, search, reads, rounds, moreIgnored, notes };
  }
  throw Object.assign(localError(t('main.botTurn.botDidntFinishIts')), { friendly: true, code: 'rounds' });
}

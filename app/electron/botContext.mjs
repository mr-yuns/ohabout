// 봇 호출의 맥락 짓기(docs/features.md "봇"). 봇은 플랫폼 세션에 기억을 쌓지 않아서, 부를 때마다 여기서 맥락을 모아 넣어요.
//   처음 창   부른 글 바로 앞의 최근 대화(40개 또는 8천 자). 스레드에서 불렀으면 그 스레드(원글 + 앞의 답글).
//   더 읽기   봇이 <ohabout-more/> 를 내면 그 앞 40개를 더 넣어요(최대 3번, 횟수는 botTurn.mjs 가 셈). 스레드를 다 읽으면 원글 앞의 채널 글로 이어요.
//   검색      이 Mac 의 찾기 색인(searchIndex.findInRoom)에서 그 방의 글을 찾고, 찾은 글마다 앞뒤 2개씩 붙여요.
//   특정 과거 "지난주 배포 얘기", "아까 정한 장소"처럼 과거를 짚으면(pastRef) 첫 차례 전에 검색부터 해요.
// 읽을 권한(4.4): 남이 부른 호출(안전 모드)은 부른 사람이 읽을 수 있는 글만 넣어요.
//   · 서버에서 받을 때 readableBy=<부른 사람> 으로 받아요(서버가 두 사람의 시작점 가운데 늦은 쪽부터 줌, 1:1 대화도 같음).
//     봇끼리 부르기 줄기(meta.botChain)면 readableBy=<줄기의 사람들> 이고, fromId 는 서버가 적은 그 사람들의 가장 늦은 시작점이에요.
//   · 받은 글과 찾기 색인의 글은 visibleTo(부른 사람의 fromId)로 한 번 더 걸러요(들어오기 전 글, 그 앞 원글의 스레드 답글).
// 허용하지 않은 글(heldFromBot): 쓴 사람이 이 플랫폼에 보내기를 허용하지 않은 글은 보내지 않아요. 대신 몇 개를 어느 자리에서 뺐는지만 봇에게 알려,
//   화면에 보이는 글을 두고 "없어요"·"찾지 못했어요"라고 답하지 않게 해요. 내용과 글쓴이 이름은 싣지 않아요.
//   검색은 달라요: 찾는 말에 따라 달라지는 수는 그 글에 그 말이 있다는 단서가 되므로, 뺀 글이 있든 없든 늘 같은 한 줄(SEARCH_NOTE)만 알려요.
// 남의 글은 모두 fence() 로 감싼 데이터로 넣어요(4.3). 글마다 번호(#번호)를 붙여, 방 기억의 근거(src)를 코드로 확인할 수 있게 해요.
// 네트워크는 넘겨받은 api(메서드, 경로)만 써요(시험에서 가짜를 꽂음). 파일을 쓰지 않아요.
import { decidedLabel, fence, oneLineName } from './prompts.mjs';
import { botNameOf, legacyBotAuthor, promptAuthorTag, svcNameOf } from '../core/botName.mjs';

export function sharedWithBot(m, authors) {
  return !!m && authors.has(m.authorId) && !m.concealed && !m.deleted && !m.locked
    && (m.meta?.botRequestBy == null || authors.has(m.meta.botRequestBy))
    && (!m.meta?.botChain || (Array.isArray(m.meta.botChain.readers) && m.meta.botChain.readers.every((id) => authors.has(id))));
}

export const WINDOW = 40; // 한 번에 넣는 글 수(처음 창·더 읽기)
export const WINDOW_CHARS = 8000; // 한 번에 넣는 글자 수
export const MORE_MAX = 3; // 더 읽기 상한(4번째 요청은 무시)
export const SEARCH_MAX = 2; // 검색 상한
export const AROUND = 2; // 찾은 글 앞뒤로 붙이는 글 수
export const SEARCH_HITS = 6; // 검색 한 번에 넣는 찾은 글 수
const SEARCH_SCAN = 50; // 검색 한 번에 살펴보는 찾은 글 수(서버에서 받아 보니 넣을 수 없는 글이면 그 자리를 다음 글로 채움)
const MORE_PAGES = 5; // 더 읽기 한 번에 넘겨 보는 쪽 수(허용하지 않은 글만 있는 쪽은 넘김)
const LINE_CHARS = 1200; // 글 하나의 글자 수(긴 글은 줄임)
const KINDS = new Set(['chat', 'question', 'ai_note', 'ai_draft', 'decision']);

/**
 * 부른 사람이 읽을 수 있는 글인지(서버 canRead 와 같은 규칙): 스레드 답글은 원글 번호로 봐요.
 * caller: { fromId } (모르면 null: 거르지 않음, 서버의 readableBy 가 거름)
 */
export const visibleTo = (caller) => (m) => !caller || !Number.isSafeInteger(caller.fromId) || (Number(m.threadId) || m.id) > caller.fromId;

/** 쓴 사람이 허용하지 않아 뺀 글인지. 지운 글·잠긴 글·차단해 가린 글·안내 줄은 원래 넣지 않는 글이라 세지 않아요. 부른 사람이 읽을 수 있는지는 부르는 쪽이 봐요(ctx.held) */
export const heldFromBot = (m, authors) => !sharedWithBot(m, authors) && !!contextLine(m);
/** 뺀 자리와 수를 봇에게 알리는 글. what: "스레드의 원글은"처럼 어느 자리의 무엇인지 */
export const heldNote = (what) => `${what} 쓴 사람이 봇에게 보내기를 허용하지 않아 넣지 않았어요.`; // hangul-ok: AI-facing context block

/** 검색 결과마다 붙이는 한 줄. 뺀 글이 없을 때도 똑같이 붙여야 뺀 글이 있다는 것이 드러나지 않아요. */
export const SEARCH_NOTE = '쓴 사람이 봇에게 보내기를 허용하지 않은 메시지는 검색에 나오지 않아요. 답을 찾지 못했으면 "없어요"라고 하지 말고, 볼 수 있는 메시지에서는 찾지 못했다고 답해요.'; // hangul-ok: AI-facing context block

const two = (n) => String(n).padStart(2, '0');
function stamp(iso) {
  const t = Date.parse(iso || '');
  if (!Number.isFinite(t)) return '';
  const d = new Date(t);
  return `${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}
const oneLine = (text, max) => {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
};

/** 글 하나를 맥락 한 줄로: "#번호 [월-일 시:분] 글쓴이(표시): 본문". 넣지 않는 글(지운 글·안내 줄·잠긴 글)은 null. */
export function contextLine(m, members = []) {
  if (!m || m.deleted || m.locked || m.concealed || !KINDS.has(m.kind)) return null;
  const person = members.find((x) => x.userId === m.authorId) || null;
  // 서비스 봇 글은 봇 이름 + (서비스 봇)(주인의 봇처럼 보이지 않게)
  const svc = svcNameOf(m);
  const name = svc || (m.authorIsAi ? botNameOf({ name: m.authorName, botAlias: person?.botAlias }) : m.authorName);
  const tag = promptAuthorTag({ legacyBot: legacyBotAuthor(m), ai: !!m.authorIsAi, svc: !!svc });
  const body = m.kind === 'decision' ? `판정: ${decidedLabel(m.meta || {})} · ${m.meta?.note || ''}` : m.meta?.poll ? `투표 「${m.meta.poll.question || ''}」 ${(m.meta.poll.options || []).join(' / ')}` : m.body; // hangul-ok: AI-facing context block and Korean query/date words
  const text = oneLine(body, LINE_CHARS);
  if (!text) return null;
  const files = m.meta?.files?.length ? ` [첨부 ${m.meta.files.length}개]` : ''; // hangul-ok: AI-facing context block and Korean query/date words
  const thread = m.threadId ? ` (스레드 #${m.threadId}의 답글)` : ''; // hangul-ok: AI-facing context block and Korean query/date words
  return `#${m.id} [${stamp(m.createdAt)}] ${oneLineName(name || '구성원', 80)}${tag}${thread}: ${text}${files}`; // hangul-ok: AI-facing context block and Korean query/date words
}

// ── 특정 과거 짚기(pastRef)
const DAY = 864e5;
const startOf = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const WEEKDAYS = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일']; // hangul-ok: AI-facing context block and Korean query/date words
// 찾을 말에서 빼는 낱말(질문의 동사·때를 가리키는 말·호칭)
const STOP = new Set(['정리', '정리해', '정리해줘', '요약', '요약해', '알려', '알려줘', '줘', '주세요', '해줘', '해', '해주세요', '뭐', '뭐였지', '뭐였어', '뭐야', '무엇', '어디', '어디였지', '어디였어', // hangul-ok: AI-facing context block and Korean query/date words
  '언제', '누구', '얘기', '이야기', '말', '논의', '내용', '것', '거', '그거', '그것', '기억', '기억나', '기억나?', '정한', '정했던', '정했지', '정한거', '말한', '말했던', '얘기한', '얘기했던', '나온', '나왔던', '했던', '하던', '한', // hangul-ok: AI-facing context block and Korean query/date words
  '지금까지', '그동안', '봇', '좀', '다시', '혹시', '우리', '저희', '같이', '대해', '대해서', '관련', '관한', '있던', '있었던', '했던거', '부분', '쪽', '아까', '전에', '예전에', '지난번', '저번', '저번에', '어제', '오늘', '그저께', '그제', '지난주', '지난달', '이번주', '이번', '지난', '주', '달', '날', '때']); // hangul-ok: AI-facing context block and Korean query/date words
const JOSA = /(에서는|에서|으로는|으로|로는|에게|한테|까지|부터|이랑|랑|하고|과|와|은|는|이|가|을|를|의|에|도|만|로|요|야|라고|이라고)$/; // hangul-ok: AI-facing context block and Korean query/date words

/** 질문에서 찾을 낱말(조사를 떼고, 때를 가리키는 말·동사·호칭을 뺀 두 글자 이상의 낱말, 앞에서부터 3개) */
export function searchTerms(text) {
  const words = String(text || '').replace(/@\S+/g, ' ').replace(/[^\p{L}\p{N}\s-]/gu, ' ').split(/\s+/).filter(Boolean);
  const out = [];
  for (const w of words) {
    let t = w;
    for (let i = 0; i < 2 && JOSA.test(t) && t.length > 2; i++) t = t.replace(JOSA, '');
    if (t.length < 2 || STOP.has(t) || STOP.has(w) || /^\d+$/.test(t) || /(해줘|해주세요|였지|였어|었지|했지|나요|까요|할까|볼까|인가)$/.test(t)) continue; // hangul-ok: AI-facing context block and Korean query/date words
    if (!out.includes(t)) out.push(t);
    if (out.length >= 3) break;
  }
  return out;
}

/**
 * 질문이 특정 과거를 짚는지 찾아 검색 범위를 돌려줘요(없으면 null). now 는 이 Mac 의 지금 시각(지역 시간 기준).
 * @returns {{ label: string, from: number|null, to: number|null, terms: string[] } | null}
 */
export function pastRef(text, now = Date.now()) {
  const q = String(text || '');
  const today = startOf(new Date(now));
  const d = new Date(now);
  let label = '', from = null, to = null;
  const range = (a, b, l) => { from = a; to = b; label = l; };
  let m;
  if (/그저께|그제/.test(q)) range(today - 2 * DAY, today - DAY, '그저께'); // hangul-ok: AI-facing context block and Korean query/date words
  else if (/어제/.test(q)) range(today - DAY, today, '어제'); // hangul-ok: AI-facing context block and Korean query/date words
  else if (/(지난|저번)\s*주말/.test(q)) { const sat = today - ((d.getDay() + 1) % 7) * DAY - (d.getDay() === 6 ? 7 * DAY : 0); range(sat, sat + 2 * DAY, '지난 주말'); } // hangul-ok: AI-facing context block and Korean query/date words
  else if (/(지난|저번)\s*주/.test(q)) { const mon = today - ((d.getDay() + 6) % 7) * DAY; range(mon - 7 * DAY, mon, '지난주'); } // hangul-ok: AI-facing context block and Korean query/date words
  else if (/이번\s*주/.test(q)) { const mon = today - ((d.getDay() + 6) % 7) * DAY; range(mon, now + 1, '이번 주'); } // hangul-ok: AI-facing context block and Korean query/date words
  else if (/(지난|저번)\s*달/.test(q)) range(new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime(), new Date(d.getFullYear(), d.getMonth(), 1).getTime(), '지난달'); // hangul-ok: AI-facing context block and Korean query/date words
  else if ((m = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(q))) { const a = new Date(+m[1], +m[2] - 1, +m[3]).getTime(); range(a, a + DAY, `${m[1]}-${two(m[2])}-${two(m[3])}`); }
  else if ((m = /(\d{1,2})\s*월\s*(\d{1,2})\s*일/.exec(q))) { // hangul-ok: AI-facing context block and Korean query/date words
    let a = new Date(d.getFullYear(), +m[1] - 1, +m[2]).getTime();
    if (a > now) a = new Date(d.getFullYear() - 1, +m[1] - 1, +m[2]).getTime();
    range(a, a + DAY, `${m[1]}월 ${m[2]}일`); // hangul-ok: AI-facing context block and Korean query/date words
  } else if ((m = /(\d{1,2})\s*(일|주)\s*전/.exec(q))) { // hangul-ok: AI-facing context block and Korean query/date words
    const n = +m[1] * (m[2] === '주' ? 7 : 1); // hangul-ok: AI-facing context block and Korean query/date words
    range(today - n * DAY, today - n * DAY + (m[2] === '주' ? 7 : 1) * DAY, `${m[1]}${m[2]} 전`); // hangul-ok: AI-facing context block and Korean query/date words
  } else if ((m = /(지난|저번)\s*(월|화|수|목|금|토|일)요일/.exec(q)) || (m = /(^|\s)(월|화|수|목|금|토|일)요일/.exec(q))) { // hangul-ok: AI-facing context block and Korean query/date words
    const want = WEEKDAYS.indexOf(`${m[2]}요일`); // hangul-ok: AI-facing context block and Korean query/date words
    let back = (d.getDay() - want + 7) % 7 || 7;
    if (m[1] && /지난|저번/.test(m[1]) && back < 7) back += 0; // hangul-ok: AI-facing context block and Korean query/date words
    const a = today - back * DAY;
    range(a, a + DAY, `${m[2]}요일`); // hangul-ok: AI-facing context block and Korean query/date words
  } else if (/아까|오늘\s*(아침|오전|오후|낮)|방금\s*전/.test(q)) range(today, now + 1, '오늘'); // hangul-ok: AI-facing context block and Korean query/date words
  else if (/지난번|저번에|예전에|전에\s*(정한|말한|얘기|논의|나온)|(정했던|말했던|얘기했던|나왔던|논의했던)/.test(q)) range(null, null, '지난 대화'); // hangul-ok: AI-facing context block and Korean query/date words
  if (!label) return null;
  return { label, from, to, terms: searchTerms(q) };
}

const isoDay = (t) => { const x = new Date(t); return `${x.getFullYear()}-${two(x.getMonth() + 1)}-${two(x.getDate())}`; };
/** 봇이 낸 검색 블록의 기간(YYYY-MM-DD)을 시각 범위로(잘못된 값은 버림) */
export function blockRange(from, to) {
  const at = (s, end) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '').trim());
    if (!m) return null;
    const t = new Date(+m[1], +m[2] - 1, +m[3]).getTime();
    return Number.isFinite(t) ? t + (end ? DAY : 0) : null;
  };
  return { from: at(from, false), to: at(to, true) };
}

/**
 * 봇 호출 하나의 맥락. 처음 창(first)·더 읽기(more)·검색(search)이 넣은 글의 번호를 모아 둬요(included: 방 기억 근거 확인).
 * @param {object} o
 * @param {Set<number>} o.authors 이 채널·플랫폼에서 맥락 공유에 동의한 작성자
 * @param {number} o.roomId @param {object} o.source 부른 글(풀린 글) @param {Array} o.members 방 구성원(서버 구성원 줄)
 * @param {(method:string, path:string) => Promise<any>} o.api 방 서버 요청(풀린 글을 돌려줌)
 * @param {{ userId:number, fromId:number|null, readers?:number[] }|null} o.caller 안전 모드의 부른 사람(주인 모드는 null). 봇끼리 부르기면 readers(줄기의 사람)·fromId(그 사람들의 가장 늦은 시작점)
 * @param {(roomId:number, query:string, opt:{since?:number, until?:number, limit?:number}) => Array<{id:number, threadId?:number|null, authorId:number}>} [o.find] 찾기 색인
 */
export class BotContext {
  constructor({ roomId, source, authors = new Set(), members = [], api, caller = null, find = null, now = Date.now }) {
    this.roomId = roomId;
    this.source = source;
    this.members = members.filter((m) => authors.has(m.userId));
    this.api = api;
    this.caller = caller;
    this.find = find;
    this.now = now;
    const readable = visibleTo(caller);
    this.visible = (m) => sharedWithBot(m, authors) && readable(m);
    this.held = (m) => heldFromBot(m, authors) && readable(m);
    this.included = new Map(); // 번호 → 넣은 글(근거 확인·방 기억 보이기 범위에 씀)
    this.oldest = null; // 지금까지 살펴본 가장 오래된 글(더 읽기의 시작점). 넣지 않은 글도 살펴본 것이라, 허용하지 않은 글만 이어져도 그 앞으로 가요
    this.threadDone = !source?.threadId; // 스레드 답글을 다 읽었는지
    this.channelDone = false; // 채널 글을 다 읽었는지
    this.searches = 0;
  }

  #q(path) {
    if (!this.caller) return path;
    // 봇끼리 부르기 줄기면 줄기의 사람 모두(서버가 그 가운데 가장 늦은 시작점으로 거름)
    const readers = this.caller.readers?.length ? this.caller.readers.join(',') : this.caller.userId;
    return `${path}${path.includes('?') ? '&' : '?'}readableBy=${readers}`;
  }

  // 저장된 기억에는 작성자 번호가 없어요. 최근 근거 글을 다시 확인하고, 확인할 수 없는 줄은 보내지 않아요.
  async verifiedMemory(lines) {
    const candidates = memoryFor(lines, this.caller).filter((l) => l.by === 'bot' && l.src?.length);
    const ids = [...new Set(candidates.flatMap((l) => l.src))].slice(-8);
    const allowed = new Set();
    await Promise.all(ids.map(async (id) => {
      if (!Number.isSafeInteger(id) || id <= 0) return;
      const r = await this.api('GET', `/api/rooms/${this.roomId}/messages/${id}`).catch(() => null);
      const m = r?.message;
      if (m?.id === id && this.visible(m) && contextLine(m, this.members)) allowed.add(id);
    }));
    return candidates.filter((l) => l.src.every((id) => allowed.has(id)));
  }

  // 받은 글을 거르고(부른 사람이 읽을 수 있는 것·넣을 수 있는 종류·이미 넣지 않은 것) 새 것부터 글자 수 안에서 고른 뒤 오래된 것부터 줄로.
  // → { lines, held: 허용하지 않아 뺀 수, last: 살펴본 가장 오래된 글 }
  #take(messages, { chars = WINDOW_CHARS, max = WINDOW } = {}) {
    const fresh = (messages || []).filter((m) => m && Number.isSafeInteger(m.id) && m.id !== this.source?.id)
      .sort((a, b) => a.id - b.id);
    const picked = [];
    let used = 0, held = 0, last = null;
    for (let i = fresh.length - 1; i >= 0 && picked.length < max; i--) {
      const line = !this.included.has(fresh[i].id) && this.visible(fresh[i]) ? contextLine(fresh[i], this.members) : null;
      if (line && used + line.length > chars && picked.length) break;
      last = fresh[i];
      if (!line) { if (this.held(fresh[i])) held++; continue; }
      used += line.length;
      picked.unshift({ m: fresh[i], line });
    }
    for (const { m } of picked) this.included.set(m.id, m);
    return { lines: picked.map((p) => p.line), held, last };
  }

  async #channelBefore(beforeId) {
    const r = await this.api('GET', this.#q(`/api/rooms/${this.roomId}?before=${beforeId}&limit=${WINDOW}`));
    const list = r?.messages || [];
    if (!r?.hasMore || list.length === 0) this.channelDone = true;
    return list;
  }

  // 스레드의 앞 답글. 원글(root)도 함께 받아요(부른 사람이 읽을 수 없는 스레드면 서버가 404 를 주어 아무것도 넣지 않음).
  async #threadBefore(rootId, beforeId) {
    const r = await this.api('GET', this.#q(`/api/rooms/${this.roomId}/threads/${rootId}?before=${beforeId}&limit=${WINDOW}`));
    const list = r?.replies || [];
    if (!r?.hasMore || list.length === 0) this.threadDone = true;
    this.threadRoot = r?.root || this.threadRoot || null;
    return list;
  }

  #seen(m) {
    if (m && (!this.oldest || m.id < this.oldest.id)) this.oldest = m;
  }

  /** 처음 창: 부른 글 앞의 최근 대화(스레드면 원글 + 앞 답글). 넣을 글도 뺀 글도 없으면 '' */
  async first() {
    const src = this.source;
    if (src?.threadId) {
      const got = this.#take(await this.#threadBefore(src.threadId, src.id).catch(() => { this.threadDone = true; return []; }));
      const root = this.threadRoot;
      const top = root ? this.#take([root], { max: 1, chars: LINE_CHARS + 200 }) : { lines: [], held: 0 };
      this.#seen(got.last);
      if (this.threadDone && root) this.oldest = root;
      // hangul-ok-start: AI-facing context block
      return section(`스레드 #${src.threadId}의 대화(원글과 부른 글 앞의 답글, 오래된 것부터)`, [...top.lines, ...got.lines],
        [top.held && '이 스레드의 원글은', got.held && `부른 글 앞의 답글 ${got.held}개는`]);
      // hangul-ok-end
    }
    const got = this.#take(await this.#channelBefore(src.id).catch(() => []));
    this.#seen(got.last);
    return section('부른 글 바로 앞의 최근 대화(오래된 것부터)', got.lines, [got.held && `부른 글 바로 앞의 대화 ${got.held}개는`]); // hangul-ok: AI-facing context block
  }

  /** 더 읽기: 지금까지 살펴본 것보다 앞의 글 40개. 허용하지 않은 글만 있는 쪽이면 이어서 그 앞을 봐요. 더 없으면 '' */
  async more() {
    const src = this.source;
    let lines = [], held = 0;
    for (let page = 0; page < MORE_PAGES && !lines.length && !(this.threadDone && this.channelDone); page++) {
      const inThread = !this.threadDone && !!src?.threadId;
      const from = inThread ? (this.oldest?.threadId === src.threadId ? this.oldest.id : src.id)
        : src?.threadId ? Math.min(src.threadId, this.oldest && !this.oldest.threadId ? this.oldest.id : src.threadId) : (this.oldest?.id || src.id);
      const got = this.#take(await (inThread ? this.#threadBefore(src.threadId, from) : this.#channelBefore(from)).catch(() => []));
      if (!got.last) { if (inThread) this.threadDone = true; else break; }
      this.#seen(got.last);
      lines = got.lines;
      held += got.held;
    }
    return section('더 앞의 대화(오래된 것부터)', lines, [held && `더 앞의 대화 ${held}개는`]); // hangul-ok: AI-facing context block
  }

  /**
   * 방 검색: 찾기 색인에서 그 방의 글을 찾아(새 것부터 6개) 앞뒤 2개씩 붙여요. 찾은 글은 서버에서 다시 받아(readableBy) 부른 사람이 읽을 수 있는 것만 남겨요.
   * @param {{ q?: string, terms?: string[], from?: number|null, to?: number|null, label?: string }} o
   * @returns {Promise<{ text: string, hits: number }>}
   */
  async search({ q = '', terms = null, from = null, to = null, label = '' } = {}) {
    this.searches++;
    if (!this.find) return { text: '', hits: 0 };
    const words = (terms && terms.length ? terms : [q]).map((w) => String(w || '').trim()).filter((w, i, a) => a.indexOf(w) === i).slice(0, 3);
    if (!words.length) words.push('');
    const seen = new Map();
    for (const w of words) {
      // 넣을 수 없는 글(허용하지 않음, 부른 사람이 읽을 수 없음)은 후보 자리를 차지하지 않게 처음부터 빼요
      for (const h of this.find(this.roomId, w, { since: from ?? undefined, until: to ?? undefined, limit: SEARCH_SCAN, keep: this.visible }) || []) {
        if (Number.isSafeInteger(h?.id) && h.id !== this.source?.id && this.visible(h)) seen.set(h.id, h);
      }
    }
    // 찾은 글의 앞뒤를 서버에서 다시 받아요(readableBy): 색인에는 글쓴이와 번호뿐이라, 부른 사람이 읽을 수 있는지와 지금 글쓴이는 여기서 확인해요
    // 받은 앞뒤에 든 후보는 다시 묻지 않고, 넣을 수 없는 글을 만나면 그다음부터는 넓게 받아요(검색 한 번에 서버를 수십 번 부르지 않게). 넣는 글은 몇 개씩 받든 같아요(nearIn)
    const pages = [];
    let limit = AROUND * 4 + 1;
    const around = async (h) => {
      const thread = h.threadId || 0;
      for (const p of pages) { const near = p.thread === thread && nearIn(p, h.id); if (near) return near; }
      const r = await this.api('GET', this.#q(`/api/rooms/${this.roomId}${thread ? `/threads/${thread}` : ''}?around=${h.id}&limit=${limit}`)).catch(() => null);
      if (!r) return [];
      pages.push({ thread, list: r.replies || r.messages || [], hasMore: r.hasMore !== false, hasNewer: r.hasNewer !== false });
      return nearIn(pages.at(-1), h.id, true);
    };
    const had = new Set(this.included.keys());
    const found = [], known = []; // 앞뒤와 함께 받은 글 · 최근 대화로 이미 넣은 글
    for (const h of [...seen.values()].sort((x, y) => y.id - x.id)) {
      if (found.length + known.length >= SEARCH_HITS) break;
      if (had.has(h.id)) { known.unshift(h.id); continue; }
      const list = await around(h);
      const hit = list.find((m) => m.id === h.id);
      if (hit && this.visible(hit) && contextLine(hit, this.members)) found.unshift(list); // 서버가 준 글에 찾은 글이 없으면(부른 사람이 읽을 수 없음) 넣지 않아요
      else limit = WINDOW;
    }
    const groups = found.map((list) => this.#take(list, { max: AROUND * 2 + 1, chars: WINDOW_CHARS / 2 }).lines).filter((lines) => lines.length).map((lines) => lines.join('\n'));
    const what = [words.filter(Boolean).map((w) => `«${w}»`).join(' '), label || [from && isoDay(from), to && isoDay(to - 1)].filter(Boolean).join('~')].filter(Boolean).join(' · ') || '최근 글'; // hangul-ok: AI-facing context block and Korean query/date
    // hangul-ok-start: AI-facing context block
    const notes = [known.length && `찾은 글 가운데 위 대화에 이미 있는 것: ${known.map((id) => `#${id}`).join(' ')}`, SEARCH_NOTE].filter(Boolean);
    const hits = groups.length + known.length;
    if (!groups.length) return { text: [`채널 검색(${what}): ${known.length ? '' : '찾은 글이 없어요.'}`.trim(), ...notes].join('\n'), hits };
    return { text: [`채널 검색(${what}) 결과(찾은 글마다 앞뒤 글 포함, 오래된 것부터):\n${fence(groups.join('\n---\n'))}`, ...notes].join('\n'), hits };
    // hangul-ok-end
  }
}

/**
 * 받은 글(list, 오래된 것부터 빈틈없이)에서 그 글과 앞뒤 AROUND 개. 스레드는 한쪽이 모자라면 다른 쪽으로 채워요.
 * 끝에 가까워 앞뒤를 다 알 수 없으면 null(다시 물어요), 그 자리에 없는 글(지웠거나 부른 사람이 읽을 수 없음)이면 []. own: 바로 그 글로 물은 답이라 다시 묻지 않아요.
 */
function nearIn({ thread, list, hasMore, hasNewer }, id, own = false) {
  const side = AROUND * 2;
  const i = list.findIndex((m) => m.id >= id);
  if (i < 0) return hasNewer && !own ? null : [];
  if (list[i].id !== id) return i || !hasMore || own ? [] : null;
  const newer = list.length - 1 - i;
  if (!own && ((i < side && hasMore) || (newer < side && hasNewer))) return null;
  const back = Math.min(i, thread ? Math.max(AROUND, side - newer) : AROUND);
  return list.slice(i - back, i + 1 + (thread ? side - back : AROUND));
}

/** 맥락 한 덩이: 제목 + 글(펜스) + 뺀 글 알림. 셋 다 없으면 '' */
function section(title, lines, held) {
  return [lines.length && `${title}:\n${fence(lines.join('\n'))}`, ...held.filter(Boolean).map(heldNote)].filter(Boolean).join('\n');
}

/**
 * 방 기억 가운데 이 호출에 넣을 줄(4.4). 주인 모드는 모두, 안전 모드는 부른 사람이 읽을 수 있는 글을 근거로 한 줄만(근거가 없는 줄은 뺌).
 * 1:1 대화처럼 부른 사람의 시작점을 모르면 안전 모드에서는 넣지 않아요.
 */
export function memoryFor(lines, caller) {
  const live = (lines || []).filter((l) => l && !l.deleted && l.text);
  if (!caller) return live;
  if (!Number.isSafeInteger(caller.fromId)) return [];
  return live.filter((l) => Array.isArray(l.src) && l.src.length > 0 && (Number.isSafeInteger(l.vis) ? l.vis : Math.min(...l.src)) > caller.fromId);
}

/** 방 기억 줄을 프롬프트 블록으로 */
export function memorySection(lines) {
  if (!lines.length) return '';
  const body = lines.map((l) => `- ${oneLine(l.text, 200)}${l.src?.length ? ` (근거 ${l.src.map((n) => `#${n}`).join(' ')})` : ''}`).join('\n'); // hangul-ok: AI-facing context block and Korean query/date words
  return `채널 기억(봇이 이 채널에서 적어 둔 결정·진행·사실):\n${fence(body, 'room_memory')}`; // hangul-ok: AI-facing context block and Korean query/date words
}

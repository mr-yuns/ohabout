// 홈 세션 목록의 내용 찾기(#5b): 이 Mac 의 Claude·Codex 세션에 적힌 내 말과 답을 뒤에서 차례로 읽어 메모리에 색인하고 찾습니다.
// - 읽기: Claude 는 getSessionMessages, Codex 는 thread/read(모든 차례)를 지난 대화 보기와 같은 변환(soloSessions.mjs 의 claudeHistory·codexHistory)으로
//   기록 줄로 바꾼 뒤 내 말·답 글만 둡니다. 토큰을 쓰지 않는 읽기이고, 서버로 보내지 않습니다.
// - 보관: 메모리에만 둡니다(디스크에 평문을 남기지 않음, searchIndex.mjs 가 safeStorage 없을 때 메모리만 쓰는 것과 같은 방식). 앱을 다시 켜면 처음 찾을 때 다시 읽습니다.
// - 찾기: 넣을 때 NFC·소문자 사본을 함께 두고, 찾을 때 세션마다 처음 맞는 자리 하나와 그 둘레의 한 줄(맞은 낱말이 앞쪽에, snippetOf)을 돌려줍니다.
// - 숨은 글: 사람이 쓰지 않은 Claude 내 말(대화 요약본)은 읽는 쪽(soloRunner.mjs, soloSessions.mjs 의 compactIds)에서 빼고 넘겨요.
// - 상한·속도: 최근 세션부터 SESSIONS_MAX 개, 세션 하나에 CHARS_PER_SESSION 자, 모두 CHARS_TOTAL 자. 세션 하나를 읽은 뒤 delayMs 쉬어 다른 일을 막지 않습니다.
// - 지우기: 로그아웃·내 자료 삭제 때 모두(clear), 세션 삭제 때 그 항목(remove). 시험: test/sessionContent.test.mjs
import { isChatPlatform } from './agentPlatforms.mjs';
import { contentQuery } from './choseong.mjs';
export const SESSIONS_MAX = 400;
export const CHARS_PER_SESSION = 300000;
export const CHARS_TOTAL = 40e6;
const fold = (s) => String(s ?? '').normalize('NFC').toLowerCase();
const sameRevision = (left, right) => left && left.key === right.key && (left.at || 0) === (right.at || 0);

/** 기록 줄 → 찾을 글(내 말·답 글만, 비어 있지 않은 것). → [{ id, text }] */
export function entryTexts(entries, max = CHARS_PER_SESSION) {
  const out = [];
  let used = 0;
  for (const e of entries || []) {
    if (!e || !['me', 'ai'].includes(e.type)) continue;
    const text = String(e.text || '').trim();
    if (!text || used >= max) continue;
    const t = text.slice(0, max - used);
    used += t.length;
    out.push({ id: String(e.id || ''), text: t });
  }
  return out;
}

const highSurrogate = (c) => c >= 0xd800 && c <= 0xdbff;
const lowSurrogate = (c) => c >= 0xdc00 && c <= 0xdfff;

/** 소문자 사본(low)의 자리 → 원문(text)의 자리. 'İ' 처럼 소문자로 바꾸면 길이가 바뀌는 글자가 있을 때만 씁니다(글자마다 소문자 길이를 더해 감). */
function textIndex(text, at) {
  let n = 0;
  for (let i = 0; i < text.length;) {
    if (n >= at) return i;
    const cp = text.codePointAt(i);
    n += String.fromCodePoint(cp).toLowerCase().length;
    i += cp > 0xffff ? 2 : 1;
  }
  return text.length;
}

// 맞은 자리 앞에 남기는 글자 수: 좁은 목록(앞 20~30자)·⌘K(한글 약 45자)에서도 맞은 낱말이 앞쪽에 보이게 해요.
export const SNIPPET_LEAD = 10;

/**
 * 맞는 자리 둘레의 한 줄(순수 함수). 맞은 자리 앞 SNIPPET_LEAD 자 안에서 낱말이 시작하는 곳(없으면 그 글자)부터 width 자를 잘라요.
 * 줄바꿈은 빈칸으로, 앞을 잘랐으면 앞에, 뒤를 잘랐으면 뒤에 '…'를 붙여요.
 */
export function snippetOf(text, at, len, width = 90) {
  const s = String(text ?? '');
  let start = Math.max(0, at - SNIPPET_LEAD);
  for (let i = start; i > 0 && i < at; i += 1) if (/\s/.test(s[i - 1]) && !/\s/.test(s[i])) { start = i; break; }
  if (start > 0 && lowSurrogate(s.charCodeAt(start))) start -= 1; // 이모지 같은 두 칸짜리 글자를 반으로 자르지 않게
  let end = Math.min(s.length, start + Math.max(width, at + len - start));
  if (end < s.length && highSurrogate(s.charCodeAt(end - 1))) end += 1;
  const body = s.slice(start, end).replace(/\s+/g, ' ').trim();
  return (start > 0 ? '…' : '') + body + (end < s.length ? '…' : '');
}

export class SessionContentIndex {
  /**
   * read(ai, id, cwd) → 기록 줄(지난 대화 보기와 같은 모양). delayMs: 세션 하나를 읽은 뒤 쉬는 시간. onChange(): 읽은 것이 늘거나 끝났을 때
   */
  constructor({ read, delayMs = 80, onChange = () => {}, limits = {} } = {}) {
    this.read = read;
    this.delayMs = delayMs;
    this.onChange = onChange;
    this.limits = { sessions: SESSIONS_MAX, perSession: CHARS_PER_SESSION, total: CHARS_TOTAL, ...limits };
    this.docs = new Map(); // `${ai}:${id}` → { key, at, rows: [{ id, text, low }], chars }
    this.queue = [];
    this.reading = null;
    this.total = 0; // 이번 차례에 읽을 수
    this.done = 0;
    this.running = null;
    this.gen = 0;
  }

  get chars() {
    let n = 0;
    for (const d of this.docs.values()) n += d.chars;
    return n;
  }

  /** 지금 목록(rows: { key, ai, id, cwd, at })에 맞춰 새로 읽을 세션을 줄 세웁니다(최근 것부터). 새로 쓴 세션(at 이 바뀜)은 다시 읽습니다. */
  sync(rows = []) {
    // Claude·Codex·ACP(ACP 는 ohabout 기록에서 읽음)
    const list = (rows || []).filter((r) => r && r.id && isChatPlatform(r.ai)).sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, this.limits.sessions);
    const keep = new Set(list.map((r) => `${r.ai}:${r.id}`));
    for (const k of [...this.docs.keys()]) if (!keep.has(k)) this.docs.delete(k); // 목록에서 사라진 세션
    if (this.reading && !list.some(r => sameRevision(this.reading, r))) this.reading = null;
    this.queue = list.filter(r => !sameRevision(this.docs.get(`${r.ai}:${r.id}`), r) && !sameRevision(this.reading, r));
    if (!this.running && this.queue.length) this.done = 0;
    this.total = this.done + this.queue.length + Number(!!this.reading);
    if (!this.running && this.queue.length) this.running = this.pump(this.gen);
    return this.progress();
  }

  progress() {
    return { busy: !!this.running, done: this.done, total: this.total };
  }

  async pump(gen) {
    try {
      while (this.queue.length && gen === this.gen) {
        const r = this.queue.shift();
        this.reading = r;
        try {
          const entries = await Promise.resolve().then(() => this.read(r.ai, r.id, r.cwd || ''));
          if (gen !== this.gen) return;
          if (this.reading !== r) continue;
          const key = `${r.ai}:${r.id}`;
          const left = Math.max(0, this.limits.total - this.chars + (this.docs.get(key)?.chars || 0));
          // 글을 NFC 로 바꿔 두어 찾은 자리(low 의 번호)와 구절을 자르는 자리(text 의 번호)가 어긋나지 않게 해요(Mac 파일 이름 등 NFD 글).
          const rows = entryTexts(entries, Math.min(this.limits.perSession, left)).map((x) => { const text = x.text.normalize('NFC'); return { ...x, text, low: fold(text) }; });
          this.docs.set(key, { key: r.key, at: r.at || 0, rows, chars: rows.reduce((n, x) => n + x.text.length, 0) });
        } catch {
          // 읽지 못한 세션(지워짐·모양이 다름)은 건너뜁니다. 다음 목록 맞추기에서 다시 해 봅니다.
        }
        if (gen !== this.gen || this.reading !== r) continue;
        this.reading = null;
        this.done += 1;
        try { this.onChange(); } catch {}
        if (this.delayMs > 0) await new Promise((res) => { const t = setTimeout(res, this.delayMs); t.unref?.(); });
      }
    } finally {
      if (gen === this.gen) { this.running = null; try { this.onChange(); } catch {} }
    }
  }

  /** 찾을 말이 든 세션들: [{ key, ai, id, entryId, snippet }] (세션마다 처음 맞는 자리 하나, 최근에 읽은 차례가 아니라 색인한 차례) */
  find(query, { limit = 300 } = {}) {
    const q = fold(contentQuery(query));
    if (!q) return [];
    const out = [];
    for (const [k, d] of this.docs) {
      for (const row of d.rows) {
        const at = row.low.indexOf(q);
        if (at < 0) continue;
        const [ai, id] = [k.slice(0, k.indexOf(':')), k.slice(k.indexOf(':') + 1)];
        // 소문자로 바꾸며 길이가 바뀐 줄이면 원문에서 자리를 다시 구해요(구절이 맞은 낱말을 비켜 가지 않게).
        const same = row.low.length === row.text.length;
        const start = same ? at : textIndex(row.text, at);
        const len = same ? q.length : textIndex(row.text, at + q.length) - start;
        out.push({ key: d.key, ai, id, entryId: row.id, snippet: snippetOf(row.text, start, len) });
        break;
      }
      if (out.length >= limit) break;
    }
    return out;
  }

  remove(ai, id) {
    this.docs.delete(`${ai}:${id}`);
    if (this.reading?.ai === ai && this.reading.id === id) this.reading = null;
    this.queue = this.queue.filter((r) => !(r.ai === ai && r.id === id));
    this.total = this.done + this.queue.length + Number(!!this.reading);
  }

  clear() {
    this.gen += 1;
    this.docs.clear();
    this.queue = [];
    this.reading = null;
    this.running = null;
    this.total = 0;
    this.done = 0;
  }
}

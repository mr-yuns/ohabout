// 내 AI 입력칸의 @파일·@폴더 멘션: 그 대화의 작업 폴더 안 파일·폴더를 훑어 두고(메인 프로세스, 상한·시간 제한), 친 글자로 퍼지 검색합니다.
// Claude Code·Codex 의 @ 처럼 고른 것은 프롬프트에 경로로 들어갑니다(화면이 "@경로 " 로 채움).
// - .gitignore(폴더 맨 위와 하위 폴더의 것, 저장소의 .git/info/exclude)를 존중하고, .git 폴더는 늘 뺍니다.
// - 비밀값이 들 수 있는 파일(.env, 키·인증서, 자격 증명 등: ai/sensitive.mjs 의 규칙, 파일 열기·질문 조사와 같은 규칙)은 후보에 넣지 않습니다.
// - 심볼릭 링크는 따라가지 않습니다(폴더 밖을 훑지 않게). 후보와 파일 목록은 이 Mac 의 메모리에만 두고 서버로 보내지 않습니다.
// Electron 을 쓰지 않습니다(시험: test/mention.test.mjs).
import { readdir as readdirAsync, readFile as readFileAsync, stat as statAsync } from 'node:fs/promises';
import { join } from 'node:path';
import { isSensitivePath } from './ai/sensitive.mjs';

export const MENTION_MAX_ENTRIES = 30000; // 폴더 하나에서 훑는 파일·폴더 수의 상한
export const MENTION_SCAN_MS = 1500; // 한 번 훑는 데 쓰는 시간의 상한(넘으면 거기까지)
export const MENTION_TTL_MS = 30e3; // 훑은 목록을 다시 쓰는 시간
export const MENTION_LIMIT = 30; // 화면에 보이는 후보 수
export const MENTION_QUERY_MAX = 200;
const ALWAYS_SKIP = new Set(['.git', '.hg', '.svn', '.DS_Store']);

// gitignore 규칙의 상한: 넘는 줄은 무시하고 색인은 계속합니다(일부러 만든 큰 .gitignore 로 메인 프로세스가 멈추지 않게).
export const GITIGNORE_MAX_RULES = 2000; // 폴더 하나를 훑는 동안 쌓는 규칙 수
export const GITIGNORE_MAX_LINE = 200; // 한 줄의 길이
export const GITIGNORE_MAX_STARS = 16; // 한 줄의 * 수

// 한 마디(/ 사이)의 패턴을 조각으로: { t: 'lit', c } · { t: 'one' }(?) · { t: 'star' }(*) · { t: 'cls', neg, items }([..])
function segTokens(seg) {
  const out = [];
  for (let i = 0; i < seg.length; i++) {
    const c = seg[i];
    if (c === '*') { if (out.at(-1)?.t !== 'star') out.push({ t: 'star' }); continue; }
    if (c === '?') { out.push({ t: 'one' }); continue; }
    if (c === '\\' && i + 1 < seg.length) { out.push({ t: 'lit', c: seg[++i] }); continue; }
    if (c === '[') {
      const end = seg.indexOf(']', i + 2);
      if (end > 0) {
        let body = seg.slice(i + 1, end);
        const neg = body[0] === '!' || body[0] === '^';
        if (neg) body = body.slice(1);
        const items = [];
        for (let k = 0; k < body.length; k++) {
          if (body[k + 1] === '-' && k + 2 < body.length) { items.push([body[k], body[k + 2]]); k += 2; } else items.push([body[k], body[k]]);
        }
        out.push({ t: 'cls', neg, items });
        i = end;
        continue;
      }
    }
    out.push({ t: 'lit', c });
  }
  return out;
}
const oneOk = (tok, ch) => (tok.t === 'one' ? true : tok.t === 'lit' ? tok.c === ch : tok.items.some(([lo, hi]) => ch >= lo && ch <= hi) !== tok.neg);

// 별표 하나짜리 되돌아가기만 하는 고전 와일드카드 맞추기: 정규식처럼 되돌아가기가 겹쳐 쌓이지 않아 최악에도 (패턴 길이 × 글 길이)입니다.
// star(x) 는 그 자리가 별표인지, eq(x, y) 는 한 칸이 맞는지. 마디 안(* 은 / 를 넘지 않음)과 마디 사이(** 는 마디 0개 이상)에 함께 씁니다.
function wildMatch(pat, str, star, eq) {
  let pi = 0;
  let si = 0;
  let back = -1;
  let mark = 0;
  while (si < str.length) {
    if (pi < pat.length && !star(pat[pi]) && eq(pat[pi], str[si])) { pi++; si++; } else if (pi < pat.length && star(pat[pi])) { back = pi++; mark = si; } else if (back >= 0) { pi = back + 1; si = ++mark; } else return false;
  }
  while (pi < pat.length && star(pat[pi])) pi++;
  return pi === pat.length;
}
const segMatch = (toks, seg) => wildMatch(toks, seg, (t) => t.t === 'star', oneOk);
const pathMatch = (segs, parts) => wildMatch(segs, parts, (x) => x === '**', segMatch);

// gitignore 한 줄을 규칙으로(*, **, ?, [..], 맨 앞 /, 끝 /, ! 부정). base: 그 .gitignore 가 있는 폴더(작업 폴더 기준, '' 은 맨 위). 상한을 넘는 줄은 null.
export function ruleOf(line, base = '') {
  let s = String(line).replace(/\r$/, '');
  if (!s || s.startsWith('#') || s.length > GITIGNORE_MAX_LINE) return null;
  s = s.replace(/(?<!\\)\s+$/, '');
  if (!s) return null;
  if ((s.match(/\*/g) || []).length > GITIGNORE_MAX_STARS) return null;
  let negate = false;
  if (s.startsWith('!')) { negate = true; s = s.slice(1); }
  if (s.startsWith('\\#') || s.startsWith('\\!')) s = s.slice(1);
  let dirOnly = false;
  if (s.endsWith('/')) { dirOnly = true; s = s.slice(0, -1); }
  if (!s) return null;
  // 가운데에 / 가 있으면 그 .gitignore 의 폴더 기준, 없으면 어느 깊이의 이름과도 맞음
  const anchored = s.includes('/');
  if (s.startsWith('/')) s = s.slice(1);
  const segs = s.split('/').filter(Boolean).map((x) => (x === '**' ? '**' : segTokens(x)));
  if (!segs.length) return null;
  return { segs: anchored ? segs : ['**', ...segs], base: base ? base.split('/') : [], negate, dirOnly };
}

// 규칙이 경로(마디 목록)의 앞부분 k 마디와 맞는지: 그 .gitignore 의 폴더 아래만 봅니다.
function ruleHits(r, parts, k) {
  const b = r.base.length;
  if (k <= b) return false;
  for (let i = 0; i < b; i++) if (parts[i] !== r.base[i]) return false;
  return pathMatch(r.segs, parts.slice(b, k));
}

/**
 * gitignore 규칙 묶음(순수 함수). add(글, 기준 폴더)로 규칙을 더하고 ignored(경로, 폴더인지)로 판정합니다. 뒤의 규칙이 앞의 것을 이깁니다.
 * 규칙은 그 경로나 그 경로를 품은 폴더에 맞으면 맞은 것입니다. 폴더에만 맞는 규칙(끝이 /)은 파일 자신에는 맞지 않습니다.
 * 상한(규칙 수·줄 길이·* 수)을 넘는 줄은 무시합니다.
 */
export function gitignoreRules({ maxRules = GITIGNORE_MAX_RULES } = {}) {
  const rules = [];
  return {
    add(text, base = '') {
      for (const line of String(text || '').split('\n')) {
        if (rules.length >= maxRules) return;
        const r = ruleOf(line, base);
        if (r) rules.push(r);
      }
    },
    ignored(rel, dir = false) {
      const parts = String(rel).split('/');
      let out = false;
      for (const r of rules) {
        let hit = false;
        for (let k = parts.length; k >= 1 && !hit; k--) {
          if (k === parts.length && r.dirOnly && !dir) continue;
          hit = ruleHits(r, parts, k);
        }
        if (hit) out = !r.negate;
      }
      return out;
    },
    get size() { return rules.length; },
  };
}

const readText = async (path) => { try { const st = await statAsync(path); return st.isFile() && st.size < 256 * 1024 ? await readFileAsync(path, 'utf8') : ''; } catch { return ''; } };

/**
 * 폴더를 넓이 우선으로 훑어(비동기: 메인 프로세스를 막지 않음) [{ path(폴더 기준, 폴더는 끝에 /), dir }] 를 만듭니다. 심볼릭 링크는 따라가지 않고 이름만 둡니다.
 * 시간 상한(timeMs)은 폴더 사이뿐 아니라 큰 폴더 안에서도 보고, 폴더 읽기마다 시간 제한(readdirMs)을 둡니다.
 * deps: 시험에서 readdir·readFile·now 를 바꿔 끼울 자리
 */
export const MENTION_READDIR_MS = 1000; // 폴더 하나를 읽는 데 기다리는 시간(응답 없는 마운트에서 멈추지 않게)
export const MENTION_YIELD_EVERY = 200; // 이만큼 판정할 때마다 시간을 보고 이벤트 루프에 양보합니다

// 약속이 ms 안에 끝나지 않으면 실패로 봅니다(뒤늦은 결과는 버림).
function within(p, ms) {
  let t = null;
  return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(new Error('timeout')), ms); })]).finally(() => clearTimeout(t));
}
const yieldNow = () => new Promise((r) => setImmediate(r));

export async function scanFolder(root, { max = MENTION_MAX_ENTRIES, timeMs = MENTION_SCAN_MS, readdirMs = MENTION_READDIR_MS, readdir = (p) => readdirAsync(p, { withFileTypes: true }), readFile = readText, now = Date.now } = {}) {
  const started = now();
  const over = () => now() - started > timeMs;
  const rules = gitignoreRules();
  const read = (p) => within(Promise.resolve().then(() => readFile(p)), readdirMs).catch(() => '');
  rules.add(await read(join(root, '.gitignore')));
  rules.add(await read(join(root, '.git', 'info', 'exclude')));
  const out = [];
  const queue = [''];
  let partial = false;
  let seen = 0;
  while (queue.length) {
    if (out.length >= max || over()) { partial = true; break; }
    const rel = queue.shift();
    if (rel) rules.add(await read(join(root, rel, '.gitignore')), rel);
    let list;
    try { list = await within(Promise.resolve().then(() => readdir(rel ? join(root, rel) : root)), readdirMs); } catch { continue; }
    list.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    for (const d of list) {
      // 큰 폴더 하나 안에서도 시간을 보고, 넘으면 거기까지(partial). 그사이 이벤트 루프에 양보합니다.
      if (++seen % MENTION_YIELD_EVERY === 0) {
        if (over()) { partial = true; break; }
        await yieldNow();
      }
      const name = String(d.name);
      if (ALWAYS_SKIP.has(name) || /[\u0000-\u001f]/.test(name)) continue;
      const path = rel ? `${rel}/${name}` : name;
      const dir = typeof d.isDirectory === 'function' && d.isDirectory() && !(typeof d.isSymbolicLink === 'function' && d.isSymbolicLink());
      if (rules.ignored(path, dir) || isSensitivePath(path)) continue;
      out.push({ path: dir ? `${path}/` : path, dir });
      if (dir) queue.push(path);
      if (out.length >= max) { partial = true; break; }
    }
    if (partial) break;
  }
  return { entries: out, partial };
}

const fold = (s) => String(s || '').toLowerCase().normalize('NFKC');

/**
 * 한 경로의 점수(순수 함수, 클수록 위). 친 글자가 순서대로 들어 있어야 맞음(퍼지). 마지막 이름에서 맞으면,
 * 이름이 그 글자로 시작하면, 붙어 있으면, 경로가 짧으면 더 위입니다. 맞지 않으면 -1.
 */
export function mentionScore(path, query) {
  const q = fold(query).replace(/\s+/g, '');
  const p = fold(path).replace(/\/$/, '');
  if (!q) return 1000 - p.split('/').length * 10 - p.length / 100;
  const name = p.split('/').pop();
  let score = 0;
  if (name === q) score += 1000;
  else if (name.startsWith(q)) score += 600;
  else if (name.includes(q)) score += 400;
  else if (p.includes(q)) score += 250;
  // 퍼지: 경로 안에서 글자가 차례대로 나와야 함. 이어진 글자·낱말 첫 글자에 더 줍니다.
  let pi = 0;
  let run = 0;
  let fuzzy = 0;
  for (const ch of q) {
    const at = p.indexOf(ch, pi);
    if (at < 0) return -1;
    run = at === pi ? run + 1 : 0;
    fuzzy += 5 + run * 4 + (at === 0 || /[/._\- ]/.test(p[at - 1]) ? 6 : 0);
    pi = at + 1;
  }
  return score + fuzzy - p.split('/').length * 3 - p.length / 50;
}

/** 후보를 고릅니다(순수 함수). 점수순, 같으면 짧은 경로·가나다순. */
export function rankMentions(entries, query, limit = MENTION_LIMIT) {
  const scored = [];
  for (const e of entries || []) {
    const s = mentionScore(e.path, query);
    if (s >= 0) scored.push({ e, s });
  }
  scored.sort((a, b) => b.s - a.s || a.e.path.length - b.e.path.length || a.e.path.localeCompare(b.e.path));
  return scored.slice(0, limit).map((x) => x.e);
}

export { mentionAt, insertMention } from './mentionText.mjs';

/**
 * 폴더별로 훑은 목록을 잠깐 들고 있는 색인. roots: [{ dir(절대 경로), label(보일 이름), prefix(넣을 때 앞에 붙일 것: 맨 앞 폴더는 '', 추가 폴더는 그 절대 경로/), skip?(빼는 하위 폴더) }]
 */
export class MentionIndex {
  constructor({ scan = scanFolder, ttl = MENTION_TTL_MS, now = Date.now } = {}) {
    this.scan = scan;
    this.ttl = ttl;
    this.now = now;
    this.cache = new Map();
  }
  // 같은 폴더를 훑는 중이면 그 결과를 함께 기다립니다(글자를 칠 때마다 새로 훑지 않게).
  entries(dir) {
    const hit = this.cache.get(dir);
    if (hit && !hit.load && this.now() - hit.at < this.ttl) return Promise.resolve(hit);
    if (hit?.load) return hit.load;
    const load = Promise.resolve().then(() => this.scan(dir)).then((r) => {
      const next = { at: this.now(), ...r };
      this.cache.set(dir, next);
      while (this.cache.size > 20) this.cache.delete(this.cache.keys().next().value);
      return next;
    }, (e) => { this.cache.delete(dir); throw e; });
    this.cache.set(dir, { load });
    return load;
  }
  async search(roots, query, limit = MENTION_LIMIT) {
    const all = [];
    let partial = false;
    for (const r of roots || []) {
      if (!r?.dir) continue;
      const { entries, partial: cut } = await this.entries(r.dir).catch(() => ({ entries: [], partial: true }));
      partial ||= cut;
      // skip: 그 폴더 안에서 후보로 내지 않을 하위 폴더(홈 세션의 ~/Library·~/.config 등, 폴더 기준 경로)
      const skip = Array.isArray(r.skip) ? r.skip.filter((x) => typeof x === 'string' && x) : [];
      for (const e of entries) {
        if (skip.some((x) => e.path === `${x}/` || e.path.startsWith(`${x}/`))) continue;
        all.push({ path: `${r.prefix || ''}${e.path}`, dir: e.dir, root: r.label || '', show: e.path });
      }
    }
    return { items: rankMentions(all, String(query || '').slice(0, MENTION_QUERY_MAX), limit).map((x) => ({ path: x.path, show: x.show, dir: x.dir, root: x.root })), partial };
  }
  clear() { this.cache.clear(); }
}

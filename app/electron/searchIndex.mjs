// 이 Mac 에서 글 찾기(⌘K 의 "메시지")에 쓰는 색인. 방 서버는 잠긴 본문을 읽을 수 없어 글을 찾아 주지 못하므로,
// 앱이 받아 푼 글(내용 계층 Content 를 지난 응답·실시간 이벤트)을 여기에 모아 두고 이 Mac 에서 찾습니다(docs/e2ee-design.md 5절·8절 "찾기 색인과 지난 글 채우기").
// Electron 을 쓰지 않는 순수 모듈입니다(safeStorage 는 생성자로 받음).
//
// 보관
//   · 계정·서버마다 따로 둡니다: <앱 데이터 폴더>/search/<서버 주소의 해시>/<사용자 번호>/
//   · key.bin    색인 열쇠(32바이트)를 safeStorage(macOS 키체인의 열쇠)로 잠근 것
//   · index.log  바뀐 것을 차례로 이어 쓰는 기록. 한 번에 쓰는 묶음(프레임)마다 색인 열쇠로 잠급니다(AES-256-GCM, e2ee.mjs 의 encryptBytes).
//                묶음의 순서 번호와 사용자 번호를 함께 묶어(AAD) 순서를 바꾸거나 다른 계정의 파일을 끼워 넣으면 풀리지 않습니다.
//                디스크에는 평문이 남지 않습니다. 어디까지 받았는지(지난 글 채우기의 자리)도 같은 기록에 넣어, 글과 자리가 어긋나지 않습니다.
//   · safeStorage 를 쓸 수 없으면 디스크에 아무것도 남기지 않고 메모리에만 둡니다(그 실행 동안 받은 글만 찾음).
//   · 로그아웃·로그인 만료 때 그 계정의 색인을 디스크에서도 지웁니다(main.mjs). 다시 로그인하면 지난 글을 처음부터 다시 받습니다.
// 찾기
//   · 앱을 열 때 기록을 읽어 메모리에 올리고, 찾을 때는 메모리의 글을 하나씩 훑어 그 말이 든 글을 고릅니다(대소문자 구분 없음, 띄어쓰기까지 그대로 맞는 것만).
//   · 글을 넣을 때 NFC 로 맞추고 소문자 사본(low)을 메모리에 함께 둡니다. 찾을 때 글마다 다시 바꾸지 않습니다(디스크 기록의 형식은 그대로).
//   · 화면의 찾기(find)는 조금씩 훑고 다른 일에 차례를 넘깁니다. 글이 많아도 메인 프로세스(모든 창)가 멈추지 않습니다.
//   · ⌘K 거르기 칩(보낸 사람·기간·종류)은 항목의 글쓴이 번호·시각·종류·첨부 번호로 거릅니다(filterMatch). 칩만 골라도 찾습니다.
//   · 내가 참여한 방의 글만 둡니다. 방에서 빠지면(방 목록에서 사라지면) 그 방의 글을 지웁니다.
//   · 한도: 글 100,000건 또는 4천만 자. 넘으면 오래된 글부터 버리고, 그보다 오래된 글은 더 받지 않습니다.
import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as e2ee from './e2ee.mjs';
import { safeBox } from './keyStore.mjs';
import { contentQuery, findQueryMatch, queryMatcher } from './choseong.mjs';
import { SVC_NAME_MAX, svcNameOf } from '../core/botName.mjs';
import { cleanL10n } from '../core/l10n.mjs';
import { STORED } from '../core/content.mjs';
import { PEOPLE_MAX, drawPeople, drawText, peopleIn } from '../core/people.mjs';

const MAGIC = Buffer.from('HDLSRCH1'); // 파일 머리(형식 1)
const KIND = 'local.search'; // 묶음을 잠글 때 함께 묶는 이름
const FRAME_OPS = 2000; // 한 묶음에 넣는 변경 수
const FRAME_MAX = 64 * 1024 * 1024; // 한 묶음의 크기 상한(깨진 길이 값을 믿지 않게)
const TEXT_MAX = 24000; // 글 하나에서 찾기 대상으로 두는 글자 수(본문 20,000자 + 제목·파일 이름)
const SNIPPET = { before: 80, after: 240 }; // 화면에 넘기는 조각(찾은 말 앞뒤)

// 보는 사람 언어로 조각을 다시 그릴 재료(이 Mac 안에만 둠, core/l10n.mjs): 번역 칸과 대화방 게임 한 줄에 쓰는 칸(종류·제목·주제·칸 이름).
// 찾는 글(text)은 늘 한국어 그대로예요. 화면(SearchPalette)은 번역한 글에서도 찾는 말이 보일 때만 그 글로 조각을 보여요.
const str = (v) => typeof v === 'string';
function smallGame(g) {
  if (!g || typeof g !== 'object' || !str(g.type) || !g.type) return null;
  return { type: g.type, ...(str(g.title) && g.title ? { title: g.title } : {}), ...(str(g.topic) && g.topic ? { topic: g.topic } : {}),
    ...(Array.isArray(g.labels) && g.labels.every(str) ? { labels: g.labels.slice() } : {}) };
}
function langOf(src) {
  const l10n = cleanL10n(src?.l10n);
  const game = smallGame(src?.game);
  return l10n || game ? { ...(l10n ? { l10n } : {}), ...(game ? { game } : {}) } : null;
}
const tick = () => new Promise((r) => setImmediate(r));
const SCAN_STEP = 256; // 찾을 때 이만큼 훑을 때마다 시간을 봅니다
// 찾기에 쓰는 소문자 사본. 소문자로 바꿔도 같은 글(한글만 있는 글 등)은 원문을 그대로 가리켜 메모리를 더 쓰지 않습니다.
// 소문자로 바꾸면 길이가 달라지는 드문 글자가 든 글은 사본을 두지 않고(null) 찾을 때 예전 방식으로 맞춥니다(찾은 자리가 어긋나지 않게).
function lowerCopy(text) {
  const low = text.toLowerCase();
  if (low.length !== text.length) return null;
  return low === text ? text : low;
}
const ROOT_LINE = 60; // 댓글 결과에 붙이는 원글 한 줄 미리보기의 글자 수
/** 원글의 첫 줄을 한 줄 미리보기로 줄입니다(없으면 ''). */
export function rootLine(text) {
  const first = String(text || '').split('\n').map((l) => l.trim()).find(Boolean) || '';
  return first.length > ROOT_LINE ? `${first.slice(0, ROOT_LINE - 1)}…` : first;
}
const DELETED_NAME = '삭제된 계정'; // hangul-ok: 계정을 지울 때 서버가 남기는 저장 이름(데이터)
const emptyCursor = () => ({ head: 0, tail: 0, done: false, walkedAt: 0, retry: false });

// 이름을 그리기 전의 글(core/people.mjs 의 사람 번호 표시가 든 것). 색인은 이것을 적고, 보이거나 찾을 때는 방마다 적어 둔 지금 이름(names)으로 그려요.
function storedOf(m) {
  const s = m[STORED];
  if (!s) return { text: searchText(m), l10n: m.l10n };
  const text = searchText({ kind: m.kind, body: s.text, meta: { ...m.meta, title: typeof m.meta?.title === 'string' ? s.title : undefined, note: s.note } });
  return { text: text.replace(/\uE000\d*$/, ''), l10n: m.l10n ? s.l10n : undefined }; // 상한에서 잘린 표시는 빼요
}

/** 풀린 글 하나에서 찾기 대상이 되는 글자: 본문(판정은 메모)에 제목과 첨부 파일 이름을 더합니다. */
export function searchText(m) {
  let text = String((m.kind === 'decision' ? m.meta?.note : m.body) || '');
  const title = typeof m.meta?.title === 'string' ? m.meta.title : '';
  if (title && !text.includes(title)) text = text ? `${title}\n${text}` : title;
  const names = (Array.isArray(m.meta?.files) ? m.meta.files : []).map((f) => String(f?.name || '')).filter((n) => n && !text.includes(n));
  if (names.length) text += `\n${names.join(' ')}`;
  return text.normalize('NFC').slice(0, TEXT_MAX);
}

// ⌘K 거르기 칩(src/lib/searchFilters.js)이 보내는 값. 종류: 질문, 판정(요청과 판정 모두), 첨부 있음, AI 답(AI 가 쓴 글)
const FILTER_KINDS = new Set(['question', 'decision', 'file', 'ai']);
const DECISION_KINDS = new Set(['decision', 'decision_request']);

/** 화면이 바라는 결과 수를 확인합니다. 찾기 창은 40건부터 시작해 끝까지 내릴 때마다 40건씩 더 달라고 합니다. */
export const SEARCH_PAGE = 40;
export const SEARCH_MAX = 1000;
export const searchLimit = (raw) => (Number.isSafeInteger(raw) ? Math.max(SEARCH_PAGE, Math.min(SEARCH_MAX, raw)) : SEARCH_PAGE);

/** 화면이 보낸 거르기 값을 확인합니다. 맞지 않는 값은 버리고, 남는 것이 없으면 null 입니다. */
export function searchFilter(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const f = {};
  if (Number.isSafeInteger(raw.authorId) && raw.authorId > 0) {
    f.authorId = raw.authorId;
    f.authorName = String(raw.authorName || '').slice(0, 200);
  }
  if (Number.isFinite(raw.since) && raw.since > 0) f.since = raw.since;
  if (FILTER_KINDS.has(raw.kind)) f.kind = raw.kind;
  return Object.keys(f).length ? f : null;
}

/**
 * 색인 항목 하나가 거르기에 맞는지. 거르기 칩 전에 들어간 옛 항목에는 글쓴이 번호·종류가 없습니다(그 글을 다시 받으면 채워짐).
 * 글쓴이 번호가 없으면 이름으로 맞추고, 종류·첨부를 알 수 없으면 그 칩에서는 빠집니다(맞다고 넘겨짚지 않음).
 * 서비스 봇 글은 봇 이름으로 보이므로 주인을 고른 것에는 넣지 않아요(봇 답 칩을 함께 고르면 그 사람의 봇 글을 모두).
 */
export function filterMatch(m, f) {
  if (!f) return true;
  if (f.authorId && (m.authorId ? m.authorId !== f.authorId : !f.authorName || m.authorName !== f.authorName)) return false;
  if (f.authorId && m.svcName && f.kind !== 'ai') return false;
  if (f.since && !(Date.parse(m.createdAt) >= f.since)) return false;
  if (f.kind === 'question' && m.kind !== 'question') return false;
  if (f.kind === 'decision' && !DECISION_KINDS.has(m.kind)) return false;
  if (f.kind === 'file' && !m.files?.length) return false;
  if (f.kind === 'ai' && !m.authorIsAi) return false;
  return true;
}

// 방 본문에서 답글은 원글의 존재를 기준으로, 스레드에서는 해당 답글 번호로 대조합니다.
function roomMessageId(message, threadId) {
  if (!threadId) return message.threadId || message.id;
  return message.threadId === threadId ? message.id : -1;
}

export class SearchIndex {
  /**
   * @param {object} o
   * @param {string} o.dir 색인을 둘 폴더(앱 데이터 폴더의 search)
   * @param {object} o.safeStorage Electron 의 safeStorage(시험에서는 같은 모양의 가짜). 쓸 수 없으면 메모리에만 둡니다.
   * @param {number} [o.maxMessages] 두는 글 수의 한도
   * @param {number} [o.maxChars] 두는 글자 수의 한도
   * @param {number} [o.flushMs] 바뀐 것을 디스크에 쓰기까지 모으는 시간
   * @param {number} [o.sliceMs] 찾기(find)가 한 번에 이어서 훑는 시간. 넘으면 다른 일에 차례를 넘깁니다
   */
  constructor({ dir, safeStorage, maxMessages = 100000, maxChars = 40e6, flushMs = 2000, sliceMs = 8 }) {
    this.dir = dir;
    this.box = safeBox(safeStorage);
    this.maxMessages = maxMessages;
    this.maxChars = maxChars;
    this.flushMs = flushMs;
    this.sliceMs = sliceMs;
    this.finding = 0; // 찾기(find)를 부를 때마다 올립니다(뒤에 온 찾기가 앞의 것을 그만두게 함)
    this.turn = 0; // 범위를 열거나 닫을 때마다 올립니다(늦게 끝난 읽기의 결과를 버리는 데 씀)
    this.scope = null; // { userId, dir }
    this.ready = Promise.resolve(); // 기록 읽기가 끝나면 풀립니다
    this.#clear();
  }

  #clear() {
    this.blockedAuthors = new Set();
    this.kinds = new Map(); // 방 번호 → 다이렉트 메시지인지(메모리에만, 방 목록을 받을 때 채움. AI에게 묻기가 전체 보기에서 다이렉트 메시지를 빼는 데 씀)
    this.rooms = new Map(); // 내가 참여한 방: 방 번호 → { spaceId, title }
    this.byRoom = new Map(); // 방 번호 → Map(글 번호 → { id, roomId, threadId, authorName, authorIsAi, createdAt, text })
    this.cursors = new Map(); // 방 번호 → 지난 글 채우기의 자리 { head, tail, done, walkedAt, retry }
    this.names = new Map(); // 방 번호 → { 사람 번호: 지금 이름 }
    this.renamed = new Set(); // 기록을 읽는 동안 이름이 든 방(읽은 뒤 한 번에 다시 그림)
    this.threads = new Map(); // 방 번호 → Map(원글 번호 → 댓글을 받아 둔 때의 마지막 댓글 번호)
    this.count = 0;
    this.chars = 0;
    this.floor = 0; // 한도를 넘어 버린 자리: 이 번호보다 작은 글은 두지 않습니다.
    this.pending = []; // 아직 디스크에 쓰지 않은 변경
    this.loading = null; // 기록을 읽는 동안 들어온 변경(읽기가 끝나면 차례로 반영)
    this.key = null;
    this.fd = null;
    this.frames = 0;
    this.timer = null;
  }

  /** 디스크에 남기고 있는지(메모리에만 두는 중이면 false). */
  get persistent() {
    return this.fd !== null;
  }

  // ---------- 열기·닫기

  /**
   * 로그인한 직후: 이 서버·계정의 색인을 엽니다. 저장해 둔 기록이 있으면 읽어 메모리에 올립니다.
   * 읽는 동안에도 글을 넣을 수 있습니다(읽기가 끝난 뒤에 차례로 반영).
   */
  open(serverUrl, userId) {
    this.close();
    const turn = this.turn;
    if (!Number.isSafeInteger(userId) || userId <= 0) return this.ready;
    this.scope = { userId, dir: join(this.dir, createHash('sha256').update(String(serverUrl || '')).digest('hex').slice(0, 16), String(userId)) };
    this.loading = [];
    this.ready = (async () => {
      try {
        await this.#load(turn);
      } catch {
        if (turn === this.turn) this.#memoryOnly();
      }
      if (turn !== this.turn) return;
      const waiting = this.loading;
      this.loading = null;
      for (const fn of waiting) fn();
    })();
    return this.ready;
  }

  /** 로그아웃·앱 종료: 남은 변경을 쓰고 메모리에서 지웁니다. wipe 면 이 계정의 색인을 디스크에서도 지웁니다. */
  close({ wipe = false } = {}) {
    this.kinds.clear();
    this.turn += 1;
    const dir = this.scope?.dir;
    if (!wipe) this.flush();
    clearTimeout(this.timer);
    if (this.fd !== null) { try { closeSync(this.fd); } catch {} }
    this.key?.fill(0);
    this.scope = null;
    this.#clear();
    if (wipe && dir) { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
  }

  /** 로그인이 없는 채로 남아 있는 색인(앱이 꺼진 사이 로그인이 끝난 계정 등)을 모두 지웁니다. */
  wipeAll() {
    this.close();
    try { rmSync(this.dir, { recursive: true, force: true }); } catch {}
  }

  /** 로그인이 없는 채로 남은 색인 중 keep(계정 목록: { base, userId }) 에 없는 계정의 색인만 지웁니다. 저장된 다른 계정의 색인은 그대로 둡니다. */
  wipeExcept(keep = []) {
    this.close();
    const wanted = new Set(keep.filter((a) => a && Number.isInteger(a.userId)).map((a) => `${createHash('sha256').update(String(a.base || '')).digest('hex').slice(0, 16)}/${a.userId}`));
    let servers = [];
    try { servers = readdirSync(this.dir); } catch { return; }
    for (const server of servers) {
      let users = [];
      try { users = readdirSync(join(this.dir, server)); } catch { continue; }
      for (const user of users) {
        if (!wanted.has(`${server}/${user}`)) { try { rmSync(join(this.dir, server, user), { recursive: true, force: true }); } catch {} }
      }
      try { if (!readdirSync(join(this.dir, server)).length) rmSync(join(this.dir, server), { recursive: true, force: true }); } catch {}
    }
  }

  // 디스크에 둘 수 없을 때: 파일을 지우고 메모리에만 둡니다.
  #memoryOnly() {
    if (this.fd !== null) { try { closeSync(this.fd); } catch {} }
    this.fd = null;
    this.key?.fill(0);
    this.key = null;
    this.pending = [];
    if (this.scope) { try { rmSync(this.scope.dir, { recursive: true, force: true }); } catch {} }
  }

  #about(frame) {
    return { roomId: this.scope.userId, kind: KIND, keyVersion: frame };
  }

  async #load(turn) {
    const { dir } = this.scope;
    const keyFile = join(dir, 'key.bin');
    const logFile = join(dir, 'index.log');
    if (!(await this.box.available())) {
      if (turn === this.turn) this.#memoryOnly();
      return;
    }
    if (turn !== this.turn) return;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    // 색인 열쇠: 저장해 둔 것을 풀고, 없거나 풀리지 않으면 새로 만듭니다(그때 예전 기록은 읽을 수 없으므로 지웁니다).
    let key = null;
    try {
      const saved = JSON.parse(await this.box.open(readFileSync(keyFile)));
      const k = Buffer.from(String(saved.key || ''), 'base64url');
      if (saved.v === 1 && k.length === 32) key = k;
    } catch {}
    if (turn !== this.turn) return;
    if (!key) {
      rmSync(logFile, { force: true });
      key = e2ee.newKey();
      const sealed = await this.box.seal(JSON.stringify({ v: 1, key: key.toString('base64url') }));
      if (turn !== this.turn) return;
      writeFileSync(keyFile, sealed, { mode: 0o600 });
    }
    // 기록 읽기: 묶음을 차례로 풀어 반영합니다. 풀리지 않는 묶음을 만나면 거기서 멈춥니다(그 뒤는 버림).
    let raw = null;
    try { raw = await readFile(logFile); } catch {}
    if (turn !== this.turn) return;
    let frames = 0;
    let ops = 0;
    let whole = false;
    if (raw && raw.length >= MAGIC.length && raw.subarray(0, MAGIC.length).equals(MAGIC)) {
      let at = MAGIC.length;
      let since = Date.now();
      while (at + 4 <= raw.length) {
        const len = raw.readUInt32BE(at);
        if (len > FRAME_MAX || at + 4 + len > raw.length) break;
        let list;
        try { list = JSON.parse(e2ee.decryptBytes(key, raw.subarray(at + 4, at + 4 + len), this.#about(frames + 1)).toString('utf8')); } catch { break; }
        for (const op of list) this.#apply(op);
        ops += list.length;
        frames += 1;
        at += 4 + len;
        // 기록이 길어도 앱이 멈춘 것처럼 보이지 않게, 조금씩 읽고 다른 일에 차례를 넘깁니다.
        if (Date.now() - since > 15) {
          await tick();
          if (turn !== this.turn) return;
          since = Date.now();
        }
      }
      whole = at === raw.length;
    }
    for (const roomId of this.renamed) this.#redraw(roomId);
    this.renamed.clear();
    this.key = key;
    // 기록이 깨졌거나, 지금 남은 것보다 훨씬 길어졌으면(고침·지움이 쌓임) 지금 상태만 담아 새로 씁니다.
    const live = this.count + this.cursors.size + this.rooms.size + 1;
    if (!whole || ops > live * 2 + 5000) {
      await this.#rewrite(turn, logFile);
    } else {
      this.fd = openSync(logFile, 'a', 0o600);
      this.frames = frames;
    }
  }

  // 지금 상태만 담은 새 기록을 옆에 쓰고 이름을 바꿉니다.
  async #rewrite(turn, logFile) {
    const tmp = `${logFile}.tmp`;
    const fd = openSync(tmp, 'w', 0o600);
    let frames = 0;
    try {
      writeSync(fd, MAGIC);
      let part = [];
      const push = async (op) => {
        part.push(op);
        if (part.length < FRAME_OPS) return;
        writeSync(fd, this.#frame(part, (frames += 1)));
        part = [];
        await tick();
        if (turn !== this.turn) throw new Error('closed');
      };
      await push(['R', [...this.rooms].map(([id, r]) => [id, r.spaceId, r.title])]);
      await push(['f', this.floor]);
      for (const [roomId, names] of this.names) await push(['n', roomId, names]);
      for (const [roomId, c] of this.cursors) await push(['c', roomId, c]);
      for (const [roomId, seen] of this.threads) for (const [rootId, lastId] of seen) await push(['t', roomId, rootId, lastId]);
      // 종류·글쓴이 번호(거르기 칩)는 첨부 번호 뒤에 붙으므로 첨부 번호도 함께 적습니다(옛 항목처럼 없으면 null).
      for (const list of this.byRoom.values()) for (const m of list.values()) {
        const lang = langOf({ l10n: m.raw?.l10n || m.l10n, game: m.game });
        await push(['m', m.roomId, m.id, m.threadId, this.names.get(m.roomId)?.[m.authorId] ? '' : m.authorName, m.authorIsAi ? 1 : 0, m.createdAt, m.raw?.text ?? m.text, m.of || 0, m.files || null, m.kind || '', m.authorId || 0, ...(m.svcName || lang ? [m.svcName || ''] : []), ...(lang ? [lang] : [])]);
      }
      if (turn !== this.turn) throw new Error('closed');
      if (part.length) writeSync(fd, this.#frame(part, (frames += 1)));
    } catch (e) {
      closeSync(fd);
      rmSync(tmp, { force: true });
      throw e;
    }
    closeSync(fd);
    renameSync(tmp, logFile);
    this.fd = openSync(logFile, 'a', 0o600);
    this.frames = frames;
  }

  #frame(ops, frame) {
    const blob = e2ee.encryptBytes(this.key, Buffer.from(JSON.stringify(ops), 'utf8'), this.#about(frame));
    const head = Buffer.alloc(4);
    head.writeUInt32BE(blob.length);
    return Buffer.concat([head, blob]);
  }

  /** 아직 쓰지 않은 변경을 디스크에 씁니다(잠근 묶음을 기록 끝에 잇습니다). 쓰지 못하면 그 뒤로는 메모리에만 둡니다. */
  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    if (this.fd === null || this.loading) return;
    try {
      while (this.pending.length) writeSync(this.fd, this.#frame(this.pending.splice(0, FRAME_OPS), (this.frames += 1)));
    } catch {
      this.#memoryOnly();
    }
  }

  // ---------- 변경 하나를 반영하고(메모리), 디스크에 쓸 것으로 모아 둡니다

  #do(op) {
    this.#apply(op);
    if (this.fd === null) return;
    this.pending.push(op);
    if (this.pending.length >= FRAME_OPS) this.flush();
    else if (!this.timer) {
      this.timer = setTimeout(() => this.flush(), this.flushMs);
      this.timer.unref?.();
    }
  }

  // 기록에 적는 변경의 종류
  //   m 글 넣기·바꾸기   d 글 지우기   x 방 통째로 지우기   R 내가 참여한 방 목록   f 버린 자리
  //   c 지난 글 채우기의 자리   t 스레드를 받아 둔 자리   T 방의 스레드 자리 지우기
  //   n 방 사람들의 지금 이름 { 번호: 이름 }(글쓴이와 글 속의 사람. 글에는 번호만 적음)
  #apply(op) {
    if (!Array.isArray(op)) return;
    const [type, a, b, c] = op;
    if (type === 'm') {
      // of: 판정 글이면 그 판정 요청 글의 번호(찾기 결과에서 같은 제목의 요청과 판정을 한 줄로 묶는 데 씀). 예전 기록에는 없습니다(0).
      // files: 서버가 그 글에 붙었다고 알려 주어 열쇠를 받은 첨부의 번호들(채널 정보의 파일·링크가 이것만 씀, roomShelf.mjs). 예전 기록에는 없습니다(undefined).
      // kind·authorId: 글의 종류와 글쓴이 번호(⌘K 거르기 칩이 씀). 예전 기록에는 없습니다(undefined, filterMatch 가 알 수 없음으로 다룸).
      // svcName: 서비스 봇 글이면 봇 이름(meta.svcBot.name, 찾기 결과·파일 선반이 "○○님의 봇" 대신 씀). 예전 기록에는 없습니다.
      // lang: 보는 사람 언어로 조각을 다시 그릴 재료 { l10n?, game? }(langOf). 예전 기록에는 없습니다. 읽을 때도 다시 확인해요.
      const [, roomId, id, threadId, savedName, authorIsAi, createdAt, , of, files, kind, authorId, svcName, rawLang] = op;
      let text = op[7];
      const names = this.names.get(roomId);
      const raw = text;
      const lang = langOf(drawPeople(rawLang && { ...rawLang, text: raw }, names));
      text = drawText(raw, names);
      if (!Number.isSafeInteger(roomId) || !Number.isSafeInteger(id) || typeof text !== 'string') return;
      const authorName = names?.[authorId] ?? savedName;
      const list = this.byRoom.get(roomId) || this.byRoom.set(roomId, new Map()).get(roomId);
      const had = list.get(id);
      if (had) this.chars -= had.text.length;
      else this.count += 1;
      this.chars += text.length;
      list.set(id, { id, roomId, threadId: Number(threadId) || 0, authorName: String(authorName || ''), authorIsAi: !!authorIsAi, createdAt: String(createdAt || ''), text, low: lowerCopy(text), of: Number.isSafeInteger(of) && of > 0 ? of : 0, ...(Array.isArray(files) ? { files: files.map(String) } : {}),
        ...(typeof kind === 'string' && kind ? { kind } : {}), ...(Number.isSafeInteger(authorId) && authorId > 0 ? { authorId } : {}), ...(authorIsAi && typeof svcName === 'string' && svcName ? { svcName: svcName.slice(0, SVC_NAME_MAX) } : {}), ...(lang || {}),
        ...(text !== raw || peopleIn(rawLang).length ? { raw: { text: raw, ...(rawLang?.l10n ? { l10n: rawLang.l10n } : {}) } } : {}) });
    } else if (type === 'n') {
      if (!Number.isSafeInteger(a) || !b || typeof b !== 'object') return;
      this.names.set(a, { ...this.names.get(a), ...b });
      if (this.loading) this.renamed.add(a); // 읽는 동안에는 모았다가 끝에서 한 번에
      else this.#redraw(a);
    } else if (type === 'd') this.#drop(a, b);
    else if (type === 'x') {
      for (const id of [...(this.byRoom.get(a)?.keys() || [])]) this.#drop(a, id);
      this.byRoom.delete(a);
      this.names.delete(a);
      this.cursors.delete(a);
      this.threads.delete(a);
    } else if (type === 'R') {
      this.rooms = new Map((Array.isArray(a) ? a : []).filter((r) => Array.isArray(r) && Number.isSafeInteger(r[0])).map(([id, spaceId, title]) => [id, { spaceId, title: String(title || '') }]));
    } else if (type === 'f') {
      this.floor = Math.max(this.floor, Number(a) || 0);
      for (const [roomId, list] of this.byRoom) for (const id of [...list.keys()]) if (id < this.floor) this.#drop(roomId, id);
    } else if (type === 'c') {
      if (Number.isSafeInteger(a) && b && typeof b === 'object') this.cursors.set(a, { ...emptyCursor(), head: Number(b.head) || 0, tail: Number(b.tail) || 0, done: !!b.done, walkedAt: Number(b.walkedAt) || 0, retry: !!b.retry, ...(b.threadPages ? { threadPages: true } : {}) });
    } else if (type === 't') {
      if (!this.threads.has(a)) this.threads.set(a, new Map());
      this.threads.get(a).set(b, Number(c) || 0);
    } else if (type === 'T') this.threads.delete(a);
  }

  // 이름이 바뀐 방의 글을 새 이름으로 다시 그려요
  #redraw(roomId) {
    const names = this.names.get(roomId) || {};
    for (const m of this.byRoom.get(roomId)?.values() || []) {
      m.authorName = names[m.authorId] ?? m.authorName;
      if (!m.raw) continue;
      const text = drawText(m.raw.text, names);
      this.chars += text.length - m.text.length;
      m.text = text;
      m.low = lowerCopy(text);
      if (m.raw.l10n) m.l10n = cleanL10n(drawPeople({ l10n: m.raw.l10n, text: m.raw.text }, names).l10n) ?? m.l10n;
    }
  }

  /** 색인에 나오는 사람들(방마다 번호 목록). 연결될 때 지금 이름을 물을 것. 서버가 한 묶음에서 보는 만큼(PEOPLE_MAX)씩 나눠요 */
  people() {
    return [...this.byRoom].flatMap(([roomId, list]) => {
      const ids = new Set(Object.keys(this.names.get(roomId) || {}).map(Number));
      for (const m of list.values()) if (m.authorId) ids.add(m.authorId);
      const all = [...ids];
      return Array.from({ length: Math.ceil(all.length / PEOPLE_MAX) }, (_, i) => ({ roomId, ids: all.slice(i * PEOPLE_MAX, (i + 1) * PEOPLE_MAX) }));
    });
  }

  /** 이 방 사람들의 지금 이름. 달라진 것만 적어요 */
  setNames(roomId, names) {
    this.#when(() => {
      if (!this.rooms.has(roomId)) return;
      const had = this.names.get(roomId) || {};
      const next = Object.fromEntries(Object.entries(names || {}).filter(([id, name]) => Number(id) > 0 && typeof name === 'string' && name && had[id] !== name.slice(0, 200)).map(([id, name]) => [id, name.slice(0, 200)]));
      if (Object.keys(next).length) this.#do(['n', roomId, next]);
    });
  }

  #drop(roomId, id) {
    const list = this.byRoom.get(roomId);
    const had = list?.get(id);
    if (!had) return;
    list.delete(id);
    this.count -= 1;
    this.chars -= had.text.length;
  }

  // 범위가 열려 있을 때만 받고, 기록을 읽는 중이면 읽은 뒤로 미룹니다.
  #when(fn) {
    if (!this.scope) return;
    if (this.loading) this.loading.push(fn);
    else fn();
  }

  // ---------- 글 넣기

  /**
   * 내용 계층이 푼 글들을 받습니다(응답·실시간 이벤트). 내가 참여한 방의 글만 둡니다.
   * 풀지 못한 글(locked)·지운 글·서버가 만든 안내 글은 두지 않고, 전에 넣어 둔 것이 있으면 지웁니다(고친 글이 예전 내용으로 남지 않게).
   * 열쇠를 기다리는 글이 있던 방은 표시해 두었다가(retry) 열쇠가 온 뒤 다시 받습니다(searchFill.mjs).
   */
  put(messages) {
    this.#when(() => {
      for (const m of Array.isArray(messages) ? messages : []) this.#put(m);
      this.#trim();
    });
  }

  #put(m) {
    if (!m || typeof m !== 'object' || !Number.isSafeInteger(m.id) || m.id <= 0 || !this.rooms.has(m.roomId)) return;
    if (m.concealed) return;
    const had = this.byRoom.get(m.roomId)?.get(m.id);
    const stored = m.locked || m.deleted || m.kind === 'system' ? { text: '' } : storedOf(m);
    const { text } = stored;
    if (m.locked === 'waiting' && !this.cursor(m.roomId).retry) this.#do(['c', m.roomId, { ...this.cursor(m.roomId), retry: true }]);
    if (!text || m.id < this.floor) {
      if (had) this.#do(['d', m.roomId, m.id]);
      return;
    }
    const threadId = Number(m.threadId) || 0;
    const authorName = String(m.authorName || '').slice(0, 200);
    const of = m.kind === 'decision' && Number.isSafeInteger(m.parentId) && m.parentId > 0 ? m.parentId : 0;
    // 열린 글의 meta.files 는 #rememberFiles 가 서버가 붙었다고 알려 준 것만 남긴 목록입니다(없으면 첨부 없음).
    const files = (Array.isArray(m.meta?.files) ? m.meta.files : []).map((f) => String(f?.id ?? '')).filter(Boolean);
    const sameFiles = Array.isArray(had?.files) && had.files.join('\n') === files.join('\n');
    // 종류·글쓴이 번호(⌘K 거르기 칩). 이것이 없는 옛 항목은 같은 글을 다시 받을 때 채워 적습니다.
    const kind = String(m.kind || '').slice(0, 40);
    const authorId = Number.isSafeInteger(m.authorId) && m.authorId > 0 ? m.authorId : 0;
    const svcName = svcNameOf(m);
    const lang = langOf({ l10n: stored.l10n, game: m.kind === 'chat' ? m.meta?.game : null });
    const sameMeta = (had?.kind || '') === kind && (had?.authorId || 0) === authorId && (had?.svcName || '') === svcName && JSON.stringify(langOf({ ...had, l10n: had?.raw?.l10n || had?.l10n })) === JSON.stringify(lang);
    this.setNames(m.roomId, { ...m.names, ...(authorId ? { [authorId]: authorName } : {}) });
    if (had && (had.raw?.text ?? had.text) === text && (authorId || had.authorName === authorName) && had.threadId === threadId && (had.of || 0) === of && sameFiles && sameMeta) return; // 같은 글이면 다시 적지 않습니다.
    this.#do(['m', m.roomId, m.id, threadId, authorId ? '' : authorName, m.authorIsAi ? 1 : 0, String(m.createdAt || ''), text, of, files, kind, authorId, ...(svcName || lang ? [svcName || ''] : []), ...(lang ? [lang] : [])]);
  }

  // 한도를 넘으면 오래된 글(번호가 작은 것)부터 버립니다. 버린 자리보다 오래된 글은 다시 받지 않습니다.
  #trim() {
    if (this.count <= this.maxMessages && this.chars <= this.maxChars) return;
    const all = [];
    for (const list of this.byRoom.values()) for (const m of list.values()) all.push(m);
    all.sort((x, y) => x.id - y.id);
    let count = this.count;
    let chars = this.chars;
    let i = 0;
    while (i < all.length - 1 && (count > this.maxMessages * 0.9 || chars > this.maxChars * 0.9)) {
      count -= 1;
      chars -= all[i].text.length;
      i += 1;
    }
    this.#do(['f', all[i].id]);
  }

  /** 글 하나를 지웁니다. */
  remove(roomId, id) {
    this.#when(() => { if (this.byRoom.get(roomId)?.has(id)) this.#do(['d', roomId, id]); });
  }

  cachedAuthorIds() {
    const ids = new Set();
    for (const messages of this.byRoom.values()) for (const message of messages.values()) ids.add(message.authorId);
    return ids;
  }

  async removeAuthors(authors) {
    const turn = this.turn;
    await this.ready;
    if (!this.scope || turn !== this.turn) return;
    const ids = new Set(authors);
    // 남의 글에 나오는 그 사람의 이름도 지워요
    for (const [roomId, names] of this.names) {
      const gone = Object.keys(names).filter((id) => ids.has(Number(id)));
      if (gone.length) this.setNames(roomId, Object.fromEntries(gone.map((id) => [id, DELETED_NAME])));
    }
    for (const [roomId, messages] of this.byRoom) {
      for (const message of messages.values()) {
        if (ids.has(message.authorId)) this.#do(['d', roomId, message.id]);
      }
    }
    this.flush();
    if (this.fd === null) return;
    const log = join(this.scope.dir, 'index.log');
    const rewrite = async () => {
      this.loading = [];
      try {
        closeSync(this.fd);
        this.fd = null;
        await this.#rewrite(turn, log);
      } catch {
        if (turn === this.turn) this.#memoryOnly();
      }
      if (turn === this.turn) {
        const waiting = this.loading;
        this.loading = null;
        for (const action of waiting) action();
      }
    };
    this.ready = rewrite();
    await this.ready;
  }

  /** 1:1 대화 나가기: 이 방의 upTo 번호까지의 글과 받아 둔 스레드 자리를 지웁니다(방은 목록에 그대로). */
  clearRoom(roomId, upTo) {
    this.#when(() => {
      for (const id of [...(this.byRoom.get(roomId)?.keys() || [])]) if (id <= upTo) this.#do(['d', roomId, id]);
      if (this.threads.has(roomId)) this.#do(['T', roomId]);
    });
  }

  /** 다시 읽기 전에 색인에 있던 마지막 글 번호. 방 본문을 맞출 때는 답글의 원글 번호도 포함합니다. */
  lastIndexedId(roomId, threadId) {
    let last = 0;
    for (const message of this.byRoom.get(roomId)?.values() || []) {
      const id = roomMessageId(message, threadId);
      last = Math.max(last, id);
    }
    return last;
  }

  /** 스레드를 열기 전에 실시간으로 받은 답글도 포함합니다. */
  lastIndexedReplies(roomId) {
    const latest = new Map();
    for (const { id, threadId } of this.byRoom.get(roomId)?.values() || []) {
      if (threadId && id > (latest.get(threadId) || 0)) latest.set(threadId, id);
    }
    return latest;
  }

  /**
   * 서버에서 받은 한 쪽과 맞춥니다. 그 구간에 있던 글 가운데 서버가 주지 않은 글을 지웁니다.
   * 방 본문을 확인할 때 사라진 원글의 답글도 지웁니다.
   */
  reconcile(roomId, threadId, lo, hi, ids) {
    this.#when(() => {
      for (const message of [...(this.byRoom.get(roomId)?.values() || [])]) {
        const id = roomMessageId(message, threadId);
        if (id >= lo && id <= hi && !ids.has(id)) this.#do(['d', roomId, message.id]);
      }
    });
  }

  // ---------- 방 목록과 지난 글 채우기의 자리

  /**
   * 내가 지금 참여한 방 목록을 받습니다(방 서버의 방 목록에서). 여기에 없는 방의 글과 자리는 지웁니다
   * (방에서 빠졌거나, 공간에서 빠졌거나, 방이 없어진 경우).
   * @param {Array<{id: number, spaceId: number, title: string}>} rooms
   */
  setRooms(rooms) {
    this.#when(() => {
      for (const r of rooms) if (Number.isSafeInteger(r?.id) && typeof r.dm === 'boolean') this.kinds.set(r.id, r.dm);
      for (const id of [...this.kinds.keys()]) if (!rooms.some((r) => r?.id === id)) this.kinds.delete(id);
      const next = rooms.filter((r) => Number.isSafeInteger(r?.id)).map((r) => [r.id, Number(r.spaceId) || 0, String(r.title || '').slice(0, 200)]);
      const now = new Set(next.map((r) => r[0]));
      for (const id of new Set([...this.byRoom.keys(), ...this.cursors.keys(), ...this.threads.keys()])) if (!now.has(id)) this.#do(['x', id]);
      if (JSON.stringify(next) !== JSON.stringify([...this.rooms].map(([id, r]) => [id, r.spaceId, r.title]))) this.#do(['R', next]);
    });
  }

  /** 이 방의 지난 글을 어디까지 받았는지. head: 이어진 구간의 가장 새 글, tail: 가장 오래된 글, done: 처음까지 받음 */
  cursor(roomId) {
    return { ...emptyCursor(), ...(this.cursors.get(roomId) || {}) };
  }

  setCursor(roomId, patch) {
    const next = { ...this.cursor(roomId), ...patch };
    this.#when(() => { if (this.rooms.has(roomId)) this.#do(['c', roomId, next]); });
    return next;
  }

  /** 이 스레드의 댓글을 받아 둔 때의 마지막 댓글 번호(받은 적 없으면 0). */
  threadSeen(roomId, rootId) {
    return this.threads.get(roomId)?.get(rootId) || 0;
  }

  setThreadSeen(roomId, rootId, lastId) {
    this.#when(() => { if (this.rooms.has(roomId)) this.#do(['t', roomId, rootId, lastId]); });
  }

  clearThreads(roomId) {
    this.#when(() => { if (this.threads.has(roomId)) this.#do(['T', roomId]); });
  }

  /** 이 방의 색인 항목들(채널 정보의 파일·링크가 씀, roomShelf.mjs). 내가 참여하지 않은 방이면 빈 목록입니다. */
  entries(roomId) {
    return this.rooms.has(roomId) ? [...(this.byRoom.get(roomId)?.values() || [])].filter((m) => !this.authorBlocked(m.authorId)) : [];
  }

  setBlockedAuthors(ids) {
    this.blockedAuthors = new Set(ids);
  }

  authorBlocked(id) {
    return this.blockedAuthors.has(id) || (this.blockedAuthors.size > 0 && !Number.isSafeInteger(id));
  }

  // ---------- 찾기

  /**
   * 내가 참여한 방의 글에서 찾습니다. spaceId 를 주면 그 공간의 방만 봅니다. 새 글부터 limit 건까지 돌려줍니다.
   * body 에는 찾은 말 앞뒤만 잘라 넣습니다(화면으로 긴 글을 통째로 넘기지 않게).
   * filter(searchFilter 로 확인한 값)를 주면 보낸 사람·기간·종류로 거릅니다. 이때는 찾는 말이 없어도(두 글자 미만) 거르기에 맞는 글을 새 것부터 돌려줍니다.
   * @returns {Array<{id, roomId, threadId, authorName, authorIsAi, roomTitle, body, createdAt, rootText?}>} rootText: 댓글이면 원글 첫 줄(색인에 있을 때만)
   */
  search(query, spaceId = null, limit = 40, scope = null, filter = null) {
    const scan = this.#scan(query, spaceId, scope, filter);
    let step = scan.next();
    while (!step.done) step = scan.next();
    return this.#results(step.value, limit);
  }

  /**
   * 봇의 방 검색(docs/features.md "봇"): 한 방의 글에서 찾아 새 것부터 limit 건의 번호를 돌려줘요(내용은 서버에서 다시 받아 읽을 권한을 확인함).
   * query 가 두 글자 미만이면 기간만으로 골라요. since·until 은 시각(밀리초, until 은 그 시각 전까지). 차단한 사람의 글은 빼요.
   * keep(글): 부르는 쪽이 쓸 수 있는 글인지. 쓸 수 없는 글이 limit 의 자리를 차지하지 않게 고르기 전에 봐요.
   * @returns {Array<{ id:number, threadId:number|null, createdAt:string, authorId:number }>}
   */
  findInRoom(roomId, query = '', { since, until, limit = 12, keep = null } = {}) {
    if (!this.rooms.has(roomId)) return [];
    const q = String(query || '').normalize('NFC').trim();
    const match = q.length >= 2 ? queryMatcher(q) : null;
    const hits = [];
    for (const m of this.byRoom.get(roomId)?.values() || []) {
      if (this.authorBlocked(m.authorId)) continue;
      const at = Date.parse(m.createdAt || '');
      if (Number.isFinite(since) && !(at >= since)) continue;
      if (Number.isFinite(until) && !(at < until)) continue;
      if (match && !(m.low === null ? findQueryMatch(m.text, q) : match(m.low))) continue;
      if (!match && !Number.isFinite(since) && !Number.isFinite(until)) continue; // 찾을 말도 기간도 없으면 고르지 않음
      if (keep && !keep(m)) continue;
      hits.push(m);
    }
    hits.sort((a, b) => b.id - a.id);
    return hits.slice(0, Math.max(1, Math.min(50, limit))).map((m) => ({ id: m.id, threadId: m.threadId || null, createdAt: m.createdAt, authorId: m.authorId || 0 }));
  }

  /**
   * AI에게 묻기(askRun.mjs)가 읽을 글 고르기: 낱말 여러 개 가운데 더 많이 든 글, 같으면 새 글부터 limit 건 + 가장 최근 글 recent 건.
   * 내가 참여한 채널(색인에 있는 방)의 글만, spaceId 를 주면 그 워크스페이스의 채널만 봅니다. 풀지 못한 글·지운 글·차단한 사람의 글은 색인에 없거나 여기서 뺍니다.
   * 다이렉트 메시지와 종류를 모르는 방은 전체 보기에서도 워크스페이스에서도 읽지 않아요(서버는 다이렉트 메시지에도 워크스페이스 번호를 붙이고, 종류를 모르면 닫히는 쪽).
   * 화면 찾기와 달리 글 전문(text)을 돌려주므로, 밖으로 보낼 때는 부르는 쪽이 글자 수를 줄여야 합니다.
   * @returns {Array<{id, roomId, threadId, authorId, authorName, authorIsAi, svcName?, roomTitle, createdAt, text, score}>}
   */
  excerpts(tokens, spaceId = null, { limit = 40, recent = 6, skip = null, recentInHitRooms = false } = {}) {
    const wanted = (Array.isArray(tokens) ? tokens : []).map((t) => String(t || '').normalize('NFC').trim()).filter((t) => t.length >= 2);
    const matchers = wanted.map((t) => [t, queryMatcher(t)]);
    const scored = [];
    const latest = [];
    for (const [roomId, room] of this.rooms) {
      if (spaceId !== null && room.spaceId !== spaceId) continue;
      if (skip && skip.has(roomId)) continue; // 부르는 쪽이 뺀 방
      if (this.kinds.get(roomId) !== false) continue; // 다이렉트 메시지와 종류를 모르는 방은 읽지 않음(실패하면 닫히는 쪽)
      for (const m of this.byRoom.get(roomId)?.values() || []) {
        if (this.authorBlocked(m.authorId)) continue;
        let score = 0;
        for (const [t, match] of matchers) if (m.low === null ? findQueryMatch(m.text, t) : match(m.low)) score += 1;
        const hit = { m, score, title: room.title };
        if (score > 0) scored.push(hit);
        if (recent > 0 && !recentInHitRooms) {
          latest.push(hit);
          if (latest.length > recent * 8) { latest.sort((x, y) => y.m.id - x.m.id); latest.length = recent; }
        }
      }
    }
    scored.sort((x, y) => y.score - x.score || y.m.id - x.m.id);
    latest.sort((x, y) => y.m.id - x.m.id);
    // recentInHitRooms: 흐름용 최근 글은 관련 글이 나온 방 안에서만(관련 없는 방의 글을 덧붙이지 않음)
    if (recentInHitRooms && recent > 0) {
      for (const roomId of new Set(scored.slice(0, Math.max(0, limit - recent)).map((h) => h.m.roomId))) {
        for (const m of this.byRoom.get(roomId)?.values() || []) if (!this.authorBlocked(m.authorId)) latest.push({ m, score: 0, title: this.rooms.get(roomId)?.title || '' });
      }
      latest.sort((x, y) => y.m.id - x.m.id);
    }
    const flow = latest;
    const seen = new Set();
    const out = [];
    for (const h of [...scored.slice(0, Math.max(0, limit - recent)), ...flow.slice(0, recent)]) {
      const key = `${h.m.roomId}:${h.m.id}`;
      if (seen.has(key) || out.length >= limit) continue;
      seen.add(key);
      out.push({ id: h.m.id, roomId: h.m.roomId, threadId: h.m.threadId || null, authorId: h.m.authorId, authorName: h.m.authorName, authorIsAi: !!h.m.authorIsAi, ...(h.m.svcName ? { svcName: h.m.svcName } : {}), roomTitle: h.title, createdAt: h.m.createdAt, text: h.m.text, score: h.score });
    }
    return out;
  }

  /**
   * 화면의 찾기가 쓰는 것: search 와 결과가 같지만, sliceMs 마다 다른 일에 차례를 넘겨 메인 프로세스를 막지 않습니다.
   * 훑는 사이 새 찾기가 오거나 색인이 닫히면(로그아웃) 빈 목록으로 끝냅니다(화면은 마지막 찾기의 결과만 씁니다).
   */
  async find(query, spaceId = null, limit = 40, scope = null, isCurrent, filter = null) {
    const turn = this.turn;
    if (!isCurrent) {
      const run = ++this.finding;
      isCurrent = () => run === this.finding;
    }
    const scan = this.#scan(query, spaceId, scope, filter);
    let since = Date.now();
    let step = scan.next();
    while (!step.done) {
      if (Date.now() - since >= this.sliceMs) {
        await tick();
        if (turn !== this.turn || !isCurrent()) return [];
        since = Date.now();
      }
      step = scan.next();
    }
    return this.#results(step.value, limit);
  }

  // 글을 훑어 찾은 것을 모읍니다. SCAN_STEP 건마다 한 번 멈춰(yield) 부른 쪽이 시간을 볼 수 있게 합니다.
  // filter 가 있으면 거르기에 맞는 글만 보고, 찾는 말이 없거나 낱자 하나면 거르기만으로 고릅니다(조각은 글 앞부분).
  *#scan(query, spaceId, scope = null, filter = null) {
    const q = contentQuery(query);
    const hits = [];
    const match = q ? queryMatcher(q) : null;
    if (!match && !filter) return hits;
    let seen = 0;
    for (const [roomId, room] of this.rooms) {
      if (scope && roomId !== scope.roomId) continue;
      if (spaceId !== null && room.spaceId !== spaceId) continue;
      for (const m of this.byRoom.get(roomId)?.values() || []) {
        if ((seen += 1) % SCAN_STEP === 0) yield;
        // 스레드 범위는 원문과 그 답글만. 채널 전체는 room: true 로 분명히 줄 때만(스레드 번호가 빠진 범위를 채널 전체로 넓히지 않음).
        if (scope && !scope.room && m.id !== scope.rootId && m.threadId !== scope.rootId) continue;
        if (this.authorBlocked(m.authorId)) continue;
        if (filter && !filterMatch(m, filter)) continue;
        const found = !match ? { start: 0, end: 0 } : m.low === null ? findQueryMatch(m.text, q) : match(m.low);
        if (found) hits.push({ m, at: found.start, end: found.end, title: room.title });
      }
    }
    return hits;
  }

  #results(hits, limit) {
    hits = hits.filter(({ m }) => this.rooms.has(m.roomId) && this.byRoom.get(m.roomId)?.get(m.id) === m && !this.authorBlocked(m.authorId));
    // 판정 요청과 그 판정은 제목이 같아 같은 줄이 두 번 나옵니다. 둘 다 걸렸으면 판정만 보여 줍니다.
    const decided = new Set(hits.filter((h) => h.m.of).map((h) => `${h.m.roomId}:${h.m.of}`));
    const kept = hits.filter((h) => !decided.has(`${h.m.roomId}:${h.m.id}`));
    kept.sort((x, y) => y.m.id - x.m.id);
    return kept.slice(0, limit).map(({ m, at, end, title }) => {
      // 댓글이면 이 Mac 의 색인에 있는 원글의 첫 줄을 함께 줍니다(색인에 원글이 없으면 주지 않습니다. 서버에 따로 묻지 않음).
      const original = m.threadId ? this.byRoom.get(m.roomId)?.get(m.threadId) : null;
      const root = original && !this.authorBlocked(original.authorId) ? rootLine(original.text) : '';
      return {
        id: m.id, roomId: m.roomId, threadId: m.threadId || null, authorName: m.authorName, authorIsAi: m.authorIsAi, ...(m.authorId ? { authorId: m.authorId } : {}), ...(m.svcName ? { svcName: m.svcName } : {}), roomTitle: title,
        body: m.text.slice(Math.max(0, at - SNIPPET.before), end + SNIPPET.after), createdAt: m.createdAt, ...(m.l10n ? { l10n: m.l10n } : {}), ...(m.game ? { game: m.game } : {}),
        ...(root ? { rootText: root } : {}),
      };
    });
  }
}

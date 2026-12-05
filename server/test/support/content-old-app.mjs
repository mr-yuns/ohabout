// 업데이트하지 않은 옛 앱(0.5.48 까지)의 내용 계층(Content) 그대로입니다: 서버 보관으로 바꾸기 직전의 app/electron/content.mjs 사본.
// 옛 앱은 받은 글을 이 Mac 의 보관소에 넣고 서버에 알렸습니다(receive·confirm·drain → POST /api/delivery/ack, GET /api/delivery).
// 새 서버에서 그 호출이 오류 없이 끝나고 아무것도 지워지지 않는지 보는 시험(delivery.test.js)에서만 씁니다. 고치지 않습니다.

// 내용 잠그기·풀기 계층(메인 프로세스). 방 서버로 나가는 내용은 여기서 방 열쇠로 잠그고, 서버에서 받은 것은 여기서 풉니다.
// 화면(렌더러)과 내 AI 조정부(orchestrator)는 이 계층을 거쳐 평문만 주고받습니다. 열쇠는 이 계층 밖으로 나가지 않습니다.
// Electron 을 쓰지 않는 순수 모듈입니다. 방 서버와는 생성자에 넘긴 함수(api·upload·download)로만 이야기합니다.
// 이 파일과 keys.mjs 의 사본이 server/test/support/ 에 있습니다(방 서버 시험이 앱을 흉내 낼 때 씀). 고치면 사본도 같게 맞춥니다.
//
// 무엇을 어떤 이름(kind, 잠글 때 함께 묶는 글 = AAD)으로 잠그는지 (docs/e2ee-design.md 3절·8절 "내용 잠그기")
//   msg.<글 종류>   글 한 편의 내용 덩어리(JSON). 글 종류는 chat·question·ai_draft·ai_note·redraft·decision_request·decision
//                   { by, mid, rev, text, title?, sources?, note?, files?: [{ id, name, mime, size, key }], quotes?: [고른 글] }
//                   - 질문에 붙인 고른 글(quotes.mjs)은 본문과 함께 잠깁니다. 옛 앱도 고른 글이 있다는 것을 알게, 본문 끝에 꼬리 한 줄을 붙여 잠그고
//                     새 앱은 풀 때 그 꼬리를 뗍니다(quoteTail).
//                   - 질문·AI 답의 제목과 "조사한 곳", 판정의 제목·메모, 첨부의 이름·종류·파일 열쇠가 본문과 함께 잠깁니다.
//                   - 판정 기록(decisions)에는 판정 글(msg.decision)과 같은 값을 둡니다.
//                   - by 는 글쓴이 번호, mid 는 앱이 만든 무작위 글 식별자, rev 는 고친 횟수입니다. 풀 때 서버가 알려 준 글쓴이와
//                     by 가 다르거나, 같은 mid 가 한 방의 다른 글에서 또 나오면 "열 수 없는 글"로 봅니다
//                     (같은 방 안에서 잠긴 글을 맞바꾸거나 베껴 넣어 글쓴이가 바뀌어 보이게 하지 못하게).
//   room.guide      방별 AI 지침 { by, text }
//   artifact        산출물의 { by, kind, title, url, ref }
//   task            할 일의 { by, owner?, title, note, handoff? } (by 는 잠근 사람(createdBy), owner 는 맡은 사람이 by 와 다를 때만. docs/flow-design.md 3절)
//   stage.pass      "이 단계에서 할 일 없음" 표시의 { by, stageId, note } (by 는 표시한 사람, note 는 이유 한 줄)
//   file            첨부 파일의 내용. 방 열쇠가 아니라 파일마다 새로 만든 열쇠로 잠급니다(그 열쇠는 위의 글 덩어리 안에 들어감).
// 방 번호와 열쇠 번호도 함께 묶이므로, 잠긴 값을 다른 방이나 다른 종류의 자리로 옮겨 붙이면 풀리지 않습니다.
import crypto from 'node:crypto';
import * as e2ee from './e2ee.mjs';
import { cleanLinks } from './roomLink.mjs';
import { cleanQuotes, quoteProblem, quoteTail, withoutTail } from './quotes.mjs';

export const TEXT_MAX = 20000; // 글 하나의 글자 수(서버는 잠긴 크기만 보므로 앱이 확인)
export const GUIDE_MAX = 100000; // 방별 AI 지침 글자 수
export const FILE_MAX = 20 * 1024 * 1024; // 첨부 파일 하나(잠그기 전 크기)
export const TASK_TITLE_MAX = 200; // 할 일 한 줄
export const TASK_NOTE_MAX = 2000; // 할 일의 메모(결과 요약이나 막힌 이유)
const TASK_HANDOFF_MAX = 4000; // 끝낸 할 일의 "넘길 내용"(다음 담당자가 이어서 일할 수 있게 적은 전체 내용)
export const PASS_NOTE_MAX = 200; // "이 단계에서 할 일 없음" 표시의 이유 한 줄
export const KIND = { message: (kind) => `msg.${kind}`, guide: 'room.guide', link: 'room.link', artifact: 'artifact', task: 'task', pass: 'stage.pass', file: 'file' };
// 파일은 파일마다 다른 열쇠를 한 번만 쓰므로 열쇠 번호가 따로 없습니다. 묶는 글의 번호 자리에는 늘 1 을 둡니다.
const FILE_KEY_VERSION = 1;
const IMAGE_MIME = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const MESSAGE_KINDS = ['chat', 'question', 'ai_draft', 'ai_note', 'redraft', 'decision_request', 'decision'];
const NO_FILE_KEY = '이 파일을 열 열쇠를 찾지 못했어요. 파일이 붙은 글을 다시 연 뒤에 해 주세요.';
const NOT_SEALED = '이 요청은 내용을 잠가 보내는 방법을 몰라서 보내지 않았어요.';
const MID_MAX = 50000; // 한 방에서 기억해 두는 글 식별자 수(넘으면 비우고 다시 모음)

// 글을 올릴 때 서버로 보내는 칸(이 밖의 칸은 보내지 않습니다. 내용이 든 칸이 잠기지 않은 채 섞여 나가지 않게).
const MESSAGE_FIELDS = ['kind', 'asAi', 'files', 'parentId', 'threadId', 'targetUserId', 'targetUserIds', 'clientId']; // clientId: 화면이 붙인 글 식별자(다시 보내도 서버가 한 번만 만듦)
const MESSAGE_META_FIELDS = ['replyTo', 'decisionMessageId', 'error', 'shared', 'needsDecision', 'dueAt', 'decisionKind', 'redraft', 'mentionAll'];
// 서버가 준 meta 가운데 내용이 들어갈 수 있는 칸. 풀기 전에 지워, 잠긴 덩어리에서 나온 값만 화면·찾기·AI 로 가게 합니다.
const CONTENT_META = ['title', 'sources', 'note', 'text', 'body', 'quotes'];
const SEALED_MAX = 100000; // 서버가 받는 잠긴 글의 크기 상한(server.js 의 SEALED_MAX 와 같은 값). 고른 글을 붙인 질문은 앱이 먼저 확인합니다.

// 본문(JSON)이 있어도 잠글 것이 없는 요청(허용 목록). 여기에도 없고 아래 seal 의 규칙에도 맞지 않는 본문 있는 요청은 보내지 않습니다.
// 방·공간의 이름과 설명, 역할은 서버가 아는 값입니다(docs/e2ee-design.md 3절). 열쇠·열쇠 기억은 이미 잠긴 값입니다.
const ID = '\\d+';
const PLAIN_BODY = [
  ['POST', `/api/rooms`], ['POST', `/api/dm`], ['POST', `/api/spaces`],
  ['PATCH', `/api/me`], ['PATCH', `/api/admin/settings`], ['POST', `/api/admin/users/${ID}`],
  ['PATCH', `/api/spaces/${ID}`], ['POST', `/api/spaces/${ID}/(?:delete|restore|members|keys)`], ['PATCH', `/api/spaces/${ID}/members/${ID}`],
  ['POST', `/api/keys/(?:requests|requests/review|grants|trust)`],
  ['POST', `/api/rooms/${ID}/(?:join|reopen|leave|clear|members|read|keys)`], ['POST', `/api/rooms/${ID}/stage/(?:advance|pass/cancel)`], ['PATCH', `/api/rooms/${ID}/prefs`],
  ['POST', `/api/rooms/${ID}/threads/${ID}/read`], ['POST', `/api/rooms/${ID}/messages/${ID}/(?:reactions|pin|close|claim)`],
  ['POST', `/api/logout`],
  // 개선 요청은 서버 관리자가 읽는 평문입니다(방 대화처럼 잠그지 않음).
  ['POST', `/api/feedback`], ['PATCH', `/api/feedback/${ID}`], ['POST', `/api/feedback/${ID}/(?:submit|issue)`],
  // 내 진행 방식(단계·작업 흐름·AI 지침 서식)은 본인만 읽는 평문입니다(방 설명처럼 서버가 볼 수 있음, 화면에 안내).
  ['POST', `/api/me/stage-presets`], ['PATCH', `/api/me/stage-presets/${ID}`],
].map(([method, pattern]) => [method, new RegExp(`^${pattern}$`)]);

// 앱이 보내기 전에 돌려보내는 요청(서버가 400 으로 거절하던 것과 같은 코드·문구)
const refuse = (code, message) => Object.assign(new e2ee.E2eeError(code, message), { status: 400 });
const clean = (v, max) => String(v ?? '').trim().slice(0, max);
const count = (n) => n.toLocaleString('ko-KR');
const oneLine = (text, max) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, max);
const firstLine = (text, max) => String(text || '').split('\n')[0].slice(0, max);
// 풀지 못한 까닭: 열쇠를 아직 못 받았으면(또는 로그인 전이면) 'waiting', 내용이 바뀌었거나 다른 자리의 값이면 'failed',
// 서버가 보관 기한이 지나 내용을 지웠는데 이 Mac 에 받아 둔 것이 없으면 'gone'(이 Mac 에 없는 글)
const lockOf = (e) => (e?.code === 'gone' ? 'gone' : ['key_waiting', 'locked'].includes(e?.code) ? 'waiting' : 'failed');
// 서버가 내용을 지운 글인지(보관 기한이 지남). 줄은 남아 있고 body 가 비어 있습니다.
const isPurged = (m) => !!m && !m.deleted && m.kind !== 'system' && (m.purged === true || m.body === '');

/**
 * 본문에서 @이름 으로 부른 사람을 찾습니다(방 구성원 기준). 서버는 본문을 읽지 않으므로 앱이 골라서 번호 목록만 보냅니다.
 * 화면이 자동완성에서 고른 사람(picked)을 주면 그 사람만 부릅니다(동명이인 전원에게 알림이 가지 않게).
 * 고른 사람 정보가 없으면 본문에서 찾되, 긴 이름부터 맞춰 "@김민수"가 "김민"까지 부르지 않게 합니다.
 * @param {Array<{userId: number, name: string}>} members
 */
export function findMentions(text, members, picked = null) {
  if (Array.isArray(picked)) {
    const ids = new Set(picked.map(Number));
    return members.filter((m) => ids.has(m.userId) && text.includes('@' + m.name)).map((m) => m.userId);
  }
  const names = [...new Set(members.map((m) => m.name))].sort((a, b) => b.length - a.length);
  const hit = new Set();
  let rest = text;
  for (const name of names) {
    if (!name || !rest.includes('@' + name)) continue;
    hit.add(name);
    rest = rest.split('@' + name).join(' ');
  }
  return members.filter((m) => hit.has(m.name)).map((m) => m.userId);
}

// 응답 안에 열쇠를 기다리느라 못 푼 것이 있는지(얕게 훑습니다: 응답 → 목록 → 항목 → 그 안의 한 겹).
function waitsForKey(value, depth = 0) {
  if (!value || typeof value !== 'object' || depth > 3) return false;
  if (value.locked === 'waiting' || value.aiGuideLocked === 'waiting' || value.linkLocked === 'waiting' || value.keyState === 'waiting') return true;
  for (const v of Array.isArray(value) ? value : Object.values(value)) if (v && typeof v === 'object' && waitsForKey(v, depth + 1)) return true;
  return false;
}

export class Content {
  /**
   * @param {object} o
   * @param {import('./keys.mjs').KeyVault} o.vault 열쇠 보관소
   * @param {(method: string, path: string, body?: object) => Promise<object>} o.api 방 서버에 요청을 보내는 함수(실패하면 code 가 붙은 오류를 던짐)
   * @param {(path: string, bytes: Buffer) => Promise<{file: {id: string}}>} [o.upload] 잠근 첨부를 올리는 함수
   * @param {(path: string) => Promise<{bytes: Buffer, messageId?: number}>} [o.download] 잠긴 첨부를 받는 함수
   * @param {number} [o.resyncGapMs] 열쇠가 없어 못 푼 응답을 보고 열쇠를 다시 맞추는 최소 간격
   * @param {(messages: object[]) => void} [o.onMessages] 응답·실시간 이벤트의 글을 푼 뒤에 그 글들을 알려 줄 곳(이 Mac 의 찾기 색인이 받음)
   * @param {import('./chatStore.mjs').ChatStore} [o.store] 이 Mac 의 대화 보관소. 푼 글의 내용과 첨부를 여기에 두고,
   *   서버가 보관 기한이 지나 내용을 지운 글은 여기서 꺼내 보여 줍니다. 없으면(시험 등) 서버에 남은 것만 봅니다.
   */
  constructor({ vault, api, upload = null, download = null, resyncGapMs = 3000, onMessages = null, store = null }) {
    this.vault = vault;
    this.onMessages = onMessages;
    this.store = store;
    this.caching = new Set(); // 이 Mac으로 받아 두는 중인 첨부 번호
    // 받은 응답에 "열쇠를 기다리는 중"인 것이 있으면 열쇠를 한 번 다시 맞춰 봅니다. 그 일을 되풀이하는 최소 간격입니다.
    this.resyncGapMs = resyncGapMs;
    this.resyncAt = 0;
    this.api = api;
    this.upload = upload;
    this.download = download;
    // 첨부를 푸는 데 필요한 것(파일 번호 → { roomId, key, name, mime, size }). 글을 풀 때와 내가 올릴 때 채웁니다. 메모리에만 둡니다.
    this.files = new Map();
    // 방마다 본 글 식별자(mid → 그 식별자를 쓴 가장 앞의 글 번호). 같은 잠긴 글을 다른 자리에 베껴 넣은 것을 알아보는 데 씁니다. 메모리에만 둡니다.
    this.mids = new Map();
  }

  /** 로그아웃·로그인 만료: 가지고 있던 파일 열쇠를 지웁니다. */
  forget() {
    for (const f of this.files.values()) f.key.fill(0);
    this.files.clear();
    this.mids.clear();
  }

  // ---------- 방 서버 요청 하나: 잠가서 보내고, 받은 것을 풀어 돌려줍니다

  /**
   * 화면·내 AI 가 보내는 요청을 방 서버로 보냅니다. 내용이 든 요청은 지금 방 열쇠로 잠그고, 응답에 든 잠긴 내용은 풀어서 돌려줍니다.
   * 서버가 "방 열쇠가 바뀌었어요"(key_stale)라고 돌려보내면 열쇠를 다시 맞춘 뒤(새 열쇠 만들기 포함) 다시 잠가 보냅니다.
   * 새 구성원이 생기는 요청에 열쇠를 실어 보내는 일과, 방을 만든 뒤 열쇠를 만드는 일(KeyVault 의 beforeApi·afterApi)도 여기서 합니다.
   */
  async request(method, path, body) {
    // 글 지우기는 본문을 실을 수 있는 요청으로 바꿔 보냅니다: 글쓴이의 서명(지움 확인)을 함께 올리려는 것입니다(#sealRemove).
    if (method === 'DELETE' && /^\/api\/rooms\/\d+\/messages\/\d+$/.test(String(path).split('?')[0])) {
      method = 'PATCH';
      body = { remove: true };
    }
    const generation = this.vault.generation;
    const ensureSession = () => {
      if (this.vault.generation !== generation) throw new e2ee.E2eeError('session_changed', '로그인 상태가 바뀌어 요청을 취소했어요.');
    };
    for (let attempt = 0; ; attempt += 1) {
      const prepared = await this.vault.beforeApi(method, path, body);
      ensureSession();
      const sealed = await this.seal(method, path, prepared);
      ensureSession();
      try {
        const out = await this.api(method, path, sealed);
        ensureSession();
        await this.vault.afterApi(method, path, body, out);
        ensureSession();
        const opened = this.open(method, path, out);
        ensureSession();
        // 열쇠를 아직 못 받아 풀지 못한 것이 있으면(방금 생긴 방, 열쇠가 막 바뀐 방) 열쇠를 다시 맞춘 뒤 한 번 더 풉니다.
        if (!waitsForKey(opened) || !this.vault.unlocked || Date.now() - this.resyncAt < this.resyncGapMs) return opened;
        this.resyncAt = Date.now();
        await this.vault.sync().catch(() => {});
        ensureSession();
        return this.open(method, path, out);
      } catch (e) {
        ensureSession();
        if (e?.code !== 'key_stale' || attempt >= 2) throw e;
        await this.vault.sync();
        ensureSession();
      }
    }
  }

  // ---------- 잠그기(나가는 요청)

  /**
   * 내용이 든 요청이면 그 내용을 잠근 요청으로 바꿉니다.
   * 주소는 뒤에 붙은 ? 이하를 떼고 맞춥니다(주소에 ?x=1 을 붙여 잠그는 규칙을 비켜 가지 못하게).
   * 본문이 있는데 잠그는 규칙에도, 잠글 것이 없는 요청의 목록(PLAIN_BODY)에도 맞지 않으면 보내지 않고 오류를 냅니다.
   */
  async seal(method, path, body) {
    if (body === undefined || body === null) return body;
    if (typeof body !== 'object' || Array.isArray(body)) throw refuse('not_sealed', NOT_SEALED);
    const p = String(path).split('?')[0];
    let m;
    if (method === 'POST' && (m = /^\/api\/rooms\/(\d+)\/messages$/.exec(p))) return this.#sealMessage(Number(m[1]), body);
    if (method === 'PATCH' && (m = /^\/api\/rooms\/(\d+)\/messages\/(\d+)$/.exec(p))) {
      // 지우기에는 내용이 필요 없습니다. 본문이 함께 와도 싣지 않습니다. 글쓴이의 서명만 함께 올립니다.
      if (body.remove) return this.#sealRemove(Number(m[1]), Number(m[2]));
      if (body.body === undefined) throw refuse('empty', '내용이 비어 있어요.');
      return this.#sealEdit(Number(m[1]), Number(m[2]), body);
    }
    if (method === 'POST' && (m = /^\/api\/rooms\/(\d+)\/decisions$/.exec(p))) return this.#sealDecision(Number(m[1]), body);
    if (method === 'POST' && (m = /^\/api\/rooms\/(\d+)\/artifacts$/.exec(p))) return this.#sealArtifact(Number(m[1]), body);
    if (method === 'POST' && (m = /^\/api\/rooms\/(\d+)\/tasks$/.exec(p))) return this.#sealTasks(Number(m[1]), body);
    if (method === 'PATCH' && (m = /^\/api\/rooms\/(\d+)\/tasks\/(\d+)$/.exec(p))) return this.#sealTaskEdit(Number(m[1]), Number(m[2]), body);
    if (method === 'POST' && (m = /^\/api\/rooms\/(\d+)\/stage\/pass$/.exec(p))) return this.#sealPass(Number(m[1]), body);
    if (method === 'PATCH' && (m = /^\/api\/rooms\/(\d+)$/.exec(p))) {
      let out = body.aiGuide !== undefined ? await this.#sealGuide(Number(m[1]), body) : body;
      if (out.link !== undefined) out = await this.#sealLink(Number(m[1]), out);
      return out;
    }
    if (PLAIN_BODY.some(([allowed, re]) => allowed === method && re.test(p))) return body;
    throw refuse('not_sealed', NOT_SEALED);
  }

  // 글 지우기: [방, 글, 글 식별자]에 내 서명 열쇠로 서명해 함께 올립니다. 받는 앱은 이 서명이 글쓴이의 것일 때만 자기 Mac 에 받아 둔 내용을 지웁니다
  // (서버가 "지움"으로만 표시해서는 남의 Mac 에 받아 둔 내용을 지울 수 없게). 글 식별자를 알 수 없으면(내용이 어디에도 없음) 서명 없이 지웁니다.
  async #sealRemove(roomId, messageId) {
    let mid = this.store?.get(roomId, messageId)?.mid;
    if (typeof mid !== 'string') {
      try {
        const { message } = await this.api('GET', `/api/rooms/${roomId}/messages/${messageId}`);
        mid = this.#contentOf(message, message.authorId).mid;
      } catch { mid = null; }
    }
    if (typeof mid !== 'string' || !mid || !this.vault.unlocked) return { remove: true };
    return { remove: true, deleteSig: this.vault.sign(e2ee.deleteMessage({ roomId, messageId, mid })) };
  }

  // 내 번호(잠그는 덩어리에 글쓴이로 넣습니다). 로그인 전이면 잠글 수 없습니다.
  #me() {
    const id = this.vault.me?.userId;
    if (!Number.isSafeInteger(id)) throw new e2ee.E2eeError('locked', '열쇠가 잠겨 있어요. 다시 로그인해 주세요.');
    return id;
  }

  #sealWith({ key, keyVersion }, roomId, kind, value) {
    return e2ee.encryptText(key, typeof value === 'string' ? value : JSON.stringify(value), { roomId, kind, keyVersion });
  }

  #text(value) {
    const text = String(value ?? '').trim();
    if (text.length > TEXT_MAX) throw refuse('too_long', `한 번에 ${count(TEXT_MAX)}자까지 보낼 수 있어요. 지금은 ${count(text.length)}자예요.`);
    return text;
  }

  // 부른 사람 목록을 만듭니다. before 는 글을 고칠 때 그 글에서 이미 부르고 있던 사람들입니다(동명이인 가운데 그 사람만 남기려고).
  async #mentions(roomId, text, picked, before = null) {
    if (!text.includes('@')) return [];
    const { members } = await this.api('GET', `/api/rooms/${roomId}/keys/members`);
    const list = (members || []).filter((m) => typeof m.name === 'string');
    if (Array.isArray(picked) || !before) return findMentions(text, list, picked);
    const kept = list.filter((m) => before.includes(m.userId) && text.includes('@' + m.name));
    let rest = text;
    for (const name of new Set(kept.map((m) => m.name))) rest = rest.split('@' + name).join(' ');
    return [...new Set([...kept.map((m) => m.userId), ...findMentions(rest, list)])];
  }

  // 글·댓글·질문·AI 답: 본문과 제목·조사한 곳·첨부의 이름과 열쇠를 한 덩어리로 잠급니다.
  async #sealMessage(roomId, b) {
    const kind = MESSAGE_KINDS.includes(b.kind) ? b.kind : 'chat';
    const text = this.#text(b.body);
    const ids = Array.isArray(b.files) ? [...new Set(b.files.map(String))] : [];
    const files = ids.map((id) => {
      const f = this.files.get(id);
      if (!f || f.roomId !== roomId) throw refuse('bad_file', '붙일 수 없는 파일이 있어요. 다시 올려 주세요.');
      return { id, name: f.name, mime: f.mime, size: f.size, key: f.key.toString('base64url') };
    });
    // 글 없이 파일만 보내면 파일 이름을 본문으로 둡니다.
    const content = { text: text || (files.length ? (files.length === 1 ? files[0].name : `파일 ${files.length}개`) : '') };
    if (!content.text) throw refuse('empty', '내용이 비어 있어요.');
    if (files.length) content.files = files;
    const given = b.meta && typeof b.meta === 'object' && !Array.isArray(b.meta) ? b.meta : null;
    if (kind === 'ai_draft') {
      content.title = clean(given?.title, 80) || firstLine(content.text, 60);
      content.sources = clean(given?.sources, 500);
    }
    // 질문에 붙인 고른 글: 모양과 상한을 확인하고 본문과 한 덩어리로 잠급니다(평문으로는 아무것도 나가지 않음).
    const quoted = kind === 'question' && Array.isArray(b.quotes) && b.quotes.length > 0;
    if (quoted) {
      const problem = quoteProblem(b.quotes);
      if (problem) throw refuse('bad_quotes', problem);
      content.quotes = cleanQuotes(b.quotes);
      const tail = quoteTail(content.quotes.length);
      // 옛 앱을 위한 꼬리를 붙여도 글자 수 상한을 넘지 않게 합니다.
      if (content.text.length + tail.length > TEXT_MAX) throw refuse('too_long', `고른 글을 붙인 질문은 ${count(TEXT_MAX - tail.length)}자까지 보낼 수 있어요. 지금은 ${count(content.text.length)}자예요.`);
      content.text += tail;
    }
    // 제목·조사한 곳은 잠긴 덩어리 안에만 둡니다. 평문 meta 로는 서버가 아는 칸만 보냅니다.
    const meta = given ? Object.fromEntries(MESSAGE_META_FIELDS.filter((k) => given[k] !== undefined).map((k) => [k, given[k]])) : undefined;
    const by = this.#me();
    const current = await this.vault.currentRoomKey(roomId);
    const mentions = await this.#mentions(roomId, content.text, b.mentions);
    const out = {
      ...Object.fromEntries(MESSAGE_FIELDS.filter((k) => b[k] !== undefined).map((k) => [k, b[k]])),
      body: this.#sealWith(current, roomId, KIND.message(kind), { by, mid: newMid(), rev: 0, ...content }), keyVersion: current.keyVersion, mentions, ...(meta ? { meta } : {}),
    };
    // AI 답이 판정이 필요한 질문의 답이면 서버가 판정 요청 글을 함께 만듭니다. 그 글에 들어갈 제목을 미리 잠가 보냅니다.
    if (quoted && out.body.length > SEALED_MAX) throw refuse('too_long', '고른 글과 질문을 합치면 너무 길어요. 고른 글을 줄이거나 질문을 짧게 써 주세요.');
    if (kind === 'ai_draft') out.requestBody = this.#sealWith(current, roomId, KIND.message('decision_request'), { by, mid: newMid(), rev: 0, title: content.title });
    // 사람이 직접 쓴 답(스레드 댓글·답장)도 판정이 필요한 질문의 답이면 서버가 판정 요청 글을 만듭니다. 그때 쓸 제목(답의 첫 줄)을 같은 방식으로 잠가 보냅니다.
    // 어떤 글의 답인지는 서버가 압니다. 해당하지 않으면 서버는 이 값을 버립니다.
    if (kind === 'chat' && !b.asAi && (b.threadId || given?.replyTo)) out.requestBody = this.#sealWith(current, roomId, KIND.message('decision_request'), { by, mid: newMid(), rev: 0, title: firstLine(content.text, 60) });
    return out;
  }

  // 글 고치기: 지금 글의 덩어리(첨부의 이름·열쇠 포함)를 풀어 본문만 바꾼 뒤, 지금 방 열쇠로 다시 잠급니다.
  async #sealEdit(roomId, messageId, b) {
    const text = this.#text(b.body);
    if (!text) throw refuse('empty', '내용이 비어 있어요.');
    const { message } = await this.api('GET', `/api/rooms/${roomId}/messages/${messageId}`);
    const kind = MESSAGE_KINDS.includes(message.kind) ? message.kind : 'chat';
    let content = {};
    if (!message.deleted && message.kind !== 'system') {
      try {
        content = this.#contentOf(message, message.authorId);
      } catch (e) {
        if (lockOf(e) === 'waiting') throw e;
        throw refuse('cannot_open', '열 수 없는 글은 고칠 수 없어요.');
      }
    }
    // 글 식별자는 그대로 두고 고친 횟수를 올립니다(내가 쓴 글만 고칠 수 있다는 것은 서버가 확인합니다).
    const by = this.#me();
    const current = await this.vault.currentRoomKey(roomId);
    const mentions = await this.#mentions(roomId, text, b.mentions, message.meta?.mentions || []);
    // 고른 글이 붙은 질문이면 고른 글은 그대로 두고, 옛 앱을 위한 꼬리를 다시 붙입니다.
    const tail = kind === 'question' && Array.isArray(content.quotes) && content.quotes.length ? quoteTail(content.quotes.length) : '';
    if (tail && text.length + tail.length > TEXT_MAX) throw refuse('too_long', `고른 글을 붙인 질문은 ${count(TEXT_MAX - tail.length)}자까지 쓸 수 있어요. 지금은 ${count(text.length)}자예요.`);
    const next = { ...content, by, mid: typeof content.mid === 'string' ? content.mid : newMid(), rev: (Number.isSafeInteger(content.rev) ? content.rev : 0) + 1, text: text + tail };
    const body = this.#sealWith(current, roomId, KIND.message(kind), next);
    if (tail && body.length > SEALED_MAX) throw refuse('too_long', '고른 글과 질문을 합치면 너무 길어요. 질문을 짧게 고쳐 주세요.');
    return { body, keyVersion: current.keyVersion, mentions };
  }

  // 판정: 요청의 제목과 내 메모를 한 덩어리로 잠급니다(판정 기록과 방에 남는 판정 글에 같은 값이 들어갑니다).
  async #sealDecision(roomId, b) {
    let title = '';
    try {
      const { message } = await this.api('GET', `/api/rooms/${roomId}/messages/${Number(b.requestId)}`);
      title = this.openMessage(message).meta?.title || '';
    } catch { /* 없는 요청이면 서버가 거절합니다 */ }
    const by = this.#me();
    const current = await this.vault.currentRoomKey(roomId);
    return { requestId: b.requestId, outcome: b.outcome, body: this.#sealWith(current, roomId, KIND.message('decision'), { by, mid: newMid(), rev: 0, title, note: clean(b.note, 500) }), keyVersion: current.keyVersion };
  }

  async #sealArtifact(roomId, b) {
    const title = clean(b.title, 120);
    if (!title) throw refuse('bad_title', '이름을 입력해 주세요.');
    const url = clean(b.url, 500);
    if (url && !/^https?:\/\//.test(url)) throw refuse('bad_url', '링크는 http:// 또는 https://로 시작해야 해요.');
    const by = this.#me();
    const current = await this.vault.currentRoomKey(roomId);
    const content = { by, kind: clean(b.kind, 30) || '기타', title, url, ref: clean(b.ref, 60) };
    return { ...(b.id ? { id: b.id } : {}), status: b.status, body: this.#sealWith(current, roomId, KIND.artifact, content), keyVersion: current.keyVersion };
  }

  // 할 일 올리기: 할 일마다 제목과 메모를 한 덩어리로 잠급니다. 단계·AI 제안 여부는 서버가 아는 값입니다.
  async #sealTasks(roomId, b) {
    if (!Array.isArray(b.items) || !b.items.length) throw refuse('bad_items', '올릴 할 일이 없어요.');
    const items = b.items.map((it) => ({ stageId: it?.stageId, title: oneLine(it?.title, TASK_TITLE_MAX), note: clean(it?.note, TASK_NOTE_MAX), byAi: !!it?.byAi, ownerId: Number.isSafeInteger(it?.ownerId) ? it.ownerId : null }));
    if (items.some((it) => !it.title)) throw refuse('bad_title', '할 일을 입력해 주세요.');
    const by = this.#me();
    const current = await this.vault.currentRoomKey(roomId);
    // 다른 사람에게 맡기는 할 일(나눠 맡기)은 맡을 사람을 잠긴 내용에도 적습니다(서버가 맡은 사람을 바꿔 치지 못하게).
    const other = (it) => it.ownerId !== null && it.ownerId !== by;
    return {
      items: items.map((it) => ({ stageId: it.stageId, byAi: it.byAi, ...(other(it) ? { ownerId: it.ownerId } : {}), body: this.#sealWith(current, roomId, KIND.task, { by, ...(other(it) ? { owner: it.ownerId } : {}), title: it.title, note: it.note }) })),
      keyVersion: current.keyVersion,
    };
  }

  // "이 단계에서 할 일 없음" 표시: 이유 한 줄을 단계 번호와 함께 잠급니다(다른 단계의 표시로 옮겨 붙일 수 없게).
  async #sealPass(roomId, b) {
    const stageId = String(b.stageId ?? '');
    const by = this.#me();
    const current = await this.vault.currentRoomKey(roomId);
    return { stageId, byAi: !!b.byAi, body: this.#sealWith(current, roomId, KIND.pass, { by, stageId, note: oneLine(b.note, PASS_NOTE_MAX) }), keyVersion: current.keyVersion };
  }

  // 할 일 고치기: 상태·기다리는 질문·순서는 그대로 보내고, 제목·메모·넘길 내용을 고칠 때만 지금 값과 합쳐 다시 잠급니다
  // (한 덩어리라, 하나만 고쳐도 나머지를 알아야 합니다). 지금 값을 풀 수 없으면 고치지 않습니다.
  async #sealTaskEdit(roomId, taskId, b) {
    const out = {};
    for (const key of ['status', 'questionId', 'order', 'ownerId']) if (b[key] !== undefined) out[key] = b[key];
    // 맡을 사람을 바꾸면 내가 다시 잠급니다(잠긴 내용에 맡을 사람을 적음). 제목·메모를 고칠 때도 같습니다.
    if (b.title === undefined && b.note === undefined && b.handoff === undefined && b.ownerId === undefined) return out;
    let now = null;
    try {
      const { tasks } = await this.api('GET', `/api/rooms/${roomId}/tasks`);
      now = (tasks || []).find((t) => t.id === taskId) || null;
    } catch { /* 방을 볼 수 없으면 서버가 거절합니다 */ }
    // 돌려보내기: 올린 사람에게 되돌릴 때는 다시 잠그지 않습니다(올린 사람이 잠근 내용 그대로, 그 사람이 다시 승인할 필요 없음).
    const creator = now && (Number.isSafeInteger(now.createdBy) ? now.createdBy : now.ownerId);
    const me = this.#me();
    if (b.title === undefined && b.note === undefined && b.handoff === undefined && b.ownerId !== undefined && b.ownerId === creator && (now.ownerId === me || b.ownerId === me)) return out;
    const opened = now ? this.openTask(now) : null;
    if (opened?.locked) throw refuse('locked', '이 할 일을 열 수 없어서 고치지 못했어요.');
    const title = b.title !== undefined ? oneLine(b.title, TASK_TITLE_MAX) : opened?.title || '';
    if (!title) throw refuse('bad_title', '할 일을 입력해 주세요.');
    const note = b.note !== undefined ? clean(b.note, TASK_NOTE_MAX) : opened?.note || '';
    const handoff = b.handoff !== undefined ? clean(b.handoff, TASK_HANDOFF_MAX) : opened?.handoff || '';
    const by = this.#me();
    const owner = b.ownerId !== undefined ? b.ownerId : opened?.ownerId ?? by;
    const current = await this.vault.currentRoomKey(roomId);
    return { ...out, body: this.#sealWith(current, roomId, KIND.task, { by, ...(Number.isSafeInteger(owner) && owner !== by ? { owner } : {}), title, note, ...(handoff ? { handoff } : {}) }), keyVersion: current.keyVersion };
  }

  async #sealGuide(roomId, b) {
    const text = String(b.aiGuide ?? '').trim();
    if (text.length > GUIDE_MAX) throw refuse('too_long', `AI 지침은 ${count(GUIDE_MAX)}자까지 쓸 수 있어요. 지금은 ${count(text.length)}자예요.`);
    if (!text) return { ...b, aiGuide: '' }; // 빈 값은 지우기입니다.
    // 지금 지침과 같은 글이면 보내지 않습니다. 잠근 값은 잠글 때마다 달라서, 서버는 같은 내용인지 알 수 없습니다
    // (그대로 보내면 방에 "AI 지침을 바꿨어요" 줄이 또 남습니다).
    const now = await this.api('GET', `/api/rooms/${roomId}`).then((snap) => this.openRoom(snap.room), () => null);
    if (now && !now.aiGuideLocked && now.aiGuide === text) {
      const { aiGuide, ...rest } = b;
      return rest;
    }
    const by = this.#me();
    const current = await this.vault.currentRoomKey(roomId);
    return { ...b, aiGuide: this.#sealWith(current, roomId, KIND.guide, { by, text }), aiGuideKey: current.keyVersion };
  }

  // 이 방의 참고 링크(http·https 주소, 한 줄에 하나씩 여러 개). 지침처럼 방 열쇠로 잠가 올리고, 같은 값이면 보내지 않습니다(방에 "바꿨어요" 줄이 또 남지 않게).
  async #sealLink(roomId, b) {
    const { value, problem } = cleanLinks(b.link);
    if (problem) throw refuse('bad_link', problem);
    if (!value) return { ...b, link: '' }; // 빈 값은 지우기입니다.
    const now = await this.api('GET', `/api/rooms/${roomId}`).then((snap) => this.openRoom(snap.room), () => null);
    if (now && !now.linkLocked && now.link === value) {
      const { link, ...rest } = b;
      return rest;
    }
    const by = this.#me();
    const current = await this.vault.currentRoomKey(roomId);
    return { ...b, link: this.#sealWith(current, roomId, KIND.link, { by, text: value }), linkKey: current.keyVersion };
  }

  // ---------- 풀기(받은 응답·실시간 이벤트)

  // 잠긴 글을 풀고, 안에 적힌 글쓴이(by)가 서버가 알려 준 글쓴이(authorId)와 같은지 봅니다.
  // messageId 를 주면 글 식별자(mid)가 이 방의 다른 글에서 이미 나왔는지도 봅니다(같은 잠긴 글을 베껴 넣은 것).
  #parse(m, authorId, messageId = null) {
    // 열쇠 번호가 없거나 잠긴 값의 모양이 아니면(잠기지 않은 채 온 글) 풀 것이 없습니다. 열 수 없는 글로 봅니다.
    if (!Number.isSafeInteger(m.keyVersion) || m.keyVersion <= 0 || typeof m.body !== 'string') throw new e2ee.E2eeError('decrypt_failed', '잠기지 않은 글이에요.');
    const content = JSON.parse(this.vault.decryptForRoom(m.roomId, KIND.message(m.kind), m.keyVersion, m.body));
    if (!content || typeof content !== 'object' || Array.isArray(content)) throw new e2ee.E2eeError('decrypt_failed', '글의 모양이 맞지 않아요.');
    if (!Number.isSafeInteger(content.by) || content.by !== authorId) throw new e2ee.E2eeError('decrypt_failed', '글쓴이가 맞지 않아요.');
    if (typeof content.mid !== 'string' || !content.mid) throw new e2ee.E2eeError('decrypt_failed', '글의 모양이 맞지 않아요.');
    // 이 글 번호로 이미 받아 둔 내용이 있고 글 식별자가 다르면, 서버가 다른 글의 잠긴 값을 이 자리에 넣은 것입니다. 받아 둔 것을 덮지 않고 열 수 없는 글로 봅니다
    // (이때는 그 식별자를 "이 자리에서 처음 쓰인 것"으로 적지 않습니다. 진짜 글이 제자리에서 열리지 않게 되는 일을 막습니다).
    const had = messageId !== null && Number.isSafeInteger(messageId) ? this.store?.get(m.roomId, messageId) : null;
    if (had && typeof had.mid === 'string' && had.mid !== content.mid) throw new e2ee.E2eeError('decrypt_failed', '이 Mac에 받아 둔 글과 다른 글이 같은 자리에 왔어요.');
    if (messageId !== null && !this.#firstUse(m.roomId, content.mid, messageId)) throw new e2ee.E2eeError('decrypt_failed', '같은 글이 다른 자리에 또 있어요.');
    return content;
  }

  // 글의 내용 덩어리를 얻습니다. 서버에 잠긴 내용이 남아 있으면 풀어서(그리고 이 Mac 의 보관소에 넣어 두고),
  // 서버가 보관 기한이 지나 내용을 지웠으면 이 Mac 에 받아 둔 것을 씁니다. 받아 둔 것이 없으면 'gone' 오류입니다.
  #contentOf(m, authorId, messageId = null) {
    const id = Number.isSafeInteger(m.id) ? m.id : messageId;
    if (isPurged(m)) {
      const kept = Number.isSafeInteger(id) ? this.store?.get(m.roomId, id) : null;
      // 받아 둔 내용의 글쓴이가 서버가 지금 알려 준 글쓴이와 달라도 보여 주지 않습니다(서버가 글쓴이 줄을 바꿔, 받아 둔 글을 남의 글로 보이게 하지 못하게).
      if (!kept || kept.by !== authorId) throw new e2ee.E2eeError('gone', '이 Mac에 받아 둔 내용이 없어요.');
      return kept;
    }
    let content;
    try {
      content = this.#parse(m, authorId, messageId);
    } catch (e) {
      // 열쇠가 없어 풀지 못한 글(비밀번호를 재설정해 열쇠를 다시 받는 중, 어디에도 남지 않은 열쇠): 이 Mac 에 받아 둔 내용이 있으면 그것을 보여 줍니다.
      // 받아 둔 내용은 전에 이 글을 풀어 확인한 것입니다. 내용이 바뀌었거나 글쓴이가 맞지 않는 글(decrypt_failed)에는 쓰지 않습니다.
      const kept = ['key_waiting', 'key_lost'].includes(e?.code) && Number.isSafeInteger(id) ? this.store?.get(m.roomId, id) : null;
      if (!kept || kept.by !== authorId) throw e;
      return kept;
    }
    if (Number.isSafeInteger(id) && id > 0 && this.store) {
      // 이 글 번호로 이미 받아 둔 내용과 글 식별자가 다르면(서버가 다른 글의 잠긴 값을 이 자리에 넣음) 받아 둔 것을 덮지 않고, 열 수 없는 글로 봅니다.
      if (!this.store.put(m.roomId, id, content)) throw new e2ee.E2eeError('decrypt_failed', '이 Mac에 받아 둔 글과 다른 글이 같은 자리에 왔어요.');
      this.#keepFiles(m.roomId, content.files);
    }
    return content;
  }

  // ---------- 전달 확인: 받은 글을 이 Mac 의 보관소에 넣고 서버에 알립니다 (docs/e2ee-design.md 0절)
  // 서버는 받을 사람 모두가 "받았다"고 알린 글의 내용과 첨부를 바로 지웁니다. 그래서 알리기 전에 아래를 모두 확인합니다.
  //   · 보관소가 디스크에 남기는 중이어야 합니다(키체인을 쓸 수 없어 메모리에만 두는 Mac 은 알리지 않음).
  //   · 서버가 지금 갖고 있는 그 내용을 방 열쇠로 풀어 확인했어야 합니다(열쇠가 없거나 풀기에 실패한 글은 알리지 않음.
  //     전에 받아 둔 내용이 보관소에 있어도, 지금 내용을 풀지 못했으면 알리지 않음).
  //   · 그 내용이 보관소에 들어 있고 디스크까지 쓰였어야 합니다.
  //   · 그 글에 붙은 첨부의 잠긴 내용도 이 Mac 에 받아 뒀어야 합니다(서버에 이미 없는 첨부는 더 받을 것이 없으므로 넘어감).

  /**
   * 서버가 준 글들(잠긴 채, bodyRev 가 붙은 것)을 보관소에 넣고, 받았다고 알려도 되는 글의 [글 번호, 내용의 판 번호] 목록을 돌려줍니다.
   * @param {object[]} messages 서버가 준 그대로의 글(실시간 이벤트의 data, GET /api/delivery 의 messages)
   * @returns {Promise<Array<[number, number]>>}
   */
  async receive(messages) {
    const store = this.store;
    if (!store || !Array.isArray(messages) || !messages.length) return [];
    await store.ready;
    if (!store.persistent) return [];
    const got = [];
    for (const m of messages) {
      if (!m || typeof m !== 'object' || m.deleted || m.kind === 'system' || isPurged(m)) continue;
      if (!Number.isSafeInteger(m.id) || m.id <= 0 || !Number.isSafeInteger(m.roomId) || !Number.isSafeInteger(m.bodyRev)) continue;
      let content;
      try {
        content = this.#parse(m, m.authorId, m.id);
      } catch {
        continue; // 열쇠를 아직 못 받았거나 열 수 없는 글: 알리지 않습니다(열쇠가 오면 다시 봄).
      }
      if (!store.put(m.roomId, m.id, content)) continue; // 받아 둔 것과 다른 글이 같은 자리에 옴: 덮지 않고, 받았다고 알리지도 않습니다.
      got.push({ m, content: JSON.stringify(content), keys: new Map((Array.isArray(content.files) ? content.files : []).map((f) => [String(f?.id ?? ''), f?.key])) });
    }
    if (!got.length) return [];
    store.flush();
    if (!store.persistent) return []; // 디스크에 쓰지 못했습니다(그 뒤로는 메모리에만 둠).
    const out = [];
    for (const { m, content, keys } of got) {
      // 보관소에 든 것이 방금 푼 그 내용이어야 합니다(보관소가 더 뒤에 고친 내용을 갖고 있어 넣지 않은 경우는 알리지 않음).
      const kept = store.get(m.roomId, m.id);
      if (!kept || JSON.stringify(kept) !== content) continue;
      let ok = true;
      for (const f of Array.isArray(m.meta?.files) ? m.meta.files : []) {
        if (!(await this.#haveFile(m.roomId, f?.id, keys.get(String(f?.id ?? ''))))) { ok = false; break; }
      }
      if (ok && store.persistent) out.push([m.id, m.bodyRev]);
    }
    return out;
  }

  // 받은 첨부 바이트가 그 글에 든 파일 열쇠로 실제로 풀리는지(서버가 엉뚱한 바이트를 주고 "받았다"는 확인을 받아 내 진짜 파일을 지우지 못하게).
  #fileOpens(roomId, bytes, key) {
    try {
      const k = Buffer.from(String(key || ''), 'base64url');
      if (k.length !== 32) return false;
      e2ee.decryptBytes(k, bytes, { roomId, kind: KIND.file, keyVersion: FILE_KEY_VERSION });
      return true;
    } catch {
      return false;
    }
  }

  // 이 첨부의 잠긴 내용이 이 Mac 에 있는지(그리고 그 글의 파일 열쇠로 풀리는지). 없으면 지금 받아 둡니다.
  // 서버에 이미 없는 파일(404)은 더 받을 것이 없으므로 있는 것으로 칩니다(같은 계정의 다른 Mac 이 먼저 받아 서버가 지운 경우와 구분할 수 없음).
  async #haveFile(roomId, fileId, key) {
    const id = String(fileId ?? '');
    if (!/^[\w-]+$/.test(id)) return true; // 파일 번호가 아닌 값: 받을 것이 없습니다.
    const kept = this.store.readFile(id);
    if (kept && this.#fileOpens(roomId, kept, key)) return true;
    if (!this.download) return false;
    try {
      const { bytes } = await this.download(`/api/rooms/${roomId}/files/${id}`);
      if (!this.#fileOpens(roomId, bytes, key)) return false; // 풀리지 않는 바이트: 받은 것으로 치지 않습니다.
      return !!this.store?.writeFile(id, bytes);
    } catch (e) {
      return e?.code === 'no_file' || e?.status === 404;
    }
  }

  /** 받은 글들을 보관소에 넣고, 넣은 것을 서버에 알립니다. 알린 글 수를 돌려줍니다. */
  async confirm(messages) {
    const items = await this.receive(messages);
    if (items.length) await this.api('POST', '/api/delivery/ack', { items });
    return items.length;
  }

  /**
   * 따라잡기: 서버가 아직 갖고 있고 내가 받았다고 알리지 않은 글을 끝까지 받아 보관소에 넣고 알립니다
   * (앱이 꺼져 있거나 연결이 끊겨 있던 동안의 글, 열어 보지 않은 스레드의 댓글, 고친 글, 내가 쓴 글 포함).
   * 풀지 못한 글은 알리지 않으므로 서버에 남고, 다음 따라잡기에서 다시 받습니다.
   * @param {() => boolean} [go] false 를 돌려주면 그만둡니다(로그아웃 등)
   */
  async drain(go = () => true) {
    let after = 0;
    let confirmed = 0;
    for (;;) {
      const out = await this.api('GET', `/api/delivery?after=${after}`);
      const list = Array.isArray(out?.messages) ? out.messages : [];
      if (!list.length || !go()) break;
      confirmed += await this.confirm(list);
      const last = list[list.length - 1]?.id;
      if (!out.more || !Number.isSafeInteger(last) || last <= after || !go()) break;
      after = last;
    }
    return confirmed;
  }

  // 글에 붙은 첨부의 잠긴 내용을 이 Mac 으로 받아 둡니다(서버가 내용을 지운 뒤에도 열 수 있게). 뒤에서 하나씩 받고, 실패하면 다음에 다시 봅니다.
  #keepFiles(roomId, files) {
    if (!this.store?.persistent || !this.download) return;
    for (const f of Array.isArray(files) ? files : []) {
      const id = String(f?.id ?? '');
      if (!/^[\w-]+$/.test(id) || this.caching.has(id) || this.store.hasFile(id)) continue;
      this.caching.add(id);
      this.keeping = (this.keeping || Promise.resolve()).then(async () => {
        try {
          const { bytes } = await this.download(`/api/rooms/${roomId}/files/${id}`);
          if (this.#fileOpens(roomId, bytes, f.key)) this.store?.writeFile(id, bytes); // 그 글의 파일 열쇠로 풀리는 것만 받아 둡니다.
        } catch { /* 서버에 이미 없거나 연결 문제: 다음에 그 글을 다시 볼 때 다시 받습니다 */ }
        this.caching.delete(id);
      });
    }
  }

  // 이 글 식별자를 이 방에서 처음 쓴 글이 이 글인지. 같은 식별자가 두 글에서 나오면 번호가 큰(뒤의) 글을 열 수 없는 글로 봅니다.
  #firstUse(roomId, mid, messageId) {
    if (!Number.isSafeInteger(messageId)) return true;
    let seen = this.mids.get(roomId);
    if (!seen || seen.size > MID_MAX) this.mids.set(roomId, (seen = new Map()));
    const first = seen.get(mid);
    if (first === undefined || messageId <= first) {
      seen.set(mid, messageId);
      return true;
    }
    return false;
  }

  /**
   * 글 하나를 풉니다. 화면이 쓰던 모양 그대로(body 는 본문, meta.title·sources·note·files) 돌려줍니다.
   * 풀지 못하면 body 를 비우고 locked 를 붙입니다: 'waiting'(열쇠를 기다리는 중) · 'failed'(열 수 없는 글). 오류를 던지지 않습니다.
   */
  openMessage(m) {
    if (!m || typeof m !== 'object') return m;
    const { keyVersion, ...rest } = m;
    const out = { ...rest, meta: { ...(m.meta || {}) } };
    if (m.decision) out.decision = this.openDecision(m.decision);
    if (m.deleted) {
      // 지운 글: 화면에는 지운 메시지로 보입니다. 이 Mac 에 받아 둔 내용과 첨부는 글쓴이 본인이 지운 것이 확인될 때만 지웁니다
      // (글쓴이의 앱이 [방, 글, 글 식별자]에 서명해 올린 값을, 내가 기억해 둔 글쓴이의 서명 열쇠로 확인). 서버가 "지움"으로만 표시한 글은 남겨 둡니다.
      const kept = Number.isSafeInteger(m.id) ? this.store?.get(m.roomId, m.id) : null;
      if (kept && typeof kept.mid === 'string' && kept.by === m.authorId && typeof m.deleteSig === 'string') {
        let signed = false;
        try { signed = this.vault.signedByCurrent(m.authorId, e2ee.deleteMessage({ roomId: m.roomId, messageId: m.id, mid: kept.mid }), m.deleteSig); } catch {}
        if (signed) this.store.remove(m.roomId, m.id);
      }
      delete out.deleteSig;
      return { ...out, body: '' };
    }
    delete out.purged;
    // 서버가 만든 안내 글(누가 AI 지침을 바꿨다 등)만 평문입니다. 그 밖의 글이 잠기지 않은 채 오면 열 수 없는 글로 봅니다.
    if (m.kind === 'system') return out;
    // 서버가 준 meta 에 내용처럼 보이는 칸이 있으면 지웁니다. 제목·조사한 곳·메모는 잠긴 덩어리에서 나온 값만 씁니다.
    for (const k of CONTENT_META) delete out.meta[k];
    let content;
    try {
      content = this.#contentOf(m, m.authorId, m.id ?? null);
    } catch (e) {
      delete out.meta.files;
      return { ...out, body: '', locked: lockOf(e) };
    }
    const text = typeof content.text === 'string' ? content.text : '';
    if (typeof content.title === 'string') out.meta.title = content.title;
    if (typeof content.sources === 'string') out.meta.sources = content.sources;
    if (m.kind === 'decision') {
      out.meta.note = typeof content.note === 'string' ? content.note : '';
      out.body = out.meta.note || String(m.meta?.outcome || '');
    } else if (m.kind === 'decision_request') out.body = out.meta.title || '';
    else out.body = text;
    // 질문에 붙은 고른 글: 알려진 칸만 남겨 meta.quotes 로 넘기고, 본문 끝의 옛 앱용 꼬리를 뗍니다.
    if (m.kind === 'question' && Array.isArray(content.quotes) && content.quotes.length) {
      const quotes = cleanQuotes(content.quotes);
      if (quotes.length) out.meta.quotes = quotes;
      out.body = withoutTail(text, content.quotes.length);
    }
    out.meta.files = this.#rememberFiles(m, content.files);
    if (!out.meta.files.length) delete out.meta.files;
    return out;
  }

  // 글에 든 첨부 정보를 기억하고(파일 열쇠는 여기에만 둠), 화면에는 이름·종류·크기만 넘깁니다.
  // 서버가 그 글에 붙었다고 알려 준 파일 번호만 받습니다(남의 파일 번호를 적어 넣어 그 파일의 열쇠를 바꿔치기하지 못하게).
  #rememberFiles(m, files) {
    const attached = new Set((m.meta?.files || []).map((f) => String(f?.id)));
    const out = [];
    for (const f of Array.isArray(files) ? files : []) {
      const id = String(f?.id ?? '');
      if (!attached.has(id) || !/^[\w-]+$/.test(id) || typeof f.key !== 'string') continue;
      const key = Buffer.from(f.key, 'base64url');
      if (key.length !== 32) continue;
      const info = { roomId: m.roomId, key, name: String(f.name || '파일').slice(0, 200), mime: String(f.mime || 'application/octet-stream').slice(0, 100), size: Number(f.size) || 0 };
      this.files.set(id, info);
      out.push({ id, name: info.name, mime: info.mime, size: info.size, image: IMAGE_MIME.includes(info.mime) });
    }
    return out;
  }

  /** 판정 기록 하나: 잠긴 제목·메모를 풀어 title·note 로 돌려줍니다. 서버가 닫은 요청(새 답으로 바뀜·나감)은 내용이 없습니다. */
  openDecision(d) {
    if (!d || typeof d !== 'object') return d;
    const { body, keyVersion, ...out } = d;
    if (!body) return { ...out, title: '', note: '' };
    try {
      // 판정 기록에는 방에 남는 판정 글과 같은 값이 들어 있습니다(식별자가 같으므로 여기서는 견주지 않음). 판정한 사람이 올린 것이어야 합니다.
      const content = this.#parse({ roomId: d.roomId, kind: 'decision', keyVersion, body }, d.decidedBy);
      return { ...out, title: String(content.title || ''), note: String(content.note || '') };
    } catch (e) {
      return { ...out, title: '', note: '', locked: lockOf(e) };
    }
  }

  openArtifact(a) {
    if (!a || typeof a !== 'object') return a;
    const { body, keyVersion, ...out } = a;
    try {
      const c = JSON.parse(this.vault.decryptForRoom(a.roomId, KIND.artifact, keyVersion, body));
      // 마지막으로 고친 사람이 올린 것이어야 합니다(같은 방의 다른 산출물과 맞바꾼 것을 알아봄).
      if (!c || typeof c !== 'object' || !Number.isSafeInteger(c.by) || c.by !== a.updatedBy) throw new e2ee.E2eeError('decrypt_failed', '올린 사람이 맞지 않아요.');
      const url = typeof c.url === 'string' && /^https?:\/\//.test(c.url) ? c.url : ''; // 풀어 보니 http(s) 주소가 아니면 링크로 쓰지 않습니다.
      return { ...out, kind: String(c.kind || '기타'), title: String(c.title || ''), url, ref: String(c.ref || '') };
    } catch (e) {
      return { ...out, kind: '', title: '', url: '', ref: '', locked: lockOf(e) };
    }
  }

  /** 할 일 하나를 풉니다: 잠긴 body·keyVersion 대신 title·note 를 채웁니다. 풀지 못하면 빈 값과 locked 를 붙입니다. */
  openTask(t) {
    if (!t || typeof t !== 'object') return t;
    const { body, keyVersion, ...out } = t;
    try {
      const c = JSON.parse(this.vault.decryptForRoom(t.roomId, KIND.task, keyVersion, body));
      // 올린 사람(createdBy, 예전 행은 맡은 사람)이 잠근 것이고, 잠긴 내용의 맡을 사람(owner, 없으면 잠근 사람)이 맡은 사람과 같아야 합니다
      // (같은 방의 다른 사람의 할 일과 맞바꾸거나, 서버가 맡은 사람을 바꿔 친 것을 알아봄).
      const creator = Number.isSafeInteger(t.createdBy) ? t.createdBy : t.ownerId;
      // 돌려보낸 할 일은 잠근 사람 자신이 맡은 사람이 되므로 그것도 받습니다(남의 것을 내 것처럼 바꿀 수는 없음).
      const owner = c && Object.hasOwn(c, 'owner') ? c.owner : c?.by;
      if (!c || typeof c !== 'object' || !Number.isSafeInteger(c.by) || c.by !== creator || (owner !== t.ownerId && t.ownerId !== c.by)) throw new e2ee.E2eeError('decrypt_failed', '맡은 사람이 맞지 않아요.');
      return { ...out, title: String(c.title || ''), note: String(c.note || ''), handoff: String(c.handoff || '') };
    } catch (e) {
      return { ...out, title: '', note: '', handoff: '', locked: lockOf(e) };
    }
  }

  /** "이 단계에서 할 일 없음" 표시 하나를 풉니다: 잠긴 body·keyVersion 대신 note 를 채웁니다. 풀지 못하면 빈 값과 locked 를 붙입니다. */
  openPass(p) {
    if (!p || typeof p !== 'object') return p;
    const { body, keyVersion, ...out } = p;
    try {
      const c = JSON.parse(this.vault.decryptForRoom(p.roomId, KIND.pass, keyVersion, body));
      // 표시한 사람이 그 단계에 잠근 것이어야 합니다(다른 사람·다른 단계의 표시와 맞바꾼 것을 알아봄).
      if (!c || typeof c !== 'object' || !Number.isSafeInteger(c.by) || c.by !== p.userId || c.stageId !== p.stageId) throw new e2ee.E2eeError('decrypt_failed', '표시한 사람이 맞지 않아요.');
      return { ...out, note: String(c.note || '') };
    } catch (e) {
      return { ...out, note: '', locked: lockOf(e) };
    }
  }

  /** 지금 단계에 "이 단계에서 할 일 없음"을 표시합니다. 표시한 뒤의 전체 목록(푼 것)을 돌려줍니다. */
  async passStage(roomId, stageId, { note = '', byAi = false } = {}) {
    return (await this.request('POST', `/api/rooms/${roomId}/stage/pass`, { stageId, note, byAi })).passes;
  }

  /** 내 "할 일 없음" 표시를 지웁니다. */
  async cancelPass(roomId, stageId) {
    return (await this.request('POST', `/api/rooms/${roomId}/stage/pass/cancel`, { stageId })).passes;
  }

  // ---------- 작업 흐름: 할 일과 단계 넘기기(화면은 api 통로로, 내 AI 실행부는 이 함수들로 씁니다. docs/flow-design.md 8절)

  /** 이 방의 할 일 목록(푼 것). */
  async listTasks(roomId) {
    return (await this.request('GET', `/api/rooms/${roomId}/tasks`)).tasks;
  }

  /** 할 일을 올립니다. items: [{ stageId, title, note?, byAi? }]. 올린 뒤의 전체 목록(푼 것)을 돌려줍니다. */
  async addTasks(roomId, items) {
    return (await this.request('POST', `/api/rooms/${roomId}/tasks`, { items })).tasks;
  }

  /** 할 일을 고칩니다. patch: { status?, title?, note?, questionId?, order? }. 고친 뒤의 전체 목록(푼 것)을 돌려줍니다. */
  async updateTask(roomId, taskId, patch) {
    return (await this.request('PATCH', `/api/rooms/${roomId}/tasks/${taskId}`, patch)).tasks;
  }

  /** 지금 단계(from)를 끝내고 다음 단계로 넘깁니다. 끝나지 않은 할 일이 있으면 open_tasks 오류가 나고, force 면 그대로 넘깁니다. */
  async advanceStage(roomId, from, { force = false } = {}) {
    return (await this.request('POST', `/api/rooms/${roomId}/stage/advance`, { from, ...(force ? { force: true } : {}) })).room;
  }

  // 방 정보의 AI 지침과 참고 링크. 링크를 모르는 예전 서버의 방 정보에는 link 가 없습니다(그대로 둠: 화면이 링크 칸을 숨김).
  openRoom(room) {
    if (!room || typeof room !== 'object') return room;
    let out = room;
    if (room.aiGuide !== undefined) out = this.#openGuide(out);
    if (room.link !== undefined) out = this.#openLink(out);
    return out;
  }

  #openGuide(room) {
    const { aiGuideKey, aiGuideBy, ...out } = room;
    if (!room.aiGuide) return { ...out, aiGuide: '' };
    try {
      const c = JSON.parse(this.vault.decryptForRoom(room.id, KIND.guide, aiGuideKey, room.aiGuide));
      if (!c || typeof c !== 'object' || typeof c.text !== 'string' || !Number.isSafeInteger(c.by) || c.by !== aiGuideBy) throw new e2ee.E2eeError('decrypt_failed', '올린 사람이 맞지 않아요.');
      return { ...out, aiGuide: c.text };
    } catch (e) {
      return { ...out, aiGuide: '', aiGuideLocked: lockOf(e) };
    }
  }

  // 링크를 풀고, 올린 사람이 맞는지와 http·https 주소인지 다시 봅니다(잠근 값을 바꿔 다른 스킴을 넣지 못하게).
  #openLink(room) {
    const { linkKey, linkBy, ...out } = room;
    if (!room.link) return { ...out, link: '' };
    try {
      const c = JSON.parse(this.vault.decryptForRoom(room.id, KIND.link, linkKey, room.link));
      if (!c || typeof c !== 'object' || typeof c.text !== 'string' || !Number.isSafeInteger(c.by) || c.by !== linkBy) throw new e2ee.E2eeError('decrypt_failed', '올린 사람이 맞지 않아요.');
      const { value, problem } = cleanLinks(c.text);
      if (problem || !value) throw new e2ee.E2eeError('decrypt_failed', '링크 모양이 맞지 않아요.');
      return { ...out, link: value };
    } catch (e) {
      return { ...out, link: '', linkLocked: lockOf(e) };
    }
  }

  // 고정된 글의 미리보기(제목과 본문 앞부분)
  #openPin(p) {
    const m = this.openMessage({ id: p.messageId, roomId: p.roomId, kind: p.kind, authorId: p.authorId, keyVersion: p.keyVersion, body: p.body, meta: {} });
    const { body, keyVersion, ...out } = p;
    // body 는 공지 줄의 한 줄 미리보기, full 은 펼쳤을 때 보여 줄 원문(줄바꿈·코드 블록 그대로)입니다.
    return { ...out, title: m.meta.title || '', body: oneLine(m.body, 140), full: typeof m.body === 'string' ? m.body : '', ...(m.locked ? { locked: m.locked } : {}) };
  }

  // 방 목록의 마지막 글 미리보기
  #preview(last) {
    const m = this.openMessage(last);
    // id: 그 글의 번호(내 AI 바로 쓰기를 켠 때의 기준 번호를 잡는 데 씁니다. autoAnswer.mjs)
    return { id: m.id, authorName: m.authorName, authorIsAi: m.authorIsAi, kind: m.kind, body: oneLine(m.body, 90), createdAt: m.createdAt, ...(m.locked ? { locked: m.locked } : {}) };
  }

  // 제목만 필요한 줄(내 차례, 열린 판정 요청): 판정 요청은 그 제목, 질문은 첫 줄
  #titled(item) {
    const { body, keyVersion, ...out } = item;
    const m = this.openMessage({ id: item.messageId ?? item.id, roomId: item.roomId, kind: item.kind, authorId: item.authorId, keyVersion, body, meta: {} });
    return { ...out, title: item.kind === 'decision_request' ? m.meta.title || '' : firstLine(m.body, 80), ...(m.locked ? { locked: m.locked } : {}) };
  }

  /** 방 서버 응답에 든 잠긴 내용을 풉니다. 모양을 모르는 응답은 그대로 돌려줍니다. */
  open(method, path, out) {
    if (!out || typeof out !== 'object') return out;
    const p = String(path).split('?')[0];
    if (p === '/api/my-turn') {
      const list = (items) => (Array.isArray(items) ? items.map((it) => this.#titled(it)) : items);
      return { ...out, decisions: list(out.decisions), questions: list(out.questions), waiting: list(out.waiting) };
    }
    if (p === '/api/rooms' && method === 'GET') {
      return { ...out, rooms: Array.isArray(out.rooms) ? out.rooms.map((r) => (r.last ? { ...r, last: this.#preview(r.last) } : r)) : out.rooms };
    }
    if (/^\/api\/rooms\/\d+\/decisions\/export$/.test(p)) return this.#openExport(out);
    const o = { ...out };
    const seen = [];
    for (const key of ['messages', 'replies', 'questions']) if (Array.isArray(o[key])) seen.push(...(o[key] = o[key].map((m) => this.openMessage(m))));
    for (const key of ['message', 'root']) if (o[key] && typeof o[key] === 'object') seen.push((o[key] = this.openMessage(o[key])));
    this.#tell(seen);
    if (o.room) o.room = this.openRoom(o.room);
    if (Array.isArray(o.pins)) o.pins = o.pins.map((x) => this.#openPin(x));
    if (Array.isArray(o.artifacts)) o.artifacts = o.artifacts.map((a) => this.openArtifact(a));
    if (Array.isArray(o.tasks)) o.tasks = o.tasks.map((t) => this.openTask(t));
    if (Array.isArray(o.passes)) o.passes = o.passes.map((x) => this.openPass(x));
    if (Array.isArray(o.decisions)) o.decisions = o.decisions.map((d) => this.openDecision(d));
    if (o.decision && typeof o.decision === 'object') o.decision = this.openDecision(o.decision);
    if (Array.isArray(o.openRequests)) o.openRequests = o.openRequests.map((r) => this.#titled(r));
    // 방을 통째로 읽은 응답에는 이 방의 열쇠 상태를 붙입니다(화면이 "열쇠를 기다리는 중"을 보여 주는 데 씀).
    if (o.room?.id && Array.isArray(o.members)) o.keyState = this.vault.roomState(o.room.id);
    return o;
  }

  // 푼 글(풀지 못해 locked 가 붙은 것, 지운 것 포함)을 찾기 색인에 알립니다. 알리다 난 오류가 응답을 막지 않게 합니다.
  #tell(messages) {
    if (!this.onMessages || !messages.length) return;
    try { this.onMessages(messages); } catch {}
  }

  // 결정 내보내기: 판정과 그 질문·AI 답을 풀어, 화면이 Markdown 으로 만들 수 있는 모양으로 돌려줍니다.
  #openExport(out) {
    return {
      ...out,
      decisions: (out.decisions || []).map((d) => {
        const question = d.question ? this.openMessage(d.question) : null;
        const answer = d.answer ? this.openMessage(d.answer) : null;
        return {
          ...this.openDecision(d),
          question: question ? { body: question.body, authorName: question.authorName, authorIsAi: question.authorIsAi, createdAt: question.createdAt, ...(question.locked ? { locked: question.locked } : {}) } : null,
          answer: answer ? { title: answer.meta.title || '', body: answer.body, sources: answer.meta.sources || '', authorName: answer.authorName, createdAt: answer.createdAt, ...(answer.locked ? { locked: answer.locked } : {}) } : null,
        };
      }),
    };
  }

  /** 방 서버가 보낸 실시간 메시지에 든 잠긴 내용을 풉니다(그 밖의 메시지는 그대로). */
  openEvent(msg) {
    if (msg?.type !== 'event' || !msg.data) return msg;
    if (msg.event === 'message.created' || msg.event === 'message.updated') {
      const data = this.openMessage(msg.data);
      this.#tell([data]);
      return { ...msg, data };
    }
    if (msg.event === 'decision.created') return { ...msg, data: this.openDecision(msg.data) };
    if (msg.event === 'pins.changed' && Array.isArray(msg.data)) return { ...msg, data: msg.data.map((p) => this.#openPin(p)) };
    if (msg.event === 'artifacts.changed' && Array.isArray(msg.data)) return { ...msg, data: msg.data.map((a) => this.openArtifact(a)) };
    if (msg.event === 'tasks.changed' && Array.isArray(msg.data)) return { ...msg, data: msg.data.map((t) => this.openTask(t)) };
    if (msg.event === 'passes.changed' && Array.isArray(msg.data)) return { ...msg, data: msg.data.map((x) => this.openPass(x)) };
    if (msg.event === 'room.changed') return { ...msg, data: this.openRoom(msg.data) };
    return msg;
  }

  /**
   * 알림(멘션·질문·스레드·판정 요청·답·판정·기한)에 보여 줄 글을 채웁니다. 서버는 어느 방의 어느 글인지만 알려 주므로,
   * 그 글을 받아 풀어서 body 를 만듭니다. 받지 못했거나 풀지 못하면 body 없이 돌려줍니다(알림은 제목만으로 뜹니다).
   */
  async describeNotify(msg) {
    // 분담 요청·돌려보냄 알림: 그 할 일을 풀어 제목을 채웁니다(서버는 제목을 모름).
    if (msg?.type === 'notify' && ['assign', 'returned'].includes(msg.kind) && msg.roomId && msg.taskId) {
      try {
        const t = this.openTask((await this.api('GET', `/api/rooms/${msg.roomId}/tasks`)).tasks?.find((x) => x.id === msg.taskId));
        return t && !t.locked ? { ...msg, taskTitle: oneLine(t.title, 60) } : msg;
      } catch {
        return msg;
      }
    }
    if (msg?.type !== 'notify' || !msg.roomId || !msg.messageId || !['mention', 'thread', 'question', 'decision_request', 'answer', 'decision', 'due'].includes(msg.kind)) return msg;
    try {
      const { message: m } = await this.request('GET', `/api/rooms/${msg.roomId}/messages/${msg.messageId}`);
      if (!m || m.locked || m.deleted) return msg;
      const titled = ['decision_request', 'decision', 'ai_draft'].includes(m.kind);
      const body = ['mention', 'thread', 'question'].includes(msg.kind) ? oneLine(m.body, 120) : titled ? m.meta.title || '' : firstLine(m.body, 80);
      return { ...msg, body };
    } catch {
      return msg;
    }
  }

  // ---------- 첨부 파일

  /**
   * 파일을 새 열쇠로 잠가 올립니다. 서버에는 잠긴 내용과 크기만 남습니다.
   * 이름·종류·열쇠는 이 파일을 붙인 글을 보낼 때 그 글 안에 잠겨 들어갑니다(#sealMessage).
   */
  async uploadFile(roomId, bytes, { name, mime }) {
    const plain = Buffer.from(bytes);
    if (plain.length > FILE_MAX) throw refuse('file_too_large', `파일 하나는 20MB까지 올릴 수 있어요. ${name} 파일이 더 커요.`);
    const key = e2ee.newKey();
    const { file } = await this.upload(`/api/rooms/${roomId}/files`, e2ee.encryptBytes(key, plain, { roomId, kind: KIND.file, keyVersion: FILE_KEY_VERSION }));
    const info = { roomId, key, name: String(name || '파일').slice(0, 200), mime: String(mime || 'application/octet-stream').slice(0, 100), size: plain.length };
    this.files.set(String(file.id), info);
    return { id: String(file.id), name: info.name, mime: info.mime, size: info.size, image: IMAGE_MIME.includes(info.mime) };
  }

  /** 첨부를 받아 풉니다. 열쇠를 아직 모르는 파일이면 그 파일이 붙은 글을 받아 풀어서 열쇠를 찾습니다. */
  async downloadFile(roomId, fileId) {
    const id = String(fileId);
    // 이 Mac 에 받아 둔 잠긴 내용이 있으면 그것을 쓰고, 없으면 서버에서 받아 이 Mac 에도 둡니다.
    let bytes = this.store?.readFile(id) || null;
    let messageId = null;
    if (!bytes) {
      try {
        ({ bytes, messageId } = await this.download(`/api/rooms/${roomId}/files/${id}`));
      } catch (e) {
        if (e?.code === 'no_file' || e?.status === 404) throw new e2ee.E2eeError('gone', '이 파일은 서버의 보관 기한이 지났고, 이 Mac에 받아 둔 것도 없어요.');
        throw e;
      }
      this.store?.writeFile(id, bytes);
    }
    let f = this.files.get(id);
    if ((!f || f.roomId !== roomId) && messageId) {
      await this.request('GET', `/api/rooms/${roomId}/messages/${Number(messageId)}`).catch(() => {});
      f = this.files.get(id);
    }
    if (!f || f.roomId !== roomId) throw new e2ee.E2eeError('key_waiting', NO_FILE_KEY);
    return { bytes: e2ee.decryptBytes(f.key, bytes, { roomId, kind: KIND.file, keyVersion: FILE_KEY_VERSION }), name: f.name, mime: f.mime };
  }
}

// 글 식별자: 앱이 글마다 새로 만드는 무작위 값(16바이트).
function newMid() {
  return crypto.randomBytes(16).toString('base64url');
}

// 서버에 두는 "나만 읽는 값"의 잠금(docs/e2ee-design.md "나만 읽는 값(방 기억·작업 공간)"). 방 기억처럼 내 모든 Mac·iPhone이 같이 쓰되 서버는 읽지 못하는 값이에요.
// remote.mjs 의 sealToSelf 는 전송용이라 쓰지 않아요(방향이 꼭 있어야 하고 5분이 지나면 풀리지 않음). 쓰는 원시 함수는 같아요.
//
// 잠그는 법(기존 e2ee 원시 함수만 씀)
//   1. 값마다 새 열쇠(32바이트)를 만들어 내 공개 열쇠로 sealKey 해요. 맥락 글은 "sealed/v1|kind=<종류>|user=<번호>|key=<키>|rev=<판>"이에요.
//   2. 본문(JSON)은 그 새 열쇠로 encryptText 해요(종류 'sealed.<종류>', 방 자리에 사용자 번호, 열쇠 번호 자리에 판 번호).
//   → 다른 사용자·다른 키·다른 판의 값과 바꿔 끼우면 풀리지 않아요. 시각 검사는 없어요(언제 열어도 풀림).
//   3. 판 번호(rev)는 쓸 때마다 1씩 올려요. 기기는 본 적 있는 가장 큰 판을 기억해서, 서버가 더 낮은 판을 주면 받지 않아요(되돌리기 막기, checkRev).
//
// 모양: body = "s1.<종류>.<판>.<잠긴 열쇠(v1.4조각)>.<잠긴 본문(v1.3조각)>" (점으로 나눈 10조각). 서버는 앞의 세 조각(종류·판)만 확인해요.
// 서버와 주고받기(saveSealed): PUT /api/me/sealed/:key { baseRev, body } 가 409 stale 이면 서버 값을 받아 합친 뒤(merge) 다시 보내요.
//   그 사이 계정이 바뀌었으면(alive() 가 false) 다시 읽거나 보내지 않아요(앞 계정의 값이 다음 계정에 들어가지 않게).
// Electron·Node 전용 API 를 쓰지 않아요(방 핵심의 규칙, app/test/core.test.mjs).
import { E2eeError, decryptText, encryptText, newKey, openKey, sealKey, sha256Hex, sign, verify } from './e2ee.mjs';
import { canonical } from './remote.mjs';
import { koT } from './i18n/index.mjs';

export const SEALED_BODY_MAX = 256 * 1024; // 서버가 받는 body 의 상한(글자 수, 서버 server.js 와 같음)
// botmem: 방 기억(user_sealed) · ws: 작업 공간의 보이기용 값(room_workspaces.sealed, 키 ws:<방>)
// svcbot: 서비스 봇의 목적·지시·플랫폼·폴더(svc_bots.sealed, 키 svcbot:<봇>) · svcrun: 서비스 봇 실행 요약(svc_bot_runs.sealed_summary, 키 svcrun:<실행>, 판 1)
// svctrig: 서비스 봇 트리거의 지시문(svc_bot_triggers.sealed, 키 svctrig:<트리거>) · memo: 내 메모의 글(memos.sealed, 키 memo:<메모 번호>, core/memos.mjs)
// style: 내 방식(사람마다 하나, user_sealed, 키 style:mine, core/myStyle.mjs: 일의 모양만 담고 대화 내용은 담지 않음)
// usage: 에이전트 사용 한도의 마지막 값(계정 상태 aiUsage, 키 usage:mine, core/accountUsage.mjs. 판 자리에 읽은 시각)
export const SEALED_KINDS = ['botmem', 'ws', 'svcbot', 'svcrun', 'svctrig', 'memo', 'style', 'usage'];
// 키 모양: "<종류>:<이름>"(예: botmem:12). 서버와 같은 규칙이에요.
const KEY_RE = /^([a-z]{1,20}):([A-Za-z0-9_-]{1,64})$/;
export const isSealedKey = (key) => typeof key === 'string' && KEY_RE.test(key) && SEALED_KINDS.includes(key.split(':')[0]);
export const sealedKind = (key) => (isSealedKey(key) ? key.split(':')[0] : '');

const bad = (message) => new E2eeError('bad_format', message);
// 화면까지 닿는 안내: message 는 한국어 그대로, key 로 화면이 보는 사람의 언어로 그려요(core.sealed.*).
const keyed = (code, key) => new E2eeError(code, koT(key), key);
const userOf = (me) => {
  if (!me || !Number.isSafeInteger(me.userId) || me.userId <= 0 || typeof me.publicKey !== 'string') throw new E2eeError('bad_key', 'no own key');
  return me.userId;
};
const checkArgs = (key, rev) => {
  if (!isSealedKey(key)) throw bad('bad key name');
  if (!Number.isSafeInteger(rev) || rev <= 0) throw bad('판 번호가 맞지 않아요.'); // hangul-ok: bad_format 은 화면에 core.e2ee.openFail 로 보이고 이 글은 기록(logDetail)에만 남아요
};
const context = (kind, userId, key, rev) => `sealed/v1|kind=${kind}|user=${userId}|key=${key}|rev=${rev}`;
/** 잠긴 열쇠 조각의 맥락 글. 본문은 그대로 두고 열쇠 조각만 새 공개 열쇠로 다시 잠글 때 써요(keyCarry.mjs). */
export function sealedContext(kind, userId, key, rev) {
  checkArgs(key, rev);
  if (sealedKind(key) !== kind) throw bad('bad key name');
  return context(kind, userId, key, rev);
}
const about = (kind, userId, rev) => ({ roomId: userId, kind: `sealed.${kind}`, keyVersion: rev });

/** 잠긴 값의 앞머리(종류·판). 모양이 맞지 않으면 null. 서버도 같은 규칙으로 봐요. */
export function sealedHead(body) {
  if (typeof body !== 'string' || body.length > SEALED_BODY_MAX) return null;
  const p = body.split('.');
  if (p.length !== 10 || p[0] !== 's1' || !SEALED_KINDS.includes(p[1]) || !/^\d{1,15}$/.test(p[2])) return null;
  const rev = Number(p[2]);
  return Number.isSafeInteger(rev) && rev > 0 ? { kind: p[1], rev } : null;
}

/**
 * JSON 으로 바꿀 수 있는 값을 내 공개 열쇠로 잠가요(서버에 둘 값).
 * @param {any} json @param {{userId:number, publicKey:string}} me @param {{key:string, rev:number}} o 키와 이번에 쓸 판(서버의 baseRev + 1)
 * @returns {string} body
 */
export function sealAtRest(json, me, { key, rev } = {}) {
  const userId = userOf(me);
  checkArgs(key, rev);
  const kind = sealedKind(key);
  const k = newKey();
  try {
    const sealedKey = sealKey(k, me.publicKey, context(kind, userId, key, rev));
    // 본문 안에도 키·판을 넣어 풀 때 한 번 더 맞춰 봐요.
    const c = encryptText(k, JSON.stringify({ key, rev, value: json ?? null }), about(kind, userId, rev));
    const body = `s1.${kind}.${rev}.${sealedKey}.${c}`;
    if (body.length > SEALED_BODY_MAX) throw keyed('too_large', 'core.sealed.tooLarge');
    return body;
  } finally {
    k.fill(0);
  }
}

/**
 * sealAtRest 로 잠근 값을 내 개인 열쇠로 풀어요. 다른 사용자·키·판의 값이면 던져요.
 * @param {string} body @param {{userId:number, publicKey:string, privateKey:Uint8Array}} me @param {{key:string, rev:number}} o 서버가 알려 준 키와 판
 */
export function openAtRest(body, me, { key, rev } = {}) {
  const userId = userOf(me);
  checkArgs(key, rev);
  const head = sealedHead(body);
  if (!head) throw bad('sealed value has a bad shape');
  const kind = sealedKind(key);
  if (head.kind !== kind || head.rev !== rev) throw new E2eeError('swapped', 'value belongs to another key or revision');
  const p = body.split('.');
  const k = openKey(p.slice(3, 7).join('.'), me.privateKey, context(kind, userId, key, rev));
  try {
    const inner = JSON.parse(decryptText(k, p.slice(7).join('.'), about(kind, userId, rev)));
    if (!inner || inner.key !== key || inner.rev !== rev) throw new E2eeError('swapped', 'value belongs to another key or revision');
    return inner.value;
  } finally {
    k.fill(0);
  }
}

// ---------- 주인 서명(서비스 봇 설정·트리거 지시문·실행 요약)
// 위 잠금은 내 공개 열쇠로만 하므로, 공개 열쇠를 아는 방 서버(또는 내 로그인 토큰을 가진 사람)도 새 판을 만들어 넣을 수 있어요.
// 실행 Mac 이 그 값을 믿고 주인 방식으로 돌리면 안 되어서, 값(객체)에 내 계정 서명 한 덩어리를 더해요(원격 AI 3.1 과 같은 방식):
//   값 = { ...값, s: { v: 1, sig } }  (잠그는 모양 s1 은 그대로라, 서명을 모르는 옛 앱은 s 를 무시하고 예전처럼 씀)
//   서명 대상 = 사용자 번호·키·판·값(s 를 뺀 JSON 을 키 순서대로 정리한 것)의 SHA-256
//   확인은 자기 보관소의 공개 서명 열쇠(vault.me.signPublicKey)로만 해요(서버가 준 목록은 쓰지 않음).
const OWNED_LABEL = 'ohabout/sealed-owner/v1';
const ownedText = (userId, key, rev, value) => `${OWNED_LABEL}|user=${userId}|key=${key}|rev=${rev}|body=${sha256Hex(canonical(value))}`;
const plainObject = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : null);

/**
 * sealAtRest 와 같되, 값에 내 계정 서명을 더해요. 값은 객체여야 하고, 이미 있던 s 는 버려요(다시 서명).
 * @param {object} json @param {{userId:number, publicKey:string, signKey:Uint8Array}} me @param {{key:string, rev:number}} o
 */
export function sealOwned(json, me, { key, rev } = {}) {
  const userId = userOf(me);
  checkArgs(key, rev);
  if (!me.signKey) throw new E2eeError('locked', 'no sign key');
  const obj = plainObject(json);
  if (!obj) throw bad('owned value must be an object');
  const { s: _old, ...rest } = obj;
  const plain = JSON.parse(JSON.stringify(rest)); // 잠그는 모양(JSON)으로 먼저 바꿔, 서명한 값과 푼 값이 같게
  const sig = sign(me.signKey, ownedText(userId, key, rev, plain));
  return sealAtRest({ ...plain, s: { v: 1, sig } }, me, { key, rev });
}

/**
 * openAtRest 로 풀고 주인 서명을 확인해요. → { value(s 를 뺀 값), signed }
 *   signed: 내 서명 열쇠로 확인됨. 서명이 없거나(옛 앱이 저장한 값) 맞지 않으면(바뀐 값·서버가 만든 값) false 예요(받아들일지는 부르는 쪽이 정함).
 *   bad: 서명이 있는데 맞지 않음(기록용)
 * @param {{userId:number, publicKey:string, privateKey:Uint8Array, signPublicKey?:string}} me
 */
export function openOwned(body, me, { key, rev } = {}) {
  const raw = openAtRest(body, me, { key, rev });
  const obj = plainObject(raw);
  if (!obj || obj.s === undefined) return { value: raw, signed: false, bad: false };
  const { s, ...rest } = obj;
  const ok = !!me.signPublicKey && !!s && typeof s === 'object' && s.v === 1 && typeof s.sig === 'string' && verify(me.signPublicKey, ownedText(me.userId, key, rev, rest), s.sig);
  return { value: rest, signed: ok, bad: !ok };
}

/** 주인 서명을 뺀 내용의 해시(같은 내용인지만 견줌, electron/serviceBots/ownerSeen.mjs) */
export const ownedMark = (key, value) => {
  const { s: _sig, ...rest } = plainObject(value) || {};
  return sha256Hex(`${OWNED_LABEL}/seen|${key}|${canonical(JSON.parse(JSON.stringify(rest)))}`).slice(0, 32);
};

/**
 * 되돌리기 막기: 서버가 준 판이 이 기기가 본 가장 큰 판보다 낮으면 받지 않아요.
 * @returns {boolean} 받아도 되면 true
 */
export const revAcceptable = (rev, seenMax = 0) => Number.isSafeInteger(rev) && rev >= 0 && rev >= (Number.isSafeInteger(seenMax) ? seenMax : 0);

/**
 * 서버의 잠긴 값 하나를 읽어 풀어요. 없으면 { rev: 0, value: null }.
 * @param {(method:string, path:string, body?:any) => Promise<any>} api
 * @returns {Promise<{ rev:number, value:any, updatedAt:string|null }>}
 */
export async function loadSealed(api, me, key, { seenMax = 0 } = {}) {
  if (!isSealedKey(key)) throw bad('bad key name');
  const r = await api('GET', `/api/me/sealed/${key}`);
  const rev = Number(r?.rev) || 0;
  if (!revAcceptable(rev, seenMax)) throw keyed('rollback', 'core.sealed.rollback');
  if (!rev || !r?.body) return { rev, value: null, updatedAt: r?.updatedAt || null };
  return { rev, value: openAtRest(r.body, me, { key, rev }), updatedAt: r.updatedAt || null };
}

/**
 * 값을 서버에 저장해요. 그 사이 다른 기기가 먼저 바꿨으면(409 stale) 서버 값을 받아 merge(서버 값, 내 값)로 합친 뒤 다시 보내요.
 * @param {object} o
 * @param {Function} o.api @param {object} o.me @param {string} o.key
 * @param {any} o.value 저장할 내 값 @param {number} o.baseRev 내 값이 바탕으로 한 서버 판(처음이면 0)
 * @param {(server:any, mine:any) => any} o.merge 합치기(botMemoryMerge.mjs 의 mergeMemory 등)
 * @param {number} [o.tries] 다시 보내는 횟수
 * @param {() => boolean} [o.alive] 아직 같은 계정인지. 보내는 사이 로그아웃·계정 전환이 있었으면 false 를 돌려줘요.
 *   409 뒤에 다시 읽고 다시 보내는 일은 다음 계정의 세션으로 가니, false 면 멈추고 account_changed 로 던져요.
 * @returns {Promise<{ rev:number, value:any, updatedAt:string, merged:boolean }>}
 */
export async function saveSealed({ api, me, key, value, baseRev = 0, merge, seenMax = 0, tries = 4, alive = () => true }) {
  const gone = () => new E2eeError('account_changed', 'account changed while saving a sealed value');
  let base = Number.isSafeInteger(baseRev) && baseRev >= 0 ? baseRev : 0;
  let mine = value;
  let merged = false;
  for (let i = 0; i < tries; i++) {
    const rev = base + 1;
    const body = sealAtRest(mine, me, { key, rev });
    try {
      const r = await api('PUT', `/api/me/sealed/${key}`, { baseRev: base, body });
      return { rev: Number(r?.rev) || rev, value: mine, updatedAt: r?.updatedAt || '', merged };
    } catch (e) {
      if (e?.code !== 'stale' || i === tries - 1) throw e;
      if (!alive()) throw gone();
      // 서버가 지금 값을 함께 돌려줘요(없으면 다시 읽음). 이 기기가 본 판보다 낮으면 받지 않아요.
      const cur = e.detail && Number.isSafeInteger(e.detail.rev) ? e.detail : await api('GET', `/api/me/sealed/${key}`);
      if (!alive()) throw gone();
      const curRev = Number(cur?.rev) || 0;
      if (!revAcceptable(curRev, Math.max(seenMax, base))) throw keyed('rollback', 'core.sealed.rollback');
      const server = curRev && cur.body ? openAtRest(cur.body, me, { key, rev: curRev }) : null;
      mine = merge ? merge(server, mine) : mine;
      base = curRev;
      merged = true;
    }
  }
  throw keyed('stale', 'core.sealed.stale');
}

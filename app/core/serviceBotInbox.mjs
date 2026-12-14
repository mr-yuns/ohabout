// 서비스 봇 대기열 본문의 봉함(서비스 봇 설계안 2.3절): 방 서버가 웹훅 본문·예약 지시를 받자마자 주인의 공개 열쇠로 봉해 svc_bot_inbox 에 두고,
// 주인 Mac 이 받아 가서(POST /api/svc-bots/inbox/claim) 이 파일의 openInbox 로 풀어요. 서버는 풀 수 없어요.
// 봉하는 쪽은 방 서버의 node:crypto 판(server/src/svcSeal.js sealInbox)이고, 같은 모양·같은 원시 함수(sealKey·encryptText)예요(app/test/serviceBotInbox.test.mjs 가 견줘요).
//
// 모양: "i1.<받은 시각>.<잠긴 열쇠(v1.4조각)>.<잠긴 본문(v1.3조각)>"(점으로 나눈 9조각)
//   열쇠: 요청마다 새 열쇠(32바이트)를 주인 공개 열쇠로 sealKey. 맥락 글에 사용자·봇·요청 번호·받은 시각을 묶어, 다른 봇·다른 요청의 줄과 바꿔 끼우면 풀리지 않아요.
//   본문: 그 열쇠로 encryptText(종류 'svc.inbox', 방 자리에 사용자 번호, 열쇠 번호 자리에 봇 번호).
// Electron·Node 전용 API 를 쓰지 않아요(방 핵심의 규칙).
import { E2eeError, decryptText, encryptText, newKey, openKey, randomBytes, sealKey, sha256Hex, sign, toBase64url, verify } from './e2ee.mjs';
import { canonical } from './remote.mjs';
import { koT } from './i18n/index.mjs';

export const INBOX_BODY_MAX = 2 * 1024 * 1024; // 봉한 본문의 상한(글자 수). 서버가 받는 웹훅 본문 1MB 를 봉하면 이보다 작아요.
const ID = /^[A-Za-z0-9_-]{22}$/;

/** 맥락 글(잠글 때와 풀 때 같아야 풀려요). 서버 사본과 같은 글이어야 해요. */
export const inboxContext = (userId, botId, inboxId, at) => `svcinbox/v1|user=${userId}|bot=${botId}|inbox=${inboxId}|at=${at}`;
export const inboxAbout = (userId, botId) => ({ roomId: userId, kind: 'svc.inbox', keyVersion: botId });

// bad_format 은 화면에 core.e2ee.openFail 로 보이고, 아래 한국어 글은 기록(logDetail)에만 남아요.
const bad = (message) => new E2eeError('bad_format', message);
function check(me, botId, inboxId) {
  if (!me || !Number.isSafeInteger(me.userId) || me.userId <= 0 || typeof me.publicKey !== 'string') throw new E2eeError('bad_key', 'no own key');
  if (!Number.isSafeInteger(botId) || botId <= 0) throw bad('봇 번호가 맞지 않아요.'); // hangul-ok: logDetail 전용(화면은 core.e2ee.openFail)
  if (typeof inboxId !== 'string' || !ID.test(inboxId)) throw bad('요청 번호가 맞지 않아요.'); // hangul-ok: logDetail 전용(화면은 core.e2ee.openFail)
}

/** JSON 값을 주인 공개 열쇠로 봉해요(시험과 같은 모양 확인용. 실제로는 방 서버가 봉해요). */
export function sealInbox(json, me, { botId, inboxId, at = Date.now() } = {}) {
  check(me, botId, inboxId);
  const key = newKey();
  try {
    const k = sealKey(key, me.publicKey, inboxContext(me.userId, botId, inboxId, at));
    const c = encryptText(key, JSON.stringify(json ?? null), inboxAbout(me.userId, botId));
    return `i1.${at}.${k}.${c}`;
  } finally {
    key.fill(0);
  }
}

/**
 * claim 으로 받은 요청의 sealedPayload 를 내 개인 열쇠로 풀어요. 다른 봇·다른 요청의 값이거나 바뀐 값이면 던져요.
 * @param {string} body @param {{userId:number, publicKey:string, privateKey:Uint8Array}} me @param {{botId:number, inboxId:string}} o
 * @returns {{ value: any, at: number }} at: 서버가 받은 시각(ms)
 */
export function openInbox(body, me, { botId, inboxId } = {}) {
  check(me, botId, inboxId);
  if (typeof body !== 'string' || body.length > INBOX_BODY_MAX) throw bad('봉한 값의 모양이 맞지 않아요.'); // hangul-ok: logDetail 전용(화면은 core.e2ee.openFail)
  const p = body.split('.');
  if (p.length !== 9 || p[0] !== 'i1' || !/^\d{1,16}$/.test(p[1])) throw bad('봉한 값의 모양이 맞지 않아요.'); // hangul-ok: logDetail 전용(화면은 core.e2ee.openFail)
  const at = Number(p[1]);
  const key = openKey(p.slice(2, 6).join('.'), me.privateKey, inboxContext(me.userId, botId, inboxId, at));
  try {
    return { value: JSON.parse(decryptText(key, p.slice(6).join('.'), inboxAbout(me.userId, botId))), at };
  } finally {
    key.fill(0);
  }
}

// ---------- 주인 서명(봇 대화·[지금 실행])
// 봉하기만 하면 주인 공개 열쇠를 아는 방 서버(또는 주인 로그인 토큰을 가진 사람)도 Mac 이 열 수 있는 요청을 만들어 넣을 수 있어요.
// 그래서 주인 기기(Mac·폰)가 보내는 요청은 본문에 내 계정 서명을 더하고(원격 AI 3.1 과 같은 방식), 실행 Mac 은 자기 보관소의
// 공개 서명 열쇠(vault.me.signPublicKey)로 확인된 요청만 "주인이 시킨 일"로 돌려요. 서버가 적은 부른 사람(askerId)은 쓰지 않아요.
//   본문 = { ...값, s: { v: 1, sig } }  (봉하는 모양 i1 은 그대로라 서버는 바꿀 것이 없어요)
//   서명 대상 = 사용자·봇·요청 번호·요청 종류(chat·manual)·봉한 시각·값(s 를 뺀 JSON 을 키 순서대로 정리한 것)의 SHA-256
const ASK_SIGN_LABEL = 'ohabout/svc-ask/v1';
const ASK_KINDS = new Set(['chat', 'manual']);
const askText = (userId, botId, inboxId, kind, at, value) => `${ASK_SIGN_LABEL}|user=${userId}|bot=${botId}|inbox=${inboxId}|kind=${kind}|at=${at}|body=${sha256Hex(canonical(value))}`;

/** 주인 기기가 보내는 요청 본문을 서명해 봉해요. me.signKey 가 없으면 서명 없이 봉해요(실행 Mac 은 안전 모드로만 돌려요). */
export function sealOwnerAsk(json, me, { botId, inboxId, kind, at = Date.now() } = {}) {
  check(me, botId, inboxId);
  if (!ASK_KINDS.has(kind)) throw bad('bad ask kind');
  const plain = JSON.parse(JSON.stringify(json && typeof json === 'object' && !Array.isArray(json) ? json : {}));
  delete plain.s;
  if (!me.signKey) return sealInbox(plain, me, { botId, inboxId, at });
  const sig = sign(me.signKey, askText(me.userId, botId, inboxId, kind, at, plain));
  return sealInbox({ ...plain, s: { v: 1, sig } }, me, { botId, inboxId, at });
}

/**
 * openInbox 로 풀고 주인 서명을 확인해요. → { value(s 를 뺀 값), at, signed, bad }
 *   signed 는 자기 보관소의 공개 서명 열쇠로 확인됐을 때만 true. 서명이 없거나(옛 앱·서버가 만든 요청) 틀리면 false.
 * @param {{userId:number, publicKey:string, privateKey:Uint8Array, signPublicKey?:string}} me
 */
export function openOwnerAsk(body, me, { botId, inboxId, kind } = {}) {
  const { value, at } = openInbox(body, me, { botId, inboxId });
  const obj = value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  if (!obj || obj.s === undefined) return { value, at, signed: false, bad: false };
  const { s, ...rest } = obj;
  const ok = ASK_KINDS.has(kind) && !!me.signPublicKey && !!s && typeof s === 'object' && s.v === 1 && typeof s.sig === 'string' && verify(me.signPublicKey, askText(me.userId, botId, inboxId, kind, at, rest), s.sig);
  return { value: rest, at, signed: ok, bad: !ok };
}

export const SVC_ASK_MAX = 4000; // 봇 대화 한 번의 글자 수(실행기 ASK_MAX 와 같음)

/**
 * 주인이 봇 대화로 시키기(POST /api/svc-bots/:id/ask 의 본문). 글을 주인 공개 열쇠로 봉해 서버는 읽지 못하고, 주인 서명을 더해 서버가 만들 수 없어요.
 * Mac(electron/serviceBots/ipc.mjs ask)과 폰(mobile/src/bridge/session.js svcAsk)이 이 함수 하나로 만들어요(보내는 모양을 바꿀 때 여기만).
 * → { kind: 'chat', inboxId, sealed, roomId }. 글이 비었거나 너무 길면 code 'bad_request' 오류.
 */
export function chatAskBody(me, botId, { text, roomId = null, origin } = {}, inboxId = toBase64url(randomBytes(16))) {
  const t = typeof text === 'string' ? text.replace(/\r\n?/g, '\n').trim() : '';
  // message 는 한국어 그대로, key·params 로 화면(Mac 창·폰)이 보는 사람의 언어로 그려요(core.svcAsk.*).
  const fail = (key, params) => Object.assign(new Error(koT(key, params)), { code: 'bad_request', key, ...(params ? { params } : {}) });
  if (!t) throw fail('core.svcAsk.empty');
  if (t.length > SVC_ASK_MAX) throw fail('core.svcAsk.tooLong', { max: SVC_ASK_MAX });
  const payload = origin === 'look' ? { text: t, origin } : { text: t };
  return { kind: 'chat', inboxId, sealed: sealOwnerAsk(payload, me, { botId, inboxId, kind: 'chat' }), roomId: roomId ?? null };
}

/** [지금 실행](POST /api/svc-bots/:id/ask 의 본문). 글은 없고, 주인 서명만 봉해 실어요. → { kind: 'manual', inboxId, sealed, roomId } */
export function manualAskBody(me, botId, { roomId = null } = {}, inboxId = toBase64url(randomBytes(16))) {
  return { kind: 'manual', inboxId, sealed: sealOwnerAsk({ manual: true }, me, { botId, inboxId, kind: 'manual' }), roomId: roomId ?? null };
}

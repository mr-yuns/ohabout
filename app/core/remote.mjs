// 원격 내 AI(docs/remote-ai.md)의 자기 잠금: 폰과 같은 사용자의 Mac 이 방 서버를 거쳐 주고받는 요청·이벤트를 그 사용자 자신의 공개 열쇠로 잠급니다.
// 폰과 Mac 은 같은 계정이라 같은 개인 열쇠를 가지므로 서로 풀 수 있고, 서버는 풀지 못합니다(중계만 함).
//
// 잠그는 법(기존 e2ee 원시 함수만 씀, 맥락 글은 방 열쇠·열쇠 기억과 따로)
//   1. 메시지마다 새 열쇠(32바이트)를 만들어, 내 공개 열쇠로 sealKey 합니다. 맥락 글에 사용자 번호·방향·메시지 번호·시각을 묶습니다.
//   2. 본문(JSON)은 그 새 열쇠로 encryptText 합니다(종류 'remote.p2m'·'remote.m2p'). 새 열쇠는 이 메시지에만 쓰입니다.
//   → 방향을 바꿔 되돌려 보내거나(폰이 보낸 것을 폰에 다시), 번호·시각을 바꾸거나, 다른 메시지의 본문과 바꿔 끼우면 풀리지 않습니다.
//   재전송은 받는 쪽이 RemoteReplay 로 막습니다(시각이 ±5분 안이고, 그 사이 같은 번호를 본 적 없을 때만 받음).
//
// 모양: body = "r1.<방향>.<시각>.<잠긴 열쇠(v1.4조각)>.<잠긴 본문(v1.3조각)>" (점으로 나눈 10조각). 메시지 번호는 소켓 메시지의 id 에 따로 실립니다.
// Electron·Node 전용 API 를 쓰지 않습니다(방 핵심의 규칙, app/test/core.test.mjs).
import { E2eeError, decryptText, encryptText, newKey, openKey, randomBytes, sealKey, toBase64url } from './e2ee.mjs';

export const REMOTE_DIR = { toMac: 'p2m', toPhone: 'm2p' }; // 폰 → Mac, Mac → 폰
export const REMOTE_BODY_MAX = 256 * 1024; // 서버가 받는 body 의 상한(글자 수)
export const REMOTE_SKEW_MS = 5 * 60e3; // 보낸 시각과 받은 시각의 차이 허용 범위
const ID = /^[A-Za-z0-9_-]{8,64}$/;
const DIRS = new Set(Object.values(REMOTE_DIR));

const bad = (message) => new E2eeError('bad_format', message);
const userOf = (me) => {
  if (!me || !Number.isSafeInteger(me.userId) || me.userId <= 0 || typeof me.publicKey !== 'string') throw new E2eeError('bad_key', 'no own key');
  return me.userId;
};
const context = (userId, dir, id, at) => `remote/v1|user=${userId}|dir=${dir}|id=${id}|at=${at}`;
const about = (userId, dir) => ({ roomId: userId, kind: `remote.${dir}`, keyVersion: 1 });

/** 메시지 번호(무작위 16바이트, base64url 22자). */
export const newRemoteId = () => toBase64url(randomBytes(16));

/** 메시지 번호 모양이 맞는지. 서버와 받는 쪽이 같은 규칙을 씁니다. */
export const isRemoteId = (id) => typeof id === 'string' && ID.test(id);

/**
 * JSON 으로 바꿀 수 있는 값을 내 공개 열쇠로 잠급니다.
 * @param {any} json 보낼 값 @param {{userId:number, publicKey:string}} me 내 열쇠(공개 열쇠만 씀)
 * @param {{dir:'p2m'|'m2p', id?:string, at?:number}} o 방향(필수), 메시지 번호와 시각(시험에서만 넘김)
 * @returns {{id:string, body:string}}
 */
export function sealToSelf(json, me, { dir, id = newRemoteId(), at = Date.now() } = {}) {
  const userId = userOf(me);
  if (!DIRS.has(dir)) throw bad('방향이 맞지 않아요.');
  if (!isRemoteId(id)) throw bad('메시지 번호가 맞지 않아요.');
  if (!Number.isSafeInteger(at) || at <= 0) throw bad('시각이 맞지 않아요.');
  const key = newKey();
  try {
    const k = sealKey(key, me.publicKey, context(userId, dir, id, at));
    const c = encryptText(key, JSON.stringify(json ?? null), about(userId, dir));
    return { id, body: `r1.${dir}.${at}.${k}.${c}` };
  } finally {
    key.fill(0);
  }
}

/**
 * sealToSelf 로 잠근 값을 내 개인 열쇠로 풉니다. 방향·번호·시각이 잠글 때와 다르거나, 시각이 허용 범위 밖이면 던집니다.
 * 재전송 여부는 보지 않습니다(받는 쪽이 RemoteReplay 로 따로 봄). 돌려주는 at 을 RemoteReplay.accept 에 넘깁니다.
 * @param {string} body @param {{userId:number, publicKey:string, privateKey:Uint8Array}} me
 * @param {{id:string, dir:'p2m'|'m2p', now?:number, skewMs?:number}} o dir: 받기를 기대하는 방향
 * @returns {{value:any, at:number}}
 */
export function openFromSelf(body, me, { id, dir, now = Date.now(), skewMs = REMOTE_SKEW_MS } = {}) {
  const userId = userOf(me);
  if (!DIRS.has(dir)) throw bad('방향이 맞지 않아요.');
  if (!isRemoteId(id)) throw bad('메시지 번호가 맞지 않아요.');
  if (typeof body !== 'string' || body.length > REMOTE_BODY_MAX) throw bad('sealed value has a bad shape');
  const p = body.split('.');
  if (p.length !== 10 || p[0] !== 'r1' || !/^\d{1,16}$/.test(p[2])) throw bad('sealed value has a bad shape');
  if (p[1] !== dir) throw new E2eeError('wrong_direction', '방향이 다른 메시지예요.');
  const at = Number(p[2]);
  if (!Number.isSafeInteger(at) || Math.abs(now - at) > skewMs) throw new E2eeError('stale', '시각이 맞지 않는 메시지예요.');
  const key = openKey(p.slice(3, 7).join('.'), me.privateKey, context(userId, dir, id, at));
  try {
    return { value: JSON.parse(decryptText(key, p.slice(7).join('.'), about(userId, dir))), at };
  } finally {
    key.fill(0);
  }
}

/**
 * 재전송 막기: 받아들인 메시지 번호를 시각 허용 범위의 두 배 동안 기억합니다. 같은 번호는 한 번만 받습니다.
 * 기억이 max 를 넘으면 오래된 것부터 버립니다(버린 번호의 시각은 이미 허용 범위 밖이 되도록 windowMs 를 넉넉히 둠).
 */
export class RemoteReplay {
  constructor({ windowMs = REMOTE_SKEW_MS * 2, max = 20000, now = Date.now } = {}) {
    this.windowMs = windowMs;
    this.max = max;
    this.now = now;
    this.seen = new Map(); // id → 받은 시각
  }

  /** 처음 보는 번호면 기억하고 true, 이미 본 번호면 false. */
  accept(id) {
    const t = this.now();
    for (const [k, at] of this.seen) {
      if (t - at <= this.windowMs && this.seen.size < this.max) break;
      this.seen.delete(k);
    }
    if (this.seen.has(id)) return false;
    this.seen.set(id, t);
    return true;
  }

  clear() {
    this.seen.clear();
  }
}

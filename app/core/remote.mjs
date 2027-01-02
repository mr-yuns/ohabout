// 원격 내 AI(docs/remote-ai.md)의 자기 잠금: 폰과 같은 사용자의 Mac 이 방 서버를 거쳐 주고받는 요청·이벤트를 그 사용자 자신의 공개 열쇠로 잠급니다.
// 폰과 Mac 은 같은 계정이라 같은 개인 열쇠를 가지므로 서로 풀 수 있고, 서버는 풀지 못합니다(중계만 함).
//
// 잠그는 법(기존 e2ee 원시 함수만 씀, 맥락 글은 방 열쇠·열쇠 기억과 따로)
//   1. 메시지마다 새 열쇠(32바이트)를 만들어, 내 공개 열쇠로 sealKey 합니다. 맥락 글에 사용자 번호·방향·메시지 번호·시각을 묶습니다.
//   2. 본문(JSON)은 그 새 열쇠로 encryptText 합니다(종류 'remote.p2m'·'remote.m2p'). 새 열쇠는 이 메시지에만 쓰입니다.
//   → 방향을 바꿔 되돌려 보내거나(폰이 보낸 것을 폰에 다시), 번호·시각을 바꾸거나, 다른 메시지의 본문과 바꿔 끼우면 풀리지 않습니다.
//   재전송은 받는 쪽이 RemoteReplay 로 막습니다(시각이 ±5분 안이고, 그 사이 같은 번호를 본 적 없을 때만 받음).
//
// 서명은 아래 sealSigned·openSigned 가 본문 안에 더합니다.
// 모양: body = "r1.<방향>.<시각>.<잠긴 열쇠(v1.4조각)>.<잠긴 본문(v1.3조각)>" (점으로 나눈 10조각). 메시지 번호는 소켓 메시지의 id 에 따로 실립니다.
// Electron·Node 전용 API 를 쓰지 않습니다(방 핵심의 규칙, app/test/core.test.mjs).
import { E2eeError, decryptBytesAsync, decryptText, encryptBytesAsync, encryptText, fromBase64url, newKey, openKey, randomBytes, sealKey, sha256Hex, sign, toBase64url, verify } from './e2ee.mjs';

export const REMOTE_DIR = { toMac: 'p2m', toPhone: 'm2p' }; // 폰 → Mac, Mac → 폰
export const REMOTE_BODY_MAX = 256 * 1024; // 서버가 받는 body 의 상한(글자 수)
// 잠근 body 는 JSON 바이트를 base64 로 늘린 글(4/3배)이라 한 번에 실을 JSON 바이트는 3/4, 봉투·서명 몫으로 8KB 를 더 뺌(remoteAi 의 기록 쪽·remoteReview 의 변경 사항이 함께 씀)
export const REMOTE_PAGE_BYTES = Math.floor(REMOTE_BODY_MAX * 3 / 4) - 8192;
export const REMOTE_SKEW_MS = 5 * 60e3; // 보낸 시각과 받은 시각의 차이 허용 범위
// 폰이 새 작업에 붙인 파일을 Mac 에 나눠 보낼 때 한 조각(푼 바이트, solo.file). base64url 로 4/3배가 돼도 REMOTE_PAGE_BYTES 안에 들어요.
export const REMOTE_FILE_PART = 128 * 1024;
// 폰 → 내 Mac 에이전트 첨부를 서버에 한 번에 올리는 길(POST /api/me/drops, Mac 의 info.attach.drop): 파일마다 새 열쇠로 잠가 올리고,
// 열쇠는 원격 메시지(내 공개 열쇠로 잠기고 서명됨)에만 실어요. 서버는 잠긴 바이트만 잠깐 둡니다.
// 방에 붙는 첨부가 아니라 roomId 자리는 1로 두고 kind 로 가려요(열쇠가 파일마다 새것이라 다른 내용과 섞이지 않음).
const DROP_ABOUT = { roomId: 1, kind: 'remote.drop', keyVersion: 1 };
export const REMOTE_DROP_KEY = /^[A-Za-z0-9_-]{43}$/; // 32바이트 열쇠의 base64url
export async function sealDrop(bytes) {
  const key = newKey();
  return { key: toBase64url(key), sealed: await encryptBytesAsync(key, bytes, DROP_ABOUT) };
}
export async function openDrop(key, sealed) {
  return decryptBytesAsync(fromBase64url(key), sealed, DROP_ABOUT);
}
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
  if (!DIRS.has(dir)) throw bad('방향이 맞지 않아요.'); // hangul-ok: 요청 처리 중 진단 글(로그·실패 상세). 화면에는 일반 실패 글만 보여요
  if (!isRemoteId(id)) throw bad('메시지 번호가 맞지 않아요.'); // hangul-ok: 요청 처리 중 진단 글(로그·실패 상세). 화면에는 일반 실패 글만 보여요
  if (!Number.isSafeInteger(at) || at <= 0) throw bad('시각이 맞지 않아요.'); // hangul-ok: 요청 처리 중 진단 글(로그·실패 상세). 화면에는 일반 실패 글만 보여요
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
  if (!DIRS.has(dir)) throw bad('방향이 맞지 않아요.'); // hangul-ok: 요청 처리 중 진단 글(로그·실패 상세). 화면에는 일반 실패 글만 보여요
  if (!isRemoteId(id)) throw bad('메시지 번호가 맞지 않아요.'); // hangul-ok: 요청 처리 중 진단 글(로그·실패 상세). 화면에는 일반 실패 글만 보여요
  if (typeof body !== 'string' || body.length > REMOTE_BODY_MAX) throw bad('sealed value has a bad shape');
  const p = body.split('.');
  if (p.length !== 10 || p[0] !== 'r1' || !/^\d{1,16}$/.test(p[2])) throw bad('sealed value has a bad shape');
  if (p[1] !== dir) throw new E2eeError('wrong_direction', '방향이 다른 메시지예요.'); // hangul-ok: 요청 처리 중 진단 글(로그·실패 상세). 화면에는 일반 실패 글만 보여요
  const at = Number(p[2]);
  if (!Number.isSafeInteger(at) || Math.abs(now - at) > skewMs) throw new E2eeError('stale', '시각이 맞지 않는 메시지예요.'); // hangul-ok: 요청 처리 중 진단 글(로그·실패 상세). 화면에는 일반 실패 글만 보여요
  const key = openKey(p.slice(3, 7).join('.'), me.privateKey, context(userId, dir, id, at));
  try {
    return { value: JSON.parse(decryptText(key, p.slice(7).join('.'), about(userId, dir))), at };
  } finally {
    key.fill(0);
  }
}

// ---------- 보낸 기기의 서명
// 잠그기만 하면 공개 열쇠를 아는 서버도 내 Mac 에 유효한 요청을 만들어 넣을 수 있어서, 본문(JSON)에 서명 한 덩어리를 더합니다.
//   본문 = { ...값, s: { v: 1, from, to, sig } }  (잠그는 모양 r1 은 그대로라, 서명을 모르는 옛 앱은 s 를 무시하고 예전처럼 동작)
//   서명 대상 = 사용자 번호·방향·메시지 번호·시각·보낸 기기(from)·받는 기기(to)·값(s 를 뺀 JSON 을 키 순서대로 정리한 것)의 SHA-256
//   서명 열쇠 = 로그인한 계정의 서명 열쇠(비밀 열쇠는 기존 보관 위치(vault) 밖으로 나가지 않음). 같은 계정의 모든 기기가 같은 열쇠를 가지고,
//   받는 쪽은 자기 보관소에서 푼 내 공개 서명 열쇠로만 확인합니다(서버가 준 목록은 쓰지 않음 → 서버가 열쇠를 바꿔치기해 서명을 통과시킬 수 없음).
const SIGN_LABEL = 'ohabout/remote/sign/v1';
const DEVICE = /^[A-Za-z0-9-]{0,64}$/;

// 키 순서와 상관없는 JSON(서명 대상용). 잠글 때·풀 때 같은 값이 나오도록 키를 정렬합니다. 서비스 봇 주인 서명(sealed.mjs·serviceBotInbox.mjs)도 같이 써요.
export function canonical(v) {
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined || typeof x === 'function' ? 'null' : canonical(x))).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).filter((k) => v[k] !== undefined && typeof v[k] !== 'function').sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

const signedText = (userId, dir, id, at, from, to, value) =>
  `${SIGN_LABEL}|user=${userId}|dir=${dir}|id=${id}|at=${at}|from=${from}|to=${to}|body=${sha256Hex(canonical(value))}`;

/**
 * sealToSelf 와 같되, 보낸 기기의 서명을 본문에 더합니다. 값은 객체여야 합니다.
 * @param {{userId:number, publicKey:string, signKey:Uint8Array}} me
 * @param {{dir:'p2m'|'m2p', from?:string, to?:string, id?:string, at?:number}} o from: 보낸 기기 번호, to: 받는 기기 번호('' 이면 정해 두지 않음)
 */
export function sealSigned(json, me, { dir, from = '', to = '', id = newRemoteId(), at = Date.now() } = {}) {
  userOf(me);
  if (!me.signKey) throw new E2eeError('locked', 'no sign key');
  if (!json || typeof json !== 'object' || Array.isArray(json) || 's' in json) throw bad('보낼 값이 맞지 않아요.'); // hangul-ok: 요청 처리 중 진단 글(로그·실패 상세). 화면에는 일반 실패 글만 보여요
  if (!DEVICE.test(from) || !DEVICE.test(to)) throw bad('기기 번호가 맞지 않아요.'); // hangul-ok: 요청 처리 중 진단 글(로그·실패 상세). 화면에는 일반 실패 글만 보여요
  if (!DIRS.has(dir)) throw bad('방향이 맞지 않아요.'); // hangul-ok: 요청 처리 중 진단 글(로그·실패 상세). 화면에는 일반 실패 글만 보여요
  if (!isRemoteId(id)) throw bad('메시지 번호가 맞지 않아요.'); // hangul-ok: 요청 처리 중 진단 글(로그·실패 상세). 화면에는 일반 실패 글만 보여요
  const plain = JSON.parse(JSON.stringify(json)); // 보내는 모양(JSON)으로 먼저 바꿔, 서명한 값과 받는 쪽이 푼 값이 같게 함(Date·undefined 등)
  const sig = sign(me.signKey, signedText(me.userId, dir, id, at, from, to, plain));
  return sealToSelf({ ...plain, s: { v: 1, from, to, sig } }, me, { dir, id, at });
}

/**
 * openFromSelf 로 풀고 서명을 확인합니다. 서명이 없으면 signed:false 로 돌려주고(받아들일지는 부르는 쪽이 정함),
 * 서명이 있는데 맞지 않으면(변조·다른 기기·다른 사람·방향·번호·시각 바꿈) 던집니다.
 * @param {{userId:number, publicKey:string, privateKey:Uint8Array, signPublicKey:string}} me 내 서명 열쇠는 이 보관소의 값만 믿음
 * @returns {{value:any, at:number, signed:boolean, from:string, to:string}}
 */
export function openSigned(body, me, o = {}) {
  const { value, at } = openFromSelf(body, me, o);
  const s = value && typeof value === 'object' && !Array.isArray(value) ? value.s : undefined;
  if (s === undefined) return { value, at, signed: false, from: '', to: '' };
  if (!me.signPublicKey || !s || typeof s !== 'object' || s.v !== 1 || typeof s.sig !== 'string' || typeof s.from !== 'string' || typeof s.to !== 'string' || !DEVICE.test(s.from) || !DEVICE.test(s.to)) {
    throw new E2eeError('bad_signature', '보낸 곳을 확인하지 못했어요.'); // hangul-ok: 요청 처리 중 진단 글(로그·실패 상세). 화면에는 일반 실패 글만 보여요
  }
  const { s: _s, ...rest } = value;
  if (!verify(me.signPublicKey, signedText(me.userId, o.dir, o.id, at, s.from, s.to, rest), s.sig)) throw new E2eeError('bad_signature', '보낸 곳을 확인하지 못했어요.'); // hangul-ok: 요청 처리 중 진단 글(로그·실패 상세). 화면에는 일반 실패 글만 보여요
  return { value: rest, at, signed: true, from: s.from, to: s.to };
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

// 요청 본문과 별개로 양쪽이 같은 기준으로 필요한 동의 범위를 계산합니다.
export function remoteAiScope(op, args) {
  switch (op) {
    case 'ask.start': return 'ask';
    case 'solo.send': return 'private';
    case 'svcBots.ask':
    case 'svcBots.retry':
    case 'svcBots.retryRun':
    case 'svcBots.runNow': return 'service'; // 봇이 쓰는 에이전트로 보내요(대상은 botId, 결과는 봇 화면에만)
    case 'svcBots.suggest': return args.action === 'asked' ? 'service' : null; // 둘러보기 제안 [시키기]만 봇 대화로 보내요([넘기기]는 표시만)
    case 'svcBots.trigger': return args.state === 'on' ? 'service' : null; // 켜는 자동 실행은 Mac approveAuto 처럼 그 봇의 보내기 허용(자동 실행까지)을 봐요
    case 'room.rewrite': return 'rewrite';
    case 'wait.now':
    case 'wait.accept':
    case 'queue.steer':
    case 'queue.send': return args.key !== undefined ? 'private' : 'workspace';
    case 'room.ask':
    case 'ws.open':
    case 'ws.continueChannelWork':
    case 'ws.reviewDecision':
    case 'room.redraft': // 판정 카드의 [다시 조사 요청]: 작업 공간 에이전트가 답을 다시 써요
    case 'ws.flowStart':
    case 'ws.flowNote':
    case 'ws.handoff':
    case 'ws.handoffRetry':
    case 'ws.taskCarry': // 옛 맡긴 일을 작업 공간에서 이어 해요(넘기기와 같은 길)
    case 'ws.flowBrief': return 'workspace'; // 확인·고치기 모두 할 일 제안 조사가 이어서 돌아요
    case 'room.answerReview': return args.action === 'retry' ? 'workspace' : null; // 다시 조사만 에이전트에 보내요(올리기·버리기는 보내지 않음)
    // 진행 단계의 확인 카드·나에게 온 질문(WP8): Mac 화면의 SENDS 표와 같게(flow:answerPlan·flow:plan·ai:retry 는 보냄, flow:resolvePlan·resolveAssigned·consultReask·cancelQuestion 은 보내지 않음)
    case 'ws.flowAnswerPlan':
    case 'ws.flowReplan':
    case 'room.retryQuestion': return 'workspace';
    case 'ws.flowResult': return args.action === 'answer' && args.task !== false ? 'workspace' : null; // 할 일을 이어 하는 답만(Mac 이 기록의 taskId 로 다시 봐요)
    default: return null;
  }
}

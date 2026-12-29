// 종단간 암호화의 암호 계산(순수 함수). node:crypto 만 쓰고, Electron·파일·네트워크를 쓰지 않습니다.
// 방 핵심(app/core)은 같은 함수를 순수 JS 로 계산하는 app/core/e2ee.mjs 를 씁니다(폰 앱과 같이 씀). 이 판은 이 Mac 의 보관소들
// (chatStore·searchIndex·trustStore·privateLog·keyStore)이 쓰고, 방 서버 시험이 앱을 흉내 낼 때도 씁니다(방 서버 실행 코드는 이 파일을 쓰지 않습니다. 서버는 아무것도 풀지 않습니다).
// 두 판은 함수 이름과 같은 입력에 대한 결과가 같습니다(app/test/coreE2ee.test.mjs 가 확인). 하나를 고치면 다른 하나도 같게 맞춥니다.
// 이 파일의 사본이 server/test/support/e2ee.mjs 에 있습니다. 고치면 사본도 같게 맞춥니다(app/test/keys.test.mjs 가 두 파일이 같은지 확인).
//
// 열쇠 구조(docs/e2ee-design.md 2절)
//   비밀번호 --scrypt--> 바탕 값 --HKDF--> 로그인용 값(서버로 보냄) / 열쇠 푸는 값(이 Mac 을 떠나지 않음)
//   열쇠 푸는 값 --AES-256-GCM--> 내 개인 열쇠(X25519)와 내 서명 열쇠(Ed25519)
//   서명 열쇠 --Ed25519--> 내가 건넨 열쇠마다 붙이는 서명(받는 앱이 "누가 건넸는지"를 확인)
//   내 열쇠 --일회용 X25519 + HKDF + AES-256-GCM--> 공간 열쇠, 방·1:1 대화의 방 열쇠
//   공간 열쇠 --AES-256-GCM--> 공개 방이던 때의 지난 방 열쇠(읽기 전용. 새로 잠그지 않습니다)
//   방 열쇠 --AES-256-GCM(방 번호·종류·열쇠 번호를 AAD 로)--> 글, 첨부
import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);

// 비밀번호 계산의 세기(scrypt N). 새 계정은 KDF_N 을 쓰고, 서버는 KDF_MIN_N~KDF_MAX_N 사이의 2의 거듭제곱만 받습니다.
export const KDF_N = 131072; // 메모리 약 128MB, 이 Mac에서 약 0.3초
export const KDF_MIN_N = 16384;
export const KDF_MAX_N = 1048576;
// 새로 정하는 비밀번호의 기본 길이 규칙. 화면이 쓰는 passwordRule.mjs 와 같은 값입니다(app/test/fieldHelp.test.mjs 가 확인).
export const PASSWORD_MIN = 6;
export const PASSWORD_MAX = 200;
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const LABEL = 'ohabout/e2ee/v1';

// 암호 처리 오류가 화면에 닿아도 사용자는 알 수 없는 말을 보지 않게, 기술 오류는 코드별 일반 문장으로 바꿉니다.
// 원래 문구는 logDetail 에 남겨 앱 기록(appLog)에만 적습니다.
const OPEN_FAIL = '메시지를 열지 못했어요.'; // hangul-ok: 오류 message 는 한국어 그대로(화면은 key 로 core.* 사전에서 그림)
// 메시지가 아닌 곳(로그인·보관소·확인 기록)에서 나는 오류는 "메시지"라고 말하지 않습니다.
const OTHER_FAIL = '처리하지 못했어요.'; // hangul-ok: 오류 message 는 한국어 그대로(화면은 key 로 core.* 사전에서 그림)
const PLAIN = {
  bad_format: OPEN_FAIL,
  bad_key: OTHER_FAIL,
  decrypt_failed: OPEN_FAIL,
  swapped: OPEN_FAIL,
  key_mismatch: OTHER_FAIL,
  key_unlinked: OTHER_FAIL,
  trust_broken: OTHER_FAIL,
  trust_version: OTHER_FAIL,
  login_mismatch: '로그인 정보를 확인하지 못했어요. 비밀번호를 다시 입력해 주세요.', // hangul-ok: 오류 message 는 한국어 그대로(화면은 key 로 core.* 사전에서 그림)
  bad_replacement_proof: '로그인 요청을 확인하지 못했어요.', // hangul-ok: 오류 message 는 한국어 그대로(화면은 key 로 core.* 사전에서 그림)
};
// 화면이 보는 사람의 언어로 그리도록 사전 열쇠(core.*)를 오류에 싣습니다. message 는 한국어 그대로예요.
const PLAIN_KEY = {
  bad_format: 'core.e2ee.openFail',
  bad_key: 'core.e2ee.otherFail',
  decrypt_failed: 'core.e2ee.openFail',
  swapped: 'core.e2ee.openFail',
  key_mismatch: 'core.e2ee.otherFail',
  key_unlinked: 'core.e2ee.otherFail',
  trust_broken: 'core.e2ee.otherFail',
  trust_version: 'core.e2ee.otherFail',
  login_mismatch: 'core.e2ee.loginMismatch',
  bad_replacement_proof: 'core.e2ee.badReplacementProof',
};
export class E2eeError extends Error {
  // key·params: 코드가 PLAIN 표에 없을 때 화면이 그릴 사전 열쇠(표에 있는 코드는 표의 열쇠를 씁니다)
  constructor(code, message, key, params) {
    super(PLAIN[code] === undefined ? message : (E2eeError.localize?.(PLAIN_KEY[code]) || PLAIN[code])); // localize: 메인이 넣는 "사전 열쇠(PLAIN_KEY, 화면과 같은 core.e2ee.*) → 지금 언어의 화면 글" 함수(없으면 우리말). 이 파일은 서버 시험이 사본으로 쓰므로 사전을 직접 가져오지 않아요.
    this.code = code;
    this.logDetail = message;
    const shown = PLAIN_KEY[code] ?? key;
    if (shown) { this.key = shown; if (!PLAIN_KEY[code] && params) this.params = params; }
  }
}
const cannotOpen = (what) => new E2eeError('decrypt_failed', `cannot open ${what}`);

const b64 = (buf) => Buffer.from(buf).toString('base64url');
const asBuffer = (bytes) => (Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));

/** 바이트 → base64url(덧붙임 = 없음). */
export const toBase64url = (bytes) => b64(bytes);
/** base64url → 바이트(Buffer.from(text, 'base64url') 그대로: 모르는 글자는 건너뛰고 = 에서 멈춤). */
export const fromBase64url = (text) => Buffer.from(String(text ?? ''), 'base64url');
/** 무작위 바이트. */
export const randomBytes = (length) => crypto.randomBytes(length);
/** SHA-256 의 16진수 글자. 글자를 주면 UTF-8 로 바꿔 계산합니다. */
export const sha256Hex = (value) => crypto.createHash('sha256').update(typeof value === 'string' ? value : asBuffer(value)).digest('hex');
/** sha256Hex 와 같은 값(방 핵심 판의 비동기 함수와 이름을 맞춤). */
export const sha256HexAsync = async (value) => sha256Hex(value);
// base64url 글자만 받고, 길이를 주면 푼 길이도 확인합니다(모양이 다른 값은 풀기 전에 거절).
function unb64(text, bytes = null) {
  if (typeof text !== 'string' || !/^[A-Za-z0-9_-]+$/.test(text)) throw new E2eeError('bad_format', 'sealed value has a bad shape');
  const buf = Buffer.from(text, 'base64url');
  if (bytes !== null && buf.length !== bytes) throw new E2eeError('bad_format', 'sealed value has a bad length');
  return buf;
}
function keyBytes(key, what = '값') { // hangul-ok: internal error detail (logDetail; screens draw the error key)
  if (!(key instanceof Uint8Array) || key.length !== KEY_BYTES) throw new E2eeError('bad_key', `${what}의 길이가 맞지 않아요.`); // hangul-ok: internal error detail (logDetail; screens draw the error key)
  return asBuffer(key);
}
const validN = (N) => Number.isInteger(N) && N >= KDF_MIN_N && N <= KDF_MAX_N && (N & (N - 1)) === 0;

// ---------- 비밀번호 → 로그인용 값·열쇠 푸는 값

/**
 * 새로 정하는 비밀번호가 쓸 만한지 봅니다. 서버는 비밀번호를 받지 않으므로 이 확인은 앱에서만 합니다.
 * min: 서버가 /api/health 의 passwordMin 으로 알려 준 최소 길이(passwordRule.mjs 의 passwordMinOf). 기본값보다 낮추지는 않습니다.
 */
export function checkPassword(password, email = '', label = 'password', min = PASSWORD_MIN) {
  // label: 'password' | 'newPassword'(옛 한국어 이름도 받음). 화면에는 문장 전체를 사전 열쇠로 그려요.
  const isNew = label === 'newPassword' || label === '새 비밀번호'; // hangul-ok: internal error detail (logDetail; screens draw the error key)
  const name = { password: '비밀번호', newPassword: '새 비밀번호' }[label] ?? label; // hangul-ok: 오류 message 는 한국어 그대로(화면은 key 로 core.* 사전에서 그림)
  const weak = (message, key, params) => new E2eeError('weak_password', message, key, params);
  const text = String(password ?? '');
  const least = Math.min(PASSWORD_MAX, Math.max(PASSWORD_MIN, Number.isInteger(min) ? min : PASSWORD_MIN));
  if (text.length < least) throw weak(`${name}는 ${least}자 이상이어야 해요.`, isNew || label === 'password' || label === '비밀번호' ? `core.password.${isNew ? 'newTooShort' : 'tooShort'}` : undefined, { n: least }); // hangul-ok: 오류 message 는 한국어 그대로(화면은 key 로 core.* 사전에서 그림)
  if (text.length > PASSWORD_MAX) throw weak(`${name}는 ${PASSWORD_MAX}자까지 입력할 수 있어요.`, isNew || label === 'password' || label === '비밀번호' ? `core.password.${isNew ? 'newTooLong' : 'tooLong'}` : undefined, { n: PASSWORD_MAX }); // hangul-ok: 오류 message 는 한국어 그대로(화면은 key 로 core.* 사전에서 그림)
  const lower = text.toLowerCase();
  const mail = String(email || '').trim().toLowerCase();
  if (mail && (lower === mail || lower === mail.split('@')[0])) throw weak('이메일 주소와 같은 비밀번호는 사용할 수 없어요.', 'core.password.sameAsEmail'); // hangul-ok: 오류 message 는 한국어 그대로(화면은 key 로 core.* 사전에서 그림)
  return text;
}

/** 계정마다 다른 소금값(16바이트, 16진수). */
export const newSalt = () => crypto.randomBytes(16).toString('hex');

/**
 * 비밀번호로 값 두 개를 계산합니다. loginKey 는 서버로 보내 로그인에 쓰고, unlockKey 는 내 개인 열쇠를 푸는 데만 씁니다.
 * 두 값은 같은 바탕에서 HKDF 로 따로 뽑아서, 로그인용 값을 안다고 열쇠 푸는 값을 알 수는 없습니다.
 * 비밀번호는 NFKC 로 맞춘 뒤 계산합니다(같은 글자를 다른 방식으로 입력해도 같은 값이 나오게).
 */
export async function derivePasswordKeys(password, saltHex, N = KDF_N) {
  if (typeof saltHex !== 'string' || !/^[0-9a-f]{32}$/.test(saltHex)) throw new E2eeError('bad_format', '소금값의 모양이 맞지 않아요.'); // hangul-ok: internal error detail (logDetail; screens draw the error key)
  if (!validN(N)) throw new E2eeError('bad_format', '비밀번호 계산 세기가 맞지 않아요.'); // hangul-ok: internal error detail (logDetail; screens draw the error key)
  const salt = Buffer.from(saltHex, 'hex');
  const master = await scrypt(Buffer.from(String(password ?? '').normalize('NFKC'), 'utf8'), salt, KEY_BYTES, { N, r: 8, p: 1, maxmem: 256 * N * 8 });
  const pick = (name) => Buffer.from(crypto.hkdfSync('sha256', master, salt, `${LABEL}/${name}`, KEY_BYTES));
  return { loginKey: b64(pick('login')), unlockKey: pick('unlock') };
}

// ---------- 내 열쇠(X25519)

// 32바이트 열쇠 앞에 붙이는 DER 머리(RFC 8410). 열쇠를 32바이트 그대로 주고받으려고 씁니다.
const PKCS8_X25519 = Buffer.from('302e020100300506032b656e04220420', 'hex');
const SPKI_X25519 = Buffer.from('302a300506032b656e032100', 'hex');
const privateObject = (raw) => crypto.createPrivateKey({ key: Buffer.concat([PKCS8_X25519, keyBytes(raw, '로그인 정보')]), format: 'der', type: 'pkcs8' }); // hangul-ok: internal error detail (logDetail; screens draw the error key)
const publicObject = (text) => crypto.createPublicKey({ key: Buffer.concat([SPKI_X25519, unb64(text, KEY_BYTES)]), format: 'der', type: 'spki' });
const rawPublic = (object) => object.export({ format: 'der', type: 'spki' }).subarray(SPKI_X25519.length);

/** 개인 열쇠(32바이트)에서 공개 열쇠(base64url)를 냅니다. */
export const publicKeyOf = (privateKey) => b64(rawPublic(crypto.createPublicKey(privateObject(privateKey))));

// 공개 열쇠를 확인할 때 한 번 써 보는 고정 개인 열쇠(비밀이 아닙니다). 아래 isPublicKey 에서만 씁니다.
const PROBE_PRIVATE = Buffer.alloc(KEY_BYTES, 9);

/**
 * 쓸 수 있는 공개 열쇠인지(서버에 올리거나 남의 것을 쓰기 전에 확인).
 * 모양만 보지 않고 시험 삼아 한 번 계산(DH)해 봅니다. 낮은 차수의 점(0, 1 같은 값)은 계산이 실패하므로 여기서 거절됩니다
 * (그런 열쇠가 구성원 목록에 하나 끼어 있어도 새 열쇠 만들기가 통째로 멈추지 않게).
 */
export function isPublicKey(text) {
  try {
    crypto.diffieHellman({ privateKey: privateObject(PROBE_PRIVATE), publicKey: publicObject(text) });
    return true;
  } catch {
    return false;
  }
}

/** 새 열쇠 쌍. privateKey 는 32바이트 Buffer, publicKey 는 base64url 글자입니다. */
export function generateKeyPair() {
  const { privateKey } = crypto.generateKeyPairSync('x25519');
  const raw = Buffer.from(privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(PKCS8_X25519.length));
  return { privateKey: raw, publicKey: publicKeyOf(raw) };
}

// ---------- 서명 열쇠(Ed25519): 내가 건넨 열쇠에 서명해, 받는 앱이 건넨 사람을 확인하게 합니다

const PKCS8_ED25519 = Buffer.from('302e020100300506032b657004220420', 'hex');
const SPKI_ED25519 = Buffer.from('302a300506032b6570032100', 'hex');
const SIGN_BYTES = 64;
// 차수가 낮은 Ed25519 점(과 그 다른 표기). 이런 공개 열쇠는 아무나 맞는 서명을 만들 수 있어 받지 않습니다.
const WEAK_SIGN_KEYS = new Set([
  '0100000000000000000000000000000000000000000000000000000000000000', 'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
  '0000000000000000000000000000000000000000000000000000000000000000', '0000000000000000000000000000000000000000000000000000000000000080',
  '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05', '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85',
  'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a', 'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa',
  '0100000000000000000000000000000000000000000000000000000000000080', 'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
  'edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f', 'edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
  'eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f', 'eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff',
]);
const signPrivateObject = (raw) => crypto.createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, keyBytes(raw, 'sign key')]), format: 'der', type: 'pkcs8' });
function signPublicObject(text) {
  const raw = unb64(text, KEY_BYTES);
  if (WEAK_SIGN_KEYS.has(raw.toString('hex'))) throw new E2eeError('bad_key', 'weak sign key');
  return crypto.createPublicKey({ key: Buffer.concat([SPKI_ED25519, raw]), format: 'der', type: 'spki' });
}

/** 서명 열쇠(32바이트)에서 공개 서명 열쇠(base64url)를 냅니다. */
export const signPublicKeyOf = (signKey) => b64(crypto.createPublicKey(signPrivateObject(signKey)).export({ format: 'der', type: 'spki' }).subarray(SPKI_ED25519.length));

/** 쓸 수 있는 공개 서명 열쇠인지(모양이 맞고, 차수가 낮은 점이 아닌지). */
export function isSignPublicKey(text) {
  try {
    signPublicObject(text);
    return true;
  } catch {
    return false;
  }
}

/** 새 서명 열쇠 쌍. signKey 는 32바이트 Buffer, signPublicKey 는 base64url 글자입니다. */
export function generateSignKeyPair() {
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  const raw = Buffer.from(privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(PKCS8_ED25519.length));
  return { signKey: raw, signPublicKey: signPublicKeyOf(raw) };
}

/** 글(문자열)에 서명합니다. 결과는 base64url(64바이트)입니다. */
export const sign = (signKey, message) => b64(crypto.sign(null, Buffer.from(String(message), 'utf8'), signPrivateObject(signKey)));

/** 서명이 그 공개 서명 열쇠의 것인지. 모양이 맞지 않거나 열쇠를 쓸 수 없으면 false 입니다(오류를 던지지 않음). */
export function verify(signPublicKey, message, signature) {
  try {
    return crypto.verify(null, Buffer.from(String(message), 'utf8'), signPublicObject(signPublicKey), unb64(signature, SIGN_BYTES));
  } catch {
    return false;
  }
}

// 건넨 열쇠에 붙이는 서명의 대상 글. 대상(공간·방)과 열쇠 번호, 받는 사람과 그 공개 열쇠, 건넨 사람, 앞 번호와의 이음(prev·proof),
// 잠긴 값을 모두 넣어, 서명을 다른 자리(다른 방·번호·사람)로 옮겨 붙일 수 없게 합니다.
export const grantMessage = {
  /** 한 사람용으로 잠근 공간·방 열쇠. kind 는 'space' 나 'room' 입니다. */
  user: ({ kind, targetId, version, userId, publicKey, by, prev = 0, proof = '', wrapped }) =>
    `${LABEL}/grant|${kindOf(kind)}:${intOf(targetId)}|v${intOf(version)}|to${intOf(userId)}|${publicKey}|by${intOf(by)}|prev${prevOf(prev)}|${proof}|${wrapped}`,
  /** 공간 열쇠로 잠근 방 열쇠(공개 방이던 때의 지난 번호. 서명 확인에만 씁니다). */
  shared: ({ roomId, version, spaceId, spaceKeyVersion, by, prev = 0, proof = '', wrapped }) =>
    `${LABEL}/shared|room:${intOf(roomId)}|v${intOf(version)}|space:${intOf(spaceId)}:v${intOf(spaceKeyVersion)}|by${intOf(by)}|prev${prevOf(prev)}|${proof}|${wrapped}`,
};

/** Canonical statement signed by a trusted device before account-key replacement. */
export const replacementProofText = ({ serverId, userId, publicKey, signPublicKey, expiresAt, requestId }) =>
  `${LABEL}/replacement|server:${String(serverId)}|user:${intOf(userId)}|public:${publicKey}|sign:${signPublicKey}|expires:${String(expiresAt)}${requestId ? `|request:${requestId}` : ''}`;
export const replacementProofMessage = replacementProofText;
function kindOf(kind) {
  if (kind !== 'space' && kind !== 'room') throw new E2eeError('bad_format', '값의 종류가 맞지 않아요.'); // hangul-ok: internal error detail (logDetail; screens draw the error key)
  return kind;
}
function prevOf(prev) {
  if (!Number.isSafeInteger(prev) || prev < 0) throw new E2eeError('bad_format', '번호가 맞지 않아요.'); // hangul-ok: internal error detail (logDetail; screens draw the error key)
  return prev;
}

/**
 * 열쇠 묶음(공개 열쇠 + 공개 서명 열쇠)의 지문: 사람이 읽고 견줄 수 있는 짧은 숫자(다섯 자리씩 여섯 묶음).
 * 확인 창에 요청한 사람의 지문을 보여 주고, 각자의 설정 화면에서 자기 지문을 볼 수 있습니다(전화·대면으로 견줌).
 */
export function bundleFingerprint(publicKey, signPublicKey) {
  const hash = crypto.createHash('sha256').update(`${LABEL}/bundle|${publicKey}|${signPublicKey}`).digest();
  const groups = [];
  for (let i = 0; i < 6; i += 1) groups.push(String(hash.readUInt32BE(i * 4) % 100000).padStart(5, '0'));
  return groups.join(' ');
}

/** 글을 지울 때 글쓴이가 서명하는 글. 받는 앱이 글쓴이의 서명 열쇠로 확인한 뒤에만 자기 Mac 에 받아 둔 내용을 지웁니다. */
export const deleteMessage = ({ roomId, messageId, mid }) => `${LABEL}/delete|room:${intOf(roomId)}|msg:${intOf(messageId)}|${String(mid)}`;

export const authorDeletionText = (serverId, userId, requestId) => JSON.stringify(['ohabout/account-deletion/sign/v1', serverId, userId, requestId]);
export const authorDeletionLookup = (serverId, userId, signPublicKey) => sha256Hex(JSON.stringify(['ohabout/account-deletion/lookup/v1', serverId, userId, signPublicKey]));

// ---------- 열쇠 번호끼리의 이음: 새 열쇠를 만든 사람이 앞 번호의 열쇠를 알고 있었다는 증거

/** 열쇠의 지문(같은 열쇠인지 견줄 때 씀). 열쇠를 되돌릴 수 없는 해시이고, 내 "열쇠 기억" 안에만 둡니다. */
export const keyFingerprint = (key) => b64(crypto.createHash('sha256').update(`${LABEL}/fp|`).update(keyBytes(key)).digest().subarray(0, 16));

/**
 * 새 열쇠(version)를 만들 때 앞 번호(prev)의 열쇠로 만드는 증거. 앞 번호의 열쇠를 가진 사람만 만들 수 있고,
 * 앞 번호의 열쇠를 가진 앱이면 누구나 확인할 수 있습니다. 서버나 DB 에 쓸 수 있는 사람이 자기가 만든 열쇠를 다음 번호로 끼워 넣지 못하게 합니다.
 */
export function chainProof(prevKey, { kind, targetId, version, prev }, newKey) {
  const text = `${LABEL}/chain|${kindOf(kind)}:${intOf(targetId)}|v${intOf(version)}|prev${intOf(prev)}|${keyFingerprint(newKey)}`;
  return b64(crypto.createHmac('sha256', keyBytes(prevKey)).update(text).digest());
}
export function checkChainProof(proof, prevKey, about, newKey) {
  try {
    const want = Buffer.from(chainProof(prevKey, about, newKey));
    const got = Buffer.from(String(proof));
    return want.length === got.length && crypto.timingSafeEqual(want, got);
  } catch {
    return false;
  }
}

// 이 번호의 열쇠를 안다는 확인값: 그 번호의 열쇠로 만들고, 만든 사람(번호와 공개 열쇠)이 묶여 있어 남의 것으로 쓸 수 없습니다(app/core/e2ee.mjs 의 설명).
export function holdProof(key, { kind, targetId, version, userId, publicKey, signPublicKey }) {
  return b64(crypto.createHmac('sha256', keyBytes(key)).update(`${LABEL}/hold|${kindOf(kind)}:${intOf(targetId)}|v${intOf(version)}|u${intOf(userId)}|${publicKey}|${signPublicKey}`).digest());
}
export function checkHoldProof(proof, key, about) {
  try {
    const want = Buffer.from(holdProof(key, about));
    const got = Buffer.from(String(proof));
    return want.length === got.length && crypto.timingSafeEqual(want, got);
  } catch {
    return false;
  }
}

// ---------- 초대 링크(docs/e2ee-design.md 4절)
// 앱이 만든 비밀값(32바이트)은 링크 주소의 # 뒤에만 있고 서버로 가지 않습니다. 여기서 서버에 보내는 토큰, 초대를 쓴 것을 증명하는 서명 쌍, 채널 열쇠를 잠가 둘 쌍을 뽑습니다.
// 43글자의 끝에 남는 2비트를 1로 적어, 서버가 만든 예전 링크(늘 0)와 구분합니다.
const INVITE_RE = /^[A-Za-z0-9_-]{42}[BFJNRVZdhlptx159]$/;
export const isInviteSecret = (text) => typeof text === 'string' && INVITE_RE.test(text);
export function newInviteSecret() {
  const text = b64(randomBytes(KEY_BYTES));
  return text.slice(0, -1) + String.fromCharCode(text.charCodeAt(42) + 1);
}
export function inviteKeys(secret) {
  if (!isInviteSecret(secret)) throw new E2eeError('bad_format', 'not an invite secret');
  const pick = (name) => Buffer.from(crypto.hkdfSync('sha256', unb64(secret), Buffer.alloc(0), `${LABEL}/invite/${name}`, KEY_BYTES));
  const signKey = pick('sign'), boxPrivate = pick('box');
  return { token: b64(pick('token')), signKey, linkKey: signPublicKeyOf(signKey), boxPrivate, boxKey: publicKeyOf(boxPrivate) };
}
// 서명 대상 글(server.js 의 invitePassText·inviteUseText 와 글자 하나까지 같아야 합니다)
//   pass: 만든 사람의 서명. 이 링크로 들어오는 사람을 이 공간·방에 넣는다는 뜻(version: 함께 둔 가장 큰 번호, top: 링크를 만들 때의 번호. "바꿔야 함"이었으면 그다음 번호) / made: 링크의 서명. 위 초대와 함께 있는 구성원의 지문 목록이 링크를 만든 앱의 것임 / use: 링크의 서명. 이 사람(이 열쇠)이 썼음
export const inviteText = {
  pass: ({ serverId, kind, targetId, version, top, expiresAt, linkKey, boxKey, by, publicKey, signPublicKey }) =>
    `${LABEL}/invite-pass|server:${String(serverId)}|${kindOf(kind)}:${intOf(targetId)}|v${intOf(version)}|top${intOf(top)}|expires:${intOf(expiresAt)}|link:${linkKey}|box:${boxKey}|by${intOf(by)}|${publicKey}|${signPublicKey}`,
  made: (passText, known) => `${passText}|known:${sha256Hex(String(known))}`,
  use: ({ serverId, linkKey, userId, publicKey, signPublicKey }) => `${LABEL}/invite-use|server:${String(serverId)}|link:${linkKey}|user:${intOf(userId)}|${publicKey}|${signPublicKey}`,
};

// ---------- AES-256-GCM (한 번 잠근 값의 모양: "v1.<nonce>.<잠긴 내용+확인값>")

function gcmSeal(key, plain, aad, nonce = crypto.randomBytes(NONCE_BYTES)) {
  if (nonce.length !== NONCE_BYTES) throw new E2eeError('bad_format', 'nonce의 길이가 맞지 않아요.'); // hangul-ok: internal error detail (logDetail; screens draw the error key)
  const cipher = crypto.createCipheriv('aes-256-gcm', keyBytes(key), nonce);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  return { nonce, sealed: Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]) };
}
function gcmOpen(key, nonce, sealed, aad, what) {
  if (nonce.length !== NONCE_BYTES || sealed.length < TAG_BYTES) throw new E2eeError('bad_format', 'sealed value has a bad length');
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', keyBytes(key), nonce);
    decipher.setAAD(Buffer.from(aad, 'utf8'));
    decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES));
    return Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - TAG_BYTES)), decipher.final()]);
  } catch {
    throw cannotOpen(what);
  }
}
function parts(text, count) {
  const list = typeof text === 'string' ? text.split('.') : [];
  if (list.length !== count + 1 || list[0] !== 'v1') throw new E2eeError('bad_format', 'sealed value has a bad shape');
  return list.slice(1);
}

// ---------- 개인 열쇠를 열쇠 푸는 값으로 잠그기

/** 개인 열쇠를 열쇠 푸는 값으로 잠급니다. 공개 열쇠를 함께 묶어(AAD), 다른 열쇠 쌍의 것과 바꿔 끼울 수 없게 합니다. */
export function lockPrivateKey(privateKey, unlockKey, publicKey, { nonce } = {}) {
  const out = gcmSeal(unlockKey, keyBytes(privateKey, '로그인 정보'), `${LABEL}/private-key|${publicKey}`, nonce); // hangul-ok: internal error detail (logDetail; screens draw the error key)
  return `v1.${b64(out.nonce)}.${b64(out.sealed)}`;
}

/** 잠긴 개인 열쇠를 풉니다. 비밀번호가 틀리면(열쇠 푸는 값이 다르면) 풀리지 않습니다. */
export function unlockPrivateKey(locked, unlockKey, publicKey) {
  const [nonce, sealed] = parts(locked, 2);
  const privateKey = gcmOpen(unlockKey, unb64(nonce), unb64(sealed), `${LABEL}/private-key|${publicKey}`, '내 로그인 정보를'); // hangul-ok: internal error detail (logDetail; screens draw the error key)
  if (privateKey.length !== KEY_BYTES || publicKeyOf(privateKey) !== publicKey) throw cannotOpen('내 로그인 정보를'); // hangul-ok: internal error detail (logDetail; screens draw the error key)
  return privateKey;
}

/** 서명 열쇠를 열쇠 푸는 값으로 잠급니다(개인 열쇠와 같은 방식. 공개 서명 열쇠를 함께 묶습니다). */
export function lockSignKey(signKey, unlockKey, signPublicKey, { nonce } = {}) {
  const out = gcmSeal(unlockKey, keyBytes(signKey, 'sign key'), `${LABEL}/sign-key|${signPublicKey}`, nonce);
  return `v1.${b64(out.nonce)}.${b64(out.sealed)}`;
}

export function unlockSignKey(locked, unlockKey, signPublicKey) {
  const [nonce, sealed] = parts(locked, 2);
  const signKey = gcmOpen(unlockKey, unb64(nonce), unb64(sealed), `${LABEL}/sign-key|${signPublicKey}`, 'sign key');
  if (signKey.length !== KEY_BYTES || signPublicKeyOf(signKey) !== signPublicKey) throw cannotOpen('sign key');
  return signKey;
}

// ---------- 열쇠 기억(다른 사람의 열쇠를 처음 본 값으로 기억해 둔 것)을 내 열쇠로 잠그기

// 내 개인 열쇠에서 뽑은 값으로 잠급니다. 서버에 맡겨 두어 어느 Mac 에서든 같은 기억을 쓰지만, 서버는 내용을 모릅니다.
// 사용자 번호와 순서 번호(seq)를 함께 묶어, 남의 것이나 다른 순서 번호의 것으로 바꿔 끼우면 풀리지 않습니다.
const trustKey = (privateKey) => Buffer.from(crypto.hkdfSync('sha256', keyBytes(privateKey, '로그인 정보'), Buffer.alloc(0), `${LABEL}/trust`, KEY_BYTES)); // hangul-ok: internal error detail (logDetail; screens draw the error key)
const trustAad = (userId, seq) => `${LABEL}/trust|user=${intOf(userId)}|seq=${intOf(seq)}`;

/** 열쇠 기억(JSON 으로 바꿀 수 있는 값)을 잠급니다. 모양: "v1.<nonce>.<잠긴 내용>" */
export function sealTrust(privateKey, userId, seq, value, { nonce } = {}) {
  const out = gcmSeal(trustKey(privateKey), Buffer.from(JSON.stringify(value), 'utf8'), trustAad(userId, seq), nonce);
  return `v1.${b64(out.nonce)}.${b64(out.sealed)}`;
}
export function openTrust(privateKey, userId, seq, sealedText) {
  const [nonce, sealed] = parts(sealedText, 2);
  return JSON.parse(gcmOpen(trustKey(privateKey), unb64(nonce), unb64(sealed), trustAad(userId, seq), 'trust record').toString('utf8'));
}

// 미리 기억한 사람의 지문 기록(서버의 key_pins, 설계 H6 T2). 열쇠 기억과 같은 열쇠로 잠그되 묶는 글을 달리해(…/pins), 서버가 두 기록을
// 서로 바꿔 끼우면 풀리지 않게 합니다. 사용자 번호와 순서 번호도 함께 묶습니다.
const pinsAad = (userId, seq) => `${LABEL}/pins|user=${intOf(userId)}|seq=${intOf(seq)}`;
export function sealPins(privateKey, userId, seq, value, { nonce } = {}) {
  const out = gcmSeal(trustKey(privateKey), Buffer.from(JSON.stringify(value), 'utf8'), pinsAad(userId, seq), nonce);
  return `v1.${b64(out.nonce)}.${b64(out.sealed)}`;
}
export function openPins(privateKey, userId, seq, sealedText) {
  const [nonce, sealed] = parts(sealedText, 2);
  return JSON.parse(gcmOpen(trustKey(privateKey), unb64(nonce), unb64(sealed), pinsAad(userId, seq), 'pins record').toString('utf8'));
}

// ---------- 열쇠를 다른 사람용으로 잠그기(일회용 X25519 + HKDF + AES-256-GCM)

/** 공간·방 열쇠(32바이트)를 새로 만듭니다. */
export const newKey = () => crypto.randomBytes(KEY_BYTES);

// 어느 열쇠인지 적는 글(잠글 때와 풀 때 같아야 풀립니다). 서버가 다른 공간·방의 열쇠를 바꿔 끼워 주어도 풀리지 않게 합니다.
export const keyContext = {
  space: (spaceId, version) => `space:${intOf(spaceId)}:v${intOf(version)}`,
  room: (roomId, version) => `room:${intOf(roomId)}:v${intOf(version)}`,
  // 공개 방이던 때의 방 열쇠(공간 열쇠로 잠근 것): 어느 공간 열쇠(번호)로 잠갔는지도 함께 묶여 있습니다.
  roomBySpace: (roomId, version, spaceId, spaceVersion) => `room:${intOf(roomId)}:v${intOf(version)}|space:${intOf(spaceId)}:v${intOf(spaceVersion)}`,
};
function intOf(value) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new E2eeError('bad_format', '번호가 맞지 않아요.'); // hangul-ok: internal error detail (logDetail; screens draw the error key)
  return value;
}

function sealSecret(ephemeralPublic, recipientPublic, shared) {
  const salt = Buffer.concat([unb64(ephemeralPublic, KEY_BYTES), unb64(recipientPublic, KEY_BYTES)]);
  return Buffer.from(crypto.hkdfSync('sha256', shared, salt, `${LABEL}/seal`, KEY_BYTES));
}

/**
 * 열쇠를 받는 사람의 공개 열쇠로 잠급니다. 받는 사람의 개인 열쇠로만 풀립니다.
 * 잠글 때마다 일회용 열쇠 쌍을 새로 만들어 쓰고 버립니다. 모양: "v1.<일회용 공개 열쇠>.<nonce>.<잠긴 열쇠>"
 * @param {Buffer} key 잠글 열쇠(32바이트) @param {string} recipientPublicKey 받는 사람의 공개 열쇠 @param {string} context keyContext 로 만든 글
 */
export function sealKey(key, recipientPublicKey, context, { ephemeralPrivateKey, nonce } = {}) {
  const ephemeral = ephemeralPrivateKey || generateKeyPair().privateKey;
  const ephemeralPublic = publicKeyOf(ephemeral);
  const shared = crypto.diffieHellman({ privateKey: privateObject(ephemeral), publicKey: publicObject(recipientPublicKey) });
  const out = gcmSeal(sealSecret(ephemeralPublic, recipientPublicKey, shared), keyBytes(key), `${LABEL}/seal|${context}`, nonce);
  return `v1.${ephemeralPublic}.${b64(out.nonce)}.${b64(out.sealed)}`;
}

/** sealKey 로 잠근 열쇠를 내 개인 열쇠로 풉니다. 다른 사람용이거나 다른 공간·방의 것이면 풀리지 않습니다. */
export function openKey(sealed, privateKey, context) {
  const [ephemeralPublic, nonce, body] = parts(sealed, 3);
  let shared;
  try {
    shared = crypto.diffieHellman({ privateKey: privateObject(privateKey), publicKey: publicObject(ephemeralPublic) });
  } catch (e) {
    if (e instanceof E2eeError) throw e;
    throw cannotOpen('받은 값을'); // hangul-ok: internal error detail (logDetail; screens draw the error key)
  }
  const key = gcmOpen(sealSecret(ephemeralPublic, publicKeyOf(privateKey), shared), unb64(nonce), unb64(body), `${LABEL}/seal|${context}`, '받은 값을'); // hangul-ok: internal error detail (logDetail; screens draw the error key)
  return keyBytes(key);
}

// ---------- 열쇠를 다른 열쇠로 잠그기(공개 방이던 때의 방 열쇠를 공간 열쇠로)
// 앱은 이제 풀기(unwrapKey)만 합니다: 공개 방 구조가 없어지기 전에 올려 둔 지난 번호를 읽을 때. 잠그기(wrapKey)는 시험에서 그 옛 줄을 만들 때만 씁니다.

export function wrapKey(key, wrappingKey, context, { nonce } = {}) {
  const out = gcmSeal(wrappingKey, keyBytes(key), `${LABEL}/wrap|${context}`, nonce);
  return `v1.${b64(out.nonce)}.${b64(out.sealed)}`;
}
export function unwrapKey(wrapped, wrappingKey, context) {
  const [nonce, sealed] = parts(wrapped, 2);
  return keyBytes(gcmOpen(wrappingKey, unb64(nonce), unb64(sealed), `${LABEL}/wrap|${context}`, '받은 값을')); // hangul-ok: internal error detail (logDetail; screens draw the error key)
}

// ---------- 글·바이트 잠그기(방 열쇠로)

// 방 번호·글 종류·열쇠 번호를 함께 묶습니다(AAD). 잠긴 글을 다른 방이나 다른 종류의 글로 옮겨 붙이면 풀리지 않습니다.
function contentAad({ roomId, kind, keyVersion } = {}) {
  if (typeof kind !== 'string' || !/^[a-z][a-z0-9_.-]{0,39}$/.test(kind)) throw new E2eeError('bad_format', '메시지 종류가 맞지 않아요.'); // hangul-ok: internal error detail (logDetail; screens draw the error key)
  return `${LABEL}/content|room=${intOf(roomId)}|kind=${kind}|key=${intOf(keyVersion)}`;
}

/** 바이트(첨부 등)를 잠급니다. 결과는 nonce(12바이트) + 잠긴 내용 + 확인값(16바이트)을 이은 Buffer 입니다. */
export function encryptBytes(key, bytes, about, { nonce } = {}) {
  const out = gcmSeal(key, Buffer.from(bytes), contentAad(about), nonce);
  return Buffer.concat([out.nonce, out.sealed]);
}
export function decryptBytes(key, blob, about) {
  const buf = Buffer.from(blob);
  if (buf.length < NONCE_BYTES + TAG_BYTES) throw new E2eeError('bad_format', 'sealed value has a bad length');
  return gcmOpen(key, buf.subarray(0, NONCE_BYTES), buf.subarray(NONCE_BYTES), contentAad(about), '내용을'); // hangul-ok: internal error detail (logDetail; screens draw the error key)
}
/** encryptBytes·decryptBytes 와 같은 결과(방 핵심 판이 첨부에 쓰는 비동기 함수와 이름을 맞춤). */
export const encryptBytesAsync = async (key, bytes, about, options) => encryptBytes(key, bytes, about, options);
export const decryptBytesAsync = async (key, blob, about) => decryptBytes(key, blob, about);

/** 글을 잠급니다. 글마다 새 nonce 를 씁니다. 모양: "v1.<nonce>.<잠긴 글>" */
export function encryptText(key, text, about, { nonce } = {}) {
  const out = gcmSeal(key, Buffer.from(String(text), 'utf8'), contentAad(about), nonce);
  return `v1.${b64(out.nonce)}.${b64(out.sealed)}`;
}
export function decryptText(key, sealedText, about) {
  const [nonce, sealed] = parts(sealedText, 2);
  return gcmOpen(key, unb64(nonce), unb64(sealed), contentAad(about), '메시지를').toString('utf8'); // hangul-ok: internal error detail (logDetail; screens draw the error key)
}

// ---------- 계정에 올릴 값 묶음

/**
 * 가입하거나 비밀번호를 새로 정할 때 서버에 올릴 값을 만듭니다.
 * privateKey·signKey 를 주면 그 열쇠들을 새 비밀번호로 다시 잠그고(비밀번호 변경), 주지 않으면 새 열쇠 쌍 두 개를 만듭니다(가입, 재설정 뒤).
 * 돌려주는 upload 는 서버로 보내는 값이고, privateKey·signKey 는 이 Mac 의 메모리에만 둡니다.
 */
export async function passwordBundle(password, { privateKey = null, signKey = null, N = KDF_N } = {}) {
  if (!!privateKey !== !!signKey) throw new E2eeError('bad_key', 'private key and sign key must be given together');
  const pair = privateKey ? { privateKey, publicKey: publicKeyOf(privateKey) } : generateKeyPair();
  const signPair = signKey ? { signKey, signPublicKey: signPublicKeyOf(signKey) } : generateSignKeyPair();
  const kdfSalt = newSalt();
  const { loginKey, unlockKey } = await derivePasswordKeys(password, kdfSalt, N);
  return {
    upload: {
      kdfSalt, kdfN: N, loginKey,
      publicKey: pair.publicKey, encPrivateKey: lockPrivateKey(pair.privateKey, unlockKey, pair.publicKey),
      signPublicKey: signPair.signPublicKey, encSignKey: lockSignKey(signPair.signKey, unlockKey, signPair.signPublicKey),
    },
    privateKey: pair.privateKey,
    signKey: signPair.signKey,
  };
}

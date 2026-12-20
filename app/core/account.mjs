// 가입·로그인·비밀번호 변경·재설정에서 앱이 하는 계산(방 핵심: Electron·Node 전용 API 를 쓰지 않는 순수 흐름. Mac 과 폰 앱이 같이 씀).
// 새로 정하는 비밀번호의 최소 길이(passwordMin)는 메인 프로세스가 방 서버의 /api/health 에서 읽어 넘깁니다(서버는 비밀번호를 모름).
// 비밀번호는 방 서버로 보내지 않습니다. 비밀번호로 로그인용 값과 열쇠 푸는 값을 계산해, 로그인용 값만 보냅니다(docs/e2ee-design.md 2절).
// api 는 방 서버에 요청을 보내는 함수(method, path, body) 입니다(메인 프로세스에서는 Connection.api).
import { koT } from './i18n/index.mjs';
import { E2eeError, KDF_N, checkPassword, derivePasswordKeys, newSalt, passwordBundle, randomBytes, replacementProofText, sign, toBase64url, unlockPrivateKey, unlockSignKey } from './e2ee.mjs';

// 화면에 보일 오류: 메시지는 한국어(옛 호출자·로그)로 두고 key·params 에 사전 열쇠를 실어, 화면이 보는 사람의 언어로 그려요.
// 코드가 e2ee.mjs 의 PLAIN 표에 있으면 표의 글이 메시지가 되고(그 오류는 아래에서 key 없이 던짐) key 는 안 씁니다.
const shown = (code, key, params) => Object.assign(new E2eeError(code, koT(key, params)), { key, params });

// 로그인 전에 이 계정의 소금값·세기를 받아 비밀번호로 값을 계산합니다(없는 메일에도 서버가 같은 모양의 값을 줍니다).
// 서버가 준 세기가 앱의 기본 세기보다 낮으면 계산하지 않습니다. 서버(나 중간에서 응답을 바꾸는 사람)가 세기를 낮춰 주면,
// 그 약한 세기로 계산한 로그인용 값이 나가 비밀번호를 대입하기 쉬워지기 때문입니다. minN 은 시험에서만 낮춥니다.
async function passwordKeys(api, email, password, minN = KDF_N) {
  const pre = await api('POST', '/api/prelogin', { email });
  if (!Number.isInteger(pre?.kdfN) || pre.kdfN < minN) throw shown('weak_kdf', 'core.account.weakKdf');
  return derivePasswordKeys(password, pre.kdfSalt, pre.kdfN);
}

// 이 앱 설치의 무작위 번호(감사 P2-2): 로그인·재설정·복구 마침에 실어 서버가 바꾼 기기 이름을 다시 로그인한 같은 설치에만 이어 줘요.
// 서버 주소(origin)마다 따로 만들어요(감사 참고 B): 한 앱이 여러 서버에 로그인해도 서버끼리 같은 번호로 같은 설치를 이어 볼 수 없게.
// read(origin)·write(origin, tag): 계정과 무관한 기기 설정 보관소(로그아웃해도 남음). 모양이 틀린 값이면 새로 만들어 둬요.
export const INSTALL_TAG_RE = /^[A-Za-z0-9_-]{32,128}$/;
export function installTag(read, write, serverUrl) {
  let origin;
  try { origin = new URL(String(serverUrl)).origin; } catch { origin = String(serverUrl || ''); }
  const saved = String(read(origin) || '');
  if (INSTALL_TAG_RE.test(saved)) return saved;
  const tag = toBase64url(randomBytes(24));
  write(origin, tag);
  return tag;
}

/** 가입: 열쇠 쌍 두 개(대화 열쇠를 받는 것, 건넨 열쇠에 서명하는 것)를 만들고, 개인 열쇠들을 비밀번호에서 나온 값으로 잠가 올립니다. */
// code: 가입 메일 인증번호(메일 확인을 켠 서버만). 없으면 싣지 않습니다.
export async function signup(api, { email, name, title, password, code }, { N = KDF_N, passwordMin } = {}) {
  checkPassword(password, email, 'password', passwordMin);
  const { upload } = await passwordBundle(password, { N });
  return api('POST', '/api/signup', { email, name, title, ...upload, ...(code ? { code } : {}) });
}

/**
 * 로그인: 로그인용 값으로 로그인하고, 받은 잠긴 개인 열쇠를 열쇠 푸는 값으로 풉니다.
 * 돌려주는 privateKey 는 메모리에만 둡니다(KeyVault.open 에 넘김).
 */
export async function login(api, { email, password }, { minN = KDF_N } = {}) {
  const keys = await passwordKeys(api, email, password, minN);
  const out = await api('POST', '/api/login', { email, loginKey: keys.loginKey });
  // 풀지 못하면(저장된 로그인 정보가 맞지 않음) "메시지를 열지 못했어요"가 아니라 로그인 문장으로 알립니다. 원래 문구는 logDetail(앱 기록)에 남습니다.
  const unlocked = (open) => { try { return open(); } catch (e) { throw new E2eeError('login_mismatch', e?.logDetail ?? e?.message ?? 'unlock failed'); } };
  return {
    token: out.token, user: out.user,
    publicKey: out.keys.publicKey, privateKey: unlocked(() => unlockPrivateKey(out.keys.encPrivateKey, keys.unlockKey, out.keys.publicKey)),
    signPublicKey: out.keys.signPublicKey, signKey: unlocked(() => unlockSignKey(out.keys.encSignKey, keys.unlockKey, out.keys.signPublicKey)),
  };
}

/**
 * 관리자가 재설정한 뒤: 임시 비밀번호로 본인을 확인받고 새 비밀번호를 정합니다.
 * 예전 비밀번호로 잠근 개인 열쇠는 풀 수 없으므로 새 열쇠 쌍(두 개)을 만들어 올립니다. 열쇠가 바뀌었으므로 공간·방 열쇠는
 * 다른 구성원이 화면에서 확인한 뒤에 다시 건네줍니다(자동으로 오지 않음).
 */
export async function finishReset(api, { email, tempPassword, newPassword }, { N = KDF_N, minN = KDF_N, passwordMin } = {}) {
  checkPassword(newPassword, email, 'newPassword', passwordMin);
  if (newPassword === tempPassword) throw shown('same_password', 'errors.same_password');
  const temp = await passwordKeys(api, email, tempPassword, minN);
  const made = await passwordBundle(newPassword, { N });
  const out = await api('POST', '/api/password/reset-finish', { email, tempLoginKey: temp.loginKey, ...made.upload });
  return { token: out.token, user: out.user, publicKey: made.upload.publicKey, privateKey: made.privateKey, signPublicKey: made.upload.signPublicKey, signKey: made.signKey };
}

async function recoveryKeys({ email, code, newPassword }, { N = KDF_N, passwordMin } = {}) {
  const normalized = String(code ?? '').trim();
  if (!/^\d{8}$/.test(normalized)) throw shown('bad_recovery_code', 'core.account.badRecoveryCode');
  checkPassword(newPassword, email, 'newPassword', passwordMin);
  return { normalized, made: await passwordBundle(newPassword, { N }) };
}

function discardRecoveryKeys(made) {
  made?.privateKey.fill(0);
  made?.signKey.fill(0);
}

async function finishRecovery(api, email, code, made, proof) {
  const out = await api('POST', '/api/password/recovery/finish', { email, code, ...made.upload, ...(proof ? { replacementProof: proof } : {}) });
  return { token: out.token, user: out.user, publicKey: made.upload.publicKey, privateKey: made.privateKey,
    signPublicKey: made.upload.signPublicKey, signKey: made.signKey };
}

export async function finishPasswordRecovery(api, input, options) {
  const { made, normalized } = await recoveryKeys(input, options);
  try { return await finishRecovery(api, input.email, normalized, made); }
  catch (error) { discardRecoveryKeys(made); throw error; }
}

/** 기기 확인을 기다리는 동안 새 비공개 값은 요청을 시작한 앱에만 둡니다. */
export async function createDeviceRecovery(api, { email, code, newPassword, device }, options) {
  const { made, normalized } = await recoveryKeys({ email, code, newPassword }, options);
  let keys = made;
  const { publicKey, signPublicKey } = keys.upload;
  let ticket;
  try {
    ticket = await api('POST', '/api/password/recovery/device-request', {
      email, code: normalized, device, publicKey, signPublicKey,
    });
    if (typeof ticket?.requestId !== 'string' || !ticket.requestId || !Number.isFinite(Date.parse(ticket.expiresAt))) {
      throw shown('recovery_device_expired', 'core.account.deviceExpired');
    }
  } catch (error) {
    discardRecoveryKeys(keys);
    throw error;
  }
  let finishing = false, committing = false;
  const dispose = () => {
    discardRecoveryKeys(keys);
    keys = null;
  };
  const cancel = () => {
    if (!keys || committing) return;
    dispose();
    void Promise.resolve().then(() => api('POST', '/api/password/recovery/device-cancel', { requestId: ticket.requestId })).catch(() => {});
  };
  const status = async () => {
    if (!keys || Date.parse(ticket.expiresAt) <= Date.now()) {
      dispose();
      return { state: 'expired' };
    }
    const result = await api('POST', '/api/password/recovery/device-status', { requestId: ticket.requestId });
    if (!keys) return { state: 'expired' };
    if (result?.state === 'approved') {
      const proof = result.proof;
      if (proof?.publicKey === publicKey && proof.signPublicKey === signPublicKey && proof.expiresAt === ticket.expiresAt && proof.requestId === ticket.requestId) return { state: 'approved', proof };
    } else if (result?.state === 'waiting') return { state: 'waiting' };
    dispose();
    return { state: result?.state === 'rejected' ? 'rejected' : 'expired' };
  };
  return {
    expiresAt: ticket.expiresAt,
    async status() { return { state: (await status()).state }; },
    cancel,
    async finish() {
      if (finishing) throw shown('recovery_device_busy', 'core.account.deviceBusy');
      finishing = true;
      try {
        const { state, proof } = await status();
        if (state === 'waiting') throw shown('recovery_device_waiting', 'core.account.deviceWaiting');
        if (!keys || !proof) throw shown('recovery_device_expired', 'core.account.requestEnded');
        committing = true;
        const result = await finishRecovery(api, email, normalized, keys, proof);
        keys = null;
        return result;
      } finally { finishing = false; committing = false; }
    },
  };
}

/**
 * A currently trusted device authorizes replacement keys before recovery.
 * The server validates this signature against the account's current signing
 * key. No fingerprint or human comparison number is involved.
 */
export async function keyReplacementProof(api, { serverId, userId, requestId = '', publicKey, signPublicKey, expiresAt, signKey }) {
  if (!serverId || !Number.isSafeInteger(userId) || !publicKey || !signPublicKey || !expiresAt || !signKey) {
    throw new E2eeError('bad_replacement_proof', '로그인 요청 확인 정보가 없어요.'); // hangul-ok: PLAIN 표의 글이 화면에 보이고 이 글은 로그용(logDetail)
  }
  const signature = sign(signKey, replacementProofText({ serverId, userId, publicKey, signPublicKey, expiresAt, requestId }));
  return api('POST', '/api/me/key-replacement-proof', { ...(requestId ? { requestId } : {}), publicKey, signPublicKey, expiresAt, signature });
}

/**
 * 비밀번호 바꾸기에 올릴 값: 지금 비밀번호의 로그인용 값과, 새 비밀번호의 로그인용 값·새 비밀번호로 다시 잠근 개인 열쇠.
 * 열쇠 쌍은 그대로라서 공간·방 열쇠와 대화는 그대로입니다.
 */
export async function passwordChange(api, { email, currentPassword, newPassword, privateKey, signKey }, { N = KDF_N, minN = KDF_N, passwordMin } = {}) {
  checkPassword(newPassword, email, 'newPassword', passwordMin);
  if (!privateKey || !signKey) throw shown('locked', 'core.account.loggedOutChange');
  const current = await passwordKeys(api, email, currentPassword, minN);
  const made = await passwordBundle(newPassword, { privateKey, signKey, N });
  return { currentLoginKey: current.loginKey, ...made.upload };
}

/**
 * 관리자의 비밀번호 재설정에 쓸 임시 비밀번호. 이 Mac 에서 만들어 화면에 한 번 보여 주고, 서버에는 그 로그인용 값만 올립니다.
 */
export async function tempPassword({ N = KDF_N } = {}) {
  const password = toBase64url(randomBytes(12));
  const kdfSalt = newSalt();
  const { loginKey } = await derivePasswordKeys(password, kdfSalt, N);
  return { tempPassword: password, upload: { kdfSalt, kdfN: N, loginKey } };
}

// ---------- 화면이 보낸 요청 가운데 비밀번호가 실린 것

// 화면에서 온 비밀번호 칸의 길이 확인(Mac 의 ipcGuard.mjs text(값, 1000, '비밀번호') 와 같은 오류).
function passwordField(value) {
  const s = value === undefined || value === null ? '' : String(value);
  if (s.length > 1000) throw Object.assign(new Error(koT('core.account.passwordTooLong')), { code: 'bad_input', key: 'core.account.passwordTooLong' });
  return s;
}

export async function accountDeletionProof(api, { email, currentPassword }, { minN = KDF_N } = {}) {
  const password = passwordField(currentPassword);
  if (!password) throw shown('bad_password', 'core.account.currentPassword');
  const { loginKey, unlockKey } = await passwordKeys(api, email, password, minN);
  unlockKey.fill(0);
  return loginKey;
}

const RESET_PATH = /^\/api\/admin\/users\/\d+\/reset-password$/;

/**
 * 화면이 방 서버로 보내는 요청 가운데 비밀번호를 다뤄야 하는 것인지. 'change'(내 비밀번호 바꾸기) · 'reset'(관리자의 비밀번호 재설정) · null.
 * 이런 요청은 화면이 보낸 그대로 서버에 보내지 않습니다(서버는 비밀번호를 받지 않음). sendPasswordRequest 로 보냅니다.
 */
export function passwordRequestKind(method, path, body) {
  if (method === 'PATCH' && path === '/api/me' && body && typeof body === 'object' && body.newPassword !== undefined) return 'change';
  if (method === 'POST' && RESET_PATH.test(path)) return 'reset';
  return null;
}

/**
 * 비밀번호가 실린 요청을 로그인용 값으로 바꿔 보냅니다(passwordRequestKind 가 null 이 아닌 요청만).
 * - change: 지금·새 비밀번호의 로그인용 값과, 새 비밀번호로 다시 잠근 개인 열쇠를 보냅니다(열쇠 쌍은 그대로).
 * - reset: 임시 비밀번호를 이 기기에서 만들어 서버에는 그 로그인용 값만 보내고, 응답에 tempPassword 를 붙여 화면에 한 번 보여 줍니다.
 * @param {(method: string, path: string, body?: object) => Promise<object>} api 방 서버에 요청을 보내는 함수(Connection.api)
 * @param {{ method: string, path: string, body?: object }} request 화면이 보낸 요청(주소는 이미 확인한 것)
 * @param {object} o
 * @param {string} [o.email] 로그인한 사람의 메일
 * @param {Uint8Array} [o.privateKey] 로그인해 있는 동안의 내 개인 열쇠 @param {Uint8Array} [o.signKey] 내 서명 열쇠
 * @param {() => Promise<number>} [o.passwordMin] 새 비밀번호의 최소 길이를 읽는 함수(서버의 /api/health passwordMin)
 * @param {() => void} [o.check] 기다린 뒤마다 부르는 확인(그사이 계정이 바뀌었으면 던짐)
 * @param {number} [o.N] 새로 계산하는 세기(시험에서만 낮춤) @param {number} [o.minN] 서버가 준 세기의 하한(시험에서만 낮춤)
 */
export async function sendPasswordRequest(api, { method, path, body }, { email, privateKey, signKey, passwordMin = async () => undefined, check = () => {}, N = KDF_N, minN = KDF_N } = {}) {
  const kind = passwordRequestKind(method, path, body);
  if (kind === 'change') {
    const { currentPassword, newPassword, ...rest } = body;
    const change = await passwordChange(api, {
      email, currentPassword: passwordField(currentPassword), newPassword: passwordField(newPassword), privateKey, signKey,
    }, { passwordMin: await passwordMin(), N, minN });
    // 열쇠 쌍은 그대로이고 잠그는 비밀번호만 바뀝니다. 이 기기에 잠가 둔 개인 열쇠는 그대로 쓸 수 있습니다(다른 기기의 로그인은 서버가 끝냄).
    check();
    const result = await api(method, path, { ...rest, ...change });
    check();
    return result;
  }
  if (kind === 'reset') {
    const temp = await tempPassword({ N });
    check();
    const result = await api(method, path, temp.upload);
    check();
    return { ...result, tempPassword: temp.tempPassword };
  }
  throw Object.assign(new Error(koT('core.account.notPasswordRequest')), { code: 'bad_input', key: 'core.account.notPasswordRequest' });
}

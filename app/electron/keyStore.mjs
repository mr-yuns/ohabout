// 앱을 다시 열어도 비밀번호를 다시 묻지 않게, 내 개인 열쇠를 이 Mac 에 잠가 둡니다.
// 잠그는 일은 Electron 의 safeStorage 가 합니다(macOS 에서는 키체인에 든 열쇠로 잠급니다. 이 Mac 의 내 로그인 계정으로만 풀립니다).
// 파일은 앱 데이터 폴더에만 두고(0600), 방 서버나 로그로 보내지 않습니다. safeStorage 를 쓸 수 없으면 아무것도 저장하지 않습니다
// (그때는 예전처럼 앱을 다시 열 때 비밀번호로 다시 로그인합니다).
// 로그아웃·로그인 만료·서버 주소 바꾸기·계정이나 열쇠 쌍이 바뀐 것을 알았을 때 지웁니다(main.mjs).
import { rmSync } from 'node:fs';
import { publicKeyOf, signPublicKeyOf } from './e2ee.mjs';
import { writeWhole } from './aside.mjs';
import { readKept } from './readKept.mjs';

/**
 * Electron safeStorage 로 글자를 잠그고 푸는 얇은 도우미. 개인 열쇠 보관소(아래)와 찾기 색인의 열쇠(searchIndex.mjs)가 함께 씁니다.
 * Electron 의 새 safeStorage 는 비동기 함수(…Async)를 씁니다. 없으면(옛 Electron) 예전 함수를 씁니다.
 */
export function safeBox(safe) {
  return {
    /** 이 Mac 에서 안전하게 잠가 둘 수 있는지. 키체인을 쓸 수 없거나, 잠그지 않고 글자 그대로 두는 방식(basic_text)이면 쓰지 않습니다. */
    async available() {
      try {
        return !!safe && !!(await (safe.isAsyncEncryptionAvailable ? safe.isAsyncEncryptionAvailable() : safe.isEncryptionAvailable())) && safe.getSelectedStorageBackend?.() !== 'basic_text';
      } catch {
        return false;
      }
    },
    async seal(text) {
      return safe.encryptStringAsync ? safe.encryptStringAsync(text) : safe.encryptString(text);
    },
    async open(raw) {
      if (!safe.decryptStringAsync) return safe.decryptString(raw);
      const out = await safe.decryptStringAsync(raw);
      return typeof out === 'string' ? out : out.result;
    },
  };
}

export class KeyStore {
  /**
   * @param {object} o
   * @param {string} o.file 잠근 값을 둘 파일 경로(앱 데이터 폴더 안)
   * @param {object} o.safeStorage Electron 의 safeStorage(시험에서는 같은 모양의 가짜)
   */
  constructor({ file, safeStorage }) {
    this.file = file;
    this.box = safeBox(safeStorage);
  }

  /** 이 Mac 에서 안전하게 잠가 둘 수 있는지(safeBox 의 available). */
  available() {
    return this.box.available();
  }

  /**
   * 로그인한 직후: 개인 열쇠와 서명 열쇠를 잠가 둡니다. 저장했으면 true. 어느 서버의 어느 계정 것인지 함께 적어 둡니다.
   * serverUrl 에는 서버 범위 기준(serverScope.mjs: 서버 고유 번호가 있으면 그 번호, 없으면 주소)을 넘깁니다.
   */
  async save({ serverUrl, userId, publicKey, privateKey, signPublicKey, signKey }) {
    // 잠그는 동안(비동기) 로그아웃하면 열쇠가 0 으로 지워지므로, 먼저 글자로 바꿔 둡니다.
    const text = JSON.stringify({
      v: 2, serverUrl: String(serverUrl || ''), userId, publicKey, privateKey: Buffer.from(privateKey).toString('base64url'),
      signPublicKey, signKey: Buffer.from(signKey).toString('base64url'),
    });
    const turn = (this.turn = (this.turn || 0) + 1);
    if (!(await this.available())) {
      this.clear();
      return false;
    }
    let sealed;
    try { sealed = await this.box.seal(text); } catch {
      this.clear();
      return false;
    }
    if (turn !== this.turn) return false; // 그사이 로그아웃했거나(clear) 다른 로그인이 저장을 시작했으면 쓰지 않습니다.
    try { writeWhole(this.file, sealed); return true; } catch { return false; } // 못 쓰면 있던 파일이 온전히 남습니다. 다른 계정의 것이면 다음에 켤 때 맞지 않아 쓰이지 않습니다(restoreSaved)
  }

  /**
   * 앱을 다시 열었을 때: 잠가 둔 개인 열쇠를 풉니다. 없거나, 풀리지 않거나, 다른 서버의 것이거나, 모양이 맞지 않으면 지우고 null 을 돌려줍니다.
   * 파일이 있는데 지금 읽지 못하면 지우지 않고 던집니다.
   * serverUrl 은 서버 범위 기준 하나, 또는 받아 줄 기준 여러 개(배열: 한 줄 설치로 서버 주소가 바뀐 직후의 옛 주소)입니다.
   * 돌려주는 serverUrl 은 저장할 때 적은 기준입니다(지금 기준과 다르면 main.mjs 가 새 기준으로 다시 저장).
   * @returns {Promise<{ serverUrl: string, userId: number, publicKey: string, privateKey: Buffer, signPublicKey: string, signKey: Buffer } | null>}
   */
  async load({ serverUrl }) {
    const accepted = [].concat(serverUrl).map((v) => String(v || ''));
    const raw = readKept(this.file);
    if (!raw) return null;
    try {
      if (!(await this.available())) throw new Error('unavailable');
      const saved = JSON.parse(await this.box.open(raw));
      const privateKey = Buffer.from(String(saved.privateKey || ''), 'base64url');
      const signKey = Buffer.from(String(saved.signKey || ''), 'base64url');
      // 서명 열쇠가 없던 때의 저장값(v 1)은 쓰지 않습니다(비밀번호로 다시 로그인).
      if (saved.v !== 2 || !accepted.includes(saved.serverUrl) || !Number.isInteger(saved.userId) || privateKey.length !== 32 || publicKeyOf(privateKey) !== saved.publicKey
        || signKey.length !== 32 || signPublicKeyOf(signKey) !== saved.signPublicKey) throw new Error('mismatch');
      return { serverUrl: saved.serverUrl, userId: saved.userId, publicKey: saved.publicKey, privateKey, signPublicKey: saved.signPublicKey, signKey };
    } catch {
      this.clear();
      return null;
    }
  }

  /** 이 파일이 누구의 것인지만 봐요({ serverUrl, userId }). load 와 달리 모양이 맞지 않아도 지우지 않아요. */
  async owner() {
    try {
      const saved = JSON.parse(await this.box.open(readKept(this.file)));
      return typeof saved.serverUrl === 'string' && Number.isInteger(saved.userId) ? { serverUrl: saved.serverUrl, userId: saved.userId } : null;
    } catch {
      return null;
    }
  }

  clear() {
    this.turn = (this.turn || 0) + 1; // 잠그는 중이던 저장이 뒤늦게 파일을 쓰지 않게 합니다.
    for (const file of [this.file, `${this.file}.tmp`]) try { rmSync(file, { force: true }); } catch {} // .tmp: 적는 순간 꺼져 남은 것(writeWhole)
  }
}

/**
 * 앱을 다시 열었을 때: 저장된 로그인(토큰)과 이 Mac 에 잠가 둔 개인 열쇠로 이어 갈 수 있는지 봅니다(main.mjs 의 auth:restore).
 * 서버가 아는 지금 계정·공개 열쇠와 저장해 둔 열쇠가 맞을 때만 그 열쇠를 돌려줍니다. 관리자가 비밀번호를 재설정한 계정은
 * 로그인이 모두 끝나 있고(401) 새 비밀번호를 정하면 열쇠 쌍도 바뀌므로, 다른 Mac 에 남아 있던 저장값은 어느 쪽으로도 쓰이지 않습니다.
 *   ok       이어 감({ user, keys })
 *   offline  서버에 닿지 못했거나 열쇠 파일이 있는데 지금 읽지 못함(저장값은 그대로 두고 다시 시도)
 *   expired  로그인이 끝나 있음(저장값을 지움)
 *   locked   저장값이 없거나 계정·열쇠 쌍이 바뀜(저장값을 지움. 비밀번호로 다시 로그인). 저장값이 없어 서버에 묻지 않았으면 noKeys: 서버의 로그인은 살아 있을 수 있어요
 * @param {object} o
 * @param {KeyStore} o.keyStore
 * @param {(method: string, path: string) => Promise<object>} o.api 저장된 토큰을 실어 방 서버에 요청하는 함수
 */
export async function restoreSaved({ keyStore, api, serverUrl }) {
  let saved;
  try { saved = await keyStore.load({ serverUrl }); } catch { return { status: 'offline', unread: true }; } // 저장해 둔 열쇠를 읽지 못함: 서버에 닿지 못한 때처럼 다시 해 보되 까닭은 다르게 말해요
  if (!saved) {
    keyStore.clear();
    return { status: 'locked', noKeys: true };
  }
  try {
    const [{ user }, keys] = await Promise.all([api('GET', '/api/me'), api('GET', '/api/keys?only=self')]); // 내 공개 열쇠 둘만(옛 서버는 매개변수를 모르고 전체를 줘도 같은 칸)
    if (user.id === saved.userId && keys.publicKey === saved.publicKey && keys.signPublicKey === saved.signPublicKey) return { status: 'ok', user, keys: saved };
  } catch (e) {
    saved.privateKey.fill(0);
    saved.signKey.fill(0);
    if (e.status !== 401) return { status: 'offline' };
    keyStore.clear();
    return { status: 'expired', ...(typeof e.detail?.reason === 'string' ? { reason: e.detail.reason } : {}) }; // reason: 서버가 알려 준 까닭(비밀번호가 바뀜 등)
  }
  saved.privateKey.fill(0);
  saved.signKey.fill(0);
  keyStore.clear();
  return { status: 'locked' };
}

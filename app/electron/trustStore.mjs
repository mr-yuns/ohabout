// 열쇠 기억을 이 Mac 에도 둡니다. 열쇠 기억(다른 사람의 열쇠를 처음 본 값, 누구에게 어느 번호까지 열쇠를 건넸는지, 내가 받아들인 열쇠의 지문)은
// 내 열쇠로 잠가 방 서버에 맡겨 두는데(keys.mjs), 서버에만 있으면 서버에 손을 댈 수 있는 사람이 그 줄을 지우거나 옛 값으로 되돌린 뒤
// 앱이 다시 켜질 때 "처음 받는 열쇠"인 것처럼 자기 열쇠를 끼워 넣을 수 있습니다. 이 Mac 에 둔 사본과 견줘 그런 일을 알아봅니다.
//   <앱 데이터 폴더>/trust/<서버 주소의 해시>/<사용자 번호>/
//     key.bin     이 파일을 잠그는 열쇠(32바이트)를 safeStorage(macOS 키체인의 열쇠)로 잠근 것
//     trust.bin   { version(이 Mac 이 서버에 올라가 있다고 확인한 순서 번호), pending(아직 서버에 올리지 못한 변경이 있는지. 옛 사본에는 없음),
//                   publicKey·signPublicKey(그때의 내 공개 열쇠 둘. 비밀번호를 다시 정할 때 옮겨 온 것이 내 것인지 견줌, keys.mjs sameOwner), trust, pins(지문 기록 사본: version·pending·fp·keys, 새 서버에서만) } 를 그 열쇠로 잠근 것(AES-256-GCM)
// 로그아웃해도 지우지 않습니다(다시 로그인했을 때 견줄 수 있게). "이 Mac 에서 내 자료 지우기"로만 지웁니다.
// safeStorage 를 쓸 수 없으면 아무것도 두지 않습니다(그 Mac 에서는 서버의 기억만 믿을 수밖에 없습니다).
// Electron 을 쓰지 않는 순수 모듈입니다(safeStorage 는 생성자로 받음).
import { createHash } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import * as e2ee from './e2ee.mjs';
import { safeBox } from './keyStore.mjs';
import { readKept } from './readKept.mjs';
import { writeWhole } from './aside.mjs';

const KIND = 'local.trust';

export class TrustStore {
  /**
   * @param {object} o
   * @param {string} o.dir 둘 폴더(앱 데이터 폴더의 trust)
   * @param {object} o.safeStorage Electron 의 safeStorage(시험에서는 같은 모양의 가짜)
   */
  constructor({ dir, safeStorage }) {
    this.dir = dir;
    this.box = safeBox(safeStorage);
  }

  static scopeDir(dir, serverUrl, userId) {
    return join(dir, createHash('sha256').update(String(serverUrl || '')).digest('hex').slice(0, 16), String(userId));
  }

  /**
   * 한 서버·계정의 사본을 다루는 손잡이(열쇠 보관소 KeyVault.open 의 local 로 넘김).
   *   load()      이 Mac 에 둔 사본({ version, publicKey, trust })을 읽습니다. 없거나 읽을 수 없으면 null
   *   save(data)  사본을 씁니다(디스크까지). 잠가 둘 수 없는 Mac 이면 아무것도 하지 않습니다
   */
  scope(serverUrl, userId) {
    const dir = TrustStore.scopeDir(this.dir, serverUrl, userId);
    const about = { roomId: userId, kind: KIND, keyVersion: 1 };
    let key = null;
    return {
      load: async () => {
        key = null;
        if (!Number.isSafeInteger(userId) || userId <= 0 || !(await this.box.available())) return null;
        const keyFile = join(dir, 'key.bin');
        if (existsSync(keyFile)) {
          // 열쇠 파일이 있는데 풀리지 않으면(키체인 문제) 사본을 덮어쓰지 않습니다. 이번 실행은 사본 없이 갑니다.
          try {
            const saved = JSON.parse(await this.box.open(readFileSync(keyFile)));
            const k = Buffer.from(String(saved.key || ''), 'base64url');
            if (saved.v === 1 && k.length === 32) key = k;
          } catch {}
          if (!key) return null;
        } else {
          const fresh = e2ee.newKey();
          const sealed = await this.box.seal(JSON.stringify({ v: 1, key: fresh.toString('base64url') }));
          mkdirSync(dir, { recursive: true, mode: 0o700 });
          writeWhole(keyFile, sealed);
          key = fresh;
        }
        let raw;
        // 사본이 있는데 읽지 못함: 열쇠가 풀리지 않은 때처럼 덮어쓰지 않고, 이번 실행은 사본 없이 갑니다.
        try { raw = readKept(join(dir, 'trust.bin')); } catch { key = null; }
        if (!raw) return null;
        try {
          const data = JSON.parse(e2ee.decryptBytes(key, raw, about).toString('utf8'));
          return data && typeof data === 'object' && Number.isSafeInteger(data.version) && typeof data.publicKey === 'string' && data.trust && typeof data.trust === 'object' ? data : null;
        } catch {
          return null;
        }
      },
      save: (data) => {
        if (!key) return false;
        try {
          const file = join(dir, 'trust.bin');
          const fd = openSync(`${file}.tmp`, 'w', 0o600);
          try {
            writeSync(fd, e2ee.encryptBytes(key, Buffer.from(JSON.stringify(data), 'utf8'), about));
            fsyncSync(fd);
          } finally {
            closeSync(fd);
          }
          renameSync(`${file}.tmp`, file);
          return true;
        } catch {
          return false;
        }
      },
    };
  }

  /** "이 Mac 에서 내 자료 지우기": 이 계정의 사본을 지웁니다. */
  wipe(serverUrl, userId) {
    try { rmSync(TrustStore.scopeDir(this.dir, serverUrl, userId), { recursive: true, force: true }); } catch {}
  }
}

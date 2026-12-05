// 이 기기의 대화 보관소(사본)의 모양과, 폰 앱이 쓰는 "메모리 + 비동기 영속" 보관소(docs/mobile-design.md 4.5).
//
// 내용 계층(content.mjs)은 보관소를 동기로 부릅니다(글을 풀자마자 넣고, 받아 둔 것을 바로 꺼냄). 그래서 보관소는 메모리에서 바로 답하고,
// 오래 남기는 일은 각자 알아서 합니다.
//   · Mac: chatStore.mjs 의 ChatStore. 메모리에 두고, 바뀐 것을 잠가 파일에 이어 씁니다(동기 파일 쓰기).
//   · 폰: 아래 MemoryStore. 메모리에 두고, IndexedDB 같은 비동기 저장소(backend)에 뒤에서 씁니다. 앱을 열 때 open() 으로 저장소의 사본을
//     메모리에 올린 뒤 방 핵심을 시작합니다.
//
// 이 파일은 Electron·Node 전용 API 를 쓰지 않습니다(방 핵심).
import * as e2ee from './e2ee.mjs';

/**
 * 내용 계층이 쓰는 보관소의 모양. 모두 동기 함수입니다.
 * @typedef {object} RoomStore
 * @property {boolean} persistent 기기에 남기고 있는지(false 면 메모리에만 둠: 첨부를 미리 받아 두지 않음)
 * @property {(roomId: number, id: number) => object|null} get 이 글의 내용 덩어리(잠긴 글을 풀어 얻은 것). 없으면 null
 * @property {(roomId: number, id: number, content: object) => boolean} put 푼 글의 내용을 넣음. 이미 받아 둔 글은 같은 글 식별자(mid)일 때만,
 *   고친 횟수(rev)가 같거나 높을 때만 바꿉니다. 다른 글 식별자가 같은 글 번호로 오면 덮지 않고 false
 * @property {(roomId: number, id: number) => void} remove 글쓴이 본인이 지운 것이 확인된 글: 내용과 그 글에 붙은 첨부를 지움
 * @property {() => Iterable<{roomId: number, id: number, content: object}>} cachedMessages 이 기기에 보관된 메시지
 * @property {(fileId: string) => boolean} hasFile 첨부의 잠긴 내용을 받아 두었는지
 * @property {(fileId: string) => Uint8Array|null} readFile 받아 둔 첨부의 잠긴 내용(서버에 올라갔던 그대로)
 * @property {(fileId: string, bytes: Uint8Array) => boolean} writeFile 첨부의 잠긴 내용을 받아 둠
 */

/**
 * 비동기 저장소(backend)의 모양: 키와 값을 두는 곳(IndexedDB 의 object store 하나, Capacitor 의 파일 저장 등).
 * 값은 Uint8Array 입니다. 글 내용은 보관소 열쇠로 잠근 바이트, 첨부는 서버에 올라갔던 잠긴 바이트 그대로입니다.
 * @typedef {object} StoreBackend
 * @property {() => Promise<Array<[string, Uint8Array]>>} entries 저장된 것 모두
 * @property {(key: string, value: Uint8Array) => Promise<void>} set
 * @property {(key: string) => Promise<void>} delete
 * @property {() => Promise<void>} [clear] 모두 지움(없으면 하나씩 지움)
 */

const LOCAL_KIND = 'local.chats'; // 글 내용을 잠글 때 함께 묶는 이름(Mac 의 chatStore 와 같은 이름)
const FILE_ID = /^[\w-]{1,80}$/;
const MESSAGE_KEY = /^m:(\d{1,15}):(\d{1,15})$/;
const FILE_KEY = /^f:([\w-]{1,80})$/;
const messageKey = (roomId, id) => `m:${roomId}:${id}`;
const fileKey = (fileId) => `f:${fileId}`;

/**
 * 메모리에 두고 비동기 저장소에 뒤에서 쓰는 보관소(폰 앱용). RoomStore 모양이라 내용 계층에 그대로 넘깁니다.
 * - 방마다 최근 글 maxPerRoom 개만 둡니다(번호가 작은 것부터 뺌). 서버가 모든 대화를 보관하므로 빠진 글은 다시 받습니다.
 * - 첨부는 열어 본 것만 둡니다(내용 계층의 keepFiles: 'open'). 모두 합쳐 maxFileBytes 를 넘으면 오래 둔 것부터 뺍니다.
 * - 글 내용은 보관소 열쇠(key, 32바이트)로 잠가 저장소에 씁니다. 방 번호·글 번호를 함께 묶어(AAD·내용 안) 자리를 바꿔 끼우면 풀리지 않습니다.
 *   보관소 열쇠는 앱이 기기 보관소(키체인·키스토어)에 따로 둡니다.
 * - 저장소에 쓰다 실패하면 그 뒤로는 메모리에만 두고(persistent: false) onState 로 알립니다.
 */
export class MemoryStore {
  /**
   * @param {object} o
   * @param {StoreBackend} [o.backend] 비동기 저장소. 없으면 메모리에만 둡니다
   * @param {Uint8Array} [o.key] 보관소 열쇠(32바이트). backend 가 있으면 꼭 줍니다
   * @param {number} [o.maxPerRoom] 방마다 남기는 글 수
   * @param {number} [o.maxFileBytes] 받아 둔 첨부의 합계 상한(바이트)
   * @param {(state: {persistent: boolean, problem: string}) => void} [o.onState]
   */
  constructor({ backend = null, key = null, maxPerRoom = 300, maxFileBytes = 200 * 1024 * 1024, onState = null } = {}) {
    if (backend && !(key instanceof Uint8Array && key.length === 32)) throw new e2ee.E2eeError('bad_key', 'store key has a bad length');
    this.backend = backend;
    this.key = key;
    this.maxPerRoom = maxPerRoom;
    this.maxFileBytes = maxFileBytes;
    this.onState = onState;
    this.problem = '';
    this.rooms = new Map(); // 방 번호 → Map(글 번호 → 내용 덩어리)
    this.files = new Map(); // 파일 번호 → 잠긴 바이트(넣은 순서 = 오래된 순서)
    this.fileBytes = 0;
    this.writing = Promise.resolve(); // 저장소에 쓰는 일을 차례로 잇습니다(같은 키를 쓰고 지우는 순서가 뒤바뀌지 않게)
    this.ready = Promise.resolve();
  }

  /** 기기에 남기고 있는지 */
  get persistent() {
    return !!this.backend && !this.problem;
  }

  get state() {
    return { persistent: this.persistent, problem: this.problem };
  }

  #about(roomId) {
    return { roomId, kind: LOCAL_KIND, keyVersion: 1 };
  }

  /**
   * 저장소의 사본을 메모리에 올립니다(방 핵심을 시작하기 전에 기다림). 풀리지 않거나 자리가 맞지 않는 줄은 버리고 저장소에서도 지웁니다.
   * 읽지 못하면 메모리에만 두고 이어 갑니다(대화는 서버에서 다시 받음).
   */
  open() {
    this.ready = (async () => {
      if (!this.backend) return;
      let list;
      try {
        list = await this.backend.entries();
      } catch {
        this.#failed('read');
        return;
      }
      const broken = [];
      for (const [k, value] of list) {
        const m = MESSAGE_KEY.exec(k);
        const f = FILE_KEY.exec(k);
        try {
          if (m) {
            const roomId = Number(m[1]);
            const id = Number(m[2]);
            const row = JSON.parse(new TextDecoder().decode(e2ee.decryptBytes(this.key, value, this.#about(roomId))));
            if (row?.roomId !== roomId || row?.id !== id || !row.content || typeof row.content !== 'object') throw new Error('mismatch');
            this.#set(roomId, id, row.content);
          } else if (f && value instanceof Uint8Array) {
            this.#keepFile(f[1], value);
          } else {
            broken.push(k);
          }
        } catch {
          broken.push(k);
        }
      }
      for (const room of this.rooms.keys()) this.#trim(room);
      while (this.fileBytes > this.maxFileBytes) this.#dropOldestFile();
      for (const k of broken) this.#write(() => this.backend.delete(k));
    })();
    return this.ready;
  }

  #failed(problem) {
    if (this.problem) return;
    this.problem = problem;
    try { this.onState?.(this.state); } catch {}
  }

  // 저장소에 쓰는 일을 줄 세웁니다. 실패하면 그 뒤로는 쓰지 않습니다.
  #write(task) {
    if (!this.persistent) return;
    this.writing = this.writing.then(() => (this.persistent ? task() : undefined)).catch(() => this.#failed('write'));
  }

  /** 지금까지 넣은 것을 저장소에 다 쓸 때까지 기다립니다. */
  flush() {
    return this.writing;
  }

  #set(roomId, id, content) {
    const list = this.rooms.get(roomId) || this.rooms.set(roomId, new Map()).get(roomId);
    list.set(id, content);
  }

  // 방마다 최근 글만 남깁니다(번호가 큰 것이 최근 글).
  #trim(roomId) {
    const list = this.rooms.get(roomId);
    if (!list || list.size <= this.maxPerRoom) return;
    const ids = [...list.keys()].sort((a, b) => a - b);
    for (const id of ids.slice(0, ids.length - this.maxPerRoom)) this.#drop(roomId, id);
  }

  // 메모리와 저장소에서 글을 뺍니다(첨부는 그대로: 오래 남은 첨부는 합계 상한으로 빠짐).
  #drop(roomId, id) {
    if (!this.rooms.get(roomId)?.delete(id)) return;
    this.#write(() => this.backend.delete(messageKey(roomId, id)));
  }

  get(roomId, id) {
    return this.rooms.get(roomId)?.get(id) || null;
  }

  put(roomId, id, content) {
    if (!Number.isSafeInteger(roomId) || !Number.isSafeInteger(id) || id <= 0 || !content || typeof content !== 'object') return false;
    const had = this.get(roomId, id);
    if (had && typeof had.mid === 'string' && had.mid !== content.mid) return false;
    if (had && (Number(had.rev) || 0) > (Number(content.rev) || 0)) return true;
    if (had && JSON.stringify(had) === JSON.stringify(content)) return true;
    this.#set(roomId, id, content);
    if (this.persistent) {
      // 잠그는 것은 지금(넣은 그 내용으로), 쓰는 것은 뒤에서 합니다.
      const sealed = e2ee.encryptBytes(this.key, new TextEncoder().encode(JSON.stringify({ roomId, id, content })), this.#about(roomId));
      this.#write(() => this.backend.set(messageKey(roomId, id), sealed));
    }
    this.#trim(roomId);
    return true;
  }

  remove(roomId, id) {
    const had = this.get(roomId, id);
    if (!had) return;
    for (const f of Array.isArray(had.files) ? had.files : []) this.removeFile(f?.id);
    this.#drop(roomId, id);
  }

  /** 내용을 받아 둔 방의 번호들 */
  roomIds() {
    return [...this.rooms].filter(([, list]) => list.size > 0).map(([id]) => id);
  }

  *cachedMessages() {
    for (const [roomId, list] of this.rooms) {
      for (const [id, content] of list) yield { roomId, id, content };
    }
  }

  /** 이 방의 upTo 번호까지의 글과 그 첨부를 지웁니다. 지운 글 수를 돌려줍니다. */
  clearRoom(roomId, upTo) {
    const list = this.rooms.get(roomId);
    if (!list || !Number.isSafeInteger(upTo)) return 0;
    const ids = [...list.keys()].filter((id) => id <= upTo);
    for (const id of ids) this.remove(roomId, id);
    return ids.length;
  }

  #keepFile(fileId, bytes) {
    if (this.files.has(fileId)) this.fileBytes -= this.files.get(fileId).length;
    this.files.delete(fileId);
    this.files.set(fileId, bytes);
    this.fileBytes += bytes.length;
  }

  #dropOldestFile() {
    const [oldest] = this.files.keys();
    if (oldest !== undefined) this.removeFile(oldest);
  }

  // 받아 둔 첨부는 메모리에도 둡니다(동기로 답해야 해서). 그래서 합계 상한(maxFileBytes)을 기기 메모리에 맞게 정합니다.
  hasFile(fileId) {
    const id = String(fileId ?? '');
    return this.persistent && this.files.has(id);
  }

  readFile(fileId) {
    const id = String(fileId ?? '');
    return (this.persistent && this.files.get(id)) || null;
  }

  writeFile(fileId, bytes) {
    const id = String(fileId ?? '');
    if (!this.persistent || !FILE_ID.test(id) || !(bytes instanceof Uint8Array) || bytes.length > this.maxFileBytes) return false;
    const copy = new Uint8Array(bytes);
    this.#keepFile(id, copy);
    this.#write(() => this.backend.set(fileKey(id), copy));
    while (this.fileBytes > this.maxFileBytes) this.#dropOldestFile();
    return true;
  }

  removeFile(fileId) {
    const id = String(fileId ?? '');
    const had = this.files.get(id);
    if (!had) return;
    this.files.delete(id);
    this.fileBytes -= had.length;
    this.#write(() => this.backend.delete(fileKey(id)));
  }

  /** 이 기기의 사본을 모두 지웁니다(로그아웃 뒤 "내 자료 지우기", 열쇠 쌍이 바뀐 것을 알았을 때). */
  wipe() {
    this.rooms.clear();
    this.files.clear();
    this.fileBytes = 0;
    if (!this.backend) return Promise.resolve();
    const backend = this.backend;
    this.writing = this.writing.catch(() => {}).then(async () => {
      if (backend.clear) await backend.clear();
      else for (const [k] of await backend.entries()) await backend.delete(k);
    }).catch(() => this.#failed('write'));
    return this.writing;
  }
}

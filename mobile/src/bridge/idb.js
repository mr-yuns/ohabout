// 대화 사본을 두는 비동기 저장소: IndexedDB 의 object store 하나(app/core/store.mjs 의 StoreBackend 모양).
// 값은 Uint8Array 입니다(글 내용은 보관소 열쇠로 잠근 바이트, 첨부는 서버에 올라갔던 잠긴 바이트 그대로). 평문은 두지 않습니다.
import { t as tNow } from '@core/i18n/index.mjs';

const STORE = 'kv';

function done(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function finished(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('aborted'));
  });
}

/**
 * @param {string} name 데이터베이스 이름(계정·서버마다 따로)
 * @param {IDBFactory} [idb]
 * @returns {import('../../../app/core/store.mjs').StoreBackend & { close(): void }}
 */
export function openBackend(name, idb = globalThis.indexedDB) {
  let db = null;
  const open = () => {
    if (db) return db;
    const request = idb.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    db = done(request).catch((e) => { db = null; throw e; });
    return db;
  };
  const run = async (mode, work) => {
    const tx = (await open()).transaction(STORE, mode);
    const out = work(tx.objectStore(STORE));
    await finished(tx);
    return out ? out.result : undefined;
  };
  return {
    async entries() {
      const store = (await open()).transaction(STORE, 'readonly').objectStore(STORE);
      const [keys, values] = await Promise.all([done(store.getAllKeys()), done(store.getAll())]);
      return keys.map((k, i) => [String(k), values[i] instanceof Uint8Array ? values[i] : new Uint8Array(values[i])]);
    },
    set: (key, value) => run('readwrite', (s) => s.put(value, key)),
    delete: (key) => run('readwrite', (s) => s.delete(key)),
    clear: () => run('readwrite', (s) => s.clear()),
    close() {
      db?.then((d) => d.close()).catch(() => {});
      db = null;
    },
  };
}

/** 데이터베이스를 통째로 지웁니다(로그아웃·세션 끝). */
export function dropBackend(name, idb = globalThis.indexedDB) {
  return new Promise((resolve, reject) => {
    const request = idb.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error(tNow('mobile.bridge.storeOpen')));
  });
}

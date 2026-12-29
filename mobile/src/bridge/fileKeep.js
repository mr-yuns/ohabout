// 붙여 둔 파일과 아직 보내지 못한 글의 파일을 앱을 껐다 켜도 남기는 보관(D-18, 2026-12-23). 글과 파일의 이름·열쇠는 draftStore.js 의 줄에, 내용은 여기에 둬요.
// - 자리는 앱만 읽는 폴더예요: iOS Library/NoCloud(백업에서 빠지고 캐시처럼 비워지지 않음), Android 앱 파일 폴더(앱 전체가 백업에서 빠짐). 계정마다 폴더가 따로예요.
// - 내용은 글과 같은 보관소 열쇠로 잠그고 파일 이름은 번호뿐이에요. 사진은 위치 정보를 뺀 뒤의, 보낼 내용 그대로예요(그 전의 원본은 두지 않음).
// - 조각으로 나눠 써서 화면이 멈추지 않아요. 다 쓴 뒤 `<번호>.ok` 를 남기고, 그 표시가 없는 것(쓰다가 꺼짐)은 없는 것으로 봐요.
// - 언제 지울지는 줄이 정해요(draftStore.js): 보냄·뺌·지움·나간 방이면 지우고, 로그아웃하면 폴더째 지워요(로그인 만료면 글과 함께 남김, session.js #hold). 앱을 켤 때 어느 줄에도 없는 파일과 없는 계정의 폴더를 치워요.
//   읽지 못한 줄이 있으면 그 줄의 파일일 수 있어 치우지 않고(한도까지), 폴더를 이번에만 못 읽은 것이면 줄에 적힌 파일은 있는 것으로 두고(글과 함께 남게), 이번 실행에는 새로 두거나 치우지 않아요.
import { Directory, Filesystem } from '@capacitor/filesystem';
import { e2ee } from '@core/index.mjs';
import { t as tNow } from '@core/i18n/index.mjs';
import { bytesToBase64 } from './shareFile.js';

export const KEEP_MAX = 500 * 1024 * 1024; // 한 계정이 이 기기에 둘 수 있는 양(한 글의 한도 20MB 다섯 개가 다섯 번)
const PIECE = 384 * 1024; // 한 번에 네이티브로 넘기는 양: 한 장면(16.7ms) 안에 끝나게
const ROOT = 'kept';
const folder = (name) => name.replace(/[^\w.-]/g, '_');
const idOf = (file) => file.slice(0, file.lastIndexOf('.'));
const failed = (code, key) => Object.assign(new Error(tNow(key)), { code });

function base64ToBytes(text) {
  if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(text);
  const raw = atob(text);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

/** 계정마다의 폴더. open(이름) → 그 폴더의 파일 읽고 쓰기 · drop(이름) 폴더째 지움 · keepOnly(이름들) 그 밖의 폴더를 지움(없는 계정이 남긴 것) */
export function keepDisk(fs = Filesystem) {
  const at = (path) => ({ path, directory: Directory.LibraryNoCloud });
  const entries = async (path) => ((await fs.readdir(at(path)))?.files || []).map((f) => (typeof f === 'string' ? { name: f } : f));
  const names = async (path) => (await entries(path)).map((f) => f.name);
  const remove = (path) => fs.rmdir({ ...at(path), recursive: true });
  return {
    open(name) {
      const dir = `${ROOT}/${folder(name)}`;
      return {
        // 폴더를 먼저 만들고 읽어요: iOS 는 이미 있는 폴더에 다가갈 때 백업에서 빼므로, 첫 파일을 쓰기 전에 한 번 더 다가가야 해요(@capacitor/filesystem LibraryNoCloud)
        list: async () => { await fs.mkdir({ ...at(dir), recursive: true }).catch(() => {}); return entries(dir); }, // { name, size, mtime }
        write: (file, bytes) => fs.writeFile({ ...at(`${dir}/${file}`), data: bytesToBase64(bytes), recursive: true }),
        read: async (file) => base64ToBytes((await fs.readFile(at(`${dir}/${file}`))).data),
        remove: (file) => fs.deleteFile(at(`${dir}/${file}`)),
      };
    },
    async drop(name) {
      if (await names(ROOT).then((list) => list.includes(folder(name)), () => false)) await remove(`${ROOT}/${folder(name)}`);
    },
    async keepOnly(keep) {
      const mine = new Set(keep.map(folder));
      for (const name of await names(ROOT).catch(() => [])) if (!mine.has(name)) await remove(`${ROOT}/${name}`).catch(() => {});
    },
  };
}

export class FileKeep {
  #have = new Map(); // 번호 → 크기: 다 썼거나 쓰는 중인 것
  #writing = new Map(); // 번호 → 쓰는 중인 약속(같은 파일을 또 남기라고 하면 그것을 함께 기다림)
  #queue = Promise.resolve(); // 디스크 일은 차례로(쓰는 중에 지우면 다 쓴 뒤 지움)
  #closed = false;
  #away = false; // 이번에는 폴더를 읽지 못함

  /** disk: keepDisk().open(계정), key: 보관소 열쇠(32바이트), userId: 이 계정, max: 한 계정의 한도 */
  constructor({ disk, key, userId, max = KEEP_MAX }) {
    Object.assign(this, { disk, key, userId, max });
  }
  #about(id) { return { roomId: this.userId, kind: `lf.${id}`, keyVersion: 1 }; } // 번호까지 묶어, 다른 파일로 바꿔 놓으면 풀리지 않아요
  #run(job) {
    const done = this.#queue.then(job);
    this.#queue = done.catch(() => {});
    return done;
  }

  /** 앱을 켤 때: 줄에 적힌 파일(번호 → 크기) 가운데 온전히 남은 것만 알아 두고, 나머지 파일은 지워요. sure: 줄을 모두 읽었는지 */
  async open(wanted, sure = true) {
    let list;
    try { list = await this.disk.list(); } catch {
      this.#away = true;
      for (const [id, size] of wanted) this.#have.set(id, size);
      return;
    }
    const whole = new Set(list.filter((f) => f.name.endsWith('.ok')).map((f) => idOf(f.name)));
    for (const [id, size] of wanted) if (whole.has(id)) this.#have.set(id, size);
    const spare = sure ? new Set() : this.#spare(list, whole);
    const stale = list.map((f) => f.name).filter((n) => !this.#have.has(idOf(n)) && !spare.has(idOf(n)));
    if (stale.length) void this.#run(() => this.#erase(stale)).catch(() => {});
  }
  /** 누구의 것인지 모르는 온전한 파일: 최근 것부터 한 계정의 한도까지만 둬요. 읽지 못한 줄이 없어지면(draftStore.js) 다음에 켤 때 치워요. */
  #spare(list, whole) {
    const found = new Map();
    for (const { name, size = 0, mtime = 0 } of list) {
      const id = idOf(name);
      if (!whole.has(id) || this.#have.has(id)) continue;
      const x = found.get(id) || { size: 0, at: 0 };
      found.set(id, { size: x.size + size, at: Math.max(x.at, mtime) });
    }
    let used = 0;
    return new Set([...found].sort((a, b) => b[1].at - a[1].at).filter(([, x]) => (used += x.size) <= this.max).map(([id]) => id));
  }

  has(id) { return this.#have.has(id); }

  /** size 만큼 더 둘 자리가 있는지 봐요. 없으면 까닭이 든 오류를 던져요(내용을 읽고 다듬기 전에 먼저). */
  check(size) {
    let used = size;
    for (const n of this.#have.values()) used += n;
    if (used > this.max) throw failed('keep_full', 'mobile.composer.keepFull');
  }

  /** 파일 하나를 잠가 둬요. 다 쓰면 풀려요. 한도를 넘거나 쓰지 못하면 까닭이 든 오류를 던져요(쓰던 것은 치움). */
  put(id, bytes) {
    if (this.#writing.has(id)) return this.#writing.get(id);
    const done = this.#put(id, bytes).finally(() => this.#writing.delete(id));
    this.#writing.set(id, done);
    return done;
  }
  async #put(id, bytes) {
    if (this.#closed || this.#away || this.#have.has(id)) return;
    this.check(bytes.length);
    this.#have.set(id, bytes.length);
    try {
      await this.#run(async () => {
        const sealed = await e2ee.encryptBytesAsync(this.key, bytes, this.#about(id));
        let n = 0;
        for (let i = 0; i < sealed.length; i += PIECE, n += 1) {
          if (!this.#have.has(id)) return; // 쓰는 사이에 뺐어요
          await this.disk.write(`${id}.${n}`, sealed.subarray(i, i + PIECE));
        }
        await this.disk.write(`${id}.ok`, new TextEncoder().encode(String(n)));
      });
    } catch {
      this.drop([id]);
      throw failed('keep_failed', 'mobile.composer.keepFailed');
    }
  }

  /** 남겨 둔 내용. 조각이 없거나 풀리지 않으면 null 이고 이제 없는 파일로 봐요(has). 지금 읽지 못한 것뿐이면 null 이지만 그대로 두어 다음에 다시 읽어요. */
  read(id) {
    if (!this.#have.has(id)) return Promise.resolve(null);
    return this.#run(async () => {
      const parts = []; let count = 0;
      try {
        count = Number(new TextDecoder().decode(await this.disk.read(`${id}.ok`)));
        for (let n = 0; n < count; n += 1) parts.push(await this.disk.read(`${id}.${n}`));
      } catch (e) {
        const names = await this.disk.list().then((list) => new Set(list.map((f) => f.name)), () => null);
        if (names && !(names.has(`${id}.ok`) && Array.from({ length: count }, (_, n) => `${id}.${n}`).every((n) => names.has(n)))) throw e;
        return null;
      }
      return e2ee.decryptBytesAsync(this.key, new Uint8Array(await new Blob(parts).arrayBuffer()), this.#about(id));
    }).catch(() => { this.#have.delete(id); return null; });
  }

  /** 지워요(보냄·뺌·지움). */
  drop(ids) {
    const gone = ids.filter((id) => this.#have.delete(id));
    if (!gone.length || this.#closed) return;
    void this.#run(async () => {
      const mine = new Set(gone);
      await this.#erase((await this.disk.list()).map((f) => f.name).filter((n) => mine.has(idOf(n))));
    }).catch(() => {});
  }

  /** 다 쓴 표시부터 지워, 지우다 꺼져도 반쪽 파일을 쓸 수 있다고 보지 않게 해요. */
  async #erase(names) {
    for (const n of [...names].sort((a, b) => b.endsWith('.ok') - a.endsWith('.ok'))) await this.disk.remove(n).catch(() => {});
  }

  /** 더 쓰지 않아요(로그인이 끝남). 하던 일이 끝나면 풀려요. */
  stop() {
    this.#closed = true;
    return this.#queue;
  }
}

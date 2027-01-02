// "내 AI" 창에서 붙인 파일을 이 Mac 의 앱 전용 폴더에만 둡니다. 방 서버로는 보내지 않습니다.
// - 보내기 전: <root>/staging/<임시 번호>/ (앱을 켤 때 남은 것을 모두 지움. 잠가 둔 사본은 fileKeep.mjs 에 있어, 껐다 켜면 restore 로 되살리고 쓸 때 꺼냄)
// - 보낸 뒤:   <root>/<서버 키>/<내 계정 번호>/room-<방 번호>/<요청 번호>/NN-이름.확장자
//   요청 하나에 폴더 하나입니다. 내 AI 에게는 그 요청의 폴더 하나만 읽기를 더 허용합니다.
// - 폴더는 0700, 파일은 0600. 내 AI 기록을 지우면 그 방의 파일도 지웁니다.
import { chmodSync, existsSync, lstatSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import crypto from 'node:crypto';
import { safeFileName, isInside } from './attachments.mjs';
import { extOf, sniffImage } from './previewKind.mjs';
import { t } from '../core/i18n/index.mjs';
import { cleaned } from '../core/placeless.mjs';
import { cleanPlace } from './placeThread.mjs';
import { localError } from './localError.mjs';
import { readPlain } from './remoteFile.mjs';

/** 남겨 둔 파일을 다시 읽지 못함: 고른 파일을 읽지 못했을 때(src/lib/attachNotice.js bytesOf)와 같은 말, 같은 코드 */
export const unreadable = (name) => localError(t('chat.attachNotice.unreadable', { names: name }), { code: 'unreadable' });
/** 이미 붙여 둔 파일의 내용이 이 Mac 에서 없어짐(보내거나 볼 때 앎). 이름은 둘까지(src/lib/attachNotice.js 와 같음). ids: 없어진 번호 */
export function missing(recs) {
  const names = recs.map((r) => r.name);
  return localError(t('chat.attachNotice.missing', { names: names.length > 2 ? t('chat.attachNotice.more', { names: names.slice(0, 2).join(', '), n: names.length - 2 }) : names.join(', ') }), { code: 'unreadable', ids: recs.map((r) => r.id) });
}

export const AI_FILE_MAX = 20 * 1024 * 1024; // 파일 하나(대화창 첨부와 같은 값)
// 내 AI 에게 한 번에 붙일 수 있는 수. 채널 글(서버가 5개로 정함)과 달리 이 Mac 에만 두는 파일이라 사실상 제한을 두지 않고,
// Claude API 가 요청 하나에 받는 이미지 수(100개)에 맞춘 안전 상한만 둡니다.
export const AI_FILES_PER_MESSAGE = 100;
// 보내지 않고 붙여 둔 파일 수의 상한(채널·세션마다). 한 번에 보낼 수 있는 수의 두 배까지 둡니다(초안 여러 개).
export const AI_STAGED_MAX = AI_FILES_PER_MESSAGE * 2;
const MIME = { pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', json: 'application/json', log: 'text/plain' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function dir700(path) {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  chmodSync(path, 0o700);
  return path;
}

const roomNo = (roomId) => {
  const id = Number(roomId);
  if (!Number.isInteger(id) || id <= 0) throw localError(t('main.ipcGuard.channelDirectMessageNumber'));
  return id;
};

/** 이 Mac 에서 물을 수 없는 파일(폰이 올린 것): 폰에서 그대로 두겠다고 한 내용이면 그 지문, 물은 적이 없으면 null */
async function askedElsewhere(bytes, { placeOk }) {
  const { bytes: plain, left } = await cleanPlace(bytes);
  return { bytes: plain, placeOk: !left ? '' : placeOk === crypto.createHash('sha256').update(plain).digest('hex') ? placeOk : null };
}

export class AiFiles {
  constructor(root) {
    this.root = root;
    this.scope = null; // { key, userId }
    this.copy = async () => null; // 번호로 잠가 둔 사본의 내용(main.mjs 가 fileKeep.read 로 이음). 없으면 null
    this.staged = new Map(); // 임시 번호 -> { id, roomId, name, file, path, size, mime, image }
    // 지난번에 붙여 놓고 보내지 않은 파일은 지웁니다.
    try { rmSync(join(root, 'staging'), { recursive: true, force: true }); } catch {}
  }

  // 서버·계정별로 따로 둡니다(내 AI 기록과 같은 기준).
  setScope(serverUrl, userId) {
    this.scope = serverUrl && userId ? { key: crypto.createHash('sha1').update(String(serverUrl)).digest('hex').slice(0, 10), userId: Number(userId) } : null;
    if (!this.scope) this.discardAll();
  }

  roomDir(roomId) {
    if (!this.scope) throw localError(t('main.aiFiles.useAfterSign'));
    return join(this.root, this.scope.key, String(this.scope.userId), `room-${roomNo(roomId)}`);
  }

  // 화면에 돌려주는 값에는 경로를 넣지 않습니다.
  publicRecord(rec) {
    return { id: rec.id, name: rec.name, size: rec.size, mime: rec.mime, image: rec.image, ...(rec.posted && { posted: rec.posted }) };
  }

  /**
   * 고르기 창 없이 붙는 파일(폰이 올린 것, 채널에 올라온 것, 보낸 요청의 사본): 찍은 자리를 화면 밖에서 뺀 뒤 stage 해요.
   * placeOk: 자리가 남아도 그대로 두겠다고 한 내용의 지문(폰에서 물은 것·보낸 요청에 적힌 것). check: 물어서 정하는 곳(content.mjs checkPlace). 없으면 묻지 못한 것으로 표시해요.
   */
  async receive(roomId, { bytes, placeOk = '', ...file }, check = askedElsewhere) {
    this.admit(roomId, file.name, bytes.byteLength, file.phone);
    const { scope } = this;
    const plain = await check(bytes, { name: file.name, placeOk });
    if (scope?.key !== this.scope?.key || scope?.userId !== this.scope?.userId) throw localError(t('main.aiFiles.useAfterSign')); // 그사이 로그아웃했거나 계정을 바꿈
    return this.stage(roomId, { ...file, bytes: plain.bytes, placeOk: plain.placeOk });
  }

  /**
   * 붙여넣기·끌어다 놓기로 온 파일을 임시 폴더에 둡니다.
   * phone: 폰이 원격으로 올린 파일(remoteAi room.file·solo.file). 폰 몫은 remoteAi 가 PHONE_FILES_COUNT 로 따로 세어, 이 Mac 화면의 붙여 두기 상한에서는 빼요.
   * placeOk: 찍은 자리를 이미 본 내용(content.mjs checkPlace)이면 그 답. '' 남지 않음, 지문 남았지만 그대로 두겠다고 함, null 남았는데 묻지 못함(이 Mac 에 따로 남기지 않음). 주지 않으면 여기서 빼고 봐요.
   */
  stage(roomId, { name, bytes, posted, phone, placeOk }) {
    roomNo(roomId);
    if (!this.scope) throw localError(t('main.aiFiles.useAfterSign'));
    const label = basename(String(name || '파일').normalize('NFC').replace(/[\u0000-\u001f]/g, ' ')).slice(0, 200) || '파일'; // hangul-ok: default attachment file name
    this.admit(roomId, label, bytes.byteLength, phone);
    const now = placeOk === undefined ? cleaned(new Uint8Array(bytes).slice()) : null; // 에이전트에 보내는 사진·동영상도 찍은 자리는 빼요
    const buf = Buffer.from(now ? now.bytes : bytes);
    const id = crypto.randomUUID();
    const imageMime = sniffImage(buf); // 이름·종류 표기를 믿지 않고 내용으로 이미지인지 봅니다.
    const dir = dir700(join(dir700(join(dir700(this.root), 'staging')), id));
    const file = safeFileName(label, 0, imageMime || '');
    const path = join(dir, file);
    if (!isInside(dir, path)) throw localError(t('main.aiFiles.fileNameCantUsed'));
    writeFileSync(path, buf, { mode: 0o600 });
    const rec = { id, roomId: Number(roomId), name: label, file, path, size: buf.length, mime: imageMime || MIME[extOf(label)] || 'application/octet-stream', image: !!imageMime, placeOk: now ? (now.left ? null : '') : placeOk };
    if (posted) rec.posted = posted;
    if (phone) rec.phone = true;
    this.staged.set(id, rec);
    return this.publicRecord(rec);
  }

  /** 더 붙일 수 있는지 봐요(크기·개수). 안 되면 까닭이 든 오류를 던져요. 내용을 읽거나 다듬기 전에 먼저 불러요. */
  admit(roomId, label, size, phone = false) {
    if (size > AI_FILE_MAX) throw localError(t('main.aiFiles.eachFile20Mb', { label }));
    if (!phone && [...this.staged.values()].filter((r) => r.roomId === Number(roomId) && !r.phone).length >= AI_STAGED_MAX) throw localError(t('main.aiFiles.tooManyFilesAttached'));
  }

  /**
   * 잠가 둔 사본(fileKeep.mjs 의 줄)을 다시 붙여 둔 것으로 되살립니다(앱을 껐다 켬·보내기가 되돌아옴). 내용은 보거나 보낼 때 꺼냅니다(ready).
   * read(): 그 사본의 내용(없거나 풀리지 않으면 null)
   */
  restore(roomId, { id, name, size, mime, image, posted, phone, placeOk = '' }, read) {
    if (!this.scope || !UUID.test(id)) return null;
    if (!this.staged.has(id)) this.staged.set(id, { id, roomId: roomNo(roomId), name, file: '', path: '', size, mime, image: !!image, placeOk, ...(posted && { posted }), ...(phone && { phone: true }), read });
    return this.publicRecord(this.staged.get(id));
  }

  /** 되살린 것 가운데 아직 꺼내지 않은 것이 있는지(ids) */
  waits(ids) { return ids.some((id) => this.staged.get(String(id))?.read); }
  /** 되살린 파일의 내용을 임시 폴더에 꺼냅니다(미리보기·저장·보내기 전). 임시 폴더의 것이 없어졌으면 잠가 둔 사본에서 다시 꺼냅니다. 꺼내지 못한 것이 있으면 그 이름을 모아 던집니다. */
  async ready(ids) {
    const lost = [];
    for (const id of ids) {
      const rec = this.staged.get(String(id));
      if (!rec) continue;
      if (!rec.read && !existsSync(rec.path)) rec.read = () => this.copy(rec.id);
      if (!rec.read) continue;
      rec.opening ||= rec.read().then((bytes) => {
        if (this.staged.get(rec.id) !== rec) return true; // 그사이 뺐음
        if (!bytes) return false;
        const dir = dir700(join(dir700(join(dir700(this.root), 'staging')), rec.id));
        const file = safeFileName(rec.name, 0, rec.image ? rec.mime : '');
        const path = join(dir, file);
        if (!isInside(dir, path)) throw localError(t('main.aiFiles.fileNameCantUsed'));
        writeFileSync(path, bytes, { mode: 0o600 });
        Object.assign(rec, { file, path });
        delete rec.read;
        return true;
      }).finally(() => { delete rec.opening; });
      if (!await rec.opening) lost.push(rec);
    }
    if (lost.length) throw missing(lost);
  }

  /** 보내려다 시작하지 않은 요청의 파일을 붙여 둔 것으로 돌려놓습니다(줄에서 취소함·보내지 못함). 번호는 그대로입니다. attach: commit 이 준 것 */
  uncommit(roomId, { batch, ids }) {
    if (!this.scope || !UUID.test(String(batch || ''))) return [];
    const base = join(this.roomDir(roomId), batch);
    const out = [];
    for (const { id, file, name, size, mime, image, posted, placeOk = '' } of ids || []) {
      const from = join(base, file);
      if (this.staged.has(id) || !isInside(base, from) || !existsSync(from)) continue;
      const dir = dir700(join(dir700(join(this.root, 'staging')), id));
      const path = join(dir, file);
      renameSync(from, path);
      const rec = { id, roomId: roomNo(roomId), name, file, path, size, mime, image, placeOk, ...(posted && { posted }) };
      this.staged.set(id, rec);
      out.push(this.publicRecord(rec));
    }
    this.removeBatch(roomId, batch);
    return out;
  }

  /** 보낸 요청의 파일을 새로 붙입니다(같은 말을 고쳐 보내거나 다시 보낼 때). files: 기록의 { name, file, placeOk? }. 없어진 것은 뺍니다. check: receive 를 보세요. resolve: 파일을 찾는 길(에이전트 작업은 지난 실행의 사본도 봄, main.mjs soloFileAt) */
  async again(roomId, batch, files, check, resolve = (ref) => this.resolve(roomId, ref)) {
    const out = [];
    for (const f of files.slice(0, AI_FILES_PER_MESSAGE)) {
      let bytes;
      // 기록과 함께 지워진 것, 그사이 링크·하드 링크·파이프로 바뀐 것(에이전트가 읽는 폴더)은 없는 것으로 봐요(remoteFile.mjs readPlain)
      try { bytes = readPlain(resolve({ batch, file: f.file }).path); } catch { continue; }
      try { out.push(await this.receive(roomId, { name: String(f.name || f.file), bytes, placeOk: f.placeOk }, check)); } catch (e) {
        for (const x of out) this.discard(x.id);
        throw e;
      }
    }
    return out;
  }

  /**
   * 아직 보내지 않은 첨부를 다른 대화 자리로 옮깁니다(새 작업에서 플랫폼·폴더를 바꾸면 새 대화가 되므로). 파일은 임시 폴더에 그대로 있고 자리만 바뀝니다.
   * 붙여 둔 자리가 다르거나 이미 보낸 것은 옮기지 않습니다. @returns {string[]} 옮긴 임시 번호
   */
  move(fromRoom, toRoom, ids = []) {
    const to = roomNo(toRoom);
    const list = [...new Set(ids.map(String))].map((id) => this.staged.get(id)).filter((rec) => rec && rec.roomId === Number(fromRoom));
    for (const rec of list) rec.roomId = to;
    return list.map((rec) => rec.id);
  }

  discard(id) {
    const rec = this.staged.get(String(id));
    if (!rec) return false;
    this.staged.delete(rec.id);
    try { rmSync(join(this.root, 'staging', rec.id), { recursive: true, force: true }); } catch {}
    return true;
  }

  discardAll() {
    for (const id of [...this.staged.keys()]) this.discard(id);
  }

  /**
   * 보낼 때: 붙여 둔 파일을 그 요청의 폴더로 옮깁니다.
   * @returns {{ batch: string, dir: string, saved: Array<{name, file, path, size, mime, image}>, ids: Array<{id, file, name, size, mime, image}> } | null}
   */
  commit(roomId, ids = []) {
    const list = [...new Set((ids || []).map(String))].map((id) => this.staged.get(id)).filter((r) => r && r.roomId === Number(roomId)).slice(0, AI_FILES_PER_MESSAGE);
    if (!list.length) return null;
    const lost = list.filter((r) => !existsSync(r.path));
    if (lost.length) throw missing(lost); // 하나도 옮기기 전에: 남은 파일은 붙여 둔 그대로
    const batch = crypto.randomUUID();
    const base = this.roomDir(roomId);
    dir700(join(this.root, this.scope.key));
    dir700(join(this.root, this.scope.key, String(this.scope.userId)));
    dir700(base);
    const dir = dir700(join(base, batch));
    const saved = [];
    const kept = []; // 되돌릴 때 쓸 번호와 이름(uncommit)
    for (const [i, rec] of list.entries()) {
      const file = safeFileName(rec.name, i, rec.image ? rec.mime : '');
      const path = join(dir, file);
      if (!isInside(dir, path)) continue;
      renameSync(rec.path, path);
      chmodSync(path, 0o600);
      // 채널에 올라와 있던 파일이면 누가 언제 올린 글의 것인지도 넘겨요(같은 이름의 여러 판을 AI 가 가려 읽게).
      saved.push({ name: rec.name, file, path, size: rec.size, mime: rec.mime, image: rec.image, ...(rec.placeOk !== '' && { placeOk: rec.placeOk }), ...(rec.posted && { posted: rec.posted }) });
      kept.push({ id: rec.id, file, name: rec.name, size: rec.size, mime: rec.mime, image: rec.image, placeOk: rec.placeOk, ...(rec.posted && { posted: rec.posted }) });
      this.discard(rec.id);
    }
    return { batch, dir, saved, ids: kept };
  }

  /**
   * 화면이 가리킨 파일의 실제 경로를 찾습니다. 붙여 둔 파일은 { id }, 보낸 파일은 { batch, file } 로 가리킵니다.
   * 요청 번호와 파일 이름은 형식을 확인하고, 그 방의 폴더 안에 있을 때만 돌려줍니다.
   */
  resolve(roomId, ref = {}) {
    if (ref.id && this.staged.has(String(ref.id))) {
      const rec = this.staged.get(String(ref.id));
      if (rec.roomId !== Number(roomId)) throw localError(t('main.aiFiles.isntFileAttachedHere'));
      if (!existsSync(rec.path)) throw missing([rec]);
      return { path: rec.path, name: rec.name };
    }
    const batch = String(ref.batch || '');
    const file = String(ref.file || '');
    if (!UUID.test(batch) || !file || file !== basename(file) || file.startsWith('.')) throw localError(t('main.app.fileNotFound'));
    const dir = join(this.roomDir(roomId), batch);
    const path = join(dir, file);
    // 요청 폴더·파일이 링크로 바뀌었으면(에이전트가 읽는 폴더) 없는 것으로 봐요. 파이프·하드 링크는 읽는 쪽(remoteFile.mjs openPlain·readPlain, again 포함)이 거절해요
    const plain = (p, dirOk) => { try { const st = lstatSync(p); return dirOk ? st.isDirectory() : st.isFile(); } catch { return false; } };
    if (!isInside(dir, path) || !plain(dir, true) || !plain(path, false)) throw localError(t('main.aiFiles.couldntFindFileRecord'));
    return { path, name: file };
  }

  removeBatch(roomId, batch) {
    if (!this.scope || !UUID.test(String(batch || ''))) return;
    try { rmSync(join(this.roomDir(roomId), String(batch)), { recursive: true, force: true }); } catch {}
  }

  // 그 방의 내 AI 기록을 지울 때 함께 지웁니다.
  /** 이 계정이 이 Mac 에 남긴 내 AI 첨부를 모두 지웁니다. */
  wipeScope() {
    if (!this.scope) return;
    this.discardAll();
    try { rmSync(join(this.root, this.scope.key, String(this.scope.userId)), { recursive: true, force: true }); } catch {}
  }

  clearRoom(roomId) {
    if (!this.scope) return;
    try { rmSync(this.roomDir(roomId), { recursive: true, force: true }); } catch {}
  }
}

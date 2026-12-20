// "내 AI" 창에서 붙인 파일을 이 Mac 의 앱 전용 폴더에만 둡니다. 방 서버로는 보내지 않습니다.
// - 보내기 전: <root>/staging/<임시 번호>/ (앱을 켤 때 남은 것을 모두 지움)
// - 보낸 뒤:   <root>/<서버 키>/<내 계정 번호>/room-<방 번호>/<요청 번호>/NN-이름.확장자
//   요청 하나에 폴더 하나입니다. 내 AI 에게는 그 요청의 폴더 하나만 읽기를 더 허용합니다.
// - 폴더는 0700, 파일은 0600. 내 AI 기록을 지우면 그 방의 파일도 지웁니다.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import crypto from 'node:crypto';
import { safeFileName, isInside } from './attachments.mjs';
import { extOf, sniffImage } from './previewKind.mjs';
import { t } from '../core/i18n/index.mjs';
import { localError } from './localError.mjs';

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

export class AiFiles {
  constructor(root) {
    this.root = root;
    this.scope = null; // { key, userId }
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
   * 붙여넣기·끌어다 놓기로 온 파일을 임시 폴더에 둡니다.
   * phone: 폰이 원격으로 올린 파일(remoteAi room.file·solo.file). 폰 몫은 remoteAi 가 PHONE_FILES_COUNT 로 따로 세어, 이 Mac 화면의 붙여 두기 상한에서는 빼요.
   */
  stage(roomId, { name, bytes, posted, phone }) {
    roomNo(roomId);
    if (!this.scope) throw localError(t('main.aiFiles.useAfterSign'));
    const buf = Buffer.from(bytes);
    const label = basename(String(name || '파일').normalize('NFC').replace(/[\u0000-\u001f]/g, ' ')).slice(0, 200) || '파일'; // hangul-ok: default attachment file name
    if (buf.length > AI_FILE_MAX) throw localError(t('main.aiFiles.eachFile20Mb', { label }));
    if (!phone && [...this.staged.values()].filter((r) => r.roomId === Number(roomId) && !r.phone).length >= AI_STAGED_MAX) throw localError(t('main.aiFiles.tooManyFilesAttached'));
    const id = crypto.randomUUID();
    const imageMime = sniffImage(buf); // 이름·종류 표기를 믿지 않고 내용으로 이미지인지 봅니다.
    const dir = dir700(join(dir700(join(dir700(this.root), 'staging')), id));
    const file = safeFileName(label, 0, imageMime || '');
    const path = join(dir, file);
    if (!isInside(dir, path)) throw localError(t('main.aiFiles.fileNameCantUsed'));
    writeFileSync(path, buf, { mode: 0o600 });
    const rec = { id, roomId: Number(roomId), name: label, file, path, size: buf.length, mime: imageMime || MIME[extOf(label)] || 'application/octet-stream', image: !!imageMime };
    if (posted) rec.posted = posted;
    if (phone) rec.phone = true;
    this.staged.set(id, rec);
    return this.publicRecord(rec);
  }

  /** 파일 고르기 창에서 고른 파일을 임시 폴더에 복사합니다. */
  stagePath(roomId, path) {
    const size = statSync(path).size;
    if (size > AI_FILE_MAX) throw localError(t('main.aiFiles.eachFile20Mb', { label: basename(path) }));
    return this.stage(roomId, { name: basename(path), bytes: readFileSync(path) });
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
   * @returns {{ batch: string, dir: string, saved: Array<{name, file, path, size, mime, image}> } | null}
   */
  commit(roomId, ids = []) {
    const list = [...new Set((ids || []).map(String))].map((id) => this.staged.get(id)).filter((r) => r && r.roomId === Number(roomId)).slice(0, AI_FILES_PER_MESSAGE);
    if (!list.length) return null;
    const batch = crypto.randomUUID();
    const base = this.roomDir(roomId);
    dir700(join(this.root, this.scope.key));
    dir700(join(this.root, this.scope.key, String(this.scope.userId)));
    dir700(base);
    const dir = dir700(join(base, batch));
    const saved = [];
    for (const [i, rec] of list.entries()) {
      const file = safeFileName(rec.name, i, rec.image ? rec.mime : '');
      const path = join(dir, file);
      if (!isInside(dir, path)) continue;
      renameSync(rec.path, path);
      chmodSync(path, 0o600);
      // 채널에 올라와 있던 파일이면 누가 언제 올린 글의 것인지도 넘겨요(같은 이름의 여러 판을 AI 가 가려 읽게).
      saved.push({ name: rec.name, file, path, size: rec.size, mime: rec.mime, image: rec.image, ...(rec.posted && { posted: rec.posted }) });
      this.discard(rec.id);
    }
    return { batch, dir, saved };
  }

  /**
   * 화면이 가리킨 파일의 실제 경로를 찾습니다. 붙여 둔 파일은 { id }, 보낸 파일은 { batch, file } 로 가리킵니다.
   * 요청 번호와 파일 이름은 형식을 확인하고, 그 방의 폴더 안에 있을 때만 돌려줍니다.
   */
  resolve(roomId, ref = {}) {
    if (ref.id && this.staged.has(String(ref.id))) {
      const rec = this.staged.get(String(ref.id));
      if (rec.roomId !== Number(roomId)) throw localError(t('main.aiFiles.isntFileAttachedHere'));
      return { path: rec.path, name: rec.name };
    }
    const batch = String(ref.batch || '');
    const file = String(ref.file || '');
    if (!UUID.test(batch) || !file || file !== basename(file) || file.startsWith('.')) throw localError(t('main.app.fileNotFound'));
    const dir = join(this.roomDir(roomId), batch);
    const path = join(dir, file);
    if (!isInside(dir, path) || !existsSync(path)) throw localError(t('main.aiFiles.couldntFindFileRecord'));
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

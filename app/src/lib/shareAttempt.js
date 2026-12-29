// 첨부의 업로드 번호와 이미 올린 파일 번호는 이 공유 상자에서만 재사용합니다.
// 같은 창을 다시 열거나 앱을 재시작한 뒤에 확인할 수 있도록 서버 요청 번호만 초안 키에 보관합니다.
import { t } from '../../core/i18n/index.mjs';
import { uncertainPost } from '../../electron/postReceipt.mjs';

export const SENT_TRIES = 3; // 서버에 없다는 답을 이만큼 들은 뒤에야 보내지 못했다고 해요(응답이 끊긴 직후에는 서버가 아직 처리하는 중일 수 있어요)
export const SENT_GAP_MS = 3000;
export const SENT_RETRY_MS = 5000; // 서버에 닿지 못하면 이만큼 뒤에 다시 읽어요
/**
 * 보냈는지 모르는 전송이 올라갔는지 읽어 봐요(다시 보내지는 않아요). → 그만두는 함수
 * onEnd({ message } 올라감 · { missing } 없음 · { noReceipts, why } 옛 서버 · { gone, why } 볼 수 없는 글 · { error } 연결 문제가 아닌 오류, 되풀이하지 않음)
 * onWait(error|null): 아직 모름. 닿지 못했으면 그 오류
 */
export function watchSent(lookup, { onEnd, onWait = null, later = setTimeout, cancel = clearTimeout }) {
  let alive = true, timer = null, none = 0;
  const look = async () => {
    let end = null, lost = null;
    try {
      const message = await lookup();
      if (message) end = { message };
      else if (++none >= SENT_TRIES) end = { missing: true };
    } catch (e) {
      if (e?.code === 'not_found') end = { noReceipts: true, why: e };
      else if (e?.code === 'post_unavailable') end = { gone: true, why: e };
      else if (uncertainPost(e)) lost = e;
      else end = { error: e };
    }
    if (!alive) return;
    if (end) { alive = false; onEnd(end); return; }
    onWait?.(lost);
    timer = later(look, lost ? SENT_RETRY_MS : SENT_GAP_MS);
  };
  look();
  return () => { alive = false; cancel(timer); };
}

export function shareAttempt(roomId, key, api = window.room, storage) {
  let saved;
  try {
    storage ??= window.localStorage;
    saved = key && storage.getItem(key);
  } catch {}
  const id = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(saved || '') ? saved : crypto.randomUUID();
  const files = new Map();
  let disposed = false;
  let pending = id === saved;

  function remember(on) {
    pending = on;
    if (!key) return;
    try {
      if (on) storage.setItem(key, id);
      else if (storage.getItem(key) === id) storage.removeItem(key);
    } catch {}
  }

  function remove(path) {
    const f = files.get(path);
    if (!f) return;
    files.delete(path);
    if (f.id) api.api('DELETE', `/api/rooms/${roomId}/files/${f.id}`).catch(() => {});
    else api.cancelFileDraft(roomId, f.uploadId).catch(() => {});
  }

  return {
    id, remember, remove,
    get active() { return !disposed; },
    get pending() { return pending; },
    async upload(path) {
      if (disposed) throw new Error(t('chat.share.closed'));
      let file = files.get(path);
      if (!file) {
        file = { uploadId: crypto.randomUUID() };
        files.set(path, file);
      }
      if (file.id) return file.id;
      const result = await api.folderUpload(roomId, path, file.uploadId);
      if (disposed || files.get(path) !== file) {
        api.api('DELETE', `/api/rooms/${roomId}/files/${result.id}`).catch(() => {});
        throw new Error(t('chat.share.canceled'));
      }
      file.id = result.id;
      return file.id;
    },
    async lookup() {
      return (await api.api('GET', `/api/rooms/${roomId}/messages/sent/${id}`)).messages[0] || null;
    },
    complete(message) {
      const attached = new Set((message?.meta?.files || []).map(f => f.id));
      for (const [path, file] of files) if (file.id && !attached.has(file.id)) remove(path);
      remember(false);
      files.clear();
    },
    dispose() {
      disposed = true;
      // 게시 요청의 응답이 오기 전에는 서버가 참조하고 있을 수 있어 지우지 않습니다.
      for (const [path, file] of files) if (!pending || !file.id) remove(path);
    },
  };
}

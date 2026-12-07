// 첨부의 업로드 번호와 이미 올린 파일 번호는 이 공유 상자에서만 재사용합니다.
// 같은 창을 다시 열거나 앱을 재시작한 뒤에 확인할 수 있도록 서버 요청 번호만 초안 키에 보관합니다.
import { t } from '../../core/i18n/index.mjs';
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

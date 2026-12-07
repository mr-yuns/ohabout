// 첨부가 어디에 있는지에 따라(방 서버 / 이 Mac 의 내 AI 폴더) 올리기·미리보기·내려받기를 맡는 곳.
// 대화창 입력칸과 "내 AI" 입력칸이 같은 첨부 부품을 쓰고, 이것만 바꿔 끼웁니다.

import { FEEDBACK_ACCEPT, FEEDBACK_FILE_MAX, FEEDBACK_FILES_MAX, checkFeedbackFile, feedbackFileKind } from './feedback.js';
import { blockedAttachNotice, THUMB_EDGE, FULL_EDGE } from '../../electron/fileKinds.mjs';
import { t as tNow } from '../../core/i18n/index.mjs';

// 방에 올리는 첨부: 방 서버에 올라가고, 방을 볼 수 있는 사람이 받습니다.
export function roomFiles(roomId) {
  return {
    key: `room:${roomId}`,
    upload: (file) => window.room.uploadFile(roomId, file),
    cancelDraft: uploadId => window.room.cancelFileDraft(roomId, uploadId).catch(() => {}),
    pick: (free) => window.room.pickFiles(roomId, free),
    // 실행 파일(.exe·.sh 등)은 방에 붙이지 않습니다. 올리기 전에 이름으로 막고 알립니다.
    check: (f) => blockedAttachNotice(f.name),
    // 붙여만 두고 보내지 않은 파일을 빼면 방 서버에서도 지웁니다(서버는 올린 사람의, 아직 글에 붙지 않은 파일만 지웁니다).
    discard: (f) => window.room.api('DELETE', `/api/rooms/${roomId}/files/${f.id}`).catch(() => {}),
    thumb: (f) => window.room.fileImage(roomId, f.id),
    // 크게 보기용: 목록의 줄인 그림(1280px) 대신 글자가 읽히는 큰 그림을 받습니다.
    full: (f) => window.room.fileImage(roomId, f.id, true),
    preview: (f) => window.room.filePreview(roomId, f.id, f.name),
    save: (f) => window.room.saveFile(roomId, f.id, f.name),
    get dropHint() { return tNow('misc.file.dropMsg'); },
    get busyText() { return tNow('misc.file.uploading'); },
    get pickTitle() { return tNow('misc.file.pickMsg'); },
  };
}

// 내 AI 대화의 첨부 상한(electron/aiFiles.mjs 의 AI_FILES_PER_MESSAGE 와 같은 값). 채널 글의 첨부(5개, 서버가 정함)와 다릅니다.
export const AI_FILES_MAX = 100;

// 내 AI 에게만 보여 주는 첨부: 이 Mac 의 앱 전용 폴더에만 두고 방 서버로 보내지 않습니다.
// 붙여 둔(아직 안 보낸) 파일은 { id } 로, 보낸 파일은 { batch, file } 로 가리킵니다.
export function aiFiles(roomId) {
  const ref = (f) => (f.batch ? { batch: f.batch, file: f.file } : { id: f.id });
  return {
    key: `ai:${roomId}`,
    upload: (file) => window.room.aiFileAdd(roomId, { name: file.name, bytes: file.bytes }),
    pick: () => window.room.aiFilePick(roomId),
    discard: (f) => window.room.aiFileDiscard(f.id).catch(() => {}),
    thumb: (f) => window.room.aiFilePreview(roomId, ref(f)).then((p) => {
      if (p.kind !== 'image') throw new Error(tNow('misc.file.imageFail'));
      return p.src;
    }),
    preview: (f) => window.room.aiFilePreview(roomId, ref(f)),
    save: (f) => window.room.aiFileSave(roomId, ref(f), f.name),
    get dropHint() { return tNow('misc.file.dropWork'); },
    get busyText() { return tNow('misc.file.attaching'); },
    get pickTitle() { return tNow('misc.file.pickWork'); },
    maxFiles: AI_FILES_MAX,
  };
}

// "조사한 곳"·"참고 자료"의 파일: 이 방에 고른 폴더(이 Mac)에서 같은 경로의 파일을 엽니다. 파일은 { id: 적힌 경로 } 로 가리킵니다.
export function folderFiles(roomId) {
  return {
    key: `folder:${roomId}`,
    preview: (f) => window.room.folderPreview(roomId, f.id),
    save: (f) => window.room.folderSaveAs(roomId, f.id),
    get saveText() { return tNow('misc.file.saveAs'); },
    reveal: (f) => window.room.folderReveal(roomId, f.id),
    openApp: (f) => window.room.folderOpen(roomId, f.id),
    exists: (paths) => window.room.folderExists(roomId, paths),
  };
}

// 홈의 세션에 붙이는 첨부: 채널의 내 AI 첨부와 같되, 범위가 방 번호 대신 홈 세션 이름이고 통로가 다릅니다(soloFile:*).
export function soloFiles(key) {
  const ref = (f) => (f.batch ? { batch: f.batch, file: f.file } : { id: f.id });
  return {
    key: `solo:${key}`,
    upload: (file) => window.room.soloFileAdd(key, { name: file.name, bytes: file.bytes }),
    pick: () => window.room.soloFilePick(key),
    discard: (f) => window.room.soloFileDiscard(f.id).catch(() => {}),
    thumb: (f) => window.room.soloFilePreview(key, ref(f)).then((p) => {
      if (p.kind !== 'image') throw new Error(tNow('misc.file.imageFail'));
      return p.src;
    }),
    preview: (f) => window.room.soloFilePreview(key, ref(f)),
    save: (f) => window.room.soloFileSave(key, ref(f), f.name),
    get dropHint() { return tNow('misc.file.dropAgent'); },
    get busyText() { return tNow('misc.file.attaching'); },
    get pickTitle() { return tNow('misc.file.pickAgent'); },
    maxFiles: AI_FILES_MAX,
  };
}

// 홈 세션에서 내 AI 가 고치거나 만든 파일: 그 세션의 폴더(이 Mac)에서 엽니다.
export function soloFolderFiles(key) {
  return {
    key: `solo-folder:${key}`,
    preview: (f) => window.room.soloFolderPreview(key, f.id),
    save: (f) => window.room.soloFolderSaveAs(key, f.id),
    get saveText() { return tNow('misc.file.saveAs'); },
    reveal: (f) => window.room.soloFolderReveal(key, f.id),
    openApp: (f) => window.room.soloFolderOpen(key, f.id),
    exists: (paths) => window.room.soloFolderExists(key, paths),
    claudeDocumentPreview: (f) => window.room.soloClaudeDocumentPreview(key, f.documentRef),
  };
}

// 에이전트 대화의 도구 결과 이미지(electron/ai/aiStore.mjs 에 보관한 것): 참조(내용 해시 이름)로 메인에서 받습니다. 받은 것은 아래 그림 캐시에 둡니다.
export const aiImageSource = {
  key: 'ai-image',
  thumb: (f) => window.room.aiImage(f.id),
  save: (f) => window.room.aiImageSave(f.id, f.name),
  get saveText() { return tNow('misc.file.saveAs'); },
};

// 이미지는 세션이 보관한 사본입니다. 문서는 사용자가 파일명을 눌렀을 때 읽습니다.
export function sessionHistoryFiles(folder) {
  return {
    inline: true,
    canOpen: f => !!f.src || !!(folder && (f.projectPath || (f.documentRef && folder.claudeDocumentPreview))),
    preview: f => f.documentRef && folder?.claudeDocumentPreview ? folder.claudeDocumentPreview(f) : folder.preview({ id: f.projectPath }),
  };
}

// 내 AI 기록 한 줄(내가 보낸 말)에 붙은 파일을 화면에서 쓰는 모양으로 바꿉니다.
export function logFiles(entry) {
  return (entry?.files || []).map((f) => ({ ...f, batch: entry.batch, id: `${entry.batch}/${f.file}` }));
}

// 받아 온 이미지는 다시 받지 않게 기억해 둡니다(파일 → data URL). 개수와 전체 크기에 상한을 두고, 넘으면 오래된 것부터 버립니다.
// (큰 그림을 많이 올려 화면 메모리를 다 쓰게 만들 수 없게. 목록용 그림은 메인 프로세스가 줄여서 줍니다.)
export const THUMB_CACHE_MAX_ITEMS = 80;
export const THUMB_CACHE_MAX_CHARS = 64 * 1024 * 1024;
const thumbCache = new Map(); // key -> { promise, size }
let thumbChars = 0;
function trimThumbs(keep) {
  for (const [key, item] of thumbCache) {
    if (thumbCache.size <= THUMB_CACHE_MAX_ITEMS && thumbChars <= THUMB_CACHE_MAX_CHARS) break;
    if (key === keep) continue;
    thumbChars -= item.size;
    thumbCache.delete(key);
  }
}
/** 받아 둔 그림을 모두 버립니다(로그아웃·서버 바꿈·자료 지우기: 풀어 둔 그림이 다른 계정·서버 화면에 남지 않게). */
export function clearThumbs() {
  thumbCache.clear();
  thumbChars = 0;
}

/** 이미 받아 둔 그림이면 바로(같은 프레임에) 돌려줍니다. 다시 연 방의 그림이 빈 칸으로 한 번 그려졌다가 커지지 않게. */
export function thumbReady(source, f) {
  if (source.inline) return f.src || null;
  return thumbCache.get(`${source.key}:${f.id}`)?.src || null;
}

export function thumbOf(source, f) {
  if (source.inline) return Promise.resolve(f.src || null);
  const key = `${source.key}:${f.id}`;
  if (!thumbCache.has(key)) {
    const item = { size: 0 };
    item.promise = source.thumb(f).then((src) => {
      if (thumbCache.get(key) === item) {
        item.src = src;
        item.size = String(src || '').length;
        thumbChars += item.size;
        trimThumbs(key);
      }
      return src;
    }).catch((e) => { if (thumbCache.get(key) === item) thumbCache.delete(key); throw e; });
    thumbCache.set(key, item);
    trimThumbs(key);
  }
  return thumbCache.get(key).promise;
}
export const thumbCacheStats = () => ({ items: thumbCache.size, chars: thumbChars });

// 보내기 전 첨부: 파일은 이 화면이 File 로만 들고 있다가 보낼 때 하나씩 메인 프로세스로 넘깁니다(큰 동영상을 미리 읽어 두지 않음).
// 이미지는 작은 그림으로 줄여 칩과 미리보기에 씁니다(화면은 blob 주소를 그림으로 쓰지 못해 data 주소로 만듭니다).
async function feedbackPreview(file, edge) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  return canvas.toDataURL(file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png', 0.85);
}

export function feedbackFiles(saveOriginal) {
  const held = new Map(); // 칩 번호 → File
  let seq = 0;
  async function payload(attachment) {
    const original = held.get(attachment.id);
    if (!original) throw new Error(tNow('misc.file.reattach'));
    return { name: attachment.name, bytes: await original.arrayBuffer() };
  }
  return {
    key: `feedback:${Math.random().toString(36).slice(2)}`,
    maxBytes: FEEDBACK_FILE_MAX,
    maxFiles: FEEDBACK_FILES_MAX,
    accept: FEEDBACK_ACCEPT,
    pickLocal: true,
    keepFile: true,
    check: (f) => checkFeedbackFile({ name: f.name, size: f.size }),
    payload,
    upload: async ({ name, file }) => {
      const id = `f${++seq}`;
      held.set(id, file);
      return { id, name, size: file.size, image: feedbackFileKind(name) === 'image' };
    },
    discard: (f) => { held.delete(f.id); },
    thumb: (f) => feedbackPreview(held.get(f.id), THUMB_EDGE),
    full: (f) => feedbackPreview(held.get(f.id), FULL_EDGE),
    preview: async () => ({ kind: 'none', note: tNow('misc.file.noVideo') }),
    save: async (f) => saveOriginal(await payload(f)),
    get saveText() { return tNow('misc.file.saveAs'); },
    get dropHint() { return tNow('misc.file.dropFeedback'); },
    get busyText() { return tNow('misc.file.attaching'); },
    get pickTitle() { return tNow('misc.file.pickFeedback'); },
  };
}

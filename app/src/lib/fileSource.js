// 첨부가 어디에 있는지에 따라(방 서버 / 이 Mac 의 내 AI 폴더) 올리기·미리보기·내려받기를 맡는 곳.
// 대화창 입력칸과 "내 AI" 입력칸이 같은 첨부 부품을 쓰고, 이것만 바꿔 끼웁니다.

import { FEEDBACK_ACCEPT, FEEDBACK_FILE_MAX, FEEDBACK_FILES_MAX, checkFeedbackFile, feedbackFileKind } from './feedback.js';
import { blockedAttachNotice, THUMB_EDGE, FULL_EDGE } from '../../electron/fileKinds.mjs';
import { t as tNow } from '../../core/i18n/index.mjs';
import { askTogether } from '../../core/placeAsk.mjs';
import { canFit, fitFile, fitLook, mayFit, stopFit } from './videoFit.js';
import { shrinkImage } from './imageShrink.js';
import { clearTiny } from './tinyPic.js';
import { workLine } from './workLine.js';
import { NEW } from './outbox.js';

const heicTurn = workLine({ start: (run) => run(), stop() {}, ms: 600e3 }); // 받는 시간이 들어 넉넉히. 바꾸는 시간은 메인이 한 장에 20초로 묶어요(electron/preview.mjs)

// 찍은 위치가 남은 파일들을 그대로 붙일지 한 번에 물어요(지문들 → 그대로 붙이겠다고 한 지문들)
const askPlaces = (ids) => window.room.askPlaces(ids, true);

// 방에 올리는 첨부: 방 서버에 올라가고, 방을 볼 수 있는 사람이 받습니다.
export function roomFiles(roomId) {
  return {
    key: `room:${roomId}`,
    shots: true, // 사진·동영상 여러 장을 묶고, 동영상은 첫 장면으로(components/Attach.jsx MessageFiles)
    look: (f) => (f.id.startsWith?.(NEW) ? fitLook(f.id.slice(NEW.length)) : window.room.fileLook(roomId, f.id)), // 동영상의 첫 장면(글에 담겨 온 것) { p, s } | null
    video: (f) => window.room.fileVideo(roomId, f.id), // 보기 창에서 틀 동영상 { bytes, mime }
    upload: (file) => window.room.uploadFile(roomId, file),
    // keep: 올리기 전에 이 Mac 에 남김(남기지 못하는 Mac 이면 false), again: 남겨 둔 것을 올림
    keep: (file) => window.room.keepFile(roomId, file),
    again: (uploadId) => window.room.uploadKeptFile(roomId, uploadId),
    // 큰 사진·동영상·파일: 줄일 수도 있는지(20MB 가 넘으면 줄여 보낼 수 있는지), 줄이기(번호는 uploadId)
    mayFit,
    canFit,
    fit: fitFile,
    moved: (uploadId, id) => moveLook(roomFiles(roomId), NEW + uploadId, id), // 다 올림: 그려 둔 그림을 새 번호로
    askPlaces,
    cancelDraft: uploadId => { stopFit([uploadId]); return window.room.cancelFileDraft(roomId, uploadId).catch(() => {}); },
    // 실행 파일(.exe·.sh 등)은 방에 붙이지 않습니다. 올리기 전에 이름으로 막고 알립니다.
    check: (f) => blockedAttachNotice(f.name),
    // 붙여만 두고 보내지 않은 파일을 빼면 방 서버에서도 지웁니다(서버는 올린 사람의, 아직 글에 붙지 않은 파일만 지웁니다).
    discard: (f) => { if (f.keep) window.room.dropKeptFiles([f.keep]).catch(() => {}); return window.room.api('DELETE', `/api/rooms/${roomId}/files/${f.id}`).catch(() => {}); },
    thumb: (f) => (f.id.startsWith?.(NEW) ? fitLook(f.id.slice(NEW.length)).then((x) => { if (!x) throw new Error(tNow('misc.file.imageFail')); return `data:image/jpeg;base64,${x.p}`; }) : window.room.fileImage(roomId, f.id)),
    // 크게 보기용: 목록의 줄인 그림(1280px) 대신 글자가 읽히는 큰 그림을 받습니다.
    // 아이폰 사진(HEIC)은 메인이 바꿔 주는 동안 오래 걸려, 줄이는 그림처럼 지금 보는 장부터 하나씩 맡겨요
    full: (f, rank) => (/^image\/hei[cf]$/.test(f.mime || '') ? heicTurn(() => window.room.fileImage(roomId, f.id, true), rank) : window.room.fileImage(roomId, f.id, true).then((got) => (got?.bytes ? shrinkImage(got, rank) : got))),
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
    shots: true, // 채널 글처럼 사진·동영상을 묶고, 동영상은 첫 장면으로
    look: (f) => window.room.aiFileLook(roomId, ref(f)),
    video: (f) => window.room.aiFileVideo(roomId, ref(f)),
    upload: (file) => window.room.aiFileAdd(roomId, { name: file.name, bytes: file.bytes }),
    askPlaces,
    resend: (e) => attachAgain(e.files, async (f) => (e.batch ? (await window.room.aiFileAgain(roomId, e.batch, [f]))[0] : null), (f) => window.room.aiFileDiscard(f.id)), // 보냈던 말(기록 줄)의 파일을 새로 붙임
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
    exists: (paths, pics) => window.room.folderExists(roomId, paths, pics), // pics: 그림으로 그릴 경로(true 대신 { w, h })
  };
}

// 보냈던 말의 파일을 하나씩 새로 붙여요(one, 없어진 것은 빈 값). 찍은 위치가 남은 것은 한 번에 묻고, 차례는 그 말의 것 그대로예요. 하나라도 붙이지 못하면 모두 거둬요.
async function attachAgain(files, one, discard) {
  const done = new Map();
  try {
    await askTogether(files, async (f) => { const rec = await one(f); if (rec) done.set(f, rec); }, askPlaces);
  } catch (e) {
    for (const f of done.values()) discard(f).catch(() => {});
    throw e;
  }
  return files.filter((f) => done.has(f)).map((f) => done.get(f));
}

// 다른 곳(터미널·Claude·Codex 앱)에서 나눈 말의 파일: 그림은 화면이 받아 둔 것, 문서와 프로젝트 파일은 메인이 다시 읽어요.
const historyFile = (key) => async (f) => {
  if (f.src) return window.room.soloFileAdd(key, { name: f.name, bytes: Uint8Array.from(atob(f.src.slice(f.src.indexOf(',') + 1)), (c) => c.charCodeAt(0)) });
  if (f.documentRef || f.projectPath) return window.room.soloFileHistory(key, { name: f.name, documentRef: f.documentRef, projectPath: f.projectPath });
  return null;
};
// 터미널 글에서 누른 파일: 그 터미널을 연 폴더(이 Mac) 안의 파일만 메인이 엽니다.
export function terminalFiles(id) {
  return {
    key: `folder:terminal:${id}`,
    preview: (f) => window.room.terminalFilePreview(id, f.id),
    reveal: (f) => window.room.terminalFileReveal(id, f.id),
    openApp: (f) => window.room.terminalFileOpen(id, f.id),
  };
}

// 홈의 세션에 붙이는 첨부: 채널의 내 AI 첨부와 같되, 범위가 방 번호 대신 홈 세션 이름이고 통로가 다릅니다(soloFile:*).
export function soloFiles(key) {
  const ref = (f) => (f.batch ? { batch: f.batch, file: f.file } : { id: f.id });
  return {
    key: `solo:${key}`,
    shots: true, // 채널 글처럼 사진·동영상을 묶고, 동영상은 첫 장면으로
    look: (f) => window.room.soloFileLook(key, ref(f)),
    video: (f) => window.room.soloFileVideo(key, ref(f)),
    upload: (file) => window.room.soloFileAdd(key, { name: file.name, bytes: file.bytes }),
    askPlaces,
    resend: (e) => attachAgain(e.files, e.batch ? async (f) => (await window.room.soloFileAgain(key, e.batch, [f]))[0] : historyFile(key), (f) => window.room.soloFileDiscard(f.id)),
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
    exists: (paths, pics) => window.room.soloFolderExists(key, paths, pics),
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

/** 서버가 아니라 이 Mac 에서 읽는 파일인지(실패 자리가 연결과 상관없이 [다시 시도]를 둠, ui.jsx LoadFail local) */
export const onThisMac = (source) => !!source?.inline || /^(solo|folder|ai-image)/.test(source?.key || '');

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
  imageSizes.clear();
  forgetFulls();
  thumbCache.clear();
  clearTiny();
  thumbChars = 0;
}

/** 이미 받아 둔 그림이면 바로(같은 프레임에) 돌려줍니다. 다시 연 방의 그림이 빈 칸으로 한 번 그려졌다가 커지지 않게. */
export function thumbReady(source, f) {
  if (source.inline) return f.src || null;
  return thumbCache.get(`${source.key}:${f.id}`)?.src || null;
}

// 받아 온 것을 함께 기억하는 곳(그림의 data 주소 또는 동영상의 첫 장면 { src, seconds })
function remember(key, load) {
  if (!thumbCache.has(key)) {
    const item = { size: 0 };
    item.promise = load().then((src) => {
      if (thumbCache.get(key) === item) {
        item.src = src;
        item.size = String(src?.src || src || '').length;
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
export function thumbOf(source, f) {
  if (source.inline) return Promise.resolve(f.src || null);
  return remember(`${source.key}:${f.id}`, () => source.thumb(f));
}

/** 동영상의 첫 장면 → { src, seconds } | null(담겨 오지 않은 옛 글, 읽지 못한 형식) */
export const lookOf = (source, f) => (source.look ? remember(`look:${source.key}:${f.id}`, () => source.look(f).then((x) => (x?.p ? { src: `data:image/jpeg;base64,${x.p}`, seconds: x.s || 0 } : null))) : Promise.resolve(null));
export const lookReady = (source, f) => thumbCache.get(`look:${source.key}:${f.id}`)?.src || null;
/** 올린 뒤 번호가 바뀐 동영상(from → to): 그려 둔 첫 장면을 새 번호로도 바로 보여요 */
export function moveLook(source, from, to) {
  const at = thumbCache.get(`look:${source.key}:${from}`);
  if (at?.src && !thumbCache.has(`look:${source.key}:${to}`)) thumbCache.set(`look:${source.key}:${to}`, { ...at, size: 0 });
}
// 크게 보는 창에서 앞뒤로 넘기는 동안의 큰 그림 몇 장: 돌아온 장을 다시 받고 줄이지 않아요. 창을 닫으면 버려요(forgetFulls).
const FULLS = { items: 7, chars: 96 * 1024 * 1024 };
const fulls = new Map(); // key → { promise, src, holds: 보고 있는 칸들 }. 오래 보지 않은 것이 앞
/** 아직 줄이지 못한 큰 그림의 차례(workLine.js): 지금 보는 장 · 옆 장 · 지나가서 보는 칸이 없음 */
const fullRank = ({ holds }) => (!holds.size ? -1 : [...holds].some((x) => x.here) ? 0 : 1);
/** 이미 받아 둔 큰 그림 */
export const fullReady = (source, f) => fulls.get(`${source.key}:${f.id}`)?.src || null;
/** hold: 보고 있는 칸 { here: 지금 보는 장인지 }. 칸이 사라지면 leaveFull 로 알려요. 없으면(복사) 끝까지 받아요 */
export function fullOf(source, f, hold = { here: true }) {
  const key = `${source.key}:${f.id}`;
  const item = fulls.get(key) || { holds: new Set() };
  item.holds.add(hold);
  fulls.delete(key);
  fulls.set(key, item);
  item.promise ||= source.full(f, () => fullRank(item)).then((src) => {
    item.src = src;
    let chars = [...fulls.values()].reduce((n, x) => n + (x.src?.length || 0), 0);
    for (const [k, x] of fulls) {
      if (fulls.size <= FULLS.items && chars <= FULLS.chars) break;
      if (x === item || !x.src) continue;
      chars -= x.src.length;
      fulls.delete(k);
    }
    return src;
  }, (e) => { if (fulls.get(key) === item) fulls.delete(key); throw e; });
  return item.promise;
}
export const leaveFull = (source, f, hold) => { fulls.get(`${source.key}:${f.id}`)?.holds.delete(hold); };
export const forgetFulls = () => fulls.clear();
export const thumbCacheStats = () => ({ items: thumbCache.size, chars: thumbChars });

// 대화의 그림 칸: 받기 전에도 받은 뒤와 같은 크기로 잡아요(그림이 커지며 대화를 밀지 않게, 2026-12-22 QA MO-08).
// 가로·세로는 글에 실려 와요(w·h). 옛 글에는 없어서, 한 번 받은 그림의 크기를 적어 두고 다음부터 써요.
const IMAGE_MAX = { w: 358, h: 280 }; // styles.css .att-image 의 가장 큰 칸(360 에서 테두리를 뺀 것)
const IMAGE_SIZES_MAX = 2000;
const imageSizes = new Map(); // `${source.key}:${f.id}` → { w, h }
/** 그림 칸 크기 → { width, aspectRatio } | null(아직 모름: 보통 칸) */
export function imageBox(source, f) {
  const { w, h } = f.w > 0 && f.h > 0 ? f : imageSizes.get(`${source.key}:${f.id}`) || {};
  if (!(w > 0 && h > 0)) return null;
  return { width: Math.round(Math.min(IMAGE_MAX.w, w, (IMAGE_MAX.h * w) / h) * 100) / 100, aspectRatio: `${w} / ${h}` };
}
/** 적어 둔 그림의 크기 { w, h } | null(아직 모름) */
export const imageSizeOf = (source, f) => imageSizes.get(`${source.key}:${f.id}`) || null;
/** 받은 그림의 크기를 적어 둡니다(채널·다이렉트 메시지의 글과 에이전트 답에 든 이 Mac 의 그림(…:img), 글에 실린 값이 있으면 쓰지 않음). */
export function noteImageSize(source, f, w, h) {
  if (f.w > 0 || !/^room:|:img$/.test(source.key) || !(w > 0 && h > 0)) return;
  imageSizes.set(`${source.key}:${f.id}`, { w, h });
  if (imageSizes.size > IMAGE_SIZES_MAX) imageSizes.delete(imageSizes.keys().next().value);
}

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

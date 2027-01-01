// 폰에 보일 "내가 에이전트에 보낸 사진"(원격 내 AI 의 'ai.sent', docs/remote-ai.md). 줄이기는 도구 결과 이미지와 같은 길(remoteImage.mjs)을 써요.
// 폰은 어느 범위(홈 대화·채널)의 어느 말의 몇 번째 파일인지만 말해요. 경로나 파일 이름은 받지 않고, 그 범위의 그 말에 실제로 붙은 그림일 때만 읽어요.
//  · 이번 실행에서 보낸 말: 기록 줄의 { batch, file }(aiFiles.mjs 의 첨부 폴더)
//  · 앱을 다시 켠 뒤의 ACP 지난 말: 기록 옆에 둔 사본(agentChats.mjs). 폰에 그 쪽을 보낼 때 { batch, file } 을 기억해 둬요
//  · 앱을 다시 켠 뒤의 지난 말: Claude·Codex 기록에서 읽은 그림(src). 폰에 그 쪽을 보낼 때 기억해 두고, 넘치면 오래된 것부터 잊어요(폰은 이름만 보임)
import { remoteImages } from './remoteImage.mjs';
import { videoFile } from './fileKinds.mjs';
import { REMOTE_FILE_PART } from '../core/remote.mjs';
import { t } from '../core/i18n/index.mjs';

export const SENT_EDGE_MAX = 12000;           // 내가 고른 사진이라 도구 결과(8000)보다 크게 받아요(아이폰 48MP 는 긴 변 8064)
export const SENT_KEEP_CHARS = 24 * 1024 * 1024; // 기억해 두는 지난 말의 그림(data 주소 글자 수)
const SAVED_MAX = 500;                        // 기억해 두는 지난 말의 사본 자리 수
const VIDEO_MIME = { mov: 'video/quicktime', webm: 'video/webm' };
const SRC = /^data:(image\/(?:png|jpeg|gif|webp));base64,/;
const isPic = (e, f) => !!f?.image && (!!(e?.batch && f.file) || SRC.test(String(f.src || '')));
/** 폰이 'ai.sent' 로 청할 수 있는 파일인지(remoteAi.mjs slimEntry 가 pic 으로 알림) */
export const sentPicture = isPic;
/** 폰이 'ai.sentLook'(첫 장면)·'ai.sentVideo'(트는 내용) 로 청할 수 있는 동영상인지(remoteAi.mjs slimEntry 가 film 으로 알림). 첨부 폴더에 있는 것만 */
export const sentFilm = (e, f) => !f?.image && !!(e?.batch && f?.file) && videoFile({ name: f.file, mime: f.mime });
export const SENT_VIDEO_PARTS_MAX = 200; // 20MB ÷ 128KB = 160조각
const LOOKS_MAX = 64;

/**
 * @param {(scope: string|number) => object[]} o.log 그 범위의 이번 실행 기록
 * @param {(scope: string|number, ref: { batch: string, file: string }) => Buffer} o.read 첨부 파일 읽기(모양·폴더 확인은 aiFiles.resolve)
 * @param o.sizeOf @param o.decode @param o.check remoteImages 와 같음
 * @param {(file: { name: string, bytes: Uint8Array }) => Promise<{ p: string, s?: number } | null>} [o.look] 동영상의 첫 장면과 길이(Mac electron/videoLook.mjs)
 */
export function sentImages({ log, read, sizeOf, decode, check = () => {}, look = async () => null }) {
  const kept = new Map(); // 범위·말·차례 → src
  const saved = new Map(); // 범위·말·차례 → { batch, file, mime }
  let chars = 0;
  const refOf = (scope, entryId, i) => JSON.stringify([scope, entryId, i]);
  const bytesOf = (ref) => {
    const [scope, entryId, i] = JSON.parse(ref);
    const entry = (log(scope) || []).find((e) => e?.id === entryId && e.type === 'me');
    const file = entry?.files?.[i];
    if (entry?.batch && file?.image && file.file) return { bytes: read(scope, { batch: entry.batch, file: file.file }), mime: file.mime || '' };
    const copy = saved.get(ref);
    if (copy) return { bytes: read(scope, { batch: copy.batch, file: copy.file }), mime: copy.mime };
    const src = kept.get(ref) || '';
    const mime = SRC.exec(src)?.[1];
    if (!mime) throw new Error(t('main.app.fileNotFound'));
    return { bytes: Buffer.from(src.slice(src.indexOf(',') + 1), 'base64'), mime };
  };
  const maker = remoteImages({ read: bytesOf, sizeOf, decode, check, edgeMax: SENT_EDGE_MAX });
  // 동영상: 그 말의 그 파일이 첨부 폴더에 있는 동영상일 때만 읽어요(이번 실행의 말 또는 기억해 둔 ACP 사본)
  const looks = new Map(); // 범위·말·차례 → 약속({ p, s } | null)
  let lastFilm = null; // 차례로 받는 조각: 마지막에 읽은 동영상 { ref, bytes, mime }
  const filmOf = (ref) => {
    const [scope, entryId, i] = JSON.parse(ref);
    const entry = (log(scope) || []).find((e) => e?.id === entryId && e.type === 'me');
    const file = entry?.files?.[i];
    const at = entry && sentFilm(entry, file) ? { batch: entry.batch, file: file.file, name: file.name || file.file, mime: file.mime || '' } : films.get(ref);
    if (!at) throw new Error(t('main.app.fileNotFound'));
    return { bytes: read(scope, { batch: at.batch, file: at.file }), name: at.name, mime: at.mime };
  };
  const films = new Map(); // 범위·말·차례 → 기억해 둔 ACP 사본의 { batch, file, name, mime }
  return {
    /** 폰에 보낸 지난 기록 한 쪽의 그림을 기억 */
    remember(scope, entries) {
      for (const e of entries || []) {
        if (e?.type !== 'me') continue;
        (e.files || []).forEach((f, i) => {
          if (e.batch && isPic(e, f)) saved.set(refOf(scope, e.id, i), { batch: e.batch, file: f.file, mime: f.mime || '' });
          if (sentFilm(e, f)) films.set(refOf(scope, e.id, i), { batch: e.batch, file: f.file, name: f.name || f.file, mime: f.mime || '' });
          if (e.batch || !isPic(e, f) || f.src.length > SENT_KEEP_CHARS) return;
          const ref = refOf(scope, e.id, i);
          chars += f.src.length - (kept.get(ref)?.length || 0);
          kept.delete(ref);
          kept.set(ref, f.src);
        });
      }
      for (const ref of saved.keys()) { if (saved.size <= SAVED_MAX) break; saved.delete(ref); }
      for (const ref of films.keys()) { if (films.size <= SAVED_MAX) break; films.delete(ref); }
      for (const [ref, src] of kept) { if (chars <= SENT_KEEP_CHARS) break; kept.delete(ref); chars -= src.length; }
    },
    thumb: (scope, entryId, i) => maker.thumb(refOf(scope, entryId, i)),
    full: (scope, entryId, i) => maker.full(refOf(scope, entryId, i)),
    /** 동영상의 첫 장면과 길이 { p, s } | null(읽지 못한 형식) */
    look(scope, entryId, i) {
      check();
      const ref = refOf(scope, entryId, i);
      if (!looks.has(ref)) {
        const wait = Promise.resolve().then(() => filmOf(ref)).then((f) => look({ name: f.name, bytes: f.bytes }));
        looks.set(ref, wait.catch((e) => { looks.delete(ref); throw e; }));
        for (const k of looks.keys()) { if (looks.size <= LOOKS_MAX) break; looks.delete(k); }
      }
      return looks.get(ref);
    },
    /** 트는 내용의 part 번째 조각 { data: base64, part, parts, size, mime }. 없는 조각이면 null */
    video(scope, entryId, i, part) {
      check();
      const ref = refOf(scope, entryId, i);
      if (part === 0 || lastFilm?.ref !== ref) lastFilm = { ref, ...filmOf(ref) };
      const { bytes, mime, name } = lastFilm;
      const parts = Math.max(1, Math.ceil(bytes.length / REMOTE_FILE_PART));
      if (!Number.isSafeInteger(part) || part < 0 || part >= parts || parts > SENT_VIDEO_PARTS_MAX) return null;
      const data = Buffer.from(bytes.subarray(part * REMOTE_FILE_PART, (part + 1) * REMOTE_FILE_PART)).toString('base64');
      if (part === parts - 1) lastFilm = null;
      return { data, part, parts, size: bytes.length, ...(part === 0 ? { mime: /^video\//.test(mime) ? mime : VIDEO_MIME[String(name).split('.').pop().toLowerCase()] || 'video/mp4' } : {}) };
    },
    clear() { kept.clear(); saved.clear(); films.clear(); looks.clear(); lastFilm = null; chars = 0; maker.clear(); },
    size: () => ({ kept: kept.size, chars }),
  };
}

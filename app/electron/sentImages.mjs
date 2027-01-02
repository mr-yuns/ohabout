// 폰에 보일 "내가 에이전트에 보낸 사진"(원격 내 AI 의 'ai.sent', docs/remote-ai.md). 줄이기는 도구 결과 이미지와 같은 길(remoteImage.mjs)을 써요.
// 폰은 어느 범위(홈 대화·채널)의 어느 말의 몇 번째 파일인지만 말해요. 경로나 파일 이름은 받지 않고, 그 범위의 그 말에 실제로 붙은 그림일 때만 읽어요.
//  · 이번 실행에서 보낸 말: 기록 줄의 { batch, file }(aiFiles.mjs 의 첨부 폴더)
//  · 앱을 다시 켠 뒤의 ACP 지난 말: 기록 옆에 둔 사본(agentChats.mjs). 폰에 그 쪽을 보낼 때 { batch, file } 을 기억해 둬요
//  · 앱을 다시 켠 뒤의 지난 말: Claude·Codex 기록에서 읽은 그림(src). 폰에 그 쪽을 보낼 때 기억해 두고, 넘치면 오래된 것부터 잊어요(폰은 이름만 보임)
import { remoteImages } from './remoteImage.mjs';
import { videoFile } from './fileKinds.mjs';
import { REMOTE_FILE_PART } from '../core/remote.mjs';
import { fileMime as mimeOf } from './remoteFile.mjs';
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
/** 폰이 'ai.sentFile' 로 청할 수 있는 그 밖의 파일(PDF·코드·문서)인지(remoteAi.mjs slimEntry 가 doc 으로 알림). 첨부 폴더에 있는 것만 */
export const sentDoc = (e, f) => !!(e?.batch && f?.file) && !isPic(e, f) && !sentFilm(e, f);
const LOOKS_MAX = 64;
const MIME_OK = /^[\w.+-]+\/[\w.+-]+$/;
/** 폰이 보일 종류: 적어 둔 것이 있으면 그것(그림·PDF·글 등), 없으면 이름과 첫 조각으로 */
const fileMime = (name, head, given) => (MIME_OK.test(String(given || '')) && given !== 'application/octet-stream' ? given : mimeOf(name, head));

/**
 * @param {(scope: string|number) => object[]} o.log 그 범위의 이번 실행 기록
 * @param {(scope: string|number, ref: { batch: string, file: string }) => Buffer} o.read 첨부 파일 읽기(모양·폴더 확인은 aiFiles.resolve)
 * @param o.sizeOf @param o.decode @param o.check remoteImages 와 같음
 * @param {(scope: string|number, ref: { batch: string, file: string }) => Promise<{ p: string, s?: number } | null>} [o.look] 동영상의 첫 장면과 길이(그 파일의 자리로, Mac electron/videoLook.mjs)
 * @param {(scope: string|number, ref: { batch: string, file: string }, at: number, length: number) => { bytes: Uint8Array, size: number }} [o.readPart] 동영상의 at 부터 length 바이트와 전체 크기(없으면 read 로 통째)
 */
export function sentImages({ log, read, sizeOf, decode, check = () => {}, look = async () => null, readPart = null }) {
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
  const looks = new Map(); // 범위·말·차례 → 약속({ p, s })
  let lookLine = Promise.resolve(); // 첫 장면은 한 번에 하나씩(여러 동영상이 한꺼번에 와도 메인 프로세스가 막히지 않게)
  /** 그 말의 그 동영상 → { scope, ref: { batch, file }, name, mime } */
  const filmOf = (key) => {
    const [scope, entryId, i] = JSON.parse(key);
    const entry = (log(scope) || []).find((e) => e?.id === entryId && e.type === 'me');
    const file = entry?.files?.[i];
    const at = entry && sentFilm(entry, file) ? { batch: entry.batch, file: file.file, name: file.name || file.file, mime: file.mime || '' } : films.get(key);
    if (!at) throw new Error(t('main.app.fileNotFound'));
    return { scope, ref: { batch: at.batch, file: at.file }, name: at.name, mime: at.mime };
  };
  const partOf = readPart || ((scope, ref, at, length) => { const b = read(scope, ref); return { bytes: b.subarray(at, at + length), size: b.length }; });
  const films = new Map(); // 범위·말·차례 → 기억해 둔 ACP 사본의 { batch, file, name, mime }
  const docs = new Map(); // 범위·말·차례 → 기억해 둔 ACP 사본의 그 밖의 파일 { batch, file, name, mime }
  /** 그 말의 그 파일(사진·동영상이 아닌 것) → { scope, ref, name, mime }. 그 말에 실제로 붙은 첨부 폴더의 파일만 */
  const docOf = (key) => {
    const [scope, entryId, i] = JSON.parse(key);
    const entry = (log(scope) || []).find((e) => e?.id === entryId && (e.type === 'me' || e.type === 'aitask'));
    // 옛 맡긴 일(aitask)의 내 파일: 차례(rounds)마다 붙인 첨부를 Mac 맡긴 일 카드(taskFiles)와 같은 차례로 세어요(사진도 파일로 열어요)
    const task = entry?.type === 'aitask' ? (Array.isArray(entry.rounds) ? entry.rounds : []).flatMap((r) => (r?.batch ? (r.files || []).map((f) => ({ batch: r.batch, file: f?.file, name: f?.name || f?.file, mime: f?.mime || '' })) : []))[i] : null;
    const file = entry?.type === 'me' ? entry.files?.[i] : null;
    const at = task?.file ? task : entry && file && sentDoc(entry, file) ? { batch: entry.batch, file: file.file, name: file.name || file.file, mime: file.mime || '' } : docs.get(key);
    if (!at) throw new Error(t('main.app.fileNotFound'));
    return { scope, ref: { batch: at.batch, file: at.file }, name: at.name, mime: at.mime };
  };
  return {
    /** 폰에 보낸 지난 기록 한 쪽의 그림을 기억 */
    remember(scope, entries) {
      for (const e of entries || []) {
        if (e?.type !== 'me') continue;
        (e.files || []).forEach((f, i) => {
          if (e.batch && isPic(e, f)) saved.set(refOf(scope, e.id, i), { batch: e.batch, file: f.file, mime: f.mime || '' });
          if (sentFilm(e, f)) films.set(refOf(scope, e.id, i), { batch: e.batch, file: f.file, name: f.name || f.file, mime: f.mime || '' });
          if (sentDoc(e, f)) docs.set(refOf(scope, e.id, i), { batch: e.batch, file: f.file, name: f.name || f.file, mime: f.mime || '' });
          if (e.batch || !isPic(e, f) || f.src.length > SENT_KEEP_CHARS) return;
          const ref = refOf(scope, e.id, i);
          chars += f.src.length - (kept.get(ref)?.length || 0);
          kept.delete(ref);
          kept.set(ref, f.src);
        });
      }
      for (const ref of saved.keys()) { if (saved.size <= SAVED_MAX) break; saved.delete(ref); }
      for (const ref of films.keys()) { if (films.size <= SAVED_MAX) break; films.delete(ref); }
      for (const ref of docs.keys()) { if (docs.size <= SAVED_MAX) break; docs.delete(ref); }
      for (const [ref, src] of kept) { if (chars <= SENT_KEEP_CHARS) break; kept.delete(ref); chars -= src.length; }
    },
    thumb: (scope, entryId, i) => maker.thumb(refOf(scope, entryId, i)),
    full: (scope, entryId, i) => maker.full(refOf(scope, entryId, i)),
    /** 동영상의 첫 장면과 길이 { p, s } | null(읽지 못한 형식·오래 걸림: 기억하지 않아 다음에 다시 읽어요) */
    look(scope, entryId, i) {
      check();
      const key = refOf(scope, entryId, i);
      if (!looks.has(key)) {
        const f = filmOf(key);
        const wait = lookLine.then(() => look(f.scope, f.ref));
        lookLine = wait.catch(() => {});
        const held = wait.then((got) => { if (!got?.p && looks.get(key) === held) looks.delete(key); return got?.p ? got : null; }, (e) => { if (looks.get(key) === held) looks.delete(key); throw e; });
        looks.set(key, held);
        for (const k of looks.keys()) { if (looks.size <= LOOKS_MAX) break; looks.delete(k); }
      }
      return looks.get(key);
    },
    /** 트는 내용의 part 번째 조각 { data: base64, part, parts, size, mime }. 그 조각만 읽어요. 없는 조각이면 null */
    video(scope, entryId, i, part) {
      check();
      if (!Number.isSafeInteger(part) || part < 0 || part >= SENT_VIDEO_PARTS_MAX) return null;
      const f = filmOf(refOf(scope, entryId, i));
      const { bytes, size } = partOf(f.scope, f.ref, part * REMOTE_FILE_PART, REMOTE_FILE_PART);
      const parts = Math.max(1, Math.ceil(size / REMOTE_FILE_PART));
      if (part >= parts || parts > SENT_VIDEO_PARTS_MAX) return null;
      return { data: Buffer.from(bytes).toString('base64'), part, parts, size, ...(part === 0 ? { mime: /^video\//.test(f.mime) ? f.mime : VIDEO_MIME[String(f.name).split('.').pop().toLowerCase()] || 'video/mp4' } : {}) };
    },
    /** 그 말에 붙인 그 밖의 파일의 part 번째 조각 { data: base64, part, parts, size, name?, mime? }(name·mime 은 0번 조각에만). 없는 조각이면 null */
    file(scope, entryId, i, part) {
      check();
      if (!Number.isSafeInteger(part) || part < 0 || part >= SENT_VIDEO_PARTS_MAX) return null;
      const f = docOf(refOf(scope, entryId, i));
      const { bytes, size } = partOf(f.scope, f.ref, part * REMOTE_FILE_PART, REMOTE_FILE_PART);
      const parts = Math.max(1, Math.ceil(size / REMOTE_FILE_PART));
      if (part >= parts || parts > SENT_VIDEO_PARTS_MAX) return null;
      return { data: Buffer.from(bytes).toString('base64'), part, parts, size, ...(part === 0 ? { name: String(f.name).slice(0, 200), mime: fileMime(f.name, bytes, f.mime) } : {}) };
    },
    clear() { kept.clear(); saved.clear(); films.clear(); docs.clear(); looks.clear(); chars = 0; maker.clear(); },
    size: () => ({ kept: kept.size, chars }),
  };
}

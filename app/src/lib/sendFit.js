// 보낼 사진을 줄이고 큰 파일을 zip 으로 묶는 일을 화면 밖 일꾼(sendFit.worker.js)에 맡겨요(Mac·폰 공용). 규칙은 core/sendFit.mjs.
//   · 사진은 한 번에 한 장씩, 입력칸에 바로 보일 작은 그림(peek)을 먼저 해요. 큰 원본이 메모리에 함께 풀리지 않게.
//   · 일꾼을 쓸 수 없거나 풀 수 없는 형식이면 실패하고, 부른 쪽이 원본을 보내요. 화면에서 대신 하지 않아요(멈칫해서).
import { canZip } from '../../core/zipOne.mjs';
import { PHOTO, renamed } from '../../core/sendFit.mjs';
import { workLine } from './workLine.js';
import { TrustedWorker } from './workerUrl.js';

const STUCK_MS = 20e3;
const IDLE_MS = 30e3;
const PEEK = 480; // 입력칸 타일과 보내는 중인 글에 쓰는 그림의 긴 변

const make = () => {
  const Worker = TrustedWorker;
  return new Worker(new URL('./sendFit.worker.js', import.meta.url), { type: 'module' });
};
let worker = null;
let broken = false;
let live = null; // 일꾼이 하는 사진 { resolve, reject }
let idle = 0;
const close = () => { clearTimeout(idle); worker?.terminate(); worker = null; };
function stop() { const p = live; live = null; close(); p?.reject(new Error('stopped')); }
function start(job) {
  clearTimeout(idle);
  if (!worker) {
    try { worker = make(); } catch (e) { broken = true; throw e; }
    worker.onmessage = ({ data }) => {
      const p = live;
      live = null;
      idle = setTimeout(close, IDLE_MS);
      idle.unref?.();
      if (data.error) p?.reject(new Error(data.error)); else p?.resolve(data.out);
    };
    worker.onerror = (e) => { e.preventDefault?.(); stop(); };
  }
  return new Promise((resolve, reject) => { live = { resolve, reject }; worker.postMessage(job); });
}
const line = workLine({ start, stop, ms: STUCK_MS });

/** 큰 파일(pack)을 묶어요. 파일마다 새 일꾼이고, 끝나거나 그만두면 바로 꺼요 */
async function zip({ name, size, at, max }, read, onPart) {
  const mine = make();
  try {
    return await new Promise((resolve, reject) => {
      mine.onerror = (e) => { e.preventDefault?.(); reject(new Error('worker')); };
      mine.onmessage = ({ data: { from, count, out, error } }) => {
        if (error) reject(new Error(error));
        else if (count) read(from, count).then((bytes) => { onPart(from / size); mine.postMessage({ bytes }, [bytes.buffer]); }).catch(reject);
        else resolve(out);
      };
      mine.postMessage({ pack: { name, size, at, max } });
    });
  } finally { mine.terminate(); }
}

/** 부품(시험에서 바꿔 끼움). photo·peek: 사진 하나 → Blob | null · zip: → 조각들 | null */
export const parts = {
  photos: () => !broken && typeof globalThis.Worker !== 'undefined' && typeof globalThis.OffscreenCanvas !== 'undefined',
  zips: () => typeof globalThis.Worker !== 'undefined' && canZip(),
  photo: (photo, rank) => line({ photo }, rank),
  peek: (peek) => line({ peek }, () => 0),
  zip,
};

/** 사진 하나를 줄여요 → 새 File. 줄여도 별로 작아지지 않으면 null. needed(): 아직 쓸 데가 있는지(뺀 사진은 시작하지 않음) */
export async function fitPhoto(file, { mime, w, h }, max, needed = () => true) {
  const over = file.size > max;
  const out = await parts.photo({ blob: file, mime, w, h, max: over ? max : Math.floor(file.size * PHOTO.gain), again: over }, () => (needed() ? 1 : -1));
  return out && new File([out], renamed(file.name, out.type), { type: out.type, lastModified: file.lastModified });
}
/** 바로 보일 작은 그림(JPEG Blob). 그릴 수 없으면 null */
export const peekOf = (file, { w, h } = {}) => (parts.photos() ? parts.peek({ blob: file, w, h, edge: PEEK }).catch(() => null) : Promise.resolve(null));

/** 파일 하나를 zip 으로 → 새 File. 묶어도 max 를 넘으면 null. read(처음, 개수) → 바이트 */
export async function packFile({ name, size, lastModified }, read, max, onPart) {
  const out = await parts.zip({ name, size, at: lastModified, max }, read, onPart);
  return out && new File(out, renamed(name, 'application/zip'), { type: 'application/zip' });
}

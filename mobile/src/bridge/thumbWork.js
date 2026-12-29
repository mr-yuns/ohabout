// 붙인 사진의 작은 그림과 동영상 첫 장면. 카메라 원본(1,200만 화소)을 작은 타일에 그대로 그리거나 JPEG 를 거듭 만들면 그 순간 화면이 0.2초쯤 멈춰서, 화면 밖 일꾼이 해요.
import { TrustedWorker } from '@app/lib/workerUrl.js';
import { workLine } from '@app/lib/workLine.js';

const IDLE_MS = 30e3;
const STUCK_MS = 10e3; // 이만큼 답이 없으면 그 한 장은 멈춘 것으로 보고 원본을 그려요(타일이 빈 채 남지 않게). 뒤의 것은 새 일꾼이 이어서 해요
const HEIGHT = 400; // 타일은 가장 큰 화면에서도 300점 안
let worker = null;
let broken = typeof globalThis.Worker === 'undefined' || typeof globalThis.createImageBitmap === 'undefined';
let timer = 0;
let live = null; // 일꾼이 하는 일의 답을 받을 함수

function stop() {
  clearTimeout(timer);
  worker?.terminate();
  worker = null;
  live?.(null);
  live = null;
}
const tell = (out) => { const done = live; live = null; clearTimeout(timer); timer = setTimeout(stop, IDLE_MS); timer.unref?.(); done?.(out); };
function start({ job, give }) {
  clearTimeout(timer);
  if (!worker && !broken) {
    try {
      const Worker = TrustedWorker;
      worker = new Worker(new URL('./thumbWork.worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => tell(data.error ? null : data);
      worker.onerror = (e) => { e?.preventDefault?.(); broken = true; stop(); };
    } catch { broken = true; }
  }
  if (broken) return null;
  return new Promise((done) => { live = done; worker.postMessage(job, give); });
}
const line = workLine({ start, stop, ms: STUCK_MS });
/** 일꾼에게 맡기고 답을 받아요. 할 수 없으면 null */
const ask = (job, give = [], rank = undefined) => line({ job, give }, rank).catch(() => null);

/** 줄인 그림(ImageBitmap). 줄이지 못하면 null: 부른 쪽은 원본을 그대로 그려요. needed(): 아직 쓸 데가 있는지(뺀 타일은 풀지 않아요) */
export const thumbOf = async (blob, needed = () => true) => (await ask({ blob, height: HEIGHT }, [], () => (needed() ? 0 : -1)))?.bitmap || null;

/** 동영상에서 떼어 낸 한 장(ImageBitmap)으로 JPEG 를 만들어요. sizes: [긴 쪽, 품질], max: 글에 담을 base64 의 상한 → { poster: Blob, small } | null */
export const jpegsOf = (frame, { poster, sizes, max }) => ask({ frame, poster, sizes, max }, [frame]);

// 크게 보는 창의 아주 큰 그림(긴 변 4,096px 넘음)을 화면 밖 일꾼(imageShrink.worker.js)에서 줄여요.
// 메인 프로세스에서 줄이면 5K 화면 그림 한 장에 0.8초씩 앱 전체가 멈췄어요(2026-12-24 검토 M1). 일꾼을 만들 수 없거나 일꾼이 멎으면 이 자리에서 줄여요.
import { shrinkHere } from './imageShrinkHere.js';
import { workLine } from './workLine.js';
import { TrustedWorker } from './workerUrl.js';

const STUCK_MS = 10e3;
let worker = null;
let broken = false;
let live = null; // 일꾼이 하는 일 { image, resolve, reject }

const close = () => { live = null; worker?.terminate(); worker = null; };
function getWorker() {
  if (broken || worker || typeof globalThis.Worker === 'undefined') return worker;
  try {
    const Worker = TrustedWorker;
    worker = new Worker(new URL('./imageShrink.worker.js', import.meta.url), { type: 'module' });
  } catch { broken = true; return null; }
  worker.onmessage = ({ data }) => {
    const p = live;
    live = null;
    if (data.error) p?.reject(new Error(data.error)); else p?.resolve(data.src);
  };
  worker.onerror = (e) => {
    e.preventDefault?.();
    const p = live;
    broken = true;
    close();
    if (p) shrinkHere(p.image).then(p.resolve, p.reject);
  };
  return worker;
}
/** (image: { bytes, mime, edge }, rank: workLine.js) → data 주소. 한 번에 하나씩, 지금 보는 것 먼저 */
export const shrinkImage = workLine({
  ms: STUCK_MS,
  stop: close,
  start: (image) => {
    const w = getWorker();
    return w ? new Promise((resolve, reject) => { live = { image, resolve, reject }; w.postMessage(image); }) : shrinkHere(image);
  },
});

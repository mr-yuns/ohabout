// 사진·동영상의 찍은 위치를 빼고 남았는지 보는 일(core/placeless.mjs)을 화면 밖에서 해요: 20MB 면 1초쯤 걸려, 여기서 하면 그동안 화면이 멈춰요.
// 일꾼(placeWork.worker.js)은 맡길 것이 있을 때 켜고, 한동안 쉬면 꺼요. 켜지 못하거나 도중에 죽으면(시험의 Node 도) 이 자리에서 해요.
// 답이 없이 멈추면(QUIET_S) 끄고 맡긴 것은 실패로 해요: 같은 내용으로 화면까지 멈추지 않게 여기서 다시 하지 않고, 다음 것은 새 일꾼이 해요.
import { cleaned } from '@core/placeless.mjs';
import { TrustedWorker } from '@app/lib/workerUrl.js';

export { mayTellPlace } from '@core/placeless.mjs';

const IDLE_MS = 30e3;
export const QUIET_S = 30; // 깨어 있는 초로 세요(앱이 뒤에 있는 동안은 세지 않게)
let worker = null;
let broken = typeof globalThis.Worker === 'undefined';
let idle = 0;
let watch = 0;
let quiet = 0; // 맡긴 것이 있는데 답이 없는 초
let seq = 0;
const waiting = new Map(); // 번호 → { bytes, resolve, reject }
// 이미 위치를 빼 둔 내용 → 그래도 남았는지. 붙일 때 한 것을 올릴 때 다시 하지 않게 해요. 내용이 바뀌지 않는 것이 확실한 것만 적어요:
// 뺀 내용으로 만든 파일(Blob 은 만든 뒤 바뀌지 않음)과 거기서 막 읽은 바이트. 고른 원본, 앱을 껐다 켠 뒤 돌아온 파일은 모르는 것이라 다시 해요.
const done = new WeakMap();
/** blob 은 위치를 뺀 내용으로 방금 만든 파일이에요. left: 그래도 남았는지(두겠다고 답함) */
export const markClean = (blob, left) => { done.set(blob, left); return blob; };
/** 위치를 빼 두었고 남은 것도 없는 파일 */
export const isClean = (blob) => done.get(blob) === false;
/** 파일의 내용. 빼 둔 파일이면 cleanPlace 가 다시 하지 않아요(읽은 바이트를 고치지 말고 그대로 넘겨요) */
export async function readBlob(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (done.has(blob)) done.set(bytes, done.get(blob));
  return bytes;
}

const failed = (cause) => new Error('', { cause }); // 영어 까닭이 화면에 보이지 않게(부른 쪽이 파일 이름으로 말해요)
const here = (bytes) => cleaned(new Uint8Array(bytes).slice());

const unwatch = () => { clearInterval(watch); watch = 0; };
function takeAll() {
  const left = [...waiting.values()];
  waiting.clear();
  unwatch();
  return left;
}
function giveUp() {
  broken = true;
  worker?.terminate();
  worker = null;
  const left = takeAll();
  for (const w of left) try { w.resolve(here(w.bytes)); } catch (e) { w.reject(e); }
}

function stuck() {
  quiet += 1;
  if (quiet < QUIET_S) return;
  worker?.terminate();
  worker = null;
  const left = takeAll();
  for (const w of left) w.reject(failed('stuck'));
}

function start() {
  clearTimeout(idle);
  if (worker || broken) return worker;
  try {
    const Worker = TrustedWorker;
    worker = new Worker(new URL('./placeWork.worker.js', import.meta.url), { type: 'module' });
  } catch { broken = true; return null; }
  worker.onmessage = ({ data: { id, error, ...out } }) => {
    quiet = 0;
    const w = waiting.get(id);
    waiting.delete(id);
    if (!waiting.size) { unwatch(); idle = setTimeout(() => { worker?.terminate(); worker = null; }, IDLE_MS); }
    if (error) w?.reject(failed(error)); else w?.resolve(out);
  };
  worker.onerror = (e) => { e?.preventDefault?.(); giveUp(); };
  return worker;
}

/** 받은 바이트는 고치지 않아요. → { bytes: 위치를 뺀 내용, left: 그래도 남았는지 } */
export async function cleanPlace(bytes) {
  if (done.has(bytes)) return { bytes, left: done.get(bytes) };
  const to = start();
  if (!to) return here(bytes);
  return new Promise((resolve, reject) => {
    const id = seq += 1;
    if (!waiting.size) quiet = 0;
    waiting.set(id, { bytes, resolve, reject });
    watch ||= setInterval(stuck, 1000);
    const copy = new Uint8Array(bytes);
    to.postMessage({ id, bytes: copy }, [copy.buffer]);
  });
}

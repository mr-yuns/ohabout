// 사진·동영상의 찍은 위치를 빼고 남았는지 보는 일(core/placeless.mjs)을 메인 스레드 밖에서 해요: 20MB 면 1초쯤 걸려, 여기서 하면 그동안 창이 멈춰요.
// 일꾼(placeWorker.mjs)은 맡길 것이 있을 때 켜고, 한동안 쉬면 꺼요. 켜지 못하거나 도중에 죽으면 이 자리에서 해요.
// 답이 없이 멈추면(QUIET_S) 끄고 맡긴 것은 실패로 해요: 같은 내용으로 이 자리까지 멈추지 않게 여기서 다시 하지 않고, 다음 것은 새 일꾼이 해요.
import { Worker } from 'node:worker_threads';
import { cleaned } from '../core/placeless.mjs';

const IDLE_MS = 30e3;
export const QUIET_S = 30; // 깨어 있는 초로 세요(잠자기 동안은 세지 않게)
let worker = null;
let broken = false;
let idle = null;
let watch = null;
let quiet = 0; // 맡긴 것이 있는데 답이 없는 초
let seq = 0;
const waiting = new Map(); // 번호 → { bytes, resolve, reject }

const failed = (cause) => new Error('', { cause }); // 영어 까닭이 화면에 보이지 않게(부른 쪽이 파일 이름으로 말해요)
const here = (bytes) => cleaned(new Uint8Array(bytes).slice());

const unwatch = () => { clearInterval(watch); watch = null; };
function takeAll() {
  const left = [...waiting.values()];
  waiting.clear();
  unwatch();
  return left;
}
function giveUp() {
  broken = true;
  worker = null;
  const left = takeAll();
  for (const w of left) try { w.resolve(here(w.bytes)); } catch (e) { w.reject(e); }
}

function stuck() {
  quiet += 1;
  if (quiet < QUIET_S) return;
  void worker?.terminate();
  worker = null;
  const left = takeAll();
  for (const w of left) w.reject(failed('stuck'));
}

function start() {
  clearTimeout(idle);
  if (worker || broken) return worker;
  try { worker = new Worker(new URL('./placeWorker.mjs', import.meta.url)); } catch { broken = true; return null; }
  const own = worker;
  own.on('message', ({ id, error, ...out }) => {
    if (own !== worker) return;
    quiet = 0;
    const w = waiting.get(id);
    waiting.delete(id);
    if (!waiting.size) {
      unwatch();
      own.unref(); // 앱이 끝나는 것을 붙들지 않게
      idle = setTimeout(() => { worker = null; void own.terminate(); }, IDLE_MS);
      idle.unref();
    }
    if (error) w?.reject(failed(error)); else w?.resolve(out);
  });
  own.on('error', () => { if (own === worker) giveUp(); });
  return own;
}

/** 받은 바이트는 고치지 않아요. → { bytes: 위치를 뺀 내용, left: 그래도 남았는지 } */
export async function cleanPlace(bytes) {
  const to = start();
  if (!to) return here(bytes);
  return new Promise((resolve, reject) => {
    const id = seq += 1;
    if (!waiting.size) quiet = 0;
    waiting.set(id, { bytes, resolve, reject });
    if (!watch) { watch = setInterval(stuck, 1000); watch.unref?.(); }
    to.ref();
    const copy = new Uint8Array(bytes);
    to.postMessage({ id, bytes: copy }, [copy.buffer]);
  });
}

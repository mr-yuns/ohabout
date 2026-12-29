// 찍은 위치를 빼는 일꾼(worker_threads). placeThread.mjs 가 켜고 맡겨요.
import { parentPort } from 'node:worker_threads';
import { cleaned } from '../core/placeless.mjs';

parentPort.on('message', ({ id, bytes }) => {
  try {
    const { bytes: out, left } = cleaned(bytes);
    const own = out.byteLength === out.buffer.byteLength ? out : out.slice();
    parentPort.postMessage({ id, bytes: own, left }, [own.buffer]);
  } catch (e) { parentPort.postMessage({ id, error: String(e?.message || e) }); }
});

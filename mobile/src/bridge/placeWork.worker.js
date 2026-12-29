// 찍은 위치를 빼는 일꾼(Web Worker). placeWork.js 가 켜고 맡겨요.
import { cleaned } from '@core/placeless.mjs';

self.onmessage = ({ data: { id, bytes } }) => {
  try {
    const { bytes: out, left } = cleaned(bytes);
    const own = out.byteLength === out.buffer.byteLength ? out : out.slice();
    self.postMessage({ id, bytes: own, left }, [own.buffer]);
  } catch (e) { self.postMessage({ id, error: String(e?.message || e) }); }
};

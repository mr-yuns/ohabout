// 보낼 사진을 줄이고 큰 파일을 묶는 일꾼(Web Worker). sendFit.js 가 켜고 맡겨요.
import { zipOne } from '../../core/zipOne.mjs';
import { peekPhoto, shrinkPhoto } from './photoFitHere.js';

let give = null; // 부탁한 조각이 오면 부를 것
const read = (from, count) => new Promise((done) => { give = done; self.postMessage({ from, count }); });

self.onmessage = async ({ data: { bytes, peek, photo, pack } }) => {
  if (bytes) { give(bytes); return; }
  try { self.postMessage({ out: await (peek ? peekPhoto(peek) : photo ? shrinkPhoto(photo) : zipOne(pack, read, pack.max)) }); } catch (e) { self.postMessage({ error: String(e?.message || e) || 'failed' }); }
};

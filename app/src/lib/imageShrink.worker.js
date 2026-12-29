// 큰 그림 줄이기 일꾼(Web Worker, lib/imageShrink.js 가 한 번에 하나씩 부름). 화면도 메인 프로세스도 멈추지 않게 여기서 풀고 줄이고 다시 만들어요.
import { shrinkHere } from './imageShrinkHere.js';

self.onmessage = async ({ data }) => {
  try { self.postMessage({ src: await shrinkHere(data) }); } catch (e) { self.postMessage({ error: String(e?.message || e) }); }
};

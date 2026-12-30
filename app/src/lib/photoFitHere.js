// 사진 하나를 줄여 다시 만들어요(일꾼 sendFit.worker.js 안에서). 크기와 품질은 core/sendFit.mjs 가 정해요.
// 다시 그린 그림이라 찍은 위치 같은 적힌 것은 남지 않고, 사진에 적힌 방향대로 세워져요.
import { PHOTO, photoSize } from '../../core/sendFit.mjs';

const EDGES = [PHOTO.edge, 1920, 1280]; // 한도를 넘던 것이 그래도 넘으면 다음 크기로

const HIGH = { resizeQuality: 'high' };
/** 줄여 풀기: iPhone 의 웹 화면은 1,670만 화소가 넘는 그림을 그대로 풀지 못해서, 가로세로를 알면 처음부터 줄인 크기로 풀어요 */
const open = (blob, to) => createImageBitmap(blob, to ? { resizeWidth: to.w, resizeHeight: to.h, ...HIGH } : {});

function draw(bitmap, { w, h }) {
  const canvas = new OffscreenCanvas(w, h);
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(bitmap, 0, 0, w, h);
  return [canvas, pen];
}

/** 비치는 곳이 있는지 */
function clear(pen, { w, h }) {
  const ROWS = 256;
  for (let y = 0; y < h; y += ROWS) {
    const px = new Uint32Array(pen.getImageData(0, y, w, Math.min(ROWS, h - y)).data.buffer);
    for (let i = 0; i < px.length; i += 1) if (px[i] >>> 24 !== 255) return true;
  }
  return false;
}

/** 비치지 않는 그림. PNG 는 대개 화면 캡처라 글자가 번지지 않게 품질을 높이고, PNG 가 더 작으면(단순한 화면) 그것으로 */
async function solid(canvas, mime) {
  if (mime !== 'image/png') return canvas.convertToBlob({ type: 'image/jpeg', quality: PHOTO.quality });
  const [a, b] = [await canvas.convertToBlob({ type: 'image/png' }), await canvas.convertToBlob({ type: 'image/jpeg', quality: PHOTO.screen })];
  return a.size <= b.size ? a : b;
}

/** blob: 원본, w·h: 보이는 가로세로(모르면 없음), max: 결과의 한도, again: 넘으면 더 작게도 해 볼지 → Blob | null(줄이지 못함) */
export async function shrinkPhoto({ blob, mime, w, h, max, again }) {
  const bitmap = await open(blob, w && photoSize(w, h));
  try {
    const seen = w ? { w, h } : { w: bitmap.width, h: bitmap.height };
    for (const edge of again ? EDGES : EDGES.slice(0, 1)) {
      const to = photoSize(seen.w, seen.h, edge);
      const [canvas, pen] = draw(bitmap, to);
      const see = mime !== 'image/jpeg' && clear(pen, to);
      const out = see ? await canvas.convertToBlob({ type: 'image/png' }) : await solid(canvas, mime);
      if (out.size <= max) return out;
    }
    return null;
  } finally { bitmap.close(); }
}

/** 입력칸에 바로 보일 작은 그림(JPEG) */
export async function peekPhoto({ blob, w, h, edge }) {
  const scale = w ? Math.min(1, edge / Math.max(w, h)) : 0;
  const bitmap = await open(blob, w && { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) });
  try {
    const part = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
    const to = { w: Math.max(1, Math.round(bitmap.width * part)), h: Math.max(1, Math.round(bitmap.height * part)) };
    const canvas = new OffscreenCanvas(to.w, to.h);
    const pen = canvas.getContext('2d');
    pen.fillStyle = '#fff'; // JPEG 는 비치는 곳이 검게 바뀌어요
    pen.fillRect(0, 0, to.w, to.h);
    pen.drawImage(bitmap, 0, 0, to.w, to.h);
    return await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.7 });
  } finally { bitmap.close(); }
}

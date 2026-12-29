// 붙인 사진을 타일 크기로 줄이고, 동영상 첫 장면을 JPEG 로 만드는 일꾼(Web Worker). thumbWork.js 가 켜고 맡겨요.
const jpeg = (frame, [edge, quality]) => {
  const scale = Math.min(1, edge / Math.max(frame.width, frame.height, 1));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(frame.width * scale)), Math.max(1, Math.round(frame.height * scale)));
  canvas.getContext('2d').drawImage(frame, 0, 0, canvas.width, canvas.height);
  return canvas.convertToBlob({ type: 'image/jpeg', quality });
};
const base64 = async (blob) => btoa(Array.from(new Uint8Array(await blob.arrayBuffer()), (c) => String.fromCharCode(c)).join(''));

async function scene({ frame, poster, sizes, max }) {
  const out = { poster: await jpeg(frame, poster), small: '' };
  for (const size of sizes) {
    const text = await base64(await jpeg(frame, size));
    if (text.length <= max) { out.small = text; break; }
  }
  frame.close();
  return out;
}

// thumbWork.js 가 한 번에 하나씩 맡겨요(사진 여러 장을 한꺼번에 붙이면 큰 원본이 메모리에 함께 풀려요)
self.onmessage = async ({ data: { blob, height, ...job } }) => {
  try {
    if (job.frame) { self.postMessage(await scene(job)); return; }
    const bitmap = await createImageBitmap(blob, { resizeHeight: height, resizeQuality: 'medium' });
    self.postMessage({ bitmap }, [bitmap]);
  } catch (e) { self.postMessage({ error: String(e?.message || e) || 'failed' }); }
};

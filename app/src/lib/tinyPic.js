// 작은 칸에 그릴 그림: 화면 캡처 같은 큰 그림을 브라우저가 한 번에 줄이면 글자와 선이 거칠게 깨져서, 미리 부드럽게 줄여 둬요.
// 큰 원본을 펼쳐 둔 채 작게 그리지 않아 메모리도 덜 써요.
const KEEP = 200;
const made = new Map(); // `가로x세로:원본` → Promise<주소>

/** 그림(w×h)이 칸(cw×ch)을 채우는 가장 작은 크기. 칸보다 크지 않은 그림은 null(그대로 그림) */
export function tinySize({ w, h }, { w: cw, h: ch }) {
  if (!(w > 0 && h > 0)) return null;
  const scale = Math.max(cw / w, ch / h);
  return scale >= 1 ? null : { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
}

async function shrink(src, box) {
  const el = new Image();
  el.src = src;
  await el.decode();
  const to = tinySize({ w: el.naturalWidth, h: el.naturalHeight }, box);
  if (!to) return src;
  const bitmap = await createImageBitmap(el, { resizeWidth: to.w, resizeHeight: to.h, resizeQuality: 'high' });
  try {
    const canvas = document.createElement('canvas');
    canvas.width = to.w; canvas.height = to.h;
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    return canvas.toDataURL('image/png');
  } finally { bitmap.close(); }
}

/** src 를 칸(화면 점 크기)에 맞게 줄인 주소. 줄이지 못하면 원본 그대로 */
export function tinyPic(src, box) {
  const dense = Math.max(2, Math.ceil(window.devicePixelRatio || 1));
  const at = { w: box.w * dense, h: box.h * dense };
  const key = `${at.w}x${at.h}:${src}`;
  if (!made.has(key)) {
    if (made.size >= KEEP) made.delete(made.keys().next().value);
    made.set(key, shrink(src, at).catch(() => src));
  }
  return made.get(key);
}

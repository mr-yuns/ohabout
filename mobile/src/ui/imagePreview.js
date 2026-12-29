import { t as tNow } from '@core/i18n/index.mjs';

const EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'heif']);

export function imageAttachment(file = {}) {
  if (file.image === true) return true;
  const mime = String(file.mime || '').toLowerCase();
  if (mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/gif' || mime === 'image/webp' || mime === 'image/heic' || mime === 'image/heif') return true;
  const name = String(file.name || '').toLowerCase();
  return EXTENSIONS.has(name.split('.').pop());
}

const NARROW = 120; // 그림 칸의 가장 좁은 폭(mobile.css .image-preview.sized 와 같은 값)
const LOW = 48; // 가장 낮은 높이: 누르는 자리 44 는 지켜요
const WIDE = 246; // 가장 넓은 폭. 여러 장 묶음(fileList.css .shots)과 같아 줄이 들쭉날쭉하지 않아요
const LONG = 0.4; // 폰 화면 사진(0.46)보다 긴 그림: 통째로 줄이면 실처럼 가늘어 알아볼 수 없어요
/**
 * 대화의 그림 칸(mobile.css .image-preview.sized): 글에 실린 가로세로로 받기 전부터 그림 모양대로 자리를 잡아요. 크기를 모르는 옛 글은 null(보통 칸).
 * 작은 그림은 늘리지 않고, 세로로 아주 긴 그림(long)은 위쪽부터, 가로로 아주 넓은 그림(wide)은 가운데를 칸에 채워 보여요(누르면 통째로).
 */
export function pictureBox({ w, h } = {}) {
  if (!(w > 0 && h > 0)) return null;
  const cut = w >= NARROW && w / h < LONG ? 'long' : h >= LOW && w / h > WIDE / LOW ? 'wide' : '';
  return { cut, style: { '--w': `${w}px`, '--h': `${h}px`, '--r': cut === 'long' ? LONG : Math.max(0.01, Math.round((w / h) * 1000) / 1000) } };
}

// 썸네일을 교체하기 전에 원본을 실제로 읽고 디코딩합니다.
export async function preloadImage(src) {
  if (!src) throw new Error(tNow('mobile.viewer.noSrc'));
  const image = new Image();
  await new Promise((resolve, reject) => {
    image.onload = resolve;
    image.onerror = () => reject(new Error(tNow('mobile.viewer.unreadable')));
    image.src = src;
  });
  // 다 받은 그림인데 decode() 만 실패하는 경우(iOS 의 큰 그림 EncodingError 등)도 있어요. 그때도 바꿔 끼우면 <img> 가 그대로 그려요.
  try { await image.decode?.(); } catch { /* 읽기(onload)는 됐으니 그대로 */ }
}

const FIT = [[1600, 0.8], [1280, 0.7], [960, 0.7], [720, 0.6], [480, 0.5]]; // 긴 쪽(px)과 화질: 상한에 드는 첫째 것
/** 그림을 풀어 두고, 부르면 그 크기의 JPEG 로 그려 주는 함수 */
async function painter(file) {
  const image = new Image();
  const url = URL.createObjectURL(file);
  try {
    await new Promise((done, fail) => { image.onload = done; image.onerror = () => fail(new Error('image')); image.src = url; });
  } finally { URL.revokeObjectURL(url); }
  return (edge, quality) => new Promise((done) => {
    const scale = Math.min(1, edge / Math.max(image.naturalWidth, image.naturalHeight, 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; // JPEG 는 투명한 곳이 검게 바뀌어요
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(done, 'image/jpeg', quality);
  });
}

/** max 바이트에 들게 줄인 그림(이미 작으면 그대로). 풀 수 없거나 끝내 들지 않으면 null */
export async function imageWithin(file, max, open = painter) {
  if (file.size <= max) return file;
  try {
    const paint = await open(file);
    for (const [edge, quality] of FIT) {
      const out = await paint(edge, quality);
      if (out && out.size <= max) return new File([out], `${String(file.name || 'image').replace(/\.[^.]*$/, '')}.jpg`, { type: 'image/jpeg' });
    }
  } catch (e) { console.warn('image fit', e?.message); }
  return null;
}

export { sniffImageBytes } from '@core/imageBytes.mjs';

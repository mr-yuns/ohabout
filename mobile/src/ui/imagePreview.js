import { t as tNow } from '@core/i18n/index.mjs';

const EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'heif']);

export function imageAttachment(file = {}) {
  if (file.image === true) return true;
  const mime = String(file.mime || '').toLowerCase();
  if (mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/gif' || mime === 'image/webp' || mime === 'image/heic' || mime === 'image/heif') return true;
  const name = String(file.name || '').toLowerCase();
  return EXTENSIONS.has(name.split('.').pop());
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

export function sniffImageBytes(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) return 'image/gif';
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  if (b.length >= 12 && String.fromCharCode(...b.subarray(4, 8)) === 'ftyp') {
    const brand = String.fromCharCode(...b.subarray(8, 12));
    if (['heic', 'heix', 'hevc', 'hevx'].includes(brand)) return 'image/heic';
    if (['mif1', 'msf1'].includes(brand)) return 'image/heif';
  }
  return null;
}

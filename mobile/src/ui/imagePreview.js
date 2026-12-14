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

export { sniffImageBytes } from '@core/imageBytes.mjs';

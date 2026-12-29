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

/** 대화에서 그림으로 보이는 종류(글에 적힌 mime). 아이폰 사진(HEIC)은 Mac 화면이 그리지 못해 메인이 바꿔 넘겨요(electron/preview.mjs heicPicture) */
export const PICTURE_MIME = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/heic', 'image/heif'];
export const heicMime = (mime) => mime === 'image/heic' || mime === 'image/heif';

const DIM_MAX = 65535;
/** 받은 가로·세로를 믿고 써도 되는지: 둘 다 1~65535 정수일 때만 { w, h }, 아니면 null(없는 것으로 봄). */
export function cleanDims(w, h) {
  return [w, h].every((n) => Number.isSafeInteger(n) && n > 0 && n <= DIM_MAX) ? { w, h } : null;
}

// JPEG 의 EXIF 방향(APP1). 5~8 이면 화면이 90도 돌려 그리므로 가로·세로가 바뀌어요. 모르면 1.
function exifOrientation(b, from, to) {
  if (to - from < 14 || String.fromCharCode(...b.subarray(from, from + 6)) !== 'Exif\0\0') return 1;
  const tiff = from + 6;
  const little = b[tiff] === 0x49;
  const u16 = (i) => (little ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1]);
  const u32 = (i) => (little ? u16(i) + u16(i + 2) * 65536 : u16(i) * 65536 + u16(i + 2));
  const ifd = tiff + u32(tiff + 4);
  if (ifd + 2 > to) return 1;
  for (let i = 0, at = ifd + 2; i < u16(ifd) && at + 12 <= to; i += 1, at += 12) if (u16(at) === 0x0112) return u16(at + 8);
  return 1;
}

function jpegDims(b) {
  let turned = false;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) { i += 1; continue; }
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    const size = (b[i + 2] << 8) | b[i + 3];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      const h = (b[i + 5] << 8) | b[i + 6];
      const w = (b[i + 7] << 8) | b[i + 8];
      return turned ? cleanDims(h, w) : cleanDims(w, h);
    }
    if (m === 0xd9 || m === 0xda || size < 2) return null;
    if (m === 0xe1) { const o = exifOrientation(b, i + 4, Math.min(b.length, i + 2 + size)); if (o >= 5 && o <= 8) turned = true; }
    i += 2 + size;
  }
  return null;
}

/**
 * 그림의 가로·세로를 머리 바이트에서만 읽어요(그림을 풀지 않음). PNG·JPEG·GIF·WebP, 모르면 null.
 * 화면에 보이는 방향 그대로예요(JPEG 는 EXIF 방향을 따름). 글에 붙인 그림의 자리를 받기 전에 잡으려고 써요.
 * → { w, h } | null
 */
export function imageDims(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || []);
  const kind = sniffImageBytes(b);
  if (kind === 'image/png') return b.length >= 24 ? cleanDims(b[16] * 2 ** 24 + (b[17] << 16) + (b[18] << 8) + b[19], b[20] * 2 ** 24 + (b[21] << 16) + (b[22] << 8) + b[23]) : null;
  if (kind === 'image/gif') return b.length >= 10 ? cleanDims(b[6] | (b[7] << 8), b[8] | (b[9] << 8)) : null;
  if (kind === 'image/jpeg') return jpegDims(b);
  if (kind === 'image/webp' && b.length >= 30) {
    const chunk = String.fromCharCode(...b.subarray(12, 16));
    if (chunk === 'VP8 ') return cleanDims((b[26] | (b[27] << 8)) & 0x3fff, (b[28] | (b[29] << 8)) & 0x3fff);
    if (chunk === 'VP8L') return cleanDims(1 + (((b[22] & 0x3f) << 8) | b[21]), 1 + (((b[24] & 0x0f) << 10) | (b[23] << 2) | ((b[22] & 0xc0) >> 6)));
    if (chunk === 'VP8X') return cleanDims(1 + (b[24] | (b[25] << 8) | (b[26] << 16)), 1 + (b[27] | (b[28] << 8) | (b[29] << 16)));
  }
  return null;
}

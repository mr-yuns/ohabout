import { AI_FILE_MAX } from './aiFiles.mjs';
import { sniffImage } from './previewKind.mjs';

const MAX_IMAGE_CHARS = 4 * Math.ceil(AI_FILE_MAX / 3);
export const PAGE_IMAGE_CHARS = 64 * 1024 * 1024;

export function sessionImageData(url) {
  if (typeof url !== 'string' || url.length > MAX_IMAGE_CHARS + 32) return null;
  const prefix = /^data:(image\/(?:png|jpeg|gif|webp));base64,/.exec(url);
  if (!prefix) return null;
  const data = url.slice(prefix[0].length);
  if (data.length > MAX_IMAGE_CHARS || data.length % 4 === 1 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(data)) return null;
  if (Buffer.byteLength(data, 'base64') > AI_FILE_MAX) return null;
  return sniffImage(Buffer.from(data.slice(0, 16), 'base64')) === prefix[1] ? url : null;
}

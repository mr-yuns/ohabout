// 이 Mac 에 있는 그림의 가로·세로를 파일 머리에서만 읽어요(그림 전체를 읽거나 풀지 않음).
// 답 글의 그림 자리를 받기 전에 제 크기로 잡아, 처음 볼 때도 대화가 밀리지 않게 해요(main.mjs folder:exists·solo:folderExists).
// 열어도 되는 파일인지는 부르는 쪽이 먼저 정해요.
import { open } from 'node:fs/promises';
import { imageDims } from '../core/imageBytes.mjs';

export const HEAD_BYTES = 256 * 1024; // JPEG 는 찍은 정보(EXIF·색 정보) 뒤에 크기가 있어 넉넉히

/** @returns {Promise<{ w: number, h: number } | null>} 그림이 아니거나 읽지 못하면 null */
export async function imageHead(path) {
  let file;
  try {
    file = await open(path, 'r');
    const { buffer, bytesRead } = await file.read(Buffer.alloc(HEAD_BYTES), 0, HEAD_BYTES, 0);
    return imageDims(buffer.subarray(0, bytesRead));
  } catch { return null; } finally { await file?.close().catch(() => {}); }
}

/**
 * 경로마다 열 수 있는 파일인지. find(경로): 열 수 있으면 { abs }, 아니면 던지거나 빈 값. pics: 화면이 그림으로 그릴 경로만 머리를 읽어 true 대신 크기를 줘요.
 * @returns {Promise<Array<boolean | { w: number, h: number }>>}
 */
export function filesThere(paths, pics, find) {
  const sized = new Set(pics);
  return Promise.all(paths.map(async (p) => {
    let abs = '';
    try { abs = (p && find(p)?.abs) || ''; } catch { /* 열 수 없는 파일 */ }
    return !!abs && ((sized.has(p) && await imageHead(abs)) || true);
  }));
}

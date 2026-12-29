// 올리는 동영상의 작은 첫 장면과 길이(content.mjs 가 잠긴 글 안에 담아, 받는 폰이 동영상을 내려받지 않고도 보여요).
// 그림은 macOS 의 미리보기(훑어보기)가 만들어요. 파일로만 읽으므로 잠깐 적었다가 바로 지워요. 읽지 못하면 null 이고 파일은 그대로 가요.
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { LOOK_MAX } from '../core/content.mjs';

const EDGE = 360; // 긴 쪽(미리보기는 화면 배율만큼 더 크게 올 수 있음)
const SMALL = [[360, 60], [320, 50], [240, 50], [180, 40]]; // 상한(LOOK_MAX)에 드는 첫째 것. 폰(mobile videoLook.js)과 같은 단계
const WAIT = 5000;

/** 동영상 머리(moov › mvhd)에 적힌 길이(초). 모르면 undefined */
export function movieSeconds(b) {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const find = (kind, from, to) => {
    for (let i = from; i + 8 <= to;) {
      let [size, head] = [view.getUint32(i), 8];
      if (size === 1 && i + 16 <= to) [size, head] = [Number(view.getBigUint64(i + 8)), 16];
      if (size === 0) size = to - i;
      if (size < head || i + size > to) return null;
      if (String.fromCharCode(...b.subarray(i + 4, i + 8)) === kind) return [i + head, i + size];
      i += size;
    }
    return null;
  };
  const moov = find('moov', 0, b.length);
  const [at, end] = (moov && find('mvhd', ...moov)) || [0, 0];
  const wide = end && b[at] === 1;
  if (end - at < (wide ? 32 : 20)) return undefined;
  const [scale, length] = wide ? [view.getUint32(at + 20), Number(view.getBigUint64(at + 24))] : [view.getUint32(at + 12), view.getUint32(at + 16)];
  return scale && length ? length / scale : undefined;
}

/** 이 Mac 에 있는 동영상(path)의 첫 장면(JPEG, base64). 읽지 못하거나 오래 걸리면 null */
export async function firstScene(path, { thumb, open, wait = WAIT }) {
  let late;
  try {
    const shot = await Promise.race([thumb(path, { width: EDGE, height: EDGE }), new Promise((_, fail) => { late = setTimeout(() => fail(new Error('late')), wait); })]);
    if (!shot || shot.isEmpty()) return null;
    const image = open(shot.toPNG()); // 미리보기는 크기를 부탁한 정사각으로 말해요. 픽셀로 다시 열어야 줄일 때 눌리지 않아요
    const { width, height } = image.getSize();
    for (const [edge, quality] of SMALL) {
      const small = Math.max(width, height) > edge ? image.resize(width >= height ? { width: edge, quality: 'good' } : { height: edge, quality: 'good' }) : image;
      const p = small.toJPEG(quality).toString('base64');
      if (p.length <= LOOK_MAX) return p;
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(late);
  }
}

/**
 * @param {{ name: string, bytes: Uint8Array }} file
 * @param {{ dir: string, thumb: (path: string, size: { width: number, height: number }) => Promise<import('electron').NativeImage>, open: (png: Buffer) => import('electron').NativeImage }} o
 *   dir: 잠깐 적을 폴더 · thumb: nativeImage.createThumbnailFromPath · open: nativeImage.createFromBuffer
 */
export async function videoLook({ name, bytes }, { dir, ...how }) {
  const path = join(dir, `${randomUUID()}${/^\.(?:mp4|mov|m4v|webm)$/i.test(extname(name)) ? extname(name) : '.mp4'}`);
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(path, bytes, { mode: 0o600 });
    const p = await firstScene(path, how);
    return p && { p, s: movieSeconds(bytes) };
  } catch {
    return null;
  } finally {
    rmSync(path, { force: true });
  }
}

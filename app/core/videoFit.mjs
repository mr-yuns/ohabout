// 20MB(FILE_MAX)가 넘는 동영상을 줄여서 보내기(D-27): 줄일 수 있는지와 어느 크기부터 할지. Mac(electron/videoFit.mjs)과 폰(bridge/videoFit.js)이 같은 값을 써요.
// 줄이는 일은 둘 다 Apple 의 AVAssetExportSession 이 해요: 크기(1080·720·540)를 고르고 파일 크기 한도(fileLengthLimit)를 주면, 자르지 않고 화질을 낮춰 맞춰요.

/** 큰 것부터 [짧은 쪽, 이만큼은 있어야 볼만한 1초당 비트]. 20MB 면 40초쯤까지 1080, 80초쯤까지 720, 3분쯤까지 540 */
const SIDES = [[1080, 4e6], [720, 2e6], [540, 9e5]];

/** 길이가 seconds 인 동영상을 max 바이트 안으로 줄일 때 처음 해 볼 크기. 너무 길어 줄여도 알아보기 어렵거나 길이를 모르면 null */
export function fitSide(seconds, max) {
  if (!(seconds > 0) || !Number.isFinite(seconds)) return null;
  const rate = (max * 8) / seconds;
  return SIDES.find(([, least]) => rate >= least)?.[0] ?? null;
}

/** 부품에 줄 크기 한도. 긴 동영상은 정한 크기를 10%쯤 넘겨요(2026-12-24 잼) */
export const fitTarget = (max) => Math.floor(max * 0.88);

/** 이름으로 보아 줄일 수 있는 동영상인지. 줄인 뒤에도 이름과 형식이 그대로예요 */
export const fittable = (name) => /[^/]\.(?:mov|mp4|m4v)$/i.test(name || '');

const typeAt = (b, at) => String.fromCharCode(b[at + 4], b[at + 5], b[at + 6], b[at + 7]);
const BOXES = 64; // 이만큼 넘겨도 머리가 없으면 그만둬요

/** 동영상의 길이(초). 머리(moov 의 mvhd)만 찾아 읽어요. read(처음, 개수) → 바이트. 모르면 null */
export async function movieSeconds(size, read) {
  const find = async (want, from, end) => {
    for (let n = 0; n < BOXES && from + 8 <= end; n += 1) {
      const b = await read(from, 16);
      if (b.length < 8) return null;
      const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
      let [length, head] = [v.getUint32(0), 8];
      if (length === 1 && b.length >= 16) [length, head] = [Number(v.getBigUint64(8)), 16];
      else if (length === 0) length = end - from; // 끝까지
      if (length < head || !/^[\x20-\x7e\xa9]{4}$/.test(typeAt(b, 0))) return null;
      if (typeAt(b, 0) === want) return [from + head, Math.min(end, from + length)];
      from += length;
    }
    return null;
  };
  const moov = await find('moov', 0, size);
  const mvhd = moov && await find('mvhd', ...moov);
  if (!mvhd) return null;
  const b = await read(mvhd[0], 32);
  if (b.length < 32) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const [scale, length] = b[0] === 1 ? [v.getUint32(20), Number(v.getBigUint64(24))] : [v.getUint32(12), v.getUint32(16)];
  return scale > 0 && length > 0 ? length / scale : null;
}

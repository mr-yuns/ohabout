// 큰 사진·동영상·파일을 줄여서 보내는 규칙(얼마부터, 어느 크기로). Mac(src/lib/videoFit.js)과 폰(bridge/videoFit.js)이 같은 값을 써요.
//   · 사진(photo): 화면 밖 일꾼이 다시 그려요(src/lib/sendFit.js). 움직이는 그림은 손대지 않아요.
//   · 동영상(film): Apple 의 AVAssetExportSession 이 줄여요. 한도(max)를 넘는 것의 크기는 videoFit.mjs 가 정해요.
//   · 다른 파일(pack): 한도를 넘는 것만 zip 하나로 묶어요(zipOne.mjs).
// 원본으로 보내기(original)면 한도를 넘는 것만 줄여요.
import { imageDims, sniffImageBytes } from './imageBytes.mjs';
import { fitSide, fitTarget, fittable, movieSeconds } from './videoFit.mjs';

const MB = 1024 * 1024;
/** 줄여 볼 가장 큰 파일. 이보다 크면 시도하지 않아요 */
export const FIT_MOST = 300 * MB;
/**
 * 사진: bytes 를 넘거나 긴 변이 edge 를 넘으면 줄여요. 결과가 원본의 gain 배보다 크면 원본을 써요.
 * long: 이보다 긴 그림(이어 찍은 화면·파노라마)은 긴 변에 맞추면 글자를 읽을 수 없어 짧은 변을 short 까지만 줄여요. area: iPhone 웹 화면의 캔버스가 받는 화소(16,777,216) 안
 * quality: JPEG 품질, screen: 화면 캡처(PNG)를 JPEG 로 바꿀 때의 품질(글자 둘레가 덜 번짐)
 */
export const PHOTO = { bytes: 1.5 * MB, edge: 2560, long: 2.5, short: 1280, area: 16e6, quality: 0.85, screen: 0.92, gain: 0.9 };
/** 동영상(한도 안): bytes 를 넘고, side 크기에 1초당 rate 비트로 만들면 원본의 gain 배 아래일 때만 줄여요 */
export const FILM = { bytes: 8 * MB, side: 720, rate: 3e6, gain: 0.7 };

export const HEAD = MB; // 사진의 종류와 가로세로를 읽을 앞머리
const PICTURE = /\.(?:jpe?g|png|webp|hei[cf])$/i;
const PACKED = /\.(?:zip|zipx|gz|tgz|bz2|xz|7z|rar|zst|br|jar|apk|ipa|dmg|mp4|mov|m4v|mkv|webm|avi|mp3|m4a|aac|ogg|opus|flac|gif|jpe?g|png|webp|hei[cf]|avif)$/i; // 이미 눌러 담은 형식: 묶어도 작아지지 않아요

const code = (b, at) => String.fromCharCode(...b.subarray(at, at + 4));
/** 움직이는 그림인지(GIF·움직이는 PNG·WebP·HEIC) */
export function moves(head) {
  const kind = sniffImageBytes(head);
  if (kind === 'image/gif') return true;
  if (kind === 'image/webp') return code(head, 12) === 'VP8X' && !!(head[20] & 2);
  if (kind === 'image/heic' || kind === 'image/heif') return ['hevc', 'hevx', 'msf1'].includes(code(head, 8));
  if (kind !== 'image/png') return false;
  const v = new DataView(head.buffer, head.byteOffset, head.byteLength);
  for (let i = 8; i + 12 <= head.length; i += 12 + v.getUint32(i)) {
    if (code(head, i + 4) === 'acTL') return true;
    if (code(head, i + 4) === 'IDAT') return false;
  }
  return false;
}

/** 사진의 새 크기. 넘지 않으면 그대로예요 */
export function photoSize(w, h, edge = PHOTO.edge) {
  const [long, short] = [Math.max(w, h), Math.min(w, h)];
  const scale = Math.min(1, long > short * PHOTO.long ? Math.max(edge / long, (PHOTO.short * edge) / PHOTO.edge / short) : edge / long, Math.sqrt(PHOTO.area / (w * h)));
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
}

/** 형식이 바뀌면 이름의 끝도: 화면.png → 화면.jpg, 도면.psd → 도면.psd.zip */
export function renamed(name, mime) {
  const [want, same] = { 'image/jpeg': ['jpg', /\.jpe?g$/i], 'image/png': ['png', /\.png$/i], 'application/zip': ['zip', /\.zip$/i] }[mime] || [];
  if (!want || same.test(name)) return name;
  return `${PICTURE.test(name) ? name.replace(/\.[^.]*$/, '') : name}.${want}`;
}

/** 이름과 종류로 보아 사진인지 */
export const isPhoto = ({ name, type }) => PICTURE.test(name || '') || /^image\/(?:jpeg|png|webp|hei[cf])$/.test(type || '');
/** 앞머리에서 읽은 사진의 종류와 보이는 가로세로 { mime(사진이 아니면 null), w?, h? } */
export const photoHead = (head) => ({ mime: sniffImageBytes(head), ...imageDims(head) });
/** 이름·종류·크기만 보아 줄일 수도 있는지. 아니면 읽지 않고 그대로 보내요 */
export const mayFit = (file, { max, original = false }) => file.size > max || (!original && (isPhoto(file) || (fittable(file.name) && file.size > FILM.bytes)));

function filmPlan(size, seconds, max) {
  if (size > max) {
    const side = fitSide(seconds, max);
    return side ? { side, max, target: fitTarget(max) } : null;
  }
  if (!(seconds > 0)) return null;
  const most = Math.floor(size * FILM.gain);
  const want = Math.round((seconds * FILM.rate) / 8);
  return want <= most ? { side: FILM.side, max: most, target: Math.min(want, fitTarget(most)) } : null; // 이미 충분히 눌린 것은 그대로
}

/**
 * 이 파일을 어떻게 줄일지. file: { name, type, size, seconds?(이미 아는 동영상의 길이) } · read(처음, 개수) → 바이트 · original: 원본으로 보내기
 * → { way: 'photo', mime, w?, h? } | { way: 'film', seconds, side, max, target } | { way: 'pack' } | null(그대로 보내거나, 한도를 넘으면 보낼 수 없음)
 */
export async function fitPlan(file, read, { max, original = false }) {
  const { name, size } = file;
  if (!mayFit(file, { max, original })) return null;
  if (fittable(name)) {
    const seconds = file.seconds ?? await movieSeconds(size, read);
    const film = filmPlan(size, seconds, max);
    return film && { way: 'film', seconds, ...film };
  }
  if (size > FIT_MOST) return null;
  const head = await read(0, HEAD);
  const photo = photoHead(head);
  if (photo.mime) {
    const large = size > max || size > PHOTO.bytes || Math.max(photo.w || 0, photo.h || 0) > PHOTO.edge;
    return large && !moves(head) ? { way: 'photo', ...photo } : null;
  }
  return size > max && !PACKED.test(name || '') ? { way: 'pack' } : null;
}

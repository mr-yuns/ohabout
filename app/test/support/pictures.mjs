// 앞머리(종류·가로세로·방향)만 진짜이고 나머지는 채운 사진. 줄일지 정하는 데는 앞머리와 크기만 보니 이것으로 충분해요.
const MB = 1024 * 1024;
const be = (n, size = 4) => { const b = Buffer.alloc(size); b.writeUIntBE(n, 0, size); return b; };
const text = (s) => Buffer.from(s, 'latin1');
const full = (parts, size) => { const head = Buffer.concat(parts); return Buffer.concat([head, Buffer.alloc(Math.max(0, size - head.length), 7)]); };
const chunk = (type, body) => Buffer.concat([be(body.length), text(type), body, be(0)]);

export const png = (w, h, size, { moving = false } = {}) => full([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', Buffer.concat([be(w), be(h), Buffer.from([8, 6, 0, 0, 0])])), ...(moving ? [chunk('acTL', Buffer.concat([be(2), be(0)]))] : []), be(0), text('IDAT')], size);
/** turn: 사진에 적힌 방향(EXIF 1~8). 5~8 은 옆으로 누운 것이라 보이는 가로세로가 바뀌어요 */
export function jpeg(w, h, size, { turn = 0 } = {}) {
  const exif = Buffer.concat([text('Exif\0\0MM\0*'), be(8), be(1, 2), be(0x0112, 2), be(3, 2), be(1), be(turn, 2), be(0, 2), be(0)]);
  return full([Buffer.from([0xff, 0xd8]), ...(turn ? [Buffer.from([0xff, 0xe1]), be(exif.length + 2, 2), exif] : []), Buffer.from([0xff, 0xc0]), be(17, 2), Buffer.from([8]), be(h, 2), be(w, 2), Buffer.from([3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]), Buffer.from([0xff, 0xda])], size);
}
export const gif = (w, h, size) => full([text('GIF89a'), Buffer.from([w & 255, w >> 8, h & 255, h >> 8, 0, 0, 0])], size);
export function webp(w, h, size, { moving = false } = {}) {
  const le = (n, k) => { const b = Buffer.alloc(k); b.writeUIntLE(n, 0, k); return b; };
  return full([text('RIFF'), le(size - 8, 4), text('WEBPVP8X'), le(10, 4), Buffer.from([moving ? 2 : 0, 0, 0, 0]), le(w - 1, 3), le(h - 1, 3)], size);
}
export const heic = (size, brand = 'heic') => full([be(24), text(`ftyp${brand}`), be(0), text('mif1heic')], size);
/** 머리에 길이만 적힌 동영상 */
export function movie(seconds, size = 21 * MB) {
  const box = (type, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([be(body.length + 8), text(type), body]); };
  const m = Buffer.alloc(100); m.writeUInt32BE(1000, 12); m.writeUInt32BE(Math.round(seconds * 1000), 16);
  return full([box('ftyp', text('qt  ')), box('moov', box('mvhd', m)), be(size - 140), text('mdat')], size);
}

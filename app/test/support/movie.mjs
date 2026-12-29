// 시험용 진짜 동영상(MOV): 잔무늬가 많은 JPEG 몇 장을 돌려 쓴 짧은 것. 찍은 자리(©xyz)·기기·때를 적어 둬요. macOS 의 sips 로 JPEG 를 만들어요.
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const u32 = (...n) => { const b = Buffer.alloc(n.length * 4); n.forEach((x, i) => b.writeUInt32BE(x >>> 0, i * 4)); return b; };
const u16 = (...n) => { const b = Buffer.alloc(n.length * 2); n.forEach((x, i) => b.writeUInt16BE(x, i * 2)); return b; };
const box = (kind, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([u32(body.length + 8), Buffer.from(kind, 'latin1'), body]); };
const EVEN = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000];
const text = (kind, s) => { const b = Buffer.from(s, 'latin1'); return box(kind, u16(b.length, 0x15c7), b); };

/** 난수(늘 같은 것)로 채운 그림. 줄여도 잘 눌리지 않아 한도에 걸려요 */
function noise(dir, n, width, height) {
  const row = Math.ceil((width * 3) / 4) * 4;
  const px = Buffer.alloc(row * height);
  let x = 0x9e3779b9 ^ (n * 7919);
  for (let i = 0; i < px.length; i += 4) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; px.writeInt32LE(x | 0, i); }
  const head = Buffer.alloc(54);
  head.write('BM'); head.writeUInt32LE(54 + px.length, 2); head.writeUInt32LE(54, 10); head.writeUInt32LE(40, 14);
  head.writeInt32LE(width, 18); head.writeInt32LE(height, 22); head.writeUInt16LE(1, 26); head.writeUInt16LE(24, 28);
  const [bmp, jpg] = [join(dir, `${n}.bmp`), join(dir, `${n}.jpg`)];
  writeFileSync(bmp, Buffer.concat([head, px]));
  execFileSync('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '60', bmp, '--out', jpg], { stdio: 'ignore' });
  const out = readFileSync(jpg);
  rmSync(bmp); rmSync(jpg);
  return out;
}

/** dir: 잠깐 쓸 폴더 → MOV 의 바이트 */
export function movie(dir, { width = 1280, height = 720, seconds = 4, fps = 15, pictures = 6 } = {}) {
  const shots = Array.from({ length: pictures }, (_, i) => noise(dir, i, width, height));
  const frames = Array.from({ length: seconds * fps }, (_, i) => shots[i % pictures]);
  const ftyp = box('ftyp', Buffer.from('qt  '), u32(0), Buffer.from('qt  '));
  const start = ftyp.length + 8;
  let at = start;
  const places = frames.map((f) => { const p = at; at += f.length; return p; });
  const time = 600; const step = time / fps; const length = seconds * time;
  const entry = box('jpeg', u32(0), u16(0, 1), u16(0, 0), Buffer.from('test'), u32(0, 512), u16(width, height), u32(0x480000, 0x480000, 0), u16(1), Buffer.alloc(32), u16(24, 0xffff));
  const stbl = box('stbl', box('stsd', u32(0, 1), entry), box('stts', u32(0, 1, frames.length, step)), box('stsc', u32(0, 1, 1, 1, 1)), box('stsz', u32(0, 0, frames.length, ...frames.map((f) => f.length))), box('stco', u32(0, frames.length, ...places)));
  const hdlr = (a, b) => box('hdlr', u32(0), Buffer.from(a + b), u32(0, 0, 0), Buffer.from([0]));
  const minf = box('minf', box('vmhd', u32(1), u16(0, 0, 0, 0)), hdlr('dhlr', 'url '), box('dinf', box('dref', u32(0, 1), box('url ', u32(1)))), stbl);
  const mdia = box('mdia', box('mdhd', u32(0, 0, 0, time, length), u16(0, 0)), hdlr('mhlr', 'vide'), minf);
  const trak = box('trak', box('tkhd', u32(7, 0, 0, 1, 0, length, 0, 0), u16(0, 0, 0, 0), u32(...EVEN, width << 16, height << 16)), mdia);
  const udta = box('udta', text('\xa9xyz', '+37.5665+126.9780/'), text('\xa9mak', 'Apple'), text('\xa9mod', 'iPhone 15 Pro'), text('\xa9day', '2026-12-01T09:00:00+0900'));
  const moov = box('moov', box('mvhd', u32(0, 0, 0, time, length, 0x10000), u16(0x100, 0), u32(0, 0, ...EVEN, 0, 0, 0, 0, 0, 0, 2)), trak, udta);
  return Buffer.concat([ftyp, u32(at - start + 8), Buffer.from('mdat'), ...frames, moov]);
}

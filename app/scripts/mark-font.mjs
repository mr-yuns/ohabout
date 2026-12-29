// 입력칸의 스킬·MCP 그림 자리(src/lib/slashMark.js)로 쓰는 글꼴을 만들어요: 글자 하나(U+E0F1)뿐이고, 그림 없이 폭만 1.25em 이에요.
// 쓰기: node scripts/mark-font.mjs → slashMark.js 의 MARK_FONT 에 넣을 base64
import { pathToFileURL } from 'node:url';

const UPM = 1000, WIDE = 1250, UP = 800, DOWN = -200, CODE = 0xe0f1;
const u16 = (...n) => { const b = Buffer.alloc(n.length * 2); n.forEach((v, i) => b.writeUInt16BE(v & 0xffff, i * 2)); return b; };
const u32 = (...n) => { const b = Buffer.alloc(n.length * 4); n.forEach((v, i) => b.writeUInt32BE(v >>> 0, i * 4)); return b; };
const sum = (b) => { const p = Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]); let s = 0; for (let i = 0; i < p.length; i += 4) s = (s + p.readUInt32BE(i)) >>> 0; return s; };

export function markFont() {
  const names = [[1, 'OhAbout Mark'], [2, 'Regular'], [3, 'OhAbout Mark'], [4, 'OhAbout Mark'], [5, 'Version 1.0'], [6, 'OhAboutMark']].map(([id, s]) => [id, Buffer.from(s, 'utf16le').swap16()]);
  let at = 0;
  const records = names.map(([id, s]) => { const r = u16(3, 1, 0x409, id, s.length, at); at += s.length; return r; });
  const cmap = u16(4, 32, 0, 4, 4, 1, 0, CODE, 0xffff, 0, CODE, 0xffff, 1 - CODE, 1, 0, 0);
  const tables = {
    'OS/2': Buffer.concat([u16(4, WIDE, 400, 5, 0, 650, 600, 0, 75, 650, 600, 0, 350, 50, 300, 0), Buffer.alloc(10), u32(0, 1 << 28, 0, 0), Buffer.from('OHAB'), u16(0x40, CODE, CODE, UP, DOWN, 0, UP, -DOWN), u32(1, 0), u16(500, 700, 0, 32, 1)]),
    cmap: Buffer.concat([u16(0, 1, 3, 1), u32(12), cmap]),
    glyf: Buffer.alloc(4),
    head: Buffer.concat([u32(0x10000, 0x10000, 0, 0x5f0f3cf5), u16(3, UPM), Buffer.alloc(16), u16(0, 0, 0, 0, 0, 8, 2, 0, 0)]),
    hhea: Buffer.concat([u32(0x10000), u16(UP, DOWN, 0, WIDE, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 2)]),
    hmtx: u16(WIDE, 0, WIDE, 0),
    loca: u16(0, 0, 0),
    maxp: Buffer.concat([u32(0x10000), u16(2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0)]),
    name: Buffer.concat([u16(0, names.length, 6 + records.length * 12), ...records, ...names.map(([, s]) => s)]),
    post: u32(0x30000, 0, 0, 0, 0, 0, 0, 0),
  };
  const tags = Object.keys(tables).sort(), n = tags.length, pow = 2 ** Math.floor(Math.log2(n));
  let off = 12 + n * 16;
  const dir = [], body = [];
  for (const tag of tags) {
    const b = tables[tag];
    dir.push(Buffer.concat([Buffer.from(tag), u32(sum(b), off, b.length)]));
    const pad = Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)]);
    body.push(pad);
    off += pad.length;
  }
  const font = Buffer.concat([u32(0x10000), u16(n, pow * 16, Math.log2(pow), n * 16 - pow * 16), ...dir, ...body]);
  const head = 12 + n * 16 + body.slice(0, tags.indexOf('head')).reduce((s, b) => s + b.length, 0);
  font.writeUInt32BE((0xb1b0afba - sum(font)) >>> 0, head + 8);
  return font;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) console.log(markFont().toString('base64'));

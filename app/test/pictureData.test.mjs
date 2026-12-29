// 위치를 지울 때 그림·소리 자료는 한 바이트도 달라지지 않는지(core/pictureData.mjs). 그림 자리에 좌표처럼 읽히는 것을 가득 넣어 형식마다 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearPlace, placeLeft } from '../core/placeless.mjs';

const ascii = (s) => Buffer.from(s, 'latin1');
const cat = (...parts) => Buffer.concat(parts);
const be = (n, size = 4) => { const b = Buffer.alloc(size); b.writeUIntBE(n, 0, size); return b; };
const le = (n, size = 4) => { const b = Buffer.alloc(size); b.writeUIntLE(n, 0, size); return b; };
const box = (kind, ...body) => { const all = cat(...body); return cat(be(all.length + 8), ascii(kind), all); };
const SPOT = '+37.5666+126.9778/';
const NMEA = '$GPRMC,093000,A,3733.996,N,12658.668,E,0,0,011226';
const LAT = cat(...[37, 1, 33, 1, 5996, 100].map((v) => le(v)));
const XMP = '<x:xmpmeta><rdf:RDF><rdf:Description exif:GPSLatitude="37,33.9960N" photoshop:City="Seoul" dc:keep="KEEP"/></rdf:RDF></x:xmpmeta>';
/** 위치가 든 작은 TIFF(EXIF): 방향 · 위치(북위와 값). extra: 첫 목록에 더할 칸, tail: 뒤에 붙일 것(자리는 at 부터) */
function exif({ extra = () => [], tail = Buffer.alloc(0), magic = 'II*\0' } = {}) {
  const row = (tag, type, count, value) => cat(le(tag, 2), le(type, 2), le(count), Buffer.isBuffer(value) ? value : le(value));
  const n = 2 + extra(0, row).length;
  const gps = 8 + 2 + n * 12 + 4;
  const at = gps + 2 + 2 * 12 + 4 + 24;
  return cat(ascii(magic), le(8), le(n, 2), ...[row(0x0112, 3, 1, 6), row(0x8825, 4, 1, gps), ...extra(at, row)].sort((x, y) => x.readUInt16LE(0) - y.readUInt16LE(0)), le(0), le(2, 2), row(1, 2, 2, ascii('N\0\0\0')), row(2, 5, 3, gps + 30), le(0), LAT, tail);
}
/** 그림 자리에 넣을 것: 좌표처럼 읽히는 글과 칸이 모두 들어 있음(0xff 는 없음: JPEG 의 그림에는 올 수 없음) */
const DARK = cat(ascii(`${SPOT} +12.34+123.45 GPSLatitude=37.5666 ${NMEA} `), exif(), ascii(`${XMP} LOCATION\x44\x87\x92${SPOT} loci stsd............mebx location`), Buffer.alloc(40, 50), le(2, 2), le(5, 2), le(3), le(9), Buffer.alloc(9));

/** place: 실제로 적힌 위치. 빼고 나면 그림(DARK)은 모두 그대로이고, 그 밖에는 위치가 없어야 함 */
function kept(name, was, { grows = false, leaks = [LAT, ascii(SPOT), ascii('37,33')], pictures = 1, dark = DARK } = {}) {
  const rest = (b) => { const out = []; let i = 0; for (let k = 0; k < pictures; k += 1) { const at = b.indexOf(dark, i); assert.ok(at >= 0, `${name}: 그림 ${k + 1} 이 그대로`); out.push(b.subarray(i, at)); i = at + dark.length; } return cat(...out, b.subarray(i)); };
  assert.ok(leaks.some((v) => rest(was).includes(v)) && placeLeft(new Uint8Array(was)), `${name}: 견본에 위치가 있음`);
  const b = clearPlace(new Uint8Array(was)); const now = Buffer.from(b);
  if (!grows) assert.equal(now.length, was.length, `${name}: 길이`);
  for (const v of leaks) assert.ok(!rest(now).includes(v), `${name}: 위치가 남음 ${v}`);
  assert.equal(placeLeft(b), false, `${name}: 다 뺐으면 묻지 않음`);
  assert.equal(placeLeft(new Uint8Array(now)), false, `${name}: 사본으로 봐도`);
  const again = clearPlace(new Uint8Array(now)); assert.ok(now.equals(Buffer.from(again)), `${name}: 다시 빼도 그대로`);
  return now;
}
/** 위치가 없으면 한 바이트도 바꾸지 않고 묻지도 않음 */
function same(name, was) {
  const b = new Uint8Array(was);
  assert.equal(clearPlace(b), b, `${name}: 새로 만들지 않음`);
  assert.ok(was.equals(Buffer.from(b)), `${name}: 그대로`);
  assert.equal(placeLeft(b), false, `${name}: 묻지 않음`);
}

// ---------- 사진

const segment = (kind, body) => cat(Buffer.from([0xff, kind]), be(body.length + 2, 2), body);
const SOI = Buffer.from([0xff, 0xd8]); const EOI = Buffer.from([0xff, 0xd9]);
const jpeg = (...parts) => cat(SOI, ...parts, segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), DARK, Buffer.from([0xff, 0, 0xff, 0xd0]), EOI);

test('JPEG·PNG·WebP: 그림 자료는 그대로, 적힌 위치만', () => {
  const place = segment(0xe1, cat(ascii('Exif\0\0'), exif()));
  kept('JPEG', jpeg(place));
  kept('여러 번에 나눠 그리는 JPEG', cat(SOI, place, segment(0xda, Buffer.alloc(6)), DARK, segment(0xc4, Buffer.alloc(8)), segment(0xda, Buffer.alloc(6)), DARK, EOI), { pictures: 2 });
  kept('밝기 그림이 붙은 JPEG', cat(jpeg(place), jpeg(segment(0xe1, cat(ascii('http://ns.adobe.com/xap/1.0/\0'), ascii(XMP))))), { pictures: 2 });
  kept('뒤에 글이 붙은 JPEG', cat(jpeg(), ascii(`SEFH ${SPOT} SEFT`)));
  same('위치가 없는 JPEG', jpeg());
  const crc = (b) => { let c = ~0; for (const v of b) { c ^= v; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; } return ~c >>> 0; };
  const part = (kind, body) => { const b = cat(ascii(kind), body); return cat(be(body.length), b, be(crc(b))); };
  const png = (...parts) => cat(Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), part('IHDR', cat(be(64), be(48), Buffer.from([8, 2, 0, 0, 0]))), ...parts, part('IDAT', DARK), part('fdAT', cat(be(1), DARK)), part('IEND', Buffer.alloc(0)));
  kept('PNG', png(part('eXIf', exif())), { pictures: 2 });
  kept('뒤에 글이 붙은 PNG', cat(png(), ascii(` ${SPOT} `)), { pictures: 2 });
  same('위치가 없는 PNG', png());
  const chunk = (kind, body) => cat(ascii(kind), le(body.length), body, Buffer.alloc(body.length & 1));
  const webp = (...parts) => { const all = cat(ascii('WEBP'), ...parts); return cat(ascii('RIFF'), le(all.length), all); };
  kept('WebP', webp(chunk('VP8L', DARK), chunk('EXIF', exif()), chunk('XMP ', ascii(XMP))));
  kept('움직이는 WebP', webp(chunk('ANMF', cat(Buffer.alloc(16), chunk('ALPH', DARK), chunk('VP8 ', DARK))), chunk('EXIF', exif())), { pictures: 2 });
  same('위치가 없는 WebP', webp(chunk('VP8L', DARK)));
});

test('압축하지 않은 TIFF 와 카메라 원본: 줄·칸·미리보기·원본 자료가 그대로', () => {
  const strips = (at, row) => [row(273, 4, 1, at), row(279, 4, 1, DARK.length)];
  kept('줄로 담은 TIFF', exif({ extra: strips, tail: DARK }));
  const two = cat(DARK, DARK);
  kept('칸 여럿으로 담은 TIFF', exif({ extra: (at, row) => [row(324, 4, 2, at + two.length), row(325, 4, 2, at + two.length + 8)], tail: cat(two, ...[0, 1].map((i) => le(8 + 2 + 4 * 12 + 4 + 30 + 24 + i * DARK.length)), le(DARK.length), le(DARK.length)) }), { pictures: 2 });
  const thumb = jpeg(segment(0xe1, cat(ascii('Exif\0\0'), exif())));
  kept('미리보기 JPEG 이 든 원본(위치가 두 곳)', exif({ extra: (at, row) => [row(273, 4, 1, at), row(279, 4, 1, thumb.length)], tail: thumb }));
  kept('파나소닉 원본', exif({ magic: 'IIU\0', extra: (at, row) => [row(0x118, 4, 1, at)], tail: DARK }));
  const raf = (body) => { const head = Buffer.alloc(160); ascii('FUJIFILMCCD-RAW 0201').copy(head); be(160).copy(head, 84); be(thumb.length).copy(head, 88); be(160 + thumb.length).copy(head, 100); be(body.length).copy(head, 104); return cat(head, thumb, body); };
  kept('후지 원본', raf(DARK), { pictures: 2 });
  kept('미놀타 원본', cat(ascii('\0MRM'), be(exif().length), exif(), DARK));
  const pic = cat(ascii('SECi'), Buffer.alloc(8), le(3), Buffer.alloc(12), DARK); const prop = cat(ascii(` ${SPOT} `));
  const dir = cat(ascii('SECd'), le(2), le(2), le(40), le(pic.length), ascii('IMAG'), le(40 + pic.length), le(prop.length), ascii('PROP'));
  kept('시그마 원본', cat(ascii('FOVb'), le(2), Buffer.alloc(32), pic, prop, dir, le(40 + pic.length + prop.length)));
  // 그림이 어디까지인지 모르면 고치지 않고, 좌표처럼 읽히는 것이 있으면 물음
  for (const extra of [(at, row) => [row(273, 4, 1, at)], (_at, row) => [row(273, 4, 1, 9), row(279, 4, 1, 5000)]]) {
    const b = clearPlace(new Uint8Array(exif({ extra, tail: DARK })));
    assert.ok(Buffer.from(b).includes(DARK) && placeLeft(b), '크기를 모르는 줄');
  }
});

test('HEIC·AVIF·JPEG XL·PSD: 그림 물건과 층은 그대로', () => {
  const item = (id, kind) => box('infe', Buffer.from([2, 0, 0, 0]), be(id, 2), be(0, 2), ascii(kind), Buffer.from([0]));
  for (const [brand, kind] of [['heic', 'hvc1'], ['avif', 'av01'], ['mif1', 'unci']]) {
    const spot = cat(be(6), ascii('Exif\0\0'), exif());
    const make = (at) => cat(box('ftyp', ascii(brand), be(0), ascii('mif1')), box('meta', be(0), box('hdlr', be(0), be(0), ascii('pict'), Buffer.alloc(13)), box('iinf', be(0), be(2, 2), item(1, kind), item(2, 'Exif')),
      box('iloc', be(0), Buffer.from([0x44, 0]), be(2, 2), ...[[1, at, DARK.length], [2, at + DARK.length, spot.length]].map(([id, from, size]) => cat(be(id, 2), be(0, 2), be(1, 2), be(from), be(size))))), box('mdat', DARK, spot));
    kept(brand, make(make(0).indexOf(DARK)));
  }
  kept('JPEG XL', cat(be(12), ascii('JXL \r\n\x87\n'), box('ftyp', ascii('jxl '), be(0)), box('Exif', be(0), exif()), box('jxlc', DARK), box('jxlp', DARK)), { pictures: 2 });
  for (const big of [false, true]) {
    const long = (n) => (big ? cat(be(0), be(n)) : be(n));
    const xmp = cat(ascii('8BIM'), Buffer.from([4, 0x24, 0, 0]), be(XMP.length), ascii(XMP), Buffer.alloc(XMP.length & 1));
    const layer = cat(be(1, 2), Buffer.alloc(16), be(1, 2), be(0, 2), long(DARK.length), ascii('8BIMnorm'), Buffer.alloc(4), be(0), DARK);
    const layers = cat(long(layer.length), layer);
    kept(big ? 'PSB' : 'PSD', cat(ascii('8BPS'), be(big ? 2 : 1, 2), Buffer.alloc(20), be(0), be(xmp.length), xmp, long(layers.length), layers, be(0, 2), DARK), { pictures: 2 });
  }
});

// ---------- 실제로 여는 GIF

/** 두 색 그림을 GIF 의 눌러 담는 방법으로(두 화소마다 표를 비워 셋째 비트가 늘지 않게) */
function squeeze(pixels) {
  const bits = []; const put = (v) => { for (let k = 0; k < 3; k += 1) bits.push((v >> k) & 1); };
  pixels.forEach((v, i) => { if (i % 2 === 0) put(4); put(v); });
  put(5);
  const out = Buffer.alloc(Math.ceil(bits.length / 8)); bits.forEach((v, i) => { out[i >> 3] |= v << (i & 7); });
  return out;
}
const blocks = (b, n = 255) => cat(...Array.from({ length: Math.ceil(b.length / n) }, (_, i) => cat(Buffer.from([Math.min(n, b.length - i * n)]), b.subarray(i * n, i * n + n))), Buffer.from([0]));
const [W, H] = [40, 30];
const scene = (seed) => Array.from({ length: W * H }, (_, i) => ((i * 7 + seed * 13 + (i >> 3)) % 5 > 2 ? 1 : 0));
const gif = (...notes) => cat(ascii('GIF89a'), le(W, 2), le(H, 2), Buffer.from([0x80, 0, 0, 0, 0, 0, 50, 50, 50]), Buffer.from([0x21, 0xff, 11]), ascii('NETSCAPE2.0'), Buffer.from([3, 1, 0, 0, 0]), ...notes,
  ...[1, 2, 3].map((n) => cat(Buffer.from([0x21, 0xf9, 4, 0, 10, 0, 0, 0]), Buffer.from([0x2c, 0, 0, 0, 0]), le(W, 2), le(H, 2), Buffer.from([0, 2]), blocks(squeeze(scene(n))))), Buffer.from([0x3b]));
/** GIF 를 앞에서부터 열어 장면마다의 화소. 규칙에 어긋나면 오류 */
function open(b) {
  let i = 13 + 3 * 2; const frames = [];
  const read = () => { const out = []; while (b[i]) { out.push(b.subarray(i + 1, i + 1 + b[i])); i += b[i] + 1; assert.ok(i < b.length, '칸이 파일 밖으로'); } i += 1; return cat(...out); };
  for (;;) {
    if (b[i] === 0x3b) { assert.equal(i, b.length - 1); return frames; }
    if (b[i] === 0x21) { i += 2; read(); continue; }
    assert.equal(b[i], 0x2c, `모르는 칸 ${i}`);
    const least = b[i + 10]; i += 11;
    const data = read(); const [clear, end] = [1 << least, (1 << least) + 1];
    let [at, size, table, prev] = [0, least + 1, [], null]; const out = [];
    for (;;) {
      let code = 0; for (let k = 0; k < size; k += 1, at += 1) code |= ((data[at >> 3] >> (at & 7)) & 1) << k;
      if (code === end) break;
      if (code === clear) { table = [...Array(clear).keys()].map((v) => [v]); table.push(null, null); size = least + 1; prev = null; continue; }
      const now = table[code] || [...prev, prev[0]];
      out.push(...now); if (prev) table.push([...prev, now[0]]); prev = now;
      if (table.length === 2 ** size && size < 12) size += 1;
    }
    frames.push(out);
  }
}

test('GIF: 위치가 든 칸을 통째로 빼고, 열면 모든 장면이 그대로', () => {
  const scenes = [1, 2, 3].map(scene);
  assert.deepEqual(open(gif()), scenes, '견본이 열림');
  const app = Buffer.from([0x21, 0xff, 11]); const note = (s) => cat(Buffer.from([0x21, 0xfe]), blocks(ascii(s)));
  const adobe = cat(Buffer.from([1]), Buffer.from(Array.from({ length: 256 }, (_, i) => 255 - i)), Buffer.from([0]));
  const long = (n) => XMP.replace('KEEP', 'k'.repeat(n));
  const placed = [...[0, 40, 80, 120, 160, 200].map((n) => cat(app, ascii('XMP DataXMP'), blocks(ascii(long(n))))), cat(app, ascii('XMP DataXMP'), ascii(long(100)), adobe), note(`${'x'.repeat(250)} GPSLatitude=37.5666`), cat(app, ascii('EXIFDATA1.0'), blocks(exif()))];
  for (const [k, part] of placed.entries()) {
    const now = Buffer.from(clearPlace(new Uint8Array(gif(note('hello'), part))));
    assert.deepEqual(open(now), scenes, `${k}: 모든 장면이 그대로`);
    assert.ok(now.equals(gif(note('hello'))), `${k}: 그 칸만 빠짐`);
    assert.equal(placeLeft(now), false);
    assert.equal(placeLeft(new Uint8Array(gif(part))), true, `${k}: 빼기 전에는 앎`);
  }
  same('위치가 없는 GIF', gif(note('hello'), cat(app, ascii('XMP DataXMP'), blocks(ascii('<rdf:RDF><rdf:Description dc:keep="KEEP"/></rdf:RDF>')))));
  kept('뒤에 글이 붙은 GIF', cat(gif(), DARK.subarray(0, 0), ascii(` ${SPOT} `)), { dark: gif() });
  const broken = gif(placed[0]).subarray(0, 400); const b = new Uint8Array(broken); clearPlace(b);
  assert.ok(broken.equals(Buffer.from(b)) || b.length === broken.length, '깨진 GIF 도 멈추지 않음');
});

// ---------- 동영상

/** 줄 하나: 그림이나 소리의 덩이 자리들 */
// times: 재생 시간표(stts)에 적는 샘플 수. 없으면 표를 넣지 않음
const track = (role, entry, { spots, one = 0, sizes = [], per = 1, id = 1, times = null }) => box('trak', box('tkhd', be(0), be(0), be(0), be(id)), box('mdia', box('hdlr', be(0), be(0), ascii(role), Buffer.alloc(12)), box('minf', box('hdlr', be(0), ascii('dhlralis'), Buffer.alloc(12)),
  box('stbl', box('stsd', be(0), be(1), entry), ...(times === null ? [] : [box('stts', be(0), be(1), be(times), be(1))]), box('stsz', be(0), be(one), be(one ? per * spots.length : sizes.length), ...sizes.map((n) => be(n))), box('stsc', be(0), be(1), be(1), be(per), be(1)), box('stco', be(0), be(spots.length), ...spots.map((n) => be(n)))))));
const seen = (kind, ...more) => box(kind, Buffer.alloc(78), ...more);
const heard = (kind, version = 0) => box(kind, Buffer.alloc(8), be(version, 2), Buffer.alloc(6), be(2, 2), be(16, 2), Buffer.alloc(8), ...(version ? [be(1), be(2), be(4), be(2)] : []));
const place = box('udta', box('\u00a9xyz', be(18, 2), be(0, 2), ascii(SPOT)));
const nal = (type, body) => cat(be(body.length + 1), Buffer.from([type]), body);

test('동영상: 압축하지 않은 소리와 그림, H.264 의 그림 조각은 그대로이고 사이에 적힌 좌표는 지움', () => {
  const head = box('ftyp', ascii('qt  '), be(0)); const from = head.length + 8;
  const even = cat(DARK, Buffer.alloc((4 - (DARK.length % 4)) % 4, 50));
  for (const [name, one, entry] of [['PCM', 4, heard('sowt')], ['샘플 크기를 1 로 적은 옛 PCM', 1, heard('twos')], ['옛 형식 2 의 PCM', 1, heard('in24', 1)]]) {
    kept(name, cat(head, box('mdat', even, even), box('moov', track('soun', entry, { spots: [from, from + even.length], one, per: even.length / 4 }), place)), { pictures: 2, dark: even });
  }
  kept('압축하지 않은 그림', cat(head, box('mdat', DARK, DARK), box('moov', track('vide', seen('2vuy'), { spots: [from], sizes: [DARK.length, DARK.length], per: 2 }), place)), { pictures: 2 });
  const jpg = jpeg(segment(0xe1, cat(ascii('Exif\0\0'), exif())));
  kept('장면마다 JPEG', cat(head, box('mdat', jpg, jpg), box('moov', track('vide', seen('mjpa'), { spots: [from], sizes: [jpg.length, jpg.length], per: 2 }))), { pictures: 2 });
  const frame = cat(nal(6, ascii(`${NMEA} `)), nal(0x65, DARK), nal(0x41, DARK));
  const avc = seen('avc1', box('avcC', Buffer.from([1, 100, 0, 31, 0xff, 0xe0, 0])));
  const now = kept('H.264', cat(head, box('mdat', frame, ascii(` gps ${SPOT} `)), box('moov', track('vide', avc, { spots: [from], sizes: [frame.length] }))), { pictures: 2, leaks: [ascii('3733.996'), ascii(SPOT)] });
  assert.ok(now.includes(be(NMEA.length + 2)), '조각의 길이는 그대로');
  // 조각난 동영상: 자리가 조각마다 적혀 있음
  const parts = (offset) => box('moof', box('mfhd', be(0), be(1)), box('traf', box('tfhd', be(0x020000), be(1)), box('trun', be(0x201), be(2), be(offset), be(DARK.length), be(DARK.length))));
  const split = (...more) => cat(head, box('moov', track('soun', heard('sowt'), { spots: [], one: 4 }), ...more), parts(parts(0).length + 8), box('mdat', DARK, DARK));
  kept('조각난 동영상', split(place), { pictures: 2 });
  same('위치가 없는 조각난 동영상', split());
  // 옛 방식: 자리의 기준을 적지 않은 둘째 줄은 앞 줄의 끝부터 셈
  const row = (id, offset) => box('traf', box('tfhd', be(0), be(id)), box('trun', be(offset === null ? 0x200 : 0x201), be(1), ...(offset === null ? [] : [be(offset)]), be(DARK.length)));
  const pair = (offset) => box('moof', box('mfhd', be(0), be(1)), row(1, offset), row(2, null));
  const sound = (id) => track('soun', heard('sowt'), { spots: [], one: 4, id });
  kept('줄 둘이 든 옛 조각', cat(head, box('moov', sound(1), sound(2), place), pair(pair(0).length + 8), box('mdat', DARK, DARK)), { pictures: 2 });
  // 모르는 방법으로 담은 그림은 고치지 않고, 좌표처럼 읽히면 물음
  const odd = new Uint8Array(cat(head, box('mdat', DARK), box('moov', track('vide', seen('zzzz'), { spots: [from], sizes: [DARK.length] }))));
  assert.ok(Buffer.from(clearPlace(odd)).includes(DARK) && placeLeft(odd));
});

/** QuickTime 소리 설명 버전 2(iPhone·Mac 이 압축하지 않은 소리를 적는 꼴): 앞의 채널·비트 칸은 늘 3 과 16 이고 진짜 수는 뒤에 있음 */
const heard2 = (channels, bits, { bytes = (channels * bits) / 8, frames = 1 } = {}) => box('lpcm', Buffer.alloc(6), be(1, 2), be(2, 2), Buffer.alloc(6), be(3, 2), be(16, 2), be(0xfffe, 2), be(0, 2), be(65536), be(72), Buffer.alloc(8), be(channels), be(0x7f000000), be(bits), be(12), be(bytes), be(frames));
const path = (from, size) => track('meta', box('mebx', Buffer.alloc(8), box('keys', ascii('mdtacom.apple.quicktime.location.ISO6709'))), { spots: [from], sizes: [size], id: 9 });
const LINE = ascii(`\0\0\0\x22${SPOT}zz`); const DASH = 'N3733.9960E12658.6680';
const dash = cat(be(120), ascii('freeGPS '), Buffer.alloc(20), ascii(DASH), Buffer.alloc(120 - 12 - 20 - DASH.length));

test('압축하지 않은 소리 바로 뒤의 위치 줄과 블랙박스 칸: 소리를 넓게 잡아 가리지 않음', () => {
  const head = box('ftyp', ascii('qt  '), be(0)); const from = head.length + 8;
  const leaks = [ascii(SPOT), ascii(DASH)];
  const film = (sound, entry, frame, one, more = [], extra = []) => cat(head, box('mdat', sound, LINE, sound, dash, ...more), box('moov', track('soun', entry, { spots: [from, from + sound.length + LINE.length], one, per: sound.length / frame }), path(from + sound.length, LINE.length), ...extra));
  const loud = cat(DARK, Buffer.alloc((12 - (DARK.length % 12)) % 12, 50));
  for (const [channels, bits] of [[1, 16], [2, 16], [1, 24], [2, 24], [4, 16]]) for (const old of [false, true]) {
    const frame = (channels * bits) / 8;
    kept(`버전 2, 채널 ${channels}개 ${bits}비트${old ? ', 샘플 크기 1' : ''}`, film(loud, heard2(channels, bits), frame, old ? 1 : frame), { pictures: 2, dark: loud, leaks });
  }
  // 값이 이상하면 소리로 치지 않음
  const quiet = Buffer.alloc(1200);
  for (const [name, entry] of [['묶음 크기가 0', heard2(1, 16, { bytes: 0 })], ['묶음이 너무 큼', heard2(1, 16, { bytes: 6000 })], ['채널이 0', heard2(0, 16, { bytes: 2 })], ['칸이 모자람', box('lpcm', heard2(1, 16).subarray(8, 60))]]) {
    kept(name, film(quiet, entry, 2, 1), { pictures: 0, leaks });
  }
  kept('눌러 담은 옛 소리', film(quiet, heard('ima4'), 0.5, 1), { pictures: 0, leaks });
  kept('전화 소리', film(loud, heard('ulaw'), 2, 1), { pictures: 2, dark: loud, leaks });
  // 그림이 넓게 적혀도 파일의 다음 상자는 가리지 않음
  const wide = cat(head, box('mdat', DARK), box('free', ascii('GPS '), Buffer.alloc(20), ascii(DASH), Buffer.alloc(60)), box('moov', track('vide', seen('2vuy'), { spots: [from], sizes: [DARK.length + 90] })));
  kept('넓게 적은 그림', wide, { leaks: [ascii(DASH)] });
  // 그림이나 소리와 위치 줄이 겹치면 한 바이트도 고치지 않고, 파일로 저장했다가 다시 봐도 물음
  const asks = (name, was) => { const b = clearPlace(new Uint8Array(was)); assert.ok(was.equals(Buffer.from(b)), `${name}: 그대로`); assert.ok(placeLeft(b) && placeLeft(b.slice()), `${name}: 물음`); };
  asks('그림 안의 위치 줄', cat(head, box('mdat', DARK, LINE), box('moov', track('vide', seen('2vuy'), { spots: [from], sizes: [DARK.length + LINE.length] }), path(from + DARK.length, LINE.length))));
  for (const [name, entry, one, per] of [['크기를 적은 소리', heard('sowt'), 4, loud.length / 4], ['다시 센 소리', heard2(2, 16), 1, loud.length / 4], ['샘플마다 크기를 적은 소리', heard('mp4a'), 0, 1]]) {
    asks(`${name} 안의 위치 줄`, cat(head, box('mdat', loud), box('moov', track('soun', entry, { spots: [from], one, per, sizes: [loud.length] }), path(from + 40, 200))));
  }
  asks('넓게 적은 소리', cat(head, box('mdat', loud, LINE, loud), box('moov', track('soun', heard('raw '), { spots: [from, from + loud.length + LINE.length], one: 1, per: loud.length }), path(from + loud.length, LINE.length))));
  // 위치 줄이 어디에 적었는지 알 수 없으면 줄을 지우지 않고 물음
  const lost = path(from, LINE.length); lost.write('zzzz', lost.indexOf('stsz'), 'latin1');
  const b = clearPlace(new Uint8Array(cat(head, box('mdat', Buffer.alloc(40), be(0x42173b3f), be(0x42fdf4a3)), box('moov', lost))));
  assert.ok(placeLeft(b) && placeLeft(b.slice()));
});

test('위치 줄의 표가 비거나 겹치거나 시간표와 맞지 않으면 다 뺐다고 하지 않고 물음', () => {
  const head = box('ftyp', ascii('qt  '), be(0)); const from = head.length + 8;
  const bits = Array.from({ length: 3 }, (_, i) => cat(be(0x42173b3f + i), be(0x42fdf4a3))); // 글자가 아닌 좌표
  const film = (o) => cat(head, box('mdat', ...bits), box('moov', track('meta', box('gpmd', Buffer.alloc(8)), { id: 9, ...o })));
  const all = [0, 8, 16].map((n) => from + n);
  for (const [name, o] of [['빈 표', { spots: [], times: 3 }], ['크기가 모두 0', { spots: all, sizes: [0, 0, 0], times: 3 }], ['모자란 표', { spots: all.slice(0, 2), one: 8, times: 3 }], ['같은 자리를 두 번', { spots: [all[0], all[0], all[2]], one: 8, times: 3 }], ['겹친 자리', { spots: [all[0], all[0] + 4, all[2]], one: 8, times: 3 }], ['시간표도 없이 빈 표', { spots: [] }]]) {
    const b = clearPlace(new Uint8Array(film(o)));
    assert.ok(placeLeft(b) && placeLeft(b.slice()), name);
  }
  for (const [name, o] of [['바른 표', { spots: all, one: 8, times: 3 }], ['차례가 뒤바뀐 덩이', { spots: [...all].reverse(), one: 8, times: 3 }], ['적을 것이 없던 때가 있음', { spots: all, sizes: [8, 0, 8], times: 3 }]]) {
    const b = clearPlace(new Uint8Array(film(o)));
    assert.ok(!placeLeft(b) && !Buffer.from(b).includes(bits[0]), name);
  }
  // 한 번도 적지 않은 줄은 묻지 않음
  assert.equal(placeLeft(clearPlace(new Uint8Array(cat(head, box('mdat', Buffer.alloc(8)), box('moov', track('meta', box('gpmd', Buffer.alloc(8)), { id: 9, spots: [], times: 0 })))))), false);
});

test('블랙박스 칸의 크기가 이상해 비우지 못했거나 그림 안에 있으면 물음', () => {
  const head = box('ftyp', ascii('qt  '), be(0)); const from = head.length + 8;
  for (const [name, size] of [['0', 0], ['너무 작음', 12], ['너무 큼', 2 ** 20], ['파일보다 큼', 60000]]) {
    const b = clearPlace(new Uint8Array(cat(head, box('mdat', DARK, be(size), ascii('freeGPS '), Buffer.alloc(100, 7)), box('moov', track('vide', seen('2vuy'), { spots: [from], sizes: [DARK.length] })))));
    assert.ok(placeLeft(b) && placeLeft(b.slice()) && Buffer.from(b).includes(DARK), name);
  }
  const inside = cat(head, box('mdat', DARK, dash), box('moov', track('vide', seen('2vuy'), { spots: [from], sizes: [DARK.length + dash.length] })));
  const b = clearPlace(new Uint8Array(inside));
  assert.ok(inside.equals(Buffer.from(b)) && placeLeft(b));
});

test('iPhone 의 짜임: 위치가 아닌 줄 바로 뒤에 위치 이름표가 있어도, 값을 다 뺐으면 묻지 않음', () => {
  const head = cat(box('ftyp', ascii('qt  '), be(0)), box('mdat', ascii('LIVE')));
  const value = box('data', be(1), be(0), ascii(SPOT)); const names = ['mdtacom.apple.quicktime.location.ISO6709'];
  const meta = box('meta', box('hdlr', Buffer.alloc(24)), box('keys', be(0), be(1), ...names.map((s) => cat(be(s.length + 4), ascii(s)))), box('ilst', cat(be(value.length + 8), be(1), value)));
  const still = track('meta', box('mebx', Buffer.alloc(8), box('keys', ascii('mdtacom.apple.quicktime.still-image-time'))), { spots: [head.length - 4], one: 4 });
  const b = clearPlace(new Uint8Array(cat(head, box('moov', still, meta))));
  assert.ok(Buffer.from(b).includes(ascii('still-image-time')) && Buffer.from(b).includes(ascii('location.ISO6709')) && !Buffer.from(b).includes(ascii(SPOT)));
  assert.equal(placeLeft(b), false);
});

test('WebM·MKV·AVI: 덩이 안의 그림과 소리는 그대로, 자막과 이름표의 좌표는 지움', () => {
  const size = (n) => cat(Buffer.from([0x10 | (n >> 24)]), be(n & 0xffffff, 3));
  const el = (id, ...body) => { const all = cat(...body); return cat(Buffer.from(id, 'hex'), size(all.length), all); };
  const entry = (id, kind, codec) => el('ae', el('d7', be(id, 1)), el('83', be(kind, 1)), el('86', ascii(codec)));
  const block = (id, body) => el('a3', Buffer.from([0x80 | id, 0, 0, 0]), body);
  const tag = el('1254c367', el('7373', el('67c8', el('45a3', ascii('LOCATION')), el('4487', ascii(SPOT)))));
  const tracks = el('1654ae6b', entry(1, 1, 'V_UNCOMPRESSED'), entry(2, 2, 'A_PCM/INT/LIT'), entry(3, 0x11, 'S_TEXT/UTF8'), entry(4, 1, 'V_VP9'));
  const talk = block(3, ascii('GPS (126.9778, 37.5666, 15) D 20m'));
  const body = cat(block(1, DARK), block(2, DARK), talk, el('a0', el('a1', Buffer.from([0x84, 0, 0, 0]), DARK)));
  const start = el('1a45dfa3', el('4282', ascii('matroska'))); const LIVE = Buffer.from([1, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
  const leaks = [ascii(SPOT), ascii('126.9778')];
  kept('MKV', cat(start, el('18538067', tracks, el('1f43b675', el('e7', be(0, 1)), body), tag)), { pictures: 3, leaks });
  kept('길이를 적지 않은 WebM(화면 녹화)', cat(start, Buffer.from('18538067', 'hex'), LIVE, tracks, Buffer.from('1f43b675', 'hex'), LIVE, el('e7', be(0, 1)), body, Buffer.from('1f43b675', 'hex'), LIVE, el('e7', be(1, 1)), block(2, DARK), tag), { pictures: 4, leaks });
  const chunk = (kind, ...parts) => { const all = cat(...parts); return cat(ascii(kind), le(all.length), all, Buffer.alloc(all.length & 1)); };
  const stream = (role, format) => chunk('LIST', ascii('strl'), chunk('strh', ascii(role), Buffer.alloc(52)), chunk('strf', format));
  const avi = (...more) => cat(chunk('RIFF', ascii('AVI '), chunk('LIST', ascii('hdrl'), stream('vids', Buffer.alloc(40)), stream('auds', Buffer.alloc(16)), stream('txts', Buffer.alloc(4))), chunk('LIST', ascii('movi'), chunk('00db', DARK), chunk('01wb', DARK), chunk('00dc', DARK), ...more)));
  kept('AVI', avi(chunk('02tx', ascii(`${NMEA} `))), { pictures: 3, leaks: [ascii('3733.996')] });
  same('위치가 없는 AVI', avi());
});

// ---------- 우연히 맞는 것

test('조용한 소리나 어두운 그림에 우연히 맞는 여덟 바이트로는 묻지 않음: 앞뒤 칸이나 값까지 맞아야 함', () => {
  const heif = (body) => new Uint8Array(cat(box('ftyp', ascii('heic'), be(0)), box('zzzz', body)));
  const lonely = cat(Buffer.alloc(40, 1), le(2, 2), le(5, 2), le(3), le(7), Buffer.alloc(40, 2));
  assert.equal(placeLeft(heif(lonely)), false);
  const row = (tag, type, count, value) => cat(le(tag, 2), le(type, 2), le(count), value);
  assert.equal(placeLeft(heif(cat(row(1, 2, 2, ascii('N\0\0\0')), row(2, 5, 3, le(9))))), true, '북위 칸이 앞에');
  assert.equal(placeLeft(heif(cat(row(2, 5, 3, le(9)), row(3, 2, 2, ascii('E\0\0\0'))))), true, '동경 칸이 뒤에');
  let seed = 9; const quiet = Buffer.alloc(2e6);
  for (let i = 0; i < quiet.length; i += 2) { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; quiet.writeUInt16LE((seed >>> 8) % 6, i); }
  assert.ok(quiet.includes(cat(le(2, 2), le(5, 2), le(3))), '견본에 우연히 있음');
  assert.equal(placeLeft(heif(quiet)), false);
});

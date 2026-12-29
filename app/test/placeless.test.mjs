// 사진·동영상에 적힌 찍은 자리 지우기(core/placeless.mjs). 실제 카메라·편집 앱 형식은 Mac 에서 Apple 부품으로 다시 읽어 봐요(mobile/test/photoFileNative.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleaned as placeOut, clearPlace, mayTellPlace, placeLeft, placeStays, placelessBlob } from '../core/placeless.mjs';
import { workDone } from '../core/pictureData.mjs';
import { Content, KIND } from '../core/content.mjs';
import { decryptBytes } from '../core/e2ee.mjs';
import { AiFiles } from '../electron/aiFiles.mjs';
import { imageDims } from '../core/imageBytes.mjs';

const ascii = (s) => Buffer.from(s, 'latin1');
const be = (n, size = 4) => { const b = Buffer.alloc(size); b.writeUIntBE(n, 0, size); return b; };
const has = (b, s) => Buffer.from(b).includes(ascii(s));

/** 작은 EXIF: 만든 회사 · 방향 6 · 찍은 때 · 위치(좌표 넷) · 둘째 목록(작은 그림). small: 작은 쪽부터 적는 카메라 */
function exif(small) {
  const n = (v, size) => { const b = Buffer.alloc(size); if (small) b.writeUIntLE(v, 0, size); else b.writeUIntBE(v, 0, size); return b; };
  const entry = (tag, type, count, value) => Buffer.concat([n(tag, 2), n(type, 2), n(count, 4), Buffer.isBuffer(value) ? value : n(value, 4)]);
  const short = (v) => Buffer.concat([n(v, 2), Buffer.alloc(2)]);
  const main = 8; const gps = main + 2 + 4 * 12 + 4; const next = gps + 2 + 2 * 12 + 4; const data = next + 2 + 12 + 4;
  return Buffer.concat([
    ascii(small ? 'II' : 'MM'), n(42, 2), n(8, 4),
    n(4, 2), entry(0x010f, 2, 6, data), entry(0x0112, 3, 1, short(6)), entry(0x8825, 4, 1, gps), entry(0x9003, 2, 20, data + 6), n(next, 4),
    n(2, 2), entry(1, 2, 2, ascii('N\0\0\0')), entry(2, 5, 3, data + 26), n(0, 4),
    n(1, 2), entry(0x0112, 3, 1, short(8)), n(0, 4),
    ascii('Apple\0'), ascii('2026:12:01 09:30:00\0'), Buffer.concat([37, 1, 33, 1, 5996, 100].map((v) => n(v, 4))),
  ]);
}
const segment = (kind, body) => Buffer.concat([Buffer.from([0xff, kind]), be(body.length + 2, 2), body]);
const XMP = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description xmp:CreatorTool="Editor" exif:GPSLatitude="37,33.9960N" photoshop:City=\'Seoul\' drone-dji:GpsLongitude="+126.9778"><dc:title>창밖</dc:title><Iptc4xmpExt:LocationCreated><rdf:Bag><rdf:li Iptc4xmpExt:City="Jongno"/></rdf:Bag></Iptc4xmpExt:LocationCreated><photoshop:State/></rdf:Description></rdf:RDF></x:xmpmeta>';
const xmp = Buffer.from(XMP);
const iim = (set, value) => Buffer.concat([Buffer.from([0x1c, 2, set]), be(value.length, 2), ascii(value)]);
const irb = () => { const body = Buffer.concat([iim(5, 'Title'), iim(90, 'Seoul'), iim(101, 'Korea'), iim(120, 'Note')]); return Buffer.concat([ascii('Photoshop 3.0\0'), ascii('8BIM'), Buffer.from([4, 4, 0, 0]), be(body.length), body]); };
const START = Buffer.from([0xff, 0xd8]);
const SCAN = Buffer.concat([segment(0xc0, Buffer.from([8, 0, 48, 0, 64, 1, 1, 0x11, 0])), segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), Buffer.from([1, 2, 3, 0xff, 0, 4, 0xff, 0xd9])]);
const photo = (small = false) => Buffer.concat([START, segment(0xe1, Buffer.concat([ascii('Exif\0\0'), exif(small)])), segment(0xe1, Buffer.concat([ascii('http://ns.adobe.com/xap/1.0/\0'), xmp])), segment(0xed, irb()), SCAN]);

const box = (kind, ...body) => { const all = Buffer.concat(body); return Buffer.concat([be(all.length + 8), ascii(kind), all]); };
const SPOT = '+37.5666+126.9778/';
/** 시간마다 위치를 적는 줄이 있는 동영상. 줄의 내용은 mdat 안 두 덩이(셋, 하나) */
function film({ track = 'gpmd', key = '', say = SPOT } = {}) {
  const head = Buffer.concat([box('ftyp', ascii('mp42'), be(0)), box('mdat', ascii('VIDEO'), ascii(say.repeat(3)), ascii('AUDIO'), ascii(say))]);
  const first = head.indexOf('VIDEO');
  const stbl = box('stbl', box('stsd', be(0), be(1), box(track, Buffer.alloc(8), ascii(key))), box('stsz', be(0), be(SPOT.length), be(4)),
    box('stsc', be(0), be(2), be(1), be(3), be(1), be(2), be(1), be(1)), box('stco', be(0), be(2), be(first + 5), be(first + 10 + SPOT.length * 3)));
  const names = ['com.apple.quicktime.make', 'com.apple.quicktime.location.ISO6709', 'com.apple.quicktime.model'];
  const value = (n, s) => { const data = box('data', be(1), be(0), ascii(s)); return Buffer.concat([be(data.length + 8), be(n), data]); };
  return Buffer.concat([head, box('moov', box('mvhd', be(0)), box('trak', box('mdia', box('minf', stbl))),
    box('udta', box('\u00a9xyz', be(18, 2), be(0, 2), ascii(SPOT)), box('\u00a9nam', ascii('제목'))),
    box('meta', box('hdlr', Buffer.alloc(24)), box('keys', be(0), be(3), ...names.map((s) => Buffer.concat([be(s.length + 8), ascii('mdta'), ascii(s)]))), box('ilst', value(1, 'Apple'), value(2, SPOT), value(3, 'iPhone'))))]);
}

test('JPEG: 좌표·도시 이름만 사라지고 길이·찍은 때·방향·제목·그림은 그대로, 다음 목록으로도 이어짐', () => {
  for (const small of [false, true]) {
    const was = photo(small);
    const now = Buffer.from(clearPlace(new Uint8Array(was)));
    assert.equal(now.length, was.length);
    for (const s of ['GPS', 'Gps', 'Seoul', 'Jongno', 'Korea', '37,33', 'LocationCreated', 'State']) assert.ok(!has(now, s), s);
    for (const s of ['Apple', '2026:12:01 09:30:00', 'xmp:CreatorTool="Editor"', '<dc:title>', 'Title', 'Note']) assert.ok(has(now, s), s);
    const at = now.indexOf('Exif') + 6;
    const [n16, n32] = small ? [(i) => now.readUInt16LE(at + i), (i) => now.readUInt32LE(at + i)] : [(i) => now.readUInt16BE(at + i), (i) => now.readUInt32BE(at + i)];
    assert.deepEqual([n16(8), n16(10), n16(22), n16(34)], [3, 0x010f, 0x0112, 0x9003], '남은 칸이 차례대로');
    assert.equal(n16(n32(10 + 36)), 1, '둘째 목록(작은 그림)의 자리도 함께 당김');
    assert.ok(now.subarray(-SCAN.length).equals(SCAN));
    assert.deepEqual(imageDims(now), { w: 48, h: 64 }, '돌려 찍은 사진은 돌려 보임');
  }
});

test('사진 하나에 담긴 다른 사진(HDR 밝기 그림)의 위치도 지움', () => {
  const now = clearPlace(new Uint8Array(Buffer.concat([photo(), photo(true), film()])));
  for (const s of ['GPS', 'Seoul', SPOT]) assert.ok(!has(now, s), s);
});

test('움직이는 사진: 뒤에 숨은 동영상은 떼고 사진만, HDR 밝기 그림은 한 바이트도 바꾸지 않음', () => {
  const flags = ascii('<rdf:RDF><rdf:Description GCamera:MotionPhoto="1" GCamera:MicroVideo="1" GCamera:MotionPhotoVersion="1"/></rdf:RDF>');
  const still = (on) => Buffer.concat([START, segment(0xe1, Buffer.concat([ascii('http://ns.adobe.com/xap/1.0/\0'), on ? flags : Buffer.from(flags.toString().replace(/(Photo|Video)="1"/g, '$1="0"'))])), SCAN]);
  const bright = Buffer.concat([START, segment(0xe1, ascii('http://ns.adobe.com/xap/1.0/\0hdrgm:Version="1.0"')), SCAN]);
  for (const tail of [film(), Buffer.concat([film(), ascii('SEFH....SEFT')]), film().subarray(0, 40)]) {
    const now = Buffer.from(clearPlace(new Uint8Array(Buffer.concat([still(true), bright, tail]))));
    assert.ok(now.equals(Buffer.concat([still(false), bright])), '사진과 밝기 그림만 남고, 동영상이 있다는 표시도 꺼짐');
  }
  const whole = Buffer.concat([still(true), bright]);
  assert.ok(whole.equals(Buffer.from(clearPlace(new Uint8Array(whole)))), '뒤에 동영상이 없으면 그대로');
  // HEIC 는 맨 뒤 상자(mpvd)에 담아요. 뒤에 다른 상자가 있으면 자리만 비워요
  const heic = Buffer.concat([be(24), ascii('ftypheic'), be(0), ascii('mif1heic'), box('mdat', ascii('PIXELS'))]);
  assert.ok(heic.equals(Buffer.from(clearPlace(new Uint8Array(Buffer.concat([heic, box('mpvd', film())]))))));
  const kept = Buffer.from(clearPlace(new Uint8Array(Buffer.concat([heic, box('mpvd', film()), box('sefd', ascii('note'))]))));
  assert.ok(!has(kept, 'mpvd') && !has(kept, 'VIDEO') && has(kept, 'sefd'));
});

test('움직이는 사진: 동영상 안에 사진의 머리와 같은 세 바이트가 우연히 있어도 떼고, 밝기 그림의 위치도 지움', () => {
  const soi = Buffer.from([0xff, 0xd8, 0xff]);
  const plain = Buffer.concat([START, SCAN]);
  for (const mark of [soi, Buffer.concat([soi, Buffer.from([0xe1, 0x7f, 0xff])]), Buffer.concat([soi, Buffer.from([0xda])])]) {
    const tail = Buffer.concat([box('ftyp', ascii('mp42'), be(0)), box('mdat', ascii('VIDEO'), mark, ascii('more'), mark), box('moov', box('udta', box('\u00a9xyz', be(18, 2), be(0, 2), ascii(SPOT))))]);
    assert.ok(plain.equals(Buffer.from(clearPlace(new Uint8Array(Buffer.concat([plain, tail]))))));
    const now = clearPlace(new Uint8Array(Buffer.concat([plain, photo(), tail])));
    assert.equal(now.length, plain.length + photo().length);
    for (const s of ['GPS', 'Seoul', 'VIDEO', SPOT]) assert.ok(!has(now, s), s);
  }
  // 동영상 머리 뒤의 상자 이름을 모르거나 동영상이 잇달아 붙어 있어도
  const odd = Buffer.concat([box('ftyp', ascii('mp42'), be(0)), box('beam', be(0)), film()]);
  assert.ok(plain.equals(Buffer.from(clearPlace(new Uint8Array(Buffer.concat([plain, odd, film()]))))));
});

/** 만진 바이트의 수: 직접 센 것(workDone)과, 배열·글을 통째로 다루는 부름이 훑은 길이. 시계로 재지 않아 바쁜 컴퓨터에서도 같아요 */
function effort(run) {
  let n = 0; const back = [];
  const spy = (on, name, cost) => { const was = on[name]; on[name] = function spied(...args) { const at = this.lastIndex; const got = was.apply(this, args); n += cost(this, args, got, at); return got; }; back.push(() => { on[name] = was; }); };
  const bytes = Object.getPrototypeOf(Uint8Array.prototype);
  spy(bytes, 'indexOf', (b, [, from = 0], got) => (got < 0 ? b.length : got + 1) - from);
  spy(bytes, 'fill', (b, [, from = 0, to = b.length]) => to - from);
  spy(bytes, 'slice', (_b, _args, got) => got.length);
  spy(bytes, 'set', (_b, [from]) => from.length);
  spy(TextDecoder.prototype, 'decode', (_d, [b]) => b?.length || 0);
  spy(RegExp.prototype, 'exec', (_re, [s], got, at) => (got ? got.index + got[0].length : s.length) - at);
  const before = workDone();
  try { run(); } finally { for (const undo of back) undo(); }
  return n + workDone() - before;
}
test('일부러 만든 파일에도 크기의 몇 배만 일함: 적힌 수를 믿지 않고, 다 보지 못하면 남았을 수 있다고 봄', { timeout: 120000 }, () => {
  const soon = (name, was) => { const n = effort(() => placeLeft(clearPlace(new Uint8Array(was)))); assert.ok(n < was.length * 40 + 1e7, `${name}: ${was.length} 바이트에 ${n}`); };
  const film2 = (sizes, runs, spots) => Buffer.concat([box('ftyp', ascii('mp42'), be(0)), box('moov', box('trak', box('mdia', box('minf', box('stbl', box('stsd', be(0), be(1), box('gpmd', Buffer.alloc(8))), box('stsz', ...sizes), box('stsc', ...runs), box('stco', ...spots))))))]);
  for (const n of [1e6, 1e9, 2 ** 32 - 1]) {
    soon(`샘플 ${n}`, film2([be(0), be(1), be(n)], [be(0), be(1), be(1), be(n), be(1)], [be(0), be(1), be(20)]));
    soon(`크기 없는 샘플 ${n}`, film2([be(0), be(0), be(n)], [be(0), be(n), be(1), be(n), be(1)], [be(0), be(n), be(20)]));
  }
  const MB = 1024 * 1024;
  const over = Buffer.alloc(2 * MB); for (let i = 0; i + 4 <= over.length; i += 4) over.writeUInt32BE(8, i);
  soon('같은 곳을 가리키는 조각이 아주 많음', film2([be(0), be(MB), be(2 ** 32 - 1)], [be(0), be(1), be(1), be(2), be(1)], [be(0), be(over.length / 4), over]));
  const many = (s, size = 4 * MB) => Buffer.from(s.repeat(Math.ceil(size / s.length)), 'latin1');
  const loose = (body, end = '') => Buffer.concat([box('ftyp', ascii('heic'), be(0)), box('zzzz', body, ascii(end))]); // 가리지 않고 훑는 자리
  soon('닫지 않은 <rdf:RDF', loose(many('<rdf:RDF ')));
  soon('겹친 <rdf:RDF', loose(many('<rdf:RDF '), '</rdf:RDF>'));
  soon('닫지 않은 도시', loose(ascii('<rdf:RDF>'), many('<a:city>').toString('latin1') + '</rdf:RDF>'));
  soon('이름이 저마다 다른 도시', loose(ascii('<rdf:RDF>'), Array.from({ length: 200000 }, (_, i) => `<a${i}:city>`).join('') + '</rdf:RDF>'));
  soon('끝나지 않는 꼬리표', loose(ascii('<rdf:RDF>'), many('<a:city ').toString('latin1') + '</rdf:RDF>'));
  // TIFF: 모든 칸이 파일 전체를 가리킴, 머리가 아주 많음
  const n16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; }; const n32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); return b; };
  const body = many(' a:gpslatitude="1" ', 2 * MB);
  const dirs = Buffer.concat(Array.from({ length: 16 }, (_, d) => Buffer.concat([n16(1000), ...Array.from({ length: 1000 }, () => Buffer.concat([n16(0x02bc), n16(1), n32(body.length), n32(8)])), n32(8 + body.length + (d + 1) * 12006)])));
  soon('칸마다 전체를 가리키는 TIFF', Buffer.concat([ascii('II'), n16(42), n32(8 + body.length), body, dirs]));
  const heads = Buffer.concat([ascii('II'), n16(42), n32(8), n16(900)]);
  soon('머리가 많은 HEIC', Buffer.concat([be(24), ascii('ftypheic'), be(0), ascii('mif1heic'), Buffer.concat(Array.from({ length: 200000 }, () => heads))]));
  soon('속으로만 들어가는 상자', (() => { const depth = 20000; const b = Buffer.alloc(depth * 8); for (let i = 0; i < depth; i += 1) { b.writeUInt32BE((depth - i) * 8, i * 8); b.write(i === 0 ? 'moov' : i === 1 ? 'trak' : 'mdia', i * 8 + 4, 'latin1'); } return Buffer.concat([box('ftyp', ascii('mp42'), be(0)), b]); })());
  soon('짧은 글이 아주 많음', loose(many('twelve chars\0')));
  soon('두 바이트 글이 아주 많음', loose(many('t\0w\0e\0l\0v\0e\0 \0c\0h\0a\0r\0s\0\0\0')));
  soon('이름만 많음', loose(many('GPS latitude latitude: 3')));
  soon('숫자만 많음', loose(many('+37.56666666')));
  soon('첫 글자만 많음', loose(many('I', 16 * MB)));
  soon('위치 묶음이 아주 많음', Buffer.concat([box('ftyp', ascii('XAVC'), be(0)), box('meta', be(0), box('hdlr', Buffer.alloc(24)), box('xml ', be(0), many('<Group GPS')))]));
  soon('조각이 아주 많은 JPEG', Buffer.concat([START, ...Array.from({ length: 200000 }, () => segment(0xe1, Buffer.concat([ascii('Exif\0\0'), ascii('x')]))), SCAN]));
  soon('자막이 아주 많음', (() => { const n = 400000; const sizes = Buffer.alloc(n * 4); for (let i = 0; i < n; i += 1) sizes.writeUInt32BE(30, i * 4); return Buffer.concat([box('ftyp', ascii('mp42'), be(0)), box('mdat', many('GPS (126.9778, 37.5666, 15) ab', n * 4)), box('moov', box('trak', box('mdia', box('minf', box('stbl', box('stsd', be(0), be(1), box('tx3g', Buffer.alloc(8))), box('stsz', be(0), be(0), be(n), sizes), box('stsc', be(0), be(1), be(1), be(n), be(1)), box('stco', be(0), be(1), be(24)))))))]); })());
  soon('사진 머리가 많은 JPEG', Buffer.concat([START, SCAN, many('\xff\xd8\xff\xe1\x00\x02', 4 * MB)]));
});

/** GPS 목록이 든 작은 TIFF. root: 첫 목록이 곧 위치(CR3 의 CMT4), inner: EXIF 목록 안(0x8769), first: 첫 목록의 자리, magic: 카메라 원본의 다른 머리 */
const LAT = [37, 1, 33, 1, 5996, 100];
function tiff({ magic = 'II*\0', root = false, inner = false, first = 8, small = true } = {}) {
  const n = (v, size) => { const b = Buffer.alloc(size); if (small) b.writeUIntLE(v, 0, size); else b.writeUIntBE(v, 0, size); return b; };
  const e = (tag, type, count, value) => Buffer.concat([n(tag, 2), n(type, 2), n(count, 4), Buffer.isBuffer(value) ? value : n(value, 4)]);
  const gps = (at) => Buffer.concat([n(2, 2), e(1, 2, 2, ascii('N\0\0\0')), e(2, 5, 3, at + 30), n(0, 4), ...LAT.map((v) => n(v, 4))]);
  const head = Buffer.concat([ascii(magic), n(first, 4), Buffer.alloc(first - 8)]);
  if (root) return Buffer.concat([head, gps(first)]);
  const list = (tag, to) => Buffer.concat([n(2, 2), e(0x0112, 3, 1, Buffer.concat([n(6, 2), Buffer.alloc(2)])), e(tag, 4, 1, to), n(0, 4)]);
  return inner ? Buffer.concat([head, list(0x8769, first + 30), list(0x8825, first + 60), gps(first + 60)]) : Buffer.concat([head, list(0x8825, first + 30), gps(first + 30)]);
}
const lat = (small = true) => Buffer.concat(LAT.map((v) => { const b = Buffer.alloc(4); if (small) b.writeUInt32LE(v); else b.writeUInt32BE(v); return b; }));
const jpg = (...parts) => Buffer.concat([START, ...parts, SCAN]);
const exifPart = (body) => segment(0xe1, Buffer.concat([ascii('Exif\0\0'), body]));
/** 빼고 나면 leaks 가 없고 stay 는 남고, 길이는 그대로 */
function cleaned(name, was, leaks, stay = []) {
  for (const v of leaks) assert.ok(was.includes(v), `${name}: 견본`);
  const now = Buffer.from(clearPlace(new Uint8Array(was)));
  assert.equal(now.length, was.length, name);
  for (const v of leaks) assert.ok(!now.includes(v), `${name}: ${v}`);
  for (const v of stay) assert.ok(now.includes(v), `${name}: ${v} 남음`);
  assert.equal(placeLeft(now), false, `${name}: 다시 읽어도 없음`);
  return now;
}

test('JPEG 의 드문 자리: EXIF 목록 안의 위치, 사이에 낀 0, 나뉜 EXIF·XMP, 내용 증명(C2PA), 설명', () => {
  for (const small of [true, false]) cleaned('0x8769 안', jpg(exifPart(tiff({ inner: true, small, magic: small ? 'II*\0' : 'MM\0*' }))), [lat(small)]);
  cleaned('조각 사이의 0', jpg(segment(0xe0, ascii('JFIF\0')), Buffer.from([0, 0]), exifPart(tiff())), [lat()]);
  const t = tiff();
  for (const cut of [12, 40, 60]) cleaned(`두 조각 EXIF ${cut}`, jpg(exifPart(t.subarray(0, cut)), exifPart(t.subarray(cut))), [lat().subarray(cut > 40 ? 0 : 12, cut > 40 ? 4 : 24)].filter((v) => v.some((x) => x)));
  const long = '<x:xmpmeta><rdf:RDF><rdf:Description exif:GPSLatitude="37,33.9960N" photoshop:City="SeoulCity" dc:keep="KEEP"/></rdf:RDF></x:xmpmeta>';
  const part = (text, at) => segment(0xe1, Buffer.concat([ascii('http://ns.adobe.com/xmp/extension/\0'), ascii('A'.repeat(32)), be(long.length), be(at), ascii(text)]));
  for (const cut of [long.indexOf('GPSLat') + 3, long.indexOf('33.9960') + 3, long.indexOf('SeoulCity') + 4]) {
    for (const order of [[0, 1], [1, 0]]) {
      const two = [part(long.slice(0, cut), 0), part(long.slice(cut), cut)];
      const now = cleaned(`나뉜 XMP ${cut}`, jpg(...order.map((i) => two[i])), [], ['KEEP']);
      for (const v of ['37,33', '9960N', '960N', 'SeoulCity', 'Seou', 'lCity']) assert.ok(!has(now, v), `${cut} ${v}`);
    }
  }
  cleaned('C2PA', jpg(segment(0xeb, ascii('JP\0\0\0\0\0\0jumb....stds.exif {"EXIF:GPSLatitude":"37,33.'  )), segment(0xeb, ascii('JP\0\0\0\0\0\0jumb....9960N","EXIF:Make":"x"}'))), [ascii('37,33')]);
  for (const v of ['GPSLatitude=37.5666', 'GPS Latitude : 37.5666', 'latitude: 37 deg 33\' 59.96"', 'Location +37.5666+126.9778/', '$GPRMC,093000,A,3733.996,N,12658.668,E,0,0,011226']) cleaned(v, jpg(segment(0xfe, ascii(`note ${v}`))), [ascii(v.slice(-8))], ['note']);
  for (const wide of [Buffer.from('note GPSLatitude: 37.5666', 'utf16le'), Buffer.from('note GPSLatitude: 37.5666', 'utf16le').swap16()]) cleaned('UTF-16', jpg(segment(0xfe, wide)), [wide.subarray(-12)], [wide.subarray(0, 8)]);
});

test('HEIC·카메라 원본·JPEG XL·PSD·AVI: 자리를 가리지 않고 찾음', () => {
  const heic = (body) => Buffer.concat([be(24), ascii('ftypheic'), be(0), ascii('mif1heic'), body]);
  cleaned('HEIC 첫 목록이 뒤에', heic(box('mdat', be(0), tiff({ first: 16 }), ascii('PIXELS'))), [lat()], ['PIXELS']);
  const cmt4 = Buffer.concat([box('ftyp', ascii('crx '), be(1), ascii('crx isom')), box('moov', box('uuid', Buffer.alloc(16), box('CMT1', exif(true)), box('CMT4', tiff({ root: true })))), box('mdat', ascii('RAW'))]);
  cleaned('CR3', cmt4, [lat()], ['2026:12:01', 'RAW']);
  cleaned('RAF', Buffer.concat([ascii('FUJIFILMCCD-RAW 0201'), Buffer.alloc(100), jpg(exifPart(tiff()))]), [lat()]);
  for (const magic of ['IIRO', 'IIRS', 'MMOR', 'IIU\0']) cleaned(magic, tiff({ magic, small: magic[0] === 'I' }), [lat(magic[0] === 'I')]);
  cleaned('카메라 원본 안의 미리보기', Buffer.concat([exif(true), jpg(exifPart(tiff({ inner: true })))]), [lat()]);
  const jxl = (...b) => Buffer.concat([be(12), ascii('JXL \r\n\x87\n'), box('ftyp', ascii('jxl '), be(0), ascii('jxl ')), ...b, box('jxlc', ascii('PIXELS'))]);
  cleaned('JPEG XL', jxl(box('Exif', be(0), tiff()), box('xml ', xmp)), [lat(), 'Seoul'], ['PIXELS', '<dc:title>']);
  cleaned('JPEG XL 눌러 담은 칸', jxl(box('brob', ascii('Exif'), ascii('SQUEEZED'))), [ascii('SQUEEZED')], ['PIXELS']);
  const res = irb().subarray(14); const xres = Buffer.concat([ascii('8BIM'), Buffer.from([4, 0x24, 0, 0]), be(xmp.length), xmp, Buffer.alloc(xmp.length & 1)]);
  cleaned('PSD', Buffer.concat([ascii('8BPS\0\x01'), Buffer.alloc(20), be(0), be(res.length + xres.length), res, xres, ascii('PIXELS')]), ['Seoul', '37,33'], ['Title', 'PIXELS']);
  cleaned('AVI', Buffer.concat([ascii('RIFF\x10\0\0\0AVI '), xmp, tiff(), ascii('PIXELS')]), ['37,33', lat()], ['PIXELS']);
});

test('드론·캠코더·WebM: 시간마다 적는 줄, 자막 속 좌표, Sony 의 설명, 이름표', () => {
  for (const track of ['djmd', 'dbgi', 'rtmd']) cleaned(track, film({ track }), [ascii(SPOT)], ['VIDEO', 'AUDIO']);
  // 자막은 좌표가 적힌 줄만 빼요
  const words = (say) => { const head = Buffer.concat([box('ftyp', ascii('mp42'), be(0)), box('mdat', ascii(say), ascii('VIDEO'))]); return Buffer.concat([head, box('moov', box('mvhd', be(0)), box('trak', box('mdia', box('hdlr', be(0), be(0), ascii('sbtl')), box('minf', box('stbl', box('stsd', be(0), be(1), box('tx3g', Buffer.alloc(8))), box('stsz', be(0), be(say.length), be(1)), box('stsc', be(0), be(1), be(1), be(1), be(1)), box('stco', be(0), be(1), be(head.indexOf(ascii(say)))))))))]); };
  for (const say of ['HOME(126.9778,37.5666) 2026.12.01 GPS(126.9778,37.5666,15)', '[iso: 100] [latitude: 37.566600] [longitude: 126.977800]', '[latitude : 37.56] [longtitude : 126.97]', 'F/2.8, SS 100, GPS (126.9778, 37.5666, 15), D 20m']) assert.ok(!has(cleaned(say, words(say), [ascii(say)], ['VIDEO']), 'trak'));
  const talk = words('안녕하세요 3.5점 GPS가 뭐예요');
  assert.ok(talk.equals(Buffer.from(clearPlace(new Uint8Array(talk)))), '보통 자막은 그대로');
  const sony = '<Group name="ExifGPS"><Item name="LatitudeRef" value="N"/><Item name="Latitude" value="37:33:59.96"/><Item name="Longitude" value="126:58:40.1"/></Group><Device modelName="ILCE"/>';
  const meta = box('meta', be(0), box('hdlr', Buffer.alloc(24)), box('xml ', be(0), ascii(sony)));
  const head = box('ftyp', ascii('XAVC'), be(0));
  cleaned('Sony 안쪽', Buffer.concat([head, box('moov', box('mvhd', be(0)), meta)]), ['37:33:59.96', '126:58:40.1'], ['ILCE']);
  cleaned('Sony 바깥', Buffer.concat([head, box('moov', box('mvhd', be(0))), meta]), ['37:33:59.96'], ['ILCE']);
  for (const [first, kind] of [[box('pnot', Buffer.alloc(12)), 'pnot'], [box('styp', ascii('msdh'), be(0)), 'styp'], [box('sidx', Buffer.alloc(12)), 'sidx']]) cleaned(kind, Buffer.concat([first, film()]), [ascii(SPOT)], ['iPhone']);
  cleaned('WebM', Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), ascii(`webm TITLE my LOCATION ${SPOT} VIDEO`)]), [ascii('37.5666')], ['TITLE my', 'VIDEO']);
  cleaned('영상 머리 안의 EXIF(캐논)', Buffer.concat([head, box('moov', box('udta', box('CNTH', jpg(exifPart(tiff())))))]), [lat()]);
});

test('다시 읽기(placeLeft): 빼지 못한 좌표가 있으면 알고, 사진·동영상이 아니거나 좌표가 없으면 아니라고 함', () => {
  const big = Buffer.concat([ascii('II+\0'), Buffer.from([8, 0, 0, 0, 16, 0, 0, 0, 0, 0, 0, 0]), Buffer.from([1, 0, 0, 0, 0, 0, 0, 0]), Buffer.from([0x25, 0x88, 4, 0, 1, 0, 0, 0, 0, 0, 0, 0, 52, 0, 0, 0, 0, 0, 0, 0]), Buffer.alloc(8),
    Buffer.from([1, 0, 0, 0, 0, 0, 0, 0]), Buffer.from([2, 0, 5, 0, 3, 0, 0, 0, 0, 0, 0, 0, 88, 0, 0, 0, 0, 0, 0, 0]), Buffer.alloc(8), lat()]);
  // 조각난 동영상은 시간마다 적은 것이 다른 상자에 흩어져 있어 빼지 못함
  const split = Buffer.concat([box('ftyp', ascii('iso5'), be(0)), box('moov', box('trak', box('mdia', box('minf', box('stbl', box('stsd', be(0), be(1), box('gpmd', Buffer.alloc(8))), box('stsz', be(0), be(0), be(0)), box('stsc', be(0), be(0)), box('stco', be(0), be(0))))))), box('moof', be(0)), box('mdat', ascii('GPS5'))]);
  for (const [name, was] of [['BigTIFF', big], ['조각난 동영상', split]]) assert.equal(placeLeft(clearPlace(new Uint8Array(was))), true, name);
  for (const was of [photo(), film(), Buffer.concat([ascii('PK\x03\x04'), photo()]), Buffer.from('GPSLatitude: 37.5666'), Buffer.alloc(0)]) assert.equal(placeLeft(clearPlace(new Uint8Array(was))), false);
  assert.equal(placeLeft(new Uint8Array(photo())), true, '빼기 전에는 있음');
});

test('HEIC: 어디에 적혀 있든 찾아 지우고 길이와 그 밖의 값은 그대로', () => {
  const was = Buffer.concat([be(24), ascii('ftypheic'), be(0), ascii('mif1heic'), exif(true), ascii('PIXELS'), xmp]);
  const now = clearPlace(new Uint8Array(was));
  assert.equal(now.length, was.length);
  for (const s of ['GPS', 'Seoul', 'Jongno']) assert.ok(!has(now, s), s);
  for (const s of ['PIXELS', '<dc:title>']) assert.ok(has(now, s), s);
});

test('짜임을 따라갈 수 없는 GIF 는 어디가 그림인지 몰라 한 바이트도 바꾸지 않고, 남았으니 물음', () => {
  const was = Buffer.concat([ascii('GIF89a'), xmp, ascii('PIXELS GPSLatitude: 37.5666')]);
  const b = clearPlace(new Uint8Array(was));
  assert.ok(was.equals(Buffer.from(b)));
  assert.equal(placeLeft(b), true);
});

test('PNG: 눌러 담은 XMP·옮겨 온 꾸러미는 빼고, 고친 조각은 검사 값도 맞음', () => {
  const crc = (b) => { let c = ~0; for (const v of b) { c ^= v; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; } return ~c >>> 0; };
  const part = (kind, body) => { const b = Buffer.concat([ascii(kind), body]); return Buffer.concat([be(body.length), b, be(crc(b))]); };
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]);
  const [ihdr, idat, note, iend] = [part('IHDR', Buffer.concat([be(64), be(48), Buffer.from([8, 2, 0, 0, 0])])), part('IDAT', ascii('PIXELS')), part('tEXt', ascii('Title\0hello')), part('IEND', Buffer.alloc(0))];
  const was = Buffer.concat([sig, ihdr, part('eXIf', exif(false)), part('iTXt', Buffer.concat([ascii('XML:com.adobe.xmp\0\0\0\0\0'), xmp])), part('zTXt', ascii('Raw profile type exif\0\0x')), part('tEXt', ascii('Raw profile type APP1\0\ngeneric\n45786966')), part('zTXt', ascii('Raw profile type icc\0\0color')),
    part('iTXt', ascii('XML:com.adobe.xmp\0\x01\0\0\0zz')), note, idat, iend]);
  const now = Buffer.from(clearPlace(new Uint8Array(was)));
  assert.ok(has(now, 'Raw profile type icc'), '색 정보는 둠');
  for (const s of ['GPS', 'Seoul', 'type exif', 'type APP1', '\0zz']) assert.ok(!has(now, s), s);
  const kinds = [];
  for (let i = 8; i < now.length;) { const size = now.readUInt32BE(i); kinds.push(now.toString('latin1', i + 4, i + 8)); assert.equal(now.readUInt32BE(i + 8 + size), crc(now.subarray(i + 4, i + 8 + size))); i += 12 + size; }
  assert.deepEqual(kinds, ['IHDR', 'eXIf', 'iTXt', 'zTXt', 'tEXt', 'IDAT', 'IEND']);
  const plain = new Uint8Array(Buffer.concat([sig, ihdr, note, idat, iend]));
  assert.equal(clearPlace(plain), plain, '뺄 것이 없으면 새로 만들지 않음');
});

test('동영상: 머리의 위치 값과 시간마다 적는 줄(GoPro·iPhone)을 지우고, 다른 값·그림·소리·길이는 그대로', () => {
  for (const o of [{}, { track: 'camm' }, { track: 'mebx', key: 'mdtacom.apple.quicktime.location.ISO6709' }]) {
    const was = film(o);
    const now = Buffer.from(clearPlace(new Uint8Array(was)));
    assert.equal(now.length, was.length);
    assert.ok(!has(now, SPOT) && !has(now, '37.5666'));
    for (const s of ['VIDEO', 'AUDIO', 'Apple', 'iPhone', '\u00a9nam']) assert.ok(has(now, s), s);
    assert.ok(!has(now, 'trak'), '빈 줄이 남지 않음');
  }
  const other = film({ track: 'mebx', key: 'mdtacom.apple.quicktime.video-orientation', say: 'orientation 90 deg' });
  const now = Buffer.from(clearPlace(new Uint8Array(other)));
  assert.ok(has(now, 'trak') && has(now, 'VIDEOorientation 90 deg'), '위치가 아닌 줄은 두어요');
});

test('사진·동영상이 아닌 것(압축 파일·문서·글)은 안에 무엇이 있든 그대로, 위치가 없는 사진도 그대로', () => {
  for (const head of ['PK\x03\x04', '%PDF-1.7', '메모 ', '{"GPSLatitude":']) {
    const was = Buffer.concat([Buffer.from(head), photo(), xmp]);
    const now = new Uint8Array(was);
    assert.equal(clearPlace(now), now);
    assert.ok(was.equals(Buffer.from(now)), head);
  }
  const bare = Buffer.concat([START, SCAN]);
  assert.ok(bare.equals(Buffer.from(clearPlace(new Uint8Array(bare)))));
});

test('잘리거나 깨진 파일에서도 멈추거나 오류를 내지 않음', () => {
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed % n; };
  for (const whole of [photo(), film(), film({ track: 'mebx', key: 'location' }), Buffer.concat([be(24), ascii('ftypheic'), be(0), exif(true), xmp]), exif(true), Buffer.concat([photo(), film()])]) {
    for (let k = 0; k < 300; k += 1) {
      const b = new Uint8Array(whole.subarray(0, k % 3 ? whole.length : rnd(whole.length)));
      for (let i = 0; i < 6 && b.length > 12; i += 1) b[12 + rnd(b.length - 12)] = rnd(256);
      const size = b.length;
      assert.ok(clearPlace(b).length <= size);
    }
  }
});

test('채널·DM·스레드: 잠가 올리는 사진에 위치가 없고, 받은 쪽의 바이트는 고치지 않음', async () => {
  let sent = null;
  const content = new Content({ api: async () => ({}), upload: async (path, bytes) => { sent = bytes; return { file: { id: 'p1' } }; } });
  const was = photo();
  const bytes = new Uint8Array(was).buffer;
  await content.uploadFile(7, bytes, { name: 'IMG_1.jpg', mime: 'image/jpeg' });
  const got = decryptBytes(content.files.get('p1').key, sent, { roomId: 7, kind: KIND.file, keyVersion: 1 });
  assert.ok(!has(got, 'GPS') && !has(got, 'Seoul') && has(got, '2026:12:01'));
  assert.ok(was.equals(Buffer.from(bytes)));
});

/** 좌표를 찾을 수는 있지만 뺄 줄 모르는 파일(BigTIFF) */
const stuck = () => Buffer.concat([ascii('II+\0'), Buffer.from([8, 0, 0, 0, 16, 0, 0, 0, 0, 0, 0, 0]), Buffer.from([1, 0, 2, 0, 2, 0, 0, 0, 78, 0, 0, 0]), Buffer.from([2, 0, 5, 0, 3, 0, 0, 0, 0, 0, 0, 0, 88, 0, 0, 0, 0, 0, 0, 0]), lat()]);

test('빼도 위치가 남은 파일만 보내기 전에 한 번 묻고, 아니라고 하면 올리지 않음', async () => {
  const asked = []; let yes = false; let ups = 0; let down = false;
  const content = new Content({ api: async () => ({}), askPlace: async ({ names }) => { asked.push(...names); return yes; }, upload: async () => { if (down) throw new Error('오프라인'); ups += 1; return { file: { id: `f${ups}` } }; } });
  const uploadId = '0b5d0c7e-1f4e-4a55-9c43-3b8b9f1d2a11';
  const send = (bytes, name) => content.uploadFile(7, bytes, { name, mime: 'image/tiff', uploadId });
  await send(photo(), 'a.jpg');
  await send(Buffer.from('GPSLatitude: 37.5666'), 'a.txt');
  assert.deepEqual([asked, ups], [[], 2], '뺐거나 사진이 아니면 묻지 않음');
  await assert.rejects(send(stuck(), 'b.tif'), (e) => e.code === 'cancelled' && e.place === true);
  assert.deepEqual([asked, ups, content.uploadDrafts.size], [['b.tif'], 2, 0]);
  yes = true; down = true;
  await assert.rejects(send(stuck(), 'b.tif'), /오프라인/);
  down = false;
  await send(stuck(), 'b.tif');
  assert.deepEqual([asked.length, ups], [2, 3], '그대로 보낸다고 한 파일을 다시 보낼 때는 또 묻지 않음');
  content.forget();
  await send(stuck(), 'b.tif');
  assert.equal(asked.length, 3, '로그아웃하면 잊음');
});

test('폰이 에이전트에 붙이기 전에 보는 것(placeStays): 빼도 남는 사진만', async () => {
  const see = (...parts) => placeStays(new Blob(parts));
  assert.deepEqual([await see(stuck()), await see(photo()), await see('GPSLatitude: 37.5666'), await see()], [true, false, false, false]);
});

/** 위치 칸이 그림 안을 가리키는 TIFF: 그림을 고칠 수 없어 "모른다"가 되는 파일. 파일로 저장했다가 다시 읽으면 알 수 없음 */
function hidden() {
  const row = (tag, type, count, value) => { const b = Buffer.alloc(12); b.writeUInt16LE(tag, 0); b.writeUInt16LE(type, 2); b.writeUInt32LE(count, 4); b.writeUInt32LE(value, 8); return b; };
  const n = (v) => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; };
  const at = 8 + 2 + 3 * 12 + 4; // 그림이 시작하는 자리이면서 위치 칸의 자리
  const gps = Buffer.concat([n(2), row(1, 2, 2, 78), row(2, 5, 3, at + 30), Buffer.alloc(4 + 24, 1)]);
  return Buffer.concat([ascii('II*\0'), Buffer.from([8, 0, 0, 0]), n(3), row(273, 4, 1, at), row(279, 4, 1, gps.length), row(0x8825, 4, 1, at), Buffer.alloc(4), gps]);
}
test('"다 보지 못했다"는 답은 저장한 파일을 다시 읽어도 사라지지 않게 함께 돌려줌', async () => {
  const was = hidden();
  const { bytes, left } = placeOut(new Uint8Array(was));
  assert.ok(left && Buffer.from(bytes).equals(was));
  assert.deepEqual([placeLeft(new Uint8Array(was)), placeLeft(bytes.slice())], [false, false], '견본: 다시 읽기만 해서는 모름');
  assert.equal(await placeStays(new Blob([was])), true, '폰이 붙이기 전에 보는 것');
  assert.equal((await placelessBlob(new Blob([was]))).left, true, '기기에 남길 때');
  const files = new AiFiles(join(mkdtempSync(join(tmpdir(), 'placeless-')), 'ai'));
  files.setScope('https://a.test', 1);
  const seen = (rec) => files.staged.get(rec.id).placeOk; // null: 남았는데 물은 적 없음(묻기 전에는 남겨 두지 않음)
  assert.deepEqual([files.stage(7, { name: 'b.tif', bytes: was }), files.stage(7, { name: 'a.jpg', bytes: photo() }), files.stage(7, { name: 'a.txt', bytes: ascii('GPSLatitude: 37.5666') })].map(seen), [null, '', ''], '에이전트에 붙일 때');
  assert.match(readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8'), /if \(!path \|\| placeOk === null\) return;\n\s*const bytes = await readFile\(path\);\n\s*still\(\);\n\s*await fileKeep\.put\(/);
});

test('에이전트: 붙이거나 끌어다 놓은 것, 파일 고르기 창에서 고른 것 모두 위치가 없고 고른 파일은 그대로', () => {
  const dir = mkdtempSync(join(tmpdir(), 'placeless-'));
  const files = new AiFiles(join(dir, 'ai'));
  files.setScope('https://a.test', 1);
  const path = join(dir, 'IMG_2.jpg');
  writeFileSync(path, photo());
  const zip = Buffer.concat([ascii('PK\x03\x04'), photo()]);
  for (const rec of [files.stage(7, { name: 'IMG_1.jpg', bytes: new Uint8Array(photo()).buffer }), files.stage(7, { name: 'IMG_2.jpg', bytes: readFileSync(path) })]) {
    const got = readFileSync(files.staged.get(rec.id).path);
    assert.ok(!has(got, 'GPS') && !has(got, 'Seoul') && has(got, '2026:12:01'));
    assert.equal(rec.size, got.length);
  }
  assert.ok(readFileSync(path).equals(photo()));
  assert.ok(readFileSync(files.staged.get(files.stage(7, { name: 'a.zip', bytes: zip }).id).path).equals(zip), '압축 파일은 그대로');
});

test('에이전트에 붙이는 파일이 너무 크면 베끼거나 위치를 찾기 전에 거절', (t) => {
  const files = new AiFiles(join(mkdtempSync(join(tmpdir(), 'placeless-')), 'ai'));
  files.setScope('https://a.test', 1);
  const big = new Uint8Array(20 * 1024 * 1024 + 1);
  const copies = t.mock.method(Uint8Array.prototype, 'slice');
  for (const bytes of [big, big.buffer]) assert.throws(() => files.stage(7, { name: 'big.mov', bytes }), /big\.mov/);
  assert.equal(copies.mock.callCount(), 0);
});

test('폰이 조각내 보내는 파일(placelessBlob): 사진만 고치고, 그 밖의 파일은 읽지 않고 그대로', async () => {
  const now = await placelessBlob(new Blob([photo()], { type: 'image/jpeg' }));
  assert.deepEqual([now.blob.type, now.left], ['image/jpeg', false]);
  assert.ok(!has(new Uint8Array(await now.blob.arrayBuffer()), 'GPS'));
  const doc = new Blob(['%PDF-1.7 ', photo()]);
  assert.deepEqual([(await placelessBlob(doc)).blob === doc, (await placelessBlob(doc)).left], [true, false]);
  assert.equal((await placelessBlob(new Blob([]))).blob.size, 0);
  assert.deepEqual([await mayTellPlace(new Blob([photo()])), await mayTellPlace(doc), await mayTellPlace(new Blob([]))], [true, false, false]);
});

test('개선 요청에 붙이는 사진·동영상도 위치를 빼고, 내 Mac 에 저장할 때는 그대로', () => {
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  assert.match(main, /const \{ bytes: plain \} = await content\.checkPlace\(bytes, \{ name, later: true \}\);\n  const out = await conn\.feedbackUpload\(id, plain, name\);/);
  assert.match(main, /writeFileSync\(path, bytes, \{ mode: 0o600 \}\)/);
});

// 사진·동영상에 적힌 찍은 자리(위치)를 보내기 전에 지워요: 좌표(EXIF·XMP·동영상 머리·시간마다 적는 줄)와 도시·장소 이름(IPTC·XMP).
// 채널·DM·스레드(content.mjs uploadFile)와 에이전트(Mac aiFiles.mjs, 폰 AiParts)가 함께 써요. 찍은 때·방향·카메라 정보는 남겨요.
// 그림·소리는 건드리지 않고 적힌 자리만 비워요. 파일 길이를 바꾸면 뒤쪽 자리 번호가 어긋나는 형식이 많아(HEIC·동영상·HDR 사진) 같은 길이로 비우고, PNG 만 조각을 빼요.
// 형식마다 정해진 자리를 먼저 보고, 그다음 파일 전체에서 EXIF·XMP·좌표로 읽히는 글을 찾아 비워요. 남은 것이 있는지는 placeLeft 가 다른 방법으로 다시 읽어요.
// 압축 파일·문서 안의 사진은 보지 않아요(원본 그대로가 필요할 수 있어서).
// 그림·소리 자료가 있는 자리(pictureData.mjs)는 읽지도 고치지도 않아요. 위치 말고는 한 바이트도 달라지지 않게.
import { sniffImageBytes } from './imageBytes.mjs';
import { DASH, SOI, TIRED, boxes, codes, dashes, dataOf, find, gifParts, le32, limit, merged, outside, overlaps, samples, segments, spend, starts, tablesOf, text, timed, u16, u32 } from './pictureData.mjs';

/** 여러 조각에 나뉘어 담긴 것을 이어서 고친 뒤 제자리에 돌려놓음 */
function joined(b, parts, fix) {
  if (parts.length < 2) { for (const [from, to] of parts) fix(b, from, to); return; }
  const size = parts.reduce((n, [from, to]) => n + to - from, 0);
  spend(size);
  const all = new Uint8Array(size);
  let w = 0;
  for (const [from, to] of parts) { all.set(b.subarray(from, to), w); w += to - from; }
  try { apart(() => fix(all, 0, size)); } finally {
    w = 0;
    for (const [from, to] of parts) { b.set(all.subarray(w, w + to - from), from); w += to - from; }
  }
}

let keep = []; // 지금 보는 파일의 그림·소리 자리
let gaps = []; // 그 밖의, 자리를 가리지 않고 찾아 고쳐도 되는 곳
let doubt = false; // 끝까지 보지 못했거나, 적힌 자리가 그림 안을 가리켜 손대지 않은 것이 있음
/** 고쳐도 되는 자리인지. 적힌 자리가 그림·소리 안이면 고치지 않고 남겨 두어 묻게 해요 */
const mine = (from, to) => { if (!overlaps(keep, from, to)) return true; doubt = true; return false; };
/** 파일의 바이트가 아닌 사본을 고칠 때는 자리를 견주지 않음 */
function apart(run) { const was = keep; keep = []; try { return run(); } finally { keep = was; } }

// ---------- 좌표로 읽히는 글

const GAP = String.raw`(?:\s{0,2}(?:deg|\u00c2?\u00b0|[.,:;'"/])\s{0,2}|\s{1,2})`;
const SPOTS = new RegExp([
  String.raw`[+-]\d{2,6}\.\d{2,12}[+-]\d{3,7}\.\d{2,12}(?:[+-]\d{1,6}(?:\.\d{1,6})?)?\/?`, // +37.5666+126.9778/
  String.raw`(?:gps[\w ]{0,3}l(?:at|on)\w{0,12}|(?:lat|longt?)itude\w{0,6})[^\w+-]{0,12}(?:value[^\w+-]{1,4})?[NSEW+-]?\s?\d{1,3}(?:${GAP}\d{1,12}){1,6}(?:\s?[NSEW]\b)?`, // 이름과 값
  String.raw`(?:GPS|HOME)\s{0,2}\(\s{0,2}-?\d{1,3}\.\d{1,12}\s{0,2},\s{0,2}-?\d{1,3}\.\d{1,12}[^)\n]{0,24}\)?`, // 드론의 자막
  String.raw`\$G[PNABL](?:GGA|RMC|GLL),[\x20-\x7e]{10,120}`, // GPS 부품이 주는 줄(NMEA)
].join('|'), 'gi');
const SAID = new Uint8Array(256).map((_, c) => +((c >= 32 && c < 127) || [9, 10, 13, 0xb0, 0xc2].includes(c)));
/** 글로 읽히는 곳(열두 글자부터)마다 좌표를 찾음. 한 글자를 두 바이트로 적은 글(UTF-16)도. each(시작, 글자 수, 글자 사이) */
function spots(b, each, from = 0, to = b.length) {
  const look = (all, at, step) => { spend(200 + all.length); for (const m of all.matchAll(SPOTS)) each(at + m.index * step, m[0].length, step); };
  for (let i = from; i < to;) {
    if (!SAID[b[i]]) { i += 1; continue; }
    const at = i;
    while (i < to && SAID[b[i]]) i += 1;
    if (i - at >= 12) { look(text(b, at, i), at, 1); continue; }
    if (i >= to || b[i] !== 0) continue;
    let z = i - 1;
    while (z + 1 < to && SAID[b[z]] && b[z + 1] === 0) z += 2;
    if (z - i >= 24) { look(text(b, i - 1, z).replaceAll('\0', ''), i - 1, 2); i = z; }
  }
}
function silence(b, from, to) {
  let hit = false;
  spots(b, (at, n, step) => { hit = true; for (let k = 0; k < n; k += 1) b[at + k * step] = 32; }, from, to);
  return hit;
}

// ---------- 적힌 자리마다

/** XMP(글): 위치·도시·장소 항목을 빈칸으로. 항목이 닫히지 않은 글이면 이 칸을 통째로 비움 */
const NAME = '[\\w.-]+:(?:gps\\w*|city|state|country\\w*|provincestate|sub-?location|worldregion|(?:shot)?location\\w*|lat|long|coverage)';
const ITEM = new RegExp(`^${NAME}$`, 'i');
const MARKS = new RegExp(`(?<=\\s)${NAME}\\s*=\\s*(?:"[^"]*"|'[^']*')`, 'gi');
function xmp(b, from, to) {
  spend(to - from);
  const all = text(b, from, to);
  let hit = false;
  const blank = (at, end) => { b.fill(32, from + at, from + end); hit = true; };
  for (const m of all.matchAll(MARKS)) blank(m.index, m.index + m[0].length);
  let open = null; // 지우는 중인 항목
  for (let i = all.indexOf('<'); i >= 0; i = all.indexOf('<', i)) {
    const end = all.indexOf('>', i) + 1;
    if (!end) break;
    const [, close, name] = /^<(\/?)([^\s/>]{1,80})/.exec(all.slice(i, Math.min(end, i + 90))) || [];
    if (open && name === open.name) {
      if (close) open.deep -= 1;
      else if (all[end - 2] !== '/') open.deep += 1;
      if (!open.deep) { blank(open.at, end); open = null; }
    } else if (!open && !close && name && ITEM.test(name)) {
      if (all[end - 2] === '/') blank(i, end);
      else open = { name, at: i, deep: 1 };
    }
    i = end;
  }
  if (open || /gps_?l(?:at|ong)/i.test(hit ? text(b, from, to) : all)) blank(0, all.length); // 닫지 않았거나 모르는 모양으로 적힌 것
  return hit;
}
/** 파일 안의 XMP 를 모두(어디에 있는지 적어 두지 않는 형식) */
const RDF = [codes('<rdf:RDF'), codes('</rdf:RDF>')];
function packets(b, from = 0, to = b.length) {
  for (let i = find(b, RDF[0], from, to); i >= 0;) {
    const end = find(b, RDF[1], i, to);
    if (end < 0) return;
    xmp(b, i, end);
    i = find(b, RDF[0], end, to);
  }
}

/** IPTC(편집·통신사 앱): 2:26·27 장소, 2:90 도시, 2:92 동네, 2:95 시·도, 2:100·101 나라. 남는 것을 앞으로 당기고 뒤를 비움 */
const IPTC = new Set([26, 27, 90, 92, 95, 100, 101]);
function iptc(b, from, to) {
  spend(to - from);
  let w = from;
  let i = from;
  while (i + 5 <= to && b[i] === 0x1c) {
    const end = i + 5 + u16(b, i + 3);
    if (end > to) break;
    if (!(b[i + 1] === 2 && IPTC.has(b[i + 2]))) { if (w !== i) b.copyWithin(w, i, end); w += end - i; }
    i = end;
  }
  if (w !== i) b.fill(0, w, i);
  return w !== i;
}
/** 포토샵 묶음(8BIM) 안의 IPTC·EXIF·XMP */
const BIM = codes('8BIM');
function photoshop(b, from, to) {
  spend(to - from);
  for (let i = find(b, BIM, from, to); i >= 0 && i + 12 <= to;) {
    spend(16);
    const at = i + 6 + ((b[i + 6] + 2) & ~1); // 이름(짝수로 맞춤) 뒤의 크기
    const [id, end] = [u16(b, i + 4), at + 4 + u32(b, at)];
    if (end <= to) {
      if (id === 0x0404) iptc(b, at + 4, end);
      if (id === 0x0422 || id === 0x0423) exif(b, at + 4, end);
      if (id === 0x0424) xmp(b, at + 4, end);
    }
    i = find(b, BIM, end <= to ? end : i + 4, to);
  }
}

/**
 * EXIF(TIFF 모양). at: 머리("II*"·"MM*") · to: 끝. 위치 칸은 내용을 지우고 목록에서도 빼요(뒤 칸을 당김, 길이는 그대로).
 * 위치는 첫 목록, 그 안의 목록(0x8769·0x014a), 첫 목록 그 자체(CR3)에 있을 수 있어요. unsure: 우연히 머리와 같은 바이트일 수 있는 자리면 목록이 말이 될 때만
 */
const SIZES = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];
const MAGIC = new Set([42, 0x4f52, 0x5352, 0x55]); // TIFF · 올림푸스 · 파나소닉
const isExif = (b, at) => b[at] === b[at + 1] && ((b[at] === 0x49 && MAGIC.has(b[at + 2] | (b[at + 3] << 8))) || (b[at] === 0x4d && MAGIC.has(u16(b, at + 2))));
function exif(b, at, to, unsure = false) {
  if (!isExif(b, at)) return false;
  const small = b[at] === 0x49;
  const n16 = (i) => (small ? b[at + i] | (b[at + i + 1] << 8) : u16(b, at + i));
  const n32 = (i) => (small ? le32(b, at + i) : u32(b, at + i));
  const room = to - at;
  const list = (dir) => { const n = n16(dir); return n > 0 && n <= 1000 && dir + 2 + n * 12 <= room ? n : 0; };
  const rows = (dir, n, test) => { for (let e = dir + 2; e < dir + 2 + n * 12; e += 12) if (!test(e)) return false; return true; };
  const isPlace = (dir, n) => { let spot = false; return rows(dir, n, (e) => { spot ||= (n16(e) === 2 || n16(e) === 4) && n16(e + 2) === 5 && n32(e + 4) === 3; return n16(e) < 32; }) && spot; };
  let hit = false;
  const empty = (dir) => {
    const n = list(dir);
    spend(n * 12);
    rows(dir, n, (e) => {
      const [size, value] = [(SIZES[n16(e + 2)] || 1) * n32(e + 4), n32(e + 8)];
      if (size > 4 && value + size <= room && mine(at + value, at + value + size)) { spend(size); b.fill(0, at + value, at + value + size); }
      return true;
    });
    if (n) b.fill(0, at + dir, at + dir + 2 + n * 12);
  };
  const seen = new Set();
  const read = (first, deep) => {
    for (let dir = first, k = 0; dir >= 8 && dir < room && k < 16 && !seen.has(dir); k += 1) {
      seen.add(dir);
      let n = list(dir);
      if (!n || overlaps(keep, at + dir, at + dir + 2 + n * 12) || (unsure && !rows(dir, n, (e) => n16(e + 2) > 0 && n16(e + 2) < 14))) break;
      spend(n * 12);
      if (isPlace(dir, n)) { empty(dir); hit = true; break; }
      for (let i = 0; i < n;) {
        const e = dir + 2 + i * 12;
        const [tag, count, value] = [n16(e), n32(e + 4), n32(e + 8)];
        const bytes = (SIZES[n16(e + 2)] || 1) * count;
        const own = bytes > 4 && value + bytes <= room && !overlaps(keep, at + value, at + value + bytes) ? [at + value, at + value + bytes] : null;
        if (tag === 0x02bc && own) hit = xmp(b, ...own) || hit;
        if (tag === 0x83bb && own) hit = iptc(b, ...own) || hit;
        if (tag === 0x8649 && own) photoshop(b, ...own);
        if ((tag === 0x8769 || tag === 0x014a) && deep < 3) { if (count === 1) read(value, deep + 1); else if (own) for (let j = 0; j < Math.min(count, 32); j += 1) read(n32(value + j * 4), deep + 1); }
        if (tag !== 0x8825 || (unsure && !isPlace(value, list(value))) || !mine(at + value, at + value + 2 + list(value) * 12)) { i += 1; continue; }
        spend(n * 12);
        empty(value);
        const end = at + dir + 2 + n * 12 + 4; // 다음 목록의 자리까지 함께 당김
        b.copyWithin(at + e, at + e + 12, end);
        b.fill(0, end - 12, end);
        n -= 1;
        b[at + dir + (small ? 0 : 1)] = n & 255;
        b[at + dir + (small ? 1 : 0)] = n >> 8;
        hit = true;
      }
      if (deep) break;
      dir = n32(dir + 2 + n * 12);
    }
  };
  read(n32(4), 0);
  return hit;
}
const HEAD = codes('Exif\0\0');
/** 파일 안의 EXIF 를 모두(자리를 따로 적어 두는 HEIC, 카메라 원본 안의 미리보기) */
function exifs(b, from = 0, to = b.length) {
  for (const sig of [[0x49, 0x49, 42, 0], [0x4d, 0x4d, 0, 42]]) {
    for (let i = find(b, sig, from, to); i >= 0; i = find(b, sig, i + 4, to)) exif(b, i, b.length, (sig[0] === 0x49 ? le32 : u32)(b, i + 4) !== 8 && !starts(b, i - 6, HEAD));
  }
}

// ---------- 형식마다

const XAP = codes('http://ns.adobe.com/xap/1.0/\0');
const MORE = codes('http://ns.adobe.com/xmp/extension/\0');
const FTYP = codes('ftyp');
/** 사진 뒤에 붙은 동영상(Android 의 움직이는 사진)이 시작하는 자리. 없으면 -1 */
function filmAt(b, from) {
  for (let i = find(b, FTYP, from); i >= 4; i = find(b, FTYP, i + 4)) {
    const size = u32(b, i - 4);
    if (size >= 8 && size <= 1024 && /^[\w .-]{4}$/.test(text(b, i + 4, i + 8))) return i - 4;
  }
  return -1;
}
/** 사진 하나의 조각들. 64KB 를 넘는 것은 여러 조각에 나뉘어 있어 이어서 봐요 */
const IRB = codes('Photoshop 3.0\0');
const PLACED = /gps_?l|latitude|longitude|iptc4xmp\w*:(?:location|city)|photoshop:(?:city|state)/i;
function image(b, from, film) {
  const [tiffs, prints, proof, more] = [[], [], [], new Map()];
  segments(b, from, (kind, at, to) => {
    if (kind === 0xed) prints.push([starts(b, at, IRB) ? at + IRB.length : at, to]);
    if (kind === 0xeb && starts(b, at, [0x4a, 0x50]) && to - at > 16) proof.push([at + 16, to]);
    if (kind !== 0xe1) return;
    if (starts(b, at, HEAD)) { if (tiffs.length && !isExif(b, at + 6)) tiffs.at(-1).push([at + 6, to]); else tiffs.push([[at + 6, to]]); }
    if (starts(b, at, MORE) && to - at > MORE.length + 40) {
      const id = text(b, at + MORE.length, at + MORE.length + 32);
      more.set(id, [...(more.get(id) || []), [at + MORE.length + 40, to, u32(b, at + MORE.length + 36)]]);
    }
    if (!starts(b, at, XAP)) return;
    xmp(b, at + XAP.length, to);
    if (film) for (const m of text(b, at, to).matchAll(/M(?:otionPhoto|icroVideo)(?:\s*=\s*[\x22\x27]|>)(?=1)/g)) b[at + m.index + m[0].length] = 48; // 동영상이 붙어 있다는 표시 1 → 0
  });
  for (const parts of tiffs) joined(b, parts, exif);
  joined(b, prints, photoshop);
  for (const parts of more.values()) joined(b, parts.sort((x, y) => x[2] - y[2]), xmp);
  joined(b, proof, (all, at, to) => { spend(to - at); if (PLACED.test(text(all, at, to))) all.fill(0, at, to); }); // 내용 증명(C2PA)은 한 곳만 고쳐도 맞지 않으니 통째로
}
/**
 * 뒤에 동영상이 붙어 있으면 떼요: 사진만 보낸 줄 아는데 그 앞뒤의 소리와 모습까지 가요. 첫 사진의 머리 뒤에서 동영상부터 찾아 자른 다음에 나머지를 봐요
 * (사진의 머리와 같은 바이트가 동영상 안에 우연히 있어도 헷갈리지 않게). 한 파일에 사진이 여럿일 수 있어요(HDR 의 밝기 그림, 작은 그림).
 * 그림은 다시 만들지 않으니 화질과 HDR 은 그대로예요(밝기 그림은 늘 동영상 앞에 있어요).
 */
function jpeg(whole) {
  const film = filmAt(whole, segments(whole, 0, () => {}));
  const b = film < 0 ? whole : whole.slice(0, film);
  try { for (let from = 0; from >= 0; from = find(b, SOI, from + 2)) image(b, from, film >= 0); } catch (e) { if (e !== TIRED) throw e; doubt = true; }
  return b;
}

/** 움직이는 HEIC 는 동영상을 맨 뒤 상자(mpvd)에 담아요. 그 뒤에 다른 상자가 있으면 자리만 비워요 */
function heic(b) {
  let end = b.length;
  boxes(b, 0, b.length, (kind, at, to, box) => { if (kind === 'mpvd') { if (to === b.length) end = box; else wipe(b, box, at, to); } });
  return end < b.length ? b.slice(0, end) : b;
}

const PLACE_NAME = /gps|location|city|country/i;
let table = null;
function crc(b, from, to) {
  table ||= Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  let c = 0xffffffff;
  for (let i = from; i < to; i += 1) c = table[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
/** 그 자리들을 빼고 앞으로 당긴 새 배열. 뺄 것이 없으면 그대로 */
function without(b, cut) {
  if (!cut.length) return b;
  const out = new Uint8Array(b.length - cut.reduce((n, [from, to]) => n + to - from, 0));
  let [w, from] = [0, 0];
  for (const [a, z] of [...cut, [b.length, b.length]]) { out.set(b.subarray(from, a), w); w += a - from; from = z; }
  return out;
}
function png(b) {
  const cut = []; // 뺄 조각: 눌러 담은 XMP, 다른 형식에서 옮겨 온 꾸러미("Raw profile type exif"), 위치라고 이름 붙인 글
  for (let i = 8; i + 12 <= b.length;) {
    const size = u32(b, i);
    const [at, to] = [i + 8, i + 8 + size];
    if (to + 4 > b.length) break;
    const kind = text(b, i + 4, i + 8);
    let hit = kind === 'eXIf' && exif(b, at, to);
    if (['tEXt', 'zTXt', 'iTXt'].includes(kind)) {
      const end = find(b, [0], at, Math.min(to, at + 80));
      const name = end < 0 ? '' : text(b, at, end);
      if (name === 'XML:com.adobe.xmp' && kind === 'iTXt' && !b[end + 1]) hit = xmp(b, end + 5, to);
      else if (kind !== 'zTXt' && !/^raw profile/i.test(name) && !PLACE_NAME.test(name) && name !== 'XML:com.adobe.xmp') hit = silence(b, end + 1, to);
      else if (name === 'XML:com.adobe.xmp' || /^raw profile type (?!ic[cm])/i.test(name) || PLACE_NAME.test(name)) cut.push([i, to + 4]);
    }
    if (kind === 'caBX' && PLACED.test(text(b, at, to))) cut.push([i, to + 4]); // 내용 증명
    if (hit) { const c = crc(b, i + 4, to); b.set([c >>> 24, (c >>> 16) & 255, (c >>> 8) & 255, c & 255], to); }
    i = kind === 'IEND' ? b.length : to + 4;
  }
  return without(b, cut);
}

/**
 * GIF 의 덧붙인 칸(XMP·설명)은 255바이트마다 길이가 끼어 있어요. 길이를 건드리면 그림이 열리지 않으니, 이어 붙인 사본에서 찾아보고 위치가 있으면 칸을 통째로 빼요.
 * XMP 를 나누지 않고 적는 앱도 있어 적힌 그대로도 함께 봐요.
 */
function gifNotes(b, each) {
  gifParts(b, (kind, from, to, body) => {
    if (kind !== 'ext' || b[from + 1] === 0xf9 || b[from + 1] === 1) return; // 장면의 시간, 그림에 그리는 글
    spend((to - body) * 2);
    const all = new Uint8Array(to - body);
    let w = 0;
    for (let i = body; b[i]; i += b[i] + 1) { all.set(b.subarray(i + 1, i + 1 + b[i]), w); w += b[i]; }
    each(from, to, [all.subarray(0, w), b.slice(body, to)]);
  });
}
function gif(b) {
  const cut = [];
  gifNotes(b, (from, to, copies) => {
    const told = copies.some((all) => apart(() => {
      const was = all.slice();
      exifs(all); packets(all); silence(all, 0, all.length); photoshop(all, 0, all.length);
      if (/^MGKIPTC/.test(text(all, 0, 11))) iptc(all, 11, all.length);
      return all.some((v, i) => v !== was[i]);
    }));
    if (told) cut.push([from, to]);
  });
  return without(b, cut);
}

function webp(b) {
  for (let i = 12; i + 8 <= b.length;) {
    const [at, to] = [i + 8, Math.min(b.length, i + 8 + le32(b, i + 4))];
    const kind = text(b, i, i + 4);
    if (kind === 'EXIF') exif(b, starts(b, at, HEAD) ? at + 6 : at, to);
    if (kind === 'XMP ') xmp(b, at, to);
    i = to + (to & 1);
    if (to <= at) i = at;
  }
  return b;
}

/** JPEG XL: 눌러 담은 EXIF·XMP 는 읽을 수 없어 통째로 비움 */
function jxl(b) {
  boxes(b, 0, b.length, (kind, at, to, box) => {
    if (kind === 'xml ') xmp(b, at, to);
    if (kind === 'brob' && /^(?:Exif|xml |jumb)/.test(text(b, at, at + 4))) wipe(b, box, at, to);
  });
  return b;
}
function psd(b) {
  const at = 30 + u32(b, 26); // 머리 26바이트, 색 표
  if (at + 4 <= b.length) photoshop(b, at + 4, Math.min(b.length, at + 4 + u32(b, at)));
  return b;
}
/** WebM·MKV: 이름표가 위치인 글. 고친 이름표 묶음의 확인 숫자(CRC)는 빈 칸으로 바꿔요 */
const TAGS = [0x12, 0x54, 0xc3, 0x67];
const LOCATION = codes('LOCATION');
function mkv(b) {
  let hit = false;
  for (const [from, to] of gaps) {
    hit = silence(b, from, to) || hit;
    for (let i = find(b, LOCATION, from, to); i >= 0; i = find(b, LOCATION, i + 8, to)) {
      const at = find(b, [0x44, 0x87], i + 8, Math.min(to, i + 40)) + 2;
      if (at < 2) continue;
      const [head, size] = b[at] & 0x80 ? [1, b[at] & 0x7f] : b[at] & 0x40 ? [2, u16(b, at) & 0x3fff] : [0, 0];
      if (head && at + head + size <= to) { b.fill(32, at + head, at + head + size); hit = true; }
    }
  }
  if (hit) for (let i = find(b, TAGS); i >= 0; i = find(b, TAGS, i + 4)) { const at = i + 4 + Math.clz32(b[i + 4] << 24) + 1; if (b[at] === 0xbf && b[at + 1] === 0x84) b[at] = 0xec; }
  return b;
}

// ---------- 동영상(MP4·MOV): 상자 안의 상자

const FREE = codes('free');
const wipe = (b, box, from, to) => { b.set(FREE, box + 4); b.fill(0, from, to); };
const PLACE_KEY = /location|gps|iso6709|\bgeo/i;

/** 이름표(keys)와 값(ilst)이 따로인 칸. 위치 값은 ilst 에서 빼고, 남은 자리는 그 뒤의 빈 상자로 */
function values(b, from, to) {
  if (text(b, from + 4, from + 8) !== 'hdlr') from += 4; // MP4 는 앞에 판 번호가 있음
  const named = new Set();
  boxes(b, from, to, (kind, at, end) => {
    if (kind === 'xml ') sheet(b, at + 4, end);
    if (kind !== 'keys') return;
    for (let i = at + 8, n = 1; i + 8 <= end; n += 1) {
      const size = u32(b, i);
      if (size < 8 || i + size > end) break;
      if (PLACE_KEY.test(text(b, i + 8, i + size))) named.add(n);
      i += size;
    }
  });
  boxes(b, from, to, (kind, at, end, box) => {
    if (kind !== 'ilst') return;
    let w = at;
    boxes(b, at, end, (name, _from, z, a) => {
      if (named.has(u32(b, a + 4)) || name === '\u00a9xyz') return;
      if (w !== a) b.copyWithin(w, a, z);
      w += z - a;
    });
    if (w === at && !named.size) return;
    const left = end - w;
    if (left < 8) return;
    b.fill(0, w, end);
    b.set([left >>> 24, (left >>> 16) & 255, (left >>> 8) & 255, left & 255, ...FREE], w);
    const size = w - box;
    b.set([size >>> 24, (size >>> 16) & 255, (size >>> 8) & 255, size & 255], box);
  });
}
/** Sony 의 설명(XML)에서 위치 묶음 */
function sheet(b, from, to) {
  spend(to - from);
  const all = text(b, from, to);
  let done = 0;
  for (const m of all.matchAll(/<Group\b[^>]{0,200}GPS/gi)) {
    if (m.index < done) continue;
    const end = all.indexOf('</Group>', m.index);
    done = end < 0 ? all.length : end + 8;
    b.fill(32, from + m.index, from + done);
  }
}
function notes(b, from, to) {
  boxes(b, from, to, (kind, at, end, box) => {
    if (kind === '\u00a9xyz' || kind === 'loci' || kind === 'gps ') wipe(b, box, at, end);
    if (kind === 'XMP_') xmp(b, at, end);
    if (kind === 'meta') values(b, at, end);
  });
}

/** 시간마다 위치를 적는 줄(iPhone 'mebx', GoPro 'gpmd', 'camm', DJI 'djmd'·'dbgi', Sony 'rtmd')이면 적힌 것을 지우고 줄도 빼요. 자막은 좌표가 적힌 것만 */
const PATHS = new Set(['gpmd', 'camm', 'djmd', 'dbgi', 'rtmd']);
const TALKS = new Set(['tx3g', 'text', 'sbtl', 'wvtt', 'stpp', 'mett', 'metx']);
const isPath = (kind, more) => PATHS.has(kind) || (kind === 'mebx' && PLACE_KEY.test(more));
function track(b, from, to, box, split) {
  const table = tablesOf(b, from, to, (kind, at, end) => (kind === 'udta' ? notes : values)(b, at, end));
  const [at, end] = table.stsd || [0, 0];
  const kind = end ? text(b, at + 12, at + 16) : '';
  if (isPath(kind, text(b, at, end))) {
    const list = [];
    const count = samples(b, table, (a, z) => list.push([a, z]));
    // 표가 없거나 비었거나 겹치거나 시간표보다 모자라면 어디에 더 적었는지 알 수 없어, 지웠다고 하지 않아요(조각난 동영상의 표는 원래 비어 있음)
    const [size, said] = [(all) => all.reduce((n, [a, z]) => n + z - a, 0), timed(b, table)];
    const full = count ? list.length > 0 && count >= said && size(merged(list, b.length)) === size(list) : said === 0;
    let whole = !!(table.stsz && table.stsc && (table.stco || table.co64)) && (split || full);
    if (!whole) doubt = true;
    for (const [a, z] of list) if (mine(a, z)) b.fill(0, a, z); else whole = false;
    if (whole && (count || !split)) wipe(b, box, from, to); // 조각난 동영상은 적힌 것이 다른 상자에 있어 줄을 남겨 두고 placeLeft 가 알려요
    return;
  }
  if (!TALKS.has(kind)) return;
  const said = [];
  const count = samples(b, table, (a, z) => { let hit = false; spots(b, () => { hit = true; }, a, z); if (hit && mine(a, z)) said.push([a, z]); });
  for (const [a, z] of said) b.fill(0, a, z);
  if (said.length && said.length * 2 >= count) wipe(b, box, from, to);
}

const XMP_BOX = [0xbe, 0x7a, 0xcf, 0xcb, 0x97, 0xa9, 0x42, 0xe8, 0x9c, 0x71, 0x99, 0x94, 0x91, 0xe3, 0xaf, 0xac];
function movie(b) {
  let split = false;
  boxes(b, 0, b.length, (kind) => { if (kind === 'moof') split = true; });
  boxes(b, 0, b.length, (kind, at, end) => {
    if (kind === 'uuid' && starts(b, at, XMP_BOX)) xmp(b, at + 16, end);
    if (kind === 'moov') {
      boxes(b, at, end, (name, a, z, box) => { if (name === 'trak') track(b, a, z, box, split); });
      notes(b, at, end);
      boxes(b, at, end, (name, a, z) => { if (name === 'udta') notes(b, a, z); });
    }
    if (kind === 'udta') notes(b, at, end);
    if (kind === 'meta') values(b, at, end);
  });
  for (const [from, to] of gaps) dashes(b, from, to, (at, end) => { if (end <= to) b.fill(0, at + 8, end); });
  return b;
}

/** 앞머리 12바이트로 봐요. '' 이면 사진·동영상이 아님 */
const FILMS = new Set(['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip', 'pnot', 'styp', 'sidx', 'uuid', 'moof']);
function shapeOf(b) {
  const image = sniffImageBytes(b);
  if (['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(image)) return image;
  if (b.length < 12) return '';
  const [head, box] = [text(b, 0, 4), text(b, 4, 8)];
  if (box === 'ftyp' && /^(?:hei|hev|mif|msf|avi|crx)/.test(text(b, 8, 12))) return 'heic'; // HEIC·AVIF·CR3
  if (b[0] < 32 && FILMS.has(box)) return 'movie'; // 첫 바이트가 글자면 "get free …" 같은 보통 글
  if (b[0] === 0 && box === 'JXL ') return 'jxl';
  if (((isExif(b, 0) || /^(?:II\+\0|MM\0\+)/.test(head)) && (b[0] === 0x49 ? b[7] : b[4]) === 0) || text(b, 0, 11) === 'FUJIFILMCCD' || head === '\0MRM' || (head === 'FOVb' && b[7] < 32)) return 'raw'; // 카메라 원본(TIFF·DNG 도)
  if (head === '8BPS' && b[4] === 0) return 'psd';
  if (starts(b, 0, [0x1a, 0x45, 0xdf, 0xa3])) return 'mkv';
  return head === 'RIFF' && text(b, 8, 12) === 'AVI ' ? 'avi' : '';
}
const CLEAN = { 'image/gif': gif, 'image/jpeg': jpeg, 'image/png': png, 'image/webp': webp, movie, heic, jxl, psd, mkv, raw: (b) => { exif(b, 0, b.length); return b; } };

/** 한도 안에서. 넘으면 끝까지 보지 못한 것 */
function within(size, run) {
  limit(size);
  try { run(); } catch (e) { if (e !== TIRED) throw e; doubt = true; }
}
/** 그림·소리 자리를 찾아 둠. 다 찾지 못하면 어디도 가리지 않고 고치지는 않아요 */
function survey(b, shape) {
  let parts = { data: [], blur: [[0, b.length]] };
  within(b.length, () => { parts = dataOf(b, shape); });
  keep = parts.data;
  gaps = outside(merged([...parts.data, ...parts.blur], b.length), b.length);
}
const unsure = new WeakSet(); // 빼다가 다 보지 못한 결과. placeLeft 가 남았을 수 있다고 알려 묻게 해요

/**
 * 사진·동영상이면 찍은 자리를 지워요. 받은 바이트를 그 자리에서 고치니 내 것인 사본을 넘겨요.
 * → 고친 바이트(PNG·GIF 와 움직이는 사진은 짧아진 새 배열일 수 있음). 적힌 것이 없거나 사진·동영상이 아니면 한 바이트도 바꾸지 않아요.
 */
export function clearPlace(b) {
  const shape = shapeOf(b);
  if (!shape) return b;
  let out = b;
  doubt = false;
  try {
    survey(b, shape);
    within(b.length, () => { out = CLEAN[shape]?.(b) || b; });
    if (out !== b) survey(out, shape);
    within(out.length, () => { for (const [from, to] of gaps) { exifs(out, from, to); packets(out, from, to); silence(out, from, to); } });
    if (doubt) unsure.add(out);
  } finally { [keep, gaps] = [[], []]; }
  return out;
}

/** 위도 칸(2번 · 분수 · 셋). 조용한 소리나 모르는 형식의 어두운 그림에도 이 여덟 바이트가 있을 수 있어, 앞뒤의 남북·동서 칸이나 적힌 값까지 맞아야 해요 */
const LATITUDE = [[2, 0, 5, 0, 3, 0, 0, 0], [0, 2, 0, 5, 0, 0, 0, 3]];
const [NORTH, EAST] = [codes('NSns'), codes('EWew')];
function isLatitude(b, i) {
  const small = b[i] === 2;
  const n16 = (k) => (small ? b[k] | (b[k + 1] << 8) : u16(b, k));
  const n32 = (k) => (small ? le32(b, k) : u32(b, k));
  const side = (k, tag, letters, at) => n16(k) === tag && n16(k + 2) === 2 && n32(k + 4) === 2 && letters.includes(b[k + at]);
  if (side(i - 12, 1, NORTH, 8) || side(i + 12, 3, EAST, 8) || side(i - 20, 1, NORTH, 12) || side(i + 20, 3, EAST, 12)) return true;
  spend(4096);
  const degrees = (at) => { // 도·분·초가 말이 되는 수인지
    if (at < 8 || at + 24 > b.length) return false;
    return [90, 60, 60].every((most, k) => { const [n, d] = [n32(at + k * 8), n32(at + k * 8 + 4)]; return d ? n / d <= most : !n && k; });
  };
  const head = (k) => b[k] === (small ? 0x49 : 0x4d) && b[k + 1] === b[k] && (isExif(b, k) || n16(k + 2) === 43);
  for (let k = i - 8, n = 0; k >= 0 && n < 65536; k -= 1, n += 1) if (head(k)) { spend(n); if (degrees(k + n32(i + (n16(k + 2) === 43 ? 12 : 8)))) return true; }
  return head(0) && degrees(n32(i + (n16(2) === 43 ? 12 : 8)));
}
const STSD = codes('stsd');
const LOCI = codes('loci');
/** 이 자리들에 좌표가 남았는지 */
function told(b, places, film) {
  let left = false;
  for (const [from, to] of places) {
    for (const row of LATITUDE) for (let i = find(b, row, from, to); i >= 0; i = find(b, row, i + 2, to)) { spend(64); if (isLatitude(b, i)) return true; }
    spots(b, () => { left = true; }, from, to);
    if (left) return true;
    if (!film) continue;
    for (let i = find(b, STSD, from, to); i >= 4; i = find(b, STSD, i + 4, to)) {
      const end = i - 4 + u32(b, i - 4); // 이 상자까지만: 바로 뒤에는 다른 이름표가 있을 수 있음
      if (end < i + 20 || end > b.length) continue;
      spend(end - i);
      if (isPath(text(b, i + 16, i + 20), text(b, i, end))) return true;
    }
    for (let i = find(b, LOCI, from, to); i >= 4; i = find(b, LOCI, i + 4, to)) if (u32(b, i - 4) > 20 && u32(b, i - 4) < 600 && u32(b, i + 4) === 0) return true;
  }
  return false;
}
/**
 * 빼고 난 사진·동영상을 다시 읽어 좌표가 남았는지. 빼는 쪽이 모르는 자리도 알아보게, 목록의 머리를 따라가지 않고 위도 칸의 모양·글·줄의 이름을 그림·소리 자료 밖 전체에서 찾아요.
 * 일의 한도를 넘어 다 보지 못한 파일은 남았을 수 있으니 true 예요. 모르는 형식과 눌러 담은 글은 읽을 수 없어 false 예요(남지 않았다는 뜻은 아님).
 */
export function placeLeft(b) {
  const shape = shapeOf(b);
  if (!shape) return false;
  if (unsure.has(b)) return true;
  if (shape === 'movie' && find(b, DASH, 0, b.length) >= 0) return true; // 블랙박스 칸의 이름이 남았으면 크기가 이상해 비우지 못한 것
  let left = false;
  doubt = false;
  within(b.length, () => {
    const places = outside(dataOf(b, shape).data, b.length);
    left = told(b, places, shape === 'movie' || shape === 'heic');
    if (shape === 'image/gif') gifNotes(b, (_from, _to, copies) => { left ||= copies.some((all) => told(all, [[0, all.length]])); });
  });
  return left || doubt;
}

/**
 * 위치를 빼고, 그래도 남았는지(left)도 함께 알려요. 고치는 것은 clearPlace 처럼 받은 바이트예요.
 * 다 보지 못했다는 것은 빼는 때만 알 수 있어요. 저장한 파일을 다시 읽으면 모르니, 부르는 쪽은 이 답을 적어 두고 물을 때 써요.
 */
export function cleaned(b) {
  const bytes = clearPlace(b);
  return { bytes, left: placeLeft(bytes) };
}

const read = async (part) => new Uint8Array(await part.arrayBuffer());
/** 위치가 적혀 있을 수 있는 형식(사진·동영상)인지. 앞머리만 읽어요 */
export const mayTellPlace = async (blob) => !!shapeOf(await read(blob.slice(0, 12)));
/** 같은 일을 파일(Blob)로 → { blob, left }. 사진·동영상이 아니면 내용을 읽지 않고 그대로 돌려줘요. */
export async function placelessBlob(blob) {
  if (!await mayTellPlace(blob)) return { blob, left: false };
  const { bytes, left } = cleaned(await read(blob));
  return { blob: new Blob([bytes], { type: blob.type }), left };
}
/** 빼도 위치가 남는 파일인지(붙이기 전에 묻는 데). 원본이 아니라 빼 본 결과로 답해요. */
export const placeStays = async (blob) => (await placelessBlob(blob)).left;

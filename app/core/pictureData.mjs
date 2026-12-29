// 사진·동영상 안에서 그림·소리 자료가 있는 자리. 찍은 자리를 지우는 쪽(placeless.mjs)이 이 자리는 읽지도 고치지도 않게 해요:
// 조용한 소리나 어두운 그림에는 좌표처럼 읽히는 바이트가 우연히 있어서, 자리를 모르면 그림을 망가뜨리거나 엉뚱하게 물어요.
// 파일에 적힌 수(칸·샘플·자리)는 믿지 않아요. 한 파일에 하는 일은 크기의 몇 배까지만: 일부러 만든 파일이 앱을 멈추지 못해요.

export const TIRED = new Error('too much work');
let work = 0;
let done = 0;
/** 한 번에 할 일의 한도를 새로. 넘으면 spend 가 TIRED 를 던져요 */
export const limit = (size) => { work = size * 4 + 1e6; };
export const spend = (n) => { done += n; work -= n; if (work < 0) throw TIRED; };
/** 지금까지 한 일의 양(시험이 시계 대신 봐요) */
export const workDone = () => done;

export const codes = (s) => Array.from(s, (c) => c.charCodeAt(0));
const LATIN = new TextDecoder('latin1');
export const text = (b, from, to) => LATIN.decode(b.subarray(from, to)); // 바이트 하나가 글자 하나
export const u16 = (b, i) => (b[i] << 8) | b[i + 1];
export const u32 = (b, i) => b[i] * 2 ** 24 + ((b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]);
export const le32 = (b, i) => b[i + 3] * 2 ** 24 + ((b[i + 2] << 16) | (b[i + 1] << 8) | b[i]);
const u64 = (b, i) => u32(b, i) * 2 ** 32 + u32(b, i + 4);
export function starts(b, i, sig) {
  for (let n = 0; n < sig.length; n += 1) if (b[i + n] !== sig[n]) return false;
  return true;
}
export function find(b, sig, from = 0, to = b.length) {
  const all = to < b.length ? b.subarray(0, to) : b;
  const last = all.length - sig.length;
  for (let i = from, n = 0; i <= last; i += 1) {
    if (n * 32 <= i - from) { // 첫 바이트가 아주 많은 파일이면 한 칸씩 가요(매번 찾는 것보다 빨라요)
      i = all.indexOf(sig[0], i);
      if (i < 0 || i > last) return -1;
      n += 1;
    }
    if (starts(all, i, sig)) return i;
  }
  return -1;
}
/** 상자 안의 상자(MP4·MOV·HEIC·JPEG XL). each(이름, 내용 시작, 끝, 상자 시작) */
export function boxes(b, from, to, each) {
  for (let i = from; i + 8 <= to;) {
    let [size, head] = [u32(b, i), 8];
    if (size === 1) [size, head] = [u64(b, i + 8), 16];
    if (size === 0) size = to - i;
    if (!(size >= head && i + size <= to)) return;
    each(text(b, i + 4, i + 8), i + head, i + size, i);
    i += size;
  }
}

// ---------- 자리 묶음

/** 겹치거나 맞닿은 자리를 하나로, 앞에서부터 */
export function merged(list, size) {
  const out = [];
  for (const [from, to] of list.map(([a, z]) => [Math.max(0, a), Math.min(size, z)]).filter(([a, z]) => z > a).sort((x, y) => x[0] - y[0])) {
    if (out.length && from <= out.at(-1)[1]) out.at(-1)[1] = Math.max(out.at(-1)[1], to);
    else out.push([from, to]);
  }
  return out;
}
/** 그 자리들을 뺀 나머지. list: merged 의 결과 */
export function outside(list, size) {
  const out = [];
  let at = 0;
  for (const [from, to] of [...list, [size, size]]) { if (from > at) out.push([at, from]); at = to; }
  return out;
}
/** 이 자리가 묶음에 걸치는지. list: merged 의 결과 */
export function overlaps(list, from, to) {
  let [lo, hi] = [0, list.length];
  while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid][1] > from) hi = mid; else lo = mid + 1; }
  return lo < list.length && list[lo][0] < to;
}

// ---------- JPEG

/** JPEG 의 조각을 차례로(그림 자료가 시작하는 곳까지). from: 사진이 시작하는 자리 → 멈춘 자리 */
export function segments(b, from, each) {
  let i = from + 2;
  while (i + 4 <= b.length) {
    const kind = b[i + 1];
    if (b[i] !== 0xff || !kind) { // 조각 사이에 낀 것은 그림을 푸는 쪽처럼 건너뜀
      const next = b.indexOf(0xff, i + 1);
      if (next < 0 || next - i > 4096) break;
      spend(16 + next - i);
      i = next;
      continue;
    }
    if (kind === 0xff) { i += 1; continue; }
    if (kind === 1 || (kind >= 0xd0 && kind < 0xd8)) { i += 2; continue; }
    const size = u16(b, i + 2);
    if ((kind >= 0xd8 && kind <= 0xda) || size < 2) break;
    spend(16);
    each(kind, i + 4, Math.min(b.length, i + 2 + size));
    i += 2 + size;
  }
  return i;
}
export const SOI = [0xff, 0xd8, 0xff];
/** 사진 하나의 그림 자료: SOS 뒤부터 다음 표시까지(한 장에 여러 번 있을 수 있음) */
function jpegData(b, from, to, put) {
  const all = to < b.length ? b.subarray(0, to) : b;
  for (let at = from; ;) {
    const i = segments(all, at, () => {});
    if (all[i] !== 0xff || all[i + 1] !== 0xda || i + 4 > all.length) return;
    const start = i + 2 + u16(all, i + 2);
    let end = all.indexOf(0xff, start);
    while (end >= 0 && (all[end + 1] === 0 || all[end + 1] === 0xff || (all[end + 1] >= 0xd0 && all[end + 1] < 0xd8))) { spend(8); end = all.indexOf(0xff, end + (all[end + 1] === 0xff ? 1 : 2)); }
    if (end < 0) end = all.length;
    put(start, end);
    spend(64);
    at = end - 2;
  }
}
const isJpeg = (b, at) => starts(b, at, SOI);

// ---------- TIFF 와 카메라 원본

const WIDTH = { 1: 1, 3: 2, 4: 4, 7: 1, 13: 4, 16: 8 };
/** 목록에 적힌 그림의 자리(273·279 줄, 324·325 칸, 513·514 작은 그림). BigTIFF(43)는 수를 여덟 바이트로 적어요 */
function tiffData(b, put, blur) {
  const small = b[0] === 0x49;
  const n16 = (i) => (small ? b[i] | (b[i + 1] << 8) : u16(b, i));
  const n32 = (i) => (small ? le32(b, i) : u32(b, i));
  const n64 = (i) => (small ? le32(b, i) + le32(b, i + 4) * 2 ** 32 : u64(b, i));
  const big = n16(2) === 43;
  const [wide, row, word] = big ? [n64, 20, 8] : [n32, 12, 4];
  const seen = new Set();
  const lists = [wide(big ? 8 : 4)];
  const found = [];
  const heads = []; // 목록이 놓인 자리
  for (let k = 0; k < lists.length && k < 256; k += 1) {
    const dir = lists[k];
    if (!(dir >= 8 && dir + 2 < b.length) || seen.has(dir)) continue;
    seen.add(dir);
    const n = big ? n64(dir) : n16(dir);
    const first = dir + (big ? 8 : 2);
    if (!(n > 0 && n <= 4096 && first + n * row <= b.length)) continue;
    spend(n * row);
    heads.push([dir, first + n * row]);
    const tags = new Map();
    for (let e = first; e < first + n * row; e += row) {
      const [size, count] = [WIDTH[n16(e + 2)] || 0, wide(e + 4)];
      const from = size * count > word ? wide(e + 4 + word) : e + 4 + word;
      if (!size || !(from + size * count <= b.length)) continue;
      const get = (i) => (size === 8 ? n64 : size === 4 ? n32 : size === 2 ? n16 : (x) => b[x])(from + i * size);
      tags.set(n16(e), { count, get, from, size: size * count });
    }
    const next = first + n * row;
    if (next + word <= b.length) lists.push(wide(next));
    const inner = tags.get(330);
    for (let i = 0; inner && i < Math.min(inner.count, 32); i += 1) lists.push(inner.get(i));
    for (const [spot, length] of [[273, 279], [324, 325], [513, 514]]) {
      const [a, z] = [tags.get(spot), tags.get(length)];
      for (let i = 0; a && i < a.count; i += 1) { spend(32); found.push([a.get(i), z && i < z.count ? z.get(i) : 0]); }
    }
    const raw = tags.get(0x118); // 파나소닉: 여기부터 끝까지가 원본
    if (raw && n16(2) === 0x55) found.push([raw.get(0), b.length]);
    const inside = tags.get(0x2e); // 파나소닉: 미리보기 JPEG 이 값으로
    if (inside && isJpeg(b, inside.from)) jpegData(b, inside.from, inside.from + inside.size, put);
  }
  const taken = merged(heads, b.length);
  for (const [from, size] of found) {
    if (from < 8 || from >= b.length) continue;
    const to = Math.min(b.length, from + size);
    spend(32);
    // 크기가 없거나 목록까지 덮는다고 적혔으면 어디까지 그림인지 몰라요
    if (!size || overlaps(taken, from, to)) blur(from, size ? to : b.length);
    else if (isJpeg(b, from)) jpegData(b, from, to, put);
    else put(from, to);
  }
}
function rawData(b, put, blur) {
  const head = text(b, 0, 4);
  if (text(b, 0, 11) === 'FUJIFILMCCD') {
    if (isJpeg(b, u32(b, 84))) jpegData(b, u32(b, 84), u32(b, 84) + u32(b, 88), put);
    if (u32(b, 100) >= 108) put(u32(b, 100), u32(b, 100) + u32(b, 104));
    return;
  }
  if (head === '\0MRM') { put(8 + u32(b, 4), b.length); return; } // 미놀타
  if (head === 'FOVb') { // 시그마: 맨 뒤의 목차
    const at = le32(b, b.length - 4);
    if (text(b, at, at + 4) !== 'SECd') return;
    for (let i = at + 12, n = Math.min(le32(b, at + 8), 64); n > 0 && i + 12 <= b.length; i += 12, n -= 1) {
      const [from, size] = [le32(b, i), le32(b, i + 4)];
      if (!/^IMA[G2]$/.test(text(b, i + 8, i + 12))) continue;
      if (isJpeg(b, from + 28)) jpegData(b, from + 28, from + size, put); else put(from + 28, from + size);
    }
    return;
  }
  tiffData(b, put, blur);
}

// ---------- HEIC·AVIF: 물건 목록(iinf)과 그 자리(iloc)

const PICTURES = new Set(['hvc1', 'hvt1', 'lhv1', 'av01', 'avc1', 'vvc1', 'vvt1', 'unci', 'j2k1', 'jpeg']);
function itemData(b, put) {
  boxes(b, 0, b.length, (top, a, z) => {
    if (top !== 'meta') return;
    const kinds = new Map();
    let place = null;
    boxes(b, a + 4, z, (kind, at, end) => {
      if (kind === 'iloc') place = [at, end];
      if (kind !== 'iinf') return;
      boxes(b, at + (b[at] ? 8 : 6), end, (name, i) => {
        if (name !== 'infe' || b[i] < 2) return;
        spend(16);
        const wide = b[i] > 2 ? 2 : 0;
        kinds.set(wide ? u32(b, i + 4) : u16(b, i + 4), text(b, i + 8 + wide, i + 12 + wide));
      });
    });
    if (!place) return;
    let [i, end] = place;
    const version = b[i];
    const sizes = [b[i + 4] >> 4, b[i + 4] & 15, b[i + 5] >> 4, version ? b[i + 5] & 15 : 0];
    if (sizes.some((n) => ![0, 4, 8].includes(n))) return;
    const take = (n) => { const v = n === 8 ? u64(b, i) : n === 4 ? u32(b, i) : n === 2 ? u16(b, i) : 0; i += n; return v; };
    i += 6;
    const wide = version > 1 ? 4 : 2;
    for (let n = take(wide); n > 0 && i < end; n -= 1) {
      spend(16);
      const picture = kinds.get(take(wide));
      const inFile = !version || !(take(2) & 15);
      i += 2;
      const base = take(sizes[2]);
      for (let k = take(2); k > 0 && i < end; k -= 1) {
        spend(16);
        take(sizes[3]);
        const from = base + take(sizes[0]);
        const size = take(sizes[1]) || b.length;
        if (!inFile || !PICTURES.has(picture)) continue;
        if (isJpeg(b, from)) jpegData(b, from, Math.min(b.length, from + size), put); else put(from, from + size);
      }
    }
  });
}

// ---------- 동영상(MP4·MOV): 줄(trak)마다 그림인지 소리인지

/** 줄 안의 표들. 같은 이름이 또 있으면 먼저 것(QuickTime 은 hdlr 이 둘). other: 표가 아닌 상자 */
export function tablesOf(b, from, to, other = () => {}) {
  const table = {};
  const walk = (a, z, deep = 0) => boxes(b, a, z, (kind, at, end) => {
    if (['mdia', 'minf', 'stbl'].includes(kind)) { if (deep < 4) walk(at, end, deep + 1); }
    else if (kind === 'udta' || kind === 'meta') other(kind, at, end);
    else table[kind] ??= [at, end];
  });
  walk(from, to);
  return table;
}
const rowsOf = ([a, z], head, size, count) => Math.min(count, Math.max(0, Math.floor((z - a - head) / size))); // 적힌 수보다 상자에 실제로 든 수
/** 덩이가 적힌 자리들: [덩이 수, 몇 번째 → 자리] */
function placesOf(b, table) {
  const [at, wide] = [table.stco || table.co64, table.stco ? 4 : 8];
  return at ? [rowsOf(at, 8, wide, u32(b, at[0] + 4)), (c) => (wide === 4 ? u32 : u64)(b, at[0] + 8 + c * wide)] : [0, null];
}
/** 덩이를 차례로. each(자리, 첫 샘플, 샘플 수) → 샘플 수 */
function chunks(b, table, each) {
  const [sizes, runs, [total, place]] = [table.stsz, table.stsc, placesOf(b, table)];
  if (!total || !sizes || !runs) return 0;
  const count = u32(b, sizes[0] + 4) ? u32(b, sizes[0] + 8) : rowsOf(sizes, 12, 4, u32(b, sizes[0] + 8));
  const rows = rowsOf(runs, 8, 12, u32(b, runs[0] + 4));
  let s = 0;
  for (let c = 0, run = 0; c < total && s < count && rows; c += 1) {
    spend(8);
    while (run + 1 < rows && u32(b, runs[0] + 8 + (run + 1) * 12) <= c + 1) run += 1;
    const n = Math.min(count - s, u32(b, runs[0] + 12 + run * 12));
    each(place(c), s, n);
    s += n;
  }
  return s;
}
/** 시간표에 적힌 샘플 수. 시간표가 없으면 -1 */
export function timed(b, { stts }) {
  let n = 0;
  if (stts) for (let k = rowsOf(stts, 8, 8, u32(b, stts[0] + 4)), at = stts[0] + 8; k > 0; k -= 1, at += 8) { spend(8); n += u32(b, at); }
  return stts ? n : -1;
}
/** 줄에 담긴 것(샘플)의 자리를 차례로. → 샘플 수 */
export function samples(b, table, each) {
  const sizes = table.stsz;
  const one = sizes ? u32(b, sizes[0] + 4) : 0;
  return chunks(b, table, (from, first, n) => {
    for (let s = first, at = from; s < first + n; s += 1) {
      const end = at + (one || u32(b, sizes[0] + 12 + s * 4));
      spend(8);
      if (end > at && at < b.length) { spend(Math.min(b.length, end) - at); each(at, Math.min(b.length, end)); }
      at = end;
    }
  });
}
const PCM = /^(?:sowt|twos|lpcm|in24|in32|fl32|fl64|raw |NONE|ipcm|fpcm)$/;
const PHONE = /^[au]law$/; // 전화 소리: 샘플 하나가 늘 한 바이트
export const DASH = codes('freeGPS ');
/** 블랙박스가 동영상 사이에 적는 칸(크기·이름·내용)을 차례로. 이름과 크기가 우연히 함께 맞을 일은 없어요. each(칸의 시작, 끝). 비운 칸은 이름이 없어 지나가요 */
export function dashes(b, from, to, each) {
  for (let i = find(b, DASH, from, to); i >= 0; i = find(b, DASH, i + 8, to)) {
    const size = i >= 4 ? u32(b, i - 4) : 0;
    if (size > 12 && size < 2 ** 20 && i - 4 + size <= b.length) each(i - 4, i - 4 + size);
  }
}
/**
 * 소리 줄: 덩이가 통째로 소리예요. 샘플 크기를 1 로만 적어 둔 파일(옛 QuickTime)은 소리 설명의 칸으로 다시 세요.
 * 넓게 잡으면 바로 뒤의 위치가 소리로 가려져 남으니, 모르거나 이상하면 좁게 잡거나 소리로 치지 않아요.
 */
function soundData(b, table, put) {
  const [entry, sizes] = [table.stsd ? table.stsd[0] + 8 : 0, table.stsz];
  if (!entry || !sizes) return;
  const one = u32(b, sizes[0] + 4);
  if (!one) { samples(b, table, put); return; }
  let [count, bytes] = [1, one]; // 샘플 count 개가 bytes 바이트
  if (one === 1) {
    const version = u16(b, entry + 16);
    // 버전 2 의 앞쪽 칸(24·26)은 늘 3 과 16 이라 쓰지 않아요. 진짜 채널·묶음 크기는 뒤에 있어요
    const [channels, frames, size, end] = version === 2 ? [u32(b, entry + 48), u32(b, entry + 68), u32(b, entry + 64), 72] : [u16(b, entry + 24), u32(b, entry + 36), u32(b, entry + 44), version === 1 ? 52 : 36];
    const kind = text(b, entry + 4, entry + 8);
    if (version && frames && size) [count, bytes] = [frames, size];
    else if (version === 2) return;
    else bytes = PCM.test(kind) ? (channels * u16(b, entry + 26)) >> 3 : PHONE.test(kind) ? channels : 0;
    if (!bytes || entry + end > table.stsd[1] || channels > 256 || bytes > count * channels * 8) return;
  }
  chunks(b, table, (from, _first, n) => {
    let to = Math.min(b.length, from + Math.ceil(n / count) * bytes);
    spend(16);
    if (one === 1 && to > from) { spend(to - from); dashes(b, from, to, (at) => { to = Math.min(to, at); }); } // 다시 센 자리는 틀릴 수 있어 블랙박스 칸이 있으면 그 앞까지만
    put(from, to);
  });
}
const NALS = { avc: /^(?:avc[1-4]|dva[1v])$/, hevc: /^(?:hvc[1-3]|hev[1-3]|dvh[1e])$/ };
// 그림 말고도 글을 담을 수 있는 옛 코덱(좌표를 찾아봐요) / 그림만 담는 것. 어느 쪽도 아니면 몰라요
const MIXED = /^(?:mp4v|[shHS]263|[xX][vV][iI][dD]|DIVX|DX50|FMP4|MJPG|mjp[ab2]|jpeg|dmb1|[hHxX]264|avc1|AVC1|HEVC|hevc)$/;
const PLAIN = /^(?:vp0[89]|VP[89]0|av01|AV01|ap[cs4][hnosx4]|ap4x|aprn|aprh|CRAW|AVd[nh]|CFHD|raw |DIB |2vuy|2Vuy|yuv[2sv]|YUY2|UYVY|YV12|I420|IYUV|NV12|v210|v308|v408|v410|b16g|b32a|b48r|b64a|r210|r4fl|r408|2C08|rle |FFV1|ffv1|HFYU|png |tiff)$/;
/** 샘플 하나의 그림 자료. H.264·HEVC 는 그림 조각만(사이의 덧붙임 칸에는 블랙박스가 좌표를 적기도 함) */
function frameData(b, kind, length, put, blur) {
  const [avc, hevc] = [NALS.avc.test(kind), NALS.hevc.test(kind)];
  return (from, to) => {
    if (isJpeg(b, from)) { jpegData(b, from, to, put); return; }
    if (PLAIN.test(kind)) { put(from, to); return; }
    if (!avc && !hevc) { if (!MIXED.test(kind)) blur(from, to); return; }
    for (let i = from; i < to;) {
      spend(8);
      let size = 0;
      for (let k = 0; k < length; k += 1) size = size * 256 + b[i + k];
      const end = i + length + size;
      if (!size || end > to) { blur(i, to); return; }
      const nal = avc ? b[i + length] & 31 : (b[i + length] >> 1) & 63;
      if (avc ? nal > 0 && nal < 6 : nal < 32) put(i, end);
      i = end;
    }
  };
}
function videoFrame(b, table, put, blur) {
  const [at, end] = table.stsd || [0, 0];
  const entry = at + 8;
  const kind = end ? text(b, entry + 4, entry + 8) : '';
  let length = 4;
  if (end) boxes(b, entry + 86, Math.min(end, entry + u32(b, entry)), (name, i) => { if (name === 'avcC') length = (b[i + 4] & 3) + 1; if (name === 'hvcC') length = (b[i + 21] & 3) + 1; });
  return frameData(b, kind, length, put, blur);
}
const SEEN = new Set(['vide', 'auxv', 'pict']);
/** 그 자리보다 뒤에서 처음 시작하는 것까지만. starts: 덩이·상자가 시작하는 자리들 */
function until(starts) {
  const list = Float64Array.from(starts).sort();
  return (from, to) => {
    let [lo, hi] = [0, list.length];
    while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid] > from) hi = mid; else lo = mid + 1; }
    return lo < list.length ? Math.min(to, list[lo]) : to;
  };
}
function movieData(b, put, blur) {
  const tracks = new Map();
  const sizes = new Map();
  const list = [];
  const solid = []; // 상자와 그림·소리의 덩이가 시작하는 자리
  boxes(b, 0, b.length, (top, from, to, start) => {
    solid.push(start);
    if (top === 'moov') boxes(b, from, to, (kind, at, end) => {
      if (kind === 'mvex') boxes(b, at, end, (name, i) => { if (name === 'trex') sizes.set(u32(b, i + 4), u32(b, i + 16)); });
      if (kind !== 'trak') return;
      const table = tablesOf(b, at, end);
      const role = table.hdlr ? text(b, table.hdlr[0] + 8, table.hdlr[0] + 12) : '';
      const media = role === 'soun' || SEEN.has(role);
      const [total, place] = placesOf(b, table);
      spend(total * 64);
      if (!media) return;
      for (let c = 0; c < total; c += 1) solid.push(place(c));
      list.push([table, role]);
    });
  });
  // 칸을 틀리게 적은 파일이 있어도 다음 것을 가리지 않게, 다른 그림·소리와 상자까지만.
  // 위치 줄이 그림이나 소리 안을 가리키면 자르지 않아요(그림과 소리를 지울 수 있어서). placeless 가 고치지 않고 물어요.
  const short = until(solid);
  for (const [table, role] of list) {
    const frame = role === 'soun' ? null : videoFrame(b, table, put, blur);
    const each = frame ? (from, to) => frame(from, short(from, to)) : (from, to) => put(from, short(from, to));
    if (table.tkhd) tracks.set(u32(b, table.tkhd[0] + (b[table.tkhd[0]] ? 20 : 12)), each);
    if (frame) samples(b, table, each); else soundData(b, table, each);
  }
  boxes(b, 0, b.length, (top, from, to, start) => {
    let next = start;
    if (top === 'moof') boxes(b, from, to, (kind, at, end) => { if (kind === 'traf') next = fragment(b, start, next, at, end, tracks, sizes); });
  });
}
/** 조각난 동영상의 한 줄 조각: 자리와 크기가 조각마다 적혀 있음. before: 앞 줄이 끝난 자리(기준을 적지 않은 옛 방식) → 이 줄이 끝난 자리 */
function fragment(b, moof, before, from, to, tracks, sizes) {
  let [each, base, size] = [null, before, 0];
  let at = before;
  boxes(b, from, to, (kind, i, end) => {
    const flags = u32(b, i) & 0xffffff;
    if (kind === 'tfhd') {
      const id = u32(b, i + 4);
      let k = i + 8;
      if (flags & 0x20000) base = moof;
      if (flags & 1) { base = u64(b, k); k += 8; }
      if (flags & 2) k += 4;
      if (flags & 8) k += 4;
      size = flags & 16 ? u32(b, k) : sizes.get(id) || 0;
      each = tracks.get(id);
      at = base;
    }
    if (kind !== 'trun') return;
    const width = [0x100, 0x200, 0x400, 0x800].reduce((n, f) => n + (flags & f ? 4 : 0), 0);
    let k = i + 8;
    if (flags & 1) { at = base + (u32(b, k) | 0); k += 4; }
    if (flags & 4) k += 4;
    for (let n = width ? rowsOf([k, end], 0, width, u32(b, i + 4)) : u32(b, i + 4); n > 0 && at < b.length; n -= 1) {
      spend(16);
      const own = flags & 0x200 ? u32(b, k + (flags & 0x100 ? 4 : 0)) : size;
      if (at >= 0 && own) each?.(at, Math.min(b.length, at + own));
      at += own;
      k += width;
      if (!own && !width) break;
    }
  });
  return at;
}

// ---------- WebM·MKV

const OPEN = new Set([0x18538067, 0x1f43b675, 0x1654ae6b, 0xae, 0xa0]); // 안으로 들어가는 묶음: 전체·덩이·줄들·줄·블록 묶음
const CLUSTER = [0x1f, 0x43, 0xb6, 0x75];
const CODECS = { 'V_MPEG4/ISO/AVC': 'avc1', 'V_MPEGH/ISO/HEVC': 'hvc1', V_VP8: 'vp08', V_VP9: 'vp09', V_AV1: 'av01', V_UNCOMPRESSED: 'raw ', V_FFV1: 'FFV1', V_MJPEG: 'MJPG', V_PRORES: 'apcn', 'V_MPEG4/ISO/ASP': 'mp4v', 'V_MPEG4/ISO/SP': 'mp4v' };
function mkvData(b, put, blur) {
  const tracks = new Map();
  let track = null;
  const number = (i, keep) => { // 앞의 0 이 길이를 말하는 수 → [값, 바이트 수]
    const n = Math.clz32(b[i]) - 23;
    if (n > 8 || i + n > b.length) return [-1, 1];
    let v = keep ? b[i] : b[i] & (0xff >> n);
    let ones = !keep && v === (0xff >> n);
    for (let k = 1; k < n; k += 1) { v = v * 256 + b[i + k]; ones &&= b[i + k] === 0xff; }
    return [ones ? Infinity : v, n];
  };
  const known = () => {
    if (!track?.id) return;
    let length = 4;
    if (track.own && track.codec === 'V_MPEG4/ISO/AVC') length = (b[track.own + 4] & 3) + 1;
    if (track.own && track.codec === 'V_MPEGH/ISO/HEVC') length = (b[track.own + 21] & 3) + 1;
    tracks.set(track.id, track.kind === 2 ? put : track.kind === 1 ? frameData(b, CODECS[track.codec] || '', length, put, blur) : null);
  };
  for (let i = 0; i < b.length;) {
    spend(8);
    const [id, a] = number(i, true);
    const [size, z] = number(i + a, false);
    const at = i + a + z;
    if (id < 0 || a > 4 || size < 0 || (size === Infinity && !OPEN.has(id))) { // 길을 잃었으면 다음 덩이부터 다시
      const next = find(b, CLUSTER, i + 1);
      blur(i, next < 0 ? b.length : next);
      if (next < 0) return;
      i = next;
      continue;
    }
    if (id === 0xae) track = {};
    if (OPEN.has(id)) { i = at; continue; }
    const end = Math.min(b.length, at + size);
    if (track && id === 0xd7) { track.id = b[end - 1]; known(); }
    if (track && id === 0x83) { track.kind = b[end - 1]; known(); }
    if (track && id === 0x86) { track.codec = text(b, at, end).replace(/(?<!\0)\0+$/, ''); known(); }
    if (track && id === 0x63a2) { track.own = at; known(); }
    if (id === 0xa3 || id === 0xa1) {
      const [n, w] = number(at, false);
      const each = tracks.get(n);
      const from = at + w + 3;
      if (each && from < end) { if (b[from - 1] & 6 && each !== put) blur(from, end); else each(from, end); }
    }
    i = end;
  }
}

// ---------- AVI

function aviData(b, put, blur) {
  const tracks = [];
  for (let i = 0; i + 8 <= b.length;) {
    spend(8);
    const kind = text(b, i, i + 4);
    if (kind === 'RIFF' || kind === 'LIST') { i += 12; continue; }
    if (!/^[\x20-\x7e]{4}$/.test(kind)) { blur(i, b.length); return; }
    const [at, end] = [i + 8, Math.min(b.length, i + 8 + le32(b, i + 4))];
    if (kind === 'strh') tracks.push({ role: text(b, at, at + 4), codec: text(b, at + 4, at + 8) });
    if (kind === 'strf' && tracks.at(-1)?.role === 'vids') tracks.at(-1).codec = le32(b, at + 16) ? text(b, at + 16, at + 20) : 'raw ';
    if (/^\d\d(?:wb|pc|db|dc)$/.test(kind) && end > at) {
      const codec = tracks[Number(kind.slice(0, 2))]?.codec || '';
      if (/wb|pc/.test(kind)) put(at, end);
      else frameData(b, NALS.avc.test(codec) ? 'H264' : codec, 4, put, blur)(at, end); // AVI 의 H.264 는 조각 앞에 길이가 없음
    }
    i = end + (end & 1);
  }
}

// ---------- 나머지

const CHUNKS = new Set(['VP8 ', 'VP8L', 'ALPH', 'ANMF']);
function webpData(b, put) {
  for (let i = 12; i + 8 <= b.length;) {
    spend(8);
    const end = Math.min(b.length, i + 8 + le32(b, i + 4));
    if (CHUNKS.has(text(b, i, i + 4))) put(i + 8, end);
    i = end + (end & 1);
  }
}
/** PNG 는 조각마다 확인 숫자가 있어 정해진 조각만 고쳐요. 끝 조각 뒤에 붙은 것은 보통 자리 */
function pngData(b, put, blur) {
  let i = 8;
  for (let last = false; !last && i + 12 <= b.length;) {
    spend(8);
    const end = i + 12 + u32(b, i);
    if (end > b.length) { i = b.length; break; }
    const kind = text(b, i + 4, i + 8);
    if (kind === 'IDAT' || kind === 'fdAT') put(i + 8, end - 4);
    last = kind === 'IEND';
    i = end;
  }
  blur(8, i);
}
/** GIF 의 칸을 차례로: each('ext'|'image', 시작, 끝, 내용이 시작하는 자리). → 그림이 끝난 자리, 길을 잃으면 음수(그 자리) */
export function gifParts(b, each) {
  let i = 13 + (b[10] & 0x80 ? 3 * 2 ** ((b[10] & 7) + 1) : 0);
  while (i < b.length) {
    const from = i;
    if (b[i] === 0x3b) return i + 1;
    if (b[i] === 0x21) i += 2;
    else if (b[i] === 0x2c) i += 11 + (b[i + 9] & 0x80 ? 3 * 2 ** ((b[i + 9] & 7) + 1) : 0);
    else return -i;
    const body = i;
    while (b[i]) { spend(8); i += b[i] + 1; }
    if (i >= b.length) return -from;
    i += 1;
    each(b[from] === 0x21 ? 'ext' : 'image', from, i, body);
  }
  return i;
}
function psdData(b, put, blur) {
  const big = b[5] === 2;
  const long = (i) => (big ? u64(b, i) : u32(b, i));
  const word = big ? 8 : 4;
  let i = 30 + u32(b, 26); // 머리, 색 표
  i += 4 + u32(b, i); // 덧붙인 자료(위치는 여기에)
  const end = i + word + long(i);
  if (!(end <= b.length)) { blur(i, b.length); return; }
  put(end, b.length); // 다 합친 그림
  blur(i, end); // 층: 끼워 넣은 파일도 있어 고치지는 않고 보기만
  let p = i + word * 2;
  let [size, n] = [0, Math.abs((u16(b, p) << 16) >> 16)];
  for (p += 2; n > 0 && p + 18 < end; n -= 1) {
    const count = Math.min(u16(b, p + 16), 64);
    p += 18;
    for (let k = 0; k < count; k += 1, p += 2 + word) { spend(8); size += long(p + 2); }
    p += 12;
    p += 4 + u32(b, p);
  }
  if (!n && p + size <= end) put(p, p + size);
}
function jpegs(b, put) { for (let from = 0; from >= 0; from = find(b, SOI, from + 2)) { spend(16); jpegData(b, from, b.length, put); } }
const DATA = {
  'image/jpeg': jpegs, 'image/webp': webpData, 'image/png': pngData, raw: rawData, movie: movieData, mkv: mkvData, avi: aviData, psd: psdData,
  heic: (b, put, blur) => { itemData(b, put); movieData(b, put, blur); },
  jxl: (b, put) => boxes(b, 0, b.length, (kind, at, to) => { if (/^jxl[cp]$/.test(kind)) put(at, to); }),
  'image/gif': (b, put, blur) => { const end = gifParts(b, () => {}); put(0, Math.abs(end)); if (end < 0) blur(-end, b.length); }, // 덧붙인 칸은 placeless 가 이어서 따로 봄
};
/**
 * data: 그림·소리 자료(읽지도 고치지도 않음), blur: 어디까지 그림인지 모르거나 정해진 자리만 고쳐야 하는 곳(고치지 않고 좌표가 있는지 읽기만).
 * 일의 한도를 넘으면 TIRED 를 던져요.
 */
export function dataOf(b, shape) {
  const [data, blur] = [[], []];
  const add = (list) => (from, to) => {
    const last = list.at(-1);
    if (last && last[1] === from) last[1] = Math.max(to, from);
    else if (to > from) { spend(16); list.push([from, to]); }
  };
  DATA[shape]?.(b, add(data), add(blur));
  return { data: merged(data, b.length), blur: merged(blur, b.length) };
}

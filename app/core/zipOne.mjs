// 파일 하나를 zip 으로 묶어요(sendFit.mjs 의 pack). 압축은 플랫폼의 CompressionStream 이 해요.
// 이름은 UTF-8 로 적고 그렇다고 표시해서(머리의 11번 비트) macOS·iPhone·Windows 어디서 풀어도 한글이 깨지지 않아요.
const PIECE = 1024 * 1024;
const UTF8 = 0x0800;
const DEFLATE = 8;

let table = null;
function crc32(b, was) {
  table ||= Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  let c = ~was;
  for (let i = 0; i < b.length; i += 1) c = table[(c ^ b[i]) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}

/** 칸들을 [바이트 수, 값]으로 이어 적어요(작은 자리부터) */
function fields(list, name = null) {
  const out = new Uint8Array(list.reduce((n, [size]) => n + size, 0) + (name?.length || 0));
  let at = 0;
  for (const [size, value] of list) for (let k = 0; k < size; k += 1) { out[at] = Math.floor(value / 256 ** k) & 255; at += 1; }
  if (name) out.set(name, at);
  return out;
}

function dosTime(ms) {
  const d = new Date(ms);
  if (!(d.getFullYear() >= 1980 && d.getFullYear() < 2108)) return [0, 0x21];
  return [(d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()];
}

export const canZip = () => { try { return !!new CompressionStream('deflate-raw'); } catch { return false; } }; // iOS 16.4 부터

/** read(처음, 개수) → 바이트. 다 묶은 것이 max 바이트를 넘게 되면 바로 그만두고 null → 이어 붙일 조각들 */
export async function zipOne({ name, size, at = Date.now() }, read, max) {
  const label = new TextEncoder().encode(name.normalize('NFC'));
  const room = max - (30 + 46 + 22 + label.length * 2);
  const { readable, writable } = new CompressionStream('deflate-raw');
  const [from, to] = [readable.getReader(), writable.getWriter()];
  const out = [];
  let [crc, packed] = [0, 0];
  const feed = (async () => {
    for (let i = 0; i < size; i += PIECE) {
      const want = Math.min(PIECE, size - i);
      const b = await read(i, want);
      if (b.length !== want) throw new Error('short');
      crc = crc32(b, crc);
      await to.write(b);
    }
    await to.close();
  })();
  feed.catch((e) => { to.abort(e).catch(() => {}); });
  try {
    for (;;) {
      const { done, value } = await from.read();
      if (done) break;
      packed += value.length;
      if (packed > room) return null;
      out.push(value);
    }
    await feed;
  } finally { from.cancel().catch(() => {}); }
  const [time, day] = dosTime(at);
  const same = [[2, 20], [2, UTF8], [2, DEFLATE], [2, time], [2, day], [4, crc], [4, packed], [4, size], [2, label.length], [2, 0]];
  const head = fields([[4, 0x04034b50], ...same], label);
  const list = fields([[4, 0x02014b50], [2, (3 << 8) | 20], ...same, [2, 0], [2, 0], [2, 0], [4, 0o100644 * 65536], [4, 0]], label); // 3: 권한을 적는 방식(rw-r--r--)
  const end = fields([[4, 0x06054b50], [2, 0], [2, 0], [2, 1], [2, 1], [4, list.length], [4, head.length + packed], [2, 0]]);
  return [head, ...out, list, end];
}

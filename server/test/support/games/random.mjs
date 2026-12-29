// 대화방 게임의 서버 무작위(씨앗 약속·공개)와, 앱이 같은 결과를 다시 계산하는 데 쓰는 순수 함수예요.
// 이 파일의 사본이 server/src/games/random.mjs 에 있어요(서버는 server/src 만 배포). 고치면 함께 맞춰요(app/test/games.test.mjs 가 같은지 봐요).
// Mac 메인·화면, 폰 웹 화면, 방 서버(Node)에서 똑같이 돌아야 해서 node:crypto·WebCrypto 없이 SHA-256·HMAC 을 직접 계산해요(동기 함수).
//
// 순서(arch.md 3.5)
//   1. 카드를 만들 때 서버가 32바이트 씨앗(seed, 16진 64자)을 만들고 seedHash = sha256(seed 바이트)만 공개해요.
//   2. 시작할 때 시작한 사람의 앱이 무작위 salt 를 보태요(서버는 이미 씨앗을 약속했으니 salt 를 보고 씨앗을 바꿀 수 없어요).
//   3. 모든 뽑기는 draw(seed, salt, gameId, label, i, n) 로만 해요. 끝나면(끝·취소) 씨앗을 공개하고 앱이 다시 계산해 맞춰 봐요.

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const rotr = (x, n) => (x >>> n) | (x << (32 - n));

/** SHA-256(바이트) → 32바이트 */
export function sha256(bytes) {
  const len = bytes.length;
  const total = Math.ceil((len + 9) / 64) * 64;
  const buf = new Uint8Array(total);
  buf.set(bytes);
  buf[len] = 0x80;
  const bits = len * 8;
  const view = new DataView(buf.buffer);
  view.setUint32(total - 8, Math.floor(bits / 0x100000000));
  view.setUint32(total - 4, bits >>> 0);
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) ov.setUint32(i * 4, h[i]);
  return out;
}

/** HMAC-SHA256(열쇠 바이트, 글 바이트) → 32바이트 */
export function hmacSha256(key, msg) {
  let k = key.length > 64 ? sha256(key) : key;
  const pad = new Uint8Array(64);
  pad.set(k);
  const inner = new Uint8Array(64 + msg.length);
  const outer = new Uint8Array(64 + 32);
  for (let i = 0; i < 64; i++) { inner[i] = pad[i] ^ 0x36; outer[i] = pad[i] ^ 0x5c; }
  inner.set(msg, 64);
  outer.set(sha256(inner), 64);
  return sha256(outer);
}

export const utf8 = (text) => new TextEncoder().encode(String(text));
export const toHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
export function fromHex(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}
// 씨앗: 16진 64자(32바이트). salt: 시작한 사람의 앱이 보탠 값(영문·숫자·-·_ 8~64자). 바로 시작하는 게임은 만든 사람의 앱이 보태요.
export const SEED_RE = /^[0-9a-f]{64}$/;
export const SALT_RE = /^[A-Za-z0-9_-]{8,64}$/;
/** 씨앗 약속 값: sha256(씨앗 바이트)의 16진 */
export const seedHashOf = (seed) => toHex(sha256(fromHex(seed)));

/** 앱이 보탤 salt 를 만들어요(crypto.getRandomValues 가 있는 곳에서만). */
export function newSalt() {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return toHex(bytes);
}

/**
 * 뽑기 하나: HMAC-SHA256(seed, "ohabout/game/v1|gameId|salt|label|i|j") 앞 4바이트로 0~n-1 정수를 만들어요.
 * 2^32 를 n 으로 나눠 떨어지지 않는 끝부분이 나오면 j 를 올려 다시 뽑아요(거부 표본, 치우침 없음).
 */
export function draw(seed, salt, gameId, label, i, n) {
  if (!Number.isSafeInteger(n) || n < 1 || n > 0x100000000) throw new Error('뽑을 개수가 올바르지 않아요.'); // hangul-ok: internal error text, never shown to users
  const key = fromHex(seed);
  const limit = 0x100000000 - (0x100000000 % n);
  for (let j = 0; j < 64; j++) {
    const mac = hmacSha256(key, utf8(`ohabout/game/v1|${gameId}|${salt}|${label}|${i}|${j}`));
    const x = ((mac[0] << 24) | (mac[1] << 16) | (mac[2] << 8) | mac[3]) >>> 0;
    if (x < limit) return x % n;
  }
  return 0; // 64번 연달아 걸릴 확률은 사실상 0 이에요(n 이 아주 클 때도 1/2^64 보다 작음).
}

/**
 * 한 단계(step: 시작 0, 그 뒤는 수 번호)에서 쓰는 뽑기 도구. 같은 단계 안에서 같은 이름(label)을 다시 쓰면 i 가 1씩 올라가요.
 * 단계 번호를 이름에 넣어, 서버가 요청마다 새로 만들어도 다시 계산할 때와 같은 값이 나와요.
 * log 에는 뽑은 것을 차례로 남겨요(공정성 확인 창의 "뽑기 목록").
 */
export function makeRand({ seed, salt, gameId, step }) {
  const counters = new Map();
  const log = [];
  const int = (label, n) => {
    const full = `${step}:${label}`;
    const i = counters.get(full) || 0;
    counters.set(full, i + 1);
    const value = draw(seed, salt, gameId, full, i, n);
    log.push({ label: full, i, n, value });
    return value;
  };
  // Fisher–Yates(사다리의 shuffled 와 같은 알고리즘)
  const shuffle = (label, list) => {
    const out = [...list];
    for (let k = out.length - 1; k > 0; k--) {
      const j = int(label, k + 1);
      [out[k], out[j]] = [out[j], out[k]];
    }
    return out;
  };
  return { int, shuffle, log };
}

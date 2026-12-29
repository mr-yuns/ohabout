// 폰에 보낼 도구 결과 이미지(원격 내 AI 의 'ai.image', docs/remote-ai.md): 답 카드의 작은 그림(thumb)과 크게 볼 때의 선명한 그림(full).
// 그림을 푸는 일은 메인을 멈추므로 둘 다 한 줄로 하나씩만 하고(queue), 만든 것은 종류마다 따로 기억해요(작은 그림 64개, 선명한 그림 6개).
// 메인이 오래 멈춰 화면(창 끌기·IPC)이 얼지 않게(fix-review 14): 줄이기는 'good' 품질로, 단계마다 앞 단계에서 줄인 판을 다시 줄이고(같은 크기는 한 번만),
// 투명 확인은 64px 판의 비트맵으로, 단계 사이에는 한 번씩 쉬어(setImmediate) 쌓인 입력·IPC 를 먼저 처리해요.
// 머리에 적힌 크기가 너무 큰 그림(압축 폭탄)은 풀기 전에 거절해요. Electron 의 nativeImage 는 decode 로 받아(시험에서는 가짜를 넘김).
//
// 원격 한 번에 실을 수 있는 크기: 서버는 잠긴 body 하나를 256K 글자까지 넘기고(REMOTE_BODY_MAX), 잠그면 data URL 이 약 4/3 배가 돼요.
// 그래서 작은 그림은 180K 글자 안의 한 조각, 선명한 그림은 AI_FULL_PART 글자씩 나눠 보내요(폰이 차례로 받아 이어 붙임).
// 선명한 그림의 상한(1M 글자 ≈ JPEG 750KB, 잠그면 약 1.4M 글자)은 서버의 사람마다 10초에 4MB 한도(remoteBytesPer10s)를
// 진행 중 이벤트와 나눠 쓰도록 그 3분의 1쯤으로 잡았어요.
import { t } from '../core/i18n/index.mjs';
export const AI_IMAGE_EDGE_MAX = 8000; // 머리에 적힌 가로·세로가 이보다 크면 풀지 않음
export const AI_THUMB = { steps: [[640, 70], [480, 70], [320, 70], [200, 70]], maxChars: 180 * 1024, keep: 64 };
export const AI_FULL = { edge: 2560, steps: [[2560, 90], [2560, 80], [2048, 85], [1600, 85], [1280, 80]], maxChars: 1024 * 1024, keep: 6 };
export const AI_FULL_PART = 180 * 1024; // 선명한 그림 한 조각의 글자 수
export const AI_FULL_PARTS_MAX = Math.ceil(AI_FULL.maxChars / AI_FULL_PART);

const tooBig = () => t('main.remoteImage.tooBig');
const PASS = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
const dataUrl = (mime, buf) => `data:${mime};base64,${Buffer.from(buf).toString('base64')}`;

// 투명한 칸이 있는지(BGRA·RGBA 모두 네 번째 바이트가 알파)
function hasAlpha(img) {
  const bm = img.toBitmap?.();
  if (!bm?.length) return false;
  for (let i = 3; i < bm.length; i += 4) if (bm[i] !== 255) return true;
  return false;
}

const tick = () => new Promise((r) => setImmediate(r));
/** 긴 변을 edge 이하로(이미 작으면 그대로, 줄이기는 'good' 품질) */
function scaleTo(img, edge) {
  const { width, height } = img.getSize();
  const k = Math.min(1, edge / Math.max(width, height, 1));
  if (k === 1) return img;
  return img.resize({ width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)), quality: 'good' });
}

/** 작은 그림: 긴 변 640px 부터 줄여 가며 JPEG 70 으로, 180K 글자 안에 드는 첫 판. */
export async function thumbOf(img) {
  let cur = img;
  for (const [edge, q] of AI_THUMB.steps) {
    cur = scaleTo(cur, edge);
    const out = dataUrl('image/jpeg', cur.toJPEG(q));
    if (out.length <= AI_THUMB.maxChars) return out;
    await tick();
  }
  throw new Error(tooBig());
}

/**
 * 선명한 그림: 긴 변이 2560px 이하이고 원본이 상한 안이면 원본 그대로(투명·움직임·픽셀 그대로).
 * 아니면 2560px → 2048 → 1600 → 1280 으로 줄여 가며, 투명한 그림은 PNG 를 먼저, 그 밖에는 JPEG(90 → 80·85)로 상한 안에 드는 첫 판.
 * @param {{bytes:Buffer, mime:string}} src @param {{width:number,height:number}} size 머리에서 읽은 크기 @param {(b:Buffer)=>any} decode
 */
export async function fullOf(src, size, decode) {
  if (PASS.has(src.mime) && Math.max(size.width, size.height) <= AI_FULL.edge) {
    const out = dataUrl(src.mime, src.bytes);
    if (out.length <= AI_FULL.maxChars) return out;
  }
  const img = decode(src.bytes);
  await tick();
  // 투명한지는 작은 판(64px)의 비트맵으로 봐요(2560px 비트맵 전체를 훑지 않게)
  const alpha = src.mime !== 'image/jpeg' && hasAlpha(scaleTo(img, 64));
  let cur = img;
  let tried = false;
  for (const [edge, q] of AI_FULL.steps) {
    if (tried) await tick();
    tried = true;
    cur = scaleTo(cur, edge); // 같은 크기는 그대로, 작아질 때만 앞 판에서 줄임
    if (alpha) {
      const png = dataUrl('image/png', cur.toPNG());
      if (png.length <= AI_FULL.maxChars) return png;
    }
    const jpg = dataUrl('image/jpeg', cur.toJPEG(q));
    if (jpg.length <= AI_FULL.maxChars) return jpg;
  }
  throw new Error(tooBig());
}

/** 선명한 그림의 한 조각(part 번째, 0부터). 조각 수·전체 글자 수를 함께 돌려줘 폰이 이어 붙인 것을 확인해요. */
export function fullPart(src, part) {
  const parts = Math.max(1, Math.ceil(src.length / AI_FULL_PART));
  if (!Number.isSafeInteger(part) || part < 0 || part >= parts) return null;
  return { src: src.slice(part * AI_FULL_PART, (part + 1) * AI_FULL_PART), part, parts, total: src.length };
}

/**
 * @param {object} o
 * @param {(ref:string) => {bytes:Buffer, mime:string}} o.read 보관한 이미지(참조 모양은 읽는 쪽이 다시 봄)
 * @param {(b:Buffer) => ({width:number,height:number}|null)} o.sizeOf 머리에서 크기 읽기(풀지 않음)
 * @param {(b:Buffer) => any} o.decode nativeImage.createFromBuffer
 * @param {number} [o.edgeMax] 머리에 적힌 가로·세로 상한
 * @param {() => void} [o.check] 부를 때마다 먼저(로그인 확인 등). 던지면 그대로
 */
export function remoteImages({ read, sizeOf, decode, check = () => {}, edgeMax = AI_IMAGE_EDGE_MAX }) {
  const caches = { thumb: new Map(), full: new Map() };
  const keep = { thumb: AI_THUMB.keep, full: AI_FULL.keep };
  let queue = Promise.resolve();
  const make = (kind, ref) => {
    check();
    const cache = caches[kind];
    const hit = cache.get(ref);
    if (hit) { cache.delete(ref); cache.set(ref, hit); return Promise.resolve(hit); }
    const job = queue.then(async () => {
      const src = read(ref);
      const size = sizeOf(src.bytes);
      if (!size || !size.width || !size.height || size.width > edgeMax || size.height > edgeMax) throw new Error(tooBig());
      const out = kind === 'full' ? await fullOf(src, size, decode) : await thumbOf(decode(src.bytes));
      cache.set(ref, out);
      if (cache.size > keep[kind]) cache.delete(cache.keys().next().value);
      return out;
    });
    queue = job.catch(() => {});
    return job;
  };
  return {
    thumb: (ref) => make('thumb', ref),
    full: (ref) => make('full', ref),
    clear: () => { caches.thumb.clear(); caches.full.clear(); },
    sizes: () => ({ thumb: caches.thumb.size, full: caches.full.size }),
  };
}

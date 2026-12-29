// 20MB(FILE_MAX)가 넘는 동영상을 줄여서 보내기(D-27). 줄이는 일은 iPhone 부품(OhaboutVideoFit.swift)이 화면 밖에서 하고, 여기서는 넘기고 받고 어디까지 했는지를 알려요.
//   · 사진 판에서 고른 것은 보관함의 번호로 줄여서, 큰 원본이 웹 화면을 거치지 않아요(그동안 화면에는 이름·크기·첫 장면만 든 빈 파일을 둠, holdVideo).
//   · 고르기 창(pickFile.js)에서 받아 둔 것도 부품이 그 자리에서 읽고(holdPicked), 카메라에서 온 것은 조각으로 넘겨요.
//   · 차례·이어받기·그만두기는 Mac 과 같은 것을 써요(@app/lib/fitJobs.js).
//   · 줄인 것은 그 파일에 묶어 둬요(made). 입력칸이 줄이던 것을 보내는 사이에 끝나도 보낼 줄이 다시 줄이지 않고 그것을 써요.
//   · 앱이 뒤로 가 iOS 가 멈추면 앞으로 왔을 때 다시 하고, 로그인이 바뀌면 모두 그만두고 지워요(roomDraft.js forgetRoomDrafts). 쓴 임시 파일은 끝나는 대로 부품이 지워요.
// 부품이 없는 곳(Android·브라우저)은 canFit 이 거짓이라 지금처럼 "20MB가 넘어 보낼 수 없어요"예요.
import { createFits } from '@app/lib/fitJobs.js';
import { FILE_MAX } from '@core/content.mjs';
import { t as tNow } from '@core/i18n/index.mjs';
import { fitSide, fitTarget, fittable, movieSeconds } from '@core/videoFit.mjs';
import { PIECE, bytesOf, hasPhotosPlugin, photosPlugin, pickPlugin, readMade } from './photosPlugin.js';
import { bytesToBase64 } from './shareFile.js';

/** 앱이 앞에 있을 때까지 */
const awake = () => new Promise((done) => {
  const look = () => { if (document.visibilityState !== 'visible') return; document.removeEventListener('visibilitychange', look); setTimeout(done, 300); };
  document.addEventListener('visibilitychange', look);
  look();
});
/** 시험에서 바꿔 끼우는 것 */
export const env = { plugin: photosPlugin, picker: pickPlugin, able: hasPhotosPlugin, awake };

const held = new WeakMap(); // 사진 판의 큰 동영상 대신 둔 빈 파일 → { photo: 보관함의 번호 | picked: 고르기 창에서 받아 둔 번호, size, seconds, poster: Blob|null }
/** 보관함의 큰 동영상 대신 화면에 둘 빈 파일. big: 부품의 답(prepare) */
export const holdVideo = (photo, big) => hold({ photo }, big);
/** 고르기 창에서 받아 둔 큰 동영상도 같게. 원본은 부품이 들고 있다가, 줄였거나 입력칸에서 뺐거나 보낼 수 없게 되면 바로 지워요(letGo). 보내기 취소는 되돌릴 수 있어 두고, 되돌리지 않아 아무 데서도 쓰지 않게 되면 지워요 */
export function holdPicked(picked, big) { const file = hold({ picked }, big); unused?.register(file, picked); return file; }
const forget = (id) => { env.picker.release({ id }).catch(() => {}); };
const unused = globalThis.FinalizationRegistry ? new FinalizationRegistry(forget) : null; // 오래된 Android 웹 화면에는 없어요(고르기 부품도 없음)
function hold(where, { name, mime, size, seconds, poster }) {
  const file = new File([], name, { type: mime });
  held.set(file, { ...where, size, seconds, poster: poster ? new Blob([bytesOf(poster)], { type: 'image/jpeg' }) : null });
  return file;
}
/** 쓰지 않게 된 것: 고르기 창에서 받아 둔 원본을 지워요 */
export const letGo = (blob) => { const id = held.get(blob)?.picked; if (id) forget(id); };
/** 부품이 들고 있는 원본과 줄이던 것을 모두 지워요: 로그인이 바뀔 때, 그리고 웹 화면이 다시 시작할 때(앞 화면이 번호를 잃은 것). 이 일이 없는 옛 앱에서는 앱을 새로 켤 때 지워요 */
export const clearHeld = () => { for (const p of [env.plugin, env.picker]) p.clear().catch(() => {}); };
export const heldVideo = (blob) => held.get(blob) || null;

/** 줄여야 보낼 수 있는 파일인지 */
export const needsFit = (blob) => !!blob && (held.has(blob) || blob.size > FILE_MAX);

const sideOf = async (blob) => {
  const seconds = held.get(blob)?.seconds ?? await movieSeconds(blob.size, async (from, count) => new Uint8Array(await blob.slice(from, from + count).arrayBuffer())).catch(() => null);
  return fitSide(seconds, FILE_MAX);
};
/** 한도를 넘는 이 파일을 줄여 보낼 수 있는지. 동영상이 아니거나, 줄여도 알아보기 어려울 만큼 길면 false(시작하기 전에 알림) */
export const canFit = async (blob) => env.able() && fittable(blob.name) && !!(await sideOf(blob));

const PROBLEMS = { no_space: 'mobile.composer.keepFailed', gone: 'mobile.composer.fileUnreadable', offline: 'mobile.photos.offline', cancelled: '' };
/** 부품의 까닭 → 사람에게 보일 오류. 모르는 까닭이면 지금처럼 "20MB가 넘어 보낼 수 없어요" */
function problem(e, name) {
  const code = e?.code in PROBLEMS ? e.code : 'file_too_large';
  if (code !== 'cancelled') console.error('[video] fit failed', e?.code || e?.message || e);
  const key = code === 'file_too_large' ? 'mobile.composer.fileTooBig' : PROBLEMS[code];
  return Object.assign(new Error(key ? tNow(key, { name }) : '', { cause: e }), { code });
}
const AGAIN = 5; // 앱이 앞뒤로 오갈 때 다시 해 보는 횟수
const fits = createFits({
  work: (blob, id, how) => shrink(env.plugin, blob, `fit-${id}`, how),
  stop: (id) => { env.plugin.release({ id: `fit-${id}` }).catch(() => {}); },
  problem,
});
const made = new WeakMap(); // 줄인 파일 → 줄여서 만든 File
/** 파일 하나를 한도 안으로 줄여요 → 새 File(이름과 형식은 그대로). 이미 줄인 파일이면 그때 만든 것 */
export const fitVideo = (blob, key) => (made.has(blob) ? Promise.resolve(made.get(blob)) : fits.fit(blob, key));

async function shrink(plugin, blob, id, { or, at }) {
  const side = await or(sideOf(blob));
  if (!side) throw Object.assign(new Error(''), { code: 'too_large' });
  const { photo, picked } = held.get(blob) || {};
  const near = photo ? { photo } : picked ? { picked } : null; // 원본이 이미 부품 쪽에 있음
  const copy = near ? 0 : 0.3; // 고리에서 원본을 넘기는 몫
  const ear = plugin.addListener('photoProgress', (e) => { if (e.id === id) at(copy + (0.95 - copy) * e.part); });
  const name = blob.name;
  let there = !!near;
  try {
    for (let n = 1; ; n += 1) {
      try {
        if (!there) {
          await or(plugin.fitOpen({ id, name, size: blob.size }));
          for (let from = 0; from < blob.size; from += PIECE) {
            const bytes = await or(blob.slice(from, from + PIECE).arrayBuffer().catch(() => { throw Object.assign(new Error(''), { code: 'gone' }); }));
            await or(plugin.fitWrite({ id, data: bytesToBase64(new Uint8Array(bytes)) }));
            at(copy * Math.min(1, (from + PIECE) / blob.size));
          }
          there = true;
        }
        const { size } = await or(plugin.fit({ id, name, side, max: FILE_MAX, target: fitTarget(FILE_MAX), ...near }));
        const parts = await or(readMade(plugin, id, size, () => {}, (part) => at(0.95 + 0.05 * part)));
        const small = new File(parts, name, { type: blob.type || (/\.mov$/i.test(name) ? 'video/quicktime' : 'video/mp4') });
        made.set(blob, small);
        letGo(blob);
        return small;
      } catch (e) {
        if (e?.code !== 'interrupted' || n >= AGAIN) throw e;
        await or(env.awake());
      }
    }
  } finally {
    ear.then((h) => h.remove(), () => {});
    plugin.release({ id }).catch(() => {});
  }
}

/** 그만두기: 이 파일들(key) · 모두(로그인이 바뀜) */
export const stopFit = fits.stop;
export const stopFits = fits.stopAll;
/** 이 파일들 가운데 줄이는 중인 것이 어디까지 왔는지(0~1). 없으면 null · 그리기용 */
export const fitPart = fits.part;
export const useFit = fits.use;

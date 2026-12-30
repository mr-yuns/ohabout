// 큰 사진·동영상·파일을 줄여서 보내기(D-27)의 폰 쪽. 얼마부터 어느 크기로 줄일지는 @core/sendFit.mjs 가 정해요(Mac 과 같은 값).
//   · 동영상은 iPhone 부품(OhaboutVideoFit.swift)이 화면 밖에서 줄이고, 여기서는 넘기고 받고 어디까지 했는지를 알려요. 부품이 없는 곳(Android·브라우저)은 줄이지 않아요.
//     사진 판에서 고른 20MB 넘는 것은 보관함의 번호로 줄여서, 큰 원본이 웹 화면을 거치지 않아요(그동안 화면에는 이름·크기·첫 장면만 든 빈 파일을 둠, holdVideo).
//     고르기 창(pickFile.js)에서 받아 둔 것도 부품이 그 자리에서 읽고(holdPicked), 카메라에서 온 것은 조각으로 넘겨요.
//   · 사진과 다른 파일(zip)은 화면 밖 일꾼(@app/lib/sendFit.js)이 해요. 고르기 창에 받아 둔 큰 파일은 조각으로 읽어 묶어요.
//   · 줄이지 못했거나 별로 작아지지 않으면 원본을 보내요. 원본이 20MB(FILE_MAX)를 넘을 때만 보낼 수 없다고 알려요.
//   · 화질이 원본이거나(mediaQuality.js) [파일]로 고른 것(keepOriginal)은 20MB 를 넘을 때만 줄여요.
//   · 줄일지는 canFit 이 정해 적어 둬요(wants). 채널·다이렉트 메시지·스레드의 입력칸만 불러서, 에이전트 입력칸의 파일은 그대로예요.
//   · 차례·이어받기·그만두기는 Mac 과 같은 것을 써요(@app/lib/fitJobs.js).
//   · 줄인 것은 그 파일에 묶어 둬요(made). 입력칸이 줄이던 것을 보내는 사이에 끝나도 보낼 줄이 다시 줄이지 않고 그것을 써요.
//   · 앱이 뒤로 가 iOS 가 멈추면 앞으로 왔을 때 다시 하고, 로그인이 바뀌면 모두 그만두고 지워요(roomDraft.js forgetRoomDrafts). 쓴 임시 파일은 끝나는 대로 부품이 지워요.
import { createFits } from '@app/lib/fitJobs.js';
import { FILE_MAX } from '@core/content.mjs';
import { t as tNow } from '@core/i18n/index.mjs';
import { fitPlan, isPhoto, mayFit } from '@core/sendFit.mjs';
import { fittable } from '@core/videoFit.mjs';
import { fitPhoto, packFile, parts } from '@app/lib/sendFit.js';
import { readMediaQuality } from './mediaQuality.js';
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

const held = new WeakMap(); // 부품이 들고 있는 큰 파일 대신 둔 빈 파일 → { photo: 보관함의 번호 | picked: 고르기 창에서 받아 둔 번호, size, seconds?, poster: Blob|null }
/** 보관함의 큰 동영상 대신 화면에 둘 빈 파일. big: 부품의 답(prepare) */
export const holdVideo = (photo, big) => hold({ photo }, big);
/** 고르기 창에서 받아 둔 큰 동영상·파일도 같게. 원본은 부품이 들고 있다가, 줄였거나 입력칸에서 뺐거나 보낼 수 없게 되면 바로 지워요(letGo). 보내기 취소는 되돌릴 수 있어 두고, 되돌리지 않아 아무 데서도 쓰지 않게 되면 지워요 */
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

const wants = new WeakMap(); // 줄여 보낼 파일 → 어떻게 줄일지(fitPlan). 아직 읽어 보는 중이면 null
const asIs = new WeakSet(); // 원본으로 보낼 파일
/** [파일]로 고른 것: 한도 안이면 손대지 않아요 */
export const keepOriginal = (files) => { for (const f of files) asIs.add(f); };

/** 줄이는 중이거나 줄일 파일인지. 다 줄였어도 줄인 것(made)으로 바꾸기 전까지는 참이에요: 보낼 줄이 원본을 올리지 않게 */
export const needsFit = (blob) => !!blob && (held.has(blob) || wants.has(blob) || blob.size > FILE_MAX || (made.has(blob) && made.get(blob) !== blob));

async function bytesAt(blob, from, count) {
  const id = held.get(blob)?.picked;
  if (!id) return new Uint8Array(await blob.slice(from, from + count).arrayBuffer().catch(() => { throw Object.assign(new Error(''), { code: 'gone' }); }));
  const out = new Uint8Array(count);
  for (let at = 0; at < count;) {
    const some = bytesOf((await env.picker.read({ id, from: from + at, count: Math.min(PIECE, count - at) })).data);
    if (!some.length) return out.slice(0, at);
    out.set(some, at);
    at += some.length;
  }
  return out;
}
const sizeOf = (blob) => held.get(blob)?.size || blob.size;
const able = { film: () => env.able(), photo: () => parts.photos(), pack: () => parts.zips() };
const how = (blob) => ({ max: FILE_MAX, original: asIs.has(blob) || readMediaQuality() === 'original' });
const facts = (blob) => ({ name: blob.name, type: blob.type, size: sizeOf(blob), seconds: held.get(blob)?.seconds });
async function planOf(blob) {
  const plan = await fitPlan(facts(blob), (from, count) => bytesAt(blob, from, count), how(blob));
  return plan && able[plan.way]() ? plan : null;
}
/** 이 파일을 보낼 수 있는지. 줄일 것이면 적어 둬요(needsFit, 줄일 수도 있으면 부르자마자). 한도를 넘는데 줄일 수 없으면(너무 긴 동영상, 이미 눌러 담은 형식) false: 시작하기 전에 알림 */
export async function canFit(blob) {
  if (made.has(blob)) return true;
  if (mayFit(facts(blob), how(blob))) wants.set(blob, null);
  const plan = await planOf(blob).catch(() => null);
  if (plan && !made.has(blob)) wants.set(blob, plan); else wants.delete(blob);
  return !!plan || sizeOf(blob) <= FILE_MAX;
}

const PROBLEMS = { no_space: 'mobile.composer.keepFailed', gone: 'mobile.composer.fileUnreadable', offline: 'mobile.photos.offline', cancelled: '' };
/** 부품의 까닭 → 사람에게 보일 오류. 모르는 까닭이면 지금처럼 "20MB가 넘어 보낼 수 없어요" */
function problem(e, name) {
  const code = e?.code in PROBLEMS ? e.code : 'file_too_large';
  if (code !== 'cancelled') console.error('[fit] failed', e?.code || e?.message || e);
  const key = code === 'file_too_large' ? 'mobile.composer.fileTooBig' : PROBLEMS[code];
  return Object.assign(new Error(key ? tNow(key, { name }) : '', { cause: e }), { code });
}
const AGAIN = 5; // 앱이 앞뒤로 오갈 때 다시 해 보는 횟수
const fits = createFits({
  work: shrink,
  lane: (blob) => (fittable(blob.name) ? 'film' : isPhoto(blob) ? 'photo' : 'pack'),
  stop: (id) => { env.plugin.release({ id: `fit-${id}` }).catch(() => {}); },
  problem,
});
const made = new WeakMap(); // 파일 → 줄여서 만든 File. 원본을 보내기로 했으면 그 파일
/** 파일 하나를 줄여요 → 새 File(형식이 바뀌면 이름의 끝도 바뀜), 줄이지 못하면 원본 그대로. 이미 줄인 파일이면 그때 만든 것 */
export const fitFile = (blob, key) => (made.has(blob) ? Promise.resolve(made.get(blob)) : fits.fit(blob, key));

const WAYS = {
  film: (blob, plan, id, how) => shrinkFilm(env.plugin, blob, plan, `fit-${id}`, how),
  photo: (blob, plan, _id, { key, or }) => or(fitPhoto(blob, plan, FILE_MAX, () => fits.part([key]) != null)),
  pack: (blob, _plan, _id, { or, at }) => or(packFile({ name: blob.name, size: sizeOf(blob), lastModified: blob.lastModified }, (from, count) => or(bytesAt(blob, from, count)), FILE_MAX, at)),
};
async function shrink(blob, id, how) {
  const over = sizeOf(blob) > FILE_MAX;
  let small = null;
  try {
    const plan = wants.get(blob) || await how.or(planOf(blob));
    const once = () => WAYS[plan.way](blob, plan, id, how);
    small = plan && await (plan.way === 'film' ? once() : once().catch(async (e) => { // 앱이 뒤로 가 일꾼이 멈췄을 수 있어 앞으로 왔을 때 한 번 더
      if (e?.code === 'cancelled' || e?.code === 'gone') throw e;
      await how.or(env.awake());
      return once();
    }));
  } catch (e) {
    if (over || e?.code === 'cancelled') throw e;
    console.warn('[fit] kept the original', e?.code || e?.message);
  }
  if (!small && over) throw Object.assign(new Error(''), { code: 'too_large' });
  made.set(blob, small || blob);
  wants.delete(blob);
  letGo(blob);
  return small || blob;
}

async function shrinkFilm(plugin, blob, { side, max, target }, id, { or, at }) {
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
            await or(plugin.fitWrite({ id, data: bytesToBase64(await or(bytesAt(blob, from, PIECE))) }));
            at(copy * Math.min(1, (from + PIECE) / blob.size));
          }
          there = true;
        }
        const { size } = await or(plugin.fit({ id, name, side, max, target, ...near }));
        const pieces = await or(readMade(plugin, id, size, () => {}, (part) => at(0.95 + 0.05 * part)));
        return new File(pieces, name, { type: blob.type || (/\.mov$/i.test(name) ? 'video/quicktime' : 'video/mp4') });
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

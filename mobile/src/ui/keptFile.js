// 붙인 파일 하나를 기기에 남기고 되살리는 모양(방 입력칸·보낼 줄·에이전트 입력칸이 같이 씀). 내용은 bridge/fileKeep.js, 이름·열쇠·번호는 초안의 줄(kept)에 둬요.
// 파일 하나: { key, name, mime, size, image, w?, h?, blob, preview, seal?, placeOk?, kept, one? }(one: 옛 Mac 에 보낼 그림 한 장, AiParts.jsx useAiImage). key 가 보관소의 번호예요. blob 은 껐다 켠 뒤 그 대화를 열 때 읽어 와요(그 전에는 null).
import { t as tNow } from '@core/i18n/index.mjs';
import { e2ee } from '@core/index.mjs';
import { newSeal } from '@core/content.mjs';
import { imageDims } from '@core/imageBytes.mjs';
import { cleanPlace, markClean, mayTellPlace } from '../bridge/placeWork.js';
import { fitFile, heldVideo, needsFit } from '../bridge/videoFit.js';
import { sniffImageBytes } from './imagePreview.js';
import { samePhoto } from './photoStore.js';

const HEAD = 1024 * 1024; // 그림 형식과 가로세로를 읽을 앞머리(폰 사진은 앞에 다른 내용이 많이 붙어 있을 수 있음)

/** 읽을 수 없는 파일(고른 뒤 지워짐·옮겨짐, 남겨 둔 것이 상함): 그 이름을 말하는 오류. 부른 쪽은 그 파일만 빼요 */
export const unreadable = (name) => Object.assign(new Error(tNow('mobile.composer.fileUnreadable', { name })), { code: 'unreadable' });
/** 고른 파일의 내용 */
const bytesOf = async (blob, name, part = blob) => { try { return await part.arrayBuffer(); } catch { throw unreadable(name); } };

/** 고른 파일의 이름·크기·그림인지(내용으로 봄)·가로세로. picture: 화면에 그릴 그림 */
export async function lookAt(blob) {
  const head = new Uint8Array(await bytesOf(blob, blob.name, blob.slice(0, HEAD)));
  const kind = sniffImageBytes(head);
  return {
    name: blob.name, mime: blob.type || 'application/octet-stream', size: heldVideo(blob)?.size || blob.size, image: !!kind, ...(kind ? imageDims(head) : {}),
    preview: kind ? (blob.type === kind ? blob : blob.slice(0, blob.size, kind)) : null,
  };
}

/** 줄에 적을 것: 이미 올린 파일이면 서버의 번호(id)도. 다 남긴 파일과, 내용이 Mac 에 있는 파일(onMac: Mac 의 번호)만 적어요. */
export const keptList = (files) => (files || []).filter((f) => f.kept || f.onMac).map(({ key, name, mime, size, image, w, h, seal, placeOk, id, up, one, onMac }) => (
  { key, name, mime, size, image, ...(onMac ? { onMac } : {}), ...(one ? { one } : {}), ...(w > 0 && h > 0 ? { w, h } : {}), ...(seal ? { seal } : {}), ...(placeOk ? { placeOk } : {}), ...(up?.id || id ? { id: up?.id || id } : {}) }));
/** 적어 둔 것 가운데 내용이 남아 있는(또는 Mac 에 있는) 파일들 */
export const keptFiles = (store, list) => (Array.isArray(list) ? list : []).filter((f) => f.onMac || store?.files?.has(f.key)).map((f) => ({ ...f, blob: null, preview: null, ...(f.onMac ? {} : { kept: true }) }));

const keeping = new WeakMap(); // 남기는 중인 파일 → 그 약속(같은 파일을 두 번 묻거나 쓰지 않게)
/**
 * 고른 파일(f)을 기기에 남기고 f 에 표시해요. 큰 사진·동영상·파일은 먼저 줄여요(videoFit.js): 원본은 남기지 않고, 줄인 것도 아래의 위치 빼기를 똑같이 거쳐요. 사진·동영상은 찍은 위치를 뺀 것만 남겨요. 다 빼지 못하면 남기지 않고 그 지문(ask)이 든 오류를 던져요(부른 쪽이 모아서 한 번에 묻고 다시 불러요, core/placeAsk.mjs).
 * 그대로 두겠다고 한 내용의 지문(placeOk)을 함께 적어 다시 묻지 않아요. 아니라고 하면 아무것도 남기지 않고 오류(place)를 던져요.
 * 읽거나 빼지 못하면 원본도 남기지 않아요. 남길 자리가 없으면 까닭이 든 오류를 던져요(fileKeep.js). room: 방에 올릴 파일이면 그 열쇠도 정해 둠
 */
export async function keepFile(store, f, o = {}) {
  if (!f.blob || (f.kept && store?.files?.has(f.key))) return;
  if (!keeping.has(f)) keeping.set(f, keep(store, f, o).finally(() => keeping.delete(f)));
  await keeping.get(f);
}
async function keep(store, f, { room = false }) {
  if (needsFit(f.blob)) {
    const small = await fitFile(f.blob, f.key);
    if (small !== f.blob) {
      samePhoto(f.blob, small);
      Object.assign(f, { ...(await lookAt(small)), blob: small }); // 형식이 바뀌면 이름과 가로세로도
    }
  }
  store?.files?.check(f.blob.size);
  let bytes = null;
  if (await mayTellPlace(f.blob)) {
    const now = await (store?.place || cleanPlace)(await bytesOf(f.blob, f.name), { name: f.name, placeOk: f.placeOk }).catch((e) => { throw e?.code ? e : unreadable(f.name); }); // 까닭이 없는 오류: 위치를 빼는 일꾼이 멈췄거나 읽다 멎음
    if (now.left) throw Object.assign(new Error(''), { code: 'cancelled', place: true }); // 물을 곳이 없음
    ({ bytes } = now);
    const own = markClean(new File([bytes], f.name, { type: f.mime }), !!now.placeOk);
    samePhoto(f.blob, own);
    Object.assign(f, { blob: own, size: own.size, placeOk: now.placeOk || '' });
  }
  if (!store?.files) return;
  bytes ||= new Uint8Array(await bytesOf(f.blob, f.name));
  if (room) f.seal ||= newSeal(await e2ee.sha256HexAsync(bytes));
  await store.files.put(f.key, bytes);
  f.kept = store.files.has(f.key); // 쓰는 사이에 뺐거나 로그아웃했으면 아님
}

/** 남겨 둔 내용을 읽어 f 에 채워요. 읽지 못하면 false(stillKept: 지금만 읽지 못한 것이라 빼지 않고 다음에 다시 읽음) */
export const stillKept = (store, f) => !!store?.files?.has(f.key);
export async function readFile(store, f) {
  if (f.blob) return true;
  const bytes = await store?.files?.read(f.key);
  if (!bytes) return false;
  f.blob = new File([bytes], f.name, { type: f.mime });
  f.preview = (await lookAt(f.blob)).preview; // image 로 고르지 않아요: 에이전트에게 붙인 HEIC 는 파일로 적히지만(image: false) 타일은 그림이에요
  return true;
}

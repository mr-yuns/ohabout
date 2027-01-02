// 파일이 붙은 글의 보낼 줄.
// 누르자마자 목록 끝에 '보내는 중'으로 그림이 보이고(기기에 있는 그림), 올리기는 그 뒤에서 해요. 실패하면 지금의 '보내지 못했어요' 줄이라 같은 자리에서 다시 보내요.
import { newSeal } from '@core/content.mjs';
import { outItem } from '@app/lib/outbox.js';
import { readBlob } from '../bridge/placeWork.js';
import { canFit } from '../bridge/videoFit.js';
import { sameLogin } from '../bridge/sameLogin.js';
import { lookAt, readFile, unreadable } from './keptFile.js';
import { keepPicture, renamePicture, sendingPicture } from './pictureCache.js';
import { readLook, renameLook, videoAttachment } from './videoLook.js';
import { atOnce, UPLOADS_AT_ONCE } from './atOnce.js';

/**
 * 보낼 줄에 붙는 파일들(uploads). up: 서버가 준 번호(올리기 전이면 null), shown: 줄에 그릴 첨부. 입력칸에서 이미 올린 파일(id)은 그 번호 그대로예요.
 * 앱을 껐다 켠 뒤 아직 내용을 읽지 않은 파일은 빈칸으로 두고(kept-), 읽으면 그림이 보여요(roomDraft.js load).
 */
export const uploadsOf = (files) => files.map(({ id, pending, ...f }) => ({ ...f, up: id ? { id } : null, shown: { id: shownId({ ...f, up: id && { id } }), name: f.name, size: f.size, image: !!f.image, w: f.w, h: f.h } }));
export const shownId = (f) => (f.kept && !f.blob ? `kept-${f.key}` : f.up?.id || `new-${f.key}`);

/** 파일만 있는 보낼 줄 한 칸(지금은 시험이 줄을 만들 때만 써요. 화면은 입력칸에 담아 보내요). 큰 것은 보내면서 줄여요(canFit 이 적어 둠). request(fields) → 서버로 보낼 본문(RoomScreen 의 requestBody). 읽을 수 없는 파일은 빼고 onProblem(오류)으로 알려요. 남는 것이 없으면 null */
export async function photoItem({ files, request, replyTo = null, also = null, onProblem = null, ...where }) {
  const cid = crypto.randomUUID();
  const looked = await Promise.all(files.map((blob) => canFit(blob).then(() => lookAt(blob)).then((look) => ({ key: crypto.randomUUID(), blob, ...look }), (e) => { if (!onProblem) throw e; onProblem(e); return null; })));
  const uploads = uploadsOf(looked.filter(Boolean));
  if (!uploads.length) return null;
  const item = outItem({ ...where, cid, body: request({ text: '', files: [], replyTo, clientId: cid }), text: '', files: uploads.map((x) => x.shown), also: also && { ...also, body: '', files: uploads.length } });
  holdUploads({ uploads }, true);
  return { ...item, uploads, ...(replyTo ? { wrote: { text: '', replyTo } } : {}) };
}

/** 보낼 줄에 있는 동안 그림을 붙들어요(on). 줄이 사라지면 놓고, 지우기를 되돌리면 그사이 버려진 것도 다시 그려요. */
export function holdUploads({ uploads = [] }, on) {
  for (const { key, blob, preview, shown } of uploads) {
    if (!on) sendingPicture(shown.id, false);
    else if (preview) keepPicture(shown.id, preview, { sending: true });
    else if (blob?.type.startsWith('video/')) { renameLook(key, shown.id); void readLook(shown.id, blob); } // 입력칸에서 읽어 둔 첫 장면이 있으면 그것
  }
}

/** 보내지 않겠다고 한 파일(x)만 줄에서 빼요. 그러면 보낼 것이 없는 줄이면 그대로 두고 false */
export function leaveOut(item, x) {
  if (item.uploads.length < 2 && !item.body?.body) return false;
  item.uploads.splice(item.uploads.indexOf(x), 1);
  holdUploads({ uploads: [x] }, false);
  return true;
}

/**
 * 줄의 파일을 올리고 서버로 보낼 본문까지 채워요. 이미 올린 것은 다시 올리지 않아요(다시 보내기, 앱을 껐다 켠 뒤). onUp(files): 한 장 올릴 때마다, 서버가 준 번호로 바뀐 첨부
 * again: 서버가 올려 둔 파일이 없다고 했어요(하루가 지남). 기기에 있는 것으로 처음부터 다시 올려요.
 * 위치가 남아 그대로 보내지 않겠다고 한 것(place)은 그것만 빼고 나머지를 보내요. 남는 것이 없으면 그 오류를 그대로 던져요.
 * still(): 보내기를 누른 로그인인지(sameLogin.js). 아니면 멈춰요.
 */
export async function uploadItem(item, { room, onUp = () => {}, again = false, still = sameLogin(room) }) {
  // 여러 장이면 함께 올려요(atOnce.js). 하나가 실패하면 더 시작하지 않고 시작한 것이 끝난 뒤 그 오류를 던져요
  await atOnce([...item.uploads], UPLOADS_AT_ONCE, async (x) => {
    still();
    if (x.up && x.seal) { await adopt(x, item.roomId, room, still); still(); }
    if (again || !x.up) {
      try { await upload(x, item.roomId, room, still); } catch (e) {
        if (!e.place || !leaveOut(item, x)) throw e;
        room.drafts?.files?.drop([x.key]);
        onUp(item.uploads.map((one) => one.shown));
        return;
      }
    }
    if (x.shown.id === x.up.id) return;
    renamePicture(x.shown.id, x.up.id);
    renameLook(x.shown.id, x.up.id);
    x.shown = { ...x.shown, id: x.up.id };
    onUp(item.uploads.map((one) => one.shown));
  });
  return { ...item, ...(item.also ? { also: { ...item.also, files: item.uploads.length } } : {}), body: { ...item.body, files: item.uploads.map((x) => x.up.id) } };
}

/** 파일을 다 올린 뒤 글을 보내요(post(본문)). 올려 둔 파일이 서버에서 지워졌으면(붙이지 않은 채 하루가 지남) 다시 올려 한 번 더 보내요: 글의 번호가 같아 두 번 가지 않아요. */
export async function sendWithFiles(item, { room, post, onUp, still = sameLogin(room) }) {
  still();
  if (!item.uploads?.length) return post(item.body);
  const up = async (again) => Object.assign(item, await uploadItem(item, { room, onUp, again, still })).body; // 채널에도 올릴 것(also)이 올린 번호와 남은 개수를 보게 item 에 적어요
  const body = await up(false);
  still();
  try { return await post(body); } catch (e) {
    if (e?.code !== 'bad_file') throw e;
    const fresh = await up(true);
    still();
    return post(fresh);
  }
}

const sceneOf = (x) => (videoAttachment(x) ? readLook(x.shown.id, x.blob) : null);

/** 앱을 끄기 전에 올려 둔 파일: 열쇠와 동영상의 첫 장면을 다시 알려 줘요(둘 다 메모리에만 있음) */
async function adopt(x, roomId, room, still) {
  const scene = videoAttachment(x) && !room.content?.lookOf?.(x.up.id) && await readFile(room.drafts, x);
  still();
  await room.content?.adoptFile?.(roomId, x.up.id, { ...x, look: scene ? sceneOf(x) : null });
}

async function upload(x, roomId, room, still) {
  if (!(await readFile(room.drafts, x))) throw unreadable(x.name);
  const bytes = await readBlob(x.blob);
  still();
  const send = () => room.uploadFile(roomId, bytes, { name: x.name, mime: x.mime, look: sceneOf(x), seal: x.seal || null, placeOk: x.placeOk });
  const up = await send().catch(async (e) => {
    if (e?.code !== 'file_changed' || !x.seal) throw e;
    // 서버에 번호만 남고 내용이 없거나, 앱을 올린 뒤 찍은 자리를 빼는 법이 달라졌어요: 새 열쇠로 새 파일을 올려요
    still();
    x.seal = newSeal(e.digest || x.seal.digest);
    return send();
  });
  still();
  x.up = { id: up.id };
}

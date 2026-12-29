// 동영상의 첫 장면과 길이(LEAD-UI-03). 보내는 사람의 기기에 파일이 있을 때 읽어요: 입력칸의 작은 칸, 방금 보낸 글.
// 받은 동영상은 누르기 전에 내려받지 않으므로(하나에 20MB 까지), 보낸 앱이 잠긴 글 안에 담아 준 작은 첫 장면(core/content.mjs lookOf)을 보여요.
// 담겨 있지 않으면(옛 앱이 보낸 것, 읽지 못한 형식) 재생 표시와 크기만 보여요.
// 그림은 대화 사진과 같은 곳(pictureCache.js)에 함께 들고 있어 개수·크기 상한과 로그아웃 때 지우기가 같아요.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { LOOK_MAX } from '@core/content.mjs';
import { heldVideo } from '../bridge/videoFit.js';
import { jpegsOf } from '../bridge/thumbWork.js';
import { holdPicture, keepPicture, pictureOf, renamePicture } from './pictureCache.js';

export { videoFile as videoAttachment, videoTime } from '@app/lib/shots.js';

const key = (id) => `look-${id}`;
const fns = new Set();
const tell = () => { for (const fn of [...fns]) fn(); };
const on = (fn) => { fns.add(fn); return () => fns.delete(fn); };
const reading = new Map(); // 읽는 중인 번호 → { id: 지금 번호(읽는 사이에 임시 번호가 서버 번호로 바뀔 수 있음), done: 약속 }

const POSTER = [480, 0.8]; // 첫 장면 그림의 긴 쪽과 품질
const SMALL = [[360, 0.6], [320, 0.5], [240, 0.5], [180, 0.4]]; // 글에 담을 것: 상한(LOOK_MAX)에 드는 첫째 것
const WAIT = 8000;
const SEEK_WAIT = 1000;

/** 동영상을 열어 첫 장면을 그릴 수 있을 때까지 기다려요. → { video, close } */
async function opened(blob) {
  const video = document.createElement('video');
  const url = URL.createObjectURL(blob);
  const close = () => {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  };
  try {
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    await new Promise((done, fail) => {
      let late = setTimeout(() => fail(new Error('late')), WAIT);
      const ready = () => { clearTimeout(late); done(); };
      video.onloadeddata = () => {
        if (!video.seeking) { ready(); return; }
        clearTimeout(late); // 0.1초 자리로 옮기는 중에 그리면 그 장면을 풀 때까지 화면이 멈춰요
        late = setTimeout(done, SEEK_WAIT);
        video.onseeked = ready;
      };
      video.onerror = () => { clearTimeout(late); fail(new Error('video')); };
      video.src = `${url}#t=0.1`; // iOS 는 자리를 적어야 틀지 않아도 첫 장면을 풀어요
      video.load();
    });
    return { video, close };
  } catch (e) { close(); throw e; }
}

const drawn = (from, w, h, edge) => {
  const scale = Math.min(1, edge / Math.max(w, h, 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  canvas.getContext('2d').drawImage(from, 0, 0, canvas.width, canvas.height);
  return canvas;
};

/** 일꾼이 JPEG 를 만들지 못하는 곳(iOS 16.3 까지): 화면에서 한 장씩 만들고 사이마다 쉬어요 */
async function jpegsHere(frame) {
  const poster = await new Promise((done) => { frame.toBlob(done, 'image/jpeg', POSTER[1]); });
  if (!poster) return null;
  for (const [edge, quality] of SMALL) {
    await new Promise((r) => { setTimeout(r, 30); });
    const small = drawn(frame, frame.width, frame.height, edge).toDataURL('image/jpeg', quality).split(',')[1] || '';
    if (small && small.length <= LOOK_MAX) return { poster, small };
  }
  return { poster, small: '' };
}

async function looksOf(frame, seconds) {
  const made = await jpegsOf(await createImageBitmap(frame), { poster: POSTER, sizes: SMALL, max: LOOK_MAX }) || await jpegsHere(frame);
  return made && { poster: made.poster, small: made.small, seconds: Number.isFinite(seconds) ? seconds : null };
}

/** 첫 장면을 그려 봐요. 풀 수 없는 형식이거나 너무 오래 걸리면 null. → { poster: Blob, seconds, small: 글에 담을 JPEG(base64, 못 만들면 '') } */
export async function firstScene(blob) {
  const big = heldVideo(blob); // 내용이 아직 보관함에 있는 큰 동영상: 부품이 준 첫 장면으로
  try {
    if (big) {
      if (!big.poster) return null;
      const image = await createImageBitmap(big.poster);
      return await looksOf(drawn(image, image.width, image.height, POSTER[0]), big.seconds);
    }
    const { video, close } = await opened(blob);
    try { return await looksOf(drawn(video, video.videoWidth, video.videoHeight, POSTER[0]), video.duration); } finally { close(); }
  } catch {
    return null;
  }
}

let woke = false;
/** 앱을 켠 뒤 처음 여는 <video> 는 준비만으로 화면이 0.1초 넘게 멈춰요. 고르는 창이 화면을 덮었거나 사진 판이 쉬는 사이에 빈 것을 한 번 열어 미리 끝내 둬요. */
export function wakeVideo() {
  if (woke) return;
  woke = true;
  setTimeout(() => { opened(new Blob([new Uint8Array(64)], { type: 'video/mp4' })).then((v) => v.close(), () => {}); }, 600);
}

/** 이 첨부의 첫 장면을 읽어 들고 있어요(이미 있거나 읽는 중이면 그것). → 글에 담을 것 { p, s } | null */
export function readLook(id, blob, read = firstScene) {
  const had = pictureOf(key(id));
  if (had) return Promise.resolve(had.small || null);
  for (const x of reading.values()) if (x.id === id) return x.done;
  const row = { id, done: null };
  row.done = (async () => {
    const got = await read(blob).catch(() => null);
    reading.delete(id);
    if (!got) return null;
    const entry = keepPicture(key(row.id), got.poster);
    entry.seconds = got.seconds;
    entry.small = got.small ? { p: got.small, s: got.seconds } : null;
    tell();
    return entry.small;
  })();
  reading.set(id, row);
  return row.done;
}

/** 보내는 동안의 임시 번호를 서버의 번호로 */
export function renameLook(from, to) {
  for (const x of reading.values()) if (x.id === from) x.id = to;
  renamePicture(key(from), key(to));
  tell();
}

/** 글에 담겨 온 첫 장면을 그림으로. 이 기기가 읽어 둔 것(더 또렷함)이 있으면 그대로 */
function unpack(id, saved) {
  if (!saved || pictureOf(key(id))) return;
  const entry = keepPicture(key(id), new Blob([Uint8Array.from(atob(saved.p), (c) => c.charCodeAt(0))], { type: 'image/jpeg' }));
  entry.seconds = saved.s || null;
  entry.small = saved;
}

/** 지금 들고 있는 첫 장면(없으면 글에 담겨 온 것을 풀어서). 붙드는 것은 부르는 쪽이 해요 */
export function lookNow(id, saved = null) {
  unpack(id, saved);
  return pictureOf(key(id));
}

/** 그릴 첫 장면 { url, seconds } 또는 null. 그리는 동안은 버리지 않게 붙들어요. saved: 글에 담겨 온 것(첫 장면부터 바로 그림) */
export function useLook(id, saved = null) {
  useState(() => unpack(id, saved));
  const now = () => pictureOf(key(id));
  const look = useSyncExternalStore(on, now, now);
  useEffect(() => (look ? holdPicture(look) : undefined), [look]);
  return look;
}
